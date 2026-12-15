/**
 * T-0019 (lot C, APERÇU) — aperçu du rangement avant d'appliquer : partie pure
 * (flow/arrangeRun.ts), composants (components/board/ArrangePreview.tsx) et branchement
 * (lecture du source de BoardView.tsx et de useAutoArrange.ts, et du CSS).
 *
 * Sans DOM (Vitest sous Node) : fonctions pures, `renderToStaticMarkup`, vrai `Y.Doc` pour la
 * surveillance du document, lecture des sources normalisées en LF (et en CRLF pour BoardView).
 * Le comportement du crochet (aucune écriture, Appliquer, Annuler, annulation automatique) est
 * testé dans tests/arrangeIntegration.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, describe, expect, it, vi, type Mock } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { ArrangeItem, ArrangeResult } from '@/lib/arrange/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { BoardNodeData } from '@/types'
import {
  makePreviewKeyHandler,
  previewBounds,
  previewGhosts,
  previewKeyAction,
  previewStaleReason,
  watchBoardEdits,
  PREVIEW_BLOCKING_UI_SELECTOR,
  PREVIEW_FIELD_SELECTOR,
  type PreviewContext,
  type PreviewKeyEvent
} from '@/flow/arrangeRun'
import {
  ArrangePreviewBar,
  ArrangePreviewGhosts,
  arrangePreviewText,
  refocusApplyOnReplace,
  restoreFocusAfterPreview
} from '@/components/board/ArrangePreview'
import { previewCancelledKey, type PreviewCancelReason } from '@/flow/useAutoArrange'
import { makeEdgeData } from '@/sync/boardOps'
import { edgeToYMap, getEdgesMap, getFilesMap, getMetaMap, getNodesMap, nodeToYMap } from '@/sync/model'
import { setLocale, t, type Locale } from '@/i18n'

const LOCALES: Locale[] = ['fr', 'en', 'pl']
afterAll(() => setLocale('fr'))

function item(id: string, extra: Partial<ArrangeItem> = {}): ArrangeItem {
  return {
    id,
    kind: 'text',
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    storedWidth: 200,
    storedHeight: 80,
    title: id,
    createdAt: 1,
    ...extra
  }
}

function arranged(extra: Partial<Extract<ArrangeResult, { kind: 'arranged' }>>): ArrangeResult {
  return { kind: 'arranged', moves: [], kept: 0, scopeIds: [], selection: false, ...extra }
}

// ————————————————————————————————————————————————————————————————————————————————
describe('previewGhosts — rectangles cibles', () => {
  const items = [
    item('a', { x: 10, y: 20, width: 260, height: 140 }),
    item('b', { x: 500, y: 0, width: 300, height: 90 }),
    // Doublon d'id : la 1re occurrence fait foi (règle du moteur).
    item('a', { x: 9999, y: 9999, width: 1, height: 1 }),
    item('z', { kind: 'group', x: -100, y: -50, width: 900, height: 700, storedWidth: 900, storedHeight: 700 }),
    item('weird', { width: Number.NaN, height: -4 }),
    item('notZone', { x: 1, y: 1 })
  ]

  it('éléments déplacés à leur position cible, à leur taille de CALCUL ; zones à leur nouvelle taille', () => {
    const ghosts = previewGhosts(
      { items },
      arranged({
        moves: [
          { id: 'a', x: 44, y: 66 },
          { id: 'b', x: 0, y: 220 }
        ],
        scopeIds: ['a', 'b'],
        zoneSizes: [{ id: 'z', width: 1320, height: 990 }]
      })
    )
    expect(ghosts).toEqual({
      items: [
        { id: 'a', x: 44, y: 66, width: 260, height: 140 },
        { id: 'b', x: 0, y: 220, width: 300, height: 90 }
      ],
      // Coin haut-gauche inchangé : seule la taille change (Q5 (a)).
      zones: [{ id: 'z', x: -100, y: -50, width: 1320, height: 990 }]
    })
  })

  it('mêmes filtres qu’arrangeNodes : position non finie, id inconnu, « zone » qui n’en est pas une, taille ≤ 0', () => {
    const ghosts = previewGhosts(
      { items },
      arranged({
        moves: [
          { id: 'ghost', x: 0, y: 0 },
          { id: 'b', x: Number.NaN, y: 0 },
          { id: 'weird', x: 22, y: 44 }
        ],
        zoneSizes: [
          { id: 'notZone', width: 900, height: 900 },
          { id: 'z', width: 0, height: 500 },
          { id: 'inconnue', width: 900, height: 900 }
        ]
      })
    )
    // Taille absurde dessinée à 1 px (le SVG n'accepte ni NaN ni une taille négative).
    expect(ghosts).toEqual({ items: [{ id: 'weird', x: 22, y: 44, width: 1, height: 1 }], zones: [] })
  })

  it('rien à dessiner hors d’un résultat « arranged »', () => {
    expect(previewGhosts({ items }, { kind: 'nothing', reason: 'tooFew' })).toEqual({ items: [], zones: [] })
    expect(previewGhosts({ items }, { kind: 'confirm', unlinkedIds: ['a'], offerLinkedOnly: false })).toEqual({
      items: [],
      zones: []
    })
  })
})

describe('previewBounds — cadre montré', () => {
  const items = [
    item('a', { x: 0, y: 0, width: 100, height: 50 }),
    item('b', { x: 1000, y: 1000, width: 200, height: 80 }),
    item('c', { x: -300, y: 40, width: 120, height: 60 }),
    item('z', { kind: 'group', x: -5000, y: -5000, width: 20000, height: 20000 })
  ]

  it('union des rectangles APRÈS écriture de scopeIds (cible si déplacé, sinon place actuelle), sans les zones', () => {
    const bounds = previewBounds(
      { items },
      arranged({
        moves: [{ id: 'b', x: 200, y: 100 }],
        scopeIds: ['a', 'b', 'z'],
        zoneSizes: [{ id: 'z', width: 30000, height: 30000 }]
      })
    )
    // a reste en (0, 0) 100×50 ; b va en (200, 100) 200×80 ; la zone n'entre jamais dans le cadre.
    expect(bounds).toEqual({ x: 0, y: 0, width: 400, height: 180 })
  })

  it('un élément hors de scopeIds n’entre pas dans le cadre ; rien à cadrer → null', () => {
    expect(previewBounds({ items }, arranged({ moves: [{ id: 'a', x: 10, y: 10 }], scopeIds: ['a'] }))).toEqual({
      x: 10,
      y: 10,
      width: 100,
      height: 50
    })
    expect(previewBounds({ items }, arranged({ scopeIds: ['z', 'inconnu'] }))).toBeNull()
    expect(previewBounds({ items }, { kind: 'nothing', reason: 'filtered' })).toBeNull()
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('previewStaleReason — l’aperçu vaut-il encore ?', () => {
  const handle = {} as BoardHandle
  const base: PreviewContext = {
    handle,
    canEdit: true,
    blocked: false,
    hiddenIds: new Set(['h1', 'h2']),
    hiddenEdgeIds: new Set(['e1'])
  }

  it('mêmes filtres dans de NOUVEAUX ensembles (BoardView les recrée) : l’aperçu vaut encore', () => {
    expect(previewStaleReason(base, base)).toBeNull()
    expect(
      previewStaleReason(base, { ...base, hiddenIds: new Set(['h2', 'h1']), hiddenEdgeIds: new Set(['e1']) })
    ).toBeNull()
  })

  it('filtres changés, frise ou tracé, droit d’édition perdu, autre document', () => {
    expect(previewStaleReason(base, { ...base, hiddenIds: new Set(['h1']) })).toBe('filters')
    expect(previewStaleReason(base, { ...base, hiddenIds: new Set(['h1', 'h3']) })).toBe('filters')
    expect(previewStaleReason(base, { ...base, hiddenEdgeIds: new Set() })).toBe('filters')
    expect(previewStaleReason(base, { ...base, blocked: true })).toBe('blocked')
    expect(previewStaleReason(base, { ...base, canEdit: false })).toBe('canEdit')
    // Partage reconfiguré : même tableau, NOUVEAU handle (l'ancien document est détruit).
    expect(previewStaleReason(base, { ...base, handle: {} as BoardHandle })).toBe('handle')
  })
})

describe('previewCancelledKey — le message de l’annulation automatique dit sa raison', () => {
  it('tableau modifié ou autre document → « le tableau a changé » ; frise, tracé, filtres → « Aperçu annulé. » ; droit perdu → lecture seule', () => {
    const expected: Record<PreviewCancelReason, string> = {
      edited: 'arrange.preview.cancelledChanged',
      handle: 'arrange.preview.cancelledChanged',
      blocked: 'arrange.preview.cancelled',
      filters: 'arrange.preview.cancelled',
      canEdit: 'arrange.preview.cancelledReadOnly'
    }
    for (const [reason, key] of Object.entries(expected) as Array<[PreviewCancelReason, string]>) {
      expect(previewCancelledKey(reason), reason).toBe(key)
    }
  })

  it('trois textes distincts et traduits dans les trois langues (aucune clé brute)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const texts = (['edited', 'blocked', 'canEdit'] as const).map((reason) => t(previewCancelledKey(reason)))
      expect(new Set(texts).size, locale).toBe(3)
      for (const text of texts) expect(text, locale).not.toMatch(/arrange\.|\{/)
    }
    setLocale('fr')
    expect(t(previewCancelledKey('filters'))).toBe('Aperçu annulé.')
    expect(t(previewCancelledKey('canEdit'))).toBe('Aperçu annulé : vous ne pouvez plus modifier ce tableau.')
    expect(t(previewCancelledKey('edited'))).toBe('Aperçu annulé : le tableau a changé pendant l’aperçu.')
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('previewKeyAction — Entrée applique, Échap annule', () => {
  /** Faux élément : `closest(sélecteur)` répond si l'une des parties du sélecteur est un ancêtre déclaré. */
  function el(...ancestors: string[]): { closest: (selector: string) => unknown } {
    return {
      closest: (selector: string) => (selector.split(',').some((part) => ancestors.includes(part.trim())) ? {} : null)
    }
  }
  const none = {}

  it('canevas, <body>, nœud : Entrée → appliquer, Échap → annuler', () => {
    for (const target of [el(), el('.react-flow__node'), null, undefined, {}]) {
      expect(previewKeyAction(target, 'Enter', none)).toBe('apply')
      expect(previewKeyAction(target, 'Escape', none)).toBe('cancel')
    }
  })

  it('bouton ou lien focalisé (« Appliquer », « Annuler », « Ranger ») : Entrée lui reste, Échap annule', () => {
    for (const own of ['button', '[role="button"]', 'a[href]']) {
      expect(previewKeyAction(el(own), 'Enter', none), own).toBeNull()
      expect(previewKeyAction(el(own), 'Escape', none), own).toBe('cancel')
    }
  })

  it('champ de saisie (§4.3 : input, textarea, select, contenteditable) : ni Entrée ni Échap', () => {
    // Liste ÉCRITE ici, pas tirée du sélecteur testé : en retirer un champ doit faire échouer.
    for (const field of ['input', 'textarea', 'select', '[contenteditable="true"]', '[contenteditable=""]']) {
      expect(previewKeyAction(el(field), 'Enter', none), field).toBeNull()
      expect(previewKeyAction(el(field), 'Escape', none), field).toBeNull()
      // Bouton DANS une zone de saisie (contenteditable) : le champ l'emporte, Échap compris.
      expect(previewKeyAction(el('button', field), 'Escape', none), field).toBeNull()
    }
    expect(PREVIEW_FIELD_SELECTOR).toBe('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
  })

  it('modale, visionneuse ou menu ouvert (cible dedans ou ailleurs) : rien', () => {
    for (const ui of PREVIEW_BLOCKING_UI_SELECTOR.split(',').map((part) => part.trim())) {
      expect(previewKeyAction(el('button', ui), 'Escape', none), ui).toBeNull()
      expect(previewKeyAction(el(ui), 'Enter', none), ui).toBeNull()
    }
    expect(previewKeyAction(el(), 'Escape', { blockingUiOpen: true })).toBeNull()
    expect(previewKeyAction(el(), 'Enter', { blockingUiOpen: true })).toBeNull()
    expect(PREVIEW_BLOCKING_UI_SELECTOR).toBe('.cm-modal-overlay, [role="menu"], .fl-add-menu')
  })

  it('composition (IME), modificateurs, autres touches : rien', () => {
    expect(previewKeyAction(el(), 'Enter', { isComposing: true })).toBeNull()
    expect(previewKeyAction(el(), 'Escape', { isComposing: true })).toBeNull()
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(previewKeyAction(el(), 'Enter', mod)).toBeNull()
    }
    for (const key of ['a', ' ', 'Tab', 'ArrowDown', 'Delete', 'Esc']) {
      expect(previewKeyAction(el(), key, none), key).toBeNull()
    }
  })
})

