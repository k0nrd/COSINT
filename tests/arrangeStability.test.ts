/**
 * Rangement automatique — stabilité du moteur (spec §6.1 : 2, 5, 6, 7, 9).
 * Point fixe (2e passe = 0 déplacement), tailles mesurées après coup, ajout d'une
 * feuille, racine stable, dégagement du 1er bloc (P5).
 *
 * `ARRANGE_REPORT=1 npx vitest run tests/arrangeStability.test.ts` affiche les mesures.
 */
import { describe, expect, it } from 'vitest'
import {
  autoLayout,
  autoLayoutWithZones,
  ceilGrid,
  layoutByZones,
  layoutLinkedBlocks,
  placeBlocks,
  type LayoutBlock,
  type LayoutEdge,
  type LayoutRect,
  type LayoutZone,
  type ZonePartitionContext
} from '@/lib/autoLayout'
import {
  assertNoOverlap,
  benchBoard,
  finalRects,
  investigationBoard84,
  randomGraph,
  rng,
  separated,
  star
} from './arrangeBoards'

const REPORT = typeof process !== 'undefined' && !!process.env.ARRANGE_REPORT
function report(label: string, value: unknown): void {
  if (REPORT) console.info(`[moteur] ${label} : ${typeof value === 'string' ? value : JSON.stringify(value)}`)
}

const GRID = 22
const snap = (v: number): number => Math.round(v / GRID) * GRID

/** Les 2 obstacles du test « garanties tenues sur 40 graphes » (tests/autoLayout.test.ts). */
const OBSTACLES = [
  { x: 0, y: 0, width: 1200, height: 900 },
  { x: 2500, y: 1500, width: 600, height: 2000 }
]
/** Les 3 zones de bench.mjs (côté 4 000). */
const ZONES: LayoutZone[] = [
  { id: 'z1', x: 0, y: 0, width: 1333, height: 1333 },
  { id: 'z2', x: 2000, y: 2000, width: 1333, height: 1333 },
  { id: 'z3', x: 400, y: 2400, width: 1000, height: 1000 }
]

function linkedIds(edges: LayoutEdge[]): Set<string> {
  return new Set(edges.flatMap((e) => (e.source === e.target ? [] : [e.source, e.target])))
}

function graphs(equalSizes: boolean): Array<{ seed: number; nodes: LayoutRect[]; edges: LayoutEdge[] }> {
  const out: Array<{ seed: number; nodes: LayoutRect[]; edges: LayoutEdge[] }> = []
  for (let seed = 1; seed <= 40; seed++) {
    const g = randomGraph(30 + seed, 20 + 2 * seed, seed * 97)
    out.push({ seed, nodes: equalSizes ? g.nodes.map((n) => ({ ...n, width: 260, height: 118 })) : g.nodes, edges: g.edges })
  }
  return out
}

const centerIn = (r: LayoutRect, z: LayoutZone): boolean => {
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  return cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height
}
function innermostZone(r: LayoutRect): string {
  let best: LayoutZone | null = null
  for (const z of ZONES) {
    if (!centerIn(r, z)) continue
    if (!best || z.width * z.height < best.width * best.height) best = z
  }
  return best?.id ?? ''
}

