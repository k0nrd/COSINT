/**
 * Q5 (a) — « Ranger » agrandit une zone trop petite, vers la droite ou le bas (spec-q5a, §2.7 bis).
 *
 * Module PUR : ni DOM, ni horloge, ni hasard ; déterministe (tous les tris par comparaisons).
 * Il ne connaît pas l'application : il lit le compte rendu d'un passage complet du moteur
 * (`CoreRun`, construit par lib/arrange/index.ts) et décide des nouvelles tailles.
 *  - §1 : zones éligibles (E1 à E4) et charge maximale T̂ (tout ou rien) ;
 *  - §2 : forme naturelle + marge, puis au plus 2 sondes « arbres » (membres déplacés dans le
 *    cadre intérieur, même règle que la garde C2), garde 4·e ≤ 3·e0 stricte ;
 *  - §3 : bornes (zones voisines, parente, fiches hors zone à 60 px ; plafonds ×2 et ×2,25) ;
 *  - §4 : zones traitées par aire croissante puis id, cadres courants `zonesNow` ;
 *  - §6 : contrôles C1 (garde réelle et verdicts) et C2 (appartenance, cadre intérieur des zones
 *    agrandies) du 2e passage.
 * Le coin haut-gauche d'une zone n'est jamais touché ; seuls les accroissements sont des
 * multiples de la grille (la taille d'origine, éventuellement décimale, est gardée).
 */
import { EVAL_MAX_NODES, STAR_LEAVES, zoneInnerFrame } from '@/lib/autoLayout'
import type { Box, LayoutZone, Point, ZonedLayoutRect, ZonePartitionContext } from '@/lib/autoLayout'
import { scoreLinks, type ScoreCard } from '@/lib/treeLinkScore'
import type { ArrangeEdge, ArrangeItem, ZoneSize } from './types'
import { layoutPartition, naturalExtent, type PartitionArgs, type PartitionReport } from './modes'

/** Réglages de l'agrandissement (§1.3, §1.5, §2, §3). */
export const ZONE_GROWTH = Object.freeze({
  /** E4 : composante interne d'au moins 10 éléments. */
  minComponent: 10,
  /** Sondes « arbres » au plus par zone. */
  probes: 2,
  /** Marge ajoutée dans une dimension qui doit grandir (4 pas de grille). */
  slack: 88,
  /** Marge droite / basse du cadre intérieur. */
  pad: 22,
  /** Écart gardé aux zones disjointes et aux éléments non membres. */
  gap: 60,
  /** Une sous-zone reste à 22 px du bord droit / bas de sa parente. */
  parentPad: 22,
  /** Plafonds : ×2 par dimension, ×2,25 en aire. */
  maxDim: 2,
  maxArea: 2.25,
  /** Garde : e < e0 et gainDen·e ≤ gainNum·e0 (4·e ≤ 3·e0). */
  gainNum: 3,
  gainDen: 4,
  /**
   * Charge estimée T̂ (ms) : au-delà de `max`, aucune zone n'est agrandie (§1.5, calibrage du
   * 03/12, essais/q5a/calibrage : mesures alternées socle / Q5, minimum de 9 après échauffement).
   *   T̂ = p·(perItem·n + perObstacle·B + perEstimated·W + perStar·S2) + perLinked·(Q + (Q − Qmin))
   * avec p = (2 + k)(1 + k) tours du moteur (k = 1 si un ensemble est retenu au 1er passage :
   * 3 passages de 2 tours), n éléments, B Σ obstacles des partitions, W Σ (liens + 1) des
   * composantes estimées, S2 Σ taille² des étoiles estimées, et pour chaque zone à agrandir Z :
   *   Q_Z = W_Z + perStarSearch·S2_Z + perUnestimatedLink·(L_Z − Lest_Z)·L_Z
   * où L_Z compte les liens internes de Z et Lest_Z ceux de ses composantes estimées.
   * Coefficients : plus grand rapport observé (§8.6 c), arrondi au-dessus.
   *  - perItem : un tour sur 2 000 éléments sans lien, Par liens (0,0091 ms) ;
   *  - perEstimated : 2 000 éléments avec 240 estimés (0,11 à 0,147 ms, arrondi 0,15), relevé à
   *    0,2 avec perLinked à 1 (0,83 à 0,86 sur zo Par liens, arrondi 0,9) : à 0,15 et 0,9, « 100 reliés + 2 000 »
   *    passerait (T̂ 165) alors que le §1.5 le refuse ; il faut 2·perEstimated + perLinked entre
   *    1,36 et 1,48, et zoM (k = 1) sous 180, d'où 0,2 et 1 ;
   *  - perObstacle : 400 zones sans lien + zo, Intelligent (0,00066 ms par obstacle et par tour) ;
   *  - perStar : étoiles des 300 tableaux du stress Q5 (0,0088 ms par taille², rosace de 116) ;
   *  - perStarSearch : recherche sur une zone qui porte une rosace (q5s-019 : 0,0066) ;
   *  - perUnestimatedLink : la recherche et le filet C1 estiment les liens (estimateLinks) de
   *    TOUTE la zone, et W ne compte pas les composantes non estimées (plus de 150 éléments, ou
   *    budget épuisé) : 4 zones étroites de 500 éléments et 548 liens (stress, « duree ») donnaient
   *    T̂ 44 pour un clic de 335 à 357 ms (0,00015 ms par lien non estimé × lien de la zone).
   */
  cost: Object.freeze({
    perItem: 0.01,
    perObstacle: 0.0007,
    perEstimated: 0.2,
    perStar: 0.009,
    perLinked: 1,
    perStarSearch: 0.007,
    perUnestimatedLink: 0.0002,
    max: 180
  })
})

