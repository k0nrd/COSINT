/**
 * Aide du verrou de lisibilité des liens (`arrangeLinks.test.ts`, `arrangeZones.test.ts`).
 *
 * Elle mesure, sans dessiner, ce que l'utilisateur voit après « Ranger » : le tracé de chaque
 * lien, les fiches qu'il traverse, les liens qui se croisent et ceux qui sont couchés l'un sur
 * l'autre. Elle reprend la géométrie de l'application :
 * - côtés : ancre fournie, sinon `autoAnchorSide` (copie de `BoardView.tsx`, gardée fidèle par
 *   un test), de centre à centre, sur la taille STOCKÉE de chaque fiche ;
 * - poignées : 11 px × clamp(0,8 ; 1/zoom ; 3), décalage de −6 px, bordure de 1 px, soit
 *   10,5 px hors de la fiche au zoom 1 ;
 * - tracé : le vrai `buildEdgePath` de `@/lib/edgeRouting`, échantillonné tous les 6 px.
 *
 * Mesures : une fiche est traversée quand le tracé entre dans la fiche réduite de 4 px ; deux
 * liens se croisent hors des 14 px d'une extrémité commune ; deux liens sont couchés quand ils
 * courent à moins de 6 px l'un de l'autre sur au moins 40 px, hors des 30 px d'une extrémité
 * commune. Score = 3 × fiches + 2 × couchés + croisements.
 *
 * Module sans nom en `.test` : il est seulement importé par les tests.
 */
import { Position } from '@xyflow/react'
import { buildEdgePath } from '@/lib/edgeRouting'
import type { ArrangeItem } from '@/lib/arrange/types'

export type Side = 't' | 'b' | 'l' | 'r'
export type PathType = 'bezier' | 'straight' | 'step'
export interface Pt {
  x: number
  y: number
}

/** Fiche dessinée : taille rendue (mesure) et taille stockée (centre de la règle des côtés). */
export interface Card {
  id: string
  kind: string
  x: number
  y: number
  width: number
  height: number
  storedWidth: number
  storedHeight: number
  hidden?: boolean
}

export interface EdgeIn {
  id: string
  source: string
  target: string
  pathType?: PathType
  sourceAnchor?: Side
  targetAnchor?: Side
  waypoints?: Pt[]
}

export interface EdgeRoute {
  id: string
  sourceAnchor?: Side
  targetAnchor?: Side
  waypoints?: Pt[]
  pathType?: PathType
}

export interface LinkGeom {
  id: string
  source: string
  target: string
  sourceSide: Side
  targetSide: Side
  src: Pt
  tgt: Pt
  /** Échantillons x0, y0, x1, y1… */
  pts: Float64Array
  length: number
}

// DÉBUT règle des côtés : copie exacte de BoardView.tsx (le test « règle des côtés » compare les textes).
function autoAnchorSide(fromX: number, fromY: number, toX: number, toY: number): 't' | 'b' | 'l' | 'r' {
  const dx = toX - fromX
  const dy = toY - fromY
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'r' : 'l'
  return dy >= 0 ? 'b' : 't'
}
// FIN règle des côtés
export { autoAnchorSide }

/** Poignées : taille CSS `s`, largeur lue par `offsetWidth` (entier) `W`, bordure de la fiche. */
export interface HandleGeom {
  s: number
  W: number
  border: number
}
export function handleGeom(handleZoom = 1, border = 1): HandleGeom {
  const s = 11 * Math.min(3, Math.max(0.8, 1 / handleZoom))
  return { s, W: Math.round(s), border }
}

export function handlePoint(c: Card, side: Side, g: HandleGeom): Pt {
  const { s, W, border: bw } = g
  switch (side) {
    case 'l':
      return { x: c.x + bw - 6 - s / 2, y: c.y + c.height / 2 - s / 2 + W / 2 }
    case 'r':
      return { x: c.x + c.width - bw + 6 - s / 2 + W, y: c.y + c.height / 2 - s / 2 + W / 2 }
    case 't':
      return { x: c.x + c.width / 2 - s / 2 + W / 2, y: c.y + bw - 6 - s / 2 }
    case 'b':
      return { x: c.x + c.width / 2 - s / 2 + W / 2, y: c.y + c.height - bw + 6 - s / 2 + W }
  }
}

