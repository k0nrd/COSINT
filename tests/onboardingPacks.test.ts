/**
 * v2.0 (T-0017, L9, lot C) — écran 2 de l'assistant « Que voulez-vous rechercher ? »
 * (src/renderer/src/components/onboarding/onboardingPacks.ts et PacksStep.tsx).
 *
 * Lit le VRAI catalogue (cosint/market/index.json), comme tests/modulePacks.test.ts. Couvre :
 *  - poste neuf, choix par défaut : AUCUNE copie et aucun changement de réglage (installMany et
 *    setModuleEnabled appelés 0 fois), par applyPackPlan et par applyPacks (stores réels) ;
 *  - règles de sélection : décocher un pack décoche ses « à cocher vous-même », le recocher remet
 *    ceux qui étaient actifs, « Tout cocher » ne coche jamais Personnes ni un « à cocher »,
 *    « Choix par défaut » = DEFAULT_SELECTION, cases verrouillées ;
 *  - rebase : un module installé entre-temps par une autre fenêtre n'est pas coupé ;
 *  - application : copies d'abord, un pack maison par appel, un échec n'arrête pas les autres,
 *    un arrêt laisse les suivants non tentés, jamais d'add-on, jamais de rejet ;
 *  - cartes : comptes, niveau réseau lu dans la liste du Market (`offline` avant `domains`) ;
 *  - textes en fr, en et pl (rendu statique de la vue), visiteur, chargement, erreur ;
 *  - garde-fous de source (D26, rien n'annule une opération, aucun add-on).
 * Aucun réseau, aucun Python, aucun DOM.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMarketItems, parseMarketIndex, type MarketIndex, type MarketModuleItem } from '../src/shared/moduleMarket'
import {
  DEFAULT_SELECTION,
  PACK_IDS,
  checkAllSelection,
  initialPackSelection,
  packAddons,
  packEnvFrom,
  planPacks,
  type PackEnv,
  type PackId,
  type PackSelection
} from '../src/shared/modulePacks'
import { setLocale, t, tn, type Locale, type MessageKey } from '@/i18n'
import { useMarket, type MarketPackResult } from '@/store/market'
import { useOnboarding, type PacksApplyResult } from '@/store/onboarding'
import { useSettings } from '@/store/settings'
import {
  applyPackPlan,
  applyPacks,
  editDraft,
  installGroups,
  mergePacksApply,
  normalizeSelection,
  optInLocked,
  packCards,
  packChangeLines,
  packChangeSummary,
  packContactsLine,
  packModuleName,
  packNetworkLine,
  packsCanContinue,
  packsLoadState,
  packsStopNotice,
  rebaseSelection,
  sameSelection,
  setOptInChecked,
  setPackChecked,
  shownSelection,
  usePacksApplyRun,
  type PacksApplyDeps,
  type PackCardModel
} from '@/components/onboarding/onboardingPacks'
import { PacksStepView, type PacksStepViewProps } from '@/components/onboarding/PacksStep'
import { doneRecapLines } from '@/components/onboarding/onboardingUi'
import { addonsRecap } from '@/components/onboarding/onboardingAddons'
import { marketErrorMessage } from '@/components/modules/market/marketUi'

const ROOT = join(__dirname, '..')
const LANGS: Locale[] = ['fr', 'en', 'pl']

function loadIndex(): MarketIndex {
  const index = parseMarketIndex(readFileSync(join(ROOT, 'cosint', 'market', 'index.json'), 'utf8'))
  if (!index) throw new Error('cosint/market/index.json illisible')
  return index
}

const INDEX = loadIndex()

/** Le Market d'un poste neuf : livrés « included », modules du Market « available ». */
const FRESH_ITEMS: MarketModuleItem[] = buildMarketItems({
  index: INDEX,
  records: [],
  installed: [],
  userDirs: [],
  modifiedSlugs: []
})
const FRESH: PackEnv = packEnvFrom(FRESH_ITEMS, [])

/** Liste du Market où ces modules du Market sont installés. */
function itemsWith(installed: readonly string[]): MarketModuleItem[] {
  return FRESH_ITEMS.map((item) =>
    installed.includes(item.slug) ? { ...item, state: 'installed' as const, version: item.catalogVersion } : item
  )
}

const sel = (packs: PackId[], optIns: string[] = []): PackSelection => ({ packs, optIns })
const IP = ['rdap_ip', 'ipwhois_geo']
const COMPANY = ['fr_company_registry', 'gleif_lei']
const PLACES = ['fr_address_geocode', 'btc_address']

/** Dépendances simulées : chaque appel est noté, dans l'ordre. */
function fakeDeps(
  outcome: (slugs: string[], pack: PackId) => MarketPackResult | Promise<MarketPackResult> = (slugs) => ({
    installed: [...slugs],
    failed: [],
    stopped: false
  }),
  canEdit: () => boolean = () => true
): PacksApplyDeps & { calls: string[]; installMany: ReturnType<typeof vi.fn>; setModuleEnabled: ReturnType<typeof vi.fn> } {
  const calls: string[] = []
  const installMany = vi.fn(async (slugs: string[], pack: PackId) => {
    calls.push(`install:${pack}:${slugs.join(',')}`)
    return outcome(slugs, pack)
  })
  const setModuleEnabled = vi.fn((slug: string, enabled: boolean) => {
    calls.push(`${enabled ? 'enable' : 'disable'}:${slug}`)
  })
  return { calls, installMany, setModuleEnabled, canEdit }
}

// ——— Stores réels, actions remplacées (aucun pont, aucun main) ———
const MARKET_ACTIONS = {
  refresh: useMarket.getState().refresh,
  installMany: useMarket.getState().installMany
}
const SET_MODULE_ENABLED = useSettings.getState().setModuleEnabled

function setupStores(opts: { modules?: MarketModuleItem[]; refreshTo?: MarketModuleItem[]; disabled?: string[] } = {}): {
  installMany: ReturnType<typeof vi.fn>
  setModuleEnabled: ReturnType<typeof vi.fn>
  refresh: ReturnType<typeof vi.fn>
  calls: string[]
} {
  const calls: string[] = []
  const installMany = vi.fn(async (slugs: string[], pack: PackId): Promise<MarketPackResult> => {
    calls.push(`install:${pack}:${slugs.join(',')}`)
    return { installed: [...slugs], failed: [], stopped: false }
  })
  const setModuleEnabled = vi.fn((slug: string, enabled: boolean) => {
    calls.push(`${enabled ? 'enable' : 'disable'}:${slug}`)
  })
  const refresh = vi.fn(async () => {
    calls.push('refresh')
    useMarket.setState({ modules: opts.refreshTo ?? opts.modules ?? FRESH_ITEMS, loading: false, loadError: null })
  })
  useMarket.setState({
    modules: opts.modules ?? FRESH_ITEMS,
    loading: false,
    loadError: null,
    busySlug: null,
    packBusy: null,
    importing: false,
    canEdit: true,
    refresh,
    installMany
  })
  useSettings.setState({ disabledModules: opts.disabled ?? [], setModuleEnabled })
  useOnboarding.setState({ packsDraft: null, applying: false, lastApply: null })
  usePacksApplyRun.setState({ run: null })
  return { installMany, setModuleEnabled, refresh, calls }
}

