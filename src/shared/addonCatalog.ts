// v2.0 — Catalogue des add-ons (outils OSINT externes installés à la demande).
//
// Fichier PUR (aucun import electron / node / DOM) : utilisé par le main
// (src/main/addons.ts), le renderer (Market, menu « Modules ▸ ») et vitest
// (tests/addonCatalog.test.ts, tests/addonsMain.test.ts).
//
// Une entrée par fichier : src/shared/addons/entries/<id>.ts. Un analyseur par
// add-on : src/shared/addons/parsers/<id>.ts (registre : src/shared/addonParsers.ts).
//
// Aucune commande arbitraire : seul un slug/id connu ici peut être installé ou lancé.
import {
  MODULE_KINDS,
  MODULE_LIMITS,
  SLUG_RE,
  entityTypeToModuleKind,
  type ModuleKind
} from './cosintModules'
import {
  ADDON_IDS,
  ADDON_LANGS,
  ADDON_PLATFORMS,
  ADDON_RISKS,
  type AddonCatalogEntry,
  type AddonId,
  type AddonLang,
  type AddonPlatform,
  type AddonPythonEntry,
  type AddonRunError,
  type PyVersion
} from './addons/types'
import { buildCounterCheckArgv } from './addons/counterCheck'
import { maigret } from './addons/entries/maigret'
import { sherlock } from './addons/entries/sherlock'
import { holehe } from './addons/entries/holehe'
import { subfinder } from './addons/entries/subfinder'
import { dnstwist } from './addons/entries/dnstwist'
import { theharvester } from './addons/entries/theharvester'
import { exiftool } from './addons/entries/exiftool'
import { instaloader } from './addons/entries/instaloader'

export * from './addons/types'

/** Préfixe réservé des slugs d'add-on (aucun module Python ne peut le porter). */
export const ADDON_SLUG_PREFIX = 'addon_'

export const ADDON_ID_RE = /^[a-z][a-z0-9]{1,23}$/

/** Limites défensives des add-ons. */
export const ADDON_LIMITS = {
  /** Délai maximal d'une exécution. */
  maxTimeoutMs: 600_000,
  /** Exécutions d'add-on simultanées (chacune fait déjà des centaines de requêtes). */
  maxConcurrentRuns: 1,
  /** Octets d'image acceptés du renderer (entrée imageBytes). */
  maxImageBytes: 50 * 1024 * 1024,
  /** Fichier ORIGINAL choisi dans le dialogue du main (« Analyser un fichier… »). */
  maxFileRunBytes: 200 * 1024 * 1024,
  /** Téléchargement d'un binaire. */
  maxDownloadBytes: 256 * 1024 * 1024,
  /** Taille totale extraite d'une archive. */
  maxExtractedBytes: 512 * 1024 * 1024,
  /** Entrées d'une archive. */
  maxArchiveEntries: 20_000,
  /** Fichier de sortie lu. */
  maxOutputFileBytes: 8 * 1024 * 1024,
  /** Fichiers de sortie retenus par motif. */
  maxOutputFiles: 50,
  /** Total des fichiers de sortie lus. */
  maxOutputTotalBytes: 32 * 1024 * 1024,
  /** Fichier de verrouillage pip. */
  maxLockBytes: 2 * 1024 * 1024,
  /** Longueur maximale d'une cible texte. */
  maxTargetLength: MODULE_LIMITS.maxTargetLength,
  /** stdout conservé d'une exécution. */
  maxStdoutBytes: MODULE_LIMITS.maxStdoutBytes,
  /** Lanceur Python fixe ({ code }) : longueur maximale (ligne de commande Windows). */
  maxRunnerCodeLength: 8000,
  /** Archive source épinglée d'un outil (install.source). */
  maxSourceArchiveBytes: 32 * 1024 * 1024,
  /** Fichier fixe écrit dans le HOME d'une exécution (homeFiles). */
  maxHomeFileBytes: 64 * 1024,
  /** Nombre de fichiers fixes du HOME d'une exécution. */
  maxHomeFiles: 8
} as const

/**
 * Hôtes admis pour une archive source épinglée (install.source) : archives d'étiquette
 * GitHub (github.com/…/archive/refs/tags/… redirige vers codeload.github.com).
 */
export const ADDON_SOURCE_HOSTS: readonly string[] = ['codeload.github.com', 'github.com']

/** Licences admises (SPDX). Une nouvelle licence exige une revue. */
export const ADDON_LICENSES: readonly string[] = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'MPL-2.0',
  'GPL-2.0-only',
  'GPL-2.0-or-later',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'AGPL-3.0-only',
  'Artistic-1.0-Perl OR GPL-1.0-or-later'
]

/** Marqueurs d'argv admis (élément ENTIER uniquement). */
export const ADDON_PLACEHOLDERS = ['{target}', '{outDir}', '{inputFile}'] as const
export type AddonPlaceholder = (typeof ADDON_PLACEHOLDERS)[number]

/**
 * Catalogue assemblé (ordre d'affichage). v2.0 — PhoneInfoga retiré (D10) : une copie
 * déjà installée sous userData/addons/phoneinfoga/ n'a plus de fiche ; addonById et
 * addonBySlug renvoient null, donc toute exécution est refusée (invalid-request).
 */
export const ADDON_CATALOG: readonly AddonCatalogEntry[] = [
  maigret,
  sherlock,
  holehe,
  subfinder,
  dnstwist,
  theharvester,
  exiftool,
  instaloader
]

