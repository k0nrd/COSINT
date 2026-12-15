/**
 * v2.0 (L7, plan §6.4) — noms traduits des modules et ligne de synthèse datée.
 *
 * Le lancement écrit sur le tableau le nom du module dans la langue de celui qui lance
 * (flow/useModuleRuns, table shared/moduleNames). En contrepartie :
 *  - la ligne « Synthèse — <module> » de la graine est reconnue dans toutes les langues du
 *    gabarit ET sous tous les noms du module (fr, en, pl, previousNames, slug) : une relance
 *    dans une autre langue, ou après un renommage, la MET À JOUR, jamais une seconde ligne ;
 *  - l'outil d'une fiche de résultats passé dans une autre langue n'est pas une modification
 *    (lib/resultLists : ni réécriture, ni pas d'annulation).
 *
 * Tests PURS. Rapports INVENTÉS (aucun vrai site, aucune requête).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap, readAllNodes } from '@/sync/model'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { moduleResultsToGraph, summaryLabelKeys } from '@/lib/moduleResults'
import { mergeResultList, type IncomingResults } from '@/lib/resultLists'
import type { LookupReport, ModuleFinding, ModuleInfo, ModuleKind } from '@shared/cosintModules'
import { moduleDisplayName, moduleNameKey, moduleNameVariants, type ModuleNameLang } from '@shared/moduleNames'
import type { BoardNodeData, EntityField, ModuleResultItem } from '@/types'
import { useModules } from '@/store/modules'
import { useToasts } from '@/store/toasts'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import { setLocale } from '@/i18n'

const LANGS: readonly ModuleNameLang[] = ['fr', 'en', 'pl']
const TEMPLATES = [fr, en, pl].map((dict) => dict['modules.field.lookupSummary'])
/** Gabarit rempli comme le ferait un pair (sans motif de remplacement). */
const fill = (template: string, name: string): string => template.split('{module}').join(name)
const SUMMARY_RE = /^(Synthèse|Summary|Podsumowanie) — /

beforeEach(() => setLocale('fr'))
afterEach(() => setLocale('fr'))

const AT = '2026-12-09T10:00:00Z'

/** Rapport d'un module réduit à sa ligne de synthèse datée (attribut de la cible → graine). */
function summaryReport(slug: string, kind: ModuleKind, value: string, stamp: string): LookupReport {
  const finding: ModuleFinding = {
    site: slug,
    url: '',
    field: 'lookup_summary',
    value: `2026-12-09 ${stamp} UTC — ${value}`,
    confidence: 0.5,
    source: `${slug}@1.0.0`,
    fetchedAt: AT
  }
  return {
    target: { kind, value },
    runId: 'run-l7',
    durationS: 1,
    totalFindings: 1,
    outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings: [finding] }]
  }
}

const textField = (id: string, label: string, value: string): EntityField => ({
  id,
  label,
  kind: 'text',
  value,
  updatedBy: 'a',
  updatedAt: 1
})

const seedWith = (entityType: string, title: string, fields: EntityField[]): BoardNodeData =>
  makeEntityNode({ entityType, x: 0, y: 0, title, fields }, 'alice')

// ——— summaryLabelKeys ———

