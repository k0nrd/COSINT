/**
 * v2.0 (L7, plan §6.3, décisions D9, D11, D12) — packs de modules : les modules du catalogue
 * rangés par thème (pseudos, e-mail, téléphone…). Une seule table pour le Market (sections,
 * « Installer le pack »), le clic droit (« Modules ▸ <pack> ▸ », « Lancer le groupe »,
 * « Recherche de pseudo complète ») et l'assistant du premier lancement (L9, planPacks).
 *
 * Règles :
 *  - `bundled` : modules livrés dont c'est le pack « maison » (section du Market) ;
 *    `alsoBundled` : livrés rangés ailleurs mais utiles ici aussi (dns_records pour l'e-mail,
 *    disposable_email pour les domaines) ; un module reste actif tant qu'un de ses packs est
 *    coché ;
 *  - `market` : modules du Market installés quand on coche le pack ou par « Installer le pack » ;
 *  - `optIn` : « à cocher vous-même » — JAMAIS coché ni installé d'office par un pack (D12 :
 *    conditions non lues, ou recherche sensible ; ip_network_report, domain_footprint et
 *    company_registries ont été essayés en réel le 10/12/2026, T-0021, mais gardent ce statut) ;
 *    « Installer le pack »
 *    ne les prend pas, « Tout cocher » n'en ajoute aucun (il garde ceux déjà cochés) ; installés
 *    depuis leur fiche, une installation à la fois (DECISIONS n° 50), ou par l'assistant si leur
 *    case ET celle de leur pack sont cochées ; un « à cocher » déjà actif suit sa propre case ;
 *  - `addons` : outils externes PROPOSÉS, jamais cochés, jamais installés par un pack, jamais
 *    lancés par « Lancer le groupe » ;
 *  - `default` : 'checked' (coché d'office), 'unchecked', 'never' (jamais coché d'office ni
 *    ajouté par « Tout cocher », mais gardé s'il était coché).
 *    Avec les choix par défaut, AUCUNE installation (I1, I8).
 *
 * Fichier PUR (ni electron, ni node, ni `@/i18n`) : compilé par tsconfig.node.json et
 * tsconfig.web.json. Les textes (noms et phrases des packs) sont dans
 * src/renderer/src/i18n/parts/packs.ts : `packs.name.<id>` et `packs.desc.<id>`.
 */
import type { AddonId } from './addons/types'
import type { MarketModuleState, MarketSource } from './moduleMarket'
import { defaultRunSlugs } from './cosintModules'

/** Les huit packs, dans l'ordre d'affichage (Market, clic droit, assistant). */
export const PACK_IDS = ['pseudo', 'email', 'phone', 'domain', 'ip', 'company', 'person', 'places'] as const
export type PackId = (typeof PACK_IDS)[number]

/** 'never' : jamais coché d'office ni ajouté par « Tout cocher » (recherche de personnes). */
export type PackDefault = 'checked' | 'unchecked' | 'never'

export interface ModulePack {
  readonly id: PackId
  readonly default: PackDefault
  /** Modules livrés dont c'est le pack « maison ». */
  readonly bundled: readonly string[]
  /** Modules livrés dont le pack maison est un autre pack. */
  readonly alsoBundled: readonly string[]
  /** Modules du Market installés par le pack (case cochée, « Installer le pack »). */
  readonly market: readonly string[]
  /** « À cocher vous-même » : jamais par le pack seul. */
  readonly optIn: readonly string[]
  /** Outils externes proposés, jamais cochés ni lancés par le groupe. */
  readonly addons: readonly AddonId[]
}

function pack(p: ModulePack): ModulePack {
  return Object.freeze({
    ...p,
    bundled: Object.freeze([...p.bundled]),
    alsoBundled: Object.freeze([...p.alsoBundled]),
    market: Object.freeze([...p.market]),
    optIn: Object.freeze([...p.optIn]),
    addons: Object.freeze([...p.addons])
  })
}

