// v2.0 — Contre-vérification des résultats d'un add-on de recherche de pseudonyme
// (src/shared/addons/counterCheck.ts) : logique PURE. Sortie réelle de Sherlock 0.16.2
// pour le premier passage (tests/fixtures/addons/sherlock/torvalds.csv) ; second passage
// = fichier de forme identique écrit à la main (aucun site n'est contacté par les tests).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ADDON_CATALOG,
  addonById,
  addonEntryProblems,
  normalizeAddonTarget,
  validateAddonRunRequest
} from '../../src/shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '../../src/shared/addonParsers'
import {
  applyCounterCheck,
  buildCounterCheckArgv,
  COUNTER_CHECK_CONFIDENCE,
  counterCheckHits,
  counterCheckVerdicts,
  IMPOSSIBLE_USERNAME_LENGTH,
  impossibleUsername,
  isBlockedHit,
  isCounterCheckSite,
  isErrorPageHit,
  isImpossibleUsername,
  planCounterCheck,
  sherlockHits,
  sherlockVerdicts
} from '../../src/shared/addons/counterCheck'
import { SHERLOCK_CONFIDENCE } from '../../src/shared/addons/parsers/sherlock'
import { parseLookupReport } from '../../src/shared/cosintModules'
import { randomBytes } from 'node:crypto'

const FX = join(__dirname, '..', 'fixtures', 'addons', 'sherlock')
const sherlock = addonById('sherlock')!
const first = [{ name: 'torvalds.csv', text: readFileSync(join(FX, 'torvalds.csv'), 'utf8') }]
const IMPOSSIBLE = 'qzkvhwpxnmtb'
const second = [{ name: `${IMPOSSIBLE}.csv`, text: readFileSync(join(FX, 'countercheck.csv'), 'utf8') }]
const ctx = { target: 'torvalds', kind: 'username' as const, slug: sherlock.slug, version: sherlock.version, maxFindings: 150 }
const parsed = runAddonParser(sherlock, { files: first, stdout: '', stderr: '', exitCode: 0 }, ctx)

describe('pseudonyme impossible', () => {
  it('12 lettres minuscules, accepté par la règle de cible de l’add-on, différent à chaque tirage', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const name = impossibleUsername((n) => randomBytes(n))
      expect(name).toMatch(/^[a-z]{12}$/)
      expect(name).toHaveLength(IMPOSSIBLE_USERNAME_LENGTH)
      expect(isImpossibleUsername(name)).toBe(true)
      expect(normalizeAddonTarget(sherlock, name)).toEqual({ ok: true, value: name })
      seen.add(name as string)
    }
    expect(seen.size).toBe(200)
  })

  it('tirage sans biais : les octets ≥ 234 sont rejetés, pas repliés', () => {
    // 234..255 rejetés ; 0 → a, 25 → z, 26 → a, 233 → z.
    const bytes = Uint8Array.from([255, 234, 0, 25, 26, 233, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(impossibleUsername(() => bytes)).toBe('azazbcdefghi')
  })

  it('source défaillante : null, jamais un pseudonyme prévisible ni une boucle sans fin', () => {
    expect(impossibleUsername(() => new Uint8Array(64).fill(255))).toBeNull()
    expect(impossibleUsername(() => new Uint8Array(0))).toBeNull()
    expect(
      impossibleUsername(() => {
        throw new Error('pas d’entropie')
      })
    ).toBeNull()
    expect(impossibleUsername(() => 'abc' as unknown as Uint8Array)).toBeNull()
  })

  it('reconnaissance stricte', () => {
    for (const bad of ['', 'abc', 'ABCDEFGHIJKL', 'abcdefghijk1', 'abcdefghijklm', 'torvalds', null, 12]) {
      expect(isImpossibleUsername(bad)).toBe(false)
    }
  })
})

