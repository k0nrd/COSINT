/**
 * v2.0 (T-0016, L7, plan §6.3, D11) — plan PUR du sous-menu « Modules ▸ » du clic droit :
 * quelles entrées, dans quel ordre, avec quels slugs. Sans React, sans `@/i18n`, sans store :
 * testé dans tests/modulesMenu.test.ts ; le rendu est dans ModulesMenuSection.tsx.
 *
 * Premier niveau, dans cet ordre (au plus MODULES_MENU_MAX_TOP_LEVEL entrées, pour TOUT type
 * d'entité, même avec tout le catalogue installé) :
 *  1. « Recherche de pseudo complète » (D11) : pseudo (username, alias) seulement, et seulement
 *     si username_sites est installé, actif et compatible, avec au moins un autre module ;
 *  2. « Tous les modules compatibles » (menuAllSlugs : jamais un module à demande explicite) ;
 *  3. un sous-menu par pack de src/shared/modulePacks.ts (ordre de PACK_IDS), avec « Lancer le
 *     groupe » (packRunSlugs) puis ses modules un par un. Un pack qui n'offre qu'UN module sur
 *     l'entité est aplati (son module directement au premier niveau, écart voulu avec le plan) ;
 *  4. « Autres modules ▸ » : modules personnels et modules hors de la table des packs (jamais
 *     rangés sous le nom d'un pack COSINT), aplati s'il n'y en a qu'un ;
 *  5. « Outils externes ▸ » : add-ons et « <add-on> — analyser un fichier… ». Un add-on n'est
 *     JAMAIS dans un pack du menu, ni dans « Tous », ni dans « Lancer le groupe ».
 * Un module listé par deux packs (dns_records, disposable_email) va dans le pack maison du type
 * d'entité (homePackForEntityType) s'il en fait partie, sinon dans son propre pack maison
 * (homePackOf) : chaque module compatible apparaît UNE seule fois.
 */
import { hasAddonPrefix } from '@shared/addonCatalog'
import { defaultRunSlugs, type ModuleInfo } from '@shared/cosintModules'
import {
  PACK_IDS,
  fullPseudoSearch,
  homePackForEntityType,
  homePackOf,
  packRunSlugs,
  packsOfSlug,
  type PackId
} from '@shared/modulePacks'
import { isPersonalModule, moduleDisplayName, type ModuleNameLang } from '@shared/moduleNames'
import type { AddonMenuItem } from './addons/addonUi'

/** Entrées au plus au premier niveau de « Modules ▸ » (critère du plan L7). */
export const MODULES_MENU_MAX_TOP_LEVEL = 6

/** Ce que le plan lit d'un module (ModuleInfo convient). */
export type MenuPlanModule = Pick<ModuleInfo, 'slug' | 'domains' | 'domainsTotal'> &
  Partial<Pick<ModuleInfo, 'name' | 'source' | 'origin'>>

/** État de l'environnement des modules : liste en chargement, Python à configurer, prêt. */
export type ModulesMenuStatus = 'loading' | 'setup' | 'ready'

/** Identifiant d'un groupe du menu : un pack, ou « Autres modules ». */
export type ModulesMenuGroupId = `pack:${PackId}` | 'other'

/** Identifiant du sous-menu « Outils externes ». */
export const TOOLS_GROUP_ID = 'tools'

export type ModulesMenuEntry<M extends MenuPlanModule = MenuPlanModule> =
  | { type: 'loading' }
  | { type: 'setup' }
  | { type: 'runSelection'; count: number }
  | { type: 'none' }
  | { type: 'browse' }
  | { type: 'fullPseudo'; modules: M[]; slugs: string[]; missing: string[]; sites: number }
  | { type: 'all'; slugs: string[] }
  | { type: 'module'; module: M; pack: PackId | null }
  | { type: 'group'; id: ModulesMenuGroupId; pack: PackId | null; modules: M[]; runSlugs: string[] }
  | { type: 'tools'; addons: AddonMenuItem[]; files: AddonMenuItem[] }

