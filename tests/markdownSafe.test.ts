/**
 * T-0004 (constat I26) — lib/markdownSafe.ts : échappement des valeurs écrites dans un
 * fichier `.md` ouvert ailleurs que dans COSINT.
 *
 * Le contrat vérifié : une valeur venue de la cible ne peut produire ni image (chargée à
 * l'ouverture, donc fuite de l'adresse IP), ni lien, ni balise HTML, ni nouveau bloc.
 * Le dépôt n'a pas d'analyseur Markdown : les tests vérifient donc la forme de la
 * sortie (crochets et accents graves échappés, aucun `<`, une seule ligne, clôture de
 * code assez longue), en suivant les règles de CommonMark.
 */
import { describe, expect, it } from 'vitest'
import { BARE_LINK_RE, mdCode, mdHeading, mdItem, mdText, mdUrl, mdValue } from '@/lib/markdownSafe'

/** Un `[` précédé d'un nombre PAIR de barres obliques inverses : il reste actif. */
const ACTIVE_OPEN_BRACKET = /(?<!\\)(?:\\\\)*\[/
/** Même chose pour `]`. */
const ACTIVE_CLOSE_BRACKET = /(?<!\\)(?:\\\\)*\]/
/** Même chose pour l'accent grave (ouverture d'un code en ligne). */
const ACTIVE_BACKTICK = /(?<!\\)(?:\\\\)*`/

/** Les caractères de direction Unicode que le fichier doit rendre visibles (par leur code). */
const DIRECTION_CODES = [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]
const DIRECTION_ANY = new RegExp(`[${DIRECTION_CODES.map((code) => String.fromCharCode(code)).join('')}]`)

/** Pièges classiques : image distante, lien, définition de lien, balise, lien automatique. */
const TRAPS = [
  '![x](https://evil.example/p.png)',
  '[x](https://evil.example)',
  '[x]: https://evil.example',
  '<img src="https://evil.example/p.png">',
  '<https://evil.example>',
  '![x][ref]',
  'texte <a href="https://evil.example">ici</a> fin'
]

describe('lib/markdownSafe — mdText', () => {
  it('neutralise images, liens, définitions et balises', () => {
    for (const trap of TRAPS) {
      const out = mdText(trap)
      expect(ACTIVE_OPEN_BRACKET.test(out), out).toBe(false)
      expect(ACTIVE_CLOSE_BRACKET.test(out), out).toBe(false)
      expect(out.includes('<'), out).toBe(false)
    }
    expect(mdText('![x](https://evil.example/p.png)')).toBe('!\\[x\\](https://evil.example/p.png)')
    expect(mdText('<img src="https://evil.example/p.png">')).toBe('&lt;img src="https://evil.example/p.png">')
  })

  it('piège de la barre oblique inverse : `\\[x](u)` et `\\![x](u)` restent inertes', () => {
    for (const trap of ['\\[x](u)', '\\![x](u)', '\\\\[x](u)', 'a\\', '\\']) {
      const out = mdText(trap)
      expect(ACTIVE_OPEN_BRACKET.test(out), out).toBe(false)
      expect(ACTIVE_CLOSE_BRACKET.test(out), out).toBe(false)
    }
    // La barre d'origine est échappée AVANT le crochet : « \\ » + « \[ ».
    expect(mdText('\\[x](u)')).toBe('\\\\\\[x\\](u)')
  })

  it('une valeur ne peut pas ouvrir un nouveau bloc : une seule ligne en sortie', () => {
    const out = mdText('a\n# Titre\n![x](u)')
    expect(out).not.toMatch(/[\r\n]/)
    expect(out).toBe('a # Titre !\\[x\\](u)')
    // Séparateurs Unicode construits par leur code (écrits tels quels, ils couperaient
    // une expression régulière littérale).
    const lineSep = String.fromCharCode(0x2028)
    const paragraphSep = String.fromCharCode(0x2029)
    const multi = mdText('a\r\n\r\n```\r\nb')
    expect(multi).not.toMatch(/[\r\n]/)
    expect(multi.includes(lineSep) || multi.includes(paragraphSep)).toBe(false)
    expect(mdText(`a${lineSep}b${paragraphSep}${lineSep}c`)).toBe('a b c')
  })

  it('échappe & avant < : une entité déjà écrite reste lisible telle quelle', () => {
    expect(mdText('a < b & c')).toBe('a &lt; b &amp; c')
    expect(mdText('&lt;img&gt;')).toBe('&amp;lt;img&amp;gt;')
  })

  it('échappe l’accent grave : la valeur ne peut pas ouvrir un code en ligne', () => {
    // Sans cela, « x` » suivi de mdCode(« `a![](https://…) ») fermerait le code dans
    // l'URL, et la fin de l'URL serait lue comme une image active.
    for (const value of ['x`', '`code`', '``a``', '\\`', 'a\\``b']) {
      const out = mdText(value)
      expect(ACTIVE_BACKTICK.test(out), out).toBe(false)
    }
    expect(mdText('x`')).toBe('x\\`')
  })

  it('échappe $ : les maths ne peuvent pas avaler l’ouverture d’un code voisin', () => {
    // Sinon « $a » suivi de mdCode(« $![](…) ») : le lecteur à maths lit « $a … $ » d'abord,
    // et la fin de la valeur sort du code (image chargée à l'ouverture).
    expect(mdText('$a')).toBe('\\$a')
    expect(mdText('$$x$$')).toBe('\\$\\$x\\$\\$')
    expect(mdText('prix : 5 $')).toBe('prix : 5 \\$')
  })

  it('échappe %% : une valeur ne peut pas ouvrir un commentaire Obsidian', () => {
    expect(mdText('%%')).toBe('\\%\\%')
    expect(mdText('a %%% b')).toBe('a \\%\\%\\% b')
    // Un seul « % » n'ouvre rien : il reste tel quel.
    expect(mdText('50 % et 100%')).toBe('50 % et 100%')
  })

  it('rend visibles les caractères de direction : rien ne retourne le texte voisin', () => {
    // Construits par leur code : écrits tels quels, ils seraient invisibles dans ce fichier.
    const rlo = String.fromCharCode(0x202e)
    expect(mdText(`photo${rlo}gpj.exe`)).toBe('photo‹U+202E›gpj.exe')
    for (const code of DIRECTION_CODES) {
      const out = mdText(`a${String.fromCharCode(code)}b`)
      expect(DIRECTION_ANY.test(out), out).toBe(false)
      expect(out).toBe(`a‹U+${code.toString(16).toUpperCase().padStart(4, '0')}›b`)
    }
    // Plusieurs à la suite, et une valeur sans aucun : intacte.
    expect(mdText(`${rlo}${rlo}`)).toBe('‹U+202E›‹U+202E›')
    expect(mdText('שלום עולם')).toBe('שלום עולם')
  })

  it('laisse intact un texte ordinaire', () => {
    for (const value of ['Alice Dupont, 42 ans', "'Ndrangheta", "O'Brien", 'a=b', '+33 6 12 34 56 78', '']) {
      expect(mdText(value)).toBe(value)
    }
  })
})