/**
 * La table (plan §6.3, D12 arbitré : ip_network_report et company_registries « à cocher
 * vous-même »). Ordre = PACK_IDS.
 */
export const MODULE_PACKS: readonly ModulePack[] = Object.freeze([
  pack({
    id: 'pseudo',
    default: 'checked',
    bundled: [
      'username_sites',
      'github_profile',
      'keybase_profile',
      'devto_profile',
      'bluesky_profile',
      'mastodon_profile',
      'avatar_owner_lookup'
    ],
    alsoBundled: [],
    market: [],
    optIn: ['npm_maintainer'],
    addons: ['sherlock', 'maigret', 'instaloader']
  }),
  pack({
    id: 'email',
    default: 'checked',
    bundled: ['email_footprint', 'gravatar_profile', 'disposable_email'],
    alsoBundled: ['dns_records'],
    market: [],
    optIn: ['openpgp_key_lookup'],
    addons: ['holehe']
  }),
  pack({
    id: 'phone',
    default: 'checked',
    bundled: ['phone_parse'],
    alsoBundled: [],
    market: [],
    optIn: ['phone_complaints_us'],
    addons: []
  }),
  pack({
    id: 'domain',
    default: 'checked',
    bundled: ['dns_records', 'rdap_domain', 'wayback_snapshots', 'hibp_breach_catalog'],
    alsoBundled: ['disposable_email'],
    market: [],
    optIn: ['domain_footprint'],
    addons: ['subfinder', 'dnstwist', 'theharvester']
  }),
  pack({
    id: 'ip',
    default: 'unchecked',
    bundled: [],
    alsoBundled: [],
    market: ['rdap_ip', 'ipwhois_geo'],
    optIn: ['ip_network_report'],
    addons: []
  }),
  pack({
    id: 'company',
    default: 'unchecked',
    bundled: [],
    alsoBundled: [],
    market: ['fr_company_registry', 'gleif_lei'],
    optIn: ['company_registries'],
    addons: []
  }),
  pack({
    id: 'person',
    default: 'never',
    bundled: [],
    alsoBundled: [],
    market: [],
    optIn: ['person_name_search'],
    addons: []
  }),
  pack({
    id: 'places',
    default: 'unchecked',
    bundled: [],
    alsoBundled: [],
    market: ['fr_address_geocode', 'btc_address'],
    optIn: [],
    addons: ['exiftool']
  })
])

const PACK_ID_SET: ReadonlySet<string> = new Set<string>(PACK_IDS)

export function isPackId(value: unknown): value is PackId {
  return typeof value === 'string' && PACK_ID_SET.has(value)
}

/** Pack de cet identifiant (ou le pack lui-même) ; null si inconnu. */
export function packById(id: PackId | ModulePack | string): ModulePack | null {
  if (typeof id === 'object' && id !== null) return id
  return MODULE_PACKS.find((p) => p.id === id) ?? null
}

function unique(slugs: readonly string[]): string[] {
  return [...new Set(slugs)]
}

/** Tous les modules d'un pack : bundled, alsoBundled, market puis optIn, sans doublon. */
export function packMembers(id: PackId | ModulePack): string[] {
  const p = packById(id)
  return p ? unique([...p.bundled, ...p.alsoBundled, ...p.market, ...p.optIn]) : []
}

/** Tous les slugs de la table, dans l'ordre (packs, puis bundled, alsoBundled, market, optIn). */
export const PACK_MODULE_SLUGS: readonly string[] = Object.freeze(unique(MODULE_PACKS.flatMap((p) => packMembers(p))))

/** Modules « à cocher vous-même » de tous les packs. */
export const OPT_IN_MODULES: ReadonlySet<string> = new Set(MODULE_PACKS.flatMap((p) => p.optIn))

/** true si ce module n'est jamais coché ni installé d'office par un pack. */
export function isOptInModule(slug: unknown): boolean {
  return typeof slug === 'string' && OPT_IN_MODULES.has(slug)
}

