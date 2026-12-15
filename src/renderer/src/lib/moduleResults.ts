/**
 * Modules (§ v2.0) : transformation PURE d'un rapport de recherche (`LookupReport`)
 * en nœuds et liens du tableau, façon Maltego mais lisible :
 *
 *   graine → pivot (profil, ou fuite = événement) → détails (pseudo, personne, e-mail…)
 *
 * - les résultats sont regroupés par URL source ; dans chaque groupe, le PIVOT est la
 *   première entité « profil » (account_profile), sinon « événement » (fuite) ;
 * - chaque résultat dont le champ est connu (findingFieldEntityType) devient une entité,
 *   sauf si une entité du même type et de même clé canonique (entityKey : « @ » des
 *   pseudos, IDN des domaines, chiffres des numéros) existe déjà (sur le tableau ou
 *   plus tôt dans ce plan) → elle est réutilisée ;
 * - un numéro renvoyé (ex. E.164) identique au numéro cliqué, même saisi au format
 *   national (« 06 12 34 56 78 »), est la graine : sa forme normalisée devient un champ ;
 * - champs désignant un tiers pour un module donné (moduleFieldDetailOverride : site et
 *   e-mail d'abus du registrar, adresses DMARC) → champs « détail », jamais des entités ;
 * - les autres champs (ex. followers_count, breach_date, spf) deviennent des champs
 *   texte : sur le pivot CRÉÉ du même groupe d'URL ; sur la graine si le groupe n'a pas
 *   de pivot (attributs de la cible : DNS, téléphone, liste jetable, Wayback…) ou si le
 *   pivot EST la graine ; jamais sur une entité d'une autre URL, jamais sur une entité
 *   existante autre que la graine (ignorés alors) ;
 * - listes d'infrastructure (IP, MX, serveurs de noms, TXT) plafonnées par module :
 *   au-delà, les valeurs restantes sont regroupées dans UN champ texte ;
 * - une fuite créée reçoit sa date (`breach_date`) comme date d'événement (Chronologie) ;
 * - seules des URL http(s) sont stockées dans des champs URL ;
 * - `avatar_url` (type « image ») : AUCUN nœud image chargeant une image distante
 *   (interdit par les décisions de sécurité) → entité de type « url » dont le titre
 *   est l'adresse (http(s) uniquement ; sinon le résultat est ignoré).
 *
 * Toute table indexée par une valeur venue d'un module (champ, slug) est lue par clé
 * PROPRE (Object.hasOwn / Map) : « constructor » ou « __proto__ » ne valent rien.
 *
 * Le résultat s'écrit en un seul pas d'annulation (createGraph + champs de la graine).
 *
 * Résultats REGROUPÉS (v2.0, lib/resultLists.ts) : avec l'option `list`, les résultats
 * d'une paire (module, type d'entité) désignée ne deviennent pas des fiches mais des
 * LIGNES (`listed`) destinées à une « fiche de résultats ». Leur nœud est construit
 * (« virtuel ») mais jamais écrit ni compté dans le plafond ; aucun lien ne part d'un
 * nœud virtuel ni n'y arrive ; les détails d'un pivot virtuel (nom, pseudo du même
 * site) sont rangés dans sa ligne. Sans l'option, le comportement est exactement celui
 * d'avant (une fiche par résultat).
 *
 * Contre-vérification (add-ons de recherche de pseudonyme, username_sites) : un résultat
 * porte un verdict (`verification` : confirmé | douteux | non vérifié). Il devient le champ
 * « État » de la fiche créée (« Confirmé » / « À vérifier » — jamais de pourcentage de
 * confiance : la confiance reste dans les lignes, pour le tri) ; un résultat DOUTEUX n'est
 * jamais créé en fiche — il est toujours rangé en ligne (même sous le seuil de
 * regroupement), où l'utilisateur peut le juger. Une fiche DÉJÀ sur le tableau, créée par
 * le même module, dont la relance établit le verdict (confirmé ou douteux) voit son champ
 * « État » (ou l'ancien « Vérification ») mis à jour quand le BADGE change
 * (`verdictUpdates`) : la fiche ne contredit jamais le dernier contrôle.
 *
 * v2.0 — aperçu du profil (champs `profile_display_name`, `profile_bio`,
 * `profile_image_url`, `site_category` de la même URL que le profil) : jamais des entités
 * ni des détails. Il habille le pivot « compte » du groupe : la ligne (nom, présentation,
 * adresse de la photo, catégorie) ou la fiche de compte créée (titre = nom affiché, champ
 * « Bio », photo demandée ensuite via `previewImages`). Une fiche de compte est
 * reconnue par son titre OU par l'URL de son champ « Lien » (« Source » pour les fiches
 * plus anciennes) : renommée en « Alex Martin », elle n'est pas recréée à la relance.
 */
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import { findingFieldEntityType, moduleFieldDetailOverride } from '@shared/cosintModules'
import {
  cleanCategoryKey,
  cleanHandle,
  cleanPreviewImageUrl,
  cleanPreviewText,
  isPlaceholderImageUrl,
  PREVIEW_FIELD,
  PREVIEW_LIMITS
} from '@shared/profilePreview'
import { moduleNameKey, moduleNameVariants } from '@shared/moduleNames'
import type { BoardEdgeData, BoardNodeData, EntityField, ModuleResultChild, ModuleResultStatus } from '@/types'
import { makeEdgeData, makeEntityNode } from '@/sync/boardOps'
import { newId } from '@/lib/id'
import { AUTO_HEIGHT_KINDS } from '@/lib/nodeStyle'
import { entityNodeExtraHeight, entityNodeParts } from '@/lib/entityNodeLayout'
import { placeAround } from '@/lib/autoLayout'
import {
  ALWAYS_LISTED_TYPES,
  RESULT_CHILDREN_MAX,
  RESULT_LIST_MAX_ITEMS,
  RESULT_SITE_MAX,
  resultsCardHeight,
  resultStatusOf
} from '@/lib/resultListModel'
import { resultBadgeLabel, resultBadgeOf, stateFieldBadge } from '@/lib/resultState'
import { allTranslations, t } from '@/i18n'

/** Résultat destiné à une fiche de résultats au lieu de devenir une fiche (option `list`). */
export interface ListedFinding {
  slug: string
  /**
   * Nœud virtuel (jamais écrit) : type, titre, champs, eventDate comme s'il avait été
   * créé. null = entité DÉJÀ sur le tableau (réutilisée et liée comme d'habitude).
   */
  node: BoardNodeData | null
  type: string
  title: string
  site: string
  /** URL source http(s) du groupe, ou ''. */
  url: string
  /** Confiance en pourcentage entier 0..100, ou null. */
  confidence: number | null
  /** Champs « détail » posés sur le nœud virtuel (après ses champs de base), libellé humanisé + valeur. */
  extras: Array<{ label: string; value: string }>
  /** Détails de la même URL rangés sous ce pivot virtuel. */
  children: ModuleResultChild[]
  /** Parent réel autre que la graine (pivot du groupe), sinon null. Jamais un id virtuel. */
  from: string | null
  /** Autres parents réels (le même détail sous plusieurs pivots réels), sans doublon. */
  parents: string[]
  /** Verdict de la contre-vérification rapporté par l'outil ; null s'il n'en fait pas. */
  status: ModuleResultStatus | null
  /* v2.0 — aperçu du profil (pivot « compte » du groupe seulement), déjà nettoyé. */
  /** Nom affiché (≤ 80) — jamais égal au pseudo recherché. */
  displayName?: string
  /** Présentation (≤ 300). */
  bio?: string
  /** Adresse http(s) de la photo (≤ 500). */
  imageUrl?: string
  /** Clé de catégorie du site (WhatsMyName). */
  category?: string
  /** Pseudo recherché (cible de type pseudo), sur toutes les lignes de compte du rapport. */
  handle?: string
}

