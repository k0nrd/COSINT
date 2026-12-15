/**
 * T-0019 — aperçu du rangement avant d'appliquer (option « Aperçu avant d'appliquer » du
 * menu ▾ de « Ranger ») : rien n'est écrit tant que l'utilisateur n'a pas cliqué
 * « Appliquer ». L'état et les actions viennent de `useAutoArrange` (flow/useAutoArrange.ts).
 *
 *  - `ArrangePreviewGhosts` : présentation pure (rectangles → SVG), testable en HTML statique.
 *    Un rectangle en pointillés (couleur d'accent, fond très léger) par élément déplacé, à sa
 *    position cible ; une zone agrandie en pointillés à sa nouvelle taille ; trait d'épaisseur
 *    constante à tout zoom (`vector-effect: non-scaling-stroke`).
 *  - `ArrangePreviewLayer` : les fantômes dans `<ViewportPortal>` (repère du tableau : zoom et
 *    déplacement appliqués par React Flow), comme les curseurs et le tracé de lien. À rendre
 *    DANS <ReactFlow>, jamais pendant l'export PNG (le portail est dans `.react-flow__viewport`,
 *    que l'export rasterise).
 *  - `ArrangePreviewBar` : barre Appliquer / Annuler dans `.fl-canvas-wrap`, EN BAS du canevas,
 *    dans une bande à elle (arrangePreview.css : rien ne s'y recouvre, quelle que soit la place
 *    de la barre d'outils et des panneaux). « Appliquer » prend le focus à l'ouverture (Entrée
 *    applique), et de nouveau à chaque aperçu qui en remplace un autre (`seq`,
 *    `refocusApplyOnReplace`) ; il est décrit par le texte de l'aperçu et l'aide clavier
 *    (`aria-describedby`). Le focus revient, quand la barre disparaît, à l'élément qui l'avait
 *    avant le PREMIER aperçu de la suite (`returnFocus`, `restoreFocusAfterPreview`).
 */
import { useEffect, useId, useRef } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { Eye } from 'lucide-react'
import type { ArrangeModeId } from '@shared/arrangeModes'
import { PREVIEW_BLOCKING_UI_SELECTOR, PREVIEW_FIELD_SELECTOR, type PreviewGhosts } from '@/flow/arrangeRun'
import { focusReturnTarget } from '@/components/common/Modal'
import { t, type MessageKey } from '@/i18n'
import './arrangePreview.css'

/** Libellé de chaque mode (mêmes clés que le menu ▾ ; le typecheck refuse un oubli). */
const MODE_LABEL_KEYS: Record<ArrangeModeId, MessageKey> = {
  smart: 'arrange.mode.smart',
  links: 'arrange.mode.links',
  type: 'arrange.mode.type',
  added: 'arrange.mode.added',
  event: 'arrange.mode.event',
  grid: 'arrange.mode.grid',
  declutter: 'arrange.mode.declutter'
}

/** Rayons des coins : ceux des cartes et des zones du tableau. */
const ITEM_RADIUS = 10
const ZONE_RADIUS = 14

export function ArrangePreviewGhosts({ ghosts }: { ghosts: PreviewGhosts }): JSX.Element {
  return (
    <svg className="bd-arrange-ghosts" width="2" height="2" aria-hidden="true" data-arrange-preview="">
      {ghosts.zones.map((zone) => (
        <rect
          key={`zone:${zone.id}`}
          className="bd-arrange-ghost bd-arrange-ghost--zone"
          x={zone.x}
          y={zone.y}
          width={zone.width}
          height={zone.height}
          rx={ZONE_RADIUS}
        />
      ))}
      {ghosts.items.map((item) => (
        <rect
          key={item.id}
          className="bd-arrange-ghost"
          x={item.x}
          y={item.y}
          width={item.width}
          height={item.height}
          rx={ITEM_RADIUS}
        />
      ))}
    </svg>
  )
}

/** Fantômes dans le repère du tableau. Hors d'un <ReactFlow>, ViewportPortal ne rend rien. */
export function ArrangePreviewLayer({ ghosts }: { ghosts: PreviewGhosts }): JSX.Element {
  return (
    <ViewportPortal>
      <ArrangePreviewGhosts ghosts={ghosts} />
    </ViewportPortal>
  )
}

/** Texte de la barre : « Aperçu « {mode} » : N élément(s) à déplacer[, Z zone(s) à agrandir]. » */
export function arrangePreviewText(mode: ArrangeModeId, count: number, zones: number): string {
  return t('arrange.preview.text', {
    mode: t(MODE_LABEL_KEYS[mode] ?? 'arrange.mode.smart'),
    count,
    zones: zones > 0 ? t('arrange.preview.zonesNote', { zones }) : ''
  })
}

export interface ArrangePreviewBarProps {
  mode: ArrangeModeId
  /** Éléments déplacés. */
  count: number
  /** Zones agrandies. */
  zones: number
  /**
   * Numéro de l'aperçu affiché (`ArrangePreview.seq`) : quand il change, un nouvel aperçu a
   * remplacé le précédent et « Appliquer » reprend le focus.
   */
  seq: number
  /**
   * Élément à qui rendre le focus quand la barre disparaît (`ArrangePreview.returnFocus`, lu
   * au premier déclenchement de la suite ; null : aucun). Absent : l'élément actif au premier
   * rendu de la barre.
   */
  returnFocus?: HTMLElement | null
  onApply: () => void
  onCancel: () => void
}

