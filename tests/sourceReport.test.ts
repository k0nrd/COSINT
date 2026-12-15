/**
 * T-0026 (même famille que le constat I26) — lib/sourceReport.ts : le rapport des
 * sources est un fichier `.md` ouvert ailleurs que dans COSINT. Une valeur venue d'un
 * site, d'un fichier importé ou d'un autre poste ne doit y produire ni image (chargée à
 * l'ouverture, donc fuite de l'adresse IP), ni lien cliquable, ni balise, ni nouveau bloc.
 */
import { describe, expect, it } from 'vitest'
import { buildSourceReport } from '@/lib/sourceReport'
import { formatDateTime, t } from '@/i18n'
import type { BoardEdgeData, BoardMeta, BoardNodeData } from '@/types'

const GENERATED_AT = Date.UTC(2026, 10, 30, 12, 0, 0)

function node(id: string, kind: string, extra: Record<string, unknown> = {}): BoardNodeData {
  return { id, kind, title: '', content: '', fields: [], tags: [], createdAt: 1, ...extra } as unknown as BoardNodeData
}

/** Lien « source de » : l'élément est rattaché à la source. */
function attach(sourceId: string, itemId: string): BoardEdgeData {
  return { id: `${sourceId}-${itemId}`, source: sourceId, target: itemId, relationType: 'source' } as unknown as BoardEdgeData
}

function report(nodes: BoardNodeData[], edges: BoardEdgeData[] = [], title = 'Enquête'): string {
  return buildSourceReport(nodes, edges, { title } as unknown as BoardMeta, GENERATED_AT)
}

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
  }
}

describe('lib/sourceReport — valeurs piégées', () => {
  const nodes = [
    node('s1', 'source', {
      title: '<img src="https://evil.example/titre.png">',
      content: 'https://evil.example/`a![](https://evil.example/url.png)',
      // Type, fiabilité et crédibilité sont des chaînes libres (fichier importé, pair) :
      // un type inconnu ressort tel quel, derrière la clé de traduction.
      sourceType: '![t](https://evil.example/type.png)',
      reliability: '[r](https://evil.example/r)',
      credibility: '<img src=x>',
      fields: [{ label: t('field.consultedAt'), value: '![d](https://evil.example/date.png)' }]
    }),
    node('e1', 'entity', { entityType: 'custom:![c](https://evil.example/custom.png)' }),
    node('e2', 'entity', { entityType: 'person', title: '[clic](javascript:alert(1))' }),
    node('x1', 'text', { content: '![f](https://evil.example/texte.png)\nsuite' })
  ]
  const edges = [attach('s1', 'e1'), attach('s1', 'e2'), attach('s1', 'x1')]

  it('rien d’actif hors du code : ni image, ni lien, ni balise, ni adresse cliquable', () => {
    const out = report(nodes, edges, '![tableau](https://evil.example/tableau.png)')
    expectInert(out)
  })

  it('les valeurs restent lisibles : rien n’est supprimé', () => {
    const out = report(nodes, edges, '![tableau](https://evil.example/tableau.png)')
    for (const name of ['titre', 'url', 'type', 'date', 'custom', 'texte', 'tableau']) {
      expect(out, name).toContain(`evil.example/${name}.png`)
    }
    expect(out).toContain('clic')
  })

  it('maths, commentaires et requêtes en ligne restent inertes', () => {
    const out = report(
      [
        node('s1', 'source', {
          title: '%%',
          content: '$=app.vault.getName()',
          reliability: '$a',
          credibility: '$![](https://evil.example/p.png)'
        }),
        node('s2', 'source', { title: '$=1 /* www. */', content: '= "x"' })
      ],
      [],
      '$$'
    )
    expectInert(out)
  })

  it('un élément rattaché n’ouvre pas de bloc : titre, citation, liste, code ou trait', () => {
    const titles = ['~~~ cache', '# Faux titre', '---', '***', '___', '> a', '- a', '+ a', '1. a', '    code']
    const items = titles.map((title, i) => node(`e${i}`, 'entity', { entityType: 'person', title }))
    const out = report([node('s1', 'source', { title: 'S' }), ...items], items.map((item) => attach('s1', item.id)))
    const lines = out.split('\n')
    for (const expected of ['- \\~~~ cache', '- \\# Faux titre', '- \\---', '- \\***', '- \\___', '- \\> a', '- \\- a', '- \\+ a', '- 1\\. a', '- code']) {
      expect(lines).toContain(expected)
    }
  })

  it('un titre de source qui finit par « # » le garde', () => {
    expect(report([node('s1', 'source', { title: 'Langage C #' })]).split('\n')).toContain('## Langage C \\#')
  })

  it('un titre sur plusieurs lignes n’ouvre pas de nouveau titre', () => {
    const out = report([node('s1', 'source', { title: 'a\n\n# faux\n## autre' })], [], 'b\n# faux')
    const headings = out.split('\n').filter((line) => line.startsWith('#'))
    expect(headings).toEqual([`# ${t('report.title')}`, '## a # faux ## autre'])
  })
})

