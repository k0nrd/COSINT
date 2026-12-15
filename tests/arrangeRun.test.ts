/**
 * v2.0 — rangement automatique : partie pure du branchement de l'interface
 * (flow/arrangeRun.ts, src/shared/arrangeModes.ts ; §3.3, §6.3-2 à 6.3-5).
 *
 * Aucun moteur ici : les `ArrangeResult` sont fabriqués à la main (faux arrangeur). Exception :
 * le bloc « relecture U4 » passe par `arrangeBoard` (mode `event` sans date et « Désencombrer »,
 * deux chemins qui n'appellent pas le moteur géométrique quand rien n'est à ranger).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import { arrangeBoard } from '@/lib/arrange'
import type { BoardEdgeData, BoardNodeData } from '@/types'
import {
  ARRANGE_MODES,
  arrangeModeFromAction,
  isArrangeMode,
  type ArrangeMenuAction,
  type ArrangeModeId
} from '@shared/arrangeModes'
import {
  buildArrangeInput,
  canUndoOrClosePreview,
  countArrangeCandidates,
  fileMimeOf,
  planArrange,
  shortcutBlockedByFocus,
  undoOrClosePreview,
  SHORTCUT_BAR_SELECTOR,
  SHORTCUT_FIELD_SELECTOR
} from '@/flow/arrangeRun'
import { setLocale, t } from '@/i18n'

const HASH = 'abcdefABCDEF0123456789'

function node(id: string, kind: BoardNodeData['kind'], extra: Partial<BoardNodeData> = {}): BoardNodeData {
  return {
    id,
    kind,
    x: 10,
    y: 20,
    width: 260,
    height: 118,
    content: '',
    title: id,
    color: '#888888',
    tags: [],
    fields: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    createdBy: 'u',
    ...extra
  } as BoardNodeData
}

function edge(id: string, source: string, target: string): BoardEdgeData {
  return { id, source, target } as BoardEdgeData
}

const EDGES = [edge('e1', 'a', 'b'), edge('e2', 'b', 'c'), edge('e3', 'c', 'd'), edge('hidden', 'a', 'x')]

describe('modes partagés (src/shared/arrangeModes.ts)', () => {
  it('les 7 actions du menu natif donnent leur mode (T-0019 : event, declutter)', () => {
    expect(ARRANGE_MODES).toEqual(['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'])
    for (const mode of ARRANGE_MODES) {
      const action: ArrangeMenuAction = `auto-arrange:${mode}`
      expect(arrangeModeFromAction(action)).toBe(mode)
      expect(isArrangeMode(mode)).toBe(true)
    }
  })

  it('toute autre action → null', () => {
    for (const action of ['auto-arrange', 'auto-arrange:', 'auto-arrange:x', 'auto-arrange:smart ', 'export-png', '']) {
      expect(arrangeModeFromAction(action)).toBeNull()
    }
    expect(isArrangeMode('Smart')).toBe(false)
    expect(isArrangeMode(1)).toBe(false)
  })

  it('ArrangeModeId (partagé) est exactement ArrangeMode (lib/arrange)', () => {
    expectTypeOf<ArrangeModeId>().toEqualTypeOf<ArrangeMode>()
  })
})

describe('planArrange — messages, question, écriture', () => {
  it('rien à ranger : un message selon la raison (T-0019 : aucune date d’événement)', () => {
    const cases: Array<[ArrangeResult, string]> = [
      [{ kind: 'nothing', reason: 'tooFew' }, 'arrange.nothingAny'],
      [{ kind: 'nothing', reason: 'filtered' }, 'arrange.nothingFiltered'],
      [{ kind: 'nothing', reason: 'noLinked' }, 'arrange.nothing'],
      [{ kind: 'nothing', reason: 'noEventDates' }, 'arrange.nothingEventDates'],
      // Relecture U4 : avec une sélection, seule elle a été examinée.
      [{ kind: 'nothing', reason: 'noEventDates', selection: true }, 'arrange.nothingEventDatesSelection']
    ]
    for (const [result, key] of cases) {
      const outcome = planArrange(result, EDGES, 'Ctrl + Z')
      expect(outcome.toasts).toEqual([{ key, level: 'info' }])
      expect(outcome.confirm).toBeNull()
      expect(outcome.apply).toBeNull()
    }
  })

  it('confirmation : rend les éléments sans lien et la variante, sans rien écrire', () => {
    const outcome = planArrange({ kind: 'confirm', unlinkedIds: ['n1', 'n2'], offerLinkedOnly: true }, EDGES, null)
    expect(outcome.confirm).toEqual({ unlinkedIds: ['n1', 'n2'], offerLinkedOnly: true })
    expect(outcome.apply).toBeNull()
    expect(outcome.toasts).toEqual([])
    const b = planArrange({ kind: 'confirm', unlinkedIds: ['n1'], offerLinkedOnly: false }, EDGES, null)
    expect(b.confirm?.offerLinkedOnly).toBe(false)
  })

  it('déjà rangé : arrange.tidy ; retenus par leur zone : arrange.keptInZone seul', () => {
    const tidy = planArrange({ kind: 'arranged', moves: [], kept: 0, scopeIds: ['a', 'b'], selection: false }, EDGES, 'Ctrl + Z')
    expect(tidy.toasts).toEqual([{ key: 'arrange.tidy', level: 'info' }])
    expect(tidy.apply).toBeNull()
    const kept = planArrange({ kind: 'arranged', moves: [], kept: 3, scopeIds: ['a', 'b'], selection: false }, EDGES, 'Ctrl + Z')
    expect(kept.toasts).toEqual([{ key: 'arrange.keptInZone', params: { count: 3 }, level: 'info' }])
    expect(kept.apply).toBeNull()
  })

  it('rangé : un seul apply, arrange.done avec {undo} (ou sans raccourci), zone signalée en plus', () => {
    const result: ArrangeResult = {
      kind: 'arranged',
      moves: [
        { id: 'a', x: 0, y: 0 },
        { id: 'c', x: 22, y: 44 }
      ],
      kept: 2,
      scopeIds: ['c', 'a', 'b'],
      selection: true
    }
    const outcome = planArrange(result, EDGES, 'Ctrl + Z')
    expect(outcome.toasts).toEqual([
      { key: 'arrange.keptInZone', params: { count: 2 }, level: 'info' },
      { key: 'arrange.done', params: { count: 2, undo: 'Ctrl + Z' }, level: 'success' }
    ])
    expect(outcome.confirm).toBeNull()
    expect(outcome.apply).toEqual({
      moves: [
        { id: 'a', x: 0, y: 0 },
        { id: 'c', x: 22, y: 44 }
      ],
      // TOUS les liens touchant un élément déplacé, masqués compris (e3 : c → d ; hidden : a → x).
      resetEdgeIds: ['e1', 'e2', 'e3', 'hidden'],
      fitIds: ['c', 'a', 'b']
    })
    const noUndo = planArrange(result, EDGES, null)
    expect(noUndo.toasts[1]).toEqual({ key: 'arrange.doneNoShortcut', params: { count: 2 }, level: 'success' })
  })

  it('liens dont aucun bout ne bouge : tracé conservé', () => {
    const outcome = planArrange(
      { kind: 'arranged', moves: [{ id: 'd', x: 0, y: 0 }], kept: 0, scopeIds: ['d'], selection: false },
      EDGES,
      null
    )
    expect(outcome.apply?.resetEdgeIds).toEqual(['e3'])
  })

  it('mode date : arrange.doneByAdded avec {columns}, {unit} et {note}', () => {
    setLocale('fr')
    const base = {
      kind: 'arranged' as const,
      moves: [{ id: 'a', x: 0, y: 0 }],
      kept: 0,
      scopeIds: ['a', 'b'],
      selection: false
    }
    const withUnknown = planArrange({ ...base, added: { unit: 'week', columns: 4, unknown: true } }, EDGES, 'Ctrl + Z')
    expect(withUnknown.toasts).toEqual([
      {
        key: 'arrange.doneByAdded',
        params: { count: 1, columns: 4, unit: t('arrange.unit.week'), note: t('arrange.unknownNote'), undo: 'Ctrl + Z' },
        level: 'success'
      }
    ])
    const text = t(withUnknown.toasts[0].key, withUnknown.toasts[0].params)
    expect(text).toBe('1 élément(s) rangé(s) en 4 colonne(s) par semaine, la dernière pour les dates inconnues — Ctrl + Z pour annuler')
    const known = planArrange({ ...base, added: { unit: 'day', columns: 3, unknown: false } }, EDGES, null)
    expect(known.toasts).toEqual([
      {
        key: 'arrange.doneByAddedNoShortcut',
        params: { count: 1, columns: 3, unit: t('arrange.unit.day'), note: '' },
        level: 'success'
      }
    ])
    expect(t(known.toasts[0].key, known.toasts[0].params)).toBe('1 élément(s) rangé(s) en 3 colonne(s) par jour')
  })

  // T-0019 : mode « Par date de l'événement » — même message, note propre aux éléments sans date.
  it('mode événement : arrange.doneByAdded, unité (année comprise) et note des éléments sans date', () => {
    setLocale('fr')
    const base = {
      kind: 'arranged' as const,
      moves: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 132, y: 0 }
      ],
      kept: 0,
      scopeIds: ['a', 'b', 'c'],
      selection: false
    }
    const withUndated = planArrange({ ...base, event: { unit: 'year', columns: 3, undated: 2 } }, EDGES, 'Ctrl + Z')
    expect(withUndated.toasts).toEqual([
      {
        key: 'arrange.doneByAdded',
        params: {
          count: 2,
          columns: 3,
          unit: t('arrange.unit.year'),
          note: t('arrange.undatedNote', { undated: 2 }),
          undo: 'Ctrl + Z'
        },
        level: 'success'
      }
    ])
    expect(t(withUndated.toasts[0].key, withUndated.toasts[0].params)).toBe(
      '2 élément(s) rangé(s) en 3 colonne(s) par année, la dernière pour 2 élément(s) sans date — Ctrl + Z pour annuler'
    )
    expect(withUndated.apply?.moves).toEqual(base.moves)
    expect(withUndated.apply?.fitIds).toEqual(['a', 'b', 'c'])
    // Tous datés : pas de note ; sans raccourci : variante sans {undo}.
    const dated = planArrange({ ...base, event: { unit: 'month', columns: 2, undated: 0 } }, EDGES, null)
    expect(dated.toasts).toEqual([
      {
        key: 'arrange.doneByAddedNoShortcut',
        params: { count: 2, columns: 2, unit: t('arrange.unit.month'), note: '' },
        level: 'success'
      }
    ])
    expect(t(dated.toasts[0].key, dated.toasts[0].params)).toBe('2 élément(s) rangé(s) en 2 colonne(s) par mois')
    // Éléments retenus par leur zone : message de zone en plus, inchangé.
    const kept = planArrange({ ...base, kept: 1, event: { unit: 'day', columns: 1, undated: 0 } }, EDGES, null)
    expect(kept.toasts[0]).toEqual({ key: 'arrange.keptInZone', params: { count: 1 }, level: 'info' })
    expect(kept.toasts[1].key).toBe('arrange.doneByAddedNoShortcut')
  })

  // T-0019 : « Désencombrer » — messages propres, « rien ne se chevauche » au lieu de « déjà rangé ».
  it('Désencombrer : arrange.declutterDone (ou sans raccourci), declutterTidy, keptInZone inchangé', () => {
    setLocale('fr')
    const result: ArrangeResult = {
      kind: 'arranged',
      moves: [
        { id: 'a', x: 22, y: 44 },
        { id: 'c', x: 66, y: 88 }
      ],
      kept: 0,
      scopeIds: ['a', 'c'],
      selection: false,
      declutter: true
    }
    const done = planArrange(result, EDGES, 'Ctrl + Z')
    expect(done.toasts).toEqual([{ key: 'arrange.declutterDone', params: { count: 2, undo: 'Ctrl + Z' }, level: 'success' }])
    expect(t(done.toasts[0].key, done.toasts[0].params)).toBe('2 élément(s) écarté(s) — Ctrl + Z pour annuler')
    expect(done.apply).toEqual({
      moves: [
        { id: 'a', x: 22, y: 44 },
        { id: 'c', x: 66, y: 88 }
      ],
      resetEdgeIds: ['e1', 'e2', 'e3', 'hidden'],
      fitIds: ['a', 'c']
    })
    const noUndo = planArrange(result, EDGES, null)
    expect(noUndo.toasts).toEqual([{ key: 'arrange.declutterDoneNoShortcut', params: { count: 2 }, level: 'success' }])
    // Rien ne se chevauche : « rien à écarter », aucune écriture.
    const tidy = planArrange({ ...result, moves: [], scopeIds: [] }, EDGES, 'Ctrl + Z')
    expect(tidy.toasts).toEqual([{ key: 'arrange.declutterTidy', level: 'info' }])
    expect(tidy.apply).toBeNull()
    // Retenus en place (zone trop pleine) sans déplacement : seul le message de zone.
    const keptOnly = planArrange({ ...result, moves: [], kept: 2, scopeIds: ['x', 'y'] }, EDGES, 'Ctrl + Z')
    expect(keptOnly.toasts).toEqual([{ key: 'arrange.keptInZone', params: { count: 2 }, level: 'info' }])
    expect(keptOnly.apply).toBeNull()
    // Retenus ET déplacés : les deux messages.
    const both = planArrange({ ...result, kept: 1 }, EDGES, null)
    expect(both.toasts).toEqual([
      { key: 'arrange.keptInZone', params: { count: 1 }, level: 'info' },
      { key: 'arrange.declutterDoneNoShortcut', params: { count: 2 }, level: 'success' }
    ])
    // Les autres modes gardent « déjà rangé ».
    const other = planArrange({ ...result, declutter: undefined, moves: [] }, EDGES, null)
    expect(other.toasts).toEqual([{ key: 'arrange.tidy', level: 'info' }])
    // Relecture U4 : avec une sélection, « aucun élément sélectionné ne chevauche un autre ».
    const tidySelection = planArrange({ ...result, moves: [], scopeIds: [], selection: true }, EDGES, 'Ctrl + Z')
    expect(tidySelection.toasts).toEqual([{ key: 'arrange.declutterTidySelection', level: 'info' }])
    expect(tidySelection.apply).toBeNull()
    expect(t(tidySelection.toasts[0].key)).toBe('Aucun élément sélectionné et visible ne chevauche un autre : rien à écarter.')
    // Sélection : les autres messages ne changent pas (retenus, écartés, autres modes).
    const keptSelection = planArrange({ ...result, moves: [], kept: 2, selection: true }, EDGES, null)
    expect(keptSelection.toasts).toEqual([{ key: 'arrange.keptInZone', params: { count: 2 }, level: 'info' }])
    const doneSelection = planArrange({ ...result, selection: true }, EDGES, null)
    expect(doneSelection.toasts).toEqual([{ key: 'arrange.declutterDoneNoShortcut', params: { count: 2 }, level: 'success' }])
    // T-0037 (décision du propriétaire, 09/12) : dans les autres modes, avec une sélection, rien ne
    // bouge → « La sélection est déjà rangée » (clé neuve) ; sans sélection, « le tableau » comme avant.
    const otherSelection = planArrange({ ...result, declutter: undefined, moves: [], selection: true }, EDGES, null)
    expect(otherSelection.toasts).toEqual([{ key: 'arrange.tidySelection', level: 'info' }])
    expect(otherSelection.apply).toBeNull()
    expect(t(otherSelection.toasts[0].key)).toBe('La sélection est déjà rangée : rien à déplacer.')
    // Des éléments retenus par leur zone : le message de zone suffit, avec ou sans sélection.
    const otherKept = planArrange({ ...result, declutter: undefined, moves: [], kept: 1, selection: true }, EDGES, null)
    expect(otherKept.toasts).toEqual([{ key: 'arrange.keptInZone', params: { count: 1 }, level: 'info' }])
  })

  // N-Q5-12 — Q5 (a) : zones agrandies par « Ranger » (`result.zoneSizes`).
  it('N-Q5-12 : zones agrandies → apply.zoneSizes en copie ; fitIds = scopeIds seulement ; count = moves', () => {
    const zoneSizes = [
      { id: 'z1', width: 5720, height: 5600 },
      { id: 'z2', width: 880, height: 704 }
    ]
    const result: ArrangeResult = {
      kind: 'arranged',
      moves: [
        { id: 'a', x: 0, y: 0 },
        { id: 'c', x: 22, y: 44 },
        { id: 'd', x: 66, y: 88 }
      ],
      kept: 0,
      scopeIds: ['a', 'c', 'd'],
      selection: false,
      zoneSizes
    }
    const outcome = planArrange(result, EDGES, 'Ctrl + Z')
    expect(outcome.toasts).toEqual([{ key: 'arrange.done', params: { count: 3, undo: 'Ctrl + Z' }, level: 'success' }])
    expect(outcome.confirm).toBeNull()
    expect(outcome.apply).toEqual({
      moves: [
        { id: 'a', x: 0, y: 0 },
        { id: 'c', x: 22, y: 44 },
        { id: 'd', x: 66, y: 88 }
      ],
      resetEdgeIds: ['e1', 'e2', 'e3', 'hidden'],
      // Le recadrage ne vise que les fiches, jamais les zones agrandies.
      fitIds: ['a', 'c', 'd'],
      zoneSizes: [
        { id: 'z1', width: 5720, height: 5600 },
        { id: 'z2', width: 880, height: 704 }
      ]
    })
    // Copie : ni le tableau ni ses objets ne sont ceux du résultat.
    const copy = outcome.apply!.zoneSizes!
    expect(copy).not.toBe(zoneSizes)
    copy.forEach((size, index) => expect(size).not.toBe(zoneSizes[index]))
    copy[0].width = 1
    expect(zoneSizes[0].width).toBe(5720)
  })

  it('N-Q5-12 : aucun déplacement mais une zone agrandie → apply non nul, arrange.done compte les zones', () => {
    const base = {
      kind: 'arranged' as const,
      moves: [],
      kept: 0,
      scopeIds: ['a', 'b'],
      selection: false,
      zoneSizes: [{ id: 'z', width: 900, height: 700 }]
    }
    const outcome = planArrange(base, EDGES, 'Ctrl + Z')
    expect(outcome.toasts).toEqual([{ key: 'arrange.done', params: { count: 1, undo: 'Ctrl + Z' }, level: 'success' }])
    expect(outcome.confirm).toBeNull()
    expect(outcome.apply).toEqual({
      moves: [],
      resetEdgeIds: [],
      fitIds: ['a', 'b'],
      zoneSizes: [{ id: 'z', width: 900, height: 700 }]
    })
    const noUndo = planArrange(base, EDGES, null)
    expect(noUndo.toasts).toEqual([{ key: 'arrange.doneNoShortcut', params: { count: 1 }, level: 'success' }])
    expect(noUndo.apply?.zoneSizes).toEqual([{ id: 'z', width: 900, height: 700 }])
    // Éléments retenus par leur zone en plus : les deux messages, et l'écriture des tailles.
    const kept = planArrange({ ...base, kept: 2 }, EDGES, 'Ctrl + Z')
    expect(kept.toasts).toEqual([
      { key: 'arrange.keptInZone', params: { count: 2 }, level: 'info' },
      { key: 'arrange.done', params: { count: 1, undo: 'Ctrl + Z' }, level: 'success' }
    ])
    expect(kept.apply?.zoneSizes).toEqual([{ id: 'z', width: 900, height: 700 }])
  })

  it('N-Q5-12 : sans zoneSizes (absent ou vide) → sorties identiques à aujourd’hui, pas de champ zoneSizes', () => {
    const moved: ArrangeResult = {
      kind: 'arranged',
      moves: [{ id: 'd', x: 0, y: 0 }],
      kept: 1,
      scopeIds: ['d'],
      selection: false
    }
    const withEmpty: ArrangeResult = { ...moved, zoneSizes: [] }
    for (const undo of ['Ctrl + Z', null]) {
      const expected = planArrange(moved, EDGES, undo)
      expect(expected.apply).not.toBeNull()
      expect(Object.keys(expected.apply!)).toEqual(['moves', 'resetEdgeIds', 'fitIds'])
      expect(planArrange(withEmpty, EDGES, undo)).toStrictEqual(expected)
    }
    // Rien ne bouge et aucune zone : « déjà rangé », sans écriture.
    const tidy = planArrange({ kind: 'arranged', moves: [], kept: 0, scopeIds: ['a'], selection: false, zoneSizes: [] }, EDGES, null)
    expect(tidy.toasts).toEqual([{ key: 'arrange.tidy', level: 'info' }])
    expect(tidy.apply).toBeNull()
  })
})

// T-0019, relecture U4 : avec au moins 2 éléments sélectionnés (hors zones et masqués), seule la
// sélection est examinée ; les messages « aucune date » et « rien ne se chevauche » le disent.
// Chaîne complète : buildArrangeInput → arrangeBoard → planArrange.
describe('T-0019 (relecture U4) — avec une sélection, les messages parlent de la sélection', () => {
  const D = Date.UTC(2024, 4, 1)

  function run(
    mode: ArrangeModeId,
    nodes: BoardNodeData[],
    selected: string[],
    hidden: string[] = []
  ): { result: ArrangeResult; toasts: ReturnType<typeof planArrange>['toasts'] } {
    const input = buildArrangeInput({
      mode,
      nodes,
      edges: [],
      hiddenIds: new Set(hidden),
      hiddenEdgeIds: new Set(),
      selectedIds: new Set(selected),
      prefs: { bucket: 'auto' },
      unlinkedChoice: 'all',
      confirmedUnlinkedIds: new Set(),
      sizeOf: (n) => ({ width: n.width, height: n.height }),
      mimeOf: () => ''
    })
    const result = arrangeBoard(input)
    return { result, toasts: planArrange(result, [], 'Ctrl + Z').toasts }
  }

  it('par date de l’événement : sélection de non datés alors que d’autres le sont → « aucun élément sélectionné »', () => {
    setLocale('fr')
    const nodes = [
      node('a', 'text', { x: 0, y: 0 }),
      node('b', 'text', { x: 400, y: 0 }),
      node('c', 'text', { x: 800, y: 0, eventDate: D })
    ]
    // Tout le tableau : c est visible et daté (il est rangé, a et b vont dans « Sans date »).
    const board = run('event', nodes, [])
    expect(board.result.kind).toBe('arranged')
    expect(board.result.kind === 'arranged' && board.result.event?.undated).toBe(2)
    // Sélection de a et b seulement : rien à ranger, et le message parle de la sélection.
    const selection = run('event', nodes, ['a', 'b'])
    expect(selection.result).toEqual({ kind: 'nothing', reason: 'noEventDates', selection: true })
    expect(selection.toasts).toEqual([{ key: 'arrange.nothingEventDatesSelection', level: 'info' }])
    const text = t(selection.toasts[0].key)
    // « et visible » : un élément sélectionné puis masqué par un filtre n'est pas examiné.
    expect(text).toContain('aucun élément sélectionné et visible n’a de date d’événement')
    expect(text).not.toContain('aucun élément visible')
    // Sélection qui contient c : rangée.
    expect(run('event', nodes, ['a', 'c']).result.kind).toBe('arranged')
  })

  it('par date de l’événement : sans sélection (ou une seule fiche + une zone, ou une masquée), texte du tableau inchangé', () => {
    setLocale('fr')
    const nodes = [
      node('a', 'text', { x: 0, y: 0 }),
      node('b', 'text', { x: 400, y: 0 }),
      // Masquée par un filtre, datée : ni rangée ni comptée (« aucun élément VISIBLE »).
      node('h', 'text', { x: 800, y: 0, eventDate: D }),
      node('z', 'group', { x: 3000, y: 3000, width: 400, height: 300 })
    ]
    for (const selected of [[], ['a', 'z'], ['a', 'h'], ['a']]) {
      const { result, toasts } = run('event', nodes, selected, ['h'])
      expect(result, selected.join(',')).toEqual({ kind: 'nothing', reason: 'noEventDates' })
      expect(toasts, selected.join(',')).toEqual([{ key: 'arrange.nothingEventDates', level: 'info' }])
    }
    expect(t('arrange.nothingEventDates')).toContain('aucun élément visible')
  })

  it('Désencombrer : sélection qui ne se chevauche pas alors que d’autres éléments se chevauchent → « aucun élément sélectionné »', () => {
    setLocale('fr')
    const nodes = [
      node('a', 'text', { x: 0, y: 0 }),
      node('b', 'text', { x: 1000, y: 0 }),
      // c et d (260 × 118) se chevauchent, hors sélection.
      node('c', 'text', { x: 0, y: 600 }),
      node('d', 'text', { x: 100, y: 620 })
    ]
    // Tout le tableau : le chevauchement existe bien (un des deux s'écarte).
    const board = run('declutter', nodes, [])
    expect(board.result.kind === 'arranged' && board.result.moves.length).toBe(1)
    expect(board.toasts[0].key).toBe('arrange.declutterDone')
    // Sélection de a et b : rien ne bouge, le message parle de la sélection.
    const selection = run('declutter', nodes, ['a', 'b'])
    expect(selection.result).toMatchObject({ kind: 'arranged', moves: [], kept: 0, selection: true, declutter: true })
    expect(selection.toasts).toEqual([{ key: 'arrange.declutterTidySelection', level: 'info' }])
    expect(t(selection.toasts[0].key)).toBe('Aucun élément sélectionné et visible ne chevauche un autre : rien à écarter.')
  })

  it('Désencombrer : un sélectionné posé sur un élément non sélectionné ou masqué s’écarte (la phrase reste vraie)', () => {
    const nodes = [
      node('a', 'text', { x: 0, y: 0 }),
      node('b', 'text', { x: 1000, y: 0 }),
      // c (non sélectionné) sous a ; h (masqué) sous b.
      node('c', 'text', { x: 100, y: 20 }),
      node('h', 'text', { x: 1100, y: 20 })
    ]
    const { result, toasts } = run('declutter', nodes, ['a', 'b'], ['h'])
    expect(result.kind).toBe('arranged')
    // Seuls les sélectionnés bougent ; c et h restent où ils sont.
    expect(result.kind === 'arranged' && result.moves.map((move) => move.id)).toEqual(['a', 'b'])
    expect(toasts.map((toast) => toast.key)).toEqual(['arrange.declutterDone'])
  })

  // T-0037 : les autres modes (ici « En grille » et « Par date de mise sur le tableau »), vrai moteur.
  // Après un premier rangement, un second ne bouge plus rien : « la sélection » avec une sélection,
  // « le tableau » sans.
  it('autres modes : rien ne bouge → « La sélection est déjà rangée » avec une sélection, « Le tableau… » sans', () => {
    setLocale('fr')
    for (const mode of ['grid', 'added'] as const) {
      const base = [
        node('a', 'text', { x: 0, y: 0, createdAt: 1_700_000_000_000 }),
        node('b', 'text', { x: 900, y: 40, createdAt: 1_700_000_100_000 }),
        node('c', 'text', { x: 100, y: 900, createdAt: 1_700_000_200_000 })
      ]
      const settle = (nodes: BoardNodeData[], selected: string[]): BoardNodeData[] => {
        const { result } = run(mode, nodes, selected)
        expect(result.kind, mode).toBe('arranged')
        const moves = result.kind === 'arranged' ? result.moves : []
        return nodes.map((n) => {
          const move = moves.find((m) => m.id === n.id)
          return move ? { ...n, x: move.x, y: move.y } : n
        })
      }
      // Sélection de a et b : une fois rangés, un 2e rangement de la sélection ne bouge rien.
      const afterSelection = settle(base, ['a', 'b'])
      const again = run(mode, afterSelection, ['a', 'b'])
      expect(again.result, mode).toMatchObject({ kind: 'arranged', moves: [], kept: 0, selection: true })
      expect(again.toasts, mode).toEqual([{ key: 'arrange.tidySelection', level: 'info' }])
      // Tout le tableau : même chose sans sélection, le texte parle du tableau.
      const afterBoard = settle(base, [])
      const board = run(mode, afterBoard, [])
      expect(board.result, mode).toMatchObject({ kind: 'arranged', moves: [], kept: 0, selection: false })
      expect(board.toasts, mode).toEqual([{ key: 'arrange.tidy', level: 'info' }])
      // Une seule fiche sélectionnée = tout le tableau (la sélection ne vaut qu'à partir de 2).
      const single = run(mode, afterBoard, ['a'])
      expect(single.toasts, mode).toEqual([{ key: 'arrange.tidy', level: 'info' }])
    }
  })

  it('Désencombrer : sans sélection (ou une seule fiche + une zone), « rien ne se chevauche » inchangé', () => {
    const nodes = [
      node('a', 'text', { x: 0, y: 0 }),
      node('b', 'text', { x: 1000, y: 0 }),
      node('z', 'group', { x: 3000, y: 3000, width: 400, height: 300 })
    ]
    for (const selected of [[], ['a', 'z'], ['a']]) {
      const { result, toasts } = run('declutter', nodes, selected)
      expect(result, selected.join(',')).toMatchObject({ kind: 'arranged', moves: [], kept: 0, selection: false })
      expect(toasts, selected.join(',')).toEqual([{ key: 'arrange.declutterTidy', level: 'info' }])
    }
  })
})

describe('T-0037 — Annuler pendant un aperçu : ferme l’aperçu OU annule, jamais les deux', () => {
  it('aperçu ouvert : cancelPreview seul, undo jamais appelé', () => {
    const calls: string[] = []
    const result = undoOrClosePreview(true, { undo: () => calls.push('undo'), cancelPreview: () => calls.push('cancel') })
    expect(result).toBe('closed-preview')
    expect(calls).toEqual(['cancel'])
  })

  it('aucun aperçu : undo seul, cancelPreview jamais appelé', () => {
    const calls: string[] = []
    const result = undoOrClosePreview(false, { undo: () => calls.push('undo'), cancelPreview: () => calls.push('cancel') })
    expect(result).toBe('undone')
    expect(calls).toEqual(['undo'])
  })

  it('la flèche du haut : active si la pile n’est pas vide OU si un aperçu est ouvert', () => {
    expect(canUndoOrClosePreview(false, false)).toBe(false)
    expect(canUndoOrClosePreview(true, false)).toBe(true)
    expect(canUndoOrClosePreview(false, true)).toBe(true)
    expect(canUndoOrClosePreview(true, true)).toBe(true)
  })
})

describe('buildArrangeInput — état du tableau → ArrangeInput', () => {
  const metaCalls: string[] = []
  const mimeOf = (hash: string): string => {
    metaCalls.push(hash)
    return hash === HASH ? 'application/pdf' : ''
  }
  const nodes = [
    node('zone', 'group', { x: -100, y: -100, width: 900, height: 700 }),
    node('person', 'entity', { entityType: 'person', createdAt: 5 }),
    node('results', 'entity', {
      entityType: 'generic_other',
      results: { seedId: 'person' } as BoardNodeData['results']
    }),
    node('pdf', 'file', { content: HASH, title: 'rapport.pdf' }),
    node('legacy', 'file', { content: 'data:application/pdf;base64,JVBERi0=', title: 'old.pdf' }),
    node('odd', 'file', { content: 'pas un hash !', title: 'x.bin' }),
    node('photo', 'image', { content: 'data:image/png;base64,iVBOR' }),
    node('masked', 'text')
  ]
  const input = buildArrangeInput({
    mode: 'type',
    nodes,
    edges: [edge('e1', 'person', 'pdf')],
    hiddenIds: new Set(['masked']),
    hiddenEdgeIds: new Set(['e1']),
    selectedIds: new Set(['person', 'pdf']),
    prefs: { bucket: 'week' },
    unlinkedChoice: 'all',
    confirmedUnlinkedIds: new Set(['odd']),
    sizeOf: (n) => ({ width: n.width + 2, height: n.height + 40 }),
    mimeOf
  })
  const byId = new Map(input.items.map((item) => [item.id, item]))

  it('transmet mode, liens, filtres, sélection, préférence, choix et mémoire', () => {
    expect(input.mode).toBe('type')
    expect(input.edges).toEqual([{ id: 'e1', source: 'person', target: 'pdf' }])
    expect([...input.hiddenEdgeIds]).toEqual(['e1'])
    expect([...input.selectedIds]).toEqual(['person', 'pdf'])
    expect(input.prefs).toEqual({ bucket: 'week' })
    expect(input.unlinkedChoice).toBe('all')
    expect([...(input.confirmedUnlinkedIds ?? [])]).toEqual(['odd'])
    expect(input.items.map((item) => item.id)).toEqual(nodes.map((n) => n.id))
  })

  it('hidden posé depuis hiddenIds ; zones transmises à leur taille stockée', () => {
    expect(byId.get('masked')?.hidden).toBe(true)
    expect(byId.get('person')?.hidden).toBeUndefined()
    const zone = byId.get('zone')
    expect(zone?.kind).toBe('group')
    expect(zone).toMatchObject({ x: -100, y: -100, width: 900, height: 700, storedWidth: 900, storedHeight: 700 })
  })

  it('tailles de sizeOf, tailles stockées conservées, titre et date d’ajout', () => {
    expect(byId.get('person')).toMatchObject({
      width: 262,
      height: 158,
      storedWidth: 260,
      storedHeight: 118,
      x: 10,
      y: 20,
      title: 'person',
      createdAt: 5,
      entityType: 'person'
    })
  })

  it('MIME : hash → mimeOf ; data-URL → son type sans appeler mimeOf ; sinon vide', () => {
    expect(byId.get('pdf')?.mime).toBe('application/pdf')
    expect(byId.get('legacy')?.mime).toBe('application/pdf')
    expect(byId.get('odd')?.mime).toBe('')
    // mimeOf seulement pour le fichier dont le contenu est un hash (ni image, ni data-URL).
    expect(metaCalls).toEqual([HASH])
    expect(byId.get('photo')?.mime).toBeUndefined()
  })

  it('fiche de résultats : resultsSeedId = results.seedId', () => {
    expect(byId.get('results')?.resultsSeedId).toBe('person')
    expect(byId.get('person')?.resultsSeedId).toBeUndefined()
  })

  it('T-0019 : date d’événement (eventTimingOf) → eventStart / eventEnd ; absente sans datation', () => {
    const D = Date.UTC(2024, 4, 1)
    const dated = buildArrangeInput({
      mode: 'event',
      nodes: [
        node('exact', 'text', { eventDate: D }),
        // Fenêtre (au plus tôt / au plus tard) : début = la plus petite borne, fin = la plus grande.
        node('window', 'entity', { entityType: 'person', eventEarliest: D + 5, eventLatest: D - 5, eventDate: D }),
        // La durée prime sur les champs d'instant (comme la frise).
        node('span', 'text', { eventFrom: D + 100, eventTo: D + 50, eventDate: D }),
        // 0 et les dates négatives (avant 1970) sont de vraies dates.
        node('epoch', 'text', { eventDate: 0 }),
        node('old', 'text', { eventDate: -2_000_000_000_000 }),
        node('none', 'text'),
        node('nan', 'text', { eventDate: Number.NaN }),
        node('zone', 'group', { eventDate: D })
      ],
      edges: [],
      hiddenIds: new Set(),
      hiddenEdgeIds: new Set(),
      selectedIds: new Set(),
      prefs: { bucket: 'auto' },
      unlinkedChoice: 'ask',
      confirmedUnlinkedIds: new Set(),
      sizeOf: (n) => ({ width: n.width, height: n.height }),
      mimeOf: () => ''
    })
    const at = new Map(dated.items.map((item) => [item.id, item]))
    expect(dated.mode).toBe('event')
    expect(at.get('exact')).toMatchObject({ eventStart: D, eventEnd: D })
    expect(at.get('window')).toMatchObject({ eventStart: D - 5, eventEnd: D + 5 })
    expect(at.get('span')).toMatchObject({ eventStart: D + 50, eventEnd: D + 100 })
    expect(at.get('epoch')).toMatchObject({ eventStart: 0, eventEnd: 0 })
    expect(at.get('old')).toMatchObject({ eventStart: -2_000_000_000_000, eventEnd: -2_000_000_000_000 })
    for (const id of ['none', 'nan']) {
      expect(at.get(id), id).not.toHaveProperty('eventStart')
      expect(at.get(id), id).not.toHaveProperty('eventEnd')
    }
    // La zone garde sa datation (le moteur ne range jamais les zones).
    expect(at.get('zone')).toMatchObject({ eventStart: D })
    // Les éléments sans datation n'ont aucun champ d'événement (entrée des autres modes inchangée).
    expect(byId.get('person')).not.toHaveProperty('eventStart')
  })
})

describe('fileMimeOf', () => {
  it('hash, data-URL, autre', () => {
    expect(fileMimeOf(HASH, () => 'image/png')).toBe('image/png')
    expect(fileMimeOf(HASH, () => '')).toBe('')
    expect(fileMimeOf('data:application/pdf;base64,JVBERi0=', () => 'never')).toBe('application/pdf')
    expect(fileMimeOf('data:;base64,', () => 'never')).toBe('')
    expect(fileMimeOf('', () => 'never')).toBe('')
    expect(fileMimeOf('https://exemple.org/a.pdf', () => 'never')).toBe('')
  })
})

describe('countArrangeCandidates — « Ranger la sélection ▸ » au clic droit', () => {
  const nodes = [node('z', 'group'), node('a', 'entity'), node('b', 'text'), node('c', 'file')]

  it('1 zone + 1 fiche → 1 (ne range pas tout le tableau)', () => {
    expect(countArrangeCandidates(new Set(['z', 'a']), nodes, new Set())).toBe(1)
  })

  it('2 fiches dont 1 masquée → 1', () => {
    expect(countArrangeCandidates(new Set(['a', 'b']), nodes, new Set(['b']))).toBe(1)
  })

  it('id inconnu ignoré', () => {
    expect(countArrangeCandidates(new Set(['a', 'ghost']), nodes, new Set())).toBe(1)
  })

  it('2 fiches visibles → 2 ; rien de sélectionné → 0', () => {
    expect(countArrangeCandidates(new Set(['a', 'c']), nodes, new Set())).toBe(2)
    expect(countArrangeCandidates(new Set(), nodes, new Set())).toBe(0)
  })
})

describe('shortcutBlockedByFocus — le Ctrl + Z du toast après un rangement à la souris (W1)', () => {
  /**
   * Faux élément : `closest(sélecteur)` répond selon les ancêtres déclarés (un sélecteur
   * composé « a, b » répond si l'une des parties correspond).
   */
  function el(...ancestors: string[]): { closest: (selector: string) => unknown } {
    return {
      closest: (selector: string) =>
        selector.split(',').some((part) => ancestors.includes(part.trim())) ? {} : null
    }
  }
  const none = {}
  const ctrl = { ctrlKey: true }

  it('bouton « Ranger » de la barre resté focalisé : Ctrl + Z et Ctrl + Maj + L passent au tableau', () => {
    const ranger = el('button', '.bd-toolbar')
    expect(shortcutBlockedByFocus(ranger, ctrl)).toBe(false)
    expect(shortcutBlockedByFocus(ranger, { metaKey: true })).toBe(false)
    expect(shortcutBlockedByFocus(ranger, { altKey: true })).toBe(false)
    // Touches sans modificateur : elles restent au bouton (Entrée, Espace, Suppr…).
    expect(shortcutBlockedByFocus(ranger, none)).toBe(true)
    expect(shortcutBlockedByFocus(ranger, { ctrlKey: false, metaKey: false, altKey: false })).toBe(true)
  })

  it('barre du haut (Annuler, recherche…) : même règle', () => {
    expect(shortcutBlockedByFocus(el('button', '.bd-topbar'), ctrl)).toBe(false)
    expect(shortcutBlockedByFocus(el('button', '.bd-topbar'), none)).toBe(true)
  })

  it('T-0019 : « Appliquer » de la barre d’aperçu (focus à l’ouverture) : Ctrl + Maj + L relance, ses touches à lui restent', () => {
    // La barre est dans .fl-canvas-wrap, ni dans .bd-toolbar ni dans .bd-topbar.
    const apply = el('button', '.fl-canvas-wrap', '.bd-arrange-preview')
    expect(shortcutBlockedByFocus(apply, ctrl)).toBe(false)
    expect(shortcutBlockedByFocus(apply, { metaKey: true })).toBe(false)
    // Entrée, Espace : le bouton agit lui-même.
    expect(shortcutBlockedByFocus(apply, none)).toBe(true)
    // Un bouton ailleurs dans le canevas garde toujours tout.
    expect(shortcutBlockedByFocus(el('button', '.fl-canvas-wrap'), ctrl)).toBe(true)
  })

  it('bouton hors des barres (panneaux flottants, menu ▾) : tout reste au bouton', () => {
    expect(shortcutBlockedByFocus(el('button'), ctrl)).toBe(true)
    expect(shortcutBlockedByFocus(el('button', '.bd-arrange-pop'), ctrl)).toBe(true)
  })

  it('champs, panneau latéral, barre d’entité, modale : toujours gardés, même avec Ctrl', () => {
    for (const field of ['input', 'textarea', 'select', '[contenteditable="true"]', '.bd-side', '.et-bar', '.cm-modal-overlay']) {
      expect(shortcutBlockedByFocus(el(field), ctrl), field).toBe(true)
      expect(shortcutBlockedByFocus(el(field), none), field).toBe(true)
    }
    // Bouton de la barre d'outils DANS une modale : la modale l'emporte.
    expect(shortcutBlockedByFocus(el('button', '.bd-toolbar', '.cm-modal-overlay'), ctrl)).toBe(true)
  })

  it('canvas ou <body> : rien n’est gardé ; cible sans closest : rien n’est gardé', () => {
    expect(shortcutBlockedByFocus(el('.react-flow'), none)).toBe(false)
    expect(shortcutBlockedByFocus(el(), ctrl)).toBe(false)
    expect(shortcutBlockedByFocus(null, ctrl)).toBe(false)
    expect(shortcutBlockedByFocus({}, ctrl)).toBe(false)
  })

  it('sélecteurs : « button » n’est plus dans le garde commun ; barres = barre d’outils, barre du haut, barre d’aperçu', () => {
    expect(SHORTCUT_FIELD_SELECTOR.split(',').map((part) => part.trim())).not.toContain('button')
    expect(SHORTCUT_BAR_SELECTOR).toBe('.bd-toolbar, .bd-topbar, .bd-arrange-preview')
  })

  it('T-0019 : la classe de la barre d’aperçu est bien celle que rend ArrangePreviewBar', () => {
    const component = readFileSync(
      resolve(__dirname, '..', 'src/renderer/src/components/board/ArrangePreview.tsx'),
      'utf8'
    )
    expect(component).toContain('className="bd-arrange-preview" role="group"')
  })
})
