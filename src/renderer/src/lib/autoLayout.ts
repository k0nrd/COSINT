/**
 * Moteur du rangement automatique « Ranger ▾ » (§ v2.0, T-0001) : arbres compacts lisibles,
 * placement de blocs et rangement zone par zone.
 *
 * Module PUR (aucun DOM, ni Math.random ni Date.now ; seules dépendances : ./treeLinkScore,
 * ./grappe et ./radial), déterministe : même entrée → même sortie, quel que soit l'ordre des tableaux. Seul
 * effet de bord : le compteur `evalBudget` fourni par l'appelant (budget d'estimation d'un rangement).
 *  1. graphe non orienté (auto-boucles, doublons et liens hors périmètre ignorés) ;
 *  2. composantes connexes (≥ 2 éléments) ; l'ordre de tout vient d'un RANG stable
 *     (`opts.rank`, sinon l'ordre des ids) — jamais des positions actuelles ;
 *  3. chaîne (degré ≤ 2 partout) : serpentin de gauche à droite ;
 *  4. sinon arbre compact, racine = élément le plus CENTRAL. Composante estimée (≤ 150
 *     éléments, 240 au plus par rangement) : on essaie l'arbre classique (rangées repliées,
 *     gerbes), la « cuvette » (enfants en colonnes à côté du parent, dans son cône latéral, et en
 *     rangées sous lui) et la forêt de grappes (≥ 3 grappes, 2 rangées), à plusieurs compacités ;
 *     on garde un zoom ≥ 85 % de l'arbre classique, puis la forme dont les liens estimés
 *     (treeLinkScore : fiches traversées, liens couchés, croisements) sont nettement meilleurs,
 *     aux vraies tailles ET aux tailles uniformes. Sinon : arbre classique, règle d'origine.
 *     Rosace : une composante estimée dont un moyeu a de 20 à 48 feuilles est rangée par
 *     ./grappe si la rosace tient en largeur et garde le rapport ≤ 3:1 (ou moins de 30
 *     éléments) ; sinon elle garde l'arbre ci-dessus.
 *     Forme radiale (`opts.radial`, T-0041) : une composante estimée d'au moins 8 éléments, presque
 *     en arbre, est rangée par ./radial si ses défauts (liens et étiquettes) ne dépassent pas ceux
 *     de l'arbre ; la rosace, si elle s'applique, passe avant ;
 *  5. blocs rangés en étagères ; l'élément d'ancrage du 1er bloc GARDE SA PLACE (calée sur la
 *     grille), les autres blocs se placent par rapport à la position FINALE du 1er : point fixe ;
 *  6. dégagement bloc par bloc hors des obstacles, dans la plus courte des 4 directions ;
 *  7. zones : chaque partition est rangée séparément, à partir du coin intérieur de sa zone,
 *     sinon en grille ajustée, sinon maintenue ; le budget est partagé par les partitions d'un tour.
 *
 * Garantie : aucun chevauchement entre éléments rangés (≥ 30 px dans un bloc, ≥ margin avec un
 * obstacle). Toutes les positions renvoyées sont des multiples de `grid`.
 */
import { scoreLabels, scoreLinks } from './treeLinkScore'
import { layoutGrappe } from './grappe'
import { LABEL_W, layoutRadial, radialShape, radialTurns } from './radial'

/**
 * Rosace : une composante estimée dont un moyeu a de STAR_LEAVES à STAR_MAX_LEAVES feuilles
 * (voisins de degré 1) est confiée à `layoutGrappe`. Seul le nombre de feuilles décide.
 * Exporté pour la charge estimée de Q5 (lib/arrange/zoneGrow.ts, §1.5).
 */
export const STAR_LEAVES = 20
const STAR_MAX_LEAVES = 48
/** Budget de recherche des rosaces, partagé par les composantes d'un appel de layoutLinkedBlocks. */
const GRAPPE_SEARCH_BUDGET = 1500

export interface LayoutRect {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export interface LayoutEdge {
  source: string
  target: string
}

export interface LayoutOptions {
  /** Écart horizontal minimal entre deux éléments voisins d'une rangée (défaut 60). */
  gapX?: number
  /** Écart vertical entre un parent et ses enfants, entre rangées repliées (défaut 110). */
  gapY?: number
  /** Écart entre deux arbres (défaut 160). */
  componentGap?: number
  /** Gerbe : colonnes imposées (défaut max(6, ⌈√n⌉)). */
  maxLeavesPerRow?: number
  /** Rectangles fixes à ne jamais chevaucher (nœuds non disposés, zones…). */
  obstacles?: Box[]
  /** Pas de la grille d'alignement (défaut 1 = simples entiers ; 22 = fond du tableau). */
  grid?: number
  /** Rang stable (petit = d'abord). Absent → ordre des ids. */
  rank?: ReadonlyMap<string, number>
  /** Zone utile du choix de compacité (§2.3). Défaut REF_VIEWPORT ; dans une zone : taille intérieure. */
  viewport?: { width: number; height: number }
  /** Largeur maximale d'un arbre ou d'une chaîne (§2.3, §2.4). Défaut Infinity ; dans une zone : largeur intérieure. */
  maxRowWidth?: number
  /**
   * Budget d'estimation des liens partagé par tout un rangement (éléments restants ; remis à neuf
   * à chaque tour des zones). Absent : un compteur neuf à chaque appel.
   */
  evalBudget?: { left: number }
  /**
   * T-0041 : essayer aussi la forme radiale (lib/radial.ts) sur les composantes d'au moins 8
   * éléments, presque en arbre. Passée seulement hors zone, en Intelligent et Par liens.
   */
  radial?: boolean
}

export interface Point {
  x: number
  y: number
}
export type Box = Omit<LayoutRect, 'id'>

/** Élément d'un bloc : position RELATIVE (multiple de grid) et taille de calcul q(). */
export interface BlockItem {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface LayoutBlock {
  /** 'tree:<idAncre>' | 'chain:<idAncre>' | 'group:<groupKey>' | 'added:<clé>' | 'grid:all' (tri, débogage). */
  key: string
  /** Ordre stable des éléments. */
  items: BlockItem[]
  /** Multiple de grid. */
  width: number
  /** Multiple de grid. */
  height: number
  /** Élément qui garde sa place (racine, départ de chaîne, 1er élément d'un groupe). */
  anchorId: string
  /** Étagères : commence une nouvelle rangée. */
  newRow?: boolean
}

export interface PlaceRegion {
  blocks: LayoutBlock[]
  /** Écart entre blocs de cette région ; défaut PlaceOptions.componentGap. */
  gap?: number
  /** Largeur d'étagère ; défaut max(plus large, ⌈1,6·√aire⌉). Infinity = jamais de retour à la ligne par largeur. */
  maxRowWidth?: number
  /** Blocs au plus par rangée ; défaut Infinity. */
  maxPerRow?: number
  /**
   * L'ordre des blocs a un sens (colonnes de dates, groupes par famille) : le 1er bloc de la
   * région est dégagé comme les autres (4 directions), les suivants ne sont dégagés que
   * VERS LA DROITE, à la suite du bloc précédent de leur rangée. L'ordre de lecture
   * (rangée, puis x strictement croissant) survit ainsi à un obstacle sur le chemin.
   */
  ordered?: boolean
}

export interface PlaceOptions {
  /** Défaut 1. */
  grid?: number
  /** Marge aux obstacles, défaut 60. */
  margin?: number
  /** Défaut 160 (aussi entre région principale et bande). */
  componentGap?: number
  obstacles?: Box[]
  /** Zone : coin haut-gauche du 1er bloc (sinon l'ancre du 1er bloc garde sa place). */
  anchorAt?: Point
  /** Zone : largeur maximale des étagères ET de la réunion principale + bande. */
  maxRowWidth?: number
}

/** Une partition (zone ou hors zone) à ranger. */
export interface ZonePartitionContext {
  /** Id de la zone, '' hors zone. */
  key: string
  zone: LayoutZone | null
  /** Triés par rang puis id. */
  members: ZonedLayoutRect[]
  /** §2.6. */
  obstacles: Box[]
  /** Zone : (x + 22, y + 44). */
  anchorAt?: Point
  /** Zone : largeur − 44. */
  maxRowWidth?: number
  /** Zone : (largeur − 44, hauteur − 66). */
  viewport?: { width: number; height: number }
  /** Budget d'estimation des liens partagé par toutes les partitions d'un tour. */
  evalBudget?: { left: number }
}

export interface ZoneRunOptions {
  obstacles?: Box[]
  grid?: number
  /** Défaut 60. */
  margin?: number
  /** Ordre des membres et de la grille de repli. */
  rank?: ReadonlyMap<string, number>
  /** Membres que `layout` peut déplacer dans une partition (§2.6). Défaut : tous. */
  movable?: (members: ZonedLayoutRect[]) => ReadonlySet<string>
}

/** Zone utile de référence du choix de compacité (hors zone). */
export const REF_VIEWPORT: { width: number; height: number } = { width: 1600, height: 900 }
/** Facteurs de repli essayés, dans cet ordre (§2.3). */
export const COMPACT_CANDIDATES: readonly number[] = [Infinity, 3.2, 2.4, 1.8, 1.4, 1.1, 0.85, 0.65]

const DEFAULTS = { gapX: 60, gapY: 110, componentGap: 160 }
/** Gerbe : colonnes minimales (et taille à partir de laquelle on replie). */
const MIN_WRAP_COLUMNS = 6
/** Éléments de plus fort degré examinés pour la racine. */
const ROOT_CANDIDATES = 8
/** Rapport largeur/hauteur maximal visé dès FIT_MIN_ITEMS éléments. */
const FIT_MAX_RATIO = 3
const FIT_MIN_ITEMS = 30
/** Un facteur plus compact n'est retenu que s'il améliore le zoom d'au moins 2 %. */
const ZOOM_TOLERANCE = 1.02
/** Rapport largeur / hauteur visé (étagères, chaîne, bande). */
const TARGET_ASPECT = 1.6
/** Marge intérieure d'une zone / hauteur réservée à son titre. */
const ZONE_PAD = 22
const ZONE_HEAD = 44
/** Écart vertical entre rangées de la grille de repli d'une zone. */
const FIT_ROW_GAP = 37
/** Garde d'itérations du dégagement, par direction. */
const CLEAR_GUARD = 64
/** Index spatial : côté d'un seau (px), seaux au plus par rectangle, borne des coordonnées de seau. */
const BUCKET = 512
const MAX_BUCKETS = 4096
const CELL_LIMIT = 2 ** 20 - 1
const KEY_STRIDE = 2 ** 21

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Arrondi supérieur sur la grille (entier). */
export function ceilGrid(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}

function floorGrid(value: number, grid: number): number {
  return Math.floor(value / grid) * grid
}

function snapRound(value: number, grid: number): number {
  return Math.round(value / grid) * grid
}

/** Taille de calcul q() du §2.1 : entier ≥ 1, arrondi au-dessus sur la grille. */
function quantize(value: number, grid: number): number {
  return ceilGrid(Math.max(1, Math.ceil(finiteOr(value, 1))), grid)
}

function gridOf(value: number | undefined): number {
  return Math.max(1, Math.round(finiteOr(value, 1)))
}

/** Les deux boîtes se chevauchent-elles une fois la première élargie de `margin` ? */
function hits(a: Box, b: Box, margin: number): boolean {
  return (
    a.x - margin < b.x + b.width &&
    b.x < a.x + a.width + margin &&
    a.y - margin < b.y + b.height &&
    b.y < a.y + a.height + margin
  )
}

/** Obstacles valides (coordonnées finies, tailles finies ≥ 0), copiés. */
function sanitizeBoxes(boxes: ReadonlyArray<Box> | undefined): Box[] {
  const out: Box[] = []
  for (const box of boxes ?? []) {
    if (!box) continue
    const x = finiteOr(box.x, NaN)
    const y = finiteOr(box.y, NaN)
    const width = finiteOr(box.width, -1)
    const height = finiteOr(box.height, -1)
    if (Number.isFinite(x) && Number.isFinite(y) && width >= 0 && height >= 0) out.push({ x, y, width, height })
  }
  return out
}

/**
 * Rang total : ids triés par (rang fourni, id) — un id absent du rang (ou de rang NaN)
 * passe après les autres. Comparaison sans soustraction (Infinity − Infinity = NaN).
 */
function rankIndex(ids: Iterable<string>, rank: ReadonlyMap<string, number> | undefined): Map<string, number> {
  const keyed = [...ids].map((id) => {
    const value = rank?.get(id)
    return { id, value: typeof value === 'number' && !Number.isNaN(value) ? value : Infinity }
  })
  keyed.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : cmpStr(a.id, b.id)))
  return new Map(keyed.map((entry, index) => [entry.id, index]))
}

/** Adjacence non orientée, sans auto-boucle ni doublon, limitée aux ids donnés. */
function buildAdjacency(ids: string[], edges: LayoutEdge[]): Map<string, Set<string>> {
  const adjacency = new Map<string, Set<string>>()
  for (const id of ids) adjacency.set(id, new Set())
  for (const edge of edges) {
    if (!edge || edge.source === edge.target) continue
    const a = adjacency.get(edge.source)
    const b = adjacency.get(edge.target)
    if (!a || !b) continue
    a.add(edge.target)
    b.add(edge.source)
  }
  return adjacency
}

/**
 * Composantes connexes (liens pris sans orientation). Chaque composante est
 * triée par id ; les composantes sont rangées de la plus grande à la plus petite
 * (égalité : premier id). Les nœuds isolés forment des composantes d'un élément.
 */
export function connectedComponents(ids: string[], edges: LayoutEdge[]): string[][] {
  const unique = [...new Set(ids)].sort(cmpStr)
  const adjacency = buildAdjacency(unique, edges)
  const seen = new Set<string>()
  const components: string[][] = []
  for (const start of unique) {
    if (seen.has(start)) continue
    seen.add(start)
    const component: string[] = []
    const queue = [start]
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head]
      component.push(id)
      for (const next of adjacency.get(id) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        queue.push(next)
      }
    }
    component.sort(cmpStr)
    components.push(component)
  }
  components.sort((a, b) => b.length - a.length || cmpStr(a[0], b[0]))
  return components
}

// ———————————————————————————————————————————————————————————————————————————
// Disposition d'une composante (§2.3, §2.4). Les éléments sont désignés par leur
// RANG (entier 0..n−1) : l'ordre des tableaux d'entrée n'intervient jamais.
// ———————————————————————————————————————————————————————————————————————————