/** Packs qui listent ce module (toutes catégories), dans l'ordre de PACK_IDS. */
export function packsOfSlug(slug: unknown): PackId[] {
  if (typeof slug !== 'string') return []
  return MODULE_PACKS.filter((p) => packMembers(p).includes(slug)).map((p) => p.id)
}

/**
 * Pack « maison » d'un module (section du Market où sa fiche apparaît UNE fois) : celui qui le
 * met dans `bundled`, `market` ou `optIn` (jamais `alsoBundled`). null : hors table (module
 * personnel, futur module du Market).
 */
export function homePackOf(slug: unknown): PackId | null {
  if (typeof slug !== 'string') return null
  const home = MODULE_PACKS.find((p) => p.bundled.includes(slug) || p.market.includes(slug) || p.optIn.includes(slug))
  return home ? home.id : null
}

/**
 * Pack « maison » d'un type d'entité (clic droit) : y vont les modules listés par plusieurs
 * packs et ceux hors table. Couvre ENTITY_TYPE_TO_MODULE_KIND, MARKET_ENTITY_TYPE_TO_KIND et
 * les types hérités (domain, email, phone, social).
 */
const ENTITY_TYPE_HOME_PACK: Readonly<Record<string, PackId>> = Object.freeze(
  Object.assign<Record<string, PackId>, Record<string, PackId>>(Object.create(null), {
    username: 'pseudo',
    alias: 'pseudo',
    user_id: 'pseudo',
    account_profile: 'pseudo',
    social: 'pseudo',
    email_address: 'email',
    email: 'email',
    phone_number: 'phone',
    phone: 'phone',
    domain_name: 'domain',
    website: 'domain',
    url: 'domain',
    domain: 'domain',
    // Une fuite de données (relance de hibp_breach_catalog).
    event: 'domain',
    ip: 'ip',
    company: 'company',
    institution: 'company',
    unique_identifier: 'company',
    person: 'person',
    address: 'places',
    city: 'places',
    location: 'places',
    wallet: 'places',
    image: 'places'
  })
)

/** Pack maison du type d'entité ; null pour un type personnalisé (« custom:… ») ou inconnu. */
export function homePackForEntityType(entityType: unknown): PackId | null {
  if (typeof entityType !== 'string' || !Object.hasOwn(ENTITY_TYPE_HOME_PACK, entityType)) return null
  return ENTITY_TYPE_HOME_PACK[entityType]
}

/** Pack qui propose cet add-on (identifiant du catalogue, sans préfixe « addon_ ») ; null sinon. */
export function packOfAddon(id: unknown): PackId | null {
  if (typeof id !== 'string') return null
  const found = MODULE_PACKS.find((p) => (p.addons as readonly string[]).includes(id))
  return found ? found.id : null
}

// ─────────────────────────────────────────────────────────────────────
// Lancement (clic droit)
// ─────────────────────────────────────────────────────────────────────

/**
 * « Lancer le groupe » : les modules du pack présents dans `compatible` (liste déjà filtrée :
 * installés, actifs, compatibles avec l'entité — modulesForEntity(enabledModules(…))), dans
 * l'ordre de `compatible`, SANS module à demande explicite (defaultRunSlugs : username_sites,
 * person_name_search) et sans add-on (jamais membre d'un pack). Un « à cocher vous-même »
 * installé y est, comme dans « Tous les modules compatibles ». Pack inconnu : [].
 */
export function packRunSlugs(id: PackId | ModulePack, compatible: readonly { slug: string }[]): string[] {
  const members = new Set(packMembers(id))
  if (members.size === 0) return []
  return defaultRunSlugs(compatible.filter((m) => members.has(m.slug) && !m.slug.startsWith('addon_')))
}

/** D11 (a) : « Recherche de pseudo complète », dans l'ordre d'affichage (le moteur trie par slug). */
export const FULL_PSEUDO_SEARCH_SLUGS = Object.freeze([
  'username_sites',
  'github_profile',
  'keybase_profile',
  'devto_profile',
  'bluesky_profile',
  'mastodon_profile'
] as const)

