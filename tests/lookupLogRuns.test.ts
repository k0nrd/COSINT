/**
 * v2.0 (T-0018, L10, lot B) — journal des recherches côté exécutions (flow/useModuleRuns) :
 * une entrée par recherche terminée, écrite dans `handleEvent` après les résultats, et le
 * bilan de notification envoyé au main quand la file de la session se vide.
 *
 * Banc repris de tests/modulesUi.test.ts (makeHandle, makeRun, makeOwner, stubWindow) et de
 * tests/resultListsStatus.test.ts (appels directs de `handleEvent`). Sans React ni preload :
 * `notifyLookupDone` est simulé sur `window.cosint` (accès facultatif du renderer).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type {
  LookupReport,
  ModuleEvent,
  ModuleFinding,
  ModuleInfo,
  ModuleOutcome
} from '@shared/cosintModules'
import { LOOKUP_NOTICE_KEYS, sanitizeLookupNotice, type LookupDoneNotice } from '@shared/lookupNotice'
import type { BoardHandle } from '@/sync/BoardDoc'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import { getEdgesMap, getLookupLog, getNodesMap, readAllNodes } from '@/sync/model'
import { LOOKUP_LOG_MAX_ENTRIES, readLookupLog } from '@/lib/lookupLog'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { setLocale, t } from '@/i18n'

setLocale('fr')

const T0 = Date.UTC(2026, 11, 10, 10, 0, 0)
const PROFILE = 'https://mastodon.social/@alice'
let boardSeq = 0

function finding(field: string, value: string, url = PROFILE): ModuleFinding {
  return { site: 's', url, field, value, confidence: 0.9, source: 'x@1.0.0', fetchedAt: '2026-12-10T10:00:00Z' }
}

function outcome(slug: string, extra: Partial<ModuleOutcome> = {}): ModuleOutcome {
  return {
    slug,
    version: '1.0.0',
    status: 'ok',
    durationS: 1,
    error: null,
    blockedReason: null,
    findings: [],
    ...extra
  }
}

function reportOf(outcomes: ModuleOutcome[], runId = 'r-1'): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId,
    durationS: 2,
    totalFindings: outcomes.reduce((sum, item) => sum + item.findings.length, 0),
    outcomes
  }
}

const done = (runId: string, outcomes: ModuleOutcome[]): ModuleEvent => ({ runId, type: 'done', report: reportOf(outcomes, runId) })

function makeHandle(boardId: string): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 10_000
  })
  return { doc, localOrigin, undo, boardId } as unknown as BoardHandle
}

function makeRun(seedId: string, extra: Partial<ModuleRunInternal> = {}): ModuleRunInternal {
  return {
    key: `k-${Math.random()}`,
    runId: 'r-1',
    seedId,
    target: 'alice',
    kind: 'username',
    slugs: ['mastodon'],
    names: ['mastodon'],
    state: 'running',
    addon: null,
    progress: null,
    cancelled: false,
    addonEntry: null,
    fromFile: false,
    ...extra
  }
}

function makeOwner(handle: BoardHandle, access: { canEdit: boolean } = { canEdit: true }): ModuleRunsOwner {
  return {
    options: {
      current: {
        handle,
        author: 'bob',
        get canEdit() {
          return access.canEdit
        },
        getNodes: () => readAllNodes(handle.doc),
        getEdges: () => [],
        onResults: () => {}
      }
    },
    setRuns: () => {}
  }
}

/**
 * Fenêtre minimale : `setTimeout` (store/toasts) et un pont `cosint` qui ne porte que ce
 * qu'on lui donne (sans modulesStatus & co, `modulesApi()` est null : pas d'abonnement).
 */
function stubWindow(cosint: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', {
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    cosint
  })
}

/** `notifyLookupDone` simulé : garde chaque bilan reçu. */
function notifier() {
  return vi.fn((notice: LookupDoneNotice) => Promise.resolve(notice.runs > 0))
}

