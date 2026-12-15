/**
 * Rangement automatique (§2.8) — tranches du mode « Par date de mise sur le
 * tableau ». Dates construites en heure LOCALE (new Date(a, m, j, h)) : le test
 * vaut quel que soit le fuseau du poste.
 */
import { describe, expect, it } from 'vitest'
import {
  bucketKey,
  chooseBucketUnit,
  dateBlocks,
  hasEventDate,
  itemBucketKey,
  MAX_EVENT_MS,
  planBuckets,
  UNDATED_BUCKET
} from '@/lib/arrange/buckets'
import { ceilToGrid, quantize } from '@/lib/arrange/blocks'
import type { ArrangeItem } from '@/lib/arrange/types'
import { makeItem } from './arrangeFakeEngine'

const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m, d, h).getTime()

function itemsAt(times: number[]): ArrangeItem[] {
  return times.map((createdAt, i) => makeItem({ id: `d${String(i).padStart(3, '0')}`, createdAt }))
}

describe('clés de tranche (heure locale)', () => {
  it('jour, semaine (lundi), mois', () => {
    // 3 mars 2026 = mardi.
    const t = at(2026, 2, 3, 23)
    expect(bucketKey(t, 'day')).toBe('2026-03-03')
    expect(bucketKey(t, 'week')).toBe('2026-03-02')
    expect(bucketKey(t, 'month')).toBe('2026-03')
    // Dimanche 8 mars → lundi 2 mars ; lundi 9 mars → lui-même.
    expect(bucketKey(at(2026, 2, 8, 1), 'week')).toBe('2026-03-02')
    expect(bucketKey(at(2026, 2, 9, 0), 'week')).toBe('2026-03-09')
    // Semaine à cheval sur deux années : jeudi 1er janvier 2026 → lundi 29 décembre 2025.
    expect(bucketKey(at(2026, 0, 1), 'week')).toBe('2025-12-29')
    expect(bucketKey(at(2026, 0, 1, 0), 'day')).toBe('2026-01-01')
  })

  it('date inconnue : 0, négatif, NaN, Infinity → null', () => {
    for (const value of [0, -1, Number.NaN, Infinity, -Infinity]) {
      expect(bucketKey(value, 'day')).toBeNull()
      expect(bucketKey(value, 'week')).toBeNull()
      expect(bucketKey(value, 'month')).toBeNull()
    }
  })
})

describe('unité Auto', () => {
  it('5 jours distincts → jour', () => {
    const items = itemsAt([1, 2, 3, 4, 5].flatMap((d) => [at(2026, 2, d, 9), at(2026, 2, d, 15)]))
    expect(chooseBucketUnit(items, 'auto')).toBe('day')
  })

  it('20 jours sur 6 semaines → semaine', () => {
    const days: number[] = []
    for (let i = 0; i < 20; i++) days.push(at(2026, 2, 2 + Math.floor((i * 41) / 19)))
    const items = itemsAt(days)
    expect(new Set(days.map((t) => bucketKey(t, 'day'))).size).toBe(20)
    expect(new Set(days.map((t) => bucketKey(t, 'week'))).size).toBe(6)
    expect(chooseBucketUnit(items, 'auto')).toBe('week')
  })

  it('40 jours sur 8 mois → mois', () => {
    const days: number[] = []
    for (let i = 0; i < 40; i++) days.push(at(2026, Math.floor(i / 5), 1 + (i % 5) * 5))
    const items = itemsAt(days)
    expect(new Set(days.map((t) => bucketKey(t, 'month'))).size).toBe(8)
    expect(new Set(days.map((t) => bucketKey(t, 'week'))).size).toBeGreaterThan(12)
    expect(chooseBucketUnit(items, 'auto')).toBe('month')
  })

  it('préférence forcée respectée ; aucun élément daté → jour', () => {
    const items = itemsAt([at(2026, 2, 1), at(2026, 5, 1)])
    expect(chooseBucketUnit(items, 'day')).toBe('day')
    expect(chooseBucketUnit(items, 'week')).toBe('week')
    expect(chooseBucketUnit(items, 'month')).toBe('month')
    expect(chooseBucketUnit(itemsAt([0, Number.NaN, -3]), 'auto')).toBe('day')
    expect(chooseBucketUnit([], 'auto')).toBe('day')
  })

  it('12 jours distincts → encore jour ; 13 → semaine', () => {
    const twelve = itemsAt(Array.from({ length: 12 }, (_, i) => at(2026, 2, 1 + i)))
    expect(chooseBucketUnit(twelve, 'auto')).toBe('day')
    const thirteen = itemsAt(Array.from({ length: 13 }, (_, i) => at(2026, 2, 1 + i)))
    expect(chooseBucketUnit(thirteen, 'auto')).toBe('week')
  })
})

