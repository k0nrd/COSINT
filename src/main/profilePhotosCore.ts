/**
 * v2.0 — téléchargement GARDÉ des photos de profil (spec D2, décision 8). Node pur, sans
 * electron : testable avec un transport et un résolveur factices (aucune requête réelle).
 *
 * Gardes, toutes en échec fermé :
 *  - https seul, port par défaut seul, aucun identifiant dans l'adresse, ≤ 500 caractères ;
 *  - destination PUBLIQUE seule : une IP littérale interdite est refusée d'emblée, et la
 *    résolution DNS (`guardedLookup`) échoue si UNE des adresses répondues est privée,
 *    de bouclage, lien-local, CGNAT, multicast, réservée, de documentation… (IPv4, IPv6,
 *    IPv4 encapsulée comprises). La socket se connecte à l'adresse ainsi vérifiée (pas de
 *    « DNS rebinding » entre le contrôle et la connexion) ; l'adresse réellement connectée
 *    est revérifiée à la connexion et à la réponse ;
 *  - redirections suivies à la main : 3 au plus, chacune revérifiée comme l'adresse de départ ;
 *  - aucun cookie (Node n'a pas de bocal à cookies et aucun en-tête Cookie n'est posé ;
 *    Set-Cookie est ignoré), aucun Referer, User-Agent honnête de l'application ;
 *  - 5 s au plus par photo (redirections et corps compris), 512 Kio lus au plus (lecture
 *    arrêtée à la limite), `Accept-Encoding: identity` ;
 *  - contenu jugé sur ses OCTETS (PNG, JPEG, WebP, GIF, AVIF) et ses dimensions d'en-tête,
 *    jamais sur l'en-tête Content-Type seul (qui doit en plus être image/*, hors SVG).
 */
import { lookup as dnsLookup } from 'node:dns'
import https from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import { isIP, type LookupFunction } from 'node:net'
import { normalizeExternalUrl } from '../shared/url'
import { checkPhotoBytes, PHOTO_LIMITS, type PhotoMime } from '../shared/profilePhotos'

// ——— Adresses interdites ———

/** IPv4 pointée canonique → entier non signé ; null si la forme n'est pas stricte. */
function parseIpv4(text: string): number | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    // Pas de zéro initial (« 010 » serait de l'octal pour certains analyseurs).
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    value = value * 256 + n
  }
  return value
}

/** Plages IPv4 interdites [réseau, longueur du préfixe] (non « globales » + multicast). */
const FORBIDDEN_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
]
const FORBIDDEN_V4_RANGES = FORBIDDEN_V4.map(([net, bits]) => {
  const size = 2 ** (32 - bits)
  const base = parseIpv4(net) as number
  return { base, size }
})

function forbiddenV4(value: number): boolean {
  return FORBIDDEN_V4_RANGES.some(({ base, size }) => value >= base && value < base + size)
}

/** IPv6 (forme validée par `isIP`) → 8 groupes de 16 bits ; null si illisible. */
function parseIpv6(text: string): number[] | null {
  let head = text
  let tail: number[] = []
  // IPv4 en fin d'adresse (::ffff:1.2.3.4) → deux groupes.
  const lastColon = head.lastIndexOf(':')
  const maybeV4 = head.slice(lastColon + 1)
  if (maybeV4.includes('.')) {
    const v4 = parseIpv4(maybeV4)
    if (v4 === null) return null
    tail = [Math.floor(v4 / 65536), v4 % 65536]
    head = head.slice(0, lastColon + 1)
    if (head.endsWith(':') && !head.endsWith('::')) head = head.slice(0, -1)
  }
  const halves = head.split('::')
  if (halves.length > 2) return null
  const read = (part: string): number[] | null => {
    if (part === '') return []
    const groups: number[] = []
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null
      groups.push(parseInt(group, 16))
    }
    return groups
  }
  const left = read(halves[0])
  const right = halves.length === 2 ? read(halves[1]) : []
  if (left === null || right === null) return null
  const known = left.length + right.length + tail.length
  if (halves.length === 2) {
    if (known > 7) return null
    return [...left, ...new Array<number>(8 - known).fill(0), ...right, ...tail]
  }
  return known === 8 ? [...left, ...tail] : null
}

/**
 * true si une adresse IP ne doit JAMAIS être contactée (portage de `_ip_forbidden` du
 * moteur, cosint/core/http.py) : toute adresse non globale. IPv4 encapsulée dans IPv6
 * (« ::ffff:a.b.c.d », NAT64 64:ff9b::/96) : jugée sur son IPv4. IPv6 : seule l'unicast
 * globale 2000::/3 est permise, hors 2001::/23 (Teredo, ORCHID…), 2001:db8::/32 et
 * 3fff::/20 (documentation), 2002::/16 (6to4, encapsulation). Illisible → interdite.
 */
