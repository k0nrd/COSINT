// v2.0 — Contre-vérification des résultats d'un add-on de recherche de pseudonyme.
//
// Problème : Sherlock annonce « trouvé » sur des sites dont la détection est cassée (page
// d'erreur sans le message attendu, page de blocage…) — beaucoup de faux positifs.
//
// Principe (AUCUNE requête faite par COSINT : l'outil installé est relancé) :
//  1. signal GRATUIT du premier passage : une ligne « Claimed » dont le code HTTP dit
//     « cette page n'existe pas » (404, 410 et autres 4xx) n'est pas une page de profil
//     → « douteux », sans requête de plus. Un code de BLOCAGE (401, 403, 407, 408, 425,
//     429, 5xx) ne dit rien du compte : le site n'a pas répondu à la question → « non
//     vérifié », et pas de seconde requête vers un site qui vient de refuser la première.
//     Vérifié sur sherlock_project/sherlock.py 0.16.2 : seule la détection par message
//     (errorType « message ») peut dire « Claimed » sur une réponse 4xx/5xx — le message
//     « utilisateur introuvable » attendu n'était simplement pas dans la page d'erreur.
//     Sortie réelle « torvalds » (tests/fixtures) : 3 lignes sur 25, toutes en 404.
//  2. second passage : même outil, restreint aux sites restants (`--site=<nom>`), sur un
//     pseudonyme IMPOSSIBLE (12 lettres aléatoires). Un site qui « trouve » aussi ce
//     pseudonyme répond « trouvé » à n'importe quoi → « douteux ». Un site qui trouve le
//     vrai pseudonyme et PAS l'impossible → « confirmé ». Tout le reste (site injoignable,
//     bloqué, pseudonyme refusé par la règle du site, ligne absente) → « non vérifié ».
//
// Ce que « confirmé » ne dit PAS : que le compte appartient à la personne recherchée (un
// homonyme peut l'avoir créé). D'où une confiance de 0,8 et non 1.
//
// Signaux étudiés et NON retenus (sherlock 0.16.2) : la méthode de détection du site
// n'est écrite dans aucune sortie (ni CSV, ni --print-all, ni xlsx) — elle n'existe que
// dans le data.json du paquet ; `response_time_s` ne distingue rien.
//
// Fichier PUR : ne lève jamais, clés propres, tout est borné.
import type {
  AddonCatalogEntry,
  AddonOutputFile,
  AddonParseResult,
  AddonRawFinding,
  VerificationState,
  VerificationStatus,
  VerificationSummary
} from './types'
import { VERIFICATION_STATES, VERIFICATION_STATUSES } from './types'
import { httpUrlOrEmpty, parseCsvObjects } from './parseUtil'

/**
 * Confiance après contre-vérification (0..1).
 *  - confirmé 0,8 : la détection du site distingue ce pseudonyme d'un pseudonyme qui
 *    n'existe pas ; reste le risque d'homonyme et d'une réponse incohérente du site ;
 *  - douteux 0,1 : le site « trouve » n'importe quoi, ou a répondu par une page d'erreur ;
 *    pas 0, parce que le compte peut exister quand même (seule la preuve manque) ;
 *  - non vérifié : confiance de l'analyseur inchangée (0,5 pour Sherlock).
 */
export const COUNTER_CHECK_CONFIDENCE: Readonly<Record<Exclude<VerificationStatus, 'unchecked'>, number>> = {
  confirmed: 0.8,
  doubtful: 0.1
}

export function isVerificationStatus(value: unknown): value is VerificationStatus {
  return typeof value === 'string' && (VERIFICATION_STATUSES as readonly string[]).includes(value)
}

export function isVerificationState(value: unknown): value is VerificationState {
  return typeof value === 'string' && (VERIFICATION_STATES as readonly string[]).includes(value)
}

/**
 * Longueur du pseudonyme impossible. 12 lettres minuscules = 26^12 ≈ 9,5 × 10^16
 * possibilités (≈ 56 bits) : aucune chance réaliste de tomber sur un compte existant.
 * Mesuré sur le data.json de sherlock 0.16.2 (95 sites ont une règle `regexCheck`) : 12
 * lettres sans chiffre ne sont refusées que par UN site (ResearchGate) ; avec des
 * chiffres, 4 sites refusent ; à 16 caractères, 5 ; à 24, 14 (pseudonymes plafonnés à
 * 15-20 caractères). Un site qui refuse le pseudonyme reste « non vérifié ».
 */
export const IMPOSSIBLE_USERNAME_LENGTH = 12
const IMPOSSIBLE_USERNAME_RE = /^[a-z]{12}$/
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'

