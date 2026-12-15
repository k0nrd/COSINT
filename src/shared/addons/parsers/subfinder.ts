// v2.0 — Analyseur de sortie de l'add-on « subfinder » (v2.17.0, -oJ -silent).
//
// stdout = JSON Lines, une ligne par sous-domaine (pkg/runner/outputter.go) :
//   {"host":"www.example.com","input":"example.com","source":"crtsh"}
//   (+ "wildcard_certificate":true si le nom vient d'un certificat « *. »).
// Une ligne de texte brut (nom d'hôte seul, sortie sans -oJ) est aussi acceptée.
//
// Résultat : un champ « domain » (entité domain_name) par sous-domaine RÉEL de la
// cible — un hôte hors de la cible, la cible elle-même, un nom invalide ou un joker
// sont écartés. Aucune URL : les sous-domaines ne sont jamais visités.
// PUR, ne lève jamais ; clés propres uniquement ; plafonné par ctx.maxFindings.
import type { AddonParser } from '../types'
import { cap, findingCollector, isRecord, own, splitLines, withTruncated } from '../parseUtil'

/** Nom d'hôte DNS (ASCII, IDN en punycode), 253 caractères au plus. */
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/
/** Nom de source subfinder (crtsh, hackertarget, digitorus…). */
const SOURCE_RE = /^[A-Za-z0-9_.-]{1,40}$/

/** Cible normalisée (minuscules, sans point final) ou '' si inutilisable. */
export function normalizeDomain(value: unknown): string {
  if (typeof value !== 'string') return ''
  const v = value.trim().toLowerCase().replace(/\.$/, '')
  return HOST_RE.test(v) ? v : ''
}

/** Sous-domaine strict de `target` (jamais la cible elle-même), normalisé ; sinon ''. */
export function subdomainOf(host: unknown, target: string): string {
  if (typeof host !== 'string' || target === '') return ''
  let h = host.trim().toLowerCase().replace(/\.$/, '')
  while (h.startsWith('*.')) h = h.slice(2)
  if (!HOST_RE.test(h)) return ''
  return h !== target && h.endsWith(`.${target}`) ? h : ''
}

export const parseSubfinder: AddonParser = (input, ctx) => {
  const target = normalizeDomain(ctx.target)
  const out = findingCollector(ctx.maxFindings)
  let lines = 0
  /** Lignes reconnues (objet JSON ou nom d'hôte), même hors de la cible. */
  let recognised = 0
  for (const raw of splitLines(typeof input.stdout === 'string' ? input.stdout : '')) {
    const line = raw.trim()
    if (line === '') continue
    lines++
    let host: unknown
    let source = ''
    let wildcard = false
    if (line.startsWith('{')) {
      let obj: unknown
      try {
        obj = JSON.parse(line)
      } catch {
        continue
      }
      if (!isRecord(obj)) continue
      host = own(obj, 'host')
      if (typeof host !== 'string') continue
      const src = own(obj, 'source')
      if (typeof src === 'string' && SOURCE_RE.test(src)) source = src
      wildcard = own(obj, 'wildcard_certificate') === true
    } else {
      if (!HOST_RE.test(line.toLowerCase().replace(/\.$/, ''))) continue
      host = line
    }
    recognised++
    const sub = subdomainOf(host, target)
    if (sub === '') continue
    // Au-delà du plafond, la lecture continue : les noms écartés sont comptés.
    out.add({
      site: cap(source !== '' ? `subfinder (${source})` : 'subfinder', 200),
      url: '',
      field: 'domain',
      value: sub,
      // Vu dans une source passive (parfois ancienne) ; un certificat joker atteste
      // moins l'existence de CE nom précis.
      confidence: wildcard ? 0.4 : 0.6
    })
  }
  if (out.list.length > 0) return withTruncated({ findings: out.list, status: 'ok', error: null }, out.dropped())
  // Rien, ou seulement des noms hors de la cible : aucun résultat.
  if (lines === 0 || recognised > 0) return { findings: [], status: 'empty', error: null }
  // Uniquement des lignes illisibles : sortie inattendue.
  return { findings: [], status: 'error', error: 'bad-output' }
}
