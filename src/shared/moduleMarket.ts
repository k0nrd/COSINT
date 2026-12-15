// Contrat partagé du « Market » des modules : catalogue LOCAL livré avec
// l'application (cosint/market/index.json), états affichés, codes d'erreur et
// résultats des cinq canaux IPC modules:market-* / modules:delete /
// modules:import-folder.
//
// Ce fichier est PUR (aucun import electron / node / DOM) : il est type-checké par
// tsconfig.node.json ET tsconfig.web.json et testé par vitest
// (tests/moduleMarket.test.ts). Aucune fonction ne lève : entrée invalide → null,
// false ou liste vide.
//
// Rien ici ne télécharge quoi que ce soit : le catalogue est un fichier du paquet,
// « installer » = copier un dossier du paquet vers le dossier des modules utilisateur.

import type { ModuleKind, ModuleInfo, ModuleLintIssue } from './cosintModules'
import { isModuleKind, isRecord, isValidSlug, moduleRunKind, parseDomainsTotal, safeJsonParse } from './cosintModules'

/** Plafonds du catalogue et de l'import d'un dossier (copie bornée côté main). */
export const MARKET_LIMITS = {
  maxIndexBytes: 524288,
  maxModules: 200,
  maxFiles: 64,
  maxFileBytes: 524288,
  maxModuleBytes: 2097152,
  maxDepth: 3,
  maxEntriesVisited: 500,
  maxSegmentLength: 64,
  maxNameLength: 200,
  maxDescriptionLength: 500,
  maxNoticeLength: 800,
  maxDomains: 50,
  maxTargets: 20,
  maxAuthorLength: 120,
  maxImportIssues: 50,
  maxIncludedNoticeLength: 2400,
  maxAttributionLength: 500
} as const

/** Slug admis au Market et à l'import : plus strict que SLUG_RE (3 à 40 caractères). */
export const MARKET_SLUG_RE = /^[a-z][a-z0-9_]{2,39}$/

/** Extensions de fichier admises dans un dossier de module (comparées en minuscules). */
export const MARKET_FILE_EXTENSIONS = [
  '.py',
  '.yaml',
  '.yml',
  '.md',
  '.txt',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.csv'
] as const

/** Fichiers sans extension admis (nom exact). */
export const MARKET_BARE_FILES = ['LICENSE', 'NOTICE'] as const

/** Dossiers ignorés en silence à la copie et au calcul d'empreinte. */
export const MARKET_SKIPPED_DIRS = ['__pycache__', '.pytest_cache', '.git', '.venv', '.idea', '.vscode'] as const

export type MarketSource = 'bundled' | 'market' | 'personal'
export type MarketModuleState = 'included' | 'available' | 'installed' | 'update' | 'modified' | 'personal'
export type MarketLang = 'fr' | 'en' | 'pl'

/** Texte du catalogue ; `pl` absent → repli sur `en`. */
export interface MarketText {
  fr: string
  en: string
  pl?: string
}

/** Fichier d'un module du catalogue ; `path` POSIX, relatif au dossier du module. */
export interface MarketFile {
  path: string
  size: number
  sha256: string
}

export interface MarketIndexEntry {
  slug: string
  version: string
  kind: ModuleKind
  targets: ModuleKind[]
  entityTypes: string[]
  name: MarketText
  description: MarketText
  notice: MarketText
  /** Nom de l'auteur seulement (author.name du manifeste) : jamais d'adresse. */
  author: string
  license: string
  domains: string[]
  files: MarketFile[]
  bytes: number
  /** Empreinte de l'arbre : sha256 des lignes « <sha256>  <path>\n » dans l'ordre de `files`. */
  digest: string
  /** Le manifeste demande l'avertissement OPSEC (`opsec_notice: true`). Absent sinon. */
  opsecNotice?: true
  /** Le manifeste déclare un module sans réseau (`offline: true`). Absent sinon. */
  offline?: true
}

