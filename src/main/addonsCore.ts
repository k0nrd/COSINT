/**
 * v2.0 — Add-ons : fonctions du processus principal SANS electron (testées par
 * tests/addonsMain.test.ts). Le câblage IPC, les dialogues et le téléchargement
 * vivent dans addons.ts.
 *
 * Disposition :
 *   userData/addons/
 *     consents.json                 consentements {id: {key, at}}
 *     <id>/
 *       venv/ | bin/                 venv pip OU binaire extrait
 *       home/                        HOME isolé de l'outil (config, caches) ; absent
 *                                    pour un add-on ephemeralHome (HOME par exécution)
 *       addon.json                   {id, version, digest, installType, installedAt}
 *     <id>.staging-<rand>/           installation en cours (renommée à la fin)
 */
import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { gunzipSync, inflateRawSync } from 'node:zlib'
import * as zlib from 'node:zlib'
import {
  ADDON_LIMITS,
  addonConsentMaterial,
  addonPythonPrefix,
  compileOutputPattern,
  isSafeHomeFilePath,
  isWindowsReservedName,
  normalizeLockText,
  type AddonCatalogEntry,
  type AddonInstallError,
  type AddonInstallState,
  type AddonOutputFile,
  type AddonOutputFileSpec,
  type AddonPlatform,
  type ImageExtension
} from '../shared/addonCatalog'
import { isPathInside } from '../shared/cosintModules'
import { minimalEnv, pythonExecutableInVenv } from './cosintCli'

// ─────────────────────────────────────────────────────────────────────
// Chemins (tous calculés par le main à partir de l'id du catalogue).
// ─────────────────────────────────────────────────────────────────────

export interface AddonPaths {
  root: string
  dir: string
  venv: string
  bin: string
  home: string
  stateFile: string
}

export function addonsRoot(userData: string): string {
  return join(userData, 'addons')
}

export function addonPaths(userData: string, id: string): AddonPaths {
  const root = addonsRoot(userData)
  const dir = join(root, id)
  return {
    root,
    dir,
    venv: join(dir, 'venv'),
    bin: join(dir, 'bin'),
    home: join(dir, 'home'),
    stateFile: join(dir, 'addon.json')
  }
}

export function consentFile(userData: string): string {
  return join(addonsRoot(userData), 'consents.json')
}

/** Dossier des verrous pip : resources/addons/locks une fois packagé, <dépôt>/addons/locks en dev. */
export function addonLocksDir(opts: { isPackaged: boolean; resourcesPath: string; appPath: string }): string {
  return opts.isPackaged
    ? join(opts.resourcesPath, 'addons', 'locks')
    : join(opts.appPath, 'addons', 'locks')
}

/** Dossier de préparation unique (frère du dossier final : rename atomique). */
export function stagingDir(userData: string, id: string): string {
  return join(addonsRoot(userData), `${id}.staging-${randomBytes(4).toString('hex')}`)
}

// ─────────────────────────────────────────────────────────────────────
// Empreintes et consentement.
// ─────────────────────────────────────────────────────────────────────

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Empreinte d'un verrou pip : sha256 du texte normalisé (BOM retiré, CRLF → LF). */
export function lockFileDigest(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString('utf8')
  return sha256Hex(Buffer.from(normalizeLockText(text), 'utf8'))
}

/** Clé de consentement = sha256(id|version|risk|notice.fr). */
export function addonConsentKey(entry: AddonCatalogEntry): string {
  return sha256Hex(Buffer.from(addonConsentMaterial(entry), 'utf8'))
}

/** Empreinte attendue d'une installation (verrou pip ou asset binaire de la plateforme). */
export function expectedDigest(entry: AddonCatalogEntry, platform: AddonPlatform | null): string | null {
  if (entry.install.type === 'pip') {
    const lock = entry.install.lockSha256
    if (!lock) return null
    // Archive source épinglée : un changement de l'archive OU du verrou → « à mettre à jour ».
    const source = entry.install.source
    if (source) return source.sha256 ? sha256Hex(`${lock}|source:${source.sha256}`) : null
    return lock
  }
  if (!platform) return null
  return entry.install.assets[platform]?.sha256 || null
}

// ─────────────────────────────────────────────────────────────────────
// Lecture bornée et écriture atomique.
// ─────────────────────────────────────────────────────────────────────

/**
 * Lit un petit fichier via un seul descripteur (taille vérifiée sur le handle avant
 * lecture). `expect` (issu d'un lstat préalable) : le fichier ouvert doit être le même
 * (dev + ino), sinon null — un lien posé entre lstat et open est refusé.
 */
