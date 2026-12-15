/**
 * v2.0 (T-0017, L9) — écran 1 de l'assistant des outils de recherche (« Choisissez vos outils de
 * recherche »). Vue pure : props seulement, aucun store, aucun appel au main.
 *
 * Rien ne part d'ici : la liste du Market n'est lue qu'à l'arrivée sur l'écran 2, après
 * « Commencer » (décision n° 8). L'écran dit :
 *  - ce que font les modules, et que tout reste modifiable dans le Market ;
 *  - qu'aucune recherche ne part maintenant (même phrase que l'écran 2) ;
 *  - que le choix ne vaut que pour ce poste, alors qu'un tableau partagé est vu de tous ;
 *  - en « 100 % local » seulement (D26) : que les recherches sont bloquées. L'assistant ne
 *    change jamais le mode réseau et ne propose aucun profil d'organisation.
 */
import { t } from '@/i18n'

export interface OnboardingWelcomeProps {
  /** Mode « 100 % local » (réglages). */
  readonly local: boolean
}

export function OnboardingWelcome({ local }: OnboardingWelcomeProps): JSX.Element {
  return (
    <div className="ob-screen" data-ob-screen="welcome">
      <p className="ob-lead">{t('onboarding.welcome.text')}</p>
      <p className="ob-text">{t('onboarding.noSearchNow')}</p>
      <p className="ob-callout" role="note" data-ob="scope">
        {t('onboarding.welcome.scope')}
      </p>
      {local && (
        <p className="ob-callout ob-callout--warn" role="note" data-ob="local">
          {t('onboarding.welcome.local')}
        </p>
      )}
    </div>
  )
}
