/**
 * Rangement automatique — mode « En grille » avec le VRAI moteur (lib/autoLayout.ts,
 * lot MOTEUR) : §6.2-15 à 6.2-17, 6.2-20 et les critères du §1.6 (⌈√n⌉ colonnes,
 * ordre de lecture = famille, type, date d'ajout, titre, id).
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard, stableRank } from '@/lib/arrange'
import type { ArrangeInput, ArrangeResult } from '@/lib/arrange/types'
import {
  applyMoves,
  arrangeViolations,
  boardItems,
  investigationItems84,
  narrowZoneBoard,
  perfMs,
  subzoneCornerBoard,
  withHidden,
  type TestBoard
} from './arrangeFakeEngine'

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

function arranged(result: ArrangeResult, label = ''): Extract<ArrangeResult, { kind: 'arranged' }> {
  if (result.kind !== 'arranged') throw new Error(`${label} attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

function boardInput(board: TestBoard, extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode: 'grid',
    items: board.items,
    edges: board.edges,
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all',
    ...extra
  }
}

describe('mode Grille (vrai moteur)', () => {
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

  it('⌈√n⌉ colonnes ; ordre de lecture = ordre de rang', () => {
    for (const seed of [1, 2, 3]) {
      const board = boardItems(120, seed, 0.25, 0.3, 0)
      const res = arranged(arrangeBoard(boardInput(board)), `graine ${seed}`)
      const after = applyMoves(board.items, res.moves)
      expect(new Set(after.map((item) => item.x)).size, `graine ${seed}`).toBe(Math.ceil(Math.sqrt(after.length)))
      const rank = stableRank(board.items)
      const reading = [...after].sort((a, b) => a.y - b.y || a.x - b.x).map((item) => item.id)
      expect(reading, `graine ${seed}`).toEqual([...after].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).map((i) => i.id))
      expect(res.scopeIds).toEqual([...after].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).map((i) => i.id))
    }
  })

  it('fiche de résultats juste après son départ dans la grille', () => {
    const board = investigationItems84()
    const res = arranged(arrangeBoard(boardInput(board)))
    const after = applyMoves(board.items, res.moves)
    const reading = [...after].sort((a, b) => a.y - b.y || a.x - b.x).map((item) => item.id)
    for (const card of after.filter((item) => item.resultsSeedId)) {
      expect(reading.indexOf(card.id)).toBe(reading.indexOf(card.resultsSeedId!) + 1)
    }
    expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
  })

  it('zone trop étroite pour ⌈√n⌉ colonnes : grille de repli, chaque membre dans le cadre (ALGO-1)', () => {
    for (const board of [narrowZoneBoard(), subzoneCornerBoard()]) {
      const res = arranged(arrangeBoard(boardInput(board)))
      expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
      const after = applyMoves(board.items, res.moves)
      expect(arranged(arrangeBoard(boardInput({ ...board, items: after }))).moves).toEqual([])
    }
    const narrow = arranged(arrangeBoard(boardInput(narrowZoneBoard())))
    expect(narrow.kept).toBe(0)
    expect(narrow.moves).toHaveLength(9)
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
