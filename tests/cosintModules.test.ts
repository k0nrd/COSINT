/**
 * v2.0 — Contrat partagé des modules OSINT (src/shared/cosintModules.ts).
 *
 * Verrouille ce qui protège la frontière renderer → main → Python :
 *  1. toute requête du renderer est validée (cible bornée, sans caractère de
 *     contrôle ; slugs conformes ; types connus) ;
 *  2. une cible commençant par « - » reste une VALEUR (forme --target=) ;
 *  3. les sorties JSON de la CLI sont lues défensivement (plafonds, champs
 *     inconnus ignorés, URLs non http(s) écartées, confiance bornée) ;
 *  4. un module « offensive » ou refusé n'est jamais proposé sur une entité.
 */
import { describe, expect, it } from 'vitest'
import {
  MODULE_LIMITS,
  buildLintArgv,
  buildListArgv,
  buildLookupArgv,
  buildNewArgv,
  classifyLookupResult,
  classifyLookupRun,
  createProgressLimiter,
  defaultRunSlugs,
  ENTITY_TYPE_TO_MODULE_KIND,
  entityTypeToModuleKind,
  EXPLICIT_ONLY_MODULES,
  FINDING_FIELD_TO_ENTITY_TYPE,
  findingFieldEntityType,
  isExplicitOnlyModule,
  isPathInside,
  isValidSlug,
  LINT_IDENTITY_LIMITS,
  MARKET_ENTITY_TYPE_TO_KIND,
  MAX_DOMAINS_TOTAL,
  MODULE_FIELD_DETAIL_OVERRIDES,
  moduleFieldDetailOverride,
  moduleRunKind,
  modulesForEntity,
  parseCosintVersion,
  parseDomainsTotal,
  parseLintIdentity,
  parseLintResult,
  parseLookupReport,
  parseModuleList,
  parseNewModuleResult,
  validateLookupRequest,
  validateNewModuleRequest,
  type ModuleInfo,
  type NewModuleRequest
} from '@shared/cosintModules'

describe('validateLookupRequest', () => {
  const ok = { target: '  alice  ', kind: 'username', modules: ['mastodon_profile'] }

  it('accepte une requête valide et rogne la cible', () => {
    expect(validateLookupRequest(ok)).toEqual({
      target: 'alice',
      kind: 'username',
      modules: ['mastodon_profile']
    })
  })

  it('refuse les formes non objet', () => {
    for (const bad of [null, undefined, 'x', 42, [], [ok]]) expect(validateLookupRequest(bad)).toBeNull()
  })

  it('refuse une cible vide, trop longue ou non textuelle', () => {
    expect(validateLookupRequest({ ...ok, target: '   ' })).toBeNull()
    expect(validateLookupRequest({ ...ok, target: 42 })).toBeNull()
    expect(validateLookupRequest({ ...ok, target: 'a'.repeat(MODULE_LIMITS.maxTargetLength + 1) })).toBeNull()
    expect(validateLookupRequest({ ...ok, target: 'a'.repeat(MODULE_LIMITS.maxTargetLength) })).not.toBeNull()
  })

  it('refuse les caractères de contrôle (C0, DEL, C1) dans la cible', () => {
    for (const t of ['a\nb', 'a\u0000b', 'a\rb', 'a\u001bb', 'a\u007fb', 'a\u0085b', 'a\tb']) {
      expect(validateLookupRequest({ ...ok, target: t })).toBeNull()
    }
  })

  it('accepte une cible commençant par « - » (transmise ensuite en --target=)', () => {
    const req = validateLookupRequest({ ...ok, target: '--include-offensive' })
    expect(req?.target).toBe('--include-offensive')
  })

  it('refuse un type de cible inconnu', () => {
    expect(validateLookupRequest({ ...ok, kind: 'auto' })).toBeNull()
    expect(validateLookupRequest({ ...ok, kind: 'USERNAME' })).toBeNull()
  })

  it('valide les slugs (regex du contrat, « all » réservé) et déduplique', () => {
    expect(validateLookupRequest({ ...ok, modules: [] })).toBeNull()
    expect(validateLookupRequest({ ...ok, modules: 'mastodon_profile' })).toBeNull()
    for (const bad of ['Mastodon', '1abc', 'a', '-x', 'a-b', 'a b', '../x', 'all', 'a'.repeat(65), 42]) {
      expect(validateLookupRequest({ ...ok, modules: [bad] })).toBeNull()
    }
    expect(validateLookupRequest({ ...ok, modules: ['ab', 'ab', 'cd_2'] })?.modules).toEqual(['ab', 'cd_2'])
  })

  it('plafonne le nombre de modules par recherche', () => {
    const many = Array.from({ length: MODULE_LIMITS.maxModulesPerRun + 1 }, (_, i) => `m${i}x`)
    expect(validateLookupRequest({ ...ok, modules: many })).toBeNull()
    expect(validateLookupRequest({ ...ok, modules: many.slice(1) })?.modules).toHaveLength(
      MODULE_LIMITS.maxModulesPerRun
    )
  })
})

describe('validateNewModuleRequest', () => {
  const ok: NewModuleRequest = {
    slug: 'mon_site',
    name: 'Mon site',
    kind: 'username',
    targets: ['username', 'username', 'social'],
    author: 'Alice',
    contact: 'alice@exemple.org',
    urlTemplate: 'https://site.tld/@{target}'
  }

  it('accepte une demande valide (cibles dédupliquées)', () => {
    expect(validateNewModuleRequest(ok)).toEqual({ ...ok, targets: ['username', 'social'] })
  })

  it('refuse un slug invalide', () => {
    for (const slug of ['Mon', 'a', '1x', 'a-b', 'all', '../x']) {
      expect(validateNewModuleRequest({ ...ok, slug })).toBeNull()
    }
  })

  it('borne nom, auteur et contact, sans caractères de contrôle', () => {
    expect(validateNewModuleRequest({ ...ok, name: '' })).toBeNull()
    expect(validateNewModuleRequest({ ...ok, name: 'x'.repeat(121) })).toBeNull()
    expect(validateNewModuleRequest({ ...ok, author: 'a\nb' })).toBeNull()
    expect(validateNewModuleRequest({ ...ok, contact: 'c'.repeat(201) })).toBeNull()
  })

  it('exige un gabarit https:// contenant {target} et un hôte analysable', () => {
    for (const urlTemplate of [
      'http://site.tld/{target}',
      'https://site.tld/profil',
      'javascript:alert(1)//{target}',
      'https://{target}',
      'https:///{target}',
      'https://user:pw@site.tld/{target}',
      'https://{target}.site.tld/',
      'https://site.tld/{target}\nx'
    ]) {
      expect(validateNewModuleRequest({ ...ok, urlTemplate })).toBeNull()
    }
    expect(validateNewModuleRequest({ ...ok, urlTemplate: 'https://site.tld/u?q={target}' })).not.toBeNull()
  })

  it('refuse un type ou des cibles invalides', () => {
    expect(validateNewModuleRequest({ ...ok, kind: 'nope' })).toBeNull()
    expect(validateNewModuleRequest({ ...ok, targets: [] })).toBeNull()
    expect(validateNewModuleRequest({ ...ok, targets: ['username', 'nope'] })).toBeNull()
  })
})

