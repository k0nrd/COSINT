/**
 * Aide de test du rangement automatique (§6.1) — tableaux types et mesures
 * géométriques. Repris des bancs `arrange-bench/bench2.mjs` et `bench3.mjs`.
 * Aucun `.test` dans le nom : importé par les tests du moteur et des modes.
 */
import type { LayoutEdge, LayoutRect } from '@/lib/autoLayout'

export type Rect = Omit<LayoutRect, 'id'>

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

/** Graphe aléatoire de `tests/autoLayout.test.ts` (biais vers 10 pivots). */
export function randomGraph(count: number, edgeCount: number, seed: number): { nodes: LayoutRect[]; edges: LayoutEdge[] } {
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
    const b = random() < 0.4 ? Math.floor(random() * 10) : Math.floor(random() * count)
    edges.push({ source: `n${a}`, target: `n${b}` })
  }
  return { nodes, edges }
}

/**
 * Tableau « d'enquête » (`bench2.mjs`) : arbre biaisé vers 12 pivots, `isolatedShare`
 * d'éléments sans lien (les derniers ids), `crossShare` de liens transverses.
 */
export function benchBoard(
  count: number,
  seed: number,
  isolatedShare: number,
  crossShare = 0.3
): { nodes: LayoutRect[]; edges: LayoutEdge[]; linked: Set<string> } {
  const random = rng(seed)
  const side = Math.sqrt(count) * 420
  const nodes: LayoutRect[] = []
  for (let i = 0; i < count; i++) {
    nodes.push({
      id: `n${String(i).padStart(5, '0')}`,
      x: Math.round(random() * side),
      y: Math.round(random() * side),
      width: 220 + Math.round(random() * 120),
      height: 80 + Math.round(random() * 160)
    })
  }
  const linkedCount = Math.round(count * (1 - isolatedShare))
  const edges: LayoutEdge[] = []
  for (let i = 1; i < linkedCount; i++) {
    const parent = random() < 0.5 ? Math.floor(random() * Math.min(i, 12)) : Math.floor(random() * i)
    edges.push({ source: nodes[parent].id, target: nodes[i].id })
  }
  const extra = Math.round(linkedCount * crossShare)
  for (let k = 0; k < extra; k++) {
    const a = Math.floor(random() * linkedCount)
    const b = Math.floor(random() * linkedCount)
    if (a !== b) edges.push({ source: nodes[a].id, target: nodes[b].id })
  }
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]))
  return { nodes, edges, linked }
}

/**
 * Tableau type de 84 éléments (`bench3.mjs`) : une personne (`e000`) → 3 pseudos →
 * fiche de résultats + 8 comptes → 2 détails chacun ; un e-mail → 4 éléments ; deux
 * liens transverses.
 */
export function investigationBoard84(): { nodes: LayoutRect[]; edges: LayoutEdge[] } {
  const nodes: LayoutRect[] = []
  const edges: LayoutEdge[] = []
  let k = 0
  const add = (w = 260, h = 118): string => {
    const id = `e${String(k++).padStart(3, '0')}`
    nodes.push({ id, x: (k * 137) % 2400, y: (k * 211) % 1600, width: w, height: h })
    return id
  }
  const person = add(280, 200)
  for (let u = 0; u < 3; u++) {
    const handle = add()
    edges.push({ source: person, target: handle })
    const card = add(420, 132)
    edges.push({ source: handle, target: card })
    for (let a = 0; a < 8; a++) {
      const account = add(280, 230)
      edges.push({ source: handle, target: account })
      for (let d = 0; d < 2; d++) edges.push({ source: account, target: add(240, 90) })
    }
  }
  const email = add()
  edges.push({ source: person, target: email })
  for (let i = 0; i < 4; i++) edges.push({ source: email, target: add() })
  edges.push({ source: nodes[5].id, target: nodes[30].id })
  edges.push({ source: nodes[12].id, target: nodes[50].id })
  return { nodes, edges }
}

/** Étoile : un pivot `hub` et `leaves` feuilles `leaf00`, `leaf01`… (260 × 118). */
export function star(leaves: number): { nodes: LayoutRect[]; edges: LayoutEdge[] } {
  const nodes: LayoutRect[] = [{ id: 'hub', x: 500, y: 500, width: 260, height: 118 }]
  const edges: LayoutEdge[] = []
  for (let i = 0; i < leaves; i++) {
    const id = `leaf${String(i).padStart(2, '0')}`
    nodes.push({ id, x: i * 37, y: (i * 53) % 700, width: 260, height: 118 })
    edges.push({ source: 'hub', target: id })
  }
  return { nodes, edges }
}

/** Distance libre entre deux rectangles : chevauchement si les deux écarts < `gap`. */
export function separated(a: Rect, b: Rect, gap: number): boolean {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  return dx >= gap || dy >= gap
}

/** Jette au premier couple de rectangles à moins de `gap` l'un de l'autre. */
export function assertNoOverlap(rects: Rect[], gap: number): void {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (!separated(rects[i], rects[j], gap)) {
        throw new Error(`chevauchement ${JSON.stringify(rects[i])} / ${JSON.stringify(rects[j])}`)
      }
    }
  }
}

/** Rectangles finaux : position déplacée si renvoyée, sinon d'origine. */
export function finalRects<T extends LayoutRect>(nodes: T[], moves: ReadonlyMap<string, { x: number; y: number }>): T[] {
  return nodes.map((node) => ({ ...node, ...(moves.get(node.id) ?? {}) }))
}

/** Boîte englobante. */
export function bbox(rects: Rect[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
