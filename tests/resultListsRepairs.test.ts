/**
 * v2.0 — résultats regroupés : défauts relevés par la revue, un test par correctif
 * (chacun échoue sans le correctif correspondant de lib/resultLists ou lib/moduleResults).
 *
 *  1. plafond d'une sortie atteint entre un profil et ses détails ;
 *  2. relance après la sortie d'une ligne : ses détails restent dans la liste ;
 *  3. détail commun à plusieurs profils réels : un lien par profil à la sortie ;
 *  4. budget de caractères respecté aussi par la mise à jour d'une ligne connue ;
 *  5. message d'une relance quand des lignes ont été sorties.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardEdgeData, BoardNodeData, ModuleResultItem } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { moduleResultsToGraph, summarizeModuleRun } from '@/lib/moduleResults'
import {
  boardEntityIndex,
  mergeResultList,
  planModuleRun,
  promoteResultItems,
  resultItemState,
  type IncomingResults,
  type ModuleRunPlan
} from '@/lib/resultLists'
import {
  cloneResultList,
  RESULT_LIST_MAX_CHARS,
  RESULT_PARENTS_MAX,
  RESULT_PROMOTE_MAX_NODES,
  resultItemChars,
  resultListToJson,
  sanitizeResultList
} from '@/lib/resultListModel'
import { remapClip } from '@/lib/clipboard'
import { setLocale } from '@/i18n'

const NAMES = { addon_sherlock: 'Sherlock', addon_maigret: 'Maigret' }
const purl = (i: number): string => `https://site${i}.example/alice`

function finding(field: string, value: string, url = '', confidence = 0.7, site = ''): ModuleFinding {
  return { site, url, field, value, confidence, source: 'x@1.0.0', fetchedAt: '2026-11-09T10:00:00Z' }
}

function report(findings: ModuleFinding[], slug = 'addon_maigret'): LookupReport {
  return {
    target: { kind: 'username', value: 'alice' },
    runId: 'run-1',
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [{ slug, version: '1.0.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }]
  }
}

function seedNode(type = 'username', title = 'alice'): BoardNodeData {
  return makeEntityNode({ entityType: type, x: 100, y: 100, title }, 'alice')
}

/** Tableau après écriture d'un plan de recherche (ce que ferait applyReport). */
function applyPlan(existing: BoardNodeData[], plan: ModuleRunPlan): BoardNodeData[] {
  const next = existing.map((node) => {
    const update = plan.cardUpdates.find((u) => u.id === node.id)
    return update ? { ...node, results: update.results, title: update.title ?? node.title } : node
  })
  return [...next, ...plan.nodes, ...plan.cardNodes]
}

const pairsOf = (edges: BoardEdgeData[]): Array<{ source: string; target: string }> =>
  edges.map((edge) => ({ source: edge.source, target: edge.target }))

/** Profils Maigret : chacun avec un nom, un pseudo et un champ « détail ». */
function maigret(count: number): ModuleFinding[] {
  const out: ModuleFinding[] = []
  for (let i = 0; i < count; i++) {
    out.push(finding('profile_url', purl(i), purl(i), 0.7, `Site${i}`))
    out.push(finding('full_name', `Alice Martin ${i}`, purl(i)))
    out.push(finding('username', `alice_${i}`, purl(i)))
    out.push(finding('followers_count', `${i}00`, purl(i)))
  }
  return out
}

beforeEach(() => setLocale('fr'))

