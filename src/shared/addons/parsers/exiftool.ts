// v2.0 — Analyseur de sortie de l'add-on « exiftool ».
//
// Entrée : stdout de `exiftool -j -G1 -a -n -api geolocation=1 … -- <input.ext>`,
// c.-à-d. un tableau JSON d'UN objet dont les clés sont « Groupe:Tag »
// (ex. « IFD0:Make », « GPS:GPSLatitude », « Composite:GPSLatitude »,
// « XMP-dc:Creator », « ExifTool:GeolocationCity »). Avec -n, les nombres sont bruts
// (coordonnées en degrés décimaux, Composite signé, groupe GPS non signé + Ref).
//
// Sorties :
//  - entités : `location` (« lat, lon », lien OpenStreetMap en source), `location`
//    (ville la plus proche, base hors ligne d'ExifTool), `country`, `full_name`
//    (Artist/Creator/By-line… : confiance FAIBLE, simple texte déclaratif), `email`,
//    `url` (http(s) uniquement, filtré par le collecteur) ;
//  - détails (texte sur la fiche de l'image) : appareil, objectif, numéros de série,
//    logiciel, dates, copyright, description, mots-clés, identifiants de document,
//    altitude, avertissements d'ExifTool.
//
// JAMAIS émis : SourceFile / System:Directory / System:FileName (chemin temporaire du
// poste), données binaires, structures. PUR : ne lève jamais, tout est borné.
import type { AddonParser, AddonRawFinding } from '../types'
import { cap, findingCollector, isRecord, safeJson, stripBom, withTruncated } from '../parseUtil'

const SITE = 'ExifTool'
/** Longueur maximale d'une valeur émise (une description peut être très longue). */
const MAX_VALUE = 500
/** Nombre maximal de clés examinées (sortie -a d'un fichier hostile). */
const MAX_KEYS = 5000
/** Sortie ExifTool plafonnée avant JSON.parse (le main plafonne déjà stdout). */
const MAX_STDOUT = 16 * 1024 * 1024

/** Groupes jamais lus (chemins locaux, informations sur le fichier temporaire). */
const IGNORED_GROUPS: ReadonlySet<string> = new Set(['System', 'SourceFile'])

type TagIndex = Map<string, Array<{ group: string; value: unknown }>>

