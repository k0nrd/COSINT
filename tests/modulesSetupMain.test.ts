/**
 * v2.0 — Environnement du moteur : empreinte du verrou dans le venv géré (I23) et cause
 * « python3-venv » nommée dans le journal de préparation (I17). Le VRAI modules.ts
 * (canaux `modules:status` et `modules:setup`), electron et runCli simulés : aucun venv
 * créé, aucun Python lancé, aucun réseau.
 *
 * Simulateur (même règle sous Windows et sous Linux) :
 *  - un exécutable NON absolu (`py`, `python3`, `python`, `python3.14`) est le Python système ;
 *  - pythonExecutableInVenv(<userData>/python-env) est le venv géré : il ne répond que si
 *    son dossier existe (la création du venv simulée le crée). Une autre écriture du même
 *    interpréteur (`managedAliasExe` : le chemin en MAJUSCULES sous Windows, bin/python3
 *    ailleurs) est traitée exactement comme lui ;
 *  - tout autre chemin absolu (le .venv de développement) ne répond pas, sauf dans les
 *    scénarios qui l'équipent exprès (exemptions).
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { lockFileDigest } from '../src/main/addonsCore'
import { pythonExecutableInVenv, type RunCliOptions, type RunCliResult } from '../src/main/cosintCli'
import type { ModulesStatus } from '../src/shared/cosintModules'

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  handlers: new Map<string, Handler>(),
  cli: null as null | ((exe: string, argv: string[], opts: RunCliOptions) => Promise<RunCliResult>)
}))

vi.mock('electron', () => ({
  app: {
    on: () => undefined,
    getVersion: () => '9.9.9',
    getPath: () => h.userData,
    getAppPath: () => h.appPath,
    isPackaged: false,
    quit: () => undefined
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 1, checkboxChecked: false })
  },
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      h.handlers.set(channel, fn)
    }
  },
  shell: { openPath: async () => '' },
  net: { fetch: async () => new Response('', { status: 500 }) }
}))

vi.mock('../src/main/windows', () => ({
  ownerIdOf: (sender: unknown) => {
    const id = (sender as { id?: unknown } | null)?.id
    return typeof id === 'number' ? id : -1
  },
  onWindowClosed: () => undefined,
  onWindowRendererGone: () => undefined,
  notifySharedChanged: () => undefined,
  broadcastToWindows: () => 0
}))

// L'exécutable est transmis au simulateur (même schéma que tests/addonsLifecycle.test.ts).
vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return {
    ...real,
    runCli: (exe: string, _pre: string[], argv: string[], opts: RunCliOptions) =>
      (h.cli as NonNullable<typeof h.cli>)(exe, argv, opts)
  }
})

// ─────────────────────────────────────────────────────────────────────
// Données communes
// ─────────────────────────────────────────────────────────────────────

const LOCK_LF = `# verrou de démonstration\ndemo==1.0.0 --hash=sha256:${'0123456789abcdef'.repeat(4)}\n`
/** Verrou écrit en CRLF dans la fausse racine, comme sur un poste Windows (.gitattributes : text=auto). */
const LOCK_ON_DISK = LOCK_LF.replace(/\n/g, '\r\n')
/** Empreinte attendue : celle du texte NORMALISÉ (LF), quelle que soit la fin de ligne du fichier. */
const LOCK_DIGEST = lockFileDigest(Buffer.from(LOCK_LF, 'utf8'))
/** Empreinte d'un verrou plus ancien (préparation faite avant une mise à jour). */
const OLD_DIGEST = lockFileDigest(Buffer.from(LOCK_LF.replace('1.0.0', '0.9.0'), 'utf8'))

const markerOf = (digest: string): string =>
  JSON.stringify({ lockSha256: digest, python: '3.12.1', preparedAt: '2026-11-01T00:00:00.000Z' })

/** Message de Debian/Ubuntu sans python3-venv, écrit sur STDOUT (texte de tests/addonsLifecycle.test.ts). */
const DEBIAN_STDOUT =
  'The virtual environment was not created successfully because ensurepip is not\navailable.  On Debian/Ubuntu systems, you need to install the python3-venv\npackage using the following command.\n\n    apt install python3.14-venv\n\nFailing command: /tmp/x/venv/bin/python3\n'
const DEBIAN_HINT = 'ensurepip / venv : sudo apt install python3.14-venv'