/** Session neuve, propriétaire monté. */
function openBoard(access: { canEdit: boolean } = { canEdit: true }): {
  handle: BoardHandle
  owner: ModuleRunsOwner
  session: ReturnType<typeof moduleRunsInternals.getSession>
} {
  const boardId = `board-log-${++boardSeq}`
  const handle = makeHandle(boardId)
  const owner = makeOwner(handle, access)
  const session = moduleRunsInternals.getSession(boardId)
  moduleRunsInternals.attach(session, owner)
  return { handle, owner, session }
}

/** Fait passer une recherche par sa fin, comme l'abonnement de la session. */
function finish(session: ReturnType<typeof moduleRunsInternals.getSession>, run: ModuleRunInternal, event: ModuleEvent): void {
  if (!session.queue.includes(run)) session.queue.push(run)
  moduleRunsInternals.handleEvent(session, run, event)
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

function messages(): string[] {
  return useToasts.getState().toasts.map((toast) => toast.message)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  // Phrase d'information déjà lue : le toast du journal ne se mêle pas aux autres tests
  // (il a son propre test, sur une instance neuve du module).
  useSettings.setState({ lookupLogNoticeSeen: 1 })
})

afterEach(() => {
  useToasts.setState({ toasts: [] })
  useModules.setState({ modules: [] })
  useSettings.setState({ lookupLogNoticeSeen: 0, opsecNoticeAckAt: 0 })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('T-0018 — une entrée par recherche terminée', () => {
  it('rapport vide et rapport bloqué : une entrée chacun, état et raison en CODES, jamais le texte de l’erreur', () => {
    stubWindow()
    const { handle, session } = openBoard()
    finish(session, makeRun('gone', { runId: 'r-empty', startedAt: T0 - 1500 }), done('r-empty', [outcome('mastodon', { status: 'empty' })]))
    finish(
      session,
      makeRun('gone', { runId: 'r-blocked', slugs: ['mastodon', 'github_profile'] }),
      done('r-blocked', [
        outcome('mastodon', { status: 'blocked', blockedReason: 'captcha', error: 'bloqué sur https://x.example/alice-secret-detail' }),
        outcome('github_profile', { status: 'degraded', error: 'rate_limit', findings: [finding('profile_url', PROFILE)] })
      ])
    )
    const entries = readLookupLog(handle.doc)
    expect(entries.map((entry) => entry.id)).toEqual(['r-empty', 'r-blocked'])
    const [empty, blocked] = entries
    expect(empty).toMatchObject({
      v: 1,
      by: 'bob',
      kind: 'username',
      target: 'alice',
      seedId: 'gone',
      at: T0,
      durationMs: 1500,
      found: 0,
      added: 0,
      tools: [{ type: 'module', slug: 'mastodon', version: '1.0.0', outcome: 'empty', found: 0 }]
    })
    expect(empty.runError).toBeUndefined()
    expect(blocked.tools).toEqual([
      { type: 'module', slug: 'mastodon', version: '1.0.0', outcome: 'blocked', reason: 'captcha', found: 0 },
      { type: 'module', slug: 'github_profile', version: '1.0.0', outcome: 'degraded', found: 1 }
    ])
    expect(blocked.found).toBe(1)
    // Sans `startedAt` : repli sur la durée du rapport (2 s).
    expect(blocked.durationMs).toBe(2000)
    expect(JSON.stringify(getLookupLog(handle.doc).toJSON())).not.toContain('secret-detail')
  })

  it('« ok » avec la seule synthèse lookup_summary : outil « empty », 0 ; un profil username_sites (profile_url + site_category) : 1', () => {
    stubWindow()
    const { handle, session } = openBoard()
    finish(
      session,
      makeRun('gone', { runId: 'r-sum' }),
      done('r-sum', [outcome('mastodon', { findings: [finding('lookup_summary', '0 profil sur 3 sites')] })])
    )
    finish(
      session,
      makeRun('gone', { runId: 'r-sites', slugs: ['username_sites'] }),
      done('r-sites', [
        outcome('username_sites', {
          findings: [
            finding('lookup_summary', '1 profil sur 300 sites'),
            finding('profile_url', PROFILE),
            finding('site_category', 'social'),
            finding('profile_display_name', 'Alice')
          ]
        })
      ])
    )
    const [summary, sites] = readLookupLog(handle.doc)
    expect(summary.tools).toEqual([{ type: 'module', slug: 'mastodon', version: '1.0.0', outcome: 'empty', found: 0 }])
    expect(summary.found).toBe(0)
    expect(sites.tools).toEqual([{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 1 }])
    expect(sites.found).toBe(1)
  })

  it('erreur : `runError` = le code, chaque outil en erreur ; jamais le `detail` de l’outil', () => {
    stubWindow()
    const { handle, session } = openBoard()
    finish(
      session,
      makeRun('gone', { runId: 'r-err', slugs: ['mastodon', 'github_profile'], startedAt: T0 - 30_000 }),
      { runId: 'r-err', type: 'error', code: 'timeout', detail: 'Traceback… alice-stderr-detail' }
    )
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-err', runError: 'timeout', found: 0, added: 0, durationMs: 30_000 })
    expect(entry.tools.map((tool) => [tool.slug, tool.outcome, tool.reason])).toEqual([
      ['mastodon', 'error', 'timeout'],
      ['github_profile', 'error', 'timeout']
    ])
    expect(JSON.stringify(getLookupLog(handle.doc).toJSON())).not.toContain('stderr-detail')
  })

  it('annulée : en cours (erreur « cancelled ») ou rapport reçu après l’annulation : outils « cancelled », rien d’ajouté', () => {
    stubWindow()
    const { handle, session } = openBoard()
    finish(session, makeRun('gone', { runId: 'r-c1', cancelled: true }), { runId: 'r-c1', type: 'error', code: 'cancelled' })
    // Rapport livré alors que l'utilisateur avait annulé : rien n'est écrit sur le tableau.
    const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'alice' }, 'bob')
    createGraph(handle, [seed], [])
    finish(
      session,
      makeRun(seed.id, { runId: 'r-c2', cancelled: true }),
      done('r-c2', [outcome('mastodon', { findings: [finding('profile_url', PROFILE)] })])
    )
    expect(readAllNodes(handle.doc)).toHaveLength(1)
    const [first, second] = readLookupLog(handle.doc)
    expect(first).toMatchObject({ id: 'r-c1', runError: 'cancelled', added: 0 })
    expect(first.tools).toEqual([{ type: 'module', slug: 'mastodon', version: '', outcome: 'cancelled', found: 0 }])
    expect(second).toMatchObject({ id: 'r-c2', runError: 'cancelled', added: 0, found: 0 })
    expect(second.tools.map((tool) => tool.outcome)).toEqual(['cancelled'])
  })

  it('fiches créées : `added` = ce que la recherche a ajouté au tableau (applyReport le rend)', () => {
    stubWindow()
    const { handle, owner, session } = openBoard()
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'bob')
    createGraph(handle, [seed], [])
    const report = [outcome('mastodon', { findings: [finding('profile_url', PROFILE), finding('display_name', 'Alice Martin')] })]
    // applyReport seul rend le nombre de fiches créées…
    expect(moduleRunsInternals.applyReport(owner, makeRun(seed.id, { runId: 'r-direct' }), reportOf(report))).toBe(2)
    // … et handleEvent l'inscrit au journal.
    const before = readAllNodes(handle.doc).length
    finish(session, makeRun(seed.id, { runId: 'r-added', slugs: ['github_profile'] }), done('r-added', [
      outcome('github_profile', {
        findings: [finding('profile_url', 'https://github.com/alice', 'https://github.com/alice'), finding('display_name', 'Alice G', 'https://github.com/alice')]
      })
    ]))
    const created = readAllNodes(handle.doc).length - before
    expect(created).toBeGreaterThan(0)
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-added', added: created, found: 2, seedId: seed.id })
    // L'entrée n'est pas dans le pas d'annulation des résultats : Ctrl+Z la laisse.
    handle.undo.undo()
    expect(readLookupLog(handle.doc).map((item) => item.id)).toEqual(['r-added'])
  })

  it('graine supprimée pendant la recherche : l’entrée est écrite quand même, rien d’ajouté', () => {
    stubWindow()
    const { handle, session } = openBoard()
    finish(
      session,
      makeRun('deleted-seed', { runId: 'r-gone' }),
      done('r-gone', [outcome('mastodon', { findings: [finding('profile_url', PROFILE)] })])
    )
    expect(messages().some((message) => message.includes('supprimée'))).toBe(true)
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-gone', seedId: 'deleted-seed', added: 0, found: 1 })
  })

  it('droit d’écrire perdu au moment d’écrire (visiteur) : aucune entrée', () => {
    stubWindow()
    const access = { canEdit: true }
    const { handle, session } = openBoard(access)
    const run = makeRun('gone', { runId: 'r-visitor' })
    session.queue.push(run)
    access.canEdit = false
    moduleRunsInternals.handleEvent(session, run, done('r-visitor', [outcome('mastodon', { status: 'empty' })]))
    moduleRunsInternals.handleEvent(session, makeRun('gone', { runId: 'r-visitor-2' }), {
      runId: 'r-visitor-2',
      type: 'error',
      code: 'timeout'
    })
    expect(getLookupLog(handle.doc).length).toBe(0)
    expect(readLookupLog(handle.doc)).toEqual([])
  })

  it('fin différée pendant un remontage, rejouée par attach : UNE seule entrée, UN seul bilan', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { handle, owner, session } = openBoard()
    const run = makeRun('gone', { runId: 'r-late' })
    session.queue.push(run)
    moduleRunsInternals.detach(session, owner)
    moduleRunsInternals.handleEvent(session, run, done('r-late', [outcome('mastodon', { status: 'empty' })]))
    expect(session.pending).toHaveLength(1)
    expect(getLookupLog(handle.doc).length).toBe(0)
    expect(notify).not.toHaveBeenCalled()
    const second = makeOwner(handle)
    moduleRunsInternals.attach(session, second)
    expect(getLookupLog(handle.doc).length).toBe(1)
    expect(notify).toHaveBeenCalledTimes(1)
    // Rejouer encore (autre remontage, même recherche) : rien de plus.
    moduleRunsInternals.handleEvent(session, run, done('r-late', [outcome('mastodon', { status: 'empty' })]))
    moduleRunsInternals.detach(session, second)
    moduleRunsInternals.attach(session, makeOwner(handle))
    expect(getLookupLog(handle.doc).length).toBe(1)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('plusieurs fins différées rejouées : un seul bilan, qui les compte toutes', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { handle, owner, session } = openBoard()
    const first = makeRun('gone', { runId: 'r-p1' })
    const second = makeRun('gone', { runId: 'r-p2' })
    session.queue.push(first, second)
    moduleRunsInternals.detach(session, owner)
    moduleRunsInternals.handleEvent(session, first, done('r-p1', [outcome('mastodon', { status: 'empty' })]))
    moduleRunsInternals.handleEvent(session, second, { runId: 'r-p2', type: 'error', code: 'timeout' })
    moduleRunsInternals.attach(session, makeOwner(handle))
    expect(session.pending).toEqual([])
    expect(readLookupLog(handle.doc).map((entry) => entry.id)).toEqual(['r-p1', 'r-p2'])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 2, empty: 1, failedRuns: 1 })
  })

  it('version capturée à la mise en file : gardée par une recherche qui finit en erreur (sans rapport)', async () => {
    const lookup = vi.fn(() => Promise.resolve({ runId: 'r-version' }))
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {}
    })
    const module: ModuleInfo = {
      slug: 'mastodon_profile',
      name: 'Mastodon',
      version: '2.3.4',
      kind: 'username',
      targets: ['username'],
      tier: 'local',
      state: 'declared',
      origin: 'bundled',
      description: '',
      author: '',
      domains: [],
      issues: []
    }
    useModules.setState({ modules: [module] })
    useSettings.getState().acknowledgeOpsecNotice(T0, false)
    const { handle, session } = openBoard()
    moduleRunsInternals.requestRunOnSeeds(
      session,
      () => true,
      [{ id: 'gone', entityType: 'username', target: 'alice' }],
      ['mastodon_profile'],
      T0 + 1000
    )
    await flush()
    expect(lookup).toHaveBeenCalledTimes(1)
    const run = session.queue[0]
    expect(run.runId).toBe('r-version')
    expect({ ...run.versions }).toEqual({ mastodon_profile: '2.3.4' })
    expect(run.startedAt).toBe(T0)
    vi.setSystemTime(T0 + 4000)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-version', type: 'error', code: 'bad-output' })
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-version', runError: 'bad-output', durationMs: 4000 })
    expect(entry.tools).toEqual([
      { type: 'module', slug: 'mastodon_profile', version: '2.3.4', outcome: 'error', reason: 'bad-output', found: 0 }
    ])
  })

  it('add-on intrusif : confirmation de 90 s, fin 5 s plus tard : durationMs = 5000 (la durée part du runId reçu)', async () => {
    let start: (value: unknown) => void = () => {}
    const addonRun = vi.fn(
      () =>
        new Promise((resolve) => {
          start = resolve
        })
    )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: vi.fn(),
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {},
      addonsRun: addonRun,
      addonsList: vi.fn(),
      addonsInstall: vi.fn()
    })
    const { handle, session } = openBoard()
    const run = makeRun('gone', {
      runId: null,
      state: 'queued',
      kind: 'email',
      target: 'alice@example.org',
      slugs: ['addon_x'],
      addonEntry: { id: 'x', slug: 'addon_x', name: 'X', version: '1.0.0' } as never
    })
    session.queue.push(run)
    moduleRunsInternals.pump(session)
    await flush()
    expect(addonRun).toHaveBeenCalledTimes(1)
    expect(run.state).toBe('starting')
    // Le main attend la confirmation native (90 s) avant de créer le runId.
    vi.setSystemTime(T0 + 90_000)
    start({ runId: 'r-intrusive' })
    await flush()
    expect(run.state).toBe('running')
    vi.setSystemTime(T0 + 95_000)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-intrusive', type: 'error', code: 'timeout' })
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-intrusive', runError: 'timeout', durationMs: 5000 })
  })

  it('fin reçue en orphelin avant le runId : la durée part du passage en « starting », jamais nulle', async () => {
    let start: (value: unknown) => void = () => {}
    let emit: (event: ModuleEvent) => void = () => {}
    const lookup = vi.fn(
      () =>
        new Promise((resolve) => {
          start = resolve
        })
    )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: (listener: (event: ModuleEvent) => void) => {
        emit = listener
        return () => {}
      }
    })
    const { handle, session } = openBoard()
    const run = makeRun('gone', { runId: null, state: 'queued' })
    session.queue.push(run)
    moduleRunsInternals.pump(session)
    await flush()
    expect(lookup).toHaveBeenCalledTimes(1)
    // La fin arrive (abonnement de la session) avant la réponse qui porte le runId.
    vi.setSystemTime(T0 + 3000)
    emit(done('r-early', [outcome('mastodon', { status: 'empty' })]))
    expect(session.orphans.has('r-early')).toBe(true)
    start({ runId: 'r-early' })
    await flush()
    expect(session.orphans.size).toBe(0)
    const [entry] = readLookupLog(handle.doc)
    expect(entry).toMatchObject({ id: 'r-early', durationMs: 3000 })
  })

  it('journal plein : rien n’est écrit, « journal plein » dit une seule fois pour le tableau', () => {
    stubWindow()
    const { handle, session } = openBoard()
    const filler = Array.from({ length: LOOKUP_LOG_MAX_ENTRIES }, (_, i) => ({
      v: 1,
      id: `e${i}`,
      epoch: 0,
      at: i,
      by: 'x',
      kind: 'username',
      target: 't',
      durationMs: 0,
      found: 0,
      added: 0,
      tools: [{ type: 'module', slug: 'mastodon', version: '', outcome: 'empty', found: 0 }]
    }))
    handle.doc.transact(() => getLookupLog(handle.doc).push(filler))
    finish(session, makeRun('gone', { runId: 'r-full-1' }), done('r-full-1', [outcome('mastodon', { status: 'empty' })]))
    finish(session, makeRun('gone', { runId: 'r-full-2' }), done('r-full-2', [outcome('mastodon', { status: 'empty' })]))
    expect(getLookupLog(handle.doc).length).toBe(LOOKUP_LOG_MAX_ENTRIES)
    expect(messages().filter((message) => message === t('journal.full'))).toHaveLength(1)
  })
})