/**
 * Types d'entité « pseudo » où la recherche complète est proposée. Pas `user_id` (identifiant
 * numérique de plateforme) ni `account_profile` (adresse de profil, kind « social »).
 */
export const PSEUDO_ENTITY_TYPES: readonly string[] = Object.freeze(['username', 'alias'])

export function isPseudoEntityType(entityType: unknown): boolean {
  return typeof entityType === 'string' && PSEUDO_ENTITY_TYPES.includes(entityType)
}

/**
 * « Recherche de pseudo complète » sur une entité : null si l'entité n'est pas un pseudo ou si
 * username_sites n'est pas dans `compatible` (absent, désactivé, refusé ou incompatible : l'entrée
 * est alors masquée). Sinon `slugs` = les modules de FULL_PSEUDO_SEARCH_SLUGS présents dans
 * `compatible`, dans l'ordre de la liste (username_sites toujours en tête, en un seul
 * lancement), et `missing` = les autres (pour l'infobulle). Au menu de masquer l'entrée si
 * `slugs` n'a qu'un module (elle doublerait celle de username_sites).
 */
export function fullPseudoSearch(
  entityType: string,
  compatible: readonly { slug: string }[]
): { slugs: string[]; missing: string[] } | null {
  if (!isPseudoEntityType(entityType)) return null
  const present = new Set(compatible.map((m) => m.slug))
  if (!present.has('username_sites')) return null
  const slugs: string[] = []
  const missing: string[] = []
  for (const slug of FULL_PSEUDO_SEARCH_SLUGS) (present.has(slug) ? slugs : missing).push(slug)
  return { slugs, missing }
}

// ─────────────────────────────────────────────────────────────────────
// Installation : sélection de packs et plan par ÉCART avec l'état réel
// ─────────────────────────────────────────────────────────────────────

/** État d'un module vu par les packs (MarketModuleState sans nuance d'installation). */
export type PackModuleState = 'included' | 'available' | 'installed' | 'personal'

/** État réel : état de chaque slug connu du Market, et `settings.disabledModules`. */
export interface PackEnv {
  readonly states: Readonly<Record<string, PackModuleState>>
  readonly disabled: readonly string[]
}

/** Packs cochés et « à cocher vous-même » cochés. */
export interface PackSelection {
  readonly packs: readonly PackId[]
  readonly optIns: readonly string[]
}

/**
 * Plan à appliquer, dans l'ordre de la table : `install` d'abord (une à la fois, un échec
 * n'arrête pas les autres), puis `enable` et `disable` (setModuleEnabled). On ne désinstalle
 * jamais. `skipped` : voulu mais impossible (module personnel du même slug, slug absent du
 * Market). `addons` : outils externes des packs cochés, PROPOSÉS seulement (toujours décochés).
 */
export interface PackPlan {
  install: string[]
  enable: string[]
  disable: string[]
  skipped: string[]
  addons: AddonId[]
}

/** Choix par défaut (D9) : Pseudos, E-mail, Téléphone, Domaines ; aucun « à cocher ». */
export const DEFAULT_SELECTION: PackSelection = Object.freeze({
  packs: Object.freeze(MODULE_PACKS.filter((p) => p.default === 'checked').map((p) => p.id)),
  optIns: Object.freeze([] as string[])
})

/**
 * « Tout cocher » à partir de la sélection affichée (`current`) : ajoute tous les packs sauf ceux
 * marqués 'never', dans l'ordre de PACK_IDS, et ne décoche rien. Un pack 'never' (Personnes)
 * n'est jamais ajouté, mais reste coché s'il l'était ; les « à cocher vous-même » sont repris
 * tels quels, aucun n'est ajouté. Sans argument (DEFAULT_SELECTION) : tous les packs sauf
 * Personnes, aucun « à cocher ». Comme planPacks travaille par écart, ne pas partir de la
 * sélection courante couperait les « à cocher » installés et Personnes.
 */
