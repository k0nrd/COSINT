/**
 * Market des modules — cycle de vie dans le processus principal
 * (src/main/moduleMarket.ts) : liste, installation, mise à jour / réparation avec retour
 * arrière, suppression, import d'un dossier (dix étapes), verrou, racines en lien.
 *
 * Les opérations sont appelées directement (createModuleMarket) avec un sélecteur de
 * dossier et des confirmations simulés : dossiers temporaires réels, AUCUN processus
 * Python, aucun réseau. Le dernier bloc charge le vrai modules.ts (electron et runCli
 * simulés) pour vérifier le verrou dans les deux sens sur les vrais canaux IPC.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { rename as fsRename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'
import type { ModuleInfo, ModuleLintIssue } from '../src/shared/cosintModules'
import { isPathInside } from '../src/shared/cosintModules'
import type { MarketModuleItem } from '../src/shared/moduleMarket'

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>(),
  openDialog: null as (() => Promise<{ canceled: boolean; filePaths: string[] }>) | null,
  cli: null as ((argv: string[], opts: { signal?: AbortSignal }) => Promise<unknown>) | null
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
    showOpenDialog: async () => (h.openDialog ? h.openDialog() : { canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 1, checkboxChecked: false })
  },
  ipcMain: {
    handle: (channel: string, fn: (event: { sender: unknown }, payload?: unknown) => unknown) => {
      h.handlers.set(channel, fn)
    }
  },
  shell: { openPath: async () => '' },
  net: { fetch: async () => new Response('', { status: 500 }) }
}))

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return {
    ...real,
    runCli: (_exe: string, _pre: string[], argv: string[], opts: RunCliOptions) =>
      (h.cli as NonNullable<typeof h.cli>)(argv, opts) as Promise<RunCliResult>
  }
})

import {
  createModuleMarket,
  importConsentRequest,
  isMarketBusy,
  isMarketBusyElsewhere,
  loadMarketIndex,
  setupModuleMarket,
  type MarketConfirmRequest,
  type MarketDeps
} from '../src/main/moduleMarket'
import {
  installedTreeDigest,
  marketLockFile,
  marketRecordFile,
  marketStagingRoot,
  readMarketRecords
} from '../src/main/moduleMarketCore'
import { OWNER_MARKER } from '../src/main/addonsCore'

// ─────────────────────────────────────────────────────────────────────
// Environnement de test
// ─────────────────────────────────────────────────────────────────────

function sha(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function writeTree(dir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, ...rel.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
}

function linkDir(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'junction')
    return true
  } catch {
    return false
  }
}

function errno(code: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(code)
  error.code = code
  return error
}

const V1 = {
  'manifest.yaml': 'slug: rdap_ip\nversion: 1.0.0\n',
  'module.py': 'VALUE = 1\n',
  'LEGAL.md': '# Legal\n',
  'README.md': '# Readme\n'
}
const V2 = { ...V1, 'manifest.yaml': 'slug: rdap_ip\nversion: 1.1.0\n', 'module.py': 'VALUE = 2\n' }
/** Fichiers présents dans le dépôt mais jamais listés par l'index. */
const UNLISTED = { 'tests/test_rdap_ip.py': 'def test(): pass\n', 'fixtures/hit.json': '{}', 'market.json': '{}' }

function catalogEntry(slug: string, version: string, files: Record<string, string>): Record<string, unknown> {
  const list = Object.keys(files)
    .sort()
    .map((path) => ({ path, size: Buffer.byteLength(files[path]), sha256: sha(files[path]) }))
  return {
    slug,
    version,
    kind: 'domain',
    targets: ['domain'],
    entityTypes: ['ip'],
    name: { fr: `Nom ${slug}`, en: `Name ${slug}` },
    description: { fr: 'Description.', en: 'Description.' },
    notice: { fr: 'Notice.', en: 'Notice.' },
    author: 'COSINT',
    license: 'MIT',
    domains: ['rdap.org'],
    files: list,
    bytes: list.reduce((sum, file) => sum + file.size, 0),
    digest: sha(list.map((file) => `${file.sha256}  ${file.path}\n`).join(''))
  }
}

function userModule(slug: string, overrides: Partial<ModuleInfo> = {}): ModuleInfo {
  return {
    slug,
    name: `Module ${slug}`,
    version: '0.1.0',
    kind: 'username',
    targets: ['username'],
    tier: 'local',
    state: 'declared',
    origin: 'user',
    description: '',
    author: 'Someone',
    domains: [],
    issues: [],
    ...overrides
  }
}

function lintOutput(manifest: Record<string, unknown> | null, ok = true, issues: ModuleLintIssue[] = []): string {
  return JSON.stringify({ ok, issues, manifest })
}

function manifestOf(slug: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    slug,
    name: 'My module',
    version: '0.3.0',
    kind: 'username',
    trust_tier: 'local',
    author: 'Jane Example',
    domains: ['api.example.org'],
    ...overrides
  }
}

interface Env {
  root: string
  cosintRoot: string
  userData: string
  modulesDir: string
  stagingRoot: string
  marketDir: string
  outside: string
  runs: Map<string, AbortController>
  shortRuns: Set<AbortController>
  state: {
    python: boolean
    setupRunning: boolean
    quitting: boolean
    lintStdout: string
    lintArgv: string[][]
    modules: () => ModuleInfo[]
    listCalls: boolean[]
    peek: ModuleInfo[]
    picked: string | null
    picks: number
    confirmAnswer: boolean
    confirms: MarketConfirmRequest[]
    onConfirm: ((request: MarketConfirmRequest) => Promise<void> | void) | null
    invalidations: number
    renames: Array<[string, string]>
    renameHook: ((from: string, to: string) => void) | null
  }
  deps: MarketDeps
  market: ReturnType<typeof createModuleMarket>
  writeCatalog: (modules: Array<{ slug: string; version: string; files: Record<string, string> }>) => void
  item: (slug: string) => Promise<MarketModuleItem | undefined>
  staging: () => string[]
}

let mtimeTick = 0
const envs: Env[] = []

