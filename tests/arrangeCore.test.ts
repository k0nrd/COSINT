/**
 * Rangement automatique (§1.5, §2.10, §6.2 1-14) — aiguillage `arrangeBoard` avec le
 * FAUX moteur (tests/arrangeFakeEngine.ts) : portée, confirmation, raisons « rien à
 * ranger », obstacles, `movable`, fiches de résultats, déterminisme.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { arrangeBoard, defaultEngine } from '@/lib/arrange'
import { resolveScope } from '@/lib/arrange/scope'
import type { ArrangeEdge, ArrangeInput, ArrangeItem, ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import { fakeEngine, finalBoxes, makeItem, separated } from './arrangeFakeEngine'

const DAY = 86_400_000
const T0 = new Date(2026, 2, 2, 10).getTime()

function input(partial: Partial<ArrangeInput> & { items: ArrangeItem[] }): ArrangeInput {
  return {
    mode: 'smart',
    edges: [],
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    ...partial
  }
}

function arranged(result: ArrangeResult): Extract<ArrangeResult, { kind: 'arranged' }> {
  if (result.kind !== 'arranged') throw new Error(`attendu « arranged », reçu ${JSON.stringify(result)}`)
  return result
}

/** 10 fichiers sans lien : 4 PDF, 3 images, 2 audio, 1 .bin — createdAt mélangés. */
function tenFiles(): ArrangeItem[] {
  const specs: Array<[string, string, number]> = [
    ['f-pdf-3', 'c.pdf', 7],
    ['f-img-1', 'b.png', 2],
    ['f-aud-2', 'b.mp3', 9],
    ['f-pdf-1', 'a.pdf', 1],
    ['f-bin', 'x.bin', 3],
    ['f-img-3', 'c.jpg', 8],
    ['f-pdf-4', 'd.pdf', 10],
    ['f-aud-1', 'a.wav', 4],
    ['f-pdf-2', 'b.pdf', 5],
    ['f-img-2', 'a.gif', 6]
  ]
  return specs.map(([id, title, day], i) =>
    makeItem({ id, kind: 'file', title, mime: '', createdAt: T0 + day * DAY, x: 1000 + i * 37, y: 500 - i * 53 })
  )
}

/** T-0019 : date de l'événement = date d'ajout (le mode `event` range alors comme `added`). */
function withEvent(items: ArrangeItem[]): ArrangeItem[] {
  return items.map((item) => ({ ...item, eventStart: item.createdAt }))
}

/** Éléments du mode : `event` reçoit des dates d'événement, les autres modes l'entrée telle quelle. */
const itemsFor = (mode: ArrangeMode, items: ArrangeItem[]): ArrangeItem[] => (mode === 'event' ? withEvent(items) : items)

/** Ordre de lecture (haut → bas, gauche → droite) des rectangles finaux. */
function readingOrder(boxes: Array<{ id: string; x: number; y: number }>): string[] {
  return [...boxes].sort((a, b) => a.y - b.y || a.x - b.x).map((box) => box.id)
}

/** Tableau : 4 reliés (a-b, c-d) + 3 sans lien, éloignés de leur place rangée. */
function mixedBoard(): { items: ArrangeItem[]; edges: ArrangeEdge[] } {
  const items = [
    makeItem({ id: 'a', kind: 'entity', entityType: 'person', x: 0, y: 0 }),
    makeItem({ id: 'b', kind: 'entity', entityType: 'username', x: 900, y: 700 }),
    makeItem({ id: 'c', kind: 'entity', entityType: 'person', x: 2000, y: 3000 }),
    makeItem({ id: 'd', kind: 'entity', entityType: 'email_address', x: -800, y: 1600 }),
    makeItem({ id: 'u3', kind: 'text', x: 5000, y: 5000, createdAt: T0 + 3 * DAY }),
    makeItem({ id: 'u1', kind: 'file', title: 'r.pdf', x: -4000, y: 4000, createdAt: T0 + DAY }),
    makeItem({ id: 'u2', kind: 'image', title: 'cap', x: 7000, y: -3000, createdAt: T0 + 2 * DAY })
  ]
  const edges = [
    { id: 'ab', source: 'a', target: 'b' },
    { id: 'cd', source: 'c', target: 'd' }
  ]
  return { items, edges }
}

