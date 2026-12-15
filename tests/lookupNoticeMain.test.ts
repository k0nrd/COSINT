/**
 * v2.0 (T-0018, lot L10) — fin d'un lot de recherches côté processus principal : canal
 * `window:lookup-done` de src/main/windows.ts, avec un Electron simulé (fenêtres avec
 * `isFocused` et `flashFrame`, classe `Notification` qui garde ses options).
 *
 * Un fichier à part de tests/windowsMain.test.ts, dont le faux Electron n'a ni
 * `Notification`, ni `flashFrame`, ni `isFocused` (il prouve que windows.ts s'en passe).
 *
 *  1. fenêtre au premier plan : rien (ni clignotement, ni notification) ;
 *  2. en arrière-plan, réduite ou cachée : clignotement, puis arrêt au focus ; notification
 *     dans la langue du processus principal, sans la valeur cherchée ;
 *  3. charge refusée (clé `target` en trop, texte, nombre faux) : rien ;
 *  4. limiteur : une par fenêtre toutes les 10 s, quatre en tout ;
 *  5. `Notification.isSupported() === false`, constructeur qui lève : clignotement seul ;
 *  6. clic sur la notification : la fenêtre revient au premier plan ;
 *  7. AUMID posé sous Windows, version empaquetée seulement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeWin {
  options: Record<string, unknown>
  webContents: { id: number; destroyed: boolean }
  minimized: boolean
  visible: boolean
  destroyed: boolean
  hasFocus: boolean
  flashes: boolean[]
  restored: number
  emit(event: string, ...args: unknown[]): boolean
  focus(): void
  blur(): void
  close(): void
}

interface FakeNotice {
  options: Record<string, unknown>
  shown: number
  emit(event: string, ...args: unknown[]): boolean
  listenerCount(event: string): number
}

const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  handlers: new Map<string, (event: { sender: unknown }, ...args: unknown[]) => unknown>(),
  appListeners: new Map<string, Array<(...args: unknown[]) => void>>(),
  focused: null as unknown,
  notices: [] as unknown[],
  supported: true,
  throwOnCreate: false,
  isPackaged: true,
  aumids: [] as string[],
  nextId: 1
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')

  class Contents extends EventEmitter {
    id = electron.nextId++
    destroyed = false
    isDestroyed(): boolean {
      return this.destroyed
    }
    send(): void {}
    reload(): void {}
  }

  class BrowserWindow extends EventEmitter {
    webContents = new Contents()
    minimized = false
    visible = false
    destroyed = false
    hasFocus = false
    flashes: boolean[] = []
    restored = 0
    constructor(public options: Record<string, unknown>) {
      super()
      electron.windows.push(this)
    }
    static getFocusedWindow(): unknown {
      return electron.focused
    }
    static getAllWindows(): unknown[] {
      return electron.windows.filter((win) => !(win as BrowserWindow).destroyed)
    }
    static fromWebContents(contents: unknown): unknown {
      return electron.windows.find((win) => (win as BrowserWindow).webContents === contents) ?? null
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    isMinimized(): boolean {
      return this.minimized
    }
    isMaximized(): boolean {
      return false
    }
    isFullScreen(): boolean {
      return false
    }
    isVisible(): boolean {
      return this.visible
    }
    isFocused(): boolean {
      return this.hasFocus
    }
    flashFrame(flag: boolean): void {
      if (this.destroyed) throw new Error('Object has been destroyed')
      this.flashes.push(flag)
    }
    getBounds(): { x: number; y: number; width: number; height: number } {
      return { x: 0, y: 0, width: 1440, height: 900 }
    }
    restore(): void {
      this.restored++
      this.minimized = false
    }
    show(): void {
      const first = !this.visible
      this.visible = true
      if (first) this.emit('show')
    }
    focus(): void {
      if (electron.focused && electron.focused !== this) (electron.focused as BrowserWindow).blur()
      this.hasFocus = true
      electron.focused = this
      this.emit('focus')
    }
    blur(): void {
      this.hasFocus = false
      if (electron.focused === this) electron.focused = null
      this.emit('blur')
    }
    loadURL(): Promise<void> {
      return Promise.resolve()
    }
    loadFile(): Promise<void> {
      return Promise.resolve()
    }
    close(): void {
      this.destroyed = true
      this.webContents.destroyed = true
      this.hasFocus = false
      if (electron.focused === this) electron.focused = null
      this.emit('closed')
    }
  }

  class Notification extends EventEmitter {
    shown = 0
    constructor(public options: Record<string, unknown>) {
      super()
      if (electron.throwOnCreate) throw new Error('pas de service de notifications')
      electron.notices.push(this)
    }
    static isSupported(): boolean {
      return electron.supported
    }
    show(): void {
      this.shown++
    }
  }

  return {
    app: {
      get isPackaged() {
        return electron.isPackaged
      },
      getVersion: () => '2.0.0',
      relaunch: () => undefined,
      setAppUserModelId: (id: string) => {
        electron.aumids.push(id)
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        const list = electron.appListeners.get(event) ?? []
        list.push(listener)
        electron.appListeners.set(event, list)
      }
    },
    BrowserWindow,
    Notification,
    dialog: {
      showMessageBox: async () => ({ response: 1 })
    },
    ipcMain: {
      handle: (channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => unknown) => {
        electron.handlers.set(channel, listener)
      }
    },
    screen: {
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
    }
  }
})

type WindowsModule = typeof import('../src/main/windows')
type LocaleModule = typeof import('../src/main/locale')

let windows: WindowsModule
let locale: LocaleModule

const TARGET = 'alice@example.org'
const BOARD_TITLE = 'Enquête Alice Martin'

function emitApp(event: string, ...args: unknown[]): void {
  for (const listener of electron.appListeners.get(event) ?? []) listener(...args)
}

function invoke(channel: string, sender: unknown, ...args: unknown[]): Promise<unknown> {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`canal non enregistré : ${channel}`)
  return Promise.resolve(handler({ sender }, ...args))
}

/** Bilan d'un lot, tel que l'enverra le renderer (que des entiers). */
function notice(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { runs: 2, findings: 5, ok: 3, empty: 1, degraded: 0, blocked: 1, error: 0, cancelled: 0, failedRuns: 0, ...over }
}

