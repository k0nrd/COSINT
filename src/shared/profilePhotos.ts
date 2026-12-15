/**
 * v2.0 — photos de profil trouvées par une recherche (spec D2, décision 8) : règles PURES
 * partagées par le processus principal (téléchargement) et le renderer (décodage).
 *
 * Partage des rôles :
 *  - le MAIN ne télécharge que des OCTETS, avec toutes les gardes (https seul, adresses
 *    publiques seules à chaque saut, ni cookie ni identifiant, taille, durée, nombre et
 *    simultanéité bornés), et ne garde que des images reconnues à leurs octets magiques
 *    (PNG, JPEG, WebP, GIF, AVIF) aux dimensions raisonnables ;
 *  - le RENDERER (sandboxé) décode ces octets (createImageBitmap), recadre, réencode en PNG
 *    ou WebP et range le résultat dans les fichiers du tableau. Il ne reçoit JAMAIS une
 *    adresse à charger : l'adresse ne sert que de clé pour savoir à quelle ligne va quelle
 *    photo.
 *
 * Aucune dépendance Node ni DOM : uniquement des chaînes et des octets.
 */
import type { LookupReport } from './cosintModules'
import { sniffImageMime } from './imageData'
import { cleanPreviewImageUrl, isPlaceholderImageUrl, PREVIEW_FIELD, PREVIEW_LIMITS } from './profilePreview'

export const PHOTO_LIMITS = {
  /** Photos téléchargées au plus par recherche. */
  maxPerRun: 80,
  /**
   * Adresses gardées au plus comme candidates d'une recherche (registre du main). Plus que
   * `maxPerRun` : le main prend ensuite les 80 premières adresses DEMANDÉES par la fenêtre,
   * dans son ordre (confirmés d'abord), au lieu de couper ses candidates de son côté — les
   * deux côtés choisissent ainsi les mêmes photos. 300 = une image par compte gardé
   * (au plus 900 aperçus par recherche, 3 par compte).
   */
  maxCandidates: 300,
  /** Téléchargements simultanés au plus, pour TOUTE l'application. */
  concurrency: 4,
  /** Durée maximale d'un téléchargement, redirections et lecture du corps comprises (ms). */
  timeoutMs: 5000,
  /** Octets lus au plus par photo (la lecture s'arrête à la limite). */
  maxBytes: 512 * 1024,
  /** Redirections suivies au plus (chacune revérifiée). */
  maxRedirects: 3,
  /** Côté (px) de la photo de profil carrée produite. */
  avatarSide: 128,
  /** Bannière produite : au plus 600 × 200 px (recadrage « cover »). */
  bannerMaxWidth: 600,
  bannerMaxHeight: 200,
  /** Rapport largeur / hauteur au-delà duquel l'image est une bannière. */
  bannerRatio: 1.6,
  /** Plus petit côté accepté à la source (px) : en dessous, c'est une icône. */
  minSide: 48,
  /** Plus grand côté et nombre de pixels acceptés à la source (garde « bombe de décompression »). */
  maxSourceSide: 4096,
  maxSourcePixels: 4096 * 4096,
  /** Taille maximale de l'image réencodée (octets). */
  maxOutputBytes: 96 * 1024,
  /** Durée de vie et nombre d'entrées du registre des photos attendues (main). */
  registryTtlMs: 600_000,
  registryMax: 16,
  /** Longueur maximale d'un identifiant de recherche et d'une adresse d'image. */
  runIdMax: 64,
  urlMax: PREVIEW_LIMITS.imageUrl
} as const

/** Formats acceptés (octets magiques) ; tout autre contenu est refusé. */
export type PhotoMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/avif'

export interface PhotoCandidate {
  imageUrl: string
  profileUrl: string
  /** La deuxième vérification a confirmé le compte (téléchargé en premier). */
  confirmed: boolean
}

export interface PhotoRequest {
  runId: string
  imageUrls: string[]
}

/** Photo téléchargée : OCTETS bruts vérifiés (le renderer les décode). */
export interface PhotoBytes {
  /** Adresse demandée (clé de rapprochement avec les lignes, jamais rechargée). */
  imageUrl: string
  mime: PhotoMime
  bytes: Uint8Array
}