/**
 * Verdict de contre-vérification à reporter sur une fiche DÉJÀ sur le tableau (créée par
 * le même module) : valeur du champ « État » (ou de l'ancien « Vérification ») à écrire.
 */
export interface VerdictUpdate {
  nodeId: string
  status: ModuleResultStatus
  /** `fieldId` null = le champ n'existe pas encore sur la fiche : à ajouter. */
  fields: Array<{ fieldId: string | null; label: string; value: string }>
}

/**
 * v2.0 — ligne de synthèse datée d'un module (`lookup_summary`) posée sur la graine :
 * UN champ par module, « Synthèse — {module} » dans la langue de l'interface, dont la
 * valeur est REMPLACÉE à chaque recherche (jamais un champ de plus par relance).
 * `fieldId` null = le champ n'existe pas encore : à ajouter. Les anciens champs
 * « Lookup summary » restent tels quels.
 */
export interface SummaryUpdate {
  slug: string
  fieldId: string | null
  label: string
  value: string
}

/** Champ du rapport qui porte la synthèse datée d'un module. */
export const SUMMARY_FINDING_FIELD = 'lookup_summary'

/**
 * Gabarit « … {module} » rempli SANS motif de remplacement : un nom contenant « $& » ou
 * « $' » reste tel quel (replaceAll avec une chaîne interpréterait ces motifs).
 */
function fillModuleTemplate(template: string, moduleLabel: string): string {
  return template.split('{module}').join(moduleLabel)
}

/**
 * v2.0 (L7, §6.4) — libellés sous lesquels la ligne de synthèse d'un module a pu être écrite
 * sur la graine, sous forme de clés (moduleNameKey) : chaque traduction du gabarit
 * `modules.field.lookupSummary` (fr, en, pl) × chaque nom connu du module
 * (moduleNameVariants : table des noms dans les trois langues, `previousNames`, slug, puis
 * `moduleLabel`, le libellé de cette recherche). Une relance dans une autre langue, ou après
 * un renommage, retrouve donc la ligne existante au lieu d'en ajouter une seconde.
 * Le nom traduit au lancement (flow/useModuleRuns) et cette reconnaissance vont ENSEMBLE.
 */
export function summaryLabelKeys(slug: string, moduleLabel: string): Set<string> {
  const keys = new Set<string>()
  const names = moduleNameVariants(slug, moduleLabel)
  for (const template of allTranslations('modules.field.lookupSummary')) {
    for (const name of names) keys.add(moduleNameKey(fillModuleTemplate(template, name)))
  }
  return keys
}

export interface ModuleResultsPlan {
  nodes: BoardNodeData[]
  edges: BoardEdgeData[]
  /**
   * Champs texte à AJOUTER à la graine (attributs de la cible recherchée), déjà
   * dédupliqués contre ses champs actuels (même libellé et même valeur).
   */
  seedFields: EntityField[]
  /**
   * v2.0 — synthèse datée de chaque module, sur la graine (un champ par module, mis à
   * jour). planModuleRun la retire pour un module dont les résultats vont dans une fiche
   * de résultats : la synthèse vit alors dans la liste (en-tête de la fenêtre).
   */
  summaryUpdates: SummaryUpdate[]
  /**
   * Entités DÉJÀ présentes sur le tableau qui reçoivent un NOUVEAU lien (nombre
   * d'entités distinctes). Une entité retrouvée dont le lien existait déjà n'est pas
   * comptée ici : rien n'est écrit pour elle (cf. alreadyPresent).
   */
  linkedExisting: number
  /** Entités déjà présentes ET déjà liées : retrouvées, mais rien de nouveau à écrire. */
  alreadyPresent: number
  /** Résultats non repris (valeur vide, champ sans destination…), hors plafond. */
  skipped: number
  /**
   * Entités NON créées parce que le plafond (maxNodes) était atteint. Relancer la
   * recherche ajoute la suite : les entités déjà créées sont alors réutilisées.
   */
  capped: number
  /** Plafond appliqué à cette recherche (pour le message). */
  maxNodes: number
  /** Résultats rangés en lignes plutôt qu'en fiches (vide sans l'option `list`). */
  listed: ListedFinding[]
  /** Fiches RÉELLEMENT créées, par module et par type d'entité (seuil de regroupement). */
  stats: Array<{ slug: string; type: string; created: number }>
  /**
   * Fiches existantes dont le verdict de contre-vérification vient d'être établi ou a
   * changé (vide si rien à écrire). Même règle que pour les lignes d'une liste : seul un
   * VRAI verdict (confirmé, douteux) remplace ; une relance sans verdict ne touche à rien.
   */
  verdictUpdates: VerdictUpdate[]
  /**
   * v2.0 — fiches de compte CRÉÉES par ce plan dont le site donne une photo de profil :
   * adresse à télécharger après l'écriture (jamais un nœud virtuel, jamais une fiche
   * existante).
   */
  previewImages: Array<{ nodeId: string; imageUrl: string }>
}

export interface ModuleResultsOptions {
  /** Nom affiché de chaque module (libellé des liens) ; défaut = slug. */
  moduleNames?: Record<string, string>
  /** Plafond de nouvelles entités (défaut 60). */
  maxNodes?: number
  /**
   * Liens déjà présents sur le tableau : aucun lien n'est recréé entre la même
   * paire dans le même sens.
   */
  existingEdges?: Array<{ source: string; target: string }>
  /**
   * Résultats regroupés : true pour une paire (module, type d'entité) dont les résultats
   * deviennent des lignes (`listed`) au lieu de fiches. Absent = une fiche par résultat.
   *
   * Quelle que soit cette option, un résultat DOUTEUX (contre-vérification échouée) ne
   * devient JAMAIS une fiche : il est toujours rangé en ligne (`listed`).
   */
  list?: (slug: string, type: string) => boolean
}

/** Nombre maximal de nouvelles entités par défaut. */
export const MODULE_RESULTS_MAX_NODES = 60
/**
 * Listes d'infrastructure : nombre maximal d'entités par champ et par module ; le
 * reste est regroupé dans un seul champ texte (le tableau reste lisible).
 */
export const MODULE_RESULTS_LIST_CAPS: ReadonlyMap<string, number> = new Map([
  ['ip_address', 8],
  ['mx_host', 8],
  ['nameserver', 8],
  ['dns_record', 4]
])
/** Rang des types pivots d'un groupe d'URL (plus petit = prioritaire). */
const HUB_RANK: ReadonlyMap<string, number> = new Map([
  ['account_profile', 0],
  ['event', 1]
])
/** Champ dont la date devient la date d'événement d'une fuite créée. */
const EVENT_DATE_FIELD = 'breach_date'
/** Marge ajoutée à la hauteur stockée des nœuds à hauteur automatique (minimum). */
const AUTO_HEIGHT_MARGIN = 40
/** Écart entre les nœuds posés autour de la graine. */
const PLACE_GAP = 40
/**
 * Estimation de la hauteur AFFICHÉE d'une fiche entité (largeur par défaut) : elle
 * montre tous ses champs renseignés et grandit avec eux (AUTO_HEIGHT_KINDS). Valeurs
 * volontairement larges — surestimer espace un peu trop, sous-estimer fait se
 * chevaucher deux rangées.
 */
const CARD_HEAD_HEIGHT = 56
const CARD_TAGS_HEIGHT = 26
const CARD_FIELD_LINE_HEIGHT = 16
const CARD_FIELD_GAP = 3
const CARD_FIELD_CHARS_PER_LINE = 20
const CARD_SAFETY = 8

type EstimatedCard = Pick<BoardNodeData, 'fields' | 'tags' | 'height'> &
  Pick<Partial<BoardNodeData>, 'images' | 'results' | 'entityType' | 'title'>

/** Formes que peut prendre une photo de profil téléchargée après coup (lib/profilePhotoPlan). */
const PENDING_PHOTO_DISPLAYS = ['avatar', 'banner'] as const