/** Élément actif au premier rendu (avant l'autoFocus d'« Appliquer »), ou null hors navigateur. */
function activeElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body ? active : null
}

/**
 * Barre disparue : le focus revient à `opener` (l'élément qui l'avait avant l'aperçu) s'il
 * est retombé sur <body> et que la barre a VRAIMENT quitté le document (pas pendant le faux
 * démontage du mode strict) — règle des modales (`focusReturnTarget`).
 */
export function restoreFocusAfterPreview(
  opener: HTMLElement | null,
  bar: { isConnected: boolean } | null,
  doc: { activeElement: Element | null; body: Element | null }
): void {
  const target = focusReturnTarget(opener, bar?.isConnected ?? false, doc.activeElement, doc.body)
  target?.focus({ preventScroll: true })
}

/**
 * Un nouvel aperçu REMPLACE celui qui est affiché (autre mode du menu ▾, « Ranger »,
 * raccourci, clic droit, menu natif) : la barre reste montée et son `autoFocus` ne rejoue pas.
 * « Appliquer » reprend donc le focus ici, sans défilement ; sinon il resterait sur ▾ ou
 * « Ranger », et Entrée rouvrirait le menu ou relancerait le rangement au lieu d'appliquer.
 * Le focus n'est PAS pris :
 *  - à un champ de saisie (input, textarea, select, contenteditable). Pendant l'aperçu,
 *    l'utilisateur y est entré de lui-même (l'ouverture avait mis le focus sur « Appliquer ») ;
 *    un remplacement venu du menu natif pendant qu'il tape ne lui vole pas sa frappe : Entrée
 *    et Échap restent au champ (§4.3), « Appliquer » reste au clic et à la tabulation ;
 *  - à une modale, une visionneuse ou un menu ouvert (le focus y reste).
 * Rend true si le focus a été donné.
 */
export function refocusApplyOnReplace(
  apply: { focus: (options?: FocusOptions) => void } | null,
  active: { closest?: (selector: string) => unknown } | null | undefined,
  blockingUiOpen: boolean
): boolean {
  if (!apply || blockingUiOpen) return false
  const element = active && typeof active.closest === 'function' ? active : null
  if (element?.closest?.(PREVIEW_BLOCKING_UI_SELECTOR)) return false
  if (element?.closest?.(PREVIEW_FIELD_SELECTOR)) return false
  apply.focus({ preventScroll: true })
  return true
}

export function ArrangePreviewBar({
  mode,
  count,
  zones,
  seq,
  returnFocus,
  onApply,
  onCancel
}: ArrangePreviewBarProps): JSX.Element {
  const barRef = useRef<HTMLDivElement | null>(null)
  const applyRef = useRef<HTMLButtonElement | null>(null)
  // Lu au PREMIER rendu : l'autoFocus d'« Appliquer » passe avant les effets. Les aperçus qui
  // remplacent celui-ci gardent cette cible (comme la vue d'origine, celle d'avant le premier).
  const openerRef = useRef<HTMLElement | null>(returnFocus === undefined ? activeElement() : returnFocus)
  // Numéro de l'aperçu déjà montré : au montage, l'autoFocus suffit.
  const shownSeqRef = useRef(seq)
  // « Appliquer » prend le focus dans le même rendu que la zone `aria-live` (un lecteur d'écran
  // n'annonce pas le contenu initial d'une zone qu'on vient d'insérer) : le texte de l'aperçu
  // et l'aide clavier lui sont reliés comme description.
  const textId = useId()
  const keysId = useId()
  useEffect(() => {
    const bar = barRef.current
    const opener = openerRef.current
    return () => restoreFocusAfterPreview(opener, bar, document)
  }, [])
  // Aperçu remplacé (nouveau numéro) : « Appliquer » reprend le focus, sauf dans un champ.
  useEffect(() => {
    if (shownSeqRef.current === seq) return
    shownSeqRef.current = seq
    refocusApplyOnReplace(
      applyRef.current,
      document.activeElement,
      document.querySelector(PREVIEW_BLOCKING_UI_SELECTOR) !== null
    )
  }, [seq])

  // Deux blocs qui passent à la ligne d'un seul tenant (arrangePreview.css) : l'icône ne se
  // sépare jamais du texte, ni « Appliquer » d'« Annuler » ; l'aide clavier reste avec eux.
  return (
    <div ref={barRef} className="bd-arrange-preview" role="group" aria-label={t('arrange.preview.label')}>
      <div className="bd-arrange-preview__message">
        <Eye size={15} className="bd-arrange-preview__icon" aria-hidden="true" />
        <span id={textId} className="bd-arrange-preview__text" aria-live="polite">
          {arrangePreviewText(mode, count, zones)}
        </span>
      </div>
      <div className="bd-arrange-preview__controls">
        <span id={keysId} className="bd-arrange-preview__keys">
          {t('arrange.preview.keys')}
        </span>
        <div className="bd-arrange-preview__actions">
          <button
            ref={applyRef}
            type="button"
            className="cm-btn cm-btn--sm cm-btn--primary"
            autoFocus
            aria-describedby={`${textId} ${keysId}`}
            onClick={onApply}
          >
            {t('arrange.preview.apply')}
          </button>
          <button type="button" className="cm-btn cm-btn--sm" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  )
}
