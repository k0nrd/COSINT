/**
 * v2.0 — aperçu des profils trouvés (P2) : modèle de la liste (champs d'aperçu bornés,
 * compatibilité des anciennes listes, budget), fusion d'une relance, graphe d'un rapport
 * de pseudonyme (lignes et fiches de compte), identité d'une fiche de compte par son champ
 * « Lien », fiche de compte unique pour la recherche et la sortie (D6), aucun champ
 * « Confiance » (D7), hauteur estimée de la fiche de résultats (D5), titre « cible — N ».
 *
 * Tests PURS. Rapports et pages INVENTÉS (aucun vrai site, aucune requête) ; le rapport
 * Maigret est la sortie réelle déjà présente dans tests/fixtures.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { VerificationStatus } from '@shared/addons/types'
import { addonById } from '@shared/addonCatalog'
import { buildAddonReport, runAddonParser } from '@shared/addonParsers'
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import {
  accountProfileUrl,
  buildAccountNode,
  buildFindingNode,
  estimateEntityCardHeight,
  moduleResultsToGraph,
  placeCreated,
  usableDisplayName
} from '@/lib/moduleResults'
import {
  boardEntityIndex,
  makeResultsCard,
  mergeResultList,
  planModuleRun,
  promoteResultItems,
  resultItemState,
  resultRows,
  resultsCardTitle,
  type IncomingResults
} from '@/lib/resultLists'
import {
  RESULT_LIST_MAX_CHARS,
  RESULTS_CARD_HEIGHT,
  RESULTS_CARD_WIDTH,
  resultItemChars,
  resultListFileRefs,
  resultListToJson,
  resultsCardHeight,
  sanitizeResultItem,
  sanitizeResultList
} from '@/lib/resultListModel'
import { allTranslations, setLocale } from '@/i18n'

beforeEach(() => setLocale('fr'))

// ——— Rapport de pseudonyme inventé (forme de username_sites 1.1.0) ———

const HANDLE = 'god'
const SLUG = 'username_sites'
const NAMES = { [SLUG]: 'Recherche de pseudo multi-sites' }
const SUMMARY = '2026-11-22 14:02 UTC — 151 sites vérifiés sur 151 · 7 trouvés'
const siteUrl = (i: number): string => `https://site00${i}.example/${HANDLE}`
const siteName = (i: number): string => `Site 00${i}`
const photo = (i: number): string => `https://img.site00${i}.example/avatar.png`

interface Hit {
  i: number
  name?: string
  bio?: string
  image?: string
  category?: string
  verification?: VerificationStatus
}

function hitFinding(h: Hit, field: string, value: string): ModuleFinding {
  return {
    site: siteName(h.i),
    url: siteUrl(h.i),
    field,
    value,
    confidence: h.verification === 'confirmed' ? 0.7 : 0.35,
    source: `${SLUG}@1.1.0`,
    fetchedAt: '2026-11-22T14:02:00Z',
    ...(h.verification ? { verification: h.verification } : {})
  }
}

/** Les hits d'abord (profil + catégorie), puis la synthèse, puis les aperçus dans l'ordre des hits (F4). */
function usernameReport(hits: Hit[], summary = SUMMARY): LookupReport {
  const findings: ModuleFinding[] = []
  for (const h of hits) {
    findings.push(hitFinding(h, 'profile_url', siteUrl(h.i)))
    findings.push(hitFinding(h, 'site_category', h.category ?? 'social'))
  }
  findings.push({
    site: SLUG,
    url: '',
    field: 'lookup_summary',
    value: summary,
    confidence: 0.5,
    source: `${SLUG}@1.1.0`,
    fetchedAt: '2026-11-22T14:02:00Z'
  })
  for (const h of hits) {
    if (h.name !== undefined) findings.push(hitFinding(h, 'profile_display_name', h.name))
    if (h.bio !== undefined) findings.push(hitFinding(h, 'profile_bio', h.bio))
    if (h.image !== undefined) findings.push(hitFinding(h, 'profile_image_url', h.image))
  }
  return {
    target: { kind: 'username', value: HANDLE },
    runId: 'run-1',
    durationS: 3,
    totalFindings: findings.length,
    outcomes: [{ slug: SLUG, version: '1.1.0', status: 'ok', durationS: 3, error: null, blockedReason: null, findings }]
  }
}

const CATEGORIES = ['social', 'coding', 'gaming', 'music', 'art', 'news', 'social']
/** Sept sites, tous avec un aperçu complet ; confirmés aux rangs impairs. */
const SEVEN: Hit[] = Array.from({ length: 7 }, (_, k) => {
  const i = k + 1
  return {
    i,
    name: `Alex Martin ${i}`,
    bio: `Présentation &amp; projets n° ${i}`,
    image: photo(i),
    category: CATEGORIES[k],
    verification: i % 2 === 1 ? 'confirmed' : 'unchecked'
  }
})
/** Trois sites : nom affiché ; sans nom ; nom égal au pseudo (écarté, décision 4). */
const THREE: Hit[] = [
  { i: 1, name: 'Alex Martin', bio: 'Photographe à Lyon.', image: photo(1), category: 'social', verification: 'confirmed' },
  { i: 2, bio: 'Sans nom affiché.', category: 'coding', verification: 'unchecked' },
  { i: 3, name: '@GOD', image: photo(3), category: 'gaming', verification: 'confirmed' }
]

const seedNode = (): BoardNodeData => makeEntityNode({ entityType: 'username', x: 100, y: 100, title: HANDLE }, 'alice')
const fieldOf = (node: BoardNodeData, label: string): string | undefined => node.fields.find((f) => f.label === label)?.value
const shape = (node: BoardNodeData): unknown => ({
  title: node.title,
  type: node.entityType,
  tags: node.tags,
  fields: node.fields.map((f) => [f.label, f.kind, f.value])
})

