/**
 * v2.0 — résultats regroupés : LOGIQUE pure de la « fiche de résultats ».
 *
 * Règle : quand UNE recherche d'un module (ou add-on) sur une entité de départ créerait
 * plus de MODULE_RESULTS_GROUP_THRESHOLD fiches du même type, ces résultats ne sont pas
 * créés comme fiches : UNE fiche de résultats, reliée à l'entité de départ, en porte la
 * liste (lib/resultListModel.ts). L'utilisateur « sort » ensuite les lignes qui
 * l'intéressent : chacune devient la fiche qu'elle aurait été (mêmes briques que
 * lib/moduleResults.ts), reliée à l'entité de départ.
 *
 * - planModuleRun : plan complet d'un rapport (fiches ordinaires + fiches de résultats) ;
 * - mergeResultList : fusion d'une relance (jamais de doublon, jamais de ligne retirée) ;
 * - promoteResultItems : sortie de lignes, avec des ids DÉTERMINISTES ;
 * - resultItemState / resultRows : état « sur le tableau » DÉRIVÉ du tableau, jamais
 *   stocké (une fiche sortie puis supprimée redevient disponible).
 *
 * Rien ici n'écrit dans le document : l'appelant applique le plan en une transaction.
 */
import type { LookupReport } from '@shared/cosintModules'
import { moduleNameKey, moduleNameVariants } from '@shared/moduleNames'
import { cleanPreviewText, PREVIEW_LIMITS } from '@shared/profilePreview'
import type { BoardEdgeData, BoardNodeData, EntityImage, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEdgeData, makeEntityNode } from '@/sync/boardOps'
import { newId } from '@/lib/id'
import { fold } from '@/lib/search'
import {
  addDetailField,
  buildEntityIdentityIndex,
  buildAccountNode,
  buildFindingNode,
  entityKey,
  httpUrl,
  moduleResultsToGraph,
  placeCreated,
  type ListedFinding,
  type ModuleResultsOptions,
  type ModuleResultsPlan
} from '@/lib/moduleResults'
import {
  ALWAYS_LISTED_TYPES,
  applyResultPreview,
  cloneResultList,
  lightPreviewText,
  MODULE_RESULTS_GROUP_THRESHOLD,
  promotedChildEdgeId,
  promotedChildId,
  promotedEdgeId,
  promotedNodeId,
  RESULT_CHILDREN_MAX,
  RESULT_EXTRA_LABEL_MAX,
  RESULT_EXTRA_VALUE_MAX,
  RESULT_EXTRAS_MAX,
  RESULT_LIST_MAX_CHARS,
  RESULT_LIST_MAX_ITEMS,
  RESULT_PARENTS_MAX,
  RESULT_PREVIEW_KEYS,
  RESULT_PROMOTE_MAX_NODES,
  RESULT_SITE_MAX,
  RESULT_SUMMARY_MAX,
  RESULT_TITLE_MAX,
  RESULT_TOOL_MAX,
  RESULT_URL_MAX,
  RESULTS_CARD_WIDTH,
  resultItemChars,
  resultStatusOf
} from '@/lib/resultListModel'
import { t, tn, type PluralBase } from '@/i18n'

/** Types « pivot » d'un groupe d'URL (cf. HUB_RANK de moduleResults) : décidés en premier. */
const PIVOT_TYPES: ReadonlySet<string> = new Set(['account_profile', 'event'])

/** Clé de dédoublonnage d'une ligne : type + clé canonique du titre. */
export function resultItemKey(type: string, title: string): string {
  return `${type}\u0000${entityKey(type, title)}`
}

const NOUN_KEYS: ReadonlyMap<string, PluralBase> = new Map<string, PluralBase>([
  ['account_profile', 'modules.results.plural.account_profile'],
  ['email_address', 'modules.results.plural.email_address'],
  ['domain_name', 'modules.results.plural.domain_name'],
  ['username', 'modules.results.plural.username'],
  ['url', 'modules.results.plural.url'],
  ['website', 'modules.results.plural.website'],
  ['ip', 'modules.results.plural.ip'],
  ['phone_number', 'modules.results.plural.phone_number'],
  ['person', 'modules.results.plural.person'],
  ['public_record', 'modules.results.plural.public_record'],
  ['event', 'modules.results.plural.event']
])

/**
 * Nom du type accordé à `count` pour le titre (« 1 compte », « 78 comptes » ; en polonais
 * « 1 konto », « 2 konta », « 5 kont »), repli « résultat(s) ».
 */
export function resultsNoun(type: string, count: number): string {
  return tn(NOUN_KEYS.get(type) ?? 'modules.results.plural.other', count)
}

/** Longueur maximale (points de code) de la cible dans le titre d'une fiche de résultats. */
export const RESULTS_TITLE_TARGET_MAX = 60

/**
 * « god — 78 comptes » (cible recherchée = titre de l'entité de départ, 60 points de code
 * au plus) ; sans cible, l'ancienne forme « Sherlock — 42 comptes ».
 */
export function resultsCardTitle(tool: string, type: string, count: number, target?: string): string {
  const name = typeof target === 'string' ? target.replace(/\s+/g, ' ').trim() : ''
  const noun = resultsNoun(type, count)
  if (name === '') return t('modules.results.cardTitle', { tool, count, noun })
  const points = Array.from(name)
  const shown =
    points.length <= RESULTS_TITLE_TARGET_MAX
      ? name
      : `${points.slice(0, RESULTS_TITLE_TARGET_MAX - 1).join('').trimEnd()}…`
  return t('modules.results.cardTitleTarget', { target: shown, count, noun })
}

