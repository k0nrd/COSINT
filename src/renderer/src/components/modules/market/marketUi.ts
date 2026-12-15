/**
 * Market — fonctions PURES de la fenêtre « Market » (add-ons et modules réunis) :
 * onglets, fiches unifiées, recherche, filtres, tri, compteurs, plan d'action d'une fiche,
 * contrôle d'un module (refus, « Vérifier », identifiant en double), états d'écran
 * (chargement, catalogue illisible, recherche vide…), bandeau d'environnement, bouton
 * d'import et notifications. Testées dans tests/marketUi.test.ts.
 *
 * v2.0 (T-0016, L7) — packs de modules (src/shared/modulePacks.ts) : sections par pack (chaque
 * fiche UNE fois, dans son pack maison, puis « Autres modules »), bouton « Installer le pack »
 * (jamais un module « à cocher vous-même » ni un add-on), badges « Jamais essayé en réel » et
 * « À cocher vous-même », licences du code et des données, ligne « hors ligne » d'un module
 * livré, nom traduit d'un module livré (src/shared/moduleNames.ts), flèches du clavier d'une
 * section à l'autre. Testées dans tests/marketPacks.test.ts.
 *
 * Rappel : le renderer n'est PAS l'autorité. Le main revalide chaque demande (slug,
 * verrou, confirmation native) ; ces aides ne servent qu'à présenter.
 */
import type { AddonInfo } from '@shared/addonCatalog'
import {
  MODULE_KINDS,
  isNeverTriedLive,
  type ModuleInfo,
  type ModuleKind,
  type ModuleLintIssue,
  type ModulesStatus,
  type TrustTier
} from '@shared/cosintModules'
import {
  marketText,
  type MarketErrorCode,
  type MarketImportResult,
  type MarketLang,
  type MarketModuleItem,
  type MarketModuleState,
  type MarketOpResult
} from '@shared/moduleMarket'
import {
  PACK_IDS,
  homePackOf,
  isOptInModule,
  packEnvFrom,
  packInstallSlugs,
  packOfAddon,
  packsOfSlug,
  type PackId
} from '@shared/modulePacks'
import { moduleDisplayName, moduleNameVariants } from '@shared/moduleNames'
import { t, tn, type Locale, type MessageKey } from '@/i18n'
import type { MarketPackResult } from '@/store/market'
import { addonCardPlan, addonText } from '../addons/addonUi'
import { duplicateSlugNotice, envProblemMessage } from '../moduleUi'

/** Onglets de la fenêtre, dans l'ordre d'affichage. */
export type MarketTab = 'catalogue' | 'create' | 'env'
export const MARKET_TABS: readonly MarketTab[] = ['catalogue', 'create', 'env']

/** Libellé (clé i18n) d'un onglet. */
export function marketTabKey(tab: MarketTab): MessageKey {
  return tab === 'create' ? 'modules.tab.create' : tab === 'env' ? 'modules.tab.env' : 'modules.market.tab.catalogue'
}

/**
 * Onglet atteint par une touche depuis `current` : flèches (cycliques), Début, Fin ;
 * null pour toute autre touche.
 */
export function marketTabForKey(current: MarketTab, key: string): MarketTab | null {
  const index = MARKET_TABS.indexOf(current)
  const count = MARKET_TABS.length
  if (key === 'ArrowRight' || key === 'ArrowDown') return MARKET_TABS[(index + 1) % count]
  if (key === 'ArrowLeft' || key === 'ArrowUp') return MARKET_TABS[(index - 1 + count) % count]
  if (key === 'Home') return MARKET_TABS[0]
  if (key === 'End') return MARKET_TABS[count - 1]
  return null
}

export type MarketItemKind = 'addon' | 'module'
export type MarketSegment = 'all' | 'addon' | 'module'
export type MarketSort = 'relevance' | 'name' | 'state'

/** État affiché d'une fiche : ceux des modules, plus « broken » (add-on à réparer). */
export type MarketItemState = MarketModuleState | 'broken'

/** États proposés en filtre, dans l'ordre des pastilles. */
export const MARKET_STATE_FILTERS: readonly MarketModuleState[] = [
  'available',
  'installed',
  'update',
  'modified',
  'included',
  'personal'
]

export const MARKET_SEGMENTS: readonly MarketSegment[] = ['all', 'addon', 'module']
export const MARKET_SORTS: readonly MarketSort[] = ['relevance', 'name', 'state']

/** Longueur maximale d'une recherche (au-delà : tronquée). */
export const MARKET_QUERY_MAX = 80

/** Fiche unifiée : exactement un de `addon` / `module` est renseigné. */
export interface MarketItem {
  /** « addon:<id> » ou « module:<slug> » : unique entre les deux familles. */
  id: string
  kind: MarketItemKind
  slug: string
  name: string
  /** Module : description ; add-on : ce que l'outil contacte. */
  summary: string
  /** Module : cibles (à défaut son type) ; add-on : types acceptés. */
  dataTypes: ModuleKind[]
  /** Version installée (ou livrée) ; null si seulement disponible. */
  version: string | null
  /** Version proposée par le catalogue ; null pour un module livré ou personnel. */
  catalogVersion: string | null
  state: MarketItemState
  /** Opération en cours sur cette fiche (installation d'add-on, opération de module). */
  busy: boolean
  /** Modules présents sur le poste : activé dans les préférences ; null sinon. */
  enabled: boolean | null
  author: string | null
  license: string | null
  domains: string[]
  addon: AddonInfo | null
  module: MarketModuleItem | null
  /**
   * Module tel que le moteur Python le voit (store/modules) : niveau de confiance, refus,
   * problèmes relevés, identifiant en double. null pour un add-on, un module seulement
   * disponible, ou tant que la liste du moteur n'est pas lue (Python non prêt).
   */
  info: ModuleInfo | null
  /**
   * Ce qui demande un regard sur la fiche : module refusé au contrôle, ou identifiant en
   * double. null sinon.
   */
  flag: 'refused' | 'duplicate' | null
  /**
   * v2.0 (L7) — packs qui listent la fiche, dans l'ordre de PACK_IDS (ligne « Packs : … » des
   * détails). [] pour un module personnel, même s'il porte le slug d'un module du catalogue :
   * ce n'est pas le module du catalogue.
   */
  packs: PackId[]
  /** Section du Market où la fiche apparaît, UNE fois ; null → « Autres modules ». */
  homePack: PackId | null
  /** « À cocher vous-même » : jamais installé par un pack (module du catalogue seulement). */
  optIn: boolean
  /** « Jamais essayé en réel » (D12 ; module du catalogue seulement). */
  neverTried: boolean
}

export interface MarketFilters {
  segment: MarketSegment
  kindFilter: ModuleKind | null
  stateFilter: MarketModuleState | null
}