describe('makePreviewKeyHandler — l’écouteur posé pendant l’aperçu', () => {
  function el(...ancestors: string[]): { closest: (selector: string) => unknown } {
    return {
      closest: (selector: string) => (selector.split(',').some((part) => ancestors.includes(part.trim())) ? {} : null)
    }
  }
  /** Faux événement clavier ; `preventDefault` et `stopPropagation` espionnés. */
  function key(name: string, target: unknown, extra: Partial<PreviewKeyEvent> = {}): PreviewKeyEvent & {
    preventDefault: ReturnType<typeof vi.fn>
    stopPropagation: ReturnType<typeof vi.fn>
  } {
    return { key: name, target, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra } as never
  }
  function handler(blocking = false): {
    onKey: (event: PreviewKeyEvent) => void
    apply: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
    blockingUiOpen: ReturnType<typeof vi.fn>
  } {
    const apply = vi.fn()
    const cancel = vi.fn()
    const blockingUiOpen = vi.fn(() => blocking)
    return { onKey: makePreviewKeyHandler({ apply, cancel, blockingUiOpen }), apply, cancel, blockingUiOpen }
  }

  it('Entrée sur le canevas → Appliquer (une fois), Échap → Annuler ; l’événement est consommé', () => {
    const h = handler()
    const enter = key('Enter', el('.react-flow__node'))
    h.onKey(enter)
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(h.cancel).not.toHaveBeenCalled()
    expect(enter.preventDefault).toHaveBeenCalledTimes(1)
    expect(enter.stopPropagation).toHaveBeenCalledTimes(1)
    const escape = key('Escape', el())
    h.onKey(escape)
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(escape.preventDefault).toHaveBeenCalledTimes(1)
    expect(escape.stopPropagation).toHaveBeenCalledTimes(1)
    // Cible absente ou sans closest (window, document) : même décision.
    h.onKey(key('Escape', null))
    h.onKey(key('Enter', { addEventListener: () => undefined }))
    expect(h.cancel).toHaveBeenCalledTimes(2)
    expect(h.apply).toHaveBeenCalledTimes(2)
  })

  it('touche laissée (bouton, champ, composition, modificateur) : rien, événement intact', () => {
    const h = handler()
    const cases = [
      key('Enter', el('button', '.bd-arrange-preview')),
      key('Enter', el('textarea')),
      key('Escape', el('input')),
      key('Enter', el(), { isComposing: true }),
      key('Enter', el(), { ctrlKey: true }),
      key('Escape', el(), { altKey: true })
    ]
    for (const event of cases) {
      h.onKey(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(event.stopPropagation).not.toHaveBeenCalled()
    }
    expect(h.apply).not.toHaveBeenCalled()
    expect(h.cancel).not.toHaveBeenCalled()
  })

  it('modale ou menu ouvert : rien ; l’état de l’interface n’est lu que pour Entrée et Échap', () => {
    const blocked = handler(true)
    const escape = key('Escape', el())
    blocked.onKey(escape)
    blocked.onKey(key('Enter', el()))
    expect(blocked.cancel).not.toHaveBeenCalled()
    expect(blocked.apply).not.toHaveBeenCalled()
    expect(escape.preventDefault).not.toHaveBeenCalled()
    expect(blocked.blockingUiOpen).toHaveBeenCalledTimes(2)
    // Autres touches : ni lecture du DOM, ni action, ni événement consommé.
    const free = handler()
    const letter = key('a', el())
    free.onKey(letter)
    free.onKey(key('Tab', el()))
    expect(free.blockingUiOpen).not.toHaveBeenCalled()
    expect(letter.preventDefault).not.toHaveBeenCalled()
    expect(free.apply).not.toHaveBeenCalled()
    expect(free.cancel).not.toHaveBeenCalled()
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('watchBoardEdits — nœuds et liens du document, rien d’autre', () => {
  const NODE: BoardNodeData = {
    id: 'n1',
    kind: 'text',
    x: 0,
    y: 0,
    width: 260,
    height: 118,
    content: '',
    title: 'n1',
    color: '#888888',
    tags: [],
    fields: [],
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'alice',
    updatedBy: 'alice'
  } as BoardNodeData

  it('écriture locale ou distante d’un nœud ou d’un lien → rappel ; fichiers et méta → rien ; désabonnement', () => {
    const doc = new Y.Doc()
    let calls = 0
    const stop = watchBoardEdits(doc, () => {
      calls += 1
    })
    // Nœud ajouté, puis modifié en profondeur (position).
    doc.transact(() => getNodesMap(doc).set('n1', nodeToYMap(NODE)))
    expect(calls).toBe(1)
    getNodesMap(doc).get('n1')?.set('x', 220)
    expect(calls).toBe(2)
    // Lien ajouté.
    doc.transact(() => getEdgesMap(doc).set('e1', edgeToYMap({ ...makeEdgeData({ source: 'n1', target: 'n1' }, 'alice'), id: 'e1' })))
    expect(calls).toBe(3)
    // Morceaux de fichiers reçus d'un pair, méta du tableau : l'aperçu reste.
    doc.transact(() => getFilesMap(doc).set('m:abcdef', { mime: 'image/png', chunkCount: 1, size: 10 }))
    doc.transact(() => getMetaMap(doc).set('title', 'Enquête'))
    expect(calls).toBe(3)
    // Mise à jour distante (un pair supprime le nœud).
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    const before = Y.encodeStateVector(doc)
    peer.transact(() => getNodesMap(peer).delete('n1'))
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, before), 'remote')
    expect(calls).toBe(4)
    expect(getNodesMap(doc).has('n1')).toBe(false)
    // Désabonné : plus rien ; un 2e appel est sans effet.
    stop()
    getEdgesMap(doc).delete('e1')
    doc.transact(() => getNodesMap(doc).set('n2', nodeToYMap({ ...NODE, id: 'n2' })))
    expect(calls).toBe(4)
    expect(() => stop()).not.toThrow()
  })
})

// ————————————————————————————————————————————————————————————————————————————————
/** Texte tel que React l'écrit dans le HTML. */
const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')

describe('ArrangePreviewBar — barre Appliquer / Annuler, trois langues', () => {
  const noop = (): void => undefined

  it('texte de l’aperçu (fr) : mode, nombre, zones à agrandir', () => {
    setLocale('fr')
    expect(arrangePreviewText('links', 3, 1)).toBe(
      'Aperçu « Par liens » : 3 élément(s) à déplacer, 1 zone(s) à agrandir. Rien n’est encore modifié.'
    )
    expect(arrangePreviewText('declutter', 2, 0)).toBe('Aperçu « Désencombrer » : 2 élément(s) à déplacer. Rien n’est encore modifié.')
    expect(arrangePreviewText('event', 5, 0)).toContain('« Par date de l’événement »')
  })

  for (const locale of LOCALES) {
    it(`groupe nommé, texte annoncé, « Appliquer » (focus) puis « Annuler », aide clavier (${locale})`, () => {
      setLocale(locale)
      const html = renderToStaticMarkup(
        createElement(ArrangePreviewBar, { mode: 'smart', count: 4, zones: 2, seq: 1, onApply: noop, onCancel: noop })
      )
      expect(html).toContain(`role="group" aria-label="${esc(t('arrange.preview.label'))}"`)
      const live = /<span id="([^"]+)" class="bd-arrange-preview__text" aria-live="polite">([^<]*)<\/span>/.exec(html)
      expect(live?.[2]).toBe(esc(arrangePreviewText('smart', 4, 2)))
      expect(live?.[2]).toContain(esc(t('arrange.mode.smart')))
      expect(live?.[2]).toContain(esc(t('arrange.preview.zonesNote', { zones: 2 })))
      const keys = /<span id="([^"]+)" class="bd-arrange-preview__keys">([^<]*)<\/span>/.exec(html)
      expect(keys?.[2]).toBe(esc(t('arrange.preview.keys')))
      const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)]
      expect(buttons.map((m) => m[2])).toEqual([esc(t('arrange.preview.apply')), esc(t('common.cancel'))])
      expect(buttons[0][1]).toContain('autofocus=""')
      expect(buttons[0][1]).toContain('cm-btn--primary')
      expect(buttons[1][1]).not.toContain('autofocus')
      for (const [, attrs] of buttons) expect(attrs).toContain('type="button"')
      // « Appliquer » prend le focus dans le rendu qui insère la zone aria-live (dont le contenu
      // initial n'est pas annoncé) : le texte et l'aide clavier sont sa description.
      expect(live?.[1]).toBeTruthy()
      expect(keys?.[1]).toBeTruthy()
      expect(live?.[1]).not.toBe(keys?.[1])
      expect(buttons[0][1]).toContain(`aria-describedby="${live?.[1]} ${keys?.[1]}"`)
      expect(buttons[1][1]).not.toContain('aria-describedby')
      // L'icône est décorative.
      expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
    })
  }

  it('deux blocs qui passent à la ligne d’un seul tenant : icône + texte, puis aide clavier + les deux boutons', () => {
    // Constat CSS-1 : à plat, l'icône restait seule sur une rangée (texte long, bande de 556 px),
    // ou « Annuler » partait seul sous « Appliquer » (bande de 812 px), mesuré dans Chromium.
    for (const locale of LOCALES) {
      setLocale(locale)
      const html = renderToStaticMarkup(
        createElement(ArrangePreviewBar, { mode: 'declutter', count: 12, zones: 2, seq: 1, onApply: noop, onCancel: noop })
      )
      const shape = html
        .replace(/<svg[^>]*class="([^"]*)"[^>]*>.*?<\/svg>/, (_, cls: string) => `<ICON ${cls.includes('bd-arrange-preview__icon')}>`)
        .replace(/<span id="[^"]+" class="([^"]+)"[^>]*>[^<]*<\/span>/g, '<$1>')
        .replace(/<button[^>]*cm-btn--primary[^>]*>[^<]*<\/button>/, '<APPLY>')
        .replace(/<button[^>]*>[^<]*<\/button>/, '<CANCEL>')
        .replace(/<div class="bd-arrange-preview" [^>]*>/, '<div class="bd-arrange-preview">')
      expect(shape, locale).toBe(
        '<div class="bd-arrange-preview">' +
          '<div class="bd-arrange-preview__message"><ICON true><bd-arrange-preview__text></div>' +
          '<div class="bd-arrange-preview__controls"><bd-arrange-preview__keys>' +
          '<div class="bd-arrange-preview__actions"><APPLY><CANCEL></div>' +
          '</div>' +
          '</div>'
      )
    }
  })

  it('disparition de la barre : le focus revient à l’élément d’avant, seulement s’il est retombé sur <body>', () => {
    const body = { tag: 'body' } as unknown as Element
    const opener = (connected = true): HTMLElement & { focus: ReturnType<typeof vi.fn> } =>
      ({ isConnected: connected, focus: vi.fn() }) as never
    // Barre retirée, focus perdu (« Appliquer » supprimé avec elle) : retour sans défilement.
    const ranger = opener()
    restoreFocusAfterPreview(ranger, { isConnected: false }, { activeElement: body, body })
    expect(ranger.focus).toHaveBeenCalledTimes(1)
    expect(ranger.focus).toHaveBeenCalledWith({ preventScroll: true })
    const lost = opener()
    restoreFocusAfterPreview(lost, { isConnected: false }, { activeElement: null, body })
    expect(lost.focus).toHaveBeenCalledTimes(1)
    // Focus parti ailleurs (l'utilisateur a cliqué un nœud) : on n'y touche pas.
    const elsewhere = opener()
    restoreFocusAfterPreview(elsewhere, { isConnected: false }, { activeElement: { tag: 'div' } as unknown as Element, body })
    expect(elsewhere.focus).not.toHaveBeenCalled()
    // Barre encore dans le document (faux démontage du mode strict) : rien.
    const strict = opener()
    restoreFocusAfterPreview(strict, { isConnected: true }, { activeElement: body, body })
    expect(strict.focus).not.toHaveBeenCalled()
    // Élément d'avant retiré du document, ou aucun : rien, sans erreur.
    const gone = opener(false)
    restoreFocusAfterPreview(gone, { isConnected: false }, { activeElement: body, body })
    expect(gone.focus).not.toHaveBeenCalled()
    expect(() => restoreFocusAfterPreview(null, null, { activeElement: body, body })).not.toThrow()
  })

  it('aperçu remplacé : « Appliquer » reprend le focus (sans défilement), sauf dans un champ, une modale ou un menu', () => {
    function el(...ancestors: string[]): { closest: (selector: string) => unknown } {
      return {
        closest: (selector: string) => (selector.split(',').some((part) => ancestors.includes(part.trim())) ? {} : null)
      }
    }
    const apply = (): { focus: Mock<(options?: FocusOptions) => void> } => ({
      focus: vi.fn<(options?: FocusOptions) => void>()
    })
    // Focus resté sur le bouton qui a lancé le remplacement (▾, « Ranger »), sur un nœud, sur
    // <body> (menu natif) ou sur la barre elle-même : « Appliquer » le reprend.
    for (const active of [el('button', '.bd-toolbar'), el('[role="button"]'), el('.react-flow__node'), el(), {}, null, undefined]) {
      const target = apply()
      expect(refocusApplyOnReplace(target, active, false)).toBe(true)
      expect(target.focus).toHaveBeenCalledTimes(1)
      expect(target.focus).toHaveBeenCalledWith({ preventScroll: true })
    }
    // Champ de saisie (liste ÉCRITE ici) : l'utilisateur tape, on ne lui vole pas sa frappe.
    for (const field of ['input', 'textarea', 'select', '[contenteditable="true"]', '[contenteditable=""]']) {
      const target = apply()
      expect(refocusApplyOnReplace(target, el(field), false), field).toBe(false)
      expect(refocusApplyOnReplace(target, el('button', field), false), field).toBe(false)
      expect(target.focus, field).not.toHaveBeenCalled()
    }
    // Modale, visionneuse ou menu ouvert (focus dedans, ou ailleurs) : le focus y reste.
    for (const ui of ['.cm-modal-overlay', '[role="menu"]', '.fl-add-menu']) {
      const target = apply()
      expect(refocusApplyOnReplace(target, el('button', ui), false), ui).toBe(false)
      expect(target.focus, ui).not.toHaveBeenCalled()
    }
    const blocked = apply()
    expect(refocusApplyOnReplace(blocked, el('button'), true)).toBe(false)
    expect(blocked.focus).not.toHaveBeenCalled()
    // Barre pas encore rendue : rien, sans erreur.
    expect(refocusApplyOnReplace(null, el('button'), false)).toBe(false)
  })

  it('libellé de chaque mode dans les trois langues (aucune clé brute)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      for (const mode of ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'] as const) {
        const text = arrangePreviewText(mode, 1, 0)
        expect(text, `${locale} ${mode}`).toContain(t(`arrange.mode.${mode}`))
        expect(text, `${locale} ${mode}`).not.toMatch(/arrange\.|\{/)
      }
    }
  })
})

