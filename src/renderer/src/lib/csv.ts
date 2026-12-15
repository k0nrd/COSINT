/**
 * Analyse et génération de CSV (§1 v1.7) — pur, sans dépendance au modèle.
 *
 * Conforme RFC 4180 à la lecture : champs entre guillemets, guillemet doublé (`""`)
 * échappé, séparateur/​retour à la ligne à l'intérieur des guillemets, fins de ligne
 * CRLF ou LF. Détection automatique du séparateur (`,` `;` tabulation) et de la
 * présence d'une ligne d'en-tête. À l'écriture : guillemets seulement si nécessaires,
 * BOM UTF-8 optionnel (pour Excel), fins de ligne CRLF.
 *
 * Neutralisation des formules (v2.0, constat I26) : les valeurs exportées peuvent venir
 * de la personne visée (nom affiché, bio lus sur un site). Une cellule qui commence par
 * `=`, `+`, `-`, `@`, une tabulation, un retour chariot ou un saut de ligne serait
 * exécutée comme formule par Excel ou LibreOffice (`=HYPERLINK(…)` contacte un serveur,
 * `=cmd|…` lance une commande), même entre guillemets. À l'écriture, `csvCell` la
 * préfixe donc d'une apostrophe (`guardCsvFormula`), AVANT la mise entre guillemets,
 * en-têtes compris. À la lecture, `parseCsv` retire cette apostrophe
 * (`unguardCsvFormula`) avant toute détection : export puis import COSINT rendent la
 * valeur d'origine. Dans le tableur, l'apostrophe reste visible devant la valeur.
 * Limite acceptée : une cellule d'un autre outil qui vaut vraiment `'-texte` perd son
 * apostrophe à l'import.
 */

export type CsvDelimiter = ',' | ';' | '\t'

const DELIMITERS: CsvDelimiter[] = [',', ';', '\t']

/**
 * Caractères qui font d'une cellule une formule dans un tableur : `=`, `+`, `-`, `@`,
 * tabulation, retour chariot, plus le saut de ligne par prudence. UNE SEULE liste,
 * partagée par l'écriture et la lecture : c'est elle qui garantit l'aller-retour.
 */
const FORMULA_TRIGGERS = '[=+\\-@\\t\\r\\n]'
/** Zéro apostrophe ou plus, puis un déclencheur : la valeur doit être préfixée. */
const NEEDS_GUARD_RE = new RegExp(`^'*${FORMULA_TRIGGERS}`)
/** Au moins une apostrophe, puis un déclencheur : une apostrophe a été ajoutée. */
const IS_GUARDED_RE = new RegExp(`^'+${FORMULA_TRIGGERS}`)

/**
 * Neutralise une valeur qui serait lue comme une formule : lui ajoute une apostrophe
 * en tête. Le `'*` protège les vraies apostrophes : « 'Ndrangheta » n'est pas touché
 * (pas de déclencheur après l'apostrophe), et « '@john' … » devient « ''@john' … »,
 * pour que la lecture, qui retire UNE apostrophe, rende la valeur intacte.
 */
export function guardCsvFormula(value: string): string {
  return NEEDS_GUARD_RE.test(value) ? `'${value}` : value
}

/**
 * Inverse de `guardCsvFormula` : retire UNE apostrophe si elle est suivie (après
 * d'éventuelles autres apostrophes) d'un déclencheur. Pour toute chaîne `v`,
 * `unguardCsvFormula(guardCsvFormula(v)) === v`.
 */
export function unguardCsvFormula(cell: string): string {
  return IS_GUARDED_RE.test(cell) ? cell.slice(1) : cell
}

export interface ParsedCsv {
  /** En-tête détecté (ou null si absent). */
  header: string[] | null
  /** Lignes de données (hors en-tête). */
  rows: string[][]
  delimiter: CsvDelimiter
  hasHeader: boolean
}

/** Détecte le séparateur le plus probable sur la première ligne (hors guillemets). */
export function detectDelimiter(sample: string): CsvDelimiter {
  const firstLine = sample.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const counts: Record<CsvDelimiter, number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch] += 1
  }
  let best: CsvDelimiter = ','
  let bestCount = -1
  for (const delimiter of DELIMITERS) {
    if (counts[delimiter] > bestCount) {
      bestCount = counts[delimiter]
      best = delimiter
    }
  }
  return best
}

