/**
 * § v2.0 — Modules : transformation pure d'un rapport de recherche en nœuds/liens
 * (lib/moduleResults) : profil pivot, entités dérivées, champs « détail »,
 * déduplication, plafond, URL http(s) uniquement, liens sans doublon, placement.
 */
import { describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardNodeData } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import {
  canonicalPhone,
  entityKey,
  estimateEntityCardHeight,
  humanizeField,
  MODULE_RESULTS_MAX_NODES,
  samePhone,
  moduleResultsToGraph,
  normalizeTitle,
  parseFindingDate,
  summarizeModuleRun
} from '@/lib/moduleResults'
import { setLocale } from '@/i18n'

const PROFILE = 'https://mastodon.social/@alice'

function finding(field: string, value: string, url = PROFILE, confidence = 0.9): ModuleFinding {
  return {
    site: 'mastodon.social',
    url,
    field,
    value,
    confidence,
    source: 'mastodon@1.0.0',
    fetchedAt: '2026-11-09T10:00:00Z'
  }
}

function report(findings: ModuleFinding[], slug = 'mastodon'): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1.2,
    totalFindings: findings.length,
    outcomes: [
      { slug, version: '1.0.0', status: 'ok', durationS: 1.2, error: null, blockedReason: null, findings }
    ]
  }
}

function seedNode(): BoardNodeData {
  return makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'alice')
}

const mastodon = report([
  finding('username', 'alice'),
  finding('display_name', 'Alice Martin'),
  finding('followers_count', '1234'),
  finding('profile_url', PROFILE),
  finding('handle', '@alice@mastodon.social')
])

function overlaps(a: BoardNodeData, b: BoardNodeData): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