describe('ArrangePreviewGhosts — fantômes en SVG', () => {
  it('une zone (dessous) puis un rectangle par élément déplacé, aux coordonnées du tableau', () => {
    const html = renderToStaticMarkup(
      createElement(ArrangePreviewGhosts, {
        ghosts: {
          items: [
            { id: 'a', x: 10, y: -20, width: 260, height: 118 },
            { id: 'b', x: 300, y: 40, width: 120, height: 60 }
          ],
          zones: [{ id: 'z', x: -100, y: -50, width: 1320, height: 990 }]
        }
      })
    )
    expect(html).toMatch(/^<svg class="bd-arrange-ghosts"[^>]*aria-hidden="true"/)
    // React écrit `<rect …></rect>` (rect n'est pas un élément vide du HTML).
    const rects = [...html.matchAll(/<rect ([^>]*?)\/?>/g)].map((m) => m[1])
    expect(rects).toHaveLength(3)
    expect(rects[0]).toContain('class="bd-arrange-ghost bd-arrange-ghost--zone"')
    expect(rects[0]).toContain('x="-100" y="-50" width="1320" height="990"')
    expect(rects[1]).toContain('class="bd-arrange-ghost"')
    expect(rects[1]).toContain('x="10" y="-20" width="260" height="118"')
    expect(rects[2]).toContain('x="300" y="40" width="120" height="60"')
    // Aucun texte : rien à traduire, rien à annoncer.
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })

  it('aucun fantôme : SVG vide', () => {
    const html = renderToStaticMarkup(createElement(ArrangePreviewGhosts, { ghosts: { items: [], zones: [] } }))
    expect(html).not.toContain('<rect')
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('branchement (lecture des sources et du CSS)', () => {
  const read = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
  /** Le code seul : les commentaires citent volontiers ce qu'il ne faut PAS faire. */
  const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const boardLf = read('src/renderer/src/flow/BoardView.tsx')
  // Variante CRLF NON normalisée : les vérifications ne doivent pas dépendre des fins de ligne
  // du fichier sur le disque (Windows, autocrlf).
  const variants: Array<[string, string]> = [
    ['LF', boardLf],
    ['CRLF', boardLf.replace(/\n/g, '\r\n')]
  ]

  it('la variante CRLF garde bien des \\r\\n (sinon elle ne vérifierait rien de plus)', () => {
    expect(variants[1][1]).toContain('\r\n')
    expect(variants[1][1]).not.toBe(variants[0][1])
  })

  for (const [eol, board] of variants) {
    it(`BoardView : fantômes DANS <ReactFlow>, jamais à l’export ; barre dans le canevas ; options avant les filtres (${eol})`, () => {
      const open = board.search(/<ReactFlow\s/)
      const close = board.indexOf('</ReactFlow>')
      const layer = board.indexOf('<ArrangePreviewLayer')
      expect(open).toBeGreaterThan(0)
      expect(layer).toBeGreaterThan(open)
      expect(layer).toBeLessThan(close)
      // Après la couche du tracé de lien, gardé par !exporting (le PNG rasterise le portail).
      expect(layer).toBeGreaterThan(board.indexOf('<RouteDrawOverlay'))
      expect(board).toMatch(/\{arrangePreview && !exporting && <ArrangePreviewLayer ghosts=\{arrangePreview\.ghosts\} \/>\}/)
      // Barre : hors de <ReactFlow>, dans .fl-canvas-wrap, après la barre d'aide du tracé.
      const bar = board.indexOf('<ArrangePreviewBar')
      expect(bar).toBeGreaterThan(close)
      expect(bar).toBeGreaterThan(board.indexOf('fl-route-hintbar'))
      expect(board).toMatch(/onApply=\{applyPreview\}/)
      expect(board).toMatch(/onCancel=\{cancelPreview\}/)
      // Ancrages CSS (arrangePreview.css) : la barre d'outils PRÉCÈDE la barre de l'aperçu, qui
      // PRÉCÈDE les recherches de modules (un ancrage doit venir avant dans le DOM).
      expect(board.search(/<Toolbar\s/)).toBeGreaterThan(0)
      expect(bar).toBeGreaterThan(board.search(/<Toolbar\s/))
      expect(bar).toBeLessThan(board.indexOf('<ModuleRunsIndicator'))
      expect(bar).toBeLessThan(board.lastIndexOf('</div>'))
      // Numéro de l'aperçu (focus rendu à « Appliquer ») et cible de retour du focus ; SANS key :
      // un remplacement garde la barre montée, donc l'élément d'avant le PREMIER aperçu.
      const barJsx = board.slice(bar, board.indexOf('/>', bar))
      expect(barJsx).toMatch(/\sseq=\{arrangePreview\.seq\}/)
      expect(barJsx).toMatch(/\sreturnFocus=\{arrangePreview\.returnFocus\}/)
      expect(barJsx).not.toMatch(/\skey=/)
      // Options neuves AVANT hiddenIds, hiddenEdgeIds (test arrangeMenu) ; taille du canevas fournie.
      const call = /useAutoArrange\(\{[\s\S]*?hiddenIds,\s*hiddenEdgeIds\s*\}\)/.exec(board)
      expect(call).not.toBeNull()
      expect(call?.[0]).toContain('getViewportSize: () =>')
      expect(board).toMatch(/preview: arrangePreview, applyPreview, cancelPreview \}/)
    })
  }

  /** Corps et dépendances du `useEffect(() => { … }, [ … ])` qui contient `marker`. */
  function effectAround(source: string, marker: string): { body: string; deps: string[] } {
    const at = source.indexOf(marker)
    expect(at, marker).toBeGreaterThan(0)
    const start = source.lastIndexOf('useEffect(() => {', at)
    expect(start, marker).toBeGreaterThan(0)
    const end = /\n {2}\}, \[([^\]]*)\]\)/g
    end.lastIndex = at
    const close = end.exec(source)
    expect(close, marker).not.toBeNull()
    return {
      body: source.slice(start, close!.index),
      deps: close![1]
        .split(',')
        .map((dep) => dep.trim())
        .filter((dep) => dep !== '')
    }
  }

  for (const [eol, board] of variants) {
    it(`T-0037 BoardView : Ctrl+Z et « Annuler » du haut ferment l’aperçu (undoBoard) ; Rétablir inchangé (${eol})`, () => {
      const source = code(board)
      // L'enveloppe : aperçu ouvert → cancelPreview, sinon l'annulation habituelle.
      expect(source).toMatch(/const arrangePreviewOpen = arrangePreview !== null/)
      expect(source).toMatch(
        /const undoBoard = useCallback\(\s*\(\) => void undoOrClosePreview\(arrangePreviewOpen, \{ undo, cancelPreview \}\),\s*\[arrangePreviewOpen, undo, cancelPreview\]\s*\)/
      )
      // Raccourci : le gestionnaire « undo » est l'enveloppe ; redo et ses dépendances restent.
      const shortcuts = effectAround(source, 'bindingToActionMap(shortcutOverrides)')
      expect(shortcuts.body).toMatch(/const handlers: Record<string, \(\) => void> = \{\s*undo: undoBoard,\s*redo,/)
      expect(shortcuts.deps).toContain('undoBoard')
      expect(shortcuts.deps).toContain('redo')
      // L'ancien `undo` brut ne doit plus être une dépendance : l'enveloppe le porte.
      expect(shortcuts.deps).not.toContain('undo')
      // Barre du haut : le bouton ferme l'aperçu, et reste actif pendant l'aperçu.
      expect(source).toContain('onUndo={undoBoard}')
      expect(source).toContain('canUndo={canUndoOrClosePreview(canUndo, arrangePreviewOpen)}')
      expect(source).toContain('onRedo={redo}')
      expect(source).toContain('canRedo={canRedo}')
      // L'enveloppe est définie APRÈS useAutoArrange (elle lit l'aperçu et cancelPreview).
      expect(source.indexOf('const undoBoard = useCallback(')).toBeGreaterThan(source.search(/useAutoArrange\(\{/))
    })
  }

  it('useAutoArrange : clavier en CAPTURE sur window, SEULEMENT pendant un aperçu, par makePreviewKeyHandler', () => {
    const hook = code(read('src/renderer/src/flow/useAutoArrange.ts'))
    expect(hook).toContain('const previewOpen = preview !== null')
    const keys = effectAround(hook, "window.addEventListener('keydown', onPreviewKey, true)")
    expect(keys.deps).toEqual(['previewOpen', 'applyPreview', 'cancelPreview'])
    // Hors aperçu, aucun écouteur (sinon Entrée et Échap du tableau seraient avalées).
    expect(keys.body).toMatch(/^useEffect\(\(\) => \{\s*if \(!previewOpen\) return\n/)
    expect(keys.body).toMatch(
      /const onPreviewKey = makePreviewKeyHandler\(\{\s*apply: applyPreview,\s*cancel: cancelPreview,\s*blockingUiOpen: \(\) => document\.querySelector\(PREVIEW_BLOCKING_UI_SELECTOR\) !== null\s*\}\)/
    )
    expect(keys.body).toContain("return () => window.removeEventListener('keydown', onPreviewKey, true)")
  })

  it('useAutoArrange : annulation automatique quand les filtres, la frise ou le tracé, le droit d’édition ou le document changent', () => {
    const hook = code(read('src/renderer/src/flow/useAutoArrange.ts'))
    // Valeurs du rendu courant (pas du ref) : l'effet tourne à chaque changement de l'une d'elles.
    expect(hook).toContain('const { handle, canEdit, blocked, hiddenIds, hiddenEdgeIds } = options')
    // (Appliquer revérifie aussi, avec `current` : ce n'est pas cet appel-là.)
    const stale = effectAround(hook, 'previewStaleReason(shown.snapshot, { handle')
    expect([...stale.deps].sort()).toEqual(
      ['blocked', 'canEdit', 'dropStalePreview', 'handle', 'hiddenEdgeIds', 'hiddenIds', 'preview'].sort()
    )
    expect(stale.body).toContain('const shown = previewRef.current')
    // La RAISON est transmise : le message en dépend (previewCancelledKey).
    expect(stale.body).toMatch(
      /const reason = previewStaleReason\(shown\.snapshot, \{ handle, canEdit, blocked, hiddenIds, hiddenEdgeIds \}\)\s*if \(reason !== null\) dropStalePreview\(reason\)/
    )
    // dropStalePreview : fermé SANS rendre la vue, avec le message de la raison.
    expect(hook).toMatch(
      /const dropStalePreview = useCallback\(\s*\(reason: PreviewCancelReason\) => \{\s*if \(!previewRef\.current\) return\s*closePreview\(false\)\s*pushToast\(t\(previewCancelledKey\(reason\)\), 'info'\)/
    )
    // Nœuds ou liens modifiés : « le tableau a changé ».
    expect(hook).toContain("watchBoardEdits(next.snapshot.handle.doc, () => dropStalePreview('edited'))")
    // Revérification au clic sur « Appliquer » : même message que l'annulation automatique.
    expect(hook).toMatch(
      /const reason = previewStaleReason\(shown\.snapshot, current\)\s*if \(reason !== null\) \{\s*pushToast\(t\(previewCancelledKey\(reason\)\), 'info'\)\s*return\s*\}/
    )
    // Plus aucun message « le tableau a changé » écrit en dur.
    expect(hook.match(/'arrange\.preview\.cancelledChanged'/g)).toHaveLength(1)
  })

  it('useAutoArrange : numéro neuf à chaque aperçu ; cible de retour du focus lue au PREMIER déclenchement', () => {
    const hook = code(read('src/renderer/src/flow/useAutoArrange.ts'))
    expect(hook).toMatch(
      /seqRef\.current \+= 1\s*setPreview\(\{ \.\.\.next, seq: seqRef\.current, returnFocus: returnFocusRef\.current \}\)/
    )
    // Dans arrange(), après le garde de la question, seulement hors aperçu (un remplacement
    // garde la cible du premier), et AVANT run (donc avant la question éventuelle).
    const arrange = hook.slice(hook.indexOf('const arrange = useCallback('), hook.indexOf('const resolveConfirm = useCallback('))
    expect(arrange).toMatch(
      /if \(pendingRef\.current\) return\s*if \(!previewRef\.current\) returnFocusRef\.current = focusedElement\(\)\s*const \{ getNodes, getEdges, hiddenIds, hiddenEdgeIds \} = optionsRef\.current\s*const scope = searchFocus\s*\? withSearchSeed\(selectedIds, searchFocus, \{ nodes: getNodes\(\), edges: getEdges\(\), hiddenIds, hiddenEdgeIds \}\)\s*: selectedIds\s*run\(scope, mode, 'ask'\)/
    )
    // Aucune autre écriture de la cible (ni à la fermeture, ni à la question).
    expect(hook.match(/returnFocusRef\.current =/g)).toHaveLength(1)
  })

  it('useAutoArrange : document surveillé par observeDeep, jamais doc.on(update) ; cadrage sans fitBounds', () => {
    const hook = code(read('src/renderer/src/flow/useAutoArrange.ts'))
    expect(hook).toContain('watchBoardEdits(')
    expect(hook).not.toMatch(/\.on\(\s*'update'/)
    expect(hook).toMatch(/getViewportForBounds\(/)
    expect(hook).not.toMatch(/fitBounds\(/)
    expect(hook).toContain("useArrangePrefs.getState().preview === true")
    // Le crochet n'appelle pas le store React Flow (les tests le rendent sans fournisseur).
    expect(hook).not.toMatch(/\buseStore(Api)?\(/)
    const run = code(read('src/renderer/src/flow/arrangeRun.ts'))
    expect(run).toMatch(/observeDeep\(listener\)/)
    expect(run).not.toMatch(/\.on\(\s*'update'/)
  })

  it('composant : aperçu remplacé (nouveau seq) → « Appliquer » reprend le focus ; pas au montage (autoFocus)', () => {
    const component = code(read('src/renderer/src/components/board/ArrangePreview.tsx'))
    // (Le 1er « refocusApplyOnReplace( » est la déclaration de la fonction : marqueur = l'appel.)
    const refocus = effectAround(component, 'refocusApplyOnReplace(\n      applyRef.current')
    expect(refocus.deps).toEqual(['seq'])
    expect(component).toContain('const shownSeqRef = useRef(seq)')
    expect(refocus.body).toMatch(
      /if \(shownSeqRef\.current === seq\) return\s*shownSeqRef\.current = seq\s*refocusApplyOnReplace\(\s*applyRef\.current,\s*document\.activeElement,\s*document\.querySelector\(PREVIEW_BLOCKING_UI_SELECTOR\) !== null\s*\)/
    )
    // La référence est posée sur « Appliquer », qui garde son autoFocus (ouverture).
    expect(component).toMatch(/<button\s+ref=\{applyRef\}\s+type="button"\s+className="cm-btn cm-btn--sm cm-btn--primary"\s+autoFocus/)
  })

  it('composant : le focus d’avant l’aperçu est lu au PREMIER rendu et rendu au démontage de la barre', () => {
    const component = code(read('src/renderer/src/components/board/ArrangePreview.tsx'))
    // Avant l'autoFocus d'« Appliquer » (les effets passent après) ; la cible lue par le crochet
    // au premier déclenchement (avant la question) passe devant.
    expect(component).toContain(
      'const openerRef = useRef<HTMLElement | null>(returnFocus === undefined ? activeElement() : returnFocus)'
    )
    const cleanup = effectAround(component, 'restoreFocusAfterPreview(opener, bar, document)')
    // Une seule fois : au montage (lecture), au démontage (retour).
    expect(cleanup.deps).toEqual([])
    expect(cleanup.body).toContain('const bar = barRef.current')
    expect(cleanup.body).toContain('const opener = openerRef.current')
    expect(cleanup.body).toContain('return () => restoreFocusAfterPreview(opener, bar, document)')
    expect(component).toMatch(/<div ref=\{barRef\} className="bd-arrange-preview"/)
  })

  it('composant : fantômes dans <ViewportPortal> ; CSS sans événements, trait constant, barre calquée sur le tracé', () => {
    const component = read('src/renderer/src/components/board/ArrangePreview.tsx')
    expect(component).toMatch(/<ViewportPortal>\s*<ArrangePreviewGhosts ghosts=\{ghosts\} \/>\s*<\/ViewportPortal>/)
    expect(component).toContain("import './arrangePreview.css'")
    const css = read('src/renderer/src/components/board/arrangePreview.css')
    const block = (selector: string): string => {
      const start = css.indexOf(`${selector} {`)
      expect(start, selector).toBeGreaterThanOrEqual(0)
      return css.slice(start, css.indexOf('}', start))
    }
    const svg = block('.bd-arrange-ghosts')
    expect(svg).toContain('position: absolute;')
    expect(svg).toContain('overflow: visible;')
    expect(svg).toContain('pointer-events: none;')
    expect(block('.bd-arrange-ghost')).toContain('vector-effect: non-scaling-stroke;')
    expect(block('.bd-arrange-ghost')).toContain('stroke-dasharray')
    expect(block('.bd-arrange-ghost')).toContain('var(--accent)')
    const bar = block('.bd-arrange-preview')
    expect(bar).toContain('position: absolute;')
    expect(bar).toContain('z-index: 27;')
  })

  it('CSS : la barre passe à la ligne par blocs entiers (icône jamais seule, boutons jamais séparés)', () => {
    const css = read('src/renderer/src/components/board/arrangePreview.css')
    const block = (selector: string): string => {
      const start = css.indexOf(`\n${selector} {`)
      expect(start, selector).toBeGreaterThanOrEqual(0)
      return css.slice(start, css.indexOf('}', start))
    }
    // La barre range ses deux blocs sur une ou deux rangées, centrées.
    const bar = block('.bd-arrange-preview')
    expect(bar).toContain('display: flex;')
    expect(bar).toContain('flex-wrap: wrap;')
    expect(bar).toContain('justify-content: center;')
    // Message : icône + texte sur UNE rangée (pas de flex-wrap), le texte se replie à côté de
    // l'icône. Base de 24em (300 px à 12,5 px) : au-dessous, il prend une rangée à lui ; bornée à
    // sa largeur utile, pour qu'un texte court ne passe pas à la ligne pour rien.
    const message = block('.bd-arrange-preview__message')
    expect(message).toContain('display: flex;')
    expect(message).not.toContain('flex-wrap')
    expect(message).toContain('flex: 1 1 24em;')
    expect(message).toContain('min-width: 0;')
    expect(message).toContain('max-width: max-content;')
    expect(bar).toContain('font-size: 12.5px;')
    expect(block('.bd-arrange-preview__icon')).toContain('flex: none;')
    expect(block('.bd-arrange-preview__text')).toContain('min-width: 0;')
    // Commandes : l'aide clavier (sur une ligne), puis les deux boutons, qui ne se quittent pas.
    const controls = block('.bd-arrange-preview__controls')
    expect(controls).toContain('display: flex;')
    expect(controls).toContain('flex-wrap: wrap;')
    expect(controls).toContain('justify-content: center;')
    expect(block('.bd-arrange-preview__keys')).toContain('white-space: nowrap;')
    const actions = block('.bd-arrange-preview__actions')
    expect(actions).toContain('display: flex;')
    expect(actions).toContain('flex: none;')
    expect(actions).not.toContain('flex-wrap')
  })

  it('CSS : barre EN BAS, dans une bande qu’aucune barre ni aucun panneau n’occupe (valeurs tirées des autres feuilles)', () => {
    const sheet = (file: string): string => read(`src/renderer/src/${file}`)
    /**
     * Corps de la règle dont le sélecteur est EXACTEMENT `selector` (suivi de « { »), SEUL : une
     * occurrence en fin de liste (« a,\n b { ») est sautée.
     */
    const rule = (css: string, selector: string): string => {
      let start = css.indexOf(`${selector} {`)
      while (start > 0 && /,\s*$/.test(css.slice(Math.max(0, start - 4), start))) {
        start = css.indexOf(`${selector} {`, start + 1)
      }
      expect(start, selector).toBeGreaterThanOrEqual(0)
      return css.slice(start + selector.length + 2, css.indexOf('}', start))
    }
    /** Valeur en px d'une propriété (`prop: 12px;`) dans un corps de règle. */
    const px = (body: string, prop: string): number => {
      const match = new RegExp(`(?:^|[\\s;])${prop.replace(/[-[\]]/g, '\\$&')}:\\s*(-?\\d+)px;`).exec(body)
      expect(match, prop).not.toBeNull()
      return Number(match![1])
    }
    const css = sheet('components/board/arrangePreview.css')
    const board = sheet('components/board/board.css')
    const minimapCss = sheet('components/board/minimap.css')
    const tokens = sheet('styles/tokens.css')
    const GAP = px(tokens, '--sp-3')
    expect(GAP).toBe(12)

    // ——— Obstacles, lus dans leurs feuilles. ———
    const minimap = rule(minimapCss, '.bd-minimap')
    const minimapRight = px(minimap, 'right')
    const minimapWidth = px(minimap, 'width')
    const minimapRightRail = px(rule(minimapCss, ".fl-canvas-wrap:has(.bd-toolbar[data-position='right']) .bd-minimap"), 'right')
    const rail = px(
      rule(
        board,
        ".fl-canvas-wrap:has(> .bd-toolbar:not([data-position='right']):not([data-position='top']):not([data-position='bottom']))"
      ),
      'padding-left'
    )
    const side = px(rule(board, '.bd-side'), 'width')
    const dockShift = px(rule(board, '.fl-canvas-wrap:has(.bd-side) .bd-dock'), 'right')
    const dockShiftRail = px(
      rule(board, ".fl-canvas-wrap:has(.bd-side):has(.bd-toolbar[data-position='right']) .bd-dock"),
      'right'
    )
    const legendWidth = px(rule(sheet('components/board/legend.css'), '.bd-legend'), 'width')
    const sourcesWidth = px(rule(sheet('components/board/details.css'), '.bd-sources'), 'width')
    const filter = rule(board, '.bd-filter')
    const filterRight = px(filter, 'left') + px(filter, 'width')
    // Barre d'outils horizontale : bouton 30 px + padding var(--sp-1) + bordure 1 px.
    expect(rule(board, '.bd-toolbar__btn')).toContain('height: 30px;')
    expect(board).toMatch(/padding: var\(--sp-1\) 6px;\s*border-width: 1px;/)
    const toolbarHeight = 30 + 2 * px(tokens, '--sp-1') + 2
    expect(rule(board, ".bd-toolbar[data-position='bottom']")).toMatch(/top: auto;\s*bottom: var\(--sp-3\);/)
    const modrunsBottom = px(rule(sheet('components/modules/modules.css'), '.bd-modruns'), 'bottom')

    // ——— Base : en bas (plus de `top`), bande bornée par max() des retraits, centrée. ———
    const base = rule(css, '.bd-arrange-preview')
    expect(base).not.toMatch(/(^|\s)top:/)
    expect(base).not.toContain('transform')
    expect(base).toContain('bottom: var(--sp-5);')
    expect(px(tokens, '--sp-5')).toBe(24) // au-dessus de la mention React Flow (≈ 15 px)
    expect(base).toContain('left: max(var(--bd-ap-left-rail), var(--bd-ap-left-filter), var(--bd-ap-minimap));')
    expect(base).toContain('right: max(var(--bd-ap-right-column), var(--bd-ap-right-float), var(--bd-ap-minimap));')
    expect(base).toContain('width: fit-content;')
    expect(base).toContain('margin: 0 auto;')
    expect(base).toContain('flex-wrap: wrap;')
    // Mini-carte : retraits symétriques (la barre reste centrée), 12 px d'écart.
    expect(px(base, '--bd-ap-minimap')).toBe(minimapRight + minimapWidth + GAP)
    expect(px(base, '--bd-ap-left-rail')).toBe(rail + GAP)
    expect(px(base, '--bd-ap-left-filter')).toBe(0)
    expect(px(base, '--bd-ap-right-column')).toBe(GAP)
    expect(px(base, '--bd-ap-right-float')).toBe(0)

    const RIGHT = ".fl-canvas-wrap:has(> .bd-toolbar[data-position='right'])"
    const BOTTOM = ".fl-canvas-wrap:has(> .bd-toolbar[data-position='bottom'])"
    for (const position of ['top', 'bottom', 'right']) {
      expect(css, position).toContain(`.fl-canvas-wrap:has(> .bd-toolbar[data-position='${position}']) .bd-arrange-preview`)
    }
    expect(px(rule(css, `${RIGHT} .bd-arrange-preview`), '--bd-ap-minimap')).toBe(minimapRightRail + minimapWidth + GAP)
    // Barre d'outils en bas : 8 px au-dessus (ancrage ; valeur fixe si anchor() n'est pas compris).
    expect(css).toMatch(/\.bd-toolbar\[data-position='bottom'\] \{\s*anchor-name: --bd-arrange-toolbar;\s*\}/)
    const bottomRule = rule(css, `${BOTTOM} .bd-arrange-preview`)
    expect(px(bottomRule, 'bottom')).toBe(GAP + toolbarHeight + 8)
    expect(bottomRule).toContain(`bottom: calc(anchor(--bd-arrange-toolbar top, ${GAP + toolbarHeight}px) + 8px);`)
    // Colonne de droite (panneau latéral ou panneau ancré), qui couvre la mini-carte.
    const column = rule(css, '.fl-canvas-wrap:has(.bd-side, .bd-dock) .bd-arrange-preview')
    expect(px(column, '--bd-ap-minimap')).toBe(0)
    expect(px(column, '--bd-ap-right-column')).toBe(side + GAP)
    const columnRail = rule(css, `.fl-canvas-wrap:has(.bd-side, .bd-dock):has(> .bd-toolbar[data-position='right']) .bd-arrange-preview`)
    expect(px(columnRail, '--bd-ap-minimap')).toBe(0)
    expect(px(columnRail, '--bd-ap-right-column')).toBe(side + rail + GAP)
    // Légende / Sources flottantes à gauche du panneau latéral.
    expect(dockShift).toBe(side + GAP)
    const float = (selector: string): number => px(rule(css, `${selector} .bd-arrange-preview`), '--bd-ap-right-float')
    expect(float('.fl-canvas-wrap:has(.bd-side):has(.bd-legend)')).toBe(dockShift + legendWidth + GAP)
    expect(float('.fl-canvas-wrap:has(.bd-side):has(.bd-sources)')).toBe(dockShift + sourcesWidth + GAP)
    expect(float(".fl-canvas-wrap:has(.bd-side):has(.bd-legend):has(> .bd-toolbar[data-position='right'])")).toBe(
      dockShiftRail + legendWidth + GAP
    )
    expect(float(".fl-canvas-wrap:has(.bd-side):has(.bd-sources):has(> .bd-toolbar[data-position='right'])")).toBe(
      dockShiftRail + sourcesWidth + GAP
    )
    // Sources (plus large) APRÈS Légende : à spécificité égale, la dernière l'emporte.
    expect(css.indexOf('.fl-canvas-wrap:has(.bd-side):has(.bd-sources) .bd-arrange-preview')).toBeGreaterThan(
      css.indexOf('.fl-canvas-wrap:has(.bd-side):has(.bd-legend) .bd-arrange-preview')
    )
    // Filtres à gauche : 328 px si la bande garde au moins --bd-ap-band-min une fois retirés
    // aussi les retraits de droite, sinon 0 (jamais un retrait partiel). Constat CSS-2 : le
    // retrait était supprimé À TOUTES LES LARGEURS avec le panneau latéral + Légende / Sources.
    const bandMin = px(base, '--bd-ap-band-min')
    expect(bandMin).toBe(320)
    const filt = filterRight + GAP
    const flat = (body: string): string => body.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')')
    expect(flat(rule(css, '.fl-canvas-wrap:has(.bd-filter) .bd-arrange-preview'))).toContain(
      '--bd-ap-left-filter: round(down, clamp(0px, calc(100% - max(var(--bd-ap-right-column), var(--bd-ap-right-float), ' +
        `var(--bd-ap-minimap)) - var(--bd-ap-band-min)), ${filt}px), ${filt}px);`
    )
    // Une seule règle pose ce retrait (plus d'exception qui le supprime sans condition).
    expect(css.match(/--bd-ap-left-filter:/g)).toHaveLength(2)
    expect(css).not.toContain(':has(.bd-dock):has(.bd-filter)')
    /** La même règle en JS : W = largeur du canevas, right = retrait à droite (le plus grand). */
    const leftFilter = (W: number, right: number): number =>
      Math.floor(Math.min(Math.max(W - right - bandMin, 0), filt) / filt) * filt
    // Recherches de modules : 8 px au-dessus de la barre (valeur de repli = leur place d'origine).
    expect(css).toContain('anchor-name: --bd-arrange-preview;')
    expect(rule(css, '.fl-canvas-wrap:has(> .bd-arrange-preview) .bd-modruns')).toContain(
      `bottom: calc(anchor(--bd-arrange-preview top, ${modrunsBottom - 8}px) + 8px);`
    )

    // Les barres du HAUT (où était l'aperçu) n'ont pas bougé : rien à y recouvrir.
    expect(rule(sheet('components/board/edgeToolbar.css'), '.et-bar')).toContain('top: 56px;')
    expect(rule(board, ".fl-canvas-wrap:has(.bd-toolbar[data-position='top']) .bd-search")).toContain('top: 56px;')
    expect(rule(sheet('flow/canvas.css'), '.fl-route-hintbar')).toContain('top: 56px;')

    // Largeur de la bande, de la largeur minimale de la fenêtre (1 024 px) à 1 920 px, dans
    // chaque cas : au moins --bd-ap-band-min, de quoi garder l'aide clavier (nowrap, ≈ 176 px en
    // français) au-dessus des deux boutons sans débordement (mesuré dans Chromium).
    const ruleValue = (selector: string, variable: string): number => px(rule(css, `${selector} .bd-arrange-preview`), variable)
    const mm = px(base, '--bd-ap-minimap')
    const mmRail = ruleValue(RIGHT, '--bd-ap-minimap')
    const leftRail = px(base, '--bd-ap-left-rail')
    const leftNone = GAP
    const col = px(column, '--bd-ap-right-column')
    const colRail = px(columnRail, '--bd-ap-right-column')
    const legend = dockShift + legendWidth + GAP
    const sources = dockShift + sourcesWidth + GAP
    const legendRail = dockShiftRail + legendWidth + GAP
    const sourcesRail = dockShiftRail + sourcesWidth + GAP
    // [cas, retrait à gauche hors filtres, retrait à droite (le plus grand), filtres ouverts]
    const cases: Array<[string, number, number, boolean]> = [
      ['rail gauche', Math.max(leftRail, mm), mm, false],
      ['rail droit', Math.max(leftNone, mmRail), mmRail, false],
      ['filtres', Math.max(leftRail, mm), mm, true],
      ['filtres + rail droit', Math.max(leftNone, mmRail), mmRail, true],
      ['panneau latéral', leftRail, col, false],
      ['panneau latéral + barre en haut', leftNone, col, false],
      ['panneau latéral + rail droit', leftNone, colRail, false],
      ['panneau latéral + filtres', leftRail, col, true],
      ['panneau latéral + rail droit + filtres', leftNone, colRail, true],
      ['panneau latéral + Légende', leftRail, legend, false],
      ['panneau latéral + Sources', leftRail, sources, false],
      ['panneau latéral + Sources + rail droit', leftNone, sourcesRail, false],
      ['panneau latéral + Légende + filtres', leftRail, legend, true],
      ['panneau latéral + Sources + filtres', leftRail, sources, true],
      ['panneau latéral + Légende + rail droit + filtres', leftNone, legendRail, true],
      ['panneau latéral + Sources + rail droit + filtres', leftNone, sourcesRail, true]
    ]
    for (const W of [1024, 1280, 1440, 1600, 1920]) {
      for (const [label, leftOthers, right, filter] of cases) {
        const left = Math.max(leftOthers, filter ? leftFilter(W, right) : 0)
        expect(W - left - right, `${label}, ${W} px`).toBeGreaterThanOrEqual(bandMin)
        // Panneau des filtres dégagé dès que la bande garde son minimum à côté de lui.
        if (filter) expect(left >= filt, `${label}, ${W} px`).toBe(W - Math.max(leftOthers, filt) - right >= bandMin)
      }
    }
    // Sans panneau latéral, rien ne change à 1 024 px : le panneau des filtres est dégagé.
    expect(leftFilter(1024, mm)).toBe(filt)
    expect(leftFilter(1024, mmRail)).toBe(filt)
    expect(leftFilter(1024, col)).toBe(filt)
    expect(leftFilter(1024, colRail)).toBe(filt)
    // Cas du constat : panneau latéral + Légende + filtres à 1 440 px → bande 328..866 (538 px),
    // panneau des filtres dégagé ; Sources à 1 600 px → 328..956 (628 px).
    expect(leftFilter(1440, legend)).toBe(filt)
    expect(1440 - filt - legend).toBe(538)
    expect(leftFilter(1600, sources)).toBe(filt)
    expect(1600 - filt - sources).toBe(628)
    // Canevas trop étroit pour les deux : seuils 328 + 574 + 320 = 1 222 px (Légende), 1 292 px
    // (Sources) ; 1 265 / 1 335 px avec le rail à droite. Au-dessous, aucun retrait.
    expect(leftFilter(1024, legend)).toBe(0)
    expect(leftFilter(1221, legend)).toBe(0)
    expect(leftFilter(1222, legend)).toBe(filt)
    expect(leftFilter(1291, sources)).toBe(0)
    expect(leftFilter(1292, sources)).toBe(filt)
    expect(leftFilter(1265, legendRail)).toBe(filt)
    expect(leftFilter(1335, sourcesRail)).toBe(filt)
  })
})
