/**
 * v2.0 (lot L4, constat I10) — erreurs du renderer envoyées au journal (`lib/crashReport.ts`).
 *
 * Fausse cible (`addEventListener`), faux pont (`logRendererError`) et horloge injectée :
 *  - un événement `error` donne un seul envoi, masqué (chaînes citées, dossier de
 *    l'utilisateur, chemin de l'application) ; `event.filename` n'est jamais lu ;
 *  - le bruit `ResizeObserver loop …` n'est jamais envoyé ;
 *  - dédoublonnage (même erreur : un envoi par minute) et plafond (20 envois par minute) ;
 *  - une promesse rejetée avec un objet du tableau n'est jamais sérialisée ;
 *  - pont absent, partiel, qui lève ou qui rejette : aucune exception, aucun rejet non géré.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { RendererErrorReport } from '@shared/errorReport'
import {
  CRASH_MAX_PER_MINUTE,
  appPathFromHref,
  buildCrashReport,
  crashDetailText,
  createCrashReporter,
  installCrashHandlers,
  reportCrash,
  type CrashTarget
} from '@/lib/crashReport'

const HREF =
  'file:///C:/Users/Jean%20Dupont/AppData/Local/Programs/COSINT/resources/app.asar/out/renderer/index.html#/board/b1'
const STACK_LINE =
  '    at EntityNode (file:///C:/Users/Jean%20Dupont/AppData/Local/Programs/COSINT/resources/app.asar/out/renderer/assets/index-BcD3.js:812:45)'

type Listener = (event: unknown) => void

function fakeTarget(): CrashTarget & { emit: (type: string, event: unknown) => void; count: (type: string) => number } {
  const listeners = new Map<string, Listener[]>()
  return {
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
    removeEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) ?? []).filter((fn) => fn !== listener))
    },
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) listener(event)
    },
    count(type) {
      return (listeners.get(type) ?? []).length
    }
  }
}

function fakeBridge(result: () => unknown = () => Promise.resolve(true)): { calls: RendererErrorReport[]; logRendererError: (report: RendererErrorReport) => unknown } {
  const calls: RendererErrorReport[] = []
  return {
    calls,
    logRendererError(report) {
      calls.push(report)
      return result()
    }
  }
}

function errorWith(message: string, frame = STACK_LINE): Error {
  const error = new TypeError(message)
  error.stack = `TypeError: ${message}\n${frame}\n    at renderWithHooks (file:///C:/Users/Jean%20Dupont/x/out/renderer/assets/index-BcD3.js:1:2)`
  return error
}

/** Attend que les promesses en cours soient réglées (et leurs rejets signalés). */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

let uninstall: Array<() => void> = []
afterEach(() => {
  for (const fn of uninstall) fn()
  uninstall = []
})

function setup(bridgeResult?: () => unknown) {
  let now = 1_000_000
  const bridge = fakeBridge(bridgeResult)
  const reporter = createCrashReporter({ now: () => now, bridge: () => bridge, href: () => HREF })
  const target = fakeTarget()
  uninstall.push(installCrashHandlers(target, reporter))
  return {
    bridge,
    reporter,
    target,
    advance: (ms: number) => {
      now += ms
    }
  }
}

describe('crashReport — écouteurs de la fenêtre', () => {
  it('un événement error : un seul envoi, message et pile masqués', () => {
    const { bridge, target } = setup()
    target.emit('error', { error: errorWith("Cannot read properties of undefined (reading 'Jean Dupont')"), message: 'ignored' })
    expect(bridge.calls).toHaveLength(1)
    const [report] = bridge.calls
    expect(report.kind).toBe('error')
    expect(report.scope).toBe('window')
    expect(report.message).toContain('TypeError: Cannot read properties of undefined')
    expect(JSON.stringify(report)).not.toMatch(/Jean|Dupont/)
    // Chemin de l'application connu (adresse de la page) : <app>, fichier et ligne gardés.
    expect(report.stack).toContain('<app>/out/renderer/assets/index-BcD3.js:812:45')
  })

  it('sans event.error : le message seul ; event.filename n’est jamais écrit', () => {
    const { bridge, target } = setup()
    target.emit('error', { error: null, message: 'Script error.', filename: 'file:///C:/Users/Jean Dupont/secret.js', lineno: 3 })
    expect(bridge.calls).toHaveLength(1)
    expect(bridge.calls[0].message).toBe('Script error.')
    expect(JSON.stringify(bridge.calls[0])).not.toMatch(/Jean|secret/)
  })

  it('« ResizeObserver loop … » : aucun envoi', () => {
    const { bridge, target } = setup()
    target.emit('error', { error: null, message: 'ResizeObserver loop completed with undelivered notifications.' })
    target.emit('error', { error: null, message: 'ResizeObserver loop limit exceeded' })
    expect(bridge.calls).toHaveLength(0)
  })

  it('la même erreur deux fois : un seul envoi ; de nouveau après une minute', () => {
    const { bridge, target, advance } = setup()
    target.emit('error', { error: errorWith('boom') })
    target.emit('error', { error: errorWith('boom') })
    expect(bridge.calls).toHaveLength(1)
    advance(59_999)
    target.emit('error', { error: errorWith('boom') })
    expect(bridge.calls).toHaveLength(1)
    advance(1)
    target.emit('error', { error: errorWith('boom') })
    expect(bridge.calls).toHaveLength(2)
  })

  it('erreur prise par un filet PUIS relancée sur window (développement) : un seul envoi', () => {
    const { bridge, reporter, target } = setup()
    const error = errorWith('boom')
    reporter.report({ kind: 'boundary', scope: 'node', error, componentStack: '\n    at EntityNode\n    at NodeGuard(entity)' })
    target.emit('error', { error })
    expect(bridge.calls).toHaveLength(1)
    expect(bridge.calls[0].kind).toBe('boundary')
  })

  it('vingt-cinq erreurs différentes dans la minute : vingt envois', () => {
    const { bridge, target, advance } = setup()
    for (let i = 0; i < 25; i++) target.emit('error', { error: errorWith(`erreur ${i}`, `    at f${i} (x.js:${i}:1)`) })
    expect(CRASH_MAX_PER_MINUTE).toBe(20)
    expect(bridge.calls).toHaveLength(20)
    advance(60_000)
    target.emit('error', { error: errorWith('erreur 99', '    at g (x.js:99:1)') })
    expect(bridge.calls).toHaveLength(21)
  })

  it('rejet avec un objet du tableau : jamais sérialisé', () => {
    const { bridge, target } = setup()
    target.emit('unhandledrejection', { reason: { nom: 'Jean Dupont', toString: () => 'Jean Dupont' } })
    expect(bridge.calls).toHaveLength(1)
    expect(bridge.calls[0].kind).toBe('unhandledrejection')
    expect(JSON.stringify(bridge.calls[0])).not.toContain('Jean')
    expect(bridge.calls[0].message).toContain('[object Object]')
  })

  it('pose les écouteurs une seule fois par cible, et sait les retirer', () => {
    const target = fakeTarget()
    const reporter = createCrashReporter({ bridge: () => undefined })
    const off = installCrashHandlers(target, reporter)
    installCrashHandlers(target, reporter)
    expect(target.count('error')).toBe(1)
    expect(target.count('unhandledrejection')).toBe(1)
    off()
    expect(target.count('error')).toBe(0)
    expect(target.count('unhandledrejection')).toBe(0)
  })

  it('sans fenêtre (Node) : installCrashHandlers et reportCrash ne lèvent pas', () => {
    expect(() => installCrashHandlers()()).not.toThrow()
    const report = reportCrash({ kind: 'boundary', scope: 'root', error: new Error('sans fenêtre') })
    expect(report.message).toBe('Error: sans fenêtre')
  })
})

