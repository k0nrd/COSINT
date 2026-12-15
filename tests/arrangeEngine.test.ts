/**
 * Rangement automatique — moteur (spec §6.1 : 3, 4, 8, 10 à 15) : arbre compact
 * lisible, rapport ≤ 3:1, dégagement en 4 directions, zones (P6), membres fixes,
 * `placeBlocks`, `kept`, performances ; contrat de `layoutByZones` (§2.6).
 *
 * `ARRANGE_REPORT=1 npx vitest run tests/arrangeEngine.test.ts` affiche les mesures.
 */
import { describe, expect, it } from 'vitest'
import {
  COMPACT_CANDIDATES,
  REF_VIEWPORT,
  autoLayout,
  autoLayoutWithZones,
  ceilGrid,
  clearBlock,
  layoutByZones,
  layoutLinkedBlocks,
  placeBlocks,
  type LayoutBlock,
  type LayoutEdge,
  type LayoutRect,
  type LayoutZone,
  type Point,
  type ZonePartitionContext
} from '@/lib/autoLayout'
import { arrangeBoard } from '@/lib/arrange'
import type { ArrangeItem } from '@/lib/arrange/types'
import {
  assertNoOverlap,
  bbox,
  benchBoard,
  finalRects,
  investigationBoard84,
  rng,
  separated,
  star
} from './arrangeBoards'
import { makeItem, perfMs } from './arrangeFakeEngine'

const REPORT = typeof process !== 'undefined' && !!process.env.ARRANGE_REPORT
function report(label: string, value: unknown): void {
  if (REPORT) console.info(`[moteur] ${label} : ${typeof value === 'string' ? value : JSON.stringify(value)}`)
}

// ——— Charge de référence pour les bornes de durée (T-0034) ———
// Une borne en millisecondes dépend de la machine : 73 à 78 ms au calme sur le poste de
// développement, mais 221 à 289 ms vus quand la suite complète fait tourner une dizaine de fichiers
// de test à la fois, et 228 ms au meilleur de 9 passages en suite complète sur 12 cœurs. Le moteur
// n'avait pas changé. Le temps de calcul du processus (`process.cpuUsage`) ne sert à rien ici : sous
// Windows il avance par pas d'environ 15 ms (« 0 ms » lu pour 11 ms d'horloge).
// On mesure donc, juste à côté du moteur, une charge fixe de même nature (objets, tri, tables) :
// `referenceWork`. Sa durée au calme sur le poste de développement est `REFERENCE_CALM_MS` ; si elle
// est plus longue (machine chargée ou plus lente : intégration continue), la borne de 200 ms est
// agrandie dans la même proportion. Elle n'est jamais resserrée. Un moteur réellement plus lent
// dépasse la borne agrandie, puisque la référence ne ralentit pas avec lui.
const REFERENCE_CALM_MS = 20

function referenceWork(): number {
  const random = rng(99)
  const items = Array.from({ length: 60000 }, (_, i) => ({ id: i, x: random() * 10000, y: random() * 10000 }))
  items.sort((a, b) => a.x - b.x || a.y - b.y)
  const cells = new Map<number, number>()
  for (const item of items) {
    const key = Math.floor(item.x / 50) * 1000 + Math.floor(item.y / 50)
    cells.set(key, (cells.get(key) ?? 0) + 1)
  }
  return cells.size
}

/** Durée d'horloge d'un appel, en ms. */
function wallMs(fn: () => unknown): number {
  const start = performance.now()
  fn()
  return performance.now() - start
}

const ms = (value: number): string => `${value.toFixed(1)} ms`

const GRID = 22
/** Multiple de la grille (négatifs compris : `-44 % 22` vaut `-0`). */
const onGrid = (value: number): boolean => value % GRID === 0

/** Bloc d'un seul élément (taille = bloc). */
function single(id: string, w: number, h: number, extra: Partial<LayoutBlock> = {}): LayoutBlock {
  return { key: `group:${id}`, items: [{ id, x: 0, y: 0, w, h }], width: w, height: h, anchorId: id, ...extra }
}

describe('constantes et contrat (§3.1)', () => {
  it('REF_VIEWPORT, COMPACT_CANDIDATES et ceilGrid exportés', () => {
    expect(REF_VIEWPORT).toEqual({ width: 1600, height: 900 })
    expect(COMPACT_CANDIDATES).toEqual([Infinity, 3.2, 2.4, 1.8, 1.4, 1.1, 0.85, 0.65])
    expect(ceilGrid(23, 22)).toBe(44)
    expect(ceilGrid(44, 22)).toBe(44)
  })

  it('layoutLinkedBlocks : blocs ≥ 2 éléments, positions relatives sur la grille, isolés ignorés', () => {
    const { nodes, edges } = benchBoard(120, 9, 0.25, 0.3)
    const blocks = layoutLinkedBlocks(nodes, edges, { grid: GRID })
    expect(blocks.length).toBeGreaterThan(0)
    const seen = new Set<string>()
    for (const block of blocks) {
      expect(block.items.length).toBeGreaterThanOrEqual(2)
      expect(block.key).toMatch(/^(tree|chain):/)
      expect(block.key.endsWith(block.anchorId)).toBe(true)
      expect(onGrid(block.width)).toBe(true)
      expect(onGrid(block.height)).toBe(true)
      for (const item of block.items) {
        expect(seen.has(item.id)).toBe(false)
        seen.add(item.id)
        expect(onGrid(item.x)).toBe(true)
        expect(onGrid(item.y)).toBe(true)
        expect(onGrid(item.w)).toBe(true)
        expect(onGrid(item.h)).toBe(true)
        expect(item.x).toBeGreaterThanOrEqual(0)
        expect(item.y).toBeGreaterThanOrEqual(0)
        expect(item.x + item.w).toBeLessThanOrEqual(block.width)
        expect(item.y + item.h).toBeLessThanOrEqual(block.height)
      }
      assertNoOverlap(block.items.map((i) => ({ x: i.x, y: i.y, width: i.w, height: i.h })), 30)
    }
    // Ordre : plus d'éléments d'abord.
    for (let i = 1; i < blocks.length; i++) expect(blocks[i - 1].items.length).toBeGreaterThanOrEqual(blocks[i].items.length)
    // Les isolés n'apparaissent dans aucun bloc.
    const linked = new Set(edges.flatMap((e) => [e.source, e.target]))
    for (const id of seen) expect(linked.has(id)).toBe(true)
  })

  it('le rang fourni ordonne les enfants (colonne gauche, rangées, colonne droite)', () => {
    const { nodes, edges } = star(12)
    // Rang inverse de l'ordre des ids pour les feuilles.
    const rank = new Map<string, number>([['hub', 0]])
    nodes.forEach((n, i) => {
      if (n.id !== 'hub') rank.set(n.id, 100 - i)
    })
    const block = layoutLinkedBlocks(nodes, edges, { grid: GRID, rank })[0]
    const hub = block.items.find((i) => i.id === 'hub')!
    const leaves = block.items.filter((i) => i.id !== 'hub')
    // T-0001 (spec-links §5.3 n° 3) : star(12) donne 4 feuilles en colonne à gauche du pivot,
    // 4 en rangées dessous et 4 en colonne à droite. L'ancienne lecture (y puis x) ne suit plus
    // le rang ; l'intention reste : la lecture naturelle de l'arbre suit le rang. Lecture =
    // colonne gauche (haut → bas), puis les rangées sous le pivot (y puis x), puis colonne droite.
    // Colonne = feuilles de même x, entièrement d'un côté du pivot, la plus haute au niveau du pivot.
    const compare = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)
    const byX = new Map<number, typeof leaves>()
    for (const l of leaves) byX.set(l.x, [...(byX.get(l.x) ?? []), l])
    const column = (side: 'left' | 'right'): typeof leaves => {
      const xs = [...byX.keys()].sort(compare)
      const x = side === 'left' ? xs[0] : xs[xs.length - 1]
      const list = byX.get(x)!
      const beside = side === 'left' ? list.every((l) => l.x + l.w <= hub.x) : list.every((l) => l.x >= hub.x + hub.w)
      return beside && Math.min(...list.map((l) => l.y)) === hub.y ? [...list].sort((a, b) => compare(a.y, b.y)) : []
    }
    const left = column('left')
    const right = column('right')
    const rows = leaves
      .filter((l) => !left.includes(l) && !right.includes(l))
      .sort((a, b) => compare(a.y, b.y) || compare(a.x, b.x))
    for (const l of rows) expect(l.y).toBeGreaterThan(hub.y + hub.h)
    const reading = [...left, ...rows, ...right].map((i) => i.id)
    const byRank = [...leaves].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).map((i) => i.id)
    expect(reading).toEqual(byRank)
  })
})

