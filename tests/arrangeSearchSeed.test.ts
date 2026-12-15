/**
 * T-0041 — « Ranger » juste après une recherche : la fiche de départ (non sélectionnée) entre
 * dans la portée, seulement si la sélection est encore exactement celle de la recherche et si
 * cette fiche n'a pas d'autres liens (flow/arrangeRun.ts : `withSearchSeed`, `keepSearchFocus`).
 *
 * Vrai chemin, sans réseau : un rapport écrit à la main passe par la fin de recherche réelle
 * (`moduleRunsInternals.handleEvent` → fiches, liens, `onResults`), puis par le vrai crochet
 * `useAutoArrange` et le vrai moteur, sur un vrai document Yjs. `Board` tient la sélection comme
 * BoardView (le câblage réel est vérifié plus bas par lecture du source).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { LookupReport, ModuleFinding, ModuleOutcome } from '@shared/cosintModules'
import type { BoardEdgeData, BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { keepSearchFocus, withSearchSeed, type SearchFocus } from '@/flow/arrangeRun'
import { useAutoArrange, type AutoArrangeApi } from '@/flow/useAutoArrange'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { arrangeNodes, createGraph, deleteNodes, makeEdgeData, makeEntityNode, moveNodes } from '@/sync/boardOps'
import { getEdgesMap, getNodesMap, readAllEdges, readAllNodes } from '@/sync/model'
import { useArrangePrefs } from '@/store/arrangePrefs'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { setLocale } from '@/i18n'

const reactFlow = vi.hoisted(() => ({
  fitView: vi.fn(async () => true),
  getInternalNode: vi.fn(() => undefined),
  getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 1 })),
  setViewport: vi.fn(async () => true)
}))
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => reactFlow
}))
vi.mock('@/sync/boardOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/sync/boardOps')>()
  return { ...actual, arrangeNodes: vi.fn(actual.arrangeNodes) }
})
const writes = vi.mocked(arrangeNodes)

beforeAll(() => {
  setLocale('fr')
  vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout: () => undefined, cosint: {} })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 0
  })
  useSettings.setState({ lookupLogNoticeSeen: 1 })
})
afterAll(() => {
  vi.unstubAllGlobals()
  useSettings.setState({ lookupLogNoticeSeen: 0 })
})
beforeEach(() => {
  writes.mockClear()
  useToasts.setState({ toasts: [] })
  useArrangePrefs.setState({ prefs: { bucket: 'auto' }, preview: false })
})

// ——— Rapport écrit à la main : des comptes, dont certains (`details`) ont une personne et un
// lieu. Comme une vraie recherche de pseudo : assez de branches pour la forme radiale, où la
// fiche de départ passe au milieu (elle bouge donc vraiment). ———
function outcome(site: string, index: number): ModuleOutcome {
  const url = `https://${site}.example/alice`
  const f = (field: string, value: string): ModuleFinding => ({
    site: `${site}.example`,
    url,
    field,
    value,
    confidence: 0.9,
    source: `${site}@1.0.0`,
    fetchedAt: '2026-12-15T10:00:00Z'
  })
  return {
    slug: site,
    version: '1.0.0',
    status: 'ok',
    durationS: 1,
    error: null,
    blockedReason: null,
    findings: [
      f('profile_url', url),
      ...(index % 2 === 0 ? [f('name', `Personne ${site}`), f('location', `Lieu ${site}`)] : [])
    ]
  }
}
function report(runId: string, sites: string[]): LookupReport {
  const outcomes = sites.map(outcome)
  return {
    target: { kind: 'username', value: 'alice' },
    runId,
    durationS: 1,
    totalFindings: outcomes.reduce((sum, item) => sum + item.findings.length, 0),
    outcomes
  }
}
const SITES = ['un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit']

/** Un tableau avec sa sélection, tenue comme dans BoardView. */
class Board {
  readonly handle: BoardHandle
  readonly seedId: string
  selection: ReadonlySet<string> = new Set()
  focus: SearchFocus | null = null
  canEdit = true
  hiddenIds: ReadonlySet<string> = new Set()
  hiddenEdgeIds: ReadonlySet<string> = new Set()
  private static count = 0