const POS: Record<Side, Position> = { l: Position.Left, r: Position.Right, t: Position.Top, b: Position.Bottom }

// ——— Analyse d'un chemin SVG (commandes absolues M, L, H, V, C, Q, Z) ———
type Seg = { k: 'L'; a: Pt; b: Pt } | { k: 'C'; a: Pt; c1: Pt; c2: Pt; b: Pt } | { k: 'Q'; a: Pt; c: Pt; b: Pt }

function parsePath(d: string): Seg[] {
  const tokens = d.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[MLCQHVZmlcqhvz]/g) ?? []
  const segs: Seg[] = []
  let i = 0
  let cmd = ''
  let cur: Pt = { x: 0, y: 0 }
  let start: Pt = { x: 0, y: 0 }
  const num = (): number => Number(tokens[i++])
  const isCmd = (t: string | undefined): boolean => t !== undefined && /^[A-Za-z]$/.test(t)
  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++]
    if (cmd !== cmd.toUpperCase()) throw new Error(`commande relative non gérée : ${cmd} dans ${d}`)
    switch (cmd) {
      case 'M':
        cur = { x: num(), y: num() }
        start = cur
        cmd = 'L'
        break
      case 'L': {
        const b = { x: num(), y: num() }
        segs.push({ k: 'L', a: cur, b })
        cur = b
        break
      }
      case 'H': {
        const b = { x: num(), y: cur.y }
        segs.push({ k: 'L', a: cur, b })
        cur = b
        break
      }
      case 'V': {
        const b = { x: cur.x, y: num() }
        segs.push({ k: 'L', a: cur, b })
        cur = b
        break
      }
      case 'C': {
        const c1 = { x: num(), y: num() }
        const c2 = { x: num(), y: num() }
        const b = { x: num(), y: num() }
        segs.push({ k: 'C', a: cur, c1, c2, b })
        cur = b
        break
      }
      case 'Q': {
        const c = { x: num(), y: num() }
        const b = { x: num(), y: num() }
        segs.push({ k: 'Q', a: cur, c, b })
        cur = b
        break
      }
      case 'Z':
        segs.push({ k: 'L', a: cur, b: start })
        cur = start
        break
      default:
        throw new Error(`commande inconnue ${cmd} dans ${d}`)
    }
  }
  return segs
}

const dist = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y)

function approxLen(s: Seg): number {
  if (s.k === 'L') return dist(s.a, s.b)
  if (s.k === 'C') return (dist(s.a, s.b) + dist(s.a, s.c1) + dist(s.c1, s.c2) + dist(s.c2, s.b)) / 2
  return (dist(s.a, s.b) + dist(s.a, s.c) + dist(s.c, s.b)) / 2
}

function at(s: Seg, t: number): Pt {
  if (s.k === 'L') return { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t }
  const u = 1 - t
  if (s.k === 'C') {
    const a = u * u * u
    const b = 3 * u * u * t
    const c = 3 * u * t * t
    const e = t * t * t
    return { x: a * s.a.x + b * s.c1.x + c * s.c2.x + e * s.b.x, y: a * s.a.y + b * s.c1.y + c * s.c2.y + e * s.b.y }
  }
  const a = u * u
  const b = 2 * u * t
  const c = t * t
  return { x: a * s.a.x + b * s.c.x + c * s.b.x, y: a * s.a.y + b * s.c.y + c * s.b.y }
}

/** Échantillonne un chemin : pas d'au plus `step` px, au moins `minSamples` points. */
function samplePath(d: string, step = 6, minSamples = 48): Float64Array {
  const segs = parsePath(d)
  if (segs.length === 0) return new Float64Array(0)
  const lens = segs.map(approxLen)
  const total = lens.reduce((s, v) => s + v, 0)
  const counts = lens.map((l) => Math.max(1, Math.ceil(l / step)))
  let n = counts.reduce((s, v) => s + v, 0)
  if (n + 1 < minSamples) {
    for (let k = 0; k < segs.length; k++)
      counts[k] = Math.max(1, Math.ceil((minSamples - 1) * (total > 0 ? lens[k] / total : 1 / segs.length)))
    n = counts.reduce((s, v) => s + v, 0)
  }
  const out = new Float64Array(2 * (n + 1))
  out[0] = segs[0].a.x
  out[1] = segs[0].a.y
  let o = 2
  for (let k = 0; k < segs.length; k++) {
    for (let j = 1; j <= counts[k]; j++) {
      const p = at(segs[k], j / counts[k])
      out[o++] = p.x
      out[o++] = p.y
    }
  }
  return out
}