describe('catalogue', () => {
  it('sherlock : contre-vérification déclarée, entrée conforme', () => {
    expect(addonEntryProblems(sherlock)).toEqual([])
    expect(sherlock.counterCheck?.siteOption).toBe('--site')
    // Liste de sites figée (--local), TOUTES les lignes dans le CSV (--print-all).
    expect(sherlock.counterCheck?.argv).toEqual([
      '--local', '--print-all', '--no-color', '--timeout', '15', '--csv', '--folderoutput', '{outDir}', '{sites}', '--', '{target}'
    ])
    // Le coût est annoncé dans l'avis de consentement, dans les trois langues.
    expect(sherlock.notice.fr).toContain('une requête de plus par site')
    expect(sherlock.notice.en).toContain('one more request per such site')
    expect(sherlock.notice.pl).toContain('jedno dodatkowe zapytanie')
    // Les DEUX requêtes que l'outil fait vers GitHub à chaque lancement (donc deux fois avec
    // la contre-vérification) sont annoncées : version ET liste d'exclusions.
    for (const lang of ['fr', 'en', 'pl'] as const) {
      for (const host of ['api.github.com', 'raw.githubusercontent.com']) {
        expect(sherlock.contacts[lang]).toContain(host)
        expect(sherlock.notice[lang]).toContain(host)
      }
    }
  })

  it('seul Sherlock la déclare (Maigret : non vérifiée sur la version épinglée, donc absente)', () => {
    expect(ADDON_CATALOG.filter((e) => e.counterCheck).map((e) => e.id)).toEqual(['sherlock'])
  })

  it('gabarit invalide signalé', () => {
    const cc = sherlock.counterCheck!
    const broken = (patch: Partial<typeof cc>): string[] => addonEntryProblems({ ...sherlock, counterCheck: { ...cc, ...patch } })
    expect(broken({ argv: cc.argv.filter((a) => a !== '{sites}') })).toContain('counterCheck.argv')
    expect(broken({ argv: cc.argv.filter((a) => a !== '--') })).toContain('counterCheck.argv')
    expect(broken({ siteOption: '-s' })).toContain('counterCheck.siteOption')
    expect(broken({ maxSites: 0 })).toContain('counterCheck.maxSites')
    expect(broken({ timeoutMs: 1 })).toContain('counterCheck.timeoutMs')
    expect(broken({ files: [] })).toContain('counterCheck.files')
    // Jamais sur un add-on qui ne cherche pas un pseudonyme.
    const holehe = addonById('holehe')!
    expect(addonEntryProblems({ ...holehe, counterCheck: cc })).toContain('counterCheck.input')
  })

  it('demande d’exécution : activée par défaut, désactivée seulement par un `false` explicite', () => {
    const base = { id: 'sherlock', target: 'alice', kind: 'username' }
    expect(validateAddonRunRequest(base)).toMatchObject({ ok: true, verify: true })
    expect(validateAddonRunRequest({ ...base, verify: true })).toMatchObject({ verify: true })
    expect(validateAddonRunRequest({ ...base, verify: 'non' })).toMatchObject({ verify: true })
    expect(validateAddonRunRequest({ ...base, verify: 0 })).toMatchObject({ verify: true })
    expect(validateAddonRunRequest({ ...base, verify: false })).toMatchObject({ ok: true, verify: false })
  })
})

describe('premier passage : résultats « trouvé » et signal du code HTTP', () => {
  it('lit les 25 lignes « Claimed » avec leur code HTTP', () => {
    const hits = sherlockHits(first)
    expect(hits).toHaveLength(25)
    expect(hits[0]).toEqual({ site: '7Cups', url: 'https://www.7cups.com/@torvalds', httpStatus: 202 })
    expect(hits.filter((h) => h.httpStatus === 404).map((h) => h.site)).toEqual(['Chatujme.cz', 'Discord.bio', 'Dribbble'])
    expect(counterCheckHits(sherlock, first)).toEqual(hits)
    // Add-on sans contre-vérification : rien.
    expect(counterCheckHits(addonById('maigret')!, first)).toEqual([])
  })

  it('sans CSV (sortie de repli) ou entrée hostile : aucun résultat, aucune exception', () => {
    expect(sherlockHits([])).toEqual([])
    expect(sherlockHits(undefined)).toEqual([])
    expect(sherlockHits([{ name: 'x.csv', text: 'a,b\n1,2' }])).toEqual([])
    expect(sherlockHits([{ name: 'x.csv', text: 'name,url_user,exists,http_status\nA,javascript:alert(1),Claimed,200' }])).toEqual([])
  })
})