describe('summaryLabelKeys : tous les gabarits × tous les noms du module', () => {
  it('chaque traduction du gabarit × chaque variante du slug (dont le slug et le libellé courant)', () => {
    const current = 'Libellé courant inventé'
    const keys = summaryLabelKeys('email_footprint', current)
    const names = moduleNameVariants('email_footprint', current)
    expect(names).toContain('email_footprint')
    expect(names).toContain(current)
    for (const template of TEMPLATES) {
      for (const name of names) expect(keys.has(moduleNameKey(fill(template, name))), `${template} / ${name}`).toBe(true)
    }
  })

  it('anciens noms (previousNames) et apostrophe droite ou typographique', () => {
    const keys = summaryLabelKeys('rdap_ip', moduleDisplayName('rdap_ip', 'fr'))
    expect(keys.has(moduleNameKey("Synthèse — RDAP — titulaire d'une adresse IP"))).toBe(true)
    expect(keys.has(moduleNameKey('Synthèse — RDAP — titulaire d’une adresse IP'))).toBe(true)
    const footprint = summaryLabelKeys('domain_footprint', moduleDisplayName('domain_footprint', 'en'))
    expect(footprint.has(moduleNameKey('Synthèse — Domain footprint (subdomains, Microsoft 365, archived files)'))).toBe(true)
  })

  it('ni le nom d’un autre module ni un champ de l’utilisateur', () => {
    const keys = summaryLabelKeys('email_footprint', moduleDisplayName('email_footprint', 'fr'))
    expect(keys.has(moduleNameKey(`Synthèse — ${moduleDisplayName('username_sites', 'fr')}`))).toBe(false)
    expect(keys.has(moduleNameKey('Synthèse — notes'))).toBe(false)
    expect(keys.has(moduleNameKey(moduleDisplayName('email_footprint', 'fr')))).toBe(false)
  })

  it('un nom contenant « $& » ou « $’ » reste tel quel', () => {
    const keys = summaryLabelKeys('mon_module', "Mon $& module $'")
    expect(keys.has(moduleNameKey("Synthèse — Mon $& module $'"))).toBe(true)
  })
})

// ——— addSeedSummary (via moduleResultsToGraph) ———

describe('ligne de synthèse : relance dans une autre langue ou après un renommage', () => {
  it('écrite dans chaque langue × sous chaque nom d’email_footprint : relancée en fr, en, pl → mise à jour', () => {
    const variants = moduleNameVariants('email_footprint')
    expect(variants.length).toBeGreaterThanOrEqual(4)
    for (const template of TEMPLATES) {
      for (const variant of variants) {
        const label = fill(template, variant)
        const seed = seedWith('email_address', 'alice@example.org', [textField('sum', label, 'ancienne')])
        for (const lang of LANGS) {
          setLocale(lang)
          const plan = moduleResultsToGraph(seed, summaryReport('email_footprint', 'email', 'trouvé', '11:00'), [seed], 'bob', {
            moduleNames: { email_footprint: moduleDisplayName('email_footprint', lang) }
          })
          expect(plan.summaryUpdates, `${label} / ${lang}`).toEqual([
            { slug: 'email_footprint', fieldId: 'sum', label, value: '2026-12-09 11:00 UTC — trouvé' }
          ])
        }
      }
    }
  })

  it('renommage (RC-14) : « Synthèse — Domain footprint (…) » du manifeste reconnu en fr, en et pl', () => {
    const old = 'Synthèse — Domain footprint (subdomains, Microsoft 365, archived files)'
    const seed = seedWith('domain_name', 'example.org', [textField('sum', old, 'ancienne')])
    for (const lang of LANGS) {
      setLocale(lang)
      const plan = moduleResultsToGraph(seed, summaryReport('domain_footprint', 'domain', 'example.org', '12:00'), [seed], 'bob', {
        moduleNames: { domain_footprint: moduleDisplayName('domain_footprint', lang) }
      })
      expect(plan.summaryUpdates.map((u) => [u.fieldId, u.label])).toEqual([['sum', old]])
    }
  })

  it('même valeur : rien à écrire ; espaces repliés et apostrophes reconnus', () => {
    const value = '2026-12-09 12:00 UTC — example.org'
    const label = '  Summary —   RDAP — titulaire d\'une adresse IP '
    const seed = seedWith('ip', '192.0.2.1', [textField('sum', label, value)])
    setLocale('pl')
    const plan = moduleResultsToGraph(seed, summaryReport('rdap_ip', 'domain', 'example.org', '12:00'), [seed], 'bob', {
      moduleNames: { rdap_ip: moduleDisplayName('rdap_ip', 'pl') }
    })
    expect(plan.summaryUpdates).toEqual([])
  })

  it('autre module, champ de l’utilisateur : une NOUVELLE ligne, au nom et dans la langue courants', () => {
    const seed = seedWith('email_address', 'alice@example.org', [
      textField('other', `Synthèse — ${moduleDisplayName('gravatar_profile', 'fr')}`, 'x'),
      textField('notes', 'Synthèse — notes', 'y')
    ])
    setLocale('en')
    const name = moduleDisplayName('email_footprint', 'en')
    const plan = moduleResultsToGraph(seed, summaryReport('email_footprint', 'email', 'trouvé', '13:00'), [seed], 'bob', {
      moduleNames: { email_footprint: name }
    })
    expect(plan.summaryUpdates).toEqual([
      { slug: 'email_footprint', fieldId: null, label: `Summary — ${name}`, value: '2026-12-09 13:00 UTC — trouvé' }
    ])
  })

  it('libellé créé : un nom contenant « $& » n’est pas interprété', () => {
    const seed = seedWith('username', 'alice', [])
    const plan = moduleResultsToGraph(seed, summaryReport('mon_module', 'username', 'alice', '14:00'), [seed], 'bob', {
      moduleNames: { mon_module: 'Mon $& module' }
    })
    expect(plan.summaryUpdates.map((u) => u.label)).toEqual(['Synthèse — Mon $& module'])
  })
})

