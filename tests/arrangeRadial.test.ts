/**
 * Forme radiale du rangement (T-0041) : après « Ranger », la fiche de départ est au centre, ses
 * branches autour et leurs fiches filles en éventail, avec des étiquettes lisibles.
 *
 * Seuils : valeurs mesurées au banc T-0041. Avant la tâche, le tableau
 * « recherche » avait 5 fiches traversées, 7 croisements et 9 étiquettes cachées. Le zoom d'ajustement
 * baisse volontairement (0,768 → 0,550) : c'est l'espace demandé par le propriétaire.
 */
import { Position } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { arrangeBoard, defaultEngine } from '@/lib/arrange'
import type { ArrangeEngine, ArrangeItem, ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import { layoutLinkedBlocks, type LayoutOptions } from '@/lib/autoLayout'
import { buildEdgePath } from '@/lib/edgeRouting'
import { radialShape, radialTurns } from '@/lib/radial'
import { scoreLabels, type ScoreCard } from '@/lib/treeLinkScore'
import { applyMoves, arrangeInput, arrangeViolations, bestUnder, reversedBoard, rng, type TestBoard } from './arrangeFakeEngine'
import { bbox } from './arrangeBoards'
import { linkBoardZone } from './arrangeLinkBoards'
import { buildLinks, handleGeom, measureArranged } from './arrangeLinkGeometry'
import { forestBoard, graphBoard, mergeBoards, nineAccountsBoard, searchBoard, twoSearchesBoard } from './arrangeRadialBoards'

type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>
function arrange(b: Pick<TestBoard, 'items' | 'edges'>, mode: ArrangeMode = 'smart'): Arranged {
  const r = arrangeBoard(arrangeInput(mode, b))
  if (r.kind !== 'arranged') throw new Error(`rangement attendu, reçu ${r.kind}`)
  return r
}

const POSITION = { l: Position.Left, r: Position.Right, t: Position.Top, b: Position.Bottom }
/**
 * Étiquettes cachées par une fiche, superposées ou barrées. Mesure SANS l'estimateur du moteur :
 * centre donné par le vrai tracé (`buildEdgePath`), boîte de 200 × 18 px remontée de 13 px.
 */
function labels(items: ArrangeItem[], edges: TestBoard['edges']): { onCard: number; overlap: number; crossed: number } {
  const links = buildLinks(items, edges, null, new Set(), handleGeom(1))
  const boxes = links.map((l) => {
    const { labelX, labelY } = buildEdgePath({
      sourceX: l.src.x,
      sourceY: l.src.y,
      targetX: l.tgt.x,
      targetY: l.tgt.y,
      sourcePosition: POSITION[l.sourceSide],
      targetPosition: POSITION[l.targetSide],
      pathType: 'bezier'
    })
    return { x0: labelX - 100, y0: labelY - 22, x1: labelX + 100, y1: labelY - 4 }
  })
  let onCard = 0
  let overlap = 0
  let crossed = 0
  boxes.forEach((b, i) => {
    if (items.some((c) => b.x0 < c.x + c.width && c.x < b.x1 && b.y0 < c.y + c.height && c.y < b.y1)) onCard++
    for (const o of boxes.slice(0, i)) if (b.x0 < o.x1 + 2 && o.x0 < b.x1 + 2 && b.y0 < o.y1 + 2 && o.y0 < b.y1 + 2) overlap++
    const inside = (x: number, y: number): boolean => x > b.x0 + 2 && x < b.x1 - 2 && y > b.y0 + 2 && y < b.y1 - 2
    if (links.some((l, j) => j !== i && l.pts.some((x, k) => k % 2 === 0 && inside(x, l.pts[k + 1])))) crossed++
  })
  return { onCard, overlap, crossed }
}

const BOARDS = { recherche: searchBoard, 'deux pseudos': twoSearchesBoard, 'neuf comptes': nineAccountsBoard }
type Key = keyof typeof BOARDS
/** Croisements, étiquettes barrées (au plus ; largeur nominale de 200 px, pas le vrai texte) ; zoom (au moins). */
const CRITERES: Record<Key, [number, number, number]> = {
  recherche: [1, 2, 0.55],
  'deux pseudos': [0, 0, 0.335],
  'neuf comptes': [1, 2, 0.492]
}
const CASES = (Object.keys(BOARDS) as Key[]).flatMap((k) => (['smart', 'links'] as const).map((m) => [k, m] as const))

describe('forme radiale : lisibilité', () => {
  it.each(CASES)('%s / %s', (key, mode) => {
    const b = BOARDS[key]()
    const { metrics: m, after } = measureArranged(b.items, b.edges, arrange(b, mode).moves)
    const [crossings, crossed, zoom] = CRITERES[key]
    expect(m.cardHits, 'fiches traversées').toBe(0)
    expect(m.overlaps, 'liens couchés').toBe(0)
    expect(m.crossings, 'croisements').toBeLessThanOrEqual(crossings)
    const l = labels(after, b.edges)
    expect(l.onCard, 'étiquettes cachées').toBe(0)
    expect(l.overlap, 'étiquettes superposées').toBe(0)
    expect(l.crossed, 'étiquettes barrées').toBeLessThanOrEqual(crossed)
    const box = bbox(after)
    expect(Math.min(1600 / box.w, 900 / box.h), 'zoom').toBeGreaterThanOrEqual(zoom)
  })

  // Une vraie recherche peut finir dans n'importe quel ordre : il décide du rang, donc du dessin.
  it.each(Object.keys(BOARDS) as Key[])('%s : 25 ordres de création, étiquettes toujours lisibles', (key) => {
    const b = BOARDS[key]()
    for (let seed = 1; seed <= 25; seed++) {
      const random = rng(seed * 31)
      const items = b.items.map((i, k) => ({ ...i, createdAt: k === 0 ? i.createdAt : i.createdAt + Math.floor(random() * 1e6) }))
      const { metrics: m, after } = measureArranged(items, b.edges, arrange({ items, edges: b.edges }).moves)
      const l = labels(after, b.edges)
      expect([l.onCard, l.overlap], `étiquettes cachées, superposées (ordre ${seed})`).toEqual([0, 0])
      expect(m.cardHits, `fiches traversées (ordre ${seed})`).toBeLessThanOrEqual(1)
      expect(m.crossings, `croisements (ordre ${seed})`).toBeLessThanOrEqual(1)
    }
  })

  it('recherche : la fiche de départ est au milieu, entourée de ses comptes', () => {
    const b = searchBoard()
    const after = applyMoves(b.items, arrange(b).moves)
    const root = after.find((i) => i.id === 'n000')!
    const around = b.edges.filter((e) => e.source === 'n000').map((e) => after.find((i) => i.id === e.target)!)
    expect(around.some((i) => i.x + i.width < root.x)).toBe(true)
    expect(around.some((i) => i.x > root.x + root.width)).toBe(true)
    expect(around.some((i) => i.y + i.height < root.y)).toBe(true)
    expect(around.some((i) => i.y > root.y + root.height)).toBe(true)
  })

  // Échoue si les étiquettes ne comptent plus dans le choix entre l'arbre et la forme radiale.
  it.each([
    [6, 4],
    [6, 5],
    [8, 3]
  ])('%i comptes de %i fiches : aucune étiquette cachée, superposée ou barrée', (branches, leaves) => {
    const b = forestBoard(1, branches, leaves)
    expect(labels(applyMoves(b.items, arrange(b).moves), b.edges)).toEqual({ onCard: 0, overlap: 0, crossed: 0 })
  })

  it('8 comptes et 3 fiches communes : les comptes reliés sont côte à côte', () => {
    // Comptes 1 à 8, deux fiches chacun (9 à 24), fiches communes 25 à 27.
    const links: Array<[number, number]> = []
    for (let c = 1; c <= 8; c++) links.push([0, c], [c, 7 + 2 * c], [c, 8 + 2 * c])
    links.push([1, 25], [8, 25], [2, 26], [7, 26], [3, 27], [6, 27])
    const b = graphBoard(28, links)
    const { metrics: m } = measureArranged(b.items, b.edges, arrange(b).moves)
    expect([m.cardHits, m.crossings]).toEqual([0, 0])
  })

  it('une fiche simple reliée à un compte se range à côté de lui', () => {
    // 3 comptes (1 à 3) de 3 fiches (4 à 12), 4 fiches simples (13 à 16), un lien de plus.
    const tree: Array<[number, number]> = []
    for (let c = 1; c <= 3; c++) tree.push([0, c], [c, 1 + 3 * c], [c, 2 + 3 * c], [c, 3 + 3 * c])
    for (let s = 13; s <= 16; s++) tree.push([0, s])
    for (let c = 1; c <= 3; c++)
      for (let s = 13; s <= 16; s++) {
        const b = graphBoard(17, [...tree, [c, s]])
        const { metrics: m, after } = measureArranged(b.items, b.edges, arrange(b).moves)
        expect([m.cardHits, m.overlaps, m.crossings], `lien ${c}-${s}`).toEqual([0, 0, 0])
        expect(labels(after, b.edges), `lien ${c}-${s}`).toEqual({ onCard: 0, overlap: 0, crossed: 0 })
      }
  })

  it('petite recherche : une personne commune à 4 comptes sur 5', () => {
    // Comptes 1 à 5, personne commune 6, quatre autres fiches (7 à 10) : 3 liens hors de l'arbre.
    const links: Array<[number, number]> = [1, 2, 3, 4, 5].map((c) => [0, c])
    links.push([1, 6], [2, 6], [3, 6], [4, 6], [1, 7], [2, 8], [3, 9], [5, 10])
    const b = graphBoard(11, links)
    const { metrics: m, after } = measureArranged(b.items, b.edges, arrange(b).moves)
    // Avec l'arbre : 7 fiches traversées, 2 croisements et 9 étiquettes superposées.
    expect(labels(after, b.edges)).toEqual({ onCard: 0, overlap: 0, crossed: 0 })
    expect(m.cardHits).toBe(0)
    expect(m.crossings).toBeLessThanOrEqual(2)
  })

  it('chaque lien reste loin de la diagonale (son côté d’attache ne bascule pas)', () => {
    for (const b of [forestBoard(1, 3, 2), forestBoard(1, 9, 2)]) {
      const after = new Map(applyMoves(b.items, arrange(b).moves).map((i) => [i.id, i]))
      for (const e of b.edges) {
        const s = after.get(e.source)!
        const t = after.get(e.target)!
        const dx = Math.abs(s.x + s.storedWidth / 2 - t.x - t.storedWidth / 2)
        const dy = Math.abs(s.y + s.storedHeight / 2 - t.y - t.storedHeight / 2)
        expect(Math.abs(dx - dy), e.id).toBeGreaterThanOrEqual(44)
      }
    }
  })
})

describe('estimation des étiquettes (scoreLabels)', () => {
  const card = (x: number, y: number): ScoreCard => ({ x, y, w: 260, h: 112, cw: 260, ch: 112 })
  // Lien a → b : étiquette centrée en x = 530, de y = 34 à 52.
  const a = card(0, 0)
  const b = card(800, 0)
  const score = (extra: ScoreCard[], links: Array<[number, number]>): ReturnType<typeof scoreLabels> => scoreLabels([a, b, ...extra], links, 200)

  it('libre, puis sur une fiche', () => {
    expect(score([], [[0, 1]])).toEqual({ onCard: 0, overlap: 0, crossed: 0, total: 0 })
    expect(score([card(400, -70)], [[0, 1]])).toEqual({ onCard: 1, overlap: 0, crossed: 0, total: 3 })
    expect(score([card(400, -80)], [[0, 1]]).onCard).toBe(0)
  })

  it('superposées, barrées, et leur poids dans le total', () => {
    const over = score([card(-300, 10), card(1100, 10)], [[0, 1], [2, 3]])
    const cross = score([card(350, -500), card(350, 500)], [[0, 1], [2, 3]])
    expect(over.overlap).toBe(1)
    expect(cross.crossed).toBe(1)
    for (const s of [over, cross]) expect(s.total).toBe(3 * s.onCard + 2 * s.overlap + s.crossed)
  })
})

describe('forme radiale : invariants du rangement', () => {
  it.each(CASES)('%s / %s : 2e passe = 0, aucune violation, entrées inversées', (key, mode) => {
    const b = BOARDS[key]()
    const res = arrange(b, mode)
    expect(arrangeViolations(b.items, res.moves, res.scopeIds)).toEqual([])
    const again = arrangeBoard(arrangeInput(mode, { items: applyMoves(b.items, res.moves), edges: b.edges }))
    expect(again.kind === 'arranged' ? again.moves : []).toEqual([])
    expect(arrange(reversedBoard(b), mode).moves).toEqual(res.moves)
  })

  it('le dessin ne dépend pas des positions de départ', () => {
    const b = searchBoard()
    const random = rng(7)
    const shape = (items: ArrangeItem[]): string[] => {
      const after = applyMoves(items, arrange({ items, edges: b.edges }).moves)
      return after.map((i) => `${i.id}:${i.x - after[0].x},${i.y - after[0].y}`)
    }
    const scattered = b.items.map((i) => ({ ...i, x: Math.round(random() * 300) * 22, y: Math.round(random() * 300) * 22 }))
    expect(shape(scattered)).toEqual(shape(b.items))
  })

  // La fiche qui ancre le groupe ne bouge pas (« deux pseudos » : le centre est la personne commune).
  it.each(['recherche', 'neuf comptes'] as const)('%s : la fiche de départ garde sa place', (key) => {
    const b = BOARDS[key]()
    expect(applyMoves(b.items, arrange(b).moves)[0]).toMatchObject({ id: 'n000', x: b.items[0].x, y: b.items[0].y })
  })

  // Bascule : moins de la moitié des autres fiches en place. Sur ces 40 tirages : 1, 1 et 0 bascule,
  // moyennes 0,96, 0,97 et 1 ; avec l'arbre : 6, 4 et 6 bascules, moyennes 0,84, 0,88 et 0,87.
  it.each(Object.keys(BOARDS) as Key[])('%s : des tailles à ±20 px font rarement basculer le dessin', (key) => {
    const b = BOARDS[key]()
    const after = applyMoves(b.items, arrange(b).moves)
    let flips = 0
    let mean = 0
    for (let seed = 1; seed <= 40; seed++) {
      const random = rng(seed * 97)
      const changed = new Set([0, 1].map(() => after[Math.floor(random() * after.length)].id))
      const delta = (): number => Math.floor(random() * 41) - 20
      const items = after.map((i) => (changed.has(i.id) ? { ...i, width: i.width + delta(), height: i.height + delta() } : i))
      const r = arrangeBoard(arrangeInput('smart', { items, edges: b.edges }))
      const moved = new Map(r.kind === 'arranged' ? r.moves.map((m) => [m.id, m]) : [])
      const others = items.filter((i) => !changed.has(i.id))
      const still = others.filter((i) => {
        const m = moved.get(i.id)
        return !m || Math.hypot(m.x - i.x, m.y - i.y) <= 22
      }).length
      mean += still / others.length / 40
      if (still < others.length / 2) flips++
    }
    expect(mean).toBeGreaterThanOrEqual(0.94)
    expect(flips).toBeLessThanOrEqual(3)
  })
})

describe("forme radiale : quand elle s'applique", () => {
  const blocks = (b: TestBoard, radial: boolean): ReturnType<typeof layoutLinkedBlocks> => layoutLinkedBlocks(b.items, b.edges, { grid: 22, radial })

  it("jamais sous 8 fiches, ni sur une étoile simple, ni sur un graphe maillé", () => {
    const adj = (n: number, links: Array<[number, number]>): number[][] => {
      const out: number[][] = Array.from({ length: n }, () => [])
      for (const [a, c] of links) {
        out[a].push(c)
        out[c].push(a)
      }
      return out
    }
    const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
    const tree = (n: number): Array<[number, number]> => all(n).slice(1).map((i) => [Math.floor((i - 1) / 3), i])
    expect(radialShape(all(7), adj(7, tree(7)))).toBe(false)
    expect(radialShape(all(8), adj(8, tree(8)))).toBe(true)
    expect(radialShape(all(9), adj(9, all(9).slice(1).map((i) => [0, i])))).toBe(false)
    // Presque un arbre : jusqu'à 4 liens de plus, puis un par groupe de 4 fiches.
    const loops = (n: number, extra: number): Array<[number, number]> => [...tree(n), ...all(extra).map((i): [number, number] => [n - 2 - i, n - 1 - i])]
    expect(radialShape(all(12), adj(12, loops(12, 4)))).toBe(true)
    expect(radialShape(all(12), adj(12, loops(12, 5)))).toBe(false)
    expect(radialShape(all(24), adj(24, loops(24, 6)))).toBe(true)
    expect(radialShape(all(24), adj(24, loops(24, 7)))).toBe(false)
    const small = forestBoard(1, 2, 2)
    expect(small.items).toHaveLength(7)
    expect(blocks(small, true)).toEqual(blocks(small, false))
    expect(blocks(forestBoard(1, 3, 2), true)).not.toEqual(blocks(forestBoard(1, 3, 2), false))
  })

  it('beaucoup de groupes semblables : tous prennent la forme radiale, ou aucun', () => {
    const shapes = (b: TestBoard, radial: boolean): string[] =>
      blocks(b, radial).map((k) => k.items.map((i) => `${i.x},${i.y}`).join(' '))
    const few = new Set(shapes(forestBoard(18, 3, 3), true))
    expect(few.size).toBe(1)
    expect(few).not.toEqual(new Set(shapes(forestBoard(1, 3, 3), false)))
    // 19 × 13 = 247 fiches : au-delà du budget d'estimation, aucune.
    expect(shapes(forestBoard(19, 3, 3), true)).toEqual(shapes(forestBoard(19, 3, 3), false))
  })

  it('un groupe trop grand garde son arbre sans priver la recherche de la forme radiale', () => {
    // 100 fiches : radial essayé, mais refusé. 151 fiches : au-delà de l'estimation, pas candidat.
    for (const [n, big] of [[100, forestBoard(1, 9, 10)], [151, forestBoard(1, 10, 14)]] as const) {
      const b = mergeBoards(searchBoard(), big)
      const shapes = (radial: boolean): Map<number, string> =>
        new Map(blocks(b, radial).map((k) => [k.items.length, JSON.stringify(k.items)]))
      const on = shapes(true)
      const off = shapes(false)
      expect([...on.keys()].sort((x, y) => x - y)).toEqual([18, n])
      expect(on.get(n)).toEqual(off.get(n))
      expect(on.get(18)).not.toEqual(off.get(18))
    }
  })

  // Si les réglages de l'estimation changent, choisir un autre graphe, pas supprimer la règle.
  it("refusée si elle a plus de défauts que l'arbre", () => {
    const b = graphBoard(10, [[0, 1], [0, 2], [1, 3], [2, 4], [2, 5], [4, 6], [4, 7], [7, 8], [6, 9], [3, 8]])
    expect(radialShape(b.items.map((_, i) => i), b.items.map((i) => b.edges.flatMap((e) => (e.source === i.id ? [Number(e.target.slice(1))] : e.target === i.id ? [Number(e.source.slice(1))] : []))))).toBe(true)
    expect(blocks(b, true)).toEqual(blocks(b, false))
  })

  it('budget des rotations', () => {
    expect(radialTurns([18])).toBe(8)
    expect(radialTurns(Array<number>(18).fill(13))).toBe(4)
    expect(radialTurns([2000])).toBe(0)
  })

  const spied = (mode: ArrangeMode, b: TestBoard): LayoutOptions[] => {
    const seen: LayoutOptions[] = []
    const engine: ArrangeEngine = {
      ...defaultEngine,
      layoutLinkedBlocks: (nodes, edges, opts) => {
        seen.push(opts ?? {})
        return defaultEngine.layoutLinkedBlocks(nodes, edges, opts)
      }
    }
    arrangeBoard(arrangeInput(mode, b), engine)
    return seen
  }

  it('demandée seulement hors zone, en Intelligent et Par liens', () => {
    for (const mode of ['smart', 'links'] as const) expect(spied(mode, searchBoard()).some((o) => o.radial === true), mode).toBe(true)
    // Les autres modes n'appellent pas du tout le moteur d'arbres.
    for (const mode of ['type', 'added', 'event', 'grid', 'declutter'] as const) expect(spied(mode, searchBoard()), mode).toEqual([])
    const zoned = linkBoardZone({ ...searchBoard(), t0: 0 }, -660, -220, 3000, 2600)
    for (const mode of ['smart', 'links'] as const) {
      const seen = spied(mode, zoned)
      expect(seen.length, mode).toBeGreaterThan(0)
      expect(seen.some((o) => o.radial === true), mode).toBe(false)
    }
  })

  it('à côté d’une zone : aucun chevauchement, 2e passe = 0', () => {
    const b = searchBoard()
    const zone: ArrangeItem = { ...b.items[0], id: 'zone', kind: 'group', title: 'zone', x: 1320, y: -440, width: 1100, height: 880, storedWidth: 1100, storedHeight: 880 }
    const items = [...b.items, zone]
    const res = arrange({ items, edges: b.edges })
    expect(arrangeViolations(items, res.moves, res.scopeIds)).toEqual([])
    const again = arrangeBoard(arrangeInput('smart', { items: applyMoves(items, res.moves), edges: b.edges }))
    expect(again.kind === 'arranged' ? again.moves : []).toEqual([])
  })

  it('durée : 154 arbres de 13 fiches et un arbre de 127 fiches sous 200 ms', () => {
    const many = forestBoard(154, 3, 3)
    const big = forestBoard(1, 14, 8)
    expect(bestUnder(() => arrange(many), 200)).toBeLessThan(200)
    expect(bestUnder(() => arrange(big), 200)).toBeLessThan(200)
  })

  // Les deux tableaux ci-dessus gardent l'arbre ; ici les 8 groupes sont radiaux (~60 ms, borne
  // large : la suite tourne en parallèle).
  it('durée : 8 groupes radiaux de 29 fiches sous 400 ms', () => {
    const b = forestBoard(8, 4, 6)
    const tree = new Set(blocks(b, false).map((k) => JSON.stringify(k.items.map((i) => [i.x, i.y]))))
    for (const k of blocks(b, true)) expect(tree.has(JSON.stringify(k.items.map((i) => [i.x, i.y])))).toBe(false)
    expect(bestUnder(() => arrange(b), 400)).toBeLessThan(400)
  })
})