describe('plan et colonnes', () => {
  it('tranches triées, « inconnue » en dernier, R = max(8, ⌈√plus grosse⌉)', () => {
    const times = [at(2026, 2, 5), at(2026, 2, 3), at(2026, 2, 3, 8), 0, Number.NaN, at(2026, 2, 4)]
    const plan = planBuckets(itemsAt(times), 'auto')
    expect(plan.unit).toBe('day')
    expect(plan.keys).toEqual(['2026-03-03', '2026-03-04', '2026-03-05'])
    expect(plan.unknown).toBe(true)
    expect(plan.rowsMax).toBe(8)
    const big = planBuckets(itemsAt(Array.from({ length: 100 }, (_, i) => at(2026, 2, 3, i % 24))), 'day')
    expect(big.rowsMax).toBe(10)
    const none = planBuckets([], 'auto')
    expect(none).toEqual({ unit: 'day', keys: [], unknown: false, rowsMax: 8 })
  })

  it('R compte aussi la colonne « inconnue » : 100 éléments sans date → R = 10 (règle d’avant)', () => {
    const unknown = Array.from({ length: 100 }, (_, i) => makeItem({ id: `u${String(i).padStart(3, '0')}`, createdAt: i % 2 ? 0 : Number.NaN }))
    const dated = itemsAt([at(2026, 2, 3), at(2026, 2, 4), at(2026, 2, 5)])
    const plan = planBuckets([...dated, ...unknown], 'auto')
    expect(plan).toEqual({ unit: 'day', keys: ['2026-03-03', '2026-03-04', '2026-03-05'], unknown: true, rowsMax: 10 })
    expect(planBuckets(unknown, 'auto').rowsMax).toBe(10)
  })

  it('dateBlocks : une colonne par tranche, chronologique, inconnue en dernier ; ordre interne par date', () => {
    const items = [
      makeItem({ id: 'late', createdAt: at(2026, 2, 5, 18) }),
      makeItem({ id: 'early', createdAt: at(2026, 2, 5, 8) }),
      makeItem({ id: 'mid-b', title: 'b', createdAt: at(2026, 2, 5, 12) }),
      makeItem({ id: 'mid-a', title: 'a', createdAt: at(2026, 2, 5, 12) }),
      makeItem({ id: 'first', createdAt: at(2026, 2, 3) }),
      makeItem({ id: 'zero', createdAt: 0 }),
      makeItem({ id: 'nan', createdAt: Number.NaN })
    ]
    const plan = planBuckets(items, 'auto')
    const blocks = dateBlocks(items, plan, 22)
    expect(blocks.map((block) => block.key)).toEqual(['added:2026-03-03', 'added:2026-03-05', 'added:unknown'])
    expect(blocks[1].items.map((item) => item.id)).toEqual(['early', 'mid-a', 'mid-b', 'late'])
    expect(blocks[2].items.map((item) => item.id)).toEqual(['nan', 'zero'])
    // Une seule sous-colonne (4 ≤ 8) : x = 0, y croissant.
    expect(blocks[1].items.every((item) => item.x === 0)).toBe(true)
    const ys = blocks[1].items.map((item) => item.y)
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBe(ceilToGrid(ys[i - 1] + quantize(110, 22) + 37, 22))
  })

  it('colonne trop haute : sous-colonnes de R éléments au plus', () => {
    const items = itemsAt(Array.from({ length: 81 }, (_, i) => at(2026, 2, 3, 0) + i * 1000))
    const plan = planBuckets(items, 'auto')
    expect(plan.rowsMax).toBe(9)
    const [block] = dateBlocks(items, plan, 22)
    const columns = new Map<number, string[]>()
    for (const item of block.items) columns.set(item.x, [...(columns.get(item.x) ?? []), item.id])
    expect(columns.size).toBe(9)
    for (const ids of columns.values()) expect(ids.length).toBeLessThanOrEqual(Math.max(8, Math.ceil(Math.sqrt(81))))
    // Ordre de lecture : haut → bas, puis sous-colonne suivante = ordre createdAt.
    const reading = [...block.items].sort((a, b) => a.x - b.x || a.y - b.y).map((item) => item.id)
    expect(reading).toEqual(items.map((item) => item.id))
  })
})

