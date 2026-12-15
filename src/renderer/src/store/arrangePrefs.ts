/**
 * v2.0 — préférences du rangement automatique « Ranger ▾ », PAR POSTE.
 *
 * Deux préférences :
 *  - la tranche des deux modes par date, « Par date de mise sur le tableau » et « Par date de
 *    l'événement » (Auto, jour, semaine, mois) : `prefs.bucket`, entrée du moteur (`ArrangePrefs`) ;
 *  - T-0019 : « Aperçu avant d'appliquer » (`preview`, défaut false), case du menu ▾ qui vaut pour
 *    TOUT lancement (bouton, raccourci, menu ▾, clic droit, menu natif). Elle n'entre PAS dans le
 *    moteur : le store l'expose à côté de `prefs` (`preview`, `setPreview`).
 *
 * Elles vivent dans `localStorage` (clé `cosint:arrangePrefs`, valeur
 * `{"v":1,"bucket":"auto","preview":false}`), JAMAIS dans le tableau partagé ni dans les réglages
 * versionnés (`store/settings.ts` reste en version 11). Une valeur écrite avant T-0019, sans
 * `preview`, se relit `preview: false` : la version reste 1.
 *
 * Pas de synchronisation entre fenêtres : chaque fenêtre lit les valeurs à son démarrage. Mais
 * chaque écriture RELIT l'objet stocké et ne change que son propre champ : une fenêtre qui change
 * la tranche n'efface pas l'aperçu choisi dans une autre, et inversement. Toute lecture et toute
 * écriture sont protégées : stockage absent, bloqué, plein ou illisible → valeurs par défaut, en
 * silence.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { ArrangePrefs, TimeBucket } from '@/lib/arrange/types'

export const ARRANGE_PREFS_KEY = 'cosint:arrangePrefs'

/** Version du format écrit (`{"v":1,…}`) : `preview` (T-0019) s'y est ajouté sans la changer. */
const ARRANGE_PREFS_VERSION = 1

export const DEFAULT_ARRANGE_PREFS: ArrangePrefs = Object.freeze({ bucket: 'auto' }) as ArrangePrefs

/** T-0019 : « Aperçu avant d'appliquer » décochée par défaut. */
export const DEFAULT_ARRANGE_PREVIEW = false

const BUCKETS: readonly TimeBucket[] = ['auto', 'day', 'week', 'month']

function isTimeBucket(value: unknown): value is TimeBucket {
  return typeof value === 'string' && (BUCKETS as readonly string[]).includes(value)
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

/** Valeur inconnue ou mal typée → défaut, champ par champ ; champs inconnus ignorés (`preview` compris). */
export function sanitizeArrangePrefs(raw: unknown): ArrangePrefs {
  const record = asRecord(raw)
  return {
    bucket: isTimeBucket(record['bucket']) ? record['bucket'] : DEFAULT_ARRANGE_PREFS.bucket
  }
}

/** T-0019 : `preview` vaut true SEULEMENT s'il est le booléen true ; absent ou mal typé → false. */
export function sanitizeArrangePreview(raw: unknown): boolean {
  return asRecord(raw)['preview'] === true
}

/** Objet stocké tel quel (non nettoyé) ; absent, illisible ou JSON invalide → undefined. Peut jeter. */
function readStored(storage: Pick<Storage, 'getItem'>): unknown {
  const text = storage.getItem(ARRANGE_PREFS_KEY)
  if (typeof text !== 'string' || text === '') return undefined
  return JSON.parse(text) as unknown
}

/** try/catch : stockage absent, illisible ou JSON invalide → défauts. */
export function loadArrangePrefs(storage: Pick<Storage, 'getItem'> | null): ArrangePrefs {
  if (!storage) return { ...DEFAULT_ARRANGE_PREFS }
  try {
    return sanitizeArrangePrefs(readStored(storage))
  } catch {
    return { ...DEFAULT_ARRANGE_PREFS }
  }
}

/** T-0019. try/catch : stockage absent, illisible ou JSON invalide → false. */
export function loadArrangePreview(storage: Pick<Storage, 'getItem'> | null): boolean {
  if (!storage) return DEFAULT_ARRANGE_PREVIEW
  try {
    return sanitizeArrangePreview(readStored(storage))
  } catch {
    return DEFAULT_ARRANGE_PREVIEW
  }
}

/**
 * Écrit `{"v":1,"bucket":…,"preview":…}` en ne changeant QUE les champs du correctif : l'autre
 * est relu dans le stockage juste avant (valeur d'une autre fenêtre gardée ; illisible → défaut).
 * try/catch : quota, stockage bloqué → silence.
 */
function writeStored(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  patch: { bucket?: TimeBucket; preview?: boolean }
): void {
  if (!storage) return
  try {
    let stored: unknown
    try {
      stored = readStored(storage)
    } catch {
      stored = undefined
    }
    const bucket = patch.bucket ?? sanitizeArrangePrefs(stored).bucket
    const preview = patch.preview ?? sanitizeArrangePreview(stored)
    storage.setItem(ARRANGE_PREFS_KEY, JSON.stringify({ v: ARRANGE_PREFS_VERSION, bucket, preview }))
  } catch {
    // Stockage plein, bloqué ou absent : la préférence vaut pour cette fenêtre seulement.
  }
}

/** Écrit la tranche (nettoyée) ; `preview` est relu et gardé tel qu'il est stocké. */
export function saveArrangePrefs(storage: Pick<Storage, 'getItem' | 'setItem'> | null, prefs: ArrangePrefs): void {
  writeStored(storage, { bucket: sanitizeArrangePrefs(prefs).bucket })
}

/** T-0019. Écrit l'aperçu (true seulement pour le booléen true) ; la tranche est relue et gardée. */
export function saveArrangePreview(storage: Pick<Storage, 'getItem' | 'setItem'> | null, preview: boolean): void {
  writeStored(storage, { preview: preview === true })
}

/** `window.localStorage`, ou null si l'accès lui-même jette (contexte bloqué, tests Node). */
function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

interface ArrangePrefsState {
  /** Entrée du moteur (tranche). */
  prefs: ArrangePrefs
  setPrefs: (patch: Partial<ArrangePrefs>) => void
  /** T-0019 : « Aperçu avant d'appliquer » (hors moteur), lu à chaud par `useAutoArrange`. */
  preview: boolean
  setPreview: (on: boolean) => void
}

/** Zustand simple, SANS persist ni crossWindow : lu une fois au démarrage, écrit à chaque changement. */
export const useArrangePrefs: UseBoundStore<StoreApi<ArrangePrefsState>> = create<ArrangePrefsState>()(
  (set, get) => ({
    prefs: loadArrangePrefs(browserStorage()),
    setPrefs: (patch) => {
      // Champ invalide du correctif : ignoré (la valeur courante reste). `preview` n'est jamais
      // touché ici (ni en mémoire ni dans le stockage).
      const current = get().prefs
      const bucket = patch ? patch.bucket : undefined
      const next: ArrangePrefs = { bucket: isTimeBucket(bucket) ? bucket : current.bucket }
      if (next.bucket === current.bucket) return
      set({ prefs: next })
      saveArrangePrefs(browserStorage(), next)
    },
    preview: loadArrangePreview(browserStorage()),
    setPreview: (on) => {
      // Valeur non booléenne : ignorée. La tranche n'est jamais touchée ici.
      if (typeof on !== 'boolean' || on === get().preview) return
      set({ preview: on })
      saveArrangePreview(browserStorage(), on)
    }
  })
)
