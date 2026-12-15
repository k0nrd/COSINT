/**
 * Faux moteur du rangement automatique (lot MODES, §4.2) : permet de tester
 * `arrangeBoard` sans le vrai `lib/autoLayout.ts`. AUCUN import à l'exécution du
 * moteur réel (types seulement).
 *
 * - layoutLinkedBlocks : une composante connexe (≥ 2) = un bloc en une rangée,
 *   éléments par rang, écart 60, ancre = 1er élément ;
 * - placeBlocks : étagères du §2.5.1 sans dégagement, ancre du §2.5.2, bande
 *   toujours à droite ;
 * - layoutByZones : une seule partition { key: '', zone: null, members, obstacles },
 *   kept = 0, seules les positions qui changent ; espion des appels (opts reçus).
 *
 * Aide de test aussi : `makeItem`, `finalBoxes`, `boardItems120` (tableau
 * déterministe des tests à vrai moteur, repris du banc bench2.mjs).
 *
 * Q5 (a), zones agrandies (spec-q5a §7.3) : `withZoneSizes`, `applyResult` (déplacements ET
 * tailles de zone) et `arrangeViolations(…, { zoneSizes })`. Sans `zoneSizes`, rien ne change,
 * sauf un point : un élément immobile à position ou taille non finie n'est plus un obstacle
 * (le moteur l'ignore aussi).
 *
 * Aides communes des tests Q5 (arrangeZoneGrowth.test.ts et arrangeZoneGrowthStress.test.ts,
 * revue du 04/12/2026, T-07) : `arrangeInput`, `reversedBoard`, `canonResult`,
 * `allVisibleNonZones` (sélection du témoin « tout sélectionné »), `onGrid`, `frameOf`,
 * `capViolations` (plafonds d'une zone agrandie), `outsideGrownFrame` (cadre intérieur des zones
 * agrandies ; le cadre du moteur est passé par le test) et `bestUnder` (durées, T-01).
 */
import type {
  LayoutEdge,
  LayoutOptions,
  LayoutRect,
  LayoutZone,
  PlaceOptions,
  PlaceRegion,
  ZonedLayoutRect,
  ZonePartitionContext,
  ZoneRunOptions
} from '@/lib/autoLayout'
import type {
  ArrangeEngine,
  ArrangeInput,
  ArrangeItem,
  ArrangeMode,
  ArrangeResult,
  LayoutBlock,
  Point,
  ZoneSize
} from '@/lib/arrange/types'

const GAP_X = 60

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function ceilGrid(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}

function snapRound(value: number, grid: number): number {
  return Math.round(value / grid) * grid
}

function q(value: number, grid: number): number {
  const v = Number.isFinite(value) ? value : 1
  return ceilGrid(Math.max(1, Math.ceil(v)), grid)
}

export interface FakeZoneCall {
  nodes: ZonedLayoutRect[]
  zones: LayoutZone[]
  opts: ZoneRunOptions
  /** Contexte passé à `layout` (une seule partition). */
  ctx: ZonePartitionContext
  /** `opts.movable(members)` évalué sur la partition unique (null si absent). */
  movable: ReadonlySet<string> | null
}

export interface FakeEngine extends ArrangeEngine {
  zoneCalls: FakeZoneCall[]
  linkedCalls: Array<{ nodes: LayoutRect[]; edges: LayoutEdge[]; opts?: LayoutOptions }>
  placeCalls: Array<{ primary: PlaceRegion; side: PlaceRegion | null; opts?: PlaceOptions }>
  reset(): void
}

