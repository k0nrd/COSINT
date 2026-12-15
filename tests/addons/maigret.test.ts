// v2.0 — Add-on « maigret » : entrée du catalogue + analyseur sur la sortie RÉELLE
// (maigret 0.6.6, -J simple, cible « torvalds », 2026-11-09, 13 sites conservés sur
// 116) et entrées hostiles.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, buildAddonArgv } from '../../src/shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import { MAIGRET_MAX_FIELDS_PER_SITE } from '../../src/shared/addons/parsers/maigret'
import type { AddonOutputFile, AddonParseResult } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'maigret')
const e = addonById('maigret')!
const ctx = { target: 'torvalds', kind: 'username' as const, slug: e.slug, version: e.version, maxFindings: e.maxFindings }
const reportText = readFileSync(join(FX, 'report_torvalds_simple.json'), 'utf8')
const NAME = 'report_torvalds_simple.json'

function run(text: string, maxFindings = e.maxFindings, name = NAME): AddonParseResult {
  return runAddonParser(e, { files: [{ name, text }], stdout: '', stderr: '', exitCode: 0 }, { ...ctx, maxFindings })
}

function site(key: string, body: Record<string, unknown>): Record<string, unknown> {
  return { url_user: `https://${key.toLowerCase()}.example/u`, status: { site_name: key, status: 'Claimed', ids: {} }, ...body }
}

describe('entrée maigret', () => {
  it('version épinglée, non provisoire, sans mise à jour de base ni récursion', () => {
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('0.6.6')
    expect(e.argv).toContain('--no-autoupdate')
    expect(e.argv).toContain('--no-recursion')
    expect(e.argv).not.toContain('--enrich')
    expect(e.argv).not.toContain('-a')
    expect(e.argv).not.toContain('--all-sites')
    expect(buildAddonArgv(e, { target: 'torvalds', outDir: '/tmp/o' })).toEqual([
      '--no-autoupdate', '--no-recursion', '--no-progressbar', '--no-color', '--timeout', '15', '--retries', '0',
      '--top-sites', '500', '-J', 'simple', '--folderoutput', '/tmp/o', '--', 'torvalds'
    ])
  })
})

describe('analyseur maigret — sortie réelle', () => {
  const res = run(reportText)

  it('un pivot profile_url (0,7) par site « Claimed »', () => {
    expect(res.status).toBe('ok')
    const profiles = res.findings.filter((f) => f.field === 'profile_url')
    expect(profiles).toHaveLength(13)
    expect(profiles).toContainEqual({
      site: 'GitHub',
      url: 'https://github.com/torvalds',
      field: 'profile_url',
      value: 'https://github.com/torvalds',
      confidence: 0.7
    })
  })

  it('ids extraits rattachés à la même URL (aperçu du profil, pseudo, lieu, détails)', () => {
    // v2.0 : le nom complet et la présentation deviennent l'APERÇU du profil (plus une fiche « personne » ni un champ « bio »).
    expect(res.findings).toContainEqual({ site: 'Threads', url: 'https://www.threads.com/@torvalds', field: 'profile_display_name', value: 'Marco Migozzi', confidence: 0.6 })
    expect(res.findings).toContainEqual({ site: 'SoundCloud', url: 'https://soundcloud.com/torvalds', field: 'username', value: 'Torvalds', confidence: 0.6 })
    expect(res.findings).toContainEqual({ site: 'GitHub', url: 'https://github.com/torvalds', field: 'location', value: 'Portland, OR', confidence: 0.6 })
    expect(res.findings).toContainEqual({ site: 'DailyMotion', url: 'https://www.dailymotion.com/torvalds', field: 'profile_bio', value: 'linux env', confidence: 0.6 })
    expect(res.findings).toContainEqual({ site: 'GitHub', url: 'https://github.com/torvalds', field: 'profile_image_url', value: 'https://avatars.githubusercontent.com/u/1024025?v=4', confidence: 0.6 })
    // `name` sert de nom affiché quand `fullname` manque.
    expect(res.findings).toContainEqual({ site: 'SoundCloud', url: 'https://soundcloud.com/torvalds', field: 'profile_display_name', value: 'Torvalds Torvalds', confidence: 0.6 })
    expect(res.findings.some((f) => f.field === 'profile_country' && f.value === 'GI')).toBe(true)
    // Plus aucun champ d'entité « personne » ni détail « bio ».
    expect(res.findings.some((f) => f.field === 'full_name' || f.field === 'bio')).toBe(false)
  })

  it('aperçu émis juste après le pivot, dans l’ordre nom, présentation, photo', () => {
    for (const pivot of res.findings.filter((f) => f.field === 'profile_url')) {
      const own = res.findings.filter((f) => f.url === pivot.url).map((f) => f.field)
      expect(own[0]).toBe('profile_url')
      const preview = own.filter((f) => f.startsWith('profile_') && f !== 'profile_url' && f !== 'profile_country')
      expect(own.slice(1, 1 + preview.length)).toEqual(preview)
      expect(preview).toEqual(['profile_display_name', 'profile_bio', 'profile_image_url'].filter((f) => preview.includes(f)))
    }
  })

  it('images (hors ids.image), empreintes et clés internes ignorées ; chaque détail suit son pivot', () => {
    expect(res.findings.some((f) => f.field === 'image' || f.field === '_extractor' || f.field === 'avatar_url')).toBe(false)
    const pivots = new Set(res.findings.filter((f) => f.field === 'profile_url').map((f) => f.url))
    for (const f of res.findings) expect(pivots.has(f.url)).toBe(true)
    const perUrl = new Map<string, number>()
    for (const f of res.findings) perUrl.set(f.url, (perUrl.get(f.url) ?? 0) + 1)
    for (const n of perUrl.values()) expect(n).toBeLessThanOrEqual(MAIGRET_MAX_FIELDS_PER_SITE)
  })

  it('rapport validé par parseLookupReport', () => {
    const report = buildAddonReport(e, { runId: 'r', target: 'torvalds', kind: 'username', durationS: 31, exitOk: true, fetchedAt: '', result: res })
    expect(report).not.toBeNull()
    expect(report!.outcomes[0]).toMatchObject({ slug: 'addon_maigret', version: '0.6.6', status: 'ok' })
    expect(report!.outcomes[0].findings.length).toBe(res.findings.length)
  })
})

