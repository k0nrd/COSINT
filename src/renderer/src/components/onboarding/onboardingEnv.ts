/**
 * v2.0 (T-0017, L9) — écran 3 « Préparer le moteur de recherche » : état PUR de l'écran, tiré du
 * statut Python (useModules.status) sans jamais sonder.
 *
 * Nom du fichier : le brief disait `envStep.ts`, mais sous Windows `import './EnvStep'` (le
 * composant EnvStep.tsx) se résout alors vers ce fichier (même nom à la casse près, TS1149).
 * D'où `onboardingEnv.ts`, comme onboardingPacks.ts et onboardingAddons.ts.
 *
 * BOUCHON DU SOCLE, à compléter par le lot D (écran 3). Contrat gelé : les exports ci-dessous
 * gardent leur nom et leur signature ; le lot D peut en ajouter.
 *  - `envStepState(status, ctx)` : `ctx.local` vient des réglages (`networkMode === 'local'`),
 *    JAMAIS de `status.problem` (le main fait passer les problèmes de Python avant
 *    'network-disabled'). Ordre : pas de pont → 'unavailable' ; local → 'local' ; préparation en
 *    cours → 'preparing' ; statut inconnu → 'checking' ; prêt → 'ready' ; sinon le problème
 *    ('env-missing' → 'to-prepare', 'cosint-missing' → 'engine-missing', les autres tels quels).
 *    Le cas « à mettre à jour » (verrou changé) arrive en 'env-missing' : texte commun.
 *  - `envStepPrimary(state)` : bouton principal du pied (lot B) : 'next' (Suivant) si prêt ou
 *    local, 'skip' (Passer, `onboarding.skip`) sinon. Les deux avancent ; rien n'est annulé.
 *  - `envRecap(state)` : ligne « Moteur Python » de l'écran 5 (lot B), sans sonde : 'preparing'
 *    pendant une préparation, 'missing' si le moteur manque à l'installation, 'todo' pour le
 *    reste de ce que l'onglet Environnement peut régler.
 *  - `ENGINE_LOCK_PACKAGES` : paquets du verrou du moteur (lignes « nom== » de
 *    cosint/requirements.lock.txt), pour `onboarding.env.toPrepare` (pluriel, `tn`). Un test
 *    du lot D le tient égal au fichier.
 *  - `LINUX_VENV_COMMAND` : commande de `onboarding.env.linuxTip` (non traduite).
 * Ajouts du lot D :
 *  - `envStepProblemText(status)` : texte « à préparer » de l'écran 3 (paquets, durée, adresse IP
 *    visible), à la place du message de l'onglet ; null pour les autres problèmes ;
 *  - `envStepShowsLater(state)` : phrase « Rien ne presse… Market › Environnement » ;
 *  - `envStepShouldProbe(ctx)` : la relecture du statut à l'arrivée sur l'écran a-t-elle lieu ?
 *    (la relecture elle-même reste dans EnvStep.tsx).
 * Décision n° 8 : rien n'est sondé avant « Commencer ». Python est déjà sondé dès l'écran 2, par
 * la liste du Market que relit l'écran 2 (PacksStep → modules:market-list → readyPython) ;
 * EnvStep.tsx est le seul à relire le store des modules (statut Python), à son montage.
 */
import type { ModulesStatus } from '@shared/cosintModules'
import { tn } from '@/i18n'

export type EnvStepState =
  | 'unavailable'
  | 'local'
  | 'checking'
  | 'preparing'
  | 'ready'
  | 'to-prepare'
  | 'python-missing'
  | 'python-too-old'
  | 'python-too-new'
  | 'network-disabled'
  | 'engine-missing'

export interface EnvStepContext {
  /** Mode « 100 % local » (réglages). */
  readonly local: boolean
  /** Préparation de l'environnement en cours (useModules.setupRunning). */
  readonly setupRunning: boolean
  /** Pont des modules présent (modulesApi() !== null). */
  readonly bridge: boolean
}