export function isForbiddenAddress(ip: unknown): boolean {
  if (typeof ip !== 'string') return true
  let text = ip.trim()
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1)
  // Identifiant de zone (« fe80::1%eth0 ») : retiré avant l'analyse.
  const zone = text.indexOf('%')
  if (zone >= 0) text = text.slice(0, zone)
  const family = isIP(text)
  if (family === 4) {
    const v4 = parseIpv4(text)
    return v4 === null || forbiddenV4(v4)
  }
  if (family !== 6) return true
  const g = parseIpv6(text.toLowerCase())
  if (g === null) return true
  const embedded = (): number => g[6] * 65536 + g[7]
  const zeros = (from: number, to: number): boolean => g.slice(from, to).every((x) => x === 0)
  // IPv4 mappée ::ffff:0:0/96.
  if (zeros(0, 5) && g[5] === 0xffff) return forbiddenV4(embedded())
  // NAT64 64:ff9b::/96 (réseaux DNS64) : l'IPv4 visée décide.
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return forbiddenV4(embedded())
  // Unicast globale 2000::/3 seulement (exclut ::, ::1, ::/96, 100::/64, fc00::/7, fe80::/10, ff00::/8…).
  if ((g[0] & 0xe000) !== 0x2000) return true
  if (g[0] === 0x2001 && g[1] < 0x0200) return true // 2001::/23
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true // 2001:db8::/32
  if (g[0] === 0x2002) return true // 2002::/16
  if ((g[0] & 0xfff0) === 0x3ff0) return true // 3fff::/20 (documentation)
  return false
}

// ——— Adresses de photo ———

/** Hôte d'une URL sans crochets IPv6. */
function bareHost(url: URL): string {
  const host = url.hostname
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

/**
 * Adresse de photo acceptable, ou null : `normalizeExternalUrl` d'abord (schéma, contrôles,
 * longueur), puis https EXPLICITE seul, aucun identifiant, port par défaut seul, ≤ 500
 * caractères, et un hôte qui n'est ni une IP interdite, ni `localhost`, ni un nom sans point.
 */
export function checkPhotoUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > PHOTO_LIMITS.urlMax) return null
  if (!/^https:\/\//i.test(raw.trim())) return null
  const normalized = normalizeExternalUrl(raw)
  if (normalized === null || normalized.length > PHOTO_LIMITS.urlMax) return null
  let url: URL
  try {
    url = new URL(normalized)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '') return null
  if (url.port !== '' && url.port !== '443') return null
  const host = bareHost(url).toLowerCase()
  if (host === '') return null
  if (isIP(host) !== 0) return isForbiddenAddress(host) ? null : url
  const name = host.endsWith('.') ? host.slice(0, -1) : host
  if (name === 'localhost' || name.endsWith('.localhost') || !name.includes('.')) return null
  // Étiquette vide (« 127.0.0.1.. », « .example.org ») : nom invalide, jamais passé au
  // résolveur du système (qui pourrait le lire comme une IP).
  if (name.split('.').some((label) => label === '')) return null
  return url
}

// ——— Résolution DNS gardée ———

export interface ResolvedAddress {
  address: string
  family: number
}
/** Résout TOUTES les adresses d'un nom (injectable pour les tests). */
export type ResolveAll = (hostname: string) => Promise<ResolvedAddress[]>

export const defaultResolveAll: ResolveAll = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) reject(error)
      else resolve(addresses)
    })
  })

function lookupError(code: string, hostname: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`${code} ${hostname}`)
  error.code = code
  return error
}

/**
 * Fonction `lookup` pour `https.request` : résout toutes les adresses et ÉCHOUE
 * (`EPHOTOFORBIDDEN`) si une seule est interdite. La socket se connecte à une adresse de
 * CETTE réponse, déjà contrôlée : aucune seconde résolution ne peut la détourner.
 */