interface Graph {
  ids: string[]
  /** Tailles de calcul q(). */
  w: number[]
  h: number[]
  /** Voisins distincts, triés par rang croissant. */
  adj: number[][]
  /** Taille rendue (mesure fournie, non quantifiée) : poignées et fiches traversées. */
  rw: number[]
  rh: number[]
  /** Taille du centre de la règle des côtés (taille STOCKÉE, comme `BoardView.nodeCenters`). */
  cw: number[]
  ch: number[]
}

interface Spacing {
  gapX: number
  gapY: number
  rowGap: number
  grid: number
  maxLeavesPerRow: number | undefined
}

interface ComponentLayout {
  /** Positions relatives, indexées comme `members`. */
  x: number[]
  y: number[]
  width: number
  height: number
  anchor: number
  chain: boolean
}

/** Parcours en largeur réutilisable (marques par tampon : coût proportionnel à la composante). */
class Bfs {
  private readonly mark: Int32Array
  private readonly dist: Int32Array
  readonly parent: Int32Array
  private stamp = 0

  constructor(
    size: number,
    private readonly adj: number[][]
  ) {
    this.mark = new Int32Array(size)
    this.dist = new Int32Array(size)
    this.parent = new Int32Array(size)
  }

  /** Parcourt depuis `start` (voisins par rang croissant) ; plus lointain : plus petit rang. */
  run(start: number): { order: number[]; far: number; ecc: number } {
    const stamp = ++this.stamp
    this.mark[start] = stamp
    this.dist[start] = 0
    this.parent[start] = -1
    const order = [start]
    let far = start
    let ecc = 0
    for (let head = 0; head < order.length; head++) {
      const v = order[head]
      const dv = this.dist[v]
      if (dv > ecc || (dv === ecc && v < far)) {
        ecc = dv
        far = v
      }
      for (const u of this.adj[v]) {
        if (this.mark[u] === stamp) continue
        this.mark[u] = stamp
        this.dist[u] = dv + 1
        this.parent[u] = v
        order.push(u)
      }
    }
    return { order, far, ecc }
  }
}

/** Racine = élément le plus central (§2.3). `members` : rangs triés, composante connexe. */
function chooseRoot(members: number[], g: Graph, bfs: Bfs): number {
  const degree = (v: number): number => g.adj[v].length
  const candidates = [...members]
    .sort((a, b) => degree(b) - degree(a) || a - b)
    .slice(0, ROOT_CANDIDATES)
  // Centre du plus long chemin (double parcours en largeur).
  const u = bfs.run(members[0]).far
  const fromU = bfs.run(u)
  const length = fromU.ecc
  let center = fromU.far
  for (let step = 0; step < length - Math.floor(length / 2); step++) center = bfs.parent[center]
  if (!candidates.includes(center)) candidates.push(center)
  let best = -1
  let bestEcc = Infinity
  for (const c of candidates) {
    const ecc = bfs.run(c).ecc
    if (
      best < 0 ||
      ecc < bestEcc ||
      (ecc === bestEcc && (degree(c) > degree(best) || (degree(c) === degree(best) && c < best)))
    ) {
      best = c
      bestEcc = ecc
    }
  }
  return best
}

/** Gerbe : feuilles repliées en grille à cellules uniformes. */
interface Sheaf {
  leaves: number[]
  cols: number
  cellW: number
  strideX: number
  rowTops: number[]
  w: number
  h: number
}

/** Boîte d'une rangée d'enfants : sous-arbre (0), feuille seule (1) ou gerbe (2). */
interface ChildBox {
  type: 0 | 1 | 2
  node: number
  sheaf: Sheaf | null
}

interface Row {
  boxes: ChildBox[]
  head: number
  rowH: number
  rowW: number
}

interface Measure {
  boxW: number[]
  blockW: number[]
  childH: number[]
  rows: Row[][]
  width: number
  height: number
}

/** Grappe d'une forêt (une personne et ses attributs) : un arbre à part. */
interface OwnerGroup {
  root: number
  /** Rangs triés. */
  members: number[]
  /** Parcours en largeur depuis `root` dans l'arbre de la grappe (enfants par rang croissant). */
  order: number[]
  kids: Map<number, number[]>
}

/**
 * Grappes « par propriétaire » : chaque élément est rattaché à son voisin le plus « gros » (plus
 * fort degré, puis plus petit rang) s'il est plus gros que lui ; les liens restants qui touchent
 * une TÊTE (élément rattaché à personne) relient ensuite les grappes (Kruskal : degré max
 * décroissant, degré min décroissant, rangs). Les grappes encore séparées sont les groupes de la
 * forêt : tête = la racine globale si elle y est, sinon le plus gros élément ; triés par taille
 * décroissante puis plus petit rang. Ne dépend que de la structure.
 */
function ownerGroups(members: number[], root: number, g: Graph): OwnerGroup[] {
  const deg = (v: number): number => g.adj[v].length
  const bigger = (a: number, b: number): boolean => deg(a) > deg(b) || (deg(a) === deg(b) && a < b)
  const inComp = new Set(members)
  const uf = new Map<number, number>()
  for (const v of members) uf.set(v, v)
  const find = (v: number): number => {
    let r = v
    while (uf.get(r) !== r) r = uf.get(r)!
    let c = v
    while (uf.get(c) !== r) {
      const n = uf.get(c)!
      uf.set(c, r)
      c = n
    }
    return r
  }
  const tAdj = new Map<number, number[]>()
  for (const v of members) tAdj.set(v, [])
  const link = (a: number, b: number): void => {
    tAdj.get(a)!.push(b)
    tAdj.get(b)!.push(a)
    uf.set(find(a), find(b))
  }
  const owned = new Set<number>()
  for (const v of members) {
    let best = -1
    for (const u of g.adj[v]) if (inComp.has(u) && bigger(u, v) && (best < 0 || bigger(u, best))) best = u
    if (best >= 0) {
      link(v, best)
      owned.add(v)
    }
  }
  const rest: Array<[number, number]> = []
  for (const v of members) for (const u of g.adj[v]) if (u > v && inComp.has(u) && find(u) !== find(v)) rest.push([v, u])
  const headEdge = (e: [number, number]): number => (owned.has(e[0]) && owned.has(e[1]) ? 1 : 0)
  rest.sort((a, b) => {
    const ha = headEdge(a)
    const hb = headEdge(b)
    if (ha !== hb) return ha < hb ? -1 : 1
    const ma = Math.max(deg(a[0]), deg(a[1]))
    const mb = Math.max(deg(b[0]), deg(b[1]))
    if (ma !== mb) return ma > mb ? -1 : 1
    const na = Math.min(deg(a[0]), deg(a[1]))
    const nb = Math.min(deg(b[0]), deg(b[1]))
    if (na !== nb) return na > nb ? -1 : 1
    return a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
  })
  for (const e of rest) {
    if (headEdge(e) !== 0) break
    if (find(e[0]) !== find(e[1])) link(e[0], e[1])
  }
  const byRoot = new Map<number, number[]>()
  for (const v of members) {
    const r = find(v)
    const list = byRoot.get(r)
    if (list) list.push(v)
    else byRoot.set(r, [v])
  }
  const groups: OwnerGroup[] = []
  for (const list of byRoot.values()) {
    list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    let head = list[0]
    for (const v of list) if (bigger(v, head)) head = v
    if (list.includes(root)) head = root
    const gk = new Map<number, number[]>()
    const gOrder = [head]
    const gSeen = new Set<number>([head])
    for (const v of list) gk.set(v, [])
    for (let i = 0; i < gOrder.length; i++) {
      const v = gOrder[i]
      const next = tAdj
        .get(v)!
        .filter((u) => !gSeen.has(u))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      for (const u of next) {
        gSeen.add(u)
        gOrder.push(u)
        gk.get(v)!.push(u)
      }
    }
    groups.push({ root: head, members: list, order: gOrder, kids: gk })
  }
  groups.sort((a, b) => {
    if (a.members.length !== b.members.length) return a.members.length > b.members.length ? -1 : 1
    return a.members[0] < b.members[0] ? -1 : a.members[0] > b.members[0] ? 1 : 0
  })
  return groups
}

/** Gain minimal pour quitter le candidat retenu : MIN_GAIN points ET MIN_GAIN_SHARE de sa pénalité. */
const MIN_GAIN = 4
const MIN_GAIN_SHARE = 0.15

/** Facteurs de repli essayés pour les familles « cuvette » et « forêt » (sous-ensemble de COMPACT_CANDIDATES). */
const BOWL_COMPACT: readonly number[] = [Infinity, 2.4, 1.8, 1.4, 1.1]

/** Écart entre deux grappes d'une forêt (px). */
const FOREST_GAP = 160

/**
 * Cases des grappes d'une forêt sur `rows` rangées (1 ou 2) : on minimise Σ poids × distance
 * (|Δcolonne| + |Δrangée|), poids = nombre de liens entre deux grappes. Recherche exhaustive
 * jusqu'à 7 grappes (la première affectation de coût strictement minimal gagne), sinon ordre
 * glouton sur une rangée. Aucune position lue. Résultat : pour chaque grappe (même ordre que
 * `groups`), [colonne, rangée].
 */
function arrangeGroups(groups: OwnerGroup[], g: Graph, rows: 1 | 2): Array<[number, number]> {
  const groupOf = new Map<number, number>()
  groups.forEach((grp, i) => grp.members.forEach((v) => groupOf.set(v, i)))
  const n = groups.length
  const w: number[][] = groups.map(() => new Array<number>(n).fill(0))
  groups.forEach((grp, i) => {
    for (const v of grp.members)
      for (const u of g.adj[v]) {
        const j = groupOf.get(u)
        if (j !== undefined && j !== i) w[i][j] += 1
      }
  })
  const cols = rows === 1 ? n : Math.ceil(n / 2)
  const cellOf = (k: number): [number, number] => (rows === 1 ? [k, 0] : [k % cols, Math.floor(k / cols)])
  const costOf = (cells: number[]): number => {
    let c = 0
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        if (!w[i][j]) continue
        const [ci, ri] = cellOf(cells[i])
        const [cj, rj] = cellOf(cells[j])
        c += w[i][j] * (Math.abs(ci - cj) + Math.abs(ri - rj))
      }
    return c
  }
  const slots = rows === 1 ? n : 2 * cols
  let best: number[] | null = null
  let bestCost = Infinity
  if (n <= 7) {
    const cells: number[] = []
    const used = new Array<boolean>(slots).fill(false)
    const walk = (i: number): void => {
      if (i === n) {
        const c = costOf(cells)
        if (c < bestCost) {
          bestCost = c
          best = [...cells]
        }
        return
      }
      for (let k = 0; k < slots; k++) {
        if (used[k]) continue
        used[k] = true
        cells.push(k)
        walk(i + 1)
        cells.pop()
        used[k] = false
      }
    }
    walk(0)
  }
  if (!best) {
    const seq: number[] = [0]
    const placed = new Set<number>([0])
    while (seq.length < n) {
      let pick = -1
      let pickW = -1
      for (let i = 0; i < n; i++) {
        if (placed.has(i)) continue
        let sum = 0
        for (const j of seq) sum += w[i][j]
        if (sum > pickW) {
          pick = i
          pickW = sum
        }
      }
      let costLeft = 0
      let costRight = 0
      seq.forEach((j, k) => {
        costLeft += w[pick][j] * (k + 1)
        costRight += w[pick][j] * (seq.length - k)
      })
      if (costLeft < costRight) seq.unshift(pick)
      else seq.push(pick)
      placed.add(pick)
    }
    const cells = new Array<number>(n)
    seq.forEach((grp, k) => (cells[grp] = k))
    return cells.map((k) => [k, 0])
  }
  const raw = (best as number[]).map(cellOf)
  const usedCols = [...new Set(raw.map(([c]) => c))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return raw.map(([c, r]) => [usedCols.indexOf(c), r])
}

/**
 * Forêt : enfants réordonnés par côté (gauche, milieu, droite selon les liens du sous-arbre vers
 * les autres grappes), puis haut → bas, puis rang ; liens de chaque sous-arbre vers la gauche et
 * vers la droite.
 */
function sideOrderedKids(
  grp: OwnerGroup,
  colOf: ReadonlyMap<number, number>,
  rowOf: ReadonlyMap<number, number>,
  g: Graph
): { kids: Map<number, number[]>; ext: Map<number, [number, number]> } {
  const here = colOf.get(grp.root)!
  const hereRow = rowOf.get(grp.root)!
  const ext = new Map<number, [number, number]>()
  const vert = new Map<number, number>()
  for (let i = grp.order.length - 1; i >= 0; i--) {
    const v = grp.order[i]
    let l = 0
    let r = 0
    let ud = 0
    for (const u of g.adj[v]) {
      const q = colOf.get(u)
      if (q === undefined) continue
      if (q < here) l++
      else if (q > here) r++
      const qr = rowOf.get(u)!
      if (qr !== hereRow) ud += qr < hereRow ? -1 : 1
    }
    for (const c of grp.kids.get(v)!) {
      l += ext.get(c)![0]
      r += ext.get(c)![1]
      ud += vert.get(c)!
    }
    ext.set(v, [l, r])
    vert.set(v, ud)
  }
  const kids = new Map<number, number[]>()
  for (const [v, list] of grp.kids) {
    const cls = (c: number): number => Math.sign(ext.get(c)![1] - ext.get(c)![0])
    const up = (c: number): number => Math.sign(vert.get(c)!)
    kids.set(
      v,
      [...list].sort((a, b) => {
        if (cls(a) !== cls(b)) return cls(a) < cls(b) ? -1 : 1
        if (up(a) !== up(b)) return up(a) < up(b) ? -1 : 1
        return a < b ? -1 : a > b ? 1 : 0
      })
    )
  }
  return { kids, ext }
}

/** Positions relatives d'une famille d'arbre à un facteur s (index = rang). */
interface TreePlacement {
  x: Map<number, number>
  y: Map<number, number>
  width: number
  height: number
  /** Cuvette : aucune rangée repliée au facteur s → même disposition pour tout facteur plus grand. */
  unfolded?: boolean
}

/** Structure d'une composante (racine, arbre en largeur, forêt) : ne dépend pas des tailles. */
interface TreeShape {
  root: number
  order: number[]
  kids: Map<number, number[]>
  forest: null | {
    groups: OwnerGroup[]
    cells: Array<[number, number]>
    sides: Array<{ kids: Map<number, number[]>; ext: Map<number, [number, number]> }>
  }
}

