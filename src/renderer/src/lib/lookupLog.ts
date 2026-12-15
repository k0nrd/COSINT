/**
 * v2.0 (T-0018, L10) — journal des recherches : une entrée par recherche lancée depuis ce
 * tableau (modules et add-ons), écrite à la FIN de la recherche, même vide ou bloquée.
 *
 * « Journal de travail, indicatif, non probant » (D14) : seuls les éditeurs et l'admin
 * écrivent, un visiteur ne le voit pas ; une suppression venue d'un autre poste est
 * refusée (entre postes 2.0, voir sync/roleGuard.ts) ; seul l'admin purge.
 *
 * Modèle (brief T-0018 §2) :
 *  - la racine `lookupLog` est un Y.ARRAY d'objets JSON FIGÉS, jamais un Y.Map, jamais
 *    modifiés : modifier serait supprimer (donc révoqué), et deux restaurations simultanées
 *    d'un Y.Map par id tourneraient sans fin ;
 *  - une suppression refusée est réparée par des COPIES insérées : à la lecture, les copies
 *    IDENTIQUES d'un même `id` sont fusionnées ; des copies DIFFÉRENTES sont toutes rendues,
 *    marquées « en conflit » (une copie fausse ne remplace jamais l'originale en silence) ;
 *  - la purge monte l'ÉPOQUE (`meta.lookupLogPurge`, clé réservée à l'admin) et supprime
 *    tout dans la même transaction : une entrée d'époque plus ancienne est purgée, sa
 *    suppression est légitime et n'est jamais restaurée ;
 *  - plafond : 5 000 `id` distincts ou 4 Mio de texte, une seule règle à l'écriture et à la
 *    lecture. Au-delà, on n'écrit plus (jamais de coupe automatique : ce serait supprimer).
 *
 * Les entrées viennent d'autres postes : tout est relu défensivement (`sanitize…`), et les
 * exports partent de `readLookupLog`, jamais du contenu brut du Y.Array.
 *
 * Ni React ni lib/serialization.ts ici ; sync/model.ts n'importe jamais ce fichier.
 */
import * as Y from 'yjs'
import { storeState } from 'y-indexeddb'
import {
  ENTITY_TYPE_TO_MODULE_KIND,
  isModuleKind,
  isPreviewFindingField,
  isValidSlug,
  MARKET_ENTITY_TYPE_TO_KIND,
  moduleRunKind,
  MODULE_LIMITS,
  type LookupReport,
  type ModuleKind,
  type ModuleRunError
} from '@shared/cosintModules'
import { PREVIEW_FIELD } from '@shared/profilePreview'
import type { BoardHandle } from '@/sync/BoardDoc'
import {
  effectiveRole,
  findLookupLog,
  getLookupLog,
  getMetaMap,
  LOOKUP_LOG_PURGE_KEY,
  readLookupLogEpoch,
  readMeta
} from '@/sync/model'

// ——— Constantes ———

/** Plafond du journal : nombre d'`id` distincts de l'époque courante. */
export const LOOKUP_LOG_MAX_ENTRIES = 5000
/** Plafond du journal : somme des `JSON.stringify` des entrées distinctes (caractères). */
export const LOOKUP_LOG_MAX_CHARS = 4 * 1024 * 1024
/**
 * Version du TEXTE de la phrase d'information (`journal.notice.body`). À augmenter quand il
 * change sur le fond : le bandeau revient chez tous (réglage `lookupLogNoticeSeen`).
 */
export const LOOKUP_LOG_NOTICE_VERSION = 1
/** Origine des écritures du journal (ajout, purge) : jamais `localOrigin`, donc hors Ctrl+Z. */
export const LOOKUP_LOG_ORIGIN: object = { source: 'cosint-lookup-log' }
/** Origine des copies insérées pour réparer une suppression refusée. */
export const LOOKUP_LOG_RESTORE_ORIGIN: object = { source: 'cosint-lookup-log-restore' }

/** État d'un outil dans une recherche (mêmes valeurs que `OUTCOME_STATUSES` du moteur). */
export type LookupOutcome = 'ok' | 'empty' | 'degraded' | 'blocked' | 'error' | 'cancelled'
export const LOOKUP_OUTCOMES: readonly LookupOutcome[] = ['ok', 'empty', 'degraded', 'blocked', 'error', 'cancelled']

/** Un outil (module ou add-on) d'une recherche. */
export interface LookupLogTool {
  type: 'module' | 'addon'
  /** Slug du module ; add-on : `addon_<id>`. */
  slug: string
  /** Version (`1.2.3`), '' si inconnue. */
  version: string
  outcome: LookupOutcome
  /** CODE (jamais du texte libre) : raison du blocage, ou code d'erreur de la recherche. */
  reason?: string
  /** Lignes trouvées, hors aperçus de profil, hors synthèse `lookup_summary`, hors `site_category`. */
  found: number
}

