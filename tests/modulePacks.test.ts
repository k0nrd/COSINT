/**
 * v2.0 (T-0016, L7, plan §6.3, D9, D11, D12) — packs de modules (src/shared/modulePacks.ts) et
 * textes du lot « packs » (src/renderer/src/i18n/parts/packs.ts).
 *
 * Lit le VRAI catalogue (cosint/market/index.json) : un module ajouté, retiré ou déplacé sans
 * mise à jour de la table fait échouer ce fichier. Couvre :
 *  - la couverture index ↔ packs, les add-ons, les listes « à cocher vous-même » ;
 *  - planPacks et ses invariants I1 à I8 (choix par défaut : AUCUNE installation) ;
 *  - « Installer le pack » (jamais un « à cocher »), « Lancer le groupe », la recherche de pseudo
 *    complète (D11) et son budget de temps ;
 *  - le niveau réseau, calculé depuis l'index (`offline` lu avant `domains`) ;
 *  - les clés `packs.*` : présentes dans les trois langues, sans apostrophe droite ni « @ ».
 * Aucun réseau, aucun Python.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ADDON_CATALOG } from '../src/shared/addonCatalog'
import {
  ENTITY_TYPE_TO_MODULE_KIND,
  LOOKUP_ENGINE_TIMEOUT_S,
  MARKET_ENTITY_TYPE_TO_KIND,
  MODULE_LIMITS,
  NEVER_TRIED_LIVE_MODULES,
  isExplicitOnlyModule,
  isNeverTriedLive,
  modulesForEntity,
  type ModuleInfo
} from '../src/shared/cosintModules'
import {
  MARKET_LIMITS,
  buildMarketItems,
  parseMarketIndex,
  type MarketIndex,
  type MarketModuleItem
} from '../src/shared/moduleMarket'
import {
  DEFAULT_SELECTION,
  FULL_PSEUDO_SEARCH_SLUGS,
  MODULE_PACKS,
  NETWORK_FEW_MAX,
  OPT_IN_MODULES,
  PACK_IDS,
  PACK_MODULE_SLUGS,
  PSEUDO_ENTITY_TYPES,
  checkAllSelection,
  fullPseudoSearch,
  homePackForEntityType,
  homePackOf,
  initialPackSelection,
  isOptInModule,
  isPackId,
  isPseudoEntityType,
  moduleNetwork,
  packAddons,
  packById,
  packEnvFrom,
  packInstallSlugs,
  packMembers,
  packNetwork,
  packOfAddon,
  packRunSlugs,
  packStateOf,
  packsOfSlug,
  planPacks,
  type PackEnv,
  type PackId,
  type PackModuleState,
  type PackPlan,
  type PackSelection
} from '../src/shared/modulePacks'
import { PARTS } from '@/i18n/parts'
import { setLocale, tn, t, type MessageKey } from '@/i18n'

const ROOT = join(__dirname, '..')

function loadIndex(): MarketIndex {
  const index = parseMarketIndex(readFileSync(join(ROOT, 'cosint', 'market', 'index.json'), 'utf8'))
  if (!index) throw new Error('cosint/market/index.json illisible')
  return index
}

const INDEX = loadIndex()
const INCLUDED = new Set(INDEX.included.map((m) => m.slug))
const MARKET = new Set(INDEX.modules.map((m) => m.slug))
const ALL_SLUGS = [...INDEX.included.map((m) => m.slug), ...INDEX.modules.map((m) => m.slug)]

/** Le Market d'un poste neuf : livrés « included », modules du Market « available ». */
const FRESH_ITEMS: MarketModuleItem[] = buildMarketItems({
  index: INDEX,
  records: [],
  installed: [],
  userDirs: [],
  modifiedSlugs: []
})
const FRESH: PackEnv = packEnvFrom(FRESH_ITEMS, [])

/** Copie de `env` avec des états et des désactivations changés. */
function envWith(
  base: PackEnv,
  states: Record<string, PackModuleState | null> = {},
  disabled: readonly string[] = base.disabled
): PackEnv {
  const next: Record<string, PackModuleState> = Object.create(null)
  for (const [slug, state] of Object.entries(base.states)) next[slug] = state
  for (const [slug, state] of Object.entries(states)) {
    if (state === null) delete next[slug]
    else next[slug] = state
  }
  return { states: next, disabled: [...disabled] }
}

const EMPTY_PLAN = { install: [], enable: [], disable: [], skipped: [] }
const changes = (plan: PackPlan): Omit<PackPlan, 'addons'> => ({
  install: plan.install,
  enable: plan.enable,
  disable: plan.disable,
  skipped: plan.skipped
})
const sel = (packs: PackId[], optIns: string[] = []): PackSelection => ({ packs, optIns })
const sortedSel = (s: PackSelection): { packs: string[]; optIns: string[] } => ({
  packs: [...s.packs].sort(),
  optIns: [...s.optIns].sort()
})

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** États réels variés : modules du Market disponibles, installés, personnels ou absents. */
function randomEnv(next: () => number): PackEnv {
  const states: Record<string, PackModuleState | null> = {}
  for (const slug of MARKET) {
    const r = next()
    states[slug] = r < 0.4 ? 'available' : r < 0.8 ? 'installed' : r < 0.9 ? 'personal' : null
  }
  states['my_personal_module'] = 'personal'
  const disabled = [...ALL_SLUGS, 'my_personal_module'].filter(() => next() < 0.3)
  return envWith(FRESH, states, disabled)
}

function randomSelection(next: () => number): PackSelection {
  return {
    packs: PACK_IDS.filter(() => next() < 0.5),
    optIns: [...OPT_IN_MODULES].filter(() => next() < 0.5)
  }
}

/**
 * Applique un plan à l'état réel, comme le fera l'assistant (L9) : install → 'installed' (sans
 * toucher à `disabled`), enable retire de `disabled`, disable y ajoute ; skipped ne change rien.
 */
function applyPlan(env: PackEnv, plan: PackPlan): PackEnv {
  const states: Record<string, PackModuleState> = {}
  for (const slug of plan.install) states[slug] = 'installed'
  const disabled = env.disabled.filter((slug) => !plan.enable.includes(slug))
  for (const slug of plan.disable) if (!disabled.includes(slug)) disabled.push(slug)
  return envWith(env, states, disabled)
}

/** Module livré ou installé, et pas dans `disabled` (même règle que modulePacks.ts). */
function activeIn(env: PackEnv, slug: string): boolean {
  const state = Object.hasOwn(env.states, slug) ? env.states[slug] : null
  return (state === 'included' || state === 'installed') && !env.disabled.includes(slug)
}

/** Module qu'un plan peut rendre actif : livré, installé ou disponible (pas personnel ni absent). */
function possibleIn(env: PackEnv, slug: string): boolean {
  const state = Object.hasOwn(env.states, slug) ? env.states[slug] : null
  return state === 'included' || state === 'installed' || state === 'available'
}