describe('tableau type de 84 éléments (§6.1-3, P1)', () => {
  it('lisible à l’écran : zoom d’ajustement ≥ 0,25 (marge 0,2 comprise), rapport ≤ 3:1', () => {
    const { nodes, edges } = investigationBoard84()
    const after = finalRects(nodes, autoLayout(nodes, edges, { grid: GRID }))
    const box = bbox(after)
    const zoom = Math.min(1920 / (1.2 * box.w), 1080 / (1.2 * box.h))
    const ratio = Math.max(box.w / box.h, box.h / box.w)
    report('tableau type 84', `${box.w} × ${box.h} px, zoom ${zoom.toFixed(3)}, rapport ${ratio.toFixed(2)}`)
    expect(zoom).toBeGreaterThanOrEqual(0.25)
    expect(ratio).toBeLessThanOrEqual(3)
    assertNoOverlap(after, 30)
  })
})

describe('rapport ≤ 3:1 dès 30 éléments (§6.1-4)', () => {
  it('benchBoard(n, graine, 0, 0.3), n ∈ {30, 60, 120, 300, 500}, 3 graines ; étoile de 40', () => {
    let checked = 0
    let worst = 0
    for (const n of [30, 60, 120, 300, 500]) {
      for (const seed of [1, 2, 3]) {
        const { nodes, edges } = benchBoard(n, seed, 0, 0.3)
        for (const block of layoutLinkedBlocks(nodes, edges, { grid: GRID })) {
          if (block.items.length < 30) continue
          checked++
          const ratio = Math.max(block.width / block.height, block.height / block.width)
          worst = Math.max(worst, ratio)
          expect(ratio, `n ${n} graine ${seed} (${block.width} × ${block.height})`).toBeLessThanOrEqual(3)
        }
      }
    }
    const { nodes, edges } = star(40)
    const block = layoutLinkedBlocks(nodes, edges, { grid: GRID })[0]
    expect(Math.max(block.width / block.height, block.height / block.width)).toBeLessThanOrEqual(3)
    report('rapport ≤ 3 : composantes ≥ 30 vérifiées, pire rapport', `${checked}, ${worst.toFixed(2)}`)
    expect(checked).toBeGreaterThanOrEqual(15)
  })
})

describe('clearBlock : dégagement en 4 directions (§6.1-8, P5)', () => {
  it('égalité haut / gauche tranchée par l’ordre (bas, droite, haut, gauche)', () => {
    expect(clearBlock([{ x: 0, y: 0, width: 100, height: 100 }], [{ x: 50, y: 50, width: 100, height: 100 }], 0, 1)).toEqual({
      x: 0,
      y: -50
    })
  })

  it('obstacle à droite : part vers la gauche ou vers le bas, la plus courte distance', () => {
    const rect = [{ x: 0, y: 0, width: 100, height: 100 }]
    // Haut obstacle qui mord de 10 px sur le bord droit : gauche (10) bat bas (500), droite (490), haut (600).
    expect(clearBlock(rect, [{ x: 90, y: -500, width: 400, height: 1000 }], 0, 1)).toEqual({ x: -10, y: 0 })
    // Large obstacle en haut à droite qui mord de 10 px sur le haut : bas (10) bat gauche (40).
    expect(clearBlock(rect, [{ x: 60, y: -300, width: 2000, height: 310 }], 0, 1)).toEqual({ x: 0, y: 10 })
  })

  it('bloc déjà libre → (0, 0) ; marge et grille respectées', () => {
    const rect = [{ x: 0, y: 0, width: 100, height: 100 }]
    expect(clearBlock(rect, [{ x: 200, y: 200, width: 50, height: 50 }], 60, 22)).toEqual({ x: 0, y: 0 })
    expect(clearBlock(rect, [], 60, 22)).toEqual({ x: 0, y: 0 })
    // À 40 px d'un obstacle, marge 60 : il faut 20 px de plus, arrondis à la grille de 22.
    const shift = clearBlock(rect, [{ x: 140, y: -1000, width: 50, height: 3000 }], 60, 22)
    expect(shift).toEqual({ x: -22, y: 0 })
  })

  it('enchaîne les obstacles dans une direction et choisit la plus courte au total', () => {
    const rect = [{ x: 0, y: 0, width: 100, height: 100 }]
    // Bas : 150 puis bute sur un 2e obstacle → 260 ; droite et gauche : 600 (murs) ; haut : 50 puis 500.
    const obstacles = [
      { x: 0, y: 50, width: 100, height: 100 },
      { x: 0, y: 160, width: 100, height: 100 },
      { x: 100, y: -2000, width: 500, height: 4000 },
      { x: -500, y: -2000, width: 500, height: 4000 },
      { x: 0, y: -400, width: 100, height: 360 }
    ]
    const shift = clearBlock(rect, obstacles, 0, 1)
    const moved = { x: shift.x, y: shift.y, width: 100, height: 100 }
    for (const o of obstacles) expect(separated(moved, o, 0)).toBe(true)
    expect(shift).toEqual({ x: 0, y: 260 })
  })

  it('le bloc dégagé ne touche plus aucun obstacle (200 obstacles aléatoires)', () => {
    const random = rng(77)
    for (let k = 0; k < 20; k++) {
      const obstacles = Array.from({ length: 200 }, () => ({
        x: Math.round(random() * 6000),
        y: Math.round(random() * 6000),
        width: 100 + Math.round(random() * 300),
        height: 60 + Math.round(random() * 200)
      }))
      const rects = Array.from({ length: 12 }, (_, i) => ({ x: 2000 + (i % 4) * 330, y: 2000 + Math.floor(i / 4) * 200, width: 264, height: 132 }))
      const shift = clearBlock(rects, obstacles, 60, 22)
      expect(onGrid(shift.x)).toBe(true)
      expect(onGrid(shift.y)).toBe(true)
      expect(shift.x === 0 || shift.y === 0).toBe(true)
      for (const r of rects) {
        const moved = { ...r, x: r.x + shift.x, y: r.y + shift.y }
        for (const o of obstacles) expect(separated(moved, o, 60)).toBe(true)
      }
    }
  })
})

