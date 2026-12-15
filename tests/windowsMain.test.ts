/**
 * v2.0 — une application, plusieurs fenêtres : câblage Electron (src/main/windows.ts)
 * et garde côté renderer (lib/boardClaim), avec un Electron simulé.
 *
 * Couvre : second lancement → une fenêtre de plus, mêmes webPreferences pour toutes,
 * action de menu vers la bonne fenêtre, réservation d'un tableau (refus + dialogue natif
 * + mise au premier plan de la fenêtre qui le tient), restitution à la fermeture / au
 * rechargement / au plantage du renderer, diffusion des états communs, et l'enchaînement
 * d'ouverture du renderer (openWithClaim) branché sur ce même processus principal simulé.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeWin {
  options: Record<string, unknown>
  webContents: FakeContents
  shown: number
  focused: number
  restored: number
  minimized: boolean
  maximized: boolean
  visible: boolean
  destroyed: boolean
  bounds: { x: number; y: number; width: number; height: number }
  emit(event: string, ...args: unknown[]): boolean
  focus(): void
  close(): void
}

interface FakeContents {
  id: number
  sent: Array<[string, unknown]>
  destroyed: boolean
  /** v2.0 (L4) : nombre d'appels à reload() (rechargement après un plantage). */
  reloads: number
  emit(event: string, ...args: unknown[]): boolean
}