describe('moduleResultsToGraph', () => {
  it('rapport type Mastodon : profil pivot, entités dérivées, champ followers sur le profil', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, mastodon, [seed], 'bob', {
      moduleNames: { mastodon: 'Mastodon' }
    })
    const profile = plan.nodes.find((n) => n.entityType === 'account_profile')!
    // v2.0 (D6) : fiche de compte titrée « site — @pseudo » (aucun nom affiché dans le rapport).
    expect(profile.title).toBe('mastodon.social — @alice')
    expect(profile.fields.slice(0, 3).map((f) => [f.label, f.kind, f.value])).toEqual([
      ['Plateforme', 'text', 'mastodon.social'],
      ['Pseudo', 'text', 'alice'],
      ['Lien', 'url', PROFILE]
    ])
    const person = plan.nodes.find((n) => n.entityType === 'person')!
    expect(person.title).toBe('Alice Martin')
    const handle = plan.nodes.find((n) => n.entityType === 'username')!
    expect(handle.title).toBe('@alice@mastodon.social')
    // « alice » = la graine elle-même : pas de nouvelle entité.
    expect(plan.nodes).toHaveLength(3)
    expect(plan.skipped).toBe(1)

    expect(profile.fields.find((f) => f.label === 'Followers count')).toMatchObject({
      kind: 'text',
      value: '1234'
    })
    for (const node of plan.nodes) {
      expect(node.tags).toEqual(['module:mastodon'])
      // v2.0 (D7) : jamais de champ « Confiance » ; la fiche de compte porte « Lien », les autres « Source ».
      expect(node.fields.some((f) => f.label === 'Confiance')).toBe(false)
      if (node !== profile) expect(node.fields.find((f) => f.label === 'Source')).toMatchObject({ kind: 'url', value: PROFILE })
      else expect(node.fields.some((f) => f.label === 'Source')).toBe(false)
    }

    // graine → profil → détails
    const pairs = plan.edges.map((e) => `${e.source}>${e.target}`)
    expect(pairs).toEqual(
      expect.arrayContaining([`${seed.id}>${profile.id}`, `${profile.id}>${person.id}`, `${profile.id}>${handle.id}`])
    )
    expect(plan.edges).toHaveLength(3)
    for (const edge of plan.edges) {
      expect(edge.relationType).toBe('associated')
      expect(edge.label).toBe('Mastodon')
    }
  })

  it('place les nouvelles entités sans chevaucher la graine ni les nœuds existants', () => {
    const seed = seedNode()
    const neighbour = makeEntityNode({ entityType: 'person', x: 420, y: 100, title: 'Bob' }, 'a')
    const plan = moduleResultsToGraph(seed, mastodon, [seed, neighbour], 'bob')
    for (const node of plan.nodes) {
      expect(overlaps(node, seed)).toBe(false)
      expect(overlaps(node, neighbour)).toBe(false)
      for (const other of plan.nodes) if (other !== node) expect(overlaps(node, other)).toBe(false)
    }
  })

  it('réutilise une entité existante de même type et titre normalisé', () => {
    const seed = seedNode()
    const existingPerson = makeEntityNode({ entityType: 'person', x: 0, y: 500, title: '  alice MARTIN ' }, 'a')
    const existingProfile = makeEntityNode(
      { entityType: 'account_profile', x: 0, y: 700, title: 'HTTPS://mastodon.social/@alice/' },
      'a'
    )
    const plan = moduleResultsToGraph(seed, mastodon, [seed, existingPerson, existingProfile], 'bob', {
      existingEdges: [{ source: seed.id, target: existingProfile.id }]
    })
    expect(plan.linkedExisting).toBe(2)
    expect(plan.nodes.map((n) => n.entityType)).toEqual(['username'])
    // Profil existant : jamais réécrit, et ses détails ne vont NI sur une autre entité
    // (le pseudo) NI sur la graine → ignorés.
    expect(plan.nodes[0].fields.some((f) => f.label === 'Followers count')).toBe(false)
    expect(plan.seedFields).toEqual([])
    const pairs = plan.edges.map((e) => `${e.source}>${e.target}`)
    // Le lien graine → profil existe déjà : pas de doublon.
    expect(pairs).not.toContain(`${seed.id}>${existingProfile.id}`)
    expect(pairs).toContain(`${existingProfile.id}>${existingPerson.id}`)
  })

  it('déduplique entre modules et ne crée jamais deux fois le même lien', () => {
    const seed = seedNode()
    const twice: LookupReport = {
      ...mastodon,
      outcomes: [mastodon.outcomes[0], { ...mastodon.outcomes[0], slug: 'mastodon_bis' }]
    }
    const plan = moduleResultsToGraph(seed, twice, [seed], 'bob')
    expect(plan.nodes).toHaveLength(3)
    const keys = plan.edges.map((e) => `${e.source}>${e.target}`)
    expect(new Set(keys).size).toBe(keys.length)
    const profile = plan.nodes.find((n) => n.entityType === 'account_profile')!
    expect(profile.tags).toEqual(['module:mastodon', 'module:mastodon_bis'])
    expect(profile.fields.filter((f) => f.label === 'Followers count')).toHaveLength(1)
  })

  it('respecte le plafond maxNodes', () => {
    const seed = seedNode()
    const many = report(
      Array.from({ length: 30 }, (_, i) => finding('email', `user${i}@example.org`, `https://site${i}.example/`))
    )
    const plan = moduleResultsToGraph(seed, many, [seed], 'bob', { maxNodes: 10 })
    expect(plan.nodes).toHaveLength(10)
    // Le plafond a son propre compteur : il n'est plus confondu avec les valeurs vides.
    expect(plan.capped).toBe(20)
    expect(plan.maxNodes).toBe(10)
    expect(plan.skipped).toBe(0)
    expect(plan.edges).toHaveLength(10)
  })

  it('ne stocke jamais d’URL non http(s) ; l’avatar devient une entité URL, jamais une image', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(
      seed,
      report([
        finding('email', 'a@b.org', 'javascript:alert(1)'),
        finding('avatar_url', 'https://cdn.example/a.png', 'ftp://x'),
        finding('avatar_url', 'data:image/png;base64,AAAA', 'ftp://x')
      ]),
      [seed],
      'bob'
    )
    expect(plan.nodes.some((n) => n.kind === 'image' || n.entityType === 'image')).toBe(false)
    const avatar = plan.nodes.find((n) => n.entityType === 'url')!
    expect(avatar.title).toBe('https://cdn.example/a.png')
    for (const node of plan.nodes) {
      for (const field of node.fields.filter((f) => f.kind === 'url' && f.value)) {
        expect(field.value).toMatch(/^https?:\/\//)
      }
      expect(node.fields.some((f) => f.label === 'Source')).toBe(false)
    }
    expect(plan.nodes).toHaveLength(2)
    expect(plan.skipped).toBe(1)
  })

  it('évite les zones étrangères à la graine, sans interdire la zone de la graine', () => {
    const seed = seedNode()
    const zone = (id: string, x: number, y: number, width: number, height: number): BoardNodeData => ({
      ...seedNode(),
      id,
      kind: 'group',
      entityType: undefined,
      title: id,
      x,
      y,
      width,
      height
    })
    // Zone étrangère collée à droite de la graine (là où les résultats iraient).
    const foreign = zone('zone-autre', 420, 0, 2000, 800)
    const plan = moduleResultsToGraph(seed, mastodon, [seed, foreign], 'bob')
    expect(plan.nodes.length).toBeGreaterThan(0)
    const inside = (n: BoardNodeData, z: BoardNodeData): boolean => {
      const cx = n.x + n.width / 2
      const cy = n.y + n.height / 2
      return cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height
    }
    for (const node of plan.nodes) expect(overlaps(node, foreign)).toBe(false)
    // La zone qui contient la graine n'est pas un obstacle : les résultats peuvent y aller.
    const home = zone('zone-graine', 0, 0, 3000, 2000)
    const plan2 = moduleResultsToGraph(seed, mastodon, [seed, home], 'bob')
    for (const node of plan2.nodes) expect(inside(node, home)).toBe(true)
  })

  it('libellés Source / Lien traduits ; jamais de « Confidence » (v2.0)', async () => {
    const { setLocale } = await import('@/i18n')
    setLocale('en')
    try {
      const seed = seedNode()
      const plan = moduleResultsToGraph(seed, mastodon, [seed], 'bob')
      for (const node of plan.nodes) {
        expect(node.fields.some((f) => f.label === 'Confidence' || f.label === 'Confiance')).toBe(false)
        const urlLabel = node.entityType === 'account_profile' ? 'Link' : 'Source'
        expect(node.fields.some((f) => f.label === urlLabel && f.kind === 'url')).toBe(true)
      }
    } finally {
      setLocale('fr')
    }
  })

  it('un attribut sans pivot dans son groupe va sur la graine (jamais de nouvelle entité)', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, report([finding('followers_count', '5')]), [seed], 'bob')
    expect(plan).toMatchObject({ nodes: [], edges: [], skipped: 0, linkedExisting: 0 })
    expect(plan.seedFields).toHaveLength(1)
    expect(plan.seedFields[0]).toMatchObject({ label: 'Followers count', kind: 'text', value: '5' })
  })

  it('un attribut vide est ignoré', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, report([finding('followers_count', '  ')]), [seed], 'bob')
    expect(plan).toMatchObject({ nodes: [], seedFields: [], skipped: 1 })
  })
})

