/**
 * v2.0 — aperçu des profils trouvés (outils de pseudonyme) : noms de champs, plafonds et
 * nettoyage PARTAGÉS entre le renderer (graphe, liste de résultats, parseur Maigret) et
 * le processus principal (candidats photo).
 *
 * Le module Python `username_sites` applique les MÊMES règles (`clean_text`,
 * `clean_image_url`) ; les deux suites de tests vérifient les mêmes vecteurs
 * (tests/profilePreview.test.ts et cosint/modules/username_sites/tests).
 *
 * Toute valeur vient d'une page distante : elle est traitée comme NON FIABLE. Le texte
 * nettoyé est affiché comme texte (jamais comme HTML) ; l'adresse d'image n'est qu'une
 * candidate — le processus principal la revérifie (https seul, adresses publiques) avant
 * tout téléchargement.
 *
 * Module PUR (ni DOM, ni Node, ni Electron) → testable sous Node.
 */

/** Noms des champs de finding qui portent l'aperçu (contrat Python ⇄ TS, même `site`/`url` que le hit). */
export const PREVIEW_FIELD = {
  displayName: 'profile_display_name',
  bio: 'profile_bio',
  imageUrl: 'profile_image_url',
  category: 'site_category'
} as const

/** Plafonds (points de code pour le texte, caractères pour l'adresse d'image). */
export const PREVIEW_LIMITS = { name: 80, bio: 300, imageUrl: 500, handle: 64, category: 32, summary: 300 } as const

/** Entités nommées décodées (les seules : le reste du texte est laissé tel quel). */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

/** Entité nommée de la liste, numérique décimale ou hexadécimale (point-virgule obligatoire). */
const ENTITY_RE = /&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g
/** Balise (bornée : 500 caractères entre les chevrons au plus). */
const TAG_RE = /<[^<>]{0,500}>/g
/** Caractères de contrôle qui sont des espaces : remplacés par une espace avant le tri. */
const CONTROL_SPACE_RE = /[\t\n\v\f\r\u0085]/g
/** Contrôles, formats (bidi, largeur nulle), substituts isolés, usage privé, non assignés. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu
const SPACES_RE = /\s+/gu

function decodeCodePoint(digits: string, radix: number): string {
  const code = Number.parseInt(digits, radix)
  // Point de code invalide (0, substitut, hors Unicode) : retiré.
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ''
  return String.fromCodePoint(code)
}

/** Décodage en UNE passe (« &amp;lt; » donne « &lt; », pas « < »). */
function decodeEntities(text: string): string {
  return text.replace(ENTITY_RE, (_match, named?: string, decimal?: string, hex?: string) => {
    if (named !== undefined) return NAMED_ENTITIES[named] ?? ''
    if (decimal !== undefined) return decodeCodePoint(decimal, 10)
    if (hex !== undefined) return decodeCodePoint(hex, 16)
    return ''
  })
}

/**
 * Texte d'aperçu nettoyé ; '' quand il est inexploitable. Étapes, dans l'ordre :
 * chaîne seulement → décodage de &amp; &lt; &gt; &quot; &#39; &apos; &nbsp; et des entités
 * numériques → toute balise <…> (≤ 500 caractères) remplacée par une espace → retrait des
 * \p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn} (bidi U+202A–202E, U+2066–2069 et largeur nulle compris ;
 * tabulation, saut de ligne et autres contrôles d'espacement deviennent une espace) → NFC
 * → espaces fusionnées → trim → au-delà de `max` points de code : les `max - 1` premiers,
 * trimEnd, puis « … ».
 */
export function cleanPreviewText(raw: unknown, max: number): string {
  if (typeof raw !== 'string' || !Number.isFinite(max) || max < 1) return ''
  let text = decodeEntities(raw)
  text = text.replace(TAG_RE, ' ')
  text = text.replace(CONTROL_SPACE_RE, ' ').replace(INVISIBLE_RE, '')
  text = text.normalize('NFC').replace(SPACES_RE, ' ').trim()
  const codePoints = Array.from(text)
  if (codePoints.length <= max) return text
  return `${codePoints.slice(0, Math.floor(max) - 1).join('').trimEnd()}…`
}

