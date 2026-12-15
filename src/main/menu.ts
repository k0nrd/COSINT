/**
 * Menu applicatif, traduit (v2.0, T-0009) : français, anglais ou polonais selon la langue de
 * l'interface. Les textes et la structure du menu sont dans `menuText.ts` (module pur, testé
 * sous Node) ; ce fichier les traduit en modèle Electron et y branche les clics.
 *
 * Langue : celle du système au démarrage (`localeFromSystem`), puis celle que chaque fenêtre
 * envoie par le canal `app:set-locale` (choix des Paramètres). Le menu n'est reconstruit que si
 * la langue change vraiment.
 */
import { app, dialog, ipcMain, Menu, shell } from 'electron'
import type { BaseWindow, BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { arrangeModeFromAction, type ArrangeMenuAction } from '../shared/arrangeModes'
import { normalizeExternalUrl } from '../shared/url'
import { localeFromSystem, mainLocale, setMainLocale } from './locale'
import {
  aboutText,
  helpLink,
  isHelpCommand,
  menuTemplate,
  type HelpCommand,
  type MenuCommand,
  type MenuNode
} from './menuText'
import { actionTargetWindow, openNewWindow } from './windows'

type MenuAction =
  | 'export-trace'
  | 'export-png'
  | 'import-trace'
  | 'open-settings'
  | 'import-csv'
  | 'export-csv'
  | 'open-market'
  // v2.0 (T-0017) : Aide › « Nouveautés 2.0 ».
  | 'open-whats-new'
  | ArrangeMenuAction

/**
 * Relaye une action de menu vers le renderer de LA fenêtre concernée (v2.0, plusieurs
 * fenêtres) : celle où l'élément a été déclenché, sinon celle qui a le focus, sinon la
 * dernière à l'avoir eu — jamais une fenêtre quelconque, jamais toutes.
 */
function sendAction(action: MenuAction, clicked?: BaseWindow): void {
  const win = actionTargetWindow(clicked)
  if (win && !win.webContents.isDestroyed()) win.webContents.send('menu:action', action)
}

// ——— v2.0 : sous-menu « Affichage ▸ Ranger ▸ » (rangement automatique) ———
// Le menu applicatif est COMMUN à toutes les fenêtres (`Menu.setApplicationMenu`) : chaque
// fenêtre déclare par IPC si elle a le droit de ranger (tableau ouvert ET éditeur). Le
// sous-menu suit le droit de la fenêtre visée (`actionTargetWindow`), à chaque déclaration
// et à chaque prise de focus. Une fenêtre qui n'a rien déclaré (accueil, visiteur) : masqué.
// Ses entrées (ids, modes, libellés) sont construites par `menuTemplate` (menuText.ts).

/** Droit déclaré par chaque fenêtre, par `webContents.id`. */
const arrangeAllowed = new Map<number, boolean>()
/** Garde de module : le canal IPC n'est enregistré qu'une fois, même si le menu est reconstruit. */
let arrangeIpcRegistered = false

function arrangeAllowedFor(win: BrowserWindow | null): boolean {
  return win !== null && !win.webContents.isDestroyed() && arrangeAllowed.get(win.webContents.id) === true
}

/** Affiche ou masque le sous-menu (et son séparateur) selon la fenêtre visée. */
function refreshArrangeMenu(focused?: BaseWindow): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return
  const visible = arrangeAllowedFor(actionTargetWindow(focused))
  for (const id of ['view-arrange', 'view-arrange-sep']) {
    const item = menu.getMenuItemById(id)
    if (item && item.visible !== visible) item.visible = visible
  }
}

function registerArrangeIpc(): void {
  if (arrangeIpcRegistered) return
  arrangeIpcRegistered = true
  ipcMain.handle('menu:arrange-allowed', (event, allowed: unknown): boolean => {
    if (typeof allowed !== 'boolean') return false
    const sender = event.sender
    const id = sender.id
    if (!arrangeAllowed.has(id)) {
      // Premier message de ce webContents : l'entrée disparaît avec lui, et repart à
      // « masqué » quand sa page est rechargée (aucun démontage React ne l'aurait dit).
      const forget = (): void => {
        arrangeAllowed.delete(id)
        refreshArrangeMenu()
      }
      sender.once('destroyed', forget)
      sender.on('did-navigate', () => {
        if (arrangeAllowed.get(id) === true) {
          arrangeAllowed.set(id, false)
          refreshArrangeMenu()
        }
      })
    }
    arrangeAllowed.set(id, allowed)
    refreshArrangeMenu()
    return true
  })
  app.on('browser-window-focus', (_event, win) => refreshArrangeMenu(win))
}

