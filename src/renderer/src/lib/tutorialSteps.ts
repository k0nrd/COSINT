/**
 * §1 v1.8.8 — étapes du parcours guidé.
 *
 * Chaque étape désigne :
 *  - `anchor` : la valeur de l'attribut `data-tut` de l'élément à mettre en
 *    évidence dans l'interface RÉELLE. Absent (ou introuvable à l'écran) → le
 *    coach se pose simplement en bas de la fenêtre, sans repère ;
 *  - `scope`  : l'écran où l'étape a du sens. Si l'utilisateur n'y est pas, le
 *    coach l'invite à y revenir plutôt que de désigner un élément inexistant ;
 *  - `advanceOnBoard` : l'étape passe SEULE à la suivante dès qu'un tableau
 *    s'ouvre (l'écran d'accueil disparaît : commenter un bouton parti serait
 *    absurde).
 *
 * Le contenu reste volontairement centré sur l'ESSENTIEL du métier (poser,
 * relier, sourcer, dater, partager, exporter) — pas sur la personnalisation.
 */
import type { MessageKey } from '@/i18n'

/** Écran auquel une étape se rapporte. */
export type TutorialScope = 'home' | 'board'

export interface TutorialStep {
  /** Identifiant lisible (journal, tests). */
  id: string
  scope: TutorialScope
  /** Valeur de `data-tut` de l'élément désigné, si l'étape en désigne un. */
  anchor?: string
  titleKey: MessageKey
  textKey: MessageKey
  /** Passe automatiquement à l'étape suivante dès qu'un tableau est ouvert. */
  advanceOnBoard?: boolean
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'welcome',
    scope: 'home',
    titleKey: 'tutorial.welcome.title',
    textKey: 'tutorial.welcome.text'
  },
  {
    id: 'create',
    scope: 'home',
    anchor: 'home-create',
    titleKey: 'tutorial.create.title',
    textKey: 'tutorial.create.text',
    advanceOnBoard: true
  },
  {
    id: 'canvas',
    scope: 'board',
    anchor: 'board-canvas',
    titleKey: 'tutorial.canvas.title',
    textKey: 'tutorial.canvas.text'
  },
  {
    id: 'entity',
    scope: 'board',
    anchor: 'add-entity',
    titleKey: 'tutorial.entity.title',
    textKey: 'tutorial.entity.text'
  },
  {
    id: 'details',
    scope: 'board',
    anchor: 'side-panel',
    titleKey: 'tutorial.details.title',
    textKey: 'tutorial.details.text'
  },
  {
    id: 'status',
    scope: 'board',
    anchor: 'side-panel',
    titleKey: 'tutorial.status.title',
    textKey: 'tutorial.status.text'
  },
  {
    id: 'link',
    scope: 'board',
    anchor: 'board-canvas',
    titleKey: 'tutorial.link.title',
    textKey: 'tutorial.link.text'
  },
  {
    id: 'source',
    scope: 'board',
    anchor: 'add-source',
    titleKey: 'tutorial.source.title',
    textKey: 'tutorial.source.text'
  },
  {
    id: 'timeline',
    scope: 'board',
    anchor: 'timeline',
    titleKey: 'tutorial.timeline.title',
    textKey: 'tutorial.timeline.text'
  },
  {
    id: 'search',
    scope: 'board',
    anchor: 'search',
    titleKey: 'tutorial.search.title',
    textKey: 'tutorial.search.text'
  },
  {
    // v2.0 : bouton « Ranger » (réservé aux éditeurs ; absent → coach sans repère).
    id: 'arrange',
    scope: 'board',
    anchor: 'auto-arrange',
    titleKey: 'tutorial.arrange.title',
    textKey: 'tutorial.arrange.text'
  },
  {
    // v2.0 : chemin du menu natif traduit et badges « Confirmé » / « À vérifier ».
    id: 'modules',
    scope: 'board',
    anchor: 'modules',
    titleKey: 'tutorial.modules.title',
    textKey: 'tutorial.modules.text2'
  },
  {
    // v2.0 : une recherche en ligne sort du poste (sites tiers, adresse IP, VPN, mode
    // « 100 % local ») — tout ne tient pas dans la fiche de l'étape « modules ».
    id: 'lookup-privacy',
    scope: 'board',
    anchor: 'modules',
    titleKey: 'tutorial.lookupPrivacy.title',
    textKey: 'tutorial.lookupPrivacy.text'
  },
  {
    id: 'share',
    scope: 'board',
    anchor: 'share',
    // T-0025 : l'ancien texte disait « jamais par un serveur », faux avec un serveur TURN saisi.
    titleKey: 'tutorial.share.title',
    textKey: 'tutorial.share.text2'
  },
  {
    id: 'roles',
    scope: 'board',
    anchor: 'share',
    titleKey: 'tutorial.roles.title',
    textKey: 'tutorial.roles.text'
  },
  {
    // v2.0 : l'ancien texte promettait que rien ne sortait des postes ; le nouveau nomme
    // l'exception (recherche en ligne → sites tiers, depuis l'adresse IP).
    id: 'privacy',
    scope: 'board',
    anchor: 'connection',
    titleKey: 'tutorial.privacy.title',
    textKey: 'tutorial.privacy.text3'
  },
  {
    id: 'storage',
    scope: 'board',
    // T-0025 : l'ancien texte disait « personne d'autre ne l'a », faux sur un tableau partagé.
    titleKey: 'tutorial.storage.title',
    textKey: 'tutorial.storage.text2'
  },
  {
    id: 'export',
    scope: 'board',
    anchor: 'export',
    titleKey: 'tutorial.export.title',
    textKey: 'tutorial.export.text'
  },
  {
    id: 'end',
    scope: 'board',
    titleKey: 'tutorial.end.title',
    textKey: 'tutorial.end.text'
  }
] as const
