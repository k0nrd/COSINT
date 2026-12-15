/**
 * Rangement automatique (§2.8) — tranches de temps des deux modes par date, en heure LOCALE du
 * poste qui range :
 * - « Par date de mise sur le tableau » (`added`, champ `createdAt`) : jour, semaine (du lundi)
 *   ou mois ;
 * - T-0019, « Par date de l'événement » (`event`, champ `eventStart`) : les mêmes, plus l'année,
 *   que seul « Auto » choisit (au-delà de 12 mois distincts).
 *
 * Module PUR : aucune lecture de l'horloge (`Date.now()`), seulement les dates des éléments.
 * `lib/timeline.ts` `chooseTickStepDays` n'est pas réutilisé : il choisit un pas de
 * graduation en pixels ; ici il faut des unités calendaires et des tranches non vides.
 *
 * Champ `added` : règles INCHANGÉES (createdAt ≤ 0, non fini ou hors calendrier = date inconnue ;
 * `bucketKey` et `BucketPlan` sans changement). Champ `event` : `eventStart` fini, |v| ≤ 8,64e15
 * et Date valide ; 0 et les valeurs négatives (avant 1970) sont des dates valides. Les débuts de
 * tranche sont construits par `setFullYear` (et non `new Date(a, m, j)`, qui envoie les années
 * 0 à 99 en 1900 à 1999 ; même résultat pour toute année ≥ 100) ; un début invalide (aux bornes
 * du calendrier) range l'élément dans « Sans date ».
 */
import type { ArrangeItem, BucketUnit, LayoutBlock, TimeBucket } from './types'
import { createdAtKey, titleKey } from './families'
import { columnBlock } from './blocks'

/** Au-delà de ce nombre de tranches distinctes, « Auto » passe à l'unité suivante. */
export const AUTO_MAX_COLUMNS = 12
/** Hauteur minimale (en éléments) d'une sous-colonne. */
export const MIN_ROWS_PER_COLUMN = 8
/** Clé de la colonne « date inconnue » du mode `added` (toujours la dernière). */
export const UNKNOWN_BUCKET = 'unknown'
/** T-0019 : clé de la colonne « Sans date » du mode `event` (toujours la dernière). */
export const UNDATED_BUCKET = 'undated'
/** Borne des dates d'événement (même borne que lib/timeline.ts et sync/model.ts). */
export const MAX_EVENT_MS = 8.64e15

/** Champ de date d'un mode par date (T-0019). */
export type DateField = 'added' | 'event'

/** Unités qu'une préférence peut imposer (jamais 'year'). */
const PREF_UNITS: readonly BucketUnit[] = ['day', 'week', 'month']
/** Unités d'un plan. */
const UNITS: readonly BucketUnit[] = ['day', 'week', 'month', 'year']
/** Paliers de « Auto » : l'année seulement en mode `event`. */
const AUTO_STEPS: Readonly<Record<DateField, readonly BucketUnit[]>> = {
  added: ['day', 'week', 'month'],
  event: ['day', 'week', 'month', 'year']
}

function fieldOf(field: unknown): DateField {
  return field === 'event' ? 'event' : 'added'
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** Année sur 4 chiffres au moins, signée si négative ('-0044') ; inchangée pour une année ≥ 0. */
function yearKey(year: number): string {
  return year < 0 ? `-${pad(-year, 4)}` : pad(year, 4)
}

function dayKey(date: Date): string {
  return `${yearKey(date.getFullYear())}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`
}

/** Date locale valide de `createdAt`, ou null (date inconnue). */
function localDate(createdAt: number): Date | null {
  if (createdAtKey(createdAt) === Infinity) return null
  const date = new Date(createdAt)
  return Number.isNaN(date.getTime()) ? null : date
}

/** T-0019 : date valide d'un début d'événement, ou null (« sans date »). 0 et négatif permis. */
function eventDate(value: unknown): Date | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_EVENT_MS) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Date locale d'un élément selon le champ, ou null. */
function itemDate(item: ArrangeItem, field: DateField): Date | null {
  return field === 'event' ? eventDate(item.eventStart) : localDate(item.createdAt)
}

/** T-0019 : l'élément a-t-il une date d'événement valide (§2.2 de la spec du lot C) ? */
export function hasEventDate(item: Pick<ArrangeItem, 'eventStart'> | null | undefined): boolean {
  return !!item && eventDate(item.eventStart) !== null
}