/** Une entrée du journal, telle qu'elle vit dans le document. Clé absente = omise. */
export interface LookupLogEntry {
  v: 1
  /** runId du processus principal (unique par recherche). */
  id: string
  /** Époque à l'écriture (document seulement, jamais dans le `.trace`). */
  epoch: number
  /** Fin de la recherche (ms, horloge du poste qui l'a lancée). */
  at: number
  /** Pseudo de l'opérateur ; '?' si vide. */
  by: string
  /** Genre du module lancé (8 valeurs) : une IP est « domain », une entreprise « meta ». */
  kind: ModuleKind
  /**
   * T-0039 (D-E1-8) : type de la fiche de départ (« ip », « company »…), celui que l'enquêteur voit
   * sur le tableau. Facultatif : absent des entrées plus anciennes, d'un fichier analysé et de tout
   * type hors du registre ; l'affichage retombe alors sur `kind`. Toujours cohérent avec `kind`.
   */
  entityType?: string
  /** Valeur cherchée (souvent une donnée personnelle) ; fichier analysé : son nom. */
  target: string
  /** Fiche de départ (bouton « Montrer »). */
  seedId?: string
  /** « Analyser un fichier… » : `target` est le nom du fichier. */
  fromFile?: true
  /** Reprise d'un `.trace`. */
  imported?: true
  /** Code d'erreur si toute la recherche a échoué ou a été annulée. */
  runError?: string
  durationMs: number
  /** Somme des `found` des outils. */
  found: number
  /** Fiches créées sur le tableau par cette recherche. */
  added: number
  tools: LookupLogTool[]
}

/** Entrée telle qu'elle voyage dans un `.trace` : sans l'époque du tableau d'origine. */
export type TraceLookupLogEntry = Omit<LookupLogEntry, 'epoch'>

/** Entrée lue : `conflict` est CALCULÉ à la lecture, jamais écrit ni lu dans le document. */
export type LookupLogView = LookupLogEntry & { conflict?: true }

export interface LookupLogState {
  /** Entrées de l'époque courante, budget appliqué, triées par `at` croissant. */
  entries: LookupLogView[]
  /** Entrées coupées par le budget (les plus anciennes du document). */
  omitted: number
  /** Entrées d'une époque plus ancienne (purgées, encore présentes ici), non affichées. */
  olderEpoch: number
  /** `id` distincts de l'époque courante (avant budget) : règle du plafond. */
  distinct: number
  /** Taille JSON des entrées distinctes de l'époque courante (avant budget). */
  chars: number
}

// ——— Bornes de lecture ———

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
/** Code (raison, erreur) : jamais du texte libre, qui pourrait contenir la cible. */
const CODE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/
/** Même règle que la version d'un module (cosintModules.ts, parseLintIdentity). */
const VERSION_RE = /^\d{1,9}(\.\d{1,9}){0,7}$/
const MAX_TARGET = MODULE_LIMITS.maxTargetLength
const MAX_TOOLS = MODULE_LIMITS.maxModulesPerRun
const MAX_BY = 64
const MAX_SEED = 128
const MAX_COUNT = 1_000_000
const MAX_DURATION_MS = 604_800_000
const MAX_EPOCH = 1_000_000_000
/** Synthèse datée d'un module : `SUMMARY_FINDING_FIELD` de lib/moduleResults.ts (non importé : lourd). */
const SUMMARY_FIELD = 'lookup_summary'
/** Éléments d'un `.trace` examinés au plus, depuis la fin (copies comprises). */
const MAX_TRACE_SCAN = LOOKUP_LOG_MAX_ENTRIES * 4

/** Caractères de contrôle C0, DEL et C1. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_G = /[\u0000-\u001f\u007f-\u009f]/g

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Propriété PROPRE d'un objet (jamais héritée : `__proto__` et compagnie ignorés). */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

/**
 * Texte sans caractère de contrôle, coupé à `max` points de code. Jamais de tableau de toute
 * la chaîne (`Array.from`) : une cible démesurée d'un `.trace` forgé (plus de 134 M points de
 * code) lèverait une RangeError qui ferait refuser tout l'import. On s'arrête à `max`.
 */
function cleanText(value: string, max: number): string {
  let out = ''
  let count = 0
  for (const ch of value.replace(CONTROL_CHARS_G, '')) {
    if (count++ >= max) break
    out += ch
  }
  return out
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNT
}

function isOutcome(value: unknown): value is LookupOutcome {
  return typeof value === 'string' && (LOOKUP_OUTCOMES as readonly string[]).includes(value)
}

/**
 * Type de fiche à garder dans une entrée : seulement un type du registre des modules (jamais un
 * texte libre, jamais « custom:… ») dont le genre de module est bien `kind`. Une entrée venue
 * d'un autre poste ou d'un `.trace` forgé ne peut donc pas afficher un type qui contredit son
 * genre ni un libellé hors de la table. Chaîne vide : rien à garder.
 */
export function logEntityType(entityType: unknown, kind: ModuleKind): string {
  if (typeof entityType !== 'string' || entityType === '' || entityType.length > 40) return ''
  // Les deux tables du registre seulement (chacun de leurs types a un libellé `entityType.<id>`) :
  // pas les anciens types « domain », « email »… dont le libellé est celui du genre.
  if (!Object.hasOwn(ENTITY_TYPE_TO_MODULE_KIND, entityType) && !Object.hasOwn(MARKET_ENTITY_TYPE_TO_KIND, entityType)) {
    return ''
  }
  return moduleRunKind(entityType) === kind ? entityType : ''
}

function cleanTool(raw: unknown): LookupLogTool | null {
  if (!isRecord(raw)) return null
  const type = own(raw, 'type')
  const slug = own(raw, 'slug')
  const outcome = own(raw, 'outcome')
  const found = own(raw, 'found')
  if (type !== 'module' && type !== 'addon') return null
  if (!isValidSlug(slug) || !isOutcome(outcome) || !isCount(found)) return null
  const version = own(raw, 'version')
  const reason = own(raw, 'reason')
  return {
    type,
    slug,
    version: typeof version === 'string' && VERSION_RE.test(version) ? version : '',
    outcome,
    ...(typeof reason === 'string' && CODE_RE.test(reason) ? { reason } : {}),
    found
  }
}

