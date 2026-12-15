/**
 * Rangement automatique « Ranger ▾ » (§1, §2.10) — aiguillage pur des sept modes.
 *
 * `arrangeBoard(input)` ne lit ni l'horloge, ni le hasard, ni le DOM : même entrée →
 * même résultat, quel que soit l'ordre des tableaux d'entrée. Le moteur géométrique
 * (lib/autoLayout.ts) est injectable : les tests du lot MODES passent un faux moteur.
 *
 * T-0019 (spec du lot C §2.1) :
 * - `event` (« Par date de l'événement ») suit le chemin de `added` avec le champ `eventStart`
 *   (buckets.ts) ; aucun élément rangé daté → `nothing` / `noEventDates` (avec `selection: true`
 *   si la portée est la sélection), avant le moteur ;
 *   résumé `event` (jamais `added`), confirmation identique, pas d'agrandissement de zone ;
 * - `declutter` (« Désencombrer ») ne passe pas par le moteur : declutter.ts, juste après la
 *   portée ; jamais de confirmation, jamais d'agrandissement de zone.
 *
 * Q5 (a) (spec-q5a §5.4) : en Intelligent et Par liens, sur tout le tableau, une zone dont les
 * arbres ne tiennent plus peut grandir vers la droite ou le bas (lib/arrange/zoneGrow.ts). Le
 * 1er passage est celui d'aujourd'hui ; un 2e passage (un 3e si une partition est retenue) se
 * fait avec les zones agrandies, puis les contrôles C1 à C4 ; sur un échec, on rend le 1er.
 */
import {
  EVAL_BUDGET,
  layoutByZones as engineLayoutByZones,
  layoutLinkedBlocks as engineLayoutLinkedBlocks,
  placeBlocks as enginePlaceBlocks
} from '@/lib/autoLayout'
import type { Box, LayoutZone, Point, ZonedLayoutRect, ZonePartitionContext } from '@/lib/autoLayout'
import type { ArrangeEdge, ArrangeEngine, ArrangeInput, ArrangeItem, ArrangeResult, ZoneSize } from './types'
import { stableRank } from './families'
import { resolveScope } from './scope'
import { itemBucketKey, planBuckets, type DateField } from './buckets'
import { declutterBoard } from './declutter'
import { layoutPartition, type PartitionReport } from './modes'
import { checkGrowth, planZoneGrowth, withZoneSizes, type CoreRun, type GrowInput, type PartitionRecord } from './zoneGrow'

export * from './types'
export { familyOf, stableRank, FAMILY_OF_KIND } from './families'
export { DECLUTTER, declutterTrace, type DeclutterTrace } from './declutter'

/**
 * Moteur réel. Les exports de '@/lib/autoLayout' sont lus À L'APPEL (liaisons ES
 * vivantes dans des fonctions), jamais au chargement du module.
 */
