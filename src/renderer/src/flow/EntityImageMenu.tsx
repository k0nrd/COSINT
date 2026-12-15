/**
 * v2.0 — menu d'une image d'entité (clic droit sur la photo de profil, la bannière ou la
 * couverture d'un nœud, ou sur une vignette du panneau Détails).
 *
 *   Ouvrir l'image · Copier l'image · Enregistrer l'image sous…
 *   ─ AFFICHER COMME : Photo de profil · Bannière · Image dans la fiche (✓ = mode actuel)
 *   ─ Retirer l'image
 *
 * Un visiteur ne voit que les trois premières actions (rien n'y écrit dans le tableau).
 *
 * Accessibilité : `role="menu"`, actions `menuitem`, modes `menuitemradio` (`aria-checked`)
 * dans un groupe nommé par son intitulé. Le focus va sur la première entrée ; flèches
 * haut/bas (avec bouclage), Début/Fin, Entrée ou Espace pour choisir, Échap pour fermer,
 * Tab ferme. Après Échap ou une action, le focus revient à l'élément d'origine — ou, s'il
 * a été remplacé (couverture devenue photo de profil) ou retiré, à l'image réaffichée
 * dans le même nœud / la même galerie, sinon à ce nœud / cette galerie (`menuFocusTarget`).
 * Le menu reste dans la zone du tableau et se ferme sur un clic à l'extérieur, un
 * défilement, un zoom ou un redimensionnement de la fenêtre.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { EntityImageDisplay } from '@/types'
import { t, type MessageKey } from '@/i18n'
import './entityImageMenu.css'

/** Modes proposés, dans l'ordre de la maquette. */
export const ENTITY_IMAGE_DISPLAYS: readonly EntityImageDisplay[] = ['avatar', 'banner', 'inline']

const DISPLAY_LABEL: Record<EntityImageDisplay, MessageKey> = {
  avatar: 'entity.imageDisplay.avatar',
  banner: 'entity.imageDisplay.banner',
  inline: 'entity.imageDisplay.inline'
}

/** Attribut posé sur chaque image affichée (nœud, vignette) : référence de l'image. */
export const IMAGE_REF_ATTR = 'data-image-ref'
/** Conteneurs focalisables où chercher l'image après une action (nœud React Flow, galerie). */
const FOCUS_CONTAINER_SELECTOR = '.react-flow__node, .bd-gallery'

/** Valeur de `data-image-ref` : le hash de fichier ; rien pour une data-URL inline (trop longue). */
export function imageRefAttr(ref: string): string | undefined {
  return /^[A-Za-z0-9_-]{16,64}$/.test(ref) ? ref : undefined
}

/** Élément minimal (forme structurelle d'un HTMLElement : testable sans DOM). */
export interface MenuFocusNode {
  isConnected: boolean
  querySelector: (selectors: string) => unknown
}

/**
 * Où rendre le focus quand le menu se ferme (Échap ou action) : l'élément d'origine s'il
 * est toujours dans la page ; sinon (image passée de la couverture à la photo de profil,
 * donc rendue par un autre élément, ou retirée) l'image réaffichée dans le même conteneur
 * (nœud du tableau, galerie du panneau Détails), sinon ce conteneur ; null s'il n'y a rien.
 */
export function menuFocusTarget<T extends MenuFocusNode>(
  opener: T | null,
  container: T | null,
  imageRef: string | null
): T | null {
  if (opener?.isConnected) return opener
  if (!container?.isConnected) return null
  const ref = imageRef ? imageRefAttr(imageRef) : undefined
  const image = ref ? (container.querySelector(`[${IMAGE_REF_ATTR}="${ref}"]`) as T | null) : null
  return image ?? container
}

export interface EntityImageMenuProps {
  /** Position du clic, relative au conteneur positionné du menu (zone du tableau). */
  screenX: number
  screenY: number
  /** Référence de l'image visée (retrouver son nouvel élément pour lui rendre le focus). */
  imageRef?: string
  /** Mode d'affichage actuel de l'image (coché dans « Afficher comme »). */
  display: EntityImageDisplay
  /** false = visiteur : ni « Afficher comme » ni « Retirer l'image ». */
  canEdit: boolean
  onOpen: () => void
  onCopy: () => void
  onSave: () => void
  onDisplay: (display: EntityImageDisplay) => void
  onRemove: () => void
  onClose: () => void
}

/**
 * Point d'ouverture du menu pour un évènement `contextmenu`. Ouvert au clavier (Maj+F10,
 * touche Menu), l'évènement peut porter un point hors de l'élément (ou 0,0) : le menu
 * s'ouvre alors dans le coin haut-gauche de l'élément visé.
 */
export function contextMenuPoint(event: {
  clientX: number
  clientY: number
  currentTarget: { getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number } }
}): { x: number; y: number } {
  const rect = event.currentTarget.getBoundingClientRect()
  const { clientX: x, clientY: y } = event
  const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  if (inside && (x !== 0 || y !== 0)) return { x, y }
  return {
    x: rect.left + Math.min(12, (rect.right - rect.left) / 2),
    y: rect.top + Math.min(12, (rect.bottom - rect.top) / 2)
  }
}

/** Entrées activables du menu, dans l'ordre du document. */
function menuItems(menu: HTMLElement | null): HTMLElement[] {
  if (!menu) return []
  return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')]
}

