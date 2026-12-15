/**
 * v2.0 — section « Modules ▸ » du menu contextuel (transformations à la Maltego) :
 * clic droit sur UNE entité → modules compatibles avec son type ; sélection de plusieurs
 * entités → « Lancer les modules sur la sélection ». Environnement non prêt → « Configurer les
 * modules… » (ouvre le Market sur l'onglet Environnement).
 *
 * v2.0 (T-0016, L7, plan §6.3) — entité seule : au plus 6 entrées au premier niveau, quel que
 * soit le nombre de modules installés (plan pur et règles dans ./modulesMenuPlan.ts) :
 * « Recherche de pseudo complète » (pseudo seulement, D11), « Tous les modules compatibles »,
 * un sous-menu par pack (« Lancer le groupe » puis les modules ; un pack d'un seul module est
 * aplati), « Autres modules ▸ » (modules personnels ou hors table), puis « Outils externes ▸ ».
 * Un seul sous-menu ouvert à la fois. Sous-menus accessibles au clavier : ./ModulesSubmenu.tsx.
 * Noms des modules traduits (src/shared/moduleNames.ts), jamais pour un module personnel.
 *
 * « Outils externes ▸ » (entité seule UNIQUEMENT ; avant L7 : groupe « Add-ons ») : outils
 * externes du catalogue compatibles avec le type, avec badge de risque et état. Un add-on prêt
 * (installé, à jour, consenti) se lance d'un clic, seul ; sinon le clic ouvre sa fiche dans le
 * Market. Jamais inclus dans « Tous les modules », dans « Lancer le groupe » ni dans la sélection
 * multiple ; la confirmation à chaque exécution d'un add-on intrusif est un dialogue natif du main.
 * Le groupe ne dépend pas de l'environnement Python des modules (chaque add-on a le sien).
 *
 * v2.0 — infobulle d'un module : description, sinon domaines suivis de « + N autres » quand
 * le manifeste en déclare davantage ; rappel « adresse IP / VPN » ajouté pour un module ou
 * un add-on qui le demande, et pour tout module personnel qui déclare un hôte. Un module à
 * demande explicite (jamais dans « Tous les modules » : menuAllSlugs l'en retire) porte à
 * droite de son nom, et dans son infobulle, le nombre de sites et la durée maximale. Ces textes
 * sont des fonctions pures exportées, testées dans tests/marketUi.test.ts et
 * tests/modulesMenu.test.ts.
 */
import { useEffect, useMemo, useState } from 'react'
import { Boxes, FileSearch, Layers, Plug, Puzzle, Settings2, ShieldAlert, Store, UserSearch, Wrench } from 'lucide-react'
import {
  LOOKUP_ENGINE_TIMEOUT_S,
  isExplicitOnlyModule,
  isNeverTriedLive,
  modulesForEntity,
  type ModuleInfo
} from '@shared/cosintModules'
import type { PackId } from '@shared/modulePacks'
import { isPersonalModule, moduleDisplayName, type ModuleNameLang } from '@shared/moduleNames'
import { modulesApi, useModules } from '@/store/modules'
import { addonsApi, useAddons } from '@/store/addons'
import { useSettings } from '@/store/settings'
import { marketAddonId, useMarket } from '@/store/market'
import { getLocale, t, type MessageKey } from '@/i18n'
import { enabledModules } from './moduleUi'
import {
  addonMenuAction,
  addonMenuHint,
  addonMenuHintTitle,
  addonMenuItems,
  fileRunAddons,
  riskHint,
  riskLabel,
  type AddonMenuItem
} from './addons/addonUi'
import {
  TOOLS_GROUP_ID,
  buildModulesMenu,
  menuModuleName,
  moduleSiteCount,
  type ModulesMenuEntry,
  type ModulesMenuStatus
} from './modulesMenuPlan'
import { ModulesSubmenu } from './ModulesSubmenu'
import './addons/addons.css'
import './modules.css'