/**
 * Nettoie une entrée (document ou `.trace`). `epoch` : l'époque lue (document) ou `null`
 * (`.trace` : jamais d'époque). Clés dans un ordre FIXE : deux copies identiques ont le
 * même JSON. Rend null pour toute entrée invalide.
 */
function cleanEntry(raw: unknown, withEpoch: boolean): LookupLogEntry | TraceLookupLogEntry | null {
  if (!isRecord(raw)) return null
  if (own(raw, 'v') !== 1) return null
  const id = own(raw, 'id')
  if (typeof id !== 'string' || !ID_RE.test(id)) return null
  const epoch = own(raw, 'epoch')
  if (withEpoch && (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0 || epoch > MAX_EPOCH)) {
    return null
  }
  const at = own(raw, 'at')
  if (typeof at !== 'number' || !Number.isFinite(at) || Math.abs(at) > 8.64e15) return null
  const kind = own(raw, 'kind')
  if (!isModuleKind(kind)) return null
  const target = own(raw, 'target')
  if (typeof target !== 'string') return null
  const durationMs = own(raw, 'durationMs')
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > MAX_DURATION_MS) {
    return null
  }
  const added = own(raw, 'added')
  if (!isCount(added)) return null
  const rawTools = own(raw, 'tools')
  if (!Array.isArray(rawTools) || rawTools.length === 0 || rawTools.length > MAX_TOOLS) return null
  const tools: LookupLogTool[] = []
  for (const item of rawTools) {
    const tool = cleanTool(item)
    if (!tool) return null
    tools.push(tool)
  }
  const rawBy = own(raw, 'by')
  const by = typeof rawBy === 'string' ? cleanText(rawBy, MAX_BY).trim() : ''
  const rawSeed = own(raw, 'seedId')
  const seedId = typeof rawSeed === 'string' ? cleanText(rawSeed, MAX_SEED) : ''
  const runError = own(raw, 'runError')
  // `found` est RECALCULÉ : un total forgé ne contredit jamais les outils.
  const found = Math.min(
    MAX_COUNT,
    tools.reduce((sum, tool) => sum + tool.found, 0)
  )
  const entityType = logEntityType(own(raw, 'entityType'), kind)
  const base = {
    v: 1 as const,
    id,
    ...(withEpoch ? { epoch: epoch as number } : {}),
    at,
    by: by === '' ? '?' : by,
    kind,
    ...(entityType !== '' ? { entityType } : {}),
    target: cleanText(target, MAX_TARGET),
    ...(seedId !== '' ? { seedId } : {}),
    ...(own(raw, 'fromFile') === true ? { fromFile: true as const } : {}),
    ...(own(raw, 'imported') === true ? { imported: true as const } : {}),
    ...(typeof runError === 'string' && CODE_RE.test(runError) ? { runError } : {}),
    durationMs: Math.round(durationMs),
    found,
    added,
    tools
  }
  return base as LookupLogEntry | TraceLookupLogEntry
}

/** Fige une entrée nettoyée (elle est gardée en cache et partagée entre lecteurs). */
function freezeEntry<T extends TraceLookupLogEntry>(entry: T): T {
  for (const tool of entry.tools) Object.freeze(tool)
  Object.freeze(entry.tools)
  return Object.freeze(entry)
}

/**
 * Nettoie une entrée lue du DOCUMENT (époque obligatoire). Un champ `conflict` venu du
 * document est toujours ignoré : il n'est calculé qu'à la lecture.
 */
export function sanitizeLookupLogEntry(raw: unknown): LookupLogEntry | null {
  return cleanEntry(raw, true) as LookupLogEntry | null
}

/** Nettoie une entrée de `.trace` : l'époque éventuelle est ignorée. */
function sanitizeTraceEntry(raw: unknown): TraceLookupLogEntry | null {
  return cleanEntry(raw, false) as TraceLookupLogEntry | null
}

interface CachedEntry {
  entry: LookupLogEntry
  json: string
}

/**
 * Cache de lecture indexé par l'OBJET brut du document : Yjs rend la même référence tant que
 * l'élément existe, une entrée n'est donc nettoyée qu'une fois (le journal est relu à chaque
 * écriture). Entrée invalide : null.
 */
const entryCache = new WeakMap<object, CachedEntry | null>()

function readEntry(raw: unknown): CachedEntry | null {
  if (!isRecord(raw)) return null
  const cached = entryCache.get(raw)
  if (cached !== undefined) return cached
  const entry = sanitizeLookupLogEntry(raw)
  const result = entry ? { entry: freezeEntry(entry), json: JSON.stringify(entry) } : null
  entryCache.set(raw, result)
  return result
}

// ——— Lecture ———

/** Copie distincte (par JSON) d'une entrée de l'époque courante, avec sa position. */
interface Unit {
  entry: LookupLogEntry
  json: string
  position: number
}

interface Scan {
  epoch: number
  /** Copies distinctes de l'époque courante (époque ≥ courante), dans l'ordre du document. */
  units: Unit[]
  /** JSON de toutes les copies valides présentes, toutes époques. */
  present: Set<string>
  olderEpoch: number
  distinct: number
  chars: number
}

function scanLog(doc: Y.Doc): Scan {
  const epoch = readLookupLogEpoch(doc)
  const units: Unit[] = []
  const present = new Set<string>()
  const ids = new Set<string>()
  const older = new Set<string>()
  let chars = 0
  getLookupLog(doc)
    .toArray()
    .forEach((raw, position) => {
      const cached = readEntry(raw)
      if (!cached || present.has(cached.json)) return
      present.add(cached.json)
      if (cached.entry.epoch < epoch) {
        older.add(cached.json)
        return
      }
      units.push({ entry: cached.entry, json: cached.json, position })
      ids.add(cached.entry.id)
      chars += cached.json.length
    })
  return { epoch, units, present, olderEpoch: older.size, distinct: ids.size, chars }
}