/**
 * Hauteur estimée (px) d'une fiche entité créée, d'après ce qu'elle montre : images
 * (photo de profil, bannière, couverture), « @pseudo » et présentation d'un compte
 * (lib/entityNodeLayout.ts, mêmes règles que le rendu), puis les champs de la grille.
 *
 * v2.0 — `pendingPhoto` : la fiche peut encore recevoir sa photo de profil (téléchargée
 * APRÈS l'écriture de la recherche). On réserve le pire cas : une photo large devient une
 * bannière (+72 px) et ferait sinon chevaucher la fiche posée en dessous. Une forme déjà
 * affichée sur la fiche n'est jamais remplacée par la photo : elle n'est pas comptée.
 */
export function estimateEntityCardHeight(node: EstimatedCard, options: { pendingPhoto?: boolean } = {}): number {
  const height = estimateShownCardHeight(node)
  if (!options.pendingPhoto || node.results) return height
  const images = node.images ?? []
  let worst = height
  for (const display of PENDING_PHOTO_DISPLAYS) {
    if (images.some((image) => image.display === display)) continue
    worst = Math.max(worst, estimateShownCardHeight({ ...node, images: [{ hash: '', display }, ...images] }))
  }
  return worst
}

/** Hauteur estimée de la fiche telle qu'elle est (voir `estimateEntityCardHeight`). */
function estimateShownCardHeight(node: EstimatedCard): number {
  // Fiche de résultats : hauteur d'après sa liste (photos, états, catégories ou aperçu).
  if (node.results) return Math.max(node.height + AUTO_HEIGHT_MARGIN, resultsCardHeight(node.results))
  let height = CARD_HEAD_HEIGHT + CARD_SAFETY + entityNodeExtraHeight(node)
  if ((node.tags ?? []).length > 0) height += CARD_TAGS_HEIGHT
  for (const field of entityNodeParts(node).fields) {
    let lines = 0
    for (const line of field.value.split('\n')) {
      lines += Math.max(1, Math.ceil(line.length / CARD_FIELD_CHARS_PER_LINE))
    }
    height += lines * CARD_FIELD_LINE_HEIGHT + CARD_FIELD_GAP
  }
  return Math.max(node.height + AUTO_HEIGHT_MARGIN, height)
}

const HTTP_RE = /^https?:\/\/[^\s]+$/i

/** URL http(s) nettoyée, ou null. */
export function httpUrl(value: string | undefined | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return HTTP_RE.test(trimmed) ? trimmed : null
}

/**
 * Titre normalisé pour la déduplication : espaces retirés, insensible à la casse ;
 * pour une URL, barres obliques finales retirées (le schéma est déjà en minuscules).
 */
export function normalizeTitle(value: string): string {
  let out = value.trim().toLowerCase()
  if (/^https?:\/\//.test(out)) out = out.replace(/\/+$/, '')
  return out
}

/** Domaine : point final retiré ; nom internationalisé → forme IDNA (punycode). */
function canonicalDomain(value: string): string {
  const host = value.replace(/\.+$/, '')
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7f]/.test(host) || !/^[^\s/@:?#\\]+$/.test(host)) return host
  try {
    return new URL(`http://${host}`).hostname || host
  } catch {
    return host
  }
}

/** Numéro : chiffres seuls, « + » initial conservé, préfixe « 00 » → « + ». */
export function canonicalPhone(value: string): string {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (!digits) return trimmed.toLowerCase()
  if (trimmed.startsWith('+')) return `+${digits}`
  if (digits.startsWith('00')) return `+${digits.slice(2)}`
  return digits
}

/**
 * Deux saisies du MÊME numéro : identiques une fois canonisées, ou l'une au format
 * national (préfixe 0 facultatif) et l'autre international (+ indicatif de 1 à 3
 * chiffres suivi du numéro national).
 */
export function samePhone(a: string, b: string): boolean {
  const x = canonicalPhone(a)
  const y = canonicalPhone(b)
  if (x === y) return true
  const intl = x.startsWith('+') ? x : y.startsWith('+') ? y : null
  const nat = intl === x ? y : x
  if (!intl || nat.startsWith('+') || !/^\d+$/.test(nat)) return false
  const national = nat.replace(/^0/, '')
  const cc = intl.length - 1 - national.length
  return national.length >= 6 && cc >= 1 && cc <= 3 && intl.endsWith(national)
}

/**
 * URL de profil (déjà en minuscules) : schéma http/https, préfixe « www. » / « m. » et
 * « / » finaux retirés — « https://www.instagram.com/x/ », « instagram.com/x » et
 * « https://m.instagram.com/x » désignent le même compte. Une valeur qui n'est pas
 * une URL hôte/chemin reste telle quelle.
 */
function canonicalProfileUrl(value: string): string {
  const m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z0-9-]{2,}(?::\d{1,5})?)(\/[^?#\s]*)?(\?[^#\s]*)?(#\S*)?$/.exec(value)
  if (!m) return value
  const host = m[1].replace(/^(?:www|m)\./, '')
  const path = (m[2] ?? '').replace(/\/+$/, '')
  return `${host}${path}${m[3] ?? ''}${m[4] ?? ''}`
}

/** Clé de déduplication selon le type d'entité (titre normalisé puis canonisé). */
export function entityKey(type: string, title: string): string {
  const base = normalizeTitle(title)
  if (type === 'username') return base.replace(/^@/, '')
  if (type === 'domain_name') return canonicalDomain(base)
  if (type === 'phone_number') return canonicalPhone(base)
  if (type === 'account_profile') return canonicalProfileUrl(base)
  return base
}

/** « followers_count » → « Followers count ». */
export function humanizeField(field: string): string {
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : field
}

/** « 2013-10-04 » ou ISO complet → epoch ms (UTC) ; null si invalide. */
export function parseFindingDate(value: string): number | null {
  const trimmed = value.trim()
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (day) {
    const ms = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    const check = new Date(ms)
    return check.getUTCMonth() === Number(day[2]) - 1 && check.getUTCDate() === Number(day[3]) ? ms : null
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) return null
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? ms : null
}

/** Confiance (0..1 ou 0..100) → pourcentage entier 0..100 ; null si illisible. */
export function confidencePercent(confidence: unknown): number | null {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return null
  const percent = confidence <= 1 ? confidence * 100 : confidence
  return Math.round(Math.min(100, Math.max(0, percent)))
}

function textField(label: string, value: string, author: string, now: number): EntityField {
  return { id: newId(), label, kind: 'text', value, updatedBy: author, updatedAt: now }
}

function urlField(label: string, value: string, author: string, now: number): EntityField {
  return { id: newId(), label, kind: 'url', value, updatedBy: author, updatedAt: now }
}

/** Champ « État » (« Confirmé » / « À vérifier ») d'un verdict, ou null (aucun verdict = aucun champ). */
function stateField(status: ModuleResultStatus | null, author: string, now: number): EntityField | null {
  const badge = resultBadgeOf(status)
  return badge === null ? null : textField(t('modules.field.state'), resultBadgeLabel(badge), author, now)
}

/**
 * Fiche d'un résultat (tout type SAUF les comptes, cf. buildAccountNode), telle qu'elle
 * est créée sur le tableau : entité du type visé (gabarit du type), étiquette du module,
 * champ URL « Source » et, si l'outil a contre-vérifié, champ « État ». Jamais de champ
 * « Confiance » (v2.0 : aucun pourcentage affiché). Utilisée par la recherche ET par la
 * sortie d'une ligne d'une fiche de résultats (lib/resultLists) : les deux chemins créent
 * exactement la même fiche.
 */
export function buildFindingNode(
  type: string,
  title: string,
  tag: string,
  sourceUrl: string | null,
  author: string,
  now: number,
  at: { x: number; y: number },
  /** Verdict de la contre-vérification : champ « État » de la fiche ; null/absent = aucun champ. */
  status: ModuleResultStatus | null = null
): BoardNodeData {
  const fields: EntityField[] = []
  if (sourceUrl) fields.push(urlField(t('modules.field.source'), sourceUrl, author, now))
  const state = stateField(status, author, now)
  if (state) fields.push(state)
  const node = makeEntityNode({ entityType: type, x: at.x, y: at.y, title, tags: [tag] }, author)
  node.fields = [...node.fields, ...fields]
  return node
}

/** Données d'une fiche de compte (ligne d'une liste ou résultat d'une recherche). */
export interface AccountCardInput {
  /** Site / plateforme renvoyé par l'outil ('' = inconnu). */
  site: string
  /** Pseudo recherché (sans « @ »). */
  handle?: string
  /** Lien http(s) du profil (champ « Lien »), ou null. */
  url: string | null
  displayName?: string
  bio?: string
  status: ModuleResultStatus | null
  /** Titre de repli quand il n'y a ni nom, ni pseudo, ni lien (le titre de la ligne). */
  fallbackTitle?: string
}

/**
 * Nom affiché utilisable comme titre : '' s'il est vide ou s'il redit le pseudo (casse
 * ignorée, « @ » de tête ignoré) — sinon le titre ne serait que « god » (décision 4). Le
 * pseudo tel que le site l'a reçu compte aussi : un site qui retire « . » ou « - » du
 * pseudo cherche « alexmartin » pour « alex.martin » (Maigret, username_sites) ; un nom
 * égal au pseudo privé de quelques signes (jamais d'une lettre ni d'un chiffre) est donc
 * écarté. « Alex Martin » (espace absente du pseudo) reste un vrai nom.
 */
export function usableDisplayName(displayName: string | undefined, handle: string | undefined): string {
  const name = typeof displayName === 'string' ? displayName.trim() : ''
  if (name === '') return ''
  return handle && isHandleForm(name, handle) ? '' : name
}

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}\p{M}]/u