const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  handlers: new Map<string, (event: { sender: unknown }, ...args: unknown[]) => unknown>(),
  appListeners: new Map<string, Array<(...args: unknown[]) => void>>(),
  focused: null as unknown,
  dialogs: [] as Array<{ parent: unknown; options: { buttons: string[]; message: string; title: string } }>,
  dialogResponse: 1,
  relaunches: 0,
  nextId: 1
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')

  class Contents extends EventEmitter {
    id = electron.nextId++
    sent: Array<[string, unknown]> = []
    destroyed = false
    isDestroyed(): boolean {
      return this.destroyed
    }
    send(channel: string, payload: unknown): void {
      if (this.destroyed) throw new Error('Object has been destroyed')
      this.sent.push([channel, payload])
    }
    reloads = 0
    reload(): void {
      this.reloads++
    }
  }

  class BrowserWindow extends EventEmitter {
    webContents = new Contents()
    shown = 0
    focused = 0
    restored = 0
    minimized = false
    maximized = false
    visible = false
    destroyed = false
    bounds: { x: number; y: number; width: number; height: number }
    constructor(public options: Record<string, unknown>) {
      super()
      this.bounds = {
        x: typeof options.x === 'number' ? options.x : 200,
        y: typeof options.y === 'number' ? options.y : 100,
        width: options.width as number,
        height: options.height as number
      }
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
      return this.maximized
    }
    isFullScreen(): boolean {
      return false
    }
    isVisible(): boolean {
      return this.visible
    }
    getBounds(): { x: number; y: number; width: number; height: number } {
      return this.bounds
    }
    restore(): void {
      this.restored++
      this.minimized = false
    }
    show(): void {
      this.shown++
      const first = !this.visible
      this.visible = true
      if (first) this.emit('show')
    }
    focus(): void {
      this.focused++
      electron.focused = this
      this.emit('focus')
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
      if (electron.focused === this) electron.focused = null
      this.emit('closed')
    }
  }

  return {
    app: {
      isPackaged: true,
      getVersion: () => '2.0.0',
      relaunch: () => {
        electron.relaunches++
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        const list = electron.appListeners.get(event) ?? []
        list.push(listener)
        electron.appListeners.set(event, list)
      }
    },
    BrowserWindow,
    dialog: {
      showMessageBox: async (parent: unknown, options: { buttons: string[]; message: string; title: string }) => {
        electron.dialogs.push({ parent, options })
        return { response: electron.dialogResponse }
      }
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

let windows: WindowsModule

function emitApp(event: string, ...args: unknown[]): void {
  for (const listener of electron.appListeners.get(event) ?? []) listener(...args)
}

function invoke(channel: string, win: FakeWin, ...args: unknown[]): Promise<unknown> {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`canal non enregistré : ${channel}`)
  return Promise.resolve(handler({ sender: win.webContents }, ...args))
}

function allWindows(): FakeWin[] {
  return electron.windows as FakeWin[]
}

/** Crée une fenêtre et simule son premier affichage. */
function open(from: FakeWin | null = null): FakeWin {
  const win = windows.createWindow(from as never) as unknown as FakeWin
  win.emit('ready-to-show')
  return win
}

beforeEach(async () => {
  electron.windows.length = 0
  electron.handlers.clear()
  electron.appListeners.clear()
  electron.dialogs.length = 0
  electron.focused = null
  electron.dialogResponse = 1
  electron.relaunches = 0
  vi.resetModules()
  windows = await import('../src/main/windows')
  windows.setupWindows()
})

describe('fenêtres — fabrique et second lancement', () => {
  it('toutes les fenêtres ont les mêmes webPreferences durcies', () => {
    const a = open()
    emitApp('second-instance', {}, [], '', null)
    const b = allWindows()[1]
    expect(allWindows()).toHaveLength(2)
    expect(b.options.webPreferences).toEqual(a.options.webPreferences)
    expect(a.options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    })
    expect(windows.windowCount()).toBe(2)
  })

  it('relancer COSINT ouvre une AUTRE fenêtre, décalée, mise au premier plan une fois affichée', () => {
    const a = open()
    a.focus()
    emitApp('second-instance', {}, ['cosint.exe'], 'C:\\', null)
    const b = allWindows()[1]
    expect(b).not.toBe(a)
    expect(b.options.x).toBe(a.bounds.x + 32)
    expect(b.options.y).toBe(a.bounds.y + 32)
    // Pas d'affichage avant le premier rendu (pas de flash blanc)…
    expect(b.shown).toBe(0)
    b.emit('ready-to-show')
    // …puis la fenêtre prend le focus.
    expect(b.visible).toBe(true)
    expect(b.focused).toBeGreaterThan(0)
    expect(electron.focused).toBe(b)
  })

  it('fenêtre de référence agrandie : placement laissé au système', () => {
    const a = open()
    a.maximized = true
    a.focus()
    const b = windows.openNewWindow() as unknown as FakeWin
    expect(b.options.x).toBeUndefined()
    expect(b.options.y).toBeUndefined()
  })

  it('le canal window:new ouvre une fenêtre ; plus rien pendant la fermeture', async () => {
    const a = open()
    expect(await invoke('window:new', a)).toBe(true)
    expect(allWindows()).toHaveLength(2)
    emitApp('before-quit')
    expect(await invoke('window:new', a)).toBe(false)
    emitApp('second-instance', {}, [], '', null)
    expect(allWindows()).toHaveLength(2)
  })

  it('COSINT relancé pendant sa fermeture : un seul redémarrage demandé, aucune fenêtre', () => {
    open()
    emitApp('second-instance', {}, [], '', null)
    expect(electron.relaunches).toBe(0)
    emitApp('before-quit')
    emitApp('second-instance', {}, [], '', null)
    emitApp('second-instance', {}, [], '', null)
    expect(electron.relaunches).toBe(1)
    expect(allWindows()).toHaveLength(2)
  })

  it('mise à jour prête à s’installer : jamais de redémarrage par-dessus l’installeur', () => {
    open()
    windows.blockRelaunchOnQuit()
    emitApp('before-quit')
    emitApp('second-instance', {}, [], '', null)
    expect(electron.relaunches).toBe(0)
  })

  it('renderer planté : les abonnés reçoivent l’identifiant de la fenêtre (pas à la fermeture)', () => {
    const gone: number[] = []
    windows.onWindowRendererGone((owner) => {
      throw new Error(`écouteur défaillant ${owner}`)
    })
    windows.onWindowRendererGone((owner) => gone.push(owner))
    const a = open()
    const b = open(a)
    b.webContents.emit('render-process-gone')
    expect(gone).toEqual([b.webContents.id])
    a.close()
    expect(gone).toEqual([b.webContents.id])
  })
})