/** Fiche de résultats existante pour (graine, module, type) : la plus ancienne (createdAt, puis id). */
export function findResultsCard(
  nodes: BoardNodeData[],
  seedId: string,
  slug: string,
  type: string
): BoardNodeData | null {
  let best: BoardNodeData | null = null
  for (const node of nodes) {
    const list = node.kind === 'entity' ? node.results : undefined
    if (!list || list.seedId !== seedId || list.slug !== slug || list.type !== type) continue
    if (
      best === null ||
      node.createdAt < best.createdAt ||
      (node.createdAt === best.createdAt && node.id < best.id)
    ) {
      best = node
    }
  }
  return best
}

export interface ResultMerge {
  list: ModuleResultList
  /** Lignes nouvelles. */
  added: number
  /** Lignes déjà connues dont une valeur a changé. */
  updated: number
  /** Lignes non conservées par CETTE fusion (plafonds). */
  dropped: number
  /** Lignes entrantes déjà présentes dans la liste (modifiées ou non). */
  known: number
  /** false = rien à écrire. */
  changed: boolean
}

export interface IncomingResults {
  slug: string
  tool: string
  seedId: string
  type: string
  /** Lignes de la recherche (leur `id` n'est repris que pour une ligne NOUVELLE). */
  items: ModuleResultItem[]
  truncated: number
  partial: boolean
  /**
   * Ids (dans `items`) des lignes issues d'une entité DÉJÀ sur le tableau : la recherche
   * ne connaît pour elles ni détails ni parents (ils sont sur la fiche réelle). Une telle
   * ligne ne rafraîchit que site / lien / confiance (et l'aperçu du profil) d'une ligne connue.
   */
  shallow?: ReadonlySet<string>
  /** v2.0 — ligne de synthèse datée de la recherche (`lookup_summary` du module) ; absente = la précédente est gardée. */
  summary?: string
  /** v2.0 — cible recherchée (titre de l'entité de départ) : titre automatique « god — 78 comptes ». */
  target?: string
}

function sameParents(a: ModuleResultItem['parents'], b: ModuleResultItem['parents']): boolean {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((parent, i) => parent === y[i])
}

function sameExtras(a: ModuleResultItem['extras'], b: ModuleResultItem['extras']): boolean {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((extra, i) => extra.label === y[i].label && extra.value === y[i].value)
}

function sameChildren(a: ModuleResultItem['children'], b: ModuleResultItem['children']): boolean {
  const x = a ?? []
  const y = b ?? []
  return (
    x.length === y.length &&
    x.every((child, i) => child.type === y[i].type && child.title === y[i].title && child.confidence === y[i].confidence)
  )
}

/** Ligne bornée comme l'exige le modèle (null = inexploitable : titre vide ou trop long). */
function boundedItem(item: ModuleResultItem, type: string): ModuleResultItem | null {
  if (typeof item.title !== 'string' || item.title.trim() === '' || item.title.length > RESULT_TITLE_MAX) return null
  const url = httpUrl(item.url)
  const out: ModuleResultItem = {
    id: item.id,
    type,
    title: item.title,
    site: (item.site ?? '').slice(0, RESULT_SITE_MAX),
    url: url !== null && url.length <= RESULT_URL_MAX ? url : '',
    confidence:
      typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? Math.min(100, Math.max(0, Math.round(item.confidence)))
        : null
  }
  const extras = (item.extras ?? [])
    .filter((extra) => extra.value !== '')
    .slice(0, RESULT_EXTRAS_MAX)
    .map((extra) => ({
      label: extra.label.slice(0, RESULT_EXTRA_LABEL_MAX),
      value: extra.value.slice(0, RESULT_EXTRA_VALUE_MAX)
    }))
  if (extras.length > 0) out.extras = extras
  const children = (item.children ?? [])
    .filter((child) => child.title.trim() !== '' && child.title.length <= RESULT_TITLE_MAX)
    .slice(0, RESULT_CHILDREN_MAX)
    .map((child) => ({ type: child.type, title: child.title, confidence: child.confidence }))
  if (children.length > 0) out.children = children
  if (item.eventDate !== undefined && Number.isFinite(item.eventDate)) out.eventDate = item.eventDate
  if (item.from) out.from = item.from
  const parents = [...new Set(item.parents ?? [])].filter((parent) => parent !== item.from).slice(0, RESULT_PARENTS_MAX)
  if (parents.length > 0) out.parents = parents
  const status = resultStatusOf(item.status)
  if (status !== null) out.status = status
  // Aperçu du profil : mêmes règles et plafonds que la relecture (sanitizeResultItem).
  applyResultPreview(out, (key) => item[key])
  return out
}

/** Champs d'aperçu repris d'une relance (le reste — photos stockées — est gardé). */
const REFRESHED_PREVIEW_KEYS = ['displayName', 'bio', 'imageUrl', 'category', 'handle'] as const

/**
 * Aperçu d'une ligne connue après une relance : chaque valeur entrante présente remplace
 * l'ancienne, une valeur absente garde l'ancienne (le site n'a pas donné d'aperçu cette
 * fois) ; les photos déjà stockées (hash) sont TOUJOURS gardées, et l'adresse de la photo
 * n'est plus utile dès qu'un hash existe. Modifie `next`.
 */
function mergePreview(next: ModuleResultItem, old: ModuleResultItem, incoming: ModuleResultItem): void {
  for (const key of REFRESHED_PREVIEW_KEYS) {
    const value = incoming[key] ?? old[key]
    if (value !== undefined) next[key] = value
    else delete next[key]
  }
  const avatarHash = old.avatarHash ?? incoming.avatarHash
  if (avatarHash !== undefined) next.avatarHash = avatarHash
  else delete next.avatarHash
  const bannerHash = old.bannerHash ?? incoming.bannerHash
  if (bannerHash !== undefined) next.bannerHash = bannerHash
  else delete next.bannerHash
  if (next.avatarHash !== undefined || next.bannerHash !== undefined) delete next.imageUrl
}

