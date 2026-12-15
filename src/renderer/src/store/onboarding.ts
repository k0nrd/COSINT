/**
 * v2.0 (T-0017, L9) — assistant des outils de recherche (« premier lancement ») et fenêtre
 * « Nouveautés 2.0 ».
 *
 * Quand l'assistant s'ouvre (D17 a) :
 *  - nouvelle installation : UNE fois, juste après l'enregistrement du profil dans ProfileSetup.
 *    ProfileSetup appelle `markFirstRun()` juste avant `setProfile(…)` ; App appelle
 *    `consumeFirstRun()` une fois l'accueil monté. Seule la fenêtre qui a créé le profil
 *    (`firstRunOwner`, éphémère) l'ouvre, une seule fois, même avec deux fenêtres ;
 *  - mise à jour depuis la 1.9.x (le profil existe déjà) : jamais d'ouverture seule ; la carte
 *    « Nouveau en 2.0 » de l'accueil (`showNewCard`) l'annonce ;
 *  - ensuite, seulement sur action : bouton de l'accueil, carte, Nouveautés, bouton « Par pack… »
 *    du Market, Paramètres › À propos.
 * Aucune version de l'application n'est lue : le critère est « profil créé dans cette fenêtre ».
 *
 * Ce qui est enregistré (`cosint:onboarding`, version 1) : `seenVersion`, `completedAt`,
 * `firstRunPending`, et rien d'autre. Pas de packs : l'état réel se relit dans le Market et les
 * réglages (initialPackSelection de src/shared/modulePacks.ts). `store/settings.ts` ne change pas
 * (version 11) et rien n'est écrit dans le document du tableau.
 *
 * Tout le reste est éphémère et propre à la fenêtre : assistant et Nouveautés ouverts, étape,
 * brouillon de l'écran 2, application des packs, file des add-ons. Ces opérations vivent ICI et
 * non dans les composants : « Plus tard », Échap ou ✕ ferment l'assistant SANS rien annuler.
 * Les suites asynchrones (applyPacks de onboardingPacks.ts, installAddons de onboardingAddons.ts)
 * écrivent par `useOnboarding.setState` ; ce store ne déclare que les champs et leurs types.
 *
 * Visiteur : un visiteur ne voit jamais le Market, donc jamais l'assistant ni les Nouveautés.
 * `openWizard` et `openWhatsNew` refusent sans `useMarket.canEdit` (comme `openMarket`).
 *
 * D26 : ce store ne touche ni au mode réseau, ni au profil d'organisation, ni au rappel OPSEC.
 * Décision n° 8 : il ne sonde rien (aucun appel au main).
 *
 * Synchronisé entre fenêtres par store/crossWindowInstall.ts (relecture des 3 champs enregistrés ;
 * les champs éphémères gardent leur valeur en mémoire).
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AddonId, AddonInstallError } from '@shared/addons/types'
import type { MarketErrorCode } from '@shared/moduleMarket'
import type { PackId, PackSelection } from '@shared/modulePacks'
import { useMarket } from '@/store/market'

/**
 * Version de l'assistant. À augmenter quand une version apporte de nouveaux packs : la carte de
 * l'accueil revient (`seenVersion` plus petit), rien ne s'ouvre seul. Les libellés « 2.0 » sont
 * alors à remplacer par des clés neuves.
 */
export const ONBOARDING_VERSION = 1

/** Écrans de l'assistant, dans l'ordre. En « 100 % local » : welcome, packs, done (onboardingUi). */
export const ONBOARDING_STEPS = ['welcome', 'packs', 'env', 'addons', 'done'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return (ONBOARDING_STEPS as readonly unknown[]).includes(value)
}

/**
 * Brouillon de l'écran 2. `baseline` : sélection qui décrivait l'état réel quand la liste du
 * Market a été lue (initialPackSelection) ; `selection` : sélection affichée, modifiée par
 * l'utilisateur. Null tant que la liste n'est pas lue, et après une application réussie (il est
 * alors recalculé depuis le nouvel état réel).
 */
export interface PacksDraft {
  readonly baseline: PackSelection
  readonly selection: PackSelection
}

/**
 * Bilan de l'application de l'écran 2 (applyPacks, onboardingPacks.ts).
 * - `error` : refus AVANT tout changement (Market occupé, liste illisible, visiteur…) ; null si
 *   le plan a été appliqué, même en partie.
 * - `packs`, `optIns` : sélection appliquée (après relecture de l'état réel).
 * - `installed`, `failed`, `notAttempted` : copies depuis le Market ; un échec n'arrête pas les
 *   autres, sauf un arrêt (`stopped`) qui laisse les suivants non tentés.
 * - `enabled`, `disabled` : modules livrés ou installés réactivés ou désactivés (jamais
 *   désinstallés) ; `skipped` : voulus mais impossibles (module personnel du même nom…).
 * - `addons` : outils externes des packs cochés, PROPOSÉS à l'écran 4, jamais installés ici.
 */
