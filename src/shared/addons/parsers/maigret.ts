// v2.0 — Analyseur de sortie de l'add-on « maigret » (maigret 0.6.6).
//
// Sortie lue (vérifiée sur la version épinglée, maigret/report.py generate_json_report) :
// `-J simple --folderoutput <out>` écrit `<out>/report_<cible>_simple.json`, un objet
//   { "<site>": { url_user, status: { site_name, status: "Claimed", ids: {…} }, … } }
// où seuls les comptes « Claimed » figurent. `ids` vient de l'extraction locale de la
// page (socid_extractor) : toutes les valeurs y sont des chaînes.
//
// Correspondance (une URL de profil = un groupe : le pivot puis ses détails) :
//  - url_user                        → profile_url (pivot, confiance 0,7)
//  - v2.0, APERÇU du profil, émis juste après le pivot (contrat partagé avec username_sites,
//    shared/profilePreview — jamais une entité, il habille la ligne / la fiche du compte ;
//    budget propre : il ne compte pas dans maxFindings, cf. parseUtil.findingCollector) :
//      ids.fullname / name / alternative_fullname (le premier non vide) → profile_display_name
//      ids.bio, sinon ids.description                                   → profile_bio
//      ids.image (http(s), sans identifiants ni port)                   → profile_image_url
//    (avant v2.0 : full_name → une fiche « personne », bio → un champ texte ; plus émis)
//  - ids.username / nickname         → username
//  - ids.location / city             → location ; ids.company → company
//  - ids.email (rare)                → email
//  - ids.url / link / website / links → url (http(s) seulement, ≤ 3 par site)
//  - liste blanche de détails (created_at, follower_count…) → champ texte
//  - le reste (autres images, empreintes, identifiants internes, clés « _… ») est ignoré.
// Un détail n'est émis QUE si le pivot du même site l'a été (sinon il atterrirait
// sur la graine). Maigret ne contre-vérifie pas : aucun `verification` (aucun badge).
// PUR, ne lève jamais ; clés PROPRES ; « __proto__ » ignoré.
import type { AddonParser, AddonParseResult } from '../types'
import {
  cap,
  findingCollector,
  httpUrlOrEmpty,
  isRecord,
  own,
  previewBudgetFor,
  safeJson,
  withPreviewTruncated,
  withTruncated
} from '../parseUtil'
import { cleanPreviewImageUrl, cleanPreviewText, isPlaceholderImageUrl, PREVIEW_FIELD, PREVIEW_LIMITS } from '../../profilePreview'

export const MAIGRET_PROFILE_CONFIDENCE = 0.7
export const MAIGRET_DETAIL_CONFIDENCE = 0.6
/** Champs (entités ou détails) au plus par site, pivot compris. */
export const MAIGRET_MAX_FIELDS_PER_SITE = 10
/** Sites lus au plus dans le rapport. */
const MAX_SITES = 5000
const MAX_VALUE = 500
const MAX_LINKS_PER_SITE = 3

const REPORT_NAME_RE = /(^|\/)report_[^/]*_simple\.json$/i
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** Clés d'ids du nom affiché (la première non vide gagne). */
const NAME_KEYS = ['fullname', 'name', 'alternative_fullname'] as const
/** Clés d'ids de la présentation (la première non vide gagne). */
const BIO_KEYS = ['bio', 'description'] as const
/** Longueur lue au plus d'un texte d'aperçu avant nettoyage (le nettoyage le coupe à 80 / 300). */
const PREVIEW_RAW_MAX = 4000

/** Clé d'ids → champ d'ENTITÉ (FINDING_FIELD_TO_ENTITY_TYPE). */
const ENTITY_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['username', 'username'],
  ['nickname', 'username'],
  ['location', 'location'],
  ['city', 'location'],
  ['company', 'company'],
  ['email', 'email']
]
/** Clés d'ids portant un lien sortant. */
const LINK_KEYS = ['url', 'link', 'website', 'links'] as const
/** Clé d'ids → champ « détail » (texte sur le profil). */
const DETAIL_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['created_at', 'created_at'],
  ['country', 'profile_country'],
  ['gender', 'gender'],
  ['follower_count', 'followers_count'],
  ['following_count', 'following_count'],
  ['is_verified', 'is_verified'],
  ['uid', 'site_user_id']
]

