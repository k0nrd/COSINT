// v2.0 — Analyseur de sortie de l'add-on « holehe » (comptes associés à une adresse e-mail).
//
// Trois formats acceptés, du plus riche au plus pauvre (le premier présent l'emporte) :
//  1. lanceur COSINT (HOLEHE_RUNNER, entries/holehe.ts) : une ligne stdout
//     « COSINT-HOLEHE {json} » par site utilisé ou limité, puis
//     « COSINT-HOLEHE-SUMMARY {"checked":N,"used":U,"rate_limited":R} » ;
//  2. CSV amont `holehe_<horodatage>_<email>_results.csv` (holehe.core:main --csv) ;
//     colonne `others` = repr() Python d'un dict (lu par expression régulière) ;
//  3. texte amont « [+] domaine … » (si l'export CSV a échoué).
//
// Règles :
//  - site utilisé → champ DÉTAIL `registered_on` (valeur = domaine) sur la fiche de
//    l'e-mail : jamais une entité « domaine » par site ;
//  - données de récupération (emailrecovery / phoneNumber) → `recovery_email_hint` /
//    `recovery_phone_hint` UNIQUEMENT (détail texte), jamais `email` / `phone`, même
//    si la valeur paraît en clair ;
//  - un nom masqué (« J*** D*** ») → `name_hint` (détail), jamais `full_name` ;
//  - lignes limitées (rateLimit) : comptées, signalées dans `error`, aucun résultat.
//
// PUR, ne lève jamais ; clés PROPRES uniquement (own(), Map) ; plafond ctx.maxFindings.
import type { AddonParser, AddonParseResult, AddonRawFinding } from '../types'
import {
  cap,
  findFile,
  findingCollector,
  httpUrlOrEmpty,
  isRecord,
  own,
  parseCsvObjects,
  safeJson,
  splitLines,
  withTruncated
} from '../parseUtil'

const RUNNER_TAG = 'COSINT-HOLEHE '
const SUMMARY_TAG = 'COSINT-HOLEHE-SUMMARY '
const CSV_FILE_RE = /(^|\/)holehe_[^/]*_results\.csv$/
const TEXT_USED_RE = /^\[\+\] ([A-Za-z0-9.-]{1,253})(?:\s|$)/
const DOMAIN_RE = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const MASK_RE = /[*•●]/
/** Plafond de lignes « site » examinées (holehe en vérifie ~120). */
const MAX_ROWS = 2000
const MAX_VALUE = 300
/**
 * Longueur maximale d'une ligne du lanceur : un champ `others` volumineux ne doit pas
 * rendre la ligne JSON illisible (les valeurs retenues restent bornées par MAX_VALUE).
 */
const MAX_RUNNER_LINE = 64_000

interface HoleheRow {
  domain: string
  exists: boolean
  rateLimit: boolean
  frequentRateLimit: boolean
  emailRecovery: string[]
  phoneRecovery: string[]
  fullName: string
  created: string
}

function truthy(value: unknown): boolean {
  return value === true || value === 'True' || value === 'true'
}

function cleanDomain(value: unknown): string {
  const d = cap(value, 260).trim().toLowerCase()
  return DOMAIN_RE.test(d) ? d : ''
}

/** Chaînes non vides d'une valeur (chaîne ou liste), bornées ; « None » / « null » ignorés. */
function strings(value: unknown, max = 5): string[] {
  const list = Array.isArray(value) ? value.slice(0, max) : [value]
  const out: string[] = []
  for (const v of list) {
    const s = cap(v, MAX_VALUE).trim()
    if (s !== '' && s !== 'None' && s !== 'null' && s !== '[]') out.push(s)
  }
  return out
}

/** Valeur d'une clé dans le repr() Python d'un dict (« 'Clé': 'valeur' »), ou ''. */
function fromPyRepr(repr: string, key: string): string {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`'${k}'\\s*:\\s*'((?:[^'\\\\]|\\\\.){0,${MAX_VALUE}})'`).exec(repr)
  return m ? m[1].replace(/\\(.)/g, '$1') : ''
}

function rowFromJson(obj: Record<string, unknown>): HoleheRow {
  const others = own(obj, 'others')
  let fullName = ''
  let created = ''
  if (isRecord(others)) {
    fullName = cap(own(others, 'FullName'), MAX_VALUE).trim()
    created = cap(own(others, 'Date, time of the creation'), 100).trim()
  }
  return {
    domain: cleanDomain(own(obj, 'domain')),
    exists: own(obj, 'exists') === true,
    rateLimit: own(obj, 'rateLimit') === true,
    frequentRateLimit: own(obj, 'frequent_rate_limit') === true,
    emailRecovery: strings(own(obj, 'emailrecovery')),
    phoneRecovery: strings(own(obj, 'phoneNumber')),
    fullName,
    created
  }
}

