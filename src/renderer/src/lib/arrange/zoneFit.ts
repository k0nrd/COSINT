/**
 * Rangement automatique — repli DANS une zone pour les modes à arbres (T-0001). Quand les arbres
 * (et la bande des sans-lien) ne tiennent pas dans le cadre intérieur d'une zone, le moteur tombe
 * dans sa grille de repli `fitGrid`, rangée par RANG (famille, type, date) : les liens y partent
 * dans tous les sens.
 *
 * Ici, des replis qui gardent les fiches reliées voisines, avec la même géométrie de cases que
 * `fitGrid` (pas ceilGrid(case + 60), autant de colonnes que la largeur en permet, rangées à la
 * hauteur de leur plus haute fiche, écart 37, coin intérieur calé sur la grille). `modes.ts` les
 * essaie dans cet ordre :
 *  1. `neighbourGrid(…, 'wide')` (« voisinage », cases larges : case = la plus large fiche) : les
 *     cases sont choisies en 2D pour que chaque enfant soit VOISIN (8 directions) de son parent ;
 *     les sans-lien suivent, sur les rangées du dessous, dans leur ordre (famille puis ordre
 *     d'ajout) ;
 *  2. `neighbourGrid(…, 'narrow')` (cases étroites) : une très grande fiche ne fixe plus la case
 *     de toute la grille, elle prend plusieurs cases voisines de sa rangée ;
 *  3. `treeGrid` en pré-ordre des arbres (`treeOrder` ; même parcours case par case que `fitGrid`).
 * Si aucun ne tient, le moteur garde sa grille par rang (`fitGrid`), puis « retenue ».
 *
 * Module PUR : aucune position lue (sauf obstacles et cadre), déterministe.
 */
import type { Box, Point } from '@/lib/autoLayout'
import type { ArrangeEdge, LayoutBlock } from './types'
import { ARRANGE_GAP_X, ARRANGE_ROW_GAP, ceilToGrid, quantize } from './blocks'

/** Tours au plus pour écarter les cases qui touchent un obstacle. */
const NB_ROUNDS = 8
/** Anneau 1 : droite, dessous, dessous-droite, dessous-gauche, gauche, dessus-droite, dessus, dessus-gauche. */
const RING1: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 0], [1, 1], [1, -1], [0, -1], [-1, 1], [-1, 0], [-1, -1]]

/**
 * Largeur des cases de la grille « voisinage » :
 *  - 'wide'   : la plus large fiche ; chaque fiche tient dans une case ;
 *  - 'narrow' : la largeur d'indice ⌊9n/10⌋ (0-indexé) des n largeurs q() triées par ordre
 *               croissant ; une fiche plus large prend plusieurs cases voisines de sa rangée.
 */
export type NeighbourCells = 'wide' | 'narrow'

function hits(a: Box, b: Box, margin: number): boolean {
  return a.x - margin < b.x + b.width && b.x < a.x + a.width + margin && a.y - margin < b.y + b.height && b.y < a.y + a.height + margin
}

/** Ordre total : rang croissant (sans rang : à la fin), puis id. */
function byRankThenId(rank: ReadonlyMap<string, number>): (a: string, b: string) => number {
  const rk = (id: string): number => rank.get(id) ?? Number.POSITIVE_INFINITY
  return (a, b) => {
    const ra = rk(a)
    const rb = rk(b)
    if (ra < rb) return -1
    if (ra > rb) return 1
    return a < b ? -1 : a > b ? 1 : 0
  }
}

/** Voisins de chaque membre par les liens internes (boucles ignorées), triés par `order`. */
function sortedNeighbours(
  edges: ReadonlyArray<ArrangeEdge>,
  memberIds: ReadonlySet<string>,
  order: (a: string, b: string) => number
): Map<string, string[]> {
  const sets = new Map<string, Set<string>>()
  const add = (a: string, b: string): void => {
    let set = sets.get(a)
    if (!set) sets.set(a, (set = new Set()))
    set.add(b)
  }
  for (const edge of edges) {
    if (!edge || edge.source === edge.target || !memberIds.has(edge.source) || !memberIds.has(edge.target)) continue
    add(edge.source, edge.target)
    add(edge.target, edge.source)
  }
  const sorted = new Map<string, string[]>()
  for (const [id, set] of sets) sorted.set(id, [...set].sort(order))
  return sorted
}