function polyLength(pts: Float64Array): number {
  let l = 0
  for (let i = 2; i < pts.length; i += 2) l += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
  return l
}

/** Géométrie d'un lien visible (`null` : extrémité absente ou lien d'une fiche sur elle-même). */
export function linkGeometry(
  edge: EdgeIn,
  byId: ReadonlyMap<string, Card>,
  route: EdgeRoute | undefined,
  hg: HandleGeom,
  step = 6
): LinkGeom | null {
  const a = byId.get(edge.source)
  const b = byId.get(edge.target)
  if (!a || !b || a.id === b.id) return null
  const wps = route ? (route.waypoints ?? []) : (edge.waypoints ?? [])
  const srcAnchor = route ? route.sourceAnchor : edge.sourceAnchor
  const tgtAnchor = route ? route.targetAnchor : edge.targetAnchor
  const pathType: PathType = route?.pathType ?? edge.pathType ?? 'bezier'
  const s = { cx: a.x + a.storedWidth / 2, cy: a.y + a.storedHeight / 2 }
  const t = { cx: b.x + b.storedWidth / 2, cy: b.y + b.storedHeight / 2 }
  const firstAim = wps.length > 0 ? wps[0] : { x: t.cx, y: t.cy }
  const lastAim = wps.length > 0 ? wps[wps.length - 1] : { x: s.cx, y: s.cy }
  const sourceSide = srcAnchor ?? autoAnchorSide(s.cx, s.cy, firstAim.x, firstAim.y)
  const targetSide = tgtAnchor ?? autoAnchorSide(t.cx, t.cy, lastAim.x, lastAim.y)
  const src = handlePoint(a, sourceSide, hg)
  const tgt = handlePoint(b, targetSide, hg)
  const { path } = buildEdgePath({
    sourceX: src.x,
    sourceY: src.y,
    targetX: tgt.x,
    targetY: tgt.y,
    sourcePosition: POS[sourceSide],
    targetPosition: POS[targetSide],
    pathType,
    waypoints: wps
  })
  const pts = samplePath(path, step)
  return { id: edge.id, source: edge.source, target: edge.target, sourceSide, targetSide, src, tgt, pts, length: polyLength(pts) }
}

// ——— Mesures ———

export interface LinkMetrics {
  links: number
  /** Paires (lien, fiche) : le tracé entre dans la fiche réduite de 4 px (extrémités exclues). */
  cardHits: number
  cardHitLinks: number
  /** Paires de liens qui se croisent (points à moins de 14 px d'une extrémité commune ignorés). */
  crossings: number
  crossingPoints: number
  /** Paires de liens couchés : au moins 40 px à moins de 6 px, hors des 30 px d'une extrémité commune. */
  overlaps: number
  lengthTotal: number
  lengthMean: number
  /** 3 × cardHits + 2 × overlaps + crossings. */
  score: number
  samples: { cardHits: string[]; crossings: string[]; overlaps: string[] }
}

const CELL = 16
const KEY_OFF = 1 << 20
const key = (cx: number, cy: number): number => (cx + KEY_OFF) * 4_194_304 + (cy + KEY_OFF)

/** Comparaison croissante de deux nombres, sans soustraction. */
const byNumber = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)

/** Le segment traverse-t-il l'intérieur du rectangle (Liang-Barsky) ? */
function segHitsRect(x1: number, y1: number, x2: number, y2: number, rx0: number, ry0: number, rx1: number, ry1: number): boolean {
  if (rx1 <= rx0 || ry1 <= ry0) return false
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q > 0
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
    return true
  }
  return clip(-dx, x1 - rx0) && clip(dx, rx1 - x1) && clip(-dy, y1 - ry0) && clip(dy, ry1 - y1) && t1 > t0
}

function pointSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const l2 = dx * dx + dy * dy
  let t = l2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / l2
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Points d'attache, sur les fiches partagées, des deux liens (vide si aucune fiche commune). */
function commonEnds(a: LinkGeom, b: LinkGeom): Pt[] {
  const out: Pt[] = []
  const endsA: Array<[string, Pt]> = [
    [a.source, a.src],
    [a.target, a.tgt]
  ]
  const endsB: Array<[string, Pt]> = [
    [b.source, b.src],
    [b.target, b.tgt]
  ]
  for (const [na, pa] of endsA)
    for (const [nb, pb] of endsB)
      if (na === nb) {
        out.push(pa)
        if (pb.x !== pa.x || pb.y !== pa.y) out.push(pb)
      }
  return out
}

const near = (x: number, y: number, pts: Pt[], r: number): boolean => pts.some((p) => Math.hypot(p.x - x, p.y - y) < r)

export function measureLinks(links: LinkGeom[], cards: Card[]): LinkMetrics {
  const shrink = 4
  const crossIgnore = 14
  const overlapDist = 6
  const overlapMin = 40
  const overlapIgnore = 30
  const L = links.length

  // ——— Fiches traversées ———
  const visible = cards.filter((c) => !c.hidden && c.kind !== 'group')
  const CB = 256
  const cardGrid = new Map<number, number[]>()
  visible.forEach((c, i) => {
    for (let cx = Math.floor(c.x / CB); cx <= Math.floor((c.x + c.width) / CB); cx++)
      for (let cy = Math.floor(c.y / CB); cy <= Math.floor((c.y + c.height) / CB); cy++) {
        const k = key(cx, cy)
        const list = cardGrid.get(k)
        if (list) list.push(i)
        else cardGrid.set(k, [i])
      }
  })
  let cardHits = 0
  let cardHitLinks = 0
  const hitSamples: string[] = []
  for (const g of links) {
    const hit = new Set<number>()
    const pts = g.pts
    for (let s = 0; s + 3 < pts.length; s += 2) {
      const x1 = pts[s]
      const y1 = pts[s + 1]
      const x2 = pts[s + 2]
      const y2 = pts[s + 3]
      for (let cx = Math.floor(Math.min(x1, x2) / CB); cx <= Math.floor(Math.max(x1, x2) / CB); cx++)
        for (let cy = Math.floor(Math.min(y1, y2) / CB); cy <= Math.floor(Math.max(y1, y2) / CB); cy++)
          for (const ci of cardGrid.get(key(cx, cy)) ?? []) {
            if (hit.has(ci)) continue
            const c = visible[ci]
            if (c.id === g.source || c.id === g.target) continue
            if (segHitsRect(x1, y1, x2, y2, c.x + shrink, c.y + shrink, c.x + c.width - shrink, c.y + c.height - shrink)) hit.add(ci)
          }
    }
    if (hit.size) {
      cardHits += hit.size
      cardHitLinks++
      if (hitSamples.length < 12)
        hitSamples.push(`${g.source}→${g.target} (${g.sourceSide}/${g.targetSide}) traverse ${[...hit].map((i) => visible[i].id).sort().join(',')}`)
    }
  }

  // ——— Grille des segments (cellules de 16 px) ———
  const segGrid = new Map<number, number[]>()
  const SEG = 2_097_152
  links.forEach((g, li) => {
    const pts = g.pts
    for (let s = 0, j = 0; s + 3 < pts.length; s += 2, j++) {
      const x1 = pts[s]
      const y1 = pts[s + 1]
      const x2 = pts[s + 2]
      const y2 = pts[s + 3]
      for (let cx = Math.floor(Math.min(x1, x2) / CELL); cx <= Math.floor(Math.max(x1, x2) / CELL); cx++)
        for (let cy = Math.floor(Math.min(y1, y2) / CELL); cy <= Math.floor(Math.max(y1, y2) / CELL); cy++) {
          const k = key(cx, cy)
          const list = segGrid.get(k)
          if (list) list.push(li * SEG + j)
          else segGrid.set(k, [li * SEG + j])
        }
    }
  })
  const commonCache = new Map<number, Pt[]>()
  const common = (i: number, j: number): Pt[] => {
    const k = i < j ? i * L + j : j * L + i
    let v = commonCache.get(k)
    if (!v) {
      v = commonEnds(links[i], links[j])
      commonCache.set(k, v)
    }
    return v
  }

  // ——— Croisements ———
  const crossPairs = new Map<number, Set<number>>()
  for (const list of segGrid.values()) {
    if (list.length < 2) continue
    for (let p = 0; p < list.length; p++) {
      const la = Math.floor(list[p] / SEG)
      const ja = list[p] - la * SEG
      const A = links[la].pts
      const ax1 = A[2 * ja]
      const ay1 = A[2 * ja + 1]
      const ax2 = A[2 * ja + 2]
      const ay2 = A[2 * ja + 3]
      for (let q = p + 1; q < list.length; q++) {
        const lb = Math.floor(list[q] / SEG)
        if (lb === la) continue
        const jb = list[q] - lb * SEG
        const B = links[lb].pts
        const bx1 = B[2 * jb]
        const by1 = B[2 * jb + 1]
        const bx2 = B[2 * jb + 2]
        const by2 = B[2 * jb + 3]
        // Convention semi-ouverte (0 compté comme négatif) : un croisement exactement sur
        // un sommet d'échantillon n'est compté qu'une fois.
        const d1 = (bx2 - bx1) * (ay1 - by1) - (by2 - by1) * (ax1 - bx1)
        const d2 = (bx2 - bx1) * (ay2 - by1) - (by2 - by1) * (ax2 - bx1)
        if (d1 > 0 === d2 > 0) continue
        const d3 = (ax2 - ax1) * (by1 - ay1) - (ay2 - ay1) * (bx1 - ax1)
        const d4 = (ax2 - ax1) * (by2 - ay1) - (ay2 - ay1) * (bx2 - ax1)
        if (d3 > 0 === d4 > 0) continue
        const t = d1 / (d1 - d2)
        const ix = ax1 + t * (ax2 - ax1)
        const iy = ay1 + t * (ay2 - ay1)
        const ends = common(la, lb)
        if (ends.length && near(ix, iy, ends, crossIgnore)) continue
        const pk = la < lb ? la * L + lb : lb * L + la
        let set = crossPairs.get(pk)
        if (!set) crossPairs.set(pk, (set = new Set()))
        set.add(Math.round(ix / 3) * 1_000_003 + Math.round(iy / 3))
      }
    }
  }
  let crossingPoints = 0
  for (const s of crossPairs.values()) crossingPoints += s.size
  const crossSamples = [...crossPairs.keys()]
    .sort(byNumber)
    .slice(0, 12)
    .map((pk) => {
      const a = links[Math.floor(pk / L)]
      const b = links[pk % L]
      return `${a.source}→${a.target} × ${b.source}→${b.target}`
    })

  // ——— Liens couchés l'un sur l'autre ———
  const along = new Map<number, number>()
  const stamp = new Int32Array(L).fill(-1)
  let stampId = 0
  links.forEach((g, la) => {
    const pts = g.pts
    const n = pts.length / 2
    for (let k = 0; k < n; k++) {
      const x = pts[2 * k]
      const y = pts[2 * k + 1]
      const wPrev = k > 0 ? Math.hypot(x - pts[2 * k - 2], y - pts[2 * k - 1]) : 0
      const wNext = k < n - 1 ? Math.hypot(pts[2 * k + 2] - x, pts[2 * k + 3] - y) : 0
      const w = (wPrev + wNext) / 2
      stampId++
      for (let cx = Math.floor((x - overlapDist) / CELL); cx <= Math.floor((x + overlapDist) / CELL); cx++)
        for (let cy = Math.floor((y - overlapDist) / CELL); cy <= Math.floor((y + overlapDist) / CELL); cy++)
          for (const ref of segGrid.get(key(cx, cy)) ?? []) {
            const lb = Math.floor(ref / SEG)
            if (lb === la || stamp[lb] === stampId) continue
            const jb = ref - lb * SEG
            const B = links[lb].pts
            if (pointSegDist(x, y, B[2 * jb], B[2 * jb + 1], B[2 * jb + 2], B[2 * jb + 3]) >= overlapDist) continue
            stamp[lb] = stampId
            const ends = common(la, lb)
            if (ends.length && near(x, y, ends, overlapIgnore)) continue
            const pk = la * L + lb
            along.set(pk, (along.get(pk) ?? 0) + w)
          }
    }
  })
  let overlaps = 0
  const overlapSamples: string[] = []
  const done = new Set<number>()
  for (const pk of [...along.keys()].sort(byNumber)) {
    const la = Math.floor(pk / L)
    const lb = pk % L
    const sym = la < lb ? la * L + lb : lb * L + la
    if (done.has(sym)) continue
    done.add(sym)
    const len = Math.max(along.get(la * L + lb) ?? 0, along.get(lb * L + la) ?? 0)
    if (len < overlapMin) continue
    overlaps++
    if (overlapSamples.length < 12) {
      const a = links[Math.min(la, lb)]
      const b = links[Math.max(la, lb)]
      overlapSamples.push(`${a.source}→${a.target} ≈ ${b.source}→${b.target} (${Math.round(len)} px)`)
    }
  }

  const lengthTotal = links.reduce((s, g) => s + g.length, 0)
  const crossings = crossPairs.size
  return {
    links: L,
    cardHits,
    cardHitLinks,
    crossings,
    crossingPoints,
    overlaps,
    lengthTotal: Math.round(lengthTotal),
    lengthMean: L ? Math.round(lengthTotal / L) : 0,
    score: 3 * cardHits + 2 * overlaps + crossings,
    samples: { cardHits: hitSamples, crossings: crossSamples, overlaps: overlapSamples }
  }
}