/** Découpe le texte en enregistrements (machine à états RFC 4180). */
function tokenize(text: string, delimiter: CsvDelimiter): string[][] {
  const records: string[][] = []
  let field = ''
  let record: string[] = []
  let inQuotes = false
  let started = false // au moins un caractère vu sur l'enregistrement courant

  const pushField = (): void => {
    record.push(field)
    field = ''
  }
  const pushRecord = (): void => {
    pushField()
    records.push(record)
    record = []
    started = false
  }

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      started = true
    } else if (ch === delimiter) {
      pushField()
      started = true
    } else if (ch === '\n') {
      pushRecord()
    } else if (ch === '\r') {
      // Fin de ligne CRLF : le \n suivant est consommé au tour d'après.
      if (text[i + 1] === '\n') i += 1
      pushRecord()
    } else {
      field += ch
      started = true
    }
  }
  // Dernier enregistrement (sauf s'il est totalement vide → fichier terminé par \n).
  if (started || field !== '' || record.length > 0) pushRecord()
  return records
}

/** Devine si le premier enregistrement est un en-tête (toutes cellules non vides et
 *  non purement numériques). Heuristique conservatrice, surchargée en mode assisté. */
export function guessHasHeader(records: string[][]): boolean {
  if (records.length === 0) return false
  const first = records[0]
  if (first.length === 0) return false
  const looksLikeHeader = first.every(
    (cell) => cell.trim() !== '' && !/^[-+]?\d[\d\s.,]*$/.test(cell.trim())
  )
  return looksLikeHeader
}

/**
 * Analyse un CSV. Sépare l'en-tête (si présent) des lignes de données. Le séparateur
 * et la présence d'en-tête sont détectés si non fournis. Le BOM UTF-8 est retiré.
 * L'apostrophe de neutralisation (voir `guardCsvFormula`) est retirée de chaque cellule
 * juste après le découpage, AVANT la détection d'en-tête et avant toute détection de
 * type (lib/csvSchema.ts) : un « '+33 6… » relu est bien reconnu comme un téléphone.
 */
export function parseCsv(
  input: string,
  options: { delimiter?: CsvDelimiter; hasHeader?: boolean } = {}
): ParsedCsv {
  const text = input.replace(/^\uFEFF/, '')
  const delimiter = options.delimiter ?? detectDelimiter(text)
  const records = tokenize(text, delimiter)
    .map((record) => record.map(unguardCsvFormula))
    .filter((record) => !(record.length === 1 && record[0] === ''))
  const hasHeader = options.hasHeader ?? guessHasHeader(records)
  if (records.length === 0) return { header: null, rows: [], delimiter, hasHeader: false }
  if (hasHeader) return { header: records[0], rows: records.slice(1), delimiter, hasHeader: true }
  return { header: null, rows: records, delimiter, hasHeader: false }
}

/**
 * Échappe une cellule pour l'écriture (guillemets seulement si nécessaires). Une
 * formule est d'abord neutralisée (`guardCsvFormula`) : l'apostrophe doit être DANS les
 * guillemets, car le tableur exécute aussi une formule écrite entre guillemets.
 */
export function csvCell(value: string, delimiter: CsvDelimiter): string {
  if (value === '') return ''
  const safe = guardCsvFormula(value)
  if (safe.includes('"') || safe.includes(delimiter) || /[\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

/**
 * Génère un CSV depuis une matrice de chaînes. BOM UTF-8 optionnel (Excel), fins de
 * ligne CRLF. La première ligne peut être l'en-tête (à la charge de l'appelant).
 * Chaque cellule, en-tête compris, passe par `csvCell` : les formules sont neutralisées.
 */
export function stringifyCsv(
  rows: string[][],
  options: { delimiter?: CsvDelimiter; bom?: boolean } = {}
): string {
  const delimiter = options.delimiter ?? ','
  const eol = '\r\n'
  const body = rows.map((row) => row.map((cell) => csvCell(cell ?? '', delimiter)).join(delimiter)).join(eol)
  const prefix = options.bom ? '\uFEFF' : ''
  return rows.length > 0 ? `${prefix}${body}${eol}` : prefix
}
