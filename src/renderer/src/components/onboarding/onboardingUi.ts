/**
 * v2.0 (T-0017, L9) — logique PURE du cadre de l'assistant : liste des écrans, navigation,
 * titres et annonces, pied de fenêtre, récapitulatif de l'écran 5. Testée sans DOM
 * (tests/onboardingUi.test.ts). Rien ici ne lit un store ni n'appelle le main : les appelants
 * (OnboardingDialog.tsx) passent l'état, et le récapitulatif ne sonde jamais (décision n° 8).
 *
 *  - `onboardingSteps({ local })` : la liste ne dépend QUE du mode local (D26) ; en local,
 *    ni écran 3 (Python) ni écran 4 (add-ons). L'écran 4 reste affiché même sans add-on
 *    (texte `onboarding.addons.none`) : « Étape x sur n » reste stable. Les deux listes sont
 *    des constantes gelées (même référence d'un rendu à l'autre).
 *  - `visibleStep` : l'écran demandé s'il existe dans `steps`, sinon l'écran suivant présent
 *    (passage en local depuis une autre fenêtre pendant l'écran 3 ou 4).
 *  - `stepPosition` : `index` compté à partir de 1.
 *  - `footerPlan` : boutons du pied, écran par écran. « Plus tard » sur les écrans 1 à 4,
 *    jamais sur le 5 ; aucun bouton n'est lié à la touche Entrée (pas d'« Entrée = Suivant »).
 *  - `doneRecapLines`, `opsecReminder`, `doneTip` : textes de l'écran 5. Le rappel OPSEC ne dit
 *    jamais « avant chaque recherche » : il peut être masqué, il ne revient pas pendant 12 h
 *    après une acceptation et il n'existe pas en « 100 % local » (src/shared/opsecNotice.ts).
 *  - `packsMissed` : modules que l'écran 2 n'a pas obtenus (échecs hors « déjà installé », plus
 *    les non tentés après un arrêt). Lu par le récapitulatif, par « Suivant » de l'écran 2
 *    (OnboardingDialog : un arrêt en route ne fait pas avancer) et par l'écran 2 (lot L2).
 *  - `addonsInstalledInMemory` : add-ons installés et à jour d'après la liste DÉJÀ en mémoire
 *    (useAddons.addons, comme les ✓ de l'écran 4) ; aucune sonde.
 *  - `titleBackTabTarget` : Maj+Tab depuis le titre focalisable de l'écran (tabIndex -1, hors de
 *    la liste des focalisables de la modale, qui le laisserait sortir du cadre) → dernier
 *    focalisable du cadre. Correctif local : Modal.tsx n'est pas modifié.
 *  - `returnFocusHome` : à la fermeture, si le focus est retombé sur <body> (l'élément qui avait
 *    ouvert l'assistant a disparu : carte « Nouveau en 2.0 », Paramètres, Nouveautés, Market,
 *    premier lancement), le rend au bouton « Outils de recherche » de l'accueil
 *    (`HOME_TOOLS_SELECTOR`, HomeScreen.tsx).
 *  - `WHATS_NEW_LINE_KEYS` : les 5 lignes de « Nouveautés 2.0 », lues par WhatsNewDialog (lot F) :
 *    à garder ici (un .tsx qui exporte autre chose qu'un composant gêne le rechargement à chaud).
 */
import { t, tn, type MessageKey } from '@/i18n'
import { focusEnds } from '@/components/common/Modal'
import { addonById } from '@shared/addonCatalog'
import type { AddonId, AddonInfo } from '@shared/addons/types'
import type { PackId } from '@shared/modulePacks'
import { ONBOARDING_STEPS, type OnboardingStep, type PacksApplyResult } from '@/store/onboarding'
import type { EnvRecap } from './onboardingEnv'
import type { AddonsRecap } from './onboardingAddons'

export type { OnboardingStep }

/** Écrans en « 100 % local » : ni Python ni add-ons (D26). */
const LOCAL_STEPS: readonly OnboardingStep[] = Object.freeze(['welcome', 'packs', 'done'] as const)

/** Écrans affichés, dans l'ordre. */
export function onboardingSteps(opts: { local: boolean }): readonly OnboardingStep[] {
  return opts.local ? LOCAL_STEPS : ONBOARDING_STEPS
}

/** L'écran à afficher pour `step` dans `steps` (voir l'en-tête). */
export function visibleStep(step: OnboardingStep, steps: readonly OnboardingStep[]): OnboardingStep {
  if (steps.includes(step)) return step
  const from = ONBOARDING_STEPS.indexOf(step)
  return steps.find((s) => ONBOARDING_STEPS.indexOf(s) > from) ?? steps[steps.length - 1] ?? 'done'
}

