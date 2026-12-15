/**
 * v2.0 — la langue de l'interface, transmise au processus principal.
 *
 * Le menu natif et le journal de préparation de Python sont écrits par le processus
 * principal, qui ne lit pas l'i18n du renderer : il lui faut la langue choisie. Elle
 * vit dans `useSettings().language`, enregistrée dans localStorage et donc COMMUNE à
 * toutes les fenêtres ; une autre fenêtre qui la change fait relire le store ici
 * (store/crossWindow.ts), et l'abonnement ci-dessous voit aussi ce changement.
 *
 * Un abonnement au store plutôt qu'un composant React : aucun rendu nécessaire, testable
 * sous Node, et il continue de marcher si React affiche l'écran de repli d'un plantage.
 * Le processus principal revalide la valeur (seules 'fr', 'en', 'pl' passent) et ne
 * reconstruit le menu que si la langue change vraiment.
 */
import type { Locale } from '@/i18n'
import { useSettings } from './settings'

/** Ce qu'il faut d'un store zustand : l'état courant et l'abonnement à ses changements. */
export interface LanguageStore {
  getState(): { language: Locale }
  subscribe(listener: () => void): () => void
}

/** Envoi vers le processus principal (le pont preload `setAppLocale`, ou un faux de test). */
export type SendLocale = (lang: Locale) => unknown

/**
 * Envoie tout de suite la langue courante, puis la renvoie SEULEMENT quand elle change
 * (un autre réglage modifié ne renvoie rien). Un envoi qui lève, ou dont la promesse est
 * rejetée, est avalé : le menu natif garde alors sa langue, jamais l'interface n'échoue.
 * Rend la fonction qui retire l'abonnement.
 */
export function attachMainLocaleSync(store: LanguageStore, send: SendLocale): () => void {
  let active = true
  let last: Locale | undefined

  const push = (lang: Locale): void => {
    last = lang
    try {
      void Promise.resolve(send(lang)).catch(() => undefined)
    } catch {
      // pont absent ou refus synchrone : le menu garde sa langue actuelle
    }
  }

  push(store.getState().language)
  const unsubscribe = store.subscribe(() => {
    if (!active) return
    const lang = store.getState().language
    if (lang !== last) push(lang)
  })

  return () => {
    active = false
    unsubscribe()
  }
}

let installed = false

/**
 * Branche le store des réglages sur le pont `window.cosint.setAppLocale`. Appelée une
 * fois au démarrage (main.tsx). Ne fait rien sans fenêtre, sans pont ou sans la méthode
 * (tests, pont partiel) — vérifié comme pour `installCrossWindowSync`.
 */
export function installMainLocaleSync(): void {
  if (installed) return
  const api = typeof window !== 'undefined' ? window.cosint : undefined
  if (!api || typeof api.setAppLocale !== 'function') return
  installed = true
  attachMainLocaleSync(useSettings, (lang) => api.setAppLocale(lang))
}
