/**
 * v2.0 — rangement automatique « Ranger ▾ » : bouton partagé de la barre d'outils, son
 * menu ▾ et le sous-menu « Ranger la sélection ▸ » du clic droit.
 *
 * Menu ▾ (T-0019), 12 entrées focalisables : les 7 modes de `ARRANGE_MODES` (Intelligent,
 * Par liens, Par type et famille de fichier, Par date de mise sur le tableau, Par date de
 * l'événement, En grille, Désencombrer), le groupe des tranches des deux modes par date (Auto,
 * jour, semaine, mois) rendu UNE fois sous « Par date de l'événement », un trait avant
 * « Désencombrer » (`ARRANGE_SEPARATOR_BEFORE`), puis un trait et la case « Aperçu avant
 * d'appliquer » (`menuitemcheckbox`).
 *
 *  - Bouton principal : un clic lance TOUJOURS le mode Intelligent (aucun « dernier mode »
 *    mémorisé) ; Flèche bas ouvre le menu.
 *  - Flèche ▾ : ouvre le menu (focus sur la 1re entrée ; Flèche haut : sur la dernière, la case
 *    d'aperçu).
 *  - Menu : rendu dans un portail sur `document.body` en `position: fixed` (le rail défile
 *    et la barre horizontale a un `transform` : un menu posé dedans serait coupé ou décalé),
 *    puis ramené dans la fenêtre (`arrangeMenuPosition`). Échap rend le focus à l'ouvreur ;
 *    Tab / Maj+Tab le rend à la flèche ▾ et laisse le navigateur poursuivre (APG « menu
 *    button »). Toute touche traitée s'arrête au menu (`stopPropagation`) : l'écouteur
 *    `window` du tableau ne voit rien.
 *  - La tranche et l'aperçu sont des préférences PAR POSTE (`store/arrangePrefs.ts`) : les
 *    changer ne ferme pas le menu, ne lance rien, et le focus reste sur l'entrée. L'aperçu vaut
 *    pour TOUT lancement (bouton, raccourci, menu ▾, clic droit, menu natif) mais ne se règle
 *    qu'ici.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, WandSparkles } from 'lucide-react'
import type { ArrangePrefs, TimeBucket } from '@/lib/arrange/types'
import { ARRANGE_MODES, ARRANGE_SEPARATOR_BEFORE, type ArrangeModeId } from '@shared/arrangeModes'
import type { ToolbarPosition } from '@/store/settings'
import { useArrangePrefs } from '@/store/arrangePrefs'
import { effectiveBinding, useShortcuts } from '@/store/shortcuts'
import { formatBinding } from '@/lib/shortcuts'
import { t, type MessageKey } from '@/i18n'
import './arrangeMenu.css'

/** Clés de texte d'un mode dans les menus du renderer. */
interface ArrangeMenuModeKeys {
  labelKey: MessageKey
  hintKey: MessageKey
  /** Note en infobulle (`title`) : renvoi vers la Chronologie des deux modes par date. */
  titleKey?: MessageKey
}

/**
 * Textes de CHAQUE mode : un `Record` sur `ArrangeModeId`, si bien qu'un mode ajouté à
 * `ARRANGE_MODES` sans ses textes casse le typecheck (au lieu de manquer au menu en silence).
 * Clés écrites en littéral (repérables par une recherche de clé inutilisée).
 */
const MODE_KEYS: Record<ArrangeModeId, ArrangeMenuModeKeys> = {
  smart: { labelKey: 'arrange.mode.smart', hintKey: 'arrange.mode.smart.hint' },
  links: { labelKey: 'arrange.mode.links', hintKey: 'arrange.mode.links.hint' },
  type: { labelKey: 'arrange.mode.type', hintKey: 'arrange.mode.type.hint' },
  added: {
    labelKey: 'arrange.mode.added',
    hintKey: 'arrange.mode.added.hint',
    titleKey: 'arrange.mode.added.title'
  },
  event: {
    labelKey: 'arrange.mode.event',
    hintKey: 'arrange.mode.event.hint',
    titleKey: 'arrange.mode.event.title'
  },
  grid: { labelKey: 'arrange.mode.grid', hintKey: 'arrange.mode.grid.hint' },
  declutter: { labelKey: 'arrange.mode.declutter', hintKey: 'arrange.mode.declutter.hint' }
}

