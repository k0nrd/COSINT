// Contrat partagé entre le moteur Python `cosint/` (CLI), le processus
// principal Electron (src/main/modules.ts) et le renderer (onglet Modules,
// clic droit « Modules ▸ » sur une entité).
//
// Ce fichier est PUR (aucun import electron / node / DOM) : il est
// type-checké par tsconfig.node.json ET tsconfig.web.json et testé par
// vitest (tests/cosintModules.test.ts).
//
// ─────────────────────────────────────────────────────────────────────
// Contrat CLI (cosint/cli/cosint.py, v0.4.1) — invoqué SANS shell, cwd =
// racine cosint/, env PYTHONUTF8=1 PYTHONIOENCODING=utf-8 NO_COLOR=1
// PYTHONDONTWRITEBYTECODE=1, stdin fermé.
//
//   python -m cli.cosint module list --format json [--modules-dir D]...
//     stdout : {"cosint_version": "0.4.1", "modules": [RawModuleInfo...]}
//     RawModuleInfo porte `domains_total` (nombre total d'hôtes déclarés) et,
//     SEULEMENT quand ils sont vrais, `opsec_notice` et `offline`.
//
//   python -m cli.cosint lookup --target=<v> --kind <k> --modules <a,b|all>
//          --format json --out <fichier.json> [--modules-dir D]...
//          [--timeout <s>]
//     fichier : rapport (RawLookupReport). stdout ne contient JAMAIS de
//     JSON exploitable (les print() des modules sont redirigés vers stderr).
//     stderr : lignes de progression « [cosint] <slug>: <status> » + logs.
//
//   python -m cli.cosint module new <slug> --kind <k> --targets k1,k2
//          --name "<nom>" --author "<auteur>" --contact <url|email>
//          --url-template "https://site.tld/{target}" --dest <dossier>
//          --format json --no-input
//     stdout : {"ok": true, "slug": "...", "path": "..."} |
//              {"ok": false, "error": "..."}
//
//   python -m cli.cosint module lint <dossier-module> --format json
//     stdout : {"ok": bool, "issues": [{code, severity, message, file?, line?}],
//               "manifest": {slug, name, version, kind, trust_tier, author, domains} | null}
//
//   --modules-dir est répétable ; tous les dossiers sont découverts
//   (le dossier modules/ embarqué + le dossier utilisateur).
// ─────────────────────────────────────────────────────────────────────

// Import de TYPE uniquement (effacé à la compilation) : moduleMarket.ts importe les aides
// de ce fichier à l'exécution, l'inverse créerait un cycle d'import.
import type { MarketSource } from './moduleMarket'
import { PREVIEW_FIELD } from './profilePreview'
import {
  VERIFICATION_STATES,
  VERIFICATION_STATUSES,
  type VerificationState,
  type VerificationStatus,
  type VerificationSummary
} from './addons/types'

/** Types de cible acceptés par le moteur Python (Kind enum). */
export const MODULE_KINDS = [
  'username',
  'email',
  'domain',
  'phone',
  'social',
  'breach',
  'image',
  'meta'
] as const
export type ModuleKind = (typeof MODULE_KINDS)[number]

export const TRUST_TIERS = ['bundled', 'community_signed', 'community', 'local', 'offensive'] as const
export type TrustTier = (typeof TRUST_TIERS)[number]

export const OUTCOME_STATUSES = ['ok', 'empty', 'degraded', 'blocked', 'error', 'cancelled'] as const
export type OutcomeStatus = (typeof OUTCOME_STATUSES)[number]

/** Origine d'un module : livré avec l'application ou créé par l'utilisateur. */
export type ModuleOrigin = 'bundled' | 'user'

export interface ModuleLintIssue {
  code: string
  severity: 'error' | 'warning'
  message: string
  file?: string
  line?: number
}

/** Module tel que présenté au renderer (après validation défensive). */
export interface ModuleInfo {
  slug: string
  name: string
  version: string
  /** Catégorie du module. */
  kind: ModuleKind
  /** Types de cible acceptés : le module est proposé sur une entité si son type y figure. */
  targets: ModuleKind[]
  tier: TrustTier
  /** 'declared' = admis et exécutable ; 'refused' = refusé au contrôle (voir issues). */
  state: 'declared' | 'refused'
  origin: ModuleOrigin
  description: string
  author: string
  /** Domaines contactés (scope.domains du manifeste) ; au plus 100 sont gardés. */
  domains: string[]
  /**
   * Nombre TOTAL d'hôtes déclarés par le manifeste (clé `domains_total` de la liste),
   * quand `domains` n'en montre qu'une partie. Absent si le moteur ne l'écrit pas ou
   * si la valeur est invalide (voir parseDomainsTotal).
   */
  domainsTotal?: number
  /**
   * Le manifeste demande l'avertissement OPSEC (clé `opsec_notice: true`). Absent
   * sinon : jamais `false`.
   */
  opsecNotice?: true
  /**
   * Le manifeste déclare que le module n'envoie rien sur le réseau (clé
   * `offline: true`, vérifiée par le linter du moteur). Absent sinon. Jamais lu pour
   * un module refusé.
   */
  offline?: true
  issues: ModuleLintIssue[]
  /**
   * true si la liste du moteur contenait AUSSI un autre module de même slug, masqué
   * par celui-ci (copie utilisateur d'un module embarqué, par exemple). Absent sinon.
   */
  duplicateSlug?: true
  /**
   * Problèmes des modules de même slug REFUSÉS et masqués par celui-ci (code « R002 » :
   * slug réservé à un module embarqué). Le refus reste ainsi visible sur la fiche du
   * module retenu. Absent si aucun module masqué n'était refusé avec un motif.
   */
  duplicateIssues?: ModuleLintIssue[]
  /**
   * Provenance vue par le Market : 'bundled' (livré), 'market' (installé depuis le
   * catalogue local, posé par decorateModules) ou 'personal' (dossier utilisateur).
   * Par défaut déduite de `origin`.
   */
  source?: MarketSource
  /**
   * Types d'entité du tableau sur lesquels le module est proposé (modules du Market
   * uniquement, depuis index.json). Non vide : SEULS ces types comptent, la table de
   * base n'est plus consultée (voir modulesForEntity).
   */
  entityTypes?: string[]
  /** Licence SPDX déclarée par le manifeste (clé `license` de la liste) ; null si absente. */
  license?: string | null
}

export interface ModuleFinding {
  site: string
  url: string
  field: string
  value: string
  confidence: number
  /** « slug@version » */
  source: string
  fetchedAt: string
  /**
   * Verdict de la contre-vérification (add-ons de recherche de pseudonyme) : absent pour
   * tout autre outil et pour les rapports antérieurs — à lire alors comme « non vérifié ».
   */
  verification?: VerificationStatus
}

