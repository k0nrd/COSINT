/**
 * v2.0 (T-0009, constats I5 et C3) — menu de l'application avec un Electron simulé
 * (src/main/menu.ts ; src/main/windows remplacé par des témoins).
 *
 *  1. langue de départ déduite de celle du système ;
 *  2-4. canal `app:set-locale` : reconstruit seulement si la langue change, refuse toute valeur
 *       autre que 'fr', 'en', 'pl' ;
 *  5. « Ranger » garde le droit de la fenêtre visée après une reconstruction ;
 *  6. aucun canal enregistré deux fois ;
 *  7. revérification du droit au clic sur un mode de « Ranger » ;
 *  8. menu Aide ouvert depuis le processus principal, « À propos » dans la langue courante ;
 *     « Nouveautés 2.0 » (T-0017) relayée à la seule fenêtre visée (test à part) ;
 *  9. « Outils de développement » retiré du menu construit quand l'application est empaquetée
 *     (`app.isPackaged`), présent sinon ; « Quitter » s'appelle « Exit » en anglais.
 *
 * Le module garde un état (langue, droits, gardes) : vi.resetModules() entre les cas.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HELP_LINKS, MENU_TEXT, aboutText, menuTemplate, type MenuNode } from '../src/main/menuText'

/** Ce que menu.ts passe à Menu.buildFromTemplate (sous-ensemble utile). */
interface FakeItem {
  id?: string
  label?: string
  role?: string
  type?: string
  accelerator?: string
  visible?: boolean
  submenu?: FakeItem[]
  click?: (item: unknown, win: unknown, event: unknown) => void
}

interface FakeContents {
  id: number
  sent: Array<[string, unknown]>
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
  once(event: string, listener: () => void): void
  on(event: string, listener: () => void): void
}

interface FakeWindow {
  webContents: FakeContents
}

interface FakeMenu {
  template: FakeItem[]
  getMenuItemById(id: string): FakeItem | null
}

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown

const h = vi.hoisted(() => ({
  locale: 'fr-FR',
  /** Valeur de `app.isPackaged` (lue à chaque construction du menu). */
  packaged: false,
  handlers: new Map<string, Handler>(),
  /** Chaque appel à ipcMain.handle, dans l'ordre. */
  registered: [] as string[],
  /** Chaque appel à app.on, dans l'ordre. */
  appListeners: [] as string[],
  setCount: 0,
  current: null as FakeMenu | null,
  /** Ce que rend actionTargetWindow (simulé). */
  target: null as FakeWindow | null,
  newWindows: 0,
  opened: [] as string[],
  openFails: false,
  boxes: [] as Array<{ parent: unknown; options: unknown }>
}))