/**
 * Les sept modes, dans l'ordre de `ARRANGE_MODES` : celui du menu ▾, du clic droit et du menu
 * natif. Liste dérivée, donc exhaustive.
 */
export const ARRANGE_MENU_MODES: ReadonlyArray<{ mode: ArrangeModeId } & ArrangeMenuModeKeys> = ARRANGE_MODES.map(
  (mode) => ({ mode, ...MODE_KEYS[mode] })
)

export const ARRANGE_BUCKETS: readonly TimeBucket[] = ['auto', 'day', 'week', 'month']

const BUCKET_KEYS: Record<TimeBucket, MessageKey> = {
  auto: 'arrange.opt.bucket.auto',
  day: 'arrange.opt.bucket.day',
  week: 'arrange.opt.bucket.week',
  month: 'arrange.opt.bucket.month'
}

/** Prochain index du focus : ArrowDown/ArrowUp (boucle), Home, End ; 'escape' ; 'tab' (Tab et Maj+Tab) ; null sinon. */
export function menuKeyTarget(key: string, index: number, count: number): number | 'escape' | 'tab' | null {
  if (key === 'Escape') return 'escape'
  if (key === 'Tab') return 'tab'
  if (count <= 0) return null
  switch (key) {
    case 'ArrowDown':
      return index < 0 || index >= count ? 0 : (index + 1) % count
    case 'ArrowUp':
      return index <= 0 || index >= count ? count - 1 : index - 1
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/**
 * Flèche ▾ au clavier (APG « menu button ») : Flèche bas ouvre le menu sur la 1re entrée,
 * Flèche haut sur la DERNIÈRE (la case « Aperçu avant d'appliquer ») ; autre touche → null.
 */
export function chevronMenuFocus(key: string): 'first' | 'last' | null {
  if (key === 'ArrowDown') return 'first'
  if (key === 'ArrowUp') return 'last'
  return null
}

/** Écart entre le bouton et le menu. */
const MENU_GAP = 4

/**
 * Position du menu (coordonnées de la fenêtre) : rail gauche → à droite du bouton ; rail
 * droit → à gauche ; barre haute → dessous ; barre basse → dessus ; puis ramené dans la
 * fenêtre avec une marge (`margin`, 8 px). `maxHeight` = hauteur de la fenêtre − 2 marges.
 */
export function arrangeMenuPosition(
  anchor: { left: number; top: number; right: number; bottom: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  position: ToolbarPosition,
  margin = 8
): { left: number; top: number; maxHeight: number } {
  const maxHeight = Math.max(0, viewport.height - 2 * margin)
  const width = Math.min(Math.max(0, menu.width), Math.max(0, viewport.width - 2 * margin))
  const height = Math.min(Math.max(0, menu.height), maxHeight)
  let left: number
  let top: number
  switch (position) {
    case 'right':
      left = anchor.left - MENU_GAP - width
      top = anchor.top
      break
    case 'top':
      left = anchor.left
      top = anchor.bottom + MENU_GAP
      break
    case 'bottom':
      left = anchor.left
      top = anchor.top - MENU_GAP - height
      break
    default:
      left = anchor.right + MENU_GAP
      top = anchor.top
  }
  // Pixels entiers, arrondis DANS la fenêtre (une ancre à 0,5 px ne fait pas déborder).
  left = Math.max(margin, Math.min(Math.round(left), Math.floor(viewport.width - margin - width)))
  top = Math.max(margin, Math.min(Math.round(top), Math.floor(viewport.height - margin - height)))
  return { left, top, maxHeight }
}

/** Entrées focalisables du menu, dans l'ordre du DOM (modes, tranches, case d'aperçu). Les traits n'en sont pas. */
const ITEM_SELECTOR = '[data-arrange-item]'

/**
 * `mousedown` dans le portail du menu : un clic sur une partie NON interactive (titre
 * « RANGER », libellé « Une colonne par », marge, espace entre entrées) ne doit pas déplacer
 * le focus. Sinon il tombe sur <body> : Échap, les flèches et Tab ne gèrent plus le menu,
 * qui reste ouvert, et Suppr atteint le tableau (constat UI-1). Un clic sur une entrée garde
 * le comportement natif (le bouton reçoit le focus). La barre de défilement du menu reste
 * utilisable (Chromium ne l'annule pas sur `preventDefault`).
 */
export function keepMenuFocusOnMouseDown(event: { target: unknown; preventDefault: () => void }): void {
  const target = event.target as { closest?: (selector: string) => unknown } | null
  if (target && typeof target.closest === 'function' && target.closest(ITEM_SELECTOR)) return
  event.preventDefault()
}

/** Le focus arrive-t-il hors du menu et des deux boutons (filet de sécurité : fermer) ? */
export function focusLeftArrangeMenu(
  target: unknown,
  inside: ReadonlyArray<{ contains: (node: never) => boolean } | null | undefined>
): boolean {
  if (!target) return false
  return !inside.some((element) => !!element && element.contains(target as never))
}

export interface ArrangeMenuPanelProps {
  id?: string
  prefs: ArrangePrefs
  /** T-0019 : état de la case « Aperçu avant d'appliquer » (préférence par poste). */
  preview: boolean
  /** Affiché à droite d'« Intelligent ». */
  shortcutLabel: string | null
  onPick: (mode: ArrangeModeId) => void
  onPrefsChange: (patch: Partial<ArrangePrefs>) => void
  /** T-0019 : la case a été basculée (le menu reste ouvert, le focus reste sur la case). */
  onPreviewChange: (on: boolean) => void
  /** 'escape' : focus à l'ouvreur ; 'tab' : focus à la flèche ▾ sans empêcher le Tab (§1.3). */
  onClose?: (reason: 'escape' | 'tab') => void
  autoFocus?: 'first' | 'last'
}

/** Le menu lui-même (role="menu"), sans portail : rendu serveur possible (tests). */
export function ArrangeMenuPanel({
  id,
  prefs,
  preview,
  shortcutLabel,
  onPick,
  onPrefsChange,
  onPreviewChange,
  onClose,
  autoFocus
}: ArrangeMenuPanelProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const autoId = useId()
  const baseId = id ?? `arrange-menu${autoId.replace(/:/g, '')}`

  useEffect(() => {
    if (!autoFocus) return
    const items = ref.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR)
    if (!items || items.length === 0) return
    const target = autoFocus === 'last' ? items[items.length - 1] : items[0]
    target.focus({ preventScroll: true })
    // Au montage seulement : ne jamais voler le focus à chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const menu = ref.current
    if (!menu) return
    const items = Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR))
    const index = items.indexOf(document.activeElement as HTMLElement)
    const target = menuKeyTarget(event.key, index, items.length)
    if (target === 'escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose?.('escape')
      return
    }
    if (target === 'tab') {
      // Le navigateur poursuit la tabulation depuis la flèche ▾ (focus posé par onClose).
      event.stopPropagation()
      onClose?.('tab')
      return
    }
    if (typeof target === 'number') {
      event.preventDefault()
      event.stopPropagation()
      items[target]?.focus({ preventScroll: true })
      return
    }
    // Entrée / Espace : activation native du bouton (mode lancé, pastille choisie, case
    // basculée) ; rien ne doit atteindre le tableau. JAMAIS de preventDefault ici : il
    // annulerait l'activation (plus rien ne se passerait au clavier). Vérifié par un test.
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
  }

  const bucketLabelId = `${baseId}-bucket`
  const previewLabelId = `${baseId}-preview-label`
  const previewHintId = `${baseId}-preview-hint`
  return (
    <div
      ref={ref}
      id={baseId}
      className="bd-arrange-menu"
      role="menu"
      aria-label={t('arrange.menuLabel')}
      onKeyDown={onKeyDown}
    >
      <div className="fl-add-menu__title" aria-hidden="true">
        {t('arrange.button')}
      </div>
      {ARRANGE_MENU_MODES.map(({ mode, labelKey, hintKey, titleKey }) => {
        const labelId = `${baseId}-${mode}-label`
        const hintId = `${baseId}-${mode}-hint`
        return (
          <Fragment key={mode}>
            {/* Trait avant « Désencombrer » : sans data-arrange-item, le clavier le saute. */}
            {ARRANGE_SEPARATOR_BEFORE.has(mode) && <div className="fl-add-menu__sep" role="separator" />}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-arrange-item=""
              className="fl-add-menu__item bd-arrange-menu__item"
              aria-labelledby={labelId}
              aria-describedby={hintId}
              title={titleKey ? t(titleKey) : undefined}
              onClick={() => onPick(mode)}
            >
              <span className="bd-arrange-menu__mark" aria-hidden="true">
                {mode === 'smart' ? '✦' : ''}
              </span>
              <span className="bd-arrange-menu__text">
                <span className="bd-arrange-menu__row">
                  <span id={labelId} className="bd-arrange-menu__label">
                    {t(labelKey)}
                  </span>
                  {mode === 'smart' && shortcutLabel && (
                    <kbd className="bd-arrange-menu__kbd">{shortcutLabel}</kbd>
                  )}
                </span>
                <span id={hintId} className="bd-arrange-menu__hint">
                  {t(hintKey)}
                </span>
              </span>
            </button>
            {/* Tranche des DEUX modes par date : rendue une seule fois (id unique, un seul
                arrêt par pastille), sous « Par date de l'événement », juste après les deux. */}
            {mode === 'event' && (
              <div className="bd-arrange-menu__bucket" role="group" aria-labelledby={bucketLabelId}>
                <span id={bucketLabelId} className="bd-arrange-menu__bucket-label">
                  {t('arrange.opt.bucketDates')}
                </span>
                <div className="bd-arrange-menu__chips">
                  {ARRANGE_BUCKETS.map((bucket) => (
                    <button
                      key={bucket}
                      type="button"
                      role="menuitemradio"
                      tabIndex={-1}
                      data-arrange-item=""
                      aria-checked={prefs.bucket === bucket}
                      className="bd-arrange-menu__chip"
                      title={bucket === 'auto' ? t('arrange.opt.bucket.autoTitleDates') : undefined}
                      onClick={() => onPrefsChange({ bucket })}
                    >
                      {t(BUCKET_KEYS[bucket])}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Fragment>
        )
      })}
      {/* T-0019 : « Aperçu avant d'appliquer », après un trait, en dernière entrée (Fin et
          Flèche haut sur ▾ y mènent). Case de menu (menuitemcheckbox) et non case HTML : clic,
          Entrée et Espace la basculent sans fermer le menu, le focus reste dessus, comme les
          pastilles. */}
      <div className="fl-add-menu__sep" role="separator" />
      <button
        type="button"
        role="menuitemcheckbox"
        tabIndex={-1}
        data-arrange-item=""
        aria-checked={preview}
        className="fl-add-menu__item bd-arrange-menu__item"
        aria-labelledby={previewLabelId}
        aria-describedby={previewHintId}
        onClick={() => onPreviewChange(!preview)}
      >
        <span className="bd-arrange-menu__mark bd-arrange-menu__mark--box" aria-hidden="true">
          {preview ? '✓' : ''}
        </span>
        <span className="bd-arrange-menu__text">
          <span className="bd-arrange-menu__row">
            <span id={previewLabelId} className="bd-arrange-menu__label">
              {t('arrange.opt.preview')}
            </span>
          </span>
          <span id={previewHintId} className="bd-arrange-menu__hint">
            {t('arrange.opt.preview.hint')}
          </span>
        </span>
      </button>
    </div>
  )
}

export interface ArrangeMenuProps {
  onArrange: (mode: ArrangeModeId) => void
  toolbarPosition: ToolbarPosition
}

type Opener = 'main' | 'chevron'

/** Bouton principal + flèche ▾ ; le menu s'ouvre dans un portail. */
export function ArrangeMenu({ onArrange, toolbarPosition }: ArrangeMenuProps): JSX.Element {
  const prefs = useArrangePrefs((state) => state.prefs)
  const setPrefs = useArrangePrefs((state) => state.setPrefs)
  const preview = useArrangePrefs((state) => state.preview)
  const setPreview = useArrangePrefs((state) => state.setPreview)
  const overrides = useShortcuts((state) => state.overrides)
  const binding = effectiveBinding('autoArrange', overrides)
  const shortcutLabel = binding ? formatBinding(binding) : null
  const mainTitle = shortcutLabel
    ? t('toolbar.arrange', { shortcut: shortcutLabel })
    : t('toolbar.arrangeNoShortcut')

  const menuId = `arrange-menu${useId().replace(/:/g, '')}`
  const mainRef = useRef<HTMLButtonElement>(null)
  const chevronRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ opener: Opener; focus: 'first' | 'last' } | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  const open = menu !== null
  /** Ouvreur courant, lu par les écouteurs natifs (sans dépendre du rendu). */
  const openerRef = useRef<Opener>('chevron')
  openerRef.current = menu?.opener ?? openerRef.current

  const openMenu = useCallback((opener: Opener, focus: 'first' | 'last') => {
    setPos(null)
    setMenu({ opener, focus })
  }, [])
  const closeMenu = useCallback(() => setMenu(null), [])

  /** Rend le focus à un bouton de la barre (sans faire défiler). */
  const focusButton = (which: Opener): void => {
    ;(which === 'main' ? mainRef.current : chevronRef.current)?.focus({ preventScroll: true })
  }

  // Placement : à l'ouverture, au redimensionnement de la fenêtre, quand le menu change
  // de taille, et si la barre change de position.
  useLayoutEffect(() => {
    if (!open) return
    const place = (): void => {
      const pop = popRef.current
      const main = mainRef.current
      const chevron = chevronRef.current
      if (!pop || !main || !chevron) return
      const a = main.getBoundingClientRect()
      const b = chevron.getBoundingClientRect()
      const anchor = {
        left: Math.min(a.left, b.left),
        top: Math.min(a.top, b.top),
        right: Math.max(a.right, b.right),
        bottom: Math.max(a.bottom, b.bottom)
      }
      // Hauteur NATURELLE bordures comprises (scrollHeight les exclut ; offsetHeight est
      // déjà bornée par max-height quand le menu défile).
      const naturalHeight = Math.max(pop.offsetHeight, pop.scrollHeight + (pop.offsetHeight - pop.clientHeight))
      const next = arrangeMenuPosition(
        anchor,
        { width: pop.offsetWidth, height: naturalHeight },
        { width: window.innerWidth, height: window.innerHeight },
        toolbarPosition
      )
      setPos((current) =>
        current &&
        current.left === next.left &&
        current.top === next.top &&
        current.maxHeight === next.maxHeight
          ? current
          : next
      )
    }
    place()
    window.addEventListener('resize', place)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && popRef.current) {
      observer = new ResizeObserver(place)
      observer.observe(popRef.current)
    }
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [open, toolbarPosition])

  // Fermeture : clic hors du menu et des deux boutons ; défilement du rail.
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      for (const element of [popRef.current, mainRef.current, chevronRef.current]) {
        if (element && element.contains(target)) return
      }
      closeMenu()
    }
    const toolbar = mainRef.current?.closest('.bd-toolbar') ?? null
    const onScroll = (): void => closeMenu()
    // Filet de sécurité : le focus part ailleurs (script, autre fenêtre du tableau) → fermer.
    const onFocusIn = (event: FocusEvent): void => {
      if (focusLeftArrangeMenu(event.target, [popRef.current, mainRef.current, chevronRef.current])) closeMenu()
    }
    // Filet de sécurité : Échap alors que le focus n'est plus dans le menu (retombé sur
    // <body>) ferme quand même le menu et rend le focus à l'ouvreur, comme les autres menus
    // de l'application. En capture sur window : passe avant l'écouteur du tableau, qui
    // fermerait sinon la recherche ou le menu d'ajout à la place.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const target = event.target as Node | null
      if (target && popRef.current?.contains(target)) return // géré par le menu lui-même
      event.preventDefault()
      event.stopPropagation()
      focusButton(openerRef.current)
      closeMenu()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('focusin', onFocusIn)
    toolbar?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('focusin', onFocusIn)
      toolbar?.removeEventListener('scroll', onScroll)
    }
    // focusButton ne lit que des refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, closeMenu])

  const pick = (mode: ArrangeModeId): void => {
    if (menu) focusButton(menu.opener)
    closeMenu()
    onArrange(mode)
  }

  const onPanelClose = (reason: 'escape' | 'tab'): void => {
    // Échap : retour à l'ouvreur. Tab : focus sur la flèche ▾, puis le navigateur
    // poursuit (Tab → bouton suivant de la barre ; Maj+Tab → bouton principal).
    focusButton(reason === 'escape' ? (menu?.opener ?? 'chevron') : 'chevron')
    closeMenu()
  }

  const onMainKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    event.stopPropagation()
    openMenu('main', 'first')
  }

  const onChevronKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const focus = chevronMenuFocus(event.key)
    if (!focus) return
    event.preventDefault()
    event.stopPropagation()
    openMenu('chevron', focus)
  }

  return (
    <>
      <button
        ref={mainRef}
        type="button"
        className="bd-toolbar__btn bd-arrange__main"
        onClick={() => {
          closeMenu()
          onArrange('smart')
        }}
        onKeyDown={onMainKeyDown}
        title={mainTitle}
        aria-label={mainTitle}
      >
        <WandSparkles size={17} aria-hidden="true" />
        <span className="bd-arrange__label" aria-hidden="true">
          {t('arrange.button')}
        </span>
      </button>
      <button
        ref={chevronRef}
        type="button"
        className="bd-toolbar__btn bd-arrange__more"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={t('toolbar.arrangeMore')}
        aria-label={t('toolbar.arrangeMore')}
        onClick={() => (open ? closeMenu() : openMenu('chevron', 'first'))}
        onKeyDown={onChevronKeyDown}
      >
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {menu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            className="bd-arrange-pop"
            data-position={toolbarPosition}
            onMouseDown={keepMenuFocusOnMouseDown}
            style={
              // Avant la 1re mesure : transparent mais FOCALISABLE (visibility: hidden
              // empêcherait le focus de la 1re entrée, posé avant le placement).
              pos
                ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight }
                : { left: 0, top: 0, opacity: 0, pointerEvents: 'none' }
            }
          >
            <ArrangeMenuPanel
              id={menuId}
              prefs={prefs}
              preview={preview}
              shortcutLabel={shortcutLabel}
              onPick={pick}
              onPrefsChange={setPrefs}
              onPreviewChange={setPreview}
              onClose={onPanelClose}
              autoFocus={menu.focus}
            />
          </div>,
          document.body
        )}
    </>
  )
}

