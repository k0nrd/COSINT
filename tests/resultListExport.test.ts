/**
 * C16 (lot L10, T-0018) — lib/resultListExport.ts : export d'une liste de résultats en CSV
 * et en Markdown.
 *
 * Contrat vérifié :
 *  - TOUTE la liste est exportée, lignes sorties sur le tableau ou non, avec l'état dérivé du
 *    tableau (« Sur le tableau » / « Disponible ») et la vérification en toutes lettres ;
 *  - jamais `imageUrl` (une image Markdown chargée révélerait l'adresse IP de l'enquêteur),
 *    ni `avatarHash`, ni `bannerHash`, ni `confidence` ;
 *  - CSV toujours par `stringifyCsv` : formules neutralisées, BOM par défaut, aller-retour
 *    fidèle ; Markdown en listes, jamais de tableau, rien d'actif.
 */
import { describe, expect, it } from 'vitest'
import type { BoardNodeData, ModuleResultItem, ModuleResultList } from '@/types'
import { buildResultListMarkdown, exportResultListCsv, resultListToRows } from '@/lib/resultListExport'
import { promotedNodeId } from '@/lib/resultListModel'
import { parseCsv } from '@/lib/csv'
import { formatDateTime, t } from '@/i18n'

/** BOM UTF-8, construit par son code (écrit tel quel, il serait invisible dans ce fichier). */
const BOM = String.fromCharCode(0xfeff)

const GENERATED_AT = Date.UTC(2026, 11, 10, 18, 0, 0)
const EVENT = Date.UTC(2024, 2, 1, 8, 30, 0)

const SECRET_IMAGE = 'https://img.evil.example/secret-photo.png'
const AVATAR = 'AvatarHashAAAAAAAAAAAA'
const BANNER = 'BannerHashAAAAAAAAAAAA'

function item(overrides: Partial<ModuleResultItem> & { id: string }): ModuleResultItem {
  return {
    type: 'account_profile',
    title: `https://site.example/${overrides.id}`,
    site: 'Site',
    url: `https://site.example/${overrides.id}`,
    confidence: 73,
    ...overrides
  }
}

function list(items: ModuleResultItem[]): ModuleResultList {
  return {
    v: 1,
    slug: 'addon_sherlock',
    tool: 'Sherlock',
    seedId: 'seed-1',
    type: 'account_profile',
    autoTitle: 'Sherlock — 3 comptes',
    items,
    truncated: 0,
    dropped: 0,
    partial: false,
    updatedAt: 1
  }
}

/** Fiche du tableau : la ligne `itemId` a été sortie (id dérivé). */
function promoted(itemId: string): BoardNodeData {
  return {
    id: promotedNodeId(itemId),
    kind: 'entity',
    entityType: 'account_profile',
    title: 'renommée',
    content: '',
    fields: [],
    tags: []
  } as unknown as BoardNodeData
}

const ITEMS = [
  item({
    id: 'r1',
    site: 'GitHub',
    title: 'https://github.com/alice',
    url: 'https://github.com/alice',
    status: 'confirmed',
    displayName: 'Alice Martin',
    bio: 'Développeuse',
    eventDate: EVENT,
    imageUrl: SECRET_IMAGE,
    avatarHash: AVATAR,
    bannerHash: BANNER,
    extras: [{ label: 'Abonnés', value: '42' }],
    children: [{ type: 'email', title: 'alice@example.org', confidence: 90 }]
  }),
  item({ id: 'r2', site: 'Mastodon', status: 'doubtful', imageUrl: SECRET_IMAGE }),
  item({ id: 'r3', site: '', title: 'https://forum.example/u/alice' })
]

const NODES = [promoted('r1')]

const HEADER = [
  'journal.results.csv.site',
  'journal.results.csv.title',
  'journal.results.csv.url',
  'journal.results.csv.state',
  'journal.results.csv.verification',
  'journal.results.csv.displayName',
  'journal.results.csv.bio',
  'journal.results.csv.eventDate',
  'journal.results.csv.details'
] as const