describe('point fixe (§6.1-2) : 2e passe = 0 déplacement', () => {
  for (const equal of [false, true]) {
    const label = equal ? 'tailles égales 260 × 118' : 'tailles variées'
    it(`autoLayout, 40 graphes, ${label}, grille 22`, () => {
      for (const { seed, nodes, edges } of graphs(equal)) {
        const first = autoLayout(nodes, edges, { grid: GRID })
        const after = finalRects(nodes, first)
        const second = autoLayout(after, edges, { grid: GRID })
        expect(second.size, `graine ${seed}`).toBe(0)
        const linked = linkedIds(edges)
        assertNoOverlap(after.filter((r) => linked.has(r.id)), 30)
      }
    })

    it(`autoLayout avec 2 obstacles, 40 graphes, ${label}`, () => {
      for (const { seed, nodes, edges } of graphs(equal)) {
        const first = autoLayout(nodes, edges, { grid: GRID, obstacles: OBSTACLES })
        const after = finalRects(nodes, first)
        const second = autoLayout(after, edges, { grid: GRID, obstacles: OBSTACLES })
        expect(second.size, `graine ${seed}`).toBe(0)
        const linked = linkedIds(edges)
        const rects = after.filter((r) => linked.has(r.id))
        assertNoOverlap(rects, 30)
        for (const rect of rects) for (const o of OBSTACLES) expect(separated(rect, o, 60), `graine ${seed}`).toBe(true)
        // Les éléments sans lien sont des obstacles : jamais recouverts (marge 60).
        for (const rect of rects) {
          for (const lonely of after.filter((r) => !linked.has(r.id))) expect(separated(rect, lonely, 60)).toBe(true)
        }
      }
    })

    it(`autoLayoutWithZones, 3 zones, 40 graphes, ${label}`, () => {
      let keptRuns = 0
      for (const { seed, nodes, edges } of graphs(equal)) {
        const first = autoLayoutWithZones(nodes, edges, ZONES, { grid: GRID })
        const after = finalRects(nodes, first.moves)
        const second = autoLayoutWithZones(after, edges, ZONES, { grid: GRID })
        expect(second.moves.size, `graine ${seed} (kept ${first.kept} → ${second.kept})`).toBe(0)
        expect(second.kept).toBe(first.kept)
        if (first.kept > 0) keptRuns++
        // Chaque élément garde sa zone la plus intérieure ; les zones non tenues sont évitées.
        for (const r of after) expect(innermostZone(r), `graine ${seed} ${r.id}`).toBe(innermostZone(nodes.find((n) => n.id === r.id)!))
        // Éléments rangés = ceux qui ont un lien interne à une partition dont un membre a
        // bougé (une partition retenue ne bouge pas : ses membres sont des obstacles).
        const partition = new Map(nodes.map((n) => [n.id, innermostZone(n)]))
        const movedPartitions = new Set([...first.moves.keys()].map((id) => partition.get(id)))
        const arranged = new Set<string>()
        for (const e of edges) {
          if (e.source === e.target || partition.get(e.source) !== partition.get(e.target)) continue
          if (!movedPartitions.has(partition.get(e.source))) continue
          arranged.add(e.source)
          arranged.add(e.target)
        }
        const moved = after.filter((r) => arranged.has(r.id))
        assertNoOverlap(moved, 30)
        for (const rect of moved) {
          for (const other of after) {
            if (arranged.has(other.id)) continue
            expect(separated(rect, other, 60), `graine ${seed} ${rect.id}/${other.id}`).toBe(true)
          }
          // Zones disjointes : un élément rangé reste à 60 px de toute zone qui n'est pas la sienne.
          for (const z of ZONES) {
            if (z.id !== partition.get(rect.id)) {
              expect(separated(rect, z, 60), `graine ${seed} ${rect.id} / zone ${z.id}`).toBe(true)
            }
          }
        }
      }
      report(`zones, ${label} : graphes avec kept > 0`, `${keptRuns}/40`)
    })
  }
})

/** Bloc en grille ⌈√n⌉ colonnes (comme le mode « En grille » du lot MODES), tailles q(). */
function gridBlockOf(members: LayoutRect[], key = 'grid:all'): LayoutBlock {
  const q = (v: number): number => Math.ceil(Math.max(1, Math.ceil(v)) / GRID) * GRID
  const cols = Math.max(1, Math.ceil(Math.sqrt(members.length)))
  const ws = members.map((m) => q(m.width))
  const hs = members.map((m) => q(m.height))
  const colW: number[] = []
  const rowH: number[] = []
  members.forEach((_, i) => {
    colW[i % cols] = Math.max(colW[i % cols] ?? 0, ws[i])
    rowH[Math.floor(i / cols)] = Math.max(rowH[Math.floor(i / cols)] ?? 0, hs[i])
  })
  const colX = [0]
  for (let c = 1; c < colW.length; c++) colX[c] = ceilGrid(colX[c - 1] + colW[c - 1] + 60, GRID)
  const rowY = [0]
  for (let r = 1; r < rowH.length; r++) rowY[r] = ceilGrid(rowY[r - 1] + rowH[r - 1] + 37, GRID)
  const items = members.map((m, i) => ({ id: m.id, x: colX[i % cols], y: rowY[Math.floor(i / cols)], w: ws[i], h: hs[i] }))
  return {
    key,
    items,
    width: colX[colX.length - 1] + colW[colW.length - 1],
    height: rowY[rowY.length - 1] + rowH[rowH.length - 1],
    anchorId: items[0].id
  }
}