/** Dernier appel d'une partition dans un passage du moteur (hors zone comprise). */
export interface PartitionRecord {
  key: string
  zone: LayoutZone | null
  /** Celui que le moteur a passé (tableaux non modifiés ensuite). */
  ctx: ZonePartitionContext
  /** ctx.evalBudget.left AVANT l'appel (EVAL_BUDGET si absent). */
  budgetLeft: number
  report: PartitionReport | null
  /** Sortie brute de layoutPartition. */
  output: ReadonlyMap<string, Point>
}

/** Un passage complet du moteur (`runCore` de index.ts). */
export interface CoreRun {
  /** TOUS les éléments rangés : entrée ⊕ déplacements du moteur. */
  positions: ReadonlyMap<string, Point>
  kept: number
  /** Dernier appel de chaque partition, hors zone comprise. */
  records: ReadonlyMap<string, PartitionRecord>
  /** Éléments rangés que le moteur a déplacés à ce passage (`moves`, positions finies). */
  moved: ReadonlySet<string>
}

export interface GrowInput {
  mode: 'smart' | 'links'
  grid: number
  /** Liens visibles entre éléments rangés. */
  edges: ReadonlyArray<ArrangeEdge>
  /** Tous les éléments, triés par id, zones comprises. */
  allItems: ReadonlyArray<ArrangeItem>
  /** Arguments de layoutPartition pour les sondes (bucketPlan: null). */
  partition: Omit<PartitionArgs, 'ctx' | 'trials' | 'report'>
}

export interface GrowthPlan {
  /** Tailles retenues, triées par id. */
  sizes: ZoneSize[]
  /** Zones à agrandir (§1.3), dans l'ordre de décision. */
  needy: string[]
  /** Charge estimée T̂ (ms), 0 sans zone à agrandir. */
  cost: number
  overBudget: boolean
}

