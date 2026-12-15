/**
 * Rangement automatique — « Désencombrer » (T-0019, spec du lot C §2.3). Fonction PURE : ni
 * horloge, ni hasard, ni DOM. Le moteur injectable n'est jamais appelé : `layoutByZones`
 * réorganiserait une zone encombrée (grille de repli) et, hors zone, figerait toute la partition
 * dès qu'un seul élément changerait de zone.
 *
 * Principe : on ne bouge que les éléments rangeables qui chevauchent quelque chose ; chacun est
 * posé sur le point libre de la grille le plus proche ; rien d'autre ne bouge.
 *
 * 1. Détection (balayage trié en x) : chevauchement STRICT (aire > 0, marge 0) des rectangles de
 *    calcul BRUTS (`width`/`height`, sans arrondi) entre un élément rangeable (la portée :
 *    sélection d'au moins 2, sinon tout le visible) et n'importe quel autre élément non-zone,
 *    rangeable ou fixe (masqué, hors sélection). Deux fixes qui se chevauchent : ignorés. Un
 *    visible posé sur un masqué est en conflit (règle P4 : sinon le chevauchement réapparaîtrait
 *    en retirant le filtre).
 * 2. Ordre de maintien (total, indépendant de l'ordre de l'entrée) : les gros (aire ≥ 180 000 px²)
 *    d'abord, puis `createdAt` croissant (inconnu = 0, le plus ancien), puis y, puis x (positions
 *    d'entrée), puis id. Le plus ancien reste, le plus récent bouge.
 * 3. Boucle : un élément en conflit reste s'il ne chevauche aucun élément déjà fixé (`settled`) ;
 *    sinon il va au point libre le plus proche (`nearestSlot`) : multiple de la grille, à au moins
 *    30 px de TOUS les autres éléments à leur position du moment (traités ou non, fixes compris)
 *    et des zones étrangères, en gardant sa zone. Pas de point dans le rayon : un membre de zone
 *    est retenu en place (`kept`) ; un élément hors zone est posé sous tout ce qui occupe sa
 *    colonne (`fallbackBelow`, toujours libre, compté dans la trace).
 * 4. Reprises : tant qu'un tour déplace quelque chose, on reprend les retenus (même ordre).
 *    Le compte `kept` final est celui qu'une 2e passe trouverait (`finalKept`) : un retenu dont
 *    tous les chevauchements touchent des éléments plus loin dans l'ordre n'est pas compté.
 *
 * Seuls les éléments déplacés sont calés sur la grille ; les autres gardent leur position exacte.
 *
 * Fin garantie, quelles que soient les valeurs : une grille de moins de 1 px compte pour
 * invalide (22) ; un élément à plus de 2^52 pas de grille de l'origine n'a pas de point libre
 * (repli hors zone, retenu dans une zone), car ses indices de grille ne seraient plus exacts.
 *
 * Écart 30 px à la pose, 0 à la détection : c'est la garantie du moteur (autoLayout.ts) et la
 * distance sous laquelle les zones de clic des poignées de lien se recouvrent ; l'écart entre
 * les deux seuils rend une 2e passe nulle et ne touche jamais une paire qui ne se chevauche pas.
 *
 * Zones : appartenance = zone la plus intérieure qui contient le centre en taille STOCKÉE, à la
 * position d'entrée (`innermostZoneOf`, règle de `layoutByZones`). Un membre déplacé tient dans
 * le cadre intérieur de sa zone (`zoneInnerFrame`) ; tout point retenu garde la même zone (un
 * élément hors zone n'entre jamais dans une zone, un membre n'en sort jamais). Zones « tenues »
 * (non obstacles) : la sienne et celles qui la recoupent en passant après elle dans l'ordre
 * « plus intérieure » ; toutes les autres sont étrangères (hors zone : toutes). Les zones et les
 * éléments fixes ne bougent jamais. `kept` compte élément par élément (le moteur, lui, compte les
 * membres d'une partition retenue entière).
 *
 * Temps de calcul (constat R1 de la relecture) : sur un tableau dense, le point libre est souvent
 * loin, et chaque recherche parcourt des centaines de rangées. À partir de 16 éléments en conflit,
 * une rangée de la grille lue souvent (16 fois) garde en mémoire les boîtes de sa bande, triées,
 * et les trous de leur réunion (`MemoRow`), par tranche de 16 384 px en x ; la mémoire suit chaque
 * pose. Une rangée ne coûte alors qu'une recherche dichotomique et les quelques trous voisins de
 * x0 : on lit les segments libres du plus proche au plus lointain, et on s'arrête dès que le
 * premier point possible du segment suivant est plus loin que le meilleur point trouvé. La mémoire
 * est tenue pour la plus petite hauteur en conflit, et pour les hauteurs que partagent au moins 16
 * éléments en conflit et au moins 1 sur 16 d'entre eux (4 au plus). Une autre hauteur lit la
 * mémoire de la plus grande hauteur inférieure, plus les boîtes dont le haut tombe dans la
 * différence (seaux de 128 px) : des cartes de hauteurs toutes différentes (hauteurs mesurées,
 * fiches, images) vont donc aussi vite que des cartes identiques. Les segments libres sont
 * exactement ceux du balayage direct (mêmes bornes, calculées par les mêmes opérations) : la
 * mémoire ne change que le temps, jamais le résultat. Une rangée peu lue, ou un élément plus haut
 * de 4 096 px que sa mémoire, garde le balayage direct.
 *
 * Garanties (tests/arrangeDeclutter.test.ts) : aucun chevauchement strict entre éléments non
 * retenus ; tout élément déplacé à au moins 30 px de tout autre élément et de toute zone
 * étrangère ; positions des déplacés multiples de la grille ; zone inchangée ; 2e passe sur le
 * résultat = 0 déplacement et même `kept` ; même résultat quel que soit l'ordre de l'entrée.
 *
 * Limite assumée : dans une grille de résultats dont les rangées se recouvrent, l'élément du
 * dessous part vers le trou libre le plus proche au lieu de pousser la grille (on ne bouge jamais
 * un élément sans chevauchement).
 */