const HASH_A = 'AvatarHashAAAAAAAAAAAA'
const HASH_B = 'BannerHashBBBBBBBBBBBB'
const CTRL = String.fromCharCode(0)
const BIDI = String.fromCharCode(0x202e)

function item(id: string, extra: Partial<ModuleResultItem> = {}): ModuleResultItem {
  return { id, type: 'account_profile', title: siteUrl(1), site: siteName(1), url: siteUrl(1), confidence: 70, ...extra }
}

function list(items: ModuleResultItem[], extra: Partial<ModuleResultList> = {}): ModuleResultList {
  return {
    v: 1,
    slug: SLUG,
    tool: 'Recherche de pseudo multi-sites',
    seedId: 'seed',
    type: 'account_profile',
    autoTitle: '',
    items,
    truncated: 0,
    dropped: 0,
    partial: false,
    updatedAt: 1,
    ...extra
  }
}

function incoming(items: ModuleResultItem[], extra: Partial<IncomingResults> = {}): IncomingResults {
  return { slug: SLUG, tool: 'Recherche de pseudo multi-sites', seedId: 'seed', type: 'account_profile', items, truncated: 0, partial: false, ...extra }
}

// ——— D3 : modèle ———

describe('modèle : champs d’aperçu d’une ligne', () => {
  it('(1) les champs valides sont gardés, les autres retirés ; texte borné et nettoyé', () => {
    const kept = sanitizeResultItem(
      item('a1', {
        displayName: 'Alex Martin',
        bio: `Ligne 1\nLigne 2${CTRL}${BIDI}`,
        imageUrl: 'https://cdn.example.org/a.png',
        avatarHash: HASH_A,
        bannerHash: HASH_B,
        category: 'social',
        handle: '@god'
      }),
      'account_profile'
    )!
    expect(kept).toMatchObject({
      displayName: 'Alex Martin',
      bio: 'Ligne 1 Ligne 2',
      imageUrl: 'https://cdn.example.org/a.png',
      avatarHash: HASH_A,
      bannerHash: HASH_B,
      category: 'social',
      handle: 'god'
    })
    const bad = sanitizeResultItem(
      {
        ...item('a2'),
        displayName: 'x'.repeat(200),
        bio: 42,
        imageUrl: 'javascript:x',
        avatarHash: 'court',
        bannerHash: 'a/b'.repeat(8),
        category: 'Social!',
        handle: 'deux mots'
      },
      'account_profile'
    )!
    expect(bad.displayName).toBe('x'.repeat(80))
    for (const key of ['bio', 'imageUrl', 'avatarHash', 'bannerHash', 'category', 'handle'] as const) {
      expect(Object.hasOwn(bad, key), key).toBe(false)
    }
    // Vides ou blancs → absents ; une adresse de photo d'identifiants ou de port est refusée.
    const blank = sanitizeResultItem({ ...item('a3'), displayName: '   ', imageUrl: 'https://u:p@cdn.example.org/a.png' }, 'account_profile')!
    expect(Object.hasOwn(blank, 'displayName')).toBe(false)
    expect(Object.hasOwn(blank, 'imageUrl')).toBe(false)
  })

  it('(2) une liste écrite SANS les nouvelles clés se relit exactement comme avant', () => {
    const legacy = {
      v: 1,
      slug: 'addon_sherlock',
      tool: 'Sherlock',
      seedId: 'seed',
      type: 'account_profile',
      autoTitle: 'Sherlock — 1 comptes',
      items: [
        {
          id: 'a',
          type: 'account_profile',
          title: siteUrl(1),
          site: 'Site1',
          url: siteUrl(1),
          confidence: 50,
          extras: [{ label: 'Bio', value: 'hello' }],
          status: 'confirmed'
        }
      ],
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 5
    }
    const read = sanitizeResultList(legacy)!
    expect(read).toEqual(legacy)
    expect(Object.keys(read).sort()).toEqual(Object.keys(legacy).sort())
    expect(Object.keys(read.items[0]).sort()).toEqual(Object.keys(legacy.items[0]).sort())
    expect(resultListToJson(read)).toEqual(legacy)
  })

  it('la synthèse de la liste est relue bornée ; les copies gardent l’aperçu sans jamais écrire `undefined`', () => {
    const read = sanitizeResultList({ ...list([item('a', { displayName: 'Alex', avatarHash: HASH_A })]), summary: `  ${'s'.repeat(400)}` })!
    expect(read.summary).toBe('s'.repeat(300))
    const json = resultListToJson(read) as { summary: string; items: Array<Record<string, unknown>> }
    expect(json.summary).toBe(read.summary)
    expect(json.items[0]).toMatchObject({ displayName: 'Alex', avatarHash: HASH_A })
    expect(Object.values(json.items[0]).includes(undefined)).toBe(false)
    expect(JSON.stringify(json)).not.toContain('undefined')
  })

  it('(3) le budget compte les champs d’aperçu ; une liste chargée d’aperçus s’arrête au budget', () => {
    const bare = item('a')
    const rich = item('a', { displayName: 'n'.repeat(80), bio: 'b'.repeat(300), imageUrl: photo(1), avatarHash: HASH_A, bannerHash: HASH_B, category: 'social', handle: HANDLE })
    expect(resultItemChars(rich) - resultItemChars(bare)).toBe(80 + 300 + photo(1).length + 22 + 22 + 'social'.length + HANDLE.length)
    const longImage = `https://cdn.example.org/${'p'.repeat(450)}.png`
    const rows = Array.from({ length: 500 }, (_, i) => ({
      ...item(`r${i}`, { title: `https://site${i}.example/god`, url: `https://site${i}.example/god` }),
      displayName: 'n'.repeat(80),
      bio: 'b'.repeat(300),
      imageUrl: longImage
    }))
    const read = sanitizeResultList(list(rows))!
    expect(read.items.length).toBeLessThan(500)
    expect(read.items.length).toBeGreaterThan(200)
    expect(read.items.reduce((sum, row) => sum + resultItemChars(row), 0)).toBeLessThanOrEqual(RESULT_LIST_MAX_CHARS)
    // Les mêmes lignes sans aperçu tiennent toutes.
    const plain = sanitizeResultList(list(rows.map(({ displayName: _n, bio: _b, imageUrl: _i, ...rest }) => rest)))!
    expect(plain.items).toHaveLength(500)
  })

  it('resultListFileRefs : hashes distincts, photo carrée puis photo large, dans l’ordre des lignes', () => {
    const refs = resultListFileRefs(
      list([item('a', { avatarHash: HASH_A }), item('b', { avatarHash: HASH_A, bannerHash: HASH_B }), item('c')])
    )
    expect(refs).toEqual([HASH_A, HASH_B])
    expect(resultListFileRefs(list([]))).toEqual([])
  })
})

