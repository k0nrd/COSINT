/**
 * Market — compte rendu d'un import REFUSÉ : le motif, puis chaque problème relevé par la
 * vérification (code, message, fichier et ligne). Reste affiché jusqu'à ce que
 * l'utilisateur le ferme. Un import réussi n'affiche rien ici : le module est ouvert en
 * détail et une notification le confirme.
 */
import { TriangleAlert } from 'lucide-react'
import type { ModuleLintIssue } from '@shared/cosintModules'
import type { MarketErrorCode } from '@shared/moduleMarket'
import { t } from '@/i18n'
import { marketErrorMessage } from './marketUi'

interface MarketImportResultProps {
  error: MarketErrorCode | null
  issues: ModuleLintIssue[]
  onClose: () => void
}

export function MarketImportResult({ error, issues, onClose }: MarketImportResultProps): JSX.Element {
  const reason = marketErrorMessage(error ?? 'lint-failed')
  return (
    <div className="bd-market__banner" role="alert">
      <TriangleAlert size={15} />
      <div className="bd-market__bannerbody">
        <p className="bd-market__bannertitle">{t('modules.market.importFailed', { reason })}</p>
        {issues.length > 0 && (
          <ul className="bd-market__issues" aria-label={t('modules.issues')}>
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`} className={`bd-modissue bd-modissue--${issue.severity}`}>
                <span className="cm-mono">{issue.code}</span> {issue.message}
                {issue.file && (
                  <span className="bd-modissue__loc cm-mono">
                    {' '}
                    ({issue.file}
                    {issue.line !== undefined ? `:${issue.line}` : ''})
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className="cm-btn cm-btn--ghost cm-btn--sm" onClick={onClose}>
        {t('common.close')}
      </button>
    </div>
  )
}