export function createFakeEngine(): FakeEngine {
  const engine: FakeEngine = {
    zoneCalls: [],
    linkedCalls: [],
    placeCalls: [],
    reset() {
      engine.zoneCalls.length = 0
      engine.linkedCalls.length = 0
      engine.placeCalls.length = 0
    },

    layoutLinkedBlocks(nodes, edges, opts = {}) {
      engine.linkedCalls.push({ nodes, edges, opts })
      const grid = opts.grid ?? 1
      const rank = opts.rank
      const rankOf = (id: string): number => rank?.get(id) ?? Infinity
      const byRank = (a: string, b: string): number => cmp(rankOf(a), rankOf(b)) || cmp(a, b)
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const parent = new Map<string, string>()
      const find = (id: string): string => {
        let root = id
        while (parent.get(root) !== root) root = parent.get(root)!
        return root
      }
      for (const n of nodes) parent.set(n.id, n.id)
      const linked = new Set<string>()
      for (const e of edges) {
        if (e.source === e.target || !byId.has(e.source) || !byId.has(e.target)) continue
        linked.add(e.source)
        linked.add(e.target)
        const a = find(e.source)
        const b = find(e.target)
        if (a !== b) parent.set(a, b)
      }
      const comps = new Map<string, string[]>()
      for (const id of linked) {
        const root = find(id)
        const list = comps.get(root)
        if (list) list.push(id)
        else comps.set(root, [id])
      }
      const blocks: LayoutBlock[] = []
      for (const ids of comps.values()) {
        if (ids.length < 2) continue
        ids.sort(byRank)
        let x = 0
        let height = 0
        const items = ids.map((id, i) => {
          const n = byId.get(id)!
          const w = q(n.width, grid)
          const h = q(n.height, grid)
          if (i > 0) x = ceilGrid(x, grid)
          const item = { id, x, y: 0, w, h }
          x = x + w + GAP_X
          height = Math.max(height, h)
          return item
        })
        const last = items[items.length - 1]
        blocks.push({ key: `tree:${ids[0]}`, items, width: last.x + last.w, height, anchorId: ids[0] })
      }
      blocks.sort(
        (a, b) => cmp(b.items.length, a.items.length) || cmp(rankOf(a.anchorId), rankOf(b.anchorId)) || cmp(a.anchorId, b.anchorId)
      )
      return blocks
    },

    placeBlocks(primary, side, current, opts = {}) {
      engine.placeCalls.push({ primary, side, opts })
      const grid = opts.grid ?? 1
      const componentGap = opts.componentGap ?? 160
      const shelf = (region: PlaceRegion): { rel: Map<LayoutBlock, Point>; W: number; H: number } => {
        const gap = region.gap ?? componentGap
        const widest = Math.max(0, ...region.blocks.map((b) => b.width))
        const area = region.blocks.reduce((s, b) => s + (b.width + gap) * (b.height + gap), 0)
        let limit = region.maxRowWidth ?? Math.max(widest, Math.ceil(1.6 * Math.sqrt(area)))
        if (opts.maxRowWidth !== undefined) limit = Math.min(limit, opts.maxRowWidth)
        const maxPerRow = region.maxPerRow ?? Infinity
        const rel = new Map<LayoutBlock, Point>()
        let x = 0
        let y = 0
        let rowH = 0
        let count = 0
        let W = 0
        let H = 0
        for (const b of region.blocks) {
          if (count > 0 && (b.newRow || x + b.width > limit || count >= maxPerRow)) {
            x = 0
            y = ceilGrid(y + rowH + gap, grid)
            rowH = 0
            count = 0
          }
          rel.set(b, { x, y })
          W = Math.max(W, x + b.width)
          H = Math.max(H, y + b.height)
          x = ceilGrid(x + b.width + gap, grid)
          rowH = Math.max(rowH, b.height)
          count++
        }
        return { rel, W, H }
      }
      let main = primary
      let band = side
      if (main.blocks.length === 0 && band) {
        main = band
        band = null
      }
      const P = shelf(main)
      const rel = new Map(P.rel)
      const order = [...main.blocks]
      if (band && band.blocks.length > 0) {
        const S = shelf(band)
        const dx = ceilGrid(P.W + componentGap, grid)
        for (const [b, p] of S.rel) rel.set(b, { x: p.x + dx, y: p.y })
        order.push(...band.blocks)
      }
      const out = new Map<string, Point>()
      if (order.length === 0) return out
      const first = order[0]
      const anchorItem = first.items.find((i) => i.id === first.anchorId) ?? first.items[0]
      let cand: Point
      if (opts.anchorAt) cand = { x: ceilGrid(opts.anchorAt.x, grid), y: ceilGrid(opts.anchorAt.y, grid) }
      else {
        const at = current.get(anchorItem.id) ?? { x: 0, y: 0 }
        cand = { x: snapRound(at.x, grid) - anchorItem.x, y: snapRound(at.y, grid) - anchorItem.y }
      }
      const firstRel = rel.get(first)!
      const base = { x: cand.x - firstRel.x, y: cand.y - firstRel.y }
      for (const b of order) {
        const r = rel.get(b)!
        for (const item of b.items) out.set(item.id, { x: base.x + r.x + item.x, y: base.y + r.y + item.y })
      }
      return out
    },

    layoutByZones(nodes, zones, opts, layout) {
      const rank = opts.rank
      const rankOf = (id: string): number => rank?.get(id) ?? Infinity
      const members = [...nodes].sort((a, b) => cmp(rankOf(a.id), rankOf(b.id)) || cmp(a.id, b.id))
      const ctx: ZonePartitionContext = { key: '', zone: null, members, obstacles: [...(opts.obstacles ?? [])] }
      const movable = opts.movable ? opts.movable(members) : null
      engine.zoneCalls.push({ nodes, zones, opts, ctx, movable })
      const res = layout(ctx)
      const moves = new Map<string, Point>()
      for (const n of members) {
        if (movable && !movable.has(n.id)) continue
        const p = res.get(n.id)
        if (p && (p.x !== n.x || p.y !== n.y)) moves.set(n.id, p)
      }
      return { moves, kept: 0 }
    }
  }
  return engine
}

/** Instance partagée (appeler `fakeEngine.reset()` avant d'inspecter l'espion). */
export const fakeEngine: FakeEngine = createFakeEngine()

let itemSeq = 0

/** Élément de test (valeurs par défaut lisibles ; id auto si absent). */
export function makeItem(partial: Partial<ArrangeItem> & { id?: string }): ArrangeItem {
  const id = partial.id ?? `it${String(itemSeq++).padStart(4, '0')}`
  const width = partial.width ?? 220
  const height = partial.height ?? 110
  return {
    id,
    kind: 'text',
    x: 0,
    y: 0,
    title: id,
    createdAt: 1_700_000_000_000,
    ...partial,
    width,
    height,
    storedWidth: partial.storedWidth ?? width,
    storedHeight: partial.storedHeight ?? height
  }
}

