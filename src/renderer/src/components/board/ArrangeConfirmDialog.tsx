/**
 * v2.0 — rangement automatique : confirmation avant de déplacer des éléments sans lien
 * sur TOUT le tableau (jamais pour une sélection, jamais en mode Par liens).
 *
 * Deux variantes :
 *  - A (mode Intelligent avec des éléments reliés) : Annuler · Éléments reliés seulement ·
 *    Ranger tout ;
 *  - B (tous les autres cas) : Annuler · Ranger (renvoie 'all').
 * Rien n'est écrit avant le choix ; Échap, ✕ et clic hors cadre = Annuler. Le bouton
 * primaire a le focus à l'ouverture.
 */
import { Modal } from '@/components/common/Modal'
import { t } from '@/i18n'
import './arrangeMenu.css'

export interface ArrangeConfirmDialogProps {
  unlinkedCount: number
  offerLinkedOnly: boolean
  undoLabel: string | null
  /** Le bouton « Ranger » (variante B) renvoie 'all'. */
  onChoose: (choice: 'all' | 'linked' | 'cancel') => void
}

export function ArrangeConfirmDialog({
  unlinkedCount,
  offerLinkedOnly,
  undoLabel,
  onChoose
}: ArrangeConfirmDialogProps): JSX.Element {
  const count = Math.max(0, Math.floor(unlinkedCount))
  const body = offerLinkedOnly
    ? undoLabel
      ? t('arrange.confirm.body', { count, undo: undoLabel })
      : t('arrange.confirm.bodyNoShortcut', { count })
    : undoLabel
      ? t('arrange.confirm.bodyOnly', { count, undo: undoLabel })
      : t('arrange.confirm.bodyOnlyNoShortcut', { count })
  return (
    <Modal
      title={offerLinkedOnly ? t('arrange.confirm.title') : t('arrange.confirm.titleOnly')}
      width={460}
      onClose={() => onChoose('cancel')}
      footer={
        <>
          <button type="button" className="cm-btn cm-btn--ghost" onClick={() => onChoose('cancel')}>
            {t('common.cancel')}
          </button>
          {offerLinkedOnly && (
            <button type="button" className="cm-btn cm-btn--ghost" onClick={() => onChoose('linked')}>
              {t('arrange.confirm.linkedOnly')}
            </button>
          )}
          <button
            type="button"
            className="cm-btn cm-btn--primary"
            // Focus à l'ouverture : Entrée confirme (la modale, elle, rend le focus à
            // l'ouvreur à la fermeture).
            autoFocus
            onClick={() => onChoose('all')}
          >
            {offerLinkedOnly ? t('arrange.confirm.all') : t('arrange.confirm.arrange')}
          </button>
        </>
      }
    >
      <p className="bd-arrange-confirm__text">{body}</p>
    </Modal>
  )
}