// Fonctions pures déplacées dans le plan du menu (L7), toujours exportées ici (tests, Market).
export { menuAllSlugs, moduleSiteCount } from './modulesMenuPlan'

/**
 * Budget temps d'UN module dans le moteur, en secondes (plafond du moteur : 60 s). La liste
 * des modules ne donne pas le délai propre à chaque manifeste : c'est donc une borne haute,
 * annoncée comme telle (« au plus »). Une recherche qui lance plusieurs modules à la fois
 * (« Recherche de pseudo complète ») annonce LOOKUP_ENGINE_TIMEOUT_S.
 */
export const MODULE_BUDGET_SECONDS = 60

type MenuModule = Pick<ModuleInfo, 'slug' | 'description' | 'domains' | 'domainsTotal' | 'opsecNotice' | 'source'>

/**
 * Le rappel permanent « adresse IP / VPN » s'applique-t-il à ce module ? Oui si son manifeste
 * le demande (`opsec_notice: true`). Oui aussi pour un module PERSONNEL qui déclare au moins
 * un hôte, quoi qu'il déclare par ailleurs : son auteur n'est pas COSINT et pourrait taire le
 * drapeau (même règle que le dialogue d'avertissement, qui se pose toujours pour un module
 * personnel). Sans hôte déclaré, le moteur ne le laisse joindre personne : pas de rappel.
 */
export function moduleShowsOpsecLine(
  module: Pick<ModuleInfo, 'domains' | 'domainsTotal' | 'opsecNotice' | 'source'>
): boolean {
  if (module.opsecNotice === true) return true
  return module.source === 'personal' && moduleSiteCount(module) > 0
}

/**
 * Infobulle d'un module du menu : sa description, sinon ses domaines (suivis de « + N
 * autres » si le manifeste en déclare plus que la liste reçue) ; pour un module à demande
 * explicite, le nombre de sites et la durée (le libellé est coupé dans un menu étroit,
 * l'infobulle ne l'est pas) ; puis, sur une nouvelle ligne, le rappel « adresse IP / VPN »
 * (moduleShowsOpsecLine).
 */
export function moduleMenuTitle(module: MenuModule): string {
  const more = moduleSiteCount(module) - module.domains.length
  const domains = [...module.domains, ...(more > 0 ? [t('modules.market.domainsMore', { count: more })] : [])].join(', ')
  const parts = [module.description || domains, moduleMenuHint(module) ?? '']
  if (moduleShowsOpsecLine(module)) parts.push(t('modules.opsec.line'))
  return parts.filter((part) => part !== '').join('\n')
}

/**
 * Infobulle d'une ligne de module : moduleMenuTitle, puis « Jamais essayé en réel » pour un
 * module du catalogue de NEVER_TRIED_LIVE_MODULES (D12 ; jamais pour un module personnel).
 */
export function moduleMenuRowTitle(module: MenuModule & Pick<ModuleInfo, 'origin'>): string {
  const parts = [moduleMenuTitle(module)]
  if (!isPersonalModule(module) && isNeverTriedLive(module.slug)) parts.push(t('packs.badge.neverTried'))
  return parts.filter((part) => part !== '').join('\n')
}

/**
 * Suffixe du libellé d'un module à demande explicite : « (jusqu'à N sites ou services,
 * S s au plus) », N lu sur le module (jamais un nombre écrit en dur) ; null pour les autres.
 */
export function moduleMenuHint(module: Pick<ModuleInfo, 'slug' | 'domains' | 'domainsTotal'>): string | null {
  if (!isExplicitOnlyModule(module.slug)) return null
  return t('modules.run.explicitOnlyHint', { sites: moduleSiteCount(module), seconds: MODULE_BUDGET_SECONDS })
}

/** Infobulle d'une entrée d'add-on, suivie du rappel « adresse IP / VPN » s'il est marqué. */
export function addonMenuTitle(base: string, opsecNotice: boolean): string {
  return opsecNotice === true ? `${base}\n${t('modules.opsec.line')}` : base
}