/** Le journal est-il plein (une seule règle, à l'écriture comme à la lecture) ? */
export function isLookupLogFull(state: Pick<LookupLogState, 'distinct' | 'chars'>): boolean {
  return state.distinct >= LOOKUP_LOG_MAX_ENTRIES || state.chars > LOOKUP_LOG_MAX_CHARS
}

/**
 * Lit le journal : nettoyage, copies identiques fusionnées, entrées d'époque ancienne mises à
 * part, budget appliqué depuis la FIN du document (les plus récentes gardées), tri par `at`.
 */
export function readLookupLogState(doc: Y.Doc): LookupLogState {
  const scan = scanLog(doc)
  const copies = new Map<string, number>()
  for (const unit of scan.units) copies.set(unit.entry.id, (copies.get(unit.entry.id) ?? 0) + 1)
  const kept: Unit[] = []
  const keptIds = new Set<string>()
  let keptChars = 0
  let index = scan.units.length - 1
  for (; index >= 0; index--) {
    const unit = scan.units[index]
    const nextIds = keptIds.size + (keptIds.has(unit.entry.id) ? 0 : 1)
    if (nextIds > LOOKUP_LOG_MAX_ENTRIES || keptChars + unit.json.length > LOOKUP_LOG_MAX_CHARS) break
    keptIds.add(unit.entry.id)
    keptChars += unit.json.length
    kept.push(unit)
  }
  kept.sort((a, b) => a.entry.at - b.entry.at || a.position - b.position)
  return {
    entries: kept.map((unit) =>
      (copies.get(unit.entry.id) ?? 0) > 1 ? { ...unit.entry, conflict: true as const } : unit.entry
    ),
    omitted: index + 1,
    olderEpoch: scan.olderEpoch,
    distinct: scan.distinct,
    chars: scan.chars
  }
}

export function readLookupLog(doc: Y.Doc): LookupLogView[] {
  return readLookupLogState(doc).entries
}

/**
 * Ce que l'export `.trace` écrit quand la case est cochée : `readLookupLog`, en copies
 * neuves, sans époque ni marque de conflit.
 */
export function readLookupLogForTrace(doc: Y.Doc): TraceLookupLogEntry[] {
  const out: TraceLookupLogEntry[] = []
  for (const entry of readLookupLog(doc)) {
    const copy = sanitizeTraceEntry(entry)
    if (copy) out.push(copy)
  }
  return out
}

/**
 * Nettoie le champ `lookupLog` d'un `.trace` : pas un tableau → [] ; entrées invalides et
 * copies identiques écartées ; même plafond que le document, appliqué depuis la fin (les
 * plus récentes gardées) ; tri par `at` croissant.
 */
export function sanitizeTraceLookupLog(raw: unknown): TraceLookupLogEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const ids = new Set<string>()
  const kept: Array<{ entry: TraceLookupLogEntry; position: number }> = []
  let chars = 0
  const stop = Math.max(0, raw.length - MAX_TRACE_SCAN)
  for (let position = raw.length - 1; position >= stop; position--) {
    const entry = sanitizeTraceEntry(raw[position])
    if (!entry) continue
    const json = JSON.stringify(entry)
    if (seen.has(json)) continue
    const nextIds = ids.size + (ids.has(entry.id) ? 0 : 1)
    if (nextIds > LOOKUP_LOG_MAX_ENTRIES || chars + json.length > LOOKUP_LOG_MAX_CHARS) break
    seen.add(json)
    ids.add(entry.id)
    chars += json.length
    kept.push({ entry, position })
  }
  kept.sort((a, b) => a.entry.at - b.entry.at || a.position - b.position)
  return kept.map((item) => item.entry)
}

/**
 * Observe ce qui change la lecture du journal : ses entrées, et la clé de purge de `meta`
 * (époque, ligne « purgé par »). Rend la fonction de désabonnement.
 */
export function observeLookupLog(doc: Y.Doc, onChange: () => void): () => void {
  const log = getLookupLog(doc)
  const meta = getMetaMap(doc)
  const onLog = (): void => onChange()
  const onMeta = (event: Y.YMapEvent<unknown>): void => {
    if (event.keysChanged.has(LOOKUP_LOG_PURGE_KEY)) onChange()
  }
  log.observe(onLog)
  meta.observe(onMeta)
  return () => {
    log.unobserve(onLog)
    meta.unobserve(onMeta)
  }
}

// ——— Construire une entrée (fin d'une recherche) ———

export interface LookupRunInput {
  /** runId du processus principal. */
  id: string
  /** Pseudo de l'opérateur. */
  by: string
  kind: ModuleKind
  /** T-0039 : type de la fiche de départ (voir `LookupLogEntry.entityType`) ; absent : repli sur `kind`. */
  entityType?: string
  target: string
  seedId?: string
  fromFile: boolean
  type: 'module' | 'addon'
  /** Slugs mis en file (repli quand le rapport n'en dit rien, et en cas d'erreur). */
  slugs: string[]
  /** Versions capturées à la mise en file, par slug. */
  versions: Record<string, string>
  startedAt?: number
  now: number
  /** La recherche a été annulée par l'utilisateur (fin `done` sans `applyReport`). */
  cancelled: boolean
  /** Fiches créées sur le tableau par cette recherche. */
  added: number
  event: { type: 'done'; report: LookupReport } | { type: 'error'; code: ModuleRunError }
}

