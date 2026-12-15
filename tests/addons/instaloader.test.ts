// v2.0 — Add-on « instaloader » : entrée du catalogue + analyseur sur la sortie RÉELLE
// (instaloader 4.16, anonyme, profil « instagram », 2026-11-09) et entrées hostiles.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, buildAddonArgv, normalizeAddonTarget } from '../../src/shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import type { AddonOutputFile, AddonParseResult } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'instaloader')
const e = addonById('instaloader')!
const ctx = { target: 'instagram', kind: 'username' as const, slug: e.slug, version: e.version, maxFindings: e.maxFindings }
const profileText = readFileSync(join(FX, 'instagram_25025320.json'), 'utf8')
const notFoundStderr = readFileSync(join(FX, 'notfound.stderr.txt'), 'utf8')
const URL = 'https://www.instagram.com/instagram/'

function run(files: AddonOutputFile[], stderr = '', maxFindings = e.maxFindings): AddonParseResult {
  return runAddonParser(e, { files, stdout: '', stderr, exitCode: 0 }, { ...ctx, maxFindings })
}
const profile = (node: unknown): AddonOutputFile => ({
  name: 'x/x_1.json',
  text: JSON.stringify({ instaloader: { node_type: 'Profile', version: '4.16' }, node })
})

describe('entrée instaloader', () => {
  it('version épinglée, anonyme, métadonnées seulement', () => {
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('4.16')
    for (const a of e.argv) expect(a).not.toMatch(/^(-l|-b|-B|-f|-p|--login|--load-cookies|--cookiefile|--sessionfile|--password)$/)
    for (const f of ['--no-posts', '--no-profile-pic', '--no-pictures', '--no-videos', '--no-compress-json', '--abort-on']) {
      expect(e.argv).toContain(f)
    }
    expect(e.output.okExitCodes).toEqual([0, 1])
    expect(buildAddonArgv(e, { target: 'instagram', outDir: '/tmp/o' })?.slice(-2)).toEqual(['--', 'instagram'])
  })

  it('cible : @nom et URL de profil acceptés ; cibles spéciales d’Instaloader refusées', () => {
    expect(normalizeAddonTarget(e, '@instagram')).toEqual({ ok: true, value: 'instagram' })
    expect(normalizeAddonTarget(e, 'https://www.instagram.com/instagram/')).toEqual({ ok: true, value: 'instagram' })
    for (const t of ['-shortcode', '+args.txt', '#tag', ':feed', '%123', '@@x', 'a/b']) {
      expect(normalizeAddonTarget(e, t).ok).toBe(false)
    }
  })
})

describe('analyseur instaloader — sortie réelle', () => {
  const res = run([{ name: 'instagram/instagram_25025320.json', text: profileText }])

  it('profil, pseudo, nom, liens et compteurs', () => {
    expect(res.status).toBe('ok')
    expect(res.findings[0]).toEqual({ site: 'Instagram', url: URL, field: 'profile_url', value: URL, confidence: 0.9 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'username', value: 'instagram', confidence: 0.9 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'full_name', value: 'Instagram', confidence: 0.9 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'url', value: 'http://help.instagram.com/', confidence: 0.8 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'followers_count', value: '686373413', confidence: 0.9 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'is_verified', value: 'true', confidence: 0.9 })
    expect(res.findings).toContainEqual({ site: 'Instagram', url: URL, field: 'instagram_id', value: '25025320', confidence: 0.9 })
    expect(res.findings.find((f) => f.field === 'biography')?.value).toContain('Discover')
    // Les liens de redirection l.instagram.com (jetons de suivi) ne sont jamais repris.
    expect(res.findings.some((f) => f.value.includes('l.instagram.com'))).toBe(false)
    for (const f of res.findings) expect(f.url).toBe(URL)
  })

  it('rapport validé par parseLookupReport', () => {
    const report = buildAddonReport(e, { runId: 'r', target: 'instagram', kind: 'username', durationS: 3, exitOk: true, fetchedAt: '', result: res })
    expect(report).not.toBeNull()
    expect(report!.outcomes[0]).toMatchObject({ slug: 'addon_instaloader', version: '4.16', status: 'ok' })
  })

  it('profil inexistant (stderr réel, code 1 accepté) → empty / profile-not-found', () => {
    const r = run([], notFoundStderr)
    expect(r).toEqual({ findings: [], status: 'empty', error: 'profile-not-found' })
    const report = buildAddonReport(e, { runId: 'r', target: 'x', kind: 'username', durationS: 3, exitOk: true, fetchedAt: '', result: r })
    expect(report!.outcomes[0]).toMatchObject({ status: 'empty', error: 'profile-not-found' })
  })
})