function samePreview(a: ModuleResultItem, b: ModuleResultItem): boolean {
  return RESULT_PREVIEW_KEYS.every((key) => a[key] === b[key])
}

/**
 * Ligne qui tient dans le budget de caractères (`used` = caractères des AUTRES lignes) :
 * telle quelle ; sinon sans présentation ni adresse de photo ; sinon aussi sans nom
 * affiché ; sinon null (la ligne n'est pas écrite). Une ligne d'aperçu chargée est ainsi
 * gardée, allégée, plutôt que perdue.
 */
function fitBudget(item: ModuleResultItem, used: number): ModuleResultItem | null {
  if (used + resultItemChars(item) <= RESULT_LIST_MAX_CHARS) return item
  const lean: ModuleResultItem = { ...item }
  delete lean.bio
  delete lean.imageUrl
  if (used + resultItemChars(lean) <= RESULT_LIST_MAX_CHARS) return lean
  delete lean.displayName
  if (used + resultItemChars(lean) <= RESULT_LIST_MAX_CHARS) return lean
  return null
}

/** true pour un verdict issu d'une VRAIE contre-vérification (confirmé ou douteux). */
function isVerdict(status: ModuleResultItem['status']): boolean {
  return status === 'confirmed' || status === 'doubtful'
}

/**
 * Verdict et confiance d'une ligne connue après une relance. Une relance qui a
 * contre-vérifié le site remplace l'ancien verdict ; une relance SANS verdict (réglage
 * désactivé, contre-vérification annulée ou en échec, site injoignable cette fois) ne
 * dit rien de nouveau : le verdict déjà établi et sa confiance sont gardés.
 */
function refreshedStatus(
  old: ModuleResultItem,
  incoming: ModuleResultItem
): Pick<ModuleResultItem, 'status' | 'confidence'> {
  if (!isVerdict(incoming.status) && isVerdict(old.status)) return { status: old.status, confidence: old.confidence }
  return { status: incoming.status, confidence: incoming.confidence }
}

/**
 * Fusion d'une relance dans la liste d'une fiche de résultats. Ne mute rien (la liste
 * lue du document est gelée).
 *
 * - ligne déjà connue (même type + même clé canonique du titre) : elle garde son `id`
 *   (donc l'id de sa fiche sortie) ; site, lien, confiance, détails sont rafraîchis ;
 *   l'aperçu du profil prend les valeurs entrantes présentes et garde les autres, les
 *   photos stockées (hash) restent toujours —
 *   sauf si la ligne entrante vient d'une entité déjà sur le tableau (`shallow`) : la
 *   recherche n'en connaît plus les détails, ceux de la ligne connue sont GARDÉS ; et
 *   sauf si le rafraîchissement ferait dépasser le budget de caractères (ligne gardée
 *   telle quelle, comptée `dropped`) ;
 * - ligne nouvelle : ajoutée à la fin, tant que les plafonds le permettent ; une ligne
 *   (nouvelle ou rafraîchie) qui dépasserait le budget est d'abord allégée de son aperçu
 *   (présentation et adresse de photo, puis nom affiché) avant d'être comptée `dropped` ;
 * - la synthèse datée de la recherche (`summary`) remplace la précédente (modification) ;
 * - une ligne ABSENTE de la relance est conservée (la relance peut être partielle ou
 *   plafonnée : on ne retire jamais une trace déjà montrée) ;
 * - l'outil (nom du module) passé dans une autre langue, ou d'un ancien nom au nouveau, ne
 *   compte pas comme une modification (sameModuleName) ; il suit la prochaine vraie
 *   modification de la liste. Exception : un outil stocké sous le slug brut (nom de repli)
 *   est corrigé dès la relance qui apporte un vrai nom.
 *
 * `changed === false` → l'appelant n'écrit RIEN : `updatedAt` est donc la date de la
 * dernière MODIFICATION de la liste, pas celle de la dernière recherche.
 */