export interface ModuleOutcome {
  slug: string
  version: string
  status: OutcomeStatus
  durationS: number
  error: string | null
  blockedReason: string | null
  findings: ModuleFinding[]
  /**
   * Résultats de CE module non transmis : écartés par le plafond du run
   * (MODULE_LIMITS.maxFindingsPerRun) ou déjà coupés par le moteur (champ
   * `truncated` du rapport). Absent si rien n'a été coupé.
   */
  truncated?: number
  /**
   * v2.0 — aperçus de profil écartés (plafond propre, ou ligne absente du rapport). Jamais
   * comptés dans `truncated` : toutes les lignes sont là, seules des décorations manquent.
   * Absent si aucun.
   */
  previewTruncated?: number
  /** Bilan de la contre-vérification (add-on contre-vérifiable seulement). */
  verification?: VerificationSummary
}

export interface LookupReport {
  target: { kind: ModuleKind; value: string }
  runId: string
  durationS: number
  totalFindings: number
  outcomes: ModuleOutcome[]
  /** Somme des `truncated` des modules ; absent si rien n'a été coupé. */
  truncatedFindings?: number
  /**
   * true si c'est un instantané écrit PENDANT le run (clé `partial` du moteur) : le
   * processus s'est arrêté avant le rapport final, les modules non terminés y figurent
   * en erreur « interrompu ». Absent pour un rapport final.
   */
  partial?: true
}

/** État de l'environnement Python vu par le processus principal. */
export type ModulesEnvProblem =
  | 'python-missing'
  | 'python-too-old'
  /** Seuls des Python PLUS RÉCENTS que la plage couverte par le verrou du moteur. */
  | 'python-too-new'
  | 'env-missing'
  | 'cosint-missing'
  | 'network-disabled'

export interface ModulesStatus {
  /** true si une recherche peut être lancée maintenant. */
  ready: boolean
  problem: ModulesEnvProblem | null
  pythonPath: string | null
  pythonVersion: string | null
  /**
   * Plage de versions de Python acceptée pour préparer l'environnement (« 3.11 – 3.14 »),
   * renseignée avec le problème « python-too-new ». Absent sinon.
   */
  pythonRange?: string
  /** Environnement virtuel géré par COSINT (userData) prêt. */
  envReady: boolean
  cosintVersion: string | null
  /** Dossier (affichage seulement) où vivent les modules utilisateur. */
  userModulesDir: string
}

export interface LookupRequest {
  /** Valeur recherchée (titre de l'entité). */
  target: string
  kind: ModuleKind
  /** Slugs à lancer ; au moins un. */
  modules: string[]
}

export interface NewModuleRequest {
  slug: string
  name: string
  kind: ModuleKind
  targets: ModuleKind[]
  author: string
  contact: string
  /** Gabarit d'URL contenant {target}, ex. https://site.tld/@{target} */
  urlTemplate: string
}

export type NewModuleResult =
  | { ok: true; slug: string }
  | { ok: false; error: string }

/** Événements poussés par le processus principal sur le canal modules:event. */
export type ModuleEvent =
  | { runId: string; type: 'progress'; line: string }
  /**
   * Étape d'une exécution d'add-on (jamais une fin) : 'verify' = contre-vérification des
   * résultats en cours, sur `count` sites.
   */
  | { runId: string; type: 'stage'; stage: 'verify'; count: number }
  | { runId: string; type: 'done'; report: LookupReport }
  | { runId: string; type: 'error'; code: ModuleRunError; detail?: string }

export type ModuleRunError =
  | 'invalid-request'
  | 'not-ready'
  | 'busy'
  | 'timeout'
  | 'cancelled'
  | 'spawn-failed'
  | 'bad-output'
  | 'no-eligible-module'

/** Correspondance type d'entité du tableau → type de cible Python. */
export const ENTITY_TYPE_TO_MODULE_KIND: Readonly<Record<string, ModuleKind>> = {
  username: 'username',
  alias: 'username',
  user_id: 'username',
  email_address: 'email',
  domain_name: 'domain',
  website: 'domain',
  url: 'domain',
  phone_number: 'phone',
  account_profile: 'social',
  image: 'image',
  // v2.0 : relancer hibp_breach_catalog sur une fuite (titre = nom de la fuite).
  event: 'breach'
}

/**
 * Types d'entité supplémentaires ouverts aux modules du Market qui les déclarent
 * (`entityTypes`). Table SÉPARÉE de la précédente : les add-ons et les modules sans
 * `entityTypes` ne voient que la table de base (un module « meta » générique ne doit
 * pas apparaître sur une société).
 */
export const MARKET_ENTITY_TYPE_TO_KIND: Readonly<Record<string, ModuleKind>> = {
  ip: 'domain',
  company: 'meta',
  institution: 'meta',
  address: 'meta',
  city: 'meta',
  wallet: 'meta',
  unique_identifier: 'meta',
  // Lieux créés par d'autres modules (siège d'une société, adresse d'un profil) :
  // un module d'adresse du Market peut y être lancé.
  location: 'meta',
  // Recherche par nom (person_name_search) : seul un module du Market qui déclare
  // `entityTypes: ["person"]` est proposé sur une fiche personne.
  person: 'meta'
}

/** Correspondance champ de résultat → type d'entité créée sur le tableau. */
export const FINDING_FIELD_TO_ENTITY_TYPE: Readonly<Record<string, string>> = {
  handle: 'username',
  username: 'username',
  profile: 'account_profile',
  profile_url: 'account_profile',
  display_name: 'person',
  name: 'person',
  full_name: 'person',
  email: 'email_address',
  phone: 'phone_number',
  domain: 'domain_name',
  url: 'url',
  website: 'website',
  avatar_url: 'image',
  // Champs des modules par défaut 2.0 (cibles vérifiées dans lib/taxonomy.ts).
  ip_address: 'ip', // dns_records
  mx_host: 'domain_name', // dns_records
  nameserver: 'domain_name', // dns_records, rdap_domain
  mail_provider: 'company', // dns_records (Microsoft 365, Google Workspace…)
  dns_record: 'dns', // dns_records (TXT de vérification)
  registrar: 'registrar', // rdap_domain
  company: 'company', // github_profile, gravatar_profile, rdap_domain, avatar_owner_lookup
  country: 'country', // phone_parse, rdap_domain
  location: 'location', // github / keybase / devto / gravatar / phone_parse
  carrier: 'telecom', // phone_parse (opérateur d'origine)
  did: 'unique_identifier', // bluesky_profile
  breach_name: 'event', // hibp_breach_catalog (une fuite = un événement daté)
  // person_name_search : un homonyme POSSIBLE, jamais une « personne » reliée à la
  // cible. Toujours rangé dans une carte de résultats (lib/resultListModel.ts).
  person_candidate: 'public_record'
}

/**
 * Type d'entité visé par un champ de résultat, ou null (champ « détail » : texte sur
 * la fiche). Clés PROPRES uniquement : un champ « constructor » ou « __proto__ »
 * venu d'un module ne remonte jamais la chaîne de prototypes.
 */
export function findingFieldEntityType(field: unknown): string | null {
  if (typeof field !== 'string' || !Object.hasOwn(FINDING_FIELD_TO_ENTITY_TYPE, field)) return null
  return FINDING_FIELD_TO_ENTITY_TYPE[field]
}