/** Familles estimées après « clas » : cone, flat, puis la forêt (≥ 3 grappes). */
function bowlFamilies(t: TreeShape, g: Graph, sp: Spacing): Array<{ name: string; make: (s: number) => TreePlacement }> {
  const out = [
    { name: 'cone', make: bowlTree(t.order, t.kids, t.root, g, sp, { cone: true }) },
    { name: 'flat', make: bowlTree(t.order, t.kids, t.root, g, sp, { cone: false }) }
  ]
  const f = t.forest
  if (f) {
    const parts = f.groups.map((grp, i) =>
      bowlTree(grp.order, f.sides[i].kids, grp.root, g, sp, { cone: true, ext: f.sides[i].ext, rootUp: true })
    )
    const cells = f.cells
    const groups = f.groups
    const nCols = Math.max(...cells.map(([c]) => c)) + 1
    out.push({
      name: 'foret',
      make: (s: number): TreePlacement => {
        const ps = parts.map((part) => part(s))
        const colW = new Array<number>(nCols).fill(0)
        ps.forEach((p, i) => (colW[cells[i][0]] = Math.max(colW[cells[i][0]], p.width)))
        const colX: number[] = []
        let cx = 0
        for (let c = 0; c < nCols; c++) {
          colX.push(cx)
          cx = ceilGrid(cx + colW[c] + FOREST_GAP, sp.grid)
        }
        const x = new Map<number, number>()
        const y = new Map<number, number>()
        let top = 0
        let width = 0
        for (let r = 0; r < 2; r++) {
          const inRow = ps.map((_, i) => i).filter((i) => cells[i][1] === r)
          if (inRow.length === 0) continue
          let rootY = 0
          for (const i of inRow) rootY = Math.max(rootY, ps[i].y.get(groups[i].root)!)
          let bottom = top
          for (const i of inRow) {
            const p = ps[i]
            const dy = rootY - p.y.get(groups[i].root)!
            const dx = colX[cells[i][0]]
            for (const [v, px] of p.x) x.set(v, dx + px)
            for (const [v, py] of p.y) y.set(v, top + dy + py)
            bottom = Math.max(bottom, top + dy + p.height)
            width = Math.max(width, dx + p.width)
          }
          top = ceilGrid(bottom + FOREST_GAP, sp.grid)
        }
        return { x, y, width, height: top - ceilGrid(FOREST_GAP, sp.grid), unfolded: ps.every((p) => p.unfolded) }
      }
    })
  }
  return out
}

/**
 * Arbre compact (§2.3 amendé). Composante non estimée : règle d'origine complète.
 * Composante estimée : candidats (famille × s), puis choix par la pénalité des liens, avec le
 * double critère (vraies tailles ET tailles uniformes).
 */
function layoutTree(
  members: number[],
  g: Graph,
  bfs: Bfs,
  sp: Spacing,
  viewport: { width: number; height: number },
  maxRowWidth: number,
  evaluate: boolean,
  /** Rotations de la forme radiale (0 : pas essayée). */
  turns = 0
): ComponentLayout {
  const root = chooseRoot(members, g, bfs)
  const order = bfs.run(root).order
  const kids = new Map<number, number[]>()
  for (const v of order) kids.set(v, [])
  for (const v of order) {
    const p = bfs.parent[v]
    if (p >= 0) kids.get(p)!.push(v)
  }
  const count = members.length
  interface Cand {
    p: TreePlacement
    name: string
    s: number
    fits: boolean
    ok: boolean
    z: number
    pen: number
  }
  const cands: Cand[] = []
  const push = (p: TreePlacement, name: string, s: number): void => {
    const fits = p.width <= maxRowWidth
    const z = Math.min(viewport.width / p.width, viewport.height / p.height)
    const ratio = Math.max(p.width / p.height, p.height / p.width)
    const ok = ratio <= FIT_MAX_RATIO || count < FIT_MIN_ITEMS
    cands.push({ p, name, s, fits, ok, z, pen: -1 })
  }
  const clas = classicTree(order, kids, root, g, sp)
  for (const s of COMPACT_CANDIDATES) push(clas(s), 'clas', s)
  // Règle d'origine (§2.3) sur la famille classique, sans le raccourci.
  let ref = cands[0]
  for (const c of cands) {
    if (
      (c.fits && !ref.fits) ||
      (c.fits === ref.fits && c.ok && !ref.ok) ||
      (c.fits === ref.fits && c.ok === ref.ok && c.z > ref.z * ZOOM_TOLERANCE)
    )
      ref = c
  }
  const done = (c: Cand): ComponentLayout => ({
    x: members.map((v) => c.p.x.get(v)!),
    y: members.map((v) => c.p.y.get(v)!),
    width: c.p.width,
    height: c.p.height,
    anchor: root,
    chain: false
  })
  if (!evaluate) {
    // Repli : règle d'origine COMPLÈTE (raccourci : s = ∞ qui tient à l'écran, zoom ≥ 1).
    const inf = cands[0]
    return done(inf.fits && inf.z >= 1 ? inf : ref)
  }
  // Structure (indépendante des tailles) : forêt de grappes si au moins 3 grappes.
  const groups = ownerGroups(members, root, g)
  let forest: TreeShape['forest'] = null
  if (groups.length >= 3) {
    const cells = arrangeGroups(groups, g, 2)
    const colOf = new Map<number, number>()
    const rowOf = new Map<number, number>()
    groups.forEach((grp, i) =>
      grp.members.forEach((v) => {
        colOf.set(v, cells[i][0])
        rowOf.set(v, cells[i][1])
      })
    )
    forest = { groups, cells, sides: groups.map((grp) => sideOrderedKids(grp, colOf, rowOf, g)) }
  }
  const shape: TreeShape = { root, order, kids, forest }
  const smallest = BOWL_COMPACT[BOWL_COMPACT.length - 1]
  for (const { name, make } of bowlFamilies(shape, g, sp)) {
    // Le plus petit facteur d'abord : sans rangée repliée, un seul candidat.
    const first = make(smallest)
    if (first.unfolded) push(first, name, smallest)
    else for (const s of BOWL_COMPACT) push(s === smallest ? first : make(s), name, s)
  }

  // Liens de la composante (indices locaux) pour l'estimation.
  const local = new Map<number, number>()
  members.forEach((v, i) => local.set(v, i))
  const edges: Array<[number, number]> = []
  for (const v of members) for (const u of g.adj[v]) if (u > v && local.has(u)) edges.push([local.get(v)!, local.get(u)!])
  const scoreOf = (p: TreePlacement, gg: Graph): number =>
    scoreLinks(
      members.map((v) => ({ x: p.x.get(v)!, y: p.y.get(v)!, w: gg.rw[v], h: gg.rh[v], cw: gg.cw[v], ch: gg.ch[v] })),
      edges
    ).total
  // Même disposition (s différents) : une seule estimation (clé exacte).
  const seen = new Map<string, number>()
  const penalty = (c: Cand): number => {
    if (c.pen < 0) {
      const parts: number[] = [c.p.width, c.p.height]
      for (const v of members) parts.push(c.p.x.get(v)!, c.p.y.get(v)!)
      const sig = parts.join(',')
      const known = seen.get(sig)
      if (known !== undefined) c.pen = known
      else {
        c.pen = scoreOf(c.p, g)
        seen.set(sig, c.pen)
      }
    }
    return c.pen
  }
  // 2e disposition : même famille, même s, toutes les fiches à la taille médiane (q()).
  const median = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    return sorted[Math.floor(sorted.length / 2)]
  }
  let uniform: null | { gU: Graph; makers: Map<string, (s: number) => TreePlacement> } = null
  const memo = new Map<string, number>()
  const structPen = (name: string, s: number): number => {
    const key = `${name}@${s}`
    let pen = memo.get(key)
    if (pen === undefined) {
      if (!uniform) {
        const wU = median(members.map((v) => g.w[v]))
        const hU = median(members.map((v) => g.h[v]))
        const gU: Graph = {
          ids: g.ids,
          adj: g.adj,
          w: g.w.map(() => wU),
          h: g.h.map(() => hU),
          rw: g.w.map(() => wU),
          rh: g.h.map(() => hU),
          cw: g.w.map(() => wU),
          ch: g.h.map(() => hU)
        }
        const makers = new Map<string, (s: number) => TreePlacement>([['clas', classicTree(order, kids, root, gU, sp)]])
        for (const f of bowlFamilies(shape, gU, sp)) makers.set(f.name, f.make)
        uniform = { gU, makers }
      }
      pen = scoreOf(uniform.makers.get(name)!(s), uniform.gU)
      memo.set(key, pen)
    }
    return pen
  }
  let pool = cands
  if (pool.some((c) => c.fits)) pool = pool.filter((c) => c.fits)
  if (pool.some((c) => c.ok)) pool = pool.filter((c) => c.ok)
  const kept = pool.filter((c) => c.z >= ref.z * ZOOM_KEEP)
  if (kept.length === 0) kept.push(ref)
  const better = (pc: number, pb: number): boolean => pc < pb - Math.max(MIN_GAIN, MIN_GAIN_SHARE * pb)
  let best = kept.includes(ref) ? ref : kept[0]
  for (const c of kept) {
    if (!better(penalty(c), penalty(best))) continue
    if (!(structPen(c.name, c.s) < structPen(best.name, best.s))) continue
    best = c
  }
  // Forme radiale (T-0041) : plancher de zoom absolu au lieu de ZOOM_KEEP (l'espace est voulu) ;
  // gardée si ses défauts (liens + étiquettes) ne dépassent pas ceux du choix ci-dessus.
  if (turns > 0) {
    const full = (p: Pick<TreePlacement, 'x' | 'y'>): number => {
      const cards = members.map((v) => ({ x: p.x.get(v)!, y: p.y.get(v)!, w: g.rw[v], h: g.rh[v], cw: g.cw[v], ch: g.ch[v] }))
      return scoreLinks(cards, edges).total + scoreLabels(cards, edges, LABEL_W).total
    }
    const p = layoutRadial({ members, root, g, grid: sp.grid, viewport, turns, penalty: full })
    if (p && p.width <= maxRowWidth) {
      const ratio = Math.max(p.width / p.height, p.height / p.width)
      if ((ratio <= FIT_MAX_RATIO || count < FIT_MIN_ITEMS) && full(p) <= full(best.p)) {
        return { x: members.map((v) => p.x.get(v)!), y: members.map((v) => p.y.get(v)!), width: p.width, height: p.height, anchor: root, chain: false }
      }
    }
  }
  return done(best)
}

/** Variante « classique » (§2.3 d'origine) : gerbes et rangées repliées par le facteur s. */
function classicTree(
  order: number[],
  kids: Map<number, number[]>,
  root: number,
  g: Graph,
  sp: Spacing
): (s: number) => TreePlacement {
  const { gapX, gapY, rowGap, grid } = sp
  const isLeaf = (v: number): boolean => kids.get(v)!.length === 0

  // Structure indépendante du facteur s : boîtes d'enfants (gerbes comprises).
  const boxesOf = new Map<number, ChildBox[]>()
  const inSheaf = new Set<number>()
  for (const v of order) {
    const children = kids.get(v)!
    if (children.length === 0) continue
    const leaves = children.filter(isLeaf)
    const cols = sp.maxLeavesPerRow ?? Math.max(MIN_WRAP_COLUMNS, Math.ceil(Math.sqrt(leaves.length)))
    const boxes: ChildBox[] = []
    if (leaves.length > cols) {
      let cellW = 0
      for (const leaf of leaves) cellW = Math.max(cellW, g.w[leaf])
      const strideX = ceilGrid(cellW + gapX, grid)
      const rowHeights: number[] = []
      leaves.forEach((leaf, index) => {
        const row = Math.floor(index / cols)
        rowHeights[row] = Math.max(rowHeights[row] ?? 0, g.h[leaf])
      })
      const rowTops = [0]
      for (let row = 1; row < rowHeights.length; row++) {
        rowTops[row] = ceilGrid(rowTops[row - 1] + rowHeights[row - 1] + rowGap, grid)
      }
      const used = Math.min(cols, leaves.length)
      const sheaf: Sheaf = {
        leaves,
        cols,
        cellW,
        strideX,
        rowTops,
        w: (used - 1) * strideX + cellW,
        h: rowTops[rowTops.length - 1] + rowHeights[rowHeights.length - 1]
      }
      for (const leaf of leaves) inSheaf.add(leaf)
      let placed = false
      for (const child of children) {
        if (isLeaf(child)) {
          if (!placed) boxes.push({ type: 2, node: child, sheaf })
          placed = true
        } else boxes.push({ type: 0, node: child, sheaf: null })
      }
    } else {
      for (const child of children) boxes.push({ type: isLeaf(child) ? 1 : 0, node: child, sheaf: null })
    }
    boxesOf.set(v, boxes)
  }

  const measure = (s: number): Measure => {
    const boxW: number[] = []
    const blockW: number[] = []
    const childH: number[] = []
    const rowsOf: Row[][] = []
    const widthOf = (b: ChildBox): number => (b.type === 2 ? b.sheaf!.w : boxW[b.node])
    // Post-ordre : l'inverse d'un parcours en largeur place les enfants avant leur parent.
    for (let i = order.length - 1; i >= 0; i--) {
      const v = order[i]
      const boxes = boxesOf.get(v)
      if (!boxes) {
        boxW[v] = g.w[v]
        blockW[v] = 0
        childH[v] = 0
        rowsOf[v] = []
        continue
      }
      let groups: ChildBox[][]
      if (s === Infinity || boxes.length === 1) groups = [boxes]
      else {
        let area = 0
        let widest = 0
        for (const b of boxes) {
          const w = widthOf(b)
          const hNat =
            b.type === 2 ? b.sheaf!.h : b.type === 1 ? g.h[b.node] : ceilGrid(g.h[b.node] + gapY, grid) + childH[b.node]
          area += (w + gapX) * (hNat + gapY)
          widest = Math.max(widest, w)
        }
        const limit = Math.max(widest, s * Math.sqrt(area))
        groups = []
        let current: ChildBox[] = []
        let right = 0
        for (const b of boxes) {
          const w = widthOf(b)
          if (current.length === 0) {
            current.push(b)
            right = w
            continue
          }
          const left = ceilGrid(right + gapX, grid)
          if (left + w <= limit) {
            current.push(b)
            right = left + w
          } else {
            groups.push(current)
            current = [b]
            right = w
          }
        }
        if (current.length > 0) groups.push(current)
      }
      const rows: Row[] = []
      let block = 0
      for (const group of groups) {
        let head = 0
        for (const b of group) if (b.type === 0) head = Math.max(head, g.h[b.node])
        let rowH = 0
        let x = 0
        let rowW = 0
        group.forEach((b, index) => {
          const hRow =
            b.type === 2 ? b.sheaf!.h : b.type === 1 ? g.h[b.node] : ceilGrid(head + gapY, grid) + childH[b.node]
          rowH = Math.max(rowH, hRow)
          if (index > 0) x = ceilGrid(rowW + gapX, grid)
          rowW = x + widthOf(b)
        })
        rows.push({ boxes: group, head, rowH, rowW })
        block = Math.max(block, rowW)
      }
      let top = 0
      for (let r = 1; r < rows.length; r++) top = ceilGrid(top + rows[r - 1].rowH + gapY, grid)
      blockW[v] = block
      childH[v] = top + rows[rows.length - 1].rowH
      boxW[v] = Math.max(g.w[v], block)
      rowsOf[v] = rows
    }
    const width = boxW[root]
    const height = rowsOf[root].length > 0 ? ceilGrid(g.h[root] + gapY, grid) + childH[root] : g.h[root]
    return { boxW, blockW, childH, rows: rowsOf, width, height }
  }

  return (s: number): TreePlacement => placeClassic(measure(s))

  // Placement (pré-ordre, dans l'ordre du parcours en largeur).
  function placeClassic(m: Measure): TreePlacement {
  const posX = new Map<number, number>()
  const posY = new Map<number, number>()
  const argLeft = new Map<number, number>([[root, 0]])
  const argTop = new Map<number, number>([[root, 0]])
  const argHead = new Map<number, number>([[root, g.h[root]]])
  for (const v of order) {
    if (inSheaf.has(v)) continue
    const left = argLeft.get(v)!
    const top = argTop.get(v)!
    posX.set(v, left + floorGrid((m.boxW[v] - g.w[v]) / 2, grid))
    posY.set(v, top)
    const rows = m.rows[v]
    if (rows.length === 0) continue
    const blockLeft = left + floorGrid((m.boxW[v] - m.blockW[v]) / 2, grid)
    let y = top + ceilGrid(argHead.get(v)! + gapY, grid)
    for (const row of rows) {
      let cx = blockLeft + floorGrid((m.blockW[v] - row.rowW) / 2, grid)
      for (const b of row.boxes) {
        if (b.type === 2) {
          const sh = b.sheaf!
          sh.leaves.forEach((leaf, index) => {
            const col = index % sh.cols
            const r = Math.floor(index / sh.cols)
            posX.set(leaf, cx + col * sh.strideX + floorGrid((sh.cellW - g.w[leaf]) / 2, grid))
            posY.set(leaf, y + sh.rowTops[r])
          })
          cx = ceilGrid(cx + sh.w + gapX, grid)
        } else {
          argLeft.set(b.node, cx)
          argTop.set(b.node, y)
          argHead.set(b.node, row.head)
          cx = ceilGrid(cx + m.boxW[b.node] + gapX, grid)
        }
      }
      y = ceilGrid(y + row.rowH + gapY, grid)
    }
  }
  return { x: posX, y: posY, width: m.width, height: m.height }
  }
}

