/**
 * v2.0 — résultats regroupés, sur un VRAI document Yjs : persistance de la liste,
 * annulation (recherche et sortie de lignes), synchronisation entre deux pairs (sorties
 * concurrentes), pair « ancien » qui ne connaît pas la clé `results`, rôle visiteur,
 * export / import `.trace`, collage, duplication, cache de lecture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap, nodeToYMap, readAllEdges, readAllNodes, yMapToNode } from '@/sync/model'
import {
  applyResultPromotion,
  createGraph,
  deleteNodes,
  duplicateNodes,
  makeEntityNode,
  setNodeResults
} from '@/sync/boardOps'
import { permitsWrite, transactionTargets } from '@/sync/roleGuard'
import { exportBoardData, importTraceIntoDoc, parseTrace, sanitizeNode, serializeTrace } from '@/lib/serialization'
import { remapClip } from '@/lib/clipboard'
import {
  boardEntityIndex,
  mergeResultList,
  planModuleRun,
  promoteResultItems,
  resultItemState
} from '@/lib/resultLists'
import { promotedChildId, promotedEdgeId, promotedNodeId } from '@/lib/resultListModel'
import { estimateEntityCardHeight } from '@/lib/moduleResults'
import {
  moduleRunsInternals,
  type ModuleRunInternal,
  type ModuleRunsOwner
} from '@/flow/useModuleRuns'
import { useToasts } from '@/store/toasts'
import { setLocale } from '@/i18n'

const NAMES = { addon_sherlock: 'Sherlock', addon_maigret: 'Maigret' }
const profileUrl = (i: number): string => `https://site${i}.example/alice`

function finding(field: string, value: string, url: string): ModuleFinding {
  return { site: 'S', url, field, value, confidence: 0.5, source: 'x@1.0.0', fetchedAt: '2026-11-09T10:00:00Z' }
}

function report(findings: ModuleFinding[], slug = 'addon_sherlock'): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }]
  }
}

const profiles = (count: number, from = 0): ModuleFinding[] =>
  Array.from({ length: count }, (_, k) => finding('profile_url', profileUrl(from + k), profileUrl(from + k)))

function makeHandle(doc = new Y.Doc()): BoardHandle {
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 10_000
  })
  return { doc, localOrigin, undo, boardId: 'board-test' } as unknown as BoardHandle
}

function makeOwner(handle: BoardHandle, canEdit = true): ModuleRunsOwner {
  return {
    options: {
      current: { handle, author: 'bob', canEdit, getNodes: () => [], getEdges: () => [], onResults: () => {} }
    },
    setRuns: () => {}
  }
}

function makeRun(seedId: string): ModuleRunInternal {
  return {
    key: `k-${Math.random()}`,
    runId: null,
    seedId,
    target: 'alice',
    kind: 'username',
    slugs: ['addon_sherlock'],
    names: ['Sherlock'],
    state: 'queued',
    addon: null,
    progress: null,
    cancelled: false,
    addonEntry: null,
    fromFile: false
  }
}

/** Tableau avec une graine et la fiche de résultats d'une recherche de `count` profils. */
function seededBoard(count = 10, findings?: ModuleFinding[], slug = 'addon_sherlock'): {
  handle: BoardHandle
  seedId: string
  cardId: string
} {
  const handle = makeHandle()
  const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'alice')
  createGraph(handle, [seed], [])
  const plan = planModuleRun(seed, report(findings ?? profiles(count), slug), readAllNodes(handle.doc), 'bob', {
    moduleNames: NAMES
  })
  createGraph(handle, plan.cardNodes, plan.cardEdges)
  handle.undo.clear()
  return { handle, seedId: seed.id, cardId: plan.cardNodes[0].id }
}

const cardOf = (handle: BoardHandle, cardId: string): BoardNodeData =>
  readAllNodes(handle.doc).find((node) => node.id === cardId)!

/** Sort des lignes comme le fait BoardView : plan sur le document, écrit aussitôt. */
function promote(handle: BoardHandle, cardId: string, itemIds: string[], author = 'bob'): ReturnType<typeof promoteResultItems> {
  const nodes = readAllNodes(handle.doc)
  const plan = promoteResultItems(
    nodes.find((node) => node.id === cardId)!,
    itemIds,
    nodes,
    readAllEdges(handle.doc).map((edge) => ({ source: edge.source, target: edge.target })),
    author
  )
  applyResultPromotion(handle, plan)
  return plan
}