/** Module livré avec l'application (cosint/modules), listé sans Python. */
export interface MarketIncludedEntry {
  slug: string
  version: string
  kind: ModuleKind
  targets: ModuleKind[]
  name: string
  description: string
  author: string
  license: string | null
  /** Au plus MARKET_LIMITS.maxDomains hôtes ; le nombre réel est dans `domainsTotal`. */
  domains: string[]
  /** Nombre total d'hôtes du manifeste ; absent si l'index ne l'écrit pas ou s'il est invalide. */
  domainsTotal?: number
  /** `legal_notice` du manifeste, remis en paragraphes (un seul « \n » entre deux). */
  notice?: MarketText
  /**
   * `data_license` du manifeste : licence des DONNÉES tierces livrées avec le module
   * (`license` reste la licence du code). Absent si le manifeste n'en déclare pas.
   */
  dataLicense?: string
  /**
   * `data_attribution` du manifeste : citation de ces données, une ligne par langue.
   * Jamais présent sans `dataLicense`.
   */
  dataAttribution?: MarketText
  opsecNotice?: true
  offline?: true
}

export interface MarketIndex {
  schema: 1
  modules: MarketIndexEntry[]
  included: MarketIncludedEntry[]
}

/** Trace d'une installation ou d'un import (userData/cosint-market.json). */
export interface MarketRecord {
  slug: string
  source: 'market' | 'import'
  version: string
  digest: string
  installedAt: string
}

export interface MarketModuleItem {
  slug: string
  source: MarketSource
  state: MarketModuleState
  name: MarketText
  description: MarketText
  /** Notice légale donnée par le catalogue ; null pour un module personnel ou sans notice. */
  notice: MarketText | null
  /** Version installée (ou livrée) ; null si le module est seulement disponible. */
  version: string | null
  /** Version du catalogue ; pour un module personnel : non null = conflit de slug avec le catalogue. */
  catalogVersion: string | null
  /** null seulement pour un module personnel listé sans Python. */
  kind: ModuleKind | null
  targets: ModuleKind[]
  entityTypes: string[]
  domains: string[]
  /** Nombre total d'hôtes quand `domains` est coupée (« + N autres »). Absent sinon. */
  domainsTotal?: number
  /**
   * Avertissement OPSEC demandé par le module. Pour un module présent dans la liste du
   * moteur (`installed`), c'est SA valeur qui compte ; sinon celle du catalogue.
   */
  opsecNotice?: true
  /** Module sans réseau ; même règle de priorité que `opsecNotice`. */
  offline?: true
  author: string | null
  license: string | null
  /** Module livré seulement : licence de ses données tierces. Absent sinon. */
  dataLicense?: string
  /** Module livré seulement : attribution de ces données. Absent sinon. */
  dataAttribution?: MarketText
  bytes: number | null
  integrity: 'verified' | 'modified' | null
  removable: boolean
}

export const MARKET_ERROR_CODES = [
  'invalid-request',
  'market-unavailable',
  'unknown-module',
  'already-installed',
  'not-installed',
  'up-to-date',
  'slug-invalid',
  'slug-bundled',
  'slug-conflict',
  'tier-refused',
  'busy',
  'cancelled',
  'declined',
  'python-not-ready',
  'source-invalid',
  'too-many-files',
  'too-large',
  'too-deep',
  'forbidden-file',
  'symlink',
  'lint-failed',
  'integrity',
  'locked',
  'io'
] as const
export type MarketErrorCode = (typeof MARKET_ERROR_CODES)[number]

export type MarketListResult =
  | { ok: true; modules: MarketModuleItem[]; pythonReady: boolean }
  | { ok: false; error: MarketErrorCode }

export type MarketOpResult =
  | { ok: true; slug: string; version: string | null }
  | { ok: false; error: MarketErrorCode; detail?: string }

/** `issues` : au plus MARKET_LIMITS.maxImportIssues, erreurs d'abord. */
export type MarketImportResult =
  | { ok: true; slug: string; name: string; version: string }
  | { ok: false; error: MarketErrorCode; issues?: ModuleLintIssue[] }

// ─────────────────────────────────────────────────────────────────────
// Validateurs
// ─────────────────────────────────────────────────────────────────────

const MARKET_LANGS: readonly string[] = ['fr', 'en', 'pl']

/** Segment de chemin : commence par une lettre, un chiffre ou « _ » (jamais « . »). */
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/

