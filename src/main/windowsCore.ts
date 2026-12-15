/**
 * v2.0 — une seule application, plusieurs fenêtres : logique PURE (aucun import
 * d'Electron, testée sous Node — tests/windowsCore.test.ts).
 *
 *  - registre des fenêtres : à qui va une action de menu, à qui diffuser un événement ;
 *  - second lancement de l'application : une fenêtre de plus dans le processus en cours ;
 *  - tableaux ouverts : un même tableau n'est ouvert que dans UNE fenêtre à la fois ;
 *  - politique réseau des modules : échec fermé dès qu'UNE fenêtre est en « 100 % local » ;
 *  - opérations identiques en vol partagées (balayage du réseau local) ;
 *  - placement en cascade et dossier de données du mode développement ;
 *  - test de démarrage (COSINT_SMOKE=1) : dossier de données de remplacement accepté même
 *    dans l'application empaquetée, aucune recherche de mise à jour.
 *
 * Le « propriétaire » d'une ressource est l'identifiant du webContents de la fenêtre
 * (stable pendant toute la vie de la fenêtre, rechargements compris).
 */

/** Identifiant d'une fenêtre (webContents.id). */
export type OwnerId = number

/** Langues des dialogues natifs (les mêmes que les add-ons et le Market). */
export type WindowLang = 'fr' | 'en' | 'pl'

export function windowLang(raw: unknown): WindowLang {
  return raw === 'en' || raw === 'pl' ? raw : 'fr'
}

// ─────────────────────────────────────────────────────────────────────
// Registre des fenêtres
// ─────────────────────────────────────────────────────────────────────

/** Ce que le registre exige d'une fenêtre (BrowserWindow adapté, ou faux de test). */
export interface WindowPort {
  readonly id: OwnerId
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
}

/**
 * Fenêtres vivantes de l'application. Aucune n'est « la » fenêtre principale : une
 * action de menu vise la fenêtre où elle a été déclenchée, un événement de recherche
 * la fenêtre qui l'a lancée, un état commun (mise à jour, environnement) toutes.
 */
export class WindowRegistry<W extends WindowPort = WindowPort> {
  private readonly windows = new Map<OwnerId, W>()
  private lastFocused: OwnerId | null = null

  add(win: W): void {
    this.windows.set(win.id, win)
    if (this.lastFocused === null) this.lastFocused = win.id
  }

  remove(id: OwnerId): void {
    this.windows.delete(id)
    if (this.lastFocused === id) {
      const rest = this.alive()
      this.lastFocused = rest.length > 0 ? rest[rest.length - 1].id : null
    }
  }

  markFocused(id: OwnerId): void {
    if (this.windows.has(id)) this.lastFocused = id
  }

  get(id: OwnerId): W | null {
    const win = this.windows.get(id)
    return win && !win.isDestroyed() ? win : null
  }

  has(id: OwnerId): boolean {
    return this.get(id) !== null
  }

  /** Fenêtres vivantes, dans l'ordre de création. */
  alive(): W[] {
    return [...this.windows.values()].filter((win) => !win.isDestroyed())
  }

  count(): number {
    return this.alive().length
  }

  /**
   * Fenêtre visée par une action de menu : celle du clic, sinon celle qui a le focus,
   * sinon la dernière à l'avoir eu (focus parti dans les outils de développement
   * détachés ou dans un dialogue natif). null : aucune fenêtre vivante.
   */
  actionTarget(clicked: OwnerId | null, focused: OwnerId | null): W | null {
    for (const id of [clicked, focused, this.lastFocused]) {
      if (id === null) continue
      const win = this.get(id)
      if (win) return win
    }
    const rest = this.alive()
    return rest.length > 0 ? rest[rest.length - 1] : null
  }

  /** Envoi à UNE fenêtre ; false si elle n'existe plus. Ne lève jamais. */
  sendTo(id: OwnerId, channel: string, payload: unknown): boolean {
    const win = this.get(id)
    if (!win) return false
    try {
      win.send(channel, payload)
      return true
    } catch {
      return false
    }
  }

  /** Envoi à toutes les fenêtres vivantes (sauf `except`) ; rend le nombre d'envois. */
  broadcast(channel: string, payload: unknown, except: OwnerId | null = null): number {
    let sent = 0
    for (const win of this.alive()) {
      if (win.id === except) continue
      try {
        win.send(channel, payload)
        sent++
      } catch {
        // fenêtre fermée entre-temps
      }
    }
    return sent
  }
}

// ─────────────────────────────────────────────────────────────────────
// Démarrage : instance unique, second lancement
// ─────────────────────────────────────────────────────────────────────

