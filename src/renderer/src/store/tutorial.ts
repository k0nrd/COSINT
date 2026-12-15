/**
 * §1 v1.8.8 — parcours guidé (tutoriel).
 *
 * État volontairement minuscule : une étape courante et un drapeau « déjà vu ».
 * SEUL `seen` est persisté — un tutoriel interrompu ne doit PAS se rouvrir tout
 * seul au lancement suivant (on ne relance que sur action explicite), et un
 * tutoriel déjà terminé ne doit plus s'annoncer.
 *
 * Le tutoriel ne simule rien : il commente l'application réelle pendant que
 * l'utilisateur la manipule. Il ne bloque donc aucune interaction (voir
 * TutorialCoach : le repère visuel est en `pointer-events: none`).
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { TUTORIAL_STEPS } from '@/lib/tutorialSteps'

interface TutorialState {
  /** Parcours en cours (le coach est affiché). */
  active: boolean
  /** Index de l'étape courante dans TUTORIAL_STEPS. */
  step: number
  /** Fenêtre de présentation ouverte (proposition de commencer). */
  introOpen: boolean
  /** true dès que le parcours a été terminé OU quitté au moins une fois (persisté). */
  seen: boolean
  openIntro: () => void
  closeIntro: () => void
  start: () => void
  next: () => void
  prev: () => void
  /** Quitte le parcours (bouton « Quitter » ou fin) — marque le tutoriel comme vu. */
  stop: () => void
}

export const useTutorial = create<TutorialState>()(
  persist(
    (set) => ({
      active: false,
      step: 0,
      introOpen: false,
      seen: false,
      openIntro: () => set({ introOpen: true }),
      closeIntro: () => set({ introOpen: false, seen: true }),
      start: () => set({ active: true, step: 0, introOpen: false }),
      next: () =>
        set((state) =>
          state.step >= TUTORIAL_STEPS.length - 1
            ? { active: false, step: 0, seen: true }
            : { step: state.step + 1 }
        ),
      prev: () => set((state) => ({ step: Math.max(0, state.step - 1) })),
      stop: () => set({ active: false, step: 0, introOpen: false, seen: true })
    }),
    {
      name: 'cosint:tutorial',
      // v2.0 (T-0017) : version 2. Le parcours a de nouvelles étapes (Ranger, modules,
      // vie privée des recherches) : pour qui vient de la 1.x, la pastille « Tutoriel » de
      // l'accueil revient. Rien ne s'ouvre seul pour autant.
      version: 2,
      // Rien d'autre que « déjà vu » ne survit à un redémarrage : l'étape en cours
      // et l'état actif sont volontairement éphémères.
      partialize: (state) => ({ seen: state.seen }),
      // Appelé seulement si la version enregistrée est un nombre différent de 2 : une version 1
      // repart à « pas vu » ; une version plus récente (retour en arrière) garde ce qui se lit.
      // Un enregistrement sans numéro n'est pas migré par zustand (la 1.x écrivait toujours
      // version 1).
      migrate: (persisted, version) => ({
        seen:
          version >= 2 &&
          typeof persisted === 'object' &&
          persisted !== null &&
          (persisted as { seen?: unknown }).seen === true
      })
    }
  )
)