/** Premier Python système essayé par la résolution (pythonCandidates). */
const SYSTEM_PYTHON_PATH = process.platform === 'win32' ? 'py -3' : 'python3'

const READY_LINE = 'Environnement prêt.'

// ─────────────────────────────────────────────────────────────────────
// Monde simulé
// ─────────────────────────────────────────────────────────────────────

interface Scenario {
  /** Dossier python-env présent au départ : le venv géré répond. */
  venvExists?: boolean
  /** Le venv géré importe-t-il les dépendances (avant préparation) ? */
  managedImports?: boolean
  /** Le Python système importe-t-il les dépendances ? */
  systemImports?: boolean
  /** Contenu de python-env/cosint-env.json au départ ; absent si non précisé. */
  marker?: string
  /** Le .venv de développement (<racine cosint>/.venv) répond et importe tout. */
  devEquipped?: boolean
  /** Un interpréteur choisi dans les Paramètres (cosint-modules.json) répond et importe tout. */
  configuredEquipped?: boolean
  /**
   * L'interpréteur choisi dans les Paramètres (cosint-modules.json) désigne le venv géré
   * sous une autre écriture (`managedAliasExe`) : il répond et importe comme le venv géré.
   */
  configuredManagedAlias?: boolean
  /** Résultat simulé de `python -m venv` (réussite par défaut : le dossier est créé). */
  venv?: Partial<RunCliResult>
  /** Résultat simulé de pip (réussite par défaut : le venv géré importe ensuite tout). */
  pip?: Partial<RunCliResult>
}

interface World {
  venvDir: string
  managedExe: string
  /** Le même interpréteur du venv géré, écrit autrement (voir l'en-tête). */
  managedAliasExe: string
  devExe: string
  configuredExe: string
  markerFile: string
  lockFile: string
  managedImports: boolean
  systemImports: boolean
  devEquipped: boolean
  configuredEquipped: boolean
  venv: Partial<RunCliResult> | null
  pip: Partial<RunCliResult> | null
  venvArgv: string[] | null
  unexpected: string[]
}

interface FakeSender {
  id: number
  lines: string[]
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
  once(): void
  removeListener(): void
}

function sender(id: number, onLine?: (line: string) => void): FakeSender {
  const s: FakeSender = {
    id,
    lines: [],
    isDestroyed: () => false,
    send: (channel, payload) => {
      const event = payload as { runId?: string; type?: string; line?: string }
      if (channel === 'modules:event' && event.runId === 'setup' && event.type === 'progress' && typeof event.line === 'string') {
        s.lines.push(event.line)
        onLine?.(event.line)
      }
    },
    once: () => undefined,
    removeListener: () => undefined
  }
  return s
}

function result(over: Partial<RunCliResult> = {}): RunCliResult {
  return { code: 0, stdout: '', stderr: '', timedOut: false, cancelled: false, overflow: false, spawnError: null, ...over }
}

/** Relaie les lignes comme le vrai runCli (onStdoutLine / onStderrLine). */
function stream(res: RunCliResult, opts: RunCliOptions): void {
  for (const line of res.stdout.split(/\r?\n/)) if (line.trim() !== '') opts.onStdoutLine?.(line)
  for (const line of res.stderr.split(/\r?\n/)) if (line.trim() !== '') opts.onStderrLine?.(line)
}

