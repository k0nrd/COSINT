/**
 * Q5 (a) — « Ranger » agrandit une zone trop petite vers la droite ou le bas (spec-q5a §7.4).
 *
 * N-Q5-1 à N-Q5-9, N-Q5-13, N-Q5-14 et N-Q5-16, les cas de la correction du 03/12 (CE1, C2 et
 * NaN, tailles infinies, tolérance flottante), la garde « C2 cadre intérieur » (décision du
 * 04/12/2026) et, depuis la revue du 04/12, les filets du 2e passage avec un moteur perturbé
 * (N-Q5-8 c, garde). N-Q5-10 est dans arrangeIntegration.test.ts ; N-Q5-11 dans
 * autoLayout.test.ts ; N-Q5-12 dans arrangeRun.test.ts ; N-Q5-15 (stress) dans
 * arrangeZoneGrowthStress.test.ts, pour que Vitest le lance en parallèle de ce fichier.
 *
 * Valeurs attendues : celles de COSINT-travail/links-impl/essais/q5a/bilan/valeurs-tests.md
 * (overlay final : calibrage v4, correction D1 à D3, refus C1 gardé, sans U1), revérifiées sur
 * le code du dépôt, garde « C2 cadre intérieur » comprise. Les seuils [fiches, couchés,
 * croisements] sont des bornes hautes (≤) mesurées par `measureArranged` (arrangeLinkGeometry.ts).
 *
 * Contrôles d'un agrandissement (`expectGrown`) : tailles exactes, aucune violation
 * (`arrangeViolations` avec `zoneSizes`), plafonds (×2 par dimension, ×2,25 en aire,
 * accroissements multiples de 22, parente − 22), chaque membre déplacé dans le cadre intérieur
 * de la zone agrandie (taille au pas, comme `onGrid` d'arrangeZones.test.ts et `q()` du moteur),
 * 2e passe sur `applyResult` sans déplacement ni taille, entrées inversées identiques.
 * Contrôles d'un refus (`expectNotGrown`) : raison (`arrangeBoardTrace`), pas de `zoneSizes`,
 * résultat égal au témoin « tout sélectionné » (même rangement, sans agrandissement), 2e clic
 * sans effet et pour la même raison, entrées inversées identiques.
 *
 * Aides communes (revue du 04/12, T-07) : `arrangeInput`, `reversedBoard`, `canonResult`,
 * `allVisibleNonZones`, `onGrid`, `frameOf`, `capViolations`, `outsideGrownFrame`, `bestUnder`
 * (arrangeFakeEngine.ts) ; tableaux de la garde et moteurs perturbés (arrangeZoneGrowthBoards.ts).
 */
import { describe, expect, it, vi } from 'vitest'
import { arrangeBoard, arrangeBoardTrace, defaultEngine, stableRank, type ZoneGrowthTrace } from '@/lib/arrange'
import type { ArrangeEngine, ArrangeInput, ArrangeItem, ArrangeMode, ArrangeResult, ZoneSize } from '@/lib/arrange/types'
import { layoutPartition, naturalExtent, type PartitionReport } from '@/lib/arrange/modes'
import { resolveScope } from '@/lib/arrange/scope'
import { ZONE_GROWTH } from '@/lib/arrange/zoneGrow'
import { layoutByZones, zoneInnerFrame, type Point, type ZonePartitionContext, type ZonedLayoutRect } from '@/lib/autoLayout'
import {
  allVisibleNonZones,
  applyResult,
  arrangeInput as input,
  arrangeViolations,
  bestUnder,
  boardItems,
  canonResult as canon,
  capViolations,
  frameOf,
  innermostZoneId,
  narrowZoneBoard,
  onGrid,
  outsideGrownFrame,
  reversedBoard as reversed,
  separated,
  subzoneCornerBoard,
  wideStarZoneBoard,
  type TestBoard
} from './arrangeFakeEngine'
import { measureArranged } from './arrangeLinkGeometry'
import { LINK_BOARDS, linkBoardEO, type LinkBoardKey } from './arrangeLinkBoards'
import {
  T_GUARD,
  ZONE_GROWTH_CASES,
  ZONE_GROWTH_LOAD_CASES,
  boardByKey,
  group,
  guardBoard,
  perturbedEngine,
  shiftFirstBlockEngine,
  shiftZonePlacementEngine,
  type GuardVariant,
  type Perturbation,
  type ZoneGrowthBoardKey,
  type ZoneGrowthCaseKey
} from './arrangeZoneGrowthBoards'

// N-Q5-13 : compteur des grilles de repli (zoneFit.ts) appelées par layoutPartition. Le module est
// remplacé par lui-même, enveloppé : le comportement ne change pas.
const gridCalls = vi.hoisted(() => ({ count: 0 }))
vi.mock('@/lib/arrange/zoneFit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/arrange/zoneFit')>()
  return {
    ...actual,
    neighbourGrid: (...args: Parameters<typeof actual.neighbourGrid>) => {
      gridCalls.count++
      return actual.neighbourGrid(...args)
    },
    treeGrid: (...args: Parameters<typeof actual.treeGrid>) => {
      gridCalls.count++
      return actual.treeGrid(...args)
    }
  }
})

type Edge = TestBoard['edges'][number]
interface Board {
  items: ArrangeItem[]
  edges: Edge[]
}
type ZoneMode = Extract<ArrangeMode, 'smart' | 'links'>
type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>
type Refusal = ZoneGrowthTrace['refused']
/** [fiches traversées, liens couchés, croisements] (bornes hautes). */
type Caps = readonly [number, number, number]

const MODES: ZoneMode[] = ['smart', 'links']
const GRID = 22

function arranged(result: ArrangeResult, label: string): Arranged {
  if (result.kind !== 'arranged') throw new Error(`${label} : rangement attendu, reçu ${result.kind}`)
  return result
}

/** Un clic, avec le déroulé de Q5 (a). */
function trace(
  label: string,
  mode: ZoneMode,
  b: Board,
  extra: Partial<ArrangeInput> = {},
  engine: ArrangeEngine = defaultEngine
): { r: Arranged; growth: ZoneGrowthTrace } {
  const t = arrangeBoardTrace(input(mode, b, extra), engine)
  return { r: arranged(t.result, label), growth: t.growth }
}

/**
 * Témoin « tout sélectionné » : tous les éléments non-zone visibles sélectionnés. C'est le même
 * rangement que le 1er passage sur tout le tableau (mêmes éléments, mêmes obstacles), sans
 * agrandissement possible (une sélection ne fait jamais grandir une zone).
 */
function witness(label: string, mode: ZoneMode, b: Board, extra: Partial<ArrangeInput> = {}): Arranged {
  return arranged(arrangeBoard(input(mode, b, { ...extra, selectedIds: allVisibleNonZones(b.items) })), `${label} (témoin)`)
}

/**
 * Paires de chevauchement d'un rangement (« chevauchement a / b », « trop près (n) a / b ») qui
 * contiennent l'élément `id` retirées ; tous les autres messages restent (revue du 04/12, T-06).
 */
function withoutOverlapsOf(violations: string[], id: string): string[] {
  return violations.filter((v) => {
    const m = /^(?:chevauchement|trop près \(\d+\)) (\S+) \/ (\S+)$/.exec(v)
    return !m || (m[1] !== id && m[2] !== id)
  })
}

/** Mesure des liens après le rangement (les zones ne sont pas des fiches : leur taille ne compte pas). */
function linkCounts(b: Board, r: Arranged): { counts: [number, number, number]; score: number } {
  const m = measureArranged(b.items, b.edges, r.moves).metrics
  return { counts: [m.cardHits, m.overlaps, m.crossings], score: m.score }
}

function expectCaps(label: string, b: Board, r: Arranged, caps: Caps): void {
  const { counts } = linkCounts(b, r)
  expect(counts[0], `${label} : fiches traversées`).toBeLessThanOrEqual(caps[0])
  expect(counts[1], `${label} : liens couchés`).toBeLessThanOrEqual(caps[1])
  expect(counts[2], `${label} : croisements`).toBeLessThanOrEqual(caps[2])
}

/** T̂ relevé au dixième (valeurs-tests.md) : écart d'au plus 0,05. */
function expectCost(label: string, cost: number, expected: number): void {
  expect(Math.abs(cost - expected), `${label} : T̂ ${cost} au lieu de ${expected}`).toBeLessThanOrEqual(0.05 + 1e-9)
}

/** Tailles décimales : mêmes zones, mêmes tailles à 1e-6 près. */
function expectSizesClose(label: string, got: ZoneSize[] | undefined, expected: ZoneSize[]): void {
  expect(
    (got ?? []).map((s) => s.id),
    `${label} : zones agrandies`
  ).toEqual(expected.map((s) => s.id))
  expected.forEach((s, k) => {
    expect(got![k].width, `${label} : largeur de ${s.id}`).toBeCloseTo(s.width, 6)
    expect(got![k].height, `${label} : hauteur de ${s.id}`).toBeCloseTo(s.height, 6)
  })
}

