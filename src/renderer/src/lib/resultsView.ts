/**
 * v2.0 (fenêtre de résultats, refonte « résultats soignés ») — LOGIQUE PURE de la fenêtre
 * d'une fiche de résultats et du corps de la fiche sur le tableau :
 *  - filtre par ÉTAT (« Confirmé » / « À vérifier » : douteux et non vérifié réunis ; une
 *    ligne sans verdict n'a pas de badge et n'apparaît que sous « Tous ») ;
 *  - filtre par CATÉGORIE de site (puces, proposées dès deux catégories) ;
 *  - tris « Catégorie », « Site », « État » (la confiance ne sert qu'à départager, elle
 *    n'est JAMAIS affichée) ;
 *  - synthèse (photos de profil, noms affichés), résumé de la fiche du tableau ;
 *  - sélection (« tout sélectionner » ne touche QUE les lignes affichées) ;
 *  - modèle d'affichage d'une ligne, commun aux deux formats (cartes et liste).
 *
 * Recherche, « masquer les lignes déjà sur le tableau » et état des lignes restent ceux
 * de resultRows (lib/resultLists) : ce fichier ne fait que les compléter. Aucun accès au
 * DOM ; seuls les libellés traduits (catégorie, « libellé : valeur ») passent par l'i18n.
 */
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { resultStatusOf } from '@/lib/resultListModel'
import { resultItemName, resultRows, type ResultRow } from '@/lib/resultLists'
import { categoryLabel, resultBadgeOf, type ResultBadge } from '@/lib/resultState'

/** Filtre par état (« all » = aucun filtre). */
export type ResultStateFilter = 'all' | ResultBadge
/** Tris proposés par la fenêtre. */
export type ResultsSort = 'category' | 'site' | 'state'

/** Ordre des tris dans le sélecteur « Trier par ». */
export const RESULT_SORTS: readonly ResultsSort[] = ['category', 'site', 'state']
/** Ordre des filtres d'état. */
export const RESULT_STATE_FILTERS: readonly ResultStateFilter[] = ['all', 'confirmed', 'toCheck']
/** Tri par défaut d'une liste SANS catégorie (avec catégories : « Catégorie », voir defaultSort). */
export const RESULTS_DEFAULT_SORT: ResultsSort = 'state'
/** Clé de la catégorie des lignes qui n'en ont pas (puce et barre « Autre »). */
export const OTHER_CATEGORY = 'other'

/**
 * Rang de tri par état : confirmé, puis « à vérifier », puis sans badge. À l'intérieur
 * de « à vérifier », le non vérifié passe avant le douteux (contredit par la deuxième
 * vérification : le moins probable des deux) ; le badge affiché reste le même.
 */
const STATE_RANK: Record<ModuleResultStatus, number> = { confirmed: 0, unchecked: 1, doubtful: 2 }
const NO_STATE_RANK = 3

const compareText = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

/** Clé de catégorie d'une ligne (« other » sans catégorie). */
export function rowCategory(item: Pick<ModuleResultItem, 'category'>): string {
  return item.category ? item.category : OTHER_CATEGORY
}

/** true si au moins une ligne porte une catégorie de site. */
export function hasCategories(list: Pick<ModuleResultList, 'items'>): boolean {
  return list.items.some((item) => !!item.category)
}

/** true si au moins une ligne porte un badge (confirmé ou à vérifier). */
export function hasBadges(list: Pick<ModuleResultList, 'items'>): boolean {
  return list.items.some((item) => resultBadgeOf(item.status) !== null)
}

/**
 * true si au moins une ligne porte un aperçu de profil (nom, présentation, photo ou
 * adresse de photo en attente). Sinon (Sherlock, liste écrite avant la v2.0), l'outil ne
 * relève aucun aperçu : dire de chaque site qu'il « ne donne pas d'aperçu » serait faux.
 */
export function listHasPreview(list: Pick<ModuleResultList, 'items'>): boolean {
  return list.items.some((item) => !!(item.displayName || item.bio || item.avatarHash || item.bannerHash || item.imageUrl))
}

/**
 * Catégories de la liste ENTIÈRE avec leur nombre de lignes : les clés réelles, plus
 * « other » pour les lignes sans catégorie dès qu'une catégorie existe (même règle que
 * la hauteur de la fiche, resultsCardHeight). Vide sans aucune catégorie. Triées par
 * nombre décroissant, puis libellé.
 */