// ———————————————————————————————————————————————————————————————————————————
// Variante « cuvette » : un lien parent → enfant ne doit ni passer derrière une fiche ni
// partir sur le côté à travers les frères.
//  - Fait 1 : quand les deux poignées se font face, la courbe reste dans la boîte de ses
//    deux points d'attache ; une fiche hors de cette boîte n'est jamais traversée.
//  - Fait 2 : côté choisi de centre à centre (taille stockée) : |dx| ≥ |dy| → côtés.
// Disposition d'un nœud v (repère : fiche de v en (0, 0)) :
//  - COLONNES latérales d'enfants (feuilles OU sous-arbres) : colonne de droite = boîtes
//    « ancrées à gauche » (fiche de l'enfant en haut à gauche de sa boîte, rien à gauche
//    d'elle), alignées sur x = XR ; colonne de gauche en miroir. Haut de la 1re boîte au
//    niveau du haut de v (racine d'une grappe de forêt : colonnes centrées sur v). Liens
//    droite → gauche : chaque fiche de colonne est dans le cône latéral de v
//    (|dy| ≤ dx − CONE_MARGIN), donc d'après le fait 1 aucune autre boîte de la colonne n'est
//    traversée ; XR juste assez loin pour cela ;
//  - les autres enfants en RANGÉES sous v, centrées, repliées par le facteur s ; variante
//    « cone » : rangée assez basse pour que tous ses enfants soient dans le cône du bas
//    (dy ≥ |dx| + CONE_MARGIN, liens bas → haut) ; variante « flat » : écart normal gapY ;
//  - une rangée qui déborde sous une colonne commence sous le centre de sa dernière fiche
//    (+ COMB_CLEAR), et sous la colonne entière si elle atteint ses boîtes.
// Le nombre d'enfants en colonnes (et leur partage) est choisi par nœud au coût local le plus
// bas : 3·traversées estimées + 2·couchés estimés + aire / AREA_PER_POINT.
// ———————————————————————————————————————————————————————————————————————————

/** Marge du cône (px, centres) : jamais de lien « à 45° » indécis (taille stockée ≠ mesurée). */
const CONE_MARGIN = 44
/** Les rangées commencent au moins à cette distance sous le centre de la dernière fiche d'un peigne. */
const COMB_CLEAR = 44
/** Composantes plus grandes : pas d'estimation des liens (durée), règle de compacité d'origine. */
export const EVAL_MAX_NODES = 150
/** Éléments estimés au plus par rangement (compteur `evalBudget`), sinon par appel (toutes composantes). */
export const EVAL_BUDGET = 240
/** Zoom gardé : au moins cette part du zoom de l'arbre classique choisi par la règle d'origine (`ref`). */
const ZOOM_KEEP = 0.85

/** Options de la variante « cuvette ». */
interface BowlOptions {
  /** Rangées descendues dans le cône du bas (sinon : écart normal gapY). */
  cone: boolean
  /**
   * Forêt : liens de chaque sous-arbre vers les grappes de gauche et de droite. Un enfant placé du
   * côté opposé à ses liens coûte EXT_COST par lien (son lien traverse la grappe).
   */
  ext?: ReadonlyMap<number, readonly [number, number]>
  /** Racine : colonnes centrées sur elle (elles montent au-dessus) ; sinon sous elle. */
  rootUp?: boolean
}

/** Écart vertical entre deux boîtes d'une colonne (px ; constant, il ne suit pas rowGap). */
const COLUMN_GAP = 37

/** Coût estimé d'un lien vers une autre grappe qui part du mauvais côté. */
const EXT_COST = 3

/** Liens couchés d'une colonne : deux fiches à moins de d²/LIE_K de hauteur l'une de l'autre (d = distance des poignées). */
const LIE_K = 1089
/** Aire (px²) qui vaut un point de pénalité dans les choix locaux. */
const AREA_PER_POINT = 100000

/**
 * Disposition d'un sous-arbre dans une boîte. Mode 0 : fiche en haut au centre (rangées) ;
 * mode 1 : fiche en haut à GAUCHE, rien à gauche d'elle (colonne de droite du parent) ;
 * mode 2 : fiche en haut à DROITE, rien à droite d'elle (colonne de gauche du parent).
 */
interface ModeGeo {
  w: number
  h: number
  cardX: number
  cardY: number
  /** Pénalité estimée du sous-arbre (3·traversées + 2·couchés). */
  pen: number
  /** Enfant → décalage de sa boîte, et son mode. */
  offs: Array<[number, number, number, 0 | 1 | 2]>
}

/**
 * Variante « cuvette » : enfants en COLONNES latérales (feuilles ou sous-arbres, fiche du côté de
 * v, atteints de côté) et en rangées sous v, dans le cône du bas.
 */