export function mergeResultList(current: ModuleResultList | null, incoming: IncomingResults, now: number): ResultMerge {
  const tool = (incoming.tool.trim() === '' ? incoming.slug : incoming.tool).slice(0, RESULT_TOOL_MAX)
  const truncated = Math.max(0, Math.floor(Number.isFinite(incoming.truncated) ? incoming.truncated : 0))
  const list: ModuleResultList = current
    ? cloneResultList(current)
    : {
        v: 1,
        slug: incoming.slug,
        tool,
        seedId: incoming.seedId,
        type: incoming.type,
        autoTitle: '',
        items: [],
        truncated: 0,
        dropped: 0,
        partial: false,
        updatedAt: now
      }
  const byKey = new Map<string, number>()
  let chars = 0
  list.items.forEach((item, position) => {
    const key = resultItemKey(list.type, item.title)
    if (!byKey.has(key)) byKey.set(key, position)
    chars += resultItemChars(item)
  })

  let added = 0
  let updated = 0
  let dropped = 0
  let known = 0
  const seen = new Set<string>()
  for (const raw of incoming.items) {
    const item = boundedItem(raw, list.type)
    if (!item) {
      dropped++
      continue
    }
    const key = resultItemKey(list.type, item.title)
    // Deux lignes entrantes de même clé : la première gagne.
    if (seen.has(key)) continue
    seen.add(key)
    const position = byKey.get(key)
    if (position !== undefined) {
      known++
      const old = list.items[position]
      // Ligne « déjà sur le tableau » : détails, date et parents de la ligne connue gardés.
      const verdict = refreshedStatus(old, item)
      const next: ModuleResultItem = incoming.shallow?.has(raw.id)
        ? { ...old, site: item.site, url: item.url, confidence: verdict.confidence }
        : { ...item, id: old.id, title: old.title, confidence: verdict.confidence }
      if (verdict.status !== undefined) next.status = verdict.status
      else delete next.status
      mergePreview(next, old, item)
      if (!sameItem(old, next)) {
        // Le budget vaut aussi pour une mise à jour : au-delà, la liste écrite serait
        // coupée à la relecture (lignes perdues). La ligne est d'abord allégée (aperçu) ;
        // si elle ne tient toujours pas, l'ancienne ligne reste.
        const others = chars - resultItemChars(old)
        const fitted = fitBudget(next, others)
        if (fitted === null) {
          dropped++
          continue
        }
        if (!sameItem(old, fitted)) {
          chars = others + resultItemChars(fitted)
          list.items[position] = fitted
          updated++
        }
      }
      continue
    }
    const fitted = list.items.length >= RESULT_LIST_MAX_ITEMS ? null : fitBudget(item, chars)
    if (fitted === null) {
      dropped++
      continue
    }
    chars += resultItemChars(fitted)
    byKey.set(key, list.items.length)
    list.items.push(fitted)
    added++
  }

  const partial = incoming.partial === true
  // Lignes non conservées : le PLUS GRAND manque constaté (une relance identique sur une
  // liste pleine ne doit ni gonfler ce nombre ni réécrire la liste à chaque fois).
  const totalDropped = Math.max(current?.dropped ?? 0, dropped)
  // Synthèse de la recherche : une nouvelle remplace l'ancienne ; sans synthèse, l'ancienne reste.
  const summary = lightPreviewText(incoming.summary, RESULT_SUMMARY_MAX)
  const summaryChanged = summary !== '' && summary !== current?.summary
  const changed =
    current === null ||
    added > 0 ||
    updated > 0 ||
    summaryChanged ||
    totalDropped !== current.dropped ||
    current.truncated !== truncated ||
    current.partial !== partial ||
    !sameModuleName(incoming.slug, current.tool, tool)
  if (changed) {
    list.tool = tool
    list.truncated = truncated
    list.partial = partial
    list.dropped = totalDropped
    if (summary !== '') list.summary = summary
    list.autoTitle = resultsCardTitle(tool, list.type, list.items.length, incoming.target)
    list.updatedAt = now
  }
  return { list, added, updated, dropped, known, changed }
}

/**
 * v2.0 (L7, §6.4) — `a` et `b` désignent le même module : textes identiques, ou deux noms
 * connus du slug (table des noms en fr, en, pl, `previousNames`, slug ; comparés par
 * moduleNameKey). Une relance dans une autre langue n'est donc pas un changement de l'outil
 * de la liste : ni réécriture, ni pas d'annulation (l'outil écrit reste tel quel). Un nom
 * hors de la table (module personnel, add-on) n'est égal qu'à lui-même.
 * `a` = outil STOCKÉ, `b` = outil de la relance. Un outil stocké égal au slug brut n'est
 * qu'un nom de repli (module absent du store au moment du rapport) : face à un autre nom,
 * c'est un changement, et la relance corrige l'outil et le titre automatique, comme avant
 * L7. Le sens inverse (outil traduit stocké, relance sous le slug) reste « pas un changement ».
 */
function sameModuleName(slug: string, a: string, b: string): boolean {
  if (a === b) return true
  const slugKey = moduleNameKey(slug)
  if (moduleNameKey(a) === slugKey) return moduleNameKey(b) === slugKey
  const keys = new Set(moduleNameVariants(slug).map(moduleNameKey))
  return keys.has(moduleNameKey(a)) && keys.has(moduleNameKey(b))
}

/** Deux versions d'une ligne disent la même chose (tous les champs comparés). */
function sameItem(old: ModuleResultItem, next: ModuleResultItem): boolean {
  return (
    old.status === next.status &&
    old.site === next.site &&
    old.url === next.url &&
    old.confidence === next.confidence &&
    old.eventDate === next.eventDate &&
    old.from === next.from &&
    sameParents(old.parents, next.parents) &&
    sameExtras(old.extras, next.extras) &&
    sameChildren(old.children, next.children) &&
    samePreview(old, next)
  )
}

// ——— État « sur le tableau » (dérivé, jamais stocké) ———

export interface BoardEntityIndex {
  /** Ids de TOUS les nœuds du tableau. */
  ids: ReadonlySet<string>
  /** Clé de ligne → id de l'entité du tableau qui la porte (fiches de résultats exclues). */
  byKey: ReadonlyMap<string, string>
}

const boardIndexCache = new WeakMap<BoardNodeData[], BoardEntityIndex>()

/**
 * Index des entités du tableau, fiches de résultats EXCLUES. Mémoïsé par identité du
 * tableau `nodes` : toutes les fiches de résultats affichées et la fenêtre partagent UN
 * calcul par tic du document (readAllNodes rend un tableau neuf à chaque transaction).
 */
export function boardEntityIndex(nodes: BoardNodeData[]): BoardEntityIndex {
  const cached = boardIndexCache.get(nodes)
  if (cached) return cached
  const ids = new Set<string>()
  for (const node of nodes) ids.add(node.id)
  // v2.0 — une fiche de compte se reconnaît aussi à l'URL de son champ « Lien » /
  // « Source » (son titre peut être le nom affiché) : même index, mêmes priorités que la
  // recherche (moduleResults.buildEntityIdentityIndex).
  const index = { ids, byKey: buildEntityIdentityIndex(nodes) }
  boardIndexCache.set(nodes, index)
  return index
}