describe('choix des sites à revérifier', () => {
  it('les sites des résultats retenus, sans les pages d’erreur (déjà douteuses)', () => {
    const plan = planCounterCheck(sherlock, sherlockHits(first), parsed.findings)
    expect(plan.sites).toHaveLength(22)
    expect(plan.sites.slice(0, 4)).toEqual(['7Cups', '9GAG', 'Airliners', 'Apple Developer'])
    for (const errorPage of ['Chatujme.cz', 'Discord.bio', 'Dribbble']) expect(plan.sites).not.toContain(errorPage)
    expect(plan.skipped).toBe(0)
  })

  it('un profil écarté par le plafond de l’add-on n’est pas revérifié', () => {
    const plan = planCounterCheck(sherlock, sherlockHits(first), parsed.findings.slice(0, 3))
    expect(plan.sites).toEqual(['7Cups', '9GAG', 'Airliners'])
  })

  it('plafond maxSites, doublons (casse) et noms hors liste blanche', () => {
    const hits = [
      { site: 'GitHub', url: 'https://a.example/1', httpStatus: 200 },
      { site: 'github', url: 'https://a.example/2', httpStatus: 200 },
      { site: '--json=http://evil.example/x.json', url: 'https://a.example/3', httpStatus: 200 },
      { site: 'Bad\nName', url: 'https://a.example/4', httpStatus: 200 },
      { site: '', url: 'https://a.example/5', httpStatus: 200 },
      { site: 'GitLab', url: 'https://a.example/6', httpStatus: null },
      { site: 'Gitea', url: 'https://a.example/7', httpStatus: 200 }
    ]
    const findings = [
      ...hits.map((h) => ({ site: h.site, url: h.url, field: 'profile_url', value: h.url, confidence: 0.5 })),
      { site: 'Ailleurs', url: 'https://nulle-part.example/x', field: 'profile_url', value: 'x', confidence: 0.5 }
    ]
    const entry = { ...sherlock, counterCheck: { ...sherlock.counterCheck!, maxSites: 2 } }
    const plan = planCounterCheck(entry, hits, findings)
    expect(plan.sites).toEqual(['GitHub', 'GitLab'])
    // 3 noms refusés + 1 au-delà du plafond + 1 résultat absent du CSV.
    expect(plan.skipped).toBe(5)
  })

  it('liste blanche des noms de site', () => {
    for (const ok of ['GitHub', '1337x', 'Apple Developer', 'Chatujme.cz', 'Coil', "L'équipe", 'Hacker News (YC)', 'C++ Forum']) {
      expect(isCounterCheckSite(ok)).toBe(true)
    }
    for (const bad of ['', ' GitHub', 'GitHub ', '-x', '--site', 'a"b', 'a\nb', 'a\u0000b', 'a=b', 'a/b', 'a\\b', 'x'.repeat(101), 5]) {
      expect(isCounterCheckSite(bad)).toBe(false)
    }
  })
})

describe('argv du second passage', () => {
  it('un élément `--site=<nom>` par site, pseudonyme impossible après « -- »', () => {
    expect(buildCounterCheckArgv(sherlock, { outDir: '/tmp/c', username: IMPOSSIBLE, sites: ['GitHub', 'Apple Developer'] })).toEqual([
      '--local', '--print-all', '--no-color', '--timeout', '15', '--csv', '--folderoutput', '/tmp/c',
      '--site=GitHub', '--site=Apple Developer',
      '--', IMPOSSIBLE
    ])
  })

  it('refus : pseudonyme qui n’est pas le pseudonyme impossible, site invalide, liste vide ou trop longue', () => {
    const base = { outDir: '/tmp/c', username: IMPOSSIBLE, sites: ['GitHub'] }
    expect(buildCounterCheckArgv(sherlock, { ...base, username: 'torvalds' })).toBeNull()
    expect(buildCounterCheckArgv(sherlock, { ...base, username: '--nsfw' })).toBeNull()
    expect(buildCounterCheckArgv(sherlock, { ...base, sites: [] })).toBeNull()
    expect(buildCounterCheckArgv(sherlock, { ...base, sites: ['--json=x'] })).toBeNull()
    expect(buildCounterCheckArgv(sherlock, { ...base, sites: Array.from({ length: 151 }, (_, i) => `S${i}`) })).toBeNull()
    expect(buildCounterCheckArgv(sherlock, { ...base, outDir: '' })).toBeNull()
    expect(buildCounterCheckArgv(addonById('maigret')!, base)).toBeNull()
  })
})

