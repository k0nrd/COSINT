/**
 * § v2.0 — rangement automatique : disposition pure (lib/autoLayout),
 * placement des résultats de module (placeAround), périmètre (selectArrangeScope)
 * et opérations Yjs annulables en un pas (arrangeNodes, makeEdgeData).
 */
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import {
  arrangeFeedback,
  autoLayout,
  autoLayoutWithZones,
  connectedComponents,
  placeAround,
  selectArrangeScope,
  type LayoutEdge,
  type LayoutRect
} from '@/lib/autoLayout'
import { getEdgesMap, getNodesMap, readAllEdges, readAllNodes } from '@/sync/model'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import {
  arrangeNodes,
  createEdge,
  createNode,
  makeEdgeData,
  setEdgeRouting
} from '@/sync/boardOps'
import { perfMs } from './arrangeFakeEngine'

type Box = Omit<LayoutRect, 'id'>

/** Distance libre entre deux rectangles : chevauchement si les deux écarts < 0. */
function separated(a: Box, b: Box, gap: number): boolean {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  return dx >= gap || dy >= gap
}

/** Rectangles finaux : position déplacée si renvoyée, sinon d'origine. */
function finalRects(nodes: LayoutRect[], moves: Map<string, { x: number; y: number }>): LayoutRect[] {
  return nodes.map((node) => ({ ...node, ...(moves.get(node.id) ?? {}) }))
}

/** `gap` : 30 = écart minimal entre rangées d’un bloc de feuilles (gapY/3 ≥ 30). */
function assertNoOverlap(rects: Box[], gap: number): void {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (!separated(rects[i], rects[j], gap)) {
        throw new Error(`chevauchement ${JSON.stringify(rects[i])} / ${JSON.stringify(rects[j])}`)
      }
    }
  }
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomGraph(count: number, edgeCount: number, seed: number): { nodes: LayoutRect[]; edges: LayoutEdge[] } {
  const random = rng(seed)
  const nodes: LayoutRect[] = []
  for (let i = 0; i < count; i++) {
    nodes.push({
      id: `n${i}`,
      x: Math.round(random() * 4000),
      y: Math.round(random() * 4000),
      width: 200 + Math.round(random() * 200),
      height: 70 + Math.round(random() * 150)
    })
  }
  const edges: LayoutEdge[] = []
  for (let i = 0; i < edgeCount; i++) {
    const a = Math.floor(random() * count)
    // Biais vers quelques pivots, comme un vrai graphe d'enquête.
    const b = random() < 0.4 ? Math.floor(random() * 10) : Math.floor(random() * count)
    edges.push({ source: `n${a}`, target: `n${b}` })
  }
  return { nodes, edges }
}

function star(leaves: number): { nodes: LayoutRect[]; edges: LayoutEdge[] } {
  const nodes: LayoutRect[] = [{ id: 'hub', x: 500, y: 500, width: 260, height: 118 }]
  const edges: LayoutEdge[] = []
  for (let i = 0; i < leaves; i++) {
    nodes.push({ id: `leaf${String(i).padStart(2, '0')}`, x: i * 37, y: (i * 53) % 700, width: 260, height: 118 })
    edges.push({ source: 'hub', target: `leaf${String(i).padStart(2, '0')}` })
  }
  return { nodes, edges }
}

describe('connectedComponents', () => {
  it('regroupe sans tenir compte du sens, ignore auto-boucles et liens hors périmètre', () => {
    const components = connectedComponents(
      ['a', 'b', 'c', 'd', 'e'],
      [
        { source: 'b', target: 'a' },
        { source: 'c', target: 'b' },
        { source: 'd', target: 'd' },
        { source: 'e', target: 'zz' }
      ]
    )
    expect(components).toEqual([['a', 'b', 'c'], ['d'], ['e']])
  })
})

