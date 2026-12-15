/**
 * v2.0 (T-0017, L9) — fenêtre « Nouveautés 2.0 » (menu Aide › Nouveautés 2.0, carte de l'accueil).
 *
 * Contrat (gelé par le socle) : `WhatsNewDialog({ canChooseTools }: WhatsNewDialogProps): JSX.Element | null`.
 * Monté par App sans condition, juste après le Market, avec `canChooseTools={marketAllowed}` ; rend
 * null si la fenêtre est fermée (`whatsNewOpen`). Un visiteur ne l'ouvre jamais (`openWhatsNew`
 * refuse, App ignore l'action de menu) ; si le rôle tombe pendant qu'elle est ouverte, App la ferme.
 *  - Titre `onboarding.whatsNew.title` (= libellé du menu natif, au caractère près) ; 5 lignes
 *    WHATS_NEW_LINE_KEYS (onboardingUi.ts), sans aucun nombre ; `onClose` = `closeWhatsNewDialog`
 *    (référence stable : Échap, ✕), qui ferme puis rend le focus au bouton « Outils de recherche »
 *    de l'accueil s'il est retombé sur <body> (OUV-3).
 *  - « Revoir le tutoriel » (`settings.aboutTutorial`, infobulle `onboarding.whatsNew.tutorialHint`) :
 *    ferme, puis ouvre la présentation du tutoriel (rien ne démarre seul).
 *  - « Choisir mes outils de recherche » (`onboarding.chooseTools`), seulement si `canChooseTools` :
 *    `openWizard()` du store, qui ferme lui-même les Nouveautés et le Market.
 * D26 : rien ici ne touche au mode réseau ni au rappel OPSEC. Décision n° 8 : rien n'est sondé.
 */
import { Boxes, GraduationCap } from 'lucide-react'
import { t } from '@/i18n'
import { Modal } from '@/components/common/Modal'
import { focusHomeTools } from '@/components/home/HomeScreen'
import { useOnboarding } from '@/store/onboarding'
import { useTutorial } from '@/store/tutorial'
import { WHATS_NEW_LINE_KEYS } from './onboardingUi'
import '@/components/home/home.css'

export interface WhatsNewDialogProps {
  /** false : aucun bouton vers l'assistant (visiteur). */
  canChooseTools: boolean
}

/**
 * ✕ et Échap (référence stable : Échap est écouté sur `window`). Ferme, puis, à l'image suivante
 * (la Modal a déjà rendu le focus à l'élément qui l'avait ouverte, s'il est encore là), rend le
 * focus au bouton « Outils de recherche » de l'accueil s'il est retombé sur <body> : ouverte par
 * le menu natif, ou depuis un élément disparu depuis, la fenêtre n'a nulle part où le rendre.
 */
export function closeWhatsNewDialog(): void {
  useOnboarding.getState().closeWhatsNew()
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => focusHomeTools(true))
}

/** Ferme les Nouveautés, puis propose le tutoriel (sa fenêtre d'entrée, jamais le parcours direct). */
function replayTutorial(): void {
  useOnboarding.getState().closeWhatsNew()
  useTutorial.getState().openIntro()
}

/** Ouvre l'assistant à l'écran 1 ; il ferme lui-même les Nouveautés (refusé pour un visiteur). */
function chooseTools(): void {
  useOnboarding.getState().openWizard()
}

export function WhatsNewDialog({ canChooseTools }: WhatsNewDialogProps): JSX.Element | null {
  const open = useOnboarding((s) => s.whatsNewOpen)
  if (!open) return null
  return (
    <Modal
      title={t('onboarding.whatsNew.title')}
      onClose={closeWhatsNewDialog}
      width={520}
      footer={
        <>
          <button
            type="button"
            className="cm-btn"
            onClick={replayTutorial}
            title={t('onboarding.whatsNew.tutorialHint')}
            data-ob="whats-new-tutorial"
          >
            <GraduationCap size={15} aria-hidden="true" />
            {t('settings.aboutTutorial')}
          </button>
          {canChooseTools && (
            <button
              type="button"
              className="cm-btn cm-btn--primary"
              onClick={chooseTools}
              data-ob="whats-new-tools"
            >
              <Boxes size={15} aria-hidden="true" />
              {t('onboarding.chooseTools')}
            </button>
          )}
        </>
      }
    >
      <ul className="hm-whatsnew">
        {WHATS_NEW_LINE_KEYS.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
    </Modal>
  )
}