/** Écran suivant (null après le dernier). */
export function nextStep(step: OnboardingStep, steps: readonly OnboardingStep[]): OnboardingStep | null {
  const at = steps.indexOf(visibleStep(step, steps))
  return at >= 0 && at < steps.length - 1 ? steps[at + 1] : null
}

/** Écran précédent (null avant le premier). */
export function prevStep(step: OnboardingStep, steps: readonly OnboardingStep[]): OnboardingStep | null {
  const at = steps.indexOf(visibleStep(step, steps))
  return at > 0 ? steps[at - 1] : null
}

/** Position de l'écran : `index` à partir de 1, `total` = nombre d'écrans affichés. */
export function stepPosition(step: OnboardingStep, steps: readonly OnboardingStep[]): { index: number; total: number } {
  return { index: steps.indexOf(visibleStep(step, steps)) + 1, total: steps.length }
}

/** Titre de chaque écran (h2 de la modale, annonce). */
export const STEP_TITLE_KEYS: Readonly<Record<OnboardingStep, MessageKey>> = Object.freeze({
  welcome: 'onboarding.welcome.title',
  packs: 'onboarding.packs.title',
  env: 'onboarding.env.title',
  addons: 'onboarding.addons.title',
  done: 'onboarding.done.title'
})

/** « Étape x sur n » (ligne au-dessus du titre). */
export function stepCounter(step: OnboardingStep, steps: readonly OnboardingStep[]): string {
  return t('onboarding.stepOf', stepPosition(step, steps))
}

/** Texte annoncé (aria-live) à l'arrivée sur un écran. */
export function stepAnnouncement(step: OnboardingStep, steps: readonly OnboardingStep[]): string {
  const { index, total } = stepPosition(step, steps)
  return t('onboarding.stepAnnounce', { index, total, title: t(STEP_TITLE_KEYS[visibleStep(step, steps)]) })
}

// ——— Pied de fenêtre ———

/** Action du bouton principal : Commencer, Suivant, Passer (écran 3), Terminer. */
export type PrimaryAction = 'start' | 'next' | 'skip' | 'finish'

/** Ce que regarde le pied de fenêtre (pris dans les stores par OnboardingDialog). */
export interface FooterInput {
  readonly step: OnboardingStep
  readonly steps: readonly OnboardingStep[]
  /** Écran 2 : « Suivant » utilisable (packsCanContinue, onboardingPacks.ts). */
  readonly packsReady: boolean
  /** Écran 2 : application des choix en cours. */
  readonly applying: boolean
  /** Écran 3 : bouton principal (envStepPrimary, onboardingEnv.ts). */
  readonly envPrimary: 'next' | 'skip'
}

export interface FooterPrimary {
  readonly action: PrimaryAction
  readonly labelKey: MessageKey
  readonly disabled: boolean
  /** Opération en cours (aria-busy) : l'application des choix de l'écran 2. */
  readonly busy: boolean
}

/** Boutons du pied, de gauche à droite : Plus tard ou Ouvrir le Market, Précédent, principal. */
export interface FooterPlan {
  /** « Plus tard » : ferme sans rien annuler (écrans 1 à 4). */
  readonly later: boolean
  /** « Précédent » (écrans 2 à 4). */
  readonly back: boolean
  /** « Ouvrir le Market » (écran 5). */
  readonly openMarket: boolean
  readonly primary: FooterPrimary
}

function primary(action: PrimaryAction, labelKey: MessageKey, disabled = false, busy = false): FooterPrimary {
  return { action, labelKey, disabled, busy }
}

/** Boutons du pied pour l'écran affiché (voir l'en-tête). */
export function footerPlan(input: FooterInput): FooterPlan {
  const step = visibleStep(input.step, input.steps)
  const back = prevStep(step, input.steps) !== null
  switch (step) {
    case 'welcome':
      return { later: true, back: false, openMarket: false, primary: primary('start', 'tutorial.start') }
    case 'packs':
      return {
        later: true,
        back,
        openMarket: false,
        primary: primary('next', 'tutorial.next', !input.packsReady, input.applying)
      }
    case 'env':
      return {
        later: true,
        back,
        openMarket: false,
        primary: input.envPrimary === 'skip' ? primary('skip', 'onboarding.skip') : primary('next', 'tutorial.next')
      }
    case 'addons':
      // La file des add-ons peut tourner : « Suivant » reste possible, elle continue.
      return { later: true, back, openMarket: false, primary: primary('next', 'tutorial.next') }
    case 'done':
      return { later: false, back: false, openMarket: true, primary: primary('finish', 'tutorial.finish') }
  }
}

