/**
 * T-0019 — « Désencombrer » (lib/arrange/declutter.ts ; spec du lot C §2.3 et §2.4). Cas exacts
 * T1 à T16 du rapport « declutter-algo » (COSINT-travail/arrange-impl/lotC/carto.json) :
 * paires, doublons, entrée hors grille, obstacles, zones, gros éléments, oracle par force brute,
 * invariants sur les tableaux du banc, stabilité de la 2e passe, déterminisme, bornes de
 * déplacement, performances, robustesse et forme du résultat.
 *
 * Cartes de 260 × 118 ; « âge » = rang d'ajout (le plus ancien reste, le plus récent bouge).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { arrangeBoard, declutterTrace, DECLUTTER, type DeclutterTrace } from '@/lib/arrange'
import { placeAround, zoneInnerFrame } from '@/lib/autoLayout'
import type { ArrangeInput, ArrangeItem, ArrangeResult } from '@/lib/arrange/types'
import { applyMoves, bestUnder, boardItems, innermostZoneId, makeItem, rng, separated, withHidden } from './arrangeFakeEngine'

const G = 30
const GRID = 22
const T0 = new Date(2026, 2, 2, 10).getTime()
type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>
type Rect = { x: number; y: number; width: number; height: number }
type ZoneRect = Rect & { id: string }

function input(items: ArrangeItem[], extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode: 'declutter',
    items,
    edges: [],
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all',
    ...extra
  }
}

function arranged(result: ArrangeResult, label = ''): Arranged {
  if (result.kind !== 'arranged') throw new Error(`${label} attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

function run(items: ArrangeItem[], extra: Partial<ArrangeInput> = {}, label = ''): { r: Arranged; t: DeclutterTrace } {
  const { result, trace } = declutterTrace(input(items, extra))
  return { r: arranged(result, label), t: trace }
}

/** Carte 260 × 118, ajoutée au rang `age`. */
function card(id: string, x: number, y: number, age: number, extra: Partial<ArrangeItem> = {}): ArrangeItem {
  return makeItem({ id, x, y, width: 260, height: 118, createdAt: T0 + age * 1000, ...extra })
}

function zone(id: string, x: number, y: number, width: number, height: number, extra: Partial<ArrangeItem> = {}): ArrangeItem {
  return makeItem({ id, kind: 'group', x, y, width, height, createdAt: T0, ...extra })
}

const moveOf = (r: Arranged, id: string): { x: number; y: number } | undefined => {
  const m = r.moves.find((move) => move.id === id)
  return m ? { x: m.x, y: m.y } : undefined
}

/** Multiple de la grille, jamais -0. */
const onGrid = (v: number): boolean => Number.isInteger(v / GRID) && !Object.is(v, -0)

const size = (v: number): number => (v > 0 ? v : 1)

const rectOf = (item: ArrangeItem, at?: { x: number; y: number }): Rect => ({
  x: at ? at.x : item.x,
  y: at ? at.y : item.y,
  width: size(item.width),
  height: size(item.height)
})

const strictOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const finite = (item: ArrangeItem): boolean => [item.x, item.y, item.width, item.height].every(Number.isFinite)

function zoneRects(items: ArrangeItem[]): ZoneRect[] {
  return items
    .filter((item) => item.kind === 'group')
    .map((z) => ({ id: z.id, x: z.x, y: z.y, width: z.storedWidth, height: z.storedHeight }))
    .filter((z) => [z.x, z.y, z.width, z.height].every(Number.isFinite) && z.width > 0 && z.height > 0)
}

/** Zones obstacles d'un élément de zone `key` (règle « tenues » de layoutByZones, version de test). */
function foreignZones(key: string, zones: ZoneRect[]): ZoneRect[] {
  const own = zones.find((z) => z.id === key)
  if (!own) return zones
  const area = (z: ZoneRect): number => z.width * z.height
  const outside = (z: ZoneRect): boolean => area(z) > area(own) || (area(z) === area(own) && z.id > own.id)
  const meets = (z: ZoneRect): boolean =>
    z.x <= own.x + own.width && own.x <= z.x + z.width && z.y <= own.y + own.height && own.y <= z.y + z.height
  return zones.filter((z) => z.id !== own.id && !(meets(z) && outside(z)))
}

/** 1re occurrence de chaque id (règle de la portée). */
function unique(items: ArrangeItem[]): ArrangeItem[] {
  const seen = new Set<string>()
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
}

/**
 * Contrôles du §2.4 (liste vide = conforme) : déplacements triés, d'éléments de la portée en
 * conflit, sur la grille ; aucun chevauchement strict entre éléments non retenus ; tout déplacé à
 * ≥ 30 px de tout autre élément et de toute zone étrangère, dans le cadre intérieur de sa zone ;
 * appartenance aux zones inchangée pour tous.
 */
function violations(items: ArrangeItem[], r: Arranged, selectedIds: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = []
  const all = unique(items)
  const zoneItems = all.filter((item) => item.kind === 'group')
  const zones = zoneRects(all)
  const boxes = all.filter((item) => item.kind !== 'group' && finite(item))
  const candidates = all.filter((item) => item.kind !== 'group' && item.hidden !== true)
  const selected = candidates.filter((item) => selectedIds.has(item.id))
  const pool = new Set((selected.length >= 2 ? selected : candidates).map((item) => item.id))
  const moveById = new Map(r.moves.map((m) => [m.id, m]))
  const kept = new Set(r.scopeIds.filter((id) => !moveById.has(id)))
  const ids = r.moves.map((m) => m.id)
  if (ids.join('\n') !== [...ids].sort().join('\n')) out.push('déplacements non triés par id')
  if (r.scopeIds.join('\n') !== [...r.scopeIds].sort().join('\n')) out.push('scopeIds non triés par id')
  if (r.kept !== kept.size) out.push(`kept ${r.kept} ≠ retenus de scopeIds ${kept.size}`)
  // Conflits d'entrée (force brute).
  const conflict = new Set<string>()
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (!pool.has(a.id) && !pool.has(b.id)) continue
      if (!strictOverlap(rectOf(a), rectOf(b))) continue
      if (pool.has(a.id)) conflict.add(a.id)
      if (pool.has(b.id)) conflict.add(b.id)
    }
  }
  const byId = new Map(all.map((item) => [item.id, item]))
  for (const m of r.moves) {
    const item = byId.get(m.id)
    if (!item) out.push(`id inconnu déplacé ${m.id}`)
    else if (item.kind === 'group') out.push(`zone déplacée ${m.id}`)
    else if (!pool.has(m.id)) out.push(`élément fixe déplacé ${m.id}`)
    else if (!conflict.has(m.id)) out.push(`élément sans conflit déplacé ${m.id}`)
    if (!onGrid(m.x) || !onGrid(m.y)) out.push(`hors grille ${m.id} (${m.x}, ${m.y})`)
  }
  const after = new Map(boxes.map((item) => [item.id, rectOf(item, moveById.get(item.id))]))
  // Aucun chevauchement strict entre éléments non retenus (paires avec au moins un rangeable).
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (!pool.has(a.id) && !pool.has(b.id)) continue
      if (kept.has(a.id) || kept.has(b.id)) continue
      if (strictOverlap(after.get(a.id)!, after.get(b.id)!)) out.push(`chevauchement ${a.id} / ${b.id}`)
    }
  }
  // Déplacés : ≥ 30 px de tout, zones étrangères comprises ; cadre intérieur de leur zone.
  for (const m of r.moves) {
    const item = byId.get(m.id)
    if (!item || item.kind === 'group') continue
    const rect = after.get(m.id)!
    for (const other of boxes) {
      if (other.id !== m.id && !separated(rect, after.get(other.id)!, G)) out.push(`à moins de 30 px ${m.id} / ${other.id}`)
    }
    const key = innermostZoneId(item, zoneItems)
    for (const z of foreignZones(key, zones)) if (!separated(rect, z, G)) out.push(`à moins de 30 px de la zone ${z.id} : ${m.id}`)
    if (key) {
      const f = zoneInnerFrame(zones.find((z) => z.id === key)!)
      if (rect.x < f.x || rect.y < f.y || rect.x + rect.width > f.x + f.width || rect.y + rect.height > f.y + f.height) {
        out.push(`hors du cadre intérieur de ${key} : ${m.id}`)
      }
    }
  }
  // Appartenance inchangée (centre, taille stockée).
  for (const item of boxes) {
    const m = moveById.get(item.id)
    if (!m) continue
    const z0 = innermostZoneId(item, zoneItems)
    const z1 = innermostZoneId({ ...item, x: m.x, y: m.y }, zoneItems)
    if (z0 !== z1) out.push(`changement de zone ${item.id} : « ${z0} » → « ${z1} »`)
  }
  return out
}