function sync(a: Y.Doc, b: Y.Doc): void {
  const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b))
  const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))
  Y.applyUpdate(b, fromA)
  Y.applyUpdate(a, fromB)
}

/** Deux pairs sur le même tableau (états identiques au départ). */
function twoPeers(findings?: ModuleFinding[], slug?: string): { a: BoardHandle; b: BoardHandle; cardId: string; seedId: string } {
  const first = seededBoard(10, findings, slug)
  const b = makeHandle()
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(first.handle.doc))
  return { a: first.handle, b, cardId: first.cardId, seedId: first.seedId }
}

beforeEach(() => setLocale('fr'))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useToasts.setState({ toasts: [] })
})

describe('liste dans le document', () => {
  it('(19) aller-retour nodeToYMap → yMapToNode : liste identique, objet stocké distinct de l’objet gelé', () => {
    const { handle, cardId } = seededBoard(10)
    const read = cardOf(handle, cardId)
    expect(read.results!.items).toHaveLength(10)
    expect(Object.isFrozen(read.results)).toBe(true)

    const doc = new Y.Doc()
    const map = nodeToYMap(read)
    getNodesMap(doc).set(read.id, map)
    const stored = map.get('results') as Record<string, unknown>
    expect(stored).not.toBe(read.results)
    expect(Object.isFrozen(stored)).toBe(false)
    expect(Object.isFrozen((stored.items as unknown[])[0])).toBe(false)
    const back = yMapToNode(read.id, map)
    expect(back.results).toEqual(read.results)
    expect(back).toEqual(read)
    // JSON strict : aucun `undefined` (Yjs refuserait de l'encoder).
    expect(JSON.parse(JSON.stringify(stored))).toEqual(stored)
    // L'état encodé puis relu ailleurs donne la même liste.
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
    expect(readAllNodes(other)[0].results).toEqual(read.results)
  })

  it('(27) cache de lecture : même identité tant que la liste n’est pas réécrite', () => {
    const { handle, cardId, seedId } = seededBoard(10)
    const first = cardOf(handle, cardId).results!
    // Une autre écriture sur le tableau (déplacement) ne recrée pas la liste.
    handle.doc.transact(() => getNodesMap(handle.doc).get(seedId)!.set('x', 500), handle.localOrigin)
    const second = cardOf(handle, cardId).results!
    expect(second).toBe(first)
    expect(second.items).toBe(first.items)

    const merge = mergeResultList(
      first,
      {
        slug: first.slug,
        tool: first.tool,
        seedId: first.seedId,
        type: first.type,
        items: [{ id: 'new-1', type: first.type, title: profileUrl(99), site: '', url: profileUrl(99), confidence: 50 }],
        truncated: 0,
        partial: false
      },
      Date.now()
    )
    setNodeResults(handle, cardId, merge.list, merge.list.autoTitle, 'bob')
    const third = cardOf(handle, cardId)
    expect(third.results).not.toBe(first)
    expect(third.results!.items).toHaveLength(11)
    expect(third.title).toBe('Sherlock — 11 comptes')
    expect(third.updatedBy).toBe('bob')
    // Titre laissé tel quel quand il est null ; nœud absent : sans effet.
    setNodeResults(handle, cardId, first, null, 'eve')
    expect(cardOf(handle, cardId).title).toBe('Sherlock — 11 comptes')
    expect(cardOf(handle, cardId).results!.items).toHaveLength(10)
    expect(() => setNodeResults(handle, 'absent', first, 'x', 'eve')).not.toThrow()
  })

  it('liste illisible dans le document : la fiche reste une entité ordinaire, rien ne plante', () => {
    const { handle, cardId } = seededBoard(10)
    const map = getNodesMap(handle.doc).get(cardId)!
    for (const bad of ['texte', 42, null, { v: 2 }, { v: 1, slug: 'Bad Slug' }, []]) {
      map.set('results', bad)
      const node = cardOf(handle, cardId)
      expect(node.results).toBeUndefined()
      expect(node.kind).toBe('entity')
      expect(node.title).toBe('alice — 10 comptes')
    }
  })

  it('hauteur estimée d’une fiche de résultats : obstacle des recherches suivantes', () => {
    const { handle, cardId } = seededBoard(10)
    const card = cardOf(handle, cardId)
    expect(estimateEntityCardHeight(card)).toBeGreaterThan(card.height + 40)
  })
})