describe('sortie de lignes — une ligne sort en entier ou pas du tout', () => {
  it('plafond atteint entre un profil et ses détails : la ligne ENTIÈRE reste disponible', () => {
    const seed = seedNode()
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 25; i++) {
      findings.push(finding('profile_url', purl(i), purl(i)))
      findings.push(finding('full_name', `Alice ${i}`, purl(i)))
      if (i > 0) findings.push(finding('username', `al_${i}`, purl(i)))
    }
    const plan = planModuleRun(seed, report(findings), [seed], 'bob', { moduleNames: NAMES })
    const card = plan.cardNodes[0]
    const board = [seed, card]
    const ids = card.results!.items.map((item) => item.id)
    const out = promoteResultItems(card, ids, board, pairsOf(plan.cardEdges), 'bob')

    // Ligne 0 : 2 fiches ; lignes 1 à 19 : 3 fiches → 59. La ligne 20 (3 fiches) ne tient pas.
    expect(out.nodes.length).toBeLessThanOrEqual(RESULT_PROMOTE_MAX_NODES)
    expect(out.promoted).toBe(20)
    // `capped` ne compte que des LIGNES, toutes encore dans la liste.
    expect(out.capped).toBe(5)
    const after = [...board, ...out.nodes]
    const index = boardEntityIndex(after)
    const states = card.results!.items.map((item) => resultItemState(item, index).state)
    expect(states.filter((state) => state === 'available')).toHaveLength(out.capped)
    // Toute ligne « sur le tableau » y a TOUS ses détails.
    card.results!.items.forEach((item, i) => {
      if (states[i] !== 'onBoard') return
      for (const child of item.children ?? []) {
        expect(after.some((node) => node.entityType === child.type && node.title === child.title)).toBe(true)
      }
    })
    // L'action suivante sort le reste, détails compris.
    const rest = promoteResultItems(card, ids, after, pairsOf([...plan.cardEdges, ...out.edges]), 'bob')
    expect(rest).toMatchObject({ promoted: 5, alreadyOnBoard: 20, capped: 0 })
    expect(rest.nodes).toHaveLength(15)
  })

  it('première ligne plus grosse que le plafond : elle sort quand même entière ; plafond nul : rien', () => {
    const seed = seedNode()
    const plan = planModuleRun(seed, report(maigret(8)), [seed], 'bob', { moduleNames: NAMES })
    const card = plan.cardNodes[0]
    const ids = card.results!.items.map((item) => item.id)
    const out = promoteResultItems(card, ids, [seed, card], [], 'bob', { maxNodes: 2 })
    expect(out.promoted).toBe(1)
    expect(out.nodes).toHaveLength(3)
    expect(out.capped).toBe(7)
    const none = promoteResultItems(card, ids, [seed, card], [], 'bob', { maxNodes: 0 })
    expect(none).toMatchObject({ promoted: 0, capped: 8, nodes: [] })
  })
})

describe('relance après la sortie d’une ligne', () => {
  it('les détails de la ligne sortie restent dans la liste, rien n’est réécrit', () => {
    const seed = seedNode()
    const first = planModuleRun(seed, report(maigret(10)), [seed], 'bob', { moduleNames: NAMES })
    let board = applyPlan([seed], first)
    const card = first.cardNodes[0]
    const line = card.results!.items[0]
    expect(line.extras).toEqual([{ label: 'Followers count', value: '000' }])
    expect(line.children?.map((child) => child.type)).toEqual(['person', 'username'])

    const out = promoteResultItems(card, [line.id], board, pairsOf(first.cardEdges), 'bob')
    expect(out.nodes).toHaveLength(3)
    board = [...board, ...out.nodes]
    const edges = [...first.cardEdges, ...out.edges]

    const again = planModuleRun(seed, report(maigret(10)), board, 'bob', { moduleNames: NAMES, existingEdges: edges })
    // Rien de nouveau : ni fiche, ni lien, ni réécriture de la liste (pas de pas d'annulation).
    expect(again.nodes).toEqual([])
    expect(again.edges).toEqual([])
    expect(again.cardNodes).toEqual([])
    expect(again.cardUpdates).toEqual([])
    expect(again.listedKnown).toBe(10)

    // Fiches sorties supprimées : ressortir la ligne recrée les MÊMES trois fiches.
    const cleared = board.filter((node) => !out.nodes.some((gone) => gone.id === node.id))
    const second = promoteResultItems(card, [line.id], cleared, pairsOf(first.cardEdges), 'bob')
    const shape = (node: BoardNodeData): unknown => ({
      type: node.entityType,
      title: node.title,
      fields: node.fields.map((field) => `${field.label}=${field.value}`)
    })
    expect(second.nodes.map(shape)).toEqual(out.nodes.map(shape))
  })

  it('fusion : une ligne « déjà sur le tableau » ne rafraîchit que site, lien et confiance', () => {
    const known: ModuleResultItem = {
      id: 'line-1',
      type: 'account_profile',
      title: purl(1),
      site: 'Site1',
      url: purl(1),
      confidence: 70,
      extras: [{ label: 'Followers count', value: '100' }],
      children: [{ type: 'person', title: 'Alice Martin', confidence: 70 }],
      from: 'pivot-1',
      parents: ['pivot-2']
    }
    const base: IncomingResults = {
      slug: 'addon_maigret',
      tool: 'Maigret',
      seedId: 'seed',
      type: 'account_profile',
      items: [known],
      truncated: 0,
      partial: false
    }
    const current = sanitizeResultList(JSON.parse(JSON.stringify(resultListToJson(mergeResultList(null, base, 1).list))))!
    const bare: ModuleResultItem = { id: 'x', type: 'account_profile', title: purl(1), site: 'Site1', url: purl(1), confidence: 70 }

    const unchanged = mergeResultList(current, { ...base, items: [bare], shallow: new Set(['x']) }, 2)
    expect(unchanged).toMatchObject({ changed: false, updated: 0, known: 1 })

    const refreshed = mergeResultList(current, { ...base, items: [{ ...bare, confidence: 90 }], shallow: new Set(['x']) }, 3)
    expect(refreshed).toMatchObject({ changed: true, updated: 1 })
    expect(refreshed.list.items[0]).toEqual({ ...known, confidence: 90 })

    // Sans la marque, la ligne entrante remplace bien la ligne connue (relance ordinaire).
    const replaced = mergeResultList(current, { ...base, items: [bare] }, 4)
    expect(replaced.list.items[0].children).toBeUndefined()
  })
})

