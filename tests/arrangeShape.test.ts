/**
 * Rangement automatique — hauteur des colonnes du mode « Par date » hors zone
 * (lib/arrange/shape.ts, T-0001, spec-links §3) : test N-D3.
 *
 * chooseDateRows ne rend une hauteur R que si la bande habituelle (sous-colonnes de R0) est plus
 * allongée que 3:1 ET qu'une autre hauteur fait gagner au moins 25 % au zoom de « Tout afficher »
 * dans un cadre 16:10 ; sinon elle rend null. Elle ne change que les coupures des sous-colonnes :
 * jamais l'ordre, et les colonnes restent sur une rangée (12 au plus).
 *
 * Les boîtes attendues sont recalculées ici avec columnBlock (blocks.ts, la vraie mise en
 * colonne) posées sur une rangée à DATE_GAP l'une de l'autre : le test ne recopie pas shape.ts.
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard } from '@/lib/arrange'
import { ARRANGE_GAP_X, ARRANGE_ROW_GAP, columnBlock, DATE_GAP, DATE_MAX_COLUMNS_PER_ROW } from '@/lib/arrange/blocks'
import { dateBlocks, planBuckets } from '@/lib/arrange/buckets'
import { chooseDateRows } from '@/lib/arrange/shape'
import type { ArrangeItem } from '@/lib/arrange/types'
import { applyMoves, bboxOf, boardItems, makeItem } from './arrangeFakeEngine'

const GRID = 22
/** Écarts passés par le mode Par date (modes.ts) : entre colonnes, sous-colonnes, éléments. */
const GAPS = { column: DATE_GAP, sub: ARRANGE_GAP_X, row: ARRANGE_ROW_GAP }
/** Seuils de la spec (§3) : rapport au-delà duquel on cherche, gain minimal du zoom. */
const MAX_RATIO = 3
const MIN_GAIN = 1.25

const cmp = (a: number | string, b: number | string): number => (a < b ? -1 : a > b ? 1 : 0)
const ceilGrid = (value: number): number => Math.ceil(value / GRID) * GRID

type Box = { width: number; height: number; ratio: number; score: number }

/**
 * Boîte d'une rangée de colonnes (12 au plus), à DATE_GAP l'une de l'autre, comme placeBlocks.
 * score = max(L / 16, H / 10) : l'inverse du zoom de « Tout afficher » dans un cadre 16:10.
 */
function rowBox(blocks: Array<{ width: number; height: number }>): Box {
  expect(blocks.length).toBeLessThanOrEqual(DATE_MAX_COLUMNS_PER_ROW)
  let x = 0
  let width = 0
  let height = 0
  for (const block of blocks) {
    width = Math.max(width, x + block.width)
    height = Math.max(height, block.height)
    x = ceilGrid(x + block.width + DATE_GAP)
  }
  return { width, height, ratio: Math.max(width / height, height / width), score: Math.max(width / 16, height / 10) }
}

/** Boîte de la bande quand chaque colonne est coupée en sous-colonnes de `rows` éléments. */
const bandBox = (columns: ArrangeItem[][], rows: number): Box =>
  rowBox(columns.map((column, i) => columnBlock(`c${i}`, column, rows, GRID)))

/** Tailles de calcul de chaque colonne, comme les passe modes.ts (éléments des blocs). */
const sizesOf = (columns: ArrangeItem[][]): Array<Array<{ w: number; h: number }>> =>
  columns.map((column, i) => columnBlock(`c${i}`, column, column.length, GRID).items)

/** `counts.length` colonnes, la k-ième de counts[k] éléments identiques. */
function uniformColumns(counts: number[], width: number, height: number): ArrangeItem[][] {
  return counts.map((n, c) => Array.from({ length: n }, (_, k) => makeItem({ id: `c${c}k${String(k).padStart(2, '0')}`, width, height })))
}