describe('MODULE_PACKS — couverture du catalogue', () => {
  it('8 packs, dans l’ordre de PACK_IDS, identifiants uniques', () => {
    expect(PACK_IDS).toEqual(['pseudo', 'email', 'phone', 'domain', 'ip', 'company', 'person', 'places'])
    expect(MODULE_PACKS.map((p) => p.id)).toEqual([...PACK_IDS])
    for (const id of PACK_IDS) {
      expect(isPackId(id)).toBe(true)
      expect(packById(id)?.id).toBe(id)
    }
    for (const bad of ['other', '', 'constructor', '__proto__', 42, null]) expect(isPackId(bad)).toBe(false)
    expect(packById('other')).toBeNull()
  })

  it('chaque slug de l’index (livrés et Market) est dans au moins un pack', () => {
    expect(ALL_SLUGS.length).toBeGreaterThanOrEqual(28)
    for (const slug of ALL_SLUGS) expect(packsOfSlug(slug), slug).not.toEqual([])
  })

  it('aucun slug inconnu ; livrés dans bundled/alsoBundled, Market dans market/optIn', () => {
    for (const slug of PACK_MODULE_SLUGS) expect(INCLUDED.has(slug) || MARKET.has(slug), slug).toBe(true)
    for (const p of MODULE_PACKS) {
      for (const slug of [...p.bundled, ...p.alsoBundled]) expect(INCLUDED.has(slug), `${p.id} : ${slug}`).toBe(true)
      for (const slug of [...p.market, ...p.optIn]) expect(MARKET.has(slug), `${p.id} : ${slug}`).toBe(true)
    }
  })

  it('chaque slug a exactement un pack maison ; alsoBundled n’est jamais la maison', () => {
    for (const slug of ALL_SLUGS) {
      const homes = MODULE_PACKS.filter((p) => p.bundled.includes(slug) || p.market.includes(slug) || p.optIn.includes(slug))
      expect(homes.length, slug).toBe(1)
      expect(homePackOf(slug), slug).toBe(homes[0].id)
    }
    for (const p of MODULE_PACKS) {
      for (const slug of p.alsoBundled) expect(homePackOf(slug), slug).not.toBe(p.id)
    }
    expect(homePackOf('dns_records')).toBe('domain')
    expect(homePackOf('disposable_email')).toBe('email')
    expect(packsOfSlug('dns_records')).toEqual(['email', 'domain'])
    expect(packsOfSlug('disposable_email')).toEqual(['email', 'domain'])
    for (const bad of ['my_module', '', 'constructor', 42]) {
      expect(homePackOf(bad)).toBeNull()
      expect(packsOfSlug(bad)).toEqual([])
    }
  })

  it('packMembers : bundled, alsoBundled, market puis optIn ; PACK_MODULE_SLUGS sans doublon', () => {
    expect(packMembers('email')).toEqual(['email_footprint', 'gravatar_profile', 'disposable_email', 'dns_records', 'openpgp_key_lookup'])
    expect(packMembers('ip')).toEqual(['rdap_ip', 'ipwhois_geo', 'ip_network_report'])
    expect(new Set(PACK_MODULE_SLUGS).size).toBe(PACK_MODULE_SLUGS.length)
    expect([...PACK_MODULE_SLUGS].sort()).toEqual([...ALL_SLUGS].sort())
  })

  it('table figée', () => {
    expect(Object.isFrozen(MODULE_PACKS)).toBe(true)
    for (const p of MODULE_PACKS) {
      expect(Object.isFrozen(p)).toBe(true)
      for (const list of [p.bundled, p.alsoBundled, p.market, p.optIn, p.addons]) expect(Object.isFrozen(list)).toBe(true)
    }
  })
})

describe('MODULE_PACKS — add-ons', () => {
  it('chaque add-on du catalogue est dans exactement un pack', () => {
    for (const entry of ADDON_CATALOG) {
      const packs = MODULE_PACKS.filter((p) => (p.addons as readonly string[]).includes(entry.id))
      expect(packs.length, entry.id).toBe(1)
      expect(packOfAddon(entry.id), entry.id).toBe(packs[0].id)
    }
  })

  it('aucun add-on inconnu du catalogue dans un pack', () => {
    const known = new Set<string>(ADDON_CATALOG.map((e) => e.id))
    for (const p of MODULE_PACKS) for (const id of p.addons) expect(known.has(id), `${p.id} : ${id}`).toBe(true)
    expect(packOfAddon('nope')).toBeNull()
    expect(packOfAddon(undefined)).toBeNull()
  })

  it('répartition décidée (D9)', () => {
    expect(packById('pseudo')?.addons).toEqual(['sherlock', 'maigret', 'instaloader'])
    expect(packById('email')?.addons).toEqual(['holehe'])
    expect(packById('domain')?.addons).toEqual(['subfinder', 'dnstwist', 'theharvester'])
    expect(packById('places')?.addons).toEqual(['exiftool'])
    for (const id of ['phone', 'ip', 'company', 'person'] as const) expect(packById(id)?.addons).toEqual([])
  })
})

describe('« À cocher vous-même » et « Jamais essayé en réel »', () => {
  it('les listes exactes (D12 arbitré : ip_network_report et company_registries)', () => {
    expect([...OPT_IN_MODULES].sort()).toEqual(
      [
        'company_registries',
        'domain_footprint',
        'ip_network_report',
        'npm_maintainer',
        'openpgp_key_lookup',
        'person_name_search',
        'phone_complaints_us'
      ].sort()
    )
    const optIns = Object.fromEntries(MODULE_PACKS.map((p) => [p.id, [...p.optIn]]))
    expect(optIns).toEqual({
      pseudo: ['npm_maintainer'],
      email: ['openpgp_key_lookup'],
      phone: ['phone_complaints_us'],
      domain: ['domain_footprint'],
      ip: ['ip_network_report'],
      company: ['company_registries'],
      person: ['person_name_search'],
      places: []
    })
    expect(isOptInModule('openpgp_key_lookup')).toBe(true)
    expect(isOptInModule('rdap_ip')).toBe(false)
    expect(isOptInModule('username_sites')).toBe(false)
    expect(isOptInModule(undefined)).toBe(false)
  })

  // E1 (T-0021, 10/12/2026) : les 4 modules du D12 ont été essayés en réel, le badge est retiré
  // et NEVER_TRIED_LIVE_MODULES est vide. Ils restent « à cocher vous-même » (conditions non
  // relues) : c'est un autre mécanisme.
  it('NEVER_TRIED_LIVE_MODULES (D12) : vide après les essais réels ; les 4 modules restent connus et jamais installés d’office', () => {
    expect([...NEVER_TRIED_LIVE_MODULES]).toEqual([])
    for (const slug of ['company_registries', 'domain_footprint', 'email_footprint', 'ip_network_report']) {
      expect(INCLUDED.has(slug) || MARKET.has(slug), slug).toBe(true)
      expect(isNeverTriedLive(slug), slug).toBe(false)
      for (const p of MODULE_PACKS) expect(p.market.includes(slug), `${p.id} : ${slug}`).toBe(false)
      if (MARKET.has(slug)) expect(isOptInModule(slug), slug).toBe(true)
    }
    expect(isNeverTriedLive('rdap_ip')).toBe(false)
    expect(isNeverTriedLive(null)).toBe(false)
  })

  it('le mécanisme reste : un slug ajouté à NEVER_TRIED_LIVE_MODULES porte le badge, et seulement lui', () => {
    const set = NEVER_TRIED_LIVE_MODULES as Set<string>
    set.add('rdap_ip')
    try {
      expect(isNeverTriedLive('rdap_ip')).toBe(true)
      expect(isNeverTriedLive('rdap_domain')).toBe(false)
      expect(isNeverTriedLive(undefined)).toBe(false)
    } finally {
      set.delete('rdap_ip')
    }
    expect(isNeverTriedLive('rdap_ip')).toBe(false)
  })
})