describe('placeBlocks (§6.1-13)', () => {
  const current = (blocks: LayoutBlock[], at: Point = { x: 0, y: 0 }): Map<string, Point> =>
    new Map(blocks.flatMap((b) => b.items.map((i) => [i.id, at] as [string, Point])))

  it('bande à droite quand la réunion est plus proche de 16:10', () => {
    const primary = [single('p', 990, 990)]
    const side = [single('s', 396, 990)]
    const out = placeBlocks({ blocks: primary }, { blocks: side }, current([...primary, ...side]), { grid: GRID })
    expect(out.get('p')).toEqual({ x: 0, y: 0 })
    expect(out.get('s')).toEqual({ x: ceilGrid(990 + 160, GRID), y: 0 })
  })

  it('bande dessous quand c’est plus proche de 16:10', () => {
    const primary = [single('p', 1980, 506)]
    const side = [single('s', 1496, 308)]
    const out = placeBlocks({ blocks: primary }, { blocks: side }, current([...primary, ...side]), { grid: GRID })
    expect(out.get('p')).toEqual({ x: 0, y: 0 })
    expect(out.get('s')).toEqual({ x: 0, y: ceilGrid(506 + 160, GRID) })
  })

  it('maxRowWidth : la bande ne dépasse pas, elle passe dessous', () => {
    const primary = [single('p', 990, 990)]
    const side = [single('s', 396, 990)]
    const out = placeBlocks({ blocks: primary }, { blocks: side }, current([...primary, ...side]), {
      grid: GRID,
      maxRowWidth: 1200
    })
    expect(out.get('s')).toEqual({ x: 0, y: ceilGrid(990 + 160, GRID) })
  })

  it('région principale vide : la bande devient la région principale', () => {
    const side = [single('a', 220, 110), single('b', 220, 110)]
    const out = placeBlocks({ blocks: [] }, { blocks: side, gap: 88 }, new Map([['a', { x: 440, y: 220 }]]), { grid: GRID })
    expect(out.get('a')).toEqual({ x: 440, y: 220 })
    expect(out.get('b')).toEqual({ x: 440 + ceilGrid(220 + 88, GRID), y: 220 })
  })

  it('newRow commence une nouvelle rangée', () => {
    const blocks = [single('a', 220, 110), single('b', 220, 110, { newRow: true }), single('c', 220, 110)]
    const out = placeBlocks({ blocks, gap: 88, maxRowWidth: Infinity }, null, current(blocks), { grid: GRID })
    expect(out.get('a')).toEqual({ x: 0, y: 0 })
    expect(out.get('b')).toEqual({ x: 0, y: ceilGrid(110 + 88, GRID) })
    expect(out.get('c')).toEqual({ x: ceilGrid(220 + 88, GRID), y: ceilGrid(110 + 88, GRID) })
  })

  it('maxPerRow 12 : le 13e bloc passe à la 2e rangée', () => {
    const blocks = Array.from({ length: 13 }, (_, i) => single(`b${String(i).padStart(2, '0')}`, 88, 88))
    const out = placeBlocks({ blocks, gap: 132, maxRowWidth: Infinity, maxPerRow: 12 }, null, current(blocks), { grid: GRID })
    const ys = blocks.map((b) => out.get(b.items[0].id)!.y)
    expect(new Set(ys.slice(0, 12)).size).toBe(1)
    expect(ys[12]).toBeGreaterThan(ys[0])
    expect(out.get('b12')!.x).toBe(0)
    expect(out.get('b11')!.x).toBe(11 * ceilGrid(88 + 132, GRID))
  })

  it('anchorAt : coin du 1er bloc exact (calé au-dessus sur la grille)', () => {
    const blocks = [single('a', 220, 110), single('b', 220, 110)]
    const out = placeBlocks({ blocks }, null, current(blocks, { x: 5000, y: 5000 }), {
      grid: GRID,
      anchorAt: { x: 23.5, y: 50 }
    })
    expect(out.get('a')).toEqual({ x: 44, y: 66 })
  })

  it('l’ancre garde sa place (calée) ; les autres blocs suivent la position FINALE du 1er', () => {
    const tree: LayoutBlock = {
      key: 'tree:r',
      items: [
        { id: 'c1', x: 0, y: 176, w: 220, h: 110 },
        { id: 'r', x: 154, y: 0, w: 220, h: 132 },
        { id: 'c2', x: 286, y: 176, w: 220, h: 110 }
      ],
      width: 506,
      height: 286,
      anchorId: 'r'
    }
    const other = single('o', 220, 110)
    const at = new Map<string, Point>([['r', { x: 1003, y: 497 }]])
    const free = placeBlocks({ blocks: [tree, other] }, null, at, { grid: GRID })
    expect(free.get('r')).toEqual({ x: 1012, y: 506 })
    // Un obstacle sous l'ancre la déplace ; le 2e bloc suit la position finale du 1er.
    const blocked = placeBlocks({ blocks: [tree, other] }, null, at, {
      grid: GRID,
      obstacles: [{ x: 1000, y: 480, width: 50, height: 50 }]
    })
    const dx = blocked.get('r')!.x - free.get('r')!.x
    const dy = blocked.get('r')!.y - free.get('r')!.y
    expect(dx !== 0 || dy !== 0).toBe(true)
    expect(blocked.get('o')).toEqual({ x: free.get('o')!.x + dx, y: free.get('o')!.y + dy })
  })

  it('aucune position hors grille, aucun chevauchement entre blocs ni avec les obstacles (marge 60)', () => {
    const random = rng(2026)
    for (let k = 0; k < 20; k++) {
      const make = (prefix: string, count: number): LayoutBlock[] =>
        Array.from({ length: count }, (_, i) => {
          const w = ceilGrid(100 + random() * 500, GRID)
          const h = ceilGrid(60 + random() * 400, GRID)
          return single(`${prefix}${i}`, w, h, { newRow: random() < 0.15 })
        })
      const primary = make('p', 1 + Math.floor(random() * 8))
      const side = make('s', Math.floor(random() * 10))
      const obstacles = Array.from({ length: 30 }, () => ({
        x: Math.round(random() * 5000),
        y: Math.round(random() * 5000),
        width: 100 + Math.round(random() * 300),
        height: 60 + Math.round(random() * 200)
      }))
      const at = new Map<string, Point>([['p0', { x: Math.round(random() * 4000), y: Math.round(random() * 4000) }]])
      const out = placeBlocks({ blocks: primary }, { blocks: side, gap: 88 }, at, { grid: GRID, obstacles })
      const rects = [...primary, ...side].map((b) => ({ ...out.get(b.items[0].id)!, width: b.width, height: b.height }))
      expect(rects).toHaveLength(primary.length + side.length)
      for (const r of rects) {
        expect(onGrid(r.x)).toBe(true)
        expect(onGrid(r.y)).toBe(true)
        for (const o of obstacles) expect(separated(r, o, 60)).toBe(true)
      }
      assertNoOverlap(rects, 60)
    }
  })

  it('région ordonnée : un obstacle sur le chemin ne casse ni la rangée ni l’ordre en x (ALGO-2)', () => {
    // b (352..572) touche l'obstacle ; le plus court serait de monter de 286 px. En région
    // ordonnée, b ne part que vers la droite et c, d suivent, toujours sur la même rangée.
    const blocks = ['a', 'b', 'c', 'd'].map((id) => single(id, 220, 110))
    const obstacles = [{ x: 300, y: -100, width: 300, height: 400 }]
    const region = { blocks, gap: 132, maxRowWidth: Infinity, maxPerRow: 12 }
    const loose = placeBlocks(region, null, current(blocks), { grid: GRID, obstacles })
    expect(loose.get('b')!.y).not.toBe(0) // sans ordre : b quitte la rangée (constat de revue)
    const out = placeBlocks({ ...region, ordered: true }, null, current(blocks), { grid: GRID, obstacles })
    expect(out.get('a')).toEqual({ x: 0, y: 0 }) // l'ancre garde sa place
    const xs = blocks.map((b) => out.get(b.items[0].id)!.x)
    for (const b of blocks) expect(out.get(b.items[0].id)!.y, b.key).toBe(0)
    for (let i = 1; i < xs.length; i++) expect(xs[i] - (xs[i - 1] + 220), `écart ${i}`).toBeGreaterThanOrEqual(132)
    const rects = blocks.map((b) => ({ ...out.get(b.items[0].id)!, width: 220, height: 110 }))
    for (const r of rects) expect(separated(r, obstacles[0], 60)).toBe(true)
    // Point fixe : relancé depuis le résultat, rien ne bouge.
    const again = placeBlocks({ ...region, ordered: true }, null, out, { grid: GRID, obstacles })
    expect([...again.entries()]).toEqual([...out.entries()])
  })

  it('région ordonnée : la bande suit son 1er bloc, chaque rangée garde son ordre ; 200 tirages sans chevauchement', () => {
    const random = rng(4242)
    for (let k = 0; k < 200; k++) {
      const primary = [single('p0', ceilGrid(200 + random() * 600, GRID), ceilGrid(100 + random() * 400, GRID))]
      const side = Array.from({ length: 2 + Math.floor(random() * 10) }, (_, i) =>
        single(`s${String(i).padStart(2, '0')}`, ceilGrid(100 + random() * 400, GRID), ceilGrid(60 + random() * 300, GRID), {
          newRow: random() < 0.2
        })
      )
      const obstacles = Array.from({ length: 12 }, () => ({
        x: Math.round(random() * 4000) - 500,
        y: Math.round(random() * 3000) - 500,
        width: 100 + Math.round(random() * 900),
        height: 60 + Math.round(random() * 900)
      }))
      const at = new Map<string, Point>([['p0', { x: Math.round(random() * 2000), y: Math.round(random() * 2000) }]])
      const band = { blocks: side, gap: 88, ordered: true }
      const out = placeBlocks({ blocks: primary }, band, at, { grid: GRID, obstacles })
      const rects = [...primary, ...side].map((b) => ({ id: b.key, ...out.get(b.items[0].id)!, width: b.width, height: b.height }))
      for (const r of rects) for (const o of obstacles) expect(separated(r, o, 60), `tirage ${k} ${r.id}`).toBe(true)
      assertNoOverlap(rects, 60)
      // Dans la bande : deux blocs consécutifs sont soit sur la même rangée (même y, x croissant),
      // soit le second commence une rangée plus bas.
      for (let i = 1; i < side.length; i++) {
        const a = out.get(side[i - 1].items[0].id)!
        const b = out.get(side[i].items[0].id)!
        if (b.y === a.y) expect(b.x, `tirage ${k} bloc ${i}`).toBeGreaterThan(a.x)
        else expect(b.y, `tirage ${k} bloc ${i}`).toBeGreaterThan(a.y)
      }
      const again = placeBlocks({ blocks: primary }, band, out, { grid: GRID, obstacles })
      expect([...again.entries()], `tirage ${k} : 2e passe`).toEqual([...out.entries()])
    }
  })
})

