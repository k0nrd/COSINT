// v2.0 — Analyseur de sortie de l'add-on « dnstwist » (20250130, --registered --format json).
//
// stdout = UN tableau JSON (Format.json, indent 4, sort_keys) :
//   [{"domain":"exampler.com","fuzzer":"addition","dns_a":["…"],"dns_aaaa":[…],
//     "dns_ns":["…"],"dns_mx":["…"]}, …]
// L'entrée « *original » est le domaine recherché lui-même (écartée). Les valeurs
// DNS peuvent valoir « !ServFail » ou « » (MX vide).
//
// Résultat : un champ « domain » (entité domain_name) par domaine sosie enregistré.
// Les adresses IP / NS / MX des sosies ne sont PAS émises : le tableau rattacherait
// ces détails à la graine (le domaine recherché), ce qui serait trompeur. Aucune URL :
// un sosie peut être un site d'hameçonnage, rien n'invite à l'ouvrir.
// Ordre : sosies avec MX (risque d'hameçonnage par e-mail), puis avec A/AAAA, puis NS
// seul, puis réponse SERVFAIL seule (nom délégué, serveurs muets) — le plafond garde
// donc les plus significatifs. Un nom sans aucune réponse DNS est écarté.
// PUR, ne lève jamais ; clés propres uniquement ; plafonné par ctx.maxFindings.
import type { AddonParser } from '../types'
import { cap, findingCollector, isRecord, own, safeJson, withTruncated } from '../parseUtil'

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/
const FUZZER_RE = /^[a-z0-9*-]{1,40}$/
/** Entrées lues au plus (dnstwist en produit quelques centaines pour un domaine courant). */
const MAX_ITEMS = 20_000

function normalizeHost(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) return ''
  const v = value.trim().toLowerCase().replace(/\.$/, '')
  return HOST_RE.test(v) ? v : ''
}

/** Au moins une valeur DNS réelle (ni vide, ni « !ServFail »). */
function hasRecord(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  for (let i = 0; i < value.length && i < 50; i++) {
    const v: unknown = value[i]
    if (typeof v === 'string' && v.trim() !== '' && !v.startsWith('!')) return true
  }
  return false
}

/** Réponse « !ServFail » : le nom est délégué (sinon NXDOMAIN) mais ses serveurs ne répondent pas. */
function hasServFail(value: unknown): boolean {
  return Array.isArray(value) && value.slice(0, 50).some((v: unknown) => v === '!ServFail')
}

/** Tableau JSON de stdout ; tolère un texte parasite avant « [ » / après « ] ». */
function readArray(stdout: string): unknown[] | null {
  const direct = safeJson(stdout.trim())
  if (Array.isArray(direct)) return direct
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start === -1 || end <= start) return null
  const inner = safeJson(stdout.slice(start, end + 1))
  return Array.isArray(inner) ? inner : null
}

export const parseDnstwist: AddonParser = (input, ctx) => {
  const stdout = typeof input.stdout === 'string' ? input.stdout : ''
  if (stdout.trim() === '') return { findings: [], status: 'empty', error: null }
  const items = readArray(stdout)
  if (!items) return { findings: [], status: 'error', error: 'bad-output' }
  const target = normalizeHost(ctx.target)

  const ranked: Array<{ domain: string; fuzzer: string; rank: number; index: number }> = []
  const seen = new Set<string>()
  for (let i = 0; i < items.length && i < MAX_ITEMS; i++) {
    const item: unknown = items[i]
    if (!isRecord(item)) continue
    const fuzzerRaw = own(item, 'fuzzer')
    const fuzzer = typeof fuzzerRaw === 'string' && FUZZER_RE.test(fuzzerRaw) ? fuzzerRaw : ''
    if (fuzzer === '*original') continue
    const domain = normalizeHost(own(item, 'domain'))
    if (domain === '' || domain === target || seen.has(domain)) continue
    const mx = hasRecord(own(item, 'dns_mx'))
    const web = hasRecord(own(item, 'dns_a')) || hasRecord(own(item, 'dns_aaaa'))
    const ns = hasRecord(own(item, 'dns_ns'))
    const servFail = ['dns_ns', 'dns_a', 'dns_aaaa', 'dns_mx'].some((k) => hasServFail(own(item, k)))
    // --registered ne garde que les noms enregistrés (dnstwist compte SERVFAIL comme
    // enregistré) ; on exige malgré tout une preuve DNS.
    if (!mx && !web && !ns && !servFail) continue
    seen.add(domain)
    ranked.push({ domain, fuzzer, rank: mx ? 0 : web ? 1 : ns ? 2 : 3, index: i })
  }
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index)

  const out = findingCollector(ctx.maxFindings)
  for (const r of ranked) {
    // Au-delà du plafond, la boucle continue : les noms écartés sont comptés.
    out.add({
      site: cap(r.fuzzer !== '' ? `dnstwist (${r.fuzzer})` : 'dnstwist', 200),
      url: '',
      field: 'domain',
      value: r.domain,
      // Existence attestée par le DNS, lien avec la cible inconnu : confiance modérée ;
      // plus faible sans A/AAAA/MX, et plus encore sur une simple réponse SERVFAIL.
      confidence: r.rank <= 1 ? 0.5 : r.rank === 2 ? 0.4 : 0.3
    })
  }
  return out.list.length > 0
    ? withTruncated({ findings: out.list, status: 'ok', error: null }, out.dropped())
    : { findings: [], status: 'empty', error: null }
}
