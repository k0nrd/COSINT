/**
 * Rangement automatique — mode « Par date de mise sur le tableau » avec le VRAI moteur
 * (lib/autoLayout.ts, lot MOTEUR) : §6.2-15 à 6.2-17, 6.2-19 et 6.2-20.
 * T-0001 (spec-links §3) : hors zone, une bande plus allongée que 3:1 prend des sous-colonnes
 * plus hautes (lib/arrange/shape.ts) ; dans une zone, rien ne change (N-D1, N-D2 ci-dessous).
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard, defaultEngine } from '@/lib/arrange'
import { bucketKey, chooseBucketUnit, planBuckets } from '@/lib/arrange/buckets'
import { createdAtKey, titleKey } from '@/lib/arrange/families'
import type { ArrangeInput, ArrangeItem, ArrangeResult, BucketUnit, TimeBucket } from '@/lib/arrange/types'
import {
  applyMoves,
  arrangeViolations,
  bboxOf,
  boardItems,
  innermostZoneId,
  perfMs,
  rng,
  subzoneCornerBoard,
  withHidden,
  withoutOrderedRegions,
  type TestBoard
} from './arrangeFakeEngine'

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

function arranged(result: ArrangeResult, label = ''): Extract<ArrangeResult, { kind: 'arranged' }> {
  if (result.kind !== 'arranged') throw new Error(`${label} attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

function boardInput(board: TestBoard, bucket: TimeBucket = 'auto', extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode: 'added',
    items: board.items,
    edges: board.edges,
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket },
    unlinkedChoice: 'all',
    ...extra
  }
}

const cmp = (a: number | string, b: number | string): number => (a < b ? -1 : a > b ? 1 : 0)
const byAdded = (a: ArrangeItem, b: ArrangeItem): number =>
  cmp(createdAtKey(a.createdAt), createdAtKey(b.createdAt)) || cmp(titleKey(a.title), titleKey(b.title)) || cmp(a.id, b.id)

/** Colonnes (clé de tranche → éléments) dans l'ordre chronologique, « inconnue » en dernier. */
/** T-0019 : `BucketUnit` contient aussi 'year' (mode event seulement ; jamais choisi pour 'added'). */
function columnsOf(items: ArrangeItem[], unit: BucketUnit): Array<{ key: string; items: ArrangeItem[] }> {
  const map = new Map<string, ArrangeItem[]>()
  for (const item of items) {
    const key = bucketKey(item.createdAt, unit) ?? '~unknown'
    map.set(key, [...(map.get(key) ?? []), item])
  }
  return [...map.keys()].sort(cmp).map((key) => ({ key, items: map.get(key)! }))
}

/** Lecture d'une colonne : sous-colonne par sous-colonne (x), puis de haut en bas (y). */
const readingOrder = (items: ArrangeItem[]): string[] =>
  [...items].sort((a, b) => cmp(a.x, b.x) || cmp(a.y, b.y)).map((item) => item.id)
/** Ordre d'ajout attendu dans une colonne : (createdAtKey, titleKey, id). */
const addedOrder = (items: ArrangeItem[]): string[] => [...items].sort(byAdded).map((item) => item.id)

/** Rapport long / court de la boîte des éléments. */
function ratioOf(items: ArrangeItem[]): number {
  const box = bboxOf(items)
  return Math.max(box.width / box.height, box.height / box.width)
}

/** Nombre d'éléments de chaque sous-colonne (même x) d'une colonne, de gauche à droite. */
function subColumnCounts(items: ArrangeItem[]): number[] {
  const perX = new Map<number, number>()
  for (const item of items) perX.set(item.x, (perX.get(item.x) ?? 0) + 1)
  return [...perX.entries()].sort((a, b) => cmp(a[0], b[0])).map(([, count]) => count)
}

