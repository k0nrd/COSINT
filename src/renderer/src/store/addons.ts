/**
 * v2.0 — état d'exécution (NON persisté) des add-ons : liste du catalogue avec l'état
 * vu par le main (installé, consentement, taille, problème), journal d'installation
 * en direct, actions installer / désinstaller / consentement.
 *
 * Le Market (fiches et détails des add-ons) et le menu « Modules ▸ » s'appuient
 * dessus. Les EXÉCUTIONS passent par useModuleRuns (addonsRun / addonsRunImage /
 * addonsRunFile — « Analyser un fichier… », dialogue natif du main — puis
 * onModuleEvent, comme une recherche de module) ; ce store ne les suit pas.
 *
 * Le pont `window.cosint.addons*` peut être absent (aperçu web, ancien preload) :
 * chaque appel est gardé par addonsApi() et échoue proprement.
 */
import { create } from 'zustand'
import type {
  AddonInfo,
  AddonInstallError,
  AddonInstallResult,
  AddonLang,
  AddonUninstallResult
} from '@shared/addons/types'

/** Lignes de journal d'installation conservées par add-on (les plus récentes). */
const INSTALL_LOG_MAX = 300

/** runId des événements de progression d'installation (main : addons.ts). */
export function addonInstallRunId(id: string): string {
  return `addon-install:${id}`
}

type AddonsApi = Pick<
  Window['cosint'],
  | 'addonsList'
  | 'addonsInstall'
  | 'addonsCancelInstall'
  | 'addonsUninstall'
  | 'addonsSetConsent'
  | 'addonsRun'
  | 'addonsRunImage'
  | 'addonsRunFile'
  | 'onModuleEvent'
  | 'modulesCancel'
>

/** Pont des add-ons si le preload l'expose ; null sinon. */
export function addonsApi(): AddonsApi | null {
  if (typeof window === 'undefined' || typeof window.cosint === 'undefined') return null
  const api = window.cosint as Partial<AddonsApi>
  if (
    typeof api.addonsList !== 'function' ||
    typeof api.addonsInstall !== 'function' ||
    typeof api.addonsRun !== 'function' ||
    typeof api.onModuleEvent !== 'function'
  ) {
    return null
  }
  return window.cosint
}

export interface AddonOp {
  installing: boolean
  log: string[]
  /** Dernière erreur d'installation (code) ; null si aucune. */
  error: AddonInstallError | null
  detail: string | null
}

const EMPTY_OP: AddonOp = { installing: false, log: [], error: null, detail: null }

interface AddonsState {
  addons: AddonInfo[]
  loading: boolean
  loaded: boolean
  /** Opérations d'installation par id (journal en direct). */
  ops: Record<string, AddonOp>
  refresh: () => Promise<void>
  ensureLoaded: () => void
  install: (id: string, lang: AddonLang) => Promise<AddonInstallResult | null>
  cancelInstall: (id: string) => void
  uninstall: (id: string, lang: AddonLang) => Promise<AddonUninstallResult | null>
  setConsent: (id: string, accepted: boolean, lang: AddonLang) => Promise<boolean>
  clearError: (id: string) => void
}

function withOp(ops: Record<string, AddonOp>, id: string, patch: Partial<AddonOp>): Record<string, AddonOp> {
  const current = Object.hasOwn(ops, id) ? ops[id] : EMPTY_OP
  return { ...ops, [id]: { ...current, ...patch } }
}

let refreshSeq = 0

export const useAddons = create<AddonsState>((set, get) => ({
  addons: [],
  loading: false,
  loaded: false,
  ops: {},
  refresh: async () => {
    const api = addonsApi()
    if (!api) return
    // Relectures concurrentes (fin d'installation + minuterie du Market) : seule la
    // plus récente est appliquée.
    const seq = ++refreshSeq
    set({ loading: true })
    try {
      const list = await api.addonsList()
      if (seq === refreshSeq) set({ addons: Array.isArray(list) ? list : [], loaded: true })
    } catch {
      if (seq === refreshSeq) set({ loaded: true })
    } finally {
      if (seq === refreshSeq) set({ loading: false })
    }
  },
  ensureLoaded: () => {
    const s = get()
    if (s.loaded || s.loading) return
    void s.refresh()
  },
  install: async (id, lang) => {
    const api = addonsApi()
    if (!api) return null
    const op = Object.hasOwn(get().ops, id) ? get().ops[id] : EMPTY_OP
    if (op.installing) return null
    set((s) => ({ ops: withOp(s.ops, id, { installing: true, log: [], error: null, detail: null }) }))
    const runId = addonInstallRunId(id)
    const unsubscribe = api.onModuleEvent((event) => {
      if (event.runId !== runId || event.type !== 'progress') return
      set((s) => {
        const prev = Object.hasOwn(s.ops, id) ? s.ops[id] : EMPTY_OP
        return { ops: withOp(s.ops, id, { log: [...prev.log, event.line].slice(-INSTALL_LOG_MAX) }) }
      })
    })
    try {
      const result = await api.addonsInstall(id, lang)
      if (!result.ok) {
        set((s) => ({ ops: withOp(s.ops, id, { error: result.error, detail: result.detail ?? null }) }))
      }
      return result
    } catch {
      set((s) => ({ ops: withOp(s.ops, id, { error: 'failed', detail: null }) }))
      return null
    } finally {
      unsubscribe()
      set((s) => ({ ops: withOp(s.ops, id, { installing: false }) }))
      await get().refresh()
    }
  },
  cancelInstall: (id) => {
    void addonsApi()?.addonsCancelInstall(id)
  },
  uninstall: async (id, lang) => {
    const api = addonsApi()
    if (!api) return null
    try {
      return await api.addonsUninstall(id, lang)
    } catch {
      return null
    } finally {
      await get().refresh()
    }
  },
  setConsent: async (id, accepted, lang) => {
    const api = addonsApi()
    if (!api) return false
    try {
      const res = await api.addonsSetConsent(id, accepted, lang)
      return res.consent === true
    } catch {
      return false
    } finally {
      await get().refresh()
    }
  },
  clearError: (id) => set((s) => ({ ops: withOp(s.ops, id, { error: null, detail: null }) }))
}))
