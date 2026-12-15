/**
 * Estimation RAPIDE de la lisibilité des liens d'un arbre rangé (moteur du rangement, T-0001).
 *
 * Module pur. Reproduit la géométrie du dessin des liens de l'application :
 * - côté : règle de `BoardView.autoAnchorSide`, de centre à centre, centres pris sur la taille
 *   STOCKÉE (`cw`, `ch`) ; |dx| ≥ |dy| → droite/gauche, sinon bas/haut ;
 * - poignée : 10,5 px hors de la fiche, au milieu du côté (taille rendue `w`, `h`) ;
 * - tracé : courbe de `getBezierPath` (@xyflow/system) : décalage des points de contrôle
 *   0,5·distance devant la poignée, sinon 0,25·25·√(−distance).
 * Mesures (approchées) :
 * - fiches : paires (lien, fiche) où la ligne brisée du lien entre dans la fiche réduite de 4 px
 *   (ses deux extrémités exclues) ;
 * - croisements : paires de liens qui se coupent, sauf à moins de 14 px d'une extrémité commune ;
 * - couchés : paires de liens qui partent du MÊME point (même fiche, même côté) et restent à
 *   moins de 6 px l'un de l'autre sur au moins 40 px au-delà des 30 px autour de ce point.
 * Coût : O(liens × échantillons) avec une grille, plus les paires d'un même point d'attache.
 */

export interface ScoreCard {
  x: number
  y: number
  /** Taille rendue. */
  w: number
  h: number
  /** Taille du centre de la règle des côtés (taille stockée). */
  cw: number
  ch: number
}

export interface LinkPenalty {
  cards: number
  lying: number
  crossings: number
  /** 3·cards + 2·lying + crossings. */
  total: number
}

const HANDLE = 10.5
const SHRINK = 4
const CROSS_IGNORE = 14
const LIE_DIST = 6
const LIE_MIN = 40
const LIE_IGNORE = 30
const LIE_STEP = 3
const LIE_SPAN = 420
const CELL = 192
/** Au-delà de ce nombre de liens sur un même point d'attache, chaque courbe n'est comparée qu'aux 4 suivantes dans l'ordre angulaire. */
const LIE_ALL_PAIRS = 40

/** 0 haut, 1 droite, 2 bas, 3 gauche. */
function sideOf(dx: number, dy: number): number {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 1 : 3
  return dy >= 0 ? 2 : 0
}

function offset(distance: number): number {
  return distance >= 0 ? 0.5 * distance : 0.25 * 25 * Math.sqrt(-distance)
}

interface Curve {
  /** P0, P1, P2, P3 : 8 nombres. */
  p: number[]
  a: number
  b: number
  sideA: number
  sideB: number
  pts: Float64Array
}

function handle(c: ScoreCard, side: number): [number, number] {
  switch (side) {
    case 0:
      return [c.x + c.w / 2, c.y - HANDLE]
    case 1:
      return [c.x + c.w + HANDLE, c.y + c.h / 2]
    case 2:
      return [c.x + c.w / 2, c.y + c.h + HANDLE]
    default:
      return [c.x - HANDLE, c.y + c.h / 2]
  }
}

function control(side: number, x1: number, y1: number, x2: number, y2: number): [number, number] {
  switch (side) {
    case 0:
      return [x1, y1 - offset(y1 - y2)]
    case 1:
      return [x1 + offset(x2 - x1), y1]
    case 2:
      return [x1, y1 + offset(y2 - y1)]
    default:
      return [x1 - offset(x1 - x2), y1]
  }
}

/** Points de contrôle de la courbe A → B (sans échantillons). */
function controlPoints(A: ScoreCard, B: ScoreCard): { p: number[]; sideA: number; sideB: number } {
  const ax = A.x + A.cw / 2
  const ay = A.y + A.ch / 2
  const bx = B.x + B.cw / 2
  const by = B.y + B.ch / 2
  const sideA = sideOf(bx - ax, by - ay)
  const sideB = sideOf(ax - bx, ay - by)
  const [x0, y0] = handle(A, sideA)
  const [x3, y3] = handle(B, sideB)
  const [x1, y1] = control(sideA, x0, y0, x3, y3)
  const [x2, y2] = control(sideB, x3, y3, x0, y0)
  return { p: [x0, y0, x1, y1, x2, y2, x3, y3], sideA, sideB }
}