export interface Frame {
  x: number
  y: number
  w: number
  h: number
}

/** Chaque position renvoyée tient-elle dans le cadre (taille brute) ? */
export function insideFrame(
  pos: ReadonlyMap<string, Point>,
  size: ReadonlyMap<string, { width: number; height: number }>,
  frame: Frame
): boolean {
  for (const [id, p] of pos) {
    const m = size.get(id)
    if (!m) continue
    if (p.x < frame.x || p.y < frame.y || p.x + m.width > frame.x + frame.w || p.y + m.height > frame.y + frame.h) return false
  }
  return true
}

/**
 * Ordre de lecture des arbres : pour chaque bloc (dans l'ordre donné), arbre couvrant en
 * largeur depuis `anchorId` (voisins par rang croissant, puis id), puis pré-ordre (enfants par
 * rang croissant). Les liens hors du bloc ou hors des membres sont ignorés.
 */
export function treeOrder(
  trees: ReadonlyArray<LayoutBlock>,
  edges: ReadonlyArray<ArrangeEdge>,
  memberIds: ReadonlySet<string>,
  rank: ReadonlyMap<string, number>
): string[] {
  const byRank = byRankThenId(rank)
  const sorted = sortedNeighbours(edges, memberIds, byRank)
  const out: string[] = []
  const done = new Set<string>()
  for (const block of trees) {
    const inBlock = new Set(block.items.map((item) => item.id))
    const root = inBlock.has(block.anchorId) ? block.anchorId : [...inBlock].sort(byRank)[0]
    if (root === undefined || done.has(root)) continue
    const children = new Map<string, string[]>()
    const seen = new Set<string>([root])
    const queue = [root]
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head]
      const kids: string[] = []
      for (const u of sorted.get(v) ?? []) {
        if (!inBlock.has(u) || seen.has(u)) continue
        seen.add(u)
        kids.push(u)
        queue.push(u)
      }
      children.set(v, kids)
    }
    const stack = [root]
    while (stack.length > 0) {
      const v = stack.pop()!
      if (done.has(v)) continue
      done.add(v)
      out.push(v)
      const kids = children.get(v) ?? []
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i])
    }
    // Éléments du bloc non atteints (ne devrait pas arriver) : par rang.
    for (const id of [...inBlock].sort(byRank)) if (!done.has(id)) (done.add(id), out.push(id))
  }
  return out
}

/**
 * Grille « voisinage » : mêmes cases que `fitGrid` (autant de colonnes que le cadre en permet ;
 * largeur de case selon `cells`), mais les cases sont choisies en 2D.
 *  - Composante par composante (ordre des blocs), arbre couvrant en largeur depuis l'ancre du
 *    bloc (voisins par rang croissant) ; la toute première racine va au milieu du bloc prévu
 *    (rangée du milieu de ⌈taille / colonnes⌉ rangées, colonne du milieu), les suivantes dans la
 *    1re case libre (ordre de lecture).
 *  - Chaque enfant (feuilles d'abord), dans l'ordre du parcours, prend la case libre la plus
 *    proche de son parent : anneau 1 dans l'ordre RING1, puis anneaux d ≥ 2 (distance de
 *    Tchebychev), dans l'anneau par distance euclidienne croissante, puis rangée la plus basse,
 *    puis colonne la plus à droite. Deux cases voisines (8 directions) : avec la règle des côtés,
 *    le lien ne traverse aucune fiche.
 *  - Une fiche plus large que la case (cases étroites) occupe `span` cases de sa rangée ; elle
 *    prend la case libre la plus proche où ses `span` cases sont libres (sans ordre fixe ni
 *    mémo pour l'anneau 1 : ces fiches sont rares).
 *  - Sans-lien (`rest`, déjà dans leur ordre) : à partir de la rangée qui suit la dernière
 *    rangée occupée, en ordre de lecture.
 *  - Rangées : hauteur = plus haute fiche de la rangée (rangée vide : 0), écart 37.
 *  - Obstacles : les cases (de départ) dont la fiche touche un obstacle (marge) sont bloquées et
 *    tout est recalculé, NB_ROUNDS fois au plus.
 * Rend null si cela ne tient pas (largeur d'une case, hauteur du cadre, obstacle encore touché).
 */