// ——— Bout en bout : applyReport, store des modules renseigné ———

function mod(slug: string, extra: Partial<ModuleInfo> = {}): ModuleInfo {
  return {
    slug,
    name: slug,
    version: '1.0.0',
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

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], { trackedOrigins: new Set([localOrigin]), captureTimeout: 10_000 })
  return { doc, localOrigin, undo, boardId: 'board-l7' } as unknown as BoardHandle
}
const owner = (handle: BoardHandle): ModuleRunsOwner => ({
  options: { current: { handle, author: 'bob', canEdit: true, getNodes: () => [], getEdges: () => [], onResults: () => {} } },
  setRuns: () => {}
})
const runOf = (seedId: string, slug: string, kind: ModuleKind, target: string): ModuleRunInternal => ({
  key: `k-${Math.random()}`,
  runId: null,
  seedId,
  target,
  kind,
  slugs: [slug],
  names: [slug],
  state: 'queued',
  addon: null,
  progress: null,
  cancelled: false,
  addonEntry: null,
  fromFile: false
})

const HANDLE = 'god'
const SITES = 'username_sites'
/** `count` comptes trouvés par username_sites, puis sa synthèse datée (heure `stamp`). */
function sitesReport(count: number, stamp: string): LookupReport {
  const findings: ModuleFinding[] = []
  for (let i = 1; i <= count; i++) {
    const url = `https://site${i}.example/${HANDLE}`
    for (const [field, value] of [
      ['profile_url', url],
      ['site_category', 'social']
    ] as const) {
      findings.push({ site: `Site ${i}`, url, field, value, confidence: 0.7, source: `${SITES}@1.1.0`, fetchedAt: AT, verification: 'confirmed' })
    }
  }
  findings.push({
    site: SITES,
    url: '',
    field: 'lookup_summary',
    value: `2026-12-09 ${stamp} UTC — 151 sites vérifiés · ${count} trouvés`,
    confidence: 0.5,
    source: `${SITES}@1.1.0`,
    fetchedAt: AT
  })
  return {
    target: { kind: 'username', value: HANDLE },
    runId: 'run-l7',
    durationS: 2,
    totalFindings: findings.length,
    outcomes: [{ slug: SITES, version: '1.1.0', status: 'ok', durationS: 2, error: null, blockedReason: null, findings }]
  }
}

