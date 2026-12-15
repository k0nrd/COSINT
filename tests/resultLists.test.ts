/**
 * v2.0 — résultats regroupés (lib/resultLists, lib/resultListModel) : seuil de
 * regroupement, fiche de résultats, fusion d'une relance, sortie de lignes (ids
 * déterministes), état « sur le tableau » dérivé, plafonds, assainissement.
 * Tests PURS (ni React, ni document Yjs).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardEdgeData, BoardNodeData, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { moduleResultsToGraph, summarizeModuleRun } from '@/lib/moduleResults'
import {
  boardEntityIndex,
  findResultsCard,
  mergeResultList,
  planModuleRun,
  promoteResultItems,
  resultItemState,
  resultRows,
  resultsCardTitle,
  type ModuleRunPlan
} from '@/lib/resultLists'
import {
  ALWAYS_LISTED_TYPES,
  isResultsNode,
  MODULE_RESULTS_GROUP_THRESHOLD,
  promotedChildEdgeId,
  promotedChildId,
  promotedEdgeId,
  promotedNodeId,
  RESULT_LIST_MAX_ITEMS,
  RESULT_PROMOTE_MAX_NODES,
  sanitizeResultList
} from '@/lib/resultListModel'
import { setLocale } from '@/i18n'

const NAMES = { addon_sherlock: 'Sherlock', addon_maigret: 'Maigret', holehe: 'Holehe', github_profile: 'GitHub' }

function finding(field: string, value: string, url = '', confidence = 0.5, site = ''): ModuleFinding {
  return { site, url, field, value, confidence, source: 'x@1.0.0', fetchedAt: '2026-11-09T10:00:00Z' }
}

function report(findings: ModuleFinding[], slug = 'addon_sherlock', extra: Partial<LookupReport> = {}): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }],
    ...extra
  }
}

const profileUrl = (i: number): string => `https://site${i}.example/alice`
/** `count` profils, un par site (forme des rapports Sherlock). */
function profiles(count: number, from = 0): ModuleFinding[] {
  return Array.from({ length: count }, (_, k) => {
    const i = from + k
    return finding('profile_url', profileUrl(i), profileUrl(i), 0.5, `Site${i}`)
  })
}

function seedNode(): BoardNodeData {
  return makeEntityNode({ entityType: 'username', x: 100, y: 100, title: 'alice' }, 'alice')
}

function overlaps(a: BoardNodeData, b: BoardNodeData): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Tableau après écriture d'un plan de recherche (ce que ferait applyReport). */
function applyPlan(existing: BoardNodeData[], plan: ModuleRunPlan): BoardNodeData[] {
  const next = existing.map((node) => {
    const update = plan.cardUpdates.find((u) => u.id === node.id)
    if (!update) return node
    return { ...node, results: update.results, title: update.title ?? node.title }
  })
  return [...next, ...plan.nodes, ...plan.cardNodes]
}

const pairsOf = (edges: BoardEdgeData[]): Array<{ source: string; target: string }> =>
  edges.map((edge) => ({ source: edge.source, target: edge.target }))

/** Fiche de résultats Sherlock de `count` profils, déjà « écrite » sur le tableau. */
function sherlockBoard(count = 42): { seed: BoardNodeData; card: BoardNodeData; board: BoardNodeData[]; plan: ModuleRunPlan } {
  const seed = seedNode()
  const plan = planModuleRun(seed, report(profiles(count)), [seed], 'bob', { moduleNames: NAMES })
  const board = applyPlan([seed], plan)
  return { seed, card: plan.cardNodes[0], board, plan }
}

/** Champs comparables d'une fiche (hors ids et horodatages). */
const shape = (node: BoardNodeData): unknown => ({
  kind: node.kind,
  entityType: node.entityType,
  title: node.title,
  tags: node.tags,
  color: node.color,
  eventDate: node.eventDate,
  fields: node.fields.map((field) => ({ label: field.label, kind: field.kind, value: field.value }))
})

beforeEach(() => setLocale('fr'))