beforeEach(() => setLocale('fr'))
afterEach(() => {
  setLocale('fr')
  useMarket.setState({ ...MARKET_ACTIONS, modules: [], loading: false, loadError: null, canEdit: true })
  useSettings.setState({ setModuleEnabled: SET_MODULE_ENABLED, disabledModules: [] })
  useOnboarding.setState({ packsDraft: null, applying: false, lastApply: null })
  usePacksApplyRun.setState({ run: null })
  vi.restoreAllMocks()
})

describe('poste neuf, choix par défaut : aucune copie, aucun réglage changé (D9)', () => {
  it("l'état réel d'un poste neuf est exactement le choix par défaut", () => {
    expect(sameSelection(initialPackSelection(FRESH), DEFAULT_SELECTION)).toBe(true)
    expect(DEFAULT_SELECTION.packs).not.toContain('person')
  })

  it('applyPackPlan : installMany et setModuleEnabled appelés 0 fois', async () => {
    const deps = fakeDeps()
    const result = await applyPackPlan(DEFAULT_SELECTION, planPacks(DEFAULT_SELECTION, FRESH), deps)
    expect(deps.installMany).toHaveBeenCalledTimes(0)
    expect(deps.setModuleEnabled).toHaveBeenCalledTimes(0)
    expect(result.error).toBeNull()
    expect(result.installed).toEqual([])
    expect(result.enabled).toEqual([])
    expect(result.disabled).toEqual([])
    expect(result.stopped).toBe(false)
    // Les add-ons des packs cochés sont PROPOSÉS à l'écran 4, jamais installés ici.
    expect(result.addons).toEqual(packAddons(DEFAULT_SELECTION))
  })

  it('applyPacks (stores réels) : 0 copie, 0 réglage, bilan posé, brouillon remis à recalculer', async () => {
    const s = setupStores()
    useOnboarding.setState({ packsDraft: { baseline: DEFAULT_SELECTION, selection: DEFAULT_SELECTION } })
    const result = await applyPacks()
    expect(s.refresh).toHaveBeenCalledTimes(1)
    expect(s.installMany).toHaveBeenCalledTimes(0)
    expect(s.setModuleEnabled).toHaveBeenCalledTimes(0)
    expect(result.error).toBeNull()
    const state = useOnboarding.getState()
    expect(state.applying).toBe(false)
    expect(state.lastApply).toEqual(result)
    expect(state.packsDraft).toBeNull()
    // L'étape n'est jamais changée par applyPacks.
    expect(state.step).toBe('welcome')
    expect(usePacksApplyRun.getState().run).toBeNull()
  })

  it('le résumé dit « Rien ne change »', () => {
    const summary = packChangeSummary(planPacks(DEFAULT_SELECTION, FRESH))
    expect(summary).toEqual({ install: 0, enable: 0, disable: 0 })
    expect(packChangeLines(summary)).toEqual([t('onboarding.packs.noChange')])
  })
})

describe('règles de sélection', () => {
  it('décocher un pack décoche ses « à cocher vous-même »', () => {
    const start = sel(['pseudo', 'email', 'phone', 'domain'], ['npm_maintainer', 'openpgp_key_lookup'])
    const next = setPackChecked(start, 'email', false, DEFAULT_SELECTION)
    expect(next.packs).toEqual(['pseudo', 'phone', 'domain'])
    expect(next.optIns).toEqual(['npm_maintainer'])
  })

  it('le recocher remet ceux qui étaient actifs (état réel), et aucun autre', () => {
    // npm_maintainer installé et actif : l'état réel le montre coché.
    const env = packEnvFrom(itemsWith(['npm_maintainer']), [])
    const real = initialPackSelection(env)
    expect(real.optIns).toEqual(['npm_maintainer'])
    const off = setPackChecked(real, 'pseudo', false, real)
    expect(off.optIns).toEqual([])
    const on = setPackChecked(off, 'pseudo', true, real)
    expect(sameSelection(on, real)).toBe(true)
    // Poste neuf : recocher E-mail n'ajoute jamais openpgp_key_lookup.
    const fresh = setPackChecked(setPackChecked(DEFAULT_SELECTION, 'email', false, DEFAULT_SELECTION), 'email', true, DEFAULT_SELECTION)
    expect(fresh.optIns).toEqual([])
    expect(sameSelection(fresh, DEFAULT_SELECTION)).toBe(true)
  })

  it('décocher E-mail coupe ses modules propres, jamais dns_records ni disposable_email (Domaines coché)', () => {
    const next = setPackChecked(DEFAULT_SELECTION, 'email', false, DEFAULT_SELECTION)
    const plan = planPacks(next, FRESH)
    expect(plan.disable).toContain('email_footprint')
    expect(plan.disable).toContain('gravatar_profile')
    expect(plan.disable).not.toContain('dns_records')
    expect(plan.disable).not.toContain('disposable_email')
    expect(plan.install).toEqual([])
    expect(packChangeSummary(plan).disable).toBe(plan.disable.length)
  })

  it('« Tout cocher » = checkAllSelection(sélection affichée) : jamais Personnes ni un « à cocher »', () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    expect(all.packs).not.toContain('person')
    expect(all.optIns).toEqual([])
    const plan = planPacks(all, FRESH)
    expect(plan.install).toEqual([...IP, ...COMPANY, ...PLACES])
    expect(plan.install.some((slug) => slug.startsWith('addon_'))).toBe(false)
    expect(plan.enable).toEqual([])
    expect(plan.disable).toEqual([])
    // Personnes déjà coché et un « à cocher » coché restent tels quels.
    const kept = checkAllSelection(sel(['person'], ['person_name_search']))
    expect(kept.packs).toContain('person')
    expect(kept.optIns).toEqual(['person_name_search'])
  })

  it('« Choix par défaut » = DEFAULT_SELECTION : sur un poste réglé, désactive sans jamais désinstaller', () => {
    const items = itemsWith([...IP, 'npm_maintainer'])
    const env = packEnvFrom(items, [])
    const real = initialPackSelection(env)
    expect(real.packs).toContain('ip')
    const draft = editDraft({ baseline: real, selection: real }, real, () => DEFAULT_SELECTION)
    expect(sameSelection(draft.selection, DEFAULT_SELECTION)).toBe(true)
    const plan = planPacks(shownSelection(draft, real), env)
    expect(plan.install).toEqual([])
    expect([...plan.disable].sort()).toEqual([...IP, 'npm_maintainer'].sort())
    expect(packChangeLines(packChangeSummary(plan))).toEqual([tn('onboarding.packs.toDisable', 3)])
  })

  it('Personnes n’est jamais coché d’office', () => {
    expect(initialPackSelection(FRESH).packs).not.toContain('person')
    expect(checkAllSelection(initialPackSelection(FRESH)).packs).not.toContain('person')
    const cards = packCards(DEFAULT_SELECTION, FRESH, FRESH_ITEMS, 'fr')
    expect(cards.find((c) => c.id === 'person')?.checked).toBe(false)
  })

  it('case verrouillée : pack décoché et module inactif ; libre si le pack est coché ou le module actif', () => {
    expect(optInLocked(DEFAULT_SELECTION, 'ip_network_report', FRESH)).toBe(true)
    expect(optInLocked(sel(['ip']), 'ip_network_report', FRESH)).toBe(false)
    const env = packEnvFrom(itemsWith(['ip_network_report']), [])
    expect(optInLocked(DEFAULT_SELECTION, 'ip_network_report', env)).toBe(false)
    // Coché mais verrouillé : affiché décoché, rien à ajouter.
    const cards = packCards(sel(['pseudo'], ['ip_network_report']), FRESH, FRESH_ITEMS, 'fr')
    const row = cards.find((c) => c.id === 'ip')?.optIns.find((r) => r.slug === 'ip_network_report')
    expect(row).toMatchObject({ locked: true, checked: false })
    expect(cards.find((c) => c.id === 'ip')?.toAdd).toBe(2)
  })

  it('setOptInChecked ignore un module qui n’est pas « à cocher vous-même »', () => {
    expect(setOptInChecked(DEFAULT_SELECTION, 'username_sites', true).optIns).toEqual([])
    expect(setOptInChecked(DEFAULT_SELECTION, 'npm_maintainer', true).optIns).toEqual(['npm_maintainer'])
    expect(setOptInChecked(sel(['pseudo'], ['npm_maintainer']), 'npm_maintainer', false).optIns).toEqual([])
  })

  it('normalizeSelection : ordre de la table, sans doublon ni inconnu', () => {
    const messy = { packs: ['domain', 'pseudo', 'pseudo', 'nope'] as PackId[], optIns: ['x', 'npm_maintainer', 'npm_maintainer'] }
    expect(normalizeSelection(messy)).toEqual({ packs: ['pseudo', 'domain'], optIns: ['npm_maintainer'] })
  })
})