export type PhotoFetchError = 'network-off' | 'unknown-run' | 'invalid-request' | 'cancelled'
export type PhotoFetchResult = { ok: true; photos: PhotoBytes[] } | { ok: false; error: PhotoFetchError }

export type PhotoShape = 'avatar' | 'banner'

export interface PhotoPlan {
  shape: PhotoShape
  /** Zone de la source à garder (px, image déjà orientée). */
  crop: { x: number; y: number; width: number; height: number }
  /** Taille de l'image produite (px). */
  width: number
  height: number
}

// ——— Candidats d'une recherche (main) ———

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Photos d'un rapport : résultats `profile_image_url` dont l'adresse passe
 * `cleanPreviewImageUrl` ET commence par `https://` (jamais une image générique de site,
 * `isPlaceholderImageUrl`), sans doublon, comptes confirmés d'abord (ordre du rapport
 * sinon), au plus `maxCandidates` ; le main en télécharge au plus `maxPerRun`, dans
 * l'ordre de la demande de la fenêtre. « Confirmé » = le résultat image
 * ou un autre résultat du même profil (même module, même `url`) porte `verification:
 * "confirmed"`. Le rapport est celui que le main a lu LUI-MÊME : le renderer ne peut
 * jamais ajouter une adresse à cet ensemble.
 */
export function photoCandidates(report: LookupReport | null | undefined): PhotoCandidate[] {
  const byUrl = new Map<string, PhotoCandidate>()
  const outcomes = isRecord(report) && Array.isArray(report.outcomes) ? report.outcomes : []
  for (const outcome of outcomes) {
    if (!isRecord(outcome) || !Array.isArray(outcome.findings)) continue
    const findings = outcome.findings.filter(isRecord)
    const confirmedProfiles = new Set<string>()
    for (const finding of findings) {
      if (finding.verification === 'confirmed' && typeof finding.url === 'string') confirmedProfiles.add(finding.url)
    }
    for (const finding of findings) {
      if (finding.field !== PREVIEW_FIELD.imageUrl) continue
      const imageUrl = cleanPreviewImageUrl(finding.value)
      // https seulement ; jamais une image générique de site (avatar par défaut, invité).
      if (!imageUrl.startsWith('https://') || isPlaceholderImageUrl(imageUrl)) continue
      const profileUrl = typeof finding.url === 'string' ? finding.url : ''
      const confirmed = finding.verification === 'confirmed' || (profileUrl !== '' && confirmedProfiles.has(profileUrl))
      const known = byUrl.get(imageUrl)
      if (known) {
        if (confirmed && !known.confirmed) known.confirmed = true
        continue
      }
      byUrl.set(imageUrl, { imageUrl, profileUrl, confirmed })
    }
  }
  const all = [...byUrl.values()]
  return [...all.filter((c) => c.confirmed), ...all.filter((c) => !c.confirmed)].slice(0, PHOTO_LIMITS.maxCandidates)
}

/** Demande du renderer (donnée non fiable) ; null si sa forme est invalide. */
export function validatePhotoRequest(raw: unknown): PhotoRequest | null {
  if (!isRecord(raw)) return null
  const runId = raw.runId
  // eslint-disable-next-line no-control-regex
  if (typeof runId !== 'string' || runId.length < 1 || runId.length > PHOTO_LIMITS.runIdMax || /[\u0000- \u007f-\u009f]/.test(runId)) {
    return null
  }
  const urls = raw.imageUrls
  if (!Array.isArray(urls) || urls.length > PHOTO_LIMITS.maxPerRun) return null
  const imageUrls: string[] = []
  for (const url of urls) {
    if (typeof url !== 'string' || url.length === 0 || url.length > PHOTO_LIMITS.urlMax) return null
    imageUrls.push(url)
  }
  return { runId, imageUrls }
}

// ——— Contenu : octets magiques et dimensions ———

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at < 0 || at + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false
  return true
}
const be16 = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1]
const le16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8)
const be32 = (b: Uint8Array, at: number): number => ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3])
const le24 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)