describe('planModuleRun — regroupement', () => {
  it('(1) Sherlock, 42 profils : une seule fiche de résultats reliée à la graine', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, report(profiles(42)), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    expect(plan.edges).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const card = plan.cardNodes[0]
    // v2.0 : titre « cible — N comptes » (l'outil reste dans la liste, l'en-tête et le lien) ; 340 px de large.
    expect(card.title).toBe('alice — 42 comptes')
    expect(card.width).toBe(340)
    expect(card.kind).toBe('entity')
    expect(card.entityType).toBe('generic_other')
    expect(card.fields).toEqual([])
    expect(card.tags).toEqual(['module:addon_sherlock'])
    expect(isResultsNode(card)).toBe(true)
    expect(card.results!.items).toHaveLength(42)
    expect(card.results!.seedId).toBe(seed.id)
    expect(card.results!.slug).toBe('addon_sherlock')
    expect(card.results!.type).toBe('account_profile')
    expect(card.results!.items[0]).toMatchObject({
      type: 'account_profile',
      title: profileUrl(0),
      site: 'Site0',
      url: profileUrl(0),
      confidence: 50
    })
    expect(plan.cardEdges).toHaveLength(1)
    expect(plan.cardEdges[0]).toMatchObject({
      source: seed.id,
      target: card.id,
      label: 'Sherlock',
      relationType: 'associated'
    })
    expect(plan.capped).toBe(0)
    expect(overlaps(card, seed)).toBe(false)
    expect(plan.lists).toEqual([
      { cardId: card.id, isNew: true, title: 'alice — 42 comptes', added: 42, total: 42, dropped: 0 }
    ])
    const summary = summarizeModuleRun(plan, 'alice')
    expect(summary.kind).toBe('success')
    expect(summary.message).toContain('42 résultat(s) regroupé(s) dans 1 liste(s)')
    expect(summary.message).not.toContain('entité(s) ajoutée(s)')
  })

  it('(2) seuil : 6 profils → 6 fiches ; 7 → une liste ; Infinity → jamais de liste', () => {
    expect(MODULE_RESULTS_GROUP_THRESHOLD).toBe(6)
    const seed = seedNode()
    const six = planModuleRun(seed, report(profiles(6)), [seed], 'bob', { moduleNames: NAMES })
    expect(six.nodes).toHaveLength(6)
    expect(six.cardNodes).toEqual([])
    expect(six.edges).toHaveLength(6)
    const seven = planModuleRun(seed, report(profiles(7)), [seed], 'bob', { moduleNames: NAMES })
    expect(seven.nodes).toEqual([])
    expect(seven.cardNodes).toHaveLength(1)
    expect(seven.cardNodes[0].results!.items).toHaveLength(7)
    const never = planModuleRun(seed, report(profiles(42)), [seed], 'bob', {
      moduleNames: NAMES,
      groupThreshold: Infinity
    })
    expect(never.cardNodes).toEqual([])
    expect(never.nodes).toHaveLength(42)
    const custom = planModuleRun(seed, report(profiles(3)), [seed], 'bob', { moduleNames: NAMES, groupThreshold: 2 })
    expect(custom.cardNodes).toHaveLength(1)
  })

  it('(3) github_profile (profil + nom + avatar + site) : identique à moduleResultsToGraph', () => {
    const url = 'https://github.com/alice'
    const github = report(
      [
        finding('profile_url', url, url, 0.95, 'GitHub'),
        finding('name', 'Alice Martin', url, 0.95, 'GitHub'),
        finding('avatar_url', 'https://avatars.example/u/1', url, 0.95, 'GitHub'),
        finding('website', 'https://alice.example', url, 0.95, 'GitHub'),
        finding('followers_count', '12', url, 0.95, 'GitHub')
      ],
      'github_profile'
    )
    const seed = seedNode()
    const plan = planModuleRun(seed, github, [seed], 'bob', { moduleNames: NAMES })
    const base = moduleResultsToGraph(seed, github, [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes).toEqual([])
    expect(plan.cardUpdates).toEqual([])
    expect(plan.lists).toEqual([])
    expect(plan.nodes.map(shape)).toEqual(base.nodes.map(shape))
    expect(plan.nodes.map((n) => ({ x: n.x, y: n.y }))).toEqual(base.nodes.map((n) => ({ x: n.x, y: n.y })))
    expect(plan.edges.map((e) => e.label)).toEqual(base.edges.map((e) => e.label))
    expect(plan.nodes).toHaveLength(4)
  })

  it('(4) 150 profils : 150 lignes, plafond de 60 non concerné, message véridique', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, report(profiles(150)), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes[0].results!.items).toHaveLength(150)
    expect(plan.capped).toBe(0)
    expect(plan.nodes).toEqual([])
    expect(summarizeModuleRun(plan, 'alice').message).not.toContain('Limite de 60')
  })

  it('(4 bis) le plafond de 60 reste annoncé pour les fiches ordinaires', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, report(profiles(150)), [seed], 'bob', {
      moduleNames: NAMES,
      groupThreshold: Infinity
    })
    expect(plan.nodes).toHaveLength(60)
    expect(plan.capped).toBe(90)
    expect(summarizeModuleRun(plan, 'alice').message).toContain('Limite de 60')
  })

  it('(5) mixte : 10 e-mails et 2 domaines → liste d’e-mails + 2 fiches domaine', () => {
    const findings = [
      ...Array.from({ length: 10 }, (_, i) => finding('email', `alice${i}@example.org`)),
      finding('domain', 'example.org'),
      finding('domain', 'example.net')
    ]
    const seed = seedNode()
    const plan = planModuleRun(seed, report(findings, 'holehe'), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.cardNodes[0].title).toBe('alice — 10 adresses e-mail')
    expect(plan.cardNodes[0].results!.type).toBe('email_address')
    expect(plan.nodes.map((n) => n.entityType)).toEqual(['domain_name', 'domain_name'])
    expect(plan.edges).toHaveLength(2)
    expect(overlaps(plan.cardNodes[0], plan.nodes[0])).toBe(false)
    expect(overlaps(plan.cardNodes[0], plan.nodes[1])).toBe(false)
    const summary = summarizeModuleRun(plan, 'alice').message
    expect(summary).toContain('2 entité(s) ajoutée(s)')
    expect(summary).toContain('10 résultat(s) regroupé(s) dans 1 liste(s)')
  })

  it('(6) Maigret : détails rangés dans les lignes, aucune fiche personne / pseudo, aucun lien virtuel', () => {
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 10; i++) {
      findings.push(finding('profile_url', profileUrl(i), profileUrl(i), 0.7, `Site${i}`))
      findings.push(finding('full_name', `Alice Martin ${i}`, profileUrl(i), 0.7, `Site${i}`))
      findings.push(finding('username', `alice_${i}`, profileUrl(i), 0.7, `Site${i}`))
    }
    const seed = seedNode()
    const plan = planModuleRun(seed, report(findings, 'addon_maigret'), [seed], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const items = plan.cardNodes[0].results!.items
    expect(items).toHaveLength(10)
    for (const [i, item] of items.entries()) {
      expect(item.children).toEqual([
        { type: 'person', title: `Alice Martin ${i}`, confidence: 70 },
        { type: 'username', title: `alice_${i}`, confidence: 70 }
      ])
      expect(item.from).toBeUndefined()
    }
    const known = new Set([seed.id, ...plan.nodes.map((n) => n.id), ...plan.cardNodes.map((n) => n.id)])
    for (const edge of [...plan.edges, ...plan.cardEdges]) {
      expect(known.has(edge.source)).toBe(true)
      expect(known.has(edge.target)).toBe(true)
    }
    expect(plan.cardEdges).toHaveLength(1)
  })

  it('(7) champ « détail » d’un profil listé → extras (libellé humanisé), « source » compris', () => {
    const findings = profiles(8)
    findings.push(finding('followers_count', '1234', profileUrl(2), 0.5, 'Site2'))
    findings.push(finding('source', 'api', profileUrl(2), 0.5, 'Site2'))
    const seed = seedNode()
    const plan = planModuleRun(seed, report(findings), [seed], 'bob', { moduleNames: NAMES })
    const items = plan.cardNodes[0].results!.items
    expect(items[2].extras).toEqual([
      { label: 'Followers count', value: '1234' },
      { label: 'Source', value: 'api' }
    ])
    expect(items[0].extras).toBeUndefined()
    // Rien n'est allé sur la graine.
    expect(plan.seedFields).toEqual([])
  })

  it('(8) entité déjà sur le tableau parmi les résultats listés : ligne « sur le tableau », un seul lien', () => {
    const seed = seedNode()
    const already = makeEntityNode({ entityType: 'account_profile', x: 600, y: 600, title: profileUrl(3) }, 'alice')
    const existing = [seed, already]
    const plan = planModuleRun(seed, report(profiles(42)), existing, 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toEqual([])
    const list = plan.cardNodes[0].results!
    expect(list.items).toHaveLength(42)
    expect(plan.edges).toHaveLength(1)
    expect(plan.edges[0]).toMatchObject({ source: seed.id, target: already.id, label: 'Sherlock' })
    expect(plan.linkedExisting).toBe(1)
    const board = applyPlan(existing, plan)
    const index = boardEntityIndex(board)
    expect(resultItemState(list.items[3], index)).toEqual({ state: 'onBoard', nodeId: already.id })
    expect(resultItemState(list.items[4], index)).toEqual({ state: 'available' })
    // Relance : le lien existe déjà, rien n'est recréé.
    const again = planModuleRun(seed, report(profiles(42)), board, 'bob', {
      moduleNames: NAMES,
      existingEdges: pairsOf([...plan.edges, ...plan.cardEdges])
    })
    expect(again.edges).toEqual([])
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toEqual([])
  })

  it('(9) relance identique : rien à écrire, « rien de nouveau »', () => {
    const { seed, board } = sherlockBoard(42)
    const again = planModuleRun(seed, report(profiles(42)), board, 'bob', { moduleNames: NAMES })
    expect(again.nodes).toEqual([])
    expect(again.edges).toEqual([])
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toEqual([])
    expect(again.lists).toEqual([])
    expect(again.listedKnown).toBe(42)
    const summary = summarizeModuleRun(again, 'alice')
    expect(summary.kind).toBe('info')
    expect(summary.message).toContain('Rien de nouveau')
    expect(summary.message).not.toContain('Aucun résultat')
  })

  it('(10) relance avec 5 nouveaux (< seuil) : fusionnés dans la fiche, ids conservés, titre mis à jour', () => {
    const { seed, card, board } = sherlockBoard(42)
    const before = card.results!.items.map((item) => item.id)
    const again = planModuleRun(seed, report([...profiles(42), ...profiles(5, 42)]), board, 'bob', {
      moduleNames: NAMES
    })
    expect(again.nodes).toEqual([])
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toHaveLength(1)
    const update = again.cardUpdates[0]
    expect(update.id).toBe(card.id)
    expect(update.title).toBe('alice — 47 comptes')
    expect(update.results.items).toHaveLength(47)
    expect(update.results.items.slice(0, 42).map((item) => item.id)).toEqual(before)
    expect(again.lists).toEqual([
      { cardId: card.id, isNew: false, title: 'alice — 47 comptes', added: 5, total: 47, dropped: 0 }
    ])
    // Seulement les 5 nouveaux, alors que la fiche existe : toujours dans la liste.
    const onlyNew = planModuleRun(seed, report(profiles(5, 42)), board, 'bob', { moduleNames: NAMES })
    expect(onlyNew.nodes).toEqual([])
    expect(onlyNew.cardUpdates[0].results.items).toHaveLength(47)
    // Titre renommé à la main : jamais écrasé.
    const renamed = board.map((node) => (node.id === card.id ? { ...node, title: 'Mes comptes' } : node))
    const kept = planModuleRun(seed, report(profiles(5, 42)), renamed, 'bob', { moduleNames: NAMES })
    expect(kept.cardUpdates[0].title).toBeNull()
    expect(kept.cardUpdates[0].results.autoTitle).toBe('alice — 47 comptes')
    expect(kept.lists[0].title).toBe('Mes comptes')
  })

  it('décision PAR module : deux modules à 4 profils chacun → 8 fiches, aucune liste', () => {
    const seed = seedNode()
    const both: LookupReport = {
      ...report(profiles(4), 'addon_sherlock'),
      outcomes: [
        ...report(profiles(4), 'addon_sherlock').outcomes,
        ...report(profiles(4, 4), 'addon_maigret').outcomes
      ]
    }
    const plan = planModuleRun(seed, both, [seed], 'bob', { moduleNames: NAMES })
    expect(plan.nodes).toHaveLength(8)
    expect(plan.cardNodes).toEqual([])
  })

  it('une valeur listée par un module puis retrouvée par un autre : fiche réelle, jamais un id virtuel', () => {
    const seed = seedNode()
    const both: LookupReport = {
      ...report(profiles(10), 'addon_sherlock'),
      outcomes: [
        ...report(profiles(10), 'addon_sherlock').outcomes,
        ...report(
          [finding('profile_url', profileUrl(1), profileUrl(1)), finding('full_name', 'Alice Martin', profileUrl(1))],
          'addon_maigret'
        ).outcomes
      ]
    }
    const plan = planModuleRun(seed, both, [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.nodes.map((n) => n.entityType).sort()).toEqual(['account_profile', 'person'])
    const real = new Set([seed.id, ...plan.nodes.map((n) => n.id)])
    for (const edge of plan.edges) {
      expect(real.has(edge.source)).toBe(true)
      expect(real.has(edge.target)).toBe(true)
    }
    // La ligne de la liste Sherlock est reconnue « sur le tableau » par l'index.
    const board = applyPlan([seed], plan)
    const state = resultItemState(plan.cardNodes[0].results!.items[1], boardEntityIndex(board))
    expect(state.state).toBe('onBoard')
  })

  it('tronqué / partiel : notés dans la liste', () => {
    const seed = seedNode()
    const base = report(profiles(10))
    base.outcomes[0].truncated = 17
    const plan = planModuleRun(seed, { ...base, partial: true }, [seed], 'bob', { moduleNames: NAMES })
    expect(plan.cardNodes[0].results).toMatchObject({ truncated: 17, partial: true, dropped: 0 })
    // Relance complète : les mentions disparaissent (la liste est réécrite).
    const board = applyPlan([seed], plan)
    const again = planModuleRun(seed, report(profiles(10)), board, 'bob', { moduleNames: NAMES })
    expect(again.cardUpdates[0].results).toMatchObject({ truncated: 0, partial: false })
    expect(again.lists[0].added).toBe(0)
  })

  it('une fiche de résultats n’est jamais prise pour une entité trouvée', () => {
    const { seed, board, card } = sherlockBoard(8)
    const homonym = { ...card, entityType: 'account_profile', title: profileUrl(50) }
    const plan = moduleResultsToGraph(seed, report(profiles(1, 50)), [...board, homonym], 'bob')
    expect(plan.nodes).toHaveLength(1)
    expect(plan.alreadyPresent + plan.linkedExisting).toBe(0)
  })

  it('findResultsCard : la plus ancienne fiche de la même graine, du même module et du même type', () => {
    const { seed, card, board } = sherlockBoard(8)
    const copy = { ...card, id: 'copy', createdAt: card.createdAt + 5 }
    expect(findResultsCard([copy, ...board], seed.id, 'addon_sherlock', 'account_profile')?.id).toBe(card.id)
    expect(findResultsCard(board, seed.id, 'addon_maigret', 'account_profile')).toBeNull()
    expect(findResultsCard(board, 'other-seed', 'addon_sherlock', 'account_profile')).toBeNull()
    expect(findResultsCard(board, seed.id, 'addon_sherlock', 'email_address')).toBeNull()
  })
})