describe('analyseur maigret — entrées hostiles', () => {
  it('URL javascript: en url_user → site ignoré entier (aucun détail sur la graine)', () => {
    const text = JSON.stringify({
      Evil: { url_user: 'javascript:alert(1)', status: { status: 'Claimed', ids: { fullname: 'X Y' } } },
      Ok: site('Ok', { status: { site_name: 'Ok', status: 'Claimed', ids: { links: "['javascript:alert(1)', 'https://blog.example/']" } } })
    })
    const r = run(text)
    expect(r.findings.map((f) => [f.field, f.value])).toEqual([
      ['profile_url', 'https://ok.example/u'],
      ['url', 'https://blog.example/']
    ])
  })

  it('__proto__ / constructor (clés de site ou d’ids) ignorés, aucune pollution', () => {
    const text =
      '{"__proto__":{"url_user":"https://p.example/","status":{"status":"Claimed"}},' +
      '"constructor":{"url_user":"https://c.example/","status":{"status":"Claimed"}},' +
      '"A":{"url_user":"https://a.example/","status":{"status":"Claimed","ids":{"__proto__":{"fullname":"Z"},"fullname":"Ann"}}}}'
    const r = run(text)
    expect(r.findings.map((f) => f.value)).toEqual(['https://a.example/', 'Ann'])
    expect(({} as Record<string, unknown>)['url_user']).toBeUndefined()
  })

  it('statuts autres que « Claimed », types inattendus → ignorés', () => {
    const text = JSON.stringify({
      A: { url_user: 'https://a.example/', status: { status: 'Available' } },
      B: { url_user: 'https://b.example/', status: 'Claimed' },
      C: [1, 2],
      D: { url_user: 42, status: { status: 'Claimed' } },
      E: site('E', { status: { status: 'Claimed', ids: { fullname: { x: 1 }, username: ['a'], bio: 12 } } })
    })
    const r = run(text)
    // v2.0 : l'aperçu ne lit que des chaînes (une présentation « 12 » numérique n'en est pas une).
    expect(r.findings.map((f) => [f.field, f.value])).toEqual([['profile_url', 'https://e.example/u']])
  })

  it('aperçu : premier nom non vide, présentation puis description, photo http(s) seulement, nettoyés', () => {
    const r = run(
      JSON.stringify({
        A: site('A', {
          status: {
            site_name: 'A',
            status: 'Claimed',
            ids: {
              fullname: '   ',
              name: '<b>Alex</b> &amp; Co',
              alternative_fullname: 'Autre',
              description: 'Ligne 1\nLigne 2',
              image: '//cdn.example.org/a.png',
              username: 'alex'
            }
          }
        }),
        B: site('B', { status: { site_name: 'B', status: 'Claimed', ids: { bio: 'Bio‮ B', description: 'non lue', image: 'javascript:alert(1)' } } }),
        C: site('C', { status: { site_name: 'C', status: 'Claimed', ids: { image: 'https://u:p@cdn.example.org/a.png' } } })
      })
    )
    expect(r.findings.map((f) => [f.site, f.field, f.value])).toEqual([
      ['A', 'profile_url', 'https://a.example/u'],
      ['A', 'profile_display_name', 'Alex & Co'],
      ['A', 'profile_bio', 'Ligne 1 Ligne 2'],
      ['A', 'profile_image_url', 'https://cdn.example.org/a.png'],
      ['A', 'username', 'alex'],
      ['B', 'profile_url', 'https://b.example/u'],
      ['B', 'profile_bio', 'Bio B'],
      ['C', 'profile_url', 'https://c.example/u']
    ])
  })

  it('aperçu compté dans le plafond de champs par site', () => {
    const ids: Record<string, string> = { fullname: 'Nom', bio: 'Bio', image: 'https://cdn.example.org/a.png' }
    for (const k of ['username', 'location', 'company', 'created_at', 'country', 'gender', 'follower_count', 'following_count', 'is_verified', 'uid']) {
      ids[k] = `v-${k}`
    }
    const r = run(JSON.stringify({ A: site('A', { status: { site_name: 'A', status: 'Claimed', ids } }) }))
    expect(r.findings).toHaveLength(MAIGRET_MAX_FIELDS_PER_SITE)
    expect(r.findings.slice(0, 4).map((f) => f.field)).toEqual(['profile_url', 'profile_display_name', 'profile_bio', 'profile_image_url'])
  })

  it('maxFindings respecté sur un rapport de 5 000 sites', () => {
    const big: Record<string, unknown> = {}
    for (let i = 0; i < 5000; i++) big[`S${i}`] = site(`S${i}`, {})
    const r = run(JSON.stringify(big), 9)
    expect(r.findings).toHaveLength(9)
    // Les profils écartés par le plafond sont comptés.
    expect((r as { truncated?: number }).truncated).toBe(4991)
  })

  it('valeur de 100 Ko tronquée', () => {
    const r = run(JSON.stringify({ A: site('A', { status: { status: 'Claimed', ids: { bio: 'B'.repeat(100_000), gender: 'G'.repeat(100_000) } } }) }))
    // Présentation : 300 points de code au plus (299 + « … ») ; détail ordinaire : 500.
    const bio = r.findings.find((f) => f.field === 'profile_bio')!
    expect(bio.value).toBe(`${'B'.repeat(299)}…`)
    const gender = r.findings.find((f) => f.field === 'gender')!
    expect(gender.value.length).toBeLessThanOrEqual(500)
  })

  it('BOM, fichier vide, JSON corrompu ou tronqué, nom inattendu → jamais d’exception', () => {
    expect(run(`﻿${reportText}`).status).toBe('ok')
    expect(run('')).toEqual({ findings: [], status: 'error', error: 'bad-json' })
    expect(run(reportText.slice(0, 5000))).toEqual({ findings: [], status: 'error', error: 'bad-json' })
    expect(run('[1,2,3]')).toEqual({ findings: [], status: 'error', error: 'bad-json' })
    expect(run('{}').status).toBe('empty')
    expect(run(reportText, e.maxFindings, 'other.json')).toEqual({ findings: [], status: 'error', error: 'no-report' })
  })

  it('code de sortie inattendu sans résultat → erreur dans le rapport', () => {
    const r = run('{}')
    const report = buildAddonReport(e, { runId: 'r', target: 'torvalds', kind: 'username', durationS: 1, exitOk: false, fetchedAt: '', result: r })
    expect(report!.outcomes[0].status).toBe('error')
  })

  it('fichiers absents ou malformés → no-report', () => {
    const r = runAddonParser(e, { files: [null, { name: 'report_x_simple.json' }] as unknown as AddonOutputFile[], stdout: '', stderr: '', exitCode: 0 }, ctx)
    expect(r).toEqual({ findings: [], status: 'error', error: 'no-report' })
  })
})