import { zoneInnerFrame } from '@/lib/autoLayout'
import type { LayoutZone, Point } from '@/lib/autoLayout'
import type { ArrangeInput, ArrangeItem, ArrangeResult } from './types'
import { resolveScope, type ArrangeScope } from './scope'
import { centreOf, innermostZoneOf } from './zoneGrow'

/** Réglages de « Désencombrer » (spec du lot C §2.3). */
export const DECLUTTER = Object.freeze({
  /** Écart de pose (px) avec TOUT autre élément et avec les zones étrangères. */
  gap: 30,
  /** Grille (px) quand `input.grid` est absente ou invalide. */
  grid: 22,
  /**
   * Plus petite grille valide (px). En dessous, la recherche exacte, qui parcourt jusqu'à 2·R/g
   * rangées, prendrait des secondes, voire des heures (0,000 001 px : plus de 25 s pour 2 cartes).
   * Une telle grille n'a pas de sens à l'écran, et l'interface n'en passe jamais : on prend 22.
   */
  minGrid: 1,
  /** Rayon de recherche d'un point libre (px). */
  searchRadius: 4096,
  /** Aire (px²) à partir de laquelle un élément est « gros » : il reste, les autres s'écartent. */
  largeArea: 180_000
})

/** Déroulé d'un « Désencombrer » (tests, banc). */
export interface DeclutterTrace {
  /** Éléments rangeables en conflit au départ, dans l'ordre de maintien. */
  conflicts: string[]
  /** Éléments déplacés, triés par id. */
  movers: string[]
  /** Éléments retenus en place (compte `kept` du résultat), triés par id. */
  kept: string[]
  /**
   * Retenus à la fin des reprises, AVANT le contrôle « 2e passe » (triés par id). Contient `kept` ;
   * en plus : les retenus dont tous les chevauchements touchent des éléments plus loin dans l'ordre.
   */
  retained: string[]
  /** Éléments posés par le repli « sous la colonne » (aucun point libre dans le rayon), triés par id. */
  fallbacks: string[]
  /** Tours : 1 (boucle principale) + tours de reprise des retenus. */
  rounds: number
  /** Déplacement (distance euclidienne, px) de chaque élément déplacé. */
  disp: Map<string, number>
}

type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Grille valide : nombre fini d'au moins `DECLUTTER.minGrid` px (sinon null : on prend 22). */
function validGrid(value: unknown): number | null {
  return isFiniteNumber(value) && value >= DECLUTTER.minGrid ? value : null
}

/**
 * Borne des indices de grille parcourus par `nearestSlot`. Au-delà de 2^53, `k++` ne change plus
 * la valeur d'un nombre flottant et la recherche tournerait sans fin ; 2^52 garde de la marge.
 */
const INDEX_LIMIT = 2 ** 52

/** Zone valide : coordonnées finies, largeur et hauteur > 0 (comme `layoutByZones`). */
function validZone(zone: LayoutZone): boolean {
  return [zone.x, zone.y, zone.width, zone.height].every(isFiniteNumber) && zone.width > 0 && zone.height > 0
}

// ——— Index spatial modifiable (seaux de 512 px, comme ObstacleIndex d'autoLayout.ts) ———

const CELL = 512
/** Au-delà de ce nombre de seaux, un rectangle va dans la liste « large » (toujours renvoyée). */
const MAX_CELLS = 4096
const CELL_LIMIT = 2 ** 20 - 1
const KEY_STRIDE = 2 ** 21

function cellOf(value: number): number {
  return Math.min(CELL_LIMIT, Math.max(-CELL_LIMIT, Math.floor(value / CELL)))
}

/**
 * Boîtes à leur position COURANTE (tableaux partagés `xs`/`ys`, modifiés par `move`). `query`
 * rend un sur-ensemble des boîtes qui touchent le rectangle, sans doublon, dans un tampon
 * réutilisé (ne pas appeler `query` pendant qu'on parcourt son résultat).
 */
class SpatialIndex {
  private readonly cells = new Map<number, number[]>()
  private readonly wide: number[] = []
  private readonly isWide: boolean[] = []
  private readonly marks: Uint32Array
  private stamp = 0
  private readonly found: number[] = []

  constructor(
    private readonly xs: Float64Array,
    private readonly ys: Float64Array,
    private readonly ws: Float64Array,
    private readonly hs: Float64Array
  ) {
    const n = xs.length
    this.marks = new Uint32Array(n)
    for (let i = 0; i < n; i++) {
      // « Large » selon la taille seule : le reste quelle que soit la position.
      const wide = (Math.ceil(ws[i] / CELL) + 1) * (Math.ceil(hs[i] / CELL) + 1) > MAX_CELLS
      this.isWide.push(wide)
      if (wide) this.wide.push(i)
      else this.link(i, true)
    }
  }

  private link(i: number, add: boolean): void {
    const x0 = cellOf(this.xs[i])
    const x1 = cellOf(this.xs[i] + this.ws[i])
    const y0 = cellOf(this.ys[i])
    const y1 = cellOf(this.ys[i] + this.hs[i])
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const key = bx * KEY_STRIDE + by
        const list = this.cells.get(key)
        if (add) {
          if (list) list.push(i)
          else this.cells.set(key, [i])
        } else if (list) {
          const k = list.indexOf(i)
          if (k >= 0) {
            list[k] = list[list.length - 1]
            list.pop()
          }
        }
      }
    }
  }

  move(i: number, x: number, y: number): void {
    if (!this.isWide[i]) this.link(i, false)
    this.xs[i] = x
    this.ys[i] = y
    if (!this.isWide[i]) this.link(i, true)
  }

  query(x0: number, y0: number, x1: number, y1: number): number[] {
    const out = this.found
    out.length = 0
    const cx0 = cellOf(x0)
    const cx1 = cellOf(x1)
    const cy0 = cellOf(y0)
    const cy1 = cellOf(y1)
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > MAX_CELLS) {
      for (let i = 0; i < this.xs.length; i++) out.push(i)
      return out
    }
    const stamp = ++this.stamp
    for (const i of this.wide) {
      this.marks[i] = stamp
      out.push(i)
    }
    for (let bx = cx0; bx <= cx1; bx++) {
      for (let by = cy0; by <= cy1; by++) {
        const list = this.cells.get(bx * KEY_STRIDE + by)
        if (!list) continue
        for (const i of list) {
          if (this.marks[i] === stamp) continue
          this.marks[i] = stamp
          out.push(i)
        }
      }
    }
    return out
  }
}

