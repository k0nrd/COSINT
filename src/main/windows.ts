/**
 * v2.0 — fenêtres de l'application (une seule application, N fenêtres).
 *
 * Relancer COSINT n'ouvre plus un second processus : le processus en cours reçoit
 * `second-instance` et ouvre une AUTRE fenêtre (même profil, mêmes données), ce qui
 * permet d'avoir plusieurs tableaux côte à côte. Fichier → « Nouvelle fenêtre » fait de même.
 *
 * Toutes les fenêtres sortent de la MÊME fabrique (`createWindow`) : mêmes
 * webPreferences (isolation du contexte, bac à sable, pas d'intégration Node), même
 * preload. `window.open` reste refusé (security.ts) : aucune fenêtre ne naît du renderer.
 *
 * Ce module tient aussi le registre « tableau → fenêtre » : un même tableau n'est
 * ouvert que dans une fenêtre à la fois (voir BoardClaims, windowsCore.ts). La logique
 * pure est dans windowsCore.ts (tests/windowsCore.test.ts).
 */
import { app, BrowserWindow, dialog, ipcMain, Notification, screen } from 'electron'
import type { BaseWindow, WebContents } from 'electron'
import { join } from 'node:path'
// v2.0 (T-0018, L10) : bilan de fin des recherches (que des entiers) et son texte.
import { LOOKUP_DONE_CHANNEL, sanitizeLookupNotice, type LookupDoneNotice } from '../shared/lookupNotice'
// v2.0 (L4) : décision pure du rechargement après un plantage du renderer.
import { crashReloadDecision } from './crashReload'
import { ErrorRateLimiter } from './errorLogCore'
import { mainLocale } from './locale'
import { lookupDoneText } from './lookupNoticeText'
import {
  BoardClaims,
  boardBusyText,
  boardIntent,
  cascadeBounds,
  handleSecondInstance,
  isValidBoardId,
  SHARED_CHANGED_CHANNEL,
  WindowRegistry,
  windowLang,
  type BoardIntent,
  type OwnerId,
  type Rect,
  type SharedScope,
  type WindowLang,
  type WindowPort
} from './windowsCore'

const DEFAULT_SIZE = { width: 1440, height: 900 }
/** Une fenêtre affiche un tableau (deux pendant un changement de tableau) : large marge. */
const MAX_CLAIMS_PER_WINDOW = 8

interface WindowEntry extends WindowPort {
  win: BrowserWindow
}

const registry = new WindowRegistry<WindowEntry>()
const claims = new BoardClaims((owner) => registry.has(owner))
const closedListeners = new Set<(owner: OwnerId) => void>()
const rendererGoneListeners = new Set<(owner: OwnerId, reason: string | undefined) => void>()
/** v2.0 (L4) : heure du dernier rechargement automatique de chaque fenêtre (un par minute au plus). */
const lastCrashReloads = new Map<OwnerId, number>()
let quitting = false
/** Un redémarrage après l'arrêt a déjà été demandé (une seule fois). */
let relaunchAsked = false
/** Une mise à jour s'installe à la fermeture : ne jamais relancer par-dessus l'installeur. */
let relaunchBlocked = false

/**
 * v2.0 (T-0018, L10) — fin d'un lot de recherches (canal `window:lookup-done`) : au plus une
 * notification par fenêtre toutes les 10 s, quatre en tout. Compteur oublié à la fermeture.
 */
const lookupNoticeLimiter = new ErrorRateLimiter({ perKey: 1, total: 4, windowMs: 10_000 })
/** Fenêtres que ce module fait clignoter : le clignotement cesse quand elles prennent le focus. */
const flashingWindows = new Set<OwnerId>()
/**
 * Notifications affichées, gardées jusqu'au clic, à la fermeture ou à l'échec : sans
 * référence, le ramasse-miettes pourrait emporter l'objet et son écouteur de clic.
 * Bornées : un système qui n'émet jamais `close` ne fait pas grossir la liste sans fin.
 */
const liveNotices = new Set<Notification>()
const MAX_LIVE_NOTICES = 8
/** Même identifiant (« Tag » sous Windows) : une notification remplace la précédente. */
const LOOKUP_NOTICE_ID = 'cosint-lookup-done'
/**
 * Identité Windows de l'application (AUMID) : la même que l'`appId` d'electron-builder.yml,
 * posée par l'installeur NSIS sur ses raccourcis. Sans elle, les notifications de la version
 * empaquetée risquent de ne pas s'afficher (à vérifier en recette : NSIS, portable).
 */
const APP_USER_MODEL_ID = 'com.cosint.app'

/** À appeler dès qu'une mise à jour est prête à s'installer à la fermeture. */
export function blockRelaunchOnQuit(): void {
  relaunchBlocked = true
}

