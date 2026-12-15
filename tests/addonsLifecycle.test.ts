/**
 * v2.0 — Cycle de vie des add-ons dans le processus principal (src/main/addons.ts) :
 * installation (pip et binaire), échange du dossier préparé, mise à jour, annulation
 * (téléchargement et pip), désinstallation, mode « 100 % local », exécution (code de
 * sortie, diagnostics de l'analyseur, dossier de travail), restes balayés, fermeture.
 *
 * electron est remplacé (net.fetch, dialogues, app) et runCli est simulé : AUCUN
 * processus ni réseau réel. Les verrous pip sont les vrais (addons/locks).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'

type Cli = (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => Promise<RunCliResult>
type Fetch = (url: string, init: RequestInit & { headers?: Record<string, string> }) => Promise<Response>

const h = vi.hoisted(() => ({
  cli: null as Cli | null,
  fetch: null as Fetch | null,
  dialogs: [] as string[],
  /** Appelé pendant un dialogue (avant sa réponse) ; peut en remplacer la réponse. */
  onDialog: null as ((title: string) => Promise<{ response: number; checkboxChecked: boolean } | void>) | null,
  /** Appelé au début de chaque removeTree (suppression « lente » simulée). */
  onRemoveTree: null as ((path: string) => Promise<void>) | null,
  willQuit: [] as Array<(event: { preventDefault: () => void }) => void>,
  quitCalls: 0
}))

vi.mock('electron', () => ({
  app: {
    on: (name: string, fn: (event: { preventDefault: () => void }) => void) => {
      if (name === 'will-quit') h.willQuit.push(fn)
    },
    getVersion: () => '9.9.9',
    quit: () => {
      h.quitCalls++
    }
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: async (a: unknown, b?: unknown) => {
      const o = (b ?? a) as { title?: string }
      h.dialogs.push(String(o.title))
      const override = await h.onDialog?.(String(o.title))
      return override ?? { response: 0, checkboxChecked: true }
    }
  },
  ipcMain: { handle: () => undefined },
  net: { fetch: (url: string, init: never) => (h.fetch as Fetch)(url, init) }
}))

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return { ...real, runCli: (exe: string, pre: string[], argv: string[], opts: RunCliOptions) => (h.cli as Cli)(exe, pre, argv, opts) }
})

vi.mock('../src/main/addonsCore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/addonsCore')>()
  return {
    ...real,
    removeTree: async (path: string) => {
      await h.onRemoveTree?.(path)
      return real.removeTree(path)
    }
  }
})

import {
  cancelAddonInstall,
  installAddon,
  listAddons,
  runAddonText,
  setAddonConsent,
  setupAddons,
  sweepAddonLeftoversNow,
  uninstallAddon
} from '../src/main/addons'
import { addonById, addonPlatformKey, type AddonBinaryAsset } from '../src/shared/addonCatalog'
import type { ModuleEvent } from '../src/shared/cosintModules'
import { OWNER_MARKER, addonPaths } from '../src/main/addonsCore'
import { pythonExecutableInVenv } from '../src/main/cosintCli'

const REPO_LOCKS = join(__dirname, '..', 'addons', 'locks')
const PLATFORM = addonPlatformKey(process.platform, process.arch)

const ok = (extra: Partial<RunCliResult> = {}): RunCliResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  cancelled: false,
  overflow: false,
  spawnError: null,
  ...extra
})

/** Bloque jusqu'à l'annulation (signal) puis répond « annulé ». */
function untilAborted(opts: RunCliOptions, onStart?: () => void): Promise<RunCliResult> {
  onStart?.()
  return new Promise((resolve) => {
    const done = (): void => resolve(ok({ code: null, cancelled: true }))
    if (opts.signal?.aborted) return done()
    opts.signal?.addEventListener('abort', () => setTimeout(done, 20), { once: true })
  })
}

const state = { userData: '', network: true }
/** Réponse forcée de la recherche du Python système (null : Python 3.14 trouvé). */
const python = {
  result: null as null | { ok: false; problem: 'python-missing' | 'python-too-old' | 'python-too-new'; version?: string | null; range?: string }
}
const runs = new Map<string, AbortController>()
const events: ModuleEvent[] = []
const sender = {
  isDestroyed: () => false,
  send: (_channel: string, payload: ModuleEvent) => events.push(payload),
  once: () => undefined,
  removeListener: () => undefined
} as unknown as Electron.WebContents

