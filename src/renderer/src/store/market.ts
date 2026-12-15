/**
 * Market — état d'exécution (NON persisté) de la fenêtre « Market », seul endroit où
 * l'on gère add-ons et modules : ouverture, onglet (Catalogue / Créer un module /
 * Environnement), fiche choisie, recherche et filtres, liste des modules vue par le main
 * (modulesMarketList, lisible sans Python), opération de module en cours et résultat du
 * dernier import, résultats de « Vérifier ».
 *
 * Les add-ons affichés dans la même fenêtre restent tenus par store/addons (état,
 * installation, consentement) : ce store ne les duplique pas.
 *
 * Les opérations vivent ICI et non dans la fenêtre : la fermer (Échap, clic hors cadre)
 * n'interrompt pas l'opération en cours. Les confirmations (désinstaller, supprimer,
 * importer du code tiers) sont des dialogues NATIFS du main ; le renderer n'envoie jamais
 * de chemin.
 *
 * « Installer le pack » (installMany) enchaîne les installations UNE PAR UNE (DECISIONS
 * n° 50) : `packBusy` bloque toute autre opération pendant la boucle, les listes sont
 * relues une seule fois à la fin. Comme une opération seule, le pack va au bout quand on
 * ferme le Market (Échap, clic hors cadre, Paramètres, « Analyser un fichier… ») : seule la
 * perte des droits d'édition (setCanEdit(false), tableau ouvert en visiteur) l'arrête, avant
 * le module suivant ; le module commencé finit.
 *
 * Le pont `window.cosint.modulesMarket*` peut être absent (aperçu web, ancien preload) :
 * chaque appel est gardé par marketApi() et échoue proprement.
 */