describe('crashReport — le pont', () => {
  it('pont absent ou partiel : aucune exception', () => {
    for (const bridge of [undefined, null, {}, { logRendererError: 'pas une fonction' }]) {
      const reporter = createCrashReporter({ bridge: () => bridge })
      const target = fakeTarget()
      uninstall.push(installCrashHandlers(target, reporter))
      expect(() => target.emit('error', { error: new Error('x') })).not.toThrow()
      expect(() => target.emit('unhandledrejection', { reason: 'y' })).not.toThrow()
    }
  })

  it('pont qui lève ou dont la promesse échoue : aucun rejet non géré', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const rejecting = setup(() => Promise.reject(new Error('IPC fermé')))
      rejecting.target.emit('error', { error: new Error('a') })
      expect(rejecting.bridge.calls).toHaveLength(1)
      const throwing = setup(() => {
        throw new Error('pont cassé')
      })
      expect(() => throwing.target.emit('error', { error: new Error('b') })).not.toThrow()
      await settle()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('crashReport — rapport et détail', () => {
  it('chemin de l’application : le début de l’adresse file: jusqu’à /out/renderer/', () => {
    expect(appPathFromHref(HREF)).toBe('file:///C:/Users/Jean%20Dupont/AppData/Local/Programs/COSINT/resources/app.asar')
    expect(appPathFromHref('http://localhost:5173/#/board/x')).toBeNull()
    expect(appPathFromHref('file:///C:/autre/index.html')).toBeNull()
    expect(appPathFromHref(undefined)).toBeNull()
  })

  it('la pile des composants est ajoutée à la pile, masquée elle aussi', () => {
    const report = buildCrashReport(
      { kind: 'boundary', scope: 'node', error: errorWith('boom'), componentStack: '\n    at EntityNode (C:\\Users\\Jean Dupont\\x.js:1:1)' },
      HREF
    )
    expect(report.stack).toContain('at EntityNode (<user>')
    expect(report.stack.indexOf('index-BcD3.js:812:45')).toBeLessThan(report.stack.indexOf('at EntityNode (<user>'))
    expect(report.stack).not.toMatch(/Jean|Dupont/)
  })

  it('sans adresse connue : le dossier de l’utilisateur devient <user>', () => {
    const report = buildCrashReport({ kind: 'error', scope: 'window', error: errorWith('boom') })
    expect(report.stack).toContain('<user>')
    expect(report.stack).not.toMatch(/Jean|Dupont/)
  })

  it('bornes : message ≤ 500 caractères, message et pile ≤ 2 000', () => {
    const long = new Error('x'.repeat(5_000))
    long.stack = `Error: ${'x'.repeat(5_000)}\n${'    at f (a.js:1:1)\n'.repeat(500)}`
    const report = buildCrashReport({ kind: 'error', scope: 'window', error: long }, HREF)
    expect(report.message.length).toBeLessThanOrEqual(500)
    expect(report.message.length + report.stack.length).toBeLessThanOrEqual(2_000)
  })

  it('« Copier le détail » : version, endroit, date, message et pile masqués', () => {
    const report = buildCrashReport({ kind: 'boundary', scope: 'root', error: errorWith("Unexpected token 'J', \"Jean Dupont\" is not valid JSON") }, HREF)
    const text = crashDetailText(report, Date.UTC(2026, 10, 30, 12, 0, 0), '2.0.0')
    expect(text.split('\n').slice(0, 4)).toEqual(['COSINT 2.0.0', 'scope: root', 'kind: boundary', 'date: 2026-11-30T12:00:00.000Z'])
    expect(text).toContain('message: TypeError: Unexpected token')
    expect(text).toContain('stack:\n')
    expect(text).not.toMatch(/Jean|Dupont/)
  })
})
