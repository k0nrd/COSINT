/**
 * v2.0 — Add-on « theharvester » : entrée du catalogue (verrou de roues, sources sans
 * clé) et analyseur report.json (src/shared/addons/parsers/theharvester.ts).
 *
 * Fixture RÉELLE (réduite) : tests/fixtures/addons/theharvester/report.json = report.json
 * de `-q -b crtsh,certspotter,hackertarget,otx,rapiddns,subdomaincenter,thc -l 200
 * -f report -d example.com` (theHarvester 4.11.1, Python 3.14) : code 0, 10 951 hôtes,
 * 130 conservés (dont des « hôte:ip » et « *.example.com »).
 *
 * theHarvester n'est pas sur PyPI : installé depuis l'archive de l'étiquette GitHub
 * épinglée (install.source) ; shodan (dépendance sans roue) par l'exception sdist.
 * Le cycle d'installation est testé dans tests/addonsLifecycle.test.ts.
 */
import { createHash } from 'node:crypto'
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
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import type { AddonOutputFile, AddonParserContext } from '../../src/shared/addons/types'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'theharvester', 'report.json')
const LOCK = join(__dirname, '..', '..', 'addons', 'locks', 'theharvester.txt')
const e = addonById('theharvester') as AddonCatalogEntry
const ctx = (over: Partial<AddonParserContext> = {}): AddonParserContext => ({
  target: 'example.com',
  kind: 'domain',
  slug: e.slug,
  version: e.version,
  maxFindings: e.maxFindings,
  ...over
})
const run = (files: AddonOutputFile[], over: Partial<AddonParserContext> = {}) =>
  runAddonParser(e, { files, stdout: '', stderr: '', exitCode: 0 }, ctx(over))
const doc = (obj: unknown): AddonOutputFile[] => [{ name: 'report.json', text: JSON.stringify(obj) }]