describe('détail commun à plusieurs profils réels', () => {
  it('la ligne garde tous ses parents réels : un lien par profil à la sortie', () => {
    const seed = seedNode('person', 'Alice')
    const findings: ModuleFinding[] = []
    for (let i = 0; i < 5; i++) {
      findings.push(finding('profile_url', purl(i), purl(i)))
      findings.push(finding('username', 'shared_nick', purl(i)))
      findings.push(finding('username', `nick_${i}_a`, purl(i)))
      findings.push(finding('username', `nick_${i}_b`, purl(i)))
    }
    // Référence : sans regroupement, le pseudo commun reçoit un lien de chaque profil.
    const plain = moduleResultsToGraph(seed, report(findings), [seed], 'bob', { moduleNames: NAMES })
    const shared = plain.nodes.find((node) => node.title === 'shared_nick')!
    expect(plain.edges.filter((edge) => edge.target === shared.id)).toHaveLength(5)

    const plan = planModuleRun(seed, report(findings), [seed], 'bob', { moduleNames: NAMES })
    // 5 profils (vraies fiches) ; 11 pseudos → une liste.
    expect(plan.nodes.map((node) => node.entityType)).toEqual(Array(5).fill('account_profile'))
    const card = plan.cardNodes[0]
    expect(card.results!.items).toHaveLength(11)
    const line = card.results!.items.find((item) => item.title === 'shared_nick')!
    const profileIds = plan.nodes.map((node) => node.id)
    expect([line.from, ...(line.parents ?? [])]).toEqual(profileIds)

    const board = [seed, ...plan.nodes, card]
    const out = promoteResultItems(card, [line.id], board, pairsOf([...plan.edges, ...plan.cardEdges]), 'bob')
    expect(out.nodes).toHaveLength(1)
    expect(out.edges.map((edge) => edge.source).sort()).toEqual([...profileIds].sort())
    expect(out.edges.every((edge) => edge.target === out.nodes[0].id)).toBe(true)

    // Un profil supprimé entre-temps : pas de lien vers lui, les autres restent.
    const fewer = board.filter((node) => node.id !== profileIds[2])
    const partial = promoteResultItems(card, [line.id], fewer, [], 'bob')
    expect(partial.edges.map((edge) => edge.source).sort()).toEqual(profileIds.filter((_, i) => i !== 2).sort())
  })

  it('parents : bornés à la lecture, conservés par la copie, remappés au collage', () => {
    const raw = {
      v: 1,
      slug: 'addon_maigret',
      tool: 'Maigret',
      seedId: 'seed',
      type: 'username',
      autoTitle: 't',
      items: [
        {
          id: 'line-1',
          title: 'nick',
          from: 'p0',
          parents: ['p0', 'p1', 'p1', 42, '', 'x'.repeat(65), ...Array.from({ length: 20 }, (_, i) => `q${i}`)]
        },
        { id: 'line-2', title: 'old' }
      ],
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 1
    }
    const list = sanitizeResultList(raw)!
    expect(list.items[0].parents).toHaveLength(RESULT_PARENTS_MAX)
    expect(list.items[0].parents?.slice(0, 2)).toEqual(['p1', 'q0'])
    expect(Object.isFrozen(list.items[0].parents)).toBe(true)
    // Une liste écrite avant ce champ se lit sans lui.
    expect(list.items[1].parents).toBeUndefined()
    const copy = cloneResultList(list)
    expect(copy.items[0].parents).toEqual(list.items[0].parents)
    expect(resultItemChars(list.items[0])).toBeGreaterThan(resultItemChars({ ...list.items[0], parents: undefined }))

    const card = makeEntityNode({ entityType: 'generic_other', x: 0, y: 0, title: 't', fields: [] }, 'a')
    card.results = list
    const pivot = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: purl(1) }, 'a')
    pivot.id = 'p1'
    const pasted = remapClip({ nodes: [card, pivot], edges: [] }, { dx: 10, dy: 10 }, 'bob', 5)
    const pastedCard = pasted.nodes.find((node) => node.results)!
    const pastedPivot = pasted.nodes.find((node) => !node.results)!
    expect(pastedPivot.id).not.toBe('p1')
    expect(pastedCard.results!.items[0].parents?.[0]).toBe(pastedPivot.id)
    expect(pastedCard.results!.items[0].parents?.[1]).toBe('q0')
  })
})

