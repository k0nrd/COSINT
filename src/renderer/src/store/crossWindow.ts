/**
 * v2.0 — une application, plusieurs fenêtres : cohérence ENTRE fenêtres côté renderer.
 *
 * Toutes les fenêtres partagent la même origine, donc le même localStorage. Or un store
 * zustand `persist` charge sa valeur une fois, puis réécrit le store ENTIER à chaque
 * modification, à partir de sa copie en mémoire. Sans précaution, une fenêtre restée
 * sur une ancienne copie écrase en silence ce qu'une autre vient d'enregistrer (un
 * tableau tout juste créé disparaît de l'accueil, un réglage revient en arrière).
 *
 * Parade (attachStorageSync) :
 *  - l'événement `storage` — émis dans les AUTRES fenêtres à chaque écriture — fait
 *    relire le store (`persist.rehydrate()`, qui n'écrit rien : aucun aller-retour) ;
 *  - filet de sécurité au retour sur la fenêtre (focus / visibilité) : si le texte
 *    enregistré n'est plus le dernier vu, le store est relu AVANT toute action de
 *    l'utilisateur dans cette fenêtre ;
 *  - les valeurs inchangées gardent leur référence (profil, listes…) : relire ne relance
 *    pas les effets React qui en dépendent.
 * Les modifications se font champ par champ (`set({ x })`) : appliquées sur l'état
 * fraîchement relu, elles ne touchent pas aux autres champs.
 *
 * Second volet (handleSharedChanged) : le processus principal signale qu'une AUTRE
 * fenêtre a changé un état commun (environnement Python, modules, add-ons) ; cette
 * fenêtre relit ce qu'elle affiche, par les méthodes publiques des stores concernés.
 */
/** État commun signalé par le processus principal (miroir de `SharedScope` du preload). */
export type SharedScope = 'env' | 'modules' | 'addons'

/** Ce qu'il faut d'un store zustand persisté. */
export interface PersistedStore<S = unknown> {
  getState(): S
  subscribe(listener: () => void): () => void
  persist: {
    getOptions(): { name?: string; merge?: (persisted: unknown, current: S) => S }
    setOptions(options: { merge?: (persisted: unknown, current: S) => S }): void
    rehydrate(): Promise<void> | void
  }
}

/** Accès au stockage et aux événements de la fenêtre (injecté pour les tests). */
export interface StorageSyncEnv {
  getItem(key: string): string | null
  /** `key` null = stockage vidé en entier. Rend le désabonnement. */
  onStorage(listener: (key: string | null) => void): () => void
  /** La fenêtre redevient active (focus, onglet visible). Rend le désabonnement. */
  onWake(listener: () => void): () => void
  /** Exécute après la tâche en cours (une fois l'écriture du store faite). */
  defer(task: () => void): void
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Égalité de structure sur des valeurs sérialisables (ce que contient un store persisté). */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a)
    if (keysA.length !== Object.keys(b).length) return false
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key) || !sameJson(a[key], b[key])) return false
    }
    return true
  }
  return false
}

/**
 * État relu, où chaque champ resté identique en contenu reprend la RÉFÉRENCE de l'état
 * courant : seuls les champs réellement changés par l'autre fenêtre bougent.
 */
export function keepUnchangedReferences<S>(next: S, current: S): S {
  if (!isPlainObject(next) || !isPlainObject(current)) return next
  const result: Record<string, unknown> = { ...next }
  for (const key of Object.keys(result)) {
    if (result[key] !== current[key] && sameJson(result[key], current[key])) result[key] = current[key]
  }
  return result as S
}

/**
 * Tient des stores persistés à jour de ce que les autres fenêtres enregistrent.
 * Rend la fonction qui retire tous les abonnements.
 */
export function attachStorageSync(stores: PersistedStore[], env: StorageSyncEnv): () => void {
  const disposers: Array<() => void> = []
  for (const store of stores) {
    const options = store.persist.getOptions()
    const name = options.name
    if (typeof name !== 'string' || name === '') continue

    // La fusion d'origine (défaut de zustand : superposition simple) est conservée ;
    // on ne fait que rendre aux champs inchangés leur référence.
    const originalMerge =
      options.merge ??
      ((persisted: unknown, current: unknown): unknown =>
        isPlainObject(persisted) && isPlainObject(current) ? { ...current, ...persisted } : current)
    store.persist.setOptions({
      merge: (persisted, current) => keepUnchangedReferences(originalMerge(persisted, current), current)
    })

    let lastRaw = env.getItem(name)
    const readRaw = (): void => {
      lastRaw = env.getItem(name)
    }
    const reload = (): void => {
      try {
        void store.persist.rehydrate()
      } catch {
        // stockage illisible : l'état en mémoire reste tel quel
      }
      readRaw()
    }

    // Après chacune de NOS écritures (persist écrit juste après le changement d'état).
    disposers.push(store.subscribe(() => env.defer(readRaw)))
    disposers.push(
      env.onStorage((key) => {
        if (key === null || key === name) reload()
      })
    )
    disposers.push(
      env.onWake(() => {
        if (env.getItem(name) !== lastRaw) reload()
      })
    )
  }
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/** Environnement réel : localStorage et événements de la fenêtre. null hors navigateur. */
export function browserStorageSyncEnv(): StorageSyncEnv | null {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return null
  let storage: Storage
  try {
    storage = window.localStorage
    if (!storage) return null
  } catch {
    return null
  }
  return {
    getItem: (key) => {
      try {
        return storage.getItem(key)
      } catch {
        return null
      }
    },
    onStorage: (listener) => {
      const handler = (event: StorageEvent): void => {
        if (event.storageArea === null || event.storageArea === storage) listener(event.key)
      }
      window.addEventListener('storage', handler)
      return () => window.removeEventListener('storage', handler)
    },
    onWake: (listener) => {
      const onVisibility = (): void => {
        if (document.visibilityState === 'visible') listener()
      }
      window.addEventListener('focus', listener)
      document.addEventListener('visibilitychange', onVisibility)
      return () => {
        window.removeEventListener('focus', listener)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    },
    defer: (task) => queueMicrotask(task)
  }
}

/** Ce que handleSharedChanged pilote (les stores réels, ou des faux de test). */
export interface SharedRefreshTargets {
  modules: { loaded: boolean; refresh: (force?: boolean) => Promise<void>; refreshStatus: () => Promise<void> }
  addons: { loaded: boolean; refresh: () => Promise<void> }
  /** `refresh` du Market relit aussi les add-ons. */
  market: { open: boolean; refresh: () => Promise<void> }
}

/**
 * Une autre fenêtre a changé un état commun : relit UNIQUEMENT ce que cette fenêtre a
 * déjà chargé ou affiche (une fenêtre qui n'a jamais ouvert le Market ne sonde rien).
 */
export function handleSharedChanged(scope: SharedScope, targets: SharedRefreshTargets): void {
  if (scope === 'addons') {
    if (targets.market.open) void targets.market.refresh()
    else if (targets.addons.loaded) void targets.addons.refresh()
    return
  }
  if (scope === 'env') {
    // refreshStatus relit aussi la liste quand l'environnement vient de devenir prêt.
    if (targets.modules.loaded) void targets.modules.refreshStatus()
  } else if (scope === 'modules') {
    if (targets.modules.loaded) void targets.modules.refresh(false)
  } else {
    return
  }
  if (targets.market.open) void targets.market.refresh()
}
