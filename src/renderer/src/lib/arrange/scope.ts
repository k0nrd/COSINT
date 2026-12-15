/**
 * Rangement automatique (§1.5) — portée rangée (« pool ») et éléments reliés.
 *
 * Candidats = tous les nœuds sauf les zones et sauf les éléments masqués par un
 * filtre. Avec au moins 2 candidats sélectionnés, la portée est la sélection ; sinon
 * tout le tableau visible. Un élément est relié s'il a un lien visible (hors
 * `hiddenEdgeIds`, hors boucle) vers un autre élément de la portée.
 *
 * `countArrangeCandidates` (flow/arrangeRun.ts, lot INTERFACE) reprend la même
 * définition des candidats : un test d'intégration vérifie l'accord.
 */
import type { ArrangeEdge, ArrangeInput, ArrangeItem } from './types'

export interface ArrangeScope {
  selection: boolean
  /** Ordre des items. */
  pool: ArrangeItem[]
  linkedIds: Set<string>
  unlinkedIds: Set<string>
  /** Dans le pool, hors hiddenEdgeIds, sans boucle. */
  visibleEdges: ArrangeEdge[]
  /** Nombre d'éléments hors zone masqués par un filtre (raison 'filtered'). */
  hiddenCount: number
}

/** Élément rangeable : ni zone, ni masqué. */
export function isArrangeCandidate(item: Pick<ArrangeItem, 'kind' | 'hidden'>): boolean {
  return item.kind !== 'group' && item.hidden !== true
}

export function resolveScope(input: ArrangeInput): ArrangeScope {
  const items = Array.isArray(input.items) ? input.items : []
  const edges = Array.isArray(input.edges) ? input.edges : []
  const selectedIds = input.selectedIds ?? new Set<string>()
  const hiddenEdgeIds = input.hiddenEdgeIds ?? new Set<string>()

  const seen = new Set<string>()
  const candidates: ArrangeItem[] = []
  let hiddenCount = 0
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    seen.add(item.id)
    if (item.kind === 'group') continue
    if (item.hidden === true) {
      hiddenCount += 1
      continue
    }
    candidates.push(item)
  }
  const selected = candidates.filter((item) => selectedIds.has(item.id))
  const selection = selected.length >= 2
  const pool = selection ? selected : candidates
  const poolIds = new Set(pool.map((item) => item.id))

  const visibleEdges: ArrangeEdge[] = []
  const linkedIds = new Set<string>()
  for (const edge of edges) {
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    if (edge.source === edge.target) continue
    if (typeof edge.id === 'string' && hiddenEdgeIds.has(edge.id)) continue
    if (!poolIds.has(edge.source) || !poolIds.has(edge.target)) continue
    visibleEdges.push(edge)
    linkedIds.add(edge.source)
    linkedIds.add(edge.target)
  }
  const unlinkedIds = new Set<string>()
  for (const item of pool) if (!linkedIds.has(item.id)) unlinkedIds.add(item.id)
  return { selection, pool, linkedIds, unlinkedIds, visibleEdges, hiddenCount }
}
