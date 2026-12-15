/**
 * Rangement automatique — modes « Intelligent » et « Par liens » avec le VRAI moteur
 * (lib/autoLayout.ts, lot MOTEUR) : §6.2-15 à 6.2-18 et 6.2-20.
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard } from '@/lib/arrange'
import type { ArrangeInput, ArrangeItem, ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import {
  applyMoves,
  arrangeViolations,
  bboxOf,
  boardItems,
  investigationItems84,
  narrowZoneBoard,
  perfMs,
  separated,
  subzoneCornerBoard,
  wideStarZoneBoard,
  withHidden,
  type TestBoard
} from './arrangeFakeEngine'

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

function arranged(result: ArrangeResult, label = ''): Extract<ArrangeResult, { kind: 'arranged' }> {
  if (result.kind !== 'arranged') throw new Error(`${label} attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

function boardInput(mode: ArrangeMode, board: TestBoard, extra: Partial<ArrangeInput> = {}): ArrangeInput {
  return {
    mode,
    items: board.items,
    edges: board.edges,
    hiddenEdgeIds: new Set(board.edges.filter((_, i) => i % 25 === 24).map((edge) => edge.id)),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all',
    ...extra
  }
}

/** Tableau de référence d'une graine : 120 éléments, 25 % sans lien, 2 zones, 4 % masqués. */
function seedBoard(seed: number): TestBoard {
  return withHidden(boardItems(120, seed, 0.25, 0.3, 2), 0.04, seed + 500)
}

for (const mode of ['smart', 'links'] as ArrangeMode[]) {
  describe(`mode ${mode} (vrai moteur)`, () => {
    it('2ᵉ passe à tailles fixes = 0 déplacement (10 graines, 2 zones)', () => {
      for (const seed of SEEDS) {
        const board = seedBoard(seed)
        const first = arranged(arrangeBoard(boardInput(mode, board)), `graine ${seed}`)
        expect(first.moves.length, `graine ${seed}`).toBeGreaterThan(0)
        const after = applyMoves(board.items, first.moves)
        const second = arranged(arrangeBoard(boardInput(mode, { ...board, items: after })), `graine ${seed}`)
        expect(second.moves, `graine ${seed} : 2ᵉ passe`).toEqual([])
      }
    })

    it('zones respectées, rien de masqué ni de zone déplacé, aucun chevauchement', () => {
      for (const seed of SEEDS) {
        const board = seedBoard(seed)
        const res = arranged(arrangeBoard(boardInput(mode, board)), `graine ${seed}`)
        expect(arrangeViolations(board.items, res.moves, res.scopeIds), `graine ${seed}`).toEqual([])
      }
    })
  })
}

