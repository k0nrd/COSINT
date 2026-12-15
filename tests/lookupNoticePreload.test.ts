/**
 * v2.0 (T-0018, lot L10, étape 2 du lot D) — le pont `notifyLookupDone` du preload.
 *
 *  1. le preload l'expose sur `window.cosint` et n'invoque que le canal `window:lookup-done`,
 *     avec le bilan tel quel (Electron simulé : `contextBridge` et `ipcRenderer`) ; c'est le
 *     processus principal qui le revérifie (tests/lookupNoticeMain.test.ts) ;
 *  2. preload, types (index.d.ts), processus principal et renderer d'accord sur le nom, le
 *     canal et la signature (lecture des sources, comme tests/mainLocaleSync.test.ts) ;
 *  3. même signature pour l'objet du preload et `Window['cosint']` (vérifié par le typecheck).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { emptyLookupNotice, LOOKUP_DONE_CHANNEL, type LookupDoneNotice } from '../src/shared/lookupNotice'
import type { CosintApi as PreloadApi } from '../src/preload/index'
import '../src/preload/index'

/** Ce que le preload confie à Electron : l'objet exposé, et les appels `invoke`. */
const bridge = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  answer: true as unknown,
  invoke: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown): void => {
      bridge.exposed.set(key, api)
    }
  },
  ipcRenderer: {
    invoke: (...args: unknown[]): Promise<unknown> => {
      bridge.invoke(...args)
      return Promise.resolve(bridge.answer)
    },
    on: (): void => undefined,
    removeListener: (): void => undefined
  }
}))

/** L'objet que le renderer voit sous `window.cosint`. */
function exposedApi(): PreloadApi {
  const api = bridge.exposed.get('cosint')
  expect(api).toBeTruthy()
  return api as PreloadApi
}

function notice(over: Partial<LookupDoneNotice> = {}): LookupDoneNotice {
  return { ...emptyLookupNotice(), runs: 1, ...over }
}

describe('preload : notifyLookupDone (Electron simulé)', () => {
  it('exposé sur window.cosint, à côté de newWindow', () => {
    const api = exposedApi()
    expect(typeof api.notifyLookupDone).toBe('function')
    expect(typeof api.newWindow).toBe('function')
  })

  it('invoque le canal window:lookup-done, une fois, avec le bilan tel quel', async () => {
    bridge.invoke.mockClear()
    bridge.answer = true
    const sent = notice({ runs: 3, findings: 12, ok: 4, empty: 2, blocked: 1, failedRuns: 1 })
    await expect(exposedApi().notifyLookupDone(sent)).resolves.toBe(true)
    expect(bridge.invoke).toHaveBeenCalledTimes(1)
    expect(bridge.invoke).toHaveBeenCalledWith(LOOKUP_DONE_CHANNEL, sent)
    // Rien d'ajouté ni d'enlevé : le principal revérifie les clés exactes.
    const payload = bridge.invoke.mock.calls[0][1]
    expect(payload).toBe(sent)
    expect(bridge.invoke.mock.calls[0]).toHaveLength(2)
  })

  it('rend la réponse du principal telle quelle (false : refusé, ou fenêtre au premier plan)', async () => {
    bridge.invoke.mockClear()
    bridge.answer = false
    await expect(exposedApi().notifyLookupDone(notice())).resolves.toBe(false)
    expect(bridge.invoke).toHaveBeenCalledTimes(1)
    bridge.answer = true
  })
})

describe('pont : preload, types, principal et renderer d’accord (lecture des sources)', () => {
  const source = (path: string): string =>
    readFileSync(join(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n')
  const preload = source('src/preload/index.ts')
  const preloadTypes = source('src/preload/index.d.ts')
  const windows = source('src/main/windows.ts')
  const runs = source('src/renderer/src/flow/useModuleRuns.ts')

  it('preload : notifyLookupDone invoque window:lookup-done avec le bilan', () => {
    expect(preload).toMatch(
      /notifyLookupDone: \(notice: LookupDoneNotice\): Promise<boolean> =>\s*ipcRenderer\.invoke\('window:lookup-done', notice\)/
    )
    // Le littéral du preload est bien le canal partagé.
    expect(LOOKUP_DONE_CHANNEL).toBe('window:lookup-done')
  })

  it('preload : le bilan est importé en type seulement, comme les autres types partagés', () => {
    expect(preload).toContain("import type { LookupDoneNotice } from '../shared/lookupNotice'")
    expect(preload).not.toMatch(/^import \{[^}]*\} from '\.\.\/shared\/lookupNotice'/m)
  })

  it('types : la même méthode, avec la même signature', () => {
    expect(preloadTypes).toContain("import type { LookupDoneNotice } from '../shared/lookupNotice'")
    expect(preloadTypes).toContain('notifyLookupDone(notice: LookupDoneNotice): Promise<boolean>')
  })

  it('principal : le canal est géré dans windows.ts, avec la constante partagée', () => {
    expect(windows).toMatch(/import \{[^}]*\bLOOKUP_DONE_CHANNEL\b[^}]*\} from '\.\.\/shared\/lookupNotice'/)
    expect(windows).toMatch(/ipcMain\.handle\(LOOKUP_DONE_CHANNEL,/)
  })

  it('renderer : l’accès facultatif de useModuleRuns appelle le même nom', () => {
    expect(runs).toMatch(/notifyLookupDone\?: \(notice: LookupDoneNotice\) => Promise<boolean>/)
    expect(runs).toMatch(/typeof [\w.]+\.notifyLookupDone !== 'function'/)
    expect(runs).toMatch(/\.notifyLookupDone\(notice\)/)
  })

  it('les voisins sont toujours là (newWindow, setAppLocale, logRendererError)', () => {
    for (const text of [preload, preloadTypes]) {
      expect(text).toContain('newWindow')
      expect(text).toContain('setAppLocale')
      expect(text).toContain('logRendererError')
    }
  })
})

describe('types : même signature pour l’objet du preload et Window["cosint"]', () => {
  it('vérifié par le typecheck (aucun effet à l’exécution)', () => {
    type Expected = (notice: LookupDoneNotice) => Promise<boolean>
    expectTypeOf<PreloadApi['notifyLookupDone']>().toEqualTypeOf<Expected>()
    expectTypeOf<Window['cosint']['notifyLookupDone']>().toEqualTypeOf<Expected>()
  })
})