/** Lignes « trouvées » d'un outil : hors aperçus, hors synthèse, hors catégorie de site. */
function foundOf(findings: unknown): number {
  if (!Array.isArray(findings)) return 0
  let count = 0
  for (const finding of findings) {
    const field = isRecord(finding) ? own(finding, 'field') : undefined
    if (isPreviewFindingField(field) || field === SUMMARY_FIELD || field === PREVIEW_FIELD.category) continue
    count++
  }
  return Math.min(MAX_COUNT, count)
}

function capturedVersion(versions: Record<string, string>, slug: string): string {
  const value = isRecord(versions) ? own(versions, slug) : undefined
  return typeof value === 'string' && VERSION_RE.test(value) ? value : ''
}

function clampCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_COUNT, Math.max(0, Math.round(value))) : 0
}

/**
 * Entrée du journal pour une recherche terminée (brief §2, « Remplir une entrée ») :
 *  - `done` non annulée : un outil par résultat du rapport ; `ok` sans ligne trouvée → `empty` ;
 *  - `done` annulée par l'utilisateur : outils du rapport, tous `cancelled`, rien d'ajouté ;
 *  - `error` : chaque slug en `cancelled` (code `cancelled`) ou en `error` (raison = le code).
 * Jamais de texte libre (`outcome.error`, `detail`) : il peut contenir la cible. Rend null si
 * l'entrée serait invalide (id, type de cible, aucun outil).
 */
export function buildLookupLogEntry(input: LookupRunInput): TraceLookupLogEntry | null {
  const slugs = Array.isArray(input.slugs) ? input.slugs.filter((slug) => isValidSlug(slug)) : []
  const tools: LookupLogTool[] = []
  const seen = new Set<string>()
  const add = (tool: LookupLogTool): void => {
    if (tools.length >= MAX_TOOLS || seen.has(tool.slug)) return
    seen.add(tool.slug)
    tools.push(tool)
  }
  let runError: string | undefined
  let added = 0
  let reportSeconds: number | undefined
  if (input.event.type === 'done') {
    const report = input.event.report
    reportSeconds = typeof report?.durationS === 'number' ? report.durationS : undefined
    const outcomes = Array.isArray(report?.outcomes) ? report.outcomes : []
    if (input.cancelled) runError = 'cancelled'
    for (const outcome of outcomes) {
      if (!isRecord(outcome) || !isValidSlug(outcome.slug)) continue
      const version =
        typeof outcome.version === 'string' && VERSION_RE.test(outcome.version)
          ? outcome.version
          : capturedVersion(input.versions, outcome.slug)
      if (input.cancelled) {
        add({ type: input.type, slug: outcome.slug, version, outcome: 'cancelled', found: 0 })
        continue
      }
      if (!isOutcome(outcome.status)) continue
      const found = foundOf(outcome.findings)
      const status: LookupOutcome = outcome.status === 'ok' && found === 0 ? 'empty' : outcome.status
      const reason =
        status === 'blocked' && typeof outcome.blockedReason === 'string' && CODE_RE.test(outcome.blockedReason)
          ? outcome.blockedReason
          : undefined
      add({ type: input.type, slug: outcome.slug, version, outcome: status, ...(reason ? { reason } : {}), found })
    }
    // Rapport sans outil lisible : les slugs mis en file, sans résultat.
    if (tools.length === 0) {
      for (const slug of slugs) {
        add({
          type: input.type,
          slug,
          version: capturedVersion(input.versions, slug),
          outcome: input.cancelled ? 'cancelled' : 'empty',
          found: 0
        })
      }
    }
    added = input.cancelled ? 0 : clampCount(input.added)
  } else {
    const code = input.event.code
    const valid = typeof code === 'string' && CODE_RE.test(code)
    runError = valid ? code : 'invalid-request'
    for (const slug of slugs) {
      add({
        type: input.type,
        slug,
        version: capturedVersion(input.versions, slug),
        ...(code === 'cancelled' ? { outcome: 'cancelled' as const } : { outcome: 'error' as const, reason: runError }),
        found: 0
      })
    }
  }
  const now = input.now
  let duration = 0
  if (typeof input.startedAt === 'number' && Number.isFinite(input.startedAt) && input.startedAt <= now) {
    duration = now - input.startedAt
  } else if (typeof reportSeconds === 'number' && Number.isFinite(reportSeconds)) {
    duration = reportSeconds * 1000
  }
  const raw = {
    v: 1,
    id: input.id,
    at: now,
    by: input.by,
    kind: input.kind,
    ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
    target: input.target,
    ...(typeof input.seedId === 'string' ? { seedId: input.seedId } : {}),
    ...(input.fromFile ? { fromFile: true } : {}),
    ...(runError !== undefined ? { runError } : {}),
    durationMs: Math.min(MAX_DURATION_MS, Math.max(0, Math.round(duration))),
    found: 0,
    added,
    tools
  }
  return sanitizeTraceEntry(raw)
}

// ——— Écrire ———

export type AppendResult = 'ok' | 'full' | 'invalid'

/**
 * Ajoute une entrée à l'époque courante, dans une transaction à part (origine
 * LOOKUP_LOG_ORIGIN, hors Ctrl+Z). L'appelant vérifie AVANT que le poste peut écrire
 * (`canEdit` au moment d'écrire). 'full' : plafond atteint, rien n'est écrit. Une copie
 * identique déjà présente n'est pas réécrite.
 */