describe('autoLayout', () => {
  it('aucun chevauchement (écarts compris) sur un graphe aléatoire', () => {
    const { nodes, edges } = randomGraph(120, 160, 7)
    const moves = autoLayout(nodes, edges)
    const linked = new Set(edges.flatMap((e) => (e.source === e.target ? [] : [e.source, e.target])))
    const rects = finalRects(nodes, moves).filter((r) => linked.has(r.id))
    assertNoOverlap(rects, 30)
  })

  it('est déterministe et indépendant de l’ordre des entrées', () => {
    const { nodes, edges } = randomGraph(80, 100, 11)
    const first = autoLayout(nodes, edges)
    const second = autoLayout([...nodes].reverse(), [...edges].reverse())
    expect([...second.entries()].sort()).toEqual([...first.entries()].sort())
  })

  it('ne touche pas aux nœuds sans lien et ne renvoie que des positions modifiées', () => {
    const nodes: LayoutRect[] = [
      { id: 'a', x: 0, y: 0, width: 100, height: 50 },
      { id: 'b', x: 900, y: 900, width: 100, height: 50 },
      { id: 'lonely', x: 300, y: 300, width: 100, height: 50 }
    ]
    const moves = autoLayout(nodes, [{ source: 'a', target: 'b' }])
    expect(moves.has('lonely')).toBe(false)
    for (const [id, p] of moves) {
      const node = nodes.find((n) => n.id === id)!
      expect(p.x !== node.x || p.y !== node.y).toBe(true)
      expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true)
    }
    // Le nœud isolé est un obstacle : rien ne vient le recouvrir.
    for (const rect of finalRects(nodes, moves)) {
      if (rect.id !== 'lonely') expect(separated(rect, nodes[2], 60)).toBe(true)
    }
  })

  it('place le pivot (plus fort degré) en haut ; à sa hauteur, seulement des colonnes à côté de lui', () => {
    const nodes: LayoutRect[] = ['a', 'b', 'c', 'd', 'hub'].map((id, i) => ({
      id,
      x: i * 10,
      y: 1000 - i * 200,
      width: 200,
      height: 80
    }))
    const edges = ['a', 'b', 'c', 'd'].map((id) => ({ source: id, target: 'hub' }))
    const rects = finalRects(nodes, autoLayout(nodes, edges))
    const hub = rects.find((r) => r.id === 'hub')!
    for (const rect of rects) expect(hub.y).toBeLessThanOrEqual(rect.y)
    // T-0001 (spec-links §5.3 n° 1) : les attributs d'une personne se rangent aussi en colonnes
    // à côté d'elle (a et b à gauche, c et d à droite, au niveau du pivot). L'ancienne assertion
    // « seul le pivot dans la rangée du haut » tombe ; l'intention reste : le pivot est en haut,
    // et rien ne le recouvre à sa hauteur (tout autre élément est entièrement à gauche ou à droite).
    for (const rect of rects) {
      if (rect.id === 'hub' || rect.y >= hub.y + hub.height) continue
      expect(rect.x + rect.width <= hub.x - 60 || rect.x >= hub.x + hub.width + 60, rect.id).toBe(true)
    }
  })

  it('replie une étoile de 52 feuilles en plusieurs rangées compactes', () => {
    // T-0001, option O3d (spec-links §2.4, Q3 acceptée par le propriétaire le 01/12/2026) : un
    // pivot de 20 à 48 feuilles devient une rosace. L'étoile de 40 feuilles n'est donc plus une
    // gerbe ; la gerbe en rangées se vérifie au-delà de la rosace, avec 52 feuilles.
    const { nodes, edges } = star(52)
    const rects = finalRects(nodes, autoLayout(nodes, edges))
    const leaves = rects.filter((r) => r.id !== 'hub')
    const rows = new Set(leaves.map((r) => r.y))
    expect(rows.size).toBeGreaterThanOrEqual(4)
    const width = Math.max(...leaves.map((r) => r.x + r.width)) - Math.min(...leaves.map((r) => r.x))
    expect(width).toBeLessThan(52 * 260 * 0.4)
    assertNoOverlap(rects, 30)
    // Le pivot est au-dessus de toutes les feuilles.
    const hub = rects.find((r) => r.id === 'hub')!
    for (const leaf of leaves) expect(leaf.y).toBeGreaterThan(hub.y + hub.height)
  })

  it('maxLeavesPerRow fixe le nombre de colonnes du bloc', () => {
    const { nodes, edges } = star(12)
    const rects = finalRects(nodes, autoLayout(nodes, edges, { maxLeavesPerRow: 4 }))
    const rows = new Set(rects.filter((r) => r.id !== 'hub').map((r) => r.y))
    expect(rows.size).toBe(3)
  })

  it('les composantes ne se chevauchent pas (60 px entre composantes, 30 px dans une composante)', () => {
    const nodes: LayoutRect[] = []
    const edges: LayoutEdge[] = []
    for (let c = 0; c < 6; c++) {
      for (let i = 0; i < 5; i++) {
        nodes.push({ id: `c${c}n${i}`, x: 100 + i * 5, y: 100 + c * 5, width: 260, height: 100 })
        if (i > 0) edges.push({ source: `c${c}n0`, target: `c${c}n${i}` })
      }
    }
    const rects = finalRects(nodes, autoLayout(nodes, edges))
    // T-0001 (spec-links §5.3 n° 2) : deux fiches d'une même colonne à côté du pivot sont à 37 px
    // l'une de l'autre. Dans une composante, l'écart exigé est donc l'invariant du rangement
    // (30 px, comme partout ailleurs) ; entre composantes, il reste de 60 px. Seul seuil abaissé,
    // accepté par le propriétaire le 01/12/2026 (point 5).
    const component = (id: string): string => id.split('n')[0]
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const gap = component(rects[i].id) === component(rects[j].id) ? 30 : 60
        expect(separated(rects[i], rects[j], gap), `${rects[i].id} / ${rects[j].id}`).toBe(true)
      }
    }
  })

  it('respecte les obstacles (marge comprise)', () => {
    const { nodes, edges } = randomGraph(40, 60, 3)
    const obstacles = [
      { x: 0, y: 0, width: 3000, height: 1500 },
      { x: 500, y: 2000, width: 400, height: 400 },
      { x: 4000, y: 0, width: 800, height: 6000 }
    ]
    const moves = autoLayout(nodes, edges, { obstacles })
    const linked = new Set(edges.flatMap((e) => (e.source === e.target ? [] : [e.source, e.target])))
    const rects = finalRects(nodes, moves).filter((r) => linked.has(r.id))
    for (const rect of rects) for (const obstacle of obstacles) expect(separated(rect, obstacle, 60)).toBe(true)
    assertNoOverlap(rects, 30)
  })

  it('cale les positions sur la grille demandée', () => {
    const { nodes, edges } = randomGraph(30, 40, 5)
    const moves = autoLayout(nodes, edges, { grid: 22 })
    // Abscisses ET ordonnées (feuilles centrées dans leur cellule par floorGrid ; `-0 === 0`).
    for (const p of moves.values()) {
      expect(p.x % 22 === 0, `x ${p.x}`).toBe(true)
      expect(p.y % 22).toBe(0)
    }
  })

  it('garanties tenues sur 40 graphes aléatoires (grille 22, obstacles)', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { nodes, edges } = randomGraph(30 + seed, 20 + seed * 2, seed * 97)
      const obstacles = [
        { x: 0, y: 0, width: 1200, height: 900 },
        { x: 2500, y: 1500, width: 600, height: 2000 }
      ]
      const moves = autoLayout(nodes, edges, { obstacles, grid: 22 })
      const linked = new Set(edges.flatMap((e) => (e.source === e.target ? [] : [e.source, e.target])))
      const rects = finalRects(nodes, moves).filter((r) => linked.has(r.id))
      assertNoOverlap(rects, 30)
      for (const rect of rects) for (const obstacle of obstacles) expect(separated(rect, obstacle, 60)).toBe(true)
    }
  })

  it('1000 nœuds / 2000 liens en moins de 200 ms', () => {
    const { nodes, edges } = randomGraph(1000, 2000, 42)
    autoLayout(nodes, edges) // échauffement JIT
    const start = performance.now()
    const moves = autoLayout(nodes, edges)
    const elapsed = performance.now() - start
    expect(moves.size).toBeGreaterThan(500)
    expect(perfMs(elapsed)).toBeLessThan(200)
    const linked = new Set(edges.flatMap((e) => (e.source === e.target ? [] : [e.source, e.target])))
    assertNoOverlap(finalRects(nodes, moves).filter((r) => linked.has(r.id)), 30)
  })
})