/** Rectangles finaux (position déplacée si présente dans `moves`, sinon d'origine). */
export function finalBoxes(
  items: ArrangeItem[],
  moves: Array<{ id: string; x: number; y: number }>
): Array<{ id: string; x: number; y: number; width: number; height: number }> {
  const byId = new Map(moves.map((m) => [m.id, m]))
  return items.map((item) => {
    const m = byId.get(item.id)
    return { id: item.id, x: m ? m.x : item.x, y: m ? m.y : item.y, width: item.width, height: item.height }
  })
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Distance libre entre deux rectangles : séparés si l'un des deux écarts ≥ gap. */
export function separated(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gap: number
): boolean {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  return dx >= gap || dy >= gap
}

const ENTITY_TYPES = ['person', 'username', 'email_address', 'phone_number', 'company', 'ip', 'url', 'generic_other']
const FILE_TITLES = ['rapport.pdf', 'photo.jpg', 'tableau.xlsx', 'notes.txt', 'script.py', 'appel.mp3', 'clip.mp4', 'dump.bin']
const KINDS: ArrangeItem['kind'][] = ['entity', 'entity', 'entity', 'file', 'file', 'image', 'text', 'timestamped', 'link', 'source', 'code']

export interface TestBoard {
  items: ArrangeItem[]
  edges: Array<{ id: string; source: string; target: string }>
  zones: ArrangeItem[]
}

/**
 * Tableau déterministe (banc bench2.mjs) converti en `ArrangeItem` : `count`
 * éléments, part `isolatedShare` sans lien, `crossShare` de liens transverses,
 * genres, types, MIME et `createdAt` tirés au hasard déterministe ; `zoneCount`
 * zones (0, 1 ou 2) placées dans des coins éloignés, avec quelques éléments dedans.
 */
export function boardItems(count: number, seed: number, isolatedShare = 0.25, crossShare = 0.3, zoneCount = 2): TestBoard {
  const random = rng(seed)
  const side = Math.sqrt(count) * 420
  const items: ArrangeItem[] = []
  const base = new Date(2026, 0, 5, 9).getTime()
  for (let i = 0; i < count; i++) {
    const kind = KINDS[Math.floor(random() * KINDS.length)]
    const width = 220 + Math.round(random() * 120)
    const height = 80 + Math.round(random() * 160)
    const dayOffset = Math.floor(random() * 60)
    const createdAt = random() < 0.05 ? 0 : base + dayOffset * 86_400_000 + Math.floor(random() * 36_000_000)
    const title = kind === 'file' ? FILE_TITLES[Math.floor(random() * FILE_TITLES.length)] : `titre ${Math.floor(random() * 1000)}`
    items.push({
      id: `n${String(i).padStart(5, '0')}`,
      kind,
      x: Math.round(random() * side),
      y: Math.round(random() * side),
      width,
      height,
      storedWidth: width,
      storedHeight: height,
      title,
      createdAt,
      ...(kind === 'entity' ? { entityType: ENTITY_TYPES[Math.floor(random() * ENTITY_TYPES.length)] } : {}),
      ...(kind === 'file' ? { mime: random() < 0.5 ? '' : 'application/octet-stream' } : {})
    })
  }
  const linkedCount = Math.round(count * (1 - isolatedShare))
  const edges: TestBoard['edges'] = []
  for (let i = 1; i < linkedCount; i++) {
    const parent = random() < 0.5 ? Math.floor(random() * Math.min(i, 12)) : Math.floor(random() * i)
    edges.push({ id: `e${edges.length}`, source: items[parent].id, target: items[i].id })
  }
  const extra = Math.round(linkedCount * crossShare)
  for (let k = 0; k < extra; k++) {
    const a = Math.floor(random() * linkedCount)
    const b = Math.floor(random() * linkedCount)
    if (a !== b) edges.push({ id: `e${edges.length}`, source: items[a].id, target: items[b].id })
  }
  const zones: ArrangeItem[] = []
  const zoneSpecs = [
    { x: -6000, y: -6000, width: 2400, height: 1800 },
    { x: side + 4000, y: side + 4000, width: 2600, height: 2000 }
  ].slice(0, Math.max(0, Math.min(2, zoneCount)))
  zoneSpecs.forEach((z, zi) => {
    zones.push({
      id: `zone${zi}`,
      kind: 'group',
      x: z.x,
      y: z.y,
      width: z.width,
      height: z.height,
      storedWidth: z.width,
      storedHeight: z.height,
      title: `Zone ${zi}`,
      createdAt: base
    })
    // Quelques éléments (reliés ou non) déplacés dans la zone.
    for (let k = 0; k < 6; k++) {
      const item = items[(zi * 7 + k * 11) % count]
      item.x = z.x + 100 + (k % 3) * 600
      item.y = z.y + 200 + Math.floor(k / 3) * 500
    }
  })
  return { items: [...items, ...zones], edges, zones }
}

// ——— Aides des tests à vrai moteur (arrangeSmart / ByType / ByAdded / Grid) ———

type Move = { id: string; x: number; y: number }

/** Éléments après application des déplacements. */
export function applyMoves(items: ArrangeItem[], moves: Move[]): ArrangeItem[] {
  const byId = new Map(moves.map((m) => [m.id, m]))
  return items.map((item) => {
    const m = byId.get(item.id)
    return m ? { ...item, x: m.x, y: m.y } : item
  })
}

/** Zone la plus intérieure contenant le CENTRE (taille stockée) ; '' hors zone. */
export function innermostZoneId(item: ArrangeItem, zones: ArrangeItem[]): string {
  const cx = item.x + item.storedWidth / 2
  const cy = item.y + item.storedHeight / 2
  let best: ArrangeItem | null = null
  for (const z of zones) {
    if (cx < z.x || cx > z.x + z.storedWidth || cy < z.y || cy > z.y + z.storedHeight) continue
    const area = z.storedWidth * z.storedHeight
    const bestArea = best ? best.storedWidth * best.storedHeight : Infinity
    if (!best || area < bestArea || (area === bestArea && z.id < best.id)) best = z
  }
  return best?.id ?? ''
}

// ——— Q5 (a) : zones agrandies (spec-q5a §7.3) ———

type Rect = { x: number; y: number; width: number; height: number }

/** Déplacements et tailles de zone d'un rangement (le résultat `arranged` convient tel quel). */
export interface MovesAndSizes {
  moves: Move[]
  zoneSizes?: ReadonlyArray<ZoneSize>
}

/** Taille qu'écrirait `arrangeNodes` (sync/boardOps.ts) : finie et > 0 dans les deux sens. */
const writableSize = (s: ZoneSize): boolean =>
  Number.isFinite(s.width) && Number.isFinite(s.height) && s.width > 0 && s.height > 0

/**
 * Tailles de zone appliquées comme les écrit `arrangeNodes` : `width`, `height`, `storedWidth`
 * et `storedHeight` d'un élément `group` seulement, si la taille est finie et > 0 ; le coin ne
 * bouge pas. Les autres tailles sont ignorées (c'est `arrangeViolations` qui les signale).
 */
export function withZoneSizes(items: ArrangeItem[], zoneSizes: ReadonlyArray<ZoneSize> = []): ArrangeItem[] {
  if (zoneSizes.length === 0) return items
  const byId = new Map<string, ZoneSize>()
  for (const s of zoneSizes) if (s && typeof s.id === 'string' && writableSize(s)) byId.set(s.id, s)
  return items.map((item) => {
    const s = item.kind === 'group' ? byId.get(item.id) : undefined
    return s ? { ...item, width: s.width, height: s.height, storedWidth: s.width, storedHeight: s.height } : item
  })
}

/**
 * Éléments après un rangement : déplacements ET tailles de zone (`withZoneSizes`). Deux formes :
 * `applyResult(items, res)` avec le résultat `arranged`, ou `applyResult(items, moves, zoneSizes)`.
 * Sans taille, c'est `applyMoves`.
 */
export function applyResult(items: ArrangeItem[], result: MovesAndSizes): ArrangeItem[]
export function applyResult(items: ArrangeItem[], moves: Move[], zoneSizes?: ReadonlyArray<ZoneSize>): ArrangeItem[]
export function applyResult(
  items: ArrangeItem[],
  movesOrResult: Move[] | MovesAndSizes,
  zoneSizes: ReadonlyArray<ZoneSize> = []
): ArrangeItem[] {
  const moves = Array.isArray(movesOrResult) ? movesOrResult : movesOrResult.moves
  const sizes = Array.isArray(movesOrResult) ? zoneSizes : (movesOrResult.zoneSizes ?? [])
  return withZoneSizes(applyMoves(items, moves), sizes)
}

/** Cadre stocké d'une zone (élément `group`). */
export const frameOf = (z: ArrangeItem): Rect => ({ x: z.x, y: z.y, width: z.storedWidth, height: z.storedHeight })

/** Zone valide (comme `isValidZone` du moteur) : coin et taille stockée finis, largeur et hauteur > 0. */
const validZone = (z: ArrangeItem): boolean =>
  [z.x, z.y, z.storedWidth, z.storedHeight].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
  z.storedWidth > 0 &&
  z.storedHeight > 0

/** Relation de Y à Z (spec-q5a §3.1), intersection fermée ; deux cadres égaux : 'partial'. */
export function zoneRelation(y: Rect, z: Rect): 'inside' | 'contains' | 'disjoint' | 'partial' {
  const contact = y.x <= z.x + z.width && z.x <= y.x + y.width && y.y <= z.y + z.height && z.y <= y.y + y.height
  if (!contact) return 'disjoint'
  if (y.x === z.x && y.y === z.y && y.width === z.width && y.height === z.height) return 'partial'
  const within = (a: Rect, b: Rect): boolean =>
    a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
  if (within(y, z)) return 'inside'
  if (within(z, y)) return 'contains'
  return 'partial'
}

/** Bandes ajoutées à une zone agrandie : à droite (hauteur finale), puis en bas avec le coin. */
export function addedBands(z0: Rect, width: number, height: number): Rect[] {
  const out: Rect[] = []
  if (width > z0.width) out.push({ x: z0.x + z0.width, y: z0.y, width: width - z0.width, height })
  if (height > z0.height) out.push({ x: z0.x, y: z0.y + z0.height, width, height: height - z0.height })
  return out
}

const fmt2 = (n: number): string => String(Math.round(n * 100) / 100)

/**
 * Invariants d'un rangement (§6.2-16, 6.2-17) ; renvoie la liste des violations
 * (vide = tout va bien) :
 * - aucune zone, aucun élément masqué, aucun élément hors portée dans `moves` ;
 * - chaque élément garde sa zone la plus intérieure (aucun n'entre ni ne sort) ;
 * - chaque élément DÉPLACÉ d'une zone tient entièrement dans le cadre de sa zone (§1.6
 *   « sans dépasser sa largeur ») — le centre seul ne suffit pas ;
 * - positions déplacées multiples de `grid` ;
 * - écart ≥ 30 entre éléments rangés (déplacés ou non) dont l'un bouge ;
 * - écart ≥ 60 entre un élément déplacé et un obstacle (hors portée, masqués compris). Un élément
 *   immobile à position ou taille non finie n'est pas un obstacle : le moteur l'ignore aussi.
 *
 * Q5 (a), avec `opts.zoneSizes` (spec-q5a §7.3) :
 * - l'appartenance compare (avant, zones d'origine) à (après, zones agrandies : coin d'origine,
 *   taille de `zoneSizes`) ; le cadre se vérifie sur la zone agrandie ;
 * - violations en plus : taille d'un id inconnu ou d'un élément non-zone, taille non finie, zone
 *   rétrécie, coin de zone déplacé, zone masquée agrandie, zone agrandie à moins de 60 px d'une
 *   zone (valide) qui lui était disjointe, élément non membre à moins de 60 px de la bande ajoutée.
 * Sans `zoneSizes` : mêmes messages, même ordre qu'avant Q5.
 */
export function arrangeViolations(
  before: ArrangeItem[],
  moves: Move[],
  scopeIds: string[],
  opts: { grid?: number; checkOverlap?: boolean; checkFrame?: boolean; zoneSizes?: ReadonlyArray<ZoneSize> } = {}
): string[] {
  const grid = opts.grid ?? 22
  const sizes = opts.zoneSizes ?? []
  const out: string[] = []
  const scope = new Set(scopeIds)
  const byId = new Map(before.map((item) => [item.id, item]))
  const zones = before.filter((item) => item.kind === 'group')
  const moved = new Set<string>()
  for (const m of moves) {
    const item = byId.get(m.id)
    if (!item) out.push(`déplacement d'un id inconnu ${m.id}`)
    else if (item.kind === 'group') out.push(`zone déplacée ${m.id}`)
    else if (item.hidden) out.push(`élément masqué déplacé ${m.id}`)
    else if (!scope.has(m.id)) out.push(`élément hors portée déplacé ${m.id}`)
    if (m.x % grid !== 0 || m.y % grid !== 0) out.push(`position hors grille ${m.id} (${m.x}, ${m.y})`)
    moved.add(m.id)
  }
  // Positions ET tailles de zone (les tailles non applicables sont signalées plus bas).
  const after = applyResult(before, moves, sizes)
  const afterById = new Map(after.map((item) => [item.id, item]))
  // Zones d'origine (coin d'avant : une zone déplacée est déjà signalée), à leur taille agrandie.
  const zonesGrown = withZoneSizes(zones, sizes)
  for (const item of before) {
    if (item.kind === 'group') continue
    const z0 = innermostZoneId(item, zones)
    const z1 = innermostZoneId(afterById.get(item.id)!, zonesGrown)
    if (z0 !== z1) out.push(`changement de zone ${item.id} : « ${z0} » → « ${z1} »`)
  }
  if (opts.checkFrame !== false) {
    for (const item of after) {
      if (item.kind === 'group' || !moved.has(item.id)) continue
      // Appartenance indéfinie (taille stockée non finie) : pas de cadre à vérifier.
      if (!Number.isFinite(item.storedWidth) || !Number.isFinite(item.storedHeight)) continue
      const zoneId = innermostZoneId(byId.get(item.id)!, zones)
      if (!zoneId) continue
      // Cadre de la zone APRÈS agrandissement (le cadre d'origine sans `zoneSizes`).
      const zone = zonesGrown.find((z) => z.id === zoneId)!
      const w = Number.isFinite(item.width) ? Math.max(1, item.width) : 1
      const h = Number.isFinite(item.height) ? Math.max(1, item.height) : 1
      const over = Math.max(
        zone.x - item.x,
        zone.y - item.y,
        item.x + w - (zone.x + zone.storedWidth),
        item.y + h - (zone.y + zone.storedHeight)
      )
      if (over > 0) out.push(`hors du cadre de sa zone ${item.id} (« ${zoneId} », ${over} px)`)
    }
  }
  if (opts.checkOverlap !== false) {
    const movedItems = after.filter((item) => moved.has(item.id))
    const others = after.filter(
      (item) => item.kind !== 'group' && !moved.has(item.id) && [item.x, item.y, item.width, item.height].every(Number.isFinite)
    )
    for (let i = 0; i < movedItems.length; i++) {
      for (let j = i + 1; j < movedItems.length; j++) {
        if (!separated(movedItems[i], movedItems[j], 30)) out.push(`chevauchement ${movedItems[i].id} / ${movedItems[j].id}`)
      }
      for (const other of others) {
        const gap = scope.has(other.id) ? 30 : 60
        if (!separated(movedItems[i], other, gap)) out.push(`trop près (${gap}) ${movedItems[i].id} / ${other.id}`)
      }
    }
  }
  // ——— Q5 (a) : tailles de zone ———
  for (const s of sizes) {
    const zone = s ? byId.get(s.id) : undefined
    if (!zone || zone.kind !== 'group') {
      out.push(`taille d'un id inconnu ou d'un élément non-zone ${s?.id}`)
      continue
    }
    if (!Number.isFinite(s.width) || !Number.isFinite(s.height)) {
      out.push(`taille non finie ${s.id}`)
      continue
    }
    if (s.width < zone.storedWidth || s.height < zone.storedHeight)
      out.push(`zone rétrécie ${s.id} (${fmt2(zone.storedWidth)} × ${fmt2(zone.storedHeight)} → ${fmt2(s.width)} × ${fmt2(s.height)})`)
    const z1 = afterById.get(s.id)!
    if (z1.x !== zone.x || z1.y !== zone.y) out.push(`coin de zone déplacé ${s.id}`)
    if (zone.hidden) out.push(`zone masquée agrandie ${s.id}`)
    const f0 = frameOf(zone)
    const f1 = frameOf(z1)
    const bands = addedBands(f0, s.width, s.height)
    if (bands.length === 0) continue
    // Zones valides qui lui étaient disjointes (cadres d'origine) : à ≥ 60 px des bandes ajoutées.
    for (const y of zones) {
      if (!validZone(y)) continue
      if (y.id === s.id || zoneRelation(frameOf(y), f0) !== 'disjoint') continue
      const y1 = frameOf(afterById.get(y.id)!)
      if (bands.some((b) => !separated(b, y1, 60)))
        out.push(`zone agrandie à moins de 60 px d'une zone qui lui était disjointe ${s.id} / ${y.id}`)
    }
    // Éléments non membres (centre hors de la zone agrandie), masqués compris, à ≥ 60 px des bandes.
    for (const e of after) {
      if (e.kind === 'group') continue
      const cx = e.x + e.storedWidth / 2
      const cy = e.y + e.storedHeight / 2
      if (cx >= f1.x && cx <= f1.x + f1.width && cy >= f1.y && cy <= f1.y + f1.height) continue
      const r = { x: e.x, y: e.y, width: Math.max(e.width, e.storedWidth), height: Math.max(e.height, e.storedHeight) }
      if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) continue
      if (bands.some((b) => !separated(r, b, 60)))
        out.push(`élément non membre à moins de 60 px de la bande ajoutée ${s.id} / ${e.id}`)
    }
  }
  return out
}

