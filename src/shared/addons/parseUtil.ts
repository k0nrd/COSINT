// v2.0 — Outils PURS communs aux analyseurs d'add-ons (src/shared/addons/parsers/*).
// Aucune fonction ne lève ; toutes bornent ce qu'elles produisent.
import type { AddonOutputFile, AddonParseResult, AddonRawFinding } from './types'
import { isPreviewFindingField, MODULE_LIMITS } from '../cosintModules'

/** Longueur maximale d'une ligne / d'un champ traité (au-delà : tronqué). */
export const PARSE_MAX_LINE = 4000

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * Lignes (CRLF/LF/CR), BOM retiré, chaque ligne tronquée à maxLineLength
 * (PARSE_MAX_LINE par défaut), au plus maxLines.
 */
export function splitLines(text: string, maxLines = 100_000, maxLineLength = PARSE_MAX_LINE): string[] {
  if (typeof text !== 'string' || text === '') return []
  const out: string[] = []
  const maxLen = Math.max(1, Math.floor(maxLineLength))
  for (const line of stripBom(text).split(/\r\n|\n|\r/)) {
    if (out.length >= maxLines) break
    out.push(line.length > maxLen ? line.slice(0, maxLen) : line)
  }
  return out
}

/** Chaîne bornée (non-chaîne → ''). */
export function cap(value: unknown, max = 2000): string {
  if (typeof value === 'string') return value.length > max ? value.slice(0, max) : value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return ''
}

/** JSON.parse sans exception ; undefined si invalide. */
export function safeJson(text: string): unknown {
  if (typeof text !== 'string' || text === '') return undefined
  try {
    return JSON.parse(stripBom(text)) as unknown
  } catch {
    return undefined
  }
}

/** Objets JSON d'un flux JSON Lines (lignes invalides ignorées), au plus maxItems. */
export function parseJsonLines(text: string, maxItems = 10_000): unknown[] {
  const out: unknown[] = []
  for (const line of splitLines(text)) {
    if (out.length >= maxItems) break
    const t = line.trim()
    if (t === '' || (t[0] !== '{' && t[0] !== '[')) continue
    const v = safeJson(t)
    if (v !== undefined) out.push(v)
  }
  return out
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Lecture d'une clé PROPRE (jamais __proto__ / constructor hérités). */
export function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined
}

/** URL http(s) analysable, sinon '' (jamais javascript:, file:, data:…). */
export function httpUrlOrEmpty(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > 2000) return ''
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : ''
  } catch {
    return ''
  }
}

/**
 * Analyse CSV RFC 4180 (guillemets doublés, séparateurs et sauts de ligne entre
 * guillemets, CRLF, BOM). Au plus maxRows lignes (en-tête compris) ; champs tronqués à
 * PARSE_MAX_LINE ; un champ entre guillemets non fermé termine l'analyse.
 */
export function parseCsv(text: string, opts: { maxRows?: number; delimiter?: string } = {}): string[][] {
  const maxRows = opts.maxRows ?? 10_000
  const delim = opts.delimiter ?? ','
  const src = stripBom(typeof text === 'string' ? text : '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  const pushField = (): void => {
    row.push(field.length > PARSE_MAX_LINE ? field.slice(0, PARSE_MAX_LINE) : field)
    field = ''
  }
  const pushRow = (): void => {
    pushField()
    if (!(row.length === 1 && row[0] === '')) rows.push(row)
    row = []
  }
  while (i < src.length && rows.length < maxRows) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          if (field.length <= PARSE_MAX_LINE) field += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      if (field.length <= PARSE_MAX_LINE) field += c
      i++
      continue
    }
    if (c === '"' && field === '') {
      quoted = true
      i++
      continue
    }
    if (c === delim) {
      pushField()
      i++
      continue
    }
    if (c === '\r' || c === '\n') {
      pushRow()
      i += c === '\r' && src[i + 1] === '\n' ? 2 : 1
      continue
    }
    if (field.length <= PARSE_MAX_LINE) field += c
    i++
  }
  if (!quoted && rows.length < maxRows && (field !== '' || row.length > 0)) pushRow()
  return rows
}

/**
 * CSV avec en-tête → objets (Map : aucune clé ne remonte la chaîne de prototypes).
 * Les noms de colonnes sont normalisés en minuscules sans espaces superflus.
 */
export function parseCsvObjects(text: string, maxRows = 10_000): Array<Map<string, string>> {
  const rows = parseCsv(text, { maxRows: maxRows + 1 })
  if (rows.length === 0) return []
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const out: Array<Map<string, string>> = []
  for (const r of rows.slice(1)) {
    const m = new Map<string, string>()
    header.forEach((h, idx) => {
      if (h !== '' && !m.has(h)) m.set(h, r[idx] ?? '')
    })
    out.push(m)
  }
  return out
}

/** Premier fichier dont le nom (relatif) correspond à la regex, ou null. */
export function findFile(files: readonly AddonOutputFile[], re: RegExp): AddonOutputFile | null {
  return files.find((f) => re.test(f.name)) ?? null
}

/** Clampe la confiance dans [0, 1]. */
export function confidence(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

/** Champs dont la VALEUR doit être une URL http(s) (sinon le résultat est écarté). */
export const URL_VALUE_FIELDS: ReadonlySet<string> = new Set(['profile', 'profile_url', 'url', 'website', 'avatar_url'])

/**
 * Résultat d'analyseur avec le nombre de résultats écartés par le plafond.
 * `truncated` est FACULTATIF : absent ou 0 = rien n'a été écarté.
 */
export type AddonParseResultWithTruncation = AddonParseResult & { truncated?: number }

/** Plafond du compteur de résultats écartés (et des clés de déduplication associées). */
export const MAX_TRUNCATED_COUNT = 100_000

/** Nombre de résultats écartés porté par un résultat d'analyseur (0 si absent/invalide). */
export function truncatedCount(result: AddonParseResult | null | undefined): number {
  const n: unknown = (result as AddonParseResultWithTruncation | null | undefined)?.truncated
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_TRUNCATED_COUNT) : 0
}