describe('point fixe des blocs dans des zones (§2.6 : grille et bande, comme les modes)', () => {
  const side = Math.sqrt(120) * 420
  const zones: LayoutZone[] = [
    { id: 'z1', x: side * 0.05, y: side * 0.05, width: side * 0.4, height: side * 0.4 },
    { id: 'z2', x: side * 0.55, y: side * 0.5, width: side * 0.4, height: side * 0.45 }
  ]
  const all = (members: LayoutRect[]): Set<string> => new Set(members.map((m) => m.id))

  it('mode grille : 10 graines, 2 zones → 2e passe = 0, aucun chevauchement', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { nodes } = benchBoard(120, seed, 0.25, 0.3)
      const run = (input: LayoutRect[]): { moves: Map<string, { x: number; y: number }>; kept: number } =>
        layoutByZones(input, zones, { grid: GRID, movable: all }, (ctx) => {
          const current = new Map(ctx.members.map((n) => [n.id, { x: n.x, y: n.y }]))
          return placeBlocks({ blocks: [gridBlockOf(ctx.members)] }, null, current, {
            grid: GRID,
            obstacles: ctx.obstacles,
            anchorAt: ctx.anchorAt,
            maxRowWidth: ctx.maxRowWidth
          })
        })
      const first = run(nodes)
      const after = finalRects(nodes, first.moves)
      expect(run(after).moves.size, `graine ${seed}`).toBe(0)
      if (first.kept === 0) assertNoOverlap(after, 30)
    }
  })

  it('arbres + bande à côté (comme « Intelligent ») : 10 graines, 2 zones → 2e passe = 0', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { nodes, edges } = benchBoard(120, seed, 0.25, 0.3)
      const run = (input: LayoutRect[]): { moves: Map<string, { x: number; y: number }>; kept: number } =>
        layoutByZones(input, zones, { grid: GRID, movable: all }, (ctx) => {
          const ids = all(ctx.members)
          const trees = layoutLinkedBlocks(
            ctx.members,
            edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
            { grid: GRID, viewport: ctx.viewport, maxRowWidth: ctx.maxRowWidth }
          )
          const inTree = new Set(trees.flatMap((b) => b.items.map((i) => i.id)))
          const rest = ctx.members.filter((m) => !inTree.has(m.id))
          const current = new Map(ctx.members.map((n) => [n.id, { x: n.x, y: n.y }]))
          const band = rest.length > 0 ? { blocks: [gridBlockOf(rest, 'group:rest')], gap: 88 } : null
          return placeBlocks({ blocks: trees }, band, current, {
            grid: GRID,
            obstacles: ctx.obstacles,
            anchorAt: ctx.anchorAt,
            maxRowWidth: ctx.maxRowWidth
          })
        })
      const first = run(nodes)
      const after = finalRects(nodes, first.moves)
      expect(run(after).moves.size, `graine ${seed}`).toBe(0)
      if (first.kept === 0) assertNoOverlap(after, 30)
    }
  })
})