// ——— D3 : fusion d'une relance ———

/** Lignes de remplissage dont la somme des caractères vaut exactement `total`. */
function fillTo(total: number): ModuleResultItem[] {
  const rows: ModuleResultItem[] = []
  let left = total
  for (let i = 0; left > 0; i++) {
    const base = resultItemChars({ id: `f${i}`, type: 'account_profile', title: '', site: '', url: '', confidence: null })
    const titleLength = Math.min(2000, left - base)
    if (titleLength < 8) throw new Error('reste trop petit')
    const title = `t${i}-`.padEnd(titleLength, 'x')
    rows.push({ id: `f${i}`, type: 'account_profile', title, site: '', url: '', confidence: null })
    left -= base + titleLength
    // Le dernier morceau doit rester assez grand pour une ligne.
    if (left > 0 && left < base + 8) {
      rows.pop()
      left += base + titleLength
      const smaller = titleLength - (base + 8)
      rows.push({ id: `f${i}`, type: 'account_profile', title: `t${i}-`.padEnd(smaller, 'x'), site: '', url: '', confidence: null })
      left -= base + smaller
    }
  }
  return rows
}

describe('fusion d’une relance (mergeResultList)', () => {
  const known = item('k1', { displayName: 'Alex Martin', bio: 'Photographe.', category: 'social', handle: HANDLE, status: 'confirmed' })

  it('(4a) une relance sans aperçu garde le nom affiché et la présentation déjà connus', () => {
    const merge = mergeResultList(list([known]), incoming([item('new-id', { status: 'confirmed' })]), 10)
    expect(merge.list.items[0]).toMatchObject({ id: 'k1', displayName: 'Alex Martin', bio: 'Photographe.', category: 'social', handle: HANDLE })
    expect(merge.changed).toBe(false)
  })

  it('(4a bis) une valeur entrante remplace l’ancienne ; la comparaison compte chaque champ d’aperçu', () => {
    const merge = mergeResultList(list([known]), incoming([item('x', { displayName: 'Alex M.', status: 'confirmed' })]), 10)
    expect(merge.list.items[0]).toMatchObject({ displayName: 'Alex M.', bio: 'Photographe.' })
    expect(merge).toMatchObject({ updated: 1, changed: true })
  })

  it('(4b) la photo stockée survit à la relance ; (4c) l’adresse entrante est écartée quand un hash existe', () => {
    const stored = list([{ ...known, avatarHash: HASH_A }])
    const merge = mergeResultList(stored, incoming([item('x', { imageUrl: photo(1), status: 'confirmed' })]), 10)
    expect(merge.list.items[0].avatarHash).toBe(HASH_A)
    expect(Object.hasOwn(merge.list.items[0], 'imageUrl')).toBe(false)
    expect(merge.changed).toBe(false)
    // Sans photo stockée, l'adresse entrante est reprise.
    const fresh = mergeResultList(list([known]), incoming([item('x', { imageUrl: photo(1), status: 'confirmed' })]), 10)
    expect(fresh.list.items[0].imageUrl).toBe(photo(1))
  })

  it('(4d) une ligne qui ne tient qu’allégée est ajoutée sans présentation ni photo, puis sans nom, avant d’être écartée', () => {
    const next = item('n1', {
      title: siteUrl(9),
      url: siteUrl(9),
      displayName: 'n'.repeat(80),
      bio: 'b'.repeat(300),
      imageUrl: photo(9),
      category: 'social',
      handle: HANDLE
    })
    const lean = { ...next }
    delete lean.bio
    delete lean.imageUrl
    const leaner = { ...lean }
    delete leaner.displayName

    const one = mergeResultList(list(fillTo(RESULT_LIST_MAX_CHARS - resultItemChars(lean))), incoming([next]), 10)
    expect(one).toMatchObject({ added: 1, dropped: 0 })
    const added = one.list.items.at(-1)!
    expect(added).toMatchObject({ title: siteUrl(9), displayName: 'n'.repeat(80), category: 'social', handle: HANDLE })
    expect(Object.hasOwn(added, 'bio') || Object.hasOwn(added, 'imageUrl')).toBe(false)

    const two = mergeResultList(list(fillTo(RESULT_LIST_MAX_CHARS - resultItemChars(leaner))), incoming([next]), 10)
    expect(two).toMatchObject({ added: 1, dropped: 0 })
    expect(Object.hasOwn(two.list.items.at(-1)!, 'displayName')).toBe(false)

    const none = mergeResultList(list(fillTo(RESULT_LIST_MAX_CHARS - resultItemChars(leaner) + 1)), incoming([next]), 10)
    expect(none).toMatchObject({ added: 0, dropped: 1 })
  })

  it('(4e) une nouvelle synthèse est une modification ; la même ou aucune ne change rien', () => {
    const current = list([known], { summary: 'hier' })
    const changed = mergeResultList(current, incoming([item('x', { status: 'confirmed' })], { summary: 'aujourd’hui' }), 99)
    expect(changed).toMatchObject({ changed: true, added: 0, updated: 0 })
    expect(changed.list.summary).toBe('aujourd’hui')
    expect(changed.list.updatedAt).toBe(99)
    expect(mergeResultList(current, incoming([item('x', { status: 'confirmed' })], { summary: 'hier' }), 99).changed).toBe(false)
    const silent = mergeResultList(current, incoming([item('x', { status: 'confirmed' })]), 99)
    expect(silent.changed).toBe(false)
    expect(silent.list.summary).toBe('hier')
  })

  it('titre automatique « cible — N compte(s) » quand la cible est connue, accordé au nombre', () => {
    const one = mergeResultList(null, incoming([item('a')], { target: HANDLE }), 1)
    expect(one.list.autoTitle).toBe('god — 1 compte')
    const two = mergeResultList(one.list, incoming([item('b', { title: siteUrl(2), url: siteUrl(2) })], { target: HANDLE }), 2)
    expect(two.list.autoTitle).toBe('god — 2 comptes')
  })
})

