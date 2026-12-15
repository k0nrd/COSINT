/**
 * v2.0 (seconde revue P5) — clavier dans la modale générique (fenêtre de résultats et
 * toutes les autres) : tabulation bouclée dans le cadre (du dernier au premier élément
 * et inversement, éléments masqués ignorés), retour du focus à l'élément d'origine à la
 * fermeture (jamais pendant le double montage du mode strict, jamais s'il a été pris
 * ailleurs), `aria-modal` et cadre focalisable. Sans navigateur : éléments simulés.
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { focusEnds, focusReturnTarget, Modal, tabTarget } from '@/components/common/Modal'

interface Fake {
  name: string
  isConnected: boolean
  getClientRects: () => unknown[]
}

const el = (name: string, shown = true, isConnected = true): Fake => ({
  name,
  isConnected,
  getClientRects: () => (shown ? [{}] : [])
})

function frameOf(items: Fake[]): HTMLElement {
  const frame = {
    querySelectorAll: () => items,
    contains: (node: unknown) => node === frame || items.includes(node as Fake)
  }
  return frame as unknown as HTMLElement
}

const as = (fake: Fake): HTMLElement => fake as unknown as HTMLElement

describe('modale — tabulation bouclée dans le cadre', () => {
  const close = el('fermer')
  const search = el('recherche')
  const hidden = el('masqué', false)
  const promote = el('sortir')
  const frame = frameOf([close, search, promote, hidden])

  it('bouts visibles : le premier et le dernier éléments AFFICHÉS', () => {
    expect(focusEnds(frame)).toEqual({ first: close, last: promote })
    expect(focusEnds(frameOf([hidden]))).toBeNull()
  })

  it('Tab sur le dernier → premier ; Maj+Tab sur le premier (ou le cadre) → dernier ; ailleurs : le navigateur', () => {
    expect(tabTarget(frame, as(promote), false)).toBe(close)
    expect(tabTarget(frame, as(close), true)).toBe(promote)
    expect(tabTarget(frame, frame, true)).toBe(promote)
    expect(tabTarget(frame, as(search), false)).toBeNull()
    expect(tabTarget(frame, as(search), true)).toBeNull()
    expect(tabTarget(frame, as(close), false)).toBeNull()
  })

  it('rien de focalisable : le focus reste dans le cadre', () => {
    expect(tabTarget(frameOf([]), null, false)).toBe('stay')
  })
})

describe('modale — retour du focus à la fermeture', () => {
  const body = { name: 'body' } as unknown as Element
  const opener = as(el('ouvrir'))

  it('cadre retiré, focus retombé sur <body> : l’élément d’origine le reprend', () => {
    expect(focusReturnTarget(opener, false, body, body)).toBe(opener)
    expect(focusReturnTarget(opener, false, null, body)).toBe(opener)
  })

  it('pas pendant le faux démontage du mode strict, ni si un autre élément a pris le focus, ni vers un élément retiré', () => {
    expect(focusReturnTarget(opener, true, body, body)).toBeNull()
    expect(focusReturnTarget(opener, false, as(el('champ du tableau')), body)).toBeNull()
    expect(focusReturnTarget(as(el('retiré', true, false)), false, body, body)).toBeNull()
    expect(focusReturnTarget(null, false, body, body)).toBeNull()
  })
})

describe('modale — balisage', () => {
  it('fenêtre modale nommée par son titre, cadre focalisable par programme seulement', () => {
    const html = renderToStaticMarkup(createElement(Modal, { title: 'Réglages', onClose: () => undefined, children: 'corps' }))
    expect(html).toContain('role="dialog" aria-modal="true" aria-label="Réglages" tabindex="-1"')
    expect(html).toContain('<button type="button" class="cm-btn cm-btn--ghost cm-btn--icon"')
  })
})