describe('mergeResultList', () => {
  const item = (i: number, extra: Partial<ModuleResultItem> = {}): ModuleResultItem => ({
    id: `in-${i}`,
    type: 'account_profile',
    title: profileUrl(i),
    site: `Site${i}`,
    url: profileUrl(i),
    confidence: 50,
    ...extra
  })
  const incoming = (items: ModuleResultItem[]): Parameters<typeof mergeResultList>[1] => ({
    slug: 'addon_sherlock',
    tool: 'Sherlock',
    seedId: 'seed',
    type: 'account_profile',
    items,
    truncated: 0,
    partial: false
  })

  it('(11) plafond de 500, lignes absentes conservées, ids inchangés, liste gelée non mutée', () => {
    const first = mergeResultList(null, incoming(Array.from({ length: 498 }, (_, i) => item(i))), 1000)
    expect(first.added).toBe(498)
    expect(first.changed).toBe(true)
    expect(first.list.updatedAt).toBe(1000)
    const current = sanitizeResultList(JSON.parse(JSON.stringify(first.list)))!
    expect(Object.isFrozen(current)).toBe(true)
    const snapshot = JSON.stringify(current)

    // Relance : 2 lignes connues (dont une modifiée) + 10 nouvelles ; 496 absentes.
    const second = mergeResultList(
      current,
      incoming([item(0), item(1, { confidence: 90 }), ...Array.from({ length: 10 }, (_, i) => item(1000 + i))]),
      2000
    )
    expect(JSON.stringify(current)).toBe(snapshot)
    expect(second.known).toBe(2)
    expect(second.updated).toBe(1)
    expect(second.added).toBe(2)
    expect(second.dropped).toBe(8)
    expect(second.list.items).toHaveLength(RESULT_LIST_MAX_ITEMS)
    expect(second.list.dropped).toBe(8)
    expect(second.list.items.slice(0, 498).map((it) => it.id)).toEqual(current.items.map((it) => it.id))
    expect(second.list.items[1].confidence).toBe(90)
    expect(second.list.items[2].title).toBe(profileUrl(2))
    expect(second.list.autoTitle).toBe(resultsCardTitle('Sherlock', 'account_profile', 500))
    expect(second.list.updatedAt).toBe(2000)

    // Même relance une seconde fois : rien ne change, le manque n'est pas gonflé.
    const full = sanitizeResultList(JSON.parse(JSON.stringify(second.list)))!
    const third = mergeResultList(
      full,
      incoming([item(0), item(1, { confidence: 90 }), ...Array.from({ length: 10 }, (_, i) => item(1000 + i))]),
      3000
    )
    expect(third.changed).toBe(false)
    expect(third.list.dropped).toBe(8)
    expect(third.list.updatedAt).toBe(2000)
  })

  it('clé canonique : www / barre finale / casse désignent la même ligne ; doublon entrant ignoré', () => {
    const first = mergeResultList(null, incoming([item(1), item(1, { id: 'dup' })]), 1)
    expect(first.list.items).toHaveLength(1)
    const again = mergeResultList(
      first.list,
      incoming([item(1, { id: 'x', title: 'https://www.SITE1.example/alice/' })]),
      2
    )
    expect(again.added).toBe(0)
    expect(again.known).toBe(1)
    expect(again.changed).toBe(false)
    expect(again.list.items[0].title).toBe(profileUrl(1))
    expect(again.list.items[0].id).toBe('in-1')
  })

  it('titre vide ou trop long : ligne rejetée, jamais tronquée', () => {
    const merge = mergeResultList(null, incoming([item(1, { title: '   ' }), item(2, { title: 'x'.repeat(2001) }), item(3)]), 1)
    expect(merge.list.items.map((it) => it.id)).toEqual(['in-3'])
    expect(merge.dropped).toBe(2)
  })
})