// ——— Q5 (a) : aides communes des tests Q5 (arrangeZoneGrowth*.test.ts, revue du 04/12, T-07) ———

/** Pas de la grille du rangement. */
const Q5_GRID = 22
/** Tolérance des bords du cadre intérieur : 1e-9 pas, comme la garde « C2 cadre intérieur ». */
const Q5_EPS = 1e-9 * Q5_GRID

/** Tableau vu par le rangement : éléments et liens. */
type ArrangeBoardData = { items: ArrangeItem[]; edges: TestBoard['edges'] }
type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>

/**
 * Entrée d'un clic « Ranger » sur tout le tableau : aucune sélection, aucun lien masqué,
 * compartiments « auto », tous les éléments (`unlinkedChoice: 'all'`) ; `extra` remplace des champs.
 */
export function arrangeInput(mode: ArrangeMode, b: ArrangeBoardData, extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode,
    items: b.items,
    edges: b.edges,
    hiddenEdgeIds: new Set<string>(),
    selectedIds: new Set<string>(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all',
    ...extra
  }
}

/** Le même tableau, éléments et liens dans l'ordre inverse (contrôle « entrées inversées »). */
export function reversedBoard(b: ArrangeBoardData): ArrangeBoardData {
  return { items: [...b.items].reverse(), edges: [...b.edges].reverse() }
}

