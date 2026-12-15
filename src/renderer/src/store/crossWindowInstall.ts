/**
 * v2.0 — branche la cohérence entre fenêtres (store/crossWindow) sur les stores réels.
 * Appelé une fois au démarrage du renderer (main.tsx), avant le premier rendu.
 */
import { useSettings } from './settings'
import { useBoards } from './boards'
import { useShortcuts } from './shortcuts'
import { useTutorial } from './tutorial'
import { useOnboarding } from './onboarding'
import { useModules } from './modules'
import { useAddons } from './addons'
import { useMarket } from './market'
import {
  attachStorageSync,
  browserStorageSyncEnv,
  handleSharedChanged,
  type PersistedStore
} from './crossWindow'

let installed = false

export function installCrossWindowSync(): void {
  if (installed) return
  installed = true

  // Réglages, registre des tableaux, raccourcis, tutoriel, assistant des outils de
  // recherche (T-0017 : version vue, outils choisis, premier lancement en attente) : relus
  // dès qu'une autre fenêtre les enregistre — jamais écrasés par une copie périmée. Pour
  // l'assistant, seuls ces trois champs voyagent : une fenêtre n'ouvre jamais l'assistant
  // ni les Nouveautés d'une autre.
  const env = browserStorageSyncEnv()
  if (env) {
    attachStorageSync(
      [useSettings, useBoards, useShortcuts, useTutorial, useOnboarding] as unknown as PersistedStore[],
      env
    )
  }

  // États tenus par le processus principal (environnement Python, modules, add-ons)
  // changés depuis une autre fenêtre.
  const api = typeof window !== 'undefined' ? window.cosint : undefined
  if (api && typeof api.onSharedChanged === 'function') {
    api.onSharedChanged((scope) =>
      handleSharedChanged(scope, {
        modules: useModules.getState(),
        addons: useAddons.getState(),
        market: useMarket.getState()
      })
    )
  }
}