describe('rebase sur l’état réel', () => {
  it('un module installé par une autre fenêtre n’est pas coupé ; un changement de l’utilisateur est gardé', () => {
    const edited = sel(['pseudo', 'email', 'phone', 'domain', 'company'])
    const current = initialPackSelection(packEnvFrom(itemsWith(IP), []))
    expect(current.packs).toContain('ip')
    const rebased = rebaseSelection(DEFAULT_SELECTION, edited, current)
    expect(rebased.packs).toContain('ip')
    expect(rebased.packs).toContain('company')
    // L'utilisateur a décoché Téléphone : décoché même si l'état réel le montre coché.
    const noPhone = rebaseSelection(DEFAULT_SELECTION, sel(['pseudo', 'email', 'domain']), current)
    expect(noPhone.packs).not.toContain('phone')
  })

  it('editDraft prend l’état réel pour base', () => {
    const current = initialPackSelection(packEnvFrom(itemsWith(IP), []))
    const draft = editDraft({ baseline: DEFAULT_SELECTION, selection: DEFAULT_SELECTION }, current, (shown) =>
      setPackChecked(shown, 'company', true, current)
    )
    expect(sameSelection(draft.baseline, current)).toBe(true)
    expect(draft.selection.packs).toEqual(expect.arrayContaining(['ip', 'company']))
  })

  it('applyPacks relit puis rebase : seuls les modules d’Entreprises sont copiés, rien n’est coupé', async () => {
    const s = setupStores({ refreshTo: itemsWith(IP) })
    useOnboarding.setState({
      packsDraft: { baseline: DEFAULT_SELECTION, selection: sel(['pseudo', 'email', 'phone', 'domain', 'company']) }
    })
    const result = await applyPacks()
    expect(s.calls[0]).toBe('refresh')
    expect(s.installMany).toHaveBeenCalledTimes(1)
    expect(s.installMany).toHaveBeenCalledWith(COMPANY, 'company')
    expect(s.setModuleEnabled).toHaveBeenCalledTimes(0)
    expect(result.packs).toEqual(['pseudo', 'email', 'phone', 'domain', 'ip', 'company'])
    expect(result.installed).toEqual(COMPANY)
  })
})

