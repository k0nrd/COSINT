/**
 * v2.0 — rangement automatique « Ranger ▾ » : interface (§1.1-1.4, §1.9, §5, §6.3).
 *
 * Rendu HTML statique (renderToStaticMarkup) du menu ▾, du sous-menu du clic droit, de la
 * barre d'outils et de la confirmation ; fonctions pures (clavier, placement) ; lecture
 * des sources pour ce qui ne se rend pas sans navigateur (portail, menu natif, préload).
 *
 * T-0019 : 7 modes (« Par date de l'événement », « Désencombrer » après un trait), tranche des
 * deux modes par date sous « Par date de l'événement », case « Aperçu avant d'appliquer »
 * (menuitemcheckbox, dernière des 12 entrées focalisables).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ARRANGE_MODES, ARRANGE_SEPARATOR_BEFORE } from '@shared/arrangeModes'
import type { TimeBucket } from '@/lib/arrange/types'
import type { ToolbarPosition } from '@/store/settings'
import {
  ARRANGE_BUCKETS,
  ARRANGE_MENU_MODES,
  ArrangeMenu,
  ArrangeMenuPanel,
  ArrangeSubmenu,
  arrangeMenuPosition,
  chevronMenuFocus,
  focusLeftArrangeMenu,
  keepMenuFocusOnMouseDown,
  menuKeyTarget
} from '@/components/board/ArrangeMenu'
import { ArrangeConfirmDialog } from '@/components/board/ArrangeConfirmDialog'
import { Toolbar } from '@/components/board/Toolbar'
import { tutorialTextParams } from '@/lib/tutorialParams'
import { setLocale, t, type Locale } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

/**
 * Fins de ligne normalisées : `core.autocrlf=true` (défaut de Git pour Windows et des
 * runners windows-latest) extrait les sources en CRLF ; une assertion écrite avec `\n`
 * casserait alors `npm test` sous Windows (constat T1).
 */
const lf = (text: string): string => text.replace(/\r\n/g, '\n')
const root = (file: string): string => lf(readFileSync(resolve(__dirname, '..', file), 'utf8'))
const noop = (): void => undefined

afterEach(() => setLocale('fr'))

function panel(
  bucket: TimeBucket = 'auto',
  shortcutLabel: string | null = 'Ctrl + Maj + L',
  preview = false
): string {
  return renderToStaticMarkup(
    createElement(ArrangeMenuPanel, {
      id: 'm',
      prefs: { bucket },
      preview,
      shortcutLabel,
      onPick: noop,
      onPrefsChange: noop,
      onPreviewChange: noop
    })
  )
}

function count(html: string, needle: string): number {
  return html.split(needle).length - 1
}

/** Textes attendus (§5.1 ; T-0019 : 7 modes, libellé neuf des tranches, case d'aperçu), par langue. */
const EXPECTED: Record<Locale, { modes: string[]; bucket: string; buckets: string[]; preview: string }> = {
  fr: {
    modes: [
      'Intelligent',
      'Par liens',
      'Par type et famille de fichier',
      'Par date de mise sur le tableau',
      'Par date de l’événement',
      'En grille',
      'Désencombrer'
    ],
    bucket: 'Une colonne par (modes par date)',
    buckets: ['Auto', 'jour', 'semaine', 'mois'],
    preview: 'Aperçu avant d’appliquer'
  },
  en: {
    modes: [
      'Smart',
      'By links',
      'By type and file family',
      'By date added to the board',
      'By event date',
      'In a grid',
      'Declutter'
    ],
    bucket: 'One column per (date modes)',
    buckets: ['Auto', 'day', 'week', 'month'],
    preview: 'Preview before applying'
  },
  pl: {
    modes: [
      'Inteligentnie',
      'Według połączeń',
      'Według typu i rodzaju pliku',
      'Według daty dodania do tablicy',
      'Według daty wydarzenia',
      'W siatce',
      'Rozsuń nakładające się'
    ],
    bucket: 'Jedna kolumna na (tryby według daty)',
    buckets: ['Auto', 'dzień', 'tydzień', 'miesiąc'],
    preview: 'Podgląd przed zastosowaniem'
  }
}