/** 2e passe sur le résultat appliqué : aucun déplacement, même `kept`. */
function expectStable(items: ArrangeItem[], r: Arranged, extra: Partial<ArrangeInput> = {}, label = ''): void {
  const again = run(applyMoves(items, r.moves), extra, label).r
  expect(again.moves, `${label} : 2e passe`).toEqual([])
  expect(again.kept, `${label} : kept de la 2e passe`).toBe(r.kept)
}

/** Mélange déterministe (Fisher-Yates). */
function shuffled<T>(list: T[], seed: number): T[] {
  const random = rng(seed)
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Rang de direction : 0 bas, 1 droite, 2 haut, 3 gauche (départage de la spec). */
function dirRank(dx: number, dy: number): number {
  if (dy > 0 && Math.abs(dy) >= Math.abs(dx)) return 0
  if (dx > 0 && Math.abs(dx) >= Math.abs(dy)) return 1
  if (dy < 0 && Math.abs(dy) >= Math.abs(dx)) return 2
  return 3
}

/**
 * Oracle par force brute : tous les points de grille à moins de `radius` de la position de
 * `moverId`, valides (≥ 30 px de toutes les autres boîtes à leur position d'entrée et des zones
 * étrangères, dans le cadre intérieur de sa zone, même zone), le meilleur selon (d², direction, Y, X).
 */
function oracle(items: ArrangeItem[], moverId: string, radius = 600): { x: number; y: number } | null {
  const all = unique(items)
  const mover = all.find((item) => item.id === moverId)!
  const zoneItems = all.filter((item) => item.kind === 'group')
  const zones = zoneRects(all)
  const others = all.filter((item) => item.kind !== 'group' && item.id !== moverId && finite(item)).map((item) => rectOf(item))
  const key = innermostZoneId(mover, zoneItems)
  const foreign = foreignZones(key, zones)
  const frame = key ? zoneInnerFrame(zones.find((z) => z.id === key)!) : null
  const w = size(mover.width)
  const h = size(mover.height)
  let best: { x: number; y: number; d2: number; dir: number } | null = null
  for (let jx = Math.ceil((mover.x - radius) / GRID); jx * GRID <= mover.x + radius; jx++) {
    for (let jy = Math.ceil((mover.y - radius) / GRID); jy * GRID <= mover.y + radius; jy++) {
      const x = jx * GRID
      const y = jy * GRID
      const dx = x - mover.x
      const dy = y - mover.y
      const d2 = dx * dx + dy * dy
      if (d2 > radius * radius) continue
      const rect = { x, y, width: w, height: h }
      if (frame && (x < frame.x || y < frame.y || x + w > frame.x + frame.width || y + h > frame.y + frame.height)) continue
      if (others.some((o) => !separated(rect, o, G))) continue
      if (foreign.some((z) => !separated(rect, z, G))) continue
      if (innermostZoneId({ ...mover, x, y }, zoneItems) !== key) continue
      const dir = dirRank(dx, dy)
      if (
        !best ||
        d2 < best.d2 ||
        (d2 === best.d2 && (dir < best.dir || (dir === best.dir && (y < best.y || (y === best.y && x < best.x)))))
      ) {
        best = { x, y, d2, dir }
      }
    }
  }
  return best ? { x: best.x + 0, y: best.y + 0 } : null
}

/** Pénétration minimale de `b` dans `a` (4 directions) : ce qu'il faut parcourir pour ne plus chevaucher. */
function minPenetration(a: Rect, b: Rect): number {
  return Math.min(a.y + a.height - b.y, b.y + b.height - a.y, a.x + a.width - b.x, b.x + b.width - a.x)
}

// ————————————————————————————————————————————————————————————————————————————————
describe('Désencombrer : cas exacts (T1 à T5)', () => {
  it('T1 : aucun chevauchement, bords qui se touchent compris → rien ne bouge', () => {
    const items = [card('A', 0, 0, 1), card('B', 260, 0, 2), card('C', 0, 118, 3), card('D', 2000, 2000, 4)]
    const { r, t } = run(items)
    expect(r).toEqual({ kind: 'arranged', moves: [], kept: 0, scopeIds: [], selection: false, declutter: true })
    expect(t.conflicts).toEqual([])
  })

  it('T2 : paire verticale A(0, 0), B(0, 88) → B en (0, 154), déplacement 66', () => {
    const { r, t } = run([card('A', 0, 0, 1), card('B', 0, 88, 2)])
    expect(r.moves).toEqual([{ id: 'B', x: 0, y: 154 }])
    expect(t.disp.get('B')).toBe(66)
    expect(r.scopeIds).toEqual(['B'])
  })

  it('T3 : paire horizontale A(0, 0), B(242, 22) → B en (308, 22)', () => {
    expect(run([card('A', 0, 0, 1), card('B', 242, 22, 2)]).r.moves).toEqual([{ id: 'B', x: 308, y: 22 }])
  })

  it('T4 : cinq doublons exacts en (110, 110) : A reste, B ↓, C ↑, D ↓↓, E →', () => {
    const items = ['A', 'B', 'C', 'D', 'E'].map((id, k) => card(id, 110, 110, k))
    const { r, t } = run(shuffled(items, 4))
    expect(r.moves).toEqual([
      { id: 'B', x: 110, y: 264 },
      { id: 'C', x: 110, y: -44 },
      { id: 'D', x: 110, y: 418 },
      { id: 'E', x: 418, y: 110 }
    ])
    expect(t.conflicts).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(violations(items, r)).toEqual([])
  })

  it('T5 : entrée hors grille A(0, 0), B(0, 100) → B en (0, 154), A inchangé au bit près', () => {
    const { r } = run([card('A', 0.3, 0.7, 1), card('B', 0, 100, 2)])
    expect(r.moves).toEqual([{ id: 'B', x: 0, y: 154 }])
    expect(moveOf(r, 'A')).toBeUndefined()
  })

  it('jamais -0 : un déplacé près de x = 0 rend 0', () => {
    const { r } = run([card('A', -5, 0, 1), card('B', -5, 50, 2)])
    expect(r.moves).toHaveLength(1)
    expect(Object.is(r.moves[0].x, 0)).toBe(true)
    expect(r.moves[0].y).toBe(154)
  })

  it('ordre de maintien : date d’ajout inconnue (0, négative, NaN, Infinity) = la plus ancienne, elle reste', () => {
    for (const createdAt of [0, -5, Number.NaN, Infinity]) {
      // A, de date inconnue, est au-dessus : s'il passait pour le plus récent, il monterait en (0, -110).
      const items = [card('A', 0, 0, 0, { createdAt }), card('B', 0, 50, 0, { createdAt: T0 })]
      const { r, t } = run(items, {}, `createdAt ${createdAt}`)
      expect(t.conflicts, `createdAt ${createdAt}`).toEqual(['A', 'B'])
      expect(r.moves, `createdAt ${createdAt}`).toEqual([{ id: 'B', x: 0, y: 154 }])
    }
  })

  it('tailles : détection et pose sur la taille de CALCUL (width/height), pas sur la taille stockée', () => {
    // B ne chevauche A que par sa largeur de calcul (260) : stockée (120), il finirait en x = -80.
    const items = [card('A', 0, 0, 1), card('B', -200, 0, 2, { storedWidth: 120 })]
    const { r, t } = run(items)
    expect(t.conflicts).toEqual(['A', 'B'])
    // À gauche de A, à 30 px au moins de son bord avec 260 de large : x ≤ -290, sur la grille -308.
    expect(r.moves).toEqual([{ id: 'B', x: -308, y: 0 }])
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })
})

describe('Désencombrer : obstacles (T6)', () => {
  it('un élément masqué sur un visible : seul le visible bouge', () => {
    const items = [card('H', 0, 0, 5, { hidden: true }), card('V', 0, 50, 1), card('W', 3000, 0, 2)]
    const { r } = run(items)
    expect(r.moves.map((m) => m.id)).toEqual(['V'])
    expect(violations(items, r)).toEqual([])
  })

  it('sélection de 2 ou plus : un élément non sélectionné ne bouge pas (obstacle), même le plus récent', () => {
    // C, non sélectionné, est le PLUS RÉCENT et chevauche A et B : rangeable, c'est lui qui
    // bougerait (A, le plus ancien, resterait). Hors sélection, il reste ; A et B s'écartent.
    const items = [card('C', 0, 0, 9), card('A', 0, 40, 1), card('B', 0, 80, 2), card('far', 5000, 0, 4)]
    const selectedIds = new Set(['A', 'B'])
    const { r, t } = run(items, { selectedIds })
    expect(r.selection).toBe(true)
    expect(t.conflicts).toEqual(['A', 'B'])
    expect(r.moves).toEqual([
      { id: 'A', x: 0, y: -154 },
      { id: 'B', x: 0, y: 154 }
    ])
    expect(moveOf(r, 'C')).toBeUndefined()
    expect(violations(items, r, selectedIds)).toEqual([])
    expectStable(items, r, { selectedIds }, 'sélection')
    // Sans sélection, le même tableau : A (le plus ancien) reste, C et B bougent.
    expect(run(items).r.moves.map((m) => m.id)).toEqual(['B', 'C'])
  })

  it('deux masqués qui se chevauchent : rien ne bouge', () => {
    const items = [card('H1', 0, 0, 1, { hidden: true }), card('H2', 10, 10, 2, { hidden: true }), card('A', 2000, 0, 3), card('B', 4000, 0, 4)]
    expect(run(items).r.moves).toEqual([])
  })

  it('une seule carte visible (le reste masqué) : rien à ranger (filtered)', () => {
    const items = [card('A', 0, 0, 1), card('H', 0, 0, 2, { hidden: true })]
    expect(arrangeBoard(input(items))).toEqual({ kind: 'nothing', reason: 'filtered' })
  })
})

describe('Désencombrer : zones (T7)', () => {
  it('(a) zone 700 × 560 avec 3 cartes superposées : toutes dans le cadre intérieur, kept = 0', () => {
    const items = [zone('Z', 0, 0, 700, 560), card('A', 100, 100, 1), card('B', 100, 100, 2), card('C', 100, 100, 3)]
    const { r } = run(items)
    expect(r.kept).toBe(0)
    expect(r.moves.map((m) => m.id)).toEqual(['B', 'C'])
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })

  it('(b) zone 420 × 300 avec 2 cartes superposées : kept = 1, rien ne bouge', () => {
    const items = [zone('Z', 0, 0, 420, 300), card('A', 60, 80, 1), card('B', 60, 80, 2)]
    const { r, t } = run(items)
    expect(r.moves).toEqual([])
    expect(r.kept).toBe(1)
    expect(t.kept).toEqual(['B'])
    expect(r.scopeIds).toEqual(['B'])
    expectStable(items, r)
  })

  it('(c) élément hors zone collé à une zone : une fois déplacé, à ≥ 30 px de la zone, centre hors zone', () => {
    const items = [zone('Z', 0, 0, 420, 300), card('A', 440, 0, 1), card('B', 430, 20, 2)]
    const { r } = run(items)
    expect(r.moves).toHaveLength(1)
    const b = moveOf(r, 'B')!
    expect(separated({ x: b.x, y: b.y, width: 260, height: 118 }, { x: 0, y: 0, width: 420, height: 300 }, G)).toBe(true)
    expect(b).toEqual(oracle(items, 'B'))
    expect(violations(items, r)).toEqual([])
  })

  it('(d) zones emboîtées : un membre de l’extérieure n’entre pas dans l’intérieure', () => {
    const items = [
      zone('O', 0, 0, 1400, 1000),
      zone('I', 100, 100, 500, 400),
      card('A', 620, 150, 1),
      card('B', 620, 150, 2),
      card('C', 620, 150, 3),
      card('D', 620, 150, 4)
    ]
    const { r } = run(items)
    expect(r.moves.length).toBe(3)
    expect(violations(items, r)).toEqual([])
    const zones = items.filter((item) => item.kind === 'group')
    for (const m of r.moves) {
      const item = items.find((i) => i.id === m.id)!
      expect(innermostZoneId({ ...item, x: m.x, y: m.y }, zones)).toBe('O')
      expect(separated({ x: m.x, y: m.y, width: 260, height: 118 }, { x: 100, y: 100, width: 500, height: 400 }, G)).toBe(true)
    }
    expectStable(items, r)
  })

  it('(e) élément plus grand que le cadre intérieur : retenu tout de suite', () => {
    const items = [zone('Z', 0, 0, 420, 300), makeItem({ id: 'A', x: 50, y: 60, width: 200, height: 100, createdAt: T0 }), makeItem({ id: 'B', x: 10, y: 80, width: 400, height: 118, createdAt: T0 + 5000 })]
    const { r, t } = run(items)
    expect(r.moves).toEqual([])
    expect(t.kept).toEqual(['B'])
    expect(r.kept).toBe(1)
  })

  it('(f) zones emboîtées : pour un membre de l’intérieure, la zone qui la contient n’est pas un obstacle', () => {
    // O contient I : pour un membre de I, O est « tenue ». Si elle faisait obstacle (≥ 30 px de
    // tout son rectangle), aucun point du cadre de I ne conviendrait : B et C seraient retenus.
    const items = [
      zone('O', 0, 0, 1600, 1200),
      zone('I', 100, 100, 900, 700),
      card('A', 420, 391, 1),
      card('B', 420, 391, 2),
      card('C', 420, 391, 3)
    ]
    const { r, t } = run(items)
    expect(r.kept).toBe(0)
    expect(t.retained).toEqual([])
    expect(r.moves).toEqual([
      { id: 'B', x: 418, y: 242 },
      { id: 'C', x: 418, y: 550 }
    ])
    const zones = items.filter((item) => item.kind === 'group')
    const frame = zoneInnerFrame({ id: 'I', x: 100, y: 100, width: 900, height: 700 })
    for (const m of r.moves) {
      const item = items.find((i) => i.id === m.id)!
      expect(innermostZoneId({ ...item, x: m.x, y: m.y }, zones), m.id).toBe('I')
      expect(m.x >= frame.x && m.y >= frame.y && m.x + 260 <= frame.x + frame.width && m.y + 118 <= frame.y + frame.height, m.id).toBe(true)
    }
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })

  it('(g) appartenance : centre en taille STOCKÉE (le centre de calcul serait hors de la zone)', () => {
    // B : largeur de calcul 260, stockée 120. Centre stocké x = 660, dans Z ; centre de calcul
    // x = 730, hors de Z. Membre de Z, il reste dans son cadre intérieur ; hors zone, il serait
    // parti à droite de Z (x ≥ 730).
    const items = [zone('Z', 0, 0, 700, 560), card('A', 400, 100, 1), card('B', 600, 120, 2, { storedWidth: 120 })]
    const { r } = run(items)
    expect(r.moves).toEqual([{ id: 'B', x: 418, y: 264 }])
    const zones = items.filter((item) => item.kind === 'group')
    expect(innermostZoneId({ ...items[2], x: 418, y: 264 }, zones)).toBe('Z')
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })

  it('zone masquée : reste une zone (obstacle), jamais déplacée', () => {
    const items = [zone('Z', 0, 0, 420, 300, { hidden: true }), card('A', 440, 0, 1), card('B', 430, 20, 2)]
    const { r } = run(items)
    expect(r.moves.some((m) => m.id === 'Z')).toBe(false)
    expect(violations(items, r)).toEqual([])
  })
})

describe('Désencombrer : gros élément (T8)', () => {
  it('image 800 × 600 plus récente posée sur 4 cartes : l’image reste, chaque carte sort au plus court', () => {
    const image = makeItem({ id: 'img', kind: 'image', x: 0, y: 0, width: 800, height: 600, createdAt: T0 + 99_000 })
    const cards = [card('c1', -100, 100, 1), card('c2', 640, 200, 2), card('c3', 300, -60, 3), card('c4', 300, 540, 4)]
    const items = [image, ...cards]
    const { r, t } = run(items)
    expect(moveOf(r, 'img')).toBeUndefined()
    expect(r.moves.map((m) => m.id)).toEqual(['c1', 'c2', 'c3', 'c4'])
    for (const c of cards) {
      const need = minPenetration(rectOf(image), rectOf(c)) + G
      expect(t.disp.get(c.id)!, c.id).toBeLessThanOrEqual(need + 25)
    }
    expect(violations(items, r)).toEqual([])
  })
})

describe('Désencombrer : repli sous la colonne (aucun point libre dans le rayon)', () => {
  /** Élément masqué de 10 000 × 10 000 centré sur l'origine : rien de libre à moins de 4 096 px. */
  const floor = (): ArrangeItem => card('H', -5000, -5000, 0, { width: 10_000, height: 10_000, hidden: true })

  it('deux cartes sur un grand masqué : posées sous la colonne, l’une sous l’autre, à 30 px', () => {
    const items = [floor(), card('A', 0, 0, 1), card('B', 0, 0, 2)]
    const { r, t } = run(items)
    expect(t.fallbacks).toEqual(['A', 'B'])
    // A : sous H (bas 5 000) + 30 → 5 030, sur la grille 5 038. B : sous A (5 038 + 118) + 30 → 5 186 → 5 192.
    expect(r.moves).toEqual([
      { id: 'A', x: 0, y: 5038 },
      { id: 'B', x: 0, y: 5192 }
    ])
    expect(r.kept).toBe(0)
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })

  it('une zone dans la colonne : évitée (30 px sous elle), le centre reste hors zone', () => {
    const items = [floor(), zone('Z', -100, 5100, 600, 400), card('A', 0, 0, 1), card('B', 0, 0, 2)]
    const { r, t } = run(items)
    expect(t.fallbacks).toEqual(['A', 'B'])
    // Sous Z (bas 5 500) + 30 → 5 530 → 5 544 ; B sous A : 5 544 + 118 + 30 → 5 692 → 5 698.
    expect(r.moves).toEqual([
      { id: 'A', x: 0, y: 5544 },
      { id: 'B', x: 0, y: 5698 }
    ])
    const zones = items.filter((item) => item.kind === 'group')
    for (const m of r.moves) expect(innermostZoneId({ ...items.find((i) => i.id === m.id)!, x: m.x, y: m.y }, zones), m.id).toBe('')
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })

  it('un gros élément VISIBLE de 9 000 × 9 000 : il reste, la carte passe dessous', () => {
    const image = makeItem({ id: 'img', kind: 'image', x: -4500, y: -4500, width: 9000, height: 9000, createdAt: T0 + 9000 })
    const items = [image, card('A', 0, 0, 1)]
    const { r, t } = run(items)
    expect(t.fallbacks).toEqual(['A'])
    expect(r.moves).toEqual([{ id: 'A', x: 0, y: 4532 }])
    expect(violations(items, r)).toEqual([])
    expectStable(items, r)
  })
})

describe('Désencombrer : oracle par force brute (T9)', () => {
  /** Treillis de cartes qui ne se chevauchent pas, + une carte neuve posée dessus ; zone ou masqués selon la graine. */
  function oracleBoard(seed: number): ArrangeItem[] {
    const random = rng(seed * 7 + 3)
    const items: ArrangeItem[] = []
    let age = 0
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        const width = 180 + Math.floor(random() * 120)
        const height = 60 + Math.floor(random() * 90)
        items.push(
          makeItem({
            id: `g${i}${j}`,
            x: i * 340 + Math.floor(random() * 30) + (seed % 2 ? 0.5 : 0),
            y: j * 210 + Math.floor(random() * 30),
            width,
            height,
            createdAt: T0 + age++ * 1000,
            hidden: seed % 4 === 2 && random() < 0.3
          })
        )
      }
    }
    if (seed % 3 === 0) items.push(zone('Z', -60, -80, 1300, 900))
    if (seed % 3 === 1) items.push(zone('Z', 700, 1100, 500, 300))
    const target = items[6 + Math.floor(random() * 12)]
    const width = 160 + Math.floor(random() * 120)
    const height = 60 + Math.floor(random() * 80)
    items.push(
      makeItem({
        id: 'new',
        x: target.x + Math.floor((random() - 0.5) * target.width) + 0.25,
        y: target.y + Math.floor((random() - 0.5) * target.height) + 0.75,
        width,
        height,
        createdAt: T0 + 999_000
      })
    )
    return items
  }

  // Rayon de la force brute : 1 200 px (la spec dit 600 ; dans ce treillis serré, le point libre
  // le plus proche est parfois un peu au-delà : la comparaison sur un disque plus grand est plus stricte).
  it('20 graines : un seul élément bouge, au même point que la force brute', () => {
    let compared = 0
    for (let seed = 1; seed <= 20; seed++) {
      const items = oracleBoard(seed)
      const { r } = run(items, {}, `graine ${seed}`)
      const expected = oracle(items, 'new', 1200)
      if (r.moves.length === 0) {
        // Membre d'une zone sans place : retenu, et la force brute n'en trouve pas non plus.
        expect(r.kept, `graine ${seed}`).toBe(1)
        expect(expected, `graine ${seed}`).toBeNull()
        continue
      }
      expect(r.moves.map((m) => m.id), `graine ${seed}`).toEqual(['new'])
      expect(expected, `graine ${seed} : point à moins de 1 200 px`).not.toBeNull()
      expect(moveOf(r, 'new'), `graine ${seed}`).toEqual(expected)
      expect(violations(items, r), `graine ${seed}`).toEqual([])
      compared++
    }
    expect(compared).toBeGreaterThanOrEqual(15)
  })
})

