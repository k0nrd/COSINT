/**
 * v2.0 — câblage des photos de profil dans src/main/modules.ts : les candidates d'une
 * recherche sont notées AVANT l'envoi de `done`, pour la fenêtre qui l'a lancée, avec le
 * rapport lu par le main ; le passage en « 100 % local » et la fermeture interrompent les
 * téléchargements ; les canaux sont installés avec l'autorisation réseau des recherches.
 *
 * electron, windows et runCli sont remplacés ; profilePhotos est espionné (aucun transport,
 * aucune requête). Le moteur factice écrit un rapport inventé.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  order: [] as string[],
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>(),
  appEvents: new Map<string, Array<() => void>>(),
  cli: null as ((argv: string[], opts: { signal?: AbortSignal }) => Promise<unknown>) | null,
  remember: [] as Array<{ runId: string; owner: number; report: unknown }>,
  aborts: 0,
  setup: [] as Array<{ isNetworkAllowed: () => boolean; isQuitting: () => boolean }>
}))

vi.mock('electron', () => ({
  app: {
    on: (event: string, fn: () => void) => {
      h.appEvents.set(event, [...(h.appEvents.get(event) ?? []), fn])
    },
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

vi.mock('../src/main/profilePhotos', () => ({
  rememberRunPhotos: (runId: string, owner: number, report: unknown) => {
    h.order.push(`remember:${runId}`)
    h.remember.push({ runId, owner, report })
  },
  abortAllPhotoFetches: () => {
    h.aborts++
  },
  setupProfilePhotos: (options: { isNetworkAllowed: () => boolean; isQuitting: () => boolean }) => {
    h.setup.push(options)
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

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const file = join(root, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
}

const tick = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('modules.ts — photos de profil', () => {
  let root = ''
  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('candidates notées avant `done` (fenêtre et rapport du main) ; « 100 % local » et fermeture interrompent', async () => {
    root = mkdtempSync(join(tmpdir(), 'cosint-photos-wiring-'))
    h.appPath = join(root, 'app')
    h.userData = join(root, 'userData')
    mkdirSync(h.userData, { recursive: true })
    const cosintRoot = join(h.appPath, 'cosint')
    writeTree(cosintRoot, { 'cli/cosint.py': '# stub\n', 'modules/github_profile/manifest.yaml': 'slug: github_profile\n' })
    const done = (stdout: string): RunCliResult => ({
      code: 0,
      stdout,
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    const engineReport = {
      target: { kind: 'username', value: 'god' },
      run_id: 'engine-run',
      duration_s: 1,
      outcomes: [
        {
          slug: 'github_profile',
          version: '1.0.0',
          status: 'ok',
          duration_s: 1,
          error: null,
          blocked_reason: null,
          findings: [
            {
              site: 'Site 001',
              url: 'https://site001.example.org/god',
              field: 'profile_url',
              value: 'https://site001.example.org/god',
              confidence: 0.7,
              source: 'github_profile@1.0.0',
              fetched_at: '2026-11-22T10:00:00Z'
            },
            {
              site: 'Site 001',
              url: 'https://site001.example.org/god',
              field: 'profile_image_url',
              value: 'https://img.site001.example.org/a.png',
              confidence: 0.7,
              source: 'github_profile@1.0.0',
              fetched_at: '2026-11-22T10:00:00Z'
            }
          ]
        }
      ]
    }
    h.cli = async (argv) => {
      if (argv.includes('import sys;print(sys.version)')) return done('3.12.1 (main)')
      if (argv[0] === '-c') return done('')
      if (argv.includes('--version')) return done('cosint 2.0.0')
      if (argv.includes('lookup')) {
        writeFileSync(argv[argv.indexOf('--out') + 1], JSON.stringify(engineReport))
        return done('')
      }
      if (argv.includes('list')) {
        return done(
          JSON.stringify({
            modules: [
              {
                slug: 'github_profile',
                name: 'github_profile',
                version: '1.0.0',
                kind: 'username',
                targets: ['username'],
                tier: 'bundled',
                state: 'declared',
                path: join(cosintRoot, 'modules', 'github_profile'),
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
    expect(h.setup).toHaveLength(1)
    const events: Array<{ runId: string; type: string }> = []
    const window1 = {
      id: 1,
      isDestroyed: () => false,
      send: (channel: string, payload: { runId: string; type: string }) => {
        if (channel !== 'modules:event') return
        events.push(payload)
        if (payload.type === 'done') h.order.push(`done:${payload.runId}`)
      },
      once: () => undefined,
      removeListener: () => undefined
    }
    const call = (channel: string, payload?: unknown): Promise<unknown> =>
      Promise.resolve(h.handlers.get(channel)!({ sender: window1 }, payload))

    expect(h.setup[0].isNetworkAllowed()).toBe(false)
    await call('modules:set-network-allowed', true)
    expect(h.setup[0].isNetworkAllowed()).toBe(true)
    expect(h.setup[0].isQuitting()).toBe(false)

    const started = (await call('modules:lookup', { target: 'god', kind: 'username', modules: ['github_profile'] })) as { runId: string }
    expect(typeof started.runId).toBe('string')
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'done' || e.type === 'error'); i++) await tick()
    expect(events.find((e) => e.runId === started.runId)?.type).toBe('done')
    expect(h.order).toEqual([`remember:${started.runId}`, `done:${started.runId}`])
    expect(h.remember[0].owner).toBe(1)
    const report = h.remember[0].report as { outcomes: Array<{ findings: Array<{ field: string; value: string }> }> }
    expect(report.outcomes[0].findings[1]).toMatchObject({ field: 'profile_image_url', value: 'https://img.site001.example.org/a.png' })

    // « 100 % local » dans la fenêtre : les téléchargements en cours sont interrompus.
    const before = h.aborts
    await call('modules:set-network-allowed', false)
    expect(h.aborts).toBe(before + 1)
    expect(h.setup[0].isNetworkAllowed()).toBe(false)
    // Fermeture de l'application : idem, et l'autorisation tombe.
    for (const fn of h.appEvents.get('will-quit') ?? []) fn()
    expect(h.aborts).toBe(before + 2)
    expect(h.setup[0].isQuitting()).toBe(true)
  })
})