describe('choix par défaut (D9)', () => {
  it('Pseudos, E-mail, Téléphone, Domaines cochés ; aucun « à cocher »', () => {
    expect([...DEFAULT_SELECTION.packs]).toEqual(['pseudo', 'email', 'phone', 'domain'])
    expect([...DEFAULT_SELECTION.optIns]).toEqual([])
    expect(MODULE_PACKS.filter((p) => p.default === 'checked').map((p) => p.id)).toEqual(['pseudo', 'email', 'phone', 'domain'])
    expect(Object.isFrozen(DEFAULT_SELECTION)).toBe(true)
  })

  it('I7 : Personnes n’est ni coché d’office ni ajouté par « Tout cocher »', () => {
    expect(packById('person')?.default).toBe('never')
    expect(DEFAULT_SELECTION.packs).not.toContain('person')
    const all = checkAllSelection()
    expect(all.packs).not.toContain('person')
    expect(all.packs).toEqual(PACK_IDS.filter((id) => id !== 'person'))
    expect(all.optIns).toEqual([])
    expect(checkAllSelection(DEFAULT_SELECTION)).toEqual(all)
    expect(checkAllSelection(sel([])).packs).not.toContain('person')
  })

  it('« Tout cocher » ne décoche rien : Personnes et les « à cocher » déjà cochés restent cochés', () => {
    const current = sel(['person', 'email'], ['person_name_search', 'npm_maintainer'])
    const all = checkAllSelection(current)
    // Ordre de PACK_IDS, Personnes gardé parce qu'il était coché.
    expect(all.packs).toEqual([...PACK_IDS])
    expect(all.optIns).toEqual(['person_name_search', 'npm_maintainer'])
    // Identifiants inconnus écartés ; la sélection reçue n'est pas modifiée.
    const odd = { packs: ['nope', 'ip'], optIns: [] } as unknown as PackSelection
    expect(checkAllSelection(odd).packs).toEqual(PACK_IDS.filter((id) => id !== 'person'))
    expect(current.packs).toEqual(['person', 'email'])
    expect(all.optIns).not.toBe(current.optIns)
  })

  it('I8 : un pack coché d’office n’a aucun module du Market à installer', () => {
    for (const p of MODULE_PACKS.filter((x) => x.default === 'checked')) expect(p.market, p.id).toEqual([])
  })

  it('choix par défaut sur un poste neuf : 0 installation', () => {
    const plan = planPacks(DEFAULT_SELECTION, FRESH)
    expect(plan.install).toEqual([])
    expect(changes(plan)).toEqual(EMPTY_PLAN)
  })
})

describe('planPacks — invariants', () => {
  it('poste neuf : livrés « included », modules du Market « available »', () => {
    for (const slug of INCLUDED) expect(FRESH.states[slug], slug).toBe('included')
    for (const slug of MARKET) expect(FRESH.states[slug], slug).toBe('available')
  })

  it('I1 : planPacks(DEFAULT_SELECTION, poste neuf) ne change rien ; add-ons seulement proposés', () => {
    const plan = planPacks(DEFAULT_SELECTION, FRESH)
    expect(changes(plan)).toEqual(EMPTY_PLAN)
    expect(plan.addons).toEqual(['sherlock', 'maigret', 'instaloader', 'holehe', 'subfinder', 'dnstwist', 'theharvester'])
  })

  it('I2 : initialPackSelection(poste neuf) = DEFAULT_SELECTION', () => {
    const initial = initialPackSelection(FRESH)
    expect([...initial.packs]).toEqual([...DEFAULT_SELECTION.packs])
    expect([...initial.optIns]).toEqual([])
  })

  it('par écart : planPacks(initialPackSelection(env), env) est vide, pour 300 états variés', () => {
    // Ne prouve que la structure « par écart » (un plan absolu échouerait ici) : avec cette
    // sélection, « voulu avant » et « voulu maintenant » sont identiques par construction.
    // L'idempotence (I3) est vérifiée par le test suivant.
    const next = rng(16)
    for (let i = 0; i < 300; i++) {
      const env = randomEnv(next)
      expect(changes(planPacks(initialPackSelection(env), env)), `état n° ${i}`).toEqual(EMPTY_PLAN)
    }
  })

  it('I3 : idempotent — plan appliqué, la même sélection ne change plus rien (3 000 couples)', () => {
    const next = rng(3003)
    for (let i = 0; i < 3000; i++) {
      const env = randomEnv(next)
      const selection = randomSelection(next)
      const checked = new Set(selection.packs)
      const first = planPacks(selection, env)
      const after = applyPlan(env, first)
      const second = planPacks(selection, after)
      const label = `cas n° ${i}`
      expect(second.install, label).toEqual([])
      expect(second.enable, label).toEqual([])
      expect(second.disable, label).toEqual([])
      // skipped : voulu mais impossible (module personnel, slug absent) ; il le reste, rien de neuf.
      for (const slug of second.skipped) expect(first.skipped, label).toContain(slug)
      // L'état obtenu se relit comme la sélection : un pack coché dont tous les modules maison sont
      // possibles est coché ; un pack décoché ne l'est plus (Personnes à part : son seul indicateur
      // est son « à cocher », qui suit sa propre case).
      const initial = initialPackSelection(after)
      for (const p of MODULE_PACKS) {
        if (p.id === 'person') continue
        if (!checked.has(p.id)) expect(initial.packs, `${label} ${p.id}`).not.toContain(p.id)
        else if ([...p.bundled, ...p.market].every((slug) => possibleIn(env, slug))) {
          expect(initial.packs, `${label} ${p.id}`).toContain(p.id)
        }
      }
      // Un « à cocher » suit sa case : décoché → coupé ; coché avec son pack → actif s'il est
      // possible ; coché sans son pack → laissé tel quel (jamais installé sans son pack).
      for (const slug of OPT_IN_MODULES) {
        const expected = !selection.optIns.includes(slug)
          ? false
          : checked.has(homePackOf(slug) as PackId)
            ? possibleIn(env, slug)
            : activeIn(env, slug)
        expect(initial.optIns.includes(slug), `${label} ${slug}`).toBe(expected)
      }
    }
  })

  it('I4, I5, I6 : sur 500 couples (sélection, état) variés', () => {
    const next = rng(2026)
    const order = (slug: string): number => PACK_MODULE_SLUGS.indexOf(slug)
    for (let i = 0; i < 500; i++) {
      const env = randomEnv(next)
      const selection = randomSelection(next)
      const plan = planPacks(selection, env)
      const checked = new Set(selection.packs)
      const label = `cas n° ${i}`
      // I4 : n'installe que des modules disponibles, jamais un « à cocher » non coché ni un add-on.
      for (const slug of plan.install) {
        expect(env.states[slug], label).toBe('available')
        expect(PACK_MODULE_SLUGS, label).toContain(slug)
        expect(slug.startsWith('addon_'), label).toBe(false)
        const home = homePackOf(slug) as PackId
        if (isOptInModule(slug)) {
          expect(selection.optIns, label).toContain(slug)
          expect(checked.has(home), label).toBe(true)
        } else {
          expect(packsOfSlug(slug).some((id) => checked.has(id)), label).toBe(true)
        }
      }
      // I5 : enable et disable disjoints, sans doublon, dans l'ordre de la table.
      for (const list of [plan.install, plan.enable, plan.disable, plan.skipped]) {
        expect(new Set(list).size, label).toBe(list.length)
        const idx = list.map(order)
        expect(idx, label).toEqual([...idx].sort((a, b) => a - b))
      }
      expect(plan.enable.filter((slug) => plan.disable.includes(slug)), label).toEqual([])
      // I6 : un membre (hors « à cocher ») d'un pack coché n'est jamais coupé.
      for (const id of checked) {
        const p = packById(id)!
        for (const slug of [...p.bundled, ...p.alsoBundled, ...p.market]) expect(plan.disable, label).not.toContain(slug)
      }
      // enable : seulement des modules désactivés ; disable : seulement des modules actifs.
      for (const slug of plan.enable) expect(env.disabled, label).toContain(slug)
      for (const slug of plan.disable) {
        expect(env.disabled, label).not.toContain(slug)
        expect(['included', 'installed'], label).toContain(env.states[slug])
      }
      // Jamais un slug hors table (module personnel).
      for (const list of [plan.install, plan.enable, plan.disable, plan.skipped]) {
        for (const slug of list) expect(PACK_MODULE_SLUGS, label).toContain(slug)
      }
      expect(plan.addons, label).toEqual(packAddons(selection))
    }
  })
})