type FullPseudoEntry = Pick<Extract<ModulesMenuEntry<ModuleInfo>, { type: 'fullPseudo' }>, 'modules' | 'missing' | 'sites'>

/**
 * Suffixe de « Recherche de pseudo complète » : « (jusqu'à N sites ou services, S s au plus) »,
 * N = somme calculée des sites, S = délai global du moteur (LOOKUP_ENGINE_TIMEOUT_S), jamais le
 * budget d'un seul module.
 */
export function fullPseudoMenuHint(entry: Pick<FullPseudoEntry, 'sites'>): string {
  return t('modules.run.explicitOnlyHint', { sites: entry.sites, seconds: LOOKUP_ENGINE_TIMEOUT_S })
}

/**
 * Infobulle de « Recherche de pseudo complète » : la phrase (sites calculés, durée maximale, une
 * seule recherche de ce genre à la fois), les modules non compris (noms traduits), puis le rappel
 * « adresse IP / VPN » si l'un des modules lancés le demande.
 */
export function fullPseudoMenuTitle(entry: FullPseudoEntry, lang: ModuleNameLang = getLocale()): string {
  const parts = [t('packs.menu.fullPseudoHint', { sites: entry.sites, seconds: LOOKUP_ENGINE_TIMEOUT_S })]
  if (entry.missing.length > 0) {
    parts.push(t('packs.menu.fullPseudoMissing', { names: entry.missing.map((slug) => moduleDisplayName(slug, lang)).join(', ') }))
  }
  if (entry.modules.some((m) => moduleShowsOpsecLine(m))) parts.push(t('modules.opsec.line'))
  return parts.join('\n')
}

function packNameKey(id: PackId): MessageKey {
  return `packs.name.${id}` as const
}

function packDescKey(id: PackId): MessageKey {
  return `packs.desc.${id}` as const
}

/** Libellé d'un groupe : nom du pack, ou « Autres modules ». */
export function menuGroupLabel(pack: PackId | null): string {
  return pack === null ? t('packs.market.other') : t(packNameKey(pack))
}

/** Ce que fait chaque entrée du menu (fourni par ModulesMenuSection, simulé par les tests). */
export interface ModulesMenuActions {
  /** Lance les modules (slugs absents = tous les modules compatibles de chaque entité). */
  run: (slugs?: string[]) => void
  /** Ouvre le Market sur l'onglet Environnement. */
  setup: () => void
  /** Ouvre le Market sur les modules. */
  browse: () => void
  clickAddon: (item: AddonMenuItem) => void
  clickFile: (item: AddonMenuItem) => void
}

export interface ModulesMenuViewProps {
  entries: readonly ModulesMenuEntry<ModuleInfo>[]
  /** Section « Modules ▸ » dépliée. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Sous-menu ouvert ('pack:<id>', 'other', 'tools') ; null = aucun. */
  openGroup: string | null
  onOpenGroupChange: (group: string | null) => void
  actions: ModulesMenuActions
}

/** Attributs communs d'une entrée d'une liste `role="menu"` du menu des modules. */
const ITEM = { type: 'button', role: 'menuitem', 'data-modmenu-item': '' } as const

/** Phrase complète du problème d'un add-on (mode 100 % local…) : en infobulle, pas dans la ligne. */
function problemTitle(item: AddonMenuItem): string | null {
  const key = addonMenuHintTitle(item.info)
  return key ? t(key) : null
}

function ModuleRow({
  module,
  lang,
  run
}: {
  module: ModuleInfo
  lang: ModuleNameLang
  run: (slugs?: string[]) => void
}): JSX.Element {
  const hint = moduleMenuHint(module)
  const name = menuModuleName(module, lang)
  return (
    <button {...ITEM} className="fl-add-menu__item" title={moduleMenuRowTitle(module)} onClick={() => run([module.slug])}>
      <Puzzle size={15} aria-hidden="true" />
      {hint === null ? (
        name
      ) : (
        <>
          <span className="bd-addonmenu__name">{name}</span>
          <span className="bd-addonmenu__tail">
            <span className="bd-addonmenu__hint">{hint}</span>
          </span>
        </>
      )}
    </button>
  )
}