describe('T-0018 — bilan de fin de lot (notification du main)', () => {
  it('envoyé UNE fois quand la file se vide, avec exactement les clés entières, sans la cible', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { session } = openBoard()
    const first = makeRun('gone', { runId: 'r-a', target: 'alice.target@example.org' })
    const second = makeRun('gone', { runId: 'r-b', target: 'alice.target@example.org', slugs: ['mastodon', 'github_profile'] })
    session.queue.push(first, second)
    moduleRunsInternals.handleEvent(
      session,
      first,
      done('r-a', [
        outcome('mastodon', { findings: [finding('profile_url', PROFILE), finding('lookup_summary', 'synthèse')] }),
        outcome('github_profile', { status: 'blocked', blockedReason: 'captcha' })
      ])
    )
    // La seconde est encore en cours : rien n'est envoyé.
    expect(notify).not.toHaveBeenCalled()
    moduleRunsInternals.handleEvent(session, second, { runId: 'r-b', type: 'error', code: 'timeout', detail: 'alice.target' })
    expect(notify).toHaveBeenCalledTimes(1)
    const payload = notify.mock.calls[0][0] as LookupDoneNotice
    expect(Object.keys(payload).sort()).toEqual([...LOOKUP_NOTICE_KEYS].sort())
    for (const key of LOOKUP_NOTICE_KEYS) expect(Number.isInteger(payload[key])).toBe(true)
    expect(payload).toEqual({ runs: 2, findings: 1, ok: 1, empty: 0, degraded: 0, blocked: 1, error: 0, cancelled: 0, failedRuns: 1 })
    expect(sanitizeLookupNotice(payload)).toEqual(payload)
    const json = JSON.stringify(notify.mock.calls)
    expect(json).not.toContain('alice')
    expect(json).not.toContain('r-a')
    expect(json).not.toContain('mastodon')
    // Plus rien en file : un nouvel appel ne renvoie rien.
    moduleRunsInternals.cancelAllRuns(session)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('la dernière recherche du lot est refusée au lancement : le bilan des précédentes part quand même, et pas avec le lot suivant', async () => {
    const notify = notifier()
    let refuse: (value: unknown) => void = () => {}
    const lookup = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve({ runId: 'r-a' }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            refuse = resolve
          })
      )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {},
      notifyLookupDone: notify
    })
    const { handle, session } = openBoard()
    const first = makeRun('gone', { runId: null, state: 'queued' })
    const last = makeRun('gone', { runId: null, state: 'queued' })
    session.queue.push(first, last)
    moduleRunsInternals.pump(session)
    await flush()
    expect(first.runId).toBe('r-a')
    expect(last.state).toBe('starting')
    moduleRunsInternals.handleEvent(session, first, done('r-a', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).not.toHaveBeenCalled()
    refuse({ error: 'invalid-request' })
    await flush()
    expect(session.queue).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1, empty: 1, failedRuns: 0 })
    // La recherche refusée n'a jamais quitté le poste : pas d'entrée.
    expect(readLookupLog(handle.doc).map((entry) => entry.id)).toEqual(['r-a'])
    // Lot suivant : son bilan ne reprend pas le précédent.
    finish(session, makeRun('gone', { runId: 'r-next' }), done('r-next', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0]).toMatchObject({ runs: 1 })
  })

  it('la dernière est un add-on refusé au lancement (confirmation déclinée) : un bilan, pas repris au lot suivant', async () => {
    const notify = notifier()
    let refuse: (value: unknown) => void = () => {}
    const lookup = vi.fn(() => Promise.resolve({ runId: 'r-a' }))
    const addonRun = vi.fn(
      () =>
        new Promise((resolve) => {
          refuse = resolve
        })
    )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {},
      addonsRun: addonRun,
      addonsList: vi.fn(),
      addonsInstall: vi.fn(),
      notifyLookupDone: notify
    })
    const { session } = openBoard()
    const first = makeRun('gone', { runId: null, state: 'queued' })
    const last = makeRun('gone', {
      runId: null,
      state: 'queued',
      slugs: ['addon_x'],
      addonEntry: { id: 'x', slug: 'addon_x', name: 'X', version: '1.0.0' } as never
    })
    session.queue.push(first, last)
    moduleRunsInternals.pump(session)
    await flush()
    expect(addonRun).toHaveBeenCalledTimes(1)
    moduleRunsInternals.handleEvent(session, first, done('r-a', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).not.toHaveBeenCalled()
    refuse({ error: 'declined' })
    await flush()
    expect(session.queue).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1 })
    finish(session, makeRun('gone', { runId: 'r-next' }), done('r-next', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0]).toMatchObject({ runs: 1 })
  })

  it('la dernière recherche est annulée pendant le démarrage puis refusée au lancement (add-on) : le bilan des précédentes part', async () => {
    const notify = notifier()
    let refuse: (value: unknown) => void = () => {}
    const lookup = vi.fn(() => Promise.resolve({ runId: 'r-a' }))
    const addonRun = vi.fn(
      () =>
        new Promise((resolve) => {
          refuse = resolve
        })
    )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {},
      addonsRun: addonRun,
      addonsList: vi.fn(),
      addonsInstall: vi.fn(),
      notifyLookupDone: notify
    })
    const { session } = openBoard()
    const first = makeRun('gone', { runId: null, state: 'queued' })
    const last = makeRun('gone', {
      runId: null,
      state: 'queued',
      slugs: ['addon_x'],
      addonEntry: { id: 'x', slug: 'addon_x', name: 'X', version: '1.0.0' } as never
    })
    session.queue.push(first, last)
    moduleRunsInternals.pump(session)
    await flush()
    expect(addonRun).toHaveBeenCalledTimes(1)
    moduleRunsInternals.handleEvent(session, first, done('r-a', [outcome('mastodon', { status: 'empty' })]))
    // Annulée en « starting » : elle reste en file jusqu'à la réponse du lancement.
    moduleRunsInternals.cancelQueuedOrRunning(session, last)
    expect(last.cancelled).toBe(true)
    expect(session.queue).toEqual([last])
    expect(notify).not.toHaveBeenCalled()
    refuse({ error: 'declined' })
    await flush()
    expect(session.queue).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1, empty: 1 })
    finish(session, makeRun('gone', { runId: 'r-next' }), done('r-next', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0]).toMatchObject({ runs: 1 })
  })

  it('la dernière échoue au lancement (promesse rejetée) : un bilan, pas repris au lot suivant', async () => {
    const notify = notifier()
    let fail: (reason: unknown) => void = () => {}
    const lookup = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve({ runId: 'r-a' }))
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject
          })
      )
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: lookup,
      modulesCancel: vi.fn(() => Promise.resolve(true)),
      onModuleEvent: () => () => {},
      notifyLookupDone: notify
    })
    const { session } = openBoard()
    const first = makeRun('gone', { runId: null, state: 'queued' })
    const last = makeRun('gone', { runId: null, state: 'queued' })
    session.queue.push(first, last)
    moduleRunsInternals.pump(session)
    await flush()
    moduleRunsInternals.handleEvent(session, first, done('r-a', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).not.toHaveBeenCalled()
    fail(new Error('ipc'))
    await flush()
    expect(session.queue).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1 })
    finish(session, makeRun('gone', { runId: 'r-next' }), done('r-next', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0]).toMatchObject({ runs: 1 })
  })

  it('la dernière est annulée en file : le bilan des précédentes part', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { handle, session } = openBoard()
    const running = makeRun('gone', { runId: 'r-run' })
    const queued = makeRun('gone', { runId: null, state: 'queued' })
    session.queue.push(running, queued)
    moduleRunsInternals.handleEvent(session, running, done('r-run', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).not.toHaveBeenCalled()
    moduleRunsInternals.cancelQueuedOrRunning(session, queued)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1 })
    expect(readLookupLog(handle.doc)).toHaveLength(1)
  })

  it('tout annulé par l’utilisateur : rien n’est envoyé, et rien ne s’ajoute au lot suivant', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { handle, session } = openBoard()
    const run = makeRun('gone', { runId: 'r-cancel' })
    session.queue.push(run)
    moduleRunsInternals.cancelQueuedOrRunning(session, run)
    expect(run.cancelled).toBe(true)
    moduleRunsInternals.handleEvent(session, run, { runId: 'r-cancel', type: 'error', code: 'cancelled' })
    expect(notify).not.toHaveBeenCalled()
    // La recherche a quitté le poste : elle est inscrite au journal.
    expect(readLookupLog(handle.doc).map((entry) => entry.runError)).toEqual(['cancelled'])
    finish(session, makeRun('gone', { runId: 'r-after' }), done('r-after', [outcome('mastodon', { status: 'empty' })]))
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatchObject({ runs: 1, cancelled: 0, empty: 1 })
  })

  it('tableau fermé : bilan oublié sans envoi ; pont sans `notifyLookupDone` : rien ne casse', () => {
    const notify = notifier()
    stubWindow({ notifyLookupDone: notify })
    const { handle, owner, session } = openBoard()
    const done1 = makeRun('gone', { runId: 'r-d1' })
    const left = makeRun('gone', { runId: 'r-d2' })
    session.queue.push(done1, left)
    moduleRunsInternals.handleEvent(session, done1, done('r-d1', [outcome('mastodon', { status: 'empty' })]))
    moduleRunsInternals.detach(session, owner)
    vi.advanceTimersByTime(5000)
    expect(session.disposed).toBe(true)
    expect(notify).not.toHaveBeenCalled()

    // Preload sans le canal (version d'avant, ou tests) : l'entrée est écrite, aucune erreur.
    stubWindow({})
    const other = openBoard()
    expect(() =>
      finish(other.session, makeRun('gone', { runId: 'r-nobridge' }), done('r-nobridge', [outcome('mastodon', { status: 'empty' })]))
    ).not.toThrow()
    expect(readLookupLog(other.handle.doc)).toHaveLength(1)
    expect(readLookupLog(handle.doc)).toHaveLength(1)
  })
})