/**
 * Champs qui, pour UN module donné, désignent un TIERS et non la cible : ils ne
 * deviennent pas des entités reliées à la cible (elles passeraient pour ses propres
 * e-mail / site) mais des champs « détail » renommés sur la fiche.
 *   rdap_domain : site et e-mail d'abus du bureau d'enregistrement ;
 *   dns_records : adresses de rapport DMARC (rua/ruf, souvent un prestataire DMARC).
 * Le module garde ses noms de champ (spécification, pii_classes) : seul le tableau
 * les interprète autrement.
 */
export const MODULE_FIELD_DETAIL_OVERRIDES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  rdap_domain: { website: 'registrar_website', email: 'registrar_abuse_email' },
  dns_records: { email: 'dmarc_report_email' }
}

/** Nom « détail » d'un champ pour ce module (clés PROPRES), ou null si non surchargé. */
export function moduleFieldDetailOverride(slug: unknown, field: unknown): string | null {
  if (typeof slug !== 'string' || typeof field !== 'string') return null
  if (!Object.hasOwn(MODULE_FIELD_DETAIL_OVERRIDES, slug)) return null
  const fields = MODULE_FIELD_DETAIL_OVERRIDES[slug]
  return Object.hasOwn(fields, field) ? fields[field] : null
}

/** Limites défensives appliquées au rapport avant d'atteindre le renderer. */
export const MODULE_LIMITS = {
  maxTargetLength: 256,
  maxModulesPerRun: 32,
  maxFindingsPerRun: 500,
  /**
   * v2.0 — aperçus de profil (isPreviewFindingField) : hors maxFindingsPerRun, au plus ce
   * nombre par run et maxPreviewsPerHit par ligne gardée (nom affiché, bio, photo).
   */
  maxPreviewFindingsPerRun: 900,
  maxPreviewsPerHit: 3,
  maxStringLength: 2000,
  maxModules: 500,
  runTimeoutMs: 120_000,
  maxStdoutBytes: 8 * 1024 * 1024,
  /** Lignes de progression relayées au renderer par exécution (au-delà : silence). */
  maxProgressLines: 500,
  /** Longueur maximale d'une ligne de progression relayée. */
  maxProgressLineLength: 500
} as const

/** v2.0 — champs d'aperçu du profil (shared/profilePreview) : décoration d'une ligne, jamais une entité. */
const PREVIEW_FINDING_FIELDS: ReadonlySet<string> = new Set([
  PREVIEW_FIELD.displayName,
  PREVIEW_FIELD.bio,
  PREVIEW_FIELD.imageUrl
])

/**
 * true pour un champ d'aperçu du profil (`profile_display_name`, `profile_bio`,
 * `profile_image_url`) : il a son propre plafond (MODULE_LIMITS.maxPreviewFindingsPerRun) et
 * n'est jamais compté comme un résultat manquant. `site_category` n'en est pas : il fait
 * partie de la ligne trouvée.
 */
export function isPreviewFindingField(field: unknown): boolean {
  return typeof field === 'string' && PREVIEW_FINDING_FIELDS.has(field)
}

export const SLUG_RE = /^[a-z][a-z0-9_]{1,63}$/

// ─────────────────────────────────────────────────────────────────────
// Fonctions pures : validation des requêtes du renderer (zone NON fiable),
// construction des argv de la CLI, analyse défensive des sorties JSON.
// Aucune ne lève : entrée invalide → null / tableau vide / valeur neutre.
// ─────────────────────────────────────────────────────────────────────

/** Caractères de contrôle C0, DEL et C1 (jamais admis dans un argument CLI). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/

/** Slug réservé par la CLI (« --modules all ») : jamais accepté comme nom de module. */
const RESERVED_SLUGS: ReadonlySet<string> = new Set(['all'])

/** Plafond des listes secondaires d'un module (domaines, problèmes de lint). */
const MAX_LIST_ITEMS = 100

/** Plafond d'un compteur de résultats coupés (valeur venue du moteur : jamais démesurée). */
const MAX_TRUNCATED_COUNT = 1_000_000

/** Plafond de `domains_total` / `domainsTotal` : au-delà, la valeur est ignorée. */
export const MAX_DOMAINS_TOTAL = 2000

/** Plafond des longueurs des champs saisis à la création d'un module. */
const MAX_NAME_LENGTH = 120
const MAX_CONTACT_LENGTH = 200

/** Plafond d'un identifiant de licence (SPDX) et d'une version lus dans une sortie CLI. */
const MAX_LICENSE_LENGTH = 64
const MAX_VERSION_LENGTH = 64

/**
 * Plafonds de l'identité lue par parseLintIdentity. Valeurs IDENTIQUES à
 * MARKET_LIMITS.maxDomains / maxNameLength / maxAuthorLength (moduleMarket.ts), recopiées
 * ici pour ne pas importer ce fichier à l'exécution ; l'égalité est vérifiée par
 * tests/moduleMarket.test.ts.
 */
export const LINT_IDENTITY_LIMITS = { maxDomains: 50, maxNameLength: 200, maxAuthorLength: 120 } as const

/** Identifiants d'entité hérités (anciens tableaux) acceptés en plus de la table. */
const LEGACY_ENTITY_TYPES: Readonly<Record<string, ModuleKind>> = {
  domain: 'domain',
  email: 'email',
  phone: 'phone',
  social: 'social'
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isModuleKind(value: unknown): value is ModuleKind {
  return typeof value === 'string' && (MODULE_KINDS as readonly string[]).includes(value)
}

function isTrustTier(value: unknown): value is TrustTier {
  return typeof value === 'string' && (TRUST_TIERS as readonly string[]).includes(value)
}

function isOutcomeStatus(value: unknown): value is OutcomeStatus {
  return typeof value === 'string' && (OUTCOME_STATUSES as readonly string[]).includes(value)
}

/** Slug de module valide (regex du contrat, mot réservé « all » exclu). */
export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG_RE.test(value) && !RESERVED_SLUGS.has(value)
}

/** Chaîne bornée sans caractère de contrôle (après trim) ; null sinon. */
function cleanField(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length < 1 || trimmed.length > maxLength) return null
  if (CONTROL_CHARS_RE.test(trimmed)) return null
  return trimmed
}

/** Chaîne de sortie CLI plafonnée à maxStringLength (non-chaîne → valeur par défaut). */
export function capString(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  return value.length > MODULE_LIMITS.maxStringLength
    ? value.slice(0, MODULE_LIMITS.maxStringLength)
    : value
}

/** Chaîne optionnelle de sortie CLI : null si absente ou vide. */
function capNullable(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null
  return capString(value)
}

function finiteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/** JSON.parse qui ne lève jamais : undefined si l'entrée n'est pas un JSON lisible. */
export function safeJsonParse(json: unknown): unknown {
  if (typeof json !== 'string' || json.length === 0) return undefined
  try {
    return JSON.parse(json) as unknown
  } catch {
    return undefined
  }
}