interface Size {
  w: number
  h: number
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function ceilGrid(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}

function floorGrid(value: number, grid: number): number {
  return Math.floor(value / grid) * grid
}

/**
 * Comme floorGrid, à un bruit d'arrondi près (attaque2, D2 « invariants ») : une place exacte
 * de 1 320 calculée 1319,9999999999995 garde ses 60 pas. Tolérance : 1e-9 pas (2e-8 px pour 22).
 */
function floorGridNoisy(value: number, grid: number): number {
  return Math.floor(value / grid + 1e-9) * grid
}

/** Écart d'au moins `gap` entre deux rectangles (même formule que `separated` des tests). */
function apart(a: Box, b: Box, gap: number): boolean {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  return dx >= gap || dy >= gap
}

/** Taille de calcul q() du §2.1 (comme autoLayout.quantize). */
function qSize(value: number, grid: number): number {
  return ceilGrid(Math.max(1, Math.ceil(finiteOr(value, 1))), grid)
}

/**
 * Règle « cadre intérieur » (décision du 04/12/2026), SEULE définition : la sonde de
 * planZoneGrowth et la garde « C2 cadre intérieur » de checkGrowth l'appellent, pour qu'elles ne
 * divergent jamais (INV-1, revue du 04/12). Un élément déplacé, posé en `at`, déborde-t-il du
 * cadre intérieur `inner` d'une zone agrandie ? Rectangle en taille q() (comme le moteur et
 * checkZoneBoard des tests), bords compris, tolérance de 1e-9 pas comme floorGridNoisy (coin ou
 * taille décimaux).
 */
function outsideInnerFrame(at: Point, width: number, height: number, inner: Box, grid: number): boolean {
  const eps = 1e-9 * grid
  return (
    at.x < inner.x - eps ||
    at.y < inner.y - eps ||
    at.x + qSize(width, grid) > inner.x + inner.width + eps ||
    at.y + qSize(height, grid) > inner.y + inner.height + eps
  )
}

/** Zone valide : id texte, coordonnées finies, largeur et hauteur > 0 (comme layoutByZones). */
function isValidZone(zone: LayoutZone | null | undefined): zone is LayoutZone {
  return (
    !!zone &&
    typeof zone.id === 'string' &&
    [zone.x, zone.y, zone.width, zone.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    zone.width > 0 &&
    zone.height > 0
  )
}

function areaOf(zone: LayoutZone): number {
  return zone.width * zone.height
}

/** Ordre « plus intérieure d'abord » : aire croissante, puis id (comme layoutByZones l. 2475-2478). */
function byAreaThenId(a: LayoutZone, b: LayoutZone): number {
  const sa = areaOf(a)
  const sb = areaOf(b)
  return sa < sb ? -1 : sa > sb ? 1 : cmpStr(a.id, b.id)
}

/** Point dans la zone, bornes comprises (comme `contains` du moteur). */
function containsPoint(zone: LayoutZone, p: Point): boolean {
  return p.x >= zone.x && p.x <= zone.x + zone.width && p.y >= zone.y && p.y <= zone.y + zone.height
}

/**
 * Centre d'un élément à une position, sur sa taille STOCKÉE (comme `center` du moteur). Exporté
 * pour « Désencombrer » (declutter.ts, T-0019), qui garde la même règle d'appartenance.
 */
export function centreOf(item: ArrangeItem, at: Point): Point {
  return {
    x: at.x + finiteOr(item.storedWidth, finiteOr(item.width, 0)) / 2,
    y: at.y + finiteOr(item.storedHeight, finiteOr(item.height, 0)) / 2
  }
}

function sameSize(a: Size, b: Size): boolean {
  return a.w === b.w && a.h === b.h
}

/** Garde stricte du §2.6 : e < e0 et 4·e ≤ 3·e0 (scores entiers : comparaison exacte). */
function guardHolds(e: number, e0: number): boolean {
  return e < e0 && ZONE_GROWTH.gainDen * e <= ZONE_GROWTH.gainNum * e0
}

/** Tailles des composantes (≥ 1) formées par les liens internes à `members` (union-find). */
function componentSizes(members: ReadonlyArray<{ id: string }>, edges: ReadonlyArray<ArrangeEdge>): number[] {
  const index = new Map<string, number>()
  for (const member of members) if (!index.has(member.id)) index.set(member.id, index.size)
  const parent = new Int32Array(index.size)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = (start: number): number => {
    let i = start
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (const edge of edges) {
    const a = index.get(edge.source)
    const b = index.get(edge.target)
    if (a === undefined || b === undefined || a === b) continue
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) continue
    if (ra < rb) parent[rb] = ra
    else parent[ra] = rb
  }
  const count = new Map<number, number>()
  for (let i = 0; i < parent.length; i++) {
    const root = find(i)
    count.set(root, (count.get(root) ?? 0) + 1)
  }
  return [...count.values()]
}

/** Forme d'une composante interne d'une partition (charge T̂, §1.5). */
interface ComponentShape {
  size: number
  /** Liens internes distincts, sans boucle : A→B et B→A comptent une fois, comme les voisins du moteur. */
  links: number
  /** Plus grand nombre de feuilles (voisins de degré 1) d'un même élément. */
  leaves: number
  /** Indice du premier membre (ordre de `ctx.members`) : départage deux tailles égales. */
  first: number
}

/**
 * Composantes internes de CHAQUE partition d'un passage, avec leur forme, en un seul parcours des
 * liens (attaque2, D3 « code ») : `componentSizes(membres, TOUS les liens)` par partition
 * coûtait O(partitions × liens). Union-find sur tous les membres ; un lien ne compte que si ses
 * deux bouts sont dans la même partition. Mêmes tailles que `componentSizes`, partition par
 * partition (éléments seuls compris, de taille 1). Si un même id est membre de deux partitions
 * (jamais avec le moteur), chaque partition est reprise seule, pour rester exactement équivalent.
 */
function componentsByPartition(
  records: ReadonlyMap<string, PartitionRecord>,
  edges: ReadonlyArray<ArrangeEdge>
): Map<string, ComponentShape[]> {
  const index = new Map<string, number>()
  const partOf: string[] = []
  let shared = false
  for (const rec of records.values()) {
    const local = new Set<string>()
    for (const member of rec.ctx.members) {
      if (local.has(member.id)) continue
      local.add(member.id)
      if (index.has(member.id)) {
        shared = true
        continue
      }
      index.set(member.id, partOf.length)
      partOf.push(rec.key)
    }
  }
  const out = new Map<string, ComponentShape[]>()
  if (shared) {
    // Une partition seule n'a jamais de membre partagé : on repasse par le cas général.
    for (const rec of records.values()) out.set(rec.key, componentsByPartition(new Map([[rec.key, rec]]), edges).get(rec.key) ?? [])
    return out
  }
  const parent = new Int32Array(partOf.length)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = (start: number): number => {
    let i = start
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  // Voisins distincts de chaque membre, dans sa partition (pour les liens et les feuilles).
  const neighbours: Array<Set<number>> = partOf.map(() => new Set<number>())
  for (const edge of edges) {
    const a = index.get(edge.source)
    const b = index.get(edge.target)
    if (a === undefined || b === undefined || a === b || partOf[a] !== partOf[b]) continue
    neighbours[a].add(b)
    neighbours[b].add(a)
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) continue
    if (ra < rb) parent[rb] = ra
    else parent[ra] = rb
  }
  // Indices croissants : le premier membre vu d'une composante est son plus petit indice.
  const byRoot = new Map<number, ComponentShape>()
  for (let i = 0; i < parent.length; i++) {
    const root = find(i)
    let shape = byRoot.get(root)
    if (!shape) {
      shape = { size: 0, links: 0, leaves: 0, first: i }
      byRoot.set(root, shape)
    }
    shape.size++
    shape.links += neighbours[i].size
    let leaves = 0
    for (const j of neighbours[i]) if (neighbours[j].size === 1) leaves++
    if (leaves > shape.leaves) shape.leaves = leaves
  }
  for (const [root, shape] of byRoot) {
    shape.links /= 2 // chaque lien est vu par ses deux bouts
    const list = out.get(partOf[root])
    if (list) list.push(shape)
    else out.set(partOf[root], [shape])
  }
  return out
}

/**
 * Composantes que le moteur estime pour un budget donné (charge T̂) : même parcours que
 * `layoutLinkedBlocks`, plus grandes d'abord, chacune ≤ EVAL_MAX_NODES et ≤ budget restant. À
 * taille égale, le moteur départage par son rang, ici par l'ordre de `ctx.members` : seule la
 * forme comptée peut alors différer, jamais le nombre d'éléments estimés.
 */
function estimatedShapes(shapes: ReadonlyArray<ComponentShape>, budget: number): ComponentShape[] {
  const sorted = shapes
    .filter((shape) => shape.size >= 2)
    .sort((a, b) => (a.size > b.size ? -1 : a.size < b.size ? 1 : a.first < b.first ? -1 : a.first > b.first ? 1 : 0))
  const out: ComponentShape[] = []
  let left = budget
  for (const shape of sorted) {
    if (shape.size <= EVAL_MAX_NODES && shape.size <= left) {
      left -= shape.size
      out.push(shape)
    }
  }
  return out
}

/**
 * Composantes que le moteur estime pour un budget donné : même parcours que
 * `layoutLinkedBlocks` (autoLayout l. 1686-1696), plus grandes d'abord, chacune ≤
 * EVAL_MAX_NODES et ≤ budget restant. Rend une décision par composante (tailles ≥ 2 triées
 * par taille décroissante) ; deux budgets donnent les mêmes arbres si les décisions sont égales.
 */
function estimatedByBudget(sizes: ReadonlyArray<number>, budget: number): boolean[] {
  const sorted = sizes.filter((size) => size >= 2).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
  let left = budget
  return sorted.map((size) => {
    if (size <= EVAL_MAX_NODES && size <= left) {
      left -= size
      return true
    }
    return false
  })
}

/** Relation de la zone `y` à la zone `z`, sur les cadres de ce passage (§3.1, intersection fermée). */
export function zoneRelation(y: LayoutZone, z: LayoutZone): 'inside' | 'contains' | 'disjoint' | 'partial' {
  const contact = y.x <= z.x + z.width && z.x <= y.x + y.width && y.y <= z.y + z.height && z.y <= y.y + y.height
  if (!contact) return 'disjoint'
  // Deux rectangles égaux comptent comme « à cheval » (E3).
  if (y.x === z.x && y.y === z.y && y.width === z.width && y.height === z.height) return 'partial'
  const within = (a: LayoutZone, b: LayoutZone): boolean =>
    a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
  if (within(y, z)) return 'inside'
  if (within(z, y)) return 'contains'
  return 'partial'
}

/**
 * Estimation des liens internes (§5.3) : une carte par membre, dans l'ordre de `members` (le
 * rang), à `at.get(id) ?? (m.x, m.y)` ; paires [min, max] des indices, sans doublon, triées.
 */
export function estimateLinks(
  members: ReadonlyArray<ZonedLayoutRect>,
  at: ReadonlyMap<string, Point>,
  edges: ReadonlyArray<ArrangeEdge>
): number {
  const index = new Map<string, number>()
  const cards: ScoreCard[] = []
  for (const m of members) {
    if (index.has(m.id)) continue
    const p = at.get(m.id) ?? { x: m.x, y: m.y }
    index.set(m.id, cards.length)
    // Taille non finie ramenée à 1, comme `quantize` du moteur (attaque2, D1 « code ») : sinon
    // la grille des fiches de scoreLinks boucle sans fin (RangeError « Map maximum size »).
    // Identique à « w = m.width » pour toute taille finie.
    const w = finiteOr(m.width, 1)
    const h = finiteOr(m.height, 1)
    cards.push({ x: p.x, y: p.y, w, h, cw: finiteOr(m.centerWidth, w), ch: finiteOr(m.centerHeight, h) })
  }
  const seen = new Set<number>()
  const pairs: Array<readonly [number, number]> = []
  for (const edge of edges) {
    const a = index.get(edge.source)
    const b = index.get(edge.target)
    if (a === undefined || b === undefined || a === b) continue
    const lo = a < b ? a : b
    const hi = a < b ? b : a
    const key = lo * cards.length + hi
    if (seen.has(key)) continue
    seen.add(key)
    pairs.push([lo, hi])
  }
  pairs.sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0))
  return scoreLinks(cards, pairs).total
}

