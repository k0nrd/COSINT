/**
 * v2.0 (résultats soignés) — corps d'une fiche de résultats sur le tableau (maquette
 * Board.dc.html, fiche 4). L'en-tête (pastille, « Résultats · outil », titre) reste dans
 * EntityNode ; ce corps montre, dans l'ordre :
 *  1. la bande des photos de profil (7 au plus, en chevauchement) et « N photos » ;
 *  2. les badges « N confirmés » / « N à vérifier » (sans contre-vérification : rien) ;
 *  3. la ligne discrète « N sur le tableau », avec l'avertissement de liste incomplète ;
 *  4. les barres des 5 premières catégories de sites — ou, sans catégorie, l'aperçu des
 *     trois premières lignes et « + N autre(s) » ;
 *  5. le bouton « Ouvrir les résultats » (un double-clic sur le corps ouvre aussi).
 *
 * La hauteur rendue ne dépasse jamais `resultsCardHeight(list)` (lib/resultListModel) :
 * chaque partie a une hauteur fixe dans results.css (test : resultsCardBodyRender).
 * Le décompte « sur le tableau » est DÉRIVÉ du tableau (lib/resultLists) ; les photos
 * viennent du magasin de fichiers du tableau (un seul abonnement, useFileDataUrls).
 * Aucun pourcentage de confiance.
 */
import { useMemo, type CSSProperties, type MouseEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { ModuleResultList } from '@/types'
import { t, tn } from '@/i18n'
import { useBoardContext } from '@/flow/BoardContext'
import { countOnBoard, resultItemName } from '@/lib/resultLists'
import { RESULT_LIST_MAX_ITEMS } from '@/lib/resultListModel'
import { resultsCardSummary, type SynthesisPhoto } from '@/lib/resultsView'
import { useResultsDialog } from '@/store/resultsDialog'
import { useFileDataUrls } from './useFileDataUrls'
import './results.css'

/** Photos montrées dans la bande ; barres de catégories ; lignes d'aperçu (sans catégorie). */
export const CARD_MAX_PHOTOS = 7
export const CARD_MAX_BARS = 5
export const CARD_PREVIEW_ROWS = 3

/** Phrases complètes des limites d'une liste (tronquée, plafonnée, partielle). */
export function resultListNotices(list: Pick<ModuleResultList, 'truncated' | 'dropped' | 'partial'>): string[] {
  const notices: string[] = []
  if (list.truncated > 0) notices.push(tn('modules.results.truncatedCount', list.truncated))
  if (list.dropped > 0) notices.push(tn('modules.results.droppedCount', list.dropped, { max: RESULT_LIST_MAX_ITEMS }))
  if (list.partial) notices.push(t('modules.results.partial'))
  return notices
}

/** Longueur d'une barre de catégorie : part du maximum, 0..1 (au moins 0,04 pour rester visible). */
export function barShare(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 0
  return Math.max(0.04, Math.round((count / max) * 100) / 100)
}

/** Pastille ronde : la photo si elle est là, sinon les initiales sur une teinte stable. */
function Face({ photo, url }: { photo: SynthesisPhoto; url: string | undefined }): JSX.Element {
  return (
    <span className={`nd-results__face rs-hue-${photo.hue}`} title={photo.site}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : photo.initials}
    </span>
  )
}

export function ResultsCardBody({ nodeId, list }: { nodeId: string; list: ModuleResultList }): JSX.Element {
  const { getBoardNodes, handle } = useBoardContext()
  const open = useResultsDialog((state) => state.open)
  const onBoard = countOnBoard(list, getBoardNodes())
  const notices = resultListNotices(list)
  const summary = useMemo(() => resultsCardSummary(list), [list])
  const faces = summary.photos.slice(0, CARD_MAX_PHOTOS)
  const photoUrls = useFileDataUrls(handle, faces.map((face) => face.hash))
  const bars = summary.categories.slice(0, CARD_MAX_BARS)
  const max = bars.reduce((top, bar) => Math.max(top, bar.count), 0)
  const rest = list.items.length - CARD_PREVIEW_ROWS

  // Double-clic sur le corps (hors boutons) → ouvre la liste. Le titre garde son propre
  // double-clic (renommer), qui arrête déjà la propagation.
  const onDoubleOpen = (event: MouseEvent): void => {
    event.stopPropagation()
    if ((event.target as HTMLElement).closest('button')) return
    open(nodeId)
  }

  return (
    <div className="nd-results" onDoubleClick={onDoubleOpen}>
      {faces.length > 0 && (
        <div className="nd-results__faces">
          <span className="nd-results__stack" aria-hidden="true">
            {faces.map((face) => (
              <Face key={face.hash} photo={face} url={photoUrls.get(face.hash)} />
            ))}
          </span>
          <span className="nd-results__faces-count">{tn('modules.results.photosCount', summary.photos.length)}</span>
        </div>
      )}
      {summary.confirmed + summary.toCheck > 0 && (
        <div className="nd-results__badges">
          {summary.confirmed > 0 && (
            <span className="rs-pill rs-pill--confirmed" title={t('modules.results.stateHint.confirmed')}>
              {tn('modules.results.confirmedCount', summary.confirmed)}
            </span>
          )}
          {summary.toCheck > 0 && (
            <span className="rs-pill rs-pill--toCheck" title={t('modules.results.stateHint.toCheck')}>
              {tn('modules.results.toCheckCount', summary.toCheck)}
            </span>
          )}
        </div>
      )}
      <div className="nd-results__onboard">
        <span>{t('modules.results.onBoardCount', { count: onBoard })}</span>
        {notices.length > 0 && (
          <span className="nd-results__warn" title={notices.join('\n')}>
            <TriangleAlert size={11} aria-hidden="true" />
            {t('modules.results.incomplete')}
          </span>
        )}
      </div>
      {bars.length > 0 ? (
        <div className="nd-results__bars" role="list" aria-label={t('modules.results.categoryFilter')}>
          {bars.map((bar) => (
            <div key={bar.key} className="nd-results__bar-row" role="listitem">
              <span className="nd-results__bar-label" title={bar.label}>
                {bar.label}
              </span>
              <span className="nd-results__bar" aria-hidden="true">
                {/* Longueur = part du maximum, en propriété CSS (aucun « % » écrit dans la fiche). */}
                <span style={{ '--rs-bar': barShare(bar.count, max) } as CSSProperties} />
              </span>
              <span className="nd-results__bar-count">{bar.count}</span>
            </div>
          ))}
        </div>
      ) : (
        list.items.length > 0 && (
          <ul className="nd-results__preview">
            {list.items.slice(0, CARD_PREVIEW_ROWS).map((item) => (
              <li key={item.id} title={item.title}>
                {resultItemName(item)}
              </li>
            ))}
            {rest > 0 && <li className="nd-results__more">{tn('modules.results.moreRows', rest)}</li>}
          </ul>
        )
      )}
      <button
        type="button"
        className="nd-results__open nodrag"
        onClick={(event) => {
          event.stopPropagation()
          open(nodeId)
        }}
      >
        {t('modules.results.openResults')}
      </button>
    </div>
  )
}
