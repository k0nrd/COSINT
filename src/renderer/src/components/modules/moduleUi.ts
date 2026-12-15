/**
 * v2.0 — fonctions PURES de l'interface des modules OSINT (Market, clic droit,
 * exécution) : libellés, slug dérivé du nom, validation du formulaire
 * « Créer un module » (miroir de validateNewModuleRequest, champ par champ), cible
 * d'une entité, résumé d'un rapport. Testées dans tests/modulesUi.test.ts.
 */
import {
  isValidSlug,
  MODULE_LIMITS,
  type LookupReport,
  type ModuleInfo,
  type ModuleKind,
  type ModuleRunError,
  type ModulesStatus,
  type TrustTier
} from '@shared/cosintModules'
import { ENGINE_PYTHON_RANGE, RECOMMENDED_PYTHON } from '@shared/pythonSupport'
import type { BoardNodeData } from '@/types'
import { t, tn, type MessageKey } from '@/i18n'

export function kindLabel(kind: ModuleKind): string {
  return t(`modules.kind.${kind}` as MessageKey)
}

export function tierLabel(tier: TrustTier): string {
  return t(`modules.tier.${tier}` as MessageKey)
}

export function runErrorMessage(code: ModuleRunError): string {
  return t(`modules.error.${code}` as MessageKey)
}

/**
 * Texte du problème d'environnement (onglet Environnement, bandeau du Catalogue), ou
 * null si tout va bien. Les trois problèmes de Python nomment la plage acceptée transmise par le
 * main (repli : la plage du moteur, src/shared/pythonSupport.ts) ; « python-missing » et
 * « python-too-old » ont leurs textes « .range » (les anciens disaient « 3.11 ou plus récent »).
 */
export function envProblemMessage(status: Pick<ModulesStatus, 'problem' | 'pythonRange'> | null): string | null {
  const problem = status?.problem ?? null
  if (problem === null) return null
  if (problem === 'python-missing' || problem === 'python-too-old') {
    return t(`modules.problem.${problem}.range` as MessageKey, {
      range: status?.pythonRange || ENGINE_PYTHON_RANGE,
      version: RECOMMENDED_PYTHON
    })
  }
  // T-0031 : « python-too-new » (noms de boutons) et « env-missing » (ce que fait la préparation)
  // ont des textes revus, sous des clés « …2 ». T-0033 : « network-disabled » aussi (en polonais,
  // le mode se nomme « W pełni lokalny »).
  if (problem === 'python-too-new' || problem === 'env-missing' || problem === 'network-disabled') {
    return t(`modules.problem.${problem}2` as MessageKey, { range: status?.pythonRange || '—' })
  }
  return t(`modules.problem.${problem}` as MessageKey, { range: status?.pythonRange || '—' })
}

/**
 * Avertissement d'un module qui en masque un autre de même slug, ou null. Un module de
 * l'utilisateur refusé par le moteur parce qu'il reprend le slug d'un module embarqué
 * (code R002) a son propre texte ; sinon (deux versions locales) le texte général.
 */
export function duplicateSlugNotice(
  module: Pick<ModuleInfo, 'slug' | 'duplicateSlug' | 'duplicateIssues'>
): string | null {
  if (!module.duplicateSlug) return null
  const reserved = (module.duplicateIssues ?? []).some((issue) => issue.code === 'R002')
  return t(reserved ? 'modules.issue.R002' : 'modules.duplicateSlug', { slug: module.slug })
}

/** Budget (secondes) d'une erreur moteur « timeout (budget du module: N s) ». */
const MODULE_TIMEOUT_RE = /^timeout \(budget du module: (\d+(?:\.\d+)?) s\)$/

/**
 * Message d'erreur d'un module tel qu'affiché : les deux textes fixes du moteur (écrits
 * en français) sont traduits ; tout autre message est rendu tel quel, borné.
 */