/**
 * Valide une demande de recherche venue du renderer. La cible peut commencer
 * par « - » : elle est transmise sous la forme `--target=<valeur>`, qu'argparse
 * ne confond jamais avec une option.
 */
export function validateLookupRequest(payload: unknown): LookupRequest | null {
  if (!isRecord(payload)) return null
  const target = cleanField(payload['target'], MODULE_LIMITS.maxTargetLength)
  if (target === null) return null
  const kind = payload['kind']
  if (!isModuleKind(kind)) return null
  const rawModules = payload['modules']
  if (!Array.isArray(rawModules) || rawModules.length === 0) return null
  // Un tableau démesuré est refusé d'emblée, avant toute déduplication.
  if (rawModules.length > MODULE_LIMITS.maxModulesPerRun * 4) return null
  const modules: string[] = []
  for (const slug of rawModules) {
    if (!isValidSlug(slug)) return null
    if (!modules.includes(slug)) modules.push(slug)
  }
  if (modules.length < 1 || modules.length > MODULE_LIMITS.maxModulesPerRun) return null
  return { target, kind, modules }
}

/**
 * Gabarit d'URL admis : https://, contient {target}, hôte analysable, sans
 * identifiants. {target} est interdit dans l'hôte : le domaine contacté est
 * fixé par l'auteur du module, jamais par la valeur recherchée.
 */
function isValidUrlTemplate(template: string): boolean {
  if (!template.startsWith('https://') || !template.includes('{target}')) return false
  const authority = template.slice('https://'.length).split(/[/?#]/)[0]
  if (authority === '' || authority.includes('{') || authority.includes('}')) return false
  try {
    const url = new URL(template.split('{target}').join('cosint'))
    return url.protocol === 'https:' && url.hostname.length > 0 && !url.username && !url.password
  } catch {
    return false
  }
}

/** Valide une demande de création de module (formulaire du renderer). */
export function validateNewModuleRequest(payload: unknown): NewModuleRequest | null {
  if (!isRecord(payload)) return null
  const slug = payload['slug']
  if (!isValidSlug(slug)) return null
  const name = cleanField(payload['name'], MAX_NAME_LENGTH)
  const author = cleanField(payload['author'], MAX_NAME_LENGTH)
  const contact = cleanField(payload['contact'], MAX_CONTACT_LENGTH)
  const urlTemplate = cleanField(payload['urlTemplate'], MODULE_LIMITS.maxStringLength)
  if (name === null || author === null || contact === null || urlTemplate === null) return null
  if (!isValidUrlTemplate(urlTemplate)) return null
  const kind = payload['kind']
  if (!isModuleKind(kind)) return null
  const rawTargets = payload['targets']
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) return null
  if (rawTargets.length > MODULE_KINDS.length * 4) return null
  const targets: ModuleKind[] = []
  for (const t of rawTargets) {
    if (!isModuleKind(t)) return null
    if (!targets.includes(t)) targets.push(t)
  }
  return { slug, name, kind, targets, author, contact, urlTemplate }
}

/** Ajoute `--modules-dir <dossier>` pour chaque dossier (option répétable). */
function modulesDirArgs(modulesDirs: string[]): string[] {
  return modulesDirs.flatMap((dir) => ['--modules-dir', dir])
}

/**
 * argv de `lookup` (sans l'interpréteur ni `-m cli.cosint`). La requête DOIT
 * avoir été validée par validateLookupRequest ; les chemins viennent du main.
 */
export function buildLookupArgv(
  req: LookupRequest,
  opts: { outFile: string; modulesDirs: string[]; timeoutS: number }
): string[] {
  const timeoutS = Number.isFinite(opts.timeoutS) ? Math.max(1, Math.floor(opts.timeoutS)) : 60
  return [
    'lookup',
    `--target=${req.target}`,
    '--kind',
    req.kind,
    '--modules',
    req.modules.join(','),
    '--format',
    'json',
    '--out',
    opts.outFile,
    ...modulesDirArgs(opts.modulesDirs),
    '--timeout',
    String(timeoutS)
  ]
}

/** argv de `module list --format json`. */
export function buildListArgv(modulesDirs: string[]): string[] {
  return ['module', 'list', '--format', 'json', ...modulesDirArgs(modulesDirs)]
}

/**
 * argv de `module new`. Les champs libres utilisent la forme `--opt=<valeur>` :
 * un nom ou un auteur commençant par « - » reste une valeur, jamais une option.
 */
export function buildNewArgv(req: NewModuleRequest, destDir: string): string[] {
  return [
    'module',
    'new',
    req.slug,
    '--kind',
    req.kind,
    '--targets',
    req.targets.join(','),
    `--name=${req.name}`,
    `--author=${req.author}`,
    `--contact=${req.contact}`,
    `--url-template=${req.urlTemplate}`,
    '--dest',
    destDir,
    '--format',
    'json',
    '--no-input'
  ]
}

/** argv de `module lint <dossier> --format json`. */
export function buildLintArgv(dir: string): string[] {
  return ['module', 'lint', dir, '--format', 'json']
}

/**
 * Normalise un chemin pour la comparaison d'inclusion : séparateurs « / »,
 * segments « . » et « .. » résolus, sans « / » final. Les chemins Windows
 * (lettre de lecteur ou antislash) sont comparés sans tenir compte de la casse.
 */
function normalizeForCompare(path: string): string {
  const windowsLike = /^[a-zA-Z]:/.test(path) || path.includes('\\')
  const unified = path.replace(/\\/g, '/')
  const parts: string[] = []
  for (const part of unified.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  const joined = (unified.startsWith('/') ? '/' : '') + parts.join('/')
  return windowsLike ? joined.toLowerCase() : joined
}

/** true si `path` est `dir` lui-même ou se trouve dessous. */
export function isPathInside(path: string, dir: string): boolean {
  if (typeof path !== 'string' || typeof dir !== 'string' || path === '' || dir === '') return false
  const p = normalizeForCompare(path)
  const d = normalizeForCompare(dir)
  if (d === '' || d === '/') return false
  return p === d || p.startsWith(`${d}/`)
}

function parseLintIssue(raw: unknown): ModuleLintIssue | null {
  if (!isRecord(raw)) return null
  const message = capString(raw['message'])
  if (message === '') return null
  const issue: ModuleLintIssue = {
    code: capString(raw['code']).slice(0, 120) || 'unknown',
    severity: raw['severity'] === 'warning' ? 'warning' : 'error',
    message
  }
  if (typeof raw['file'] === 'string' && raw['file'] !== '') issue.file = capString(raw['file'])
  const line = raw['line']
  if (typeof line === 'number' && Number.isInteger(line) && line >= 0) issue.line = line
  return issue
}

function parseLintIssues(raw: unknown): ModuleLintIssue[] {
  if (!Array.isArray(raw)) return []
  const issues: ModuleLintIssue[] = []
  for (const entry of raw) {
    if (issues.length >= MAX_LIST_ITEMS) break
    const issue = parseLintIssue(entry)
    if (issue) issues.push(issue)
  }
  return issues
}

function parseStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (out.length >= MAX_LIST_ITEMS) break
    if (typeof entry === 'string' && entry !== '') out.push(capString(entry))
  }
  return out
}

