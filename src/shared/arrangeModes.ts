/**
 * Modes du rangement automatique « Ranger ▾ » (v2.0). Module PARTAGÉ entre le processus
 * principal (sous-menu natif « Affichage ▸ Ranger ▸ »), le préload (type des actions de
 * menu) et le renderer (bouton, menu ▾, clic droit) : une seule liste, une seule règle de
 * lecture des actions `auto-arrange:<mode>`.
 *
 * `ArrangeModeId` doit rester identique à `ArrangeMode` (`lib/arrange/types.ts`) : un test de
 * type le vérifie (`tests/arrangeRun.test.ts`).
 */

/**
 * Les sept modes, dans l'ordre des menus (▾, clic droit, menu natif). T-0019 : « Par date de
 * l'événement » (`event`) juste après la date d'ajout, et « Désencombrer » (`declutter`) en
 * dernier, après un trait (`ARRANGE_SEPARATOR_BEFORE`).
 */
export const ARRANGE_MODES = ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'] as const

export type ArrangeModeId = (typeof ARRANGE_MODES)[number]

/**
 * Modes précédés d'un trait dans les trois menus (▾, clic droit, menu natif) : « Désencombrer »
 * ne range pas, il écarte seulement ce qui se chevauche. Le trait du menu natif n'a ni id ni
 * libellé (tests/menuTemplate.test.ts).
 */
export const ARRANGE_SEPARATOR_BEFORE: ReadonlySet<ArrangeModeId> = new Set<ArrangeModeId>(['declutter'])

/** Action du menu natif relayée au renderer (`menu:action`). */
export type ArrangeMenuAction = `auto-arrange:${ArrangeModeId}`

const MODE_SET: ReadonlySet<string> = new Set<string>(ARRANGE_MODES)

export function isArrangeMode(value: unknown): value is ArrangeModeId {
  return typeof value === 'string' && MODE_SET.has(value)
}

const ACTION_PREFIX = 'auto-arrange:'

/** 'auto-arrange:type' → 'type' ; autre chose → null. */
export function arrangeModeFromAction(action: string): ArrangeModeId | null {
  if (typeof action !== 'string' || !action.startsWith(ACTION_PREFIX)) return null
  const mode = action.slice(ACTION_PREFIX.length)
  return isArrangeMode(mode) ? mode : null
}