describe('menu ▾ — contenu dans les trois langues', () => {
  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`7 modes, « ${EXPECTED[locale].bucket} », 4 tranches et la case d’aperçu (${locale})`, () => {
      setLocale(locale)
      const html = panel()
      for (const label of EXPECTED[locale].modes) expect(html).toContain(`>${label}</span>`)
      expect(html).toContain(`>${EXPECTED[locale].bucket}</span>`)
      for (const label of EXPECTED[locale].buckets) expect(html).toContain(`>${label}</button>`)
      expect(html).toContain(`>${EXPECTED[locale].preview}</span>`)
      // Indications grises : une par mode, et celle de la case.
      for (const { hintKey } of ARRANGE_MENU_MODES) expect(html).toContain(t(hintKey))
      expect(html).toContain(t('arrange.opt.preview.hint'))
    })
  }

  it('ordre des modes : celui de ARRANGE_MODES (liste exhaustive), notes Chronologie des deux modes par date', () => {
    expect(ARRANGE_MENU_MODES.map((m) => m.mode)).toEqual([...ARRANGE_MODES])
    expect(ARRANGE_MENU_MODES.map((m) => m.mode)).toEqual(['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'])
    expect(ARRANGE_MENU_MODES.find((m) => m.mode === 'added')?.titleKey).toBe('arrange.mode.added.title')
    expect(ARRANGE_MENU_MODES.find((m) => m.mode === 'event')?.titleKey).toBe('arrange.mode.event.title')
    for (const { mode, labelKey, hintKey } of ARRANGE_MENU_MODES) {
      expect(labelKey).toBe(`arrange.mode.${mode}`)
      expect(hintKey).toBe(`arrange.mode.${mode}.hint`)
    }
    expect(ARRANGE_BUCKETS).toEqual(['auto', 'day', 'week', 'month'])
    const html = panel()
    const positions = EXPECTED.fr.modes.map((label) => html.indexOf(`>${label}</span>`))
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(0)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    // La tranche, rendue UNE fois, est SOUS « Par date de l’événement » et avant « En grille ».
    const bucket = html.indexOf(`>${EXPECTED.fr.bucket}</span>`)
    expect(count(html, `>${EXPECTED.fr.bucket}</span>`)).toBe(1)
    expect(bucket).toBeGreaterThan(positions[4])
    expect(bucket).toBeLessThan(positions[5])
    // Un trait entre « En grille » et « Désencombrer », un autre avant la case, en dernier.
    const separators = [...html.matchAll(/role="separator"/g)].map((m) => m.index ?? -1)
    expect(separators).toHaveLength(2)
    expect(separators[0]).toBeGreaterThan(positions[5])
    expect(separators[0]).toBeLessThan(positions[6])
    const checkbox = html.indexOf('role="menuitemcheckbox"')
    expect(separators[1]).toBeGreaterThan(positions[6])
    expect(separators[1]).toBeLessThan(checkbox)
    expect(html.indexOf(`>${EXPECTED.fr.preview}</span>`)).toBeGreaterThan(checkbox)
  })

  it('raccourci effectif affiché à droite d’« Intelligent », absent sans raccourci', () => {
    expect(panel('auto', 'Ctrl + Maj + L')).toContain('<kbd class="bd-arrange-menu__kbd">Ctrl + Maj + L</kbd>')
    expect(panel('auto', null)).not.toContain('<kbd')
  })

  it('notes : title des deux modes par date et de la pastille Auto (texte des deux modes)', () => {
    const html = panel()
    expect(html).toContain(`title="${t('arrange.mode.added.title').replace(/"/g, '&quot;')}"`)
    expect(html).toContain(`title="${t('arrange.mode.event.title').replace(/"/g, '&quot;')}"`)
    expect(html).toContain(`title="${t('arrange.opt.bucket.autoTitleDates')}"`)
    // Un seul title par mode qui en a un, plus celui d'Auto.
    expect(count(html, ' title="')).toBe(3)
  })
})

