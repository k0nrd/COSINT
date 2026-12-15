/**
 * v2.0 — plusieurs fenêtres : vrais canaux IPC de modules.ts avec DEUX fenêtres
 * (electron et runCli simulés ; src/main/windows remplacé par des témoins).
 *
 *  - politique réseau : une fenêtre en « 100 % local » l'emporte, interrompt la recherche
 *    lancée par l'autre, et la fermeture de cette fenêtre rétablit l'autorisation ;
 *  - préparation de l'environnement : journal envoyé à la fenêtre qui l'a lancée ET
 *    diffusé aux autres, fin signalée aux autres ;
 *  - opérations du Market : signalées aux autres fenêtres, pas la simple lecture.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>(),
  cli: null as ((argv: string[], opts: { signal?: AbortSignal }) => Promise<unknown>) | null,
  closedListeners: [] as Array<(owner: number) => void>,
  goneListeners: [] as Array<(owner: number) => void>,
  shared: [] as Array<{ scope: string; except: unknown }>,
  broadcasts: [] as Array<{ channel: string; payload: unknown; except: unknown }>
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
  onWindowClosed: (listener: (owner: number) => void) => {
    h.closedListeners.push(listener)
  },
  onWindowRendererGone: (listener: (owner: number) => void) => {
    h.goneListeners.push(listener)
  },
  notifySharedChanged: (scope: string, except?: unknown) => {
    h.shared.push({ scope, except })
  },
  broadcastToWindows: (channel: string, payload: unknown, except?: unknown) => {
    h.broadcasts.push({ channel, payload, except })
    return 0
  }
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
  events: Array<{ runId: string; type: string; code?: string; line?: string }>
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

describe('modules.ts à deux fenêtres', () => {
  let root = ''

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('politique réseau par fenêtre, journal de préparation diffusé, Market signalé aux autres', async () => {
    root = mkdtempSync(join(tmpdir(), 'cosint-windows-modules-'))
    h.appPath = join(root, 'app')
    h.userData = join(root, 'userData')
    mkdirSync(h.userData, { recursive: true })
    const cosintRoot = join(h.appPath, 'cosint')
    writeTree(cosintRoot, { 'cli/cosint.py': '# stub\n', 'modules/phone_parse/manifest.yaml': 'slug: phone_parse\n' })

    const done = (stdout: string): RunCliResult => ({
      code: 0,
      stdout,
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    let lookups = 0
    h.cli = async (argv, opts) => {
      if (argv.includes('import sys;print(sys.version)')) return done('3.12.1 (main)')
      if (argv[0] === '-c') return done('')
      if (argv.includes('--version')) return done('cosint 2.0.0')
      if (argv.includes('lookup')) {
        lookups++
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
              {
                slug: 'phone_parse',
                name: 'Phone',
                version: '1.0.0',
                kind: 'phone',
                targets: ['phone'],
                tier: 'bundled',
                state: 'declared',
                path: join(cosintRoot, 'modules', 'phone_parse'),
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

    const { setupCosintModules } = await import('../src/main/modules')
    setupCosintModules()
    const call = (channel: string, from: FakeSender, payload?: unknown): Promise<unknown> => {
      const handler = h.handlers.get(channel)
      if (!handler) throw new Error(`no handler for ${channel}`)
      return Promise.resolve(handler({ sender: from }, payload))
    }
    const a = sender(1)
    const b = sender(2)
    const lookup = { target: '+33 1 42 68 53 00', kind: 'phone', modules: ['phone_parse'] }

    // ——— Politique réseau ———
    // Aucune fenêtre prononcée : refus (échec fermé).
    expect(await call('modules:lookup', a, lookup)).toEqual({ error: 'not-ready' })
    await call('modules:set-network-allowed', a, true)
    expect(h.shared).toEqual([{ scope: 'env', except: a }])
    expect(await call('modules:status', a)).toMatchObject({ ready: true })
    // Seconde fenêtre, mêmes réglages : rien ne change, rien n'est signalé.
    await call('modules:set-network-allowed', b, true)
    expect(h.shared).toHaveLength(1)

    // A lance une recherche ; B passe en « 100 % local » : la recherche de A est interrompue.
    const started = (await call('modules:lookup', a, lookup)) as { runId?: string }
    expect(typeof started.runId).toBe('string')
    await tick()
    expect(lookups).toBe(1)
    await call('modules:set-network-allowed', b, false)
    await tick(60)
    expect(a.events.some((event) => event.runId === started.runId && event.type === 'error')).toBe(true)
    expect(b.events).toEqual([])
    expect(h.shared[1]).toEqual({ scope: 'env', except: b })
    expect(await call('modules:status', a)).toMatchObject({ ready: false, problem: 'network-disabled' })
    // A, restée sur « standard », ne peut pas rétablir l'autorisation seule.
    await call('modules:set-network-allowed', a, true)
    expect(await call('modules:lookup', a, lookup)).toEqual({ error: 'not-ready' })
    expect(lookups).toBe(1)
    expect(h.shared).toHaveLength(2)

    // La fenêtre B se ferme : sa politique ne compte plus, les autres sont prévenues.
    expect(h.closedListeners).toHaveLength(1)
    h.closedListeners[0](2)
    expect(h.shared[2]).toEqual({ scope: 'env', except: undefined })
    expect(await call('modules:status', a)).toMatchObject({ ready: true })
    // Plus aucune fenêtre : refus.
    h.closedListeners[0](1)
    expect(await call('modules:status', a)).toMatchObject({ problem: 'network-disabled' })
    await call('modules:set-network-allowed', a, true)
    await call('modules:set-network-allowed', b, true)

    // Renderer de B planté alors qu'elle était en « 100 % local » : son ancien refus ne
    // bloque pas A (sinon plus aucune recherche jusqu'à la fermeture de la fenêtre B).
    await call('modules:set-network-allowed', b, false)
    expect(await call('modules:status', a)).toMatchObject({ problem: 'network-disabled' })
    expect(h.goneListeners).toHaveLength(1)
    h.goneListeners[0](2)
    expect(await call('modules:status', a)).toMatchObject({ ready: true })
    // La page rechargée de B se prononce à nouveau.
    await call('modules:set-network-allowed', b, true)

    // ——— Préparation de l'environnement (commune à toutes les fenêtres) ———
    h.shared.length = 0
    h.broadcasts.length = 0
    a.events.length = 0
    // Verrou des dépendances absent : la préparation s'arrête sur un message de journal.
    await call('modules:setup', a)
    const lines = a.events.filter((event) => event.runId === 'setup' && event.type === 'progress')
    expect(lines.length).toBeGreaterThan(0)
    // Chaque ligne envoyée à A est aussi diffusée aux AUTRES fenêtres (A exclue).
    expect(h.broadcasts.map((entry) => entry.payload)).toEqual(lines)
    expect(h.broadcasts.every((entry) => entry.channel === 'modules:event' && entry.except === a)).toBe(true)
    expect(b.events).toEqual([])
    await tick()
    expect(h.shared).toContainEqual({ scope: 'env', except: a })

    // ——— Market ———
    h.shared.length = 0
    await call('modules:market-list', a)
    expect(h.shared).toEqual([])
    // Même refusée, une opération laisse les autres fenêtres relire leur liste.
    await call('modules:market-install', b, { slug: 'absent_du_catalogue' })
    expect(h.shared).toEqual([{ scope: 'modules', except: b }])
  })
})