/**
 * true si `name` est le pseudo `handle` (casse et « @ » de tête ignorés), éventuellement
 * privé de signes (caractères qui ne sont ni lettre, ni chiffre, ni marque) — jamais d'une
 * lettre ou d'un chiffre.
 */
function isHandleForm(name: string, handle: string): boolean {
  const bare = (value: string): string[] => Array.from(value.trim().replace(/^@/, '').toLowerCase())
  const n = bare(name)
  const h = bare(handle)
  if (n.length === 0 || h.length === 0 || n.length > h.length) return false
  let j = 0
  for (const ch of h) {
    if (j < n.length && n[j] === ch) j++
    else if (LETTER_OR_DIGIT_RE.test(ch)) return false
  }
  return j === n.length
}

/**
 * Titre d'une fiche de compte : le nom affiché ; sinon « Reddit — @god » (site et pseudo
 * connus) ; sinon « @god » ; sinon le lien ; sinon le titre de repli.
 */
export function accountCardTitle(input: AccountCardInput): string {
  const name = usableDisplayName(input.displayName, input.handle)
  if (name !== '') return name
  const site = input.site.slice(0, RESULT_SITE_MAX).trim()
  const handle = (input.handle ?? '').trim().replace(/^@/, '')
  if (site !== '' && handle !== '') return t('modules.results.accountTitle', { site, handle })
  if (handle !== '') return `@${handle}`
  return input.url ?? input.fallbackTitle ?? ''
}

/**
 * v2.0 — fiche d'un COMPTE, la même pour la recherche (fiche créée) et pour la sortie
 * d'une ligne : titre = nom affiché (accountCardTitle), puis, dans cet ordre et seulement
 * s'ils ont une valeur, les champs « Plateforme », « Pseudo » (sans @), « Lien » (URL),
 * « Bio » (texte long) et « État ». Ni « Source » ni « Confiance ». Les champs « détail »
 * de l'outil suivent (ajoutés par l'appelant).
 */
export function buildAccountNode(
  input: AccountCardInput,
  tag: string,
  author: string,
  now: number,
  at: { x: number; y: number }
): BoardNodeData {
  const node = makeEntityNode(
    // `fields: []` explicite : le gabarit du type ne pose aucun champ vide.
    { entityType: 'account_profile', x: at.x, y: at.y, title: accountCardTitle(input), fields: [], tags: [tag] },
    author
  )
  const fields: EntityField[] = []
  const site = input.site.slice(0, RESULT_SITE_MAX).trim()
  if (site !== '') fields.push(textField(t('field.platform'), site, author, now))
  const handle = (input.handle ?? '').trim().replace(/^@/, '')
  if (handle !== '') fields.push(textField(t('modules.field.handle'), handle, author, now))
  if (input.url) fields.push(urlField(t('modules.field.link'), input.url, author, now))
  const bio = typeof input.bio === 'string' ? input.bio.trim() : ''
  if (bio !== '') fields.push({ id: newId(), label: t('modules.field.bio'), kind: 'longtext', value: bio, updatedBy: author, updatedAt: now })
  const state = stateField(input.status, author, now)
  if (state) fields.push(state)
  node.fields = fields
  return node
}

/** Libellés (toutes langues) du champ qui porte l'URL d'une fiche de compte : « Lien », puis l'ancien « Source ». */
let accountUrlLabels: ReadonlySet<string> | null = null

/**
 * v2.0 — URL du profil d'une fiche de compte : le premier champ URL libellé « Lien » ou
 * « Source » (toutes langues) dont la valeur est http(s) ; null sinon. Seconde clé
 * d'identité d'une fiche de compte (son titre peut être le nom affiché).
 */
export function accountProfileUrl(node: Pick<BoardNodeData, 'fields'>): string | null {
  accountUrlLabels ??= new Set([...allTranslations('modules.field.link'), ...allTranslations('modules.field.source')])
  return firstUrlField(node, accountUrlLabels)
}

/** Premier champ URL http(s) de `node` dont le libellé (rogné) est dans `labels`, ou null. */
function firstUrlField(node: Pick<BoardNodeData, 'fields'>, labels: ReadonlySet<string>): string | null {
  for (const field of node.fields ?? []) {
    if (field.kind !== 'url' || typeof field.label !== 'string' || !labels.has(field.label.trim())) continue
    const url = httpUrl(field.value)
    if (url !== null) return url
  }
  return null
}

let linkLabels: ReadonlySet<string> | null = null
let sourceLabels: ReadonlySet<string> | null = null

/**
 * v2.0 — index d'identité, la PREMIÈRE entité qui prend une clé la garde, par ordre de
 * priorité : (1) le « Lien » des fiches de compte (leur identité, le titre n'étant que le
 * nom affiché), (2) les titres, (3) la « Source » des fiches de compte plus anciennes.
 * Un nom affiché qui ressemble à l'URL d'un autre profil ne prend donc jamais la place de
 * la fiche de ce profil, et la « Source » d'une ancienne fiche (page d'où venait le
 * résultat) jamais celle de l'entité dont c'est le titre. Même index (type + clé canonique
 * entityKey → id) pour la recherche (moduleResultsToGraph) et l'état « sur le tableau »
 * des lignes (lib/resultLists). Fiches de résultats exclues.
 */
export function buildEntityIdentityIndex(nodes: readonly BoardNodeData[]): Map<string, string> {
  linkLabels ??= new Set(allTranslations('modules.field.link'))
  sourceLabels ??= new Set(allTranslations('modules.field.source'))
  const byKey = new Map<string, string>()
  const entities = nodes.filter((node) => node.kind === 'entity' && !!node.entityType && !node.results)
  const put = (type: string, title: string, id: string): void => {
    const key = `${type}\u0000${entityKey(type, title)}`
    if (!byKey.has(key)) byKey.set(key, id)
  }
  for (const node of entities) {
    if (node.entityType !== 'account_profile') continue
    const link = firstUrlField(node, linkLabels)
    if (link !== null) put('account_profile', link, node.id)
  }
  for (const node of entities) if (node.title) put(node.entityType as string, node.title, node.id)
  for (const node of entities) {
    if (node.entityType !== 'account_profile') continue
    const source = firstUrlField(node, sourceLabels)
    if (source !== null) put('account_profile', source, node.id)
  }
  return byKey
}

