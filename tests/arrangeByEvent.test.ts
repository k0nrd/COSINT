/**
 * T-0019 — mode « Par date de l'événement » (`event`) avec le VRAI moteur (spec du lot C §2.1,
 * §2.2, §2.4) : colonnes de gauche à droite dans l'ordre chronologique, « Sans date » en dernier,
 * dates ≤ 0 et années < 100 valides, palier « année » de « Auto », préférence imposée respectée,
 * ordre (début, fin, titre, id) dans une colonne, `noEventDates`, confirmation sans « reliés
 * seulement », jamais d'agrandissement de zone, 2e passe = 0, performances, et `added` inchangé.
 *
 * Dates construites en heure LOCALE (le découpage l'est) : le test vaut quel que soit le fuseau.
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard, arrangeBoardTrace } from '@/lib/arrange'
import { chooseBucketUnit, itemBucketKey, planBuckets } from '@/lib/arrange/buckets'
import { createdAtKey, titleKey } from '@/lib/arrange/families'
import type { ArrangeInput, ArrangeItem, ArrangeResult, BucketUnit, TimeBucket } from '@/lib/arrange/types'
import {
  applyMoves,
  arrangeViolations,
  bboxOf,
  bestUnder,
  boardItems,
  makeItem,
  withEventDates,
  withHidden,
  type TestBoard
} from './arrangeFakeEngine'
import { LINK_BOARDS } from './arrangeLinkBoards'

type Arranged = Extract<ArrangeResult, { kind: 'arranged' }>
const DAY = 86_400_000

function arranged(result: ArrangeResult, label = ''): Arranged {
  if (result.kind !== 'arranged') throw new Error(`${label} attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

function eventInput(board: Pick<TestBoard, 'items' | 'edges'>, bucket: TimeBucket = 'auto', extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode: 'event',
    items: board.items,
    edges: board.edges,
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket },
    unlinkedChoice: 'all',
    ...extra
  }
}

/** Instant local (année quelconque, 0 à 99 et négatives comprises : pas de `new Date(a, m, j)`). */
function localAt(year: number, month: number, day: number, hour = 12): number {
  const d = new Date(Number.NaN)
  d.setFullYear(year, month, day)
  d.setHours(hour, 0, 0, 0)
  return d.getTime()
}

const cmp = (a: number | string, b: number | string): number => (a < b ? -1 : a > b ? 1 : 0)
const endOf = (item: ArrangeItem): number => (Number.isFinite(item.eventEnd) ? (item.eventEnd as number) : (item.eventStart as number))
/** Ordre attendu dans une colonne datée : (début, fin ?? début, titre, id). */
const byEvent = (a: ArrangeItem, b: ArrangeItem): number =>
  cmp(a.eventStart as number, b.eventStart as number) || cmp(endOf(a), endOf(b)) || cmp(titleKey(a.title), titleKey(b.title)) || cmp(a.id, b.id)
/** Ordre attendu dans la colonne « Sans date » : (createdAtKey, titre, id). */
const byAdded = (a: ArrangeItem, b: ArrangeItem): number =>
  cmp(createdAtKey(a.createdAt), createdAtKey(b.createdAt)) || cmp(titleKey(a.title), titleKey(b.title)) || cmp(a.id, b.id)

const UNDATED = '~sans-date'

/** Colonnes (clé → éléments) dans l'ordre chronologique (début de tranche), « Sans date » en dernier. */
function columnsOf(items: ArrangeItem[], unit: BucketUnit): Array<{ key: string; items: ArrangeItem[] }> {
  const map = new Map<string, ArrangeItem[]>()
  const startOf = new Map<string, number>()
  for (const item of items) {
    const key = itemBucketKey(item, unit, 'event') ?? UNDATED
    map.set(key, [...(map.get(key) ?? []), item])
    if (key !== UNDATED) startOf.set(key, Math.min(startOf.get(key) ?? Infinity, item.eventStart as number))
  }
  return [...map.keys()]
    .sort((a, b) => (a === UNDATED ? 1 : b === UNDATED ? -1 : cmp(startOf.get(a)!, startOf.get(b)!)))
    .map((key) => ({ key, items: map.get(key)! }))
}

/** Lecture d'une colonne : sous-colonne par sous-colonne (x), puis de haut en bas (y). */
const readingOrder = (items: ArrangeItem[]): string[] => [...items].sort((a, b) => cmp(a.x, b.x) || cmp(a.y, b.y)).map((i) => i.id)
const expectedOrder = (key: string, items: ArrangeItem[]): string[] =>
  [...items].sort(key === UNDATED ? byAdded : byEvent).map((i) => i.id)