// ——— Écran 5 : récapitulatif ———

/** Ligne du récapitulatif. */
export type DoneLineId = 'packs' | 'modules' | 'failed' | 'python' | 'tools' | 'toolsNotInstalled'

export interface DoneLine {
  readonly id: DoneLineId
  readonly text: string
}

/** Ce que résume l'écran 5 : tout est déjà en mémoire, rien n'est relu ni sondé. */
export interface DoneRecapInput {
  /** Mode « 100 % local » : ni ligne Python ni ligne des outils (texte `onboarding.done.local`). */
  readonly local: boolean
  /** Bilan de l'écran 2 (useOnboarding.lastApply) ; null : aucune ligne packs ni modules. */
  readonly lastApply: PacksApplyResult | null
  /** Moteur Python, tel que l'écran 3 l'a laissé (envRecap ; 'unchecked' s'il n'a pas été lu). */
  readonly env: EnvRecap
  /** File des add-ons de l'écran 4 (addonsRecap). */
  readonly addons: AddonsRecap
  /**
   * Add-ons installés et à jour d'après la liste déjà en mémoire (addonsInstalledInMemory) :
   * cités avec ceux de la file (réouverture de l'assistant, outils installés depuis le Market).
   * Absent : aucun.
   */
  readonly installedAddons?: readonly AddonId[]
}

/**
 * Modules que l'application de l'écran 2 n'a pas obtenus : copies en échec (hors
 * 'already-installed', qui n'empêche rien) et copies jamais tentées après un arrêt (`stopped` :
 * Market occupé dans une autre fenêtre, verrou, erreur disque…).
 */
export function packsMissed(apply: PacksApplyResult): number {
  return apply.failed.filter((entry) => entry.error !== 'already-installed').length + apply.notAttempted.length
}

/** Add-ons installés et à jour d'après la liste du main déjà en mémoire (sans sonde), sans doublon. */
export function addonsInstalledInMemory(
  infos: readonly Pick<AddonInfo, 'id' | 'state' | 'installing'>[]
): AddonId[] {
  const out: AddonId[] = []
  for (const info of infos) {
    if (info.state !== 'installed' || info.installing || addonById(info.id) === null) continue
    if (!out.includes(info.id)) out.push(info.id)
  }
  return out
}

/** Noms traduits des packs, séparés par des virgules ; « Aucun » si la liste est vide. */
export function packNames(ids: readonly PackId[]): string {
  return ids.length > 0 ? ids.map((id) => t(`packs.name.${id}` as MessageKey)).join(', ') : t('common.none')
}

/** Nom affiché d'un add-on (catalogue), ou son identifiant. */
export function addonName(id: AddonId): string {
  return addonById(id)?.name ?? id
}

/**
 * État du moteur Python en toutes lettres ; null en local (le texte du mode le dit). Clé propre à
 * l'assistant pour « prêt » (accord de « Silnik » en polonais) ; une préparation en cours n'est
 * pas « à préparer » ; le moteur absent de l'installation ne renvoie pas vers l'onglet
 * Environnement, qui n'y peut rien (comme envStepShowsLater).
 */
function pythonState(env: EnvRecap): string | null {
  const tab = t('modules.tab.env')
  switch (env) {
    case 'ready':
      return t('onboarding.done.pythonReady')
    case 'preparing':
      return t('onboarding.done.pythonPreparing', { tab })
    case 'todo':
      return t('onboarding.done.pythonTodo', { tab })
    case 'missing':
      return t('onboarding.done.pythonMissing')
    case 'unchecked':
      return t('onboarding.done.pythonUnchecked', { tab })
    case 'local':
      return null
  }
}