describe('planPacks — cas', () => {
  const without = (...ids: PackId[]): PackId[] => DEFAULT_SELECTION.packs.filter((id) => !ids.includes(id))

  it('décocher E-mail : seuls email_footprint et gravatar_profile sont coupés', () => {
    const plan = planPacks(sel(without('email')), FRESH)
    expect(changes(plan)).toEqual({ ...EMPTY_PLAN, disable: ['email_footprint', 'gravatar_profile'] })
  })

  it('E-mail décoché en gardant Domaines : il ne réapparaît pas coché (critique (a) 8)', () => {
    const env = envWith(FRESH, {}, ['email_footprint', 'gravatar_profile'])
    expect(sortedSel(initialPackSelection(env))).toEqual(sortedSel(sel(without('email'))))
    // dns_records et disposable_email restent actifs : Domaines les veut.
    expect(changes(planPacks(sel(without('email')), env))).toEqual(EMPTY_PLAN)
    // Recocher E-mail réactive ses deux modules propres.
    expect(changes(planPacks(DEFAULT_SELECTION, env))).toEqual({
      ...EMPTY_PLAN,
      enable: ['email_footprint', 'gravatar_profile']
    })
  })

  it('décocher Domaines en gardant E-mail : dns_records et disposable_email restent actifs', () => {
    const plan = planPacks(sel(without('domain')), FRESH)
    expect(changes(plan)).toEqual({ ...EMPTY_PLAN, disable: ['rdap_domain', 'wayback_snapshots', 'hibp_breach_catalog'] })
    const env = envWith(FRESH, {}, plan.disable)
    expect(sortedSel(initialPackSelection(env))).toEqual(sortedSel(sel(without('domain'))))
  })

  it('décocher E-mail et Domaines : dns_records et disposable_email sont coupés aussi', () => {
    const plan = planPacks(sel(without('email', 'domain')), FRESH)
    expect(plan.disable).toEqual([
      'email_footprint',
      'gravatar_profile',
      'disposable_email',
      'dns_records',
      'rdap_domain',
      'wayback_snapshots',
      'hibp_breach_catalog'
    ])
    expect(plan.install).toEqual([])
  })

  it('cocher IP : rdap_ip et ipwhois_geo ; ip_network_report seulement si coché lui-même', () => {
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip']), FRESH))).toEqual({
      ...EMPTY_PLAN,
      install: ['rdap_ip', 'ipwhois_geo']
    })
    expect(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip'], ['ip_network_report']), FRESH).install).toEqual([
      'rdap_ip',
      'ipwhois_geo',
      'ip_network_report'
    ])
  })

  it('cocher Personnes sans son « à cocher » : rien ; avec : person_name_search', () => {
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'person']), FRESH))).toEqual(EMPTY_PLAN)
    expect(planPacks(sel([...DEFAULT_SELECTION.packs, 'person'], ['person_name_search']), FRESH).install).toEqual([
      'person_name_search'
    ])
  })

  it('un « à cocher » coché alors que son pack ne l’est pas : ignoré', () => {
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs], ['ip_network_report', 'person_name_search']), FRESH))).toEqual(
      EMPTY_PLAN
    )
  })

  it('décocher un « à cocher » installé : coupé, jamais désinstallé', () => {
    const env = envWith(FRESH, { npm_maintainer: 'installed' })
    expect(initialPackSelection(env).optIns).toEqual(['npm_maintainer'])
    expect(changes(planPacks(DEFAULT_SELECTION, env))).toEqual({ ...EMPTY_PLAN, disable: ['npm_maintainer'] })
  })

  it('un « à cocher » déjà actif suit sa case, même si son pack est décoché (relecture A-1)', () => {
    // Téléphone coupé, phone_complaints_us installé depuis sa fiche : la case est cochée.
    const env = envWith(FRESH, { phone_complaints_us: 'installed' }, ['phone_parse'])
    const initial = initialPackSelection(env)
    expect(initial.packs).not.toContain('phone')
    expect(initial.optIns).toEqual(['phone_complaints_us'])
    // « Choix par défaut » en gardant la case : seul phone_parse change, et le passage suivant
    // ne coupe pas phone_complaints_us.
    const keep = sel([...DEFAULT_SELECTION.packs], ['phone_complaints_us'])
    const first = planPacks(keep, env)
    expect(changes(first)).toEqual({ ...EMPTY_PLAN, enable: ['phone_parse'] })
    expect(changes(planPacks(keep, applyPlan(env, first)))).toEqual(EMPTY_PLAN)
    // Pack décoché, case gardée : rien ; case décochée : coupé dès le premier passage.
    const phoneOff = DEFAULT_SELECTION.packs.filter((id) => id !== 'phone')
    expect(changes(planPacks(sel(phoneOff, ['phone_complaints_us']), env))).toEqual(EMPTY_PLAN)
    expect(changes(planPacks(sel(phoneOff), env))).toEqual({ ...EMPTY_PLAN, disable: ['phone_complaints_us'] })
  })

  it('cocher IP en décochant ip_network_report installé seul : il est coupé tout de suite', () => {
    const env = envWith(FRESH, { ip_network_report: 'installed' })
    expect(initialPackSelection(env).packs).not.toContain('ip')
    const selection = sel([...DEFAULT_SELECTION.packs, 'ip'])
    const first = planPacks(selection, env)
    expect(changes(first)).toEqual({ ...EMPTY_PLAN, install: ['rdap_ip', 'ipwhois_geo'], disable: ['ip_network_report'] })
    expect(changes(planPacks(selection, applyPlan(env, first)))).toEqual(EMPTY_PLAN)
  })

  it('un « à cocher » installé mais désactivé, pack décoché : jamais réactivé par sa seule case', () => {
    const env = envWith(FRESH, { npm_maintainer: 'installed' }, ['npm_maintainer'])
    const pseudoOff = DEFAULT_SELECTION.packs.filter((id) => id !== 'pseudo')
    const plan = planPacks(sel(pseudoOff, ['npm_maintainer']), env)
    expect(plan.enable).not.toContain('npm_maintainer')
    expect(plan.install).not.toContain('npm_maintainer')
  })

  it('module installé et désactivé : enable, pas install', () => {
    const env = envWith(FRESH, { rdap_ip: 'installed' }, ['rdap_ip'])
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip']), env))).toEqual({
      ...EMPTY_PLAN,
      install: ['ipwhois_geo'],
      enable: ['rdap_ip']
    })
  })

  it('module disponible mais dans disabled : install ET enable (l’installation ne réactive pas)', () => {
    const env = envWith(FRESH, {}, ['ipwhois_geo'])
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip']), env))).toEqual({
      ...EMPTY_PLAN,
      install: ['rdap_ip', 'ipwhois_geo'],
      enable: ['ipwhois_geo']
    })
  })

  it('module personnel portant un slug du catalogue, ou slug absent : skipped, jamais installé', () => {
    const env = envWith(FRESH, { rdap_ip: 'personal', ipwhois_geo: null })
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip']), env))).toEqual({
      ...EMPTY_PLAN,
      skipped: ['rdap_ip', 'ipwhois_geo']
    })
  })

  it('un module personnel hors table, présent dans disabled, n’est jamais touché', () => {
    const env = envWith(FRESH, { my_module: 'personal' }, ['my_module'])
    for (const selection of [DEFAULT_SELECTION, checkAllSelection(), sel([])]) {
      const plan = planPacks(selection, env)
      for (const list of [plan.install, plan.enable, plan.disable, plan.skipped]) expect(list).not.toContain('my_module')
    }
  })

  it('un réglage fait à la main est respecté (par écart, pas en absolu)', () => {
    const env = envWith(FRESH, {}, ['username_sites'])
    // Pseudos reste coché (ses autres modules sont actifs) : ajouter IP ne réactive pas username_sites.
    expect(changes(planPacks(sel([...DEFAULT_SELECTION.packs, 'ip']), env))).toEqual({
      ...EMPTY_PLAN,
      install: ['rdap_ip', 'ipwhois_geo']
    })
  })

  it('« Tout cocher » sur un poste neuf : les modules market des packs non cochés, aucun « à cocher »', () => {
    const plan = planPacks(checkAllSelection(), FRESH)
    expect(plan.install).toEqual(['rdap_ip', 'ipwhois_geo', 'fr_company_registry', 'gleif_lei', 'fr_address_geocode', 'btc_address'])
    for (const slug of plan.install) expect(isOptInModule(slug)).toBe(false)
    expect(plan.addons).toContain('exiftool')
  })

  it('« Tout cocher » sur un poste déjà réglé : ne coupe ni Personnes ni un « à cocher » installé (relecture A-3)', () => {
    const env = envWith(FRESH, { npm_maintainer: 'installed', person_name_search: 'installed' })
    const initial = initialPackSelection(env)
    expect(initial.packs).toContain('person')
    expect([...initial.optIns].sort()).toEqual(['npm_maintainer', 'person_name_search'])
    const all = checkAllSelection(initial)
    expect(all.packs).toContain('person')
    const plan = planPacks(all, env)
    expect(plan.disable).toEqual([])
    expect(plan.install).toEqual(['rdap_ip', 'ipwhois_geo', 'fr_company_registry', 'gleif_lei', 'fr_address_geocode', 'btc_address'])
  })

  it('« Tout cocher » depuis l’état réel ne coupe jamais rien, pour 500 états variés', () => {
    const next = rng(346)
    for (let i = 0; i < 500; i++) {
      const env = randomEnv(next)
      const plan = planPacks(checkAllSelection(initialPackSelection(env)), env)
      expect(plan.disable, `état n° ${i}`).toEqual([])
      for (const slug of plan.install) expect(isOptInModule(slug), `état n° ${i}`).toBe(false)
    }
  })

  it('tout décocher : coupe les livrés, ne désinstalle rien', () => {
    const plan = planPacks(sel([]), FRESH)
    expect([...plan.disable].sort()).toEqual([...INCLUDED].sort())
    expect(plan.install).toEqual([])
    expect(plan.addons).toEqual([])
  })

  it('sélection invalide : identifiants inconnus et valeurs non textuelles ignorés', () => {
    const odd = { packs: ['pseudo', 'email', 'phone', 'domain', 'nope'], optIns: [42, null, 'nope'] } as unknown as PackSelection
    expect(changes(planPacks(odd, FRESH))).toEqual(EMPTY_PLAN)
  })
})

