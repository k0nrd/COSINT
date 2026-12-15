/**
 * v2.0 (T-0018, L10) — export du journal des recherches en CSV et en Markdown — pur, testable.
 *
 * Les entrées à exporter sont celles que l'interface AFFICHE (filtres appliqués) : elles
 * viennent de `readLookupLog` (lib/lookupLog.ts), donc déjà relues défensivement. Jamais
 * le contenu brut du Y.Array : il est écrit par d'autres postes.
 *
 * Les valeurs (cible, opérateur…) sont souvent des données personnelles, et le fichier est
 * ouvert ailleurs que dans COSINT :
 *  - CSV : une matrice de chaînes, toujours écrite par `stringifyCsv` (lib/csv.ts), qui
 *    neutralise les formules (`=`, `+`, `-`, `@`…) de chaque cellule, en-têtes compris. Jamais
 *    une ligne assemblée à la main. BOM UTF-8 par défaut (Excel) ;
 *  - Markdown : des LISTES « **Libellé :** valeur », jamais un tableau GFM ; toute valeur
 *    libre passe par lib/markdownSafe (`mdValue`, `mdHeading`, `mdCode`) : ni image, ni lien,
 *    ni balise, ni nouveau bloc.
 * En tête du Markdown : « Journal de travail, indicatif, non probant » (D14).
 *
 * Ce qui n'est jamais exporté : l'époque (interne au document) et la fiche de départ
 * (`seedId`, un identifiant interne du tableau).
 */
import type { ModuleKind } from '@shared/cosintModules'
import { stringifyCsv, type CsvDelimiter } from '@/lib/csv'
import { mdCode, mdHeading, mdText, mdValue } from '@/lib/markdownSafe'
import type { LookupLogTool, LookupLogView, LookupOutcome } from '@/lib/lookupLog'
import { formatDateTime, formatNumber, t, tn, type MessageKey } from '@/i18n'

export interface LookupLogCsvOptions {
  delimiter?: CsvDelimiter
  /** BOM UTF-8 pour Excel (activé par défaut). */
  bom?: boolean
}

/** État d'un outil, écrit en toutes lettres (clé vérifiée au typecheck). */
const STATE_KEYS: Record<LookupOutcome, MessageKey> = {
  ok: 'journal.state.ok',
  empty: 'journal.state.empty',
  degraded: 'journal.state.degraded',
  blocked: 'journal.state.blocked',
  error: 'journal.state.error',
  cancelled: 'journal.state.cancelled'
}

/** Type de cible, écrit en toutes lettres (mêmes libellés que le Market). */
const KIND_KEYS: Record<ModuleKind, MessageKey> = {
  username: 'modules.kind.username',
  email: 'modules.kind.email',
  domain: 'modules.kind.domain',
  phone: 'modules.kind.phone',
  social: 'modules.kind.social',
  breach: 'modules.kind.breach',
  image: 'modules.kind.image',
  meta: 'modules.kind.meta'
}

function stateLabel(outcome: LookupOutcome): string {
  return Object.hasOwn(STATE_KEYS, outcome) ? t(STATE_KEYS[outcome]) : String(outcome)
}

function kindLabel(kind: ModuleKind): string {
  return Object.hasOwn(KIND_KEYS, kind) ? t(KIND_KEYS[kind]) : String(kind)
}

/**
 * Type de la cible en toutes lettres : celui de la FICHE (« IP », « Entreprise ») quand l'entrée le
 * porte (T-0039, D-E1-8), sinon le genre du module. L'entrée vient de `readLookupLog`, qui n'y laisse
 * qu'un type du registre dont le libellé `entityType.<id>` existe et dont le genre est `kind`.
 */
export function logTypeLabel(entry: Pick<LookupLogView, 'kind' | 'entityType'>): string {
  return entry.entityType !== undefined && entry.entityType !== ''
    ? t(`entityType.${entry.entityType}` as MessageKey)
    : kindLabel(entry.kind)
}

/** Date ISO 8601 (UTC), ou '' hors de la plage d'une Date valide. */
function iso(ms: number): string {
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : ''
}

/** Date lisible dans la langue de l'interface, ou '' hors de la plage d'une Date valide. */
function readableDate(ms: number): string {
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? formatDateTime(ms) : ''
}

/** Durée en secondes, point décimal (CSV : lisible par tous les tableurs). */
function csvSeconds(ms: number): string {
  return Number.isFinite(ms) && ms >= 0 ? (ms / 1000).toFixed(1) : ''
}

function yesNo(value: boolean): string {
  return value ? t('journal.csv.yes') : t('journal.csv.no')
}

/**
 * Matrice CSV : un en-tête, puis une ligne par (recherche × outil) ; les colonnes de la
 * recherche sont répétées sur chaque ligne de ses outils. Colonnes : date ISO, opérateur,
 * type, cible, fichier analysé, outil, version, état, raison, résultats de l'outil, fiches
 * ajoutées, durée (s), erreur de la recherche, importée, en conflit, identifiant.
 */