describe('autoLayout — chaînes', () => {
  it('une chaîne horizontale de 10 reste lisible (serpentin, pas une colonne)', () => {
    const nodes: LayoutRect[] = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      x: i * 300,
      y: 0,
      width: 260,
      height: 118
    }))
    const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i].id, target: n.id }))
    const rects = finalRects(nodes, autoLayout(nodes, edges, { grid: 22 }))
    const width = Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x))
    const height = Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y))
    expect(width).toBeGreaterThan(height)
    expect(new Set(rects.map((r) => r.y)).size).toBeLessThanOrEqual(2)
    assertNoOverlap(rects, 30)
    // Maillons consécutifs voisins : même rangée côte à côte, ou l'un au-dessus de l'autre.
    for (let i = 1; i < rects.length; i++) {
      const a = rects[i - 1]
      const b = rects[i]
      expect(a.x === b.x || a.y === b.y).toBe(true)
    }
  })

  it('une chaîne courte tient sur une seule rangée', () => {
    const nodes: LayoutRect[] = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: 0, y: i * 400, width: 200, height: 80 }))
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'd' }
    ]
    const rects = finalRects(nodes, autoLayout(nodes, edges))
    expect(new Set(rects.map((r) => r.y)).size).toBe(1)
  })
})

describe('autoLayoutWithZones', () => {
  const zone = { id: 'z1', x: 0, y: 0, width: 1400, height: 900 }
  const centerIn = (r: Box, z: Box): boolean =>
    r.x + r.width / 2 >= z.x &&
    r.x + r.width / 2 <= z.x + z.width &&
    r.y + r.height / 2 >= z.y &&
    r.y + r.height / 2 <= z.y + z.height

  it('les membres d’une zone y restent, les autres n’y entrent pas', () => {
    const nodes: LayoutRect[] = [
      // Dans la zone, reliés.
      { id: 'in1', x: 100, y: 100, width: 200, height: 80 },
      { id: 'in2', x: 500, y: 400, width: 200, height: 80 },
      // Hors zone, reliés, dont un juste à côté de la zone.
      { id: 'out1', x: 1500, y: 0, width: 200, height: 80 },
      { id: 'out2', x: 1500, y: 600, width: 200, height: 80 },
      { id: 'out3', x: 1800, y: 300, width: 200, height: 80 }
    ]
    const edges = [
      { source: 'in1', target: 'in2' },
      { source: 'out1', target: 'out2' },
      { source: 'out2', target: 'out3' },
      { source: 'in2', target: 'out1' }
    ]
    const { moves } = autoLayoutWithZones(nodes, edges, [zone], { grid: 22 })
    const rects = finalRects(nodes, moves)
    for (const rect of rects) {
      expect(centerIn(rect, zone), rect.id).toBe(rect.id.startsWith('in'))
      if (!rect.id.startsWith('in')) expect(separated(rect, zone, 60)).toBe(true)
    }
    assertNoOverlap(rects, 30)
  })

  it('un groupe qui sortirait de sa zone reste en place et est compté', () => {
    // Zone trop petite pour ranger ses membres en dessous de l’obstacle.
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
    expect(kept).toBeGreaterThan(0)
  })

  it('sans zone : identique à autoLayout', () => {
    const { nodes, edges } = randomGraph(40, 50, 9)
    const plain = autoLayout(nodes, edges, { grid: 22 })
    const { moves, kept } = autoLayoutWithZones(nodes, edges, [], { grid: 22 })
    expect(kept).toBe(0)
    expect([...moves.entries()].sort()).toEqual([...plain.entries()].sort())
  })
})