export interface PacksApplyResult {
  readonly error: MarketErrorCode | null
  readonly packs: readonly PackId[]
  readonly optIns: readonly string[]
  readonly installed: readonly string[]
  readonly failed: readonly { readonly slug: string; readonly error: MarketErrorCode }[]
  readonly notAttempted: readonly string[]
  readonly enabled: readonly string[]
  readonly disabled: readonly string[]
  readonly skipped: readonly string[]
  readonly addons: readonly AddonId[]
  readonly stopped: boolean
}

/** Bilan d'un add-on de la file de l'écran 4. */
export interface AddonRunResult {
  readonly id: AddonId
  /** null : installé. Sinon le code de refus ou d'échec ('consent-declined', 'python-too-old'…). */
  readonly error: AddonInstallError | null
  /** Détail transmis par le main (version de Python et plage, commande apt…), ou null. */
  readonly detail: string | null
}

/**
 * File d'installation des add-ons de l'écran 4 (installAddons, onboardingAddons.ts) : une
 * installation à la fois, chacune avec son dialogue natif de consentement.
 */
export interface AddonRun {
  /** Add-ons demandés (cochés à l'écran 4), dans l'ordre d'installation. */
  readonly ids: readonly AddonId[]
  /** Add-on en cours ; null avant le premier, entre deux et à la fin. */
  readonly current: AddonId | null
  /** Bilans des add-ons terminés, dans l'ordre. Un id sans bilan n'a pas (encore) été tenté. */
  readonly results: readonly AddonRunResult[]
  /** « Annuler » demandé : la file s'arrête avant l'add-on suivant. */
  readonly stopRequested: boolean
  /** La file est finie : au bout, ou arrêtée. */
  readonly finished: boolean
  /** La file s'est arrêtée avant la fin (Annuler, perte des droits, 100 % local…). */
  readonly stopped: boolean
}

/** Champs enregistrés (`cosint:onboarding`). */
export interface OnboardingPersisted {
  /** Plus grande ONBOARDING_VERSION déjà proposée (assistant ouvert ou carte masquée) ; 0 = jamais. */
  seenVersion: number
  /** Date (ms) de la dernière arrivée sur l'écran 5 ; null = outils jamais choisis (pastille). */
  completedAt: number | null
  /** Profil créé, assistant pas encore ouvert : cache la carte dans toutes les fenêtres. */
  firstRunPending: boolean
}

export interface OnboardingState extends OnboardingPersisted {
  // ——— Éphémères (propres à la fenêtre, jamais enregistrés) ———
  /** Assistant affiché. */
  wizardOpen: boolean
  /** Écran courant de l'assistant. */
  step: OnboardingStep
  /** Fenêtre « Nouveautés 2.0 » affichée. */
  whatsNewOpen: boolean
  /** Cette fenêtre a créé le profil et n'a pas encore ouvert l'assistant (premier lancement). */
  firstRunOwner: boolean
  /** Brouillon de l'écran 2 (voir PacksDraft). */
  packsDraft: PacksDraft | null
  /** Application de l'écran 2 en cours. */
  applying: boolean
  /** Bilan de la dernière application de l'écran 2 depuis l'ouverture de l'assistant. */
  lastApply: PacksApplyResult | null
  /** File des add-ons de l'écran 4 (en cours, ou finie depuis l'ouverture de l'assistant). */
  addonRun: AddonRun | null

  // ——— Actions ———
  /** ProfileSetup, juste avant d'enregistrer le profil : cette fenêtre ouvrira l'assistant. */
  markFirstRun: () => void
  /**
   * App, une fois l'accueil monté : ouvre l'assistant si cette fenêtre a créé le profil. Rend
   * true une seule fois (StrictMode lance les effets deux fois) ; false sinon (autre fenêtre,
   * déjà consommé, visiteur).
   */
  consumeFirstRun: () => boolean
  /**
   * Ouvre l'assistant à l'écran 1. Refuse (false) sans `useMarket.canEdit`. En un seul
   * enregistrement : ferme le Market et les Nouveautés, remet l'écran et le brouillon à zéro,
   * pose `seenVersion` (la carte disparaît) et `firstRunPending` à false. Ne touche ni à
   * l'application des packs ni à une file d'add-ons en cours.
   */
  openWizard: () => boolean
  /** « Plus tard », Échap, ✕ : ferme SANS rien annuler (les opérations continuent ici). */
  closeWizard: () => void
  /** Change d'écran (une valeur inconnue est ignorée). */
  setStep: (step: OnboardingStep) => void
  /** Arrivée sur l'écran 5 : pose `completedAt` (la pastille « outils pas encore choisis » s'éteint). */
  complete: (at?: number) => void
  /** « Masquer » de la carte « Nouveau en 2.0 » : pose `seenVersion`. */
  dismissCard: () => void
  /** Ouvre « Nouveautés 2.0 » (refusé sans `canEdit`) ; ferme le Market et l'assistant. */
  openWhatsNew: () => void
  closeWhatsNew: () => void
}