describe('lecture du second passage', () => {
  it('Claimed → trouvé ; Available → absent, sauf réponse bloquée ; le reste → inconnu', () => {
    const verdicts = sherlockVerdicts(second, IMPOSSIBLE)!
    expect(Object.fromEntries(verdicts)).toEqual({
      '7cups': 'absent',
      '9gag': 'found',
      airliners: 'unknown', // Available mais 429 : le site n'a pas répondu à la question
      'apple developer': 'absent',
      'archive.org': 'unknown', // WAF
      bitbucket: 'unknown', // Illegal : pseudonyme refusé par la règle du site
      codecademy: 'unknown' // Unknown : erreur
    })
    // La ligne d'un AUTRE pseudonyme est ignorée.
    expect(verdicts.has('github')).toBe(false)
    expect(counterCheckVerdicts(sherlock, second, IMPOSSIBLE)).toEqual(verdicts)
  })

  it('rapport absent, sans les colonnes attendues ou pseudonyme inattendu : null', () => {
    expect(sherlockVerdicts([], IMPOSSIBLE)).toBeNull()
    expect(sherlockVerdicts([{ name: 'x.csv', text: '' }], IMPOSSIBLE)).toBeNull()
    expect(sherlockVerdicts([{ name: 'x.csv', text: 'a,b\n1,2' }], IMPOSSIBLE)).toBeNull()
    expect(sherlockVerdicts(second, 'torvalds')).toBeNull()
    expect(counterCheckVerdicts(addonById('maigret')!, second, IMPOSSIBLE)).toBeNull()
  })

  it('un site écrit deux fois : le doute l’emporte', () => {
    const head = 'username,name,url_main,url_user,exists,http_status,response_time_s\n'
    const row = (exists: string, status: string): string => `${IMPOSSIBLE},GitHub,https://g/,https://g/x,${exists},${status},0.1\n`
    const read = (text: string): string | undefined => sherlockVerdicts([{ name: 'x.csv', text: head + text }], IMPOSSIBLE)?.get('github')
    expect(read(row('Available', '404') + row('Claimed', '200'))).toBe('found')
    expect(read(row('Claimed', '200') + row('Available', '404'))).toBe('found')
    expect(read(row('Unknown', '') + row('Available', '404'))).toBe('unknown')
  })
})