interface Common {
  /** Seuils [fiches, couchés, croisements] en ≤. */
  caps?: Caps
  /** T̂ (ms estimées). */
  cost?: number
  moves?: number
  kept?: number
  passes?: 1 | 2 | 3
  needy?: string[]
  extra?: Partial<ArrangeInput>
}
interface Grown extends Common {
  grown: ZoneSize[]
  /** Tailles décimales : comparaison à 1e-6 près. */
  decimal?: boolean
  /** false : pas de mesure des liens (taille infinie : c'est l'outil de mesure qui plante). */
  measure?: boolean
  /**
   * Élément dont les paires de chevauchement sont ignorées (taille non finie de P1 : artefact de
   * mesure, pas du moteur) ; tous les autres contrôles d'`arrangeViolations` restent.
   */
  overlapExempt?: string
  /** Raison donnée par le 2e clic (B1b : 'plan'). */
  secondRefused?: Refusal
}
interface NotGrown extends Common {
  refused: Refusal
  planned?: ZoneSize[]
}

/** Agrandissement accepté, avec tous ses contrôles. */
function expectGrown(label: string, b: Board, mode: ZoneMode, spec: Grown): Arranged {
  const { r, growth } = trace(label, mode, b, spec.extra)
  expect(growth.refused, `${label} : refus`).toBeNull()
  if (spec.decimal) expectSizesClose(label, r.zoneSizes, spec.grown)
  else expect(r.zoneSizes, `${label} : zoneSizes`).toEqual(spec.grown)
  expect(growth.planned, `${label} : plan`).toEqual(r.zoneSizes)
  expect(growth.passes, `${label} : passages`).toBe(spec.passes ?? 2)
  expect(r.kept, `${label} : éléments retenus`).toBe(spec.kept ?? 0)
  if (spec.moves !== undefined) expect(r.moves, `${label} : déplacements`).toHaveLength(spec.moves)
  if (spec.cost !== undefined) expectCost(label, growth.cost, spec.cost)
  if (spec.needy) expect(growth.needy, `${label} : zones à agrandir`).toEqual(spec.needy)
  expect(capViolations(b.items, r.zoneSizes), `${label} : plafonds`).toEqual([])
  const violations = arrangeViolations(b.items, r.moves, r.scopeIds, { zoneSizes: r.zoneSizes })
  expect(spec.overlapExempt ? withoutOverlapsOf(violations, spec.overlapExempt) : violations, `${label} : violations`).toEqual([])
  expect(outsideGrownFrame(b.items, r, zoneInnerFrame), `${label} : cadre intérieur agrandi`).toEqual([])
  if (spec.caps && spec.measure !== false) expectCaps(label, b, r, spec.caps)
  // 2e passe sur les positions ET les tailles : rien ne bouge, rien ne grandit.
  const second = trace(`${label} (2e clic)`, mode, { items: applyResult(b.items, r), edges: b.edges }, spec.extra)
  expect(second.r.moves, `${label} : 2e clic, déplacements`).toEqual([])
  expect(second.r.zoneSizes, `${label} : 2e clic, tailles`).toBeUndefined()
  if (spec.secondRefused !== undefined) expect(second.growth.refused, `${label} : 2e clic, raison`).toBe(spec.secondRefused)
  const inv = trace(`${label} (inversé)`, mode, reversed(b), spec.extra)
  expect(canon(inv.r), `${label} : entrées inversées`).toEqual(canon(r))
  return r
}

/** Pas d'agrandissement : on rend le 1er passage, c'est-à-dire le rangement d'aujourd'hui. */
function expectNotGrown(label: string, b: Board, mode: ZoneMode, spec: NotGrown): Arranged {
  const { r, growth } = trace(label, mode, b, spec.extra)
  expect(growth.refused, `${label} : raison`).toBe(spec.refused)
  expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
  const late = spec.refused === 'C1' || spec.refused === 'C2' || spec.refused === 'C3' || spec.refused === 'C4'
  expect(growth.passes, `${label} : passages`).toBe(spec.passes ?? (late ? 2 : 1))
  if (spec.planned) expect(growth.planned, `${label} : plan`).toEqual(spec.planned)
  else if (!late) expect(growth.planned, `${label} : plan`).toEqual([])
  if (spec.needy) expect(growth.needy, `${label} : zones à agrandir`).toEqual(spec.needy)
  if (spec.cost !== undefined) expectCost(label, growth.cost, spec.cost)
  if (spec.moves !== undefined) expect(r.moves, `${label} : déplacements`).toHaveLength(spec.moves)
  if (spec.kept !== undefined) expect(r.kept, `${label} : éléments retenus`).toBe(spec.kept)
  expect(canon(r), `${label} : témoin « tout sélectionné »`).toEqual(canon(witness(label, mode, b, spec.extra)))
  if (spec.caps) expectCaps(label, b, r, spec.caps)
  // 2e clic : 0 déplacement, 0 taille, pour la même raison (cas A du §6).
  const second = trace(`${label} (2e clic)`, mode, { items: applyResult(b.items, r), edges: b.edges }, spec.extra)
  expect(second.r.moves, `${label} : 2e clic, déplacements`).toEqual([])
  expect(second.r.zoneSizes, `${label} : 2e clic, tailles`).toBeUndefined()
  expect(second.growth.refused, `${label} : 2e clic, raison`).toBe(spec.refused)
  const inv = trace(`${label} (inversé)`, mode, reversed(b), spec.extra)
  expect(canon(inv.r), `${label} : entrées inversées`).toEqual(canon(r))
  return r
}

function expectCase(label: string, b: Board, mode: ZoneMode, spec: Grown | NotGrown): Arranged {
  return 'grown' in spec ? expectGrown(label, b, mode, spec) : expectNotGrown(label, b, mode, spec)
}

