/**
 * v2.0 (T-0017, L9) — écran 5 de l'assistant des outils de recherche (« C’est prêt ») : le
 * récapitulatif. Vue pure : props seulement, aucun store, aucun appel au main.
 *
 *  - Récapitulatif : lignes calculées par `doneRecapLines` (onboardingUi.ts) à partir de ce qui
 *    est déjà en mémoire (bilan de l'écran 2, état du moteur Python laissé par l'écran 3, file
 *    des add-ons). Rien n'est relu ni sondé (décision n° 8).
 *  - En « 100 % local » : le texte du mode, et aucun rappel OPSEC (il n'apparaît pas en local).
 *  - Sinon, le rappel OPSEC (`opsecReminder`) : il dit quand le rappel apparaît, sans promettre
 *    « avant chaque recherche », avec une variante quand l'utilisateur l'a masqué. L'assistant
 *    ne l'accepte jamais à sa place.
 *  - Astuce : clic droit sur une entité › Modules.
 * `complete()` est appelé par OnboardingDialog à l'arrivée sur cet écran, pas ici.
 */
import { t } from '@/i18n'
import { doneTip, opsecReminder, type DoneLine } from './onboardingUi'

export interface OnboardingDoneProps {
  /** Lignes du récapitulatif (doneRecapLines). */
  readonly lines: readonly DoneLine[]
  /** Mode « 100 % local » (réglages). */
  readonly local: boolean
  /** Rappel OPSEC masqué par l'utilisateur (isOpsecNoticeHidden). */
  readonly opsecHidden: boolean
}

export function OnboardingDone({ lines, local, opsecHidden }: OnboardingDoneProps): JSX.Element {
  return (
    <div className="ob-screen" data-ob-screen="done">
      {lines.length > 0 && (
        <ul className="ob-recap">
          {lines.map((line) => (
            <li key={line.id} data-ob-line={line.id}>
              {line.text}
            </li>
          ))}
        </ul>
      )}
      {local ? (
        <p className="ob-callout ob-callout--warn" role="note" data-ob="local">
          {t('onboarding.done.local')}
        </p>
      ) : (
        <p className="ob-callout" role="note" data-ob="opsec">
          {opsecReminder(opsecHidden)}
        </p>
      )}
      <p className="ob-tip">{doneTip()}</p>
    </div>
  )
}