describe('construction des argv', () => {
  it('lookup : la cible est passée en --target=<valeur>, même si elle commence par « - »', () => {
    const argv = buildLookupArgv(
      { target: '-y', kind: 'username', modules: ['ab', 'cd'] },
      { outFile: '/tmp/r.json', modulesDirs: ['/app/modules', '/u/mods'], timeoutS: 110.7 }
    )
    expect(argv).toEqual([
      'lookup',
      '--target=-y',
      '--kind',
      'username',
      '--modules',
      'ab,cd',
      '--format',
      'json',
      '--out',
      '/tmp/r.json',
      '--modules-dir',
      '/app/modules',
      '--modules-dir',
      '/u/mods',
      '--timeout',
      '110'
    ])
    // Aucune option de consentement offensif n'est jamais produite.
    expect(argv).not.toContain('--include-offensive')
    expect(argv).not.toContain('-y')
  })

  it('module list / lint', () => {
    expect(buildListArgv(['/a', '/b'])).toEqual([
      'module',
      'list',
      '--format',
      'json',
      '--modules-dir',
      '/a',
      '--modules-dir',
      '/b'
    ])
    expect(buildLintArgv('/u/mods/ab')).toEqual(['module', 'lint', '/u/mods/ab', '--format', 'json'])
  })

  it('module new : champs libres en --opt=<valeur>, sans saisie interactive', () => {
    const argv = buildNewArgv(
      {
        slug: 'ab',
        name: '-n',
        kind: 'username',
        targets: ['username', 'social'],
        author: '--author',
        contact: 'c@d.e',
        urlTemplate: 'https://s.tld/{target}'
      },
      '/u/mods'
    )
    expect(argv).toEqual([
      'module',
      'new',
      'ab',
      '--kind',
      'username',
      '--targets',
      'username,social',
      '--name=-n',
      '--author=--author',
      '--contact=c@d.e',
      '--url-template=https://s.tld/{target}',
      '--dest',
      '/u/mods',
      '--format',
      'json',
      '--no-input'
    ])
  })
})

