// v2.0 — Registre des analyseurs d'add-ons et construction du rapport.
//
// PUR. Le main appelle runAddonParser puis buildAddonReport : le rapport brut
// passe par parseLookupReport (contrôle UNIQUE déjà utilisé par les modules
// Python) avant d'atteindre le renderer → moduleResultsToGraph inchangé.
import {
  isPreviewFindingField,
  parseLookupReport,
  type LookupReport,
  type ModuleKind,
  type OutcomeStatus
} from './cosintModules'
import type {
  AddonCatalogEntry,
  AddonId,
  AddonParseResult,
  AddonParser,
  AddonParserContext,
  AddonParserInput,
  VerificationSummary
} from './addons/types'
import {
  previewBudgetFor,
  previewTruncatedCount,
  truncatedCount,
  withPreviewTruncated,
  withTruncated
} from './addons/parseUtil'
import { parseMaigret } from './addons/parsers/maigret'
import { parseSherlock } from './addons/parsers/sherlock'
import { parseHolehe } from './addons/parsers/holehe'
import { parseSubfinder } from './addons/parsers/subfinder'
import { parseDnstwist } from './addons/parsers/dnstwist'
import { parseTheharvester } from './addons/parsers/theharvester'
import { parseExiftool } from './addons/parsers/exiftool'
import { parseInstaloader } from './addons/parsers/instaloader'

export const ADDON_PARSERS: Readonly<Record<AddonId, AddonParser>> = {
  maigret: parseMaigret,
  sherlock: parseSherlock,
  holehe: parseHolehe,
  subfinder: parseSubfinder,
  dnstwist: parseDnstwist,
  theharvester: parseTheharvester,
  exiftool: parseExiftool,
  instaloader: parseInstaloader
}

/** Lance l'analyseur de l'entrée ; une exception (bogue) devient un résultat 'error'. */
export function runAddonParser(
  entry: AddonCatalogEntry,
  input: AddonParserInput,
  ctx: AddonParserContext
): AddonParseResult {
  const parser = Object.hasOwn(ADDON_PARSERS, entry.output.parser) ? ADDON_PARSERS[entry.output.parser] : null
  if (!parser) return { findings: [], status: 'error', error: 'no-parser' }
  try {
    const res = parser(input, ctx)
    if (!res || !Array.isArray(res.findings)) return { findings: [], status: 'error', error: 'bad-parser-result' }
    const max = Math.max(0, Math.floor(ctx.maxFindings))
    // Résultats au-delà du plafond : coupés ici ET comptés (truncated), jamais en silence.
    // v2.0 — les aperçus de profil ont leur budget à eux (previewBudgetFor) : ils ne
    // prennent jamais la place d'un résultat, et ceux qui le dépassent sont comptés à part
    // (previewTruncated), jamais comme des résultats manquants.
    const previewMax = previewBudgetFor(max)
    let kept = 0
    let previews = 0
    let cut = 0
    let previewCut = 0
    const findings = res.findings.filter((finding) => {
      if (isPreviewFindingField(finding?.field)) {
        if (previews < previewMax) {
          previews++
          return true
        }
        previewCut++
        return false
      }
      if (kept < max) {
        kept++
        return true
      }
      cut++
      return false
    })
    return withPreviewTruncated(withTruncated({ ...res, findings }, cut), previewCut)
  } catch {
    return { findings: [], status: 'error', error: 'parser-crashed' }
  }
}

/** Erreurs d'analyse qui ne disent rien de l'outil (sortie absente ou bogue d'analyseur). */
const UNDIAGNOSED_ERRORS: ReadonlySet<string> = new Set(['no-output', 'no-parser', 'bad-parser-result', 'parser-crashed'])