describe('Désencombrer : invariants, stabilité, déterminisme (T10 à T12)', () => {
  it('tableaux du banc (50 à 2 000 éléments, 0 ou 2 zones, masqués) : aucune violation, 2e passe = 0', () => {
    for (const n of [50, 200, 1000, 2000]) {
      for (const seed of n >= 1000 ? [1, 2] : [1, 2, 3, 4, 5]) {
        for (const zoneCount of [0, 2]) {
          const label = `n=${n}, graine ${seed}, ${zoneCount} zone(s)`
          const board = withHidden(boardItems(n, seed, 0.25, 0.3, zoneCount), 0.03, seed + 40)
          const { r, t } = run(board.items, {}, label)
          expect(t.conflicts.length, `${label} : il y a des conflits`).toBeGreaterThan(0)
          expect(violations(board.items, r), label).toEqual([])
          expect(t.fallbacks, `${label} : replis`).toEqual([])
          expectStable(board.items, r, {}, label)
        }
      }
    }
  })

  it('zones encombrées (retenus) : 2e passe = 0 déplacement, même kept', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const random = rng(seed)
      const items: ArrangeItem[] = [zone('Z1', 0, 0, 700, 520), zone('Z2', 900, 0, 500, 400), zone('Z3', 150, 120, 300, 260)]
      const count = 5 + (seed % 10)
      for (let k = 0; k < count; k++) {
        const inZ2 = random() < 0.4
        items.push(
          makeItem({
            id: `m${String(k).padStart(2, '0')}`,
            x: (inZ2 ? 950 : 40) + Math.floor(random() * 200),
            y: (inZ2 ? 60 : 60) + Math.floor(random() * 220),
            width: 160 + Math.floor(random() * 120),
            height: 60 + Math.floor(random() * 80),
            createdAt: T0 + Math.floor(random() * 5) * 1000
          })
        )
      }
      const label = `graine ${seed}`
      const { r } = run(items, {}, label)
      expect(violations(items, r), label).toEqual([])
      expectStable(items, r, {}, label)
    }
  })

  it('déterminisme : entrée mélangée → même résultat (trace comprise)', () => {
    const board = withHidden(boardItems(300, 9, 0.25, 0.3, 2), 0.05, 19)
    const one = declutterTrace(input(board.items))
    for (const seed of [1, 2, 3]) {
      const two = declutterTrace(input(shuffled(board.items, seed)))
      expect(two.result).toEqual(one.result)
      expect(two.trace).toEqual(one.trace)
    }
  })
})

