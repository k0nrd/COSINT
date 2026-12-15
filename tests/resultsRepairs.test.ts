/**
 * v2.0 — correctifs de la revue adverse (contre-vérification + fenêtre de résultats) :
 *  - une relance contre-vérifiée met à jour le champ « État » (ou l'ancien « Vérification »)
 *    des fiches DÉJÀ sur le tableau (créées par le même module), jamais celles de
 *    l'utilisateur ; v2.0 : seul un changement de BADGE réécrit, aucun pourcentage ;
 *  - « Sortir la sélection » suit l'ordre AFFICHÉ, et les lignes non sorties (plafond)
 *    restent sélectionnées ;
 *  - message d'une vue vide (recherche ou filtre), modèles d'affichage stables d'un rendu
 *    à l'autre, sélection d'un visiteur, ponctuation des infobulles, feuille de style.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardNodeData, ModuleResultItem, ModuleResultList, ModuleResultStatus } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { verdictFieldUpdates } from '@/lib/moduleResults'
import { promotedNodeId, RESULT_PROMOTE_MAX_NODES } from '@/lib/resultListModel'
import { planModuleRun, promoteResultItems } from '@/lib/resultLists'
import {
  activeSelection,
  emptyViewReason,
  orderedSelection,
  RESULTS_DEFAULT_SORT,
  resultCardModel,
  resultsView,
  reuseCardModels,
  type ResultsViewOptions
} from '@/lib/resultsView'
import { setLocale } from '@/i18n'

const NAMES = { addon_sherlock: 'Sherlock' }
const url = (i: number): string => `https://site${i}.example/alice`

function profile(i: number, verification?: ModuleResultStatus, confidence = 0.5): ModuleFinding {
  return {
    site: `Site${i}`,
    url: url(i),
    field: 'profile_url',
    value: url(i),
    confidence,
    source: 'addon_sherlock@0.16.2',
    fetchedAt: '2026-11-17T10:00:00Z',
    ...(verification ? { verification } : {})
  }
}

function report(findings: ModuleFinding[]): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [{ slug: 'addon_sherlock', version: '0.16.2', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }]
  }
}

const seed = (): BoardNodeData => makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'alice')
const fieldOf = (node: BoardNodeData, label: string): string | undefined => node.fields.find((f) => f.label === label)?.value
const plan = (s: BoardNodeData, findings: ModuleFinding[], existing: BoardNodeData[]): ReturnType<typeof planModuleRun> =>
  planModuleRun(s, report(findings), existing, 'bob', { moduleNames: NAMES })

function item(id: string, site: string, status?: ModuleResultStatus, confidence: number | null = 50): ModuleResultItem {
  const link = `https://${site.toLowerCase()}.example/alice`
  return { id, type: 'account_profile', title: link, site, url: link, confidence, ...(status ? { status } : {}) }
}

function listOf(items: ModuleResultItem[], seedId = 'seed'): ModuleResultList {
  return {
    v: 1, slug: 'addon_sherlock', tool: 'Sherlock', seedId, type: 'account_profile', autoTitle: '',
    items, truncated: 0, dropped: 0, partial: false, updatedAt: 0
  }
}

function cardOf(list: ModuleResultList): BoardNodeData {
  const card = makeEntityNode({ entityType: 'generic_other', x: 0, y: 0, title: 'x', fields: [] }, 'bob')
  card.results = list
  return card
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
const ALL: ResultsViewOptions = { query: '', sort: RESULTS_DEFAULT_SORT, hideOnBoard: false, state: 'all' }
const promoted = (id: string): BoardNodeData => ({
  ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a'),
  id: promotedNodeId(id)
})

beforeEach(() => {
  setLocale('fr')
})

describe('relance : les fiches déjà sur le tableau suivent le verdict', () => {
  it('fiches « À vérifier », relance contre-vérifiée : « Confirmé » sur le même champ « État » (aucun pourcentage)', () => {
    const s = seed()
    const first = plan(s, [1, 2, 3, 4].map((i) => profile(i, 'unchecked')), [s])
    expect(first.nodes.map((n) => fieldOf(n, 'État'))).toEqual(['À vérifier', 'À vérifier', 'À vérifier', 'À vérifier'])
    expect(first.nodes.every((n) => fieldOf(n, 'Confiance') === undefined && fieldOf(n, 'Vérification') === undefined)).toBe(true)
    expect(first.verdictUpdates).toEqual([])
    const board = [s, ...first.nodes]
    const second = plan(s, [1, 2, 3, 4].map((i) => profile(i, 'confirmed', 0.8)), board)
    expect(second.nodes).toEqual([])
    expect(second.verdictUpdates.map((u) => [u.nodeId, u.status])).toEqual(first.nodes.map((n) => [n.id, 'confirmed']))
    for (const [i, update] of second.verdictUpdates.entries()) {
      const node = first.nodes[i]
      // Champ existant réécrit (jamais un second champ « État ») ; aucun champ « Confiance ».
      expect(update.fields).toEqual([{ fieldId: node.fields.find((f) => f.label === 'État')!.id, label: 'État', value: 'Confirmé' }])
    }
  })

  it('fiche « Confirmé », relance qui trouve le site douteux : la fiche dit « À vérifier », la ligne va dans une liste', () => {
    const s = seed()
    const first = plan(s, [profile(1, 'confirmed', 0.8), profile(2, 'confirmed', 0.8)], [s])
    const second = plan(s, [profile(1, 'doubtful', 0.1), profile(2, 'confirmed', 0.8)], [s, ...first.nodes])
    expect(second.verdictUpdates).toHaveLength(1)
    expect(second.verdictUpdates[0]).toMatchObject({ nodeId: first.nodes[0].id, status: 'doubtful' })
    expect(second.verdictUpdates[0].fields.map((f) => [f.label, f.value])).toEqual([['État', 'À vérifier']])
    // Aucune seconde fiche : la ligne douteuse est rangée dans une liste, « sur le tableau ».
    expect(second.nodes).toEqual([])
    expect(second.cardNodes[0].results!.items.map((i) => [i.title, i.status])).toEqual([[url(1), 'doubtful']])
  })

  it('relance SANS verdict (réglage coupé, annulée, site injoignable) : la fiche garde ce qu’elle dit', () => {
    const s = seed()
    const first = plan(s, [profile(1, 'confirmed', 0.8), profile(2, 'doubtful', 0.1), profile(3, 'confirmed', 0.8)], [s])
    const board = [s, ...first.nodes, ...first.cardNodes]
    expect(plan(s, [1, 2, 3].map((i) => profile(i, 'unchecked')), board).verdictUpdates).toEqual([])
    expect(plan(s, [1, 2, 3].map((i) => profile(i)), board).verdictUpdates).toEqual([])
    // Même verdict qu'avant : rien à écrire non plus.
    expect(plan(s, [profile(1, 'confirmed', 0.8), profile(3, 'confirmed', 0.8)], board).verdictUpdates).toEqual([])
  })

  it('une fiche de l’utilisateur (sans l’étiquette du module) n’est jamais modifiée', () => {
    const s = seed()
    const mine = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: url(1) }, 'alice')
    const other = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: url(2), tags: ['module:addon_maigret'] }, 'alice')
    const out = plan(s, [profile(1, 'doubtful', 0.1), profile(2, 'confirmed', 0.8)], [s, mine, other])
    expect(out.verdictUpdates).toEqual([])
  })

  it('fiche créée avant la contre-vérification (aucun champ d’état) : le champ « État » est ajouté', () => {
    const s = seed()
    const first = plan(s, [profile(1)], [s])
    expect(fieldOf(first.nodes[0], 'État')).toBeUndefined()
    const second = plan(s, [profile(1, 'confirmed', 0.8)], [s, ...first.nodes])
    expect(second.verdictUpdates[0].fields).toEqual([{ fieldId: null, label: 'État', value: 'Confirmé' }])
  })

  it('fiche écrite par un pair en anglais : champ reconnu, ni doublon, ni réécriture d’un verdict identique', () => {
    const s = seed()
    setLocale('en')
    const first = plan(s, [profile(1, 'confirmed', 0.8)], [s])
    expect(fieldOf(first.nodes[0], 'Status')).toBe('Confirmed')
    setLocale('fr')
    // Même verdict, autre langue : rien à écrire (« Confirmed » dit déjà « Confirmé »).
    expect(plan(s, [profile(1, 'confirmed', 0.8)], [s, ...first.nodes]).verdictUpdates).toEqual([])
    const changed = plan(s, [profile(1, 'doubtful', 0.1)], [s, ...first.nodes]).verdictUpdates
    expect(changed).toHaveLength(1)
    expect(changed[0].fields).toEqual([
      { fieldId: first.nodes[0].fields.find((f) => f.label === 'Status')!.id, label: 'Status', value: 'À vérifier' }
    ])
  })

  it('ligne sortie d’une liste puis relancée : la fiche sortie reçoit le nouveau verdict', () => {
    const s = seed()
    const list = listOf([item('a', 'Site1', 'unchecked', 50)], s.id)
    list.items[0] = { ...list.items[0], title: url(1), url: url(1) }
    const card = cardOf(list)
    const out = promoteResultItems(card, ['a'], [s, card], [], 'bob')
    expect(fieldOf(out.nodes[0], 'État')).toBe('À vérifier')
    const rerun = plan(s, [profile(1, 'confirmed', 0.8)], [s, card, ...out.nodes])
    expect(rerun.verdictUpdates.map((u) => [u.nodeId, u.status])).toEqual([[promotedNodeId('a'), 'confirmed']])
  })

  it('verdictFieldUpdates : seul un champ TEXTE portant le libellé est repris ; sinon un champ « État » est ajouté', () => {
    const node = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a')
    node.fields = [{ id: 'u', label: 'Vérification', kind: 'url', value: 'https://x.example/', updatedBy: 'a', updatedAt: 0 }]
    expect(verdictFieldUpdates(node, 'confirmed')).toEqual([{ fieldId: null, label: 'État', value: 'Confirmé' }])
  })

  it('verdictFieldUpdates sur une ANCIENNE fiche « Vérification » : seul un changement de badge réécrit, libellé gardé', () => {
    const node = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a')
    const old = (value: string, label = 'Vérification'): void => {
      node.fields = [
        { id: 'c', label: 'Confiance', kind: 'text', value: '50 %', updatedBy: 'a', updatedAt: 0 },
        { id: 'v', label, kind: 'text', value, updatedBy: 'a', updatedAt: 0 }
      ]
    }
    // « Non vérifié » et « Douteux » disent déjà « À vérifier » : rien à écrire.
    old('Non vérifié')
    expect(verdictFieldUpdates(node, 'doubtful')).toEqual([])
    old('Douteux')
    expect(verdictFieldUpdates(node, 'doubtful')).toEqual([])
    old('Doubtful', 'Verification')
    expect(verdictFieldUpdates(node, 'doubtful')).toEqual([])
    // « Douteux » puis confirmé : la valeur devient « Confirmé », le libellé reste « Vérification ».
    old('Douteux')
    expect(verdictFieldUpdates(node, 'confirmed')).toEqual([{ fieldId: 'v', label: 'Vérification', value: 'Confirmé' }])
    old('Confirmé')
    expect(verdictFieldUpdates(node, 'confirmed')).toEqual([])
    // L'ancien champ « Confiance » n'est jamais touché ni recréé.
    expect(verdictFieldUpdates(node, 'doubtful').some((f) => f.label === 'Confiance')).toBe(false)
    // Un verdict sans badge (aucun) ne planifie rien.
    expect(verdictFieldUpdates(node, 'nope' as ModuleResultStatus)).toEqual([])
  })
})

describe('« Sortir la sélection » : ordre affiché et plafond', () => {
  it('promoteResultItems sort les lignes dans l’ordre DEMANDÉ, pas dans celui de la liste', () => {
    const s = seed()
    const card = cardOf(listOf(['a', 'b', 'c', 'd', 'e'].map((id, i) => item(id, `Site${i}`)), s.id))
    const out = promoteResultItems(card, ['e', 'c', 'zzz', 'a', 'e'], [s, card], [], 'bob', { maxNodes: 2 })
    expect(out.nodes.map((n) => n.id)).toEqual([promotedNodeId('e'), promotedNodeId('c')])
    expect(out.promoted).toBe(2)
    // « a » reste dans la liste (plafond) ; l'id inconnu et le doublon sont ignorés.
    expect(out.capped).toBe(1)
  })

  it('orderedSelection : lignes affichées dans l’ordre affiché, puis les lignes masquées dans l’ordre du cochage', () => {
    const picked = ['d1', 'u1', 'c2', 'c1']
    // Tri « État » (spéc. D4) : confirmés à confiance égale départagés par le site, A→Z (Alpha, puis Charlie).
    expect(orderedSelection(picked, resultsView(MIXED, [], ALL).rows)).toEqual(['c2', 'c1', 'u1', 'd1'])
    expect(orderedSelection(picked, resultsView(MIXED, [], { ...ALL, sort: 'tool' }).rows)).toEqual(['d1', 'u1', 'c1', 'c2'])
    expect(orderedSelection(picked, resultsView(MIXED, [], { ...ALL, state: 'confirmed' }).rows)).toEqual(['c2', 'c1', 'd1', 'u1'])
    expect(orderedSelection([], resultsView(MIXED, [], ALL).rows)).toEqual([])
  })

  it('90 lignes mêlées, tout sélectionné : les 60 fiches sorties sont les confirmés puis les non vérifiés ; les 30 douteux restent cochés', () => {
    const s = seed()
    const statuses: ModuleResultStatus[] = ['doubtful', 'unchecked', 'confirmed']
    const list = listOf(Array.from({ length: 90 }, (_, i) => item(`i${i}`, `Site${i}`, statuses[i % 3])), s.id)
    const card = cardOf(list)
    const board = [s, card]
    const picked = new Set(list.items.map((i) => i.id))
    const selection = activeSelection(true, picked, list, board)
    expect(selection).toHaveLength(90)
    const out = promoteResultItems(card, orderedSelection(selection, resultsView(list, board, ALL).rows), board, [], 'bob')
    expect(RESULT_PROMOTE_MAX_NODES).toBe(60)
    expect(out.nodes).toHaveLength(60)
    expect(out.capped).toBe(30)
    const verdicts = out.nodes.map((n) => fieldOf(n, 'État'))
    expect(verdicts.slice(0, 30).every((v) => v === 'Confirmé')).toBe(true)
    expect(verdicts.slice(30).every((v) => v === 'À vérifier')).toBe(true)
    // Après la sortie : seules les lignes non sorties restent sélectionnées (rien à recocher).
    const left = activeSelection(true, picked, list, [...board, ...out.nodes])
    expect(left).toHaveLength(30)
    expect(left.every((id) => list.items.find((i) => i.id === id)!.status === 'doubtful')).toBe(true)
  })
})

describe('sélection : visiteur', () => {
  it('un visiteur n’a aucune sélection, même s’il avait coché des lignes en éditeur', () => {
    const picked = new Set(['c1', 'd1'])
    expect(activeSelection(true, picked, MIXED, [])).toEqual(['c1', 'd1'])
    expect(activeSelection(false, picked, MIXED, [])).toEqual([])
    // Une ligne sortie entre-temps (par un pair) quitte la sélection.
    expect(activeSelection(true, picked, MIXED, [promoted('c1')])).toEqual(['d1'])
    expect(activeSelection(true, new Set(), MIXED, [])).toEqual([])
  })
})

describe('vue vide : la bonne cause', () => {
  const reason = (options: Partial<ResultsViewOptions>, nodes: BoardNodeData[] = []): string => {
    const merged = { ...ALL, ...options }
    const view = resultsView(MIXED, nodes, merged)
    expect(view.rows).toEqual([])
    return emptyViewReason(view, merged.query, merged.hideOnBoard)
  }

  it('la recherche trouve des lignes que le filtre par verdict écarte : ce n’est PAS « aucune ligne ne correspond à … »', () => {
    expect(reason({ query: 'delta', state: 'confirmed' })).toBe('status')
  })

  it('recherche sans résultat : « search » ; sans recherche : « filters » ; recherche + « masquer » : « mixed »', () => {
    expect(reason({ query: 'introuvable' })).toBe('search')
    const all = MIXED.items.map((i) => promoted(i.id))
    expect(reason({ hideOnBoard: true }, all)).toBe('filters')
    expect(reason({ query: 'delta', hideOnBoard: true }, all)).toBe('mixed')
  })
})

describe('modèles d’affichage stables d’un rendu à l’autre', () => {
  const models = (list: ModuleResultList, nodes: BoardNodeData[]): ReturnType<typeof resultCardModel>[] =>
    resultsView(list, nodes, ALL).rows.map((row) => resultCardModel(row))

  it('nouveau tableau de nœuds, aucune ligne changée : chaque modèle garde son identité', () => {
    const first = reuseCardModels(new Map(), models(MIXED, []))
    // Une transaction sans rapport avec la liste : tableau de nœuds NEUF, modèles recalculés.
    const fresh = models(MIXED, [seed()])
    expect(fresh[0]).not.toBe(first.models[0])
    const second = reuseCardModels(first.byId, fresh)
    expect(second.models).toHaveLength(6)
    second.models.forEach((model, i) => expect(model).toBe(first.models[i]))
  })

  it('seule la ligne réellement changée (verdict, sortie sur le tableau) reçoit un nouveau modèle', () => {
    const first = reuseCardModels(new Map(), models(MIXED, []))
    const changed = listOf(MIXED.items.map((i) => (i.id === 'u1' ? { ...i, status: 'confirmed' as const, confidence: 80 } : i)))
    const second = reuseCardModels(first.byId, models(changed, [promoted('d2')]))
    const before = new Map(first.models.map((m) => [m.id, m]))
    for (const model of second.models) {
      if (model.id === 'u1' || model.id === 'd2') expect(model).not.toBe(before.get(model.id))
      else expect(model).toBe(before.get(model.id))
    }
    expect(second.byId.get('u1')).toMatchObject({ badge: 'confirmed' })
    // Ni verdict brut ni confiance dans le modèle d'affichage (aucun pourcentage à l'écran).
    expect(second.byId.get('u1')).not.toHaveProperty('confidence')
    expect(second.byId.get('u1')).not.toHaveProperty('status')
    expect(second.byId.get('d2')?.onBoardNodeId).toBe(promotedNodeId('d2'))
  })
})

describe('infobulles : ponctuation de la langue de l’interface', () => {
  it('resultCardModel met en forme « libellé / valeur » avec la fonction fournie', () => {
    const list = listOf([{ ...item('a', 'Alpha'), extras: [{ label: 'Bio', value: 'hello' }] }])
    const row = resultsView(list, [], ALL).rows[0]
    expect(resultCardModel(row).details).toEqual(['Bio : hello'])
    expect(resultCardModel(row, (label, value) => `${label}: ${value}`).details).toEqual(['Bio: hello'])
  })
})

describe('feuille de style de la fenêtre', () => {
  const css = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/results/results.css'), 'utf8')
  const block = (selector: string): string => {
    const start = css.indexOf(`\n${selector} {`)
    expect(start).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start))
  }

  it('aucune règle `content-visibility` sur une ligne de tableau (sans effet sur un <tr>) ; les cartes la gardent', () => {
    expect(block('.rs-row')).not.toContain('content-visibility')
    expect(block('.rs-card')).toContain('content-visibility: auto')
  })

  it('pied de fenêtre en ligne : les avis ne s’empilent plus sur la hauteur des lignes', () => {
    expect(block('.rs-foot')).toContain('flex-direction: row')
    expect(block('.rs-foot')).toContain('flex-wrap: wrap')
  })
})