describe('zones (§6.1-10 à 12, 14, P6)', () => {
  /** Étoile de 6 éléments 260 × 118 (pivot + 5 feuilles), comme check9 de la revue. */
  function star6(): { nodes: LayoutRect[]; edges: Array<{ source: string; target: string }> } {
    const nodes: LayoutRect[] = [{ id: 'hub', x: 100, y: 100, width: 260, height: 118 }]
    const edges: Array<{ source: string; target: string }> = []
    for (let i = 0; i < 5; i++) {
      nodes.push({ id: `l${i}`, x: 60 + (i % 2) * 300, y: 250 + Math.floor(i / 2) * 80, width: 260, height: 118 })
      edges.push({ source: 'hub', target: `l${i}` })
    }
    return { nodes, edges }
  }
  const centerIn = (r: LayoutRect, z: LayoutZone): boolean =>
    r.x + r.width / 2 >= z.x && r.x + r.width / 2 <= z.x + z.width && r.y + r.height / 2 >= z.y && r.y + r.height / 2 <= z.y + z.height

  it('zone 700 × 560 : l’étoile de 6 est rangée (grille ajustée), chaque centre reste dans la zone', () => {
    const zone = { id: 'z', x: 0, y: 0, width: 700, height: 560 }
    const { nodes, edges } = star6()
    const { moves, kept } = autoLayoutWithZones(nodes, edges, [zone], { grid: GRID })
    expect(kept).toBe(0)
    expect(moves.size).toBeGreaterThan(0)
    const after = finalRects(nodes, moves)
    for (const r of after) expect(centerIn(r, zone), r.id).toBe(true)
    assertNoOverlap(after, 30)
    // 2e passe : rien ne bouge.
    expect(autoLayoutWithZones(after, edges, [zone], { grid: GRID }).moves.size).toBe(0)
  })

  it('zone 300 × 300 : groupe retenu, kept = nombre de membres mobiles (§6.1-14)', () => {
    const tiny = { id: 'z2', x: 0, y: 0, width: 300, height: 300 }
    const nodes: LayoutRect[] = [
      { id: 'a', x: 10, y: 10, width: 200, height: 80 },
      { id: 'b', x: 10, y: 200, width: 200, height: 80 },
      { id: 'c', x: 50, y: 120, width: 200, height: 80 }
    ]
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' }
    ]
    const { moves, kept } = autoLayoutWithZones(nodes, edges, [tiny])
    expect(moves.size).toBe(0)
    expect(kept).toBe(3)
    // Un membre sans lien interne n'est pas compté (il n'est pas mobile).
    const withLonely = autoLayoutWithZones([...nodes, { id: 'd', x: 200, y: 200, width: 50, height: 50 }], edges, [tiny])
    expect(withLonely.kept).toBe(3)
  })

  for (const zone of [
    { id: 'z', x: 0, y: 0, width: 700, height: 1100 },
    { id: 'z', x: 0, y: 0, width: 1000, height: 700 }
  ]) {
    it(`zone ${zone.width} × ${zone.height} : la forme d’arbre est gardée (enfants dessous ou en colonne à côté) et tient dans la largeur intérieure (§6.1-11)`, () => {
      const { nodes, edges } = star6()
      const { moves, kept } = autoLayoutWithZones(nodes, edges, [zone], { grid: GRID })
      expect(kept).toBe(0)
      const after = finalRects(nodes, moves)
      const hub = after.find((r) => r.id === 'hub')!
      for (const r of after) {
        // T-0001 (spec-links §5.3 n° 4) : dans la zone 1000 × 700, l0 et l1 sont en colonne à
        // gauche du pivot, l3 et l4 à droite. L'ancienne assertion « chaque enfant sous le pivot »
        // tombe ; l'intention reste : un arbre, chaque enfant sous le pivot ou à côté de lui
        // (pas plus haut que lui, entièrement à gauche ou à droite à 60 px).
        if (r.id !== 'hub') {
          const below = r.y > hub.y + hub.height
          const beside = r.y >= hub.y && (r.x + r.width <= hub.x - 60 || r.x >= hub.x + hub.width + 60)
          expect(below || beside, r.id).toBe(true)
        }
        expect(r.x).toBeGreaterThanOrEqual(zone.x + 22)
        expect(r.x + ceilGrid(r.width, GRID)).toBeLessThanOrEqual(zone.x + zone.width - 22)
        expect(centerIn(r, zone)).toBe(true)
      }
      // Rangé à partir du coin intérieur de la zone.
      expect(Math.min(...after.map((r) => r.y))).toBe(44)
      assertNoOverlap(after, 30)
      // 2e passe : rien ne bouge.
      expect(autoLayoutWithZones(after, edges, [zone], { grid: GRID }).moves.size).toBe(0)
    })
  }

  it('membres sans lien interne d’une zone : jamais déplacés, jamais recouverts, 2e passe = 0 (§6.1-12)', () => {
    const zone = { id: 'z', x: 0, y: 0, width: 700, height: 900 }
    const { nodes, edges } = star6()
    const fixed: LayoutRect[] = [
      { id: 'i1', x: 40, y: 640, width: 260, height: 118 },
      { id: 'i2', x: 380, y: 640, width: 260, height: 118 }
    ]
    const all = [...nodes, ...fixed]
    const first = autoLayoutWithZones(all, edges, [zone], { grid: GRID })
    expect(first.kept).toBe(0)
    expect(first.moves.has('i1')).toBe(false)
    expect(first.moves.has('i2')).toBe(false)
    const after = finalRects(all, first.moves)
    // L'arbre ne tient pas à cause des 2 membres fixes : grille de repli 2 × 3 au coin intérieur.
    const arranged = after.filter((r) => !r.id.startsWith('i'))
    expect(new Set(arranged.map((r) => r.x))).toEqual(new Set([22, 22 + ceilGrid(264 + 60, GRID)]))
    expect(new Set(arranged.map((r) => r.y)).size).toBe(3)
    for (const r of arranged) {
      expect(centerIn(r, zone)).toBe(true)
      for (const f of fixed) expect(separated(r, f, 60)).toBe(true)
    }
    assertNoOverlap(arranged, 30)
    const second = autoLayoutWithZones(after, edges, [zone], { grid: GRID })
    expect(second.moves.size).toBe(0)
    expect(second.kept).toBe(0)
  })

  /** Zone 1100 × 800 avec une sous-zone 300 × 200 dans son coin, et une étoile de `leaves` feuilles. */
  function nestedStar(leaves: number): {
    nodes: LayoutRect[]
    edges: Array<{ source: string; target: string }>
    outer: LayoutZone
    small: LayoutZone
  } {
    const outer = { id: 'outer', x: 0, y: 0, width: 1100, height: 800 }
    const small = { id: 'small', x: 60, y: 60, width: 300, height: 200 }
    const nodes: LayoutRect[] = [{ id: 'hub', x: 500, y: 400, width: 260, height: 118 }]
    const edges: Array<{ source: string; target: string }> = []
    for (let i = 0; i < leaves; i++) {
      nodes.push({ id: `l${i}`, x: 420 + (i % 2) * 300, y: 550 + Math.floor(i / 2) * 60, width: 260, height: 118 })
      edges.push({ source: 'hub', target: `l${i}` })
    }
    return { nodes, edges, outer, small }
  }

  it('grille de repli : contourne une zone imbriquée au lieu de retenir la partition', () => {
    // T-0001 (spec-links §5.3 n° 5) : avec 5 feuilles, l'arbre (colonnes à côté du pivot, plus
    // étroit qu'avant) tient dans la zone : la grille de repli n'est plus appelée. Pour garder
    // l'intention de ce test (la grille de repli contourne la sous-zone), l'étoile a 6 feuilles ;
    // le cas à 5 feuilles est vérifié par le test suivant.
    const { nodes, edges, outer, small } = nestedStar(6)
    const first = autoLayoutWithZones(nodes, edges, [outer, small], { grid: GRID })
    expect(first.kept).toBe(0)
    const after = finalRects(nodes, first.moves)
    for (const r of after) {
      expect(centerIn(r, outer), r.id).toBe(true)
      expect(centerIn(r, small), r.id).toBe(false)
      expect(separated({ ...r, width: ceilGrid(r.width, GRID), height: ceilGrid(r.height, GRID) }, small, 60), r.id).toBe(true)
    }
    // Cellules sautées : le 1er élément (rang) prend la 1re cellule libre de la 1re rangée.
    expect(after.find((r) => r.id === 'hub')).toMatchObject({ x: 22 + 2 * ceilGrid(264 + 60, GRID), y: 44 })
    assertNoOverlap(after, 30)
    expect(autoLayoutWithZones(after, edges, [outer, small], { grid: GRID }).moves.size).toBe(0)
  })

  it('étoile de 5 dans la même zone : l’arbre tient, cadre et sous-zone respectés, 2e passe = 0', () => {
    const { nodes, edges, outer, small } = nestedStar(5)
    const first = autoLayoutWithZones(nodes, edges, [outer, small], { grid: GRID })
    expect(first.kept).toBe(0)
    const after = finalRects(nodes, first.moves)
    const hub = after.find((r) => r.id === 'hub')!
    for (const r of after) {
      expect(centerIn(r, outer), r.id).toBe(true)
      expect(centerIn(r, small), r.id).toBe(false)
      expect(separated({ ...r, width: ceilGrid(r.width, GRID), height: ceilGrid(r.height, GRID) }, small, 60), r.id).toBe(true)
      // Forme d'arbre : chaque feuille sous le pivot ou en colonne à côté de lui.
      if (r.id !== 'hub') {
        const below = r.y > hub.y + hub.height
        const beside = r.y >= hub.y && (r.x + r.width <= hub.x - 60 || r.x >= hub.x + hub.width + 60)
        expect(below || beside, r.id).toBe(true)
      }
    }
    assertNoOverlap(after, 30)
    expect(autoLayoutWithZones(after, edges, [outer, small], { grid: GRID }).moves.size).toBe(0)
  })

  it('gerbe plus large que la zone (étoile de 7, zone 1844 × 1200) : grille de repli, aucun membre hors du cadre (ALGO-1)', () => {
    const zone = { id: 'zone', x: 0, y: 0, width: 1844, height: 1200 }
    const nodes: LayoutRect[] = [{ id: 'h0', x: 100, y: 100, width: 264, height: 100 }]
    const edges: Array<{ source: string; target: string }> = []
    for (let k = 1; k <= 7; k++) {
      nodes.push({ id: `l${k}`, x: 100 + (k % 4) * 300, y: 400 + Math.floor(k / 4) * 200, width: 264, height: 100 })
      edges.push({ source: 'h0', target: `l${k}` })
    }
    const first = autoLayoutWithZones(nodes, edges, [zone], { grid: GRID })
    expect(first.kept).toBe(0)
    expect(first.moves.size).toBe(8)
    const after = finalRects(nodes, first.moves)
    for (const r of after) {
      expect(r.x, r.id).toBeGreaterThanOrEqual(zone.x)
      expect(r.y, r.id).toBeGreaterThanOrEqual(zone.y)
      expect(r.x + ceilGrid(r.width, GRID), r.id).toBeLessThanOrEqual(zone.x + zone.width)
      expect(r.y + ceilGrid(r.height, GRID), r.id).toBeLessThanOrEqual(zone.y + zone.height)
    }
    assertNoOverlap(after, 30)
    expect(autoLayoutWithZones(after, edges, [zone], { grid: GRID }).moves.size).toBe(0)
  })

  it('un élément hors zone n’entre jamais dans une zone ; un membre ne sort jamais de la sienne', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { nodes, edges } = benchBoard(120, seed, 0.25, 0.3)
      const side = Math.sqrt(120) * 420
      const zones = [
        { id: 'z1', x: side * 0.05, y: side * 0.05, width: side * 0.4, height: side * 0.4 },
        { id: 'z2', x: side * 0.55, y: side * 0.5, width: side * 0.4, height: side * 0.45 }
      ]
      const owner = (r: LayoutRect): string => zones.find((z) => centerIn(r, z))?.id ?? ''
      const first = autoLayoutWithZones(nodes, edges, zones, { grid: GRID })
      const after = finalRects(nodes, first.moves)
      for (const r of after) expect(owner(r), `graine ${seed} ${r.id}`).toBe(owner(nodes.find((n) => n.id === r.id)!))
      expect(autoLayoutWithZones(after, edges, zones, { grid: GRID }).moves.size, `graine ${seed}`).toBe(0)
    }
  })
})