describe('analyseur instaloader — limitations d’Instagram', () => {
  it('429 (abandon --abort-on ou limiteur) → rate-limited', () => {
    const stderr = '\nDownload aborted: Query to https://www.instagram.com/graphql/query responded with "429 Too Many Requests".\n'
    expect(run([], stderr)).toEqual({ findings: [], status: 'error', error: 'rate-limited' })
    expect(run([], 'Instagram responded with HTTP error "429 - Too Many Requests". Please do not run multiple').error).toBe('rate-limited')
  })

  it('401 / redirection vers la connexion → login-required ; 403 → forbidden', () => {
    expect(run([], 'Download aborted: Query to https://i.instagram.com/api/v1/x responded with "401 Unauthorized".').error).toBe('login-required')
    expect(run([], 'x: Redirected to login page. Use --login or --load-cookies.').error).toBe('login-required')
    expect(run([], 'x: 403 Forbidden').error).toBe('forbidden')
  })

  it('une cible contenant « 429 » ou « Unauthorized » n’est pas prise pour une erreur', () => {
    expect(run([], '429: Profile 429 does not exist.').error).toBe('profile-not-found')
    expect(run([], 'unauthorized: Profile unauthorized does not exist.').error).toBe('profile-not-found')
  })

  it('aucune sortie reconnue → no-output', () => {
    expect(run([], '')).toEqual({ findings: [], status: 'error', error: 'no-output' })
  })
})

describe('analyseur instaloader — entrées hostiles', () => {
  it('forme historique de l’API : external_url, edge_*, coordonnées professionnelles', () => {
    const r = run([profile({
      username: 'shop.example',
      full_name: 'Shop',
      external_url: 'https://shop.example/',
      edge_followed_by: { count: 12 },
      edge_follow: { count: 3 },
      business_email: 'contact@shop.example',
      business_phone_number: '+33 1 23 45 67 89',
      business_category_name: 'Retail',
      is_private: false
    })])
    const pairs = r.findings.map((f) => [f.field, f.value])
    expect(pairs).toContainEqual(['url', 'https://shop.example/'])
    expect(pairs).toContainEqual(['followers_count', '12'])
    expect(pairs).toContainEqual(['following_count', '3'])
    expect(pairs).toContainEqual(['email', 'contact@shop.example'])
    expect(pairs).toContainEqual(['phone', '+33 1 23 45 67 89'])
    expect(pairs).toContainEqual(['category', 'Retail'])
    expect(pairs).toContainEqual(['is_private', 'false'])
  })

  it('URL javascript: / data: écartées, pseudo invalide refusé', () => {
    const r = run([profile({ username: 'a', external_url: 'javascript:alert(1)', bio_links: [{ url: 'data:text/html,x' }, { url: 'https://ok.example/' }] })])
    expect(r.findings.filter((f) => f.field === 'url').map((f) => f.value)).toEqual(['https://ok.example/'])
    expect(run([profile({ username: '../../etc' })])).toEqual({ findings: [], status: 'error', error: 'bad-profile' })
    expect(run([profile({ username: 'javascript:alert(1)' })]).status).toBe('error')
  })

  it('__proto__ ignoré, aucune pollution', () => {
    const text = '{"instaloader":{"node_type":"Profile"},"node":{"__proto__":{"full_name":"Evil"},"username":"a"}}'
    const r = run([{ name: 'a/a_1.json', text }])
    expect(r.findings.some((f) => f.value === 'Evil')).toBe(false)
    expect(({} as Record<string, unknown>)['full_name']).toBeUndefined()
  })

  it('maxFindings respecté', () => {
    const r = run([{ name: 'instagram/instagram_25025320.json', text: profileText }], '', 3)
    expect(r.findings.map((f) => f.field)).toEqual(['profile_url', 'username', 'full_name'])
  })

  it('biographie de 100 Ko tronquée, BOM accepté', () => {
    const r = run([{ name: 'a/a_1.json', text: `﻿${JSON.stringify({ instaloader: { node_type: 'Profile' }, node: { username: 'a', biography: 'B'.repeat(100_000) } })}` }])
    expect(r.findings.find((f) => f.field === 'biography')!.value.length).toBeLessThanOrEqual(2000)
  })

  it('JSON vide, corrompu, tronqué ou d’un autre type (Post) → pas de profil, pas d’exception', () => {
    for (const text of ['', '{', profileText.slice(0, 3000), '[]', '{"instaloader":{"node_type":"Post"},"node":{"username":"a"}}']) {
      expect(run([{ name: 'a/a_1.json', text }]).findings).toEqual([])
    }
    const bad = runAddonParser(e, { files: [null] as unknown as AddonOutputFile[], stdout: null as unknown as string, stderr: 5 as unknown as string, exitCode: null }, ctx)
    expect(bad).toEqual({ findings: [], status: 'error', error: 'no-output' })
  })
})
