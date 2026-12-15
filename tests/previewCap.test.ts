/**
 * v2.0 — aperçus de profil (`profile_display_name`, `profile_bio`, `profile_image_url`) et
 * plafonds de résultats : ils ne prennent jamais la place d'une ligne trouvée et ne sont
 * jamais comptés comme des résultats manquants (`truncated`), du rapport du moteur
 * (parseLookupReport) comme des add-ons (runAddonParser, collecteur de Maigret).
 *
 * Tests PURS, rapports INVENTÉS (aucun vrai site, aucune requête).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { isPreviewFindingField, MODULE_LIMITS, parseLookupReport, type LookupReport } from '@shared/cosintModules'
import { addonById } from '@shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '@shared/addonParsers'
import { findingCollector, previewBudgetFor } from '@shared/addons/parseUtil'
import { makeEntityNode } from '@/sync/boardOps'
import { planModuleRun } from '@/lib/resultLists'
import { setLocale } from '@/i18n'

beforeEach(() => setLocale('fr'))

const SLUG = 'username_sites'
const SUMMARY = '2026-11-22 14:02 UTC — 151 sites vérifiés · trouvés'
const url = (i: number): string => `https://site${String(i).padStart(3, '0')}.example/god`

type Raw = Record<string, unknown>
const raw = (i: number, field: string, value: string, extra: Raw = {}): Raw => ({
  site: `Site ${i}`,
  url: url(i),
  field,
  value,
  confidence: 0.7,
  source: `${SLUG}@1.1.0`,
  fetched_at: '2026-11-22T14:02:00Z',
  verification: i % 2 ? 'confirmed' : 'unchecked',
  ...extra
})

/** Forme de username_sites 1.1.0 : les hits (profil + catégorie), la synthèse, puis les aperçus (F4). */
function engineJson(hits: number, previews = true): string {
  const findings: Raw[] = []
  for (let i = 0; i < hits; i++) findings.push(raw(i, 'profile_url', url(i)), raw(i, 'site_category', 'social'))
  findings.push({ site: SLUG, url: '', field: 'lookup_summary', value: SUMMARY, confidence: 0.5, source: 's', fetched_at: 'x' })
  if (previews) {
    for (let i = 0; i < hits; i++) {
      findings.push(
        raw(i, 'profile_display_name', `Alex ${i}`),
        raw(i, 'profile_bio', `Bio ${i}`),
        raw(i, 'profile_image_url', `https://img.example/${i}.png`)
      )
    }
  }
  return JSON.stringify({
    target: { kind: 'username', value: 'god' },
    run_id: 'r',
    duration_s: 1,
    total_findings: findings.length,
    outcomes: [{ slug: SLUG, version: '1.1.0', status: 'ok', duration_s: 1, error: null, blocked_reason: null, findings }]
  })
}

function plan(report: LookupReport, slug = SLUG, target = 'god') {
  const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: target }, 'alice')
  return planModuleRun(seed, report, [seed], 'alice', { moduleNames: { [slug]: 'X' } })
}