export function EntityImageMenu({
  screenX,
  screenY,
  imageRef,
  display,
  canEdit,
  onOpen,
  onCopy,
  onSave,
  onDisplay,
  onRemove,
  onClose
}: EntityImageMenuProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const headId = useId()
  const [pos, setPos] = useState({ left: screenX, top: screenY })
  // Élément qui avait le focus à l'ouverture (image du nœud, vignette…) : Échap l'y ramène.
  const openerRef = useRef<Element | null>(null)

  // Borné à la zone du tableau (conteneur positionné), comme les autres menus du canvas.
  useLayoutEffect(() => {
    const menu = ref.current
    const parent = menu?.offsetParent as HTMLElement | null
    if (!menu || !parent) return
    const margin = 8
    setPos({
      left: Math.max(margin, Math.min(screenX, parent.clientWidth - menu.offsetWidth - margin)),
      top: Math.max(margin, Math.min(screenY, parent.clientHeight - menu.offsetHeight - margin))
    })
  }, [screenX, screenY])

  // Focus sur la première entrée à l'ouverture (l'élément d'origine est retenu une seule
  // fois : un second passage de l'effet trouverait le focus déjà dans le menu).
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) openerRef.current = document.activeElement
    menuItems(ref.current)[0]?.focus({ preventScroll: true })
  }, [])

  const closeAndRestore = useCallback(() => {
    const opener = openerRef.current instanceof HTMLElement ? openerRef.current : null
    const container = opener?.closest<HTMLElement>(FOCUS_CONTAINER_SELECTOR) ?? null
    onClose()
    if (opener?.isConnected) opener.focus({ preventScroll: true })
    // Après le rendu : une action a pu remplacer l'élément d'origine (changement de mode)
    // ou le retirer ; le focus, tombé sur <body>, va alors à l'image ou à son conteneur.
    // Rien n'est fait si le focus est déjà ailleurs (visionneuse ouverte, autre clic).
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active !== null && active !== document.body) return
        menuFocusTarget(opener, container, imageRef ?? null)?.focus({ preventScroll: true })
      })
    )
  }, [onClose, imageRef])

  useEffect(() => {
    const inside = (target: EventTarget | null): boolean =>
      target instanceof Node && ref.current !== null && ref.current.contains(target)
    // Capture : un glisser du canvas (d3-zoom) arrête la propagation de l'appui.
    const onDown = (event: PointerEvent): void => {
      if (!inside(event.target)) onClose()
    }
    const onScrollOrWheel = (event: Event): void => {
      if (!inside(event.target)) onClose()
    }
    const onResize = (): void => onClose()
    const onKey = (event: KeyboardEvent): void => {
      const items = menuItems(ref.current)
      const current = items.findIndex((item) => item === document.activeElement)
      const focusAt = (index: number): void => {
        if (items.length === 0) return
        items[(index + items.length) % items.length].focus({ preventScroll: true })
      }
      switch (event.key) {
        case 'Escape':
          event.preventDefault()
          event.stopPropagation()
          closeAndRestore()
          return
        case 'Tab':
          onClose()
          return
        case 'ArrowDown':
          event.preventDefault()
          event.stopPropagation()
          focusAt(current < 0 ? 0 : current + 1)
          return
        case 'ArrowUp':
          event.preventDefault()
          event.stopPropagation()
          focusAt(current < 0 ? items.length - 1 : current - 1)
          return
        case 'Home':
          event.preventDefault()
          event.stopPropagation()
          focusAt(0)
          return
        case 'End':
          event.preventDefault()
          event.stopPropagation()
          focusAt(items.length - 1)
          return
        case 'ArrowLeft':
        case 'ArrowRight':
          // Jamais de déplacement du nœud sélectionné pendant que le menu est ouvert.
          event.preventDefault()
          event.stopPropagation()
          return
        default:
          return
      }
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('wheel', onScrollOrWheel, { capture: true, passive: true })
    window.addEventListener('scroll', onScrollOrWheel, true)
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('wheel', onScrollOrWheel, true)
      window.removeEventListener('scroll', onScrollOrWheel, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, closeAndRestore])

  /** Une action ferme le menu après s'être exécutée, puis rend le focus (clavier). */
  const run = (action: () => void) => (): void => {
    action()
    closeAndRestore()
  }

  return (
    <div
      ref={ref}
      className="fl-add-menu fl-img-menu"
      role="menu"
      aria-label={t('entity.imageMenu')}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(event) => {
        // Pas de menu natif (ni de nouveau menu) par-dessus celui-ci.
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <button type="button" role="menuitem" tabIndex={-1} className="fl-add-menu__item" onClick={run(onOpen)}>
        {t('entity.imageOpenMenu')}
      </button>
      <button type="button" role="menuitem" tabIndex={-1} className="fl-add-menu__item" onClick={run(onCopy)}>
        {t('image.copy')}
      </button>
      <button type="button" role="menuitem" tabIndex={-1} className="fl-add-menu__item" onClick={run(onSave)}>
        {t('image.saveAs')}
      </button>
      {canEdit && (
        <>
          <div className="fl-add-menu__sep" role="separator" />
          <div role="group" aria-labelledby={headId}>
            <div id={headId} className="fl-img-menu__head" role="presentation">
              {t('entity.imageDisplay')}
            </div>
            {ENTITY_IMAGE_DISPLAYS.map((mode) => {
              const checked = mode === display
              return (
                <button
                  key={mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  tabIndex={-1}
                  className={`fl-add-menu__item fl-img-menu__radio${checked ? ' fl-img-menu__radio--checked' : ''}`}
                  onClick={run(() => {
                    if (!checked) onDisplay(mode)
                  })}
                >
                  <span className="fl-img-menu__check" aria-hidden="true">
                    {checked && <Check size={14} strokeWidth={2.5} />}
                  </span>
                  {t(DISPLAY_LABEL[mode])}
                </button>
              )
            })}
          </div>
          <div className="fl-add-menu__sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="fl-add-menu__item fl-add-menu__item--danger"
            onClick={run(onRemove)}
          >
            {t('entity.imageRemove')}
          </button>
        </>
      )}
    </div>
  )
}