/** Zone la plus intérieure qui contient le point (bornes comprises) : plus petite aire, puis id ; '' sinon. */
export function innermostZoneOf(centre: Point, zones: ReadonlyArray<LayoutZone>): string {
  let best: LayoutZone | null = null
  for (const zone of zones) {
    if (!isValidZone(zone) || !containsPoint(zone, centre)) continue
    if (!best || areaOf(zone) < areaOf(best) || (areaOf(zone) === areaOf(best) && zone.id < best.id)) best = zone
  }
  return best?.id ?? ''
}

/** Copie des zones, avec les tailles données (coin inchangé). */
export function withZoneSizes(zones: ReadonlyArray<LayoutZone>, sizes: ReadonlyArray<ZoneSize>): LayoutZone[] {
  const byId = new Map<string, ZoneSize>()
  for (const size of sizes) byId.set(size.id, size)
  return zones.map((zone) => {
    const size = byId.get(zone.id)
    return size ? { ...zone, width: size.width, height: size.height } : { ...zone }
  })
}

/** Accroissement vers un besoin : marge `slack`, accroissement arrondi au-dessus sur la grille. */
function grownTo(c: Size, needW: number, needH: number, grid: number): Size {
  return {
    w: needW > c.w ? c.w + ceilGrid(needW + ZONE_GROWTH.slack - c.w, grid) : c.w,
    h: needH > c.h ? c.h + ceilGrid(needH + ZONE_GROWTH.slack - c.h, grid) : c.h
  }
}

/** §2.2 : premier candidat, forme naturelle posée au coin intérieur, plus la marge. */
function firstCandidate(zone: LayoutZone, nat: { width: number; height: number }, grid: number): Size {
  const inner = zoneInnerFrame(zone)
  const offX = ceilGrid(inner.x, grid) - zone.x
  const offY = ceilGrid(inner.y, grid) - zone.y
  return grownTo(
    { w: zone.width, h: zone.height },
    offX + nat.width + ZONE_GROWTH.pad,
    offY + nat.height + ZONE_GROWTH.pad,
    grid
  )
}