describe('bout en bout (applyReport) : une seule ligne de synthèse, une fiche de résultats non réécrite', () => {
  afterEach(() => {
    useModules.setState({ modules: [] })
    useToasts.setState({ toasts: [] })
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const start = (entityType: string, title: string, fields: EntityField[] = []): { handle: BoardHandle; seed: BoardNodeData } => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) })
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType, x: 100, y: 100, title, fields }, 'bob')
    createGraph(handle, [seed], [])
    handle.undo.clear()
    return { handle, seed }
  }
  const fieldsOf = (handle: BoardHandle, seedId: string): Array<[string, string]> =>
    readAllNodes(handle.doc).find((node) => node.id === seedId)!.fields.map((f) => [f.label, f.value])

  it('username_sites relancé en fr, puis en, puis pl : UN champ « Synthèse — … », libellé du premier gardé', () => {
    // Module livré : nom du manifeste = nom français de la table.
    useModules.setState({ modules: [mod(SITES, { name: 'Recherche de pseudo multi-sites', source: 'bundled' })] })
    const { handle, seed } = start('username', HANDLE)
    const stamps: Array<[ModuleNameLang, string]> = [
      ['fr', '10:00'],
      ['en', '11:00'],
      ['pl', '12:00']
    ]
    for (const [lang, stamp] of stamps) {
      setLocale(lang)
      // 3 comptes : sous le seuil de regroupement, la synthèse va bien sur la graine.
      moduleRunsInternals.applyReport(owner(handle), runOf(seed.id, SITES, 'username', HANDLE), sitesReport(3, stamp))
    }
    const summaries = fieldsOf(handle, seed.id).filter(([label]) => SUMMARY_RE.test(label))
    expect(summaries).toEqual([
      [`Synthèse — ${moduleDisplayName(SITES, 'fr')}`, '2026-12-09 12:00 UTC — 151 sites vérifiés · 3 trouvés']
    ])
  })

  it('domain_footprint (Market) : ligne écrite sous l’ancien nom du manifeste, relancée en en puis pl → UNE ligne', () => {
    const manifest = 'Domain footprint (subdomains, Microsoft 365, archived files)'
    useModules.setState({
      modules: [mod('domain_footprint', { name: manifest, kind: 'domain', targets: ['domain'], origin: 'user', source: 'market' })]
    })
    const { handle, seed } = start('domain_name', 'example.org', [textField('sum', `Synthèse — ${manifest}`, 'avant L7')])
    for (const [lang, stamp] of [
      ['en', '11:00'],
      ['pl', '12:00']
    ] as Array<[ModuleNameLang, string]>) {
      setLocale(lang)
      moduleRunsInternals.applyReport(
        owner(handle),
        runOf(seed.id, 'domain_footprint', 'domain', 'example.org'),
        summaryReport('domain_footprint', 'domain', 'example.org', stamp)
      )
    }
    expect(fieldsOf(handle, seed.id).filter(([label]) => SUMMARY_RE.test(label))).toEqual([
      [`Synthèse — ${manifest}`, '2026-12-09 12:00 UTC — example.org']
    ])
  })

  it('fiche de résultats : relance identique dans une autre langue → rien d’écrit ; vraie modification → outil à jour', () => {
    useModules.setState({ modules: [mod(SITES, { name: 'Recherche de pseudo multi-sites', source: 'bundled' })] })
    const { handle, seed } = start('username', HANDLE)
    // 9 comptes : au-delà du seuil, ils vont dans UNE fiche de résultats.
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id, SITES, 'username', HANDLE), sitesReport(9, '10:00'))
    const card = (): BoardNodeData => {
      const cards = readAllNodes(handle.doc).filter((node) => node.results)
      expect(cards).toHaveLength(1)
      return cards[0]
    }
    expect(card().results!.tool).toBe(moduleDisplayName(SITES, 'fr'))
    const steps = handle.undo.undoStack.length

    setLocale('en')
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id, SITES, 'username', HANDLE), sitesReport(9, '10:00'))
    expect(handle.undo.undoStack.length).toBe(steps)
    expect(card().results!.tool).toBe(moduleDisplayName(SITES, 'fr'))

    // Un compte de plus, en polonais : la liste change, l'outil suit la langue de la relance.
    setLocale('pl')
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id, SITES, 'username', HANDLE), sitesReport(10, '10:00'))
    expect(handle.undo.undoStack.length).toBe(steps + 1)
    expect(card().results!.tool).toBe(moduleDisplayName(SITES, 'pl'))
    expect(card().results!.items).toHaveLength(10)
  })
})

// ——— mergeResultList : l'outil d'un même module dans une autre langue ———