/** AVIF : boîte `ftyp` (marque principale ou compatible `avif`/`avis`). */
function isAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || !ascii(bytes, 4, 'ftyp')) return false
  const size = be32(bytes, 0)
  const end = Math.min(bytes.length, size >= 16 && size <= 4096 ? size : 0)
  if (end < 16) return false
  for (let at = 8; at + 4 <= end; at += 4) {
    if (at === 12) continue // version mineure
    if (ascii(bytes, at, 'avif') || ascii(bytes, at, 'avis')) return true
  }
  return false
}

/** Type réel d'une photo d'après ses octets magiques (PNG, JPEG, WebP, GIF, AVIF), ou null. */
export function sniffPhotoMime(bytes: Uint8Array): PhotoMime | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null
  const sniffed = sniffImageMime(bytes)
  if (sniffed === 'image/png' || sniffed === 'image/jpeg' || sniffed === 'image/webp' || sniffed === 'image/gif') {
    return sniffed
  }
  return isAvif(bytes) ? 'image/avif' : null
}

function pngDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null
  return { width: be32(b, 16), height: be32(b, 20) }
}

/** Marqueurs SOF (début de trame) : C0–CF sauf C4 (DHT), C8 (JPG) et CC (DAC). */
function isSofMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
}

function jpegDimensions(b: Uint8Array): { width: number; height: number } | null {
  let i = 2
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null
    // Octets de remplissage 0xFF avant un marqueur.
    while (i + 1 < b.length && b[i + 1] === 0xff) i++
    if (i + 3 >= b.length) return null
    const marker = b[i + 1]
    // Marqueurs autonomes (sans longueur).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2
      continue
    }
    // Fin d'image ou début des données avant toute trame : pas de dimensions.
    if (marker === 0xd9 || marker === 0xda) return null
    const length = be16(b, i + 2)
    if (length < 2) return null
    if (isSofMarker(marker)) {
      if (i + 8 >= b.length) return null
      return { height: be16(b, i + 5), width: be16(b, i + 7) }
    }
    i += 2 + length
  }
  return null
}

/**
 * GIF : écran logique ET premier cadre (Chromium agrandit l'image au premier cadre s'il
 * déborde de l'écran logique) — la borne retenue est le maximum des deux.
 */
function gifDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 13) return null
  let width = le16(b, 6)
  let height = le16(b, 8)
  let i = 13
  const flags = b[10]
  if (flags & 0x80) i += 3 * (1 << ((flags & 0x07) + 1))
  while (i < b.length) {
    const block = b[i]
    if (block === 0x2c) {
      if (i + 9 > b.length) return null
      width = Math.max(width, le16(b, i + 1) + le16(b, i + 5))
      height = Math.max(height, le16(b, i + 3) + le16(b, i + 7))
      return { width, height }
    }
    if (block !== 0x21 || i + 2 >= b.length) return null
    // Extension : étiquette puis sous-blocs jusqu'au bloc vide.
    i += 2
    while (i < b.length && b[i] !== 0) i += b[i] + 1
    i++
  }
  return null
}

function webpDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null
  if (ascii(b, 12, 'VP8 ')) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null
    return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff }
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (ascii(b, 12, 'VP8X')) return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 }
  return null
}

/** Boîtes ISO-BMFF d'un intervalle [start, end) : type, début du contenu, fin. */
function boxes(b: Uint8Array, start: number, end: number): Array<{ type: string; body: number; end: number }> {
  const out: Array<{ type: string; body: number; end: number }> = []
  let at = start
  while (at + 8 <= end && out.length < 1024) {
    let size = be32(b, at)
    let header = 8
    if (size === 1) {
      if (at + 16 > end || be32(b, at + 8) !== 0) return out
      size = be32(b, at + 12)
      header = 16
    } else if (size === 0) {
      size = end - at
    }
    if (size < header || at + size > end) return out
    out.push({ type: String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]), body: at + header, end: at + size })
    at += size
  }
  return out
}

/**
 * AVIF : plus grandes dimensions annoncées par les propriétés `ispe` (meta → iprp → ipco).
 * Toute image d'un fichier HEIF (grille comprise) en porte une : le maximum majore donc
 * la taille décodée.
 */