/** §2.3 : pas « besoin », mesuré sur ce qui déborde de l'essai 1 d'une sonde (positions absolues). */
function needStep(
  zone: LayoutZone,
  c: Size,
  trial1: ReadonlyMap<string, Point>,
  members: ReadonlyArray<ZonedLayoutRect>,
  grid: number
): Size {
  let right = -Infinity
  let bottom = -Infinity
  for (const m of members) {
    const p = trial1.get(m.id)
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    right = Math.max(right, p.x + qSize(m.width, grid))
    bottom = Math.max(bottom, p.y + qSize(m.height, grid))
  }
  return grownTo(c, right - zone.x + ZONE_GROWTH.pad, bottom - zone.y + ZONE_GROWTH.pad, grid)
}

/**
 * §3.2 : bloqueurs « éléments ». Tout élément non-zone (masqué ou non, rangé ou non) dont le
 * CENTRE (taille stockée, position après le passage, sinon d'entrée) n'est pas dans Z : son
 * rectangle max(q(calcul), stockée). `makeBounds` le grossit de 60 px.
 */
function itemBlockers(
  zone: LayoutZone,
  allItems: ReadonlyArray<ArrangeItem>,
  positions: ReadonlyMap<string, Point>,
  grid: number
): Box[] {
  const out: Box[] = []
  for (const item of allItems) {
    if (item.kind === 'group') continue
    const at = positions.get(item.id) ?? { x: item.x, y: item.y }
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue
    if (containsPoint(zone, centreOf(item, at))) continue
    const width = Math.max(qSize(item.width, grid), finiteOr(item.storedWidth, 0))
    const height = Math.max(qSize(item.height, grid), finiteOr(item.storedHeight, 0))
    out.push({ x: at.x, y: at.y, width, height })
  }
  return out
}

/**
 * §3.2 et §3.3 : bornes de Z. Relations sur les cadres d'ORIGINE (`zones`) ; bloqueurs et
 * bornes sur les cadres courants (`zonesNow` : agrandis pour les zones déjà décidées).
 * `borner` réduit le candidat (jamais de refus) ; la taille rendue est ≥ (W, H).
 */
function makeBounds(
  zone: LayoutZone,
  zones: ReadonlyArray<LayoutZone>,
  zonesNow: ReadonlyMap<string, LayoutZone>,
  blockers: Box[],
  grid: number
): (c: Size) => Size {
  const W = zone.width
  const H = zone.height
  const gap = ZONE_GROWTH.gap
  /** Bloqueurs bruts (éléments, zones disjointes) et les mêmes grossis de 60 px. */
  const raw: Box[] = [...blockers]
  const R: Box[] = blockers.map((b) => ({ x: b.x - gap, y: b.y - gap, width: b.width + 2 * gap, height: b.height + 2 * gap }))
  let parentW = Infinity
  let parentH = Infinity
  for (const other of zones) {
    if (!isValidZone(other) || other.id === zone.id) continue
    const now = zonesNow.get(other.id) ?? other
    const rel = zoneRelation(other, zone)
    if (rel === 'disjoint') {
      raw.push({ x: now.x, y: now.y, width: now.width, height: now.height })
      R.push({ x: now.x - gap, y: now.y - gap, width: now.width + 2 * gap, height: now.height + 2 * gap })
    } else if (rel === 'contains') {
      parentW = Math.min(parentW, Math.max(W, now.x + now.width - ZONE_GROWTH.parentPad - zone.x))
      parentH = Math.min(parentH, Math.max(H, now.y + now.height - ZONE_GROWTH.parentPad - zone.y))
    }
    // 'inside' (sous-zone) : aucune contrainte ; 'partial' : Z n'est pas éligible (E3).
  }
  /** Largeur au plus, pour une hauteur h : bloqueurs qui dépassent le bord droit actuel. */
  const maxRight = (h: number): number => {
    let m = Infinity
    for (const r of R) {
      if (r.y < zone.y + h && r.y + r.height > zone.y && r.x + r.width > zone.x + W) m = Math.min(m, Math.max(W, r.x - zone.x))
    }
    return m
  }
  /** Hauteur au plus, pour une largeur w : bloqueurs qui dépassent le bord bas actuel. */
  const maxDown = (w: number): number => {
    let m = Infinity
    for (const r of R) {
      if (r.x < zone.x + w && r.x + r.width > zone.x && r.y + r.height > zone.y + H) m = Math.min(m, Math.max(H, r.y - zone.y))
    }
    return m
  }
  const area = ZONE_GROWTH.maxArea * W * H
  /**
   * La taille respecte-t-elle, en flottants, chaque borne : ×2, parente − 22, aire ×2,25, et
   * 60 px entre les bandes ajoutées (droite, bas) et chaque bloqueur brut ?
   */
  const fits = (c: Size): boolean => {
    if (c.w > ZONE_GROWTH.maxDim * W || c.h > ZONE_GROWTH.maxDim * H) return false
    if (c.w > parentW || c.h > parentH || c.w * c.h > area) return false
    const bands: Box[] = []
    if (c.w > W) bands.push({ x: zone.x + W, y: zone.y, width: c.w - W, height: c.h })
    if (c.h > H) bands.push({ x: zone.x, y: zone.y + H, width: c.w, height: c.h - H })
    for (const band of bands) for (const b of raw) if (!apart(band, b, gap)) return false
    return true
  }
  return (c: Size): Size => {
    const w1 = Math.min(c.w, ZONE_GROWTH.maxDim * W, parentW, maxRight(H))
    let h1 = Math.min(c.h, ZONE_GROWTH.maxDim * H, parentH, maxDown(w1))
    let w2 = Math.min(w1, maxRight(h1))
    // On réduit d'abord le bas (préférence pour la droite).
    if (w2 * h1 > area) h1 = Math.max(H, area / w2)
    if (w2 * h1 > area) w2 = Math.max(W, area / h1)
    const exact: Size = { w: W + floorGrid(Math.max(0, w2 - W), grid), h: H + floorGrid(Math.max(0, h1 - H), grid) }
    // Attaque2, D2 « invariants » : un bruit flottant (place exacte multiple de la grille, coin
    // ou taille décimaux) fait perdre un pas. On reprend ce pas seulement si la taille obtenue
    // respecte encore, en flottants, toutes les bornes ; sinon, résultat d'avant.
    const noisy: Size = { w: W + floorGridNoisy(Math.max(0, w2 - W), grid), h: H + floorGridNoisy(Math.max(0, h1 - H), grid) }
    return sameSize(noisy, exact) || !fits(noisy) ? exact : noisy
  }
}