describe('parseModuleList', () => {
  const dirs = { bundled: 'C:\\Program Files\\COSINT\\resources\\cosint\\modules', user: 'C:\\Users\\a\\AppData\\Roaming\\COSINT\\cosint-modules' }
  const entry = {
    slug: 'mastodon_profile',
    name: 'Mastodon',
    version: '1.0.0',
    kind: 'social',
    targets: ['username', 'social', 'nope'],
    tier: 'bundled',
    state: 'declared',
    path: 'C:\\Program Files\\COSINT\\resources\\cosint\\modules\\mastodon_profile',
    description: 'Profils Mastodon',
    author: 'COSINT',
    domains: ['mastodon.social', 42],
    issues: [{ code: 'W1', severity: 'warning', message: 'attention', line: 3 }, { code: 'x' }],
    secret_field: 'ignoré'
  }

  it('lit une entrée valide, ignore les champs inconnus', () => {
    const [m] = parseModuleList(JSON.stringify({ cosint_version: '0.3.0', modules: [entry] }), dirs)
    expect(m).toEqual({
      slug: 'mastodon_profile',
      name: 'Mastodon',
      version: '1.0.0',
      kind: 'social',
      targets: ['username', 'social'],
      tier: 'bundled',
      state: 'declared',
      origin: 'bundled',
      description: 'Profils Mastodon',
      author: 'COSINT',
      domains: ['mastodon.social'],
      issues: [{ code: 'W1', severity: 'warning', message: 'attention', line: 3 }],
      source: 'bundled',
      license: null
    })
    expect(m).not.toHaveProperty('secret_field')
    expect(m).not.toHaveProperty('path')
    expect(m).not.toHaveProperty('entityTypes')
  })

  it('domains_total : lu quand il est valide, ignoré sinon (jamais de « + N autres » inventé)', () => {
    const one = (extra: Record<string, unknown>): ModuleInfo =>
      parseModuleList(JSON.stringify({ modules: [{ ...entry, domains: ['a.example.org', 'b.example.org'], ...extra }] }), dirs)[0]
    expect(one({ domains_total: 463 }).domainsTotal).toBe(463)
    expect(one({ domains_total: 2 }).domainsTotal).toBe(2) // égal à la liste : accepté
    expect(one({ domains_total: MAX_DOMAINS_TOTAL }).domainsTotal).toBe(2000)
    for (const bad of [undefined, null, 1, 0, -5, 2.5, MAX_DOMAINS_TOTAL + 1, 1e9, '463', true, [463], { n: 463 }, Number.NaN]) {
      const m = one({ domains_total: bad })
      expect(m, String(bad)).not.toHaveProperty('domainsTotal')
      expect(m.domains, String(bad)).toEqual(['a.example.org', 'b.example.org'])
    }
    // La clé camelCase n'est pas celle de la liste du moteur.
    expect(one({ domainsTotal: 463 })).not.toHaveProperty('domainsTotal')
    // Liste coupée à 100 par l'application : le total reste comparé aux hôtes GARDÉS.
    const many = Array.from({ length: 300 }, (_, i) => `d${i}.example.org`)
    const cut = one({ domains: many, domains_total: 300 })
    expect(cut.domains).toHaveLength(100)
    expect(cut.domainsTotal).toBe(300)
    expect(one({ domains: many, domains_total: 99 })).not.toHaveProperty('domainsTotal')
  })

  it('parseDomainsTotal : entier entre le nombre listé et 2000', () => {
    expect(parseDomainsTotal(50, 50)).toBe(50)
    expect(parseDomainsTotal(463, 50)).toBe(463)
    expect(parseDomainsTotal(0, 0)).toBe(0)
    expect(parseDomainsTotal(49, 50)).toBeNull()
    expect(parseDomainsTotal(2001, 50)).toBeNull()
    expect(parseDomainsTotal('463', 50)).toBeNull()
    expect(parseDomainsTotal(Number.POSITIVE_INFINITY, 50)).toBeNull()
  })

  it('opsec_notice : posé pour true seulement ; absent pour false, « true », 1 ou rien', () => {
    const one = (extra: Record<string, unknown>): ModuleInfo =>
      parseModuleList(JSON.stringify({ modules: [{ ...entry, ...extra }] }), dirs)[0]
    expect(one({ opsec_notice: true }).opsecNotice).toBe(true)
    for (const bad of [false, 'true', 1, null, undefined, 'yes', [true], {}]) {
      expect(one({ opsec_notice: bad }), String(bad)).not.toHaveProperty('opsecNotice')
    }
    expect(one({})).not.toHaveProperty('opsecNotice')
    expect(one({ opsecNotice: true })).not.toHaveProperty('opsecNotice')
    // Un module refusé garde l'avertissement (plus prudent), jamais la dispense.
    expect(one({ opsec_notice: true, state: 'refused' }).opsecNotice).toBe(true)
  })

  it('offline : posé pour true seulement, et jamais pour un module refusé', () => {
    const one = (extra: Record<string, unknown>): ModuleInfo =>
      parseModuleList(JSON.stringify({ modules: [{ ...entry, ...extra }] }), dirs)[0]
    expect(one({ offline: true }).offline).toBe(true)
    for (const bad of [false, 'true', 1, null, undefined, {}]) {
      expect(one({ offline: bad }), String(bad)).not.toHaveProperty('offline')
    }
    expect(one({})).not.toHaveProperty('offline')
    expect(one({ offline: true, state: 'refused' })).not.toHaveProperty('offline')
    expect(one({ offline: true, state: 'inconnu' })).not.toHaveProperty('offline')
  })

  it('Market : licence lue dans la liste, source par défaut d’après l’origine', () => {
    const user = { ...entry, slug: 'mon_site', license: ' MIT ', path: 'c:/users/A/appdata/roaming/cosint/cosint-modules/mon_site' }
    const list = parseModuleList(
      JSON.stringify({
        modules: [
          { ...entry, license: 'Apache-2.0' },
          user,
          { ...entry, slug: 'sans_licence', license: '' },
          { ...entry, slug: 'licence_fausse', license: 42 },
          { ...entry, slug: 'licence_longue', license: 'x'.repeat(500) },
          // Une « source » venue du moteur n'est jamais recopiée telle quelle.
          { ...entry, slug: 'source_forgee', source: 'market', entityTypes: ['ip'] }
        ]
      }),
      dirs
    )
    expect(list.map((m) => [m.slug, m.source, m.license])).toEqual([
      ['mastodon_profile', 'bundled', 'Apache-2.0'],
      ['mon_site', 'personal', 'MIT'],
      ['sans_licence', 'bundled', null],
      ['licence_fausse', 'bundled', null],
      ['licence_longue', 'bundled', 'x'.repeat(64)],
      ['source_forgee', 'bundled', null]
    ])
    expect(list[5]).not.toHaveProperty('entityTypes')
  })

  it('origine « user » si le chemin est sous le dossier utilisateur (casse Windows ignorée)', () => {
    const user = { ...entry, slug: 'mon_site', path: 'c:/users/A/appdata/roaming/cosint/cosint-modules/mon_site' }
    const sneaky = {
      ...entry,
      slug: 'sournois',
      path: 'C:\\Users\\a\\AppData\\Roaming\\COSINT\\cosint-modules-evil\\x'
    }
    const traversal = {
      ...entry,
      slug: 'remonte',
      path: 'C:\\Users\\a\\AppData\\Roaming\\COSINT\\cosint-modules\\..\\..\\x'
    }
    const list = parseModuleList(JSON.stringify({ modules: [user, sneaky, traversal] }), dirs)
    expect(list.map((m) => [m.slug, m.origin])).toEqual([
      ['mon_site', 'user'],
      ['sournois', 'bundled'],
      ['remonte', 'bundled']
    ])
  })

  it('saute les entrées invalides et les slugs en double', () => {
    const list = parseModuleList(
      JSON.stringify([
        entry,
        { ...entry },
        { ...entry, slug: 'Bad' },
        { ...entry, slug: 'k2', kind: 'nope' },
        { ...entry, slug: 'k3', tier: 'root' },
        'texte',
        null
      ]),
      dirs
    )
    expect(list.map((m) => m.slug)).toEqual(['mastodon_profile'])
  })

  it('état inconnu → « refused » (échec fermé) ; trust_tier accepté', () => {
    const [m] = parseModuleList(JSON.stringify([{ ...entry, tier: undefined, trust_tier: 'local', state: 'loaded' }]), dirs)
    expect(m.state).toBe('refused')
    expect(m.tier).toBe('local')
  })

  it('plafonne les chaînes et le nombre de modules', () => {
    const long = 'x'.repeat(MODULE_LIMITS.maxStringLength + 50)
    const [m] = parseModuleList(JSON.stringify([{ ...entry, description: long }]), dirs)
    expect(m.description).toHaveLength(MODULE_LIMITS.maxStringLength)
    const many = Array.from({ length: MODULE_LIMITS.maxModules + 20 }, (_, i) => ({ ...entry, slug: `m${i}x` }))
    expect(parseModuleList(JSON.stringify(many), dirs)).toHaveLength(MODULE_LIMITS.maxModules)
  })

  it('JSON invalide ou inattendu → liste vide', () => {
    for (const bad of ['', 'pas du json', '{"modules": 3}', 'null', '42']) {
      expect(parseModuleList(bad, dirs)).toEqual([])
    }
  })

  it('même slug dans les deux dossiers : le module embarqué l’emporte, quel que soit l’ordre', () => {
    // La CLI trie par slug puis version : la copie locale 0.1.0 arrive AVANT l'officiel 1.0.0.
    const local = { ...entry, version: '0.1.0', name: 'Copie locale', tier: 'local', path: `${dirs.user}/${entry.slug}` }
    const official = { ...entry, version: '1.0.0', name: 'Officiel', path: `${dirs.bundled}/${entry.slug}` }
    for (const order of [
      [local, official],
      [official, local]
    ]) {
      const list = parseModuleList(JSON.stringify({ modules: order }), dirs)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ origin: 'bundled', version: '1.0.0', name: 'Officiel', duplicateSlug: true })
    }
  })

  it('le module embarqué garde la place de la copie qu’il remplace ; sans doublon, aucun drapeau', () => {
    const other = { ...entry, slug: 'autre_module', path: `${dirs.bundled}/autre_module` }
    const local = { ...entry, version: '0.1.0', tier: 'local', path: `${dirs.user}/${entry.slug}` }
    const official = { ...entry, version: '1.0.0', path: `${dirs.bundled}/${entry.slug}` }
    const list = parseModuleList(JSON.stringify([local, other, official]), dirs)
    expect(list.map((m) => [m.slug, m.origin, m.version])).toEqual([
      [entry.slug, 'bundled', '1.0.0'],
      ['autre_module', 'bundled', other.version]
    ])
    expect(list[1].duplicateSlug).toBeUndefined()
  })

  it('doublon de même origine : la version la plus haute gagne (celle que le moteur exécute), sinon le premier', () => {
    const a = { ...entry, version: '0.9.0', name: 'A', path: `${dirs.user}/a/${entry.slug}` }
    const b = { ...entry, version: '0.10.0', name: 'B', path: `${dirs.user}/b/${entry.slug}` }
    // 0.10.0 > 0.9.0 (comparaison numérique, pas alphabétique), dans les deux ordres.
    for (const order of [
      [a, b],
      [b, a]
    ]) {
      const list = parseModuleList(JSON.stringify(order), dirs)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ origin: 'user', version: '0.10.0', name: 'B', duplicateSlug: true })
      expect(list[0].duplicateIssues).toBeUndefined()
    }
    // Versions égales ou non numériques : le premier reste.
    const same = parseModuleList(JSON.stringify([a, { ...b, version: '0.9.0' }]), dirs)
    expect(same[0]).toMatchObject({ name: 'A', duplicateSlug: true })
    const odd = parseModuleList(JSON.stringify([a, { ...b, version: '1.0.0-beta' }]), dirs)
    expect(odd[0]).toMatchObject({ name: 'A', duplicateSlug: true })
  })

  it('slug réservé (R002) : le module embarqué admis est gardé, le refus du module masqué reste visible', () => {
    // Sortie réelle du moteur : une entrée embarquée « declared » et une entrée locale
    // « refused » (R002) de même slug.
    const official = { ...entry, issues: [], path: `${dirs.bundled}/${entry.slug}` }
    const shadow = {
      ...entry,
      name: 'Shadow',
      version: '0.1.0',
      trust_tier: 'local',
      tier: undefined,
      state: 'refused',
      path: `${dirs.user}/${entry.slug}`,
      issues: [{ code: 'R002', severity: 'error', message: 'slug reserve: renommer ce module' }]
    }
    for (const order of [
      [shadow, official],
      [official, shadow]
    ]) {
      const list = parseModuleList(JSON.stringify({ modules: order }), dirs)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ origin: 'bundled', state: 'declared', name: 'Mastodon', duplicateSlug: true })
      expect(list[0].issues).toEqual([])
      expect(list[0].duplicateIssues).toEqual([
        { code: 'R002', severity: 'error', message: 'slug reserve: renommer ce module' }
      ])
    }
  })

  it('doublon de même origine : un module admis l’emporte sur un refusé, dont les problèmes sont gardés', () => {
    const refused = {
      ...entry,
      version: '9.0.0',
      state: 'refused',
      path: `${dirs.user}/a/${entry.slug}`,
      issues: [{ code: 'A010', severity: 'error', message: 'import interdit' }]
    }
    const declared = { ...entry, version: '0.1.0', issues: [], path: `${dirs.user}/b/${entry.slug}` }
    const third = { ...entry, version: '0.0.1', issues: [], path: `${dirs.user}/c/${entry.slug}` }
    for (const order of [
      [refused, declared, third],
      [declared, third, refused],
      [third, refused, declared]
    ]) {
      const list = parseModuleList(JSON.stringify(order), dirs)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ state: 'declared', version: '0.1.0', duplicateSlug: true })
      expect(list[0].duplicateIssues?.map((i) => i.code)).toEqual(['A010'])
    }
  })
})