describe('application : ordre, échec partiel, arrêt', () => {
  it('installGroups : un groupe par pack maison, ordre de PACK_IDS, chaque slug une fois', () => {
    const { groups, orphans } = installGroups([...PLACES, ...IP, 'rdap_ip', ...COMPANY])
    expect(groups).toEqual([
      { pack: 'ip', slugs: IP },
      { pack: 'company', slugs: COMPANY },
      { pack: 'places', slugs: PLACES }
    ])
    expect(orphans).toEqual([])
    expect(installGroups(['module_perso']).orphans).toEqual(['module_perso'])
  })

  it('les copies passent avant setModuleEnabled', async () => {
    // Tout cocher sauf E-mail, ipwhois_geo marqué désactivé : copies (IP, Entreprises, Lieux),
    // puis réactivation d'ipwhois_geo, puis désactivations d'E-mail.
    const env = packEnvFrom(FRESH_ITEMS, ['ipwhois_geo'])
    const selection = setPackChecked(checkAllSelection(DEFAULT_SELECTION), 'email', false, DEFAULT_SELECTION)
    const plan = planPacks(selection, env)
    expect(plan.install).toEqual([...IP, ...COMPANY, ...PLACES])
    expect(plan.enable).toEqual(['ipwhois_geo'])
    expect(plan.disable.length).toBeGreaterThan(0)
    const deps = fakeDeps()
    const result = await applyPackPlan(selection, plan, deps)
    const firstSetting = deps.calls.findIndex((c) => !c.startsWith('install:'))
    expect(deps.calls.slice(0, firstSetting)).toEqual([
      `install:ip:${IP.join(',')}`,
      `install:company:${COMPANY.join(',')}`,
      `install:places:${PLACES.join(',')}`
    ])
    expect(deps.calls.slice(firstSetting).every((c) => !c.startsWith('install:'))).toBe(true)
    // Réactivations d'abord, puis désactivations.
    expect(deps.calls[firstSetting]).toBe('enable:ipwhois_geo')
    expect(result.enabled).toEqual(['ipwhois_geo'])
    expect(result.disabled).toEqual(plan.disable)
  })

  it('un échec propre à un module n’arrête pas les autres packs', async () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    const deps = fakeDeps((slugs, pack) =>
      pack === 'ip'
        ? { installed: ['ipwhois_geo'], failed: [{ slug: 'rdap_ip', error: 'integrity' }], stopped: false }
        : { installed: [...slugs], failed: [], stopped: false }
    )
    const result = await applyPackPlan(all, planPacks(all, FRESH), deps)
    expect(deps.installMany).toHaveBeenCalledTimes(3)
    expect(deps.installMany.mock.calls.map((c) => c[1])).toEqual(['ip', 'company', 'places'])
    expect(result.failed).toEqual([{ slug: 'rdap_ip', error: 'integrity' }])
    expect(result.installed).toEqual(['ipwhois_geo', ...COMPANY, ...PLACES])
    expect(result.notAttempted).toEqual([])
    expect(result.stopped).toBe(false)
    expect(result.error).toBeNull()
  })

  it('un arrêt (busy) laisse les groupes suivants non tentés, sans les appeler', async () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    const deps = fakeDeps((slugs) => ({ installed: [], failed: [{ slug: slugs[0], error: 'busy' }], stopped: true }))
    const result = await applyPackPlan(all, planPacks(all, FRESH), deps)
    expect(deps.installMany).toHaveBeenCalledTimes(1)
    expect(result.failed).toEqual([{ slug: 'rdap_ip', error: 'busy' }])
    expect(result.notAttempted).toEqual(['ipwhois_geo', ...COMPANY, ...PLACES])
    expect(result.stopped).toBe(true)
  })

  it('pas de réactivation d’une copie en échec, sauf « déjà installé »', async () => {
    // Deux modules du Market disponibles mais marqués désactivés : le plan les copie puis les réactive.
    const env = packEnvFrom(FRESH_ITEMS, IP)
    const selection = sel(['pseudo', 'email', 'phone', 'domain', 'ip'])
    const plan = planPacks(selection, env)
    expect(plan.install).toEqual(IP)
    expect(plan.enable).toEqual(IP)
    const deps = fakeDeps(() => ({
      installed: [],
      failed: [
        { slug: 'rdap_ip', error: 'integrity' },
        { slug: 'ipwhois_geo', error: 'already-installed' }
      ],
      stopped: false
    }))
    const result = await applyPackPlan(selection, plan, deps)
    expect(deps.setModuleEnabled).toHaveBeenCalledTimes(1)
    expect(deps.setModuleEnabled).toHaveBeenCalledWith('ipwhois_geo', true)
    expect(result.enabled).toEqual(['ipwhois_geo'])
  })

  it('un installMany qui rejette ne fait pas rejeter l’application', async () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    const deps = fakeDeps(() => Promise.reject(new Error('pont en panne')))
    const result = await applyPackPlan(all, planPacks(all, FRESH), deps)
    expect(result.failed).toEqual([{ slug: 'rdap_ip', error: 'io' }])
    expect(result.stopped).toBe(true)
    expect(deps.installMany).toHaveBeenCalledTimes(1)
  })

  it('sans droits d’édition : aucun appel, refus', async () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    const deps = fakeDeps(undefined, () => false)
    const result = await applyPackPlan(all, planPacks(all, FRESH), deps)
    expect(deps.installMany).toHaveBeenCalledTimes(0)
    expect(deps.setModuleEnabled).toHaveBeenCalledTimes(0)
    expect(result.error).toBe('cancelled')
  })

  it('droits perdus pendant les copies : les réglages ne sont pas touchés', async () => {
    let allowed = true
    const next = setPackChecked(checkAllSelection(DEFAULT_SELECTION), 'email', false, DEFAULT_SELECTION)
    const deps = fakeDeps(
      (slugs) => {
        allowed = false
        return { installed: [...slugs], failed: [], stopped: false }
      },
      () => allowed
    )
    const result = await applyPackPlan(next, planPacks(next, FRESH), deps)
    expect(deps.installMany).toHaveBeenCalledTimes(1)
    expect(deps.setModuleEnabled).toHaveBeenCalledTimes(0)
    expect(result.notAttempted).toEqual([...COMPANY, ...PLACES])
    expect(result.stopped).toBe(true)
  })

  it('applyPacks, échec partiel : bilan complet dans lastApply, les autres copies faites', async () => {
    const s = setupStores()
    s.installMany.mockImplementation(async (slugs: string[], pack: PackId) =>
      pack === 'company'
        ? { installed: ['gleif_lei'], failed: [{ slug: 'fr_company_registry', error: 'slug-conflict' }], stopped: false }
        : { installed: [...slugs], failed: [], stopped: false }
    )
    const all = checkAllSelection(DEFAULT_SELECTION)
    useOnboarding.setState({ packsDraft: { baseline: DEFAULT_SELECTION, selection: all } })
    const result = await applyPacks()
    expect(s.installMany).toHaveBeenCalledTimes(3)
    expect(result.failed).toEqual([{ slug: 'fr_company_registry', error: 'slug-conflict' }])
    expect(result.installed).toEqual([...IP, 'gleif_lei', ...PLACES])
    expect(useOnboarding.getState().lastApply).toEqual(result)
    expect(useOnboarding.getState().packsDraft).toBeNull()
  })

  it('applyPacks refuse sans rien changer : Market occupé, liste illisible, sans brouillon, déjà en cours', async () => {
    let s = setupStores()
    useMarket.setState({ packBusy: 'ip' })
    const draft = { baseline: DEFAULT_SELECTION, selection: checkAllSelection(DEFAULT_SELECTION) }
    useOnboarding.setState({ packsDraft: draft })
    expect((await applyPacks()).error).toBe('busy')
    expect(s.refresh).toHaveBeenCalledTimes(0)

    s = setupStores()
    s.refresh.mockImplementation(async () => {
      useMarket.setState({ modules: [], loadError: 'market-unavailable', loading: false })
    })
    useOnboarding.setState({ packsDraft: draft })
    const unreadable = await applyPacks()
    expect(unreadable.error).toBe('market-unavailable')
    expect(s.installMany).toHaveBeenCalledTimes(0)
    // Après un refus, le brouillon reste en place.
    expect(useOnboarding.getState().packsDraft).toEqual(draft)
    expect(useOnboarding.getState().applying).toBe(false)

    setupStores()
    expect((await applyPacks()).error).toBe('invalid-request')

    s = setupStores()
    const previous: PacksApplyResult = { ...unreadable }
    useOnboarding.setState({ packsDraft: draft, applying: true, lastApply: previous })
    expect((await applyPacks()).error).toBe('busy')
    expect(useOnboarding.getState().lastApply).toBe(previous)
    expect(s.refresh).toHaveBeenCalledTimes(0)
  })

  it('applyPacks sans droits d’édition (visiteur) : refus, aucune relecture', async () => {
    const s = setupStores()
    useMarket.setState({ canEdit: false })
    useOnboarding.setState({ packsDraft: { baseline: DEFAULT_SELECTION, selection: DEFAULT_SELECTION } })
    expect((await applyPacks()).error).toBe('cancelled')
    expect(s.refresh).toHaveBeenCalledTimes(0)
    expect(s.installMany).toHaveBeenCalledTimes(0)
  })

  it('suivi des copies : liste prévue pendant l’application, vidée à la fin', async () => {
    const s = setupStores()
    let seen: string[] | null = null
    s.installMany.mockImplementation(async (slugs: string[]) => {
      seen = usePacksApplyRun.getState().run?.slugs ?? null
      return { installed: [...slugs], failed: [], stopped: false }
    })
    useOnboarding.setState({
      packsDraft: { baseline: DEFAULT_SELECTION, selection: sel(['pseudo', 'email', 'phone', 'domain', 'ip']) }
    })
    await applyPacks()
    expect(seen).toEqual(IP)
    expect(usePacksApplyRun.getState().run).toBeNull()
  })
})