/** Noms de périphériques Windows (CON, NUL, COM1…) : refusés avec ou sans extension. */
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

const SHA256_RE = /^[0-9a-f]{64}$/

/** Nom d'hôte (lettres, chiffres, « . », « - »), 253 caractères au plus. */
const HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/

/** Caractères de contrôle C0/C1, DEL, séparateurs de ligne Unicode. */
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
/** Idem, saut de ligne « \n » admis (descriptions et notices). */
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_LF_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/

const MAX_VERSION_LENGTH = 64
const MAX_LICENSE_LENGTH = 64

/** Fichiers que tout module du catalogue doit lister (contrôle F001 du moteur, plan 3.4). */
const REQUIRED_MODULE_FILES: readonly string[] = ['manifest.yaml', 'module.py', 'LEGAL.md']

/**
 * Taille en octets UTF-8 d'un texte, sans TextEncoder ni Buffer (fichier pur). Une
 * demi-paire isolée compte 3 octets (U+FFFD), comme le ferait un encodeur.
 */
function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

export function isMarketSlug(v: unknown): v is string {
  return typeof v === 'string' && MARKET_SLUG_RE.test(v) && isValidSlug(v)
}

export function isMarketLang(v: unknown): v is MarketLang {
  return typeof v === 'string' && MARKET_LANGS.includes(v)
}

export function isMarketErrorCode(v: unknown): v is MarketErrorCode {
  return typeof v === 'string' && (MARKET_ERROR_CODES as readonly string[]).includes(v)
}

/**
 * Chemin relatif sûr à l'intérieur d'un dossier de module : séparateur « / » seulement,
 * 1 à maxDepth segments, aucun segment « . » / « .. » / vide, pas de chemin absolu,
 * pas d'antislash ni de « : » (lettre de lecteur, flux NTFS), pas de segment finissant
 * par un point, pas de nom de périphérique Windows, segment de maxSegmentLength au plus.
 */
export function isSafeModuleRelPath(p: string): boolean {
  if (typeof p !== 'string' || p === '' || p.length > MARKET_LIMITS.maxDepth * (MARKET_LIMITS.maxSegmentLength + 1)) {
    return false
  }
  if (p.includes('\\') || p.includes(':') || p.startsWith('/')) return false
  const segments = p.split('/')
  if (segments.length > MARKET_LIMITS.maxDepth) return false
  for (const segment of segments) {
    if (segment.length < 1 || segment.length > MARKET_LIMITS.maxSegmentLength) return false
    if (!SEGMENT_RE.test(segment) || segment.endsWith('.')) return false
    if (WINDOWS_RESERVED_RE.test(segment.split('.')[0])) return false
  }
  return true
}

/**
 * Fichier admis dans un dossier de module : extension de MARKET_FILE_EXTENSIONS
 * (casse ignorée) ou nom exact de MARKET_BARE_FILES. Tout le reste est refusé
 * (.exe, .dll, .pyd, .pyc, .ps1, .sh…). Ne valide PAS le chemin : voir isSafeModuleRelPath.
 */
export function isAllowedModuleFile(relPath: string): boolean {
  if (typeof relPath !== 'string' || relPath === '') return false
  const base = relPath.slice(relPath.lastIndexOf('/') + 1)
  if (base === '') return false
  if ((MARKET_BARE_FILES as readonly string[]).includes(base)) return true
  const dot = base.lastIndexOf('.')
  // « .py » seul (fichier caché sans nom) n'est pas un fichier de module.
  if (dot <= 0) return false
  return (MARKET_FILE_EXTENSIONS as readonly string[]).includes(base.slice(dot).toLowerCase())
}

// ─────────────────────────────────────────────────────────────────────
// Versions et textes
// ─────────────────────────────────────────────────────────────────────

/** « 1.2.10-rc1+b3 » → nombres [1, 2, 10] et drapeau de pré-version. */
function versionParts(version: string): { nums: number[]; pre: boolean } {
  const text = typeof version === 'string' ? version.trim() : ''
  const withoutBuild = text.split('+')[0]
  const dash = withoutBuild.indexOf('-')
  const core = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash)
  // Une partie non numérique vaut 0 : la comparaison ne lève jamais.
  const nums = core.split('.').map((part) => (/^\d{1,9}$/.test(part) ? Number(part) : 0))
  return { nums, pre: dash !== -1 }
}