describe('annulation', () => {
  it('(20) applyReport : une seule entrée d’annulation ; undo retire la fiche de résultats et son lien', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) })
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'bob')
    createGraph(handle, [seed], [])
    handle.undo.clear()

    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), report(profiles(42)))
    const nodes = readAllNodes(handle.doc)
    expect(nodes).toHaveLength(2)
    const card = nodes.find((node) => node.results)!
    expect(card.title).toBe('alice — 42 comptes')
    expect(card.results!.items).toHaveLength(42)
    expect(readAllEdges(handle.doc)).toHaveLength(1)
    expect(readAllEdges(handle.doc)[0]).toMatchObject({ source: seed.id, target: card.id, label: 'Sherlock' })
    expect(handle.undo.undoStack).toHaveLength(1)
    const toast = useToasts.getState().toasts.map((entry) => entry.message).join(' | ')
    expect(toast).toContain('42 résultat(s) regroupé(s) dans 1 liste(s)')
    expect(toast).not.toContain('Limite de 60')

    // Relance : la fiche est mise à jour (pas de seconde fiche), un seul pas de plus.
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), report([...profiles(42), ...profiles(3, 42)]))
    expect(readAllNodes(handle.doc)).toHaveLength(2)
    expect(cardOf(handle, card.id).results!.items).toHaveLength(45)
    expect(cardOf(handle, card.id).title).toBe('alice — 45 comptes')
    expect(handle.undo.undoStack).toHaveLength(2)
    // Relance identique : rien n'est écrit, aucun pas d'annulation vide.
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), report(profiles(45)))
    expect(handle.undo.undoStack).toHaveLength(2)

    handle.undo.undo()
    expect(cardOf(handle, card.id).results!.items).toHaveLength(42)
    expect(cardOf(handle, card.id).title).toBe('alice — 42 comptes')
    handle.undo.undo()
    expect(readAllNodes(handle.doc).map((node) => node.id)).toEqual([seed.id])
    expect(readAllEdges(handle.doc)).toEqual([])
  })

  it('visiteur : applyReport n’écrit rien', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) })
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'bob')
    createGraph(handle, [seed], [])
    moduleRunsInternals.applyReport(makeOwner(handle, false), makeRun(seed.id), report(profiles(42)))
    expect(readAllNodes(handle.doc)).toHaveLength(1)
    expect(readAllEdges(handle.doc)).toEqual([])
  })

  it('(21) applyResultPromotion : un undo retire fiches et liens, redo les remet', () => {
    const { handle, cardId, seedId } = seededBoard(10)
    const before = readAllNodes(handle.doc).length
    const [first, second] = cardOf(handle, cardId).results!.items
    const plan = promote(handle, cardId, [first.id, second.id])
    expect(plan.promoted).toBe(2)
    expect(readAllNodes(handle.doc)).toHaveLength(before + 2)
    expect(readAllEdges(handle.doc).filter((edge) => edge.source === seedId)).toHaveLength(3)
    expect(handle.undo.undoStack).toHaveLength(1)
    const state = (): string =>
      resultItemState(first, boardEntityIndex(readAllNodes(handle.doc))).state
    expect(state()).toBe('onBoard')
    // La liste elle-même n'a pas été touchée par la sortie.
    expect(cardOf(handle, cardId).results!.items).toHaveLength(10)

    // Seconde demande sur le document à jour : rien.
    const again = promote(handle, cardId, [first.id])
    expect(again).toMatchObject({ promoted: 0, alreadyOnBoard: 1, nodes: [], edges: [] })
    expect(handle.undo.undoStack).toHaveLength(1)

    handle.undo.undo()
    expect(readAllNodes(handle.doc)).toHaveLength(before)
    expect(readAllEdges(handle.doc)).toHaveLength(1)
    expect(state()).toBe('available')
    handle.undo.redo()
    expect(readAllNodes(handle.doc)).toHaveLength(before + 2)
    expect(readAllEdges(handle.doc)).toHaveLength(3)
    expect(state()).toBe('onBoard')

    // Fiche sortie supprimée (cascade sur son lien) → disponible ; ressortie : même id.
    deleteNodes(handle, [promotedNodeId(first.id)])
    expect(state()).toBe('available')
    expect(readAllEdges(handle.doc).some((edge) => edge.id === promotedEdgeId(first.id))).toBe(false)
    expect(promote(handle, cardId, [first.id]).promoted).toBe(1)
    expect(readAllNodes(handle.doc).some((node) => node.id === promotedNodeId(first.id))).toBe(true)
  })
})