export function neighbourGrid(
  trees: ReadonlyArray<LayoutBlock>,
  edges: ReadonlyArray<ArrangeEdge>,
  memberIds: ReadonlySet<string>,
  rank: ReadonlyMap<string, number>,
  rest: ReadonlyArray<string>,
  size: ReadonlyMap<string, { width: number; height: number }>,
  frame: Frame,
  obstacles: ReadonlyArray<Box>,
  grid: number,
  margin: number,
  cells: NeighbourCells
): Map<string, Point> | null {
  const byRank = byRankThenId(rank)
  const all: string[] = []
  for (const block of trees) for (const item of block.items) if (size.has(item.id)) all.push(item.id)
  for (const id of rest) if (size.has(id)) all.push(id)
  if (all.length === 0) return null
  const W = new Map<string, number>()
  const H = new Map<string, number>()
  for (const id of all) {
    W.set(id, quantize(size.get(id)!.width, grid))
    H.set(id, quantize(size.get(id)!.height, grid))
  }
  const sortedW = [...W.values()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const n = sortedW.length
  // Cases étroites : indice ⌊9n/10⌋ (n × 0,9 arrondi par défaut donne le même entier pour tout n).
  const cellW = cells === 'wide' ? sortedW[n - 1] : sortedW[Math.min(n - 1, Math.floor(n * 0.9))]
  const strideX = ceilToGrid(cellW + ARRANGE_GAP_X, grid)
  const x0 = ceilToGrid(frame.x, grid)
  const y0 = ceilToGrid(frame.y, grid)
  const right = frame.x + frame.w
  const bottom = frame.y + frame.h
  if (x0 + cellW > right) return null
  const C = Math.min(all.length, 1 + Math.floor((right - x0 - cellW) / strideX))
  /** Cases occupées par une fiche dans sa rangée (1 si elle tient dans une case). */
  const spanOf = (id: string): number => {
    const w = W.get(id)!
    return w <= cellW ? 1 : 1 + Math.ceil((w - cellW) / strideX)
  }
  for (const id of all) if (spanOf(id) > C) return null
  const adj = sortedNeighbours(edges, memberIds, byRank)

  /** Case de départ de chaque fiche (k = rangée × C + colonne), ou null. */
  const assign = (blocked: ReadonlySet<number>): Map<string, number> | null => {
    const cellOf = new Map<string, number>()
    const used = new Set<number>(blocked)
    // 1re case libre : ne recule jamais (les cases ne font que se remplir).
    let ff = 0
    const firstFree = (): number => {
      while (used.has(ff)) ff++
      return ff
    }
    const take = (id: string, k: number): void => {
      cellOf.set(id, k)
      const sp = spanOf(id)
      for (let j = 0; j < sp; j++) used.add(k + j)
    }
    /** Les `sp` cases k … k + sp − 1 sont-elles libres et sur la même rangée ? */
    const fitsAt = (k: number, sp: number): boolean => {
      if ((k % C) + sp > C) return false
      for (let j = 0; j < sp; j++) if (used.has(k + j)) return false
      return true
    }
    const firstFreeSpan = (sp: number): number => {
      if (sp === 1) return firstFree()
      let k = ff
      while (!fitsAt(k, sp)) k++
      return k
    }
    const nearestFreeSpan = (r0: number, c0: number, sp: number): number => {
      if (sp === 1) return nearestFree(r0, c0)
      // Anneaux d = 1, 2, … : la boucle se termine, les rangées n'étant pas bornées vers le bas.
      for (let d = 1; ; d++) {
        let best = -1
        let bestD2 = Infinity
        let bestR = -1
        let bestC = -1
        const visit = (dr: number, dc: number): void => {
          const r = r0 + dr
          const c = c0 + dc
          if (r < 0 || c < 0 || c >= C) return
          if (!fitsAt(r * C + c, sp)) return
          const d2 = dr * dr + dc * dc
          if (d2 < bestD2 || (d2 === bestD2 && (r > bestR || (r === bestR && c > bestC)))) {
            best = r * C + c
            bestD2 = d2
            bestR = r
            bestC = c
          }
        }
        for (let dc = -d; dc <= d; dc++) {
          visit(-d, dc)
          visit(d, dc)
        }
        for (let dr = -d + 1; dr <= d - 1; dr++) {
          visit(dr, -d)
          visit(dr, d)
        }
        if (best >= 0) return best
      }
    }
    // Anneau à partir duquel chercher autour d'une case : les cases ne font que se remplir
    // pendant une affectation, un anneau plein le reste (durée : une étoile de 2 000 feuilles).
    const fullUpTo = new Map<number, number>()
    const nearestFree = (r0: number, c0: number): number => {
      const origin = r0 * C + c0
      let d0 = fullUpTo.get(origin) ?? 1
      if (d0 <= 1) {
        for (const [dr, dc] of RING1) {
          const r = r0 + dr
          const c = c0 + dc
          if (r >= 0 && c >= 0 && c < C && !used.has(r * C + c)) return r * C + c
        }
        d0 = 2
        fullUpTo.set(origin, 2)
      }
      for (let d = d0; ; d++) {
        let best = -1
        let bestD2 = Infinity
        let bestR = -1
        let bestC = -1
        let any = false
        // Pourtour de l'anneau d (8d cases au plus).
        const visit = (dr: number, dc: number): void => {
          const r = r0 + dr
          const c = c0 + dc
          if (r < 0 || c < 0 || c >= C) return
          any = true
          if (used.has(r * C + c)) return
          const d2 = dr * dr + dc * dc
          if (d2 < bestD2 || (d2 === bestD2 && (r > bestR || (r === bestR && c > bestC)))) {
            best = r * C + c
            bestD2 = d2
            bestR = r
            bestC = c
          }
        }
        for (let dc = -d; dc <= d; dc++) {
          visit(-d, dc)
          visit(d, dc)
        }
        for (let dr = -d + 1; dr <= d - 1; dr++) {
          visit(dr, -d)
          visit(dr, d)
        }
        if (best >= 0) {
          fullUpTo.set(origin, d)
          return best
        }
        // Les rangées ne sont pas bornées vers le bas : l'anneau a toujours des cases valides.
        if (!any && d > r0 + C) return -1
      }
    }
    for (const block of trees) {
      const inBlock = new Set<string>()
      for (const item of block.items) if (size.has(item.id)) inBlock.add(item.id)
      if (inBlock.size === 0) continue
      const root = inBlock.has(block.anchorId) ? block.anchorId : [...inBlock].sort(byRank)[0]
      if (cellOf.has(root)) continue
      const spRoot = spanOf(root)
      let k0 = firstFreeSpan(spRoot)
      if (cellOf.size === 0) {
        const midRow = Math.floor((Math.ceil(inBlock.size / C) - 1) / 2)
        const midCol = Math.floor((C - 1) / 2)
        const mid = midRow * C + midCol
        if (fitsAt(mid, spRoot)) k0 = mid
        else {
          const near = nearestFreeSpan(midRow, midCol, spRoot)
          if (near >= 0) k0 = near
        }
      }
      take(root, k0)
      const queue = [root]
      for (let head = 0; head < queue.length; head++) {
        const v = queue[head]
        const kv = cellOf.get(v)!
        // Enfants : feuilles d'abord (degré 1 dans la partition : elles prennent l'anneau 1 du
        // parent), puis les autres ; chaque groupe par rang croissant (tri stable).
        const kids = (adj.get(v) ?? []).filter((u) => inBlock.has(u) && !cellOf.has(u))
        const isInner = (u: string): boolean => (adj.get(u)?.length ?? 0) > 1
        kids.sort((a, b) => {
          const ia = isInner(a)
          const ib = isInner(b)
          return ia === ib ? 0 : ia ? 1 : -1
        })
        for (const u of kids) {
          if (cellOf.has(u)) continue
          const k = nearestFreeSpan(Math.floor(kv / C), kv % C, spanOf(u))
          if (k < 0) return null
          take(u, k)
          queue.push(u)
        }
      }
      for (const id of [...inBlock].sort(byRank)) if (!cellOf.has(id)) take(id, firstFreeSpan(spanOf(id)))
    }
    let lastRow = -1
    for (const k of cellOf.values()) lastRow = Math.max(lastRow, Math.floor(k / C))
    let k = (lastRow + 1) * C
    for (const id of rest) {
      if (!size.has(id) || cellOf.has(id)) continue
      while (!fitsAt(k, spanOf(id))) k++
      take(id, k)
    }
    return cellOf
  }

  const blocked = new Set<number>()
  for (let round = 0; round < NB_ROUNDS; round++) {
    const cellOf = assign(blocked)
    if (!cellOf) return null
    let rows = 0
    for (const k of cellOf.values()) rows = Math.max(rows, Math.floor(k / C) + 1)
    const rowH = new Array<number>(rows).fill(0)
    for (const [id, k] of cellOf) {
      const r = Math.floor(k / C)
      rowH[r] = Math.max(rowH[r], H.get(id)!)
    }
    const tops: number[] = []
    let top = y0
    for (let r = 0; r < rows; r++) {
      tops.push(top)
      if (rowH[r] > 0) top = ceilToGrid(top + rowH[r] + ARRANGE_ROW_GAP, grid)
    }
    const out = new Map<string, Point>()
    let hit = false
    for (const [id, k] of cellOf) {
      const rect = { x: x0 + (k % C) * strideX, y: tops[Math.floor(k / C)], width: W.get(id)!, height: H.get(id)! }
      if (rect.y + rect.height > bottom) return null
      if (obstacles.some((o) => hits(rect, o, margin))) {
        blocked.add(k)
        hit = true
      }
      out.set(id, { x: rect.x, y: rect.y })
    }
    if (!hit) return out
  }
  return null
}

/**
 * Grille dans l'ordre `sequence` (même géométrie que `fitGrid`) : cases qui touchent un obstacle
 * sautées ; rangée entièrement bloquée : hauteur de l'élément suivant. `null` si elle ne tient
 * pas dans le cadre (largeur d'une case, ou hauteur).
 */
export function treeGrid(
  sequence: ReadonlyArray<string>,
  size: ReadonlyMap<string, { width: number; height: number }>,
  frame: Frame,
  obstacles: ReadonlyArray<Box>,
  grid: number,
  margin: number
): Map<string, Point> | null {
  const ids = sequence.filter((id) => size.has(id))
  if (ids.length === 0) return null
  const ws = ids.map((id) => quantize(size.get(id)!.width, grid))
  const hs = ids.map((id) => quantize(size.get(id)!.height, grid))
  let cellW = 0
  for (const w of ws) cellW = Math.max(cellW, w)
  const strideX = ceilToGrid(cellW + ARRANGE_GAP_X, grid)
  const x0 = ceilToGrid(frame.x, grid)
  const y0 = ceilToGrid(frame.y, grid)
  const right = frame.x + frame.w
  const bottom = frame.y + frame.h
  if (x0 + cellW > right) return null
  const cols = Math.min(ids.length, 1 + Math.floor((right - x0 - cellW) / strideX))
  const free = (rect: Box): boolean => {
    for (const obstacle of obstacles) if (hits(rect, obstacle, margin)) return false
    return true
  }
  const out = new Map<string, Point>()
  let next = 0
  let top = y0
  while (next < ids.length) {
    let rowH = 0
    for (let col = 0; col < cols && next < ids.length; col++) {
      const rect = { x: x0 + col * strideX, y: top, width: ws[next], height: hs[next] }
      if (rect.y + rect.height > bottom) return null
      if (!free(rect)) continue
      out.set(ids[next], { x: rect.x, y: rect.y })
      rowH = Math.max(rowH, hs[next])
      next++
    }
    if (rowH === 0) rowH = hs[next]
    if (next < ids.length) top = ceilToGrid(top + rowH + ARRANGE_ROW_GAP, grid)
  }
  return out
}