import { create } from 'zustand'
import type { ModuleKind, ModuleLintIssue } from '@shared/cosintModules'
import {
  MARKET_LIMITS,
  isMarketErrorCode,
  type MarketErrorCode,
  type MarketImportResult,
  type MarketLang,
  type MarketModuleItem,
  type MarketModuleState,
  type MarketOpResult
} from '@shared/moduleMarket'
import {
  MARKET_TABS,
  type MarketLintResult,
  type MarketSegment,
  type MarketSort,
  type MarketTab
} from '@/components/modules/market/marketUi'
import { isPackId, type PackId } from '@shared/modulePacks'
import { getLocale } from '@/i18n'
import { useAddons } from '@/store/addons'
import { modulesApi, useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'

export type { MarketSegment, MarketSort, MarketTab }

/**
 * Bilan de « Installer le pack » (installMany).
 * - `installed` : slugs installés, dans l'ordre demandé.
 * - `failed` : refus, dans l'ordre ; un refus propre au module (déjà installé, conflit de
 *   nom, absent du catalogue…) n'arrête pas les suivants.
 * - `stopped` : la boucle s'est arrêtée avant la fin. Le DERNIER élément de `failed` dit
 *   alors où et pourquoi : refus qui toucherait tous les suivants (« busy », « locked »,
 *   catalogue illisible, disque…), ou « cancelled » pour le premier module non commencé
 *   quand les droits d'édition ont été perdus (setCanEdit(false)). Le bilan affiché
 *   (marketPackToast) annonce alors l'interruption et les modules restants.
 */
export type MarketPackResult = {
  installed: string[]
  failed: { slug: string; error: MarketErrorCode }[]
  stopped: boolean
}

type MarketApi = Pick<
  Window['cosint'],
  'modulesMarketList' | 'modulesMarketInstall' | 'modulesMarketUpdate' | 'modulesDelete' | 'modulesImportFolder'
>

/** Pont du Market si le preload l'expose entièrement ; null sinon. */
export function marketApi(): MarketApi | null {
  if (typeof window === 'undefined' || typeof window.cosint === 'undefined') return null
  const api = window.cosint as Partial<MarketApi>
  if (
    typeof api.modulesMarketList !== 'function' ||
    typeof api.modulesMarketInstall !== 'function' ||
    typeof api.modulesMarketUpdate !== 'function' ||
    typeof api.modulesDelete !== 'function' ||
    typeof api.modulesImportFolder !== 'function'
  ) {
    return null
  }
  return window.cosint
}

/** Identifiant de fiche d'un module (« module:<slug> »). */
export function marketModuleId(slug: string): string {
  return `module:${slug}`
}

/** Identifiant de fiche d'un add-on (« addon:<id> »). */
export function marketAddonId(id: string): string {
  return `addon:${id}`
}

function isMarketTab(value: unknown): value is MarketTab {
  return MARKET_TABS.includes(value as MarketTab)
}

/** Langue des dialogues natifs du main : celle de l'interface. */
function currentLang(): MarketLang {
  const locale = getLocale()
  return locale === 'en' || locale === 'pl' ? locale : 'fr'
}

interface MarketState {
  open: boolean
  /** Onglet affiché. La fiche choisie est conservée quand on quitte le Catalogue. */
  tab: MarketTab
  /** Fiche affichée en détail : « addon:<id> » ou « module:<slug> » ; null = grille. */
  selectedId: string | null
  query: string
  segment: MarketSegment
  kindFilter: ModuleKind | null
  stateFilter: MarketModuleState | null
  sort: MarketSort
  modules: MarketModuleItem[]
  /**
   * Environnement Python prêt ? null = INCONNU (liste pas encore lue, ou dernière lecture
   * en échec) : rien ne doit alors affirmer « préparez l'environnement ».
   */
  pythonReady: boolean | null
  loading: boolean
  /** Dernière lecture de la liste en échec (catalogue illisible…) ; null sinon. */
  loadError: MarketErrorCode | null
  /** Slug du module dont une opération est en cours (une seule à la fois). */
  busySlug: string | null
  /**
   * Pack en cours d'installation (installMany) ; null sinon. Posé pendant TOUTE la boucle,
   * y compris entre deux modules (où `busySlug` est null) : aucune autre opération ne
   * s'intercale. Pendant un module, `busySlug` donne celui en cours (progression).
   */
  packBusy: PackId | null
  importing: boolean
  /** Problèmes du dernier import REFUSÉ (liste vide possible) ; null = rien à afficher. */
  importIssues: ModuleLintIssue[] | null
  /** Motif du dernier import refusé, affiché avec importIssues ; null sinon. */
  importError: MarketErrorCode | null
  /**
   * Dernier résultat de « Vérifier » par slug. Tenu ICI et non dans la fiche : il survit à
   * un passage par un autre onglet (la fiche reste sélectionnée). Vidé à la fermeture.
   */
  lintBySlug: Record<string, MarketLintResult>
  /** Slug du module en cours de vérification ; null sinon. */
  lintingSlug: string | null
  /** false pour un visiteur du tableau ouvert ; true hors tableau (accueil). */
  canEdit: boolean
  /**
   * « Analyser un fichier… » d'un add-on : action du tableau ouvert, publiée par BoardView
   * (null hors tableau ou pour un visiteur — le bouton est alors désactivé, avec la raison).
   */
  fileRunner: ((addonId: string) => void) | null
  /** Ouvre le Market sur le Catalogue (et, si fourni, sur les détails de cette fiche). */
  openMarket: (selectId?: string) => void
  /** Ouvre le Market sur un onglet (« env » : Environnement, « create » : Créer un module). */
  openTab: (tab: MarketTab) => void
  setTab: (tab: MarketTab) => void
  closeMarket: () => void
  select: (id: string | null) => void
  setQuery: (query: string) => void
  setSegment: (segment: MarketSegment) => void
  setKindFilter: (kind: ModuleKind | null) => void
  setStateFilter: (state: MarketModuleState | null) => void
  setSort: (sort: MarketSort) => void
  clearFilters: () => void
  setCanEdit: (canEdit: boolean) => void
  setFileRunner: (runner: ((addonId: string) => void) | null) => void
  /** Ferme le compte rendu du dernier import refusé. */
  clearImportResult: () => void
  refresh: () => Promise<void>
  /** « Actualiser » : liste du moteur relue de force, puis Market et add-ons. */
  refreshAll: () => Promise<void>
  install: (slug: string) => Promise<MarketOpResult>
  /**
   * « Installer le pack » : installe ces modules du Market un par un, dans l'ordre. Le
   * choix des slugs revient à l'appelant (packInstallSlugs : jamais un module « à cocher
   * vous-même » ni un add-on). Refus « busy » si une opération est déjà en cours. Ne
   * réactive pas un slug désactivé, comme install. Ne rejette jamais.
   */
  installMany: (slugs: string[], pack: PackId) => Promise<MarketPackResult>
  /** Met à jour, ou répare une installation modifiée. */
  update: (slug: string) => Promise<MarketOpResult>
  /** Désinstalle un module du Market ou supprime un module personnel. */
  remove: (slug: string) => Promise<MarketOpResult>
  importFolder: () => Promise<MarketImportResult>
  /**
   * « Vérifier » un module du dossier de l'utilisateur. Quand le verdict contredit l'état
   * affiché (module refusé désormais conforme, ou l'inverse), les listes sont relues : le
   * badge « Refusé » et l'interrupteur suivent sans quitter la fiche.
   */
  lint: (slug: string) => Promise<void>
}

let refreshSeq = 0
/**
 * Incrémenté à chaque perte des droits d'édition (setCanEdit(false)) : une boucle de pack le
 * voit et s'arrête avant le module suivant. Fermer le Market ne le touche pas.
 */
let revokeSeq = 0

function opFailure(error: MarketErrorCode): MarketOpResult {
  return { ok: false, error }
}

interface RunOpOptions {
  /**
   * Relire les listes (Market et moteur) après l'opération ; oui par défaut. Une boucle
   * de pack passe false et relit une seule fois, à la fin.
   */
  refresh?: boolean
  /** Opération lancée PAR installMany pour ce pack : `packBusy` est le sien, il ne la bloque pas. */
  pack?: PackId
}

/** Bilan d'un pack refusé ou arrêté dès le premier module. */
function packStoppedAt(slug: string, error: MarketErrorCode): MarketPackResult {
  return { installed: [], failed: [{ slug, error }], stopped: true }
}

/** Slugs d'un pack : chaînes non vides, sans doublon (ordre gardé), en nombre borné. */
function packSlugs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const slug of raw) {
    if (out.length >= MARKET_LIMITS.maxModules) break
    if (typeof slug === 'string' && slug !== '' && !out.includes(slug)) out.push(slug)
  }
  return out
}