export function checkAllSelection(current: PackSelection = DEFAULT_SELECTION): PackSelection {
  const kept = new Set(current.packs.filter(isPackId))
  return {
    packs: PACK_IDS.filter((id) => kept.has(id) || packById(id)?.default !== 'never'),
    optIns: [...current.optIns]
  }
}

/** update / modified → installed ; les autres états sont repris tels quels. */
export function packStateOf(state: MarketModuleState): PackModuleState {
  return state === 'update' || state === 'modified' ? 'installed' : state
}

/** PackEnv depuis la liste du Market (useMarket.modules) et `settings.disabledModules`. */
export function packEnvFrom(
  items: readonly { slug: string; state: MarketModuleState }[],
  disabled: readonly string[]
): PackEnv {
  const states: Record<string, PackModuleState> = Object.create(null)
  for (const item of items) {
    if (typeof item.slug === 'string' && !Object.hasOwn(states, item.slug)) states[item.slug] = packStateOf(item.state)
  }
  return { states, disabled: [...disabled] }
}

function stateIn(env: PackEnv, slug: string): PackModuleState | null {
  return Object.hasOwn(env.states, slug) ? env.states[slug] : null
}

function isActive(env: PackEnv, slug: string): boolean {
  const state = stateIn(env, slug)
  return (state === 'included' || state === 'installed') && !env.disabled.includes(slug)
}

/**
 * Membres qui disent si un pack est « coché » dans l'état réel : ses modules maison (`bundled`,
 * `market`) qu'AUCUN autre pack ne liste. Un module partagé (dns_records, disposable_email)
 * reste actif tant qu'un autre pack le veut : le compter ferait réapparaître coché un pack
 * décoché (on décoche E-mail en gardant Domaines : disposable_email reste actif). À défaut de
 * module propre, tous les modules maison ; à défaut encore (Personnes), ses « à cocher ».
 */
const INDICATOR_MEMBERS: Readonly<Record<PackId, readonly string[]>> = (() => {
  const out = {} as Record<PackId, readonly string[]>
  for (const p of MODULE_PACKS) {
    const home = unique([...p.bundled, ...p.market])
    const own = home.filter((slug) => MODULE_PACKS.every((other) => other === p || !packMembers(other).includes(slug)))
    out[p.id] = Object.freeze(own.length > 0 ? own : home.length > 0 ? home : [...p.optIn])
  }
  return Object.freeze(out)
})()

/**
 * Sélection qui décrit l'état réel : un pack est coché si l'un de ses modules propres (voir
 * INDICATOR_MEMBERS) est actif ; un « à cocher vous-même » l'est s'il est installé et actif.
 * Poste neuf (livrés actifs, rien d'installé depuis le Market) : exactement DEFAULT_SELECTION.
 */
export function initialPackSelection(env: PackEnv): PackSelection {
  return {
    packs: PACK_IDS.filter((id) => INDICATOR_MEMBERS[id].some((slug) => isActive(env, slug))),
    optIns: [...OPT_IN_MODULES].filter((slug) => isActive(env, slug))
  }
}

/**
 * Slugs voulus par une sélection dans l'état `env` : les bundled, alsoBundled et market des
 * packs cochés, et les « à cocher » cochés. Un « à cocher » coché compte si son pack est coché
 * OU s'il est déjà actif : un « à cocher » actif suit sa propre case, que son pack soit coché ou
 * non (initialPackSelection le montre coché dès qu'il est actif ; sans cette règle, il serait
 * ignoré tant que son pack est décoché, puis coupé au passage suivant une fois le pack recoché).
 * Un « à cocher » inactif ne compte que si son pack est coché : il n'est jamais installé ni
 * réactivé par sa seule case.
 */