describe('rapport du moteur : aperçus hors du plafond de 500', () => {
  it('150 hits × 3 aperçus (751 résultats) : chaque compte garde son aperçu, rien n’est « non transmis »', () => {
    const report = parseLookupReport(engineJson(150))!
    const outcome = report.outcomes[0]
    expect(outcome.findings).toHaveLength(751)
    expect(outcome.truncated).toBeUndefined()
    expect(outcome.previewTruncated).toBeUndefined()
    expect(report.truncatedFindings).toBeUndefined()
    expect(report.totalFindings).toBe(751)
    // Ordre de l'outil conservé : hits, synthèse, aperçus.
    expect(outcome.findings[300].field).toBe('lookup_summary')
    expect(outcome.findings[301].field).toBe('profile_display_name')

    const card = plan(report).cardNodes[0]
    const list = card.results!
    expect(list.items).toHaveLength(150)
    expect(list.items.every((row) => row.displayName && row.bio && row.imageUrl)).toBe(true)
    expect(list.truncated).toBe(0)
    expect(list.summary).toBe(SUMMARY)
  })

  it('des HITS coupés restent comptés dans `truncated` ; les aperçus de ces hits, à part', () => {
    // 300 hits : 601 résultats ordinaires (500 gardés, 101 coupés), 900 aperçus.
    const outcome = parseLookupReport(engineJson(300))!.outcomes[0]
    expect(outcome.truncated).toBe(101)
    const kept = outcome.findings.filter((f) => !isPreviewFindingField(f.field))
    expect(kept).toHaveLength(MODULE_LIMITS.maxFindingsPerRun)
    // Hits 0..249 gardés → leurs 750 aperçus aussi ; ceux des hits 250..299 sont écartés.
    expect(outcome.findings.filter((f) => isPreviewFindingField(f.field))).toHaveLength(750)
    expect(outcome.previewTruncated).toBe(150)
    const keptUrls = new Set(kept.map((f) => f.url))
    expect(outcome.findings.every((f) => keptUrls.has(f.url) || f.url === '')).toBe(true)
  })

  it('au plus 3 aperçus par ligne ; un aperçu sans ligne gardée est écarté ; jamais dans `truncated`', () => {
    const findings = [
      raw(1, 'profile_url', url(1)),
      raw(1, 'profile_display_name', 'Alex'),
      raw(1, 'profile_display_name', 'Alex bis'),
      raw(1, 'profile_bio', 'Bio'),
      raw(1, 'profile_image_url', 'https://img.example/1.png'),
      raw(9, 'profile_bio', 'Orpheline'),
      { ...raw(2, 'profile_bio', 'Sans URL'), url: '' }
    ]
    const json = JSON.stringify({
      target: { kind: 'username', value: 'god' },
      outcomes: [{ slug: SLUG, status: 'ok', findings }]
    })
    const outcome = parseLookupReport(json)!.outcomes[0]
    expect(outcome.findings.map((f) => f.value)).toEqual([url(1), 'Alex', 'Alex bis', 'Bio'])
    expect(outcome.previewTruncated).toBe(3)
    expect(outcome.truncated).toBeUndefined()
  })

  it('plafond propre des aperçus sur le run (900), partagé entre modules', () => {
    // Deux modules de 150 hits : 2 × 301 résultats ordinaires → 500 gardés (102 coupés, tous du second).
    const one = JSON.parse(engineJson(150)) as { outcomes: Raw[] }
    const outcomes = [one.outcomes[0], { ...one.outcomes[0], slug: 'username_sites_bis' }]
    const two = parseLookupReport(JSON.stringify({ ...one, outcomes }))!
    expect(two.truncatedFindings).toBe(102)
    expect(two.outcomes.map((o) => o.truncated)).toEqual([undefined, 102])
    // Second module : hits 0..99 gardés (le profil du hit 99 au moins) → 300 aperçus ; ceux des hits 100..149 écartés.
    expect(two.outcomes[1].findings.filter((f) => isPreviewFindingField(f.field))).toHaveLength(300)
    expect(two.outcomes[1].previewTruncated).toBe(150)

    // 400 hits sans catégorie (401 résultats ordinaires, tous gardés) × 3 aperçus = 1 200 → 900 gardés.
    const lean = JSON.parse(engineJson(400)) as { outcomes: Array<{ findings: Raw[] }> }
    lean.outcomes[0].findings = lean.outcomes[0].findings.filter((f) => f.field !== 'site_category')
    const outcome = parseLookupReport(JSON.stringify(lean))!.outcomes[0]
    expect(outcome.truncated).toBeUndefined()
    expect(outcome.findings.filter((f) => isPreviewFindingField(f.field))).toHaveLength(MODULE_LIMITS.maxPreviewFindingsPerRun)
    expect(outcome.previewTruncated).toBe(300)
  })

  it('`site_category` reste un résultat ordinaire (il fait partie de la ligne)', () => {
    expect(isPreviewFindingField('profile_display_name')).toBe(true)
    expect(isPreviewFindingField('profile_bio')).toBe(true)
    expect(isPreviewFindingField('profile_image_url')).toBe(true)
    expect(isPreviewFindingField('site_category')).toBe(false)
    expect(isPreviewFindingField('display_name')).toBe(false)
    expect(isPreviewFindingField(undefined)).toBe(false)
  })
})

