/**
 * Market — LA fenêtre des add-ons (outils externes installés à la demande) et des modules
 * (livrés, du catalogue local, personnels). Trois onglets :
 *  - Catalogue : recherche, segments, pastilles, grille de fiches et vue détails ;
 *  - Créer un module : formulaire d'un module personnel (brouillon conservé) ;
 *  - Environnement : Python et l'environnement géré par COSINT.
 * Montée par App : elle s'ouvre aussi depuis l'accueil, sans tableau. Les recherches, elles,
 * ne se lancent que du clic droit sur une entité.
 *
 * Rien n'est téléchargé pour un module : le catalogue est livré avec l'application et
 * « installer » copie un dossier. Les confirmations (désinstaller, supprimer, importer du
 * code tiers, consentir à un add-on) sont des dialogues natifs du main.
 *
 * Clavier (la modale générique ne gère que Échap) : à l'ouverture le focus va à la
 * recherche (Catalogue) ou à l'onglet affiché ; flèches, Début et Fin passent d'un onglet à
 * l'autre ; Tab reste dans la fenêtre ; Échap vide d'abord la recherche, puis quitte les
 * détails, puis ferme ; « / » et Ctrl+F ramènent à la recherche ; à la fermeture le focus
 * revient à l'élément qui avait ouvert la fenêtre.
 *
 * v2.0 (T-0016, L7) — Catalogue rangé par pack (groupMarketItems) et bouton « Installer le
 * pack » (store/market.installMany : un module à la fois, jamais un « à cocher vous-même » ni
 * un add-on). Rien ne s'installe à l'ouverture : avec les choix par défaut, 0 installation.
 * Fermer la fenêtre n'arrête pas un pack en cours (seule la perte des droits d'édition le fait).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { FolderInput, Info, LoaderCircle, Settings2, TriangleAlert } from 'lucide-react'
import type { PackId } from '@shared/modulePacks'
import { Modal } from '@/components/common/Modal'
import { marketApi, useMarket } from '@/store/market'
import { addonsApi, useAddons } from '@/store/addons'
import { modulesApi, useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { getLocale, t } from '@/i18n'
import { addonLang, installErrorMessage } from '../addons/addonUi'
import { CreateModuleTab } from '../CreateModuleTab'
import { ModulesEnvTab } from '../ModulesEnvTab'
import { MarketToolbar } from './MarketToolbar'
import { MarketChips } from './MarketChips'
import { MarketGrid } from './MarketGrid'
import { MarketDetails } from './MarketDetails'
import { MarketImportResult } from './MarketImportResult'
import {
  MARKET_TABS,
  buildMarketCards,
  filterMarketItems,
  groupMarketItems,
  hasActiveFilters,
  marketBusyFocusTarget,
  marketCounts,
  marketEnvNotice,
  marketErrorMessage,
  marketImportPlan,
  marketImportToast,
  marketItemPlan,
  marketModuleNames,
  marketModulesPending,
  marketOpToast,
  marketPackPlan,
  marketPackPlans,
  marketPackProgress,
  marketPackToast,
  marketScreen,
  marketSectionHeadingId,
  marketSectionTitle,
  marketTabForKey,
  marketTabKey,
  searchMarketItems,
  sortMarketItems,
  type MarketAction,
  type MarketContext,
  type MarketFilters,
  type MarketItem,
  type MarketPackRun,
  type MarketTab
} from './marketUi'
import '../modules.css'
import '../addons/addons.css'
import './market.css'

/** Relecture de l'état pendant l'installation ou l'exécution d'un add-on (ms). */
const POLL_MS = 3000

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

function tabId(tab: MarketTab): string {
  return `bd-market-tab-${tab}`
}

function panelId(tab: MarketTab): string {
  return `bd-market-panel-${tab}`
}

