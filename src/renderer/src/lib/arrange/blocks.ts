/**
 * Rangement automatique (§2.1, §2.7) — blocs à positions relatives : groupe en
 * grille, colonne de dates, liste des blocs de groupes.
 *
 * Module PUR. Toutes les positions relatives et toutes les dimensions de bloc sont
 * des multiples de `grid` ; les tailles sont les tailles de calcul q() du §2.1.
 */
import type { ArrangeItem, LayoutBlock } from './types'
import { familyOf, orderWithResultCards, resultCardSeeds, type FamilyInfo } from './families'

type BlockItem = LayoutBlock['items'][number]

/** Écart horizontal entre voisins d'une rangée (gapX). */
export const ARRANGE_GAP_X = 60
/** Écart entre rangées d'une grille : max(min(gapY, 30), round(gapY / 3)) avec gapY = 110. */
export const ARRANGE_ROW_GAP = 37
/** Écart entre blocs de groupes (bande Intelligent, mode Type). */
export const GROUP_GAP = 88
/** Écart entre colonnes de dates. */
export const DATE_GAP = 132
/** Colonnes de dates par rangée. */
export const DATE_MAX_COLUMNS_PER_ROW = 12

function safeGrid(grid: number): number {
  return typeof grid === 'number' && Number.isFinite(grid) && grid > 0 ? grid : 1
}

/** Arrondi supérieur sur la grille (copie locale : pas d'import à l'exécution du moteur). */
export function ceilToGrid(value: number, grid: number): number {
  const g = safeGrid(grid)
  return Math.ceil(value / g) * g
}

/** q() du §2.1 : ceilGrid(max(1, ⌈finiteOr(v, 1)⌉)). */
export function quantize(value: number, grid: number): number {
  const v = typeof value === 'number' && Number.isFinite(value) ? value : 1
  return ceilToGrid(Math.max(1, Math.ceil(v)), grid)
}

/** ⌈√n⌉, au moins 1. */
export function gridColumns(n: number): number {
  return Math.max(1, Math.ceil(Math.sqrt(Math.max(0, Number.isFinite(n) ? n : 0))))
}

/**
 * Bloc en grille (§2.7) : `items` dans l'ordre donné, ligne par ligne ; largeur de
 * colonne = plus large de la colonne, hauteur de rangée = plus haute de la rangée.
 */
export function gridBlock(key: string, items: ArrangeItem[], cols: number, grid: number, anchorId?: string): LayoutBlock {
  const n = items.length
  if (n === 0) return { key, items: [], width: 0, height: 0, anchorId: anchorId ?? '' }
  const c = Math.max(1, Math.min(n, Math.floor(Number.isFinite(cols) ? cols : 1)))
  const rowsCount = Math.ceil(n / c)
  const ws = items.map((item) => quantize(item.width, grid))
  const hs = items.map((item) => quantize(item.height, grid))
  const colW = new Array<number>(c).fill(0)
  const rowH = new Array<number>(rowsCount).fill(0)
  for (let i = 0; i < n; i++) {
    colW[i % c] = Math.max(colW[i % c], ws[i])
    rowH[Math.floor(i / c)] = Math.max(rowH[Math.floor(i / c)], hs[i])
  }
  const colX = new Array<number>(c).fill(0)
  for (let k = 1; k < c; k++) colX[k] = ceilToGrid(colX[k - 1] + colW[k - 1] + ARRANGE_GAP_X, grid)
  const rowY = new Array<number>(rowsCount).fill(0)
  for (let r = 1; r < rowsCount; r++) rowY[r] = ceilToGrid(rowY[r - 1] + rowH[r - 1] + ARRANGE_ROW_GAP, grid)
  const blockItems: BlockItem[] = items.map((item, i) => ({
    id: item.id,
    x: colX[i % c],
    y: rowY[Math.floor(i / c)],
    w: ws[i],
    h: hs[i]
  }))
  return {
    key,
    items: blockItems,
    width: colX[c - 1] + colW[c - 1],
    height: rowY[rowsCount - 1] + rowH[rowsCount - 1],
    anchorId: anchorId ?? items[0].id
  }
}

/**
 * Colonne de dates (§2.8) : `items` dans l'ordre donné, de haut en bas ; au-delà de
 * `rowsMax` éléments, sous-colonne suivante à droite (écart 60). Chaque élément garde
 * sa propre hauteur (écart 37 entre deux éléments).
 */
export function columnBlock(key: string, items: ArrangeItem[], rowsMax: number, grid: number): LayoutBlock {
  const n = items.length
  if (n === 0) return { key, items: [], width: 0, height: 0, anchorId: '' }
  const perColumn = Math.max(1, Math.floor(Number.isFinite(rowsMax) ? rowsMax : n))
  const blockItems: BlockItem[] = []
  let x = 0
  let width = 0
  let height = 0
  for (let start = 0; start < n; start += perColumn) {
    const slice = items.slice(start, start + perColumn)
    if (start > 0) x = ceilToGrid(x + width + ARRANGE_GAP_X, grid)
    width = 0
    let y = 0
    for (const item of slice) {
      const w = quantize(item.width, grid)
      const h = quantize(item.height, grid)
      blockItems.push({ id: item.id, x, y, w, h })
      width = Math.max(width, w)
      height = Math.max(height, y + h)
      y = ceilToGrid(y + h + ARRANGE_ROW_GAP, grid)
    }
  }
  return { key, items: blockItems, width: x + width, height, anchorId: items[0].id }
}

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareGroups(a: FamilyInfo, b: FamilyInfo): number {
  return (
    cmp(a.familyRank, b.familyRank) ||
    cmp(a.subRank, b.subRank) ||
    cmp(a.typeOrder, b.typeOrder) ||
    cmp(a.groupKey, b.groupKey)
  )
}

/**
 * Un bloc en grille par groupe (§2.7) : blocs triés par (familyRank, subRank,
 * typeOrder, groupKey), nouvelle rangée à chaque changement de grande famille.
 * Une fiche de résultats dont le départ est dans l'appel le suit et prend son groupe.
 */
export function groupBlocks(items: ArrangeItem[], rank: ReadonlyMap<string, number>, grid: number): LayoutBlock[] {
  const ordered = orderWithResultCards(items, rank)
  if (ordered.length === 0) return []
  const seedOf = resultCardSeeds(ordered, rank)
  const infoById = new Map<string, FamilyInfo>()
  for (const item of ordered) if (!infoById.has(item.id)) infoById.set(item.id, familyOf(item))
  /** Groupe effectif : celui du départ (en remontant les fiches de fiches). */
  const groupInfoOf = (id: string): FamilyInfo => {
    let current = id
    const seen = new Set<string>()
    while (seedOf.has(current) && !seen.has(current)) {
      seen.add(current)
      current = seedOf.get(current)!
    }
    return infoById.get(current) ?? infoById.get(id)!
  }
  const groups = new Map<string, { info: FamilyInfo; items: ArrangeItem[] }>()
  for (const item of ordered) {
    const info = groupInfoOf(item.id)
    const group = groups.get(info.groupKey)
    if (group) group.items.push(item)
    else groups.set(info.groupKey, { info, items: [item] })
  }
  const sorted = [...groups.values()].sort((a, b) => compareGroups(a.info, b.info))
  const blocks: LayoutBlock[] = []
  let previous: FamilyInfo | null = null
  for (const group of sorted) {
    const block = gridBlock(`group:${group.info.groupKey}`, group.items, gridColumns(group.items.length), grid)
    if (previous && previous.familyRank !== group.info.familyRank) block.newRow = true
    blocks.push(block)
    previous = group.info
  }
  return blocks
}
