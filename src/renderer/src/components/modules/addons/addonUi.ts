/**
 * v2.0 — fonctions PURES de l'interface des add-ons (fiches du Market, clic droit
 * « Modules ▸ », exécution) : libellés (risque, état, erreurs), action principale d'une
 * fiche, action d'un clic dans le menu, séparation add-ons / modules Python d'une
 * demande, octets d'une image d'entité. Testées dans tests/addonsUi.test.ts.
 *
 * Rappel : le renderer n'est PAS l'autorité. Le main revalide tout (cible, état,
 * consentement, mode réseau) ; ces aides ne servent qu'à présenter et à éviter un
 * aller-retour inutile.
 */
import {
  ADDON_CATALOG,
  ADDON_LIMITS,
  addonBySlug,
  addonsForEntityType,
  hasAddonPrefix,
  type AddonCatalogEntry,
  type AddonInfo,
  type AddonInstallError,
  type AddonLang,
  type AddonRisk,
  type AddonRunError,
  type AddonText
} from '@shared/addonCatalog'
import type { BoardNodeData } from '@/types'
import { t, type Locale, type MessageKey } from '@/i18n'

/** Langue envoyée au main pour ses dialogues natifs (consentement, confirmation). */
export function addonLang(locale: Locale): AddonLang {
  return locale === 'en' || locale === 'pl' ? locale : 'fr'
}

/** Texte trilingue du catalogue dans la langue de l'interface (repli français). */
export function addonText(text: AddonText | null | undefined, locale: Locale): string {
  if (!text) return ''
  const lang = addonLang(locale)
  const value = typeof text[lang] === 'string' ? text[lang] : ''
  return value.trim() !== '' ? value : typeof text.fr === 'string' ? text.fr : ''
}

export function riskLabel(risk: AddonRisk): string {
  return t(`modules.addons.risk.${risk}` as MessageKey)
}

export function riskHint(risk: AddonRisk): string {
  return t(`modules.addons.riskHint.${risk}` as MessageKey)
}

/**
 * T-0033 : « network-disabled » a un texte revu (en polonais, le mode se nomme « W pełni lokalny »),
 * sous une clé « …2 » ; les autres codes gardent leur clé « <préfixe>.<code> ».
 */
function codeKey(prefix: string, code: string): MessageKey {
  return `${prefix}.${code === 'network-disabled' ? 'network-disabled2' : code}` as MessageKey
}

/** Clé du texte d'un problème d'add-on (bandeau, bouton bloqué, infobulle du menu). */
export function addonProblemKey(problem: string): MessageKey {
  return codeKey('modules.addons.problem', problem)
}

export function installErrorMessage(code: AddonInstallError): string {
  return t(codeKey('modules.addons.installError', code))
}

/** Refus décidés dans le renderer avant tout appel (image absente ou encore en transfert). */
export type AddonLocalRunError = 'image-missing' | 'image-loading'

export function addonRunErrorMessage(code: AddonRunError | AddonLocalRunError): string {
  return t(codeKey('modules.addons.runError', code))
}

/** Taille lisible (« 12.3 Mo ») ; Mo = 1024² octets, comme approxSizeMb du catalogue. */
export function formatAddonSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return t('modules.addons.unit.bytes', { n: Math.round(bytes) })
  if (bytes < 1024 * 1024) return t('modules.addons.unit.kb', { n: (bytes / 1024).toFixed(0) })
  if (bytes < 1024 * 1024 * 1024) return t('modules.addons.unit.mb', { n: (bytes / (1024 * 1024)).toFixed(1) })
  return t('modules.addons.unit.gb', { n: (bytes / (1024 * 1024 * 1024)).toFixed(2) })
}

/** Action principale proposée sur la fiche d'un add-on. */
export type AddonPrimaryAction = 'install' | 'update' | 'repair' | 'cancel' | null

export interface AddonCardPlan {
  primary: AddonPrimaryAction
  /** Raison (clé i18n) pour laquelle l'action principale est désactivée ; null = active. */
  blockedBy: MessageKey | null
  canUninstall: boolean
  /** Case de consentement proposée (installé et pas encore accepté, ou accepté). */
  showConsent: boolean
}

/**
 * Ce que la fiche propose selon l'état vu par le main :
 *  - installation en cours → « Annuler » ;
 *  - absent → « Installer… » ; outdated → « Mettre à jour » ; broken → « Réparer » ;
 *  - un problème (mode 100 % local, plateforme, entrée provisoire) bloque installation
 *    ET mise à jour, avec la raison affichée.
 * La désinstallation reste possible même en mode 100 % local (aucun réseau requis),
 * mais pas pendant une exécution ni une installation.
 */