describe('titre de la fiche de résultats accordé au nombre (jamais « 1 comptes »)', () => {
  const TYPES = [
    'account_profile',
    'email_address',
    'domain_name',
    'username',
    'url',
    'website',
    'ip',
    'phone_number',
    'person',
    'event',
    'public_record',
    'wallet'
  ]

  it('fr : singulier pour 0 et 1, pluriel ensuite, avec ou sans cible', () => {
    expect(resultsCardTitle('Sherlock', 'account_profile', 1, 'god')).toBe('god — 1 compte')
    expect(resultsCardTitle('Sherlock', 'account_profile', 1)).toBe('Sherlock — 1 compte')
    expect(resultsCardTitle('Sherlock', 'account_profile', 0, 'god')).toBe('god — 0 compte')
    expect(resultsCardTitle('Sherlock', 'account_profile', 2, 'god')).toBe('god — 2 comptes')
    expect(resultsCardTitle('Recherche par nom', 'public_record', 1, 'Jeanne Martin')).toBe('Jeanne Martin — 1 candidat')
    expect(resultsCardTitle('X', 'email_address', 1, 'a')).toBe('a — 1 adresse e-mail')
    expect(resultsCardTitle('X', 'ip', 3, 'a')).toBe('a — 3 adresses IP')
    expect(resultsCardTitle('X', 'wallet', 1, 'a')).toBe('a — 1 résultat')
    expect(resultsCardTitle('X', 'wallet', 4, 'a')).toBe('a — 4 résultats')
  })

  it('en : « 1 account », « 2 accounts », « 1 person », « 2 people »', () => {
    setLocale('en')
    expect(resultsCardTitle('Sherlock', 'account_profile', 1, 'god')).toBe('god — 1 account')
    expect(resultsCardTitle('Sherlock', 'account_profile', 2, 'god')).toBe('god — 2 accounts')
    expect(resultsCardTitle('X', 'person', 1, 'a')).toBe('a — 1 person')
    expect(resultsCardTitle('X', 'person', 2, 'a')).toBe('a — 2 people')
    expect(resultsCardTitle('X', 'public_record', 1)).toBe('X — 1 candidate')
  })

  it('pl : 1 / 2–4 / 5+ (12 et 22 compris)', () => {
    setLocale('pl')
    expect(resultsCardTitle('S', 'account_profile', 1, 'god')).toBe('god — 1 konto')
    expect(resultsCardTitle('S', 'account_profile', 2, 'god')).toBe('god — 2 konta')
    expect(resultsCardTitle('S', 'account_profile', 5, 'god')).toBe('god — 5 kont')
    expect(resultsCardTitle('S', 'account_profile', 12, 'god')).toBe('god — 12 kont')
    expect(resultsCardTitle('S', 'account_profile', 22, 'god')).toBe('god — 22 konta')
    expect(resultsCardTitle('S', 'public_record', 1, 'a')).toBe('a — 1 kandydat')
    expect(resultsCardTitle('S', 'public_record', 5, 'a')).toBe('a — 5 kandydatów')
    expect(resultsCardTitle('S', 'person', 5, 'a')).toBe('a — 5 osób')
  })

  it('chaque type a une forme au singulier distincte du pluriel, dans les trois langues', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      for (const type of TYPES) {
        const one = resultsCardTitle('T', type, 1)
        const many = resultsCardTitle('T', type, 5)
        expect(one, `${locale} ${type}`).toMatch(/^T — 1 \S/)
        expect(many, `${locale} ${type}`).toMatch(/^T — 5 \S/)
        expect(one.slice('T — 1 '.length), `${locale} ${type}`).not.toBe(many.slice('T — 5 '.length))
      }
    }
  })
})

describe('resultsCardTitle', () => {
  it('(9) cible bornée à 60 points de code, espaces réduits ; sans cible, l’ancienne forme', () => {
    expect(resultsCardTitle('Sherlock', 'account_profile', 78, 'god')).toBe('god — 78 comptes')
    expect(resultsCardTitle('Sherlock', 'account_profile', 78, '  Jean\n  Dupont ')).toBe('Jean Dupont — 78 comptes')
    expect(resultsCardTitle('Sherlock', 'account_profile', 78, 'é'.repeat(61))).toBe(`${'é'.repeat(59)}… — 78 comptes`)
    expect(resultsCardTitle('Sherlock', 'account_profile', 78, 'é'.repeat(60))).toBe(`${'é'.repeat(60)} — 78 comptes`)
    expect(resultsCardTitle('Sherlock', 'account_profile', 78, '   ')).toBe('Sherlock — 78 comptes')
    expect(resultsCardTitle('Sherlock', 'account_profile', 78)).toBe('Sherlock — 78 comptes')
  })
})

