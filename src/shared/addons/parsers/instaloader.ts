// v2.0 — Analyseur de sortie de l'add-on « instaloader » (instaloader 4.16, anonyme).
//
// Sortie lue (vérifiée sur la version épinglée, exécution réelle) : avec
// `--no-posts --no-profile-pic --no-compress-json`, cwd = <out>, Instaloader écrit
//   <out>/<profil>/<profil>_<id>.json  = { instaloader: { node_type: "Profile", version },
//                                          node: { username, full_name, biography, … } }
//   <out>/<profil>/id                  (identifiant numérique, ignoré)
// Deux formes de `node` existent selon l'API servie par Instagram : récente
// (follower_count, following_count, bio_links[].url) et historique
// (edge_followed_by.count, edge_follow.count, external_url, business_email…). Les deux
// sont lues.
//
// Sans fichier de profil, stderr indique la cause (exécution réelle / source) :
//   « Profile X does not exist. »                 → 'empty', profile-not-found
//   « 429 Too Many Requests » / « Please wait »   → 'error', rate-limited
//   « 401 Unauthorized » / « login page » / « Login required » → 'error', login-required
//   « 403 Forbidden »                             → 'error', forbidden
// PUR, ne lève jamais ; clés PROPRES ; plafond ctx.maxFindings.
import type { AddonParser, AddonParseResult } from '../types'
import { cap, findingCollector, httpUrlOrEmpty, isRecord, own, safeJson } from '../parseUtil'

export const INSTALOADER_CONFIDENCE = 0.9
const MAX_VALUE = 1000
const MAX_BIO_LINKS = 5
const PROFILE_JSON_RE = /(^|\/)[^/]+\.json$/i
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/

export const parseInstaloader: AddonParser = (input, ctx): AddonParseResult => {
  const files = Array.isArray(input?.files) ? input.files : []
  let node: Record<string, unknown> | null = null
  for (const f of files) {
    if (typeof f?.name !== 'string' || typeof f.text !== 'string' || !PROFILE_JSON_RE.test(f.name)) continue
    const data = safeJson(f.text)
    if (!isRecord(data)) continue
    const meta = own(data, 'instaloader')
    if (!isRecord(meta) || own(meta, 'node_type') !== 'Profile') continue
    const n = own(data, 'node')
    if (isRecord(n)) {
      node = n
      break
    }
  }
  if (!node) return diagnose(typeof input?.stderr === 'string' ? input.stderr : '', typeof input?.stdout === 'string' ? input.stdout : '')

  const username = text(node, 'username')
  if (!USERNAME_RE.test(username)) return { findings: [], status: 'error', error: 'bad-profile' }
  const url = `https://www.instagram.com/${username}/`
  const site = 'Instagram'
  const col = findingCollector(ctx.maxFindings)
  const add = (field: string, value: string, confidence = INSTALOADER_CONFIDENCE): void => {
    if (value !== '') col.add({ site, url, field, value, confidence })
  }

  // Pivot d'abord : les détails s'y rattachent (même URL).
  add('profile_url', url)
  add('username', username)
  add('full_name', text(node, 'full_name'))
  // Coordonnées PUBLIÉES par un compte professionnel (forme historique de l'API).
  const email = text(node, 'business_email') || text(node, 'public_email')
  if (/^[^@\s]{1,64}@[^@\s]{1,253}$/.test(email)) add('email', email, 0.8)
  const phone = text(node, 'business_phone_number') || text(node, 'contact_phone_number')
  if (/^\+?[0-9 ().-]{6,30}$/.test(phone)) add('phone', phone, 0.6)

  // Liens sortants : external_url (historique) puis bio_links[].url (récent).
  const links: string[] = []
  const pushLink = (v: unknown): void => {
    const u = httpUrlOrEmpty(v)
    if (u !== '' && !links.includes(u) && links.length < MAX_BIO_LINKS) links.push(u)
  }
  pushLink(own(node, 'external_url'))
  const bioLinks = own(node, 'bio_links')
  if (Array.isArray(bioLinks)) {
    for (const l of bioLinks.slice(0, 20)) if (isRecord(l)) pushLink(own(l, 'url'))
  }
  for (const l of links) add('url', l, 0.8)

  add('biography', text(node, 'biography'))
  add('followers_count', count(node, 'follower_count', 'edge_followed_by'))
  add('following_count', count(node, 'following_count', 'edge_follow'))
  add('posts_count', count(node, 'media_count', 'edge_owner_to_timeline_media'))
  add('category', text(node, 'category_name') || text(node, 'business_category_name'))
  add('is_verified', flag(node, 'is_verified'))
  add('is_private', flag(node, 'is_private'))
  add('instagram_id', /^[0-9]{1,30}$/.test(text(node, 'id')) ? text(node, 'id') : '')

  return { findings: col.list, status: col.list.length > 0 ? 'ok' : 'empty', error: null }
}

function diagnose(stderr: string, stdout: string): AddonParseResult {
  // Messages d'Instaloader uniquement (la cible, qui figure dans stderr, peut contenir
  // « 429 » : on ne cherche jamais un code seul).
  const t = `${stderr.slice(0, 20_000)}\n${stdout.slice(0, 20_000)}`
  if (/Too Many Requests|Please wait a few minutes/.test(t)) {
    return { findings: [], status: 'error', error: 'rate-limited' }
  }
  if (/: Profile \S{1,64} does not exist\.|No profile found/.test(t)) {
    return { findings: [], status: 'empty', error: 'profile-not-found' }
  }
  if (/\b401 Unauthorized\b|Redirected to login page|Login required/.test(t)) {
    return { findings: [], status: 'error', error: 'login-required' }
  }
  if (/\b403 Forbidden\b/.test(t)) return { findings: [], status: 'error', error: 'forbidden' }
  return { findings: [], status: 'error', error: 'no-output' }
}

function text(obj: Record<string, unknown>, key: string): string {
  const v = own(obj, key)
  if (typeof v === 'string') return cap(v, MAX_VALUE).trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return ''
}

/** Compteur : nombre direct (forme récente) ou { count } (forme historique). */
function count(obj: Record<string, unknown>, direct: string, edge: string): string {
  const d = own(obj, direct)
  if (typeof d === 'number' && Number.isFinite(d) && d >= 0) return String(Math.floor(d))
  const e = own(obj, edge)
  if (isRecord(e)) {
    const c = own(e, 'count')
    if (typeof c === 'number' && Number.isFinite(c) && c >= 0) return String(Math.floor(c))
  }
  return ''
}

function flag(obj: Record<string, unknown>, key: string): string {
  const v = own(obj, key)
  return typeof v === 'boolean' ? String(v) : ''
}