function bowlTree(
  order: number[],
  kids: Map<number, number[]>,
  root: number,
  g: Graph,
  sp: Spacing,
  opts: BowlOptions
): (s: number) => TreePlacement {
  const { gapX, gapY, grid } = sp
  return (s: number): TreePlacement => {
    const geos = new Map<number, ModeGeo[]>()
    let folded = false

    const nodeGeo = (v: number, children: number[], mode: 0 | 1 | 2, kL: number, kR: number): ModeGeo => {
      const wv = g.w[v]
      const hv = g.h[v]
      const vcx = g.cw[v] / 2
      const vcy = g.ch[v] / 2
      // Les kL premiers enfants à gauche, les kR derniers à droite.
      const left = children.slice(0, kL)
      const right = children.slice(children.length - kR)
      const inCol = new Set<number>([...left, ...right])
      const middle = children.filter((c) => !inCol.has(c))
      const gR = right.map((c) => geos.get(c)![1])
      const gL = left.map((c) => geos.get(c)![2])
      const gM = middle.map((c) => geos.get(c)![0])
      let pen = 0
      for (const x of gR) pen += x.pen
      for (const x of gL) pen += x.pen
      for (const x of gM) pen += x.pen
      if (opts.ext) {
        const ext = opts.ext
        for (const c of left) pen += EXT_COST * (ext.get(c)?.[1] ?? 0)
        for (const c of right) pen += EXT_COST * (ext.get(c)?.[0] ?? 0)
        for (const c of middle) pen += (EXT_COST / 2) * ((ext.get(c)?.[0] ?? 0) + (ext.get(c)?.[1] ?? 0))
      }

      // Colonnes : boîtes empilées (écart COLUMN_GAP), la 1re au niveau du haut de la fiche de v ;
      // à la racine d'une grappe de forêt (opts.rootUp), centrées sur v.
      const column = (list: ModeGeo[]): number[] => {
        const ys: number[] = []
        let y = 0
        for (const b of list) {
          ys.push(y)
          y = ceilGrid(y + b.h + COLUMN_GAP, grid)
        }
        if (!opts.rootUp || v !== root || mode !== 0 || list.length === 0) return ys
        const last = list.length - 1
        const H = ys[last] + list[last].h
        const start = Math.min(0, floorGrid(hv / 2 - H / 2, grid))
        return ys.map((y0) => y0 + start)
      }
      const yR = column(gR)
      const yL = column(gL)
      // Distances : chaque fiche de colonne dans le cône latéral de v.
      let xr = ceilGrid(wv + gapX, grid)
      right.forEach((c, j) => {
        const dy = Math.abs(yR[j] + gR[j].cardY + g.ch[c] / 2 - vcy)
        xr = Math.max(xr, dy + CONE_MARGIN + vcx - g.cw[c] / 2)
      })
      let xl = floorGrid(-gapX, grid)
      left.forEach((c, j) => {
        const dy = Math.abs(yL[j] + gL[j].cardY + g.ch[c] / 2 - vcy)
        xl = Math.min(xl, vcx + g.w[c] - g.cw[c] / 2 - dy - CONE_MARGIN)
      })
      const XR = ceilGrid(xr, grid)
      const XL = floorGrid(xl, grid)

      // Rangées (repli glouton comme la variante classique).
      const rows: number[][] = []
      if (middle.length > 0) {
        if (s === Infinity || middle.length === 1) rows.push(middle.map((_, i) => i))
        else {
          let area = 0
          let widest = 0
          for (const b of gM) {
            area += (b.w + gapX) * (b.h + gapY)
            widest = Math.max(widest, b.w)
          }
          const limit = Math.max(widest, s * Math.sqrt(area))
          let current: number[] = []
          let edge = 0
          gM.forEach((b, i) => {
            if (current.length === 0) {
              current.push(i)
              edge = b.w
              return
            }
            const l = ceilGrid(edge + gapX, grid)
            if (l + b.w <= limit) {
              current.push(i)
              edge = l + b.w
            } else {
              rows.push(current)
              current = [i]
              edge = b.w
            }
          })
          if (current.length > 0) rows.push(current)
          if (rows.length > 1) folded = true
        }
      }
      const rowX: number[][] = []
      const rowW: number[] = []
      const rowH: number[] = []
      const rowLeft: number[] = []
      for (const row of rows) {
        const xs: number[] = []
        let x = 0
        let w = 0
        let h = 0
        row.forEach((i, k) => {
          if (k > 0) x = ceilGrid(w + gapX, grid)
          xs.push(x)
          w = x + gM[i].w
          h = Math.max(h, gM[i].h)
        })
        rowX.push(xs)
        rowW.push(w)
        rowH.push(h)
        let lft = floorGrid(wv / 2 - w / 2, grid)
        if (mode === 1) lft = Math.max(0, lft)
        if (mode === 2) lft = Math.min(lft, floorGrid(wv - w, grid))
        rowLeft.push(lft)
      }
      let blockLeft = 0
      let blockRight = wv
      rows.forEach((_, r) => {
        blockLeft = Math.min(blockLeft, rowLeft[r])
        blockRight = Math.max(blockRight, rowLeft[r] + rowW[r])
      })
      const lowR = right.reduce((m, c, j) => Math.max(m, yR[j] + gR[j].cardY + g.ch[c] / 2), -Infinity)
      const lowL = left.reduce((m, c, j) => Math.max(m, yL[j] + gL[j].cardY + g.ch[c] / 2), -Infinity)
      const bottomR = gR.reduce((m, b, j) => Math.max(m, yR[j] + b.h), 0)
      const bottomL = gL.reduce((m, b, j) => Math.max(m, yL[j] + b.h), 0)

      // Boîtes des colonnes (pour les courbes vers les rangées).
      const rects: Array<[number, number, number, number]> = []
      gR.forEach((b, j) => rects.push([XR - b.cardX, yR[j], b.w, b.h]))
      gL.forEach((b, j) => rects.push([XL - g.w[left[j]] - b.cardX, yL[j], b.w, b.h]))
      const curveHits = (cx: number, top: number, c: number): boolean => {
        const x0 = g.rw[v] / 2
        const y0 = g.rh[v] + 10.5
        const x3 = cx + g.rw[c] / 2
        const y3 = top - 10.5
        if (y3 <= y0) return true
        // Seules les boîtes qui coupent la boîte de la courbe (fait 1) peuvent être touchées.
        const lo = Math.min(x0, x3)
        const hi = Math.max(x0, x3)
        const near = rects.filter(([rx, ry, rw, rh]) => rx + rw - 4 > lo && rx + 4 < hi && ry + rh - 4 > y0 && ry + 4 < y3)
        if (near.length === 0) return false
        const o = 0.5 * (y3 - y0)
        let px = x0
        let py = y0
        for (let i = 1; i <= 24; i++) {
          const t = i / 24
          const u = 1 - t
          const qx = u * u * u * x0 + 3 * u * u * t * x0 + 3 * u * t * t * x3 + t * t * t * x3
          const qy = u * u * u * y0 + 3 * u * u * t * (y0 + o) + 3 * u * t * t * (y3 - o) + t * t * t * y3
          for (const [rx, ry, rw, rh] of near) {
            if (segmentInRect(px, py, qx, qy, rx + 4, ry + 4, rx + rw - 4, ry + rh - 4)) return true
          }
          px = qx
          py = qy
        }
        return false
      }

      // Rangées : sous v ; sous les liens d'une colonne dont elles débordent vers elle ; sous la
      // colonne si elles débordent jusqu'à ses boîtes ; dans le cône ; courbes dégagées.
      const rowTop: number[] = []
      let y = ceilGrid(hv + gapY, grid)
      if (right.length > 0 && blockRight > wv) {
        y = Math.max(y, ceilGrid(lowR + COMB_CLEAR, grid))
        if (blockRight > XR - gapX) y = Math.max(y, ceilGrid(bottomR + gapY, grid))
      }
      if (left.length > 0 && blockLeft < 0) {
        y = Math.max(y, ceilGrid(lowL + COMB_CLEAR, grid))
        if (blockLeft < XL + gapX) y = Math.max(y, ceilGrid(bottomL + gapY, grid))
      }
      let trav = 0
      const fan: number[] = []
      rows.forEach((row, r) => {
        const cardLeft = (k: number): number => rowLeft[r] + rowX[r][k] + gM[row[k]].cardX
        let need = y
        if (opts.cone) {
          row.forEach((i, k) => {
            const c = middle[i]
            const dx = cardLeft(k) + g.cw[c] / 2 - vcx
            need = Math.max(need, Math.abs(dx) + CONE_MARGIN + vcy - g.ch[c] / 2)
          })
        }
        const top = ceilGrid(need, grid)
        if (r === 0 && rects.length > 0) {
          // Courbe vers une fiche au-delà du bord intérieur d'une colonne : estimée gênée si elle
          // touche une boîte de colonne (l'estimation globale mesure ensuite le vrai tracé).
          row.forEach((i, k) => {
            const c = middle[i]
            if (cardLeft(k) + g.rw[c] <= XR && cardLeft(k) >= XL) return
            const dx = cardLeft(k) + g.cw[c] / 2 - vcx
            const dy = top + g.ch[c] / 2 - vcy
            if (Math.abs(dx) < Math.abs(dy) && curveHits(cardLeft(k), top, c)) trav++
          })
        }
        rowTop.push(top)
        y = ceilGrid(top + rowH[r] + gapY, grid)
        trav += r * row.length
        // Éventail du bas : courbure x/y² de chaque lien (liens couchés si trop proches).
        row.forEach((i, k) => {
          const c = middle[i]
          const X = cardLeft(k) + g.rw[c] / 2 - g.rw[v] / 2
          const Y = top - 21 - g.rh[v]
          if (Y > 0) fan.push(X / (Y * Y))
        })
        if (!opts.cone && r === 0) {
          row.forEach((i, k) => {
            const c = middle[i]
            const dx = cardLeft(k) + g.cw[c] / 2 - vcx
            const dy = top + g.ch[c] / 2 - vcy
            if (Math.abs(dx) >= Math.abs(dy)) trav++
          })
        }
      })

      // Liens couchés d'une colonne (estimation par la courbure).
      let lie = 0
      const colLie = (list: number[], ys: number[], gs: ModeGeo[], d: number): void => {
        const thr = (d * d) / LIE_K
        for (let i = 0; i < list.length; i++)
          for (let j = i + 1; j < list.length; j++) {
            const a = ys[i] + gs[i].cardY + g.ch[list[i]] / 2
            const b = ys[j] + gs[j].cardY + g.ch[list[j]] / 2
            if (Math.abs(a - b) < thr) lie++
          }
      }
      colLie(right, yR, gR, XR - wv - 21)
      colLie(left, yL, gL, -XL - 21)
      fan.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      for (let i = 0; i < fan.length; i++)
        for (let j = i + 1; j < fan.length && fan[j] - fan[i] < 1 / LIE_K; j++) lie++

      // Boîte.
      let minX = Math.min(0, blockLeft)
      let maxX = Math.max(wv, blockRight)
      let minY = 0
      let maxY = hv
      gL.forEach((b, j) => {
        minX = Math.min(minX, XL - g.w[left[j]] - b.cardX)
        minY = Math.min(minY, yL[j])
        maxY = Math.max(maxY, yL[j] + b.h)
      })
      gR.forEach((b, j) => {
        maxX = Math.max(maxX, XR - b.cardX + b.w)
        minY = Math.min(minY, yR[j])
        maxY = Math.max(maxY, yR[j] + b.h)
      })
      rows.forEach((_, r) => (maxY = Math.max(maxY, rowTop[r] + rowH[r])))
      const shift = -minX
      const down = -minY
      const offs: Array<[number, number, number, 0 | 1 | 2]> = []
      rows.forEach((row, r) => row.forEach((i, k) => offs.push([middle[i], rowLeft[r] + rowX[r][k] + shift, rowTop[r] + down, 0])))
      gR.forEach((b, j) => offs.push([right[j], XR - b.cardX + shift, yR[j] + down, 1]))
      gL.forEach((b, j) => offs.push([left[j], XL - g.w[left[j]] - b.cardX + shift, yL[j] + down, 2]))
      return { w: maxX - minX, h: maxY - minY, cardX: shift, cardY: down, pen: pen + 3 * trav + 2 * lie, offs }
    }

    const costOf = (m: ModeGeo): number => m.pen + (m.w * m.h) / AREA_PER_POINT
    for (let i = order.length - 1; i >= 0; i--) {
      const v = order[i]
      const children = kids.get(v)!
      if (children.length === 0) {
        const leaf: ModeGeo = { w: g.w[v], h: g.h[v], cardX: 0, cardY: 0, pen: 0, offs: [] }
        geos.set(v, [leaf, leaf, leaf])
        continue
      }
      const n = children.length
      const steps: number[] = []
      for (let k = 0; k <= n; k += k < 12 ? 1 : k < 24 ? 2 : 4) steps.push(k)
      if (steps[steps.length - 1] !== n) steps.push(n)
      const pick = (mode: 0 | 1 | 2): ModeGeo => {
        let best: ModeGeo | null = null
        const consider = (kL: number, kR: number): void => {
          const geo = nodeGeo(v, children, mode, kL, kR)
          if (!best || costOf(geo) < costOf(best)) best = geo
        }
        for (const k of steps) {
          if (mode === 0) {
            consider(Math.floor(k / 2), k - Math.floor(k / 2))
            if (k >= 2) consider(0, k)
            if (k >= 2 && opts.ext) consider(k, 0)
          } else if (mode === 1) consider(0, k)
          else consider(k, 0)
        }
        return best!
      }
      // Les modes 1 et 2 ne servent qu'aux enfants (jamais à la racine).
      if (v === root) {
        const only = pick(0)
        geos.set(v, [only, only, only])
      } else geos.set(v, [pick(0), pick(1), pick(2)])
    }

    // Placement (pré-ordre) : chaque enfant dans le mode choisi par son parent.
    const x = new Map<number, number>()
    const y = new Map<number, number>()
    const originX = new Map<number, number>([[root, 0]])
    const originY = new Map<number, number>([[root, 0]])
    const modeOf = new Map<number, 0 | 1 | 2>([[root, 0]])
    for (const v of order) {
      const geo = geos.get(v)![modeOf.get(v)!]
      const ox = originX.get(v)!
      const oy = originY.get(v)!
      x.set(v, ox + geo.cardX)
      y.set(v, oy + geo.cardY)
      for (const [c, cx, cy, m] of geo.offs) {
        originX.set(c, ox + cx)
        originY.set(c, oy + cy)
        modeOf.set(c, m)
      }
    }
    const top = geos.get(root)![0]
    return { x, y, width: top.w, height: top.h, unfolded: !folded }
  }
}