/**
 * Compare deux versions pointées, nombre par nombre (« 1.10.0 » > « 1.9.0 », « 1.2 » =
 * « 1.2.0 »). À nombres égaux, une pré-version (« 1.0.0-rc1 ») est plus basse que la
 * version finale. Rend -1, 0 ou 1.
 */
export function compareVersions(a: string, b: string): number {
  const va = versionParts(a)
  const vb = versionParts(b)
  const length = Math.max(va.nums.length, vb.nums.length)
  for (let i = 0; i < length; i++) {
    const diff = (va.nums[i] ?? 0) - (vb.nums[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (va.pre !== vb.pre) return va.pre ? -1 : 1
  return 0
}

/** Texte du catalogue dans la langue de l'interface (`pl` absent ou vide → `en`). */
export function marketText(t: MarketText, lang: MarketLang): string {
  if (lang === 'fr') return t.fr
  if (lang === 'pl' && typeof t.pl === 'string' && t.pl !== '') return t.pl
  return t.en
}

// ─────────────────────────────────────────────────────────────────────
// Lecture de index.json — tout ou rien
// ─────────────────────────────────────────────────────────────────────

function boundedString(raw: unknown, max: number, multiline = false): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length < 1 || raw.length > max || raw.trim() === '') return null
  if ((multiline ? CONTROL_EXCEPT_LF_RE : CONTROL_RE).test(raw)) return null
  return raw
}

function parseText(raw: unknown, max: number, multiline: boolean): MarketText | null {
  if (!isRecord(raw)) return null
  const fr = boundedString(raw['fr'], max, multiline)
  const en = boundedString(raw['en'], max, multiline)
  if (fr === null || en === null) return null
  if (raw['pl'] === undefined) return { fr, en }
  const pl = boundedString(raw['pl'], max, multiline)
  return pl === null ? null : { fr, en, pl }
}

/** Liste de types de cible sans doublon ; null si une valeur est inconnue ou la liste trop longue. */
function parseKinds(raw: unknown, min: number): ModuleKind[] | null {
  if (!Array.isArray(raw) || raw.length < min || raw.length > MARKET_LIMITS.maxTargets) return null
  const kinds: ModuleKind[] = []
  for (const entry of raw) {
    if (!isModuleKind(entry) || kinds.includes(entry)) return null
    kinds.push(entry)
  }
  return kinds
}

function parseDomains(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MARKET_LIMITS.maxDomains) return null
  const domains: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || !HOST_RE.test(entry)) return null
    domains.push(entry)
  }
  return domains
}

/** Types d'entité : chacun connu de moduleRunKind, et son type de cible dans `targets`. */
function parseEntityTypes(raw: unknown, targets: ModuleKind[]): string[] | null {
  if (!Array.isArray(raw) || raw.length > MARKET_LIMITS.maxTargets) return null
  const types: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || types.includes(entry)) return null
    const kind = moduleRunKind(entry)
    if (kind === null || !targets.includes(kind)) return null
    types.push(entry)
  }
  return types
}

function isByteCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
}

function parseFiles(raw: unknown): MarketFile[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MARKET_LIMITS.maxFiles) return null
  const files: MarketFile[] = []
  // Deux chemins ne différant que par la casse désignent le même fichier sous Windows.
  const seen = new Set<string>()
  let total = 0
  for (const entry of raw) {
    if (!isRecord(entry)) return null
    const path = entry['path']
    if (typeof path !== 'string' || !isSafeModuleRelPath(path) || !isAllowedModuleFile(path)) return null
    const key = path.toLowerCase()
    if (seen.has(key)) return null
    seen.add(key)
    const size = entry['size']
    if (!isByteCount(size, MARKET_LIMITS.maxFileBytes)) return null
    total += size
    if (total > MARKET_LIMITS.maxModuleBytes) return null
    const sha256 = entry['sha256']
    if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null
    files.push({ path, size, sha256 })
  }
  // Un module sans manifeste, sans code ou sans mentions légales n'est pas installable.
  // Casse exacte, comme le générateur de l'index : le moteur lit ces noms tels quels.
  for (const required of REQUIRED_MODULE_FILES) if (!files.some((file) => file.path === required)) return null
  return files
}