describe('croisements de liens sans barycentre (§8.2, mesure de bench.mjs)', () => {
  function crossings(rects: LayoutRect[], edges: LayoutEdge[]): number {
    const byId = new Map(rects.map((r) => [r.id, r]))
    const c = (r: LayoutRect): { x: number; y: number } => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const segs: Array<[{ x: number; y: number }, { x: number; y: number }, string, string]> = []
    for (const e of edges) {
      const a = byId.get(e.source)
      const b = byId.get(e.target)
      if (!a || !b || a === b) continue
      segs.push([c(a), c(b), e.source, e.target])
    }
    const d = (a: { x: number; y: number }, b: { x: number; y: number }, p: { x: number; y: number }): number =>
      (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    let count = 0
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const [p1, p2, s1, t1] = segs[i]
        const [p3, p4, s2, t2] = segs[j]
        if (s1 === s2 || s1 === t2 || t1 === s2 || t1 === t2) continue
        const d1 = d(p3, p4, p1)
        const d2 = d(p3, p4, p2)
        const d3 = d(p1, p2, p3)
        const d4 = d(p1, p2, p4)
        if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) count++
      }
    }
    return count
  }

  it('500 éléments (25 % sans lien, 30 % de liens transverses) : rapporté, alerte au-delà de +50 % (4 070 → 6 105)', () => {
    const { nodes, edges, linked } = benchBoard(500, 3500, 0.25, 0.3)
    const after = finalRects(nodes, autoLayout(nodes, edges, { grid: GRID })).filter((r) => linked.has(r.id))
    const count = crossings(after, edges)
    report('croisements (500 éléments, bench.mjs)', `${count} (référence avec barycentre : 4 070)`)
    expect(count).toBeLessThanOrEqual(6105)
  })
})

describe('tailles mesurées après coup (§6.1-5)', () => {
  it('10 % des éléments changent de taille (±20 px) : ≥ 80 % des autres bougent d’au plus 22 px', () => {
    const shares: number[] = []
    for (let seed = 1; seed <= 40; seed++) {
      const { nodes, edges } = randomGraph(30 + seed, 20 + 2 * seed, seed * 97)
      const linked = linkedIds(edges)
      const after = finalRects(nodes, autoLayout(nodes, edges, { grid: GRID }))
      // Tirage déterministe de 10 % des éléments (Fisher–Yates partiel).
      const random = rng(seed)
      const ids = after.map((n) => n.id)
      const count = Math.round(ids.length * 0.1)
      for (let i = 0; i < count; i++) {
        const j = i + Math.floor(random() * (ids.length - i))
        ;[ids[i], ids[j]] = [ids[j], ids[i]]
      }
      const changed = new Set(ids.slice(0, count))
      const delta = (): number => Math.floor(random() * 41) - 20
      const perturbed = after.map((n) =>
        changed.has(n.id) ? { ...n, width: n.width + delta(), height: n.height + delta() } : n
      )
      const second = autoLayout(perturbed, edges, { grid: GRID })
      let still = 0
      let total = 0
      for (const n of after) {
        if (!linked.has(n.id) || changed.has(n.id)) continue
        total++
        const p = second.get(n.id) ?? n
        if (Math.hypot(p.x - n.x, p.y - n.y) <= 22) still++
      }
      shares.push(total > 0 ? still / total : 1)
    }
    const mean = shares.reduce((a, b) => a + b, 0) / shares.length
    report('±20 px : part moyenne des autres éléments déplacés de ≤ 22 px', `${(mean * 100).toFixed(1)} % (min ${(Math.min(...shares) * 100).toFixed(0)} %)`)
    expect(mean).toBeGreaterThanOrEqual(0.8)
  })
})