describe('fenêtres — acheminement', () => {
  it('une action de menu vise la fenêtre du clic, sinon celle qui a le focus, sinon la dernière active', () => {
    const a = open()
    const b = open(a)
    a.focus()
    expect(windows.actionTargetWindow(b as never)).toBe(b)
    expect(windows.actionTargetWindow()).toBe(a)
    b.focus()
    // Focus hors de toute fenêtre de l'application (outils de développement détachés).
    electron.focused = null
    expect(windows.actionTargetWindow()).toBe(b)
    b.close()
    expect(windows.actionTargetWindow()).toBe(a)
    a.close()
    expect(windows.actionTargetWindow()).toBeNull()
  })

  it('un état commun est signalé aux AUTRES fenêtres seulement', () => {
    const a = open()
    const b = open(a)
    const c = open(a)
    windows.notifySharedChanged('addons', a.webContents)
    expect(a.webContents.sent).toEqual([])
    expect(b.webContents.sent).toEqual([['shared:changed', 'addons']])
    expect(c.webContents.sent).toEqual([['shared:changed', 'addons']])
    c.close()
    expect(windows.broadcastToWindows('modules:event', { runId: 'setup' })).toBe(2)
    expect(c.webContents.sent).toHaveLength(1)
  })

  it('les écouteurs de fermeture reçoivent l’identifiant de la fenêtre fermée', () => {
    const closed: number[] = []
    windows.onWindowClosed((owner) => closed.push(owner))
    const a = open()
    const b = open(a)
    b.close()
    expect(closed).toEqual([b.webContents.id])
    expect(windows.windowCount()).toBe(1)
    void a
  })

  it('un expéditeur sans identité (tests, fenêtre détruite) vaut -1', () => {
    expect(windows.ownerIdOf(null)).toBe(-1)
    expect(windows.ownerIdOf({})).toBe(-1)
    expect(windows.ownerIdOf({ id: 7 })).toBe(7)
  })
})

describe('fenêtres — rechargement après un plantage du renderer (v2.0, L4)', () => {
  it('un plantage recharge la fenêtre', () => {
    const a = open()
    a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    expect(a.webContents.reloads).toBe(1)
  })

  it('un second plantage aussitôt : toujours un seul rechargement ; après 60 s, deux', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-11-29T22:00:00.000Z'))
      const a = open()
      a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(a.webContents.reloads).toBe(1)
      vi.setSystemTime(new Date('2026-11-29T22:00:59.999Z'))
      a.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
      expect(a.webContents.reloads).toBe(1)
      vi.setSystemTime(new Date('2026-11-29T22:01:00.000Z'))
      a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(a.webContents.reloads).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('le délai d’une minute est propre à chaque fenêtre', () => {
    const a = open()
    const b = open(a)
    a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    b.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
    expect(a.webContents.reloads).toBe(1)
    expect(b.webContents.reloads).toBe(1)
  })

  it('sortie normale (clean-exit) : aucun rechargement', () => {
    const a = open()
    a.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    expect(a.webContents.reloads).toBe(0)
  })

  it('test de démarrage (COSINT_SMOKE=1) : aucun rechargement, le plantage reste visible', () => {
    const before = process.env['COSINT_SMOKE']
    process.env['COSINT_SMOKE'] = '1'
    try {
      const a = open()
      a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(a.webContents.reloads).toBe(0)
    } finally {
      if (before === undefined) delete process.env['COSINT_SMOKE']
      else process.env['COSINT_SMOKE'] = before
    }
  })

  it('application en train de quitter : aucun rechargement', () => {
    const a = open()
    emitApp('before-quit')
    a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    expect(a.webContents.reloads).toBe(0)
  })

  it('fenêtre fermée : aucun rechargement', () => {
    const a = open()
    a.close()
    a.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    expect(a.webContents.reloads).toBe(0)
  })

  it('les abonnés reçoivent l’identifiant de la fenêtre et la raison, avant le rechargement', () => {
    const seen: Array<[number, string | undefined, number]> = []
    const a = open()
    windows.onWindowRendererGone((owner, reason) => seen.push([owner, reason, a.webContents.reloads]))
    a.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
    expect(seen).toEqual([[a.webContents.id, 'oom', 0]])
    expect(a.webContents.reloads).toBe(1)
  })

  it('sans détails (raison absente) : vaut un plantage ; un rechargement qui lève ne casse rien', async () => {
    const seen: Array<string | undefined> = []
    windows.onWindowRendererGone((_owner, reason) => seen.push(reason))
    const a = open()
    const b = open(a)
    a.webContents.emit('render-process-gone')
    expect(seen).toEqual([undefined])
    expect(a.webContents.reloads).toBe(1)
    // reload() qui lève : les tableaux sont rendus quand même, aucune exception.
    await invoke('boards:claim', b, { boardId: 'local-1', lang: 'fr' })
    ;(b.webContents as unknown as { reload: () => void }).reload = () => {
      throw new Error('reload impossible')
    }
    expect(() => b.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })).not.toThrow()
    expect(await invoke('boards:claim', a, { boardId: 'local-1', lang: 'fr' })).toBe(true)
  })
})

