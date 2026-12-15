/**
 * T-0018 (L10) — lib/lookupLogExport.ts : export du journal des recherches en CSV et en
 * Markdown.
 *
 * Les entrées viennent de `readLookupLog` (relues défensivement) et contiennent la valeur
 * cherchée, souvent une donnée personnelle, écrite par n'importe quel poste du tableau.
 * Contrat vérifié :
 *  - CSV : une ligne par (recherche × outil), toujours par `stringifyCsv` (formules
 *    neutralisées, en-têtes compris), BOM par défaut, point décimal, date ISO ; l'aller-retour
 *    `parseCsv` rend les valeurs d'origine ;
 *  - Markdown : « non probant » en tête, des listes et jamais de tableau, rien d'actif
 *    (image, lien, balise, adresse cliquable, maths, commentaire, requête en ligne) ;
 *  - ni l'époque ni la fiche de départ (`seedId`) ne sortent.
 */
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { buildLookupLogMarkdown, exportLookupLogCsv, lookupLogToRows } from '@/lib/lookupLogExport'
import { appendLookupLogEntry, readLookupLog, type LookupLogView, type TraceLookupLogEntry } from '@/lib/lookupLog'
import { parseCsv } from '@/lib/csv'
import { getLookupLog } from '@/sync/model'
import { formatDateTime, setLocale, t } from '@/i18n'

/** BOM UTF-8, construit par son code (écrit tel quel, il serait invisible dans ce fichier). */
const BOM = String.fromCharCode(0xfeff)

function withoutBom(csv: string): string {
  return csv.startsWith(BOM) ? csv.slice(1) : csv
}

const AT = Date.UTC(2026, 11, 10, 13, 5, 12)
const GENERATED_AT = Date.UTC(2026, 11, 10, 18, 0, 0)

function entry(overrides: Partial<TraceLookupLogEntry> & { id: string }): TraceLookupLogEntry {
  return {
    v: 1,
    at: AT,
    by: 'alice',
    kind: 'email',
    target: 'cible@example.org',
    durationMs: 1500,
    found: 0,
    added: 2,
    tools: [{ type: 'module', slug: 'holehe_lite', version: '1.2.0', outcome: 'ok', found: 3 }],
    ...overrides
  }
}

/** Journal relu comme le panneau le lit (readLookupLog), à partir d'entrées écrites. */
function viewsOf(entries: TraceLookupLogEntry[]): LookupLogView[] {
  const doc = new Y.Doc()
  for (const item of entries) expect(appendLookupLogEntry({ doc }, item)).toBe('ok')
  return readLookupLog(doc)
}

const HEADER = [
  'journal.csv.date',
  'journal.csv.operator',
  'journal.csv.kind',
  'journal.csv.target',
  'journal.csv.fromFile',
  'journal.csv.tool',
  'journal.csv.version',
  'journal.csv.state',
  'journal.csv.reason',
  'journal.csv.lines',
  'journal.csv.added',
  'journal.csv.duration',
  'journal.csv.runError',
  'journal.csv.imported',
  'journal.csv.conflict',
  'journal.csv.id'
] as const

afterEach(() => setLocale('fr'))