/**
 * Nombre total d'hôtes annoncé à côté d'une liste `domains` peut-être coupée : entier,
 * au moins égal au nombre d'hôtes listés, au plus MAX_DOMAINS_TOTAL. Toute autre valeur
 * (absente, chaîne, décimale, négative, plus petite que la liste, démesurée) → null :
 * l'interface n'affiche alors aucun « + N autres ».
 */
export function parseDomainsTotal(raw: unknown, listed: number): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null
  if (raw < listed || raw > MAX_DOMAINS_TOTAL) return null
  return raw
}

function parseModuleEntry(raw: unknown, userDir: string): ModuleInfo | null {
  if (!isRecord(raw)) return null
  const slug = raw['slug']
  if (!isValidSlug(slug)) return null
  const kind = raw['kind']
  if (!isModuleKind(kind)) return null
  const tier = raw['tier'] ?? raw['trust_tier']
  if (!isTrustTier(tier)) return null
  const targets: ModuleKind[] = []
  const rawTargets = raw['targets']
  if (Array.isArray(rawTargets)) {
    for (const t of rawTargets) {
      if (targets.length >= MODULE_KINDS.length) break
      if (isModuleKind(t) && !targets.includes(t)) targets.push(t)
    }
  }
  const scope = raw['scope']
  const domains = parseStringList(raw['domains'] ?? (isRecord(scope) ? scope['domains'] : undefined))
  const path = typeof raw['path'] === 'string' ? raw['path'] : ''
  const origin: ModuleOrigin = path !== '' && isPathInside(path, userDir) ? 'user' : 'bundled'
  const rawLicense = raw['license']
  const state: ModuleInfo['state'] = raw['state'] === 'declared' ? 'declared' : 'refused'
  const domainsTotal = parseDomainsTotal(raw['domains_total'], domains.length)
  return {
    slug,
    name: capString(raw['name']) || slug,
    version: capString(raw['version']),
    kind,
    targets,
    tier,
    // Échec fermé : tout état autre que « declared » vaut refus.
    state,
    origin,
    description: capString(raw['description']),
    author: capString(raw['author']),
    domains,
    ...(domainsTotal !== null ? { domainsTotal } : {}),
    // Booléen strict : « true », 1 ou toute autre valeur ne posent pas le drapeau.
    ...(raw['opsec_notice'] === true ? { opsecNotice: true as const } : {}),
    // « offline » dispense de l'avertissement : jamais accordé à un module refusé.
    ...(raw['offline'] === true && state === 'declared' ? { offline: true as const } : {}),
    issues: parseLintIssues(raw['issues']),
    // Provenance par défaut ; decorateModules (moduleMarket.ts) pose 'market' ensuite.
    source: origin === 'bundled' ? 'bundled' : 'personal',
    // Un moteur plus ancien n'écrit pas la clé : null.
    license:
      typeof rawLicense === 'string' && rawLicense.trim() !== ''
        ? rawLicense.trim().slice(0, MAX_LICENSE_LENGTH)
        : null
  }
}

/** « 1.2.10 » → [1, 2, 10] ; null si la version n'est pas une suite de nombres. */
function numericVersion(version: string): number[] | null {
  if (!/^\d{1,9}(\.\d{1,9}){0,7}$/.test(version)) return null
  return version.split('.').map(Number)
}

/** true si la version `a` est strictement plus haute que `b` (toutes deux numériques). */
function isHigherVersion(a: string, b: string): boolean {
  const va = numericVersion(a)
  const vb = numericVersion(b)
  if (!va || !vb) return false
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const diff = (va[i] ?? 0) - (vb[i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return false
}

/** Lequel de deux modules de même slug est présenté (voir parseModuleList). */
function preferDuplicate(first: ModuleInfo, second: ModuleInfo): ModuleInfo {
  if (first.origin !== second.origin) return first.origin === 'bundled' ? first : second
  if (first.state !== second.state) return first.state === 'declared' ? first : second
  return isHigherVersion(second.version, first.version) ? second : first
}

/**
 * Analyse la sortie de `module list --format json` ({modules:[...]} ou tableau
 * nu). Champs inconnus ignorés, chaînes plafonnées, entrées invalides sautées,
 * au plus maxModules modules. Origine « user » si le chemin du module est sous
 * le dossier utilisateur.
 *
 * Slugs en double : UN seul module par slug. Le module EMBARQUÉ l'emporte toujours
 * sur une copie utilisateur de même slug, quel que soit l'ordre de la liste (triée
 * par slug puis version : une copie locale « 0.1.0 » passerait sinon devant le module
 * officiel et le masquerait). À origine égale : un module admis l'emporte sur un
 * refusé, puis la version la plus haute (celle que le moteur exécute), sinon le
 * premier. Le module retenu porte `duplicateSlug: true` et, si un module masqué était
 * refusé (code R002 du moteur : slug réservé à un module embarqué), ses problèmes dans
 * `duplicateIssues` — le refus n'est jamais invisible.
 */
export function parseModuleList(json: string, dirs: { bundled: string; user: string }): ModuleInfo[] {
  const data = safeJsonParse(json)
  const list = Array.isArray(data) ? data : isRecord(data) ? data['modules'] : undefined
  if (!Array.isArray(list)) return []
  const modules: ModuleInfo[] = []
  const indexBySlug = new Map<string, number>()
  // Borne de parcours : une liste démesurée n'est jamais lue en entier.
  const scanLimit = MODULE_LIMITS.maxModules * 4
  let scanned = 0
  for (const entry of list) {
    if (scanned++ >= scanLimit) break
    const info = parseModuleEntry(entry, dirs.user)
    if (!info) continue
    const at = indexBySlug.get(info.slug)
    if (at !== undefined) {
      const previous = modules[at]
      const kept = preferDuplicate(previous, info)
      const masked = kept === previous ? info : previous
      kept.duplicateSlug = true
      // Problèmes déjà recueillis (3e module de même slug) + ceux du module masqué refusé.
      const carried = [...(previous.duplicateIssues ?? []), ...(masked.state === 'refused' ? masked.issues : [])]
      delete masked.duplicateIssues
      if (carried.length > 0) kept.duplicateIssues = carried.slice(0, MAX_LIST_ITEMS)
      modules[at] = kept
      continue
    }
    if (modules.length >= MODULE_LIMITS.maxModules) continue
    indexBySlug.set(info.slug, modules.length)
    modules.push(info)
  }
  return modules
}

/** URL http(s) analysable et pas trop longue ; '' sinon (jamais javascript:, file:…). */
function safeHttpUrl(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > MODULE_LIMITS.maxStringLength) {
    return ''
  }
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.href.length > MODULE_LIMITS.maxStringLength ? '' : url.href
  } catch {
    return ''
  }
}