// ——— Dialogue « À propos » et menu Aide ———

function showAbout(clicked?: BaseWindow): void {
  const win = actionTargetWindow(clicked)
  const text = aboutText(mainLocale(), app.getVersion())
  const options = {
    type: 'info' as const,
    title: text.title,
    message: text.message,
    detail: text.detail
  }
  if (win) {
    void dialog.showMessageBox(win, options)
  } else {
    void dialog.showMessageBox(options)
  }
}

/**
 * Ouvre une page du menu Aide dans le navigateur du système, depuis le processus principal
 * (aucune action envoyée au renderer). Même règle que le canal `app:open-external` : l'adresse
 * passe par `normalizeExternalUrl` (http/https seulement). Un échec d'ouverture est avalé.
 */
function openHelp(command: HelpCommand): void {
  const url = normalizeExternalUrl(helpLink(command))
  if (url === null) return
  try {
    void shell.openExternal(url).catch(() => undefined)
  } catch {
    // Aucun navigateur, ou refus du système : rien à faire depuis un menu.
  }
}

// ——— Construction du menu ———

type MenuClick = NonNullable<MenuItemConstructorOptions['click']>

/** Le clic d'une entrée, selon sa commande. */
function clickFor(command: MenuCommand): MenuClick {
  if (command === 'new-window') {
    return () => {
      openNewWindow()
    }
  }
  if (command === 'about') return (_item, win) => showAbout(win)
  if (isHelpCommand(command)) return () => openHelp(command)
  const mode = arrangeModeFromAction(command)
  if (mode !== null) {
    const action: ArrangeMenuAction = `auto-arrange:${mode}`
    return (_item, win) => {
      // Le droit est revérifié au clic : le menu a pu rester ouvert pendant un changement.
      if (!arrangeAllowedFor(actionTargetWindow(win))) return
      sendAction(action, win)
    }
  }
  // Les 8 actions relayées au renderer de la fenêtre visée (dont « Nouveautés 2.0 »).
  return (_item, win) => sendAction(command, win)
}

/** Recopie une entrée de `menuTemplate` dans le modèle d'Electron, avec son clic. */
function toElectron(node: MenuNode): MenuItemConstructorOptions {
  const item: MenuItemConstructorOptions = {}
  if (node.id !== undefined) item.id = node.id
  if (node.label !== undefined) item.label = node.label
  if (node.role !== undefined) item.role = node.role
  if (node.type !== undefined) item.type = node.type
  if (node.accelerator !== undefined) item.accelerator = node.accelerator
  if (node.visible !== undefined) item.visible = node.visible
  if (node.submenu !== undefined) item.submenu = node.submenu.map(toElectron)
  if (node.command !== undefined) item.click = clickFor(node.command)
  return item
}

/** (Re)construit le menu dans la langue courante. */
function applyMenu(): void {
  const template = menuTemplate(mainLocale(), { devTools: !app.isPackaged })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template.map(toElectron)))
  // Indispensable : un menu neuf repart avec « Ranger » masqué ; on lui rend tout de suite le
  // droit de la fenêtre visée, sans attendre la prochaine prise de focus.
  refreshArrangeMenu()
}

/** Garde de module : le canal de langue n'est enregistré qu'une fois. */
let localeIpcRegistered = false

function registerLocaleIpc(): void {
  if (localeIpcRegistered) return
  localeIpcRegistered = true
  // Chaque fenêtre envoie la langue de l'interface à son montage puis à chaque changement :
  // seules 'fr', 'en' et 'pl' sont acceptées, et le menu n'est reconstruit que si elle change.
  ipcMain.handle('app:set-locale', (_event, lang: unknown): boolean => {
    const result = setMainLocale(lang)
    if (result === 'changed') applyMenu()
    return result !== 'invalid'
  })
}

/** Vrai après le premier appel de `buildMenu` (langue de départ et canaux déjà en place). */
let menuStarted = false

/**
 * Construit le menu (appelée une fois par index.ts, après `app.whenReady()`). Au premier
 * appel : langue de départ déduite de celle du système, puis enregistrement des canaux.
 */
export function buildMenu(): void {
  if (!menuStarted) {
    menuStarted = true
    setMainLocale(localeFromSystem(app.getLocale()))
    registerArrangeIpc()
    registerLocaleIpc()
  }
  applyMenu()
}