/**
 * Pseudonyme impossible : IMPOSSIBLE_USERNAME_LENGTH lettres tirées uniformément
 * (rejet des octets ≥ 234 : aucun biais de modulo). `randomBytes` vient du main
 * (node:crypto) ; une source défaillante (trop courte, constante hors plage) → null,
 * jamais un pseudonyme prévisible ni une boucle sans fin.
 */
export function impossibleUsername(randomBytes: (size: number) => Uint8Array): string | null {
  let out = ''
  for (let round = 0; round < 8 && out.length < IMPOSSIBLE_USERNAME_LENGTH; round++) {
    let bytes: Uint8Array
    try {
      bytes = randomBytes(64)
    } catch {
      return null
    }
    if (!(bytes instanceof Uint8Array)) return null
    for (const byte of bytes) {
      if (byte >= 234) continue
      out += ALPHABET[byte % 26]
      if (out.length === IMPOSSIBLE_USERNAME_LENGTH) break
    }
  }
  return IMPOSSIBLE_USERNAME_RE.test(out) ? out : null
}

export function isImpossibleUsername(value: unknown): value is string {
  return typeof value === 'string' && IMPOSSIBLE_USERNAME_RE.test(value)
}

/**
 * Nom de site passé à l'outil (`--site=<nom>`). Il vient de la SORTIE de l'outil : liste
 * blanche stricte (lettres, chiffres, espace et . _ + ! ( ) & ' -), 100 caractères au
 * plus. Les 481 noms du data.json de sherlock 0.16.2 la respectent.
 */
const SITE_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._+!()&'-]{0,99}$/u

export function isCounterCheckSite(value: unknown): value is string {
  return typeof value === 'string' && SITE_NAME_RE.test(value) && value.trim() === value
}

/** Un résultat « trouvé » du premier passage, tel que l'outil l'a écrit. */
export interface CounterHit {
  /** Nom du site pour l'outil (colonne `name`). */
  site: string
  /** URL du profil, normalisée comme par l'analyseur (clé de rapprochement). */
  url: string
  /** Code HTTP de la réponse ; null s'il est absent ou illisible. */
  httpStatus: number | null
}

const CSV_NAME_RE = /(^|\/)[^/]+\.csv$/i
const MAX_CSV_ROWS = 5000

function csvOf(files: readonly AddonOutputFile[] | undefined): string | null {
  if (!Array.isArray(files)) return null
  const csv = files.find((f) => typeof f?.name === 'string' && CSV_NAME_RE.test(f.name) && typeof f.text === 'string')
  return csv ? csv.text : null
}

function httpStatusOf(value: string | undefined): number | null {
  const text = (value ?? '').trim()
  if (!/^\d{3}$/.test(text)) return null
  return Number(text)
}

/** Lignes « Claimed » du CSV de Sherlock (premier passage). Sans CSV : aucune. */
export function sherlockHits(files: readonly AddonOutputFile[] | undefined): CounterHit[] {
  const text = csvOf(files)
  if (text === null) return []
  const hits: CounterHit[] = []
  for (const row of parseCsvObjects(text, MAX_CSV_ROWS)) {
    if ((row.get('exists') ?? '').trim() !== 'Claimed') continue
    const url = httpUrlOrEmpty(row.get('url_user'))
    if (url === '') continue
    hits.push({ site: (row.get('name') ?? '').trim(), url, httpStatus: httpStatusOf(row.get('http_status')) })
  }
  return hits
}

/** Réponse d'un site au pseudonyme impossible. */
export type CounterVerdict =
  | 'found' // le site « trouve » le pseudonyme impossible : détection cassée
  | 'absent' // le site répond bien « introuvable »
  | 'unknown' // erreur, blocage, pseudonyme refusé par le site : on ne sait pas

/**
 * Codes HTTP qui ne prouvent PAS une absence : accès refusé, limitation de débit, délai,
 * erreur du serveur. Une détection par code HTTP y lirait « introuvable » alors que le
 * site n'a simplement pas répondu à la question → « non vérifié » plutôt que « confirmé ».
 */
function isBlockedStatus(status: number | null): boolean {
  if (status === null) return true
  return status < 200 || status === 401 || status === 403 || status === 407 || status === 408 || status === 425 || status === 429 || status >= 500
}

/** Code HTTP d'erreur ou hors norme (≥ 400 ou < 200) ; un code absent n'en est pas un. */
function isErrorStatus(status: number | null): boolean {
  return status !== null && (status >= 400 || status < 200)
}