describe('packInstallSlugs, packAddons, packStateOf, packEnvFrom', () => {
  it('« Installer le pack » n’installe jamais un « à cocher » ni un add-on', () => {
    for (const p of MODULE_PACKS) {
      for (const env of [undefined, FRESH]) {
        const slugs = packInstallSlugs(p.id, env)
        for (const slug of slugs) {
          expect(isOptInModule(slug), `${p.id} : ${slug}`).toBe(false)
          expect(p.market, p.id).toContain(slug)
        }
      }
    }
    expect(packInstallSlugs('ip', FRESH)).toEqual(['rdap_ip', 'ipwhois_geo'])
    expect(packInstallSlugs('company', FRESH)).toEqual(['fr_company_registry', 'gleif_lei'])
    expect(packInstallSlugs('places', FRESH)).toEqual(['fr_address_geocode', 'btc_address'])
    for (const id of ['pseudo', 'email', 'phone', 'domain', 'person'] as const) expect(packInstallSlugs(id, FRESH)).toEqual([])
  })

  it('avec l’état réel : seulement les modules encore disponibles', () => {
    const env = envWith(FRESH, { rdap_ip: 'installed', ipwhois_geo: 'personal' })
    expect(packInstallSlugs('ip', env)).toEqual([])
    expect(packInstallSlugs('ip')).toEqual(['rdap_ip', 'ipwhois_geo'])
    expect(packInstallSlugs('nope' as PackId, FRESH)).toEqual([])
  })

  it('packAddons : add-ons des packs cochés, dans l’ordre, sans doublon', () => {
    expect(packAddons(sel(['places', 'email']))).toEqual(['holehe', 'exiftool'])
    expect(packAddons(sel([]))).toEqual([])
  })

  it('packStateOf : à mettre à jour ou modifié = installé', () => {
    expect(packStateOf('update')).toBe('installed')
    expect(packStateOf('modified')).toBe('installed')
    for (const s of ['included', 'available', 'installed', 'personal'] as const) expect(packStateOf(s)).toBe(s)
  })

  it('packEnvFrom : premier élément par slug, table sans prototype', () => {
    const env = packEnvFrom(
      [
        { slug: 'rdap_ip', state: 'update' },
        { slug: 'rdap_ip', state: 'available' },
        { slug: 'constructor', state: 'personal' }
      ],
      ['x']
    )
    expect(env.states['rdap_ip']).toBe('installed')
    expect(env.states['constructor']).toBe('personal')
    expect(Object.getPrototypeOf(env.states)).toBeNull()
    expect(env.disabled).toEqual(['x'])
  })
})