// ─────────────────────────────────────────────────────────────────────
// Recherche dans le catalogue (clés propres, jamais de chaîne de prototypes).
// ─────────────────────────────────────────────────────────────────────

/** true si la chaîne porte le préfixe réservé « addon_ » (connu ou non). */
export function hasAddonPrefix(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ADDON_SLUG_PREFIX)
}

export function addonById(id: unknown): AddonCatalogEntry | null {
  if (typeof id !== 'string' || !ADDON_ID_RE.test(id)) return null
  return ADDON_CATALOG.find((e) => e.id === id) ?? null
}

export function addonBySlug(slug: unknown): AddonCatalogEntry | null {
  if (!hasAddonPrefix(slug)) return null
  return addonById(slug.slice(ADDON_SLUG_PREFIX.length))
}

/** Slug d'un add-on CONNU du catalogue. */
export function isAddonSlug(value: unknown): value is string {
  return addonBySlug(value) !== null
}

export function addonSlug(id: AddonId): string {
  return `${ADDON_SLUG_PREFIX}${id}`
}

export function isAddonLang(value: unknown): value is AddonLang {
  return typeof value === 'string' && (ADDON_LANGS as readonly string[]).includes(value)
}

/** Add-ons acceptant ce type de cible. */
export function addonsForKind(kind: ModuleKind): AddonCatalogEntry[] {
  return ADDON_CATALOG.filter((e) => e.inputs.includes(kind))
}

/** Add-ons proposés sur une entité du tableau (type d'entité → type de cible). */
export function addonsForEntityType(entityType: string): AddonCatalogEntry[] {
  const kind = entityTypeToModuleKind(entityType)
  return kind === null ? [] : addonsForKind(kind)
}

/** Plateforme binaire courante ('win32-x64' | 'linux-x64') ; null si non prise en charge. */
export function addonPlatformKey(platform: string, arch: string): AddonPlatform | null {
  const key = `${platform}-${arch}`
  return (ADDON_PLATFORMS as readonly string[]).includes(key) ? (key as AddonPlatform) : null
}

export function meetsPyVersion(v: { major: number; minor: number }, min: PyVersion): boolean {
  return v.major > min[0] || (v.major === min[0] && v.minor >= min[1])
}

export function belowPyVersion(v: { major: number; minor: number }, max: PyVersion | null): boolean {
  if (max === null) return true
  return v.major < max[0] || (v.major === max[0] && v.minor < max[1])
}

// ─────────────────────────────────────────────────────────────────────
// Validation / normalisation de la cible (zone NON fiable : renderer).
// ─────────────────────────────────────────────────────────────────────

export type AddonTargetError =
  | 'empty'
  | 'too-long'
  | 'control-chars'
  | 'invalid-format'
  | 'reserved-name'
  | 'leading-dash'
  | 'not-text'
  | 'wrong-platform'

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

/** Noms de périphériques Windows : un outil qui écrit « <cible>.txt » ouvrirait CON, NUL… */
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i

export function isWindowsReservedName(segment: string): boolean {
  const base = segment.split('.')[0].trim()
  return WINDOWS_RESERVED_RE.test(base)
}

/**
 * Nom d'utilisateur : lettres/chiffres Unicode, « . », « _ », « - » (1..64). Exclut
 * « / \ : * ? " < > | { } » et espaces : plusieurs outils écrivent un fichier nommé
 * d'après la cible (Sherlock « <cible>.csv »), et Sherlock lit « {?} » comme joker.
 */
const USERNAME_RE = /^[\p{L}\p{N}._-]{1,64}$/u
/** Adresse e-mail restreinte (partie locale sans « / », domaine LDH). */
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/
/** Nom de domaine ASCII (IDN en punycode « xn-- »), au moins deux labels. */
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/
/** Identifiant Instagram. */
const INSTAGRAM_RE = /^[A-Za-z0-9._]{1,30}$/

export type AddonTargetResult = { ok: true; value: string } | { ok: false; error: AddonTargetError }

function instagramFromInput(value: string): string {
  let v = value
  const m = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(v)
  if (m) v = m[1]
  if (v.startsWith('@')) v = v.slice(1)
  return v
}

/**
 * Valide et normalise la cible d'un add-on selon targetRule. Ne lève jamais.
 *  - username : voir USERNAME_RE ; refuse « . » initial, noms réservés Windows ;
 *  - email : minuscules pour le domaine ;
 *  - domain : minuscules, point final retiré, schéma/chemin refusés ;
 *  - phone : E.164 « +<8..15 chiffres> » (espaces, points, tirets, parenthèses retirés) ;
 *  - instagram : accepte « @nom » et « https://instagram.com/nom/ » → « nom » ;
 *  - none : aucune cible texte (entrée imageBytes) → toujours refusé ici.
 * Si targetEndOfOptions est false, toute cible commençant par « - » est refusée.
 */