export interface ArrangeSubmenuProps {
  onPick: (mode: ArrangeModeId) => void
  /** Tests (rendu serveur) : liste dépliée d'emblée. */
  defaultOpen?: boolean
}

/**
 * Entrée « Ranger la sélection ▸ » du clic droit, dépliable dans le menu contextuel
 * (comme « Appliquer un préréglage ») : les 7 modes, avec un trait avant « Désencombrer »,
 * sans option (ni tranche ni case : les modes par date prennent la tranche enregistrée, et
 * l'aperçu enregistré s'applique aussi ici). Échap replie la liste et rend le focus à l'entrée
 * SANS fermer le menu contextuel ; choisir un mode le ferme (fait par l'appelant).
 */
export function ArrangeSubmenu({ onPick, defaultOpen = false }: ArrangeSubmenuProps): JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = `arrange-sub${useId().replace(/:/g, '')}`
  const focusFirst = useRef(false)

  useEffect(() => {
    if (!open || !focusFirst.current) return
    focusFirst.current = false
    listRef.current?.querySelector<HTMLElement>(ITEM_SELECTOR)?.focus({ preventScroll: true })
  }, [open])

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      // Arrête aussi les écouteurs `window` du menu contextuel et du tableau.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      toggleRef.current?.focus({ preventScroll: true })
      return
    }
    if (event.key === 'Tab') return
    const list = listRef.current
    if (!list) return
    const items = Array.from(list.querySelectorAll<HTMLElement>(ITEM_SELECTOR))
    const target = menuKeyTarget(event.key, items.indexOf(document.activeElement as HTMLElement), items.length)
    if (typeof target === 'number') {
      event.preventDefault()
      event.stopPropagation()
      items[target]?.focus({ preventScroll: true })
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.stopPropagation()
    }
  }

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        className="fl-add-menu__item"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => {
          focusFirst.current = !open
          setOpen((value) => !value)
        }}
      >
        <WandSparkles size={15} aria-hidden="true" />
        {t('arrange.selection')}
        <span className="fl-add-menu__chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div
          ref={listRef}
          id={listId}
          className="lp-menu-sub bd-arrange-sub"
          role="menu"
          aria-label={t('arrange.selection')}
          onKeyDown={onListKeyDown}
        >
          {ARRANGE_MENU_MODES.map(({ mode, labelKey, hintKey }) => (
            <Fragment key={mode}>
              {ARRANGE_SEPARATOR_BEFORE.has(mode) && <div className="fl-add-menu__sep" role="separator" />}
              <button
                type="button"
                role="menuitem"
                data-arrange-item=""
                className="fl-add-menu__item"
                title={t(hintKey)}
                onClick={() => onPick(mode)}
              >
                {t(labelKey)}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </>
  )
}