describe('promoteResultItems — sortie de lignes', () => {
  it('(12) la fiche sortie est celle que la recherche aurait créée ; ids dérivés de la ligne', () => {
    const url = 'https://breach.example/acme'
    const one = [
      finding('profile_url', profileUrl(0), profileUrl(0), 0.7, 'Site0'),
      finding('followers_count', '1234', profileUrl(0), 0.7, 'Site0'),
      finding('source', 'api', profileUrl(0), 0.7, 'Site0'),
      finding('full_name', 'Alice Martin', profileUrl(0), 0.7, 'Site0'),
      finding('username', 'alice_0', profileUrl(0), 0.7, 'Site0')
    ]
    const seed = seedNode()
    const direct = moduleResultsToGraph(seed, report(one), [seed], 'bob', { moduleNames: NAMES })
    const plan = planModuleRun(seed, report([...one, ...profiles(8, 1)]), [seed], 'bob', { moduleNames: NAMES })
    const card = plan.cardNodes[0]
    const board = applyPlan([seed], plan)
    const line = card.results!.items[0]
    const out = promoteResultItems(card, [line.id], board, pairsOf(plan.cardEdges), 'bob')

    expect(out.promoted).toBe(1)
    expect(out.alreadyOnBoard).toBe(0)
    expect(out.capped).toBe(0)
    expect(out.seedMissing).toBe(false)
    expect(out.nodes.map(shape)).toEqual(direct.nodes.map(shape))
    expect(out.nodes.map((n) => n.id)).toEqual([
      promotedNodeId(line.id),
      promotedChildId(line.id, 0),
      promotedChildId(line.id, 1)
    ])
    // v2.0 (D6) : fiche de compte — Plateforme, Pseudo, Lien, puis les détails de l'outil ;
    // ni « Confiance » ni champ « Source » du lien (le seul « Source » est le détail « source: api »).
    expect(out.nodes[0].fields.map((f) => f.label)).toEqual(['Plateforme', 'Pseudo', 'Lien', 'Followers count', 'Source'])
    expect(out.nodes[0].fields.find((f) => f.label === 'Lien')).toMatchObject({ kind: 'url', value: profileUrl(0) })
    expect(out.nodes[0].fields.filter((f) => f.label === 'Source').map((f) => f.value)).toEqual(['api'])
    expect(out.nodes[0].title).toBe('Site0 — @alice')
    expect(out.edges.map((e) => ({ id: e.id, source: e.source, target: e.target }))).toEqual([
      { id: promotedEdgeId(line.id), source: seed.id, target: promotedNodeId(line.id) },
      { id: promotedChildEdgeId(line.id, 0), source: promotedNodeId(line.id), target: promotedChildId(line.id, 0) },
      { id: promotedChildEdgeId(line.id, 1), source: promotedNodeId(line.id), target: promotedChildId(line.id, 1) }
    ])
    for (const edge of out.edges) {
      expect(edge.label).toBe('Sherlock')
      expect(edge.relationType).toBe('associated')
    }
    // Même forme de graphe que la recherche directe (graine → pivot → détails).
    expect(out.edges).toHaveLength(direct.edges.length)
    for (const node of out.nodes) {
      expect(overlaps(node, seed)).toBe(false)
      expect(overlaps(node, card)).toBe(false)
    }

    // Fuite (événement) : date d'événement et champs restitués.
    const breaches: ModuleFinding[] = []
    for (let i = 0; i < 8; i++) {
      breaches.push(finding('breach_name', `Fuite ${i}`, `${url}${i}`, 1))
      breaches.push(finding('breach_date', `2013-10-0${i + 1}`, `${url}${i}`, 1))
    }
    const hibp = planModuleRun(seed, report(breaches, 'hibp'), [seed], 'bob')
    const breachCard = hibp.cardNodes[0]
    expect(breachCard.title).toBe('alice — 8 fuites')
    const breachLine = breachCard.results!.items[0]
    expect(breachLine.eventDate).toBe(Date.UTC(2013, 9, 1))
    const breachOut = promoteResultItems(breachCard, [breachLine.id], applyPlan([seed], hibp), [], 'bob')
    const directBreach = moduleResultsToGraph(seed, report(breaches.slice(0, 2), 'hibp'), [seed], 'bob')
    expect(breachOut.nodes.map(shape)).toEqual(directBreach.nodes.map(shape))
    expect(breachOut.nodes[0].eventDate).toBe(Date.UTC(2013, 9, 1))
  })

  it('(13) double sortie : la seconde demande ne crée ni fiche ni lien', () => {
    const { card, board, plan } = sherlockBoard(10)
    const line = card.results!.items[4]
    const first = promoteResultItems(card, [line.id], board, pairsOf(plan.cardEdges), 'bob')
    expect(first.promoted).toBe(1)
    const after = [...board, ...first.nodes]
    const edges = pairsOf([...plan.cardEdges, ...first.edges])
    const second = promoteResultItems(card, [line.id], after, edges, 'bob')
    expect(second).toMatchObject({ promoted: 0, alreadyOnBoard: 1, capped: 0, nodes: [], edges: [] })
    // Ids inconnus : ignorés.
    const none = promoteResultItems(card, ['nope'], after, edges, 'bob')
    expect(none).toMatchObject({ promoted: 0, alreadyOnBoard: 0, nodes: [], edges: [], seedMissing: false })
  })

  it('(14) plafond d’action : 80 lignes demandées → 60 créées, 20 annoncées', () => {
    expect(RESULT_PROMOTE_MAX_NODES).toBe(60)
    const { card, board, plan } = sherlockBoard(80)
    const ids = card.results!.items.map((item) => item.id)
    const out = promoteResultItems(card, ids, board, pairsOf(plan.cardEdges), 'bob')
    expect(out.nodes).toHaveLength(60)
    expect(out.promoted).toBe(60)
    expect(out.capped).toBe(20)
    for (let i = 0; i < out.nodes.length; i++) {
      for (let j = i + 1; j < out.nodes.length; j++) expect(overlaps(out.nodes[i], out.nodes[j])).toBe(false)
    }
    // La suite sort à l'action suivante.
    const rest = promoteResultItems(card, ids, [...board, ...out.nodes], pairsOf([...plan.cardEdges, ...out.edges]), 'bob')
    expect(rest).toMatchObject({ promoted: 20, alreadyOnBoard: 60, capped: 0 })
    expect(rest.edges).toHaveLength(20)
  })

  it('(15) graine supprimée → fiche sans lien vers elle ; parent disparu → rabattu sur la graine', () => {
    const { seed, card, board } = sherlockBoard(10)
    const line = card.results!.items[0]
    const noSeed = board.filter((node) => node.id !== seed.id)
    const orphan = promoteResultItems(card, [line.id], noSeed, [], 'bob')
    expect(orphan.seedMissing).toBe(true)
    expect(orphan.promoted).toBe(1)
    expect(orphan.edges).toEqual([])
    expect(overlaps(orphan.nodes[0], card)).toBe(false)

    const pivot = makeEntityNode({ entityType: 'account_profile', x: 900, y: 900, title: 'https://pivot.example/a' }, 'a')
    const withFrom: BoardNodeData = {
      ...card,
      results: { ...card.results!, items: [{ ...line, from: pivot.id }, ...card.results!.items.slice(1)] }
    }
    const linked = promoteResultItems(withFrom, [line.id], [...board, pivot], [], 'bob')
    expect(linked.edges[0]).toMatchObject({ source: pivot.id, target: promotedNodeId(line.id) })
    const fallback = promoteResultItems(withFrom, [line.id], board, [], 'bob')
    expect(fallback.edges[0]).toMatchObject({ source: seed.id, target: promotedNodeId(line.id) })
    expect(fallback.seedMissing).toBe(false)
  })

  it('détail commun à deux profils : créé une fois, puis simplement relié', () => {
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 8; i++) {
      findings.push(finding('profile_url', profileUrl(i), profileUrl(i)))
      findings.push(finding('full_name', 'Alice Martin', profileUrl(i)))
    }
    const seed = seedNode()
    const plan = planModuleRun(seed, report(findings, 'addon_maigret'), [seed], 'bob', { moduleNames: NAMES })
    const card = plan.cardNodes[0]
    const [a, b] = card.results!.items
    const out = promoteResultItems(card, [a.id, b.id], applyPlan([seed], plan), pairsOf(plan.cardEdges), 'bob')
    expect(out.nodes.filter((n) => n.entityType === 'person')).toHaveLength(1)
    expect(out.nodes).toHaveLength(3)
    expect(out.edges).toHaveLength(4)
    expect(out.edges[3]).toMatchObject({
      id: promotedChildEdgeId(b.id, 0),
      source: promotedNodeId(b.id),
      target: promotedChildId(a.id, 0)
    })
  })

  it('visiteur : la logique pure ne décide pas du rôle — une fiche sans liste ne produit rien', () => {
    const { seed, board } = sherlockBoard(8)
    expect(promoteResultItems(seed, ['x'], board, [], 'bob')).toMatchObject({ nodes: [], edges: [], promoted: 0 })
  })
})

describe('état « sur le tableau » et lignes affichées', () => {
  it('(16) resultItemState : dérivé du tableau, jamais stocké', () => {
    const { card, board, plan } = sherlockBoard(10)
    const line = card.results!.items[0]
    const out = promoteResultItems(card, [line.id], board, pairsOf(plan.cardEdges), 'bob')
    const promoted = out.nodes[0]
    // Sortie.
    expect(resultItemState(line, boardEntityIndex([...board, promoted]))).toEqual({
      state: 'onBoard',
      nodeId: promotedNodeId(line.id)
    })
    // Sortie puis supprimée → de nouveau disponible.
    expect(resultItemState(line, boardEntityIndex([...board]))).toEqual({ state: 'available' })
    // Sortie puis renommée ET retypée → toujours marquée (par l'id dérivé).
    const changed = { ...promoted, title: 'autre chose', entityType: 'person' }
    expect(resultItemState(line, boardEntityIndex([...board, changed])).state).toBe('onBoard')
    // Entité homonyme créée à la main → marquée (par l'index, clé canonique).
    const manual = makeEntityNode(
      { entityType: 'account_profile', x: 0, y: 0, title: 'https://www.site0.example/alice/' },
      'alice'
    )
    expect(resultItemState(line, boardEntityIndex([...board, manual]))).toEqual({ state: 'onBoard', nodeId: manual.id })
    // Une fiche de résultats homonyme ne compte pas.
    const homonym: BoardNodeData = { ...card, id: 'other-card', entityType: 'account_profile', title: line.title }
    expect(resultItemState(line, boardEntityIndex([...board, homonym]))).toEqual({ state: 'available' })
    // Index mémoïsé par identité du tableau de nœuds.
    expect(boardEntityIndex(board)).toBe(boardEntityIndex(board))
  })

  it('(17) resultRows : recherche pliée, tris, « masquer sur le tableau »', () => {
    const list: ModuleResultList = {
      v: 1,
      slug: 'addon_sherlock',
      tool: 'Sherlock',
      seedId: 'seed',
      type: 'account_profile',
      autoTitle: '',
      items: [
        { id: 'a', type: 'account_profile', title: 'https://zeta.example/a', site: 'Zêta', url: 'https://zeta.example/a', confidence: 40 },
        { id: 'b', type: 'account_profile', title: 'https://alpha.example/a', site: 'alpha', url: '', confidence: null },
        { id: 'c', type: 'account_profile', title: 'https://mid.example/a', site: 'Éclair', url: 'https://mid.example/a', confidence: 90,
          extras: [{ label: 'Bio', value: 'Développeuse à Orléans' }] },
        { id: 'd', type: 'account_profile', title: 'pas-une-url', site: '', url: '', confidence: 90 }
      ],
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 0
    }
    const onBoardNode = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'https://alpha.example/a' }, 'a')
    const nodes = [onBoardNode]
    const view = { query: '', sort: 'tool' as const, hideOnBoard: false }

    const all = resultRows(list, nodes, view)
    expect(all.rows.map((r) => r.item.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(all.total).toBe(4)
    expect(all.onBoard).toBe(1)
    expect(all.rows.map((r) => r.link)).toEqual([
      'https://zeta.example/a',
      'https://alpha.example/a',
      'https://mid.example/a',
      null
    ])
    expect(all.rows[1].state).toEqual({ state: 'onBoard', nodeId: onBoardNode.id })

    // Insensible aux accents et à la casse ; cherche aussi dans les détails.
    expect(resultRows(list, nodes, { ...view, query: 'ZETA' }).rows.map((r) => r.item.id)).toEqual(['a'])
    expect(resultRows(list, nodes, { ...view, query: 'eclair' }).rows.map((r) => r.item.id)).toEqual(['c'])
    expect(resultRows(list, nodes, { ...view, query: 'orleans' }).rows.map((r) => r.item.id)).toEqual(['c'])
    // Tri par nom (site, sinon titre).
    expect(resultRows(list, nodes, { ...view, sort: 'name' }).rows.map((r) => r.item.id)).toEqual(['b', 'c', 'd', 'a'])
    // Tri par confiance décroissante, stable, inconnue en dernier.
    expect(resultRows(list, nodes, { ...view, sort: 'confidence' }).rows.map((r) => r.item.id)).toEqual(['c', 'd', 'a', 'b'])
    // Masquer les lignes sur le tableau.
    const hidden = resultRows(list, nodes, { ...view, hideOnBoard: true })
    expect(hidden.rows.map((r) => r.item.id)).toEqual(['a', 'c', 'd'])
    expect(hidden.onBoard).toBe(1)
    // Sans correspondance : aucune ligne, total inchangé.
    const none = resultRows(list, nodes, { ...view, query: 'introuvable' })
    expect(none.rows).toEqual([])
    expect(none.total).toBe(4)
    expect(none.onBoard).toBe(1)
  })
})

