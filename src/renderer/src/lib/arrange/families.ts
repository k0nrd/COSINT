/**
 * Rangement automatique (§1.7, §2.2, §2.7) — familles d'éléments et rangs stables.
 *
 * Module PUR : aucune lecture de position, d'horloge ni de hasard. Le rang d'un
 * élément ne dépend que de sa famille, de son type, de sa date d'ajout, de son titre
 * et de son id ; il ne dépend pas de l'ordre des tableaux d'entrée.
 */
import type { NodeKind } from '@/types'
import { TAXONOMY_TYPES, taxonomyType, type CategoryId } from '@/lib/taxonomy'
import { detectPreviewKind, fileExtension, normalizeMime } from '@/lib/filePreview'
import type { ArrangeItem } from './types'

export type FamilyId = 'entity' | 'source' | 'note' | 'web' | 'code' | 'file'
export type FileFamily = 'pdf' | 'image' | 'office' | 'text' | 'code' | 'audio' | 'video' | 'other'

export interface FamilyInfo {
  family: FamilyId
  /** 0..5 (§1.7). */
  familyRank: number
  /** Catégorie d'entité 0..8, sous-famille de fichier 0..7, sinon 0. */
  subRank: number
  /** §2.2. */
  typeOrder: number
  /** 'entity:<entityType>' | 'source' | 'note' | 'web' | 'code' | 'file:<FileFamily>' */
  groupKey: string
}

/** Grande famille de chaque genre de nœud (les zones n'en ont pas : elles ne bougent jamais). */
export const FAMILY_OF_KIND: Readonly<Record<Exclude<NodeKind, 'group'>, FamilyId>> = Object.freeze({
  entity: 'entity',
  source: 'source',
  text: 'note',
  timestamped: 'note',
  link: 'web',
  code: 'code',
  file: 'file',
  image: 'file'
})

const FAMILY_RANK: Readonly<Record<FamilyId, number>> = {
  entity: 0,
  source: 1,
  note: 2,
  web: 3,
  code: 4,
  file: 5
}

/** Catégories d'entités, dans l'ordre d'affichage (les types personnalisés viennent après : 8). */
export const ENTITY_CATEGORY_ORDER: readonly CategoryId[] = Object.freeze([
  'generic',
  'internet',
  'business',
  'location',
  'group',
  'crypto',
  'hardware',
  'forensics'
] as CategoryId[])

/** Types d'entités placés en tête de la catégorie Générique, dans cet ordre (§1.7). */
export const ENTITY_TYPE_PRIORITY: readonly string[] = Object.freeze([
  'person',
  'username',
  'alias',
  'user_id',
  'email_address',
  'phone_number'
])

/** Sous-familles de « Fichiers et images », dans l'ordre. */
export const FILE_FAMILY_ORDER: readonly FileFamily[] = Object.freeze([
  'pdf',
  'image',
  'office',
  'text',
  'code',
  'audio',
  'video',
  'other'
] as FileFamily[])

const CUSTOM_PREFIX = 'custom:'
/** Sous-rang des types personnalisés (après les 8 catégories connues). */
const CUSTOM_CATEGORY_RANK = ENTITY_CATEGORY_ORDER.length
/** typeOrder d'un id inconnu (après les types connus de Générique). */
const UNKNOWN_TYPE_ORDER = 999_999
/** typeOrder d'un type personnalisé. */
const CUSTOM_TYPE_ORDER = 1_000_000
/** Type d'une entité sans type (même repli que `normalizeEntityType`). */
const DEFAULT_ENTITY_TYPE = 'generic_other'