describe('synchronisation entre pairs', () => {
  it('(22a) sorties concurrentes de deux lignes différentes : les deux fiches des deux côtés', () => {
    const { a, b, cardId } = twoPeers()
    const [l0, l1] = cardOf(a, cardId).results!.items
    promote(a, cardId, [l0.id], 'alice')
    promote(b, cardId, [l1.id], 'bob')
    sync(a.doc, b.doc)
    for (const peer of [a, b]) {
      const ids = readAllNodes(peer.doc).map((node) => node.id)
      expect(ids).toContain(promotedNodeId(l0.id))
      expect(ids).toContain(promotedNodeId(l1.id))
      expect(readAllEdges(peer.doc)).toHaveLength(3)
    }
  })

  it('(22b) sorties concurrentes de LA MÊME ligne : une seule fiche, un seul lien, un seul détail', () => {
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 8; i++) {
      findings.push(finding('profile_url', profileUrl(i), profileUrl(i)))
      findings.push(finding('full_name', `Alice Martin ${i}`, profileUrl(i)))
    }
    const { a, b, cardId } = twoPeers(findings, 'addon_maigret')
    const line = cardOf(a, cardId).results!.items[0]
    expect(line.children).toHaveLength(1)
    const before = readAllNodes(a.doc).length
    promote(a, cardId, [line.id], 'alice')
    promote(b, cardId, [line.id], 'bob')
    sync(a.doc, b.doc)

    const nodesA = readAllNodes(a.doc)
    const nodesB = readAllNodes(b.doc)
    expect(nodesA).toHaveLength(before + 2)
    expect(nodesB).toEqual(nodesA)
    expect(nodesA.filter((node) => node.id === promotedNodeId(line.id))).toHaveLength(1)
    expect(nodesA.filter((node) => node.id === promotedChildId(line.id, 0))).toHaveLength(1)
    expect(nodesA.filter((node) => node.entityType === 'account_profile')).toHaveLength(1)
    expect(nodesA.filter((node) => node.entityType === 'person')).toHaveLength(1)
    const edgesA = readAllEdges(a.doc)
    expect(readAllEdges(b.doc)).toEqual(edgesA)
    // graine → fiche de résultats, graine → fiche sortie, fiche sortie → détail.
    expect(edgesA).toHaveLength(3)
    expect(edgesA.filter((edge) => edge.id === promotedEdgeId(line.id))).toHaveLength(1)

    // Annulation chez le PERDANT : la fiche gagnante reste, des deux côtés.
    const winner = nodesA.find((node) => node.id === promotedNodeId(line.id))!.createdBy
    const loser = winner === 'alice' ? b : a
    loser.undo.undo()
    sync(a.doc, b.doc)
    for (const peer of [a, b]) {
      const kept = readAllNodes(peer.doc).find((node) => node.id === promotedNodeId(line.id))
      expect(kept?.createdBy).toBe(winner)
      expect(readAllNodes(peer.doc)).toHaveLength(before + 2)
    }
  })

  it('une relance par un pair arrive chez l’autre ; les lignes sorties restent marquées', () => {
    const { a, b, cardId, seedId } = twoPeers()
    const line = cardOf(a, cardId).results!.items[0]
    promote(a, cardId, [line.id], 'alice')
    const nodesB = readAllNodes(b.doc)
    const plan = planModuleRun(nodesB.find((n) => n.id === seedId)!, report(profiles(14)), nodesB, 'bob', {
      moduleNames: NAMES
    })
    expect(plan.cardNodes).toEqual([])
    for (const update of plan.cardUpdates) setNodeResults(b, update.id, update.results, update.title, 'bob')
    sync(a.doc, b.doc)
    for (const peer of [a, b]) {
      const card = cardOf(peer, cardId)
      expect(card.results!.items).toHaveLength(14)
      expect(card.results!.items[0].id).toBe(line.id)
      expect(resultItemState(card.results!.items[0], boardEntityIndex(readAllNodes(peer.doc))).state).toBe('onBoard')
      expect(readAllNodes(peer.doc).filter((node) => node.results)).toHaveLength(1)
    }
  })
})