function rowFromCsv(m: Map<string, string>): HoleheRow {
  const others = (m.get('others') ?? '').slice(0, 4000)
  return {
    domain: cleanDomain(m.get('domain')),
    exists: truthy(m.get('exists')),
    rateLimit: truthy(m.get('ratelimit')),
    frequentRateLimit: truthy(m.get('frequent_rate_limit')),
    emailRecovery: strings(m.get('emailrecovery')),
    phoneRecovery: strings(m.get('phonenumber')),
    fullName: fromPyRepr(others, 'FullName').trim(),
    created: fromPyRepr(others, 'Date, time of the creation').trim().slice(0, 100)
  }
}

/** Résultats d'un site utilisé. Renvoie false quand le plafond est atteint. */
function addRow(add: (f: AddonRawFinding) => boolean, row: HoleheRow): boolean {
  if (!row.exists || row.domain === '') return true
  const site = row.domain
  const url = `https://${row.domain}`
  if (!add({ site, url, field: 'registered_on', value: row.domain, confidence: row.frequentRateLimit ? 0.5 : 0.6 })) {
    return false
  }
  for (const hint of row.emailRecovery) {
    if (!add({ site, url, field: 'recovery_email_hint', value: `${hint} (${site})`, confidence: 0.4 })) return false
  }
  for (const hint of row.phoneRecovery) {
    if (!add({ site, url, field: 'recovery_phone_hint', value: `${hint} (${site})`, confidence: 0.4 })) return false
  }
  if (row.fullName !== '') {
    // Gravatar : « Nom affiché / https://gravatar.com/… ».
    let name = row.fullName
    const sep = name.lastIndexOf(' / ')
    if (sep > 0) {
      const profile = httpUrlOrEmpty(name.slice(sep + 3).trim())
      if (profile !== '') {
        name = name.slice(0, sep).trim()
        if (!add({ site, url: profile, field: 'profile_url', value: profile, confidence: 0.6 })) return false
      }
    }
    if (name !== '' && name !== 'None') {
      const masked = MASK_RE.test(name)
      const field = masked ? 'name_hint' : 'full_name'
      const value = masked ? `${name} (${site})` : name
      if (!add({ site, url, field, value, confidence: masked ? 0.3 : 0.5 })) return false
    }
  }
  if (row.created !== '') {
    if (!add({ site, url, field: 'account_created', value: `${row.created} (${site})`, confidence: 0.6 })) return false
  }
  return true
}

function finish(
  list: AddonRawFinding[],
  stats: { checked: number; limited: number; rows: number; unreadable?: number; dropped?: number; used?: number },
  source: 'runner' | 'csv' | 'text'
): AddonParseResult {
  const checked = Math.max(stats.checked, stats.rows)
  const unreadable = stats.unreadable ?? 0
  const notes: string[] = []
  if (stats.limited > 0) notes.push(`rate-limited ${stats.limited}/${checked}`)
  // Ligne du lanceur illisible (tronquée ou JSON invalide) : un site a été perdu.
  if (unreadable > 0) notes.push(`unreadable-lines ${unreadable}`)
  const note = notes.length > 0 ? notes.join(', ') : null
  // Plus de la moitié des sites n'ont pas répondu (« trop de requêtes »)…
  const mostlyLimited = checked > 0 && stats.limited * 2 > checked
  // … ou des lignes perdues : résultat partiel.
  const partial = mostlyLimited || unreadable > 0
  // Au moins 90 % des sites limités : le site bloque vraiment (quota). Seuil fixé par le
  // propriétaire le 10/12 : une exécution normale en compte déjà 65 % (capture réelle : 76 sur 117).
  const quotaBlocked = checked > 0 && stats.limited * 10 >= checked * 9
  if (list.length > 0) {
    return withTruncated({ findings: list, status: partial ? 'degraded' : 'ok', error: note }, stats.dropped ?? 0)
  }
  // T-0037 : sans aucun résultat, au moins 90 % de sites limités n'est pas « rien trouvé » : le site
  // bloque (quota). Statut « bloqué », raison `rate_limit` ; le détail « rate-limited N/M » est gardé
  // dans `error`. Entre la moitié et 90 %, et les lignes perdues seules : « degraded » (résultat
  // partiel), comme avant T-0037 ; une minorité limitée : « empty ».
  // Jamais « bloqué » si un compte a pu être trouvé puis perdu : le résumé du lanceur annonce des
  // sites utilisés (`used` > 0) alors qu'aucun résultat n'est lisible, ou une ligne est illisible.
  // NB (relecture) : le lanceur range TOUTE exception d'un module (réseau coupé, module périmé) dans
  // `rateLimit`. Le seuil de 90 % est à revérifier aux essais réels (T-0021, notes/T-0037.md).
  if (quotaBlocked && unreadable === 0 && (stats.used ?? 0) === 0) {
    return { findings: [], status: 'blocked', blockedReason: 'rate_limit', error: note }
  }
  if (partial) return { findings: [], status: 'degraded', error: note }
  return { findings: [], status: 'empty', error: source === 'text' ? null : note }
}

