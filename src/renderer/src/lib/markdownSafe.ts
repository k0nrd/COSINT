/**
 * Échappement pour ÉCRIRE un fichier Markdown (v2.0, lots L10 et C16) — pur, testable.
 *
 * À ne pas confondre avec lib/markdown.ts, qui AFFICHE du markdown en HTML dans
 * l'application. Ici, on écrit un fichier `.md` que l'enquêteur ouvrira dans un autre
 * logiciel (Obsidian, Typora, un aperçu de dépôt…). Les valeurs viennent souvent des
 * sites interrogés, donc de la personne visée. Le danger : `![](https://…)` ou
 * `<img src=…>` ferait charger une image distante par le lecteur Markdown, ce qui
 * révèle l'adresse IP de l'enquêteur au serveur de la cible. Un lien actif
 * `[texte](https://…)` invite aussi au clic.
 *
 * - `mdText` : une valeur en texte courant, sur une ligne, sans lien, image ni balise écrits
 *   en Markdown. Limite : une URL nue (`https://…`, `www.…`) ou une adresse e-mail reste un
 *   lien automatique cliquable dans les lecteurs GFM (aucune image n'est chargée). Une URL
 *   s'écrit donc toujours avec `mdUrl`.
 * - `mdCode` : une valeur entre accents graves (rendue telle quelle, jamais interprétée).
 * - `mdUrl` : une URL écrite comme du code, donc non cliquable et jamais chargée.
 *
 * Limite à connaître : ne place pas `mdCode` ni `mdUrl` dans une cellule de TABLEAU
 * (GFM). Le lecteur y coupe la cellule à chaque `|`, même entre accents graves : la
 * suite du contenu sortirait du code et serait lue comme du Markdown actif. `mdText`
 * reste sûr dans un tableau (une `|` y décale les colonnes, sans rien activer).
 *
 * Pour une valeur LIBRE (venue d'un site, d'un fichier importé ou d'un autre poste) :
 * - `mdValue` : `mdUrl` si la valeur contient une adresse (`BARE_LINK_RE`), sinon `mdText` ;
 * - `mdItem` : `mdValue` en tête d'un élément de liste (n'y ouvre aucun bloc) ;
 * - `mdHeading` : `mdValue` dans un titre (un « # » final ne ferme pas le titre).
 * Les trois vont dans des LISTES et des titres, jamais dans un tableau GFM.
 *
 * Utilisé par le rapport des sources (lib/sourceReport.ts, T-0026), le journal des
 * recherches (lib/lookupLogExport.ts, L10) et la liste de résultats (lib/resultListExport.ts,
 * C16).
 */

/**
 * Séparateurs Unicode de ligne (U+2028) et de paragraphe (U+2029), construits par leur
 * code : écrits tels quels dans une expression régulière littérale, ils la couperaient.
 */
const LINE_SEP = String.fromCharCode(0x2028)
const PARAGRAPH_SEP = String.fromCharCode(0x2029)
/** Suites de fins de ligne (y compris les séparateurs Unicode de ligne et de paragraphe). */
const LINE_BREAKS_RE = new RegExp(`[\\r\\n${LINE_SEP}${PARAGRAPH_SEP}]+`, 'g')
/** Fins de ligne et tabulations, remplacées par une espace dans `mdCode`. */
const CODE_BREAKS_RE = new RegExp(`[\\t\\r\\n${LINE_SEP}${PARAGRAPH_SEP}]+`, 'g')
/** Début d'un code que le greffon Dataview exécuterait (`=` : requête, `$=` : JavaScript). */
const INLINE_QUERY_RE = /^\s*\$?=/

/**
 * Caractères de contrôle de direction Unicode, par leur code (écrits tels quels dans le
 * fichier, ils seraient invisibles et agiraient sur le texte voisin) : marque de lettre
 * arabe (U+061C), marques gauche-droite et droite-gauche (U+200E, U+200F), imbrications et
 * forçages (U+202A à U+202E, dont U+202E « droite à gauche forcé »), isolats (U+2066 à U+2069).
 * Un lecteur Markdown les applique, même dans un code en ligne : une adresse piégée
 * s'afficherait à l'envers (`gpj.exe` pour `exe.jpg`).
 */
const DIRECTION_CODES = [
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069
]
const DIRECTION_RE = new RegExp(`[${DIRECTION_CODES.map((code) => String.fromCharCode(code)).join('')}]`, 'g')

/**
 * Remplace chaque caractère de direction par son code visible (`‹U+202E›`) : la valeur
 * s'affiche dans l'ordre où elle est écrite, et l'enquêteur voit que la source en contenait.
 * Rien d'actif en Markdown dans ce remplacement (ni crochet, ni chevron, ni accent grave).
 */
function showDirectionMarks(value: string): string {
  return value.replace(DIRECTION_RE, (mark) => `‹U+${mark.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}›`)
}

