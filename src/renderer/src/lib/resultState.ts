/**
 * v2.0 — état d'un résultat de recherche tel que l'interface le montre : « Confirmé » ou
 * « À vérifier », jamais un pourcentage de confiance (la confiance reste dans les données,
 * pour le tri seulement).
 *
 *  - `resultBadgeOf` : verdict de la contre-vérification d'une ligne → badge (ou aucun) ;
 *  - `stateFieldBadge` : badge d'un champ « État » d'une fiche — ou d'un ancien champ
 *    « Vérification : Confirmé / Douteux / Non vérifié », reconnu dans toutes les langues ;
 *  - `categoryLabel` : libellé traduit d'une catégorie de site (clé WhatsMyName).
 *
 * Module PUR (ni DOM ni Yjs) → testable sous Node (tests/resultState.test.ts).
 */
import type { EntityField } from '@/types'
import { allTranslations, t, type MessageKey } from '@/i18n'

/** Badge d'un résultat : confirmé par la deuxième vérification, ou à vérifier à la main. */
export type ResultBadge = 'confirmed' | 'toCheck'

/** 'confirmed' → 'confirmed' ; 'doubtful' | 'unchecked' → 'toCheck' ; tout le reste (absent, inconnu) → null (aucun badge). */
export function resultBadgeOf(status: unknown): ResultBadge | null {
  if (status === 'confirmed') return 'confirmed'
  if (status === 'doubtful' || status === 'unchecked') return 'toCheck'
  return null
}

/** Texte du badge (« Confirmé » / « À vérifier »), dans la langue courante. */
export function resultBadgeLabel(badge: ResultBadge): string {
  return t(badge === 'confirmed' ? 'modules.results.state.confirmed' : 'modules.results.state.toCheck')
}

/** Explication du badge (infobulle), dans la langue courante. */
export function resultBadgeHint(badge: ResultBadge): string {
  return t(badge === 'confirmed' ? 'modules.results.stateHint.confirmed' : 'modules.results.stateHint.toCheck')
}

function translationsOf(keys: readonly MessageKey[]): ReadonlySet<string> {
  return new Set(keys.flatMap((key) => allTranslations(key)))
}

/* Jeux calculés à la demande puis gardés : les dictionnaires sont figés à l'exécution. */
let stateLabels: ReadonlySet<string> | null = null
let confirmedValues: ReadonlySet<string> | null = null
let toCheckValues: ReadonlySet<string> | null = null

/**
 * Badge d'un champ de fiche, ou null. Le champ doit être un champ texte dont le libellé
 * est « État » ou l'ancien « Vérification » (toutes langues) ; sa valeur « Confirmé »
 * (nouvelle ou ancienne, toutes langues) donne 'confirmed' ; « À vérifier », l'ancien
 * « Douteux » ou l'ancien « Non vérifié » (toutes langues) donnent 'toCheck'. Libellé et
 * valeur sont comparés sans les espaces de bord. Toute autre valeur → null.
 */
export function stateFieldBadge(field: Pick<EntityField, 'label' | 'kind' | 'value'>): ResultBadge | null {
  if (field.kind !== 'text' || typeof field.label !== 'string' || typeof field.value !== 'string') return null
  stateLabels ??= translationsOf(['modules.field.state', 'modules.field.verification'])
  if (!stateLabels.has(field.label.trim())) return null
  confirmedValues ??= translationsOf(['modules.results.state.confirmed', 'modules.results.status.confirmed'])
  toCheckValues ??= translationsOf([
    'modules.results.state.toCheck',
    'modules.results.status.doubtful',
    'modules.results.status.unchecked'
  ])
  const value = field.value.trim()
  if (confirmedValues.has(value)) return 'confirmed'
  if (toCheckValues.has(value)) return 'toCheck'
  return null
}

/** Les 15 catégories WhatsMyName des sites interrogés par `username_sites`, avec un libellé traduit. */
export const RESULT_CATEGORY_KEYS: readonly string[] = [
  'social',
  'tech',
  'coding',
  'gaming',
  'hobby',
  'music',
  'misc',
  'finance',
  'images',
  'art',
  'business',
  'news',
  'shopping',
  'blog',
  'video'
]

const CATEGORY_KEY_SET: ReadonlySet<string> = new Set(RESULT_CATEGORY_KEYS)

/**
 * Libellé d'une catégorie : clé connue → libellé traduit ; « other » ou clé vide / absente
 * → « Autre » ; autre clé non vide → la clé, première lettre en majuscule.
 */
export function categoryLabel(key: string | undefined): string {
  const value = typeof key === 'string' ? key.trim() : ''
  if (value === '' || value === 'other') return t('modules.results.category.other')
  if (CATEGORY_KEY_SET.has(value)) return t(`modules.results.category.${value}` as MessageKey)
  const [first = '', ...rest] = Array.from(value)
  return first.toUpperCase() + rest.join('')
}