export interface MarketContext {
  /** Mode réseau « 100 % local ». */
  networkLocal: boolean
  /** Interpréteur Python prêt (indépendant du mode réseau) ; null = encore inconnu. */
  pythonReady: boolean | null
  /** false pour un visiteur du tableau. */
  canEdit: boolean
  /** Slug du module dont une opération est en cours ; null sinon. */
  busySlug: string | null
  /** Import d'un dossier en cours. */
  importing: boolean
  /**
   * v2.0 (L7) — pack en cours d'installation (« Installer le pack », store/market) ; absent ou
   * null sinon. Bloque toute autre opération de module, comme `busySlug`.
   */
  packBusy?: PackId | null
}

/** true si « Installer le pack » est en cours (une opération à la fois, DECISIONS n° 50). */
function packRunning(ctx: MarketContext): boolean {
  return ctx.packBusy !== undefined && ctx.packBusy !== null
}

export type MarketAction = 'install' | 'update' | 'repair' | 'cancel' | 'uninstall' | 'delete' | 'open-repo'

export interface MarketPlan {
  primary: MarketAction | null
  secondary: MarketAction[]
  /** true : chaque action de la fiche est désactivée (raison dans `blockedBy` ou autre opération en cours). */
  disabled: boolean
  /** Raison (clé i18n) affichée quand une action est désactivée ou absente ; null sinon. */
  blockedBy: MessageKey | null
  /** Lignes d'information non bloquantes, dans l'ordre d'affichage. */
  hints: MessageKey[]
  showConsent: boolean
  showToggle: boolean
  /** Opération en cours sur cette fiche : « Opération en cours… » à la place des actions. */
  working: boolean
}

export function marketItemId(kind: MarketItemKind, slug: string): string {
  return `${kind}:${slug}`
}

/** Langue des textes du catalogue pour la langue de l'interface. */
export function marketLang(locale: Locale): MarketLang {
  return locale === 'en' || locale === 'pl' ? locale : 'fr'
}

/** « https://github.com/<propriétaire>/… » → propriétaire ; null pour toute autre adresse. */
export function repoAuthor(repo: string | null | undefined): string | null {
  if (typeof repo !== 'string') return null
  const match = /^https:\/\/(?:github\.com|gitlab\.com|codeberg\.org)\/([A-Za-z0-9][A-Za-z0-9._-]*)\//.exec(`${repo}/`)
  return match ? match[1] : null
}

function addonState(info: AddonInfo): MarketItemState {
  if (info.state === 'absent') return 'available'
  if (info.state === 'outdated') return 'update'
  if (info.state === 'broken') return 'broken'
  return 'installed'
}

/**
 * Nom affiché d'un module. v2.0 (L7, plan §6.4) : un module LIVRÉ prend le nom traduit de la
 * table (src/shared/moduleNames.ts) — son manifeste n'en a qu'un, dans une seule langue. Un
 * module du Market garde le nom de l'index (déjà en trois langues, égal à la table) ; un
 * module personnel, toujours le sien.
 */
function marketModuleName(mod: MarketModuleItem, lang: MarketLang): string {
  const catalogueName = marketText(mod.name, lang) || mod.slug
  return mod.source === 'bundled' ? moduleDisplayName(mod.slug, lang, catalogueName) : catalogueName
}

/**
 * Réunit les add-ons (état vu par le main, store/addons) et les modules (réponse de
 * modulesMarketList) en une seule liste de fiches : add-ons d'abord, puis modules, chacun
 * dans l'ordre reçu. Un identifiant déjà vu est écarté (jamais deux fiches de même id).
 */
export function buildMarketCards(input: {
  addons: readonly AddonInfo[]
  modules: readonly MarketModuleItem[]
  disabledModules: readonly string[]
  busySlug: string | null
  /** Add-ons dont l'installation a été lancée depuis ce poste (store/addons.ops). */
  installingAddons: readonly string[]
  locale: Locale
  /** Modules vus par le moteur (store/modules) ; absent ou vide : fiches sans contrôle. */
  moduleInfos?: readonly ModuleInfo[]
}): MarketItem[] {
  const lang = marketLang(input.locale)
  const infoBySlug = new Map<string, ModuleInfo>()
  for (const info of input.moduleInfos ?? []) if (!infoBySlug.has(info.slug)) infoBySlug.set(info.slug, info)
  const items: MarketItem[] = []
  const seen = new Set<string>()
  for (const info of input.addons) {
    const id = marketItemId('addon', info.id)
    if (seen.has(id)) continue
    seen.add(id)
    const addonPack = packOfAddon(info.id)
    items.push({
      id,
      kind: 'addon',
      slug: info.id,
      name: info.name,
      summary: addonText(info.contacts, input.locale),
      dataTypes: [...info.inputs],
      version: info.installedVersion,
      catalogVersion: info.version,
      state: addonState(info),
      busy: info.installing || input.installingAddons.includes(info.id),
      enabled: null,
      author: repoAuthor(info.repo),
      license: info.license,
      domains: [],
      addon: info,
      module: null,
      info: null,
      flag: null,
      packs: addonPack === null ? [] : [addonPack],
      homePack: addonPack,
      optIn: false,
      neverTried: false
    })
  }
  for (const mod of input.modules) {
    const id = marketItemId('module', mod.slug)
    if (seen.has(id)) continue
    seen.add(id)
    const dataTypes = mod.targets.length > 0 ? [...mod.targets] : mod.kind !== null ? [mod.kind] : []
    // Un module seulement disponible n'est pas sur le poste : le moteur ne le connaît pas.
    const info = mod.state === 'available' ? null : (infoBySlug.get(mod.slug) ?? null)
    // Un module personnel n'est jamais rangé dans un pack ni marqué : même s'il porte le slug
    // d'un module du catalogue, ce n'est pas ce module.
    const catalogue = mod.source !== 'personal'
    items.push({
      id,
      kind: 'module',
      slug: mod.slug,
      name: marketModuleName(mod, lang),
      summary: marketText(mod.description, lang),
      dataTypes,
      version: mod.version,
      // Module personnel : catalogVersion signale un conflit, pas une version proposée.
      catalogVersion: mod.source === 'market' ? mod.catalogVersion : null,
      state: mod.state,
      busy: input.busySlug === mod.slug,
      enabled: mod.state === 'available' ? null : !input.disabledModules.includes(mod.slug),
      author: mod.author,
      license: mod.license,
      domains: [...mod.domains],
      addon: null,
      module: mod,
      info,
      flag: info === null ? null : info.state === 'refused' ? 'refused' : info.duplicateSlug ? 'duplicate' : null,
      packs: catalogue ? packsOfSlug(mod.slug) : [],
      homePack: catalogue ? homePackOf(mod.slug) : null,
      optIn: catalogue && isOptInModule(mod.slug),
      neverTried: catalogue && isNeverTriedLive(mod.slug)
    })
  }
  return items
}

