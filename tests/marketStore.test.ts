/**
 * Market — store de la fenêtre (store/market) avec le pont preload simulé : ouverture,
 * onglets (Catalogue / Créer un module / Environnement), fiche d'un add-on demandée au
 * clic droit, « Analyser un fichier… » publié par le tableau, « Actualiser », filtres, lecture de la liste (dernière demande gagnante, catalogue illisible), chaque
 * opération appelle la bonne méthode du pont et transmet la langue, une seule opération
 * à la fois, « busy » / « declined » / « cancelled » sans état d'erreur, suppression qui
 * réactive le slug dans les préférences, import refusé avec ses problèmes.
 * « Installer le pack » (installMany, T-0016) : un module à la fois dans l'ordre, refus
 * propre au module sans arrêt, arrêt sur un refus qui toucherait les suivants ou à la
 * perte des droits d'édition (fermer le Market, lui, ne l'arrête pas), packBusy toujours
 * relâché, une seule relecture à la fin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleInfo, ModuleLintIssue } from '@shared/cosintModules'
import type { MarketImportResult, MarketListResult, MarketModuleItem, MarketOpResult } from '@shared/moduleMarket'
import { marketAddonId, marketApi, marketModuleId, useMarket } from '@/store/market'
import { useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'
import { setLocale } from '@/i18n'

function item(slug: string, extra: Partial<MarketModuleItem> = {}): MarketModuleItem {
  return {
    slug,
    source: 'market',
    state: 'available',
    name: { fr: slug, en: slug },
    description: { fr: '', en: '' },
    notice: null,
    version: null,
    catalogVersion: '1.0.0',
    kind: 'domain',
    targets: ['domain'],
    entityTypes: [],
    domains: [],
    author: 'COSINT',
    license: 'MIT',
    bytes: 10,
    integrity: null,
    removable: false,
    ...extra
  }
}

interface Bridge {
  modulesMarketList: ReturnType<typeof vi.fn>
  modulesMarketInstall: ReturnType<typeof vi.fn>
  modulesMarketUpdate: ReturnType<typeof vi.fn>
  modulesDelete: ReturnType<typeof vi.fn>
  modulesImportFolder: ReturnType<typeof vi.fn>
}

function stubBridge(over: Partial<Bridge> = {}): Bridge {
  const list: MarketListResult = { ok: true, modules: [item('rdap_ip')], pythonReady: true }
  const ok: MarketOpResult = { ok: true, slug: 'rdap_ip', version: '1.0.0' }
  const bridge: Bridge = {
    modulesMarketList: vi.fn(async () => list),
    modulesMarketInstall: vi.fn(async () => ok),
    modulesMarketUpdate: vi.fn(async () => ok),
    modulesDelete: vi.fn(async () => ({ ok: true, slug: 'rdap_ip', version: null })),
    modulesImportFolder: vi.fn(async () => ({ ok: true, slug: 'mon_module', name: 'Mon module', version: '0.1.0' })),
    ...over
  }
  vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), cosint: bridge })
  return bridge
}

function resetStore(): void {
  useMarket.setState({
    open: false,
    tab: 'catalogue',
    fileRunner: null,
    selectedId: null,
    query: '',
    segment: 'all',
    kindFilter: null,
    stateFilter: null,
    sort: 'relevance',
    modules: [],
    pythonReady: false,
    loading: false,
    loadError: null,
    busySlug: null,
    packBusy: null,
    importing: false,
    importIssues: null,
    importError: null,
    lintBySlug: {},
    lintingSlug: null,
    canEdit: true
  })
}

beforeEach(() => {
  setLocale('fr')
  resetStore()
})

afterEach(() => {
  vi.unstubAllGlobals()
  useSettings.setState({ disabledModules: [] })
  setLocale('fr')
})

describe('sans pont preload', () => {
  it('chaque action échoue proprement, sans changer l’état', async () => {
    expect(marketApi()).toBeNull()
    const before = { ...useMarket.getState() }
    await useMarket.getState().refresh()
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'market-unavailable' })
    expect(await useMarket.getState().update('rdap_ip')).toEqual({ ok: false, error: 'market-unavailable' })
    expect(await useMarket.getState().remove('rdap_ip')).toEqual({ ok: false, error: 'market-unavailable' })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: false, error: 'market-unavailable' })
    const after = useMarket.getState()
    expect(after.busySlug).toBeNull()
    expect(after.importing).toBe(false)
    expect(after.loadError).toBeNull()
    expect(after.modules).toEqual(before.modules)
  })

  it('pont incomplet (une méthode manquante) : traité comme absent', () => {
    vi.stubGlobal('window', { cosint: { modulesMarketList: async () => ({ ok: true, modules: [], pythonReady: true }) } })
    expect(marketApi()).toBeNull()
  })
})

describe('ouverture, sélection, filtres', () => {
  it('valeurs par défaut : fermé, tri par pertinence, éditeur', () => {
    const s = useMarket.getState()
    expect(s).toMatchObject({ open: false, tab: 'catalogue', selectedId: null, segment: 'all', kindFilter: null, stateFilter: null, sort: 'relevance', canEdit: true, fileRunner: null, packBusy: null })
  })

  it('openMarket ouvre, sélectionne la fiche demandée et lit la liste', async () => {
    const bridge = stubBridge()
    useMarket.getState().openMarket('module:rdap_ip')
    expect(useMarket.getState()).toMatchObject({ open: true, selectedId: 'module:rdap_ip', loading: true })
    await vi.waitFor(() => expect(useMarket.getState().loading).toBe(false))
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
    expect(useMarket.getState().modules.map((m) => m.slug)).toEqual(['rdap_ip'])
    useMarket.getState().openMarket()
    expect(useMarket.getState().selectedId).toBeNull()
    await vi.waitFor(() => expect(useMarket.getState().loading).toBe(false))
  })

  it('openMarket ouvre toujours le Catalogue, même après un autre onglet', () => {
    useMarket.getState().openTab('env')
    expect(useMarket.getState()).toMatchObject({ open: true, tab: 'env', selectedId: null })
    useMarket.getState().closeMarket()
    useMarket.getState().openMarket()
    expect(useMarket.getState()).toMatchObject({ open: true, tab: 'catalogue', selectedId: null })
  })

  it('openTab : Environnement ou Créer un module, sans fiche ; lit la liste ; onglet inconnu → Catalogue', async () => {
    const bridge = stubBridge()
    useMarket.setState({ selectedId: 'module:rdap_ip' })
    useMarket.getState().openTab('env')
    expect(useMarket.getState()).toMatchObject({ open: true, tab: 'env', selectedId: null, loading: true })
    await vi.waitFor(() => expect(useMarket.getState().loading).toBe(false))
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
    useMarket.getState().openTab('create')
    expect(useMarket.getState().tab).toBe('create')
    await vi.waitFor(() => expect(useMarket.getState().loading).toBe(false))
    useMarket.getState().openTab('modules' as never)
    expect(useMarket.getState().tab).toBe('catalogue')
    await vi.waitFor(() => expect(useMarket.getState().loading).toBe(false))
  })

  it('setTab change d’onglet sans fermer ni perdre la fiche, la recherche ou les filtres', () => {
    useMarket.setState({ open: true, selectedId: 'addon:sherlock', query: 'ip', segment: 'addon' })
    useMarket.getState().setTab('create')
    expect(useMarket.getState()).toMatchObject({ open: true, tab: 'create', selectedId: 'addon:sherlock', query: 'ip', segment: 'addon' })
    useMarket.getState().setTab('catalogue')
    expect(useMarket.getState()).toMatchObject({ tab: 'catalogue', selectedId: 'addon:sherlock' })
    useMarket.getState().setTab('addons' as never)
    expect(useMarket.getState().tab).toBe('catalogue')
  })

  it('clic droit sur un add-on non prêt : Catalogue, fiche de l’add-on en détails', () => {
    expect(marketAddonId('exiftool')).toBe('addon:exiftool')
    useMarket.setState({ tab: 'env', segment: 'module' })
    useMarket.getState().openMarket(marketAddonId('exiftool'))
    // Les filtres ne masquent pas la fiche : la vue détails ne dépend que de selectedId.
    expect(useMarket.getState()).toMatchObject({ open: true, tab: 'catalogue', selectedId: 'addon:exiftool', segment: 'module' })
  })

  it('ouvrir le Market charge aussi le statut et la liste du moteur (bandeau, « Vérifier »)', () => {
    const real = useModules.getState().ensureLoaded
    const ensureLoaded = vi.fn()
    useModules.setState({ ensureLoaded })
    try {
      useMarket.getState().openMarket()
      useMarket.getState().openTab('env')
      expect(ensureLoaded).toHaveBeenCalledTimes(2)
    } finally {
      useModules.setState({ ensureLoaded: real })
    }
  })

  it('« Analyser un fichier… » : action publiée par le tableau, retirée en le quittant', () => {
    const runner = vi.fn()
    useMarket.getState().setFileRunner(runner)
    useMarket.getState().fileRunner?.('exiftool')
    expect(runner).toHaveBeenCalledWith('exiftool')
    useMarket.getState().setFileRunner(null)
    expect(useMarket.getState().fileRunner).toBeNull()
    useMarket.getState().setFileRunner('nope' as never)
    expect(useMarket.getState().fileRunner).toBeNull()
  })

  it('closeMarket referme la fiche mais garde recherche et filtres', () => {
    useMarket.setState({ open: true, selectedId: 'addon:sherlock' })
    const s = useMarket.getState()
    s.setQuery('ip')
    s.setSegment('module')
    s.setKindFilter('domain')
    s.setStateFilter('update')
    s.setSort('name')
    s.closeMarket()
    expect(useMarket.getState()).toMatchObject({
      open: false,
      selectedId: null,
      query: 'ip',
      segment: 'module',
      kindFilter: 'domain',
      stateFilter: 'update',
      sort: 'name'
    })
    useMarket.getState().clearFilters()
    expect(useMarket.getState()).toMatchObject({ query: '', segment: 'all', kindFilter: null, stateFilter: null, sort: 'name' })
  })

  it('select et setCanEdit', () => {
    useMarket.getState().select('module:gleif_lei')
    expect(useMarket.getState().selectedId).toBe('module:gleif_lei')
    useMarket.getState().setCanEdit(false)
    expect(useMarket.getState().canEdit).toBe(false)
    useMarket.getState().setCanEdit(true)
    expect(useMarket.getState().canEdit).toBe(true)
    expect(marketModuleId('rdap_ip')).toBe('module:rdap_ip')
  })

  it('visiteur : le Market ne s’ouvre pas, et se referme si le rôle change', () => {
    useMarket.getState().setCanEdit(false)
    useMarket.getState().openMarket()
    expect(useMarket.getState().open).toBe(false)
    useMarket.getState().openTab('env')
    expect(useMarket.getState().open).toBe(false)
    useMarket.getState().setCanEdit(true)
    useMarket.getState().openMarket()
    expect(useMarket.getState().open).toBe(true)
    useMarket.getState().setCanEdit(false)
    expect(useMarket.getState().open).toBe(false)
    useMarket.getState().setCanEdit(true)
  })
})

describe('refresh', () => {
  it('liste et état de Python', async () => {
    stubBridge({
      modulesMarketList: vi.fn(async () => ({ ok: true, modules: [item('a_mod'), item('b_mod')], pythonReady: false }))
    })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ pythonReady: false, loading: false, loadError: null })
    expect(useMarket.getState().modules.length).toBe(2)
  })

  it('catalogue illisible : erreur conservée, liste vidée, nouvelle tentative possible', async () => {
    const list = vi.fn<() => Promise<MarketListResult>>(async () => ({ ok: false, error: 'market-unavailable' }))
    stubBridge({ modulesMarketList: list })
    useMarket.setState({ modules: [item('ancien')] })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ loadError: 'market-unavailable', modules: [], loading: false })
    list.mockResolvedValueOnce({ ok: true, modules: [item('rdap_ip')], pythonReady: true })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ loadError: null, pythonReady: true })
    expect(useMarket.getState().modules.length).toBe(1)
  })

  it('exception ou réponse hors contrat : erreur disque, jamais de plantage', async () => {
    stubBridge({ modulesMarketList: vi.fn(async () => { throw new Error('ipc') }) })
    await useMarket.getState().refresh()
    expect(useMarket.getState().loadError).toBe('io')
    stubBridge({ modulesMarketList: vi.fn(async () => ({ ok: false, error: 'pas-un-code' })) })
    await useMarket.getState().refresh()
    expect(useMarket.getState().loadError).toBe('io')
  })

  it('deux lectures qui se chevauchent : seule la plus récente est appliquée', async () => {
    let resolveFirst: (value: MarketListResult) => void = () => undefined
    const list = vi
      .fn<() => Promise<MarketListResult>>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(async () => ({ ok: true, modules: [item('recent')], pythonReady: true }))
    stubBridge({ modulesMarketList: list })
    const first = useMarket.getState().refresh()
    await useMarket.getState().refresh()
    resolveFirst({ ok: true, modules: [item('perime')], pythonReady: false })
    await first
    expect(useMarket.getState().modules.map((m) => m.slug)).toEqual(['recent'])
    expect(useMarket.getState()).toMatchObject({ pythonReady: true, loading: false })
  })

  it('fiche ouverte d’un module disparu : retour à la grille ; une fiche d’add-on reste', async () => {
    stubBridge()
    useMarket.setState({ selectedId: 'module:supprime' })
    await useMarket.getState().refresh()
    expect(useMarket.getState().selectedId).toBeNull()
    useMarket.setState({ selectedId: 'addon:sherlock' })
    await useMarket.getState().refresh()
    expect(useMarket.getState().selectedId).toBe('addon:sherlock')
  })
})

describe('opérations de module', () => {
  it('install : appelle modulesMarketInstall(slug), sans langue, puis relit la liste', async () => {
    const bridge = stubBridge()
    const result = await useMarket.getState().install('rdap_ip')
    expect(result).toEqual({ ok: true, slug: 'rdap_ip', version: '1.0.0' })
    expect(bridge.modulesMarketInstall).toHaveBeenCalledWith('rdap_ip')
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
    expect(useMarket.getState().busySlug).toBeNull()
  })

  it('update et remove transmettent la langue de l’interface', async () => {
    const bridge = stubBridge()
    setLocale('pl')
    await useMarket.getState().update('rdap_ip')
    expect(bridge.modulesMarketUpdate).toHaveBeenCalledWith('rdap_ip', 'pl')
    setLocale('en')
    await useMarket.getState().remove('rdap_ip')
    expect(bridge.modulesDelete).toHaveBeenCalledWith('rdap_ip', 'en')
    expect(bridge.modulesMarketInstall).not.toHaveBeenCalled()
  })

  it('opération en cours : busySlug posé pendant l’appel, toute autre opération refusée « busy »', async () => {
    let finish: (value: MarketOpResult) => void = () => undefined
    const bridge = stubBridge({
      modulesMarketInstall: vi.fn(() => new Promise<MarketOpResult>((resolve) => { finish = resolve }))
    })
    const pending = useMarket.getState().install('rdap_ip')
    expect(useMarket.getState().busySlug).toBe('rdap_ip')
    expect(await useMarket.getState().install('gleif_lei')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().remove('gleif_lei')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: false, error: 'busy' })
    expect(bridge.modulesMarketInstall).toHaveBeenCalledTimes(1)
    expect(bridge.modulesDelete).not.toHaveBeenCalled()
    expect(bridge.modulesImportFolder).not.toHaveBeenCalled()
    finish({ ok: true, slug: 'rdap_ip', version: '1.0.0' })
    await pending
    expect(useMarket.getState().busySlug).toBeNull()
  })

  it('réponse « busy » du main (recherche en cours) : état inchangé, liste non relue', async () => {
    const bridge = stubBridge({ modulesDelete: vi.fn(async () => ({ ok: false, error: 'busy' })) })
    useMarket.setState({ modules: [item('rdap_ip', { state: 'installed', version: '1.0.0', removable: true })], selectedId: 'module:rdap_ip' })
    useSettings.setState({ disabledModules: ['rdap_ip'] })
    const before = useMarket.getState().modules
    expect(await useMarket.getState().remove('rdap_ip')).toEqual({ ok: false, error: 'busy' })
    const s = useMarket.getState()
    expect(s.modules).toBe(before)
    expect(s).toMatchObject({ busySlug: null, loadError: null, importError: null, importIssues: null, selectedId: 'module:rdap_ip' })
    expect(bridge.modulesMarketList).not.toHaveBeenCalled()
    // Le slug n'est réactivé qu'après une suppression RÉUSSIE.
    expect(useSettings.getState().disabledModules).toEqual(['rdap_ip'])
  })

  it('« declined » et « cancelled » : aucun état d’erreur', async () => {
    stubBridge({
      modulesDelete: vi.fn(async () => ({ ok: false, error: 'declined' })),
      modulesMarketUpdate: vi.fn(async () => ({ ok: false, error: 'declined' })),
      modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'cancelled' }))
    })
    expect(await useMarket.getState().remove('rdap_ip')).toEqual({ ok: false, error: 'declined' })
    expect(await useMarket.getState().update('rdap_ip')).toEqual({ ok: false, error: 'declined' })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: false, error: 'cancelled' })
    expect(useMarket.getState()).toMatchObject({ loadError: null, importError: null, importIssues: null, busySlug: null, importing: false })
  })

  it('remove réussi : le slug est réactivé dans disabledModules', async () => {
    stubBridge()
    useSettings.setState({ disabledModules: ['rdap_ip', 'autre_mod'] })
    const result = await useMarket.getState().remove('rdap_ip')
    expect(result.ok).toBe(true)
    expect(useSettings.getState().disabledModules).toEqual(['autre_mod'])
  })

  it('exception ou réponse hors contrat du pont : erreur disque, verrou relâché', async () => {
    stubBridge({ modulesMarketInstall: vi.fn(async () => { throw new Error('ipc') }) })
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'io' })
    expect(useMarket.getState().busySlug).toBeNull()
    stubBridge({ modulesMarketInstall: vi.fn(async () => ({ ok: false, error: 'inconnu' })) })
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'io' })
    stubBridge({ modulesMarketInstall: vi.fn(async () => null) })
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'io' })
  })
})

describe('import d’un dossier', () => {
  it('transmet la langue ; réussi : liste relue, module ouvert, filtres levés', async () => {
    const bridge = stubBridge({
      modulesMarketList: vi.fn(async () => ({
        ok: true,
        modules: [item('mon_module', { source: 'personal', state: 'personal', removable: true })],
        pythonReady: true
      }))
    })
    setLocale('en')
    useMarket.setState({ stateFilter: 'update', query: 'ip', segment: 'addon' })
    const result = await useMarket.getState().importFolder()
    expect(result).toEqual({ ok: true, slug: 'mon_module', name: 'Mon module', version: '0.1.0' })
    expect(bridge.modulesImportFolder).toHaveBeenCalledWith('en')
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
    expect(useMarket.getState()).toMatchObject({
      selectedId: 'module:mon_module',
      stateFilter: null,
      query: '',
      segment: 'all',
      importing: false,
      importIssues: null,
      importError: null
    })
  })

  it('import en cours : drapeau posé pendant l’appel, opérations de module refusées', async () => {
    let finish: (value: MarketImportResult) => void = () => undefined
    stubBridge({ modulesImportFolder: vi.fn(() => new Promise<MarketImportResult>((resolve) => { finish = resolve })) })
    const pending = useMarket.getState().importFolder()
    expect(useMarket.getState().importing).toBe(true)
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'busy' })
    finish({ ok: false, error: 'cancelled' })
    await pending
    expect(useMarket.getState().importing).toBe(false)
  })

  it('refusé par la vérification : motif et problèmes conservés jusqu’à fermeture', async () => {
    const issues: ModuleLintIssue[] = [
      { code: 'P001', severity: 'error', message: 'donnée personnelle', file: 'module.py', line: 12 },
      { code: 'W010', severity: 'warning', message: 'niveau abaissé' }
    ]
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'lint-failed', issues })) })
    const result = await useMarket.getState().importFolder()
    expect(result).toEqual({ ok: false, error: 'lint-failed', issues })
    expect(useMarket.getState()).toMatchObject({ importError: 'lint-failed', importIssues: issues, importing: false, selectedId: null })
    useMarket.getState().clearImportResult()
    expect(useMarket.getState()).toMatchObject({ importError: null, importIssues: null })
  })

  it('refusé sans liste de problèmes (lien symbolique, dossier trop gros) : motif seul', async () => {
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'symlink' })) })
    await useMarket.getState().importFolder()
    expect(useMarket.getState()).toMatchObject({ importError: 'symlink', importIssues: [] })
  })

  it('un nouvel import efface le compte rendu précédent', async () => {
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'cancelled' })) })
    useMarket.setState({ importError: 'lint-failed', importIssues: [] })
    await useMarket.getState().importFolder()
    expect(useMarket.getState()).toMatchObject({ importError: null, importIssues: null })
  })
})

describe('seconde relecture : listes relues, réponses du main revalidées', () => {
  const realRefresh = useModules.getState().refresh
  let panelRefresh: ReturnType<typeof vi.fn>

  beforeEach(() => {
    panelRefresh = vi.fn(async () => undefined)
    useModules.setState({ refresh: panelRefresh as unknown as typeof realRefresh })
  })

  afterEach(() => {
    useModules.setState({ refresh: realRefresh })
  })

  it('« Actualiser » : liste du moteur relue de force, puis celle du Market', async () => {
    const order: string[] = []
    panelRefresh.mockImplementation(async () => {
      order.push('moteur')
    })
    const bridge = stubBridge({
      modulesMarketList: vi.fn(async () => {
        order.push('market')
        return { ok: true, modules: [item('rdap_ip')], pythonReady: true }
      })
    })
    await useMarket.getState().refreshAll()
    expect(panelRefresh).toHaveBeenCalledWith(true)
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['moteur', 'market'])
    expect(useMarket.getState().modules.map((m) => m.slug)).toEqual(['rdap_ip'])
  })

  it('import réussi depuis un autre onglet : retour au Catalogue, sur la fiche importée', async () => {
    stubBridge()
    useMarket.setState({ open: true, tab: 'create' })
    await useMarket.getState().importFolder()
    expect(useMarket.getState()).toMatchObject({ tab: 'catalogue', selectedId: marketModuleId('mon_module') })
  })

  it('chaque opération réussie relit aussi la liste du moteur (forcée)', async () => {
    const bridge = stubBridge()
    await useMarket.getState().install('rdap_ip')
    await useMarket.getState().update('rdap_ip')
    await useMarket.getState().remove('rdap_ip')
    await useMarket.getState().importFolder()
    expect(panelRefresh).toHaveBeenCalledTimes(4)
    for (const call of panelRefresh.mock.calls) expect(call).toEqual([true])
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(4)
  })

  it('opération refusée : la liste du moteur n’est pas relue', async () => {
    stubBridge({
      modulesMarketInstall: vi.fn(async () => ({ ok: false, error: 'io' })),
      modulesDelete: vi.fn(async () => ({ ok: false, error: 'declined' })),
      modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'lint-failed', issues: [] }))
    })
    await useMarket.getState().install('rdap_ip')
    await useMarket.getState().remove('rdap_ip')
    await useMarket.getState().importFolder()
    expect(panelRefresh).not.toHaveBeenCalled()
  })

  it('refus révélant une liste périmée : la liste du Market est relue, sans état d’erreur', async () => {
    for (const error of ['already-installed', 'not-installed', 'up-to-date', 'unknown-module', 'slug-conflict', 'integrity'] as const) {
      resetStore()
      const bridge = stubBridge({ modulesMarketUpdate: vi.fn(async () => ({ ok: false, error })) })
      useMarket.setState({ modules: [item('perime', { state: 'update' })] })
      expect(await useMarket.getState().update('perime'), error).toEqual({ ok: false, error })
      expect(bridge.modulesMarketList, error).toHaveBeenCalledTimes(1)
      expect(useMarket.getState().modules.map((m) => m.slug), error).toEqual(['rdap_ip'])
      expect(useMarket.getState(), error).toMatchObject({ busySlug: null, loadError: null, importError: null })
    }
    expect(panelRefresh).not.toHaveBeenCalled()
  })

  it('liste : une entrée hors contrat est écartée, les autres restent affichables', async () => {
    stubBridge({
      modulesMarketList: vi.fn(async () => ({
        ok: true,
        modules: [null, 'rdap_ip', { slug: 'sans_texte' }, { ...item('bancal'), domains: 'example.org' }, item('gleif_lei')],
        pythonReady: true
      }))
    })
    await useMarket.getState().refresh()
    expect(useMarket.getState().modules.map((m) => m.slug)).toEqual(['gleif_lei'])
    expect(useMarket.getState().loadError).toBeNull()
  })

  it('import réussi sans nom lisible : le nom retenu est l’identifiant, jamais « undefined »', async () => {
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: true, slug: 'mon_module' })) })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: true, slug: 'mon_module', name: 'mon_module', version: '' })
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: true, slug: '', name: 'x', version: '1' })) })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: false, error: 'io' })
  })

  it('import refusé : problèmes hors contrat écartés, nombre borné', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ code: `E${i}`, severity: 'error', message: `m${i}` }))
    stubBridge({
      modulesImportFolder: vi.fn(async () => ({
        ok: false,
        error: 'lint-failed',
        issues: [null, 'texte', { code: 'X1' }, { message: 'sans code', severity: 'autre', line: -2, file: 7 }, ...many]
      }))
    })
    const result = await useMarket.getState().importFolder()
    const issues = useMarket.getState().importIssues ?? []
    expect(issues.length).toBe(50)
    expect(issues[0]).toEqual({ code: 'unknown', severity: 'error', message: 'sans code' })
    expect(issues[1]).toEqual({ code: 'E0', severity: 'error', message: 'm0' })
    expect(result).toEqual({ ok: false, error: 'lint-failed', issues })
    stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error: 'lint-failed', issues: 'pas une liste' })) })
    await useMarket.getState().importFolder()
    expect(useMarket.getState()).toMatchObject({ importError: 'lint-failed', importIssues: [] })
  })
})

describe('correctifs de la revue finale', () => {
  it('état de Python INCONNU tant que la liste n’est pas lue, et de nouveau après un échec', async () => {
    // Avant : false par défaut et jamais remis à jour après un échec → « Préparez
    // l’environnement Python » affiché alors que Python est prêt.
    useMarket.setState({ pythonReady: null })
    const list = vi.fn(async (): Promise<MarketListResult> => ({ ok: true, modules: [item('rdap_ip')], pythonReady: true }))
    stubBridge({ modulesMarketList: list })
    await useMarket.getState().refresh()
    expect(useMarket.getState().pythonReady).toBe(true)
    list.mockResolvedValueOnce({ ok: false, error: 'market-unavailable' })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ pythonReady: null, loadError: 'market-unavailable' })
    list.mockRejectedValueOnce(new Error('boom'))
    useMarket.setState({ pythonReady: false })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ pythonReady: null, loadError: 'io' })
  })

  it('l’état initial du store ne prétend pas que Python manque', async () => {
    vi.resetModules()
    const fresh = await import('@/store/market')
    expect(fresh.useMarket.getState().pythonReady).toBeNull()
  })

  it('liste en échec avec une fiche de module ouverte : la sélection est levée (un seul Échap ferme)', async () => {
    const list = vi.fn(async (): Promise<MarketListResult> => ({ ok: false, error: 'io' }))
    stubBridge({ modulesMarketList: list })
    useMarket.setState({ selectedId: 'module:rdap_ip' })
    await useMarket.getState().refresh()
    expect(useMarket.getState()).toMatchObject({ selectedId: null, loadError: 'io', modules: [] })
    // La fiche d'un add-on ne dépend pas de cette liste : elle reste ouverte.
    useMarket.setState({ selectedId: 'addon:sherlock' })
    await useMarket.getState().refresh()
    expect(useMarket.getState().selectedId).toBe('addon:sherlock')
    list.mockRejectedValueOnce(new Error('boom'))
    useMarket.setState({ selectedId: 'module:rdap_ip' })
    await useMarket.getState().refresh()
    expect(useMarket.getState().selectedId).toBeNull()
  })

  it('import : « busy », Python non prêt, catalogue illisible, disque, verrou → aucun compte rendu persistant', async () => {
    for (const error of ['busy', 'python-not-ready', 'market-unavailable', 'io', 'locked', 'invalid-request'] as const) {
      stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error })) })
      expect(await useMarket.getState().importFolder(), error).toEqual({ ok: false, error })
      expect(useMarket.getState(), error).toMatchObject({ importError: null, importIssues: null, importing: false })
    }
    // Refus du dossier lui-même : compte rendu conservé jusqu'à fermeture.
    for (const error of ['source-invalid', 'too-large', 'forbidden-file', 'slug-conflict', 'tier-refused', 'integrity'] as const) {
      stubBridge({ modulesImportFolder: vi.fn(async () => ({ ok: false, error })) })
      await useMarket.getState().importFolder()
      expect(useMarket.getState(), error).toMatchObject({ importError: error, importIssues: [] })
    }
  })
})

describe('« Vérifier » : résultat tenu par le store', () => {
  const realRefresh = useModules.getState().refresh
  const issue: ModuleLintIssue = { code: 'E001', severity: 'error', message: 'manifeste invalide' }
  const warning: ModuleLintIssue = { code: 'W001', severity: 'warning', message: 'description courte' }

  function userModule(state: ModuleInfo['state']): ModuleInfo {
    return {
      slug: 'mon_module',
      name: 'Mon module',
      version: '0.1.0',
      kind: 'username',
      targets: ['username'],
      tier: 'local',
      state,
      origin: 'user',
      description: '',
      author: '',
      domains: [],
      issues: state === 'refused' ? [issue] : []
    }
  }

  /** Pont du Market + pont des modules avec `modulesLint`. */
  function stubLint(modulesLint: (slug: string) => Promise<unknown>): { bridge: Bridge; lint: ReturnType<typeof vi.fn> } {
    const bridge = stubBridge()
    const lint = vi.fn(modulesLint)
    Object.assign(bridge, {
      modulesStatus: vi.fn(),
      modulesList: vi.fn(),
      modulesLookup: vi.fn(),
      onModuleEvent: vi.fn(() => () => {}),
      modulesLint: lint
    })
    return { bridge, lint }
  }

  let engineRefresh: ReturnType<typeof vi.fn>
  beforeEach(() => {
    engineRefresh = vi.fn(async () => {})
    useModules.setState({ refresh: engineRefresh as unknown as typeof realRefresh, modules: [] })
  })
  afterEach(() => {
    useModules.setState({ refresh: realRefresh, modules: [] })
  })

  it('module refusé désormais conforme : les listes sont relues (le badge « Refusé » suit)', async () => {
    const { bridge, lint } = stubLint(async () => ({ ok: true, issues: [] }))
    useModules.setState({ modules: [userModule('refused')] })
    await useMarket.getState().lint('mon_module')
    expect(lint).toHaveBeenCalledWith('mon_module')
    expect(useMarket.getState()).toMatchObject({ lintingSlug: null, lintBySlug: { mon_module: { ok: true, issues: [] } } })
    // Sans le correctif : aucune relecture, la fiche restait « Refusé » à côté de « Aucun problème ».
    expect(engineRefresh).toHaveBeenCalledWith(true)
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
  })

  it('module accepté désormais en erreur : relu aussi', async () => {
    const { bridge } = stubLint(async () => ({ ok: false, issues: [issue] }))
    useModules.setState({ modules: [userModule('declared')] })
    await useMarket.getState().lint('mon_module')
    expect(useMarket.getState().lintBySlug.mon_module).toEqual({ ok: false, issues: [issue] })
    expect(engineRefresh).toHaveBeenCalledTimes(1)
    expect(bridge.modulesMarketList).toHaveBeenCalledTimes(1)
  })

  it('verdict conforme à l’état affiché, ou vérification en échec : aucune relecture', async () => {
    const { bridge, lint } = stubLint(async () => ({ ok: true, issues: [warning] }))
    useModules.setState({ modules: [userModule('declared')] })
    await useMarket.getState().lint('mon_module')
    expect(useMarket.getState().lintBySlug.mon_module).toEqual({ ok: true, issues: [warning] })

    useModules.setState({ modules: [userModule('refused')] })
    lint.mockResolvedValueOnce({ ok: false, issues: [issue] })
    await useMarket.getState().lint('mon_module')

    // Appel rejeté ou réponse hors contrat : « vérification impossible », rien à en déduire.
    lint.mockRejectedValueOnce(new Error('boom'))
    await useMarket.getState().lint('mon_module')
    expect(useMarket.getState()).toMatchObject({ lintingSlug: null, lintBySlug: { mon_module: { ok: false, issues: [] } } })
    lint.mockResolvedValueOnce(null)
    await useMarket.getState().lint('mon_module')
    expect(useMarket.getState().lintBySlug.mon_module).toEqual({ ok: false, issues: [] })

    expect(engineRefresh).not.toHaveBeenCalled()
    expect(bridge.modulesMarketList).not.toHaveBeenCalled()
  })

  it('une vérification à la fois ; le résultat survit au changement d’onglet, pas à la fermeture', async () => {
    let finish: (value: unknown) => void = () => {}
    const { lint } = stubLint(() => new Promise((resolve) => (finish = resolve)))
    useMarket.setState({ open: true, selectedId: 'module:mon_module' })
    const pending = useMarket.getState().lint('mon_module')
    expect(useMarket.getState().lintingSlug).toBe('mon_module')
    await useMarket.getState().lint('autre')
    expect(lint).toHaveBeenCalledTimes(1)
    finish({ ok: false, issues: [issue] })
    await pending

    useMarket.getState().setTab('env')
    useMarket.getState().setTab('catalogue')
    expect(useMarket.getState()).toMatchObject({ selectedId: 'module:mon_module', lintBySlug: { mon_module: { ok: false, issues: [issue] } } })
    useMarket.getState().closeMarket()
    expect(useMarket.getState().lintBySlug).toEqual({})
  })

  it('sans pont des modules : sans effet', async () => {
    stubBridge()
    await useMarket.getState().lint('mon_module')
    expect(useMarket.getState()).toMatchObject({ lintingSlug: null, lintBySlug: {} })
  })
})