/** Libellés (toutes langues) d'un champ d'état : « État » et l'ancien « Vérification ». */
let stateLabels: ReadonlySet<string> | null = null

/**
 * Champ à écrire sur une fiche existante pour qu'elle porte `status` : valeur changée du
 * champ d'état présent (« État », ou l'ancien « Vérification », libellé gardé tel quel),
 * ou champ « État » à ajouter (fiche créée avant la contre-vérification). Libellés et
 * valeurs sont reconnus dans TOUTES les langues (fiche créée par un pair en anglais).
 * Rien n'est réécrit quand le BADGE est déjà le même : un ancien « Non vérifié » ou
 * « Douteux » dit déjà « À vérifier ». [] = la fiche dit déjà la même chose.
 */
export function verdictFieldUpdates(
  node: Pick<BoardNodeData, 'fields'>,
  status: ModuleResultStatus
): VerdictUpdate['fields'] {
  const badge = resultBadgeOf(status)
  if (badge === null) return []
  stateLabels ??= new Set([...allTranslations('modules.field.state'), ...allTranslations('modules.field.verification')])
  const labels = stateLabels
  const fields = node.fields ?? []
  // Le champ d'état reconnu (valeur connue) d'abord, sinon le premier champ texte qui en porte le libellé.
  const field =
    fields.find((f) => stateFieldBadge(f) !== null) ??
    fields.find((f) => f.kind === 'text' && typeof f.label === 'string' && labels.has(f.label.trim()))
  const value = resultBadgeLabel(badge)
  if (!field) return [{ fieldId: null, label: t('modules.field.state'), value }]
  if (stateFieldBadge(field) === badge) return []
  return [{ fieldId: field.id, label: field.label, value }]
}

/**
 * Ajoute un champ texte « détail » à une fiche créée (sans doublon libellé + valeur).
 * Même règle pour la recherche et pour la sortie d'une ligne.
 */
export function addDetailField(target: BoardNodeData, label: string, value: string, author: string, now: number): void {
  if (target.fields.some((f) => f.label === label && f.value === value)) return
  target.fields.push(textField(label, value, author, now))
}

/**
 * Pose `created` autour de `origin` sans chevaucher aucun nœud de `existing` (ni de
 * `also` : nœuds déjà placés dans le même plan). Modifie x / y des nœuds de `created`.
 *
 * Une fiche entité DÉJÀ sur le tableau n'a que sa hauteur minimale en mémoire (la
 * hauteur affichée n'est jamais écrite dans le document) : même estimation que pour
 * les fiches créées, sinon un second résultat se pose sur les fiches hautes du premier.
 *
 * v2.0 — `pendingPhotos` : ids des fiches (créées ou déjà placées dans le plan) qui
 * peuvent encore recevoir une photo de profil ; leur hauteur réserve le pire cas.
 */
export function placeCreated(
  origin: BoardNodeData,
  created: BoardNodeData[],
  existing: BoardNodeData[],
  also: BoardNodeData[] = [],
  pendingPhotos: ReadonlySet<string> = new Set()
): void {
  if (created.length === 0) return
  const sizeOf = (node: BoardNodeData): { width: number; height: number } => ({
    width: node.width,
    height:
      node.kind === 'entity'
        ? estimateEntityCardHeight(node, { pendingPhoto: pendingPhotos.has(node.id) })
        : AUTO_HEIGHT_KINDS.has(node.kind)
          ? node.height + AUTO_HEIGHT_MARGIN
          : node.height
  })
  const originSize = sizeOf(origin)
  // Zones : celles qui contiennent la graine (centre) restent libres — les résultats
  // peuvent y rejoindre la graine ; toute AUTRE zone est un obstacle, sinon un résultat
  // posé dessus en deviendrait membre (appartenance géométrique, cf. nodesOnZone).
  const cx = origin.x + originSize.width / 2
  const cy = origin.y + originSize.height / 2
  const holdsOrigin = (zone: BoardNodeData): boolean =>
    cx >= zone.x && cx <= zone.x + zone.width && cy >= zone.y && cy <= zone.y + zone.height
  const obstacles = [...existing, ...also]
    .filter((node) => node.id !== origin.id && !(node.kind === 'group' && holdsOrigin(node)))
    .map((node) => ({ x: node.x, y: node.y, ...sizeOf(node) }))
  const positions = placeAround(
    { id: origin.id, x: origin.x, y: origin.y, ...originSize },
    created.map((node) => ({
      id: node.id,
      // Largeur PROPRE du nœud (fiche de résultats neuve : 340 px), jamais une largeur par défaut.
      width: node.width,
      // Hauteur estimée d'après les champs visibles (une fuite HIBP, un profil GitHub
      // dépassent largement la hauteur minimale) : les rangées ne se recouvrent pas.
      height: estimateEntityCardHeight(node, { pendingPhoto: pendingPhotos.has(node.id) })
    })),
    obstacles,
    { gap: PLACE_GAP }
  )
  for (const node of created) {
    const position = positions.get(node.id)
    if (position) {
      node.x = position.x
      node.y = position.y
    }
  }
}

/** Type d'entité visé par un champ de résultat (null = champ « détail »). */
function targetEntityType(field: string): string | null {
  const type = findingFieldEntityType(field)
  if (!type) return null
  // Pas de nœud image distant : l'avatar devient une simple entité URL.
  return type === 'image' ? 'url' : type
}

/** Titre de l'entité créée pour un résultat (null = inexploitable). */
function findingTitle(finding: ModuleFinding, entityType: string, field: string): string | null {
  const value = typeof finding.value === 'string' ? finding.value.trim() : ''
  if (entityType === 'account_profile') {
    return httpUrl(value) ?? httpUrl(finding.url) ?? (value || null)
  }
  if (findingFieldEntityType(field) === 'image') return httpUrl(value)
  return value || null
}

function hubRank(type: string | null): number {
  return type !== null && HUB_RANK.has(type) ? (HUB_RANK.get(type) as number) : HUB_RANK.size
}

/** Champs de l'aperçu du profil (jamais des entités, jamais des détails). */
const PREVIEW_FIELDS: ReadonlySet<string> = new Set<string>(Object.values(PREVIEW_FIELD))

/** Aperçu d'un groupe d'URL, nettoyé ('' = absent). */
interface GroupPreview {
  displayName: string
  bio: string
  imageUrl: string
  category: string
}

/**
 * Aperçu d'un groupe d'URL : pour chaque sorte, la PREMIÈRE valeur non vide une fois
 * nettoyée (règles partagées shared/profilePreview). Un nom affiché qui redit le pseudo
 * recherché est écarté. null = le groupe n'en a aucun.
 */
function groupPreview(findings: ModuleFinding[], handle: string): GroupPreview | null {
  const out: GroupPreview = { displayName: '', bio: '', imageUrl: '', category: '' }
  for (const finding of findings) {
    if (!PREVIEW_FIELDS.has(finding.field)) continue
    const value = finding.value
    if (finding.field === PREVIEW_FIELD.displayName) {
      if (out.displayName === '') out.displayName = usableDisplayName(cleanPreviewText(value, PREVIEW_LIMITS.name), handle)
    } else if (finding.field === PREVIEW_FIELD.bio) {
      if (out.bio === '') out.bio = cleanPreviewText(value, PREVIEW_LIMITS.bio)
    } else if (finding.field === PREVIEW_FIELD.imageUrl) {
      // Image générique du site (avatar par défaut, invité) : jamais un aperçu.
      if (out.imageUrl === '') {
        const imageUrl = cleanPreviewImageUrl(value)
        if (!isPlaceholderImageUrl(imageUrl)) out.imageUrl = imageUrl
      }
    } else if (finding.field === PREVIEW_FIELD.category) {
      if (out.category === '') out.category = cleanCategoryKey(typeof value === 'string' ? value.trim() : value)
    }
  }
  return out.displayName || out.bio || out.imageUrl || out.category ? out : null
}