/**
 * Verdicts du second passage de Sherlock (`--print-all --csv` : TOUTES les lignes, colonne
 * `exists` = Claimed | Available | Unknown | Illegal | WAF), par nom de site en
 * minuscules. null si le CSV manque ou n'a pas les colonnes attendues. Une ligne qui ne
 * porte pas le pseudonyme impossible attendu est ignorée.
 */
export function sherlockVerdicts(
  files: readonly AddonOutputFile[] | undefined,
  username: string
): Map<string, CounterVerdict> | null {
  const text = csvOf(files)
  if (text === null || !isImpossibleUsername(username)) return null
  const rows = parseCsvObjects(text, MAX_CSV_ROWS)
  if (rows.length === 0) return null
  if (!rows[0].has('name') || !rows[0].has('exists') || !rows[0].has('username')) return null
  const verdicts = new Map<string, CounterVerdict>()
  for (const row of rows) {
    if ((row.get('username') ?? '').trim() !== username) continue
    const site = (row.get('name') ?? '').trim().toLowerCase()
    if (site === '') continue
    const exists = (row.get('exists') ?? '').trim()
    const status = httpStatusOf(row.get('http_status'))
    let verdict: CounterVerdict = 'unknown'
    // « Claimed » sur une page d'erreur ou de blocage (429, 403, 503, mais aussi 404) : le
    // site n'a PAS servi au pseudonyme impossible la page qu'il a servie au vrai (les sites
    // revérifiés avaient tous répondu sans erreur au premier passage). Ce n'est pas la
    // preuve d'une détection cassée → « on ne sait pas », jamais « douteux ».
    if (exists === 'Claimed') verdict = isErrorStatus(status) ? 'unknown' : 'found'
    else if (exists === 'Available' && !isBlockedStatus(status)) verdict = 'absent'
    // Un site écrit deux fois : le doute l'emporte (found > unknown > absent).
    const previous = verdicts.get(site)
    if (previous === 'found' || (previous === 'unknown' && verdict === 'absent')) continue
    verdicts.set(site, verdict)
  }
  return verdicts
}

/** Résultats « trouvé » du premier passage d'un add-on contre-vérifiable ([] sinon). */
export function counterCheckHits(entry: AddonCatalogEntry, files: readonly AddonOutputFile[] | undefined): CounterHit[] {
  if (!entry.counterCheck) return []
  return entry.id === 'sherlock' ? sherlockHits(files) : []
}

/** Verdicts du second passage (null = rapport absent ou illisible). */
export function counterCheckVerdicts(
  entry: AddonCatalogEntry,
  files: readonly AddonOutputFile[] | undefined,
  username: string
): Map<string, CounterVerdict> | null {
  if (!entry.counterCheck) return null
  return entry.id === 'sherlock' ? sherlockVerdicts(files, username) : null
}

/**
 * true si le premier passage a reçu, pour ce « trouvé », une page d'erreur qui dit « cette
 * page n'existe pas » (404, 410…) : pas une page de profil → « douteux ».
 */
export function isErrorPageHit(hit: CounterHit): boolean {
  return isErrorStatus(hit.httpStatus) && !isBlockedStatus(hit.httpStatus)
}

/**
 * true si le premier passage a été BLOQUÉ pour ce « trouvé » (accès refusé, limitation de
 * débit, délai, erreur du serveur) : le « trouvé » ne prouve rien, ni dans un sens ni dans
 * l'autre → « non vérifié », sans seconde requête (elle serait bloquée de même).
 */
export function isBlockedHit(hit: CounterHit): boolean {
  return isErrorStatus(hit.httpStatus) && isBlockedStatus(hit.httpStatus)
}

export interface CounterCheckPlan {
  /** Sites à revérifier (noms exacts de l'outil, sans doublon, ≤ maxSites). */
  sites: string[]
  /** Résultats retenus mais non revérifiables (nom de site refusé, au-delà de maxSites, absents du CSV). */
  skipped: number
}

/**
 * Sites à revérifier : ceux des résultats RETENUS (un profil écarté par le plafond de
 * l'add-on n'est pas revérifié), hors pages d'erreur (déjà « douteux », aucune requête
 * de plus) et hors réponses bloquées (« non vérifié », aucune requête de plus), dont le
 * nom passe la liste blanche, dans l'ordre de l'outil.
 */
