/**
 * v2.0 — rangement automatique « Ranger ▾ » : test d'INTÉGRATION des trois lots (§4.4, §6.4).
 *
 *  1. Accord `countArrangeCandidates` (flow/arrangeRun.ts, lot INTERFACE, condition du clic
 *     droit « Ranger la sélection ▸ ») ↔ `resolveScope(buildArrangeInput(…)).selection`
 *     (lib/arrange/scope.ts, lot MODES) sur 50 tirages déterministes : nœuds de tous les
 *     genres (zones comprises), éléments masqués, ids inconnus et doublons, sélection au hasard.
 *  2. `useAutoArrange` (lot INTERFACE) branché sur le VRAI `arrangeBoard` (lot MODES) et le
 *     VRAI moteur (lot MOTEUR) : un seul `arrangeNodes` par rangement, confirmation comprise,
 *     un seul Ctrl+Z pour tout défaire ; la réponse à la question recalcule sur l'état courant.
 *  3. Raccords relevés à l'intégration (CSS de la barre horizontale).
 *  4. T-0019 : aperçu avant d'appliquer (aucune écriture, Appliquer = UNE écriture du plan
 *     montré, Annuler, annulation quand le tableau change, confirmation puis aperçu).
 *
 * Le crochet est rendu par `renderToStaticMarkup` (aucun DOM sous Node) : les refs vivent
 * entre les appels de l'API capturée ; `setState` après le rendu est sans effet côté serveur,
 * ce qui ne gêne pas (la question en cours est lue par `pendingRef`, miroir synchrone). Pour
 * lire l'état RENDU (`preview`), `playLive` joue les actions PENDANT le rendu (mise à jour en
 * phase de rendu : React relance aussitôt le composant). Les effets ne tournent jamais.
 * Faux : `useReactFlow` (aucune mesure, `fitView` espionné), `requestAnimationFrame`
 * (synchrone), minuteur des toasts (neutralisé). Vrais : document Yjs, `arrangeNodes` (espionné),
 * `UndoManager`, `arrangeBoard`, `lib/autoLayout`.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { BoardEdgeData, BoardNodeData, NodeKind } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { ArrangeInput, ArrangeResult } from '@/lib/arrange/types'
import { arrangeBoard } from '@/lib/arrange'
import { resolveScope } from '@/lib/arrange/scope'
import { getViewportForBounds } from '@xyflow/react'
import {
  buildArrangeInput,
  canUndoOrClosePreview,
  countArrangeCandidates,
  previewBounds,
  previewGhosts,
  undoOrClosePreview,
  type Arranger
} from '@/flow/arrangeRun'
import { unmeasuredNodeHeight, useAutoArrange, type AutoArrangeApi, type UseAutoArrangeOptions } from '@/flow/useAutoArrange'
import { arrangeNodes, makeEdgeData } from '@/sync/boardOps'
import { edgeToYMap, getEdgesMap, getFilesMap, getNodesMap, nodeToYMap, readAllEdges, readAllNodes } from '@/sync/model'
import { useToasts } from '@/store/toasts'
import { useArrangePrefs } from '@/store/arrangePrefs'
import { effectiveBinding } from '@/store/shortcuts'
import { formatBinding } from '@/lib/shortcuts'
import { setLocale, t, type MessageKey } from '@/i18n'
import { rng } from './arrangeBoards'
import { boardByKey } from './arrangeZoneGrowthBoards'

// ——— Faux React Flow : aucune mesure (estimations), recadrage espionné. ———
// T-0019 : vue courante (`getViewport`) et cadrage de l'aperçu (`setViewport`) espionnés. La
// vue suit `setViewport` (comme React Flow) : la lire APRÈS avoir cadré rendrait la vue cadrée.
const reactFlow = vi.hoisted(() => {
  type View = { x: number; y: number; zoom: number }
  const origin: View = { x: 12, y: -34, zoom: 0.8 }
  let current: View = origin
  return {
    fitView: vi.fn(async (_options?: Record<string, unknown>) => true),
    getInternalNode: vi.fn((_id: string) => undefined),
    getViewport: vi.fn((): View => current),
    setViewport: vi.fn(async (viewport: View, _options?: Record<string, unknown>) => {
      current = viewport
      return true
    }),
    /** Vue de départ de chaque test. */
    resetView: (): void => {
      current = origin
    }
  }
})
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => reactFlow
}))
// ——— VRAI arrangeNodes, espionné (une transaction par appel). ———
vi.mock('@/sync/boardOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/sync/boardOps')>()
  return { ...actual, arrangeNodes: vi.fn(actual.arrangeNodes) }
})

const writes = vi.mocked(arrangeNodes)
const KINDS: NodeKind[] = ['text', 'link', 'image', 'timestamped', 'group', 'entity', 'source', 'code', 'file']
const DAY = 86_400_000
const T0 = new Date(2026, 2, 3, 12).getTime()

function node(id: string, kind: NodeKind, extra: Partial<BoardNodeData> = {}): BoardNodeData {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    width: 260,
    height: 118,
    content: '',
    title: id,
    color: '#888888',
    tags: [],
    fields: [],
    createdAt: T0,
    updatedAt: T0,
    createdBy: 'alice',
    updatedBy: 'alice',
    ...(kind === 'entity' ? { entityType: 'person' } : {}),
    ...extra
  } as BoardNodeData
}

function edge(id: string, source: string, target: string, extra: Partial<BoardEdgeData> = {}): BoardEdgeData {
  return { ...makeEdgeData({ source, target }, 'alice'), id, ...extra }
}

/** Handle minimal avec UndoManager (comme BoardDoc : seule l'origine locale est suivie). */
function makeHandle(nodes: BoardNodeData[], edges: BoardEdgeData[]): BoardHandle {
  const doc = new Y.Doc()
  // Mise en place SANS origine : hors de la pile d'annulation (comme un état reçu).
  doc.transact(() => {
    for (const n of nodes) getNodesMap(doc).set(n.id, nodeToYMap(n))
    for (const e of edges) getEdgesMap(doc).set(e.id, edgeToYMap(e))
  })
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 10_000
  })
  return { doc, localOrigin, undo } as unknown as BoardHandle
}

function positions(handle: BoardHandle): Map<string, { x: number; y: number }> {
  return new Map(readAllNodes(handle.doc).map((n) => [n.id, { x: n.x, y: n.y }]))
}