/** Ce qui compte d'un rangement : déplacements (triés par id), éléments retenus, tailles. */
export function canonResult(r: Arranged): { moves: Arranged['moves']; kept: number; zoneSizes: ZoneSize[] | null } {
  return { moves: r.moves, kept: r.kept, zoneSizes: r.zoneSizes ?? null }
}

/**
 * Tous les éléments non-zone visibles. Sélection du témoin « tout sélectionné » : même rangement
 * que tout le tableau (mêmes éléments, mêmes obstacles), sans agrandissement possible (une
 * sélection ne fait jamais grandir une zone).
 */
export function allVisibleNonZones(items: ArrangeItem[]): Set<string> {
  return new Set(items.filter((i) => i.kind !== 'group' && i.hidden !== true).map((i) => i.id))
}

/** Taille réservée par le moteur (`q()`) : au pas de `grid`, 1 avant l'arrondi pour une taille non finie. */
export function onGrid(v: number, grid = Q5_GRID): number {
  return q(v, grid)
}

/**
 * Plafonds d'une zone agrandie (spec-q5a §2.7, §2.8, §3.2) : ni rétrécie, ×2 au plus par
 * dimension, ×2,25 au plus en aire, accroissements multiples de 22, jamais à cheval, et au plus
 * jusqu'à 22 px du bord droit / bas d'une parente (sauf si elle y était déjà). `plafondsQ5` du
 * banc n'est pas dans les aides du dépôt : c'est sa version de test.
 */