/** Version enregistrée : entier ≥ 0, sans plafond (retour d'une version plus récente). */
function sanitizeSeenVersion(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

/** Date enregistrée : nombre fini > 0, sinon null. */
function sanitizeCompletedAt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Les trois champs enregistrés, nettoyés. Toute autre clé du stockage est ignorée : un état
 * éphémère (assistant ouvert…) ne vient jamais du disque ni d'une autre fenêtre.
 */
export function sanitizeOnboardingPersisted(persisted: unknown): OnboardingPersisted {
  const p = typeof persisted === 'object' && persisted !== null ? (persisted as Record<string, unknown>) : {}
  return {
    seenVersion: sanitizeSeenVersion(p.seenVersion),
    completedAt: sanitizeCompletedAt(p.completedAt),
    firstRunPending: p.firstRunPending === true
  }
}

/** Carte « Nouveau en 2.0 » de l'accueil : version pas encore vue, aucun premier lancement en attente. */
export const showNewCard = (s: Pick<OnboardingState, 'seenVersion' | 'firstRunPending'>): boolean =>
  s.seenVersion < ONBOARDING_VERSION && !s.firstRunPending

/** Outils de recherche jamais choisis (pastille du bouton de l'accueil). */
export const toolsPending = (s: Pick<OnboardingState, 'completedAt'>): boolean => s.completedAt === null

/** Ferme le Market s'il est ouvert : même plan de fenêtre modale (Échap fermerait les deux). */
function closeMarketIfOpen(): void {
  const market = useMarket.getState()
  if (market.open) market.closeMarket()
}

/** Changements d'état d'une ouverture de l'assistant (null : refusée, visiteur). */
function openPatch(s: OnboardingState): Partial<OnboardingState> | null {
  if (!useMarket.getState().canEdit) return null
  return {
    wizardOpen: true,
    whatsNewOpen: false,
    step: 'welcome',
    packsDraft: null,
    // Une application en cours écrira son bilan à la fin ; un ancien bilan n'a plus cours.
    lastApply: null,
    // Une file d'add-ons en cours continue ; une file finie n'a plus cours.
    addonRun: s.addonRun !== null && !s.addonRun.finished ? s.addonRun : null,
    seenVersion: Math.max(s.seenVersion, ONBOARDING_VERSION),
    firstRunPending: false
  }
}

export const useOnboarding = create<OnboardingState>()(
  persist(
    (set, get) => ({
      seenVersion: 0,
      completedAt: null,
      firstRunPending: false,

      wizardOpen: false,
      step: 'welcome',
      whatsNewOpen: false,
      firstRunOwner: false,
      packsDraft: null,
      applying: false,
      lastApply: null,
      addonRun: null,

      markFirstRun: () => set({ firstRunPending: true, firstRunOwner: true }),
      consumeFirstRun: () => {
        const state = get()
        if (!state.firstRunOwner) return false
        const patch = openPatch(state)
        // Visiteur (impossible sur l'accueil) : la fenêtre garde la main, rien ne s'ouvre.
        if (patch === null) return false
        closeMarketIfOpen()
        set({ ...patch, firstRunOwner: false })
        return true
      },
      openWizard: () => {
        const patch = openPatch(get())
        if (patch === null) return false
        closeMarketIfOpen()
        set(patch)
        return true
      },
      closeWizard: () => set({ wizardOpen: false }),
      setStep: (step) => {
        if (isOnboardingStep(step)) set({ step })
      },
      complete: (at) =>
        set({ completedAt: typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : Date.now() }),
      dismissCard: () => set((s) => ({ seenVersion: Math.max(s.seenVersion, ONBOARDING_VERSION) })),
      openWhatsNew: () => {
        if (!useMarket.getState().canEdit) return
        closeMarketIfOpen()
        set({ whatsNewOpen: true, wizardOpen: false })
      },
      closeWhatsNew: () => set({ whatsNewOpen: false })
    }),
    {
      name: 'cosint:onboarding',
      version: 1,
      partialize: (s): OnboardingPersisted => ({
        seenVersion: s.seenVersion,
        completedAt: s.completedAt,
        firstRunPending: s.firstRunPending
      }),
      // Une autre version (retour d'une version plus récente) : on garde ce qui se lit.
      migrate: (persisted): OnboardingPersisted => sanitizeOnboardingPersisted(persisted),
      // Relu à CHAQUE chargement, y compris quand une autre fenêtre enregistre : seuls les trois
      // champs enregistrés, nettoyés ; l'état éphémère de cette fenêtre reste tel quel.
      merge: (persisted, current) => ({ ...current, ...sanitizeOnboardingPersisted(persisted) })
    }
  )
)

// Une fenêtre qui démarre ne possède jamais le premier lancement : un `firstRunPending` trouvé
// au chargement est orphelin (fenêtre fermée ou arrêtée entre l'enregistrement du profil et
// l'ouverture de l'assistant). Le remettre à false rend la carte de l'accueil.
if (useOnboarding.getState().firstRunPending) useOnboarding.setState({ firstRunPending: false })