describe('mergeResultList : changement d’outil entre deux noms du même module', () => {
  const item = (i: number): ModuleResultItem => ({
    id: `i${i}`,
    type: 'account_profile',
    title: `https://site${i}.example/god`,
    site: `Site ${i}`,
    url: `https://site${i}.example/god`,
    confidence: 70
  })
  const incoming = (slug: string, tool: string, count = 2): IncomingResults => ({
    slug,
    tool,
    seedId: 'seed',
    type: 'account_profile',
    items: Array.from({ length: count }, (_, i) => item(i + 1)),
    truncated: 0,
    partial: false,
    target: 'god'
  })

  it('fr → en → pl → ancien nom du manifeste → slug : jamais une modification', () => {
    const first = mergeResultList(null, incoming('github_profile', moduleDisplayName('github_profile', 'fr')), 1)
    expect(first.changed).toBe(true)
    for (const tool of [
      moduleDisplayName('github_profile', 'en'),
      moduleDisplayName('github_profile', 'pl'),
      'GitHub Public User Profile',
      'github_profile'
    ]) {
      const merge = mergeResultList(first.list, incoming('github_profile', tool), 2)
      expect(merge.changed, tool).toBe(false)
      expect(merge.list.tool).toBe(moduleDisplayName('github_profile', 'fr'))
      expect(merge.list.updatedAt).toBe(1)
    }
  })

  it('outil stocké sous le slug brut (module absent du store) : la relance identique sous le vrai nom le corrige', () => {
    // Sans cible : le titre automatique porte le nom de l'outil (« <outil> — N comptes »).
    const untargeted = (tool: string): IncomingResults => ({ ...incoming('github_profile', tool), target: '' })
    const first = mergeResultList(null, untargeted('github_profile'), 1)
    expect(first.list.tool).toBe('github_profile')
    expect(first.list.autoTitle).toContain('github_profile')
    const real = moduleDisplayName('github_profile', 'fr')
    const next = mergeResultList(first.list, untargeted(real), 2)
    expect(next.changed).toBe(true)
    expect(next.added).toBe(0)
    expect(next.list.tool).toBe(real)
    expect(next.list.autoTitle).not.toBe(first.list.autoTitle)
    expect(next.list.autoTitle).toContain(real)
    expect(next.list.updatedAt).toBe(2)
    // Une fois corrigé, la relance sous le slug ne le remet pas en arrière.
    const back = mergeResultList(next.list, untargeted('github_profile'), 3)
    expect(back.changed).toBe(false)
    expect(back.list.tool).toBe(real)
    // Slug brut des deux côtés : rien ne change.
    expect(mergeResultList(first.list, untargeted('github_profile'), 4).changed).toBe(false)
  })

  it('un autre nom (module personnel, autre module, add-on) reste une modification', () => {
    const first = mergeResultList(null, incoming('github_profile', moduleDisplayName('github_profile', 'fr')), 1)
    expect(mergeResultList(first.list, incoming('github_profile', 'Mon GitHub'), 2).changed).toBe(true)
    expect(mergeResultList(first.list, incoming('github_profile', moduleDisplayName('keybase_profile', 'fr')), 2).changed).toBe(true)
    const addon = mergeResultList(null, incoming('addon_sherlock', 'Sherlock'), 1)
    const renamed = mergeResultList(addon.list, incoming('addon_sherlock', 'Sherlock 2'), 2)
    expect(renamed.changed).toBe(true)
    expect(renamed.list.tool).toBe('Sherlock 2')
  })

  it('vraie modification dans une autre langue : l’outil et le titre automatique suivent', () => {
    const first = mergeResultList(null, incoming('github_profile', moduleDisplayName('github_profile', 'fr')), 1)
    const next = mergeResultList(first.list, incoming('github_profile', moduleDisplayName('github_profile', 'en'), 3), 2)
    expect(next.changed).toBe(true)
    expect(next.added).toBe(1)
    expect(next.list.tool).toBe(moduleDisplayName('github_profile', 'en'))
    expect(next.list.autoTitle).not.toBe(first.list.autoTitle)
  })
})