export function guardedLookup(resolveAll: ResolveAll = defaultResolveAll): LookupFunction {
  return (hostname, options, callback) => {
    const done = callback as (error: NodeJS.ErrnoException | null, address?: unknown, family?: number) => void
    resolveAll(hostname).then(
      (all) => {
        const list = Array.isArray(all) ? all : []
        if (list.length === 0) return done(lookupError('ENOTFOUND', hostname))
        if (list.some((entry) => isForbiddenAddress(entry?.address))) return done(lookupError('EPHOTOFORBIDDEN', hostname))
        const family: unknown = options?.family
        const wanted = family === 6 || family === 'IPv6' ? 6 : family === 4 || family === 'IPv4' ? 4 : 0
        const usable = wanted === 0 ? list : list.filter((entry) => entry.family === wanted)
        if (usable.length === 0) return done(lookupError('ENOTFOUND', hostname))
        if (options && options.all) return done(null, usable.map((entry) => ({ address: entry.address, family: entry.family })))
        return done(null, usable[0].address, usable[0].family)
      },
      (error: unknown) => done(error instanceof Error ? (error as NodeJS.ErrnoException) : lookupError('ENOTFOUND', hostname))
    )
  }
}

// ——— Contenu ———

/** `image/*` sauf `image/svg+xml` (paramètres ignorés). */
export function isPhotoContentType(contentType: unknown): boolean {
  const value = Array.isArray(contentType) ? contentType[0] : contentType
  if (typeof value !== 'string') return false
  const type = value.split(';', 1)[0].trim().toLowerCase()
  return /^image\/[a-z0-9.+-]+$/.test(type) && type !== 'image/svg+xml'
}

// ——— Transport ———

export interface PhotoTransportRequest {
  url: URL
  headers: Record<string, string>
  lookup: LookupFunction
  signal: AbortSignal
}

export interface PhotoTransportResponse {
  status: number
  headers: IncomingHttpHeaders
  /** Adresse IP réellement connectée (revérifiée). */
  remoteAddress: string | undefined
  body: AsyncIterable<Uint8Array>
  /** Libère la connexion (corps non lu compris). */
  destroy: () => void
}

/** Une requête GET (une seule, sans suivre les redirections). Injectable pour les tests. */
export type PhotoTransport = (request: PhotoTransportRequest) => Promise<PhotoTransportResponse>

/** En-têtes envoyés : UA honnête, formats décodables, pas de compression, rien d'autre. */
export function photoRequestHeaders(userAgent: string): Record<string, string> {
  return {
    'User-Agent': userAgent,
    Accept: 'image/png,image/jpeg;q=0.9,image/webp;q=0.8,image/*;q=0.5',
    'Accept-Encoding': 'identity'
  }
}

let sharedAgent: https.Agent | null = null
/** Agent sans connexion persistante : chaque photo ouvre (et vérifie) sa propre socket. */
function photoAgent(): https.Agent {
  sharedAgent ??= new https.Agent({ keepAlive: false })
  return sharedAgent
}

type RequestImpl = typeof https.request

/**
 * Transport réel : `https.request` de Node (pas `net` d'Electron, qui partagerait les
 * cookies et le proxy de la session), avec la résolution gardée, un agent sans keep-alive
 * et une revérification de l'adresse connectée dès la connexion TCP.
 */
export function nodeHttpsTransport(requestImpl: RequestImpl = https.request): PhotoTransport {
  return (req) =>
    new Promise<PhotoTransportResponse>((resolve, reject) => {
      let settled = false
      const fail = (error: unknown): void => {
        if (settled) return
        settled = true
        reject(error instanceof Error ? error : new Error(String(error)))
      }
      let request: ReturnType<RequestImpl>
      try {
        request = requestImpl(
          req.url,
          {
            method: 'GET',
            headers: req.headers,
            agent: photoAgent(),
            lookup: req.lookup,
            signal: req.signal,
            insecureHTTPParser: false
          },
          (res) => {
            if (settled) {
              res.destroy()
              return
            }
            settled = true
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              remoteAddress: res.socket?.remoteAddress,
              body: res,
              destroy: () => {
                res.destroy()
                request.destroy()
              }
            })
          }
        )
      } catch (error) {
        fail(error)
        return
      }
      request.on('socket', (socket) => {
        const check = (): void => {
          if (isForbiddenAddress(socket.remoteAddress)) request.destroy(lookupError('EPHOTOFORBIDDEN', req.url.hostname))
        }
        if (typeof socket.remoteAddress === 'string') check()
        // EN TÊTE des écouteurs « connect » : la socket TLS y a déjà mis le départ de sa
        // poignée de main (ClientHello, nom du site compris) ; une adresse interdite est
        // coupée AVANT que le moindre octet ne parte.
        else socket.prependOnceListener('connect', check)
      })
      request.on('error', fail)
      request.end()
    })
}

