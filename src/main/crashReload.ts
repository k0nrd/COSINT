/**
 * v2.0 (lot L4, constat I10) — recharger une fenêtre dont le renderer a planté.
 *
 * Module PUR (aucun import d'Electron) : la décision est prise ici, le câblage est dans
 * windows.ts (écouteur `render-process-gone`). Testé par tests/crashReload.test.ts.
 *
 * Règle : une fenêtre dont le renderer a disparu est rechargée UNE fois par minute au plus.
 * Un second plantage en moins d'une minute laisse la fenêtre vide (il est journalisé) :
 * sans cette borne, une page qui plante dès son chargement rechargerait sans fin.
 */

/** Raisons de `render-process-gone` connues d'Electron 43. */
export const RENDER_GONE_REASONS = [
  'clean-exit',
  'abnormal-exit',
  'killed',
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
  'memory-eviction'
] as const

/** Délai minimal entre deux rechargements automatiques d'une même fenêtre. */
export const CRASH_RELOAD_MIN_INTERVAL_MS = 60_000

export type CrashReloadDecision = 'reload' | 'clean-exit' | 'quitting' | 'destroyed' | 'too-soon'

export interface CrashReloadInput {
  /** `details.reason` d'Electron ; absente ou inconnue, elle vaut un plantage. */
  reason?: unknown
  /** L'application est en train de quitter. */
  quitting: boolean
  /** La fenêtre (ou son webContents) est détruite. */
  destroyed: boolean
  /** Heure (ms) du dernier rechargement automatique de CETTE fenêtre, s'il y en a eu un. */
  lastReloadAt?: number | null
  /** Heure actuelle (ms). */
  now: number
  minIntervalMs?: number
}

/** `'reload'`, ou la raison du refus. */
export function crashReloadDecision(input: CrashReloadInput): CrashReloadDecision {
  if (input.reason === 'clean-exit') return 'clean-exit'
  if (input.quitting) return 'quitting'
  if (input.destroyed) return 'destroyed'
  const last = input.lastReloadAt
  if (typeof last === 'number' && Number.isFinite(last)) {
    const elapsed = input.now - last
    const min = input.minIntervalMs ?? CRASH_RELOAD_MIN_INTERVAL_MS
    // Une horloge revenue en arrière (elapsed < 0) ne doit pas bloquer le rechargement.
    if (elapsed >= 0 && elapsed < min) return 'too-soon'
  }
  return 'reload'
}

/**
 * Raison sûre à écrire dans le journal : seulement des minuscules et des tirets (32 au
 * plus), sinon `unknown`. La raison vient d'Electron, mais le journal ne doit jamais
 * recevoir un texte libre.
 */
export function safeGoneReason(reason: unknown): string {
  return typeof reason === 'string' && /^[a-z-]{1,32}$/.test(reason) ? reason : 'unknown'
}