describe('réponses bloquées : ni preuve, ni doute', () => {
  const head = 'username,name,url_main,url_user,exists,http_status,response_time_s\n'
  const verdictOf = (exists: string, status: string): string | undefined =>
    sherlockVerdicts(
      [{ name: 'x.csv', text: `${head}${IMPOSSIBLE},GitHub,https://g/,https://g/x,${exists},${status},0.1\n` }],
      IMPOSSIBLE
    )?.get('github')

  it('second passage : « Claimed » sur une page d’erreur ou de blocage → inconnu, pas « trouvé »', () => {
    // Limitation de débit, accès refusé, erreur du serveur : le site n'a pas répondu.
    for (const status of ['401', '403', '407', '408', '425', '429', '500', '503']) expect(verdictOf('Claimed', status)).toBe('unknown')
    // 404 pour le pseudonyme impossible alors que le vrai avait une page : réponse différente.
    expect(verdictOf('Claimed', '404')).toBe('unknown')
    expect(verdictOf('Claimed', '410')).toBe('unknown')
    // La vraie preuve d'une détection cassée : la même page « trouvé », servie sans erreur.
    expect(verdictOf('Claimed', '200')).toBe('found')
    expect(verdictOf('Claimed', '302')).toBe('found')
    expect(verdictOf('Claimed', '')).toBe('found')
  })

  it('un compte réel n’est pas déclassé parce que le second passage est limité en débit', () => {
    const hits = [
      { site: 'GitHub', url: 'https://github.com/torvalds', httpStatus: 200 },
      { site: 'Reddit', url: 'https://www.reddit.com/user/torvalds', httpStatus: 200 }
    ]
    const result = {
      findings: hits.map((h) => ({ site: h.site, url: h.url, field: 'profile_url', value: h.url, confidence: 0.5 }))
    } as unknown as typeof parsed
    const text =
      head +
      `${IMPOSSIBLE},GitHub,https://g/,https://g/x,Claimed,429,0.1\n` +
      `${IMPOSSIBLE},Reddit,https://r/,https://r/x,Claimed,503,0.1\n`
    const applied = applyCounterCheck(result, hits, sherlockVerdicts([{ name: 'x.csv', text }], IMPOSSIBLE), 'done')
    expect(applied.summary).toEqual({ state: 'done', confirmed: 0, doubtful: 0, unchecked: 2 })
    expect(applied.result.findings.map((f) => [f.verification, f.confidence])).toEqual([
      ['unchecked', 0.5],
      ['unchecked', 0.5]
    ])
  })

  it('premier passage : 404 / 410 → page d’erreur (douteux) ; 401 / 403 / 429 / 5xx → bloqué (non vérifié)', () => {
    const hit = (httpStatus: number | null) => ({ site: 'Lichess', url: 'https://lichess.org/@/x', httpStatus })
    for (const status of [404, 410, 400, 451]) {
      expect(isErrorPageHit(hit(status))).toBe(true)
      expect(isBlockedHit(hit(status))).toBe(false)
    }
    for (const status of [401, 403, 407, 408, 425, 429, 500, 502, 503, 100]) {
      expect(isErrorPageHit(hit(status))).toBe(false)
      expect(isBlockedHit(hit(status))).toBe(true)
    }
    for (const status of [200, 202, 301, null]) {
      expect(isErrorPageHit(hit(status))).toBe(false)
      expect(isBlockedHit(hit(status))).toBe(false)
    }
  })

  it('premier passage bloqué : jamais revérifié, « non vérifié » à 50 %, quoi que dise le second passage', () => {
    const hits = [
      { site: 'Lichess', url: 'https://lichess.org/@/x', httpStatus: 429 },
      { site: 'GitHub', url: 'https://github.com/x', httpStatus: 200 }
    ]
    const findings = hits.map((h) => ({ site: h.site, url: h.url, field: 'profile_url', value: h.url, confidence: 0.5 }))
    const plan = planCounterCheck(sherlock, hits, findings)
    expect(plan.sites).toEqual(['GitHub'])
    expect(plan.skipped).toBe(1)
    const result = { findings } as unknown as typeof parsed
    for (const verdict of ['found', 'absent'] as const) {
      const applied = applyCounterCheck(result, hits, new Map([['lichess', verdict], ['github', 'absent']]), 'done')
      expect(applied.result.findings[0]).toMatchObject({ verification: 'unchecked', confidence: 0.5 })
      expect(applied.result.findings[1]).toMatchObject({ verification: 'confirmed', confidence: 0.8 })
    }
    expect(applyCounterCheck(result, hits, null, 'off').summary).toEqual({ state: 'off', confirmed: 0, doubtful: 0, unchecked: 2 })
  })
})

describe('fusion des deux passages en verdicts', () => {
  it('confirmé / douteux / non vérifié, avec les confiances annoncées', () => {
    const verdicts = sherlockVerdicts(second, IMPOSSIBLE)
    const { result, summary } = applyCounterCheck(parsed, sherlockHits(first), verdicts, 'done')
    const by = (site: string) => result.findings.find((f) => f.site === site)!
    expect(by('7Cups')).toMatchObject({ verification: 'confirmed', confidence: 0.8 })
    expect(by('Apple Developer')).toMatchObject({ verification: 'confirmed', confidence: 0.8 })
    // Le site « trouve » aussi le pseudonyme impossible.
    expect(by('9GAG')).toMatchObject({ verification: 'doubtful', confidence: 0.1 })
    // Page d'erreur dès le premier passage (404), sans requête de plus.
    expect(by('Dribbble')).toMatchObject({ verification: 'doubtful', confidence: 0.1 })
    // Site bloqué, pare-feu, pseudonyme refusé, erreur, ou absent du second rapport.
    for (const site of ['Airliners', 'Archive.org', 'BitBucket', 'Codecademy', 'Chess']) {
      expect(by(site)).toMatchObject({ verification: 'unchecked', confidence: SHERLOCK_CONFIDENCE })
    }
    expect(summary).toEqual({ state: 'done', confirmed: 2, doubtful: 4, unchecked: 19 })
    expect(COUNTER_CHECK_CONFIDENCE).toEqual({ confirmed: 0.8, doubtful: 0.1 })
    // Le pseudonyme impossible n'apparaît dans aucun résultat.
    expect(JSON.stringify(result)).not.toContain(IMPOSSIBLE)
    // L'entrée n'est pas modifiée.
    expect(parsed.findings[0]).not.toHaveProperty('verification')
  })

  it('second passage annulé, hors délai ou en échec : tout reste « non vérifié » (hors pages d’erreur)', () => {
    for (const state of ['cancelled', 'timeout', 'failed', 'off'] as const) {
      const { result, summary } = applyCounterCheck(parsed, sherlockHits(first), null, state)
      expect(summary).toEqual({ state, confirmed: 0, doubtful: 3, unchecked: 22 })
      expect(result.findings.filter((f) => f.verification === 'unchecked').every((f) => f.confidence === 0.5)).toBe(true)
      expect(result.findings).toHaveLength(parsed.findings.length)
    }
  })

  it('sortie de repli (stdout, sans CSV) : aucun rapprochement possible, tout est « non vérifié »', () => {
    const { result, summary } = applyCounterCheck(parsed, [], sherlockVerdicts(second, IMPOSSIBLE), 'failed')
    expect(summary).toEqual({ state: 'failed', confirmed: 0, doubtful: 0, unchecked: 25 })
    expect(result.findings.every((f) => f.verification === 'unchecked' && f.confidence === 0.5)).toBe(true)
  })
})