/** Le segment entre-t-il dans le rectangle ouvert ? (Liang–Barsky) */
function segmentInRect(x0: number, y0: number, x1: number, y1: number, rx0: number, ry0: number, rx1: number, ry1: number): boolean {
  if (rx1 <= rx0 || ry1 <= ry0) return false
  let t0 = 0
  let t1 = 1
  const dx = x1 - x0
  const dy = y1 - y0
  const p = [-dx, dx, -dy, dy]
  const q = [x0 - rx0, rx1 - x0, y0 - ry0, ry1 - y0]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] <= 0) return false
    } else {
      const r = q[i] / p[i]
      if (p[i] < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t1 - t0 > 1e-9
}

/** Nombre minimal de maillons par rangée d'une chaîne (≤ cette taille : une seule rangée). */
const MIN_CHAIN_COLUMNS = 6

/**
 * Chaîne (degré ≤ 2 partout, boucle comprise, §2.4) : de gauche à droite, repliée en
 * serpentin (rangées alternées) pour rester lisible. Départ : extrémité de plus petit
 * rang (boucle : élément de plus petit rang) ; maillon suivant : voisin non visité de
 * plus petit rang.
 */
function layoutChain(members: number[], g: Graph, sp: Spacing, maxRowWidth: number): ComponentLayout {
  const { gapX, gapY, grid } = sp
  const inComponent = new Set(members)
  const ends = members.filter((v) => g.adj[v].length <= 1)
  const start = (ends.length > 0 ? ends : members)[0]
  const sequence: number[] = []
  const seen = new Set<number>()
  let current: number | undefined = start
  while (current !== undefined && !seen.has(current)) {
    seen.add(current)
    sequence.push(current)
    current = g.adj[current].find((u) => inComponent.has(u) && !seen.has(u))
  }
  // Filet de sécurité (inatteignable pour une composante connexe de degré ≤ 2).
  for (const v of members) if (!seen.has(v)) sequence.push(v)

  const n = sequence.length
  let cellW = 0
  let cellH = 0
  for (const v of sequence) {
    cellW = Math.max(cellW, g.w[v])
    cellH = Math.max(cellH, g.h[v])
  }
  const stride = ceilGrid(cellW + gapX, grid)
  const ideal = Math.round(Math.sqrt((TARGET_ASPECT * n * (cellH + gapY)) / stride))
  let columns = Math.min(n, Math.max(MIN_CHAIN_COLUMNS, ideal))
  if (Number.isFinite(maxRowWidth)) {
    columns = Math.min(columns, Math.max(1, Math.floor((maxRowWidth - cellW) / stride) + 1))
  }
  const rows = Math.ceil(n / columns)
  const rowStride = ceilGrid(cellH + gapY, grid)
  const at = new Map<number, Point>()
  sequence.forEach((v, index) => {
    const row = Math.floor(index / columns)
    const offset = index % columns
    const col = row % 2 === 0 ? offset : columns - 1 - offset
    at.set(v, { x: col * stride, y: row * rowStride })
  })
  return {
    x: members.map((v) => at.get(v)!.x),
    y: members.map((v) => at.get(v)!.y),
    width: (columns - 1) * stride + cellW,
    height: (rows - 1) * rowStride + cellH,
    anchor: start,
    chain: true
  }
}

function sanitizeViewport(viewport: { width: number; height: number } | undefined): { width: number; height: number } {
  const width = finiteOr(viewport?.width, NaN)
  const height = finiteOr(viewport?.height, NaN)
  return width > 0 && height > 0 ? { width, height } : REF_VIEWPORT
}

function maxWidthOf(value: number | undefined): number {
  return typeof value === 'number' && !Number.isNaN(value) ? value : Infinity
}

/** Blocs des composantes reliées (≥ 2 éléments), dans l'ordre de placement ; isolés ignorés. */
export function layoutLinkedBlocks(nodes: LayoutRect[], edges: LayoutEdge[], opts: LayoutOptions = {}): LayoutBlock[] {
  const gapX = Math.max(0, finiteOr(opts.gapX, DEFAULTS.gapX))
  const gapY = Math.max(0, finiteOr(opts.gapY, DEFAULTS.gapY))
  const grid = gridOf(opts.grid)
  const maxLeavesPerRow =
    opts.maxLeavesPerRow !== undefined && Number.isFinite(opts.maxLeavesPerRow)
      ? Math.max(1, Math.floor(opts.maxLeavesPerRow))
      : undefined
  // Écart entre rangées d'une gerbe : plus serré qu'un niveau d'arbre.
  const rowGap = Math.max(Math.min(gapY, 30), Math.round(gapY / 3))
  const sp: Spacing = { gapX, gapY, rowGap, grid, maxLeavesPerRow }
  const viewport = sanitizeViewport(opts.viewport)
  const maxRowWidth = maxWidthOf(opts.maxRowWidth)

  const sizes = new Map<string, { w: number; h: number; rw: number; rh: number; cw: number; ch: number }>()
  for (const node of (nodes ?? []) as ZonedLayoutRect[]) {
    if (!node || typeof node.id !== 'string' || sizes.has(node.id)) continue
    const rw = Math.max(1, finiteOr(node.width, 1))
    const rh = Math.max(1, finiteOr(node.height, 1))
    const cw = finiteOr(node.centerWidth, NaN)
    const ch = finiteOr(node.centerHeight, NaN)
    sizes.set(node.id, {
      w: quantize(node.width, grid),
      h: quantize(node.height, grid),
      rw,
      rh,
      cw: cw > 0 ? cw : rw,
      ch: ch > 0 ? ch : rh
    })
  }
  const rank = rankIndex(sizes.keys(), opts.rank)
  const ids: string[] = []
  for (const [id, index] of rank) ids[index] = id
  const neighbours: Array<Set<number>> = ids.map(() => new Set())
  for (const edge of edges ?? []) {
    if (!edge || edge.source === edge.target) continue
    const a = rank.get(edge.source)
    const b = rank.get(edge.target)
    if (a === undefined || b === undefined) continue
    neighbours[a].add(b)
    neighbours[b].add(a)
  }
  const graph: Graph = {
    ids,
    w: ids.map((id) => sizes.get(id)!.w),
    h: ids.map((id) => sizes.get(id)!.h),
    adj: neighbours.map((set) => [...set].sort((a, b) => a - b)),
    rw: ids.map((id) => sizes.get(id)!.rw),
    rh: ids.map((id) => sizes.get(id)!.rh),
    cw: ids.map((id) => sizes.get(id)!.cw),
    ch: ids.map((id) => sizes.get(id)!.ch)
  }
  const bfs = new Bfs(ids.length, graph.adj)
  const seen = new Uint8Array(ids.length)
  const blocks: Array<LayoutBlock & { anchorRank: number }> = []
  const components: number[][] = []
  for (let start = 0; start < ids.length; start++) {
    if (seen[start] || graph.adj[start].length === 0) continue
    const members = bfs.run(start).order.sort((a, b) => a - b)
    for (const v of members) seen[v] = 1
    components.push(members)
  }
  // Budget d'estimation des liens (durée) : les plus grandes composantes d'abord (puis rang),
  // chacune ≤ EVAL_MAX_NODES, au plus EVAL_BUDGET éléments en tout ; les autres gardent la
  // règle d'origine (variante classique).
  const evaluated = new Set<number>()
  const pool = opts.evalBudget ?? { left: EVAL_BUDGET }
  ;[...components.keys()]
    .sort((a, b) => {
      const na = components[a].length
      const nb = components[b].length
      if (na !== nb) return na > nb ? -1 : 1
      const ra = components[a][0]
      const rb = components[b][0]
      return ra < rb ? -1 : ra > rb ? 1 : 0
    })
    .forEach((i) => {
      const n = components[i].length
      if (n <= EVAL_MAX_NODES && n <= pool.left) {
        evaluated.add(i)
        pool.left -= n
      }
    })
  const grappeBudget = { left: GRAPPE_SEARCH_BUDGET }
  // Forme radiale : le BUDGET ne départage jamais deux groupes. Si une composante qui s'y prête est
  // hors du budget d'estimation, aucune n'est essayée (sinon des groupes semblables différeraient
  // selon l'ordre de traitement). Une composante essayée peut garder l'arbre pour une raison qui lui
  // est propre (trop grande pour le zoom, trop allongée, plus de défauts, rosace) : les autres
  // restent radiales, une petite recherche ne perd pas sa forme à cause d'un gros voisin.
  const isChain = (members: number[]): boolean => members.every((v) => graph.adj[v].length <= 2)
  const radial = new Set<number>()
  let turns = 0
  if (opts.radial === true && maxLeavesPerRow === undefined) {
    components.forEach((members, i) => {
      if (members.length <= EVAL_MAX_NODES && !isChain(members) && radialShape(members, graph.adj)) radial.add(i)
    })
    if ([...radial].every((i) => evaluated.has(i))) turns = radialTurns([...radial].map((i) => components[i].length))
  }
  for (const [index, members] of components.entries()) {
    const chain = isChain(members)
    let layout: ComponentLayout = chain
      ? layoutChain(members, graph, sp, maxRowWidth)
      : layoutTree(
          members,
          graph,
          bfs,
          sp,
          viewport,
          maxRowWidth,
          evaluated.has(index) && sp.maxLeavesPerRow === undefined,
          radial.has(index) ? turns : 0
        )
    // Rosace : étoile de STAR_LEAVES à STAR_MAX_LEAVES feuilles (règle de structure seule), gardée
    // si elle tient en largeur et garde le rapport ≤ 3:1 (ou < 30 éléments) ; sinon l'arbre.
    if (!chain && maxLeavesPerRow === undefined && evaluated.has(index)) {
      let leaves = 0
      for (const v of members) {
        let n = 0
        for (const u of graph.adj[v]) if (graph.adj[u].length === 1) n++
        if (n > leaves) leaves = n
      }
      if (leaves >= STAR_LEAVES && leaves <= STAR_MAX_LEAVES) {
        const grappe = layoutGrappe({
          members,
          adj: graph.adj,
          w: graph.w,
          h: graph.h,
          rw: graph.rw,
          rh: graph.rh,
          cw: graph.cw,
          ch: graph.ch,
          gapX,
          gapY,
          rowGap,
          grid,
          viewport,
          maxRowWidth,
          root: chooseRoot(members, graph, bfs),
          budget: grappeBudget
        })
        const ratio = Math.max(grappe.width / grappe.height, grappe.height / grappe.width)
        if (grappe.width <= maxRowWidth && (ratio <= FIT_MAX_RATIO || members.length < FIT_MIN_ITEMS)) {
          layout = { ...grappe, chain: false }
        }
      }
    }
    blocks.push({
      key: `${chain ? 'chain' : 'tree'}:${ids[layout.anchor]}`,
      items: members.map((v, index) => ({ id: ids[v], x: layout.x[index], y: layout.y[index], w: graph.w[v], h: graph.h[v] })),
      width: layout.width,
      height: layout.height,
      anchorId: ids[layout.anchor],
      anchorRank: layout.anchor
    })
  }
  // Ordre de placement : plus d'éléments d'abord, puis rang de l'ancre (total : id compris).
  blocks.sort((a, b) => b.items.length - a.items.length || a.anchorRank - b.anchorRank)
  return blocks.map(({ anchorRank: _rank, ...block }) => block)
}

// ———————————————————————————————————————————————————————————————————————————
// Placement des blocs (§2.5) : étagères, ancre, dégagement en 4 directions.
// ———————————————————————————————————————————————————————————————————————————

function cellOf(value: number): number {
  return Math.min(CELL_LIMIT, Math.max(-CELL_LIMIT, Math.floor(value / BUCKET)))
}

/** Index spatial : seaux carrés de 512 px ; `query` rend les obstacles proches, sans doublon, par ordre d'insertion. */
class ObstacleIndex {
  private readonly boxes: Box[] = []
  private readonly buckets = new Map<number, number[]>()
  /** Rectangles trop grands pour être répartis : toujours renvoyés. */
  private readonly wide: number[] = []
  private readonly marks: number[] = []
  private stamp = 0

  get size(): number {
    return this.boxes.length
  }

  all(): readonly Box[] {
    return this.boxes
  }

  add(box: Box): void {
    const index = this.boxes.length
    this.boxes.push(box)
    this.marks.push(0)
    const x0 = cellOf(box.x)
    const x1 = cellOf(box.x + box.width)
    const y0 = cellOf(box.y)
    const y1 = cellOf(box.y + box.height)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_BUCKETS) {
      this.wide.push(index)
      return
    }
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const key = bx * KEY_STRIDE + by
        const list = this.buckets.get(key)
        if (list) list.push(index)
        else this.buckets.set(key, [index])
      }
    }
  }

  query(box: Box, margin: number): Box[] {
    const x0 = cellOf(box.x - margin)
    const x1 = cellOf(box.x + box.width + margin)
    const y0 = cellOf(box.y - margin)
    const y1 = cellOf(box.y + box.height + margin)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_BUCKETS) return [...this.boxes]
    const stamp = ++this.stamp
    const found: number[] = []
    for (const index of this.wide) {
      this.marks[index] = stamp
      found.push(index)
    }
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const list = this.buckets.get(bx * KEY_STRIDE + by)
        if (!list) continue
        for (const index of list) {
          if (this.marks[index] === stamp) continue
          this.marks[index] = stamp
          found.push(index)
        }
      }
    }
    found.sort((a, b) => a - b)
    return found.map((index) => this.boxes[index])
  }
}

/** Ce qu'il faut encore parcourir dans la direction `dir` pour dégager `r` de `o`. */
function needAlong(dir: number, r: Box, o: Box, margin: number): number {
  switch (dir) {
    case 0:
      return o.y + o.height + margin - r.y // bas
    case 1:
      return o.x + o.width + margin - r.x // droite
    case 2:
      return r.y + r.height + margin - o.y // haut
    default:
      return r.x + r.width + margin - o.x // gauche
  }
}

/** Directions du dégagement : 0 bas, 1 droite, 2 haut, 3 gauche. */
const ALL_DIRECTIONS: readonly number[] = Object.freeze([0, 1, 2, 3])
const RIGHT_ONLY: readonly number[] = Object.freeze([1])

/**
 * Dégagement (§2.5.3) : plus court décalage dans l'ordre bas, droite, haut, gauche.
 * `directions` restreint les directions essayées (blocs suivants d'une région ordonnée :
 * vers la droite seulement).
 */
function clearWithIndex(
  rects: Box[],
  index: ObstacleIndex,
  margin: number,
  grid: number,
  directions: readonly number[] = ALL_DIRECTIONS
): Point {
  if (rects.length === 0 || index.size === 0) return { x: 0, y: 0 }
  let blocked = false
  search: for (const r of rects) {
    for (const o of index.query(r, margin)) {
      if (hits(r, o, margin)) {
        blocked = true
        break search
      }
    }
  }
  if (!blocked) return { x: 0, y: 0 }
  const tried = directions.length > 0 ? directions : ALL_DIRECTIONS
  let bestD = Infinity
  let bestDir = tried[0]
  for (const dir of tried) {
    const dx = dir === 1 ? 1 : dir === 3 ? -1 : 0
    const dy = dir === 0 ? 1 : dir === 2 ? -1 : 0
    let d = 0
    let found = false
    for (let guard = 0; guard < CLEAR_GUARD; guard++) {
      let need = 0
      for (const r0 of rects) {
        const r = { x: r0.x + dx * d, y: r0.y + dy * d, width: r0.width, height: r0.height }
        for (const o of index.query(r, margin)) {
          if (!hits(r, o, margin)) continue
          const value = needAlong(dir, r, o, margin)
          if (value > need) need = value
        }
      }
      if (need <= 0) {
        found = true
        break
      }
      d = ceilGrid(d + need, grid)
      // Une direction plus lointaine que la meilleure ne peut plus gagner.
      if (d >= bestD) break
    }
    if (d >= bestD) continue
    if (!found) {
      // Au-delà de TOUS les obstacles dans cette direction.
      let beyond = 0
      for (const r0 of rects) {
        for (const o of index.all()) beyond = Math.max(beyond, needAlong(dir, r0, o, margin))
      }
      d = ceilGrid(Math.max(d, beyond), grid)
    }
    if (d < bestD) {
      bestD = d
      bestDir = dir
    }
  }
  switch (bestDir) {
    case 0:
      return { x: 0, y: bestD }
    case 1:
      return { x: bestD, y: 0 }
    case 2:
      return { x: 0, y: -bestD }
    default:
      return { x: -bestD, y: 0 }
  }
}

/** Décalage minimal (4 directions) qui dégage `rects` des obstacles (§2.5.3). Exporté pour les tests. */
export function clearBlock(rects: Box[], obstacles: Box[], margin: number, grid: number): Point {
  const index = new ObstacleIndex()
  for (const obstacle of sanitizeBoxes(obstacles)) index.add(obstacle)
  return clearWithIndex(sanitizeBoxes(rects), index, Math.max(0, finiteOr(margin, 0)), gridOf(grid))
}

interface Shelf {
  x: number[]
  y: number[]
  /** Rangée de chaque bloc (0, 1, …) : sert aux régions ordonnées. */
  row: number[]
  width: number
  height: number
}

function blockWidth(block: LayoutBlock): number {
  return Math.max(0, finiteOr(block.width, 0))
}

function blockHeight(block: LayoutBlock): number {
  return Math.max(0, finiteOr(block.height, 0))
}

/** Étagères relatives (§2.5.1). */
function shelve(
  region: PlaceRegion,
  defaultLimit: number | undefined,
  componentGap: number,
  maxRowWidth: number | undefined,
  grid: number
): Shelf {
  const gap = Math.max(0, finiteOr(region.gap, componentGap))
  let limit: number
  if (typeof region.maxRowWidth === 'number' && !Number.isNaN(region.maxRowWidth)) limit = region.maxRowWidth
  else if (defaultLimit !== undefined) limit = defaultLimit
  else {
    let area = 0
    let widest = 0
    for (const b of region.blocks) {
      area += (blockWidth(b) + gap) * (blockHeight(b) + gap)
      widest = Math.max(widest, blockWidth(b))
    }
    limit = Math.max(widest, Math.ceil(TARGET_ASPECT * Math.sqrt(area)))
  }
  if (maxRowWidth !== undefined) limit = Math.min(limit, maxRowWidth)
  const maxPerRow =
    typeof region.maxPerRow === 'number' && region.maxPerRow >= 1 ? Math.floor(region.maxPerRow) : Infinity
  const xs: number[] = []
  const ys: number[] = []
  const rows: number[] = []
  let x = 0
  let y = 0
  let rowH = 0
  let count = 0
  let row = 0
  let width = 0
  let height = 0
  for (const b of region.blocks) {
    const w = blockWidth(b)
    const h = blockHeight(b)
    if (count > 0 && (b.newRow === true || x + w > limit || count >= maxPerRow)) {
      x = 0
      y = ceilGrid(y + rowH + gap, grid)
      rowH = 0
      count = 0
      row++
    }
    xs.push(x)
    ys.push(y)
    rows.push(row)
    width = Math.max(width, x + w)
    height = Math.max(height, y + h)
    x = ceilGrid(x + w + gap, grid)
    rowH = Math.max(rowH, h)
    count++
  }
  return { x: xs, y: ys, row: rows, width, height }
}

function usableRegion(region: PlaceRegion | null | undefined): PlaceRegion | null {
  if (!region || !Array.isArray(region.blocks)) return null
  const blocks = region.blocks.filter((b) => b && Array.isArray(b.items) && b.items.length > 0)
  return { ...region, blocks }
}