const zE = (width: number, height: number): ZoneSize[] => [{ id: 'zE', width, height }]
/** Mesures de la capture (zo) agrandie : [fiches, couchés, croisements]. */
const CAPS_ZO: Caps = [32, 20, 29]
/** Rangement d'aujourd'hui de la capture (grille « voisinage ») : Intelligent, Par liens. */
const CAPS_GRID_SMART: Caps = [83, 46, 96]
const CAPS_GRID_LINKS: Caps = [123, 63, 183]

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-1 capture (zo) : la zone grandit, les arbres reviennent', () => {
  it.each([
    ['smart', zE(5720, 5600), 63, CAPS_GRID_SMART],
    ['links', zE(5720, 5974), 59, CAPS_GRID_LINKS]
  ] as const)('%s', (mode, sizes, moves, before) => {
    const b = LINK_BOARDS.zo()
    const r = expectGrown(`zo ${mode}`, b, mode, { grown: [...sizes], moves, caps: CAPS_ZO, cost: 107.7, needy: ['zE'] })
    expect(linkCounts(b, r).score, 'score').toBeLessThanOrEqual(165)
    // Le témoin est le rangement d'aujourd'hui : mêmes éléments rangés, aucune taille, liens bien pires.
    const w = witness('zo', mode, b)
    expect(w.moves).toHaveLength(moves)
    expect(w.zoneSizes).toBeUndefined()
    expectCaps(`zo ${mode} (témoin)`, b, w, before)
    expect(linkCounts(b, r).score).toBeLessThan(linkCounts(b, w).score)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// N-Q5-2 : 2e passe 0 (déplacements ET tailles), aucune violation, entrées inversées identiques.
const N_Q5_2: Array<[LinkBoardKey | ZoneGrowthBoardKey, Grown | NotGrown, Grown | NotGrown]> = [
  ['zo', { grown: zE(5720, 5600), caps: CAPS_ZO, cost: 107.7, moves: 63 }, { grown: zE(5720, 5974), caps: CAPS_ZO, cost: 107.7, moves: 59 }],
  ['zo1', { grown: zE(5720, 6400), caps: CAPS_ZO, cost: 107.7 }, { grown: zE(5720, 6400), caps: CAPS_ZO, cost: 107.7 }],
  ['zo2', { grown: zE(5728, 5600), caps: CAPS_ZO, cost: 107.7 }, { grown: zE(5728, 5974), caps: CAPS_ZO, cost: 107.7 }],
  ['zo3', { refused: null, needy: [], cost: 0, caps: CAPS_ZO }, { grown: zE(6400, 5974), caps: CAPS_ZO, cost: 107.7 }],
  ['zo4', { grown: zE(5302, 6040), caps: [31, 25, 26], cost: 107.7 }, { grown: zE(5302, 5600), caps: [34, 25, 26], cost: 107.7 }],
  ['z7', { grown: zE(4140, 5000), caps: [29, 11, 23], cost: 107.7 }, { refused: 'plan', needy: ['zE'], cost: 107.7, caps: [92, 42, 97] }],
  ['zq', { grown: zE(4150, 5040), caps: [29, 11, 23], cost: 107.7 }, { grown: zE(4150, 4754), caps: [30, 11, 23], cost: 107.7 }],
  ['zr', { grown: zE(4140, 7000), caps: [29, 11, 23], cost: 107.7 }, { grown: zE(4140, 7000), caps: [30, 11, 23], cost: 107.7 }],
  ['zan', { grown: zE(5266, 3600), caps: [12, 16, 12], cost: 122.1, moves: 84 }, { grown: zE(5266, 3600), caps: [12, 16, 12], cost: 122.1, moves: 84 }],
  ['zh', { grown: zE(3786, 3546), caps: [21, 5, 8], cost: 79.2, moves: 40 }, { grown: zE(3786, 3546), caps: [21, 5, 8], cost: 79.2, moves: 40 }],
  ['z2', { refused: null, needy: [], cost: 0, caps: [29, 11, 23] }, { grown: zE(6000, 4880), caps: [29, 11, 23], cost: 107.7 }]
]

describe('N-Q5-2 point fixe et déterminisme', () => {
  it.each(N_Q5_2)('%s', (key, smart, links) => {
    const b = boardByKey(key)
    expectCase(`${key} smart`, b, 'smart', smart)
    expectCase(`${key} links`, b, 'links', links)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-3 pas d’agrandissement : résultat du témoin « tout sélectionné »', () => {
  it.each([
    ['zf', 'smart', { refused: 'plan', needy: ['zE'], cost: 118.2, moves: 46, caps: [82, 44, 13] }],
    ['zf', 'links', { refused: 'plan', needy: ['zE'], cost: 118.2, moves: 46, caps: [82, 44, 13] }],
    ['z7', 'links', { refused: 'plan', needy: ['zE'], cost: 107.7, moves: 59, caps: [92, 42, 97] }],
    ['z8', 'links', { refused: 'plan', needy: ['zE'], caps: [92, 42, 97] }],
    ['zp', 'links', { refused: 'plan', needy: ['zE'], caps: [75, 29, 56] }],
    ['z', 'smart', { refused: null, needy: [], caps: [29, 11, 23] }],
    ['za', 'smart', { refused: null, needy: [], caps: [9, 21, 8] }],
    ['zg', 'smart', { refused: null, needy: [], caps: [10, 11, 16] }],
    ['zo3', 'smart', { refused: null, needy: [], caps: CAPS_ZO }],
    ['z6', 'smart', { refused: null, needy: [], caps: [50, 50, 64] }],
    ['z6', 'links', { refused: null, needy: [], caps: [54, 50, 64] }]
  ] as Array<[LinkBoardKey | ZoneGrowthBoardKey, ZoneMode, NotGrown]>)('%s %s', (key, mode, spec) => {
    expectNotGrown(`${key} ${mode}`, boardByKey(key), mode, spec)
  })

  it('tableaux de zone des tests (narrowZoneBoard, wideStarZoneBoard, subzoneCornerBoard)', () => {
    expectNotGrown('narrowZoneBoard smart', narrowZoneBoard(), 'smart', { refused: null, needy: [], moves: 9, caps: [0, 0, 0] })
    // Par liens, sans lien : rien à ranger.
    expect(arrangeBoardTrace(input('links', narrowZoneBoard())).result).toEqual({ kind: 'nothing', reason: 'noLinked' })
    for (const mode of MODES) {
      expectNotGrown(`wideStarZoneBoard ${mode}`, wideStarZoneBoard(), mode, { refused: null, needy: [], moves: 8, caps: [0, 0, 0] })
    }
    expectNotGrown('subzoneCornerBoard smart', subzoneCornerBoard(), 'smart', { refused: null, needy: [], moves: 0, kept: 2 })
    expect(arrangeBoardTrace(input('links', subzoneCornerBoard())).result).toEqual({ kind: 'nothing', reason: 'noLinked' })
  })

  // Déplacements en Par liens, graines 1 à 10 (Intelligent : les 120 éléments).
  const LINKS_MOVES = [70, 76, 75, 72, 77, 66, 71, 75, 74, 79]
  it.each(LINKS_MOVES.map((moves, k) => [k + 1, moves] as const))('boardItems(120, %i, 0.25, 0.3, 2)', (seed, linksMoves) => {
    const b = boardItems(120, seed, 0.25, 0.3, 2)
    expectNotGrown(`boardItems ${seed} smart`, b, 'smart', { refused: null, needy: [], moves: 120 })
    expectNotGrown(`boardItems ${seed} links`, b, 'links', { refused: null, needy: [], moves: linksMoves })
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-4 collisions', () => {
  // Voisines (zoV100, zoV200, zoVB), fiche masquée à droite (zoX), parente trop juste (zoPS) :
  // zone éligible, mais aucun plan ne tient. zoVB attend donc un refus « plan » (et non « rien »).
  it.each(['zoV100', 'zoV200', 'zoVB', 'zoX', 'zoPS'] as const)('%s : refus « plan », résultat du témoin', (key) => {
    const b = boardByKey(key)
    expectNotGrown(`${key} smart`, b, 'smart', { refused: 'plan', needy: ['zE'], cost: 107.7, moves: 63, caps: CAPS_GRID_SMART })
    expectNotGrown(`${key} links`, b, 'links', { refused: 'plan', needy: ['zE'], cost: 107.7, moves: 59, caps: CAPS_GRID_LINKS })
  })

  it('zoC (6 fiches sans lien à droite) : refus « plan »', () => {
    const b = boardByKey('zoC')
    expectNotGrown('zoC smart', b, 'smart', { refused: 'plan', needy: ['zE'], cost: 107.9, moves: 69, caps: CAPS_GRID_SMART })
    expectNotGrown('zoC links', b, 'links', { refused: 'plan', needy: ['zE'], cost: 107.8, moves: 59, caps: CAPS_GRID_LINKS })
  })

  it.each(['zoHZ', 'zoR'] as const)('%s (zone masquée / zone à cheval) : rien à agrandir', (key) => {
    const b = boardByKey(key)
    expectNotGrown(`${key} smart`, b, 'smart', { refused: null, needy: [], cost: 0, caps: CAPS_GRID_SMART })
    expectNotGrown(`${key} links`, b, 'links', { refused: null, needy: [], cost: 0, caps: CAPS_GRID_LINKS })
  })

  it('zoP (dans une parente) : agrandie, à 22 px au moins du bord de la parente', () => {
    const b = boardByKey('zoP')
    expectGrown('zoP smart', b, 'smart', { grown: zE(5720, 5600), moves: 63, caps: CAPS_ZO, cost: 107.7 })
    expectGrown('zoP links', b, 'links', { grown: zE(5720, 5974), moves: 59, caps: CAPS_ZO, cost: 107.7 })
  })

  it('zoS (sous-zone au coin haut-droit) : agrandie, sous-zone intacte et évitée à 60 px', () => {
    const b = boardByKey('zoS')
    for (const [mode, sizes, moves] of [
      ['smart', zE(5720, 5600), 64],
      ['links', zE(5720, 5974), 59]
    ] as const) {
      const r = expectGrown(`zoS ${mode}`, b, mode, { grown: [...sizes], moves, caps: CAPS_ZO, cost: 107.7 })
      const zS = frameOf(b.items.find((i) => i.id === 'zS')!)
      const after = applyResult(b.items, r)
      const zones1 = after.filter((i) => i.kind === 'group')
      const moved = new Set(r.moves.map((m) => m.id))
      for (const item of after) {
        if (!moved.has(item.id) || innermostZoneId(item, zones1) !== 'zE') continue
        const box = { x: item.x, y: item.y, width: onGrid(item.width), height: onGrid(item.height) }
        expect(separated(box, zS, 60), `zoS ${mode} : ${item.id} à moins de 60 px de la sous-zone`).toBe(true)
      }
      expect(innermostZoneId(after.find((i) => i.id === 'S0')!, zones1), `zoS ${mode} : S0 reste dans zS`).toBe('zS')
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-5 plafonds : eo dans une zone de 1 500 × 1 500', () => {
  it('refus « plan », T̂ 171,0, rien ne bouge (tout est retenu)', () => {
    const b = ZONE_GROWTH_CASES['eo-1500']()
    expectNotGrown('eo-1500 smart', b, 'smart', { refused: 'plan', needy: ['zE'], cost: 171.0, moves: 0, kept: 63, caps: [836, 29, 307] })
    expectNotGrown('eo-1500 links', b, 'links', { refused: 'plan', needy: ['zE'], cost: 171.0, moves: 0, kept: 59 })
  })
  // Les plafonds de chaque agrandissement du stress sont contrôlés dans N-Q5-15.
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-6 charge', () => {
  it('coefficients du calibrage v4 (§1.5), plafond 180', () => {
    expect(ZONE_GROWTH.cost).toEqual({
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

  it('zo2z (deux zones eo trop petites) : refus « cost », résultat du témoin', () => {
    const b = boardByKey('zo2z')
    expectNotGrown('zo2z smart', b, 'smart', { refused: 'cost', needy: ['zE', 'zE2'], cost: 291.4, moves: 126 })
    expectNotGrown('zo2z links', b, 'links', { refused: 'cost', needy: ['zE', 'zE2'], cost: 291.4, moves: 118 })
  })

  it('zoM (zo + une zone retenue) : agrandie en 3 passages, T̂ 174,8', () => {
    const b = boardByKey('zoM')
    expectGrown('zoM smart', b, 'smart', { grown: zE(5720, 5600), passes: 3, kept: 3, cost: 174.8, caps: CAPS_ZO })
    expectGrown('zoM links', b, 'links', { grown: zE(5720, 5974), passes: 3, kept: 3, cost: 174.8, caps: CAPS_ZO })
  })

  // T̂ des cas de référence du §1.5 (Intelligent, Par liens) : n éléments non-zone, décision.
  type LoadRow = [string, () => Board, number, number, number, ZoneSize[] | 'cost', ZoneSize[] | 'cost', (1 | 2 | 3)?]
  const LOAD: LoadRow[] = [
    ['zo', LINK_BOARDS.zo, 63, 107.7, 107.7, zE(5720, 5600), zE(5720, 5974)],
    ['zo + 2 000 (a)', ZONE_GROWTH_LOAD_CASES['a:zo+2000'], 2063, 147.7, 149.2, zE(5720, 5600), zE(5720, 5974)],
    ['zan', LINK_BOARDS.zan, 84, 122.1, 122.1, zE(5266, 3600), zE(5266, 3600)],
    ['zan + 2 000', ZONE_GROWTH_LOAD_CASES['zan+2000'], 2084, 162.2, 163.6, zE(5266, 3600), zE(5266, 3600)],
    ['90 reliés + 2 000 (b)', ZONE_GROWTH_LOAD_CASES['b:90+2000'], 2090, 170.7, 172.1, zE(4606, 3600), zE(4606, 3600)],
    ['zoM', () => boardByKey('zoM'), 66, 174.8, 174.8, zE(5720, 5600), zE(5720, 5974), 3],
    ['100 reliés + 2 000', ZONE_GROWTH_LOAD_CASES['100+2000'], 2100, 184.9, 186.3, 'cost', 'cost'],
    ['zo2z', () => boardByKey('zo2z'), 126, 291.4, 291.4, 'cost', 'cost'],
    ['zoM + 2 000 (c)', ZONE_GROWTH_LOAD_CASES['c:zoM+2000'], 2066, 295.1, 301.4, 'cost', 'cost'],
    ['zB2 + 2 000 (d)', ZONE_GROWTH_LOAD_CASES['d:zB2+2000'], 2126, 331.6, 333.7, 'cost', 'cost'],
    ['zo2z + 2 000 (e)', ZONE_GROWTH_LOAD_CASES['e:zo2z+2000'], 2126, 331.6, 333.7, 'cost', 'cost']
  ]
  it.each(LOAD)('T̂ et décision : %s', (name, make, n, costSmart, costLinks, smart, links, passes) => {
    const b = make()
    expect(b.items.filter((i) => i.kind !== 'group'), `${name} : éléments non-zone`).toHaveLength(n)
    for (const [mode, cost, decision] of [
      ['smart', costSmart, smart],
      ['links', costLinks, links]
    ] as const) {
      const label = `${name} ${mode}`
      const { r, growth } = trace(label, mode, b)
      expectCost(label, growth.cost, cost)
      if (decision === 'cost') {
        expect(growth.refused, `${label} : raison`).toBe('cost')
        expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
      } else {
        expect(growth.refused, `${label} : raison`).toBeNull()
        expect(r.zoneSizes, `${label} : zoneSizes`).toEqual(decision)
        expect(growth.passes, `${label} : passages`).toBe(passes ?? 2)
      }
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-7 modes, portée, masque (zo)', () => {
  it.each(['type', 'added', 'event', 'grid'] as const)('%s : jamais d’agrandissement, rangement d’aujourd’hui', (mode) => {
    const zo = LINK_BOARDS.zo()
    // T-0019 : en mode `event`, date de l'événement = date d'ajout (même rangement que `added`).
    const b = mode === 'event' ? { ...zo, items: zo.items.map((i) => (i.kind === 'group' ? i : { ...i, eventStart: i.createdAt })) } : zo
    const t = arrangeBoardTrace(input(mode, b))
    const r = arranged(t.result, `zo ${mode}`)
    expect(t.growth).toEqual({ needy: [], cost: 0, planned: [], passes: 1, refused: null })
    expect(r.zoneSizes).toBeUndefined()
    expect(r.moves).toHaveLength(63)
    const w = arranged(arrangeBoard(input(mode, b, { selectedIds: allVisibleNonZones(b.items) })), `zo ${mode} (témoin)`)
    expect(canon(r)).toEqual(canon(w))
  })

  it('membres sélectionnés : « Ranger la sélection » ne fait jamais grandir la zone', () => {
    const b = LINK_BOARDS.zo()
    const members = new Set(b.items.filter((i) => i.kind !== 'group').map((i) => i.id))
    for (const [mode, moves, caps] of [
      ['smart', 63, CAPS_GRID_SMART],
      ['links', 59, CAPS_GRID_LINKS]
    ] as const) {
      const { r, growth } = trace(`zo ${mode} sélection`, mode, b, { selectedIds: members })
      expect(r.selection).toBe(true)
      expect(growth).toEqual({ needy: [], cost: 0, planned: [], passes: 1, refused: null })
      expect(r.zoneSizes).toBeUndefined()
      expect(r.moves).toHaveLength(moves)
      expectCaps(`zo ${mode} sélection`, b, r, caps)
    }
  })

  it('zoHZ (zone masquée par un filtre) : rien', () => {
    for (const mode of MODES) {
      const { r, growth } = trace(`zoHZ ${mode}`, mode, boardByKey('zoHZ'))
      expect(growth.needy).toEqual([])
      expect(r.zoneSizes).toBeUndefined()
    }
  })

  it('Intelligent, « Éléments reliés seulement » : agrandie à la taille de Par liens (5 720 × 5 974)', () => {
    expectGrown('zo smart linked', LINK_BOARDS.zo(), 'smart', {
      grown: zE(5720, 5974),
      moves: 59,
      caps: CAPS_ZO,
      cost: 107.7,
      extra: { unlinkedChoice: 'linked' }
    })
  })
})

// ————————————————————————————————————————————————————————————————————————————————
/**
 * Tailles prévues sans perturbation pour zo, zq et zan (le plan, donc la sonde, n'est jamais
 * perturbé) : N-Q5-8 (a) et la garde « C2 cadre intérieur » avec moteur perturbé.
 */
const PLANNED: Record<'zo' | 'zq' | 'zan', Record<ZoneMode, ZoneSize[]>> = {
  zo: { smart: zE(5720, 5600), links: zE(5720, 5974) },
  zq: { smart: zE(4150, 5040), links: zE(4150, 4754) },
  zan: { smart: zE(5266, 3600), links: zE(5266, 3600) }
}

describe('N-Q5-8 (a) filet : le 2e passage décale le 1er bloc de 220 px → refus C1, image d’aujourd’hui', () => {
  // Élargir un bloc ne déplace aucun membre (aucun refus) ; c'est le DÉCALAGE de 220 px qui sort
  // les arbres du cadre (zh l'absorbe, 22 px ne suffisent jamais : ni l'un ni l'autre ne servent ici).
  it.each(['zo', 'zq', 'zan'] as const)('%s', (key) => {
    const b = boardByKey(key)
    for (const mode of MODES) {
      const label = `${key} ${mode} décalé`
      const shifted = shiftFirstBlockEngine(defaultEngine, 220)
      shifted.reset()
      const { r, growth } = trace(label, mode, b, {}, shifted.engine)
      expect(shifted.calls, `${label} : appels de layoutByZones`).toBe(2)
      expect(growth.refused, `${label} : raison`).toBe('C1')
      expect(growth.passes, `${label} : passages`).toBe(2)
      expect(growth.planned, `${label} : plan`).toEqual(PLANNED[key][mode])
      expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
      expect(canon(r), `${label} : témoin`).toEqual(canon(witness(label, mode, b)))
      // 2e clic avec la même enveloppe : rien ne bouge, même refus.
      shifted.reset()
      const second = trace(`${label} (2e clic)`, mode, { items: applyResult(b.items, r), edges: b.edges }, {}, shifted.engine)
      expect(second.r.moves, `${label} : 2e clic`).toEqual([])
      expect(second.r.zoneSizes, `${label} : 2e clic, tailles`).toBeUndefined()
      expect(second.growth.refused, `${label} : 2e clic, raison`).toBe('C1')
    }
  })
})

describe('N-Q5-8 (b) cas B1 et B2 des juges', () => {
  it('zB1 : agrandie en Intelligent, refus « cost » en Par liens', () => {
    const b = boardByKey('zB1')
    expectGrown('zB1 smart', b, 'smart', { grown: zE(4140, 5000), moves: 126, caps: [61, 31, 52], cost: 139.4, needy: ['zE'] })
    expectNotGrown('zB1 links', b, 'links', { refused: 'cost', needy: ['zE', 'X'], cost: 291.4 })
  })

  it('zB2 : refus « cost » dans les deux modes', () => {
    const b = boardByKey('zB2')
    for (const mode of MODES) expectNotGrown(`zB2 ${mode}`, b, mode, { refused: 'cost', needy: ['Z', 'Y'], cost: 291.4 })
  })

  // Cas B sous cost.max (attaque2/invariants/cas2.ts), unlinkedChoice 'all'.
  const B_CASES: Array<[ZoneGrowthCaseKey, Grown | NotGrown]> = [
    [
      'B1a-gx100-gy80',
      {
        grown: [
          { id: 'W', width: 1800, height: 586 },
          { id: 'Z', width: 1722, height: 2480 }
        ],
        needy: ['W', 'Z'],
        moves: 33,
        caps: [10, 2, 1],
        cost: 96.6
      }
    ],
    [
      'B1b-gx100-gy80',
      {
        grown: [{ id: 'Z', width: 3152, height: 1600 }],
        needy: ['Z', 'W'],
        passes: 3,
        kept: 30,
        moves: 22,
        caps: [108, 100, 62],
        cost: 147.5,
        secondRefused: 'plan'
      }
    ],
    [
      'B2-coin-g601',
      { refused: 'C3', needy: ['S', 'P'], passes: 3, planned: [{ id: 'P', width: 2592, height: 3000 }], kept: 11, moves: 20, caps: [24, 3, 8], cost: 90.1 }
    ],
    [
      'B2-coin-haut-g601',
      { refused: 'C3', needy: ['S', 'P'], passes: 2, planned: [{ id: 'P', width: 2592, height: 3000 }], kept: 0, moves: 31, caps: [14, 2, 4], cost: 64.0 }
    ]
  ]
  it.each(B_CASES)('%s', (key, spec) => {
    const b = ZONE_GROWTH_CASES[key]()
    for (const mode of MODES) expectCase(`${key} ${mode}`, b, mode, spec)
  })
})

/**
 * Un filet du 2e passage (§6.3) avec un moteur perturbé (`perturbedEngine`, perturbation `at(n)`
 * au n-ième appel de layoutByZones) : la raison exacte, autant d'appels que de passages, le plan
 * d'origine (la sonde n'est jamais perturbée), aucune taille, le résultat du témoin « tout
 * sélectionné » (le 1er passage, jamais perturbé), puis un 2e clic avec la même perturbation :
 * rien ne bouge, aucune taille, même refus.
 */
function expectNetRefusal(
  label: string,
  b: Board,
  mode: ZoneMode,
  at: (call: number) => Perturbation | null,
  spec: { refused: Refusal; passes: 2 | 3; planned: ZoneSize[] }
): void {
  const s = perturbedEngine(defaultEngine, at)
  s.reset()
  const { r, growth } = trace(label, mode, b, {}, s.engine)
  expect(growth.refused, `${label} : raison`).toBe(spec.refused)
  expect(growth.passes, `${label} : passages`).toBe(spec.passes)
  // Un passage = un appel de layoutByZones (les sondes du plan appellent layoutPartition).
  expect(s.calls, `${label} : appels de layoutByZones`).toBe(spec.passes)
  expect(growth.planned, `${label} : plan`).toEqual(spec.planned)
  expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
  expect(canon(r), `${label} : témoin`).toEqual(canon(witness(label, mode, b)))
  s.reset()
  const second = trace(`${label} (2e clic)`, mode, { items: applyResult(b.items, r), edges: b.edges }, {}, s.engine)
  expect(second.r.moves, `${label} : 2e clic`).toEqual([])
  expect(second.r.zoneSizes, `${label} : 2e clic, tailles`).toBeUndefined()
  expect(second.growth.refused, `${label} : 2e clic, raison`).toBe(spec.refused)
}

/** Perturbation au seul n-ième appel de layoutByZones. */
const atCall =
  (n: number, p: Perturbation) =>
  (call: number): Perturbation | null =>
    call === n ? p : null

describe('N-Q5-8 (c) filets du 2e passage : moteur perturbé → raison exacte, image d’aujourd’hui, 2e clic sans effet', () => {
  // Revue du 04/12/2026 (T-02) : sans ces tests, retirer l'un de ces filets passait toute la suite.
  // Chaque cas échoue sur le mutant qui retire son filet (mutants hors dépôt :
  // COSINT-travail/links-impl/essais/q5a/corr-revue/tests/mut) : C4 → C3 ; C1 (suite) → C4 ou C3 ;
  // C1 (garde) et C2 (appartenance) → agrandissement accepté (liens dégradés, ou x_P1 qui change
  // de zone). C1 (sortie du moteur) → agrandissement accepté (contre-vérification du 05/12, CT2-1 :
  // ce filet n'avait aucun test).
  const zoSizes: Record<ZoneMode, ZoneSize[]> = { smart: zE(5720, 5600), links: zE(5720, 5974) }
  // zB1 : agrandie en Intelligent seulement (refus « cost » en Par liens, N-Q5-8 b).
  const zB1Sizes: Partial<Record<ZoneMode, ZoneSize[]>> = { smart: zE(4140, 5000) }
  type NetCase = [
    string,
    LinkBoardKey | ZoneGrowthBoardKey,
    Partial<Record<ZoneMode, ZoneSize[]>>,
    (b: Board) => (call: number) => Perturbation | null,
    Refusal,
    2 | 3
  ]
  const NETS: NetCase[] = [
    // Point fixe des retenus (index.ts) : le 3e passage diffère du 2e.
    ['C4 : zoM, 3e passage, 1er bloc décalé de 220 px', 'zoM', zoSizes, () => atCall(3, { shiftFirstBlock: 220 }), 'C4', 3],
    // C1 (suite) : pas plus de retenus qu'au 1er passage.
    ['C1 (suite) : zo, 2e passage, un retenu de plus', 'zo', zoSizes, () => atCall(2, { keptPlus: 1 }), 'C1', 2],
    // C1 (suite) : une zone qui tenait en arbres (X, copie de eo) ne retombe pas en grille.
    ['C1 (suite) : zB1, 2e passage, zone X serrée à 300 px', 'zB1', zB1Sizes, () => atCall(2, { squeeze: { key: 'X', size: 300 } }), 'C1', 2],
    // C1 (garde sur positions réelles) : mêmes cadres, aucun chevauchement, mais des liens plus longs.
    ['C1 (garde sur positions réelles) : zo, 2e passage, places échangées entre fiches de même taille', 'zo', zoSizes, () => atCall(2, { swapSameSize: true }), 'C1', 2],
    ['C1 (garde sur positions réelles) : zB1, 2e passage, places échangées entre fiches de même taille', 'zB1', zB1Sizes, () => atCall(2, { swapSameSize: true }), 'C1', 2],
    // C2 (appartenance) : un élément de la zone X posé dans zE.
    [
      'C2 (appartenance) : zB1, 2e passage, x_P1 posé dans zE',
      'zB1',
      zB1Sizes,
      (b) => {
        const zone = b.items.find((i) => i.id === 'zE')!
        return atCall(2, { teleport: { id: 'x_P1', x: zone.x + 1100, y: zone.y + 1100 } })
      },
      'C2',
      2
    ],
    // C1 (sortie du moteur) : un membre de la zone agrandie que le moteur ne pose pas où sa partition l'a mis.
    [
      'C1 (sortie du moteur) : zo, 2e passage, P1u00 posé ailleurs dans zE',
      'zo',
      zoSizes,
      (b) => {
        const zone = b.items.find((i) => i.id === 'zE')!
        return atCall(2, { teleport: { id: 'P1u00', x: zone.x + 1100, y: zone.y + 1100 } })
      },
      'C1',
      2
    ]
  ]
  it.each(NETS)('%s', (name, key, sizes, at, refused, passes) => {
    const b = boardByKey(key)
    for (const mode of MODES) {
      const planned = sizes[mode]
      if (!planned) continue
      expectNetRefusal(`${key} ${mode} (${name})`, b, mode, at(b), { refused, passes, planned })
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// N-Q5-9, bornes de durée (revue du 04/12/2026, T-01). Une borne absolue de 200 ms échoue sous
// charge sans que le moteur ait changé : « zo + 2 000 » prend 110 à 154 ms au calme, mais 207 à
// 272 ms quand d'autres fichiers de test ou une autre session tournent (dossier partagé, CI).
// - Suite par défaut : contrôles de structure (T̂, raison, tailles) et borne LARGE de 500 ms,
//   contre une régression grave.
// - Borne STRICTE de 200 ms (spec-q5a §7.4) seulement avec COSINT_PERF=1, à lancer au calme :
//   $env:COSINT_PERF = '1'; npx vitest run tests/arrangeZoneGrowth.test.ts -t "N-Q5-9"; Remove-Item Env:COSINT_PERF
// Mesure : `bestUnder` (arrangeFakeEngine.ts), meilleur de 3 séries de 3 au plus après un
// échauffement, arrêt dès qu'une série passe. Le nom du describe dit la borne appliquée.
const PERF_STRICT = process.env.COSINT_PERF === '1'
const PERF_LIMIT = PERF_STRICT ? 200 : 500

describe(`N-Q5-9 durées : structure, et meilleur de 3 séries de 3 sous ${PERF_LIMIT} ms${PERF_STRICT ? ' (COSINT_PERF=1)' : ''}`, () => {
  // Le « + 5 ms au plus sur le socle » de (e) n'est pas vérifié ici (deux mesures sous charge :
  // écart non fiable).
  type PerfRow = [string, () => Board, Record<ZoneMode, Grown | NotGrown>]
  const PERF: PerfRow[] = [
    [
      '(a) zo + 2 000',
      ZONE_GROWTH_LOAD_CASES['a:zo+2000'],
      { smart: { grown: zE(5720, 5600), cost: 147.7 }, links: { grown: zE(5720, 5974), cost: 149.2 } }
    ],
    [
      '(b) 90 reliés + 2 000',
      ZONE_GROWTH_LOAD_CASES['b:90+2000'],
      { smart: { grown: zE(4606, 3600), cost: 170.7 }, links: { grown: zE(4606, 3600), cost: 172.1 } }
    ],
    [
      "(d') B2-coin-haut-g601 + 2 000",
      ZONE_GROWTH_LOAD_CASES['B2-coin-haut-g601+2000'],
      { smart: { refused: 'C3', passes: 2, cost: 104.1 }, links: { refused: 'C3', passes: 2, cost: 106.2 } }
    ],
    [
      '(e) zo2z + 2 000',
      ZONE_GROWTH_LOAD_CASES['e:zo2z+2000'],
      { smart: { refused: 'cost', cost: 331.6 }, links: { refused: 'cost', cost: 333.7 } }
    ]
  ]
  it.each(PERF)('%s', (name, make, specs) => {
    const b = make()
    for (const mode of MODES) {
      const label = `${name} ${mode}`
      const spec = specs[mode]
      const { r, growth } = trace(label, mode, b)
      expectCost(label, growth.cost, spec.cost!)
      if ('grown' in spec) {
        expect(growth.refused, `${label} : raison`).toBeNull()
        expect(r.zoneSizes, `${label} : zoneSizes`).toEqual(spec.grown)
      } else {
        expect(growth.refused, `${label} : raison`).toBe(spec.refused)
        expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
        if (spec.passes) expect(growth.passes, `${label} : passages`).toBe(spec.passes)
      }
      expect(bestUnder(() => arrangeBoard(input(mode, b)), PERF_LIMIT), `${label} : durée (ms), borne ${PERF_LIMIT}`).toBeLessThan(PERF_LIMIT)
    }
  })

  // (c') zoM seul : la structure seulement. Sa durée n'est PAS vérifiée : au calme, le meilleur
  // de 3 va de 146 à 186 ms selon le mode, et une série à froid ou chargée dépasse 200 ms (marge
  // de 15 à 30 ms, décision de cost.max laissée au propriétaire, spec-q5a §1.5).
  it("(c') zoM : 3 passages, kept 3, T̂ 174,8 (durée non vérifiée)", () => {
    const b = boardByKey('zoM')
    for (const mode of MODES) {
      const { r, growth } = trace(`zoM ${mode}`, mode, b)
      expect(growth.refused).toBeNull()
      expect(r.zoneSizes).toEqual(mode === 'smart' ? zE(5720, 5600) : zE(5720, 5974))
      expect(growth.passes).toBe(3)
      expect(r.kept).toBe(3)
      expect(Math.abs(growth.cost - 174.8), `zoM ${mode} : T̂ ${growth.cost}`).toBeLessThanOrEqual(0.1)
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
/** Un appel de partition, vu par un moteur espion : contexte, budget restant AVANT l'appel, sortie. */
interface PartitionCall {
  ctx: ZonePartitionContext
  budget: number
  output: Map<string, Point>
  pass: number
}

/** Rangement espionné : chaque appel de partition, avec le numéro du passage. */
function spyPartitions(mode: ZoneMode, b: Board): { calls: PartitionCall[]; growth: ZoneGrowthTrace } {
  const calls: PartitionCall[] = []
  let pass = 0
  const engine: ArrangeEngine = {
    ...defaultEngine,
    layoutByZones: (nodes, zones, opts, layout) => {
      pass++
      const current = pass
      return defaultEngine.layoutByZones(nodes, zones, opts, (ctx) => {
        const budget = ctx.evalBudget?.left ?? 240
        const output = layout(ctx)
        calls.push({ ctx, budget, output, pass: current })
        return output
      })
    }
  }
  const t = arrangeBoardTrace(input(mode, b), engine)
  return { calls, growth: t.growth }
}

/** Dernier appel de chaque partition au 1er passage (celui que lit le plan). */
function firstPassCalls(calls: PartitionCall[]): Map<string, PartitionCall> {
  const out = new Map<string, PartitionCall>()
  for (const call of calls) if (call.pass === 1) out.set(call.ctx.key, call)
  return out
}

/** Arguments de layoutPartition comme lib/arrange/index.ts (portée, rangs, liens du pool). */
function partitionArgs(mode: ZoneMode, b: Board): { rank: ReadonlyMap<string, number>; edges: Edge[]; itemsById: Map<string, ArrangeItem> } {
  const scope = resolveScope(input(mode, b))
  const ranged = mode === 'links' ? scope.pool.filter((i) => scope.linkedIds.has(i.id)) : scope.pool
  const ids = new Set(ranged.map((i) => i.id))
  return {
    rank: stableRank(ranged),
    edges: scope.visibleEdges.filter((e) => ids.has(e.source) && ids.has(e.target)),
    itemsById: new Map(ranged.map((i) => [i.id, i]))
  }
}

/** Rejoue un appel de partition (budget recopié) : sortie et comptes rendus. */
function replay(
  mode: ZoneMode,
  b: Board,
  call: PartitionCall,
  trials?: 'all' | 'trees'
): { output: Map<string, Point>; reports: PartitionReport[] } {
  const reports: PartitionReport[] = []
  const output = layoutPartition({
    mode,
    ctx: { ...call.ctx, evalBudget: call.ctx.evalBudget ? { left: call.budget } : undefined },
    ...partitionArgs(mode, b),
    bucketPlan: null,
    grid: GRID,
    engine: defaultEngine,
    trials,
    report: (rep) => reports.push(rep)
  })
  return { output, reports }
}

const sameMap = (a: ReadonlyMap<string, Point>, b: ReadonlyMap<string, Point>): boolean =>
  a.size === b.size && [...a].every(([id, p]) => b.get(id)?.x === p.x && b.get(id)?.y === p.y)

/** Verdict du dernier appel de chaque partition au 1er passage (null : aucun compte rendu). */
function verdicts(mode: ZoneMode, b: Board): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const [key, call] of firstPassCalls(spyPartitions(mode, b).calls)) {
    const { output, reports } = replay(mode, b, call)
    // Le rejeu est exactement l'appel du moteur : même sortie, un seul compte rendu au plus.
    expect(sameMap(output, call.output), `${key} : rejeu identique`).toBe(true)
    expect(reports.length, `${key} : comptes rendus`).toBeLessThanOrEqual(1)
    out[key || "''"] = reports[0]?.verdict ?? null
  }
  return out
}

describe('N-Q5-13 modes.ts : comptes rendus, sondes, étendue naturelle', () => {
  it('verdicts au 1er passage : trees, band, grid ; needy = zones au verdict grid', () => {
    expect(verdicts('smart', LINK_BOARDS.zo())).toEqual({ zE: 'grid' })
    expect(verdicts('links', LINK_BOARDS.zo())).toEqual({ zE: 'grid' })
    // Arbres gardés.
    expect(verdicts('links', LINK_BOARDS.z())).toEqual({ zE: 'trees' })
    expect(verdicts('smart', LINK_BOARDS.z3())).toEqual({ zE: 'trees' })
    for (const mode of MODES) {
      expect(verdicts(mode, LINK_BOARDS.za()), `za ${mode}`).toEqual({ zE: 'trees' })
      expect(verdicts(mode, boardByKey('zg')), `zg ${mode}`).toEqual({ zE: 'trees' })
    }
    // Intelligent : arbres + bande en UNE grille (point 8) : succès « band ».
    for (const key of ['z', 'z6', 'z8'] as const) expect(verdicts('smart', LINK_BOARDS[key]()), `${key} smart`).toEqual({ zE: 'band' })
    // Le plan lit ces verdicts : zone au verdict grid → à agrandir.
    expect(spyPartitions('smart', LINK_BOARDS.zo()).growth.needy).toEqual(['zE'])
    expect(spyPartitions('smart', LINK_BOARDS.z()).growth.needy).toEqual([])
  })

  it('aucun compte rendu hors zone ni sans arbre', () => {
    for (const mode of MODES) expect(verdicts(mode, LINK_BOARDS.eo()), `eo ${mode}`).toEqual({ "''": null })
    // zoC : les 6 fiches sans lien hors zone forment la partition « hors zone ».
    expect(verdicts('smart', boardByKey('zoC'))).toEqual({ zE: 'grid', "''": null })
    // Sans arbre : 9 fichiers sans lien (narrowZoneBoard) ; sous-zone d'une seule fiche (zoS).
    expect(verdicts('smart', narrowZoneBoard())).toEqual({ zone: null })
    expect(verdicts('smart', boardByKey('zoS'))).toEqual({ zS: null, zE: 'grid' })
  })

  it.each(MODES)("trials 'trees' (sonde) : l'essai 1, sans calculer de grille (%s)", (mode) => {
    const b = LINK_BOARDS.zo()
    const call = firstPassCalls(spyPartitions(mode, b).calls).get('zE')!
    gridCalls.count = 0
    const probe = replay(mode, b, call, 'trees')
    expect(gridCalls.count, 'grilles calculées par la sonde').toBe(0)
    expect(probe.reports.map((r) => r.verdict)).toEqual(['grid'])
    expect(sameMap(probe.output, probe.reports[0].trial1), 'la sonde rend son essai 1').toBe(true)
    // Le passage complet, lui, calcule les grilles de repli et ne rend pas l'essai 1.
    gridCalls.count = 0
    const full = replay(mode, b, call, 'all')
    expect(gridCalls.count, 'grilles calculées par le passage complet').toBeGreaterThan(0)
    expect(full.reports.map((r) => r.verdict)).toEqual(['grid'])
    expect(sameMap(full.reports[0].trial1, probe.reports[0].trial1), 'même essai 1').toBe(true)
    expect(sameMap(full.output, call.output)).toBe(true)
    expect(sameMap(full.output, probe.output), 'grille ≠ essai 1').toBe(false)
  })

  it('naturalExtent sur eo (zone zE, budget 240) : 5 588 × 5 478 / 5 588 × 4 114 ; null sans lien', () => {
    const e = linkBoardEO()
    const rank = stableRank(e.items)
    const byRank = (a: ArrangeItem, b: ArrangeItem): number => {
      const ra = rank.get(a.id) ?? Infinity
      const rb = rank.get(b.id) ?? Infinity
      return ra < rb ? -1 : ra > rb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    }
    const members: ZonedLayoutRect[] = [...e.items]
      .sort(byRank)
      .map((i) => ({ id: i.id, x: i.x, y: i.y, width: i.width, height: i.height, centerWidth: i.storedWidth, centerHeight: i.storedHeight }))
    const itemsById = new Map(e.items.map((i) => [i.id, i]))
    const ctx: ZonePartitionContext = {
      key: 'zE',
      zone: { id: 'zE', x: -440, y: -440, width: 4400, height: 5600 },
      members,
      obstacles: [],
      evalBudget: { left: 240 }
    }
    const args = { ctx, itemsById, rank, bucketPlan: null, grid: GRID, engine: defaultEngine }
    expect(naturalExtent({ ...args, mode: 'smart', edges: e.edges })).toEqual({ width: 5588, height: 5478 })
    expect(naturalExtent({ ...args, mode: 'links', edges: e.edges })).toEqual({ width: 5588, height: 4114 })
    for (const mode of MODES) expect(naturalExtent({ ...args, mode, edges: [] }), mode).toBeNull()
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-14 cadre intérieur décimal', () => {
  it('layoutByZones : maxRowWidth, viewport et anchorAt = zoneInnerFrame(zone), au bit près', () => {
    const zone = { id: 'zD', x: -440.5, y: -440.25, width: 4400.37, height: 5600.61 }
    const nodes: ZonedLayoutRect[] = [
      { id: 'a', x: 100, y: 100, width: 260, height: 98 },
      { id: 'b', x: 500, y: 300, width: 260, height: 98 }
    ]
    const seen: ZonePartitionContext[] = []
    layoutByZones(nodes, [zone], { grid: GRID }, (ctx) => {
      seen.push(ctx)
      return new Map(ctx.members.map((m) => [m.id, { x: m.x, y: m.y }]))
    })
    const f = zoneInnerFrame(zone)
    expect(f).toEqual({ x: -418.5, y: -396.25, width: 4356.37, height: 5534.61 })
    const ctxs = seen.filter((ctx) => ctx.key === 'zD')
    expect(ctxs.length).toBeGreaterThan(0)
    for (const ctx of ctxs) {
      expect(Object.is(ctx.maxRowWidth, f.width), 'maxRowWidth').toBe(true)
      expect(Object.is(ctx.viewport?.width, f.width), 'viewport.width').toBe(true)
      expect(Object.is(ctx.viewport?.height, f.height), 'viewport.height').toBe(true)
      expect(ctx.anchorAt).toEqual({ x: -418.5, y: -396.25 })
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// N-Q5-15 (stress, 300 tableaux) : dans arrangeZoneGrowthStress.test.ts (revue du 04/12, T-05).

// ————————————————————————————————————————————————————————————————————————————————
describe('N-Q5-16 tailles décimales (zoD)', () => {
  it.each([
    ['smart', 5600.61, 0],
    ['links', 5974.61, 17]
  ] as const)('%s', (mode, height, steps) => {
    const b = boardByKey('zoD')
    const r = expectGrown(`zoD ${mode}`, b, mode, {
      grown: [{ id: 'zE', width: 5742.37, height }],
      decimal: true,
      caps: CAPS_ZO,
      cost: 107.7
    })
    expect(linkCounts(b, r).score).toBeLessThanOrEqual(165)
    // Taille d'origine gardée telle quelle, accroissements entiers de 22 : +1 342 = 61 × 22.
    const s = r.zoneSizes![0]
    expect(Math.abs((s.width - 4400.37) / GRID - 61)).toBeLessThan(1e-9)
    expect(Math.abs((s.height - 5600.61) / GRID - steps)).toBeLessThan(1e-9)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('correction du 03/12 : CE1 (contrôle C1, §4)', () => {
  it('CE1x-c4-s1777 : refus C1, image d’aujourd’hui, 2e clic sans effet (C1 de nouveau)', () => {
    const b = ZONE_GROWTH_CASES['CE1x-c4-s1777']()
    for (const mode of MODES) {
      expectNotGrown(`CE1x-c4-s1777 ${mode}`, b, mode, {
        refused: 'C1',
        needy: ['G'],
        passes: 2,
        planned: [{ id: 'G', width: 42000, height: 1430 }],
        moves: 245,
        caps: [86, 56, 28],
        cost: 98.5
      })
    }
  })

  it.each([
    ['CE1x-c4-s1777-u70', 126.4, 240],
    ['CE1x-c4-s1777-u50', 118.0, 220]
  ] as const)('%s (contrôle) : agrandie à 42 000 × 1 430', (key, cost, moves) => {
    const b = ZONE_GROWTH_CASES[key]()
    for (const mode of MODES) {
      expectGrown(`${key} ${mode}`, b, mode, { grown: [{ id: 'G', width: 42000, height: 1430 }], needy: ['G'], cost, moves, caps: [11, 3, 4] })
    }
  })
})

describe('correction du 03/12 : C2 et valeurs non finies (§6.3)', () => {
  it('C2-nan-masque (fiche masquée en NaN) : agrandie comme sans elle', () => {
    const b = ZONE_GROWTH_CASES['C2-nan-masque']()
    expectGrown('C2-nan-masque smart', b, 'smart', { grown: zE(5720, 5600), caps: CAPS_ZO, cost: 107.7 })
    expectGrown('C2-nan-masque links', b, 'links', { grown: zE(5720, 5974), caps: CAPS_ZO, cost: 107.7 })
  })

  it('C2-nan-visible : refus « plan » en Intelligent, agrandie en Par liens', () => {
    const b = ZONE_GROWTH_CASES['C2-nan-visible']()
    expectNotGrown('C2-nan-visible smart', b, 'smart', { refused: 'plan', needy: ['zE'], moves: 63, caps: CAPS_GRID_SMART })
    expectGrown('C2-nan-visible links', b, 'links', { grown: zE(5720, 5974), caps: CAPS_ZO, cost: 107.7 })
  })

  it.each(['C2-temoin', 'C2-NaN', 'C2-NaN-x'] as const)('%s (zo décalée de −4 500) : agrandie à 5 742', (key) => {
    const b = ZONE_GROWTH_CASES[key]()
    expectGrown(`${key} smart`, b, 'smart', { grown: zE(5742, 5600), caps: CAPS_ZO, cost: 107.7 })
    expectGrown(`${key} links`, b, 'links', { grown: zE(5742, 5974), caps: CAPS_ZO, cost: 107.7 })
  })

  it('C2-zero (fiche masquée en (0, 0), qui bloque) : refus « plan »', () => {
    const b = ZONE_GROWTH_CASES['C2-zero']()
    expectNotGrown('C2-zero smart', b, 'smart', { refused: 'plan', needy: ['zE'], caps: CAPS_GRID_SMART })
    expectNotGrown('C2-zero links', b, 'links', { refused: 'plan', needy: ['zE'], caps: CAPS_GRID_LINKS })
  })

  // inf-w et inf-h : `measureArranged` n'est pas appelé (c'est l'outil de mesure qui plante sur une
  // taille infinie, pas le moteur). Violations : seules les paires de chevauchement qui contiennent
  // P1 sont ignorées (artefact d'une taille non finie : 2 à 10 messages, tous « chevauchement P1 /
  // … ») ; appartenance, cadre, grille, écarts et bandes restent vérifiés (revue du 04/12, T-06).
  // Aucune exception, tailles, 2e clic, inversé.
  it.each([
    ['inf-w', zE(5808, 5600), zE(5808, 5974), false],
    ['inf-h', zE(5874, 5710), zE(5874, 6040), false],
    ['nan-w', zE(5808, 5600), zE(5808, 5974), true]
  ] as const)('%s (taille non finie de P1) : pas de plantage, agrandie', (key, smart, links, measure) => {
    const b = ZONE_GROWTH_CASES[key]()
    for (const [mode, sizes] of [
      ['smart', smart],
      ['links', links]
    ] as const) {
      expectGrown(`${key} ${mode}`, b, mode, {
        grown: [...sizes],
        cost: 107.7,
        overlapExempt: 'P1',
        measure,
        ...(measure ? { caps: [31, 19, 29] as const } : {})
      })
    }
  })
})

describe('correction du 03/12 : tolérance flottante (§3.3)', () => {
  it('V1320-entier : agrandie à la place exacte (1 320 px)', () => {
    const b = ZONE_GROWTH_CASES['V1320-entier']()
    expectGrown('V1320-entier smart', b, 'smart', { grown: zE(5720, 5600), caps: CAPS_ZO })
    expectGrown('V1320-entier links', b, 'links', { grown: zE(5720, 5974), caps: CAPS_ZO })
  })

  it('V1320-decimal : 5 720,03 en Intelligent ; 5 698,03 en Par liens (limite connue)', () => {
    const b = ZONE_GROWTH_CASES['V1320-decimal']()
    expectGrown('V1320-decimal smart', b, 'smart', { grown: zE(5720.03, 5600), decimal: true, caps: CAPS_ZO })
    expectGrown('V1320-decimal links', b, 'links', { grown: zE(5698.03, 5974), decimal: true, caps: CAPS_ZO })
  })

  it('f0196 (balayage aléatoire) : Z 2 117,78 × 2 178, accroissement entier de 22', () => {
    const b = ZONE_GROWTH_CASES.f0196()
    const W = b.items.find((i) => i.id === 'Z')!.storedWidth
    for (const mode of MODES) {
      const r = expectGrown(`f0196 ${mode}`, b, mode, {
        grown: [{ id: 'Z', width: 2117.78, height: 2178 }],
        decimal: true,
        cost: 19.9,
        moves: 14,
        caps: [1, 0, 0]
      })
      const k = (r.zoneSizes![0].width - W) / GRID
      expect(Math.abs(k - Math.round(k)), `f0196 ${mode} : (W' − W) / 22 = ${k}`).toBeLessThan(1e-9)
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// Garde « C2 cadre intérieur » (décision du 04/12/2026, spec-q5a §6.3) : un élément que le
// 2e passage déplace dans une zone agrandie doit tenir dans son cadre intérieur, sinon on rend
// le 1er passage. Tableau minimal (agent « moteur », `guardBoard` d'arrangeZoneGrowthBoards.ts) :
// une zone Z de 1 300 × 1 600 et un arbre de 18 éléments ; variantes N3-milieu-large /
// N3-milieu-juste (parentes X et Y) et SZ-place-juste.

// Correction INV-1 de la revue (04/12/2026) : la sonde applique la même règle de cadre intérieur
// que la garde. Ces tableaux sont donc refusés dès la sonde (« plan », 1 passage) ; la garde
// reste un filet du 2e passage, testée avec un moteur perturbé dans le describe suivant
// (« garde « C2 cadre intérieur » : moteur perturbé… »).
describe('cadre intérieur : la sonde refuse (plan, 1 passage), image d’aujourd’hui, stable', () => {
  const GUARD: Array<[GuardVariant, ZoneSize, string[]]> = [
    ['seule', { id: 'Z', width: 2378, height: 1952 }, ['z015', 'z017']],
    ['N3-milieu-large', { id: 'Z', width: 2378, height: 1952 }, ['z015', 'z017']],
    ['N3-milieu-juste', { id: 'Z', width: 2268, height: 2040 }, ['z014']],
    ['SZ-place-juste', { id: 'S', width: 2378, height: 1952 }, ['s015', 's017']]
  ]
  it.each(GUARD)('%s', (variant, planned, overflow) => {
    const b = guardBoard(variant)
    for (const mode of MODES) {
      const label = `${variant} ${mode}`
      // Le 1er passage retient tout (P1 = P0) ; la sonde pose des membres hors du cadre
      // intérieur de la zone agrandie : elle refuse, rien n'est prévu.
      expectNotGrown(label, b, mode, { refused: 'plan', needy: [planned.id], passes: 1, planned: [], moves: 0, kept: 18, cost: 40.7 })
      // Pourquoi : rejoué à la taille prévue (même rangement, « tout sélectionné »), le 2e passage
      // pose des membres hors du cadre intérieur de la zone agrandie (14 à 22 px), sans changer
      // leur appartenance (C2 « appartenance » et les violations ne le voient pas).
      const grownItems = applyResult(b.items, [], [planned])
      const r2 = witness(label, mode, { items: grownItems, edges: b.edges })
      expect(r2.kept, `${label} : 2e passage rejoué, retenus`).toBe(0)
      const out = outsideGrownFrame(grownItems, { ...r2, zoneSizes: [planned] }, zoneInnerFrame)
      expect(
        out.map((line) => line.split(' ')[0]),
        `${label} : membres hors du cadre intérieur sans la garde`
      ).toEqual(overflow)
    }
  })
})

// Garde « C2 cadre intérieur » avec un moteur perturbé (INV-1, revue du 04/12/2026) : depuis que
// la sonde applique la même règle, aucun tableau ne déclenche plus la garde seul. Un moteur qui
// pose les arbres des zones 22 px trop à gauche au 2e passage (`shiftZonePlacementEngine`) la fait
// encore jouer : les membres restent dans la zone agrandie (verdict « trees », appartenance et
// liens inchangés : C1 et C2 « appartenance » tiennent) mais sortent de son cadre intérieur.
describe('garde « C2 cadre intérieur » : moteur perturbé (placements de zone décalés de −22 px au 2e passage) → refus C2, image d’aujourd’hui, stable', () => {
  // Membres posés au 2e passage hors du cadre intérieur de zE' (à 22 px de son bord gauche).
  const OUTSIDE: Record<'zo' | 'zq' | 'zan', Record<ZoneMode, string[]>> = {
    zo: { smart: ['F2', 'F3', 'P2a00', 'U0', 'U1', 'U2'], links: ['F2', 'F3', 'P2a00'] },
    zq: { smart: ['F3', 'P2a00', 'P3a01', 'U0', 'U1', 'U2'], links: ['F3', 'P2a00', 'P3a01'] },
    zan: { smart: ['e004', 'e005', 'e007', 'e008'], links: ['e004', 'e005', 'e007', 'e008'] }
  }
  it.each(['zo', 'zq', 'zan'] as const)('%s', (key) => {
    const b = boardByKey(key)
    for (const mode of MODES) {
      const label = `${key} ${mode} placements décalés`
      const s = shiftZonePlacementEngine(defaultEngine, -22, 0)
      s.reset()
      const { r, growth } = trace(label, mode, b, {}, s.engine)
      expect(s.calls, `${label} : appels de layoutByZones`).toBe(2)
      expect(growth.refused, `${label} : raison`).toBe('C2')
      expect(growth.passes, `${label} : passages`).toBe(2)
      // La sonde n'est pas perturbée : elle prévoit l'agrandissement de N-Q5-8 (a).
      expect(growth.planned, `${label} : plan`).toEqual(PLANNED[key][mode])
      expect(r.zoneSizes, `${label} : zoneSizes`).toBeUndefined()
      expect(canon(r), `${label} : témoin`).toEqual(canon(witness(label, mode, b)))
      // Pourquoi : ce que le 2e passage a posé, à la taille prévue.
      const pass2 = s.perturbed!
      const moves2 = [...pass2.moves].map(([id, p]) => ({ id, x: p.x, y: p.y }))
      const out = outsideGrownFrame(b.items, { moves: moves2, zoneSizes: growth.planned }, zoneInnerFrame)
      expect(out.map((line) => line.split(' ')[0]).sort(), `${label} : membres hors du cadre intérieur au 2e passage`).toEqual(OUTSIDE[key][mode])
      // 2e clic avec la même enveloppe : rien ne bouge, aucune taille, même refus.
      s.reset()
      const second = trace(`${label} (2e clic)`, mode, { items: applyResult(b.items, r), edges: b.edges }, {}, s.engine)
      expect(second.r.moves, `${label} : 2e clic`).toEqual([])
      expect(second.r.zoneSizes, `${label} : 2e clic, tailles`).toBeUndefined()
      expect(second.growth.refused, `${label} : 2e clic, raison`).toBe('C2')
      expect(second.growth.passes, `${label} : 2e clic, passages`).toBe(2)
      // Entrées inversées, même enveloppe : même résultat.
      s.reset()
      const inv = trace(`${label} (inversé)`, mode, reversed(b), {}, s.engine)
      expect(canon(inv.r), `${label} : entrées inversées`).toEqual(canon(r))
    }
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// Contrôle positif des plafonds : chaque dépassement est vu, et lui seul. Le contrôle du cadre
// intérieur (`outsideGrownFrame`) a le sien : le rejeu de la garde ci-dessus. `capViolations` est
// dans arrangeFakeEngine.ts depuis la revue du 04/12 (T-07) ; le describe s'appelait « aide locale
// capViolations : contrôle positif ».
describe('aide capViolations (arrangeFakeEngine.ts) : contrôle positif', () => {
  // Sous-zone S (1 300 × 1 600) dans P (6 000 × 4 000) : largeur au plus 6 000 − 22 − 3 470 = 2 508.
  const items = [group('P', 0, 0, 6000, 4000, {}, T_GUARD), group('S', 3470, 300, 1300, 1600, {}, T_GUARD)]
  it.each([
    ['dans les plafonds', 2488, 1864, []],
    ['au-delà de la parente − 22', 2510, 1600, ['largeur au-delà de la parente − 22 S / P']],
    ['accroissement non multiple de 22', 1310, 1600, ['accroissement de largeur non multiple de 22 S (10)']],
    ['au-delà de ×2', 1300, 3206, ['hauteur au-delà de ×2 S (1600 → 3206)']],
    ['au-delà de ×2,25 en aire', 2268, 2128, ['aire au-delà de ×2,25 S']],
    ['rétrécie', 1278, 1600, ['zone rétrécie S']]
  ] as Array<[string, number, number, string[]]>)('%s', (_name, width, height, expected) => {
    expect(capViolations(items, [{ id: 'S', width, height }])).toEqual(expected)
  })
})