beforeEach(() => fakeEngine.reset())

describe('éléments sans lien rangés (§6.2-6, 6.2-7)', () => {
  it('10 fichiers sans lien sélectionnés, mode Intelligent : 4 groupes PDF, Images, Audio, Autres', () => {
    const items = tenFiles()
    const res = arranged(
      arrangeBoard(input({ items, selectedIds: new Set(items.map((item) => item.id)) }), fakeEngine)
    )
    expect(res.selection).toBe(true)
    expect(res.moves.length).toBeGreaterThan(0)
    const call = fakeEngine.placeCalls[0]
    expect(call.side).toBeNull()
    expect(call.primary.gap).toBe(88)
    expect(call.primary.blocks.map((block) => block.key)).toEqual([
      'group:file:pdf',
      'group:file:image',
      'group:file:audio',
      'group:file:other'
    ])
    expect(call.primary.blocks.map((block) => block.items.map((item) => item.id))).toEqual([
      ['f-pdf-1', 'f-pdf-2', 'f-pdf-3', 'f-pdf-4'],
      ['f-img-1', 'f-img-2', 'f-img-3'],
      ['f-aud-1', 'f-aud-2'],
      ['f-bin']
    ])
    // Dans chaque groupe, ordre de lecture des positions finales = ordre createdAt.
    const boxes = finalBoxes(items, res.moves)
    for (const block of call.primary.blocks) {
      const ids = new Set(block.items.map((item) => item.id))
      const order = readingOrder(boxes.filter((box) => ids.has(box.id)))
      expect(order).toEqual(block.items.map((item) => item.id))
    }
  })

  it('même chose en mode Type', () => {
    const items = tenFiles()
    arranged(arrangeBoard(input({ mode: 'type', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine))
    expect(fakeEngine.placeCalls[0].primary.blocks.map((block) => block.key)).toEqual([
      'group:file:pdf',
      'group:file:image',
      'group:file:audio',
      'group:file:other'
    ])
    expect(fakeEngine.placeCalls[0].primary.blocks[0].items.map((item) => item.id)).toEqual([
      'f-pdf-1',
      'f-pdf-2',
      'f-pdf-3',
      'f-pdf-4'
    ])
  })

  it('même chose en mode Grille : une grille de ⌈√10⌉ = 4 colonnes, famille puis ordre d’ajout', () => {
    const items = tenFiles()
    const res = arranged(
      arrangeBoard(input({ mode: 'grid', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine)
    )
    const blocks = fakeEngine.placeCalls[0].primary.blocks
    expect(blocks).toHaveLength(1)
    expect(blocks[0].key).toBe('grid:all')
    const expected = ['f-pdf-1', 'f-pdf-2', 'f-pdf-3', 'f-pdf-4', 'f-img-1', 'f-img-2', 'f-img-3', 'f-aud-1', 'f-aud-2', 'f-bin']
    expect(blocks[0].items.map((item) => item.id)).toEqual(expected)
    expect(new Set(blocks[0].items.map((item) => item.x)).size).toBe(4)
    expect(readingOrder(finalBoxes(items, res.moves))).toEqual(expected)
  })

  it('mode Par liens avec ces 10 fichiers : « aucun élément relié »', () => {
    const items = tenFiles()
    const res = arrangeBoard(input({ mode: 'links', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine)
    expect(res).toEqual({ kind: 'nothing', reason: 'noLinked' })
    // Tout le tableau aussi.
    expect(arrangeBoard(input({ mode: 'links', items }), fakeEngine)).toEqual({ kind: 'nothing', reason: 'noLinked' })
  })

  it('« rien à ranger par liens » n’est jamais renvoyé quand des éléments sans lien sont rangeables', () => {
    for (const mode of ['smart', 'type', 'added', 'event', 'grid', 'declutter'] as ArrangeMode[]) {
      const items = itemsFor(mode, tenFiles())
      const res = arrangeBoard(input({ mode, items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine)
      expect(res.kind, mode).toBe('arranged')
    }
  })
})

describe('confirmation (§1.5, §6.2-8)', () => {
  it('tout le tableau, 3 sans lien qui bougent + 4 reliés, Intelligent → variante A', () => {
    const { items, edges } = mixedBoard()
    const res = arrangeBoard(input({ items, edges }), fakeEngine)
    expect(res).toEqual({ kind: 'confirm', unlinkedIds: ['u1', 'u2', 'u3'], offerLinkedOnly: true })
  })

  it('mode Type, Date, Date de l’événement ou Grille → variante B (pas de « reliés seulement »)', () => {
    const { items, edges } = mixedBoard()
    for (const mode of ['type', 'added', 'event', 'grid'] as ArrangeMode[]) {
      const res = arrangeBoard(input({ mode, items: itemsFor(mode, items), edges }), fakeEngine)
      expect(res, mode).toEqual({ kind: 'confirm', unlinkedIds: ['u1', 'u2', 'u3'], offerLinkedOnly: false })
    }
  })

  it('Désencombrer : jamais de question (rien ne bouge sans chevauchement)', () => {
    const { items, edges } = mixedBoard()
    const res = arranged(arrangeBoard(input({ mode: 'declutter', items, edges }), fakeEngine))
    expect(res.declutter).toBe(true)
    expect(res.moves).toEqual([])
    // Le moteur de placement n'est jamais appelé.
    expect(fakeEngine.placeCalls).toHaveLength(0)
    expect(fakeEngine.zoneCalls).toHaveLength(0)
  })

  it('tout le tableau sans aucun élément relié, Intelligent → variante B', () => {
    const { items } = mixedBoard()
    const res = arrangeBoard(input({ items }), fakeEngine)
    expect(res.kind).toBe('confirm')
    if (res.kind === 'confirm') {
      expect(res.offerLinkedOnly).toBe(false)
      expect(res.unlinkedIds).toEqual([...res.unlinkedIds].sort())
      // L'ancre du 1er groupe (« a », déjà calée sur la grille) garde sa place : 6 éléments bougent.
      expect(res.unlinkedIds).toEqual(['b', 'c', 'd', 'u1', 'u2', 'u3'])
    }
  })

  it('« Ranger tout » range les 3 ; « Éléments reliés seulement » n’en range aucun', () => {
    const { items, edges } = mixedBoard()
    const all = arranged(arrangeBoard(input({ items, edges, unlinkedChoice: 'all' }), fakeEngine))
    const movedAll = new Set(all.moves.map((move) => move.id))
    for (const id of ['u1', 'u2', 'u3']) expect(movedAll.has(id)).toBe(true)
    expect(all.selection).toBe(false)
    const linked = arranged(arrangeBoard(input({ items, edges, unlinkedChoice: 'linked' }), fakeEngine))
    const movedLinked = new Set(linked.moves.map((move) => move.id))
    for (const id of ['u1', 'u2', 'u3']) expect(movedLinked.has(id)).toBe(false)
    expect(linked.scopeIds.sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('éléments déjà acceptés : pas de question ; un 4ᵉ sans lien → question avec les 4', () => {
    const { items, edges } = mixedBoard()
    const confirmed = new Set(['u1', 'u2', 'u3'])
    const res = arranged(arrangeBoard(input({ items, edges, confirmedUnlinkedIds: confirmed }), fakeEngine))
    expect(res.moves.some((move) => move.id === 'u1')).toBe(true)
    const more = [...items, makeItem({ id: 'u4', kind: 'code', x: 9000, y: 9000 })]
    const again = arrangeBoard(input({ items: more, edges, confirmedUnlinkedIds: confirmed }), fakeEngine)
    expect(again).toEqual({ kind: 'confirm', unlinkedIds: ['u1', 'u2', 'u3', 'u4'], offerLinkedOnly: true })
  })

  it('sélection : jamais de question ; mode Par liens : jamais de question', () => {
    const { items, edges } = mixedBoard()
    const selected = arrangeBoard(input({ items, edges, selectedIds: new Set(['a', 'b', 'u1', 'u2']) }), fakeEngine)
    expect(selected.kind).toBe('arranged')
    const links = arranged(arrangeBoard(input({ mode: 'links', items, edges }), fakeEngine))
    expect(links.moves.every((move) => !move.id.startsWith('u'))).toBe(true)
  })

  it('aucun élément sans lien ne bougerait : pas de question', () => {
    const { items, edges } = mixedBoard()
    const first = arranged(arrangeBoard(input({ items, edges, unlinkedChoice: 'all' }), fakeEngine))
    const after = items.map((item) => {
      const move = first.moves.find((m) => m.id === item.id)
      return move ? { ...item, x: move.x, y: move.y } : item
    })
    const second = arranged(arrangeBoard(input({ items: after, edges }), fakeEngine))
    expect(second.moves).toEqual([])
  })
})

describe('rien à ranger (§1.8, §6.2-9)', () => {
  it('pool d’un élément → tooFew ; tableau vide → tooFew', () => {
    expect(arrangeBoard(input({ items: [makeItem({ id: 'seul' })] }), fakeEngine)).toEqual({
      kind: 'nothing',
      reason: 'tooFew'
    })
    expect(arrangeBoard(input({ items: [] }), fakeEngine)).toEqual({ kind: 'nothing', reason: 'tooFew' })
    // Les zones ne comptent pas.
    const zone = makeItem({ id: 'z', kind: 'group', width: 900, height: 900 })
    expect(arrangeBoard(input({ items: [zone, makeItem({ id: 'x' })] }), fakeEngine)).toEqual({
      kind: 'nothing',
      reason: 'tooFew'
    })
  })

  it('5 éléments dont 4 masqués → filtered', () => {
    const items = [0, 1, 2, 3, 4].map((i) => makeItem({ id: `h${i}`, hidden: i > 0 }))
    expect(arrangeBoard(input({ items }), fakeEngine)).toEqual({ kind: 'nothing', reason: 'filtered' })
  })

  it('une zone + une fiche sélectionnées : tout le tableau est rangé (la zone ne compte pas)', () => {
    const items = [
      makeItem({ id: 'z', kind: 'group', x: -5000, y: -5000, width: 400, height: 400 }),
      makeItem({ id: 'a', x: 10, y: 10 }),
      makeItem({ id: 'b', x: 800, y: 900 }),
      makeItem({ id: 'c', x: 1800, y: -300 })
    ]
    const scope = resolveScope(input({ items, selectedIds: new Set(['z', 'a']) }))
    expect(scope.selection).toBe(false)
    expect(scope.pool.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('liens et éléments masqués (P10, P4, §6.2-10, 6.2-11)', () => {
  it('deux éléments reliés seulement par un lien masqué sont « sans lien »', () => {
    const items = [makeItem({ id: 'a', x: 0, y: 0 }), makeItem({ id: 'b', x: 3000, y: 3000 })]
    const edges = [{ id: 'hidden', source: 'a', target: 'b' }]
    const hiddenEdgeIds = new Set(['hidden'])
    const scope = resolveScope(input({ items, edges, hiddenEdgeIds }))
    expect([...scope.linkedIds]).toEqual([])
    expect([...scope.unlinkedIds].sort()).toEqual(['a', 'b'])
    expect(scope.visibleEdges).toEqual([])
    expect(arrangeBoard(input({ mode: 'links', items, edges, hiddenEdgeIds }), fakeEngine)).toEqual({
      kind: 'nothing',
      reason: 'noLinked'
    })
    const smart = arrangeBoard(input({ items, edges, hiddenEdgeIds }), fakeEngine)
    // « a », ancre du 1er groupe, garde sa place : seul « b » bougerait.
    expect(smart).toEqual({ kind: 'confirm', unlinkedIds: ['b'], offerLinkedOnly: false })
    // Le même lien visible : reliés.
    expect(resolveScope(input({ items, edges })).linkedIds).toEqual(new Set(['a', 'b']))
  })

  it('boucle sur soi et lien vers un élément hors portée : ignorés', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b' }), makeItem({ id: 'c' })]
    const edges = [
      { id: 'loop', source: 'a', target: 'a' },
      { id: 'out', source: 'a', target: 'absent' },
      { id: 'bc', source: 'b', target: 'c' }
    ]
    const scope = resolveScope(input({ items, edges, selectedIds: new Set(['a', 'b']) }))
    expect(scope.selection).toBe(true)
    expect(scope.linkedIds.size).toBe(0)
    expect(scope.visibleEdges).toEqual([])
  })

  it('un élément masqué n’est jamais déplacé et figure dans les obstacles transmis au moteur', () => {
    const hidden = makeItem({ id: 'hid', hidden: true, x: 123, y: 456, width: 200, height: 90 })
    const items = [
      makeItem({ id: 'a', x: 0, y: 0 }),
      makeItem({ id: 'b', x: 900, y: 900 }),
      hidden,
      makeItem({ id: 'c', x: -900, y: 400 })
    ]
    const res = arranged(arrangeBoard(input({ items, unlinkedChoice: 'all' }), fakeEngine))
    expect(res.moves.some((move) => move.id === 'hid')).toBe(false)
    expect(res.scopeIds).not.toContain('hid')
    const obstacles = fakeEngine.zoneCalls[0].opts.obstacles ?? []
    expect(obstacles).toContainEqual({ x: 123, y: 456, width: 200, height: 90 })
    // Les obstacles sont aussi transmis au placement (contexte de partition).
    expect(fakeEngine.placeCalls[0].opts?.obstacles).toContainEqual({ x: 123, y: 456, width: 200, height: 90 })
  })

  it('sélection : les éléments non sélectionnés sont des obstacles ; les zones partent en zones', () => {
    const items = [
      makeItem({ id: 'a', x: 0, y: 0 }),
      makeItem({ id: 'b', x: 900, y: 900 }),
      makeItem({ id: 'other', x: 5000, y: 5000, width: 300, height: 100 }),
      makeItem({ id: 'zone', kind: 'group', x: 4000, y: 4000, width: 2000, height: 1500 })
    ]
    arranged(arrangeBoard(input({ items, selectedIds: new Set(['a', 'b']) }), fakeEngine))
    const call = fakeEngine.zoneCalls[0]
    expect(call.opts.obstacles).toEqual([{ x: 5000, y: 5000, width: 300, height: 100 }])
    expect(call.zones).toEqual([{ id: 'zone', x: 4000, y: 4000, width: 2000, height: 1500 }])
    expect(call.nodes.map((node) => node.id)).toEqual(['a', 'b'])
    expect(call.opts.grid).toBe(22)
    expect(call.opts.rank?.size).toBe(2)
  })
})

describe('mobiles et fiches de résultats (§6.2-12, 6.2-13)', () => {
  const board = (): { items: ArrangeItem[]; edges: ArrangeEdge[] } => ({
    items: [
      makeItem({ id: 'A', x: 0, y: 0 }),
      makeItem({ id: 'B', x: 400, y: 0 }),
      makeItem({ id: 'C', x: 0, y: 800 }),
      makeItem({ id: 'D', x: 400, y: 800 })
    ],
    edges: [
      { id: 'AB', source: 'A', target: 'B' },
      { id: 'CD', source: 'C', target: 'D' }
    ]
  })

  it('mode Par liens : `movable` exclut un membre sans lien interne à sa partition', () => {
    const { items, edges } = board()
    arrangeBoard(input({ mode: 'links', items, edges }), fakeEngine)
    const call = fakeEngine.zoneCalls[0]
    const movable = call.opts.movable!
    const node = (id: string) => call.nodes.find((n) => n.id === id)!
    expect([...movable([node('A'), node('B'), node('C')])].sort()).toEqual(['A', 'B'])
    expect([...movable([node('A'), node('C')])]).toEqual([])
    expect([...call.movable!].sort()).toEqual(['A', 'B', 'C', 'D'])
  })

  it('autres modes : `movable` renvoie tous les membres', () => {
    const { items, edges } = board()
    for (const mode of ['smart', 'type', 'added', 'event', 'grid'] as ArrangeMode[]) {
      fakeEngine.reset()
      arrangeBoard(input({ mode, items: itemsFor(mode, items), edges, unlinkedChoice: 'all' }), fakeEngine)
      const call = fakeEngine.zoneCalls[0]
      const node = (id: string) => call.nodes.find((n) => n.id === id)!
      expect([...call.opts.movable!([node('A'), node('C')])].sort()).toEqual(['A', 'C'])
    }
  })

  it('mode Type : la fiche de résultats suit son départ (rang + 1) malgré un autre type', () => {
    const items = [
      makeItem({ id: 'u1', kind: 'entity', entityType: 'username', createdAt: T0 + DAY }),
      makeItem({ id: 'u2', kind: 'entity', entityType: 'username', createdAt: T0 + 2 * DAY }),
      makeItem({ id: 'u3', kind: 'entity', entityType: 'username', createdAt: T0 + 3 * DAY }),
      makeItem({ id: 'card', kind: 'entity', entityType: 'generic_other', createdAt: T0 + 9 * DAY, resultsSeedId: 'u2' }),
      makeItem({ id: 'p', kind: 'entity', entityType: 'person', createdAt: T0 })
    ]
    arranged(arrangeBoard(input({ mode: 'type', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine))
    const blocks = fakeEngine.placeCalls[0].primary.blocks
    expect(blocks.map((block) => block.key)).toEqual(['group:entity:person', 'group:entity:username'])
    const order = blocks[1].items.map((item) => item.id)
    expect(order).toEqual(['u1', 'u2', 'card', 'u3'])
    expect(order.indexOf('card')).toBe(order.indexOf('u2') + 1)
  })

  it('mode Intelligent : fiche NON reliée dont le départ est dans un arbre → dans la bande, groupe generic_other', () => {
    const items = [
      makeItem({ id: 's', kind: 'entity', entityType: 'username', x: 0, y: 0 }),
      makeItem({ id: 't', kind: 'entity', entityType: 'person', x: 500, y: 0 }),
      makeItem({ id: 'card', kind: 'entity', entityType: 'generic_other', resultsSeedId: 's', x: 3000, y: 3000 }),
      makeItem({ id: 'n', kind: 'text', x: -3000, y: 900 })
    ]
    const edges = [{ id: 'st', source: 's', target: 't' }]
    const res = arranged(arrangeBoard(input({ items, edges, unlinkedChoice: 'all' }), fakeEngine))
    expect(res.moves.some((move) => move.id === 'card')).toBe(true)
    const call = fakeEngine.placeCalls[0]
    expect(call.primary.blocks.map((block) => block.key)).toEqual(['tree:t'])
    expect(call.side?.blocks.map((block) => block.key)).toEqual(['group:entity:generic_other', 'group:note'])
    expect(call.side?.gap).toBe(88)
    const boxes = finalBoxes(items, res.moves)
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(separated(boxes[i], boxes[j], 30)).toBe(true)
    }
  })

  it('mode Grille : la fiche suit son départ', () => {
    const items = [
      makeItem({ id: 'p', kind: 'entity', entityType: 'person' }),
      makeItem({ id: 'card', kind: 'entity', entityType: 'generic_other', resultsSeedId: 'p' }),
      makeItem({ id: 'f', kind: 'file', title: 'a.pdf' }),
      makeItem({ id: 'u', kind: 'entity', entityType: 'username' })
    ]
    arrangeBoard(input({ mode: 'grid', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine)
    expect(fakeEngine.placeCalls[0].primary.blocks[0].items.map((item) => item.id)).toEqual(['p', 'card', 'u', 'f'])
  })
})

describe('mode Par date (§2.8) avec le faux moteur', () => {
  it('colonnes chronologiques, inconnue en dernier ; résumé unité / colonnes', () => {
    const items = [
      makeItem({ id: 'a', createdAt: T0 + 2 * DAY }),
      makeItem({ id: 'b', createdAt: T0 }),
      makeItem({ id: 'c', createdAt: 0 }),
      makeItem({ id: 'd', createdAt: T0 + 2 * DAY + 3_600_000 })
    ]
    const res = arranged(
      arrangeBoard(input({ mode: 'added', items, selectedIds: new Set(items.map((i) => i.id)) }), fakeEngine)
    )
    expect(res.added).toEqual({ unit: 'day', columns: 3, unknown: true })
    const call = fakeEngine.placeCalls[0]
    expect(call.primary.gap).toBe(132)
    expect(call.primary.maxPerRow).toBe(12)
    expect(call.primary.maxRowWidth).toBe(Infinity)
    expect(call.primary.blocks.map((block) => block.items.map((item) => item.id))).toEqual([['b'], ['a', 'd'], ['c']])
    expect(call.primary.blocks[2].key).toBe('added:unknown')
    const forced = arranged(
      arrangeBoard(
        input({ mode: 'added', items, prefs: { bucket: 'month' }, selectedIds: new Set(items.map((i) => i.id)) }),
        fakeEngine
      )
    )
    expect(forced.added).toEqual({ unit: 'month', columns: 2, unknown: true })
    // Le résumé n'existe que pour le mode date.
    expect(arranged(arrangeBoard(input({ mode: 'grid', items, selectedIds: new Set(['a', 'b']) }), fakeEngine)).added).toBeUndefined()
  })
})

describe('mode Par date de l’événement (T-0019) avec le faux moteur', () => {
  it('colonnes chronologiques, « Sans date » en dernier ; résumé `event` (jamais `added`)', () => {
    const items = [
      makeItem({ id: 'a', eventStart: T0 + 2 * DAY }),
      makeItem({ id: 'b', eventStart: T0 }),
      makeItem({ id: 'c', createdAt: 5 }),
      makeItem({ id: 'd', eventStart: T0 + 2 * DAY + 3_600_000 }),
      makeItem({ id: 'e', eventStart: 0 }),
      makeItem({ id: 'f', createdAt: 1, eventStart: Number.NaN })
    ]
    const all = new Set(items.map((i) => i.id))
    const res = arranged(arrangeBoard(input({ mode: 'event', items, selectedIds: all }), fakeEngine))
    expect(res.event).toEqual({ unit: 'day', columns: 4, undated: 2 })
    expect(res.added).toBeUndefined()
    expect(res.zoneSizes).toBeUndefined()
    const call = fakeEngine.placeCalls[0]
    expect(call.primary.gap).toBe(132)
    expect(call.primary.maxPerRow).toBe(12)
    expect(call.primary.maxRowWidth).toBe(Infinity)
    expect(call.primary.blocks.map((block) => block.key)).toEqual([
      expect.stringMatching(/^event:19(69|70)-/),
      'event:2026-03-02',
      'event:2026-03-04',
      'event:undated'
    ])
    // « Sans date » : ordre d'ajout (createdAt 1 avant 5).
    expect(call.primary.blocks.map((block) => block.items.map((item) => item.id))).toEqual([['e'], ['b'], ['a', 'd'], ['f', 'c']])
    const forced = arranged(
      arrangeBoard(input({ mode: 'event', items, prefs: { bucket: 'month' }, selectedIds: all }), fakeEngine)
    )
    expect(forced.event).toEqual({ unit: 'month', columns: 3, undated: 2 })
    // Le mode `added` ne lit pas eventStart : 'e' (createdAt par défaut) est daté, 'c' et 'f' dans l'inconnue.
    expect(arranged(arrangeBoard(input({ mode: 'added', items, selectedIds: all }), fakeEngine)).event).toBeUndefined()
  })

  it('aucun élément rangé daté → noEventDates ; un seul daté suffit', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', eventStart: Infinity }), makeItem({ id: 'c', eventStart: 9e15 })]
    expect(arrangeBoard(input({ mode: 'event', items, unlinkedChoice: 'all' }), fakeEngine)).toEqual({
      kind: 'nothing',
      reason: 'noEventDates'
    })
    expect(fakeEngine.placeCalls).toHaveLength(0)
    const one = [...items, makeItem({ id: 'd', x: 4000, eventStart: -DAY })]
    const res = arranged(arrangeBoard(input({ mode: 'event', items: one, unlinkedChoice: 'all' }), fakeEngine))
    expect(res.event).toEqual({ unit: 'day', columns: 2, undated: 3 })
  })
})

describe('déterminisme (§6.2-14)', () => {
  it('moves triés par id ; même entrée dans un autre ordre → même résultat', () => {
    const { items, edges } = mixedBoard()
    for (const mode of ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'] as ArrangeMode[]) {
      // Désencombrer : sur des éléments qui se chevauchent (le tableau mixte n'en a aucun).
      const board = mode === 'declutter' ? tenFiles() : itemsFor(mode, items)
      const one = arrangeBoard(input({ mode, items: board, edges, unlinkedChoice: 'all' }), fakeEngine)
      const two = arrangeBoard(
        input({ mode, items: [...board].reverse(), edges: [...edges].reverse(), unlinkedChoice: 'all' }),
        fakeEngine
      )
      expect(two, mode).toEqual(one)
      const res = arranged(one)
      expect(res.moves.length, mode).toBeGreaterThan(0)
      const ids = res.moves.map((move) => move.id)
      expect(ids).toEqual([...ids].sort())
      for (const move of res.moves) {
        // Multiple de 22, jamais -0 (`-44 % 22` vaut -0).
        expect(Number.isInteger(move.x / 22) && !Object.is(move.x, -0), `${mode} ${move.id} x=${move.x}`).toBe(true)
        expect(Number.isInteger(move.y / 22) && !Object.is(move.y, -0), `${mode} ${move.id} y=${move.y}`).toBe(true)
      }
    }
  })

  it('scopeIds en ordre de rang ; les zones ne sont jamais déplacées', () => {
    const { items, edges } = mixedBoard()
    const withZone = [...items, makeItem({ id: 'zone', kind: 'group', x: 9000, y: 9000, width: 500, height: 500 })]
    const res = arranged(arrangeBoard(input({ items: withZone, edges, unlinkedChoice: 'all' }), fakeEngine))
    expect(res.scopeIds).toEqual(['a', 'c', 'b', 'd', 'u3', 'u1', 'u2'])
    expect(res.moves.some((move) => move.id === 'zone')).toBe(false)
  })

  it('le moteur par défaut est injectable : ses fonctions sont lues à l’appel', () => {
    expect(typeof defaultEngine.layoutByZones).toBe('function')
    expect(typeof defaultEngine.placeBlocks).toBe('function')
    expect(typeof defaultEngine.layoutLinkedBlocks).toBe('function')
  })
})