function done(win: FakeWin, payload: unknown = notice()): Promise<unknown> {
  return invoke('window:lookup-done', win.webContents, payload)
}

/** Crée une fenêtre, l'affiche et lui donne le focus (premier plan). */
function open(): FakeWin {
  const win = windows.createWindow() as unknown as FakeWin
  win.emit('ready-to-show')
  win.focus()
  return win
}

function notices(): FakeNotice[] {
  return electron.notices as FakeNotice[]
}

beforeEach(async () => {
  electron.windows.length = 0
  electron.handlers.clear()
  electron.appListeners.clear()
  electron.focused = null
  electron.notices.length = 0
  electron.supported = true
  electron.throwOnCreate = false
  electron.isPackaged = true
  electron.aumids.length = 0
  vi.resetModules()
  locale = await import('../src/main/locale')
  windows = await import('../src/main/windows')
  windows.setupWindows()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('window:lookup-done — premier plan ou arrière-plan', () => {
  it('fenêtre au premier plan : ni clignotement ni notification', async () => {
    const a = open()
    expect(await done(a)).toBe(false)
    expect(a.flashes).toEqual([])
    expect(notices()).toHaveLength(0)
  })

  it('fenêtre en arrière-plan : clignote, notifie, puis cesse de clignoter au focus', async () => {
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    expect(a.flashes).toEqual([true])
    expect(notices()).toHaveLength(1)
    expect(notices()[0].shown).toBe(1)
    expect(notices()[0].options).toEqual({
      id: 'cosint-lookup-done',
      title: 'COSINT : recherches terminées',
      body: 'Recherches : 2 · Résultats : 5 · Modules réussis : 3 · Modules sans résultat : 1 · Modules bloqués : 1'
    })
    a.focus()
    expect(a.flashes).toEqual([true, false])
    // Focus suivant : plus rien à arrêter.
    a.blur()
    a.focus()
    expect(a.flashes).toEqual([true, false])
  })

  it('une fenêtre jamais signalée ne reçoit aucun flashFrame au focus', () => {
    const a = open()
    a.blur()
    a.focus()
    expect(a.flashes).toEqual([])
  })

  it('fenêtre réduite ou cachée (même avec le focus) : signalée', async () => {
    const a = open()
    a.minimized = true
    expect(await done(a)).toBe(true)
    const b = open()
    b.visible = false
    expect(await done(b)).toBe(true)
    expect(a.flashes).toEqual([true])
    expect(b.flashes).toEqual([true])
  })

  it('la notification ne contient ni la valeur cherchée ni le titre du tableau', async () => {
    const a = open()
    a.blur()
    // Un renderer qui ajoute la cible ou le titre : refusé en entier.
    expect(await done(a, notice({ target: TARGET }))).toBe(false)
    expect(await done(a, notice({ title: BOARD_TITLE }))).toBe(false)
    expect(notices()).toHaveLength(0)
    expect(a.flashes).toEqual([])
    expect(await done(a)).toBe(true)
    const options = JSON.stringify(notices().map((entry) => entry.options))
    expect(options).not.toContain(TARGET)
    expect(options).not.toContain('alice')
    expect(options).not.toContain(BOARD_TITLE)
  })

  it('suit la langue du processus principal', async () => {
    const a = open()
    a.blur()
    locale.setMainLocale('en')
    expect(await done(a, notice({ runs: 1, findings: 0, ok: 0, empty: 0, blocked: 0, failedRuns: 1 }))).toBe(true)
    expect(notices()[0].options).toMatchObject({
      title: 'COSINT: lookup finished',
      body: 'Lookups: 1 · Results: 0 · Failed lookups: 1'
    })
    const b = open()
    b.blur()
    locale.setMainLocale('pl')
    expect(await done(b)).toBe(true)
    expect(notices()[1].options).toMatchObject({ title: 'COSINT: wyszukiwania zakończone' })
  })
})

describe('window:lookup-done — charges refusées', () => {
  it('texte, nombre faux, clé manquante, rien du tout : false, aucun effet', async () => {
    const a = open()
    a.blur()
    const bad: unknown[] = [
      undefined,
      null,
      'Recherches : 2',
      [],
      notice({ runs: 0 }),
      notice({ findings: -1 }),
      notice({ findings: 1.5 }),
      notice({ findings: Number.NaN }),
      notice({ findings: '5' }),
      notice({ failedRuns: undefined })
    ]
    // invoke direct : `done(a, undefined)` prendrait le bilan par défaut.
    for (const payload of bad) expect(await invoke('window:lookup-done', a.webContents, payload)).toBe(false)
    expect(a.flashes).toEqual([])
    expect(notices()).toHaveLength(0)
  })

  it('expéditeur inconnu (pas une fenêtre de l’application) : false', async () => {
    expect(await invoke('window:lookup-done', { id: 999 }, notice())).toBe(false)
    expect(await invoke('window:lookup-done', null, notice())).toBe(false)
    expect(notices()).toHaveLength(0)
  })

  it('pendant la fermeture de l’application : false', async () => {
    const a = open()
    a.blur()
    emitApp('before-quit')
    expect(await done(a)).toBe(false)
    expect(a.flashes).toEqual([])
  })
})

describe('window:lookup-done — limiteur', () => {
  it('une notification par fenêtre toutes les 10 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T22:00:00.000Z'))
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    vi.setSystemTime(new Date('2026-12-09T22:00:09.999Z'))
    expect(await done(a)).toBe(false)
    expect(notices()).toHaveLength(1)
    vi.setSystemTime(new Date('2026-12-09T22:00:10.000Z'))
    expect(await done(a)).toBe(true)
    expect(notices()).toHaveLength(2)
  })

  it('quatre au plus toutes fenêtres réunies', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T22:00:00.000Z'))
    const wins = [open(), open(), open(), open(), open()]
    // La dernière ouverte a le focus : tout le monde passe en arrière-plan.
    wins[4].blur()
    const results: unknown[] = []
    for (const win of wins) results.push(await done(win))
    expect(results).toEqual([true, true, true, true, false])
    expect(notices()).toHaveLength(4)
    expect(wins[4].flashes).toEqual([])
  })

  it('une fenêtre fermée puis une autre : la fermeture ne casse rien', async () => {
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    a.close()
    expect(await done(a)).toBe(false)
    const b = open()
    b.blur()
    expect(await done(b)).toBe(true)
  })
})