/** Drapeaux `opsecNotice` / `offline` : booléen `true` strict, sinon absents. */
function parseFlags(raw: Record<string, unknown>): { opsecNotice?: true; offline?: true } {
  return {
    ...(raw['opsecNotice'] === true ? { opsecNotice: true as const } : {}),
    ...(raw['offline'] === true ? { offline: true as const } : {})
  }
}

/**
 * Drapeaux d'un élément du Market : ceux du module listé par le moteur s'il est admis
 * (c'est lui qui s'exécute), sinon ceux du catalogue, sinon ceux du module refusé.
 */
function itemFlags(
  mod: ModuleInfo | undefined,
  entry: { opsecNotice?: true; offline?: true } | undefined
): { opsecNotice?: true; offline?: true } {
  const from = mod && mod.state === 'declared' ? mod : (entry ?? mod)
  return {
    ...(from?.opsecNotice === true ? { opsecNotice: true as const } : {}),
    ...(from?.offline === true ? { offline: true as const } : {})
  }
}

function parseIndexEntry(raw: unknown): MarketIndexEntry | null {
  if (!isRecord(raw)) return null
  const slug = raw['slug']
  if (!isMarketSlug(slug)) return null
  const version = boundedString(raw['version'], MAX_VERSION_LENGTH)
  const kind = raw['kind']
  if (version === null || !isModuleKind(kind)) return null
  const targets = parseKinds(raw['targets'], 1)
  if (targets === null) return null
  const entityTypes = parseEntityTypes(raw['entityTypes'], targets)
  const name = parseText(raw['name'], MARKET_LIMITS.maxNameLength, false)
  const description = parseText(raw['description'], MARKET_LIMITS.maxDescriptionLength, true)
  const notice = parseText(raw['notice'], MARKET_LIMITS.maxNoticeLength, true)
  if (entityTypes === null || name === null || description === null || notice === null) return null
  const author = boundedString(raw['author'], MARKET_LIMITS.maxAuthorLength)
  const license = boundedString(raw['license'], MAX_LICENSE_LENGTH)
  const domains = parseDomains(raw['domains'])
  const files = parseFiles(raw['files'])
  if (author === null || license === null || domains === null || files === null) return null
  const bytes = raw['bytes']
  if (!isByteCount(bytes, MARKET_LIMITS.maxModuleBytes)) return null
  // `bytes` est la somme des tailles listées : une taille affichée fausse annule l'index.
  if (bytes !== files.reduce((sum, file) => sum + file.size, 0)) return null
  const digest = raw['digest']
  if (typeof digest !== 'string' || !SHA256_RE.test(digest)) return null
  return {
    slug, version, kind, targets, entityTypes, name, description, notice, author, license, domains, files, bytes, digest,
    ...parseFlags(raw)
  }
}

type IncludedLegal = Pick<MarketIncludedEntry, 'notice' | 'dataLicense' | 'dataAttribution'>

/**
 * Notice, licence des données et attribution d'un module livré. Chaque clé peut manquer ;
 * présente et invalide, ou attribution sans licence des données → null (entrée refusée,
 * donc index refusé). Seules les clés lues figurent dans l'objet rendu.
 */
function parseIncludedLegal(raw: Record<string, unknown>): IncludedLegal | null {
  const legal: IncludedLegal = {}
  if (raw['notice'] !== undefined) {
    const notice = parseText(raw['notice'], MARKET_LIMITS.maxIncludedNoticeLength, true)
    if (notice === null) return null
    legal.notice = notice
  }
  if (raw['dataLicense'] !== undefined) {
    const dataLicense = boundedString(raw['dataLicense'], MAX_LICENSE_LENGTH)
    if (dataLicense === null) return null
    legal.dataLicense = dataLicense
  }
  if (raw['dataAttribution'] !== undefined) {
    const dataAttribution = parseText(raw['dataAttribution'], MARKET_LIMITS.maxAttributionLength, false)
    if (dataAttribution === null || legal.dataLicense === undefined) return null
    legal.dataAttribution = dataAttribution
  }
  return legal
}