/**
 * Minuit local du jour (année, mois, jour), débordements permis comme `new Date(a, m, j)`, mais
 * sans le passage des années 0 à 99 en 1900 à 1999. Partir d'une date invalide fait prendre
 * l'heure 00:00:00.000 (ECMA-262, `setFullYear` sur NaN) : même instant que `new Date(a, m, j)`
 * pour toute année ≥ 100 ; `setHours(0, 0, 0, 0)` ne change alors plus rien.
 */
function localMidnight(year: number, month: number, day: number): Date {
  const date = new Date(Number.NaN)
  date.setFullYear(year, month, day)
  date.setHours(0, 0, 0, 0)
  return date
}

/** Début (heure locale) de la tranche qui contient `date`. */
function bucketStart(date: Date, unit: BucketUnit): Date {
  const year = date.getFullYear()
  if (unit === 'year') return localMidnight(year, 0, 1)
  if (unit === 'month') return localMidnight(year, date.getMonth(), 1)
  if (unit === 'week') {
    const weekday = (date.getDay() + 6) % 7 // lundi = 0
    return localMidnight(year, date.getMonth(), date.getDate() - weekday)
  }
  return localMidnight(year, date.getMonth(), date.getDate())
}

function keyOfStart(start: Date, unit: BucketUnit): string {
  if (unit === 'year') return yearKey(start.getFullYear())
  if (unit === 'month') return `${yearKey(start.getFullYear())}-${pad(start.getMonth() + 1, 2)}`
  return dayKey(start)
}

/** Tranche d'un élément (clé, début en ms), ou null : sans date, ou début hors calendrier. */
function bucketOf(item: ArrangeItem, unit: BucketUnit, field: DateField): { key: string; start: number } | null {
  const date = itemDate(item, field)
  if (!date) return null
  const start = bucketStart(date, unit)
  const time = start.getTime()
  if (Number.isNaN(time)) return null
  return { key: keyOfStart(start, unit), start: time }
}

/**
 * Clé de tranche : jour 'AAAA-MM-JJ', semaine = lundi 'AAAA-MM-JJ', mois 'AAAA-MM', année 'AAAA'
 * (dates locales). null = date inconnue (createdAt ≤ 0, non fini ou hors calendrier).
 */
export function bucketKey(createdAt: number, unit: BucketUnit): string | null {
  const date = localDate(createdAt)
  if (!date) return null
  return keyOfStart(bucketStart(date, unit), unit)
}

/**
 * T-0019 : clé de tranche d'un élément selon le champ (`added` : comme `bucketKey(createdAt)` ;
 * `event` : `eventStart`, 0 et négatif compris). null = colonne « inconnue » / « Sans date ».
 */
export function itemBucketKey(item: ArrangeItem, unit: BucketUnit, field: DateField = 'added'): string | null {
  return bucketOf(item, unit, fieldOf(field))?.key ?? null
}

/** Clés distinctes des éléments datés, avec le début de chaque tranche (tri chronologique). */
function distinctBuckets(items: ArrangeItem[], unit: BucketUnit, field: DateField): Map<string, number> {
  const out = new Map<string, number>()
  for (const item of items) {
    const bucket = bucketOf(item, unit, field)
    if (!bucket) continue
    if (!out.has(bucket.key)) out.set(bucket.key, bucket.start)
  }
  return out
}

function isPrefUnit(value: unknown): value is BucketUnit {
  return typeof value === 'string' && (PREF_UNITS as readonly string[]).includes(value)
}

function isUnit(value: unknown): value is BucketUnit {
  return typeof value === 'string' && (UNITS as readonly string[]).includes(value)
}

/**
 * Unité de tranche : la préférence si elle n'est pas « auto » (jour, semaine ou mois, pour les
 * deux modes) ; sinon jour si au plus 12 jours distincts, puis semaine si au plus 12 semaines,
 * sinon mois — et, en mode `event` seulement, mois si au plus 12 mois, sinon année. Aucun
 * élément daté → jour.
 */
export function chooseBucketUnit(items: ArrangeItem[], pref: TimeBucket, field: DateField = 'added'): BucketUnit {
  if (isPrefUnit(pref)) return pref
  const f = fieldOf(field)
  const steps = AUTO_STEPS[f]
  for (let i = 0; i < steps.length - 1; i++) {
    if (distinctBuckets(items, steps[i], f).size <= AUTO_MAX_COLUMNS) return steps[i]
  }
  return steps[steps.length - 1]
}