describe('placeAround', () => {
  const seed: LayoutRect = { id: 'seed', x: 0, y: 0, width: 260, height: 118 }
  const items = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, width: 260, height: 118 }))

  it('place à droite de la graine en rangées de 6 au plus, sans chevauchement', () => {
    const positions = placeAround(seed, items, [])
    const rects = items.map((item) => ({ ...item, ...positions.get(item.id)! }))
    for (const rect of rects) expect(rect.x).toBeGreaterThanOrEqual(seed.x + seed.width)
    expect(new Set(rects.map((r) => r.x)).size).toBe(6)
    expect(new Set(rects.map((r) => r.y)).size).toBe(3)
    assertNoOverlap([seed, ...rects], 40)
  })

  it('évite les obstacles', () => {
    const obstacles = [
      { x: 300, y: -100, width: 2500, height: 600 },
      { x: 0, y: 200, width: 300, height: 300 }
    ]
    const positions = placeAround(seed, items, obstacles)
    const rects = items.map((item) => ({ ...item, ...positions.get(item.id)! }))
    for (const rect of rects) for (const obstacle of obstacles) expect(separated(rect, obstacle, 40)).toBe(true)
    assertNoOverlap([seed, ...rects], 40)
  })
})

describe('selectArrangeScope', () => {
  const nodes = [
    { id: 'a', kind: 'entity' },
    { id: 'b', kind: 'entity' },
    { id: 'c', kind: 'entity', hidden: true },
    { id: 'z', kind: 'group' },
    { id: 'lonely', kind: 'text' },
    { id: 'd', kind: 'entity' }
  ]
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'd', target: 'c' },
    { source: 'a', target: 'z' }
  ]

  it('sans sélection : nœuds visibles hors zones ayant un lien visible', () => {
    expect(selectArrangeScope(nodes, edges, new Set()).nodeIds).toEqual(['a', 'b'])
  })

  it('avec ≥ 2 sélectionnés : seulement les sélectionnés reliés entre eux', () => {
    expect(selectArrangeScope(nodes, edges, new Set(['b', 'c', 'd', 'z'])).nodeIds).toEqual([
      'b',
      'c',
      'd'
    ])
    expect(selectArrangeScope(nodes, edges, new Set(['a', 'd'])).nodeIds).toEqual([])
  })

  it('un seul sélectionné : retombe sur tout le tableau', () => {
    expect(selectArrangeScope(nodes, edges, new Set(['a'])).nodeIds).toEqual(['a', 'b'])
  })
})