/** Espace, contrôle ou format (bidi, largeur nulle) : interdit dans une adresse ou un pseudo. */
const URL_FORBIDDEN_CHAR_RE = /[\s\p{Cc}\p{Cf}]/u
/** Schéma http(s) en minuscules suivi d'une autorité non vide (« https:///x » est refusé). */
const HTTP_PREFIX_RE = /^https?:\/\/[^/?#]/
/** Partie « autorité » (avant le premier / ? #) qui contient un @ : identifiants, même vides. */
const AUTHORITY_AT_RE = /^https?:\/\/[^/?#]*@/

/**
 * Adresse d'image d'aperçu ; '' sauf si : chaîne ; « //x » devient « https://x » ;
 * commence par http:// ou https:// (minuscules) suivi d'une autorité non vide ; aucune
 * espace, aucun caractère de contrôle ou de format, aucune barre oblique inverse ;
 * ≤ 500 caractères ; `new URL()` l'accepte ; ni identifiant ni mot de passe (aucun @ dans
 * l'autorité) ; nom d'hôte non vide ; port vide (port par défaut seulement).
 * Renvoie la chaîne telle quelle (après l'ajout éventuel de « https: »).
 */
export function cleanPreviewImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const value = raw.startsWith('//') ? `https:${raw}` : raw
  if (!HTTP_PREFIX_RE.test(value)) return ''
  if (value.length > PREVIEW_LIMITS.imageUrl) return ''
  // Barre oblique inverse : `new URL` la lit comme « / » (hôte déplacé) — refusée.
  if (URL_FORBIDDEN_CHAR_RE.test(value) || value.includes('\\')) return ''
  if (AUTHORITY_AT_RE.test(value)) return ''
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  if (url.username !== '' || url.password !== '') return ''
  if (url.hostname === '') return ''
  if (url.port !== '') return ''
  return value
}

/**
 * Images génériques qu'un site montre À LA PLACE d'une photo (avatar par défaut, invité,
 * « pas d'avatar ») : ce n'est pas la photo d'une personne, elle n'est ni demandée ni
 * montrée. Liste volontairement COURTE (un motif de trop retirerait de vraies photos),
 * testée par tests/integrationFixes.test.ts ; lue sur le CHEMIN de l'adresse, en minuscules :
 *  - « default_profile », « default-avatar », « defaultuser » (X/Twitter :
 *    …/default_profile_images/default_profile.png) ;
 *  - un fichier nommé « guest » (Pastebin : …/themes/pastebin/img/guest.png) ;
 *  - « noavatar », « no-avatar », « no_avatar » ;
 *  - « blank-profile », « blank_avatar », « blankuser » ;
 *  - « placeholder ».
 */
const PLACEHOLDER_IMAGE_PATTERNS: readonly RegExp[] = [
  /default[_-]?(profile|avatar|user)/,
  /\/guest\.(png|jpe?g|gif|webp|svg)$/,
  /no[_-]?avatar/,
  /blank[_-]?(profile|avatar|user)/,
  /placeholder/
]

/**
 * v2.0 — true si l'adresse désigne une image générique de site (voir la liste ci-dessus).
 * Filtre COMMUN au parseur Maigret, au graphe des résultats et aux candidats photo du
 * processus principal : une telle image ne devient jamais un aperçu ni un téléchargement.
 */
export function isPlaceholderImageUrl(url: string): boolean {
  let path: string
  try {
    path = new URL(url).pathname.toLowerCase()
  } catch {
    return false
  }
  return PLACEHOLDER_IMAGE_PATTERNS.some((pattern) => pattern.test(path))
}

const CATEGORY_RE = /^[a-z][a-z0-9 _-]{0,31}$/

/** Clé de catégorie WhatsMyName (« social », « coding »…) ; '' si elle ne suit pas /^[a-z][a-z0-9 _-]{0,31}$/. */
export function cleanCategoryKey(raw: unknown): string {
  return typeof raw === 'string' && CATEGORY_RE.test(raw) ? raw : ''
}

/** Pseudo recherché : un « @ » de tête retiré ; 1 à 64 points de code, sans espace ni contrôle ; sinon ''. */
export function cleanHandle(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const handle = raw.startsWith('@') ? raw.slice(1) : raw
  if (handle === '' || URL_FORBIDDEN_CHAR_RE.test(handle)) return ''
  return Array.from(handle).length <= PREVIEW_LIMITS.handle ? handle : ''
}
