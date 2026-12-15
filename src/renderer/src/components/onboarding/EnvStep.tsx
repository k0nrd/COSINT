/**
 * v2.0 (T-0017, L9) — écran 3 « Préparer le moteur de recherche » (conteneur, sans props).
 *
 * Contrat (gelé par le socle) : `EnvStep(): JSX.Element`, monté par OnboardingDialog (lot B) quand
 * l'écran courant est 'env'. Le titre, le compteur et le pied (Plus tard, Retour, Suivant ou
 * Passer selon envStepPrimary) sont ceux du cadre ; cet écran n'en rend que le contenu.
 *  - Il affiche le panneau de l'onglet Environnement du Market (components/modules/EnvSetupPanel,
 *    variante 'wizard') avec les textes `onboarding.env.*` :
 *      prêt → « Tout est prêt » ;
 *      à préparer (aussi : dépendances qui ne correspondent plus au verrou) → paquets, durée,
 *        adresse IP visible, et « Préparer l'environnement Python » ;
 *      Python absent, trop ancien ou trop récent → plage « 3.11 – 3.14 », bouton de
 *        téléchargement de Python 3.14, ligne 3.15, « Choisir Python… » et « Revérifier »,
 *        jamais « Préparer » ; l'astuce Linux (python3-venv) seulement si Python est absent :
 *        pour une version trop ancienne ou trop récente, `apt install python3` réinstalle la
 *        version déjà trouvée (Ubuntu 22.04 : 3.10) et ne réglerait rien.
 *  - Relecture : à son montage SEULEMENT, donc après « Suivant » de l'écran 2 (décision n° 8 :
 *    rien avant « Commencer », rien au démarrage). `refresh(false)` et non la relecture du statut
 *    seul : il pose `loaded`, sans quoi les changements d'environnement faits dans une autre
 *    fenêtre ne remonteraient pas ici. Rien si une préparation ou une lecture est déjà en cours.
 *    Python est pourtant déjà sondé dès l'écran 2, par la liste du Market que relit l'écran 2
 *    (PacksStep → modules:market-list → readyPython) ;
 *    ce fichier est le seul à relire le store des modules (statut Python).
 *  - La préparation vit dans le store des modules : fermer l'assistant (Plus tard, Échap, ✕) ne
 *    l'arrête pas, et cet écran n'appelle jamais « Annuler » lui-même (le bouton Annuler est celui
 *    du panneau). Le texte `onboarding.env.keepsRunning` le dit ; on la retrouve dans Market ›
 *    Environnement, ou en revenant ici.
 *  - « 100 % local » (lu dans les réglages, jamais dans `status.problem`) : l'écran n'est pas dans
 *    la liste (onboardingSteps du lot B). S'il est affiché quand même (passage en local pendant
 *    l'écran, avant que le cadre ne change d'écran) : le texte `onboarding.done.local` seul, sans
 *    panneau, donc ni « Préparer » ni « Choisir Python… », et aucune sonde.
 *  - Sans pont des modules (aperçu web) : `modules.unavailable`, comme le Market.
 *  - État pur : envStepState et le reste dans onboardingEnv.ts (pas `envStep.ts`, qui se
 *    confondrait avec ce fichier sous Windows).
 */
import { useEffect } from 'react'
import { t } from '@/i18n'
import { EnvSetupPanel } from '@/components/modules/EnvSetupPanel'
import { modulesApi, useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'
import {
  envStepProblemText,
  envStepShouldProbe,
  envStepShowsLater,
  envStepState,
  LINUX_VENV_COMMAND
} from './onboardingEnv'

export function EnvStep(): JSX.Element {
  const local = useSettings((s) => s.networkMode === 'local')
  const status = useModules((s) => s.status)
  const setupRunning = useModules((s) => s.setupRunning)
  const bridge = modulesApi() !== null
  const state = envStepState(status, { local, setupRunning, bridge })

  // Arrivée sur l'écran (et sortie du 100 % local pendant l'écran) : une relecture, sans forcer.
  useEffect(() => {
    const modules = useModules.getState()
    const probe = envStepShouldProbe({
      local,
      bridge: modulesApi() !== null,
      setupRunning: modules.setupRunning,
      loading: modules.loading
    })
    if (probe) void modules.refresh(false)
  }, [local])

  if (state === 'unavailable') {
    return (
      <div className="ob-step" data-ob-step="env">
        <p className="cm-hint">{t('modules.unavailable')}</p>
      </div>
    )
  }

  if (state === 'local') {
    return (
      <div className="ob-step" data-ob-step="env">
        <p>{t('onboarding.done.local')}</p>
      </div>
    )
  }

  const tab = t('modules.tab.env')
  return (
    <div className="ob-step" data-ob-step="env">
      <p>{t('onboarding.env.intro')}</p>
      <EnvSetupPanel
        variant="wizard"
        problemText={envStepProblemText}
        pythonExtra={
          status?.problem === 'python-missing' ? (
            <div className="cm-hint">{t('onboarding.env.linuxTip', { command: LINUX_VENV_COMMAND })}</div>
          ) : undefined
        }
        pendingText={t('onboarding.env.checking')}
      />
      {state === 'preparing' && <p className="cm-hint">{t('onboarding.env.keepsRunning', { tab })}</p>}
      {envStepShowsLater(state) && <p className="cm-hint">{t('onboarding.env.later', { tab })}</p>}
    </div>
  )
}