function AddonRow({ item, onClick }: { item: AddonMenuItem; onClick: () => void }): JSX.Element {
  const intrusive = item.entry.risk === 'intrusive'
  const classes = ['fl-add-menu__item']
  if (item.action !== 'run') classes.push('bd-addonmenu__item--off')
  else if (intrusive) classes.push('bd-addonmenu__item--warn')
  const title = addonMenuTitle(
    item.action === 'run'
      ? intrusive
        ? t('modules.addons.menu.intrusiveTip')
        : riskHint(item.entry.risk)
      : problemTitle(item) ?? t('modules.addons.menu.openTip'),
    item.entry.opsecNotice
  )
  return (
    <button {...ITEM} className={classes.join(' ')} title={title} onClick={onClick}>
      {intrusive ? <ShieldAlert size={15} aria-hidden="true" /> : <Plug size={15} aria-hidden="true" />}
      <span className="bd-addonmenu__name">{item.entry.name}</span>
      <span className="bd-addonmenu__tail">
        {item.hint && <span className="bd-addonmenu__hint">{t(item.hint)}</span>}
        <span className={`bd-risk bd-risk--${item.entry.risk}`}>{riskLabel(item.entry.risk)}</span>
      </span>
    </button>
  )
}

function FileRow({ item, onClick }: { item: AddonMenuItem; onClick: () => void }): JSX.Element {
  return (
    <button
      {...ITEM}
      className={`fl-add-menu__item${item.action !== 'run' ? ' bd-addonmenu__item--off' : ''}`}
      title={addonMenuTitle(
        item.action === 'run' ? t('modules.addons.fileRun.tip') : problemTitle(item) ?? t('modules.addons.menu.openTip'),
        item.entry.opsecNotice
      )}
      onClick={onClick}
    >
      <FileSearch size={15} aria-hidden="true" />
      <span className="bd-addonmenu__name">{t('modules.addons.fileRun.menu', { name: item.entry.name })}</span>
      {item.hint && (
        <span className="bd-addonmenu__tail">
          <span className="bd-addonmenu__hint">{t(item.hint)}</span>
        </span>
      )}
    </button>
  )
}

/**
 * Rendu de la section à partir des entrées de buildModulesMenu (sans store : rendu serveur dans
 * tests/modulesMenu.test.ts). Un seul sous-menu ouvert à la fois ; replier « Modules ▸ » les
 * referme tous.
 */