/**
 * Hauteur des sous-colonnes OBSERVÉE (T-0001) : R = la plus grande sous-colonne, et dans chaque
 * colonne toutes les sous-colonnes sont pleines (= R) sauf la dernière. R est ensuite comparé à
 * R0 = planBuckets(portée).rowsMax : 'exact' exige R = R0 (dans une zone, R0 ne change pas),
 * 'atLeast' accepte R ≥ R0 (hors zone, une bande trop allongée prend des colonnes plus hautes).
 * Dans les deux cas, si toutes les colonnes tiennent dans R0, R vaut la plus longue colonne.
 * Volontairement sans appeler chooseDateRows : l'assertion ne recopie pas le calcul qu'elle
 * vérifie (sinon elle serait circulaire). Rend R.
 */
function expectRowHeight(
  columns: Array<{ key: string; items: ArrangeItem[] }>,
  R0: number,
  rule: 'exact' | 'atLeast',
  label: string
): number {
  const counts = columns.map((column) => subColumnCounts(column.items))
  const R = Math.max(...counts.flat())
  columns.forEach((column, i) => {
    const full = counts[i].slice(0, -1)
    expect(full, `${label} : ${column.key}, sous-colonnes pleines sauf la dernière`).toEqual(full.map(() => R))
  })
  const longest = Math.max(...columns.map((column) => column.items.length))
  const fitsR0 = longest <= R0 && R === longest
  if (rule === 'exact') expect(R === R0 || fitsR0, `${label} : R = ${R}, R0 = ${R0}`).toBe(true)
  else expect(R >= R0 || fitsR0, `${label} : R = ${R}, R0 = ${R0}`).toBe(true)
  return R
}