describe('utilitaires', () => {
  it('humanizeField et normalizeTitle', () => {
    expect(humanizeField('followers_count')).toBe('Followers count')
    expect(humanizeField('createdAt')).toBe('Created at')
    expect(normalizeTitle(' HTTPS://Site.tld/a/ ')).toBe('https://site.tld/a')
    expect(normalizeTitle(' Alice ')).toBe('alice')
  })

  it('entityKey, canonicalPhone et samePhone', () => {
    expect(entityKey('username', '@Ben')).toBe('ben')
    expect(entityKey('domain_name', 'Bücher.de.')).toBe('xn--bcher-kva.de')
    expect(entityKey('phone_number', '+33 6 12-34-56-78')).toBe('+33612345678')
    expect(entityKey('person', '@Ben')).toBe('@ben')
    expect(canonicalPhone('0033 6 12 34 56 78')).toBe('+33612345678')
    expect(samePhone('06 12 34 56 78', '+33612345678')).toBe(true)
    expect(samePhone('612345678', '+33612345678')).toBe(true)
    expect(samePhone('06 12 34 56 78', '+33698765432')).toBe(false)
    expect(samePhone('5678', '+335678')).toBe(false)
    expect(samePhone('+33612345678', '+44612345678')).toBe(false)
  })

  it('entityKey : URL de profil canonisée (schéma, www./m., « / » finaux)', () => {
    const key = 'instagram.com/instagram'
    for (const title of [
      'https://www.instagram.com/instagram/',
      'https://instagram.com/instagram',
      'instagram.com/instagram',
      'http://m.instagram.com/instagram//',
      'HTTPS://WWW.Instagram.com/Instagram'
    ]) {
      expect(entityKey('account_profile', title)).toBe(key)
    }
    // Requête et chemin conservés : deux profils distincts restent distincts.
    expect(entityKey('account_profile', 'https://facebook.com/profile.php?id=1')).toBe('facebook.com/profile.php?id=1')
    expect(entityKey('account_profile', 'https://facebook.com/profile.php?id=2')).not.toBe(
      entityKey('account_profile', 'https://facebook.com/profile.php?id=1')
    )
    expect(entityKey('account_profile', 'https://github.com/alice')).not.toBe(entityKey('account_profile', 'https://gitlab.com/alice'))
    // Pas une URL : inchangé.
    expect(entityKey('account_profile', '@Alice')).toBe('@alice')
    // Les autres types ne sont pas touchés.
    expect(entityKey('url', 'https://www.site.tld/a/')).toBe('https://www.site.tld/a')
  })

  it('profil Instagram en graine écrite autrement : pas de doublon, détails sur la graine', () => {
    const profileUrl = 'https://www.instagram.com/instagram/'
    const rep: LookupReport = {
      ...report([
        { ...finding('profile_url', profileUrl, profileUrl), site: 'Instagram' },
        { ...finding('followers', '700000000', profileUrl), site: 'Instagram' }
      ], 'addon_instaloader'),
      target: { kind: 'social', value: 'instagram' }
    }
    for (const title of ['https://instagram.com/instagram', 'instagram.com/instagram', profileUrl]) {
      const seed = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title }, 'me')
      const plan = moduleResultsToGraph(seed, rep, [seed], 'me')
      expect(plan.nodes.filter((n) => n.entityType === 'account_profile')).toHaveLength(0)
      expect(plan.seedFields.map((f) => f.value)).toContain('700000000')
    }
  })
})