describe('sanitizeResultList', () => {
  const valid = (): Record<string, unknown> => ({
    v: 1,
    slug: 'addon_sherlock',
    tool: 'Sherlock',
    seedId: 'seed-1',
    type: 'account_profile',
    autoTitle: 'Sherlock — 1 comptes',
    items: [{ id: 'a-1', title: 'https://x.example/a', site: 'X', url: 'https://x.example/a', confidence: 50 }],
    truncated: 0,
    dropped: 0,
    partial: false,
    updatedAt: 5
  })

  it('(18) entrées invalides : jamais d’exception, liste refusée ou ligne écartée', () => {
    expect(sanitizeResultList(valid())).toMatchObject({ slug: 'addon_sherlock', seedId: 'seed-1' })
    for (const bad of [null, undefined, 'texte', 42, [], true]) expect(sanitizeResultList(bad)).toBeNull()
    expect(sanitizeResultList({ ...valid(), v: 2 })).toBeNull()
    expect(sanitizeResultList({ ...valid(), slug: 'Bad Slug' })).toBeNull()
    expect(sanitizeResultList({ ...valid(), slug: '__proto__' })).toBeNull()
    expect(sanitizeResultList({ ...valid(), seedId: '' })).toBeNull()
    expect(sanitizeResultList({ ...valid(), seedId: 'x'.repeat(65) })).toBeNull()
    expect(sanitizeResultList({ ...valid(), items: 'nope' })!.items).toEqual([])

    const list = sanitizeResultList({
      ...valid(),
      type: 'constructor',
      tool: 'T'.repeat(500),
      truncated: -4,
      dropped: 3.9,
      partial: 'yes',
      updatedAt: 'hier',
      items: [
        { id: '../x', title: 'a' },
        { id: 'x'.repeat(65), title: 'a' },
        { id: 'ok-1', title: '   ' },
        { id: 'ok-2' },
        null,
        'ligne',
        { id: 'ok-3', title: 'a', confidence: 250, url: 'javascript:alert(1)', site: 'S'.repeat(500), from: 7 },
        { id: 'ok-3', title: 'doublon' },
        { id: 'ok-4', title: 'b', confidence: 'haut', eventDate: 9e15, type: 'person',
          extras: [{ label: 'L', value: 'V' }, { label: 1, value: 'x' }, 'x'],
          children: [{ type: 'toString', title: 'Alice', confidence: 12.6 }, { title: '' }] }
      ]
    })!
    expect(list.type).toBe('generic_other')
    expect(list.tool).toHaveLength(120)
    expect(list.truncated).toBe(0)
    expect(list.dropped).toBe(3)
    expect(list.partial).toBe(false)
    expect(list.updatedAt).toBe(0)
    expect(list.items.map((item) => item.id)).toEqual(['ok-3', 'ok-4'])
    expect(list.items[0]).toMatchObject({ confidence: 100, url: '', type: 'generic_other' })
    expect(list.items[0].site).toHaveLength(200)
    expect(list.items[0].from).toBeUndefined()
    expect(list.items[1].confidence).toBeNull()
    expect(list.items[1].eventDate).toBeUndefined()
    expect(list.items[1].extras).toEqual([{ label: 'L', value: 'V' }])
    expect(list.items[1].children).toEqual([{ type: 'generic_other', title: 'Alice', confidence: 13 }])

    // 501 lignes : bornée à 500.
    const many = sanitizeResultList({
      ...valid(),
      items: Array.from({ length: 501 }, (_, i) => ({ id: `i-${i}`, title: `t${i}` }))
    })!
    expect(many.items).toHaveLength(RESULT_LIST_MAX_ITEMS)
  })

  it('résultat gelé à chaque niveau', () => {
    const list = sanitizeResultList(valid())!
    expect(Object.isFrozen(list)).toBe(true)
    expect(Object.isFrozen(list.items)).toBe(true)
    expect(Object.isFrozen(list.items[0])).toBe(true)
    expect(() => {
      ;(list.items as ModuleResultItem[]).push(list.items[0])
    }).toThrow()
  })
})

// ——— Modules universels : formes RÉELLES des rapports (lues dans le code des modules) ———

/** Rapport d'un module natif : `source` = « slug@version », cible telle que le moteur la renvoie. */
function nativeReport(
  slug: string,
  findings: ModuleFinding[],
  target: LookupReport['target'],
  extra: Partial<LookupReport> = {}
): LookupReport {
  const stamped = findings.map((f) => ({ ...f, source: `${slug}@1.0.0` }))
  return {
    target,
    runId: 'run-u',
    durationS: 12,
    totalFindings: stamped.length,
    outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 12, error: null, blockedReason: null, findings: stamped }],
    ...extra
  }
}

/** Écrit sur la graine les champs que le plan lui ajoute (ce que ferait applyReport). */
function withSeedFields(seed: BoardNodeData, plan: ModuleRunPlan): BoardNodeData {
  return { ...seed, fields: [...seed.fields, ...plan.seedFields] }
}