/** Identifiant de fenêtre d'un expéditeur IPC (-1 : expéditeur sans identité, tests). */
export function ownerIdOf(sender: unknown): OwnerId {
  const id = (sender as { id?: unknown } | null | undefined)?.id
  return typeof id === 'number' ? id : -1
}

/** Appelé (avec son identifiant) quand une fenêtre vient de se fermer. */
export function onWindowClosed(listener: (owner: OwnerId) => void): void {
  closedListeners.add(listener)
}

/**
 * Appelé quand le renderer d'une fenêtre a planté (la fenêtre existe encore) : ce que
 * cette page avait déclaré au processus principal ne vaut plus — la page rechargée le
 * redira. `reason` : `details.reason` d'Electron (`crashed`, `oom`…), absente si
 * l'événement n'en donne pas.
 */
export function onWindowRendererGone(listener: (owner: OwnerId, reason: string | undefined) => void): void {
  rendererGoneListeners.add(listener)
}

/** Nombre de fenêtres ouvertes. */
export function windowCount(): number {
  return registry.count()
}

/** Envoi à toutes les fenêtres (sauf celle de `exceptSender`). Ne lève jamais. */
export function broadcastToWindows(channel: string, payload: unknown, exceptSender?: unknown): number {
  return registry.broadcast(channel, payload, exceptSender === undefined ? null : ownerIdOf(exceptSender))
}

/**
 * Un état COMMUN à toutes les fenêtres vient de changer (environnement Python, modules,
 * add-ons) : les autres fenêtres relisent ce qu'elles affichent. La fenêtre à l'origine
 * du changement (`exceptSender`) se met déjà à jour par le retour de son propre appel.
 */
export function notifySharedChanged(scope: SharedScope, exceptSender?: unknown): void {
  broadcastToWindows(SHARED_CHANGED_CHANNEL, scope, exceptSender)
}

/** Amène une fenêtre au premier plan (restaurée si elle était réduite). */
export function focusWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Idem, mais sans afficher une fenêtre neuve avant son premier rendu (flash blanc). */
function focusWhenShown(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (win.isVisible()) focusWindow(win)
  else win.once('show', () => focusWindow(win))
}

/**
 * Fenêtre visée par une action de menu : celle où l'élément a été cliqué, sinon celle
 * qui a le focus, sinon la dernière à l'avoir eu.
 */
export function actionTargetWindow(clicked?: BaseWindow): BrowserWindow | null {
  const clickedContents = (clicked as { webContents?: WebContents } | undefined)?.webContents
  const clickedId = clickedContents && !clickedContents.isDestroyed() ? clickedContents.id : null
  const focused = BrowserWindow.getFocusedWindow()
  const focusedId = focused && !focused.isDestroyed() ? focused.webContents.id : null
  return registry.actionTarget(clickedId, focusedId)?.win ?? null
}

/** Position en cascade par rapport à une fenêtre de référence (null : défaut du système). */
function placementFrom(reference: BrowserWindow | null): Rect | null {
  if (!reference || reference.isDestroyed()) return null
  if (reference.isMaximized() || reference.isFullScreen() || reference.isMinimized()) return null
  try {
    const bounds = reference.getBounds()
    const workArea = screen.getDisplayMatching(bounds).workArea
    return cascadeBounds(bounds, workArea, { width: bounds.width, height: bounds.height })
  } catch {
    return null
  }
}

/**
 * Crée une fenêtre de l'application. `cascadeFrom` : fenêtre d'où vient la demande
 * (la nouvelle est décalée pour ne pas la recouvrir exactement).
 */
