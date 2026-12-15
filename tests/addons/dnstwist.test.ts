/**
 * v2.0 — Add-on « dnstwist » : entrée du catalogue (verrou pip, argv DNS seul) et
 * analyseur JSON (src/shared/addons/parsers/dnstwist.ts).
 *
 * Fixture RÉELLE : tests/fixtures/addons/dnstwist/example.com.json = stdout complet de
 * `python -I -X utf8 -m dnstwist --registered --format json --threads 8 -- example.com`
 * (dnstwist 20250130 + dnspython 2.8.0, Python 3.14, venv installé depuis
 * addons/locks/dnstwist.txt) : code 0, 114 entrées dont « *original ».
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addonById,
  addonEntryProblems,
  buildAddonArgv,
  checkLockText,
  normalizeLockText,
  type AddonCatalogEntry
} from '../../src/shared/addonCatalog'
import { createHash } from 'node:crypto'
import { truncatedCount } from '../../src/shared/addons/parseUtil'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import type { AddonParserContext } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'dnstwist', 'example.com.json')
const LOCK = join(__dirname, '..', '..', 'addons', 'locks', 'dnstwist.txt')
const e = addonById('dnstwist') as AddonCatalogEntry
const ctx = (over: Partial<AddonParserContext> = {}): AddonParserContext => ({
  target: 'example.com',
  kind: 'domain',
  slug: e.slug,
  version: e.version,
  maxFindings: e.maxFindings,
  ...over
})
const run = (stdout: string, over: Partial<AddonParserContext> = {}) =>
  runAddonParser(e, { files: [], stdout, stderr: '', exitCode: 0 }, ctx(over))

describe('dnstwist — entrée du catalogue', () => {
  it('conforme, plus un stub, version et verrou épinglés', () => {
    expect(addonEntryProblems(e)).toEqual([])
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('20250130')
    if (e.install.type !== 'pip') throw new Error('pip attendu')
    expect(e.install.onlyBinary).toBe(true)
    expect(e.install.entry).toEqual({ module: 'dnstwist' })
    const text = readFileSync(LOCK, 'utf8')
    expect(createHash('sha256').update(normalizeLockText(text), 'utf8').digest('hex')).toBe(e.install.lockSha256)
    const check = checkLockText(text)
    expect(check.ok).toBe(true)
    if (check.ok) {
      expect(check.packages.map(({ name, version }) => ({ name, version }))).toEqual([
        { name: 'dnspython', version: '2.8.0' },
        { name: 'dnstwist', version: '20250130' }
      ])
    }
  })

  it('argv : DNS seulement (aucune bannière, MX, page web, WHOIS ni GeoIP)', () => {
    const argv = buildAddonArgv(e, { target: '-rf.example', outDir: '/tmp/o', inputFile: '/tmp/i' })
    expect(argv).toEqual(['--registered', '--format', 'json', '--threads', '8', '--', '-rf.example'])
    const banned = ['-b', '--banners', '-m', '--mxcheck', '-p', '--phash', '--phash-url', '--lsh', '--lsh-url',
      '--screenshots', '-w', '--whois', '-g', '--geoip', '-o', '--output', '-d', '--dictionary', '--tld', '--nameservers']
    for (const b of banned) expect(e.argv).not.toContain(b)
    expect(e.timeoutMs).toBeLessThanOrEqual(600_000)
  })
})

describe('dnstwist — analyseur', () => {
  it('fixture réelle : 113 sosies en « domain », l’original écarté, MX d’abord', () => {
    const res = run(readFileSync(FX, 'utf8'), { maxFindings: 500 })
    expect(res.status).toBe('ok')
    expect(res.findings).toHaveLength(113)
    expect(res.findings.map((f) => f.value)).not.toContain('example.com')
    expect(res.findings.every((f) => f.field === 'domain' && f.url === '')).toBe(true)
    expect(res.findings).toContainEqual({
      site: 'dnstwist (addition)',
      url: '',
      field: 'domain',
      value: 'exampler.com',
      confidence: 0.5
    })
    // IDN restitués en punycode, valides.
    expect(res.findings.map((f) => f.value)).toContain('xn--xample-9ua.com')
    // Les sosies avec MX passent en tête (plafond = les plus significatifs).
    const raw = JSON.parse(readFileSync(FX, 'utf8')) as Array<Record<string, string[] | string>>
    const withMx = new Set(
      raw
        .filter((r) => Array.isArray(r.dns_mx) && r.dns_mx.some((v) => v !== '' && !v.startsWith('!')))
        .map((r) => r.domain as string)
    )
    expect(withMx.size).toBeGreaterThan(0)
    const head = res.findings.slice(0, withMx.size).map((f) => f.value)
    expect(head.every((v) => withMx.has(v))).toBe(true)

    const report = buildAddonReport(e, {
      runId: 'r',
      target: 'example.com',
      kind: 'domain',
      durationS: 194,
      exitOk: true,
      fetchedAt: '2026-11-09T00:00:00Z',
      result: res
    })
    expect(report).not.toBeNull()
    expect(report?.outcomes[0].findings).toHaveLength(113)
  })

  it('plafond par défaut de l’entrée respecté', () => {
    const res = run(readFileSync(FX, 'utf8'))
    expect(res.findings).toHaveLength(Math.min(113, e.maxFindings))
    expect(run(readFileSync(FX, 'utf8'), { maxFindings: 5 }).findings).toHaveLength(5)
    // Les sosies écartés par le plafond sont comptés.
    expect(truncatedCount(run(readFileSync(FX, 'utf8'), { maxFindings: 5 }))).toBe(108)
    expect(truncatedCount(res)).toBe(Math.max(0, 113 - e.maxFindings))
  })

  it('exige une réponse DNS ; NS seul puis SERVFAIL seul en dernier, confiance moindre', () => {
    const stdout = JSON.stringify([
      { domain: 'a-example.com', fuzzer: 'hyphenation', dns_a: ['!ServFail'], dns_mx: [''] },
      { domain: 'b-example.com', fuzzer: 'hyphenation', dns_ns: ['ns1.b-example.com'] },
      { domain: 'c-example.com', fuzzer: 'hyphenation' },
      { domain: 'd-example.com', fuzzer: 'hyphenation', dns_mx: [''], dns_a: ['', '!Other'] },
      { domain: 'e-example.com', fuzzer: 'hyphenation', dns_a: ['1.2.3.4'] }
    ])
    const res = run(stdout)
    expect(res.findings.map((f) => [f.value, f.confidence])).toEqual([
      ['e-example.com', 0.5],
      ['b-example.com', 0.4],
      ['a-example.com', 0.3]
    ])
  })

  it('valeurs hostiles : domaine invalide, fuzzer étrange, __proto__, doublons', () => {
    const stdout =
      '[' +
      [
        '{"domain":"javascript:alert(1)","fuzzer":"addition","dns_a":["1.2.3.4"]}',
        '{"domain":"../../x","fuzzer":"addition","dns_a":["1.2.3.4"]}',
        `{"domain":"${'a'.repeat(100_000)}.com","fuzzer":"addition","dns_a":["1.2.3.4"]}`,
        '{"__proto__":{"domain":"polluted.com"},"dns_a":["1.2.3.4"]}',
        '{"domain":"EXAMPLE.COM.","fuzzer":"various","dns_a":["1.2.3.4"]}',
        '{"domain":"ok-example.com","fuzzer":"<b>x</b>","dns_a":["1.2.3.4"]}',
        '{"domain":"ok-example.com","fuzzer":"addition","dns_a":["1.2.3.4"]}',
        '"str"',
        'null',
        '[1,2]'
      ].join(',') +
      ']'
    const res = run(stdout)
    expect(res.findings).toEqual([
      { site: 'dnstwist', url: '', field: 'domain', value: 'ok-example.com', confidence: 0.5 }
    ])
    expect(({} as Record<string, unknown>).domain).toBeUndefined()
  })

  it('BOM, CRLF et texte parasite autour du tableau tolérés', () => {
    const body = '[\r\n {"domain":"exampel.com","fuzzer":"transposition","dns_a":["1.2.3.4"]}\r\n]'
    expect(run(`﻿${body}`).findings).toHaveLength(1)
    expect(run(`WARNING: something\r\n${body}\r\n`).findings).toHaveLength(1)
  })

  it('vide → empty ; corrompu / tronqué / pas un tableau → error', () => {
    expect(run('')).toEqual({ findings: [], status: 'empty', error: null })
    expect(run('[]')).toEqual({ findings: [], status: 'empty', error: null })
    expect(run('{"domain":"x.com"}')).toEqual({ findings: [], status: 'error', error: 'bad-output' })
    const truncated = readFileSync(FX, 'utf8').slice(0, 5000)
    expect(run(truncated).status).toBe('error')
    expect(run('\u0000\u0001garbage')).toEqual({ findings: [], status: 'error', error: 'bad-output' })
  })
})