describe('Désencombrer : déplacement borné (T13)', () => {
  it('200 paires isolées : déplacement ≤ pénétration minimale + 30 + 25', () => {
    const random = rng(2024)
    for (let k = 0; k < 200; k++) {
      const wa = 150 + Math.floor(random() * 250)
      const ha = 60 + Math.floor(random() * 200)
      const wb = 150 + Math.floor(random() * 250)
      const hb = 60 + Math.floor(random() * 200)
      const ax = Math.floor(random() * 3000) - 1500 + random()
      const ay = Math.floor(random() * 3000) - 1500 + random()
      const a = makeItem({ id: 'a', x: ax, y: ay, width: wa, height: ha, createdAt: T0 })
      const b = makeItem({
        id: 'b',
        x: ax + (random() - 0.5) * 1.8 * Math.min(wa, wb),
        y: ay + (random() - 0.5) * 1.8 * Math.min(ha, hb),
        width: wb,
        height: hb,
        createdAt: T0 + 1000
      })
      if (!strictOverlap(rectOf(a), rectOf(b))) continue
      const { r, t } = run([a, b], {}, `paire ${k}`)
      expect(r.moves.map((m) => m.id), `paire ${k}`).toEqual(['b'])
      const need = minPenetration(rectOf(a), rectOf(b)) + G
      expect(t.disp.get('b')!, `paire ${k}`).toBeLessThanOrEqual(need + 25)
    }
  })

  it('piles de k cartes identiques (2 à 120) : déplacement moyen ≤ √(k·(w+52)(h+52)/π), aucun repli', () => {
    for (const k of [2, 3, 5, 10, 30, 60, 120]) {
      const items = Array.from({ length: k }, (_, i) => card(`p${String(i).padStart(3, '0')}`, 500.5, 300.25, i))
      const { r, t } = run(items, {}, `pile ${k}`)
      expect(r.moves.length, `pile ${k}`).toBe(k - 1)
      expect(t.fallbacks, `pile ${k}`).toEqual([])
      const mean = [...t.disp.values()].reduce((s, d) => s + d, 0) / t.disp.size
      const bound = Math.sqrt((k * (260 + G + GRID) * (118 + G + GRID)) / Math.PI)
      expect(mean, `pile ${k}`).toBeLessThanOrEqual(bound)
      expect(violations(items, r), `pile ${k}`).toEqual([])
    }
  })

  it('tableau de 2 000 : déplacements mesurés (moyenne rapportée à la taille ≤ 1,5), aucun repli', () => {
    const board = withHidden(boardItems(2000, 7, 0.25, 0.3, 2), 0.02, 77)
    const { r, t } = run(board.items)
    const byId = new Map(board.items.map((item) => [item.id, item]))
    const ratios = r.moves.map((m) => {
      const item = byId.get(m.id)!
      return t.disp.get(m.id)! / (Math.min(item.width, item.height) + G + GRID)
    })
    const mean = ratios.reduce((s, v) => s + v, 0) / ratios.length
    expect(r.moves.length).toBeGreaterThan(100)
    expect(mean).toBeLessThanOrEqual(1.5)
    expect(Math.max(...t.disp.values())).toBeLessThan(DECLUTTER.searchRadius)
    expect(t.fallbacks).toEqual([])
  })
})