describe('menu ▾ — ARIA', () => {
  it('menu étiqueté, 7 menuitem, 4 menuitemradio dans un group, une case menuitemcheckbox décochée', () => {
    const html = panel('week')
    expect(html).toContain('role="menu"')
    expect(html).toContain(`aria-label="${t('arrange.menuLabel')}"`)
    expect(count(html, 'role="menuitem"')).toBe(7)
    expect(count(html, 'role="menuitemradio"')).toBe(4)
    expect(count(html, 'role="group"')).toBe(1)
    const group = html.slice(html.indexOf('role="group"'), html.indexOf(`>${EXPECTED.fr.modes[5]}</span>`))
    expect(count(group, 'role="menuitemradio"')).toBe(4)
    expect(count(group, 'menuitemcheckbox')).toBe(0)
    expect(count(html, 'role="separator"')).toBe(2)
    // Une seule case, de menu (pas de case HTML), décochée par défaut, sans repère ✓.
    expect(count(html, 'role="menuitemcheckbox"')).toBe(1)
    expect(html).toMatch(/role="menuitemcheckbox" tabindex="-1" data-arrange-item="" aria-checked="false"/)
    expect(html).not.toContain('✓')
    expect(count(html, 'aria-checked="true"')).toBe(1)
    expect(html).toMatch(/aria-checked="true"[^>]*>semaine<\/button>/)
    expect(html).not.toContain('type="checkbox"')
  })

  it('case cochée : aria-checked="true" et repère ✓ (masqué aux lecteurs d’écran)', () => {
    const html = panel('week', 'Ctrl + Maj + L', true)
    expect(html).toMatch(/role="menuitemcheckbox" tabindex="-1" data-arrange-item="" aria-checked="true"/)
    expect(count(html, 'aria-checked="true"')).toBe(2)
    const box = html.slice(html.indexOf('role="menuitemcheckbox"'))
    expect(box).toMatch(/<span class="bd-arrange-menu__mark bd-arrange-menu__mark--box" aria-hidden="true">✓<\/span>/)
    expect(count(html, '✓')).toBe(1)
  })

  it('chaque indication est reliée par aria-describedby, chaque libellé par aria-labelledby', () => {
    const html = panel()
    const described = [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1])
    // 7 modes + la case d'aperçu.
    expect(described).toHaveLength(8)
    for (const id of described) expect(html).toContain(`id="${id}"`)
    const labelled = [...html.matchAll(/role="menuitem"[^>]*aria-labelledby="([^"]+)"/g)].map((m) => m[1])
    expect(labelled).toHaveLength(7)
    for (const id of labelled) expect(html).toContain(`id="${id}"`)
    const checkbox = /role="menuitemcheckbox"[^>]*aria-labelledby="([^"]+)" aria-describedby="([^"]+)"/.exec(html)
    expect(checkbox).not.toBeNull()
    expect(html).toContain(`id="${checkbox?.[1]}" class="bd-arrange-menu__label">${t('arrange.opt.preview')}</span>`)
    expect(html).toContain(`id="${checkbox?.[2]}" class="bd-arrange-menu__hint">${t('arrange.opt.preview.hint')}</span>`)
    // Titre « RANGER » décoratif.
    expect(html).toMatch(/class="fl-add-menu__title" aria-hidden="true">Ranger</)
  })

  it('12 entrées focalisables dans l’ordre (T-0019) ; les traits n’en sont pas', () => {
    const html = panel()
    const items = html
      .split('data-arrange-item=""')
      .slice(1)
      .map((part) => {
        const button = part.slice(0, part.indexOf('</button>') + '</button>'.length)
        const label = /class="bd-arrange-menu__label">([^<]*)</.exec(button)
        return label ? label[1] : (/>([^<]*)<\/button>$/.exec(button)?.[1] ?? '?')
      })
    expect(items).toEqual([
      'Intelligent',
      'Par liens',
      'Par type et famille de fichier',
      'Par date de mise sur le tableau',
      'Par date de l’événement',
      'Auto',
      'jour',
      'semaine',
      'mois',
      'En grille',
      'Désencombrer',
      'Aperçu avant d’appliquer'
    ])
    expect(html).not.toMatch(/role="separator"[^>]*data-arrange-item/)
    expect(html).not.toMatch(/data-arrange-item=""[^>]*role="separator"/)
  })

  it('case d’aperçu : bascule sans fermer le menu ni lancer de mode ; le menu la relie au store', () => {
    const source = root('src/renderer/src/components/board/ArrangeMenu.tsx')
    const start = source.indexOf('role="menuitemcheckbox"')
    expect(start).toBeGreaterThan(0)
    const button = source.slice(start, source.indexOf('</button>', start))
    expect(button).toContain('onClick={() => onPreviewChange(!preview)}')
    expect(button).not.toContain('onPick')
    expect(button).not.toContain('onClose')
    expect(button).not.toContain('type="checkbox"')
    // ArrangeMenu lit l'option dans le store des préférences par poste et la passe au panneau.
    expect(source).toContain('useArrangePrefs((state) => state.preview)')
    expect(source).toContain('useArrangePrefs((state) => state.setPreview)')
    expect(source).toContain('onPreviewChange={setPreview}')
    // Liste des modes exhaustive : Record sur ArrangeModeId, dérivée de ARRANGE_MODES.
    expect(source).toContain('const MODE_KEYS: Record<ArrangeModeId, ArrangeMenuModeKeys> = {')
    expect(source).toMatch(/ARRANGE_MENU_MODES[^=]*= ARRANGE_MODES\.map\(/)
  })

  it('bouton fermé : flèche aria-haspopup="menu", aria-expanded="false", sans aria-controls', () => {
    const html = renderToStaticMarkup(createElement(ArrangeMenu, { onArrange: noop, toolbarPosition: 'left' }))
    expect(html).toMatch(/aria-haspopup="menu" aria-expanded="false"/)
    expect(html).not.toContain('aria-controls')
    expect(html).not.toContain('role="menu"')
    expect(html).toContain(`aria-label="${t('toolbar.arrangeMore')}"`)
    // Nom du bouton principal : raccourci effectif par défaut.
    expect(html).toContain(`aria-label="${t('toolbar.arrange', { shortcut: 'Ctrl + Maj + L' })}"`)
    expect(html).toContain('class="bd-arrange__label" aria-hidden="true">Ranger</span>')
  })

  it('sous-menu du clic droit : replié, puis déplié avec les 7 modes et un trait avant Désencombrer', () => {
    const closed = renderToStaticMarkup(createElement(ArrangeSubmenu, { onPick: noop }))
    expect(closed).toContain('aria-expanded="false"')
    expect(closed).toContain('aria-haspopup="menu"')
    expect(closed).toContain(t('arrange.selection'))
    expect(closed).not.toContain('role="menuitem"')
    expect(closed).not.toContain('role="menu"')
    expect(closed).not.toContain('role="separator"')
    const open = renderToStaticMarkup(createElement(ArrangeSubmenu, { onPick: noop, defaultOpen: true }))
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('role="menu"')
    expect(count(open, 'role="menuitem"')).toBe(7)
    const positions = EXPECTED.fr.modes.map((label) => open.indexOf(`>${label}</button>`))
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(0)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    // Un trait (non focalisable) juste avant « Désencombrer », et un seul.
    expect(ARRANGE_SEPARATOR_BEFORE.has('declutter')).toBe(true)
    expect(count(open, 'role="separator"')).toBe(ARRANGE_SEPARATOR_BEFORE.size)
    const separator = open.indexOf('<div class="fl-add-menu__sep" role="separator"></div>')
    expect(separator).toBeGreaterThan(positions[5])
    expect(separator).toBeLessThan(positions[6])
    expect(open).not.toMatch(/role="separator"[^>]*data-arrange-item/)
    // Sans option : ni tranche ni case.
    expect(open).not.toContain('menuitemradio')
    expect(open).not.toContain('menuitemcheckbox')
    expect(open).not.toContain(t('arrange.opt.preview'))
  })
})

