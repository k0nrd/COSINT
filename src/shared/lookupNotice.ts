/**
 * v2.0 (T-0018, lot L10) — bilan de fin d'un lot de recherches, envoyé par le renderer au
 * processus principal pour faire clignoter la fenêtre et afficher une notification du
 * système quand la fenêtre n'est pas au premier plan.
 *
 * Module PUR : aucun import de Node, d'Electron ni du DOM (le renderer, le preload et le
 * processus principal l'importent tous).
 *
 * Règle de vie privée : le canal `window:lookup-done` ne transporte QUE des entiers. Ni la
 * valeur cherchée, ni le titre du tableau, ni un nom de module : le texte affiché est
 * fabriqué par le processus principal (src/main/lookupNoticeText.ts). Un renderer
 * compromis ne peut donc pas faire écrire une donnée du tableau dans le centre de
 * notifications du système, qui en garde l'historique.
 */

/** Canal IPC (renderer → processus principal), géré dans src/main/windows.ts. */
export const LOOKUP_DONE_CHANNEL = 'window:lookup-done'

/** Bilan d'un lot de recherches terminé. Que des entiers. */
export interface LookupDoneNotice {
  /** Recherches terminées dans le lot (au moins 1). */
  runs: number
  /** Résultats reçus (somme des résultats de chaque recherche). */
  findings: number
  /** Modules (ou add-ons) par état de fin. */
  ok: number
  empty: number
  degraded: number
  blocked: number
  error: number
  cancelled: number
  /** Recherches entières sans rapport (délai dépassé, lancement impossible, sortie illisible…). */
  failedRuns: number
}

/** Les clés EXACTES d'un bilan, dans l'ordre d'affichage. */
export const LOOKUP_NOTICE_KEYS: readonly (keyof LookupDoneNotice)[] = [
  'runs',
  'findings',
  'ok',
  'empty',
  'degraded',
  'blocked',
  'error',
  'cancelled',
  'failedRuns'
]

/** Borne de chaque compteur (un bilan plus grand est refusé, pas coupé). */
export const LOOKUP_NOTICE_MAX = 100_000

/** Bilan vide (aucune recherche) : point de départ du cumul côté renderer. */
export function emptyLookupNotice(): LookupDoneNotice {
  return { runs: 0, findings: 0, ok: 0, empty: 0, degraded: 0, blocked: 0, error: 0, cancelled: 0, failedRuns: 0 }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= LOOKUP_NOTICE_MAX
}

/**
 * Charge venue d'une zone non fiable (le renderer). Rend un bilan neuf, ou `null` si ce
 * n'est pas un objet aux clés EXACTES de `LOOKUP_NOTICE_KEYS` (une clé en trop, même
 * `target`, une clé manquante, une clé symbole ou non énumérable : refusé), dont chaque
 * valeur est un entier de 0 à `LOOKUP_NOTICE_MAX`, avec au moins une recherche. Ne lève
 * jamais (un accesseur qui lève donne `null`).
 */
export function sanitizeLookupNotice(raw: unknown): LookupDoneNotice | null {
  try {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
    const keys = Reflect.ownKeys(raw)
    if (keys.length !== LOOKUP_NOTICE_KEYS.length) return null
    for (const key of keys) {
      if (typeof key !== 'string' || !(LOOKUP_NOTICE_KEYS as readonly string[]).includes(key)) return null
    }
    const record = raw as Record<string, unknown>
    const notice = emptyLookupNotice()
    for (const key of LOOKUP_NOTICE_KEYS) {
      const value = record[key]
      if (!isCount(value)) return null
      // -0 ramené à 0 (même affichage, mais une valeur propre).
      notice[key] = value === 0 ? 0 : value
    }
    if (notice.runs < 1) return null
    return notice
  } catch {
    return null
  }
}