// ─────────────────────────────────────────────────────────────────────
// Contrôle d'un module (niveau de confiance, refus, « Vérifier », problèmes)
// ─────────────────────────────────────────────────────────────────────

/** Résultat de « Vérifier » (modulesLint) tel que rendu par le main. */
export interface MarketLintResult {
  ok: boolean
  issues: ModuleLintIssue[]
}

export interface MarketModuleReview {
  /** Niveau de confiance attribué par le moteur ; null s'il ne connaît pas le module. */
  tier: TrustTier | null
  /** Refusé au contrôle : jamais lancé, interrupteur désactivé. */
  refused: boolean
  /** Module offensif : jamais proposé au clic droit. */
  offensive: boolean
  /** « Vérifier » proposé : module du dossier de l'utilisateur (personnel ou installé). */
  canLint: boolean
  /** Avis d'identifiant en double (texte traduit) ; null sinon. */
  duplicateNotice: string | null
  /** Problèmes à lister : ceux de la dernière vérification, sinon ceux du moteur. */
  issues: ModuleLintIssue[]
  /** Ligne de résultat de la dernière vérification (clé i18n) ; null si aucune. */
  lintKey: 'modules.lintOk' | 'modules.lintIssues' | 'modules.lintFailed' | null
  lintOk: boolean
}

/**
 * Ce que la fiche d'un module montre de son contrôle. Sans module connu du moteur (add-on,
 * module seulement disponible, Python non prêt) : rien à vérifier ni à signaler.
 */
export function marketModuleReview(item: Pick<MarketItem, 'info'>, lint: MarketLintResult | null = null): MarketModuleReview {
  const info = item.info
  if (info === null) {
    return {
      tier: null,
      refused: false,
      offensive: false,
      canLint: false,
      duplicateNotice: null,
      issues: [],
      lintKey: null,
      lintOk: false
    }
  }
  const lintKey =
    lint === null
      ? null
      : lint.ok && lint.issues.length === 0
        ? 'modules.lintOk'
        : lint.issues.length > 0
          ? 'modules.lintIssues'
          : 'modules.lintFailed'
  return {
    tier: info.tier,
    refused: info.state === 'refused',
    offensive: info.tier === 'offensive',
    canLint: info.origin === 'user',
    duplicateNotice: duplicateSlugNotice(info),
    issues: lint ? lint.issues : info.issues,
    lintKey,
    lintOk: lint !== null && lint.ok
  }
}

/**
 * « Ouvrir le dossier » d'un module : présent dans le dossier des modules de l'utilisateur
 * (installé, importé, personnel). Le main résout le dossier d'après le slug et refuse le reste.
 */
export function marketCanOpenFolder(item: Pick<MarketItem, 'module' | 'info'>): boolean {
  const mod = item.module
  if (mod === null) return false
  if (item.info !== null && item.info.origin === 'user') return true
  return mod.source !== 'bundled' && mod.state !== 'available' && mod.removable
}

/**
 * Bandeau « les modules ne sont pas encore utilisables » du Catalogue (l'ancien avis de la
 * liste des modules) : affiché quand le statut dit « pas prêt », ou, sans statut lu, quand
 * la liste du Market dit que Python n'est pas prêt. `detail` : le problème, en clair.
 */
export function marketEnvNotice(input: {
  status: Pick<ModulesStatus, 'ready' | 'problem' | 'pythonRange'> | null
  pythonReady: boolean | null
}): { show: boolean; detail: string | null } {
  if (input.status !== null) {
    return input.status.ready ? { show: false, detail: null } : { show: true, detail: envProblemMessage(input.status) }
  }
  return { show: input.pythonReady === false, detail: null }
}

// ─────────────────────────────────────────────────────────────────────
// Recherche, filtres, tri, compteurs
// ─────────────────────────────────────────────────────────────────────

/** Sans accents, en minuscules, espaces réduits. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Recherche normalisée : sans accents, en minuscules, espaces réduits, bornée. */
export function normalizeQuery(query: string): string {
  if (typeof query !== 'string') return ''
  return fold(query.slice(0, MARKET_QUERY_MAX))
}

function kindLabel(kind: ModuleKind): string {
  return t(`modules.kind.${kind}` as MessageKey)
}

/**
 * Noms d'un module dans les autres langues (et anciens noms) : un nom anglais tapé dans une
 * interface en français le retrouve. Jamais la table pour un module personnel.
 */
function otherNames(item: MarketItem): string[] {
  const mod = item.module
  if (mod === null) return []
  const own = [mod.name.fr, mod.name.en, mod.name.pl ?? '']
  return mod.source === 'personal' ? own : [...own, ...moduleNameVariants(mod.slug)]
}

function haystack(item: MarketItem): string {
  return fold(
    [
      item.name,
      item.slug,
      item.summary,
      item.author ?? '',
      ...item.domains,
      ...item.dataTypes.map(kindLabel),
      ...otherNames(item)
    ].join(' ')
  )
}

/**
 * Recherche : chaque mot doit figurer dans le nom (dans l'une des trois langues),
 * l'identifiant, la description, l'auteur, un domaine contacté ou un libellé de type de
 * donnée. Recherche vide = tout.
 */
export function searchMarketItems(items: readonly MarketItem[], query: string): MarketItem[] {
  const tokens = normalizeQuery(query).split(' ').filter((token) => token !== '')
  if (tokens.length === 0) return [...items]
  return items.filter((item) => {
    const text = haystack(item)
    return tokens.every((token) => text.includes(token))
  })
}

/**
 * Une fiche répond-elle au filtre d'état ? « installed » couvre tout ce qui vient d'un
 * catalogue et se trouve sur le poste (à jour, à mettre à jour, modifié, à réparer).
 */
export function matchesStateFilter(item: MarketItem, filter: MarketModuleState): boolean {
  if (filter === 'installed') {
    return item.state === 'installed' || item.state === 'update' || item.state === 'modified' || item.state === 'broken'
  }
  return item.state === filter
}

function matchesSegment(item: MarketItem, segment: MarketSegment): boolean {
  return segment === 'all' || item.kind === segment
}

function matchesKind(item: MarketItem, kind: ModuleKind | null): boolean {
  return kind === null || item.dataTypes.includes(kind)
}

export function filterMarketItems(items: readonly MarketItem[], filters: MarketFilters): MarketItem[] {
  return items.filter(
    (item) =>
      matchesSegment(item, filters.segment) &&
      matchesKind(item, filters.kindFilter) &&
      (filters.stateFilter === null || matchesStateFilter(item, filters.stateFilter))
  )
}