export function addonCardPlan(
  info: Pick<AddonInfo, 'state' | 'installing' | 'running' | 'problem' | 'consent'>,
  localInstalling = false
): AddonCardPlan {
  const installing = info.installing || localInstalling
  if (installing) {
    return { primary: 'cancel', blockedBy: null, canUninstall: false, showConsent: false }
  }
  const primary: AddonPrimaryAction =
    info.state === 'absent' ? 'install' : info.state === 'outdated' ? 'update' : info.state === 'broken' ? 'repair' : null
  const blockedBy: MessageKey | null =
    primary === null || info.problem === null ? null : addonProblemKey(info.problem)
  return {
    primary,
    blockedBy,
    canUninstall: info.state !== 'absent' && !info.running,
    showConsent: info.state === 'installed' || info.consent
  }
}

/** Ce que fait un clic sur un add-on dans le menu « Modules ▸ ». */
export type AddonMenuAction = 'run' | 'open'

/**
 * « run » seulement si le main le dit installé, à jour, consenti et sans problème ;
 * sinon on ouvre sa fiche dans le Market (installer, accepter l'avis…). Un
 * add-on inconnu du main (liste non encore chargée) ouvre aussi la fiche.
 */
export function addonMenuAction(info: AddonInfo | null | undefined): AddonMenuAction {
  if (!info) return 'open'
  if (info.state !== 'installed' || !info.consent || info.problem !== null || info.installing) return 'open'
  return 'run'
}

/**
 * Raison COURTE affichée à droite d'un add-on du menu (null = prêt). Deux ou trois
 * mots au plus : la phrase complète d'un problème (« Mode réseau 100 % local… »)
 * écrasait le nom de l'add-on dans le sous-menu — elle va dans l'infobulle
 * (addonMenuHintTitle).
 */
export function addonMenuHint(info: AddonInfo | null | undefined): MessageKey | null {
  if (!info) return 'modules.addons.menu.notInstalled'
  if (info.problem !== null) return `modules.addons.menu.problem.${info.problem}` as MessageKey
  if (info.installing) return 'modules.addons.state.installing'
  if (info.state === 'absent') return 'modules.addons.menu.notInstalled'
  if (info.state === 'outdated') return 'modules.addons.state.outdated'
  if (info.state === 'broken') return 'modules.addons.state.broken'
  if (!info.consent) return 'modules.addons.menu.needsConsent'
  return null
}

/** Phrase complète du problème d'un add-on, pour l'infobulle de sa ligne (null = aucun). */
export function addonMenuHintTitle(info: AddonInfo | null | undefined): MessageKey | null {
  if (!info || info.problem === null) return null
  return addonProblemKey(info.problem)
}

/** Ligne du menu : entrée du catalogue + état vu par le main (null si inconnu). */
export interface AddonMenuItem {
  entry: AddonCatalogEntry
  info: AddonInfo | null
  action: AddonMenuAction
  hint: MessageKey | null
}

/** Add-ons proposés sur UNE entité de ce type, dans l'ordre du catalogue. */
export function addonMenuItems(entityType: string, infos: readonly AddonInfo[]): AddonMenuItem[] {
  return addonsForEntityType(entityType).map((entry) => {
    const info = infos.find((candidate) => candidate.id === entry.id) ?? null
    return { entry, info, action: addonMenuAction(info), hint: addonMenuHint(info) }
  })
}

/** Add-ons proposant « Analyser un fichier… » (fichier original), ordre du catalogue. */
export function fileRunAddons(): AddonCatalogEntry[] {
  return ADDON_CATALOG.filter((entry) => entry.fileRun !== undefined && entry.stub !== true)
}

/**
 * Bouton « Analyser un fichier… » : affiché si l'entrée du catalogue le permet ;
 * désactivé (raison en clé i18n) hors tableau éditable, ou si l'add-on n'est pas prêt
 * (même règle que le menu) ou déjà en cours. Le main revérifie tout.
 */
export function addonFileRunPlan(
  entry: Pick<AddonCatalogEntry, 'fileRun'> | null | undefined,
  info: AddonInfo | null | undefined,
  canRun: boolean
): { show: boolean; disabledBy: MessageKey | null } {
  if (!entry?.fileRun) return { show: false, disabledBy: null }
  if (!canRun) return { show: true, disabledBy: 'modules.addons.fileRun.noBoard' }
  const hint = addonMenuHint(info)
  if (hint !== null) return { show: true, disabledBy: hint }
  if (info?.running) return { show: true, disabledBy: 'modules.addons.state.running' }
  return { show: true, disabledBy: null }
}