/** Lignes du récapitulatif de l'écran 5, dans l'ordre. */
export function doneRecapLines(input: DoneRecapInput): DoneLine[] {
  const lines: DoneLine[] = []
  const apply = input.lastApply !== null && input.lastApply.error === null ? input.lastApply : null
  if (apply !== null) {
    lines.push({ id: 'packs', text: t('onboarding.done.packs', { list: packNames(apply.packs) }) })
    const added = apply.installed.length
    const enabled = apply.enabled.length
    const disabled = apply.disabled.length
    // Un arrêt en route laisse des modules non tentés : ils comptent avec les échecs, et
    // « Rien ne change » n'est jamais dit tant qu'il en manque.
    const missed = packsMissed(apply)
    lines.push({
      id: 'modules',
      text:
        added + enabled + disabled === 0 && missed === 0
          ? t('onboarding.packs.noChange')
          : t('onboarding.done.modules', { added, enabled, disabled })
    })
    if (missed > 0) lines.push({ id: 'failed', text: tn('onboarding.packs.failed', missed) })
  }
  if (input.local) return lines
  const state = pythonState(input.env)
  if (state !== null) lines.push({ id: 'python', text: t('onboarding.done.python', { state }) })
  // Installés par la file, puis ceux que la liste en mémoire connaît déjà (✓ de l'écran 4).
  const toolIds: AddonId[] = [...input.addons.installed]
  for (const id of input.installedAddons ?? []) if (!toolIds.includes(id)) toolIds.push(id)
  const tools = toolIds.map(addonName)
  // File encore en cours (« Suivant » est resté possible) : la ligne se met à jour à chaque fin.
  if (input.addons.running) tools.push(t('modules.addons.installing'))
  lines.push({ id: 'tools', text: t('onboarding.done.tools', { list: tools.length > 0 ? tools.join(', ') : t('common.none') }) })
  // Échecs et refus de la file (pas les « pas tentés ») ; un outil installé depuis n'y est plus.
  const notInstalled = [...input.addons.failed, ...input.addons.declined].filter((id) => !toolIds.includes(id))
  if (notInstalled.length > 0) {
    lines.push({
      id: 'toolsNotInstalled',
      text: t('onboarding.done.toolsNotInstalled', {
        list: notInstalled.map(addonName).join(', '),
        tab: t('modules.market.tab.catalogue')
      })
    })
  }
  return lines
}

/** Clé du rappel OPSEC de l'écran 5 : variante quand l'utilisateur l'a masqué. */
export function opsecReminderKey(hidden: boolean): MessageKey {
  return hidden ? 'onboarding.done.opsecHidden' : 'onboarding.done.opsec'
}

/** Rappel OPSEC de l'écran 5 (jamais affiché en « 100 % local »). */
export function opsecReminder(hidden: boolean): string {
  return t(opsecReminderKey(hidden), { settings: t('settings.title'), network: t('settings.tabNetwork') })
}

/** Astuce de l'écran 5 : clic droit sur une entité › Modules. */
export function doneTip(): string {
  return t('onboarding.done.tip', { modules: t('modules.menu.title') })
}

// ——— Clavier et focus ———

/** Touche pressée (champs lus d'un événement clavier de React). */
export interface TabKey {
  readonly key: string
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

/**
 * Maj+Tab sur le titre de l'écran (B1) : le dernier focalisable visible du cadre, null sinon.
 * La modale ne reboucle que depuis son premier focalisable ou depuis le cadre ; le titre,
 * tabIndex -1, n'est ni l'un ni l'autre : sans ce relais, le focus passerait derrière le voile
 * (accueil). Tab seul va au bouton ✕, déjà dans le cadre : rien à faire.
 */
export function titleBackTabTarget(key: TabKey, frame: HTMLElement | null): HTMLElement | null {
  if (key.key !== 'Tab' || !key.shiftKey || key.altKey || key.ctrlKey || key.metaKey || frame === null) return null
  return focusEnds(frame)?.last ?? null
}

/** Bouton « Outils de recherche » de l'accueil (attribut posé par HomeScreen.tsx). */
export const HOME_TOOLS_SELECTOR = '[data-ob="home-tools"]'

/** Ce que lit returnFocusHome (le `document`, ou une doublure dans les tests). */
export interface FocusDocument {
  readonly activeElement: Element | null
  readonly body: Element | null
  querySelector(selector: string): Element | null
}

/**
 * Après la fermeture de l'assistant (OUV-3, B8) : si le focus est retombé sur <body> (ou nulle
 * part), le bouton « Outils de recherche » de l'accueil le reprend, sans défilement. Rend
 * l'élément focalisé, ou null : focus déjà ailleurs (élément d'ouverture retrouvé par la
 * modale, Market ou Nouveautés ouverts à la place), ou pas d'accueil (tableau ouvert).
 */
export function returnFocusHome(doc: FocusDocument): HTMLElement | null {
  if (doc.activeElement !== null && doc.activeElement !== doc.body) return null
  const target = doc.querySelector(HOME_TOOLS_SELECTOR) as HTMLElement | null
  if (target === null || typeof target.focus !== 'function') return null
  target.focus({ preventScroll: true })
  return target
}

/** Les 5 lignes de la fenêtre « Nouveautés 2.0 », dans l'ordre (aucun nombre dans les textes). */
export const WHATS_NEW_LINE_KEYS: readonly MessageKey[] = Object.freeze([
  'onboarding.whatsNew.line1',
  'onboarding.whatsNew.line2',
  'onboarding.whatsNew.line3',
  'onboarding.whatsNew.line4',
  'onboarding.whatsNew.line5'
] as const)
