// v2.0 — rappel « adresse IP / VPN » (OPSEC) avant une recherche qui quitte le poste.
//
// Fichier PUR (aucun import electron, node ou DOM) : règles partagées par le store de la
// fenêtre de confirmation, les réglages et les tests.
//
//  - QUI déclenche le rappel : tout module qui n'est pas déclaré hors ligne, et TOUJOURS
//    un module personnel (importé / dossier utilisateur), quoi que dise son manifeste —
//    COSINT n'a pas lu ce qu'il envoie, son auteur ne doit pas pouvoir couper le rappel ;
//    un add-on marqué `opsecNotice`, sauf s'il est « intrusive » (il a déjà sa propre
//    confirmation native, qui porte la même ligne et les deux phrases sur le VPN, et dont
//    la case « ne plus demander » ne vaut que OPSEC_ACK_TTL_MS : jamais deux dialogues de
//    suite, jamais plus de 12 heures sans rappel — voir src/main/addons.ts).
//  - QUAND : pas en mode 100 % local (la recherche y est refusée comme aujourd'hui), pas
//    si « Ne plus afficher » a été coché pour CETTE version du texte, pas si le rappel a
//    été accepté il y a moins de 12 heures (valeur tenue dans les réglages, donc commune
//    à toutes les fenêtres).
//
// Le rappel est un avertissement, pas une barrière de sécurité : la barrière est le mode
// 100 % local, appliqué par le processus principal.
import type { ModuleInfo } from './cosintModules'
import type { AddonCatalogEntry, AddonText } from './addons/types'

/**
 * Version du TEXTE du rappel. À augmenter quand il change sur le fond : le dialogue
 * revient alors chez tous ceux qui avaient coché « Ne plus afficher ».
 *  - 1 : texte d'origine (adresse IP, VPN, mode « 100 % local ») ;
 *  - 2 : phrase sur le User-Agent (les requêtes des modules et des photos portent la
 *    signature « cosint », visible même derrière un VPN).
 */
export const OPSEC_NOTICE_VERSION = 2

/**
 * Durée de validité d'une acceptation : 12 heures, toutes fenêtres confondues. Vaut aussi
 * pour la case « ne plus demander » de la confirmation native d'un add-on intrusif (main).
 */
export const OPSEC_ACK_TTL_MS = 12 * 60 * 60 * 1000

/** Noms affichés au plus dans la ligne de contexte ; au-delà : « +N ». */
export const OPSEC_CONTEXT_MAX_NAMES = 3
/** Longueur maximale du texte « contacte : … » d'un add-on (caractères). */
export const OPSEC_CONTEXT_MAX_CONTACTS = 200
/** Longueur maximale d'un nom affiché (un manifeste personnel peut être bavard). */
const OPSEC_CONTEXT_MAX_NAME_LENGTH = 60

/** Ce qu'il faut d'un module pour décider et pour décrire la recherche. */
export type OpsecModule = Pick<ModuleInfo, 'name' | 'domains'> &
  Partial<Pick<ModuleInfo, 'slug' | 'domainsTotal' | 'offline' | 'source' | 'origin' | 'opsecNotice'>>

/** Ce qu'il faut d'une entrée du catalogue des add-ons. */
export type OpsecAddon = Pick<AddonCatalogEntry, 'name' | 'risk' | 'opsecNotice' | 'contacts'>

/**
 * Module personnel : provenance vue par le Market, sinon déduite de l'origine. Dans le
 * doute (provenance inconnue, valeur inattendue), le module est tenu pour personnel : sa
 * déclaration « hors ligne » ne dispense du rappel que si COSINT sait d'où il vient.
 */
function isPersonalModule(module: OpsecModule): boolean {
  if (module.source === 'bundled' || module.source === 'market') return false
  if (module.source === undefined) return module.origin !== 'bundled'
  return true
}

/**
 * Le module déclenche-t-il le rappel ? Oui pour toute recherche en ligne (tout module non
 * déclaré `offline: true`), et TOUJOURS pour un module personnel, même s'il se déclare
 * hors ligne ou ne demande pas l'avertissement.
 */
export function moduleNeedsOpsecNotice(module: OpsecModule): boolean {
  if (isPersonalModule(module)) return true
  return module.offline !== true
}

/**
 * L'add-on déclenche-t-il le rappel de la FENÊTRE ? Oui s'il est marqué (strictement
 * true), sauf « intrusive » : sa confirmation native à chaque exécution porte déjà la
 * ligne permanente.
 */
export function addonNeedsOpsecNotice(entry: Pick<AddonCatalogEntry, 'risk' | 'opsecNotice'>): boolean {
  return entry.opsecNotice === true && entry.risk !== 'intrusive'
}