describe('modules par défaut 2.0 (formes réelles des rapports)', () => {
  function f(field: string, value: string, url: string, site = 's'): ModuleFinding {
    return { site, url, field, value, confidence: 0.95, source: 'm@1.0.0', fetchedAt: '2026-11-09T10:00:00Z' }
  }
  function rep(slug: string, kind: LookupReport['target']['kind'], value: string, findings: ModuleFinding[]): LookupReport {
    return {
      target: { kind, value },
      runId: 'r',
      durationS: 1,
      totalFindings: findings.length,
      outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }]
    }
  }
  const domainSeed = (): BoardNodeData =>
    makeEntityNode({ entityType: 'domain_name', x: 0, y: 0, title: 'github.com' }, 'a')
  const fieldValue = (fields: { label: string; value: string }[], label: string): string | undefined =>
    fields.find((x) => x.label === label)?.value

  it('dns_records : listes plafonnées, surplus en un champ, attributs sur la graine', () => {
    const seed = domainSeed()
    const q = (type: string, name = 'github.com'): string => `https://dns.google/resolve?name=${name}&type=${type}`
    const ns = Array.from({ length: 10 }, (_, i) => f('nameserver', `ns${i}.example.net`, q('NS')))
    const txt = Array.from({ length: 6 }, (_, i) => f('dns_record', `TXT svc${i}: svc${i}-verification=${i}`, q('TXT')))
    const plan = moduleResultsToGraph(
      seed,
      rep('dns_records', 'domain', 'github.com', [
        f('ip_address', '140.82.121.3', q('A')),
        f('accepts_mail', 'true', q('MX')),
        f('mx_host', 'github-com.mail.protection.outlook.com', q('MX')),
        f('mail_provider', 'Microsoft 365', q('MX')),
        ...ns,
        f('spf', 'v=spf1 include:spf.protection.outlook.com ~all', q('TXT')),
        ...txt,
        f('dmarc', 'v=DMARC1; p=quarantine', q('TXT', '_dmarc.github.com')),
        f('email', 'dmarc@github.com', q('TXT', '_dmarc.github.com'))
      ]),
      [seed],
      'bob'
    )
    const count = (type: string): number => plan.nodes.filter((n) => n.entityType === type).length
    expect(count('ip')).toBe(1)
    expect(count('domain_name')).toBe(1 + 8) // 1 MX + 8 serveurs de noms (plafond)
    expect(count('company')).toBe(1)
    expect(count('dns')).toBe(4) // plafond des TXT
    // Adresse de rapport DMARC (souvent un prestataire) : détail, jamais une entité.
    expect(count('email_address')).toBe(0)
    expect(fieldValue(plan.seedFields, 'Dmarc report email')).toBe('dmarc@github.com')
    // Les entités dérivées ne portent aucun attribut de la cible.
    for (const node of plan.nodes) {
      expect(node.fields.some((x) => ['Accepts mail', 'Spf', 'Dmarc'].includes(x.label))).toBe(false)
    }
    expect(fieldValue(plan.seedFields, 'Accepts mail')).toBe('true')
    expect(fieldValue(plan.seedFields, 'Spf')).toContain('v=spf1')
    expect(fieldValue(plan.seedFields, 'Dmarc')).toContain('DMARC1')
    expect(fieldValue(plan.seedFields, 'Nameserver')).toBe('ns8.example.net, ns9.example.net')
    expect(fieldValue(plan.seedFields, 'Dns record')).toBe(
      'TXT svc4: svc4-verification=4, TXT svc5: svc5-verification=5'
    )
    // Tout part de la graine (aucun pivot).
    for (const edge of plan.edges) expect(edge.source).toBe(seed.id)
    expect(plan.edges).toHaveLength(plan.nodes.length)
  })

  it('hibp : une fuite = un événement titré par son nom, daté, détails sur l’événement', () => {
    const seed = domainSeed()
    const url = 'https://haveibeenpwned.com/Breach/Adobe'
    const plan = moduleResultsToGraph(
      seed,
      rep('hibp_breach_catalog', 'domain', 'adobe.com', [
        f('breach_name', 'Adobe', url),
        f('domain', 'adobe.com', url),
        f('breach_date', '2013-10-04', url),
        f('pwn_count', '152445165', url),
        f('data_classes', 'Email addresses, Passwords', url),
        f('avatar_url', 'https://logos.haveibeenpwned.com/Adobe.png', url)
      ]),
      [seed],
      'bob'
    )
    const event = plan.nodes.find((n) => n.entityType === 'event')!
    expect(event.title).toBe('Adobe')
    expect(event.eventDate).toBe(Date.UTC(2013, 9, 4))
    expect(fieldValue(event.fields, 'Breach date')).toBe('2013-10-04')
    expect(fieldValue(event.fields, 'Pwn count')).toBe('152445165')
    expect(plan.seedFields).toEqual([])
    // Le logo n'est jamais une image distante.
    expect(plan.nodes.some((n) => n.kind === 'image' || n.entityType === 'image')).toBe(false)
    const domain = plan.nodes.find((n) => n.entityType === 'domain_name')!
    const pairs = plan.edges.map((e) => `${e.source}>${e.target}`)
    expect(pairs).toContain(`${seed.id}>${event.id}`)
    expect(pairs).toContain(`${event.id}>${domain.id}`)
  })

  it('rdap_domain : site et e-mail d’abus du registrar en détails, pas en entités de la cible', () => {
    const seed = domainSeed()
    const url = 'https://rdap.verisign.com/com/v1/domain/GITHUB.COM'
    const plan = moduleResultsToGraph(
      seed,
      rep('rdap_domain', 'domain', 'github.com', [
        f('domain', 'github.com', url),
        f('registrar', 'MarkMonitor Inc.', url),
        f('registrar_iana_id', '292', url),
        f('website', 'http://www.markmonitor.com', url),
        f('email', 'abusecomplaints@markmonitor.com', url),
        f('nameserver', 'dns1.p08.nsone.net', url)
      ]),
      [seed],
      'bob'
    )
    expect(plan.nodes.map((n) => n.entityType).sort()).toEqual(['domain_name', 'registrar'])
    expect(fieldValue(plan.seedFields, 'Registrar website')).toBe('http://www.markmonitor.com')
    expect(fieldValue(plan.seedFields, 'Registrar abuse email')).toBe('abusecomplaints@markmonitor.com')
    // Ailleurs, « email » / « website » restent des entités.
    const other = moduleResultsToGraph(
      seed,
      rep('github_profile', 'username', 'x', [f('website', 'https://x.example', 'https://github.com/x')]),
      [seed],
      'bob'
    )
    expect(other.nodes.map((n) => n.entityType)).toEqual(['website'])
  })

  it('phone_parse sur un numéro saisi au format national : aucun doublon, E.164 sur la graine', () => {
    for (const title of ['06 12 34 56 78', '+33 6 12 34 56 78', '0033612345678', '0612345678']) {
      const seed = makeEntityNode({ entityType: 'phone_number', x: 0, y: 0, title }, 'a')
      const url = 'https://github.com/google/libphonenumber'
      const plan = moduleResultsToGraph(
        seed,
        rep('phone_parse', 'phone', title, [f('phone', '+33612345678', url), f('valid', 'true', url)]),
        [seed],
        'bob'
      )
      expect(plan.nodes.filter((n) => n.entityType === 'phone_number'), title).toEqual([])
      expect(plan.edges, title).toEqual([])
      expect(fieldValue(plan.seedFields, 'Phone'), title).toBe('+33612345678')
    }
  })

  it('un autre numéro reste une entité distincte', () => {
    const seed = makeEntityNode({ entityType: 'phone_number', x: 0, y: 0, title: '06 12 34 56 78' }, 'a')
    const plan = moduleResultsToGraph(
      seed,
      rep('phone_parse', 'phone', 'x', [f('phone', '+33698765432', 'https://e.example/')]),
      [seed],
      'bob'
    )
    expect(plan.nodes.map((n) => n.title)).toEqual(['+33698765432'])
  })

  it('pseudo avec « @ » et domaine IDN : reconnus comme la graine / une entité existante', () => {
    const user = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: '@ben' }, 'a')
    const p1 = moduleResultsToGraph(
      user,
      rep('devto_profile', 'username', 'ben', [f('username', 'ben', 'https://dev.to/ben')]),
      [user],
      'bob'
    )
    expect(p1.nodes).toEqual([])
    const idn = makeEntityNode({ entityType: 'domain_name', x: 0, y: 0, title: 'bücher.de' }, 'a')
    const p2 = moduleResultsToGraph(
      idn,
      rep('rdap_domain', 'domain', 'xn--bcher-kva.de', [f('domain', 'xn--bcher-kva.de', 'https://rdap.denic.de/x')]),
      [idn],
      'bob'
    )
    expect(p2.nodes).toEqual([])
  })

  it('hibp relancé sur l’événement lui-même : détails sur la graine', () => {
    const seed = makeEntityNode({ entityType: 'event', x: 0, y: 0, title: 'Adobe' }, 'a')
    const url = 'https://haveibeenpwned.com/Breach/Adobe'
    const plan = moduleResultsToGraph(
      seed,
      rep('hibp_breach_catalog', 'breach', 'Adobe', [
        f('breach_name', 'Adobe', url),
        f('breach_date', '2013-10-04', url)
      ]),
      [seed],
      'bob'
    )
    expect(plan.nodes).toEqual([])
    expect(fieldValue(plan.seedFields, 'Breach date')).toBe('2013-10-04')
  })

  it('phone_parse : pays et lieu en entités, attributs du numéro sur la graine', () => {
    const seed = makeEntityNode({ entityType: 'phone_number', x: 0, y: 0, title: '+16502530000' }, 'a')
    const url = 'https://github.com/google/libphonenumber'
    const plan = moduleResultsToGraph(
      seed,
      rep('phone_parse', 'phone', '+16502530000', [
        f('phone', '+16502530000', url),
        f('valid', 'true', url),
        f('country', 'Etats-Unis', url),
        f('location', 'Mountain View, CA', url),
        f('line_type', 'fixed_line_or_mobile', url)
      ]),
      [seed],
      'bob'
    )
    expect(plan.nodes.map((n) => n.entityType).sort()).toEqual(['country', 'location'])
    const country = plan.nodes.find((n) => n.entityType === 'country')!
    expect(country.fields.some((x) => x.label === 'Line type')).toBe(false)
    expect(fieldValue(plan.seedFields, 'Line type')).toBe('fixed_line_or_mobile')
    expect(fieldValue(plan.seedFields, 'Valid')).toBe('true')
  })

  it('les champs de la graine ne dupliquent pas ceux déjà présents', () => {
    const seed = domainSeed()
    seed.fields.push({ id: 'x', label: 'Disposable', kind: 'text', value: 'false', updatedBy: 'a', updatedAt: 0 })
    const url = 'https://github.com/disposable-email-domains/disposable-email-domains'
    const plan = moduleResultsToGraph(
      seed,
      rep('disposable_email', 'domain', 'github.com', [f('domain', 'github.com', url), f('disposable', 'false', url)]),
      [seed],
      'bob'
    )
    expect(plan).toMatchObject({ nodes: [], seedFields: [] })
  })

  it('(g) les détails d’une URL ne vont jamais sur l’entité d’une autre URL', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(
      seed,
      report([
        finding('profile_url', 'https://a.example/alice', 'https://a.example/alice'),
        finding('username', 'alice_b', 'https://b.example/alice_b'),
        finding('followers_count', '42', 'https://b.example/alice_b')
      ]),
      [seed],
      'bob'
    )
    const profile = plan.nodes.find((n) => n.entityType === 'account_profile')!
    const other = plan.nodes.find((n) => n.title === 'alice_b')!
    expect(profile.fields.some((x) => x.label === 'Followers count')).toBe(false)
    expect(other.fields.some((x) => x.label === 'Followers count')).toBe(false)
    // Groupe sans pivot : l'attribut décrit la cible → graine.
    expect(fieldValue(plan.seedFields, 'Followers count')).toBe('42')
  })

  it('(g) pivot perdu (plafond) : ses détails sont ignorés, pas déplacés', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(
      seed,
      report([
        finding('email', 'x@example.org', 'https://a.example/'),
        finding('profile_url', 'https://b.example/alice', 'https://b.example/alice'),
        finding('followers_count', '42', 'https://b.example/alice')
      ]),
      [seed],
      'bob',
      { maxNodes: 1 }
    )
    expect(plan.nodes).toHaveLength(1)
    expect(plan.nodes[0].fields.some((x) => x.label === 'Followers count')).toBe(false)
    expect(plan.seedFields).toEqual([])
    // Le profil est refusé par le plafond ; son détail, lui, est ignoré.
    expect(plan.capped).toBe(1)
    expect(plan.skipped).toBe(1)
  })

  it('(a) champs et slugs hérités du prototype : jamais une entité, jamais un nom hérité', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(
      seed,
      report(
        [finding('constructor', 'x'), finding('__proto__', 'y'), finding('toString', 'z'), finding('email', 'a@example.org')],
        'constructor'
      ),
      [seed],
      'bob',
      { moduleNames: {} }
    )
    expect(plan.nodes.map((n) => n.entityType)).toEqual(['email_address'])
    expect(plan.edges[0].label).toBe('constructor')
    expect(plan.seedFields.map((x) => x.label).sort()).toEqual(['Constructor', 'Proto', 'To string'])
  })

  it('parseFindingDate', () => {
    expect(parseFindingDate('2013-10-04')).toBe(Date.UTC(2013, 9, 4))
    expect(parseFindingDate('2013-02-30')).toBeNull()
    expect(parseFindingDate('2011-09-03T15:26:22Z')).toBe(Date.UTC(2011, 8, 3, 15, 26, 22))
    expect(parseFindingDate('Dec 27, 2015')).toBeNull()
  })
})