export function capViolations(before: ArrangeItem[], sizes: ReadonlyArray<ZoneSize> = []): string[] {
  const out: string[] = []
  const byId = new Map(before.map((i) => [i.id, i]))
  const zones = before.filter((i) => i.kind === 'group')
  const multiple = (d: number): boolean => Math.abs(d / Q5_GRID - Math.round(d / Q5_GRID)) < 1e-9
  for (const s of sizes) {
    const z = byId.get(s.id)
    if (!z || z.kind !== 'group') {
      out.push(`taille d'un id inconnu ou d'un élément non-zone ${s.id}`)
      continue
    }
    const W = z.storedWidth
    const H = z.storedHeight
    if (s.width < W || s.height < H) out.push(`zone rétrécie ${s.id}`)
    if (s.width > 2 * W) out.push(`largeur au-delà de ×2 ${s.id} (${W} → ${s.width})`)
    if (s.height > 2 * H) out.push(`hauteur au-delà de ×2 ${s.id} (${H} → ${s.height})`)
    if (s.width * s.height > 2.25 * W * H * (1 + 1e-12)) out.push(`aire au-delà de ×2,25 ${s.id}`)
    if (!multiple(s.width - W)) out.push(`accroissement de largeur non multiple de 22 ${s.id} (${s.width - W})`)
    if (!multiple(s.height - H)) out.push(`accroissement de hauteur non multiple de 22 ${s.id} (${s.height - H})`)
    for (const y of zones) {
      if (y.id === s.id) continue
      const rel = zoneRelation(frameOf(y), frameOf(z))
      if (rel === 'partial') out.push(`zone à cheval agrandie ${s.id} / ${y.id}`)
      if (rel !== 'contains') continue
      const maxW = Math.max(W, y.x + y.storedWidth - 22 - z.x)
      const maxH = Math.max(H, y.y + y.storedHeight - 22 - z.y)
      if (s.width > maxW + 1e-6) out.push(`largeur au-delà de la parente − 22 ${s.id} / ${y.id}`)
      if (s.height > maxH + 1e-6) out.push(`hauteur au-delà de la parente − 22 ${s.id} / ${y.id}`)
    }
  }
  return out
}