export function createWindow(cascadeFrom: BrowserWindow | null = null): BrowserWindow {
  const placement = placementFrom(cascadeFrom)
  const win = new BrowserWindow({
    // Version dans le titre (§5) — maintenue aussi si la page change son titre.
    title: `COSINT ${app.getVersion()}`,
    width: placement?.width ?? DEFAULT_SIZE.width,
    height: placement?.height ?? DEFAULT_SIZE.height,
    ...(placement ? { x: placement.x, y: placement.y } : {}),
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#0e0f11',
    autoHideMenuBar: false,
    show: false,
    // Identiques pour TOUTES les fenêtres : ne jamais les assouplir ici.
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  // Identifiant relevé tout de suite : à 'closed', le webContents n'existe plus.
  const owner = win.webContents.id
  registry.add({
    id: owner,
    win,
    isDestroyed: () => win.isDestroyed() || win.webContents.isDestroyed(),
    send: (channel, payload) => win.webContents.send(channel, payload)
  })

  win.on('focus', () => {
    registry.markFocused(owner)
    // v2.0 (T-0018) : la fenêtre clignotait (fin des recherches) : elle cesse au focus.
    if (!flashingWindows.delete(owner)) return
    try {
      win.flashFrame(false)
    } catch {
      // Electron simulé des tests, fenêtre détruite : rien à arrêter
    }
  })

  // Page rechargée ou renderer planté : les tableaux qu'elle tenait sont rendus (une
  // fenêtre ne peut jamais garder un tableau verrouillé sans l'afficher).
  win.webContents.on('did-navigate', () => {
    claims.releaseAll(owner)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    // `details` peut manquer (Electron simulé des tests) : la raison est alors absente.
    const raw = (details as { reason?: unknown } | undefined)?.reason
    const reason = typeof raw === 'string' ? raw : undefined
    claims.releaseAll(owner)
    for (const listener of rendererGoneListeners) {
      try {
        listener(owner, reason)
      } catch {
        // un écouteur défaillant ne bloque pas les autres
      }
    }
    // v2.0 (L4) : la fenêtre plantée se recharge seule (repart de l'accueil), une fois
    // par minute au plus — sauf sortie normale, fermeture de l'application ou fenêtre
    // détruite (crashReload.ts).
    // Jamais en mode test de démarrage (COSINT_SMOKE) : la page rechargée serait jugée à la
    // place de celle qui a planté, et un plantage du premier chargement passerait pour un succès.
    if (process.env['COSINT_SMOKE'] === '1') return
    try {
      const now = Date.now()
      const decision = crashReloadDecision({
        reason,
        quitting,
        destroyed: win.isDestroyed() || win.webContents.isDestroyed(),
        lastReloadAt: lastCrashReloads.get(owner) ?? null,
        now
      })
      if (decision !== 'reload') return
      lastCrashReloads.set(owner, now)
      win.webContents.reload()
    } catch {
      // rechargement impossible : la fenêtre reste vide, le plantage est journalisé
    }
  })

  win.on('closed', () => {
    lastCrashReloads.delete(owner)
    // v2.0 (T-0018) : compteur des notifications de fin de recherche et clignotement oubliés.
    lookupNoticeLimiter.forget(owner)
    flashingWindows.delete(owner)
    registry.remove(owner)
    claims.releaseAll(owner)
    for (const listener of closedListeners) {
      try {
        listener(owner)
      } catch {
        // un écouteur défaillant ne bloque pas les autres
      }
    }
  })

  // Le <title> de la page ne doit pas écraser « COSINT <version> » (§5).
  win.on('page-title-updated', (event) => event.preventDefault())

  // Évite le flash blanc : la fenêtre n'apparaît qu'une fois le rendu prêt.
  win.once('ready-to-show', () => win.show())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

/** Ouvre une fenêtre de plus, décalée de celle d'où vient la demande, au premier plan. */
export function openNewWindow(): BrowserWindow {
  const win = createWindow(actionTargetWindow())
  focusWhenShown(win)
  return win
}

/** Dialogue natif « tableau ouvert dans une autre fenêtre » ; peut y amener l'utilisateur. */
async function showBoardBusy(sender: WebContents, holder: OwnerId, lang: WindowLang, intent: BoardIntent): Promise<void> {
  const text = boardBusyText(lang, intent)
  const options = {
    type: 'info' as const,
    title: text.title,
    message: text.message,
    detail: text.detail,
    buttons: [text.showLabel, text.cancelLabel],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
  let parent: BrowserWindow | null = null
  try {
    parent = BrowserWindow.fromWebContents(sender)
  } catch {
    parent = null
  }
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  if (result.response !== 0) return
  const target = registry.get(holder)
  if (target) focusWindow(target.win)
}

/**
 * v2.0 (T-0018, L10) — notification du système pour un bilan de fin de recherches. Le texte
 * est fabriqué ici, que des libellés fixes et des nombres. Au clic, la fenêtre revient au
 * premier plan. Ne lève jamais : sans notification possible, le clignotement suffit.
 */
function showLookupNotice(win: BrowserWindow, notice: LookupDoneNotice): void {
  try {
    if (!Notification.isSupported()) return
    const { title, body } = lookupDoneText(mainLocale(), notice)
    const toast = new Notification({ id: LOOKUP_NOTICE_ID, title, body })
    const drop = (): void => {
      liveNotices.delete(toast)
    }
    toast.on('click', () => {
      drop()
      try {
        focusWindow(win)
      } catch {
        // fenêtre fermée entre-temps
      }
    })
    toast.on('close', drop)
    toast.on('failed', drop)
    while (liveNotices.size >= MAX_LIVE_NOTICES) {
      const oldest = liveNotices.values().next().value
      if (oldest === undefined) break
      liveNotices.delete(oldest)
    }
    liveNotices.add(toast)
    toast.show()
  } catch {
    // pas de service de notifications (Linux sans D-Bus), Electron simulé des tests
  }
}

/**
 * v2.0 (T-0018, L10) — un lot de recherches vient de finir dans la fenêtre de `sender`.
 * Charge venue d'une zone non fiable : que des entiers, vérifiés (sanitizeLookupNotice).
 * Rien si la fenêtre est au premier plan (l'utilisateur voit déjà la fin). Sinon, débit
 * limité, puis la fenêtre clignote dans la barre des tâches (jusqu'à son prochain focus) et
 * une notification donne le bilan. true : la fenêtre a été signalée. Ne lève jamais.
 */
function signalLookupDone(sender: unknown, payload: unknown): boolean {
  try {
    const notice = sanitizeLookupNotice(payload)
    if (notice === null) return false
    const owner = ownerIdOf(sender)
    const win = registry.get(owner)?.win ?? null
    if (!win || win.isDestroyed()) return false
    if (win.isFocused() && win.isVisible() && !win.isMinimized()) return false
    if (!lookupNoticeLimiter.allow(owner, Date.now())) return false
    win.flashFrame(true)
    flashingWindows.add(owner)
    showLookupNotice(win, notice)
    return true
  } catch {
    return false
  }
}

/**
 * Second lancement, canal « nouvelle fenêtre » et réservation des tableaux. À appeler
 * une fois, application prête, par le processus qui tient le verrou d'instance unique.
 */
export function setupWindows(): void {
  app.on('before-quit', () => {
    quitting = true
  })

  // v2.0 (T-0018, Q11) : identité Windows de l'application, la même que celle des raccourcis
  // posés par l'installeur, pour que les notifications s'affichent. Version empaquetée
  // seulement (en développement, l'exécutable est celui d'Electron).
  if (process.platform === 'win32' && app.isPackaged) {
    try {
      app.setAppUserModelId(APP_USER_MODEL_ID)
    } catch {
      // Electron simulé des tests : sans effet
    }
  }

  // Relancer COSINT (raccourci, menu Démarrer, double-clic) : une autre fenêtre ICI.
  app.on('second-instance', () => {
    handleSecondInstance({
      isQuitting: () => quitting,
      openWindow: openNewWindow,
      focus: focusWhenShown,
      // Relance pendant l'arrêt (jusqu'à quelques secondes si un outil se termine) :
      // sans cela le clic de l'utilisateur serait avalé — ce processus tient encore le
      // verrou, le nouveau s'efface, puis celui-ci sort. Jamais pendant une mise à jour.
      relaunchAfterQuit: () => {
        if (relaunchAsked || relaunchBlocked) return
        relaunchAsked = true
        try {
          app.relaunch()
        } catch {
          // redémarrage impossible : l'utilisateur relancera
        }
      }
    })
  })

  ipcMain.handle('window:new', (): boolean => {
    try {
      if (quitting) return false
      openNewWindow()
      return true
    } catch {
      return false
    }
  })

  // v2.0 (T-0018, L10) : fin d'un lot de recherches (bilan chiffré, jamais la valeur cherchée).
  ipcMain.handle(LOOKUP_DONE_CHANNEL, (event, payload: unknown): boolean =>
    quitting ? false : signalLookupDone(event?.sender, payload)
  )

  // Ouverture d'un tableau ('open' : réservation) ou contrôle avant suppression
  // ('delete' : simple vérification). true = la voie est libre. Refus : le dialogue
  // natif a déjà expliqué pourquoi, le renderer n'a rien à afficher.
  ipcMain.handle('boards:claim', async (event, payload: unknown): Promise<boolean> => {
    try {
      const p = (payload ?? {}) as { boardId?: unknown; intent?: unknown; lang?: unknown }
      if (!isValidBoardId(p.boardId)) return false
      const owner = ownerIdOf(event.sender)
      const intent = boardIntent(p.intent)
      let holder: OwnerId | null
      if (intent === 'delete') {
        holder = claims.heldElsewhere(p.boardId, owner)
      } else {
        if (claims.boardsOf(owner).length >= MAX_CLAIMS_PER_WINDOW && claims.holderOf(p.boardId) !== owner) return false
        const result = claims.claim(p.boardId, owner)
        holder = result.ok ? null : result.holder
      }
      if (holder === null) return true
      await showBoardBusy(event.sender, holder, windowLang(p.lang), intent)
      return false
    } catch {
      return false
    }
  })

  ipcMain.handle('boards:release', (event, boardId: unknown): boolean => {
    if (!isValidBoardId(boardId)) return false
    return claims.release(boardId, ownerIdOf(event.sender))
  })
}