export interface ModulesMenuInput<M extends MenuPlanModule> {
  /** Type de l'entité seule visée ; null en sélection multiple. */
  entityType: string | null
  /** Nombre d'entités visées. */
  entityCount: number
  status: ModulesMenuStatus
  /** Modules installés, actifs et compatibles : modulesForEntity(enabledModules(…), type). */
  compatible: readonly M[]
  /** Add-ons proposés sur l'entité (addonMenuItems). */
  addons: readonly AddonMenuItem[]
  /** « <add-on> — analyser un fichier… » (fileRunAddons, avec l'état vu par le main). */
  files: readonly AddonMenuItem[]
}

/** Nombre d'hôtes que le module peut contacter : total du manifeste, sinon ceux listés. */
export function moduleSiteCount(module: Pick<ModuleInfo, 'domains' | 'domainsTotal'>): number {
  return Math.max(module.domainsTotal ?? 0, module.domains.length)
}

/**
 * Slugs lancés par « Tous les modules » sur une entité : les compatibles SANS les modules à
 * demande explicite (defaultRunSlugs). Le menu envoie une liste de slugs : sans ce filtre,
 * « tous » lancerait aussi le balayage de plusieurs centaines de sites, que seul un clic
 * sur son entrée doit déclencher.
 */
export function menuAllSlugs(compatible: readonly { slug: string }[]): string[] {
  return defaultRunSlugs(compatible)
}

/**
 * Nom affiché d'un module dans le menu : la table de src/shared/moduleNames.ts dans la langue
 * demandée, sinon le nom du manifeste ; jamais la table pour un module personnel.
 */
export function menuModuleName(module: MenuPlanModule, lang: ModuleNameLang): string {
  return moduleDisplayName(module.slug, lang, module.name, isPersonalModule(module))
}

/**
 * « Recherche de pseudo complète » (D11) : null si l'entité n'est pas un pseudo, si
 * username_sites manque (absent, désactivé, incompatible) ou s'il est seul (l'entrée doublerait
 * la sienne). `sites` = somme des moduleSiteCount des modules lancés, jamais écrite en dur.
 */
export function fullPseudoMenuEntry<M extends MenuPlanModule>(
  entityType: string,
  compatible: readonly M[]
): Extract<ModulesMenuEntry<M>, { type: 'fullPseudo' }> | null {
  const found = fullPseudoSearch(entityType, compatible)
  if (found === null || found.slugs.length < 2) return null
  const modules = found.slugs
    .map((slug) => compatible.find((m) => m.slug === slug))
    .filter((m): m is M => m !== undefined)
  const sites = modules.reduce((sum, m) => sum + moduleSiteCount(m), 0)
  return { type: 'fullPseudo', modules, slugs: [...found.slugs], missing: [...found.missing], sites }
}

/**
 * Groupe d'un module sur une entité : null = « Autres modules » (module personnel, même s'il
 * porte le slug d'un module du catalogue ; module hors table). Sinon le pack maison du type
 * d'entité s'il liste le module, sinon le pack maison du module.
 */
export function menuPackOf(module: MenuPlanModule, entityHome: PackId | null): PackId | null {
  if (isPersonalModule(module)) return null
  const packs = packsOfSlug(module.slug)
  if (packs.length === 0) return null
  if (entityHome !== null && packs.includes(entityHome)) return entityHome
  return homePackOf(module.slug) ?? packs[0]
}

type GroupLike<M extends MenuPlanModule> = Extract<ModulesMenuEntry<M>, { type: 'module' | 'group' }>

/** Un groupe de modules → une entrée : aplatie s'il n'a qu'un module. */
function groupEntry<M extends MenuPlanModule>(pack: PackId | null, modules: M[]): GroupLike<M> {
  if (modules.length === 1) return { type: 'module', module: modules[0], pack }
  // « Lancer le groupe » : jamais d'add-on, jamais de module à demande explicite.
  const runSlugs = pack === null ? defaultRunSlugs(modules.filter((m) => !hasAddonPrefix(m.slug))) : packRunSlugs(pack, modules)
  return { type: 'group', id: pack === null ? 'other' : `pack:${pack}`, pack, modules, runSlugs }
}