describe('username_sites — rapport réel sur le tableau', () => {
  const SLUG = 'username_sites'
  const US_NAMES = { username_sites: 'Recherche de pseudo multi-sites' }
  const CATEGORIES = ['coding', 'social', 'gaming', 'music']
  // Les quatre confiances du module (confidence_for) : non confirmé, marqueur faible, même code, complet.
  const CONFIDENCES = [0.35, 0.45, 0.55, 0.7]
  const hitUrl = (i: number): string => `https://forum${i}.example/u/alice`

  /** Deux résultats par site trouvé, même URL (profile_url puis site_category), comme _hit_findings. */
  function hits(count: number, from = 0): ModuleFinding[] {
    const out: ModuleFinding[] = []
    for (let k = 0; k < count; k++) {
      const i = from + k
      const confidence = CONFIDENCES[i % CONFIDENCES.length]
      out.push(finding('profile_url', hitUrl(i), hitUrl(i), confidence, `Forum${i}`))
      out.push(finding('site_category', CATEGORIES[i % CATEGORIES.length], hitUrl(i), confidence, `Forum${i}`))
    }
    return out
  }
  /** Synthèse datée (build_summary) : `url` vide, `site` = slug, émise en dernier. */
  const summary = (stamp: string, found: number): ModuleFinding =>
    finding('lookup_summary', `${stamp} UTC — 463 sites vérifiés sur 463 · ${found} trouvés`, '', 0.5, SLUG)
  const run = (findings: ModuleFinding[]): LookupReport =>
    nativeReport(SLUG, findings, { kind: 'username', value: 'alice' })

  it('8 sites trouvés : une fiche de résultats, 8 lignes (site, lien, confiance, catégorie), synthèse sur la graine', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, run([...hits(8), summary('2026-11-17 14:02', 8)]), [seed], 'bob', {
      moduleNames: US_NAMES
    })
    expect(plan.nodes).toEqual([])
    expect(plan.edges).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const card = plan.cardNodes[0]
    expect(card.title).toBe('alice — 8 comptes')
    expect(card.results!.tool).toBe('Recherche de pseudo multi-sites')
    expect(card.results!.slug).toBe(SLUG)
    expect(card.results!.type).toBe('account_profile')
    // v2.0 : la synthèse datée du module est aussi gardée par la liste (en-tête de la fenêtre).
    expect(card.results!.summary).toBe('2026-11-17 14:02 UTC — 463 sites vérifiés sur 463 · 8 trouvés')
    expect(card.results!.items).toHaveLength(8)
    for (const [i, item] of card.results!.items.entries()) {
      expect(item).toMatchObject({
        type: 'account_profile',
        title: hitUrl(i),
        site: `Forum${i}`,
        url: hitUrl(i),
        confidence: Math.round(CONFIDENCES[i % 4] * 100),
        // v2.0 : la catégorie n'est plus un détail « Site category » mais un champ de la ligne.
        category: CATEGORIES[i % 4],
        handle: 'alice'
      })
      expect(item.extras).toBeUndefined()
      expect(item.children).toBeUndefined()
      // Le module natif ne renvoie pas de verdict de contre-vérification : rien de stocké.
      expect(item.status).toBeUndefined()
    }
    expect(plan.cardEdges).toHaveLength(1)
    expect(plan.cardEdges[0]).toMatchObject({ source: seed.id, target: card.id, label: 'Recherche de pseudo multi-sites' })
    // v2.0 (P6) : la synthèse vit dans la liste (en-tête de la fenêtre) ; rien n'est ajouté à la graine.
    expect(plan.seedFields).toEqual([])
    expect(plan.summaryUpdates).toEqual([])
    // Ce que la fenêtre affiche : lien cliquable = profil, rien encore sur le tableau.
    const { rows } = resultRows(card.results!, applyPlan([seed], plan), { query: '', sort: 'tool', hideOnBoard: false })
    expect(rows.map((row) => row.link)).toEqual(Array.from({ length: 8 }, (_, i) => hitUrl(i)))
    expect(rows.every((row) => row.state.state === 'available')).toBe(true)
  })

  it('6 sites trouvés : 6 fiches de compte (la règle est « plus de 6 »), sans champ « Site category »', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, run([...hits(6), summary('2026-11-17 14:02', 6)]), [seed], 'bob', {
      moduleNames: US_NAMES
    })
    expect(plan.cardNodes).toEqual([])
    expect(plan.nodes).toHaveLength(6)
    expect(plan.nodes.every((node) => node.entityType === 'account_profile')).toBe(true)
    for (const [i, node] of plan.nodes.entries()) {
      // v2.0 (D6) : « site — @pseudo » sans nom affiché ; la catégorie n'est plus un champ de la fiche.
      expect(node.title).toBe(`Forum${i} — @alice`)
      expect(node.fields.map((f) => [f.label, f.value])).toEqual([
        ['Plateforme', `Forum${i}`],
        ['Pseudo', 'alice'],
        ['Lien', hitUrl(i)]
      ])
    }
    expect(plan.edges).toHaveLength(6)
    // Recherche directe : UN champ de synthèse, libellé traduit, à ajouter (P6).
    expect(plan.seedFields).toEqual([])
    expect(plan.summaryUpdates).toEqual([
      {
        slug: SLUG,
        fieldId: null,
        label: 'Synthèse — Recherche de pseudo multi-sites',
        value: '2026-11-17 14:02 UTC — 463 sites vérifiés sur 463 · 6 trouvés'
      }
    ])
  })

  it('150 sites trouvés (plafond du module, 301 résultats) : une fiche, 150 lignes, rien d’annoncé comme coupé', () => {
    const seed = seedNode()
    const findings = [...hits(150), summary('2026-11-17 14:02', 150)]
    expect(findings).toHaveLength(301)
    const plan = planModuleRun(seed, run(findings), [seed], 'bob', { moduleNames: US_NAMES })
    expect(plan.nodes).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.cardNodes[0].results!.items).toHaveLength(150)
    expect(plan.cardNodes[0].results!.truncated).toBe(0)
    expect(plan.cardNodes[0].results!.dropped).toBe(0)
    expect(plan.capped).toBe(0)
    expect(plan.lists[0]).toMatchObject({ added: 150, total: 150, dropped: 0 })
    expect(summarizeModuleRun(plan, 'alice').message).not.toContain('Limite de 60')
  })

  it('relance avec une synthèse d’une autre heure : rien sur la graine, aucune ligne en double', () => {
    const seed = seedNode()
    const first = planModuleRun(seed, run([...hits(8), summary('2026-11-17 14:02', 8)]), [seed], 'bob', {
      moduleNames: US_NAMES
    })
    const seedAfter = withSeedFields(seed, first)
    const board = applyPlan([seedAfter], first)
    const second = planModuleRun(seedAfter, run([...hits(8), summary('2026-11-17 15:30', 8)]), board, 'bob', {
      moduleNames: US_NAMES
    })
    // La synthèse va dans la liste (P6) : ni champ de plus ni mise à jour sur la graine.
    expect(second.seedFields).toEqual([])
    expect(second.summaryUpdates).toEqual([])
    expect(second.nodes).toEqual([])
    expect(second.cardNodes).toEqual([])
    // Mêmes 8 lignes ; seule la synthèse datée change (v2.0 : c'est une modification de la liste).
    expect(second.cardUpdates).toHaveLength(1)
    expect(second.cardUpdates[0].results.items).toEqual(first.cardNodes[0].results!.items)
    expect(second.cardUpdates[0].results.summary).toBe('2026-11-17 15:30 UTC — 463 sites vérifiés sur 463 · 8 trouvés')
    expect(second.lists[0]).toMatchObject({ isNew: false, added: 0, total: 8 })
    expect(second.listedKnown).toBe(8)
    // La même synthèse (même date) relue : aucun champ en double.
    const same = planModuleRun(seedAfter, run([...hits(8), summary('2026-11-17 14:02', 8)]), board, 'bob', {
      moduleNames: US_NAMES
    })
    expect(same.seedFields).toEqual([])
    // … et la même synthèse, les mêmes lignes : rien à réécrire dans la liste.
    expect(same.cardUpdates).toEqual([])
    // Deux sites de plus à la relance : deux lignes ajoutées, toujours une seule fiche.
    const more = planModuleRun(seedAfter, run([...hits(10), summary('2026-11-17 16:00', 10)]), board, 'bob', {
      moduleNames: US_NAMES
    })
    expect(more.cardNodes).toEqual([])
    expect(more.cardUpdates).toHaveLength(1)
    expect(more.cardUpdates[0].results.items).toHaveLength(10)
    expect(more.lists[0]).toMatchObject({ isNew: false, added: 2, total: 10 })
  })
})