describe('layoutByZones : contrat (§2.6)', () => {
  const zone: LayoutZone = { id: 'z', x: 0, y: 0, width: 1000, height: 1000 }
  const nodes = [
    { id: 'in-b', x: 100, y: 100, width: 100, height: 50 },
    { id: 'in-a', x: 300, y: 300, width: 100, height: 50 },
    { id: 'out-mobile', x: 2000, y: 0, width: 100, height: 50 },
    { id: 'out-fixed', x: 2400, y: 0, width: 100, height: 50 }
  ]

  it('partitions dans l’ordre (zones puis hors zone), membres par rang, coin et largeur intérieurs, obstacles « rangés ou fixes »', () => {
    const calls: ZonePartitionContext[] = []
    const rank = new Map([
      ['in-a', 0],
      ['in-b', 1],
      ['out-mobile', 2],
      ['out-fixed', 3]
    ])
    const result = layoutByZones(
      nodes,
      [zone],
      { grid: GRID, rank, movable: (members) => new Set(members.filter((m) => m.id !== 'out-fixed').map((m) => m.id)) },
      (ctx) => {
        calls.push(ctx)
        if (ctx.key === 'z') return new Map([['in-a', { x: 22, y: 44 }]])
        return new Map([
          ['out-mobile', { x: 2200, y: 0 }],
          // Membre non mobile : la position est ignorée.
          ['out-fixed', { x: 9999, y: 9999 }]
        ])
      }
    )
    expect(calls.map((c) => c.key)).toEqual(['z', ''])
    const [inZone, outside] = calls
    expect(inZone.zone).toEqual(zone)
    expect(inZone.members.map((m) => m.id)).toEqual(['in-a', 'in-b'])
    expect(inZone.anchorAt).toEqual({ x: 22, y: 44 })
    expect(inZone.maxRowWidth).toBe(956)
    expect(inZone.viewport).toEqual({ width: 956, height: 934 })
    // Le membre mobile d'une partition pas encore rangée n'est PAS un obstacle ; le fixe l'est.
    expect(inZone.obstacles).toContainEqual({ x: 2400, y: 0, width: 110, height: 66 })
    expect(inZone.obstacles).not.toContainEqual({ x: 2000, y: 0, width: 110, height: 66 })
    // Hors zone : la zone est un obstacle, les membres déjà rangés aussi (position nouvelle).
    expect(outside.zone).toBeNull()
    expect(outside.anchorAt).toBeUndefined()
    expect(outside.obstacles).toContainEqual({ x: 0, y: 0, width: 1000, height: 1000 })
    expect(outside.obstacles).toContainEqual({ x: 22, y: 44, width: 110, height: 66 })
    expect(outside.obstacles).toContainEqual({ x: 100, y: 100, width: 110, height: 66 })
    expect([...result.moves.entries()]).toEqual([
      ['in-a', { x: 22, y: 44 }],
      ['out-mobile', { x: 2200, y: 0 }]
    ])
    expect(result.kept).toBe(0)
  })

  it('étape 1 refusée dès qu’un membre déplacé sort du CADRE de la zone (centre dedans) : grille de repli (ALGO-1)', () => {
    const members = [
      { id: 'in-a', x: 100, y: 100, width: 100, height: 50 },
      { id: 'in-b', x: 300, y: 300, width: 100, height: 50 }
    ]
    const rank = new Map([
      ['in-a', 0],
      ['in-b', 1]
    ])
    for (const [label, attempt] of [
      // Centre (taille stockée 100 × 50) dans la zone, rectangle q() 110 × 66 qui en sort.
      ['à droite', { x: 924, y: 44 }], // centre x = 974 ; bord droit 1034 > 1000
      ['à gauche', { x: -44, y: 44 }], // centre x = 6 ; bord gauche -44 < 0
      ['en bas', { x: 22, y: 968 }], // centre y = 993 ; bas 1034 > 1000
      ['en haut', { x: 22, y: -22 }] // centre y = 3 ; haut -22 < 0
    ] as Array<[string, Point]>) {
      const result = layoutByZones(members, [zone], { grid: GRID, rank }, () =>
        new Map([
          ['in-a', { x: 22, y: 44 }],
          ['in-b', attempt]
        ])
      )
      expect(result.kept, label).toBe(0)
      // Grille de repli : cellules de ceilGrid(110 + 60) à partir du coin intérieur.
      expect([...result.moves.entries()], label).toEqual([
        ['in-a', { x: 22, y: 44 }],
        ['in-b', { x: 22 + ceilGrid(110 + 60, GRID), y: 44 }]
      ])
    }
  })

  it('un membre qui changerait de zone retient sa partition ; les tours reprennent avec elle en obstacle', () => {
    const seen: Array<{ key: string; obstacles: number }> = []
    const result = layoutByZones(nodes, [zone], { grid: GRID }, (ctx) => {
      seen.push({ key: ctx.key, obstacles: ctx.obstacles.length })
      // Hors zone : on tente d'entrer dans la zone → retenue.
      if (ctx.key === '') return new Map([['out-mobile', { x: 500, y: 500 }]])
      return new Map()
    })
    expect(result.moves.size).toBe(0)
    expect(result.kept).toBe(2)
    // 2 tours : le 2e ne rappelle pas la partition retenue.
    expect(seen.map((s) => s.key)).toEqual(['z', '', 'z'])
    // Au 2e tour, les membres de la partition retenue sont des obstacles de la zone.
    expect(seen[2].obstacles).toBe(seen[0].obstacles + 2)
  })
})

