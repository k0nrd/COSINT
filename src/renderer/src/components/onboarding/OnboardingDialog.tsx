/**
 * v2.0 (T-0017, L9) — assistant des outils de recherche : cadre, navigation et écrans.
 *
 * `OnboardingDialog(): JSX.Element | null`, sans props. Monté par App (lot F) sans condition,
 * juste après le Market ; il rend null si l'assistant est fermé (`wizardOpen`) ou sans
 * `useMarket.canEdit` (visiteur : un visiteur ne voit jamais le Market, donc jamais l'assistant ;
 * un passage en visiteur pendant l'assistant le ferme). Le mode local se lit dans les réglages.
 *  - Modale : `title` = t('onboarding.title') (nom accessible) ; `onClose` = `closeWizard` du store
 *    (référence stable) : Échap, ✕, clic hors cadre et « Plus tard » ferment SANS rien annuler.
 *    Les opérations (application des packs, préparation de Python, file des add-ons) vivent dans
 *    les stores et continuent.
 *  - Écrans : onboardingSteps({ local }) (onboardingUi.ts) ; 'welcome' et 'done' sont rendus par
 *    OnboardingWelcome.tsx et OnboardingDone.tsx, 'packs', 'env', 'addons' par PacksStep,
 *    EnvStep, AddonsStep (lots C, D, E), montés tels quels.
 *  - Accessibilité : « Étape x sur n » au-dessus du titre ; le titre de l'écran est une zone
 *    focalisable (tabIndex -1) DANS le h2 de la modale, qui reçoit le focus à chaque écran
 *    (l'effet du parent passe après celui de la modale) ; une zone aria-live, montée avec la
 *    modale et jamais remontée d'un écran à l'autre, annonce « Étape x sur n : titre ».
 *    Maj+Tab sur ce titre va au dernier focalisable du cadre (titleBackTabTarget) : la modale ne
 *    reboucle que depuis son premier focalisable, et le focus sortirait sinon vers l'accueil.
 *  - Fermeture (toutes les voies : Plus tard, Échap, ✕, Terminer, passage en visiteur…) : si le
 *    focus est retombé sur <body> parce que l'élément qui avait ouvert l'assistant a disparu
 *    (carte « Nouveau en 2.0 », Paramètres, Nouveautés, Market, premier lancement), le bouton
 *    « Outils de recherche » de l'accueil le reprend, au tour suivant (returnFocusHome).
 *  - Pied : « Plus tard » sur les écrans 1 à 4 ; « Suivant » de l'écran 2 attend applyPacks
 *    (onboardingPacks.ts) puis avance si les choix sont appliqués. Il reste sur l'écran 2 après
 *    un refus, et après un arrêt en route qui laisse des modules manquants (packsMissed) :
 *    l'écran 2 en dit la raison, et un second « Suivant » relance le reste. Écran 3 :
 *    envStepPrimary (onboardingEnv.ts), « Suivant » ou « Passer » ; écran 5 :
 *    « Ouvrir le Market » (ferme l'assistant, puis ouvre le Market : jamais les deux fenêtres à
 *    la fois) et « Terminer ». Arrivée sur l'écran 5 : `complete()`.
 *  - Pas d'« Entrée = Suivant » : un seul écouteur de clavier (Maj+Tab sur le titre), et aucun
 *    bouton ne prend le focus de lui-même (il va au titre).
 * D26 : rien ici ne touche au mode réseau, au profil d'organisation ni au rappel OPSEC.
 * Décision n° 8 : rien ici ne sonde ; le statut Python et la liste des add-ons (outils déjà
 * installés, pour le récapitulatif) sont lus tels quels dans leurs stores.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { t } from '@/i18n'
import { Modal } from '@/components/common/Modal'
import { isOpsecNoticeHidden } from '@shared/opsecNotice'
import { useAddons } from '@/store/addons'
import { useMarket } from '@/store/market'
import { modulesApi, useModules } from '@/store/modules'
import { useOnboarding, type OnboardingStep } from '@/store/onboarding'
import { useSettings } from '@/store/settings'
import { AddonsStep } from './AddonsStep'
import { EnvStep } from './EnvStep'
import { OnboardingDone } from './OnboardingDone'
import { OnboardingWelcome } from './OnboardingWelcome'
import { PacksStep } from './PacksStep'
import { addonsRecap } from './onboardingAddons'
import { envRecap, envStepPrimary, envStepState } from './onboardingEnv'
import { applyPacks, packsCanContinue } from './onboardingPacks'
import {
  addonsInstalledInMemory,
  doneRecapLines,
  footerPlan,
  nextStep,
  onboardingSteps,
  packsMissed,
  prevStep,
  returnFocusHome,
  STEP_TITLE_KEYS,
  stepAnnouncement,
  stepCounter,
  titleBackTabTarget,
  visibleStep,
  type DoneLine,
  type FooterPlan
} from './onboardingUi'
import './onboarding.css'

// ——— Navigation : lue dans les stores au moment du clic (références stables) ———

/** Écrans affichés selon le mode réseau du moment. */
function currentSteps(): readonly OnboardingStep[] {
  return onboardingSteps({ local: useSettings.getState().networkMode === 'local' })
}