/**
 * Que faire d'une exécution terminée ?
 *  - 'report' : code de sortie normal, OU des résultats, OU un diagnostic précis de
 *    l'analyseur (ex. « rate-limited », « login-required ») même si le code de sortie
 *    est inattendu (Instaloader --abort-on 429 → code 4) : l'utilisateur voit
 *    « <add-on> : erreur (rate-limited) » au lieu d'une erreur générique ;
 *  - 'bad-output' : code inattendu sans rien d'exploitable.
 * Un statut 'blocked' est lui aussi un diagnostic précis de l'analyseur (T-0037) : 'report'.
 */
export function addonRunVerdict(result: AddonParseResult, exitOk: boolean): 'report' | 'bad-output' {
  if (exitOk || result.findings.length > 0) return 'report'
  if (result.status === 'blocked') return 'report'
  const error = typeof result.error === 'string' ? result.error.trim() : ''
  if (result.status === 'error' && error !== '' && !UNDIAGNOSED_ERRORS.has(error)) return 'report'
  return 'bad-output'
}

/** Nombre de résultats écartés par le plafond de l'add-on (0 si aucun). */
export function addonTruncatedCount(result: AddonParseResult): number {
  return truncatedCount(result)
}

/**
 * Rapport final (LookupReport validé) d'une exécution d'add-on, ou null si
 * parseLookupReport le refuse. `exitOk` false (code de sortie inattendu) dégrade
 * un statut 'ok' en 'degraded'.
 *
 * Résultats écartés par le plafond (result.truncated > 0) : le statut reste celui de
 * l'analyseur, mais l'issue porte `truncated` (nombre) et, quand l'analyseur n'a pas
 * d'autre message, `error` = « truncated <n> » — la troncature n'est jamais invisible.
 */
export function buildAddonReport(
  entry: AddonCatalogEntry,
  opts: {
    runId: string
    target: string
    kind: ModuleKind
    durationS: number
    result: AddonParseResult
    exitOk: boolean
    fetchedAt: string
    /** Bilan de la contre-vérification (add-on contre-vérifiable) ; absent sinon. */
    verification?: VerificationSummary | null
  }
): LookupReport | null {
  const { result } = opts
  const findings = result.findings.map((f) => ({
    site: f.site,
    url: f.url,
    field: f.field,
    value: f.value,
    confidence: f.confidence,
    source: `${entry.slug}@${entry.version}`,
    fetched_at: opts.fetchedAt,
    ...(f.verification !== undefined ? { verification: f.verification } : {})
  }))
  let status: OutcomeStatus = result.status ?? (findings.length > 0 ? 'ok' : 'empty')
  if (!opts.exitOk && status === 'ok') status = 'degraded'
  if (!opts.exitOk && status === 'empty') status = 'error'
  const duration = Number.isFinite(opts.durationS) && opts.durationS >= 0 ? opts.durationS : 0
  const truncated = truncatedCount(result)
  /** v2.0 — aperçus de profil écartés par l'analyseur : comptés à part, sans note d'erreur. */
  const previewTruncated = previewTruncatedCount(result)
  const truncatedNote = truncated > 0 ? `truncated ${truncated}` : null
  const baseError = result.error ?? (!opts.exitOk && findings.length === 0 ? 'exit-code' : null)
  const raw = {
    target: { kind: opts.kind, value: opts.target },
    run_id: opts.runId,
    duration_s: duration,
    outcomes: [
      {
        slug: entry.slug,
        version: entry.version,
        status,
        duration_s: duration,
        error: baseError !== null && truncatedNote !== null ? `${baseError}, ${truncatedNote}` : baseError ?? truncatedNote,
        truncated,
        ...(previewTruncated > 0 ? { preview_truncated: previewTruncated } : {}),
        // Raison transmise seulement avec un statut « blocked » (T-0037) ; jamais sur un autre.
        blocked_reason: status === 'blocked' ? (result.blockedReason ?? null) : null,
        ...(opts.verification ? { verification: opts.verification } : {}),
        findings
      }
    ]
  }
  return parseLookupReport(JSON.stringify(raw))
}