function makeCurve(cards: ScoreCard[], a: number, b: number): Curve {
  const { p, sideA, sideB } = controlPoints(cards[a], cards[b])
  const [x0, y0, x1, y1, x2, y2, x3, y3] = p
  const approx = Math.hypot(x3 - x0, y3 - y0) + Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x3 - x2, y3 - y2)
  const n = Math.max(12, Math.min(48, Math.ceil(approx / 40)))
  const pts = new Float64Array((n + 1) * 2)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    const c0 = u * u * u
    const c1 = 3 * u * u * t
    const c2 = 3 * u * t * t
    const c3 = t * t * t
    pts[2 * i] = c0 * x0 + c1 * x1 + c2 * x2 + c3 * x3
    pts[2 * i + 1] = c0 * y0 + c1 * y1 + c2 * y2 + c3 * y3
  }
  return { p, a, b, sideA, sideB, pts }
}

/** Le segment entre-t-il dans le rectangle ouvert ? (Liang–Barsky) */
export function segHitsRect(x0: number, y0: number, x1: number, y1: number, rx0: number, ry0: number, rx1: number, ry1: number): boolean {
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

function segCross(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number
): [number, number] | null {
  const rx = bx - ax
  const ry = by - ay
  const sx = dx - cx
  const sy = dy - cy
  const den = rx * sy - ry * sx
  if (den === 0) return null
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return [ax + t * rx, ay + t * ry]
}

/** Échantillons à pas régulier (LIE_STEP px d'arc) depuis l'extrémité `fromA` de la courbe. */
function arcSamples(c: Curve, fromA: boolean): Float64Array {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = c.p
  const fine = 160
  const raw: number[] = []
  for (let i = 0; i <= fine; i++) {
    const t = fromA ? i / fine : 1 - i / fine
    const u = 1 - t
    raw.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3)
    raw.push(u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3)
  }
  const out: number[] = [raw[0], raw[1]]
  let acc = 0
  let next = LIE_STEP
  for (let i = 1; i <= fine && next <= LIE_SPAN; i++) {
    const px = raw[2 * i - 2]
    const py = raw[2 * i - 1]
    const qx = raw[2 * i]
    const qy = raw[2 * i + 1]
    const seg = Math.hypot(qx - px, qy - py)
    while (seg > 0 && acc + seg >= next && next <= LIE_SPAN) {
      const f = (next - acc) / seg
      out.push(px + (qx - px) * f, py + (qy - py) * f)
      next += LIE_STEP
    }
    acc += seg
  }
  return Float64Array.from(out)
}

function lyingPair(sa: Float64Array, sb: Float64Array): boolean {
  const hx = sa[0]
  const hy = sa[1]
  const n = Math.min(sa.length, sb.length) / 2
  let close = 0
  for (let i = 1; i < n; i++) {
    const ax = sa[2 * i]
    const ay = sa[2 * i + 1]
    if (Math.hypot(ax - hx, ay - hy) <= LIE_IGNORE) continue
    // Distance au plus proche des échantillons voisins de l'autre courbe.
    let best = Infinity
    for (let j = Math.max(1, i - 3); j < Math.min(n, i + 4); j++) {
      const d = Math.hypot(ax - sb[2 * j], ay - sb[2 * j + 1])
      if (d < best) best = d
    }
    if (best < LIE_DIST) {
      close += LIE_STEP
      if (close >= LIE_MIN) return true
    } else if (best > 3 * LIE_DIST) break
  }
  return false
}

/**
 * Pénalité des liens `edges` (paires d'indices dans `cards`). Indépendante de l'ordre des
 * entrées pour un même dessin (les paires sont comptées une fois).
 */