describe('tableaux — un tableau, une fenêtre', () => {
  it('la seconde fenêtre est refusée, prévenue par un dialogue natif, et peut aller à l’autre', async () => {
    const a = open()
    const b = open(a)
    expect(await invoke('boards:claim', a, { boardId: 'local-1', intent: 'open', lang: 'fr' })).toBe(true)
    expect(electron.dialogs).toHaveLength(0)

    // Annuler : rien ne bouge.
    electron.dialogResponse = 1
    expect(await invoke('boards:claim', b, { boardId: 'local-1', intent: 'open', lang: 'en' })).toBe(false)
    expect(electron.dialogs).toHaveLength(1)
    expect(electron.dialogs[0].parent).toBe(b)
    expect(electron.dialogs[0].options.message).toBe('This board is already open in another COSINT window.')
    expect(electron.dialogs[0].options.buttons).toEqual(['Show that window', 'Cancel'])
    expect(a.focused).toBe(0)

    // « Afficher cette fenêtre » : la fenêtre qui tient le tableau est restaurée et activée.
    a.minimized = true
    electron.dialogResponse = 0
    expect(await invoke('boards:claim', b, { boardId: 'local-1', intent: 'open', lang: 'fr' })).toBe(false)
    expect(electron.dialogs[1].options.buttons[0]).toBe('Afficher cette fenêtre')
    expect(a.restored).toBe(1)
    expect(a.focused).toBe(1)
    expect(electron.focused).toBe(a)
  })

  it('deux tableaux différents s’ouvrent côte à côte', async () => {
    const a = open()
    const b = open(a)
    expect(await invoke('boards:claim', a, { boardId: 'local-1', lang: 'fr' })).toBe(true)
    expect(await invoke('boards:claim', b, { boardId: 'local-2', lang: 'fr' })).toBe(true)
    expect(electron.dialogs).toHaveLength(0)
  })

  it('le tableau rendu (retour à l’accueil) s’ouvre dans l’autre fenêtre', async () => {
    const a = open()
    const b = open(a)
    await invoke('boards:claim', a, { boardId: 'local-1', lang: 'fr' })
    // Seule la fenêtre qui le tient peut le rendre.
    expect(await invoke('boards:release', b, 'local-1')).toBe(false)
    expect(await invoke('boards:release', a, 'local-1')).toBe(true)
    expect(await invoke('boards:claim', b, { boardId: 'local-1', lang: 'fr' })).toBe(true)
  })

  it('fermeture, rechargement ou plantage de la fenêtre : ses tableaux sont rendus', async () => {
    const a = open()
    const b = open(a)
    await invoke('boards:claim', a, { boardId: 'local-1', lang: 'fr' })
    a.webContents.emit('did-navigate')
    expect(await invoke('boards:claim', b, { boardId: 'local-1', lang: 'fr' })).toBe(true)

    await invoke('boards:claim', a, { boardId: 'local-2', lang: 'fr' })
    a.webContents.emit('render-process-gone')
    expect(await invoke('boards:claim', b, { boardId: 'local-2', lang: 'fr' })).toBe(true)

    const c = open(a)
    await invoke('boards:claim', c, { boardId: 'local-3', lang: 'fr' })
    c.close()
    expect(await invoke('boards:claim', b, { boardId: 'local-3', lang: 'fr' })).toBe(true)
    expect(electron.dialogs).toHaveLength(0)
  })

  it('suppression : refusée si le tableau est ouvert ailleurs, sans rien réserver sinon', async () => {
    const a = open()
    const b = open(a)
    await invoke('boards:claim', a, { boardId: 'local-1', lang: 'fr' })
    expect(await invoke('boards:claim', b, { boardId: 'local-1', intent: 'delete', lang: 'pl' })).toBe(false)
    expect(electron.dialogs[0].options.message).toBe('Ta tablica jest otwarta w innym oknie COSINT.')
    // Tableau libre : suppression permise, et il reste ouvrable (aucune réservation posée).
    expect(await invoke('boards:claim', b, { boardId: 'local-9', intent: 'delete', lang: 'fr' })).toBe(true)
    expect(await invoke('boards:claim', a, { boardId: 'local-9', lang: 'fr' })).toBe(true)
  })

  it('entrées invalides et excès de réservations : refus sans dialogue ni exception', async () => {
    const a = open()
    expect(await invoke('boards:claim', a, null)).toBe(false)
    expect(await invoke('boards:claim', a, { boardId: '' })).toBe(false)
    expect(await invoke('boards:claim', a, { boardId: 42 })).toBe(false)
    expect(await invoke('boards:release', a, { boardId: 'x' })).toBe(false)
    for (let i = 0; i < 8; i++) expect(await invoke('boards:claim', a, { boardId: `b${i}` })).toBe(true)
    expect(await invoke('boards:claim', a, { boardId: 'b8' })).toBe(false)
    // Un tableau déjà tenu reste confirmé.
    expect(await invoke('boards:claim', a, { boardId: 'b0' })).toBe(true)
    expect(electron.dialogs).toHaveLength(0)
  })
})

