// v2.0 — Add-on « sherlock » : entrée du catalogue + analyseur sur la sortie RÉELLE
// (sherlock-project 0.16.2, cible « torvalds », 2026-11-09) et entrées hostiles.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, buildAddonArgv, normalizeAddonTarget } from '../../src/shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import type { AddonOutputFile, AddonParseResult } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'sherlock')
const e = addonById('sherlock')!
const ctx = { target: 'torvalds', kind: 'username' as const, slug: e.slug, version: e.version, maxFindings: e.maxFindings }
const csvText = readFileSync(join(FX, 'torvalds.csv'), 'utf8')
const stdoutText = readFileSync(join(FX, 'stdout.txt'), 'utf8')

function run(files: AddonOutputFile[], stdout = '', maxFindings = e.maxFindings, exitCode: number | null = 0): AddonParseResult {
  return runAddonParser(e, { files, stdout, stderr: '', exitCode }, { ...ctx, maxFindings })
}

describe('entrée sherlock', () => {
  it('version épinglée, non provisoire, argv figé', () => {
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('0.16.2')
    expect(e.argv).toEqual([
      '--local', '--print-found', '--no-color', '--timeout', '15', '--csv', '--folderoutput', '{outDir}', '--', '{target}'
    ])
    expect(buildAddonArgv(e, { target: 'torvalds', outDir: '/tmp/o' })).toEqual([
      '--local', '--print-found', '--no-color', '--timeout', '15', '--csv', '--folderoutput', '/tmp/o', '--', 'torvalds'
    ])
  })

  it('joker « {?} » et séparateurs de chemin refusés dans la cible', () => {
    for (const t of ['tor{?}valds', 'a?b', 'a/b', '..\\x', 'a b']) expect(normalizeAddonTarget(e, t).ok).toBe(false)
    expect(normalizeAddonTarget(e, '-rf')).toEqual({ ok: true, value: '-rf' })
  })

  it('le verrou exclut stem (aucune roue, jamais importé)', () => {
    const lock = readFileSync(join(__dirname, '..', '..', 'addons', 'locks', 'sherlock.txt'), 'utf8')
    expect(lock).not.toMatch(/^stem==/m)
    expect(lock).toMatch(/^sherlock-project==0\.16\.2 /m)
  })
})