export function normalizeAddonTarget(entry: AddonCatalogEntry, raw: unknown): AddonTargetResult {
  if (typeof raw !== 'string') return { ok: false, error: 'not-text' }
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: false, error: 'empty' }
  if (trimmed.length > ADDON_LIMITS.maxTargetLength) return { ok: false, error: 'too-long' }
  if (CONTROL_RE.test(trimmed)) return { ok: false, error: 'control-chars' }
  let value: string
  switch (entry.targetRule) {
    case 'username': {
      if (!USERNAME_RE.test(trimmed) || trimmed.startsWith('.') || /^\.+$/.test(trimmed)) {
        return { ok: false, error: 'invalid-format' }
      }
      if (isWindowsReservedName(trimmed)) return { ok: false, error: 'reserved-name' }
      value = trimmed
      break
    }
    case 'email': {
      if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) return { ok: false, error: 'invalid-format' }
      const at = trimmed.lastIndexOf('@')
      value = `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`
      break
    }
    case 'domain': {
      const lower = trimmed.toLowerCase().replace(/\.$/, '')
      if (!DOMAIN_RE.test(lower)) return { ok: false, error: 'invalid-format' }
      value = lower
      break
    }
    case 'phone': {
      const compact = trimmed.replace(/[\s().-]/g, '')
      const intl = compact.startsWith('00') ? `+${compact.slice(2)}` : compact
      if (!/^\+[1-9][0-9]{7,14}$/.test(intl)) return { ok: false, error: 'invalid-format' }
      value = intl
      break
    }
    case 'instagram': {
      const name = instagramFromInput(trimmed)
      if (!INSTAGRAM_RE.test(name) || /^\.+$/.test(name)) return { ok: false, error: 'invalid-format' }
      if (isWindowsReservedName(name)) return { ok: false, error: 'reserved-name' }
      value = name
      break
    }
    default:
      return { ok: false, error: 'invalid-format' }
  }
  if (!entry.targetEndOfOptions && value.startsWith('-')) return { ok: false, error: 'leading-dash' }
  return { ok: true, value }
}

/** URL de profil Instagram (instagram.com, www. ou m.), schéma facultatif. */
const INSTAGRAM_PROFILE_URL_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/[^/?#\s]+\/?(?:[?#]\S*)?$/i

/**
 * Cible d'un add-on lancé depuis une ENTITÉ du tableau.
 *  - `lookupTarget` : valeur déjà ramenée à l'identifiant (entityLookupTarget) ;
 *  - `rawTitle` : titre brut de l'entité.
 * Un add-on propre à une plateforme (targetRule 'instagram') sur un profil social
 * (kind 'social') n'accepte QUE une URL de cette plateforme : un profil GitHub ou X
 * « torvalds » ne devient jamais le compte Instagram « torvalds » ('wrong-platform').
 */
export function normalizeAddonSeedTarget(
  entry: AddonCatalogEntry,
  kind: ModuleKind,
  lookupTarget: string,
  rawTitle: string
): AddonTargetResult {
  if (entry.targetRule === 'instagram' && kind === 'social') {
    const raw = typeof rawTitle === 'string' ? rawTitle.trim() : ''
    if (raw === '') return { ok: false, error: 'empty' }
    if (!INSTAGRAM_PROFILE_URL_RE.test(raw)) return { ok: false, error: 'wrong-platform' }
    return normalizeAddonTarget(entry, raw)
  }
  return normalizeAddonTarget(entry, lookupTarget)
}

/** Erreur de cible, ou null si la cible est acceptable. */
export function addonTargetError(entry: AddonCatalogEntry, raw: unknown): AddonTargetError | null {
  const res = normalizeAddonTarget(entry, raw)
  return res.ok ? null : res.error
}

// ─────────────────────────────────────────────────────────────────────
// Construction des argv (aucune concaténation de chaîne avec une valeur).
// ─────────────────────────────────────────────────────────────────────

const PY_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const PY_MODULE_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/
const DISTRIBUTION_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/

function isPlaceholder(value: string): value is AddonPlaceholder {
  return (ADDON_PLACEHOLDERS as readonly string[]).includes(value)
}

/**
 * Arguments placés entre l'interpréteur du venv et l'argv de l'outil :
 * `-I -X utf8 -m <module>` ou `-I -X utf8 -c "<code fixe>"`. null si invalide.
 * -I : ni cwd ni site utilisateur dans sys.path (un json.py posé dans le dossier
 * de sortie n'est jamais importé) ; -X utf8 : -I ignore PYTHONUTF8.
 */
export function addonPythonPrefix(entry: AddonPythonEntry): string[] | null {
  if ('module' in entry) {
    return PY_MODULE_RE.test(entry.module) ? ['-I', '-X', 'utf8', '-m', entry.module] : null
  }
  if ('code' in entry) {
    const code = entry.code
    if (typeof code !== 'string' || code.trim() === '' || code.length > ADDON_LIMITS.maxRunnerCodeLength) return null
    // eslint-disable-next-line no-control-regex
    if (/[\0\r]/.test(code)) return null
    return ['-I', '-X', 'utf8', '-c', code]
  }
  const { module, func } = entry.callable
  if (!PY_MODULE_RE.test(module) || !PY_IDENT_RE.test(func)) return null
  return ['-I', '-X', 'utf8', '-c', `import sys;from ${module} import ${func};sys.exit(${func}())`]
}

/** Valeurs des marqueurs, calculées par le main. */
export interface AddonArgvValues {
  target?: string
  outDir: string
  inputFile?: string
}

/**
 * argv de l'outil (sans interpréteur ni point d'entrée). Chaque marqueur remplace un
 * élément ENTIER ; tout autre élément contenant « { » ou « } » invalide le gabarit.
 * text : '{target}' obligatoire, '{inputFile}' interdit ; imageBytes : l'inverse.
 * null si le gabarit ou les valeurs sont invalides.
 */
export function buildAddonArgv(entry: AddonCatalogEntry, values: AddonArgvValues): string[] | null {
  const argv = entry.argv
  const hasTarget = argv.includes('{target}')
  const hasInput = argv.includes('{inputFile}')
  if (entry.input === 'text' && (!hasTarget || hasInput)) return null
  if (entry.input === 'imageBytes' && (!hasInput || hasTarget)) return null
  if (typeof values.outDir !== 'string' || values.outDir === '') return null
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const element = argv[i]
    if (isPlaceholder(element)) {
      if (element === '{target}') {
        if (typeof values.target !== 'string' || values.target === '') return null
        if (entry.targetEndOfOptions && argv[i - 1] !== '--') return null
        if (!entry.targetEndOfOptions && values.target.startsWith('-')) return null
        out.push(values.target)
      } else if (element === '{outDir}') {
        out.push(values.outDir)
      } else {
        if (typeof values.inputFile !== 'string' || values.inputFile === '') return null
        out.push(values.inputFile)
      }
      continue
    }
    if (element.includes('{') || element.includes('}')) return null
    out.push(element)
  }
  return out
}

