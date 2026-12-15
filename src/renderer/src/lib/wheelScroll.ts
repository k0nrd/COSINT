/**
 * v2.0 — rangée de pastilles sur UNE ligne qui défile de côté (catégories de la fenêtre de
 * résultats, noms affichés, filtres du Market en fenêtre basse) : la molette verticale la
 * fait défiler horizontalement, puisqu'une souris ordinaire n'a pas de molette de côté.
 * Sans débordement, ou avec un geste déjà horizontal (pavé tactile, Maj+molette), rien
 * n'est changé. Pure : testable sans DOM.
 */
export interface SidewaysRow {
  scrollLeft: number
  readonly scrollWidth: number
  readonly clientWidth: number
}

export function scrollRowSideways(event: { deltaX: number; deltaY: number; currentTarget: SidewaysRow }): void {
  const row = event.currentTarget
  if (event.deltaX !== 0 || event.deltaY === 0 || row.scrollWidth <= row.clientWidth) return
  row.scrollLeft += event.deltaY
}