const CATEGORY_RANK = new Map<CategoryId, number>(ENTITY_CATEGORY_ORDER.map((id, index) => [id, index]))
const PRIORITY_INDEX = new Map<string, number>(ENTITY_TYPE_PRIORITY.map((id, index) => [id, index]))
const TAXONOMY_INDEX = new Map<string, number>(TAXONOMY_TYPES.map((type, index) => [type.id, index]))
const FILE_FAMILY_RANK = new Map<FileFamily, number>(FILE_FAMILY_ORDER.map((id, index) => [id, index]))

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Repli quand l'APERÇU ne sait pas lire le fichier (`detectPreviewKind` = 'none') : la
 * famille suit alors la NATURE du fichier (§0.1 « par famille (personnes, PDF, images,
 * audio…) »). Une photo HEIC d'iPhone, un scan TIFF ou un RAW restent des images même
 * sans aperçu (la carte affiche déjà l'icône image pour tout MIME image/*) ; un .mkv ou
 * un .avi sans MIME reste une vidéo. Pas « raw » (ambigu : données brutes) ; « ts » est
 * déjà pris par le code avant ce repli.
 */
const IMAGE_FALLBACK_EXTENSIONS: ReadonlySet<string> = new Set(['heic', 'heif', 'tif', 'tiff', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'rw2', 'psd', 'jxl', 'jp2'])
const VIDEO_FALLBACK_EXTENSIONS: ReadonlySet<string> = new Set(['mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', '3g2', 'mts', 'm2ts', 'vob'])
const AUDIO_FALLBACK_EXTENSIONS: ReadonlySet<string> = new Set(['aif', 'aiff', 'wma', 'amr', 'mid', 'midi', 'ape', 'alac'])

/**
 * kind 'image' → 'image' ; kind 'file' → detectPreviewKind(mime, title) ; si l'aperçu
 * rend 'none' : MIME image/* ou extension photo connue → 'image', extension vidéo ou audio
 * connue → 'video' / 'audio', sinon 'other'.
 */
export function fileFamilyOf(kind: 'file' | 'image', mime: string, title: string): FileFamily {
  if (kind === 'image') return 'image'
  const type = typeof mime === 'string' ? mime : ''
  const name = typeof title === 'string' ? title : ''
  const preview = detectPreviewKind(type, name)
  switch (preview) {
    case 'pdf':
    case 'image':
    case 'office':
    case 'text':
    case 'code':
    case 'audio':
    case 'video':
      return preview
    default: {
      const ext = fileExtension(name)
      if (normalizeMime(type).startsWith('image/') || IMAGE_FALLBACK_EXTENSIONS.has(ext)) return 'image'
      if (VIDEO_FALLBACK_EXTENSIONS.has(ext)) return 'video'
      if (AUDIO_FALLBACK_EXTENSIONS.has(ext)) return 'audio'
      return 'other'
    }
  }
}

function entityFamily(rawType: string | undefined): FamilyInfo {
  const entityType = typeof rawType === 'string' && rawType !== '' ? rawType : DEFAULT_ENTITY_TYPE
  const groupKey = `entity:${entityType}`
  if (entityType.startsWith(CUSTOM_PREFIX)) {
    return { family: 'entity', familyRank: 0, subRank: CUSTOM_CATEGORY_RANK, typeOrder: CUSTOM_TYPE_ORDER, groupKey }
  }
  const known = taxonomyType(entityType)
  if (!known) {
    return { family: 'entity', familyRank: 0, subRank: 0, typeOrder: UNKNOWN_TYPE_ORDER, groupKey }
  }
  const priority = PRIORITY_INDEX.get(entityType)
  const typeOrder = priority !== undefined ? priority : 100 + (TAXONOMY_INDEX.get(entityType) ?? 0)
  return {
    family: 'entity',
    familyRank: 0,
    subRank: CATEGORY_RANK.get(known.category) ?? 0,
    typeOrder,
    groupKey
  }
}

/** Famille, sous-rang, ordre de type et groupe d'un élément. Jette pour une zone (`group`). */
export function familyOf(item: Pick<ArrangeItem, 'kind' | 'entityType' | 'mime' | 'title'>): FamilyInfo {
  const kind = item.kind
  if (kind === 'group' || !Object.prototype.hasOwnProperty.call(FAMILY_OF_KIND, kind)) {
    throw new Error(`familyOf : aucune famille pour le genre « ${String(kind)} »`)
  }
  const family = FAMILY_OF_KIND[kind as Exclude<NodeKind, 'group'>]
  const familyRank = FAMILY_RANK[family]
  switch (family) {
    case 'entity':
      return entityFamily(item.entityType)
    case 'file': {
      const sub = fileFamilyOf(kind as 'file' | 'image', item.mime ?? '', item.title ?? '')
      return { family, familyRank, subRank: FILE_FAMILY_RANK.get(sub) ?? 0, typeOrder: 0, groupKey: `file:${sub}` }
    }
    default:
      return { family, familyRank, subRank: 0, typeOrder: 0, groupKey: family }
  }
}

/** createdAt fini et > 0 → createdAt ; sinon +Infinity (date inconnue en dernier). */
export function createdAtKey(createdAt: number): number {
  return typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Infinity
}

/** Clé de titre : NFC + minuscules (pas de localeCompare : il dépend d'ICU). */
export function titleKey(title: string): string {
  return (typeof title === 'string' ? title : '').normalize('NFC').toLowerCase()
}

/** Tuple de tri d'un élément (§2.2). */
interface RankKey {
  familyRank: number
  subRank: number
  typeOrder: number
  groupKey: string
  createdAt: number
  title: string
  id: string
}

function rankKeyOf(item: ArrangeItem): RankKey {
  const info = familyOf(item)
  return {
    familyRank: info.familyRank,
    subRank: info.subRank,
    typeOrder: info.typeOrder,
    groupKey: info.groupKey,
    createdAt: createdAtKey(item.createdAt),
    title: titleKey(item.title),
    id: item.id
  }
}

/** Comparaison champ par champ, SANS soustraction (Infinity − Infinity = NaN). */
function compareRankKeys(a: RankKey, b: RankKey): number {
  return (
    cmp(a.familyRank, b.familyRank) ||
    cmp(a.subRank, b.subRank) ||
    cmp(a.typeOrder, b.typeOrder) ||
    cmp(a.groupKey, b.groupKey) ||
    cmp(a.createdAt, b.createdAt) ||
    cmp(a.title, b.title) ||
    cmp(a.id, b.id)
  )
}

/**
 * Rang total et stable (§2.2) : 0 = d'abord. Ids en double : la première occurrence
 * compte. Le résultat ne dépend pas de l'ordre des éléments en entrée.
 */
export function stableRank(items: ArrangeItem[]): Map<string, number> {
  const keys: RankKey[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    seen.add(item.id)
    keys.push(rankKeyOf(item))
  }
  keys.sort(compareRankKeys)
  const rank = new Map<string, number>()
  keys.forEach((key, index) => rank.set(key.id, index))
  return rank
}

/** Comparateur par rang (éléments sans rang : après, par id). */
function byRank(rank: ReadonlyMap<string, number>): (a: ArrangeItem, b: ArrangeItem) => number {
  return (a, b) => {
    const ra = rank.get(a.id)
    const rb = rank.get(b.id)
    if (ra !== undefined && rb !== undefined) return cmp(ra, rb) || cmp(a.id, b.id)
    if (ra !== undefined) return -1
    if (rb !== undefined) return 1
    return cmp(a.id, b.id)
  }
}

/**
 * Fiches de résultats rattachées à leur élément de départ dans CET appel (§1.7, §2.7) :
 * fiche → départ. Une fiche est rattachée si son `resultsSeedId` désigne un autre
 * élément de l'appel. Un cycle (fiche A partie de B, B partie de A) est rompu en
 * détachant son membre de plus petit rang, qui reste alors à sa place de rang.
 */
export function resultCardSeeds(items: ArrangeItem[], rank: ReadonlyMap<string, number>): Map<string, string> {
  const ids = new Set<string>()
  for (const item of items) if (item && typeof item.id === 'string') ids.add(item.id)
  const seedOf = new Map<string, string>()
  for (const item of items) {
    if (!item || seedOf.has(item.id)) continue
    const seed = item.resultsSeedId
    if (typeof seed === 'string' && seed !== item.id && ids.has(seed)) seedOf.set(item.id, seed)
  }
  const rankOf = (id: string): number => rank.get(id) ?? Infinity
  // Rupture des cycles (rares : fiches de résultats partant l'une de l'autre).
  const settled = new Set<string>()
  const ordered = [...seedOf.keys()].sort(cmp)
  for (const start of ordered) {
    const path: string[] = []
    const onPath = new Set<string>()
    let current: string | undefined = start
    while (current !== undefined && !settled.has(current) && !onPath.has(current)) {
      path.push(current)
      onPath.add(current)
      current = seedOf.get(current)
    }
    if (current !== undefined && onPath.has(current)) {
      const cycle = path.slice(path.indexOf(current))
      let breaker = cycle[0]
      for (const id of cycle) {
        const r = rankOf(id)
        const rb = rankOf(breaker)
        if (r < rb || (r === rb && id < breaker)) breaker = id
      }
      seedOf.delete(breaker)
    }
    for (const id of path) settled.add(id)
  }
  return seedOf
}

/**
 * Ordre d'un appel groupBlocks / gridBlock (§2.7) : par rang, puis chaque fiche de
 * résultats dont le départ est dans l'appel est réinsérée juste après lui (plusieurs
 * fiches d'un même départ : par rang). Rend toujours autant d'éléments qu'il en reçoit.
 */
export function orderWithResultCards(items: ArrangeItem[], rank: ReadonlyMap<string, number>): ArrangeItem[] {
  const list = items.filter((item) => item && typeof item.id === 'string')
  const compare = byRank(rank)
  const seedOf = resultCardSeeds(list, rank)
  const sorted = [...list].sort(compare)
  const cardsOf = new Map<string, ArrangeItem[]>()
  for (const item of sorted) {
    const seed = seedOf.get(item.id)
    if (seed === undefined) continue
    const cards = cardsOf.get(seed)
    if (cards) cards.push(item)
    else cardsOf.set(seed, [item])
  }
  const out: ArrangeItem[] = []
  const emitted = new Set<ArrangeItem>()
  const emit = (item: ArrangeItem): void => {
    if (emitted.has(item)) return
    emitted.add(item)
    out.push(item)
    const cards = cardsOf.get(item.id)
    if (cards) for (const card of cards) emit(card)
  }
  for (const item of sorted) if (!seedOf.has(item.id)) emit(item)
  // Garde-fou : un élément jamais émis (ne devrait pas arriver : les cycles sont rompus).
  if (out.length !== sorted.length) for (const item of sorted) if (!emitted.has(item)) out.push(item)
  return out
}