/**
 * argv pip (après l'interpréteur du venv) : installation par empreintes uniquement,
 * roues seulement. `sdistPackages` (exception nominative, voir AddonSdistException) :
 * `--no-binary=<noms>` pour CES paquets seulement + `--no-build-isolation` (le backend
 * de construction, épinglé dans le verrou, est installé avant). null si un nom est invalide.
 */
export function buildAddonPipArgv(lockPath: string, sdistPackages: readonly string[] = []): string[] | null {
  if (!sdistPackages.every((p) => typeof p === 'string' && DISTRIBUTION_RE.test(p))) return null
  return [
    '-I',
    '-m',
    'pip',
    'install',
    '--disable-pip-version-check',
    '--no-input',
    '--progress-bar',
    'off',
    '--no-cache-dir',
    '--require-hashes',
    '--no-deps',
    '--only-binary=:all:',
    ...(sdistPackages.length > 0 ? [`--no-binary=${sdistPackages.join(',')}`, '--no-build-isolation'] : []),
    '-r',
    lockPath
  ]
}

/**
 * argv pip de l'archive source épinglée (install.source), après le verrou : aucun index
 * (`--no-index`), aucune dépendance, aucune isolation de construction (backend déjà
 * installé depuis le verrou), empreinte exigée (`--require-hashes`, portée par la ligne
 * de `reqPath`, voir addonSourceRequirementText).
 */
export function buildAddonSourcePipArgv(reqPath: string): string[] {
  return [
    '-I',
    '-m',
    'pip',
    'install',
    '--disable-pip-version-check',
    '--no-input',
    '--progress-bar',
    'off',
    '--no-cache-dir',
    '--require-hashes',
    '--no-deps',
    '--no-index',
    '--no-build-isolation',
    '-r',
    reqPath
  ]
}

/**
 * Fichier d'exigence de l'archive source : `<distribution> @ <file:///…> --hash=sha256:<hex>`.
 * `fileUrl` est calculé par le main (pathToFileURL d'un fichier du dossier de préparation).
 * null si un élément est invalide (URL non file:///, espace, saut de ligne, empreinte).
 */
export function addonSourceRequirementText(distribution: string, fileUrl: string, sha256: string): string | null {
  if (!DISTRIBUTION_RE.test(distribution)) return null
  if (typeof fileUrl !== 'string' || !fileUrl.startsWith('file:///') || /[\s#]/.test(fileUrl)) return null
  if (!/\.tar\.gz$/.test(fileUrl)) return null
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null
  return `${distribution} @ ${fileUrl} --hash=sha256:${sha256}\n`
}

/** URL https d'une archive source admise (hôte de ADDON_SOURCE_HOSTS, sans identifiants ni port). */
export function isAllowedSourceUrl(url: string): boolean {
  if (typeof url !== 'string' || /\s/.test(url)) return false
  try {
    const u = new URL(url)
    return (
      u.protocol === 'https:' &&
      u.username === '' &&
      u.password === '' &&
      u.port === '' &&
      ADDON_SOURCE_HOSTS.includes(u.hostname)
    )
  } catch {
    return false
  }
}

/** Nom de paquet normalisé (PEP 503). */
export function canonicalPackageName(name: string): string {
  return name.toLowerCase().replace(/[._-]+/g, '-')
}

/** argv du contrôle après installation pip : imprime la version installée. */
export function buildAddonVersionCheckArgv(distribution: string): string[] | null {
  if (!DISTRIBUTION_RE.test(distribution)) return null
  return ['-I', '-X', 'utf8', '-c', `import importlib.metadata as m;print(m.version('${distribution}'))`]
}

// ─────────────────────────────────────────────────────────────────────
// Requêtes IPC (renderer → main), validées ici.
// ─────────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isModuleKind(value: unknown): value is ModuleKind {
  return typeof value === 'string' && (MODULE_KINDS as readonly string[]).includes(value)
}

export type ValidatedAddonRun =
  | { ok: true; entry: AddonCatalogEntry; target: string; kind: ModuleKind; lang: AddonLang; verify: boolean }
  | { ok: false; error: AddonRunError }

/** Valide { id, target, kind, lang?, verify? } (exécution texte). */
export function validateAddonRunRequest(payload: unknown): ValidatedAddonRun {
  if (!isRecord(payload)) return { ok: false, error: 'invalid-request' }
  const entry = addonById(payload['id'])
  if (!entry || entry.input !== 'text') return { ok: false, error: 'invalid-request' }
  const kind = payload['kind']
  if (!isModuleKind(kind) || !entry.inputs.includes(kind)) return { ok: false, error: 'invalid-request' }
  const target = normalizeAddonTarget(entry, payload['target'])
  if (!target.ok) return { ok: false, error: 'invalid-target' }
  const lang = isAddonLang(payload['lang']) ? payload['lang'] : 'fr'
  // Contre-vérification : activée sauf refus EXPLICITE (`false`) ; toute autre valeur = défaut.
  return { ok: true, entry, target: target.value, kind, lang, verify: payload['verify'] !== false }
}

export type ValidatedAddonImageRun =
  | { ok: true; entry: AddonCatalogEntry; label: string; bytes: Uint8Array; ext: ImageExtension; lang: AddonLang }
  | { ok: false; error: AddonRunError }

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value
  if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') return new Uint8Array(value as ArrayBuffer)
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  return null
}

