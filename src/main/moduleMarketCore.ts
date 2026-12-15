/**
 * Market des modules : fonctions du processus principal SANS electron (testées par
 * tests/moduleMarketCore.test.ts). Le câblage IPC, les dialogues et les opérations
 * (installer, mettre à jour, supprimer, importer) vivent dans moduleMarket.ts.
 *
 * Disposition sous userData :
 *   cosint-modules/<slug>/            modules utilisateur (lus par le moteur)
 *   cosint-modules-staging/<8 hex>/   dossier d'UNE opération, FRÈRE du précédent :
 *       cosint-owner.pid              le moteur ne le parcourt donc jamais
 *       m/                            nouvel arbre en préparation
 *       old/                          ancien arbre écarté (mise à jour, suppression)
 *       market.lock                   verrou ENTRE instances (pid du détenteur)
 *   cosint-market.json                traces des installations et des imports
 *
 * Règles : aucun lien symbolique ni jonction suivi (lstat avant chaque lecture, le
 * fichier ouvert doit être celui du lstat), écritures en création exclusive (« wx »),
 * chaque chemin recalculé ici à partir d'un slug ou d'un chemin relatif validé.
 */
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import { isPathInside, isRecord, isValidSlug, safeJsonParse } from '../shared/cosintModules'
import {
  MARKET_LIMITS,
  MARKET_SKIPPED_DIRS,
  isAllowedModuleFile,
  isSafeModuleRelPath,
  type MarketErrorCode,
  type MarketFile,
  type MarketRecord
} from '../shared/moduleMarket'
import {
  OWNER_MARKER,
  readSmallBytes,
  removeTree,
  sha256Hex,
  writeFileAtomic,
  writeOwnerMarker,
  type SweepOptions
} from './addonsCore'

// ─────────────────────────────────────────────────────────────────────
// Chemins
// ─────────────────────────────────────────────────────────────────────

/** Sous-dossier d'une opération : nouvel arbre. */
export const STAGED_TREE = 'm'
/** Sous-dossier d'une opération : ancien arbre écarté. */
export const STAGED_OLD = 'old'
/** Nom d'un dossier d'opération (8 chiffres hexadécimaux). */
export const OP_DIR_RE = /^[0-9a-f]{8}$/

const MANIFEST_FILE = 'manifest.yaml'
const MAX_RECORD_BYTES = 256 * 1024
const MAX_RECORDS = 1000
/** Entrées lues au plus dans cosint-modules (un dossier démesuré n'est jamais parcouru en entier). */
const MAX_USER_DIRS_SCANNED = 2000
const SHA256_RE = /^[0-9a-f]{64}$/

export function marketStagingRoot(userData: string): string {
  return join(userData, 'cosint-modules-staging')
}

export function marketRecordFile(userData: string): string {
  return join(userData, 'cosint-market.json')
}

export function marketSourceDir(cosintRoot: string): string {
  return join(cosintRoot, 'market')
}

// ─────────────────────────────────────────────────────────────────────
// Nature d'une entrée (jamais de lien suivi)
// ─────────────────────────────────────────────────────────────────────

export type EntryKind = 'missing' | 'dir' | 'file' | 'link' | 'other'

function kindOf(st: Stats): EntryKind {
  // Sous Windows une jonction est rapportée par lstat comme un lien symbolique.
  if (st.isSymbolicLink()) return 'link'
  if (st.isDirectory()) return 'dir'
  if (st.isFile()) return 'file'
  return 'other'
}

/** Nature de `path` d'après lstat ; 'missing' si absent, 'other' si illisible. */
export async function entryKind(path: string): Promise<EntryKind> {
  try {
    return kindOf(await lstat(path))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'other'
  }
}

/**
 * Crée `dir` s'il manque puis exige un VRAI dossier : un lien symbolique ou une
 * jonction → 'symlink' (rien n'est créé ni touché derrière le lien), autre chose
 * qu'un dossier ou création impossible → 'io'.
 */
