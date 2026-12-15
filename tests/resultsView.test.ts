/**
 * v2.0 (résultats soignés) — logique pure de la fenêtre de résultats et du corps de la
 * fiche : état « Confirmé / À vérifier » (douteux et non vérifié réunis, aucune
 * confiance affichée), filtres d'état et de catégorie, trois tris (Catégorie / Site /
 * État, la confiance ne fait que départager), tri par défaut, synthèse (photos, noms),
 * modèle d'une ligne (initiales, teinte, lien lisible), sélection, format mémorisé.
 */
import { describe, expect, it, vi } from 'vitest'

// Stockage local en mémoire AVANT l'import du store (voir tests/linkPresets.test.ts) :
// sans lui, `persist` se désactive et n'expose ni `merge` ni `migrate`.
vi.hoisted(() => {
  const g = globalThis as { window?: { localStorage?: unknown } }
  if (typeof g.window?.localStorage === 'object') return
  const data = new Map<string, string>()
  g.window = g.window ?? {}
  g.window.localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    }
  }
})
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { promotedNodeId, sanitizeResultList } from '@/lib/resultListModel'
import {
  allShownSelected,
  availableSorts,
  defaultSort,
  hiddenSelectionCount,
  hueOf,
  initialsOf,
  linkTextOf,
  RESULT_HUES,
  RESULT_STATE_FILTERS,
  resultCardModel,
  resultsCardSummary,
  resultsSortOf,
  resultsView,
  reuseCardModels,
  selectableIds,
  siteLetterOf,
  stateFilterOf,
  summaryWithoutStamp,
  synthesis,
  listHasPreview,
  toggleAllShown,
  type ResultsViewOptions
} from '@/lib/resultsView'
import { setLocale } from '@/i18n'
import { DEFAULT_RESULTS_VIEW, sanitizeResultsViewMode, useSettings } from '@/store/settings'

type Extra = Partial<Pick<ModuleResultItem, 'category' | 'displayName' | 'bio' | 'handle' | 'avatarHash' | 'type'>>

function item(id: string, site: string, status?: ModuleResultStatus, confidence: number | null = 50, extra: Extra = {}): ModuleResultItem {
  const url = `https://${site.toLowerCase().replace(/\s+/g, '')}.example/alice`
  return { id, type: 'account_profile', title: url, site, url, confidence, ...(status ? { status } : {}), ...extra }
}

function listOf(items: ModuleResultItem[]): ModuleResultList {
  return {
    v: 1,
    slug: 'username_sites',
    tool: 'Recherche de pseudo multi-sites',
    seedId: 'seed',
    type: 'account_profile',
    autoTitle: '',
    items,
    truncated: 0,
    dropped: 0,
    partial: false,
    updatedAt: 0
  }
}

/** Ordre de l'outil : douteux, non vérifié, confirmé, (sans verdict), confirmé, douteux. */
const MIXED = listOf([
  item('d1', 'Delta', 'doubtful', 10),
  item('u1', 'Uniform', 'unchecked', 50),
  item('c1', 'Charlie', 'confirmed', 80),
  item('n1', 'November'),
  item('c2', 'Alpha', 'confirmed', 80),
  item('d2', 'Bravo', 'doubtful', 10)
])

/** Liste « username_sites » : catégories, aperçus, états. */
const SITES = listOf([
  item('gh', 'GitHub', 'confirmed', 70, { category: 'tech', displayName: 'Alex Martin', avatarHash: 'h-alex-0000000001' }),
  item('rd', 'Reddit', 'unchecked', 45, { category: 'social' }),
  item('md', 'Mastodon', 'confirmed', 70, { category: 'social', displayName: 'Le Grand Architecte', avatarHash: 'h-arch-0000000002' }),
  item('hf', 'Hugging Face', 'confirmed', 55, { category: 'tech', displayName: 'alex martin', avatarHash: 'h-alex-0000000001' }),
  item('tw', 'Twitch', 'unchecked', 45, { category: 'gaming', displayName: 'GodPlays' }),
  item('pb', 'Pastebin', 'confirmed', 70, { category: 'tech' })
])