/** Positions des membres : sortie de la sonde, sinon position du passage. */
function probePositions(
  members: ReadonlyArray<ZonedLayoutRect>,
  probe: ReadonlyMap<string, Point>,
  base: ReadonlyMap<string, Point>
): Map<string, Point> {
  const out = new Map<string, Point>()
  for (const m of members) {
    const p = probe.get(m.id) ?? base.get(m.id)
    if (p) out.set(m.id, p)
  }
  return out
}

/**
 * INV-1 (revue du 04/12) : la sonde n'est acceptée que si elle passerait la garde « C2 cadre
 * intérieur » (même règle, `outsideInnerFrame`). Sans cela, la sonde acceptait des tailles que la
 * garde refusait ensuite (verdict « band » testé en tailles brutes par insideFrame, ou « trees »
 * gardés par keptByEngine sur la boîte ENTIÈRE de la zone : débords de 9 à 44 px) ; comme c'est
 * tout ou rien, une zone fautive faisait perdre la croissance des autres.
 * Mêmes éléments que la garde : ceux que le moteur compterait comme déplacés, c'est-à-dire une
 * sortie finie de la sonde (le moteur ignore les autres) différente de la position du passage
 * (entrée du 2e passage). Tailles des membres = item.width / item.height (runCore). Un membre posé
 * hors de la zone sort aussi de son cadre intérieur : refusé ici, comme au 2e passage (`stays` du
 * moteur, puis C1 ou C2 « appartenance »).
 */
function probeFramed(
  members: ReadonlyArray<ZonedLayoutRect>,
  probe: ReadonlyMap<string, Point>,
  base: ReadonlyMap<string, Point>,
  inner: Box,
  grid: number
): boolean {
  for (const m of members) {
    const p = probe.get(m.id)
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    const before = base.get(m.id)
    if (before && before.x === p.x && before.y === p.y) continue
    if (outsideInnerFrame(p, m.width, m.height, inner, grid)) return false
  }
  return true
}

/**
 * Plan d'agrandissement (§1.3, §1.5, §2, §3, §4). Ne lit que les comptes rendus du passage,
 * ses positions, les tailles, liens, rangs et drapeaux `hidden` des éléments, et les cadres
 * `zones` (lemme 3). Avec `stopAtFirst` : arrêt à la première zone retenue (contrôle C3).
 */
