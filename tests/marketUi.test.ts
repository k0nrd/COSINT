/**
 * Market — fonctions pures de la fenêtre (components/modules/market/marketUi) :
 * fiches unifiées add-ons + modules, recherche, filtres, tri, compteurs, plan d'action
 * de chaque état, états d'écran exigés (premier chargement, catalogue illisible,
 * recherche vide, Python non prêt, mode 100 % local, visiteur, mise à jour, modifié,
 * personnel, opération en cours, réponses « busy » / « declined » / « cancelled »),
 * bouton d'import, onglets, contrôle d'un module (refus, « Vérifier », identifiant en
 * double), bandeau d'environnement, et complétude des traductions des clés du Market.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, type AddonInfo } from '@shared/addonCatalog'
import { MODULE_KINDS, type ModuleInfo } from '@shared/cosintModules'
import { MARKET_ERROR_CODES, type MarketModuleItem, type MarketModuleState } from '@shared/moduleMarket'
import {
  MARKET_QUERY_MAX,
  MARKET_STATE_FILTERS,
  MARKET_TABS,
  buildMarketCards,
  entityTypeName,
  filterMarketItems,
  hasActiveFilters,
  isSilentMarketError,
  marketActionKey,
  marketCardLabel,
  marketCardSummary,
  marketCounts,
  marketErrorMessage,
  marketImportPlan,
  marketImportToast,
  marketItemId,
  marketItemPlan,
  marketLang,
  marketOpToast,
  marketScreen,
  marketStateKey,
  marketStateLabel,
  marketVersionLine,
  matchesStateFilter,
  normalizeQuery,
  repoAuthor,
  searchMarketItems,
  sortMarketItems,
  type MarketAction,
  type MarketContext,
  type MarketFilters,
  type MarketItem,
  marketBusyFocusTarget,
  marketCanOpenFolder,
  marketEnvNotice,
  marketModuleReview,
  marketTabForKey,
  marketTabKey
} from '@/components/modules/market/marketUi'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MarketDetails, marketDomainsMore, marketShowsOpsecLine } from '@/components/modules/market/MarketDetails'
import {
  MODULE_BUDGET_SECONDS,
  addonMenuTitle,
  menuAllSlugs,
  moduleMenuHint,
  moduleMenuTitle,
  moduleShowsOpsecLine,
  moduleSiteCount
} from '@/components/modules/ModulesMenuSection'
import { SHORTCUT_ACTIONS } from '@/lib/shortcuts'
import { setLocale, t, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

setLocale('fr')

function addon(id: string, extra: Partial<AddonInfo> = {}): AddonInfo {
  const entry = addonById(id)!
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    version: entry.version,
    installedVersion: null,
    repo: entry.repo,
    license: entry.license,
    risk: entry.risk,
    input: entry.input,
    inputs: [...entry.inputs],
    installType: entry.install.type,
    contacts: entry.contacts,
    notice: entry.notice,
    approxSizeMb: entry.approxSizeMb,
    unmaintained: entry.unmaintained === true,
    state: 'absent',
    sizeBytes: null,
    consent: false,
    installing: false,
    running: false,
    problem: null,
    ...extra
  }
}

function mod(slug: string, extra: Partial<MarketModuleItem> = {}): MarketModuleItem {
  return {
    slug,
    source: 'market',
    state: 'available',
    name: { fr: `Nom ${slug}`, en: `Name ${slug}` },
    description: { fr: `Description de ${slug}`, en: `Description of ${slug}` },
    notice: { fr: 'Notice.', en: 'Notice.' },
    version: null,
    catalogVersion: '1.0.0',
    kind: 'domain',
    targets: ['domain'],
    entityTypes: [],
    domains: ['example.org'],
    author: 'COSINT',
    license: 'MIT',
    bytes: 4096,
    integrity: null,
    removable: false,
    ...extra
  }
}

const installed = (slug: string, extra: Partial<MarketModuleItem> = {}): MarketModuleItem =>
  mod(slug, { state: 'installed', version: '1.0.0', integrity: 'verified', removable: true, ...extra })
const included = (slug: string, extra: Partial<MarketModuleItem> = {}): MarketModuleItem =>
  mod(slug, { source: 'bundled', state: 'included', version: '0.3.0', catalogVersion: null, notice: null, bytes: null, ...extra })
const personal = (slug: string, extra: Partial<MarketModuleItem> = {}): MarketModuleItem =>
  mod(slug, {
    source: 'personal',
    state: 'personal',
    version: '0.1.0',
    catalogVersion: null,
    notice: null,
    bytes: null,
    removable: true,
    ...extra
  })

function cards(input: {
  addons?: AddonInfo[]
  modules?: MarketModuleItem[]
  disabledModules?: string[]
  busySlug?: string | null
  installingAddons?: string[]
  locale?: 'fr' | 'en' | 'pl'
  moduleInfos?: ModuleInfo[]
}): MarketItem[] {
  return buildMarketCards({
    addons: input.addons ?? [],
    modules: input.modules ?? [],
    disabledModules: input.disabledModules ?? [],
    busySlug: input.busySlug ?? null,
    installingAddons: input.installingAddons ?? [],
    locale: input.locale ?? 'fr',
    moduleInfos: input.moduleInfos
  })
}

const card = (module: MarketModuleItem, busySlug: string | null = null): MarketItem => cards({ modules: [module], busySlug })[0]
const addonCard = (info: AddonInfo, installingAddons: string[] = []): MarketItem => cards({ addons: [info], installingAddons })[0]

const CTX: MarketContext = { networkLocal: false, pythonReady: true, canEdit: true, busySlug: null, importing: false }
const NO_FILTER: MarketFilters = { segment: 'all', kindFilter: null, stateFilter: null }

// ─────────────────────────────────────────────────────────────────────

describe('traductions du Market', () => {
  const dicts = [fr, en, pl] as Array<Record<string, string>>
  const marketKeys = (d: Record<string, string>): string[] =>
    Object.keys(d).filter((k) => k.startsWith('modules.market.') || k === 'toolbar.market' || k === 'shortcut.openMarket').sort()

  it('même jeu de clés du Market en fr, en et pl, jamais vide', () => {
    expect(marketKeys(fr).length).toBeGreaterThan(80)
    expect(marketKeys(en)).toEqual(marketKeys(fr))
    expect(marketKeys(pl)).toEqual(marketKeys(fr))
    for (const dict of dicts) for (const key of marketKeys(fr)) expect(dict[key].trim().length, key).toBeGreaterThan(0)
  })

  it('un texte par code d’erreur, par état, par segment, par tri et par indication', () => {
    const required = [
      'toolbar.market',
      'shortcut.openMarket',
      'modules.market.title',
      'modules.market.tab.catalogue',
      'modules.market.flag.duplicate',
      'modules.market.browse',
      'modules.market.appliesTo',
      'modules.market.working',
      ...MARKET_ERROR_CODES.map((code) => `modules.market.error.${code}`),
      ...MARKET_STATE_FILTERS.map((state) => marketStateKey(state)),
      ...['all', 'addon', 'module'].map((s) => `modules.market.segment.${s}`),
      ...['relevance', 'name', 'state'].map((s) => `modules.market.sort.${s}`),
      // T-0033 : « localMode2 » remplace « localMode » (nom polonais du mode « W pełni lokalny »).
      ...['localMode2', 'envNeeded', 'noPython', 'modified', 'personal', 'conflict', 'notRemovable'].map(
        (h) => `modules.market.hint.${h}`
      ),
      'modules.market.blocked.envImport',
      'modules.market.blocked.readOnly',
      ...['filtered', 'updates', 'personal'].map((e) => `modules.market.empty.${e}`)
    ]
    for (const key of required) for (const dict of dicts) expect(Object.hasOwn(dict, key), key).toBe(true)
  })

  it('aucune clé abandonnée par le plan n’est restée (confirmations en ligne, anciens codes)', () => {
    for (const key of [
      // Panneau Modules supprimé : son bouton, son onglet, son raccourci, « Lancer sur… ».
      'toolbar.modules',
      'shortcut.toggleModules',
      'modules.title',
      'modules.tab.list',
      'modules.tab.addons',
      'modules.list.summary',
      'modules.list.attention',
      'modules.quick.title',
      'modules.quick.run',
      'modules.quick.noBoard',
      'modules.market.open',
      'modules.market.action.openPanel',
      'modules.market.confirm.uninstall',
      'modules.market.confirm.delete',
      'modules.market.error.unknown',
      'modules.market.error.slug-taken',
      'modules.market.error.failed'
    ]) {
      for (const dict of dicts) expect(Object.hasOwn(dict, key), key).toBe(false)
    }
  })

  it('les paramètres {…} sont conservés dans chaque traduction', () => {
    const params = (s: string): string[] => (s.match(/\{[a-z]+\}/g) ?? []).sort()
    for (const key of marketKeys(fr)) {
      const ref = params(fr[key as MessageKey])
      expect(params(en[key as MessageKey]), key).toEqual(ref)
      expect(params(pl[key as MessageKey]), key).toEqual(ref)
    }
  })

  it('français : apostrophe typographique, jamais d’adresse', () => {
    for (const key of marketKeys(fr)) {
      expect(fr[key as MessageKey], key).not.toContain("'")
      for (const dict of dicts) expect(dict[key], key).not.toContain('@')
    }
  })

  it('libellés résolus et raccourci « Ouvrir le Market » sans combinaison par défaut', () => {
    expect(marketErrorMessage('busy')).toBe(fr['modules.market.error.busy'])
    for (const code of MARKET_ERROR_CODES) expect(marketErrorMessage(code)).not.toContain('modules.')
    // Identifiant de l'ancien panneau Modules, conservé pour les réglages enregistrés.
    const action = SHORTCUT_ACTIONS.find((a) => a.id === 'toggleModules')
    expect(action).toMatchObject({ category: 'view', labelKey: 'shortcut.openMarket', defaultBinding: null })
    expect(SHORTCUT_ACTIONS.filter((a) => a.labelKey === 'shortcut.openMarket')).toHaveLength(1)
    expect(t(action!.labelKey)).toBe('Ouvrir le Market')
  })
})

describe('buildMarketCards : add-ons et modules réunis', () => {
  it('identifiants uniques et préfixés ; exactement un de addon / module', () => {
    const items = cards({
      addons: [addon('sherlock'), addon('holehe')],
      modules: [mod('rdap_ip'), included('dns_records'), personal('mon_module'), mod('rdap_ip')]
    })
    expect(items.map((i) => i.id)).toEqual([
      'addon:sherlock',
      'addon:holehe',
      'module:rdap_ip',
      'module:dns_records',
      'module:mon_module'
    ])
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length)
    for (const item of items) expect((item.addon === null) !== (item.module === null)).toBe(true)
    expect(marketItemId('module', 'rdap_ip')).toBe('module:rdap_ip')
  })

  it('états des add-ons : absent → disponible, outdated → mise à jour, broken → à réparer', () => {
    expect(addonCard(addon('sherlock')).state).toBe('available')
    expect(addonCard(addon('sherlock', { state: 'installed', installedVersion: '1' })).state).toBe('installed')
    expect(addonCard(addon('sherlock', { state: 'outdated' })).state).toBe('update')
    expect(addonCard(addon('sherlock', { state: 'broken' })).state).toBe('broken')
  })

  it('add-on : résumé = ce qu’il contacte, types acceptés, auteur tiré du dépôt', () => {
    const item = addonCard(addon('sherlock'))
    expect(item.kind).toBe('addon')
    expect(item.summary.length).toBeGreaterThan(0)
    expect(item.dataTypes).toEqual(addonById('sherlock')!.inputs)
    expect(item.author).toBe(repoAuthor(addonById('sherlock')!.repo))
    expect(item.enabled).toBeNull()
    expect(repoAuthor('https://github.com/sherlock-project/sherlock')).toBe('sherlock-project')
    expect(repoAuthor('https://exiftool.org')).toBeNull()
    expect(repoAuthor('https://example.org/downloads/outil')).toBeNull()
    expect(repoAuthor(null)).toBeNull()
  })

  it('add-on occupé : installation vue par le main OU lancée depuis ce poste', () => {
    expect(addonCard(addon('holehe', { installing: true })).busy).toBe(true)
    expect(addonCard(addon('holehe'), ['holehe']).busy).toBe(true)
    expect(addonCard(addon('holehe')).busy).toBe(false)
  })

  it('module : texte dans la langue de l’interface (polonais absent → anglais)', () => {
    // Module du Market (source « market ») : le nom vient de l'index, jamais de la table des
    // noms (src/shared/moduleNames.ts) — même sur un vrai slug, le nom fictif est gardé.
    const module = mod('rdap_ip', { name: { fr: 'Titulaire IP', en: 'IP holder' } })
    expect(cards({ modules: [module], locale: 'fr' })[0].name).toBe('Titulaire IP')
    expect(cards({ modules: [module], locale: 'en' })[0].name).toBe('IP holder')
    expect(cards({ modules: [module], locale: 'pl' })[0].name).toBe('IP holder')
    expect(marketLang('pl')).toBe('pl')
  })

  it('v2.0 (L7) : module LIVRÉ → nom traduit de la table ; slug hors table → nom du manifeste', () => {
    const bundled = included('dns_records', { name: { fr: 'DNS Records (manifeste)', en: 'DNS Records (manifeste)' } })
    expect(cards({ modules: [bundled], locale: 'fr' })[0].name).toBe('Enregistrements DNS (Google Public DNS)')
    expect(cards({ modules: [bundled], locale: 'en' })[0].name).toBe('DNS records (Google Public DNS)')
    expect(cards({ modules: [bundled], locale: 'pl' })[0].name).toBe('Rekordy DNS (Google Public DNS)')
    expect(card(included('zeta', { name: { fr: 'Zeta', en: 'Zeta' } })).name).toBe('Zeta')
    // Module personnel portant le slug d'un module livré : toujours son propre nom.
    expect(card(personal('dns_records', { name: { fr: 'Mon DNS', en: 'Mon DNS' } })).name).toBe('Mon DNS')
  })

  it('module : activé d’après les préférences ; sans objet tant qu’il n’est pas installé', () => {
    const items = cards({ modules: [mod('rdap_ip'), installed('gleif_lei'), included('dns_records')], disabledModules: ['dns_records'] })
    expect(items.map((i) => i.enabled)).toEqual([null, true, false])
  })

  it('module personnel listé sans Python : nom = identifiant, aucun type, aucun plantage', () => {
    const item = card(personal('mon_module', { name: { fr: 'mon_module', en: 'mon_module' }, description: { fr: '', en: '' }, kind: null, targets: [], domains: [], author: null, license: null, version: null }))
    expect(item.name).toBe('mon_module')
    expect(item.summary).toBe('')
    expect(item.dataTypes).toEqual([])
    expect(marketVersionLine(item)).toBeNull()
  })

  it('opération en cours : seule la fiche de ce module est occupée', () => {
    const items = cards({ modules: [installed('rdap_ip'), installed('gleif_lei')], busySlug: 'rdap_ip' })
    expect(items.map((i) => i.busy)).toEqual([true, false])
  })

  it('version proposée : celle du catalogue, jamais le marqueur de conflit d’un module personnel', () => {
    expect(card(mod('rdap_ip')).catalogVersion).toBe('1.0.0')
    expect(card(personal('rdap_ip', { catalogVersion: '1.0.0' })).catalogVersion).toBeNull()
  })

  it('aucune fiche ne contient d’adresse quand l’auteur est un nom', () => {
    const items = cards({ addons: [addon('sherlock')], modules: [mod('rdap_ip'), included('dns_records')] })
    for (const item of items) expect(JSON.stringify([item.name, item.summary, item.author, item.domains])).not.toContain('@')
  })
})

describe('recherche', () => {
  const items = cards({
    addons: [addon('sherlock')],
    modules: [
      mod('rdap_ip', { name: { fr: 'Titulaire d’une adresse IP', en: 'IP holder' }, domains: ['rdap.org', 'dns.google'] }),
      mod('fr_company_registry', {
        name: { fr: 'Annuaire des entreprises', en: 'French company registry' },
        description: { fr: 'Sociétés françaises : dénomination, siège.', en: 'French companies.' },
        kind: 'meta',
        targets: ['meta'],
        domains: ['recherche-entreprises.api.gouv.fr']
      })
    ]
  })
  const ids = (query: string): string[] => searchMarketItems(items, query).map((i) => i.slug)

  it('recherche vide = toute la liste (copie)', () => {
    const all = searchMarketItems(items, '   ')
    expect(all).toEqual(items)
    expect(all).not.toBe(items)
  })

  it('insensible à la casse et aux accents', () => {
    expect(ids('SOCIETES')).toEqual(['fr_company_registry'])
    expect(ids('dénomination')).toEqual(['fr_company_registry'])
    expect(normalizeQuery('  Étoile   FILANTE ')).toBe('etoile filante')
  })

  it('tous les mots doivent correspondre ; nom, identifiant, description, domaine, type de donnée', () => {
    expect(ids('annuaire entreprises')).toEqual(['fr_company_registry'])
    expect(ids('annuaire rdap')).toEqual([])
    expect(ids('rdap_ip')).toEqual(['rdap_ip'])
    expect(ids('dns.google')).toEqual(['rdap_ip'])
    expect(ids('gouv.fr')).toEqual(['fr_company_registry'])
    expect(ids(fr['modules.kind.meta'])).toContain('fr_company_registry')
    expect(ids('sherlock')).toEqual(['sherlock'])
  })

  it('recherche trop longue : tronquée, jamais d’erreur', () => {
    expect(normalizeQuery('a'.repeat(500)).length).toBe(MARKET_QUERY_MAX)
    expect(searchMarketItems(items, 'z'.repeat(5000))).toEqual([])
    expect(normalizeQuery(42 as unknown as string)).toBe('')
  })
})

describe('filtres et compteurs', () => {
  const items = cards({
    addons: [addon('sherlock'), addon('holehe', { state: 'outdated' }), addon('subfinder', { state: 'broken' })],
    modules: [
      mod('rdap_ip'),
      installed('ipwhois_geo'),
      installed('gleif_lei', { state: 'update', catalogVersion: '1.1.0', kind: 'meta', targets: ['meta'] }),
      installed('btc_address', { state: 'modified', integrity: 'modified', kind: 'meta', targets: ['meta'] }),
      included('dns_records'),
      personal('mon_module', { kind: 'username', targets: ['username'] })
    ]
  })
  const slugs = (filters: Partial<MarketFilters>): string[] =>
    filterMarketItems(items, { ...NO_FILTER, ...filters }).map((i) => i.slug)

  it('segment : tout, add-ons, modules', () => {
    expect(slugs({}).length).toBe(9)
    expect(slugs({ segment: 'addon' })).toEqual(['sherlock', 'holehe', 'subfinder'])
    expect(slugs({ segment: 'module' }).length).toBe(6)
  })

  it('type de donnée : la fiche doit accepter ce type', () => {
    expect(slugs({ kindFilter: 'meta' })).toEqual(['gleif_lei', 'btc_address'])
    expect(slugs({ kindFilter: 'email' })).toEqual(['holehe'])
    expect(slugs({ kindFilter: 'username', segment: 'module' })).toEqual(['mon_module'])
  })

  it('chaque état ; « installé » couvre à jour, à mettre à jour, modifié et à réparer', () => {
    expect(slugs({ stateFilter: 'available' })).toEqual(['sherlock', 'rdap_ip'])
    expect(slugs({ stateFilter: 'installed' })).toEqual(['holehe', 'subfinder', 'ipwhois_geo', 'gleif_lei', 'btc_address'])
    expect(slugs({ stateFilter: 'update' })).toEqual(['holehe', 'gleif_lei'])
    expect(slugs({ stateFilter: 'modified' })).toEqual(['btc_address'])
    expect(slugs({ stateFilter: 'included' })).toEqual(['dns_records'])
    expect(slugs({ stateFilter: 'personal' })).toEqual(['mon_module'])
    expect(matchesStateFilter(items[2], 'modified')).toBe(false)
  })

  it('les filtres se combinent', () => {
    expect(slugs({ segment: 'module', kindFilter: 'meta', stateFilter: 'update' })).toEqual(['gleif_lei'])
    expect(slugs({ segment: 'addon', stateFilter: 'personal' })).toEqual([])
  })

  it('hasActiveFilters : recherche ou filtre', () => {
    expect(hasActiveFilters(NO_FILTER, '  ')).toBe(false)
    expect(hasActiveFilters(NO_FILTER, 'ip')).toBe(true)
    expect(hasActiveFilters({ ...NO_FILTER, segment: 'addon' }, '')).toBe(true)
    expect(hasActiveFilters({ ...NO_FILTER, stateFilter: 'update' }, '')).toBe(true)
  })

  it('compteurs à facettes : le groupe compté ignore son propre filtre, applique les autres', () => {
    const none = marketCounts(items, NO_FILTER)
    expect(none.segments).toEqual({ all: 9, addon: 3, module: 6 })
    expect(none.states).toEqual({ available: 2, installed: 5, update: 2, modified: 1, included: 1, personal: 1 })
    expect(none.kinds.meta).toBe(2)
    expect(Object.keys(none.kinds).sort()).toEqual([...MODULE_KINDS].sort())

    // Segment « add-ons » choisi : les segments gardent leurs totaux, les états sont réduits.
    const addonsOnly = marketCounts(items, { ...NO_FILTER, segment: 'addon' })
    expect(addonsOnly.segments).toEqual({ all: 9, addon: 3, module: 6 })
    expect(addonsOnly.states.available).toBe(1)
    expect(addonsOnly.states.personal).toBe(0)

    // État « mise à jour » choisi : les états gardent leurs totaux, les segments sont réduits.
    const updates = marketCounts(items, { ...NO_FILTER, stateFilter: 'update' })
    expect(updates.states.available).toBe(2)
    expect(updates.segments).toEqual({ all: 2, addon: 1, module: 1 })
    expect(updates.kinds.meta).toBe(1)
  })
})

describe('tri', () => {
  const items = cards({
    modules: [
      included('zeta', { name: { fr: 'Zeta', en: 'Zeta' } }),
      mod('alpha', { name: { fr: 'Alpha', en: 'Alpha' } }),
      installed('beta', { name: { fr: 'Beta', en: 'Beta' } }),
      installed('gamma', { name: { fr: 'Gamma', en: 'Gamma' }, state: 'update', catalogVersion: '2.0.0' }),
      personal('delta', { name: { fr: 'Delta', en: 'Delta' } }),
      installed('epsilon', { name: { fr: 'Epsilon', en: 'Epsilon' }, state: 'modified' })
    ]
  })
  const order = (sort: 'relevance' | 'name' | 'state', query = ''): string[] =>
    sortMarketItems(items, sort, query).map((i) => i.slug)

  it('par nom', () => {
    expect(order('name')).toEqual(['alpha', 'beta', 'delta', 'epsilon', 'gamma', 'zeta'])
  })

  it('par état : ce qui demande une action, puis à découvrir, puis en place', () => {
    expect(order('state')).toEqual(['gamma', 'epsilon', 'alpha', 'beta', 'delta', 'zeta'])
    // Pertinence sans recherche = ordre par état.
    expect(order('relevance')).toEqual(order('state'))
  })

  it('pertinence : nom commençant par la recherche, puis nom la contenant, puis le reste', () => {
    const list = cards({
      modules: [
        mod('m_one', { name: { fr: 'Recherche IP', en: 'x' } }),
        mod('m_two', { name: { fr: 'IP publique', en: 'x' } }),
        mod('m_three', { name: { fr: 'Autre', en: 'x' }, description: { fr: 'parle d’ip', en: 'x' } })
      ]
    })
    expect(sortMarketItems(list, 'relevance', 'ip').map((i) => i.slug)).toEqual(['m_two', 'm_one', 'm_three'])
  })

  it('la liste reçue n’est pas modifiée', () => {
    const before = items.map((i) => i.slug)
    sortMarketItems(items, 'name')
    expect(items.map((i) => i.slug)).toEqual(before)
  })
})

describe('marketItemPlan : action de chaque état de module', () => {
  const plan = (module: MarketModuleItem, ctx: Partial<MarketContext> = {}): ReturnType<typeof marketItemPlan> =>
    marketItemPlan(card(module, ctx.busySlug ?? null), { ...CTX, ...ctx })

  it('disponible → Installer, pas d’interrupteur', () => {
    expect(plan(mod('rdap_ip'))).toMatchObject({ primary: 'install', secondary: [], disabled: false, showToggle: false, hints: [] })
  })

  it('installé → aucune action principale, Désinstaller, interrupteur', () => {
    expect(plan(installed('rdap_ip'))).toMatchObject({ primary: null, secondary: ['uninstall'], showToggle: true, working: false })
  })

  it('mise à jour disponible → badge, ligne de version, action Mettre à jour', () => {
    const module = installed('rdap_ip', { state: 'update', version: '1.0.0', catalogVersion: '1.1.0' })
    const item = card(module)
    expect(marketStateLabel(item)).toBe(fr['modules.market.state.updates'])
    expect(marketVersionLine(item)).toBe('1.0.0 → 1.1.0')
    expect(plan(module)).toMatchObject({ primary: 'update', secondary: ['uninstall'] })
    expect(marketActionKey('update')).toBe('modules.addons.action.update')
  })

  it('modifié localement → badge, indication, action Réparer', () => {
    const module = installed('rdap_ip', { state: 'modified', integrity: 'modified' })
    expect(marketStateLabel(card(module))).toBe(fr['modules.market.state.modified'])
    const p = plan(module)
    expect(p.primary).toBe('repair')
    expect(p.hints).toContain('modules.market.hint.modified')
    expect(marketActionKey('repair')).toBe('modules.addons.action.repair')
  })

  it('inclus → interrupteur seulement, jamais désinstaller ni supprimer', () => {
    const p = plan(included('dns_records'))
    expect(p.primary).toBeNull()
    expect(p.secondary).toEqual([])
    expect(p.showToggle).toBe(true)
    expect(p.hints).toEqual([])
  })

  it('personnel → Supprimer (jamais Désinstaller), avertissement toujours présent', () => {
    const p = plan(personal('mon_module'))
    expect(p.primary).toBeNull()
    expect(p.secondary).toEqual(['delete'])
    expect(p.hints).toEqual(['modules.market.hint.personal'])
    expect(marketActionKey('delete')).toBe('modules.market.action.delete')
  })

  it('personnel en conflit avec un identifiant du Market → indication de conflit', () => {
    expect(plan(personal('rdap_ip', { catalogVersion: '1.0.0' })).hints).toEqual([
      'modules.market.hint.personal',
      'modules.market.hint.conflict'
    ])
  })

  it('personnel hors d’un dossier à son nom → indication, pas de Supprimer', () => {
    const p = plan(personal('imbrique', { removable: false }))
    expect(p.secondary).toEqual([])
    expect(p.hints).toContain('modules.market.hint.notRemovable')
    expect(p.hints).toContain('modules.market.hint.personal')
  })

  it('Python non prêt : installer, mettre à jour, désinstaller, supprimer restent actifs, avec l’indication', () => {
    const ctx = { pythonReady: false }
    expect(plan(mod('rdap_ip'), ctx)).toMatchObject({ primary: 'install', disabled: false, hints: ['modules.market.hint.envNeeded'] })
    expect(plan(installed('rdap_ip', { state: 'update', catalogVersion: '2.0.0' }), ctx)).toMatchObject({
      primary: 'update',
      secondary: ['uninstall'],
      disabled: false
    })
    expect(plan(installed('rdap_ip'), ctx)).toMatchObject({ secondary: ['uninstall'], disabled: false, hints: ['modules.market.hint.envNeeded'] })
    const perso = plan(personal('mon_module'), ctx)
    expect(perso).toMatchObject({ secondary: ['delete'], disabled: false })
    expect(perso.hints).toEqual(['modules.market.hint.personal', 'modules.market.hint.noPython'])
    expect(plan(included('dns_records'), ctx).hints).toEqual([])
  })

  it('mode 100 % local : actions de module actives, avec l’indication', () => {
    const ctx = { networkLocal: true }
    expect(plan(mod('rdap_ip'), ctx)).toMatchObject({ primary: 'install', disabled: false, blockedBy: null, hints: ['modules.market.hint.localMode2'] })
    expect(plan(installed('rdap_ip'), ctx)).toMatchObject({ secondary: ['uninstall'], disabled: false })
    expect(plan(personal('mon_module'), ctx)).toMatchObject({ secondary: ['delete'], disabled: false })
  })

  it('visiteur : aucune action, raison affichée', () => {
    for (const module of [mod('a_mod'), installed('b_mod', { state: 'update', catalogVersion: '9' }), installed('c_mod', { state: 'modified' }), personal('d_mod'), included('e_mod')]) {
      const p = plan(module, { canEdit: false })
      expect(p.primary, module.slug).toBeNull()
      expect(p.secondary, module.slug).toEqual([])
      expect(p.blockedBy, module.slug).toBe('modules.market.blocked.readOnly')
    }
  })

  it('opération en cours : « Opération en cours… » sur cette fiche, actions désactivées ailleurs', () => {
    const running = plan(installed('rdap_ip', { state: 'update', catalogVersion: '2' }), { busySlug: 'rdap_ip' })
    expect(running).toMatchObject({ working: true, primary: null, secondary: [], disabled: true })
    expect(fr['modules.market.working'].length).toBeGreaterThan(0)

    const others: MarketContext = { ...CTX, busySlug: 'rdap_ip' }
    const other = marketItemPlan(cards({ modules: [mod('gleif_lei')], busySlug: 'rdap_ip' })[0], others)
    expect(other).toMatchObject({ primary: 'install', disabled: true, working: false })
    const otherPersonal = marketItemPlan(cards({ modules: [personal('mon_module')], busySlug: 'rdap_ip' })[0], others)
    expect(otherPersonal).toMatchObject({ secondary: ['delete'], disabled: true })
    // Un import en cours bloque de la même façon.
    expect(marketItemPlan(card(mod('gleif_lei')), { ...CTX, importing: true }).disabled).toBe(true)
  })
})

describe('marketItemPlan : add-ons (règles de addonCardPlan)', () => {
  const plan = (info: AddonInfo, ctx: Partial<MarketContext> = {}, installing: string[] = []): ReturnType<typeof marketItemPlan> =>
    marketItemPlan(addonCard(info, installing), { ...CTX, ...ctx })

  it('absent → Installer ; à jour → Désinstaller ; outdated → Mettre à jour ; broken → Réparer', () => {
    expect(plan(addon('sherlock'))).toMatchObject({ primary: 'install', secondary: ['open-repo'], disabled: false, showConsent: false })
    expect(plan(addon('sherlock', { state: 'installed' }))).toMatchObject({ primary: null, secondary: ['uninstall', 'open-repo'], showConsent: true })
    expect(plan(addon('sherlock', { state: 'outdated' })).primary).toBe('update')
    expect(plan(addon('sherlock', { state: 'broken' })).primary).toBe('repair')
  })

  it('installation en cours → Annuler, toujours cliquable', () => {
    const p = plan(addon('holehe'), {}, ['holehe'])
    expect(p).toMatchObject({ primary: 'cancel', disabled: false })
    expect(p.secondary).toEqual(['open-repo'])
  })

  it('mode 100 % local : installation bloquée comme aujourd’hui, désinstallation possible', () => {
    const blocked = plan(addon('subfinder', { problem: 'network-disabled' }), { networkLocal: true })
    expect(blocked).toMatchObject({ primary: 'install', disabled: true, blockedBy: 'modules.addons.problem.network-disabled2' })
    const outdated = plan(addon('subfinder', { state: 'outdated', problem: 'network-disabled' }), { networkLocal: true })
    expect(outdated.secondary).toContain('uninstall')
  })

  it('pas de désinstallation pendant une exécution ; une opération de module ne bloque pas un add-on', () => {
    expect(plan(addon('sherlock', { state: 'installed', running: true })).secondary).toEqual(['open-repo'])
    expect(plan(addon('sherlock'), { busySlug: 'rdap_ip' }).disabled).toBe(false)
  })

  it('visiteur : lecture seule, le dépôt reste consultable', () => {
    expect(plan(addon('sherlock'), { canEdit: false })).toMatchObject({
      primary: null,
      secondary: ['open-repo'],
      blockedBy: 'modules.market.blocked.readOnly',
      showConsent: false
    })
  })

  it('libellés d’état et nom lu par un lecteur d’écran', () => {
    expect(marketStateLabel(addonCard(addon('sherlock')))).toBe(fr['modules.addons.state.absent'])
    expect(marketStateLabel(addonCard(addon('sherlock'), ['sherlock']))).toBe(fr['modules.addons.state.installing'])
    // Module du Market : nom de l'index (ici fictif), pas de la table ; ni badge « jamais
    // essayé » ni « à cocher vous-même » pour rdap_ip (voir tests/marketPacks.test.ts).
    expect(marketCardLabel(card(mod('rdap_ip')))).toBe('Nom rdap_ip, Module, Disponible')
    expect(marketCardLabel(addonCard(addon('sherlock')))).toContain('Add-on')
  })
})

describe('bouton « Importer un module depuis un dossier… »', () => {
  it('actif par défaut', () => {
    expect(marketImportPlan(CTX)).toEqual({ disabled: false, reason: null, importing: false })
  })
  it('Python non prêt : désactivé avec la raison (vérification obligatoire)', () => {
    expect(marketImportPlan({ ...CTX, pythonReady: false })).toEqual({
      disabled: true,
      reason: 'modules.market.blocked.envImport',
      importing: false
    })
  })
  it('état de Python inconnu (liste en cours ou en échec) : désactivé SANS raison affichée', () => {
    // Avant : « Préparez l’environnement Python… » s’affichait pendant le chargement.
    expect(marketImportPlan({ ...CTX, pythonReady: null })).toEqual({ disabled: true, reason: null, importing: false })
    // Aucune indication « environnement » sur les fiches tant que l'état est inconnu.
    expect(marketItemPlan(card(mod('rdap_ip')), { ...CTX, pythonReady: null }).hints).toEqual([])
    expect(marketItemPlan(card(personal('mon_module')), { ...CTX, pythonReady: null }).hints).toEqual(['modules.market.hint.personal'])
  })
  it('mode 100 % local : l’import reste possible (aucun réseau requis)', () => {
    expect(marketImportPlan({ ...CTX, networkLocal: true }).disabled).toBe(false)
  })
  it('visiteur : désactivé, lecture seule', () => {
    expect(marketImportPlan({ ...CTX, canEdit: false })).toMatchObject({ disabled: true, reason: 'modules.market.blocked.readOnly' })
  })
  it('opération de module ou import en cours : désactivé', () => {
    expect(marketImportPlan({ ...CTX, busySlug: 'rdap_ip' })).toMatchObject({ disabled: true, reason: null, importing: false })
    expect(marketImportPlan({ ...CTX, importing: true })).toMatchObject({ disabled: true, importing: true })
  })
})

describe('états d’écran', () => {
  const screen = (over: Partial<Parameters<typeof marketScreen>[0]> = {}): ReturnType<typeof marketScreen> =>
    marketScreen({ bridge: true, loading: false, loadError: null, total: 10, visible: 10, filters: NO_FILTER, query: '', ...over })

  it('pont preload absent', () => {
    expect(screen({ bridge: false })).toMatchObject({ view: 'unavailable', message: 'modules.unavailable' })
  })

  it('premier chargement', () => {
    expect(screen({ loading: true, total: 0, visible: 0 })).toMatchObject({ view: 'loading', message: 'modules.loading' })
    // Une relecture avec des fiches déjà affichées ne vide pas l'écran.
    expect(screen({ loading: true }).view).toBe('list')
  })

  it('catalogue illisible : les add-ons restent listés, bandeau d’erreur avec Réessayer', () => {
    const withAddons = screen({ loadError: 'market-unavailable', total: 9, visible: 9 })
    expect(withAddons).toMatchObject({ view: 'list', moduleError: 'market-unavailable', canRetry: true })
    // Segment « Modules » : rien à lister, le bandeau explique pourquoi.
    const modulesOnly = screen({ loadError: 'market-unavailable', total: 9, visible: 0, filters: { ...NO_FILTER, segment: 'module' } })
    expect(modulesOnly).toMatchObject({ view: 'error', message: null, moduleError: 'market-unavailable', canRetry: true })
    // Pendant la nouvelle tentative, le bouton est désactivé.
    expect(screen({ loadError: 'market-unavailable', loading: true, total: 9, visible: 9 }).canRetry).toBe(false)
    expect(marketErrorMessage('market-unavailable')).toBe(fr['modules.market.error.market-unavailable'])
  })

  it('recherche sans résultat : message et « Effacer les filtres »', () => {
    expect(screen({ visible: 0, query: 'introuvable' })).toMatchObject({
      view: 'empty-filtered',
      message: 'modules.market.empty.filtered',
      canClear: true,
      moduleError: null
    })
  })

  it('filtre « mise à jour » seul sans résultat : tout est à jour', () => {
    expect(screen({ visible: 0, filters: { ...NO_FILTER, stateFilter: 'update' } })).toMatchObject({
      view: 'empty-updates',
      message: 'modules.market.empty.updates',
      canClear: true
    })
  })

  it('filtre « personnel » seul sans résultat : propose l’import', () => {
    expect(screen({ visible: 0, filters: { ...NO_FILTER, stateFilter: 'personal' } })).toMatchObject({
      view: 'empty-personal',
      message: 'modules.market.empty.personal',
      offerImport: true
    })
    // Avec une recherche en plus : message général.
    expect(screen({ visible: 0, query: 'x', filters: { ...NO_FILTER, stateFilter: 'personal' } }).view).toBe('empty-filtered')
  })
})

describe('notifications', () => {
  const actions: Array<'install' | 'update' | 'repair' | 'uninstall' | 'delete'> = ['install', 'update', 'repair', 'uninstall', 'delete']

  it('succès : un texte par opération, avec le nom du module', () => {
    const ok = { ok: true as const, slug: 'rdap_ip', version: '1.0.0' }
    expect(marketOpToast('install', 'RDAP IP', ok)).toEqual({ message: 'Module « RDAP IP » installé.', kind: 'success' })
    expect(marketOpToast('update', 'RDAP IP', ok)?.message).toBe('Module « RDAP IP » mis à jour.')
    expect(marketOpToast('uninstall', 'RDAP IP', ok)?.message).toBe('Module « RDAP IP » désinstallé.')
    expect(marketOpToast('delete', 'RDAP IP', { ...ok, version: null })?.message).toBe('Module « RDAP IP » supprimé.')
  })

  it('« busy » pendant une recherche : notification d’erreur avec le texte dédié', () => {
    const toast = marketOpToast('uninstall', 'RDAP IP', { ok: false, error: 'busy' })
    expect(toast?.kind).toBe('error')
    expect(toast?.message).toContain(fr['modules.market.error.busy'])
  })

  it('« declined » et « cancelled » : aucune notification', () => {
    for (const action of actions) {
      expect(marketOpToast(action, 'x', { ok: false, error: 'declined' })).toBeNull()
      expect(marketOpToast(action, 'x', { ok: false, error: 'cancelled' })).toBeNull()
    }
    expect(marketImportToast({ ok: false, error: 'cancelled' })).toBeNull()
    expect(marketImportToast({ ok: false, error: 'declined' })).toBeNull()
    expect(isSilentMarketError('declined')).toBe(true)
    expect(isSilentMarketError('busy')).toBe(false)
  })

  it('toute autre erreur est annoncée, dans les trois langues', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      for (const code of MARKET_ERROR_CODES) {
        if (isSilentMarketError(code)) continue
        const toast = marketOpToast('install', 'x', { ok: false, error: code })
        expect(toast?.kind, code).toBe('error')
        expect(toast?.message, code).not.toContain('modules.')
      }
    }
    setLocale('fr')
  })

  it('import : réussi → nom du module ; refusé → motif', () => {
    expect(marketImportToast({ ok: true, slug: 'mon_module', name: 'Mon module', version: '0.1.0' })).toEqual({
      message: 'Module « Mon module » importé.',
      kind: 'success'
    })
    const refused = marketImportToast({ ok: false, error: 'lint-failed', issues: [] })
    expect(refused?.kind).toBe('error')
    expect(refused?.message).toContain(fr['modules.market.error.lint-failed'])
  })
})

describe('libellés divers', () => {
  it('état : « update » utilise la clé …state.updates', () => {
    const keys = MARKET_STATE_FILTERS.map((state: MarketModuleState) => marketStateKey(state))
    expect(keys).toContain('modules.market.state.updates')
    expect(keys).not.toContain('modules.market.state.update')
  })

  it('type d’entité : libellé traduit, identifiant brut à défaut', () => {
    expect(entityTypeName('company')).toBe(fr['entityType.company' as MessageKey])
    expect(entityTypeName('type_inconnu')).toBe('type_inconnu')
  })

  it('ligne de version : installée, ou celle du catalogue si seulement disponible', () => {
    expect(marketVersionLine(card(mod('rdap_ip')))).toBe('Version 1.0.0')
    expect(marketVersionLine(card(installed('rdap_ip', { version: '0.9.0' })))).toBe('Version 0.9.0')
  })

  it('chaque action a un libellé traduit', () => {
    const all: MarketAction[] = ['install', 'update', 'repair', 'cancel', 'uninstall', 'delete', 'open-repo']
    for (const action of all) expect(Object.hasOwn(fr, marketActionKey(action)), action).toBe(true)
  })
})

describe('résumé écrit sur la fiche de la grille', () => {
  const bare = personal('mon_module', { name: { fr: 'mon_module', en: 'mon_module' }, description: { fr: '', en: '' }, kind: null, targets: [], domains: [], version: null })

  it('description quand elle existe, même sans Python', () => {
    const item = card(personal('mon_module'))
    expect(marketCardSummary(item, marketItemPlan(item, { ...CTX, pythonReady: false }))).toBe('Description de mon_module')
  })

  it('module personnel listé sans Python : la fiche l’explique au lieu de n’afficher que l’identifiant', () => {
    const item = card(bare)
    const text = marketCardSummary(item, marketItemPlan(item, { ...CTX, pythonReady: false }))
    expect(text).toBe(fr['modules.market.hint.noPython'])
    // Visiteur compris : l'explication ne dépend pas du droit de modifier.
    expect(marketCardSummary(item, marketItemPlan(item, { ...CTX, pythonReady: false, canEdit: false }))).toBe(text)
  })

  it('sans description et Python prêt : l’identifiant', () => {
    const item = card(bare)
    expect(marketCardSummary(item, marketItemPlan(item, CTX))).toBe('mon_module')
    const available = card(mod('rdap_ip', { description: { fr: '', en: '' } }))
    expect(marketCardSummary(available, marketItemPlan(available, { ...CTX, pythonReady: false }))).toBe('rdap_ip')
  })
})

describe('correctifs de la revue finale', () => {
  it('« 100 % local » : le texte ne dit plus « installé » (il s’affiche aussi sur un module disponible)', () => {
    for (const [lang, table] of [['fr', fr], ['en', en], ['pl', pl]] as const) {
      const text = table['modules.market.hint.localMode2']
      expect(text, lang).not.toMatch(/est installé|is installed|jest zainstalowany/)
      expect(text.length, lang).toBeGreaterThan(20)
    }
    // L'indication reste montrée sur un module disponible : l'installation est possible.
    expect(marketItemPlan(card(mod('rdap_ip')), { ...CTX, networkLocal: true }).hints).toContain('modules.market.hint.localMode2')
  })

  it('recherche en anglais : « Search for… »', () => {
    expect(en['modules.market.search']).toBe('Search for an add-on or a module…')
  })

  it('focus après le lancement d’une opération : fiche (grille) ou titre (détails), jamais <body>', () => {
    expect(marketBusyFocusTarget({ busySlug: null, selectedId: null, focusInside: false })).toBeNull()
    expect(marketBusyFocusTarget({ busySlug: 'rdap_ip', selectedId: null, focusInside: true })).toBeNull()
    expect(marketBusyFocusTarget({ busySlug: 'rdap_ip', selectedId: null, focusInside: false })).toBe('module:rdap_ip')
    expect(marketBusyFocusTarget({ busySlug: 'rdap_ip', selectedId: 'module:rdap_ip', focusInside: false })).toBe('heading')
  })
})

// ─────────────────────────────────────────────────────────────────────
// Le Market remplace le panneau Modules : onglets, contrôle d'un module, bandeaux.
// ─────────────────────────────────────────────────────────────────────

function engineInfo(slug: string, extra: Partial<ModuleInfo> = {}): ModuleInfo {
  return {
    slug,
    name: `Nom ${slug}`,
    version: '0.1.0',
    kind: 'username',
    targets: ['username'],
    tier: 'local',
    state: 'declared',
    origin: 'user',
    description: '',
    author: 'Alice',
    domains: ['exemple.org'],
    issues: [],
    ...extra
  }
}

describe('onglets du Market', () => {
  it('trois onglets dans l’ordre, chacun avec un libellé traduit dans les trois langues', () => {
    expect([...MARKET_TABS]).toEqual(['catalogue', 'create', 'env'])
    for (const tab of MARKET_TABS) {
      const key = marketTabKey(tab)
      for (const dict of [fr, en, pl] as Array<Record<string, string>>) {
        expect(Object.hasOwn(dict, key), key).toBe(true)
        expect(dict[key].trim().length, key).toBeGreaterThan(0)
      }
    }
    expect(t(marketTabKey('catalogue'))).toBe('Catalogue')
    expect(t(marketTabKey('create'))).toBe('Créer un module')
    expect(t(marketTabKey('env'))).toBe('Environnement')
  })

  it('clavier : flèches cycliques, Début, Fin ; toute autre touche est ignorée', () => {
    expect(marketTabForKey('catalogue', 'ArrowRight')).toBe('create')
    expect(marketTabForKey('create', 'ArrowRight')).toBe('env')
    expect(marketTabForKey('env', 'ArrowRight')).toBe('catalogue')
    expect(marketTabForKey('catalogue', 'ArrowLeft')).toBe('env')
    expect(marketTabForKey('env', 'ArrowLeft')).toBe('create')
    expect(marketTabForKey('env', 'Home')).toBe('catalogue')
    expect(marketTabForKey('catalogue', 'End')).toBe('env')
    for (const key of ['Enter', ' ', 'Tab', 'a', 'Escape']) expect(marketTabForKey('create', key)).toBeNull()
  })
})

describe('contrôle d’un module (ancienne liste « À surveiller » du panneau)', () => {
  const issue = { code: 'E101', severity: 'error' as const, message: 'import interdit', file: 'module.py', line: 3 }

  it('la fiche reprend le module vu par le moteur ; jamais pour un add-on ni un module seulement disponible', () => {
    const items = cards({
      addons: [addon('sherlock')],
      modules: [personal('mon_module'), mod('rdap_ip'), included('gravatar')],
      moduleInfos: [engineInfo('mon_module'), engineInfo('rdap_ip'), engineInfo('sherlock')]
    })
    const byId = (id: string): MarketItem => items.find((item) => item.id === id)!
    expect(byId('module:mon_module').info?.slug).toBe('mon_module')
    // Disponible : pas sur le poste, même si un module de ce nom traînait dans la liste.
    expect(byId('module:rdap_ip').info).toBeNull()
    expect(byId('module:gravatar').info).toBeNull()
    expect(byId('addon:sherlock').info).toBeNull()
    for (const item of items) expect(item.flag).toBeNull()
    // Sans liste du moteur (Python non prêt) : aucune fiche n'est signalée.
    for (const item of cards({ modules: [personal('mon_module')] })) {
      expect(item.info).toBeNull()
      expect(item.flag).toBeNull()
    }
  })

  it('module refusé : signalé sur la fiche, interrupteur désactivé, problèmes listés', () => {
    const item = cards({
      modules: [personal('mon_module')],
      moduleInfos: [engineInfo('mon_module', { state: 'refused', issues: [issue] })]
    })[0]
    expect(item.flag).toBe('refused')
    const review = marketModuleReview(item)
    expect(review).toMatchObject({ refused: true, canLint: true, tier: 'local', offensive: false, lintKey: null, duplicateNotice: null })
    expect(review.issues).toEqual([issue])
    // L'interrupteur reste proposé (préférence locale) : la vue le désactive si `refused`.
    expect(marketItemPlan(item, CTX).showToggle).toBe(true)
  })

  it('identifiant en double : avis général, ou texte R002 si un module intégré est repris', () => {
    const dup = cards({
      modules: [personal('mon_module')],
      moduleInfos: [engineInfo('mon_module', { duplicateSlug: true })]
    })[0]
    expect(dup.flag).toBe('duplicate')
    expect(marketModuleReview(dup).duplicateNotice).toBe(t('modules.duplicateSlug', { slug: 'mon_module' }))
    // Le refus du module masqué reste visible sur la fiche du module intégré retenu.
    const bundled = cards({
      modules: [included('gravatar')],
      moduleInfos: [
        engineInfo('gravatar', {
          origin: 'bundled',
          tier: 'bundled',
          duplicateSlug: true,
          duplicateIssues: [{ code: 'R002', severity: 'error', message: 'slug réservé' }]
        })
      ]
    })[0]
    expect(bundled.flag).toBe('duplicate')
    const review = marketModuleReview(bundled)
    expect(review.duplicateNotice).toBe(t('modules.issue.R002', { slug: 'gravatar' }))
    // « Vérifier » ne concerne que les modules du dossier de l'utilisateur.
    expect(review.canLint).toBe(false)
    expect(review.tier).toBe('bundled')
  })

  it('« Vérifier » : aucun problème, problèmes relevés, vérification impossible', () => {
    const item = cards({
      modules: [personal('mon_module')],
      moduleInfos: [engineInfo('mon_module', { issues: [issue] })]
    })[0]
    // Avant toute vérification : les problèmes connus du moteur.
    expect(marketModuleReview(item)).toMatchObject({ lintKey: null, lintOk: false, issues: [issue] })
    expect(marketModuleReview(item, { ok: true, issues: [] })).toMatchObject({ lintKey: 'modules.lintOk', lintOk: true, issues: [] })
    const warn = { code: 'W200', severity: 'warning' as const, message: 'domaine non déclaré' }
    expect(marketModuleReview(item, { ok: true, issues: [warn] })).toMatchObject({ lintKey: 'modules.lintIssues', issues: [warn] })
    expect(marketModuleReview(item, { ok: false, issues: [issue] })).toMatchObject({ lintKey: 'modules.lintIssues', lintOk: false })
    expect(marketModuleReview(item, { ok: false, issues: [] })).toMatchObject({ lintKey: 'modules.lintFailed', lintOk: false, issues: [] })
    expect(t('modules.lintIssues', { count: 2 })).toContain('2')
  })

  it('module offensif signalé ; module installé depuis le catalogue vérifiable lui aussi', () => {
    const offensive = cards({
      modules: [personal('scan')],
      moduleInfos: [engineInfo('scan', { tier: 'offensive' })]
    })[0]
    expect(marketModuleReview(offensive).offensive).toBe(true)
    const fromMarket = cards({
      modules: [installed('rdap_ip')],
      moduleInfos: [engineInfo('rdap_ip', { tier: 'community', source: 'market' })]
    })[0]
    expect(marketModuleReview(fromMarket)).toMatchObject({ canLint: true, refused: false, offensive: false })
  })

  it('sans module connu du moteur : rien à vérifier ni à signaler', () => {
    for (const item of [addonCard(addon('sherlock')), card(mod('rdap_ip')), card(personal('mon_module'))]) {
      expect(marketModuleReview(item)).toEqual({
        tier: null,
        refused: false,
        offensive: false,
        canLint: false,
        duplicateNotice: null,
        issues: [],
        lintKey: null,
        lintOk: false
      })
    }
  })

  it('« Ouvrir le dossier » : modules du dossier de l’utilisateur seulement', () => {
    expect(marketCanOpenFolder(addonCard(addon('sherlock')))).toBe(false)
    expect(marketCanOpenFolder(card(mod('rdap_ip')))).toBe(false)
    expect(marketCanOpenFolder(card(included('gravatar')))).toBe(false)
    expect(marketCanOpenFolder(card(installed('rdap_ip')))).toBe(true)
    expect(marketCanOpenFolder(card(personal('mon_module')))).toBe(true)
    // Module personnel rangé hors d'un dossier à son nom : non supprimable, mais le moteur
    // le connaît comme module de l'utilisateur — le dossier reste ouvrable (comme avant).
    const nested = personal('range', { removable: false })
    expect(marketCanOpenFolder(card(nested))).toBe(false)
    expect(marketCanOpenFolder(cards({ modules: [nested], moduleInfos: [engineInfo('range')] })[0])).toBe(true)
    // Module intégré dont une copie est masquée : pas de dossier utilisateur à ouvrir.
    expect(
      marketCanOpenFolder(cards({ modules: [included('gravatar')], moduleInfos: [engineInfo('gravatar', { origin: 'bundled' })] })[0])
    ).toBe(false)
  })
})

describe('bandeau « modules pas encore utilisables » du Catalogue', () => {
  const status = (extra: Partial<{ ready: boolean; problem: 'python-missing' | 'network-disabled' | 'python-too-new' | null; pythonRange: string }>) => ({
    ready: false,
    problem: null,
    ...extra
  })

  it('statut prêt : pas de bandeau, quoi que dise la liste du Market', () => {
    expect(marketEnvNotice({ status: status({ ready: true }), pythonReady: false })).toEqual({ show: false, detail: null })
  })

  it('statut pas prêt : bandeau avec le problème en clair (Python absent, mode 100 % local, plage de versions)', () => {
    expect(marketEnvNotice({ status: status({ problem: 'python-missing' }), pythonReady: true })).toEqual({
      show: true,
      // Sans plage transmise par le main, le texte nomme celle du moteur (src/shared/pythonSupport.ts).
      detail: t('modules.problem.python-missing.range', { range: '3.11 – 3.14', version: '3.14' })
    })
    expect(marketEnvNotice({ status: status({ problem: 'network-disabled' }), pythonReady: true }).detail).toBe(
      fr['modules.problem.network-disabled2']
    )
    expect(
      marketEnvNotice({ status: status({ problem: 'python-too-new', pythonRange: '3.11 – 3.14' }), pythonReady: null }).detail
    ).toContain('3.11 – 3.14')
    expect(marketEnvNotice({ status: status({}), pythonReady: null })).toEqual({ show: true, detail: null })
  })

  it('statut pas encore lu : seule une liste du Market disant « Python non prêt » l’affiche', () => {
    expect(marketEnvNotice({ status: null, pythonReady: false })).toEqual({ show: true, detail: null })
    expect(marketEnvNotice({ status: null, pythonReady: true })).toEqual({ show: false, detail: null })
    // Inconnu : rien n'affirme « préparez l'environnement ».
    expect(marketEnvNotice({ status: null, pythonReady: null })).toEqual({ show: false, detail: null })
  })
})

describe('état vide du segment « Add-ons »', () => {
  const base = { bridge: true, loading: false, loadError: null, total: 3, visible: 0, query: '' }

  it('segment Add-ons seul sans fiche : « Aucun add-on dans ce catalogue »', () => {
    const screen = marketScreen({ ...base, filters: { ...NO_FILTER, segment: 'addon' } })
    expect(screen).toMatchObject({ view: 'empty-addons', message: 'modules.addons.empty', canClear: true, offerImport: false })
  })

  it('avec une recherche ou un autre filtre : message de recherche vide', () => {
    expect(marketScreen({ ...base, query: 'x', filters: { ...NO_FILTER, segment: 'addon' } }).view).toBe('empty-filtered')
    expect(marketScreen({ ...base, filters: { ...NO_FILTER, segment: 'addon', kindFilter: 'email' } }).view).toBe('empty-filtered')
    expect(marketScreen({ ...base, filters: { ...NO_FILTER, segment: 'module' } }).view).toBe('empty-filtered')
  })
})

// ─────────────────────────────────────────────────────────────────────
// v2.0 — « + N autres » sous les domaines, ligne « adresse IP / VPN », libellés du menu
// ─────────────────────────────────────────────────────────────────────

const hosts = (count: number): string[] => Array.from({ length: count }, (_, index) => `h${index}.example.org`)

/** Vue détails rendue en HTML statique (magasins à leur état initial : aucune vérification en cours). */
function details(item: MarketItem): string {
  return renderToStaticMarkup(
    createElement(MarketDetails, {
      item,
      plan: marketItemPlan(item, CTX),
      addonOp: null,
      headingRef: { current: null },
      onBack: () => undefined,
      onAction: () => undefined,
      onRunFile: null
    })
  )
}

