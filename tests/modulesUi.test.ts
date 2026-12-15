/**
 * § v2.0 — interface des modules OSINT : fonctions pures du Market et du clic
 * droit (components/modules/moduleUi), liste des modules désactivés (store/settings),
 * raccourci « Ranger le tableau » (lib/shortcuts).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
  entityTypeToModuleKind,
  MODULE_LIMITS,
  modulesForEntity,
  parseLookupReport,
  validateNewModuleRequest,
  type LookupReport,
  type ModuleEvent,
  type ModuleInfo,
  type ModulesStatus,
  type NewModuleRequest
} from '@shared/cosintModules'
import {
  checkNewModuleForm,
  deriveSlug,
  describeOutcomes,
  duplicateSlugNotice,
  enabledModules,
  engineErrorLabel,
  entityLookupTarget,
  envProblemMessage,
  previewUrl,
  urlTemplateError,
  type NewModuleForm
} from '@/components/modules/moduleUi'
import { sanitizeDisabledModules, useSettings } from '@/store/settings'
import { SHORTCUT_ACTIONS } from '@/lib/shortcuts'
import { setLocale, t } from '@/i18n'
import type { BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap, readAllEdges, readAllNodes } from '@/sync/model'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import {
  EXPLICIT_CONFIRM_ABOVE,
  moduleRunsInternals,
  SESSION_GRACE_MS,
  shouldRefreshStatusAfter,
  type ModuleRunEntry,
  type ModuleRunInternal,
  type ModuleRunSeed,
  type ModuleRunsOwner
} from '@/flow/useModuleRuns'
import { MAX_CHIPS, showCancelAll } from '@/components/modules/ModuleRunsIndicator'
import { createdModulePath, draftAfterCreate, useModules, type CreateModuleDraft } from '@/store/modules'
import { useMarket } from '@/store/market'
import { useToasts } from '@/store/toasts'
import { useOpsecNotice } from '@/store/opsecNotice'
import { OPSEC_ACK_TTL_MS, OPSEC_NOTICE_VERSION } from '@shared/opsecNotice'
import { addonById } from '@shared/addonCatalog'
import { moduleDisplayName } from '@shared/moduleNames'
import { fullPseudoSearch, FULL_PSEUDO_SEARCH_SLUGS, packRunSlugs } from '@shared/modulePacks'

setLocale('fr')

function mod(slug: string, extra: Partial<ModuleInfo> = {}): ModuleInfo {
  return {
    slug,
    name: slug,
    version: '0.1.0',
    kind: 'username',
    targets: ['username'],
    tier: 'local',
    state: 'declared',
    origin: 'bundled',
    description: '',
    author: '',
    domains: [],
    issues: [],
    ...extra
  }
}

const VALID_FORM: NewModuleForm = {
  name: 'Mon site',
  slug: 'mon_site',
  kind: 'username',
  targets: ['username'],
  urlTemplate: 'https://exemple.org/@{target}',
  author: 'Alice',
  contact: 'alice@exemple.org'
}

describe('correspondance entité → type de cible (clic droit)', () => {
  it('une fuite (breach) se lance sur une entité « Événement » (hibp_breach_catalog)', () => {
    expect(entityTypeToModuleKind('event')).toBe('breach')
  })
})

describe('slug dérivé du nom', () => {
  it('minuscules sans accents, séparateurs normalisés', () => {
    expect(deriveSlug('Réseau Social Été')).toBe('reseau_social_ete')
    expect(deriveSlug('  GitHub -- profils ')).toBe('github_profils')
  })

  it('commence toujours par une lettre et respecte la longueur', () => {
    expect(deriveSlug('123 site')).toBe('m_123_site')
    expect(deriveSlug('x')).toBe('x_module')
    expect(deriveSlug('a'.repeat(100)).length).toBe(64)
  })

  it('jamais « all » ni vide inexploitable', () => {
    expect(deriveSlug('All')).toBe('all_module')
    expect(deriveSlug('!!!')).toBe('')
  })
})

describe('validation du formulaire « Créer un module »', () => {
  it('formulaire valide : aucune erreur, accepté par le contrat partagé', () => {
    expect(checkNewModuleForm(VALID_FORM)).toEqual({})
    expect(validateNewModuleRequest(VALID_FORM)).not.toBeNull()
  })

  it('signale chaque champ invalide', () => {
    const errors = checkNewModuleForm({
      ...VALID_FORM,
      name: ' ',
      slug: 'all',
      targets: [],
      author: '',
      contact: ''
    })
    expect(Object.keys(errors).sort()).toEqual(['author', 'contact', 'name', 'slug', 'targets'])
  })

  it('slug déjà pris', () => {
    expect(checkNewModuleForm(VALID_FORM, ['mon_site']).slug).toBe('modules.create.err.slugTaken')
  })

  it('URL modèle : mêmes règles que le processus principal', () => {
    expect(urlTemplateError('http://exemple.org/{target}')).toBe('modules.create.err.urlHttps')
    expect(urlTemplateError('https://exemple.org/profil')).toBe('modules.create.err.urlTarget')
    expect(urlTemplateError('https://{target}.exemple.org/')).toBe('modules.create.err.urlHost')
    expect(urlTemplateError('https://user:pw@exemple.org/{target}')).toBe('modules.create.err.urlHost')
    expect(urlTemplateError('https:///{target}')).toBe('modules.create.err.urlHost')
    expect(urlTemplateError('https://exemple.org/u/{target}?x=1')).toBeNull()
  })

  it('le miroir ne laisse passer aucun gabarit refusé par validateNewModuleRequest', () => {
    const templates = [
      'https://exemple.org/{target}',
      'https://{target}/',
      'https://exemple.org:8443/{target}',
      'https://ex ample.org/{target}',
      'https://exemple.org/{target}/{target}',
      'ftp://exemple.org/{target}',
      'https://a@exemple.org/{target}'
    ]
    for (const urlTemplate of templates) {
      const form = { ...VALID_FORM, urlTemplate }
      const uiOk = Object.keys(checkNewModuleForm(form)).length === 0
      const contractOk = validateNewModuleRequest(form) !== null
      if (uiOk) expect(contractOk, urlTemplate).toBe(true)
    }
  })

  it('aperçu : la valeur d’exemple est encodée dans l’URL', () => {
    expect(previewUrl('https://exemple.org/@{target}', 'jean dupont')).toBe(
      'https://exemple.org/@jean%20dupont'
    )
    expect(previewUrl('https://exemple.org/{target}', '')).toBe('https://exemple.org/john_doe')
  })
})

describe('cible recherchée pour une entité', () => {
  const field = (value: string): { id: string; label: string; kind: 'text'; value: string; updatedBy: string; updatedAt: number } => ({
    id: value,
    label: 'x',
    kind: 'text',
    value,
    updatedBy: '',
    updatedAt: 0
  })

  it('titre en priorité, sinon première valeur de champ non vide', () => {
    expect(entityLookupTarget({ title: '  gargron ', fields: [] })).toBe('gargron')
    expect(entityLookupTarget({ title: '', fields: [field(' '), field('torvalds')] })).toBe('torvalds')
    expect(entityLookupTarget({ title: '', fields: [] })).toBe('')
  })

  it('retire TOUS les caractères de contrôle et de format, pas seulement le premier', () => {
    const ctl = (code: number): string => String.fromCharCode(code)
    const dirty = 'al' + ctl(0) + 'i' + ctl(7) + 'ce' + ctl(0x7f) + ctl(0x85) + ctl(0x202e) + ctl(0x200b) + ctl(0x2028)
    expect(entityLookupTarget({ title: dirty, fields: [] })).toBe('alice')
    expect(entityLookupTarget({ title: ctl(1) + 'bob' + ctl(1) + ctl(2), fields: [] }, 'username')).toBe('bob')
    expect(entityLookupTarget({ title: 'https://exemple.org/' + ctl(0x202e) + ctl(9) + 'x', fields: [] }, 'domain')).toBe(
      'exemple.org'
    )
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f\u007f-\u009f]/.test(entityLookupTarget({ title: dirty, fields: [] }))).toBe(false)
  })

  it('première ligne seulement, bornée à 256 caractères', () => {
    expect(entityLookupTarget({ title: 'alice\nnotes', fields: [] })).toBe('alice')
    expect(entityLookupTarget({ title: 'a'.repeat(400), fields: [] }).length).toBe(256)
  })

  it('pivot sur un résultat : URL de profil ou de site ramenée à la cible attendue', () => {
    const url = (title: string) => ({ title, fields: [] })
    expect(entityLookupTarget(url('https://mastodon.social/@Gargron'), 'social')).toBe(
      'Gargron@mastodon.social'
    )
    expect(entityLookupTarget(url('https://github.com/torvalds/'), 'social')).toBe('torvalds')
    expect(entityLookupTarget(url('https://mastodon.social/@Gargron'), 'username')).toBe('Gargron')
    expect(entityLookupTarget(url('https://www.Exemple.org/a/b?c=1'), 'domain')).toBe('exemple.org')
    expect(entityLookupTarget(url('https://mastodon.social/@Gargron'))).toBe(
      'https://mastodon.social/@Gargron'
    )
    expect(entityLookupTarget(url('gargron'), 'social')).toBe('gargron')
    expect(entityLookupTarget(url('https://exemple.org/'), 'social')).toBe('https://exemple.org/')
  })
})

describe('modules actifs et rapport', () => {
  it('les modules désactivés sont retirés', () => {
    const list = [mod('a_mod'), mod('b_mod'), mod('c_mod')]
    expect(enabledModules(list, ['b_mod']).map((m) => m.slug)).toEqual(['a_mod', 'c_mod'])
    expect(enabledModules(list, [])).toBe(list)
  })

  it('résumé : modules sans résultat et problèmes lisibles', () => {
    const report: LookupReport = {
      target: { kind: 'username', value: 'x' },
      runId: 'r',
      durationS: 1,
      totalFindings: 1,
      outcomes: [
        { slug: 'ok_mod', version: '1', status: 'ok', durationS: 1, error: null, blockedReason: null, findings: [
          { site: 's', url: '', field: 'handle', value: 'x', confidence: 1, source: 'ok_mod@1', fetchedAt: '' }
        ] },
        { slug: 'empty_mod', version: '1', status: 'empty', durationS: 1, error: null, blockedReason: null, findings: [] },
        { slug: 'robots_mod', version: '1', status: 'blocked', durationS: 1, error: null, blockedReason: 'robots_disallow', findings: [] },
        { slug: 'err_mod', version: '1', status: 'error', durationS: 1, error: 'timeout', blockedReason: null, findings: [] },
        { slug: 'cancel_mod', version: '1', status: 'cancelled', durationS: 0, error: null, blockedReason: null, findings: [] }
      ]
    }
    const { empty, blocked, problems } = describeOutcomes(report, { robots_mod: 'Robots', err_mod: 'Erreur' })
    expect(empty).toBe(1)
    // T-0037 : le module bloqué (robots.txt) est compté à part, ni « sans résultat » ni erreur.
    expect(blocked).toBe(1)
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('Robots')
    expect(problems[0]).toContain('robots.txt')
    expect(problems[1]).toContain('Erreur')
    expect(problems[1]).toContain('timeout')
  })

  it('intégration : résultats non transmis (truncated) et rapport partiel annoncés, jamais en erreur', () => {
    const base = { version: '1', durationS: 1, error: null, blockedReason: null, findings: [] }
    const report: LookupReport = {
      target: { kind: 'domain', value: 'example.org' },
      runId: 'r',
      durationS: 1,
      totalFindings: 0,
      truncatedFindings: 37,
      partial: true,
      outcomes: [
        { ...base, slug: 'addon_subfinder', status: 'ok', truncated: 25 },
        { ...base, slug: 'wayback_snapshots', status: 'degraded', truncated: 12 },
        { ...base, slug: 'dns_records', status: 'ok' }
      ]
    }
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const { problems, notices } = describeOutcomes(report, { addon_subfinder: 'Subfinder' })
      // Seul le module « degraded » est un problème ; la troncature est une information.
      expect(problems).toHaveLength(1)
      expect(notices).toHaveLength(3)
      expect(notices[0]).not.toContain('modules.')
      expect(notices[1]).toContain('Subfinder')
      expect(notices[1]).toContain('25')
      expect(notices[2]).toContain('wayback_snapshots')
      expect(notices[2]).toContain('12')
    }
    setLocale('fr')
    const plain = describeOutcomes({ ...report, partial: undefined, outcomes: [{ ...base, slug: 'dns_records', status: 'ok' }] }, {})
    expect(plain.notices).toEqual([])
  })

  it('intégration : les deux erreurs fixes du moteur sont traduites, les autres rendues telles quelles', () => {
    const texts = new Set<string>()
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const budget = engineErrorLabel('timeout (budget du module: 60 s)')
      const stopped = engineErrorLabel("interrompu: le moteur s'est arrete avant la fin de ce module")
      expect(budget).toContain('60')
      expect(budget).not.toContain('budget du module')
      expect(stopped).not.toContain('moteur')
      texts.add(budget)
      texts.add(stopped)
    }
    expect(texts.size).toBe(6)
    setLocale('fr')
    expect(engineErrorLabel('timeout')).toBe('timeout')
    expect(engineErrorLabel('HTTP 500')).toBe('HTTP 500')
    expect(engineErrorLabel(null)).toBe('?')
    expect(engineErrorLabel('x'.repeat(500))).toHaveLength(160)
    const report: LookupReport = {
      target: { kind: 'username', value: 'x' },
      runId: 'r',
      durationS: 1,
      totalFindings: 0,
      outcomes: [
        {
          slug: 'wayback_snapshots',
          version: '1',
          status: 'error',
          durationS: 60,
          error: 'timeout (budget du module: 60 s)',
          blockedReason: null,
          findings: []
        }
      ]
    }
    expect(describeOutcomes(report, {}).problems[0]).toContain(engineErrorLabel('timeout (budget du module: 60 s)'))
  })

  it('intégration : Python trop récent — le statut nomme la plage acceptée dans les trois langues', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const text = envProblemMessage({ problem: 'python-too-new', pythonRange: '3.11 – 3.14' })
      expect(text).toContain('3.11 – 3.14')
      expect(text).not.toContain('{range}')
      expect(text).not.toContain('modules.problem')
      // Les autres problèmes gardent leur texte, sans accolade résiduelle.
      for (const problem of ['python-missing', 'python-too-old', 'env-missing', 'cosint-missing', 'network-disabled'] as const) {
        const other = envProblemMessage({ problem })
        expect(other).not.toContain('modules.problem')
        expect(other).not.toContain('{')
      }
    }
    setLocale('fr')
    expect(envProblemMessage({ problem: null })).toBeNull()
    expect(envProblemMessage(null)).toBeNull()
  })

  it('intégration : module masquant un autre de même slug — avertissement, texte R002 si slug réservé', () => {
    const issue = { code: 'R002', severity: 'error' as const, message: 'slug reserve' }
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const reserved = duplicateSlugNotice({ slug: 'phone_parse', duplicateSlug: true, duplicateIssues: [issue] })
      const twoVersions = duplicateSlugNotice({ slug: 'mon_module', duplicateSlug: true })
      expect(reserved).toContain('phone_parse')
      expect(reserved).toContain('R002')
      expect(twoVersions).toContain('mon_module')
      expect(twoVersions).not.toContain('R002')
      expect(reserved).not.toContain('modules.')
      expect(twoVersions).not.toContain('modules.')
    }
    setLocale('fr')
    expect(duplicateSlugNotice({ slug: 'phone_parse' })).toBeNull()
  })

  it('intégration : le statut est relu après « spawn-failed » / « bad-output » d’un module, pas d’un add-on', () => {
    const err = (code: 'spawn-failed' | 'bad-output' | 'timeout' | 'cancelled') => ({ runId: 'r', type: 'error' as const, code })
    expect(shouldRefreshStatusAfter(err('spawn-failed'), false)).toBe(true)
    expect(shouldRefreshStatusAfter(err('bad-output'), false)).toBe(true)
    expect(shouldRefreshStatusAfter(err('timeout'), false)).toBe(false)
    expect(shouldRefreshStatusAfter(err('cancelled'), false)).toBe(false)
    expect(shouldRefreshStatusAfter(err('spawn-failed'), true)).toBe(false)
    expect(shouldRefreshStatusAfter({ runId: 'r', type: 'progress', line: 'x' }, false)).toBe(false)
  })

  it('résumé : un slug « constructor » ne lit jamais un nom hérité du prototype', () => {
    const report: LookupReport = {
      target: { kind: 'username', value: 'x' },
      runId: 'r',
      durationS: 1,
      totalFindings: 0,
      outcomes: [
        { slug: 'constructor', version: '1', status: 'degraded', durationS: 1, error: null, blockedReason: null, findings: [] }
      ]
    }
    const { problems } = describeOutcomes(report, {})
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('constructor')
    expect(problems[0]).not.toContain('function')
  })
})

describe('préférences et raccourcis', () => {
  it('liste des modules désactivés nettoyée', () => {
    expect(sanitizeDisabledModules(['a_mod', 'a_mod', 'BAD', 'all', 3, null, 'b_mod'])).toEqual([
      'a_mod',
      'b_mod'
    ])
    expect(sanitizeDisabledModules('a_mod')).toEqual([])
    expect(sanitizeDisabledModules(undefined)).toEqual([])
  })

  it('baguette magique : Ctrl+Maj+L par défaut, catégorie Vue', () => {
    const action = SHORTCUT_ACTIONS.find((a) => a.id === 'autoArrange')
    expect(action?.defaultBinding).toBe('Mod+Shift+L')
    expect(action?.category).toBe('view')
    const bindings = SHORTCUT_ACTIONS.map((a) => a.defaultBinding).filter((b) => b !== null)
    expect(new Set(bindings).size).toBe(bindings.length)
  })

  it('Market : un seul raccourci (identifiant de l’ancien panneau Modules), sans combinaison par défaut ; bouton traduit', () => {
    // L'identifiant enregistré dans les réglages est conservé : une combinaison déjà
    // choisie pour le panneau Modules ouvre maintenant le Market.
    const action = SHORTCUT_ACTIONS.find((a) => a.id === 'toggleModules')
    expect(action?.defaultBinding).toBeNull()
    expect(action?.category).toBe('view')
    expect(action?.labelKey).toBe('shortcut.openMarket')
    expect(SHORTCUT_ACTIONS.some((a) => (a.id as string) === 'openMarket')).toBe(false)
    expect(new Set(SHORTCUT_ACTIONS.map((a) => a.id)).size).toBe(SHORTCUT_ACTIONS.length)
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      // Bouton de la barre d'outils, entrée du clic droit.
      expect(t('toolbar.market')).toBe('Market')
      expect(t('modules.market.browse')).not.toContain('modules.')
      expect(t(action!.labelKey)).not.toContain('shortcut.')
    }
    setLocale('fr')
  })
})

describe('revue 3 — exécutions de modules (session, sans React)', () => {
  const PROFILE = 'https://mastodon.social/@alice'

  function reportOf(slug: string, findings: Array<[string, string, string]>): LookupReport {
    return {
      target: { kind: 'username', value: 'alice' },
      runId: `run-${slug}`,
      durationS: 1,
      totalFindings: findings.length,
      outcomes: [
        {
          slug,
          version: '1.0.0',
          status: 'ok',
          durationS: 1,
          error: null,
          blockedReason: null,
          findings: findings.map(([field, value, url]) => ({
            site: 's',
            url,
            field,
            value,
            confidence: 0.9,
            source: `${slug}@1.0.0`,
            fetchedAt: '2026-11-09T10:00:00Z'
          }))
        }
      ]
    }
  }

  function makeHandle(boardId = 'board-test'): BoardHandle {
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
      runId: null,
      seedId,
      target: 'alice',
      kind: 'username',
      slugs: ['mastodon'],
      names: ['mastodon'],
      state: 'queued',
      addon: null,
      progress: null,
      cancelled: false,
      addonEntry: null,
      fromFile: false,
      ...extra
    }
  }

  function makeOwner(
    handle: BoardHandle,
    stale: BoardNodeData[],
    published: ModuleRunEntry[][] = []
  ): ModuleRunsOwner {
    return {
      options: {
        current: {
          handle,
          author: 'bob',
          canEdit: true,
          // État React : FIGÉ sur le tableau d'avant le premier rapport.
          getNodes: () => stale,
          getEdges: () => [],
          onResults: () => {}
        }
      },
      setRuns: (runs) => {
        published.push(runs)
      }
    }
  }

  /** store/toasts appelle window.setTimeout : on fournit le strict nécessaire. */
  function stubWindow(cosint?: Record<string, unknown>): void {
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
      ...(cosint ? { cosint } : {})
    })
  }

  const overlaps = (a: BoardNodeData, b: BoardNodeData): boolean =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    useToasts.setState({ toasts: [] })
  })

  it('(1) deux rapports avant le rendu suivant : ni entité en double, ni fiches empilées', () => {
    vi.useFakeTimers()
    stubWindow()
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'bob')
    createGraph(handle, [seed], [])
    const owner = makeOwner(handle, [seed])

    moduleRunsInternals.applyReport(
      owner,
      makeRun(seed.id),
      reportOf('mastodon', [
        ['profile_url', PROFILE, PROFILE],
        ['display_name', 'Alice Martin', PROFILE]
      ])
    )
    // Aucun rendu entre les deux : getNodes() renvoie toujours [seed].
    moduleRunsInternals.applyReport(
      owner,
      makeRun(seed.id, { slugs: ['github'], names: ['github'] }),
      reportOf('github', [
        ['profile_url', 'https://github.com/alice', 'https://github.com/alice'],
        ['display_name', 'Alice Martin', 'https://github.com/alice']
      ])
    )

    const nodes = readAllNodes(handle.doc)
    expect(nodes.filter((n) => n.entityType === 'person' && n.title === 'Alice Martin')).toHaveLength(1)
    expect(nodes.filter((n) => n.entityType === 'account_profile')).toHaveLength(2)
    expect(nodes).toHaveLength(4)
    for (const a of nodes) for (const b of nodes) if (a.id < b.id) expect(overlaps(a, b), `${a.title} / ${b.title}`).toBe(false)
    // La personne est liée aux deux profils, sans lien en double.
    const person = nodes.find((n) => n.entityType === 'person')!
    const toPerson = readAllEdges(handle.doc).filter((e) => e.target === person.id)
    expect(toPerson).toHaveLength(2)
    // Le résumé du second rapport dit « liée à l'existant » (la personne), pas 2 ajouts.
    const messages = useToasts.getState().toasts.map((toast) => toast.message)
    expect(messages[1]).toContain('1 entité(s) ajoutée(s)')
    expect(messages[1]).toContain('1 liée(s) à l’existant')
  })

  it('(1) la graine supprimée entre-temps est vue dans le document, pas dans l’état React', () => {
    vi.useFakeTimers()
    stubWindow()
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'alice' }, 'bob')
    // Le document ne contient PAS la graine ; l'état React (périmé) la montre encore.
    const owner = makeOwner(handle, [seed])
    moduleRunsInternals.applyReport(owner, makeRun(seed.id), reportOf('mastodon', [['display_name', 'Alice', PROFILE]]))
    expect(readAllNodes(handle.doc)).toEqual([])
    expect(useToasts.getState().toasts[0].message).toContain('supprimée')
  })

  it('(7) quitter le tableau : les recherches annulées sont annoncées après le délai de reprise', () => {
    vi.useFakeTimers()
    stubWindow()
    const handle = makeHandle('board-close')
    const session = moduleRunsInternals.getSession('board-close')
    const owner = makeOwner(handle, [])
    moduleRunsInternals.attach(session, owner)
    session.queue.push(makeRun('s1'), makeRun('s2'), makeRun('s3', { cancelled: true }))
    moduleRunsInternals.detach(session, owner)
    // Pendant le délai de reprise (remontage, changement de langue) : rien n'est dit.
    vi.advanceTimersByTime(SESSION_GRACE_MS - 1)
    expect(useToasts.getState().toasts).toEqual([])
    vi.advanceTimersByTime(1)
    const toasts = useToasts.getState().toasts
    expect(toasts).toHaveLength(1)
    // Seules les 2 recherches encore voulues sont comptées (pas celle déjà annulée).
    expect(toasts[0].message).toBe('2 recherche(s) annulée(s) : le tableau a été fermé.')
    expect(session.queue).toEqual([])
  })

  it('(7) un rapport arrivé pendant le délai de reprise et jamais écrit est annoncé aussi', () => {
    vi.useFakeTimers()
    stubWindow()
    const handle = makeHandle('board-pending')
    const session = moduleRunsInternals.getSession('board-pending')
    const owner = makeOwner(handle, [])
    moduleRunsInternals.attach(session, owner)
    const finished = makeRun('s1', { state: 'running', runId: 'r-1' })
    const dropped = makeRun('s2', { state: 'running', runId: 'r-2', cancelled: true })
    moduleRunsInternals.detach(session, owner)
    // Rapports reçus sans tableau monté : mis de côté pour la reprise… qui ne vient pas.
    session.pending.push(
      { run: finished, event: { type: 'done', runId: 'r-1', report: reportOf('mastodon', []) } },
      { run: dropped, event: { type: 'done', runId: 'r-2', report: reportOf('mastodon', []) } }
    )
    vi.advanceTimersByTime(SESSION_GRACE_MS)
    const toasts = useToasts.getState().toasts
    expect(toasts).toHaveLength(1)
    expect(toasts[0].message).toBe('1 recherche(s) annulée(s) : le tableau a été fermé.')
  })

  it('(7) un remontage dans le délai ne dit rien et n’annule rien ; tableau sans recherche : silence', () => {
    vi.useFakeTimers()
    stubWindow()
    const handle = makeHandle('board-remount')
    const session = moduleRunsInternals.getSession('board-remount')
    const first = makeOwner(handle, [])
    moduleRunsInternals.attach(session, first)
    session.queue.push(makeRun('s1'))
    moduleRunsInternals.detach(session, first)
    const second = makeOwner(handle, [])
    moduleRunsInternals.attach(session, second)
    vi.advanceTimersByTime(SESSION_GRACE_MS * 2)
    expect(useToasts.getState().toasts).toEqual([])
    expect(session.queue).toHaveLength(1)
    // Fermeture d'un tableau sans recherche en cours : aucun message.
    session.queue = []
    moduleRunsInternals.detach(session, second)
    vi.advanceTimersByTime(SESSION_GRACE_MS)
    expect(useToasts.getState().toasts).toEqual([])
  })

  it('(8) « tout annuler » : retire les recherches en attente, stoppe celles en cours', () => {
    vi.useFakeTimers()
    const modulesCancel = vi.fn(() => Promise.resolve(true))
    stubWindow({
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: vi.fn(),
      onModuleEvent: vi.fn(() => () => {}),
      modulesCancel
    })
    const handle = makeHandle('board-cancel-all')
    const session = moduleRunsInternals.getSession('board-cancel-all')
    const published: ModuleRunEntry[][] = []
    const owner = makeOwner(handle, [], published)
    moduleRunsInternals.attach(session, owner)
    const running = makeRun('s0', { state: 'running', runId: 'r-1' })
    const starting = makeRun('s1', { state: 'starting' })
    session.queue.push(running, starting, ...Array.from({ length: 6 }, (_, i) => makeRun(`q${i}`)))

    moduleRunsInternals.cancelAllRuns(session)

    // Les 6 en attente (dont celles cachées derrière « +N ») disparaissent d'un coup.
    expect(session.queue.map((run) => run.seedId)).toEqual(['s0', 's1'])
    expect(session.queue.every((run) => run.cancelled)).toBe(true)
    expect(modulesCancel).toHaveBeenCalledTimes(1)
    expect(modulesCancel).toHaveBeenCalledWith('r-1')
    expect(published[published.length - 1]).toHaveLength(2)
    // Nettoyage : la session est fermée sans message (tout est déjà annulé).
    moduleRunsInternals.detach(session, owner)
    vi.advanceTimersByTime(SESSION_GRACE_MS)
    expect(useToasts.getState().toasts).toEqual([])
  })

  it('(8) le bouton « Tout annuler » apparaît dès deux recherches, si l’action existe', () => {
    expect(showCancelAll(0, true)).toBe(false)
    expect(showCancelAll(1, true)).toBe(false)
    expect(showCancelAll(2, true)).toBe(true)
    expect(showCancelAll(MAX_CHIPS + 26, true)).toBe(true)
    expect(showCancelAll(30, false)).toBe(false)
  })
})