/**
 * Le verrou d'instance unique est-il demandé ? Toujours, sauf en mode smoke-test
 * (COSINT_SMOKE=1) : ce banc doit rester un processus indépendant qui monte le
 * renderer puis sort avec son propre code de retour.
 */
export function wantsSingleInstanceLock(env: Record<string, string | undefined>): boolean {
  return env['COSINT_SMOKE'] !== '1'
}

/**
 * Rôle de ce processus : « primary » (il tient l'application) ou « handoff » (une
 * instance tourne déjà sur ce dossier de données — elle ouvrira une fenêtre, ce
 * processus s'arrête).
 */
export function startupRole(wantsLock: boolean, gotLock: boolean): 'primary' | 'handoff' {
  return !wantsLock || gotLock ? 'primary' : 'handoff'
}

/**
 * Dossier de données de remplacement (COSINT_USER_DATA=<dossier absolu>). En
 * développement, il permet de lancer `npm run dev` à côté d'un COSINT installé — sous
 * Windows, « cosint » (dev) et « COSINT » (installé) désignent le même dossier %APPDATA%.
 *
 * Ignoré dans une application empaquetée, SAUF pendant un test de démarrage
 * (COSINT_SMOKE=1, valeur exacte) : le paquet que l'on contrôle ne doit jamais ouvrir le
 * vrai profil. L'application quitte alors d'elle-même, quelques secondes après le
 * chargement de la page : ce n'est pas un moyen de faire vivre un COSINT installé sur
 * d'autres données. Sans chemin absolu, la réponse reste null (dossier habituel) : c'est
 * à celui qui lance le test d'en fournir un.
 */
export function devUserDataOverride(
  env: Record<string, string | undefined>,
  isPackaged: boolean,
  isAbsolutePath: (path: string) => boolean
): string | null {
  if (isPackaged && env['COSINT_SMOKE'] !== '1') return null
  const raw = env['COSINT_USER_DATA']
  if (typeof raw !== 'string') return null
  const path = raw.trim()
  return path !== '' && isAbsolutePath(path) ? path : null
}

/**
 * La recherche de mise à jour (GitHub) peut-elle partir ? Seulement dans l'application
 * empaquetée, quand le renderer la demande (`enabled === true` ; en « 100 % local », si la
 * case est restée cochée), une seule fois par session — et jamais pendant un test de démarrage
 * (COSINT_SMOKE=1), qui ne doit déclencher ni requête vers GitHub ni téléchargement.
 */
export function shouldCheckForUpdates(opts: {
  env: Record<string, string | undefined>
  isPackaged: boolean
  enabled: unknown
  alreadyStarted: boolean
}): boolean {
  if (opts.env['COSINT_SMOKE'] === '1') return false
  return opts.isPackaged && opts.enabled === true && !opts.alreadyStarted
}

export interface SecondInstanceDeps<W> {
  /** L'application est en train de quitter : on n'ouvre plus rien. */
  isQuitting(): boolean
  /** Crée une fenêtre de plus (même profil, mêmes données). */
  openWindow(): W
  /** L'amène au premier plan. */
  focus(win: W): void
  /**
   * COSINT a été relancé PENDANT sa fermeture (elle peut durer quelques secondes quand
   * un outil est en cours d'arrêt) : demander un redémarrage une fois l'arrêt terminé.
   */
  relaunchAfterQuit?(): void
}

/**
 * Second lancement de COSINT : une AUTRE fenêtre de l'application déjà en cours, mise
 * au premier plan. Rend la fenêtre créée, ou null pendant la fermeture — le lancement
 * n'est alors pas perdu : l'application redémarre dès qu'elle a fini de s'arrêter.
 */
export function handleSecondInstance<W>(deps: SecondInstanceDeps<W>): W | null {
  if (deps.isQuitting()) {
    deps.relaunchAfterQuit?.()
    return null
  }
  const win = deps.openWindow()
  deps.focus(win)
  return win
}

// ─────────────────────────────────────────────────────────────────────
// Tableaux ouverts : un tableau = une fenêtre
// ─────────────────────────────────────────────────────────────────────

/** Identifiant de tableau acceptable venant d'un renderer (zone non fiable). */
export function isValidBoardId(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) return false
  // Aucun caractère de contrôle (l'identifiant n'est jamais un chemin ni affiché).
  for (let i = 0; i < raw.length; i++) {
    if (raw.charCodeAt(i) < 0x20 || raw.charCodeAt(i) === 0x7f) return false
  }
  return true
}

export type ClaimResult = { ok: true } | { ok: false; holder: OwnerId }