describe('isPathInside', () => {
  it('compare des chemins normalisés', () => {
    expect(isPathInside('/home/a/mods/x', '/home/a/mods')).toBe(true)
    expect(isPathInside('/home/a/mods', '/home/a/mods/')).toBe(true)
    expect(isPathInside('/home/a/mods2/x', '/home/a/mods')).toBe(false)
    expect(isPathInside('/home/a/mods/../b', '/home/a/mods')).toBe(false)
    expect(isPathInside('/home/A/mods/x', '/home/a/mods')).toBe(false)
    expect(isPathInside('x', '/')).toBe(false)
    expect(isPathInside('', '/a')).toBe(false)
  })
})

describe('parseLookupReport', () => {
  const finding = {
    site: 'mastodon.social',
    url: 'https://mastodon.social/@alice',
    field: 'profile_url',
    value: 'https://mastodon.social/@alice',
    confidence: 0.9,
    source: 'mastodon_profile@1.0.0',
    fetched_at: '2026-11-09T10:00:00Z',
    raw_evidence: 'abcdef0123456789'
  }
  const report = {
    target: { kind: 'username', value: 'alice', locale: 'fr' },
    run_id: 'r1',
    duration_s: 1.5,
    total_findings: 1,
    outcomes: [
      {
        slug: 'mastodon_profile',
        version: '1.0.0',
        trust_tier: 'bundled',
        status: 'ok',
        duration_s: 1.2,
        error: null,
        blocked_reason: null,
        findings: [finding]
      }
    ],
    correlations: []
  }

  it('convertit snake_case → camelCase et ignore les champs inconnus', () => {
    expect(parseLookupReport(JSON.stringify(report))).toEqual({
      target: { kind: 'username', value: 'alice' },
      runId: 'r1',
      durationS: 1.5,
      totalFindings: 1,
      outcomes: [
        {
          slug: 'mastodon_profile',
          version: '1.0.0',
          status: 'ok',
          durationS: 1.2,
          error: null,
          blockedReason: null,
          findings: [
            {
              site: 'mastodon.social',
              url: 'https://mastodon.social/@alice',
              field: 'profile_url',
              value: 'https://mastodon.social/@alice',
              confidence: 0.9,
              source: 'mastodon_profile@1.0.0',
              fetchedAt: '2026-11-09T10:00:00Z'
            }
          ]
        }
      ]
    })
  })

  it('ne garde que les URLs http(s) et borne la confiance', () => {
    const bad = (url: unknown, confidence: unknown) =>
      parseLookupReport(JSON.stringify({ ...report, outcomes: [{ ...report.outcomes[0], findings: [{ ...finding, url, confidence }] }] }))
        ?.outcomes[0].findings[0]
    expect(bad('javascript:alert(1)', 2)).toMatchObject({ url: '', confidence: 1 })
    expect(bad('file:///etc/passwd', -3)).toMatchObject({ url: '', confidence: 0 })
    expect(bad('pas une url', 'x')).toMatchObject({ url: '', confidence: 0 })
    expect(bad('http://exemple.org/a', 0.5)).toMatchObject({ url: 'http://exemple.org/a', confidence: 0.5 })
  })

  it('statut inconnu → « error » ; blocked_reason conservé', () => {
    const r = parseLookupReport(
      JSON.stringify({
        ...report,
        outcomes: [{ ...report.outcomes[0], status: 'weird' }, { ...report.outcomes[0], status: 'blocked', blocked_reason: 'captcha', findings: [] }]
      })
    )
    expect(r?.outcomes.map((o) => [o.status, o.blockedReason])).toEqual([
      ['error', null],
      ['blocked', 'captcha']
    ])
  })

  it('plafonne le nombre total de résultats du run', () => {
    const findings = Array.from({ length: 400 }, () => finding)
    const r = parseLookupReport(
      JSON.stringify({ ...report, outcomes: [{ ...report.outcomes[0], findings }, { ...report.outcomes[0], findings }] })
    )
    const count = r?.outcomes.reduce((n, o) => n + o.findings.length, 0)
    expect(count).toBe(MODULE_LIMITS.maxFindingsPerRun)
    expect(r?.totalFindings).toBe(MODULE_LIMITS.maxFindingsPerRun)
  })

  it('le plafond n’est jamais silencieux : nombre de résultats coupés par module', () => {
    const findings = Array.from({ length: 400 }, () => finding)
    const r = parseLookupReport(
      JSON.stringify({
        ...report,
        outcomes: [
          { ...report.outcomes[0], slug: 'mod_a', findings },
          { ...report.outcomes[0], slug: 'mod_b', findings },
          { ...report.outcomes[0], slug: 'mod_c', findings: [finding, finding, finding] }
        ]
      })
    )
    const cap = MODULE_LIMITS.maxFindingsPerRun
    expect(r?.outcomes.map((o) => [o.slug, o.findings.length, o.truncated])).toEqual([
      ['mod_a', 400, undefined],
      ['mod_b', cap - 400, 800 - cap],
      ['mod_c', 0, 3]
    ])
    expect(r?.truncatedFindings).toBe(800 - cap + 3)
  })

  it('reprend le compteur « truncated » du moteur (facultatif) et l’additionne', () => {
    const findings = Array.from({ length: MODULE_LIMITS.maxFindingsPerRun + 10 }, () => finding)
    const r = parseLookupReport(
      JSON.stringify({
        ...report,
        outcomes: [
          { ...report.outcomes[0], slug: 'mod_a', findings: [], truncated: 25 },
          { ...report.outcomes[0], slug: 'mod_b', truncated: 7, findings }
        ]
      })
    )
    expect(r?.outcomes.map((o) => o.truncated)).toEqual([25, 17])
    expect(r?.truncatedFindings).toBe(42)
  })

  it('sans coupure : aucun champ « truncated » ; valeur invalide du moteur ignorée', () => {
    const plain = parseLookupReport(JSON.stringify(report))
    expect(plain).not.toBeNull()
    expect(plain && 'truncatedFindings' in plain).toBe(false)
    expect(plain && 'truncated' in plain.outcomes[0]).toBe(false)
    for (const bad of [-3, 1.5, '12', null, 0]) {
      const r = parseLookupReport(JSON.stringify({ ...report, outcomes: [{ ...report.outcomes[0], truncated: bad }] }))
      expect(r?.outcomes[0].truncated).toBeUndefined()
    }
  })

  it('rapport partiel (instantané écrit pendant le run) : drapeau conservé, absent sinon', () => {
    expect(parseLookupReport(JSON.stringify({ ...report, partial: true }))?.partial).toBe(true)
    const plain = parseLookupReport(JSON.stringify(report))
    expect(plain && 'partial' in plain).toBe(false)
    for (const bad of [false, 'true', 1, null]) {
      const r = parseLookupReport(JSON.stringify({ ...report, partial: bad }))
      expect(r && 'partial' in r).toBe(false)
    }
  })

  it('rapport inexploitable → null', () => {
    for (const bad of ['', '{', '[]', '{"target":{"kind":"auto","value":"x"},"outcomes":[]}', '{"target":{"kind":"username","value":"x"}}']) {
      expect(parseLookupReport(bad)).toBeNull()
    }
  })
})