function wantedSlugs(selection: PackSelection, env: PackEnv): Set<string> {
  const packs = new Set(selection.packs.filter(isPackId))
  const optIns = new Set(selection.optIns.filter((s): s is string => typeof s === 'string'))
  const wanted = new Set<string>()
  for (const p of MODULE_PACKS) {
    const checked = packs.has(p.id)
    for (const slug of p.optIn) if (optIns.has(slug) && (checked || isActive(env, slug))) wanted.add(slug)
    if (!checked) continue
    for (const slug of [...p.bundled, ...p.alsoBundled, ...p.market]) wanted.add(slug)
  }
  return wanted
}

/** Add-ons proposés par les packs cochés, dans l'ordre de la table, sans doublon. */
export function packAddons(selection: PackSelection): AddonId[] {
  const packs = new Set(selection.packs.filter(isPackId))
  const addons: AddonId[] = []
  for (const p of MODULE_PACKS) {
    if (!packs.has(p.id)) continue
    for (const id of p.addons) if (!addons.includes(id)) addons.push(id)
  }
  return addons
}

/**
 * Plan pour passer de l'état réel (initialPackSelection(env)) à `selection`, par ÉCART : seuls
 * les modules dont le « voulu » change sont touchés, si bien qu'un réglage fait à la main (un
 * module coupé dans un pack resté coché) est respecté. Pour chaque slug de la table :
 *  - voulu maintenant, pas avant : `available` → install (et enable s'il est dans `disabled`,
 *    l'installation ne réactive pas) ; livré ou installé mais désactivé → enable ; module
 *    personnel du même slug ou slug absent → skipped ;
 *  - voulu avant, plus maintenant : livré ou installé et actif → disable (jamais désinstallé) ;
 *  - sinon rien. Les slugs hors table (modules personnels) ne sont jamais touchés.
 * Un « à cocher » actif suit sa propre case (voir wantedSlugs) : décocher son pack en laissant sa
 * case cochée ne le coupe pas. À l'assistant (L9) de décocher les « à cocher » d'un pack qu'on
 * décoche, s'il veut qu'ils suivent le pack.
 * Invariants (tests/modulePacks.test.ts) : I1 planPacks(DEFAULT_SELECTION, poste neuf) n'installe,
 * n'active ni ne coupe rien ; I3 idempotent : le plan appliqué à `env`, planPacks(selection, état
 * obtenu) n'installe, n'active ni ne coupe plus rien (seuls les `skipped` peuvent revenir).
 */
export function planPacks(selection: PackSelection, env: PackEnv): PackPlan {
  const now = wantedSlugs(selection, env)
  const before = wantedSlugs(initialPackSelection(env), env)
  const plan: PackPlan = { install: [], enable: [], disable: [], skipped: [], addons: packAddons(selection) }
  for (const slug of PACK_MODULE_SLUGS) {
    const want = now.has(slug)
    if (want === before.has(slug)) continue
    const state = stateIn(env, slug)
    const disabled = env.disabled.includes(slug)
    if (want) {
      if (state === 'available') {
        plan.install.push(slug)
        if (disabled) plan.enable.push(slug)
      } else if (state === 'included' || state === 'installed') {
        if (disabled) plan.enable.push(slug)
      } else {
        plan.skipped.push(slug)
      }
    } else if ((state === 'included' || state === 'installed') && !disabled) {
      plan.disable.push(slug)
    }
  }
  return plan
}

/**
 * « Installer le pack » : ses modules `market`, JAMAIS ses « à cocher vous-même » ni ses
 * add-ons. Avec `env` : seulement ceux encore `available` (un module installé, à mettre à jour
 * ou en conflit avec un module personnel n'est pas repris). Pack inconnu : [].
 */
export function packInstallSlugs(id: PackId | ModulePack, env?: PackEnv): string[] {
  const p = packById(id)
  if (!p) return []
  return env ? p.market.filter((slug) => stateIn(env, slug) === 'available') : [...p.market]
}