describe('revue 3 (6) — formulaire « Créer un module » : brouillon, création et résultat dans le store', () => {
  const draft = (): CreateModuleDraft => ({
    form: { ...VALID_FORM, targets: [...VALID_FORM.targets] },
    slugEdited: true,
    example: 'jane'
  })
  const request = (): NewModuleRequest => {
    const value = validateNewModuleRequest(VALID_FORM)
    if (value === null) throw new Error('formulaire de test invalide')
    return value
  }
  const realRefresh = useModules.getState().refresh

  /** Pont minimal des modules ; `modulesCreate` est fourni par chaque test. */
  function stubCreate(modulesCreate: (req: NewModuleRequest) => Promise<unknown>): ReturnType<typeof vi.fn> {
    const create = vi.fn(modulesCreate)
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
      cosint: {
        modulesStatus: vi.fn(),
        modulesList: vi.fn(),
        modulesLookup: vi.fn(),
        onModuleEvent: vi.fn(() => () => {}),
        modulesCreate: create
      }
    })
    return create
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    useModules.setState({
      refresh: realRefresh,
      status: null,
      createDraft: null,
      createSubmitting: false,
      createResult: null,
      createError: null
    })
    useMarket.setState({ open: false, tab: 'catalogue', selectedId: null })
  })

  it('après une réussite : nom, identifiant et URL vidés, le reste gardé', () => {
    expect(draftAfterCreate(draft())).toEqual({
      form: { ...VALID_FORM, name: '', slug: '', urlTemplate: 'https://' },
      slugEdited: false,
      example: 'jane'
    })
    expect(createdModulePath('C:\\Users\\x\\modules', 'mon_site')).toBe('C:\\Users\\x\\modules\\mon_site\\module.py')
    expect(createdModulePath('/home/x/modules', 'mon_site')).toBe('/home/x/modules/mon_site/module.py')
    expect(createdModulePath(null, 'mon_site')).toBe('mon_site')
  })

  it('onglet quitté PENDANT la création : brouillon vidé, encart et verrou tenus par le store', async () => {
    let finish: (value: unknown) => void = () => {}
    const create = stubCreate(() => new Promise((resolve) => (finish = resolve)))
    const refresh = vi.fn(async () => {})
    useModules.setState({
      refresh: refresh as unknown as typeof realRefresh,
      status: { userModulesDir: '/home/x/modules' } as unknown as ModulesStatus
    })
    useMarket.setState({ open: true, tab: 'create' })
    useModules.getState().setCreateDraft(draft())

    const pending = useModules.getState().submitCreate(request())
    expect(useModules.getState().createSubmitting).toBe(true)
    // Le formulaire est démonté (autre onglet), puis réaffiché : le bouton reste verrouillé
    // et un second envoi ne part pas.
    useMarket.getState().setTab('env')
    useMarket.getState().setTab('create')
    expect(useModules.getState().createSubmitting).toBe(true)
    expect(await useModules.getState().submitCreate(request())).toBeNull()
    expect(create).toHaveBeenCalledTimes(1)
    useMarket.getState().setTab('catalogue')

    finish({ ok: true, slug: 'mon_site' })
    expect(await pending).toEqual({ ok: true, slug: 'mon_site' })
    const state = useModules.getState()
    // Sans le correctif, le brouillon gardait le module qui vient d'être créé (« identifiant
    // déjà utilisé » au retour) et l'encart de réussite était perdu.
    expect(state.createDraft).toEqual(draftAfterCreate(draft()))
    expect(state.createResult).toEqual({ slug: 'mon_site', path: '/home/x/modules/mon_site/module.py' })
    expect(state.createSubmitting).toBe(false)
    expect(state.createError).toBeNull()
    expect(refresh).toHaveBeenCalledWith(true)
  })

  it('échec ou réponse hors contrat : brouillon intact, motif conservé puis effacé à la saisie', async () => {
    stubCreate(async () => ({ ok: false, error: 'slug déjà pris' }))
    useModules.getState().setCreateDraft(draft())
    expect(await useModules.getState().submitCreate(request())).toEqual({ ok: false, error: 'slug déjà pris' })
    expect(useModules.getState()).toMatchObject({
      createDraft: draft(),
      createResult: null,
      createError: 'slug déjà pris',
      createSubmitting: false
    })
    useModules.getState().clearCreateError()
    expect(useModules.getState().createError).toBeNull()

    stubCreate(async () => {
      throw new Error('boom')
    })
    expect(await useModules.getState().submitCreate(request())).toEqual({ ok: false, error: 'Error: boom' })
    expect(useModules.getState()).toMatchObject({ createDraft: draft(), createSubmitting: false })

    stubCreate(async () => null)
    expect(await useModules.getState().submitCreate(request())).toEqual({ ok: false, error: 'failed' })
  })

  it('sans pont : aucune création, aucun état posé', async () => {
    expect(await useModules.getState().submitCreate(request())).toBeNull()
    expect(useModules.getState()).toMatchObject({ createSubmitting: false, createResult: null, createError: null })
  })

  it('fermeture du Market : le brouillon reste, l’encart de réussite et l’échec s’effacent', () => {
    useMarket.getState().openTab('create')
    useModules.getState().setCreateDraft(draft())
    useModules.setState({ createResult: { slug: 'mon_site', path: 'mon_site' }, createError: 'x' })
    // Un changement d'onglet ne touche à rien.
    useMarket.getState().setTab('env')
    useMarket.getState().setTab('create')
    expect(useModules.getState()).toMatchObject({ createDraft: draft(), createResult: { slug: 'mon_site' }, createError: 'x' })
    useMarket.getState().closeMarket()
    expect(useMarket.getState().open).toBe(false)
    expect(useModules.getState()).toMatchObject({ createDraft: draft(), createResult: null, createError: null })
  })
})