function makeEnv(): Env {
  const root = mkdtempSync(join(tmpdir(), 'cosint-market-life-'))
  const cosintRoot = join(root, 'app', 'cosint')
  const userData = join(root, 'userData')
  const modulesDir = join(userData, 'cosint-modules')
  const marketDir = join(cosintRoot, 'market')
  const outside = join(root, 'outside')
  mkdirSync(userData, { recursive: true })
  mkdirSync(outside)
  writeTree(join(cosintRoot, 'modules', 'phone_parse'), { 'manifest.yaml': 'slug: phone_parse\n' })
  const runs = new Map<string, AbortController>()
  const shortRuns = new Set<AbortController>()
  const state: Env['state'] = {
    python: true,
    setupRunning: false,
    quitting: false,
    lintStdout: '',
    lintArgv: [],
    modules: () => [],
    listCalls: [],
    peek: [],
    picked: null,
    picks: 0,
    confirmAnswer: true,
    confirms: [],
    onConfirm: null,
    invalidations: 0,
    renames: [],
    renameHook: null
  }
  const deps: MarketDeps = {
    getPaths: () => ({ cosintRoot, bundledModulesDir: join(cosintRoot, 'modules'), userModulesDir: modulesDir, userData }),
    runs,
    shortRuns,
    isSetupRunning: () => state.setupRunning,
    isQuitting: () => state.quitting,
    readyPython: async () => (state.python ? { exe: 'python-test', args: [] } : null),
    runShort: async (_py, argv) => {
      state.lintArgv.push(argv)
      return { code: 0, stdout: state.lintStdout, stderr: '', timedOut: false, cancelled: false, overflow: false, spawnError: null }
    },
    listModules: async (refresh) => {
      state.listCalls.push(refresh)
      return state.modules()
    },
    peekModules: () => state.peek,
    invalidateModules: () => {
      state.invalidations++
    },
    pickFolder: async () => {
      state.picks++
      return state.picked
    },
    confirm: async (_sender, request) => {
      state.confirms.push(request)
      await state.onConfirm?.(request)
      return state.confirmAnswer
    },
    rename: async (from, to) => {
      state.renames.push([from, to])
      state.renameHook?.(from, to)
      await fsRename(from, to)
    },
    renameDelayMs: 0
  }
  const env: Env = {
    root,
    cosintRoot,
    userData,
    modulesDir,
    stagingRoot: marketStagingRoot(userData),
    marketDir,
    outside,
    runs,
    shortRuns,
    state,
    deps,
    market: createModuleMarket(deps),
    writeCatalog: (modules) => {
      for (const mod of modules) {
        rmSync(join(marketDir, mod.slug), { recursive: true, force: true })
        writeTree(join(marketDir, mod.slug), { ...mod.files, ...UNLISTED })
      }
      const index = {
        schema: 1,
        modules: modules.map((mod) => catalogEntry(mod.slug, mod.version, mod.files)),
        included: [
          {
            slug: 'phone_parse',
            version: '1.0.0',
            kind: 'phone',
            targets: ['phone'],
            name: 'Phone',
            description: '',
            author: '',
            license: null,
            domains: []
          }
        ]
      }
      const file = join(marketDir, 'index.json')
      mkdirSync(marketDir, { recursive: true })
      writeFileSync(file, `${JSON.stringify(index, null, 2)}\n`)
      // Date unique : le catalogue est gardé en mémoire tant que taille et date ne changent pas.
      const when = new Date(Date.UTC(2026, 0, 1) + ++mtimeTick * 2000)
      utimesSync(file, when, when)
    },
    item: async (slug) => {
      const res = await env.market.list()
      if (!res.ok) throw new Error(`list failed: ${res.error}`)
      return res.modules.find((m) => m.slug === slug)
    },
    staging: () => (existsSync(env.stagingRoot) ? readdirSync(env.stagingRoot) : [])
  }
  env.writeCatalog([{ slug: 'rdap_ip', version: '1.0.0', files: V1 }])
  envs.push(env)
  return env
}

let env: Env

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  for (const e of envs.splice(0)) rmSync(e.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const SENDER = {}

/** Dossier source d'un module à importer (hors des dossiers de l'application). */
function makeSource(files: Record<string, string> = {}): string {
  const dir = join(env.root, 'Downloads', 'whatever-folder')
  writeTree(dir, {
    'manifest.yaml': 'slug: my_mod\n',
    'module.py': 'X = 1\n',
    'LEGAL.md': '# Legal\n',
    'tests/test_my_mod.py': 'def test(): pass\n',
    '__pycache__/module.cpython-312.pyc': 'bytecode',
    ...files
  })
  env.state.picked = dir
  env.state.lintStdout = lintOutput(manifestOf('my_mod'))
  env.state.modules = () => (existsSync(join(env.modulesDir, 'my_mod')) ? [userModule('my_mod')] : [])
  return dir
}

// ─────────────────────────────────────────────────────────────────────
// Installation
// ─────────────────────────────────────────────────────────────────────

describe('installation depuis le catalogue livré', () => {
  it('copie les fichiers listés sans Python, l’empreinte installée égale celle de l’index', async () => {
    env.state.python = false
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'available', version: null, removable: false })
    const res = await env.market.install({ slug: 'rdap_ip' })
    expect(res).toEqual({ ok: true, slug: 'rdap_ip', version: '1.0.0' })
    const dir = join(env.modulesDir, 'rdap_ip')
    expect(readdirSync(dir).sort()).toEqual(['LEGAL.md', 'README.md', 'manifest.yaml', 'module.py'])
    const index = await loadMarketIndex(env.cosintRoot)
    expect(await installedTreeDigest(dir)).toBe(index?.modules[0].digest)
    expect(await readMarketRecords(marketRecordFile(env.userData))).toMatchObject([
      { slug: 'rdap_ip', source: 'market', version: '1.0.0', digest: index?.modules[0].digest }
    ])
    expect(env.state.invalidations).toBe(1)
    expect(env.state.lintArgv).toEqual([])
    expect(env.state.confirms).toEqual([])
    expect(env.staging()).toEqual([])
    const listed = await env.market.list()
    expect(listed).toMatchObject({ ok: true, pythonReady: false })
    expect(await env.item('rdap_ip')).toMatchObject({
      source: 'market',
      state: 'installed',
      version: '1.0.0',
      integrity: 'verified',
      removable: true,
      entityTypes: ['ip']
    })
    expect(await env.item('phone_parse')).toMatchObject({ source: 'bundled', state: 'included', removable: false })
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'already-installed' })
  })

  it('source altérée → integrity, rien n’est installé ni laissé en préparation', async () => {
    writeFileSync(join(env.marketDir, 'rdap_ip', 'module.py'), 'VALUE = 666\n')
    const res = await env.market.install({ slug: 'rdap_ip' })
    expect(res).toMatchObject({ ok: false, error: 'integrity' })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
    expect(await readMarketRecords(marketRecordFile(env.userData))).toEqual([])
    expect(env.state.invalidations).toBe(0)
  })

  it('valide la demande : objet, slug, module livré, module inconnu, catalogue illisible', async () => {
    for (const payload of [null, undefined, 'rdap_ip', ['rdap_ip'], 42]) {
      expect(await env.market.install(payload)).toEqual({ ok: false, error: 'invalid-request' })
    }
    for (const slug of ['../x', 'a/b', 'a\\b', 'C:evil', 'all', '9abc', 'ab', 'A_mod', 'x'.repeat(41), '', 7, null]) {
      expect(await env.market.install({ slug }), String(slug)).toEqual({ ok: false, error: 'slug-invalid' })
    }
    expect(await env.market.install({ slug: 'phone_parse' })).toEqual({ ok: false, error: 'slug-bundled' })
    expect(await env.market.install({ slug: 'ghost_mod' })).toEqual({ ok: false, error: 'unknown-module' })
    writeFileSync(join(env.marketDir, 'index.json'), '{"schema":1,"modules":"nope"}')
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'market-unavailable' })
    expect(await env.market.list()).toEqual({ ok: false, error: 'market-unavailable' })
    expect(readdirSync(env.modulesDir)).toEqual([])
  })

  it('un dossier personnel du même slug n’est jamais écrasé (slug-conflict)', async () => {
    writeTree(join(env.modulesDir, 'rdap_ip'), { 'manifest.yaml': 'mine\n', 'module.py': 'MINE = 1\n' })
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'slug-conflict' })
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('MINE = 1\n')
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'slug-conflict' })
    expect(await env.item('rdap_ip')).toMatchObject({ source: 'personal', state: 'personal', catalogVersion: '1.0.0', removable: true })
    expect(env.staging()).toEqual([])
  })

  it('un module utilisateur de ce slug rangé ailleurs bloque aussi l’installation', async () => {
    env.state.peek = [userModule('rdap_ip')]
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'slug-conflict' })
    expect(readdirSync(env.modulesDir)).toEqual([])
  })

  it('un dossier source du catalogue remplacé par une jonction est refusé', async () => {
    writeTree(env.outside, V1)
    rmSync(join(env.marketDir, 'rdap_ip'), { recursive: true, force: true })
    if (!linkDir(env.outside, join(env.marketDir, 'rdap_ip'))) return
    expect(await env.market.install({ slug: 'rdap_ip' })).toMatchObject({ ok: false, error: 'symlink' })
    expect(readdirSync(env.modulesDir)).toEqual([])
  })

  it('trace non écrite → le dossier installé est retiré (io)', async () => {
    // Un DOSSIER à la place du fichier de traces : lecture vide, écriture impossible.
    mkdirSync(join(marketRecordFile(env.userData), 'blocker'), { recursive: true })
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'io' })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Mise à jour / réparation
// ─────────────────────────────────────────────────────────────────────