// ——— D3 : graphe ———

describe('graphe d’un rapport de pseudonyme (moduleResultsToGraph)', () => {
  it('(5) 7 sites listés : chaque ligne porte nom, présentation, photo, catégorie, pseudo et verdict ; rien d’autre', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, usernameReport(SEVEN), [seed], 'bob', { moduleNames: NAMES, list: () => true })
    expect(plan.nodes).toEqual([])
    expect(plan.listed).toHaveLength(7)
    for (const [k, line] of plan.listed.entries()) {
      const i = k + 1
      expect(line).toMatchObject({
        title: siteUrl(i),
        site: siteName(i),
        displayName: `Alex Martin ${i}`,
        bio: `Présentation & projets n° ${i}`,
        imageUrl: photo(i),
        category: CATEGORIES[k],
        handle: HANDLE,
        status: i % 2 === 1 ? 'confirmed' : 'unchecked'
      })
      // Ni détail « Site category », ni enfant « personne » : l'aperçu n'est qu'un habillage.
      expect(line.extras).toEqual([])
      expect(line.children).toEqual([])
    }
    // Les champs d'aperçu ne sont ni ignorés (comptés) ni posés sur la graine.
    expect(plan.skipped).toBe(0)
    // La synthèse : un champ « Synthèse — module » à ajouter à la graine (planModuleRun le
    // retire ensuite quand les lignes vont dans une fiche de résultats).
    expect(plan.seedFields).toEqual([])
    expect(plan.summaryUpdates.map((u) => [u.label, u.fieldId])).toEqual([['Synthèse — Recherche de pseudo multi-sites', null]])
    // Un nœud virtuel n'est jamais une photo à télécharger.
    expect(plan.previewImages).toEqual([])
  })

  it('(5 bis) planModuleRun : une fiche de résultats, synthèse et titre « god — 7 comptes », lignes complètes', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, usernameReport(SEVEN), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    const card = plan.cardNodes[0]
    expect(card.title).toBe('god — 7 comptes')
    expect(card.width).toBe(RESULTS_CARD_WIDTH)
    expect(card.results!.summary).toBe(SUMMARY)
    expect(card.results!.items.map((row) => [row.displayName, row.category, row.handle, row.status])).toEqual(
      SEVEN.map((h, k) => [`Alex Martin ${h.i}`, CATEGORIES[k], HANDLE, h.verification])
    )
    // La recherche de la fenêtre trouve aussi le nom affiché, la présentation et le pseudo.
    const rows = (query: string): number => resultRows(card.results!, [seed, card], { query, sort: 'tool', hideOnBoard: false }).rows.length
    expect(rows('alex martin 3')).toBe(1)
    expect(rows('projets n° 5')).toBe(1)
    expect(rows(HANDLE)).toBe(7)
  })

  it('une entité déjà sur le tableau rangée en ligne porte l’aperçu sur sa ligne (la fiche n’est pas retouchée)', () => {
    const seed = seedNode()
    const mine = makeEntityNode({ entityType: 'account_profile', x: 900, y: 900, title: siteUrl(1), tags: ['module:username_sites'] }, 'a')
    const plan = moduleResultsToGraph(seed, usernameReport(SEVEN), [seed, mine], 'bob', { list: () => true })
    const line = plan.listed.find((l) => l.title === siteUrl(1))!
    expect(line.node).toBeNull()
    expect(line).toMatchObject({ displayName: 'Alex Martin 1', handle: HANDLE })
    expect(plan.verdictUpdates.map((u) => u.nodeId)).toEqual([mine.id])
    expect(mine.title).toBe(siteUrl(1))
  })

  it('(6) chemin direct (3 sites) : fiche de compte D6, ordre des champs, photos à télécharger', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, usernameReport(THREE), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes).toEqual([])
    expect(plan.nodes.map((n) => n.title)).toEqual(['Alex Martin', 'Site 002 — @god', 'Site 003 — @god'])
    expect(plan.nodes.map((n) => n.fields.map((f) => [f.label, f.kind]))).toEqual([
      [['Plateforme', 'text'], ['Pseudo', 'text'], ['Lien', 'url'], ['Bio', 'longtext'], ['État', 'text']],
      [['Plateforme', 'text'], ['Pseudo', 'text'], ['Lien', 'url'], ['Bio', 'longtext'], ['État', 'text']],
      [['Plateforme', 'text'], ['Pseudo', 'text'], ['Lien', 'url'], ['État', 'text']]
    ])
    expect(plan.nodes.map((n) => [fieldOf(n, 'Lien'), fieldOf(n, 'État'), fieldOf(n, 'Pseudo')])).toEqual([
      [siteUrl(1), 'Confirmé', HANDLE],
      [siteUrl(2), 'À vérifier', HANDLE],
      [siteUrl(3), 'Confirmé', HANDLE]
    ])
    for (const node of plan.nodes) {
      for (const banned of ['modules.field.confidence', 'modules.field.verification', 'modules.field.source'] as const) {
        expect(node.fields.some((f) => allTranslations(banned).includes(f.label)), banned).toBe(false)
      }
      expect(node.tags).toEqual(['module:username_sites'])
    }
    // Photo demandée pour chaque fiche CRÉÉE dont le site en donne une.
    expect(plan.previewImages).toEqual([
      { nodeId: plan.nodes[0].id, imageUrl: photo(1) },
      { nodeId: plan.nodes[2].id, imageUrl: photo(3) }
    ])
  })

  it('(7) identité : une fiche renommée « Alex Martin » est retrouvée par son « Lien » ; relance sans doublon, ligne « sur le tableau »', () => {
    const seed = seedNode()
    const first = planModuleRun(seed, usernameReport(THREE), [seed], 'bob', { moduleNames: NAMES })
    const board = [seed, ...first.nodes]
    const pairs = first.edges.map((e) => ({ source: e.source, target: e.target }))
    const again = planModuleRun(seed, usernameReport(THREE), board, 'bob', { moduleNames: NAMES, existingEdges: pairs })
    expect(again.nodes).toEqual([])
    expect(again.alreadyPresent).toBe(3)
    expect(again.previewImages).toEqual([])
    // La fenêtre de résultats voit la ligne « sur le tableau », sur la fiche titrée « Alex Martin ».
    const row = item('r1', { title: siteUrl(1), url: siteUrl(1) })
    expect(resultItemState(row, boardEntityIndex(board))).toEqual({ state: 'onBoard', nodeId: first.nodes[0].id })
  })

  it('(7 bis) ancienne fiche (« Source » = profil, titre changé) reconnue ; une fiche d’un autre type jamais', () => {
    const seed = seedNode()
    const old = makeEntityNode({ entityType: 'account_profile', x: 900, y: 0, title: 'Mon compte', fields: [] }, 'a')
    old.fields = [{ id: 'f', label: 'Source', kind: 'url', value: `${siteUrl(1)}/`, updatedBy: 'a', updatedAt: 0 }]
    const other = makeEntityNode({ entityType: 'generic_other', x: 900, y: 300, title: 'Note', fields: [] }, 'a')
    other.fields = [{ id: 'g', label: 'Lien', kind: 'url', value: siteUrl(2), updatedBy: 'a', updatedAt: 0 }]
    const plan = planModuleRun(seed, usernameReport(THREE.slice(0, 2)), [seed, old, other], 'bob', { moduleNames: NAMES })
    expect(plan.nodes.map((n) => fieldOf(n, 'Lien'))).toEqual([siteUrl(2)])
    const board = [seed, old, other, ...plan.nodes]
    expect(resultItemState(item('r', { title: siteUrl(1) }), boardEntityIndex(board))).toEqual({ state: 'onBoard', nodeId: old.id })
    // Libellé « Lien » d'une autre langue, URL non http ignorée.
    expect(accountProfileUrl({ fields: [{ id: 'x', label: 'Link', kind: 'url', value: siteUrl(5), updatedBy: 'a', updatedAt: 0 }] })).toBe(siteUrl(5))
    expect(accountProfileUrl({ fields: [{ id: 'x', label: 'Lien', kind: 'url', value: 'javascript:alert(1)', updatedBy: 'a', updatedAt: 0 }] })).toBeNull()
    expect(accountProfileUrl({ fields: [{ id: 'x', label: 'Lien', kind: 'text', value: siteUrl(5), updatedBy: 'a', updatedAt: 0 }] })).toBeNull()
  })

  it('seconde relecture : un nom affiché qui imite l’URL d’un autre profil ne lui prend ni sa fiche, ni son verdict, ni sa ligne', () => {
    const seed = seedNode()
    // Site 002 se présente sous le nom « site001.example/god » : sa fiche porte ce titre.
    const hits: Hit[] = [
      { i: 1, verification: 'confirmed' },
      { i: 2, name: `site001.example/${HANDLE}`, verification: 'confirmed' }
    ]
    const first = planModuleRun(seed, usernameReport(hits), [seed], 'bob', { moduleNames: NAMES })
    expect(first.nodes.map((n) => n.title)).toEqual(['Site 001 — @god', `site001.example/${HANDLE}`])
    // L'imitateur est placé AVANT la vraie fiche dans le document.
    const board = [seed, first.nodes[1], first.nodes[0]]
    const rerun = usernameReport([
      { i: 1, verification: 'doubtful' },
      { i: 2, verification: 'confirmed' }
    ])
    const again = planModuleRun(seed, rerun, board, 'bob', { moduleNames: NAMES })
    expect(again.nodes).toEqual([])
    // Le verdict « douteux » du site 001 va sur SA fiche, jamais sur l'imitateur.
    expect(again.verdictUpdates.map((u) => u.nodeId)).toEqual([first.nodes[0].id])
    expect(resultItemState(item('r1', { title: siteUrl(1), url: siteUrl(1) }), boardEntityIndex(board))).toEqual({
      state: 'onBoard',
      nodeId: first.nodes[0].id
    })
  })

  it('seconde relecture : la « Source » d’une ancienne fiche ne prend jamais la place de l’entité dont c’est le titre', () => {
    const seed = seedNode()
    // Ancienne fiche d'un autre module : titre = son profil, « Source » = la page où il a été trouvé.
    const old = makeEntityNode({ entityType: 'account_profile', x: 900, y: 0, title: 'https://elsewhere.example/god', fields: [] }, 'a')
    old.fields = [{ id: 'f', label: 'Source', kind: 'url', value: siteUrl(1), updatedBy: 'a', updatedAt: 0 }]
    const real = makeEntityNode({ entityType: 'account_profile', x: 900, y: 300, title: siteUrl(1), fields: [] }, 'a')
    const board = [seed, old, real]
    const plan = planModuleRun(seed, usernameReport([{ i: 1, verification: 'confirmed' }]), board, 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    expect(plan.edges.map((e) => e.target)).toEqual([real.id])
    expect(resultItemState(item('r1', { title: siteUrl(1) }), boardEntityIndex(board))).toEqual({ state: 'onBoard', nodeId: real.id })
  })

  it('seconde relecture (décision 4) : un nom égal au pseudo tel que le site l’a reçu (signes retirés) est écarté', () => {
    expect(usableDisplayName('alexmartin', 'alex.martin')).toBe('')
    expect(usableDisplayName('ALEX.MARTIN', 'alex.martin')).toBe('')
    expect(usableDisplayName('@Alex_Martin', 'alex_martin')).toBe('')
    expect(usableDisplayName('alexmartin', '@alex-martin')).toBe('')
    // Vrais noms, ou formes qui ne sont pas le pseudo privé de signes : gardés.
    expect(usableDisplayName('Alex Martin', 'alex.martin')).toBe('Alex Martin')
    expect(usableDisplayName('alex-martin', 'alex.martin')).toBe('alex-martin')
    expect(usableDisplayName('alexmarti', 'alex.martin')).toBe('alexmarti')
    expect(usableDisplayName('alex.martin.fr', 'alex.martin')).toBe('alex.martin.fr')
    expect(usableDisplayName('Zoë', 'zoe')).toBe('Zoë')
    expect(usableDisplayName('god', undefined)).toBe('god')

    // Rapport sans filtre côté moteur (Maigret) : ni le titre de la fiche, ni la ligne ne gardent ce nom.
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alex.martin' }, 'alice')
    const url = 'https://site001.example/alexmartin'
    const finding = (field: string, value: string): ModuleFinding => ({
      site: 'Site 001', url, field, value, confidence: 0.7, source: 'maigret', fetchedAt: '2026-11-22T14:02:00Z'
    })
    const report: LookupReport = {
      target: { kind: 'username', value: 'alex.martin' },
      runId: 'run-m',
      durationS: 1,
      totalFindings: 2,
      outcomes: [
        {
          slug: 'maigret', version: '0.6.6', status: 'ok', durationS: 1, error: null, blockedReason: null,
          findings: [finding('profile_url', url), finding('profile_display_name', 'alexmartin')]
        }
      ]
    }
    const direct = moduleResultsToGraph(seed, report, [seed], 'bob')
    expect(direct.nodes.map((n) => n.title)).toEqual(['Site 001 — @alex.martin'])
    const listed = moduleResultsToGraph(seed, report, [seed], 'bob', { list: () => true })
    expect(listed.listed).toHaveLength(1)
    expect(Object.hasOwn(listed.listed[0], 'displayName')).toBe(false)
  })
})