function parseIncludedEntry(raw: unknown): MarketIncludedEntry | null {
  if (!isRecord(raw)) return null
  const slug = raw['slug']
  // Les modules livrés suivent la règle du moteur (SLUG_RE), pas celle du Market.
  if (!isValidSlug(slug)) return null
  const version = boundedString(raw['version'], MAX_VERSION_LENGTH)
  const kind = raw['kind']
  if (version === null || !isModuleKind(kind)) return null
  const targets = parseKinds(raw['targets'], 0)
  const name = boundedString(raw['name'], MARKET_LIMITS.maxNameLength)
  const rawDescription = raw['description']
  const description = rawDescription === '' ? '' : boundedString(rawDescription, MARKET_LIMITS.maxDescriptionLength, true)
  const author = raw['author'] === '' ? '' : boundedString(raw['author'], MARKET_LIMITS.maxAuthorLength)
  const rawLicense = raw['license']
  const license = rawLicense === null || rawLicense === undefined ? null : boundedString(rawLicense, MAX_LICENSE_LENGTH)
  const domains = parseDomains(raw['domains'])
  if (targets === null || name === null || description === null || author === null || domains === null) return null
  if (license === null && rawLicense !== null && rawLicense !== undefined) return null
  // Valeur invalide ou absente : ignorée, l'entrée reste acceptée (affichage seulement).
  const domainsTotal = parseDomainsTotal(raw['domainsTotal'], domains.length)
  const legal = parseIncludedLegal(raw)
  if (legal === null) return null
  return {
    slug, version, kind, targets, name, description, author, license, domains,
    ...(domainsTotal !== null ? { domainsTotal } : {}),
    ...legal,
    ...parseFlags(raw)
  }
}

/**
 * Lit cosint/market/index.json. TOUT OU RIEN : une seule entrée hors contrat (limite
 * dépassée, chemin de fichier dangereux, slug en double ou présent dans les deux
 * listes, type d'entité inconnu ou dont le type de cible n'est pas dans `targets`,
 * manifest.yaml / module.py / LEGAL.md absent de `files`, `bytes` ≠ somme des tailles)
 * rend null — un catalogue partiellement faux n'est jamais présenté. Les clés
 * inconnues sont ignorées et ne sont pas recopiées. Pour un module livré, `notice`,
 * `dataLicense` et `dataAttribution` peuvent manquer ; présentes, elles suivent la même
 * règle que le reste (et une attribution exige `dataLicense`).
 */
export function parseMarketIndex(text: string): MarketIndex | null {
  if (typeof text !== 'string' || text.length > MARKET_LIMITS.maxIndexBytes) return null
  // La limite est en OCTETS (UTF-8) : un texte accentué pèse plus que sa longueur.
  if (text.length * 3 > MARKET_LIMITS.maxIndexBytes && utf8ByteLength(text) > MARKET_LIMITS.maxIndexBytes) return null
  const data = safeJsonParse(text)
  if (!isRecord(data) || data['schema'] !== 1) return null
  const rawModules = data['modules']
  const rawIncluded = data['included']
  if (!Array.isArray(rawModules) || !Array.isArray(rawIncluded)) return null
  if (rawModules.length > MARKET_LIMITS.maxModules || rawIncluded.length > MARKET_LIMITS.maxModules) return null
  const seen = new Set<string>()
  const modules: MarketIndexEntry[] = []
  for (const raw of rawModules) {
    const entry = parseIndexEntry(raw)
    if (entry === null || seen.has(entry.slug)) return null
    seen.add(entry.slug)
    modules.push(entry)
  }
  const included: MarketIncludedEntry[] = []
  for (const raw of rawIncluded) {
    const entry = parseIncludedEntry(raw)
    if (entry === null || seen.has(entry.slug)) return null
    seen.add(entry.slug)
    included.push(entry)
  }
  return { schema: 1, modules, included }
}

// ─────────────────────────────────────────────────────────────────────
// Liste présentée par le Market et décoration de la liste du moteur
// ─────────────────────────────────────────────────────────────────────

function sameText(text: string): MarketText {
  return { fr: text, en: text }
}

