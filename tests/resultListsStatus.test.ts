/**
 * v2.0 — verdict de contre-vérification dans le tableau : ligne d'une fiche de résultats
 * (champ `status`, borné, absent des anciennes listes), fiches créées (champ
 * « État » : Confirmé / À vérifier, v2.0), résultats douteux jamais créés en fiche, relance, sortie d'une ligne,
 * messages, étape « vérification des résultats… » de l'indicateur et son annulation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { LookupReport, ModuleEvent, ModuleFinding } from '@shared/cosintModules'
import { addonById } from '@shared/addonCatalog'
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap, readAllNodes } from '@/sync/model'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import { moduleResultsToGraph } from '@/lib/moduleResults'
import { mergeResultList, planModuleRun, promoteResultItems, resultRows } from '@/lib/resultLists'
import {
  cloneResultList,
  promotedNodeId,
  resultItemStatus,
  resultListToJson,
  resultStatusOf,
  sanitizeResultItem,
  sanitizeResultList
} from '@/lib/resultListModel'
import { describeOutcomes } from '@/components/modules/moduleUi'
import {
  moduleRunsInternals,
  type ModuleRunEntry,
  type ModuleRunInternal,
  type ModuleRunsOwner
} from '@/flow/useModuleRuns'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { setLocale } from '@/i18n'

const NAMES = { addon_sherlock: 'Sherlock' }
const url = (i: number): string => `https://site${i}.example/alice`

function profile(i: number, verification?: ModuleResultStatus, confidence = 0.5): ModuleFinding {
  return {
    site: `Site${i}`,
    url: url(i),
    field: 'profile_url',
    value: url(i),
    confidence,
    source: 'addon_sherlock@0.16.2',
    fetchedAt: '2026-11-17T10:00:00Z',
    ...(verification ? { verification } : {})
  }
}

function report(findings: ModuleFinding[], extra: Partial<LookupReport['outcomes'][number]> = {}): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [
      { slug: 'addon_sherlock', version: '0.16.2', status: 'ok', durationS: 1, error: null, blockedReason: null, findings, ...extra }
    ]
  }
}

const seed = (): BoardNodeData => makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'alice')
const fieldOf = (node: BoardNodeData, label: string): string | undefined => node.fields.find((f) => f.label === label)?.value

beforeEach(() => {
  setLocale('fr')
  useToasts.setState({ toasts: [] })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('modèle : champ `status` d’une ligne', () => {
  const raw = { id: 'abc', title: url(1), site: 'S', url: url(1), confidence: 80 }

  it('les trois valeurs sont conservées ; toute autre est écartée (ligne gardée, sans verdict)', () => {
    for (const status of ['confirmed', 'doubtful', 'unchecked'] as const) {
      expect(sanitizeResultItem({ ...raw, status }, 'account_profile')?.status).toBe(status)
    }
    for (const bad of ['sûr', 'CONFIRMED', '', 1, true, null, { toString: () => 'confirmed' }, ['confirmed'], 'x'.repeat(10_000)]) {
      const item = sanitizeResultItem({ ...raw, status: bad }, 'account_profile')
      expect(item).not.toBeNull()
      expect(item).not.toHaveProperty('status')
    }
    expect(resultStatusOf('doubtful')).toBe('doubtful')
    expect(resultStatusOf('constructor')).toBeNull()
  })

  it('liste écrite AVANT la fonction (aucune clé `status`) : lue telle quelle, affichée « non vérifié »', () => {
    const old = {
      v: 1,
      slug: 'addon_sherlock',
      tool: 'Sherlock',
      seedId: 'seed-1',
      type: 'account_profile',
      autoTitle: 'Sherlock — 2 comptes',
      items: [
        { id: 'a1', type: 'account_profile', title: url(1), site: 'Site1', url: url(1), confidence: 50 },
        { id: 'a2', type: 'account_profile', title: url(2), site: 'Site2', url: url(2), confidence: 50 }
      ],
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 1
    }
    const list = sanitizeResultList(old)!
    expect(list.items).toHaveLength(2)
    expect(list.items.every((item) => !('status' in item))).toBe(true)
    expect(list.items.map(resultItemStatus)).toEqual(['unchecked', 'unchecked'])
    // Réécrite sans changement : toujours aucune clé `status` (rien n'est inventé).
    expect(JSON.stringify(resultListToJson(list))).not.toContain('status')
  })

  it('copie et JSON du document conservent le verdict', () => {
    const list = sanitizeResultList({
      v: 1, slug: 'addon_sherlock', tool: 'Sherlock', seedId: 's', type: 'account_profile', autoTitle: '',
      items: [{ ...raw, status: 'confirmed' }], truncated: 0, dropped: 0, partial: false, updatedAt: 1
    })!
    expect(cloneResultList(list).items[0].status).toBe('confirmed')
    expect((resultListToJson(list).items as ModuleResultItem[])[0].status).toBe('confirmed')
  })
})

describe('plan d’une recherche', () => {
  it('peu de résultats : confirmés et non vérifiés deviennent des fiches (champ « État »), les douteux vont dans une liste', () => {
    const s = seed()
    const findings = [
      profile(1, 'confirmed', 0.8),
      profile(2, 'doubtful', 0.1),
      profile(3, 'unchecked', 0.5),
      profile(4, 'doubtful', 0.1),
      profile(5, 'confirmed', 0.8)
    ]
    const plan = planModuleRun(s, report(findings), [s], 'bob', { moduleNames: NAMES })
    // Trois fiches : jamais une fiche pour un résultat douteux.
    // v2.0 (D6) : fiches de compte « site — @pseudo », lien dans « Lien ».
    expect(plan.nodes.map((n) => n.title)).toEqual(['Site1 — @alice', 'Site3 — @alice', 'Site5 — @alice'])
    expect(plan.nodes.map((n) => fieldOf(n, 'Lien'))).toEqual([url(1), url(3), url(5)])
    // v2.0 (D7) : « Confirmé » / « À vérifier », jamais de pourcentage.
    expect(plan.nodes.map((n) => fieldOf(n, 'État'))).toEqual(['Confirmé', 'À vérifier', 'Confirmé'])
    expect(plan.nodes.map((n) => fieldOf(n, 'Confiance'))).toEqual([undefined, undefined, undefined])
    // Les deux douteux restent visibles : une fiche de résultats les porte.
    expect(plan.cardNodes).toHaveLength(1)
    const list = plan.cardNodes[0].results!
    expect(list.items.map((i) => [i.title, i.status, i.confidence])).toEqual([
      [url(2), 'doubtful', 10],
      [url(4), 'doubtful', 10]
    ])
    expect(plan.cardNodes[0].title).toBe('alice — 2 comptes')
    // Aucun lien vers un résultat douteux (seulement graine → fiches et graine → liste).
    expect(plan.edges).toHaveLength(3)
    expect(plan.cardEdges).toHaveLength(1)
  })

  it('moduleResultsToGraph seul (sans option `list`) : un douteux n’est jamais dans `nodes`', () => {
    const s = seed()
    const plan = moduleResultsToGraph(s, report([profile(1, 'doubtful', 0.1), profile(2, 'confirmed', 0.8)]), [s], 'bob')
    expect(plan.nodes.map((n) => fieldOf(n, 'Lien'))).toEqual([url(2)])
    expect(plan.listed.map((l) => [l.title, l.status])).toEqual([[url(1), 'doubtful']])
    // Le seuil de regroupement ne compte que les fiches réellement créées.
    expect(plan.stats).toEqual([{ slug: 'addon_sherlock', type: 'account_profile', created: 1 }])
  })

  it('beaucoup de résultats : une liste, chaque ligne avec son verdict et sa confiance', () => {
    const s = seed()
    const findings = [
      ...Array.from({ length: 5 }, (_, i) => profile(i, 'confirmed', 0.8)),
      ...Array.from({ length: 4 }, (_, i) => profile(10 + i, 'doubtful', 0.1)),
      ...Array.from({ length: 3 }, (_, i) => profile(20 + i, 'unchecked', 0.5))
    ]
    const plan = planModuleRun(s, report(findings), [s], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    const list = plan.cardNodes[0].results!
    expect(list.items).toHaveLength(12)
    const count = (status: string): number => list.items.filter((i) => i.status === status).length
    expect([count('confirmed'), count('doubtful'), count('unchecked')]).toEqual([5, 4, 3])
    // Tri par confiance de la fenêtre : confirmés d'abord, douteux en dernier.
    const rows = resultRows(list, [s], { query: '', sort: 'confidence', hideOnBoard: false }).rows
    expect(rows[0].item.status).toBe('confirmed')
    expect(rows.at(-1)?.item.status).toBe('doubtful')
  })

  it('outil sans contre-vérification (aucun verdict) : rien ne change — ni champ, ni clé `status`', () => {
    const s = seed()
    const few = planModuleRun(s, report([profile(1), profile(2)]), [s], 'bob', { moduleNames: NAMES })
    expect(few.nodes).toHaveLength(2)
    expect(few.nodes.every((n) => fieldOf(n, 'Vérification') === undefined)).toBe(true)
    expect(few.cardNodes).toEqual([])
    const many = planModuleRun(s, report(Array.from({ length: 9 }, (_, i) => profile(i))), [s], 'bob', { moduleNames: NAMES })
    expect(many.cardNodes[0].results!.items.every((i) => !('status' in i))).toBe(true)
  })

  it('douteux déjà sur le tableau (créé à la main) : pas de doublon, la ligne le signale', () => {
    const s = seed()
    const mine = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: url(1) }, 'alice')
    const plan = planModuleRun(s, report([profile(1, 'doubtful', 0.1)]), [s, mine], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    expect(plan.cardNodes[0].results!.items.map((i) => i.status)).toEqual(['doubtful'])
  })
})

describe('relance', () => {
  const base = (items: ModuleResultItem[]): Parameters<typeof mergeResultList>[1] => ({
    slug: 'addon_sherlock', tool: 'Sherlock', seedId: 's', type: 'account_profile', items, truncated: 0, partial: false
  })
  const item = (i: number, status?: ModuleResultStatus, confidence = 50): ModuleResultItem => ({
    id: `id-${i}-${status ?? 'none'}`, type: 'account_profile', title: url(i), site: `Site${i}`, url: url(i), confidence,
    ...(status ? { status } : {})
  })

  it('une relance contre-vérifiée rafraîchit verdict et confiance (dans les deux sens), l’id de la ligne est gardé', () => {
    const first = mergeResultList(null, base([item(1, 'unchecked'), item(2, 'confirmed', 80), item(3, 'doubtful', 10)]), 1)
    const ids = first.list.items.map((i) => i.id)
    const second = mergeResultList(first.list, base([item(1, 'confirmed', 80), item(2, 'doubtful', 10), item(3, 'confirmed', 80)]), 2)
    expect(second.changed).toBe(true)
    expect(second.updated).toBe(3)
    expect(second.list.items.map((i) => [i.id, i.status, i.confidence])).toEqual([
      [ids[0], 'confirmed', 80],
      [ids[1], 'doubtful', 10],
      [ids[2], 'confirmed', 80]
    ])
  })

  it('une relance SANS verdict (réglage désactivé, annulée, site injoignable) garde le verdict déjà établi', () => {
    const first = mergeResultList(null, base([item(1, 'confirmed', 80), item(2, 'doubtful', 10), item(3, 'unchecked')]), 1)
    for (const rerun of [
      [item(1, 'unchecked'), item(2, 'unchecked'), item(3, 'unchecked')],
      [item(1), item(2), item(3)]
    ]) {
      const second = mergeResultList(first.list, base(rerun), 2)
      expect(second.list.items.map((i) => [i.status, i.confidence])).toEqual([
        ['confirmed', 80],
        ['doubtful', 10],
        [rerun[2].status, 50]
      ])
    }
    // Identique en tout point : rien à écrire.
    const same = mergeResultList(first.list, base([item(1, 'unchecked'), item(2, 'unchecked'), item(3, 'unchecked')]), 2)
    expect(same.changed).toBe(false)
  })

  it('ancienne liste (sans verdict) relancée avec contre-vérification : les lignes reçoivent leur verdict', () => {
    const old = mergeResultList(null, base([item(1), item(2)]), 1)
    expect(old.list.items.every((i) => !('status' in i))).toBe(true)
    const next = mergeResultList(old.list, base([item(1, 'confirmed', 80), item(2, 'doubtful', 10)]), 2)
    expect(next.list.items.map((i) => i.status)).toEqual(['confirmed', 'doubtful'])
    expect(next.updated).toBe(2)
  })
})

describe('sortie d’une ligne sur le tableau', () => {
  function cardWith(items: ModuleResultItem[]): { card: BoardNodeData; s: BoardNodeData } {
    const s = seed()
    const list: ModuleResultList = {
      v: 1, slug: 'addon_sherlock', tool: 'Sherlock', seedId: s.id, type: 'account_profile', autoTitle: 'x',
      items, truncated: 0, dropped: 0, partial: false, updatedAt: 1
    }
    const card = makeEntityNode({ entityType: 'generic_other', x: 0, y: 0, title: 'x', fields: [] }, 'bob')
    card.results = list
    return { card, s }
  }

  it('la fiche sortie porte le verdict dans un champ « État » ; une ligne sans verdict n’en a pas', () => {
    const items: ModuleResultItem[] = [
      { id: 'a', type: 'account_profile', title: url(1), site: 'S1', url: url(1), confidence: 80, status: 'confirmed' },
      { id: 'b', type: 'account_profile', title: url(2), site: 'S2', url: url(2), confidence: 10, status: 'doubtful' },
      { id: 'c', type: 'account_profile', title: url(3), site: 'S3', url: url(3), confidence: 50 }
    ]
    const { card, s } = cardWith(items)
    const plan = promoteResultItems(card, ['a', 'b', 'c'], [s, card], [], 'bob')
    const node = (id: string): BoardNodeData => plan.nodes.find((n) => n.id === promotedNodeId(id))!
    expect(fieldOf(node('a'), 'État')).toBe('Confirmé')
    // L'utilisateur peut sortir lui-même une ligne douteuse : la fiche dit « À vérifier ».
    expect(fieldOf(node('b'), 'État')).toBe('À vérifier')
    expect(fieldOf(node('b'), 'Confiance')).toBeUndefined()
    expect(fieldOf(node('c'), 'État')).toBeUndefined()
  })
})

describe('messages', () => {
  const names = { addon_sherlock: 'Sherlock' }
  const withCheck = (state: string, confirmed = 0, doubtful = 0, unchecked = 0): LookupReport =>
    report([profile(1, 'unchecked')], { verification: { state, confirmed, doubtful, unchecked } as never })

  it('bilan chiffré quand la contre-vérification a tranché', () => {
    expect(describeOutcomes(withCheck('done', 12, 30, 5), names).notices).toEqual([
      'Sherlock : 12 confirmé(s), 30 douteux (gardés en liste, jamais créés en fiche), 5 non vérifié(s)'
    ])
  })

  it('interrompue, trop longue ou impossible : dit, avec « résultats livrés non vérifiés »', () => {
    expect(describeOutcomes(withCheck('cancelled', 0, 0, 9), names).notices).toEqual([
      'Sherlock : contre-vérification interrompue — résultats livrés non vérifiés'
    ])
    expect(describeOutcomes(withCheck('timeout', 0, 0, 9), names).notices[0]).toContain('trop longue')
    expect(describeOutcomes(withCheck('failed', 0, 0, 9), names).notices[0]).toContain('impossible')
    // Signal gratuit du premier passage malgré l'échec : les deux messages.
    expect(describeOutcomes(withCheck('failed', 0, 3, 6), names).notices).toHaveLength(2)
  })

  it('réglage désactivé sans rien de douteux, ou outil sans contre-vérification : aucun message', () => {
    expect(describeOutcomes(withCheck('off', 0, 0, 9), names).notices).toEqual([])
    expect(describeOutcomes(report([profile(1)]), names).notices).toEqual([])
  })

  it('libellés des trois langues', () => {
    const s = seed()
    const labels = (): Array<string | undefined> =>
      planModuleRun(s, report([profile(1, 'confirmed'), profile(2, 'unchecked')]), [s], 'bob').nodes.map(
        (n) => n.fields.at(-1)?.value
      )
    // v2.0 : « Confirmé » / « À vérifier » (non vérifié et douteux ont le même badge).
    expect(labels()).toEqual(['Confirmé', 'À vérifier'])
    setLocale('en')
    expect(labels()).toEqual(['Confirmed', 'To check'])
    setLocale('pl')
    expect(labels()).toEqual(['Potwierdzone', 'Do sprawdzenia'])
  })
})

describe('indicateur d’exécution : étape « vérification des résultats… »', () => {
  const sherlock = addonById('sherlock')!

  function makeHandle(boardId: string): BoardHandle {
    const doc = new Y.Doc()
    const localOrigin = { source: 'test' }
    const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], { trackedOrigins: new Set([localOrigin]), captureTimeout: 10_000 })
    return { doc, localOrigin, undo, boardId } as unknown as BoardHandle
  }

  function makeRun(seedId: string, extra: Partial<ModuleRunInternal> = {}): ModuleRunInternal {
    return {
      key: `k-${Math.random()}`,
      runId: 'r-1',
      seedId,
      target: 'alice',
      kind: 'username',
      slugs: [sherlock.slug],
      names: [sherlock.name],
      state: 'running',
      addon: sherlock.id,
      progress: null,
      cancelled: false,
      addonEntry: sherlock,
      fromFile: false,
      ...extra
    }
  }

  function setup(boardId: string): {
    handle: BoardHandle
    session: ReturnType<typeof moduleRunsInternals.getSession>
    published: ModuleRunEntry[][]
    cancels: string[]
    runRequests: unknown[]
    seedId: string
  } {
    const cancels: string[] = []
    const runRequests: unknown[] = []
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
      cosint: {
        modulesStatus: async () => null,
        modulesList: async () => [],
        modulesLookup: async () => ({ error: 'spawn-failed' }),
        onModuleEvent: () => () => undefined,
        modulesCancel: async (runId: string) => {
          cancels.push(runId)
          return true
        },
        addonsList: async () => [],
        addonsInstall: async () => ({ ok: false, error: 'failed' }),
        addonsCancelInstall: async () => false,
        addonsUninstall: async () => ({ ok: false, error: 'failed' }),
        addonsSetConsent: async () => ({ consent: false }),
        addonsRunImage: async () => ({ error: 'invalid-request' }),
        addonsRunFile: async () => ({ error: 'invalid-request' }),
        addonsRun: async (req: unknown) => {
          runRequests.push(req)
          return { runId: 'r-launch' }
        }
      }
    })
    const handle = makeHandle(boardId)
    const s = seed()
    createGraph(handle, [s], [])
    const published: ModuleRunEntry[][] = []
    const owner: ModuleRunsOwner = {
      options: { current: { handle, author: 'bob', canEdit: true, getNodes: () => [s], getEdges: () => [], onResults: () => {} } },
      setRuns: (runs) => published.push(runs)
    }
    const session = moduleRunsInternals.getSession(boardId)
    moduleRunsInternals.attach(session, owner)
    return { handle, session, published, cancels, runRequests, seedId: s.id }
  }

  const stage = (count: number): ModuleEvent => ({ runId: 'r-1', type: 'stage', stage: 'verify', count })
  const done = (findings: ModuleFinding[], state: string): ModuleEvent => ({
    runId: 'r-1',
    type: 'done',
    report: report(findings, { verification: { state, confirmed: 0, doubtful: 0, unchecked: findings.length } as never })
  })

  it('l’événement « stage » change le texte de la pastille sans terminer l’exécution', () => {
    vi.useFakeTimers()
    const { session, published } = setup('board-stage')
    const run = makeRun('seed')
    session.queue.push(run)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-1', type: 'progress', line: '[+] GitHub: https://github.com/alice' })
    expect(published.at(-1)?.[0].names).toEqual(['Sherlock — [+] GitHub: https://github.com/alice'])
    moduleRunsInternals.handleEvent(session, run, stage(47))
    expect(session.queue).toHaveLength(1)
    expect(published.at(-1)?.[0]).toMatchObject({
      state: 'running',
      stage: 'verify',
      verifyCount: 47,
      names: ['Sherlock — vérification des résultats… (47 site(s))']
    })
    // Une ligne de progression tardive ne remplace pas l'étape.
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-1', type: 'progress', line: 'bruit' })
    expect(published.at(-1)?.[0].names).toEqual(['Sherlock — vérification des résultats… (47 site(s))'])
    moduleRunsInternals.cancelAllRuns(session)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-1', type: 'error', code: 'cancelled' })
  })

  it('annuler PENDANT la contre-vérification : seule l’étape est interrompue, les résultats sont écrits « non vérifiés »', () => {
    vi.useFakeTimers()
    const { handle, session, cancels, seedId } = setup('board-cancel-verify')
    const run = makeRun(seedId)
    session.queue.push(run)
    moduleRunsInternals.handleEvent(session, run, stage(3))
    moduleRunsInternals.cancelQueuedOrRunning(session, run)
    expect(cancels).toEqual(['r-1'])
    expect(run.cancelled).toBe(false)
    // Le main livre alors le rapport du premier passage.
    moduleRunsInternals.handleEvent(session, run, done([profile(1, 'unchecked'), profile(2, 'unchecked')], 'cancelled'))
    expect(session.queue).toEqual([])
    const created = readAllNodes(handle.doc).filter((n) => n.entityType === 'account_profile')
    expect(created.map((n) => fieldOf(n, 'État'))).toEqual(['À vérifier', 'À vérifier'])
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      'Sherlock : contre-vérification interrompue — résultats livrés non vérifiés'
    )
  })

  it('relance contre-vérifiée : les fiches déjà sur le tableau reçoivent le verdict, dans la même annulation', () => {
    vi.useFakeTimers()
    const { handle, session, seedId } = setup('board-refresh-cards')
    const cards = (): BoardNodeData[] =>
      readAllNodes(handle.doc).filter((n) => n.entityType === 'account_profile' && !n.results)
    // Première recherche, contre-vérification annulée : deux fiches « À vérifier » (aucun pourcentage).
    const first = makeRun(seedId)
    session.queue.push(first)
    moduleRunsInternals.handleEvent(session, first, done([profile(1, 'unchecked'), profile(2, 'unchecked')], 'cancelled'))
    expect(cards().map((n) => [fieldOf(n, 'État'), fieldOf(n, 'Confiance')])).toEqual([
      ['À vérifier', undefined],
      ['À vérifier', undefined]
    ])
    useToasts.setState({ toasts: [] })
    // Relance : la contre-vérification aboutit.
    const second = makeRun(seedId)
    session.queue.push(second)
    moduleRunsInternals.handleEvent(session, second, done([profile(1, 'confirmed', 0.8), profile(2, 'doubtful', 0.1)], 'done'))
    const after = cards()
    expect(after).toHaveLength(2)
    // Le site 1 est confirmé (badge changé → réécrit) ; le site 2, douteux, dit déjà « À vérifier ».
    expect(after.map((n) => [fieldOf(n, 'Lien'), fieldOf(n, 'État')])).toEqual([
      [url(1), 'Confirmé'],
      [url(2), 'À vérifier']
    ])
    // Champ réécrit, jamais doublé ; jamais de « Confiance ».
    for (const node of after) {
      expect(node.fields.filter((f) => f.label === 'État')).toHaveLength(1)
      expect(node.fields.filter((f) => f.label === 'Confiance')).toHaveLength(0)
    }
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      '1 fiche(s) déjà sur le tableau : vérification mise à jour.'
    )
    // Un seul Ctrl+Z défait toute la relance.
    handle.undo.undo()
    expect(cards().map((n) => fieldOf(n, 'État'))).toEqual(['À vérifier', 'À vérifier'])
  })

  it('annuler AVANT la contre-vérification : comme avant, rien n’est écrit', () => {
    vi.useFakeTimers()
    const { handle, session, cancels, seedId } = setup('board-cancel-first')
    const run = makeRun(seedId)
    session.queue.push(run)
    moduleRunsInternals.cancelQueuedOrRunning(session, run)
    expect(cancels).toEqual(['r-1'])
    expect(run.cancelled).toBe(true)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-1', type: 'error', code: 'cancelled' })
    expect(readAllNodes(handle.doc)).toHaveLength(1)
    expect(useToasts.getState().toasts).toEqual([])
  })

  it('réglage : transmis au main au lancement (actif par défaut, désactivable)', async () => {
    vi.useFakeTimers()
    const { session, runRequests, seedId } = setup('board-setting')
    expect(useSettings.getState().addonCounterCheck).toBe(true)
    await moduleRunsInternals.launch(session, makeRun(seedId, { runId: null, state: 'starting' }))
    useSettings.getState().setAddonCounterCheck(false)
    await moduleRunsInternals.launch(session, makeRun(seedId, { runId: null, state: 'starting' }))
    useSettings.getState().setAddonCounterCheck(true)
    expect(runRequests).toEqual([
      { id: 'sherlock', target: 'alice', kind: 'username', lang: 'fr', verify: true },
      { id: 'sherlock', target: 'alice', kind: 'username', lang: 'fr', verify: false }
    ])
    moduleRunsInternals.cancelAllRuns(session)
  })
})