/** Change d'écran ; l'arrivée sur l'écran 5 note que les outils ont été choisis. */
function goTo(step: OnboardingStep): void {
  const store = useOnboarding.getState()
  store.setStep(step)
  if (step === 'done') store.complete()
}

function goBack(): void {
  const previous = prevStep(useOnboarding.getState().step, currentSteps())
  if (previous !== null) goTo(previous)
}

/**
 * « Suivant » de l'écran 2 : applique les choix, puis avance s'ils l'ont été. Refus : on reste.
 * Arrêt en route avec des modules manquants (C1) : on reste aussi ; l'écran 2 dit la raison, et
 * un second « Suivant » relance le reste.
 */
async function nextFromPacks(): Promise<void> {
  const result = await applyPacks()
  if (result.error !== null || (result.stopped && packsMissed(result) > 0)) return
  // Pendant l'application, l'utilisateur a pu fermer l'assistant ou revenir à l'écran 1.
  const state = useOnboarding.getState()
  const steps = currentSteps()
  if (!state.wizardOpen || visibleStep(state.step, steps) !== 'packs') return
  const next = nextStep('packs', steps)
  if (next !== null) goTo(next)
}

/** Bouton principal du pied : Commencer, Suivant, Passer ou Terminer. */
function goForward(): void {
  const state = useOnboarding.getState()
  const steps = currentSteps()
  const shown = visibleStep(state.step, steps)
  if (shown === 'packs') {
    void nextFromPacks()
    return
  }
  if (shown === 'done') {
    state.closeWizard()
    return
  }
  const next = nextStep(shown, steps)
  if (next !== null) goTo(next)
}

/** « Ouvrir le Market » (écran 5) : l'assistant se ferme d'abord (Échap fermerait les deux). */
function openMarketFromDone(): void {
  useOnboarding.getState().closeWizard()
  useMarket.getState().openMarket()
}

/**
 * Maj+Tab sur le titre de l'écran (B1) : le dernier focalisable du cadre. Marqué
 * `defaultPrevented`, l'événement est ensuite ignoré par la modale. Toute autre touche passe.
 */
function onTitleKeyDown(event: KeyboardEvent<HTMLSpanElement>): void {
  const target = titleBackTabTarget(event, event.currentTarget.closest<HTMLElement>('.cm-modal'))
  if (target === null) return
  event.preventDefault()
  target.focus()
}

// ——— Vue (props seulement, testable en rendu statique) ———

export interface OnboardingViewProps {
  /** Écran affiché (déjà passé par visibleStep). */
  readonly step: OnboardingStep
  readonly steps: readonly OnboardingStep[]
  readonly local: boolean
  readonly footer: FooterPlan
  /** Récapitulatif de l'écran 5 (vide ailleurs). */
  readonly recap: readonly DoneLine[]
  readonly opsecHidden: boolean
  /** « Plus tard », Échap, ✕ : ferme sans rien annuler. */
  readonly onLater: () => void
  readonly onBack: () => void
  readonly onPrimary: () => void
  readonly onOpenMarket: () => void
}

function StepScreen({ step, local, recap, opsecHidden }: OnboardingViewProps): JSX.Element {
  switch (step) {
    case 'welcome':
      return <OnboardingWelcome local={local} />
    case 'packs':
      return <PacksStep />
    case 'env':
      return <EnvStep />
    case 'addons':
      return <AddonsStep />
    case 'done':
      return <OnboardingDone lines={recap} local={local} opsecHidden={opsecHidden} />
  }
}

function Footer({ footer, onLater, onBack, onPrimary, onOpenMarket }: OnboardingViewProps): JSX.Element {
  return (
    <div className="ob-footer">
      {footer.later && (
        <button type="button" className="cm-btn ob-footer__left" data-ob="later" onClick={onLater}>
          {t('tutorial.later')}
        </button>
      )}
      {footer.openMarket && (
        <button type="button" className="cm-btn ob-footer__left" data-ob="openMarket" onClick={onOpenMarket}>
          {t('onboarding.done.openMarket')}
        </button>
      )}
      {footer.back && (
        <button type="button" className="cm-btn" data-ob="back" onClick={onBack}>
          {t('tutorial.prev')}
        </button>
      )}
      <button
        type="button"
        className="cm-btn cm-btn--primary"
        data-ob={footer.primary.action}
        onClick={onPrimary}
        disabled={footer.primary.disabled}
        aria-busy={footer.primary.busy ? true : undefined}
      >
        {t(footer.primary.labelKey)}
      </button>
    </div>
  )
}