/** Modules du moteur « tout installé » d'après l'index (pour modulesForEntity). */
function engineModules(): ModuleInfo[] {
  const base = { version: '1.0.0', tier: 'bundled' as const, state: 'declared' as const, description: '', author: 'COSINT', issues: [] }
  return [
    ...INDEX.included.map(
      (m): ModuleInfo => ({
        ...base,
        slug: m.slug,
        name: m.name,
        kind: m.kind,
        targets: [...m.targets],
        origin: 'bundled',
        source: 'bundled',
        domains: [...m.domains],
        ...(m.domainsTotal !== undefined ? { domainsTotal: m.domainsTotal } : {})
      })
    ),
    ...INDEX.modules.map(
      (m): ModuleInfo => ({
        ...base,
        tier: 'community',
        slug: m.slug,
        name: m.name.fr,
        kind: m.kind,
        targets: [...m.targets],
        origin: 'user',
        source: 'market',
        entityTypes: [...m.entityTypes],
        domains: [...m.domains]
      })
    )
  ]
}

describe('« Lancer le groupe » (packRunSlugs)', () => {
  const all = engineModules()
  const withExtras = [
    ...all,
    { slug: 'addon_sherlock' },
    { slug: 'addon_holehe' },
    { slug: 'my_personal_module' }
  ] as unknown as ModuleInfo[]

  it('jamais un module à demande explicite ni un add-on ; seulement les membres présents', () => {
    for (const p of MODULE_PACKS) {
      const slugs = packRunSlugs(p.id, withExtras)
      const members = packMembers(p.id)
      for (const slug of slugs) {
        expect(isExplicitOnlyModule(slug), `${p.id} : ${slug}`).toBe(false)
        expect(slug.startsWith('addon_'), `${p.id} : ${slug}`).toBe(false)
        expect(members, p.id).toContain(slug)
      }
      // Exactement les membres présents, hors demande explicite, dans l'ordre de la liste fournie.
      expect(slugs, p.id).toEqual(
        withExtras.map((m) => m.slug).filter((slug) => members.includes(slug) && !isExplicitOnlyModule(slug))
      )
    }
  })

  it('pseudo sur un pseudo : sans username_sites, avec npm_maintainer s’il est là', () => {
    const compatible = modulesForEntity(all, 'username')
    const slugs = packRunSlugs('pseudo', compatible)
    expect(slugs).not.toContain('username_sites')
    expect(slugs).toContain('npm_maintainer')
    expect(slugs).toEqual(compatible.map((m) => m.slug).filter((s) => s !== 'username_sites'))
  })

  it('ordre de compatible ; Personnes et pack inconnu : []', () => {
    const reversed = [...modulesForEntity(all, 'domain_name')].reverse()
    expect(packRunSlugs('domain', reversed)).toEqual(
      reversed.map((m) => m.slug).filter((s) => packMembers('domain').includes(s))
    )
    expect(packRunSlugs('person', all)).toEqual([])
    expect(packRunSlugs('nope' as PackId, all)).toEqual([])
    expect(packRunSlugs('email', [])).toEqual([])
  })
})