export async function ensureRealRoot(dir: string): Promise<'ok' | 'symlink' | 'io'> {
  let kind = await entryKind(dir)
  if (kind === 'missing') {
    try {
      await mkdir(dir, { recursive: true })
    } catch {
      return 'io'
    }
    kind = await entryKind(dir)
  }
  if (kind === 'link') return 'symlink'
  return kind === 'dir' ? 'ok' : 'io'
}

// ─────────────────────────────────────────────────────────────────────
// Dossier d'opération
// ─────────────────────────────────────────────────────────────────────

/**
 * Crée `<stagingRoot>/<8 hex>/` avec son marqueur de propriété. Le chemin est ajouté
 * à `live` AVANT la création : le balayage ne supprime jamais un dossier en cours.
 */
export async function createOpDir(stagingRoot: string, live: Set<string>): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const dir = join(stagingRoot, randomBytes(4).toString('hex'))
    live.add(dir)
    try {
      await mkdir(dir, { recursive: false })
      await writeOwnerMarker(dir)
      return dir
    } catch (error) {
      live.delete(dir)
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 4) throw error
    }
  }
}

/** Supprime un dossier d'opération (sans suivre de lien) et l'oublie. */
export async function disposeOpDir(dir: string, live: Set<string>): Promise<void> {
  await removeTree(dir)
  live.delete(dir)
}