export interface BucketPlan {
  unit: BucketUnit
  /** Tranches non vides, de la plus ancienne à la plus récente (sans « inconnue »). */
  keys: string[]
  /** Au moins un élément de date inconnue (colonne en dernier). */
  unknown: boolean
  /** Éléments au plus par sous-colonne : max(8, ⌈√(taille de la plus grosse tranche)⌉). */
  rowsMax: number
}

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Plan des tranches, calculé sur TOUTE la portée (avant le partage par zones). `field` : champ de
 * date (défaut `added`) ; la colonne « inconnue » / « Sans date » compte dans `rowsMax`.
 */
export function planBuckets(items: ArrangeItem[], pref: TimeBucket, field: DateField = 'added'): BucketPlan {
  const f = fieldOf(field)
  const unit = chooseBucketUnit(items, pref, f)
  const starts = distinctBuckets(items, unit, f)
  const keys = [...starts.keys()].sort((a, b) => cmp(starts.get(a)!, starts.get(b)!) || cmp(a, b))
  const sizes = new Map<string, number>()
  let unknownCount = 0
  for (const item of items) {
    const key = bucketOf(item, unit, f)?.key ?? null
    if (key === null) unknownCount += 1
    else sizes.set(key, (sizes.get(key) ?? 0) + 1)
  }
  let largest = unknownCount
  for (const size of sizes.values()) largest = Math.max(largest, size)
  return { unit, keys, unknown: unknownCount > 0, rowsMax: Math.max(MIN_ROWS_PER_COLUMN, Math.ceil(Math.sqrt(largest))) }
}

/** Ordre du mode `added` (et de la colonne « Sans date » du mode `event`) : (createdAtKey, titleKey, id). */
function compareAdded(a: ArrangeItem, b: ArrangeItem): number {
  return cmp(createdAtKey(a.createdAt), createdAtKey(b.createdAt)) || cmp(titleKey(a.title), titleKey(b.title)) || cmp(a.id, b.id)
}

/** Fin de la datation pour départager : `eventEnd` s'il est fini, sinon le début. */
function eventEndKey(item: ArrangeItem): number {
  const end = item.eventEnd
  return typeof end === 'number' && Number.isFinite(end) ? end : (item.eventStart as number)
}

/**
 * Ordre d'une colonne datée du mode `event` : (eventStart, eventEnd ?? eventStart, titleKey, id),
 * par comparaison, sans soustraction (les éléments d'une colonne datée ont un `eventStart` valide).
 */
function compareEvent(a: ArrangeItem, b: ArrangeItem): number {
  return (
    cmp(a.eventStart as number, b.eventStart as number) ||
    cmp(eventEndKey(a), eventEndKey(b)) ||
    cmp(titleKey(a.title), titleKey(b.title)) ||
    cmp(a.id, b.id)
  )
}

/**
 * Une colonne par tranche non vide parmi `items` (§2.8), dans l'ordre chronologique,
 * « inconnue » en dernier ; clés de bloc 'added:<clé>' et 'added:unknown', ou (T-0019, champ
 * `event`) 'event:<clé>' et 'event:undated'. L'unité et la hauteur des sous-colonnes viennent du
 * plan (commun à toutes les partitions).
 */
export function dateBlocks(items: ArrangeItem[], plan: BucketPlan, grid: number, field: DateField = 'added'): LayoutBlock[] {
  const f = fieldOf(field)
  const unit = isUnit(plan.unit) ? plan.unit : 'day'
  const buckets = new Map<string, { start: number; items: ArrangeItem[] }>()
  const unknownItems: ArrangeItem[] = []
  for (const item of items) {
    const found = bucketOf(item, unit, f)
    if (!found) {
      unknownItems.push(item)
      continue
    }
    const bucket = buckets.get(found.key)
    if (bucket) bucket.items.push(item)
    else buckets.set(found.key, { start: found.start, items: [item] })
  }
  const keys = [...buckets.keys()].sort((a, b) => cmp(buckets.get(a)!.start, buckets.get(b)!.start) || cmp(a, b))
  const inColumn = f === 'event' ? compareEvent : compareAdded
  const blocks: LayoutBlock[] = []
  for (const key of keys) {
    const list = [...buckets.get(key)!.items].sort(inColumn)
    blocks.push(columnBlock(`${f}:${key}`, list, plan.rowsMax, grid))
  }
  if (unknownItems.length > 0) {
    const unknownKey = f === 'event' ? UNDATED_BUCKET : UNKNOWN_BUCKET
    blocks.push(columnBlock(`${f}:${unknownKey}`, [...unknownItems].sort(compareAdded), plan.rowsMax, grid))
  }
  return blocks
}