/** Réponse du main revalidée : forme inattendue → erreur disque générique. */
function safeOpResult(raw: unknown): MarketOpResult {
  if (typeof raw !== 'object' || raw === null) return opFailure('io')
  const result = raw as MarketOpResult
  if (result.ok === true) return typeof result.slug === 'string' ? result : opFailure('io')
  return isMarketErrorCode(result.error) ? result : opFailure('io')
}

/**
 * Refus qui révèlent une liste périmée (dossier retiré à la main, module déjà installé
 * ou déjà à jour…) : la liste est relue pour que la fiche montre l'état réel. « busy »,
 * « declined » et « cancelled » n'en font pas partie : l'état reste tel quel.
 */
const STALE_LIST_ERRORS: readonly MarketErrorCode[] = [
  'already-installed',
  'not-installed',
  'up-to-date',
  'unknown-module',
  'slug-conflict',
  'integrity'
]

/**
 * Refus qui arrêtent « Installer le pack » : ils toucheraient aussi les modules suivants
 * (autre opération ou application qui se ferme, autre instance qui tient le verrou,
 * catalogue illisible, dossier des modules qui est un lien, erreur disque ou pont en
 * panne), ou l'utilisateur a dit non. Les autres refus (déjà installé, conflit de nom,
 * module absent du catalogue, copie altérée…) ne portent que sur CE module : la boucle
 * continue, et la liste du Market est relue à la fin si elle était périmée.
 */