export function scoreLinks(cards: ScoreCard[], edges: ReadonlyArray<readonly [number, number]>): LinkPenalty {
  const curves = edges.map(([a, b]) => makeCurve(cards, a, b))
  // ——— Fiches traversées (grille des fiches) ———
  const cardCells = new Map<number, number[]>()
  const key = (cx: number, cy: number): number => cx * 1_000_003 + cy
  cards.forEach((c, i) => {
    const x0 = Math.floor(c.x / CELL)
    const x1 = Math.floor((c.x + c.w) / CELL)
    const y0 = Math.floor(c.y / CELL)
    const y1 = Math.floor((c.y + c.h) / CELL)
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy)
        const list = cardCells.get(k)
        if (list) list.push(i)
        else cardCells.set(k, [i])
      }
  })
  const stamp = new Int32Array(cards.length).fill(-1)
  let cardHits = 0
  curves.forEach((cv, e) => {
    const pts = cv.pts
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i]
      const y0 = pts[i + 1]
      const x1 = pts[i + 2]
      const y1 = pts[i + 3]
      const gx0 = Math.floor(Math.min(x0, x1) / CELL)
      const gx1 = Math.floor(Math.max(x0, x1) / CELL)
      const gy0 = Math.floor(Math.min(y0, y1) / CELL)
      const gy1 = Math.floor(Math.max(y0, y1) / CELL)
      for (let cx = gx0; cx <= gx1; cx++)
        for (let cy = gy0; cy <= gy1; cy++) {
          const list = cardCells.get(key(cx, cy))
          if (!list) continue
          for (const ci of list) {
            if (ci === cv.a || ci === cv.b || stamp[ci] === e) continue
            const c = cards[ci]
            if (segHitsRect(x0, y0, x1, y1, c.x + SHRINK, c.y + SHRINK, c.x + c.w - SHRINK, c.y + c.h - SHRINK)) {
              stamp[ci] = e
              cardHits++
            }
          }
        }
    }
  })
  // ——— Croisements (grille des segments) ———
  const segCells = new Map<number, number[]>()
  const segEdge: number[] = []
  const segIdx: number[] = []
  curves.forEach((cv, e) => {
    const pts = cv.pts
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const id = segEdge.length
      segEdge.push(e)
      segIdx.push(i)
      const gx0 = Math.floor(Math.min(pts[i], pts[i + 2]) / CELL)
      const gx1 = Math.floor(Math.max(pts[i], pts[i + 2]) / CELL)
      const gy0 = Math.floor(Math.min(pts[i + 1], pts[i + 3]) / CELL)
      const gy1 = Math.floor(Math.max(pts[i + 1], pts[i + 3]) / CELL)
      for (let cx = gx0; cx <= gx1; cx++)
        for (let cy = gy0; cy <= gy1; cy++) {
          const k = key(cx, cy)
          const list = segCells.get(k)
          if (list) list.push(id)
          else segCells.set(k, [id])
        }
    }
  })
  const crossed = new Set<number>()
  const E = curves.length
  for (const list of segCells.values()) {
    for (let i = 0; i < list.length; i++) {
      const si = list[i]
      const ei = segEdge[si]
      for (let j = i + 1; j < list.length; j++) {
        const sj = list[j]
        const ej = segEdge[sj]
        if (ei === ej) continue
        const lo = ei < ej ? ei : ej
        const hi = ei < ej ? ej : ei
        const pairKey = lo * E + hi
        if (crossed.has(pairKey)) continue
        const pi = curves[ei].pts
        const pj = curves[ej].pts
        const a = segIdx[si]
        const b = segIdx[sj]
        const hit = segCross(pi[a], pi[a + 1], pi[a + 2], pi[a + 3], pj[b], pj[b + 1], pj[b + 2], pj[b + 3])
        if (!hit) continue
        // Extrémité commune : point ignoré à moins de 14 px de son point d'attache.
        const ci = curves[ei]
        const cj = curves[ej]
        let ignore = false
        const near = (cv: Curve, node: number): boolean => {
          const px = node === cv.a ? cv.p[0] : cv.p[6]
          const py = node === cv.a ? cv.p[1] : cv.p[7]
          return Math.hypot(hit[0] - px, hit[1] - py) < CROSS_IGNORE
        }
        for (const node of [ci.a, ci.b]) {
          if (node === cj.a || node === cj.b) if (near(ci, node) || near(cj, node)) ignore = true
        }
        if (!ignore) crossed.add(pairKey)
      }
    }
  }
  // ——— Liens couchés : extrémités qui partent du même point ———
  const ends = new Map<number, Array<{ e: number; fromA: boolean }>>()
  curves.forEach((cv, e) => {
    const ka = cv.a * 4 + cv.sideA
    const kb = cv.b * 4 + cv.sideB
    ;(ends.get(ka) ?? ends.set(ka, []).get(ka)!).push({ e, fromA: true })
    ;(ends.get(kb) ?? ends.set(kb, []).get(kb)!).push({ e, fromA: false })
  })
  const lyingPairs = new Set<number>()
  for (const group of ends.values()) {
    if (group.length < 2) continue
    const samples = group.map((g) => arcSamples(curves[g.e], g.fromA))
    // Ordre angulaire (direction au 20e échantillon, ~60 px), puis indice du lien ; au-delà de
    // LIE_ALL_PAIRS courbes, chacune n'est comparée qu'aux 4 suivantes.
    const angle = samples.map((s) => {
      const i = Math.min(s.length / 2 - 1, 20)
      return Math.atan2(s[2 * i + 1] - s[1], s[2 * i] - s[0])
    })
    const idx = group
      .map((_, i) => i)
      .sort((i, j) => {
        if (angle[i] < angle[j]) return -1
        if (angle[i] > angle[j]) return 1
        const ei = group[i].e
        const ej = group[j].e
        return ei < ej ? -1 : ei > ej ? 1 : 0
      })
    const reach = idx.length <= LIE_ALL_PAIRS ? idx.length : 5
    for (let p = 0; p < idx.length; p++) {
      for (let q = p + 1; q < Math.min(idx.length, p + reach); q++) {
        const ei = group[idx[p]].e
        const ej = group[idx[q]].e
        const lo = ei < ej ? ei : ej
        const hi = ei < ej ? ej : ei
        const pairKey = lo * E + hi
        if (lyingPairs.has(pairKey)) continue
        if (lyingPair(samples[idx[p]], samples[idx[q]]) || lyingPair(samples[idx[q]], samples[idx[p]])) lyingPairs.add(pairKey)
      }
    }
  }
  const cardsN = cardHits
  const lying = lyingPairs.size
  const crossings = crossed.size
  return { cards: cardsN, lying, crossings, total: 3 * cardsN + 2 * lying + crossings }
}