describe('mode Par date de l’événement (vrai moteur)', () => {
  it('colonnes de gauche à droite, chronologiques, « Sans date » en dernier ; résumé exact ; 2ᵉ passe = 0', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const label = `graine ${seed}`
      const board = withEventDates(boardItems(120, seed, 0.25, 0.3, 0), seed + 100, 0.2, 60)
      const res = arranged(arrangeBoard(eventInput(board)), label)
      expect(res.added, label).toBeUndefined()
      const after = applyMoves(board.items, res.moves)
      const unit = chooseBucketUnit(board.items, 'auto', 'event')
      expect(unit, label).toBe('week')
      const columns = columnsOf(after, unit)
      const undated = board.items.filter((item) => itemBucketKey(item, unit, 'event') === null).length
      expect(undated, label).toBeGreaterThan(0)
      expect(res.event, label).toEqual({ unit, columns: columns.length, undated })
      expect(columns[columns.length - 1].key, label).toBe(UNDATED)
      expect(columns.length, label).toBeLessThanOrEqual(12)
      for (let i = 1; i < columns.length; i++) {
        const left = bboxOf(columns[i - 1].items)
        const right = bboxOf(columns[i].items)
        expect(right.x, `${label} : colonne ${columns[i].key}`).toBeGreaterThan(left.x + left.width)
      }
      for (const column of columns) {
        expect(readingOrder(column.items), `${label} : ${column.key}`).toEqual(expectedOrder(column.key, column.items))
      }
      expect(arranged(arrangeBoard(eventInput({ ...board, items: after })), label).moves, label).toEqual([])
    }
  })

  it('zones respectées, masqués et zones jamais déplacés, aucun chevauchement ; 2ᵉ passe = 0 (10 graines)', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const label = `graine ${seed}`
      const board = withHidden(withEventDates(boardItems(120, seed, 0.25, 0.3, 2), seed, 0.25, 400), 0.04, seed + 500)
      const res = arranged(arrangeBoard(eventInput(board)), label)
      expect(arrangeViolations(board.items, res.moves, res.scopeIds), label).toEqual([])
      const after = applyMoves(board.items, res.moves)
      expect(arranged(arrangeBoard(eventInput({ ...board, items: after })), label).moves, label).toEqual([])
    }
  })

  it('dates ≤ 0 (avant 1970) et années < 100 : valides, à leur place chronologique', () => {
    const specs: Array<[string, number | undefined]> = [
      ['e2020', localAt(2020, 5, 1)],
      ['eZero', 0],
      ['e44', localAt(44, 2, 15)],
      ['u', undefined],
      ['eMinus44', localAt(-44, 2, 15)],
      ['e1968', -400 * DAY]
    ]
    const items = specs.map(([id, eventStart], k) =>
      makeItem({ id, x: 3000 - k * 400, y: k * 300, createdAt: 1_700_000_000_000 + k, ...(eventStart === undefined ? {} : { eventStart }) })
    )
    const res = arranged(arrangeBoard(eventInput({ items, edges: [] })))
    expect(res.event).toEqual({ unit: 'day', columns: 6, undated: 1 })
    expect(itemBucketKey(items[2], 'day', 'event')).toBe('0044-03-15')
    expect(itemBucketKey(items[4], 'day', 'event')).toBe('-0044-03-15')
    expect(itemBucketKey(items[1], 'day', 'event')).not.toBeNull()
    const after = applyMoves(items, res.moves)
    const x = (id: string): number => after.find((item) => item.id === id)!.x
    const order = ['eMinus44', 'e44', 'e1968', 'eZero', 'e2020', 'u']
    for (let i = 1; i < order.length; i++) expect(x(order[i]), order[i]).toBeGreaterThan(x(order[i - 1]))
    // Une année < 100 n'est pas envoyée en 1900 + année : la tranche « année » commence bien en l'an 44.
    const plan = planBuckets(
      Array.from({ length: 13 }, (_, k) => makeItem({ id: `y${k}`, eventStart: localAt(44 + k, k % 12, 3) })),
      'auto',
      'event'
    )
    expect(plan.unit).toBe('year')
    expect(plan.keys[0]).toBe('0044')
    expect(plan.keys).toHaveLength(13)
  })

  it('« Auto » : 12 mois distincts → mois ; 13 → année', () => {
    // Deux éléments par mois (le 3 et le 20) : plus de 12 jours et de 12 semaines distincts.
    const months = (count: number): ArrangeItem[] =>
      Array.from({ length: count * 2 }, (_, i) => {
        const k = i >> 1
        return makeItem({
          id: `m${String(i).padStart(2, '0')}`,
          x: i * 300,
          eventStart: localAt(2017 + Math.floor(k / 5), (k * 2) % 12, i % 2 ? 20 : 3)
        })
      })
    expect(chooseBucketUnit(months(12), 'auto', 'event')).toBe('month')
    expect(chooseBucketUnit(months(13), 'auto', 'event')).toBe('year')
    // Le mode `added` n'a pas de palier « année » (inchangé).
    const added = Array.from({ length: 13 }, (_, k) => makeItem({ id: `a${k}`, createdAt: localAt(2017 + Math.floor(k / 5), (k * 2) % 12, 9) }))
    expect(chooseBucketUnit(added, 'auto')).toBe('month')
    const res = arranged(arrangeBoard(eventInput({ items: months(13), edges: [] })))
    expect(res.event).toEqual({ unit: 'year', columns: 3, undated: 0 })
  })

  it('préférence imposée (jour, semaine, mois) respectée telle quelle', () => {
    const items = Array.from({ length: 14 }, (_, k) => makeItem({ id: `m${k}`, x: k * 300, eventStart: localAt(2015 + k, k % 12, 9) }))
    for (const bucket of ['day', 'week', 'month'] as const) {
      const res = arranged(arrangeBoard(eventInput({ items, edges: [] }, bucket)))
      expect(res.event).toEqual({ unit: bucket, columns: 14, undated: 0 })
    }
    expect(arranged(arrangeBoard(eventInput({ items, edges: [] }, 'auto'))).event?.unit).toBe('year')
  })

  it('ordre dans une colonne : (début, fin, titre, id) ; « Sans date » : ordre d’ajout', () => {
    const day = (h: number): number => localAt(2024, 3, 10, h)
    const items = [
      makeItem({ id: 'a', title: 'b', eventStart: day(10), eventEnd: day(12), x: 0, y: 0 }),
      makeItem({ id: 'b', title: 'z', eventStart: day(10), x: 400, y: 0 }),
      makeItem({ id: 'c', title: 'q', eventStart: day(9), x: 800, y: 0 }),
      makeItem({ id: 'd', title: 'A', eventStart: day(10), eventEnd: day(12), x: 1200, y: 0 }),
      makeItem({ id: 'e', title: 'a', eventStart: day(10), eventEnd: day(12), x: 1600, y: 0 }),
      makeItem({ id: 'f', title: 'x', eventStart: day(11), eventEnd: Number.NaN, x: 2000, y: 0 }),
      makeItem({ id: 'u2', title: 'n', createdAt: 2000, x: 0, y: 900 }),
      makeItem({ id: 'u1', title: 'n', createdAt: 1000, x: 400, y: 900 }),
      makeItem({ id: 'u0', title: 'n', createdAt: 0, x: 800, y: 900 })
    ]
    const res = arranged(arrangeBoard(eventInput({ items, edges: [] })))
    expect(res.event).toEqual({ unit: 'day', columns: 2, undated: 3 })
    const after = applyMoves(items, res.moves)
    const columns = columnsOf(after, 'day')
    expect(readingOrder(columns[0].items)).toEqual(['c', 'b', 'd', 'e', 'a', 'f'])
    expect(readingOrder(columns[1].items)).toEqual(['u1', 'u2', 'u0'])
  })

  it('rien à ranger par date de l’événement : aucun élément rangé daté (noEventDates)', () => {
    const board = boardItems(40, 3, 0.25, 0.3, 1)
    expect(arrangeBoard(eventInput(board))).toEqual({ kind: 'nothing', reason: 'noEventDates' })
    // Valeurs invalides : NaN, ±Infinity, au-delà de ±8,64e15.
    const invalid = [Number.NaN, Infinity, -Infinity, 8.64e15 + 1, -9e15]
    const items = invalid.map((eventStart, k) => makeItem({ id: `i${k}`, x: k * 400, eventStart }))
    expect(arrangeBoard(eventInput({ items, edges: [] }))).toEqual({ kind: 'nothing', reason: 'noEventDates' })
    // Sélection d'éléments non datés, alors que d'autres le sont.
    const dated = withEventDates(boardItems(40, 4, 0.25, 0.3, 0), 4, 0.3, 30)
    const undatedIds = new Set(dated.items.filter((item) => item.eventStart === undefined).map((item) => item.id))
    expect(undatedIds.size).toBeGreaterThanOrEqual(2)
    // Relecture transversale (U4) : le résultat dit que la sélection s'appliquait (message « sélectionné »).
    expect(arrangeBoard(eventInput(dated, 'auto', { selectedIds: undatedIds }))).toEqual({
      kind: 'nothing',
      reason: 'noEventDates',
      selection: true
    })
    // Un seul élément daté suffit à ranger ; le mode `added` range ces éléments sans rien demander.
    const one = [...items, makeItem({ id: 'ok', x: 5000, eventStart: 0 })]
    expect(arranged(arrangeBoard(eventInput({ items: one, edges: [] }))).event).toEqual({ unit: 'day', columns: 2, undated: 5 })
    expect(arrangeBoard({ ...eventInput(board), mode: 'added' }).kind).toBe('arranged')
    // Moins de 2 éléments : la raison habituelle passe avant.
    expect(arrangeBoard(eventInput({ items: [makeItem({ id: 'x' })], edges: [] }))).toEqual({ kind: 'nothing', reason: 'tooFew' })
  })

  it('confirmation des éléments sans lien : variante B (offerLinkedOnly: false) ; sélection : aucune question', () => {
    const t = localAt(2025, 0, 6)
    const items = [
      makeItem({ id: 'a', kind: 'entity', entityType: 'person', x: 0, y: 0, eventStart: t }),
      makeItem({ id: 'b', kind: 'entity', entityType: 'username', x: 900, y: 700, eventStart: t + DAY }),
      makeItem({ id: 'c', kind: 'entity', entityType: 'person', x: 2000, y: 3000, eventStart: t + 2 * DAY }),
      makeItem({ id: 'd', kind: 'entity', entityType: 'email_address', x: -800, y: 1600 }),
      makeItem({ id: 'u1', kind: 'text', x: 5000, y: 5000, eventStart: t + 3 * DAY }),
      makeItem({ id: 'u2', kind: 'file', title: 'r.pdf', x: -4000, y: 4000 })
    ]
    const edges = [
      { id: 'ab', source: 'a', target: 'b' },
      { id: 'cd', source: 'c', target: 'd' }
    ]
    const res = arrangeBoard(eventInput({ items, edges }, 'auto', { unlinkedChoice: 'ask' }))
    expect(res).toEqual({ kind: 'confirm', unlinkedIds: ['u1', 'u2'], offerLinkedOnly: false })
    const selected = arrangeBoard(eventInput({ items, edges }, 'auto', { unlinkedChoice: 'ask', selectedIds: new Set(['a', 'u1', 'u2']) }))
    expect(selected.kind).toBe('arranged')
  })

  it('jamais d’agrandissement de zone (tableau zo, qui grandit en Intelligent)', () => {
    const b = LINK_BOARDS.zo()
    const items = b.items.map((item) => (item.kind === 'group' ? item : { ...item, eventStart: item.createdAt }))
    const smart = arranged(arrangeBoardTrace({ ...eventInput({ items, edges: b.edges }), mode: 'smart' }).result)
    expect(smart.zoneSizes).toBeDefined()
    const t = arrangeBoardTrace(eventInput({ items, edges: b.edges }))
    const r = arranged(t.result)
    expect(t.growth).toEqual({ needy: [], cost: 0, planned: [], passes: 1, refused: null })
    expect(r.zoneSizes).toBeUndefined()
    expect(arrangeViolations(items, r.moves, r.scopeIds)).toEqual([])
  })

  it('« Par date de mise sur le tableau » inchangé : eventStart ignoré ; event = added quand les dates sont les mêmes', () => {
    for (const seed of [1, 2, 3]) {
      const label = `graine ${seed}`
      const board = withHidden(boardItems(150, seed, 0.25, 0.3, 2), 0.03, seed)
      const plain = arranged(arrangeBoard({ ...eventInput(board), mode: 'added' }), label)
      const dated = withEventDates(board, seed + 7, 0.3, 500)
      expect(arranged(arrangeBoard({ ...eventInput(dated), mode: 'added' }), label)).toEqual(plain)
      // eventStart = createdAt (et absent quand la date d'ajout est inconnue) : même rangement.
      const mirror = board.items.map((item) =>
        item.kind !== 'group' && createdAtKey(item.createdAt) !== Infinity ? { ...item, eventStart: item.createdAt } : item
      )
      const ev = arranged(arrangeBoard(eventInput({ ...board, items: mirror })), label)
      expect(ev.moves, label).toEqual(plain.moves)
      expect(ev.kept, label).toBe(plain.kept)
      expect(ev.scopeIds, label).toEqual(plain.scopeIds)
      expect(ev.event, label).toEqual({
        unit: plain.added!.unit,
        columns: plain.added!.columns,
        undated: board.items.filter((i) => i.kind !== 'group' && !i.hidden && createdAtKey(i.createdAt) === Infinity).length
      })
      expect(plain.added!.unknown).toBe(ev.event!.undated > 0)
    }
  })

  it('performances : 2 000 éléments en moins de 200 ms (meilleur de 3 après échauffement)', () => {
    const board = withHidden(withEventDates(boardItems(2000, 7, 0.25, 0.3, 2), 7, 0.2, 90), 0.02, 77)
    const input = eventInput(board)
    expect(arrangeBoard(input).kind).toBe('arranged')
    expect(bestUnder(() => arrangeBoard(input), 200)).toBeLessThan(200)
  })
})