// ——— Mémoire des rangées (temps de calcul seulement : mêmes segments libres) ———

/** Une hauteur de calcul est mémorisée quand au moins ce nombre d'éléments en conflit la partagent… */
const MEMO_MIN = 16
/**
 * … et au moins 1 sur MEMO_SHARE d'entre eux. Sur un tableau large aux hauteurs variées, quatre
 * hauteurs à peine plus fréquentes que les autres coûtaient plus qu'elles ne rapportaient : chaque
 * mémoire est mise à jour à chaque pose, et ses rangées sont construites à part.
 */
const MEMO_SHARE = 16
/** Hauteurs fréquentes mémorisées au plus (les plus fréquentes) : chaque pose met à jour toutes les mémoires. */
const MEMO_MAX = 4

/** Largeur (px) d'une tranche de la mémoire (voir `MemoRow`). */
const CHUNK = 16384

/**
 * Rangée de grille k (Y = k·g) d'une tranche, pour les éléments de hauteur h. `a`, `b`, `id` : les
 * boîtes qui touchent la tranche élargie (voir `chunkLo`/`chunkHi`) et dont la bande verticale
 * contient la rangée (test exact de `nearestSlot`), triées par `a = x − G`, avec `b = x + w + G`.
 * `gp`/`gq` : les trous [gp, gq] de la réunion des intervalles ouverts ]a, b[, de gauche à droite
 * (le premier commence à −∞, le dernier finit à +∞), recalculés à la lecture quand une pose a
 * changé la rangée (`dirty`).
 *
 * Pour un élément de largeur w, ]a − w, b[ est l'intervalle interdit de la boîte (mêmes calculs
 * que le balayage direct : x − G − w). Les segments libres de la rangée sont alors exactement les
 * [gp, gq − w] où gq − w ≥ gp : les bornes sont les mêmes nombres que celles du balayage direct.
 * Dans une tranche, la réunion est exacte de chunkLo + G à chunkHi − G, ce qui couvre largement
 * [lo, hi + w] de toute recherche partie de la tranche ; au-delà, les bornes tronquées (±∞) ne
 * changent pas les segments découpés dans [lo, hi].
 */
interface MemoRow {
  a: number[]
  b: number[]
  id: number[]
  gp: number[]
  gq: number[]
  gaps: number
  dirty: boolean
}

interface Memo {
  h: number
  /** Tranche c (x0 dans [c·CHUNK, (c + 1)·CHUNK[) → rangée k → données. */
  chunks: Map<number, Map<number, MemoRow>>
  /** Tranche c → rangée k → lectures directes déjà faites (la rangée est mémorisée à la MEMO_HITS-ième). */
  hits: Map<number, Map<number, number>>
}

/** Seau des hauts de boîte : `a = x − G`, `b = x + w + G` triés par a ; `span` ≥ tout b − a. */
interface Bucket {
  a: number[]
  b: number[]
  id: number[]
  span: number
}

/**
 * Hauteur (px) d'un seau des hauts de boîte. Fixe, et non le pas de grille : une grille fine
 * multiplierait les seaux à lire pour un même écart de hauteur.
 */
const TOP_BUCKET = 128

/** Au-delà de cet écart (px) entre h et sa mémoire (plus de 32 seaux à lire par segment), balayage direct. */
const TOPS_SPAN = 4096

/** Lectures directes d'une rangée avant de la mémoriser. */
const MEMO_HITS = 16

/** Trous de la réunion des ]a, b[ de la rangée, sans la boîte `skip` (−1 : toutes), dans P/Q. */
function fillGaps(r: MemoRow, skip: number, P: number[], Q: number[]): number {
  let count = 0
  let cursor = -Infinity
  const len = r.a.length
  for (let k = 0; k < len; k++) {
    if (r.id[k] === skip) continue
    const a = r.a[k]
    if (a >= cursor) {
      P[count] = cursor
      Q[count] = a
      count++
    }
    const b = r.b[k]
    if (b > cursor) cursor = b
  }
  P[count] = cursor
  Q[count] = Infinity
  return count + 1
}

/** Insère ]a, b[ dans A/B (m intervalles triés par a) ; rend m + 1. */
function insertSorted(A: number[], B: number[], m: number, a: number, b: number): number {
  let p = m
  while (p > 0 && A[p - 1] > a) {
    A[p] = A[p - 1]
    B[p] = B[p - 1]
    p--
  }
  A[p] = a
  B[p] = b
  return m + 1
}