/** Bilan vide, base des bilans écrits à la main. */
const NO_CHANGE: PacksApplyResult = {
  error: null,
  packs: [],
  optIns: [],
  installed: [],
  failed: [],
  notAttempted: [],
  enabled: [],
  disabled: [],
  skipped: [],
  addons: [],
  stopped: false
}

/** Comme React dans le rendu statique (le texte attendu se compare au HTML). */
const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')

describe('arrêt en route (C1) : l’écran 2 le dit et « Suivant » reprend le reste', () => {
  it('applyPacks : brouillon gardé après un arrêt ; le « Suivant » suivant copie seulement le reste', async () => {
    const s = setupStores()
    s.installMany.mockImplementation(async (slugs: string[], pack: PackId) =>
      pack === 'company'
        ? { installed: [], failed: [{ slug: 'fr_company_registry', error: 'busy' }], stopped: true }
        : { installed: [...slugs], failed: [], stopped: false }
    )
    const draft = { baseline: DEFAULT_SELECTION, selection: checkAllSelection(DEFAULT_SELECTION) }
    useOnboarding.setState({ packsDraft: draft })
    const first = await applyPacks()
    expect(first.error).toBeNull()
    expect(first.stopped).toBe(true)
    expect(first.installed).toEqual(IP)
    expect(first.failed).toEqual([{ slug: 'fr_company_registry', error: 'busy' }])
    expect(first.notAttempted).toEqual(['gleif_lei', ...PLACES])
    // Le brouillon reste : rebasé sur l'état réel, il reprend le reste sans refaire IP.
    expect(useOnboarding.getState().packsDraft).toEqual(draft)
    expect(useOnboarding.getState().lastApply).toEqual(first)

    // La liste relue montre les copies faites ; cette fois, tout passe.
    s.refresh.mockImplementation(async () => {
      useMarket.setState({ modules: itemsWith(IP), loading: false, loadError: null })
    })
    s.installMany.mockClear()
    s.installMany.mockImplementation(async (slugs: string[]) => ({ installed: [...slugs], failed: [], stopped: false }))
    const second = await applyPacks()
    expect(s.installMany.mock.calls).toEqual([
      [COMPANY, 'company'],
      [PLACES, 'places']
    ])
    expect(second.stopped).toBe(false)
    expect(useOnboarding.getState().packsDraft).toBeNull()
    // Bilan de la session : les 6 copies, plus aucun échec ni module en attente.
    const total = useOnboarding.getState().lastApply
    expect(total?.installed).toEqual([...IP, ...COMPANY, ...PLACES])
    expect(total?.failed).toEqual([])
    expect(total?.notAttempted).toEqual([])
    expect(total?.stopped).toBe(false)
  })

  it('arrêt avec assistant rouvert pendant l’application : le brouillon appliqué revient', async () => {
    const s = setupStores()
    const draft = { baseline: DEFAULT_SELECTION, selection: checkAllSelection(DEFAULT_SELECTION) }
    s.installMany.mockImplementation(async (slugs: string[]) => {
      // openWizard remet le brouillon à null pendant que la copie tourne.
      useOnboarding.setState({ packsDraft: null })
      return { installed: [], failed: [{ slug: slugs[0], error: 'locked' }], stopped: true }
    })
    useOnboarding.setState({ packsDraft: draft })
    await applyPacks()
    expect(useOnboarding.getState().packsDraft).toEqual(draft)
  })

  it('arrêt sans module manquant (droits perdus après la dernière copie) : brouillon recalculé', async () => {
    const s = setupStores()
    s.installMany.mockImplementation(async (slugs: string[], pack: PackId) => {
      if (pack === 'places') useMarket.setState({ canEdit: false })
      return { installed: [...slugs], failed: [], stopped: false }
    })
    useOnboarding.setState({ packsDraft: { baseline: DEFAULT_SELECTION, selection: checkAllSelection(DEFAULT_SELECTION) } })
    const result = await applyPacks()
    expect(result.stopped).toBe(true)
    expect(useOnboarding.getState().packsDraft).toBeNull()
  })

  it('packsStopNotice : module en échec et raison ; rien sans arrêt, sans module manquant ou après un refus', () => {
    const stopped: PacksApplyResult = {
      ...NO_CHANGE,
      stopped: true,
      installed: IP,
      failed: [
        { slug: 'gleif_lei', error: 'integrity' },
        { slug: 'fr_company_registry', error: 'busy' }
      ],
      notAttempted: PLACES
    }
    expect(packsStopNotice(stopped, FRESH_ITEMS, 'fr')).toEqual({
      slug: 'fr_company_registry',
      name: packModuleName('fr_company_registry', FRESH_ITEMS, 'fr'),
      error: 'busy'
    })
    expect(packsStopNotice(null, FRESH_ITEMS, 'fr')).toBeNull()
    expect(packsStopNotice({ ...stopped, stopped: false }, FRESH_ITEMS, 'fr')).toBeNull()
    expect(packsStopNotice({ ...stopped, error: 'busy' }, FRESH_ITEMS, 'fr')).toBeNull()
    // « Déjà installé » ne manque pas.
    expect(
      packsStopNotice(
        { ...stopped, failed: [{ slug: 'rdap_ip', error: 'already-installed' }], notAttempted: [] },
        FRESH_ITEMS,
        'fr'
      )
    ).toBeNull()
    // Arrêt sans échec noté (droits perdus) : premier module non tenté, « Opération annulée ».
    expect(packsStopNotice({ ...stopped, failed: [], notAttempted: ['btc_address'] }, FRESH_ITEMS, 'en')).toEqual({
      slug: 'btc_address',
      name: packModuleName('btc_address', FRESH_ITEMS, 'en'),
      error: 'cancelled'
    })
  })

  it('écran 2 : « Copie interrompue sur … » et la raison, en fr, en et pl ; rien pendant l’application', () => {
    const notice = { slug: 'fr_company_registry', name: 'Registre FR', error: 'busy' as const }
    for (const lang of LANGS) {
      setLocale(lang)
      const text = t('onboarding.packs.stoppedRetry', { name: 'Registre FR', reason: marketErrorMessage('busy') })
      const html = render(viewProps({ stopNotice: notice }))
      expect(html, lang).toContain(esc(text))
      expect(render(viewProps({ stopNotice: notice, applying: true })), lang).not.toContain(esc(text))
      expect(render(viewProps()), lang).not.toContain('Registre FR')
    }
  })
})