/** Handle minimal avec UndoManager (comme BoardDoc : origine locale suivie). */
function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 10_000
  })
  return { doc, localOrigin, undo } as unknown as BoardHandle
}

describe('arrangeNodes', () => {
  it('un seul pas d’annulation rétablit positions, waypoints et ancres', () => {
    const handle = makeHandle()
    const a = createNode(handle, { kind: 'entity', entityType: 'person', x: 0, y: 0 }, 'alice')
    const b = createNode(handle, { kind: 'entity', entityType: 'person', x: 500, y: 0 }, 'alice')
    const edge = createEdge(handle, { source: a, target: b }, 'alice')!
    setEdgeRouting(
      handle,
      edge,
      { waypoints: [{ x: 10, y: 10 }], sourceAnchor: 'r', targetAnchor: 'l' },
      'alice'
    )
    // captureTimeout long : sans stopCapturing, tout fusionnerait avec la création.
    arrangeNodes(handle, [{ id: a, x: 100, y: 200 }, { id: b, x: 400, y: 200 }], [edge], 'bob')

    const moved = readAllNodes(handle.doc)
    expect(moved.find((n) => n.id === a)).toMatchObject({ x: 100, y: 200, updatedBy: 'bob' })
    const reset = readAllEdges(handle.doc)[0]
    expect(reset.waypoints).toBeUndefined()
    expect(reset.sourceAnchor).toBeUndefined()
    expect(reset.targetAnchor).toBeUndefined()
    expect(reset.updatedBy).toBe('bob')

    handle.undo.undo()
    const restored = readAllNodes(handle.doc)
    expect(restored.find((n) => n.id === a)).toMatchObject({ x: 0, y: 0 })
    expect(restored.find((n) => n.id === b)).toMatchObject({ x: 500, y: 0 })
    const edgeBack = readAllEdges(handle.doc)[0]
    expect(edgeBack.waypoints).toEqual([{ x: 10, y: 10 }])
    expect(edgeBack.sourceAnchor).toBe('r')
    expect(edgeBack.targetAnchor).toBe('l')
  })

  it('fonctionne avec un handle sans undo et ignore les ids inconnus', () => {
    const handle = { doc: new Y.Doc(), localOrigin: {} } as unknown as BoardHandle
    const a = createNode(handle, { kind: 'text', x: 0, y: 0 }, 'alice')
    expect(() => arrangeNodes(handle, [{ id: a, x: 5, y: 6 }, { id: 'nope', x: 1, y: 1 }], ['zz'], 'a')).not.toThrow()
    expect(readAllNodes(handle.doc)[0]).toMatchObject({ x: 5, y: 6 })
  })

  // N-Q5-11 — Q5 (a) : « Ranger » agrandit une zone ; sa taille s'écrit avec les positions.
  it('N-Q5-11 : taille d’une zone écrite seule (sans déplacement), x et y intacts, une seule mise à jour', () => {
    const handle = makeHandle()
    const zone = createNode(handle, { kind: 'group', x: -440, y: 120, width: 4400, height: 5600 }, 'alice')
    let updates = 0
    handle.doc.on('update', () => {
      updates += 1
    })
    arrangeNodes(handle, [], [], 'bob', [{ id: zone, width: 5720, height: 5600 }])
    expect(updates).toBe(1)
    expect(readAllNodes(handle.doc).find((n) => n.id === zone)).toMatchObject({
      x: -440,
      y: 120,
      width: 5720,
      height: 5600,
      updatedBy: 'bob'
    })
    // Les trois listes vides (5e argument absent ou vide) : aucune écriture.
    arrangeNodes(handle, [], [], 'carol')
    arrangeNodes(handle, [], [], 'carol', [])
    expect(updates).toBe(1)
    expect(readAllNodes(handle.doc).find((n) => n.id === zone)?.updatedBy).toBe('bob')
  })

  it('N-Q5-11 : id inconnu, nœud non-zone, taille non finie ou ≤ 0 : ignorés', () => {
    const handle = makeHandle()
    const zone = createNode(handle, { kind: 'group', x: 0, y: 0, width: 420, height: 300 }, 'alice')
    const card = createNode(handle, { kind: 'entity', entityType: 'person', x: 10, y: 10 }, 'alice')
    const before = readAllNodes(handle.doc)
    arrangeNodes(handle, [], [], 'bob', [
      { id: 'nope', width: 900, height: 900 },
      { id: card, width: 900, height: 900 },
      { id: zone, width: Number.NaN, height: 600 },
      { id: zone, width: 800, height: Number.POSITIVE_INFINITY },
      { id: zone, width: 0, height: 600 },
      { id: zone, width: 800, height: -5 }
    ])
    // Rien n'a changé : ni la zone, ni la fiche, et aucun nœud « nope » n'a été créé.
    expect(readAllNodes(handle.doc)).toEqual(before)
    expect(getNodesMap(handle.doc).has('nope')).toBe(false)
  })

  it('N-Q5-11 : un seul pas d’annulation rend positions, tracés et taille de la zone', () => {
    const handle = makeHandle()
    const zone = createNode(handle, { kind: 'group', x: 0, y: 0, width: 4400, height: 5600 }, 'alice')
    const a = createNode(handle, { kind: 'entity', entityType: 'person', x: 100, y: 100 }, 'alice')
    const b = createNode(handle, { kind: 'entity', entityType: 'person', x: 600, y: 100 }, 'alice')
    const edge = createEdge(handle, { source: a, target: b }, 'alice')!
    setEdgeRouting(
      handle,
      edge,
      { waypoints: [{ x: 10, y: 10 }], sourceAnchor: 'r', targetAnchor: 'l' },
      'alice'
    )
    const stackBefore = handle.undo.undoStack.length
    // captureTimeout long : sans stopCapturing, tout fusionnerait avec la création.
    arrangeNodes(
      handle,
      [{ id: a, x: 4600, y: 200 }, { id: b, x: 5100, y: 200 }],
      [edge],
      'bob',
      [{ id: zone, width: 5720, height: 5974 }]
    )
    expect(handle.undo.undoStack.length).toBe(stackBefore + 1)
    const after = readAllNodes(handle.doc)
    expect(after.find((n) => n.id === zone)).toMatchObject({ x: 0, y: 0, width: 5720, height: 5974 })
    expect(after.find((n) => n.id === a)).toMatchObject({ x: 4600, y: 200 })
    expect(readAllEdges(handle.doc)[0].waypoints).toBeUndefined()

    handle.undo.undo()
    const restored = readAllNodes(handle.doc)
    expect(restored.find((n) => n.id === zone)).toMatchObject({ x: 0, y: 0, width: 4400, height: 5600 })
    expect(restored.find((n) => n.id === a)).toMatchObject({ x: 100, y: 100 })
    expect(restored.find((n) => n.id === b)).toMatchObject({ x: 600, y: 100 })
    const edgeBack = readAllEdges(handle.doc)[0]
    expect(edgeBack.waypoints).toEqual([{ x: 10, y: 10 }])
    expect(edgeBack.sourceAnchor).toBe('r')
    expect(edgeBack.targetAnchor).toBe('l')
  })

  it('N-Q5-11 : handle sans undo, taille seule : pas d’erreur, taille écrite', () => {
    const handle = { doc: new Y.Doc(), localOrigin: {} } as unknown as BoardHandle
    const zone = createNode(handle, { kind: 'group', x: 3, y: 4 }, 'alice')
    expect(() => arrangeNodes(handle, [], [], 'a', [{ id: zone, width: 640, height: 480 }])).not.toThrow()
    expect(readAllNodes(handle.doc)[0]).toMatchObject({ x: 3, y: 4, width: 640, height: 480 })
  })
})