export function OnboardingView(props: OnboardingViewProps): JSX.Element {
  const { step, steps } = props
  const titleRef = useRef<HTMLSpanElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  // Chaque écran : focus sur son titre (sans défilement), corps remis en haut (c'est le même
  // élément d'un écran à l'autre). Passe après l'effet de la modale, qui focalise son cadre.
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
    const body = rootRef.current?.closest('.cm-modal__body')
    if (body) body.scrollTop = 0
  }, [step])

  return (
    <Modal
      className="ob-modal"
      width={640}
      title={t('onboarding.title')}
      onClose={props.onLater}
      kicker={<span aria-hidden="true">{stepCounter(step, steps)}</span>}
      titleContent={
        // Un élément neuf par écran : le lecteur d'écran lit le nouveau titre quand il prend le focus.
        <span
          key={step}
          ref={titleRef}
          id="ob-step-title"
          className="ob-steptitle"
          tabIndex={-1}
          onKeyDown={onTitleKeyDown}
        >
          {t(STEP_TITLE_KEYS[step])}
        </span>
      }
      footer={<Footer {...props} />}
    >
      <div ref={rootRef} className="ob-root" data-ob-step={step}>
        {/* Hors du contenu de l'écran : une zone remontée ne serait pas annoncée. */}
        <p className="ob-sr" role="status" aria-live="polite" aria-atomic="true">
          {stepAnnouncement(step, steps)}
        </p>
        <StepScreen {...props} />
      </div>
    </Modal>
  )
}

// ——— Conteneur ———

export function OnboardingDialog(): JSX.Element | null {
  const open = useOnboarding((s) => s.wizardOpen)
  const step = useOnboarding((s) => s.step)
  const closeWizard = useOnboarding((s) => s.closeWizard)
  const packsDraft = useOnboarding((s) => s.packsDraft)
  const applying = useOnboarding((s) => s.applying)
  const lastApply = useOnboarding((s) => s.lastApply)
  const addonRun = useOnboarding((s) => s.addonRun)
  // Liste déjà en mémoire (aucune sonde) : les outils installés avant l'assistant (B7).
  const addonInfos = useAddons((s) => s.addons)
  // OUV-3, B8 : à la fermeture (Plus tard, Échap, ✕), si l'élément d'ouverture a disparu et que
  // le focus est retombé sur <body>, le bouton « Outils de recherche » de l'accueil le reprend.
  const wasOpen = useRef(open)
  useEffect(() => {
    const closing = wasOpen.current && !open
    wasOpen.current = open
    if (!closing || typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return
    const frame = requestAnimationFrame(() => {
      returnFocusHome(document)
    })
    return () => cancelAnimationFrame(frame)
  }, [open])
  const canEdit = useMarket((s) => s.canEdit)
  const marketLoading = useMarket((s) => s.loading)
  const loadError = useMarket((s) => s.loadError)
  const busySlug = useMarket((s) => s.busySlug)
  const importing = useMarket((s) => s.importing)
  const packBusy = useMarket((s) => s.packBusy)
  const local = useSettings((s) => s.networkMode === 'local')
  const opsecHidden = useSettings((s) => isOpsecNoticeHidden(s.opsecNoticeHiddenVersion))
  // Statut tel qu'il est en mémoire : seul l'écran 3 (EnvStep) demande une relecture.
  const envStatus = useModules((s) => s.status)
  const setupRunning = useModules((s) => s.setupRunning)

  const steps = onboardingSteps({ local })
  const shown = visibleStep(step, steps)
  const active = open && canEdit

  // Passage en visiteur pendant l'assistant : il se ferme (il ne reviendrait pas tout seul
  // au retour sur l'accueil).
  useEffect(() => {
    if (open && !canEdit) closeWizard()
  }, [open, canEdit, closeWizard])

  // Écran disparu (passage en local depuis une autre fenêtre) : le store suit l'écran affiché.
  useEffect(() => {
    if (active && shown !== step) goTo(shown)
  }, [active, shown, step])

  if (!active) return null

  const envState = envStepState(envStatus, { local, setupRunning, bridge: modulesApi() !== null })
  const footer = footerPlan({
    step: shown,
    steps,
    packsReady: packsCanContinue({
      packsDraft,
      applying,
      loading: marketLoading,
      loadError,
      busySlug,
      importing,
      packBusy
    }),
    applying,
    envPrimary: envStepPrimary(envState)
  })
  const recap =
    shown === 'done'
      ? doneRecapLines({
          local,
          lastApply,
          env: envRecap(envState),
          addons: addonsRecap(addonRun),
          installedAddons: addonsInstalledInMemory(addonInfos)
        })
      : []

  return (
    <OnboardingView
      step={shown}
      steps={steps}
      local={local}
      footer={footer}
      recap={recap}
      opsecHidden={opsecHidden}
      onLater={closeWizard}
      onBack={goBack}
      onPrimary={goForward}
      onOpenMarket={openMarketFromDone}
    />
  )
}