describe('mode Par date (vrai moteur)', () => {
  it('2ᵉ passe à tailles fixes = 0 déplacement (10 graines, 2 zones)', () => {
    for (const seed of SEEDS) {
      const board = withHidden(boardItems(120, seed, 0.25, 0.3, 2), 0.04, seed + 500)
      const first = arranged(arrangeBoard(boardInput(board)), `graine ${seed}`)
      const after = applyMoves(board.items, first.moves)
      expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves, `graine ${seed}`).toEqual([])
    }
  })

  it('zones respectées, rien de masqué ni de zone déplacé, aucun chevauchement', () => {
    for (const seed of SEEDS) {
      const board = withHidden(boardItems(120, seed, 0.25, 0.3, 2), 0.04, seed + 500)
      const res = arranged(arrangeBoard(boardInput(board)), `graine ${seed}`)
      expect(arrangeViolations(board.items, res.moves, res.scopeIds), `graine ${seed}`).toEqual([])
    }
  })

  // T-0001 (spec-links §3 et §5.3 n° 6) : hors zone, une bande plus allongée que 3:1 prend des
  // sous-colonnes plus hautes que R0 (lib/arrange/shape.ts). L'ancienne borne « chaque
  // sous-colonne ≤ max(8, ⌈√(plus longue colonne)⌉) » tombait donc (13 > 8). Elle est remplacée
  // par la règle sur la hauteur OBSERVÉE (expectRowHeight, R ≥ R0, sans appeler chooseDateRows),
  // et la bande est désormais bornée à 3:1 (4,15 à 4,44:1 avant ; mesuré 1,44 à 1,95:1).
  // Le reste est gardé : résumé exact, ≤ 12 colonnes, x strictement croissant, ordre d'ajout.
  it('colonnes de gauche à droite par tranche, « inconnue » en dernier ; résumé exact (§6.2-19)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const board = boardItems(120, seed, 0.25, 0.3, 0)
      const res = arranged(arrangeBoard(boardInput(board)), `graine ${seed}`)
      const after = applyMoves(board.items, res.moves)
      const unit = chooseBucketUnit(board.items, 'auto')
      const columns = columnsOf(after, unit)
      expect(res.added, `graine ${seed}`).toEqual({
        unit,
        columns: columns.length,
        unknown: columns[columns.length - 1].key === '~unknown'
      })
      expect(res.added?.unknown).toBe(true) // 5 % de dates inconnues dans le banc
      expect(columns.length).toBeLessThanOrEqual(12)
      for (let i = 1; i < columns.length; i++) {
        const left = bboxOf(columns[i - 1].items)
        const right = bboxOf(columns[i].items)
        expect(right.x, `graine ${seed} : colonne ${columns[i].key}`).toBeGreaterThan(left.x + left.width)
      }
      // Dans une colonne : haut → bas puis sous-colonne suivante = ordre d'ajout.
      for (const column of columns) {
        const reading = [...column.items].sort((a, b) => a.x - b.x || a.y - b.y).map((item) => item.id)
        expect(reading, `graine ${seed} : ${column.key}`).toEqual([...column.items].sort(byAdded).map((item) => item.id))
      }
      // Une seule hauteur de sous-colonne R, observée, avec R ≥ R0 (voir le commentaire du test).
      expectRowHeight(columns, planBuckets(board.items, 'auto').rowsMax, 'atLeast', `graine ${seed}`)
      // Bande hors zone au plus 3:1.
      expect(ratioOf(after), `graine ${seed}`).toBeLessThanOrEqual(3)
    }
  })

  // N-D1 (T-0001, spec-links §5.4) : 1 500 éléments sans zone, en 10 colonnes (9 semaines et
  // « inconnue »). Avec R0 = max(8, ⌈√(plus grosse tranche)⌉), la bande faisait 12,15 à 14,32:1 ;
  // avec des sous-colonnes plus hautes, elle tient en 3:1 (mesuré 1,60 à 1,71:1, R = 43 à 45).
  it('N-D1 : 1 500 éléments en 10 colonnes de semaines, sans zone : bande ≤ 3:1, colonnes dans l’ordre, 2ᵉ passe = 0', () => {
    for (const seed of [1, 2, 3]) {
      const label = `graine ${seed}`
      const board = boardItems(1500, seed, 0.25, 0.3, 0)
      const res = arranged(arrangeBoard(boardInput(board)), label)
      const after = applyMoves(board.items, res.moves)
      const unit = chooseBucketUnit(board.items, 'auto')
      expect(unit, label).toBe('week')
      const columns = columnsOf(after, unit)
      expect(columns.length, label).toBe(10)
      expect(res.added?.columns, label).toBe(10)
      expect(ratioOf(after), label).toBeLessThanOrEqual(3)
      for (let i = 1; i < columns.length; i++) {
        const left = bboxOf(columns[i - 1].items)
        const right = bboxOf(columns[i].items)
        expect(right.x, `${label} : colonne ${columns[i].key}`).toBeGreaterThan(left.x + left.width)
      }
      for (const column of columns) expect(readingOrder(column.items), `${label} : ${column.key}`).toEqual(addedOrder(column.items))
      expectRowHeight(columns, planBuckets(board.items, 'auto').rowsMax, 'atLeast', label)
      expect(arranged(arrangeBoard(boardInput({ ...board, items: after })), label).moves, label).toEqual([])
    }
  })

  // N-D2 (T-0001, spec-links §3 et §5.4) : DANS une zone, rien ne change. R0 reste calculé sur
  // toute la portée (planBuckets, avant le partage par zones) et les sous-colonnes d'une zone
  // font exactement R0, ou la plus longue colonne si elle tient dans R0.
  it('N-D2 : colonnes dans une zone : hauteur R0 exacte, de gauche à droite, ordre d’ajout, zones respectées', () => {
    for (const seed of [1, 2, 3]) {
      const label = `graine ${seed}`
      const board = boardItems(120, seed, 0.25, 0.3, 2)
      const res = arranged(arrangeBoard(boardInput(board)), label)
      const after = applyMoves(board.items, res.moves)
      const scope = new Set(res.scopeIds)
      const scoped = board.items.filter((item) => scope.has(item.id))
      const unit = chooseBucketUnit(scoped, 'auto')
      const R0 = planBuckets(scoped, 'auto').rowsMax
      let checked = 0
      for (const zone of board.zones) {
        const members = after.filter((item) => scope.has(item.id) && innermostZoneId(item, board.zones) === zone.id)
        if (members.length === 0) continue
        checked++
        const where = `${label}, zone ${zone.id}`
        const columns = columnsOf(members, unit)
        // Gauche → droite : la colonne suivante est à droite de la précédente, ou en dessous
        // quand la rangée de colonnes revient à la ligne dans la zone.
        for (let i = 1; i < columns.length; i++) {
          const left = bboxOf(columns[i - 1].items)
          const right = bboxOf(columns[i].items)
          expect(right.x > left.x + left.width || right.y >= left.y + left.height, `${where} : colonne ${columns[i].key}`).toBe(true)
        }
        for (const column of columns) expect(readingOrder(column.items), `${where} : ${column.key}`).toEqual(addedOrder(column.items))
        expectRowHeight(columns, R0, 'exact', where)
      }
      expect(checked, label).toBe(board.zones.length)
      expect(arrangeViolations(board.items, res.moves, res.scopeIds), label).toEqual([])
    }
  })

  // Complément de N-D2 (T-0001) : les zones de boardItems n'ont que 6 membres, donc leurs colonnes
  // tiennent toutes dans R0 et la règle « R = R0 exactement » n'y est jamais exercée. Ici, une zone
  // reçoit 10 jours de 12 fiches : avec R0 = 8, sa bande fait plus de 3:1, et des colonnes plus
  // hautes la rendraient plus compacte. Dans une zone, la hauteur doit pourtant rester R0
  // (spec-links §3, piège 9) : 2 sous-colonnes par jour, de 8 puis 4.
  it('N-D2 : zone où les colonnes dépassent R0 : sous-colonnes de R0 exactement, même au-delà de 3:1', () => {
    const DAY = 86_400_000
    const T0 = new Date(2026, 10, 2, 9).getTime()
    const zone: ArrangeItem = {
      id: 'Z',
      kind: 'group',
      x: 0,
      y: 0,
      width: 8000,
      height: 2000,
      storedWidth: 8000,
      storedHeight: 2000,
      title: 'Zone',
      createdAt: T0
    }
    const items: ArrangeItem[] = []
    for (let d = 0; d < 10; d++) {
      for (let k = 0; k < 12; k++) {
        const id = `d${d}k${String(k).padStart(2, '0')}`
        items.push({
          id,
          kind: 'text',
          x: 100 + ((d * 97 + k * 53) % 7000),
          y: 100 + ((d * 31 + k * 71) % 1500),
          width: 240,
          height: 100,
          storedWidth: 240,
          storedHeight: 100,
          title: id,
          createdAt: T0 + d * DAY + k * 1000
        })
      }
    }
    const board: TestBoard = { items: [...items, zone], edges: [], zones: [zone] }
    const res = arranged(arrangeBoard(boardInput(board)))
    expect(res.added).toEqual({ unit: 'day', columns: 10, unknown: false })
    expect(res.kept).toBe(0)
    const after = applyMoves(board.items, res.moves)
    const members = after.filter((item) => item.kind !== 'group')
    expect(members.every((item) => innermostZoneId(item, board.zones) === 'Z')).toBe(true)
    const R0 = planBuckets(members, 'auto').rowsMax
    expect(R0).toBe(8)
    const columns = columnsOf(members, 'day')
    for (let i = 1; i < columns.length; i++) {
      const left = bboxOf(columns[i - 1].items)
      const right = bboxOf(columns[i].items)
      expect(right.x > left.x + left.width || right.y >= left.y + left.height, `colonne ${columns[i].key}`).toBe(true)
    }
    for (const column of columns) {
      expect(readingOrder(column.items), column.key).toEqual(addedOrder(column.items))
      expect(subColumnCounts(column.items), column.key).toEqual([8, 4])
    }
    expect(expectRowHeight(columns, R0, 'exact', 'zone Z')).toBe(8)
    // Prémisse du cas : la bande de la zone dépasse 3:1 (hors zone, elle aurait été retaillée).
    expect(ratioOf(members)).toBeGreaterThan(3)
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
    expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves).toEqual([])
  })

  it('tranche « mois » imposée ; tranche « jour » : retour à la ligne après 12 colonnes', () => {
    const board = boardItems(120, 4, 0.25, 0.3, 0)
    const month = arranged(arrangeBoard(boardInput(board, 'month')))
    expect(month.added?.unit).toBe('month')
    const day = arranged(arrangeBoard(boardInput(board, 'day')))
    expect(day.added?.unit).toBe('day')
    const after = applyMoves(board.items, day.moves)
    const columns = columnsOf(after, 'day')
    expect(columns.length).toBeGreaterThan(12)
    expect(day.added?.columns).toBe(columns.length)
    const firstRow = columns.slice(0, 12).map((column) => bboxOf(column.items))
    for (let i = 1; i < 12; i++) expect(firstRow[i].x).toBeGreaterThan(firstRow[i - 1].x + firstRow[i - 1].width)
    const bottom = Math.max(...firstRow.map((box) => box.y + box.height))
    expect(bboxOf(columns[12].items).y).toBeGreaterThanOrEqual(bottom + 132 - 22)
  })

  it('performances : 2 000 éléments en moins de 200 ms (après échauffement)', () => {
    const board = withHidden(boardItems(2000, 7, 0.25, 0.3, 2), 0.02, 77)
    const input = boardInput(board)
    arrangeBoard(input)
    let best = Infinity
    for (let run = 0; run < 3; run++) {
      const start = performance.now()
      expect(arrangeBoard(input).kind).toBe('arranged')
      best = Math.min(best, performance.now() - start)
    }
    expect(perfMs(best)).toBeLessThan(200)
  })
})