/** Pivot d'un groupe d'URL : la graine, une entité créée, ou une entité existante. */
type Hub = { id: string; node: BoardNodeData | null; isSeed: boolean }

export function moduleResultsToGraph(
  seed: BoardNodeData,
  report: LookupReport,
  existing: BoardNodeData[],
  author: string,
  opts: ModuleResultsOptions = {}
): ModuleResultsPlan {
  const maxNodes = Math.max(0, Math.floor(opts.maxNodes ?? MODULE_RESULTS_MAX_NODES))
  const now = Date.now()
  const created: BoardNodeData[] = []
  const createdIds = new Set<string>()
  const edges: BoardEdgeData[] = []
  const seedFields: EntityField[] = []
  const summaryUpdates: SummaryUpdate[] = []
  const reusedExisting = new Set<string>()
  let skipped = 0
  let capped = 0
  const wantsList = opts.list
  const listed: ListedFinding[] = []
  const statCounts = new Map<string, { slug: string; type: string; created: number }>()
  const verdictUpdates = new Map<string, VerdictUpdate>()
  const previewImages: ModuleResultsPlan['previewImages'] = []
  /** Pseudo recherché (cible de type pseudo) : posé sur chaque compte du rapport. */
  const reportHandle = report.target?.kind === 'username' ? cleanHandle(report.target.value) : ''
  let existingById: Map<string, BoardNodeData> | null = null
  /**
   * Fiche DÉJÀ sur le tableau retrouvée avec un vrai verdict : son champ d'état est mis à
   * jour, à condition qu'elle vienne du même module (étiquette) — jamais une fiche de
   * l'utilisateur. Le premier verdict du rapport pour une fiche gagne.
   */
  const noteVerdict = (id: string, tag: string, status: ModuleResultStatus): void => {
    if (verdictUpdates.has(id)) return
    if (existingById === null) existingById = new Map(existing.map((node) => [node.id, node]))
    const node = existingById.get(id)
    if (!node || node.kind !== 'entity' || node.results || !(node.tags ?? []).includes(tag)) return
    const fields = verdictFieldUpdates(node, status)
    if (fields.length > 0) verdictUpdates.set(id, { nodeId: id, status, fields })
  }

  // Index de déduplication : type + titre normalisé → id. Une fiche de compte y figure
  // AUSSI sous l'URL de son champ « Lien » / « Source » (titre = nom affiché, F7), avec
  // les priorités de buildEntityIdentityIndex. Une fiche de résultats n'est pas une entité
  // trouvée : jamais réutilisée. La graine se reconnaît elle-même, même absente de `existing`.
  const keyOf = (type: string, title: string): string => `${type}\u0000${entityKey(type, title)}`
  const index = buildEntityIdentityIndex([...existing, seed])
  const createdById = new Map<string, BoardNodeData>()
  /**
   * Nœud d'un résultat : fiche de compte (D6) pour un profil — avec l'aperçu du groupe
   * quand il en est le pivot —, fiche ordinaire pour tout autre type.
   */
  const makeNode = (
    type: string,
    title: string,
    tag: string,
    site: string,
    sourceUrl: string | null,
    status: ModuleResultStatus | null,
    preview: GroupPreview | null
  ): BoardNodeData => {
    if (type !== 'account_profile') return buildFindingNode(type, title, tag, sourceUrl, author, now, seed, status)
    return buildAccountNode(
      {
        site,
        handle: reportHandle || undefined,
        url: httpUrl(title) ?? sourceUrl,
        displayName: preview?.displayName || undefined,
        bio: preview?.bio || undefined,
        status,
        fallbackTitle: title
      },
      tag,
      author,
      now,
      seed
    )
  }
  /** Ligne d'un résultat rangé : pseudo (comptes) et aperçu du groupe (pivot seulement). */
  const decorateLine = (line: ListedFinding, preview: GroupPreview | null): void => {
    if (line.type === 'account_profile' && reportHandle !== '') line.handle = reportHandle
    if (!preview) return
    if (preview.displayName) line.displayName = preview.displayName
    if (preview.bio) line.bio = preview.bio
    if (preview.imageUrl) line.imageUrl = preview.imageUrl
    if (preview.category) line.category = preview.category
  }

  // Liens : jamais deux fois la même paire dans le même sens.
  const pairKey = (source: string, target: string): string => `${source}\u0000${target}`
  const pairs = new Set<string>((opts.existingEdges ?? []).map((e) => pairKey(e.source, e.target)))
  const addEdge = (source: string, target: string, label: string): void => {
    if (source === target) return
    const key = pairKey(source, target)
    if (pairs.has(key)) return
    pairs.add(key)
    edges.push(makeEdgeData({ source, target, relationType: 'associated', label }, author))
  }

  /** Ajoute un champ texte (sans doublon libellé + valeur) à une entité créée. */
  const addDetail = (target: BoardNodeData, label: string, value: string): void => {
    addDetailField(target, label, value, author, now)
  }
  /** Ajoute un champ texte à la graine (contre ses champs actuels ET ceux déjà prévus). */
  const addSeedDetail = (label: string, value: string): void => {
    const same = (f: EntityField): boolean => f.label === label && f.value === value
    if ((seed.fields ?? []).some(same) || seedFields.some(same)) return
    seedFields.push(textField(label, value, author, now))
  }
  /**
   * Synthèse datée d'un module sur la graine : son champ « Synthèse — {module} » est mis à
   * jour, ou ajouté s'il n'existe pas encore. Le libellé existant est reconnu dans toutes
   * les langues ET sous tous les noms du module (summaryLabelKeys), puis GARDÉ tel quel.
   */
  const addSeedSummary = (slug: string, moduleLabel: string, value: string): void => {
    const text = value.trim()
    if (text === '' || summaryUpdates.some((update) => update.slug === slug)) return
    const labels = summaryLabelKeys(slug, moduleLabel)
    const current = (seed.fields ?? []).find(
      (field) => field.kind === 'text' && typeof field.label === 'string' && labels.has(moduleNameKey(field.label))
    )
    if (current?.value === text) return
    summaryUpdates.push({
      slug,
      fieldId: current?.id ?? null,
      label: current?.label ?? fillModuleTemplate(t('modules.field.lookupSummary'), moduleLabel),
      value: text
    })
  }

  const moduleNames = opts.moduleNames ?? {}
  for (const outcome of report.outcomes ?? []) {
    if (!outcome || !Array.isArray(outcome.findings) || outcome.findings.length === 0) continue
    const slug = outcome.slug
    const tag = `module:${slug}`
    const label = Object.hasOwn(moduleNames, slug) ? moduleNames[slug] : slug
    /** Entités placées par champ « liste » pour ce module (plafond MODULE_RESULTS_LIST_CAPS). */
    const listCounts = new Map<string, number>()
    /**
     * Nœuds VIRTUELS de ce module (id → ligne) : résultats rangés en lignes. Propres au
     * module : leurs entrées d'index sont retirées à la fin (un autre module du même
     * rapport ne doit jamais prendre un id virtuel pour une fiche).
     */
    const virtual = new Map<string, { line: ListedFinding; base: number }>()
    const virtualKeys: string[] = []

    // Regroupement par URL (ordre de première apparition).
    const groups = new Map<string, ModuleFinding[]>()
    for (const raw of outcome.findings) {
      if (!raw) continue
      // Champ désignant un tiers pour CE module : renommé, il devient un « détail ».
      const override = moduleFieldDetailOverride(slug, raw.field)
      const finding = override ? { ...raw, field: override } : raw
      const url = typeof finding.url === 'string' ? finding.url : ''
      const list = groups.get(url)
      if (list) list.push(finding)
      else groups.set(url, [finding])
    }

    for (const [url, findings] of groups) {
      const sourceUrl = httpUrl(url)
      // Aperçu du profil de ce groupe (même URL que le profil) : il habille le pivot.
      const preview = groupPreview(findings, reportHandle)
      // Pivots d'abord (profil, puis fuite) : les détails de la même URL s'y rattachent.
      const mapped = findings
        .map((finding, order) => ({ finding, order, type: targetEntityType(finding.field) }))
        .sort((a, b) => hubRank(a.type) - hubRank(b.type) || a.order - b.order)
      let hub: Hub | null = null
      /** Un pivot existait dans ce groupe mais n'a pas pu être placé (plafond, titre vide). */
      let hubLost = false
      const details: string[] = []
      /** Lignes « déjà sur le tableau » de ce groupe (id réel → ligne), pour leur parent. */
      const listedExisting = new Map<string, ListedFinding>()
      const extras: Array<{ field: string; value: string }> = []
      const overflow = new Map<string, string[]>()

      for (const { finding, type } of mapped) {
        // Aperçu du profil : ni entité, ni détail, ni compté comme ignoré (simple habillage,
        // posé sur le pivot du groupe ci-dessous).
        if (PREVIEW_FIELDS.has(finding.field)) continue
        if (!type) {
          const value = typeof finding.value === 'string' ? finding.value.trim() : ''
          if (value) extras.push({ field: finding.field, value })
          else skipped++
          continue
        }
        const isHubType = HUB_RANK.has(type)
        const title = findingTitle(finding, type, finding.field)
        if (!title) {
          if (isHubType && !hub) hubLost = true
          skipped++
          continue
        }
        const cap = MODULE_RESULTS_LIST_CAPS.get(finding.field)
        if (cap !== undefined) {
          const count = listCounts.get(finding.field) ?? 0
          if (count >= cap) {
            const rest = overflow.get(finding.field)
            if (rest) {
              if (!rest.includes(title)) rest.push(title)
            } else overflow.set(finding.field, [title])
            continue
          }
          listCounts.set(finding.field, count + 1)
        }
        if (
          type === 'phone_number' &&
          seed.kind === 'entity' &&
          seed.entityType === 'phone_number' &&
          typeof seed.title === 'string' &&
          samePhone(seed.title, title)
        ) {
          // Le numéro cliqué, renvoyé sous une autre forme (E.164) : c'est la graine.
          if (normalizeTitle(seed.title) !== normalizeTitle(title)) {
            addSeedDetail(humanizeField(finding.field), title)
          } else skipped++
          continue
        }
        const key = keyOf(type, title)
        let id = index.get(key) ?? null
        if (id === seed.id) {
          // Le résultat redit la graine elle-même : rien à créer ; si c'est un pivot,
          // la graine devient le pivot du groupe (ses détails vont sur la graine).
          if (isHubType && !hub) hub = { id: seed.id, node: null, isSeed: true }
          skipped++
          continue
        }
        const confidence = confidencePercent(finding.confidence)
        // Détail d'un pivot VIRTUEL (ligne) : rangé dans la ligne, quel que soit son type
        // et qu'il existe déjà ou non. Ni nœud, ni lien, ni inscription dans l'index (la
        // même valeur sous un pivot réel plus loin doit pouvoir devenir une vraie fiche).
        const hubLine: ListedFinding | null = hub ? (virtual.get(hub.id)?.line ?? null) : null
        if (hubLine && !isHubType) {
          const same = hubLine.children.some((child) => child.type === type && keyOf(child.type, child.title) === key)
          if (same) skipped++
          else if (hubLine.children.length < RESULT_CHILDREN_MAX) hubLine.children.push({ type, title, confidence })
          else skipped++
          continue
        }
        const known: { line: ListedFinding; base: number } | undefined = id ? virtual.get(id) : undefined
        if (id && known) {
          // Type TOUJOURS listé (candidats d'une recherche par nom) : même texte mais AUTRE
          // fiche à la source (lien différent), donc une autre personne et non le même
          // résultat revu. Les lignes se reconnaissent à leur texte : celle-ci ne peut pas
          // être rangée. Elle est COMPTÉE (« N résultats ignorés »), jamais perdue sans
          // message. Le module doit rendre un texte unique par fiche (person_name_search
          // termine chaque ligne par la source et le numéro de la fiche).
          if (ALWAYS_LISTED_TYPES.has(type) && known.line.url !== (sourceUrl ?? '')) skipped++
          // Déjà rangé en ligne par CE module : pas de seconde ligne ; un pivot retrouvé
          // dans un autre groupe d'URL y redevient le pivot (ses détails vont dans SA ligne).
          if (isHubType && !hub) hub = { id, node: known.line.node, isSeed: false }
          // Détail retrouvé sous un AUTRE pivot : son parent réel de ce groupe est noté plus bas.
          else if (!isHubType && !details.includes(id)) details.push(id)
          continue
        }
        const status = resultStatusOf(finding.verification)
        // Un résultat douteux n'est jamais créé en fiche : il reste dans une liste, où
        // l'utilisateur le voit, le juge et peut le sortir lui-même.
        const toList = status === 'doubtful' || (wantsList !== undefined && wantsList(slug, type) === true)
        const site = typeof finding.site === 'string' ? finding.site : ''
        /** Ce résultat devient le pivot du groupe : l'aperçu du groupe est le sien. */
        const hubPreview = isHubType && !hub ? preview : null
        if (id) {
          if (!createdIds.has(id)) reusedExisting.add(id)
          const mine = createdById.get(id)
          if (mine && !mine.tags.includes(tag)) mine.tags.push(tag)
          // Fiche créée par une recherche précédente (ou sortie d'une liste) : elle reçoit
          // le verdict que cette relance vient d'établir.
          if (!mine && (status === 'confirmed' || status === 'doubtful')) noteVerdict(id, tag, status)
          if (toList) {
            // Entité déjà sur le tableau : réutilisée et liée comme toujours ; la ligne
            // figure dans la liste (elle y apparaîtra « sur le tableau »). Elle porte
            // l'aperçu du groupe (la fiche existante n'est jamais retouchée).
            const line: ListedFinding = {
              slug, node: null, type, title, site, url: sourceUrl ?? '', confidence, extras: [], children: [], from: null, parents: [], status
            }
            decorateLine(line, hubPreview)
            listed.push(line)
            listedExisting.set(id, line)
          }
        } else if (toList) {
          // Nœud virtuel : construit comme une fiche, jamais écrit, hors plafond.
          const node = makeNode(type, title, tag, site, sourceUrl, status, hubPreview)
          const line: ListedFinding = {
            slug, node, type, title, site, url: sourceUrl ?? '', confidence, extras: [], children: [], from: null, parents: [], status
          }
          decorateLine(line, hubPreview)
          listed.push(line)
          virtual.set(node.id, { line, base: node.fields.length })
          virtualKeys.push(key)
          index.set(key, node.id)
          id = node.id
        } else {
          if (created.length >= maxNodes) {
            if (isHubType && !hub) hubLost = true
            capped++
            continue
          }
          const node = makeNode(type, title, tag, site, sourceUrl, status, hubPreview)
          created.push(node)
          createdIds.add(node.id)
          createdById.set(node.id, node)
          index.set(key, node.id)
          id = node.id
          // Fiche de compte créée dont le site donne une photo : téléchargée après l'écriture.
          if (type === 'account_profile' && hubPreview?.imageUrl) {
            previewImages.push({ nodeId: node.id, imageUrl: hubPreview.imageUrl })
          }
          const statKey = `${slug}\u0000${type}`
          const stat = statCounts.get(statKey)
          if (stat) stat.created++
          else statCounts.set(statKey, { slug, type, created: 1 })
        }
        if (isHubType && !hub) {
          hub = { id, node: createdById.get(id) ?? virtual.get(id)?.line.node ?? null, isSeed: false }
        } else details.push(id)
      }

      // Liens : graine → pivot → détails (graine → détail sans pivot hors graine).
      // Un nœud virtuel n'est JAMAIS une extrémité : sous un pivot virtuel, un détail
      // réel est relié à la graine ; une ligne ne reçoit aucun lien, seulement son parent
      // réel (`from`) quand ce n'est pas la graine.
      const hubIsVirtual = hub !== null && virtual.has(hub.id)
      const linkFrom = hub && !hub.isSeed && !hubIsVirtual ? hub.id : seed.id
      if (hub && !hub.isSeed && !hubIsVirtual) addEdge(seed.id, hub.id, label)
      for (const id of details) {
        const entry = virtual.get(id)
        if (entry) {
          if (linkFrom !== seed.id) {
            const line = entry.line
            if (line.from === null) line.from = linkFrom
            else if (line.from !== linkFrom && !line.parents.includes(linkFrom)) line.parents.push(linkFrom)
          }
          continue
        }
        addEdge(id === linkFrom ? seed.id : linkFrom, id, label)
        const line = listedExisting.get(id)
        if (line && linkFrom !== seed.id && id !== linkFrom) line.from = linkFrom
      }

      // Valeurs de liste au-delà du plafond : un seul champ texte par champ.
      for (const [field, values] of overflow) {
        extras.push({ field, value: values.join(', ') })
      }

      // Champs « détail » : pivot créé de CE groupe, sinon la graine (pivot = graine ou
      // groupe sans pivot) ; pivot existant ou perdu → ignorés (jamais ailleurs).
      for (const extra of extras) {
        const fieldLabel = humanizeField(extra.field)
        if (hub?.node) {
          addDetail(hub.node, fieldLabel, extra.value)
          if (
            extra.field === EVENT_DATE_FIELD &&
            hub.node.entityType === 'event' &&
            hub.node.eventDate === undefined
          ) {
            const date = parseFindingDate(extra.value)
            if (date !== null) hub.node.eventDate = date
          }
        } else if (hub?.isSeed || (!hub && !hubLost)) {
          if (extra.field === SUMMARY_FINDING_FIELD) addSeedSummary(slug, label, extra.value)
          else addSeedDetail(fieldLabel, extra.value)
        } else {
          skipped++
        }
      }
    }

    // Fin du module : les champs « détail » posés sur un nœud virtuel sont relevés PAR
    // POSITION (tout ce qui suit ses champs de base — jamais par libellé : un résultat
    // « source » s'humanise en « Source »), puis ses entrées d'index sont retirées.
    for (const { line, base } of virtual.values()) {
      if (!line.node) continue
      line.extras = line.node.fields.slice(base).map((field) => ({ label: field.label, value: field.value }))
    }
    for (const key of virtualKeys) {
      const id = index.get(key)
      if (id !== undefined && virtual.has(id)) index.delete(key)
    }
  }

  // Placement : autour de la graine, sans chevaucher aucun nœud existant. Une fiche de
  // compte dont la photo arrivera après coup réserve sa place (bannière possible).
  placeCreated(seed, created, existing, [], new Set(previewImages.map((entry) => entry.nodeId)))

  // « Liée à l'existant » = entité existante qui reçoit réellement un nouveau lien.
  const linkedIds = new Set<string>()
  for (const edge of edges) {
    linkedIds.add(edge.source)
    linkedIds.add(edge.target)
  }
  let linkedExisting = 0
  for (const id of reusedExisting) if (linkedIds.has(id)) linkedExisting++

  return {
    nodes: created,
    edges,
    seedFields,
    summaryUpdates,
    linkedExisting,
    alreadyPresent: reusedExisting.size - linkedExisting,
    skipped,
    capped,
    maxNodes,
    listed,
    stats: [...statCounts.values()],
    verdictUpdates: [...verdictUpdates.values()],
    previewImages
  }
}