export const parseHolehe: AddonParser = (input, ctx) => {
  const col = findingCollector(ctx.maxFindings)
  const stdout = typeof input.stdout === 'string' ? input.stdout : ''
  const lines = splitLines(stdout, 100_000, MAX_RUNNER_LINE)

  // 1. Lanceur COSINT (JSON par ligne).
  let runnerSeen = false
  let unreadable = 0
  let summary: { checked: number; limited: number; used: number } | null = null
  let rows = 0
  let limited = 0
  for (const raw of lines) {
    const line = raw.trim()
    if (line.startsWith(SUMMARY_TAG)) {
      runnerSeen = true
      const s = safeJson(line.slice(SUMMARY_TAG.length))
      if (isRecord(s)) {
        const checked = own(s, 'checked')
        const rl = own(s, 'rate_limited')
        const used = own(s, 'used')
        summary = {
          checked: typeof checked === 'number' && Number.isFinite(checked) ? Math.max(0, Math.min(checked, 100_000)) : 0,
          limited: typeof rl === 'number' && Number.isFinite(rl) ? Math.max(0, Math.min(rl, 100_000)) : 0,
          used: typeof used === 'number' && Number.isFinite(used) ? Math.max(0, Math.min(used, 100_000)) : 0
        }
      }
      continue
    }
    if (!line.startsWith(RUNNER_TAG)) continue
    runnerSeen = true
    if (rows >= MAX_ROWS) continue
    const obj = safeJson(line.slice(RUNNER_TAG.length))
    if (!isRecord(obj)) {
      // Jamais ignorée en silence : le résultat sera « degraded ».
      unreadable++
      continue
    }
    rows++
    const row = rowFromJson(obj)
    if (row.rateLimit && !row.exists) limited++
    // Au-delà du plafond, addRow compte les résultats écartés (col.dropped()).
    addRow(col.add, row)
  }
  if (runnerSeen) {
    return finish(
      col.list,
      {
        checked: summary?.checked ?? 0,
        limited: summary?.limited ?? limited,
        rows,
        unreadable,
        dropped: col.dropped(),
        used: summary?.used
      },
      'runner'
    )
  }

  // 2. CSV amont.
  const files = Array.isArray(input.files) ? input.files : []
  const csv = findFile(files, CSV_FILE_RE)
  if (csv && typeof csv.text === 'string' && csv.text.trim() !== '') {
    const objs = parseCsvObjects(csv.text, MAX_ROWS)
    if (objs.length > 0 && objs[0].has('domain')) {
      for (const m of objs) {
        const row = rowFromCsv(m)
        if (row.rateLimit && !row.exists) limited++
        addRow(col.add, row)
      }
      return finish(col.list, { checked: objs.length, limited, rows: objs.length, dropped: col.dropped() }, 'csv')
    }
  }

  // 3. Texte amont « [+] domaine ».
  let textSeen = false
  for (const raw of lines) {
    const m = TEXT_USED_RE.exec(raw.trim())
    if (!m) continue
    const domain = cleanDomain(m[1])
    if (domain === '') continue
    textSeen = true
    col.add({ site: domain, url: `https://${domain}`, field: 'registered_on', value: domain, confidence: 0.5 })
  }
  if (textSeen || /\bwebsites checked in\b/.test(stdout)) {
    return finish(col.list, { checked: 0, limited: 0, rows: 0, dropped: col.dropped() }, 'text')
  }

  return { findings: [], status: 'error', error: 'no-output' }
}