describe('Désencombrer : performances (T14)', () => {
  it('2 000 éléments (2 zones, 2 % masqués) en moins de 200 ms (meilleur de 3 après échauffement)', () => {
    const board = withHidden(boardItems(2000, 7, 0.25, 0.3, 2), 0.02, 77)
    const inp = input(board.items)
    expect(bestUnder(() => arrangeBoard(inp), 200)).toBeLessThan(200)
  })

  it('pile de 120 en moins de 50 ms ; pile de 1 000 dans une petite zone : se termine, kept = 999', () => {
    const pile = Array.from({ length: 120 }, (_, i) => card(`p${String(i).padStart(3, '0')}`, 0, 0, i))
    expect(bestUnder(() => declutterTrace(input(pile)), 50)).toBeLessThan(50)
    const crowd = [zone('Z', 0, 0, 420, 300), ...Array.from({ length: 1000 }, (_, i) => card(`q${String(i).padStart(4, '0')}`, 60, 80, i))]
    const start = performance.now()
    const { r } = run(crowd)
    expect(performance.now() - start).toBeLessThan(5000)
    expect(r.moves).toEqual([])
    expect(r.kept).toBe(999)
  })

  // Constat R1 de la relecture. Avant la mémoire des rangées : 2 000 cartes à densité 1 ≈ 0,8 s,
  // à densité 2 ≈ 1,4 s, pile de 2 000 ≈ 2,3 s. Après : ≈ 40 à 70 ms, 50 à 80 ms, 150 à 210 ms.
  // Plafonds = objectifs du lot (200 ms, 500 ms), avec de la marge.
  /** n cartes 260 × 118 tirées dans un carré de surface n·260·118 / densité. */
  function denseBoard(n: number, density: number, seed: number): ArrangeItem[] {
    const random = rng(seed)
    const side = Math.sqrt((n * 260 * 118) / density)
    return Array.from({ length: n }, (_, i) => card(`d${String(i).padStart(4, '0')}`, Math.round(random() * side), Math.round(random() * side), i))
  }

  it('2 000 cartes à densité 1 en moins de 200 ms ; aucune violation, 2e passe = 0', () => {
    const items = denseBoard(2000, 1, 101)
    const inp = input(items)
    expect(bestUnder(() => declutterTrace(inp), 200)).toBeLessThan(200)
    const { r, t } = run(items)
    expect(t.movers.length).toBeGreaterThan(1000)
    expect(violations(items, r)).toEqual([])
    expectStable(items, r, {}, 'densité 1')
  })

  it('2 000 cartes à densité 2 en moins de 500 ms', () => {
    const inp = input(denseBoard(2000, 2, 102))
    expect(bestUnder(() => declutterTrace(inp), 500)).toBeLessThan(500)
  })

  it('pile de 2 000 cartes en moins de 500 ms, dates d’ajout égales comprises', () => {
    const pile = Array.from({ length: 2000 }, (_, i) => card(`p${String(i).padStart(4, '0')}`, 0, 0, i))
    const inp = input(pile)
    expect(bestUnder(() => declutterTrace(inp), 500)).toBeLessThan(500)
    const same = input(pile.map((item) => ({ ...item, createdAt: T0 })))
    expect(bestUnder(() => declutterTrace(same), 500)).toBeLessThan(500)
  })

  // Constat P1 de la relecture : la mémoire ne servait qu'aux hauteurs partagées par au moins 16
  // cartes en conflit. Avec des hauteurs toutes différentes (mesurées, fiches, images), le calcul
  // restait presque aussi lent qu'avant la mémoire : ≈ 0,7 s à densité 1, ≈ 2,4 s pour une pile.
  // Après : ≈ 120 ms et ≈ 290 ms.
  /** n cartes 260 × h (h entier tiré entre hMin et hMax) dans un carré de surface Σ aires / densité. */
  function variedBoard(n: number, density: number, seed: number, hMin: number, hMax: number): ArrangeItem[] {
    const random = rng(seed)
    const heights = Array.from({ length: n }, () => hMin + Math.floor(random() * (hMax - hMin + 1)))
    const side = Math.sqrt((260 * heights.reduce((sum, h) => sum + h, 0)) / density)
    return heights.map((height, i) => card(`v${String(i).padStart(4, '0')}`, Math.round(random() * side), Math.round(random() * side), i, { height }))
  }

  it('2 000 cartes de hauteurs variées (80 à 600 px) à densité 1 en moins de 400 ms ; aucune violation, 2e passe = 0', () => {
    const items = variedBoard(2000, 1, 7, 80, 600)
    const inp = input(items)
    expect(bestUnder(() => declutterTrace(inp), 400)).toBeLessThan(400)
    const { r, t } = run(items)
    expect(t.movers.length).toBeGreaterThan(1000)
    expect(violations(items, r)).toEqual([])
    expectStable(items, r, {}, 'hauteurs variées')
  })

  it('pile de 2 000 cartes de hauteurs variées (118 à 600 px) en moins de 800 ms', () => {
    const pile = Array.from({ length: 2000 }, (_, i) => card(`p${String(i).padStart(4, '0')}`, 0, 0, i, { height: 118 + ((i * 53) % 483) }))
    const inp = input(pile)
    expect(bestUnder(() => declutterTrace(inp), 800)).toBeLessThan(800)
  })
})

