/**
 * v2.0 — état d'exécution (NON persisté) des modules OSINT Python : statut de
 * l'environnement, liste des modules découverts, préparation de l'environnement (journal
 * en direct), brouillon et création du formulaire « Créer un module ». L'interface (onglets
 * Catalogue / Créer un module / Environnement) est tenue par store/market.
 *
 * Le pont `window.cosint.modules*` peut être absent (aperçu web, ancienne version du
 * preload) : chaque appel est gardé par `modulesApi()` et échoue proprement.
 * Les préférences persistées (modules désactivés) vivent dans store/settings.
 */
import { create } from 'zustand'
import type {
  ModuleInfo,
  ModuleKind,
  ModulesStatus,
  NewModuleRequest,
  NewModuleResult
} from '@shared/cosintModules'

/**
 * Brouillon du formulaire « Créer un module » : conservé ICI (hors du composant) pour
 * survivre à un changement d'onglet — l'avis « environnement non prêt » envoie
 * justement vers l'onglet Environnement — et à la fermeture du Market. Non persisté.
 */
export interface CreateModuleDraft {
  form: {
    name: string
    slug: string
    kind: ModuleKind
    targets: ModuleKind[]
    urlTemplate: string
    author: string
    contact: string
  }
  /** true si l'utilisateur a modifié le slug lui-même (il ne suit plus le nom). */
  slugEdited: boolean
  /** Valeur d'exemple de l'aperçu. */
  example: string
}

/** Module qui vient d'être créé : encart de réussite du formulaire. */
export interface CreatedModule {
  slug: string
  /** Chemin affiché de module.py (le slug seul si le dossier des modules est inconnu). */
  path: string
}

/**
 * Brouillon après une création réussie : nom, identifiant et URL sont vidés (le module
 * existe, les garder afficherait « identifiant déjà utilisé ») ; type, cibles, auteur,
 * contact et exemple restent, pour enchaîner sur un module voisin.
 */
export function draftAfterCreate(draft: CreateModuleDraft): CreateModuleDraft {
  return {
    form: { ...draft.form, name: '', slug: '', urlTemplate: 'https://' },
    slugEdited: false,
    example: draft.example
  }
}