const PACK_STOP_ERRORS: readonly MarketErrorCode[] = [
  'busy',
  'locked',
  'market-unavailable',
  'python-not-ready',
  'symlink',
  'io',
  'cancelled',
  'declined'
]

/**
 * Refus qui portent sur le dossier choisi lui-même : eux seuls ouvrent le compte rendu
 * d'import (fermé par l'utilisateur). Les autres échecs (« busy » pendant une recherche,
 * Python non prêt, catalogue illisible, erreur disque, dossier verrouillé) ne disent rien
 * du dossier : une notification suffit, l'état reste tel quel.
 */
const IMPORT_REFUSAL_ERRORS: readonly MarketErrorCode[] = [
  'lint-failed',
  'source-invalid',
  'too-many-files',
  'too-large',
  'too-deep',
  'forbidden-file',
  'symlink',
  'slug-invalid',
  'slug-bundled',
  'slug-conflict',
  'tier-refused',
  'integrity'
]

/**
 * État posé quand la lecture de la liste échoue : l'état de Python redevient INCONNU, et
 * la fiche d'un module ne reste pas sélectionnée (elle n'existe plus dans la liste vidée :
 * sans cela le premier Échap ne ferait rien de visible).
 */
function failedListState(selectedId: string | null): { pythonReady: null; selectedId?: null } {
  return selectedId !== null && selectedId.startsWith('module:') ? { pythonReady: null, selectedId: null } : { pythonReady: null }
}

function isTextRecord(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const text = value as { fr?: unknown; en?: unknown }
  return typeof text.fr === 'string' && typeof text.en === 'string'
}

/** Fiche de module exploitable par l'affichage ; une entrée hors contrat est écartée. */
function isUsableModuleItem(raw: unknown): raw is MarketModuleItem {
  if (typeof raw !== 'object' || raw === null) return false
  const item = raw as Partial<MarketModuleItem>
  return (
    typeof item.slug === 'string' &&
    item.slug !== '' &&
    typeof item.source === 'string' &&
    typeof item.state === 'string' &&
    isTextRecord(item.name) &&
    isTextRecord(item.description) &&
    Array.isArray(item.targets) &&
    Array.isArray(item.entityTypes) &&
    Array.isArray(item.domains)
  )
}

/** Problèmes d'un import refusé, revalidés avant affichage (nombre et longueurs bornés). */
function safeIssues(raw: unknown): ModuleLintIssue[] {
  if (!Array.isArray(raw)) return []
  const issues: ModuleLintIssue[] = []
  for (const entry of raw) {
    if (issues.length >= MARKET_LIMITS.maxImportIssues) break
    if (typeof entry !== 'object' || entry === null) continue
    const source = entry as Partial<Record<keyof ModuleLintIssue, unknown>>
    if (typeof source.message !== 'string' || source.message === '') continue
    const issue: ModuleLintIssue = {
      code: typeof source.code === 'string' && source.code !== '' ? source.code.slice(0, 120) : 'unknown',
      severity: source.severity === 'warning' ? 'warning' : 'error',
      message: source.message.slice(0, 2000)
    }
    if (typeof source.file === 'string' && source.file !== '') issue.file = source.file.slice(0, 500)
    if (typeof source.line === 'number' && Number.isInteger(source.line) && source.line >= 0) issue.line = source.line
    issues.push(issue)
  }
  return issues
}