describe('pair ancien et rôle visiteur', () => {
  it('(23) un lecteur qui ignore `results` le conserve ; suppression puis undo le restaure', () => {
    const { handle, cardId } = seededBoard(10)
    const map = getNodesMap(handle.doc).get(cardId)!
    // Écritures clé par clé d'une version qui ne connaît pas la liste.
    handle.doc.transact(() => {
      map.set('title', 'Renommée par un pair ancien')
      map.set('x', 777)
      map.set('color', '#ff0000')
      map.set('tags', ['a'])
    }, handle.localOrigin)
    const after = cardOf(handle, cardId)
    expect(after.title).toBe('Renommée par un pair ancien')
    expect(after.x).toBe(777)
    expect(after.results!.items).toHaveLength(10)

    handle.undo.stopCapturing()
    deleteNodes(handle, [cardId])
    expect(readAllNodes(handle.doc).some((node) => node.id === cardId)).toBe(false)
    handle.undo.undo()
    expect(cardOf(handle, cardId).results!.items).toHaveLength(10)
  })

  it('(23) écrire la liste ou sortir une ligne touche `nodes` / `edges` : refusé à un visiteur', () => {
    const { handle, cardId } = seededBoard(10)
    const seen: string[][] = []
    handle.doc.on('afterTransaction', (transaction: Y.Transaction) => {
      seen.push(transactionTargets(handle.doc, transaction))
    })
    const list = cardOf(handle, cardId).results!
    setNodeResults(handle, cardId, list, null, 'eve')
    expect(seen.at(-1)).toEqual(['nodes'])
    promote(handle, cardId, [list.items[0].id])
    expect([...seen.at(-1)!].sort()).toEqual(['edges', 'nodes'])
    expect(permitsWrite('visitor', 'nodes')).toBe(false)
    expect(permitsWrite('visitor', 'edges')).toBe(false)
    expect(permitsWrite('editor', 'nodes')).toBe(true)
  })
})