describe('ajouter une feuille (§6.1-6)', () => {
  it('star(52) + une 2e composante : ajouter leaf52 ne déplace que leaf52', () => {
    // T-0001, option O3d (spec-links §2.4, Q3 acceptée par le propriétaire le 01/12/2026) : un
    // pivot de 20 à 48 feuilles devient une rosace, qui se recompose à l'ajout d'une feuille.
    // La gerbe en rangées (et sa case libre) se vérifie donc au-delà de la rosace, avec 52 feuilles.
    const { nodes, edges } = star(52)
    const second: LayoutRect[] = ['b0', 'b1', 'b2', 'b3', 'b4'].map((id, i) => ({
      id,
      x: 3000 + i * 50,
      y: 200 + i * 90,
      width: 260,
      height: 118
    }))
    const all = [...nodes, ...second]
    const allEdges = [...edges, ...['b1', 'b2', 'b3', 'b4'].map((id) => ({ source: 'b0', target: id }))]
    const after = finalRects(all, autoLayout(all, allEdges, { grid: GRID }))
    // Gerbe de 8 colonnes : 52 feuilles → 7 rangées, la dernière a des cases libres.
    const leafRows = new Set(after.filter((r) => r.id.startsWith('leaf')).map((r) => r.y))
    const leafCols = new Set(after.filter((r) => r.id.startsWith('leaf')).map((r) => r.x))
    expect(leafRows.size).toBe(7)
    expect(leafCols.size).toBe(8)
    const grown = [...after, { id: 'leaf52', x: 6000, y: 6000, width: 260, height: 118 }]
    const moves = autoLayout(grown, [...allEdges, { source: 'hub', target: 'leaf52' }], { grid: GRID })
    expect([...moves.keys()]).toEqual(['leaf52'])
    assertNoOverlap(finalRects(grown, moves), 30)
  })

  it('étoile de n = 5 à 60 feuilles + une 2e composante : 2e passe = 0 ; au moins 10 cas sur 56 ne déplacent que la feuille ajoutée', () => {
    // T-0001 (spec-links §5.4, N-M3). Les colonnes à côté du pivot et le choix entre plusieurs
    // formes d'arbre font qu'une feuille de plus recompose plus souvent l'arbre : 26 cas sur 56 ne
    // déplacent que la feuille avec les arbres, contre 46 avant T-0001. Avec la rosace (option
    // O3d, de 20 à 48 feuilles), il n'en reste que 10 (mesuré sur la version retenue). Ce plancher
    // a été accepté par le propriétaire le 01/12/2026 (spec-links §7, point 6, et Q3).
    let onlyLeaf = 0
    for (let n = 5; n <= 60; n++) {
      const { nodes, edges } = star(n)
      const second: LayoutRect[] = ['b0', 'b1', 'b2', 'b3', 'b4'].map((id, i) => ({
        id,
        x: 3000 + i * 50,
        y: 200 + i * 90,
        width: 260,
        height: 118
      }))
      const all = [...nodes, ...second]
      const allEdges = [...edges, ...['b1', 'b2', 'b3', 'b4'].map((id) => ({ source: 'b0', target: id }))]
      const after = finalRects(all, autoLayout(all, allEdges, { grid: GRID }))
      expect(autoLayout(after, allEdges, { grid: GRID }).size, `n = ${n} : 2e passe`).toBe(0)
      const grown = [...after, { id: 'leafX', x: 6000, y: 6000, width: 260, height: 118 }]
      const moved = autoLayout(grown, [...allEdges, { source: 'hub', target: 'leafX' }], { grid: GRID })
      if (moved.size <= 1) onlyLeaf++
    }
    report('ajout d’une feuille (n = 5…60) : cas qui ne déplacent que la feuille', `${onlyLeaf}/56`)
    expect(onlyLeaf).toBeGreaterThanOrEqual(10)
  })
})