/**
 * Texte sur une ligne, sûr à placer dans un paragraphe, un titre, une cellule de
 * tableau, un élément de liste ou le texte d'un lien. Dans cet ordre :
 * 1. la barre oblique inverse est échappée EN PREMIER : sinon `\[x](u)` venu de la cible
 *    deviendrait `\\[x](u)`, une barre littérale suivie d'un lien ACTIF ;
 * 2. `&` devient `&amp;`, puis `<` devient `&lt;` : plus de balise HTML ni de lien
 *    `<https://…>` (l'entité est comprise par tous les lecteurs, `\<` seulement par
 *    les lecteurs CommonMark) ;
 * 3. `[` et `]` sont échappés : cela neutralise `![…](…)`, `[…](…)`, `![…][ref]` et
 *    les définitions `[ref]: url` ;
 * 4. l'accent grave est échappé : sinon il pourrait ouvrir un code en ligne qui se
 *    fermerait DANS la valeur suivante écrite par `mdCode`, et la fin de celle-ci
 *    (une URL venue de la cible) serait lue comme du Markdown actif ;
 * 5. `$` est échappé pour la même raison chez les lecteurs à mathématiques (aperçu de
 *    VS Code…) : un `$…$` est lu avant l'accent grave et avalerait l'ouverture du code ;
 * 6. une suite de `%` (deux ou plus) est échappée : `%%` ouvre un commentaire Obsidian,
 *    qui masque la suite du fichier ;
 * 7. toute suite de retours à la ligne devient une espace : une valeur ne doit pas
 *    pouvoir ouvrir un nouveau bloc (titre, bloc de code, définition de lien) ;
 * 8. un caractère de direction (U+202E…) devient son code visible `‹U+202E›`, fait en
 *    premier : le lecteur ne doit pas retourner le texte qui l'entoure.
 */
export function mdText(value: string): string {
  return showDirectionMarks(value)
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/[[\]]/g, (bracket) => `\\${bracket}`)
    .replace(/`/g, '\\`')
    .replace(/\$/g, () => '\\$')
    .replace(/%{2,}/g, (run) => run.replace(/%/g, '\\%'))
    .replace(LINE_BREAKS_RE, ' ')
}

/**
 * Valeur entre accents graves (« code en ligne ») : le lecteur l'affiche telle quelle,
 * sans lien, image ni balise. Règles CommonMark :
 * - la clôture est plus longue que la plus longue suite d'accents graves du contenu,
 *   sinon le code se fermerait au milieu de la valeur ;
 * - une espace de garde de chaque côté si le contenu commence ou finit par un accent
 *   grave (sinon il prolongerait la clôture), ou s'il commence ET finit par une espace
 *   (le lecteur en retire une de chaque côté) ; le lecteur retire ces espaces de garde.
 * Retours à la ligne et tabulations deviennent une espace. Une valeur vide donne une
 * chaîne vide (deux accents graves seuls s'afficheraient littéralement).
 * Une valeur qui commence par `=` ou `$=` reçoit « · » devant : le greffon Dataview
 * d'Obsidian exécute un tel code comme une requête (ou du JavaScript).
 * Un caractère de direction (U+202E…) devient son code visible `‹U+202E›` : un code en
 * ligne n'empêche pas le lecteur de retourner le texte.
 * Hors tableau seulement (voir l'en-tête du fichier).
 */
export function mdCode(value: string): string {
  const flat = showDirectionMarks(value).replace(CODE_BREAKS_RE, ' ')
  if (flat === '') return ''
  const content = INLINE_QUERY_RE.test(flat) ? `· ${flat}` : flat
  let longest = 0
  for (const run of content.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  const fence = '`'.repeat(longest + 1)
  const needsPadding =
    content.startsWith('`') ||
    content.endsWith('`') ||
    (content.startsWith(' ') && content.endsWith(' ') && /[^ ]/.test(content))
  const inner = needsPadding ? ` ${content} ` : content
  return `${fence}${inner}${fence}`
}

/** URL écrite comme du code (`mdCode`) : non cliquable, jamais chargée par le lecteur. */
export function mdUrl(url: string): string {
  return mdCode(url)
}

/** Adresse web ou e-mail nue : un lecteur la rendrait cliquable, même après `mdText`. */
export const BARE_LINK_RE = /\/\/|www\.|mailto:|xmpp:|\S@\S+\.\S/i

/**
 * Valeur libre (titre, champ, type…) : elle peut venir d'un site interrogé, d'un fichier
 * importé ou d'un autre poste, et n'est jamais écrite telle quelle. Si elle contient une
 * adresse, toute la valeur passe en code, donc non cliquable.
 */
export function mdValue(value: string): string {
  return BARE_LINK_RE.test(value) ? mdUrl(value) : mdText(value)
}

/** `mdValue` en tête d'un élément de liste : elle ne doit pas y ouvrir un bloc (titre,
 *  citation, liste, code ou trait de séparation). */
export function mdItem(value: string): string {
  return mdValue(value)
    .replace(/^\s+/, '')
    .replace(/^([#>+\-*_~=|])/, '\\$1')
    .replace(/^(\d{1,9})([.)])/, '$1\\$2')
}

/** `mdValue` dans un titre : un « # » final serait pris pour la clôture du titre. */
export function mdHeading(value: string): string {
  return mdValue(value).replace(/#\s*$/, '\\#')
}