/** Résumé d'une recherche écrite sur le tableau (texte du toast et son type). */
export interface ModuleRunSummary {
  message: string
  kind: 'info' | 'success'
  /**
   * T-0037 : true quand le seul message serait « Aucun résultat pour … » alors qu'un module a
   * été bloqué par le site (quota, captcha…) : on ne sait pas s'il y avait des résultats, et le
   * problème « bloqué… » est déjà affiché à part. L'appelant n'affiche alors pas ce message.
   */
  quiet?: true
}

/**
 * Résumé lisible d'un plan appliqué. Distingue « aucun résultat » de « rien de
 * nouveau » (tout est déjà sur le tableau) et annonce le plafond quand il a coupé
 * le résultat (relancer ajoute la suite).
 *
 * `emptyModules` : modules qui ont répondu sans résultat. `blockedModules` (T-0037) : modules
 * bloqués par le site sans résultat, qui ne sont PAS « sans résultat ».
 */
export function summarizeModuleRun(
  plan: Pick<
    ModuleResultsPlan,
    'nodes' | 'seedFields' | 'linkedExisting' | 'alreadyPresent' | 'skipped' | 'capped' | 'maxNodes'
  > & {
    /** Listes de résultats créées ou modifiées (lib/resultLists) : lignes ajoutées, lignes non conservées. */
    lists?: Array<{ added: number; dropped: number }>
    /** Résultats retrouvés tels quels dans une liste existante (rien à écrire pour eux). */
    listedKnown?: number
  },
  target: string,
  emptyModules = 0,
  blockedModules = 0
): ModuleRunSummary {
  const parts: string[] = []
  const lists = plan.lists ?? []
  let listedCount = 0
  let listDropped = 0
  for (const list of lists) {
    listedCount += list.added
    listDropped += list.dropped
  }
  const cards = lists.filter((list) => list.added > 0).length
  if (plan.nodes.length > 0) parts.push(t('modules.run.added', { count: plan.nodes.length }))
  // Les lignes d'une liste ne sont ni des « entités ajoutées » ni comptées dans le plafond.
  if (listedCount > 0) parts.push(t('modules.run.listed', { count: listedCount, lists: cards }))
  if (plan.linkedExisting > 0) parts.push(t('modules.run.linked', { count: plan.linkedExisting }))
  if (plan.seedFields.length > 0) parts.push(t('modules.run.details', { count: plan.seedFields.length }))
  if (plan.skipped > 0) parts.push(t('modules.run.skipped', { count: plan.skipped }))
  if (emptyModules > 0) parts.push(t('modules.run.empty', { count: emptyModules }))
  const dropNotice =
    listDropped > 0 ? ` ${t('modules.run.listDropped', { count: listDropped, max: RESULT_LIST_MAX_ITEMS })}` : ''
  if (plan.nodes.length === 0 && plan.linkedExisting === 0 && plan.seedFields.length === 0 && listedCount === 0) {
    // Des résultats sont dans une liste : « tout est déjà sur le tableau » serait faux
    // dès qu'une seule ligne n'a pas été sortie.
    const key =
      (plan.listedKnown ?? 0) > 0
        ? 'modules.run.nothingNewListed'
        : plan.alreadyPresent > 0
          ? 'modules.run.nothingNew'
          : 'modules.run.nothing'
    // « Aucun résultat » faux si un module a été bloqué : seul « rien de nouveau » reste vrai.
    const quiet = key === 'modules.run.nothing' && blockedModules > 0 && dropNotice === ''
    return { message: t(key, { target }) + dropNotice, kind: 'info', ...(quiet ? { quiet: true as const } : {}) }
  }
  let message = t('modules.run.summary', { target, parts: parts.join(', ') }) + dropNotice
  if (plan.capped > 0) message += ` ${t('modules.run.capped', { max: plan.maxNodes, count: plan.capped })}`
  return { message, kind: 'success' }
}