describe('analyseur sherlock — sortie réelle', () => {
  it('CSV : une ligne « Claimed » = un profil (confiance 0,5)', () => {
    const res = run([{ name: 'torvalds.csv', text: csvText }])
    expect(res.status).toBe('ok')
    expect(res.findings).toHaveLength(25)
    expect(res.findings[0]).toEqual({
      site: '7Cups',
      url: 'https://www.7cups.com/@torvalds',
      field: 'profile_url',
      value: 'https://www.7cups.com/@torvalds',
      confidence: 0.5
    })
    expect(res.findings).toContainEqual({
      site: 'Apple Developer',
      url: 'https://developer.apple.com/forums/profile/torvalds',
      field: 'profile_url',
      value: 'https://developer.apple.com/forums/profile/torvalds',
      confidence: 0.5
    })
    for (const f of res.findings) expect(f.field).toBe('profile_url')
  })

  it('rapport validé par parseLookupReport (source addon_sherlock@0.16.2)', () => {
    const res = run([{ name: 'torvalds.csv', text: csvText }])
    const report = buildAddonReport(e, { runId: 'r', target: 'torvalds', kind: 'username', durationS: 73, exitOk: true, fetchedAt: '2026-11-09T00:00:00Z', result: res })
    expect(report).not.toBeNull()
    expect(report!.outcomes[0]).toMatchObject({ slug: 'addon_sherlock', status: 'ok' })
    expect(report!.outcomes[0].findings).toHaveLength(25)
    expect(report!.outcomes[0].findings[0].source).toBe('addon_sherlock@0.16.2')
  })

  it('repli stdout « [+] Site: URL » (séquences OSC/ANSI retirées) → degraded', () => {
    const res = run([], stdoutText)
    expect(res.status).toBe('degraded')
    expect(res.error).toBe('csv-missing')
    expect(res.findings.length).toBeGreaterThan(20)
    expect(res.findings).toContainEqual({
      site: '9GAG',
      url: 'https://www.9gag.com/u/torvalds',
      field: 'profile_url',
      value: 'https://www.9gag.com/u/torvalds',
      confidence: 0.5
    })
    for (const f of res.findings) expect(f.url).toMatch(/^https?:\/\//)
    // La ligne publicitaire finale (lien OSC 8) n'est pas un profil.
    expect(res.findings.some((f) => f.url.includes('osintsearch'))).toBe(false)
  })
})

describe('analyseur sherlock — entrées hostiles', () => {
  const header = 'username,name,url_main,url_user,exists,http_status,response_time_s'

  it('URL javascript:/data:/file: et lignes non « Claimed » écartées', () => {
    const text = [
      header,
      'x,Evil,https://e/,javascript:alert(1),Claimed,200,1',
      'x,Data,https://e/,data:text/html;base64,AAAA,Claimed,200,1',
      'x,File,https://e/,file:///etc/passwd,Claimed,200,1',
      'x,NotFound,https://e/,https://e.example/x,Available,404,1',
      'x,Ok,https://ok.example/,https://ok.example/x,Claimed,200,1'
    ].join('\n')
    const res = run([{ name: 'x.csv', text }])
    expect(res.findings.map((f) => f.value)).toEqual(['https://ok.example/x'])
  })

  it('__proto__ / constructor comme en-têtes ou valeurs : aucune pollution', () => {
    const text = `__proto__,constructor,${header}\n{"polluted":1},x,x,__proto__,https://e/,https://p.example/x,Claimed,200,1\n`
    const res = run([{ name: 'x.csv', text }])
    expect(res.findings).toEqual([
      { site: '__proto__', url: 'https://p.example/x', field: 'profile_url', value: 'https://p.example/x', confidence: 0.5 }
    ])
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  it('maxFindings respecté', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => `x,S${i},https://e/,https://s${i}.example/x,Claimed,200,1`)
    const res = run([{ name: 'x.csv', text: [header, ...rows].join('\n') }], '', 7)
    expect(res.findings).toHaveLength(7)
    expect(res.status).toBe('ok')
    // Les profils écartés par le plafond sont comptés.
    expect((res as { truncated?: number }).truncated).toBe(4993)
  })

  it('ligne de 100 Ko, BOM et CRLF', () => {
    const long = 'A'.repeat(100_000)
    const text = `﻿${header}\r\nx,${long},https://e/,https://${long}.example/,Claimed,200,1\r\nx,Ok,https://e/,https://ok.example/u,Claimed,200,1\r\n`
    const res = run([{ name: 'x.csv', text }])
    expect(res.findings.map((f) => f.value)).toEqual(['https://ok.example/u'])
    expect(res.findings[0].site).toBe('Ok')
  })

  it('CSV vide, en-tête seul, corrompu ou sans les colonnes → jamais d’exception', () => {
    expect(run([{ name: 'x.csv', text: '' }]).status).toBe('empty')
    expect(run([{ name: 'x.csv', text: `${header}\n` }]).status).toBe('empty')
    expect(run([{ name: 'x.csv', text: 'a,b\n1,2\n' }])).toEqual({ findings: [], status: 'error', error: 'bad-csv' })
    expect(run([{ name: 'x.csv', text: '"unterminated,\u0000\u0001\n' }]).findings).toEqual([])
    expect(run([], '')).toEqual({ findings: [], status: 'error', error: 'no-output' })
    expect(run([], '[+] Evil: javascript:alert(1)\n')).toMatchObject({ findings: [], status: 'error' })
  })

  it('entrée non conforme (fichiers absents, types faux) → résultat, pas d’exception', () => {
    const bad = runAddonParser(e, { files: [{ name: 1, text: null }] as unknown as AddonOutputFile[], stdout: null as unknown as string, stderr: '', exitCode: null }, ctx)
    expect(bad.findings).toEqual([])
  })
})