describe('bilan de la session (C2) : revenir à l’écran 2 ne l’efface pas', () => {
  it('appliquer IP, recréer le brouillon depuis l’état réel, réappliquer : le bilan garde les 2 ajouts', async () => {
    const s = setupStores()
    useOnboarding.setState({
      packsDraft: { baseline: DEFAULT_SELECTION, selection: sel(['pseudo', 'email', 'phone', 'domain', 'ip']) }
    })
    expect((await applyPacks()).installed).toEqual(IP)
    expect(useOnboarding.getState().packsDraft).toBeNull()

    // « Précédent » puis retour sur l'écran 2 : le brouillon est recréé depuis l'état réel.
    s.refresh.mockImplementation(async () => {
      useMarket.setState({ modules: itemsWith(IP), loading: false, loadError: null })
    })
    useMarket.setState({ modules: itemsWith(IP) })
    const real = initialPackSelection(packEnvFrom(itemsWith(IP), []))
    useOnboarding.setState({ packsDraft: { baseline: real, selection: real } })
    const second = await applyPacks()
    expect(second.error).toBeNull()
    expect(second.installed).toEqual([])
    expect(s.installMany).toHaveBeenCalledTimes(1)

    const total = useOnboarding.getState().lastApply
    expect(total?.installed).toEqual(IP)
    const lines = doneRecapLines({ local: true, lastApply: total, env: 'local', addons: addonsRecap(null) })
    expect(lines.find((l) => l.id === 'modules')?.text).toBe(
      t('onboarding.done.modules', { added: 2, enabled: 0, disabled: 0 })
    )
    expect(lines.map((l) => l.text)).not.toContain(t('onboarding.packs.noChange'))
  })

  it('mergePacksApply : unions ; ce qu’un bilan défait sort de l’autre ; échecs repris depuis retirés', () => {
    const prev: PacksApplyResult = {
      ...NO_CHANGE,
      packs: ['pseudo', 'ip'],
      installed: IP,
      enabled: ['npm_maintainer', 'email_footprint'],
      disabled: ['gravatar_profile', 'dns_records'],
      failed: [
        { slug: 'gleif_lei', error: 'integrity' },
        { slug: 'fr_company_registry', error: 'busy' }
      ],
      notAttempted: PLACES,
      stopped: true
    }
    const next: PacksApplyResult = {
      ...NO_CHANGE,
      packs: ['pseudo', 'ip', 'company', 'places'],
      installed: ['fr_company_registry', 'fr_address_geocode'],
      // Réactive ce que le premier avait désactivé, désactive ce qu'il avait réactivé.
      enabled: ['gravatar_profile'],
      disabled: ['npm_maintainer'],
      skipped: ['x_mod'],
      addons: ['holehe']
    }
    const merged = mergePacksApply(prev, next)
    expect(merged.installed).toEqual([...IP, 'fr_company_registry', 'fr_address_geocode'])
    // Désactivé puis réactivé (ou l'inverse) : rien n'a changé sur la session.
    expect(merged.enabled).toEqual(['email_footprint'])
    expect(merged.disabled).toEqual(['dns_records'])
    // fr_company_registry et fr_address_geocode copiés depuis : ils ne manquent plus.
    expect(merged.failed).toEqual([{ slug: 'gleif_lei', error: 'integrity' }])
    expect(merged.notAttempted).toEqual(['btc_address'])
    // Sélection, add-ons, ignorés et arrêt : ceux de la dernière application.
    expect(merged.packs).toEqual(next.packs)
    expect(merged.skipped).toEqual(['x_mod'])
    expect(merged.addons).toEqual(next.addons)
    expect(merged.stopped).toBe(false)
    expect(merged.error).toBeNull()

    // Un nouvel échec remplace l'ancien du même module ; un module non tenté qui échoue n'est plus « non tenté ».
    const again = mergePacksApply(prev, {
      ...NO_CHANGE,
      failed: [
        { slug: 'gleif_lei', error: 'slug-conflict' },
        { slug: 'fr_address_geocode', error: 'busy' }
      ],
      notAttempted: ['btc_address'],
      stopped: true
    })
    expect(again.failed).toEqual([
      { slug: 'fr_company_registry', error: 'busy' },
      { slug: 'gleif_lei', error: 'slug-conflict' },
      { slug: 'fr_address_geocode', error: 'busy' }
    ])
    expect(again.notAttempted).toEqual(['btc_address'])
    expect(again.stopped).toBe(true)

    // Sans bilan précédent : le nouveau tel quel (une application comme un refus).
    expect(mergePacksApply(null, next)).toBe(next)
    const refusal: PacksApplyResult = { ...NO_CHANGE, error: 'busy' }
    expect(mergePacksApply(null, refusal)).toBe(refusal)
    // Un refus garde le bilan en place, marqué du refus ; ce bilan marqué se complète ensuite
    // comme un autre (ses listes sont celles d'applications réelles).
    const marked = mergePacksApply(prev, refusal)
    expect(marked).toEqual({ ...prev, error: 'busy' })
    expect(mergePacksApply(marked, next)).toEqual(merged)
  })

  it('un refus entre deux « Suivant » garde le bilan de la session, marqué du refus', async () => {
    const s = setupStores()
    useOnboarding.setState({
      packsDraft: { baseline: DEFAULT_SELECTION, selection: sel(['pseudo', 'email', 'phone', 'domain', 'ip']) }
    })
    expect((await applyPacks()).installed).toEqual(IP)

    // « Précédent » puis retour sur l'écran 2 : le brouillon est recréé depuis l'état réel.
    s.refresh.mockImplementation(async () => {
      useMarket.setState({ modules: itemsWith(IP), loading: false, loadError: null })
    })
    useMarket.setState({ modules: itemsWith(IP) })
    const real = initialPackSelection(packEnvFrom(itemsWith(IP), []))
    useOnboarding.setState({ packsDraft: { baseline: real, selection: real } })

    // Market occupé : refus avant toute relecture.
    useMarket.setState({ packBusy: 'ip' })
    expect((await applyPacks()).error).toBe('busy')
    expect(useOnboarding.getState().lastApply?.error).toBe('busy')
    expect(useOnboarding.getState().lastApply?.installed).toEqual(IP)
    // Liste illisible : refus après la relecture.
    useMarket.setState({ packBusy: null })
    s.refresh.mockImplementationOnce(async () => {
      useMarket.setState({ modules: [], loading: false, loadError: 'market-unavailable' })
    })
    expect((await applyPacks()).error).toBe('market-unavailable')
    expect(useOnboarding.getState().lastApply?.error).toBe('market-unavailable')
    expect(useOnboarding.getState().lastApply?.installed).toEqual(IP)

    // Nouvel essai réussi : rien à copier, et le bilan garde les 2 ajouts.
    const third = await applyPacks()
    expect(third.error).toBeNull()
    expect(third.installed).toEqual([])
    expect(s.installMany).toHaveBeenCalledTimes(1)
    const total = useOnboarding.getState().lastApply
    expect(total?.error).toBeNull()
    expect(total?.installed).toEqual(IP)
    const lines = doneRecapLines({ local: true, lastApply: total, env: 'local', addons: addonsRecap(null) })
    expect(lines.find((l) => l.id === 'modules')?.text).toBe(
      t('onboarding.done.modules', { added: 2, enabled: 0, disabled: 0 })
    )
  })
})