export const defaultEngine: ArrangeEngine = {
  layoutLinkedBlocks: (nodes, edges, opts) => engineLayoutLinkedBlocks(nodes, edges, opts),
  placeBlocks: (primary, side, current, opts) => enginePlaceBlocks(primary, side, current, opts),
  layoutByZones: (nodes, zones, opts, layout) => engineLayoutByZones(nodes, zones, opts, layout)
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function finite(value: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Modes reconnus ; un autre mode devient Intelligent (T-0019 : `event` et `declutter` ajoutés). */
const ARRANGE_MODES = new Set(['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'])

/** Q5 (a) : déroulé de l'agrandissement d'un rangement (tests, banc). */
export interface ZoneGrowthTrace {
  /** Zones à agrandir (§1.3), dans l'ordre de décision. */
  needy: string[]
  /** Charge estimée T̂ (ms). */
  cost: number
  /** Tailles du plan (avant contrôles). */
  planned: ZoneSize[]
  /** Passages du moteur. */
  passes: 1 | 2 | 3
  /** Raison du refus (on rend alors le 1er passage), null sinon. */
  refused: null | 'cost' | 'plan' | 'C1' | 'C2' | 'C3' | 'C4'
}

/** Rangement du tableau (§2.10) avec le déroulé de Q5 (a). `engine` : moteur géométrique (défaut : lib/autoLayout). */
export function arrangeBoardTrace(
  input: ArrangeInput,
  engine: ArrangeEngine = defaultEngine
): { result: ArrangeResult; growth: ZoneGrowthTrace } {
  const growth: ZoneGrowthTrace = { needy: [], cost: 0, planned: [], passes: 1, refused: null }
  const done = (result: ArrangeResult): { result: ArrangeResult; growth: ZoneGrowthTrace } => ({ result, growth })

  const mode = ARRANGE_MODES.has(input.mode) ? input.mode : 'smart'
  const grid = typeof input.grid === 'number' && Number.isFinite(input.grid) && input.grid > 0 ? input.grid : 22
  const scope = resolveScope(input)
  const { pool, selection, linkedIds } = scope
  if (pool.length < 2) return done({ kind: 'nothing', reason: scope.hiddenCount > 0 ? 'filtered' : 'tooFew' })

  // T-0019 : « Désencombrer » écarte seulement ce qui se chevauche, sans le moteur ni la
  // confirmation des éléments sans lien, et sans agrandir de zone (declutter.ts).
  if (mode === 'declutter') return done(declutterBoard(input, scope, grid))

  const choice = input.unlinkedChoice ?? 'ask'
  const include = mode !== 'links' && (selection || choice !== 'linked')
  const arranged = include ? pool : pool.filter((item) => linkedIds.has(item.id))
  if (arranged.length < 2) return done({ kind: 'nothing', reason: 'noLinked' })

  const rank = stableRank(arranged)
  const byRank = (a: { id: string }, b: { id: string }): number => {
    const ra = rank.get(a.id) ?? Infinity
    const rb = rank.get(b.id) ?? Infinity
    return ra < rb ? -1 : ra > rb ? 1 : cmp(a.id, b.id)
  }
  const ordered = [...arranged].sort(byRank)

  // Modes par date : plan des tranches sur TOUTE la portée rangée (avant le partage par zones).
  // T-0019 : en `event`, aucune tranche datée (aucun `eventStart` valide) → rien à ranger.
  const dateField: DateField | null = mode === 'added' ? 'added' : mode === 'event' ? 'event' : null
  const plan = dateField ? planBuckets(ordered, input.prefs?.bucket ?? 'auto', dateField) : null
  // Relecture U4 : avec une sélection, seule elle a été examinée (le message le dit).
  if (mode === 'event' && plan && plan.keys.length === 0) {
    return done({ kind: 'nothing', reason: 'noEventDates', ...(selection ? { selection: true as const } : {}) })
  }

  const arrangedIds = new Set(ordered.map((item) => item.id))
  const itemsById = new Map<string, ArrangeItem>(ordered.map((item) => [item.id, item]))
  const edges: ArrangeEdge[] = scope.visibleEdges.filter(
    (edge) => arrangedIds.has(edge.source) && arrangedIds.has(edge.target)
  )

  // Obstacles : tout élément hors zone qui n'est pas rangé, masqués compris (P4).
  const obstacles: Box[] = []
  const zones: LayoutZone[] = []
  /** Q5 : zones masquées par un filtre (jamais agrandies, E2). */
  const hiddenZoneIds = new Set<string>()
  /** Q5 : tous les éléments, une fois chacun, triés par id, zones comprises. */
  const boardItems: ArrangeItem[] = []
  const seen = new Set<string>()
  const allItems = [...(Array.isArray(input.items) ? input.items : [])]
    .filter((item) => item && typeof item.id === 'string')
    .sort((a, b) => cmp(a.id, b.id))
  for (const item of allItems) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    boardItems.push(item)
    if (item.kind === 'group') {
      zones.push({ id: item.id, x: item.x, y: item.y, width: item.storedWidth, height: item.storedHeight })
      if (item.hidden === true) hiddenZoneIds.add(item.id)
      continue
    }
    if (arrangedIds.has(item.id)) continue
    if (![item.x, item.y, item.width, item.height].every((v) => typeof v === 'number' && Number.isFinite(v))) continue
    obstacles.push({ x: item.x, y: item.y, width: item.width, height: item.height })
  }

  // Mode Par liens : seuls les membres reliés DANS leur partition bougent.
  const neighbors = new Map<string, string[]>()
  for (const edge of edges) {
    const a = neighbors.get(edge.source)
    if (a) a.push(edge.target)
    else neighbors.set(edge.source, [edge.target])
    const b = neighbors.get(edge.target)
    if (b) b.push(edge.source)
    else neighbors.set(edge.target, [edge.source])
  }
  const movable =
    mode === 'links'
      ? (members: ZonedLayoutRect[]): ReadonlySet<string> => {
          const ids = new Set(members.map((member) => member.id))
          const out = new Set<string>()
          for (const member of members) {
            if ((neighbors.get(member.id) ?? []).some((other) => other !== member.id && ids.has(other))) out.add(member.id)
          }
          return out
        }
      : (members: ZonedLayoutRect[]): ReadonlySet<string> => new Set(members.map((member) => member.id))

  /**
   * Un passage complet du moteur depuis `positions` (éléments rangés), avec les cadres `frames`.
   * Mêmes tailles, obstacles, rangs et `movable` à chaque passage ; aucun cache. Chaque appel de
   * partition est enregistré (le dernier gagne) avec le budget d'estimation lu AVANT l'appel.
   */
  const runCore = (positions: ReadonlyMap<string, Point>, frames: LayoutZone[]): CoreRun => {
    const nodes: ZonedLayoutRect[] = ordered.map((item) => {
      const at = positions.get(item.id)
      return {
        id: item.id,
        x: at ? at.x : finite(item.x, 0),
        y: at ? at.y : finite(item.y, 0),
        width: item.width,
        height: item.height,
        centerWidth: item.storedWidth,
        centerHeight: item.storedHeight
      }
    })
    const records = new Map<string, PartitionRecord>()
    const layout = (ctx: ZonePartitionContext): Map<string, Point> => {
      const budgetLeft = ctx.evalBudget?.left ?? EVAL_BUDGET
      const got: { report: PartitionReport | null } = { report: null }
      const output = layoutPartition({
        mode,
        ctx,
        edges,
        itemsById,
        rank,
        bucketPlan: plan,
        grid,
        engine,
        report: (report) => {
          got.report = report
        }
      })
      records.set(ctx.key, { key: ctx.key, zone: ctx.zone, ctx, budgetLeft, report: got.report, output })
      return output
    }
    const result = engine.layoutByZones(nodes, frames, { obstacles, grid, rank, movable }, layout)
    const out = new Map<string, Point>()
    for (const node of nodes) out.set(node.id, { x: node.x, y: node.y })
    const moved = new Set<string>()
    for (const [id, point] of result.moves) {
      if (!itemsById.has(id) || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
      out.set(id, { x: point.x, y: point.y })
      moved.add(id)
    }
    return { positions: out, kept: result.kept, records, moved }
  }

  // 1er passage : celui d'aujourd'hui (entrée P0).
  const P0 = new Map<string, Point>(ordered.map((item) => [item.id, { x: finite(item.x, 0), y: finite(item.y, 0) }]))
  const r1 = runCore(P0, zones)
  let final: CoreRun = r1
  let sizes: ZoneSize[] = []
  if (!selection && (mode === 'smart' || mode === 'links')) {
    const g: GrowInput = {
      mode,
      grid,
      edges,
      allItems: boardItems,
      partition: { mode, edges, itemsById, rank, bucketPlan: null, grid, engine }
    }
    const G = planZoneGrowth(g, r1, zones)
    growth.needy = G.needy
    growth.cost = G.cost
    if (G.overBudget) growth.refused = 'cost'
    else if (G.needy.length > 0 && G.sizes.length === 0) growth.refused = 'plan'
    else if (G.sizes.length > 0) {
      growth.planned = G.sizes.map((size) => ({ ...size }))
      const zones1 = withZoneSizes(zones, G.sizes)
      // 2e passage À PARTIR DE P1 (jamais de P0), cadres agrandis.
      const r2 = runCore(r1.positions, zones1)
      growth.passes = 2
      let why: ZoneGrowthTrace['refused'] = checkGrowth(g, r1, r2, G.sizes, zones, zones1)
      let last: CoreRun = r2
      if (!why && r2.kept > 0) {
        // C4 : un ensemble retenu → on vérifie le point fixe par un vrai 3e passage.
        const r3 = runCore(r2.positions, zones1)
        growth.passes = 3
        if (!sameRun(r2, r3)) why = 'C4'
        last = r3
      }
      // C3 : le clic suivant ne trouverait plus rien à agrandir.
      if (!why && planZoneGrowth(g, last, zones1, { stopAtFirst: true }).sizes.length > 0) why = 'C3'
      if (why) growth.refused = why
      else {
        final = r2
        sizes = G.sizes
      }
    }
  }

  // Seules les positions qui changent, d'éléments rangés (jamais une zone), triées par id.
  // Q5 : éléments déplacés par un passage retenu, comparés aux item.x / item.y d'entrée.
  const candidates = new Set<string>(r1.moved)
  if (final !== r1) for (const id of final.moved) candidates.add(id)
  const moves: Array<{ id: string; x: number; y: number }> = []
  for (const id of candidates) {
    const item = itemsById.get(id)
    const point = final.positions.get(id)
    if (!item || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    if (point.x === item.x && point.y === item.y) continue
    moves.push({ id, x: point.x, y: point.y })
  }
  moves.sort((a, b) => cmp(a.id, b.id))

  if (!selection && mode !== 'links' && choice === 'ask') {
    const unlinkedIds = moves.filter((move) => !linkedIds.has(move.id)).map((move) => move.id)
    const confirmed = input.confirmedUnlinkedIds ?? new Set<string>()
    if (unlinkedIds.some((id) => !confirmed.has(id))) {
      return done({ kind: 'confirm', unlinkedIds, offerLinkedOnly: mode === 'smart' && linkedIds.size >= 2 })
    }
  }

  // Q5 : filtre de précaution des tailles (zone connue, non masquée, finie, plus grande).
  const zoneById = new Map<string, LayoutZone>(zones.map((zone) => [zone.id, zone]))
  const zoneSizes: ZoneSize[] = sizes
    .filter((size) => {
      const zone = zoneById.get(size.id)
      if (!zone || hiddenZoneIds.has(size.id)) return false
      if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) return false
      return size.width >= zone.width && size.height >= zone.height && (size.width > zone.width || size.height > zone.height)
    })
    .map((size) => ({ id: size.id, width: size.width, height: size.height }))
    .sort((a, b) => cmp(a.id, b.id))

  // T-0019 : éléments rangés sans date d'événement (colonne « Sans date », en dernier).
  let undated = 0
  if (plan && mode === 'event') for (const item of ordered) if (itemBucketKey(item, plan.unit, 'event') === null) undated += 1

  return done({
    kind: 'arranged',
    moves,
    kept: Math.max(0, Math.floor(finite(final.kept, 0))),
    scopeIds: ordered.map((item) => item.id),
    selection,
    ...(plan && mode === 'added'
      ? { added: { unit: plan.unit, columns: plan.keys.length + (plan.unknown ? 1 : 0), unknown: plan.unknown } }
      : {}),
    ...(plan && mode === 'event' ? { event: { unit: plan.unit, columns: plan.keys.length + (undated > 0 ? 1 : 0), undated } } : {}),
    ...(zoneSizes.length > 0 ? { zoneSizes } : {})
  })
}

/** Rangement du tableau (§2.10). `engine` : moteur géométrique (défaut : lib/autoLayout). */
export function arrangeBoard(input: ArrangeInput, engine: ArrangeEngine = defaultEngine): ArrangeResult {
  return arrangeBoardTrace(input, engine).result
}

/** C4 : deux passages identiques (positions de tous les éléments rangés, `kept`, verdicts). */
function sameRun(a: CoreRun, b: CoreRun): boolean {
  if (a.kept !== b.kept) return false
  for (const [id, p] of a.positions) {
    const q = b.positions.get(id)
    if (!q || q.x !== p.x || q.y !== p.y) return false
  }
  const keys = new Set<string>([...a.records.keys(), ...b.records.keys()])
  for (const key of keys) {
    const va = a.records.get(key)?.report?.verdict ?? null
    const vb = b.records.get(key)?.report?.verdict ?? null
    if (va !== vb) return false
  }
  return true
}