// ─────────────────────────────────────────────────────────────────────
// Niveau réseau (« hors ligne », « peu de sites », « beaucoup de sites »)
// ─────────────────────────────────────────────────────────────────────

export type NetworkLevel = 'offline' | 'few' | 'many'

/**
 * Au-delà de ce nombre de sites ou services : « beaucoup de sites ». Même seuil que la limite des
 * domaines listés par module du Market (MARKET_LIMITS.maxDomains, DECISIONS n° 69).
 */
export const NETWORK_FEW_MAX = 50

/** Ce que le calcul lit d'un module (MarketModuleItem ou ModuleInfo conviennent). */
export interface NetworkModule {
  readonly slug: string
  readonly source?: MarketSource
  readonly domains: readonly string[]
  readonly domainsTotal?: number
  readonly offline?: boolean
}

export interface NetworkSummary {
  /** null : rien à dire (aucun module trouvé, ou aucun hôte déclaré). */
  level: NetworkLevel | null
  /** Hôtes listés, sans doublon, triés. */
  hosts: string[]
  /** Hôtes comptés mais non listés (`domainsTotal` au-delà de `domains`). */
  moreHosts: number
  /** Nombre de sites ou services contactés : hosts.length + moreHosts. */
  count: number
  /** Modules hors ligne (déclarés `offline`, jamais un module personnel). */
  offline: string[]
  /** Modules demandés mais absents de la liste fournie. */
  missing: string[]
}

function networkOf(slugs: readonly string[], mods: readonly NetworkModule[]): NetworkSummary {
  const bySlug = new Map<string, NetworkModule>()
  for (const m of mods) if (m && typeof m.slug === 'string' && !bySlug.has(m.slug)) bySlug.set(m.slug, m)
  const hosts = new Set<string>()
  const offline: string[] = []
  const missing: string[] = []
  let found = 0
  let online = 0
  let moreHosts = 0
  for (const slug of unique(slugs)) {
    const m = bySlug.get(slug)
    if (!m) {
      missing.push(slug)
      continue
    }
    found++
    // `offline` lu AVANT `domains` (le github.com déclaré par phone_parse ou disposable_email,
    // d'où vient leur liste, n'est jamais contacté). Un module personnel peut se dire hors ligne
    // à tort : son drapeau est ignoré (même règle que shared/opsecNotice.ts).
    if (m.offline === true && m.source !== 'personal') {
      offline.push(slug)
      continue
    }
    online++
    const listed = Array.isArray(m.domains) ? m.domains.filter((d) => typeof d === 'string' && d !== '') : []
    for (const host of listed) hosts.add(host)
    const total = typeof m.domainsTotal === 'number' && Number.isFinite(m.domainsTotal) ? m.domainsTotal : 0
    moreHosts += Math.max(0, total - listed.length)
  }
  const count = hosts.size + moreHosts
  const level: NetworkLevel | null =
    found === 0 ? null : online === 0 ? 'offline' : count === 0 ? null : count <= NETWORK_FEW_MAX ? 'few' : 'many'
  return { level, hosts: [...hosts].sort(), moreHosts, count, offline, missing }
}

/** Niveau réseau d'un module. */
export function moduleNetwork(m: NetworkModule): NetworkSummary {
  return networkOf([m.slug], [m])
}

/**
 * Niveau réseau d'un pack d'après `mods` (useMarket.modules, ou l'index dans les tests) :
 * bundled, alsoBundled, market, et les « à cocher » présents dans `optIns`. Hôtes communs
 * comptés une fois. Personnes sans son « à cocher » : niveau null (et non « hors ligne »).
 */
export function packNetwork(
  id: PackId | ModulePack,
  mods: readonly NetworkModule[],
  optIns: readonly string[] = []
): NetworkSummary {
  const p = packById(id)
  if (!p) return networkOf([], mods)
  const slugs = [...p.bundled, ...p.alsoBundled, ...p.market, ...p.optIn.filter((slug) => optIns.includes(slug))]
  return networkOf(slugs, mods)
}