describe('renderer — openWithClaim sur ce processus principal simulé', () => {
  type Bridge = Pick<Window['cosint'], 'claimBoard' | 'checkBoardFree' | 'releaseBoard'>

  /** Pont preload d'une fenêtre : mêmes canaux que src/preload/index.ts. */
  function bridgeOf(win: FakeWin): Bridge {
    return {
      claimBoard: (boardId, lang) =>
        invoke('boards:claim', win, { boardId, intent: 'open', lang }) as Promise<boolean>,
      checkBoardFree: (boardId, lang) =>
        invoke('boards:claim', win, { boardId, intent: 'delete', lang }) as Promise<boolean>,
      releaseBoard: (boardId) => invoke('boards:release', win, boardId) as Promise<boolean>
    }
  }

  async function asWindow<T>(win: FakeWin, body: (lib: typeof import('@/lib/boardClaim')) => Promise<T>): Promise<T> {
    vi.stubGlobal('window', { cosint: bridgeOf(win) })
    try {
      return await body(await import('@/lib/boardClaim'))
    } finally {
      vi.unstubAllGlobals()
    }
  }

  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  it('même tableau dans deux fenêtres : la seconde n’ouvre rien', async () => {
    const a = open()
    const b = open(a)
    const openA = vi.fn(async () => 'handle-A')
    const openB = vi.fn(async () => 'handle-B')
    expect(await asWindow(a, (lib) => lib.openWithClaim('local-1', null, 'fr', openA))).toBe('handle-A')
    expect(await asWindow(b, (lib) => lib.openWithClaim('local-1', null, 'fr', openB))).toBeNull()
    expect(openB).not.toHaveBeenCalled()
    expect(electron.dialogs).toHaveLength(1)
  })

  it('changer de tableau rend l’ancien ; revenir à l’accueil rend le courant', async () => {
    const a = open()
    const b = open(a)
    await asWindow(a, (lib) => lib.openWithClaim('local-1', null, 'fr', async () => 'h1'))
    // A passe à un autre tableau (import, création) : local-1 est rendu.
    await asWindow(a, (lib) => lib.openWithClaim('local-2', 'local-1', 'fr', async () => 'h2'))
    await tick()
    expect(await asWindow(b, (lib) => lib.openWithClaim('local-1', null, 'fr', async () => 'hb'))).toBe('hb')
    // A revient à l'accueil.
    await asWindow(a, async (lib) => lib.releaseBoard('local-2'))
    await tick()
    expect(await asWindow(b, (lib) => lib.openWithClaim('local-2', 'local-1', 'fr', async () => 'hb2'))).toBe('hb2')
    expect(electron.dialogs).toHaveLength(0)
  })

  it('ouverture qui échoue : la réservation est rendue, l’ancien tableau reste tenu', async () => {
    const a = open()
    const b = open(a)
    await asWindow(a, (lib) => lib.openWithClaim('local-1', null, 'fr', async () => 'h1'))
    await expect(
      asWindow(a, (lib) =>
        lib.openWithClaim('local-2', 'local-1', 'fr', async () => {
          throw new Error('IndexedDB')
        })
      )
    ).rejects.toThrow('IndexedDB')
    await tick()
    expect(await asWindow(b, (lib) => lib.claimBoard('local-2', 'fr'))).toBe(true)
    expect(await asWindow(b, (lib) => lib.claimBoard('local-1', 'fr'))).toBe(false)
  })

  it('reconfigurer le partage du MÊME tableau ne demande ni ne rend rien', async () => {
    const a = open()
    const b = open(a)
    await asWindow(a, (lib) => lib.openWithClaim('local-1', null, 'fr', async () => 'h1'))
    await asWindow(a, (lib) => lib.openWithClaim('local-1', 'local-1', 'fr', async () => 'h1-bis'))
    await tick()
    expect(await asWindow(b, (lib) => lib.claimBoard('local-1', 'fr'))).toBe(false)
  })

  it('suppression depuis l’accueil : refusée tant qu’une autre fenêtre a le tableau', async () => {
    const a = open()
    const b = open(a)
    await asWindow(a, (lib) => lib.openWithClaim('local-1', null, 'fr', async () => 'h1'))
    expect(await asWindow(b, (lib) => lib.isBoardFreeToDelete('local-1', 'fr'))).toBe(false)
    a.close()
    expect(await asWindow(b, (lib) => lib.isBoardFreeToDelete('local-1', 'fr'))).toBe(true)
  })

  it('sans pont (aperçu web, tests) : une seule fenêtre, rien n’est bloqué', async () => {
    const lib = await import('@/lib/boardClaim')
    expect(await lib.claimBoard('local-1', 'fr')).toBe(true)
    expect(await lib.isBoardFreeToDelete('local-1', 'fr')).toBe(true)
    expect(() => lib.releaseBoard('local-1')).not.toThrow()
    expect(await lib.openWithClaim('local-1', null, 'fr', async () => 'h')).toBe('h')
  })

  it('pont en panne : l’ouverture reste possible, la suppression est refusée', async () => {
    vi.stubGlobal('window', {
      cosint: {
        claimBoard: async () => {
          throw new Error('ipc')
        },
        checkBoardFree: async () => {
          throw new Error('ipc')
        },
        releaseBoard: async () => {
          throw new Error('ipc')
        }
      }
    })
    try {
      const lib = await import('@/lib/boardClaim')
      expect(await lib.claimBoard('local-1', 'fr')).toBe(true)
      expect(await lib.isBoardFreeToDelete('local-1', 'fr')).toBe(false)
      expect(() => lib.releaseBoard('local-1')).not.toThrow()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('« Rejoindre » avec le code d’un tableau déjà connu de ce poste', () => {
  it('rend le tableau connu sous un AUTRE identifiant que celui dérivé du code', async () => {
    const { knownBoardForCode } = await import('@/lib/boardClaim')
    const entries = [
      { boardId: 'local-1', shareCode: 'CODE-A', lastOpenedAt: 10 },
      { boardId: 'cosint-derived-b', shareCode: 'CODE-B', lastOpenedAt: 20 },
      { boardId: 'local-2', shareCode: null, lastOpenedAt: 30 },
      { boardId: 'cosint-old', shareCode: 'CODE-C', lastOpenedAt: 5 },
      { boardId: 'local-3', shareCode: 'CODE-C', lastOpenedAt: 40 }
    ]
    // Tableau créé ici puis partagé : son identifiant local n'est pas celui du code.
    expect(knownBoardForCode(entries, 'CODE-A', 'cosint-derived-a')?.boardId).toBe('local-1')
    // Tableau rejoint par ce code (identifiant = dérivé) : parcours normal.
    expect(knownBoardForCode(entries, 'CODE-B', 'cosint-derived-b')).toBeNull()
    // Code inconnu : parcours normal.
    expect(knownBoardForCode(entries, 'CODE-Z', 'cosint-derived-z')).toBeNull()
    // Plusieurs candidats : le plus récemment ouvert.
    expect(knownBoardForCode(entries, 'CODE-C', 'cosint-derived-c')?.boardId).toBe('local-3')
  })
})