/**
 * Qui a ouvert quel tableau. Toutes les fenêtres partagent la même base IndexedDB,
 * mais deux fenêtres sur le même tableau ne se verraient pas l'une l'autre (aucun canal
 * entre elles pour un tableau solo) : la seconde est refusée. Tenu par le processus
 * principal, à un seul fil — deux demandes ne peuvent pas se croiser.
 */
export class BoardClaims {
  private readonly holders = new Map<string, OwnerId>()

  /**
   * @param isAlive la fenêtre détentrice existe-t-elle encore ? Une fenêtre disparue
   *   sans avoir rendu son tableau ne le bloque jamais.
   */
  constructor(private readonly isAlive: (owner: OwnerId) => boolean = () => true) {}

  /** Fenêtre qui tient ce tableau, ou null. */
  holderOf(boardId: string): OwnerId | null {
    const holder = this.holders.get(boardId)
    if (holder === undefined) return null
    if (!this.isAlive(holder)) {
      this.holders.delete(boardId)
      return null
    }
    return holder
  }

  /** Le tableau est-il ouvert dans une AUTRE fenêtre que `owner` ? */
  heldElsewhere(boardId: string, owner: OwnerId): OwnerId | null {
    const holder = this.holderOf(boardId)
    return holder !== null && holder !== owner ? holder : null
  }

  /** Réserve le tableau pour `owner` ; refusé s'il est ouvert ailleurs. Idempotent. */
  claim(boardId: string, owner: OwnerId): ClaimResult {
    const holder = this.heldElsewhere(boardId, owner)
    if (holder !== null) return { ok: false, holder }
    this.holders.set(boardId, owner)
    return { ok: true }
  }

  /** Rend le tableau — sans effet si `owner` ne le tient pas. */
  release(boardId: string, owner: OwnerId): boolean {
    if (this.holders.get(boardId) !== owner) return false
    this.holders.delete(boardId)
    return true
  }

  /** Rend tous les tableaux d'une fenêtre (fermeture, rechargement, plantage). */
  releaseAll(owner: OwnerId): string[] {
    const released: string[] = []
    for (const [boardId, holder] of this.holders) {
      if (holder === owner) released.push(boardId)
    }
    for (const boardId of released) this.holders.delete(boardId)
    return released
  }

  boardsOf(owner: OwnerId): string[] {
    return [...this.holders].filter(([, holder]) => holder === owner).map(([boardId]) => boardId)
  }
}

/** Demande venant du renderer : ouvrir un tableau, ou vérifier avant de le supprimer. */
export type BoardIntent = 'open' | 'delete'

export function boardIntent(raw: unknown): BoardIntent {
  return raw === 'delete' ? 'delete' : 'open'
}

export interface BoardBusyText {
  title: string
  message: string
  detail: string
  /** Bouton qui amène au premier plan la fenêtre où le tableau est ouvert. */
  showLabel: string
  cancelLabel: string
}

/** Textes du dialogue natif « tableau ouvert dans une autre fenêtre ». */
export function boardBusyText(lang: WindowLang, intent: BoardIntent): BoardBusyText {
  if (lang === 'en') {
    return intent === 'delete'
      ? {
          title: 'Board open in another window',
          message: 'This board is open in another COSINT window.',
          detail: 'Close it in that window before removing it from this computer.',
          showLabel: 'Show that window',
          cancelLabel: 'Cancel'
        }
      : {
          title: 'Board already open',
          message: 'This board is already open in another COSINT window.',
          detail:
            'A board can only be edited in one window at a time: two windows would not see each other’s changes and would show different contents.',
          showLabel: 'Show that window',
          cancelLabel: 'Cancel'
        }
  }
  if (lang === 'pl') {
    return intent === 'delete'
      ? {
          title: 'Tablica otwarta w innym oknie',
          message: 'Ta tablica jest otwarta w innym oknie COSINT.',
          detail: 'Zamknij ją w tamtym oknie, zanim usuniesz ją z tego komputera.',
          showLabel: 'Pokaż to okno',
          cancelLabel: 'Anuluj'
        }
      : {
          title: 'Tablica jest już otwarta',
          message: 'Ta tablica jest już otwarta w innym oknie COSINT.',
          detail:
            'Tablicę można edytować tylko w jednym oknie naraz: dwa okna nie widziałyby nawzajem swoich zmian i pokazywałyby różną zawartość.',
          showLabel: 'Pokaż to okno',
          cancelLabel: 'Anuluj'
        }
  }
  return intent === 'delete'
    ? {
        title: 'Tableau ouvert dans une autre fenêtre',
        message: 'Ce tableau est ouvert dans une autre fenêtre COSINT.',
        detail: 'Fermez-le dans cette fenêtre avant de le supprimer de ce poste.',
        showLabel: 'Afficher cette fenêtre',
        cancelLabel: 'Annuler'
      }
    : {
        title: 'Tableau déjà ouvert',
        message: 'Ce tableau est déjà ouvert dans une autre fenêtre COSINT.',
        detail:
          'Un tableau ne se modifie que dans une seule fenêtre à la fois : deux fenêtres ne verraient pas les changements l’une de l’autre et afficheraient des contenus différents.',
        showLabel: 'Afficher cette fenêtre',
        cancelLabel: 'Annuler'
      }
}