// ——— D6 : la même fiche pour la recherche et la sortie ———

describe('fiche de compte (D6) : sortie d’une ligne = fiche de la recherche', () => {
  it('(8) mêmes titres, mêmes champs, même ordre ; la photo stockée devient photo de profil / bannière', () => {
    const seed = seedNode()
    const direct = planModuleRun(seed, usernameReport(THREE), [seed], 'bob', { moduleNames: NAMES })
    const grouped = planModuleRun(seed, usernameReport(THREE), [seed], 'bob', { moduleNames: NAMES, groupThreshold: 0 })
    const card = grouped.cardNodes[0]
    expect(card.results!.items).toHaveLength(3)
    const out = promoteResultItems(card, card.results!.items.map((row) => row.id), [seed, card], [], 'bob')
    expect(out.promoted).toBe(3)
    expect(out.nodes.map(shape)).toEqual(direct.nodes.map(shape))
    expect(out.nodes.every((n) => n.images === undefined)).toBe(true)

    const items = card.results!.items.map((row, k) =>
      k === 0 ? { ...row, avatarHash: HASH_A, bannerHash: HASH_B } : k === 1 ? { ...row, avatarHash: HASH_A } : row
    )
    const withPhotos = { ...card, results: { ...card.results!, items } }
    const photos = promoteResultItems(withPhotos, items.map((row) => row.id), [seed, withPhotos], [], 'bob')
    expect(photos.nodes.map((n) => n.images)).toEqual([
      [
        { hash: HASH_A, display: 'avatar' },
        { hash: HASH_B, display: 'banner' }
      ],
      [{ hash: HASH_A, display: 'avatar' }],
      undefined
    ])
  })

  it('titre : nom affiché, sinon « site — @pseudo », sinon « @pseudo », sinon le lien ; nom égal au pseudo écarté', () => {
    const at = { x: 0, y: 0 }
    const title = (input: Parameters<typeof buildAccountNode>[0]): string => buildAccountNode(input, 'module:x', 'bob', 1, at).title
    expect(title({ site: 'Reddit', handle: 'god', url: siteUrl(1), displayName: 'Alex', status: null })).toBe('Alex')
    expect(title({ site: 'Reddit', handle: 'god', url: siteUrl(1), displayName: '@God', status: null })).toBe('Reddit — @god')
    expect(title({ site: 'Reddit', handle: 'god', url: siteUrl(1), status: null })).toBe('Reddit — @god')
    expect(title({ site: '', handle: 'god', url: siteUrl(1), status: null })).toBe('@god')
    expect(title({ site: 'Reddit', url: siteUrl(1), status: null })).toBe(siteUrl(1))
    expect(title({ site: 'Reddit', url: null, status: null, fallbackTitle: 'pas-une-url' })).toBe('pas-une-url')
    setLocale('en')
    const node = buildAccountNode({ site: 'Reddit', handle: 'god', url: siteUrl(1), bio: 'Hi', status: 'doubtful' }, 'module:x', 'bob', 1, at)
    expect(node.fields.map((f) => [f.label, f.value])).toEqual([
      ['Platform', 'Reddit'],
      ['Username', 'god'],
      ['Link', siteUrl(1)],
      ['Bio', 'Hi'],
      ['Status', 'To check']
    ])
  })
})

