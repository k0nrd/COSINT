/**
 * v2.0 — résultats regroupés : MODÈLE de la « fiche de résultats ».
 *
 * Quand un outil renvoie beaucoup de résultats du même type (Sherlock : 40 comptes),
 * ils ne deviennent pas 40 fiches : UNE fiche entité ordinaire (type « Autre ») porte la
 * liste dans une clé de plus de son Y.Map (`results`). Elle est reconnue UNIQUEMENT par
 * la présence de cette clé — jamais par son type ni son titre : une version qui ne
 * connaît pas la fonction voit une fiche « Autre » normale et conserve la clé.
 *
 * Ce fichier est PUR et ne dépend que des types, de la taxonomie et du nettoyage partagé
 * de l'aperçu (shared/profilePreview) ; il est importé par sync/model.ts,
 * lib/serialization.ts, entre autres : aucun cycle possible.
 *
 * v2.0 — une ligne de compte peut porter l'APERÇU du profil (nom affiché, présentation,
 * adresse de la photo, hash de la photo stockée, catégorie du site, pseudo recherché) et
 * la liste la ligne de synthèse de la dernière recherche. Tout est optionnel : une liste
 * écrite sans ces clés se relit exactement comme avant.
 *
 * Identifiants DÉTERMINISTES : sortir la ligne `L` sur le tableau crée toujours les
 * mêmes ids (dérivés de `L.id`). Deux collaborateurs qui sortent la même ligne en même
 * temps écrivent donc les mêmes clés : Yjs n'en garde qu'une, pas de doublon. Aucune
 * marque « sortie » n'est stockée : l'état d'une ligne se déduit du tableau.
 *
 * Toute valeur lue ici peut venir d'un pair modifié : lecture défensive, bornée, par
 * clés propres ; jamais d'exception.
 */