describe('budget d’estimation des arbres (T-0001, spec-links §1.1.G)', () => {
  it('composantes estimées par taille décroissante, 150 éléments au plus chacune, 240 en tout (couplage assumé)', () => {
    // Deux copies P et Q du tableau type de 84 éléments, et un arbre B de 150 ou 151 éléments,
    // rangés par un seul appel. B = 150 est estimé d'abord (le plus gros), puis P (84) ; il reste
    // 6 : Q est rangé de façon classique. B = 151 dépasse 150 : il n'est pas estimé, P et Q le sont.
    const copy = (prefix: string): { nodes: LayoutRect[]; edges: LayoutEdge[] } => {
      const board = investigationBoard84()
      return {
        nodes: board.nodes.map((r) => ({ ...r, id: prefix + r.id })),
        edges: board.edges.map((e) => ({ source: prefix + e.source, target: prefix + e.target }))
      }
    }
    const tree = (count: number): { nodes: LayoutRect[]; edges: LayoutEdge[] } => {
      const random = rng(9)
      const nodes: LayoutRect[] = []
      const edges: LayoutEdge[] = []
      for (let i = 0; i < count; i++) {
        nodes.push({
          id: `B${String(i).padStart(3, '0')}`,
          x: Math.round(random() * 3000),
          y: Math.round(random() * 3000),
          width: 200 + Math.round(random() * 100),
          height: 80 + Math.round(random() * 80)
        })
      }
      for (let i = 1; i < count; i++) edges.push({ source: nodes[Math.floor(random() * Math.min(i, 4))].id, target: nodes[i].id })
      return { nodes, edges }
    }
    const P = copy('P')
    const Q = copy('Q')
    /** Forme relative du bloc dont l'ancre commence par `prefix` (ids sans le préfixe). */
    const shape = (blocks: LayoutBlock[], prefix: string): string =>
      JSON.stringify(blocks.find((b) => b.anchorId.startsWith(prefix))!.items.map((i) => [i.id.slice(1), i.x, i.y]))
    const estimated = shape(layoutLinkedBlocks(Q.nodes, Q.edges, { grid: GRID }), 'Q')
    const classic = shape(layoutLinkedBlocks(Q.nodes, Q.edges, { grid: GRID, evalBudget: { left: 0 } }), 'Q')
    expect(estimated).not.toBe(classic)
    for (const [count, expectedQ] of [
      [150, classic],
      [151, estimated]
    ] as const) {
      const B = tree(count)
      const blocks = layoutLinkedBlocks([...P.nodes, ...Q.nodes, ...B.nodes], [...P.edges, ...Q.edges, ...B.edges], { grid: GRID })
      expect(shape(blocks, 'P'), `B = ${count}`).toBe(estimated)
      expect(shape(blocks, 'Q'), `B = ${count}`).toBe(expectedQ)
    }
  })

  it('layoutByZones : un seul compteur par rangement, partagé dans l’ordre des partitions', () => {
    const zones: LayoutZone[] = [
      { id: 'grande', x: 0, y: 0, width: 3000, height: 3000 },
      { id: 'petite', x: 4000, y: 0, width: 2000, height: 2000 }
    ]
    const nodes: LayoutRect[] = []
    const edges: LayoutEdge[] = []
    /** Un pivot et `leaves` feuilles. */
    const starAt = (prefix: string, ox: number, oy: number, leaves: number): void => {
      nodes.push({ id: `${prefix}hub`, x: ox, y: oy, width: 200, height: 80 })
      for (let i = 0; i < leaves; i++) {
        nodes.push({ id: `${prefix}l${i}`, x: ox + (i % 5) * 220, y: oy + 100 + Math.floor(i / 5) * 100, width: 200, height: 80 })
        edges.push({ source: `${prefix}hub`, target: `${prefix}l${i}` })
      }
    }
    starAt('G', 100, 100, 9)
    starAt('P', 4100, 100, 19)
    starAt('H', 8000, 100, 29)
    const seen: Array<[string, number | undefined]> = []
    const budgets = new Set<unknown>()
    layoutByZones(nodes, zones, { grid: GRID }, (ctx) => {
      seen.push([ctx.key, ctx.evalBudget?.left])
      budgets.add(ctx.evalBudget)
      const ids = new Set(ctx.members.map((m) => m.id))
      layoutLinkedBlocks(ctx.members, edges.filter((e) => ids.has(e.source) && ids.has(e.target)), {
        grid: GRID,
        evalBudget: ctx.evalBudget
      })
      return new Map()
    })
    // Zones intérieures d'abord (aire croissante), hors zone en dernier ; 240 au départ,
    // puis 20 (pivot et 19 feuilles) et 10 (pivot et 9 feuilles) consommés.
    expect(seen).toEqual([
      ['petite', 240],
      ['grande', 220],
      ['', 210]
    ])
    expect(budgets.size).toBe(1)
  })
})