export function planZoneGrowth(
  g: GrowInput,
  run: CoreRun,
  zones: ReadonlyArray<LayoutZone>,
  opts?: { stopAtFirst?: boolean }
): GrowthPlan {
  const grid = g.grid
  const valid = zones.filter(isValidZone)
  const hiddenZones = new Set<string>()
  for (const item of g.allItems) if (item.kind === 'group' && item.hidden === true) hiddenZones.add(item.id)
  // Composantes internes de toutes les partitions, calculées une fois, à la demande (D3 « code »).
  let comps: Map<string, ComponentShape[]> | null = null
  const compsOf = (key: string): ComponentShape[] => {
    if (!comps) comps = componentsByPartition(run.records, g.edges)
    return comps.get(key) ?? []
  }

  // §1.3 : zones à agrandir, dans l'ordre de décision (aire croissante, puis id).
  const candidates: Array<{ zone: LayoutZone; rec: PartitionRecord; trial1: ReadonlyMap<string, Point> }> = []
  for (const zone of [...valid].sort(byAreaThenId)) {
    const rec = run.records.get(zone.id)
    if (!rec || !rec.report || rec.report.verdict !== 'grid') continue
    if (hiddenZones.has(zone.id)) continue // E2
    if (valid.some((other) => other.id !== zone.id && zoneRelation(other, zone) === 'partial')) continue // E3
    let largest = 0
    for (const shape of compsOf(rec.key)) if (shape.size > largest) largest = shape.size
    if (largest < ZONE_GROWTH.minComponent) continue // E4
    candidates.push({ zone, rec, trial1: rec.report.trial1 })
  }
  if (candidates.length === 0) return { sizes: [], needy: [], cost: 0, overBudget: false }
  const needy = candidates.map((c) => c.zone.id)

  // §1.5 : charge maximale, tout ou rien. Comptes du 1er passage seulement (aucune horloge).
  const k = ZONE_GROWTH.cost
  let n = 0
  for (const item of g.allItems) if (item.kind !== 'group') n++
  let obstacles = 0
  let weight = 0
  let stars = 0
  const searchLoad = new Map<string, number>()
  for (const rec of run.records.values()) {
    // Un tour range chaque partition parmi ses obstacles (nombreuses zones : 400 zones sans lien
    // coûtent déjà 390 ms au socle, en Intelligent).
    obstacles += rec.ctx.obstacles.length
    // Composantes estimées avec le budget de ce dernier appel : liens + 1 (= éléments + cycles ;
    // zo, 59 éléments et 17 cycles, coûte deux fois plus que zan, 84 éléments et 2 cycles).
    // Étoile (un élément porte ≥ STAR_LEAVES feuilles : rosace O3d ou grande gerbe) : sa
    // recherche de grappe coûte environ 0,009 ms par taille², d'où S2.
    let w = 0
    let s2 = 0
    let linksEstimated = 0
    for (const shape of estimatedShapes(compsOf(rec.key), rec.budgetLeft)) {
      w += shape.links + 1
      linksEstimated += shape.links
      if (shape.leaves >= STAR_LEAVES) s2 += shape.size * shape.size
    }
    weight += w
    stars += s2
    // Estimation des liens de la zone (recherche, filet C1) : les liens des composantes estimées
    // sont déjà payés par W ; chaque lien non estimé se compare à tous les liens de la zone.
    let links = 0
    for (const shape of compsOf(rec.key)) links += shape.links
    searchLoad.set(rec.key, w + k.perStarSearch * s2 + k.perUnestimatedLink * (links - linksEstimated) * links)
  }
  let searchSum = 0
  let searchMin = Infinity
  for (const c of candidates) {
    const q = searchLoad.get(c.rec.key) ?? 0
    searchSum += q
    if (q < searchMin) searchMin = q
  }
  // Tours du moteur : 2 passages d'un tour, ou, si un ensemble est retenu, 3 passages de 2 tours
  // (zoM + 2 000 éléments : 213 à 252 ms mesurés, que « 2 + k » passages estimaient à 158).
  const kept = run.kept > 0 ? 1 : 0
  const rounds = (2 + kept) * (1 + kept)
  const cost =
    rounds * (k.perItem * n + k.perObstacle * obstacles + k.perEstimated * weight + k.perStar * stars) +
    k.perLinked * searchSum +
    k.perLinked * (searchSum - searchMin)
  if (cost > k.max) return { sizes: [], needy, cost, overBudget: true }

  // §2 à §4 : recherche zone par zone, cadres courants.
  const zonesNow = new Map<string, LayoutZone>()
  for (const zone of valid) zonesNow.set(zone.id, zone)
  const out: ZoneSize[] = []
  for (const { zone, rec, trial1 } of candidates) {
    const members = rec.ctx.members
    const e0 = estimateLinks(members, run.positions, g.edges)
    if (!(e0 > 0)) continue // §2.1 : la garde stricte ne pourrait jamais être tenue
    const origin: Size = { w: zone.width, h: zone.height }
    const borner = makeBounds(zone, valid, zonesNow, itemBlockers(zone, g.allItems, run.positions, grid), grid)
    const nat = naturalExtent({ ...g.partition, ctx: { ...rec.ctx, evalBudget: { left: rec.budgetLeft } } })
    let c: Size = nat ? borner(firstCandidate(zone, nat, grid)) : origin
    // La forme naturelle tenait déjà : on part de ce qui déborde de l'essai 1 du passage.
    if (sameSize(c, origin)) c = borner(needStep(zone, origin, trial1, members, grid))
    const tried: Size[] = []
    for (let probeIndex = 0; probeIndex < ZONE_GROWTH.probes; probeIndex++) {
      if (sameSize(c, origin) || tried.some((t) => sameSize(t, c))) break
      tried.push(c)
      const probeZone: LayoutZone = { ...zone, width: c.w, height: c.h }
      const inner = zoneInnerFrame(probeZone)
      const got: { report: PartitionReport | null } = { report: null }
      const probe = layoutPartition({
        ...g.partition,
        trials: 'trees',
        report: (r) => {
          got.report = r
        },
        ctx: {
          ...rec.ctx,
          zone: probeZone,
          anchorAt: { x: inner.x, y: inner.y },
          maxRowWidth: inner.width,
          viewport: { width: inner.width, height: inner.height },
          evalBudget: { left: rec.budgetLeft }
        }
      })
      const report = got.report
      if (report && report.verdict !== 'grid' && probeFramed(members, probe, run.positions, inner, grid)) {
        const e = estimateLinks(members, probePositions(members, probe, run.positions), g.edges)
        if (guardHolds(e, e0)) {
          out.push({ id: zone.id, width: c.w, height: c.h })
          zonesNow.set(zone.id, probeZone)
          if (opts?.stopAtFirst) return { sizes: out, needy, cost, overBudget: false }
          break
        }
      }
      c = borner(needStep(zone, c, report ? report.trial1 : probe, members, grid))
    }
  }
  out.sort((a, b) => cmpStr(a.id, b.id))
  return { sizes: out, needy, cost, overBudget: false }
}

/**
 * Filet du 2e passage (§6.3) : C1 puis C2 (appartenance, puis cadre intérieur des zones
 * agrandies). `r1` = 1er passage (entrée P, cadres `zones0`) ; `r2` = 2e passage (entrée P1,
 * cadres `zones1` = zones0 ⊕ sizes).
 */