/** Réponse d'import revalidée : forme inattendue → erreur disque générique. */
function safeImportResult(raw: unknown): MarketImportResult {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'io' }
  const result = raw as { ok?: unknown; slug?: unknown; name?: unknown; version?: unknown; error?: unknown; issues?: unknown }
  if (result.ok === true) {
    if (typeof result.slug !== 'string' || result.slug === '') return { ok: false, error: 'io' }
    return {
      ok: true,
      slug: result.slug,
      // Nom absent : l'identifiant, jamais « undefined » dans la notification.
      name: typeof result.name === 'string' && result.name !== '' ? result.name : result.slug,
      version: typeof result.version === 'string' ? result.version : ''
    }
  }
  if (result.ok === false && isMarketErrorCode(result.error)) {
    return result.issues === undefined
      ? { ok: false, error: result.error }
      : { ok: false, error: result.error, issues: safeIssues(result.issues) }
  }
  return { ok: false, error: 'io' }
}

export const useMarket = create<MarketState>((set, get) => {
  /**
   * Une opération de module à la fois : `busySlug` posé avant tout await, levé dans
   * finally. Refus « busy » pendant une autre opération, un import ou un pack (sauf pour
   * les installations de ce pack). Après un succès, la liste du Market ET celle du moteur
   * (clic droit compris) sont relues, sauf `refresh: false`.
   */
  const runOp = async (
    slug: string,
    call: (api: MarketApi) => Promise<MarketOpResult>,
    onSuccess?: () => void,
    opts: RunOpOptions = {}
  ): Promise<MarketOpResult> => {
    const api = marketApi()
    if (!api) return opFailure('market-unavailable')
    const state = get()
    const packBlocks = state.packBusy !== null && state.packBusy !== opts.pack
    if (state.busySlug !== null || state.importing || packBlocks) return opFailure('busy')
    set({ busySlug: slug })
    let result: MarketOpResult
    try {
      result = safeOpResult(await call(api))
    } catch {
      result = opFailure('io')
    }
    if (result.ok) onSuccess?.()
    // Boucle d'un pack (refresh: false) : les listes sont relues une seule fois, à la fin.
    const reread = opts.refresh !== false
    try {
      if (reread && result.ok) {
        await get().refresh()
        await useModules.getState().refresh(true)
      } else if (reread && !result.ok && STALE_LIST_ERRORS.includes(result.error)) {
        await get().refresh()
      }
    } finally {
      set({ busySlug: null })
    }
    return result
  }

  /** Relecture de fin de pack, sur le modèle de runOp ; une erreur ici ne remonte jamais. */
  const refreshAfterPack = async (result: MarketPackResult): Promise<void> => {
    try {
      if (result.installed.length > 0) {
        await get().refresh()
        await useModules.getState().refresh(true)
      } else if (result.failed.some((f) => STALE_LIST_ERRORS.includes(f.error))) {
        await get().refresh()
      }
    } catch {
      // Les installations sont faites : une relecture en échec ne les annule pas.
    }
  }

  return {
    open: false,
    tab: 'catalogue',
    selectedId: null,
    query: '',
    segment: 'all',
    kindFilter: null,
    stateFilter: null,
    sort: 'relevance',
    modules: [],
    pythonReady: null,
    loading: false,
    loadError: null,
    busySlug: null,
    packBusy: null,
    importing: false,
    importIssues: null,
    importError: null,
    lintBySlug: {},
    lintingSlug: null,
    canEdit: true,
    fileRunner: null,
    openMarket: (selectId) => {
      // Visiteur (lecture seule) : il ne voit que le tableau et la chronologie, jamais le Market.
      if (!get().canEdit) return
      set({ open: true, tab: 'catalogue', selectedId: typeof selectId === 'string' ? selectId : null })
      // Statut de l'environnement et liste du moteur : bandeau, onglets, « Vérifier ».
      useModules.getState().ensureLoaded()
      void get().refresh()
    },
    openTab: (tab) => {
      if (!get().canEdit) return
      set({ open: true, tab: isMarketTab(tab) ? tab : 'catalogue', selectedId: null })
      useModules.getState().ensureLoaded()
      void get().refresh()
    },
    setTab: (tab) => set({ tab: isMarketTab(tab) ? tab : 'catalogue' }),
    // Recherche et filtres conservés pour la session ; la fiche ouverte est refermée.
    // Résultats de « Vérifier » et issue de la dernière création : propres à la visite.
    // Une opération ou un pack en cours continue, fenêtre fermée (installMany).
    closeMarket: () => {
      set({ open: false, selectedId: null, lintBySlug: {} })
      useModules.getState().clearCreateOutcome()
    },
    select: (id) => set({ selectedId: id }),
    setQuery: (query) => set({ query: typeof query === 'string' ? query.slice(0, 200) : '' }),
    setSegment: (segment) => set({ segment }),
    setKindFilter: (kindFilter) => set({ kindFilter }),
    setStateFilter: (stateFilter) => set({ stateFilter }),
    setSort: (sort) => set({ sort }),
    clearFilters: () => set({ query: '', segment: 'all', kindFilter: null, stateFilter: null }),
    setCanEdit: (canEdit) => {
      const allowed = canEdit === true
      // Droits d'édition perdus : un pack en cours s'arrête avant le module suivant
      // (installMany), d'où qu'il ait été lancé.
      if (!allowed) revokeSeq += 1
      set({ canEdit: allowed })
      // Rôle passé à visiteur pendant que le Market est ouvert : il se referme.
      if (!allowed && get().open) get().closeMarket()
    },
    setFileRunner: (runner) => set({ fileRunner: typeof runner === 'function' ? runner : null }),
    clearImportResult: () => set({ importIssues: null, importError: null }),
    refresh: async () => {
      // Les add-ons de la même fenêtre sont relus en parallèle (sans effet sans pont).
      void useAddons.getState().refresh()
      const api = marketApi()
      if (!api) return
      // Relectures concurrentes (fin d'opération + ouverture) : seule la plus récente compte.
      const seq = ++refreshSeq
      set({ loading: true })
      try {
        const result = await api.modulesMarketList()
        if (seq !== refreshSeq) return
        if (result && result.ok === true && Array.isArray(result.modules)) {
          const modules = result.modules.filter(isUsableModuleItem)
          const selectedId = get().selectedId
          // Fiche d'un module disparu (supprimé) : retour à la grille.
          const gone =
            selectedId !== null &&
            selectedId.startsWith('module:') &&
            !modules.some((mod) => marketModuleId(mod.slug) === selectedId)
          set({
            modules,
            pythonReady: result.pythonReady === true,
            loadError: null,
            ...(gone ? { selectedId: null } : {})
          })
        } else {
          const error = result && result.ok === false && isMarketErrorCode(result.error) ? result.error : 'io'
          set({ modules: [], loadError: error, ...failedListState(get().selectedId) })
        }
      } catch {
        if (seq === refreshSeq) set({ modules: [], loadError: 'io', ...failedListState(get().selectedId) })
      } finally {
        if (seq === refreshSeq) set({ loading: false })
      }
    },
    refreshAll: async () => {
      // La liste du moteur d'abord : celle du Market en reprend les modules personnels.
      await useModules.getState().refresh(true)
      await get().refresh()
    },
    install: (slug) => runOp(slug, (api) => api.modulesMarketInstall(slug)),
    installMany: async (slugs, pack) => {
      const list = packSlugs(slugs)
      if (list.length === 0) return { installed: [], failed: [], stopped: false }
      const first = list[0] as string
      if (!marketApi()) return packStoppedAt(first, 'market-unavailable')
      if (!isPackId(pack)) return packStoppedAt(first, 'invalid-request')
      const state = get()
      if (state.busySlug !== null || state.importing || state.packBusy !== null) return packStoppedAt(first, 'busy')
      // Posé avant tout await : aucune autre opération ne s'intercale entre deux modules.
      set({ packBusy: pack })
      // Fermer le Market n'arrête pas la boucle (comme une opération seule) ; perdre les
      // droits d'édition, si : le module en cours finit, les suivants ne sont pas lancés.
      const revokeAtStart = revokeSeq
      const result: MarketPackResult = { installed: [], failed: [], stopped: false }
      try {
        for (const slug of list) {
          if (revokeSeq !== revokeAtStart) {
            result.failed.push({ slug, error: 'cancelled' })
            result.stopped = true
            break
          }
          let op: MarketOpResult
          try {
            op = await runOp(slug, (api) => api.modulesMarketInstall(slug), undefined, { refresh: false, pack })
          } catch {
            op = opFailure('io')
          }
          if (op.ok) {
            result.installed.push(slug)
            continue
          }
          result.failed.push({ slug, error: op.error })
          if (PACK_STOP_ERRORS.includes(op.error)) {
            result.stopped = true
            break
          }
        }
      } finally {
        try {
          await refreshAfterPack(result)
        } finally {
          set({ packBusy: null })
        }
      }
      return result
    },
    update: (slug) => runOp(slug, (api) => api.modulesMarketUpdate(slug, currentLang())),
    remove: (slug) =>
      runOp(
        slug,
        (api) => api.modulesDelete(slug, currentLang()),
        // Un slug supprimé ne doit pas rester « désactivé » : une réinstallation
        // reviendrait silencieusement inactive.
        () => useSettings.getState().setModuleEnabled(slug, true)
      ),
    importFolder: async () => {
      const api = marketApi()
      if (!api) return { ok: false, error: 'market-unavailable' }
      // Pack en cours : refusé aussi entre deux modules, où busySlug est null.
      if (get().busySlug !== null || get().importing || get().packBusy !== null) return { ok: false, error: 'busy' }
      set({ importing: true, importIssues: null, importError: null })
      let result: MarketImportResult
      try {
        result = safeImportResult(await api.modulesImportFolder(currentLang()))
      } catch {
        result = { ok: false, error: 'io' }
      }
      try {
        if (result.ok) {
          await get().refresh()
          await useModules.getState().refresh(true)
          // Le module importé est montré tout de suite, sans filtre qui le masquerait.
          set({
            tab: 'catalogue',
            selectedId: marketModuleId(result.slug),
            stateFilter: null,
            kindFilter: null,
            query: '',
            segment: 'all'
          })
        } else if (IMPORT_REFUSAL_ERRORS.includes(result.error)) {
          // Compte rendu persistant seulement quand le DOSSIER est refusé ; « busy »,
          // Python non prêt, catalogue illisible, disque… : notification seule.
          set({
            importError: result.error,
            importIssues: result.issues ?? []
          })
        }
      } finally {
        set({ importing: false })
      }
      return result
    },
    lint: async (slug) => {
      const api = modulesApi()
      if (!api || typeof api.modulesLint !== 'function' || get().lintingSlug !== null) return
      set({ lintingSlug: slug })
      let result: MarketLintResult
      try {
        const raw = await api.modulesLint(slug)
        result = { ok: raw?.ok === true, issues: safeIssues(raw?.issues) }
      } catch {
        result = { ok: false, issues: [] }
      }
      set((state) => ({ lintingSlug: null, lintBySlug: { ...state.lintBySlug, [slug]: result } }))
      // Échec de la vérification elle-même (aucun problème rendu) : rien à en déduire.
      if (!result.ok && result.issues.length === 0) return
      const info = useModules.getState().modules.find((mod) => mod.slug === slug && mod.origin === 'user')
      const refused = info ? info.state === 'refused' : null
      const blocking = !result.ok || result.issues.some((issue) => issue.severity === 'error')
      if (refused !== null && refused !== blocking) await get().refreshAll()
    }
  }
})