export function appendLookupLogEntry(handle: Pick<BoardHandle, 'doc'>, entry: TraceLookupLogEntry): AppendResult {
  const doc = handle.doc
  const scan = scanLog(doc)
  const clean = sanitizeLookupLogEntry({ ...(isRecord(entry) ? entry : {}), epoch: scan.epoch })
  if (!clean) return 'invalid'
  const json = JSON.stringify(clean)
  if (scan.present.has(json)) return 'ok'
  const isNew = !scan.units.some((unit) => unit.entry.id === clean.id)
  if ((isNew && scan.distinct >= LOOKUP_LOG_MAX_ENTRIES) || scan.chars + json.length > LOOKUP_LOG_MAX_CHARS) {
    return 'full'
  }
  doc.transact(() => getLookupLog(doc).push([clean]), LOOKUP_LOG_ORIGIN)
  return 'ok'
}

/**
 * Import d'un `.trace` : reprend ses entrées (déjà nettoyées par `sanitizeTraceLookupLog`),
 * marquées « importées », à l'époque du tableau d'arrivée. À appeler DANS la transaction
 * d'import. Plafond respecté depuis la FIN (les plus récentes gardées, comme à la lecture),
 * entrées insérées dans l'ordre reçu. Rend le nombre d'entrées insérées.
 */
export function importLookupLogEntries(doc: Y.Doc, entries: TraceLookupLogEntry[]): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0
  const scan = scanLog(doc)
  const ids = new Set(scan.units.map((unit) => unit.entry.id))
  let chars = scan.chars
  const toPush: LookupLogEntry[] = []
  // `imported` et `epoch` allongent chaque entrée : un `.trace` tout juste sous le budget
  // peut le dépasser ici. Parcours depuis la fin : ce sont les plus anciennes qui sont
  // laissées de côté.
  for (let index = entries.length - 1; index >= 0; index--) {
    const item = entries[index]
    const clean = sanitizeLookupLogEntry({ ...(isRecord(item) ? item : {}), imported: true, epoch: scan.epoch })
    if (!clean) continue
    const json = JSON.stringify(clean)
    if (scan.present.has(json)) continue
    const nextIds = ids.size + (ids.has(clean.id) ? 0 : 1)
    if (nextIds > LOOKUP_LOG_MAX_ENTRIES || chars + json.length > LOOKUP_LOG_MAX_CHARS) break
    scan.present.add(json)
    ids.add(clean.id)
    chars += json.length
    toPush.push(clean)
  }
  toPush.reverse()
  if (toPush.length > 0) getLookupLog(doc).push(toPush)
  return toPush.length
}

/**
 * Purge par l'admin : époque + 1 et suppression de tout le journal, en UNE transaction
 * (origine LOOKUP_LOG_ORIGIN, jamais `localOrigin` : un Ctrl+Z rétablirait l'ancienne
 * époque). Chez les autres postes, l'époque lue après la transaction est déjà la nouvelle :
 * rien n'est restauré. Refusée (0) si le tableau n'a pas d'admin. Rend le nombre d'entrées
 * purgées (`id` distincts de l'époque qui se termine). L'interface la réserve à l'admin ; la
 * garde des autres postes révoque celle d'un éditeur ou d'un visiteur.
 */
export function purgeLookupLog(handle: Pick<BoardHandle, 'doc'>, by: string): number {
  const doc = handle.doc
  if (readMeta(doc).adminId === '') return 0
  const scan = scanLog(doc)
  const name = cleanText(typeof by === 'string' ? by : '', MAX_BY).trim()
  doc.transact(() => {
    getMetaMap(doc).set(LOOKUP_LOG_PURGE_KEY, {
      epoch: Math.min(MAX_EPOCH, scan.epoch + 1),
      at: Date.now(),
      by: name === '' ? '?' : name,
      count: scan.distinct
    })
    const log = getLookupLog(doc)
    if (log.length > 0) log.delete(0, log.length)
  }, LOOKUP_LOG_ORIGIN)
  return scan.distinct
}

// ——— Suppressions refusées (garde de réception) ———

/**
 * Entrées du journal SUPPRIMÉES par une transaction et dont la suppression n'est pas
 * légitime : elles existaient avant la transaction et sont de l'époque courante (lue APRÈS
 * la transaction : une purge reçue en un bloc a déjà monté l'époque). L'époque COURANTE
 * exactement, jamais une époque plus grande : seul l'admin fait monter l'époque, une entrée
 * « d'époque 999 » est forgée, et la restaurer ferait survivre sa cible à la purge. À appeler
 * dans `afterTransaction`, AVANT tout `undo` : le contenu supprimé y est encore lisible (le
 * ramasse-miettes passe après). Ne dépend pas de l'auteur : une suppression seule n'en a pas.
 */
export function lostLookupLogEntries(doc: Y.Doc, transaction: Y.Transaction): LookupLogEntry[] {
  // Sans créer la racine (appel dans `afterTransaction`) : absente, rien n'a pu y être supprimé.
  const log = findLookupLog(doc)
  if (log === undefined) return []
  const epoch = readLookupLogEpoch(doc)
  const lost: LookupLogEntry[] = []
  Y.iterateDeletedStructs(transaction, transaction.deleteSet, (struct) => {
    if (!(struct instanceof Y.Item) || struct.parent !== log) return
    // Inséré par cette même transaction : jamais une entrée préexistante.
    if (struct.id.clock >= (transaction.beforeState.get(struct.id.client) ?? 0)) return
    for (const raw of struct.content.getContent()) {
      const entry = sanitizeLookupLogEntry(raw)
      if (entry && entry.epoch === epoch) lost.push(entry)
    }
  })
  return lost
}