const ALL: ResultsViewOptions = { query: '', sort: 'state', hideOnBoard: false, state: 'all' }
const ids = (rows: Array<{ item: { id: string } }>): string[] => rows.map((row) => row.item.id)
/** Fiche du tableau portant déjà la ligne `id` (id dérivé de la ligne). */
function promoted(id: string): BoardNodeData {
  return { ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a'), id: promotedNodeId(id) }
}

describe('Fenêtre de résultats — état « Confirmé » / « À vérifier »', () => {
  it('« À vérifier » réunit douteux et non vérifié ; une ligne sans verdict n’a pas de badge', () => {
    const view = resultsView(MIXED, [], ALL)
    expect(view.counts).toEqual({ confirmed: 2, toCheck: 3, none: 1 })
    expect(view.matching).toBe(6)
    expect(view.filterable).toBe(true)
    expect(view.rows.find((row) => row.item.id === 'd1')?.badge).toBe('toCheck')
    expect(view.rows.find((row) => row.item.id === 'u1')?.badge).toBe('toCheck')
    expect(view.rows.find((row) => row.item.id === 'n1')?.badge).toBeNull()
    expect(RESULT_STATE_FILTERS).toEqual(['all', 'confirmed', 'toCheck'])
  })

  it('filtre d’état : une ligne sans verdict n’apparaît que sous « Tous » ; les compteurs ne dépendent pas du filtre', () => {
    expect(ids(resultsView(MIXED, [], { ...ALL, state: 'confirmed' }).rows)).toEqual(['c2', 'c1'])
    const toCheck = resultsView(MIXED, [], { ...ALL, state: 'toCheck' })
    expect(ids(toCheck.rows).sort()).toEqual(['d1', 'd2', 'u1'])
    expect(toCheck.counts).toEqual({ confirmed: 2, toCheck: 3, none: 1 })
    expect(toCheck.state).toBe('toCheck')
    expect(ids(resultsView(MIXED, [], ALL).rows)).toContain('n1')
  })

  it('liste sans verdict : pas filtrable, un filtre resté d’une autre liste n’est pas appliqué', () => {
    const old = listOf([item('a', 'Zulu'), item('b', 'Alpha'), item('c', 'Mike')])
    const view = resultsView(old, [], { ...ALL, state: 'confirmed' })
    expect(view.filterable).toBe(false)
    expect(view.state).toBe('all')
    expect(view.counts).toEqual({ confirmed: 0, toCheck: 0, none: 3 })
    expect(view.rows).toHaveLength(3)
    expect(view.rows.every((row) => row.badge === null)).toBe(true)
  })

  it('une liste écrite avant la fonction, relue du document, s’affiche (verdict inconnu = aucun badge)', () => {
    const stored = {
      v: 1,
      slug: 'addon_sherlock',
      tool: 'Sherlock',
      seedId: 'seed',
      type: 'account_profile',
      items: [
        { id: 'a', type: 'account_profile', title: 'https://one.example/a', site: 'One', url: 'https://one.example/a', confidence: 50 },
        { id: 'b', type: 'account_profile', title: 'https://two.example/a', site: 'Two', url: '', confidence: null, status: 'inconnu' }
      ]
    }
    const view = resultsView(sanitizeResultList(stored)!, [], ALL)
    expect(view.rows.map((row) => row.badge)).toEqual([null, null])
    expect(view.filterable).toBe(false)
  })

  it('valeurs de contrôle : anciens verdicts → « à vérifier », inconnu → « all »', () => {
    expect(stateFilterOf('confirmed')).toBe('confirmed')
    expect(stateFilterOf('toCheck')).toBe('toCheck')
    expect(stateFilterOf('doubtful')).toBe('toCheck')
    expect(stateFilterOf('unchecked')).toBe('toCheck')
    expect(stateFilterOf('nope')).toBe('all')
    expect(stateFilterOf(undefined)).toBe('all')
    expect(ids(resultsView(MIXED, [], { query: '', sort: 'tool', hideOnBoard: false, state: stateFilterOf('doubtful') }).rows)).toEqual(['d1', 'u1', 'd2'])
    // Valeur reçue d'ailleurs (réglage ancien, pair) : relue, jamais appliquée telle quelle.
    expect(ids(resultsView(MIXED, [], { ...ALL, state: 'nope' as never }).rows)).toHaveLength(6)
  })
})

describe('Fenêtre de résultats — catégories', () => {
  it('les compteurs des puces suivent la recherche et le filtre d’état, pas le filtre de catégorie', () => {
    const all = resultsView(SITES, [], { ...ALL, sort: 'category' })
    setLocale('fr')
    expect(all.categories.map((c) => [c.key, c.count])).toEqual([
      ['tech', 3],
      ['social', 2],
      ['gaming', 1]
    ])
    expect(all.categoryTotal).toBe(6)
    // Filtre d'état « à vérifier » : seules Reddit et Twitch restent ; l'ordre des puces ne bouge pas.
    const toCheck = resultsView(SITES, [], { ...ALL, state: 'toCheck' })
    expect(toCheck.categories.map((c) => [c.key, c.count])).toEqual([
      ['tech', 0],
      ['social', 1],
      ['gaming', 1]
    ])
    expect(toCheck.categoryTotal).toBe(2)
    // Recherche « alex » : GitHub et Hugging Face (nom affiché).
    const searched = resultsView(SITES, [], { ...ALL, query: 'alex' })
    expect(searched.categories.find((c) => c.key === 'tech')?.count).toBe(2)
    expect(searched.categories.find((c) => c.key === 'social')?.count).toBe(0)
    // Le filtre de catégorie ne change pas les compteurs.
    const tech = resultsView(SITES, [], { ...ALL, category: 'tech' })
    expect(ids(tech.rows).sort()).toEqual(['gh', 'hf', 'pb'])
    expect(tech.category).toBe('tech')
    expect(tech.categories.find((c) => c.key === 'social')?.count).toBe(2)
  })

  it('libellés traduits ; les lignes sans catégorie forment « Autre » dès qu’une catégorie existe', () => {
    setLocale('fr')
    const list = listOf([...SITES.items, item('zz', 'Zeta', 'confirmed', 70)])
    const view = resultsView(list, [], ALL)
    expect(view.categories.map((c) => c.label)).toEqual(['Tech', 'Réseaux sociaux', 'Autre', 'Jeux'])
    expect(ids(resultsView(list, [], { ...ALL, category: 'other' }).rows)).toEqual(['zz'])
    setLocale('en')
    expect(resultsView(list, [], ALL).categories[1].label).toBe('Social networks')
    setLocale('fr')
  })

  it('moins de deux catégories : pas de puces, et un filtre de catégorie n’est pas appliqué', () => {
    const single = listOf(SITES.items.map((i) => ({ ...i, category: 'tech' })))
    const view = resultsView(single, [], { ...ALL, category: 'tech' })
    expect(view.categories).toEqual([])
    expect(view.category).toBe('')
    expect(resultsView(MIXED, [], { ...ALL, category: 'other' }).rows).toHaveLength(6)
    // Catégorie inconnue de la liste : ignorée.
    expect(resultsView(SITES, [], { ...ALL, category: 'music' }).rows).toHaveLength(6)
  })
})

describe('Fenêtre de résultats — tris', () => {
  it('« État » : confirmés, puis à vérifier (non vérifié avant douteux), puis sans badge ; confiance décroissante, puis site', () => {
    const list = listOf([
      item('n1', 'Nemo'),
      item('d1', 'Delta', 'doubtful', 30),
      item('u2', 'Zulu', 'unchecked', 45),
      item('c1', 'Mike', 'confirmed', 55),
      item('u1', 'Alpha', 'unchecked', 45),
      item('c2', 'Kilo', 'confirmed', 70),
      item('c3', 'Bravo', 'confirmed', 55)
    ])
    // c2 (70) avant c3 / c1 (55, site A→Z : Bravo, Mike) ; u1 / u2 (45, Alpha avant Zulu) ; douteux ; sans badge.
    expect(ids(resultsView(list, [], ALL).rows)).toEqual(['c2', 'c3', 'c1', 'u1', 'u2', 'd1', 'n1'])
  })

  it('« Site » : ordre alphabétique (casse ignorée, nombres compris)', () => {
    const list = listOf([item('a', 'site10'), item('b', 'Site2'), item('c', 'alpha'), item('d', 'Beta')])
    expect(ids(resultsView(list, [], { ...ALL, sort: 'site' }).rows)).toEqual(['c', 'd', 'b', 'a'])
  })

  it('« Catégorie » : catégorie la plus fournie d’abord, puis libellé, puis ordre par état dans la catégorie', () => {
    setLocale('fr')
    const view = resultsView(SITES, [], { ...ALL, sort: 'category' })
    // Tech (3) : GitHub 70, Pastebin 70 (site), Hugging Face 55 ; Réseaux sociaux (2) : Mastodon (confirmé), Reddit ; Jeux (1).
    expect(ids(view.rows)).toEqual(['gh', 'pb', 'hf', 'md', 'rd', 'tw'])
    // À nombre égal, le libellé départage.
    const tie = listOf([item('m', 'M', 'confirmed', 50, { category: 'music' }), item('a', 'A', 'confirmed', 50, { category: 'art' })])
    expect(ids(resultsView(tie, [], { ...ALL, sort: 'category' }).rows)).toEqual(['a', 'm'])
  })

  it('« tool » (non proposé) garde l’ordre de l’outil', () => {
    expect(ids(resultsView(MIXED, [], { ...ALL, sort: 'tool' }).rows)).toEqual(['d1', 'u1', 'c1', 'n1', 'c2', 'd2'])
  })

  it('tri par défaut : Catégorie s’il y a des catégories, sinon État s’il y a des badges, sinon Site', () => {
    expect(defaultSort(SITES)).toBe('category')
    expect(defaultSort(MIXED)).toBe('state')
    expect(defaultSort(listOf([item('a', 'A'), item('b', 'B')]))).toBe('site')
    expect(availableSorts(SITES)).toEqual(['category', 'site', 'state'])
    expect(availableSorts(MIXED)).toEqual(['site', 'state'])
    expect(availableSorts(listOf([item('a', 'A')]))).toEqual(['site'])
  })

  it('valeurs anciennes ou inconnues → tri par défaut de la liste ; un tri sans données n’est pas gardé', () => {
    for (const legacy of ['tool', 'name', 'confidence', 'status', '__proto__', undefined, 42]) {
      expect(resultsSortOf(legacy, SITES)).toBe('category')
      expect(resultsSortOf(legacy, MIXED)).toBe('state')
    }
    expect(resultsSortOf('site', SITES)).toBe('site')
    expect(resultsSortOf('category', MIXED)).toBe('state')
    expect(resultsSortOf('state', SITES)).toBe('state')
  })
})

describe('Fenêtre de résultats — en-tête, synthèse, résumé de la fiche', () => {
  it('résumé du module sans son horodatage UTC', () => {
    expect(summaryWithoutStamp('2026-11-22 11:18 UTC — 140 sites vérifiés sur 151 · 11 sans réponse claire')).toBe(
      '140 sites vérifiés sur 151 · 11 sans réponse claire'
    )
    expect(summaryWithoutStamp('Résumé sans date')).toBe('Résumé sans date')
    expect(summaryWithoutStamp(undefined)).toBe('')
  })

  it('synthèse : photos distinctes dans l’ordre des lignes, noms distincts (casse ignorée) du plus fréquent au plus rare', () => {
    const syn = synthesis(SITES)
    expect(syn.photos.map((p) => p.hash)).toEqual(['h-alex-0000000001', 'h-arch-0000000002'])
    expect(syn.photos[0]).toMatchObject({ site: 'GitHub', initials: 'AM' })
    expect(syn.names).toEqual([
      { name: 'Alex Martin', count: 2 },
      { name: 'Le Grand Architecte', count: 1 },
      { name: 'GodPlays', count: 1 }
    ])
    expect(synthesis(MIXED)).toEqual({ photos: [], names: [] })
  })

  it('aperçu présent dans la liste : nom, présentation, photo ou adresse de photo ; aucun pour Sherlock ou une liste ancienne', () => {
    expect(listHasPreview(SITES)).toBe(true)
    expect(listHasPreview(MIXED)).toBe(false)
    expect(listHasPreview(listOf([item('a', 'A', 'confirmed', 50, { bio: 'x' })]))).toBe(true)
    expect(listHasPreview(listOf([{ ...item('a', 'A'), imageUrl: 'https://cdn.example.org/a.png' }]))).toBe(true)
    expect(listHasPreview(listOf([{ ...item('a', 'A'), bannerHash: 'h-banner-000000001' }]))).toBe(true)
    expect(listHasPreview(listOf([item('a', 'A', 'confirmed', 50, { handle: 'god', category: 'tech' })]))).toBe(false)
  })

  it('résumé de la fiche : photos, compteurs d’état, catégories (avec « Autre »)', () => {
    setLocale('fr')
    const list = listOf([...SITES.items, item('zz', 'Zeta', 'doubtful', 30)])
    const summary = resultsCardSummary(list)
    expect(summary.photos).toHaveLength(2)
    expect(summary.confirmed).toBe(4)
    expect(summary.toCheck).toBe(3)
    expect(summary.categories.map((c) => [c.label, c.count])).toEqual([
      ['Tech', 3],
      ['Réseaux sociaux', 2],
      ['Autre', 1],
      ['Jeux', 1]
    ])
    expect(resultsCardSummary(MIXED).categories).toEqual([])
  })
})

describe('Fenêtre de résultats — modèle d’une ligne', () => {
  it('compte avec aperçu : site, lettre, teinte, catégorie traduite, badge, nom, pseudo, initiales, photo, lien lisible', () => {
    setLocale('fr')
    const list = listOf([
      item('gh', 'GitHub', 'confirmed', 70, {
        category: 'social',
        displayName: 'Alex Martin',
        handle: 'god',
        bio: 'Développeur',
        avatarHash: 'h-alex-0000000001'
      })
    ])
    const [model] = resultsView(list, [promoted('gh')], ALL).rows.map((row) => resultCardModel(row))
    expect(model).toMatchObject({
      id: 'gh',
      kind: 'account',
      site: 'GitHub',
      siteLetter: 'G',
      category: 'social',
      categoryLabel: 'Réseaux sociaux',
      badge: 'confirmed',
      displayName: 'Alex Martin',
      handle: 'god',
      bio: 'Développeur',
      initials: 'AM',
      avatarHash: 'h-alex-0000000001',
      link: 'https://github.example/alice',
      linkText: 'github.example/alice',
      onBoardNodeId: promotedNodeId('gh')
    })
    expect(model.hue).toBe(hueOf('GitHub'))
    // Aucune confiance ni verdict brut dans ce qui est affiché : le badge seul.
    expect(model).not.toHaveProperty('confidence')
    expect(model).not.toHaveProperty('status')
  })

  it('sans aperçu ni catégorie, et type autre que compte', () => {
    const list = listOf([
      { id: 'a', type: 'domain_name', title: 'exemple.invalid', site: '', url: '', confidence: null, extras: [{ label: 'Source', value: 'X' }] },
      item('b', 'Reddit', 'unchecked')
    ])
    const [a, b] = resultsView(list, [], { ...ALL, sort: 'tool' }).rows.map((row) => resultCardModel(row))
    expect(a.kind).toBe('generic')
    expect(a.site).toBe('exemple.invalid')
    expect(a.link).toBeNull()
    expect(a.linkText).toBe('')
    expect(a.details).toEqual(['Source : X'])
    expect(b).toMatchObject({ kind: 'account', displayName: '', bio: '', avatarHash: null, category: '', categoryLabel: '', badge: 'toCheck' })
    expect(b.initials).toBe('R')
  })

  it('initiales : deux mots, majuscule intérieure, un seul mot, lettres accentuées, rien', () => {
    expect(initialsOf('Alex Martin')).toBe('AM')
    expect(initialsOf('Sam Rivière')).toBe('SR')
    expect(initialsOf('GodPlays')).toBe('GP')
    expect(initialsOf('god')).toBe('G')
    expect(initialsOf('Studio G.')).toBe('SG')
    expect(initialsOf('élodie   ')).toBe('É')
    expect(initialsOf('— ✦ —')).toBe('')
  })

  it('teinte : déterministe, insensible à la casse, dans 0..7 ; lettre de site ; lien sans schéma', () => {
    expect(hueOf('GitHub')).toBe(hueOf('github'))
    expect(hueOf('GitHub')).toBe(hueOf(' GitHub '))
    const hues = new Set(['GitHub', 'Reddit', 'Mastodon', 'Twitch', 'Steam', 'Behance', 'Docker Hub', 'Letterboxd'].map(hueOf))
    for (const hue of hues) expect(hue >= 0 && hue < RESULT_HUES).toBe(true)
    expect(hues.size).toBeGreaterThan(2)
    expect(siteLetterOf('hugging face')).toBe('H')
    expect(siteLetterOf('https://www.only-title.example/x')).toBe('O')
    expect(siteLetterOf('—')).toBe('?')
    expect(linkTextOf('https://github.com/god')).toBe('github.com/god')
    expect(linkTextOf('http://x.example/')).toBe('x.example')
    expect(linkTextOf(null)).toBe('')
  })

  it('modèles stables : une ligne inchangée garde son modèle, un aperçu ou une photo qui arrive en donne un neuf', () => {
    const models = (list: ModuleResultList): ReturnType<typeof resultCardModel>[] =>
      resultsView(list, [], ALL).rows.map((row) => resultCardModel(row))
    const first = reuseCardModels(new Map(), models(SITES))
    const changed = listOf(SITES.items.map((i) => (i.id === 'rd' ? { ...i, avatarHash: 'h-red-00000000003', displayName: 'Red' } : i)))
    const second = reuseCardModels(first.byId, models(changed))
    for (const model of second.models) {
      if (model.id === 'rd') expect(model).not.toBe(first.byId.get('rd'))
      else expect(model).toBe(first.byId.get(model.id))
    }
  })

  it('500 lignes : vue et modèles calculés rapidement, sans perte', () => {
    const statuses: ModuleResultStatus[] = ['doubtful', 'unchecked', 'confirmed']
    const cats = ['social', 'tech', 'gaming', 'hobby']
    const big = listOf(
      Array.from({ length: 500 }, (_, i) =>
        item(`i${i}`, `Site${i}`, statuses[i % 3], 40 + (i % 7), { category: cats[i % 4], displayName: `Nom ${i % 50}` })
      )
    )
    const start = performance.now()
    const view = resultsView(big, [], { ...ALL, sort: 'category' })
    const models = view.rows.map((row) => resultCardModel(row))
    const syn = synthesis(big)
    const elapsed = performance.now() - start
    expect(models).toHaveLength(500)
    expect(view.counts).toEqual({ confirmed: 166, toCheck: 334, none: 0 })
    expect(syn.names).toHaveLength(50)
    expect(new Set(models.map((model) => model.id)).size).toBe(500)
    // Borne très large (machine lente) : le calcul réel est de l'ordre de la milliseconde.
    expect(elapsed).toBeLessThan(500)
  })
})

describe('Fenêtre de résultats — sélection', () => {
  it('« tout sélectionner » ne coche que les lignes affichées', () => {
    const confirmed = resultsView(MIXED, [], { ...ALL, state: 'confirmed' })
    const shown = selectableIds(confirmed.rows)
    expect(shown).toEqual(['c2', 'c1'])
    const picked = toggleAllShown(new Set(), new Set(), shown)
    expect([...picked].sort()).toEqual(['c1', 'c2'])
    expect(allShownSelected(picked, shown)).toBe(true)
    expect(toggleAllShown(picked, picked, shown).size).toBe(0)
  })

  it('une ligne déjà sur le tableau n’est pas sélectionnable', () => {
    const view = resultsView(MIXED, [promoted('c1')], { ...ALL, state: 'confirmed' })
    expect(ids(view.rows)).toEqual(['c2', 'c1'])
    expect(selectableIds(view.rows)).toEqual(['c2'])
    expect(allShownSelected(new Set(), [])).toBe(false)
  })

  it('une sélection faite à la main puis masquée par un filtre est gardée ET comptée', () => {
    const manual = new Set(['d1'])
    const confirmed = resultsView(MIXED, [], { ...ALL, state: 'confirmed' })
    const picked = toggleAllShown(manual, manual, selectableIds(confirmed.rows))
    expect([...picked].sort()).toEqual(['c1', 'c2', 'd1'])
    expect(hiddenSelectionCount([...picked], confirmed.rows)).toBe(1)
    expect([...toggleAllShown(picked, picked, selectableIds(confirmed.rows))]).toEqual(['d1'])
    expect(hiddenSelectionCount([...picked], resultsView(MIXED, [], ALL).rows)).toBe(0)
    // Masquée par le filtre de catégorie aussi.
    const tech = resultsView(SITES, [], { ...ALL, category: 'tech' })
    expect(hiddenSelectionCount(['gh', 'rd'], tech.rows)).toBe(1)
  })
})

describe('Fenêtre de résultats — format mémorisé', () => {
  it('valeur inconnue ou absente → format par défaut', () => {
    expect(DEFAULT_RESULTS_VIEW).toBe('cards')
    expect(sanitizeResultsViewMode('list')).toBe('list')
    expect(sanitizeResultsViewMode('cards')).toBe('cards')
    expect(sanitizeResultsViewMode(undefined)).toBe(DEFAULT_RESULTS_VIEW)
    expect(sanitizeResultsViewMode('table')).toBe(DEFAULT_RESULTS_VIEW)
    expect(sanitizeResultsViewMode({ toString: () => 'list' })).toBe(DEFAULT_RESULTS_VIEW)
  })

  it('le choix est écrit dans les réglages persistés et relu', () => {
    useSettings.getState().setResultsView('list')
    expect(useSettings.getState().resultsView).toBe('list')
    const raw = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage.getItem('cosint:settings')
    expect(JSON.parse(raw!).state.resultsView).toBe('list')
    useSettings.getState().setResultsView('grid' as never)
    expect(useSettings.getState().resultsView).toBe(DEFAULT_RESULTS_VIEW)
  })

  it('réglages antérieurs (sans la clé) ou corrompus : chargés avec le format par défaut', () => {
    const { merge, migrate } = useSettings.persist.getOptions()
    const current = useSettings.getState()
    expect(merge!({ theme: 'light' }, current).resultsView).toBe(DEFAULT_RESULTS_VIEW)
    expect(merge!({ resultsView: 'list' }, current).resultsView).toBe('list')
    expect(merge!({ resultsView: 42 }, current).resultsView).toBe(DEFAULT_RESULTS_VIEW)
    expect(merge!(undefined, current).resultsView).toBe(DEFAULT_RESULTS_VIEW)
    const migrated = migrate!({ theme: 'dark' }, 9) as { resultsView: string; theme: string }
    expect(migrated.resultsView).toBe(DEFAULT_RESULTS_VIEW)
    expect(migrated.theme).toBe('dark')
    expect((migrate!({ resultsView: 'list' }, 10) as { resultsView: string }).resultsView).toBe('list')
  })
})