// ——— D7 : aucun pourcentage ———

describe('D7 : aucun champ « Confiance » sur une fiche créée', () => {
  it('buildFindingNode et buildAccountNode, toutes langues, tous verdicts', () => {
    const statuses: Array<ModuleResultStatus | null> = [null, 'confirmed', 'doubtful', 'unchecked']
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      for (const status of statuses) {
        const nodes = [
          buildFindingNode('domain_name', 'example.org', 'module:x', siteUrl(1), 'bob', 1, { x: 0, y: 0 }, status),
          buildAccountNode({ site: 'S', handle: 'god', url: siteUrl(1), status }, 'module:x', 'bob', 1, { x: 0, y: 0 })
        ]
        for (const node of nodes) {
          const labels = node.fields.map((f) => f.label)
          expect(labels.some((l) => allTranslations('modules.field.confidence').includes(l)), `${locale} ${status}`).toBe(false)
          expect(labels.some((l) => allTranslations('modules.field.verification').includes(l))).toBe(false)
          expect(labels.filter((l) => allTranslations('modules.field.state').includes(l))).toHaveLength(status === null ? 0 : 1)
          expect(node.fields.some((f) => /%/.test(f.value))).toBe(false)
        }
      }
    }
  })
})

// ——— D5 : hauteur estimée de la fiche de résultats ———

