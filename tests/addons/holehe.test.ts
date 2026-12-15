/**
 * v2.0 — Add-on « holehe » : entrée du catalogue, lanceur fixe, analyseur, fixtures.
 *
 * Fixtures (tests/fixtures/addons/holehe/), capturées EN DIRECT le 2026-11-09 avec
 * holehe 1.61 installé depuis addons/locks/holehe.txt dans un venv CPython 3.14, sur
 * l'adresse publique de test test@gmail.com :
 *  - runner-stdout.txt : stdout de HOLEHE_RUNNER (argv de l'entrée) — 117 sites,
 *    16 utilisés, 76 limités ;
 *  - holehe_1794248641_test@gmail.com_results.csv + upstream-stdout.txt : sortie de
 *    holehe.core:main avec le même argv (mêmes 16 sites).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addonById,
  addonPythonPrefix,
  buildAddonArgv,
  buildAddonPipArgv,
  lockSubsetText,
  normalizeLockText
} from '@shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '@shared/addonParsers'
import { truncatedCount } from '@shared/addons/parseUtil'
import type { AddonParseResult, AddonParserInput } from '@shared/addonCatalog'
import { HOLEHE_RUNNER } from '@shared/addons/entries/holehe'
import { makeEntityNode } from '@/sync/boardOps'
import { moduleResultsToGraph } from '@/lib/moduleResults'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'holehe')
const fx = (name: string): string => readFileSync(join(FX, name), 'utf8')
const CSV_NAME = 'holehe_1794248641_test@gmail.com_results.csv'

const e = addonById('holehe')!
const ctx = { target: 'test@gmail.com', kind: 'email' as const, slug: e.slug, version: e.version, maxFindings: e.maxFindings }
const input = (stdout: string, files: AddonParserInput['files'] = [], exitCode: number | null = 0): AddonParserInput => ({
  files,
  stdout,
  stderr: '',
  exitCode
})
const run = (i: AddonParserInput, c = ctx): AddonParseResult => runAddonParser(e, i, c)
const lockDigest = (text: string): string => createHash('sha256').update(normalizeLockText(text), 'utf8').digest('hex')
const values = (res: AddonParseResult, field: string): string[] => res.findings.filter((f) => f.field === field).map((f) => f.value)
const line = (obj: unknown): string => `COSINT-HOLEHE ${JSON.stringify(obj)}`
const row = (domain: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: domain.split('.')[0],
  domain,
  method: 'register',
  frequent_rate_limit: false,
  rateLimit: false,
  exists: true,
  emailrecovery: null,
  phoneNumber: null,
  others: null,
  ...extra
})

const USED = [
  'any.do', 'codepen.io', 'devrant.com', 'diigo.com', 'eventbrite.com', 'flickr.com', 'insightly.com', 'lastpass.com',
  'office365.com', 'plurk.com', 'rambler.ru', 'replit.com', 'teamtreehouse.com', 'twitter.com', 'xnxx.com', 'xvideos.com'
]

describe('holehe : entrée du catalogue', () => {
  it('version épinglée, verrou présent et conforme, sdist seule documentée', () => {
    expect(e.stub).toBeUndefined()
    expect(e.version).toBe('1.61')
    expect(e.risk).toBe('intrusive')
    expect(e.install.type).toBe('pip')
    if (e.install.type !== 'pip') return
    expect(e.install.requirement).toBe('holehe==1.61')
    const lock = readFileSync(join(__dirname, '..', '..', 'addons', 'locks', 'holehe.txt'), 'utf8').replace(/\r\n/g, '\n')
    expect(lockDigest(lock)).toBe(e.install.lockSha256)
    expect(lock).toMatch(/^holehe==1\.61 \\\n\s+--hash=sha256:1a02e7c103b9abcb485eb0aaca36d950ac6bff4ec001d644362cc46739916b3b$/m)
    // Exception sdist NOMINATIVE : holehe seul, backend de construction épinglé dans le verrou.
    expect(e.install.onlyBinary).toBe(true)
    expect(e.install.sdist).toEqual({ packages: ['holehe'], buildRequires: ['setuptools'] })
    expect(lock).toMatch(/^setuptools==84\.2\.1 \\\n\s+--hash=sha256:[0-9a-f]{64}$/m)
    expect(lockSubsetText(lock, ['setuptools'])).toMatch(/^setuptools==84\.2\.1 --hash=sha256:[0-9a-f]{64}\n$/)
    expect(e.install.python.maxExclusive).toEqual([3, 15])
    expect(e.notes).toMatch(/sdist only/)
  })

  it('pip : --only-binary pour tout le verrou, --no-binary=holehe seul, sans isolation de construction', () => {
    if (e.install.type !== 'pip') return
    const argv = buildAddonPipArgv('/s/lock.txt', e.install.sdist?.packages)
    expect(argv).toEqual(
      expect.arrayContaining(['--require-hashes', '--no-deps', '--only-binary=:all:', '--no-binary=holehe', '--no-build-isolation'])
    )
  })

  it('lancé par HOLEHE_RUNNER (jamais holehe.core:main, qui se met à jour seul)', () => {
    if (e.install.type !== 'pip') return
    expect(e.install.entry).toEqual({ code: HOLEHE_RUNNER })
    const prefix = addonPythonPrefix(e.install.entry)
    expect(prefix).toEqual(['-I', '-X', 'utf8', '-c', HOLEHE_RUNNER])
    expect(prefix?.join(' ')).not.toMatch(/holehe\.core import main/)
    // Le lanceur n'écrit pas de CSV et termine par 0.
    expect(e.output.okExitCodes).toEqual([0])
  })

  it('argv : -NP obligatoire, aucune option de récupération, -- avant la cible', () => {
    expect(e.argv).toContain('-NP')
    expect(e.argv).not.toContain('--timeout')
    expect(buildAddonArgv(e, { target: 'test@gmail.com', outDir: '/o' })?.slice(-3)).toEqual(['-NP', '--', 'test@gmail.com'])
  })

  it('point d’entrée Python accepté par le cœur', () => {
    if (e.install.type !== 'pip') return
    expect(addonPythonPrefix(e.install.entry)).not.toBeNull()
  })

  it('textes fr/en/pl : avertissement intrusif, -NP, RGPD, licence', () => {
    for (const l of ['fr', 'en', 'pl'] as const) {
      expect(e.notice[l]).toMatch(/-NP/)
      expect(e.notice[l]).toMatch(/GPL-3\.0/)
      expect(e.notice[l]).toMatch(/RGPD|GDPR|RODO/)
      expect(e.contacts[l].length).toBeGreaterThan(10)
    }
  })
})

describe('holehe : lanceur fixe HOLEHE_RUNNER', () => {
  it('neutralise la mise à jour automatique et Popen, exige -NP', () => {
    expect(HOLEHE_RUNNER).toContain('core.check_update=None')
    expect(HOLEHE_RUNNER).toContain('core.Popen=None')
    expect(HOLEHE_RUNNER).toContain('if not a.np:sys.exit(')
    expect(HOLEHE_RUNNER).not.toMatch(/maincore|core\.main\b|pip/)
  })

  it('exclut les 4 modules « password recovery »', () => {
    expect(HOLEHE_RUNNER).toContain('NP={"adobe","mail_ru","odnoklassniki","samsung"}')
  })

  it('accepte chaque option de l’argv de l’entrée', () => {
    for (const a of e.argv.filter((x) => x.startsWith('-') && x !== '--')) expect(HOLEHE_RUNNER).toContain(`"${a}"`)
  })

  it('aucune interpolation : la cible n’arrive que par sys.argv', () => {
    expect(HOLEHE_RUNNER).not.toMatch(/\{target\}|\$\{/)
    expect(HOLEHE_RUNNER).not.toMatch(/\b(eval|exec|os\.system|subprocess)\b/)
  })
})

describe('holehe : analyseur, sortie réelle', () => {
  it('lanceur : 16 sites utilisés → registered_on, limite signalée (dégradé)', () => {
    const res = run(input(fx('runner-stdout.txt')))
    expect(values(res, 'registered_on').sort()).toEqual([...USED].sort())
    expect(res.findings).toContainEqual({
      site: 'twitter.com',
      url: 'https://twitter.com/',
      field: 'registered_on',
      value: 'twitter.com',
      confidence: 0.6
    })
    // replit : frequent_rate_limit → confiance réduite.
    expect(res.findings.find((f) => f.value === 'replit.com')?.confidence).toBe(0.5)
    expect(res.status).toBe('degraded')
    expect(res.error).toBe('rate-limited 76/117')
    for (const f of res.findings) expect(['email', 'phone', 'domain']).not.toContain(f.field)
  })

  it('CSV amont : mêmes 16 sites', () => {
    const res = run(input(fx('upstream-stdout.txt'), [{ name: CSV_NAME, text: fx(CSV_NAME) }], 1))
    expect(values(res, 'registered_on').sort()).toEqual([...USED].sort())
    expect(res.error).toMatch(/^rate-limited \d+\/\d+$/)
  })

  it('texte amont seul (CSV absent) : sites « [+] » repris', () => {
    const res = run(input(fx('upstream-stdout.txt')))
    expect(values(res, 'registered_on').sort()).toEqual([...USED].sort())
    expect(res.status).toBe('ok')
  })

  it('rapport : validé, source addon_holehe@1.61, statut transmis', () => {
    const res = run(input(fx('runner-stdout.txt')))
    const report = buildAddonReport(e, {
      runId: 'r',
      target: 'test@gmail.com',
      kind: 'email',
      durationS: 10,
      exitOk: true,
      fetchedAt: '2026-11-09T18:24:00Z',
      result: res
    })
    expect(report).not.toBeNull()
    expect(report?.outcomes[0]).toMatchObject({ slug: 'addon_holehe', status: 'degraded', error: 'rate-limited 76/117' })
    expect(report?.outcomes[0].findings[0].source).toBe('addon_holehe@1.61')
  })

  it('tableau : aucun nœud créé, les sites deviennent des champs de la fiche e-mail', () => {
    const recovery = line(row('adobe.com', { emailrecovery: 'ex****@gmail.com', phoneNumber: '+33 * ** ** ** 12' }))
    const res = run(input(`${fx('runner-stdout.txt')}\n${recovery}`))
    const report = buildAddonReport(e, {
      runId: 'r', target: 'test@gmail.com', kind: 'email', durationS: 1, exitOk: true, fetchedAt: '', result: res
    })!
    const seed = makeEntityNode({ entityType: 'email_address', x: 0, y: 0, title: 'test@gmail.com' }, 'me')
    const plan = moduleResultsToGraph(seed, report, [seed], 'me')
    expect(plan.nodes).toHaveLength(0)
    expect(plan.seedFields.length).toBeGreaterThanOrEqual(USED.length)
  })
})

describe('holehe : analyseur, cas synthétiques et hostiles', () => {
  it('indices de récupération : détail *_hint seulement, jamais email / phone', () => {
    const res = run(
      input(
        [
          line(row('adobe.com', { emailrecovery: 'ex****@gmail.com', phoneNumber: '+33 * ** ** ** 12' })),
          line(row('mail.ru', { emailrecovery: ['a***@mail.ru', 'clear@example.com'], phoneNumber: ['+7 *** 12'] })),
          'COSINT-HOLEHE-SUMMARY {"checked":2,"used":2,"rate_limited":0}'
        ].join('\n')
      )
    )
    expect(values(res, 'recovery_email_hint')).toEqual([
      'ex****@gmail.com (adobe.com)',
      'a***@mail.ru (mail.ru)',
      'clear@example.com (mail.ru)'
    ])
    expect(values(res, 'recovery_phone_hint')).toEqual(['+33 * ** ** ** 12 (adobe.com)', '+7 *** 12 (mail.ru)'])
    expect(values(res, 'email')).toEqual([])
    expect(values(res, 'phone')).toEqual([])
    expect(res.status).toBe('ok')
    expect(res.error).toBeNull()
  })

  it('others : Gravatar (nom + profil), nom masqué → name_hint, date de création', () => {
    const res = run(
      input(
        [
          line(row('en.gravatar.com', { others: { FullName: 'Alice Martin / https://gravatar.com/alice' } })),
          line(row('ok.ru', { others: { FullName: 'A*** M***; info; 2015' } })),
          line(row('protonmail.ch', { others: { 'Date, time of the creation': '2019-05-04 10:00:00' } })),
          line(row('evil.com', { others: { FullName: 'Bob / javascript:alert(1)' } }))
        ].join('\n')
      )
    )
    expect(values(res, 'full_name')).toEqual(['Alice Martin', 'Bob / javascript:alert(1)'])
    expect(values(res, 'profile_url')).toEqual(['https://gravatar.com/alice'])
    expect(values(res, 'name_hint')).toEqual(['A*** M***; info; 2015 (ok.ru)'])
    expect(values(res, 'account_created')).toEqual(['2019-05-04 10:00:00 (protonmail.ch)'])
    expect(res.findings.every((f) => !f.url.startsWith('javascript:'))).toBe(true)
  })

  it('CSV amont : others en repr() Python', () => {
    const csv = [
      'name,domain,method,frequent_rate_limit,rateLimit,exists,emailrecovery,phoneNumber,others',
      `gravatar,en.gravatar.com,other,False,False,True,,,"{'FullName': 'Alice / https://gravatar.com/alice'}"`,
      'github,github.com,register,False,True,False,,,',
      'adobe,adobe.com,password recovery,False,False,True,ex****@gmail.com,,'
    ].join('\r\n')
    const res = run(input('', [{ name: 'holehe_1_x@y.z_results.csv', text: `﻿${csv}` }], 1))
    expect(values(res, 'full_name')).toEqual(['Alice'])
    expect(values(res, 'profile_url')).toEqual(['https://gravatar.com/alice'])
    expect(values(res, 'recovery_email_hint')).toEqual(['ex****@gmail.com (adobe.com)'])
    expect(values(res, 'registered_on')).toEqual(['en.gravatar.com', 'adobe.com'])
    expect(res.error).toBe('rate-limited 1/3')
  })

  it('domaines invalides, __proto__, valeurs non textuelles ignorés', () => {
    const res = run(
      input(
        [
          line(row('javascript:alert(1)')),
          line(row('../../etc')),
          'COSINT-HOLEHE {"__proto__":{"exists":true,"domain":"proto.com"},"domain":"proto2.com"}',
          '{"domain":"x.com","exists":true}',
          `COSINT-HOLEHE {"constructor":{"prototype":{"x":1}},"domain":"ok.com","exists":"true"}`,
          line(row('fine.com', { emailrecovery: { a: 1 }, others: ['x'] }))
        ].join('\n')
      )
    )
    expect(values(res, 'registered_on')).toEqual(['fine.com'])
    expect(values(res, 'recovery_email_hint')).toEqual([])
    expect(({} as Record<string, unknown>)['exists']).toBeUndefined()
  })

  it('maxFindings respecté', () => {
    const many = Array.from({ length: 400 }, (_, i) => line(row(`site${i}.com`))).join('\n')
    const res = run(input(many), { ...ctx, maxFindings: 25 })
    expect(res.findings).toHaveLength(25)
    expect(run(input(many)).findings).toHaveLength(e.maxFindings)
    // Les sites écartés par le plafond sont comptés, jamais perdus en silence.
    expect(truncatedCount(res)).toBe(375)
    expect(truncatedCount(run(input(many)))).toBe(400 - e.maxFindings)
    expect(truncatedCount(run(input(line(row('one.com')))))).toBe(0)
    const report = buildAddonReport(e, {
      runId: 'r', target: 'test@gmail.com', kind: 'email', durationS: 1, exitOk: true, fetchedAt: '2026-11-09T00:00:00Z', result: res
    })
    expect(report?.outcomes[0]).toMatchObject({ status: 'ok', error: 'truncated 375' })
  })

  it('ligne du lanceur longue (others de 5 000 caractères) : le site est gardé', () => {
    const big = line(row('big.com', { others: { FullName: 'Jane Doe', note: 'x'.repeat(5000) } }))
    const res = run(input(`${big}\nCOSINT-HOLEHE-SUMMARY {"checked":1,"used":1,"rate_limited":0}`))
    expect(res.status).toBe('ok')
    expect(values(res, 'registered_on')).toEqual(['big.com'])
    expect(values(res, 'full_name')).toEqual(['Jane Doe'])
  })

  it('ligne du lanceur illisible (trop longue ou JSON coupé) : statut degraded, jamais empty/ok', () => {
    const huge = line(row('big.com', { others: { note: 'x'.repeat(100_000) } }))
    const summary = 'COSINT-HOLEHE-SUMMARY {"checked":1,"used":1,"rate_limited":0}'
    // Seule ligne « site » : rien d'exploitable, mais pas « empty ».
    expect(run(input(`${huge}\n${summary}`))).toEqual({ findings: [], status: 'degraded', error: 'unreadable-lines 1' })
    // Avec d'autres sites lisibles : résultats gardés, statut partiel.
    const mixed = run(input(`${line(row('ok.com'))}\n${huge}\nCOSINT-HOLEHE {"domain":"cut.com","exis\n${summary}`))
    expect(values(mixed, 'registered_on')).toEqual(['ok.com'])
    expect(mixed.status).toBe('degraded')
    expect(mixed.error).toBe('unreadable-lines 2')
    // Note cumulée avec la limitation de débit.
    const limited = run(input(`${line(row('ok.com'))}\n${huge}\nCOSINT-HOLEHE-SUMMARY {"checked":10,"used":2,"rate_limited":3}`))
    expect(limited).toMatchObject({ status: 'degraded', error: 'rate-limited 3/10, unreadable-lines 1' })
  })

  // T-0037 : au moins 90 % des sites répondent « trop de requêtes » et rien n'est trouvé → « bloqué »
  // (raison `rate_limit`), pas « aucun résultat ». Seuil fixé par le propriétaire le 10/12 (une
  // exécution normale en compte déjà 65 %). Entre la moitié (exclue) et 90 % : « degraded », comme avant.
  describe('quota : au moins 90 % de sites limités sans résultat → bloqué', () => {
    const summary = (checked: number, limited: number): string =>
      `COSINT-HOLEHE-SUMMARY {"checked":${checked},"used":0,"rate_limited":${limited}}`
    const blocked = (limited: number, checked: number): Partial<AddonParseResult> => ({
      findings: [],
      status: 'blocked',
      blockedReason: 'rate_limit',
      error: `rate-limited ${limited}/${checked}`
    })

    it('seuil : 9/10, 90/100, 10/10 et 1/1 bloqués ; 89/100 et 6/10 « degraded » ; 5/10, 0/10 et 3/117 « empty »', () => {
      expect(run(input(summary(10, 9)))).toEqual(blocked(9, 10))
      expect(run(input(summary(100, 90)))).toEqual(blocked(90, 100))
      expect(run(input(summary(10, 10)))).toEqual(blocked(10, 10))
      expect(run(input(summary(1, 1)))).toEqual(blocked(1, 1))
      expect(run(input(summary(100, 89)))).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 89/100' })
      expect(run(input(summary(10, 6)))).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 6/10' })
      expect(run(input(summary(10, 5)))).toEqual({ findings: [], status: 'empty', error: 'rate-limited 5/10' })
      expect(run(input(summary(10, 0)))).toMatchObject({ findings: [], status: 'empty' })
      expect(run(input(summary(117, 3)))).toMatchObject({ status: 'empty', error: 'rate-limited 3/117' })
    })

    it('lignes « site » du lanceur sans résumé : comptées une à une (9 limitées sur 10 → bloqué ; 3 sur 4 → degraded)', () => {
      const limited = (d: string): string => line(row(d, { exists: false, rateLimit: true }))
      const free = (d: string): string => line(row(d, { exists: false }))
      const nine = Array.from({ length: 9 }, (_, i) => limited(`s${i}.com`))
      expect(run(input([...nine, free('z.com')].join('\n')))).toEqual(blocked(9, 10))
      const rows = [limited('a.com'), limited('b.com'), limited('c.com'), free('d.com')]
      expect(run(input(rows.join('\n')))).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 3/4' })
    })

    it('CSV amont : même règle', () => {
      const head = 'name,domain,method,frequent_rate_limit,rateLimit,exists,emailrecovery,phoneNumber,others'
      const csvOf = (rows: string[]): { name: string; text: string }[] => [
        { name: 'holehe_1_x@y.z_results.csv', text: [head, ...rows].join('\r\n') }
      ]
      const allLimited = ['a,a.com,register,False,True,False,,,', 'b,b.com,register,False,True,False,,,']
      expect(run(input('', csvOf(allLimited), 1))).toEqual(blocked(2, 2))
      const twoOfThree = [...allLimited, 'c,c.com,register,False,False,False,,,']
      expect(run(input('', csvOf(twoOfThree), 1))).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 2/3' })
    })

    it('avec au moins un résultat : « degraded », résultats gardés (jamais bloqué)', () => {
      const res = run(input(`${line(row('ok.com'))}\n${summary(10, 9)}`))
      expect(res.status).toBe('degraded')
      expect(res.blockedReason).toBeUndefined()
      expect(values(res, 'registered_on')).toEqual(['ok.com'])
    })

    it('majorité limitée ET ligne illisible, sans résultat : « degraded » (un compte a pu être perdu), jamais bloqué', () => {
      const huge = line(row('big.com', { others: { note: 'x'.repeat(100_000) } }))
      expect(run(input(`${huge}\n${summary(10, 9)}`))).toEqual({
        findings: [],
        status: 'degraded',
        error: 'rate-limited 9/10, unreadable-lines 1'
      })
    })

    it('résumé annonçant des sites utilisés mais aucun résultat lisible : « degraded », jamais bloqué', () => {
      // Un domaine invalide écarté par l'analyseur, ou un compte perdu : « used » > 0 dans le résumé.
      const usedSummary = 'COSINT-HOLEHE-SUMMARY {"checked":10,"used":1,"rate_limited":9}'
      const res = run(input(`${line(row('../../etc'))}\n${usedSummary}`))
      expect(res).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 9/10' })
      // Même chiffre sans « used » (résumé ancien) : traité comme 0 → bloqué.
      expect(run(input('COSINT-HOLEHE-SUMMARY {"checked":10,"rate_limited":9}')).status).toBe('blocked')
      // « used » absurde (texte, négatif) : borné à 0.
      expect(run(input('COSINT-HOLEHE-SUMMARY {"checked":10,"used":"x","rate_limited":9}')).status).toBe('blocked')
      expect(run(input('COSINT-HOLEHE-SUMMARY {"checked":10,"used":-4,"rate_limited":9}')).status).toBe('blocked')
    })

    it('capture réelle (117 sites, 16 utilisés, 76 limités) : résultats gardés → « degraded » (jamais bloqué)', () => {
      const res = run(input(fx('runner-stdout.txt')))
      expect(res.status).toBe('degraded')
      expect(res.blockedReason).toBeUndefined()
    })

    it('mêmes 117 sites, 76 limités (65 %, usage normal), AUCUN compte trouvé : « degraded », jamais bloqué', () => {
      // Une exécution normale compte déjà ~65 % de sites « limités » (modules périmés, exceptions du
      // lanceur rangées en rateLimit) : sous le seuil de 90 %. À revérifier aux essais réels (T-0021).
      expect(run(input(summary(117, 76)))).toEqual({ findings: [], status: 'degraded', error: 'rate-limited 76/117' })
      // 106/117 (90,6 %) : bloqué ; 105/117 (89,7 %) : non.
      expect(run(input(summary(117, 106)))).toEqual(blocked(106, 117))
      expect(run(input(summary(117, 105))).status).toBe('degraded')
    })

    it('rapport : statut « blocked », blockedReason `rate_limit`, détail « rate-limited 9/10 » gardé', () => {
      const res = run(input(summary(10, 9)))
      const report = buildAddonReport(e, {
        runId: 'r', target: 'test@gmail.com', kind: 'email', durationS: 3, exitOk: true, fetchedAt: '2026-12-09T00:00:00Z', result: res
      })
      expect(report?.outcomes[0]).toMatchObject({
        slug: 'addon_holehe',
        status: 'blocked',
        blockedReason: 'rate_limit',
        error: 'rate-limited 9/10'
      })
      expect(report?.outcomes[0].findings).toEqual([])
      // Un code de sortie inattendu ne change pas le diagnostic.
      const odd = buildAddonReport(e, {
        runId: 'r', target: 'test@gmail.com', kind: 'email', durationS: 3, exitOk: false, fetchedAt: '2026-12-09T00:00:00Z', result: res
      })
      expect(odd?.outcomes[0]).toMatchObject({ status: 'blocked', blockedReason: 'rate_limit' })
    })

    it('un résultat « degraded » ne porte jamais de blocked_reason dans le rapport (même si l’analyseur en donne une)', () => {
      const report = buildAddonReport(e, {
        runId: 'r', target: 'test@gmail.com', kind: 'email', durationS: 1, exitOk: true, fetchedAt: '2026-12-09T00:00:00Z',
        result: { findings: [], status: 'degraded', blockedReason: 'rate_limit', error: 'x' }
      })
      expect(report?.outcomes[0]).toMatchObject({ status: 'degraded', blockedReason: null })
    })
  })

  it('ligne de 100 Ko, JSON tronqué, BOM/CRLF', () => {
    const huge = `COSINT-HOLEHE {"domain":"big.com","exists":true,"others":{"FullName":"${'A'.repeat(100_000)}"}}`
    const text = `﻿${huge}\r\n${line(row('ok.com'))}\r\nCOSINT-HOLEHE {"domain":"cut.com","exis\r\n`
    const res = run(input(text))
    expect(values(res, 'registered_on')).toEqual(['ok.com'])
  })

  it('sorties vides ou corrompues : jamais d’exception', () => {
    expect(run(input(''))).toEqual({ findings: [], status: 'error', error: 'no-output' })
    expect(run(input('Traceback (most recent call last):\n  boom'))).toMatchObject({ status: 'error' })
    expect(run(input('COSINT-HOLEHE-SUMMARY {"checked":117,"used":0,"rate_limited":3}'))).toEqual({
      findings: [],
      status: 'empty',
      error: 'rate-limited 3/117'
    })
    // T-0037 : 9 sites limités sur 10, aucun résultat → « bloqué » (plus « degraded »).
    expect(run(input('COSINT-HOLEHE-SUMMARY {"checked":10,"used":0,"rate_limited":9}'))).toEqual({
      findings: [],
      status: 'blocked',
      blockedReason: 'rate_limit',
      error: 'rate-limited 9/10'
    })
    expect(run(input('', [{ name: CSV_NAME, text: '"unterminated' }])).status).toBe('error')
    expect(run(input('', [{ name: CSV_NAME, text: '' }])).status).toBe('error')
    expect(run(input('[+] Email used, [-] Email not used\n117 websites checked in 2 seconds'))).toMatchObject({
      findings: [],
      status: 'empty'
    })
    expect(() => run({ files: null, stdout: null, stderr: null, exitCode: null } as unknown as AddonParserInput)).not.toThrow()
  })
})