describe('chooseDateRows (N-D3)', () => {
  it('null quand la bande habituelle fait au plus 3:1, même si une autre hauteur gagnerait 25 %', () => {
    // Une colonne de 6 fiches 308 × 100 (110 de haut sur la grille) : 1 sous-colonne de
    // 308 × 880, soit 2,86:1 en hauteur.
    const six = uniformColumns([6], 308, 100)
    const standard = bandBox(six, 8)
    expect(standard.ratio).toBeLessThanOrEqual(MAX_RATIO)
    // 2 sous-colonnes de 3 seraient bien plus compactes : seul le seuil de 3:1 retient.
    expect(bandBox(six, 3).score * MIN_GAIN).toBeLessThanOrEqual(standard.score)
    expect(chooseDateRows(sizesOf(six), 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).toBeNull()
    // Témoin : avec 7 fiches, la colonne passe 3:1 (3,36:1) et la hauteur change.
    const seven = uniformColumns([7], 308, 100)
    expect(bandBox(seven, 8).ratio).toBeGreaterThan(MAX_RATIO)
    expect(chooseDateRows(sizesOf(seven), 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).not.toBeNull()
    // Rien à ranger : null.
    expect(chooseDateRows([], 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).toBeNull()
    expect(chooseDateRows([[], []], 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).toBeNull()
  })

  it('null quand aucune hauteur ne fait gagner 25 %, même au-delà de 3:1', () => {
    // 6 colonnes de 14 fiches : 3,33:1 ; la meilleure hauteur (14) ne gagne que 17 %.
    const columns = uniformColumns([14, 14, 14, 14, 14, 14], 240, 100)
    const standard = bandBox(columns, 8)
    expect(standard.ratio).toBeGreaterThan(MAX_RATIO)
    const scores = Array.from({ length: 14 }, (_, k) => bandBox(columns, k + 1).score)
    expect(Math.min(...scores)).toBeLessThan(standard.score)
    for (const score of scores) expect(score * MIN_GAIN).toBeGreaterThan(standard.score)
    expect(chooseDateRows(sizesOf(columns), 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).toBeNull()
    // 12 colonnes d'une seule fiche : très allongée (39,6:1), mais aucune hauteur n'y change rien.
    const singles = uniformColumns(Array<number>(12).fill(1), 240, 100)
    expect(bandBox(singles, 8).ratio).toBeGreaterThan(MAX_RATIO)
    expect(chooseDateRows(sizesOf(singles), 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)).toBeNull()
  })

  it('sinon, la hauteur la plus compacte, qui gagne au moins 25 %', () => {
    // 6 colonnes de 9 fiches : 3,33:1 ; une seule sous-colonne de 9 gagne 84 %.
    const columns = uniformColumns([9, 9, 9, 9, 9, 9], 240, 100)
    const standard = bandBox(columns, 8)
    expect(standard.ratio).toBeGreaterThan(MAX_RATIO)
    const rows = chooseDateRows(sizesOf(columns), 8, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)
    expect(rows).toBe(9)
    const chosen = bandBox(columns, 9)
    expect(chosen.score * MIN_GAIN).toBeLessThanOrEqual(standard.score)
    for (let r = 1; r <= 9; r++) expect(chosen.score, `hauteur ${r}`).toBeLessThanOrEqual(bandBox(columns, r).score)
  })

  it('jamais de changement d’ordre : seules les coupures des sous-colonnes changent', () => {
    const boards: Array<[number, number]> = [[120, 1], [120, 2], [120, 3], [120, 4], [120, 5], [1500, 1]]
    for (const [count, seed] of boards) {
      const label = `${count} éléments, graine ${seed}`
      const board = boardItems(count, seed, 0.25, 0.3, 0)
      const plan = planBuckets(board.items, 'auto')
      const blocks = dateBlocks(board.items, plan, GRID)
      const rows = chooseDateRows(blocks.map((block) => block.items), plan.rowsMax, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)
      // Ces bandes dépassent 3:1 avec R0 : la hauteur change, en plus haut.
      expect(rowBox(blocks).ratio, label).toBeGreaterThan(MAX_RATIO)
      expect(rows, label).not.toBeNull()
      const R = rows ?? plan.rowsMax
      expect(R, label).toBeGreaterThan(plan.rowsMax)
      const taller = dateBlocks(board.items, { ...plan, rowsMax: R }, GRID)
      expect(rowBox(taller).score * MIN_GAIN, label).toBeLessThanOrEqual(rowBox(blocks).score)
      // Mêmes colonnes, dans le même ordre ; dans chaque colonne, même suite d'éléments, lue
      // sous-colonne par sous-colonne puis de haut en bas ; sous-colonnes de R au plus.
      expect(taller.map((block) => block.key), label).toEqual(blocks.map((block) => block.key))
      taller.forEach((block, i) => {
        const where = `${label} : ${block.key}`
        const sequence = blocks[i].items.map((item) => item.id)
        expect(block.items.map((item) => item.id), where).toEqual(sequence)
        const reading = [...block.items].sort((a, b) => cmp(a.x, b.x) || cmp(a.y, b.y)).map((item) => item.id)
        expect(reading, where).toEqual(sequence)
        const perX = new Map<number, number>()
        for (const item of block.items) perX.set(item.x, (perX.get(item.x) ?? 0) + 1)
        for (const n of perX.values()) expect(n, where).toBeLessThanOrEqual(R)
      })
    }
  })

  it('colonnes sur une rangée (12 au plus) : 12 jours de 40 fiches, bande ≤ 3:1', () => {
    const DAY = 86_400_000
    const T0 = new Date(2026, 10, 2, 9).getTime()
    const items: ArrangeItem[] = []
    for (let d = 0; d < 12; d++) {
      for (let k = 0; k < 40; k++) {
        items.push(
          makeItem({
            id: `d${String(d).padStart(2, '0')}k${String(k).padStart(2, '0')}`,
            x: (d * 97 + k * 53) % 3000,
            y: (d * 31 + k * 71) % 2000,
            width: 240,
            height: 100,
            createdAt: T0 + d * DAY + k * 1000
          })
        )
      }
    }
    const plan = planBuckets(items, 'auto')
    const blocks = dateBlocks(items, plan, GRID)
    const rows = chooseDateRows(blocks.map((block) => block.items), plan.rowsMax, DATE_MAX_COLUMNS_PER_ROW, GRID, GAPS)
    // R0 = 8 : 5 sous-colonnes par jour, 16,1:1. La hauteur choisie garde les 12 jours sur une rangée.
    expect(plan).toMatchObject({ unit: 'day', rowsMax: 8 })
    expect(rowBox(blocks).ratio).toBeGreaterThan(MAX_RATIO)
    expect(rows).toBe(20)
    const res = arrangeBoard({
      mode: 'added',
      items,
      edges: [],
      hiddenEdgeIds: new Set(),
      selectedIds: new Set(),
      prefs: { bucket: 'auto' },
      unlinkedChoice: 'all'
    })
    if (res.kind !== 'arranged') throw new Error(`attendu « arranged », reçu ${res.kind}`)
    expect(res.added).toEqual({ unit: 'day', columns: 12, unknown: false })
    const after = applyMoves(items, res.moves)
    const days = Array.from({ length: 12 }, (_, d) => after.filter((item) => item.id.startsWith(`d${String(d).padStart(2, '0')}k`)))
    const boxes = days.map((day) => bboxOf(day))
    for (let d = 1; d < 12; d++) {
      expect(boxes[d].y, `jour ${d + 1}`).toBe(boxes[0].y)
      expect(boxes[d].x, `jour ${d + 1}`).toBeGreaterThan(boxes[d - 1].x + boxes[d - 1].width)
    }
    // Chaque jour : 2 sous-colonnes de 20.
    for (const day of days) {
      const perX = new Map<number, number>()
      for (const item of day) perX.set(item.x, (perX.get(item.x) ?? 0) + 1)
      expect([...perX.entries()].sort((a, b) => cmp(a[0], b[0])).map(([, n]) => n)).toEqual([20, 20])
    }
    const box = bboxOf(after)
    expect(Math.max(box.width / box.height, box.height / box.width)).toBeLessThanOrEqual(MAX_RATIO)
  })
})