/**
 * Membres déplacés dont la zone la plus intérieure (après, zones agrandies) est une zone agrandie,
 * et qui sortent de son cadre intérieur (bords compris, tailles au pas `onGrid`). `innerFrame` :
 * le cadre intérieur du moteur (`zoneInnerFrame` de lib/autoLayout), passé par le test, car ce
 * module n'importe pas le moteur réel.
 */
export function outsideGrownFrame(
  before: ArrangeItem[],
  r: MovesAndSizes,
  innerFrame: (zone: { id: string } & Rect) => Rect
): string[] {
  const sizes = r.zoneSizes ?? []
  if (sizes.length === 0) return []
  const after = applyResult(before, r)
  const zones1 = after.filter((i) => i.kind === 'group')
  const grown = new Set(sizes.map((s) => s.id))
  const moved = new Set(r.moves.map((m) => m.id))
  const out: string[] = []
  for (const item of after) {
    if (item.kind === 'group' || !moved.has(item.id)) continue
    const zoneId = innermostZoneId(item, zones1)
    if (!grown.has(zoneId)) continue
    const z = zones1.find((g) => g.id === zoneId)!
    const f = innerFrame({ id: z.id, x: z.x, y: z.y, width: z.storedWidth, height: z.storedHeight })
    const w = onGrid(item.width)
    const h = onGrid(item.height)
    if (item.x < f.x - Q5_EPS || item.y < f.y - Q5_EPS || item.x + w > f.x + f.width + Q5_EPS || item.y + h > f.y + f.height + Q5_EPS) {
      out.push(`${item.id} hors du cadre intérieur de « ${zoneId} » (${item.x}, ${item.y}, ${w} × ${h})`)
    }
  }
  return out
}

/**
 * Les machines partagées de GitHub (variable `CI`) sont lentes et irrégulières : le 15/12/2026, le
 * même commit y passait puis y échouait à dix minutes d'écart (pile de 2 000 cartes : 707 ms, contre
 * 150 à 210 ms sur un poste). Les bornes gardent leur sens sur un poste ; en CI, elles ne servent
 * qu'à repérer une régression grave (4 fois plus lent).
 */
const CI_SLOWNESS = process.env.CI ? 4 : 1

/** Durée mesurée (ms) ramenée à celle d'un poste : à comparer aux bornes des tests de durée. */
export function perfMs(elapsed: number): number {
  return elapsed / CI_SLOWNESS
}

/**
 * Meilleure durée (ms, ramenée à un poste par `perfMs`) de `run` face à une borne `limit` : un
 * rangement d'échauffement, puis au plus 3 séries de 3 rangements ; on garde la meilleure durée et
 * l'on s'arrête dès qu'une série passe sous la borne (même mesure que N-M4 d'arrangeEngine.test.ts).
 * Un moteur vraiment plus lent dépasse la borne à chaque série ; un pic de charge passager,
 * seulement à une série.
 */
export function bestUnder(run: () => unknown, limit: number): number {
  run() // échauffement JIT
  let best = Infinity
  for (let series = 0; series < 3 && best >= limit; series++) {
    for (let k = 0; k < 3; k++) {
      const start = performance.now()
      run()
      best = Math.min(best, perfMs(performance.now() - start))
    }
  }
  return best
}