export const parseMaigret: AddonParser = (input, ctx): AddonParseResult => {
  const files = Array.isArray(input?.files) ? input.files : []
  const file = files.find((f) => typeof f?.name === 'string' && REPORT_NAME_RE.test(f.name) && typeof f.text === 'string')
  if (!file) return { findings: [], status: 'error', error: 'no-report' }
  const data = safeJson(file.text)
  if (!isRecord(data)) return { findings: [], status: 'error', error: 'bad-json' }

  // v2.0 — les aperçus de profil ont leur budget à eux : ils ne prennent jamais la place
  // d'un profil (le plafond maxFindings ne compte que les résultats ordinaires).
  const col = findingCollector(ctx.maxFindings, { previews: previewBudgetFor(ctx.maxFindings) })
  let sites = 0
  for (const key of Object.keys(data)) {
    if (sites >= MAX_SITES) break
    sites++
    if (FORBIDDEN_KEYS.has(key)) continue
    const entry = own(data, key)
    if (!isRecord(entry)) continue
    const status = own(entry, 'status')
    if (!isRecord(status) || own(status, 'status') !== 'Claimed') continue
    const url = httpUrlOrEmpty(own(entry, 'url_user')) || httpUrlOrEmpty(own(status, 'url'))
    if (url === '') continue // pas de pivot → aucun détail (jamais sur la graine)
    const site = cap(own(status, 'site_name'), 200).trim() || cap(key, 200)
    const pivot = { site, url, field: 'profile_url', value: url, confidence: MAIGRET_PROFILE_CONFIDENCE }
    // Plafond atteint : les profils suivants sont comptés (écartés), sans leurs détails.
    if (col.full()) {
      col.add(pivot)
      continue
    }
    // Profil gardé (même s'il remplit le plafond) : son aperçu suit, sur son propre budget.
    col.add(pivot)

    const ids = own(status, 'ids')
    if (!isRecord(ids)) continue
    let budget = MAIGRET_MAX_FIELDS_PER_SITE - 1
    const emit = (field: string, value: string): boolean => {
      if (budget <= 0 || value === '') return budget > 0
      budget--
      return col.add({ site, url, field, value, confidence: MAIGRET_DETAIL_CONFIDENCE })
    }
    // Aperçu du profil, juste après le pivot (même site, même URL) : nettoyé selon les
    // règles partagées ; compté dans le plafond de champs du site comme les autres, mais
    // jamais dans celui de l'add-on (un aperçu ne ferme pas la saisie du site).
    emit(PREVIEW_FIELD.displayName, firstPreviewText(ids, NAME_KEYS, PREVIEW_LIMITS.name))
    emit(PREVIEW_FIELD.bio, firstPreviewText(ids, BIO_KEYS, PREVIEW_LIMITS.bio))
    // Image générique du site (avatar par défaut, invité) : ce n'est pas une photo, rien n'est émis.
    const image = cleanPreviewImageUrl(own(ids, 'image'))
    emit(PREVIEW_FIELD.imageUrl, isPlaceholderImageUrl(image) ? '' : image)
    let open = budget > 0 && !col.full()
    for (const [k, field] of ENTITY_FIELDS) {
      if (!open) break
      const v = idText(ids, k)
      if (field === 'email' && !/^[^@\s]{1,64}@[^@\s]{1,253}$/.test(v)) continue
      open = emit(field, v)
    }
    let links = 0
    for (const k of LINK_KEYS) {
      if (!open) break
      for (const link of idLinks(own(ids, k))) {
        if (links >= MAX_LINKS_PER_SITE || !open) break
        if (link === url) continue
        links++
        open = emit('url', link)
      }
    }
    for (const [k, field] of DETAIL_FIELDS) {
      if (!open) break
      open = emit(field, idText(ids, k))
    }
  }
  return withPreviewTruncated(
    withTruncated({ findings: col.list, status: col.list.length > 0 ? 'ok' : 'empty', error: null }, col.dropped()),
    col.previewDropped()
  )
}

/** Premier texte d'aperçu non vide parmi `keys` (clés PROPRES, chaînes seulement), nettoyé ; '' sinon. */
function firstPreviewText(ids: Record<string, unknown>, keys: readonly string[], max: number): string {
  for (const key of keys) {
    const v = own(ids, key)
    if (typeof v !== 'string') continue
    const text = cleanPreviewText(v.slice(0, PREVIEW_RAW_MAX), max)
    if (text !== '') return text
  }
  return ''
}

/** Valeur texte d'une clé PROPRE d'ids (chaîne/nombre/booléen), bornée ; '' sinon. */
function idText(ids: Record<string, unknown>, key: string): string {
  const v = own(ids, key)
  if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') return ''
  return cap(v, MAX_VALUE).trim()
}

/**
 * Liens d'une valeur d'ids : chaîne (URL seule, ou liste façon Python « ['a', 'b'] »)
 * ou tableau JSON. Seules les URL http(s) sont gardées.
 */
function idLinks(value: unknown): string[] {
  const raw: unknown[] = Array.isArray(value)
    ? value.slice(0, 20)
    : typeof value === 'string'
      ? value.slice(0, 4000).match(/https?:\/\/[^\s'",\]]+/g)?.slice(0, 20) ?? []
      : []
  const out: string[] = []
  for (const r of raw) {
    const u = httpUrlOrEmpty(r)
    if (u !== '' && !out.includes(u)) out.push(u)
  }
  return out
}