/** Positions ABSOLUES de tous les éléments des blocs (§2.5). `current` : positions actuelles (au moins les ancres). */
export function placeBlocks(
  primary: PlaceRegion,
  side: PlaceRegion | null,
  current: ReadonlyMap<string, Point>,
  opts: PlaceOptions = {}
): Map<string, Point> {
  const grid = gridOf(opts.grid)
  const margin = Math.max(0, finiteOr(opts.margin, DEFAULTS.gapX))
  const componentGap = Math.max(0, finiteOr(opts.componentGap, DEFAULTS.componentGap))
  const maxRowWidth =
    typeof opts.maxRowWidth === 'number' && !Number.isNaN(opts.maxRowWidth) ? opts.maxRowWidth : undefined
  let main = usableRegion(primary) ?? { blocks: [] }
  let band = usableRegion(side)
  if (main.blocks.length === 0 && band) {
    main = band
    band = null
  }
  const out = new Map<string, Point>()
  if (main.blocks.length === 0) return out

  const P = shelve(main, undefined, componentGap, maxRowWidth, grid)
  const relX = [...P.x]
  const relY = [...P.y]
  const blocks = [...main.blocks]
  // Région ordonnée (§2.5.3, colonnes de dates, groupes par famille) : région (0 principale,
  // 1 bande) et rangée de chaque bloc, écart et drapeau de chaque région.
  const regionOf: number[] = main.blocks.map(() => 0)
  const rowOf: number[] = [...P.row]
  const regionGap = (region: PlaceRegion): number => Math.max(0, finiteOr(region.gap, componentGap))
  const gaps = [regionGap(main), band ? regionGap(band) : 0]
  const ordered = [main.ordered === true, band?.ordered === true]
  if (band && band.blocks.length > 0) {
    // À droite, ou dessous si la réunion est plus proche de 16:10.
    const right = shelve(band, undefined, componentGap, maxRowWidth, grid)
    const offRight = ceilGrid(P.width + componentGap, grid)
    const rightW = offRight + right.width
    const rightH = Math.max(P.height, right.height)
    let widestBand = 0
    for (const b of band.blocks) widestBand = Math.max(widestBand, blockWidth(b))
    const below = shelve(band, Math.max(P.width, widestBand), componentGap, maxRowWidth, grid)
    const offBelow = ceilGrid(P.height + componentGap, grid)
    const belowW = Math.max(P.width, below.width)
    const belowH = offBelow + below.height
    const score = (w: number, h: number): number => Math.abs(Math.log(w / h) - Math.log(TARGET_ASPECT))
    let useRight = score(rightW, rightH) <= score(belowW, belowH)
    if (maxRowWidth !== undefined && rightW > maxRowWidth) useRight = false
    band.blocks.forEach((b, i) => {
      blocks.push(b)
      relX.push(useRight ? right.x[i] + offRight : below.x[i])
      relY.push(useRight ? right.y[i] : below.y[i] + offBelow)
      regionOf.push(1)
      rowOf.push(useRight ? right.row[i] : below.row[i])
    })
  }

  const index = new ObstacleIndex()
  for (const obstacle of sanitizeBoxes(opts.obstacles)) index.add(obstacle)

  // Ancre : coin de zone, sinon l'élément d'ancrage du 1er bloc garde sa place (calée).
  const first = blocks[0]
  let candX = 0
  let candY = 0
  const ax = finiteOr(opts.anchorAt?.x, NaN)
  const ay = finiteOr(opts.anchorAt?.y, NaN)
  if (opts.anchorAt && Number.isFinite(ax) && Number.isFinite(ay)) {
    candX = ceilGrid(ax, grid)
    candY = ceilGrid(ay, grid)
  } else {
    const at = current.get(first.anchorId)
    const item = first.items.find((it) => it.id === first.anchorId) ?? first.items[0]
    if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
      candX = snapRound(at.x, grid) - item.x
      candY = snapRound(at.y, grid) - item.y
    }
  }
  let baseX = 0
  let baseY = 0
  /** Région ordonnée : base tirée de la position FINALE de son 1er bloc (null avant). */
  const regionBase: Array<Point | null> = [null, null]
  let prevRight = 0
  blocks.forEach((block, i) => {
    const region = regionOf[i]
    const rb = ordered[region] ? regionBase[region] : null
    let cx: number
    let cy: number
    if (i === 0) {
      cx = candX
      cy = candY
    } else if (rb) {
      // Bloc suivant d'une région ordonnée : à sa place relative dans la région, et jamais
      // avant la fin du bloc précédent de la même rangée (décalage reporté).
      cx = rb.x + relX[i]
      cy = rb.y + relY[i]
      if (regionOf[i - 1] === region && rowOf[i - 1] === rowOf[i]) {
        cx = Math.max(cx, ceilGrid(prevRight + gaps[region], grid))
      }
    } else {
      cx = baseX + relX[i]
      cy = baseY + relY[i]
    }
    const rects = block.items.map((it) => ({ x: cx + it.x, y: cy + it.y, width: it.w, height: it.h }))
    // Région ordonnée : vers la droite seulement, ce qui garde la rangée et l'ordre en x.
    const shift = clearWithIndex(rects, index, margin, grid, rb ? RIGHT_ONLY : ALL_DIRECTIONS)
    const fx = cx + shift.x
    const fy = cy + shift.y
    // Les blocs suivants se placent par rapport à la position FINALE du premier (point fixe).
    if (i === 0) {
      baseX = fx - relX[0]
      baseY = fy - relY[0]
    }
    if (ordered[region] && !rb) regionBase[region] = { x: fx - relX[i], y: fy - relY[i] }
    prevRight = fx + blockWidth(block)
    for (const it of block.items) prevRight = Math.max(prevRight, fx + finiteOr(it.x + it.w, 0))
    for (const it of block.items) {
      out.set(it.id, { x: fx + it.x, y: fy + it.y })
      index.add({ x: fx + it.x, y: fy + it.y, width: it.w, height: it.h })
    }
  })
  return out
}

// ———————————————————————————————————————————————————————————————————————————
// API historique : autoLayout (nœuds reliés seulement) et variante à zones.
// ———————————————————————————————————————————————————————————————————————————

function uniqueById<T extends { id: string }>(nodes: ReadonlyArray<T>): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const node of nodes ?? []) {
    if (!node || typeof node.id !== 'string' || seen.has(node.id)) continue
    seen.add(node.id)
    out.push(node)
  }
  return out
}

/** Arbres de `members` placés hors de `obstacles` ; les membres sans lien restent en place (obstacles). */
function arrangeLinked(
  members: LayoutRect[],
  edges: LayoutEdge[],
  opts: LayoutOptions,
  ctx: { obstacles: Box[]; anchorAt?: Point; maxRowWidth?: number; viewport?: { width: number; height: number } }
): Map<string, Point> {
  const grid = gridOf(opts.grid)
  const maxRowWidth = ctx.maxRowWidth ?? opts.maxRowWidth
  const blocks = layoutLinkedBlocks(members, edges, {
    ...opts,
    obstacles: undefined,
    viewport: ctx.viewport ?? opts.viewport,
    maxRowWidth
  })
  if (blocks.length === 0) return new Map()
  const inTree = new Set<string>()
  for (const block of blocks) for (const item of block.items) inTree.add(item.id)
  const obstacles = [...ctx.obstacles]
  const current = new Map<string, Point>()
  for (const node of members) {
    const at = { x: finiteOr(node.x, 0), y: finiteOr(node.y, 0) }
    current.set(node.id, at)
    if (!inTree.has(node.id)) {
      obstacles.push({ ...at, width: quantize(node.width, grid), height: quantize(node.height, grid) })
    }
  }
  return placeBlocks({ blocks }, null, current, {
    grid,
    margin: Math.max(0, finiteOr(opts.gapX, DEFAULTS.gapX)),
    componentGap: Math.max(0, finiteOr(opts.componentGap, DEFAULTS.componentGap)),
    obstacles,
    anchorAt: ctx.anchorAt,
    maxRowWidth
  })
}

/** Seules les positions qui changent, par id. */
function changedOnly(nodes: ReadonlyArray<LayoutRect>, positions: ReadonlyMap<string, Point>): Map<string, Point> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const moves = new Map<string, Point>()
  for (const id of [...positions.keys()].sort(cmpStr)) {
    const node = byId.get(id)
    const p = positions.get(id)!
    if (node && (p.x !== node.x || p.y !== node.y)) moves.set(id, p)
  }
  return moves
}

/**
 * Réorganise les nœuds RELIÉS de `nodes` (les nœuds sans lien dans le périmètre
 * ne bougent pas et deviennent des obstacles). Retourne uniquement les nœuds
 * dont la position change (coordonnées calées sur `opts.grid`).
 */
export function autoLayout(nodes: LayoutRect[], edges: LayoutEdge[], opts: LayoutOptions = {}): Map<string, Point> {
  const list = uniqueById(nodes)
  const positions = arrangeLinked(list, edges ?? [], opts, {
    obstacles: sanitizeBoxes(opts.obstacles),
    maxRowWidth: opts.maxRowWidth,
    viewport: opts.viewport
  })
  return changedOnly(list, positions)
}

/**
 * Place de nouveaux nœuds (résultats de module) en grille compacte autour d'un
 * nœud « graine » : de préférence à sa DROITE (rangées de 6 au plus, qui
 * s'empilent vers le bas), sinon dessous ; le bloc s'éloigne jusqu'à ne plus
 * toucher aucun obstacle. Les éléments ne se chevauchent jamais entre eux.
 */
export function placeAround(
  seed: LayoutRect,
  items: Array<{ id: string; width: number; height: number }>,
  obstacles: Array<Omit<LayoutRect, 'id'>>,
  opts: { gap?: number } = {}
): Map<string, Point> {
  const result = new Map<string, Point>()
  if (items.length === 0) return result
  const gap = Math.max(0, Math.round(finiteOr(opts.gap, 40)))
  const columns = Math.min(6, items.length)
  const rows = Math.ceil(items.length / columns)
  const cellW = Math.max(...items.map((item) => Math.max(1, Math.ceil(finiteOr(item.width, 1)))))
  const cellH = Math.max(...items.map((item) => Math.max(1, Math.ceil(finiteOr(item.height, 1)))))
  // Les rangées sont plus espacées que les colonnes : les liens y passent.
  const colGap = gap
  const rowGap = gap
  const blockW = columns * cellW + (columns - 1) * colGap
  // Hauteur PAR rangée (la plus haute fiche de la rangée) : une fiche haute (beaucoup
  // de champs) repousse les rangées suivantes au lieu d'être recouverte par elles.
  const rowHeights: number[] = []
  items.forEach((item, index) => {
    const row = Math.floor(index / columns)
    const height = Math.max(1, Math.ceil(finiteOr(item.height, 1)))
    rowHeights[row] = Math.max(rowHeights[row] ?? 0, height)
  })
  const rowTops: number[] = []
  let blockH = 0
  for (let row = 0; row < rows; row++) {
    rowTops.push(blockH + row * rowGap)
    blockH += rowHeights[row]
  }
  blockH += (rows - 1) * rowGap
  const seedX = Math.round(finiteOr(seed.x, 0))
  const seedY = Math.round(finiteOr(seed.y, 0))
  const seedW = Math.max(1, Math.ceil(finiteOr(seed.width, 1)))
  const seedH = Math.max(1, Math.ceil(finiteOr(seed.height, 1)))
  const boxes: Box[] = [
    { x: seedX, y: seedY, width: seedW, height: seedH },
    ...obstacles
      .filter((o) => o && [o.x, o.y, o.width, o.height].every((v) => Number.isFinite(v)))
      .map((o) => ({ x: o.x, y: o.y, width: o.width, height: o.height }))
  ]
  const free = (x: number, y: number): boolean =>
    !boxes.some((box) => hits({ x, y, width: blockW, height: blockH }, box, gap))

  // Candidats : à droite (aligné sur le haut de la graine), puis dessous ; chacun
  // s'éloigne pas à pas. La distance maximale couvre toute l'étendue des obstacles.
  const extent = boxes.reduce(
    (acc, box) => Math.max(acc, Math.abs(box.x) + box.width, Math.abs(box.y) + box.height),
    0
  )
  const step = Math.max(20, Math.round(Math.min(cellW, cellH) / 2))
  const maxSteps = Math.ceil((2 * extent + blockW + blockH) / step) + 2
  const rightX = seedX + seedW + gap * 2
  const belowY = seedY + seedH + gap * 2
  let origin: Point | null = null
  for (let k = 0; k <= maxSteps && !origin; k++) {
    // À droite : on descend d'abord (empilement naturel), puis on s'écarte.
    const candidates: Point[] = [
      { x: rightX, y: seedY + k * step },
      { x: seedX, y: belowY + k * step },
      { x: rightX + k * step, y: seedY }
    ]
    for (const candidate of candidates) {
      if (free(candidate.x, candidate.y)) {
        origin = candidate
        break
      }
    }
  }
  // Ultime recours (inatteignable en pratique) : sous TOUS les obstacles.
  if (!origin) {
    const bottom = boxes.reduce((acc, box) => Math.max(acc, box.y + box.height), seedY + seedH)
    origin = { x: seedX, y: Math.ceil(bottom) + gap * 2 }
  }
  items.forEach((item, index) => {
    const row = Math.floor(index / columns)
    const col = index % columns
    result.set(item.id, {
      x: Math.round(origin!.x + col * (cellW + colGap)),
      y: Math.round(origin!.y + rowTops[row])
    })
  })
  return result
}

/**
 * Message à afficher après un clic sur l'ancienne baguette magique. Gardé avec ses tests,
 * mais plus utilisé par l'interface : les messages du bouton « Ranger ▾ » viennent de
 * `planArrange` (flow/arrangeRun.ts).
 */
export type ArrangeFeedback = 'nothing' | 'tidy' | 'kept' | 'done'

/**
 * Issue d'une réorganisation, pour le message affiché :
 *  - « nothing » : moins de 2 éléments liés dans le périmètre (rien à ranger) ;
 *  - « tidy »    : des éléments liés existent mais aucun n'a bougé — déjà rangé ;
 *  - « kept »    : rien n'a bougé parce que des éléments sont retenus par leur zone ;
 *  - « done »    : au moins un élément déplacé.
 */
export function arrangeFeedback(result: { scopeSize: number; moved: number; kept: number }): ArrangeFeedback {
  if (result.scopeSize < 2) return 'nothing'
  if (result.moved > 0) return 'done'
  return result.kept > 0 ? 'kept' : 'tidy'
}

/**
 * Périmètre de l'ANCIENNE baguette magique (gardé avec ses tests, plus utilisé par
 * l'interface ; la portée du bouton « Ranger ▾ », éléments sans lien compris, est
 * `resolveScope` dans lib/arrange/scope.ts) :
 *  - ≥ 2 nœuds sélectionnés → les sélectionnés (hors zones) ayant au moins un
 *    lien vers un AUTRE sélectionné ;
 *  - sinon → tous les nœuds visibles hors zones ayant au moins un lien vers un
 *    autre nœud visible hors zone.
 * L'ordre suit celui de `nodes`.
 */
export function selectArrangeScope(
  nodes: Array<{ id: string; kind: string; hidden?: boolean }>,
  edges: LayoutEdge[],
  selectedIds: ReadonlySet<string>
): { nodeIds: string[]; edgeIds?: never } {
  const selected = nodes.filter((node) => node.kind !== 'group' && selectedIds.has(node.id))
  const pool =
    selected.length >= 2
      ? selected
      : nodes.filter((node) => node.kind !== 'group' && !node.hidden)
  const allowed = new Set(pool.map((node) => node.id))
  const linked = new Set<string>()
  for (const edge of edges) {
    if (!edge || edge.source === edge.target) continue
    if (!allowed.has(edge.source) || !allowed.has(edge.target)) continue
    linked.add(edge.source)
    linked.add(edge.target)
  }
  return { nodeIds: pool.filter((node) => linked.has(node.id)).map((node) => node.id) }
}