describe('WP J — mode de lancement (T7) et rappel OPSEC avant la mise en file (T15)', () => {
  /** Horloge injectée : le 22/11/2026 à 10 h UTC. */
  const T0 = Date.UTC(2026, 10, 22, 10, 0, 0)
  const HOUR = 60 * 60 * 1000

  const hosts = (count: number): string[] => Array.from({ length: count }, (_, i) => `site${i}.example.org`)

  const GITHUB = mod('github_profile', { name: 'GitHub', domains: ['api.github.com'], source: 'bundled' })
  const KEYBASE = mod('keybase_profile', { name: 'Keybase', domains: ['keybase.io'], source: 'bundled' })
  const SITES = mod('username_sites', {
    name: 'Recherche universelle',
    domains: hosts(50),
    domainsTotal: 300,
    opsecNotice: true,
    source: 'bundled'
  })
  const PERSON = mod('person_name_search', {
    name: 'Recherche par nom (candidats)',
    kind: 'meta',
    targets: ['meta'],
    entityTypes: ['person'],
    domains: hosts(9),
    opsecNotice: true,
    origin: 'user',
    source: 'market'
  })
  const PHONE = mod('phone_parse', {
    name: 'Numéro',
    kind: 'phone',
    targets: ['phone'],
    domains: ['example.invalid'],
    offline: true,
    source: 'bundled'
  })
  const DISPOSABLE = mod('disposable_email', {
    name: 'E-mail jetable',
    kind: 'email',
    targets: ['email'],
    domains: ['example.invalid'],
    offline: true,
    source: 'bundled'
  })
  /** Module personnel qui se dit hors ligne et ne demande aucun avertissement. */
  const PERSONAL = mod('mon_module', { name: 'Mon module', origin: 'user', source: 'personal', offline: true })

  const pseudo = (id: string, target = 'alice'): ModuleRunSeed => ({ id, entityType: 'username', target })
  const pseudos = (count: number): ModuleRunSeed[] => Array.from({ length: count }, (_, i) => pseudo(`s${i}`, `alice${i}`))

  interface Board {
    session: ReturnType<typeof moduleRunsInternals.getSession>
    owner: ModuleRunsOwner
    access: { canEdit: boolean }
    run: (seeds: ModuleRunSeed[], slugs: string[] | undefined, now: number) => void
    close: () => void
  }

  let boardSeq = 0
  let boards: Board[] = []
  let listeners: Array<(event: ModuleEvent) => void> = []
  let runSeq = 0
  let lookup = vi.fn()
  let addonsRun = vi.fn()
  let confirm = vi.fn()

  /** Pont du preload simulé : aucune requête, chaque lancement reçoit un runId. */
  function bridge(options: { confirm?: boolean; addons?: boolean } = {}): void {
    vi.useFakeTimers()
    lookup = vi.fn(() => Promise.resolve({ runId: `r-${++runSeq}` }))
    addonsRun = vi.fn(() => Promise.resolve({ runId: `a-${++runSeq}` }))
    confirm = vi.fn(() => options.confirm === true)
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
      confirm,
      cosint: {
        modulesStatus: vi.fn(),
        modulesList: vi.fn(),
        modulesLookup: lookup,
        modulesCancel: vi.fn(() => Promise.resolve(true)),
        onModuleEvent: (cb: (event: ModuleEvent) => void) => {
          listeners.push(cb)
          return () => {}
        },
        ...(options.addons ? { addonsList: vi.fn(), addonsInstall: vi.fn(), addonsRun } : {})
      }
    })
  }

  /** Un tableau ouvert (= une session ; deux tableaux tiennent lieu de deux fenêtres). */
  function openBoard(): Board {
    const boardId = `board-wpj-${++boardSeq}`
    const doc = new Y.Doc()
    const localOrigin = { source: 'test' }
    const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], { trackedOrigins: new Set([localOrigin]) })
    const handle = { doc, localOrigin, undo, boardId } as unknown as BoardHandle
    const access = { canEdit: true }
    const owner: ModuleRunsOwner = {
      options: {
        current: { handle, author: 'bob', canEdit: true, getNodes: () => [], getEdges: () => [], onResults: () => {} }
      },
      setRuns: () => {}
    }
    const session = moduleRunsInternals.getSession(boardId)
    moduleRunsInternals.attach(session, owner)
    const board: Board = {
      session,
      owner,
      access,
      run: (seeds, slugs, now) =>
        moduleRunsInternals.requestRunOnSeeds(session, () => access.canEdit, seeds, slugs, now),
      close: () => {
        moduleRunsInternals.cancelAllRuns(session)
        moduleRunsInternals.detach(session, owner)
        vi.advanceTimersByTime(SESSION_GRACE_MS)
      }
    }
    boards.push(board)
    return board
  }

  /** Laisse passer les suites de promesses (réponse du dialogue, réponse du lancement). */
  async function flush(): Promise<void> {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }

  const emit = (event: ModuleEvent): void => {
    for (const cb of [...listeners]) cb(event)
  }
  const emptyReport = (runId: string): LookupReport => ({
    target: { kind: 'username', value: 'alice' },
    runId,
    durationS: 1,
    totalFindings: 0,
    outcomes: []
  })
  const messages = (): string[] => useToasts.getState().toasts.map((toast) => toast.message)
  const pending = () => useOpsecNotice.getState().pending
  const inFlight = (board: Board): ModuleRunInternal[] => board.session.queue.filter((run) => run.state !== 'queued')
  const lookedUp = (): string[][] => lookup.mock.calls.map((call) => (call[0] as { modules: string[] }).modules)
  /** Rappel déjà accepté à l'instant `at` : les cas T7 ne veulent pas du dialogue. */
  const acknowledged = (at: number): void => useSettings.getState().acknowledgeOpsecNotice(at, false)
  const CANCELLED = 'Recherche annulée : rien n’a été lancé.'
  const NONE = 'Aucun module actif compatible avec la sélection.'

  afterEach(async () => {
    // Dialogue resté ouvert : refusé, et sa suite (le message) passe AVANT le retrait de window.
    if (pending()) useOpsecNotice.getState().answer(false, false)
    await flush()
    for (const board of boards) board.close()
    boards = []
    listeners = []
    useModules.setState({ modules: [] })
    useSettings.setState({
      opsecNoticeHiddenVersion: 0,
      opsecNoticeAckAt: 0,
      networkMode: 'standard',
      disabledModules: []
    })
    useToasts.setState({ toasts: [] })
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // ── T7 : modules à demande explicite ───────────────────────────────

  it('T7 — « tous les modules » sur un pseudo ne lance jamais username_sites', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, SITES, KEYBASE] })
    acknowledged(T0)
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0 + 1000)
    await flush()
    expect(lookedUp()).toEqual([['github_profile', 'keybase_profile']])
    expect(board.session.queue.flatMap((run) => run.slugs)).not.toContain('username_sites')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('T7 — « tous » quand le seul module compatible est explicite : rien n’est lancé (jamais zéro module)', async () => {
    bridge()
    useModules.setState({ modules: [SITES, PERSON] })
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    board.run([{ id: 'p1', entityType: 'person', target: 'Alice Martin' }], undefined, T0)
    await flush()
    expect(lookup).not.toHaveBeenCalled()
    expect(board.session.queue).toEqual([])
    // Rien ne part : aucun rappel OPSEC non plus.
    expect(pending()).toBeNull()
    expect(messages()).toEqual([NONE, NONE])
  })

  it('T7 — une demande qui NOMME le module le lance (pseudo et personne)', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, SITES, PERSON] })
    acknowledged(T0)
    const board = openBoard()
    board.run([pseudo('s1')], ['username_sites'], T0 + 1000)
    await flush()
    expect(lookedUp()).toEqual([['username_sites']])
    expect(confirm).not.toHaveBeenCalled()
    // Fin de la première : la recherche par nom peut partir à son tour.
    emit({ type: 'done', runId: board.session.queue[0].runId!, report: emptyReport('x') })
    board.run([{ id: 'p1', entityType: 'person', target: 'Alice Martin' }], ['person_name_search'], T0 + 2000)
    await flush()
    expect(lookedUp()).toEqual([['username_sites'], ['person_name_search']])
    expect((lookup.mock.calls[1][0] as { kind: string }).kind).toBe('meta')
  })

  it('T7 — deux recherches explicites ne sont jamais en cours ensemble ; les autres modules passent', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, SITES, PERSON] })
    acknowledged(T0)
    const board = openBoard()
    board.run(pseudos(3), ['username_sites'], T0 + 1000)
    board.run([{ id: 'p1', entityType: 'person', target: 'Alice Martin' }], ['person_name_search'], T0 + 1000)
    board.run([pseudo('other', 'bob')], undefined, T0 + 1000)
    await flush()
    // 5 recherches en file, plafond de 3 : UNE explicite + le module ordinaire.
    expect(board.session.queue).toHaveLength(5)
    expect(lookedUp()).toEqual([['username_sites'], ['github_profile']])
    expect(inFlight(board).map((run) => run.slugs[0])).toEqual(['username_sites', 'github_profile'])

    // La première se termine : la suivante démarre, toujours une seule à la fois.
    for (const expected of [['username_sites'], ['username_sites'], ['person_name_search']]) {
      const current = inFlight(board).find((run) => run.slugs[0] !== 'github_profile')!
      emit({ type: 'done', runId: current.runId!, report: emptyReport(current.runId!) })
      await flush()
      const explicit = inFlight(board).filter((run) => run.slugs[0] !== 'github_profile')
      expect(explicit).toHaveLength(1)
      expect(explicit[0].slugs).toEqual(expected)
    }
    expect(lookup).toHaveBeenCalledTimes(5)
  })

  it('T7 — plus de 5 fiches : confirmation avec le nombre de fiches et de sites ; refusée, rien ne part', async () => {
    bridge({ confirm: false })
    useModules.setState({ modules: [GITHUB, SITES] })
    const board = openBoard()
    expect(EXPLICIT_CONFIRM_ABOVE).toBe(5)
    board.run(pseudos(6), ['username_sites'], T0)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(1)
    const text = String(confirm.mock.calls[0][0])
    // v2.0 (L7) : le nom affiché vient de la table des noms (module livré), pas du manifeste.
    expect(text).toContain(`« ${moduleDisplayName('username_sites', 'fr')} »`)
    expect(text).not.toContain('Recherche universelle')
    expect(text).toContain('6 fiches')
    expect(text).toContain('300 sites')
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(messages()).toEqual([CANCELLED])
    // Ordre des confirmations : celle-ci refusée, le rappel OPSEC n'est PAS montré.
    expect(pending()).toBeNull()
  })

  it('T7 — plus de 5 fiches, acceptée : le rappel OPSEC vient ENSUITE, puis une recherche à la fois', async () => {
    bridge({ confirm: true })
    useModules.setState({ modules: [GITHUB, SITES] })
    const board = openBoard()
    board.run(pseudos(6), ['username_sites'], T0)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(pending()).not.toBeNull()
    expect(pending()!.context).toMatchObject({ names: moduleDisplayName('username_sites', 'fr'), count: 300 })
    expect(board.session.queue).toEqual([])
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(board.session.queue).toHaveLength(6)
    expect(inFlight(board)).toHaveLength(1)
    expect(lookup).toHaveBeenCalledTimes(1)
    // La confirmation n'est pas reposée après le rappel.
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('T7 — 5 fiches exactement, ou « tous » sur 6 fiches : aucune confirmation', async () => {
    bridge({ confirm: false })
    useModules.setState({ modules: [GITHUB, SITES] })
    acknowledged(T0)
    const board = openBoard()
    board.run(pseudos(5), ['username_sites'], T0 + 1000)
    board.run(pseudos(6), undefined, T0 + 1000)
    await flush()
    expect(confirm).not.toHaveBeenCalled()
    expect(board.session.queue).toHaveLength(11)
    expect(board.session.queue.slice(5).every((run) => run.slugs.join() === 'github_profile')).toBe(true)
  })

  it('T7 — le seuil porte sur le total des balayages : 3 pseudos + 3 personnes nommant les deux modules → confirmation', async () => {
    bridge({ confirm: false })
    useModules.setState({ modules: [GITHUB, SITES, PERSON] })
    acknowledged(T0)
    const board = openBoard()
    const people: ModuleRunSeed[] = Array.from({ length: 3 }, (_, i) => ({
      id: `p${i}`,
      entityType: 'person',
      target: `Alice Martin ${i}`
    }))
    board.run([...pseudos(3), ...people], ['username_sites', 'person_name_search'], T0 + 1000)
    await flush()
    // Refusée dès la première question : rien ne part, et la seconde n'est pas posée.
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(String(confirm.mock.calls[0][0])).toContain('3 fiches')
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(messages()).toEqual([CANCELLED])

    // 3 + 2 = 5 balayages : sous le seuil, aucune confirmation.
    board.run([...pseudos(3), ...people.slice(0, 2)], ['username_sites', 'person_name_search'], T0 + 2000)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(board.session.queue).toHaveLength(5)
    expect(inFlight(board)).toHaveLength(1)
  })

  it('OPSEC — lecture seule vue par le propriétaire ACTUEL de la session après l’attente : rien n’est lancé', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    expect(pending()).not.toBeNull()
    // Tableau remonté pendant le dialogue : l'appelant lit encore « peut écrire » (options
    // figées de l'ancienne instance), le propriétaire actuel est en lecture seule.
    board.owner.options.current = { ...board.owner.options.current, canEdit: false }
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(board.access.canEdit).toBe(true)
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
  })

  // ── T15 : rappel OPSEC ─────────────────────────────────────────────

  it('OPSEC — première recherche en ligne : rien en file tant que le dialogue n’est pas accepté', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    await flush()
    expect(pending()).not.toBeNull()
    expect(pending()!.context).toMatchObject({ names: moduleDisplayName('github_profile', 'fr'), count: 1, addonName: null })
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()

    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(pending()).toBeNull()
    expect(board.session.queue).toHaveLength(1)
    expect(lookedUp()).toEqual([['github_profile']])
    expect(useSettings.getState().opsecNoticeAckAt).toBe(T0)
    expect(useSettings.getState().opsecNoticeHiddenVersion).toBe(0)
    expect(messages()).toEqual([])
  })

  it('OPSEC — refusé : rien en file, un seul message, rien d’enregistré', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    const board = openBoard()
    board.run([pseudo('s1')], ['github_profile'], T0)
    useOpsecNotice.getState().answer(false, true, T0)
    await flush()
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(messages()).toEqual([CANCELLED])
    expect(useSettings.getState().opsecNoticeAckAt).toBe(0)
    expect(useSettings.getState().opsecNoticeHiddenVersion).toBe(0)
    // Refusé = non accepté : la recherche suivante redemande.
    board.run([pseudo('s1')], undefined, T0 + 1000)
    expect(pending()).not.toBeNull()
  })

  it('OPSEC — dans les 12 heures : plus de dialogue, y compris depuis une autre fenêtre ; après 12 heures : de nouveau', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    const first = openBoard()
    first.run([pseudo('s1')], undefined, T0)
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(first.session.queue).toHaveLength(1)

    first.run([pseudo('s2', 'bob')], undefined, T0 + 11 * HOUR)
    expect(pending()).toBeNull()
    expect(first.session.queue).toHaveLength(2)

    // Seconde session = autre fenêtre de tableau : les réglages sont communs.
    const second = openBoard()
    second.run([pseudo('s3', 'carol')], undefined, T0 + OPSEC_ACK_TTL_MS - 1)
    expect(pending()).toBeNull()
    expect(second.session.queue).toHaveLength(1)

    second.run([pseudo('s4', 'dave')], undefined, T0 + OPSEC_ACK_TTL_MS)
    expect(pending()).not.toBeNull()
    expect(second.session.queue).toHaveLength(1)
    first.run([pseudo('s5', 'erin')], undefined, T0 + 13 * HOUR)
    expect(first.session.queue).toHaveLength(2)
  })

  it('OPSEC — « Ne plus afficher » : version enregistrée, plus de dialogue après un redémarrage simulé', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    const before = openBoard()
    before.run([pseudo('s1')], undefined, T0)
    useOpsecNotice.getState().answer(true, true, T0)
    await flush()
    expect(useSettings.getState().opsecNoticeHiddenVersion).toBe(OPSEC_NOTICE_VERSION)
    expect(OPSEC_NOTICE_VERSION).toBe(2)

    // Redémarrage simulé : session fermée, et les réglages reviennent tels que le stockage
    // les rendrait (la persistance elle-même est vérifiée dans tests/opsecNotice.test.ts).
    const { opsecNoticeHiddenVersion, opsecNoticeAckAt } = useSettings.getState()
    before.close()
    expect(before.session.disposed).toBe(true)
    useSettings.setState({ opsecNoticeHiddenVersion: 0, opsecNoticeAckAt: 0 })
    useSettings.setState({ opsecNoticeHiddenVersion, opsecNoticeAckAt })
    useToasts.setState({ toasts: [] })

    const after = openBoard()
    after.run([pseudo('s1')], undefined, T0 + 48 * HOUR)
    await flush()
    expect(pending()).toBeNull()
    expect(after.session.queue).toHaveLength(1)
    // Rappel réactivé dans les réglages : il revient.
    useSettings.getState().setOpsecNoticeEnabled(true)
    after.run([pseudo('s2', 'bob')], undefined, T0 + 48 * HOUR)
    expect(pending()).not.toBeNull()
  })

  it('OPSEC — recherche faite seulement de phone_parse / disposable_email : jamais de dialogue', async () => {
    bridge()
    useModules.setState({ modules: [PHONE, DISPOSABLE] })
    const board = openBoard()
    board.run(
      [
        { id: 'n1', entityType: 'phone_number', target: '+33123456789' },
        { id: 'e1', entityType: 'email_address', target: 'alice@example.org' }
      ],
      undefined,
      T0
    )
    board.run([{ id: 'n1', entityType: 'phone_number', target: '+33123456789' }], ['phone_parse'], T0)
    await flush()
    expect(pending()).toBeNull()
    expect(lookedUp()).toEqual([['phone_parse'], ['disposable_email'], ['phone_parse']])
    expect(useSettings.getState().opsecNoticeAckAt).toBe(0)
  })

  it('OPSEC (K1) — « tous » sur un pseudo avec des modules en ligne NON marqués : dialogue', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, KEYBASE, SITES] })
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    expect(pending()).not.toBeNull()
    // username_sites ne fait pas partie de la recherche : ni nommé ni compté.
    expect(pending()!.context).toMatchObject({
      names: `${moduleDisplayName('github_profile', 'fr')}, ${moduleDisplayName('keybase_profile', 'fr')}`,
      count: 2
    })
    expect(board.session.queue).toEqual([])
  })

  it('OPSEC — hors ligne + en ligne dans le même lancement : dialogue, et seul le module en ligne est nommé', async () => {
    bridge()
    useModules.setState({ modules: [PHONE, mod('phone_complaints_us', { name: 'Plaintes', kind: 'phone', targets: ['phone'], domains: ['opendata.example.org'], source: 'market', origin: 'user' })] })
    const board = openBoard()
    board.run([{ id: 'n1', entityType: 'phone_number', target: '+12025550123' }], undefined, T0)
    // Module du Market : nom de la table (= index du Market), jamais le nom du manifeste.
    expect(pending()!.context).toMatchObject({ names: moduleDisplayName('phone_complaints_us', 'fr'), count: 1 })
  })

  it('OPSEC (K2) — un module personnel seul, même déclaré hors ligne : dialogue', async () => {
    bridge()
    useModules.setState({ modules: [PERSONAL] })
    const board = openBoard()
    board.run([pseudo('s1')], ['mon_module'], T0)
    expect(pending()).not.toBeNull()
    expect(pending()!.context.names).toBe('Mon module')
    expect(board.session.queue).toEqual([])
  })

  it('OPSEC — mode 100 % local : pas de dialogue (le main refuse la recherche comme aujourd’hui)', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    useSettings.setState({ networkMode: 'local' })
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    await flush()
    expect(pending()).toBeNull()
    expect(board.session.queue).toHaveLength(1)
    expect(useSettings.getState().opsecNoticeAckAt).toBe(0)
  })

  it('OPSEC — deux lancements pendant que le dialogue est ouvert : UN dialogue, les deux partent s’il est accepté', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, KEYBASE] })
    const board = openBoard()
    board.run([pseudo('s1')], ['github_profile'], T0)
    const dialog = pending()
    board.run([pseudo('s2', 'bob')], ['keybase_profile'], T0 + 500)
    expect(pending()).toBe(dialog)
    expect(board.session.queue).toEqual([])
    useOpsecNotice.getState().answer(true, false, T0 + 1000)
    await flush()
    expect(pending()).toBeNull()
    expect(lookedUp()).toEqual([['github_profile'], ['keybase_profile']])
    expect(board.session.queue).toHaveLength(2)
  })

  it('OPSEC — deux lancements, dialogue refusé : aucun ne part, UN seul message', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB, KEYBASE] })
    const board = openBoard()
    const other = openBoard()
    board.run([pseudo('s1')], ['github_profile'], T0)
    other.run([pseudo('s2', 'bob')], ['keybase_profile'], T0 + 500)
    useOpsecNotice.getState().answer(false, false, T0 + 1000)
    await flush()
    expect(board.session.queue).toEqual([])
    expect(other.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(messages()).toEqual([CANCELLED])
  })

  it('OPSEC — le plan est recalculé après l’attente (module désactivé, lecture seule, tableau fermé)', async () => {
    bridge()
    useModules.setState({ modules: [GITHUB] })
    // Module désactivé pendant que le dialogue était ouvert.
    const board = openBoard()
    board.run([pseudo('s1')], undefined, T0)
    useSettings.setState({ disabledModules: ['github_profile'] })
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(board.session.queue).toEqual([])
    expect(messages()).toEqual([NONE])
    useSettings.setState({ disabledModules: [], opsecNoticeAckAt: 0 })
    useToasts.setState({ toasts: [] })

    // Passé en lecture seule pendant l'attente.
    board.run([pseudo('s1')], undefined, T0)
    board.access.canEdit = false
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(board.session.queue).toEqual([])
    useSettings.setState({ opsecNoticeAckAt: 0 })

    // Lecture seule dès le départ : ni dialogue ni recherche.
    board.run([pseudo('s1')], undefined, T0)
    expect(pending()).toBeNull()
    board.access.canEdit = true

    // Tableau fermé pendant l'attente : rien n'est lancé dans une session fermée.
    board.run([pseudo('s1')], undefined, T0)
    expect(pending()).not.toBeNull()
    moduleRunsInternals.detach(board.session, board.owner)
    vi.advanceTimersByTime(SESSION_GRACE_MS)
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(messages()).toEqual([])
  })

  it('OPSEC — add-on (Sherlock) : un seul rappel pour toute l’exécution, contre-vérification comprise', async () => {
    bridge({ addons: true })
    const board = openBoard()
    board.run([pseudo('s1')], ['addon_sherlock'], T0)
    await flush()
    expect(pending()).not.toBeNull()
    expect(pending()!.context.addonName).toBe(addonById('sherlock')!.name)
    expect(pending()!.context.contacts).not.toBeNull()
    expect(board.session.queue).toEqual([])
    expect(addonsRun).not.toHaveBeenCalled()

    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(addonsRun).toHaveBeenCalledTimes(1)
    expect(addonsRun.mock.calls[0][0]).toMatchObject({ id: 'sherlock', target: 'alice', verify: true })
    const run = board.session.queue[0]
    expect(run.state).toBe('running')

    // Second passage (contre-vérification) : même exécution, AUCUN nouveau dialogue, même
    // si l'acceptation avait expiré entre-temps.
    useSettings.setState({ opsecNoticeAckAt: 0 })
    emit({ type: 'stage', runId: run.runId!, stage: 'verify', count: 12 })
    await flush()
    expect(run.stage).toBe('verify')
    expect(pending()).toBeNull()
    emit({ type: 'done', runId: run.runId!, report: emptyReport(run.runId!) })
    await flush()
    expect(pending()).toBeNull()
    expect(addonsRun).toHaveBeenCalledTimes(1)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('OPSEC — add-on « intrusive » (Holehe) : pas de dialogue de la fenêtre (sa confirmation native porte la ligne)', async () => {
    bridge({ addons: true })
    const board = openBoard()
    board.run([{ id: 'e1', entityType: 'email_address', target: 'alice@example.org' }], ['addon_holehe'], T0)
    await flush()
    expect(pending()).toBeNull()
    expect(addonsRun).toHaveBeenCalledTimes(1)
    expect(addonsRun.mock.calls[0][0]).toMatchObject({ id: 'holehe' })
    expect(useSettings.getState().opsecNoticeAckAt).toBe(0)
  })

  // ── L7 : groupes, recherche de pseudo complète, noms traduits ─────

  const DEVTO = mod('devto_profile', { domains: ['dev.to'], source: 'bundled' })
  const BLUESKY = mod('bluesky_profile', { targets: ['username', 'social'], domains: ['public.api.bsky.app'], source: 'bundled' })
  const MASTODON = mod('mastodon_profile', { targets: ['username', 'social'], domains: ['mastodon.social'], source: 'bundled' })
  /** Les 6 modules de D11, dans l'ordre de FULL_PSEUDO_SEARCH_SLUGS. */
  const FULL = [SITES, GITHUB, KEYBASE, DEVTO, BLUESKY, MASTODON]
  const frName = (slug: string): string => moduleDisplayName(slug, 'fr')
  /** Slugs que le menu passe à onRun pour la recherche complète (lot D : fullPseudoSearch). */
  const fullSearchSlugs = (entityType: string): string[] =>
    fullPseudoSearch(entityType, modulesForEntity(enabledModules(useModules.getState().modules, useSettings.getState().disabledModules), entityType))!.slugs

  it('L7 — recherche de pseudo complète : UNE recherche (kind username) avec les 6 modules, UN rappel, noms traduits', async () => {
    bridge()
    useModules.setState({ modules: FULL })
    const board = openBoard()
    const slugs = fullSearchSlugs('username')
    expect(slugs).toEqual([...FULL_PSEUDO_SEARCH_SLUGS])
    board.run([pseudo('s1')], slugs, T0)
    await flush()
    // UN dialogue pour les 6 modules (au plus 3 noms puis « +3 »), rien en file avant.
    expect(pending()!.context).toMatchObject({
      names: `${frName('username_sites')}, ${frName('github_profile')}, ${frName('keybase_profile')} +3`,
      count: 305
    })
    expect(board.session.queue).toEqual([])
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(pending()).toBeNull()
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup.mock.calls[0][0]).toMatchObject({ target: 'alice', kind: 'username', modules: [...FULL_PSEUDO_SEARCH_SLUGS] })
    // Pastille : les 6 noms de la table, dans la langue de l'interface.
    expect(board.session.queue[0].names).toEqual(FULL_PSEUDO_SEARCH_SLUGS.map(frName))
    expect(confirm).not.toHaveBeenCalled()

    // Elle contient username_sites : une seconde recherche explicite attend son tour ; un
    // module ordinaire passe.
    board.run([pseudo('s2', 'bob')], ['username_sites'], T0 + 1000)
    board.run([pseudo('s3', 'carol')], ['github_profile'], T0 + 1000)
    await flush()
    expect(pending()).toBeNull()
    expect(lookedUp()).toEqual([[...FULL_PSEUDO_SEARCH_SLUGS], ['github_profile']])
    expect(board.session.queue).toHaveLength(3)
    emit({ type: 'done', runId: board.session.queue[0].runId!, report: emptyReport('x') })
    await flush()
    expect(lookedUp()).toEqual([[...FULL_PSEUDO_SEARCH_SLUGS], ['github_profile'], ['username_sites']])
    // Aucun message sur le chemin commun (rapports vides : seulement le résumé de la fin).
    expect(messages().filter((m) => m === NONE || m === CANCELLED)).toEqual([])
  })

  it('L7 — recherche complète sur un alias : même recherche, kind username', async () => {
    bridge()
    useModules.setState({ modules: FULL })
    acknowledged(T0)
    const board = openBoard()
    board.run([{ id: 'a1', entityType: 'alias', target: 'alice' }], fullSearchSlugs('alias'), T0 + 1000)
    await flush()
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup.mock.calls[0][0]).toMatchObject({ kind: 'username', modules: [...FULL_PSEUDO_SEARCH_SLUGS] })
  })

  it('L7 — recherche complète : un module désactivé pendant le rappel est retiré du lancement', async () => {
    bridge()
    useModules.setState({ modules: FULL })
    const board = openBoard()
    board.run([pseudo('s1')], fullSearchSlugs('username'), T0)
    expect(pending()).not.toBeNull()
    useSettings.setState({ disabledModules: ['keybase_profile'] })
    useOpsecNotice.getState().answer(true, false, T0)
    await flush()
    expect(lookedUp()).toEqual([FULL_PSEUDO_SEARCH_SLUGS.filter((slug) => slug !== 'keybase_profile')])
    // Désactivé AVANT : le menu ne le propose plus (missing), le lancement non plus.
    expect(fullPseudoSearch('username', modulesForEntity(enabledModules(FULL, ['keybase_profile']), 'username'))!.missing).toEqual([
      'keybase_profile'
    ])
  })

  it('L7 — recherche complète sur plus de 5 fiches : UNE confirmation, nom de la recherche complète et somme des sites', async () => {
    bridge({ confirm: false })
    useModules.setState({ modules: FULL })
    const board = openBoard()
    board.run(pseudos(6), fullSearchSlugs('username'), T0)
    await flush()
    // Une seule question pour les 6 fiches de la recherche complète (pas une par module).
    expect(confirm).toHaveBeenCalledTimes(1)
    const text = String(confirm.mock.calls[0][0])
    // 300 (username_sites) + 1 par profil (GitHub, Keybase, DEV, Bluesky, Mastodon) = 305,
    // la même somme que l'infobulle du menu et le rappel OPSEC.
    expect(text).toBe(t('packs.menu.fullPseudoConfirm', { count: 6, sites: 305 }))
    expect(text).toContain('6 fiches')
    expect(text).toContain('305 sites')
    expect(text).not.toContain(`« ${frName('username_sites')} »`)
    // Refusée : rien ne part, le rappel OPSEC n'est pas montré.
    expect(board.session.queue).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
    expect(pending()).toBeNull()
    expect(messages()).toEqual([CANCELLED])

    // username_sites SEUL sur 6 fiches (les profils installés mais non demandés) : l'ancien
    // message, inchangé, avec les sites du seul username_sites.
    board.run(pseudos(6), ['username_sites'], T0)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(String(confirm.mock.calls[1][0])).toBe(
      t('modules.run.explicitOnlyConfirm', { name: frName('username_sites'), count: 6, sites: 300 })
    )
    expect(lookup).not.toHaveBeenCalled()
  })

  it('L7 — 3 pseudos en recherche complète + 3 personnes : deux questions, une par recherche', async () => {
    bridge({ confirm: true })
    useModules.setState({ modules: [...FULL, PERSON] })
    acknowledged(T0)
    const board = openBoard()
    const people: ModuleRunSeed[] = Array.from({ length: 3 }, (_, i) => ({
      id: `p${i}`,
      entityType: 'person',
      target: `Alice Martin ${i}`
    }))
    board.run([...pseudos(3), ...people], [...fullSearchSlugs('username'), 'person_name_search'], T0 + 1000)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(String(confirm.mock.calls[0][0])).toBe(t('packs.menu.fullPseudoConfirm', { count: 3, sites: 305 }))
    expect(String(confirm.mock.calls[1][0])).toBe(
      t('modules.run.explicitOnlyConfirm', { name: frName('person_name_search'), count: 3, sites: 9 })
    )
    // Acceptées : les 6 recherches sont en file.
    expect(board.session.queue).toHaveLength(6)
  })

  it('L7 — « Lancer le groupe » : ni add-on, ni module à demande explicite, une recherche par fiche', async () => {
    bridge({ addons: true })
    useModules.setState({ modules: [GITHUB, SITES, KEYBASE] })
    acknowledged(T0)
    const board = openBoard()
    const compatible = modulesForEntity(useModules.getState().modules, 'username')
    // Même si un slug d'add-on se glissait dans la liste des compatibles, il n'est jamais lancé.
    const slugs = packRunSlugs('pseudo', [...compatible, { slug: 'addon_sherlock' }])
    expect(slugs).toEqual(['github_profile', 'keybase_profile'])
    board.run([pseudo('s1'), pseudo('s2', 'bob')], slugs, T0 + 1000)
    await flush()
    expect(lookedUp()).toEqual([
      ['github_profile', 'keybase_profile'],
      ['github_profile', 'keybase_profile']
    ])
    expect(addonsRun).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect(messages()).toEqual([])
  })

  it('L7 — noms dans la langue de l’interface ; un module personnel au slug du catalogue garde son nom', async () => {
    bridge({ confirm: false })
    try {
      setLocale('en')
      useModules.setState({ modules: [GITHUB, SITES] })
      const board = openBoard()
      board.run([pseudo('s1')], ['github_profile'], T0)
      expect(pending()!.context.names).toBe(moduleDisplayName('github_profile', 'en'))
      useOpsecNotice.getState().answer(true, false, T0)
      await flush()
      expect(board.session.queue[0].names).toEqual([moduleDisplayName('github_profile', 'en')])
      // Confirmation de plus de 5 fiches : nom anglais de la table.
      board.run(pseudos(6), ['username_sites'], T0 + 1000)
      expect(String(confirm.mock.calls[0][0])).toContain(moduleDisplayName('username_sites', 'en'))

      // Module personnel (état de conflit) : jamais le nom de la table.
      useModules.setState({ modules: [mod('github_profile', { name: 'My GitHub', origin: 'user', source: 'personal' })] })
      useSettings.setState({ opsecNoticeAckAt: 0 })
      board.run([pseudo('s2', 'bob')], ['github_profile'], T0 + 2000)
      expect(pending()!.context.names).toBe('My GitHub')
      useOpsecNotice.getState().answer(true, false, T0 + 2000)
      await flush()
      expect(board.session.queue[board.session.queue.length - 1].names).toEqual(['My GitHub'])
    } finally {
      setLocale('fr')
    }
  })

  it('L7 — plafond de 500 résultats partagé par la recherche complète : username_sites (dernier) n’est pas coupé', () => {
    const at = '2026-12-09T10:00:00Z'
    const line = (slug: string, i: number, field: string, value: string) => ({
      site: `${slug}-${i}`,
      url: `https://${slug.replace(/_/g, '-')}.example/${i}`,
      field,
      value,
      confidence: 0.9,
      source: `${slug}@1.0.0`,
      fetched_at: at
    })
    const outcome = (slug: string, findings: unknown[]) => ({ slug, version: '1.0.0', status: 'ok', duration_s: 1, findings })
    const profile = (slug: string, count: number) =>
      outcome(slug, Array.from({ length: count }, (_, i) => line(slug, i, 'username', `alice${i}`)))
    // 151 sites trouvés : 2 lignes chacun (profil, catégorie) + 3 aperçus, puis la synthèse.
    const sites = outcome('username_sites', [
      ...Array.from({ length: 151 }, (_, i) => [
        line('username_sites', i, 'profile_url', `https://username-sites.example/${i}`),
        line('username_sites', i, 'site_category', 'social'),
        line('username_sites', i, 'profile_display_name', 'Alice'),
        line('username_sites', i, 'profile_bio', 'Bio'),
        line('username_sites', i, 'profile_image_url', `https://img.example/${i}.png`)
      ]).flat(),
      { site: 'username_sites', url: '', field: 'lookup_summary', value: '151 / 151', confidence: 0.5, source: '', fetched_at: at }
    ])
    // Ordre du moteur (slugs triés) ; profils au plus haut de ce qu'ils donnent d'habitude :
    // GitHub 15 champs + 20 comptes liés × 2, Keybase 5 + 20 preuves × 2.
    const report = (keybaseLines: number) =>
      parseLookupReport(
        JSON.stringify({
          target: { kind: 'username', value: 'alice' },
          run_id: 'r',
          duration_s: 60,
          outcomes: [
            profile('bluesky_profile', 25),
            profile('devto_profile', 10),
            profile('github_profile', 55),
            profile('keybase_profile', keybaseLines),
            profile('mastodon_profile', 20),
            sites
          ]
        })
      )!
    const usual = report(45)
    expect(usual.truncatedFindings).toBeUndefined()
    const kept = usual.outcomes.find((o) => o.slug === 'username_sites')!
    expect(kept.findings.filter((f) => f.field === 'profile_url')).toHaveLength(151)
    expect(kept.findings.some((f) => f.field === 'lookup_summary')).toBe(true)
    // Marge : 500 − (151 × 2 + 1) = 197 lignes pour les 5 profils. Au-delà (Keybase à 50
    // preuves = 105 lignes), la fin de username_sites est coupée, mais COMPTÉE (jamais en silence).
    expect(MODULE_LIMITS.maxFindingsPerRun - (151 * 2 + 1)).toBe(197)
    const extreme = report(105)
    expect(extreme.truncatedFindings).toBeGreaterThan(0)
    expect(extreme.outcomes.find((o) => o.slug === 'username_sites')!.truncated).toBe(extreme.truncatedFindings)
  })
})