describe('lib/sourceReport — caractères de direction', () => {
  // Par leur code : écrits tels quels, ils seraient invisibles dans ce fichier.
  const rlo = String.fromCharCode(0x202e)
  const rli = String.fromCharCode(0x2067)
  const lrm = String.fromCharCode(0x200e)
  const ANY_DIRECTION = new RegExp(`[${String.fromCharCode(0x061c)}${lrm}${String.fromCharCode(0x200f)}${String.fromCharCode(0x202a)}-${rlo}${String.fromCharCode(0x2066)}-${String.fromCharCode(0x2069)}]`)

  it('aucun caractère de direction n’est écrit dans le rapport : ils sont rendus visibles', () => {
    const out = report(
      [
        node('s1', 'source', {
          title: `Fiche${rlo}gpj.exe`,
          content: `https://cible.example/photo${rlo}gpj.exe`,
          sourceType: `type${rli}x`,
          reliability: `A${lrm}`,
          credibility: `2${rlo}`,
          fields: [{ label: t('field.consultedAt'), value: `2026${rli}-12-03` }]
        }),
        node('e1', 'entity', { entityType: 'person', title: `Alice${rlo}evil` }),
        node('e2', 'entity', { entityType: 'person', title: `https://cible.example/${rlo}gpj.exe` })
      ],
      [attach('s1', 'e1'), attach('s1', 'e2')],
      `Tableau${rlo}x`
    )
    expect(ANY_DIRECTION.test(out)).toBe(false)
    const lines = out.split('\n')
    // Texte ordinaire : le code visible remplace le caractère, rien d'autre ne bouge.
    expect(lines).toContain('## Fiche‹U+202E›gpj.exe')
    expect(lines).toContain('- Alice‹U+202E›evil')
    // Adresse : écrite comme du code, le code visible à la place du caractère.
    expect(lines).toContain(`- **${t('report.url')} :** \`https://cible.example/photo‹U+202E›gpj.exe\``)
    expect(lines).toContain('- `https://cible.example/‹U+202E›gpj.exe`')
    expect(out).toContain('**' + t('report.board') + ' :** Tableau‹U+202E›x')
    expectInert(out)
  })
})

describe('lib/sourceReport — adresses', () => {
  it('l’adresse d’une source est écrite comme du code, donc non cliquable', () => {
    const out = report([node('s1', 'source', { title: 'Page', content: '  https://ok.example/page?a=1&b=2  ' })])
    expect(out.split('\n')).toContain(`- **${t('report.url')} :** \`https://ok.example/page?a=1&b=2\``)
  })

  it('un titre qui est une adresse n’est pas un lien cliquable', () => {
    const out = report(
      [node('s1', 'source', { title: 'https://cible.example/profil' }), node('e1', 'entity', { title: 'www.cible.example' })],
      [attach('s1', 'e1')]
    )
    const lines = out.split('\n')
    expect(lines).toContain('## `https://cible.example/profil`')
    expect(lines).toContain('- `www.cible.example`')
  })

  it('adresses sans protocole et adresses e-mail : écrites comme du code', () => {
    const titles = ['//cible.example/x', 'mailto:cible', 'cible@exemple.invalid']
    const items = titles.map((title, i) => node(`e${i}`, 'entity', { entityType: 'person', title }))
    const out = report([node('s1', 'source', { title: 'S' }), ...items], items.map((item) => attach('s1', item.id)))
    const lines = out.split('\n')
    for (const title of titles) expect(lines).toContain(`- \`${title}\``)
  })
})

describe('lib/sourceReport — tableau ordinaire', () => {
  it('le texte reste tel quel', () => {
    const out = report(
      [
        node('s1', 'source', {
          title: 'Registre du commerce',
          reliability: 'A',
          credibility: '1',
          fields: [{ label: t('field.consultedAt'), value: '30/11/2026' }]
        }),
        node('e1', 'entity', { entityType: 'person', title: "Alice O'Brien" })
      ],
      [attach('s1', 'e1')]
    )
    expect(out).toBe(
      [
        `# ${t('report.title')}`,
        '',
        `**${t('report.board')} :** Enquête`,
        `**${t('report.generatedAt')} :** ${formatDateTime(GENERATED_AT)}`,
        '',
        '## Registre du commerce',
        '',
        `- **${t('report.reliability')} :** A / ${t('report.credibility')} 1`,
        `- **${t('report.date')} :** 30/11/2026`,
        '',
        `**${t('report.attachedItems')} :**`,
        "- Alice O'Brien",
        ''
      ].join('\n')
    )
  })
})
