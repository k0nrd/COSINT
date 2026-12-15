// v2.0 — Analyseur de sortie de l'add-on « sherlock » (sherlock-project 0.16.2).
//
// Sortie lue (vérifiée sur la version épinglée, sherlock_project/sherlock.py) :
//  - `--csv --folderoutput <out>` écrit `<out>/<cible>.csv`, colonnes
//    username,name,url_main,url_user,exists,http_status,response_time_s ;
//    avec `--print-found` (sans --print-all) seules les lignes « Claimed » sont écrites,
//    mais on refiltre quand même sur exists == "Claimed" ;
//  - repli si le CSV manque (outil interrompu avant l'écriture) : lignes stdout
//    « [+] <site>: <url> » (séquences ANSI/OSC retirées) → statut 'degraded'.
//
// Sherlock a beaucoup de faux positifs : confiance 0,5 (un profil = un pivot à vérifier).
// PUR, ne lève jamais ; clés PROPRES (Map de parseCsvObjects) ; plafond ctx.maxFindings.
import type { AddonParser, AddonParseResult } from '../types'
import { findingCollector, httpUrlOrEmpty, parseCsvObjects, splitLines, withTruncated } from '../parseUtil'

/** Confiance d'un profil Sherlock (taux de faux positifs élevé). */
export const SHERLOCK_CONFIDENCE = 0.5

const CSV_NAME_RE = /(^|\/)[^/]+\.csv$/i
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]/g
const FOUND_LINE_RE = /^\[\+\]\s+(.{1,200}?):\s+(https?:\/\/\S+)\s*$/

export const parseSherlock: AddonParser = (input, ctx): AddonParseResult => {
  const files = Array.isArray(input?.files) ? input.files : []
  const col = findingCollector(ctx.maxFindings)
  const csv = files.find((f) => typeof f?.name === 'string' && CSV_NAME_RE.test(f.name) && typeof f.text === 'string')

  if (csv) {
    const rows = parseCsvObjects(csv.text, 5000)
    const header = rows.length > 0 ? rows[0] : null
    // CSV présent mais sans les colonnes attendues : sortie non reconnue.
    if (rows.length > 0 && header && (!header.has('url_user') || !header.has('exists'))) {
      return { findings: [], status: 'error', error: 'bad-csv' }
    }
    // Au-delà du plafond, la lecture continue : les profils écartés sont comptés.
    for (const row of rows) {
      if ((row.get('exists') ?? '').trim() !== 'Claimed') continue
      const url = httpUrlOrEmpty(row.get('url_user'))
      if (url === '') continue
      const site = (row.get('name') ?? '').trim() || hostOf(url)
      col.add({ site, url, field: 'profile_url', value: url, confidence: SHERLOCK_CONFIDENCE })
    }
    return withTruncated({ findings: col.list, status: col.list.length > 0 ? 'ok' : 'empty', error: null }, col.dropped())
  }

  // Repli : stdout « [+] Site: URL ».
  const stdout = typeof input?.stdout === 'string' ? input.stdout : ''
  let seen = 0
  for (const raw of splitLines(stdout, 20_000)) {
    const m = FOUND_LINE_RE.exec(raw.replace(ANSI_RE, '').trim())
    if (!m) continue
    seen++
    const url = httpUrlOrEmpty(m[2])
    if (url === '') continue
    col.add({ site: m[1].trim(), url, field: 'profile_url', value: url, confidence: SHERLOCK_CONFIDENCE })
  }
  if (col.list.length > 0) {
    return withTruncated({ findings: col.list, status: 'degraded', error: 'csv-missing' }, col.dropped())
  }
  return { findings: [], status: 'error', error: seen > 0 ? 'no-valid-url' : 'no-output' }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