vi.mock('electron', () => {
  const find = (items: FakeItem[], id: string): FakeItem | null => {
    for (const item of items) {
      if (item.id === id) return item
      const inner = find(item.submenu ?? [], id)
      if (inner) return inner
    }
    return null
  }
  return {
    app: {
      getLocale: () => h.locale,
      getVersion: () => '9.9.9',
      // Lu à chaque construction du menu : un test peut le passer à true.
      get isPackaged() {
        return h.packaged
      },
      on: (event: string) => {
        h.appListeners.push(event)
      }
    },
    dialog: {
      showMessageBox: async (...args: unknown[]) => {
        if (args.length > 1) h.boxes.push({ parent: args[0], options: args[1] })
        else h.boxes.push({ parent: null, options: args[0] })
        return { response: 0, checkboxChecked: false }
      }
    },
    ipcMain: {
      handle: (channel: string, fn: Handler) => {
        h.registered.push(channel)
        // Comme Electron : un second gestionnaire pour le même canal lève.
        if (h.handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`)
        h.handlers.set(channel, fn)
      }
    },
    Menu: {
      buildFromTemplate: (template: FakeItem[]): FakeMenu => ({
        template,
        getMenuItemById: (id: string) => find(template, id)
      }),
      setApplicationMenu: (menu: FakeMenu) => {
        h.setCount++
        h.current = menu
      },
      getApplicationMenu: () => h.current
    },
    shell: {
      openExternal: async (url: string) => {
        h.opened.push(url)
        if (h.openFails) throw new Error('aucun navigateur')
      }
    }
  }
})

vi.mock('../src/main/windows', () => ({
  actionTargetWindow: () => h.target,
  openNewWindow: () => {
    h.newWindows++
    return null
  }
}))

function contents(id: number): FakeContents {
  const c: FakeContents = {
    id,
    sent: [],
    isDestroyed: () => false,
    send: (channel, payload) => {
      c.sent.push([channel, payload])
    },
    once: () => undefined,
    on: () => undefined
  }
  return c
}

function fakeWindow(id: number): FakeWindow {
  return { webContents: contents(id) }
}

async function load(): Promise<{
  menu: typeof import('../src/main/menu')
  locale: typeof import('../src/main/locale')
}> {
  const menu = await import('../src/main/menu')
  const locale = await import('../src/main/locale')
  return { menu, locale }
}

function call(channel: string, payload: unknown, sender: unknown = contents(99)): unknown {
  const handler = h.handlers.get(channel)
  if (!handler) throw new Error(`aucun gestionnaire pour ${channel}`)
  return handler({ sender }, payload)
}

function walkItems(items: readonly FakeItem[]): FakeItem[] {
  return items.flatMap((item) => [item, ...walkItems(item.submenu ?? [])])
}

function walkNodes(nodes: readonly MenuNode[]): MenuNode[] {
  return nodes.flatMap((node) => [node, ...walkNodes(node.submenu ?? [])])
}

function items(): FakeItem[] {
  return walkItems(h.current?.template ?? [])
}

function topLabels(): string[] {
  return (h.current?.template ?? []).map((item) => item.label ?? '')
}

/** L'entrée du menu courant qui porte ce libellé (une seule). */
function entry(label: string): FakeItem {
  const found = items().filter((item) => item.label === label)
  expect(found, `entrée « ${label} »`).toHaveLength(1)
  return found[0]
}

function click(label: string, win: unknown = h.target): void {
  const item = entry(label)
  expect(typeof item.click, `clic de « ${label} »`).toBe('function')
  item.click?.({}, win, {})
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.resetModules()
  h.locale = 'fr-FR'
  h.packaged = false
  h.handlers.clear()
  h.registered.length = 0
  h.appListeners.length = 0
  h.setCount = 0
  h.current = null
  h.target = null
  h.newWindows = 0
  h.opened.length = 0
  h.openFails = false
  h.boxes.length = 0
})

describe('menu de l’application — langue', () => {
  it('1. système en-US : le premier menu est en anglais, fidèle à menuTemplate', async () => {
    h.locale = 'en-US'
    const { menu, locale } = await load()
    menu.buildMenu()
    expect(locale.mainLocale()).toBe('en')
    expect(h.setCount).toBe(1)
    expect(topLabels()).toEqual(['File', 'Edit', 'View', 'Tools', 'Help'])
    // Application non empaquetée : outils de développement compris.
    const expected = walkNodes(menuTemplate('en', { devTools: true }))
    const built = items()
    expect(built.map((item) => item.label)).toEqual(expected.map((node) => node.label))
    expect(built.map((item) => item.role)).toEqual(expected.map((node) => node.role))
    expect(built.map((item) => item.accelerator)).toEqual(expected.map((node) => node.accelerator))
    expect(built.map((item) => item.id)).toEqual(expected.map((node) => node.id))
    // Une entrée a un clic si et seulement si elle a une commande ; `command` ne passe pas à Electron.
    expect(built.map((item) => typeof item.click === 'function')).toEqual(
      expected.map((node) => node.command !== undefined)
    )
    expect(built.some((item) => 'command' in item)).toBe(false)
  })

  it('1. système de-DE (langue non traduite) : le premier menu est en français', async () => {
    h.locale = 'de-DE'
    const { menu, locale } = await load()
    menu.buildMenu()
    expect(locale.mainLocale()).toBe('fr')
    expect(topLabels()).toEqual(['Fichier', 'Édition', 'Affichage', 'Outils', 'Aide'])
  })

  it('2. app:set-locale « pl » : rend true, le menu est reconstruit en polonais', async () => {
    const { menu, locale } = await load()
    menu.buildMenu()
    expect(h.setCount).toBe(1)
    expect(call('app:set-locale', 'pl')).toBe(true)
    expect(locale.mainLocale()).toBe('pl')
    expect(h.setCount).toBe(2)
    expect(topLabels()).toEqual([
      MENU_TEXT.pl.file,
      MENU_TEXT.pl.edit,
      MENU_TEXT.pl.view,
      MENU_TEXT.pl.tools,
      MENU_TEXT.pl.help
    ])
    expect(topLabels()).toEqual(['Plik', 'Edycja', 'Widok', 'Narzędzia', 'Pomoc'])
    expect(items().map((item) => item.label)).toEqual(
      walkNodes(menuTemplate('pl', { devTools: true })).map((node) => node.label)
    )
  })

  it('3. même langue une deuxième fois : rend true, aucune reconstruction', async () => {
    const { menu } = await load()
    menu.buildMenu()
    // Le système est en français, la fenêtre envoie « fr » à son montage : rien à refaire.
    expect(call('app:set-locale', 'fr')).toBe(true)
    expect(h.setCount).toBe(1)
    expect(call('app:set-locale', 'pl')).toBe(true)
    expect(h.setCount).toBe(2)
    // Toutes les fenêtres envoient la même langue : une seule reconstruction.
    expect(call('app:set-locale', 'pl', contents(1))).toBe(true)
    expect(call('app:set-locale', 'pl', contents(2))).toBe(true)
    expect(h.setCount).toBe(2)
  })

  it('4. valeurs invalides : rend false, aucune reconstruction, la langue ne change pas', async () => {
    const { menu, locale } = await load()
    menu.buildMenu()
    for (const value of ['de', 'FR', 'en-US', ' en', '', 42, null, undefined, {}, ['en'], true]) {
      expect(call('app:set-locale', value), JSON.stringify(value) ?? String(value)).toBe(false)
    }
    expect(h.setCount).toBe(1)
    expect(locale.mainLocale()).toBe('fr')
    expect(topLabels()[0]).toBe('Fichier')
    // Après un vrai changement, une valeur abîmée ne ramène pas au français.
    expect(call('app:set-locale', 'en')).toBe(true)
    expect(call('app:set-locale', 'xx')).toBe(false)
    expect(locale.mainLocale()).toBe('en')
    expect(h.setCount).toBe(2)
    expect(topLabels()[0]).toBe('File')
  })
})

describe('menu de l’application — « Ranger » et canaux', () => {
  it('5. une fenêtre qui a le droit de ranger le garde après un changement de langue', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(7)
    h.target = win
    expect(h.current?.getMenuItemById('view-arrange')?.visible).toBe(false)
    expect(call('menu:arrange-allowed', true, win.webContents)).toBe(true)
    expect(h.current?.getMenuItemById('view-arrange')?.visible).toBe(true)

    expect(call('app:set-locale', 'en')).toBe(true)
    expect(h.setCount).toBe(2)
    expect(h.current?.getMenuItemById('view-arrange')).toMatchObject({ label: 'Arrange', visible: true })
    expect(h.current?.getMenuItemById('view-arrange-sep')?.visible).toBe(true)

    // Fenêtre visée sans droit (accueil, visiteur) : masqué dans le menu reconstruit.
    h.target = fakeWindow(8)
    expect(call('app:set-locale', 'pl')).toBe(true)
    expect(h.current?.getMenuItemById('view-arrange')).toMatchObject({ label: 'Uporządkuj', visible: false })
    expect(h.current?.getMenuItemById('view-arrange-sep')?.visible).toBe(false)
  })

  it('6. trois changements de langue (et un second buildMenu) : chaque canal enregistré une fois', async () => {
    const { menu, locale } = await load()
    menu.buildMenu()
    for (const lang of ['en', 'pl', 'fr']) expect(call('app:set-locale', lang)).toBe(true)
    expect(h.setCount).toBe(4)
    expect(call('app:set-locale', 'pl')).toBe(true)
    // Un second appel ne réenregistre rien et ne ramène pas la langue à celle du système.
    menu.buildMenu()
    expect(locale.mainLocale()).toBe('pl')
    expect(topLabels()[0]).toBe('Plik')
    expect(h.registered.filter((channel) => channel === 'app:set-locale')).toHaveLength(1)
    expect(h.registered.filter((channel) => channel === 'menu:arrange-allowed')).toHaveLength(1)
    expect(h.registered.sort()).toEqual(['app:set-locale', 'menu:arrange-allowed'])
    expect(h.appListeners).toEqual(['browser-window-focus'])
  })

  it('7. clic sur un mode de « Ranger » : rien sans le droit, l’action avec le droit', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(7)
    h.target = win
    // Aucun droit déclaré : rien n'est envoyé.
    click(MENU_TEXT.fr.arrangeModes.links, win)
    expect(win.webContents.sent).toEqual([])
    // Droit déclaré : l'action part vers la fenêtre visée.
    expect(call('menu:arrange-allowed', true, win.webContents)).toBe(true)
    click(MENU_TEXT.fr.arrangeModes.links, win)
    expect(win.webContents.sent).toEqual([['menu:action', 'auto-arrange:links']])
    // Droit retiré pendant que le menu restait ouvert : revérifié au clic.
    expect(call('menu:arrange-allowed', false, win.webContents)).toBe(true)
    click(MENU_TEXT.fr.arrangeModes.grid, win)
    expect(win.webContents.sent).toHaveLength(1)
    // Chaque mode, dans une autre langue, envoie sa propre action.
    expect(call('menu:arrange-allowed', true, win.webContents)).toBe(true)
    expect(call('app:set-locale', 'en')).toBe(true)
    win.webContents.sent.length = 0
    // T-0019 : les 7 modes, « Par date de l'événement » et « Désencombrer » compris (le trait
    // avant ce dernier n'a pas de clic).
    for (const mode of ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'] as const) {
      click(MENU_TEXT.en.arrangeModes[mode], win)
    }
    expect(win.webContents.sent.map(([, action]) => action)).toEqual([
      'auto-arrange:smart',
      'auto-arrange:links',
      'auto-arrange:type',
      'auto-arrange:added',
      'auto-arrange:event',
      'auto-arrange:grid',
      'auto-arrange:declutter'
    ])
  })

  it('les autres commandes : actions relayées, nouvelle fenêtre', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(3)
    h.target = win
    click(MENU_TEXT.fr.exportTrace)
    click(MENU_TEXT.fr.exportPng)
    click(MENU_TEXT.fr.importTrace)
    click(MENU_TEXT.fr.importCsv)
    click(MENU_TEXT.fr.exportCsv)
    click(MENU_TEXT.fr.settings)
    click(MENU_TEXT.fr.market)
    expect(win.webContents.sent).toEqual([
      ['menu:action', 'export-trace'],
      ['menu:action', 'export-png'],
      ['menu:action', 'import-trace'],
      ['menu:action', 'import-csv'],
      ['menu:action', 'export-csv'],
      ['menu:action', 'open-settings'],
      ['menu:action', 'open-market']
    ])
    click(MENU_TEXT.fr.newWindow)
    expect(h.newWindows).toBe(1)
    expect(win.webContents.sent).toHaveLength(7)
    // Aucune fenêtre visée : rien n'est envoyé, rien ne lève.
    h.target = null
    expect(() => click(MENU_TEXT.fr.exportTrace, null)).not.toThrow()
  })
})

describe('menu de l’application — Aide › « Nouveautés 2.0 » (T-0017)', () => {
  it('le clic relaie open-whats-new à la seule fenêtre visée ; rien sans fenêtre ; le libellé suit la langue', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(4)
    const other = fakeWindow(6)
    h.target = win
    click(MENU_TEXT.fr.whatsNew)
    expect(win.webContents.sent).toEqual([['menu:action', 'open-whats-new']])
    expect(other.webContents.sent).toEqual([])
    // Rien n'est ouvert par le processus principal : ni navigateur, ni dialogue.
    expect(h.opened).toEqual([])
    expect(h.boxes).toEqual([])
    // Aucune fenêtre visée : rien n'est envoyé, rien ne lève.
    h.target = null
    expect(() => click(MENU_TEXT.fr.whatsNew, null)).not.toThrow()
    expect(win.webContents.sent).toHaveLength(1)
    // Changement de langue : l'entrée prend le libellé de la langue, et relaie la même action.
    h.target = win
    for (const lang of ['en', 'pl'] as const) {
      expect(call('app:set-locale', lang)).toBe(true)
      expect(items().filter((item) => item.label === MENU_TEXT.fr.whatsNew)).toEqual([])
      click(MENU_TEXT[lang].whatsNew)
    }
    expect(win.webContents.sent).toEqual([
      ['menu:action', 'open-whats-new'],
      ['menu:action', 'open-whats-new'],
      ['menu:action', 'open-whats-new']
    ])
    // Aucun canal de plus pour le menu (le canal des licences est enregistré ailleurs, licenses.ts).
    expect(h.registered.sort()).toEqual(['app:set-locale', 'menu:arrange-allowed'])
  })
})

describe('menu de l’application — Aide et « À propos »', () => {
  it('8. « Guide des modules » ouvre l’adresse de HELP_LINKS ; rien n’est envoyé au renderer', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(5)
    h.target = win
    click(MENU_TEXT.fr.helpModules)
    expect(h.opened).toEqual([HELP_LINKS.modules])
    click(MENU_TEXT.fr.helpMarket)
    click(MENU_TEXT.fr.helpAddons)
    click(MENU_TEXT.fr.helpReport)
    expect(h.opened).toEqual([HELP_LINKS.modules, HELP_LINKS.market, HELP_LINKS.addons, HELP_LINKS.report])
    expect(win.webContents.sent).toEqual([])
    // Un échec d'ouverture est avalé : ni exception, ni promesse rejetée non traitée.
    h.openFails = true
    expect(() => click(MENU_TEXT.fr.helpModules)).not.toThrow()
    await tick()
    expect(h.opened).toHaveLength(5)
  })

  it('8. « À propos » : le dialogue est dans la langue courante, sur la fenêtre visée', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const win = fakeWindow(5)
    h.target = win
    click(MENU_TEXT.fr.about)
    expect(h.boxes).toHaveLength(1)
    expect(h.boxes[0].parent).toBe(win)
    expect(h.boxes[0].options).toEqual({ type: 'info', ...aboutText('fr', '9.9.9') })

    expect(call('app:set-locale', 'pl')).toBe(true)
    click(MENU_TEXT.pl.about)
    expect(h.boxes[1].options).toEqual({ type: 'info', ...aboutText('pl', '9.9.9') })
    expect((h.boxes[1].options as { detail: string }).detail).toContain('Wersja 9.9.9')
    expect(win.webContents.sent).toEqual([])

    // Aucune fenêtre visée : dialogue sans parent.
    h.target = null
    click(MENU_TEXT.pl.about, null)
    expect(h.boxes[2]).toEqual({ parent: null, options: { type: 'info', ...aboutText('pl', '9.9.9') } })
  })
})

describe('menu de l’application — outils de développement et « Exit »', () => {
  /** Les entrées « Outils de développement » du menu courant : le rôle OU le libellé de la langue. */
  function devToolsEntries(lang: 'fr' | 'en' | 'pl'): FakeItem[] {
    return items().filter((item) => item.role === 'toggleDevTools' || item.label === MENU_TEXT[lang].devTools)
  }

  /** Dernière entrée du sous-menu « Affichage » (le troisième menu de premier niveau). */
  function lastViewItem(): FakeItem | undefined {
    const submenu = h.current?.template[2]?.submenu ?? []
    return submenu[submenu.length - 1]
  }

  it('9. application non empaquetée : « Outils de développement » présent, dans les trois langues', async () => {
    h.packaged = false
    const { menu } = await load()
    menu.buildMenu()
    for (const lang of ['fr', 'en', 'pl'] as const) {
      expect(call('app:set-locale', lang)).toBe(true)
      const found = devToolsEntries(lang)
      expect(found, lang).toHaveLength(1)
      expect(found[0]).toMatchObject({ role: 'toggleDevTools', label: MENU_TEXT[lang].devTools })
      expect(lastViewItem()?.role, lang).toBe('toggleDevTools')
    }
  })

  it('9. application empaquetée (app.isPackaged vrai) : aucune entrée d’outils de développement', async () => {
    h.packaged = true
    const { menu } = await load()
    menu.buildMenu()
    // Premier menu (langue du système : français), puis chaque reconstruction par changement de langue.
    expect(h.setCount).toBe(1)
    const check = (lang: 'fr' | 'en' | 'pl'): void => {
      expect(devToolsEntries(lang), lang).toEqual([])
      expect(items().some((item) => item.role === 'toggleDevTools'), lang).toBe(false)
      // « Affichage » se termine sur « Plein écran », sans séparateur resté seul derrière.
      expect(lastViewItem()?.role, lang).toBe('togglefullscreen')
    }
    check('fr')
    for (const lang of ['en', 'pl', 'fr'] as const) {
      expect(call('app:set-locale', lang)).toBe(true)
      check(lang)
    }
    expect(h.setCount).toBe(4)
    // Hors outils de développement, le menu est celui de menuTemplate sans `devTools`.
    expect(items().map((item) => item.label)).toEqual(
      walkNodes(menuTemplate('fr', { devTools: false })).map((node) => node.label)
    )
  })

  it('9. le rôle quit s’appelle « Exit » en anglais, « Quitter » en français, « Zakończ » en polonais', async () => {
    const { menu } = await load()
    menu.buildMenu()
    const quit = (): FakeItem | undefined => items().find((item) => item.role === 'quit')
    expect(quit()?.label).toBe('Quitter')
    expect(call('app:set-locale', 'en')).toBe(true)
    expect(quit()?.label).toBe('Exit')
    expect(call('app:set-locale', 'pl')).toBe(true)
    expect(quit()?.label).toBe('Zakończ')
  })
})
