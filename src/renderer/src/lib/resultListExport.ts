/**
 * v2.0 (C16, lot L10) — export d'une liste de résultats (fiche de résultats) en CSV et en
 * Markdown — pur, testable.
 *
 * TOUTE la liste est exportée, lignes sorties sur le tableau ou non (plan, C16) : l'export CSV
 * des entités ne contient que les fiches du tableau, celui-ci comble le reste. L'état « sur
 * le tableau / disponible » est DÉRIVÉ du tableau au moment de l'export (lib/resultLists.ts),
 * jamais stocké.
 *
 * Les valeurs viennent des sites interrogés, donc souvent de la personne visée, et le fichier
 * est ouvert ailleurs que dans COSINT :
 *  - CSV : une matrice de chaînes, toujours écrite par `stringifyCsv` (formules neutralisées,
 *    en-têtes compris), BOM UTF-8 par défaut ;
 *  - Markdown : des LISTES « **Libellé :** valeur », jamais un tableau GFM ; toute valeur
 *    libre passe par lib/markdownSafe (ni image, ni lien, ni balise, ni nouveau bloc).
 *
 * Jamais exportés : `imageUrl` (adresse distante d'une photo : écrite en image Markdown,
 * elle serait chargée par le lecteur et révélerait l'adresse IP de l'enquêteur),
 * `avatarHash` et `bannerHash` (identifiants internes de fichiers), `confidence` (jamais
 * affichée dans l'application).
 */
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { stringifyCsv, type CsvDelimiter } from '@/lib/csv'
import { mdHeading, mdItem, mdUrl, mdValue } from '@/lib/markdownSafe'
import { resultItemStatus } from '@/lib/resultListModel'
import { boardEntityIndex, resultItemName, resultItemState, type BoardEntityIndex } from '@/lib/resultLists'
import { formatDateTime, t, tn, type MessageKey } from '@/i18n'

export interface ResultListCsvOptions {
  delimiter?: CsvDelimiter
  /** BOM UTF-8 pour Excel (activé par défaut). */
  bom?: boolean
}

/** Verdict d'une ligne, écrit en toutes lettres (mêmes libellés que la fenêtre des résultats). */
const STATUS_KEYS: Record<ModuleResultStatus, MessageKey> = {
  confirmed: 'modules.results.status.confirmed',
  doubtful: 'modules.results.status.doubtful',
  unchecked: 'modules.results.status.unchecked'
}

/** Chaîne, ou '' (défense : une liste vient d'un autre poste ou d'un fichier importé). */
function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Date ISO 8601 (UTC), ou '' si absente ou hors de la plage d'une Date valide. */
function iso(ms: number | undefined): string {
  return typeof ms === 'number' && Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : ''
}

function stateLabel(item: ModuleResultItem, board: BoardEntityIndex): string {
  return resultItemState(item, board).state === 'onBoard'
    ? t('journal.results.csv.onBoard')
    : t('journal.results.csv.available')
}

function statusLabel(item: ModuleResultItem): string {
  return t(STATUS_KEYS[resultItemStatus(item)])
}

/** « libellé : valeur » avec la ponctuation de la langue (comme la fenêtre des résultats). */
function formatPair(label: string, value: string): string {
  return t('modules.results.pair', { label, value })
}

/** Détails d'une ligne : champs « libellé : valeur », puis titres des entités rattachées. */
function detailsOf(item: ModuleResultItem): string[] {
  const details: string[] = []
  for (const extra of Array.isArray(item.extras) ? item.extras : []) {
    const label = text(extra?.label)
    const value = text(extra?.value)
    if (label !== '' || value !== '') details.push(formatPair(label, value))
  }
  for (const child of Array.isArray(item.children) ? item.children : []) {
    const title = text(child?.title)
    if (title !== '') details.push(title)
  }
  return details
}

/**
 * Matrice CSV de TOUTE la liste : un en-tête, puis une ligne par résultat. Colonnes : site,
 * titre, adresse, état (sur le tableau / disponible), vérification, nom affiché, bio, date
 * de l'événement (ISO), détails (séparés par « · »).
 */