describe('add-ons : budget d’aperçus du collecteur et de runAddonParser', () => {
  it('le collecteur garde les aperçus hors plafond, les compte à part, et ne se ferme pas sur un aperçu', () => {
    const col = findingCollector(2, { previews: previewBudgetFor(2) })
    const f = (field: string, value: string, i = 1): Raw => ({ site: 'S', url: url(i), field, value, confidence: 0.6 })
    expect(col.add(f('profile_url', url(1)) as never)).toBe(true)
    expect(col.add(f('profile_display_name', 'A') as never)).toBe(true)
    expect(col.add(f('profile_url', url(2), 2) as never)).toBe(false) // plafond atteint par ce profil
    expect(col.add(f('profile_bio', 'B', 2) as never)).toBe(false) // gardé, mais plus de résultat ordinaire possible
    expect(col.list.map((x) => x.field)).toEqual(['profile_url', 'profile_display_name', 'profile_url', 'profile_bio'])
    for (let k = 0; k < 10; k++) col.add(f('profile_image_url', `https://img.example/${k}.png`, 2) as never)
    expect(previewBudgetFor(2)).toBe(6)
    expect(col.list.filter((x) => isPreviewFindingField(x.field))).toHaveLength(6)
    expect(col.previewDropped()).toBe(6)
    expect(col.dropped()).toBe(0)
    // Sans l'option : comportement d'avant (l'aperçu compte dans le plafond).
    const old = findingCollector(2)
    old.add(f('profile_url', url(1)) as never)
    expect(old.add(f('profile_display_name', 'A') as never)).toBe(false)
    expect(previewBudgetFor(500)).toBe(MODULE_LIMITS.maxPreviewFindingsPerRun)
  })

  it('Maigret, 400 sites avec aperçu (plafond 300) : 300 profils, chacun avec son aperçu ; seuls les profils manquants comptent', () => {
    const entry = addonById('maigret')!
    expect(entry.maxFindings).toBe(300)
    const data: Record<string, unknown> = {}
    for (let i = 0; i < 400; i++) {
      data[`Site${i}`] = {
        url_user: url(i),
        status: {
          site_name: `Site ${i}`,
          status: 'Claimed',
          ids: { fullname: `Person ${i}`, bio: `Bio ${i}`, image: `https://img.example/${i}.png` }
        }
      }
    }
    const ctx = { target: 'torvalds', kind: 'username' as const, slug: entry.slug, version: entry.version, maxFindings: entry.maxFindings }
    const result = runAddonParser(
      entry,
      { files: [{ name: 'report_torvalds_simple.json', text: JSON.stringify(data) }], stdout: '', stderr: '', exitCode: 0 },
      ctx
    )
    expect(result.findings.filter((f) => f.field === 'profile_url')).toHaveLength(300)
    expect(result.findings.filter((f) => isPreviewFindingField(f.field))).toHaveLength(900)
    expect(result.truncated).toBe(100)

    const report = buildAddonReport(entry, { runId: 'r', target: 'torvalds', kind: 'username', durationS: 1, exitOk: true, fetchedAt: '', result })!
    const outcome = report.outcomes[0]
    expect(outcome.truncated).toBe(100)
    expect(outcome.previewTruncated).toBeUndefined()
    expect(outcome.error).toBe('truncated 100')
    const list = plan(report, entry.slug, 'torvalds').cardNodes[0].results!
    expect(list.items).toHaveLength(300)
    expect(list.items.every((row, i) => row.displayName === `Person ${i}` && row.bio === `Bio ${i}` && row.imageUrl)).toBe(true)
    expect(list.truncated).toBe(100)
  })
})