/** Ligne de contexte du dialogue : ce qui va partir, vers combien de services. */
export interface OpsecContext {
  /** Noms des modules concernés, au plus 3 puis « +N » ; '' si aucun module. */
  names: string
  /** Somme des hôtes déclarés par ces modules (`domainsTotal ?? domains.length`). */
  count: number
  /** Nom de l'add-on concerné ; null si aucun. */
  addonName: string | null
  /** Ce que l'add-on contacte (coupé à 200 caractères par langue) ; null si aucun. */
  contacts: AddonText | null
}

/** Coupe par points de code (jamais au milieu d'une paire de substitution). */
function cut(text: string, max: number): string {
  const chars = Array.from(text.trim())
  if (chars.length <= max) return chars.join('')
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

/** Nombre d'hôtes déclarés par un module (total du manifeste s'il est connu et valide). */
function hostCount(module: OpsecModule): number {
  const total = module.domainsTotal
  if (typeof total === 'number' && Number.isInteger(total) && total >= 0) return total
  return Array.isArray(module.domains) ? module.domains.length : 0
}

/**
 * Décrit la recherche pour le dialogue. Ne retient que ce qui DÉCLENCHE le rappel : les
 * modules hors ligne (non personnels) ne sont ni nommés ni comptés, un add-on non marqué
 * ou « intrusive » est ignoré.
 */
export function opsecContext(modules: readonly OpsecModule[], addon?: OpsecAddon | null): OpsecContext {
  const flagged = modules.filter(moduleNeedsOpsecNotice)
  const shown = flagged
    .slice(0, OPSEC_CONTEXT_MAX_NAMES)
    .map((module) => cut(String(module.name ?? ''), OPSEC_CONTEXT_MAX_NAME_LENGTH))
    .filter((name) => name !== '')
  const more = flagged.length - Math.min(flagged.length, OPSEC_CONTEXT_MAX_NAMES)
  let names = shown.join(', ')
  if (more > 0) names = names === '' ? `+${more}` : `${names} +${more}`
  let count = 0
  for (const module of flagged) count += hostCount(module)

  const flaggedAddon = addon && addonNeedsOpsecNotice(addon) ? addon : null
  return {
    names,
    count,
    addonName: flaggedAddon ? cut(flaggedAddon.name, OPSEC_CONTEXT_MAX_NAME_LENGTH) : null,
    contacts: flaggedAddon
      ? {
          fr: cut(flaggedAddon.contacts.fr, OPSEC_CONTEXT_MAX_CONTACTS),
          en: cut(flaggedAddon.contacts.en, OPSEC_CONTEXT_MAX_CONTACTS),
          pl: cut(flaggedAddon.contacts.pl, OPSEC_CONTEXT_MAX_CONTACTS)
        }
      : null
  }
}

/** La recherche (modules + add-on éventuel) contient-elle au moins un déclencheur ? */
export function runNeedsOpsecNotice(modules: readonly OpsecModule[], addon?: OpsecAddon | null): boolean {
  return modules.some(moduleNeedsOpsecNotice) || (addon != null && addonNeedsOpsecNotice(addon))
}

/** Version « Ne plus afficher » lue des réglages : entier ≥ 0, toute autre valeur → 0. */
export function sanitizeOpsecHiddenVersion(raw: unknown): number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : 0
}

/**
 * Instant de la dernière acceptation lu des réglages : entier ≥ 0 ; une valeur négative,
 * non numérique ou DANS LE FUTUR (horloge reculée, valeur forgée) vaut 0 = jamais accepté.
 */
export function sanitizeOpsecAckAt(raw: unknown, now: number): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) return 0
  return raw > now ? 0 : raw
}

/** Le rappel est-il masqué par « Ne plus afficher » pour la version actuelle du texte ? */
export function isOpsecNoticeHidden(hiddenVersion: unknown): boolean {
  return sanitizeOpsecHiddenVersion(hiddenVersion) >= OPSEC_NOTICE_VERSION
}

export interface ShouldAskOpsecInput {
  /** Au moins un module ou add-on de la recherche déclenche le rappel. */
  needed: boolean
  /** Réglage `opsecNoticeHiddenVersion`. */
  hiddenVersion: number
  /** Réglage `opsecNoticeAckAt` (ms depuis l'époque ; 0 = jamais). */
  ackAt: number
  /** Horloge (ms depuis l'époque). */
  now: number
  /** Mode réseau 100 % local : la recherche est refusée ailleurs, pas de dialogue. */
  networkLocal: boolean
}

/** Faut-il montrer le dialogue avant de mettre cette recherche en file ? */
export function shouldAskOpsec(input: ShouldAskOpsecInput): boolean {
  if (input.needed !== true) return false
  if (input.networkLocal) return false
  if (isOpsecNoticeHidden(input.hiddenVersion)) return false
  const ackAt = sanitizeOpsecAckAt(input.ackAt, input.now)
  if (ackAt > 0 && input.now - ackAt < OPSEC_ACK_TTL_MS) return false
  return true
}
