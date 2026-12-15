/**
 * v2.0 (lot L4, constat I10) — rapport d'erreur commun au processus principal et au renderer.
 *
 * Module PUR : aucun import de Node, d'Electron ni du DOM. Le renderer s'en sert avant
 * d'envoyer une erreur au journal (et pour « Copier le détail »), le processus principal
 * le réapplique avec les vrais chemins avant d'écrire sur le disque.
 *
 * Règle de vie privée : un rapport ne contient que le message technique et la pile, et
 * JAMAIS de donnée de tableau ni le nom de l'enquêteur. D'où, dans `scrubErrorText` :
 *  - les chemins de l'application deviennent `<app>`, le dossier de l'utilisateur `<user>`,
 *    les autres chemins absolus (autre disque, partage réseau, `/mnt`, `/Volumes`…) `<path>` ;
 *  - toute chaîne entre guillemets (« … », "…", '…', `…`) est masquée, y compris un nom de
 *    propriété (`reading 'title'`) : il peut venir du tableau, la pile suffit à situer l'erreur.
 *    Une citation va jusqu'au DERNIER guillemet fermant de sa ligne, ou jusqu'à la ligne
 *    suivante qui en a un (valeur contenant le même guillemet, valeur sur plusieurs lignes) ;
 *  - adresses e-mail et URL non locales deviennent `<email>` et `<url>` ; le nom d'hôte d'une
 *    erreur réseau (`ENOTFOUND site.fr`) `<host>` ; une adresse IPv4 non locale `<ip>` ;
 *  - on masque AVANT de tronquer : une coupure au milieu d'une chaîne citée enlèverait le
 *    guillemet fermant, et la fin de la chaîne passerait en clair.
 * La fonction est idempotente (l'appliquer deux fois ne change plus rien).
 */

export const ERROR_KINDS = ['error', 'unhandledrejection', 'boundary'] as const
export type RendererErrorKind = (typeof ERROR_KINDS)[number]

export const ERROR_SCOPES = ['root', 'modal', 'viewer', 'node', 'window'] as const
export type ErrorScope = (typeof ERROR_SCOPES)[number]

/** Charge du canal `app:log-renderer-error` (renderer → processus principal). */
export interface RendererErrorReport {
  kind: RendererErrorKind
  scope: ErrorScope
  message: string
  stack: string
}

/** Entrée brute coupée à cette longueur avant tout traitement (borne le coût). */
export const MAX_RAW_ERROR_TEXT = 16_000
/** Longueur maximale du message après masquage. */
export const MAX_ERROR_MESSAGE = 500
/** Longueur maximale du message et de la pile réunis, après masquage. */
export const MAX_ERROR_TOTAL = 2_000

/** Chemins connus de l'appelant : `app` → `<app>`, `user` → `<user>`. */
export interface KnownPaths {
  app?: readonly string[]
  user?: readonly string[]
}

// ——— Valeur levée → texte ———

function ownString(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_RAW_ERROR_TEXT) : ''
}

function typeTag(value: unknown): string {
  try {
    return Object.prototype.toString.call(value)
  } catch {
    return '[object Unknown]'
  }
}

/**
 * Message et pile d'une valeur levée ou rejetée. Une valeur qui n'est ni une `Error` ni une
 * chaîne n'est JAMAIS sérialisée (`JSON.stringify`, `String(objet)`) : une promesse rejetée
 * avec un objet du tableau finirait dans le journal. Seul son type est gardé.
 */
export function describeThrown(value: unknown): { message: string; stack: string } {
  try {
    if (typeof value === 'string') return { message: value.slice(0, MAX_RAW_ERROR_TEXT), stack: '' }
    if (value instanceof Error || typeTag(value) === '[object Error]') {
      const error = value as { name?: unknown; message?: unknown; stack?: unknown }
      const name = ownString(error.name)
      const message = ownString(error.message)
      return {
        message: name && message ? `${name}: ${message}` : name || message || typeTag(value),
        stack: ownString(error.stack)
      }
    }
    return { message: `Non-Error value: ${typeTag(value)}`, stack: '' }
  } catch {
    return { message: 'Unreadable thrown value', stack: '' }
  }
}