describe('« Recherche de pseudo complète » (D11)', () => {
  const all = engineModules()

  it('la liste exacte, livrée, ciblant les pseudos, dans le pack Pseudos', () => {
    expect([...FULL_PSEUDO_SEARCH_SLUGS]).toEqual([
      'username_sites',
      'github_profile',
      'keybase_profile',
      'devto_profile',
      'bluesky_profile',
      'mastodon_profile'
    ])
    for (const slug of FULL_PSEUDO_SEARCH_SLUGS) {
      const entry = INDEX.included.find((m) => m.slug === slug)
      expect(entry, slug).toBeDefined()
      expect(entry?.targets, slug).toContain('username')
      expect(packById('pseudo')?.bundled, slug).toContain(slug)
    }
    expect([...PSEUDO_ENTITY_TYPES]).toEqual(['username', 'alias'])
  })

  it('sur un pseudo ou un alias, tout installé : les 6 modules, en un seul lancement', () => {
    for (const type of ['username', 'alias']) {
      expect(isPseudoEntityType(type)).toBe(true)
      expect(fullPseudoSearch(type, modulesForEntity(all, type))).toEqual({
        slugs: [...FULL_PSEUDO_SEARCH_SLUGS],
        missing: []
      })
    }
  })

  it('pas sur user_id, account_profile, e-mail, personne ni un type inconnu', () => {
    for (const type of ['user_id', 'account_profile', 'email_address', 'person', 'social', 'custom:x', '']) {
      expect(isPseudoEntityType(type), type).toBe(false)
      expect(fullPseudoSearch(type, all), type).toBeNull()
    }
  })

  it('masquée sans username_sites ; les profils absents vont dans missing', () => {
    const compatible = modulesForEntity(all, 'username')
    expect(fullPseudoSearch('username', compatible.filter((m) => m.slug !== 'username_sites'))).toBeNull()
    expect(fullPseudoSearch('username', compatible.filter((m) => m.slug !== 'github_profile'))).toEqual({
      slugs: ['username_sites', 'keybase_profile', 'devto_profile', 'bluesky_profile', 'mastodon_profile'],
      missing: ['github_profile']
    })
    expect(fullPseudoSearch('username', [{ slug: 'username_sites' }])).toEqual({
      slugs: ['username_sites'],
      missing: FULL_PSEUDO_SEARCH_SLUGS.slice(1)
    })
  })

  it('ordre de la liste, jamais npm_maintainer ni un add-on ; packRunSlugs garde la règle explicite', () => {
    const compatible = [
      { slug: 'addon_sherlock' },
      { slug: 'npm_maintainer' },
      ...[...FULL_PSEUDO_SEARCH_SLUGS].reverse().map((slug) => ({ slug }))
    ]
    const found = fullPseudoSearch('alias', compatible)
    expect(found?.slugs).toEqual([...FULL_PSEUDO_SEARCH_SLUGS])
    expect(packRunSlugs('pseudo', compatible)).not.toContain('username_sites')
  })

  it('budget : 4 modules en parallèle (ordre des slugs) finissent sous LOOKUP_ENGINE_TIMEOUT_S', () => {
    expect(LOOKUP_ENGINE_TIMEOUT_S).toBe(Math.max(5, Math.floor(MODULE_LIMITS.runTimeoutMs / 1000) - 10))
    expect(LOOKUP_ENGINE_TIMEOUT_S).toBe(110)
    // Même calcul que le processus principal (--timeout donné au moteur).
    expect(readFileSync(join(ROOT, 'src', 'main', 'modules.ts'), 'utf8')).toContain(
      'Math.max(5, Math.floor(MODULE_LIMITS.runTimeoutMs / 1000) - 10)'
    )
    const budgets = [...FULL_PSEUDO_SEARCH_SLUGS].sort().map((slug) => {
      const text = readFileSync(join(ROOT, 'cosint', 'modules', slug, 'manifest.yaml'), 'utf8')
      const match = /per_target_timeout_s:\s*(\d+)/.exec(text)
      expect(match, slug).not.toBeNull()
      return Number(match![1])
    })
    const workers = [0, 0, 0, 0] // max_parallel = 4 (cosint/core/engine.py)
    for (const budget of budgets) {
      workers.sort((a, b) => a - b)
      workers[0] += budget
    }
    expect(Math.max(...workers)).toBeLessThanOrEqual(LOOKUP_ENGINE_TIMEOUT_S)
  })
})

describe('homePackForEntityType', () => {
  it('couvre tous les types d’entité des deux tables et les types hérités', () => {
    const types = [
      ...Object.keys(ENTITY_TYPE_TO_MODULE_KIND),
      ...Object.keys(MARKET_ENTITY_TYPE_TO_KIND),
      'domain',
      'email',
      'phone',
      'social'
    ]
    for (const type of types) expect(isPackId(homePackForEntityType(type)), type).toBe(true)
  })

  it('les choix attendus ; null pour un type personnalisé ou inconnu', () => {
    const expected: Record<string, PackId> = {
      username: 'pseudo',
      alias: 'pseudo',
      account_profile: 'pseudo',
      email_address: 'email',
      phone_number: 'phone',
      domain_name: 'domain',
      website: 'domain',
      event: 'domain',
      ip: 'ip',
      company: 'company',
      person: 'person',
      wallet: 'places',
      image: 'places'
    }
    for (const [type, id] of Object.entries(expected)) expect(homePackForEntityType(type), type).toBe(id)
    for (const bad of ['custom:x', 'nope', '__proto__', 'constructor', 42]) expect(homePackForEntityType(bad)).toBeNull()
  })

  it('un module partagé est dans le pack maison de l’entité quand il y est compatible', () => {
    const all = engineModules()
    expect(packsOfSlug('dns_records')).toContain(homePackForEntityType('email_address'))
    expect(packsOfSlug('dns_records')).toContain(homePackForEntityType('domain_name'))
    expect(modulesForEntity(all, 'email_address').map((m) => m.slug)).toContain('dns_records')
    expect(modulesForEntity(all, 'domain_name').map((m) => m.slug)).toContain('disposable_email')
  })
})