describe('person_name_search — candidats : toujours une fiche de résultats, rien sur la fiche de la personne', () => {
  const SLUG = 'person_name_search'
  // Nom affiché RÉEL du module (market.json) : c'est lui qui dit « candidats » sur la fiche et le lien.
  const MARKET = JSON.parse(
    readFileSync(join(__dirname, '..', 'cosint', 'market', SLUG, 'market.json'), 'utf8')
  ) as { name: Record<'fr' | 'en' | 'pl', string> }
  const PN_NAMES = { [SLUG]: MARKET.name.fr }

  // Une ligne par candidat : « Nom — contexte · nature », `site` = libellé de la source,
  // `url` = page de la fiche à la source (unique). Noms et identifiants inventés.
  const CANDIDATES: Array<[site: string, url: string, value: string, confidence: number]> = [
    ['Annuaire des entreprises', 'https://annuaire-entreprises.data.gouv.fr/entreprise/000000001', 'Jeanne Martin — EXEMPLE CONSEIL (75), présidente · registre des sociétés', 0.35],
    ['OpenAlex', 'https://openalex.org/A0000000001', 'Jeanne Martin — Université d’Exemple (FR), 12 publications · fichier d’auteurs', 0.35],
    ['theses.fr', 'https://theses.fr/000000001', 'Jeanne Martin — thèse soutenue, Université d’Exemple · fichier des thèses', 0.35],
    ['IdRef', 'https://www.idref.fr/000000001', 'Martin, Jeanne — autrice · fichier d’autorité', 0.35],
    ['GND (lobid)', 'https://lobid.org/gnd/000000001', 'Martin, Jeanne — Schriftstellerin · fichier d’autorité', 0.15],
    ['Bluesky', 'https://bsky.app/profile/jeanne-martin.example', 'Jeanne Martin — @jeanne-martin.example · profil public', 0.25],
    ['Mastodon (mastodon.social)', 'https://mastodon.social/@jeanne_martin_exemple', 'Jeanne Martin — @jeanne_martin_exemple · profil public', 0.25]
  ]
  const candidates = (count: number, from = 0): ModuleFinding[] =>
    CANDIDATES.slice(from, from + count).map(([site, url, value, confidence]) =>
      finding('person_candidate', value, url, confidence, site)
    )
  const summary = (stamp: string, count: number): ModuleFinding =>
    finding(
      'lookup_summary',
      `${stamp} UTC — candidats, homonymes possibles : 9 sources interrogées · ${count} candidat${count > 1 ? 's' : ''}`,
      '',
      0.5,
      SLUG
    )
  const run = (findings: ModuleFinding[]): LookupReport =>
    nativeReport(SLUG, findings, { kind: 'meta', value: 'Jeanne Martin' })
  const personSeed = (): BoardNodeData =>
    makeEntityNode({ entityType: 'person', x: 100, y: 100, title: 'Jeanne Martin' }, 'alice')

  /** Rien d'un candidat (ligne, contexte, source, lien) ne doit figurer dans ces champs. */
  function expectNoCandidateText(fields: Array<{ label: string; value: string }>): void {
    for (const field of fields) {
      for (const [site, url, value] of CANDIDATES) {
        expect(field.value).not.toContain(value)
        expect(field.value).not.toContain(url)
        expect(field.value).not.toContain(value.split(' — ')[1])
        expect(field.value).not.toContain(site)
        expect(field.label).not.toContain(site)
      }
    }
  }

  it('le seul type toujours listé est « registre public »', () => {
    expect([...ALWAYS_LISTED_TYPES]).toEqual(['public_record'])
  })

  it('UN candidat : une fiche de résultats d’une ligne, aucune fiche ordinaire, aucun lien vers un candidat', () => {
    const seed = personSeed()
    const plan = planModuleRun(seed, run([...candidates(1), summary('2026-11-17 14:02', 1)]), [seed], 'bob', {
      moduleNames: PN_NAMES
    })
    expect(plan.nodes).toEqual([])
    expect(plan.edges).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const card = plan.cardNodes[0]
    expect(isResultsNode(card)).toBe(true)
    expect(card.entityType).toBe('generic_other')
    expect(card.fields).toEqual([])
    // v2.0 : « Jeanne Martin — 1 candidat » (cible + nom des lignes, accordé au nombre) ; l'outil reste dans la liste.
    expect(card.title).toBe('Jeanne Martin — 1 candidat')
    expect(card.results!.type).toBe('public_record')
    expect(card.results!.tool).toBe('Recherche par nom (candidats)')
    expect(card.results!.items).toHaveLength(1)
    expect(card.results!.items[0]).toMatchObject({
      type: 'public_record',
      title: CANDIDATES[0][2],
      site: 'Annuaire des entreprises',
      url: CANDIDATES[0][1],
      confidence: 35
    })
    // Une ligne de candidat ne porte ni détail ni fiche fille.
    expect(card.results!.items[0].extras).toBeUndefined()
    expect(card.results!.items[0].children).toBeUndefined()
    // Seul lien : personne → fiche de résultats, libellé du nom du module (« candidats »).
    expect(plan.cardEdges).toHaveLength(1)
    expect(plan.cardEdges[0]).toMatchObject({ source: seed.id, target: card.id, label: 'Recherche par nom (candidats)' })
    // v2.0 (P6) : RIEN n'est écrit sur la fiche de la personne ; la synthèse vit dans la liste.
    expect(plan.seedFields).toEqual([])
    expect(plan.summaryUpdates).toEqual([])
    expectNoCandidateText([...plan.seedFields, ...plan.summaryUpdates])
    expect(card.results!.summary).toBe(
      '2026-11-17 14:02 UTC — candidats, homonymes possibles : 9 sources interrogées · 1 candidat'
    )
    expect(plan.capped).toBe(0)
    expect(plan.skipped).toBe(0)
  })

  it('même avec un seuil infini, un candidat ne devient jamais une fiche reliée à la personne', () => {
    const seed = personSeed()
    const plan = planModuleRun(seed, run(candidates(3)), [seed], 'bob', { moduleNames: PN_NAMES, groupThreshold: Infinity })
    expect(plan.nodes).toEqual([])
    expect(plan.edges).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.cardNodes[0].results!.items).toHaveLength(3)
  })

  it('7 candidats de 7 sources : une seule fiche, 7 lignes (source, lien, confiance), rien d’autre', () => {
    const seed = personSeed()
    const plan = planModuleRun(seed, run([...candidates(7), summary('2026-11-17 14:02', 7)]), [seed], 'bob', {
      moduleNames: PN_NAMES
    })
    expect(plan.nodes).toEqual([])
    expect(plan.edges).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const items = plan.cardNodes[0].results!.items
    expect(items.map((item) => ({ site: item.site, url: item.url, title: item.title, confidence: item.confidence }))).toEqual(
      CANDIDATES.map(([site, url, value, confidence]) => ({ site, url, title: value, confidence: Math.round(confidence * 100) }))
    )
    expect(plan.seedFields).toEqual([])
    expect(plan.summaryUpdates).toEqual([])
    // Aucune fiche « personne », « pseudo », « profil »… n'est prévue, nulle part.
    expect([...plan.nodes, ...plan.cardNodes].map((n) => n.entityType)).toEqual(['generic_other'])
    const { rows } = resultRows(plan.cardNodes[0].results!, applyPlan([seed], plan), { query: '', sort: 'tool', hideOnBoard: false })
    expect(rows.map((row) => row.link)).toEqual(CANDIDATES.map(([, url]) => url))
  })

  it('relance : seules les lignes nouvelles s’ajoutent, rien n’est écrit sur la personne', () => {
    const seed = personSeed()
    const first = planModuleRun(seed, run([...candidates(4), summary('2026-11-17 14:02', 4)]), [seed], 'bob', {
      moduleNames: PN_NAMES
    })
    const seedAfter = withSeedFields(seed, first)
    const board = applyPlan([seedAfter], first)
    const ids = first.cardNodes[0].results!.items.map((item) => item.id)
    const second = planModuleRun(seedAfter, run([...candidates(7), summary('2026-11-18 09:15', 7)]), board, 'bob', {
      moduleNames: PN_NAMES
    })
    expect(second.nodes).toEqual([])
    expect(second.edges).toEqual([])
    expect(second.cardNodes).toEqual([])
    expect(second.cardEdges).toEqual([])
    expect(second.cardUpdates).toHaveLength(1)
    expect(second.cardUpdates[0].id).toBe(first.cardNodes[0].id)
    const items = second.cardUpdates[0].results.items
    expect(items).toHaveLength(7)
    expect(items.slice(0, 4).map((item) => item.id)).toEqual(ids)
    expect(second.lists[0]).toMatchObject({ isNew: false, added: 3, total: 7 })
    expect(second.listedKnown).toBe(4)
    expect(second.seedFields).toEqual([])
    expect(second.summaryUpdates).toEqual([])
    expect(second.cardUpdates[0].results.summary).toContain('2026-11-18 09:15 UTC')
    // Relance identique à la précédente : rien à écrire, nulle part.
    const boardAfter = applyPlan(board, second)
    const third = planModuleRun(withSeedFields(seedAfter, second), run(candidates(7)), boardAfter, 'bob', {
      moduleNames: PN_NAMES
    })
    expect(third.nodes).toEqual([])
    expect(third.cardNodes).toEqual([])
    expect(third.cardUpdates).toEqual([])
    expect(third.seedFields).toEqual([])
  })

  // Revue finale : plusieurs personnes du même nom. Les lignes se reconnaissent à leur
  // TEXTE (resultItemKey) ; le module termine donc chaque ligne par la source et le numéro
  // de la fiche (« … · fichier d’autorité (IdRef 000000001) »). Lignes telles que le module
  // les rend aujourd'hui pour 7 fiches de 4 sources au même nom, identifiants inventés.
  const HOMONYMS: Array<[site: string, url: string, value: string, confidence: number]> = [
    ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000001z', 'Jean Martin · fichier d’autorité (data.bnf.fr cb100000001z)', 0.35],
    ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000002z', 'Jean Martin · fichier d’autorité (data.bnf.fr cb100000002z)', 0.35],
    ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000003z', 'Jean Martin · fichier d’autorité (data.bnf.fr cb100000003z)', 0.35],
    ['IdRef', 'https://www.idref.fr/000000001', 'Martin, Jean · fichier d’autorité (IdRef 000000001)', 0.35],
    ['IdRef', 'https://www.idref.fr/000000002', 'Martin, Jean · fichier d’autorité (IdRef 000000002)', 0.35],
    ['GND (lobid)', 'https://lobid.org/gnd/100000001', 'Martin, Jean · fichier d’autorité (GND 100000001)', 0.35],
    ['Library of Congress', 'https://id.loc.gov/authorities/names/n2000000001', 'Martin, Jean · fichier d’autorité (Library of Congress n2000000001)', 0.35]
  ]
  const homonyms = (rows = HOMONYMS): ModuleFinding[] =>
    rows.map(([site, url, value, confidence]) => finding('person_candidate', value, url, confidence, site))

  it('homonymes : 7 fiches au même nom (4 sources) donnent 7 lignes, et la sortie de l’une ne masque pas les autres', () => {
    const seed = personSeed()
    const plan = planModuleRun(seed, run([...homonyms(), summary('2026-11-22 14:02', 7)]), [seed], 'bob', {
      moduleNames: PN_NAMES
    })
    expect(plan.nodes).toEqual([])
    expect(plan.cardNodes).toHaveLength(1)
    const card = plan.cardNodes[0]
    const items = card.results!.items
    // Autant de lignes que de fiches à la source : aucune ne disparaît.
    expect(items.map((item) => ({ site: item.site, url: item.url, title: item.title }))).toEqual(
      HOMONYMS.map(([site, url, value]) => ({ site, url, title: value }))
    )
    expect(new Set(items.map((item) => item.url)).size).toBe(7)
    expect(plan.skipped).toBe(0)
    // Le titre de la fiche et la synthèse de la liste annoncent le même nombre.
    expect(card.title).toContain('7 candidats')
    expect(plan.seedFields).toEqual([])
    expect(card.results!.summary).toBe(
      '2026-11-22 14:02 UTC — candidats, homonymes possibles : 9 sources interrogées · 7 candidats'
    )
    // Sortir UNE fiche ne fait pas passer ses homonymes pour « déjà sur le tableau ».
    const seedAfter = withSeedFields(seed, plan)
    const board = applyPlan([seedAfter], plan)
    const out = promoteResultItems(card, [items[3].id], board, pairsOf(plan.cardEdges), 'bob')
    expect(out.promoted).toBe(1)
    const index = boardEntityIndex([...board, ...out.nodes])
    expect(resultItemState(items[3], index)).toEqual({ state: 'onBoard', nodeId: promotedNodeId(items[3].id) })
    for (const other of [items[0], items[4], items[5], items[6]]) {
      expect(resultItemState(other, index).state).not.toBe('onBoard')
    }
    // Relance identique : mêmes 7 lignes, rien à réécrire.
    const again = planModuleRun(seedAfter, run(homonyms()), board, 'bob', { moduleNames: PN_NAMES })
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toEqual([])
    expect(again.listedKnown).toBe(7)
  })

  it('même texte, liens différents (module qui ne distinguerait pas ses fiches) : la perte est comptée, jamais silencieuse', () => {
    // Avant la revue finale, person_name_search rendait ce texte pour trois fiches
    // différentes : une seule ligne restait et rien ne le disait (« 0 ignoré »).
    const same = 'Jean Martin · fichier d’autorité'
    const rows: typeof HOMONYMS = [
      ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000001z', same, 0.35],
      ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000002z', same, 0.35],
      ['data.bnf.fr', 'https://data.bnf.fr/ark:/12148/cb100000003z', same, 0.35]
    ]
    const seed = personSeed()
    const plan = planModuleRun(seed, run(homonyms(rows)), [seed], 'bob', { moduleNames: PN_NAMES })
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.cardNodes[0].results!.items).toHaveLength(1)
    // Les deux fiches qui ne peuvent pas être rangées sont comptées « ignorées ».
    expect(plan.skipped).toBe(2)
    // Le MÊME résultat rendu deux fois (même texte, même lien) n'est pas une perte.
    const twice = planModuleRun(seed, run(homonyms([rows[0], rows[0]])), [seed], 'bob', { moduleNames: PN_NAMES })
    expect(twice.cardNodes[0].results!.items).toHaveLength(1)
    expect(twice.skipped).toBe(0)
  })

  it('sortie d’une ligne (geste de l’utilisateur) : fiche « registre public », lien libellé « candidats », personne intacte', () => {
    // Le mot « candidats » doit rester dans le nom du module, dans les trois langues.
    expect(MARKET.name.fr).toContain('candidats')
    expect(MARKET.name.en).toContain('candidates')
    expect(MARKET.name.pl).toContain('kandydaci')
    // Le libellé écrit sur le tableau est le nom du MANIFESTE (modules:list) : il le porte aussi.
    const manifest = readFileSync(join(__dirname, '..', 'cosint', 'market', SLUG, 'manifest.yaml'), 'utf8')
    expect(/^name:\s*"?(.*?)"?\s*$/m.exec(manifest)?.[1]).toBe(MARKET.name.fr)
    const seed = personSeed()
    const plan = planModuleRun(seed, run([...candidates(2), summary('2026-11-17 14:02', 2)]), [seed], 'bob', {
      moduleNames: PN_NAMES
    })
    const seedAfter = withSeedFields(seed, plan)
    const board = applyPlan([seedAfter], plan)
    const card = plan.cardNodes[0]
    const item = card.results!.items[0]
    const out = promoteResultItems(card, [item.id], board, pairsOf(plan.cardEdges), 'bob')
    expect(out.promoted).toBe(1)
    expect(out.seedMissing).toBe(false)
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]).toMatchObject({
      id: promotedNodeId(item.id),
      entityType: 'public_record',
      title: CANDIDATES[0][2],
      tags: ['module:person_name_search']
    })
    expect(out.edges).toHaveLength(1)
    expect(out.edges[0]).toMatchObject({
      id: promotedEdgeId(item.id),
      source: seed.id,
      target: promotedNodeId(item.id),
      relationType: 'associated',
      label: 'Recherche par nom (candidats)'
    })
    // La sortie ne prévoit que des nœuds et des liens neufs : aucune écriture sur la personne.
    expect(out.nodes.every((node) => node.id !== seed.id)).toBe(true)
    // Après la sortie : la ligne est « sur le tableau » ; une relance ne recrée ni fiche ni lien.
    const after = [...board, ...out.nodes]
    expect(resultItemState(item, boardEntityIndex(after))).toEqual({ state: 'onBoard', nodeId: promotedNodeId(item.id) })
    const again = planModuleRun(seedAfter, run([...candidates(2), summary('2026-11-17 14:02', 2)]), after, 'bob', {
      moduleNames: PN_NAMES,
      existingEdges: pairsOf([...plan.cardEdges, ...out.edges])
    })
    expect(again.nodes).toEqual([])
    expect(again.edges).toEqual([])
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toEqual([])
    expect(again.seedFields).toEqual([])
  })

  it('un rapport de comptes (account_profile) n’est pas touché par les types toujours listés', () => {
    const seed = seedNode()
    const few = planModuleRun(seed, report(profiles(1)), [seed], 'bob', { moduleNames: NAMES })
    expect(few.cardNodes).toEqual([])
    expect(few.nodes).toHaveLength(1)
    expect(few.nodes[0].entityType).toBe('account_profile')
    const six = planModuleRun(seed, report(profiles(6)), [seed], 'bob', { moduleNames: NAMES })
    expect(six.cardNodes).toEqual([])
    expect(six.nodes).toHaveLength(6)
    expect(six.edges).toHaveLength(6)
    // Identique au plan sans regroupement (aucune liste, mêmes fiches).
    const base = moduleResultsToGraph(seed, report(profiles(6)), [seed], 'bob', { moduleNames: NAMES })
    expect(six.nodes.map(shape)).toEqual(base.nodes.map(shape))
    expect(six.listed).toEqual([])
    // Dans un même rapport, les candidats sont listés et les comptes restent des fiches.
    const accounts = report(profiles(2))
    const mixed: LookupReport = {
      ...accounts,
      outcomes: [...accounts.outcomes, ...nativeReport(SLUG, candidates(1), { kind: 'meta', value: 'x' }).outcomes]
    }
    const both = planModuleRun(seed, mixed, [seed], 'bob', { moduleNames: { ...NAMES, ...PN_NAMES } })
    expect(both.nodes.map((n) => n.entityType)).toEqual(['account_profile', 'account_profile'])
    expect(both.cardNodes).toHaveLength(1)
    expect(both.cardNodes[0].results!.type).toBe('public_record')
  })
})

describe('titre de la fiche des candidats (nom au pluriel du type public_record)', () => {
  it('« candidats » / « candidates » / « kandydaci », jamais le repli « résultats »', () => {
    setLocale('fr')
    expect(resultsCardTitle('Recherche par nom (candidats)', 'public_record', 3)).toContain('3 candidats')
    setLocale('en')
    expect(resultsCardTitle('Name search (candidates)', 'public_record', 3)).toContain('3 candidates')
    setLocale('pl')
    expect(resultsCardTitle('X', 'public_record', 3)).toContain('3 kandydaci')
    setLocale('fr')
    // Un type sans nom propre garde le repli.
    expect(resultsCardTitle('X', 'wallet', 2)).toContain('résultats')
  })
})