/** Index Tag → valeurs (dans l'ordre du JSON), clés PROPRES uniquement. */
function indexTags(obj: Record<string, unknown>): TagIndex {
  const index: TagIndex = new Map()
  let n = 0
  for (const key of Object.keys(obj)) {
    if (++n > MAX_KEYS) break
    if (key.length > 200 || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    const colon = key.lastIndexOf(':')
    const group = colon > 0 ? key.slice(0, colon) : ''
    const tag = colon >= 0 ? key.slice(colon + 1) : key
    if (tag === '' || tag === 'SourceFile' || IGNORED_GROUPS.has(group)) continue
    const value = Object.getOwnPropertyDescriptor(obj, key)?.value
    const list = index.get(tag)
    if (list) list.push({ group, value })
    else index.set(tag, [{ group, value }])
  }
  return index
}

/** Texte propre et borné ; '' si absent, binaire, structure ou vide. */
function text(value: unknown): string {
  let s: string
  if (typeof value === 'string') s = value
  else if (typeof value === 'number' && Number.isFinite(value)) s = String(value)
  else if (Array.isArray(value)) {
    const parts: string[] = []
    for (const v of value.slice(0, 50)) {
      const t = text(v)
      if (t !== '' && !parts.includes(t)) parts.push(t)
    }
    s = parts.join(', ')
  } else return ''
  if (/^\(Binary data \d+ bytes/.test(s) || s.startsWith('base64:')) return ''
  // Caractères de contrôle (hors espaces) retirés, blancs compactés.
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
  s = s.replace(/\s+/g, ' ').trim()
  return cap(s, MAX_VALUE)
}

/** Première valeur non vide parmi les tags (ordre de préférence), groupes facultatifs. */
function first(index: TagIndex, tags: readonly string[], groups?: readonly string[]): string {
  for (const tag of tags) {
    for (const { group, value } of index.get(tag) ?? []) {
      if (groups && !groups.includes(group)) continue
      const t = text(value)
      if (t !== '') return t
    }
  }
  return ''
}

/** Toutes les valeurs distinctes non vides des tags (au plus `max`). */
function all(index: TagIndex, tags: readonly string[], max = 10): string[] {
  const out: string[] = []
  for (const tag of tags) {
    for (const { value } of index.get(tag) ?? []) {
      // Liste XMP (ex. plusieurs dc:Creator) : un élément = une valeur.
      for (const item of Array.isArray(value) ? value.slice(0, max) : [value]) {
        const t = text(item)
        if (t !== '' && !out.includes(t)) out.push(t)
        if (out.length >= max) return out
      }
    }
  }
  return out
}

/** Nombre fini (nombre JSON ou chaîne numérique). */
function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^\s*[-+]?\d{1,3}(\.\d+)?\s*$/.test(value)) {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function firstNum(index: TagIndex, tag: string, groups: readonly string[]): number | null {
  for (const { group, value } of index.get(tag) ?? []) {
    if (!groups.includes(group)) continue
    const n = num(value)
    if (n !== null) return n
  }
  return null
}

/** Coordonnées signées : Composite (signé), XMP-exif (signé), sinon GPS + Ref. */
function gpsCoordinates(index: TagIndex): { lat: number; lon: number } | null {
  let lat = firstNum(index, 'GPSLatitude', ['Composite', 'XMP-exif'])
  let lon = firstNum(index, 'GPSLongitude', ['Composite', 'XMP-exif'])
  if (lat === null || lon === null) {
    const rawLat = firstNum(index, 'GPSLatitude', ['GPS'])
    const rawLon = firstNum(index, 'GPSLongitude', ['GPS'])
    if (rawLat === null || rawLon === null) return null
    const latRef = first(index, ['GPSLatitudeRef'], ['GPS']).toUpperCase()
    const lonRef = first(index, ['GPSLongitudeRef'], ['GPS']).toUpperCase()
    lat = latRef.startsWith('S') ? -Math.abs(rawLat) : rawLat
    lon = lonRef.startsWith('W') ? -Math.abs(rawLon) : rawLon
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  // 0,0 : valeur par défaut d'appareils sans fixation GPS, jamais un lieu réel.
  if (lat === 0 && lon === 0) return null
  return { lat, lon }
}

/** Altitude en mètres (nombre JSON ou chaîne numérique ; jusqu'à 6 chiffres entiers). */
function altitudeNum(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^\s*[-+]?\d{1,6}(\.\d+)?\s*$/.test(value)) {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/** GPSAltitudeRef « sous le niveau de la mer » : 1 (ou 3, réf. ellipsoïde), ou libellé sans -n. */
function belowSeaLevel(ref: string): boolean {
  return ref === '1' || ref === '3' || /below|negative/i.test(ref)
}

/**
 * Altitude signée, « <n> m ». Ordre : Composite (déjà signé par ExifTool), sinon la
 * première valeur numérique d'un autre groupe, rendue négative quand le GPSAltitudeRef
 * du MÊME groupe (à défaut : du groupe GPS) indique « sous le niveau de la mer ».
 * Aucune valeur numérique : texte brut du tag (ex. sortie sans -n), ou ''.
 */
function gpsAltitude(index: TagIndex): string {
  const entries = index.get('GPSAltitude') ?? []
  for (const { group, value } of entries) {
    if (group !== 'Composite') continue
    const n = altitudeNum(value)
    if (n !== null) return `${round6(n)} m`
  }
  for (const { group, value } of entries) {
    const n = altitudeNum(value)
    if (n === null) continue
    const ref = first(index, ['GPSAltitudeRef'], [group]) || first(index, ['GPSAltitudeRef'], ['GPS'])
    return `${round6(belowSeaLevel(ref) ? -Math.abs(n) : n)} m`
  }
  // Texte (sortie sans -n) : celui de Composite porte le sens (« … Below Sea Level »).
  return first(index, ['GPSAltitude'], ['Composite']) || first(index, ['GPSAltitude'])
}

function round6(n: number): string {
  return String(Math.round(n * 1e6) / 1e6)
}

/** « 2024:05:01 10:30:15+02:00 » → « 2024-05-01 10:30:15+02:00 » ; date nulle → ''. */
function exifDate(value: string): string {
  const m = /^(\d{4}):(\d{2}):(\d{2})(.*)$/.exec(value)
  if (!m) return value
  if (m[1] === '0000' || m[2] === '00') return ''
  return `${m[1]}-${m[2]}-${m[3]}${m[4]}`
}

const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

/** Détails : nom de champ émis → tags ExifTool (ordre de préférence). */
const DETAILS: ReadonlyArray<readonly [string, readonly string[], ((v: string) => string)?]> = [
  ['exif_make', ['Make']],
  ['exif_model', ['Model']],
  ['exif_lens', ['LensModel', 'LensID', 'Lens', 'LensInfo']],
  ['exif_serial_number', ['SerialNumber', 'InternalSerialNumber', 'CameraSerialNumber', 'BodySerialNumber']],
  ['exif_lens_serial_number', ['LensSerialNumber']],
  ['exif_software', ['Software', 'CreatorTool', 'ProcessingSoftware', 'HistorySoftwareAgent']],
  ['exif_host_computer', ['HostComputer']],
  ['exif_datetime_original', ['DateTimeOriginal', 'DateCreated', 'CreateDate'], exifDate],
  ['exif_create_date', ['CreateDate'], exifDate],
  ['exif_modify_date', ['ModifyDate', 'MetadataDate'], exifDate],
  ['exif_offset_time', ['OffsetTimeOriginal', 'OffsetTime']],
  ['exif_copyright', ['Copyright', 'Rights', 'CopyrightNotice']],
  ['exif_description', ['ImageDescription', 'Description', 'Caption-Abstract', 'UserComment', 'XPComment']],
  ['exif_title', ['Title', 'ObjectName', 'Headline', 'XPTitle']],
  ['exif_keywords', ['Keywords', 'Subject', 'XPKeywords']],
  ['exif_comment', ['Comment']],
  ['exif_image_unique_id', ['ImageUniqueID']],
  ['exif_document_id', ['OriginalDocumentID', 'DocumentID']],
  ['exif_file_type', ['FileType']],
  ['exif_image_size', ['ImageSize'], (v) => v.replace(/^(\d+) (\d+)$/, '$1x$2')],
  // Valeur calculée par gpsAltitude() (signe : Composite ou GPSAltitudeRef).
  ['gps_altitude', ['GPSAltitude']],
  ['gps_datetime', ['GPSDateTime', 'GPSDateStamp'], exifDate],
  ['gps_img_direction', ['GPSImgDirection']],
  ['geolocation_time_zone', ['GeolocationTimeZone']],
  ['geolocation_distance_km', ['GeolocationDistance']],
  ['exif_warning', ['Warning']]
]

/** Noms de personne déclarés dans le fichier (auteur, propriétaire de l'appareil…). */
const PERSON_TAGS = ['Artist', 'Creator', 'By-line', 'Author', 'OwnerName', 'CameraOwnerName', 'XPAuthor', 'LastModifiedBy']

export const parseExiftool: AddonParser = (input, ctx) => {
  const c = findingCollector(ctx.maxFindings)
  const add = (field: string, value: string, confidence: number, url = ''): boolean =>
    c.add({ site: SITE, url, field, value, confidence } satisfies AddonRawFinding)

  const raw = typeof input?.stdout === 'string' ? stripBom(input.stdout).trim() : ''
  if (raw === '') return { findings: [], status: 'error', error: 'no-output' }
  if (raw.length > MAX_STDOUT) return { findings: [], status: 'error', error: 'output-too-large' }
  const parsed = safeJson(raw)
  const obj = Array.isArray(parsed) ? parsed.find(isRecord) : isRecord(parsed) ? parsed : undefined
  if (!obj) return { findings: [], status: 'error', error: 'bad-json' }

  const index = indexTags(obj)
  const fatal = first(index, ['Error'], ['ExifTool', ''])

  // 1. Position GPS → entité « lieu » (« lat, lon »), source = carte OpenStreetMap.
  const gps = gpsCoordinates(index)
  if (gps) {
    const lat = round6(gps.lat)
    const lon = round6(gps.lon)
    const osm = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`
    add('location', `${lat}, ${lon}`, 0.8, osm)
  }

  // 2. Ville la plus proche (base hors ligne geonames d'ExifTool, > 2000 habitants).
  const geoCity = first(index, ['GeolocationCity'])
  const geoCountry = first(index, ['GeolocationCountry'])
  if (geoCity) {
    const parts = [geoCity, first(index, ['GeolocationRegion']), geoCountry].filter((p, i, a) => p !== '' && a.indexOf(p) === i)
    add('location', parts.join(', '), 0.5)
  }

  // 3. Lieu déclaré (IPTC / XMP Photoshop / iptcCore).
  const city = first(index, ['City', 'CreatorCity'])
  const country = first(index, ['Country', 'Country-PrimaryLocationName', 'CountryName'])
  if (city) {
    const parts = [first(index, ['Sub-location', 'Location']), city, first(index, ['State', 'Province-State']), country]
    add('location', parts.filter((p, i, a) => p !== '' && a.indexOf(p) === i).join(', '), 0.5)
  }
  if (country) add('country', country, 0.5)
  else if (geoCountry) add('country', geoCountry, 0.4)

  // 4. Personnes / contacts déclarés (texte libre, facilement falsifiable : confiance faible).
  for (const name of all(index, PERSON_TAGS, 10)) {
    if (name.length > 120 || /https?:\/\//i.test(name)) {
      add('exif_author', name, 0.3)
    } else if (EMAIL_RE.test(name)) add('email', name.toLowerCase(), 0.4)
    else add('full_name', name, 0.3)
  }
  for (const email of all(index, ['CreatorWorkEmail', 'Email'], 5)) {
    for (const part of email.split(/[,;\s]+/)) if (EMAIL_RE.test(part)) add('email', part.toLowerCase(), 0.5)
  }
  for (const url of all(index, ['CreatorWorkURL', 'WebStatement', 'URL', 'BaseURL'], 5)) add('url', url, 0.4)

  // 5. Détails (texte sur la fiche de l'image).
  const emitted = new Map<string, string>()
  for (const [field, tags, fmt] of DETAILS) {
    // Au-delà du plafond, la boucle continue : les détails écartés sont comptés.
    let value = field === 'gps_altitude' ? gpsAltitude(index) : first(index, tags)
    if (value !== '' && fmt) value = cap(fmt(value), MAX_VALUE)
    // Date de création identique à la prise de vue : redondante.
    if (field === 'exif_create_date' && value === emitted.get('exif_datetime_original')) continue
    if (value === '') continue
    emitted.set(field, value)
    add(field, value, 0.9)
  }
  if (fatal) add('exif_error', fatal, 0.9)

  const findings = c.list
  if (fatal) {
    return withTruncated(
      { findings, status: findings.some((f) => f.field !== 'exif_error') ? 'degraded' : 'error', error: cap(fatal, 200) },
      c.dropped()
    )
  }
  // Seuls le type de fichier / la taille : aucune métadonnée révélatrice.
  const meaningful = findings.some((f) => f.field !== 'exif_file_type' && f.field !== 'exif_image_size')
  return withTruncated({ findings, status: meaningful ? 'ok' : 'empty', error: null }, c.dropped())
}