describe('racine (§6.1-7)', () => {
  it('tableau type de 84 éléments : la racine est la personne, en haut de son arbre', () => {
    const { nodes, edges } = investigationBoard84()
    const blocks = layoutLinkedBlocks(nodes, edges, { grid: GRID })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].anchorId).toBe('e000')
    const root = blocks[0].items.find((i) => i.id === 'e000')!
    expect(root.y).toBe(0)
    for (const item of blocks[0].items) if (item.id !== 'e000') expect(item.y).toBeGreaterThanOrEqual(root.y + root.h)
  })

  it('étoile : le centre est la racine', () => {
    for (const n of [3, 7, 12, 40]) {
      const { nodes, edges } = star(n)
      expect(layoutLinkedBlocks(nodes, edges, { grid: GRID })[0].anchorId).toBe('hub')
    }
  })

  it('la racine ne dépend ni des positions ni de l’ordre des entrées', () => {
    const { nodes, edges } = investigationBoard84()
    const random = rng(4242)
    const positions = nodes.map((n) => ({ x: n.x, y: n.y }))
    for (let i = positions.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[positions[i], positions[j]] = [positions[j], positions[i]]
    }
    const shuffled = nodes.map((n, i) => ({ ...n, ...positions[i] })).reverse()
    const a = layoutLinkedBlocks(nodes, edges, { grid: GRID })
    const b = layoutLinkedBlocks(shuffled, [...edges].reverse(), { grid: GRID })
    expect(b.map((blk) => blk.anchorId)).toEqual(a.map((blk) => blk.anchorId))
    expect(b).toEqual(a)
  })

  it('le pivot garde sa position calée quand rien ne le gêne', () => {
    const { nodes, edges } = star(12)
    const hub = nodes.find((n) => n.id === 'hub')!
    const p = autoLayout(nodes, edges, { grid: GRID }).get('hub') ?? hub
    expect(p).toEqual({ x: snap(hub.x), y: snap(hub.y) })
    const { nodes: n84, edges: e84 } = investigationBoard84()
    const person = n84.find((n) => n.id === 'e000')!
    const q = autoLayout(n84, e84, { grid: GRID }).get('e000') ?? person
    expect(q).toEqual({ x: snap(person.x), y: snap(person.y) })
  })
})

describe('dégagement du 1er bloc (§6.1-9, P5 atténué)', () => {
  it('benchBoard(120, s, 0.25, 0.3) : décalage du 1er bloc ≤ 2 002 px pour la graine 1354', () => {
    const shifts: Array<{ seed: number; shift: number }> = []
    for (const seed of [1354, 1, 2, 3, 4, 5]) {
      const { nodes, edges } = benchBoard(120, seed, 0.25, 0.3)
      const first = layoutLinkedBlocks(nodes, edges, { grid: GRID })[0]
      const anchor = nodes.find((n) => n.id === first.anchorId)!
      const moves = autoLayout(nodes, edges, { grid: GRID })
      const p = moves.get(anchor.id) ?? anchor
      shifts.push({ seed, shift: Math.abs(p.x - snap(anchor.x)) + Math.abs(p.y - snap(anchor.y)) })
      const linked = linkedIds(edges)
      const after = finalRects(nodes, moves)
      const rects = after.filter((r) => linked.has(r.id))
      assertNoOverlap(rects, 30)
      for (const rect of rects) for (const o of after.filter((r) => !linked.has(r.id))) expect(separated(rect, o, 60)).toBe(true)
    }
    const sorted = shifts.map((s) => s.shift).sort((a, b) => a - b)
    const median = (sorted[2] + sorted[3]) / 2
    report('P5 décalages du 1er bloc (graine: px)', `${shifts.map((s) => `${s.seed}: ${s.shift}`).join(', ')} ; médiane ${median}`)
    expect(shifts[0].shift).toBeLessThanOrEqual(2002)
  })

  it('sans obstacle, la racine du 1er bloc ne bouge pas (calée)', () => {
    for (const seed of [1354, 1, 2, 3, 4, 5]) {
      const { nodes, edges } = benchBoard(120, seed, 0, 0.3)
      const first = layoutLinkedBlocks(nodes, edges, { grid: GRID })[0]
      const anchor = nodes.find((n) => n.id === first.anchorId)!
      const p = autoLayout(nodes, edges, { grid: GRID }).get(anchor.id) ?? anchor
      expect(p, `graine ${seed}`).toEqual({ x: snap(anchor.x), y: snap(anchor.y) })
    }
  })
})