/**
 * Entrées à réinsérer : époque courante exactement (une époque plus grande est forgée, voir
 * `lostLookupLogEntries`), et aucune copie IDENTIQUE présente (une copie différente de même
 * `id` ne compte pas : sinon une copie fausse insérée avant de supprimer l'originale la
 * remplacerait en silence). Sans doublon.
 */
export function missingLookupLogEntries(doc: Y.Doc, entries: readonly LookupLogEntry[]): LookupLogEntry[] {
  const scan = scanLog(doc)
  const present = new Set(scan.present)
  const missing: LookupLogEntry[] = []
  for (const item of entries) {
    const clean = sanitizeLookupLogEntry(item)
    if (!clean || clean.epoch !== scan.epoch) continue
    const json = JSON.stringify(clean)
    if (present.has(json)) continue
    present.add(json)
    missing.push(clean)
  }
  return missing
}

/**
 * Restaure des entrées supprimées à tort par des COPIES insérées (jamais une suppression),
 * origine LOOKUP_LOG_RESTORE_ORIGIN. Seulement les entrées absentes et de l'époque courante.
 * Rend le nombre d'entrées insérées.
 */
export function restoreLookupLogEntries(doc: Y.Doc, entries: LookupLogEntry[]): number {
  const missing = missingLookupLogEntries(doc, entries)
  if (missing.length === 0) return 0
  doc.transact(() => getLookupLog(doc).push(missing), LOOKUP_LOG_RESTORE_ORIGIN)
  return missing.length
}

/**
 * Poste de l'admin : supprime les entrées d'une époque plus ancienne (écrites hors ligne
 * avant d'avoir reçu la purge). Suppression légitime : jamais restaurée par les autres
 * postes. Rend le nombre d'éléments supprimés.
 */
export function dropOlderEpochEntries(doc: Y.Doc): number {
  const epoch = readLookupLogEpoch(doc)
  if (epoch === 0) return 0
  const log = getLookupLog(doc)
  const older: number[] = []
  log.toArray().forEach((raw, index) => {
    const cached = readEntry(raw)
    if (cached && cached.entry.epoch < epoch) older.push(index)
  })
  if (older.length === 0) return 0
  doc.transact(() => {
    // De la fin vers le début, par plages contiguës : les index restent justes.
    let end = older.length - 1
    while (end >= 0) {
      let start = end
      while (start > 0 && older[start - 1] === older[start] - 1) start--
      log.delete(older[start], end - start + 1)
      end = start - 1
    }
  }, LOOKUP_LOG_ORIGIN)
  return older.length
}

/**
 * Clé du magasin `custom` de y-indexeddb (base du tableau, sur ce poste) : la dernière époque
 * compactée. Au montage, une époque plus grande, ou une clé absente (tableau déjà purgé), est une compaction à
 * rattraper (purge reçue avant le montage, tableau fermé avant la compaction, storeState en
 * échec). Effacée dès qu'une entrée d'époque ancienne est supprimée. Limite connue : une telle
 * suppression reçue avant le montage n'est pas vue (le contenu supprimé est ramassé).
 */
const COMPACTED_EPOCH_KEY = 'cosint.lookupLogCompactedEpoch'

/**
 * Écart minimal entre deux compactions d'un même veilleur. Une compaction réécrit tout le
 * tableau : sans cet écart, un client modifié qui insère puis supprime (ou fait révoquer) des
 * entrées d'époque ancienne en ferait lancer une à chaque suppression, sur chaque poste.
 */
const COMPACT_MIN_INTERVAL_MS = 30_000

/**
 * Surveille les purges (monté par BoardView) :
 *  - quand l'époque monte, compacte la base IndexedDB du tableau (`storeState(…, true)`),
 *    sinon y-indexeddb garde les mises à jour brutes, valeurs purgées comprises, jusqu'à
 *    500 mises à jour ;
 *  - sur tout poste, quand une entrée d'époque ancienne est supprimée (par l'admin) : compacte
 *    aussi, son ajout brut (cible comprise) est encore dans la base ;
 *  - au montage, compacte si l'époque courante dépasse la dernière époque compactée, retenue
 *    dans la base (`COMPACTED_EPOCH_KEY`) ; la suppression d'une entrée d'époque ancienne
 *    efface cette clé tout de suite, pour qu'un montage suivant rattrape aussi ce cas ;
 *  - si le poste local est l'admin : supprime les entrées d'époque ancienne dès qu'il les
 *    voit, puis compacte.
 * Au plus une compaction toutes les 30 s : une demande pendant ce délai est servie à sa fin.
 * Après le chargement local seulement. Purger n'est pas effacer du disque : rien ne
 * garantit l'effacement physique des enregistrements supprimés. Rend la désinstallation.
 */