// ——— Chemins ———

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Motif d'un chemin : `\` et `/` interchangeables (la casse est ignorée par le drapeau `i`). */
function pathPattern(path: string): string {
  return [...path].map((char) => (char === '\\' || char === '/' ? '[\\\\/]' : escapeRegExp(char))).join('')
}

/** Formes d'un chemin connu : telle quelle, avec `/`, en URL (`encodeURI`), et décodée si c'est une URL. */
function pathVariants(raw: string): string[] {
  const trimmed = raw.trim().replace(/[\\/]+$/, '')
  // Un chemin trop court (`/`, `C:`) masquerait n'importe quoi.
  if (trimmed.length < 3 || /^[a-z]:$/i.test(trimmed)) return []
  const variants = new Set<string>([trimmed])
  const slashed = trimmed.replace(/\\/g, '/')
  variants.add(slashed)
  try {
    variants.add(encodeURI(slashed))
  } catch {
    // chaîne mal formée : la forme brute suffit
  }
  if (/^file:\/\//i.test(slashed)) {
    try {
      // file:///C:/x → C:/x (Windows) ; file:///home/x → /home/x (Linux, macOS).
      const decoded = decodeURI(slashed.replace(/^file:\/\//i, '').replace(/^\/(?=[a-z]:)/i, ''))
      if (decoded.length >= 3) variants.add(decoded)
    } catch {
      // URL mal encodée : les autres formes suffisent
    }
  }
  return [...variants]
}

function replaceKnownPaths(text: string, known: KnownPaths): string {
  const entries: Array<{ pattern: string; length: number; label: string }> = []
  for (const [list, label] of [
    [known.app ?? [], '<app>'],
    [known.user ?? [], '<user>']
  ] as const) {
    for (const path of list) {
      if (typeof path !== 'string') continue
      for (const variant of pathVariants(path)) entries.push({ pattern: pathPattern(variant), length: variant.length, label })
    }
  }
  // Le plus long d'abord : l'application est souvent installée SOUS le dossier de l'utilisateur.
  entries.sort((a, b) => b.length - a.length)
  let out = text
  for (const entry of entries) {
    out = out.replace(new RegExp(`${entry.pattern}(?![\\p{L}\\p{N}_])`, 'giu'), entry.label)
  }
  return out
}

/**
 * Dossier de l'utilisateur quand il n'est pas connu (le renderer est en bac à sable). Sous
 * Windows, le nom peut contenir des espaces : il s'arrête au séparateur suivant (ou à un
 * caractère interdit dans un nom de fichier), pas à la première espace.
 */
const WINDOWS_USER = /\b[a-z]:[\\/]+users[\\/]+[^\\/\n"<>|?*:]+/giu
/** `/home/<nom>`, `/Users/<nom>` (macOS) et les disques amovibles Linux (`/media/<nom>`, `/run/media/<nom>`). */
const UNIX_USER = /\/(?:home|Users|run\/media|media)\/[^\\/\n"<>|?*:]+/gu
/** Autre chemin absolu Windows (autre disque, dossier d'enquête…) : `<path>`. */
const WINDOWS_PATH = /\b[a-z]:[\\/][^\n"<>|?*:]*/giu
const UNC_PATH = /(?<![\\\p{L}\p{N}])\\\\[\p{L}\p{N}._-]+\\[^\n"<>|?*:]*/gu
const UNC_LONG_PATH = /\\\\\?\\UNC\\[^\n"<>|?*:]*/giu
/** `file://serveur/partage/…` (partage réseau en URL ; `file:///` est un chemin local, traité plus haut). */
const FILE_HOST_URL = /\bfile:\/\/(?!\/)[^\n"<>|?*]*/giu
/**
 * Autre chemin absolu Unix d'au moins deux segments (`/mnt/…`, `/Volumes/…`) : `<path>`. Le
 * regard arrière écarte la suite d'un chemin déjà masqué (`<app>/out/…`), les URL (`://`,
 * `localhost:5173/src`) et les fractions (`29/11`).
 */
const UNIX_PATH = /(?<![\p{L}\p{N}_.~:/<>\\-])\/[\p{L}\p{N}_.~-]+\/[^\n"<>|?*:)]*/gu

// ——— Réseau ———

/** Nom d'hôte cité par une erreur réseau de Node ou de COSINT (« getaddrinfo ENOTFOUND site.fr »). */
// Le regard avant borne le code (sans lui, « EPHOTOFORBIDDEN <host> » redeviendrait
// « EPHOTOFORBIDDE<host> <host> » au second passage).
const HOST_AFTER_CODE =
  /\b((?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPHOTO[A-Z_]+)(?![A-Za-z0-9_])|Host:|DNS:)(\s*)[^\s,;)'"<>]+/gu
/** Adresse IPv4 (sauf 127.x et 0.0.0.0, utiles en développement). */
const IPV4 = /(?<![\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{N}]|\.\p{N})/gu

// ——— Chaînes citées ———

/** Guillemets ouvrants → fermetures possibles. L'apostrophe a sa propre règle. */
const QUOTE_PAIRS: Record<string, string> = {
  '"': '"',
  '`': '`',
  '«': '»',
  '“': '”',
  '‘': '’',
  '„': '“”'
}

/** Une apostrophe n'ouvre une citation qu'en début de mot (« d'ouvrir » n'en est pas une). */
const APOSTROPHE_OPENS_AFTER = /[\s([{:=,]/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

const APOSTROPHE = "'"

/** `text[j]` ferme-t-il une citation ouverte par `opener` ? « 'O'Brien' » : une apostrophe suivie d'une lettre ne ferme pas. */
function closesAt(text: string, j: number, opener: string, closers: string): boolean {
  if (!closers.includes(text[j])) return false
  return !(opener === APOSTROPHE && j + 1 < text.length && LETTER_OR_DIGIT.test(text[j + 1]))
}

/**
 * Fermeture d'une citation ouverte en `i` : la DERNIÈRE de sa ligne (une valeur peut contenir
 * le même guillemet : « "Jean "le Rouge" Dupont" », le contexte JSON d'une erreur V8) ; à
 * défaut, la dernière de la première ligne suivante qui en contient une (valeur sur plusieurs
 * lignes : « reading 'Jean\nDupont' »). -1 si aucune.
 */
function findCloser(text: string, i: number, opener: string, closers: string): number {
  let lineStart = i + 1
  for (;;) {
    const newline = text.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? text.length : newline
    for (let j = lineEnd - 1; j >= lineStart; j--) if (closesAt(text, j, opener, closers)) return j
    if (newline === -1) return -1
    lineStart = newline + 1
  }
}

/**
 * Masque le contenu de chaque chaîne citée (`"…"`), sauts de ligne gardés. Un guillemet
 * ouvrant sans aucune fermeture masque la fin de SA ligne. Masquer un peu trop est sans
 * danger (« 'a' is not 'b' » devient « '…' ») ; laisser passer ne l'est pas. Ne rallonge jamais
 * le texte (une paire vide reste vide), ce qui garde `scrubErrorText` idempotente après la
 * troncature. Temps linéaire : la dernière fermeture possible de chaque guillemet est notée
 * une fois, et un guillemet sans fermeture plus loin ne déclenche aucune recherche.
 */
function maskQuoted(text: string): string {
  const lastCloser = new Map<string, number>()
  const lastFor = (opener: string, closers: string): number => {
    let last = lastCloser.get(opener)
    if (last === undefined) {
      last = -1
      for (let j = text.length - 1; j >= 0; j--) {
        if (closesAt(text, j, opener, closers)) {
          last = j
          break
        }
      }
      lastCloser.set(opener, last)
    }
    return last
  }
  let out = ''
  let i = 0
  while (i < text.length) {
    const char = text[i]
    let closers: string | null = null
    if (Object.hasOwn(QUOTE_PAIRS, char)) closers = QUOTE_PAIRS[char]
    else if (char === APOSTROPHE && (i === 0 || APOSTROPHE_OPENS_AFTER.test(text[i - 1]))) closers = APOSTROPHE
    if (closers === null) {
      out += char
      i++
      continue
    }
    const end = lastFor(char, closers) > i ? findCloser(text, i, char, closers) : -1
    if (end === -1) {
      const newline = text.indexOf('\n', i)
      const stop = newline === -1 ? text.length : newline
      out += char + (stop > i + 1 ? '…' : '')
      i = stop
      continue
    }
    const span = text.slice(i + 1, end)
    out += char + span.split('\n').map((part) => (part ? '…' : '')).join('\n') + text[end]
    i = end + 1
  }
  return out
}

// ——— Adresses ———

// L'apostrophe ne termine pas une URL (« /u/O'Brien ») : les URL citées sont déjà masquées.
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"<>`«»“”)\]]+/giu
const LOCAL_URL = /^[a-z]+:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i
// La lookbehind fait démarrer la recherche en début de mot seulement : sans elle, une longue
// suite de lettres sans « @ » coûterait un temps quadratique (16 000 caractères ≈ 1 s).
const EMAIL_RE = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu

// ——— Troncature ———

/** Coupe à `max` caractères au plus, de préférence sur une fin de ligne, avec un `…` final. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const room = Math.max(0, max - 2)
  let head = text.slice(0, room)
  // Ne pas couper une paire de substitution UTF-16 en deux.
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1)
  const newline = head.lastIndexOf('\n')
  if (newline > 0 && newline >= room / 2) return `${head.slice(0, newline)}\n…`
  return `${head}…`
}

/**
 * Texte d'erreur sans donnée personnelle, d'au plus `max` caractères. Ordre : coupe brute
 * (16 000), chemins connus, chemins génériques, chaînes citées, e-mails et URL, troncature,
 * puis de nouveau les chaînes citées (une coupure ne doit rien laisser passer).
 */
export function scrubErrorText(text: string, known: KnownPaths = {}, max: number = MAX_ERROR_TOTAL): string {
  let out = String(text).slice(0, MAX_RAW_ERROR_TEXT).replace(/\r\n?/g, '\n')
  out = replaceKnownPaths(out, known)
  out = out
    .replace(WINDOWS_USER, '<user>')
    .replace(UNIX_USER, '<user>')
    .replace(WINDOWS_PATH, '<path>')
    .replace(UNC_LONG_PATH, '<path>')
    .replace(UNC_PATH, '<path>')
    .replace(FILE_HOST_URL, '<path>')
    .replace(UNIX_PATH, '<path>')
    .replace(HOST_AFTER_CODE, '$1$2<host>')
    .replace(IPV4, (ip) => (/^(?:127\.|0\.0\.0\.0$)/.test(ip) ? ip : '<ip>'))
  out = maskQuoted(out)
  out = out.replace(URL_RE, (url) => (LOCAL_URL.test(url) ? url : '<url>')).replace(EMAIL_RE, '<email>')
  return maskQuoted(truncate(out, max))
}

/** Message (500 caractères au plus) et pile (le reste des 2 000), masqués. Idempotente. */
export function scrubReport(raw: { message: string; stack: string }, known: KnownPaths = {}): { message: string; stack: string } {
  const message = scrubErrorText(raw.message, known, MAX_ERROR_MESSAGE)
  const stack = scrubErrorText(raw.stack, known, Math.max(0, MAX_ERROR_TOTAL - message.length))
  return { message, stack }
}

// ——— Charge reçue du renderer ———

/**
 * Vérification « type et longueur » faite par le processus principal sur la charge du canal
 * `app:log-renderer-error` : `null` si ce n'est pas un objet ou si `message` n'est pas une
 * chaîne ; `kind` et `scope` ramenés à une valeur connue ; aucun autre champ gardé.
 */
export function sanitizeRendererReport(payload: unknown): RendererErrorReport | null {
  try {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
    const value = payload as Record<string, unknown>
    if (typeof value.message !== 'string') return null
    const kind = (ERROR_KINDS as readonly unknown[]).includes(value.kind) ? (value.kind as RendererErrorKind) : 'error'
    const scope = (ERROR_SCOPES as readonly unknown[]).includes(value.scope) ? (value.scope as ErrorScope) : 'window'
    return {
      kind,
      scope,
      message: value.message.slice(0, MAX_RAW_ERROR_TEXT),
      stack: typeof value.stack === 'string' ? value.stack.slice(0, MAX_RAW_ERROR_TEXT) : ''
    }
  } catch {
    return null
  }
}