describe('menu ▾ — clavier', () => {
  it('menuKeyTarget : bas/haut en boucle, Début/Fin, Échap, Tab, autres touches', () => {
    expect(menuKeyTarget('ArrowDown', 0, 9)).toBe(1)
    expect(menuKeyTarget('ArrowDown', 8, 9)).toBe(0)
    expect(menuKeyTarget('ArrowDown', -1, 9)).toBe(0)
    expect(menuKeyTarget('ArrowUp', 1, 9)).toBe(0)
    expect(menuKeyTarget('ArrowUp', 0, 9)).toBe(8)
    expect(menuKeyTarget('ArrowUp', -1, 9)).toBe(8)
    expect(menuKeyTarget('Home', 5, 9)).toBe(0)
    expect(menuKeyTarget('End', 2, 9)).toBe(8)
    expect(menuKeyTarget('Escape', 3, 9)).toBe('escape')
    expect(menuKeyTarget('Tab', 3, 9)).toBe('tab')
    for (const key of ['Enter', ' ', 'a', 'ArrowLeft', 'ArrowRight', 'PageDown']) {
      expect(menuKeyTarget(key, 3, 9)).toBeNull()
    }
    expect(menuKeyTarget('ArrowDown', -1, 0)).toBeNull()
  })

  const source = root('src/renderer/src/components/board/ArrangeMenu.tsx')
  /** Corps du bloc `if (…) {` qui suit `marker` (jusqu'à l'accolade fermante). */
  function block(from: string, marker: string): string {
    const start = from.indexOf(marker)
    expect(start, `bloc absent : ${marker}`).toBeGreaterThanOrEqual(0)
    let depth = 0
    for (let i = from.indexOf('{', start); i < from.length; i++) {
      if (from[i] === '{') depth++
      else if (from[i] === '}' && --depth === 0) return from.slice(start, i + 1)
    }
    throw new Error('bloc non fermé')
  }

  it('Tab : ferme sans empêcher le navigateur ; Échap : preventDefault + stopPropagation', () => {
    const tab = block(source, "if (target === 'tab')")
    expect(tab).not.toContain('preventDefault')
    expect(tab).toContain('stopPropagation')
    expect(tab).toContain("onClose?.('tab')")
    const escape = block(source, "if (target === 'escape')")
    expect(escape).toContain('preventDefault')
    expect(escape).toContain('stopPropagation')
    expect(escape).toContain("onClose?.('escape')")
  })

  it('Entrée / Espace (modes, pastilles, case d’aperçu) : activation native, seule la propagation est arrêtée', () => {
    // §3.1 : Entrée et Espace basculent la case (et choisissent une pastille, lancent un mode) par
    // l'activation NATIVE du bouton. Un preventDefault sur keydown l'annulerait : plus rien ne se
    // passerait au clavier, sans qu'aucun rendu statique ne le voie.
    const activation = "if (event.key === 'Enter' || event.key === ' ')"
    /** Code sans ses commentaires de ligne (ils peuvent nommer preventDefault). */
    const code = (text: string): string => text.replace(/\/\/[^\n]*/g, '')
    const handler = code(block(source, 'const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void =>'))
    // Les deux seuls preventDefault du menu : Échap et flèches / Début / Fin.
    expect(count(handler, 'preventDefault')).toBe(2)
    expect(count(block(handler, "if (target === 'escape')"), 'preventDefault')).toBe(1)
    expect(count(block(handler, "if (typeof target === 'number')"), 'preventDefault')).toBe(1)
    // La branche Entrée / Espace est la dernière instruction : elle n'arrête que la propagation.
    const tail = handler.slice(handler.indexOf(activation))
    expect(tail.replace(/\s+/g, ' ')).toBe(`${activation} event.stopPropagation() }`)
    // Même règle dans le sous-menu du clic droit.
    const sub = source.slice(source.indexOf('export function ArrangeSubmenu'))
    const subHandler = code(block(sub, 'const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void =>'))
    expect(count(subHandler, 'preventDefault')).toBe(2)
    const subActivation = block(subHandler, "else if (event.key === 'Enter' || event.key === ' ')")
    expect(subActivation.replace(/\s+/g, ' ')).toBe("else if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation() }")
  })

  it('Flèche haut sur ▾ ouvre le menu sur la dernière entrée, la case d’aperçu ; Flèche bas sur la 1re', () => {
    expect(chevronMenuFocus('ArrowDown')).toBe('first')
    expect(chevronMenuFocus('ArrowUp')).toBe('last')
    for (const key of ['Enter', ' ', 'Escape', 'Tab', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'a']) {
      expect(chevronMenuFocus(key), key).toBeNull()
    }
    // La flèche ▾ passe ce choix à l'ouverture ; le panneau focalise alors la dernière entrée.
    const chevron = block(source, 'const onChevronKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void =>')
    expect(chevron).toContain('const focus = chevronMenuFocus(event.key)')
    expect(chevron).toContain("openMenu('chevron', focus)")
    expect(source).toContain('autoFocus={menu.focus}')
    expect(source).toContain("const target = autoFocus === 'last' ? items[items.length - 1] : items[0]")
    // Dernière entrée focalisable = la case (Fin y mène aussi : menuKeyTarget('End') = count − 1).
    const html = panel()
    const last = html.lastIndexOf('data-arrange-item=""')
    expect(html.lastIndexOf('<button', last)).toBe(html.lastIndexOf('<button'))
    expect(html.slice(html.lastIndexOf('<button', last), last)).toContain('role="menuitemcheckbox"')
    expect(menuKeyTarget('End', 0, count(html, 'data-arrange-item=""'))).toBe(11)
  })

  it('sous-menu : Échap arrête la propagation, replie et rend le focus à l’entrée', () => {
    const sub = source.slice(source.indexOf('export function ArrangeSubmenu'))
    const escape = block(sub, "if (event.key === 'Escape')")
    expect(escape).toContain('stopPropagation')
    expect(escape).toContain('preventDefault')
    expect(escape).toContain('setOpen(false)')
    expect(escape).toContain('toggleRef.current?.focus')
  })

  it('clic sur une partie non interactive du menu : le focus ne bouge pas (UI-1)', () => {
    const calls: string[] = []
    const event = (target: unknown) => ({ target, preventDefault: () => calls.push('prevent') })
    const inItem = { closest: (selector: string) => (selector === '[data-arrange-item]' ? {} : null) }
    const outside = { closest: () => null }
    // Titre « RANGER », libellé « Une colonne par », marge, espace entre entrées.
    keepMenuFocusOnMouseDown(event(outside))
    expect(calls).toEqual(['prevent'])
    // Entrée (ou texte dans une entrée) : comportement natif, l'entrée reçoit le focus.
    keepMenuFocusOnMouseDown(event(inItem))
    expect(calls).toEqual(['prevent'])
    keepMenuFocusOnMouseDown(event(null))
    expect(calls).toEqual(['prevent', 'prevent'])
  })

  it('filet de sécurité : le focus qui sort du menu et des deux boutons le ferme (UI-1)', () => {
    const box = (...inside: unknown[]) => ({ contains: (node: never) => inside.includes(node) })
    const item = {}
    const main = {}
    const elsewhere = {}
    const parts = [box(item), box(main), box(), null]
    expect(focusLeftArrangeMenu(item, parts)).toBe(false)
    expect(focusLeftArrangeMenu(main, parts)).toBe(false)
    expect(focusLeftArrangeMenu(elsewhere, parts)).toBe(true)
    expect(focusLeftArrangeMenu(null, parts)).toBe(false)
  })

  it('portail : mousedown retenu, focusin et Échap de secours branchés et retirés (UI-1)', () => {
    const pop = source.slice(source.indexOf('className="bd-arrange-pop"') - 200, source.indexOf('className="bd-arrange-pop"') + 300)
    expect(pop).toContain('onMouseDown={keepMenuFocusOnMouseDown}')
    expect(source).toContain("document.addEventListener('focusin', onFocusIn)")
    expect(source).toContain("document.removeEventListener('focusin', onFocusIn)")
    expect(source).toContain("window.addEventListener('keydown', onKey, true)")
    expect(source).toContain("window.removeEventListener('keydown', onKey, true)")
    const escape = block(source, 'const onKey = (event: KeyboardEvent): void =>')
    expect(escape).toContain("event.key !== 'Escape'")
    expect(escape).toContain('popRef.current?.contains(target)')
    expect(escape).toContain('stopPropagation')
    expect(escape).toContain('focusButton(openerRef.current)')
  })

  it('le bouton principal lance toujours le mode Intelligent ; menu en portail sur body', () => {
    expect(source).toContain("onArrange('smart')")
    expect(source).toMatch(/createPortal\([\s\S]*document\.body/)
  })
})

describe('barre d’outils — bouton Ranger ▾', () => {
  function toolbar(canEdit: boolean): string {
    return renderToStaticMarkup(
      createElement(Toolbar, {
        onAddNode: noop,
        onOpenEntityPicker: noop,
        canEdit,
        onZoomIn: noop,
        onZoomOut: noop,
        onFitView: noop,
        onToggleFilter: noop,
        onToggleSources: noop,
        onToggleLegend: noop,
        onToggleTimeline: noop,
        filterActive: false,
        sourcesActive: false,
        legendActive: false,
        timelineActive: false,
        onArrange: noop,
        onOpenMarket: noop
      })
    )
  }

  it('visiteur : ni bouton, ni flèche, ni ancre du tutoriel', () => {
    const html = toolbar(false)
    expect(html).not.toContain('data-tut="auto-arrange"')
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('bd-arrange')
  })

  it('éditeur : ancre autour du bouton partagé, flèche ▾ fermée', () => {
    const html = toolbar(true)
    expect(html).toContain('<div class="bd-arrange" data-tut="auto-arrange">')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    // L'ancienne baguette (clé supprimée) a disparu.
    expect(html).not.toContain('toolbar.autoArrange')
  })

  it('l’ancre reste écrite dans Toolbar.tsx (tests/tutorial.test.ts ne lit que ce fichier)', () => {
    expect(root('src/renderer/src/components/board/Toolbar.tsx')).toContain('data-tut="auto-arrange"')
  })
})

describe('menu ▾ — placement dans la fenêtre (680 × 430 à 2 560 × 1 440)', () => {
  const viewports = [
    [680, 430],
    [800, 520],
    [1024, 640],
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [2560, 1440]
  ]
  const positions: ToolbarPosition[] = ['left', 'right', 'top', 'bottom']
  const menus = [
    { width: 300, height: 330 },
    { width: 300, height: 700 }
  ]

  it('boîte entière à 8 px des bords, hauteur maximale = fenêtre − 16', () => {
    for (const [vw, vh] of viewports) {
      const corners = [
        { left: 0, top: 0 },
        { left: vw - 30, top: 0 },
        { left: 0, top: vh - 54 },
        { left: vw - 30, top: vh - 54 }
      ]
      for (const position of positions) {
        for (const corner of corners) {
          const anchor = { ...corner, right: corner.left + 30, bottom: corner.top + 54 }
          for (const menu of menus) {
            const at = arrangeMenuPosition(anchor, menu, { width: vw, height: vh }, position)
            const label = `${vw}×${vh} ${position} @${corner.left},${corner.top} h${menu.height}`
            expect(at.left, label).toBeGreaterThanOrEqual(8)
            expect(at.top, label).toBeGreaterThanOrEqual(8)
            expect(at.left + Math.min(300, vw - 16), label).toBeLessThanOrEqual(vw - 8)
            expect(at.maxHeight, label).toBe(vh - 16)
            expect(at.top + Math.min(menu.height, at.maxHeight), label).toBeLessThanOrEqual(vh - 8)
          }
        }
      }
    }
  })

  it('côté : rail gauche → à droite, rail droit → à gauche, barre haute → dessous, barre basse → dessus', () => {
    const anchor = { left: 500, top: 600, right: 530, bottom: 654 }
    const vp = { width: 1920, height: 1080 }
    const menu = { width: 300, height: 330 }
    expect(arrangeMenuPosition(anchor, menu, vp, 'left').left).toBeGreaterThanOrEqual(530)
    expect(arrangeMenuPosition(anchor, menu, vp, 'left').top).toBe(600)
    expect(arrangeMenuPosition(anchor, menu, vp, 'right').left + 300).toBeLessThanOrEqual(500)
    expect(arrangeMenuPosition(anchor, menu, vp, 'top').top).toBeGreaterThanOrEqual(654)
    expect(arrangeMenuPosition(anchor, menu, vp, 'bottom').top + 330).toBeLessThanOrEqual(600)
    // Pas la place au-dessus : ramené dans la fenêtre (8 px), quitte à couvrir le bouton.
    expect(arrangeMenuPosition({ ...anchor, top: 100, bottom: 154 }, menu, vp, 'bottom').top).toBe(8)
  })

  const css = root('src/renderer/src/components/board/arrangeMenu.css')
  it('repère ✦ aligné sur le libellé : sélecteur composé plus fort que .fl-add-menu__item (UI-3)', () => {
    // .fl-add-menu__item (canvas.css) a align-items: center et passe après dans la feuille
    // construite : la règle du menu doit être plus spécifique.
    expect(css).toContain('.fl-add-menu__item.bd-arrange-menu__item {')
    const rule = css.slice(css.indexOf('.fl-add-menu__item.bd-arrange-menu__item {'))
    expect(rule.slice(0, rule.indexOf('}'))).toContain('align-items: flex-start')
    expect(css).not.toMatch(/(^|\n)\.bd-arrange-menu__item \{/)
    // Repère et libellé ont la même hauteur de ligne.
    const mark = css.slice(css.indexOf('.bd-arrange-menu__mark {'))
    expect(mark.slice(0, mark.indexOf('}'))).toContain('line-height: 18px')
    const label = css.slice(css.indexOf('.bd-arrange-menu__label {'))
    expect(label.slice(0, label.indexOf('}'))).toContain('line-height: 18px')
  })

  it('indication et raccourci sur une entrée survolée ou focalisée : --text-dim (≥ 4,5:1 en clair) (UI-4)', () => {
    const tokens = root('src/renderer/src/styles/tokens.css')
    const light = tokens.slice(tokens.indexOf('--panel: #ffffff'))
    const hex = (block: string, name: string): string => block.match(new RegExp(`${name}: (#[0-9a-f]{6})`, 'i'))![1]
    const luminance = (color: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string): number => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    const selector = '.bd-arrange-menu__item:is(:hover, :focus-visible) :is(.bd-arrange-menu__hint, .bd-arrange-menu__kbd) {'
    expect(css).toContain(selector)
    const rule = css.slice(css.indexOf(selector))
    expect(rule.slice(0, rule.indexOf('}'))).toContain('color: var(--text-dim)')
    // Clair et sombre : le texte de 11 px atteint 4,5:1 sur --panel-3 (fond survolé / focalisé).
    for (const block of [tokens, light]) {
      expect(ratio(hex(block, '--text-dim'), hex(block, '--panel-3'))).toBeGreaterThanOrEqual(4.5)
    }
    // --text-mute atteint aussi 4,5:1 en clair depuis T-0013 (4,64:1 sur --panel-3).
    expect(ratio(hex(light, '--text-mute'), hex(light, '--panel-3'))).toBeGreaterThanOrEqual(4.5)
  })

  it('pastilles en flex-wrap ; libellé « Ranger » seulement au-delà de 760 / 1 100 px', () => {
    const chips = css.slice(css.indexOf('.bd-arrange-menu__chips {'))
    expect(chips.slice(0, chips.indexOf('}'))).toContain('flex-wrap: wrap')
    expect(css).toContain('@media (min-width: 760px)')
    expect(css).toContain('@media (min-width: 1100px)')
    expect(css).toMatch(/\.bd-arrange__label \{\s*display: none;/)
    expect(css).toContain(".fl-canvas-wrap:not(:has(.bd-side, .bd-dock)) .bd-toolbar[data-position='top'] .bd-arrange__label")
    // Menu borné à la fenêtre, au-dessus du menu d'ajout (60).
    expect(css).toContain('width: min(300px, calc(100vw - 16px))')
    expect(css).toContain('max-height: calc(100vh - 16px)')
    expect(css).toContain('z-index: 70')
    expect(css).toMatch(/@media \(max-height: 599px\) \{\s*\.bd-arrange-menu__hint \{\s*display: none;/)
  })

  it('case d’aperçu cochée : sélecteur composé sur aria-checked, jamais une règle .bd-arrange-menu__item seule (T-0019)', () => {
    const selector = ".bd-arrange-menu__item[aria-checked='true'] .bd-arrange-menu__mark {"
    expect(css).toContain(selector)
    const rule = css.slice(css.indexOf(selector))
    expect(rule.slice(0, rule.indexOf('}'))).toContain('var(--accent)')
    // La case dessinée garde la colonne du repère (14 px de large, posée sur la ligne de 18 px).
    const box = css.slice(css.indexOf('.bd-arrange-menu__mark--box {'))
    expect(box.slice(0, box.indexOf('}'))).toContain('height: 14px')
    expect(css).not.toMatch(/(^|\n)\.bd-arrange-menu__item \{/)
  })
})

describe('raccourcis jamais écrits en dur (P9)', () => {
  it('toolbar.arrange et tutorial.arrange.text portent {shortcut} ; le tutoriel porte {undo}', () => {
    for (const dict of [fr, en, pl]) {
      expect(dict['toolbar.arrange']).toContain('{shortcut}')
      expect(dict['toolbar.arrangeNoShortcut']).not.toContain('{shortcut}')
      expect(dict['tutorial.arrange.text']).toContain('{shortcut}')
      expect(dict['tutorial.arrange.text']).toContain('{undo}')
      expect(dict['tutorial.arrange.text']).not.toMatch(/Ctrl|Maj|Shift\s*\+/)
      expect(dict['shortcut.autoArrange']).not.toMatch(/Ctrl|Maj|Shift\s*\+/)
    }
    expect('toolbar.autoArrange' in fr).toBe(false)
  })

  it('tutorialTextParams : raccourcis effectifs, ou tournures de repli', () => {
    setLocale('fr')
    expect(tutorialTextParams({})).toEqual({ shortcut: 'Ctrl + Maj + L', undo: 'Ctrl + Z' })
    expect(tutorialTextParams({ autoArrange: null }).shortcut).toBe('sans raccourci')
    expect(tutorialTextParams({ undo: null }).undo).toBe(t('arrange.undoFallback'))
    expect(tutorialTextParams({ autoArrange: 'Mod+Alt+R' }).shortcut).toBe('Ctrl + Alt + R')
    setLocale('en')
    expect(tutorialTextParams({ autoArrange: null, undo: null })).toEqual({
      shortcut: 'no shortcut',
      undo: 'the Undo arrow (↶) in the top bar'
    })
  })
})

describe('branchement du tableau (lecture de BoardView.tsx)', () => {
  const raw = readFileSync(resolve(__dirname, '..', 'src/renderer/src/flow/BoardView.tsx'), 'utf8')
  // Même vérification sur la source extraite en LF et en CRLF (runner windows-latest).
  const variants: Array<[string, string]> = [
    ['LF', lf(raw)],
    ['CRLF', lf(lf(raw).replace(/\n/g, '\r\n'))]
  ]
  for (const [eol, board] of variants) {
    it(`raccourci = Intelligent ; clic droit compté sans zones ni masqués ; droit au menu natif déclaré (${eol})`, () => {
      expect(board).toMatch(/autoArrange:\s*\(\)\s*=>\s*arrange\(selectedNodeIdsRef\.current,\s*'smart', searchFocusRef\.current\)/)
      expect(board).toContain('countArrangeCandidates(')
      expect(board).toContain('setArrangeMenuAllowed(canEdit)')
      expect(board).toContain('setArrangeMenuAllowed(false)')
      expect(board).toMatch(
        /menuSignal\.action === 'auto-arrange'\) \{\s*arrange\(selectedNodeIdsRef\.current, menuSignal\.mode, searchFocusRef\.current\)/
      )
      expect(board).toContain('<ArrangeConfirmDialog')
      expect(board).toMatch(/useAutoArrange\(\{[\s\S]*?hiddenIds,\s*hiddenEdgeIds\s*\}\)/)
    })
  }

  it('raccourcis : le garde passe par shortcutBlockedByFocus, « button » n’est plus bloqué en bloc (W1)', () => {
    const board = lf(raw)
    expect(board).toContain('if (shortcutBlockedByFocus(target, event)) return')
    expect(board).not.toMatch(/target\.closest\(\s*'input, textarea, select, button/)
  })
})

describe('confirmation — deux variantes, trois langues', () => {
  function dialog(offerLinkedOnly: boolean, undoLabel: string | null = 'Ctrl + Z'): string {
    return renderToStaticMarkup(
      createElement(ArrangeConfirmDialog, { unlinkedCount: 7, offerLinkedOnly, undoLabel, onChoose: noop })
    )
  }
  function footerButtons(html: string): string[] {
    const footer = html.slice(html.indexOf('cm-modal__footer'))
    return [...footer.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  }

  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`variante A (Intelligent avec reliés) et B (${locale})`, () => {
      setLocale(locale)
      const a = dialog(true)
      expect(a).toContain(`aria-label="${t('arrange.confirm.title')}"`)
      expect(a).toContain(t('arrange.confirm.body', { count: 7, undo: 'Ctrl + Z' }))
      expect(footerButtons(a)).toEqual([t('common.cancel'), t('arrange.confirm.linkedOnly'), t('arrange.confirm.all')])
      expect(a).toMatch(/class="cm-btn cm-btn--primary"[^>]*>/)
      const b = dialog(false)
      expect(b).toContain(`aria-label="${t('arrange.confirm.titleOnly')}"`)
      expect(b).toContain(t('arrange.confirm.bodyOnly', { count: 7, undo: 'Ctrl + Z' }))
      expect(footerButtons(b)).toEqual([t('common.cancel'), t('arrange.confirm.arrange')])
      expect(b).not.toContain(t('arrange.confirm.linkedOnly'))
      // Sans raccourci d'annulation : la flèche de la barre du haut.
      expect(dialog(true, null)).toContain(t('arrange.confirm.bodyNoShortcut', { count: 7 }))
      expect(dialog(false, null)).toContain(t('arrange.confirm.bodyOnlyNoShortcut', { count: 7 }))
    })
  }

  it('le compte apparaît dans le texte', () => {
    setLocale('fr')
    expect(dialog(true)).toContain('7 élément(s) sans lien')
  })
})

describe('menu natif et préload (lecture des sources)', () => {
  const menu = root('src/main/menu.ts')
  const preload = root('src/preload/index.ts')
  const preloadTypes = root('src/preload/index.d.ts')

  it('sous-menu « Ranger ▸ » : ids, 7 actions et un trait avant Désencombrer, droit par fenêtre validé', async () => {
    // v2.0 (T-0009) : la structure du menu est dans menuText.ts (module pur), menu.ts y branche
    // les clics et le droit par fenêtre.
    const { menuTemplate } = await import('../src/main/menuText')
    const template = menuTemplate('fr', { devTools: false })
    const view = template.find((node) => node.submenu?.some((child) => child.id === 'view-arrange'))?.submenu ?? []
    const index = view.findIndex((node) => node.id === 'view-arrange')
    expect(index).toBeGreaterThanOrEqual(0)
    expect(view[index].visible).toBe(false)
    const submenu = view[index].submenu ?? []
    expect(submenu.filter((node) => node.type !== 'separator').map((node) => node.command)).toEqual(
      ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter'].map((mode) => `auto-arrange:${mode}`)
    )
    // T-0019 : le trait (sans id ni libellé, sans action) est juste avant « Désencombrer ».
    const separators = submenu.flatMap((node, at) => (node.type === 'separator' ? [at] : []))
    expect(separators).toEqual([submenu.findIndex((node) => node.command === 'auto-arrange:declutter') - 1])
    expect(submenu[separators[0]]).toEqual({ type: 'separator' })
    expect(submenu.some((node) => node.label === t('arrange.opt.preview'))).toBe(false)
    expect(view[index + 1]).toMatchObject({ id: 'view-arrange-sep', type: 'separator', visible: false })
    expect(menu).toContain("'menu:arrange-allowed'")
    expect(menu).toContain("typeof allowed !== 'boolean'")
    expect(menu).toContain("'browser-window-focus'")
    expect(menu).toContain('actionTargetWindow')
    expect(menu).not.toContain("'auto-arrange'")
    expect(menu).not.toContain('baguette')
  })

  it('libellés natifs = libellés du menu ▾, dans les trois langues', async () => {
    const { MENU_TEXT } = await import('../src/main/menuText')
    for (const [lang, dict] of [['fr', fr], ['en', en], ['pl', pl]] as const) {
      for (const { mode, labelKey } of ARRANGE_MENU_MODES) expect(MENU_TEXT[lang].arrangeModes[mode]).toBe(dict[labelKey])
      expect(MENU_TEXT[lang].arrange).toBe(dict['arrange.button'])
    }
  })

  it('préload : setArrangeMenuAllowed exposé et typé, ancienne action retirée', () => {
    expect(preload).toContain('setArrangeMenuAllowed')
    expect(preload).toContain("ipcRenderer.invoke('menu:arrange-allowed', allowed === true)")
    expect(preloadTypes).toContain('setArrangeMenuAllowed: (allowed: boolean) => Promise<boolean>')
    for (const source of [preload, preloadTypes]) {
      expect(source).toContain('ArrangeMenuAction')
      expect(source).not.toContain("'auto-arrange'")
    }
  })

  it('App relaie Affichage → Ranger → <mode> au tableau', () => {
    const app = root('src/renderer/src/App.tsx')
    expect(app).toContain("action.startsWith('auto-arrange:')")
    expect(app).toContain('arrangeModeFromAction(action)')
    expect(app).toContain("setMenuSignal({ action: 'auto-arrange', mode, seq: menuSeq.current })")
  })
})