// ———————————————————————————————————————————————————————————————————————————
// Étiquettes estimées (T-0041). Le moteur ne connaît pas le texte : boîte NOMINALE de largeur
// `labelW` × LABEL_H, centrée au point t = 0,5 de la courbe (CosintEdge : labelX/labelY de
// getBezierPath), remontée de LABEL_LIFT px. Les étiquettes sont SOUS les fiches : une étiquette
// qui touche une fiche est cachée.
// ———————————————————————————————————————————————————————————————————————————

const LABEL_H = 18
const LABEL_LIFT = 13

function labelBox([x0, y0, x1, y1, x2, y2, x3, y3]: number[], labelW: number): [number, number, number, number] {
  const mx = (x0 + 3 * x1 + 3 * x2 + x3) / 8
  const my = (y0 + 3 * y1 + 3 * y2 + y3) / 8 - LABEL_LIFT
  return [mx - labelW / 2, my - LABEL_H / 2, mx + labelW / 2, my + LABEL_H / 2]
}

/** Boîte [x0, y0, x1, y1] de l'étiquette du lien A → B (indépendante du sens). */
export function labelBoxOf(A: ScoreCard, B: ScoreCard, labelW: number): [number, number, number, number] {
  return labelBox(controlPoints(A, B).p, labelW)
}

