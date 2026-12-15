/**
 * v2.0 — Add-on « subfinder » : entrée du catalogue (binaire épinglé, argv passif) et
 * analyseur JSON Lines (src/shared/addons/parsers/subfinder.ts).
 *
 * Fixture : tests/fixtures/addons/subfinder/example.com.jsonl, écrite d'après le schéma
 * amont v2.17.0 (pkg/runner/outputter.go, jsonSourceResult) — l'exécutable n'a pas pu
 * être lancé dans l'environnement de rédaction.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonById, addonEntryProblems, buildAddonArgv, type AddonCatalogEntry } from '../../src/shared/addonCatalog'
import { truncatedCount } from '../../src/shared/addons/parseUtil'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import type { AddonParserContext, AddonParserInput } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'subfinder')
const e = addonById('subfinder') as AddonCatalogEntry
const ctx = (over: Partial<AddonParserContext> = {}): AddonParserContext => ({
  target: 'example.com',
  kind: 'domain',
  slug: e.slug,
  version: e.version,
  maxFindings: e.maxFindings,
  ...over
})
const run = (stdout: string, over: Partial<AddonParserContext> = {}, exitCode: number | null = 0) => {
  const input: AddonParserInput = { files: [], stdout, stderr: '', exitCode }
  return runAddonParser(e, input, ctx(over))
}
const values = (r: ReturnType<typeof run>): string[] => r.findings.map((f) => f.value)

describe('subfinder — entrée du catalogue', () => {
  it('conforme, plus un stub, version épinglée', () => {
    expect(addonEntryProblems(e)).toEqual([])
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('2.17.0')
    expect(e.risk).toBe('passive')
  })

  it('assets officiels v2.17.0 épinglés (URL + sha256 des checksums amont)', () => {
    if (e.install.type !== 'binary') throw new Error('binaire attendu')
    const win = e.install.assets['win32-x64']
    const linux = e.install.assets['linux-x64']
    expect(win).toEqual({
      url: 'https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_windows_amd64.zip',
      sha256: 'a3fd612928d591fb31c1e59a2e06055e364421ba32251e553073f5673a2d3103',
      archive: 'zip',
      exe: 'subfinder.exe'
    })
    expect(linux).toEqual({
      url: 'https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_linux_amd64.zip',
      sha256: 'a39c3e5c7a26ef3c430915c4d6cbf7716a00f26769a75e9405aba796142eba37',
      archive: 'zip',
      exe: 'subfinder'
    })
    expect(e.install.smokeArgv).toEqual(['-version', '-duc'])
  })

  it('argv passif : JSON Lines sur stdout, aucune résolution ni source « toutes »', () => {
    const argv = buildAddonArgv(e, { target: 'example.com', outDir: '/tmp/o', inputFile: '/tmp/i' })
    expect(argv).toEqual(['-silent', '-oJ', '-nc', '-duc', '-timeout', '30', '-max-time', '8', '-d', 'example.com'])
    for (const banned of ['-active', '-nW', '-oI', '-ip', '-all', '-recursive', '-o', '-pc', '-config', '-r', '-proxy']) {
      expect(e.argv).not.toContain(banned)
    }
    expect(e.output.files).toEqual([])
  })
})

describe('subfinder — analyseur', () => {
  it('fixture : un « domain » par sous-domaine, source dans site, doublons fusionnés', () => {
    const res = run(readFileSync(join(FX, 'example.com.jsonl'), 'utf8'))
    expect(res.status).toBe('ok')
    expect(res.findings).toContainEqual({
      site: 'subfinder (crtsh)',
      url: '',
      field: 'domain',
      value: 'www.example.com',
      confidence: 0.6
    })
    // Certificat joker : confiance moindre.
    expect(res.findings).toContainEqual({
      site: 'subfinder (rapiddns)',
      url: '',
      field: 'domain',
      value: 'mail.example.com',
      confidence: 0.4
    })
    expect(values(res).filter((v) => v === 'www.example.com')).toHaveLength(1)
    expect(values(res)).toContain('cdn.static.example.com')
    expect(values(res)).toContain('xn--bcher-kva.example.com')
    expect(res.findings).toHaveLength(9)
    expect(res.findings.every((f) => f.field === 'domain' && f.url === '')).toBe(true)

    const report = buildAddonReport(e, {
      runId: 'r',
      target: 'example.com',
      kind: 'domain',
      durationS: 1,
      exitOk: true,
      fetchedAt: '2026-11-09T00:00:00Z',
      result: res
    })
    expect(report).not.toBeNull()
    expect(report?.outcomes[0].status).toBe('ok')
    expect(report?.outcomes[0].findings[0].source).toBe('addon_subfinder@2.17.0')
  })

  it('n’accepte que les sous-domaines STRICTS de la cible (normalisés)', () => {
    const lines = [
      { host: 'example.com', source: 'crtsh' }, // la cible elle-même
      { host: 'evil-example.com', source: 'crtsh' }, // suffixe sans point
      { host: 'example.com.evil.net', source: 'crtsh' },
      { host: 'other.org', source: 'crtsh' },
      { host: 'WWW.Example.COM.', source: 'crtsh' }, // casse + point final → normalisé
      { host: '*.wild.example.com', source: 'crtsh' }, // joker retiré
      { host: 'a b.example.com', source: 'crtsh' },
      { host: 'javascript:alert(1)//.example.com', source: 'crtsh' },
      { host: '../../etc/passwd', source: 'crtsh' }
    ]
    const res = run(lines.map((l) => JSON.stringify({ ...l, input: 'example.com' })).join('\n'))
    expect(values(res).sort()).toEqual(['wild.example.com', 'www.example.com'])
  })

  it('cible hostile ou vide : aucun résultat', () => {
    const line = JSON.stringify({ host: 'www.example.com', source: 'crtsh' })
    expect(run(line, { target: '' }).findings).toEqual([])
    expect(run(line, { target: '-rf' }).findings).toEqual([])
    expect(run(line, { target: 'com' }).findings).toEqual([])
  })

  it('source inattendue ignorée (site générique), jamais de clé héritée', () => {
    const res = run(
      [
        '{"host":"a.example.com","source":"<script>alert(1)</script>"}',
        '{"__proto__":{"host":"polluted.example.com"},"source":"crtsh"}',
        '{"constructor":"x","host":"b.example.com"}'
      ].join('\n')
    )
    expect(res.findings.map((f) => [f.site, f.value])).toEqual([
      ['subfinder', 'a.example.com'],
      ['subfinder', 'b.example.com']
    ])
    expect(({} as Record<string, unknown>).host).toBeUndefined()
  })

  it('maxFindings respecté', () => {
    const many = Array.from({ length: 1000 }, (_, i) => JSON.stringify({ host: `h${i}.example.com`, source: 'crtsh' }))
    const res = run(many.join('\n'), { maxFindings: 7 })
    expect(res.findings).toHaveLength(7)
    expect(run(many.join('\n')).findings).toHaveLength(e.maxFindings)
  })

  it('résultats écartés par le plafond : comptés (truncated) et signalés dans le rapport', () => {
    const many = Array.from({ length: 1000 }, (_, i) => JSON.stringify({ host: `h${i}.example.com`, source: 'crtsh' }))
    // Doublons et noms hors cible : jamais comptés comme écartés.
    const noise = [JSON.stringify({ host: 'h999.example.com', source: 'crtsh' }), JSON.stringify({ host: 'other.org', source: 'crtsh' })]
    const res = run([...many, ...noise].join('\n'))
    expect(res.status).toBe('ok')
    expect(res.findings).toHaveLength(e.maxFindings)
    expect(truncatedCount(res)).toBe(1000 - e.maxFindings)
    expect(truncatedCount(run(many.join('\n'), { maxFindings: 7 }))).toBe(993)
    const base = { runId: 'r', target: 'example.com', kind: 'domain' as const, durationS: 1, exitOk: true, fetchedAt: '2026-11-09T00:00:00Z' }
    const report = buildAddonReport(e, { ...base, result: res })
    expect(report?.outcomes[0]).toMatchObject({ status: 'ok', error: `truncated ${1000 - e.maxFindings}` })
    expect(report?.outcomes[0].findings).toHaveLength(e.maxFindings)
    // Sans troncature : aucun marqueur.
    const small = run(many.slice(0, 5).join('\n'))
    expect(truncatedCount(small)).toBe(0)
    expect('truncated' in small).toBe(false)
    expect(buildAddonReport(e, { ...base, result: small })?.outcomes[0].error).toBeNull()
    // Message de l'analyseur conservé, note ajoutée à la suite.
    expect(buildAddonReport(e, { ...base, result: { ...res, error: 'note' } })?.outcomes[0].error).toBe(
      `note, truncated ${1000 - e.maxFindings}`
    )
  })

  it('BOM, CRLF, lignes vides, ligne de 100 Ko, JSON tronqué : sans exception', () => {
    const text =
      '﻿{"host":"a.example.com","source":"crtsh"}\r\n\r\n' +
      `{"host":"${'x'.repeat(100_000)}.example.com","source":"crtsh"}\r\n` +
      '{"host":"b.example.com","sour\r\n' +
      '{"host":"c.example.com","source":"crtsh"}'
    const res = run(text)
    expect(values(res)).toEqual(['a.example.com', 'c.example.com'])
  })

  it('sortie texte brut (un nom par ligne) acceptée', () => {
    expect(values(run('www.example.com\nmail.example.com\n'))).toEqual(['www.example.com', 'mail.example.com'])
  })

  it('vide → empty ; uniquement hors cible → empty ; illisible → error', () => {
    expect(run('')).toEqual({ findings: [], status: 'empty', error: null })
    expect(run('\n \n')).toEqual({ findings: [], status: 'empty', error: null })
    expect(run('{"host":"other.org"}').status).toBe('empty')
    expect(run('[INF] garbage\n{not json\n<<<>>>')).toEqual({ findings: [], status: 'error', error: 'bad-output' })
    expect(run('[1,2,3]\n"str"\nnull').status).toBe('error')
  })

  it('code de sortie inattendu : ok → degraded dans le rapport', () => {
    const res = run('{"host":"a.example.com","source":"crtsh"}', {}, 1)
    const report = buildAddonReport(e, {
      runId: 'r',
      target: 'example.com',
      kind: 'domain',
      durationS: 1,
      exitOk: false,
      fetchedAt: '',
      result: res
    })
    expect(report?.outcomes[0].status).toBe('degraded')
  })
})
