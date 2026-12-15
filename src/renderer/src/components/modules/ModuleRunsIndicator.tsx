/**
 * v2.0 — indicateur NON bloquant des recherches de modules en cours (pastilles en bas
 * du tableau) : cible, modules lancés, état, bouton Annuler.
 * T-0018 : lien « Journal » vers le journal des recherches (éditeurs et admin seulement).
 */
import { LoaderCircle, ScrollText, X } from 'lucide-react'
import type { ModuleRunEntry } from '@/flow/useModuleRuns'
import { t } from '@/i18n'
import './modules.css'
// Styles du lien « Journal » (`pointer-events: auto`) : importés ICI, le panneau du journal
// n'étant peut-être jamais chargé avant le premier clic.
import './lookupLog.css'

interface ModuleRunsIndicatorProps {
  runs: ModuleRunEntry[]
  onCancel: (key: string) => void
  /** Annule toutes les recherches (bouton affiché dès qu'il y en a plusieurs). */
  onCancelAll?: () => void
  /**
   * v2.0 (T-0018) — ouvre le journal des recherches. Facultatif : sans elle, pas de lien
   * (BoardView ne la donne qu'aux éditeurs et à l'admin ; un visiteur ne voit pas le journal).
   */
  onOpenLog?: () => void
}

/** Pastilles affichées au plus (le reste est résumé « +N »). */
export const MAX_CHIPS = 4

/** « Tout annuler » : utile dès qu'il y a plus d'une recherche (dont les « +N » masquées). */
export function showCancelAll(runCount: number, available: boolean): boolean {
  return available && runCount > 1
}

export function ModuleRunsIndicator({ runs, onCancel, onCancelAll, onOpenLog }: ModuleRunsIndicatorProps): JSX.Element | null {
  if (runs.length === 0) return null
  const shown = runs.slice(0, MAX_CHIPS)
  return (
    <div className="bd-modruns" role="status" aria-live="polite">
      {shown.map((run) => (
        <div key={run.key} className={`bd-modrun bd-modrun--${run.state}`} title={run.names.join(', ')}>
          <LoaderCircle size={14} className={run.state === 'queued' ? undefined : 'bd-modules__spin'} />
          <span className="bd-modrun__label">{t('modules.run.running', { target: run.target })}</span>
          <span className="bd-modrun__names">
            {run.state === 'queued' ? t('modules.run.queued') : run.names.join(', ')}
          </span>
          <button
            className="cm-btn cm-btn--ghost cm-btn--icon cm-btn--sm"
            onClick={() => onCancel(run.key)}
            title={t('modules.run.cancel')}
            aria-label={t('modules.run.cancel')}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {runs.length > MAX_CHIPS && <div className="bd-modrun bd-modrun--more">+{runs.length - MAX_CHIPS}</div>}
      {showCancelAll(runs.length, onCancelAll !== undefined) && (
        <button className="cm-btn cm-btn--sm bd-modrun__cancelall" onClick={onCancelAll}>
          <X size={13} />
          {t('modules.run.cancelAll', { count: runs.length })}
        </button>
      )}
      {onOpenLog && (
        <button type="button" className="cm-btn cm-btn--sm bd-modrun__log" onClick={onOpenLog} title={t('journal.toolbar')}>
          <ScrollText size={13} aria-hidden="true" />
          {t('journal.runsLink')}
        </button>
      )}
    </div>
  )
}