describe('Désencombrer : grille de résultats d’un module qui grandit (U1, limite assumée du §2.3)', () => {
  /**
   * Grille posée comme lib/moduleResults.ts : placeAround (6 colonnes, écart 40) à droite d'une
   * graine 260 × 130 en (0, 0) ; `count` fiches de 130 px de haut, ajoutées dans l'ordre (ou toutes
   * à la même date). Une fiche grandit (champs chargés après coup) : l'écart de 40 px l'absorbe ;
   * au-delà, elle chevauche la fiche du dessous. Seule celle-ci bouge, au point libre le plus
   * proche. Ce point dépend de la place de cette fiche dans la grille, donc du nombre de rangées
   * (constat P2 de la relecture) :
   * - dans la DERNIÈRE rangée, rien n'est dessous : elle descend dans sa colonne, juste sous la
   *   fiche agrandie (à 30 px, calée sur la grille), de 34 à 79 px selon la hausse ;
   * - dans une rangée du MILIEU, descendre demanderait de pousser les fiches d'en dessous, ce que
   *   « Désencombrer » ne fait jamais : elle saute hors de la grille, au-dessus de la 1re rangée,
   *   à côté de la grille ou sous la dernière rangée (dans sa colonne), de 294 à 516 px selon le
   *   nombre de rangées.
   * C'est la limite assumée du §2.3.
   */
  function resultGrid(count: number, width: number, grownId: string, grow: number, sameDate: boolean): ArrangeItem[] {
    const ids = Array.from({ length: count }, (_, k) => `r${String(k).padStart(2, '0')}`)
    const at = placeAround({ id: 'seed', x: 0, y: 0, width: 260, height: 130 }, ids.map((id) => ({ id, width, height: 130 })), [], { gap: 40 })
    return [
      card('seed', 0, 0, 0, { height: 130 }),
      ...ids.map((id, k) => card(id, at.get(id)!.x, at.get(id)!.y, sameDate ? 1 : k + 1, { width, height: id === grownId ? 130 + grow : 130 }))
    ]
  }

  it('une fiche qui grandit de 40 px au plus : rien ne bouge (2, 4 et 6 rangées)', () => {
    for (const count of [12, 24, 36]) {
      for (const width of [260, 340]) {
        for (const grownId of ['r00', 'r02', 'r05', 'r07']) {
          expect(run(resultGrid(count, width, grownId, 40, false)).r.moves, `${count} fiches, ${width} ${grownId}`).toEqual([])
        }
      }
    }
  })

  // [fiches, largeur, fiche qui grandit, fiche du dessous, position avant, x après, y après pour +41, +45, +72 px]
  const lastRow: Array<[number, number, string, string, { x: number; y: number }, number, [number, number, number]]> = [
    [12, 340, 'r00', 'r06', { x: 340, y: 170 }, 330, [220, 220, 242]],
    [12, 340, 'r02', 'r08', { x: 1100, y: 170 }, 1100, [220, 220, 242]],
    [12, 260, 'r05', 'r11', { x: 1840, y: 170 }, 1848, [220, 220, 242]],
    [18, 340, 'r07', 'r13', { x: 720, y: 340 }, 726, [374, 396, 418]],
    [18, 260, 'r06', 'r12', { x: 340, y: 340 }, 330, [374, 396, 418]]
  ]

  it('fiche du dessous dans la dernière rangée : elle descend dans sa colonne, juste sous la fiche agrandie', () => {
    for (const [count, width, grownId, belowId, from, x, ys] of lastRow) {
      for (const [k, grow] of [41, 45, 72].entries()) {
        for (const sameDate of [false, true]) {
          const label = `${count} fiches, largeur ${width}, ${grownId} +${grow}${sameDate ? ', même date' : ''}`
          const items = resultGrid(count, width, grownId, grow, sameDate)
          const below = items.find((item) => item.id === belowId)!
          const grown = items.find((item) => item.id === grownId)!
          expect({ x: below.x, y: below.y }, label).toEqual(from)
          const { r } = run(items, {}, label)
          expect(r.moves, label).toEqual([{ id: belowId, x, y: ys[k] }])
          expect(r.kept, label).toBe(0)
          // Sa colonne (à moins d'un pas de grille) ; à 30 px sous la fiche agrandie, plus le calage.
          expect(Math.abs(x - from.x), label).toBeLessThanOrEqual(GRID)
          const gap = ys[k] - (grown.y + grown.height)
          expect(gap >= G && gap < G + GRID, `${label} : écart ${gap}`).toBe(true)
          expect(violations(items, r), label).toEqual([])
          expectStable(items, r, {}, label)
        }
      }
    }
  })

  // [fiches, largeur, fiche qui grandit, fiche du dessous, position avant, position après, distance arrondie]
  const middleRow: Array<[number, number, string, string, { x: number; y: number }, { x: number; y: number }, number]> = [
    // 4 rangées : au-dessus de la 1re rangée (y = −176) ou à côté de la grille.
    [24, 340, 'r00', 'r06', { x: 340, y: 170 }, { x: 330, y: -176 }, 346],
    [24, 340, 'r02', 'r08', { x: 1100, y: 170 }, { x: 1100, y: -176 }, 346],
    [24, 340, 'r05', 'r11', { x: 2240, y: 170 }, { x: 2244, y: -176 }, 346],
    [24, 260, 'r00', 'r06', { x: 340, y: 170 }, { x: 44, y: 176 }, 296],
    [24, 260, 'r02', 'r08', { x: 940, y: 170 }, { x: 946, y: -176 }, 346],
    [24, 260, 'r05', 'r11', { x: 1840, y: 170 }, { x: 2134, y: 176 }, 294],
    // Sous la dernière rangée, dans sa colonne (3 et 4 rangées).
    [18, 340, 'r00', 'r06', { x: 340, y: 170 }, { x: 330, y: 506 }, 336],
    [24, 340, 'r07', 'r13', { x: 720, y: 340 }, { x: 726, y: 682 }, 342],
    // 6 rangées : à gauche de la grille, ou au-dessus d'elle à 516 px.
    [36, 340, 'r06', 'r12', { x: 340, y: 340 }, { x: -44, y: 330 }, 384],
    [36, 340, 'r07', 'r13', { x: 720, y: 340 }, { x: 726, y: -176 }, 516]
  ]

  it('fiche du dessous dans une rangée du milieu (+41, +45, +72 px) : elle sort de la grille, à un point figé ; aucun chevauchement, 2e passe = 0', () => {
    for (const [count, width, grownId, belowId, from, to, distance] of middleRow) {
      for (const grow of [41, 45, 72]) {
        for (const sameDate of [false, true]) {
          const label = `${count} fiches, largeur ${width}, ${grownId} +${grow}${sameDate ? ', même date' : ''}`
          const items = resultGrid(count, width, grownId, grow, sameDate)
          const below = items.find((item) => item.id === belowId)!
          expect({ x: below.x, y: below.y }, label).toEqual(from)
          const { r } = run(items, {}, label)
          expect(r.moves, label).toEqual([{ id: belowId, ...to }])
          expect(r.kept, label).toBe(0)
          expect(Math.round(Math.hypot(to.x - from.x, to.y - from.y)), label).toBe(distance)
          expect(violations(items, r), label).toEqual([])
          expectStable(items, r, {}, label)
        }
      }
    }
  })
})

