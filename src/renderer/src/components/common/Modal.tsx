/**
 * Modale générique : fermeture par Échap, clic hors cadre ou bouton ✕.
 *
 * v2.0 — clavier : la modale est déclarée modale (`aria-modal`), la tabulation reste
 * DANS le cadre (du dernier élément on revient au premier, et inversement), le cadre
 * reçoit le focus à l'ouverture si aucun de ses éléments ne l'a pris (autoFocus), et le
 * focus revient à la fermeture sur l'élément qui l'avait avant (bouton qui a ouvert la
 * fenêtre), sans faire défiler la page — sauf si un autre élément l'a pris entre-temps.
 */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { t } from '@/i18n'
import { ErrorBoundary } from './ErrorBoundary'

interface ModalProps {
  /** Titre (texte) : c'est aussi le nom accessible de la fenêtre. */
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  /** Information discrète affichée à droite du titre (ex. nom du fichier en cours d'import). */
  headerExtra?: ReactNode
  /** Classe ajoutée au cadre (taille propre à une fenêtre : grande fenêtre de résultats…). */
  className?: string
  /** v2.0 — petite ligne en capitales AU-DESSUS du titre (ex. l'outil d'une liste de résultats). */
  kicker?: ReactNode
  /** v2.0 — ligne discrète SOUS le titre (ex. résumé daté de la dernière recherche). */
  subtitle?: ReactNode
  /** v2.0 — contenu mis en forme du titre ; `title` reste le nom accessible de la fenêtre. */
  titleContent?: ReactNode
}

/** Éléments qui reçoivent le focus au clavier (désactivés et `tabindex="-1"` exclus). */
const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), ' +
  'textarea:not([disabled]), iframe, summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

function isShown(element: HTMLElement): boolean {
  return element.getClientRects().length > 0
}

/**
 * Premier et dernier éléments focalisables VISIBLES du cadre. Seuls les bouts de la liste
 * sont mesurés : une fenêtre de 500 cartes ne force pas 1 500 mises en page par Tab.
 */
export function focusEnds(frame: HTMLElement): { first: HTMLElement; last: HTMLElement } | null {
  const items = Array.from(frame.querySelectorAll<HTMLElement>(FOCUSABLE))
  const first = items.find(isShown)
  if (!first) return null
  let last = first
  for (let i = items.length - 1; i >= 0; i--) {
    if (isShown(items[i])) {
      last = items[i]
      break
    }
  }
  return { first, last }
}

/**
 * Où va le focus quand on presse Tab (`backwards` = Maj+Tab) dans le cadre : l'autre bout
 * quand on est sur un bout (ou sur le cadre lui-même), 'stay' quand rien n'est
 * focalisable, null pour laisser le navigateur passer à l'élément suivant.
 */
export function tabTarget(frame: HTMLElement, active: Element | null, backwards: boolean): HTMLElement | 'stay' | null {
  const ends = focusEnds(frame)
  if (!ends) return 'stay'
  if (backwards && (active === ends.first || active === frame)) return ends.last
  if (!backwards && active === ends.last) return ends.first
  return null
}

/**
 * Élément qui reprend le focus à la fermeture : celui qui l'avait à l'ouverture, s'il est
 * encore dans le document et si le focus s'est perdu (retombé sur <body>) ; jamais
 * pendant le faux démontage du mode strict (cadre encore en place).
 */
export function focusReturnTarget(
  opener: HTMLElement | null,
  frameConnected: boolean,
  active: Element | null,
  body: Element | null
): HTMLElement | null {
  if (frameConnected || !opener || !opener.isConnected) return null
  return active === null || active === body ? opener : null
}

/** Élément actif au moment du rendu (avant tout autoFocus des enfants), ou null hors navigateur. */
function activeElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body ? active : null
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width,
  headerExtra,
  className,
  kicker,
  subtitle,
  titleContent
}: ModalProps): JSX.Element {
  const frameRef = useRef<HTMLDivElement | null>(null)
  // Lu au PREMIER rendu : l'autoFocus d'un enfant (recherche…) passe avant les effets.
  const openerRef = useRef<HTMLElement | null>(activeElement())

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const frame = frameRef.current
    if (frame && !frame.contains(document.activeElement)) frame.focus({ preventScroll: true })
    const opener = openerRef.current
    return () => {
      // Vraie fermeture seulement : le cadre est déjà retiré du document (le double montage
      // du mode strict de développement, lui, le laisse en place). Le focus est alors
      // retombé sur <body> ; un élément qui l'a pris entre-temps le garde.
      const target = focusReturnTarget(opener, frame?.isConnected ?? false, document.activeElement, document.body)
      target?.focus({ preventScroll: true })
    }
  }, [])

  // Tabulation bouclée dans le cadre. Un enfant qui gère déjà Tab (éditeur de code qui
  // indente) l'a marqué `defaultPrevented` : on n'y touche pas.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    const frame = frameRef.current
    if (!frame) return
    const target = tabTarget(frame, document.activeElement, event.shiftKey)
    if (target === null) return
    event.preventDefault()
    if (target !== 'stay') target.focus()
  }

  const heading = <h2 className="cm-modal__title">{titleContent ?? title}</h2>
  return (
    <div className="cm-modal-overlay" onMouseDown={onClose}>
      <div
        ref={frameRef}
        className={className ? `cm-modal ${className}` : 'cm-modal'}
        style={width ? { width: `min(${width}px, calc(100vw - 2 * var(--cm-modal-gx, 24px)))`, outline: 'none' } : { outline: 'none' }}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="cm-modal__header">
          {kicker !== undefined || subtitle !== undefined ? (
            <div className="cm-modal__heading">
              {/* Texte complet en infobulle : une fenêtre étroite ou basse abrège ces lignes. */}
              {kicker !== undefined && (
                <div className="cm-modal__kicker" title={typeof kicker === 'string' ? kicker : undefined}>
                  {kicker}
                </div>
              )}
              {heading}
              {subtitle !== undefined && (
                <div className="cm-modal__subtitle" title={typeof subtitle === 'string' ? subtitle : undefined}>
                  {subtitle}
                </div>
              )}
            </div>
          ) : (
            heading
          )}
          {headerExtra && <span className="cm-modal__extra">{headerExtra}</span>}
          <button
            type="button"
            className="cm-btn cm-btn--ghost cm-btn--icon"
            onClick={onClose}
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {/* v2.0 (lot L4) — filet d'erreur du contenu : le cadre, le ✕ et Échap restent utilisables. */}
        <div className="cm-modal__body">
          <ErrorBoundary scope="modal">{children}</ErrorBoundary>
        </div>
        {footer && <div className="cm-modal__footer">{footer}</div>}
      </div>
    </div>
  )
}