describe('cartes des packs (liste du Market, poste neuf)', () => {
  const cards = packCards(DEFAULT_SELECTION, FRESH, FRESH_ITEMS, 'fr')
  const card = (id: PackId): PackCardModel => {
    const found = cards.find((c) => c.id === id)
    if (!found) throw new Error(id)
    return found
  }

  it('8 cartes dans l’ordre de PACK_IDS, 4 cochées', () => {
    expect(cards.map((c) => c.id)).toEqual([...PACK_IDS])
    expect(cards.filter((c) => c.checked).map((c) => c.id)).toEqual(['pseudo', 'email', 'phone', 'domain'])
  })

  it('comptes : inclus et à ajouter', () => {
    expect(card('pseudo').included).toBe(7)
    expect(card('email').included).toBe(4)
    expect(card('domain').included).toBe(5)
    expect(card('phone').included).toBe(1)
    for (const id of ['ip', 'company', 'places'] as PackId[]) {
      expect(card(id).included, id).toBe(0)
      expect(card(id).toAdd, id).toBe(2)
    }
    const withOptIn = packCards(sel(['ip'], ['ip_network_report']), FRESH, FRESH_ITEMS, 'fr')
    expect(withOptIn.find((c) => c.id === 'ip')?.toAdd).toBe(3)
  })

  it('« à cocher vous-même » : jamais cochés d’office', () => {
    for (const c of cards) for (const row of c.optIns) expect(row.checked, row.slug).toBe(false)
    expect(card('pseudo').optIns.map((r) => r.slug)).toEqual(['npm_maintainer'])
    expect(card('places').optIns).toEqual([])
  })

  it('niveau réseau lu dans la liste : Téléphone hors ligne (offline avant domains), Personnes null puis « peu de sites »', () => {
    expect(card('phone').network.level).toBe('offline')
    expect(card('phone').network.hosts).not.toContain('github.com')
    expect(packNetworkLine(card('phone').network)).toBe(t('packs.network.offline'))
    expect(packContactsLine(card('phone').network)).toBeNull()
    expect(card('person').network.level).toBeNull()
    expect(packNetworkLine(card('person').network)).toBeNull()
    const person = packCards(sel(['person'], ['person_name_search']), FRESH, FRESH_ITEMS, 'fr').find(
      (c) => c.id === 'person'
    )
    expect(person?.network.level).toBe('few')
    expect(person?.toAdd).toBe(1)
  })

  it('lignes réseau et « Contacte » dans les 3 langues, avec « + n autres »', () => {
    const pseudo = card('pseudo').network
    expect(pseudo.moreHosts).toBeGreaterThan(0)
    for (const lang of LANGS) {
      setLocale(lang)
      const line = packNetworkLine(pseudo)
      expect(line, lang).toBe(
        pseudo.level === 'many' ? tn('packs.network.manySites', pseudo.count) : tn('packs.network.someSites', pseudo.count)
      )
      const contacts = packContactsLine(pseudo) ?? ''
      expect(contacts, lang).toContain(tn('packs.network.moreHosts', pseudo.moreHosts))
      expect(contacts, lang).toContain(pseudo.hosts[0])
      expect(contacts.startsWith(t('modules.addons.contacts', { list: '' }).trim()), lang).toBe(true)
    }
  })
})

/** Props de la vue pour une sélection affichée sur le poste neuf. */
function viewProps(over: Partial<PacksStepViewProps> = {}, selection: PackSelection = DEFAULT_SELECTION): PacksStepViewProps {
  return {
    canEdit: true,
    load: { status: 'ready' },
    cards: packCards(selection, FRESH, FRESH_ITEMS, 'fr'),
    summary: packChangeSummary(planPacks(selection, FRESH)),
    applying: false,
    progress: null,
    applyError: null,
    stopNotice: null,
    onTogglePack: () => undefined,
    onToggleOptIn: () => undefined,
    onCheckAll: () => undefined,
    onDefaults: () => undefined,
    onRetry: () => undefined,
    ...over
  }
}

const render = (props: PacksStepViewProps): string => renderToStaticMarkup(createElement(PacksStepView, props))

function inputTag(html: string, id: string): string {
  const match = new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(html)
  if (!match) throw new Error(`case ${id} absente`)
  return match[0]
}

describe('écran 2 : rendu (fr, en, pl)', () => {
  it('textes traduits dans les 3 langues, aucune clé brute', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const html = render(viewProps())
      expect(html, lang).not.toMatch(/onboarding\.|packs\./)
      expect(html, lang).toContain(t('onboarding.noSearchNow'))
      expect(html, lang).toContain(t('onboarding.packs.intro'))
      expect(html, lang).toContain(t('onboarding.packs.checkAll'))
      expect(html, lang).toContain(t('onboarding.packs.defaults'))
      expect(html, lang).toContain(t('onboarding.packs.summaryTitle', { next: t('tutorial.next') }))
      expect(html, lang).toContain(t('onboarding.packs.noChange'))
      for (const id of PACK_IDS) expect(html, `${lang} ${id}`).toContain(t(`packs.name.${id}` as MessageKey))
    }
  })

  it('poste neuf : 8 cartes, 4 cases cochées, Personnes et les « à cocher » décochés', () => {
    const html = render(viewProps())
    expect(html.match(/<li class="ob-pack[ "]/g)?.length).toBe(8)
    for (const id of PACK_IDS) {
      const checked = /checked=""/.test(inputTag(html, `ob-pack-${id}`))
      expect(checked, id).toBe(['pseudo', 'email', 'phone', 'domain'].includes(id))
      expect(html, id).toContain(`<label for="ob-pack-${id}"`)
    }
    for (const slug of ['npm_maintainer', 'openpgp_key_lookup', 'phone_complaints_us', 'domain_footprint']) {
      expect(inputTag(html, `ob-optin-${slug}`), slug).not.toMatch(/checked=""/)
    }
    // Pack décoché, module inactif : case verrouillée, raison en clair.
    for (const slug of ['ip_network_report', 'company_registries', 'person_name_search']) {
      expect(inputTag(html, `ob-optin-${slug}`), slug).toMatch(/disabled=""/)
    }
    expect(html).toContain(t('onboarding.packs.optInLocked', { pack: t('packs.name.ip') }))
    // Ligne réseau de Téléphone : celle de l'index, jamais un texte en dur.
    expect(html).toContain(t('packs.network.offline'))
    expect(html).toContain(t('onboarding.packs.showHosts'))
  })

  it('résumé des changements visible avant « Suivant »', () => {
    const all = checkAllSelection(DEFAULT_SELECTION)
    for (const lang of LANGS) {
      setLocale(lang)
      const html = render(viewProps({}, all))
      expect(html, lang).toContain(tn('onboarding.packs.toInstall', 6))
      expect(html, lang).not.toContain(t('onboarding.packs.noChange'))
    }
  })

  it('application en cours : suivi, contrôles désactivés ; refus : raison', () => {
    const progress = t('packs.market.installProgress', { index: 1, total: 2, name: 'RDAP' })
    const html = render(viewProps({ applying: true, progress }))
    expect(html).toContain(t('onboarding.packs.applying'))
    expect(html).toContain(progress)
    expect(inputTag(html, 'ob-pack-pseudo')).toMatch(/disabled=""/)
    const refusedHtml = render(viewProps({ applyError: 'busy' }))
    expect(refusedHtml).toContain(t('onboarding.packs.applyError', { reason: t('modules.market.error.busy') }))
  })

  it('chargement et erreur (avec « Réessayer »)', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const loading = render(viewProps({ load: { status: 'loading' }, cards: [], summary: null }))
      expect(loading, lang).toContain(t('onboarding.packs.loading'))
      expect(loading, lang).not.toContain('ob-pack-pseudo')
      const error = render(viewProps({ load: { status: 'error', error: 'market-unavailable' }, cards: [], summary: null }))
      expect(error, lang).toContain(t('modules.market.error.market-unavailable'))
      expect(error, lang).toContain(t('common.retry'))
      expect(error, lang).not.toMatch(/onboarding\.|packs\./)
    }
  })

  it('visiteur : rendu vide', () => {
    const html = render(viewProps({ canEdit: false }))
    expect(html).toBe('<div class="ob-step ob-packs" data-ob-step="packs"></div>')
  })
})

