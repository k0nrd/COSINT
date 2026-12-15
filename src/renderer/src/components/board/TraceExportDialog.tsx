/**
 * v2.0 (T-0018, L10) — fenêtre de l'export `.trace` quand le tableau a un journal des
 * recherches : une case « Inclure le journal des recherches (N) », DÉCOCHÉE par défaut.
 *
 * Le journal contient les valeurs cherchées, souvent des données personnelles : il n'est
 * exporté que si l'on coche. BoardView n'ouvre cette fenêtre que pour un éditeur ou l'admin
 * et seulement si le journal n'est pas vide ; sinon l'export reste direct, sans journal
 * (un visiteur ne voit jamais cette case). La fenêtre ne connaît pas la donnée : elle rend le
 * choix à l'appelant, qui construit le fichier.
 */
import { useState } from 'react'
import { t } from '@/i18n'
import { Modal } from '@/components/common/Modal'
import '@/components/modules/lookupLog.css'

export interface TraceExportDialogProps {
  /** Recherches du journal qui seraient exportées (`readLookupLogState(doc).entries.length`). */
  count: number
  /** Entrées anciennes coupées par le plafond de lecture, non exportées. */
  omitted: number
  /** Appelé à la confirmation : `true` si la case est cochée. */
  onConfirm: (includeLookupLog: boolean) => void
  onClose: () => void
}

export function TraceExportDialog({ count, omitted, onConfirm, onClose }: TraceExportDialogProps): JSX.Element {
  // Décochée par défaut : le journal ne part jamais sans un geste explicite.
  const [include, setInclude] = useState(false)

  const footer = (
    <>
      <button type="button" className="cm-btn cm-btn--ghost" onClick={onClose}>
        {t('common.cancel')}
      </button>
      <button type="button" className="cm-btn cm-btn--primary" autoFocus onClick={() => onConfirm(include)}>
        {t('journal.trace.export')}
      </button>
    </>
  )

  return (
    <Modal title={t('journal.trace.title')} onClose={onClose} footer={footer} width={500}>
      <div className="lj-trace">
        <label className="lj-trace__check">
          <input type="checkbox" checked={include} onChange={(event) => setInclude(event.target.checked)} />
          <span>{t('journal.trace.include', { count })}</span>
        </label>
        <p className="lj-trace__warn">{t('journal.trace.warning')}</p>
        {omitted > 0 && <p className="lj-trace__omitted">{t('journal.omitted', { count: omitted })}</p>}
      </div>
    </Modal>
  )
}