/** pid du marqueur de propriété ; null si absent ou illisible. */
async function ownerPid(dir: string): Promise<number | null> {
  const marker = await readSmallBytes(join(dir, OWNER_MARKER), 32)
  const pid = marker ? Number.parseInt(marker.toString('utf8').trim(), 10) : NaN
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/**
 * Supprime les dossiers d'opération abandonnés sous le dossier de préparation : marqués
 * par CE processus (hors `keep`) ou par un processus disparu ; sans marqueur, seulement
 * s'ils sont plus vieux que `unmarkedMinAgeMs`. Ceux d'une autre instance vivante sont
 * conservés. Les noms hors format et les liens sont ignorés. Renvoie les noms supprimés.
 */
export async function sweepMarketLeftovers(stagingRoot: string, opts: SweepOptions): Promise<string[]> {
  if ((await entryKind(stagingRoot)) !== 'dir') return []
  let names: string[]
  try {
    names = await readdir(stagingRoot)
  } catch {
    return []
  }
  const removed: string[] = []
  for (const name of names) {
    if (!OP_DIR_RE.test(name)) continue
    const dir = join(stagingRoot, name)
    if (opts.keep.has(dir)) continue
    let st: Stats
    try {
      st = await lstat(dir)
    } catch {
      continue
    }
    if (kindOf(st) !== 'dir') continue
    const pid = await ownerPid(dir)
    const sweepable =
      pid !== null ? pid === opts.selfPid || !opts.isAlive(pid) : opts.now - st.mtimeMs > opts.unmarkedMinAgeMs
    if (!sweepable) continue
    await removeTree(dir)
    removed.push(name)
  }
  return removed
}

// ─────────────────────────────────────────────────────────────────────
// Empreintes
// ─────────────────────────────────────────────────────────────────────

/** Ordre des chemins : celui de `sorted()` en Python (points de code ; chemins ASCII). */
function byPath(a: MarketFile, b: MarketFile): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

/** Empreinte d'un arbre : sha256 des lignes « <sha256>  <chemin>\n » dans l'ordre reçu. */
export function treeDigest(files: readonly MarketFile[]): string {
  const hash = createHash('sha256')
  for (const file of files) hash.update(`${file.sha256}  ${file.path}\n`, 'utf8')
  return hash.digest('hex')
}

function isCompiledPython(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith('.pyc') || lower.endsWith('.pyo')
}

function isSkippedDir(name: string): boolean {
  return (MARKET_SKIPPED_DIRS as readonly string[]).includes(name)
}

// ─────────────────────────────────────────────────────────────────────
// Copies bornées
// ─────────────────────────────────────────────────────────────────────

export type CopyResult =
  | { ok: true; files: MarketFile[] }
  | { ok: false; error: MarketErrorCode; detail?: string }

function fail(error: MarketErrorCode, detail?: string): { ok: false; error: MarketErrorCode; detail?: string } {
  return detail === undefined ? { ok: false, error } : { ok: false, error, detail: detail.slice(0, 200) }
}

/** Écrit `bytes` sous `dstDir/<rel>` en création exclusive ; le chemin est revérifié. */
async function writeExclusive(dstDir: string, rel: string, bytes: Buffer): Promise<'ok' | 'exists' | 'io'> {
  const target = join(dstDir, ...rel.split('/'))
  if (!isPathInside(target, dstDir) || target === dstDir) return 'io'
  try {
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
    return 'ok'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'io'
  }
}

/**
 * Copie depuis le catalogue livré UNIQUEMENT les fichiers listés par l'index, en
 * vérifiant taille et sha256 de chacun ('integrity' au moindre écart : fichier absent,
 * modifié, remplacé par autre chose). Un lien sur le chemin → 'symlink'. Aucun fichier
 * non listé n'est lu. `dstDir` est supprimé en cas d'échec.
 */
export async function copyListedFiles(
  srcDir: string,
  dstDir: string,
  files: readonly MarketFile[]
): Promise<CopyResult> {
  const result = await copyListedInner(srcDir, dstDir, files)
  if (!result.ok) await removeTree(dstDir)
  return result
}

async function copyListedInner(srcDir: string, dstDir: string, files: readonly MarketFile[]): Promise<CopyResult> {
  if (files.length < 1 || files.length > MARKET_LIMITS.maxFiles) return fail('integrity')
  const rootKind = await entryKind(srcDir)
  if (rootKind === 'link') return fail('symlink')
  if (rootKind !== 'dir') return fail('integrity')
  try {
    await mkdir(dstDir, { recursive: false })
  } catch {
    return fail('io')
  }
  const copied: MarketFile[] = []
  const checkedDirs = new Set<string>()
  let total = 0
  for (const file of files) {
    if (!isSafeModuleRelPath(file.path) || !isAllowedModuleFile(file.path)) return fail('integrity', file.path)
    const segments = file.path.split('/')
    // Chaque dossier intermédiaire doit être un vrai dossier (jamais un lien).
    for (let i = 1; i < segments.length; i++) {
      const relDir = segments.slice(0, i).join('/')
      if (checkedDirs.has(relDir)) continue
      const kind = await entryKind(join(srcDir, ...segments.slice(0, i)))
      if (kind === 'link') return fail('symlink', relDir)
      if (kind !== 'dir') return fail('integrity', relDir)
      checkedDirs.add(relDir)
    }
    const source = join(srcDir, ...segments)
    if (!isPathInside(source, srcDir)) return fail('integrity', file.path)
    let st: Stats
    try {
      st = await lstat(source)
    } catch {
      return fail('integrity', file.path)
    }
    if (st.isSymbolicLink()) return fail('symlink', file.path)
    if (!st.isFile() || st.size !== file.size || file.size > MARKET_LIMITS.maxFileBytes) {
      return fail('integrity', file.path)
    }
    const bytes = await readSmallBytes(source, MARKET_LIMITS.maxFileBytes, { dev: st.dev, ino: st.ino })
    if (!bytes || bytes.length !== file.size || sha256Hex(bytes) !== file.sha256) return fail('integrity', file.path)
    total += bytes.length
    if (total > MARKET_LIMITS.maxModuleBytes) return fail('integrity')
    const written = await writeExclusive(dstDir, file.path, bytes)
    if (written === 'exists') return fail('integrity', file.path)
    if (written !== 'ok') return fail('io')
    copied.push({ path: file.path, size: bytes.length, sha256: file.sha256 })
  }
  return { ok: true, files: copied }
}

/**
 * Copie bornée d'un dossier choisi par l'utilisateur (import). Chaque entrée passe par
 * lstat : lien symbolique ou jonction (fichier ou dossier) → 'symlink', jamais suivi.
 * MARKET_SKIPPED_DIRS et *.pyc / *.pyo sont ignorés ; tout autre nom hors liste blanche
 * → 'forbidden-file' ; deux noms ne différant que par la casse → 'forbidden-file'.
 * Plafonds de MARKET_LIMITS : profondeur ('too-deep'), entrées visitées et fichiers
 * ('too-many-files'), taille par fichier et totale ('too-large'). `tests/` est conservé.
 * `dstDir` (qui ne doit pas exister) est supprimé en cas d'échec.
 */
export async function copyFolderBounded(srcDir: string, dstDir: string): Promise<CopyResult> {
  const result = await copyFolderInner(srcDir, dstDir)
  if (!result.ok) await removeTree(dstDir)
  return result
}

async function copyFolderInner(srcDir: string, dstDir: string): Promise<CopyResult> {
  const rootKind = await entryKind(srcDir)
  if (rootKind === 'link') return fail('symlink')
  if (rootKind !== 'dir') return fail('source-invalid')
  try {
    await mkdir(dstDir, { recursive: false })
  } catch {
    return fail('io')
  }
  const copied: MarketFile[] = []
  // Chemin en minuscules → chemin réel : détecte « A.py » / « a.py » et « Tests » / « tests ».
  const seen = new Map<string, string>()
  let visited = 0
  let total = 0

  const claim = (rel: string): boolean => {
    const key = rel.toLowerCase()
    const previous = seen.get(key)
    if (previous !== undefined && previous !== rel) return false
    if (previous === undefined) seen.set(key, rel)
    return true
  }

  const visit = async (dir: string, rel: string, depth: number): Promise<CopyResult | null> => {
    let names: string[]
    try {
      names = (await readdir(dir)).sort()
    } catch {
      return fail('io')
    }
    for (const name of names) {
      if (++visited > MARKET_LIMITS.maxEntriesVisited) return fail('too-many-files')
      const abs = join(dir, name)
      const childRel = rel === '' ? name : `${rel}/${name}`
      let st: Stats
      try {
        st = await lstat(abs)
      } catch {
        return fail('io')
      }
      if (st.isSymbolicLink()) return fail('symlink', childRel)
      if (st.isDirectory()) {
        if (isSkippedDir(name)) continue
        // Un dossier à la profondeur maximale ne pourrait contenir aucun fichier admis.
        if (depth + 1 >= MARKET_LIMITS.maxDepth) return fail('too-deep', childRel)
        if (!isSafeModuleRelPath(childRel) || !claim(childRel)) return fail('forbidden-file', childRel)
        const nested = await visit(abs, childRel, depth + 1)
        if (nested) return nested
        continue
      }
      if (!st.isFile()) return fail('forbidden-file', childRel)
      if (isCompiledPython(name)) continue
      if (!isSafeModuleRelPath(childRel) || !isAllowedModuleFile(childRel)) return fail('forbidden-file', childRel)
      if (!claim(childRel)) return fail('forbidden-file', childRel)
      if (copied.length + 1 > MARKET_LIMITS.maxFiles) return fail('too-many-files')
      if (st.size > MARKET_LIMITS.maxFileBytes) return fail('too-large', childRel)
      if (total + st.size > MARKET_LIMITS.maxModuleBytes) return fail('too-large')
      const bytes = await readSmallBytes(abs, MARKET_LIMITS.maxFileBytes, { dev: st.dev, ino: st.ino })
      // Illisible, remplacé ou grossi entre lstat et la lecture.
      if (!bytes) return fail('io', childRel)
      total += bytes.length
      if (total > MARKET_LIMITS.maxModuleBytes) return fail('too-large')
      const written = await writeExclusive(dstDir, childRel, bytes)
      if (written === 'exists') return fail('forbidden-file', childRel)
      if (written !== 'ok') return fail('io')
      copied.push({ path: childRel, size: bytes.length, sha256: sha256Hex(bytes) })
    }
    return null
  }

  const failure = await visit(srcDir, '', 0)
  if (failure) return failure
  return { ok: true, files: copied.sort(byPath) }
}

/**
 * Empreintes de tous les fichiers d'un dossier de module installé, triées par chemin.
 * MARKET_SKIPPED_DIRS et *.pyc / *.pyo sont ignorés à toute profondeur ; tout autre
 * fichier compte (un fichier ajouté, retiré ou modifié change donc l'empreinte de
 * l'arbre). null si le dossier n'est pas un vrai dossier, contient un lien ou une
 * entrée spéciale, ou dépasse un plafond : l'appelant le traite comme « modifié ».
 */
export async function hashInstalledTree(dir: string): Promise<MarketFile[] | null> {
  if ((await entryKind(dir)) !== 'dir') return null
  const files: MarketFile[] = []
  let visited = 0
  let total = 0
  const visit = async (current: string, rel: string, depth: number): Promise<boolean> => {
    let names: string[]
    try {
      names = await readdir(current)
    } catch {
      return false
    }
    for (const name of names) {
      if (++visited > MARKET_LIMITS.maxEntriesVisited) return false
      const abs = join(current, name)
      const childRel = rel === '' ? name : `${rel}/${name}`
      let st: Stats
      try {
        st = await lstat(abs)
      } catch {
        return false
      }
      if (st.isSymbolicLink()) return false
      if (st.isDirectory()) {
        if (isSkippedDir(name)) continue
        if (depth + 1 >= MARKET_LIMITS.maxDepth) return false
        if (!(await visit(abs, childRel, depth + 1))) return false
        continue
      }
      if (!st.isFile()) return false
      if (isCompiledPython(name)) continue
      if (files.length + 1 > MARKET_LIMITS.maxFiles || st.size > MARKET_LIMITS.maxFileBytes) return false
      const bytes = await readSmallBytes(abs, MARKET_LIMITS.maxFileBytes, { dev: st.dev, ino: st.ino })
      if (!bytes) return false
      total += bytes.length
      if (total > MARKET_LIMITS.maxModuleBytes) return false
      files.push({ path: childRel, size: bytes.length, sha256: sha256Hex(bytes) })
    }
    return true
  }
  if (!(await visit(dir, '', 0))) return null
  return files.sort(byPath)
}

/** Empreinte de l'arbre installé ; null si illisible (voir hashInstalledTree). */
export async function installedTreeDigest(dir: string): Promise<string | null> {
  const files = await hashInstalledTree(dir)
  return files === null ? null : treeDigest(files)
}

// ─────────────────────────────────────────────────────────────────────
// Dossiers utilisateur
// ─────────────────────────────────────────────────────────────────────

/** Vrai dossier (pas un lien) contenant un fichier ordinaire manifest.yaml ? */
export async function isModuleFolder(dir: string): Promise<boolean> {
  return (await entryKind(dir)) === 'dir' && (await entryKind(join(dir, MANIFEST_FILE))) === 'file'
}

/**
 * Noms des vrais dossiers (jamais un lien ni une jonction) directement sous
 * `userModulesDir` qui portent un slug valide et un fichier ordinaire manifest.yaml.
 * Liste vide si le dossier manque ou n'est pas un vrai dossier.
 */
export async function listUserDirs(userModulesDir: string): Promise<string[]> {
  const out: string[] = []
  for (const name of await userDirNames(userModulesDir)) {
    if (!isValidSlug(name)) continue
    if (await isModuleFolder(join(userModulesDir, name))) out.push(name)
  }
  return out.sort()
}

/** Noms bruts des entrées de `userModulesDir` (bornés) ; vide s'il n'est pas un vrai dossier. */
export async function userDirNames(userModulesDir: string): Promise<string[]> {
  if ((await entryKind(userModulesDir)) !== 'dir') return []
  try {
    return (await readdir(userModulesDir)).slice(0, MAX_USER_DIRS_SCANNED)
  } catch {
    return []
  }
}

// ─────────────────────────────────────────────────────────────────────
// Traces (userData/cosint-market.json)
// ─────────────────────────────────────────────────────────────────────

function parseRecord(raw: unknown): MarketRecord | null {
  if (!isRecord(raw)) return null
  const { slug, source, version, digest, installedAt } = raw
  if (!isValidSlug(slug)) return null
  if (source !== 'market' && source !== 'import') return null
  if (typeof version !== 'string' || version.length < 1 || version.length > 64) return null
  if (typeof digest !== 'string' || !SHA256_RE.test(digest)) return null
  return {
    slug,
    source,
    version,
    digest,
    installedAt: typeof installedAt === 'string' ? installedAt.slice(0, 64) : ''
  }
}

/**
 * État du fichier des traces :
 *  - 'absent'     : aucun fichier (première installation) ;
 *  - 'ok'         : lu et au format courant ;
 *  - 'unreadable' : le fichier EXISTE mais n'a pas pu être lu (erreur passagère, lien,
 *                   trop gros) ou porte un numéro de format inconnu (écrit par une
 *                   version plus récente) : il ne doit JAMAIS être réécrit, sous peine
 *                   d'effacer toutes les traces ;
 *  - 'corrupt'    : contenu qui n'est pas du JSON au format attendu : réécrit seulement
 *                   après mise de côté d'une copie (setAsideCorruptRecords).
 */
export type MarketRecordsState = 'absent' | 'ok' | 'unreadable' | 'corrupt'

export interface MarketRecordsRead {
  state: MarketRecordsState
  records: MarketRecord[]
}

/** Lecture à quatre états du fichier des traces (voir MarketRecordsState). Ne lève jamais. */
export async function readMarketRecordsState(file: string): Promise<MarketRecordsRead> {
  const kind = await entryKind(file)
  if (kind === 'missing') return { state: 'absent', records: [] }
  if (kind !== 'file') return { state: 'unreadable', records: [] }
  const bytes = await readSmallBytes(file, MAX_RECORD_BYTES)
  if (!bytes) {
    // Disparu entre lstat et la lecture : absent ; sinon illisible (EBUSY, EPERM, taille).
    return { state: (await entryKind(file)) === 'missing' ? 'absent' : 'unreadable', records: [] }
  }
  const data = safeJsonParse(bytes.toString('utf8'))
  if (!isRecord(data)) return { state: 'corrupt', records: [] }
  const schema = data['schema']
  if (typeof schema === 'number' && schema !== 1) return { state: 'unreadable', records: [] }
  if (schema !== 1 || !Array.isArray(data['records'])) return { state: 'corrupt', records: [] }
  const records: MarketRecord[] = []
  const seen = new Set<string>()
  for (const raw of data['records'].slice(0, MAX_RECORDS)) {
    const record = parseRecord(raw)
    if (!record || seen.has(record.slug)) continue
    seen.add(record.slug)
    records.push(record)
  }
  return { state: 'ok', records }
}

/**
 * Traces lues et validées, une par slug. Fichier absent, trop gros, illisible ou hors
 * format → liste vide (les modules concernés apparaissent alors comme « personnels ») ;
 * une trace invalide est ignorée seule. Ne lève jamais. Pour ÉCRIRE, passer par
 * readMarketRecordsState : une liste vide ne dit pas si le fichier peut être réécrit.
 */
export async function readMarketRecords(file: string): Promise<MarketRecord[]> {
  return (await readMarketRecordsState(file)).records
}

/**
 * Met de côté un fichier de traces corrompu (« cosint-market.json.corrupt-<date> ») avant
 * qu'il ne soit réécrit. Lève si le renommage échoue : rien n'est alors réécrit.
 */
export async function setAsideCorruptRecords(file: string, now: number = Date.now()): Promise<string> {
  const target = `${file}.corrupt-${now}-${randomBytes(2).toString('hex')}`
  await rename(file, target)
  return target
}

/** Écriture atomique (fichier temporaire puis rename). Lève en cas d'échec. */
export async function writeMarketRecords(file: string, records: readonly MarketRecord[]): Promise<void> {
  const sorted = [...records].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
  await writeFileAtomic(file, `${JSON.stringify({ schema: 1, records: sorted }, null, 2)}\n`)
}

// ─────────────────────────────────────────────────────────────────────
// Verrou entre instances
// ─────────────────────────────────────────────────────────────────────

/**
 * Fichier-verrou des opérations du Market, partagé par TOUTES les instances de
 * l'application qui utilisent ce userData (le verrou en mémoire de moduleMarket.ts ne
 * vaut que pour un processus). Son nom ne correspond pas à OP_DIR_RE : le balayage des
 * restes ne le touche pas.
 */
export function marketLockFile(userData: string): string {
  return join(marketStagingRoot(userData), 'market.lock')
}

export interface MarketLockOptions {
  selfPid: number
  isAlive: (pid: number) => boolean
  now: number
  /** Âge au-delà duquel un verrou sans pid lisible est tenu pour abandonné. */
  unreadableStaleMs?: number
}

const LOCK_UNREADABLE_STALE_MS = 10_000

/** pid inscrit dans le verrou ; null si absent ou illisible. */
async function lockOwner(file: string): Promise<number | null> {
  const bytes = await readSmallBytes(file, 32)
  const pid = bytes ? Number.parseInt(bytes.toString('utf8').trim(), 10) : NaN
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/** Le verrou est-il tenu par une AUTRE instance vivante ? */
async function lockHeldElsewhere(file: string, opts: MarketLockOptions): Promise<boolean> {
  let st: Stats
  try {
    st = await lstat(file)
  } catch {
    return false
  }
  const pid = await lockOwner(file)
  if (pid !== null) return pid !== opts.selfPid && opts.isAlive(pid)
  // Sans pid lisible : en cours d'écriture par une autre instance s'il est récent.
  return opts.now - st.mtimeMs < (opts.unreadableStaleMs ?? LOCK_UNREADABLE_STALE_MS)
}

/**
 * Prend le verrou entre instances (création exclusive « wx », pid dedans). 'busy' si une
 * autre instance vivante le tient ; un verrou laissé par un processus disparu (ou par ce
 * même pid, donc un reste) est repris. Le dossier de préparation doit exister.
 */
export async function acquireMarketLock(file: string, opts: MarketLockOptions): Promise<'ok' | 'busy' | 'io'> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile(file, `${opts.selfPid}\n`, { flag: 'wx' })
      return 'ok'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return 'io'
    }
    if (await lockHeldElsewhere(file, opts)) return 'busy'
    try {
      await rm(file, { force: true })
    } catch {
      return 'io'
    }
  }
  return 'busy'
}