import type { BoardNodeData, ModuleResultChild, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { MODULE_RESULT_STATUSES } from '@/types'
import { normalizeEntityType } from '@/lib/taxonomy'
import { cleanCategoryKey, cleanHandle, cleanPreviewImageUrl, PREVIEW_LIMITS } from '@shared/profilePreview'

/** Regroupement si PLUS de ce nombre de fiches du même type seraient créées. */
export const MODULE_RESULTS_GROUP_THRESHOLD = 6
/**
 * Types TOUJOURS rangés dans une fiche de résultats, dès le premier résultat et quel que
 * soit le seuil : un candidat d'une recherche par nom (`person_candidate` → « registre
 * public ») est un homonyme possible, jamais une fiche reliée d'office à la personne.
 * C'est l'utilisateur qui sort la ligne, après l'avoir jugée.
 */
export const ALWAYS_LISTED_TYPES: ReadonlySet<string> = new Set(['public_record'])
/** Nombre maximal de lignes d'une liste (= MODULE_LIMITS.maxFindingsPerRun). */
export const RESULT_LIST_MAX_ITEMS = 500
/** Somme maximale des longueurs de chaînes d'une liste. */
export const RESULT_LIST_MAX_CHARS = 262_144
/** Un titre n'est jamais tronqué (la clé de dédoublonnage changerait) : au-delà, la ligne est rejetée. */
export const RESULT_TITLE_MAX = 2000
export const RESULT_SITE_MAX = 200
export const RESULT_URL_MAX = 2000
export const RESULT_EXTRAS_MAX = 12
export const RESULT_EXTRA_VALUE_MAX = 500
export const RESULT_EXTRA_LABEL_MAX = 80
export const RESULT_CHILDREN_MAX = 9
/** Parents réels supplémentaires d'une ligne (au-delà de `from`). */
export const RESULT_PARENTS_MAX = 8
export const RESULT_TOOL_MAX = 120
/**
 * Hauteur MINIMALE estimée (px) d'une fiche de résultats (placement après recherche, repli
 * du rangement « Ranger ▾ ») : la hauteur estimée d'une liste est `resultsCardHeight(list)`, jamais
 * moins que cette valeur. Volontairement large : sous-estimer ferait se chevaucher deux rangées.
 */
export const RESULTS_CARD_HEIGHT = 196
/** v2.0 — largeur (px) d'une fiche de résultats NEUVE (les fiches existantes gardent la leur). */
export const RESULTS_CARD_WIDTH = 340
/** v2.0 — aperçu du profil d'une ligne : plafonds (points de code pour le texte). */
export const RESULT_NAME_MAX = PREVIEW_LIMITS.name
export const RESULT_BIO_MAX = PREVIEW_LIMITS.bio
export const RESULT_SUMMARY_MAX = PREVIEW_LIMITS.summary
/** Hash d'un fichier du tableau (sync/files : SHA-256 base64url tronqué ; bornes larges). */
const FILE_HASH_RE = /^[A-Za-z0-9_-]{16,64}$/
/** Fiches créées au plus par action « sortir » (= plafond d'une recherche). */
export const RESULT_PROMOTE_MAX_NODES = 60

const AUTO_TITLE_MAX = 300
const ID_MAX = 64
const COUNT_MAX = 1_000_000
const EVENT_MS_MAX = 8.64e15
/** Même contrainte que les slugs de module et d'add-on (shared/cosintModules, addonCatalog). */
const SLUG_RE = /^[a-z][a-z0-9_]{1,63}$/
/** Un id de ligne fabrique des ids de nœuds : jeu de caractères strict. */
const ITEM_ID_RE = /^[A-Za-z0-9-]{1,64}$/
const HTTP_RE = /^https?:\/\/[^\s]+$/i

/** true pour une « fiche de résultats » (entité portant une liste). */
export function isResultsNode(node: Pick<BoardNodeData, 'kind' | 'results'>): boolean {
  return node.kind === 'entity' && node.results !== undefined
}

/** Id de la fiche créée en sortant la ligne. */
export function promotedNodeId(itemId: string): string {
  return `rn-${itemId}`
}
/** Id du lien parent → fiche sortie. */
export function promotedEdgeId(itemId: string): string {
  return `re-${itemId}`
}
/** Id de la fiche du détail n° `index` de la ligne. */
export function promotedChildId(itemId: string, index: number): string {
  return `rc-${itemId}-${index}`
}
/** Id du lien fiche sortie → détail n° `index`. */
export function promotedChildEdgeId(itemId: string, index: number): string {
  return `re-${itemId}-${index}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Valeur d'une clé PROPRE (« constructor », « __proto__ » ne valent rien). */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

function confidenceOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(100, Math.max(0, Math.round(value)))
}

function countOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(COUNT_MAX, Math.max(0, Math.floor(value)))
}

function shortId(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 1 && value.length <= ID_MAX ? value : null
}

function sanitizeExtras(raw: unknown): Array<{ label: string; value: string }> {
  if (!Array.isArray(raw)) return []
  const out: Array<{ label: string; value: string }> = []
  for (const entry of raw) {
    if (out.length >= RESULT_EXTRAS_MAX) break
    if (!isRecord(entry)) continue
    const label = own(entry, 'label')
    const value = own(entry, 'value')
    if (typeof label !== 'string' || typeof value !== 'string' || value === '') continue
    out.push(
      Object.freeze({
        label: label.slice(0, RESULT_EXTRA_LABEL_MAX),
        value: value.slice(0, RESULT_EXTRA_VALUE_MAX)
      })
    )
  }
  return out
}

function sanitizeChildren(raw: unknown): ModuleResultChild[] {
  if (!Array.isArray(raw)) return []
  const out: ModuleResultChild[] = []
  for (const entry of raw) {
    if (out.length >= RESULT_CHILDREN_MAX) break
    if (!isRecord(entry)) continue
    const title = own(entry, 'title')
    if (typeof title !== 'string' || title.trim() === '' || title.length > RESULT_TITLE_MAX) continue
    out.push(
      Object.freeze({
        type: normalizeEntityType(own(entry, 'type')),
        title,
        confidence: confidenceOf(own(entry, 'confidence'))
      })
    )
  }
  return out
}

/**
 * Verdict d'une ligne lu du document : l'une des trois valeurs connues, sinon null (clé
 * absente d'une liste plus ancienne, valeur inconnue d'un pair plus récent ou modifié).
 */
export function resultStatusOf(value: unknown): ModuleResultStatus | null {
  return typeof value === 'string' && (MODULE_RESULT_STATUSES as readonly string[]).includes(value)
    ? (value as ModuleResultStatus)
    : null
}

/** Verdict AFFICHÉ d'une ligne : une ligne sans verdict est « non vérifiée ». */
export function resultItemStatus(item: Pick<ModuleResultItem, 'status'>): ModuleResultStatus {
  return resultStatusOf(item.status) ?? 'unchecked'
}

/** Parents supplémentaires : ids courts, sans doublon, sans redite de `from`. */
function sanitizeParents(raw: unknown, from: string | null): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (out.length >= RESULT_PARENTS_MAX) break
    const id = shortId(entry)
    if (id === null || id === from || out.includes(id)) continue
    out.push(id)
  }
  return out
}

/** Contrôles d'espacement (tabulation, saut de ligne…) : remplacés par une espace. */
const CONTROL_SPACE_RE = /[\t\n\v\f\r\u0085\u2028\u2029]/g
/** Autres contrôles, formats (bidi, largeur nulle) et substituts isolés : retirés. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Cs}]/gu

/**
 * Nettoyage LÉGER d'un texte d'aperçu (nom affiché, présentation, synthèse) relu du
 * document ou fusionné : contrôles retirés, bords rognés, au plus `max` points de code.
 * Le nettoyage complet (entités, balises…) est fait à la source (cleanPreviewText) ; ceci
 * protège seulement contre un pair modifié. Idempotent. '' = absent.
 */
export function lightPreviewText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return ''
  const text = raw.replace(CONTROL_SPACE_RE, ' ').replace(INVISIBLE_RE, '').trim()
  const points = Array.from(text)
  return points.length <= max ? text : points.slice(0, max).join('').trimEnd()
}

/** Clés de l'aperçu du profil d'une ligne (toutes optionnelles). */
export const RESULT_PREVIEW_KEYS = ['displayName', 'bio', 'imageUrl', 'avatarHash', 'bannerHash', 'category', 'handle'] as const
export type ResultPreviewKey = (typeof RESULT_PREVIEW_KEYS)[number]

/**
 * Pose sur `target` les champs d'aperçu VALIDES lus par `read` (absents sinon) : la même
 * règle pour la lecture du document (sanitizeResultItem) et pour l'écriture d'une fusion
 * (resultLists.mergeResultList) — le budget compté à l'écriture est celui de la relecture.
 */
export function applyResultPreview(target: ModuleResultItem, read: (key: ResultPreviewKey) => unknown): void {
  const displayName = lightPreviewText(read('displayName'), RESULT_NAME_MAX)
  if (displayName !== '') target.displayName = displayName
  const bio = lightPreviewText(read('bio'), RESULT_BIO_MAX)
  if (bio !== '') target.bio = bio
  const imageUrl = cleanPreviewImageUrl(read('imageUrl'))
  if (imageUrl !== '') target.imageUrl = imageUrl
  const avatarHash = read('avatarHash')
  if (typeof avatarHash === 'string' && FILE_HASH_RE.test(avatarHash)) target.avatarHash = avatarHash
  const bannerHash = read('bannerHash')
  if (typeof bannerHash === 'string' && FILE_HASH_RE.test(bannerHash)) target.bannerHash = bannerHash
  const category = cleanCategoryKey(read('category'))
  if (category !== '') target.category = category
  const handle = cleanHandle(read('handle'))
  if (handle !== '') target.handle = handle
}

/** Somme des longueurs de chaînes d'une ligne (budget RESULT_LIST_MAX_CHARS). */
export function resultItemChars(item: ModuleResultItem): number {
  let total = item.id.length + item.type.length + item.title.length + item.site.length + item.url.length
  for (const extra of item.extras ?? []) total += extra.label.length + extra.value.length
  for (const child of item.children ?? []) total += child.type.length + child.title.length
  if (item.from) total += item.from.length
  for (const parent of item.parents ?? []) total += parent.length
  for (const key of RESULT_PREVIEW_KEYS) total += item[key]?.length ?? 0
  return total
}

/**
 * Assainit une ligne (null = inexploitable). Le type de la ligne est TOUJOURS celui de
 * la liste. Résultat gelé.
 */
export function sanitizeResultItem(raw: unknown, listType: string): ModuleResultItem | null {
  if (!isRecord(raw)) return null
  const id = own(raw, 'id')
  if (typeof id !== 'string' || !ITEM_ID_RE.test(id)) return null
  const title = own(raw, 'title')
  if (typeof title !== 'string' || title.trim() === '' || title.length > RESULT_TITLE_MAX) return null
  const site = own(raw, 'site')
  const url = own(raw, 'url')
  const item: ModuleResultItem = {
    id,
    type: listType,
    title,
    site: typeof site === 'string' ? site.slice(0, RESULT_SITE_MAX) : '',
    url: typeof url === 'string' && url.length <= RESULT_URL_MAX && HTTP_RE.test(url) ? url : '',
    confidence: confidenceOf(own(raw, 'confidence'))
  }
  const extras = sanitizeExtras(own(raw, 'extras'))
  if (extras.length > 0) item.extras = Object.freeze(extras) as Array<{ label: string; value: string }>
  const children = sanitizeChildren(own(raw, 'children'))
  if (children.length > 0) item.children = Object.freeze(children) as ModuleResultChild[]
  const eventDate = own(raw, 'eventDate')
  if (typeof eventDate === 'number' && Number.isFinite(eventDate) && Math.abs(eventDate) <= EVENT_MS_MAX) {
    item.eventDate = eventDate
  }
  const from = shortId(own(raw, 'from'))
  if (from !== null) item.from = from
  const parents = sanitizeParents(own(raw, 'parents'), from)
  if (parents.length > 0) item.parents = Object.freeze(parents) as string[]
  const status = resultStatusOf(own(raw, 'status'))
  if (status !== null) item.status = status
  applyResultPreview(item, (key) => own(raw, key))
  return Object.freeze(item)
}

/**
 * Assainit une liste lue du document, d'un `.trace` ou du presse-papiers. null = liste
 * illisible : la fiche s'affiche alors comme une entité ordinaire, rien n'est détruit.
 * Le résultat (liste, tableau `items`, chaque ligne) est GELÉ : il est partagé par le
 * cache de lecture entre toutes les lectures du document.
 */
export function sanitizeResultList(raw: unknown): ModuleResultList | null {
  if (!isRecord(raw)) return null
  if (own(raw, 'v') !== 1) return null
  const slug = own(raw, 'slug')
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return null
  const seedId = shortId(own(raw, 'seedId'))
  if (seedId === null) return null
  const type = normalizeEntityType(own(raw, 'type'))
  const rawTool = own(raw, 'tool')
  const tool = typeof rawTool === 'string' && rawTool.trim() !== '' ? rawTool.slice(0, RESULT_TOOL_MAX) : slug
  const rawAutoTitle = own(raw, 'autoTitle')
  const autoTitle = typeof rawAutoTitle === 'string' ? rawAutoTitle.slice(0, AUTO_TITLE_MAX) : ''

  const items: ModuleResultItem[] = []
  const seen = new Set<string>()
  let chars = 0
  const rawItems = own(raw, 'items')
  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (items.length >= RESULT_LIST_MAX_ITEMS) break
      const item = sanitizeResultItem(entry, type)
      if (!item || seen.has(item.id)) continue
      const size = resultItemChars(item)
      if (chars + size > RESULT_LIST_MAX_CHARS) break
      chars += size
      seen.add(item.id)
      items.push(item)
    }
  }
  const rawUpdatedAt = own(raw, 'updatedAt')
  const list: ModuleResultList = {
    v: 1 as const,
    slug,
    tool,
    seedId,
    type,
    autoTitle,
    items: Object.freeze(items) as ModuleResultItem[],
    truncated: countOf(own(raw, 'truncated')),
    dropped: countOf(own(raw, 'dropped')),
    partial: own(raw, 'partial') === true,
    updatedAt: typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt) ? rawUpdatedAt : 0
  }
  // v2.0 — ligne de synthèse de la dernière recherche (absente des listes plus anciennes).
  const summary = lightPreviewText(own(raw, 'summary'), RESULT_SUMMARY_MAX)
  if (summary !== '') list.summary = summary
  return Object.freeze(list)
}

function cloneItem(item: ModuleResultItem): ModuleResultItem {
  const copy: ModuleResultItem = {
    id: item.id,
    type: item.type,
    title: item.title,
    site: item.site,
    url: item.url,
    confidence: item.confidence
  }
  if (item.extras && item.extras.length > 0) {
    copy.extras = item.extras.map((extra) => ({ label: extra.label, value: extra.value }))
  }
  if (item.children && item.children.length > 0) {
    copy.children = item.children.map((child) => ({
      type: child.type,
      title: child.title,
      confidence: child.confidence
    }))
  }
  if (item.eventDate !== undefined) copy.eventDate = item.eventDate
  if (item.from !== undefined) copy.from = item.from
  if (item.parents && item.parents.length > 0) copy.parents = [...item.parents]
  if (item.status !== undefined) copy.status = item.status
  for (const key of RESULT_PREVIEW_KEYS) {
    const value = item[key]
    if (value !== undefined) copy[key] = value
  }
  return copy
}

/** Copie profonde, NON gelée (point de départ de toute modification). */
export function cloneResultList(list: ModuleResultList): ModuleResultList {
  const copy: ModuleResultList = {
    v: 1,
    slug: list.slug,
    tool: list.tool,
    seedId: list.seedId,
    type: list.type,
    autoTitle: list.autoTitle,
    items: list.items.map(cloneItem),
    truncated: list.truncated,
    dropped: list.dropped,
    partial: list.partial,
    updatedAt: list.updatedAt
  }
  if (list.summary !== undefined) copy.summary = list.summary
  return copy
}

/**
 * v2.0 — hashes DISTINCTS des photos de profil d'une liste (photo carrée puis photo large
 * de chaque ligne, dans l'ordre des lignes) : fichiers que l'export `.trace` et la copie
 * embarquent avec la fiche.
 */
export function resultListFileRefs(list: Pick<ModuleResultList, 'items'>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list.items) {
    for (const hash of [item.avatarHash, item.bannerHash]) {
      if (hash === undefined || seen.has(hash)) continue
      seen.add(hash)
      out.push(hash)
    }
  }
  return out
}

/** Hauteurs (px) des parties d'une fiche de résultats (components/modules/results/ResultsCardBody). */
const CARD_PART = {
  head: 56,
  padding: 16,
  tags: 26,
  /** Bouton « Ouvrir les résultats » (38) + espacement (14). */
  button: 52,
  onBoard: 24,
  photos: 44,
  statuses: 36,
  /** Marge de la zone « catégories » ou « aperçu des lignes ». */
  listGap: 14,
  categoryRow: 19,
  previewRow: 18
} as const
/** Barres de catégories montrées au plus ; lignes d'aperçu montrées au plus (sans catégories). */
const CARD_MAX_CATEGORIES = 5
const CARD_MAX_PREVIEW_ROWS = 3

/**
 * v2.0 — hauteur estimée (px) d'une fiche de résultats d'après sa liste : en-tête,
 * étiquette, bouton, ligne « sur le tableau », puis, selon les données, la bande de photos,
 * les badges d'état, et les barres de catégories (5 au plus) ou, sans catégorie, l'aperçu
 * de trois lignes + « autres ». Jamais moins que RESULTS_CARD_HEIGHT. Le rendu de la fiche
 * ne doit pas dépasser cette estimation (placement, rangement).
 */
export function resultsCardHeight(list: Pick<ModuleResultList, 'items'>): number {
  let photos = false
  let statuses = false
  const categories = new Set<string>()
  let uncategorized = false
  for (const item of list.items) {
    if (item.avatarHash !== undefined || item.bannerHash !== undefined) photos = true
    if (item.status === 'confirmed' || item.status === 'doubtful' || item.status === 'unchecked') statuses = true
    if (item.category) categories.add(item.category)
    else uncategorized = true
  }
  // Les lignes sans catégorie forment la barre « Autre » dès qu'une catégorie existe.
  const categoryCount = categories.size > 0 ? categories.size + (uncategorized ? 1 : 0) : 0
  const items = list.items.length
  let height = CARD_PART.head + CARD_PART.padding + CARD_PART.tags + CARD_PART.button + CARD_PART.onBoard
  if (photos) height += CARD_PART.photos
  if (statuses) height += CARD_PART.statuses
  height +=
    categoryCount > 0
      ? CARD_PART.listGap + CARD_PART.categoryRow * Math.min(CARD_MAX_CATEGORIES, categoryCount)
      : CARD_PART.listGap +
        CARD_PART.previewRow * Math.min(CARD_MAX_PREVIEW_ROWS, items) +
        (items > CARD_MAX_PREVIEW_ROWS ? CARD_PART.previewRow : 0)
  return Math.max(RESULTS_CARD_HEIGHT, height)
}

/**
 * Valeur JSON STRICTE à écrire dans le document (objets NEUFS, champs optionnels
 * absents omis, aucun `undefined`) : l'objet stocké par Yjs n'est jamais celui, gelé et
 * partagé, d'un nœud lu.
 */
export function resultListToJson(list: ModuleResultList): Record<string, unknown> {
  const copy = cloneResultList(list)
  return { ...copy, items: copy.items.map((item) => ({ ...item })) }
}