describe('revue 3 — plafond, « lié à l’existant », hauteur des fiches', () => {
  const big = (): LookupReport =>
    report([
      ...Array.from({ length: 100 }, (_, i) => finding('email', `user${i}@example.org`, `https://site${i}.example/`)),
      finding('email', '   ', 'https://vide.example/')
    ])

  it('(4) plafond de 60 : compté à part, annoncé, et une relance ajoute la suite', () => {
    setLocale('fr')
    const seed = seedNode()
    const first = moduleResultsToGraph(seed, big(), [seed], 'bob')
    expect(first.nodes).toHaveLength(MODULE_RESULTS_MAX_NODES)
    expect(first.capped).toBe(40)
    expect(first.skipped).toBe(1)
    const summary = summarizeModuleRun(first, 'alice')
    expect(summary.kind).toBe('success')
    expect(summary.message).toContain('60 entité(s) ajoutée(s)')
    expect(summary.message).toContain('Limite de 60 entités')
    expect(summary.message).toContain('40 résultat(s) non ajouté(s)')
    expect(summary.message).toContain('Relancez')
    // Les valeurs vides restent dans « ignoré(s) », sans les 40 coupées par le plafond.
    expect(summary.message).toContain('1 résultat(s) ignoré(s)')

    // Relance sur le tableau complété : les 40 restantes arrivent, plus rien n'est coupé.
    const second = moduleResultsToGraph(seed, big(), [seed, ...first.nodes], 'bob', {
      existingEdges: first.edges.map((e) => ({ source: e.source, target: e.target }))
    })
    expect(second.nodes).toHaveLength(40)
    expect(second.capped).toBe(0)
    expect(summarizeModuleRun(second, 'alice').message).not.toContain('Limite')
  })

  it('(5) relance identique : rien n’est « lié à l’existant », message « rien de nouveau »', () => {
    setLocale('fr')
    const seed = seedNode()
    const first = moduleResultsToGraph(seed, mastodon, [seed], 'bob')
    expect(first.nodes.length).toBeGreaterThan(0)
    const again = moduleResultsToGraph(seed, mastodon, [seed, ...first.nodes], 'bob', {
      existingEdges: first.edges.map((e) => ({ source: e.source, target: e.target }))
    })
    expect(again.nodes).toEqual([])
    expect(again.edges).toEqual([])
    expect(again.linkedExisting).toBe(0)
    expect(again.alreadyPresent).toBe(first.nodes.length)
    const summary = summarizeModuleRun(again, 'alice')
    expect(summary.kind).toBe('info')
    expect(summary.message).toBe('Rien de nouveau pour « alice » : tout est déjà sur le tableau.')
    expect(summary.message).not.toContain('liée(s)')
  })

  it('(5) entité existante qui reçoit un NOUVEAU lien : comptée comme liée', () => {
    const seed = seedNode()
    const person = makeEntityNode({ entityType: 'person', x: 0, y: 500, title: 'Alice Martin' }, 'a')
    const plan = moduleResultsToGraph(seed, report([finding('display_name', 'Alice Martin')]), [seed, person], 'bob')
    expect(plan.edges).toHaveLength(1)
    expect(plan.linkedExisting).toBe(1)
    expect(plan.alreadyPresent).toBe(0)
    expect(summarizeModuleRun(plan, 'alice').kind).toBe('success')
  })

  it('(5) aucun résultat du tout : « aucun résultat », pas « rien de nouveau »', () => {
    setLocale('fr')
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, report([]), [seed], 'bob')
    expect(summarizeModuleRun(plan, 'alice').message).toBe('Aucun résultat pour « alice ».')
  })

  it('(2) fiches hautes (fuites HIBP) : la 2e rangée ne recouvre jamais la 1re', () => {
    const seed = makeEntityNode({ entityType: 'domain_name', x: 0, y: 0, title: 'example.org' }, 'a')
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 9; i++) {
      const url = `https://haveibeenpwned.com/Breach/Leak${i}`
      findings.push(
        finding('breach_name', `Leak${i}`, url),
        finding('breach_date', '2013-10-04', url),
        finding('pwn_count', '152445165', url),
        finding('data_classes', 'Email addresses, Password hints, Passwords, Usernames, Names, Phone numbers'.padEnd(83, '.'), url),
        finding('description', 'x'.repeat(165), url)
      )
    }
    const plan = moduleResultsToGraph(seed, report(findings, 'hibp_breach_catalog'), [seed], 'bob')
    const events = plan.nodes.filter((n) => n.entityType === 'event')
    expect(events).toHaveLength(9)
    // Hauteur réellement affichée, mesurée indépendamment : ~24 caractères par ligne de
    // valeur, 15 px par ligne, en-tête compris. Bien au-delà des 118 px supposés avant.
    const rendered = (node: BoardNodeData): number =>
      50 + node.fields.filter((x) => x.value.trim() !== '').reduce((sum, x) => sum + Math.ceil(x.value.length / 24) * 15, 0)
    expect(rendered(events[0])).toBeGreaterThan(158)
    expect(estimateEntityCardHeight(events[0])).toBeGreaterThanOrEqual(rendered(events[0]))
    const rows = [...new Set(plan.nodes.map((n) => n.y))].sort((a, b) => a - b)
    expect(rows.length).toBeGreaterThan(1)
    for (let r = 0; r + 1 < rows.length; r++) {
      for (const node of plan.nodes.filter((n) => n.y === rows[r])) {
        expect(rows[r + 1]).toBeGreaterThanOrEqual(node.y + rendered(node))
      }
    }
  })

  it('(2) une fiche sans champ garde la hauteur minimale', () => {
    const bare = makeEntityNode({ entityType: 'person', x: 0, y: 0, title: 'Bob' }, 'a')
    expect(estimateEntityCardHeight(bare)).toBe(bare.height + 40)
  })

  it('(2) second résultat : jamais posé sur une fiche haute DÉJÀ sur le tableau', () => {
    // Fiches existantes, hautes par leurs champs ; le document ne garde que leur hauteur
    // minimale (78 px) — la hauteur affichée n'y est jamais écrite. L'une occupe la
    // droite de la graine, l'autre le dessous : le résultat doit les contourner.
    const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'alice' }, 'a')
    const tallCard = (x: number, y: number, title: string): BoardNodeData => {
      const node = makeEntityNode({ entityType: 'event', x, y, title }, 'a')
      node.fields = [
        ...node.fields,
        { id: `${title}-1`, label: 'Description', kind: 'text', value: 'x'.repeat(300), updatedBy: 'a', updatedAt: 1 },
        { id: `${title}-2`, label: 'Data classes', kind: 'text', value: 'y'.repeat(83), updatedBy: 'a', updatedAt: 1 }
      ]
      return node
    }
    const right = tallCard(seed.width + 80, 0, 'LeakA')
    const below = tallCard(0, seed.height + 120, 'LeakB')
    const rendered = (node: BoardNodeData): number =>
      50 + node.fields.filter((x) => x.value.trim() !== '').reduce((sum, x) => sum + Math.ceil(x.value.length / 24) * 15, 0)
    expect(rendered(right)).toBeGreaterThan(right.height + 40 + 40)
    const plan = moduleResultsToGraph(seed, report([finding('display_name', 'Alice Martin')]), [seed, right, below], 'bob')
    expect(plan.nodes).toHaveLength(1)
    const placed = plan.nodes[0]
    for (const tall of [right, below]) {
      const xOverlap = placed.x < tall.x + tall.width && tall.x < placed.x + placed.width
      const yOverlap = placed.y < tall.y + rendered(tall) && tall.y < placed.y + estimateEntityCardHeight(placed)
      expect(xOverlap && yOverlap, tall.title).toBe(false)
    }
  })

  it('(2) une fiche avec image de couverture est estimée plus haute', () => {
    const bare = makeEntityNode({ entityType: 'person', x: 0, y: 0, title: 'Bob' }, 'a')
    const withCover = { ...bare, images: [{ hash: 'h' }] } as BoardNodeData
    expect(estimateEntityCardHeight(withCover)).toBeGreaterThanOrEqual(estimateEntityCardHeight(bare) + 100)
  })
})
