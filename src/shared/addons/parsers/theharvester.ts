// v2.0 — Analyseur de sortie de l'add-on « theharvester » (4.11.1, -f report).
//
// report.json (ujson.dumps(json_dict, sort_keys=True), __main__.py l. 1719-1770) :
//   { "cmd": "...", "hosts": ["a.example.com", "b.example.com:1.2.3.4", "*.example.com"],
//     "emails"?: [...], "ips"?: [...], "asns"?: [...], "interesting_urls"?: [...],
//     "people"?, "linkedin_*"?, "twitter_people"?, "trello_urls"?, "shodan": [] }
// Les clés absentes = rien trouvé. Sans -r, « hosts » est la liste brute des sources ;
// « hôte:ip » quand la source fournit l'adresse.
//
// Résultats, du plus au moins significatif (le plafond garde les premiers) :
//   1. « email »      : adresses du domaine recherché ou de ses sous-domaines ;
//   2. « ip_address » : liste « ips » (adresses seules ; plages CIDR écartées) ;
//   3. « asn »        : détail texte (ASxxxx) ;
//   4. « url »        : « interesting_urls » http(s) de la cible ;
//   5. « domain »     : sous-domaines stricts de la cible, les moins profonds d'abord.
// Personnes / LinkedIn / Twitter / Trello : ignorés (associations peu fiables).
// PUR, ne lève jamais ; clés propres uniquement ; plafonné par ctx.maxFindings.
import type { AddonParser } from '../types'
import { cap, findFile, findingCollector, httpUrlOrEmpty, isRecord, own, safeJson, withTruncated } from '../parseUtil'

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/
const EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const IPV6_RE = /^[0-9a-f:]{2,39}$/
const ASN_RE = /^(?:AS)?(\d{1,10})$/i

const LIMITS = { items: 50_000, emails: 100, ips: 30, asns: 20, urls: 30 } as const
const SITE = 'theHarvester'

function normalizeHost(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) return ''
  let v = value.trim().toLowerCase().replace(/\.$/, '')
  while (v.startsWith('*.')) v = v.slice(2)
  return HOST_RE.test(v) ? v : ''
}

/** Le domaine `host` est la cible ou l'un de ses sous-domaines. */
function inScope(host: string, target: string): boolean {
  return target !== '' && (host === target || host.endsWith(`.${target}`))
}

function ipOrEmpty(value: unknown): string {
  if (typeof value !== 'string') return ''
  const v = value.trim().toLowerCase()
  if (IPV4_RE.test(v)) return v
  if (IPV6_RE.test(v) && v.includes(':') && (v.match(/::/g) ?? []).length <= 1) return v
  return ''
}

/** Tableau de chaînes d'une clé PROPRE (sinon []), au plus LIMITS.items. */
function strings(obj: Record<string, unknown>, key: string): string[] {
  const v = own(obj, key)
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (let i = 0; i < v.length && out.length < LIMITS.items; i++) {
    const s: unknown = v[i]
    if (typeof s === 'string' && s.length <= 2000) out.push(s)
  }
  return out
}

export const parseTheharvester: AddonParser = (input, ctx) => {
  const file = findFile(Array.isArray(input.files) ? input.files : [], /^report\.json$/)
  if (!file || typeof file.text !== 'string' || file.text.trim() === '') {
    return { findings: [], status: 'error', error: 'bad-output' }
  }
  const doc = safeJson(file.text)
  if (!isRecord(doc)) return { findings: [], status: 'error', error: 'bad-output' }
  const target = normalizeHost(ctx.target)
  const out = findingCollector(ctx.maxFindings)

  // 1. E-mails du domaine.
  let n = 0
  for (const raw of strings(doc, 'emails')) {
    if (n >= LIMITS.emails) break
    const v = raw.trim().toLowerCase()
    const at = v.lastIndexOf('@')
    if (at <= 0) continue
    const local = v.slice(0, at)
    const host = normalizeHost(v.slice(at + 1))
    if (!EMAIL_LOCAL_RE.test(local) || host === '' || !inScope(host, target)) continue
    out.add({ site: SITE, url: '', field: 'email', value: `${local}@${host}`, confidence: 0.5 })
    n++
  }

  // 2. Adresses IP (liste « ips » seulement : les « hôte:ip » concernent des sous-domaines).
  n = 0
  for (const raw of strings(doc, 'ips')) {
    if (n >= LIMITS.ips) break
    const ip = ipOrEmpty(raw)
    if (ip === '') continue
    out.add({ site: SITE, url: '', field: 'ip_address', value: ip, confidence: 0.4 })
    n++
  }

  // 3. Systèmes autonomes (détail texte).
  n = 0
  for (const raw of strings(doc, 'asns')) {
    if (n >= LIMITS.asns) break
    const m = ASN_RE.exec(raw.trim())
    if (!m) continue
    out.add({ site: SITE, url: '', field: 'asn', value: `AS${m[1]}`, confidence: 0.4 })
    n++
  }

  // 4. URL « intéressantes » de la cible (http(s) uniquement).
  n = 0
  for (const raw of strings(doc, 'interesting_urls')) {
    if (n >= LIMITS.urls) break
    const url = httpUrlOrEmpty(raw)
    if (url === '') continue
    let host = ''
    try {
      host = normalizeHost(new URL(url).hostname)
    } catch {
      continue
    }
    if (host === '' || !inScope(host, target)) continue
    out.add({ site: SITE, url, field: 'url', value: cap(url), confidence: 0.4 })
    n++
  }

  // 5. Sous-domaines (les moins profonds d'abord, puis ordre alphabétique).
  const subs = new Set<string>()
  for (const raw of strings(doc, 'hosts')) {
    const colon = raw.indexOf(':')
    const host = normalizeHost(colon === -1 ? raw : raw.slice(0, colon))
    if (host !== '' && host !== target && inScope(host, target)) subs.add(host)
  }
  const depth = (h: string): number => h.split('.').length
  const sorted = [...subs].sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0))
  // Au-delà du plafond, la boucle continue : les résultats écartés sont comptés.
  for (const host of sorted) {
    out.add({ site: SITE, url: '', field: 'domain', value: host, confidence: 0.5 })
  }

  return out.list.length > 0
    ? withTruncated({ findings: out.list, status: 'ok', error: null }, out.dropped())
    : { findings: [], status: 'empty', error: null }
}