/** Ajoute `truncated` au résultat quand des résultats ont été écartés par le plafond. */
export function withTruncated(result: AddonParseResult, dropped: number): AddonParseResult {
  const n = Number.isFinite(dropped) && dropped > 0 ? Math.floor(dropped) : 0
  if (n === 0) return result
  const out: AddonParseResultWithTruncation = {
    ...result,
    truncated: Math.min(truncatedCount(result) + n, MAX_TRUNCATED_COUNT)
  }
  return out
}

/**
 * v2.0 — aperçus de profil gardés au plus pour un plafond de `maxFindings` résultats
 * ordinaires : maxPreviewsPerHit par ligne, jamais plus que maxPreviewFindingsPerRun.
 */
export function previewBudgetFor(maxFindings: number): number {
  const max = Number.isFinite(maxFindings) ? Math.max(0, Math.floor(maxFindings)) : 0
  return Math.min(MODULE_LIMITS.maxPreviewFindingsPerRun, max * MODULE_LIMITS.maxPreviewsPerHit)
}

/**
 * Accumulateur de résultats : déduplication (champ + valeur + url), plafond strict.
 * Un champ d'URL (URL_VALUE_FIELDS) dont la valeur n'est pas http(s) est écarté
 * (jamais d'entité « javascript:… »).
 * `add` renvoie false une fois le plafond atteint (l'analyseur peut s'arrêter).
 * Un résultat valide et inédit présenté APRÈS le plafond n'est pas gardé mais compté :
 * `dropped()` (borné à MAX_TRUNCATED_COUNT) permet de signaler la troncature.
 *
 * v2.0 — avec `opts.previews` (nombre), les aperçus de profil (isPreviewFindingField) ne
 * comptent PAS dans `maxFindings` : ils ont ce budget à eux, et ceux qui le dépassent sont
 * comptés dans `previewDropped()`, jamais dans `dropped()`. Pour un aperçu, `add` renvoie
 * si des résultats ORDINAIRES tiennent encore (un aperçu ne ferme jamais la saisie).
 * Sans l'option, comportement d'avant (l'aperçu est un résultat comme un autre).
 */
export function findingCollector(
  maxFindings: number,
  opts: { previews?: number } = {}
): {
  add: (f: AddonRawFinding) => boolean
  full: () => boolean
  dropped: () => number
  previewDropped: () => number
  list: AddonRawFinding[]
} {
  const list: AddonRawFinding[] = []
  const seen = new Set<string>()
  const max = Math.max(0, Math.floor(maxFindings))
  const previewMax =
    typeof opts.previews === 'number' && Number.isFinite(opts.previews) ? Math.max(0, Math.floor(opts.previews)) : null
  let dropped = 0
  let previewDropped = 0
  /** Résultats ordinaires gardés (les aperçus à budget propre n'y comptent pas). */
  let main = 0
  let previews = 0
  return {
    list,
    full: () => main >= max,
    dropped: () => dropped,
    previewDropped: () => previewDropped,
    add: (f) => {
      const atCap = main >= max
      const field = cap(f.field, 120)
      const ownBudget = previewMax !== null && isPreviewFindingField(field)
      if (!ownBudget && atCap && dropped >= MAX_TRUNCATED_COUNT) return false
      const value = cap(f.value)
      if (field === '' || value === '') return !atCap
      if (URL_VALUE_FIELDS.has(field) && httpUrlOrEmpty(value) === '') return !atCap
      const url = httpUrlOrEmpty(f.url)
      const key = `${field}\u0000${value}\u0000${url}`
      if (seen.has(key)) return !atCap
      if (ownBudget) {
        if (previews >= (previewMax as number)) {
          if (previewDropped < MAX_TRUNCATED_COUNT) previewDropped++
          return !atCap
        }
        seen.add(key)
        previews++
        list.push({ site: cap(f.site, 200), url, field, value, confidence: confidence(f.confidence) })
        return !atCap
      }
      seen.add(key)
      if (atCap) {
        dropped++
        return false
      }
      list.push({ site: cap(f.site, 200), url, field, value, confidence: confidence(f.confidence) })
      main++
      return main < max
    }
  }
}

/** v2.0 — résultat d'analyseur avec le nombre d'aperçus de profil écartés (jamais dans `truncated`). */
export type AddonParseResultWithPreviews = AddonParseResult & { previewTruncated?: number }

/** Nombre d'aperçus de profil écartés porté par un résultat d'analyseur (0 si absent/invalide). */
export function previewTruncatedCount(result: AddonParseResult | null | undefined): number {
  const n: unknown = (result as AddonParseResultWithPreviews | null | undefined)?.previewTruncated
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_TRUNCATED_COUNT) : 0
}

/** Ajoute `previewTruncated` au résultat quand des aperçus de profil ont été écartés. */
export function withPreviewTruncated(result: AddonParseResult, dropped: number): AddonParseResult {
  const n = Number.isFinite(dropped) && dropped > 0 ? Math.floor(dropped) : 0
  if (n === 0) return result
  const out: AddonParseResultWithPreviews = {
    ...result,
    previewTruncated: Math.min(previewTruncatedCount(result) + n, MAX_TRUNCATED_COUNT)
  }
  return out
}