/** Rend le verrou s'il est bien le nôtre. Ne lève jamais. */
export async function releaseMarketLock(file: string, selfPid: number): Promise<void> {
  try {
    if ((await lockOwner(file)) === selfPid) await rm(file, { force: true })
  } catch {
    // verrou déjà retiré : rien à rendre
  }
}

/**
 * Une autre instance vivante mène-t-elle une opération du Market ? Lu par les commandes
 * qui lancent Python (recherche, lint, création) avant de démarrer. Ne lève jamais.
 */
export async function marketLockedElsewhere(file: string, opts: MarketLockOptions): Promise<boolean> {
  try {
    return await lockHeldElsewhere(file, opts)
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────
// Renommage
// ─────────────────────────────────────────────────────────────────────

export type RenameFn = (from: string, to: string) => Promise<void>

export interface RenameOptions {
  /** Remplace fs.rename (tests : échec simulé). */
  rename?: RenameFn
  tries?: number
  delayMs?: number
}

/** rename avec quelques reprises (EBUSY / EPERM / EACCES : antivirus, indexeur, éditeur). */
export async function renameRetry(from: string, to: string, opts: RenameOptions = {}): Promise<void> {
  const doRename = opts.rename ?? rename
  const tries = opts.tries ?? 5
  const delayMs = opts.delayMs ?? 200
  for (let attempt = 0; ; attempt++) {
    try {
      await doRename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= tries || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw error
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)))
    }
  }
}

/** Code d'erreur d'un rename échoué : dossier tenu par un autre programme → 'locked'. */
export function renameErrorCode(error: unknown): 'locked' | 'io' {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'locked' : 'io'
}