/** true si un filtre ou une recherche réduit la liste (bouton « Effacer les filtres »). */
export function hasActiveFilters(filters: MarketFilters, query: string): boolean {
  return (
    filters.segment !== 'all' ||
    filters.kindFilter !== null ||
    filters.stateFilter !== null ||
    normalizeQuery(query) !== ''
  )
}

/**
 * Ordre « par état » : ce qui demande une action d'abord, puis ce qu'il reste à
 * découvrir, puis ce qui est déjà en place.
 */
const STATE_ORDER: readonly MarketItemState[] = [
  'update',
  'modified',
  'broken',
  'available',
  'installed',
  'personal',
  'included'
]

function compareNames(a: MarketItem, b: MarketItem): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)
}

function relevanceRank(item: MarketItem, query: string): number {
  const name = normalizeQuery(item.name)
  if (name.startsWith(query) || item.slug.startsWith(query)) return 0
  if (name.includes(query) || item.slug.includes(query)) return 1
  return 2
}

/**
 * Tri (la liste reçue n'est pas modifiée). « relevance » : nom commençant par la
 * recherche, puis nom la contenant, puis le reste ; sans recherche, ordre par état.
 */
export function sortMarketItems(items: readonly MarketItem[], sort: MarketSort, query = ''): MarketItem[] {
  const list = [...items]
  const normalized = normalizeQuery(query)
  if (sort === 'name') return list.sort(compareNames)
  if (sort === 'relevance' && normalized !== '') {
    return list.sort((a, b) => relevanceRank(a, normalized) - relevanceRank(b, normalized) || compareNames(a, b))
  }
  return list.sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || compareNames(a, b))
}

export interface MarketCounts {
  segments: Record<MarketSegment, number>
  kinds: Record<ModuleKind, number>
  states: Record<MarketModuleState, number>
}

/**
 * Compteurs à facettes : chaque groupe (segments, types, états) est compté avec les
 * AUTRES groupes appliqués et le sien ignoré — une pastille n'affiche jamais 0 à cause
 * d'elle-même. `items` : fiches déjà filtrées par la recherche.
 */
export function marketCounts(items: readonly MarketItem[], filters: MarketFilters): MarketCounts {
  const segments: Record<MarketSegment, number> = { all: 0, addon: 0, module: 0 }
  const kinds = Object.fromEntries(MODULE_KINDS.map((kind) => [kind, 0])) as Record<ModuleKind, number>
  const states = Object.fromEntries(MARKET_STATE_FILTERS.map((state) => [state, 0])) as Record<MarketModuleState, number>
  for (const item of items) {
    const inSegment = matchesSegment(item, filters.segment)
    const inKind = matchesKind(item, filters.kindFilter)
    const inState = filters.stateFilter === null || matchesStateFilter(item, filters.stateFilter)
    if (inKind && inState) {
      segments.all += 1
      segments[item.kind] += 1
    }
    if (inSegment && inState) for (const kind of item.dataTypes) kinds[kind] += 1
    if (inSegment && inKind) {
      for (const state of MARKET_STATE_FILTERS) if (matchesStateFilter(item, state)) states[state] += 1
    }
  }
  return { segments, kinds, states }
}

/**
 * T-0039 (D-E1-1) : la liste des MODULES est-elle en cours de première lecture ? Les add-ons
 * s'affichent tout de suite (leur état se lit sans Python), pas les modules : sur un profil neuf,
 * le premier lancement de Python peut prendre plusieurs secondes. Pendant ce temps, aucun module
 * n'est connu et les compteurs diraient « Modules 0 » : un faux zéro, qui laisse croire que le
 * catalogue est vide. Vrai seulement tant que la lecture dure et que rien n'est encore arrivé :
 * une relecture (après une installation) garde les modules déjà lus, et une lecture en échec
 * (`loadError`) a son propre bandeau.
 */
export function marketModulesPending(input: {
  loading: boolean
  modulesCount: number
  loadError: MarketErrorCode | null
}): boolean {
  return input.loading && input.modulesCount === 0 && input.loadError === null
}

/** Compteur affiché : « … » tant que les modules sont en cours de lecture, sinon le nombre. */
export function marketCountLabel(count: number, pending: boolean): string {
  return pending ? '…' : String(count)
}

// ─────────────────────────────────────────────────────────────────────
// Libellés
// ─────────────────────────────────────────────────────────────────────

/** Clé du libellé d'un état de module (« update » → …state.updates). */
export function marketStateKey(state: MarketModuleState): MessageKey {
  return `modules.market.state.${state === 'update' ? 'updates' : state}` as MessageKey
}

/** Libellé d'état d'une fiche : add-on → libellés des add-ons ; module → ceux du Market. */
export function marketStateLabel(item: MarketItem): string {
  if (item.addon) {
    if (item.busy) return t('modules.addons.state.installing')
    if (item.addon.running) return t('modules.addons.state.running')
    return t(`modules.addons.state.${item.addon.state}` as MessageKey)
  }
  return t(marketStateKey(item.state === 'broken' ? 'modified' : item.state))
}

export function marketErrorMessage(code: MarketErrorCode): string {
  return t(`modules.market.error.${code}` as MessageKey)
}

/** Libellé d'un type d'entité du tableau (« S'applique à ») ; l'identifiant brut à défaut. */
export function entityTypeName(typeId: string): string {
  const key = `entityType.${typeId}`
  const label = t(key as MessageKey)
  return label === key ? typeId : label
}

/** Ligne de version d'une fiche : « 1.0.0 → 1.1.0 » si une mise à jour existe. */
export function marketVersionLine(item: Pick<MarketItem, 'version' | 'catalogVersion' | 'state'>): string | null {
  if (item.state === 'update' && item.version && item.catalogVersion) {
    return t('modules.market.versionUpdate', { from: item.version, to: item.catalogVersion })
  }
  const version = item.version ?? item.catalogVersion
  return version ? t('modules.market.version', { version }) : null
}

/**
 * Badge « À cocher vous-même » (fiche, détails, nom lu) : seulement tant que le module est
 * disponible, comme son explication dans les détails. Une fois installé (ou à mettre à jour,
 * modifié), la consigne « ajoutez-le vous-même » n'a plus lieu d'être.
 */
export function marketShowsOptIn(item: Pick<MarketItem, 'optIn' | 'module'>): boolean {
  return item.optIn && item.module !== null && item.module.state === 'available'
}

/**
 * Nom lu par un lecteur d'écran sur la fiche : « nom, famille, état », puis « Jamais essayé
 * en réel » et « À cocher vous-même » quand ils s'appliquent (badges de la fiche).
 */