const listKeysCache = new WeakMap<ModuleResultList, string[]>()

/** Clés des lignes d'une liste, mémoïsées par identité de la liste (stable tant qu'elle n'est pas réécrite). */
function listKeys(list: ModuleResultList): string[] {
  const cached = listKeysCache.get(list)
  if (cached) return cached
  const keys = list.items.map((item) => resultItemKey(item.type, item.title))
  listKeysCache.set(list, keys)
  return keys
}

export type ResultItemState = { state: 'available' } | { state: 'onBoard'; nodeId: string }

const AVAILABLE: ResultItemState = { state: 'available' }

function stateOf(itemId: string, key: string, board: BoardEntityIndex): ResultItemState {
  const promoted = promotedNodeId(itemId)
  if (board.ids.has(promoted)) return { state: 'onBoard', nodeId: promoted }
  const nodeId = board.byKey.get(key)
  return nodeId !== undefined ? { state: 'onBoard', nodeId } : AVAILABLE
}

/**
 * État d'une ligne : « sur le tableau » si la fiche d'id dérivé existe (même renommée ou
 * retypée), sinon si une entité de même type et de même titre canonique existe (fiche de
 * compte : aussi par l'URL de son « Lien »).
 */
export function resultItemState(item: ModuleResultItem, board: BoardEntityIndex): ResultItemState {
  return stateOf(item.id, resultItemKey(item.type, item.title), board)
}

/** Nombre de lignes de la liste déjà sur le tableau (synthèse de la fiche). */
export function countOnBoard(list: ModuleResultList, nodes: BoardNodeData[]): number {
  const board = boardEntityIndex(nodes)
  const keys = listKeys(list)
  let count = 0
  list.items.forEach((item, i) => {
    if (stateOf(item.id, keys[i], board).state === 'onBoard') count++
  })
  return count
}

export type ResultSort = 'tool' | 'name' | 'confidence'
export interface ResultRow {
  item: ModuleResultItem
  state: ResultItemState
  /** Lien http(s) de la ligne (URL source, sinon le titre s'il est une URL), ou null. */
  link: string | null
}
export interface ResultView {
  query: string
  sort: ResultSort
  hideOnBoard: boolean
}

/** Nom affiché d'une ligne (site renvoyé par l'outil, sinon le titre). */
export function resultItemName(item: ModuleResultItem): string {
  return item.site.trim() !== '' ? item.site : item.title
}

/** Lignes affichées : filtre (recherche pliée, « masquer celles sur le tableau ») puis tri stable. */
export function resultRows(
  list: ModuleResultList,
  nodes: BoardNodeData[],
  view: ResultView
): { rows: ResultRow[]; total: number; onBoard: number } {
  const board = boardEntityIndex(nodes)
  const keys = listKeys(list)
  const query = fold(view.query.trim())
  let onBoard = 0
  const rows: ResultRow[] = []
  list.items.forEach((item, i) => {
    const state = stateOf(item.id, keys[i], board)
    if (state.state === 'onBoard') onBoard++
    if (view.hideOnBoard && state.state === 'onBoard') return
    if (query !== '') {
      let text = `${item.site}\n${item.title}\n${item.url}`
      // v2.0 — aperçu du profil : nom affiché, présentation et pseudo se cherchent aussi.
      for (const value of [item.displayName, item.bio, item.handle]) if (value) text += `\n${value}`
      for (const extra of item.extras ?? []) text += `\n${extra.label}\n${extra.value}`
      for (const child of item.children ?? []) text += `\n${child.title}`
      if (!fold(text).includes(query)) return
    }
    rows.push({ item, state, link: httpUrl(item.url) ?? httpUrl(item.title) })
  })
  if (view.sort === 'name') {
    rows.sort((a, b) =>
      resultItemName(a.item).localeCompare(resultItemName(b.item), undefined, { sensitivity: 'base', numeric: true })
    )
  } else if (view.sort === 'confidence') {
    // Décroissante ; une confiance inconnue passe en dernier.
    rows.sort((a, b) => (b.item.confidence ?? -1) - (a.item.confidence ?? -1))
  }
  return { rows, total: list.items.length, onBoard }
}

// ——— Plan d'une recherche ———

export interface ModuleRunPlan extends ModuleResultsPlan {
  /** Fiches de résultats NOUVELLES (non comptées dans `nodes`, hors plafond). */
  cardNodes: BoardNodeData[]
  cardEdges: BoardEdgeData[]
  /** Fiches de résultats existantes à réécrire (relance). `title` null = titre laissé tel quel. */
  cardUpdates: Array<{ id: string; results: ModuleResultList; title: string | null }>
  /** Une entrée par liste créée ou modifiée, pour le message. */
  lists: Array<{ cardId: string; isNew: boolean; title: string; added: number; total: number; dropped: number }>
  /** Résultats retrouvés dans une liste existante (rien de nouveau pour eux). */
  listedKnown: number
}

export interface ModuleRunPlanOptions extends ModuleResultsOptions {
  /**
   * Regroupement au-delà de ce nombre de fiches du même type (défaut 6 ; Infinity = jamais,
   * sauf les types de ALWAYS_LISTED_TYPES, toujours listés).
   */
  groupThreshold?: number
}

/** Fiche de résultats neuve (non écrite) : entité « Autre » sans champ, portant la liste. */
export function makeResultsCard(
  seed: Pick<BoardNodeData, 'x' | 'y'>,
  slug: string,
  list: ModuleResultList,
  author: string
): BoardNodeData {
  const node = makeEntityNode(
    // `fields: []` explicite : sinon le gabarit du type pose un champ « Notes ».
    { entityType: 'generic_other', x: seed.x, y: seed.y, title: list.autoTitle, fields: [], tags: [`module:${slug}`] },
    author
  )
  // v2.0 — fiche neuve plus large (bande de photos, barres de catégories) ; les fiches
  // existantes gardent leur largeur.
  node.width = RESULTS_CARD_WIDTH
  node.results = list
  return node
}