export function engineErrorLabel(error: string | null): string {
  const text = error ?? ''
  const budget = MODULE_TIMEOUT_RE.exec(text)
  if (budget) return t('modules.engineError.moduleTimeout', { seconds: budget[1] })
  if (text.startsWith('interrompu:')) return t('modules.engineError.interrupted')
  return text.slice(0, 160) || '?'
}

/** Modules admis et non désactivés par l'utilisateur (ordre conservé). */
export function enabledModules(modules: ModuleInfo[], disabled: readonly string[]): ModuleInfo[] {
  if (disabled.length === 0) return modules
  const off = new Set(disabled)
  return modules.filter((m) => !off.has(m.slug))
}

/**
 * Slug proposé à partir du nom saisi : minuscules sans accents, tout autre caractère →
 * « _ », commence par une lettre, 2 à 64 caractères, jamais « all ». '' si le nom ne
 * contient rien d'exploitable.
 */
export function deriveSlug(name: string): string {
  let slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (slug === '') return ''
  if (!/^[a-z]/.test(slug)) slug = `m_${slug}`
  if (slug.length < 2) slug = `${slug}_module`
  slug = slug.slice(0, 64).replace(/_+$/, '')
  if (slug === 'all') slug = 'all_module'
  return isValidSlug(slug) ? slug : ''
}

/** Formulaire « Créer un module » tel que saisi. */
export interface NewModuleForm {
  name: string
  slug: string
  kind: ModuleKind
  targets: ModuleKind[]
  urlTemplate: string
  author: string
  contact: string
}

export type NewModuleField = 'name' | 'slug' | 'targets' | 'urlTemplate' | 'author' | 'contact'

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/

/**
 * TOUS les caractères de contrôle et de format (C0, DEL, C1, Unicode Cc/Cf : bidi,
 * largeur nulle…) et les séparateurs de ligne/paragraphe, retirés d'une cible.
 */
const ALL_CONTROL_CHARS_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu

function fieldOk(value: string, max: number): boolean {
  const trimmed = value.trim()
  return trimmed.length >= 1 && trimmed.length <= max && !CONTROL_CHARS_RE.test(trimmed)
}