export function marketCardLabel(item: MarketItem): string {
  const parts = [item.name, t(`modules.market.kind.${item.kind}` as MessageKey), marketStateLabel(item)]
  if (item.neverTried) parts.push(t('packs.badge.neverTried'))
  if (marketShowsOptIn(item)) parts.push(t('packs.market.optIn'))
  return parts.join(', ')
}

// ─────────────────────────────────────────────────────────────────────
// Plan d'action d'une fiche
// ─────────────────────────────────────────────────────────────────────

const READ_ONLY: MessageKey = 'modules.market.blocked.readOnly'

function addonPlan(info: AddonInfo, item: MarketItem, ctx: MarketContext): MarketPlan {
  if (!ctx.canEdit) {
    return {
      primary: null,
      secondary: ['open-repo'],
      disabled: false,
      blockedBy: READ_ONLY,
      hints: [],
      showConsent: false,
      showToggle: false,
      working: false
    }
  }
  // Le blocage « 100 % local » vient du main (info.problem).
  const plan = addonCardPlan(info, item.busy)
  const secondary: MarketAction[] = []
  if (plan.canUninstall) secondary.push('uninstall')
  secondary.push('open-repo')
  return {
    primary: plan.primary,
    secondary,
    disabled: plan.primary !== 'cancel' && plan.blockedBy !== null,
    blockedBy: plan.blockedBy,
    hints: [],
    showConsent: plan.showConsent,
    showToggle: false,
    working: false
  }
}

function modulePlan(mod: MarketModuleItem, item: MarketItem, ctx: MarketContext): MarketPlan {
  const present = mod.state !== 'available'
  const hints: MessageKey[] = []
  if (mod.state === 'modified') hints.push('modules.market.hint.modified')
  if (mod.source === 'personal') {
    hints.push('modules.market.hint.personal')
    if (mod.catalogVersion !== null) hints.push('modules.market.hint.conflict')
    if (!mod.removable) hints.push('modules.market.hint.notRemovable')
    if (ctx.pythonReady === false) hints.push('modules.market.hint.noPython')
  } else if (mod.source === 'market') {
    // Installer reste possible sans Python ni réseau : seul le lancement en dépend.
    if (ctx.pythonReady === false) hints.push('modules.market.hint.envNeeded')
    if (ctx.networkLocal) hints.push('modules.market.hint.localMode2')
  }
  // v2.0 (L7, D12) : badges de la fiche, expliqués dans les détails.
  if (item.neverTried) hints.push('packs.badge.neverTriedHint')
  if (marketShowsOptIn(item)) hints.push('packs.market.optInHint')

  if (!ctx.canEdit) {
    return {
      primary: null,
      secondary: [],
      disabled: false,
      blockedBy: READ_ONLY,
      hints,
      showConsent: false,
      // Préférence locale à ce poste : un visiteur peut aussi la régler.
      showToggle: present,
      working: false
    }
  }
  if (item.busy) {
    return {
      primary: null,
      secondary: [],
      disabled: true,
      blockedBy: null,
      hints,
      showConsent: false,
      showToggle: present,
      working: true
    }
  }

  let primary: MarketAction | null = null
  const secondary: MarketAction[] = []
  if (mod.source === 'market') {
    if (mod.state === 'available') primary = 'install'
    else if (mod.state === 'update') primary = 'update'
    else if (mod.state === 'modified') primary = 'repair'
    if (present && mod.removable) secondary.push('uninstall')
  } else if (mod.source === 'personal' && mod.removable) {
    secondary.push('delete')
  }
  return {
    primary,
    secondary,
    // Une opération à la fois : le main répondrait « busy ». « Installer le pack » compte
    // pour une seule opération, du premier module au dernier.
    disabled: ctx.busySlug !== null || ctx.importing || packRunning(ctx),
    blockedBy: null,
    hints,
    showConsent: false,
    showToggle: present,
    working: false
  }
}

/**
 * Ce qu'une fiche propose :
 *  - add-on : règles de addonCardPlan (état vu par le main) ;
 *  - module du catalogue : Installer / Mettre à jour / Réparer, puis Désinstaller ;
 *  - module livré : interrupteur seulement, jamais de suppression ;
 *  - module personnel : Supprimer s'il est dans un dossier à son nom ;
 *  - visiteur : aucune action ; opération en cours : aucune action sur cette fiche et
 *    actions désactivées sur les autres modules.
 */
export function marketItemPlan(item: MarketItem, ctx: MarketContext): MarketPlan {
  if (item.addon) return addonPlan(item.addon, item, ctx)
  if (item.module) return modulePlan(item.module, item, ctx)
  return {
    primary: null,
    secondary: [],
    disabled: true,
    blockedBy: null,
    hints: [],
    showConsent: false,
    showToggle: false,
    working: false
  }
}

/**
 * Résumé écrit sur la fiche de la grille : la description (ou ce qu'un add-on contacte).
 * Module personnel listé sans Python (aucun détail lisible) : l'explication, pour que la
 * fiche ne se réduise pas à un identifiant ; à défaut de tout texte, l'identifiant.
 */
export function marketCardSummary(item: MarketItem, plan: MarketPlan): string {
  if (item.summary !== '') return item.summary
  if (plan.hints.includes('modules.market.hint.noPython')) return t('modules.market.hint.noPython')
  return item.slug
}

/** Libellé (clé i18n) d'une action. */
export function marketActionKey(action: MarketAction): MessageKey {
  switch (action) {
    case 'install':
      return 'modules.addons.action.install'
    case 'update':
      return 'modules.addons.action.update'
    case 'repair':
      return 'modules.addons.action.repair'
    case 'cancel':
      return 'modules.addons.cancel'
    case 'uninstall':
      return 'modules.market.action.uninstall'
    case 'delete':
      return 'modules.market.action.delete'
    case 'open-repo':
      return 'modules.market.repo'
  }
}

/**
 * Où rendre le focus quand une opération de module démarre : le bouton activé est retiré
 * de la fiche (« en cours »), le focus tomberait sur <body> et les flèches de la grille ne
 * répondraient plus. Rend l'identifiant de la fiche à cibler (grille), 'heading' (titre de
 * la vue détails), ou null s'il n'y a rien à faire (pas d'opération, ou focus resté dans
 * la fenêtre).
 */
export function marketBusyFocusTarget(input: {
  busySlug: string | null
  selectedId: string | null
  focusInside: boolean
}): string | 'heading' | null {
  if (input.busySlug === null || input.focusInside) return null
  return input.selectedId !== null ? 'heading' : `module:${input.busySlug}`
}

/** Bouton « Importer un module depuis un dossier… ». */
export interface MarketImportPlan {
  disabled: boolean
  /** Raison affichée sous le bouton ; null si actif ou simplement occupé. */
  reason: MessageKey | null
  importing: boolean
}