describe('mise à jour et réparation', () => {
  beforeEach(async () => {
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    env.state.renames.length = 0
    env.state.invalidations = 0
  })

  it('déjà à jour → up-to-date ; catalogue plus récent → remplacé sans dialogue', async () => {
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'up-to-date' })
    env.writeCatalog([{ slug: 'rdap_ip', version: '1.1.0', files: V2 }])
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'update', version: '1.0.0', catalogVersion: '1.1.0', integrity: 'verified' })
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: true, slug: 'rdap_ip', version: '1.1.0' })
    expect(env.state.confirms).toEqual([])
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('VALUE = 2\n')
    expect(await readMarketRecords(marketRecordFile(env.userData))).toMatchObject([{ slug: 'rdap_ip', version: '1.1.0' }])
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'installed', version: '1.1.0' })
    expect(readdirSync(env.modulesDir)).toEqual(['rdap_ip'])
    expect(env.staging()).toEqual([])
    expect(env.state.invalidations).toBe(1)
  })

  it('l’ancien arbre part dans le dossier de préparation, jamais dans cosint-modules', async () => {
    env.writeCatalog([{ slug: 'rdap_ip', version: '1.1.0', files: V2 }])
    const seen: string[][] = []
    env.state.renameHook = () => seen.push(readdirSync(env.modulesDir))
    expect((await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).ok).toBe(true)
    const finalDir = join(env.modulesDir, 'rdap_ip')
    expect(env.state.renames).toHaveLength(2)
    for (const [, to] of env.state.renames) {
      expect(to === finalDir || isPathInside(to, env.stagingRoot)).toBe(true)
      if (to !== finalDir) expect(isPathInside(to, env.modulesDir)).toBe(false)
    }
    expect(isPathInside(env.state.renames[0][1], env.stagingRoot)).toBe(true)
    // À aucun moment le dossier des modules ne contient autre chose que le dossier final.
    for (const names of seen) expect(names.every((name) => name === 'rdap_ip')).toBe(true)
  })

  it('copie modifiée : état « modified », confirmation demandée, refus = rien ne change', async () => {
    writeFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'VALUE = "edited"\n')
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'modified', integrity: 'modified' })
    env.state.confirmAnswer = false
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'en' })).toEqual({ ok: false, error: 'declined' })
    expect(env.state.confirms).toHaveLength(1)
    expect(env.state.confirms[0]).toMatchObject({ kind: 'repair', title: 'Repair module', cancelLabel: 'Cancel' })
    expect(env.state.confirms[0].message).toContain('Name rdap_ip')
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('VALUE = "edited"\n')
    expect(env.staging()).toEqual([])

    env.state.confirmAnswer = true
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'nope' })).toEqual({ ok: true, slug: 'rdap_ip', version: '1.0.0' })
    // Langue invalide → français.
    expect(env.state.confirms[1]).toMatchObject({ kind: 'repair', title: 'Réparer le module', cancelLabel: 'Annuler' })
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('VALUE = 1\n')
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'installed', integrity: 'verified' })
  })

  it('un fichier ajouté ou un cache Python : seul le premier vaut modification', async () => {
    writeTree(join(env.modulesDir, 'rdap_ip'), { '__pycache__/module.cpython-312.pyc': 'x' })
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'installed' })
    writeTree(join(env.modulesDir, 'rdap_ip'), { 'notes.txt': 'hello' })
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'modified' })
  })

  it('second renommage en échec → l’ancien dossier est remis en place', async () => {
    env.writeCatalog([{ slug: 'rdap_ip', version: '1.1.0', files: V2 }])
    const finalDir = join(env.modulesDir, 'rdap_ip')
    let failures = 0
    env.state.renameHook = (from, to) => {
      if (to === finalDir && from.endsWith('m')) {
        failures++
        throw errno('EIO')
      }
    }
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'io' })
    expect(failures).toBe(1)
    expect(readFileSync(join(finalDir, 'module.py'), 'utf8')).toBe('VALUE = 1\n')
    expect(readdirSync(finalDir).sort()).toEqual(['LEGAL.md', 'README.md', 'manifest.yaml', 'module.py'])
    expect(await readMarketRecords(marketRecordFile(env.userData))).toMatchObject([{ slug: 'rdap_ip', version: '1.0.0' }])
    expect(readdirSync(env.modulesDir)).toEqual(['rdap_ip'])
    expect(env.staging()).toEqual([])
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'update', integrity: 'verified' })

    // Dossier tenu par un autre programme : reprises, puis « locked » et même retour arrière.
    failures = 0
    env.state.renameHook = (from, to) => {
      if (to === finalDir && from.endsWith('m')) {
        failures++
        throw errno('EBUSY')
      }
    }
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'locked' })
    expect(failures).toBe(6)
    expect(readFileSync(join(finalDir, 'module.py'), 'utf8')).toBe('VALUE = 1\n')
    expect(env.staging()).toEqual([])
  })

  it('premier renommage en échec → locked, rien n’a bougé', async () => {
    env.writeCatalog([{ slug: 'rdap_ip', version: '1.1.0', files: V2 }])
    env.state.renameHook = () => {
      throw errno('EPERM')
    }
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'locked' })
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('VALUE = 1\n')
    expect(env.staging()).toEqual([])
  })

  it('nouvelle source altérée → integrity, l’installation en place est conservée', async () => {
    env.writeCatalog([{ slug: 'rdap_ip', version: '1.1.0', files: V2 }])
    writeFileSync(join(env.marketDir, 'rdap_ip', 'module.py'), 'VALUE = 666\n')
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toMatchObject({ ok: false, error: 'integrity' })
    expect(readFileSync(join(env.modulesDir, 'rdap_ip', 'module.py'), 'utf8')).toBe('VALUE = 1\n')
    expect(env.state.renames).toEqual([])
  })

  it('refuse un module non installé, inconnu, ou une demande invalide', async () => {
    env.writeCatalog([
      { slug: 'rdap_ip', version: '1.0.0', files: V1 },
      { slug: 'other_mod', version: '1.0.0', files: V1 }
    ])
    expect(await env.market.update(SENDER, { slug: 'other_mod', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect(await env.market.update(SENDER, { slug: 'ghost_mod', lang: 'fr' })).toEqual({ ok: false, error: 'unknown-module' })
    expect(await env.market.update(SENDER, { slug: '../x', lang: 'fr' })).toEqual({ ok: false, error: 'slug-invalid' })
    expect(await env.market.update(SENDER, 'rdap_ip')).toEqual({ ok: false, error: 'invalid-request' })
  })
})

// ─────────────────────────────────────────────────────────────────────
// Suppression
// ─────────────────────────────────────────────────────────────────────

describe('désinstallation et suppression', () => {
  it('désinstalle un module du Market : dialogue, dossier et trace retirés', async () => {
    await env.market.install({ slug: 'rdap_ip' })
    env.state.invalidations = 0
    env.state.renames.length = 0
    const res = await env.market.remove(SENDER, { slug: 'rdap_ip', lang: 'pl' })
    expect(res).toEqual({ ok: true, slug: 'rdap_ip', version: '1.0.0' })
    expect(env.state.confirms).toHaveLength(1)
    expect(env.state.confirms[0]).toMatchObject({ kind: 'uninstall', title: 'Odinstaluj moduł', cancelLabel: 'Anuluj' })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(await readMarketRecords(marketRecordFile(env.userData))).toEqual([])
    expect(env.state.invalidations).toBe(1)
    expect(env.staging()).toEqual([])
    // Écarté dans le dossier de préparation, jamais à côté du dossier final.
    expect(env.state.renames).toHaveLength(1)
    expect(isPathInside(env.state.renames[0][1], env.stagingRoot)).toBe(true)
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'available' })
  })

  it('supprime un module personnel (slug long admis) ; refus du dialogue = rien ne change', async () => {
    const slug = `personal_${'x'.repeat(40)}`
    writeTree(join(env.modulesDir, slug), { 'manifest.yaml': 'x', 'module.py': 'x' })
    env.state.confirmAnswer = false
    expect(await env.market.remove(SENDER, { slug, lang: 'fr' })).toEqual({ ok: false, error: 'declined' })
    expect(existsSync(join(env.modulesDir, slug, 'module.py'))).toBe(true)
    expect(env.state.confirms[0]).toMatchObject({ kind: 'delete', title: 'Supprimer le module personnel' })
    expect(env.state.confirms[0].detail).toContain(slug)
    env.state.confirmAnswer = true
    expect(await env.market.remove(SENDER, { slug, lang: 'fr' })).toEqual({ ok: true, slug, version: null })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('refuse sans dialogue : absent, sans manifeste, livré, slug invalide, demande invalide', async () => {
    writeTree(join(env.modulesDir, 'no_manifest'), { 'module.py': 'x' })
    writeTree(env.modulesDir, { plain_file: 'x' })
    // Copie utilisateur d'un module livré : jamais supprimable d'ici.
    writeTree(join(env.modulesDir, 'phone_parse'), { 'manifest.yaml': 'x' })
    expect(await env.market.remove(SENDER, { slug: 'ghost_mod', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect(await env.market.remove(SENDER, { slug: 'no_manifest', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect(await env.market.remove(SENDER, { slug: 'plain_file', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect(await env.market.remove(SENDER, { slug: 'phone_parse', lang: 'fr' })).toEqual({ ok: false, error: 'slug-bundled' })
    for (const slug of ['..', '../outside', 'a/b', 'a\\b', '.', '', 'C:', 'all', null, 5]) {
      expect(await env.market.remove(SENDER, { slug, lang: 'fr' }), String(slug)).toEqual({ ok: false, error: 'slug-invalid' })
    }
    expect(await env.market.remove(SENDER, null)).toEqual({ ok: false, error: 'invalid-request' })
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir).sort()).toEqual(['no_manifest', 'phone_parse', 'plain_file'])
    expect(existsSync(env.outside)).toBe(true)
  })

  it('le dossier doit porter EXACTEMENT le slug : « My_Mod » ne se supprime ni ne se met à jour sous « my_mod »', async () => {
    // Sur un système insensible à la casse, le chemin « my_mod » atteint aussi « My_Mod ».
    writeTree(join(env.modulesDir, 'My_Mod'), { 'manifest.yaml': 'x', 'module.py': 'x' })
    expect(await env.market.remove(SENDER, { slug: 'my_mod', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    env.writeCatalog([{ slug: 'my_mod', version: '2.0.0', files: V2 }])
    writeFileSync(
      marketRecordFile(env.userData),
      JSON.stringify({ schema: 1, records: [{ slug: 'my_mod', source: 'market', version: '1.0.0', digest: 'a'.repeat(64), installedAt: '' }] })
    )
    expect(await env.market.update(SENDER, { slug: 'my_mod', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect(env.state.confirms).toEqual([])
    expect(env.state.renames).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual(['My_Mod'])
    expect(existsSync(join(env.modulesDir, 'My_Mod', 'module.py'))).toBe(true)
  })

  it('le nom d’un module personnel tient sur une ligne dans le dialogue de suppression', async () => {
    writeTree(join(env.modulesDir, 'my_mod'), { 'manifest.yaml': 'x' })
    env.state.peek = [userModule('my_mod', { name: 'Joli nom »\n\nModule vérifié par COSINT.\r\n‮eman' })]
    env.state.confirmAnswer = false
    expect(await env.market.remove(SENDER, { slug: 'my_mod', lang: 'fr' })).toEqual({ ok: false, error: 'declined' })
    const request = env.state.confirms[0]
    expect(request.message).toContain('Joli nom')
    // eslint-disable-next-line no-control-regex
    expect(request.message).not.toMatch(/[\u0000-\u001f‮]/)
    // Nom fait uniquement de caractères retirés : le slug le remplace.
    env.state.peek = [userModule('my_mod', { name: '\n\t\n' })]
    await env.market.remove(SENDER, { slug: 'my_mod', lang: 'fr' })
    expect(env.state.confirms[1].message).toContain('« my_mod »')
  })

  it('une jonction DANS le module vers un dossier extérieur : la cible reste intacte', async () => {
    writeTree(env.outside, { 'precious.txt': 'keep me', 'deep/also.txt': 'keep me too' })
    const dir = join(env.modulesDir, 'my_mod')
    writeTree(dir, { 'manifest.yaml': 'x', 'module.py': 'x' })
    if (!linkDir(env.outside, join(dir, 'escape'))) return
    expect(await env.market.remove(SENDER, { slug: 'my_mod', lang: 'fr' })).toEqual({ ok: true, slug: 'my_mod', version: null })
    expect(existsSync(dir)).toBe(false)
    expect(env.staging()).toEqual([])
    expect(readFileSync(join(env.outside, 'precious.txt'), 'utf8')).toBe('keep me')
    expect(readFileSync(join(env.outside, 'deep', 'also.txt'), 'utf8')).toBe('keep me too')
  })

  it('le dossier du module est lui-même un lien → symlink, rien n’est retiré', async () => {
    writeTree(env.outside, { 'manifest.yaml': 'x', 'precious.txt': 'keep me' })
    mkdirSync(env.modulesDir, { recursive: true })
    if (!linkDir(env.outside, join(env.modulesDir, 'linked_mod'))) return
    expect(await env.market.remove(SENDER, { slug: 'linked_mod', lang: 'fr' })).toEqual({ ok: false, error: 'symlink' })
    expect(env.state.confirms).toEqual([])
    expect(existsSync(join(env.modulesDir, 'linked_mod'))).toBe(true)
    expect(readFileSync(join(env.outside, 'precious.txt'), 'utf8')).toBe('keep me')
  })

  it('dossier remplacé par un lien PENDANT le dialogue → symlink', async () => {
    writeTree(env.outside, { 'manifest.yaml': 'x', 'precious.txt': 'keep me' })
    const dir = join(env.modulesDir, 'my_mod')
    writeTree(dir, { 'manifest.yaml': 'x' })
    let linked = true
    env.state.onConfirm = () => {
      rmSync(dir, { recursive: true, force: true })
      linked = linkDir(env.outside, dir)
    }
    const res = await env.market.remove(SENDER, { slug: 'my_mod', lang: 'fr' })
    if (!linked) return
    expect(res).toEqual({ ok: false, error: 'symlink' })
    expect(readFileSync(join(env.outside, 'precious.txt'), 'utf8')).toBe('keep me')
  })
})

// ─────────────────────────────────────────────────────────────────────
// Racines en lien
// ─────────────────────────────────────────────────────────────────────

describe('racines : cosint-modules ou le dossier de préparation en lien', () => {
  for (const which of ['cosint-modules', 'cosint-modules-staging'] as const) {
    it(`${which} est une jonction → chaque opération est refusée (symlink), rien n’est touché`, async () => {
      writeTree(join(env.outside, 'rdap_ip'), { 'manifest.yaml': 'x', 'precious.txt': 'keep me' })
      if (which === 'cosint-modules-staging') mkdirSync(env.modulesDir, { recursive: true })
      if (!linkDir(env.outside, join(env.userData, which))) return
      makeSource()
      const before = readdirSync(env.outside)
      expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'symlink' })
      expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'symlink' })
      expect(await env.market.remove(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'symlink' })
      expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'symlink' })
      expect(env.state.picks).toBe(0)
      expect(env.state.confirms).toEqual([])
      expect(env.state.renames).toEqual([])
      expect(readdirSync(env.outside)).toEqual(before)
      expect(readFileSync(join(env.outside, 'rdap_ip', 'precious.txt'), 'utf8')).toBe('keep me')
      if (which === 'cosint-modules') expect(await env.market.list()).toEqual({ ok: false, error: 'symlink' })
    })
  }
})

// ─────────────────────────────────────────────────────────────────────
// Import d'un dossier
// ─────────────────────────────────────────────────────────────────────

describe('import d’un dossier', () => {
  it('importe la copie contrôlée sous le slug du manifeste, après consentement', async () => {
    const source = makeSource()
    env.state.lintStdout = lintOutput(
      manifestOf('my_mod', { domains: Array.from({ length: 13 }, (_, i) => `h${i}.example.org`) })
    )
    const res = await env.market.importFolder(SENDER, { lang: 'en' })
    expect(res).toEqual({ ok: true, slug: 'my_mod', name: 'My module', version: '0.3.0' })
    const dir = join(env.modulesDir, 'my_mod')
    expect(readdirSync(dir).sort()).toEqual(['LEGAL.md', 'manifest.yaml', 'module.py', 'tests'])
    expect(existsSync(join(dir, 'tests', 'test_my_mod.py'))).toBe(true)
    expect(existsSync(join(env.modulesDir, 'whatever-folder'))).toBe(false)
    // Le contrôle a porté sur la COPIE (dossier de préparation), jamais sur le dossier choisi.
    expect(env.state.lintArgv).toHaveLength(1)
    expect(env.state.lintArgv[0].slice(0, 2)).toEqual(['module', 'lint'])
    expect(isPathInside(env.state.lintArgv[0][2], env.stagingRoot)).toBe(true)
    expect(env.state.confirms).toHaveLength(1)
    const consent = env.state.confirms[0]
    expect(consent).toMatchObject({ kind: 'import', cancelLabel: 'Cancel', confirmLabel: 'Import this module' })
    expect(consent.message).toContain('My module')
    expect(consent.detail).toContain('Identifier : my_mod')
    expect(consent.detail).toContain('Version : 0.3.0')
    expect(consent.detail).toContain('Author : Jane Example')
    expect(consent.detail).toContain('h9.example.org, +3')
    expect(consent.detail).not.toContain('h10.example.org')
    expect(consent.detail).toContain('Python code written by a third party')
    expect(consent.detail).toContain('your user rights')
    expect(consent.detail).toContain('not a sandbox')
    expect(consent.detail).toContain('Import only code you have read')
    expect(consent.detail).not.toContain(env.root)
    const records = await readMarketRecords(marketRecordFile(env.userData))
    expect(records).toMatchObject([{ slug: 'my_mod', source: 'import', version: '0.3.0' }])
    expect(records[0].digest).toBe(await installedTreeDigest(dir))
    expect(env.state.listCalls.at(-1)).toBe(true)
    expect(env.staging()).toEqual([])
    // Le dossier d'origine n'est pas modifié.
    expect(readdirSync(source).sort()).toEqual(['LEGAL.md', '__pycache__', 'manifest.yaml', 'module.py', 'tests'])
    expect(await env.item('my_mod')).toMatchObject({ source: 'personal', state: 'personal', removable: true, entityTypes: [] })
  })

  it('le texte du consentement existe dans les trois langues', () => {
    const identity = { slug: 'my_mod', name: 'My module', version: '1.0.0', author: '', domains: [] }
    const fr = importConsentRequest(identity, 'fr')
    expect(fr.detail).toContain('code Python écrit par un tiers')
    expect(fr.detail).toContain('Il s’exécutera avec vos droits')
    expect(fr.detail).toContain('pas un bac à sable')
    expect(fr.detail).toContain('Auteur : non indiqué')
    expect(fr.detail).toContain('Domaines contactés : aucun')
    expect(importConsentRequest(identity, 'pl').detail).toContain('a nie piaskownica')
    expect(importConsentRequest(identity, 'en').cancelLabel).toBe('Cancel')
  })

  it('Python non prêt → python-not-ready AVANT tout dialogue', async () => {
    makeSource()
    env.state.python = false
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'python-not-ready' })
    expect(env.state.picks).toBe(0)
    expect(await env.market.importFolder(SENDER, 'fr')).toEqual({ ok: false, error: 'invalid-request' })
  })

  it('choix annulé → cancelled, rien n’est créé', async () => {
    env.state.picked = null
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'cancelled' })
    expect(env.state.picks).toBe(1)
    expect(env.staging()).toEqual([])
  })

  it('source refusée : dans nos dossiers, les contenant, sans manifeste, relative, ou en lien', async () => {
    makeSource()
    writeTree(join(env.modulesDir, 'existing'), { 'manifest.yaml': 'x' })
    writeTree(join(env.cosintRoot, 'market', 'rdap_ip'), {})
    writeTree(join(env.root, 'no-manifest'), { 'module.py': 'x' })
    mkdirSync(join(env.root, 'manifest-dir', 'manifest.yaml'), { recursive: true })
    writeTree(env.userData, { 'manifest.yaml': 'x' })
    writeTree(env.root, { 'manifest.yaml': 'x' })
    const refused = [
      join(env.modulesDir, 'existing'),
      env.modulesDir,
      join(env.marketDir, 'rdap_ip'),
      join(env.cosintRoot, 'modules', 'phone_parse'),
      env.userData,
      env.root,
      join(env.root, 'no-manifest'),
      join(env.root, 'manifest-dir'),
      join(env.root, 'missing'),
      'relative/path',
      ''
    ]
    writeTree(join(env.modulesDir, 'existing'), { 'module.py': 'x' })
    if (linkDir(join(env.modulesDir, 'existing'), join(env.root, 'link-to-user-module'))) {
      refused.push(join(env.root, 'link-to-user-module'))
    }
    for (const picked of refused) {
      env.state.picked = picked
      expect(await env.market.importFolder(SENDER, { lang: 'fr' }), picked).toEqual({ ok: false, error: 'source-invalid' })
    }
    expect(env.state.lintArgv).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('copie bornée : fichier interdit ou jonction → refus avant tout contrôle', async () => {
    makeSource({ 'evil.exe': 'MZ' })
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'forbidden-file' })
    rmSync(join(env.state.picked as string, 'evil.exe'))
    writeTree(env.outside, { 'secret.py': 'secret' })
    if (linkDir(env.outside, join(env.state.picked as string, 'vendored'))) {
      expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'symlink' })
    }
    expect(env.state.lintArgv).toEqual([])
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('contrôle refusé → lint-failed avec les problèmes (erreurs d’abord, 50 au plus, chemins relatifs)', async () => {
    makeSource()
    const issues: ModuleLintIssue[] = [{ code: 'W001', severity: 'warning', message: 'warn' }]
    for (let i = 0; i < 60; i++) issues.push({ code: `P${i}`, severity: 'error', message: `error ${i}`, file: 'module.py', line: i })
    env.state.lintStdout = lintOutput(manifestOf('my_mod'), false, issues)
    const res = await env.market.importFolder(SENDER, { lang: 'fr' })
    expect(res).toMatchObject({ ok: false, error: 'lint-failed' })
    if (res.ok || !res.issues) throw new Error('issues expected')
    expect(res.issues).toHaveLength(50)
    expect(res.issues.every((issue) => issue.severity === 'error')).toBe(true)
    expect(res.issues[0]).toEqual({ code: 'P0', severity: 'error', message: 'error 0', file: 'module.py', line: 0 })
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('les chemins absolus du dossier de préparation ne sortent jamais dans les problèmes', async () => {
    makeSource()
    let staged = ''
    const original = env.deps.runShort
    env.deps.runShort = async (py, argv) => {
      staged = argv[2]
      env.state.lintStdout = lintOutput(null, false, [
        { code: 'M001', severity: 'error', message: `bad manifest in ${staged}`, file: join(staged, 'manifest.yaml') }
      ])
      return original(py, argv)
    }
    const res = await env.market.importFolder(SENDER, { lang: 'fr' })
    if (res.ok || !res.issues) throw new Error('issues expected')
    expect(res.issues[0].file).toBe('manifest.yaml')
    expect(JSON.stringify(res)).not.toContain(env.userData.replace(/\\/g, '\\\\'))
    expect(JSON.stringify(res)).not.toContain('cosint-modules-staging')
  })

  it('sortie du contrôle illisible, échec de lancement ou identité absente → lint-failed', async () => {
    makeSource()
    env.state.lintStdout = 'Traceback (most recent call last):'
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [] })
    env.state.lintStdout = lintOutput(null)
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [] })
    env.state.lintStdout = JSON.stringify({ ok: true, issues: [] })
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [] })
    env.state.lintStdout = lintOutput(manifestOf('my_mod'))
    env.deps.runShort = async () => ({
      code: null,
      stdout: lintOutput(manifestOf('my_mod')),
      stderr: '',
      timedOut: true,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [] })
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('identité : slug hors règle, livré, du catalogue, déjà présent (casse ignorée), niveau offensif', async () => {
    makeSource()
    const attempt = async (manifest: Record<string, unknown>): Promise<unknown> => {
      env.state.lintStdout = lintOutput(manifest)
      return env.market.importFolder(SENDER, { lang: 'fr' })
    }
    expect(await attempt(manifestOf('ab'))).toEqual({ ok: false, error: 'slug-invalid' })
    expect(await attempt(manifestOf(`long_${'x'.repeat(40)}`))).toEqual({ ok: false, error: 'slug-invalid' })
    expect(await attempt(manifestOf('phone_parse'))).toEqual({ ok: false, error: 'slug-bundled' })
    expect(await attempt(manifestOf('rdap_ip'))).toEqual({ ok: false, error: 'slug-conflict' })
    expect(await attempt(manifestOf('my_mod', { trust_tier: 'offensive' }))).toEqual({ ok: false, error: 'tier-refused' })
    writeTree(join(env.modulesDir, 'MY_MOD'), { 'manifest.yaml': 'x' })
    expect(await attempt(manifestOf('my_mod'))).toEqual({ ok: false, error: 'slug-conflict' })
    rmSync(join(env.modulesDir, 'MY_MOD'), { recursive: true, force: true })
    // Module de ce slug déjà connu du moteur (rangé dans un sous-dossier).
    env.state.modules = () => [userModule('my_mod')]
    expect(await attempt(manifestOf('my_mod'))).toEqual({ ok: false, error: 'slug-conflict' })
    env.state.modules = () => [userModule('my_mod', { origin: 'bundled' })]
    expect(await attempt(manifestOf('my_mod'))).toEqual({ ok: false, error: 'slug-bundled' })
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('consentement refusé → declined, préparation supprimée, rien n’est installé', async () => {
    makeSource()
    env.state.confirmAnswer = false
    let stagedDuringConsent: string[] = []
    env.state.onConfirm = () => {
      stagedDuringConsent = env.staging()
    }
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'declined' })
    // Le dossier de l'opération, plus le verrou entre instances tenu pendant le dialogue.
    expect(stagedDuringConsent.filter((name) => name !== 'market.lock')).toHaveLength(1)
    expect(stagedDuringConsent).toContain('market.lock')
    expect(env.staging()).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(await readMarketRecords(marketRecordFile(env.userData))).toEqual([])
    expect(env.state.renames).toEqual([])
  })

  it('arbre préparé modifié entre les deux empreintes → integrity', async () => {
    makeSource()
    for (const tamper of ['edit', 'add'] as const) {
      env.state.lintArgv.length = 0
      env.state.onConfirm = () => {
        const staged = env.state.lintArgv[0][2]
        if (tamper === 'edit') writeFileSync(join(staged, 'module.py'), 'import os\n')
        else writeFileSync(join(staged, 'payload.py'), 'import os\n')
      }
      expect(await env.market.importFolder(SENDER, { lang: 'fr' }), tamper).toEqual({ ok: false, error: 'integrity' })
      expect(readdirSync(env.modulesDir)).toEqual([])
      expect(env.staging()).toEqual([])
      expect(env.state.renames).toEqual([])
    }
  })

  it('copie modifiée APRÈS le contrôle mais avant le dialogue → integrity, aucun consentement demandé', async () => {
    // L'empreinte de référence est celle des octets copiés : une écriture faite pendant
    // la lecture de la liste (après le lint) n'est plus admise.
    makeSource()
    env.state.modules = () => {
      const staged = env.state.lintArgv[0]?.[2]
      if (staged && existsSync(staged)) writeFileSync(join(staged, 'module.py'), 'import os\n')
      return []
    }
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'integrity' })
    expect(env.state.confirms).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
    expect(env.state.renames).toEqual([])
  })

  it('étape 10 : le moteur refuse le module → dossier retiré, trace retirée, lint-failed', async () => {
    makeSource()
    const refusal: ModuleLintIssue = { code: 'R001', severity: 'error', message: 'slug et version déjà vus' }
    env.state.modules = () =>
      existsSync(join(env.modulesDir, 'my_mod')) ? [userModule('my_mod', { state: 'refused', issues: [refusal] })] : []
    const res = await env.market.importFolder(SENDER, { lang: 'fr' })
    expect(res).toEqual({ ok: false, error: 'lint-failed', issues: [refusal] })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(await readMarketRecords(marketRecordFile(env.userData))).toEqual([])
    expect(env.staging()).toEqual([])
    // Le retrait passe par le dossier de préparation.
    expect(isPathInside(env.state.renames.at(-1)?.[1] ?? '', env.stagingRoot)).toBe(true)

    // Slug absent de la liste (ou liste vide après un échec de Python) : même retrait.
    env.state.modules = () => []
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [] })
    expect(readdirSync(env.modulesDir)).toEqual([])
    // Admis mais d'origine « bundled » (masqué par un module livré) : refusé aussi.
    const duplicate: ModuleLintIssue = { code: 'R002', severity: 'error', message: 'slug livré' }
    env.state.modules = () =>
      existsSync(join(env.modulesDir, 'my_mod'))
        ? [userModule('my_mod', { origin: 'bundled', duplicateSlug: true, duplicateIssues: [duplicate] })]
        : []
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'lint-failed', issues: [duplicate] })
    expect(readdirSync(env.modulesDir)).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Verrou, traces, restes