describe('Désencombrer : robustesse (T15)', () => {
  it('NaN, Infinity, tailles ≤ 0, ids en double, entrée vide, grille invalide', () => {
    expect(arrangeBoard(input([]))).toEqual({ kind: 'nothing', reason: 'tooFew' })
    const items = [
      card('A', 0, 0, 1),
      card('B', 0, 50, 2),
      card('nan', Number.NaN, 0, 3),
      card('inf', 0, 0, 4, { width: Infinity }),
      makeItem({ id: 'zero', x: 100, y: 60, width: 0, height: -5, createdAt: T0 + 5000 }),
      card('B', 900, 900, 9)
    ]
    for (const grid of [undefined, Number.NaN, 0, -5, Infinity]) {
      const { r } = run(items, { grid: grid as number })
      expect(r.moves.map((m) => m.id)).toEqual(['B', 'zero'])
      for (const m of r.moves) {
        expect(onGrid(m.x)).toBe(true)
        expect(onGrid(m.y)).toBe(true)
      }
      expect(violations(items.filter((i) => i.id !== 'nan' && i.id !== 'inf'), r)).toEqual([])
    }
    // Zone de taille stockée invalide : ignorée.
    const badZone = [zone('Z', 0, 0, Number.NaN, 300), card('A', 0, 0, 1), card('B', 0, 0, 2)]
    expect(run(badZone).r.moves).toHaveLength(1)
  })

  it('grille valide (≥ 1 px) : appliquée, par l’aiguillage comme en direct ; en dessous de 1 px : 22', () => {
    const pair = [card('A', 0, 0, 1), card('B', 0, 88, 2)]
    // Grille de 20 : sous A (118 + 30 = 148), sur la grille 160 (et non 154 avec 22).
    expect(run(pair, { grid: 20 }).r.moves).toEqual([{ id: 'B', x: 0, y: 160 }])
    expect(arranged(arrangeBoard(input(pair, { grid: 20 }))).moves).toEqual([{ id: 'B', x: 0, y: 160 }])
    expect(run(pair, { grid: 1 }).r.moves).toEqual([{ id: 'B', x: 0, y: 148 }])
    // Grille de moins d'un pixel (l'aiguillage l'accepte, > 0) : la recherche exacte serait
    // démesurée (0,000 001 px : plus de 25 s pour 2 cartes) ; on prend 22.
    for (const grid of [0.5, 1e-6, 1e-12, Number.MIN_VALUE]) {
      expect(run(pair, { grid }).r.moves, `grille ${grid}`).toEqual([{ id: 'B', x: 0, y: 154 }])
      expect(arranged(arrangeBoard(input(pair, { grid }))).moves, `grille ${grid} (aiguillage)`).toEqual([{ id: 'B', x: 0, y: 154 }])
    }
  })

  // Une régression ici ne fait pas échouer le test : elle le fait tourner sans fin (le calcul est
  // synchrone). Les deux cas se terminaient en quelques millisecondes avant la boucle infinie.
  it('coordonnées démesurées (≥ 2^53 pas de grille) : la recherche se termine (repli hors zone, retenu en zone)', () => {
    // Indices de grille au-delà de 2^53 : `k++` ne changerait plus rien. Hors zone : repli sous la colonne.
    const far = [card('A', 1e18, 0, 1), card('B', 1e18, 50, 2), card('C', 0, 0, 3)]
    const start = performance.now()
    const res = arranged(arrangeBoard(input(far)))
    expect(performance.now() - start).toBeLessThan(1000)
    expect(res.moves.map((m) => m.id)).toEqual(['B'])
    expect(res.moves[0].y).toBe(154)
    expect(Math.abs(res.moves[0].x - 1e18)).toBeLessThanOrEqual(GRID)
    expect(declutterTrace(input(far)).trace.fallbacks).toEqual(['B'])
    // Membre d'une zone aussi lointaine : retenu en place.
    const zoned = [zone('Z', 1e18, 0, 4000, 4000), card('A', 1e18 + 100, 100, 1), card('B', 1e18 + 100, 150, 2)]
    const { r, t } = run(zoned)
    expect(r.moves).toEqual([])
    expect(r.kept).toBe(1)
    expect(t.kept).toEqual(['B'])
    // Juste sous la borne (2^52 pas de grille de 1 px, moins le rayon) : recherche normale.
    const edge = 2 ** 52 - DECLUTTER.searchRadius - 1024
    const near = run([card('A', edge, 0, 1), card('B', edge, 50, 2)], { grid: 1 })
    expect(near.r.moves).toEqual([{ id: 'B', x: edge, y: 148 }])
    expect(near.t.fallbacks).toEqual([])
  })

  // Même risque (une régression fait tourner le test sans fin) : un élément un peu plus haut que la
  // hauteur mémorisée lit les seaux des hauts de boîte, de (rangée + hq) / 128 à (rangée + h) / 128.
  // Avec des hauteurs de 2^58 px et plus (fichier importé), ces indices dépassaient 2^53 et `kk++` ne
  // les faisait plus avancer : le calcul ne se terminait pas. Résultat attendu = celui d'avant la
  // mémoire des rangées (comparé hors du dépôt).
  it('hauteurs démesurées (2^58, 2^60 px) : la recherche se termine, même résultat qu’avant la mémoire', () => {
    for (const [height, taller] of [
      [2 ** 58, 2 ** 58 + 64],
      [2 ** 60, 2 ** 60 + 256]
    ]) {
      const label = `hauteur 2^${Math.log2(height)}`
      const items = [
        ...Array.from({ length: 20 }, (_, k) => card(`h${String(k).padStart(2, '0')}`, k * 10, 0, k, { height })),
        card('zz', 5, 3, 100, { height: taller })
      ]
      const start = performance.now()
      const { r, t } = run(items, {}, label)
      expect(performance.now() - start, label).toBeLessThan(1000)
      expect(t.conflicts, label).toHaveLength(21)
      expect(r.moves, label).toHaveLength(20)
      expect(r.moves.slice(0, 3), label).toEqual([
        { id: 'h01', x: -308, y: 0 },
        { id: 'h02', x: 484, y: 0 },
        { id: 'h03', x: -616, y: 0 }
      ])
      expect(r.kept, label).toBe(0)
      expect(t.fallbacks, label).toEqual([])
    }
  })
})