describe('parseLintResult / parseNewModuleResult / parseCosintVersion', () => {
  it('lint', () => {
    expect(parseLintResult('{"ok":false,"issues":[{"code":"E1","severity":"error","message":"m","file":"x.py"}]}')).toEqual({
      ok: false,
      issues: [{ code: 'E1', severity: 'error', message: 'm', file: 'x.py' }]
    })
    expect(parseLintResult('{"issues":[]}')).toBeNull()
  })

  it('module new', () => {
    expect(parseNewModuleResult('{"ok":true,"slug":"mon_site","path":"/u/x"}')).toEqual({ ok: true, slug: 'mon_site' })
    expect(parseNewModuleResult('{"ok":false,"error":"existe déjà"}')).toEqual({ ok: false, error: 'existe déjà' })
    expect(parseNewModuleResult('{"ok":true,"slug":"../x"}')).toBeNull()
    expect(parseNewModuleResult('bruit')).toBeNull()
  })

  it('version', () => {
    expect(parseCosintVersion('cosint 0.3.0\n')).toBe('0.3.0')
    expect(parseCosintVersion('rien')).toBeNull()
  })
})

describe('entityTypeToModuleKind / modulesForEntity', () => {
  it('correspondance des types d’entité, identifiants hérités compris', () => {
    expect(entityTypeToModuleKind('alias')).toBe('username')
    expect(entityTypeToModuleKind('email_address')).toBe('email')
    expect(entityTypeToModuleKind('website')).toBe('domain')
    expect(entityTypeToModuleKind('account_profile')).toBe('social')
    expect(entityTypeToModuleKind('domain')).toBe('domain')
    expect(entityTypeToModuleKind('email')).toBe('email')
    expect(entityTypeToModuleKind('phone')).toBe('phone')
    expect(entityTypeToModuleKind('social')).toBe('social')
    expect(entityTypeToModuleKind('custom:username')).toBeNull()
    expect(entityTypeToModuleKind('person')).toBeNull()
    expect(entityTypeToModuleKind('constructor')).toBeNull()
    expect(entityTypeToModuleKind('__proto__')).toBeNull()
  })

  const base: ModuleInfo = {
    slug: 'ab',
    name: 'AB',
    version: '1',
    kind: 'social',
    targets: ['username'],
    tier: 'bundled',
    state: 'declared',
    origin: 'bundled',
    description: '',
    author: '',
    domains: [],
    issues: []
  }

  it('ne propose que les modules admis, du bon type, jamais « offensive »', () => {
    const modules: ModuleInfo[] = [
      base,
      { ...base, slug: 'off', tier: 'offensive' },
      { ...base, slug: 'ref', state: 'refused' },
      { ...base, slug: 'mail', targets: ['email'] },
      { ...base, slug: 'loc', tier: 'local', origin: 'user', targets: ['email', 'username'] }
    ]
    expect(modulesForEntity(modules, 'username').map((m) => m.slug)).toEqual(['ab', 'loc'])
    expect(modulesForEntity(modules, 'email_address').map((m) => m.slug)).toEqual(['mail', 'loc'])
    expect(modulesForEntity(modules, 'custom:x')).toEqual([])
    expect(modulesForEntity(modules, 'note')).toEqual([])
  })

  it('moduleRunKind : table de base puis types ouverts aux modules du Market', () => {
    expect(moduleRunKind('username')).toBe('username')
    expect(moduleRunKind('domain_name')).toBe('domain')
    expect(moduleRunKind('email')).toBe('email') // identifiant hérité
    expect(moduleRunKind('ip')).toBe('domain')
    // « location » : les lieux créés par d'autres modules (siège, adresse d'un profil)
    // sont ouverts aux modules d'adresse du Market (fr_address_geocode).
    // « person » : ouvert à la recherche par nom du Market (person_name_search).
    for (const type of ['company', 'institution', 'address', 'city', 'wallet', 'unique_identifier', 'location', 'person']) {
      expect(moduleRunKind(type), type).toBe('meta')
    }
    for (const type of ['note', 'custom:ip', 'custom:company', 'custom:person', 'constructor', '__proto__', 'toString', '']) {
      expect(moduleRunKind(type), type).toBeNull()
    }
    expect(moduleRunKind(undefined as unknown as string)).toBeNull()
    // La table de base n'est pas modifiée : les add-ons ne voient pas ces types.
    for (const type of Object.keys(MARKET_ENTITY_TYPE_TO_KIND)) {
      expect(entityTypeToModuleKind(type), type).toBeNull()
      expect(Object.hasOwn(ENTITY_TYPE_TO_MODULE_KIND, type), type).toBe(false)
    }
  })

  it('modulesForEntity : un module avec entityTypes n’apparaît que sur ces types', () => {
    const rdapIp: ModuleInfo = { ...base, slug: 'rdap_ip', kind: 'domain', targets: ['domain'], tier: 'local', origin: 'user', entityTypes: ['ip'] }
    const dns: ModuleInfo = { ...base, slug: 'dns_records', kind: 'domain', targets: ['domain', 'email'] }
    const wayback: ModuleInfo = { ...base, slug: 'wayback_snapshots', kind: 'meta', targets: ['meta', 'domain'] }
    const gleif: ModuleInfo = { ...base, slug: 'gleif_lei', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user', entityTypes: ['company', 'institution', 'unique_identifier'] }
    const importedMeta: ModuleInfo = { ...base, slug: 'perso_meta', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user' }
    const emptyTypes: ModuleInfo = { ...base, slug: 'vide', kind: 'domain', targets: ['domain'], entityTypes: [] }
    const modules = [rdapIp, dns, wayback, gleif, importedMeta, emptyTypes]
    const slugs = (type: string): string[] => modulesForEntity(modules, type).map((m) => m.slug)

    expect(slugs('ip')).toEqual(['rdap_ip'])
    // entityTypes: ['ip'] seulement → pas sur un domaine, bien que la cible « domain » soit acceptée.
    expect(slugs('domain_name')).toEqual(['dns_records', 'wayback_snapshots', 'vide'])
    expect(slugs('website')).toEqual(['dns_records', 'wayback_snapshots', 'vide'])
    // Un module embarqué « domain » n'apparaît ni sur une IP ni sur une société ;
    // wayback_snapshots (cibles meta + domain) n'apparaît pas sur une société.
    expect(slugs('company')).toEqual(['gleif_lei'])
    expect(slugs('institution')).toEqual(['gleif_lei'])
    expect(slugs('unique_identifier')).toEqual(['gleif_lei'])
    // Un module « meta » importé (sans entityTypes) n'est proposé sur aucun de ces types.
    for (const type of ['address', 'city', 'wallet', 'location', 'person', 'custom:ip']) expect(slugs(type), type).toEqual([])
    expect(slugs('email_address')).toEqual(['dns_records'])
  })

  it('fiche personne : seul un module qui déclare entityTypes « person » y est proposé', () => {
    expect(moduleRunKind('person')).toBe('meta')
    // Les add-ons (table de base) ne voient toujours pas ce type.
    expect(entityTypeToModuleKind('person')).toBeNull()
    const nameSearch: ModuleInfo = { ...base, slug: 'person_name_search', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user', entityTypes: ['person'] }
    const wayback: ModuleInfo = { ...base, slug: 'wayback_snapshots', kind: 'meta', targets: ['meta', 'domain'] }
    const importedMeta: ModuleInfo = { ...base, slug: 'perso_meta', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user' }
    const gleif: ModuleInfo = { ...base, slug: 'gleif_lei', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user', entityTypes: ['company'] }
    const modules = [nameSearch, wayback, importedMeta, gleif]
    expect(modulesForEntity(modules, 'person').map((m) => m.slug)).toEqual(['person_name_search'])
    expect(modulesForEntity([wayback, importedMeta, gleif], 'person')).toEqual([])
    expect(modulesForEntity(modules, 'company').map((m) => m.slug)).toEqual(['gleif_lei'])
  })

  it('modules à demande explicite : absents de « tous les compatibles », gardés si on les nomme', () => {
    expect([...EXPLICIT_ONLY_MODULES].sort()).toEqual(['person_name_search', 'username_sites'])
    expect(isExplicitOnlyModule('username_sites')).toBe(true)
    expect(isExplicitOnlyModule('person_name_search')).toBe(true)
    for (const slug of ['github_profile', 'USERNAME_SITES', 'username_sites ', '', 'constructor', '__proto__', 'has']) {
      expect(isExplicitOnlyModule(slug), slug).toBe(false)
    }
    expect(isExplicitOnlyModule(undefined)).toBe(false)
    expect(isExplicitOnlyModule(42)).toBe(false)

    const pseudo: ModuleInfo[] = [
      { ...base, slug: 'github_profile', targets: ['username'] },
      { ...base, slug: 'username_sites', targets: ['username'] },
      { ...base, slug: 'keybase_profile', targets: ['username'] }
    ]
    const compatible = modulesForEntity(pseudo, 'username')
    // Le module reste PROPOSÉ sur la fiche (on peut le choisir)…
    expect(compatible.map((m) => m.slug)).toEqual(['github_profile', 'username_sites', 'keybase_profile'])
    // … mais « tous les compatibles » ne le lance pas, et l'ordre est gardé.
    expect(defaultRunSlugs(compatible)).toEqual(['github_profile', 'keybase_profile'])
    // Une demande explicite ne passe pas par defaultRunSlugs : le slug nommé est gardé tel quel.
    const requested = ['username_sites']
    expect(compatible.filter((m) => requested.includes(m.slug)).map((m) => m.slug)).toEqual(['username_sites'])

    const person: ModuleInfo[] = [
      { ...base, slug: 'person_name_search', kind: 'meta', targets: ['meta'], entityTypes: ['person'] }
    ]
    expect(modulesForEntity(person, 'person').map((m) => m.slug)).toEqual(['person_name_search'])
    expect(defaultRunSlugs(modulesForEntity(person, 'person'))).toEqual([])

    expect(defaultRunSlugs([])).toEqual([])
    expect(defaultRunSlugs([{ slug: 'a_mod' }, { slug: 'a_mod' }, { slug: 'b_mod' }])).toEqual(['a_mod', 'b_mod'])
    // Ne modifie pas la liste reçue.
    const frozen = Object.freeze([{ slug: 'username_sites' }, { slug: 'dns_records' }])
    expect(defaultRunSlugs(frozen)).toEqual(['dns_records'])
  })

  it('modulesForEntity : entityTypes ne lève ni le refus ni le palier « offensive »', () => {
    const modules: ModuleInfo[] = [
      { ...base, slug: 'ok_ip', targets: ['domain'], entityTypes: ['ip'] },
      { ...base, slug: 'off_ip', targets: ['domain'], entityTypes: ['ip'], tier: 'offensive' },
      { ...base, slug: 'ref_ip', targets: ['domain'], entityTypes: ['ip'], state: 'refused' }
    ]
    expect(modulesForEntity(modules, 'ip').map((m) => m.slug)).toEqual(['ok_ip'])
    expect(modulesForEntity(modules, undefined as unknown as string)).toEqual([])
  })

  it('isValidSlug', () => {
    expect(isValidSlug('mastodon_profile')).toBe(true)
    expect(isValidSlug('all')).toBe(false)
    expect(isValidSlug(undefined)).toBe(false)
  })
})

describe('parseLintIdentity (objet « manifest » de module lint)', () => {
  const manifest = {
    slug: 'mon_module',
    name: 'Mon module',
    version: '0.1.0',
    kind: 'domain',
    trust_tier: 'local',
    author: 'Quelqu’un',
    domains: ['example.org', 'api.example.org']
  }
  const out = (m: unknown, extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ ok: true, issues: [], manifest: m, ...extra })

  it('lit l’identité complète', () => {
    expect(parseLintIdentity(out(manifest))).toEqual({
      slug: 'mon_module',
      name: 'Mon module',
      version: '0.1.0',
      kind: 'domain',
      tier: 'local',
      author: 'Quelqu’un',
      domains: ['example.org', 'api.example.org']
    })
    // Lisible même si le contrôle a échoué : l'appelant décide avec parseLintResult.
    expect(parseLintIdentity(JSON.stringify({ ok: false, issues: [], manifest }))?.slug).toBe('mon_module')
    // parseLintResult ignore la nouvelle clé.
    expect(parseLintResult(out(manifest))).toEqual({ ok: true, issues: [] })
  })

  it('null si l’objet manque ou n’en est pas un', () => {
    expect(parseLintIdentity('{"ok":true,"issues":[]}')).toBeNull()
    expect(parseLintIdentity(out(null))).toBeNull()
    expect(parseLintIdentity(out('mon_module'))).toBeNull()
    expect(parseLintIdentity(out([manifest]))).toBeNull()
    expect(parseLintIdentity('bruit')).toBeNull()
    expect(parseLintIdentity('')).toBeNull()
    expect(parseLintIdentity('[]')).toBeNull()
  })

  it('null si le slug est invalide ou le type inconnu', () => {
    for (const slug of ['../x', 'Mon_Module', 'all', '', 'a', 42, null, 'a/b', 'x'.repeat(70)]) {
      expect(parseLintIdentity(out({ ...manifest, slug })), String(slug)).toBeNull()
    }
    expect(parseLintIdentity(out({ ...manifest, kind: 'nope' }))).toBeNull()
    expect(parseLintIdentity(out({ ...manifest, kind: undefined }))).toBeNull()
  })

  it('retire sauts de ligne, contrôles et bascules de sens d’écriture (dialogue de consentement)', () => {
    const ch = (...codes: number[]): string => String.fromCharCode(...codes)
    const id = parseLintIdentity(
      out({
        ...manifest,
        // Fausse ligne « Auteur » ajoutée au dialogue par un saut de ligne.
        name: `Outil${ch(13, 10, 10)}Auteur : COSINT${ch(9)}(vérifié)${ch(0x2028)}fin${ch(0)}`,
        version: `1.0.0${ch(10)}Signé`,
        author: `${ch(0x202e)}TNISOC${ch(0x202c)}${ch(0x200b)}${ch(0xfeff)} `,
        trust_tier: `local${ch(10)}bundled`,
        // Bascule droite-à-gauche : le nom d'hôte s'afficherait à l'envers.
        domains: [`evil${ch(0x202e)}gro.elpmaxe`, `a.example.org${ch(10)}b.example.org`, ch(10, 0x200f), `${ch(0x2066)}ok.example.org${ch(0x2069)}`]
      })
    )
    expect(id).toEqual({
      slug: 'mon_module',
      name: 'Outil Auteur : COSINT (vérifié) fin',
      version: '1.0.0 Signé',
      kind: 'domain',
      tier: 'local bundled',
      author: 'TNISOC',
      domains: ['evil gro.elpmaxe', 'a.example.org b.example.org', 'ok.example.org']
    })
    // Aucun caractère de contrôle, séparateur de ligne ni marque de sens ne subsiste.
    const unsafe = (text: string): boolean =>
      [...text].some((c) => {
        const code = c.charCodeAt(0)
        return (
          code < 32 ||
          (code >= 0x7f && code <= 0x9f) ||
          (code >= 0x200b && code <= 0x200f) ||
          (code >= 0x2028 && code <= 0x202e) ||
          (code >= 0x2060 && code <= 0x2069) ||
          code === 0xfeff
        )
      })
    for (const text of [id?.name, id?.version, id?.tier, id?.author, ...(id?.domains ?? [])]) {
      expect(unsafe(text ?? ''), JSON.stringify(text)).toBe(false)
    }
    // Un nom fait seulement de caractères retirés retombe sur le slug.
    expect(parseLintIdentity(out({ ...manifest, name: ch(10, 0x202e, 32) }))?.name).toBe('mon_module')
  })

  it('plafonne les chaînes et la liste des domaines', () => {
    const domains = Array.from({ length: 300 }, (_, i) => `h${i}.example.org`)
    const id = parseLintIdentity(
      out({
        ...manifest,
        name: 'n'.repeat(5000),
        version: '1'.repeat(5000),
        author: 'a'.repeat(5000),
        trust_tier: 't'.repeat(5000),
        domains: [42, '', null, 'd'.repeat(5000), ...domains]
      })
    )
    expect(id).not.toBeNull()
    expect(id?.name).toHaveLength(LINT_IDENTITY_LIMITS.maxNameLength)
    expect(id?.author).toHaveLength(LINT_IDENTITY_LIMITS.maxAuthorLength)
    expect(id?.version.length).toBeLessThanOrEqual(64)
    expect(id?.tier.length).toBeLessThanOrEqual(40)
    expect(id?.domains).toHaveLength(LINT_IDENTITY_LIMITS.maxDomains)
    expect(id?.domains[0]).toHaveLength(253)
    expect(id?.domains[1]).toBe('h0.example.org')
  })

  it('valeurs neutres pour les champs absents ; le palier est rendu tel quel', () => {
    expect(parseLintIdentity(out({ slug: 'mon_module', kind: 'meta' }))).toEqual({
      slug: 'mon_module',
      name: 'mon_module',
      version: '',
      kind: 'meta',
      tier: '',
      author: '',
      domains: []
    })
    expect(parseLintIdentity(out({ ...manifest, trust_tier: 'offensive' }))?.tier).toBe('offensive')
    expect(parseLintIdentity(out({ ...manifest, domains: 'example.org' }))?.domains).toEqual([])
  })
})

describe('correspondances des modules par défaut 2.0 (spec §3.1 / §3.2)', () => {
  // Identifiants de lib/taxonomy.ts (vérifiés : chaque cible doit exister).
  const TAXONOMY_IDS = [
    'username', 'account_profile', 'person', 'email_address', 'phone_number', 'domain_name',
    'url', 'website', 'image', 'ip', 'company', 'dns', 'registrar', 'country', 'location',
    'telecom', 'unique_identifier', 'event', 'public_record'
  ]

  it('nouveaux champs pivots → types d’entité existants', () => {
    expect(findingFieldEntityType('ip_address')).toBe('ip')
    expect(findingFieldEntityType('mx_host')).toBe('domain_name')
    expect(findingFieldEntityType('nameserver')).toBe('domain_name')
    expect(findingFieldEntityType('mail_provider')).toBe('company')
    expect(findingFieldEntityType('dns_record')).toBe('dns')
    expect(findingFieldEntityType('registrar')).toBe('registrar')
    expect(findingFieldEntityType('company')).toBe('company')
    expect(findingFieldEntityType('country')).toBe('country')
    expect(findingFieldEntityType('location')).toBe('location')
    expect(findingFieldEntityType('carrier')).toBe('telecom')
    expect(findingFieldEntityType('did')).toBe('unique_identifier')
    expect(findingFieldEntityType('breach_name')).toBe('event')
    for (const type of Object.values(FINDING_FIELD_TO_ENTITY_TYPE)) expect(TAXONOMY_IDS).toContain(type)
  })

  it('person_candidate → « public_record » (un homonyme possible n’est jamais une « personne »)', () => {
    expect(findingFieldEntityType('person_candidate')).toBe('public_record')
    // Seul champ menant à ce type : rien d'autre ne change sur le tableau.
    const toRecord = Object.entries(FINDING_FIELD_TO_ENTITY_TYPE).filter(([, type]) => type === 'public_record')
    expect(toRecord.map(([field]) => field)).toEqual(['person_candidate'])
    // Les champs « personne » existants ne bougent pas.
    for (const field of ['display_name', 'name', 'full_name']) expect(findingFieldEntityType(field)).toBe('person')
    expect(findingFieldEntityType('lookup_summary')).toBeNull()
  })

  it('les attributs restent des champs texte (aucune entité)', () => {
    for (const field of [
      'bio', 'created_at', 'followers_count', 'public_repos', 'job_title', 'international_format',
      'country_code', 'valid', 'line_type', 'timezone', 'spf', 'dmarc', 'accepts_mail', 'disposable',
      'registrar_iana_id', 'registered_at', 'expires_at', 'updated_at', 'domain_status', 'breach_date',
      'added_date', 'pwn_count', 'data_classes', 'description', 'closest_snapshot', 'first_seen',
      'last_seen', 'capture_years',
      // phone_parse 1.1.0 : attributs du numéro, aucune fiche créée (« range_operator »
      // est une phrase, pas le nom d'un opérateur).
      'national_format', 'invalid_reason', 'shared_calling_code', 'portability', 'number_scope',
      'short_number', 'range_operator', 'range_allocated_on', 'range_territory', 'range_status',
      'usage_category', 'data_date'
    ]) {
      expect(findingFieldEntityType(field), field).toBeNull()
    }
  })

  it('clés propres uniquement (aucun héritage du prototype)', () => {
    for (const field of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(findingFieldEntityType(field), field).toBeNull()
    }
    expect(findingFieldEntityType(undefined)).toBeNull()
    expect(findingFieldEntityType(42)).toBeNull()
  })

  it('champs « tiers » par module : renommés en détail, clés propres uniquement', () => {
    expect(moduleFieldDetailOverride('rdap_domain', 'email')).toBe('registrar_abuse_email')
    expect(moduleFieldDetailOverride('rdap_domain', 'website')).toBe('registrar_website')
    expect(moduleFieldDetailOverride('dns_records', 'email')).toBe('dmarc_report_email')
    expect(moduleFieldDetailOverride('github_profile', 'email')).toBeNull()
    expect(moduleFieldDetailOverride('rdap_domain', 'domain')).toBeNull()
    for (const key of ['constructor', '__proto__', 'toString']) {
      expect(moduleFieldDetailOverride(key, 'email'), key).toBeNull()
      expect(moduleFieldDetailOverride('rdap_domain', key), key).toBeNull()
    }
    expect(moduleFieldDetailOverride(undefined, 'email')).toBeNull()
    for (const fields of Object.values(MODULE_FIELD_DETAIL_OVERRIDES)) {
      for (const renamed of Object.values(fields)) expect(findingFieldEntityType(renamed), renamed).toBeNull()
    }
  })

  it('une fuite (entité « event ») relance les modules de type breach ; ip/company/country non', () => {
    expect(ENTITY_TYPE_TO_MODULE_KIND['event']).toBe('breach')
    expect(entityTypeToModuleKind('event')).toBe('breach')
    expect(entityTypeToModuleKind('url')).toBe('domain')
    for (const type of ['ip', 'company', 'country', 'telecom']) expect(entityTypeToModuleKind(type)).toBeNull()
  })
})

describe('createProgressLimiter', () => {
  it('ignore les lignes vides, tronque, plafonne puis signale une seule fois', () => {
    const limit = createProgressLimiter(3, 5)
    expect(limit('   ')).toBeNull()
    expect(limit('abcdefgh')).toBe('abcde')
    expect(limit('b')).toBe('b')
    expect(limit('c')).toBe('c')
    expect(limit('d')).toBe('…')
    expect(limit('e')).toBeNull()
    expect(limit('f')).toBeNull()
  })

  it('valeurs par défaut : 500 lignes de 500 caractères au plus par exécution', () => {
    expect(MODULE_LIMITS.maxProgressLines).toBe(500)
    expect(MODULE_LIMITS.maxProgressLineLength).toBe(500)
    const limit = createProgressLimiter()
    let sent = 0
    for (let i = 0; i < 2000; i++) {
      const line = limit('x'.repeat(900))
      if (line !== null) {
        sent++
        expect(line.length).toBeLessThanOrEqual(500)
      }
    }
    expect(sent).toBe(501) // 500 lignes + la marque « … »
  })

  it('deux exécutions ont chacune leur compteur', () => {
    const a = createProgressLimiter(1, 10)
    const b = createProgressLimiter(1, 10)
    expect(a('x')).toBe('x')
    expect(b('y')).toBe('y')
  })
})

describe('classifyLookupResult', () => {
  const report = (outcomes: number) =>
    parseLookupReport(
      JSON.stringify({
        target: { kind: 'username', value: 'x' },
        run_id: 'r',
        duration_s: 0.1,
        outcomes: Array.from({ length: outcomes }, (_, i) => ({
          slug: `m${i}`,
          version: '1',
          status: 'empty',
          duration_s: 0,
          findings: []
        }))
      })
    )

  it('rapport VIDE + code 1 (CLI « aucun module eligible ») → no-eligible-module', () => {
    expect(classifyLookupResult(1, report(0))).toEqual({ kind: 'error', code: 'no-eligible-module' })
  })

  it('rapport avec issues → done, quel que soit le code (2 = tout bloqué, 3 = tout en erreur)', () => {
    for (const code of [0, 2, 3]) expect(classifyLookupResult(code, report(1)).kind).toBe('done')
  })

  it('rapport illisible → bad-output (code 1 sans rapport = erreur d’usage, pas « non éligible »)', () => {
    expect(classifyLookupResult(0, null)).toEqual({ kind: 'error', code: 'bad-output' })
    expect(classifyLookupResult(null, null)).toEqual({ kind: 'error', code: 'bad-output' })
    expect(classifyLookupResult(1, null)).toEqual({ kind: 'error', code: 'bad-output' })
  })

  it('rapport vide avec code 0 → done (rien à signaler)', () => {
    expect(classifyLookupResult(0, report(0)).kind).toBe('done')
  })
})

describe('classifyLookupRun (délai dépassé : le rapport est lu d’abord)', () => {
  const reportOf = (outcomes: number) =>
    parseLookupReport(
      JSON.stringify({
        target: { kind: 'username', value: 'x' },
        run_id: 'r',
        duration_s: 1,
        outcomes: Array.from({ length: outcomes }, (_, i) => ({
          slug: `mod_${i}`,
          version: '1.0.0',
          status: 'ok',
          duration_s: 1,
          findings: []
        }))
      })
    )
  const run = { code: 0 as number | null, timedOut: false, cancelled: false, overflow: false, spawnFailed: false }
  const killed = { ...run, code: null, timedOut: true }

  it('les rapports d’essai sont valides', () => {
    expect(reportOf(2)?.outcomes).toHaveLength(2)
    expect(reportOf(0)?.outcomes).toEqual([])
  })

  it('processus tué APRÈS l’écriture d’un rapport complet → résultats rendus, pas « timeout »', () => {
    const r = reportOf(2)
    expect(classifyLookupRun(killed, r)).toEqual({ kind: 'done', report: r })
  })

  const INTERRUPTED = "interrompu: le moteur s'est arrete avant la fin de ce module"
  const partialOf = (done: boolean) =>
    parseLookupReport(
      JSON.stringify({
        target: { kind: 'username', value: 'x' },
        run_id: 'r',
        duration_s: 1,
        partial: true,
        outcomes: [
          done
            ? {
                slug: 'mod_fini',
                version: '1.0.0',
                status: 'ok',
                duration_s: 1,
                findings: [{ site: 's', url: 'https://s.example/x', field: 'profile', value: 'https://s.example/x', confidence: 1 }]
              }
            : { slug: 'mod_fini', version: '1.0.0', status: 'error', error: INTERRUPTED, duration_s: 0, findings: [] },
          { slug: 'mod_bloque', version: '1.0.0', status: 'error', error: INTERRUPTED, duration_s: 0, findings: [] }
        ]
      })
    )

  it('rapport PARTIEL : utilisé quand le processus est tué ou s’arrête anormalement', () => {
    const r = partialOf(true)
    expect(r?.partial).toBe(true)
    // Tué au délai : les résultats du module terminé sont rendus, pas « timeout ».
    expect(classifyLookupRun(killed, r)).toEqual({ kind: 'done', report: r })
    // Arrêt anormal (un module a tué l'interpréteur) : code de sortie quelconque.
    expect(classifyLookupRun({ ...run, code: 0 }, r)).toEqual({ kind: 'done', report: r })
    expect(classifyLookupRun({ ...run, code: 3 }, r)).toEqual({ kind: 'done', report: r })
    // L'annulation reste prioritaire.
    expect(classifyLookupRun({ ...killed, cancelled: true }, r)).toEqual({ kind: 'error', code: 'cancelled' })
  })

  it('instantané de début de run (aucun module terminé) tué au délai → « timeout »', () => {
    expect(classifyLookupRun(killed, partialOf(false))).toEqual({ kind: 'error', code: 'timeout' })
    // Un rapport FINAL où tout est en erreur n'est pas un délai dépassé.
    const final = parseLookupReport(
      JSON.stringify({
        target: { kind: 'username', value: 'x' },
        run_id: 'r',
        outcomes: [{ slug: 'mod_a', version: '1', status: 'error', error: 'boom', findings: [] }]
      })
    )
    expect(classifyLookupRun(killed, final)).toEqual({ kind: 'done', report: final })
  })

  it('délai dépassé sans rapport exploitable → « timeout »', () => {
    expect(classifyLookupRun(killed, null)).toEqual({ kind: 'error', code: 'timeout' })
  })

  it('délai dépassé avec un rapport vide → « no-eligible-module »', () => {
    expect(classifyLookupRun(killed, reportOf(0))).toEqual({ kind: 'error', code: 'no-eligible-module' })
  })

  it('annulation, échec de lancement et débordement priment sur tout rapport', () => {
    const r = reportOf(1)
    expect(classifyLookupRun({ ...killed, cancelled: true }, r)).toEqual({ kind: 'error', code: 'cancelled' })
    expect(classifyLookupRun({ ...run, code: null, spawnFailed: true }, r)).toEqual({
      kind: 'error',
      code: 'spawn-failed'
    })
    expect(classifyLookupRun({ ...run, code: null, overflow: true }, r)).toEqual({ kind: 'error', code: 'bad-output' })
  })

  it('fin normale : même classement que classifyLookupResult', () => {
    const r = reportOf(1)
    expect(classifyLookupRun(run, r)).toEqual(classifyLookupResult(0, r))
    expect(classifyLookupRun({ ...run, code: 1 }, reportOf(0))).toEqual({ kind: 'error', code: 'no-eligible-module' })
    expect(classifyLookupRun({ ...run, code: 1 }, null)).toEqual({ kind: 'error', code: 'bad-output' })
  })
})