export function ModulesMenuView({
  entries,
  open,
  onOpenChange,
  openGroup,
  onOpenGroupChange,
  actions
}: ModulesMenuViewProps): JSX.Element {
  const { run } = actions
  const lang = getLocale()
  const group = (id: string): { open: boolean; onOpenChange: (value: boolean) => void; nested: true } => ({
    open: openGroup === id,
    onOpenChange: (value) => onOpenGroupChange(value ? id : null),
    nested: true
  })

  const renderEntry = (entry: ModulesMenuEntry<ModuleInfo>): JSX.Element => {
    switch (entry.type) {
      case 'loading':
        return (
          <button key="loading" {...ITEM} className="fl-add-menu__item" disabled>
            {t('modules.menu.loading')}
          </button>
        )
      case 'setup':
        return (
          <button key="setup" {...ITEM} className="fl-add-menu__item" onClick={actions.setup}>
            <Settings2 size={15} aria-hidden="true" />
            {t('modules.menu.setup')}
          </button>
        )
      case 'runSelection':
        return (
          <button key="selection" {...ITEM} className="fl-add-menu__item" onClick={() => run()}>
            <Layers size={15} aria-hidden="true" />
            {t('modules.menu.runSelection', { count: entry.count })}
          </button>
        )
      case 'none':
        // Aucun module pour ce type : le Market en propose peut-être un (ip, société, adresse…).
        return (
          <button key="none" {...ITEM} className="fl-add-menu__item" disabled>
            {t('modules.menu.none')}
          </button>
        )
      case 'browse':
        return (
          <button key="browse" {...ITEM} className="fl-add-menu__item" onClick={actions.browse}>
            <Store size={15} aria-hidden="true" />
            {t('modules.market.browse')}
          </button>
        )
      case 'fullPseudo':
        // D11 : un seul lancement (une seule recherche explicite à la fois, useModuleRuns).
        return (
          <button
            key="fullPseudo"
            {...ITEM}
            className="fl-add-menu__item"
            title={fullPseudoMenuTitle(entry, lang)}
            onClick={() => run(entry.slugs)}
          >
            <UserSearch size={15} aria-hidden="true" />
            <span className="bd-addonmenu__name">{t('packs.menu.fullPseudo')}</span>
            <span className="bd-addonmenu__tail">
              <span className="bd-addonmenu__hint">{fullPseudoMenuHint(entry)}</span>
            </span>
          </button>
        )
      case 'all': {
        // « Tous les modules » ne part jamais avec un module à demande explicite (menuAllSlugs).
        const allSlugs = entry.slugs
        return (
          <button key="all" {...ITEM} className="fl-add-menu__item" onClick={() => run(allSlugs)}>
            <Layers size={15} aria-hidden="true" />
            {t('modules.menu.all')}
          </button>
        )
      }
      case 'module':
        return <ModuleRow key={`module:${entry.module.slug}`} module={entry.module} lang={lang} run={run} />
      case 'group':
        return (
          <ModulesSubmenu
            key={entry.id}
            label={menuGroupLabel(entry.pack)}
            title={entry.pack === null ? undefined : t(packDescKey(entry.pack))}
            icon={<Boxes size={15} aria-hidden="true" />}
            {...group(entry.id)}
          >
            {entry.runSlugs.length >= 2 && (
              // « Lancer le groupe » : packRunSlugs, jamais d'add-on ni de module à demande explicite.
              <button
                {...ITEM}
                className="fl-add-menu__item"
                title={t('packs.menu.runGroupHint')}
                onClick={() => run(entry.runSlugs)}
              >
                <Layers size={15} aria-hidden="true" />
                {t('packs.menu.runGroup')}
              </button>
            )}
            {entry.modules.map((module) => (
              <ModuleRow key={module.slug} module={module} lang={lang} run={run} />
            ))}
          </ModulesSubmenu>
        )
      case 'tools':
        return (
          <ModulesSubmenu
            key={TOOLS_GROUP_ID}
            label={t('packs.menu.externalTools')}
            icon={<Wrench size={15} aria-hidden="true" />}
            {...group(TOOLS_GROUP_ID)}
          >
            {entry.addons.map((item) => (
              <AddonRow key={item.entry.id} item={item} onClick={() => actions.clickAddon(item)} />
            ))}
            {entry.files.map((item) => (
              <FileRow key={`file-${item.entry.id}`} item={item} onClick={() => actions.clickFile(item)} />
            ))}
          </ModulesSubmenu>
        )
    }
  }

  return (
    <ModulesSubmenu
      label={t('modules.menu.title')}
      icon={<Puzzle size={15} aria-hidden="true" />}
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value)
        if (!value) onOpenGroupChange(null)
      }}
      listClassName="lp-menu-sub bd-modmenu"
    >
      {entries.map(renderEntry)}
    </ModulesSubmenu>
  )
}

interface ModulesMenuSectionProps {
  /** Type de l'entité seule visée ; null en sélection multiple. */
  entityType: string | null
  /** Nombre d'entités visées (≥ 2 : lancement sur la sélection). */
  entityCount: number
  /** Lance les modules (slugs absents = tous les modules compatibles de chaque entité). */
  onRun: (slugs?: string[]) => void
  /**
   * v2.0 : « <add-on> — Analyser un fichier… » sur l'entité seule (résultats écrits
   * sur elle) ; absent = entrée masquée.
   */
  onRunFile?: (addonId: string) => void
  /** Appelé après une action (ferme le menu). */
  onDone: () => void
}

