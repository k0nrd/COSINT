/**
 * v2.0 (T-0016, L7) — sous-menu dépliable du clic droit « Modules ▸ » : la section elle-même,
 * chaque pack (« Pseudos et comptes ▸ »…), « Autres modules ▸ » et « Outils externes ▸ ».
 * Modèle : ArrangeSubmenu (components/board/ArrangeMenu.tsx, tâche T-0019), sans l'importer.
 *
 * Accessibilité (APG « menu button ») :
 *  - déclencheur : `type="button"`, `aria-haspopup="menu"`, `aria-expanded`, `aria-controls`
 *    (liste ouverte seulement), chevron `aria-hidden` ; dans une liste parente, `role="menuitem"` ;
 *  - liste : `role="menu"`, `aria-label`, entrées `role="menuitem"` et `data-modmenu-item` ;
 *  - ouverture par clic, Entrée, Espace ou Flèche droite : le focus va sur la 1re entrée ;
 *  - Flèche bas / haut (en boucle), Début, Fin entre les entrées de CETTE liste seulement (une
 *    liste fille gère les siennes) ;
 *  - Échap ou Flèche gauche dans la liste : preventDefault + stopPropagation (arrête aussi les
 *    écouteurs `window` du menu contextuel et du tableau), repli, focus rendu au déclencheur. Le
 *    menu contextuel reste ouvert. Chaque appui remonte donc d'un niveau : groupe ouvert, puis
 *    section « Modules ▸ » (un déclencheur de groupe fermé est dans la liste de « Modules ▸ »,
 *    qui reçoit l'Échap). Seul Échap sur « Modules ▸ » fermé garde le comportement habituel : le
 *    menu contextuel se ferme.
 * Le focus n'utilise pas `preventScroll` : la liste est dans un conteneur qui défile (.bd-modmenu).
 */
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { submenuKeyTarget } from './modulesMenuPlan'

/** Entrées focalisables d'un sous-menu (boutons du menu, déclencheurs compris). */
export const MODMENU_ITEM_SELECTOR = '[data-modmenu-item]'

/** Entrées propres à `list` (pas celles d'une liste fille dépliée), sans les entrées désactivées. */
export function ownMenuItems(list: HTMLElement | null): HTMLElement[] {
  if (!list) return []
  return Array.from(list.querySelectorAll<HTMLElement>(MODMENU_ITEM_SELECTOR)).filter(
    (item) => item.closest('[role="menu"]') === list && !item.hasAttribute('disabled')
  )
}

export interface ModulesSubmenuProps {
  /** Libellé du déclencheur (et nom accessible de la liste). */
  label: string
  icon: JSX.Element
  /** Infobulle du déclencheur. */
  title?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Déclencheur placé dans une liste `role="menu"` parente : `role="menuitem"`, navigation. */
  nested?: boolean
  /** Classe de la liste dépliée (par défaut, groupe imbriqué sans défilement propre). */
  listClassName?: string
  children: ReactNode
}

export function ModulesSubmenu({
  label,
  icon,
  title,
  open,
  onOpenChange,
  nested = false,
  listClassName = 'bd-modmenu__group',
  children
}: ModulesSubmenuProps): JSX.Element {
  const toggleRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = `modsub${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const focusFirst = useRef(false)

  useEffect(() => {
    if (!open || !focusFirst.current) return
    focusFirst.current = false
    ownMenuItems(listRef.current)[0]?.focus()
  }, [open])

  const openAndFocus = (): void => {
    if (open) {
      ownMenuItems(listRef.current)[0]?.focus()
      return
    }
    focusFirst.current = true
    onOpenChange(true)
  }

  const onToggleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      openAndFocus()
    } else if (open && nested && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
      // Liste fille dépliée, focus sur son déclencheur : seule elle se replie.
      event.preventDefault()
      event.stopPropagation()
      onOpenChange(false)
    }
  }

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      // Arrête aussi les écouteurs `window` du menu contextuel et du tableau.
      event.preventDefault()
      event.stopPropagation()
      onOpenChange(false)
      toggleRef.current?.focus()
      return
    }
    if (event.key === 'Tab') return
    const items = ownMenuItems(listRef.current)
    const target = submenuKeyTarget(event.key, items.indexOf(document.activeElement as HTMLElement), items.length)
    if (target !== null) {
      event.preventDefault()
      event.stopPropagation()
      items[target]?.focus()
    } else if (event.key === 'ArrowRight') {
      // Entrée simple (un déclencheur fils gère la touche lui-même) : rien à ouvrir.
      event.preventDefault()
      event.stopPropagation()
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.stopPropagation()
    }
  }

  const toggle = (
    <button
      ref={toggleRef}
      type="button"
      className="fl-add-menu__item bd-modmenu__toggle"
      role={nested ? 'menuitem' : undefined}
      data-modmenu-item={nested ? '' : undefined}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      title={title}
      onKeyDown={onToggleKeyDown}
      onClick={() => {
        focusFirst.current = !open
        onOpenChange(!open)
      }}
    >
      {icon}
      <span className="bd-addonmenu__name">{label}</span>
      <span className="fl-add-menu__chevron" aria-hidden="true">
        {open ? '▾' : '▸'}
      </span>
    </button>
  )
  const list = open && (
    <div ref={listRef} id={listId} className={listClassName} role="menu" aria-label={label} onKeyDown={onListKeyDown}>
      {children}
    </div>
  )
  // Dans une liste parente, le couple déclencheur + liste est un nœud `role="none"` (APG).
  return nested ? (
    <div role="none" className="bd-modmenu__node">
      {toggle}
      {list}
    </div>
  ) : (
    <>
      {toggle}
      {list}
    </>
  )
}