/** Chemin affiché du module.py d'un module personnel tout juste créé. */
export function createdModulePath(userModulesDir: string | null | undefined, slug: string): string {
  const base = userModulesDir ?? ''
  if (base === '') return slug
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base}${sep}${slug}${sep}module.py`
}

/** Lignes de journal de préparation conservées (les plus récentes). */
const SETUP_LOG_MAX = 200

type ModulesApi = Pick<
  Window['cosint'],
  | 'modulesStatus'
  | 'modulesSetup'
  | 'modulesPickPython'
  | 'modulesList'
  | 'modulesLookup'
  | 'modulesCancel'
  | 'onModuleEvent'
  | 'modulesCreate'
  | 'modulesLint'
  | 'modulesOpenFolder'
  | 'modulesSetNetworkAllowed'
>

/** Pont des modules si le preload l'expose entièrement ; null sinon. */
export function modulesApi(): ModulesApi | null {
  if (typeof window === 'undefined' || typeof window.cosint === 'undefined') return null
  const api = window.cosint as Partial<ModulesApi>
  if (
    typeof api.modulesStatus !== 'function' ||
    typeof api.modulesList !== 'function' ||
    typeof api.modulesLookup !== 'function' ||
    typeof api.onModuleEvent !== 'function'
  ) {
    return null
  }
  return window.cosint
}

interface ModulesState {
  status: ModulesStatus | null
  modules: ModuleInfo[]
  /** true pendant un chargement (statut + liste). */
  loading: boolean
  /** true dès qu'un premier chargement a abouti (statut connu). */
  loaded: boolean
  setupRunning: boolean
  setupLog: string[]
  /** Saisie en cours de l'onglet « Créer un module » (null = formulaire vierge). */
  createDraft: CreateModuleDraft | null
  setCreateDraft: (draft: CreateModuleDraft | null) => void
  /**
   * Création en cours. Tenue ICI et non dans le formulaire : changer d'onglet pendant
   * l'appel (le formulaire est démonté) ne doit ni perdre le résultat ni rouvrir le bouton.
   */
  createSubmitting: boolean
  /** Dernier module créé (encart de réussite) ; effacé à la fermeture du Market. */
  createResult: CreatedModule | null
  /** Dernier échec de création ; effacé à la saisie suivante et à la fermeture du Market. */
  createError: string | null
  /**
   * Crée un module personnel. Une seule création à la fois (null si une autre est en
   * cours ou sans pont). Réussite : encart posé, brouillon vidé (draftAfterCreate), liste
   * du moteur relue de force — que le formulaire soit encore affiché ou non.
   */
  submitCreate: (request: NewModuleRequest) => Promise<NewModuleResult | null>
  clearCreateError: () => void
  /** Efface l'encart de réussite et l'échec (fermeture du Market). */
  clearCreateOutcome: () => void
  /** Relit le statut puis la liste (liste forcée côté main si `force`). */
  refresh: (force?: boolean) => Promise<void>
  /** Charge une première fois (sans effet si déjà chargé ou en cours). */
  ensureLoaded: () => void
  /** Statut seul (après un changement de mode réseau, un choix de Python…). */
  refreshStatus: () => Promise<void>
  setStatus: (status: ModulesStatus) => void
  /** Prépare l'environnement géré ; le journal arrive par onModuleEvent (runId 'setup'). */
  runSetup: () => Promise<ModulesStatus | null>
  cancelSetup: () => void
}

export const useModules = create<ModulesState>((set, get) => ({
  status: null,
  modules: [],
  loading: false,
  loaded: false,
  setupRunning: false,
  setupLog: [],
  createDraft: null,
  setCreateDraft: (draft) => set({ createDraft: draft }),
  createSubmitting: false,
  createResult: null,
  createError: null,
  submitCreate: async (request) => {
    const api = modulesApi()
    if (!api || typeof api.modulesCreate !== 'function' || get().createSubmitting) return null
    set({ createSubmitting: true, createError: null })
    let result: NewModuleResult
    try {
      const raw = await api.modulesCreate(request)
      result =
        raw && raw.ok === true && typeof raw.slug === 'string'
          ? raw
          : { ok: false, error: raw && raw.ok === false && typeof raw.error === 'string' ? raw.error : 'failed' }
    } catch (error) {
      result = { ok: false, error: String(error) }
    }
    try {
      if (result.ok) {
        const draft = get().createDraft
        set({
          createResult: { slug: result.slug, path: createdModulePath(get().status?.userModulesDir, result.slug) },
          // Écrit directement : le formulaire, s'il a été démonté entre-temps, ne le fera pas.
          createDraft: draft === null ? null : draftAfterCreate(draft)
        })
        await get().refresh(true)
      } else {
        set({ createError: result.error })
      }
    } finally {
      set({ createSubmitting: false })
    }
    return result
  },
  clearCreateError: () => set({ createError: null }),
  clearCreateOutcome: () => set({ createResult: null, createError: null }),
  refresh: async (force = false) => {
    const api = modulesApi()
    if (!api) return
    set({ loading: true })
    try {
      const status = await api.modulesStatus()
      set({ status })
      // La liste exige un Python prêt côté main ; sinon elle reste vide.
      const modules = await api.modulesList(force)
      set({ modules: Array.isArray(modules) ? modules : [], loaded: true })
    } catch {
      set({ loaded: true })
    } finally {
      set({ loading: false })
    }
  },
  ensureLoaded: () => {
    const state = get()
    if (state.loaded || state.loading) return
    void state.refresh(false)
  },
  refreshStatus: async () => {
    const api = modulesApi()
    if (!api) return
    try {
      const status = await api.modulesStatus()
      const previous = get().status
      set({ status })
      // L'environnement vient de devenir prêt : la liste peut enfin être lue.
      if (status.envReady && (!previous || !previous.envReady)) void get().refresh(true)
    } catch {
      // statut inchangé
    }
  },
  setStatus: (status) => set({ status }),
  runSetup: async () => {
    const api = modulesApi()
    if (!api || get().setupRunning) return null
    set({ setupRunning: true, setupLog: [] })
    const unsubscribe = api.onModuleEvent((event) => {
      if (event.runId !== 'setup' || event.type !== 'progress') return
      set((state) => ({ setupLog: [...state.setupLog, event.line].slice(-SETUP_LOG_MAX) }))
    })
    try {
      const status = await api.modulesSetup()
      set({ status })
      if (status.envReady) await get().refresh(true)
      return status
    } catch {
      return null
    } finally {
      unsubscribe()
      set({ setupRunning: false })
    }
  },
  cancelSetup: () => {
    void modulesApi()?.modulesCancel('setup')
  }
}))