  constructor() {
    const doc = new Y.Doc()
    const localOrigin = { source: 'test' }
    const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
      trackedOrigins: new Set([localOrigin]),
      captureTimeout: 10_000
    })
    this.handle = { doc, localOrigin, undo, boardId: `seed-${++Board.count}` } as unknown as BoardHandle
    const seed = makeEntityNode({ entityType: 'username', title: 'alice', x: 0, y: 0 }, 'bob')
    this.seedId = seed.id
    createGraph(this.handle, [seed], [])
  }
  nodes = (): BoardNodeData[] => readAllNodes(this.handle.doc)
  edges = (): BoardEdgeData[] => readAllEdges(this.handle.doc)
  node(id: string): BoardNodeData {
    const found = this.nodes().find((node) => node.id === id)
    if (!found) throw new Error(`fiche absente : ${id}`)
    return found
  }
  at(id: string): { x: number; y: number } {
    const { x, y } = this.node(id)
    return { x, y }
  }
  positions = (): Map<string, { x: number; y: number }> =>
    new Map(this.nodes().map((node) => [node.id, { x: node.x, y: node.y }]))
  select(ids: Iterable<string>): void {
    this.selection = new Set(ids)
    this.focus = keepSearchFocus(this.focus, this.selection)
  }
  /** Fin d'une recherche sur la fiche de départ : vrai chemin, `onResults` compris. */
  search(sites: string[] = SITES): string[] {
    const created: string[] = []
    const owner: ModuleRunsOwner = {
      options: {
        current: {
          handle: this.handle,
          author: 'bob',
          canEdit: true,
          getNodes: this.nodes,
          getEdges: this.edges,
          onResults: (seedId, newIds) => {
            created.push(...newIds)
            this.focus = { seedId, ids: new Set(newIds) }
            this.select(newIds)
          }
        }
      },
      setRuns: () => {}
    }
    const session = moduleRunsInternals.getSession(this.handle.boardId)
    moduleRunsInternals.attach(session, owner)
    const runId = `r-${this.handle.boardId}-${sites.join('')}`
    const run: ModuleRunInternal = {
      key: runId,
      runId,
      seedId: this.seedId,
      target: 'alice',
      kind: 'username',
      slugs: sites,
      names: sites,
      state: 'running',
      addon: null,
      progress: null,
      cancelled: false,
      addonEntry: null,
      fromFile: false
    }
    session.queue.push(run)
    moduleRunsInternals.handleEvent(session, run, { runId, type: 'done', report: report(runId, sites) })
    expect(created.length).toBeGreaterThan(0)
    return created
  }
  scope(): ReadonlySet<string> {
    return withSearchSeed(this.selection, this.focus, {
      nodes: this.nodes(),
      edges: this.edges(),
      hiddenIds: this.hiddenIds,
      hiddenEdgeIds: this.hiddenEdgeIds
    })
  }
  /** Joue des actions PENDANT le rendu du crochet ; rend l'API vue après la dernière. */
  play(...steps: Array<(api: AutoArrangeApi) => void>): AutoArrangeApi {
    let last: AutoArrangeApi | null = null
    let next = 0
    const board = this
    function Probe(): null {
      const [, bump] = useState(0)
      last = useAutoArrange({
        handle: board.handle,
        author: 'bob',
        canEdit: board.canEdit,
        blocked: false,
        getNodes: board.nodes,
        getEdges: board.edges,
        getViewportSize: () => ({ width: 1000, height: 800 }),
        hiddenIds: board.hiddenIds,
        hiddenEdgeIds: board.hiddenEdgeIds
      })
      if (next < steps.length) {
        steps[next++](last)
        bump((n) => n + 1)
      }
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    if (!last) throw new Error('crochet non rendu')
    return last
  }
  /** « Ranger » de la barre, du raccourci ou du menu de l'application. */
  arrange = (api: AutoArrangeApi): void => api.arrange(this.selection, 'smart', this.focus)
}

/**
 * Le moteur garde la fiche de départ sur place et range ses résultats AUTOUR d'elle, sauf si
 * d'autres fiches gênent : ici, des notes posées tout près l'obligent à se déplacer. Sur ce
 * tableau, « elle n'a pas bougé » prouve donc qu'elle n'a pas été rangée.
 */
function crowdedBoard(): Board {
  const board = new Board()
  const notes = [-1, 0, 1].map((k) =>
    makeEntityNode({ entityType: 'person', title: `Note ${k}`, x: -440, y: k * 220 }, 'bob')
  )
  createGraph(board.handle, notes, [])
  return board
}

