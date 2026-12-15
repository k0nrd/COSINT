/**
 * v2.0 — rappel « adresse IP / VPN » (OPSEC) : la demande de confirmation EN COURS dans
 * cette fenêtre. État d'UI local (jamais synchronisé) ; ce qui doit tenir entre les
 * fenêtres — la dernière acceptation (12 heures) et « Ne plus afficher » — vit dans les
 * réglages persistés (store/settings), relus par les autres fenêtres (store/crossWindow).
 *
 * Aucune variable « déjà demandé pendant cette session » : la seule mémoire est le
 * réglage partagé. Un second appel pendant que le dialogue est ouvert rend la MÊME
 * promesse : deux lancements rapprochés n'empilent jamais deux dialogues.
 */
import { create } from 'zustand'
import {
  opsecContext,
  runNeedsOpsecNotice,
  shouldAskOpsec,
  type OpsecAddon,
  type OpsecContext,
  type OpsecModule
} from '@shared/opsecNotice'
import { useSettings } from '@/store/settings'

export interface OpsecNoticePending {
  /** Ce qui va partir (affiché en tête du dialogue). */
  context: OpsecContext
  /** Promesse rendue à tous les demandeurs de ce dialogue. */
  promise: Promise<boolean>
  resolve: (ok: boolean) => void
}

interface OpsecNoticeState {
  /** Demande affichée ; null = aucun dialogue. */
  pending: OpsecNoticePending | null
  /** Ouvre le dialogue (ou rejoint celui qui est ouvert). true = lancer, false = annulé. */
  request: (context: OpsecContext) => Promise<boolean>
  /**
   * Réponse de l'utilisateur. Accepté : l'instant est enregistré dans les réglages
   * (silence de 12 heures pour toutes les fenêtres) et, si la case est cochée, la version
   * du texte masquée. Refusé : rien n'est écrit, même case cochée.
   */
  answer: (ok: boolean, dontShow: boolean, now?: number) => void
}

export const useOpsecNotice = create<OpsecNoticeState>((set, get) => ({
  pending: null,
  request: (context) => {
    const current = get().pending
    if (current) return current.promise
    let resolve: (ok: boolean) => void = () => undefined
    const promise = new Promise<boolean>((done) => {
      resolve = done
    })
    set({ pending: { context, promise, resolve } })
    return promise
  },
  answer: (ok, dontShow, now = Date.now()) => {
    const current = get().pending
    if (!current) return
    // Fermer AVANT de résoudre : un lancement fait dans la suite de la promesse relit
    // des réglages à jour et ne retrouve pas ce dialogue ouvert.
    set({ pending: null })
    try {
      if (ok === true) {
        // UNE seule écriture : les deux champs partent ensemble vers les autres fenêtres.
        useSettings.getState().acknowledgeOpsecNotice(now, dontShow === true)
      }
    } catch {
      // Stockage plein ou illisible : l'état en mémoire est déjà à jour (persist écrit
      // APRÈS le changement d'état). La réponse de l'utilisateur ne doit pas se perdre.
    } finally {
      // Toujours résoudre : sans cela la recherche en attente resterait suspendue sans
      // message, le dialogue étant déjà fermé.
      current.resolve(ok === true)
    }
  }
}))

/** Demande la confirmation ; rend la promesse du dialogue déjà ouvert s'il y en a un. */
export function requestOpsecNotice(context: OpsecContext): Promise<boolean> {
  return useOpsecNotice.getState().request(context)
}

/**
 * Faut-il confirmer AVANT de mettre cette recherche en file ? Lit les réglages au moment
 * de l'appel (ils peuvent avoir été changés par une autre fenêtre). Rend le contexte à
 * afficher, ou null s'il n'y a rien à demander (rien ne quitte le poste, mode 100 % local,
 * rappel masqué, ou accepté il y a moins de 12 heures).
 */
export function opsecNoticeDue(
  modules: readonly OpsecModule[],
  addon?: OpsecAddon | null,
  now: number = Date.now()
): OpsecContext | null {
  const settings = useSettings.getState()
  const ask = shouldAskOpsec({
    needed: runNeedsOpsecNotice(modules, addon),
    hiddenVersion: settings.opsecNoticeHiddenVersion,
    ackAt: settings.opsecNoticeAckAt,
    now,
    networkLocal: settings.networkMode === 'local'
  })
  return ask ? opsecContext(modules, addon) : null
}