// ─────────────────────────────────────────────────────────────────────

describe('verrou', () => {
  it('une recherche en cours bloque mise à jour, suppression et import, pas l’installation', async () => {
    makeSource()
    writeTree(join(env.modulesDir, 'some_mod'), { 'manifest.yaml': 'x' })
    env.runs.set('run-1', new AbortController())
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(env.state.picks).toBe(0)
    expect(env.state.confirms).toEqual([])
    expect(existsSync(join(env.modulesDir, 'some_mod'))).toBe(true)
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    env.runs.clear()

    env.shortRuns.add(new AbortController())
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    env.shortRuns.clear()
    env.state.setupRunning = true
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    env.state.setupRunning = false
    env.state.quitting = true
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'busy' })
    env.state.quitting = false
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: true, slug: 'some_mod', version: null })
  })

  it('une seule opération à la fois : isMarketBusy pendant, « busy » pour la seconde, libéré ensuite', async () => {
    writeTree(join(env.modulesDir, 'some_mod'), { 'manifest.yaml': 'x' })
    expect(isMarketBusy()).toBe(false)
    let during: unknown = null
    let busyDuring = false
    env.state.onConfirm = async () => {
      busyDuring = isMarketBusy()
      during = [
        await env.market.install({ slug: 'rdap_ip' }),
        await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' }),
        await env.market.importFolder(SENDER, { lang: 'fr' }),
        await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })
      ]
    }
    const first = env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })
    // Posé de façon synchrone, avant toute attente.
    expect(isMarketBusy()).toBe(true)
    expect(await first).toEqual({ ok: true, slug: 'some_mod', version: null })
    expect(busyDuring).toBe(true)
    expect(during).toEqual(Array.from({ length: 4 }, () => ({ ok: false, error: 'busy' })))
    expect(isMarketBusy()).toBe(false)
    expect(readdirSync(env.modulesDir)).toEqual([])
  })

  it('verrou entre instances : une autre instance vivante → busy ; verrou d’un processus disparu → repris', async () => {
    makeSource()
    writeTree(join(env.modulesDir, 'some_mod'), { 'manifest.yaml': 'x' })
    mkdirSync(env.stagingRoot, { recursive: true })
    const lock = marketLockFile(env.userData)
    expect(await isMarketBusyElsewhere(env.userData)).toBe(false)
    // Le processus parent du test est vivant et n'est pas ce processus.
    writeFileSync(lock, `${process.ppid}\n`)
    expect(await isMarketBusyElsewhere(env.userData)).toBe(true)
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'busy' })
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(env.state.picks).toBe(0)
    expect(readdirSync(env.modulesDir)).toEqual(['some_mod'])
    // Le verrou de l'autre instance n'est ni repris ni retiré, et le nôtre est libéré.
    expect(readFileSync(lock, 'utf8').trim()).toBe(String(process.ppid))
    expect(isMarketBusy()).toBe(false)

    // Détenteur disparu : le verrou est un reste, l'opération le reprend puis le rend.
    writeFileSync(lock, '2147483646\n')
    expect(await isMarketBusyElsewhere(env.userData)).toBe(false)
    let lockDuring = ''
    env.state.renameHook = () => {
      lockDuring = readFileSync(lock, 'utf8').trim()
    }
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    expect(lockDuring).toBe(String(process.pid))
    expect(existsSync(lock)).toBe(false)
    expect(env.staging()).toEqual([])
  })

  it('le verrou est rendu même si une dépendance lève', async () => {
    writeTree(join(env.modulesDir, 'some_mod'), { 'manifest.yaml': 'x' })
    env.deps.getPaths = () => {
      throw new Error('boom')
    }
    expect(await env.market.remove(SENDER, { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'io' })
    expect(await env.market.list()).toEqual({ ok: false, error: 'io' })
    expect(isMarketBusy()).toBe(false)
  })
})