export function resultListToRows(list: ModuleResultList, nodes: BoardNodeData[]): string[][] {
  const board = boardEntityIndex(nodes)
  const rows: string[][] = [
    [
      t('journal.results.csv.site'),
      t('journal.results.csv.title'),
      t('journal.results.csv.url'),
      t('journal.results.csv.state'),
      t('journal.results.csv.verification'),
      t('journal.results.csv.displayName'),
      t('journal.results.csv.bio'),
      t('journal.results.csv.eventDate'),
      t('journal.results.csv.details')
    ]
  ]
  for (const item of list.items) {
    rows.push([
      text(item.site),
      text(item.title),
      text(item.url),
      stateLabel(item, board),
      statusLabel(item),
      text(item.displayName),
      text(item.bio),
      iso(item.eventDate),
      detailsOf(item).join(' · ')
    ])
  }
  return rows
}

/** CSV de la liste, prêt à écrire (formules neutralisées, CRLF, BOM par défaut). */
export function exportResultListCsv(
  list: ModuleResultList,
  nodes: BoardNodeData[],
  options: ResultListCsvOptions = {}
): string {
  return stringifyCsv(resultListToRows(list, nodes), { delimiter: options.delimiter, bom: options.bom ?? true })
}

/**
 * Libellé en gras avec la ponctuation de la langue (« **Titre :** » en français,
 * « **Title:** » en anglais).
 */
function boldLabel(label: string): string {
  return `**${formatPair(label, '').trimEnd()}**`
}

/** Élément de liste « **Libellé :** valeur » (valeur déjà échappée par l'appelant). */
function field(label: string, value: string): string {
  return `- ${boldLabel(label)} ${value}`
}

/**
 * Markdown de TOUTE la liste : titre, outil, nombre de résultats et date de génération ;
 * puis un titre numéroté par résultat (site, sinon titre) suivi de ses champs en liste,
 * détails en sous-liste. Jamais de tableau, jamais d'image.
 */
export function buildResultListMarkdown(
  list: ModuleResultList,
  nodes: BoardNodeData[],
  generatedAt: number = Date.now()
): string {
  const board = boardEntityIndex(nodes)
  const lines: string[] = []
  lines.push(`# ${t('journal.results.md.title')}`)
  lines.push('')
  lines.push(field(t('journal.results.md.tool'), mdValue(text(list.tool))))
  lines.push(`- ${tn('journal.found', list.items.length)}`)
  lines.push(`- ${t('journal.results.md.generated', { date: formatDateTime(generatedAt) })}`)
  lines.push('')
  list.items.forEach((item, index) => {
    const name = resultItemName(item)
    lines.push(`## ${index + 1}.${name !== '' ? ` ${mdHeading(name)}` : ''}`)
    lines.push('')
    const title = text(item.title)
    if (title !== '') lines.push(field(t('journal.results.csv.title'), mdValue(title)))
    const url = text(item.url)
    if (url !== '') lines.push(field(t('journal.results.csv.url'), mdUrl(url)))
    lines.push(field(t('journal.results.csv.state'), stateLabel(item, board)))
    lines.push(field(t('journal.results.csv.verification'), statusLabel(item)))
    const displayName = text(item.displayName)
    if (displayName !== '') lines.push(field(t('journal.results.csv.displayName'), mdValue(displayName)))
    const bio = text(item.bio)
    if (bio !== '') lines.push(field(t('journal.results.csv.bio'), mdValue(bio)))
    const eventDate = iso(item.eventDate)
    if (eventDate !== '') {
      lines.push(field(t('journal.results.csv.eventDate'), `${formatDateTime(item.eventDate as number)} (${eventDate})`))
    }
    const details = detailsOf(item)
    if (details.length > 0) {
      lines.push(`- ${boldLabel(t('journal.results.csv.details'))}`)
      for (const detail of details) lines.push(`  - ${mdItem(detail)}`)
    }
    lines.push('')
  })
  return lines.join('\n')
}