// ─────────────────────────────────────────────────────────────────────
// Politique réseau des modules (échec fermé à N fenêtres)
// ─────────────────────────────────────────────────────────────────────

/**
 * Chaque fenêtre transmet sa politique (« les recherches peuvent contacter Internet »).
 * L'autorisation effective exige que TOUTES les fenêtres qui se sont prononcées
 * l'accordent : une fenêtre en « 100 % local » l'emporte, même si une autre n'a pas
 * encore relu les réglages. Aucune fenêtre prononcée → refus.
 */
export class NetworkPolicy {
  private readonly votes = new Map<OwnerId, boolean>()

  get allowed(): boolean {
    if (this.votes.size === 0) return false
    for (const vote of this.votes.values()) if (!vote) return false
    return true
  }

  /** Enregistre la politique d'une fenêtre ; `changed` : l'autorisation effective a bougé. */
  set(owner: OwnerId, allowed: boolean): { allowed: boolean; changed: boolean } {
    const before = this.allowed
    this.votes.set(owner, allowed)
    const after = this.allowed
    return { allowed: after, changed: before !== after }
  }

  /** Fenêtre fermée : sa politique ne compte plus. */
  forget(owner: OwnerId): { allowed: boolean; changed: boolean } {
    const before = this.allowed
    this.votes.delete(owner)
    const after = this.allowed
    return { allowed: after, changed: before !== after }
  }
}

// ─────────────────────────────────────────────────────────────────────
// État commun : ce qu'une fenêtre doit relire quand une autre l'a changé
// ─────────────────────────────────────────────────────────────────────

/**
 * 'env' : environnement Python / autorisation réseau ; 'modules' : dossiers de modules
 * (Market, création) ; 'addons' : add-ons installés ou consentements.
 */
export type SharedScope = 'env' | 'modules' | 'addons'

export const SHARED_CHANGED_CHANNEL = 'shared:changed'

// ─────────────────────────────────────────────────────────────────────
// Opérations identiques en vol
// ─────────────────────────────────────────────────────────────────────

/**
 * Partage une opération déjà en cours entre demandeurs identiques (même clé) : N
 * fenêtres qui cherchent le même serveur au démarrage ne lancent qu'UN balayage.
 */
export class InFlight<T> {
  private readonly pending = new Map<string, Promise<T>>()

  run(key: string, start: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key)
    if (existing) return existing
    let promise: Promise<T>
    try {
      promise = start()
    } catch (error) {
      return Promise.reject(error)
    }
    const tracked = promise.finally(() => {
      if (this.pending.get(key) === tracked) this.pending.delete(key)
    })
    this.pending.set(key, tracked)
    return tracked
  }

  get size(): number {
    return this.pending.size
  }
}

// ─────────────────────────────────────────────────────────────────────
// Placement d'une nouvelle fenêtre
// ─────────────────────────────────────────────────────────────────────

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Décalage d'une nouvelle fenêtre par rapport à celle d'où elle est demandée. */
export const CASCADE_OFFSET = 32

/**
 * Position d'une nouvelle fenêtre : décalée de la fenêtre de référence (pour ne pas la
 * recouvrir exactement), ramenée dans la zone de travail de son écran. Sans référence
 * (ou référence agrandie / en plein écran) : null → placement par défaut du système.
 */
export function cascadeBounds(reference: Rect | null, workArea: Rect, size: { width: number; height: number }): Rect | null {
  if (!reference) return null
  const width = Math.min(size.width, workArea.width)
  const height = Math.min(size.height, workArea.height)
  let x = reference.x + CASCADE_OFFSET
  let y = reference.y + CASCADE_OFFSET
  // Dépassement à droite ou en bas : on repart du coin haut-gauche de la zone de travail.
  if (x + width > workArea.x + workArea.width) x = workArea.x
  if (y + height > workArea.y + workArea.height) y = workArea.y
  x = Math.max(workArea.x, x)
  y = Math.max(workArea.y, y)
  return { x, y, width, height }
}