describe('« Installer le pack » : installMany', () => {
  const realRefresh = useModules.getState().refresh
  let panelRefresh: ReturnType<typeof vi.fn>
  /** Journal partagé : installations, relectures du Market et du moteur, dans l'ordre. */
  let events: string[]

  beforeEach(() => {
    events = []
    panelRefresh = vi.fn(async () => {
      events.push('moteur')
    })
    useModules.setState({ refresh: panelRefresh as unknown as typeof realRefresh })
  })

  afterEach(() => {
    useModules.setState({ refresh: realRefresh })
  })

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  function okFor(slug: string): MarketOpResult {
    return { ok: true, slug, version: '1.0.0' }
  }

  /**
   * Pont simulé : réponse choisie par slug (succès sinon). Trace l'état du store vu par
   * chaque installation et vérifie qu'il n'y en a jamais deux à la fois.
   */
  function stubInstalls(answers: Record<string, MarketOpResult | Promise<MarketOpResult>> = {}) {
    let inFlight = 0
    let maxInFlight = 0
    const seen: { slug: string; packBusy: string | null; busySlug: string | null }[] = []
    const install = vi.fn(async (slug: string): Promise<MarketOpResult> => {
      events.push(`install:${slug}`)
      const s = useMarket.getState()
      seen.push({ slug, packBusy: s.packBusy, busySlug: s.busySlug })
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        return await (answers[slug] ?? okFor(slug))
      } finally {
        inFlight -= 1
      }
    })
    const list = vi.fn(async (): Promise<MarketListResult> => {
      events.push('market')
      return { ok: true, modules: [item('rdap_ip')], pythonReady: true }
    })
    const bridge = stubBridge({ modulesMarketInstall: install, modulesMarketList: list })
    return { bridge, install, seen, maxInFlight: () => maxInFlight }
  }

  it('un module à la fois, dans l’ordre ; les listes relues une seule fois, à la fin', async () => {
    const { install, seen, maxInFlight } = stubInstalls()
    const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo', 'gleif_lei'], 'ip')
    expect(result).toEqual({ installed: ['rdap_ip', 'ipwhois_geo', 'gleif_lei'], failed: [], stopped: false })
    expect(install.mock.calls.map((call) => call[0])).toEqual(['rdap_ip', 'ipwhois_geo', 'gleif_lei'])
    expect(maxInFlight()).toBe(1)
    // Aucune relecture entre deux modules : Market puis moteur (forcé), une fois chacun.
    expect(events).toEqual(['install:rdap_ip', 'install:ipwhois_geo', 'install:gleif_lei', 'market', 'moteur'])
    expect(panelRefresh).toHaveBeenCalledTimes(1)
    expect(panelRefresh).toHaveBeenCalledWith(true)
    // Pendant chaque installation : le pack ET le module en cours (progression).
    expect(seen).toEqual([
      { slug: 'rdap_ip', packBusy: 'ip', busySlug: 'rdap_ip' },
      { slug: 'ipwhois_geo', packBusy: 'ip', busySlug: 'ipwhois_geo' },
      { slug: 'gleif_lei', packBusy: 'ip', busySlug: 'gleif_lei' }
    ])
    expect(useMarket.getState()).toMatchObject({ packBusy: null, busySlug: null })
  })

  it('packBusy posé avant le premier await, relâché à la fin', async () => {
    const first = deferred<MarketOpResult>()
    stubInstalls({ rdap_ip: first.promise })
    const pending = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    expect(useMarket.getState()).toMatchObject({ packBusy: 'ip', busySlug: 'rdap_ip' })
    first.resolve(okFor('rdap_ip'))
    expect((await pending).installed).toEqual(['rdap_ip', 'ipwhois_geo'])
    expect(useMarket.getState().packBusy).toBeNull()
  })

  it('un refus propre au module n’arrête pas les suivants', async () => {
    const { install } = stubInstalls({
      ipwhois_geo: { ok: false, error: 'already-installed' },
      gleif_lei: { ok: false, error: 'slug-conflict' },
      btc_address: { ok: false, error: 'unknown-module' }
    })
    const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo', 'gleif_lei', 'btc_address', 'fr_address_geocode'], 'places')
    expect(result).toEqual({
      installed: ['rdap_ip', 'fr_address_geocode'],
      failed: [
        { slug: 'ipwhois_geo', error: 'already-installed' },
        { slug: 'gleif_lei', error: 'slug-conflict' },
        { slug: 'btc_address', error: 'unknown-module' }
      ],
      stopped: false
    })
    expect(install).toHaveBeenCalledTimes(5)
    expect(events.filter((e) => e === 'market')).toHaveLength(1)
    expect(panelRefresh).toHaveBeenCalledTimes(1)
    expect(useMarket.getState().packBusy).toBeNull()
  })

  it('rien d’installé mais liste périmée : seule la liste du Market est relue, une fois', async () => {
    stubInstalls({
      rdap_ip: { ok: false, error: 'already-installed' },
      ipwhois_geo: { ok: false, error: 'already-installed' }
    })
    const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    expect(result.stopped).toBe(false)
    expect(result.installed).toEqual([])
    expect(events).toEqual(['install:rdap_ip', 'install:ipwhois_geo', 'market'])
    expect(panelRefresh).not.toHaveBeenCalled()
  })

  it('refus qui toucherait les suivants : arrêt, le dernier refus dit où et pourquoi', async () => {
    for (const error of ['busy', 'locked', 'market-unavailable', 'python-not-ready', 'symlink', 'io', 'declined', 'cancelled'] as const) {
      resetStore()
      events = []
      panelRefresh.mockClear()
      const { install } = stubInstalls({ ipwhois_geo: { ok: false, error } })
      const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo', 'gleif_lei'], 'ip')
      expect(result, error).toEqual({ installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error }], stopped: true })
      expect(install, error).toHaveBeenCalledTimes(2)
      // Un module a été installé : relecture des deux listes, une fois.
      expect(events, error).toEqual(['install:rdap_ip', 'install:ipwhois_geo', 'market', 'moteur'])
      expect(useMarket.getState(), error).toMatchObject({ packBusy: null, busySlug: null })
    }
  })

  it('exception ou réponse hors contrat du pont : « io », arrêt, packBusy relâché', async () => {
    const { install } = stubInstalls({ rdap_ip: Promise.reject(new Error('ipc')) })
    const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    expect(result).toEqual({ installed: [], failed: [{ slug: 'rdap_ip', error: 'io' }], stopped: true })
    expect(install).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['install:rdap_ip'])
    expect(useMarket.getState()).toMatchObject({ packBusy: null, busySlug: null })

    resetStore()
    stubInstalls({ rdap_ip: Promise.resolve(null as unknown as MarketOpResult) })
    expect(await useMarket.getState().installMany(['rdap_ip'], 'ip')).toEqual({
      installed: [],
      failed: [{ slug: 'rdap_ip', error: 'io' }],
      stopped: true
    })
    expect(useMarket.getState().packBusy).toBeNull()
  })

  it('relecture finale en échec : le bilan est rendu quand même, sans rejet, packBusy relâché', async () => {
    stubInstalls()
    panelRefresh.mockRejectedValueOnce(new Error('boom'))
    const result = await useMarket.getState().installMany(['rdap_ip'], 'ip')
    expect(result).toEqual({ installed: ['rdap_ip'], failed: [], stopped: false })
    expect(panelRefresh).toHaveBeenCalledTimes(1)
    expect(useMarket.getState()).toMatchObject({ packBusy: null, busySlug: null })
  })

  it('refus « busy » si une opération, un import ou un pack est déjà en cours', async () => {
    const cases: { state: Partial<ReturnType<typeof useMarket.getState>>; packBusy: string | null }[] = [
      { state: { busySlug: 'gleif_lei' }, packBusy: null },
      { state: { importing: true }, packBusy: null },
      { state: { packBusy: 'company' }, packBusy: 'company' }
    ]
    for (const { state, packBusy } of cases) {
      resetStore()
      const { install } = stubInstalls()
      useMarket.setState(state)
      const result = await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
      expect(result).toEqual({ installed: [], failed: [{ slug: 'rdap_ip', error: 'busy' }], stopped: true })
      expect(install).not.toHaveBeenCalled()
      expect(events).toEqual([])
      // Le pack refusé ne touche pas à celui qui tourne.
      expect(useMarket.getState().packBusy).toBe(packBusy)
    }
  })

  it('pendant le pack, toute opération unitaire est refusée, même entre deux modules', async () => {
    // Entre deux modules : packBusy posé, busySlug null.
    const { bridge, install } = stubInstalls()
    useMarket.setState({ packBusy: 'ip', busySlug: null })
    expect(await useMarket.getState().install('rdap_ip')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().update('rdap_ip')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().remove('rdap_ip')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().importFolder()).toEqual({ ok: false, error: 'busy' })
    expect(install).not.toHaveBeenCalled()
    expect(bridge.modulesMarketUpdate).not.toHaveBeenCalled()
    expect(bridge.modulesDelete).not.toHaveBeenCalled()
    expect(bridge.modulesImportFolder).not.toHaveBeenCalled()
    expect(useMarket.getState()).toMatchObject({ packBusy: 'ip', busySlug: null, importing: false })

    // Pendant une vraie boucle : un second pack et une installation seule sont refusés.
    resetStore()
    const first = deferred<MarketOpResult>()
    const again = stubInstalls({ rdap_ip: first.promise })
    const pending = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    expect(await useMarket.getState().install('gleif_lei')).toEqual({ ok: false, error: 'busy' })
    expect(await useMarket.getState().installMany(['gleif_lei'], 'company')).toEqual({
      installed: [],
      failed: [{ slug: 'gleif_lei', error: 'busy' }],
      stopped: true
    })
    first.resolve(okFor('rdap_ip'))
    expect(await pending).toEqual({ installed: ['rdap_ip', 'ipwhois_geo'], failed: [], stopped: false })
    expect(again.install.mock.calls.map((call) => call[0])).toEqual(['rdap_ip', 'ipwhois_geo'])
    // Pack fini : les opérations reprennent.
    expect((await useMarket.getState().install('gleif_lei')).ok).toBe(true)
  })

  it('fermer le Market (Échap, clic hors cadre, Paramètres, « Analyser un fichier… ») : le pack va au bout', async () => {
    const first = deferred<MarketOpResult>()
    const { install } = stubInstalls({ rdap_ip: first.promise })
    useMarket.setState({ open: true })
    const pending = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo', 'gleif_lei'], 'ip')
    useMarket.getState().closeMarket()
    expect(useMarket.getState()).toMatchObject({ open: false, packBusy: 'ip', busySlug: 'rdap_ip' })
    // Rouvert puis refermé pendant l'installation : toujours rien d'arrêté.
    useMarket.getState().openMarket()
    useMarket.getState().closeMarket()
    first.resolve(okFor('rdap_ip'))
    const result = await pending
    expect(result).toEqual({ installed: ['rdap_ip', 'ipwhois_geo', 'gleif_lei'], failed: [], stopped: false })
    expect(install.mock.calls.map((call) => call[0])).toEqual(['rdap_ip', 'ipwhois_geo', 'gleif_lei'])
    expect(useMarket.getState()).toMatchObject({ open: false, packBusy: null, busySlug: null })
  })

  it('droits d’édition perdus (tableau en visiteur) : le module en cours finit, les suivants ne sont pas lancés', async () => {
    const first = deferred<MarketOpResult>()
    const { install } = stubInstalls({ rdap_ip: first.promise })
    useMarket.setState({ open: true })
    const pending = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo', 'gleif_lei'], 'ip')
    useMarket.getState().setCanEdit(false)
    // Le Market se referme (un visiteur ne le voit jamais) ; le module commencé continue.
    expect(useMarket.getState()).toMatchObject({ open: false, canEdit: false, packBusy: 'ip', busySlug: 'rdap_ip' })
    first.resolve(okFor('rdap_ip'))
    const result = await pending
    // « cancelled » sur le premier module non commencé : le bilan annonce l'interruption
    // (marketPackToast, tests/marketPacks.test.ts).
    expect(result).toEqual({ installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'cancelled' }], stopped: true })
    expect(install).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['install:rdap_ip', 'market', 'moteur'])
    expect(useMarket.getState()).toMatchObject({ open: false, packBusy: null, busySlug: null })
  })

  it('lancé Market fermé (assistant du premier lancement) : la fenêtre ne l’arrête pas, la perte des droits si', async () => {
    const first = deferred<MarketOpResult>()
    stubInstalls({ rdap_ip: first.promise })
    useMarket.setState({ open: false })
    const pending = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    useMarket.getState().closeMarket()
    // Droits confirmés (tableau ouvert en éditeur) : rien ne change.
    useMarket.getState().setCanEdit(true)
    first.resolve(okFor('rdap_ip'))
    expect(await pending).toEqual({ installed: ['rdap_ip', 'ipwhois_geo'], failed: [], stopped: false })

    resetStore()
    const second = deferred<MarketOpResult>()
    stubInstalls({ rdap_ip: second.promise })
    const stopped = useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')
    useMarket.getState().setCanEdit(false)
    second.resolve(okFor('rdap_ip'))
    expect(await stopped).toEqual({ installed: ['rdap_ip'], failed: [{ slug: 'ipwhois_geo', error: 'cancelled' }], stopped: true })
  })

  it('perte des droits AVANT le pack : sans effet sur un pack lancé ensuite', async () => {
    useMarket.getState().setCanEdit(false)
    useMarket.setState({ canEdit: true })
    const { install } = stubInstalls()
    expect(await useMarket.getState().installMany(['rdap_ip', 'ipwhois_geo'], 'ip')).toEqual({
      installed: ['rdap_ip', 'ipwhois_geo'],
      failed: [],
      stopped: false
    })
    expect(install).toHaveBeenCalledTimes(2)
  })

  it('ne réactive pas un slug désactivé (comme install)', async () => {
    stubInstalls()
    useSettings.setState({ disabledModules: ['rdap_ip'] })
    expect((await useMarket.getState().installMany(['rdap_ip'], 'ip')).installed).toEqual(['rdap_ip'])
    expect(useSettings.getState().disabledModules).toEqual(['rdap_ip'])
  })

  it('entrées : liste vide, doublons et slugs invalides écartés, pack inconnu, pont absent', async () => {
    const { install } = stubInstalls()
    expect(await useMarket.getState().installMany([], 'ip')).toEqual({ installed: [], failed: [], stopped: false })
    expect(await useMarket.getState().installMany('rdap_ip' as never, 'ip')).toEqual({ installed: [], failed: [], stopped: false })
    expect(install).not.toHaveBeenCalled()
    expect(events).toEqual([])

    const result = await useMarket.getState().installMany(['rdap_ip', 'rdap_ip', '', 7 as never, 'ipwhois_geo'], 'ip')
    expect(result.installed).toEqual(['rdap_ip', 'ipwhois_geo'])
    expect(install.mock.calls.map((call) => call[0])).toEqual(['rdap_ip', 'ipwhois_geo'])

    install.mockClear()
    expect(await useMarket.getState().installMany(['rdap_ip'], 'pas_un_pack' as never)).toEqual({
      installed: [],
      failed: [{ slug: 'rdap_ip', error: 'invalid-request' }],
      stopped: true
    })
    expect(install).not.toHaveBeenCalled()
    expect(useMarket.getState().packBusy).toBeNull()

    vi.unstubAllGlobals()
    expect(await useMarket.getState().installMany(['rdap_ip'], 'ip')).toEqual({
      installed: [],
      failed: [{ slug: 'rdap_ip', error: 'market-unavailable' }],
      stopped: true
    })
    expect(useMarket.getState().packBusy).toBeNull()
  })

  it('l’état initial du store : aucun pack en cours', async () => {
    vi.resetModules()
    const fresh = await import('@/store/market')
    expect(fresh.useMarket.getState().packBusy).toBeNull()
  })
})