describe('mode Par date : zones sur le chemin des colonnes (ALGO-2)', () => {
  const DAY = 86_400_000
  const T0 = new Date(2026, 10, 2, 9).getTime()
  /** 12 notes sur 6 jours (2 par jour), l'ancre en (0, 0), une zone vide. */
  function dayBoard(zone: { x: number; y: number; width: number; height: number }): TestBoard {
    const items: ArrangeItem[] = []
    for (let d = 0; d < 6; d++) {
      for (let k = 0; k < 2; k++) {
        const id = `d${d}k${k}`
        const first = d === 0 && k === 0
        items.push({
          id,
          kind: 'text',
          x: first ? 0 : 3000 + d * 50,
          y: first ? 0 : 3000 + k * 40 + d * 7,
          width: 240,
          height: 100,
          storedWidth: 240,
          storedHeight: 100,
          title: id,
          createdAt: T0 + d * DAY + k * 1000
        })
      }
    }
    const z: ArrangeItem = {
      id: 'Z',
      kind: 'group',
      ...zone,
      storedWidth: zone.width,
      storedHeight: zone.height,
      title: 'Zone',
      createdAt: T0
    }
    return { items: [...items, z], edges: [], zones: [z] }
  }
  /** Coin haut-gauche de chaque colonne jour 1..6. */
  const corners = (items: ArrangeItem[], moves: Array<{ id: string; x: number; y: number }>): Array<{ x: number; y: number }> => {
    const after = applyMoves(items, moves)
    return [0, 1, 2, 3, 4, 5].map((d) => {
      const box = bboxOf(after.filter((item) => item.id.startsWith(`d${d}k`)))
      return { x: box.x, y: box.y }
    })
  }

  for (const zone of [
    { x: 200, y: -800, width: 500, height: 2000 },
    { x: 200, y: -1200, width: 900, height: 3000 }
  ]) {
    it(`zone vide ${zone.width} × ${zone.height} en (${zone.x}, ${zone.y}) : 6 colonnes en x strictement croissant, sur une rangée`, () => {
      const board = dayBoard(zone)
      const input = boardInput(board, 'day')
      // Témoin : sans région ordonnée, une colonne passe derrière la précédente (constat de revue).
      const loose = corners(board.items, arranged(arrangeBoard(input, withoutOrderedRegions(defaultEngine))).moves)
      expect(loose.some((c, i) => i > 0 && c.x <= loose[i - 1].x)).toBe(true)
      const res = arranged(arrangeBoard(input))
      expect(res.added).toEqual({ unit: 'day', columns: 6, unknown: false })
      const cols = corners(board.items, res.moves)
      for (let i = 1; i < cols.length; i++) {
        expect(cols[i].x, `colonne ${i + 1}`).toBeGreaterThan(cols[i - 1].x + 240)
        expect(cols[i].y, `colonne ${i + 1}`).toBe(cols[0].y)
      }
      expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
      const after = applyMoves(board.items, res.moves)
      expect(arranged(arrangeBoard({ ...input, items: after })).moves).toEqual([])
    })
  }

  it('120 tableaux, 1 ou 2 zones avec membres : colonnes hors zone toujours dans l’ordre, 2ᵉ passe = 0', () => {
    let boards = 0
    for (let seed = 1; seed <= 60; seed++) {
      for (const zoneCount of [1, 2]) {
        const random = rng(seed * 31 + zoneCount)
        const zones: ArrangeItem[] = []
        for (let z = 0; z < zoneCount; z++) {
          const width = 600 + Math.floor(random() * 900)
          const height = 400 + Math.floor(random() * 700)
          const x = Math.floor(random() * 4000) - 1000
          const y = Math.floor(random() * 3000) - 800
          zones.push({ id: `Z${z}`, kind: 'group', x, y, width, height, storedWidth: width, storedHeight: height, title: `Z${z}`, createdAt: T0 })
        }
        const items: ArrangeItem[] = []
        const count = 30 + Math.floor(random() * 30)
        for (let i = 0; i < count; i++) {
          const width = 200 + Math.floor(random() * 120)
          const height = 80 + Math.floor(random() * 120)
          let x = Math.floor(random() * 4000) - 1000
          let y = Math.floor(random() * 3000) - 800
          if (random() < 0.2) {
            const z = zones[Math.floor(random() * zones.length)]
            x = z.x + 30 + Math.floor(random() * Math.max(1, z.width - width - 60))
            y = z.y + 50 + Math.floor(random() * Math.max(1, z.height - height - 80))
          }
          items.push({
            id: `n${String(i).padStart(2, '0')}`,
            kind: 'text',
            x,
            y,
            width,
            height,
            storedWidth: width,
            storedHeight: height,
            title: `n${i}`,
            createdAt: T0 + Math.floor(random() * 8) * DAY + i * 1000
          })
        }
        const board: TestBoard = { items: [...items, ...zones], edges: [], zones }
        const input = boardInput(board, 'day')
        const res = arrangeBoard(input)
        if (res.kind !== 'arranged') continue
        boards++
        const label = `graine ${seed}, ${zoneCount} zone(s)`
        expect(arrangeViolations(board.items, res.moves, res.scopeIds), label).toEqual([])
        const after = applyMoves(board.items, res.moves)
        // Colonnes de la partition hors zone : dans l'ordre chronologique, de gauche à droite.
        const outsideIds = new Set(items.filter((item) => innermostZoneId(item, zones) === '').map((item) => item.id))
        const columns = columnsOf(after.filter((item) => outsideIds.has(item.id)), 'day')
        for (let i = 1; i < columns.length; i++) {
          const left = bboxOf(columns[i - 1].items)
          const right = bboxOf(columns[i].items)
          expect(right.x, `${label} : colonne ${columns[i].key}`).toBeGreaterThan(left.x + left.width)
        }
        expect(arranged(arrangeBoard({ ...input, items: after })).moves, label).toEqual([])
      }
    }
    expect(boards).toBeGreaterThan(100)
  })

  it('sous-zone près du coin intérieur : aucun membre poussé hors du cadre (ALGO-1)', () => {
    const board = subzoneCornerBoard()
    const res = arranged(arrangeBoard(boardInput(board)))
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
    const after = applyMoves(board.items, res.moves)
    expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves).toEqual([])
  })
})