/**
 * Construit la liste du Market : EXACTEMENT un élément par slug (l'identifiant du
 * renderer est « module:<slug> »).
 *  1. chaque module livré (`index.included`) : « included », non supprimable. Un dossier
 *     utilisateur portant un slug livré ne produit aucun second élément. Sa notice, la
 *     licence de ses données et leur attribution viennent de l'index (les autres éléments
 *     n'ont ni `dataLicense` ni `dataAttribution`) ;
 *  2. chaque module du catalogue qui a une trace `source: 'market'` : « modified » si son
 *     slug est dans `modifiedSlugs`, sinon « update » si le catalogue est plus récent,
 *     sinon « installed » ;
 *  3. chaque module du catalogue sans trace ni dossier utilisateur de ce slug : « available » ;
 *  4. chaque dossier de `userDirs` non couvert par 1 ou 2 : « personal », supprimable ;
 *     détails pris dans `installed` (même slug, origine « user ») s'il y figure, sinon
 *     nom = slug et `kind: null` (Python non prêt). Si le slug est aussi celui d'un
 *     module du catalogue, `catalogVersion` est renseigné (conflit) et l'entrée du
 *     catalogue n'est pas listée ;
 *  5. chaque module `installed` d'origine « user » sans élément ci-dessus (module rangé
 *     dans un sous-dossier ou un dossier d'un autre nom) : « personal », NON supprimable.
 */
export function buildMarketItems(input: {
  index: MarketIndex
  records: MarketRecord[]
  installed: ModuleInfo[]
  userDirs: string[]
  modifiedSlugs: string[]
}): MarketModuleItem[] {
  const { index, records, installed, userDirs, modifiedSlugs } = input
  const items: MarketModuleItem[] = []
  const taken = new Set<string>()
  const userDirSet = new Set(userDirs)
  const modified = new Set(modifiedSlugs)
  const recordBySlug = new Map<string, MarketRecord>()
  for (const record of records) if (!recordBySlug.has(record.slug)) recordBySlug.set(record.slug, record)
  const catalogBySlug = new Map<string, MarketIndexEntry>()
  for (const entry of index.modules) catalogBySlug.set(entry.slug, entry)
  const userModuleBySlug = new Map<string, ModuleInfo>()
  const bundledModuleBySlug = new Map<string, ModuleInfo>()
  for (const mod of installed) {
    if (mod.origin === 'user' && !userModuleBySlug.has(mod.slug)) userModuleBySlug.set(mod.slug, mod)
    if (mod.origin === 'bundled' && !bundledModuleBySlug.has(mod.slug)) bundledModuleBySlug.set(mod.slug, mod)
  }

  // 1. Modules livrés.
  for (const entry of index.included) {
    if (taken.has(entry.slug)) continue
    taken.add(entry.slug)
    items.push({
      slug: entry.slug,
      source: 'bundled',
      state: 'included',
      name: sameText(entry.name),
      description: sameText(entry.description),
      notice: entry.notice ? { ...entry.notice } : null,
      version: entry.version,
      catalogVersion: null,
      kind: entry.kind,
      targets: [...entry.targets],
      entityTypes: [],
      domains: [...entry.domains],
      ...(entry.domainsTotal !== undefined ? { domainsTotal: entry.domainsTotal } : {}),
      ...itemFlags(bundledModuleBySlug.get(entry.slug), entry),
      author: entry.author === '' ? null : entry.author,
      license: entry.license,
      ...(entry.dataLicense !== undefined ? { dataLicense: entry.dataLicense } : {}),
      ...(entry.dataAttribution !== undefined ? { dataAttribution: { ...entry.dataAttribution } } : {}),
      bytes: null,
      integrity: null,
      removable: false
    })
  }

  // 2 et 3. Modules du catalogue.
  for (const entry of index.modules) {
    if (taken.has(entry.slug)) continue
    const record = recordBySlug.get(entry.slug)
    const installedFromMarket = record !== undefined && record.source === 'market'
    // Dossier utilisateur du même slug sans trace Market : traité en 4 (conflit).
    if (!installedFromMarket && userDirSet.has(entry.slug)) continue
    taken.add(entry.slug)
    const common = {
      slug: entry.slug,
      name: { ...entry.name },
      description: { ...entry.description },
      notice: { ...entry.notice },
      catalogVersion: entry.version,
      kind: entry.kind,
      targets: [...entry.targets],
      entityTypes: [...entry.entityTypes],
      domains: [...entry.domains],
      author: entry.author,
      license: entry.license,
      bytes: entry.bytes
    }
    if (installedFromMarket) {
      const isModified = modified.has(entry.slug)
      const state: MarketModuleState = isModified
        ? 'modified'
        : compareVersions(entry.version, record.version) > 0
          ? 'update'
          : 'installed'
      items.push({
        ...common,
        // Module installé : les drapeaux de la copie installée l'emportent sur le catalogue.
        ...itemFlags(userModuleBySlug.get(entry.slug), entry),
        source: 'market',
        state,
        version: record.version,
        integrity: isModified ? 'modified' : 'verified',
        removable: true
      })
    } else {
      items.push({
        ...common,
        ...itemFlags(undefined, entry),
        source: 'market',
        state: 'available',
        version: null,
        integrity: null,
        removable: false
      })
    }
  }

  // 4 et 5. Modules personnels.
  const personalItem = (slug: string, removable: boolean): MarketModuleItem => {
    const mod = userModuleBySlug.get(slug)
    const record = recordBySlug.get(slug)
    const catalog = catalogBySlug.get(slug)
    return {
      slug,
      source: 'personal',
      state: 'personal',
      name: sameText(mod ? mod.name : slug),
      description: sameText(mod ? mod.description : ''),
      notice: null,
      version: mod ? mod.version || null : record ? record.version || null : null,
      catalogVersion: catalog ? catalog.version : null,
      kind: mod ? mod.kind : null,
      targets: mod ? [...mod.targets] : [],
      entityTypes: mod && Array.isArray(mod.entityTypes) ? [...mod.entityTypes] : [],
      domains: mod ? [...mod.domains] : [],
      ...(mod && mod.domainsTotal !== undefined ? { domainsTotal: mod.domainsTotal } : {}),
      ...itemFlags(mod, undefined),
      author: mod && mod.author !== '' ? mod.author : null,
      license: mod ? (mod.license ?? null) : null,
      bytes: null,
      integrity: null,
      removable
    }
  }
  for (const dir of userDirs) {
    if (!isValidSlug(dir) || taken.has(dir)) continue
    taken.add(dir)
    items.push(personalItem(dir, true))
  }
  for (const mod of installed) {
    if (mod.origin !== 'user' || taken.has(mod.slug)) continue
    taken.add(mod.slug)
    items.push(personalItem(mod.slug, false))
  }
  return items
}