export async function readSmallBytes(
  path: string,
  maxBytes: number,
  expect?: { dev: number; ino: number }
): Promise<Buffer | null> {
  try {
    const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0))
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > maxBytes) return null
      if (expect && expect.ino !== 0 && (info.ino !== expect.ino || info.dev !== expect.dev)) return null
      const chunks: Buffer[] = []
      let total = 0
      while (total <= maxBytes) {
        const chunk = Buffer.alloc(Math.min(1024 * 1024, maxBytes + 1 - total))
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, total)
        if (bytesRead === 0) break
        chunks.push(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead))
        total += bytesRead
      }
      return total > maxBytes ? null : Buffer.concat(chunks, total)
    } finally {
      await handle.close().catch(() => undefined)
    }
  } catch {
    return null
  }
}

export async function writeFileAtomic(path: string, data: string): Promise<void> {
  const tmp = `${path}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, data, 'utf8')
  try {
    await rename(tmp, path)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

/** rm -rf tolérant aux verrous Windows (antivirus, indexeur). */
export async function removeTree(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
}

// ─────────────────────────────────────────────────────────────────────
// État d'installation (addon.json).
// ─────────────────────────────────────────────────────────────────────

export interface AddonState {
  id: string
  version: string
  installType: 'pip' | 'binary'
  /** lockSha256 (pip) ou sha256 de l'asset (binaire) au moment de l'installation. */
  digest: string
  platform: AddonPlatform | null
  installedAt: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** addon.json lu et validé ; 'corrupt' si présent mais illisible ; null si absent. */
export async function readAddonState(stateFile: string): Promise<AddonState | 'corrupt' | null> {
  try {
    await lstat(stateFile)
  } catch {
    return null
  }
  const bytes = await readSmallBytes(stateFile, 64 * 1024)
  if (!bytes) return 'corrupt'
  try {
    const data = JSON.parse(bytes.toString('utf8')) as unknown
    if (!isRecord(data)) return 'corrupt'
    const { id, version, installType, digest, platform, installedAt } = data
    if (typeof id !== 'string' || typeof version !== 'string' || typeof digest !== 'string') return 'corrupt'
    if (installType !== 'pip' && installType !== 'binary') return 'corrupt'
    return {
      id,
      version,
      installType,
      digest,
      platform: platform === 'win32-x64' || platform === 'linux-x64' ? platform : null,
      installedAt: typeof installedAt === 'string' ? installedAt : ''
    }
  } catch {
    return 'corrupt'
  }
}

export async function writeAddonState(stateFile: string, state: AddonState): Promise<void> {
  await writeFileAtomic(stateFile, JSON.stringify(state, null, 2))
}

/**
 * État vu par l'interface : absent (rien), broken (état illisible, exécutable absent,
 * id différent), outdated (version ou empreinte différente du catalogue), installed.
 */
export function addonInstallState(
  entry: AddonCatalogEntry,
  state: AddonState | 'corrupt' | null,
  opts: { dirExists: boolean; exeExists: boolean; platform: AddonPlatform | null }
): AddonInstallState {
  if (state === null) return opts.dirExists ? 'broken' : 'absent'
  if (state === 'corrupt' || state.id !== entry.id || !opts.exeExists) return 'broken'
  if (state.installType !== entry.install.type) return 'outdated'
  if (state.version !== entry.version) return 'outdated'
  const digest = expectedDigest(entry, opts.platform)
  if (digest === null || state.digest !== digest) return 'outdated'
  return 'installed'
}

// ─────────────────────────────────────────────────────────────────────
// Commande à lancer (exécutable + arguments préalables).
// ─────────────────────────────────────────────────────────────────────

export interface AddonCommand {
  exe: string
  preArgs: string[]
  /** Fichier qui doit exister pour que l'add-on soit utilisable. */
  mustExist: string
  /**
   * Dossier placé EN TÊTE du PATH de l'outil (pip : Scripts/ ou bin/ du venv) : un
   * « pip » lancé par l'outil viserait au pire le venv, jamais le Python système.
   */
  pathFirst: string | null
}

export function addonCommand(
  entry: AddonCatalogEntry,
  paths: AddonPaths,
  platform: NodeJS.Platform,
  platformKey: AddonPlatform | null
): AddonCommand | null {
  if (entry.install.type === 'pip') {
    const prefix = addonPythonPrefix(entry.install.entry)
    if (!prefix) return null
    const exe = pythonExecutableInVenv(paths.venv, platform)
    const pathFirst = platform === 'win32' ? win32.dirname(exe) : posix.dirname(exe)
    return { exe, preArgs: prefix, mustExist: exe, pathFirst }
  }
  if (!platformKey) return null
  const asset = entry.install.assets[platformKey]
  if (!asset) return null
  const segments = asset.exe.split('/')
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null
  const file = platform === 'win32' ? win32.join(paths.bin, ...segments) : posix.join(paths.bin, ...segments)
  if (!isPathInside(file, paths.bin)) return null
  if (asset.launcher === 'perl') return { exe: 'perl', preArgs: [file], mustExist: file, pathFirst: null }
  return { exe: file, preArgs: [], mustExist: file, pathFirst: null }
}

/**
 * Environnement d'exécution : minimalEnv + HOME isolé (config, caches et sessions
 * de l'outil restent sous userData/addons/<id>/home ; aucune clé ni session de
 * l'utilisateur n'est lue). `pathFirst` (AddonCommand.pathFirst) est placé en tête
 * du PATH (clé existante quelle que soit sa casse, sinon « PATH »).
 */
export function addonRunEnv(
  base: NodeJS.ProcessEnv,
  home: string,
  platform: NodeJS.Platform,
  pathFirst: string | null = null
): Record<string, string> {
  const sep = platform === 'win32' ? win32 : posix
  const env = minimalEnv(base, {
    HOME: home,
    XDG_CONFIG_HOME: sep.join(home, '.config'),
    XDG_CACHE_HOME: sep.join(home, '.cache'),
    XDG_DATA_HOME: sep.join(home, '.local', 'share'),
    PYTHONNOUSERSITE: '1'
  })
  if (platform === 'win32') {
    // Clés existantes en casse quelconque (« Path », « UserProfile »…) remplacées.
    for (const key of Object.keys(env)) {
      if (['USERPROFILE', 'APPDATA', 'LOCALAPPDATA'].includes(key.toUpperCase())) delete env[key]
    }
    env['USERPROFILE'] = home
    env['APPDATA'] = sep.join(home, 'AppData', 'Roaming')
    env['LOCALAPPDATA'] = sep.join(home, 'AppData', 'Local')
  }
  if (pathFirst) {
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
    const current = env[key] ?? ''
    env[key] = current === '' ? pathFirst : `${pathFirst}${sep.delimiter}${current}`
  }
  return env
}

// ─────────────────────────────────────────────────────────────────────
// Restes d'installations / d'exécutions interrompues (fermeture, plantage).
// ─────────────────────────────────────────────────────────────────────

/** Marqueur de propriété (pid du main) posé dans un dossier de préparation ou de travail. */
export const OWNER_MARKER = 'cosint-owner.pid'
/** Dossiers de travail d'exécution : <tmpdir>/cosint-addon-XXXXXX (mkdtemp). */
export const WORK_DIR_PREFIX = 'cosint-addon-'
const ADDON_LEFTOVER_RE = /^([a-z][a-z0-9]{1,23})\.(staging|old)-[0-9a-f]{8}$/
const WORK_DIR_RE = /^cosint-addon-[A-Za-z0-9]{6}$/

export async function writeOwnerMarker(dir: string, pid: number = process.pid): Promise<void> {
  await writeFile(join(dir, OWNER_MARKER), String(pid), { encoding: 'utf8', flag: 'w' })
}

/** true si un processus de ce pid existe (EPERM : il existe mais n'est pas à nous). */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface SweepOptions {
  /** Chemins EN COURS d'utilisation par ce processus (jamais supprimés). */
  keep: ReadonlySet<string>
  selfPid: number
  isAlive: (pid: number) => boolean
  now: number
  /** Dossier sans marqueur : supprimé seulement s'il est plus vieux que ça. */
  unmarkedMinAgeMs: number
}

/**
 * Décide si un dossier marqué peut être supprimé : marqué par CE processus (et absent
 * de `keep`) ou par un processus disparu → oui ; marqué par une autre instance
 * vivante → non ; sans marqueur → selon son âge.
 */
async function sweepable(dir: string, mtimeMs: number, opts: SweepOptions): Promise<boolean> {
  if (opts.keep.has(dir)) return false
  const pid = await ownerPid(dir)
  if (pid !== null) {
    if (pid === opts.selfPid) return true
    return !opts.isAlive(pid)
  }
  return opts.now - mtimeMs > opts.unmarkedMinAgeMs
}

/** pid du marqueur de propriété de `dir` ; null si absent ou illisible. */
async function ownerPid(dir: string): Promise<number | null> {
  const marker = await readSmallBytes(join(dir, OWNER_MARKER), 32)
  const pid = marker ? Number.parseInt(marker.toString('utf8').trim(), 10) : NaN
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/**
 * `<id>.old-*` : ancienne version en cours de suppression. Supprimable sauf si elle est
 * marquée par une AUTRE instance vivante (échange ou désinstallation en cours chez elle).
 * Sans marqueur (reste d'une version antérieure, plantage) : toujours supprimable.
 */
async function oldDirSweepable(dir: string, opts: SweepOptions): Promise<boolean> {
  const pid = await ownerPid(dir)
  return pid === null || pid === opts.selfPid || !opts.isAlive(pid)
}

async function listDirs(root: string, re: RegExp): Promise<Array<{ name: string; path: string; mtimeMs: number }>> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return []
  }
  const out: Array<{ name: string; path: string; mtimeMs: number }> = []
  for (const name of names) {
    if (!re.test(name)) continue
    const path = join(root, name)
    try {
      const st = await lstat(path)
      // Jamais de lien ni de jonction suivis : seuls de vrais dossiers.
      if (st.isDirectory() && !st.isSymbolicLink()) out.push({ name, path, mtimeMs: st.mtimeMs })
    } catch {
      // disparu entre-temps
    }
  }
  return out
}

/**
 * Supprime les restes sous userData/addons : `<id>.old-*` (ancienne version non
 * effacée, sauf celle d'une autre instance vivante) et `<id>.staging-*` abandonnés
 * (voir sweepable). `id` : limité à cet add-on.
 * Renvoie les noms supprimés.
 */
export async function sweepAddonLeftovers(root: string, opts: SweepOptions & { id?: string }): Promise<string[]> {
  const removed: string[] = []
  for (const dir of await listDirs(root, ADDON_LEFTOVER_RE)) {
    const m = ADDON_LEFTOVER_RE.exec(dir.name) as RegExpExecArray
    if (opts.id !== undefined && m[1] !== opts.id) continue
    if (opts.keep.has(dir.path)) continue
    if (m[2] === 'staging' && !(await sweepable(dir.path, dir.mtimeMs, opts))) continue
    if (m[2] === 'old' && !(await oldDirSweepable(dir.path, opts))) continue
    await removeTree(dir.path)
    removed.push(dir.name)
  }
  return removed
}

/** Supprime les dossiers de travail <tmpdir>/cosint-addon-* abandonnés (image, sorties). */
export async function sweepWorkDirs(tmp: string, opts: SweepOptions): Promise<string[]> {
  const removed: string[] = []
  for (const dir of await listDirs(tmp, WORK_DIR_RE)) {
    if (!(await sweepable(dir.path, dir.mtimeMs, opts))) continue
    await removeTree(dir.path)
    removed.push(dir.name)
  }
  return removed
}

/**
 * HOME de l'exécution : `<workDir>/home` (neuf, supprimé avec le dossier de travail)
 * pour un add-on `ephemeralHome`, sinon le HOME persistant userData/addons/<id>/home.
 */
export function addonRunHome(entry: Pick<AddonCatalogEntry, 'ephemeralHome'>, paths: AddonPaths, workDir: string): string {
  return entry.ephemeralHome === true ? join(workDir, 'home') : paths.home
}

/**
 * Écrit les fichiers FIXES du catalogue (homeFiles) dans un HOME d'exécution NEUF :
 * chemin revalidé, contenu dans `home`, création exclusive (« wx » : jamais d'écrasement
 * ni de lien suivi). Lève en cas d'anomalie (l'exécution échoue, fermée).
 */
export async function writeAddonHomeFiles(home: string, files: AddonCatalogEntry['homeFiles']): Promise<void> {
  for (const f of files ?? []) {
    if (!isSafeHomeFilePath(f.path)) throw new Error('home-file-path')
    const target = join(home, ...f.path.split('/'))
    if (!isPathInside(target, home)) throw new Error('home-file-path')
    const bytes = Buffer.from(f.text, 'utf8')
    if (bytes.length > ADDON_LIMITS.maxHomeFileBytes || bytes.includes(0)) throw new Error('home-file-text')
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
  }
}

/** Dossiers du home isolé à créer avant exécution. */
export function addonHomeDirs(home: string, platform: NodeJS.Platform): string[] {
  const sep = platform === 'win32' ? win32 : posix
  const dirs = [home, sep.join(home, '.config'), sep.join(home, '.cache'), sep.join(home, '.local', 'share')]
  if (platform === 'win32') dirs.push(sep.join(home, 'AppData', 'Roaming'), sep.join(home, 'AppData', 'Local'))
  return dirs
}

// ─────────────────────────────────────────────────────────────────────
// Taille sur disque (bornée, sans suivre liens ni jonctions).
// ─────────────────────────────────────────────────────────────────────

export async function dirSize(dir: string, opts: { maxEntries?: number } = {}): Promise<number> {
  const max = opts.maxEntries ?? 200_000
  let count = 0
  let total = 0
  const stack = [dir]
  while (stack.length > 0 && count < max) {
    const current = stack.pop() as string
    let names: string[]
    try {
      names = await readdir(current)
    } catch {
      continue
    }
    for (const name of names) {
      if (++count > max) break
      const full = join(current, name)
      try {
        const st = await lstat(full)
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) stack.push(full)
        else if (st.isFile()) total += st.size
      } catch {
        // disparu entre-temps
      }
    }
  }
  return total
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

/**
 * L'exécutable d'un add-on est-il réellement utilisable ? `stat` SUIT les liens : le
 * `venv/bin/python` d'un venv dont le Python système a été désinstallé ou mis à jour
 * est un lien pendant — `lstat` le dirait présent, l'add-on resterait « installé »
 * alors qu'aucune exécution ne peut démarrer. Ici il est absent → état « broken ».
 */
export async function executableExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** Fichier ordinaire (pas un lien) ? */
export async function isRegularFile(path: string): Promise<boolean> {
  try {
    const st = await lstat(path)
    return st.isFile() && !st.isSymbolicLink()
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────
// Fichiers de sortie : seuls les noms attendus sont lus.
// ─────────────────────────────────────────────────────────────────────

interface WalkedFile {
  rel: string
  abs: string
  dev: number
  ino: number
}

/** Fichiers ordinaires sous `root` (profondeur ≤ 4, ≤ 5 000 entrées, aucun lien suivi). */
async function walkFiles(root: string): Promise<WalkedFile[]> {
  const out: WalkedFile[] = []
  let count = 0
  const visit = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > 4 || count > 5000) return
    let names: string[]
    try {
      names = (await readdir(dir)).sort()
    } catch {
      return
    }
    for (const name of names) {
      if (++count > 5000) return
      const abs = join(dir, name)
      const childRel = rel === '' ? name : `${rel}/${name}`
      let st
      try {
        st = await lstat(abs)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) await visit(abs, childRel, depth + 1)
      else if (st.isFile() && isPathInside(abs, root)) out.push({ rel: childRel, abs, dev: st.dev, ino: st.ino })
    }
  }
  await visit(root, '', 0)
  return out
}

/**
 * Lit les fichiers de sortie attendus (motifs du catalogue) dans `outDir` : lstat
 * (aucun lien), chemin sous outDir, taille ≤ maxBytes par fichier et ≤ total global,
 * au plus maxFiles par motif (ordre alphabétique). Fichiers illisibles ignorés.
 */
export async function collectOutputFiles(
  outDir: string,
  specs: readonly AddonOutputFileSpec[],
  totalMax: number = ADDON_LIMITS.maxOutputTotalBytes
): Promise<AddonOutputFile[]> {
  if (specs.length === 0) return []
  const files = await walkFiles(outDir)
  const out: AddonOutputFile[] = []
  const taken = new Set<string>()
  let total = 0
  for (const spec of specs) {
    const re = compileOutputPattern(spec.pattern)
    if (!re) continue
    const maxFiles = Math.min(spec.maxFiles, ADDON_LIMITS.maxOutputFiles)
    const maxBytes = Math.min(spec.maxBytes, ADDON_LIMITS.maxOutputFileBytes)
    let n = 0
    for (const f of files) {
      if (n >= maxFiles) break
      if (taken.has(f.rel) || !re.test(f.rel)) continue
      const bytes = await readSmallBytes(f.abs, maxBytes, { dev: f.dev, ino: f.ino })
      if (!bytes || total + bytes.length > totalMax) continue
      total += bytes.length
      taken.add(f.rel)
      out.push({ name: f.rel, text: bytes.toString('utf8') })
      n++
    }
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────
// Image d'entrée (octets du renderer → fichier temporaire au nom FIXE).
// ─────────────────────────────────────────────────────────────────────

/** Écrit l'image sous `<dir>/input.<ext>` (extension issue des octets magiques). */
export async function writeInputImage(dir: string, bytes: Uint8Array, ext: ImageExtension): Promise<string> {
  const file = join(dir, `input.${ext}`)
  await writeFile(file, bytes, { flag: 'wx' })
  return file
}

// ─────────────────────────────────────────────────────────────────────
// Erreurs pip.
// ─────────────────────────────────────────────────────────────────────

export function classifyPipError(stderr: string): AddonInstallError {
  const text = typeof stderr === 'string' ? stderr : ''
  if (/THESE PACKAGES DO NOT MATCH THE HASHES/i.test(text)) return 'hash-mismatch'
  if (/WinError 206|path too long|filename too long|ENAMETOOLONG|\[Errno 36\]/i.test(text)) return 'long-path'
  if (/No matching distribution found|Could not find a version that satisfies/i.test(text)) return 'no-wheel'
  return 'failed'
}

/**
 * Échec de `python -m venv` faute de module ensurepip (Debian/Ubuntu sans le paquet
 * python3-venv) : indication à afficher, sinon null. Le nom exact du paquet
 * (« python3.12-venv ») est repris de la sortie quand il y figure.
 */
export function venvFailureHint(output: string): string | null {
  const text = typeof output === 'string' ? output : ''
  // « ensurepip » seul ne suffit pas : un échec ordinaire de venv (antivirus, droits,
  // sous Windows aussi) cite la commande « -m ensurepip … returned non-zero exit status ».
  if (!/ensurepip is not\s+available|No module named '?(?:ensurepip|venv)\b|python3(?:\.\d{1,2})?-venv/i.test(text)) return null
  const pkg = /\bpython3\.\d{1,2}-venv\b/.exec(text)?.[0] ?? 'python3-venv'
  return `ensurepip / venv : sudo apt install ${pkg}`
}

/**
 * L'exécution a échoué parce que l'installation n'est plus utilisable (exécutable
 * disparu : ENOENT ; lanceur de venv Windows dont le Python de base a été retiré :
 * « No Python at '…' ») : seule une réinstallation de l'add-on y remédie.
 * `ownExecutable` : false quand l'exécutable lancé est un interpréteur du système
 * (perl) — son absence n'est pas réparée par une réinstallation.
 */
export function addonNeedsReinstall(
  res: { spawnError: string | null; code: number | null; stderr: string },
  ownExecutable: boolean
): boolean {
  if (res.spawnError !== null) return ownExecutable && /\bENOENT\b/.test(res.spawnError)
  return ownExecutable && res.code !== 0 && /^No Python at /m.test(res.stderr)
}

/** Dernière ligne non vide (≤ 300 caractères). */
export function lastLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const last = lines[lines.length - 1]
  return last ? last.slice(0, 300) : undefined
}

// ─────────────────────────────────────────────────────────────────────
// Consentements (userData/addons/consents.json).
// ─────────────────────────────────────────────────────────────────────

export type ConsentMap = Map<string, { key: string; at: string }>

export async function readConsents(file: string): Promise<ConsentMap> {
  const map: ConsentMap = new Map()
  const bytes = await readSmallBytes(file, 64 * 1024)
  if (!bytes) return map
  try {
    const data = JSON.parse(bytes.toString('utf8')) as unknown
    if (!isRecord(data) || !isRecord(data['consents'])) return map
    const consents = data['consents']
    for (const id of Object.keys(consents)) {
      const v = consents[id]
      if (!/^[a-z][a-z0-9]{1,23}$/.test(id) || !isRecord(v)) continue
      if (typeof v['key'] === 'string' && /^[0-9a-f]{64}$/.test(v['key'])) {
        map.set(id, { key: v['key'], at: typeof v['at'] === 'string' ? v['at'] : '' })
      }
    }
  } catch {
    // fichier illisible : aucun consentement
  }
  return map
}

export async function writeConsents(file: string, map: ConsentMap): Promise<void> {
  const consents: Record<string, { key: string; at: string }> = {}
  for (const [id, v] of map) consents[id] = v
  await writeFileAtomic(file, JSON.stringify({ version: 1, consents }, null, 2))
}

export function hasValidConsent(map: ConsentMap, entry: AddonCatalogEntry): boolean {
  const c = map.get(entry.id)
  return !!c && c.key === addonConsentKey(entry)
}

// ─────────────────────────────────────────────────────────────────────
// Extraction sûre des archives (zip / tar.gz) : aucun chemin hors du dossier,
// aucun lien, tailles et nombre d'entrées plafonnés, tout vérifié AVANT écriture.
// ─────────────────────────────────────────────────────────────────────

/** Caractères interdits dans un segment (Windows + ADS « : »). */
// eslint-disable-next-line no-control-regex
const BAD_SEGMENT_RE = /[\u0000-\u001f\u007f<>:"|?*]/

/**
 * Chemin d'archive normalisé (relatif, « / ») ou null s'il est dangereux : absolu,
 * lettre de lecteur, « .. », caractères interdits, nom réservé Windows, segment
 * terminé par « . » ou espace. '' = racine (entrée ignorée).
 */
export function safeArchivePath(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 400) return null
  const unified = name.replace(/\\/g, '/')
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return null
  const segments = unified.split('/').filter((s) => s !== '' && s !== '.')
  if (segments.length > 32) return null
  for (const seg of segments) {
    if (seg === '..' || BAD_SEGMENT_RE.test(seg) || /[. ]$/.test(seg) || isWindowsReservedName(seg)) return null
  }
  return segments.join('/')
}

export interface ArchiveFile {
  path: string
  data: Buffer
  executable: boolean
}

export type ArchiveResult = { ok: true; files: ArchiveFile[] } | { ok: false; reason: string }

export interface ArchiveLimits {
  maxEntries: number
  maxTotalBytes: number
}

function finishPlan(files: ArchiveFile[], limits: ArchiveLimits): ArchiveResult {
  const seen = new Set<string>()
  let total = 0
  for (const f of files) {
    const key = f.path.toLowerCase()
    if (seen.has(key)) return { ok: false, reason: `duplicate:${f.path}` }
    seen.add(key)
    total += f.data.length
    if (total > limits.maxTotalBytes) return { ok: false, reason: 'too-large' }
  }
  // Un fichier ne peut pas être aussi un dossier parent d'un autre.
  for (const f of files) {
    const parts = f.path.toLowerCase().split('/')
    for (let i = 1; i < parts.length; i++) {
      if (seen.has(parts.slice(0, i).join('/'))) return { ok: false, reason: `file-dir-clash:${f.path}` }
    }
  }
  return { ok: true, files }
}

/** Analyse une archive zip en mémoire (stored / deflate ; pas de zip64, pas de chiffrement). */
export function parseZip(buf: Buffer, limits: ArchiveLimits): ArchiveResult {
  try {
    const minEocd = 22
    if (buf.length < minEocd) return { ok: false, reason: 'not-zip' }
    let eocd = -1
    for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 65_535); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) return { ok: false, reason: 'not-zip' }
    const count = buf.readUInt16LE(eocd + 10)
    const cdSize = buf.readUInt32LE(eocd + 12)
    const cdOffset = buf.readUInt32LE(eocd + 16)
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) return { ok: false, reason: 'zip64' }
    if (count > limits.maxEntries) return { ok: false, reason: 'too-many-entries' }
    if (cdOffset + cdSize > buf.length) return { ok: false, reason: 'truncated' }
    const files: ArchiveFile[] = []
    let p = cdOffset
    let declaredTotal = 0
    for (let n = 0; n < count; n++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return { ok: false, reason: 'bad-central-dir' }
      const madeBy = buf.readUInt16LE(p + 4)
      const flags = buf.readUInt16LE(p + 8)
      const method = buf.readUInt16LE(p + 10)
      const crc = buf.readUInt32LE(p + 16)
      const compSize = buf.readUInt32LE(p + 20)
      const size = buf.readUInt32LE(p + 24)
      const nameLen = buf.readUInt16LE(p + 28)
      const extraLen = buf.readUInt16LE(p + 30)
      const commentLen = buf.readUInt16LE(p + 32)
      const external = buf.readUInt32LE(p + 38)
      const localOffset = buf.readUInt32LE(p + 42)
      const rawName = buf.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? 'utf8' : 'latin1')
      p += 46 + nameLen + extraLen + commentLen
      if (flags & 0x1) return { ok: false, reason: 'encrypted' }
      const unixMode = (madeBy >> 8) === 3 ? (external >>> 16) & 0xffff : 0
      const fileType = unixMode & 0o170000
      if (fileType === 0o120000) return { ok: false, reason: `symlink:${rawName}` }
      const isDir = rawName.endsWith('/') || rawName.endsWith('\\') || fileType === 0o040000
      const path = safeArchivePath(rawName)
      if (path === null) return { ok: false, reason: `unsafe-path:${rawName.slice(0, 100)}` }
      if (isDir || path === '') continue
      if (fileType !== 0 && fileType !== 0o100000) return { ok: false, reason: `special-file:${rawName}` }
      declaredTotal += size
      if (declaredTotal > limits.maxTotalBytes) return { ok: false, reason: 'too-large' }
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
        return { ok: false, reason: 'bad-local-header' }
      }
      const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28)
      if (dataStart + compSize > buf.length) return { ok: false, reason: 'truncated' }
      const raw = buf.subarray(dataStart, dataStart + compSize)
      let data: Buffer
      if (method === 0) data = Buffer.from(raw)
      else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: Math.max(1, size) })
      else return { ok: false, reason: `method:${method}` }
      if (data.length !== size) return { ok: false, reason: `size-mismatch:${path}` }
      const crcFn = (zlib as unknown as { crc32?: (d: Uint8Array) => number }).crc32
      if (typeof crcFn === 'function' && crcFn(data) >>> 0 !== crc >>> 0) return { ok: false, reason: `crc:${path}` }
      files.push({ path, data, executable: (unixMode & 0o111) !== 0 })
    }
    return finishPlan(files, limits)
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? 'too-large' : 'corrupt' }
  }
}

function tarString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length)
  const end = slice.indexOf(0)
  return (end === -1 ? slice : slice.subarray(0, end)).toString('utf8')
}

function tarNumber(buf: Buffer, start: number, length: number): number {
  if (buf[start] & 0x80) {
    // Encodage base 256 (GNU) : refusé au-delà de 2^48.
    let value = 0
    for (let i = start + 1; i < start + length; i++) {
      value = value * 256 + buf[i]
      if (value > 2 ** 48) return -1
    }
    return value
  }
  const text = tarString(buf, start, length).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/.test(text)) return -1
  return parseInt(text, 8)
}

/** Enregistrements pax « <len> clé=valeur\n » → Map (clés propres). */
function parsePax(data: Buffer): Map<string, string> {
  const map = new Map<string, string>()
  const text = data.toString('utf8')
  let i = 0
  while (i < text.length) {
    const space = text.indexOf(' ', i)
    if (space === -1) break
    const len = Number(text.slice(i, space))
    if (!Number.isInteger(len) || len <= 0) break
    const record = text.slice(space + 1, i + len - 1)
    const eq = record.indexOf('=')
    if (eq > 0) map.set(record.slice(0, eq), record.slice(eq + 1))
    i += len
  }
  return map
}

/** Analyse une archive tar.gz en mémoire (fichiers et dossiers seulement). */
export function parseTarGz(buf: Buffer, limits: ArchiveLimits): ArchiveResult {
  let tar: Buffer
  try {
    tar = gunzipSync(buf, { maxOutputLength: limits.maxTotalBytes + limits.maxEntries * 1024 + 1024 * 1024 })
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? 'too-large' : 'not-gzip' }
  }
  const files: ArchiveFile[] = []
  let p = 0
  let entries = 0
  let longName: string | null = null
  let paxPath: string | null = null
  while (p + 512 <= tar.length) {
    const header = tar.subarray(p, p + 512)
    if (header.every((b) => b === 0)) break
    if (++entries > limits.maxEntries) return { ok: false, reason: 'too-many-entries' }
    // Somme de contrôle de l'en-tête.
    const chk = tarNumber(header, 148, 8)
    let sum = 0
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i]
    if (chk !== sum) return { ok: false, reason: 'bad-checksum' }
    const size = tarNumber(header, 124, 12)
    if (size < 0) return { ok: false, reason: 'bad-size' }
    const type = String.fromCharCode(header[156] || 48)
    const mode = tarNumber(header, 100, 8)
    const magic = tarString(header, 257, 6)
    const prefix = magic.startsWith('ustar') ? tarString(header, 345, 155) : ''
    const baseName = tarString(header, 0, 100)
    const dataStart = p + 512
    const dataEnd = dataStart + size
    if (dataEnd > tar.length) return { ok: false, reason: 'truncated' }
    p = dataStart + Math.ceil(size / 512) * 512
    if (type === 'L') {
      longName = tar.subarray(dataStart, dataEnd).toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (type === 'x') {
      paxPath = parsePax(tar.subarray(dataStart, dataEnd)).get('path') ?? null
      continue
    }
    if (type === 'g') continue
    const rawName = paxPath ?? longName ?? (prefix ? `${prefix}/${baseName}` : baseName)
    longName = null
    paxPath = null
    if (type === '1' || type === '2') return { ok: false, reason: `link:${rawName.slice(0, 100)}` }
    if (type !== '0' && type !== '5' && type !== '7') return { ok: false, reason: `special-file:${type}` }
    const path = safeArchivePath(rawName)
    if (path === null) return { ok: false, reason: `unsafe-path:${rawName.slice(0, 100)}` }
    if (type === '5' || path === '') continue
    files.push({ path, data: Buffer.from(tar.subarray(dataStart, dataEnd)), executable: mode > 0 && (mode & 0o111) !== 0 })
  }
  return finishPlan(files, limits)
}

/**
 * Écrit les fichiers d'une archive analysée sous `destDir` (créé si besoin). Chaque
 * destination est revérifiée sous destDir ; écriture exclusive ('wx'). Exécutables :
 * mode 0o755 (POSIX). `exe` (chemin relatif du catalogue) est toujours rendu exécutable.
 */
export async function writeArchiveFiles(
  destDir: string,
  files: ArchiveFile[],
  exe: string | null,
  platform: NodeJS.Platform
): Promise<void> {
  await mkdir(destDir, { recursive: true })
  for (const f of files) {
    const target = join(destDir, ...f.path.split('/'))
    if (!isPathInside(target, destDir) || target === destDir) throw new Error(`unsafe-path:${f.path}`)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, f.data, { flag: 'wx' })
    if (platform !== 'win32' && (f.executable || (exe !== null && f.path === exe))) {
      await chmod(target, 0o755)
    }
  }
}