export function checkGrowth(
  g: GrowInput,
  r1: CoreRun,
  r2: CoreRun,
  sizes: ReadonlyArray<ZoneSize>,
  zones0: ReadonlyArray<LayoutZone>,
  zones1: ReadonlyArray<LayoutZone>
): null | 'C1' | 'C2' {
  // C1 : chaque zone agrandie tient en arbres, le moteur l'a acceptée telle quelle, et la garde
  // tient sur les positions réelles.
  for (const size of sizes) {
    const rec1 = r1.records.get(size.id)
    const rec2 = r2.records.get(size.id)
    if (!rec1 || !rec2 || !rec2.report || rec2.report.verdict === 'grid') return 'C1'
    // CE1 (§4, attaque2 D1 « invariants ») : la sonde a estimé les composantes de Z avec le
    // budget du 1er passage. Si une autre zone a pris ce budget avant Z' au 2e passage, ses
    // arbres redeviennent classiques : ce n'est plus le rangement qui a justifié la taille.
    const parts = componentSizes(rec2.ctx.members, g.edges)
    const probed = estimatedByBudget(parts, rec1.budgetLeft)
    const second = estimatedByBudget(parts, rec2.budgetLeft)
    if (probed.some((value, i) => value !== second[i])) return 'C1'
    for (const m of rec2.ctx.members) {
      const o = rec2.output.get(m.id)
      if (!o) continue
      const p = r2.positions.get(m.id)
      if (!p || p.x !== o.x || p.y !== o.y) return 'C1'
    }
    const e0 = estimateLinks(rec1.ctx.members, r1.positions, g.edges)
    const e2 = estimateLinks(rec2.ctx.members, r2.positions, g.edges)
    if (!guardHolds(e2, e0)) return 'C1'
  }
  // C1 (suite) : aucune zone qui tenait en arbres (ou bande) ne retombe en grille ; pas plus de retenus.
  for (const [key, rec1] of r1.records) {
    if (key === '' || !rec1.zone || !rec1.report || rec1.report.verdict === 'grid') continue
    const rec2 = r2.records.get(key)
    if (!rec2 || !rec2.report || rec2.report.verdict === 'grid') return 'C1'
  }
  if (r2.kept > r1.kept) return 'C1'
  // C2 : chaque élément non-zone garde sa zone la plus intérieure (centre, taille stockée).
  // Zones valides filtrées une fois ; `innermostIn` est innermostZoneOf sans la revalidation de
  // chaque zone à chaque appel (INV-2, revue du 04/12 : coût divisé par 2 environ, même résultat
  // puisque les listes sont déjà filtrées, dans le même ordre).
  const valid0 = zones0.filter(isValidZone)
  const valid1 = zones1.filter(isValidZone)
  const innermostIn = (centre: Point, valid: ReadonlyArray<LayoutZone>): string => {
    let best: LayoutZone | null = null
    for (const zone of valid) {
      if (!containsPoint(zone, centre)) continue
      if (!best || areaOf(zone) < areaOf(best) || (areaOf(zone) === areaOf(best) && zone.id < best.id)) best = zone
    }
    return best?.id ?? ''
  }
  // Cadres intérieurs des zones agrandies Z' (pour la garde « cadre intérieur » ci-dessous).
  const grown = new Set(sizes.map((size) => size.id))
  const innerOf = new Map<string, Box>()
  for (const zone of valid1) if (grown.has(zone.id) && !innerOf.has(zone.id)) innerOf.set(zone.id, zoneInnerFrame(zone))
  /** Éléments déplacés au 2e passage dont la zone la plus intérieure est une zone agrandie. */
  const framed: Array<{ item: ArrangeItem; at: Point; inner: Box }> = []
  for (const item of g.allItems) {
    if (item.kind === 'group') continue
    const ranged = r2.positions.get(item.id)
    // Élément NON rangé à coordonnées non finies : ignoré, comme le moteur (obstacles) et les
    // bloqueurs (itemBlockers). Le compter en (0, 0) refusait à chaque clic (attaque2, D2 « code »).
    if (!ranged && (!Number.isFinite(item.x) || !Number.isFinite(item.y))) continue
    const p: Point = { x: finiteOr(item.x, 0), y: finiteOr(item.y, 0) }
    const q = ranged ?? p
    const zoneAfter = innermostIn(centreOf(item, q), valid1)
    if (innermostIn(centreOf(item, p), valid0) !== zoneAfter) return 'C2'
    const inner = ranged && r2.moved.has(item.id) ? innerOf.get(zoneAfter) : undefined
    if (ranged && inner) framed.push({ item, at: ranged, inner })
  }
  // C2 (cadre intérieur, décision du 04/12/2026) : un élément que le 2e passage déplace dans une
  // zone agrandie doit tenir dans le cadre intérieur de Z' (bords compris), en taille q() comme
  // le moteur et checkZoneBoard des tests. Le moteur garde des arbres qui débordent du cadre
  // intérieur tant qu'ils restent dans la zone (keptByEngine) : sans cette garde, Q5 créait de tels
  // débords (10 à 44 px) dans des zones qu'il venait d'agrandir. On rend alors le 1er passage.
  // Même règle que la sonde (`outsideInnerFrame`, INV-1) : la sonde refuse déjà ces tailles ; la
  // garde reste le filet du 2e passage (contexte des autres partitions changé). Coût : O(déplacés).
  for (const { item, at, inner } of framed) {
    if (outsideInnerFrame(at, item.width, item.height, inner, g.grid)) return 'C2'
  }
  return null
}