const OPSEC_KEYS = [
  'modules.opsec.title',
  'modules.opsec.body1',
  'modules.opsec.body2',
  'modules.opsec.body3',
  'modules.opsec.body4b',
  'modules.opsec.context',
  'modules.opsec.contextAddon',
  'modules.opsec.run',
  'modules.opsec.cancel',
  'modules.opsec.dontShow',
  'modules.opsec.line',
  'modules.opsec.offlineLine',
  'settings.opsecNotice',
  'settings.opsecNoticeDesc'
] as const
const RUN_KEYS = [
  'modules.market.domainsMore',
  'modules.run.explicitOnlyHint',
  'modules.run.explicitOnlyConfirm',
  'modules.run.cancelled'
] as const

describe('domaines contactés : « + N autres » quand la liste est coupée', () => {
  it('marketDomainsMore : total moins les hôtes listés, 0 si égal, inconnu ou incohérent', () => {
    expect(marketDomainsMore({ domains: hosts(50), domainsTotal: 463 })).toBe(413)
    expect(marketDomainsMore({ domains: hosts(50), domainsTotal: 50 })).toBe(0)
    expect(marketDomainsMore({ domains: hosts(50) })).toBe(0)
    expect(marketDomainsMore({ domains: hosts(50), domainsTotal: 12 })).toBe(0)
    expect(marketDomainsMore({ domains: hosts(3), domainsTotal: 3.5 })).toBe(0)
    expect(marketDomainsMore({ domains: [], domainsTotal: 7 })).toBe(7)
    expect(marketDomainsMore(null)).toBe(0)
  })

  it('463 hôtes dont 50 listés : « + 413 autres » en dernière ligne de la liste', () => {
    const html = details(card(included('username_sites', { domains: hosts(50), domainsTotal: 463 })))
    expect(html).toContain('+ 413 autres')
    expect(html).toContain(t('modules.market.domainsMore', { count: 413 }))
    expect(html.match(/bd-market__domain"/g)).toHaveLength(50)
    expect(html.match(/bd-market__domainsmore/g)).toHaveLength(1)
    // Après le dernier domaine listé, dans la même liste.
    expect(html.indexOf('bd-market__domainsmore')).toBeGreaterThan(html.lastIndexOf('h49.example.org'))
    expect(html).not.toContain(t('modules.noDomains'))
  })

  it('total égal à la liste, ou total absent : rien n’est ajouté', () => {
    for (const item of [
      card(included('rdap_domain', { domains: hosts(50), domainsTotal: 50 })),
      card(included('rdap_domain', { domains: hosts(4) })),
      card(mod('dns_extra', { domains: hosts(2), domainsTotal: 2 }))
    ]) {
      const html = details(item)
      expect(html).not.toContain('bd-market__domainsmore')
      expect(html).not.toContain('autres')
    }
  })

  it('aucun hôte listé mais un total : la ligne remplace « Aucun domaine déclaré » ; sans total, le message reste', () => {
    const cut = details(card(personal('perso_mod', { domains: [], domainsTotal: 120 })))
    expect(cut).toContain('+ 120 autres')
    expect(cut).not.toContain(t('modules.noDomains'))
    expect(details(card(personal('perso_mod', { domains: [] })))).toContain(t('modules.noDomains'))
  })

  it('un add-on n’a pas de liste de domaines', () => {
    expect(details(addonCard(addon('sherlock')))).not.toContain('bd-market__domainsmore')
  })
})

describe('ligne permanente « adresse IP / VPN » de la fiche', () => {
  const LINE = fr['modules.opsec.line']

  it('marketShowsOpsecLine : module marqué (true strict) ou add-on marqué au catalogue', () => {
    expect(marketShowsOpsecLine(card(included('username_sites', { opsecNotice: true })))).toBe(true)
    expect(marketShowsOpsecLine(card(mod('person_name_search', { opsecNotice: true })))).toBe(true)
    expect(marketShowsOpsecLine(card(included('rdap_domain')))).toBe(false)
    expect(marketShowsOpsecLine(card(included('phone_parse', { offline: true })))).toBe(false)
    expect(marketShowsOpsecLine(card(mod('x_mod', { opsecNotice: 'true' as unknown as true })))).toBe(false)
    for (const id of ['sherlock', 'maigret', 'holehe', 'subfinder']) {
      expect(marketShowsOpsecLine(addonCard(addon(id))), id).toBe(true)
    }
    expect(marketShowsOpsecLine(addonCard(addon('exiftool')))).toBe(false)
    // Suit le catalogue, pas le niveau de risque : un add-on « passif » marqué l'affiche.
    expect(addonById('subfinder')!.risk).toBe('passive')
  })

  it('rendue pour un module marqué — livré (sans notice) comme du Market (au-dessus de la notice)', () => {
    const bundled = details(card(included('username_sites', { opsecNotice: true })))
    expect(bundled).toContain(LINE)
    expect(bundled.match(/bd-market__opsec/g)).toHaveLength(1)
    expect(bundled).not.toContain('bd-market__notice')

    const market = details(card(installed('person_name_search', { opsecNotice: true })))
    expect(market).toContain(LINE)
    expect(market.indexOf('bd-market__opsec')).toBeGreaterThan(-1)
    expect(market.indexOf('bd-market__opsec')).toBeLessThan(market.indexOf('bd-market__notice'))
  })

  it('rendue pour un add-on marqué, installé ou non', () => {
    for (const info of [addon('sherlock'), addon('holehe', { state: 'installed', consent: true, installedVersion: '1.0.0' })]) {
      const html = details(addonCard(info))
      expect(html, info.id).toContain(LINE)
      expect(html.indexOf('bd-market__opsec'), info.id).toBeLessThan(html.indexOf('bd-market__notice'))
    }
  })

  it('absente sinon : module non marqué, module hors ligne, module personnel non marqué, ExifTool', () => {
    for (const item of [
      card(included('rdap_domain')),
      card(included('phone_parse', { offline: true })),
      card(mod('dns_extra')),
      card(personal('perso_mod', { domains: [] })),
      addonCard(addon('exiftool'))
    ]) {
      const html = details(item)
      expect(html, item.id).not.toContain('bd-market__opsec')
      expect(html, item.id).not.toContain(LINE)
    }
  })

  it('module personnel qui déclare un hôte : ligne affichée même sans drapeau, même déclaré « hors ligne »', () => {
    // Son auteur n'est pas COSINT : il ne peut pas taire le rappel en omettant opsec_notice.
    for (const item of [
      card(personal('perso_mod')),
      card(personal('perso_mod', { offline: true })),
      card(personal('perso_mod', { domains: [], domainsTotal: 120 }))
    ]) {
      expect(marketShowsOpsecLine(item)).toBe(true)
      const html = details(item)
      expect(html.match(/bd-market__opsec/g)).toHaveLength(1)
      expect(html).toContain(LINE)
    }
    // Aucun hôte déclaré : le moteur ne le laisse joindre personne, la ligne serait fausse.
    expect(marketShowsOpsecLine(card(personal('perso_mod', { domains: [] })))).toBe(false)
    // La règle ne vaut que pour un module personnel : un module livré ou du Market suit son drapeau.
    expect(marketShowsOpsecLine(card(included('rdap_domain')))).toBe(false)
    expect(marketShowsOpsecLine(card(installed('dns_extra')))).toBe(false)
  })

  it('texte dans la langue de l’interface', () => {
    try {
      for (const [locale, dict] of [
        ['en', en],
        ['pl', pl]
      ] as const) {
        setLocale(locale)
        expect(details(card(included('username_sites', { opsecNotice: true }))), locale).toContain(dict['modules.opsec.line'])
      }
    } finally {
      setLocale('fr')
    }
  })
})

describe('menu des modules : infobulle et libellé d’un module à demande explicite', () => {
  const LINE = fr['modules.opsec.line']

  it('moduleSiteCount : total du manifeste, sinon hôtes listés', () => {
    expect(moduleSiteCount({ domains: hosts(100), domainsTotal: 463 })).toBe(463)
    expect(moduleSiteCount({ domains: hosts(9) })).toBe(9)
    expect(moduleSiteCount({ domains: hosts(9), domainsTotal: 9 })).toBe(9)
  })

  it('infobulle : description, sinon domaines avec « + N autres » si la liste est coupée', () => {
    expect(moduleMenuTitle(engineInfo('a_mod', { description: 'Cherche un pseudo.' }))).toBe('Cherche un pseudo.')
    expect(moduleMenuTitle(engineInfo('a_mod', { domains: ['a.example.org', 'b.example.org'] }))).toBe('a.example.org, b.example.org')
    const cut = moduleMenuTitle(engineInfo('a_mod', { domains: hosts(100), domainsTotal: 463 }))
    expect(cut.startsWith('h0.example.org, h1.example.org')).toBe(true)
    expect(cut.endsWith(t('modules.market.domainsMore', { count: 363 }))).toBe(true)
    expect(cut).toContain('+ 363 autres')
    // Total égal à la liste : rien n'est ajouté.
    expect(moduleMenuTitle(engineInfo('a_mod', { domains: hosts(3), domainsTotal: 3 }))).not.toContain('autres')
    expect(moduleMenuTitle(engineInfo('a_mod', { domains: [] }))).toBe('')
  })

  it('infobulle : rappel « adresse IP / VPN » ajouté pour un module marqué seulement', () => {
    expect(moduleMenuTitle(engineInfo('a_mod', { description: 'Cherche.', opsecNotice: true }))).toBe(`Cherche.\n${LINE}`)
    expect(moduleMenuTitle(engineInfo('a_mod', { domains: [], opsecNotice: true }))).toBe(LINE)
    expect(moduleMenuTitle(engineInfo('a_mod', { description: 'Cherche.' }))).not.toContain('VPN')
    expect(moduleMenuTitle(engineInfo('phone_parse', { description: 'Analyse.', offline: true }))).not.toContain('VPN')
  })

  it('libellé : nombre de sites lu sur le module, jamais écrit en dur ; rien pour un module ordinaire', () => {
    expect(MODULE_BUDGET_SECONDS).toBe(60)
    expect(moduleMenuHint(engineInfo('username_sites', { domains: hosts(100), domainsTotal: 300 }))).toBe(
      '(jusqu’à 300 sites ou services, 60 s au plus)'
    )
    // La recherche par nom contacte 9 services : le libellé ne dit pas « 300 sites ».
    const person = moduleMenuHint(engineInfo('person_name_search', { domains: hosts(9), domainsTotal: 9 }))
    expect(person).toBe('(jusqu’à 9 sites ou services, 60 s au plus)')
    expect(person).not.toContain('300')
    expect(moduleMenuHint(engineInfo('username_sites', { domains: hosts(12) }))).toContain('12 sites')
    expect(moduleMenuHint(engineInfo('github_profile', { domains: hosts(2) }))).toBeNull()
    for (const dict of [fr, en, pl]) {
      expect(dict['modules.run.explicitOnlyHint']).toContain('{sites}')
      expect(dict['modules.run.explicitOnlyHint']).toContain('{seconds}')
      expect(dict['modules.run.explicitOnlyHint']).not.toMatch(/\d/)
    }
  })

  it('infobulle d’un module à demande explicite : sites et durée répétés (le libellé peut être coupé)', () => {
    const info = engineInfo('username_sites', { description: 'Cherche un pseudo.', domains: hosts(100), domainsTotal: 300, opsecNotice: true })
    expect(moduleMenuTitle(info)).toBe(`Cherche un pseudo.\n${moduleMenuHint(info)}\n${LINE}`)
    expect(moduleMenuTitle(info)).toContain('300 sites')
    // Module ordinaire : rien de plus que sa description.
    expect(moduleMenuTitle(engineInfo('github_profile', { description: 'Profil.' }))).toBe('Profil.')
  })

  it('infobulle : rappel aussi pour un module personnel qui déclare un hôte, sans drapeau', () => {
    expect(moduleShowsOpsecLine(engineInfo('perso', { source: 'personal' }))).toBe(true)
    expect(moduleShowsOpsecLine(engineInfo('perso', { source: 'personal', offline: true }))).toBe(true)
    expect(moduleShowsOpsecLine(engineInfo('perso', { source: 'personal', domains: [] }))).toBe(false)
    expect(moduleShowsOpsecLine(engineInfo('perso', { source: 'personal', domains: [], domainsTotal: 4 }))).toBe(true)
    expect(moduleShowsOpsecLine(engineInfo('livre', { source: 'bundled' }))).toBe(false)
    expect(moduleShowsOpsecLine(engineInfo('marche', { source: 'market' }))).toBe(false)
    // Source inconnue (liste non décorée) : seul le drapeau compte.
    expect(moduleShowsOpsecLine(engineInfo('x'))).toBe(false)
    expect(moduleShowsOpsecLine(engineInfo('x', { opsecNotice: true }))).toBe(true)
    expect(moduleMenuTitle(engineInfo('perso', { description: 'Perso.', source: 'personal' }))).toBe(`Perso.\n${LINE}`)
  })

  it('« Tous les modules » : jamais un module à demande explicite, ordre gardé', () => {
    const compatible = ['github_profile', 'username_sites', 'keybase_profile', 'person_name_search'].map((slug) => engineInfo(slug))
    expect(menuAllSlugs(compatible)).toEqual(['github_profile', 'keybase_profile'])
    // Un seul module ordinaire à côté du balayage : il ne reste rien à « tout lancer ».
    expect(menuAllSlugs([engineInfo('github_profile'), engineInfo('username_sites')])).toEqual(['github_profile'])
    expect(menuAllSlugs([engineInfo('username_sites')])).toEqual([])
    expect(menuAllSlugs([])).toEqual([])
    // Le composant passe par cette fonction, pas par la liste complète des compatibles.
    const source = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/ModulesMenuSection.tsx'), 'utf8')
    expect(source).toContain('run(allSlugs)')
    expect(source).not.toMatch(/run\(compatible\.map/)
  })

  it('add-ons du menu : rappel ajouté à l’infobulle d’un add-on marqué, pas à celle d’ExifTool', () => {
    expect(addonMenuTitle('Indication.', addonById('sherlock')!.opsecNotice)).toBe(`Indication.\n${LINE}`)
    expect(addonMenuTitle('Indication.', addonById('exiftool')!.opsecNotice)).toBe('Indication.')
    expect(addonMenuTitle('Indication.', 'true' as unknown as boolean)).toBe('Indication.')
  })
})

describe('traductions v2.0 : rappel « adresse IP / VPN », modules à demande explicite', () => {
  const dicts = { fr, en, pl } as Record<string, Record<string, string>>
  const keys = [...OPSEC_KEYS, ...RUN_KEYS]
  const params = (s: string): string[] => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort()

  it('les 14 clés de l’avertissement et les 4 clés de lancement existent en fr, en et pl, jamais vides', () => {
    expect(OPSEC_KEYS).toHaveLength(14)
    for (const key of keys) {
      for (const [lang, dict] of Object.entries(dicts)) {
        expect(Object.hasOwn(dict, key), `${lang} ${key}`).toBe(true)
        expect(dict[key].trim().length, `${lang} ${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('mêmes paramètres {…} dans les trois langues', () => {
    for (const key of keys) {
      expect(params(en[key]), key).toEqual(params(fr[key]))
      expect(params(pl[key]), key).toEqual(params(fr[key]))
    }
    expect(params(fr['modules.opsec.context'])).toEqual(['{count}', '{names}'])
    expect(params(fr['modules.opsec.contextAddon'])).toEqual(['{contacts}', '{names}'])
    expect(params(fr['modules.run.explicitOnlyHint'])).toEqual(['{seconds}', '{sites}'])
    expect(params(fr['modules.run.explicitOnlyConfirm'])).toEqual(['{count}', '{name}', '{sites}'])
    expect(params(fr['modules.market.domainsMore'])).toEqual(['{count}'])
  })

  it('apostrophe typographique en français, aucune apostrophe droite ni adresse dans les trois langues', () => {
    for (const key of keys) {
      for (const [lang, dict] of Object.entries(dicts)) {
        expect(dict[key], `${lang} ${key}`).not.toContain("'")
        expect(dict[key], `${lang} ${key}`).not.toContain('@')
      }
    }
    expect(fr['modules.opsec.line']).toContain('l’enregistrer')
  })

  it('le rappel nomme le VPN et dit que COSINT n’anonymise rien, dans chaque langue', () => {
    for (const [lang, dict] of Object.entries(dicts)) {
      for (const key of ['modules.opsec.line', 'modules.opsec.body2', 'modules.opsec.body3']) {
        expect(dict[key], `${lang} ${key}`).toContain('VPN')
      }
      expect(dict['modules.opsec.line'], lang).toContain('COSINT')
      expect(dict['modules.opsec.body3'], lang).toContain('COSINT')
      // T-0031 : le rappel nomme le mode comme la carte des Paramètres (en polonais « W pełni
      // lokalny », qui ne contient pas « 100 »).
      expect(dict['modules.opsec.body4b'], lang).toContain(dict['settings.modeLocal'].replace(/ \(.*$/, ''))
    }
  })
})
