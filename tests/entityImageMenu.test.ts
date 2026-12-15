/**
 * v2.0 (D8) — menu d'une image d'entité (flow/EntityImageMenu.tsx), rendu HTML statique :
 * entrées de la maquette dans l'ordre, rôles ARIA (menu, menuitem, menuitemradio coché),
 * visiteur limité aux trois premières actions ; point d'ouverture au clavier.
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EntityImageDisplay } from '@/types'
import {
  contextMenuPoint,
  EntityImageMenu,
  ENTITY_IMAGE_DISPLAYS,
  IMAGE_REF_ATTR,
  imageRefAttr,
  menuFocusTarget
} from '@/flow/EntityImageMenu'
import { setLocale, t } from '@/i18n'

function render(canEdit: boolean, display: EntityImageDisplay = 'inline'): string {
  const noop = (): void => undefined
  return renderToStaticMarkup(
    createElement(EntityImageMenu, {
      screenX: 10,
      screenY: 20,
      display,
      canEdit,
      onOpen: noop,
      onCopy: noop,
      onSave: noop,
      onDisplay: noop,
      onRemove: noop,
      onClose: noop
    })
  )
}

/** Libellés des entrées activables, dans l'ordre (texte sans balises). */
function items(html: string): Array<{ role: string; checked: string | null; label: string }> {
  const out: Array<{ role: string; checked: string | null; label: string }> = []
  const re = /<button[^>]*role="(menuitem|menuitemradio)"([^>]*)>(.*?)<\/button>/g
  for (const match of html.matchAll(re)) {
    const checked = /aria-checked="(true|false)"/.exec(match[0])
    out.push({ role: match[1], checked: checked ? checked[1] : null, label: match[3].replace(/<[^>]+>/g, '') })
  }
  return out
}

describe('EntityImageMenu — rendu', () => {
  it('visiteur : seulement Ouvrir / Copier / Enregistrer, ni modes ni retrait', () => {
    const html = render(false)
    expect(items(html).map((item) => item.label)).toEqual(['Ouvrir l’image', 'Copier l’image', 'Enregistrer l’image sous…'])
    expect(html).not.toContain('menuitemradio')
    expect(html).not.toContain(t('entity.imageDisplay'))
    expect(html).not.toContain(t('entity.imageRemove'))
  })

  it('éditeur : entrées de la maquette dans l’ordre, mode actuel coché, « Retirer l’image » en dernier', () => {
    const html = render(true, 'banner')
    expect(items(html)).toEqual([
      { role: 'menuitem', checked: null, label: 'Ouvrir l’image' },
      { role: 'menuitem', checked: null, label: 'Copier l’image' },
      { role: 'menuitem', checked: null, label: 'Enregistrer l’image sous…' },
      { role: 'menuitemradio', checked: 'false', label: 'Photo de profil' },
      { role: 'menuitemradio', checked: 'true', label: 'Bannière' },
      { role: 'menuitemradio', checked: 'false', label: 'Image dans la fiche' },
      { role: 'menuitem', checked: null, label: 'Retirer l’image' }
    ])
    // Deux séparateurs, un groupe nommé par son intitulé « Afficher comme ».
    expect(html.match(/role="separator"/g)).toHaveLength(2)
    const group = /role="group" aria-labelledby="([^"]+)"/.exec(html)
    expect(group).not.toBeNull()
    expect(html).toContain(`id="${group![1]}"`)
    expect(html).toContain('>Afficher comme<')
    // Coche visible uniquement sur le mode actuel ; danger sur le retrait.
    expect(html.match(/<svg/g)).toHaveLength(1)
    expect(html).toMatch(/fl-add-menu__item--danger[^>]*>Retirer l’image</)
  })

  it('le mode par défaut d’une image sans mode est « Image dans la fiche »', () => {
    const checked = items(render(true)).filter((item) => item.checked === 'true')
    expect(checked.map((item) => item.label)).toEqual(['Image dans la fiche'])
    expect(ENTITY_IMAGE_DISPLAYS).toEqual(['avatar', 'banner', 'inline'])
  })

  it('menu nommé pour un lecteur d’écran ; entrées hors tabulation (flèches)', () => {
    const html = render(true, 'avatar')
    expect(html).toMatch(/role="menu"[^>]*aria-label="Actions de l’image"|aria-label="Actions de l’image"[^>]*role="menu"/)
    const buttons = html.match(/<button[^>]*>/g) ?? []
    expect(buttons).toHaveLength(7)
    for (const button of buttons) expect(button).toContain('tabindex="-1"')
  })

  it('libellés traduits (anglais, polonais)', () => {
    try {
      setLocale('en')
      expect(items(render(true, 'avatar')).map((item) => item.label)).toEqual([
        'Open image',
        'Copy image',
        t('image.saveAs'),
        'Profile photo',
        'Banner',
        'Image in the card',
        t('entity.imageRemove')
      ])
      setLocale('pl')
      expect(render(true)).toContain('>Pokaż jako<')
    } finally {
      setLocale('fr')
    }
  })
})