/** Erreur (clé i18n) de l'URL modèle, ou null si elle est admise — même règle que le main. */
export function urlTemplateError(template: string): MessageKey | null {
  const value = template.trim()
  if (!value.startsWith('https://')) return 'modules.create.err.urlHttps'
  if (!value.includes('{target}')) return 'modules.create.err.urlTarget'
  if (value.length > MODULE_LIMITS.maxStringLength || CONTROL_CHARS_RE.test(value)) {
    return 'modules.create.err.urlInvalid'
  }
  const authority = value.slice('https://'.length).split(/[/?#]/)[0]
  if (authority === '' || authority.includes('{') || authority.includes('}') || authority.includes('@')) {
    return 'modules.create.err.urlHost'
  }
  try {
    const url = new URL(value.split('{target}').join('cosint'))
    if (url.protocol !== 'https:' || url.hostname === '') return 'modules.create.err.urlInvalid'
    if (url.username || url.password) return 'modules.create.err.urlHost'
  } catch {
    return 'modules.create.err.urlInvalid'
  }
  return null
}

/**
 * Erreurs du formulaire, champ par champ (clés i18n). Objet vide = formulaire valide
 * (le main revalide de toute façon avec validateNewModuleRequest).
 */
export function checkNewModuleForm(
  form: NewModuleForm,
  existingSlugs: readonly string[] = []
): Partial<Record<NewModuleField, MessageKey>> {
  const errors: Partial<Record<NewModuleField, MessageKey>> = {}
  if (!fieldOk(form.name, 120)) errors.name = 'modules.create.err.name'
  if (!isValidSlug(form.slug)) errors.slug = 'modules.create.err.slug'
  else if (existingSlugs.includes(form.slug)) errors.slug = 'modules.create.err.slugTaken'
  if (form.targets.length === 0) errors.targets = 'modules.create.err.targets'
  const urlError = urlTemplateError(form.urlTemplate)
  if (urlError) errors.urlTemplate = urlError
  if (!fieldOk(form.author, 120)) errors.author = 'modules.create.err.author'
  if (!fieldOk(form.contact, 200)) errors.contact = 'modules.create.err.contact'
  return errors
}

/** Aperçu de l'URL contactée pour une valeur d'exemple (encodée comme dans une URL). */
export function previewUrl(template: string, example: string): string {
  return template.trim().split('{target}').join(encodeURIComponent(example.trim() || 'john_doe'))
}

/**
 * Ramène une URL http(s) à la valeur attendue par le type de cible : nom d'hôte pour
 * « domain », identifiant (dernier segment du chemin, sans « @ ») pour « username »,
 * et pour « social » « identifiant@hôte » quand le profil est de forme /@nom
 * (Mastodon et Fediverse). Toute autre valeur est rendue telle quelle.
 */
export function normalizeLookupValue(value: string, kind: ModuleKind | null): string {
  if (kind === null || !/^https?:\/\//i.test(value)) return value
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return value
  }
  const host = url.hostname.toLowerCase()
  if (host === '') return value
  if (kind === 'domain') return host.replace(/^www\./, '')
  if (kind !== 'username' && kind !== 'social') return value
  const segments = url.pathname.split('/').filter((s) => s !== '')
  const last = segments[segments.length - 1]
  if (!last) return value
  let decoded = last
  try {
    decoded = decodeURIComponent(last)
  } catch {
    // segment mal encodé : gardé tel quel
  }
  const handle = decoded.replace(/^@+/, '')
  if (handle === '' || handle.includes('@')) return handle || value
  if (kind === 'social' && decoded.startsWith('@')) return `${handle}@${host}`
  return handle
}

/**
 * Valeur recherchée pour une entité : son titre, sinon la première valeur de champ non
 * vide ; bornée à maxTargetLength. '' si rien d'exploitable. Avec `kind`, une URL de
 * profil ou de site est ramenée à l'identifiant / au domaine (pivot sur un résultat).
 */
export function entityLookupTarget(
  node: Pick<BoardNodeData, 'title' | 'fields'>,
  kind: ModuleKind | null = null
): string {
  let value = (node.title ?? '').trim()
  if (value === '') {
    for (const field of node.fields ?? []) {
      const v = typeof field.value === 'string' ? field.value.trim() : ''
      if (v !== '') {
        value = v
        break
      }
    }
  }
  // Une valeur multi-ligne garde sa première ligne (jamais de caractère de contrôle).
  value = value.split(/\r?\n/)[0].replace(ALL_CONTROL_CHARS_RE, '').trim()
  value = normalizeLookupValue(value, kind).replace(ALL_CONTROL_CHARS_RE, '').trim()
  return value.slice(0, MODULE_LIMITS.maxTargetLength)
}

/** Raisons de blocage du moteur : liste fermée (`BlockedReason`, cosint/core/module_base.py). */
export type EngineBlockedReason =
  | 'captcha'
  | 'cloudflare'
  | 'rate_limit'
  | 'robots_disallow'
  | 'wall_403'
  | 'login_required'

/**
 * Raison de blocage du moteur → texte traduit. Comparée au source du moteur par
 * tests/textsL8.test.ts : une raison ajoutée au moteur doit être ajoutée ici.
 * Lue par clé PROPRE uniquement (Object.hasOwn) : voir blockedReasonLabel.
 */
export const BLOCKED_REASON_KEYS: Readonly<Record<EngineBlockedReason, MessageKey>> = Object.freeze({
  captcha: 'modules.blocked.captcha',
  cloudflare: 'modules.blocked.cloudflare',
  rate_limit: 'modules.blocked.rate_limit',
  robots_disallow: 'modules.blocked.robots_disallow',
  wall_403: 'modules.blocked.wall_403',
  login_required: 'modules.blocked.login_required'
})

/** Longueur maximale d'une raison inconnue affichée telle quelle (caractères). */
const BLOCKED_REASON_MAX_LENGTH = 60

/**
 * Texte d'une raison de blocage, inséré dans `modules.outcome.blocked`. La raison vient du
 * rapport d'un module, donc d'une source non fiable : la table n'est lue que par clé propre
 * (« constructor » ou « __proto__ » ne lisent jamais le prototype).
 *  - `rate_limit` d'un module GitHub (slug `github_…`) → quota GitHub (le rapport ne nomme
 *    pas le site : seuls ces modules interrogent GitHub à coup sûr) ;
 *  - raison connue → sa traduction ;
 *  - raison vide ou absente → « raison inconnue » ;
 *  - raison inconnue → texte brut, « _ » remplacés par des espaces, coupé à 60 caractères.
 */
export function blockedReasonLabel(reason: string | null, slug: string): string {
  const raw = typeof reason === 'string' ? reason.trim() : ''
  if (raw === '') return t('modules.blocked.unknown')
  if (raw === 'rate_limit' && typeof slug === 'string' && slug.startsWith('github_')) {
    return t('modules.blocked.github_quota')
  }
  if (Object.hasOwn(BLOCKED_REASON_KEYS, raw)) return t(BLOCKED_REASON_KEYS[raw as EngineBlockedReason])
  // Coupe par points de code (jamais au milieu d'une paire de substitution).
  const label = Array.from(raw.replace(ALL_CONTROL_CHARS_RE, '').replace(/_/g, ' '))
    .slice(0, BLOCKED_REASON_MAX_LENGTH)
    .join('')
    .trim()
  return label === '' ? t('modules.blocked.unknown') : label
}

/**
 * T-0039 (D-E1-7) : diagnostic « rate-limited N/M » d'un add-on (Holehe : `finish()` de
 * shared/addons/parsers/holehe.ts, qui le garde dans `error`) → N sites limités sur M interrogés.
 * Null si l'erreur n'a pas cette forme ou si les nombres sont incohérents ; le diagnostic peut être
 * suivi de « , unreadable-lines K » (ignoré ici).
 */
export function limitedSitesOf(error: unknown): { limited: number; checked: number } | null {
  if (typeof error !== 'string') return null
  const match = /^rate-limited (\d{1,6})\/(\d{1,6})(?:,|$)/.exec(error.trim())
  if (!match) return null
  const limited = Number(match[1])
  const checked = Number(match[2])
  return limited >= 1 && checked >= limited ? { limited, checked } : null
}

/**
 * Résumé des issues d'un rapport : modules sans résultat, problèmes lisibles et
 * `notices` (information, pas une erreur) : résultats non transmis d'un module
 * (`truncated` : plafond du moteur, de l'add-on ou du run) et rapport partiel (moteur
 * arrêté avant la fin). Ce compte est distinct de la limite d'entités du tableau, qui
 * s'applique ensuite aux résultats transmis (modules.run.capped).
 *
 * T-0037 : `blocked` compte les modules que le site a bloqués SANS résultat (statut « blocked »,
 * ou quota atteint : « degraded » avec l'erreur `rate_limit`). Ce n'est pas un module « sans
 * résultat » (`empty`) : on ne sait pas s'il y en avait. Le problème « bloqué… » est dit à part ;
 * « Aucun résultat pour … » ne doit pas s'y ajouter (voir summarizeModuleRun).
 *
 * T-0037 : `target` (la cible du lancement) est redite dans le message « bloqué… » : « Aucun
 * résultat pour « cible » » n'est plus affiché à côté d'un blocage, et c'était lui qui nommait la
 * cible. Sans cible (appel sans le 3ᵉ paramètre, ou vide), le texte d'avant (`modules.outcome.blocked`).
 *
 * `firstBlockedProblem` : position, dans `problems`, du premier message « bloqué… » d'un module
 * compté dans `blocked` (null si aucun). L'appelant ne montre que les premiers problèmes
 * (plafond) : s'il est coupé, « Aucun résultat » doit rester affiché (useModuleRuns).
 */
export function describeOutcomes(
  report: LookupReport,
  moduleNames: Readonly<Record<string, string>>,
  target?: string
): { empty: number; blocked: number; firstBlockedProblem: number | null; problems: string[]; notices: string[] } {
  let empty = 0
  let blocked = 0
  let firstBlockedProblem: number | null = null
  const problems: string[] = []
  const notices: string[] = []
  const shownTarget = typeof target === 'string' ? target.trim() : ''
  const blockedMessage = (name: string, reason: string): string =>
    shownTarget === ''
      ? t('modules.outcome.blocked', { name, reason })
      : t('modules.outcome.blockedFor', { name, reason, target: shownTarget })
  /** Ajoute le message « bloqué… » ; retient sa position s'il s'agit d'un module compté dans `blocked`. */
  const pushBlocked = (name: string, reason: string, counted: boolean): void => {
    if (counted && firstBlockedProblem === null) firstBlockedProblem = problems.length
    problems.push(blockedMessage(name, reason))
  }
  if (report.partial) notices.push(t('modules.run.partial'))
  for (const outcome of report.outcomes) {
    const name = Object.hasOwn(moduleNames, outcome.slug) ? moduleNames[outcome.slug] : outcome.slug
    if (outcome.status === 'cancelled') continue
    if (outcome.status === 'blocked') {
      pushBlocked(name, blockedReasonLabel(outcome.blockedReason, outcome.slug), outcome.findings.length === 0)
    } else if (outcome.status === 'error') {
      problems.push(t('modules.outcome.error', { name, error: engineErrorLabel(outcome.error) }))
    } else if (outcome.status === 'degraded') {
      // Quota atteint : le moteur range un TransientError("rate_limit") en « degraded »
      // (cosint/core/engine.py), sans raison de blocage, et GARDE les résultats obtenus avant.
      // Sans résultat : le quota est expliqué comme un blocage. Avec des résultats : « résultat
      // partiel », raison donnée — l'enquêteur doit savoir que la liste reçue est incomplète.
      if (typeof outcome.error === 'string' && outcome.error.trim() === 'rate_limit') {
        const reason = blockedReasonLabel('rate_limit', outcome.slug)
        if (outcome.findings.length > 0) problems.push(t('modules.outcome.partialReason', { name, reason }))
        else pushBlocked(name, reason, true)
      } else {
        // Add-on dont l'analyseur a compté les sites limités (Holehe) : l'enquêteur doit savoir à
        // quel point la liste est incomplète. Sinon, le texte général.
        const sites = limitedSitesOf(outcome.error)
        problems.push(
          sites === null
            ? t('modules.outcome.degraded', { name })
            : tn('modules.outcome.partialLimited', sites.limited, { name, checked: sites.checked })
        )
      }
    }
    const quotaReached = typeof outcome.error === 'string' && outcome.error.trim() === 'rate_limit'
    if (
      outcome.findings.length === 0 &&
      (outcome.status === 'blocked' || (outcome.status === 'degraded' && quotaReached))
    ) {
      blocked++
    } else if (outcome.findings.length === 0 && outcome.status !== 'error' && outcome.status !== 'blocked') {
      empty++
    }
    if (typeof outcome.truncated === 'number' && outcome.truncated > 0) {
      notices.push(t('modules.outcome.truncated', { name, count: outcome.truncated }))
    }
    // Contre-vérification : bilan chiffré, et ce qui l'a empêchée le cas échéant (les
    // résultats sont alors livrés « non vérifiés », jamais perdus).
    const check = outcome.verification
    if (check && outcome.findings.length > 0) {
      if (check.state === 'cancelled' || check.state === 'timeout' || check.state === 'failed') {
        notices.unshift(t(`modules.addons.verify.${check.state}`, { name }))
      }
      if (check.confirmed > 0 || check.doubtful > 0) {
        notices.unshift(
          t('modules.addons.verify.summary', {
            name,
            confirmed: check.confirmed,
            doubtful: check.doubtful,
            unchecked: check.unchecked
          })
        )
      }
    }
  }
  return { empty, blocked, firstBlockedProblem, problems, notices }
}