/** Ligne d'une liste bâtie depuis un résultat rangé par moduleResultsToGraph. */
function itemFromListed(finding: ListedFinding): ModuleResultItem {
  const item: ModuleResultItem = {
    id: newId(),
    type: finding.type,
    title: finding.title,
    site: finding.site,
    url: finding.url,
    confidence: finding.confidence
  }
  if (finding.extras.length > 0) item.extras = finding.extras.map((extra) => ({ ...extra }))
  if (finding.children.length > 0) item.children = finding.children.map((child) => ({ ...child }))
  if (finding.node?.eventDate !== undefined) item.eventDate = finding.node.eventDate
  if (finding.from !== null) item.from = finding.from
  if (finding.parents.length > 0) item.parents = [...finding.parents]
  if (finding.status !== null) item.status = finding.status
  // v2.0 — aperçu du profil (déjà nettoyé par moduleResultsToGraph ; borné par la fusion).
  if (finding.displayName) item.displayName = finding.displayName
  if (finding.bio) item.bio = finding.bio
  if (finding.imageUrl) item.imageUrl = finding.imageUrl
  if (finding.category) item.category = finding.category
  if (finding.handle) item.handle = finding.handle
  return item
}

/** Champ de la ligne de synthèse datée d'un module (username_sites, email_footprint…). */
const SUMMARY_FIELD = 'lookup_summary'

/** Première synthèse non vide de chaque module du rapport, nettoyée (≤ 300). */
function summariesBySlug(report: LookupReport): Map<string, string> {
  const out = new Map<string, string>()
  for (const outcome of report.outcomes ?? []) {
    if (!outcome || typeof outcome.slug !== 'string' || out.has(outcome.slug)) continue
    if (!Array.isArray(outcome.findings)) continue
    for (const finding of outcome.findings) {
      if (finding?.field !== SUMMARY_FIELD) continue
      const text = cleanPreviewText(finding.value, PREVIEW_LIMITS.summary)
      if (text !== '') {
        out.set(outcome.slug, text)
        break
      }
    }
  }
  return out
}

const pairOf = (slug: string, type: string): string => `${slug}\u0000${type}`

/**
 * Plan complet d'un rapport : fiches ordinaires + fiches de résultats.
 *
 * Le regroupement se décide PAR module et PAR type d'entité, sur les fiches qui
 * seraient RÉELLEMENT créées (les valeurs déjà présentes ou répétées ne gonflent pas le
 * seuil) : d'abord les types pivots (profil, fuite) — leurs détails partent alors dans
 * leurs lignes et ne comptent plus —, puis les autres types. Une paire dont la fiche de
 * résultats existe déjà y envoie tout nouveau résultat, même en petit nombre.
 */
