/**
 * v2.0 (résultats regroupés) — fenêtre de la liste : quelle fiche de résultats est
 * ouverte. État d'UI local (jamais synchronisé) ; la fenêtre relit la fiche en direct
 * depuis le tableau (un pair peut la relancer, la renommer ou la supprimer pendant
 * l'affichage).
 */
import { create } from 'zustand'

interface ResultsDialogState {
  /** Fiche de résultats affichée ; null = fenêtre fermée. */
  nodeId: string | null
  open: (nodeId: string) => void
  close: () => void
}

export const useResultsDialog = create<ResultsDialogState>((set) => ({
  nodeId: null,
  open: (nodeId) => set({ nodeId }),
  close: () => set({ nodeId: null })
}))