export function MarketDialog(): JSX.Element {
  const tab = useMarket((state) => state.tab)
  const setTab = useMarket((state) => state.setTab)
  const selectedId = useMarket((state) => state.selectedId)
  const query = useMarket((state) => state.query)
  const segment = useMarket((state) => state.segment)
  const kindFilter = useMarket((state) => state.kindFilter)
  const stateFilter = useMarket((state) => state.stateFilter)
  const sort = useMarket((state) => state.sort)
  const modules = useMarket((state) => state.modules)
  const pythonReady = useMarket((state) => state.pythonReady)
  const loading = useMarket((state) => state.loading)
  const loadError = useMarket((state) => state.loadError)
  const busySlug = useMarket((state) => state.busySlug)
  const packBusy = useMarket((state) => state.packBusy)
  const importing = useMarket((state) => state.importing)
  const importIssues = useMarket((state) => state.importIssues)
  const importError = useMarket((state) => state.importError)
  const canEdit = useMarket((state) => state.canEdit)
  const fileRunner = useMarket((state) => state.fileRunner)
  const refresh = useMarket((state) => state.refresh)
  const refreshAll = useMarket((state) => state.refreshAll)
  const select = useMarket((state) => state.select)
  const closeMarket = useMarket((state) => state.closeMarket)
  const clearFilters = useMarket((state) => state.clearFilters)
  const clearImportResult = useMarket((state) => state.clearImportResult)

  const addons = useAddons((state) => state.addons)
  const addonOps = useAddons((state) => state.ops)
  const addonsLoading = useAddons((state) => state.loading)
  const refreshAddons = useAddons((state) => state.refresh)
  const moduleInfos = useModules((state) => state.modules)
  const modulesStatus = useModules((state) => state.status)
  const modulesLoading = useModules((state) => state.loading)
  const disabledModules = useSettings((state) => state.disabledModules)
  const networkLocal = useSettings((state) => state.networkMode === 'local')
  const defaultAuthor = useSettings((state) => state.profile?.pseudo ?? '')
  const pushToast = useToasts((state) => state.push)

  const rootRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  /** Fiche d'où l'on vient : le focus y retourne en quittant les détails. */
  const lastOpenedRef = useRef<string | null>(null)
  /** true pendant le traitement d'un Échap (la modale appelle alors onClose). */
  const viaEscapeRef = useRef(false)
  /** Onglet du rendu précédent (un changement d'onglet ne déplace pas le focus). */
  const prevTabRef = useRef(tab)
  /** Dernier onglet pour lequel le focus perdu a été rendu à la barre d'onglets. */
  const focusTabRef = useRef(tab)
  /** true quand la vue détails est réellement à l'écran (lu par Échap). */
  const detailsShownRef = useRef(false)
  /** Pack installé du rendu précédent (le focus est rendu quand l'installation se termine). */
  const prevPackBusyRef = useRef(packBusy)
  /** « Installer le pack » lancé depuis cette fenêtre : suivi « 1 sur 2 ». */
  const [packRun, setPackRun] = useState<MarketPackRun | null>(null)

  const locale = getLocale()
  const bridge = marketApi() !== null || addonsApi() !== null
  const modulesBridge = modulesApi() !== null

  // Statut de l'environnement et modules vus par le moteur (bandeau, onglets, « Vérifier »).
  useEffect(() => {
    useModules.getState().ensureLoaded()
  }, [])

  // À l'ouverture : focus sur la recherche (Catalogue sans fiche demandée) ou sur l'onglet
  // affiché ; rendu à la fermeture à l'élément qui avait ouvert la fenêtre.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const state = useMarket.getState()
    if (state.tab !== 'catalogue') {
      tabsRef.current?.querySelector<HTMLElement>(`#${tabId(state.tab)}`)?.focus()
    } else if (state.selectedId === null) {
      searchRef.current?.focus()
    }
    return () => {
      if (previous && previous.isConnected) previous.focus()
    }
  }, [])

  // Add-on en cours d'installation ou d'exécution : état relu régulièrement.
  const addonBusy = addons.some((info) => info.running || info.installing)
  useEffect(() => {
    if (!addonBusy) return
    const timer = setInterval(() => void refreshAddons(), POLL_MS)
    return () => clearInterval(timer)
  }, [addonBusy, refreshAddons])

  const filters: MarketFilters = useMemo(
    () => ({ segment, kindFilter, stateFilter }),
    [segment, kindFilter, stateFilter]
  )
  const ctx: MarketContext = useMemo(
    () => ({ networkLocal, pythonReady, canEdit, busySlug, importing, packBusy }),
    [networkLocal, pythonReady, canEdit, busySlug, importing, packBusy]
  )
  const installingAddons = useMemo(
    () => Object.keys(addonOps).filter((id) => addonOps[id].installing),
    [addonOps]
  )
  const allItems = useMemo(
    () => buildMarketCards({ addons, modules, disabledModules, busySlug, installingAddons, locale, moduleInfos }),
    [addons, modules, disabledModules, busySlug, installingAddons, locale, moduleInfos]
  )
  const searched = useMemo(() => searchMarketItems(allItems, query), [allItems, query])
  const counts = useMemo(() => marketCounts(searched, filters), [searched, filters])
  const visible = useMemo(
    () => sortMarketItems(filterMarketItems(searched, filters), sort, query),
    [searched, filters, sort, query]
  )
  // Sections par pack : le tri choisi s'applique dans chaque section.
  const sections = useMemo(() => groupMarketItems(visible), [visible])
  // « Installer le pack » : calculé sur TOUTES les fiches, jamais sur la liste filtrée.
  const packPlans = useMemo(() => marketPackPlans(allItems, ctx), [allItems, ctx])
  const packProgress = packBusy !== null && packRun?.id === packBusy ? marketPackProgress(packRun, busySlug) : null
  const screen = marketScreen({
    bridge,
    loading: loading || (addonsLoading && addons.length === 0),
    loadError,
    total: allItems.length,
    visible: visible.length,
    filters,
    query
  })
  const importPlan = marketImportPlan(ctx)
  // T-0039 (D-E1-1) : tant que les modules ne sont pas lus (premier lancement de Python), les
  // add-ons seuls sont affichés : « Modules 0 » serait faux. Compteurs en « … » et ligne d'état.
  const modulesPending = marketModulesPending({ loading, modulesCount: modules.length, loadError })
  const selected = selectedId === null ? null : (allItems.find((item) => item.id === selectedId) ?? null)
  const selectedShown = tab === 'catalogue' && selected !== null
  detailsShownRef.current = selectedShown
  const envNotice = marketEnvNotice({ status: modulesStatus, pythonReady: loading ? null : pythonReady })
  // Mode « 100 % local » : installation et exécution des add-ons refusées par le main.
  const addonsNetworkOff = addons.some((info) => info.problem === 'network-disabled')

  // Passage grille ↔ détails : le focus suit. La fiche demandée à l'ouverture (clic droit
  // sur un add-on) n'apparaît qu'une fois la liste lue : `selectedShown` en tient compte.
  // Un simple changement d'onglet ne déplace PAS le focus : il reste sur l'onglet activé.
  useEffect(() => {
    const tabChanged = prevTabRef.current !== tab
    prevTabRef.current = tab
    if (tab !== 'catalogue') return
    if (selectedShown && selectedId !== null) {
      lastOpenedRef.current = selectedId
      if (!tabChanged) headingRef.current?.focus()
      return
    }
    if (selectedId !== null) return
    const id = lastOpenedRef.current
    if (id === null) return
    lastOpenedRef.current = null
    if (tabChanged) return
    const card = rootRef.current?.querySelector<HTMLElement>(`[data-market-id="${CSS.escape(id)}"]`)
    if (card) card.focus()
    else searchRef.current?.focus()
  }, [selectedId, selectedShown, tab])

  // Onglet changé par un bouton qui disparaît avec son onglet (« Configurer l'environnement »
  // du bandeau ou du formulaire) : le focus tomberait sur <body>. Il est rendu à l'onglet
  // affiché. Sans effet à l'ouverture, ni quand le focus est resté dans la fenêtre.
  useEffect(() => {
    if (focusTabRef.current === tab) return
    focusTabRef.current = tab
    const modal = rootRef.current?.closest<HTMLElement>('.cm-modal')
    if (!modal || (document.activeElement !== null && modal.contains(document.activeElement))) return
    tabsRef.current?.querySelector<HTMLElement>(`#${tabId(tab)}`)?.focus()
  }, [tab])

  // Opération de module lancée au clavier : le bouton activé disparaît (la fiche affiche
  // « en cours ») et le focus tomberait sur <body>. Il est rendu à la fiche (grille) ou au
  // titre (détails), pour que les flèches et Tab repartent de là.
  useEffect(() => {
    const root = rootRef.current
    // Toute la fenêtre compte (pied compris), pas seulement le corps.
    const modal = root?.closest<HTMLElement>('.cm-modal') ?? root
    const target = marketBusyFocusTarget({
      busySlug,
      selectedId: useMarket.getState().selectedId,
      focusInside: modal !== null && document.activeElement !== null && modal.contains(document.activeElement)
    })
    if (target === null || root === null) return
    if (target === 'heading') headingRef.current?.focus()
    else root.querySelector<HTMLElement>(`[data-market-id="${CSS.escape(target)}"]`)?.focus()
  }, [busySlug])

  // « Installer le pack » terminé : son bouton disparaît quand tout est installé, et le focus
  // tomberait sur <body>. Il est rendu au titre de la section (ou au titre des détails, ou à
  // la recherche), seulement s'il a quitté la fenêtre.
  useEffect(() => {
    const previous = prevPackBusyRef.current
    prevPackBusyRef.current = packBusy
    if (previous === null || packBusy !== null) return
    const root = rootRef.current
    if (root === null) return
    const modal = root.closest<HTMLElement>('.cm-modal') ?? root
    if (document.activeElement !== null && modal.contains(document.activeElement)) return
    const section = root.querySelector<HTMLElement>(`#${CSS.escape(marketSectionHeadingId(previous))}`)
    const target = section ?? headingRef.current ?? searchRef.current
    target?.focus()
  }, [packBusy])

  const handleClose = useCallback((): void => {
    // Échap dans les détails affichés : retour à la grille. Ailleurs (autre onglet, fiche
    // demandée pas encore listée), la croix, le clic hors cadre et Échap ferment.
    if (viaEscapeRef.current && detailsShownRef.current) select(null)
    else closeMarket()
  }, [select, closeMarket])

  // Clavier de la fenêtre, en phase de capture : passe AVANT l'écouteur Échap de la modale.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const modal = rootRef.current?.closest<HTMLElement>('.cm-modal')
      if (!modal) return
      const active = document.activeElement
      if (event.key === 'Escape') {
        if (active === searchRef.current && useMarket.getState().query !== '') {
          // Un Échap = un niveau : la recherche est vidée, la fenêtre reste ouverte.
          useMarket.getState().setQuery('')
          event.stopImmediatePropagation()
          event.preventDefault()
          return
        }
        viaEscapeRef.current = true
        window.setTimeout(() => {
          viaEscapeRef.current = false
        }, 0)
        return
      }
      const typing =
        active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement
      if ((event.key === '/' && !typing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f')) {
        // Hors du Catalogue (ou dans les détails), la recherche n'est pas affichée.
        if (searchRef.current) {
          event.preventDefault()
          event.stopImmediatePropagation()
          searchRef.current.focus()
          searchRef.current.select()
        }
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === active
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!(active instanceof HTMLElement) || !modal.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Onglets : un seul arrêt de tabulation, flèches / Début / Fin pour changer d'onglet.
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const next = marketTabForKey(tab, event.key)
    if (next === null) return
    event.preventDefault()
    setTab(next)
    tabsRef.current?.querySelector<HTMLElement>(`#${tabId(next)}`)?.focus()
  }

  const runAddonAction = useCallback(
    async (item: MarketItem, action: MarketAction): Promise<void> => {
      const info = item.addon
      if (!info) return
      const lang = addonLang(getLocale())
      const store = useAddons.getState()
      if (action === 'open-repo') {
        void window.cosint.openExternal(info.repo)
      } else if (action === 'cancel') {
        store.cancelInstall(info.id)
      } else if (action === 'uninstall') {
        const result = await store.uninstall(info.id, lang)
        if (!result) return
        if (result.ok) pushToast(t('modules.addons.uninstalled', { name: info.name }), 'success')
        else if (result.error !== 'declined') pushToast(t(`modules.addons.uninstallError.${result.error}`), 'error')
      } else if (action === 'install' || action === 'update' || action === 'repair') {
        const result = await store.install(info.id, lang)
        if (!result) return
        if (result.ok) pushToast(t('modules.addons.installed', { name: info.name }), 'success')
        else if (result.error !== 'cancelled' && result.error !== 'consent-declined') {
          pushToast(
            t('modules.addons.installFailed', { name: info.name, reason: installErrorMessage(result.error) }),
            'error'
          )
        }
      }
    },
    [pushToast]
  )

  const onAction = useCallback(
    (item: MarketItem, action: MarketAction): void => {
      if (item.addon) {
        void runAddonAction(item, action)
        return
      }
      if (!item.module) return
      const store = useMarket.getState()
      const slug = item.slug
      const run = async (): Promise<void> => {
        if (action === 'install') {
          const toast = marketOpToast('install', item.name, await store.install(slug))
          if (toast) pushToast(toast.message, toast.kind)
        } else if (action === 'update' || action === 'repair') {
          const toast = marketOpToast(action, item.name, await store.update(slug))
          if (toast) pushToast(toast.message, toast.kind)
        } else if (action === 'uninstall' || action === 'delete') {
          const toast = marketOpToast(action, item.name, await store.remove(slug))
          if (toast) pushToast(toast.message, toast.kind)
        }
      }
      void run()
    },
    [runAddonAction, pushToast]
  )

  // « Installer le pack » : les modules du Market encore disponibles, un par un (store), puis
  // une notification. Le plan est recalculé au clic sur toutes les fiches. Fermer la fenêtre
  // n'arrête pas le pack : la notification arrive quand même, à la fin.
  const onInstallPack = useCallback(
    (id: PackId): void => {
      const plan = marketPackPlan(id, allItems, ctx)
      if (!plan.show || plan.disabled || plan.slugs.length === 0) return
      const nameOf = marketModuleNames(allItems)
      setPackRun({ id, slugs: plan.slugs, names: plan.slugs.map(nameOf) })
      void (async () => {
        try {
          const result = await useMarket.getState().installMany(plan.slugs, id)
          // Le plan sert à compter les modules restants si le pack est interrompu.
          const toast = marketPackToast(marketSectionTitle(id), result, nameOf, plan.slugs)
          if (toast) pushToast(toast.message, toast.kind)
        } finally {
          setPackRun(null)
        }
      })()
    },
    [allItems, ctx, pushToast]
  )

  const onImport = useCallback((): void => {
    void useMarket
      .getState()
      .importFolder()
      .then((result) => {
        const toast = marketImportToast(result)
        if (toast) pushToast(toast.message, toast.kind)
      })
  }, [pushToast])

  const openUserFolder = useCallback((): void => {
    void (async () => {
      const ok = await modulesApi()?.modulesOpenFolder()
      if (!ok) pushToast(t('modules.openFolderFailed'), 'error')
    })()
  }, [pushToast])

  // « Analyser un fichier… » : le Market se ferme, le choix du fichier (dialogue natif du
  // main) et les résultats se passent sur le tableau. Un pack en cours continue.
  const onRunFile = useMemo(
    () =>
      fileRunner === null
        ? null
        : (addonId: string): void => {
            closeMarket()
            fileRunner(addonId)
          },
    [fileRunner, closeMarket]
  )

  const footer = (
    <div className="bd-market__footer">
      <div className="bd-market__footerleft">
        <button type="button" className="cm-btn cm-btn--sm" onClick={onImport} disabled={importPlan.disabled}>
          {importPlan.importing ? <LoaderCircle size={13} className="bd-modules__spin" /> : <FolderInput size={13} />}
          {importPlan.importing ? t('modules.market.importing') : t('modules.market.import')}
        </button>
        <p className="cm-hint bd-market__footerhint" title={t(importPlan.reason ?? 'modules.market.importHint')}>
          {t(importPlan.reason ?? 'modules.market.importHint')}
        </p>
      </div>
    </div>
  )

  const catalogue = selected ? (
    <MarketDetails
      key={selected.id}
      item={selected}
      plan={marketItemPlan(selected, ctx)}
      addonOp={selected.addon && Object.hasOwn(addonOps, selected.addon.id) ? addonOps[selected.addon.id] : null}
      headingRef={headingRef}
      onBack={() => select(null)}
      onAction={onAction}
      onRunFile={onRunFile}
    />
  ) : (
    <>
      <MarketToolbar
        counts={counts}
        loading={loading || modulesLoading}
        pending={modulesPending}
        searchRef={searchRef}
        onRefresh={() => void refreshAll()}
        onOpenFolder={openUserFolder}
      />
      <MarketChips counts={counts} filtersActive={hasActiveFilters(filters, query)} pending={modulesPending} />
      {/* Modules en cours de première lecture, add-ons déjà affichés (sinon la grille dit déjà « Chargement »). */}
      {modulesPending && screen.view !== 'loading' && segment !== 'addon' && (
        <div className="bd-market__note" role="status">
          <LoaderCircle size={14} className="bd-modules__spin" aria-hidden="true" />
          <p className="bd-market__notetext">{t('modules.loading')}</p>
        </div>
      )}
      {/* Add-ons : ce que sont ces outils (segment « Add-ons »). */}
      {segment === 'addon' && <p className="cm-hint bd-market__intro">{t('modules.addons.intro2')}</p>}
      {/* Modules pas encore utilisables (Python absent, environnement à préparer, mode 100 % local). */}
      {segment !== 'addon' && envNotice.show && (
        <div className="bd-market__note bd-market__note--warn" role="note">
          <TriangleAlert size={14} />
          <p className="bd-market__notetext">
            {t('modules.notReady')}
            {envNotice.detail !== null && <span> {envNotice.detail}</span>}
          </p>
          <button type="button" className="cm-btn cm-btn--sm" onClick={() => setTab('env')}>
            <Settings2 size={13} />
            {t('modules.goEnv')}
          </button>
        </div>
      )}
      {segment !== 'module' && addonsNetworkOff && (
        <div className="bd-market__note" role="note">
          <Info size={14} />
          <p className="bd-market__notetext">{t('modules.addons.problem.network-disabled2')}</p>
        </div>
      )}
      {screen.moduleError !== null && (
        <div className="bd-market__banner" role="alert">
          <TriangleAlert size={15} />
          <div className="bd-market__bannerbody">
            <p>{marketErrorMessage(screen.moduleError)}</p>
          </div>
          <button type="button" className="cm-btn cm-btn--sm" onClick={() => void refresh()} disabled={!screen.canRetry}>
            {t('common.retry')}
          </button>
        </div>
      )}
      <MarketGrid
        sections={sections}
        count={visible.length}
        screen={screen}
        ctx={ctx}
        importPlan={importPlan}
        packPlans={packPlans}
        packProgress={packProgress}
        onOpen={select}
        onAction={onAction}
        onInstallPack={onInstallPack}
        onClear={clearFilters}
        onImport={onImport}
      />
    </>
  )

  return (
    <Modal title={t('modules.market.title')} width={960} onClose={handleClose} footer={footer}>
      <div className="bd-market" ref={rootRef}>
        <div
          className="bd-market__tabs"
          role="tablist"
          aria-label={t('modules.market.tabsLabel')}
          ref={tabsRef}
          onKeyDown={onTabKey}
        >
          {MARKET_TABS.map((value) => {
            const active = tab === value
            return (
              <button
                key={value}
                type="button"
                role="tab"
                id={tabId(value)}
                aria-selected={active}
                // Un seul panneau est rendu : seul l'onglet actif en désigne un.
                aria-controls={active ? panelId(value) : undefined}
                tabIndex={active ? 0 : -1}
                className={`bd-market__tab${active ? ' bd-market__tab--active' : ''}`}
                onClick={() => setTab(value)}
              >
                {t(marketTabKey(value))}
              </button>
            )
          })}
        </div>
        {/* Compte rendu du dernier import refusé : visible quel que soit l'onglet. */}
        {importIssues !== null && (
          <MarketImportResult error={importError} issues={importIssues} onClose={clearImportResult} />
        )}
        <div
          className={`bd-market__panel${tab === 'catalogue' ? '' : ' bd-market__panel--page'}`}
          role="tabpanel"
          id={panelId(tab)}
          aria-labelledby={tabId(tab)}
        >
          {tab === 'catalogue' ? (
            catalogue
          ) : !modulesBridge ? (
            <p className="cm-hint">{t('modules.unavailable')}</p>
          ) : tab === 'create' ? (
            <div className="bd-market__page">
              <CreateModuleTab canEdit={canEdit} defaultAuthor={defaultAuthor} />
            </div>
          ) : (
            <div className="bd-market__page">
              <ModulesEnvTab />
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