function clampConfidence(value: unknown): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function findingValue(value: unknown): string {
  if (typeof value === 'string') return capString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function isVerificationStatus(value: unknown): value is VerificationStatus {
  return typeof value === 'string' && (VERIFICATION_STATUSES as readonly string[]).includes(value)
}

function countField(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? Math.min(value, MAX_TRUNCATED_COUNT) : 0
}

/** Bilan de contre-vérification d'une issue ; null si absent ou d'un état inconnu. */
function parseVerification(raw: unknown): VerificationSummary | null {
  if (!isRecord(raw)) return null
  const state = raw['state']
  if (typeof state !== 'string' || !(VERIFICATION_STATES as readonly string[]).includes(state)) return null
  return {
    state: state as VerificationState,
    confirmed: countField(raw['confirmed']),
    doubtful: countField(raw['doubtful']),
    unchecked: countField(raw['unchecked'])
  }
}

function parseFinding(raw: unknown): ModuleFinding | null {
  if (!isRecord(raw)) return null
  const field = capString(raw['field'])
  const value = findingValue(raw['value'])
  if (field === '' && value === '') return null
  const verification = raw['verification']
  return {
    ...(isVerificationStatus(verification) ? { verification } : {}),
    site: capString(raw['site']),
    url: safeHttpUrl(raw['url']),
    field,
    value,
    confidence: clampConfidence(raw['confidence']),
    source: capString(raw['source']),
    fetchedAt: capString(raw['fetched_at'] ?? raw['fetchedAt'])
  }
}

/**
 * Analyse le rapport JSON de `lookup` (snake_case → camelCase). Au plus
 * maxFindingsPerRun résultats sur l'ensemble du run (totalFindings = nombre
 * conservé) ; ce qui dépasse n'est jamais perdu en silence : chaque module porte
 * `truncated` (résultats écartés ici + ceux déjà coupés par le moteur, champ
 * facultatif `truncated` de l'outcome) et le rapport `truncatedFindings`.
 * v2.0 — les aperçus de profil (isPreviewFindingField) ne comptent PAS dans ce plafond :
 * ils habillent une ligne déjà gardée (même module, même URL), au plus
 * maxPreviewsPerHit par ligne et maxPreviewFindingsPerRun par run ; ceux qui sont écartés
 * sont comptés dans `previewTruncated`, jamais dans `truncated` (la liste n'est pas
 * incomplète pour autant).
 * Confiance bornée à [0, 1] ; seules les URLs http(s) sont conservées (sinon '').
 * `partial: true` (instantané écrit pendant le run) est conservé tel quel.
 * null si le rapport est inexploitable.
 */
export function parseLookupReport(json: string): LookupReport | null {
  const data = safeJsonParse(json)
  if (!isRecord(data)) return null
  const rawTarget = data['target']
  if (!isRecord(rawTarget)) return null
  const kind = rawTarget['kind']
  if (!isModuleKind(kind) || typeof rawTarget['value'] !== 'string') return null
  const rawOutcomes = data['outcomes']
  if (!Array.isArray(rawOutcomes)) return null
  const outcomes: ModuleOutcome[] = []
  /** Résultats ordinaires gardés (plafond maxFindingsPerRun). */
  let total = 0
  /** Aperçus de profil gardés (plafond à part, maxPreviewFindingsPerRun). */
  let previewTotal = 0
  let truncatedTotal = 0
  for (const raw of rawOutcomes) {
    if (outcomes.length >= MODULE_LIMITS.maxModules) break
    if (!isRecord(raw)) continue
    const slug = capString(raw['slug'])
    if (slug === '') continue
    const findings: ModuleFinding[] = []
    const rawFindings = raw['findings']
    // Déjà coupés par le moteur (facultatif : un moteur plus ancien ne l'écrit pas).
    const engineTruncated = raw['truncated']
    let truncated =
      typeof engineTruncated === 'number' && Number.isInteger(engineTruncated) && engineTruncated > 0
        ? Math.min(engineTruncated, MAX_TRUNCATED_COUNT)
        : 0
    // v2.0 — aperçus de profil déjà écartés en amont (analyseur d'add-on), jamais dans `truncated`.
    let previewTruncated = countField(raw['preview_truncated'])
    if (Array.isArray(rawFindings)) {
      // 1) Résultats ordinaires, sous le plafond du run. Au-delà : comptés, pas analysés.
      //    Les aperçus de profil sont mis de côté (ils ont leur propre plafond).
      const kept: Array<{ index: number; finding: ModuleFinding }> = []
      const previewIndexes: number[] = []
      /** URL des lignes gardées → aperçus déjà gardés pour elle. */
      const hitUrls = new Map<string, number>()
      for (let i = 0; i < rawFindings.length; i++) {
        const entry: unknown = rawFindings[i]
        if (isRecord(entry) && isPreviewFindingField(entry['field'])) {
          previewIndexes.push(i)
          continue
        }
        if (total >= MODULE_LIMITS.maxFindingsPerRun) {
          truncated = Math.min(truncated + 1, MAX_TRUNCATED_COUNT)
          continue
        }
        const finding = parseFinding(entry)
        if (finding) {
          kept.push({ index: i, finding })
          total++
          if (finding.url !== '' && !hitUrls.has(finding.url)) hitUrls.set(finding.url, 0)
        }
      }
      // 2) Aperçus : seulement pour une ligne GARDÉE de ce module (même URL), au plus
      //    maxPreviewsPerHit par ligne et maxPreviewFindingsPerRun par run ; un aperçu écarté
      //    est compté à part (`previewTruncated`), jamais comme un résultat manquant.
      for (const i of previewIndexes) {
        const finding = parseFinding(rawFindings[i])
        if (!finding) continue
        const count = finding.url !== '' ? hitUrls.get(finding.url) : undefined
        if (
          count === undefined ||
          count >= MODULE_LIMITS.maxPreviewsPerHit ||
          previewTotal >= MODULE_LIMITS.maxPreviewFindingsPerRun
        ) {
          previewTruncated = Math.min(previewTruncated + 1, MAX_TRUNCATED_COUNT)
          continue
        }
        hitUrls.set(finding.url, count + 1)
        previewTotal++
        kept.push({ index: i, finding })
      }
      // Ordre de l'outil conservé.
      kept.sort((a, b) => a.index - b.index)
      for (const { finding } of kept) findings.push(finding)
    }
    truncatedTotal = Math.min(truncatedTotal + truncated, MAX_TRUNCATED_COUNT)
    const status = raw['status']
    const verification = parseVerification(raw['verification'])
    outcomes.push({
      ...(verification ? { verification } : {}),
      slug,
      version: capString(raw['version']),
      status: isOutcomeStatus(status) ? status : 'error',
      durationS: finiteNonNegative(raw['duration_s']),
      error: capNullable(raw['error']),
      blockedReason: capNullable(raw['blocked_reason']),
      findings,
      ...(truncated > 0 ? { truncated } : {}),
      ...(previewTruncated > 0 ? { previewTruncated } : {})
    })
  }
  return {
    target: { kind, value: capString(rawTarget['value']) },
    runId: capString(data['run_id']),
    durationS: finiteNonNegative(data['duration_s']),
    totalFindings: total + previewTotal,
    outcomes,
    ...(truncatedTotal > 0 ? { truncatedFindings: truncatedTotal } : {}),
    ...(data['partial'] === true ? { partial: true as const } : {})
  }
}

/** Analyse la sortie de `module lint --format json` ; null si inexploitable. */
export function parseLintResult(json: string): { ok: boolean; issues: ModuleLintIssue[] } | null {
  const data = safeJsonParse(json)
  if (!isRecord(data) || typeof data['ok'] !== 'boolean') return null
  return { ok: data['ok'], issues: parseLintIssues(data['issues']) }
}

/**
 * Identité du module lue dans l'objet `manifest` de `module lint --format json`
 * ({slug, name, version, kind, trust_tier, author, domains} ; `author` = nom seul).
 * Sert à l'import d'un dossier : c'est le manifeste CONTRÔLÉ qui nomme le module,
 * jamais le nom du dossier choisi. Chaînes plafonnées, au plus MARKET_LIMITS.maxDomains
 * domaines. null si l'objet manque (manifeste illisible, moteur plus ancien), si le
 * slug est invalide ou si le type est inconnu.
 */
/**
 * Caractères retirés de l'identité d'un module TIERS avant affichage dans le dialogue
 * natif de consentement : contrôles C0/C1 (dont saut de ligne et tabulation), DEL,
 * séparateurs de ligne Unicode, marques et bascules de sens d'écriture, caractères
 * invisibles. Sans cela un manifeste pourrait ajouter de fausses lignes au dialogue
 * (« Auteur : … ») ou y inverser l'affichage d'un nom de domaine.
 */
// eslint-disable-next-line no-control-regex
const IDENTITY_UNSAFE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g

/** Texte d'identité sur UNE ligne : caractères dangereux → espace, espaces réduits, borné. */
function identityText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  // Borne AVANT nettoyage : une chaîne démesurée n'est jamais parcourue en entier.
  return capString(value).replace(IDENTITY_UNSAFE_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim()
}

export function parseLintIdentity(stdout: string): {
  slug: string
  name: string
  version: string
  kind: ModuleKind
  tier: string
  author: string
  domains: string[]
} | null {
  const data = safeJsonParse(stdout)
  if (!isRecord(data)) return null
  const manifest = data['manifest']
  if (!isRecord(manifest)) return null
  const slug = manifest['slug']
  if (!isValidSlug(slug)) return null
  const kind = manifest['kind']
  if (!isModuleKind(kind)) return null
  const domains: string[] = []
  const rawDomains = manifest['domains']
  if (Array.isArray(rawDomains)) {
    for (const entry of rawDomains) {
      if (domains.length >= LINT_IDENTITY_LIMITS.maxDomains) break
      if (typeof entry !== 'string') continue
      const domain = identityText(entry, 253)
      if (domain !== '') domains.push(domain)
    }
  }
  return {
    slug,
    name: identityText(manifest['name'], LINT_IDENTITY_LIMITS.maxNameLength) || slug,
    version: identityText(manifest['version'], MAX_VERSION_LENGTH),
    kind,
    tier: identityText(manifest['trust_tier'] ?? manifest['tier'], 40),
    author: identityText(manifest['author'], LINT_IDENTITY_LIMITS.maxAuthorLength),
    domains
  }
}

/** Analyse la sortie de `module new --format json` ; null si inexploitable. */
export function parseNewModuleResult(json: string): NewModuleResult | null {
  const data = safeJsonParse(json)
  if (!isRecord(data)) return null
  const slug = data['slug']
  if (data['ok'] === true && isValidSlug(slug)) return { ok: true, slug }
  if (data['ok'] === false) return { ok: false, error: capString(data['error']).slice(0, 500) || 'failed' }
  return null
}

/** Extrait « X.Y.Z » d'une sortie `--version` (ex. « cosint 0.3.0 ») ; null sinon. */
export function parseCosintVersion(output: string): string | null {
  if (typeof output !== 'string') return null
  const match = /\b(\d+\.\d+\.\d+)\b/.exec(output.slice(0, 1000))
  return match ? match[1] : null
}

/**
 * Type d'entité du tableau → type de cible Python. Accepte aussi les
 * identifiants hérités (domain, email, phone, social). Types personnalisés
 * (« custom:… ») et inconnus → null.
 */
export function entityTypeToModuleKind(entityType: string): ModuleKind | null {
  if (typeof entityType !== 'string' || entityType.startsWith('custom:')) return null
  if (Object.hasOwn(ENTITY_TYPE_TO_MODULE_KIND, entityType)) {
    return ENTITY_TYPE_TO_MODULE_KIND[entityType]
  }
  if (Object.hasOwn(LEGACY_ENTITY_TYPES, entityType)) {
    return LEGACY_ENTITY_TYPES[entityType]
  }
  return null
}

/**
 * Type de cible à passer au moteur pour LANCER un module sur une entité : la table de
 * base d'abord, puis les types ouverts aux modules du Market (ip, société, adresse,
 * portefeuille…). Ne dit pas quels modules sont proposés : voir modulesForEntity.
 * Les add-ons n'utilisent PAS cette fonction (entityTypeToModuleKind seulement).
 */
export function moduleRunKind(entityType: string): ModuleKind | null {
  const base = entityTypeToModuleKind(entityType)
  if (base !== null) return base
  if (typeof entityType !== 'string') return null
  return Object.hasOwn(MARKET_ENTITY_TYPE_TO_KIND, entityType) ? MARKET_ENTITY_TYPE_TO_KIND[entityType] : null
}

/**
 * Modules proposés sur une entité : admis (« declared ») et JAMAIS de palier
 * « offensive » (aucun consentement possible depuis un clic droit). Puis :
 *  - module qui déclare des `entityTypes` (Market) : proposé seulement si le type de
 *    l'entité y figure — et nulle part ailleurs ;
 *  - module sans `entityTypes` : proposé si le type de cible de la table de BASE figure
 *    dans ses `targets` (un module « meta » générique n'apparaît donc pas sur une société).
 */
export function modulesForEntity(modules: ModuleInfo[], entityType: string): ModuleInfo[] {
  if (typeof entityType !== 'string') return []
  const kind = entityTypeToModuleKind(entityType)
  return modules.filter((m) => {
    if (m.state !== 'declared' || m.tier === 'offensive') return false
    if (Array.isArray(m.entityTypes) && m.entityTypes.length > 0) return m.entityTypes.includes(entityType)
    return kind !== null && m.targets.includes(kind)
  })
}

/**
 * Modules lancés SEULEMENT quand l'utilisateur les choisit : jamais dans « tous les
 * modules compatibles ». username_sites interroge plusieurs centaines de sites (jusqu'à
 * une minute) ; person_name_search est une recherche de personnes, jamais faite par
 * accident. Le reste de la règle (une seule recherche de ce genre à la fois,
 * confirmation au-delà de 5 fiches) est dans flow/useModuleRuns.ts.
 */
export const EXPLICIT_ONLY_MODULES: ReadonlySet<string> = new Set(['username_sites', 'person_name_search'])

/** true si ce module ne part que sur demande explicite (voir EXPLICIT_ONLY_MODULES). */
export function isExplicitOnlyModule(slug: unknown): boolean {
  return typeof slug === 'string' && EXPLICIT_ONLY_MODULES.has(slug)
}

/**
 * v2.0 (D12) — modules JAMAIS essayés sur les vrais services qu'ils interrogent : leurs tests
 * ne passent que sur des réponses enregistrées. Le Market leur met le badge « Jamais essayé en
 * réel ». Retirer un slug d'ici quand un essai réel l'a validé.
 *
 * VIDE depuis les essais réels du 10/12/2026 (T-0021, E1, depuis un VPN) : ip_network_report,
 * domain_footprint et company_registries ont donné des résultats réels ; email_footprint a
 * répondu normalement (4 sources jointes, « rien de public » sur l'adresse essayée) et le
 * propriétaire a décidé de retirer aussi son badge. Le mécanisme (badge du Market, infobulle du
 * menu, ligne de l'assistant) est gardé pour un futur module livré sans essai réel. Le statut
 * « à cocher vous-même » (src/shared/modulePacks.ts) est un autre mécanisme et ne change pas :
 * il tient aussi aux conditions d'utilisation non relues.
 */
export const NEVER_TRIED_LIVE_MODULES: ReadonlySet<string> = new Set<string>([])

/** true si ce module n'a jamais été essayé en réel (voir NEVER_TRIED_LIVE_MODULES). */
export function isNeverTriedLive(slug: unknown): boolean {
  return typeof slug === 'string' && NEVER_TRIED_LIVE_MODULES.has(slug)
}

/**
 * Délai global, en secondes, donné au moteur pour UNE recherche (`--timeout`) : celui du
 * processus principal (src/main/modules.ts, même calcul), 10 s sous le plafond du processus.
 * C'est la durée maximale à annoncer pour une recherche qui lance plusieurs modules à la fois
 * (« Recherche de pseudo complète ») ; le budget d'UN module est MODULE_BUDGET_SECONDS
 * (components/modules/ModulesMenuSection.tsx).
 */
export const LOOKUP_ENGINE_TIMEOUT_S = Math.max(5, Math.floor(MODULE_LIMITS.runTimeoutMs / 1000) - 10)

/**
 * Slugs lancés quand AUCUNE liste n'est donnée (« tous les modules compatibles ») :
 * ceux de `modules`, dans l'ordre, sans les modules à demande explicite. `modules` est
 * la liste déjà filtrée pour l'entité (modulesForEntity) : cette fonction ne juge ni
 * l'état ni le palier. Une demande qui NOMME un module explicite ne passe pas par ici.
 */
export function defaultRunSlugs(modules: readonly { slug: string }[]): string[] {
  const slugs: string[] = []
  for (const mod of modules) {
    if (isExplicitOnlyModule(mod.slug) || slugs.includes(mod.slug)) continue
    slugs.push(mod.slug)
  }
  return slugs
}

/**
 * Limiteur des lignes de progression d'UNE exécution : lignes vides ignorées, chaque
 * ligne tronquée à maxLength, au plus maxLines lignes relayées puis une seule ligne
 * « … » ; null = ne rien envoyer.
 */
export function createProgressLimiter(
  maxLines: number = MODULE_LIMITS.maxProgressLines,
  maxLength: number = MODULE_LIMITS.maxProgressLineLength
): (line: string) => string | null {
  let sent = 0
  let noticeSent = false
  return (line: string): string | null => {
    if (typeof line !== 'string' || line.trim() === '') return null
    if (sent >= maxLines) {
      if (noticeSent) return null
      noticeSent = true
      return '…'
    }
    sent++
    return line.length > maxLength ? line.slice(0, maxLength) : line
  }
}

/** Issue d'une exécution de `lookup` : rapport exploitable ou code d'erreur. */
export type LookupResultClass =
  | { kind: 'done'; report: LookupReport }
  | { kind: 'error'; code: ModuleRunError }

/**
 * Classe la fin d'un `lookup` (hors annulation, délai, échec de lancement). La CLI
 * écrit le rapport MÊME sans module éligible (outcomes vide) puis sort avec le code 1 :
 * ce cas devient « no-eligible-module ». Rapport illisible → « bad-output ».
 */
export function classifyLookupResult(
  exitCode: number | null,
  report: LookupReport | null
): LookupResultClass {
  if (!report) return { kind: 'error', code: 'bad-output' }
  if (report.outcomes.length === 0 && exitCode === 1) return { kind: 'error', code: 'no-eligible-module' }
  return { kind: 'done', report }
}

/**
 * Classe la fin COMPLÈTE d'un `lookup`, délai compris. Le rapport est lu AVANT de
 * conclure au délai dépassé : la CLI l'écrit de façon atomique, donc un rapport
 * lisible est cohérent, même si l'arrêt de l'interpréteur a traîné (threads bloqués
 * dans une lecture réseau, antivirus) et que le processus a été tué après l'écriture.
 * Le moteur réécrit aussi un instantané (`partial: true`) après chaque module : si le
 * processus est tué ou s'arrête anormalement, cet instantané est UTILISÉ (résultats
 * déjà obtenus conservés, modules non terminés en erreur « interrompu ») au lieu de
 * tout jeter. « timeout » seulement quand aucun rapport exploitable n'existe, ou quand
 * l'instantané ne contient encore rien (aucun module terminé).
 * Annulation, échec de lancement et débordement de stdout restent prioritaires.
 */
export function classifyLookupRun(
  run: { code: number | null; timedOut: boolean; cancelled: boolean; overflow: boolean; spawnFailed: boolean },
  report: LookupReport | null
): LookupResultClass {
  if (run.cancelled) return { kind: 'error', code: 'cancelled' }
  if (run.spawnFailed) return { kind: 'error', code: 'spawn-failed' }
  if (run.overflow) return { kind: 'error', code: 'bad-output' }
  if (run.timedOut) {
    if (!report) return { kind: 'error', code: 'timeout' }
    // Processus tué : pas de code de sortie. Un rapport vide ne vient que du cas
    // « aucun module éligible » (voir classifyLookupResult).
    if (report.outcomes.length === 0) return { kind: 'error', code: 'no-eligible-module' }
    // Instantané de DÉBUT de run : rien n'a abouti, c'est bien un délai dépassé.
    if (report.partial && isBarePartialReport(report)) return { kind: 'error', code: 'timeout' }
    return { kind: 'done', report }
  }
  return classifyLookupResult(run.code, report)
}

/** Instantané où aucun module n'a terminé : aucun résultat, que des erreurs. */
function isBarePartialReport(report: LookupReport): boolean {
  return report.totalFindings === 0 && report.outcomes.every((o) => o.status === 'error')
}