export function marketImportPlan(ctx: MarketContext): MarketImportPlan {
  if (!ctx.canEdit) return { disabled: true, reason: READ_ONLY, importing: false }
  if (ctx.importing) return { disabled: true, reason: null, importing: true }
  // État de Python encore inconnu (liste en cours de lecture ou en échec) : bouton
  // inactif SANS affirmer que l'environnement est à préparer.
  if (ctx.pythonReady === null) return { disabled: true, reason: null, importing: false }
  // La vérification obligatoire d'un dossier importé exige Python.
  if (!ctx.pythonReady) return { disabled: true, reason: 'modules.market.blocked.envImport', importing: false }
  if (ctx.busySlug !== null || packRunning(ctx)) return { disabled: true, reason: null, importing: false }
  return { disabled: false, reason: null, importing: false }
}

// ─────────────────────────────────────────────────────────────────────
// v2.0 (L7) — sections par pack, « Installer le pack », clavier de la grille
// ─────────────────────────────────────────────────────────────────────

/** Section du Catalogue : un pack, ou « Autres modules » (modules personnels, slugs hors table). */
export type MarketSectionId = PackId | 'other'

/** Ordre des sections : celui des packs (PACK_IDS), puis « Autres modules ». */
export const MARKET_SECTION_IDS: readonly MarketSectionId[] = [...PACK_IDS, 'other']

export interface MarketSection {
  id: MarketSectionId
  items: MarketItem[]
}

/**
 * Range les fiches (déjà triées et filtrées) par section : chaque fiche UNE seule fois, dans
 * son pack maison (`homePack`) — un module listé par deux packs (dns_records, disposable_email)
 * n'est pas répété : `data-market-id`, les clés React et le compteur restent uniques. Ordre des
 * packs, puis « Autres modules » ; aucune section vide ; dans chaque section, l'ordre reçu (le
 * tri choisi) est gardé.
 */
export function groupMarketItems(items: readonly MarketItem[]): MarketSection[] {
  const buckets = new Map<MarketSectionId, MarketItem[]>()
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const id: MarketSectionId = item.homePack ?? 'other'
    const bucket = buckets.get(id)
    if (bucket) bucket.push(item)
    else buckets.set(id, [item])
  }
  return MARKET_SECTION_IDS.filter((id) => buckets.has(id)).map((id) => ({ id, items: buckets.get(id) ?? [] }))
}

/** Titre d'une section : nom du pack, ou « Autres modules ». */
export function marketSectionTitle(id: MarketSectionId): string {
  return id === 'other' ? t('packs.market.other') : t(`packs.name.${id}` as MessageKey)
}

/** Phrase sous le titre d'une section ; '' pour « Autres modules ». */
export function marketSectionDescription(id: MarketSectionId): string {
  return id === 'other' ? '' : t(`packs.desc.${id}` as MessageKey)
}

/** Identifiant DOM du titre d'une section (aria-labelledby, retour du focus). */
export function marketSectionHeadingId(id: MarketSectionId): string {
  return `bd-market-pack-${id}`
}

/** Bouton « Installer le pack » d'une section. */
export interface MarketPackPlan {
  /** Modules que le bouton installerait, un par un, dans l'ordre de la table. */
  slugs: string[]
  /** Bouton affiché : au moins un module à installer, ou installation de ce pack en cours. */
  show: boolean
  /** Une autre opération est en cours (ou celle-ci) : le bouton ne relance rien. */
  disabled: boolean
  /** Raison (clé i18n) quand le bouton n'est pas proposé ; null sinon. */
  blockedBy: MessageKey | null
  /** « Installer le pack » en cours sur CE pack. */
  working: boolean
}

/**
 * « Installer le pack » (D12, DECISIONS n° 50) : les modules `market` du pack encore
 * disponibles (packInstallSlugs), JAMAIS un module « à cocher vous-même » ni un add-on. Calcul
 * sur TOUTES les fiches (`allItems`), jamais sur la liste filtrée : une recherche ne change pas
 * ce que le bouton installe. Un module installé, à mettre à jour, modifié ou un module personnel
 * du même slug n'est pas repris. Avec le catalogue actuel, seuls IP, Entreprises et Lieux ont un
 * bouton. Visiteur : pas de bouton.
 */
export function marketPackPlan(id: PackId, allItems: readonly MarketItem[], ctx: MarketContext): MarketPackPlan {
  const modules = allItems.flatMap((item) => (item.module === null ? [] : [item.module]))
  const bySlug = new Map<string, MarketModuleItem>()
  for (const mod of modules) if (!bySlug.has(mod.slug)) bySlug.set(mod.slug, mod)
  const slugs = packInstallSlugs(id, packEnvFrom(modules, [])).filter((slug) => {
    const mod = bySlug.get(slug)
    return mod !== undefined && mod.source === 'market' && mod.state === 'available'
  })
  if (!ctx.canEdit) return { slugs, show: false, disabled: true, blockedBy: READ_ONLY, working: false }
  const working = ctx.packBusy === id
  return {
    slugs,
    show: slugs.length > 0 || working,
    disabled: working || packRunning(ctx) || ctx.busySlug !== null || ctx.importing,
    blockedBy: null,
    working
  }
}

/** Plan du bouton de chaque pack. */
export function marketPackPlans(allItems: readonly MarketItem[], ctx: MarketContext): Record<PackId, MarketPackPlan> {
  const plans = {} as Record<PackId, MarketPackPlan>
  for (const id of PACK_IDS) plans[id] = marketPackPlan(id, allItems, ctx)
  return plans
}

/** Nom affiché d'un module d'après les fiches (le slug à défaut) : messages d'installation. */
export function marketModuleNames(allItems: readonly MarketItem[]): (slug: string) => string {
  const names = new Map<string, string>()
  for (const item of allItems) if (item.module !== null && !names.has(item.slug)) names.set(item.slug, item.name)
  return (slug) => names.get(slug) ?? slug
}

/** Pack lancé depuis la fenêtre : modules prévus et leurs noms (suivi « 1 sur 2 »). */
export interface MarketPackRun {
  id: PackId
  slugs: string[]
  names: string[]
}

/**
 * Ligne de suivi « Installation 1 sur 2 : nom… » pendant « Installer le pack » : le module en
 * cours est `busySlug` (posé par store/market pour chaque installation). null entre deux
 * modules, ou si la fenêtre a été rouverte pendant l'installation (suivi inconnu).
 */
export function marketPackProgress(run: MarketPackRun | null, busySlug: string | null): string | null {
  if (run === null || busySlug === null) return null
  const index = run.slugs.indexOf(busySlug)
  if (index === -1) return null
  return t('packs.market.installProgress', {
    index: index + 1,
    total: run.slugs.length,
    name: run.names[index] ?? busySlug
  })
}