describe('lib/resultListExport — CSV', () => {
  it('toute la liste : une ligne par résultat, sorti ou non, avec son état et sa vérification', () => {
    const rows = resultListToRows(list(ITEMS), NODES)
    expect(rows[0]).toEqual(HEADER.map((key) => t(key)))
    expect(rows).toHaveLength(1 + ITEMS.length)
    expect(rows[1]).toEqual([
      'GitHub',
      'https://github.com/alice',
      'https://github.com/alice',
      t('journal.results.csv.onBoard'),
      t('modules.results.status.confirmed'),
      'Alice Martin',
      'Développeuse',
      '2024-03-01T08:30:00.000Z',
      `${t('modules.results.pair', { label: 'Abonnés', value: '42' })} · alice@example.org`
    ])
    expect(rows[2].slice(3, 5)).toEqual([t('journal.results.csv.available'), t('modules.results.status.doubtful')])
    // Sans verdict : « Non vérifié ».
    expect(rows[3][4]).toBe(t('modules.results.status.unchecked'))
    expect(rows[3].slice(5)).toEqual(['', '', '', ''])
  })

  it('jamais imageUrl, avatarHash, bannerHash ni confidence', () => {
    const rows = resultListToRows(list(ITEMS), NODES)
    expect(rows.every((row) => row.length === HEADER.length)).toBe(true)
    const csv = exportResultListCsv(list(ITEMS), NODES)
    for (const secret of ['img.evil.example', 'secret-photo', AVATAR, BANNER]) expect(csv, secret).not.toContain(secret)
    expect(rows.flat()).not.toContain('73')
    expect(rows.flat()).not.toContain('90')
  })

  it('formules neutralisées, BOM par défaut ; l’aller-retour rend les valeurs d’origine', () => {
    const trapped = list([
      item({ id: 't1', site: '=HYPERLINK("http://evil.example/x")', displayName: '@alice', bio: '-1+1', title: '+33 6 12' })
    ])
    const csv = exportResultListCsv(trapped, [])
    expect(csv.startsWith(BOM)).toBe(true)
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example/x"")"`)
    expect(csv).toContain("'@alice")
    expect(csv).toContain("'-1+1")
    expect(csv).toContain("'+33 6 12")
    const parsed = parseCsv(csv, { hasHeader: true })
    expect(parsed.rows).toEqual(resultListToRows(trapped, []).slice(1))
    expect(exportResultListCsv(trapped, [], { bom: false }).startsWith(BOM)).toBe(false)
    expect(parseCsv(exportResultListCsv(trapped, [], { delimiter: ';' }), { delimiter: ';', hasHeader: true }).rows[0][0]).toBe(
      '=HYPERLINK("http://evil.example/x")'
    )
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
    expect(/\/\/|www\.|mailto:|\S@\S+\.\S/i.test(text), line).toBe(false)
    expect(/`\s*\$?=/.test(line), line).toBe(false)
    // Jamais de tableau GFM.
    expect(line.trimStart().startsWith('|'), line).toBe(false)
  }
}

describe('lib/resultListExport — Markdown', () => {
  it('en tête : titre, outil, nombre de résultats, date ; puis un titre numéroté par résultat', () => {
    const md = buildResultListMarkdown(list(ITEMS), NODES, GENERATED_AT)
    const lines = md.split('\n')
    expect(lines[0]).toBe(`# ${t('journal.results.md.title')}`)
    expect(md).toContain(`- **${t('journal.results.md.tool')} :** Sherlock`)
    expect(md).toContain('- 3 résultats')
    expect(md).toContain(`- ${t('journal.results.md.generated', { date: formatDateTime(GENERATED_AT) })}`)
    expect(lines.filter((line) => line.startsWith('## '))).toEqual(['## 1. GitHub', '## 2. Mastodon', '## 3. `https://forum.example/u/alice`'])
    expect(md).toContain(`- **${t('journal.results.csv.state')} :** ${t('journal.results.csv.onBoard')}`)
    expect(md).toContain(`- **${t('journal.results.csv.state')} :** ${t('journal.results.csv.available')}`)
    expect(md).toContain(`- **${t('journal.results.csv.url')} :** \`https://github.com/alice\``)
    expect(md).toContain(`- **${t('journal.results.csv.eventDate')} :** ${formatDateTime(EVENT)} (2024-03-01T08:30:00.000Z)`)
    expect(md).toContain(`  - ${t('modules.results.pair', { label: 'Abonnés', value: '42' })}`)
    expect(md).toContain('  - `alice@example.org`')
    expectInert(md)
  })

  it('jamais imageUrl, avatarHash, bannerHash ni confidence ; aucune image', () => {
    const md = buildResultListMarkdown(list(ITEMS), NODES, GENERATED_AT)
    for (const secret of ['img.evil.example', 'secret-photo', AVATAR, BANNER, '73 %', '73%']) {
      expect(md, secret).not.toContain(secret)
    }
    expect(md).not.toContain('![')
  })

  it('valeurs piégées : rien d’actif, mais tout reste lisible', () => {
    const rlo = String.fromCharCode(0x202e)
    const trapped = list([
      item({
        id: 'p1',
        site: '![s](https://evil.example/site.png)',
        title: '<img src="https://evil.example/titre.png">',
        url: 'https://evil.example/`a![](https://evil.example/url.png)',
        displayName: '[clic](javascript:alert(1))',
        bio: `%% $=app.vault.getName() photo${rlo}gpj.exe`,
        extras: [{ label: '# Faux titre', value: '![e](https://evil.example/extra.png)' }],
        children: [{ type: 'email', title: '> citation', confidence: null }]
      }),
      item({ id: 'p2', site: 'fin #', title: '$=1', url: '' })
    ])
    trapped.tool = '<b>outil</b>'
    const md = buildResultListMarkdown(trapped, [], GENERATED_AT)
    expectInert(md)
    for (const name of ['site', 'titre', 'url', 'extra']) expect(md, name).toContain(`evil.example/${name}.png`)
    expect(md).toContain('clic')
    expect(md).toContain('‹U+202E›')
    expect(md).not.toContain(rlo)
    // Un « # » final ne ferme pas le titre ; un détail n'ouvre ni titre ni citation.
    expect(md).toContain('## 2. fin \\#')
    expect(md).toContain('  - \\> citation')
    expect(md.split('\n').some((line) => /^\s*-\s+#/.test(line))).toBe(false)
  })

  it('liste vide : l’en-tête seul', () => {
    const md = buildResultListMarkdown(list([]), [], GENERATED_AT)
    expect(md).toContain(`# ${t('journal.results.md.title')}`)
    expect(md.split('\n').some((line) => line.startsWith('## '))).toBe(false)
    expect(resultListToRows(list([]), [])).toEqual([HEADER.map((key) => t(key))])
  })
})