// ————————————————————————————————————————————————————————————————————————————————
// T-0019 : champ `event` (date de l'événement, spec du lot C §2.2).

/** Instant local pour toute année (0 à 99 et négatives comprises : pas de `new Date(a, m, j)`). */
function localAt(year: number, month: number, day: number, hour = 12): number {
  const d = new Date(Number.NaN)
  d.setFullYear(year, month, day)
  d.setHours(hour, 0, 0, 0)
  return d.getTime()
}

const ev = (id: string, eventStart: number | undefined, extra: Partial<ArrangeItem> = {}): ArrangeItem =>
  makeItem({ id, ...(eventStart === undefined ? {} : { eventStart }), ...extra })

describe('date de l’événement : validité et clés', () => {
  it('valide : 0, négatif, bornes ±8,64e15 ; sans date : NaN, ±Infinity, au-delà des bornes, absent', () => {
    expect(MAX_EVENT_MS).toBe(8.64e15)
    for (const value of [0, -1, -400 * 86_400_000, localAt(2026, 2, 3), MAX_EVENT_MS, -MAX_EVENT_MS]) {
      expect(hasEventDate({ eventStart: value }), String(value)).toBe(true)
    }
    for (const value of [Number.NaN, Infinity, -Infinity, MAX_EVENT_MS + 1, -MAX_EVENT_MS - 1, undefined]) {
      expect(hasEventDate({ eventStart: value }), String(value)).toBe(false)
      expect(itemBucketKey(ev('x', value), 'day', 'event'), String(value)).toBeNull()
    }
    expect(hasEventDate(null)).toBe(false)
    expect(hasEventDate(undefined)).toBe(false)
  })

  it('0 et dates d’avant 1970 : une vraie tranche (le mode `added` les tient pour inconnues)', () => {
    const zero = ev('zero', 0, { createdAt: 0 })
    expect(itemBucketKey(zero, 'day', 'event')).toBe(bucketKey(1, 'day'))
    expect(itemBucketKey(zero, 'day', 'added')).toBeNull()
    expect(itemBucketKey(zero, 'day')).toBeNull()
    expect(itemBucketKey(ev('old', localAt(1968, 6, 14)), 'month', 'event')).toBe('1968-07')
    expect(itemBucketKey(ev('old', localAt(1968, 6, 14)), 'year', 'event')).toBe('1968')
  })

  it('années 0 à 99 : jamais envoyées en 1900 + année ; années négatives signées', () => {
    const y44 = ev('y44', localAt(44, 2, 15))
    expect(itemBucketKey(y44, 'day', 'event')).toBe('0044-03-15')
    expect(itemBucketKey(y44, 'month', 'event')).toBe('0044-03')
    expect(itemBucketKey(y44, 'year', 'event')).toBe('0044')
    const week = itemBucketKey(y44, 'week', 'event')!
    expect(week.startsWith('0044-03-')).toBe(true)
    expect(itemBucketKey(ev('y0', localAt(0, 0, 1)), 'day', 'event')).toBe('0000-01-01')
    expect(itemBucketKey(ev('y99', localAt(99, 11, 31)), 'year', 'event')).toBe('0099')
    expect(itemBucketKey(ev('neg', localAt(-44, 2, 15)), 'year', 'event')).toBe('-0044')
    expect(itemBucketKey(ev('neg', localAt(-44, 2, 15)), 'month', 'event')).toBe('-0044-03')
  })

  it('début de tranche hors calendrier (bord −8,64e15) : sans date pour cette unité', () => {
    const edge = ev('edge', -MAX_EVENT_MS)
    expect(hasEventDate(edge)).toBe(true)
    // Le 1er du mois et le 1er janvier de cette date sont avant la borne : pas de tranche.
    expect(itemBucketKey(edge, 'month', 'event')).toBeNull()
    expect(itemBucketKey(edge, 'year', 'event')).toBeNull()
  })

  it('le champ `added` ignore eventStart ; le champ `event` ignore createdAt', () => {
    const item = ev('a', localAt(1999, 0, 5), { createdAt: at(2026, 2, 3) })
    expect(itemBucketKey(item, 'day')).toBe('2026-03-03')
    expect(itemBucketKey(item, 'day', 'added')).toBe('2026-03-03')
    expect(itemBucketKey(item, 'day', 'event')).toBe('1999-01-05')
    expect(itemBucketKey(ev('b', undefined, { createdAt: at(2026, 2, 3) }), 'day', 'event')).toBeNull()
  })
})