function avifDimensions(b: Uint8Array): { width: number; height: number } | null {
  const meta = boxes(b, 0, b.length).find((box) => box.type === 'meta')
  if (!meta) return null
  const iprp = boxes(b, meta.body + 4, meta.end).find((box) => box.type === 'iprp')
  if (!iprp) return null
  const ipco = boxes(b, iprp.body, iprp.end).find((box) => box.type === 'ipco')
  if (!ipco) return null
  let width = 0
  let height = 0
  for (const box of boxes(b, ipco.body, ipco.end)) {
    if (box.type !== 'ispe' || box.body + 12 > box.end) continue
    width = Math.max(width, be32(b, box.body + 4))
    height = Math.max(height, be32(b, box.body + 8))
  }
  return width > 0 && height > 0 ? { width, height } : null
}

/** Dimensions annoncées par l'en-tête d'une photo (avant décodage), ou null si illisibles. */
export function photoDimensions(bytes: Uint8Array, mime: PhotoMime): { width: number; height: number } | null {
  if (!(bytes instanceof Uint8Array)) return null
  switch (mime) {
    case 'image/png':
      return pngDimensions(bytes)
    case 'image/jpeg':
      return jpegDimensions(bytes)
    case 'image/gif':
      return gifDimensions(bytes)
    case 'image/webp':
      return webpDimensions(bytes)
    case 'image/avif':
      return avifDimensions(bytes)
    default:
      return null
  }
}

/** true si des dimensions sont décodables sans risque et dignes d'une photo de profil. */
export function photoSizeAcceptable(dims: { width: number; height: number } | null): boolean {
  if (!dims) return false
  const { width, height } = dims
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false
  if (Math.min(width, height) < PHOTO_LIMITS.minSide) return false
  if (Math.max(width, height) > PHOTO_LIMITS.maxSourceSide) return false
  return width * height <= PHOTO_LIMITS.maxSourcePixels
}

/**
 * Contrôle complet d'octets reçus (main au téléchargement, renderer à la réception) : taille,
 * type reconnu aux octets magiques, dimensions lisibles et raisonnables. Renvoie le type réel.
 */
export function checkPhotoBytes(bytes: unknown): PhotoMime | null {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > PHOTO_LIMITS.maxBytes) return null
  const mime = sniffPhotoMime(bytes)
  if (!mime) return null
  return photoSizeAcceptable(photoDimensions(bytes, mime)) ? mime : null
}

// ——— Mise en forme (renderer) ———

/**
 * Recadrage et taille de sortie, d'après les dimensions de l'image DÉCODÉE et orientée :
 *  - plus petit côté < minSide → null (icône, pas une photo) ;
 *  - rapport > 1,6 → bannière : largeur min(600, l), hauteur au plus 200 — au-delà, la
 *    source est recadrée au centre en hauteur (« cover ») ;
 *  - sinon → photo de profil : carré central de côté min(l, h), réduit à 128 px (jamais
 *    agrandi).
 */
export function planPhoto(width: number, height: number): PhotoPlan | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  const w = Math.floor(width)
  const h = Math.floor(height)
  if (Math.min(w, h) < PHOTO_LIMITS.minSide) return null
  if (w / h > PHOTO_LIMITS.bannerRatio) {
    const outWidth = Math.min(PHOTO_LIMITS.bannerMaxWidth, w)
    const scale = outWidth / w
    const fullHeight = Math.round(h * scale)
    if (fullHeight <= PHOTO_LIMITS.bannerMaxHeight) {
      return { shape: 'banner', crop: { x: 0, y: 0, width: w, height: h }, width: outWidth, height: Math.max(1, fullHeight) }
    }
    const cropHeight = Math.min(h, Math.round(PHOTO_LIMITS.bannerMaxHeight / scale))
    return {
      shape: 'banner',
      crop: { x: 0, y: Math.floor((h - cropHeight) / 2), width: w, height: cropHeight },
      width: outWidth,
      height: PHOTO_LIMITS.bannerMaxHeight
    }
  }
  const side = Math.min(w, h)
  const out = Math.min(PHOTO_LIMITS.avatarSide, side)
  return {
    shape: 'avatar',
    crop: { x: Math.floor((w - side) / 2), y: Math.floor((h - side) / 2), width: side, height: side },
    width: out,
    height: out
  }
}