// ——— Application d'un rangement, comme `arrangeNodes` ———

/** Fiches dessinables : tout sauf les zones. */
export function toCards(items: ArrangeItem[]): Card[] {
  return items
    .filter((i) => i.kind !== 'group')
    .map((i) => ({
      id: i.id,
      kind: i.kind,
      x: i.x,
      y: i.y,
      width: i.width,
      height: i.height,
      storedWidth: i.storedWidth,
      storedHeight: i.storedHeight,
      hidden: i.hidden
    }))
}

/**
 * Tracés des liens visibles. `routes` : tracés fournis par le rangement (prioritaires) ;
 * `reset` : liens dont un bout a bougé (ancres et points de passage effacés, comme `arrangeNodes`).
 */
export function buildLinks(
  items: ArrangeItem[],
  edges: EdgeIn[],
  routes: ReadonlyMap<string, EdgeRoute> | null,
  reset: ReadonlySet<string> | null,
  hg: HandleGeom = handleGeom(1)
): LinkGeom[] {
  const cards = toCards(items)
  const byId = new Map(cards.map((c) => [c.id, c]))
  const out: LinkGeom[] = []
  for (const e of edges) {
    const a = byId.get(e.source)
    const b = byId.get(e.target)
    if (!a || !b || a.hidden || b.hidden) continue
    const route = routes?.get(e.id) ?? (reset?.has(e.id) ? { id: e.id } : undefined)
    const g = linkGeometry(e, byId, route, hg)
    if (g) out.push(g)
  }
  return out
}