describe('rapport', () => {
  it('le verdict et le bilan traversent buildAddonReport / parseLookupReport', () => {
    const { result, summary } = applyCounterCheck(parsed, sherlockHits(first), sherlockVerdicts(second, IMPOSSIBLE), 'done')
    const report = buildAddonReport(sherlock, {
      runId: 'r', target: 'torvalds', kind: 'username', durationS: 1, result, exitOk: true, fetchedAt: '2026-11-17T00:00:00Z', verification: summary
    })!
    const outcome = report.outcomes[0]
    expect(outcome.verification).toEqual({ state: 'done', confirmed: 2, doubtful: 4, unchecked: 19 })
    expect(outcome.findings[0]).toMatchObject({ site: '7Cups', verification: 'confirmed', confidence: 0.8 })
    expect(outcome.findings.filter((f) => f.verification === 'doubtful')).toHaveLength(4)
  })

  it('sans contre-vérification : aucune clé ajoutée (rapports des autres outils inchangés)', () => {
    const report = buildAddonReport(sherlock, {
      runId: 'r', target: 'torvalds', kind: 'username', durationS: 1, result: parsed, exitOk: true, fetchedAt: '2026-11-17T00:00:00Z'
    })!
    expect(report.outcomes[0]).not.toHaveProperty('verification')
    expect(report.outcomes[0].findings[0]).not.toHaveProperty('verification')
  })

  it('valeurs inconnues ou hostiles écartées à la lecture', () => {
    const raw = {
      target: { kind: 'username', value: 'a' },
      run_id: 'r',
      duration_s: 1,
      outcomes: [
        {
          slug: 'addon_sherlock', version: '1', status: 'ok', duration_s: 1, error: null, blocked_reason: null,
          verification: { state: 'done', confirmed: -3, doubtful: 2.5, unchecked: 1e12, extra: 'x' },
          findings: [
            { site: 'A', url: 'https://a.example/x', field: 'profile_url', value: 'https://a.example/x', confidence: 0.5, verification: 'certain' },
            { site: 'B', url: 'https://b.example/x', field: 'profile_url', value: 'https://b.example/x', confidence: 0.5, verification: { toString: 1 } },
            { site: 'C', url: 'https://c.example/x', field: 'profile_url', value: 'https://c.example/x', confidence: 0.5, verification: 'doubtful' }
          ]
        },
        { slug: 'autre', version: '1', status: 'ok', duration_s: 1, error: null, blocked_reason: null, verification: { state: 'sûr' }, findings: [] }
      ]
    }
    const report = parseLookupReport(JSON.stringify(raw))!
    expect(report.outcomes[0].verification).toEqual({ state: 'done', confirmed: 0, doubtful: 0, unchecked: 1_000_000 })
    expect(report.outcomes[0].findings.map((f) => f.verification)).toEqual([undefined, undefined, 'doubtful'])
    expect(report.outcomes[1]).not.toHaveProperty('verification')
  })
})