export function lookupLogToRows(entries: readonly LookupLogView[]): string[][] {
  const rows: string[][] = [
    [
      t('journal.csv.date'),
      t('journal.csv.operator'),
      t('journal.csv.kind'),
      t('journal.csv.target'),
      t('journal.csv.fromFile'),
      t('journal.csv.tool'),
      t('journal.csv.version'),
      t('journal.csv.state'),
      t('journal.csv.reason'),
      t('journal.csv.lines'),
      t('journal.csv.added'),
      t('journal.csv.duration'),
      t('journal.csv.runError'),
      t('journal.csv.imported'),
      t('journal.csv.conflict'),
      t('journal.csv.id')
    ]
  ]
  for (const entry of entries) {
    const tools: ReadonlyArray<LookupLogTool | null> = entry.tools.length > 0 ? entry.tools : [null]
    for (const tool of tools) {
      rows.push([
        iso(entry.at),
        entry.by,
        logTypeLabel(entry),
        entry.target,
        yesNo(entry.fromFile === true),
        tool ? tool.slug : '',
        tool ? tool.version : '',
        tool ? stateLabel(tool.outcome) : '',
        tool?.reason ?? '',
        tool ? String(tool.found) : '',
        String(entry.added),
        csvSeconds(entry.durationMs),
        entry.runError ?? '',
        yesNo(entry.imported === true),
        yesNo(entry.conflict === true),
        entry.id
      ])
    }
  }
  return rows
}

/** CSV du journal, prêt à écrire (formules neutralisées, CRLF, BOM par défaut). */
export function exportLookupLogCsv(entries: readonly LookupLogView[], options: LookupLogCsvOptions = {}): string {
  return stringifyCsv(lookupLogToRows(entries), { delimiter: options.delimiter, bom: options.bom ?? true })
}

/**
 * Libellé en gras avec la ponctuation de la langue (« **Date :** » en français,
 * « **Date:** » en anglais), d'après `modules.results.pair`.
 */
function boldLabel(label: string): string {
  return `**${t('modules.results.pair', { label, value: '' }).trimEnd()}**`
}

/** Élément de liste « **Libellé :** valeur » (valeur déjà échappée par l'appelant). */
function field(label: string, value: string): string {
  return `- ${boldLabel(label)} ${value}`
}

/** Ligne d'un outil : slug et version en code, état en toutes lettres, raison en code. */
function toolLine(tool: LookupLogTool): string {
  const name = tool.version !== '' ? `${mdCode(tool.slug)} ${mdText(tool.version)}` : mdCode(tool.slug)
  const state = tool.reason !== undefined ? `${stateLabel(tool.outcome)} (${mdCode(tool.reason)})` : stateLabel(tool.outcome)
  return `  - ${name} — ${state} — ${tn('journal.toolLines', tool.found)}`
}

/**
 * Markdown du journal : titre, avertissement « non probant », date de génération et
 * nombre de recherches ; puis un titre par recherche (date et cible) suivi de ses champs
 * en liste, outils en sous-liste. Les recherches sont écrites dans l'ordre reçu.
 */
export function buildLookupLogMarkdown(entries: readonly LookupLogView[], generatedAt: number = Date.now()): string {
  const lines: string[] = []
  lines.push(`# ${t('journal.md.title')}`)
  lines.push('')
  lines.push(`**${t('journal.md.warning')}**`)
  lines.push('')
  lines.push(t('journal.md.generated', { date: readableDate(generatedAt) }))
  lines.push('')
  lines.push(tn('journal.count', entries.length))
  lines.push('')
  if (entries.length === 0) {
    lines.push(`_${t('journal.empty')}_`)
    lines.push('')
    return lines.join('\n')
  }
  for (const entry of entries) {
    const when = readableDate(entry.at)
    lines.push(`## ${when}${entry.target !== '' ? ` — ${mdHeading(entry.target)}` : ''}`)
    lines.push('')
    const stamp = iso(entry.at)
    lines.push(field(t('journal.col.date'), stamp !== '' ? `${when} (${stamp})` : when))
    lines.push(field(t('journal.col.operator'), mdValue(entry.by)))
    lines.push(field(t('journal.csv.kind'), logTypeLabel(entry)))
    lines.push(field(t('journal.col.target'), entry.target !== '' ? mdValue(entry.target) : '—'))
    if (entry.fromFile === true) lines.push(field(t('journal.csv.fromFile'), yesNo(true)))
    lines.push(
      field(t('journal.col.result'), `${tn('journal.lines', entry.found)}, ${tn('journal.added', entry.added)}`)
    )
    lines.push(
      field(t('journal.col.duration'), t('journal.duration', { seconds: formatNumber(Math.max(0, entry.durationMs) / 1000, 1) }))
    )
    if (entry.runError !== undefined) lines.push(field(t('journal.csv.runError'), mdCode(entry.runError)))
    if (entry.imported === true) lines.push(field(t('journal.csv.imported'), yesNo(true)))
    if (entry.conflict === true) {
      lines.push(field(t('journal.csv.conflict'), `${yesNo(true)} — ${t('journal.conflict.hint')}`))
    }
    lines.push(field(t('journal.csv.id'), mdCode(entry.id)))
    lines.push(`- ${boldLabel(t('journal.col.tools'))}`)
    for (const tool of entry.tools) lines.push(toolLine(tool))
    lines.push('')
  }
  return lines.join('\n')
}