/**
 * Groupes de packs des modules compatibles, dans l'ordre de PACK_IDS puis « Autres modules » ;
 * modules dans l'ordre de `compatible`. Chaque module apparaît une fois.
 */
export function packGroupsForEntity<M extends MenuPlanModule>(
  entityType: string,
  compatible: readonly M[]
): { pack: PackId | null; modules: M[] }[] {
  const home = homePackForEntityType(entityType)
  const byPack = new Map<PackId | null, M[]>()
  const seen = new Set<string>()
  for (const module of compatible) {
    if (seen.has(module.slug)) continue
    seen.add(module.slug)
    const pack = menuPackOf(module, home)
    const list = byPack.get(pack)
    if (list) list.push(module)
    else byPack.set(pack, [module])
  }
  const groups: { pack: PackId | null; modules: M[] }[] = []
  for (const id of PACK_IDS) {
    const modules = byPack.get(id)
    if (modules) groups.push({ pack: id, modules })
  }
  const others = byPack.get(null)
  if (others) groups.push({ pack: null, modules: others })
  return groups
}

/**
 * Le menu entier. États : chargement, Python à configurer, sélection multiple (une seule
 * entrée), aucun module compatible (« Parcourir le Market »), sinon les entrées décrites en tête
 * du fichier. « Outils externes » suit dans tous les cas où il a du contenu (les add-ons ne
 * dépendent pas de l'environnement Python des modules). Plafond : si les groupes dépassaient la
 * place restante, les derniers seraient réunis dans « Autres modules » (jamais le cas avec le
 * catalogue actuel : 4 entrées au plus, tests/modulesMenu.test.ts).
 */
export function buildModulesMenu<M extends MenuPlanModule>(input: ModulesMenuInput<M>): ModulesMenuEntry<M>[] {
  const tools: ModulesMenuEntry<M>[] =
    input.addons.length + input.files.length > 0
      ? [{ type: 'tools', addons: [...input.addons], files: [...input.files] }]
      : []
  if (input.status === 'loading') return [{ type: 'loading' }, ...tools]
  if (input.status === 'setup') return [{ type: 'setup' }, ...tools]
  if (input.entityType === null) return [{ type: 'runSelection', count: input.entityCount }]
  const entityType = input.entityType
  // Un add-on ne passe jamais par la liste des modules : seulement par « Outils externes ».
  const compatible = input.compatible.filter((m) => !hasAddonPrefix(m.slug))
  if (compatible.length === 0) return [{ type: 'none' }, { type: 'browse' }, ...tools]

  const head: ModulesMenuEntry<M>[] = []
  const full = fullPseudoMenuEntry(entityType, compatible)
  if (full) head.push(full)
  const allSlugs = menuAllSlugs(compatible)
  if (allSlugs.length > 1) head.push({ type: 'all', slugs: allSlugs })

  let groups = packGroupsForEntity(entityType, compatible)
  const slots = Math.max(1, MODULES_MENU_MAX_TOP_LEVEL - head.length - tools.length)
  if (groups.length > slots) {
    const kept = groups.slice(0, slots - 1)
    const folded = groups.slice(slots - 1).flatMap((g) => g.modules)
    groups = [...kept, { pack: null, modules: folded }]
  }
  return [...head, ...groups.map((g) => groupEntry(g.pack, g.modules)), ...tools]
}

/**
 * Prochain index du focus dans un sous-menu : Flèche bas / Flèche haut (en boucle), Début, Fin ;
 * null pour une autre touche. Copie de menuKeyTarget (components/board/ArrangeMenu.tsx, tâche
 * T-0019) pour ne pas en dépendre : à réunir en 2.1 (C8).
 */
export function submenuKeyTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null
  switch (key) {
    case 'ArrowDown':
      return index < 0 || index >= count ? 0 : (index + 1) % count
    case 'ArrowUp':
      return index <= 0 || index >= count ? count - 1 : index - 1
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}