/** venv factice : crée l'interpréteur attendu, pip et contrôle de version réussis. */
function fakePip(version: string, record?: Array<{ argv: string[]; buildLock?: string }>): Cli {
  return async (_exe, _pre, argv, opts) => {
    if (argv.includes('venv')) {
      const venv = argv[argv.indexOf('venv') + 1]
      const py = pythonExecutableInVenv(venv, process.platform)
      mkdirSync(dirname(py), { recursive: true })
      writeFileSync(py, '')
      return ok()
    }
    if (argv.includes('pip')) {
      const lock = argv[argv.length - 1]
      record?.push({ argv, buildLock: lock.endsWith('build.lock.txt') ? readFileSync(lock, 'utf8') : undefined })
      expect(existsSync(join(opts.cwd, OWNER_MARKER))).toBe(true)
      return ok()
    }
    if (argv.some((a) => a.includes('importlib.metadata'))) return ok({ stdout: `${version}\n` })
    throw new Error(`commande inattendue : ${argv.join(' ')}`)
  }
}

function addonsDir(): string[] {
  const root = join(state.userData, 'addons')
  return existsSync(root) ? readdirSync(root).sort() : []
}

function waitEvent(runId: string, ms = 5000): Promise<ModuleEvent> {
  const t0 = Date.now()
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      const ev = events.find((e) => e.runId === runId && (e.type === 'done' || e.type === 'error'))
      if (ev) {
        clearInterval(iv)
        resolve(ev)
      } else if (Date.now() - t0 > ms) {
        clearInterval(iv)
        reject(new Error('timeout'))
      }
    }, 10)
  })
}

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('waitFor timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

async function install(id: string, version: string): Promise<void> {
  h.cli = fakePip(version)
  const res = await installAddon(sender, id, 'en')
  expect(res).toMatchObject({ ok: true })
}

beforeAll(() => {
  setupAddons({
    getUserData: () => state.userData,
    getLocksDir: () => REPO_LOCKS,
    isNetworkAllowed: () => state.network,
    isQuitting: () => false,
    runs,
    maxConcurrentRuns: 4,
    findSystemPython: async () => python.result ?? { ok: true, exe: 'python-systeme', args: [], version: '3.14.0' }
  })
})

beforeEach(() => {
  state.userData = mkdtempSync(join(tmpdir(), 'cosint-addons-life-'))
  state.network = true
  events.length = 0
  h.dialogs.length = 0
  h.cli = null
  h.fetch = null
  h.onDialog = null
  python.result = null
  h.onRemoveTree = null
})

afterEach(() => {
  rmSync(state.userData, { recursive: true, force: true })
})

describe('installation pip', () => {
  it('succès : venv, pip par empreintes, version contrôlée, dossier échangé, aucun reste', async () => {
    const calls: Array<{ argv: string[] }> = []
    h.cli = fakePip('4.16', calls)
    const res = await installAddon(sender, 'instaloader', 'en')
    expect(res).toMatchObject({ ok: true, info: { state: 'installed', consent: true } })
    expect(h.dialogs).toHaveLength(1)
    expect(calls).toHaveLength(1)
    expect(calls[0].argv).toEqual(expect.arrayContaining(['--require-hashes', '--no-deps', '--only-binary=:all:']))
    expect(calls[0].argv.some((a) => a.startsWith('--no-binary'))).toBe(false)
    expect(addonsDir()).toEqual(['consents.json', 'instaloader'])
    const dir = addonPaths(state.userData, 'instaloader').dir
    expect(existsSync(join(dir, 'addon.json'))).toBe(true)
    expect(existsSync(join(dir, OWNER_MARKER))).toBe(false)
  })

  it('holehe : backend de construction épinglé installé d’abord, puis --no-binary=holehe sans isolation', async () => {
    const calls: Array<{ argv: string[]; buildLock?: string }> = []
    h.cli = fakePip('1.61', calls)
    const res = await installAddon(sender, 'holehe', 'en')
    expect(res).toMatchObject({ ok: true })
    expect(calls).toHaveLength(2)
    expect(calls[0].buildLock).toMatch(/^setuptools==84\.2\.1 --hash=sha256:[0-9a-f]{64}\n$/)
    expect(calls[0].argv).toContain('--only-binary=:all:')
    expect(calls[0].argv.some((a) => a.startsWith('--no-binary') || a === '--no-build-isolation')).toBe(false)
    expect(calls[1].argv).toEqual(
      expect.arrayContaining(['--require-hashes', '--only-binary=:all:', '--no-binary=holehe', '--no-build-isolation'])
    )
  })

  it('mise à jour : l’ancien dossier est remplacé, aucun <id>.old-* ne reste', async () => {
    const dir = addonPaths(state.userData, 'instaloader').dir
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'addon.json'), JSON.stringify({ id: 'instaloader', version: '4.0', installType: 'pip', digest: 'x' }))
    writeFileSync(join(dir, 'ancien.txt'), 'x')
    expect((await listAddons()).find((a) => a.id === 'instaloader')?.state).toBe('broken')
    await install('instaloader', '4.16')
    expect(existsSync(join(dir, 'ancien.txt'))).toBe(false)
    expect(addonsDir().filter((n) => n.includes('.old-') || n.includes('.staging-'))).toEqual([])
    expect((await listAddons()).find((a) => a.id === 'instaloader')?.state).toBe('installed')
  })

  it('version installée différente du catalogue → smoke-failed, rien d’installé', async () => {
    h.cli = fakePip('9.9')
    expect(await installAddon(sender, 'instaloader', 'en')).toMatchObject({ ok: false, error: 'smoke-failed' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('annulation pendant pip : « cancelled », dossier de préparation supprimé', async () => {
    let started = false
    h.cli = async (exe, pre, argv, opts) =>
      argv.includes('pip') ? untilAborted(opts, () => (started = true)) : fakePip('4.16')(exe, pre, argv, opts)
    const pending = installAddon(sender, 'instaloader', 'en')
    await waitFor(() => started)
    expect(addonsDir().some((n) => n.startsWith('instaloader.staging-'))).toBe(true)
    // Occupé : ni désinstallation ni exécution pendant l'installation.
    expect(await uninstallAddon(sender, 'instaloader', 'en')).toEqual({ ok: false, error: 'busy' })
    expect(await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'x', lang: 'en' })).toEqual({ error: 'busy' })
    expect(cancelAddonInstall('instaloader')).toBe(true)
    expect(await pending).toEqual({ ok: false, error: 'cancelled' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('Python hors plage : « trop récent » a son propre code, version et plage dans le détail', async () => {
    h.cli = async (_exe, _pre, argv) => {
      throw new Error(`jamais exécuté : ${argv.join(' ')}`)
    }
    python.result = { ok: false, problem: 'python-too-new', version: '3.15.0', range: '3.9 – 3.14' }
    expect(await installAddon(sender, 'instaloader', 'en')).toEqual({
      ok: false,
      error: 'python-too-new',
      detail: 'Python 3.15.0 ≠ 3.9 – 3.14'
    })
    python.result = { ok: false, problem: 'python-missing', version: null, range: '3.9 – 3.14' }
    expect(await installAddon(sender, 'instaloader', 'en')).toEqual({ ok: false, error: 'python-missing', detail: 'Python 3.9 – 3.14' })
    python.result = { ok: false, problem: 'python-too-old' }
    expect(await installAddon(sender, 'instaloader', 'en')).toEqual({ ok: false, error: 'python-too-old' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('venv impossible faute d’ensurepip (python3-venv absent) : code « venv-missing », commande apt dans le détail', async () => {
    h.cli = async (_exe, _pre, argv) => {
      if (!argv.includes('venv')) throw new Error(`jamais exécuté : ${argv.join(' ')}`)
      return ok({
        code: 1,
        stdout:
          'The virtual environment was not created successfully because ensurepip is not\navailable.  On Debian/Ubuntu systems, you need to install the python3-venv\npackage using the following command.\n\n    apt install python3.14-venv\n\nFailing command: /tmp/x/venv/bin/python3\n'
      })
    }
    expect(await installAddon(sender, 'instaloader', 'en')).toEqual({
      ok: false,
      error: 'venv-missing',
      detail: 'ensurepip / venv : sudo apt install python3.14-venv'
    })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('« 100 % local » : installation et exécution refusées (échec fermé)', async () => {
    state.network = false
    expect(await installAddon(sender, 'instaloader', 'en')).toEqual({ ok: false, error: 'network-disabled' })
    expect(await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'x', lang: 'en' })).toEqual({
      error: 'network-disabled'
    })
    expect(addonsDir()).toEqual([])
  })
})

describe('installation binaire', () => {
  const sub = addonById('subfinder')!
  let saved: AddonBinaryAsset | undefined
  const payload = Buffer.from('binaire factice\n')
  const digest = createHash('sha256').update(payload).digest('hex')

  beforeAll(() => {
    if (sub.install.type !== 'binary' || !PLATFORM) return
    saved = sub.install.assets[PLATFORM]
    sub.install.assets[PLATFORM] = { url: 'https://example.invalid/subfinder', sha256: digest, archive: 'none', exe: 'subfinder.bin' }
  })
  afterAll(() => {
    if (sub.install.type === 'binary' && PLATFORM && saved) sub.install.assets[PLATFORM] = saved
  })

  it('User-Agent explicite (jamais celui du navigateur), empreinte vérifiée, exécutable écrit', async () => {
    if (!PLATFORM) return
    let headers: Record<string, string> | undefined
    h.fetch = async (_url, init) => {
      headers = init.headers
      return new Response(payload, { headers: { 'content-type': 'application/octet-stream' } })
    }
    h.cli = async () => ok({ stdout: 'v2.17.0' })
    const res = await installAddon(sender, 'subfinder', 'en')
    expect(res).toMatchObject({ ok: true })
    expect(headers?.['User-Agent']).toBe('COSINT/9.9.9 (add-on installer)')
    expect(readFileSync(join(addonPaths(state.userData, 'subfinder').bin, 'subfinder.bin'))).toEqual(payload)
  })

  it('page HTML (blocage, miroir) refusée nettement', async () => {
    if (!PLATFORM) return
    h.fetch = async () => new Response('<html>403</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    expect(await installAddon(sender, 'subfinder', 'en')).toEqual({
      ok: false,
      error: 'download-failed',
      detail: 'html-response'
    })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('empreinte différente → hash-mismatch AVANT toute extraction', async () => {
    if (!PLATFORM) return
    h.fetch = async () => new Response(Buffer.from('autre contenu'))
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    expect(await installAddon(sender, 'subfinder', 'en')).toMatchObject({ ok: false, error: 'hash-mismatch' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('annulation pendant le téléchargement (flux bloqué) : « cancelled », aucun reste', async () => {
    if (!PLATFORM) return
    let streaming = false
    h.fetch = async (_url, init) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]))
            streaming = true
            init.signal?.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true })
          }
        })
      )
    const pending = installAddon(sender, 'subfinder', 'en')
    await waitFor(() => streaming)
    cancelAddonInstall('subfinder')
    expect(await pending).toEqual({ ok: false, error: 'cancelled' })
    expect(addonsDir()).toEqual(['consents.json'])
  })
})

describe('installation pip depuis une archive source épinglée (theHarvester)', () => {
  const th = addonById('theharvester')!
  const archive = Buffer.from('archive source factice (tar.gz)\n')
  const digest = createHash('sha256').update(archive).digest('hex')
  let savedSha = ''

  beforeAll(() => {
    if (th.install.type !== 'pip' || !th.install.source) throw new Error('source attendue')
    savedSha = th.install.source.sha256
    ;(th.install.source as { sha256: string }).sha256 = digest
  })
  afterAll(() => {
    if (th.install.type === 'pip' && th.install.source) (th.install.source as { sha256: string }).sha256 = savedSha
  })

  interface PipCall {
    argv: string[]
    file: string
    text: string
    archiveBytes?: Buffer
  }
  function recordingPip(calls: PipCall[], version = '4.11.1'): Cli {
    return async (exe, pre, argv, opts) => {
      if (argv.includes('pip')) {
        const file = argv[argv.length - 1]
        const text = readFileSync(file, 'utf8')
        const call: PipCall = { argv, file, text }
        const m = /@ (file:\/\/\/\S+) --hash=sha256:([0-9a-f]{64})/.exec(text)
        if (m) call.archiveBytes = readFileSync(new URL(m[1]))
        calls.push(call)
        return ok()
      }
      return fakePip(version)(exe, pre, argv, opts)
    }
  }

  it('archive téléchargée et vérifiée AVANT pip ; setuptools, verrou (--no-binary=shodan), puis archive sans index', async () => {
    let fetched = ''
    h.fetch = async (url) => {
      fetched = url
      return new Response(archive, { headers: { 'content-type': 'application/x-gzip' } })
    }
    const calls: PipCall[] = []
    h.cli = recordingPip(calls)
    const res = await installAddon(sender, 'theharvester', 'en')
    expect(res).toMatchObject({ ok: true, info: { state: 'installed' } })
    expect(fetched).toBe('https://codeload.github.com/laramies/theHarvester/tar.gz/refs/tags/4.11.1')
    expect(calls).toHaveLength(3)
    // 1. backend de l'exception sdist.
    expect(calls[0].text).toMatch(/^setuptools==84\.2\.1 --hash=sha256:[0-9a-f]{64}/)
    // 2. verrou complet : roues seulement sauf shodan ; contient flit-core, pas theHarvester.
    expect(calls[1].argv).toEqual(
      expect.arrayContaining(['--require-hashes', '--only-binary=:all:', '--no-binary=shodan', '--no-build-isolation'])
    )
    expect(calls[1].text).toMatch(/^flit-core==3\.12\.0 /m)
    expect(calls[1].text).not.toMatch(/^theharvester==/im)
    // 3. archive : exigence générée, empreinte, aucun index, octets = ceux téléchargés.
    expect(calls[2].argv).toEqual(
      expect.arrayContaining(['--require-hashes', '--no-deps', '--no-index', '--no-build-isolation'])
    )
    expect(calls[2].argv).not.toContain('--only-binary=:all:')
    expect(calls[2].text).toMatch(new RegExp(`^theHarvester @ file:///\\S+\\.tar\\.gz --hash=sha256:${digest}\\n$`))
    expect(calls[2].archiveBytes).toEqual(archive)
    // État : empreinte combinée verrou + archive ; l'archive n'est pas conservée hors du venv.
    const saved = JSON.parse(readFileSync(addonPaths(state.userData, 'theharvester').stateFile, 'utf8')) as { digest: string }
    expect(saved.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(saved.digest).not.toBe(th.install.type === 'pip' ? th.install.lockSha256 : '')
    expect(addonsDir()).toEqual(['consents.json', 'theharvester'])
    // Ni archive source ni exigence file:/// (chemin du profil) dans le dossier installé.
    const dir = addonPaths(state.userData, 'theharvester').dir
    expect(existsSync(join(dir, 'src'))).toBe(false)
    expect(existsSync(join(dir, 'source.req.txt'))).toBe(false)
    expect(readdirSync(dir).some((n) => n.endsWith('.tar.gz'))).toBe(false)
  })

  it('échec de pip sur l’archive : archive et exigence supprimées, aucun reste', async () => {
    h.fetch = async () => new Response(archive, { headers: { 'content-type': 'application/x-gzip' } })
    let staging = ''
    const calls: PipCall[] = []
    const base = recordingPip(calls)
    h.cli = async (exe, pre, argv, opts) => {
      if (argv.includes('pip') && argv.includes('--no-index')) {
        staging = opts.cwd
        expect(existsSync(join(staging, 'source.req.txt'))).toBe(true)
        return ok({ code: 1, stderr: 'ERROR: boom\n' })
      }
      return base(exe, pre, argv, opts)
    }
    expect(await installAddon(sender, 'theharvester', 'en')).toMatchObject({ ok: false })
    expect(staging).not.toBe('')
    expect(existsSync(staging)).toBe(false)
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('exécution : HOME neuf dans le dossier de travail, configuration sans clé écrite avant, rien ne reste', async () => {
    h.fetch = async () => new Response(archive, { headers: { 'content-type': 'application/x-gzip' } })
    h.cli = recordingPip([])
    expect(await installAddon(sender, 'theharvester', 'en')).toMatchObject({ ok: true })
    const paths = addonPaths(state.userData, 'theharvester')
    // Restes d'une version antérieure : HOME persistant avec historique, archive source.
    mkdirSync(join(paths.home, '.local', 'share', 'theHarvester'), { recursive: true })
    writeFileSync(join(paths.home, '.local', 'share', 'theHarvester', 'stash.sqlite'), 'historique')
    mkdirSync(join(paths.dir, 'src'))
    writeFileSync(join(paths.dir, 'src', 'theharvester-4.11.1.tar.gz'), 'x')
    writeFileSync(join(paths.dir, 'source.req.txt'), 'theHarvester @ file:///C:/Users/x/...')

    let seen: { cwd: string; env: Record<string, string>; keys: string; proxies: string } | null = null
    h.cli = async (_exe, _pre, _argv, opts) => {
      const env = opts.env as Record<string, string>
      const home = env['HOME']
      seen = {
        cwd: opts.cwd,
        env,
        keys: readFileSync(join(home, '.theHarvester', 'api-keys.yaml'), 'utf8'),
        proxies: readFileSync(join(home, '.theHarvester', 'proxies.yaml'), 'utf8')
      }
      // L'outil écrit son historique dans ~/.local/share/theHarvester.
      const stash = join(env['XDG_DATA_HOME'], 'theHarvester')
      mkdirSync(stash, { recursive: true })
      writeFileSync(join(stash, 'stash.sqlite'), 'example.com|www.example.com|host')
      return ok()
    }
    const started = await runAddonText(sender, { id: 'theharvester', kind: 'domain', target: 'example.com', lang: 'en' })
    expect('runId' in started).toBe(true)
    expect((await waitEvent((started as { runId: string }).runId)).type).toBe('done')
    const s = seen as unknown as { cwd: string; env: Record<string, string>; keys: string; proxies: string }
    const workDir = dirname(s.cwd)
    expect(s.env['HOME']).toBe(join(workDir, 'home'))
    expect(s.env['XDG_DATA_HOME']).toBe(join(workDir, 'home', '.local', 'share'))
    if (process.platform === 'win32') expect(s.env['USERPROFILE']).toBe(join(workDir, 'home'))
    expect(s.keys).toMatch(/^ {2}hackertarget:\n {4}key:\n/m)
    expect(s.keys).not.toMatch(/:[ \t]*\S+$/m)
    expect(s.proxies).toBe('http: []\nsocks5: []\n')
    // Après l'exécution : dossier de travail (donc historique) supprimé ; aucun HOME persistant.
    await waitFor(() => !existsSync(workDir))
    expect(existsSync(paths.home)).toBe(false)
    expect(existsSync(join(paths.dir, 'src'))).toBe(false)
    expect(existsSync(join(paths.dir, 'source.req.txt'))).toBe(false)
    expect((await listAddons()).find((a) => a.id === 'theharvester')?.state).toBe('installed')
  })

  it('archive altérée → hash-mismatch, AUCUN processus lancé (ni venv ni pip), aucun reste', async () => {
    h.fetch = async () => new Response(Buffer.concat([archive, Buffer.from('x')]), { headers: { 'content-type': 'application/x-gzip' } })
    h.cli = async (_exe, _pre, argv) => {
      throw new Error(`jamais exécuté : ${argv.join(' ')}`)
    }
    const res = await installAddon(sender, 'theharvester', 'en')
    expect(res).toMatchObject({ ok: false, error: 'hash-mismatch' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('page HTML à la place de l’archive → download-failed, rien installé', async () => {
    h.fetch = async () => new Response('<html>rate limited</html>', { headers: { 'content-type': 'text/html' } })
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    expect(await installAddon(sender, 'theharvester', 'en')).toEqual({ ok: false, error: 'download-failed', detail: 'html-response' })
    expect(addonsDir()).toEqual(['consents.json'])
  })

  it('archive trop grande → download-too-large', async () => {
    h.fetch = async () =>
      new Response(Buffer.alloc(9 * 1024 * 1024), { headers: { 'content-type': 'application/x-gzip' } })
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    expect(await installAddon(sender, 'theharvester', 'en')).toEqual({ ok: false, error: 'download-too-large' })
  })

  it('content-length au-delà du plafond → download-too-large ET corps annulé (transfert interrompu)', async () => {
    let cancelled = false
    h.fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]))
          },
          cancel() {
            cancelled = true
          }
        }),
        { headers: { 'content-type': 'application/x-gzip', 'content-length': String(64 * 1024 * 1024 * 1024) } }
      )
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    expect(await installAddon(sender, 'theharvester', 'en')).toEqual({ ok: false, error: 'download-too-large' })
    expect(cancelled).toBe(true)
  })

  it('« 100 % local » : aucun téléchargement de l’archive', async () => {
    state.network = false
    h.fetch = async () => {
      throw new Error('jamais appelé')
    }
    expect(await installAddon(sender, 'theharvester', 'en')).toEqual({ ok: false, error: 'network-disabled' })
  })

  it('changement de l’empreinte de l’archive au catalogue → « outdated »', async () => {
    h.fetch = async () => new Response(archive, { headers: { 'content-type': 'application/x-gzip' } })
    h.cli = recordingPip([])
    expect(await installAddon(sender, 'theharvester', 'en')).toMatchObject({ ok: true })
    if (th.install.type !== 'pip' || !th.install.source) throw new Error('source attendue')
    ;(th.install.source as { sha256: string }).sha256 = 'b'.repeat(64)
    try {
      expect((await listAddons()).find((a) => a.id === 'theharvester')?.state).toBe('outdated')
    } finally {
      ;(th.install.source as { sha256: string }).sha256 = digest
    }
  })
})

describe('désinstallation et restes', () => {
  it('désinstaller retire le dossier, le consentement et les restes de CET add-on seulement', async () => {
    await install('instaloader', '4.16')
    const root = join(state.userData, 'addons')
    mkdirSync(join(root, 'instaloader.staging-deadbeef'))
    writeFileSync(join(root, 'instaloader.staging-deadbeef', OWNER_MARKER), String(process.pid))
    mkdirSync(join(root, 'instaloader.old-0badc0de'))
    mkdirSync(join(root, 'maigret.old-0badc0de'))
    expect(await uninstallAddon(sender, 'instaloader', 'en')).toEqual({ ok: true })
    expect(addonsDir()).toEqual(['consents.json', 'maigret.old-0badc0de'])
    expect((await listAddons()).find((a) => a.id === 'instaloader')).toMatchObject({ state: 'absent', consent: false })
  })

  it('pendant la suppression : dossier déjà renommé, consentement déjà retiré, installation / exécution / désinstallation « busy »', async () => {
    await install('instaloader', '4.16')
    const paths = addonPaths(state.userData, 'instaloader')
    const seen: Record<string, unknown> = {}
    let fired = false
    h.onRemoveTree = async (path) => {
      if (fired || !path.startsWith(paths.dir)) return
      fired = true
      seen.removed = path
      seen.finalDirExists = existsSync(paths.dir)
      seen.marker = existsSync(join(path, OWNER_MARKER)) ? readFileSync(join(path, OWNER_MARKER), 'utf8') : null
      seen.info = (await listAddons()).find((a) => a.id === 'instaloader')
      const dialogs = h.dialogs.length
      seen.install = await installAddon(sender, 'instaloader', 'en')
      seen.run = await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'x', lang: 'en' })
      seen.uninstall = await uninstallAddon(sender, 'instaloader', 'en')
      seen.newDialogs = h.dialogs.length - dialogs
    }
    expect(await uninstallAddon(sender, 'instaloader', 'en')).toEqual({ ok: true })
    expect(fired).toBe(true)
    // Atomique : l'arbre supprimé est <id>.old-<hex> (marqué par ce processus), jamais <id>/.
    expect(String(seen.removed)).toMatch(/instaloader\.old-[0-9a-f]{8}$/)
    expect(seen.finalDirExists).toBe(false)
    expect(seen.marker).toBe(String(process.pid))
    expect(seen.info).toMatchObject({ state: 'absent', consent: false })
    expect(seen.install).toEqual({ ok: false, error: 'busy' })
    expect(seen.run).toEqual({ error: 'busy' })
    expect(seen.uninstall).toEqual({ ok: false, error: 'busy' })
    expect(seen.newDialogs).toBe(0)
    expect(addonsDir()).toEqual(['consents.json'])
    // Marqueur levé : l'add-on se réinstalle (consentement redemandé).
    h.onRemoveTree = null
    h.dialogs.length = 0
    await install('instaloader', '4.16')
    expect(h.dialogs).toHaveLength(1)
  })

  it('démarrage : l’ancienne version (.old-*) d’une AUTRE instance vivante n’est jamais balayée', async () => {
    const root = join(state.userData, 'addons')
    mkdirSync(join(root, 'maigret.old-00000004'), { recursive: true })
    writeFileSync(join(root, 'maigret.old-00000004', OWNER_MARKER), String(process.ppid))
    mkdirSync(join(root, 'maigret.old-00000005'))
    writeFileSync(join(root, 'maigret.old-00000005', OWNER_MARKER), '999999999')
    const fakeTmp = mkdtempSync(join(tmpdir(), 'cosint-life-tmp-'))
    const env = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR }
    process.env.TMP = process.env.TEMP = process.env.TMPDIR = fakeTmp
    try {
      expect((await sweepAddonLeftoversNow()).addons).toEqual(['maigret.old-00000005'])
    } finally {
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      rmSync(fakeTmp, { recursive: true, force: true })
    }
    expect(addonsDir()).toEqual(['maigret.old-00000004'])
  })

  it('démarrage : restes abandonnés balayés (préparation, ancienne version, dossier de travail)', async () => {
    const root = join(state.userData, 'addons')
    mkdirSync(root, { recursive: true })
    mkdirSync(join(root, 'maigret.staging-00000001'))
    writeFileSync(join(root, 'maigret.staging-00000001', OWNER_MARKER), String(process.pid))
    mkdirSync(join(root, 'sherlock.old-00000002'))
    // Une AUTRE instance vivante (le processus parent) : jamais touchée.
    mkdirSync(join(root, 'dnstwist.staging-00000003'))
    writeFileSync(join(root, 'dnstwist.staging-00000003', OWNER_MARKER), String(process.ppid))
    const fakeTmp = mkdtempSync(join(tmpdir(), 'cosint-life-tmp-'))
    mkdirSync(join(fakeTmp, 'cosint-addon-AbC123'))
    writeFileSync(join(fakeTmp, 'cosint-addon-AbC123', OWNER_MARKER), String(process.pid))
    writeFileSync(join(fakeTmp, 'cosint-addon-AbC123', 'input.jpg'), 'x')
    const env = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR }
    process.env.TMP = process.env.TEMP = process.env.TMPDIR = fakeTmp
    try {
      const swept = await sweepAddonLeftoversNow()
      expect(swept.addons.sort()).toEqual(['maigret.staging-00000001', 'sherlock.old-00000002'])
      expect(swept.work).toEqual(['cosint-addon-AbC123'])
    } finally {
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      rmSync(fakeTmp, { recursive: true, force: true })
    }
    expect(addonsDir()).toEqual(['dnstwist.staging-00000003'])
  })
})

describe('exécution', () => {
  beforeEach(async () => {
    await install('instaloader', '4.16')
  })

  it('code inattendu + diagnostic de l’analyseur (Instaloader 429 → code 4) : rapport « rate-limited »', async () => {
    let cwd = ''
    let pathVar = ''
    h.cli = async (_exe, _pre, _argv, opts) => {
      cwd = opts.cwd
      pathVar = Object.entries(opts.env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? ''
      return ok({ code: 4, stderr: 'JSON Query to graphql/query: 429 Too Many Requests [retrying; skip with ^C]\n' })
    }
    const started = await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'instagram', lang: 'en' })
    expect('runId' in started).toBe(true)
    const ev = await waitEvent((started as { runId: string }).runId)
    expect(ev.type).toBe('done')
    if (ev.type === 'done') expect(ev.report.outcomes[0]).toMatchObject({ status: 'error', error: 'rate-limited' })
    // venv en tête du PATH ; dossier de travail supprimé.
    const venvBin = dirname(pythonExecutableInVenv(addonPaths(state.userData, 'instaloader').venv, process.platform))
    expect(pathVar.startsWith(venvBin)).toBe(true)
    await waitFor(() => !existsSync(dirname(cwd)))
  })

  it('code inattendu sans rien d’exploitable : erreur bad-output avec la dernière ligne', async () => {
    h.cli = async () => ok({ code: 2, stderr: 'Traceback…\nKeyError: boom\n' })
    const started = await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'instagram', lang: 'en' })
    const ev = await waitEvent((started as { runId: string }).runId)
    expect(ev).toMatchObject({ type: 'error', code: 'bad-output', detail: 'KeyError: boom' })
  })

  it('interpréteur du venv disparu : état « broken », exécution refusée « not-installed »', async () => {
    rmSync(pythonExecutableInVenv(addonPaths(state.userData, 'instaloader').venv, process.platform))
    expect((await listAddons()).find((a) => a.id === 'instaloader')?.state).toBe('broken')
    expect(await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'a', lang: 'en' })).toEqual({
      error: 'not-installed'
    })
  })

  it('lancement impossible (ENOENT) ou « No Python at » : erreur qui demande de réinstaller l’add-on', async () => {
    h.cli = async () => ok({ code: null, spawnError: 'spawn C:\\x\\venv\\Scripts\\python.exe ENOENT' })
    const a = (await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'a', lang: 'en' })) as { runId: string }
    expect(await waitEvent(a.runId)).toMatchObject({
      type: 'error',
      code: 'spawn-failed',
      detail: expect.stringContaining('reinstall this add-on')
    })
    await waitFor(() => runs.size === 0)
    h.cli = async () => ok({ code: 103, stderr: "No Python at 'C:\\Python314\\python.exe'\r\n" })
    const b = (await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'a', lang: 'fr' })) as { runId: string }
    expect(await waitEvent(b.runId)).toMatchObject({
      type: 'error',
      code: 'spawn-failed',
      detail: expect.stringContaining('réinstallez cet add-on')
    })
  })

  it('add-on intrusif : consentement retiré pendant la confirmation d’exécution → refusé', async () => {
    await install('holehe', '1.61')
    h.dialogs.length = 0
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    h.onDialog = async (title) => {
      if (title !== 'Confirm run') return
      expect(await setAddonConsent(sender, 'holehe', false, 'en')).toEqual({ consent: false })
      return { response: 0, checkboxChecked: false }
    }
    expect(await runAddonText(sender, { id: 'holehe', kind: 'email', target: 'a@example.com', lang: 'en' })).toEqual({
      error: 'consent-required'
    })
    expect(h.dialogs).toEqual(['Confirm run'])
    expect(runs.size).toBe(0)
  })

  it('add-on intrusif : installation devenue inutilisable pendant la confirmation → refusé', async () => {
    await install('holehe', '1.61')
    h.dialogs.length = 0
    h.cli = async () => {
      throw new Error('jamais exécuté')
    }
    h.onDialog = async (title) => {
      if (title !== 'Confirm run') return
      rmSync(addonPaths(state.userData, 'holehe').stateFile)
      return { response: 0, checkboxChecked: false }
    }
    expect(await runAddonText(sender, { id: 'holehe', kind: 'email', target: 'a@example.com', lang: 'en' })).toEqual({
      error: 'not-installed'
    })
    expect(h.dialogs).toEqual(['Confirm run'])
    expect(runs.size).toBe(0)
  })

  it('une seule exécution d’add-on à la fois', async () => {
    let started = false
    h.cli = async (_e, _p, _a, opts) => untilAborted(opts, () => (started = true))
    const first = (await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'a', lang: 'en' })) as { runId: string }
    await waitFor(() => started)
    expect(await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'b', lang: 'en' })).toEqual({ error: 'busy' })
    runs.get(first.runId)?.abort()
    expect(await waitEvent(first.runId)).toMatchObject({ type: 'error', code: 'cancelled' })
  })

  // En dernier : la fermeture n'est retenue qu'une fois par processus.
  it('fermeture pendant une exécution : sortie retardée le temps du nettoyage, puis app.quit()', async () => {
    let cwd = ''
    h.cli = async (_e, _p, _a, opts) => untilAborted(opts, () => (cwd = opts.cwd))
    const started = (await runAddonText(sender, { id: 'instaloader', kind: 'username', target: 'a', lang: 'en' })) as {
      runId: string
    }
    await waitFor(() => cwd !== '')
    expect(existsSync(dirname(cwd))).toBe(true)
    // modules.ts interrompt les exécutions dans son propre will-quit (enregistré avant).
    for (const c of runs.values()) c.abort()
    const preventDefault = vi.fn()
    for (const fn of h.willQuit) fn({ preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    await waitFor(() => h.quitCalls === 1)
    expect(existsSync(dirname(cwd))).toBe(false)
    expect(events.find((e) => e.runId === started.runId)).toMatchObject({ type: 'error', code: 'cancelled' })
  })
})