/** Ce que la grille lit d'une fiche pour les flèches : son coin haut-gauche à l'écran. */
export interface MarketCardRect {
  top: number
  left: number
}

/** Écart (px) sous lequel deux fiches sont sur la même rangée. */
const ROW_TOLERANCE = 4

/**
 * Fiche atteinte au clavier depuis `index`, d'après la position des fiches à l'écran (toutes
 * sections confondues, dans l'ordre du DOM) :
 *  - ← / → : fiche précédente / suivante, d'une section à l'autre ;
 *  - ↑ / ↓ : rangée au-dessus / en dessous (la suivante peut être dans une autre section, ou
 *    plus courte), fiche la plus proche en colonne ;
 *  - Début / Fin : première / dernière fiche.
 * Rend l'index visé (`index` lui-même au bord : rien ne bouge), ou null pour une autre touche.
 */
export function marketGridMove(rects: readonly MarketCardRect[], index: number, key: string): number | null {
  const count = rects.length
  if (!Number.isInteger(index) || index < 0 || index >= count) return null
  if (key === 'ArrowRight') return Math.min(index + 1, count - 1)
  if (key === 'ArrowLeft') return Math.max(index - 1, 0)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null
  const here = rects[index]
  const down = key === 'ArrowDown'
  // Rangée visée : la plus proche au-delà de la rangée courante.
  let rowTop: number | null = null
  for (const rect of rects) {
    const beyond = down ? rect.top > here.top + ROW_TOLERANCE : rect.top < here.top - ROW_TOLERANCE
    if (beyond && (rowTop === null || (down ? rect.top < rowTop : rect.top > rowTop))) rowTop = rect.top
  }
  if (rowTop === null) return index
  let best = index
  let bestDistance = Number.POSITIVE_INFINITY
  rects.forEach((rect, i) => {
    if (Math.abs(rect.top - (rowTop as number)) > ROW_TOLERANCE) return
    const distance = Math.abs(rect.left - here.left)
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  })
  return best
}

// ─────────────────────────────────────────────────────────────────────
// v2.0 (L7) — vue détails : notice, licences, packs, hors ligne
// ─────────────────────────────────────────────────────────────────────

/**
 * Notice légale affichée : add-on, module du Market, et module LIVRÉ qui en a une (les 15
 * livrés en ont une depuis T-0015, dont celles des modules fusionnés dns_records et
 * github_profile). Jamais pour un module personnel (pas de notice dans le catalogue).
 */
export function marketShowsNotice(item: Pick<MarketItem, 'addon' | 'module'>): boolean {
  if (item.addon !== null) return true
  const mod = item.module
  if (mod === null) return false
  return mod.source === 'market' || (mod.source === 'bundled' && mod.notice !== null)
}

/**
 * Notice d'un module affichée en anglais faute de texte polonais (les notices des modules
 * livrés n'ont que fr et en : repli voulu, signalé par « (texte en anglais) »).
 */
export function marketNoticeInEnglish(item: Pick<MarketItem, 'addon' | 'module'>, locale: Locale): boolean {
  if (locale !== 'pl' || item.addon !== null || !marketShowsNotice(item)) return false
  const notice = item.module?.notice ?? null
  return notice !== null && !(typeof notice.pl === 'string' && notice.pl !== '')
}

/** Ligne de licence des faits de la fiche. */
export interface MarketLicenseRow {
  label: MessageKey
  value: string
}

/**
 * Licences de la fiche : « Licence » seule ; ou, quand le module livre des données tierces
 * (`dataLicense`), « Licence du code » puis « Licence des données » (username_sites : MIT et
 * CC-BY-SA-4.0).
 */
export function marketLicenseRows(item: Pick<MarketItem, 'license' | 'module'>): MarketLicenseRow[] {
  const dataLicense = item.module?.dataLicense
  if (typeof dataLicense === 'string' && dataLicense !== '') {
    const rows: MarketLicenseRow[] = []
    if (item.license) rows.push({ label: 'packs.market.codeLicense', value: item.license })
    rows.push({ label: 'packs.market.dataLicense', value: dataLicense })
    return rows
  }
  return item.license ? [{ label: 'modules.addons.license', value: item.license }] : []
}

/** « Source des données » d'un module livré (attribution du manifeste) ; '' sinon. */
export function marketDataSource(item: Pick<MarketItem, 'module'>, locale: Locale): string {
  const attribution = item.module?.dataAttribution
  return attribution ? marketText(attribution, marketLang(locale)) : ''
}

/** Ligne « Packs : … » des détails : noms des packs qui listent la fiche ; '' si aucun. */
export function marketPacksLine(item: Pick<MarketItem, 'packs'>): string {
  return item.packs.map((id) => t(`packs.name.${id}` as MessageKey)).join(', ')
}

/**
 * Ligne « hors ligne » à la place des domaines contactés (règle « offline avant domains ») :
 * module LIVRÉ déclaré `offline` (phone_parse, disposable_email : leur `github.com` vient de
 * l'adresse de leur liste, jamais contactée). Jamais pour un module personnel, qui peut se
 * déclarer hors ligne à tort (même règle que shared/opsecNotice.ts).
 */
export function marketShowsOfflineLine(item: Pick<MarketItem, 'module'>): boolean {
  const mod = item.module
  return mod !== null && mod.source === 'bundled' && mod.offline === true
}

// ─────────────────────────────────────────────────────────────────────
// États d'écran
// ─────────────────────────────────────────────────────────────────────

export type MarketView =
  | 'unavailable'
  | 'loading'
  | 'list'
  | 'error'
  | 'empty-filtered'
  | 'empty-updates'
  | 'empty-personal'
  | 'empty-addons'

export interface MarketScreen {
  view: MarketView
  /** Texte de l'état vide ; null quand la grille est affichée. */
  message: MessageKey | null
  /** Catalogue des modules illisible : bandeau d'erreur avec « Réessayer » (les add-ons restent listés). */
  moduleError: MarketErrorCode | null
  canRetry: boolean
  canClear: boolean
  /** État vide « aucun module personnel » : propose l'import. */
  offerImport: boolean
}

/**
 * Ce que le corps de la fenêtre affiche.
 *  - pont preload absent → « modules.unavailable » ;
 *  - premier chargement (rien à montrer encore) → « modules.loading » ;
 *  - catalogue illisible → bandeau d'erreur + « Réessayer », les add-ons restent listés ;
 *  - aucun résultat → message selon le filtre, avec « Effacer les filtres ».
 */