/**
 * Infobulle du bouton « Analyser un fichier… » DÉSACTIVÉ : la raison du plan ; pour un
 * problème d'add-on (mode 100 % local…), la phrase complète plutôt que l'indice court
 * du menu (« mode local »), qui n'explique rien hors de la ligne du menu.
 */
export function addonFileRunDisabledTitle(
  disabledBy: MessageKey | null,
  info: AddonInfo | null | undefined
): MessageKey | null {
  if (disabledBy === null) return null
  if (disabledBy.startsWith('modules.addons.menu.problem.')) return addonMenuHintTitle(info) ?? disabledBy
  return disabledBy
}

/**
 * Sépare une liste de slugs demandée par le menu : slugs d'add-on CONNUS d'un côté,
 * modules Python de l'autre. Un slug « addon_… » inconnu du catalogue est écarté
 * (jamais envoyé au moteur Python, qui le refuserait de toute façon).
 */
export function splitRunSlugs(slugs: readonly string[]): { addons: AddonCatalogEntry[]; modules: string[] } {
  const addons: AddonCatalogEntry[] = []
  const modules: string[] = []
  for (const slug of slugs) {
    if (hasAddonPrefix(slug)) {
      const entry = addonBySlug(slug)
      if (entry && !addons.includes(entry)) addons.push(entry)
    } else if (!modules.includes(slug)) {
      modules.push(slug)
    }
  }
  return { addons, modules }
}

/**
 * Un add-on n'est lancé que par un clic EXPLICITE sur lui seul, sur UNE entité :
 * jamais via « Tous les modules », jamais sur une sélection multiple, jamais deux
 * add-ons d'un coup. Renvoie l'entrée à lancer, ou une raison de refus.
 */
export function pickExplicitAddon(
  seedCount: number,
  addons: readonly AddonCatalogEntry[]
): { entry: AddonCatalogEntry } | { refused: 'none' | 'multi-seed' | 'multi-addon' } {
  if (addons.length === 0) return { refused: 'none' }
  if (addons.length > 1) return { refused: 'multi-addon' }
  if (seedCount !== 1) return { refused: 'multi-seed' }
  return { entry: addons[0] }
}

/** Ligne de progression affichée sur la pastille d'une exécution (bornée, sans contrôle). */
export function progressSnippet(line: string, max = 90): string {
  // eslint-disable-next-line no-control-regex
  const clean = String(line).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ')
  const trimmed = clean.replace(/\s+/g, ' ').trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

// ─────────────────────────────────────────────────────────────────────
// Octets de l'image d'une entité (ExifTool).
// ─────────────────────────────────────────────────────────────────────

/** Référence de l'image de COUVERTURE d'une entité (hash de fichier ou data-URL), ou null. */
export function entityCoverImageRef(node: Pick<BoardNodeData, 'images'> | null | undefined): string | null {
  const images = node?.images
  if (!Array.isArray(images) || images.length === 0) return null
  const ref = images[0]?.hash
  return typeof ref === 'string' && ref !== '' ? ref : null
}

export type DataUrlBytes =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: 'invalid' | 'too-large' }

/**
 * Décode une data-URL base64 en octets, sans jamais dépasser `maxBytes` (contrôle
 * AVANT décodage, d'après la longueur base64). Le type MIME annoncé est ignoré : le
 * main détermine le format par les octets magiques.
 */
export function dataUrlToBytes(dataUrl: string, maxBytes: number = ADDON_LIMITS.maxImageBytes): DataUrlBytes {
  if (typeof dataUrl !== 'string') return { ok: false, error: 'invalid' }
  const comma = dataUrl.indexOf(',')
  if (!dataUrl.startsWith('data:') || comma === -1 || !dataUrl.slice(0, comma).endsWith(';base64')) {
    return { ok: false, error: 'invalid' }
  }
  const payload = dataUrl.slice(comma + 1).replace(/\s+/g, '')
  if (payload === '' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(payload)) return { ok: false, error: 'invalid' }
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  const size = Math.floor((payload.length * 3) / 4) - padding
  if (size > maxBytes) return { ok: false, error: 'too-large' }
  if (size <= 0) return { ok: false, error: 'invalid' }
  let binary: string
  try {
    binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
  } catch {
    return { ok: false, error: 'invalid' }
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { ok: true, bytes }
}