describe('makeEdgeData', () => {
  it('produit les mêmes défauts que createEdge', () => {
    const handle = { doc: new Y.Doc(), localOrigin: {} } as unknown as BoardHandle
    const a = createNode(handle, { kind: 'text', x: 0, y: 0 }, 'alice')
    const b = createNode(handle, { kind: 'text', x: 9, y: 9 }, 'alice')
    for (const init of [
      { source: a, target: b },
      { source: a, target: b, label: 'L', relationType: 'associated', style: 'dashed' as const, color: 'nope' }
    ]) {
      const id = createEdge(handle, init, 'alice')!
      const written = readAllEdges(handle.doc).find((e) => e.id === id)!
      const built = makeEdgeData(init, 'alice')
      const strip = (e: Record<string, unknown>): Record<string, unknown> => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = e
        return rest
      }
      expect(strip({ ...built })).toEqual(strip({ ...written }))
      expect(built.id).not.toBe(id)
    }
  })
})

describe('revue 3 — placeAround : rangées de hauteurs différentes', () => {
  it('une rangée de fiches hautes repousse la suivante (hauteur par rangée)', () => {
    const seed: LayoutRect = { id: 'seed', x: 0, y: 0, width: 260, height: 118 }
    // 1re rangée : fiches de 400 px ; 2e rangée : fiches de 118 px.
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, width: 260, height: i < 6 ? 400 : 118 }))
    const positions = placeAround(seed, items, [])
    const rects = items.map((item) => ({ ...item, ...positions.get(item.id)! }))
    assertNoOverlap([seed, ...rects], 40)
    const top = rects[0].y
    // La 2e rangée commence sous la 1re (400 + écart), sans réserver 400 px pour elle-même.
    expect(rects[6].y).toBe(top + 400 + 40)
    // Un obstacle juste sous le bloc (2 rangées : 400 + 40 + 118) n'est pas chevauché.
    const below = { x: rects[0].x, y: top + 400 + 40 + 118 + 40, width: 2000, height: 100 }
    const again = placeAround(seed, items, [below])
    const placed = items.map((item) => ({ ...item, ...again.get(item.id)! }))
    for (const rect of placed) expect(separated(rect, below, 40)).toBe(true)
  })
})