describe('lib/lookupLogExport — CSV', () => {
  it('un en-tête traduit, puis une ligne par (recherche × outil), colonnes de la recherche répétées', () => {
    const views = viewsOf([
      entry({
        id: 'run-1',
        seedId: 'graine-secrete-1',
        tools: [
          { type: 'module', slug: 'holehe_lite', version: '1.2.0', outcome: 'ok', found: 3 },
          { type: 'module', slug: 'gravatar', version: '', outcome: 'blocked', reason: 'consent-required', found: 0 }
        ]
      }),
      entry({
        id: 'run-2',
        at: AT + 60_000,
        by: 'bob',
        kind: 'username',
        target: 'rapport.pdf',
        fromFile: true,
        runError: 'timeout',
        durationMs: 61_234,
        added: 0,
        tools: [{ type: 'addon', slug: 'addon_sherlock', version: '0.5.0', outcome: 'error', reason: 'timeout', found: 0 }]
      })
    ])
    const rows = lookupLogToRows(views)
    expect(rows[0]).toEqual(HEADER.map((key) => t(key)))
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.length === HEADER.length)).toBe(true)
    expect(rows[1]).toEqual([
      '2026-12-10T13:05:12.000Z',
      'alice',
      t('modules.kind.email'),
      'cible@example.org',
      t('journal.csv.no'),
      'holehe_lite',
      '1.2.0',
      t('journal.state.ok'),
      '',
      '3',
      '2',
      '1.5',
      '',
      t('journal.csv.no'),
      t('journal.csv.no'),
      'run-1'
    ])
    // Deuxième outil de la même recherche : mêmes colonnes de recherche, son propre état.
    expect(rows[2].slice(0, 5)).toEqual(rows[1].slice(0, 5))
    expect(rows[2].slice(5, 10)).toEqual(['gravatar', '', t('journal.state.blocked'), 'consent-required', '0'])
    expect(rows[3]).toEqual([
      '2026-12-10T13:06:12.000Z',
      'bob',
      t('modules.kind.username'),
      'rapport.pdf',
      t('journal.csv.yes'),
      'addon_sherlock',
      '0.5.0',
      t('journal.state.error'),
      'timeout',
      '0',
      '0',
      '61.2',
      'timeout',
      t('journal.csv.no'),
      t('journal.csv.no'),
      'run-2'
    ])
    // Ni la fiche de départ ni l'époque ne sortent.
    const csv = exportLookupLogCsv(views)
    expect(csv).not.toContain('graine-secrete-1')
    expect(csv.toLowerCase()).not.toContain('epoch')
  })

  it('les six états sont écrits en toutes lettres, « Partiel » compris', () => {
    const outcomes = ['ok', 'empty', 'degraded', 'blocked', 'error', 'cancelled'] as const
    const views = viewsOf([
      entry({
        id: 'all',
        tools: outcomes.map((outcome, i) => ({ type: 'module' as const, slug: `outil_${i}`, version: '1', outcome, found: 0 }))
      })
    ])
    expect(lookupLogToRows(views).slice(1).map((row) => row[7])).toEqual(outcomes.map((outcome) => t(`journal.state.${outcome}`)))
    expect(t('journal.state.degraded')).toBe('Partiel')
  })

  it('importée et en conflit : marquées oui', () => {
    const doc = new Y.Doc()
    // Deux copies DIFFÉRENTES d'un même id (l'une forgée) : toutes deux rendues « en conflit ».
    getLookupLog(doc).push([
      { ...entry({ id: 'dup' }), epoch: 0 },
      { ...entry({ id: 'dup', target: 'autre@example.org' }), epoch: 0 },
      { ...entry({ id: 'imp', imported: true }), epoch: 0 }
    ])
    const views = readLookupLog(doc)
    const rows = lookupLogToRows(views).slice(1)
    const byTarget = (target: string, id: string): string[] => rows.find((row) => row[3] === target && row[15] === id)!
    expect(byTarget('cible@example.org', 'dup')[14]).toBe(t('journal.csv.yes'))
    expect(byTarget('autre@example.org', 'dup')[14]).toBe(t('journal.csv.yes'))
    expect(byTarget('cible@example.org', 'imp')[13]).toBe(t('journal.csv.yes'))
    expect(byTarget('cible@example.org', 'imp')[14]).toBe(t('journal.csv.no'))
  })

  it('formules neutralisées, BOM et CRLF par défaut ; l’aller-retour rend les valeurs d’origine', () => {
    const views = viewsOf([
      entry({ id: 'f1', target: '=HYPERLINK("http://evil.example/x")', by: '@alice' }),
      entry({ id: 'f2', at: AT + 1, target: '+33 6 12 34 56 78', by: '-bob' })
    ])
    const csv = exportLookupLogCsv(views)
    expect(csv.startsWith(BOM)).toBe(true)
    expect(csv).toContain('\r\n')
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example/x"")"`)
    expect(csv).toContain("'@alice")
    expect(csv).toContain("'+33 6 12 34 56 78")
    expect(csv).toContain("'-bob")
    // Aucune cellule ne commence par un déclencheur de formule (hors guillemets).
    for (const line of withoutBom(csv).split('\r\n')) {
      expect(/(^|,)[=+\-@]/.test(line), line).toBe(false)
    }
    const parsed = parseCsv(csv, { hasHeader: true })
    expect(parsed.header).toEqual(lookupLogToRows(views)[0])
    expect(parsed.rows).toEqual(lookupLogToRows(views).slice(1))
  })

  it('options : séparateur au choix, BOM désactivable', () => {
    const views = viewsOf([entry({ id: 'o1', target: '=1+1;2' })])
    const csv = exportLookupLogCsv(views, { delimiter: ';', bom: false })
    expect(csv.startsWith(BOM)).toBe(false)
    expect(csv).toContain(`"'=1+1;2"`)
    expect(parseCsv(csv, { delimiter: ';', hasHeader: true }).rows[0][3]).toBe('=1+1;2')
  })

  it('journal vide : l’en-tête seul', () => {
    expect(lookupLogToRows([])).toEqual([HEADER.map((key) => t(key))])
    const csv = exportLookupLogCsv([])
    expect(withoutBom(csv).split('\r\n').filter((line) => line !== '')).toHaveLength(1)
  })
})