describe('lib/markdownSafe — mdCode et mdUrl', () => {
  it('une URL simple donne un code en ligne d’un seul accent grave', () => {
    expect(mdCode('https://ok.example/p?q=1')).toBe('`https://ok.example/p?q=1`')
    expect(mdUrl('https://ok.example/p?q=1')).toBe('`https://ok.example/p?q=1`')
  })

  it('la clôture est plus longue que la plus longue suite d’accents graves', () => {
    expect(mdCode('https://a/`x``y')).toBe('```https://a/`x``y```')
    expect(mdCode('a````b')).toBe('`````a````b`````')
  })

  it('espaces de garde quand le contenu commence ou finit par un accent grave', () => {
    expect(mdCode('`a')).toBe('`` `a ``')
    expect(mdCode('a`')).toBe('`` a` ``')
    expect(mdCode('`')).toBe('`` ` ``')
    // Commence ET finit par une espace : le lecteur en retirerait une de chaque côté.
    expect(mdCode(' a ')).toBe('`  a  `')
    // Que des espaces : le lecteur ne retire rien, pas de garde.
    expect(mdCode('  ')).toBe('`  `')
  })

  it('retours à la ligne et tabulations deviennent une espace', () => {
    expect(mdCode('a\nb\tc')).toBe('`a b c`')
    expect(mdCode('a\r\nb')).toBe('`a b`')
    expect(mdUrl('https://evil.example/\n![x](https://evil.example/p.png)')).not.toMatch(/[\r\n]/)
  })

  it('le contenu piégé reste à l’intérieur de la clôture', () => {
    const values = [
      '![x](https://evil.example/p.png)',
      '<img src="https://evil.example/p.png">',
      '`a![](https://evil.example/p.png)',
      'x``y`z```',
      '``'
    ]
    for (const value of values) {
      const out = mdCode(value)
      const fence = /^`+/.exec(out)?.[0] ?? ''
      let longest = 0
      for (const run of value.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
      expect(fence.length, out).toBe(longest + 1)
      expect(out.endsWith(fence), out).toBe(true)
      // Ni la clôture d'ouverture ni celle de fermeture ne touchent un accent grave du contenu.
      expect(out.charAt(fence.length), out).not.toBe('`')
      expect(out.charAt(out.length - fence.length - 1), out).not.toBe('`')
      // Le contenu est rendu tel quel (espaces de garde retirées par le lecteur).
      const inner = out.slice(fence.length, out.length - fence.length)
      const shown = inner.startsWith(' ') && inner.endsWith(' ') && inner.trim() !== '' ? inner.slice(1, -1) : inner
      expect(shown, out).toBe(value)
    }
  })

  it('un code ne commence jamais comme une requête en ligne (« = » ou « $= », greffon Dataview)', () => {
    expect(mdCode('=1+1')).toBe('`· =1+1`')
    expect(mdCode('$=app.vault.getName()')).toBe('`· $=app.vault.getName()`')
    expect(mdCode('  = x')).toBe('`·   = x`')
    expect(mdUrl('= "x"')).toBe('`· = "x"`')
    // Un « = » ailleurs ne change rien.
    expect(mdCode('a=b')).toBe('`a=b`')
    expect(mdCode('$a')).toBe('`$a`')
  })

  it('un code rend lui aussi visibles les caractères de direction', () => {
    const rlo = String.fromCharCode(0x202e)
    const isolate = String.fromCharCode(0x2067)
    expect(mdCode(`https://cible.example/photo${rlo}gpj.exe`)).toBe('`https://cible.example/photo‹U+202E›gpj.exe`')
    expect(mdUrl(`${isolate}x`)).toBe('`‹U+2067›x`')
    for (const code of DIRECTION_CODES) {
      expect(DIRECTION_ANY.test(mdCode(`a${String.fromCharCode(code)}b`))).toBe(false)
    }
    // Une direction avant « = » ne cache pas la requête en ligne : le code reste inerte.
    expect(mdCode(`${rlo}=1+1`)).toBe('`‹U+202E›=1+1`')
  })

  it('une valeur vide donne une chaîne vide', () => {
    expect(mdCode('')).toBe('')
    expect(mdUrl('')).toBe('')
  })
})