describe('window:lookup-done — sans notification du système', () => {
  it('isSupported() === false : clignotement seul', async () => {
    electron.supported = false
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    expect(a.flashes).toEqual([true])
    expect(notices()).toHaveLength(0)
  })

  it('constructeur qui lève : clignotement seul, aucune exception', async () => {
    electron.throwOnCreate = true
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    expect(a.flashes).toEqual([true])
  })
})

describe('window:lookup-done — clic sur la notification', () => {
  it('la fenêtre réduite est restaurée et revient au premier plan', async () => {
    const a = open()
    const b = open()
    a.minimized = true
    expect(electron.focused).toBe(b)
    expect(await done(a)).toBe(true)
    const toast = notices()[0]
    expect(toast.listenerCount('click')).toBe(1)
    toast.emit('click', {})
    expect(a.restored).toBe(1)
    expect(electron.focused).toBe(a)
    expect(a.flashes).toEqual([true, false])
  })

  it('fenêtre fermée avant le clic : rien, aucune exception', async () => {
    const a = open()
    a.blur()
    expect(await done(a)).toBe(true)
    a.close()
    expect(() => notices()[0].emit('click', {})).not.toThrow()
    expect(electron.focused).toBeNull()
  })

  it('fermeture ou échec de la notification : écouteurs sans erreur', async () => {
    const a = open()
    a.blur()
    await done(a)
    expect(() => notices()[0].emit('close', {})).not.toThrow()
    expect(() => notices()[0].emit('failed', {}, 'erreur')).not.toThrow()
  })
})

describe('identité Windows de l’application (AUMID)', () => {
  async function setupOn(platform: string, packaged: boolean): Promise<string[]> {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    try {
      electron.aumids.length = 0
      electron.isPackaged = packaged
      vi.resetModules()
      const fresh = await import('../src/main/windows')
      fresh.setupWindows()
      return [...electron.aumids]
    } finally {
      if (original) Object.defineProperty(process, 'platform', original)
    }
  }

  it('posée sous Windows dans la version empaquetée, la même que l’appId des raccourcis', async () => {
    expect(await setupOn('win32', true)).toEqual(['com.cosint.app'])
  })

  it('jamais en développement ni hors de Windows', async () => {
    expect(await setupOn('win32', false)).toEqual([])
    expect(await setupOn('linux', true)).toEqual([])
    expect(await setupOn('darwin', true)).toEqual([])
  })
})