describe('date de l’événement : unité, plan, colonnes', () => {
  /** Deux éléments par mois (le 3 et le 20) sur `count` mois distincts. */
  const months = (count: number, field: 'added' | 'event'): ArrangeItem[] =>
    Array.from({ length: count * 2 }, (_, i) => {
      const k = i >> 1
      const t = localAt(2017 + Math.floor(k / 5), (k * 2) % 12, i % 2 ? 20 : 3)
      return makeItem({ id: `m${String(i).padStart(2, '0')}`, ...(field === 'event' ? { eventStart: t } : { createdAt: t }) })
    })

  it('« Auto » : palier « année » au-delà de 12 mois, pour `event` seulement', () => {
    expect(chooseBucketUnit(months(12, 'event'), 'auto', 'event')).toBe('month')
    expect(chooseBucketUnit(months(13, 'event'), 'auto', 'event')).toBe('year')
    expect(chooseBucketUnit(months(13, 'added'), 'auto')).toBe('month')
    expect(chooseBucketUnit(months(13, 'added'), 'auto', 'added')).toBe('month')
    // Préférence imposée : telle quelle, pour les deux champs ; aucun élément daté → jour.
    for (const pref of ['day', 'week', 'month'] as const) expect(chooseBucketUnit(months(13, 'event'), pref, 'event')).toBe(pref)
    expect(chooseBucketUnit([ev('u', undefined)], 'auto', 'event')).toBe('day')
    expect(chooseBucketUnit([], 'auto', 'event')).toBe('day')
  })

  it('plan : clés dans l’ordre chronologique (années négatives comprises), sans champ en plus', () => {
    const items = [
      ev('a', localAt(2020, 5, 1)),
      ev('b', localAt(-44, 2, 15)),
      ev('c', localAt(-45, 0, 1)),
      ev('d', localAt(44, 2, 15)),
      ev('e', 0),
      ev('f', localAt(1500, 1, 1)),
      ev('g', localAt(1700, 1, 1)),
      ev('h', localAt(1800, 1, 1)),
      ev('i', localAt(1850, 1, 1)),
      ev('j', localAt(1900, 1, 1)),
      ev('k', localAt(1950, 1, 1)),
      ev('l', localAt(1960, 1, 1)),
      ev('m', localAt(1990, 1, 1)),
      ev('u', undefined)
    ]
    const plan = planBuckets(items, 'auto', 'event')
    expect(plan).toEqual({
      unit: 'year',
      keys: ['-0045', '-0044', '0044', '1500', '1700', '1800', '1850', '1900', '1950', '1960', bucketKey(1, 'year'), '1990', '2020'],
      unknown: true,
      rowsMax: 8
    })
    // Le même tableau, en `added` : tout est « inconnu » (createdAt par défaut de makeItem compris : une seule tranche).
    const added = planBuckets(items, 'auto')
    expect(added.unit).toBe('day')
    expect(Object.keys(added).sort()).toEqual(['keys', 'rowsMax', 'unit', 'unknown'])
  })

  it('plan : R compte la colonne « Sans date » (souvent la plus grosse) : 100 sans date + 3 datés → R = 10', () => {
    const undated = Array.from({ length: 100 }, (_, i) =>
      ev(`u${String(i).padStart(3, '0')}`, i % 2 ? undefined : Number.NaN, { createdAt: localAt(2026, 2, 3 + (i % 3)) })
    )
    const dated = [ev('a', localAt(2024, 3, 10)), ev('b', localAt(2024, 3, 11)), ev('c', localAt(2024, 3, 12))]
    const plan = planBuckets([...dated, ...undated], 'auto', 'event')
    expect(plan).toEqual({ unit: 'day', keys: ['2024-04-10', '2024-04-11', '2024-04-12'], unknown: true, rowsMax: 10 })
    // La colonne « Sans date » est découpée en sous-colonnes de 10 au plus.
    const blocks = dateBlocks([...dated, ...undated], plan, 22, 'event')
    const last = blocks[blocks.length - 1]
    expect(last.key).toBe('event:undated')
    const perColumn = new Map<number, number>()
    for (const item of last.items) perColumn.set(item.x, (perColumn.get(item.x) ?? 0) + 1)
    expect(perColumn.size).toBe(10)
    expect([...perColumn.values()].every((count) => count === 10)).toBe(true)
  })

  it('colonnes : clés « event:<clé> » puis « event:undated » ; ordre (début, fin, titre, id) ; « Sans date » par ajout', () => {
    expect(UNDATED_BUCKET).toBe('undated')
    const d = (h: number): number => localAt(2024, 3, 10, h)
    const items = [
      ev('a', d(10), { title: 'b', eventEnd: d(12) }),
      ev('b', d(10), { title: 'z' }),
      ev('c', d(9), { title: 'q' }),
      ev('d', d(10), { title: 'A', eventEnd: d(12) }),
      ev('e', d(10), { title: 'a', eventEnd: d(12) }),
      ev('f', d(11), { title: 'x', eventEnd: Number.NaN }),
      ev('next', localAt(2024, 3, 11, 8)),
      ev('u2', undefined, { title: 'n', createdAt: 2000 }),
      ev('u1', undefined, { title: 'n', createdAt: 1000 }),
      ev('u0', Number.NaN, { title: 'n', createdAt: 0 })
    ]
    const plan = planBuckets(items, 'auto', 'event')
    expect(plan.unit).toBe('day')
    const blocks = dateBlocks(items, plan, 22, 'event')
    expect(blocks.map((block) => block.key)).toEqual(['event:2024-04-10', 'event:2024-04-11', 'event:undated'])
    expect(blocks[0].items.map((item) => item.id)).toEqual(['c', 'b', 'd', 'e', 'a', 'f'])
    expect(blocks[2].items.map((item) => item.id)).toEqual(['u1', 'u2', 'u0'])
    // Sans le champ : le mode `added` reste celui d'avant (clés « added: »).
    expect(dateBlocks(items, planBuckets(items, 'auto'), 22).every((block) => block.key.startsWith('added:'))).toBe(true)
  })
})