/** Zone (nœud « group ») : ses membres sont les nœuds dont le CENTRE est dedans. */
export interface LayoutZone {
  id: string
  x: number
  y: number
  width: number
  height: number
}

/** Nœud à disposer ; `centerWidth/centerHeight` = taille servant au calcul d'appartenance. */
export type ZonedLayoutRect = LayoutRect & { centerWidth?: number; centerHeight?: number }

/**
 * Cadre intérieur d'une zone (§2.6). SEULE définition : layoutByZones et
 * lib/arrange/zoneGrow.ts l'appellent (Q5 (a) : même calcul, dans le même ordre).
 */
export function zoneInnerFrame(zone: LayoutZone): Box {
  return {
    x: zone.x + ZONE_PAD,
    y: zone.y + ZONE_HEAD,
    width: zone.width - 2 * ZONE_PAD,
    height: zone.height - ZONE_HEAD - ZONE_PAD
  }
}

// ———————————————————————————————————————————————————————————————————————————
// Zones (§2.6) : rangement partition par partition, point fixe compris.
// ———————————————————————————————————————————————————————————————————————————

/**
 * Grille de repli d'une zone (§2.6, forme laissée au constructeur, §8.3) : colonnes de
 * largeur uniforme (la plus large + 60) depuis le coin intérieur, autant qu'en tient la
 * largeur ; rangées de la hauteur de leur plus haut élément, écart 37. Les éléments sont
 * posés dans l'ordre (rang) sur les cellules libres : une cellule qui toucherait un obstacle
 * (marge `margin`) est sautée. Sans obstacle, c'est la grille ligne par ligne de la spec.
 * null si tout ne tient pas dans la zone intérieure (largeur ET hauteur).
 */
function fitGrid(
  members: ZonedLayoutRect[],
  inner: Box,
  obstacles: Box[],
  grid: number,
  margin: number
): Map<string, Point> | null {
  if (members.length === 0) return null
  const ws = members.map((m) => quantize(m.width, grid))
  const hs = members.map((m) => quantize(m.height, grid))
  const cellW = Math.max(...ws)
  const strideX = ceilGrid(cellW + DEFAULTS.gapX, grid)
  const x0 = ceilGrid(inner.x, grid)
  const y0 = ceilGrid(inner.y, grid)
  const right = inner.x + inner.width
  const bottom = inner.y + inner.height
  if (x0 + cellW > right) return null
  const cols = Math.min(members.length, 1 + Math.floor((right - x0 - cellW) / strideX))
  const index = new ObstacleIndex()
  for (const obstacle of obstacles) index.add(obstacle)
  const free = (rect: Box): boolean => {
    for (const obstacle of index.query(rect, margin)) if (hits(rect, obstacle, margin)) return false
    return true
  }
  const out = new Map<string, Point>()
  let next = 0
  let top = y0
  while (next < members.length) {
    let rowH = 0
    for (let col = 0; col < cols && next < members.length; col++) {
      const rect = { x: x0 + col * strideX, y: top, width: ws[next], height: hs[next] }
      if (rect.y + rect.height > bottom) return null
      if (!free(rect)) continue
      out.set(members[next].id, { x: rect.x, y: rect.y })
      rowH = Math.max(rowH, hs[next])
      next++
    }
    // Rangée entièrement bloquée : on descend de la hauteur de l'élément suivant.
    if (rowH === 0) rowH = hs[next]
    if (next < members.length) top = ceilGrid(top + rowH + FIT_ROW_GAP, grid)
  }
  return out
}

/** Rangement partition par partition (§2.6). `layout` renvoie des positions ABSOLUES (absent = ne bouge pas). */
export function layoutByZones(
  nodes: ZonedLayoutRect[],
  zones: LayoutZone[],
  opts: ZoneRunOptions,
  layout: (ctx: ZonePartitionContext) => Map<string, Point>
): { moves: Map<string, Point>; kept: number } {
  const grid = gridOf(opts?.grid)
  const margin = Math.max(0, finiteOr(opts?.margin, DEFAULTS.gapX))
  const validZones = (zones ?? []).filter(
    (z) =>
      z &&
      typeof z.id === 'string' &&
      [z.x, z.y, z.width, z.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
      z.width > 0 &&
      z.height > 0
  )
  const zoneArea = (z: LayoutZone): number => z.width * z.height
  const contains = (z: LayoutZone, p: Point): boolean =>
    p.x >= z.x && p.x <= z.x + z.width && p.y >= z.y && p.y <= z.y + z.height
  const center = (node: ZonedLayoutRect, at: Point): Point => ({
    x: at.x + finiteOr(node.centerWidth, finiteOr(node.width, 0)) / 2,
    y: at.y + finiteOr(node.centerHeight, finiteOr(node.height, 0)) / 2
  })
  /** Zone la plus intérieure contenant le point (plus petite aire ; égalité : id). */
  const innermost = (p: Point): string => {
    let best: LayoutZone | null = null
    for (const zone of validZones) {
      if (!contains(zone, p)) continue
      if (!best || zoneArea(zone) < zoneArea(best) || (zoneArea(zone) === zoneArea(best) && zone.id < best.id)) {
        best = zone
      }
    }
    return best?.id ?? ''
  }
  const inputAt = (node: ZonedLayoutRect): Point => ({ x: finiteOr(node.x, 0), y: finiteOr(node.y, 0) })
  const sizedAt = (node: ZonedLayoutRect, at: Point): Box => ({
    x: at.x,
    y: at.y,
    width: quantize(node.width, grid),
    height: quantize(node.height, grid)
  })

  const list = uniqueById(nodes ?? [])
  const rank = rankIndex(
    list.map((node) => node.id),
    opts?.rank
  )
  const groups = new Map<string, ZonedLayoutRect[]>()
  for (const node of list) {
    const key = innermost(center(node, inputAt(node)))
    const members = groups.get(key)
    if (members) members.push(node)
    else groups.set(key, [node])
  }
  for (const members of groups.values()) members.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  const zoneById = new Map(validZones.map((z) => [z.id, z]))
  // Zones intérieures d'abord (aire croissante, puis id), hors zone en dernier.
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === '' || b === '') return a === '' ? (b === '' ? 0 : 1) : -1
    return zoneArea(zoneById.get(a)!) - zoneArea(zoneById.get(b)!) || cmpStr(a, b)
  })
  /** `outer` passe-t-elle après `inner` dans l'ordre « plus intérieure » (aire, puis id) ? */
  const ranksOutside = (outer: LayoutZone, inner: LayoutZone): boolean =>
    zoneArea(outer) > zoneArea(inner) || (zoneArea(outer) === zoneArea(inner) && outer.id > inner.id)
  const intersects = (a: LayoutZone, b: LayoutZone): boolean =>
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  const mobile = new Map<string, Set<string>>()
  const holding = new Map<string, Set<string>>()
  for (const key of keys) {
    const members = groups.get(key)!
    const allowed = opts?.movable ? opts.movable([...members]) : null
    mobile.set(key, new Set(members.filter((m) => !allowed || allowed.has(m.id)).map((m) => m.id)))
    // Zones qui ne sont PAS des obstacles pour la partition : celles qui contiennent le
    // centre d'un membre (§2.6) — c'est-à-dire, de façon indépendante des positions, la zone
    // elle-même et toute zone qui la recoupe en passant après elle dans l'ordre « plus
    // intérieure ». Une règle lue sur les positions changerait entre deux passes quand deux
    // zones se recoupent sans s'emboîter (contre-exemple : graine 262 du balayage, journal).
    const held = new Set<string>()
    const own = zoneById.get(key)
    if (own) {
      held.add(own.id)
      for (const zone of validZones) if (intersects(zone, own) && ranksOutside(zone, own)) held.add(zone.id)
    }
    holding.set(key, held)
  }
  const baseObstacles = sanitizeBoxes(opts?.obstacles)

  const retained = new Set<string>()
  let result: { moves: Map<string, Point>; kept: number } = { moves: new Map(), kept: 0 }
  for (let round = 0; round <= keys.length; round++) {
    const arranged = new Map<string, Point>()
    const moves = new Map<string, Point>()
    const newlyRetained = new Set<string>()
    let kept = 0
    const evalBudget = { left: EVAL_BUDGET }
    for (const key of keys) {
      const members = groups.get(key)!
      const mob = mobile.get(key)!
      const obstacles: Box[] = [...baseObstacles]
      const held = holding.get(key)!
      for (const zone of validZones) {
        if (!held.has(zone.id)) obstacles.push({ x: zone.x, y: zone.y, width: zone.width, height: zone.height })
      }
      for (const other of keys) {
        if (other === key) continue
        const otherMobile = mobile.get(other)!
        const fixed = retained.has(other)
        for (const node of groups.get(other)!) {
          const at = arranged.get(node.id)
          // Déjà rangé dans ce tour : position nouvelle. Fixe (non mobile, ou partition
          // retenue) : position d'entrée. Mobile d'une partition pas encore rangée : PAS un
          // obstacle (c'est elle qui contournera celle-ci).
          if (at) obstacles.push(sizedAt(node, at))
          else if (fixed || !otherMobile.has(node.id)) obstacles.push(sizedAt(node, inputAt(node)))
        }
      }
      /** Positions renvoyées, limitées aux membres mobiles, aux coordonnées finies. */
      const clean = (positions: Map<string, Point> | null | undefined): Map<string, Point> => {
        const out = new Map<string, Point>()
        if (!positions) return out
        for (const m of members) {
          const p = positions.get(m.id)
          if (p && mob.has(m.id) && Number.isFinite(p.x) && Number.isFinite(p.y)) out.set(m.id, { x: p.x, y: p.y })
        }
        return out
      }
      const stays = (positions: Map<string, Point>): boolean =>
        members.every((m) => innermost(center(m, positions.get(m.id) ?? inputAt(m))) === key)
      /**
       * Chaque membre DÉPLACÉ tient-il entièrement dans le cadre de sa zone (taille q()) ?
       * Le seul centre ne suffit pas (§1.6 « sans dépasser sa largeur ; si ça ne tient pas,
       * en grille ajustée à la zone ») : un bloc plus large que la zone (gerbe d'au moins 6
       * colonnes, groupe de ⌈√n⌉ colonnes) ou poussé hors d'elle par le dégagement doit
       * passer à la grille de repli au lieu de déborder du cadre.
       */
      const inFrame = (zone: LayoutZone, positions: Map<string, Point>): boolean =>
        members.every((m) => {
          const p = positions.get(m.id)
          if (!p) return true
          return (
            p.x >= zone.x &&
            p.y >= zone.y &&
            p.x + quantize(m.width, grid) <= zone.x + zone.width &&
            p.y + quantize(m.height, grid) <= zone.y + zone.height
          )
        })

      let res: Map<string, Point> | null = null
      if (!retained.has(key)) {
        if (key === '') {
          const attempt = clean(layout({ key: '', zone: null, members: [...members], obstacles, evalBudget }))
          if (stays(attempt)) res = attempt
        } else {
          const zone = zoneById.get(key)!
          const inner: Box = zoneInnerFrame(zone)
          // 1) Rangement du mode, ancré au coin intérieur et borné à la largeur intérieure.
          const attempt = clean(
            layout({
              key,
              zone,
              members: [...members],
              obstacles,
              anchorAt: { x: inner.x, y: inner.y },
              maxRowWidth: inner.width,
              viewport: { width: inner.width, height: inner.height },
              evalBudget
            })
          )
          // Acceptée si chaque membre garde Z comme zone la plus intérieure ET si chaque
          // membre déplacé reste dans le cadre de Z.
          if (stays(attempt) && inFrame(zone, attempt)) res = attempt
          else {
            // 2) Grille ajustée à la zone, sur les seuls membres mobiles.
            const movers = members.filter((m) => mob.has(m.id))
            if (movers.length > 0) {
              const obstacles2 = [...obstacles]
              for (const m of members) if (!mob.has(m.id)) obstacles2.push(sizedAt(m, inputAt(m)))
              const grid2 = fitGrid(movers, inner, obstacles2, grid, margin)
              if (grid2 && stays(grid2)) res = grid2
            }
          }
        }
      }
      if (!res) {
        // 3) Retenue : rien ne bouge dans la partition.
        newlyRetained.add(key)
        kept += mob.size
        continue
      }
      for (const m of members) {
        const p = res.get(m.id) ?? inputAt(m)
        arranged.set(m.id, p)
        if (p.x !== m.x || p.y !== m.y) moves.set(m.id, p)
      }
    }
    const sorted = new Map<string, Point>()
    for (const id of [...moves.keys()].sort(cmpStr)) sorted.set(id, moves.get(id)!)
    result = { moves: sorted, kept }
    const same = newlyRetained.size === retained.size && [...newlyRetained].every((k) => retained.has(k))
    if (same) return result
    for (const k of newlyRetained) retained.add(k)
  }
  return result
}

/**
 * Rangement des éléments RELIÉS en présence de zones (appartenance géométrique, comme
 * le déplacement d'une zone avec ses nœuds) : chaque partition (zone la plus
 * intérieure, ou hors zone) est rangée séparément, à partir du coin intérieur de sa
 * zone. Seuls les membres ayant un lien interne à leur partition bougent ; les autres
 * sont des obstacles fixes. Une partition qui ne tient pas dans sa zone (ni en arbre,
 * ni en grille ajustée) reste en place : `kept` compte ses membres mobiles.
 */
export function autoLayoutWithZones(
  nodes: ZonedLayoutRect[],
  edges: LayoutEdge[],
  zones: LayoutZone[],
  opts: LayoutOptions = {}
): { moves: Map<string, Point>; kept: number } {
  const validEdges = (edges ?? []).filter((e) => e && e.source !== e.target)
  const internal = (members: ZonedLayoutRect[]): LayoutEdge[] => {
    const ids = new Set(members.map((m) => m.id))
    return validEdges.filter((e) => ids.has(e.source) && ids.has(e.target))
  }
  return layoutByZones(
    nodes,
    zones,
    {
      obstacles: opts.obstacles,
      grid: opts.grid,
      margin: Math.max(0, finiteOr(opts.gapX, DEFAULTS.gapX)),
      rank: opts.rank,
      movable: (members) => {
        const out = new Set<string>()
        for (const e of internal(members)) {
          out.add(e.source)
          out.add(e.target)
        }
        return out
      }
    },
    (ctx) =>
      arrangeLinked(ctx.members, internal(ctx.members), opts, {
        obstacles: ctx.obstacles,
        anchorAt: ctx.anchorAt,
        maxRowWidth: ctx.maxRowWidth,
        viewport: ctx.viewport
      })
  )
}