describe('second review — focus rendu après Échap ou une action (menuFocusTarget)', () => {
  interface FakeEl {
    name: string
    isConnected: boolean
    querySelector: (selectors: string) => FakeEl | null
  }
  const el = (name: string, isConnected = true, children: Record<string, FakeEl> = {}): FakeEl => ({
    name,
    isConnected,
    querySelector: (selectors) => children[selectors] ?? null
  })
  const HASH = 'Abc123_-xyzXYZ0123456789'

  it('l’élément d’origine s’il est toujours dans la page (copier, enregistrer, vignette de la galerie)', () => {
    const opener = el('image')
    expect(menuFocusTarget(opener, el('node'), HASH)).toBe(opener)
  })

  it('élément remplacé (couverture devenue photo de profil) : la même image, retrouvée dans le nœud', () => {
    const avatar = el('avatar')
    const node = el('node', true, { [`[data-image-ref="${HASH}"]`]: avatar })
    expect(menuFocusTarget(el('cover', false), node, HASH)).toBe(avatar)
  })

  it('image retirée ou plus montrée (« +N ») : le nœud ou la galerie ; rien si le conteneur a disparu', () => {
    const node = el('node')
    expect(menuFocusTarget(el('cover', false), node, HASH)).toBe(node)
    // Data-URL inline (avant migration) : pas d'attribut, donc pas de recherche — le conteneur.
    const tricky = el('node', true, { '[data-image-ref="data:image/png;base64,AAAA"]': el('x') })
    expect(menuFocusTarget(el('cover', false), tricky, 'data:image/png;base64,AAAA')).toBe(tricky)
    expect(menuFocusTarget(el('cover', false), el('node', false), HASH)).toBeNull()
    expect(menuFocusTarget(null, null, HASH)).toBeNull()
  })

  it('imageRefAttr : hash de fichier seulement (jamais une data-URL de plusieurs Mo dans le DOM)', () => {
    expect(imageRefAttr(HASH)).toBe(HASH)
    expect(imageRefAttr('data:image/png;base64,AAAA')).toBeUndefined()
    expect(imageRefAttr('a"]>x')).toBeUndefined()
    expect(IMAGE_REF_ATTR).toBe('data-image-ref')
  })
})

describe('contextMenuPoint — ouverture à la souris ou au clavier', () => {
  const target = { getBoundingClientRect: () => ({ left: 100, top: 200, right: 160, bottom: 236 }) }

  it('clic droit dans l’élément : le point du clic', () => {
    expect(contextMenuPoint({ clientX: 120, clientY: 210, currentTarget: target })).toEqual({ x: 120, y: 210 })
  })

  it('Maj+F10 / touche Menu (point hors de l’élément ou 0,0) : coin de l’élément', () => {
    expect(contextMenuPoint({ clientX: 0, clientY: 0, currentTarget: target })).toEqual({ x: 112, y: 212 })
    expect(contextMenuPoint({ clientX: 5, clientY: 900, currentTarget: target })).toEqual({ x: 112, y: 212 })
    const tiny = { getBoundingClientRect: () => ({ left: 10, top: 10, right: 14, bottom: 14 }) }
    expect(contextMenuPoint({ clientX: 0, clientY: 0, currentTarget: tiny })).toEqual({ x: 12, y: 12 })
  })
})