describe('export / import, collage, duplication', () => {
  it('(24) .trace : la liste survit, une ligne sortie reste « sur le tableau », version 7', () => {
    const { handle, cardId } = seededBoard(10)
    const line = cardOf(handle, cardId).results!.items[2]
    promote(handle, cardId, [line.id])
    const json = serializeTrace(exportBoardData(handle.doc))
    const parsed = parseTrace(json)
    expect(parsed.version).toBe(7)
    const target = new Y.Doc()
    importTraceIntoDoc(parsed, target)
    const nodes = readAllNodes(target)
    const card = nodes.find((node) => node.id === cardId)!
    expect(card.results).toEqual(cardOf(handle, cardId).results)
    expect(card.entityType).toBe('generic_other')
    expect(resultItemState(card.results!.items[2], boardEntityIndex(nodes))).toEqual({
      state: 'onBoard',
      nodeId: promotedNodeId(line.id)
    })
    expect(resultItemState(card.results!.items[3], boardEntityIndex(nodes)).state).toBe('available')
    expect(readAllEdges(target)).toHaveLength(2)
  })

  it('(24) un fichier sans `results` (v1.9.2) s’ouvre comme avant ; une liste illisible → entité ordinaire', () => {
    const { handle, cardId } = seededBoard(10)
    const trace = JSON.parse(serializeTrace(exportBoardData(handle.doc))) as { nodes: Array<Record<string, unknown>> }
    // Fichier tel qu'une v1.9.2 l'écrirait : aucun champ `results`.
    const old = { ...trace, nodes: trace.nodes.map(({ results: _results, ...node }) => node) }
    const oldParsed = parseTrace(JSON.stringify(old))
    expect(oldParsed.nodes).toHaveLength(2)
    expect(oldParsed.nodes.every((node) => node.results === undefined)).toBe(true)
    expect(oldParsed.nodes.find((node) => node.id === cardId)!.title).toBe('alice — 10 comptes')

    const broken = {
      ...trace,
      nodes: trace.nodes.map((node) => (node.id === cardId ? { ...node, results: { v: 9, items: 'x' } } : node))
    }
    const brokenParsed = parseTrace(JSON.stringify(broken))
    const card = brokenParsed.nodes.find((node) => node.id === cardId)!
    expect(card.results).toBeUndefined()
    expect(card.kind).toBe('entity')
    // Une liste posée sur un nœud qui n'est pas une entité est ignorée.
    expect(sanitizeNode({ id: 'n', kind: 'text', results: cardOf(handle, cardId).results })!.results).toBeUndefined()
  })

  it('(25) remapClip : graine et parent remappés s’ils sont collés, ids de lignes inchangés', () => {
    const { handle, cardId, seedId } = seededBoard(10)
    const nodes = readAllNodes(handle.doc)
    const seed = nodes.find((node) => node.id === seedId)!
    const base = nodes.find((node) => node.id === cardId)!
    const card: BoardNodeData = {
      ...base,
      results: {
        ...base.results!,
        items: base.results!.items.map((item, i) =>
          i === 0 ? { ...item, from: seedId } : i === 1 ? { ...item, from: 'ailleurs' } : item
        )
      }
    }
    // La fiche de résultats AVANT la graine dans le fragment.
    const together = remapClip({ nodes: [card, seed], edges: [] }, { dx: 10, dy: 10 }, 'eve', 1)
    const pastedCard = together.nodes[0]
    const pastedSeed = together.nodes[1]
    expect(pastedCard.id).not.toBe(card.id)
    expect(pastedCard.results!.seedId).toBe(pastedSeed.id)
    expect(pastedCard.results!.items[0].from).toBe(pastedSeed.id)
    expect(pastedCard.results!.items[1].from).toBe('ailleurs')
    expect(pastedCard.results!.items.map((item) => item.id)).toEqual(card.results!.items.map((item) => item.id))
    expect(pastedCard.results).not.toBe(card.results)
    // Source intacte.
    expect(card.results!.seedId).toBe(seedId)
    // Collée seule : la graine d'origine reste désignée (sortie sans lien si elle est absente).
    const alone = remapClip({ nodes: [card], edges: [] }, { dx: 0, dy: 0 }, 'eve', 1)
    expect(alone.nodes[0].results!.seedId).toBe(seedId)
    // Un nœud sans liste n'en gagne pas.
    expect(pastedSeed.results).toBeUndefined()
    // La copie s'écrit dans un document (JSON strict).
    const target = makeHandle()
    createGraph(target, together.nodes, together.edges)
    expect(cardOf(target, pastedCard.id).results!.items).toHaveLength(10)
  })

  it('(26) duplicateNodes : la copie porte la liste, mêmes ids de lignes, objet distinct', () => {
    const { handle, cardId } = seededBoard(10)
    const [copyId] = duplicateNodes(handle, [cardId], 'eve')
    const original = cardOf(handle, cardId)
    const copy = cardOf(handle, copyId)
    expect(copy.results).toEqual(original.results)
    expect(copy.results).not.toBe(original.results)
    const nodes = getNodesMap(handle.doc)
    expect(nodes.get(copyId)!.get('results')).not.toBe(nodes.get(cardId)!.get('results'))
    // Sortir la même ligne depuis l'original puis depuis la copie : une seule fiche.
    const line = original.results!.items[0]
    expect(promote(handle, cardId, [line.id]).promoted).toBe(1)
    expect(promote(handle, copyId, [line.id])).toMatchObject({ promoted: 0, alreadyOnBoard: 1, nodes: [] })
  })
})