export function planCounterCheck(
  entry: AddonCatalogEntry,
  hits: readonly CounterHit[],
  findings: readonly AddonRawFinding[]
): CounterCheckPlan {
  const max = Math.max(0, Math.floor(entry.counterCheck?.maxSites ?? 0))
  const kept = new Set<string>()
  for (const finding of findings) if (finding.field === 'profile_url') kept.add(finding.url)
  const byUrl = new Map<string, CounterHit>()
  for (const hit of hits) if (!byUrl.has(hit.url)) byUrl.set(hit.url, hit)
  const sites: string[] = []
  const seen = new Set<string>()
  let skipped = 0
  for (const url of kept) {
    const hit = byUrl.get(url)
    if (!hit) {
      skipped++
      continue
    }
    if (isErrorPageHit(hit)) continue
    if (isBlockedHit(hit)) {
      skipped++
      continue
    }
    const key = hit.site.toLowerCase()
    if (seen.has(key)) continue
    if (!isCounterCheckSite(hit.site) || sites.length >= max) {
      skipped++
      continue
    }
    seen.add(key)
    sites.push(hit.site)
  }
  return { sites, skipped }
}

/**
 * argv du second passage (sans interpréteur ni point d'entrée). null si le gabarit ou
 * une valeur est invalide : `{sites}` exactement une fois, `{target}` exactement une fois
 * et précédé de « -- », pseudonyme = pseudonyme impossible, chaque site sur liste blanche.
 * Un site est passé en UN élément `<option>=<nom>` : jamais lu comme une autre option.
 */
export function buildCounterCheckArgv(
  entry: AddonCatalogEntry,
  values: { outDir: string; username: string; sites: readonly string[] }
): string[] | null {
  const spec = entry.counterCheck
  if (!spec) return null
  if (typeof values.outDir !== 'string' || values.outDir === '') return null
  if (!isImpossibleUsername(values.username)) return null
  if (!Array.isArray(values.sites) || values.sites.length === 0 || values.sites.length > spec.maxSites) return null
  if (!values.sites.every(isCounterCheckSite)) return null
  if (!/^--[a-z][a-z-]{1,30}$/.test(spec.siteOption)) return null
  const argv = spec.argv
  if (argv.filter((a) => a === '{sites}').length !== 1 || argv.filter((a) => a === '{target}').length !== 1) return null
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const element = argv[i]
    if (typeof element !== 'string' || element === '') return null
    if (element === '{sites}') {
      for (const site of values.sites) out.push(`${spec.siteOption}=${site}`)
    } else if (element === '{target}') {
      if (argv[i - 1] !== '--') return null
      out.push(values.username)
    } else if (element === '{outDir}') {
      out.push(values.outDir)
    } else {
      if (element.includes('{') || element.includes('}') || /[\n\r\0]/.test(element)) return null
      out.push(element)
    }
  }
  return out
}

/**
 * Pose le verdict et la confiance sur chaque résultat « profil » :
 *  - page d'erreur (404, 410…) au premier passage → douteux ;
 *  - premier passage bloqué (403, 429, 5xx…) → non vérifié, quoi que dise le second ;
 *  - le site « trouve » le pseudonyme impossible → douteux ;
 *  - le site ne le trouve pas → confirmé ;
 *  - sinon (pas de second passage, site injoignable, résultat absent du CSV) → non vérifié,
 *    confiance inchangée.
 * `verdicts` null = pas de second passage exploitable. Ne mute rien.
 */
export function applyCounterCheck(
  result: AddonParseResult,
  hits: readonly CounterHit[],
  verdicts: ReadonlyMap<string, CounterVerdict> | null,
  state: VerificationState
): { result: AddonParseResult; summary: VerificationSummary } {
  const byUrl = new Map<string, CounterHit>()
  for (const hit of hits) if (!byUrl.has(hit.url)) byUrl.set(hit.url, hit)
  const summary: VerificationSummary = { state, confirmed: 0, doubtful: 0, unchecked: 0 }
  const findings = result.findings.map((finding): AddonRawFinding => {
    if (finding.field !== 'profile_url') return finding
    const hit = byUrl.get(finding.url)
    let status: VerificationStatus = 'unchecked'
    if (hit) {
      if (isErrorPageHit(hit)) status = 'doubtful'
      else if (!isBlockedHit(hit)) {
        const verdict = verdicts?.get(hit.site.toLowerCase())
        if (verdict === 'found') status = 'doubtful'
        else if (verdict === 'absent') status = 'confirmed'
      }
    }
    summary[status]++
    return status === 'unchecked'
      ? { ...finding, verification: status }
      : { ...finding, verification: status, confidence: COUNTER_CHECK_CONFIDENCE[status] }
  })
  return { result: { ...result, findings }, summary }
}