describe('T-0018 — toast de la phrase d’information (instance neuve du module)', () => {
  it('à la première entrée écrite du lancement, une seule fois, et seulement si le bandeau n’a pas été validé', async () => {
    vi.resetModules()
    const runs = await import('@/flow/useModuleRuns')
    const toasts = await import('@/store/toasts')
    const settings = await import('@/store/settings')
    const i18n = await import('@/i18n')
    const lookupLog = await import('@/lib/lookupLog')
    i18n.setLocale('fr')
    stubWindow()
    const text = i18n.t('journal.notice.toast')
    const shown = (): number => toasts.useToasts.getState().toasts.filter((toast) => toast.message === text).length
    // La phrase ne cite jamais une cible : elle nomme le bouton du journal.
    expect(text).toContain('Journal')

    const boardId = `board-log-${++boardSeq}`
    const handle = makeHandle(boardId)
    const access = { canEdit: true }
    const session = runs.moduleRunsInternals.getSession(boardId)
    runs.moduleRunsInternals.attach(session, makeOwner(handle, access))
    const end = (runId: string): void => {
      const run = makeRun('gone', { runId })
      session.queue.push(run)
      runs.moduleRunsInternals.handleEvent(session, run, done(runId, [outcome('mastodon', { status: 'empty' })]))
    }

    // Bandeau déjà validé sur ce poste : pas de toast.
    settings.useSettings.setState({ lookupLogNoticeSeen: lookupLog.LOOKUP_LOG_NOTICE_VERSION })
    end('r-t1')
    expect(shown()).toBe(0)
    // Pas encore lu ; mais visiteur : rien d'écrit, donc rien à dire.
    settings.useSettings.setState({ lookupLogNoticeSeen: 0 })
    access.canEdit = false
    end('r-t2')
    expect(shown()).toBe(0)
    // Première entrée écrite : le toast, une fois.
    access.canEdit = true
    end('r-t3')
    expect(shown()).toBe(1)
    end('r-t4')
    end('r-t5')
    expect(shown()).toBe(1)
    expect(lookupLog.readLookupLog(handle.doc).map((entry) => entry.id)).toEqual(['r-t1', 'r-t3', 'r-t4', 'r-t5'])
    settings.useSettings.setState({ lookupLogNoticeSeen: 0 })
    toasts.useToasts.setState({ toasts: [] })
  })
})