export function planModuleRun(
  seed: BoardNodeData,
  report: LookupReport,
  existing: BoardNodeData[],
  author: string,
  opts: ModuleRunPlanOptions = {}
): ModuleRunPlan {
  const threshold = opts.groupThreshold ?? MODULE_RESULTS_GROUP_THRESHOLD
  const base: ModuleResultsOptions = {
    moduleNames: opts.moduleNames,
    maxNodes: opts.maxNodes,
    existingEdges: opts.existingEdges
  }
  const grouped = (stats: ModuleResultsPlan['stats'], pivots: boolean, into: Set<string>): void => {
    for (const stat of stats) {
      if (PIVOT_TYPES.has(stat.type) !== pivots) continue
      // Un type « toujours listé » (candidats d'une recherche par nom) ne dépend pas du seuil.
      if (
        stat.created > threshold ||
        ALWAYS_LISTED_TYPES.has(stat.type) ||
        findResultsCard(existing, seed.id, stat.slug, stat.type) !== null
      ) {
        into.add(pairOf(stat.slug, stat.type))
      }
    }
  }
  const pairs = new Set<string>()
  const inPairs = (slug: string, type: string): boolean => pairs.has(pairOf(slug, type))
  // Passage 1 : rien de listé, sans plafond → paires PIVOT à regrouper.
  const first = moduleResultsToGraph(seed, report, existing, author, { ...base, maxNodes: Infinity })
  grouped(first.stats, true, pairs)
  // Passage 2 : pivots listés → paires NON pivot à regrouper.
  const second =
    pairs.size > 0
      ? moduleResultsToGraph(seed, report, existing, author, { ...base, maxNodes: Infinity, list: inPairs })
      : first
  grouped(second.stats, false, pairs)
  // Passage final : plafond normal ; seuls ses nœuds et liens sont gardés.
  const plan = moduleResultsToGraph(seed, report, existing, author, pairs.size > 0 ? { ...base, list: inPairs } : base)

  // Synthèse d'un module dont les résultats vont dans une fiche de résultats : elle vit
  // dans la liste (`summary`, en-tête de la fenêtre), pas une seconde fois sur la graine.
  const listedSlugs = new Set(plan.listed.map((line) => line.slug))
  const out: ModuleRunPlan = {
    ...plan,
    summaryUpdates: plan.summaryUpdates.filter((update) => !listedSlugs.has(update.slug)),
    cardNodes: [],
    cardEdges: [],
    cardUpdates: [],
    lists: [],
    listedKnown: 0
  }
  if (plan.listed.length === 0) return out

  const now = Date.now()
  const moduleNames = opts.moduleNames ?? {}
  const summaries = summariesBySlug(report)
  const truncatedBySlug = new Map<string, number>()
  for (const outcome of report.outcomes ?? []) {
    if (!outcome || typeof outcome.slug !== 'string') continue
    const more = typeof outcome.truncated === 'number' && Number.isFinite(outcome.truncated) ? outcome.truncated : 0
    truncatedBySlug.set(outcome.slug, (truncatedBySlug.get(outcome.slug) ?? 0) + Math.max(0, more))
  }
  // Lignes par paire (module, type), dans l'ordre de l'outil.
  const groups = new Map<string, { slug: string; type: string; items: ModuleResultItem[]; shallow: Set<string> }>()
  for (const finding of plan.listed) {
    const key = pairOf(finding.slug, finding.type)
    let group = groups.get(key)
    const item = itemFromListed(finding)
    if (!group) {
      group = { slug: finding.slug, type: finding.type, items: [], shallow: new Set() }
      groups.set(key, group)
    }
    group.items.push(item)
    // Entité déjà sur le tableau : la recherche n'a pas ses détails (ils sont sur la fiche).
    if (finding.node === null) group.shallow.add(item.id)
  }
  for (const { slug, type, items, shallow } of groups.values()) {
    const tool = Object.hasOwn(moduleNames, slug) ? moduleNames[slug] : slug
    const card = findResultsCard(existing, seed.id, slug, type)
    const merge = mergeResultList(
      card?.results ?? null,
      {
        slug,
        tool,
        seedId: seed.id,
        type,
        items,
        shallow,
        truncated: truncatedBySlug.get(slug) ?? 0,
        partial: report.partial === true,
        summary: summaries.get(slug),
        target: seed.title
      },
      now
    )
    out.listedKnown += merge.known
    if (!card) {
      if (merge.list.items.length === 0) continue
      const node = makeResultsCard(seed, slug, merge.list, author)
      out.cardNodes.push(node)
      out.cardEdges.push(
        makeEdgeData({ source: seed.id, target: node.id, relationType: 'associated', label: merge.list.tool }, author)
      )
      out.lists.push({
        cardId: node.id,
        isNew: true,
        title: node.title,
        added: merge.added,
        total: merge.list.items.length,
        dropped: merge.dropped
      })
    } else if (merge.changed) {
      // Un titre renommé à la main n'est jamais écrasé.
      const renamed = card.title !== (card.results?.autoTitle ?? '')
      out.cardUpdates.push({ id: card.id, results: merge.list, title: renamed ? null : merge.list.autoTitle })
      out.lists.push({
        cardId: card.id,
        isNew: false,
        title: renamed ? card.title : merge.list.autoTitle,
        added: merge.added,
        total: merge.list.items.length,
        dropped: merge.dropped
      })
    }
  }
  // Fiches de résultats neuves : posées autour de la graine, sans toucher ni l'existant
  // ni les fiches ordinaires que ce plan vient de placer (place de leur photo à venir comprise).
  placeCreated(seed, out.cardNodes, existing, plan.nodes, new Set(plan.previewImages.map((entry) => entry.nodeId)))
  return out
}

// ——— Sortie de lignes sur le tableau ———

export interface ResultPromotionPlan {
  nodes: BoardNodeData[]
  edges: BoardEdgeData[]
  /** Lignes devenues des fiches. */
  promoted: number
  /** Lignes demandées déjà sur le tableau (lien ajouté s'il manquait). */
  alreadyOnBoard: number
  /** Lignes ENTIÈRES non sorties (plafond de l'action) : elles restent disponibles dans la liste. */
  capped: number
  /** L'entité de départ n'existe plus : fiches créées sans lien vers elle. */
  seedMissing: boolean
}

/**
 * Sortie de lignes d'une fiche de résultats : reconstruit ce que la recherche aurait
 * créé (même type ; fiche de compte D6 — nom affiché, Plateforme, Pseudo, Lien, Bio, État,
 * photos stockées — ou fiche ordinaire — Source, État — ; détails, étiquette, date
 * d'événement, lien « associé » libellé du nom de l'outil, détails reliés au pivot).
 *
 * Les ids sont DÉRIVÉS de l'id de la ligne (resultListModel) : deux pairs qui sortent
 * la même ligne écrivent les mêmes clés → une seule fiche après synchro. Seul le lien
 * vers une entité DÉJÀ présente garde un id aléatoire (un id fixe pourrait écraser un
 * lien de l'utilisateur).
 *
 * Les lignes sortent dans l'ordre de `itemIds` (l'ordre AFFICHÉ par la fenêtre : confirmés
 * d'abord), pas dans celui de la liste : quand le plafond de l'action coupe la sortie, ce
 * sont les premières lignes vues qui sortent, et celles qui restent sont les dernières.
 *
 * À calculer sur le DOCUMENT juste avant l'écriture, dans le même tour d'exécution.
 */