/** Courbe du lien A → B : points de contrôle et ligne brisée échantillonnée (comme le score). */
export function linkCurve(A: ScoreCard, B: ScoreCard): { p: number[]; pts: Float64Array } {
  const cv = makeCurve([A, B], 0, 1)
  return { p: cv.p, pts: cv.pts }
}

/** Distance entre les deux poignées du lien A → B. */
export function handleDistance(A: ScoreCard, B: ScoreCard): number {
  const p = controlPoints(A, B).p
  return Math.hypot(p[6] - p[0], p[7] - p[1])
}

export interface LabelScore {
  /** Étiquettes qui touchent une fiche (cachées). */
  onCard: number
  /** Paires d'étiquettes à moins de 2 px. */
  overlap: number
  /** Étiquettes traversées par un autre lien (boîte réduite de 2 px). */
  crossed: number
  /** 3·onCard + 2·overlap + crossed (comme sc.E du banc). */
  total: number
}

/** Défauts d'étiquettes estimés (boîtes nominales de largeur `labelW`). */
export function scoreLabels(cards: ScoreCard[], edges: ReadonlyArray<readonly [number, number]>, labelW: number): LabelScore {
  const curves = edges.map(([a, b]) => makeCurve(cards, a, b))
  const boxes = curves.map((cv) => labelBox(cv.p, labelW))
  // Boîte englobante de chaque courbe (préfiltre des étiquettes barrées).
  const bb = curves.map((cv) => {
    let a = Infinity
    let b = Infinity
    let c = -Infinity
    let d = -Infinity
    for (let i = 0; i < cv.pts.length; i += 2) {
      a = Math.min(a, cv.pts[i])
      c = Math.max(c, cv.pts[i])
      b = Math.min(b, cv.pts[i + 1])
      d = Math.max(d, cv.pts[i + 1])
    }
    return [a, b, c, d]
  })
  let onCard = 0
  let overlap = 0
  let crossed = 0
  for (let i = 0; i < boxes.length; i++) {
    const [ax0, ay0, ax1, ay1] = boxes[i]
    for (const c of cards) {
      if (ax0 < c.x + c.w && c.x < ax1 && ay0 < c.y + c.h && c.y < ay1) {
        onCard++
        break
      }
    }
    for (let j = i + 1; j < boxes.length; j++) {
      const [bx0, by0, bx1, by1] = boxes[j]
      if (ax0 - 1 < bx1 + 1 && bx0 - 1 < ax1 + 1 && ay0 - 1 < by1 + 1 && by0 - 1 < ay1 + 1) overlap++
    }
    const rx0 = ax0 + 2
    const ry0 = ay0 + 2
    const rx1 = ax1 - 2
    const ry1 = ay1 - 2
    let hit = false
    for (let e = 0; e < curves.length && !hit; e++) {
      if (e === i) continue
      const [cx0, cy0, cx1, cy1] = bb[e]
      if (cx1 < rx0 || cx0 > rx1 || cy1 < ry0 || cy0 > ry1) continue
      const pts = curves[e].pts
      for (let k = 0; k + 3 < pts.length; k += 2) {
        if (segHitsRect(pts[k], pts[k + 1], pts[k + 2], pts[k + 3], rx0, ry0, rx1, ry1)) {
          hit = true
          break
        }
      }
    }
    if (hit) crossed++
  }
  return { onCard, overlap, crossed, total: 3 * onCard + 2 * overlap + crossed }
}

/** Côté de départ d'un lien (règle de `BoardView.autoAnchorSide`), pour le test qui garde la copie fidèle. */
export function autoSide(dx: number, dy: number): 't' | 'r' | 'b' | 'l' {
  return (['t', 'r', 'b', 'l'] as const)[sideOf(dx, dy)]
}
