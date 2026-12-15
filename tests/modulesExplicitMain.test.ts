/**
 * v2.0 — modules « à demande explicite » (username_sites, person_name_search) : au plus
 * UNE recherche de ce genre à la fois pour TOUTE l'application, imposé par le processus
 * principal (vrai canal IPC `modules:lookup` de modules.ts ; electron et runCli simulés).
 *
 * Chaque fenêtre a sa propre file d'attente dans son renderer et n'y voit que ses
 * recherches : la borne « une à la fois » de useModuleRuns ne vaut donc que par fenêtre.
 * Sans la borne du main, deux fenêtres lancent deux balayages de plusieurs centaines de
 * sites en même temps, chacun dans son processus Python avec son propre seau de débit.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'
import { EXPLICIT_ONLY_MODULES } from '../src/shared/cosintModules'

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>(),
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
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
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

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return {
    ...real,
    runCli: (_exe: string, _pre: string[], argv: string[], opts: RunCliOptions) =>
      (h.cli as NonNullable<typeof h.cli>)(argv, opts) as Promise<RunCliResult>
  }
})

interface FakeSender {
  id: number
  events: Array<{ runId: string; type: string; code?: string }>
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
  once(): void
  removeListener(): void
}

function sender(id: number): FakeSender {
  const s: FakeSender = {
    id,
    events: [],
    isDestroyed: () => false,
    send: (channel, payload) => {
      if (channel === 'modules:event') s.events.push(payload as FakeSender['events'][number])
    },
    once: () => undefined,
    removeListener: () => undefined
  }
  return s
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const file = join(root, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
}

const tick = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('modules:lookup — une seule recherche « à demande explicite » pour toute l’application', () => {
  let root = ''

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('deux fenêtres : la seconde reçoit « busy » tant que la première tourne, puis passe', async () => {
    // Le test vaut pour les modules réellement déclarés « à demande explicite ».
    expect([...EXPLICIT_ONLY_MODULES].sort()).toEqual(['person_name_search', 'username_sites'])

    root = mkdtempSync(join(tmpdir(), 'cosint-explicit-main-'))
    h.appPath = join(root, 'app')
    h.userData = join(root, 'userData')
    mkdirSync(h.userData, { recursive: true })
    const cosintRoot = join(h.appPath, 'cosint')
    writeTree(cosintRoot, { 'cli/cosint.py': '# stub\n', 'modules/username_sites/manifest.yaml': 'slug: username_sites\n' })

    const done = (stdout: string): RunCliResult => ({
      code: 0,
      stdout,
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    const moduleRow = (slug: string, kind: string): Record<string, unknown> => ({
      slug,
      name: slug,
      version: '1.0.0',
      kind,
      targets: [kind],
      tier: 'bundled',
      state: 'declared',
      path: join(cosintRoot, 'modules', slug),
      description: '',
      author: '',
      domains: [],
      issues: []
    })
    /** Recherches lancées (liste de modules demandée), dans l'ordre. */
    const started: string[] = []
    h.cli = async (argv, opts) => {
      if (argv.includes('import sys;print(sys.version)')) return done('3.12.1 (main)')
      if (argv[0] === '-c') return done('')
      if (argv.includes('--version')) return done('cosint 2.0.0')
      if (argv.includes('lookup')) {
        started.push(argv[argv.indexOf('--modules') + 1] ?? '?')
        // Une recherche ne se termine que lorsqu'elle est annulée.
        return new Promise((resolve) => {
          const stop = (): void => resolve({ ...done(''), code: null, cancelled: true })
          if (opts.signal?.aborted) stop()
          else opts.signal?.addEventListener('abort', stop, { once: true })
        })
      }
      if (argv.includes('list')) {
        return done(
          JSON.stringify({
            modules: [
              moduleRow('username_sites', 'username'),
              moduleRow('person_name_search', 'meta'),
              moduleRow('github_profile', 'username')
            ]
          })
        )
      }
      return done('{}')
    }

    const { setupCosintModules } = await import('../src/main/modules')
    setupCosintModules()
    const call = (channel: string, from: FakeSender, payload?: unknown): Promise<unknown> => {
      const handler = h.handlers.get(channel)
      if (!handler) throw new Error(`no handler for ${channel}`)
      return Promise.resolve(handler({ sender: from }, payload))
    }
    const a = sender(1)
    const b = sender(2)
    const c = sender(3)
    await call('modules:set-network-allowed', a, true)
    await call('modules:set-network-allowed', b, true)
    await call('modules:set-network-allowed', c, true)

    const sweep = (target: string): Record<string, unknown> => ({ target, kind: 'username', modules: ['username_sites'] })

    // Fenêtre A : la recherche multi-sites démarre.
    const first = (await call('modules:lookup', a, sweep('alice'))) as { runId?: string }
    expect(typeof first.runId).toBe('string')
    await tick()
    expect(started).toHaveLength(1)

    // Fenêtre B, pendant ce temps : même module → « busy », AUCUN second processus.
    expect(await call('modules:lookup', b, sweep('bob'))).toEqual({ error: 'busy' })
    // L'autre module à demande explicite compte dans la même borne (fenêtre C).
    expect(
      await call('modules:lookup', c, { target: 'Jeanne Martin', kind: 'meta', modules: ['person_name_search'] })
    ).toEqual({ error: 'busy' })
    // Mêlé à un module ordinaire : toujours refusé.
    expect(
      await call('modules:lookup', b, { target: 'bob', kind: 'username', modules: ['github_profile', 'username_sites'] })
    ).toEqual({ error: 'busy' })
    // La fenêtre A elle-même n'en lance pas une seconde non plus.
    expect(await call('modules:lookup', a, sweep('carol'))).toEqual({ error: 'busy' })
    await tick()
    expect(started).toHaveLength(1)

    // Un module ordinaire n'est PAS retenu par cette borne.
    const plain = (await call('modules:lookup', b, { target: 'bob', kind: 'username', modules: ['github_profile'] })) as {
      runId?: string
    }
    expect(typeof plain.runId).toBe('string')
    await tick()
    expect(started).toHaveLength(2)

    // La recherche de A se termine (annulée ici) : celle de B peut alors démarrer.
    expect(await call('modules:cancel', a, first.runId)).toBe(true)
    await tick(80)
    expect(a.events.some((event) => event.runId === first.runId && event.type === 'error')).toBe(true)
    const second = (await call('modules:lookup', b, sweep('bob'))) as { runId?: string }
    expect(typeof second.runId).toBe('string')
    await tick()
    expect(started).toHaveLength(3)
    // Et la borne tient de nouveau.
    expect(
      await call('modules:lookup', c, { target: 'Jeanne Martin', kind: 'meta', modules: ['person_name_search'] })
    ).toEqual({ error: 'busy' })

    // Nettoyage : plus rien ne tourne.
    await call('modules:cancel', b, second.runId)
    await call('modules:cancel', b, plain.runId)
    await tick(80)
    const last = (await call('modules:lookup', c, {
      target: 'Jeanne Martin',
      kind: 'meta',
      modules: ['person_name_search']
    })) as { runId?: string }
    expect(typeof last.runId).toBe('string')
    await call('modules:cancel', c, last.runId)
    await tick(80)
  })
})
