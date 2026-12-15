/**
 * Rangement automatique — mode « Par type et famille de fichier » avec le VRAI moteur
 * (lib/autoLayout.ts, lot MOTEUR) : §6.2-15 à 6.2-17, 6.2-20, et les critères du §1.6
 * (un bloc par groupe, ordre d'ajout, fiche de résultats après son départ).
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard, defaultEngine } from '@/lib/arrange'
import { createdAtKey, familyOf, titleKey } from '@/lib/arrange/families'
import type { ArrangeInput, ArrangeItem, ArrangeResult } from '@/lib/arrange/types'
import {
  applyMoves,
  arrangeViolations,
  bboxOf,
  boardItems,
  investigationItems84,
  makeItem,
  narrowZoneBoard,
  perfMs,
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

function boardInput(board: TestBoard, extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode: 'type',
    items: board.items,
    edges: board.edges,
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all',
    ...extra
  }
}

const cmp = (a: number | string, b: number | string): number => (a < b ? -1 : a > b ? 1 : 0)
const byAdded = (a: ArrangeItem, b: ArrangeItem): number =>
  cmp(createdAtKey(a.createdAt), createdAtKey(b.createdAt)) || cmp(titleKey(a.title), titleKey(b.title)) || cmp(a.id, b.id)
const reading = (items: ArrangeItem[]): ArrangeItem[] => [...items].sort((a, b) => a.y - b.y || a.x - b.x)

describe('mode Type (vrai moteur)', () => {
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

  it('un bloc par groupe, ordre d’ajout dans chaque bloc, une rangée par grande famille', () => {
    for (const seed of [1, 2, 3]) {
      const board = boardItems(120, seed, 0.25, 0.3, 0)
      const res = arranged(arrangeBoard(boardInput(board)), `graine ${seed}`)
      const after = applyMoves(board.items, res.moves)
      const groups = new Map<string, ArrangeItem[]>()
      for (const item of after) {
        const key = familyOf(item).groupKey
        groups.set(key, [...(groups.get(key) ?? []), item])
      }
      // Ordre de lecture de chaque bloc = ordre d'ajout (aucune fiche de résultats ici).
      for (const [key, items] of groups) {
        expect(reading(items).map((item) => item.id), `graine ${seed}, ${key}`).toEqual(
          [...items].sort(byAdded).map((item) => item.id)
        )
      }
      // Les boîtes de deux groupes ne se recouvrent pas (un seul bloc par groupe).
      const boxes = [...groups.entries()].map(([key, items]) => ({ key, ...bboxOf(items) }))
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]
          const b = boxes[j]
          const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
          expect(apart, `graine ${seed} : ${a.key} / ${b.key}`).toBe(true)
        }
      }
      // Grande famille suivante : rangée plus bas.
      const families = new Map<number, ArrangeItem[]>()
      for (const item of after) {
        const rank = familyOf(item).familyRank
        families.set(rank, [...(families.get(rank) ?? []), item])
      }
      const ranks = [...families.keys()].sort((a, b) => a - b)
      for (let i = 1; i < ranks.length; i++) {
        const above = bboxOf(families.get(ranks[i - 1])!)
        const below = bboxOf(families.get(ranks[i])!)
        expect(below.y, `graine ${seed} : famille ${ranks[i]}`).toBeGreaterThanOrEqual(above.y + above.height)
      }
    }
  })

  it('fiche de résultats juste après son élément de départ (rang de lecture + 1)', () => {
    const board = investigationItems84()
    const res = arranged(arrangeBoard(boardInput(board)))
    const after = applyMoves(board.items, res.moves)
    const usernames = reading(after.filter((item) => familyOf(item).groupKey === 'entity:username' || item.resultsSeedId))
    const order = usernames.map((item) => item.id)
    const cards = after.filter((item) => item.resultsSeedId)
    expect(cards).toHaveLength(3)
    for (const card of cards) expect(order.indexOf(card.id)).toBe(order.indexOf(card.resultsSeedId!) + 1)
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
  })

  it('zone trop étroite pour ⌈√n⌉ colonnes : grille de repli, chaque membre dans le cadre (ALGO-1)', () => {
    const board = narrowZoneBoard()
    const res = arranged(arrangeBoard(boardInput(board)))
    expect(res.kept).toBe(0)
    expect(res.moves).toHaveLength(9)
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
    const after = applyMoves(board.items, res.moves)
    expect(Math.max(...after.filter((item) => item.kind === 'file').map((item) => item.x + item.width))).toBeLessThanOrEqual(1044)
    expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves).toEqual([])
  })

  it('sous-zone près du coin intérieur : aucun membre poussé hors du cadre (ALGO-1)', () => {
    const board = subzoneCornerBoard()
    const res = arranged(arrangeBoard(boardInput(board)))
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
    const after = applyMoves(board.items, res.moves)
    expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves).toEqual([])
  })

  it('zone vide sur le chemin des groupes : ordre de lecture des groupes gardé (ALGO-2)', () => {
    const types = ['person', 'username', 'alias', 'user_id', 'email_address', 'phone_number']
    const items: ArrangeItem[] = []
    let n = 0
    for (const type of types) {
      for (let k = 0; k < 2; k++) {
        items.push(
          makeItem({
            id: `${type}-${k}`,
            kind: 'entity',
            entityType: type,
            x: n === 0 ? 0 : 3000 + n * 40,
            y: n === 0 ? 0 : 3000 + n * 13,
            width: 240,
            height: 100,
            createdAt: 1_767_600_000_000 + n * 1000
          })
        )
        n++
      }
    }
    const zone = makeItem({ id: 'Z', kind: 'group', x: 200, y: -100, width: 700, height: 500 })
    const board: TestBoard = { items: [...items, zone], edges: [], zones: [zone] }
    /** Coin de chaque groupe (dans l'ordre des types) : rangée, puis x strictement croissant. */
    const readingBroken = (moves: Array<{ id: string; x: number; y: number }>): boolean => {
      const after = applyMoves(board.items, moves)
      const corners = types.map((type) => bboxOf(after.filter((item) => item.entityType === type)))
      return corners.some((c, i) => i > 0 && (c.y === corners[i - 1].y ? c.x <= corners[i - 1].x : c.y < corners[i - 1].y))
    }
    // Témoin : sans région ordonnée, le 3e groupe passe au-dessus du 1er (constat de revue).
    const loose = arranged(arrangeBoard(boardInput(board), withoutOrderedRegions(defaultEngine)))
    expect(readingBroken(loose.moves)).toBe(true)
    const res = arranged(arrangeBoard(boardInput(board)))
    expect(readingBroken(res.moves)).toBe(false)
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
    expect(arranged(arrangeBoard(boardInput({ ...board, items: applyMoves(board.items, res.moves) }))).moves).toEqual([])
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