export function promoteResultItems(
  card: BoardNodeData,
  itemIds: readonly string[],
  existing: BoardNodeData[],
  existingEdges: Array<{ source: string; target: string }>,
  author: string,
  opts: { maxNodes?: number } = {}
): ResultPromotionPlan {
  const plan: ResultPromotionPlan = { nodes: [], edges: [], promoted: 0, alreadyOnBoard: 0, capped: 0, seedMissing: false }
  const list = card.results
  if (!list) return plan
  const maxNodes = Math.max(0, Math.floor(opts.maxNodes ?? RESULT_PROMOTE_MAX_NODES))
  const now = Date.now()
  const itemsById = new Map<string, ModuleResultItem>()
  for (const item of list.items) if (!itemsById.has(item.id)) itemsById.set(item.id, item)
  // Ordre demandé, sans doublon ; un id inconnu de la liste est ignoré.
  const wanted: ModuleResultItem[] = []
  for (const id of new Set(itemIds)) {
    const item = itemsById.get(id)
    if (item) wanted.push(item)
  }
  const seed = existing.find((node) => node.id === list.seedId) ?? null
  const origin = seed ?? card
  const label = list.tool
  const tag = `module:${list.slug}`
  const board = boardEntityIndex(existing)
  const ids = new Set(board.ids)
  const byKey = new Map(board.byKey)
  const local: BoardEntityIndex = { ids, byKey }
  /** Fiches sorties dont la photo de profil peut encore arriver (place réservée). */
  const pendingPhotos = new Set<string>()

  const pairKey = (source: string, target: string): string => `${source}\u0000${target}`
  const pairs = new Set<string>(existingEdges.map((edge) => pairKey(edge.source, edge.target)))
  /** Lien « associé » sans doublon de paire ; `id` fixé pour un élément créé par la sortie. */
  const addEdge = (source: string, target: string, id: string | null): void => {
    if (source === target) return
    const key = pairKey(source, target)
    if (pairs.has(key)) return
    pairs.add(key)
    const edge = makeEdgeData({ source, target, relationType: 'associated', label }, author)
    if (id !== null) edge.id = id
    plan.edges.push(edge)
  }

  let touched = false
  for (const item of wanted) {
    touched = true
    // Parent : le pivot réel noté à la recherche s'il existe encore, sinon la graine.
    const parent = item.from !== undefined && ids.has(item.from) ? item.from : (seed?.id ?? null)
    const state = resultItemState(item, local)
    if (state.state === 'onBoard') {
      if (parent !== null) addEdge(parent, state.nodeId, null)
      for (const other of item.parents ?? []) {
        if (other !== parent && ids.has(other)) addEdge(other, state.nodeId, null)
      }
      plan.alreadyOnBoard++
      continue
    }
    // Une ligne sort EN ENTIER (fiche + détails) ou pas du tout : coupée entre la fiche
    // et ses détails, elle serait « sur le tableau » et ses détails deviendraient
    // inaccessibles. Seule la première ligne d'une action peut dépasser un plafond
    // plus petit qu'elle.
    const fresh = new Set<string>()
    ;(item.children ?? []).forEach((child, i) => {
      const childKey = resultItemKey(child.type, child.title)
      if (!ids.has(promotedChildId(item.id, i)) && !byKey.has(childKey)) fresh.add(childKey)
    })
    if (maxNodes === 0 || (plan.nodes.length > 0 && plan.nodes.length + 1 + fresh.size > maxNodes)) {
      plan.capped++
      continue
    }
    // Le verdict de la ligne devient le champ « État » de la fiche (visible sur le tableau).
    const status = resultStatusOf(item.status)
    const node =
      item.type === 'account_profile'
        ? buildAccountNode(
            {
              site: item.site,
              handle: item.handle,
              url: httpUrl(item.title) ?? httpUrl(item.url),
              displayName: item.displayName,
              bio: item.bio,
              status,
              fallbackTitle: item.title
            },
            tag,
            author,
            now,
            origin
          )
        : buildFindingNode(item.type, item.title, tag, httpUrl(item.url), author, now, origin, status)
    node.id = promotedNodeId(item.id)
    for (const extra of item.extras ?? []) addDetailField(node, extra.label, extra.value, author, now)
    if (item.eventDate !== undefined) node.eventDate = item.eventDate
    // v2.0 — photos de profil déjà stockées : la photo carrée en « photo de profil », la
    // photo large en « bannière » (même rendu que la photo posée sur une fiche créée).
    if (item.type === 'account_profile') {
      const images: EntityImage[] = []
      if (item.avatarHash !== undefined) images.push({ hash: item.avatarHash, display: 'avatar' })
      if (item.bannerHash !== undefined && item.bannerHash !== item.avatarHash) {
        images.push({ hash: item.bannerHash, display: 'banner' })
      }
      if (images.length > 0) node.images = images
      // Photo encore attendue (adresse sans fichier) : elle peut arriver après la sortie
      // (lib/profilePhotoPlan, fiche `rn-<id>`) ; sa place est réservée au placement.
      else if (item.imageUrl !== undefined) pendingPhotos.add(node.id)
    }
    plan.nodes.push(node)
    ids.add(node.id)
    const key = resultItemKey(item.type, item.title)
    if (!byKey.has(key)) byKey.set(key, node.id)
    if (parent !== null) addEdge(parent, node.id, promotedEdgeId(item.id))
    // Le même résultat trouvé sous d'autres pivots réels : un lien par pivot encore présent.
    for (const other of item.parents ?? []) {
      if (other !== parent && ids.has(other)) addEdge(other, node.id, null)
    }
    plan.promoted++

    ;(item.children ?? []).forEach((child, i) => {
      const childId = promotedChildId(item.id, i)
      const edgeId = promotedChildEdgeId(item.id, i)
      // Le détail existe déjà (même fiche de détail sortie plus tôt, ou entité homonyme).
      const present = ids.has(childId) ? childId : byKey.get(resultItemKey(child.type, child.title))
      if (present !== undefined) {
        addEdge(node.id, present, edgeId)
        return
      }
      const detail = buildFindingNode(child.type, child.title, tag, httpUrl(item.url), author, now, origin)
      detail.id = childId
      plan.nodes.push(detail)
      ids.add(childId)
      byKey.set(resultItemKey(child.type, child.title), childId)
      addEdge(node.id, childId, edgeId)
    })
  }
  if (touched && seed === null) plan.seedMissing = true
  // Autour de la graine (à défaut, de la fiche de résultats), sans rien chevaucher.
  placeCreated(origin, plan.nodes, existing, [], pendingPhotos)
  return plan
}