describe('Désencombrer : pureté (T12)', () => {
  it('ni horloge ni hasard dans declutter.ts, buckets.ts et index.ts', () => {
    for (const file of ['declutter.ts', 'buckets.ts', 'index.ts']) {
      // Le code seul : les commentaires peuvent nommer ces fonctions (« aucune lecture de `Date.now()` »).
      const source = readFileSync(resolve(__dirname, '../src/renderer/src/lib/arrange', file), 'utf8')
        .replace(/\r\n/g, '\n')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
      expect(source, file).not.toMatch(/Date\.now\(|Math\.random\(|performance\.now\(/)
    }
  })
})

describe('Désencombrer : forme du résultat (T16)', () => {
  it('« arranged » ; jamais « confirm » ni zoneSizes, added, event ; scopeIds = déplacés ∪ retenus', () => {
    const items = [
      zone('Z', 3000, 0, 420, 300),
      card('z1', 3060, 80, 1),
      card('z2', 3060, 80, 2),
      card('u3', 0, 0, 3),
      card('u1', 10, 10, 4),
      card('u2', 20, 20, 5)
    ]
    const ask = input(items, { unlinkedChoice: 'ask' })
    const res = arranged(arrangeBoard(ask))
    expect(res.declutter).toBe(true)
    expect(res.zoneSizes).toBeUndefined()
    expect(res.added).toBeUndefined()
    expect(res.event).toBeUndefined()
    expect(res.moves.map((m) => m.id)).toEqual(['u1', 'u2'])
    expect(res.kept).toBe(1)
    expect(res.scopeIds).toEqual(['u1', 'u2', 'z2'])
    expect(res).toEqual(declutterTrace(ask).result)
    // L'aiguillage reconnaît le mode (sinon Intelligent, qui rangerait tout).
    expect(res.moves.some((m) => m.id === 'u3' || m.id === 'z1')).toBe(false)
  })
})

describe('Désencombrer : reprises et compte des retenus (T11)', () => {
  /**
   * Zone pleine + grands éléments hors zone qui débordent dans son bas, posés sur un élément plus
   * ancien : en s'écartant, ils libèrent de la place, et des retenus bougent dans les reprises.
   */
  function crowdedZone(seed: number): ArrangeItem[] {
    const random = rng(seed)
    const items: ArrangeItem[] = [zone('Z', 0, 0, 520, 380)]
    const count = 3 + (seed % 5)
    for (let k = 0; k < count; k++) {
      items.push(
        makeItem({
          id: `m${k}`,
          x: 22 + Math.floor(random() * 260),
          y: 44 + Math.floor(random() * 200),
          width: 120 + Math.floor(random() * 140),
          height: 50 + Math.floor(random() * 70),
          createdAt: T0 + Math.floor(random() * 9) * 1000
        })
      )
    }
    for (let k = 0; k < 2; k++) {
      items.push(
        makeItem({
          id: `h${k}`,
          x: Math.floor(random() * 400),
          y: 200 + Math.floor(random() * 150),
          width: 200 + Math.floor(random() * 200),
          height: 300 + Math.floor(random() * 100),
          createdAt: T0 + Math.floor(random() * 9) * 1000
        })
      )
    }
    items.push(makeItem({ id: 'o', x: Math.floor(random() * 300), y: 420 + Math.floor(random() * 100), width: 300, height: 150, createdAt: T0 - 1000 }))
    return items
  }

  it('700 tableaux : aucune violation, 2e passe = 0 déplacement et même kept', () => {
    let withRetries = 0
    let trimmed = 0
    for (let seed = 1; seed <= 700; seed++) {
      const items = crowdedZone(seed)
      const label = `graine ${seed}`
      const { r, t } = run(items, {}, label)
      expect(violations(items, r), label).toEqual([])
      expect(t.retained, label).toEqual(expect.arrayContaining(t.kept))
      if (t.rounds > 1) withRetries++
      if (t.retained.length !== t.kept.length) trimmed++
      expectStable(items, r, {}, label)
    }
    // Les deux mécanismes sont bien exercés.
    expect(withRetries).toBeGreaterThan(50)
    expect(trimmed).toBeGreaterThan(0)
  })

  it('graine 268 : un retenu dont le seul chevauchement restant touche un élément plus loin dans l’ordre n’est pas compté', () => {
    const items = crowdedZone(268)
    const { r, t } = run(items)
    expect(t.rounds).toBe(3)
    expect(t.retained).toEqual(['m0', 'm2'])
    expect(t.kept).toEqual(['m0'])
    expect(r.kept).toBe(1)
    expectStable(items, r)
  })
})