describe('T-0041 — Ranger juste après une recherche', () => {
  it('place libre : la fiche de départ reste sur place, au milieu de ses résultats (avant : sur le côté)', () => {
    const board = new Board()
    const results = board.search()
    const before = board.at(board.seedId)
    const around = (): { left: number; right: number } => {
      const centre = (id: string): number => board.at(id).x + board.node(id).width / 2
      const xs = results.map((id) => centre(id) - centre(board.seedId))
      return { left: xs.filter((x) => x < 0).length, right: xs.filter((x) => x > 0).length }
    }
    board.play(board.arrange)
    expect(board.at(board.seedId)).toEqual(before)
    expect(Math.min(around().left, around().right)).toBeGreaterThanOrEqual(3)
  })

  it('la fiche de départ est rangée avec ses résultats, sans être sélectionnée', () => {
    const board = crowdedBoard()
    const results = board.search()
    const before = board.positions()
    expect(board.scope()).toEqual(new Set([...results, board.seedId]))
    board.play(board.arrange)
    expect(writes).toHaveBeenCalledTimes(1)
    expect(board.at(board.seedId)).not.toEqual(before.get(board.seedId))
    expect(board.selection).toEqual(new Set(results))
    // Ranger de nouveau (sélection inchangée) : déjà rangé, rien n'est écrit.
    board.play(board.arrange)
    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('mêmes positions que si on range tout le tableau (elle n’est pas traitée comme un obstacle)', () => {
    const board = new Board()
    board.search()
    board.play(board.arrange)
    const withSeed = board.positions()
    board.handle.undo.undo()
    board.play((api) => api.arrange(new Set(), 'smart'))
    expect(board.positions()).toEqual(withSeed)
  })

  it('aperçu : elle est montrée à sa nouvelle place, rien n’est écrit ; Appliquer l’y pose', () => {
    useArrangePrefs.setState({ preview: true })
    const board = crowdedBoard()
    const results = board.search()
    const before = board.positions()
    const shown = board.play(board.arrange)
    const ghosts = shown.preview?.ghosts.items ?? []
    const found = ghosts.find((item) => item.id === board.seedId)
    expect(found).toBeDefined()
    const ghost = { x: found!.x, y: found!.y }
    expect(ghost).not.toEqual(before.get(board.seedId))
    expect(ghosts.some((item) => results.includes(item.id))).toBe(true)
    expect(shown.preview?.apply.fitIds).toContain(board.seedId)
    expect(board.positions()).toEqual(before)
    expect(writes).not.toHaveBeenCalled()

    const applied = board.play(board.arrange, (api) => api.applyPreview())
    expect(applied.preview).toBeNull()
    expect(board.at(board.seedId)).toEqual(ghost)
    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('autre mode (Par liens), et relance pendant un aperçu : elle est rangée aussi', () => {
    useArrangePrefs.setState({ preview: true })
    const board = crowdedBoard()
    board.search()
    const links = board.play((api) => api.arrange(board.selection, 'links', board.focus))
    expect(links.preview?.mode).toBe('links')
    expect(links.preview?.apply.fitIds).toContain(board.seedId)
    const again = board.play(board.arrange, board.arrange)
    expect(again.preview?.seq).toBe(2)
    expect(again.preview?.apply.fitIds).toContain(board.seedId)
  })

  for (const preview of [false, true]) {
    it(`un seul Ctrl+Z remet la fiche de départ ET les résultats (aperçu : ${preview ? 'oui' : 'non'})`, () => {
      useArrangePrefs.setState({ preview })
      const board = crowdedBoard()
      board.search()
      const before = board.positions()
      const steps = board.handle.undo.undoStack.length
      if (preview) board.play(board.arrange, (api) => api.applyPreview())
      else board.play(board.arrange)
      expect(board.at(board.seedId)).not.toEqual(before.get(board.seedId))
      expect(board.handle.undo.undoStack).toHaveLength(steps + 1)
      board.handle.undo.undo()
      expect(board.positions()).toEqual(before)
    })
  }
})

describe('T-0041 — elle garde les règles actuelles (non rangée) quand…', () => {
  /** « Ranger » ne doit ni l'inclure ni la bouger. */
  function expectSeedLeftAlone(board: Board): void {
    expect(board.scope()).toBe(board.selection)
    const before = board.at(board.seedId)
    board.play(board.arrange)
    expect(board.at(board.seedId)).toEqual(before)
  }

  it('une fiche a été retirée de la sélection, ajoutée, ou échangée contre une autre', () => {
    const changes: Array<(results: string[], extra: string) => string[]> = [
      (results) => results.slice(1),
      (results, extra) => [...results, extra],
      (results, extra) => [...results.slice(1), extra]
    ]
    for (const change of changes) {
      const board = crowdedBoard()
      const results = board.search()
      const extra = makeEntityNode({ entityType: 'person', title: 'Zoé', x: 3000, y: 0 }, 'bob')
      createGraph(board.handle, [extra], [])
      board.select(change(results, extra.id))
      expect(board.focus).toBeNull()
      expectSeedLeftAlone(board)
    }
  })

  it('un lien a été ajouté à la sélection (Ctrl+clic)', () => {
    const board = crowdedBoard()
    board.search()
    board.focus = keepSearchFocus(board.focus, board.selection, 0)
    expect(board.focus).not.toBeNull()
    board.focus = keepSearchFocus(board.focus, board.selection, 1)
    expect(board.focus).toBeNull()
    expectSeedLeftAlone(board)
  })

  it('la sélection a changé puis les mêmes résultats ont été repris à la main', () => {
    const board = crowdedBoard()
    const results = board.search()
    board.select([])
    board.select(results)
    expect(board.focus).toBeNull()
    expectSeedLeftAlone(board)
  })

  it('elle a un autre lien, même masqué par un filtre', () => {
    for (const hidden of [false, true]) {
      const board = crowdedBoard()
      board.search()
      const friend = makeEntityNode({ entityType: 'person', title: 'Zoé', x: 3000, y: 0 }, 'bob')
      const link = makeEdgeData({ source: friend.id, target: board.seedId }, 'bob')
      createGraph(board.handle, [friend], [link])
      if (hidden) board.hiddenEdgeIds = new Set([link.id])
      expectSeedLeftAlone(board)
    }
  })

  it('elle est dans une zone (centre de la fiche, bords compris), même si les résultats sont dehors', () => {
    const board = crowdedBoard()
    board.search()
    const seed = board.node(board.seedId)
    const zone = {
      ...makeEntityNode({ entityType: 'person', title: 'Zone', x: seed.x - 20, y: seed.y - 20 }, 'bob'),
      kind: 'group',
      width: seed.width / 2 + 20,
      height: seed.height / 2 + 20
    } as BoardNodeData
    createGraph(board.handle, [zone], [])
    expectSeedLeftAlone(board)
    // Zone d'un pixel plus étroite : son centre est dehors, elle redevient rangeable.
    getNodesMap(board.handle.doc).get(zone.id)!.set('width', zone.width - 1)
    expect(board.scope().has(board.seedId)).toBe(true)
  })

  it('elle est masquée par un filtre, ou supprimée', () => {
    const board = new Board()
    board.search()
    board.hiddenIds = new Set([board.seedId])
    expectSeedLeftAlone(board)
    deleteNodes(board.handle, [board.seedId])
    expect(board.scope()).toBe(board.selection)
  })

  it('plus aucun lien visible ne la relie à un résultat', () => {
    const board = new Board()
    board.search()
    board.hiddenEdgeIds = new Set(
      board.edges().filter((edge) => [edge.source, edge.target].includes(board.seedId)).map((edge) => edge.id)
    )
    expect(board.hiddenEdgeIds.size).toBeGreaterThan(0)
    expectSeedLeftAlone(board)
  })

  it('moins de 2 résultats rangeables : « Ranger » vise déjà tout le tableau', () => {
    const board = new Board()
    const results = board.search()
    board.hiddenIds = new Set(results.slice(1))
    expect(board.scope()).toBe(board.selection)
  })

  it('tableau en lecture seule (visiteur) : rien n’est rangé', () => {
    const board = new Board()
    board.search()
    const before = board.positions()
    board.canEdit = false
    board.play(board.arrange)
    expect(board.positions()).toEqual(before)
    expect(writes).not.toHaveBeenCalled()
  })

  it('« verrouillée » : COSINT n’a pas de fiche verrouillée ; ce test prévient si cela arrive', () => {
    // Si un verrou par fiche est ajouté un jour, `withSearchSeed` devra l'exclure : ajouter la
    // condition là-bas, puis remplacer ce test par un vrai cas.
    const types = readFileSync(resolve(__dirname, '..', 'src/renderer/src/types.ts'), 'utf8').replace(/\r\n/g, '\n')
    const start = types.indexOf('export interface BoardNodeData')
    expect(start).toBeGreaterThanOrEqual(0)
    const body = types.slice(start, types.indexOf('\n}', start)).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    expect(body).toMatch(/\bwidth: number/)
    expect(body).not.toMatch(/lock|verrou|pinned|frozen|draggable/i)
  })
})

describe('T-0041 — Suppr, glisser et clic droit n’agissent pas sur la fiche de départ', () => {
  function arrangedBoard(): { board: Board; results: string[]; seedAt: { x: number; y: number } } {
    const board = new Board()
    const results = board.search()
    board.play(board.arrange)
    expect(board.selection).toEqual(new Set(results))
    return { board, results, seedAt: board.at(board.seedId) }
  }

  it('Suppr : les résultats partent, elle reste', () => {
    const { board, results } = arrangedBoard()
    deleteNodes(board.handle, [...board.selection])
    const left = board.nodes().map((node) => node.id)
    expect(left).toEqual([board.seedId])
    expect(results.some((id) => left.includes(id))).toBe(false)
  })

  it('glisser : les résultats bougent, elle reste', () => {
    const { board, results, seedAt } = arrangedBoard()
    const first = board.at(results[0])
    moveNodes(
      board.handle,
      [...board.selection].map((id) => ({ id, x: board.at(id).x + 500, y: board.at(id).y })),
      'bob'
    )
    expect(board.at(results[0])).toEqual({ x: first.x + 500, y: first.y })
    expect(board.at(board.seedId)).toEqual(seedAt)
  })

  it('clic droit « Ranger la sélection » : exactement la sélection, elle reste', () => {
    const board = crowdedBoard()
    board.search()
    const before = board.positions()
    board.play((api) => api.arrange(board.selection, 'smart'))
    expect(board.at(board.seedId)).toEqual(before.get(board.seedId))
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0][1].some((move) => move.id === board.seedId)).toBe(false)
  })
})

describe('T-0041 — deuxième recherche sur la même fiche', () => {
  it('elle a alors d’autres liens (les anciens résultats) : règles actuelles, elle ne bouge pas', () => {
    const board = new Board()
    const first = board.search(SITES.slice(0, 3))
    board.play(board.arrange)
    const after1 = board.positions()
    const second = board.search(SITES.slice(3))
    expect(board.selection).toEqual(new Set(second))
    expect(board.scope()).toBe(board.selection)
    board.play(board.arrange)
    for (const id of [board.seedId, ...first]) expect(board.at(id)).toEqual(after1.get(id))
  })
})

describe('T-0041 — branchement (lecture de BoardView.tsx)', () => {
  const source = readFileSync(resolve(__dirname, '..', 'src/renderer/src/flow/BoardView.tsx'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

  it('barre, raccourci et menu de l’application passent la recherche ; le clic droit jamais', () => {
    const calls = [...source.matchAll(/\barrange\((selectedNodeIds[^)]*)\)/g)].map((match) => match[1])
    expect(calls).toEqual([
      "selectedNodeIdsRef.current, 'smart', searchFocusRef.current",
      'selectedNodeIdsRef.current, menuSignal.mode, searchFocusRef.current',
      'selectedNodeIds, mode, searchFocusRef.current',
      'selectedNodeIds, mode'
    ])
    const menu = source.indexOf('countArrangeCandidates(selectedNodeIds, boardNodes, hiddenIds) >= 2')
    expect(menu).toBeGreaterThan(0)
    expect(source.slice(menu, menu + 300)).toContain('(mode) => arrange(selectedNodeIds, mode)')
  })

  it('la recherche est retenue avec SA sélection, qui ne contient pas la fiche de départ, et oubliée ensuite', () => {
    expect(source).toMatch(
      /moduleFocusRef\.current = new Set\(newIds\)\s*searchFocusRef\.current = \{ seedId, ids: moduleFocusRef\.current \}\s*setSelectedEdgeIds\(new Set\(\)\)\s*setSelectedNodeIds\(new Set\(newIds\)\)/
    )
    expect(source).toMatch(
      /useEffect\(\(\) => \{\s*searchFocusRef\.current = keepSearchFocus\(searchFocusRef\.current, selectedNodeIds, selectedEdgeIds\.size\)\s*\}, \[selectedNodeIds, selectedEdgeIds\]\)/
    )
    // Aucun autre usage : ni la suppression, ni le glisser, ni le menu du clic droit ne la lisent.
    expect(source.match(/searchFocusRef/g)).toHaveLength(7)
  })
})