function simulate(w: World): (exe: string, argv: string[], opts: RunCliOptions) => Promise<RunCliResult> {
  return async (exe, argv, opts) => {
    const isManaged = exe === w.managedExe || exe === w.managedAliasExe
    const isDev = exe === w.devExe
    const isConfigured = exe === w.configuredExe
    const isSystem = !isAbsolute(exe)
    const responds =
      isSystem ||
      (isManaged && existsSync(w.venvDir)) ||
      (isDev && w.devEquipped) ||
      (isConfigured && w.configuredEquipped)
    if (!responds) return result({ code: null, spawnError: `spawn ${exe} ENOENT` })

    // Sonde de version.
    if (argv.includes('import sys;print(sys.version)')) return result({ stdout: '3.12.1 (main, Nov 30 2026)\n' })

    // Contrôle des imports.
    if (argv[0] === '-c' && typeof argv[1] === 'string' && argv[1].startsWith('import cli.cosint')) {
      const imports = isManaged ? w.managedImports : isDev || isConfigured ? true : w.systemImports
      return imports ? result() : result({ code: 1, stderr: "ModuleNotFoundError: No module named 'httpx'\n" })
    }

    // Création du venv (par le Python système).
    if (argv[0] === '-I' && argv[1] === '-m' && argv[2] === 'venv') {
      w.venvArgv = argv
      if (w.venv) {
        const res = result(w.venv)
        stream(res, opts)
        return res
      }
      mkdirSync(w.venvDir, { recursive: true })
      // `--clear` vide le venv, fichier d'empreinte compris (comme Python).
      if (argv.includes('--clear')) {
        rmSync(w.markerFile, { force: true })
        w.managedImports = false
      }
      return result()
    }

    // pip (par le venv géré, sur une copie du verrou).
    if (argv[0] === '-I' && argv[1] === '-m' && argv[2] === 'pip') {
      if (!isManaged) w.unexpected.push(`pip lancé par ${exe}`)
      if (w.pip) {
        const res = result(w.pip)
        stream(res, opts)
        return res
      }
      w.managedImports = true
      return result({ stdout: 'Successfully installed demo-1.0.0\n' })
    }

    if (argv.includes('--version')) return result({ stdout: 'cosint 2.0.0\n' })

    w.unexpected.push(`${exe} ${argv.join(' ')}`)
    return result({ code: 1 })
  }
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const file = join(root, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
}

const roots: string[] = []

/**
 * Nouveau monde : modules.ts réimporté (vi.resetModules), sinon l'état « prêt » d'un
 * scénario précédent resterait en cache. Réseau autorisé : sans cela, le problème rendu
 * serait « network-disabled » (toStatus teste le réseau avant l'environnement).
 */
async function world(sc: Scenario = {}): Promise<{
  w: World
  s: FakeSender
  status: () => Promise<ModulesStatus>
  setup: () => Promise<ModulesStatus>
}> {
  vi.resetModules()
  h.handlers.clear()
  const root = mkdtempSync(join(tmpdir(), 'cosint-setup-main-'))
  roots.push(root)
  h.appPath = join(root, 'app')
  h.userData = join(root, 'userData')
  mkdirSync(h.userData, { recursive: true })
  const cosintRoot = join(h.appPath, 'cosint')
  writeTree(cosintRoot, { 'cli/cosint.py': '# stub\n', 'requirements.lock.txt': LOCK_ON_DISK })
  const venvDir = join(h.userData, 'python-env')
  const managedExe = pythonExecutableInVenv(venvDir, process.platform)
  const w: World = {
    venvDir,
    managedExe,
    managedAliasExe: process.platform === 'win32' ? managedExe.toUpperCase() : join(dirname(managedExe), 'python3'),
    devExe: pythonExecutableInVenv(join(cosintRoot, '.venv'), process.platform),
    configuredExe: join(root, 'choisi', process.platform === 'win32' ? 'python.exe' : 'python'),
    markerFile: join(venvDir, 'cosint-env.json'),
    lockFile: join(cosintRoot, 'requirements.lock.txt'),
    managedImports: sc.managedImports ?? false,
    systemImports: sc.systemImports ?? false,
    devEquipped: sc.devEquipped ?? false,
    configuredEquipped: sc.configuredEquipped ?? false,
    venv: sc.venv ?? null,
    pip: sc.pip ?? null,
    venvArgv: null,
    unexpected: []
  }
  if (sc.venvExists) mkdirSync(venvDir, { recursive: true })
  if (sc.marker !== undefined) writeFileSync(w.markerFile, sc.marker)
  if (sc.configuredEquipped) {
    writeFileSync(join(h.userData, 'cosint-modules.json'), JSON.stringify({ pythonPath: w.configuredExe }))
  }
  if (sc.configuredManagedAlias) {
    writeFileSync(join(h.userData, 'cosint-modules.json'), JSON.stringify({ pythonPath: w.managedAliasExe }))
  }
  h.cli = simulate(w)

  const { setupCosintModules } = await import('../src/main/modules')
  setupCosintModules()
  const call = async (channel: string, from: FakeSender, payload?: unknown): Promise<unknown> => {
    const handler = h.handlers.get(channel)
    if (!handler) throw new Error(`aucun gestionnaire pour ${channel}`)
    return handler({ sender: from }, payload)
  }
  const s = sender(1, (line) => {
    // Témoin d'ordre : l'empreinte doit exister AU MOMENT où « prêt » est annoncé.
    if (line === READY_LINE) readyAnnouncedWithMarker.push(existsSync(w.markerFile))
  })
  await call('modules:set-network-allowed', s, true)
  return {
    w,
    s,
    status: async () => (await call('modules:status', s)) as ModulesStatus,
    setup: async () => (await call('modules:setup', s)) as ModulesStatus
  }
}

/** Pour chaque « Environnement prêt. » envoyé : l'empreinte existait-elle déjà ? */
const readyAnnouncedWithMarker: boolean[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

// ─────────────────────────────────────────────────────────────────────
// Statut
// ─────────────────────────────────────────────────────────────────────

describe('modules:status — le venv géré n’est prêt qu’avec l’empreinte du verrou livré', () => {
  it('empreinte absente : à préparer (env-missing), même si les imports passent', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true })
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing', pythonPath: w.managedExe })
    expect(w.unexpected).toEqual([])
  })

  it('empreinte différente (verrou rafraîchi par une mise à jour) : à préparer', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, marker: markerOf(OLD_DIGEST) })
    expect(OLD_DIGEST).not.toBe(LOCK_DIGEST)
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing', pythonPath: w.managedExe })
  })

  it('fichier d’empreinte illisible (JSON cassé) : à préparer', async () => {
    const { status } = await world({ venvExists: true, managedImports: true, marker: '{ "lockSha256": "' })
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })

  it('fichier d’empreinte trop gros (plus de 4 Ko), même avec la bonne empreinte : à préparer', async () => {
    const padded = JSON.stringify({ lockSha256: LOCK_DIGEST, python: '3.12.1', pad: 'x'.repeat(5000) })
    const { status } = await world({ venvExists: true, managedImports: true, marker: padded })
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })

  it('verrou livré illisible (absent) : à préparer, même avec une empreinte', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, marker: markerOf(LOCK_DIGEST) })
    unlinkSync(w.lockFile)
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })

  it('empreinte égale à celle du verrou (fichier en CRLF) : prêt, avec le venv géré', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, marker: markerOf(LOCK_DIGEST) })
    expect(lockFileDigest(readFileSync(w.lockFile))).toBe(LOCK_DIGEST)
    expect(await status()).toMatchObject({
      ready: true,
      envReady: true,
      problem: null,
      pythonPath: w.managedExe,
      pythonVersion: '3.12.1',
      cosintVersion: '2.0.0'
    })
    expect(w.unexpected).toEqual([])
  })

  it('bonne empreinte mais imports cassés : pas prêt (les deux conditions sont exigées)', async () => {
    const { status } = await world({ venvExists: true, managedImports: false, marker: markerOf(LOCK_DIGEST) })
    expect(await status()).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })

  it('exemption : le venv géré ne répond pas, le Python système importe tout → prêt sans empreinte', async () => {
    const { w, status } = await world({ systemImports: true })
    expect(await status()).toMatchObject({ ready: true, envReady: true, problem: null, pythonPath: SYSTEM_PYTHON_PATH })
    expect(existsSync(w.markerFile)).toBe(false)
  })

  it('exemption : un interpréteur choisi dans les Paramètres, équipé, est prêt sans empreinte', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, configuredEquipped: true })
    expect(await status()).toMatchObject({ ready: true, envReady: true, pythonPath: w.configuredExe })
    expect(existsSync(w.markerFile)).toBe(false)
  })

  it('exemption : venv géré sans empreinte, .venv de développement équipé → retenu, prêt', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, devEquipped: true })
    expect(await status()).toMatchObject({ ready: true, envReady: true, pythonPath: w.devExe })
  })

  // Pas une exemption : choisi à la main, mais RANGÉ dans le venv géré (autre écriture du
  // même interpréteur). Contrôlé comme le venv géré.
  it('interpréteur choisi à la main = venv géré sous une autre écriture, imports OK, sans empreinte : à préparer', async () => {
    const { w, status } = await world({ venvExists: true, managedImports: true, configuredManagedAlias: true })
    expect(w.managedAliasExe).not.toBe(w.managedExe)
    expect(await status()).toMatchObject({
      ready: false,
      envReady: false,
      problem: 'env-missing',
      pythonPath: w.managedAliasExe
    })
    expect(w.unexpected).toEqual([])
  })

  it('interpréteur choisi à la main = venv géré sous une autre écriture, avec la bonne empreinte : prêt', async () => {
    const { w, status } = await world({
      venvExists: true,
      managedImports: true,
      configuredManagedAlias: true,
      marker: markerOf(LOCK_DIGEST)
    })
    expect(await status()).toMatchObject({ ready: true, envReady: true, problem: null, pythonPath: w.managedAliasExe })
    expect(w.unexpected).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Préparation
// ─────────────────────────────────────────────────────────────────────

describe('modules:setup — empreinte écrite après une préparation réussie, et seulement là', () => {
  it('réussite (aucun venv) : cosint-env.json porte la bonne empreinte, « prêt » ensuite, sans relancer', async () => {
    readyAnnouncedWithMarker.length = 0
    const { w, s, status, setup } = await world()
    expect(await status()).toMatchObject({ ready: false, problem: 'env-missing' })

    const after = await setup()
    expect(w.unexpected).toEqual([])
    expect(w.venvArgv).not.toBeNull()
    expect(w.venvArgv).not.toContain('--clear')
    expect(existsSync(w.markerFile)).toBe(true)
    const marker = JSON.parse(readFileSync(w.markerFile, 'utf8')) as Record<string, unknown>
    // Verrou en CRLF sur le disque : l'empreinte est celle du texte normalisé.
    expect(marker.lockSha256).toBe(LOCK_DIGEST)
    expect(marker.python).toBe('3.12.1')
    expect(typeof marker.preparedAt).toBe('string')
    expect(Number.isNaN(Date.parse(marker.preparedAt as string))).toBe(false)
    // Aucun fichier temporaire de l'écriture atomique ne traîne.
    expect(readdirSync(w.venvDir).filter((name) => name.includes('.tmp-'))).toEqual([])

    expect(s.lines).toContain(READY_LINE)
    expect(s.lines[s.lines.length - 1]).toBe(READY_LINE)
    // L'empreinte existait déjà quand « prêt » a été annoncé.
    expect(readyAnnouncedWithMarker).toEqual([true])

    // Le statut rendu par la préparation, puis relu : prêt, avec le venv géré.
    expect(after).toMatchObject({ ready: true, envReady: true, problem: null, pythonPath: w.managedExe })
    expect(await status()).toMatchObject({ ready: true, envReady: true, pythonPath: w.managedExe })
  })

  it('venv préparé avant (imports OK, empreinte d’un ancien verrou) : pas de --clear, empreinte réécrite, prêt', async () => {
    const { w, s, status, setup } = await world({ venvExists: true, managedImports: true, marker: markerOf(OLD_DIGEST) })
    expect(await status()).toMatchObject({ ready: false, problem: 'env-missing', pythonPath: w.managedExe })

    const after = await setup()
    // Seule l'empreinte différait : le venv n'est pas vidé, pip remet les versions épinglées.
    expect(w.venvArgv).not.toBeNull()
    expect(w.venvArgv).not.toContain('--clear')
    expect((JSON.parse(readFileSync(w.markerFile, 'utf8')) as { lockSha256: string }).lockSha256).toBe(LOCK_DIGEST)
    expect(s.lines[s.lines.length - 1]).toBe(READY_LINE)
    expect(after).toMatchObject({ ready: true, envReady: true, pythonPath: w.managedExe })
  })

  it('venv dont les imports sont cassés : vidé (--clear), puis préparé et prêt', async () => {
    const { w, setup } = await world({ venvExists: true, managedImports: false, marker: markerOf(LOCK_DIGEST) })
    const after = await setup()
    expect(w.venvArgv).toContain('--clear')
    expect((JSON.parse(readFileSync(w.markerFile, 'utf8')) as { lockSha256: string }).lockSha256).toBe(LOCK_DIGEST)
    expect(after).toMatchObject({ ready: true, envReady: true })
  })

  it('pip échoue : aucune empreinte écrite, l’environnement reste à préparer (même si les imports passent)', async () => {
    const { w, s, setup } = await world({
      venvExists: true,
      managedImports: true,
      pip: { code: 1, stderr: 'ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device\n' }
    })
    const after = await setup()
    expect(existsSync(w.markerFile)).toBe(false)
    expect(s.lines).not.toContain(READY_LINE)
    expect(s.lines[s.lines.length - 1]).toBe('ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device')
    expect(after).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })

  it('écriture de l’empreinte impossible : échec fermé, jamais « prêt »', async () => {
    // Un dossier occupe la place du fichier d'empreinte : le renommage atomique échoue.
    const { w, s, setup } = await world({ venvExists: true, managedImports: true })
    mkdirSync(join(w.markerFile, 'occupe'), { recursive: true })
    const after = await setup()
    expect(s.lines).not.toContain(READY_LINE)
    expect(s.lines[s.lines.length - 1]).toBe('Échec de la préparation de l\'environnement.')
    expect(after).toMatchObject({ ready: false, envReady: false, problem: 'env-missing' })
  })
})

describe('modules:setup — cause « python3-venv » nommée en dernière ligne du journal (I17)', () => {
  it('venv échoue avec le message de Debian sur stdout : dernière ligne = la commande apt exacte', async () => {
    const { w, s, setup } = await world({ venv: { code: 1, stdout: DEBIAN_STDOUT } })
    const after = await setup()
    expect(s.lines[s.lines.length - 1]).toBe(DEBIAN_HINT)
    // Une seule fois, après la ligne d'échec habituelle.
    expect(s.lines.filter((line) => line === DEBIAN_HINT)).toHaveLength(1)
    expect(s.lines[s.lines.length - 2]).toBe('Échec de la création de l\'environnement.')
    expect(existsSync(w.markerFile)).toBe(false)
    expect(after).toMatchObject({ ready: false, envReady: false })
  })

  it('venv échoue avec « Permission denied » : aucune indication ensurepip', async () => {
    const { s, setup } = await world({
      venv: { code: 1, stderr: "Error: [Errno 13] Permission denied: '/home/x/.config/COSINT/python-env'\n" }
    })
    await setup()
    expect(s.lines.some((line) => line.startsWith('ensurepip / venv'))).toBe(false)
    expect(s.lines[s.lines.length - 1]).toBe("Error: [Errno 13] Permission denied: '/home/x/.config/COSINT/python-env'")
  })

  it('venv interrompu (délai dépassé) : aucune indication, même avec le message de Debian', async () => {
    const { s, setup } = await world({ venv: { code: null, timedOut: true, stdout: DEBIAN_STDOUT } })
    await setup()
    expect(s.lines.some((line) => line.startsWith('ensurepip / venv'))).toBe(false)
  })

  it('venv échoue avec « No module named venv » sur STDERR, stdout vide : l’indication est trouvée dans stderr', async () => {
    const { w, s, setup } = await world({ venv: { code: 1, stdout: '', stderr: '/usr/bin/python3: No module named venv\n' } })
    const after = await setup()
    // venvFailureHint (addonsCore.ts) : aucun « python3.X-venv » dans le texte → python3-venv.
    expect(s.lines[s.lines.length - 1]).toBe('ensurepip / venv : sudo apt install python3-venv')
    expect(s.lines[s.lines.length - 2]).toBe('/usr/bin/python3: No module named venv')
    expect(existsSync(w.markerFile)).toBe(false)
    expect(after).toMatchObject({ ready: false, envReady: false })
  })

  // Les deux cas suivants passent bien par le bloc d'échec de venv (code null ≠ 0) : la
  // dernière ligne est la ligne d'échec habituelle, et rien ne la suit.
  it('venv annulé : aucune indication, même avec le message de Debian sur stdout', async () => {
    const { s, setup } = await world({ venv: { code: null, cancelled: true, stdout: DEBIAN_STDOUT } })
    await setup()
    expect(s.lines.some((line) => line.startsWith('ensurepip / venv'))).toBe(false)
    expect(s.lines[s.lines.length - 1]).toBe('Échec de la création de l\'environnement.')
  })

  it('venv impossible à lancer (spawnError) : aucune indication, même avec le message de Debian sur stdout', async () => {
    const { s, setup } = await world({ venv: { code: null, spawnError: 'spawn py ENOENT', stdout: DEBIAN_STDOUT } })
    await setup()
    expect(s.lines.some((line) => line.startsWith('ensurepip / venv'))).toBe(false)
    expect(s.lines[s.lines.length - 1]).toBe('Échec de la création de l\'environnement.')
  })
})