describe('niveau réseau (offline lu avant domains)', () => {
  const item = (slug: string): MarketModuleItem => {
    const found = FRESH_ITEMS.find((m) => m.slug === slug)
    if (!found) throw new Error(slug)
    return found
  }

  it('NETWORK_FEW_MAX = 50 = MARKET_LIMITS.maxDomains', () => {
    expect(NETWORK_FEW_MAX).toBe(50)
    expect(NETWORK_FEW_MAX).toBe(MARKET_LIMITS.maxDomains)
  })

  it('phone_parse et disposable_email sont hors ligne malgré leur github.com', () => {
    for (const slug of ['phone_parse', 'disposable_email']) {
      expect(item(slug).offline, slug).toBe(true)
      expect(item(slug).domains, slug).toContain('github.com')
      const net = moduleNetwork(item(slug))
      expect(net.level, slug).toBe('offline')
      expect(net.hosts, slug).toEqual([])
      expect(net.count, slug).toBe(0)
      expect(net.offline, slug).toEqual([slug])
    }
  })

  it('aucun pack ne liste github.com, même avec tous ses « à cocher »', () => {
    for (const p of MODULE_PACKS) expect(packNetwork(p.id, FRESH_ITEMS, p.optIn).hosts, p.id).not.toContain('github.com')
  })

  it('username_sites compte tous ses sites (domainsTotal), pas seulement ceux listés', () => {
    const entry = INDEX.included.find((m) => m.slug === 'username_sites')!
    const net = moduleNetwork(item('username_sites'))
    expect(net.count).toBe(Math.max(entry.domainsTotal ?? 0, entry.domains.length))
    expect(net.count).toBeGreaterThan(entry.domains.length)
    expect(net.moreHosts).toBe(net.count - net.hosts.length)
    expect(net.level).toBe('many')
  })

  it('niveaux par défaut : seul Pseudos est « beaucoup de sites », Téléphone hors ligne, Personnes null', () => {
    const levels = Object.fromEntries(PACK_IDS.map((id) => [id, packNetwork(id, FRESH_ITEMS).level]))
    expect(levels.pseudo).toBe('many')
    expect(levels.phone).toBe('offline')
    expect(levels.person).toBeNull()
    for (const id of ['email', 'domain', 'ip', 'company', 'places'] as const) expect(levels[id], id).toBe('few')
    expect(packNetwork('person', FRESH_ITEMS, ['person_name_search']).level).toBe('few')
    // Téléphone avec son « à cocher » (en ligne) n'est plus hors ligne.
    expect(packNetwork('phone', FRESH_ITEMS, ['phone_complaints_us']).level).toBe('few')
  })

  it('le niveau est calculé : passer offline sur une entrée factice le change', () => {
    const fake = { slug: 'rdap_ip', source: 'market' as const, domains: ['a.example', 'b.example'] }
    expect(moduleNetwork(fake).level).toBe('few')
    expect(moduleNetwork({ ...fake, offline: true }).level).toBe('offline')
    const many = { ...fake, domains: ['a.example'], domainsTotal: NETWORK_FEW_MAX + 1 }
    expect(moduleNetwork(many)).toMatchObject({ level: 'many', count: NETWORK_FEW_MAX + 1, moreHosts: NETWORK_FEW_MAX })
    expect(moduleNetwork({ ...many, domainsTotal: NETWORK_FEW_MAX }).level).toBe('few')
  })

  it('un module personnel qui se dit hors ligne compte ses domaines', () => {
    const own = { slug: 'mine', source: 'personal' as const, domains: ['x.example'], offline: true }
    expect(moduleNetwork(own)).toMatchObject({ level: 'few', count: 1, offline: [] })
  })

  it('hôtes communs comptés une fois ; modules absents dans missing', () => {
    const mods = [
      { slug: 'rdap_ip', domains: ['shared.example', 'a.example'] },
      { slug: 'ipwhois_geo', domains: ['shared.example'] }
    ]
    expect(packNetwork('ip', mods)).toEqual({
      level: 'few',
      hosts: ['a.example', 'shared.example'],
      moreHosts: 0,
      count: 2,
      offline: [],
      missing: []
    })
    expect(packNetwork('ip', mods, ['ip_network_report']).missing).toEqual(['ip_network_report'])
    expect(packNetwork('places', []).level).toBeNull()
    expect(moduleNetwork({ slug: 'empty', domains: [] }).level).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────
// Textes du lot « packs »
// ─────────────────────────────────────────────────────────────────────

const PACKS = PARTS.packs as unknown as Record<'fr' | 'en' | 'pl', Record<string, string>>
const LANGS = ['fr', 'en', 'pl'] as const

/** Fichiers .ts / .tsx sous un dossier. */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path))
    else if (/\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

describe('textes packs.*', () => {
  afterEach(() => setLocale('fr'))

  it('chaque pack a son nom et sa phrase, dans les trois langues', () => {
    for (const id of PACK_IDS) {
      for (const lang of LANGS) {
        expect(PACKS[lang][`packs.name.${id}`]?.trim(), `${id} ${lang}`).toBeTruthy()
        expect(PACKS[lang][`packs.desc.${id}`]?.trim(), `${id} ${lang}`).toBeTruthy()
      }
    }
  })

  it('aucune apostrophe droite ni « @ » ; jamais un nombre de sites écrit en dur', () => {
    for (const lang of LANGS) {
      for (const [key, text] of Object.entries(PACKS[lang])) {
        expect(key.startsWith('packs.'), key).toBe(true)
        expect(text.includes("'"), `${key} ${lang}`).toBe(false)
        expect(text.includes('@'), `${key} ${lang}`).toBe(false)
        expect(/\b1[0-9]{2}\b/.test(text), `${key} ${lang}`).toBe(false)
      }
    }
  })

  it('pluriels complets (.one, .few, .many) avec {count}', () => {
    const bases = new Set(
      Object.keys(PACKS.fr)
        .filter((key) => /\.(one|few|many)$/.test(key))
        .map((key) => key.replace(/\.(one|few|many)$/, ''))
    )
    expect(bases.size).toBeGreaterThan(0)
    for (const base of bases) {
      for (const suffix of ['one', 'few', 'many']) {
        for (const lang of LANGS) expect(PACKS[lang][`${base}.${suffix}`], `${base}.${suffix} ${lang}`).toContain('{count}')
      }
    }
  })

  it('pluriels polonais : 1, 2 à 4, 5 et plus, 22', () => {
    setLocale('pl')
    expect(tn('packs.market.installDone', 1, { pack: 'IP' })).toBe('„IP”: zainstalowano 1 moduł.')
    expect(tn('packs.market.installDone', 3, { pack: 'IP' })).toBe('„IP”: zainstalowano 3 moduły.')
    expect(tn('packs.market.installDone', 5, { pack: 'IP' })).toBe('„IP”: zainstalowano 5 modułów.')
    expect(tn('packs.network.manySites', 152)).toBe('Wiele witryn: 152 witryny lub usługi')
    setLocale('fr')
    expect(tn('packs.included', 1)).toBe('1 module inclus')
    expect(tn('packs.included', 7)).toBe('7 modules inclus')
  })

  it('paramètres attendus par le Market et le menu', () => {
    for (const lang of LANGS) {
      expect(PACKS[lang]['packs.addons.ready'], lang).toContain('{modules}')
      expect(PACKS[lang]['packs.addons.ready'], lang).toContain('{tools}')
      expect(PACKS[lang]['packs.market.installPackHint'], lang).toContain('{optin}')
      expect(PACKS[lang]['packs.menu.fullPseudoHint'], lang).toContain('{sites}')
      expect(PACKS[lang]['packs.menu.fullPseudoHint'], lang).toContain('{seconds}')
    }
    const hint = t('packs.market.installPackHint', { optin: t('packs.market.optIn') })
    expect(hint).toContain(t('packs.market.optIn'))
  })

  it('toutes les clés packs.* citées dans le code existent', () => {
    const files = sourceFiles(join(ROOT, 'src', 'renderer', 'src'))
    expect(files.length).toBeGreaterThan(0)
    const keys = new Set(Object.keys(PACKS.fr))
    const used = new Set<string>()
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/['"`](packs\.[a-zA-Z][\w.-]*)['"`]/g)) {
        if (/\.tsx?$/.test(match[1])) continue
        used.add(match[1])
      }
    }
    for (const key of used) {
      const plural = keys.has(`${key}.one`) && keys.has(`${key}.few`) && keys.has(`${key}.many`)
      expect(keys.has(key) || plural, key).toBe(true)
    }
    // Garde-fou du test : le lot lui-même est lu.
    expect(used.has('packs.name.pseudo')).toBe(true)
    expect(existsSync(join(ROOT, 'src', 'renderer', 'src', 'i18n', 'parts', 'packs.ts'))).toBe(true)
  })

  it('t() sert les clés du lot (aucune clé brute)', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      for (const id of PACK_IDS) expect(t(`packs.name.${id}` as MessageKey)).toBe(PACKS[lang][`packs.name.${id}`])
    }
  })
})