/** Valide { id, label, bytes, lang? } (exécution sur les octets d'une image). */
export function validateAddonImageRunRequest(payload: unknown): ValidatedAddonImageRun {
  if (!isRecord(payload)) return { ok: false, error: 'invalid-request' }
  const entry = addonById(payload['id'])
  if (!entry || entry.input !== 'imageBytes') return { ok: false, error: 'invalid-request' }
  const bytes = toBytes(payload['bytes'])
  if (!bytes || bytes.byteLength === 0) return { ok: false, error: 'invalid-request' }
  if (bytes.byteLength > ADDON_LIMITS.maxImageBytes) return { ok: false, error: 'image-too-large' }
  const ext = sniffImageExtension(bytes)
  if (!ext) return { ok: false, error: 'image-unsupported' }
  const rawLabel = typeof payload['label'] === 'string' ? payload['label'].trim() : ''
  const label = rawLabel === '' || CONTROL_RE.test(rawLabel) ? 'image' : rawLabel.slice(0, ADDON_LIMITS.maxTargetLength)
  const lang = isAddonLang(payload['lang']) ? payload['lang'] : 'fr'
  return { ok: true, entry, label, bytes, ext, lang }
}

export type ValidatedAddonFileRun =
  | { ok: true; entry: AddonCatalogEntry & { fileRun: NonNullable<AddonCatalogEntry['fileRun']> }; lang: AddonLang }
  | { ok: false; error: AddonRunError }

/**
 * Valide { id, lang? } (« Analyser un fichier… »). Seuls `id` et `lang` sont lus :
 * tout autre champ (chemin, nom…) est IGNORÉ — le fichier est choisi dans le
 * dialogue natif du main, jamais désigné par le renderer.
 */
export function validateAddonFileRunRequest(payload: unknown): ValidatedAddonFileRun {
  if (!isRecord(payload)) return { ok: false, error: 'invalid-request' }
  const entry = addonById(payload['id'])
  if (!entry || entry.input !== 'imageBytes' || !entry.fileRun) return { ok: false, error: 'invalid-request' }
  const lang = isAddonLang(payload['lang']) ? payload['lang'] : 'fr'
  return { ok: true, entry: entry as AddonCatalogEntry & { fileRun: NonNullable<AddonCatalogEntry['fileRun']> }, lang }
}

/** Nom de fichier (dernier segment, séparateurs / et \). */
function baseName(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

/**
 * Extension ACCEPTÉE d'un fichier choisi (minuscules, sans point), ou null si absente
 * ou hors liste de l'entrée. Le fichier est copié sous `input.<ext>` : ExifTool
 * s'appuie sur l'extension pour certains formats (conteneurs Office/ZIP, RAW).
 */
export function fileRunExtension(entry: Pick<AddonCatalogEntry, 'fileRun'>, path: unknown): string | null {
  if (typeof path !== 'string' || !entry.fileRun) return null
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return null
  const ext = name.slice(dot + 1).toLowerCase()
  if (!/^[a-z0-9]{1,5}$/.test(ext)) return null
  return entry.fileRun.extensions.includes(ext) ? ext : null
}

/**
 * Libellé sûr du fichier choisi (nom SANS dossier) : caractères de contrôle et de
 * direction retirés, blancs compactés, borné. Sert de titre à la graine et de cible
 * informative du rapport ; le chemin complet ne quitte jamais le main.
 */
export function fileRunLabel(path: unknown): string {
  if (typeof path !== 'string') return 'file'
  const cleaned = baseName(path)
    .replace(new RegExp(CONTROL_RE.source, 'g'), '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return 'file'
  return cleaned.slice(0, ADDON_LIMITS.maxTargetLength)
}

export type ImageExtension = 'jpg' | 'png' | 'gif' | 'webp' | 'tif' | 'bmp' | 'heic' | 'avif'

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let s = ''
  for (let i = start; i < start + length && i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return s
}

/**
 * Extension déduite des OCTETS MAGIQUES (jamais du nom ni du type MIME fournis par
 * le renderer). null si format non reconnu.
 */
export function sniffImageExtension(bytes: Uint8Array): ImageExtension | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png'
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'gif'
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp'
  if (ascii(bytes, 0, 4) === 'II*\x00' || ascii(bytes, 0, 4) === 'MM\x00*') return 'tif'
  if (ascii(bytes, 0, 2) === 'BM') return 'bmp'
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4)
    if (brand === 'avif' || brand === 'avis') return 'avif'
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic'
  }
  return null
}

// ─────────────────────────────────────────────────────────────────────
// Fichiers de verrouillage pip et motifs de sortie (purs, testés).
// ─────────────────────────────────────────────────────────────────────