// ——— Téléchargement d'une photo ———

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export interface DownloadOptions {
  transport: PhotoTransport
  userAgent: string
  signal: AbortSignal
  resolveAll?: ResolveAll
  /** Journal d'une ligne (hôte seul, jamais l'adresse complète). */
  warn?: (host: string, reason: string) => void
}

export interface DownloadedPhoto {
  mime: PhotoMime
  bytes: Uint8Array
}

class Abort extends Error {}

/** Attend `promise`, ou rejette dès que `signal` est interrompu (transport sourd au signal compris). */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Abort('aborted'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Abort('aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name]
  if (Array.isArray(value)) return value[0]
  return typeof value === 'string' ? value : undefined
}

/** Lit au plus `max` octets ; null dès que le corps dépasse (la lecture s'arrête là). */
async function readCapped(body: AsyncIterable<Uint8Array>, max: number, signal: AbortSignal): Promise<Uint8Array | null> {
  const iterator = body[Symbol.asyncIterator]()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const step = await raceAbort(iterator.next(), signal)
      if (step.done) break
      const chunk = step.value
      if (!(chunk instanceof Uint8Array)) return null
      total += chunk.length
      if (total > max) return null
      chunks.push(chunk)
    }
  } finally {
    void Promise.resolve(iterator.return?.()).catch(() => undefined)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/**
 * Télécharge UNE photo avec toutes les gardes ; null pour tout échec (silencieux : la fiche
 * garde ses initiales). Les octets rendus sont reconnus (PNG, JPEG, WebP, GIF, AVIF), aux
 * dimensions raisonnables ; leur DÉCODAGE est laissé au renderer.
 */
export async function downloadPhoto(raw: string, options: DownloadOptions): Promise<DownloadedPhoto | null> {
  const first = checkPhotoUrl(raw)
  if (first === null || options.signal.aborted) return null
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  options.signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), PHOTO_LIMITS.timeoutMs)
  const signal = controller.signal
  const headers = photoRequestHeaders(options.userAgent)
  const lookup = guardedLookup(options.resolveAll)
  let url = first
  const warn = (reason: string): void => {
    try {
      options.warn?.(url.hostname, reason)
    } catch {
      // journal facultatif
    }
  }
  try {
    for (let hop = 0; ; hop++) {
      const res = await raceAbort(options.transport({ url, headers, lookup, signal }), signal)
      try {
        if (isForbiddenAddress(res.remoteAddress)) {
          warn('forbidden-address')
          return null
        }
        if (REDIRECT_STATUSES.has(res.status)) {
          const location = headerValue(res.headers, 'location')
          if (hop >= PHOTO_LIMITS.maxRedirects || location === undefined) {
            warn('redirect')
            return null
          }
          let next: URL | null = null
          try {
            next = checkPhotoUrl(new URL(location, url).href)
          } catch {
            next = null
          }
          if (next === null) {
            warn('redirect-refused')
            return null
          }
          url = next
          continue
        }
        if (res.status !== 200) {
          warn(`status-${res.status}`)
          return null
        }
        if (!isPhotoContentType(res.headers['content-type'])) {
          warn('content-type')
          return null
        }
        const declared = Number(headerValue(res.headers, 'content-length'))
        if (Number.isFinite(declared) && declared > PHOTO_LIMITS.maxBytes) {
          warn('too-large')
          return null
        }
        const bytes = await readCapped(res.body, PHOTO_LIMITS.maxBytes, signal)
        if (bytes === null) {
          warn('too-large')
          return null
        }
        const mime = checkPhotoBytes(bytes)
        if (mime === null) {
          warn('not-a-photo')
          return null
        }
        return { mime, bytes }
      } finally {
        try {
          res.destroy()
        } catch {
          // déjà libérée
        }
      }
    }
  } catch {
    warn(signal.aborted ? 'aborted' : 'network')
    return null
  } finally {
    clearTimeout(timer)
    options.signal.removeEventListener('abort', onAbort)
  }
}

// ——— Simultanéité ———

/** File à `limit` places : une tâche n'est lancée que si son signal n'est pas interrompu. */
export function createSemaphore(limit: number): <T>(signal: AbortSignal, task: () => Promise<T>) => Promise<T | null> {
  let active = 0
  const waiters: Array<() => void> = []
  const release = (): void => {
    const next = waiters.shift()
    if (next) next()
    else active--
  }
  return async <T>(signal: AbortSignal, task: () => Promise<T>): Promise<T | null> => {
    if (signal.aborted) return null
    if (active < limit) active++
    else await new Promise<void>((resolve) => waiters.push(resolve))
    try {
      if (signal.aborted) return null
      return await task()
    } finally {
      release()
    }
  }
}