export function ModulesMenuSection({
  entityType,
  entityCount,
  onRun,
  onRunFile,
  onDone
}: ModulesMenuSectionProps): JSX.Element | null {
  const modules = useModules((state) => state.modules)
  const status = useModules((state) => state.status)
  const loaded = useModules((state) => state.loaded)
  const ensureLoaded = useModules((state) => state.ensureLoaded)
  const disabled = useSettings((state) => state.disabledModules)
  const addonInfos = useAddons((state) => state.addons)
  const refreshAddons = useAddons((state) => state.refresh)
  // Une seule entité visée : section dépliée d'emblée (modules visibles en un clic droit,
  // comme Maltego). Sélection multiple : repliée, une seule action derrière.
  const [open, setOpen] = useState(entityType !== null)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const available = modulesApi() !== null
  const addonsAvailable = addonsApi() !== null

  useEffect(() => {
    if (available) ensureLoaded()
  }, [available, ensureLoaded])

  // État des add-ons relu à chaque ouverture du menu sur une entité (installé,
  // consentement, mode réseau) : il change hors de ce composant.
  useEffect(() => {
    if (addonsAvailable && entityType !== null) void refreshAddons()
  }, [addonsAvailable, entityType, refreshAddons])

  const compatible = useMemo(
    () => (entityType === null ? [] : modulesForEntity(enabledModules(modules, disabled), entityType)),
    [modules, disabled, entityType]
  )
  const addonItems = useMemo(
    () => (entityType === null || !addonsAvailable ? [] : addonMenuItems(entityType, addonInfos)),
    [entityType, addonsAvailable, addonInfos]
  )
  // « Analyser un fichier… » : proposé sur TOUTE entité seule (le fichier original est
  // choisi dans un dialogue du main ; les résultats s'écrivent sur cette entité).
  const fileItems = useMemo(
    (): AddonMenuItem[] =>
      entityType === null || !addonsAvailable || !onRunFile
        ? []
        : fileRunAddons().map((entry) => {
            const info = addonInfos.find((candidate) => candidate.id === entry.id) ?? null
            return { entry, info, action: addonMenuAction(info), hint: addonMenuHint(info) }
          }),
    [entityType, addonsAvailable, onRunFile, addonInfos]
  )
  const menuStatus: ModulesMenuStatus = !loaded || status === null ? 'loading' : !status.ready ? 'setup' : 'ready'
  const entries = useMemo(
    () =>
      buildModulesMenu({
        entityType,
        entityCount,
        status: menuStatus,
        compatible,
        addons: addonItems,
        files: fileItems
      }),
    [entityType, entityCount, menuStatus, compatible, addonItems, fileItems]
  )

  if (!available || entityCount === 0) return null

  const run = (slugs?: string[]): void => {
    onRun(slugs)
    onDone()
  }
  /** Add-on pas prêt (à installer, avis à accepter…) : sa fiche détails, dans le Market. */
  const openAddon = (id: string): void => {
    useMarket.getState().openMarket(marketAddonId(id))
  }
  const actions: ModulesMenuActions = {
    run,
    setup: () => {
      useMarket.getState().openTab('env')
      onDone()
    },
    browse: () => {
      useMarket.getState().setSegment('module')
      useMarket.getState().openMarket()
      onDone()
    },
    clickAddon: (item) => {
      if (item.action === 'run') {
        // Un seul slug d'add-on, jamais mêlé aux modules (useModuleRuns le lance seul).
        run([item.entry.slug])
      } else {
        openAddon(item.entry.id)
        onDone()
      }
    },
    clickFile: (item) => {
      if (item.action === 'run') onRunFile?.(item.entry.id)
      else openAddon(item.entry.id)
      onDone()
    }
  }

  return (
    <ModulesMenuView
      entries={entries}
      open={open}
      onOpenChange={setOpen}
      openGroup={openGroup}
      onOpenGroupChange={setOpenGroup}
      actions={actions}
    />
  )
}
