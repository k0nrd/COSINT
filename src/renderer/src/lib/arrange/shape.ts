/**
 * Rangement automatique — hauteur des colonnes du mode « Par date » (T-0001, défaut 2 :
 * bande trop allongée sur un gros tableau).
 *
 * La forme habituelle (§2.8 : sous-colonnes de R = plan.rowsMax éléments au plus, 12 colonnes
 * de dates par rangée) est gardée telle quelle, SAUF hors zone quand sa boîte est plus allongée
 * que DATE_SHAPE_MAX_RATIO (3:1) : on prend alors la hauteur R qui fait le mieux tenir la bande
 * dans un cadre 16:10, c.-à-d. qui minimise max(L / 16, H / 10) (le zoom de « Tout afficher »),
 * et seulement si ce zoom gagne au moins DATE_SHAPE_MIN_GAIN (25 %).
 * Les colonnes restent sur UNE rangée (retour à la ligne après 12, comme avant), de gauche à
 * droite ; l'ordre dans chaque colonne (haut → bas, puis sous-colonne suivante) ne change pas.
 *
 * Calcul exact : mêmes formules que columnBlock (écarts 60 et 37) et que shelve (écart 132).
 * Module PUR : ne dépend que des tailles de calcul, dans l'ordre des colonnes → 2ᵉ passe identique.
 * Coût : O(nombre de hauteurs utiles × éléments), soit environ 250 × 1 100 sur 1 500 éléments.
 */

/** Au-delà de ce rapport (long / court), la hauteur des colonnes de dates est recalculée. */
export const DATE_SHAPE_MAX_RATIO = 3
/** Gain de zoom minimal pour changer la hauteur (1,25 = +25 %). */
export const DATE_SHAPE_MIN_GAIN = 1.25
/** Cadre visé hors zone (16:10). */
export const DATE_SHAPE_FRAME = Object.freeze({ width: 16, height: 10 })

export interface DateShapeGaps {
  /** Entre colonnes de dates, et entre rangées de colonnes (DATE_GAP = 132). */
  column: number
  /** Entre sous-colonnes d'une même colonne (60). */
  sub: number
  /** Entre deux éléments d'une sous-colonne (37). */
  row: number
}

type Size = { readonly w: number; readonly h: number }

function ceilG(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}

/** Largeur et hauteur d'une colonne de dates (même calcul que columnBlock). */
function columnSize(items: ReadonlyArray<Size>, rows: number, grid: number, gaps: DateShapeGaps): [number, number] {
  const n = items.length
  let x = 0
  let width = 0
  let height = 0
  for (let start = 0; start < n; start += rows) {
    if (start > 0) x = ceilG(x + width + gaps.sub, grid)
    width = 0
    let y = 0
    for (let k = start; k < Math.min(n, start + rows); k++) {
      width = Math.max(width, items[k].w)
      height = Math.max(height, y + items[k].h)
      y = ceilG(y + items[k].h + gaps.row, grid)
    }
  }
  return [x + width, height]
}

/** Boîte des étagères (même calcul que shelve, sans largeur maximale) avec k colonnes au plus par rangée. */
function shelfSize(sizes: ReadonlyArray<[number, number]>, perRow: number, gap: number, grid: number): [number, number] {
  let x = 0
  let y = 0
  let rowH = 0
  let count = 0
  let W = 0
  let H = 0
  for (const [w, h] of sizes) {
    if (count > 0 && count >= perRow) {
      x = 0
      y = ceilG(y + rowH + gap, grid)
      rowH = 0
      count = 0
    }
    W = Math.max(W, x + w)
    H = Math.max(H, y + h)
    x = ceilG(x + w + gap, grid)
    rowH = Math.max(rowH, h)
    count++
  }
  return [W, H]
}

/**
 * Hauteur R des sous-colonnes HORS ZONE, ou null quand la forme habituelle convient.
 * `columns` : tailles de calcul des éléments de chaque colonne, dans l'ordre des colonnes et
 * dans l'ordre de chaque colonne. `rowsMax` : R du plan (§2.8). `perRow` : 12.
 * Égalité de score → la plus grande hauteur (moins de sous-colonnes).
 */
export function chooseDateRows(
  columns: ReadonlyArray<ReadonlyArray<Size>>,
  rowsMax: number,
  perRow: number,
  grid: number,
  gaps: DateShapeGaps
): number | null {
  const g = typeof grid === 'number' && Number.isFinite(grid) && grid > 0 ? grid : 1
  const R0 = Math.max(1, Math.floor(Number.isFinite(rowsMax) ? rowsMax : 1))
  const K = Math.max(1, Math.floor(Number.isFinite(perRow) ? perRow : 1))
  const list = columns.filter((column) => column.length > 0)
  if (list.length === 0) return null
  const frameScore = (rows: number): { score: number; ratio: number } => {
    const [W, H] = shelfSize(
      list.map((column) => columnSize(column, rows, g, gaps)),
      K,
      gaps.column,
      g
    )
    const ratio = W > 0 && H > 0 ? Math.max(W / H, H / W) : 1
    return { score: Math.max(W / DATE_SHAPE_FRAME.width, H / DATE_SHAPE_FRAME.height), ratio }
  }
  const standard = frameScore(R0)
  if (standard.ratio <= DATE_SHAPE_MAX_RATIO) return null
  // Hauteurs utiles : celles où le nombre de sous-colonnes d'une colonne change (⌈n / s⌉).
  const candidates = new Set<number>()
  for (const column of list) {
    const n = column.length
    for (let sub = 1; sub <= n; sub++) {
      const rows = Math.ceil(n / sub)
      candidates.add(rows)
      if (rows === 1) break
    }
  }
  let best = R0
  let bestScore = standard.score
  // Par hauteur décroissante (entiers distincts : clé totale).
  for (const rows of [...candidates].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))) {
    if (rows === R0) continue
    const { score } = frameScore(rows)
    if (score < bestScore * (1 - 1e-9)) {
      bestScore = score
      best = rows
    }
  }
  return best !== R0 && standard.score >= bestScore * DATE_SHAPE_MIN_GAIN ? best : null
}