describe('revue 3 — messages de la baguette magique', () => {
  it('distingue « aucun élément lié », « déjà rangé » et « réorganisé »', () => {
    expect(arrangeFeedback({ scopeSize: 0, moved: 0, kept: 0 })).toBe('nothing')
    expect(arrangeFeedback({ scopeSize: 1, moved: 0, kept: 0 })).toBe('nothing')
    // Des éléments liés existent mais rien ne bouge : le tableau est déjà rangé.
    expect(arrangeFeedback({ scopeSize: 5, moved: 0, kept: 0 })).toBe('tidy')
    expect(arrangeFeedback({ scopeSize: 5, moved: 0, kept: 2 })).toBe('kept')
    expect(arrangeFeedback({ scopeSize: 5, moved: 3, kept: 1 })).toBe('done')
  })

  it('un tableau déjà rangé ne produit aucun déplacement (cas « tidy »)', () => {
    const rects: LayoutRect[] = [
      { id: 'a', x: 0, y: 0, width: 260, height: 118 },
      { id: 'b', x: 900, y: 300, width: 260, height: 118 },
      { id: 'c', x: 200, y: 900, width: 260, height: 118 }
    ]
    const edges: LayoutEdge[] = [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'c' }
    ]
    const first = autoLayoutWithZones(rects.map((r) => ({ ...r })), edges, [], { grid: 22 })
    const tidy = rects.map((r) => ({ ...r, ...(first.moves.get(r.id) ?? {}) }))
    const second = autoLayoutWithZones(tidy, edges, [], { grid: 22 })
    expect(second.moves.size).toBe(0)
    expect(arrangeFeedback({ scopeSize: tidy.length, moved: second.moves.size, kept: second.kept })).toBe('tidy')
  })

  it('le message de fin cite le raccourci réel ({undo}), jamais « Ctrl+Z » en dur', () => {
    for (const dict of [fr, en, pl]) {
      expect(dict['arrange.done']).toContain('{undo}')
      expect(dict['arrange.done']).toContain('{count}')
      expect(dict['arrange.done']).not.toMatch(/Ctrl\s*\+\s*Z/i)
      expect(dict['arrange.doneNoShortcut']).toContain('{count}')
      expect(dict['arrange.doneNoShortcut']).not.toContain('{undo}')
      expect(dict['arrange.tidy'].trim().length).toBeGreaterThan(0)
      expect(dict['arrange.tidy']).not.toBe(dict['arrange.nothing'])
    }
  })
})