/** La ligne sans ses « codes en ligne » (règle CommonMark : même nombre d'accents graves). */
function outsideCode(line: string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    if (line[i] === '\\') {
      out += line.slice(i, i + 2)
      i += 2
      continue
    }
    if (line[i] !== '`') {
      out += line[i]
      i += 1
      continue
    }
    const run = /^`+/.exec(line.slice(i))![0]
    const closing = new RegExp(`(?<!\`)${run}(?!\`)`).exec(line.slice(i + run.length))
    if (!closing) {
      out += run
      i += run.length
      continue
    }
    i += run.length + closing.index + run.length
  }
  return out
}

/** `[`, `]` ou `$` précédé d'un nombre PAIR de barres obliques inverses : il reste actif. */
const ACTIVE_MARK = /(?<!\\)(?:\\\\)*[[\]$]/

function expectInert(markdown: string): void {
  for (const line of markdown.split('\n')) {
    const text = outsideCode(line)
    expect(ACTIVE_MARK.test(text), line).toBe(false)
    expect(text.includes('<'), line).toBe(false)
    expect(text.includes('%%'), line).toBe(false)
    // Aucune adresse nue hors du code : les lecteurs GFM la rendraient cliquable.
    expect(/\/\/|www\.|mailto:|\S@\S+\.\S/i.test(text), line).toBe(false)
    // Aucun code ne commence comme une requête en ligne (greffon Dataview d'Obsidian).
    expect(/`\s*\$?=/.test(line), line).toBe(false)
    // Jamais de tableau GFM.
    expect(line.trimStart().startsWith('|'), line).toBe(false)
  }
}

describe('lib/lookupLogExport — Markdown', () => {
  it('en tête : titre, « non probant », date de génération, nombre de recherches', () => {
    const md = buildLookupLogMarkdown(viewsOf([entry({ id: 'h1' })]), GENERATED_AT)
    const lines = md.split('\n').filter((line) => line !== '')
    expect(lines[0]).toBe(`# ${t('journal.md.title')}`)
    expect(lines[1]).toContain(t('journal.md.warning'))
    expect(t('journal.md.warning')).toContain('non probant')
    expect(lines[2]).toBe(t('journal.md.generated', { date: formatDateTime(GENERATED_AT) }))
    expect(lines[3]).toBe('1 recherche')
  })

  it('un titre par recherche, des listes « **Libellé :** valeur », les outils en sous-liste', () => {
    const md = buildLookupLogMarkdown(
      viewsOf([
        entry({
          id: 'run-1',
          tools: [
            { type: 'module', slug: 'holehe_lite', version: '1.2.0', outcome: 'ok', found: 3 },
            { type: 'module', slug: 'gravatar', version: '', outcome: 'blocked', reason: 'consent-required', found: 0 }
          ]
        }),
        entry({ id: 'run-2', at: AT + 1000, target: 'rapport.pdf', fromFile: true, runError: 'timeout', imported: true })
      ]),
      GENERATED_AT
    )
    expect(md.split('\n').filter((line) => line.startsWith('## '))).toHaveLength(2)
    expect(md).toContain(`- **${t('journal.col.operator')} :** alice`)
    expect(md).toContain(`- **${t('journal.col.date')} :** ${formatDateTime(AT)} (2026-12-10T13:05:12.000Z)`)
    expect(md).toContain(`- **${t('journal.csv.kind')} :** ${t('modules.kind.email')}`)
    // T-0039 (D-E1-2) : « lignes trouvées », pas « résultats » (le toast de fin compte autre chose).
    expect(md).toContain('  - `holehe_lite` 1.2.0 — Trouvé — 3 lignes trouvées')
    expect(md).toContain('  - `gravatar` — Bloqué (`consent-required`) — 0 ligne trouvée')
    expect(md).toContain(`- **${t('journal.csv.fromFile')} :** oui`)
    expect(md).toContain(`- **${t('journal.csv.runError')} :** \`timeout\``)
    expect(md).toContain(`- **${t('journal.csv.imported')} :** oui`)
    expect(md).toContain(`- **${t('journal.col.duration')} :** 1,5 s`)
    // La cible en adresse e-mail est en code : non cliquable.
    expect(md).toContain('`cible@example.org`')
    expectInert(md)
  })

  it('valeurs piégées (cible, opérateur) : rien d’actif, mais tout reste lisible', () => {
    const rlo = String.fromCharCode(0x202e)
    const traps = [
      '![x](https://evil.example/cible.png)',
      '<img src="https://evil.example/balise.png">',
      '[clic](javascript:alert(1))',
      'a\n# Faux titre\n![f](https://evil.example/ligne.png)',
      '%% commentaire',
      '$=app.vault.getName()',
      '$a',
      `photo${rlo}gpj.exe`,
      'fin #'
    ]
    const views = viewsOf(
      traps.map((target, i) => entry({ id: `p${i}`, at: AT + i, target, by: i === 0 ? '<b>x</b>' : `@op${i}` }))
    )
    const md = buildLookupLogMarkdown(views, GENERATED_AT)
    expectInert(md)
    for (const name of ['cible', 'balise', 'ligne']) expect(md, name).toContain(`evil.example/${name}.png`)
    expect(md).toContain('clic')
    expect(md).toContain('‹U+202E›')
    expect(md).not.toContain(rlo)
    // Un « # » final de la cible ne ferme pas le titre.
    expect(md).toContain('— fin \\#')
    // Une seule ligne par valeur : la cible à plusieurs lignes n'ouvre pas de titre.
    expect(md.split('\n').some((line) => line.startsWith('# Faux'))).toBe(false)
  })

  it('en conflit : marqué, avec l’explication', () => {
    const doc = new Y.Doc()
    getLookupLog(doc).push([
      { ...entry({ id: 'dup' }), epoch: 0 },
      { ...entry({ id: 'dup', target: 'autre@example.org' }), epoch: 0 }
    ])
    const md = buildLookupLogMarkdown(readLookupLog(doc), GENERATED_AT)
    expect(md.split(`- **${t('journal.csv.conflict')} :** oui — ${t('journal.conflict.hint')}`)).toHaveLength(3)
  })

  it('journal vide : « Aucune recherche inscrite », sans titre de recherche', () => {
    const md = buildLookupLogMarkdown([], GENERATED_AT)
    expect(md).toContain(t('journal.empty'))
    expect(md).toContain(t('journal.md.warning'))
    expect(md.split('\n').some((line) => line.startsWith('## '))).toBe(false)
  })

  it('ponctuation de la langue : « **Date:** » en anglais', () => {
    setLocale('en')
    const md = buildLookupLogMarkdown(viewsOf([entry({ id: 'en1' })]), GENERATED_AT)
    expect(md).toContain(`- **${t('journal.col.operator')}:** alice`)
    expect(md).toContain(t('journal.md.warning'))
    expect(md).toContain('not evidence')
  })
})