export function watchLookupLogPurge(handle: BoardHandle, localUserId?: string): () => void {
  const doc = handle.doc
  const log = getLookupLog(doc)
  const meta = getMetaMap(doc)
  let disposed = false
  let loaded = false
  let lastEpoch = readLookupLogEpoch(doc)
  /** L'époque est montée par une purge (ici ou reçue), pas par le chargement du disque. */
  let needCompaction = false
  /**
   * Plus grande époque déjà compactée : compaction lancée pendant ce montage, ou valeur retenue
   * dans la base. 0 : un tableau jamais purgé n'a rien à rattraper.
   */
  let compactedEpoch = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Délai qui suit une compaction : tant qu'il court, une compaction demandée attend sa fin. */
  let cooldown: ReturnType<typeof setTimeout> | null = null
  /** Compaction demandée pendant le délai : lancée à sa fin, la dernière demande est servie. */
  let compactionPending = false
  /**
   * Suppressions d'entrées d'époque ancienne vues. Une compaction lancée avant la dernière ne
   * retient pas son époque : la clé reste effacée, et le montage suivant rattrape.
   */
  let olderDeletions = 0

  const isAdmin = (): boolean =>
    typeof localUserId === 'string' && localUserId !== '' && effectiveRole(doc, localUserId) === 'admin'

  const compact = (): void => {
    const persistence = handle.persistence
    if (!persistence || disposed) return
    if (cooldown !== null) {
      compactionPending = true
      return
    }
    // Un seul minuteur, annulé à la désinstallation.
    cooldown = setTimeout(() => {
      cooldown = null
      if (!compactionPending) return
      compactionPending = false
      compact()
    }, COMPACT_MIN_INTERVAL_MS)
    const epoch = readLookupLogEpoch(doc)
    const deletions = olderDeletions
    compactedEpoch = Math.max(compactedEpoch, epoch)
    // storeState rend une promesse, mais peut aussi lever tout de suite (base fermée) : dans
    // le `.then`, l'exception devient un rejet, attrapé par le `.catch` comme les autres.
    void handle.whenLoaded
      .then(() => {
        if (disposed) return undefined
        return storeState(persistence, true).then(() =>
          // Retenue après la promesse de storeState, qui ne couvre pas l'écriture elle-même
          // (limite connue) : une compaction en échec est rattrapée au montage. Pas si une
          // entrée d'époque ancienne a été supprimée depuis le lancement : elle n'est peut-être
          // pas dans cette compaction. Les faux handles des tests n'ont pas le magasin `custom`.
          deletions === olderDeletions && typeof persistence.set === 'function'
            ? persistence.set(COMPACTED_EPOCH_KEY, epoch)
            : undefined
        )
      })
      .catch(() => undefined)
  }

  /**
   * Une entrée d'époque ancienne vient d'être supprimée : la clé retenue ne dit plus vrai.
   * Effacée tout de suite, pour qu'un montage suivant rattrape si le tableau est fermé avant
   * la compaction ; compact() la réécrit après storeState.
   */
  const forgetCompactedEpoch = (): void => {
    olderDeletions++
    const persistence = handle.persistence
    if (!persistence || typeof persistence.del !== 'function') return
    // Dans un observateur : jamais d'exception, l'appel passe dans la promesse.
    void Promise.resolve()
      .then(() => persistence.del(COMPACTED_EPOCH_KEY))
      .catch(() => undefined)
  }

  const check = (): void => {
    timer = null
    if (disposed || !loaded) return
    let dropped = 0
    if (isAdmin()) {
      try {
        dropped = dropOlderEpochEntries(doc)
      } catch {
        dropped = 0
      }
    }
    if (needCompaction || dropped > 0) {
      needCompaction = false
      compact()
    }
  }

  // Jamais d'écriture dans un observateur : la vérification passe au tour suivant.
  const schedule = (): void => {
    if (disposed || timer !== null) return
    timer = setTimeout(check, 0)
  }

  const onMeta = (event: Y.YMapEvent<unknown>): void => {
    if (event.keysChanged.has(LOOKUP_LOG_PURGE_KEY)) {
      const epoch = readLookupLogEpoch(doc)
      // Le chargement du disque (origine = la persistance) n'est pas une purge neuve.
      if (epoch > lastEpoch && (handle.persistence === null || event.transaction.origin !== handle.persistence)) {
        needCompaction = true
      }
      lastEpoch = epoch
      schedule()
    } else if (event.keysChanged.has('adminId')) {
      schedule()
    }
  }
  const onLog = (event: Y.YArrayEvent<unknown>): void => {
    const epoch = readLookupLogEpoch(doc)
    if (epoch === 0) return
    // Tout poste, admin ou non : une entrée d'époque ANCIENNE vient d'être supprimée (par
    // l'admin). Son ajout brut, cible comprise, reste dans la base IndexedDB : on compacte.
    // Pas pour toute suppression : une suppression refusée puis restaurée compacterait sur
    // tous les postes. Le contenu supprimé est encore lisible dans l'observateur.
    if (handle.persistence === null || event.transaction.origin !== handle.persistence) {
      for (const item of event.changes.deleted) {
        if (item.content.getContent().some((raw) => (readEntry(raw)?.entry.epoch ?? epoch) < epoch)) {
          needCompaction = true
          forgetCompactedEpoch()
          schedule()
          break
        }
      }
    }
    if (!isAdmin()) return
    for (const item of event.changes.added) {
      for (const raw of item.content.getContent()) {
        const cached = readEntry(raw)
        if (cached && cached.entry.epoch < epoch) {
          schedule()
          return
        }
      }
    }
  }

  meta.observe(onMeta)
  log.observe(onLog)
  void handle.whenLoaded
    .then(() => {
      if (disposed) return undefined
      loaded = true
      schedule()
      // Rattrapage : purge appliquée avant ce montage (reçue pendant le chargement), ou
      // compaction interrompue. Sans magasin `custom` (faux handles des tests) : rien.
      const persistence = handle.persistence
      if (!persistence || typeof persistence.get !== 'function') return undefined
      return persistence.get(COMPACTED_EPOCH_KEY).then((stored: unknown) => {
        if (disposed) return
        if (typeof stored === 'number' && Number.isSafeInteger(stored)) compactedEpoch = Math.max(compactedEpoch, stored)
        if (readLookupLogEpoch(doc) > compactedEpoch) {
          needCompaction = true
          schedule()
        }
      })
    })
    .catch(() => undefined)

  return () => {
    disposed = true
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (cooldown !== null) clearTimeout(cooldown)
    cooldown = null
    meta.unobserve(onMeta)
    log.unobserve(onLog)
  }
}