/** Texte du verrou normalisé avant empreinte : BOM retiré, CRLF/CR → LF. */
export function normalizeLockText(text: string): string {
  return text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
}

const REQ_SPEC_RE =
  /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?:\[[A-Za-z0-9._, -]+\])?==([A-Za-z0-9.+!_-]+)(?:\s*;\s*([^\\@]+))?$/
const HASH_TOKEN_RE = /^--hash=sha256:[0-9a-f]{64}$/

export type LockCheck =
  | { ok: true; packages: Array<{ name: string; version: string; line: string }> }
  | { ok: false; reason: string }

/**
 * Contrôle d'un fichier de verrouillage : chaque exigence est `nom==version` (marqueur
 * d'environnement facultatif) suivie d'au moins un `--hash=sha256:…` ; AUCUNE option
 * pip (`-e`, `-r`, `--index-url`, `--find-links`…), aucune URL, aucun chemin.
 */
export function checkLockText(text: string): LockCheck {
  const lines = normalizeLockText(text).split('\n')
  const logical: string[] = []
  let current = ''
  for (const raw of lines) {
    const noComment = raw.replace(/(^|\s)#.*$/, '').trimEnd()
    if (noComment.endsWith('\\')) {
      current += `${noComment.slice(0, -1)} `
      continue
    }
    current += noComment
    if (current.trim() !== '') logical.push(current.trim().replace(/\s+/g, ' '))
    current = ''
  }
  if (current.trim() !== '') logical.push(current.trim().replace(/\s+/g, ' '))
  const packages: Array<{ name: string; version: string; line: string }> = []
  for (const line of logical) {
    if (line.includes('://')) return { ok: false, reason: `url: ${line.slice(0, 80)}` }
    if (line.startsWith('-')) return { ok: false, reason: `option: ${line.slice(0, 80)}` }
    const idx = line.indexOf(' --hash=')
    if (idx === -1) return { ok: false, reason: `no-hash: ${line.slice(0, 80)}` }
    const spec = line.slice(0, idx).trim()
    const hashes = line.slice(idx + 1).split(' ')
    const m = REQ_SPEC_RE.exec(spec)
    if (!m) return { ok: false, reason: `spec: ${spec.slice(0, 80)}` }
    if (!hashes.every((h) => HASH_TOKEN_RE.test(h))) return { ok: false, reason: `hash: ${spec.slice(0, 80)}` }
    packages.push({ name: canonicalPackageName(m[1]), version: m[2], line })
  }
  if (packages.length === 0) return { ok: false, reason: 'empty' }
  return { ok: true, packages }
}

/**
 * Sous-verrou : les lignes logiques (exigence + empreintes) des paquets `names`,
 * extraites d'un verrou DÉJÀ vérifié. Sert à installer le backend de construction
 * d'une exception sdist avant le reste. null si un nom manque ou si le verrou est invalide.
 */
export function lockSubsetText(text: string, names: readonly string[]): string | null {
  if (names.length === 0) return null
  const check = checkLockText(text)
  if (!check.ok) return null
  const wanted = new Set(names.map(canonicalPackageName))
  const picked = check.packages.filter((p) => wanted.has(p.name))
  if (new Set(picked.map((p) => p.name)).size !== wanted.size) return null
  return `${picked.map((p) => p.line).join('\n')}\n`
}

const PATTERN_SEGMENT_RE = /^[A-Za-z0-9._*-]+$/

/**
 * Compile un motif de sortie (chemin relatif, segments séparés par « / », « * » =
 * tout sauf « / »). null si le motif est dangereux (absolu, « .. », « \ », « : »…).
 */
export function compileOutputPattern(pattern: string): RegExp | null {
  if (typeof pattern !== 'string' || pattern === '' || pattern.length > 200) return null
  const segments = pattern.split('/')
  if (segments.length > 4) return null
  const parts: string[] = []
  for (const seg of segments) {
    if (!PATTERN_SEGMENT_RE.test(seg) || seg === '.' || seg === '..' || seg.includes('**')) return null
    parts.push(
      seg
        .split('*')
        .map((p) => p.replace(/[.+?^${}()|[\]\\-]/g, '\\$&'))
        .join('[^/]*')
    )
  }
  return new RegExp(`^${parts.join('/')}$`)
}

// ─────────────────────────────────────────────────────────────────────
// Invariants d'une entrée (tests + garde du main).
// ─────────────────────────────────────────────────────────────────────

const SHA256_RE = /^[0-9a-f]{64}$/

function textOk(t: { fr: string; en: string; pl: string } | undefined, min = 1): boolean {
  return !!t && ADDON_LANGS.every((l) => typeof t[l] === 'string' && t[l].trim().length >= min)
}

/**
 * Chemin d'un fichier fixe du HOME (homeFiles) : relatif, « / », 1 à 4 segments
 * [A-Za-z0-9._-]{1,64}, jamais « . » ni « .. » ni nom réservé Windows.
 */
export function isSafeHomeFilePath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) return false
  const segments = path.split('/')
  if (segments.length > 4) return false
  return segments.every(
    (s) => /^[A-Za-z0-9._-]{1,64}$/.test(s) && s !== '.' && s !== '..' && !s.endsWith('.') && !isWindowsReservedName(s)
  )
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}

/**
 * Problèmes d'une entrée (liste vide = conforme). `stub` relâche les seules
 * exigences d'empreintes/URL (valeurs provisoires) ; tout le reste est exigé.
 */