describe('point fixe : zones qui se recoupent ou s’emboîtent (§2.6, « le test de 2e passe fait foi »)', () => {
  const all = (members: LayoutRect[]): Set<string> => new Set(members.map((m) => m.id))
  type Run = (input: LayoutRect[]) => { moves: Map<string, { x: number; y: number }>; kept: number }
  const current = (ctx: ZonePartitionContext): Map<string, { x: number; y: number }> =>
    new Map(ctx.members.map((n) => [n.id, { x: n.x, y: n.y }]))
  const runners = (edges: LayoutEdge[], zones: LayoutZone[]): Record<string, Run> => ({
    liens: (input) => autoLayoutWithZones(input, edges, zones, { grid: GRID }),
    grille: (input) =>
      layoutByZones(input, zones, { grid: GRID, movable: all }, (ctx) =>
        placeBlocks({ blocks: [gridBlockOf(ctx.members)] }, null, current(ctx), {
          grid: GRID,
          obstacles: ctx.obstacles,
          anchorAt: ctx.anchorAt,
          maxRowWidth: ctx.maxRowWidth
        })
      ),
    bande: (input) =>
      layoutByZones(input, zones, { grid: GRID, movable: all }, (ctx) => {
        const ids = all(ctx.members)
        const trees = layoutLinkedBlocks(
          ctx.members,
          edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
          { grid: GRID, viewport: ctx.viewport, maxRowWidth: ctx.maxRowWidth }
        )
        const inTree = new Set(trees.flatMap((b) => b.items.map((i) => i.id)))
        const rest = ctx.members.filter((m) => !inTree.has(m.id))
        const band = rest.length > 0 ? { blocks: [gridBlockOf(rest, 'group:rest')], gap: 88 } : null
        return placeBlocks({ blocks: trees }, band, current(ctx), {
          grid: GRID,
          obstacles: ctx.obstacles,
          anchorAt: ctx.anchorAt,
          maxRowWidth: ctx.maxRowWidth
        })
      })
  })

  it('contre-exemple de la règle « centre d’un membre » (graine 262 du balayage) : 2e passe = 0', () => {
    // Zones b et c se recoupent ; n33 a son centre dans b ∩ c avant rangement, dans b seul après.
    const { nodes, edges } = randomGraph(42, 97, 262 * 7919)
    const zones: LayoutZone[] = [
      { id: 'a', x: 1141, y: 927, width: 1645, height: 1342 },
      { id: 'b', x: 1099, y: 128, width: 915, height: 549 },
      { id: 'c', x: 1417, y: 412, width: 729, height: 938 }
    ]
    const first = autoLayoutWithZones(nodes, edges, zones, { grid: GRID })
    expect(first.moves.has('n33')).toBe(true)
    const second = autoLayoutWithZones(finalRects(nodes, first.moves), edges, zones, { grid: GRID })
    expect(second.moves.size).toBe(0)
  })

  for (const kind of ['recoupées', 'emboîtées']) {
    it(`zones ${kind} : 30 graines × (liens, grille, bande) → 2e passe = 0`, () => {
      for (let seed = 1; seed <= 30; seed++) {
        const count = 40 + ((seed * 7) % 80)
        const { nodes, edges } = benchBoard(count, seed * 31, 0.25, 0.3)
        const side = Math.sqrt(count) * 420
        const r = rng(seed * 3)
        let zones: LayoutZone[]
        if (kind === 'recoupées') {
          zones = [0, 1, 2].map((k) => ({
            id: `z${k}`,
            x: Math.round(r() * side * 0.6),
            y: Math.round(r() * side * 0.6),
            width: Math.round(side * (0.2 + r() * 0.35)),
            height: Math.round(side * (0.2 + r() * 0.35))
          }))
        } else {
          const outer = { id: 'outer', x: Math.round(r() * side * 0.2), y: Math.round(r() * side * 0.2), width: Math.round(side * 0.6), height: Math.round(side * 0.6) }
          zones = [
            outer,
            { id: 'inner', x: outer.x + Math.round(outer.width * 0.3), y: outer.y + Math.round(outer.height * 0.3), width: Math.round(outer.width * 0.5), height: Math.round(outer.height * 0.5) },
            { id: 'lone', x: Math.round(side * 0.7), y: Math.round(side * 0.1), width: Math.round(side * 0.25), height: Math.round(side * 0.3) }
          ]
        }
        for (const [name, run] of Object.entries(runners(edges, zones))) {
          const first = run(nodes)
          const second = run(finalRects(nodes, first.moves))
          expect(second.moves.size, `graine ${seed}, ${name}`).toBe(0)
          expect(second.kept, `graine ${seed}, ${name}`).toBe(first.kept)
        }
      }
    })
  }
})