export function marketScreen(input: {
  bridge: boolean
  loading: boolean
  loadError: MarketErrorCode | null
  /** Fiches avant recherche et filtres. */
  total: number
  /** Fiches affichées. */
  visible: number
  filters: MarketFilters
  query: string
}): MarketScreen {
  const base = { moduleError: null, canRetry: false, canClear: false, offerImport: false }
  if (!input.bridge) return { ...base, view: 'unavailable', message: 'modules.unavailable' }
  const moduleError = input.loadError
  const canRetry = moduleError !== null && !input.loading
  if (input.loading && input.total === 0 && moduleError === null) {
    return { ...base, view: 'loading', message: 'modules.loading' }
  }
  if (input.visible > 0) return { ...base, view: 'list', message: null, moduleError, canRetry }
  const filtered = hasActiveFilters(input.filters, input.query)
  const onlyState =
    normalizeQuery(input.query) === '' && input.filters.kindFilter === null ? input.filters.stateFilter : null
  // Le bandeau d'erreur explique déjà pourquoi aucun module n'apparaît.
  if (moduleError !== null && (!filtered || input.filters.segment === 'module') && onlyState === null) {
    return { ...base, view: 'error', message: null, moduleError, canRetry, canClear: filtered }
  }
  if (onlyState === 'update') {
    return { ...base, view: 'empty-updates', message: 'modules.market.empty.updates', moduleError, canRetry, canClear: true }
  }
  if (onlyState === 'personal') {
    return {
      ...base,
      view: 'empty-personal',
      message: 'modules.market.empty.personal',
      moduleError,
      canRetry,
      canClear: true,
      offerImport: true
    }
  }
  // Segment « Add-ons » seul, sans recherche ni autre filtre : le catalogue des add-ons est vide.
  if (
    input.filters.segment === 'addon' &&
    input.filters.kindFilter === null &&
    input.filters.stateFilter === null &&
    normalizeQuery(input.query) === ''
  ) {
    return { ...base, view: 'empty-addons', message: 'modules.addons.empty', moduleError, canRetry, canClear: true }
  }
  return {
    ...base,
    view: 'empty-filtered',
    message: 'modules.market.empty.filtered',
    moduleError,
    canRetry,
    canClear: filtered
  }
}

// ─────────────────────────────────────────────────────────────────────
// Notifications
// ─────────────────────────────────────────────────────────────────────

export interface MarketToast {
  message: string
  kind: 'success' | 'error' | 'info'
}

/** Refus de l'utilisateur lui-même : ni notification ni état d'erreur. */
export function isSilentMarketError(code: MarketErrorCode): boolean {
  return code === 'declined' || code === 'cancelled'
}

const SUCCESS_KEY: Record<'install' | 'update' | 'repair' | 'uninstall' | 'delete', MessageKey> = {
  install: 'modules.market.installed',
  update: 'modules.market.updated',
  repair: 'modules.market.updated',
  uninstall: 'modules.market.uninstalled',
  delete: 'modules.market.deleted'
}

/** Notification d'une opération de module ; null si rien à dire (annulée, non confirmée). */
export function marketOpToast(
  action: 'install' | 'update' | 'repair' | 'uninstall' | 'delete',
  name: string,
  result: MarketOpResult
): MarketToast | null {
  if (result.ok) return { message: t(SUCCESS_KEY[action], { name }), kind: 'success' }
  if (isSilentMarketError(result.error)) return null
  return { message: t('modules.market.opFailed', { reason: marketErrorMessage(result.error) }), kind: 'error' }
}

/** Notification d'un import ; null si annulé ou non confirmé. */
export function marketImportToast(result: MarketImportResult): MarketToast | null {
  if (result.ok) return { message: t('modules.market.imported', { name: result.name }), kind: 'success' }
  if (isSilentMarketError(result.error)) return null
  return { message: t('modules.market.importFailed', { reason: marketErrorMessage(result.error) }), kind: 'error' }
}

/**
 * Modules restants après un arrêt sur `stopSlug` : lui et les suivants du plan. 1 au moins
 * (le module de l'arrêt n'est pas installé), même si le plan n'est pas fourni.
 */
function packRemaining(planned: readonly string[], stopSlug: string): number {
  const index = planned.indexOf(stopSlug)
  return index === -1 ? 1 : planned.length - index
}

/**
 * Notification de « Installer le pack » (store/market.installMany) :
 *  - modules installés : « « Adresses IP » : 2 modules installés. » ;
 *  - échec sans arrêt (conflit avec un module personnel…) : « « nom » non installé. Raison. » ;
 *    « déjà installé » n'en est pas un (le module est là) ;
 *  - arrêt (catalogue illisible, autre opération, verrou…) : sur quel module, et pourquoi ;
 *  - arrêt sans erreur à expliquer (« cancelled » : droits d'édition perdus ; « declined ») :
 *    « installation interrompue, n modules non installés », n = module de l'arrêt et suivants
 *    du plan (`planned`, les slugs passés à installMany). Jamais un succès : type 'info',
 *    'error' si un échec est aussi annoncé ;
 *  - rien à faire (aucun module installé, aucun échec à annoncer, pas d'arrêt) : « rien à
 *    installer, ses modules sont déjà là ».
 * La raison (marketErrorMessage) est une phrase complète : elle suit un point, jamais entre
 * parenthèses.
 */
export function marketPackToast(
  packName: string,
  result: MarketPackResult,
  nameOf: (slug: string) => string = (slug) => slug,
  planned: readonly string[] = []
): MarketToast | null {
  const stop = result.stopped && result.failed.length > 0 ? result.failed[result.failed.length - 1] : null
  const loudStop = stop !== null && !isSilentMarketError(stop.error)
  const interrupted = stop !== null && !loudStop
  const failures = result.failed.filter(
    (failure) => failure !== stop && !isSilentMarketError(failure.error) && failure.error !== 'already-installed'
  )
  const parts: string[] = []
  if (result.installed.length > 0) {
    parts.push(tn('packs.market.installDone', result.installed.length, { pack: packName }))
  }
  for (const failure of failures) {
    parts.push(t('packs.market.installFailed', { name: nameOf(failure.slug), reason: marketErrorMessage(failure.error) }))
  }
  if (stop !== null && loudStop) {
    parts.push(
      t('packs.market.installStopped', { pack: packName, name: nameOf(stop.slug), reason: marketErrorMessage(stop.error) })
    )
  } else if (stop !== null && interrupted) {
    parts.push(tn('packs.market.installInterrupted', packRemaining(planned, stop.slug), { pack: packName }))
  }
  if (parts.length === 0) {
    // Arrêt sans module désigné (bilan hors contrat) : silence, jamais « rien à installer ».
    return result.stopped ? null : { message: t('packs.market.installNothing', { pack: packName }), kind: 'info' }
  }
  const kind = failures.length > 0 || loudStop ? 'error' : interrupted ? 'info' : 'success'
  return { message: parts.join(' '), kind }
}
