import { fr } from './fr'
import { en } from './en'
import { pl } from './pl'

/**
 * i18n : français (langue d'origine), anglais et polonais (§4 v1.8.6).
 *
 * `MessageKey` est dérivé de `fr` : c'est la source de vérité des clés. Chaque autre
 * dictionnaire est typé `Record<MessageKey, string>`, ce qui force la COMPLÉTUDE au
 * build (une clé oubliée casse le typecheck). `t()` retombe malgré tout sur le français
 * si une clé venait à manquer — jamais de clé brute à l'écran.
 *
 * v2.0 — les clés neuves de chaque lot de travail sont dans `parts/<lot>.ts` ; `fr`, `en` et
 * `pl` les étalent en dernière entrée (voir `parts/index.ts`). Elles font donc partie de
 * `MessageKey` comme les autres.
 */
export type MessageKey = keyof typeof fr
export type Locale = 'fr' | 'en' | 'pl'

/** Locales disponibles, dans l'ordre d'affichage (sélecteur de langue). */
export const LOCALES: Locale[] = ['fr', 'en', 'pl']

/** Libellé natif d'une locale (pour le sélecteur de langue). */
export const LOCALE_LABELS: Record<Locale, string> = {
  fr: 'Français',
  en: 'English',
  pl: 'Polski'
}

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { fr, en, pl }

/** Étiquette Intl (BCP-47) de chaque locale — dates et nombres localisés. */
const LOCALE_TAG: Record<Locale, string> = {
  fr: 'fr-FR',
  en: 'en-GB',
  pl: 'pl-PL'
}

let currentLocale: Locale = 'fr'

export function setLocale(locale: Locale): void {
  currentLocale = LOCALES.includes(locale) ? locale : 'fr'
}

export function getLocale(): Locale {
  return currentLocale
}

/** Étiquette Intl de la locale courante (ex. « fr-FR »). */
export function localeTag(): string {
  return LOCALE_TAG[currentLocale]
}

/** Traduit une clé, avec interpolation `{param}` (repli français si clé absente). */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let message: string = DICTIONARIES[currentLocale][key] ?? fr[key] ?? key
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      // Fonction de remplacement : une valeur comme « money$$ » ou « a$&b » (pseudo, cible) est
      // reprise telle quelle, sans les motifs spéciaux de String.replaceAll ($$, $&, $', $`).
      const text = String(value)
      message = message.replaceAll(`{${name}}`, () => text)
    }
  }
  return message
}

/** Racine `B` d'une clé « B.suffixe ». */
type BaseOf<K, Suffix extends string> = K extends `${infer B}.${Suffix}` ? B : never

/**
 * v2.0 — racines des clés au pluriel : celles qui existent en `.one`, `.few` ET `.many`
 * (ex. « modules.results.photosCount »).
 */
export type PluralBase = BaseOf<MessageKey, 'one'> & BaseOf<MessageKey, 'few'> & BaseOf<MessageKey, 'many'>

/** Une instance par étiquette de locale (une liste de 500 lignes rend des centaines de `tn`). */
const PLURAL_RULES = new Map<string, Intl.PluralRules>()

function pluralRules(tag: string): Intl.PluralRules {
  let rules = PLURAL_RULES.get(tag)
  if (!rules) {
    rules = new Intl.PluralRules(tag)
    PLURAL_RULES.set(tag, rules)
  }
  return rules
}

/**
 * v2.0 — traduction au pluriel selon les règles CLDR de la locale courante
 * (`Intl.PluralRules`) : catégorie « one » → `.one`, « few » → `.few`, toute autre
 * (« many », « other »…) → `.many`. Le français met 0 et 1 au singulier ; le polonais
 * distingue 2–4, 22–24… (`.few`) de 5–21, 25… (`.many`). `{count}` vaut `count`, sauf si
 * `params` en donne un autre (nombre déjà formaté, par exemple).
 */
export function tn(base: PluralBase, count: number, params?: Record<string, string | number>): string {
  const category = pluralRules(localeTag()).select(count)
  const suffix = category === 'one' ? 'one' : category === 'few' ? 'few' : 'many'
  return t(`${base}.${suffix}` as MessageKey, { count, ...params })
}

/**
 * Texte d'une clé dans CHAQUE langue, sans doublon : pour reconnaître un libellé écrit sur
 * le tableau sous une autre langue de l'interface (un pair en anglais, un changement de
 * langue entre deux recherches).
 */
export function allTranslations(key: MessageKey): string[] {
  return [...new Set(LOCALES.map((locale) => DICTIONARIES[locale][key] ?? fr[key]))]
}

/** Formatte une date/heure selon la locale courante (ex. « 03/07/2026 14:05 »). */
export function formatDateTime(epochMs: number): string {
  return new Intl.DateTimeFormat(localeTag(), {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(new Date(epochMs))
}

/** Formatte une date seule (ex. « 3 juillet 2026 »). */
export function formatDate(epochMs: number): string {
  return new Intl.DateTimeFormat(localeTag(), { dateStyle: 'long' }).format(new Date(epochMs))
}

/** Formatte une heure seule (ex. « 14:05:32 ») — journal de diagnostic (§1d). */
export function formatTime(epochMs: number): string {
  return new Intl.DateTimeFormat(localeTag(), { timeStyle: 'medium' }).format(new Date(epochMs))
}

/** Formatte un nombre selon la locale (virgule décimale en français). */
export function formatNumber(value: number, fractionDigits = 1): string {
  return new Intl.NumberFormat(localeTag(), {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(value)
}