/** Rend le crochet une fois et rend son API (les refs restent vivantes entre les appels). */
function mount(options: Partial<UseAutoArrangeOptions> & { handle: BoardHandle }, arranger?: Arranger): AutoArrangeApi {
  const full: UseAutoArrangeOptions = {
    author: 'bob',
    canEdit: true,
    blocked: false,
    getNodes: () => readAllNodes(options.handle.doc),
    getEdges: () => readAllEdges(options.handle.doc),
    hiddenIds: new Set(),
    hiddenEdgeIds: new Set(),
    ...options
  }
  let api: AutoArrangeApi | null = null
  function Probe(): null {
    api = useAutoArrange(full, arranger)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  if (!api) throw new Error('crochet non rendu')
  return api
}

/** Vrai arrangeBoard, espionné : entrées reçues et résultats rendus. */
function spyArranger(): Arranger & { inputs: ArrangeInput[]; results: ArrangeResult[] } {
  const inputs: ArrangeInput[] = []
  const results: ArrangeResult[] = []
  const fn = ((input: ArrangeInput) => {
    inputs.push(input)
    const result = arrangeBoard(input)
    results.push(result)
    return result
  }) as Arranger & { inputs: ArrangeInput[]; results: ArrangeResult[] }
  fn.inputs = inputs
  fn.results = results
  return fn
}

/** Toasts réellement poussés dans le magasin (le minuteur de disparition est neutralisé). */
function toasts(): Array<{ message: string; kind: string }> {
  return useToasts.getState().toasts.map((toast) => ({ message: toast.message, kind: toast.kind }))
}
function clearToasts(): void {
  useToasts.setState({ toasts: [] })
}
const UNDO = formatBinding(effectiveBinding('undo', {}))

beforeAll(() => {
  setLocale('fr')
  // Sous Node : pas de fenêtre. Le magasin des toasts programme leur disparition par
  // window.setTimeout ; on la neutralise (les toasts restent lisibles dans le magasin).
  vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout: () => undefined })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 0
  })
})
afterAll(() => {
  vi.unstubAllGlobals()
})
beforeEach(() => {
  writes.mockClear()
  reactFlow.fitView.mockClear()
  reactFlow.getViewport.mockClear()
  reactFlow.setViewport.mockClear()
  reactFlow.resetView()
  clearToasts()
  // T-0019 : aperçu désactivé par défaut (écriture directe, comme avant).
  useArrangePrefs.setState({ prefs: { bucket: 'auto' }, preview: false })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('accord countArrangeCandidates ↔ resolveScope (§6.4)', () => {
  it('50 tirages : « Ranger la sélection ▸ » s’affiche exactement quand la portée est la sélection', () => {
    let both = 0
    let neither = 0
    for (let seed = 1; seed <= 50; seed++) {
      const r = rng(seed * 7919 + 13)
      const count = 1 + Math.floor(r() * 16)
      const nodes: BoardNodeData[] = []
      for (let i = 0; i < count; i++) {
        const kind = KINDS[Math.floor(r() * KINDS.length)]
        // Quelques doublons d'id (d'un autre genre) : les deux côtés gardent la 1re occurrence.
        const id = i > 0 && r() < 0.06 ? `n${Math.floor(r() * i)}` : `n${i}`
        nodes.push(
          node(id, kind, {
            x: Math.round(r() * 2400),
            y: Math.round(r() * 1600),
            width: kind === 'group' ? 600 + Math.round(r() * 600) : 120 + Math.round(r() * 200),
            height: kind === 'group' ? 400 + Math.round(r() * 400) : 60 + Math.round(r() * 120),
            createdAt: T0 + Math.floor(r() * 20) * DAY
          })
        )
      }
      const ids = [...new Set(nodes.map((n) => n.id))]
      const hiddenIds = new Set(ids.filter(() => r() < 0.25))
      if (r() < 0.2) hiddenIds.add('ghost-hidden')
      const share = [0.1, 0.35, 0.7][seed % 3]
      const selectedIds = new Set(ids.filter(() => r() < share))
      if (r() < 0.3) selectedIds.add('ghost')
      const edges: BoardEdgeData[] = []
      for (let k = 0; k < count; k++) {
        if (r() < 0.5) edges.push(edge(`e${k}`, ids[Math.floor(r() * ids.length)], ids[Math.floor(r() * ids.length)]))
      }
      const hiddenEdgeIds = new Set(edges.filter(() => r() < 0.2).map((e) => e.id))

      const shown = countArrangeCandidates(selectedIds, nodes, hiddenIds)
      const input = buildArrangeInput({
        mode: 'grid',
        nodes,
        edges,
        hiddenIds,
        hiddenEdgeIds,
        selectedIds,
        prefs: { bucket: 'auto' },
        unlinkedChoice: 'all',
        confirmedUnlinkedIds: new Set(),
        sizeOf: (n) => ({ width: n.width, height: n.height }),
        mimeOf: () => ''
      })
      const scope = resolveScope(input)
      const label = `graine ${seed}`
      expect(shown >= 2, label).toBe(scope.selection)
      // Même définition des candidats : le compte affiché = candidats sélectionnés de resolveScope.
      expect(shown, label).toBe(scope.pool.filter((item) => selectedIds.has(item.id)).length)
      if (scope.selection) both++
      else neither++

      // De bout en bout : le rangement réel range la sélection exactement dans ce cas.
      const result = arrangeBoard(input)
      if (result.kind === 'arranged') {
        expect(result.selection, label).toBe(shown >= 2)
        if (result.selection) for (const move of result.moves) expect(selectedIds.has(move.id), label).toBe(true)
        for (const move of result.moves) {
          expect(hiddenIds.has(move.id), label).toBe(false)
          expect(nodes.find((n) => n.id === move.id)?.kind, label).not.toBe('group')
        }
      }
    }
    // Les deux côtés de l'équivalence sont réellement exercés.
    expect(both).toBeGreaterThanOrEqual(10)
    expect(neither).toBeGreaterThanOrEqual(10)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
/** 4 éléments reliés (personne + 3 pseudos) + 3 sans lien éparpillés loin. */
function investigation(): { nodes: BoardNodeData[]; edges: BoardEdgeData[] } {
  const nodes = [
    node('p', 'entity', { x: 0, y: 0, entityType: 'person', createdAt: T0 }),
    node('u1', 'entity', { x: 640, y: 30, entityType: 'username', createdAt: T0 + 1 }),
    node('u2', 'entity', { x: 1300, y: 420, entityType: 'username', createdAt: T0 + 2 }),
    node('u3', 'entity', { x: -480, y: 910, entityType: 'username', createdAt: T0 + 3 }),
    node('n1', 'text', { x: 5000, y: -2000, createdAt: T0 + 4 }),
    node('f1', 'file', { x: -3000, y: 4000, title: 'rapport.pdf', content: 'data:application/pdf;base64,JVBERi0=', createdAt: T0 + 5 }),
    node('i1', 'image', { x: 8000, y: 8000, createdAt: T0 + 6 })
  ]
  const edges = [
    edge('e1', 'p', 'u1', { waypoints: [{ x: 10, y: 10 }], sourceAnchor: 'r', targetAnchor: 'l' }),
    edge('e2', 'p', 'u2'),
    edge('e3', 'p', 'u3')
  ]
  return { nodes, edges }
}

describe('useAutoArrange + vrai arrangeBoard : une écriture par rangement (§6.4)', () => {
  it('tout le tableau, Intelligent : question, puis « Ranger tout » → UN arrangeNodes, UN Ctrl+Z', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const before = positions(handle)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)

    api.arrange(new Set(), 'smart')
    expect(arranger.results.map((r) => r.kind)).toEqual(['confirm'])
    expect(arranger.results[0]).toEqual({ kind: 'confirm', unlinkedIds: ['f1', 'i1', 'n1'], offerLinkedOnly: true })
    expect(writes).not.toHaveBeenCalled()
    expect(positions(handle)).toEqual(before)
    expect(toasts()).toEqual([])

    // Pendant la question, un nouveau déclenchement (menu natif, clic) est ignoré.
    api.arrange(new Set(), 'grid')
    expect(arranger.inputs).toHaveLength(1)

    api.resolveConfirm('all')
    expect(arranger.inputs).toHaveLength(2)
    expect(arranger.inputs[1].unlinkedChoice).toBe('all')
    expect([...(arranger.inputs[1].confirmedUnlinkedIds ?? [])].sort()).toEqual(['f1', 'i1', 'n1'])
    expect(writes).toHaveBeenCalledTimes(1)
    const result = arranger.results[1]
    if (result.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${result.kind}`)
    const [, moves, resetEdgeIds, author] = writes.mock.calls[0]
    expect(moves).toEqual(result.moves)
    for (const id of ['f1', 'i1', 'n1']) expect(moves.some((m) => m.id === id), id).toBe(true)
    expect([...resetEdgeIds].sort()).toEqual(['e1', 'e2', 'e3'])
    expect(author).toBe('bob')
    expect(toasts()).toEqual([{ message: t('arrange.done', { count: moves.length, undo: UNDO }), kind: 'success' }])
    expect(reactFlow.fitView).toHaveBeenCalledTimes(1)
    expect(reactFlow.fitView.mock.calls[0][0]).toMatchObject({ padding: 0.2 })
    const after = positions(handle)
    for (const m of moves) expect(after.get(m.id)).toEqual({ x: m.x, y: m.y })
    expect(readAllEdges(handle.doc).find((e) => e.id === 'e1')?.waypoints).toBeUndefined()

    // Un seul pas d'annulation rend TOUT : positions et tracé du lien.
    expect(handle.undo.undoStack).toHaveLength(1)
    handle.undo.undo()
    expect(positions(handle)).toEqual(before)
    const e1 = readAllEdges(handle.doc).find((e) => e.id === 'e1')
    expect(e1?.waypoints).toEqual([{ x: 10, y: 10 }])
    expect(e1?.sourceAnchor).toBe('r')

    // Mémoire de la réponse : plus de question pour ces éléments, une écriture directe.
    api.arrange(new Set(), 'smart')
    expect(arranger.results[2].kind).toBe('arranged')
    expect(writes).toHaveBeenCalledTimes(2)
    expect(writes.mock.calls[1][1]).toEqual(moves)

    // 2e passe : déjà rangé, rien n'est écrit.
    clearToasts()
    api.arrange(new Set(), 'smart')
    expect(arranger.results[3]).toMatchObject({ kind: 'arranged', moves: [] })
    expect(writes).toHaveBeenCalledTimes(2)
    expect(toasts()).toEqual([{ message: t('arrange.tidy'), kind: 'info' }])
  })

  it('« Éléments reliés seulement » : une écriture sans les éléments sans lien, rien mémorisé', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)

    api.arrange(new Set())
    expect(arranger.results[0].kind).toBe('confirm')
    api.resolveConfirm('linked')
    expect(arranger.inputs[1].unlinkedChoice).toBe('linked')
    expect(writes).toHaveBeenCalledTimes(1)
    const moved = writes.mock.calls[0][1].map((m) => m.id)
    expect(moved.length).toBeGreaterThan(0)
    for (const id of ['f1', 'i1', 'n1']) expect(moved).not.toContain(id)

    // Rien n'a été mémorisé : la question revient ; « Annuler » n'écrit rien.
    api.arrange(new Set())
    expect(arranger.results[2]).toMatchObject({ kind: 'confirm', unlinkedIds: ['f1', 'i1', 'n1'] })
    const beforeCancel = positions(handle)
    api.resolveConfirm('cancel')
    expect(arranger.inputs).toHaveLength(3)
    expect(writes).toHaveBeenCalledTimes(1)
    expect(positions(handle)).toEqual(beforeCancel)
  })

  it('la réponse recalcule sur l’état COURANT (un pair a bougé un nœud pendant la question)', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    api.arrange(new Set())
    expect(arranger.results[0].kind).toBe('confirm')

    // Un pair (origine non suivie par l'annulation locale) déplace la personne et ajoute une note.
    handle.doc.transact(() => {
      getNodesMap(handle.doc).get('p')?.set('x', 3080)
      getNodesMap(handle.doc).get('p')?.set('y', 2002)
      getNodesMap(handle.doc).set('n2', nodeToYMap(node('n2', 'text', { x: -9000, y: 0, createdAt: T0 + 7 })))
    }, 'peer')

    api.resolveConfirm('all')
    expect(writes).toHaveBeenCalledTimes(1)
    const recomputed = arranger.inputs[1]
    expect(recomputed.items.find((item) => item.id === 'p')).toMatchObject({ x: 3080, y: 2002 })
    expect(recomputed.items.some((item) => item.id === 'n2')).toBe(true)
    const result = arranger.results[1]
    if (result.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${result.kind}`)
    // Écrit tel quel, sans redemander (même pour la note ajoutée entre-temps : « sans redemander »).
    expect(writes.mock.calls[0][1]).toEqual(result.moves)
    expect(result.moves.some((m) => m.id === 'n2')).toBe(true)
    // L'ancre (la personne, racine de l'arbre) garde sa NOUVELLE place (déjà calée : 140·22, 91·22).
    expect(result.moves.some((m) => m.id === 'p')).toBe(false)
    expect(positions(handle).get('p')).toEqual({ x: 3080, y: 2002 })
  })

  it('sélection de ≥ 2 éléments : jamais de question, une seule écriture, seulement la sélection', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    const selected = new Set(['n1', 'f1', 'i1', 'z-inconnu'])
    api.arrange(selected, 'smart')
    expect(arranger.results[0]).toMatchObject({ kind: 'arranged', selection: true })
    expect(writes).toHaveBeenCalledTimes(1)
    for (const move of writes.mock.calls[0][1]) expect(selected.has(move.id), move.id).toBe(true)
    expect(reactFlow.fitView.mock.calls[0][0]).toMatchObject({ nodes: expect.arrayContaining([{ id: 'n1' }, { id: 'f1' }, { id: 'i1' }]) })
  })

  it('mode Par liens : jamais de question, les éléments sans lien ne bougent pas', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    api.arrange(new Set(), 'links')
    expect(arranger.results[0].kind).toBe('arranged')
    expect(writes).toHaveBeenCalledTimes(1)
    const moved = writes.mock.calls[0][1].map((m) => m.id)
    for (const id of ['f1', 'i1', 'n1']) expect(moved).not.toContain(id)
  })

  it('éléments masqués (P4) et liens masqués (P10) : transmis par le crochet au rangement', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const api = mount({ handle, hiddenIds: new Set(['i1']) }, arranger)
    api.arrange(new Set())
    // L'image masquée n'est ni rangée ni comptée dans la question.
    expect(arranger.results[0]).toEqual({ kind: 'confirm', unlinkedIds: ['f1', 'n1'], offerLinkedOnly: true })
    api.resolveConfirm('all')
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][1].map((m) => m.id)).not.toContain('i1')

    // Deux éléments reliés seulement par un lien masqué : « Rien à ranger par liens ».
    const pair = makeHandle([node('a', 'text', { x: 0 }), node('b', 'text', { x: 900, y: 700 })], [edge('ab', 'a', 'b')])
    const api2 = mount({ handle: pair, hiddenEdgeIds: new Set(['ab']) }, spyArranger())
    writes.mockClear()
    clearToasts()
    api2.arrange(new Set(), 'links')
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ message: t('arrange.nothing'), kind: 'info' }])
  })

  it('zone trop petite : éléments retenus (kept du moteur) → arrange.keptInZone, rien écrit', () => {
    const zone = node('z', 'group', { x: 0, y: 0, width: 300, height: 300 })
    const members = [
      node('a', 'link', { x: 10, y: 10, width: 200, height: 80 }),
      node('b', 'link', { x: 10, y: 150, width: 200, height: 80 }),
      node('c', 'link', { x: 60, y: 200, width: 200, height: 80 })
    ]
    const handle = makeHandle([zone, ...members], [edge('ab', 'a', 'b'), edge('bc', 'b', 'c')])
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    api.arrange(new Set(), 'links')
    expect(arranger.results[0]).toMatchObject({ kind: 'arranged', moves: [], kept: 3 })
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ message: t('arrange.keptInZone', { count: 3 }), kind: 'info' }])
  })

  it('mode Par date : variante B (« Ranger » = all), une écriture, toast avec unité et colonnes', () => {
    const notes = [
      node('d1', 'text', { x: 0, y: 0, createdAt: T0 }),
      node('d2', 'text', { x: 3000, y: 100, createdAt: T0 + 60_000 }),
      node('d3', 'text', { x: -2000, y: 2500, createdAt: T0 + DAY }),
      node('d4', 'text', { x: 900, y: -3000, createdAt: T0 + DAY + 60_000 })
    ]
    const handle = makeHandle(notes, [])
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    api.arrange(new Set(), 'added')
    expect(arranger.results[0]).toMatchObject({ kind: 'confirm', offerLinkedOnly: false })
    api.resolveConfirm('all')
    expect(writes).toHaveBeenCalledTimes(1)
    const result = arranger.results[1]
    if (result.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${result.kind}`)
    expect(result.added).toEqual({ unit: 'day', columns: 2, unknown: false })
    expect(toasts()).toEqual([
      {
        message: t('arrange.doneByAdded', {
          count: result.moves.length,
          columns: 2,
          unit: t('arrange.unit.day'),
          note: '',
          undo: UNDO
        }),
        kind: 'success'
      }
    ])
  })

  it('visiteur : rien ; frise ou tracé de lien : toast « indisponible », rien calculé ni écrit', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    mount({ handle, canEdit: false }, arranger).arrange(new Set(['n1', 'f1']), 'smart')
    expect(arranger.inputs).toHaveLength(0)
    expect(toasts()).toEqual([])
    mount({ handle, blocked: true }, arranger).arrange(new Set(['n1', 'f1']), 'grid')
    expect(arranger.inputs).toHaveLength(0)
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ message: t('arrange.unavailable'), kind: 'info' }])
  })

  it('10 fichiers sans lien sélectionnés (MIME lu dans le document Yjs) : rangés par famille, jamais « Rien à… » (§6.2-6, vrai moteur)', () => {
    const HASH = (n: number): string => `hash${String(n).padStart(2, '0')}abcdefABCDEF0123`
    // Titres SANS extension pour les fichiers par hash : seule la métadonnée (readFileMeta) dit leur famille.
    const files = [
      node('pdf-a', 'file', { title: 'scan-1', content: HASH(1), createdAt: T0 + 9 }),
      node('pdf-b', 'file', { title: 'old', content: 'data:application/pdf;base64,JVBERi0=', createdAt: T0 + 2 }),
      node('pdf-c', 'file', { title: 'rapport.pdf', createdAt: T0 + 5 }),
      node('pdf-d', 'file', { title: 'scan-2', content: HASH(2), createdAt: T0 + 1 }),
      node('img-a', 'image', { title: 'collée', content: 'data:image/png;base64,iVBOR', createdAt: T0 + 7 }),
      node('img-b', 'file', { title: 'capture', content: HASH(3), createdAt: T0 + 3 }),
      node('img-c', 'file', { title: 'photo.jpg', createdAt: T0 + 8 }),
      node('aud-a', 'file', { title: 'son.mp3', createdAt: T0 + 6 }),
      node('aud-b', 'file', { title: 'enregistrement', content: HASH(4), createdAt: T0 + 4 }),
      node('oth-a', 'file', { title: 'x.bin', createdAt: T0 + 10 })
    ].map((n, i) => ({ ...n, x: ((i * 7919) % 13) * 400 - 2000, y: ((i * 104729) % 11) * 300 - 1500 }))
    const groups: Record<string, string[]> = {
      pdf: ['pdf-d', 'pdf-b', 'pdf-c', 'pdf-a'],
      image: ['img-b', 'img-a', 'img-c'],
      audio: ['aud-b', 'aud-a'],
      other: ['oth-a']
    }
    const metas: Array<[number, string]> = [
      [1, 'application/pdf'],
      [2, 'application/pdf'],
      [3, 'image/png'],
      [4, 'audio/mpeg']
    ]
    const readingOrder = (ids: string[], at: Map<string, { x: number; y: number }>): string[] =>
      [...ids].sort((a, b) => at.get(a)!.y - at.get(b)!.y || at.get(a)!.x - at.get(b)!.x)

    for (const mode of ['smart', 'type', 'grid'] as const) {
      const handle = makeHandle(files, [])
      handle.doc.transact(() => {
        for (const [n, mime] of metas) getFilesMap(handle.doc).set(`m:${HASH(n)}`, { mime, chunkCount: 1, size: 10 })
      })
      writes.mockClear()
      clearToasts()
      const arranger = spyArranger()
      mount({ handle }, arranger).arrange(new Set(files.map((f) => f.id)), mode)
      expect(arranger.results[0], mode).toMatchObject({ kind: 'arranged', selection: true })
      expect(writes, mode).toHaveBeenCalledTimes(1)
      expect(toasts()[0]?.kind, mode).toBe('success')
      // Le MIME du document (hash → readFileMeta) est bien arrivé au rangement.
      expect(arranger.inputs[0].items.find((item) => item.id === 'aud-b')?.mime).toBe('audio/mpeg')
      const at = positions(handle)
      if (mode === 'grid') {
        // Une seule grille de ⌈√10⌉ = 4 colonnes : famille, puis ordre d'ajout.
        const all = Object.values(groups).flat()
        expect(readingOrder(all, at), mode).toEqual(all)
        expect(new Set(all.map((id) => at.get(id)!.x)).size).toBe(4)
        continue
      }
      // Un bloc par groupe, dans l'ordre PDF, images, audio, autres ; ordre d'ajout dans chaque bloc.
      const boxes = Object.entries(groups).map(([name, ids]) => {
        expect(readingOrder(ids, at), `${mode} ${name}`).toEqual(ids)
        return { name, ...bboxOfIds(ids, at) }
      })
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i], boxes[j]]
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
          expect(apart, `${mode} : ${a.name} / ${b.name}`).toBe(true)
        }
      }
      const blockOrder = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x).map((box) => box.name)
      expect(blockOrder, mode).toEqual(['pdf', 'image', 'audio', 'other'])
    }

    function bboxOfIds(ids: string[], at: Map<string, { x: number; y: number }>): { x: number; y: number; w: number; h: number } {
      const xs = ids.map((id) => at.get(id)!.x)
      const ys = ids.map((id) => at.get(id)!.y)
      const x = Math.min(...xs)
      const y = Math.min(...ys)
      return { x, y, w: Math.max(...xs) + 260 - x, h: Math.max(...ys) + 118 - y }
    }
  })

  it('arrangeur par défaut = arrangeBoard : la sélection est rangée en une écriture', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const api = mount({ handle })
    api.arrange(new Set(['n1', 'f1', 'i1']))
    expect(writes).toHaveBeenCalledTimes(1)
    // Même résultat que le vrai rangement calculé à part sur le même état (tailles estimées).
    const expected = arrangeBoard(
      buildArrangeInput({
        mode: 'smart',
        nodes: readAllNodes(makeHandle(nodes, edges).doc),
        edges,
        hiddenIds: new Set(),
        hiddenEdgeIds: new Set(),
        selectedIds: new Set(['n1', 'f1', 'i1']),
        prefs: { bucket: 'auto' },
        unlinkedChoice: 'ask',
        confirmedUnlinkedIds: new Set(),
        sizeOf: (n) => ({ width: n.width, height: unmeasuredNodeHeight(n) }),
        mimeOf: () => ''
      })
    )
    if (expected.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${expected.kind}`)
    expect(writes.mock.calls[0][1]).toEqual(expected.moves)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('raccords relevés à l’intégration', () => {
  const read = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8')

  it('barre haute / basse à sa largeur de contenu, toujours bornée par le canevas (seuils 760 / 1 100 px justes)', () => {
    const arrangeCss = read('src/renderer/src/components/board/arrangeMenu.css')
    expect(arrangeCss).toMatch(
      /\.bd-toolbar\[data-position='top'\],\s*\.bd-toolbar\[data-position='bottom'\]\s*\{\s*width:\s*max-content;\s*\}/
    )
    // La borne vient de board.css : canevas − marges, et panneau latéral déduit.
    const boardCss = read('src/renderer/src/components/board/board.css')
    expect(boardCss).toContain('max-width: calc(100% - 2 * var(--sp-3));')
    expect(boardCss).toContain('max-width: calc(100% - 320px - 2 * var(--sp-3));')
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('Q5 (a) : zone agrandie écrite avec les positions, un seul Ctrl+Z (N-Q5-10)', () => {
  /**
   * zs14 en nœuds du document : zone z (0, 0, 1 800 × 1 400) et étoile de 14 fiches `link` de
   * 430 × 290. `link` n'est pas auto-hauteur : taille stockée = taille de calcul (aucune mesure).
   */
  function zs14(): { nodes: BoardNodeData[]; edges: BoardEdgeData[] } {
    const board = boardByKey('zs14')
    const nodes = board.items.map((i) =>
      node(i.id, i.kind, {
        x: i.x,
        y: i.y,
        width: i.storedWidth,
        height: i.storedHeight,
        title: i.title,
        createdAt: i.createdAt,
        updatedAt: i.createdAt
      })
    )
    return { nodes, edges: board.edges.map((e) => edge(e.id, e.source, e.target)) }
  }
  const zoneOf = (doc: Y.Doc): { x: number; y: number; width: number; height: number } => {
    const z = readAllNodes(doc).find((n) => n.id === 'z')!
    return { x: z.x, y: z.y, width: z.width, height: z.height }
  }
  const placed = (doc: Y.Doc): Map<string, { x: number; y: number }> =>
    new Map(readAllNodes(doc).map((n) => [n.id, { x: n.x, y: n.y }]))

  it('Par liens : UN arrangeNodes avec la taille ; UN Ctrl+Z rend positions et taille ; un pair reçoit tout en UNE mise à jour', () => {
    const { nodes, edges } = zs14()
    const handle = makeHandle(nodes, edges)
    const before = positions(handle)
    expect(zoneOf(handle.doc)).toEqual({ x: 0, y: 0, width: 1800, height: 1400 })
    // Un pair : 2e document, synchronisé par les mises à jour Yjs du premier.
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(handle.doc))
    const updates: Uint8Array[] = []
    const onUpdate = (update: Uint8Array): void => {
      updates.push(update)
    }
    handle.doc.on('update', onUpdate)
    const arranger = spyArranger()
    const api = mount({ handle }, arranger)
    api.arrange(new Set(), 'links')
    handle.doc.off('update', onUpdate)

    // Un seul rangement, sans question (Par liens), qui agrandit la zone.
    expect(arranger.inputs).toHaveLength(1)
    const result = arranger.results[0]
    if (result.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${result.kind}`)
    expect(result.zoneSizes).toEqual([{ id: 'z', width: 2790, height: 1950 }])
    expect(result.moves).toHaveLength(14)
    expect(result.kept).toBe(0)
    // UNE écriture : positions ET taille (5e argument).
    expect(writes).toHaveBeenCalledTimes(1)
    const [, moves, , author, zoneSizes] = writes.mock.calls[0]
    expect(moves).toEqual(result.moves)
    expect(author).toBe('bob')
    expect(zoneSizes).toEqual([{ id: 'z', width: 2790, height: 1950 }])
    // Taille écrite dans le document, coin haut-gauche inchangé ; positions écrites.
    expect(zoneOf(handle.doc)).toEqual({ x: 0, y: 0, width: 2790, height: 1950 })
    const after = positions(handle)
    for (const m of moves) expect(after.get(m.id)).toEqual({ x: m.x, y: m.y })
    expect(toasts()).toEqual([{ message: t('arrange.done', { count: 14, undo: UNDO }), kind: 'success' }])
    // Recadrage : les fiches rangées, jamais la zone agrandie.
    expect(reactFlow.fitView).toHaveBeenCalledTimes(1)
    const fitIds = ((reactFlow.fitView.mock.calls[0][0]?.nodes ?? []) as Array<{ id: string }>).map((n) => n.id)
    expect(fitIds).not.toContain('z')
    expect([...fitIds].sort()).toEqual(moves.map((m) => m.id).sort())

    // Le pair reçoit la taille ET les positions en UNE mise à jour.
    expect(updates).toHaveLength(1)
    Y.applyUpdate(peer, updates[0])
    expect(zoneOf(peer)).toEqual({ x: 0, y: 0, width: 2790, height: 1950 })
    expect(placed(peer)).toEqual(after)

    // 2e rangement : déjà rangé, rien n'est écrit (ni position, ni taille).
    clearToasts()
    api.arrange(new Set(), 'links')
    const second = arranger.results[1]
    if (second.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${second.kind}`)
    expect(second.moves).toEqual([])
    expect(second.zoneSizes).toBeUndefined()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(toasts()).toEqual([{ message: t('arrange.tidy'), kind: 'info' }])

    // UN Ctrl+Z rend tout : positions et taille de la zone.
    expect(handle.undo.undoStack).toHaveLength(1)
    handle.undo.undo()
    expect(positions(handle)).toEqual(before)
    expect(zoneOf(handle.doc)).toEqual({ x: 0, y: 0, width: 1800, height: 1400 })
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('T-0019 : aperçu avant d’appliquer (useAutoArrange + vrai arrangeBoard)', () => {
  const SIZE = { width: 1000, height: 800 }
  /** Vue rendue par le faux `getViewport` (celle d'avant l'aperçu). */
  const ORIGIN = { x: 12, y: -34, zoom: 0.8 }
  const SELECTED = new Set(['n1', 'f1', 'i1'])
  const CHANGED = (): Array<{ message: string; kind: string }> => [
    { message: t('arrange.preview.cancelledChanged'), kind: 'info' }
  ]

  /**
   * Comme `mount`, mais rend aussi l'objet d'options VIVANT (celui que lit le crochet) : le
   * modifier après coup simule un nouveau rendu de BoardView (filtres, frise, rôle, partage).
   */
  function mountLive(
    options: Partial<UseAutoArrangeOptions> & { handle: BoardHandle },
    arranger?: Arranger
  ): { api: AutoArrangeApi; live: UseAutoArrangeOptions } {
    const live: UseAutoArrangeOptions = {
      author: 'bob',
      canEdit: true,
      blocked: false,
      getNodes: () => readAllNodes(live.handle.doc),
      getEdges: () => readAllEdges(live.handle.doc),
      getViewportSize: () => SIZE,
      hiddenIds: new Set(),
      hiddenEdgeIds: new Set(),
      ...options
    }
    let api: AutoArrangeApi | null = null
    function Probe(): null {
      api = useAutoArrange(live, arranger)
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    if (!api) throw new Error('crochet non rendu')
    return { api, live }
  }

  type Step = (api: AutoArrangeApi, live: UseAutoArrangeOptions) => void
  /**
   * Lit l'état RENDU par le crochet (`preview`, qui pilote la barre, les fantômes et l'écouteur
   * clavier). Côté serveur, une mise à jour d'état faite PENDANT le rendu du composant le relance
   * aussitôt (mise à jour « en phase de rendu ») : chaque pas est donc joué pendant une passe, et
   * un compteur force la passe suivante, qui voit l'état à jour. Les effets ne tournent pas.
   * Rend l'API vue à chaque passe : [0] avant tout pas, [k] après le k-ième.
   */
  function playLive(
    options: Partial<UseAutoArrangeOptions> & { handle: BoardHandle },
    arranger: Arranger,
    steps: Step[]
  ): AutoArrangeApi[] {
    const live: UseAutoArrangeOptions = {
      author: 'bob',
      canEdit: true,
      blocked: false,
      getNodes: () => readAllNodes(live.handle.doc),
      getEdges: () => readAllEdges(live.handle.doc),
      getViewportSize: () => SIZE,
      hiddenIds: new Set(),
      hiddenEdgeIds: new Set(),
      ...options
    }
    const seen: AutoArrangeApi[] = []
    let next = 0
    function Probe(): null {
      const [, bump] = useState(0)
      const api = useAutoArrange(live, arranger)
      seen.push(api)
      if (next < steps.length) {
        steps[next++](api, live)
        bump((n) => n + 1)
      }
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    expect(seen).toHaveLength(steps.length + 1)
    return seen
  }
  function arrangedAt(results: ArrangeResult[], index: number): Extract<ArrangeResult, { kind: 'arranged' }> {
    const result = results[index]
    if (result?.kind !== 'arranged') throw new Error(`attendu arranged, reçu ${result?.kind}`)
    return result
  }
  const enablePreview = (): void => useArrangePrefs.setState({ preview: true })

  it('activé : rien écrit, aucun message, vue cadrée sur les cibles ; Appliquer → UNE écriture du plan montré, UN Ctrl+Z, messages, recadrage', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const before = positions(handle)
    const arranger = spyArranger()
    const { api } = mountLive({ handle }, arranger)

    api.arrange(SELECTED, 'smart')
    const result = arrangedAt(arranger.results, 0)
    expect(result.moves.length).toBeGreaterThan(0)
    expect(writes).not.toHaveBeenCalled()
    expect(positions(handle)).toEqual(before)
    expect(toasts()).toEqual([])
    expect(reactFlow.fitView).not.toHaveBeenCalled()
    // Vue mémorisée AVANT le cadrage ; cadrage = getViewportForBounds(cibles, canevas, 0,05, 1,25, 0,2).
    expect(reactFlow.getViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.getViewport.mock.invocationCallOrder[0]).toBeLessThan(
      reactFlow.setViewport.mock.invocationCallOrder[0]
    )
    const input = arranger.inputs[0]
    const bounds = previewBounds(input, result)
    expect(bounds).not.toBeNull()
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.setViewport.mock.calls[0]).toEqual([
      getViewportForBounds(bounds!, SIZE.width, SIZE.height, 0.05, 1.25, 0.2),
      { duration: 400 }
    ])
    expect(reactFlow.setViewport.mock.calls[0][0].zoom).toBeLessThanOrEqual(1.25)
    // Fantômes = exactement les déplacements du résultat.
    const shown = previewGhosts(input, result).items.map(({ id, x, y }) => ({ id, x, y }))
    expect(shown).toEqual(result.moves)

    api.applyPreview()
    // Aucun recalcul : le plan MONTRÉ est écrit, en une transaction.
    expect(arranger.inputs).toHaveLength(1)
    expect(writes).toHaveBeenCalledTimes(1)
    const [writtenHandle, moves, , author] = writes.mock.calls[0]
    expect(writtenHandle).toBe(handle)
    expect(moves).toEqual(shown)
    expect(author).toBe('bob')
    const after = positions(handle)
    for (const m of moves) expect(after.get(m.id)).toEqual({ x: m.x, y: m.y })
    // Messages gardés, poussés maintenant ; l'écriture n'a pas annulé l'aperçu (vidé avant).
    expect(toasts()).toEqual([{ message: t('arrange.done', { count: moves.length, undo: UNDO }), kind: 'success' }])
    expect(reactFlow.fitView).toHaveBeenCalledTimes(1)
    expect(reactFlow.fitView.mock.calls[0][0]).toMatchObject({ padding: 0.2, maxZoom: 1.25 })
    // Aperçu fermé : un 2e « Appliquer » n'écrit rien.
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    // UN Ctrl+Z rend tout.
    expect(handle.undo.undoStack).toHaveLength(1)
    handle.undo.undo()
    expect(positions(handle)).toEqual(before)
  })

  it('état RENDU `preview` : plan, fantômes, cadre et messages gardés tels que montrés ; Appliquer le vide et écrit CE plan', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    let writesWhileOpen = -1
    const seen = playLive({ handle }, arranger, [
      (api) => api.arrange(SELECTED, 'smart'),
      (api) => {
        writesWhileOpen = writes.mock.calls.length
        api.applyPreview()
      }
    ])
    expect(seen[0].preview).toBeNull()
    const shown = seen[1].preview
    if (!shown) throw new Error('aperçu non rendu')
    const input = arranger.inputs[0]
    const result = arrangedAt(arranger.results, 0)
    expect(shown.mode).toBe('smart')
    // Fantômes rendus = exactement les déplacements du résultat (pas recalculés par le test).
    expect(shown.ghosts.items.length).toBeGreaterThan(0)
    expect(shown.ghosts.items.map(({ id, x, y }) => ({ id, x, y }))).toEqual(result.moves)
    expect(shown.ghosts).toEqual(previewGhosts(input, result))
    expect(shown.bounds).toEqual(previewBounds(input, result))
    expect(shown.apply.moves).toEqual(result.moves)
    expect(shown.toasts).toEqual([
      { key: 'arrange.done', params: { count: result.moves.length, undo: UNDO }, level: 'success' }
    ])
    // (toBe : une comparaison en profondeur parcourrait tout le document Yjs.)
    expect(shown.snapshot.handle).toBe(handle)
    expect(shown.snapshot.canEdit).toBe(true)
    expect(shown.snapshot.blocked).toBe(false)
    expect(writesWhileOpen).toBe(0)
    // Appliquer : l'aperçu rendu disparaît ; UNE écriture, celle du plan montré.
    expect(seen[2].preview).toBeNull()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][1]).toEqual(shown.apply.moves)
  })

  it('état RENDU `preview` : remplacé par un autre mode, fermé par Annuler, par un changement du tableau ; option coupée → aucun', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const seen = playLive({ handle }, arranger, [
      (api) => api.arrange(SELECTED, 'smart'),
      (api) => api.arrange(SELECTED, 'grid'),
      (api) => api.cancelPreview(),
      (api) => api.arrange(SELECTED, 'smart'),
      () => handle.doc.transact(() => getNodesMap(handle.doc).get('n1')?.set('x', 777), 'peer'),
      () => useArrangePrefs.setState({ preview: false }),
      (api) => api.arrange(SELECTED, 'smart')
    ])
    expect(seen.map((api) => api.preview?.mode ?? null)).toEqual([null, 'smart', 'grid', null, 'smart', null, null, null])
    expect(seen[2].preview?.apply.moves).toEqual(arrangedAt(arranger.results, 1).moves)
    expect(seen[4].preview?.apply.moves).toEqual(arrangedAt(arranger.results, 2).moves)
    // Changement du tableau : message ; option coupée : écriture directe, comme avant.
    expect(toasts()[0]).toEqual(CHANGED()[0])
    expect(writes).toHaveBeenCalledTimes(1)
    expect(toasts().at(-1)?.kind).toBe('success')
  })

  it('zone agrandie : fantôme à sa nouvelle taille ; Appliquer écrit positions ET taille en une fois', () => {
    enablePreview()
    const board = boardByKey('zs14')
    const nodes = board.items.map((i) =>
      node(i.id, i.kind, { x: i.x, y: i.y, width: i.storedWidth, height: i.storedHeight, title: i.title, createdAt: i.createdAt })
    )
    const handle = makeHandle(nodes, board.edges.map((e) => edge(e.id, e.source, e.target)))
    const arranger = spyArranger()
    const { api } = mountLive({ handle }, arranger)
    api.arrange(new Set(), 'links')
    const result = arrangedAt(arranger.results, 0)
    expect(result.zoneSizes).toEqual([{ id: 'z', width: 2790, height: 1950 }])
    expect(writes).not.toHaveBeenCalled()
    const ghosts = previewGhosts(arranger.inputs[0], result)
    expect(ghosts.zones).toEqual([{ id: 'z', x: 0, y: 0, width: 2790, height: 1950 }])
    expect(ghosts.items).toHaveLength(14)
    // Le cadre ne contient jamais la zone (comme le recadrage d'après écriture).
    const bounds = previewBounds(arranger.inputs[0], result)!
    expect(bounds.width).toBeLessThan(2790)
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][4]).toEqual([{ id: 'z', width: 2790, height: 1950 }])
    expect(toasts()).toEqual([{ message: t('arrange.done', { count: 14, undo: UNDO }), kind: 'success' }])
    expect(handle.undo.undoStack).toHaveLength(1)
  })

  it('Annuler : rien écrit, aucun message, la vue d’avant revient', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const before = positions(handle)
    const { api } = mountLive({ handle }, spyArranger())
    api.arrange(SELECTED, 'smart')
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    api.cancelPreview()
    expect(writes).not.toHaveBeenCalled()
    expect(positions(handle)).toEqual(before)
    expect(toasts()).toEqual([])
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(2)
    expect(reactFlow.setViewport.mock.calls[1]).toEqual([ORIGIN, { duration: 400 }])
    // Plus d'aperçu : Appliquer et Annuler ne font plus rien.
    api.applyPreview()
    api.cancelPreview()
    expect(writes).not.toHaveBeenCalled()
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(2)
    expect(handle.undo.undoStack).toHaveLength(0)
  })

  it('T-0037 : Ctrl+Z pendant l’aperçu ferme l’aperçu et ne défait PAS la dernière modification ; le suivant la défait', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const startX = positions(handle).get('n1')!.x
    // Une vraie modification, locale (dans la pile d'annulation), AVANT l'aperçu.
    handle.doc.transact(() => getNodesMap(handle.doc).get('n1')?.set('x', 555), handle.localOrigin)
    expect(handle.undo.undoStack).toHaveLength(1)
    // `undo` espionné : il ne doit PAS être appelé par le Ctrl+Z qui ferme l'aperçu.
    const undoSpy = vi.fn(() => handle.undo.undo())
    const outcomes: string[] = []
    const ctrlZ: Step = (api) => {
      outcomes.push(undoOrClosePreview(api.preview !== null, { undo: undoSpy, cancelPreview: api.cancelPreview }))
    }
    // Contrôle ENTRE les deux Ctrl+Z (joué pendant la passe qui suit le 1er) : l'aperçu est fermé
    // mais la dernière vraie modification est toujours là, la pile d'annulation intacte.
    const between: Step = () => {
      expect(undoSpy).not.toHaveBeenCalled()
      expect(positions(handle).get('n1')!.x).toBe(555)
      expect(handle.undo.undoStack).toHaveLength(1)
      expect(handle.undo.redoStack).toHaveLength(0)
      expect(toasts()).toEqual([])
    }
    const seen = playLive({ handle }, spyArranger(), [(api) => api.arrange(SELECTED, 'smart'), ctrlZ, between, ctrlZ])
    expect(seen.map((api) => api.preview !== null)).toEqual([false, true, false, false, false])
    expect(outcomes).toEqual(['closed-preview', 'undone'])
    // Aperçu fermé : rien écrit, vue d'origine rendue, aucun message.
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    expect(reactFlow.setViewport.mock.calls.at(-1)).toEqual([ORIGIN, { duration: 400 }])
    // Après le 2e : la dernière vraie modification est défaite (annulation habituelle).
    expect(undoSpy).toHaveBeenCalledTimes(1)
    expect(positions(handle).get('n1')!.x).toBe(startX)
    expect(handle.undo.undoStack).toHaveLength(0)
    expect(handle.undo.redoStack).toHaveLength(1)
  })

  it('T-0037 : pile d’annulation vide : le Ctrl+Z de l’aperçu n’appelle pas undo ; le bouton du haut reste actif pendant l’aperçu', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const before = positions(handle)
    const undoSpy = vi.fn(() => handle.undo.undo())
    const outcomes: string[] = []
    let topBarActive: boolean[] = []
    const seen = playLive({ handle }, spyArranger(), [
      (api) => api.arrange(SELECTED, 'smart'),
      (api) => {
        // Pendant l'aperçu : la pile est vide (flèche grisée sans aperçu), la flèche reste active.
        topBarActive = [handle.undo.canUndo(), canUndoOrClosePreview(handle.undo.canUndo(), api.preview !== null)]
        outcomes.push(undoOrClosePreview(api.preview !== null, { undo: undoSpy, cancelPreview: api.cancelPreview }))
      },
      (api) => {
        // Aperçu fermé, pile vide : la flèche est grisée de nouveau.
        topBarActive.push(canUndoOrClosePreview(handle.undo.canUndo(), api.preview !== null))
      }
    ])
    expect(seen.map((api) => api.preview !== null)).toEqual([false, true, false, false])
    expect(topBarActive).toEqual([false, true, false])
    expect(outcomes).toEqual(['closed-preview'])
    expect(undoSpy).not.toHaveBeenCalled()
    expect(positions(handle)).toEqual(before)
    expect(toasts()).toEqual([])
    expect(handle.undo.undoStack).toHaveLength(0)
    expect(handle.undo.redoStack).toHaveLength(0)
  })

  it('le tableau change pendant l’aperçu (pair) : annulé avec un message, vue laissée ; fichiers reçus : rien', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const { api } = mountLive({ handle }, spyArranger())
    api.arrange(SELECTED, 'smart')
    // Morceau de fichier reçu d'un pair : ni nœud ni lien, l'aperçu reste.
    handle.doc.transact(() => getFilesMap(handle.doc).set('m:abcdef0123', { mime: 'image/png', chunkCount: 1, size: 10 }), 'peer')
    expect(toasts()).toEqual([])
    // Un pair déplace une fiche : annulé, avec un message ; la vue n'est pas touchée.
    handle.doc.transact(() => getNodesMap(handle.doc).get('n1')?.set('x', 777), 'peer')
    expect(toasts()).toEqual(CHANGED())
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    // Plus rien à appliquer ; une 2e modification ne redit rien.
    api.applyPreview()
    handle.doc.transact(() => getEdgesMap(handle.doc).get('e1')?.set('label', 'x'), 'peer')
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual(CHANGED())
  })

  it('revérifié au clic : filtres changés (par contenu), frise ou tracé, autre document, visiteur → rien écrit, message selon la raison', () => {
    enablePreview()
    // null : l'aperçu vaut encore (écrit). Sinon : la clé du message attendu.
    const cases: Array<[string, (live: UseAutoArrangeOptions) => void, MessageKey | null]> = [
      // Mêmes filtres dans de NOUVEAUX ensembles (BoardView les recrée) : l'aperçu vaut encore.
      ['mêmes filtres', (live) => ((live.hiddenIds = new Set()), (live.hiddenEdgeIds = new Set())), null],
      // L'affichage a changé, pas le tableau : « Aperçu annulé. »
      ['filtre ajouté', (live) => (live.hiddenIds = new Set(['p'])), 'arrange.preview.cancelled'],
      ['lien masqué', (live) => (live.hiddenEdgeIds = new Set(['e1'])), 'arrange.preview.cancelled'],
      ['frise ou tracé', (live) => (live.blocked = true), 'arrange.preview.cancelled'],
      ['visiteur', (live) => (live.canEdit = false), 'arrange.preview.cancelledReadOnly'],
      ['partage reconfiguré', (live) => (live.handle = makeHandle([], [])), 'arrange.preview.cancelledChanged']
    ]
    for (const [label, change, message] of cases) {
      const { nodes, edges } = investigation()
      const handle = makeHandle(nodes, edges)
      writes.mockClear()
      clearToasts()
      const { api, live } = mountLive({ handle }, spyArranger())
      api.arrange(SELECTED, 'smart')
      change(live)
      api.applyPreview()
      expect(writes, label).toHaveBeenCalledTimes(message === null ? 1 : 0)
      if (message !== null) expect(toasts(), label).toEqual([{ message: t(message), kind: 'info' }])
      else expect(toasts()[0]?.kind, label).toBe('success')
    }
  })

  /**
   * Faux `document` sous Node, le temps de `run` : `focus(élément)` change l'élément actif
   * (null : <body>). Le crochet le lit au premier déclenchement d'une suite.
   */
  function withFakeDocument<T>(run: (focus: (element: object | null) => void) => T): T {
    const body = { tag: 'body' }
    const fake: { activeElement: object; body: object } = { activeElement: body, body }
    const scope = globalThis as { document?: unknown }
    const had = 'document' in scope
    const previous = scope.document
    scope.document = fake
    try {
      return run((element) => {
        fake.activeElement = element ?? body
      })
    } finally {
      if (had) scope.document = previous
      else delete scope.document
    }
  }
  const focusable = (name: string): { name: string; focus: ReturnType<typeof vi.fn> } => ({ name, focus: vi.fn() })

  it('chaque aperçu a un numéro NEUF (même plan identique) ; cible de retour du focus = l’élément d’avant le PREMIER aperçu', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const ranger = focusable('Ranger')
    const chevron = focusable('▾')
    const card = focusable('fiche')
    const seen = withFakeDocument((focus) =>
      playLive({ handle }, spyArranger(), [
        (api) => {
          focus(ranger)
          api.arrange(SELECTED, 'smart')
        },
        (api) => {
          focus(chevron)
          api.arrange(SELECTED, 'grid')
        },
        // Relancer le même mode redonne le MÊME plan : le numéro, lui, change.
        (api) => {
          focus(ranger)
          api.arrange(SELECTED, 'grid')
        },
        (api) => api.cancelPreview(),
        // Nouvelle suite : nouvelle cible.
        (api) => {
          focus(card)
          api.arrange(SELECTED, 'smart')
        }
      ])
    )
    const seqs = seen.map((api) => api.preview?.seq ?? null)
    expect(seqs[0]).toBeNull()
    expect(seqs[4]).toBeNull()
    const [first, second, third, , fifth] = seqs.slice(1) as number[]
    expect(second).toBeGreaterThan(first)
    expect(third).toBeGreaterThan(second)
    expect(fifth).toBeGreaterThan(third)
    expect(seen[3].preview?.apply.moves).toEqual(seen[2].preview?.apply.moves)
    expect(seen[3].preview?.mode).toBe(seen[2].preview?.mode)
    // Remplacements : la cible reste celle d'avant le premier (pas ▾).
    expect([1, 2, 3].map((index) => seen[index].preview?.returnFocus)).toEqual([ranger, ranger, ranger])
    expect(seen[5].preview?.returnFocus).toBe(card)
    // Le crochet ne déplace jamais le focus lui-même (c'est la barre qui le fait).
    for (const element of [ranger, chevron, card]) expect(element.focus).not.toHaveBeenCalled()
  })

  it('confirmation puis aperçu : la cible de retour du focus est l’élément d’avant la QUESTION, pas son bouton (retiré avec elle)', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const ranger = focusable('Ranger')
    const rangerTout = focusable('Ranger tout')
    const seen = withFakeDocument((focus) =>
      playLive({ handle }, arranger, [
        (api) => {
          focus(ranger)
          api.arrange(new Set(), 'smart')
        },
        // La question a le focus (autoFocus, clic) quand l'utilisateur répond.
        (api) => {
          focus(rangerTout)
          api.resolveConfirm('all')
        }
      ])
    )
    expect(arranger.results[0].kind).toBe('confirm')
    expect(seen[1].pendingConfirm).not.toBeNull()
    expect(seen[1].preview).toBeNull()
    expect(seen[2].pendingConfirm).toBeNull()
    const shown = seen[2].preview
    if (!shown) throw new Error('aperçu non rendu')
    expect(shown.returnFocus).toBe(ranger)
    expect(writes).not.toHaveBeenCalled()
  })

  it('élément actif = <body> (menu natif) ou hors navigateur : aucune cible de retour', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const onBody = withFakeDocument((focus) =>
      playLive({ handle }, spyArranger(), [
        (api) => {
          focus(null)
          api.arrange(SELECTED, 'smart')
        }
      ])
    )
    expect(onBody[1].preview?.returnFocus).toBeNull()
    expect(playLive({ handle }, spyArranger(), [(api) => api.arrange(SELECTED, 'smart')])[1].preview?.returnFocus).toBeNull()
  })

  it('confirmation puis aperçu : la réponse recalcule et ouvre l’aperçu ; Appliquer écrit une fois', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const { api } = mountLive({ handle }, arranger)
    api.arrange(new Set(), 'smart')
    expect(arranger.results[0].kind).toBe('confirm')
    expect(reactFlow.getViewport).not.toHaveBeenCalled()
    // Pendant la question : un nouveau déclenchement reste ignoré (inchangé).
    api.arrange(SELECTED, 'grid')
    expect(arranger.inputs).toHaveLength(1)
    api.resolveConfirm('all')
    expect(arranger.inputs).toHaveLength(2)
    const result = arrangedAt(arranger.results, 1)
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][1]).toEqual(result.moves)
    expect(toasts()).toEqual([{ message: t('arrange.done', { count: result.moves.length, undo: UNDO }), kind: 'success' }])
    expect(handle.undo.undoStack).toHaveLength(1)
  })

  it('nouveau déclenchement pendant l’aperçu : remplacé sans message ; la vue d’origine reste celle d’avant le PREMIER', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    const { api } = mountLive({ handle }, arranger)
    api.arrange(SELECTED, 'smart')
    api.arrange(SELECTED, 'grid')
    expect(arranger.inputs.map((input) => input.mode)).toEqual(['smart', 'grid'])
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    expect(reactFlow.getViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(2)
    // Appliquer écrit le DERNIER aperçu.
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][1]).toEqual(arrangedAt(arranger.results, 1).moves)

    // Un déclenchement qui n'ouvre pas d'aperçu (rien à ranger) le ferme : message, vue d'origine.
    handle.undo.undo()
    writes.mockClear()
    clearToasts()
    reactFlow.getViewport.mockClear()
    reactFlow.setViewport.mockClear()
    reactFlow.resetView()
    api.arrange(SELECTED, 'smart')
    expect(arrangedAt(arranger.results, 2).moves.length).toBeGreaterThan(0)
    api.arrange(SELECTED, 'links')
    expect(arranger.results[3]).toEqual({ kind: 'nothing', reason: 'noLinked' })
    expect(toasts()).toEqual([{ message: t('arrange.nothing'), kind: 'info' }])
    const viewCalls = reactFlow.setViewport.mock.calls
    expect(viewCalls).toHaveLength(2)
    expect(viewCalls[1]).toEqual([ORIGIN, { duration: 400 }])
    api.applyPreview()
    expect(writes).not.toHaveBeenCalled()
  })

  it('Désencombrer et « déjà rangé » : messages propres après Appliquer ; rien à écarter → pas d’aperçu', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    // Faux moteur : le lot MOTEUR teste Désencombrer lui-même ; ici, seul le branchement compte.
    let next: ArrangeResult = {
      kind: 'arranged',
      moves: [{ id: 'n1', x: 22, y: 44 }],
      kept: 0,
      scopeIds: ['n1'],
      selection: false,
      declutter: true
    }
    const { api } = mountLive({ handle }, () => next)
    api.arrange(new Set(), 'declutter')
    expect(writes).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(toasts()).toEqual([{ message: t('arrange.declutterDone', { count: 1, undo: UNDO }), kind: 'success' }])
    // Rien ne se chevauche : message tout de suite, aucun aperçu, aucun cadrage.
    clearToasts()
    reactFlow.setViewport.mockClear()
    next = { ...next, moves: [], scopeIds: [] }
    api.arrange(new Set(), 'declutter')
    expect(toasts()).toEqual([{ message: t('arrange.declutterTidy'), kind: 'info' }])
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
    api.applyPreview()
    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('visiteur, frise ou tracé avec l’aperçu activé : pas d’aperçu, mêmes messages qu’avant', () => {
    enablePreview()
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const arranger = spyArranger()
    mountLive({ handle, canEdit: false }, arranger).api.arrange(SELECTED, 'smart')
    expect(arranger.inputs).toHaveLength(0)
    expect(toasts()).toEqual([])
    mountLive({ handle, blocked: true }, arranger).api.arrange(SELECTED, 'grid')
    expect(arranger.inputs).toHaveLength(0)
    expect(toasts()).toEqual([{ message: t('arrange.unavailable'), kind: 'info' }])
    expect(writes).not.toHaveBeenCalled()
    expect(reactFlow.getViewport).not.toHaveBeenCalled()
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
  })

  it('désactivé : écriture directe comme avant, aucun cadrage d’aperçu ; Appliquer / Annuler sans effet', () => {
    const { nodes, edges } = investigation()
    const handle = makeHandle(nodes, edges)
    const { api } = mountLive({ handle }, spyArranger())
    api.arrange(SELECTED, 'smart')
    expect(writes).toHaveBeenCalledTimes(1)
    expect(toasts()[0]?.kind).toBe('success')
    expect(reactFlow.fitView).toHaveBeenCalledTimes(1)
    expect(reactFlow.getViewport).not.toHaveBeenCalled()
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
    api.applyPreview()
    api.cancelPreview()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
  })
})