// T-0018 (L10, C16) — helpers déplacés de lib/sourceReport.ts (même code), partagés avec le
// journal des recherches et la liste de résultats.
describe('lib/markdownSafe — mdValue, mdItem, mdHeading (valeurs libres)', () => {
  it('BARE_LINK_RE reconnaît une adresse web ou e-mail nue', () => {
    for (const value of ['https://a.example', 'http://x', '//cdn', 'www.site', 'mailto:x', 'xmpp:a@b', 'alice@example.org']) {
      expect(BARE_LINK_RE.test(value), value).toBe(true)
    }
    for (const value of ['Alice Dupont', '@alice', 'a@b', 'rapport.pdf', '10/12/2026', '']) {
      expect(BARE_LINK_RE.test(value), value).toBe(false)
    }
  })

  it('mdValue : une adresse passe en code (non cliquable), le reste en texte échappé', () => {
    expect(mdValue('alice@example.org')).toBe('`alice@example.org`')
    expect(mdValue('voir https://evil.example/p.png')).toBe('`voir https://evil.example/p.png`')
    expect(mdValue('![x](https://evil.example/p.png)')).toBe('`![x](https://evil.example/p.png)`')
    expect(mdValue('[clic](javascript:alert(1))')).toBe('\\[clic\\](javascript:alert(1))')
    expect(mdValue('Alice <b>')).toBe('Alice &lt;b>')
    expect(mdValue('')).toBe('')
  })

  it('mdItem : une valeur en tête d’élément de liste n’ouvre aucun bloc', () => {
    expect(mdItem('# Faux titre')).toBe('\\# Faux titre')
    expect(mdItem('> citation')).toBe('\\> citation')
    expect(mdItem('- a')).toBe('\\- a')
    expect(mdItem('+ a')).toBe('\\+ a')
    expect(mdItem('* a')).toBe('\\* a')
    expect(mdItem('---')).toBe('\\---')
    expect(mdItem('___')).toBe('\\___')
    expect(mdItem('~~~ code')).toBe('\\~~~ code')
    expect(mdItem('= x')).toBe('\\= x')
    expect(mdItem('| a | b |')).toBe('\\| a | b |')
    expect(mdItem('1. a')).toBe('1\\. a')
    expect(mdItem('12) a')).toBe('12\\) a')
    // Les espaces de tête (bloc de code indenté) sont retirées.
    expect(mdItem('    code')).toBe('code')
    // Une adresse reste en code : elle commence par un accent grave, rien à échapper.
    expect(mdItem('# https://evil.example')).toBe('`# https://evil.example`')
    expect(mdItem('Alice')).toBe('Alice')
  })

  it('mdHeading : un « # » final ne ferme pas le titre', () => {
    expect(mdHeading('fin #')).toBe('fin \\#')
    expect(mdHeading('fin #  ')).toBe('fin \\#')
    expect(mdHeading('C# et F#')).toBe('C# et F\\#')
    expect(mdHeading('alice@example.org')).toBe('`alice@example.org`')
    expect(mdHeading('Alice')).toBe('Alice')
  })
})