export function listCategories(list: Pick<ModuleResultList, 'items'>): ResultCategoryCount[] {
  if (!hasCategories(list)) return []
  const counts = new Map<string, number>()
  for (const item of list.items) {
    const key = rowCategory(item)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return sortedCategories(counts)
}

function sortedCategories(counts: ReadonlyMap<string, number>): ResultCategoryCount[] {
  return [...counts]
    .map(([key, count]) => ({ key, label: categoryLabel(key), count }))
    .sort((a, b) => b.count - a.count || compareText(a.label, b.label))
}

/** Tris qui ont des données dans cette liste (les autres ne sont pas proposés). */
export function availableSorts(list: Pick<ModuleResultList, 'items'>): ResultsSort[] {
  const categories = hasCategories(list)
  const badges = hasBadges(list)
  return RESULT_SORTS.filter((sort) => (sort === 'category' ? categories : sort === 'state' ? badges : true))
}

/**
 * Tri à l'ouverture : « Catégorie » si une ligne a une catégorie, sinon « État » si une
 * ligne a un badge, sinon « Site » (un tri par état sans aucun badge ne dépendrait que de
 * la confiance, jamais affichée : un ordre incompréhensible).
 */
export function defaultSort(list: Pick<ModuleResultList, 'items'>): ResultsSort {
  if (hasCategories(list)) return 'category'
  if (hasBadges(list)) return 'state'
  return 'site'
}

/**
 * Tri lu d'un contrôle : un tri proposé pour cette liste, sinon (valeur inconnue, ancienne
 * — `tool`, `name`, `confidence`, `status` —, ou tri sans données) le tri par défaut.
 */
export function resultsSortOf(value: unknown, list?: Pick<ModuleResultList, 'items'>): ResultsSort {
  const allowed: readonly string[] = list ? availableSorts(list) : RESULT_SORTS
  if (typeof value === 'string' && allowed.includes(value)) return value as ResultsSort
  return list ? defaultSort(list) : RESULTS_DEFAULT_SORT
}

/** Filtre d'état lu d'un contrôle. Les anciens verdicts (`doubtful`, `unchecked`) valent « à vérifier ». */
export function stateFilterOf(value: unknown): ResultStateFilter {
  if (value === 'confirmed' || value === 'toCheck') return value
  if (value === 'doubtful' || value === 'unchecked') return 'toCheck'
  return 'all'
}

export interface ResultsViewOptions {
  query: string
  /** Tri ; `tool` = ordre de l'outil (aucun tri ; non proposé dans la fenêtre). */
  sort: ResultsSort | 'tool'
  hideOnBoard: boolean
  /** Filtre d'état (absent = « all »). */
  state?: ResultStateFilter
  /** Catégorie retenue (absente ou '' = toutes ; « other » = lignes sans catégorie). */
  category?: string
}

/** Ligne affichée : celle de resultRows, avec son badge et sa clé de catégorie. */
export interface ResultsViewRow extends ResultRow {
  badge: ResultBadge | null
  category: string
}

export type ResultBadgeCounts = Record<ResultBadge | 'none', number>

export interface ResultCategoryCount {
  key: string
  label: string
  count: number
}

export interface ResultsViewResult {
  /** Lignes affichées, filtrées puis triées. */
  rows: ResultsViewRow[]
  /** Nombre de lignes de la liste entière. */
  total: number
  /** Lignes de la liste entière déjà sur le tableau. */
  onBoard: number
  /**
   * Lignes par badge APRÈS recherche et « masquer », AVANT les filtres d'état et de
   * catégorie : c'est ce qu'afficherait chaque bouton d'état.
   */
  counts: ResultBadgeCounts
  /** Somme de `counts` (bouton « Tous »). */
  matching: number
  /**
   * true si la liste entière porte au moins un badge. Sinon (liste ancienne, outil sans
   * contre-vérification) le filtre d'état n'a rien à filtrer : il n'est ni proposé ni
   * appliqué.
   */
  filterable: boolean
  /** Filtre d'état réellement appliqué (« all » si la liste n'est pas filtrable). */
  state: ResultStateFilter
  /**
   * Puces de catégorie : toutes les catégories de la liste (ordre stable : nombre de
   * lignes de la liste entière), avec le nombre de lignes APRÈS recherche, « masquer » et
   * état, AVANT le filtre de catégorie. Vide (puces masquées) sous deux catégories.
   */
  categories: ResultCategoryCount[]
  /** Lignes après recherche, « masquer » et état (puce « Toutes »). */
  categoryTotal: number
  /** Catégorie réellement appliquée ('' = toutes). */
  category: string
}

/** Compare deux lignes par état : rang, puis confiance décroissante (inconnue en dernier), puis site. */
function compareState(a: ResultsViewRow, b: ResultsViewRow): number {
  const ra = stateRank(a.item)
  const rb = stateRank(b.item)
  if (ra !== rb) return ra - rb
  const ca = a.item.confidence ?? -1
  const cb = b.item.confidence ?? -1
  if (ca !== cb) return cb - ca
  return compareText(resultItemName(a.item), resultItemName(b.item))
}

function stateRank(item: Pick<ModuleResultItem, 'status'>): number {
  const status = resultStatusOf(item.status)
  return status === null ? NO_STATE_RANK : STATE_RANK[status]
}

/**
 * Lignes de la fenêtre : recherche et « masquer » (resultRows, ordre de l'outil), compte
 * des badges, filtre d'état, compte des catégories, filtre de catégorie, puis tri STABLE
 * (à égalité complète, l'ordre de l'outil est gardé).
 */
export function resultsView(list: ModuleResultList, nodes: BoardNodeData[], options: ResultsViewOptions): ResultsViewResult {
  const base = resultRows(list, nodes, { query: options.query, sort: 'tool', hideOnBoard: options.hideOnBoard })
  const filterable = hasBadges(list)
  const state: ResultStateFilter = filterable ? stateFilterOf(options.state) : 'all'
  const counts: ResultBadgeCounts = { confirmed: 0, toCheck: 0, none: 0 }
  const afterState: ResultsViewRow[] = []
  for (const row of base.rows) {
    const badge = resultBadgeOf(row.item.status)
    counts[badge ?? 'none']++
    if (state !== 'all' && badge !== state) continue
    afterState.push({ item: row.item, state: row.state, link: row.link, badge, category: rowCategory(row.item) })
  }

  const all = listCategories(list)
  const shown = all.length >= 2
  const filtered = new Map<string, number>()
  if (shown) for (const row of afterState) filtered.set(row.category, (filtered.get(row.category) ?? 0) + 1)
  const categories = shown ? all.map((c) => ({ ...c, count: filtered.get(c.key) ?? 0 })) : []
  const wanted = typeof options.category === 'string' ? options.category : ''
  const category = shown && all.some((c) => c.key === wanted) ? wanted : ''
  const rows = category === '' ? afterState : afterState.filter((row) => row.category === category)

  if (options.sort === 'state') rows.sort(compareState)
  else if (options.sort === 'site') rows.sort((a, b) => compareText(resultItemName(a.item), resultItemName(b.item)))
  else if (options.sort === 'category') {
    // Nombre de lignes de la catégorie (après recherche, « masquer » et état), libellé,
    // puis l'ordre par état à l'intérieur d'une catégorie.
    const size = new Map<string, number>()
    for (const row of afterState) size.set(row.category, (size.get(row.category) ?? 0) + 1)
    const label = new Map<string, string>()
    for (const key of size.keys()) label.set(key, categoryLabel(key))
    rows.sort(
      (a, b) =>
        (size.get(b.category) ?? 0) - (size.get(a.category) ?? 0) ||
        compareText(label.get(a.category) ?? '', label.get(b.category) ?? '') ||
        compareState(a, b)
    )
  }
  return {
    rows,
    total: base.total,
    onBoard: base.onBoard,
    counts,
    matching: counts.confirmed + counts.toCheck + counts.none,
    filterable,
    state,
    categories,
    categoryTotal: afterState.length,
    category
  }
}

// ——— En-tête, synthèse et résumé de la fiche ———

/** Horodatage écrit par le module en tête de son résumé (« 2026-11-22 11:18 UTC — »). */
const SUMMARY_STAMP_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — /

/** Résumé de la dernière recherche sans son horodatage UTC (la fenêtre montre la date locale). */
export function summaryWithoutStamp(summary: string | undefined): string {
  return (summary ?? '').replace(SUMMARY_STAMP_RE, '').trim()
}

/** Photo de profil d'une ligne (hash du fichier), avec de quoi l'annoncer et la remplacer. */
export interface SynthesisPhoto {
  hash: string
  site: string
  initials: string
  hue: number
}

export interface SynthesisName {
  name: string
  count: number
}

export interface ResultsSynthesis {
  /** Photos DISTINCTES (avatarHash), dans l'ordre des lignes. */
  photos: SynthesisPhoto[]
  /** Noms affichés distincts (casse ignorée), du plus fréquent au plus rare, puis par première apparition. */
  names: SynthesisName[]
}

/** Synthèse d'une liste : photos de profil trouvées et noms affichés. */
export function synthesis(list: Pick<ModuleResultList, 'items'>): ResultsSynthesis {
  const photos: SynthesisPhoto[] = []
  const seenPhotos = new Set<string>()
  const names = new Map<string, SynthesisName>()
  for (const item of list.items) {
    const hash = item.avatarHash
    if (hash && !seenPhotos.has(hash)) {
      seenPhotos.add(hash)
      const site = resultItemName(item)
      photos.push({ hash, site, initials: initialsOf(item.displayName || item.handle || site), hue: hueOf(site) })
    }
    const name = item.displayName?.trim()
    if (name) {
      const key = name.toLowerCase()
      const known = names.get(key)
      if (known) known.count++
      else names.set(key, { name, count: 1 })
    }
  }
  // Tri stable : à fréquence égale, l'ordre de première apparition (ordre d'insertion) reste.
  return { photos, names: [...names.values()].sort((a, b) => b.count - a.count) }
}

/** Ce que montre le corps d'une fiche de résultats sur le tableau. */
export interface ResultsCardSummary {
  /** Photos distinctes (toutes ; la fiche en montre 7). */
  photos: SynthesisPhoto[]
  confirmed: number
  toCheck: number
  /** Catégories de la liste entière (toutes ; la fiche en montre 5). */
  categories: ResultCategoryCount[]
}

export function resultsCardSummary(list: Pick<ModuleResultList, 'items'>): ResultsCardSummary {
  let confirmed = 0
  let toCheck = 0
  for (const item of list.items) {
    const badge = resultBadgeOf(item.status)
    if (badge === 'confirmed') confirmed++
    else if (badge === 'toCheck') toCheck++
  }
  return { photos: synthesis(list).photos, confirmed, toCheck, categories: listCategories(list) }
}

// ——— Sélection ———

/** Ids des lignes AFFICHÉES encore disponibles (cases à cocher, « tout sélectionner »). */
export function selectableIds(rows: readonly ResultRow[]): string[] {
  const ids: string[] = []
  for (const row of rows) if (row.state.state === 'available') ids.push(row.item.id)
  return ids
}

/** true si toutes les lignes affichées disponibles sont cochées (et qu'il y en a). */
export function allShownSelected(selected: ReadonlySet<string>, shown: readonly string[]): boolean {
  return shown.length > 0 && shown.every((id) => selected.has(id))
}

/**
 * « Tout sélectionner » : coche les lignes AFFICHÉES disponibles, ou les décoche si elles
 * le sont toutes. Une ligne masquée par la recherche ou un filtre n'est jamais cochée par
 * cette action ; une ligne masquée DÉJÀ cochée à la main le reste (voir hiddenSelectionCount).
 */
export function toggleAllShown(picked: ReadonlySet<string>, selected: ReadonlySet<string>, shown: readonly string[]): Set<string> {
  const next = new Set(picked)
  if (allShownSelected(selected, shown)) for (const id of shown) next.delete(id)
  else for (const id of shown) next.add(id)
  return next
}

/**
 * Nombre de lignes sélectionnées qui ne sont PAS affichées (masquées par la recherche ou
 * un filtre). La fenêtre l'annonce : la sortie de la sélection ne doit jamais emporter
 * en silence une ligne qu'on ne voit pas.
 */
export function hiddenSelectionCount(selection: readonly string[], rows: readonly ResultRow[]): number {
  if (selection.length === 0) return 0
  const shown = new Set<string>()
  for (const row of rows) shown.add(row.item.id)
  let hidden = 0
  for (const id of selection) if (!shown.has(id)) hidden++
  return hidden
}

/**
 * Sélection UTILE : les lignes cochées encore disponibles de cette liste, dans l'ordre où
 * elles ont été cochées (une ligne sortie par un pair se décoche toute seule). Un visiteur
 * n'a AUCUNE sélection, même s'il a coché des lignes avant de perdre le droit d'écriture.
 */
export function activeSelection(canEdit: boolean, picked: ReadonlySet<string>, list: ModuleResultList, nodes: BoardNodeData[]): string[] {
  if (!canEdit || picked.size === 0) return []
  const available = new Set<string>()
  for (const row of resultRows(list, nodes, { query: '', sort: 'tool', hideOnBoard: true }).rows) available.add(row.item.id)
  return [...picked].filter((id) => available.has(id))
}

/**
 * Sélection dans l'ordre de SORTIE : d'abord les lignes affichées, dans l'ordre affiché
 * (tri et filtres courants), puis les lignes sélectionnées masquées, dans l'ordre où elles
 * ont été cochées. La sortie étant plafonnée par action, ce sont ainsi les lignes vues en
 * tête qui sortent en premier.
 */
export function orderedSelection(selection: readonly string[], rows: readonly ResultRow[]): string[] {
  if (selection.length === 0) return []
  const wanted = new Set(selection)
  const out: string[] = []
  const shown = new Set<string>()
  for (const row of rows) {
    if (!wanted.has(row.item.id) || shown.has(row.item.id)) continue
    shown.add(row.item.id)
    out.push(row.item.id)
  }
  for (const id of wanted) if (!shown.has(id)) out.push(id)
  return out
}

/** Pourquoi la vue est vide alors que la liste ne l'est pas. */
export type EmptyViewReason =
  /** La recherche seule ne trouve rien : « aucune ligne ne correspond à … ». */
  | 'search'
  /** La recherche trouve des lignes ; ce sont les filtres d'état ou de catégorie qui les écartent toutes. */
  | 'status'
  /** Pas de recherche : « masquer les lignes déjà sur le tableau » vide la vue. */
  | 'filters'
  /** Recherche ET « masquer » actifs, sans pouvoir dire lequel vide la vue. */
  | 'mixed'

/**
 * Cause d'une vue vide, pour dire la bonne phrase et proposer le bon bouton : ne jamais
 * écrire « aucune ligne ne correspond à “git” » quand la recherche trouve des lignes que
 * les filtres masquent, ni effacer une recherche qui n'y est pour rien.
 */
export function emptyViewReason(view: Pick<ResultsViewResult, 'matching'>, query: string, hideOnBoard: boolean): EmptyViewReason {
  if (view.matching > 0) return 'status'
  if (query.trim() === '') return 'filters'
  return hideOnBoard ? 'mixed' : 'search'
}

// ——— Modèle d'affichage d'une ligne ———

/** Nombre de teintes des pastilles de site et des avatars sans photo. */
export const RESULT_HUES = 8

/** Teinte STABLE (0..7) d'un nom de site : même site, même couleur, partout et chez chaque pair. */
export function hueOf(site: string): number {
  // FNV-1a 32 bits sur le nom en minuscules.
  let hash = 0x811c9dc5
  for (const char of site.trim().toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash % RESULT_HUES
}

const LETTER_RE = /[\p{L}\p{N}]/u
const UPPER_RE = /\p{Lu}/u

/** Initiales d'un nom (« Alex Martin » → « AM », « GodPlays » → « GP », « god » → « G ») ; '' sans lettre. */
export function initialsOf(name: string): string {
  const words = name
    .split(/[\s\-_.·|/]+/u)
    .map((word) => Array.from(word).filter((char) => LETTER_RE.test(char)))
    .filter((chars) => chars.length > 0)
  if (words.length === 0) return ''
  const first = words[0]
  if (words.length > 1) return (first[0] + words[words.length - 1][0]).toUpperCase()
  // Un seul mot : une majuscule intérieure (« GodPlays ») donne la seconde initiale.
  const inner = first.slice(1).find((char) => UPPER_RE.test(char))
  return (first[0] + (inner ?? '')).toUpperCase()
}

/** Lettre de la pastille d'un site (hôte sans « www. » si le nom est une adresse) ; « ? » sans lettre. */
export function siteLetterOf(site: string): string {
  let base = site.trim()
  const url = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(base)
  if (url) base = url[1]
  const letter = Array.from(base).find((char) => LETTER_RE.test(char))
  return letter ? letter.toUpperCase() : '?'
}

/** Adresse lisible d'un lien : sans le schéma, sans la barre finale. */
export function linkTextOf(link: string | null): string {
  if (!link) return ''
  return link.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}

/** Ce qu'affiche une ligne, quel que soit le format (carte ou ligne de tableau). */
export interface ResultCardModel {
  id: string
  /** « account » : ligne d'une liste de comptes (aperçu du profil) ; « generic » : autre type. */
  kind: 'account' | 'generic'
  /** Nom du site renvoyé par l'outil, sinon le titre. */
  site: string
  siteLetter: string
  /** Teinte 0..7 de la pastille du site (et de l'avatar sans photo). */
  hue: number
  /** Clé de catégorie ('' = aucune). */
  category: string
  /** Libellé traduit de la catégorie ('' = aucune). */
  categoryLabel: string
  badge: ResultBadge | null
  displayName: string
  handle: string
  bio: string
  /** Initiales de l'avatar sans photo (nom affiché, sinon pseudo, sinon site). */
  initials: string
  /** Hash du fichier de la photo de profil, ou null. */
  avatarHash: string | null
  /**
   * Le site a donné une photo (adresse en attente, photo carrée ou bannière rangée) : la
   * ligne a un aperçu même sans nom ni présentation (jamais « pas d'aperçu »).
   */
  hasPhoto: boolean
  /** Lien http(s) cliquable, ou null. */
  link: string | null
  /** Lien sans schéma (« github.com/god »). */
  linkText: string
  /** Titre complet (URL du profil, e-mail…). */
  title: string
  /** Détails (champs « libellé : valeur », entités rattachées). */
  details: string[]
  /** Fiche du tableau qui porte déjà cette ligne, ou null si la ligne est disponible. */
  onBoardNodeId: string | null
  // Ni verdict brut ni confiance : le badge suffit à l'affichage, et la confiance ne sert
  // qu'au tri (resultsView), jamais à l'écran (aucun pourcentage dans l'interface).
}

/** « libellé : valeur » par défaut (ponctuation française) ; la fenêtre passe la forme traduite. */
const defaultPair = (label: string, value: string): string => `${label} : ${value}`

export function resultCardModel(
  row: ResultRow,
  /** Mise en forme « libellé / valeur » dans la langue de l'interface. */
  formatPair: (label: string, value: string) => string = defaultPair
): ResultCardModel {
  const { item, state } = row
  const details: string[] = []
  for (const extra of item.extras ?? []) details.push(formatPair(extra.label, extra.value))
  for (const child of item.children ?? []) details.push(child.title)
  const site = resultItemName(item)
  const displayName = item.displayName ?? ''
  const handle = item.handle ?? ''
  return {
    id: item.id,
    kind: item.type === 'account_profile' ? 'account' : 'generic',
    site,
    siteLetter: siteLetterOf(site),
    hue: hueOf(site),
    category: item.category ?? '',
    categoryLabel: item.category ? categoryLabel(item.category) : '',
    badge: resultBadgeOf(resultStatusOf(item.status)),
    displayName,
    handle,
    bio: item.bio ?? '',
    initials: initialsOf(displayName || handle || site),
    avatarHash: item.avatarHash ?? null,
    hasPhoto: !!(item.avatarHash || item.bannerHash || item.imageUrl),
    link: row.link,
    linkText: linkTextOf(row.link),
    title: item.title,
    details,
    onBoardNodeId: state.state === 'onBoard' ? state.nodeId : null
  }
}

/** true si les deux modèles affichent exactement la même chose (champ par champ). */
export function sameCardModel(a: ResultCardModel, b: ResultCardModel): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.site === b.site &&
    a.siteLetter === b.siteLetter &&
    a.hue === b.hue &&
    a.category === b.category &&
    a.categoryLabel === b.categoryLabel &&
    a.badge === b.badge &&
    a.displayName === b.displayName &&
    a.handle === b.handle &&
    a.bio === b.bio &&
    a.initials === b.initials &&
    a.avatarHash === b.avatarHash &&
    a.hasPhoto === b.hasPhoto &&
    a.link === b.link &&
    a.linkText === b.linkText &&
    a.title === b.title &&
    a.onBoardNodeId === b.onBoardNodeId &&
    a.details.length === b.details.length &&
    a.details.every((detail, i) => detail === b.details[i])
  )
}

/**
 * Modèles d'affichage STABLES d'un rendu à l'autre : chaque modèle de `next` identique
 * (champ par champ) à celui de même id dans `previous` est remplacé par l'objet
 * précédent. Le tableau donne un tableau de nœuds neuf à chaque transaction (un pair qui
 * déplace une fiche, une recherche qui écrit) : sans cela, les 500 lignes mémoïsées se
 * redessineraient à chaque fois alors qu'aucune n'a changé.
 * Rend la liste et la table par id à garder pour le rendu suivant.
 */
export function reuseCardModels(
  previous: ReadonlyMap<string, ResultCardModel>,
  next: readonly ResultCardModel[]
): { models: ResultCardModel[]; byId: Map<string, ResultCardModel> } {
  const byId = new Map<string, ResultCardModel>()
  const models = next.map((model) => {
    const old = previous.get(model.id)
    const kept = old !== undefined && sameCardModel(old, model) ? old : model
    byId.set(kept.id, kept)
    return kept
  })
  return { models, byId }
}