describe('theharvester — entrée du catalogue', () => {
  it('conforme, plus un stub ; version, Python ≥ 3.14 et point d’entrée amont', () => {
    expect(addonEntryProblems(e)).toEqual([])
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('4.11.1')
    if (e.install.type !== 'pip') throw new Error('pip attendu')
    expect(e.install.python).toEqual({ min: [3, 14], maxExclusive: [3, 15] })
    expect(e.install.entry).toEqual({ callable: { module: 'theHarvester.theHarvester', func: 'main' } })
    expect(e.license).toBe('GPL-2.0-only')
  })

  it('archive source de l’étiquette 4.11.1 épinglée ; shodan seule exception sdist', () => {
    if (e.install.type !== 'pip') throw new Error('pip attendu')
    expect(e.install.source).toEqual({
      url: 'https://codeload.github.com/laramies/theHarvester/tar.gz/refs/tags/4.11.1',
      sha256: '73a931f6e346972939203a82ae38fed24570b3137bfce5d1ae5517e8284df6df',
      maxBytes: 8 * 1024 * 1024,
      buildRequires: ['flit-core']
    })
    expect(e.install.sdist).toEqual({ packages: ['shodan'], buildRequires: ['setuptools'] })
  })

  it('verrou : empreinte = lockSha256, conforme, sans theHarvester ; shodan = sdist PyPI épinglé', () => {
    if (e.install.type !== 'pip') throw new Error('pip attendu')
    const text = readFileSync(LOCK, 'utf8')
    expect(createHash('sha256').update(normalizeLockText(text), 'utf8').digest('hex')).toBe(e.install.lockSha256)
    const check = checkLockText(text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    const names = check.packages.map((p) => p.name)
    expect(names).not.toContain('theharvester')
    expect(check.packages).toContainEqual(
      expect.objectContaining({
        name: 'shodan',
        version: '1.31.0',
        line: 'shodan==1.31.0 --hash=sha256:c73275386ea02390e196c35c660706a28dd4d537c5a21eb387ab6236fac251f6'
      })
    )
    // Moteurs de construction (shodan : setuptools ; theHarvester : flit-core), roues hachées.
    expect(check.packages).toContainEqual(expect.objectContaining({ name: 'flit-core', version: '3.12.0' }))
    expect(check.packages).toContainEqual(expect.objectContaining({ name: 'setuptools', version: '84.2.1' }))
    expect(check.packages).toContainEqual(expect.objectContaining({ name: 'aiohttp', version: '3.14.0' }))
    expect(check.packages).toContainEqual(expect.objectContaining({ name: 'dnspython', version: '2.8.0' }))
  })

  it('argv : sources passives SANS clé, aucune option active', () => {
    const argv = buildAddonArgv(e, { target: 'example.com', outDir: '/tmp/o', inputFile: '/tmp/i' })
    expect(argv).toEqual([
      '-q',
      '-b',
      'crtsh,certspotter,hackertarget,otx,rapiddns,subdomaincenter,thc',
      '-l',
      '200',
      '-f',
      'report',
      '-d',
      'example.com'
    ])
    const sources = e.argv[e.argv.indexOf('-b') + 1].split(',')
    for (const keyed of ['shodan', 'censys', 'virustotal', 'securityTrails', 'hunter', 'intelx', 'urlscan']) {
      expect(sources).not.toContain(keyed)
    }
    for (const banned of ['-r', '--dns-resolve', '-n', '--dns-lookup', '-c', '--dns-brute', '-t', '--take-over',
      '-a', '--api-scan', '-w', '-s', '--shodan', '--screenshot', '-p', '--proxies', '-e']) {
      expect(e.argv).not.toContain(banned)
    }
    expect(e.output.files).toEqual([{ pattern: 'report.json', maxBytes: 8 * 1024 * 1024, maxFiles: 1 }])
  })
})

describe('theharvester — analyseur', () => {
  it('fixture réelle : sous-domaines en « domain », joker et « hôte:ip » ramenés au nom', () => {
    const res = run([{ name: 'report.json', text: readFileSync(FX, 'utf8') }], { maxFindings: 500 })
    expect(res.status).toBe('ok')
    const vals = res.findings.map((f) => f.value)
    expect(res.findings.every((f) => f.field === 'domain' && f.url === '' && f.site === 'theHarvester')).toBe(true)
    expect(vals).not.toContain('example.com') // « *.example.com » = la cible
    expect(vals).toContain('0.example.com') // issu de « 0.example.com:5.188.71.113 »
    expect(vals.every((v) => v.endsWith('.example.com') && !v.includes(':') && !v.includes('*'))).toBe(true)
    expect(new Set(vals).size).toBe(vals.length)
    // Les moins profonds d'abord.
    const depths = vals.map((v) => v.split('.').length)
    expect([...depths].sort((a, b) => a - b)).toEqual(depths)
    expect(res.findings).toContainEqual({
      site: 'theHarvester',
      url: '',
      field: 'domain',
      value: '0.example.com',
      confidence: 0.5
    })

    const report = buildAddonReport(e, {
      runId: 'r',
      target: 'example.com',
      kind: 'domain',
      durationS: 23,
      exitOk: true,
      fetchedAt: '2026-11-09T00:00:00Z',
      result: res
    })
    expect(report).not.toBeNull()
    expect(report?.outcomes[0].findings[0].source).toBe('addon_theharvester@4.11.1')
  })

  it('e-mails, IP, ASN, URL : seulement ce qui relève de la cible, dans l’ordre de priorité', () => {
    const res = run(
      doc({
        cmd: '-d example.com',
        emails: ['Alice@Example.com', 'bob@mail.example.com', 'x@other.org', 'bad@@example.com', 'c@example.com.evil.net'],
        ips: ['93.184.215.14', '10.0.0.0/8', '2606:2800:21f:cb07:6820:80da:af6b:8b2c', '999.1.1.1', 'not-an-ip'],
        asns: ['AS15133', '15133', 'ASX'],
        interesting_urls: [
          'https://www.example.com/login',
          'javascript:alert(1)',
          'https://evil.net/?example.com',
          'ftp://example.com/x'
        ],
        hosts: ['www.example.com', 'www.example.com:93.184.215.14', 'example.com', 'evil-example.com']
      })
    )
    expect(res.findings.map((f) => [f.field, f.value])).toEqual([
      ['email', 'alice@example.com'],
      ['email', 'bob@mail.example.com'],
      ['ip_address', '93.184.215.14'],
      ['ip_address', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
      ['asn', 'AS15133'],
      ['url', 'https://www.example.com/login'],
      ['domain', 'www.example.com']
    ])
    expect(res.findings.find((f) => f.field === 'url')?.url).toBe('https://www.example.com/login')
  })

  it('maxFindings respecté (e-mails d’abord)', () => {
    const hosts = Array.from({ length: 2000 }, (_, i) => `h${i}.example.com`)
    const emails = Array.from({ length: 10 }, (_, i) => `u${i}@example.com`)
    const res = run(doc({ hosts, emails }), { maxFindings: 12 })
    expect(res.findings).toHaveLength(12)
    expect(res.findings.slice(0, 10).every((f) => f.field === 'email')).toBe(true)
    // 10 e-mails + 2000 hôtes, 12 gardés : 1998 écartés, comptés.
    expect((res as { truncated?: number }).truncated).toBe(1998)
    expect((run(doc({ hosts })) as { truncated?: number }).truncated).toBe(2000 - e.maxFindings)
    expect('truncated' in run(doc({ hosts: hosts.slice(0, 3) }))).toBe(false)
    expect(run(doc({ hosts })).findings).toHaveLength(e.maxFindings)
  })

  it('clés hostiles / types inattendus ignorés sans exception', () => {
    const text =
      '{"__proto__":{"hosts":["polluted.example.com"]},"hosts":[1,null,{"a":1},["x"],"ok.example.com",' +
      `"${'a'.repeat(100_000)}.example.com"],"emails":"not-a-list","ips":{"0":"1.2.3.4"}}`
    const res = run([{ name: 'report.json', text }])
    expect(res.findings.map((f) => f.value)).toEqual(['ok.example.com'])
    expect(({} as Record<string, unknown>).hosts).toBeUndefined()
  })

  it('BOM et CRLF tolérés', () => {
    const text = '﻿{\r\n"hosts": ["a.example.com"]\r\n}\r\n'
    expect(run([{ name: 'report.json', text }]).findings.map((f) => f.value)).toEqual(['a.example.com'])
  })

  it('aucun hôte → empty ; fichier absent, vide, tronqué ou non-objet → error', () => {
    expect(run(doc({ cmd: 'x', hosts: [], shodan: [] }))).toEqual({ findings: [], status: 'empty', error: null })
    expect(run([])).toEqual({ findings: [], status: 'error', error: 'bad-output' })
    expect(run([{ name: 'other.json', text: '{"hosts":["a.example.com"]}' }]).status).toBe('error')
    expect(run([{ name: 'report.json', text: '' }]).status).toBe('error')
    expect(run([{ name: 'report.json', text: readFileSync(FX, 'utf8').slice(0, 500) }]).status).toBe('error')
    expect(run([{ name: 'report.json', text: '[1,2]' }]).status).toBe('error')
  })
})