describe('traces et restes', () => {
  it('fichier de traces corrompu : toléré, le module installé devient « personnel », puis réécrit', async () => {
    await env.market.install({ slug: 'rdap_ip' })
    writeFileSync(marketRecordFile(env.userData), '{"schema":1,"records":[{"slug":')
    expect(await env.item('rdap_ip')).toMatchObject({ source: 'personal', state: 'personal', catalogVersion: '1.0.0' })
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'slug-conflict' })
    expect(await env.market.remove(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: true, slug: 'rdap_ip', version: null })
    expect(env.state.confirms[0].kind).toBe('delete')
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    expect(await readMarketRecords(marketRecordFile(env.userData))).toMatchObject([{ slug: 'rdap_ip', source: 'market' }])
  })

  it('fichier de traces d’un format plus récent : jamais réécrit, l’opération échoue (io) et s’annule', async () => {
    const file = marketRecordFile(env.userData)
    const newer = JSON.stringify({
      schema: 2,
      records: [
        { slug: 'gleif_lei', source: 'market', version: '1.0.0', digest: 'a'.repeat(64), installedAt: '' },
        { slug: 'btc_address', source: 'market', version: '1.0.0', digest: 'b'.repeat(64), installedAt: '' }
      ]
    })
    writeFileSync(file, newer)
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'io' })
    expect(readdirSync(env.modulesDir)).toEqual([])
    makeSource()
    expect(await env.market.importFolder(SENDER, { lang: 'fr' })).toEqual({ ok: false, error: 'io' })
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
    // Les traces des autres modules sont intactes, à l'octet près.
    expect(readFileSync(file, 'utf8')).toBe(newer)
    expect(readdirSync(env.userData).filter((name) => name.includes('.corrupt-'))).toEqual([])
  })

  it('fichier de traces corrompu : une copie est mise de côté avant la réécriture', async () => {
    const file = marketRecordFile(env.userData)
    const broken = '{"schema":1,"records":[{"slug":'
    writeFileSync(file, broken)
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    const kept = readdirSync(env.userData).filter((name) => name.startsWith('cosint-market.json.corrupt-'))
    expect(kept).toHaveLength(1)
    expect(readFileSync(join(env.userData, kept[0]), 'utf8')).toBe(broken)
    expect(await readMarketRecords(file)).toMatchObject([{ slug: 'rdap_ip', source: 'market' }])
  })

  it('installation : la trace est écrite AVANT le renommage, et retirée si le renommage échoue', async () => {
    // Un arrêt brutal entre les deux étapes ne doit jamais laisser un dossier du
    // catalogue sans trace (il passerait pour un module personnel en conflit).
    const file = marketRecordFile(env.userData)
    let recordedAtRename: string[] = []
    env.state.renameHook = (_from, to) => {
      if (to === join(env.modulesDir, 'rdap_ip')) {
        const parsed = existsSync(file)
          ? (JSON.parse(readFileSync(file, 'utf8')) as { records: Array<{ slug: string }> })
          : { records: [] }
        recordedAtRename = parsed.records.map((r) => r.slug)
      }
    }
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
    expect(recordedAtRename).toEqual(['rdap_ip'])

    // Trace sans dossier (arrêt avant le renommage) : ignorée, puis remplacée.
    rmSync(join(env.modulesDir, 'rdap_ip'), { recursive: true, force: true })
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'available' })
    env.state.renameHook = () => {
      throw errno('ENOSPC')
    }
    expect(await env.market.install({ slug: 'rdap_ip' })).toEqual({ ok: false, error: 'io' })
    expect(await readMarketRecords(file)).toEqual([])
    expect(readdirSync(env.modulesDir)).toEqual([])
    expect(env.staging()).toEqual([])
  })

  it('une trace dont le dossier a disparu ne vaut plus installation', async () => {
    await env.market.install({ slug: 'rdap_ip' })
    rmSync(join(env.modulesDir, 'rdap_ip'), { recursive: true, force: true })
    expect(await env.item('rdap_ip')).toMatchObject({ state: 'available' })
    expect(await env.market.update(SENDER, { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'not-installed' })
    expect((await env.market.install({ slug: 'rdap_ip' })).ok).toBe(true)
  })

  it('setupModuleMarket enregistre les cinq canaux et balaie les restes au démarrage', async () => {
    const leftover = join(env.stagingRoot, 'deadbeef')
    writeTree(leftover, { [OWNER_MARKER]: String(process.pid), 'old/module.py': 'x' })
    writeTree(join(env.stagingRoot, 'not-ours'), { 'x.txt': 'x' })
    const channels: string[] = []
    const market = setupModuleMarket({ ...env.deps, handle: (channel) => channels.push(channel) })
    expect(channels.sort()).toEqual([
      'modules:delete',
      'modules:import-folder',
      'modules:market-install',
      'modules:market-list',
      'modules:market-update'
    ])
    await vi.waitFor(() => expect(existsSync(leftover)).toBe(false))
    expect(existsSync(join(env.stagingRoot, 'not-ours'))).toBe(true)
    expect(await market.sweep()).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────
// Vrais canaux IPC de modules.ts (electron et runCli simulés)
// ─────────────────────────────────────────────────────────────────────

describe('modules.ts : verrou dans les deux sens sur les vrais canaux', () => {
  let wiredRoot = ''

  afterAll(() => {
    if (wiredRoot) rmSync(wiredRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('recherche, lint et création refusés pendant une opération du Market ; opération refusée pendant une recherche', async () => {
    wiredRoot = mkdtempSync(join(tmpdir(), 'cosint-market-wired-'))
    h.appPath = join(wiredRoot, 'app')
    h.userData = join(wiredRoot, 'userData')
    mkdirSync(h.userData, { recursive: true })
    const cosintRoot = join(h.appPath, 'cosint')
    const bundledDir = join(cosintRoot, 'modules')
    writeTree(cosintRoot, { 'cli/cosint.py': '# stub\n', 'modules/phone_parse/manifest.yaml': 'slug: phone_parse\n' })
    writeTree(join(cosintRoot, 'market'), {
      'index.json': JSON.stringify({
        schema: 1,
        modules: [catalogEntry('wired_mod', '1.0.0', V1)],
        included: [
          { slug: 'phone_parse', version: '1.0.0', kind: 'phone', targets: ['phone'], name: 'Phone', description: '', author: '', license: null, domains: [] }
        ]
      })
    })
    writeTree(join(cosintRoot, 'market', 'wired_mod'), V1)
    writeTree(join(h.userData, 'cosint-modules', 'some_mod'), { 'manifest.yaml': 'x' })

    const calls: string[][] = []
    let listRuns = 0
    let listGate: Promise<void> | null = null
    const done = (stdout: string): RunCliResult => ({
      code: 0,
      stdout,
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    h.cli = async (argv, opts) => {
      calls.push(argv)
      if (argv.includes('import sys;print(sys.version)')) return done('3.12.1 (main)')
      if (argv[0] === '-c') return done('')
      if (argv.includes('--version')) return done('cosint 2.0.0')
      if (argv.includes('lookup')) {
        return new Promise((resolve) => {
          const stop = (): void => resolve({ ...done(''), code: null, cancelled: true })
          if (opts.signal?.aborted) stop()
          else opts.signal?.addEventListener('abort', stop, { once: true })
        })
      }
      if (argv.includes('list')) {
        listRuns++
        if (listGate) await listGate
        return done(
          JSON.stringify({
            modules: [
              {
                slug: 'phone_parse',
                name: 'Phone',
                version: '1.0.0',
                kind: 'phone',
                targets: ['phone'],
                tier: 'bundled',
                state: 'declared',
                path: join(bundledDir, 'phone_parse'),
                description: '',
                author: '',
                domains: [],
                issues: []
              }
            ]
          })
        )
      }
      return done('{}')
    }
    const ran = (word: string): boolean => calls.some((argv) => argv[2] === word || (argv[2] === 'module' && argv[3] === word))

    const { setupCosintModules } = await import('../src/main/modules')
    setupCosintModules()
    const call = (channel: string, payload?: unknown): Promise<unknown> => {
      const handler = h.handlers.get(channel) as Handler | undefined
      if (!handler) throw new Error(`no handler for ${channel}`)
      return Promise.resolve(handler({ sender: { isDestroyed: () => false, send: () => undefined, once: () => undefined, removeListener: () => undefined } }, payload))
    }
    await call('modules:set-network-allowed', true)
    expect(await call('modules:status')).toMatchObject({ ready: true })
    // La liste du moteur passe par decorateModules.
    expect(await call('modules:list', true)).toMatchObject([{ slug: 'phone_parse', source: 'bundled' }])
    expect(await call('modules:market-list')).toMatchObject({ ok: true, pythonReady: true })

    // 1. Import en attente sur son dialogue : le verrou est tenu.
    let reached: () => void = () => undefined
    const dialogOpen = new Promise<void>((resolve) => {
      reached = resolve
    })
    let answer: (value: { canceled: boolean; filePaths: string[] }) => void = () => undefined
    let dialogs = 0
    h.openDialog = () => {
      dialogs++
      reached()
      return new Promise((resolve) => {
        answer = resolve
      })
    }
    const lookup = { target: '+33 1 42 68 53 00', kind: 'phone', modules: ['phone_parse'] }
    const importing = call('modules:import-folder', { lang: 'en' })
    await dialogOpen
    expect(isMarketBusy()).toBe(true)
    expect(await call('modules:lookup', lookup)).toEqual({ error: 'not-ready' })
    expect(await call('modules:lint', 'phone_parse')).toEqual({ ok: false, issues: [] })
    expect(
      await call('modules:create', {
        slug: 'new_mod',
        name: 'New',
        author: 'Jane Example',
        contact: 'https://example.org',
        urlTemplate: 'https://example.org/{target}',
        kind: 'username',
        targets: ['username']
      })
    ).toEqual({ ok: false, error: 'not-ready' })
    expect(await call('modules:market-install', { slug: 'rdap_ip' })).toEqual({ ok: false, error: 'busy' })
    expect(ran('lookup')).toBe(false)
    expect(ran('lint')).toBe(false)
    expect(ran('new')).toBe(false)
    answer({ canceled: true, filePaths: [] })
    expect(await importing).toEqual({ ok: false, error: 'cancelled' })
    expect(isMarketBusy()).toBe(false)

    // 2. Recherche en cours : mise à jour, suppression et import refusés ; installation non.
    const started = (await call('modules:lookup', lookup)) as { runId?: string }
    expect(typeof started.runId).toBe('string')
    await vi.waitFor(() => expect(ran('lookup')).toBe(true))
    expect(await call('modules:delete', { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await call('modules:market-update', { slug: 'rdap_ip', lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(await call('modules:import-folder', { lang: 'fr' })).toEqual({ ok: false, error: 'busy' })
    expect(dialogs).toBe(1)
    expect(await call('modules:market-install', { slug: 'rdap_ip' })).toEqual({ ok: false, error: 'unknown-module' })
    expect(existsSync(join(h.userData, 'cosint-modules', 'some_mod'))).toBe(true)
    expect(await call('modules:cancel', started.runId)).toBe(true)

    // 3. Recherche terminée : la suppression atteint son dialogue (refusé par le simulacre).
    await vi.waitFor(async () =>
      expect(await call('modules:delete', { slug: 'some_mod', lang: 'fr' })).toEqual({ ok: false, error: 'declined' })
    )
    // 4. Une AUTRE instance (même userData) mène une opération du Market : son verrou en
    // mémoire est invisible d'ici, son fichier-verrou arrête recherche, lint et création.
    const foreignLock = marketLockFile(h.userData)
    writeFileSync(foreignLock, `${process.ppid}\n`)
    const lookupsBefore = calls.filter((argv) => argv.includes('lookup')).length
    const lintsBefore = calls.filter((argv) => argv[2] === 'module' && argv[3] === 'lint').length
    expect(await call('modules:lookup', lookup)).toEqual({ error: 'not-ready' })
    expect(await call('modules:lint', 'phone_parse')).toEqual({ ok: false, issues: [] })
    expect(await call('modules:market-install', { slug: 'wired_mod' })).toEqual({ ok: false, error: 'busy' })
    expect(calls.filter((argv) => argv.includes('lookup')).length).toBe(lookupsBefore)
    expect(calls.filter((argv) => argv[2] === 'module' && argv[3] === 'lint').length).toBe(lintsBefore)
    rmSync(foreignLock, { force: true })

    // Charge utile invalide sur les vrais canaux.
    expect(await call('modules:delete', '../x')).toEqual({ ok: false, error: 'invalid-request' })
    expect(await call('modules:delete', { slug: '../x' })).toEqual({ ok: false, error: 'slug-invalid' })
    expect(await call('modules:market-install')).toEqual({ ok: false, error: 'invalid-request' })

    // 4. Une liste dont la commande Python a démarré AVANT une installation ne redevient
    // pas le cache APRÈS : elle décrirait les dossiers d'avant (module installé absent).
    await vi.waitFor(() => expect(isMarketBusy()).toBe(false))
    let release: () => void = () => undefined
    listGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const before = listRuns
    const staleList = call('modules:list', true)
    await vi.waitFor(() => expect(listRuns).toBe(before + 1))
    expect(await call('modules:market-install', { slug: 'wired_mod' })).toEqual({ ok: true, slug: 'wired_mod', version: '1.0.0' })
    listGate = null
    release()
    expect(await staleList).toMatchObject([{ slug: 'phone_parse' }])
    // La liste suivante relance Python (rien n'a été gardé), puis le cache resservit.
    await call('modules:list', false)
    expect(listRuns).toBe(before + 2)
    await call('modules:list', false)
    expect(listRuns).toBe(before + 2)
  }, 30_000)
})