describe('D5 : resultsCardHeight', () => {
  const rows = (count: number, extra: (i: number) => Partial<ModuleResultItem> = () => ({})): ModuleResultItem[] =>
    Array.from({ length: count }, (_, i) => item(`r${i}`, { title: siteUrl(i), ...extra(i) }))

  it('chaque partie ajoute sa hauteur ; le cas de la maquette vaut 363 px', () => {
    const base = resultsCardHeight(list(rows(2)))
    // 56 + 16 + 26 + 52 + 24 + 14 + 18 × 2
    expect(base).toBe(224)
    expect(resultsCardHeight(list(rows(2, () => ({ avatarHash: HASH_A }))))).toBe(base + 44)
    expect(resultsCardHeight(list(rows(2, () => ({ status: 'unchecked' }))))).toBe(base + 36)
    // Aperçu : trois lignes au plus, puis « + N autres ».
    expect(resultsCardHeight(list(rows(3)))).toBe(base + 18)
    expect(resultsCardHeight(list(rows(9)))).toBe(base + 18 + 18)
    // Catégories : 19 px par barre, 5 barres au plus (au lieu de l'aperçu des lignes).
    expect(resultsCardHeight(list(rows(2, () => ({ category: 'social' }))))).toBe(174 + 14 + 19)
    const mockup = rows(78, (i) => ({ avatarHash: HASH_A, status: i % 3 === 0 ? 'confirmed' : 'unchecked', category: CATEGORIES[i % 6] }))
    expect(resultsCardHeight(list(mockup))).toBe(363)
  })

  it('jamais moins que l’ancienne hauteur fixe ; l’estimation d’une fiche de résultats la suit', () => {
    expect(resultsCardHeight(list([]))).toBe(RESULTS_CARD_HEIGHT)
    expect(resultsCardHeight(list(rows(1)))).toBeGreaterThanOrEqual(RESULTS_CARD_HEIGHT)
    const tall = list(rows(78, (i) => ({ avatarHash: HASH_A, status: 'confirmed', category: CATEGORIES[i % 6] })))
    const card = makeResultsCard({ x: 0, y: 0 }, SLUG, tall, 'bob')
    expect(estimateEntityCardHeight(card)).toBe(363)
  })
})

describe('placement : largeur propre des nœuds créés', () => {
  it('(13) des fiches de 340 px posées ensemble ne se chevauchent pas', () => {
    const seed = seedNode()
    const cards = Array.from({ length: 6 }, (_, i) =>
      makeResultsCard({ x: 0, y: 0 }, SLUG, list([item(`a${i}`)]), 'bob')
    )
    expect(cards.every((c) => c.width === RESULTS_CARD_WIDTH)).toBe(true)
    placeCreated(seed, cards, [seed])
    const overlap = (a: BoardNodeData, b: BoardNodeData): boolean =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + estimateEntityCardHeight(b) && b.y < a.y + estimateEntityCardHeight(a)
    for (const a of cards) {
      expect(overlap(a, seed)).toBe(false)
      for (const b of cards) if (a !== b) expect(overlap(a, b)).toBe(false)
    }
  })
})

// ——— Maigret : nom complet → nom affiché (décisions 2 et 4) ———

describe('Maigret sur le tableau', () => {
  const entry = addonById('maigret')!
  const text = readFileSync(join(__dirname, 'fixtures', 'addons', 'maigret', 'report_torvalds_simple.json'), 'utf8')
  const ctx = { target: 'torvalds', kind: 'username' as const, slug: entry.slug, version: entry.version, maxFindings: entry.maxFindings }

  it('aucune fiche « personne » ; le nom remplit la ligne ; un nom égal au pseudo est écarté ; aucun badge', () => {
    const parsed = runAddonParser(entry, { files: [{ name: 'report_torvalds_simple.json', text }], stdout: '', stderr: '', exitCode: 0 }, ctx)
    const report = buildAddonReport(entry, { runId: 'r', target: 'torvalds', kind: 'username', durationS: 1, exitOk: true, fetchedAt: '', result: parsed })!
    const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'torvalds' }, 'alice')
    const plan = planModuleRun(seed, report, [seed], 'bob', { moduleNames: { addon_maigret: 'Maigret' } })
    expect([...plan.nodes, ...plan.cardNodes].some((n) => n.entityType === 'person')).toBe(false)
    const rows = plan.cardNodes.find((n) => n.results?.type === 'account_profile')!.results!.items
    const bySite = new Map(rows.map((row) => [row.site, row]))
    expect(bySite.get('Threads')?.displayName).toBe('Marco Migozzi')
    expect(bySite.get('DailyMotion')).toMatchObject({ displayName: 'RCL', bio: 'linux env' })
    expect(bySite.get('GitHub')).toMatchObject({ displayName: 'Linus Torvalds', imageUrl: 'https://avatars.githubusercontent.com/u/1024025?v=4' })
    // Twitter : « torvalds » redit le pseudo → pas de nom affiché.
    expect(Object.hasOwn(bySite.get('Twitter')!, 'displayName')).toBe(false)
    expect(rows.every((row) => row.status === undefined && row.handle === 'torvalds')).toBe(true)
  })
})