export function addonEntryProblems(entry: AddonCatalogEntry): string[] {
  const p: string[] = []
  const stub = entry.stub === true
  if (!(ADDON_IDS as readonly string[]).includes(entry.id) || !ADDON_ID_RE.test(entry.id)) p.push('id')
  if (entry.slug !== `${ADDON_SLUG_PREFIX}${entry.id}` || !SLUG_RE.test(entry.slug)) p.push('slug')
  if (!entry.name || entry.name.length > 60) p.push('name')
  if (!/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/.test(entry.version)) p.push('version')
  if (!/^https:\/\/[^\s]+$/.test(entry.repo)) p.push('repo')
  if (!ADDON_LICENSES.includes(entry.license)) p.push('license')
  if (!(ADDON_RISKS as readonly string[]).includes(entry.risk)) p.push('risk')
  // Rappel « adresse IP / VPN » : booléen strict ; un outil actif ou intrusif contacte
  // forcément des tiers depuis l'adresse IP de l'utilisateur, il ne peut pas s'en dispenser.
  if (typeof entry.opsecNotice !== 'boolean') p.push('opsecNotice')
  else if (entry.risk !== 'passive' && !entry.opsecNotice) p.push('opsecNotice.risk')
  if (!textOk(entry.contacts)) p.push('contacts')
  if (!textOk(entry.notice, 40)) p.push('notice')
  if (!Number.isInteger(entry.timeoutMs) || entry.timeoutMs < 10_000 || entry.timeoutMs > ADDON_LIMITS.maxTimeoutMs) {
    p.push('timeoutMs')
  }
  if (!Number.isInteger(entry.maxFindings) || entry.maxFindings < 1 || entry.maxFindings > MODULE_LIMITS.maxFindingsPerRun) {
    p.push('maxFindings')
  }
  if (!(entry.approxSizeMb > 0 && entry.approxSizeMb < 2000)) p.push('approxSizeMb')
  if (entry.inputs.length === 0 || !entry.inputs.every((k) => isModuleKind(k))) p.push('inputs')
  if (entry.input === 'imageBytes' && (entry.targetRule !== 'none' || !entry.inputs.every((k) => k === 'image'))) {
    p.push('input/targetRule')
  }
  if (entry.input === 'text' && entry.targetRule === 'none') p.push('input/targetRule')
  if (entry.fileRun) {
    const { extensions, maxBytes } = entry.fileRun
    if (entry.input !== 'imageBytes') p.push('fileRun.input')
    if (
      extensions.length === 0 ||
      !extensions.every((e) => /^[a-z0-9]{1,5}$/.test(e)) ||
      new Set(extensions).size !== extensions.length
    ) {
      p.push('fileRun.extensions')
    }
    if (!(Number.isInteger(maxBytes) && maxBytes > 0 && maxBytes <= ADDON_LIMITS.maxFileRunBytes)) {
      p.push('fileRun.maxBytes')
    }
  }
  if (entry.ephemeralHome !== undefined && entry.ephemeralHome !== true) p.push('ephemeralHome')
  if (entry.homeFiles) {
    if (entry.ephemeralHome !== true) p.push('homeFiles.ephemeralHome')
    if (entry.homeFiles.length === 0 || entry.homeFiles.length > ADDON_LIMITS.maxHomeFiles) p.push('homeFiles.count')
    const seen = new Set<string>()
    for (const f of entry.homeFiles) {
      if (!isSafeHomeFilePath(f.path) || seen.has(f.path.toLowerCase())) p.push(`homeFiles.path:${f.path}`)
      seen.add(f.path.toLowerCase())
      if (typeof f.text !== 'string' || f.text.includes(String.fromCharCode(0)) || utf8Length(f.text) > ADDON_LIMITS.maxHomeFileBytes) {
        p.push(`homeFiles.text:${f.path}`)
      }
    }
  }
  if (entry.output.parser !== entry.id) p.push('output.parser')
  for (const f of entry.output.files) {
    if (!compileOutputPattern(f.pattern)) p.push(`output.pattern:${f.pattern}`)
    if (!(f.maxBytes > 0 && f.maxBytes <= ADDON_LIMITS.maxOutputFileBytes)) p.push('output.maxBytes')
    if (!(Number.isInteger(f.maxFiles) && f.maxFiles >= 1 && f.maxFiles <= ADDON_LIMITS.maxOutputFiles)) {
      p.push('output.maxFiles')
    }
  }
  // argv : marqueurs en élément entier, « -- » avant {target} si l'outil le permet.
  for (let i = 0; i < entry.argv.length; i++) {
    const a = entry.argv[i]
    if (typeof a !== 'string' || a === '') p.push(`argv[${i}]`)
    else if (!isPlaceholder(a) && (a.includes('{') || a.includes('}'))) p.push(`argv-partial-placeholder[${i}]`)
    else if (/[\n\r\0]/.test(a)) p.push(`argv-control[${i}]`)
  }
  if (buildAddonArgv(entry, { target: 'cosint', outDir: '/tmp/o', inputFile: '/tmp/i/input.jpg' }) === null) {
    p.push('argv-template')
  }
  if (entry.input === 'text') {
    const ti = entry.argv.indexOf('{target}')
    if (entry.argv.lastIndexOf('{target}') !== ti) p.push('argv-target-twice')
    if (entry.targetEndOfOptions && entry.argv[ti - 1] !== '--') p.push('argv-end-of-options')
  }
  if (entry.counterCheck) {
    const cc = entry.counterCheck
    // Réservée aux recherches de pseudonyme : le « pseudonyme impossible » n'a de sens que là.
    if (entry.input !== 'text' || entry.targetRule !== 'username' || !entry.targetEndOfOptions) p.push('counterCheck.input')
    if (!/^--[a-z][a-z-]{1,30}$/.test(cc.siteOption)) p.push('counterCheck.siteOption')
    if (!(Number.isInteger(cc.maxSites) && cc.maxSites >= 1 && cc.maxSites <= MODULE_LIMITS.maxFindingsPerRun)) {
      p.push('counterCheck.maxSites')
    }
    if (!Number.isInteger(cc.timeoutMs) || cc.timeoutMs < 10_000 || cc.timeoutMs > ADDON_LIMITS.maxTimeoutMs) {
      p.push('counterCheck.timeoutMs')
    }
    if (cc.files.length === 0) p.push('counterCheck.files')
    for (const f of cc.files) {
      if (!compileOutputPattern(f.pattern)) p.push(`counterCheck.pattern:${f.pattern}`)
      if (!(f.maxBytes > 0 && f.maxBytes <= ADDON_LIMITS.maxOutputFileBytes)) p.push('counterCheck.maxBytes')
      if (!(Number.isInteger(f.maxFiles) && f.maxFiles >= 1 && f.maxFiles <= ADDON_LIMITS.maxOutputFiles)) {
        p.push('counterCheck.maxFiles')
      }
    }
    if (
      buildCounterCheckArgv(entry, { outDir: '/tmp/o', username: 'abcdefghijkl', sites: ['GitHub'] }) === null
    ) {
      p.push('counterCheck.argv')
    }
  }
  const install = entry.install
  if (install.type === 'pip') {
    if (!DISTRIBUTION_RE.test(install.distribution)) p.push('pip.distribution')
    if (install.requirement !== `${install.distribution}==${entry.version}`) p.push('pip.requirement')
    if (install.lockFile !== `${entry.id}.txt`) p.push('pip.lockFile')
    if (!stub && !SHA256_RE.test(install.lockSha256)) p.push('pip.lockSha256')
    if (addonPythonPrefix(install.entry) === null) p.push('pip.entry')
    if (install.onlyBinary !== true) p.push('pip.onlyBinary')
    if (install.sdist) {
      const { packages, buildRequires } = install.sdist
      if (packages.length === 0 || buildAddonPipArgv('/l', packages) === null) p.push('pip.sdist.packages')
      if (buildRequires.length === 0 || !buildRequires.every((n) => DISTRIBUTION_RE.test(n))) {
        p.push('pip.sdist.buildRequires')
      }
      // Construction depuis la source : interpréteurs bornés à ceux réellement essayés.
      if (install.python.maxExclusive === null) p.push('pip.sdist.maxExclusive')
    }
    if (install.source) {
      const s = install.source
      if (!stub) {
        if (!isAllowedSourceUrl(s.url)) p.push('pip.source.url')
        if (!SHA256_RE.test(s.sha256)) p.push('pip.source.sha256')
      }
      if (!(Number.isInteger(s.maxBytes) && s.maxBytes > 0 && s.maxBytes <= ADDON_LIMITS.maxSourceArchiveBytes)) {
        p.push('pip.source.maxBytes')
      }
      if (s.buildRequires.length === 0 || !s.buildRequires.every((n) => DISTRIBUTION_RE.test(n))) {
        p.push('pip.source.buildRequires')
      }
      if (install.python.maxExclusive === null) p.push('pip.source.maxExclusive')
    }
    const [maj, min] = install.python.min
    if (!(maj === 3 && min >= 11)) p.push('pip.python.min')
  } else {
    const platforms = Object.keys(install.assets)
    if (platforms.length === 0) p.push('binary.assets')
    for (const key of platforms) {
      if (!(ADDON_PLATFORMS as readonly string[]).includes(key)) p.push(`binary.platform:${key}`)
      const asset = install.assets[key as AddonPlatform]
      if (!asset) continue
      if (!stub) {
        if (!/^https:\/\/[^\s]+$/.test(asset.url)) p.push(`binary.url:${key}`)
        if (!SHA256_RE.test(asset.sha256)) p.push(`binary.sha256:${key}`)
      }
      if (!['zip', 'tar.gz', 'none'].includes(asset.archive)) p.push(`binary.archive:${key}`)
      if (
        !/^[A-Za-z0-9._()+-]+(?:\/[A-Za-z0-9._()+-]+)*$/.test(asset.exe) ||
        asset.exe.split('/').some((s) => s === '..' || s === '.')
      ) {
        p.push(`binary.exe:${key}`)
      }
    }
    if (!(install.maxDownloadBytes > 0 && install.maxDownloadBytes <= ADDON_LIMITS.maxDownloadBytes)) {
      p.push('binary.maxDownloadBytes')
    }
    if (!(install.maxExtractedBytes > 0 && install.maxExtractedBytes <= ADDON_LIMITS.maxExtractedBytes)) {
      p.push('binary.maxExtractedBytes')
    }
    if (install.smokeArgv?.some((a) => a.includes('{') || a.includes('}'))) p.push('binary.smokeArgv')
  }
  return p
}

/** Matière du consentement : un changement de version, de risque ou d'avis l'invalide. */
export function addonConsentMaterial(entry: AddonCatalogEntry): string {
  return `${entry.id}|${entry.version}|${entry.risk}|${entry.notice.fr}`
}