describe('budget de caractères — mise à jour d’une ligne connue', () => {
  it('une relance plus chargée ne fait jamais dépasser le budget : rien n’est perdu à la relecture', () => {
    const lines = (extras: number): ModuleResultItem[] =>
      Array.from({ length: 400 }, (_, i) => ({
        id: `id-${i}`,
        type: 'account_profile',
        title: purl(i),
        site: 'S',
        url: purl(i),
        confidence: 50,
        extras: Array.from({ length: extras }, (_, k) => ({ label: `L${k}`, value: 'v'.repeat(500) }))
      }))
    const incoming = (items: ModuleResultItem[]): IncomingResults => ({
      slug: 'addon_maigret',
      tool: 'Maigret',
      seedId: 'seed',
      type: 'account_profile',
      items,
      truncated: 0,
      partial: false
    })
    const reread = (list: Parameters<typeof resultListToJson>[0]) =>
      sanitizeResultList(JSON.parse(JSON.stringify(resultListToJson(list))))!

    const first = mergeResultList(null, incoming(lines(1)), 1)
    expect(first.list.items).toHaveLength(400)
    const second = mergeResultList(reread(first.list), incoming(lines(3)), 2)
    const chars = second.list.items.reduce((sum, item) => sum + resultItemChars(item), 0)
    expect(chars).toBeLessThanOrEqual(RESULT_LIST_MAX_CHARS)
    // Les lignes non rafraîchies faute de place sont annoncées…
    expect(second.updated).toBeGreaterThan(0)
    expect(second.dropped).toBe(400 - second.updated)
    expect(second.list.dropped).toBe(second.dropped)
    // …et la liste relue est celle qui a été écrite : 400 lignes, titre exact.
    const back = reread(second.list)
    expect(back.items).toHaveLength(400)
    expect(back.autoTitle).toBe('Maigret — 400 comptes')
  })
})

describe('message d’une relance', () => {
  it('lignes sorties puis relance : « tout est déjà sur le tableau » n’est plus annoncé', () => {
    const seed = seedNode()
    const profiles = Array.from({ length: 40 }, (_, i) => finding('profile_url', purl(i), purl(i), 0.5, `Site${i}`))
    const first = planModuleRun(seed, report(profiles, 'addon_sherlock'), [seed], 'bob', { moduleNames: NAMES })
    let board = applyPlan([seed], first)
    const card = first.cardNodes[0]
    const out = promoteResultItems(
      card,
      card.results!.items.slice(0, 3).map((item) => item.id),
      board,
      pairsOf(first.cardEdges),
      'bob'
    )
    board = [...board, ...out.nodes]
    const again = planModuleRun(seed, report(profiles, 'addon_sherlock'), board, 'bob', {
      moduleNames: NAMES,
      existingEdges: [...first.cardEdges, ...out.edges]
    })
    expect(again.alreadyPresent).toBe(3)
    expect(again.listedKnown).toBe(40)
    expect(again.cardUpdates).toEqual([])
    const summary = summarizeModuleRun(again, 'alice')
    expect(summary.kind).toBe('info')
    expect(summary.message).toBe(
      'Rien de nouveau pour « alice » : tout est déjà dans la liste de résultats ou sur le tableau.'
    )
  })
})