describe('performances (§6.1-15)', () => {
  it('benchBoard(2000) + 3 zones + 200 obstacles via autoLayoutWithZones < 200 ms', () => {
    const b = benchBoard(2000, 7, 0.25, 0.3)
    let x1 = 0
    let y1 = 0
    for (const n of b.nodes) {
      x1 = Math.max(x1, n.x + n.width)
      y1 = Math.max(y1, n.y + n.height)
    }
    const zones = [
      { id: 'z1', x: 0, y: 0, width: x1 / 3, height: y1 / 3 },
      { id: 'z2', x: x1 / 2, y: y1 / 2, width: x1 / 3, height: y1 / 3 },
      { id: 'z3', x: x1 * 0.1, y: y1 * 0.6, width: x1 / 4, height: y1 / 4 }
    ]
    const random = rng(5)
    const obstacles = Array.from({ length: 200 }, () => ({
      x: Math.round(random() * x1),
      y: Math.round(random() * y1),
      width: 264,
      height: 132
    }))
    autoLayoutWithZones(b.nodes, b.edges, zones, { grid: GRID, obstacles }) // échauffement JIT
    let best = Infinity
    let out = { moves: new Map<string, Point>(), kept: 0 }
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      out = autoLayoutWithZones(b.nodes, b.edges, zones, { grid: GRID, obstacles })
      best = Math.min(best, performance.now() - start)
    }
    report('perfs 2000 + 3 zones + 200 obstacles', `${best.toFixed(1)} ms, ${out.moves.size} déplacés, kept ${out.kept}`)
    expect(out.moves.size).toBeGreaterThan(500)
    expect(perfMs(best)).toBeLessThan(200)
  })

  it('grandes grilles (2 000 éléments, comme « En grille » et la bande) via layoutByZones + placeBlocks < 200 ms', () => {
    const b = benchBoard(2000, 7, 0.25, 0.3)
    let x1 = 0
    let y1 = 0
    for (const n of b.nodes) {
      x1 = Math.max(x1, n.x + n.width)
      y1 = Math.max(y1, n.y + n.height)
    }
    const zones = [
      { id: 'z1', x: 0, y: 0, width: x1 / 3, height: y1 / 3 },
      { id: 'z2', x: x1 / 2, y: y1 / 2, width: x1 / 3, height: y1 / 3 },
      { id: 'z3', x: x1 * 0.1, y: y1 * 0.6, width: x1 / 4, height: y1 / 4 }
    ]
    const random = rng(6)
    const obstacles = Array.from({ length: 200 }, () => ({
      x: Math.round(random() * x1),
      y: Math.round(random() * y1),
      width: 264,
      height: 132
    }))
    const gridBlock = (members: LayoutRect[]): LayoutBlock => {
      const cols = Math.ceil(Math.sqrt(members.length))
      const items = members.map((m, i) => ({
        id: m.id,
        x: (i % cols) * 418,
        y: Math.floor(i / cols) * 286,
        w: ceilGrid(m.width, GRID),
        h: ceilGrid(m.height, GRID)
      }))
      const rows = Math.ceil(members.length / cols)
      return { key: 'grid:all', items, width: (cols - 1) * 418 + 352, height: (rows - 1) * 286 + 242, anchorId: items[0].id }
    }
    const run = (): { moves: Map<string, Point>; kept: number } =>
      layoutByZones(b.nodes, zones, { grid: GRID, obstacles }, (ctx) => {
        const current = new Map(ctx.members.map((n) => [n.id, { x: n.x, y: n.y }]))
        return placeBlocks({ blocks: [gridBlock(ctx.members)] }, null, current, {
          grid: GRID,
          obstacles: ctx.obstacles,
          anchorAt: ctx.anchorAt,
          maxRowWidth: ctx.maxRowWidth
        })
      })
    run()
    let best = Infinity
    let out = run()
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      out = run()
      best = Math.min(best, performance.now() - start)
    }
    report('perfs grilles 2 000 + 3 zones + 200 obstacles', `${best.toFixed(1)} ms, ${out.moves.size} déplacés, kept ${out.kept}`)
    expect(perfMs(best)).toBeLessThan(200)
  })

  it('2 000 éléments, 8 zones de 150 + 90 éléments reliés, Intelligent < 200 ms (T-0001, budget plein dans chaque zone)', () => {
    const T0 = new Date(2026, 3, 1, 9).getTime()
    const items: ArrangeItem[] = []
    const edges: Array<{ id: string; source: string; target: string }> = []
    let eid = 0
    for (let z = 0; z < 8; z++) {
      const zx = z * 40000
      items.push(makeItem({ id: `Z${z}`, kind: 'group', x: zx, y: 0, width: 30000, height: 30000, createdAt: T0 }))
      for (const [prefix, count, seed] of [
        [`z${z}b`, 150, 10 + z],
        [`z${z}c`, 90, 50 + z]
      ] as const) {
        const random = rng(seed)
        const ids: string[] = []
        for (let i = 0; i < count; i++) {
          const id = `${prefix}${String(i).padStart(3, '0')}`
          ids.push(id)
          items.push(
            makeItem({
              id,
              kind: 'entity',
              entityType: 'username',
              x: zx + 500 + Math.round(random() * 20000),
              y: 500 + Math.round(random() * 20000),
              width: 200 + Math.round(random() * 100),
              height: 80 + Math.round(random() * 80),
              createdAt: T0 + eid
            })
          )
        }
        for (let i = 1; i < count; i++) {
          const parent = random() < 0.6 ? Math.floor(random() * Math.min(i, 4)) : Math.floor(random() * i)
          edges.push({ id: `e${eid++}`, source: ids[parent], target: ids[i] })
        }
      }
    }
    const rest = 2000 - (items.length - 8)
    for (let i = 0; i < rest; i++) {
      items.push(makeItem({ id: `r${i}`, kind: 'file', title: `f${i}.pdf`, x: -50000 - (i % 40) * 400, y: Math.floor(i / 40) * 300, createdAt: T0 + i }))
    }
    const run = (): unknown =>
      arrangeBoard({
        mode: 'smart',
        items,
        edges,
        hiddenEdgeIds: new Set(),
        selectedIds: new Set(),
        prefs: { bucket: 'auto' },
        unlinkedChoice: 'all'
      })
    // Durée fragile sous charge (N-M4, T-0034) : voir « Charge de référence » en tête de fichier.
    // Q5 (a) n'agrandit rien ici (aucune zone trop petite) et ne coûte presque rien.
    // Après échauffement, 5 tours : un passage de la charge de référence, puis un du moteur, de
    // sorte que les deux subissent la même charge ; on garde le meilleur de chacun. La borne est
    // 200 ms, agrandie si la référence est plus lente qu'au calme.
    run() // échauffement JIT
    referenceWork()
    let engine = Infinity
    let reference = Infinity
    for (let round = 0; round < 5; round++) {
      reference = Math.min(reference, wallMs(referenceWork))
      engine = Math.min(engine, wallMs(run))
    }
    const budget = 200 * Math.max(1, reference / REFERENCE_CALM_MS)
    report(
      'Intelligent, 2 000 éléments, 8 zones de 150 + 90 reliés',
      `${ms(engine)} (borne ${ms(budget)} ; référence ${ms(reference)}, rapport moteur/référence ${(engine / reference).toFixed(2)})`
    )
    expect(engine).toBeLessThan(budget)
  })

  it('autoLayout 1 000 éléments / 2 000 liens < 200 ms (rappel du test existant)', () => {
    const { nodes, edges } = benchBoard(1000, 42, 0, 1)
    autoLayout(nodes, edges, { grid: GRID })
    const start = performance.now()
    autoLayout(nodes, edges, { grid: GRID })
    const elapsed = performance.now() - start
    report('autoLayout 1 000 / ~2 000 liens', `${elapsed.toFixed(1)} ms`)
    expect(perfMs(elapsed)).toBeLessThan(200)
  })
})