/** Mesure des liens d'un tableau tel quel (positions de départ, tracés automatiques). */
export function measureBoard(items: ArrangeItem[], edges: EdgeIn[], handleZoom = 1): LinkMetrics {
  return measureLinks(buildLinks(items, edges, null, null, handleGeom(handleZoom)), toCards(items))
}

/**
 * Mesure des liens APRÈS un rangement : positions des `moves` appliquées, liens dont un bout a
 * bougé remis en tracé automatique (comme `arrangeNodes`), sauf si `edgeRoutes` est fourni.
 */
export function measureArranged(
  items: ArrangeItem[],
  edges: EdgeIn[],
  moves: ReadonlyArray<{ id: string; x: number; y: number }>,
  edgeRoutes?: ReadonlyArray<EdgeRoute>,
  handleZoom = 1
): { metrics: LinkMetrics; after: ArrangeItem[] } {
  const byId = new Map(moves.map((m) => [m.id, m]))
  const after = items.map((it) => {
    const m = byId.get(it.id)
    return m ? { ...it, x: m.x, y: m.y } : it
  })
  const routes = edgeRoutes ? new Map(edgeRoutes.map((r) => [r.id, r])) : null
  const reset = new Set(edges.filter((e) => byId.has(e.source) || byId.has(e.target)).map((e) => e.id))
  return { metrics: measureLinks(buildLinks(after, edges, routes, reset, handleGeom(handleZoom)), toCards(after)), after }
}