describe('mode Intelligent : éléments sans lien et Par liens', () => {
  it('Par liens : aucun élément sans lien dans les déplacements', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const board = seedBoard(seed)
      const input = boardInput('links', board)
      const res = arranged(arrangeBoard(input), `graine ${seed}`)
      const linked = new Set<string>()
      for (const edge of board.edges) {
        if (input.hiddenEdgeIds.has(edge.id)) continue
        linked.add(edge.source)
        linked.add(edge.target)
      }
      for (const move of res.moves) expect(linked.has(move.id), `graine ${seed} : ${move.id}`).toBe(true)
    }
  })

  it('Intelligent : les éléments sans lien sont rangés aussi', () => {
    const board = seedBoard(3)
    const input = boardInput('smart', board)
    const res = arranged(arrangeBoard(input))
    const moved = new Set(res.moves.map((move) => move.id))
    const unlinked = board.items.filter(
      (item) =>
        item.kind !== 'group' &&
        !item.hidden &&
        !board.edges.some((e) => !input.hiddenEdgeIds.has(e.id) && (e.source === item.id || e.target === item.id))
    )
    expect(unlinked.length).toBeGreaterThan(10)
    expect(unlinked.filter((item) => moved.has(item.id)).length).toBeGreaterThan(unlinked.length / 2)
  })

  it('tableau type de 84 éléments + 12 sans lien : arbre lisible, bande à côté (§6.2-18)', () => {
    const board = investigationItems84()
    const t0 = new Date(2026, 1, 3, 9).getTime()
    const titles = ['a.pdf', 'b.pdf', 'c.png', 'd.jpg', 'e.mp3', 'f.docx', 'g.txt', 'h.bin']
    const extra: ArrangeItem[] = []
    for (let i = 0; i < 12; i++) {
      const kind: ArrangeItem['kind'] = i < 8 ? 'file' : i < 10 ? 'text' : 'link'
      const width = 240
      const height = 100
      extra.push({
        id: `u${String(i).padStart(2, '0')}`,
        kind,
        x: (i * 397) % 2400,
        y: (i * 173) % 1600,
        width,
        height,
        storedWidth: width,
        storedHeight: height,
        title: kind === 'file' ? titles[i] : `note ${i}`,
        createdAt: t0 + i * 3_600_000,
        ...(kind === 'file' ? { mime: '' } : {})
      })
    }
    const all: TestBoard = { items: [...board.items, ...extra], edges: board.edges, zones: [] }
    const input: ArrangeInput = { ...boardInput('smart', all), hiddenEdgeIds: new Set() }
    const res = arranged(arrangeBoard(input))
    expect(arrangeViolations(all.items, res.moves, res.scopeIds)).toEqual([])
    const after = applyMoves(all.items, res.moves)
    const linkedIds = new Set(board.items.map((item) => item.id))
    const box = bboxOf(after.filter((item) => linkedIds.has(item.id)))
    const zoom = Math.min(1920 / (1.2 * box.width), 1080 / (1.2 * box.height))
    expect(zoom, `boîte ${box.width} × ${box.height}`).toBeGreaterThanOrEqual(0.25)
    expect(Math.max(box.width / box.height, box.height / box.width)).toBeLessThanOrEqual(3)
    for (const item of after.filter((it) => !linkedIds.has(it.id))) {
      expect(separated(item, box, 1), `${item.id} hors de la boîte des reliés`).toBe(true)
    }
    // Les 12 sans lien ont bougé (ils étaient au milieu des reliés).
    const moved = new Set(res.moves.map((move) => move.id))
    expect(extra.every((item) => moved.has(item.id))).toBe(true)
    // 2ᵉ passe.
    expect(arranged(arrangeBoard({ ...input, items: after })).moves).toEqual([])
  })
})

describe('zones : chaque membre rangé reste dans le cadre de sa zone (ALGO-1)', () => {
  const cases: Array<[string, ArrangeMode, () => TestBoard, number]> = [
    ['9 PDF, zone de 1044 de large', 'smart', narrowZoneBoard, 9],
    ['étoile de 7, zone de 1844 de large', 'smart', wideStarZoneBoard, 8],
    ['étoile de 7, zone de 1844 de large', 'links', wideStarZoneBoard, 8],
    ['sous-zone près du coin intérieur', 'smart', subzoneCornerBoard, -1]
  ]
  for (const [label, mode, make, moved] of cases) {
    it(`${label} (${mode}) : dans le cadre, 2ᵉ passe = 0`, () => {
      const board = make()
      const input: ArrangeInput = { ...boardInput(mode, board), hiddenEdgeIds: new Set() }
      const res = arranged(arrangeBoard(input))
      expect(arrangeViolations(board.items, res.moves, res.scopeIds)).toEqual([])
      if (moved >= 0) {
        expect(res.kept).toBe(0)
        expect(res.moves).toHaveLength(moved)
      }
      const after = applyMoves(board.items, res.moves)
      expect(arranged(arrangeBoard({ ...input, items: after })).moves).toEqual([])
    })
  }
})

describe('performances (§6.2-20)', () => {
  for (const mode of ['smart', 'links'] as ArrangeMode[]) {
    it(`mode ${mode} : 2 000 éléments en moins de 200 ms (après échauffement)`, () => {
      const board = withHidden(boardItems(2000, 7, 0.25, 0.3, 2), 0.02, 77)
      const input = boardInput(mode, board)
      arrangeBoard(input)
      let best = Infinity
      for (let run = 0; run < 3; run++) {
        const start = performance.now()
        const res = arrangeBoard(input)
        best = Math.min(best, performance.now() - start)
        expect(res.kind).toBe('arranged')
      }
      expect(perfMs(best)).toBeLessThan(200)
    })
  }
})