describe('état de l’écran et « Suivant »', () => {
  it('packsLoadState', () => {
    const ok = { modules: FRESH_ITEMS, loading: false, loadError: null }
    expect(packsLoadState(ok, false, false)).toEqual({ status: 'loading' })
    expect(packsLoadState({ ...ok, loading: true }, true, false)).toEqual({ status: 'loading' })
    expect(packsLoadState(ok, true, false)).toEqual({ status: 'loading' })
    expect(packsLoadState(ok, true, true)).toEqual({ status: 'ready' })
    // Relecture en arrière-plan : les cartes restent.
    expect(packsLoadState({ ...ok, loading: true }, true, true)).toEqual({ status: 'ready' })
    expect(packsLoadState({ modules: [], loading: false, loadError: 'io' }, true, true)).toEqual({ status: 'error', error: 'io' })
    // « Réessayer » : chargement pendant la relecture.
    expect(packsLoadState({ modules: [], loading: true, loadError: 'io' }, true, false)).toEqual({ status: 'loading' })
    // Sans pont : ni liste ni erreur.
    expect(packsLoadState({ modules: [], loading: false, loadError: null }, true, false)).toEqual({
      status: 'error',
      error: 'market-unavailable'
    })
  })

  it('packsCanContinue', () => {
    const base = {
      packsDraft: { baseline: DEFAULT_SELECTION, selection: DEFAULT_SELECTION },
      applying: false,
      loading: false,
      loadError: null,
      busySlug: null,
      importing: false,
      packBusy: null
    }
    expect(packsCanContinue(base)).toBe(true)
    expect(packsCanContinue({ ...base, packsDraft: null })).toBe(false)
    expect(packsCanContinue({ ...base, applying: true })).toBe(false)
    expect(packsCanContinue({ ...base, loading: true })).toBe(false)
    expect(packsCanContinue({ ...base, loadError: 'io' })).toBe(false)
    expect(packsCanContinue({ ...base, busySlug: 'rdap_ip' })).toBe(false)
    expect(packsCanContinue({ ...base, importing: true })).toBe(false)
    expect(packsCanContinue({ ...base, packBusy: 'ip' })).toBe(false)
  })
})

describe('garde-fous de source (écran 2)', () => {
  const files = ['onboardingPacks.ts', 'PacksStep.tsx', 'onboardingPacks.css'].map((name) =>
    readFileSync(join(ROOT, 'src', 'renderer', 'src', 'components', 'onboarding', name), 'utf8')
  )
  const code = files.slice(0, 2).join('\n')

  it('D26 : ni mode réseau, ni profil d’organisation, ni rappel OPSEC', () => {
    for (const word of ['setNetworkMode', 'setModeDraft', 'modulesSetNetworkAllowed', 'parseOrgProfile', 'acknowledgeOpsec']) {
      expect(code, word).not.toContain(word)
    }
  })

  it('rien n’annule une opération, aucun add-on installé, aucune désinstallation', () => {
    for (const word of ['cancelInstall(', 'cancelSetup(', 'useAddons', 'addonsInstall', '.remove(', 'modulesDelete']) {
      expect(code, word).not.toContain(word)
    }
  })

  it('noms des packs par gabarit, jamais une chaîne packs.name.<id> en dur', () => {
    expect(code).toContain('`packs.name.${')
    expect(code).not.toMatch(/['"]packs\.name\.[a-z]/)
  })

  it('mise en page : aucun display:none', () => {
    expect(files[2]).not.toMatch(/display:\s*none/)
  })

  /** Classes des éléments ouverts autour de la première occurrence de `marker` (rendu statique). */
  function ancestorClasses(html: string, marker: string): string[] {
    const at = html.indexOf(marker)
    if (at < 0) throw new Error(`${marker} absent`)
    const open: string[] = []
    const tag = /<(\/?)([a-z0-9]+)([^>]*?)(\/?)>/g
    for (let m = tag.exec(html); m !== null && m.index < at; m = tag.exec(html)) {
      if (m[1] === '/') open.pop()
      else if (m[4] !== '/' && !['input', 'br', 'img', 'hr'].includes(m[2])) open.push(/class="([^"]*)"/.exec(m[3])?.[1] ?? m[2])
    }
    return open
  }

  /** Corps d'une règle CSS (premier bloc dont le sélecteur est exactement `selector`). */
  function cssRule(css: string, selector: string): string {
    const start = css.indexOf(`${selector} {`)
    if (start < 0) throw new Error(`règle ${selector} absente`)
    return css.slice(start, css.indexOf('}', start))
  }

  it('C5/B4 : le résumé est hors de la zone qui défile, il ne peut cacher aucune case focalisée', () => {
    const html = render(viewProps({ applyError: 'busy' }))
    // Les cases et les « Voir ce qu'il contacte » sont dans la zone qui défile…
    expect(ancestorClasses(html, 'id="ob-pack-pseudo"')).toContain('ob-packs__scroll')
    expect(ancestorClasses(html, 'id="ob-optin-npm_maintainer"')).toContain('ob-packs__scroll')
    expect(ancestorClasses(html, t('onboarding.packs.showHosts'))).toContain('ob-packs__scroll')
    // … le résumé (et le refus qu'il affiche) n'y est pas : il reste au-dessus du pied.
    const summary = ancestorClasses(html, '<section class="ob-packs__summary"')
    expect(summary).toContain('ob-step ob-packs')
    expect(summary).not.toContain('ob-packs__scroll')
    expect(ancestorClasses(html, 'class="ob-packs__apply-error"')).not.toContain('ob-packs__scroll')
    // Styles : seule la zone des cartes défile ; le résumé n'est plus collé par-dessus.
    const css = files[2]
    expect(css).not.toMatch(/position:\s*sticky/)
    expect(cssRule(css, '.ob-packs__scroll')).toMatch(/overflow-y:\s*auto/)
    expect(cssRule(css, '.ob-packs__scroll')).toMatch(/min-height:\s*0|min-height:\s*\d/)
    expect(cssRule(css, '.ob-packs__summary')).toMatch(/flex:\s*none/)
    // Le corps de la modale (écran 2 seulement) donne sa hauteur à l'écran au lieu de défiler.
    expect(css).toMatch(/\.ob-modal \.cm-modal__body:has\(> \.ob-root > \.ob-packs\)\s*\{[^}]*display:\s*flex/)
  })
})