/**
 * Ligne « Moteur Python » du récapitulatif. 'unchecked' : jamais vérifié dans cette fenêtre ;
 * 'preparing' : préparation en cours (lancée à l'écran 3, puis « Passer ») ; 'missing' : moteur
 * absent de l'installation (dossier cosint), que l'onglet Environnement ne peut pas réparer.
 */
export type EnvRecap = 'ready' | 'todo' | 'local' | 'unchecked' | 'preparing' | 'missing'

/** Paquets du verrou du moteur (cosint/requirements.lock.txt). */
export const ENGINE_LOCK_PACKAGES = 18

/** Astuce Linux : module venv absent (Debian, Ubuntu). */
export const LINUX_VENV_COMMAND = 'sudo apt install python3 python3-venv'

/** État de l'écran 3 (voir l'en-tête). */
export function envStepState(status: ModulesStatus | null, ctx: EnvStepContext): EnvStepState {
  if (!ctx.bridge) return 'unavailable'
  if (ctx.local) return 'local'
  if (ctx.setupRunning) return 'preparing'
  if (status === null) return 'checking'
  if (status.ready) return 'ready'
  switch (status.problem) {
    case 'env-missing':
      return 'to-prepare'
    case 'cosint-missing':
      return 'engine-missing'
    case 'python-missing':
    case 'python-too-old':
    case 'python-too-new':
    case 'network-disabled':
      return status.problem
    default:
      return 'to-prepare'
  }
}

/** Bouton principal du pied de l'écran 3. */
export function envStepPrimary(state: EnvStepState): 'next' | 'skip' {
  return state === 'ready' || state === 'local' ? 'next' : 'skip'
}

/** Ligne « Moteur Python » de l'écran 5. */
export function envRecap(state: EnvStepState): EnvRecap {
  if (state === 'ready') return 'ready'
  if (state === 'local') return 'local'
  if (state === 'unavailable' || state === 'checking') return 'unchecked'
  if (state === 'preparing') return 'preparing'
  if (state === 'engine-missing') return 'missing'
  return 'todo'
}

/**
 * Message de l'écran 3 pour un environnement à préparer ('env-missing', qui couvre aussi des
 * dépendances qui ne correspondent plus au verrou) : ce que la préparation télécharge, combien de
 * temps, et qui voit l'adresse IP. null pour tout autre statut (message habituel de l'onglet,
 * envProblemMessage : plage « 3.11 – 3.14 » de Python, mode 100 % local…).
 */
export function envStepProblemText(status: Pick<ModulesStatus, 'problem'>): string | null {
  return status.problem === 'env-missing' ? tn('onboarding.env.toPrepare', ENGINE_LOCK_PACKAGES) : null
}

export interface EnvStepProbeContext {
  /** Mode « 100 % local » (réglages) : rien n'est sondé. */
  readonly local: boolean
  /** Pont des modules présent. */
  readonly bridge: boolean
  /** Préparation en cours (useModules.setupRunning) : elle relira le statut à la fin. */
  readonly setupRunning: boolean
  /** Lecture déjà en cours (useModules.loading) : son résultat suffit. */
  readonly loading: boolean
}

/**
 * Relecture du statut Python à l'arrivée sur l'écran 3 (EnvStep.tsx, au montage seulement) :
 * jamais en « 100 % local », sans pont, ni quand une préparation ou une lecture est en cours.
 */
export function envStepShouldProbe(ctx: EnvStepProbeContext): boolean {
  return !ctx.local && ctx.bridge && !ctx.setupRunning && !ctx.loading
}

/**
 * La phrase « Rien ne presse : … plus tard, dans Market › Environnement » : seulement quand il
 * reste quelque chose à faire que l'onglet Environnement permet de faire. Ni pendant la
 * préparation (`onboarding.env.keepsRunning` à la place), ni quand le moteur manque à
 * l'installation (l'onglet n'y peut rien).
 */
export function envStepShowsLater(state: EnvStepState): boolean {
  return (
    state === 'to-prepare' ||
    state === 'python-missing' ||
    state === 'python-too-old' ||
    state === 'python-too-new' ||
    state === 'network-disabled'
  )
}