/**
 * Complète la liste du moteur pour le renderer : `source` par défaut d'après l'origine,
 * puis, pour un module utilisateur qui a une trace `source: 'market'` ET une entrée du
 * catalogue, `source: 'market'` et les `entityTypes` du catalogue. Un module importé
 * (ou personnel) n'a pas d'`entityTypes` : il suit la règle de base de modulesForEntity.
 * Ne modifie pas les objets reçus. `index` null (catalogue illisible) : valeurs par défaut.
 */
export function decorateModules(mods: ModuleInfo[], index: MarketIndex | null, records: MarketRecord[]): ModuleInfo[] {
  const marketSlugs = new Set<string>()
  for (const record of records) if (record.source === 'market') marketSlugs.add(record.slug)
  const catalogBySlug = new Map<string, MarketIndexEntry>()
  if (index) for (const entry of index.modules) catalogBySlug.set(entry.slug, entry)
  return mods.map((mod) => {
    const fallback: MarketSource = mod.origin === 'bundled' ? 'bundled' : 'personal'
    const entry = mod.origin === 'user' && marketSlugs.has(mod.slug) ? catalogBySlug.get(mod.slug) : undefined
    if (entry) return { ...mod, source: 'market', entityTypes: [...entry.entityTypes] }
    // Une source 'market' sans trace ni catalogue ne se conserve pas.
    return { ...mod, source: mod.source === 'market' || mod.source === undefined ? fallback : mod.source }
  })
}