/** Premier indice de A (trié) dont la valeur est ≥ v. */
function lowerBound(A: number[], v: number): number {
  let lo = 0
  let hi = A.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (A[mid] < v) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Rang de direction du départage, ordre de `clearWithIndex` : 0 bas, 1 droite, 2 haut, 3 gauche. */
function dirRank(dx: number, dy: number): number {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (dy > 0 && ay >= ax) return 0
  if (dx > 0 && ax >= ay) return 1
  if (dy < 0 && ay >= ax) return 2
  return 3
}

/** Meilleur point d'une recherche (réutilisé d'une recherche à l'autre). */
interface Slot {
  has: boolean
  x: number
  y: number
  d2: number
  dir: number
}

/** Le candidat (x, y, d2, dir) bat-il `best` ? Clé (d², direction, Y, X). */
function beats(x: number, y: number, d2: number, dir: number, best: Slot): boolean {
  if (!best.has) return true
  if (d2 !== best.d2) return d2 < best.d2
  if (dir !== best.dir) return dir < best.dir
  if (y !== best.y) return y < best.y
  return x < best.x
}

/**
 * « Désencombrer » avec son déroulé. `scope` (défaut : `resolveScope(input)`) et `grid` (défaut :
 * `input.grid` valide, sinon 22) sont ceux de l'aiguillage (index.ts). Grille valide : nombre fini
 * d'au moins 1 px (`DECLUTTER.minGrid`) ; l'aiguillage accepte toute grille > 0, d'où ce 2e tri.
 */
export function declutterTrace(
  input: ArrangeInput,
  scope: ArrangeScope = resolveScope(input),
  grid?: number
): { result: ArrangeResult; trace: DeclutterTrace } {
  const trace: DeclutterTrace = { conflicts: [], movers: [], kept: [], retained: [], fallbacks: [], rounds: 0, disp: new Map() }
  if (scope.pool.length < 2) {
    return { result: { kind: 'nothing', reason: scope.hiddenCount > 0 ? 'filtered' : 'tooFew' }, trace }
  }
  const g = validGrid(grid) ?? validGrid(input.grid) ?? DECLUTTER.grid
  const G = DECLUTTER.gap
  const R = DECLUTTER.searchRadius
  const R2 = R * R
  const poolIds = new Set(scope.pool.map((item) => item.id))

  // Éléments : 1re occurrence d'un id ; zones (masquées comprises, taille stockée) ; boîtes à
  // géométrie finie (les autres sont ignorées : ni déplacées, ni obstacles).
  const seen = new Set<string>()
  const zones: LayoutZone[] = []
  const list: ArrangeItem[] = []
  for (const item of Array.isArray(input.items) ? input.items : []) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    seen.add(item.id)
    if (item.kind === 'group') {
      const zone: LayoutZone = { id: item.id, x: item.x, y: item.y, width: item.storedWidth, height: item.storedHeight }
      if (validZone(zone)) zones.push(zone)
      continue
    }
    if (![item.x, item.y, item.width, item.height].every(isFiniteNumber)) continue
    list.push(item)
  }
  list.sort((a, b) => cmp(a.id, b.id))
  zones.sort((a, b) => cmp(a.id, b.id))

  const n = list.length
  const X = new Float64Array(n)
  const Y = new Float64Array(n)
  const W = new Float64Array(n)
  const H = new Float64Array(n)
  const movable = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const item = list[i]
    X[i] = item.x
    Y[i] = item.y
    // Tailles de calcul BRUTES ; une taille ≤ 0 compte pour 1.
    W[i] = item.width > 0 ? item.width : 1
    H[i] = item.height > 0 ? item.height : 1
    movable[i] = poolIds.has(item.id) ? 1 : 0
  }
  const X0 = Float64Array.from(X)
  const Y0 = Float64Array.from(Y)

  // ——— 1. Détection : balayage trié en x, chevauchement strict ———
  const conflict = new Uint8Array(n)
  const byX = Array.from({ length: n }, (_, i) => i).sort((a, b) => cmp(X[a], X[b]) || a - b)
  const active: number[] = []
  for (const a of byX) {
    let k = 0
    for (const b of active) if (X[b] + W[b] > X[a]) active[k++] = b
    active.length = k
    for (const b of active) {
      if (!movable[a] && !movable[b]) continue
      if (Y[a] < Y[b] + H[b] && Y[b] < Y[a] + H[a]) {
        if (movable[a]) conflict[a] = 1
        if (movable[b]) conflict[b] = 1
      }
    }
    active.push(a)
  }

  // ——— 2. Ordre de maintien ———
  const isLarge = (i: number): boolean => W[i] * H[i] >= DECLUTTER.largeArea
  const ageOf = (i: number): number => {
    const c = list[i].createdAt
    return isFiniteNumber(c) && c > 0 ? c : 0
  }
  const order: number[] = []
  for (let i = 0; i < n; i++) if (conflict[i]) order.push(i)
  order.sort((a, b) => {
    const la = isLarge(a)
    const lb = isLarge(b)
    if (la !== lb) return la ? -1 : 1
    return cmp(ageOf(a), ageOf(b)) || cmp(Y0[a], Y0[b]) || cmp(X0[a], X0[b]) || cmp(list[a].id, list[b].id)
  })
  trace.conflicts = order.map((i) => list[i].id)
  const finish = (moves: Arranged['moves'], keptIds: string[]): { result: ArrangeResult; trace: DeclutterTrace } => {
    const scopeIds = [...moves.map((move) => move.id), ...keptIds].sort(cmp)
    return {
      result: { kind: 'arranged', moves, kept: keptIds.length, scopeIds, selection: scope.selection, declutter: true },
      trace
    }
  }
  if (order.length === 0) return finish([], [])

  // ——— Zones : clé d'appartenance à la position d'entrée, zones étrangères, cadres ———
  const zoneById = new Map<string, LayoutZone>(zones.map((zone) => [zone.id, zone]))
  const zoneKey: string[] = new Array<string>(n).fill('')
  if (zones.length > 0) for (const i of order) zoneKey[i] = innermostZoneOf(centreOf(list[i], { x: X0[i], y: Y0[i] }), zones)
  const areaOf = (zone: LayoutZone): number => zone.width * zone.height
  /** `outer` passe-t-elle après `inner` dans l'ordre « plus intérieure » (aire, puis id) ? */
  const ranksOutside = (outer: LayoutZone, inner: LayoutZone): boolean =>
    areaOf(outer) > areaOf(inner) || (areaOf(outer) === areaOf(inner) && outer.id > inner.id)
  const intersects = (a: LayoutZone, b: LayoutZone): boolean =>
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  const foreignCache = new Map<string, LayoutZone[]>()
  /** Zones obstacles d'un élément de clé `key` (même règle que `layoutByZones`). */
  const foreignOf = (key: string): LayoutZone[] => {
    const cached = foreignCache.get(key)
    if (cached) return cached
    const own = key === '' ? undefined : zoneById.get(key)
    const out = zones.filter((zone) => !(own && (zone.id === own.id || (intersects(zone, own) && ranksOutside(zone, own)))))
    foreignCache.set(key, out)
    return out
  }

  const index = new SpatialIndex(X, Y, W, H)

  /** i chevauche-t-il (strict) une autre boîte, parmi celles marquées dans `among` si fourni ? */
  const overlaps = (i: number, among: Uint8Array | null): boolean => {
    const x = X[i]
    const y = Y[i]
    const w = W[i]
    const h = H[i]
    for (const j of index.query(x, y, x + w, y + h)) {
      if (j === i || (among !== null && among[j] === 0)) continue
      if (x < X[j] + W[j] && X[j] < x + w && y < Y[j] + H[j] && Y[j] < y + h) return true
    }
    return false
  }

  // ——— Mémoire des rangées (au moins MEMO_MIN éléments en conflit) : hauteurs fréquentes, et la
  // plus petite hauteur en conflit (`hBase`, créée au besoin) pour les autres ———
  const useMemo = order.length >= MEMO_MIN
  const memos: Memo[] = []
  const memoOf = new Map<number, Memo>()
  const addMemo = (h: number): Memo => {
    const memo: Memo = { h, chunks: new Map(), hits: new Map() }
    memos.push(memo)
    memoOf.set(h, memo)
    return memo
  }
  let hBase = 0
  if (useMemo) {
    const counts = new Map<number, number>()
    hBase = Infinity
    for (const i of order) {
      counts.set(H[i], (counts.get(H[i]) ?? 0) + 1)
      if (H[i] < hBase) hBase = H[i]
    }
    const frequent = [...counts].filter(([, count]) => count >= MEMO_MIN && count * MEMO_SHARE >= order.length)
    frequent.sort((p, q) => q[1] - p[1] || p[0] - q[0])
    for (const [h] of frequent.slice(0, MEMO_MAX)) addMemo(h)
  }
  /**
   * Plus grande hauteur mémorisée ≤ h (au moins `hBase` : tout élément en conflit est au moins aussi
   * haut) ; null : balayage direct (trop de seaux à lire).
   */
  const memoFor = (h: number): Memo | null => {
    if (!useMemo || h < hBase) return null
    let hq = hBase
    for (const memo of memos) if (memo.h <= h && memo.h > hq) hq = memo.h
    if (h - hq > TOPS_SPAN) return null
    return memoOf.get(hq) ?? addMemo(hq)
  }

  // Seaux des hauts de boîte (Y − G, par tranches de TOP_BUCKET px), triés par a = X − G : les
  // boîtes dont le haut tombe entre la rangée + h_q et la rangée + h (bande d'un élément plus haut
  // que sa mémoire).
  let tops: Map<number, Bucket> | null = null
  const topKey = (j: number): number => Math.floor((Y[j] - G) / TOP_BUCKET)
  const topInsert = (j: number): void => {
    const key = topKey(j)
    let bucket = tops!.get(key)
    if (bucket === undefined) {
      bucket = { a: [], b: [], id: [], span: 0 }
      tops!.set(key, bucket)
    }
    const a = X[j] - G
    const b = X[j] + W[j] + G
    let lo = 0
    let hi = bucket.a.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (bucket.a[mid] <= a) lo = mid + 1
      else hi = mid
    }
    bucket.a.splice(lo, 0, a)
    bucket.b.splice(lo, 0, b)
    bucket.id.splice(lo, 0, j)
    if (b - a > bucket.span) bucket.span = b - a
  }
  const topRemove = (j: number): void => {
    const bucket = tops!.get(topKey(j))
    if (bucket === undefined) return
    const k = bucket.id.indexOf(j)
    if (k < 0) return
    bucket.a.splice(k, 1)
    bucket.b.splice(k, 1)
    bucket.id.splice(k, 1)
  }
  const topsReady = (): Map<number, Bucket> => {
    if (tops === null) {
      tops = new Map()
      for (let j = 0; j < n; j++) topInsert(j)
    }
    return tops
  }
  // Tranches : une recherche partie de x0 dans [c·CHUNK, (c + 1)·CHUNK[ lit les rangées de la
  // tranche c, qui gardent toutes les boîtes touchant [chunkLo(c), chunkHi(c)] : tout ce qui peut
  // toucher [lo − G, hi + w + G], avec 64 px de marge (et une marge relative pour les grandes
  // coordonnées, où les arrondis dépassent le pixel).
  let wMax = 0
  for (const i of order) if (W[i] > wMax) wMax = W[i]
  const chunkMargin = (c: number): number => R + G + 64 + Math.abs(c * CHUNK) * 1e-9
  const chunkLo = (c: number): number => c * CHUNK - chunkMargin(c)
  const chunkHi = (c: number): number => (c + 1) * CHUNK + wMax + chunkMargin(c)
  const inChunk = (j: number, c: number): boolean => X[j] < chunkHi(c) && X[j] + W[j] > chunkLo(c)

  /** Rangée k de la tranche c, construite à la 1re lecture, trous à jour. */
  const memoRow = (memo: Memo, rows: Map<number, MemoRow>, c: number, k: number): MemoRow => {
    let r = rows.get(k)
    if (r === undefined) {
      const h = memo.h
      const row = k * g
      // Requête élargie d'un pixel (et plus aux grandes coordonnées) : sur-ensemble sûr ; le test
      // exact suit.
      const m = 1 + Math.abs(row) * 1e-9
      const ids: number[] = []
      for (const j of index.query(chunkLo(c), row - G - m, chunkHi(c), row + h + G + m)) {
        if (inChunk(j, c) && Y[j] - G < row + h && row < Y[j] + H[j] + G) ids.push(j)
      }
      ids.sort((p, q) => cmp(X[p] - G, X[q] - G) || p - q)
      r = { a: ids.map((j) => X[j] - G), b: ids.map((j) => X[j] + W[j] + G), id: ids, gp: [], gq: [], gaps: 0, dirty: true }
      rows.set(k, r)
    }
    if (r.dirty) {
      r.gaps = fillGaps(r, -1, r.gp, r.gq)
      r.dirty = false
    }
    return r
  }

  /** Rangées DÉJÀ mémorisées (toutes tranches) qui contiennent la boîte j à sa position courante. */
  const memoRowsOf = (memo: Memo, j: number, visit: (r: MemoRow) => void): void => {
    const h = memo.h
    const top = Y[j] - G
    const bottom = Y[j] + H[j] + G
    const k0 = Math.floor((top - h) / g) - 1
    const k1 = Math.ceil(bottom / g) + 1
    for (const [c, rows] of memo.chunks) {
      if (rows.size === 0 || !inChunk(j, c)) continue
      if (Math.abs(k0) < INDEX_LIMIT && Math.abs(k1) < INDEX_LIMIT && k1 - k0 <= rows.size) {
        for (let k = k0; k <= k1; k++) {
          const r = rows.get(k)
          if (r === undefined) continue
          const row = k * g
          if (top < row + h && row < bottom) visit(r)
        }
        continue
      }
      for (const [k, r] of rows) {
        const row = k * g
        if (top < row + h && row < bottom) visit(r)
      }
    }
  }

  let memoJ = 0
  const memoRemove = (r: MemoRow): void => {
    const j = memoJ
    const a = X[j] - G
    let lo = 0
    let hi = r.a.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (r.a[mid] < a) lo = mid + 1
      else hi = mid
    }
    let k = lo
    while (k < r.a.length && r.a[k] === a && r.id[k] !== j) k++
    if (!(k < r.a.length && r.id[k] === j)) k = r.id.indexOf(j)
    if (k < 0) return
    r.a.splice(k, 1)
    r.b.splice(k, 1)
    r.id.splice(k, 1)
    r.dirty = true
  }
  const memoInsert = (r: MemoRow): void => {
    const j = memoJ
    const a = X[j] - G
    let lo = 0
    let hi = r.a.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (r.a[mid] <= a) lo = mid + 1
      else hi = mid
    }
    r.a.splice(lo, 0, a)
    r.b.splice(lo, 0, X[j] + W[j] + G)
    r.id.splice(lo, 0, j)
    r.dirty = true
  }

  // Tampons réutilisés de nearestSlot : intervalles d'une rangée (balayage direct), trous sans
  // l'élément cherché (mémoire), zones étrangères d'une rangée (mémoire).
  const ivA: number[] = []
  const ivB: number[] = []
  const perm: number[] = []
  const tmpP: number[] = []
  const tmpQ: number[] = []
  const zA: number[] = []
  const zB: number[] = []
  const xA: number[] = []
  const xB: number[] = []
  const rb: Bucket[] = []
  const best: Slot = { has: false, x: 0, y: 0, d2: 0, dir: 0 }

  /**
   * Point de grille (X, Y) le plus proche de la position courante (distance euclidienne, rayon R),
   * où le rectangle de calcul est à ≥ G de toutes les autres boîtes à leur position courante et
   * des zones étrangères, dans le cadre intérieur de sa zone, en gardant sa zone. Parcours exact
   * par rangées d'écart vertical croissant (le bas d'abord à égalité), intervalles interdits
   * fusionnés ; départage (d², direction bas < droite < haut < gauche, Y, X). null sinon.
   */
  const nearestSlot = (i: number): Point | null => {
    const item = list[i]
    const w = W[i]
    const h = H[i]
    const x0 = X[i]
    const y0 = Y[i]
    const key = zoneKey[i]
    // Coordonnées démesurées (fichier importé, pair : seule leur finitude est contrôlée) : les
    // indices parcourus, au plus (|x0| + R) / g et (|y0| + R) / g, ne seraient plus des entiers
    // exacts. Aucun point : repli sous la colonne hors zone, retenu dans une zone.
    if (!((Math.abs(x0) + R) / g < INDEX_LIMIT && (Math.abs(y0) + R) / g < INDEX_LIMIT)) return null
    let kxMin = -Infinity
    let kxMax = Infinity
    let kyMin = -Infinity
    let kyMax = Infinity
    if (key !== '') {
      const frame = zoneInnerFrame(zoneById.get(key)!)
      if (!(w <= frame.width && h <= frame.height)) return null
      kxMin = Math.ceil(frame.x / g)
      kxMax = Math.floor((frame.x + frame.width - w) / g)
      kyMin = Math.ceil(frame.y / g)
      kyMax = Math.floor((frame.y + frame.height - h) / g)
      if (kxMin > kxMax || kyMin > kyMax) return null
    }
    const xMin = kxMin * g
    const xMax = kxMax * g
    const foreign = foreignOf(key)
    const checkZone = zones.length > 0
    // Mémoire de hauteur hq ≤ h ; si hq < h, les boîtes dont le haut tombe entre la rangée + hq
    // et la rangée + h sont lues dans les seaux (`tq`). Les indices de seau parcourus doivent
    // rester des entiers exacts (hauteur démesurée d'un fichier importé : au-delà de 2^53, `kk++`
    // ne changerait plus rien et la boucle ne finirait jamais) ; sinon, balayage direct.
    let memo = memoFor(h)
    if (memo !== null && memo.h < h && !((Math.abs(y0) + R + h) / TOP_BUCKET < INDEX_LIMIT)) memo = null
    const hq = memo !== null ? memo.h : h
    const tq = hq < h
    if (tq) topsReady()
    // Tranche de x0 et ses rangées mémorisées (la tranche n'est créée qu'à sa 1re rangée : chaque
    // pose parcourt les tranches existantes).
    const chunk = Math.floor(x0 / CHUNK)
    let chunkRows: Map<number, MemoRow> | undefined
    let chunkHits: Map<number, number> | undefined
    if (memo !== null) {
      chunkRows = memo.chunks.get(chunk)
      chunkHits = memo.hits.get(chunk)
      if (chunkHits === undefined) {
        chunkHits = new Map()
        memo.hits.set(chunk, chunkHits)
      }
    }
    const c = Math.ceil(x0 / g)
    best.has = false
    let row = 0
    let dy = 0
    let dy2 = 0
    let zc = 0
    let rbc = 0
    let rowLow = 0
    let rowHigh = 0

    /** Points de grille du segment libre fermé [s, e], par |X − x0| croissant. */
    const scan = (s: number, e: number): void => {
      const ka = Math.ceil(s / g)
      const kb = Math.floor(e / g)
      if (ka > kb) return
      let kr = Math.max(ka, c)
      let kl = Math.min(kb, c - 1)
      for (;;) {
        const rOk = kr <= kb
        const lOk = kl >= ka
        if (!rOk && !lOk) break
        let col: number
        if (rOk && (!lOk || kr * g - x0 <= x0 - kl * g)) {
          col = kr * g
          kr++
        } else {
          col = kl * g
          kl--
        }
        const dx = col - x0
        const d2 = dx * dx + dy2
        if (best.has ? d2 > best.d2 : d2 > R2) break
        if (checkZone && innermostZoneOf(centreOf(item, { x: col, y: row }), zones) !== key) continue
        const dir = dirRank(dx, dy)
        if (beats(col, row, d2, dir, best)) {
          best.has = true
          best.x = col
          best.y = row
          best.d2 = d2
          best.dir = dir
        }
      }
    }

    /**
     * Segment libre [s, e] des boîtes de la mémoire, moins les intervalles de la rangée qu'elle
     * ne contient pas : zones étrangères (zA/zB) et boîtes dont le haut tombe entre la rangée + hq
     * et la rangée + h (seaux `rb`, test exact de la bande), triés par a dans xA/xB. Mêmes
     * segments que le balayage direct (même algorithme de fusion sur [s, e]).
     */
    const component = (s: number, e: number): void => {
      if (zc === 0 && rbc === 0) {
        scan(s, e)
        return
      }
      let m = 0
      for (let k = 0; k < zc; k++) {
        const a = zA[k]
        const b = zB[k]
        if (a < e && b > s) m = insertSorted(xA, xB, m, a, b)
      }
      for (let q = 0; q < rbc; q++) {
        const bucket = rb[q]
        const lim = s - bucket.span
        // b ≤ a + span : une boîte dont le a est sous s − span ne touche pas [s, e] (marge d'arrondi).
        for (let k = lowerBound(bucket.a, lim - (Math.abs(lim) + bucket.span) * 1e-9 - 1e-9); k < bucket.a.length; k++) {
          const a = bucket.a[k] - w
          if (a >= e) break
          const b = bucket.b[k]
          if (!(b > s)) continue
          const j = bucket.id[k]
          if (j === i) continue
          const top = Y[j] - G
          if (top >= rowLow && top < rowHigh && row < Y[j] + H[j] + G) m = insertSorted(xA, xB, m, a, b)
        }
      }
      let cursor = s
      for (let k = 0; k <= m && cursor <= e; k++) {
        let ss: number
        let ee: number
        if (k < m) {
          const a = xA[k]
          const b = xB[k]
          ss = cursor
          ee = Math.min(a, e)
          if (b > cursor) cursor = b
          if (a < ss) continue
        } else {
          ss = cursor
          ee = e
        }
        scan(ss, ee)
      }
    }

    const start = Math.ceil(y0 / g)
    let jd = Math.max(start, kyMin)
    let ju = Math.min(start - 1, kyMax)
    for (;;) {
      const yd = jd * g
      const yu = ju * g
      const downOk = jd <= kyMax && yd - y0 <= R
      const upOk = ju >= kyMin && y0 - yu <= R
      if (!downOk && !upOk) break
      let k: number
      if (downOk && (!upOk || yd - y0 <= y0 - yu)) {
        row = yd
        k = jd
        jd++
      } else {
        row = yu
        k = ju
        ju--
      }
      dy = row - y0
      dy2 = dy * dy
      if (best.has && dy2 > best.d2) break
      const limit2 = best.has ? best.d2 : R2
      if (dy2 > limit2) continue
      const half = Math.sqrt(limit2 - dy2) + 1e-6
      const lo = Math.max(xMin, x0 - half)
      const hi = Math.min(xMax, x0 + half)
      if (lo > hi) continue

      // Rangée lue par la mémoire si elle y est déjà, ou à sa MEMO_HITS-ième lecture : une rangée
      // lue peu de fois (tableau clairsemé) coûte moins en balayage direct.
      let viaMemo = false
      if (memo !== null) {
        if (chunkRows !== undefined && chunkRows.has(k)) viaMemo = true
        else {
          const hits = (chunkHits!.get(k) ?? 0) + 1
          chunkHits!.set(k, hits)
          viaMemo = hits >= MEMO_HITS
        }
      }
      if (!viaMemo) {
        // Balayage direct : intervalles ouverts interdits pour X dans cette rangée.
        let count = 0
        for (const j of index.query(lo - G, row - G, hi + w + G, row + h + G)) {
          if (j === i) continue
          const oy = Y[j]
          if (!(oy - G < row + h && row < oy + H[j] + G)) continue
          const a = X[j] - G - w
          const b = X[j] + W[j] + G
          if (a < hi && b > lo) {
            ivA[count] = a
            ivB[count] = b
            count++
          }
        }
        for (const zone of foreign) {
          if (!(zone.y - G < row + h && row < zone.y + zone.height + G)) continue
          const a = zone.x - G - w
          const b = zone.x + zone.width + G
          if (a < hi && b > lo) {
            ivA[count] = a
            ivB[count] = b
            count++
          }
        }
        perm.length = count
        for (let p = 0; p < count; p++) perm[p] = p
        perm.sort((p, q) => cmp(ivA[p], ivA[q]))

        // Segments libres (fermés) [s, e], parcourus de gauche à droite.
        let cursor = lo
        for (let p = 0; p <= count && cursor <= hi; p++) {
          let s: number
          let e: number
          if (p < count) {
            const a = ivA[perm[p]]
            const b = ivB[perm[p]]
            s = cursor
            e = Math.min(a, hi)
            if (b > cursor) cursor = b
            if (a < s) continue
          } else {
            s = cursor
            e = hi
          }
          scan(s, e)
        }
        continue
      }

      // Mémoire : trous de la rangée (sans l'élément cherché s'il est dans la bande).
      if (chunkRows === undefined) {
        chunkRows = new Map()
        memo!.chunks.set(chunk, chunkRows)
      }
      const r = memoRow(memo!, chunkRows, chunk, k)
      let P = r.gp
      let Q = r.gq
      let cnt = r.gaps
      if (y0 - G < row + hq && row < y0 + h + G) {
        cnt = fillGaps(r, i, tmpP, tmpQ)
        P = tmpP
        Q = tmpQ
      }
      // Zones étrangères de la rangée, triées par a.
      zc = 0
      for (const zone of foreign) {
        if (!(zone.y - G < row + h && row < zone.y + zone.height + G)) continue
        const a = zone.x - G - w
        const b = zone.x + zone.width + G
        if (a < hi && b > lo) zc = insertSorted(zA, zB, zc, a, b)
      }
      // Seaux des hauts de boîte entre la rangée + hq et la rangée + h (marge d'un seau).
      rbc = 0
      if (tq) {
        rowLow = row + hq
        rowHigh = row + h
        const last = Math.floor(rowHigh / TOP_BUCKET) + 1
        for (let kk = Math.floor(rowLow / TOP_BUCKET) - 1; kk <= last; kk++) {
          const bucket = tops!.get(kk)
          if (bucket !== undefined && bucket.a.length > 0) rb[rbc++] = bucket
        }
      }
      // t0 : dernier trou qui commence en x0 ou avant (P[0] = −∞).
      let t0 = 0
      let u = cnt - 1
      while (t0 < u) {
        const mid = (t0 + u + 1) >> 1
        if (P[mid] <= x0) t0 = mid
        else u = mid - 1
      }
      // Vers la droite : segments [max(P, lo), min(Q − w, hi)] de x croissant ; arrêt quand le
      // premier point de grille possible (X ≥ x0) est plus loin que le meilleur.
      for (let t = t0; t < cnt; t++) {
        const p = P[t]
        const s = p > lo ? p : lo
        if (s > hi) break
        const ew = Q[t] - w
        if (ew < p) continue
        const e = Math.min(ew, hi)
        if (s > e) continue
        const dxs = Math.ceil(s / g) * g - x0
        if (dxs >= 0) {
          const d2s = dxs * dxs + dy2
          if (best.has ? d2s > best.d2 : d2s > R2) break
        }
        component(s, e)
      }
      // Vers la gauche : même chose, de x décroissant (X ≤ x0).
      for (let t = t0 - 1; t >= 0; t--) {
        const ew = Q[t] - w
        if (ew < lo) break
        const p = P[t]
        if (ew < p) continue
        const e = Math.min(ew, hi)
        const s = p > lo ? p : lo
        if (s > e) continue
        const dxe = Math.floor(e / g) * g - x0
        if (dxe <= 0) {
          const d2e = dxe * dxe + dy2
          if (best.has ? d2e > best.d2 : d2e > R2) break
        }
        component(s, e)
      }
    }
    return best.has ? { x: best.x, y: best.y } : null
  }

  /**
   * Repli hors zone (aucun point dans le rayon) : X = x arrondi sur la grille ; Y sous tout ce
   * qui occupe la colonne (boîtes et zones à moins de G de la bande qui contient le rectangle et
   * le centre), + G, calé sur la grille. Toujours libre ; le centre n'est dans aucune zone.
   */
  const fallbackBelow = (i: number): Point => {
    const col = Math.round(X[i] / g) * g
    const centre = centreOf(list[i], { x: 0, y: 0 })
    const left = col + Math.min(0, centre.x)
    const right = col + Math.max(W[i], centre.x)
    let bottom = -Infinity
    for (let j = 0; j < n; j++) {
      if (j !== i && X[j] - G < right && left < X[j] + W[j] + G) bottom = Math.max(bottom, Y[j] + H[j])
    }
    for (const zone of zones) {
      if (zone.x - G < right && left < zone.x + zone.width + G) bottom = Math.max(bottom, zone.y + zone.height)
    }
    const top = Math.max(Y[i], bottom + G - Math.min(0, centre.y))
    return { x: col, y: Math.ceil(top / g) * g }
  }

  // ——— 3. Boucle principale ———
  const settled = new Uint8Array(n)
  for (let i = 0; i < n; i++) settled[i] = movable[i] === 1 && conflict[i] === 1 ? 0 : 1
  const kept = new Uint8Array(n)
  const moved = new Uint8Array(n)
  const viaFallback = new Uint8Array(n)
  let keptList: number[] = []
  let movedAny = false
  const place = (i: number, p: Point): void => {
    memoJ = i
    for (const memo of memos) memoRowsOf(memo, i, memoRemove)
    if (tops !== null) topRemove(i)
    index.move(i, p.x, p.y)
    for (const memo of memos) memoRowsOf(memo, i, memoInsert)
    if (tops !== null) topInsert(i)
    moved[i] = 1
    movedAny = true
  }
  for (const i of order) {
    if (!overlaps(i, settled)) {
      settled[i] = 1
      continue
    }
    let p = nearestSlot(i)
    if (p === null && zoneKey[i] === '') {
      p = fallbackBelow(i)
      viaFallback[i] = 1
    }
    if (p !== null) place(i, p)
    else {
      kept[i] = 1
      keptList.push(i)
    }
    settled[i] = 1
  }

  // ——— 4. Reprises des retenus, tant qu'un tour déplace quelque chose ———
  let rounds = 1
  while (movedAny && keptList.length > 0) {
    movedAny = false
    rounds++
    for (const i of keptList) {
      if (!overlaps(i, null)) {
        kept[i] = 0
        continue
      }
      const p = nearestSlot(i)
      if (p !== null) {
        place(i, p)
        kept[i] = 0
      }
    }
    keptList = keptList.filter((i) => kept[i] === 1)
  }
  trace.rounds = rounds
  trace.retained = keptList.map((i) => list[i].id).sort(cmp)

  // `kept` final : ce que retiendrait une 2e passe sur ce résultat (mêmes chevauchements, même
  // ordre, rien ne bouge), pour qu'elle rende le même compte.
  const pending = order.filter((i) => moved[i] === 0 && overlaps(i, null))
  const settled2 = new Uint8Array(n).fill(1)
  for (const i of pending) settled2[i] = 0
  const finalKept: string[] = []
  for (const i of pending) {
    if (overlaps(i, settled2)) finalKept.push(list[i].id)
    settled2[i] = 1
  }
  finalKept.sort(cmp)

  // ——— Sortie : seuls les éléments déplacés, triés par id (x + 0 : jamais -0) ———
  const moves: Arranged['moves'] = []
  for (let i = 0; i < n; i++) {
    if (moved[i] === 0 || (X[i] === X0[i] && Y[i] === Y0[i])) continue
    const id = list[i].id
    moves.push({ id, x: X[i] + 0, y: Y[i] + 0 })
    trace.disp.set(id, Math.hypot(X[i] - X0[i], Y[i] - Y0[i]))
    if (viaFallback[i] === 1) trace.fallbacks.push(id)
  }
  trace.movers = moves.map((move) => move.id)
  trace.kept = finalKept
  return finish(moves, finalKept)
}

/** « Désencombrer » (§2.3) : résultat seul. Appelé par l'aiguillage (index.ts) après la portée. */
export function declutterBoard(input: ArrangeInput, scope: ArrangeScope = resolveScope(input), grid?: number): ArrangeResult {
  return declutterTrace(input, scope, grid).result
}