/** Boîte englobante des éléments donnés. */
export function bboxOf(items: Array<{ x: number; y: number; width: number; height: number }>): {
  x: number
  y: number
  width: number
  height: number
} {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const item of items) {
    x0 = Math.min(x0, item.x)
    y0 = Math.min(y0, item.y)
    x1 = Math.max(x1, item.x + item.width)
    y1 = Math.max(y1, item.y + item.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/**
 * T-0019, mode « Par date de l'événement » : `eventStart` (et parfois `eventEnd`) déterministes,
 * en heure LOCALE. Une part `undatedShare` des éléments non-zone reste sans date ; les autres
 * tombent un jour tiré parmi `spanDays` jours à partir de `from`, à une heure tirée ; 1 sur 5
 * porte une durée (`eventEnd` = début + 0 à 9 jours).
 */
export function withEventDates(
  board: TestBoard,
  seed: number,
  undatedShare = 0.2,
  spanDays = 60,
  from = new Date(2019, 0, 7, 9).getTime()
): TestBoard {
  const random = rng(seed)
  const items = board.items.map((item) => {
    if (item.kind === 'group') return item
    const undated = random() < undatedShare
    const day = Math.floor(random() * spanDays)
    const hour = Math.floor(random() * 12)
    const span = random() < 0.2 ? Math.floor(random() * 10) : -1
    if (undated) return item
    const d = new Date(from)
    d.setDate(d.getDate() + day)
    d.setHours(hour, 0, 0, 0)
    const eventStart = d.getTime()
    return span >= 0 ? { ...item, eventStart, eventEnd: eventStart + span * 86_400_000 } : { ...item, eventStart }
  })
  return { ...board, items }
}

/** Marque une part déterministe des éléments comme masqués par un filtre (obstacles). */
export function withHidden(board: TestBoard, share: number, seed: number): TestBoard {
  const random = rng(seed)
  const items = board.items.map((item) =>
    item.kind !== 'group' && random() < share ? { ...item, hidden: true } : item
  )
  return { ...board, items }
}

/**
 * Tableau « type enquête » de 84 éléments (banc bench3.mjs) en `ArrangeItem` :
 * personne → 3 pseudos → (fiche de résultats + 8 comptes → 2 détails) ; e-mail → 4.
 * Ids `e000`… (la personne est `e000`).
 */
export function investigationItems84(): TestBoard {
  const items: ArrangeItem[] = []
  const edges: TestBoard['edges'] = []
  let k = 0
  const t0 = new Date(2026, 1, 2, 9).getTime()
  const add = (entityType: string, w = 260, h = 118, extra: Partial<ArrangeItem> = {}): string => {
    const id = `e${String(k++).padStart(3, '0')}`
    items.push({
      id,
      kind: 'entity',
      entityType,
      x: (k * 137) % 2400,
      y: (k * 211) % 1600,
      width: w,
      height: h,
      storedWidth: w,
      storedHeight: h,
      title: `${entityType} ${k}`,
      createdAt: t0 + k * 60_000,
      ...extra
    })
    return id
  }
  const link = (source: string, target: string): void => {
    edges.push({ id: `l${edges.length}`, source, target })
  }
  const person = add('person', 280, 200)
  for (let u = 0; u < 3; u++) {
    const handle = add('username')
    link(person, handle)
    const card = add('generic_other', 420, 132, { resultsSeedId: handle })
    link(handle, card)
    for (let a = 0; a < 8; a++) {
      const account = add('account_profile', 280, 230)
      link(handle, account)
      for (let d = 0; d < 2; d++) link(account, add('url', 240, 90))
    }
  }
  const email = add('email_address')
  link(person, email)
  for (let i = 0; i < 4; i++) link(email, add('domain_name'))
  link(items[5].id, items[30].id)
  link(items[12].id, items[50].id)
  return { items, edges, zones: [] }
}

// ——— Tableaux des constats de revue (zones : cadre ALGO-1, ordre ALGO-2) ———

const T_REVIEW = 1_767_600_000_000

/**
 * ALGO-1 (A) : 9 PDF 300 × 150 dans une zone de 1044 × 1400 (intérieur 1000 px). Un bloc
 * de ⌈√9⌉ = 3 colonnes mesure 1056 px : avant correctif, f2, f5 et f8 débordaient de 26 px
 * à droite (centres dans la zone). Une grille de 2 colonnes tient.
 */
export function narrowZoneBoard(): TestBoard {
  const zone = makeItem({ id: 'zone', kind: 'group', x: 0, y: 0, width: 1044, height: 1400, createdAt: T_REVIEW })
  const files = Array.from({ length: 9 }, (_, k) =>
    makeItem({
      id: `f${k}`,
      kind: 'file',
      x: 40 + (k % 3) * 320,
      y: 80 + Math.floor(k / 3) * 300,
      width: 300,
      height: 150,
      title: `doc${k}.pdf`,
      mime: 'application/pdf',
      createdAt: T_REVIEW + k * 1000
    })
  )
  return { items: [...files, zone], edges: [], zones: [zone] }
}

/**
 * ALGO-1 (B) : étoile de 7 feuilles 264 × 100 dans une zone de 1844 × 1200 (intérieur
 * 1800). La gerbe compte au moins 6 colonnes (1914 px) : avant correctif, l6 débordait de
 * 92 px à droite.
 */
export function wideStarZoneBoard(): TestBoard {
  const zone = makeItem({ id: 'zone', kind: 'group', x: 0, y: 0, width: 1844, height: 1200, createdAt: T_REVIEW })
  const hub = makeItem({ id: 'h0', kind: 'entity', entityType: 'person', x: 100, y: 100, width: 264, height: 100, createdAt: T_REVIEW })
  const leaves = Array.from({ length: 7 }, (_, i) => {
    const k = i + 1
    return makeItem({
      id: `l${k}`,
      kind: 'entity',
      entityType: 'username',
      x: 100 + (k % 4) * 300,
      y: 400 + Math.floor(k / 4) * 200,
      width: 264,
      height: 100,
      createdAt: T_REVIEW + k * 1000
    })
  })
  const edges = leaves.map((leaf, i) => ({ id: `e${i}`, source: 'h0', target: leaf.id }))
  return { items: [hub, ...leaves, zone], edges, zones: [zone] }
}

/**
 * ALGO-1 (zoneleft) : zone Z (0, 0, 846 × 603) avec une sous-zone Y (366, 88, 352 × 225)
 * près du coin intérieur. Avant correctif, le dégagement poussait a et b en x = -66, hors
 * du bord gauche de Z (centres dans Z).
 */
export function subzoneCornerBoard(): TestBoard {
  const Z = makeItem({ id: 'Z', kind: 'group', x: 0, y: 0, width: 846, height: 603, createdAt: T_REVIEW })
  const Y = makeItem({ id: 'Y', kind: 'group', x: 366, y: 88, width: 352, height: 225, createdAt: T_REVIEW })
  const a = makeItem({ id: 'a', kind: 'file', x: 20, y: 330, width: 350, height: 145, title: 'a.pdf', mime: 'application/pdf', createdAt: T_REVIEW })
  const b = makeItem({ id: 'b', kind: 'file', x: 400, y: 350, width: 333, height: 223, title: 'b.pdf', mime: 'application/pdf', createdAt: T_REVIEW })
  return { items: [a, b, Z, Y], edges: [], zones: [Z, Y] }
}

/** Moteur réel privé des régions ordonnées (témoin du constat ALGO-2 dans les tests). */
export function withoutOrderedRegions(engine: ArrangeEngine): ArrangeEngine {
  const strip = <T extends PlaceRegion | null>(region: T): T =>
    region ? ({ ...region, ordered: undefined } as T) : region
  return { ...engine, placeBlocks: (primary, side, current, opts) => engine.placeBlocks(strip(primary), strip(side), current, opts) }
}
