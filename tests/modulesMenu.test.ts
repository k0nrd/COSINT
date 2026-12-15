/**
 * v2.0 (T-0016, L7, plan §6.3, D11) — clic droit « Modules ▸ » : plan pur
 * (components/modules/modulesMenuPlan.ts), sous-menus accessibles (ModulesSubmenu.tsx) et rendu
 * de la section (ModulesMenuView, rendu serveur sans store).
 *
 * « Tout installé » est construit depuis le VRAI catalogue (cosint/market/index.json : livrés et
 * modules du Market), avec tous les add-ons prêts. Couvre :
 *  - au plus 6 entrées au premier niveau pour CHAQUE type d'entité, dans tous les états ;
 *  - les dispositions attendues, chaque module placé une seule fois, le pack maison de l'entité ;
 *  - la « Recherche de pseudo complète » (liste, types d'entité, masquage, sites calculés) ;
 *  - « Lancer le groupe » : jamais d'add-on ni de module à demande explicite ; aplatissement ;
 *  - les attributs ARIA et le clavier (Échap, flèches) ; « run(allSlugs) » et les clés i18n.
 * Aucun réseau, aucun Python, aucun DOM.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ADDON_CATALOG, addonsForEntityType, hasAddonPrefix, type AddonInfo } from '../src/shared/addonCatalog'
import {
  ENTITY_TYPE_TO_MODULE_KIND,
  LOOKUP_ENGINE_TIMEOUT_S,
  MARKET_ENTITY_TYPE_TO_KIND,
  NEVER_TRIED_LIVE_MODULES,
  isExplicitOnlyModule,
  modulesForEntity,
  type ModuleInfo
} from '../src/shared/cosintModules'
import { parseMarketIndex, type MarketIndex } from '../src/shared/moduleMarket'
import { FULL_PSEUDO_SEARCH_SLUGS, packMembers, packRunSlugs, packsOfSlug } from '../src/shared/modulePacks'
import { moduleDisplayName } from '../src/shared/moduleNames'
import {
  MODULES_MENU_MAX_TOP_LEVEL,
  buildModulesMenu,
  fullPseudoMenuEntry,
  menuAllSlugs,
  menuModuleName,
  packGroupsForEntity,
  submenuKeyTarget,
  type ModulesMenuEntry,
  type ModulesMenuStatus
} from '@/components/modules/modulesMenuPlan'
import { ModulesSubmenu, ownMenuItems } from '@/components/modules/ModulesSubmenu'
import {
  ModulesMenuView,
  fullPseudoMenuHint,
  fullPseudoMenuTitle,
  menuAllSlugs as sectionMenuAllSlugs,
  moduleMenuRowTitle,
  moduleSiteCount,
  type ModulesMenuActions
} from '@/components/modules/ModulesMenuSection'
import { addonMenuAction, addonMenuHint, addonMenuItems, fileRunAddons, type AddonMenuItem } from '@/components/modules/addons/addonUi'
import { enabledModules } from '@/components/modules/moduleUi'
import { PARTS } from '@/i18n/parts'
import { setLocale, t } from '@/i18n'

setLocale('fr')

const ROOT = join(__dirname, '..')
const SRC = join(ROOT, 'src', 'renderer', 'src', 'components', 'modules')

function loadIndex(): MarketIndex {
  const index = parseMarketIndex(readFileSync(join(ROOT, 'cosint', 'market', 'index.json'), 'utf8'))
  if (!index) throw new Error('cosint/market/index.json illisible')
  return index
}
const INDEX = loadIndex()

/** Modules du moteur « tout installé » d'après l'index (livrés et modules du Market). */
function engineModules(): ModuleInfo[] {
  const base = { version: '1.0.0', tier: 'bundled' as const, state: 'declared' as const, description: '', author: 'COSINT', issues: [] }
  return [
    ...INDEX.included.map(
      (m): ModuleInfo => ({
        ...base,
        slug: m.slug,
        name: m.name,
        kind: m.kind,
        targets: [...m.targets],
        origin: 'bundled',
        source: 'bundled',
        domains: [...m.domains],
        ...(m.domainsTotal !== undefined ? { domainsTotal: m.domainsTotal } : {})
      })
    ),
    ...INDEX.modules.map(
      (m): ModuleInfo => ({
        ...base,
        tier: 'community',
        slug: m.slug,
        name: m.name.fr,
        kind: m.kind,
        targets: [...m.targets],
        origin: 'user',
        source: 'market',
        entityTypes: [...m.entityTypes],
        domains: [...m.domains]
      })
    )
  ]
}
const ALL = engineModules()

/** Module personnel (dossier de l'utilisateur). */
function personal(slug: string, targets: ModuleInfo['targets'] = ['username'], name = `Perso ${slug}`): ModuleInfo {
  return {
    slug,
    name,
    version: '0.1.0',
    kind: targets[0],
    targets,
    tier: 'local',
    state: 'declared',
    origin: 'user',
    source: 'personal',
    description: '',
    author: 'Moi',
    domains: ['exemple.org'],
    issues: []
  }
}

/** Add-on installé, à jour, consenti, sans problème : prêt à lancer. */
function readyAddon(id: string): AddonInfo {
  const entry = ADDON_CATALOG.find((e) => e.id === id)!
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    version: entry.version,
    installedVersion: entry.version,
    repo: entry.repo,
    license: entry.license,
    risk: entry.risk,
    input: entry.input,
    inputs: [...entry.inputs],
    installType: entry.install.type,
    contacts: entry.contacts,
    notice: entry.notice,
    approxSizeMb: entry.approxSizeMb,
    unmaintained: entry.unmaintained === true,
    state: 'installed',
    sizeBytes: null,
    consent: true,
    installing: false,
    running: false,
    problem: null
  }
}
const READY: AddonInfo[] = ADDON_CATALOG.map((e) => readyAddon(e.id))

function fileItems(infos: readonly AddonInfo[] = READY): AddonMenuItem[] {
  return fileRunAddons().map((entry) => {
    const info = infos.find((candidate) => candidate.id === entry.id) ?? null
    return { entry, info, action: addonMenuAction(info), hint: addonMenuHint(info) }
  })
}

/** Le menu d'une entité seule, comme ModulesMenuSection le calcule. */
function menuFor(
  entityType: string,
  options: { modules?: ModuleInfo[]; disabled?: string[]; status?: ModulesMenuStatus; files?: boolean } = {}
): ModulesMenuEntry<ModuleInfo>[] {
  const compatible = modulesForEntity(enabledModules(options.modules ?? ALL, options.disabled ?? []), entityType)
  return buildModulesMenu({
    entityType,
    entityCount: 1,
    status: options.status ?? 'ready',
    compatible,
    addons: addonMenuItems(entityType, READY),
    files: options.files === false ? [] : fileItems()
  })
}

/** Forme lisible d'un menu : fullPseudo, all, pack:<id>, other, module:<slug>, tools… */
function shape(entries: readonly ModulesMenuEntry<ModuleInfo>[]): string[] {
  return entries.map((e) => (e.type === 'group' ? e.id : e.type === 'module' ? `module:${e.module.slug}` : e.type))
}

/** Modules placés par le menu (modules aplatis et modules des groupes). */
function placed(entries: readonly ModulesMenuEntry<ModuleInfo>[]): string[] {
  return entries.flatMap((e) => (e.type === 'module' ? [e.module.slug] : e.type === 'group' ? e.modules.map((m) => m.slug) : []))
}

const ENTITY_TYPES = [
  ...Object.keys(ENTITY_TYPE_TO_MODULE_KIND),
  ...Object.keys(MARKET_ENTITY_TYPE_TO_KIND),
  'domain',
  'email',
  'phone',
  'social',
  'custom:x',
  'type_inconnu'
]

const count = (html: string, needle: string): number => html.split(needle).length - 1

describe('premier niveau de « Modules ▸ » : au plus 6 entrées', () => {
  it('pour chaque type d’entité, tout installé, add-ons prêts', () => {
    expect(MODULES_MENU_MAX_TOP_LEVEL).toBe(6)
    for (const type of ENTITY_TYPES) {
      const entries = menuFor(type)
      expect(entries.length, `${type} : ${shape(entries).join(', ')}`).toBeLessThanOrEqual(MODULES_MENU_MAX_TOP_LEVEL)
      expect(entries.length, type).toBeGreaterThan(0)
    }
  })

  it('aussi en chargement, environnement à configurer, sélection multiple, aucun module compatible', () => {
    for (const type of ENTITY_TYPES) {
      for (const status of ['loading', 'setup'] as const) {
        const entries = menuFor(type, { status })
        expect(entries[0].type, type).toBe(status)
        expect(entries.length, `${type} ${status}`).toBeLessThanOrEqual(2)
      }
    }
    const selection = buildModulesMenu({ entityType: null, entityCount: 4, status: 'ready', compatible: [], addons: [], files: [] })
    expect(selection).toEqual([{ type: 'runSelection', count: 4 }])
    expect(shape(menuFor('custom:x'))).toEqual(['none', 'browse', 'tools'])
    expect(shape(menuFor('username', { modules: [] }))).toEqual(['none', 'browse', 'tools'])
    expect(shape(menuFor('username', { modules: [], files: false }))).toEqual(['none', 'browse', 'tools'])
    expect(shape(menuFor('person', { modules: [], files: false }))).toEqual(['none', 'browse'])
  })

  it('plafond tenu même si les modules viennent de tous les packs à la fois (repli dans « Autres modules »)', () => {
    // Tous les modules du catalogue rendus compatibles avec un pseudo, plus des modules personnels.
    const everything = [
      ...ALL.map((m) => ({ ...m, targets: ['username' as const], entityTypes: undefined })),
      personal('perso_a'),
      personal('perso_b')
    ]
    const entries = menuFor('username', { modules: everything })
    expect(entries.length).toBeLessThanOrEqual(MODULES_MENU_MAX_TOP_LEVEL)
    expect(shape(entries)[0]).toBe('fullPseudo')
    expect(shape(entries).at(-1)).toBe('tools')
    expect(shape(entries).at(-2)).toBe('other')
    const slugs = placed(entries)
    expect(new Set(slugs).size).toBe(slugs.length)
    expect([...slugs].sort()).toEqual(everything.map((m) => m.slug).sort())
  })
})

describe('disposition du menu', () => {
  it('dispositions attendues, tout installé', () => {
    expect(shape(menuFor('username'))).toEqual(['fullPseudo', 'all', 'pack:pseudo', 'tools'])
    expect(shape(menuFor('alias'))).toEqual(['fullPseudo', 'all', 'pack:pseudo', 'tools'])
    // user_id : identifiant numérique, pas un pseudo (pas de recherche complète).
    expect(shape(menuFor('user_id'))).toEqual(['all', 'pack:pseudo', 'tools'])
    expect(shape(menuFor('domain_name'))).toEqual(['all', 'pack:domain', 'pack:ip', 'tools'])
    expect(shape(menuFor('email_address'))).toEqual(['all', 'pack:email', 'tools'])
    expect(shape(menuFor('phone_number'))).toEqual(['all', 'pack:phone', 'tools'])
    expect(shape(menuFor('ip'))).toEqual(['all', 'pack:ip', 'tools'])
    expect(shape(menuFor('company'))).toEqual(['all', 'pack:company', 'tools'])
    // Pack d'un seul module : aplati (pas de sous-menu d'une seule ligne).
    expect(shape(menuFor('image'))).toEqual(['module:avatar_owner_lookup', 'tools'])
    expect(shape(menuFor('person'))).toEqual(['module:person_name_search', 'tools'])
    expect(shape(menuFor('wallet'))).toEqual(['module:btc_address', 'tools'])
    expect(shape(menuFor('event'))).toEqual(['module:hibp_breach_catalog', 'tools'])
  })

  it('chaque module compatible est placé une seule fois, dans un groupe de l’un de ses packs', () => {
    for (const type of ENTITY_TYPES) {
      const compatible = modulesForEntity(ALL, type)
      const entries = menuFor(type)
      const slugs = placed(entries)
      expect(new Set(slugs).size, type).toBe(slugs.length)
      expect([...slugs].sort(), type).toEqual(compatible.map((m) => m.slug).sort())
      for (const entry of entries) {
        if (entry.type === 'group' && entry.pack !== null) {
          for (const m of entry.modules) expect(packsOfSlug(m.slug), `${type} ${m.slug}`).toContain(entry.pack)
        }
      }
    }
  })

  it('dns_records et disposable_email : pack Domaines sur un domaine, pack E-mail sur une adresse', () => {
    const inGroup = (type: string, slug: string): string | null => {
      const entry = menuFor(type).find((e) => e.type === 'group' && e.modules.some((m) => m.slug === slug))
      return entry && entry.type === 'group' ? entry.id : null
    }
    expect(inGroup('domain_name', 'dns_records')).toBe('pack:domain')
    expect(inGroup('domain_name', 'disposable_email')).toBe('pack:domain')
    expect(inGroup('email_address', 'dns_records')).toBe('pack:email')
    expect(inGroup('email_address', 'disposable_email')).toBe('pack:email')
  })

  it('module personnel : « Autres modules », jamais sous le nom d’un pack, même avec le slug d’un module du catalogue', () => {
    const mods = [...ALL.filter((m) => m.slug !== 'npm_maintainer'), personal('npm_maintainer'), personal('mon_module'), personal('autre_module')]
    const entries = menuFor('username', { modules: mods })
    expect(shape(entries)).toEqual(['fullPseudo', 'all', 'pack:pseudo', 'other', 'tools'])
    const other = entries.find((e) => e.type === 'group' && e.id === 'other')
    expect(other && other.type === 'group' ? other.modules.map((m) => m.slug) : []).toEqual([
      'npm_maintainer',
      'mon_module',
      'autre_module'
    ])
    // Un seul module personnel : aplati.
    expect(shape(menuFor('username', { modules: [...ALL, personal('seul')] }))).toEqual([
      'fullPseudo',
      'all',
      'pack:pseudo',
      'module:seul',
      'tools'
    ])
    // Nom : le sien, jamais celui de la table.
    expect(menuModuleName(personal('npm_maintainer', ['username'], 'Mon npm'), 'en')).toBe('Mon npm')
  })

  it('« Tous les modules compatibles » en tête (après la recherche complète), = menuAllSlugs', () => {
    expect(sectionMenuAllSlugs).toBe(menuAllSlugs)
    for (const type of ENTITY_TYPES) {
      const compatible = modulesForEntity(ALL, type)
      const all = menuFor(type).find((e) => e.type === 'all')
      const expected = menuAllSlugs(compatible)
      if (expected.length > 1) expect(all && all.type === 'all' ? all.slugs : null, type).toEqual(expected)
      else expect(all, type).toBeUndefined()
    }
  })

  it('« Outils externes » = add-ons du type + « analyser un fichier » ; aucun add-on ailleurs', () => {
    for (const type of ENTITY_TYPES) {
      const entries = menuFor(type)
      const tools = entries.find((e) => e.type === 'tools')
      const expected = addonsForEntityType(type).map((e) => e.id)
      expect(tools && tools.type === 'tools' ? tools.addons.map((i) => i.entry.id) : [], type).toEqual(expected)
      expect(tools && tools.type === 'tools' ? tools.files.map((i) => i.entry.id) : [], type).toEqual(fileRunAddons().map((e) => e.id))
      for (const slug of placed(entries)) expect(hasAddonPrefix(slug), `${type} ${slug}`).toBe(false)
    }
  })

  it('un slug d’add-on égaré dans la liste des modules n’est jamais placé ni lancé', () => {
    const stray = [{ ...personal('addon_sherlock'), source: 'bundled' as const }, { ...personal('addon_holehe'), source: 'market' as const }]
    const compatible = [...modulesForEntity(ALL, 'username'), ...stray]
    const entries = buildModulesMenu({ entityType: 'username', entityCount: 1, status: 'ready', compatible, addons: [], files: [] })
    for (const entry of entries) {
      const slugs =
        entry.type === 'all' ? entry.slugs : entry.type === 'fullPseudo' ? entry.slugs : entry.type === 'group' ? entry.runSlugs : []
      for (const slug of slugs) expect(hasAddonPrefix(slug), slug).toBe(false)
    }
    for (const slug of placed(entries)) expect(hasAddonPrefix(slug), slug).toBe(false)
  })
})

describe('« Lancer le groupe »', () => {
  it('jamais un module à demande explicite ni un add-on ; = packRunSlugs du groupe', () => {
    for (const type of ENTITY_TYPES) {
      for (const entry of menuFor(type)) {
        if (entry.type !== 'group') continue
        for (const slug of entry.runSlugs) {
          expect(isExplicitOnlyModule(slug), `${type} ${slug}`).toBe(false)
          expect(hasAddonPrefix(slug), `${type} ${slug}`).toBe(false)
          expect(entry.modules.map((m) => m.slug), `${type} ${slug}`).toContain(slug)
        }
        if (entry.pack !== null) expect(entry.runSlugs, type).toEqual(packRunSlugs(entry.pack, entry.modules))
      }
    }
  })

  it('Pseudos sur un pseudo : sans username_sites, avec npm_maintainer installé', () => {
    const pseudo = menuFor('username').find((e) => e.type === 'group' && e.id === 'pack:pseudo')
    expect(pseudo?.type).toBe('group')
    if (pseudo?.type !== 'group') return
    expect(pseudo.modules.map((m) => m.slug)).toContain('username_sites')
    expect(pseudo.runSlugs).not.toContain('username_sites')
    expect(pseudo.runSlugs).toContain('npm_maintainer')
    expect(pseudo.runSlugs).toContain('github_profile')
    // Tous les modules du groupe sont des membres du pack.
    for (const slug of pseudo.runSlugs) expect(packMembers('pseudo')).toContain(slug)
  })

  it('entrée affichée seulement à partir de 2 modules à lancer', () => {
    const run = (slugs: string[]): ModuleInfo[] => ALL.filter((m) => slugs.includes(m.slug))
    // username_sites + github_profile : 1 seul module à lancer → pas de « Lancer le groupe ».
    const entries = menuFor('username', { modules: run(['username_sites', 'github_profile']) })
    const pseudo = entries.find((e) => e.type === 'group')
    expect(pseudo?.type === 'group' ? pseudo.runSlugs : null).toEqual(['github_profile'])
    const html = view(entries, 'pack:pseudo')
    expect(html).not.toContain(t('packs.menu.runGroup'))
    const full = view(menuFor('username'), 'pack:pseudo')
    expect(count(full, `>${t('packs.menu.runGroup')}</button>`)).toBe(1)
  })
})

describe('« Recherche de pseudo complète » (D11)', () => {
  const compatibleFor = (type: string, disabled: string[] = []): ModuleInfo[] =>
    modulesForEntity(enabledModules(ALL, disabled), type)

  it('liste et ordre exacts, sur username et alias, en tête du menu', () => {
    for (const type of ['username', 'alias']) {
      const entry = menuFor(type)[0]
      expect(entry.type, type).toBe('fullPseudo')
      if (entry.type !== 'fullPseudo') continue
      expect(entry.slugs).toEqual([...FULL_PSEUDO_SEARCH_SLUGS])
      expect(entry.slugs).toEqual([
        'username_sites',
        'github_profile',
        'keybase_profile',
        'devto_profile',
        'bluesky_profile',
        'mastodon_profile'
      ])
      expect(entry.missing).toEqual([])
      expect(entry.slugs).not.toContain('npm_maintainer')
      for (const slug of entry.slugs) expect(hasAddonPrefix(slug)).toBe(false)
    }
  })

  it('absente hors pseudo (user_id, account_profile, e-mail, domaine, personne)', () => {
    for (const type of ['user_id', 'account_profile', 'social', 'email_address', 'domain_name', 'person', 'custom:x']) {
      expect(fullPseudoMenuEntry(type, compatibleFor(type)), type).toBeNull()
      expect(shape(menuFor(type)), type).not.toContain('fullPseudo')
    }
  })

  it('masquée si username_sites est absent, désactivé ou seul ; sous-ensemble sinon', () => {
    expect(fullPseudoMenuEntry('username', compatibleFor('username', ['username_sites']))).toBeNull()
    expect(shape(menuFor('username', { disabled: ['username_sites'] }))).not.toContain('fullPseudo')
    expect(fullPseudoMenuEntry('username', ALL.filter((m) => m.slug !== 'username_sites' && m.targets.includes('username')))).toBeNull()
    const alone = compatibleFor('username', ['github_profile', 'keybase_profile', 'devto_profile', 'bluesky_profile', 'mastodon_profile'])
    expect(fullPseudoMenuEntry('username', alone)).toBeNull()
    const partial = fullPseudoMenuEntry('username', compatibleFor('username', ['github_profile']))
    expect(partial?.slugs).toEqual(['username_sites', 'keybase_profile', 'devto_profile', 'bluesky_profile', 'mastodon_profile'])
    expect(partial?.missing).toEqual(['github_profile'])
  })

  it('sites calculés (jamais en dur), durée = délai global du moteur', () => {
    const entry = fullPseudoMenuEntry('username', compatibleFor('username'))!
    const expected = FULL_PSEUDO_SEARCH_SLUGS.reduce((sum, slug) => sum + moduleSiteCount(ALL.find((m) => m.slug === slug)!), 0)
    expect(entry.sites).toBe(expected)
    expect(entry.sites).toBeGreaterThan(moduleSiteCount(ALL.find((m) => m.slug === 'username_sites')!))
    expect(LOOKUP_ENGINE_TIMEOUT_S).toBe(110)
    const title = fullPseudoMenuTitle(entry, 'fr')
    expect(title).toContain(t('packs.menu.fullPseudoHint', { sites: expected, seconds: LOOKUP_ENGINE_TIMEOUT_S }))
    expect(title).toContain(`${expected} sites`)
    expect(title).toContain('110 s')
    expect(title).not.toContain(t('packs.menu.fullPseudoMissing', { names: '' }).trim())
    expect(fullPseudoMenuHint(entry)).toBe(t('modules.run.explicitOnlyHint', { sites: expected, seconds: 110 }))
    // Un module manquant est nommé (nom traduit) dans l'infobulle.
    const partial = fullPseudoMenuEntry('username', compatibleFor('username', ['keybase_profile']))!
    expect(fullPseudoMenuTitle(partial, 'fr')).toContain(
      t('packs.menu.fullPseudoMissing', { names: moduleDisplayName('keybase_profile', 'fr') })
    )
  })

  it('un seul lancement : le clic envoie les 6 slugs ensemble (onRun tel quel, sans BoardView)', () => {
    const entry = menuFor('username')[0]
    expect(entry.type === 'fullPseudo' ? entry.slugs : null).toEqual([...FULL_PSEUDO_SEARCH_SLUGS])
    // Le bouton appelle run(entry.slugs) : vérifié sur le source (pas de DOM ici).
    const source = readFileSync(join(SRC, 'ModulesMenuSection.tsx'), 'utf8')
    expect(source).toContain('onClick={() => run(entry.slugs)}')
  })
})

// ─────────────────────────────────────────────────────────────────────
// Rendu (serveur) et accessibilité
// ─────────────────────────────────────────────────────────────────────

const noop = (): void => undefined
const ACTIONS: ModulesMenuActions = { run: noop, setup: noop, browse: noop, clickAddon: noop, clickFile: noop }

function view(entries: readonly ModulesMenuEntry<ModuleInfo>[], openGroup: string | null = null, open = true): string {
  return renderToStaticMarkup(
    createElement(ModulesMenuView, {
      entries,
      open,
      onOpenChange: noop,
      openGroup,
      onOpenGroupChange: noop,
      actions: ACTIONS
    })
  )
}

function submenu(open: boolean, nested = false): string {
  const children: ReactNode = createElement('button', { type: 'button', role: 'menuitem', 'data-modmenu-item': '' }, 'A')
  return renderToStaticMarkup(
    createElement(ModulesSubmenu, { label: 'Groupe', icon: createElement('i'), open, onOpenChange: noop, nested, children })
  )
}

describe('ModulesSubmenu : ARIA', () => {
  it('replié : aria-haspopup, aria-expanded="false", ni liste ni aria-controls', () => {
    const html = submenu(false)
    expect(html).toContain('type="button"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('aria-controls')
    expect(html).not.toContain('role="menu"')
    expect(html).toContain('<span class="fl-add-menu__chevron" aria-hidden="true">▸</span>')
  })

  it('déplié : aria-controls = id de la liste role="menu", entrées role="menuitem", chevron caché', () => {
    const html = submenu(true)
    expect(html).toContain('aria-expanded="true"')
    const controls = /aria-controls="([^"]+)"/.exec(html)?.[1]
    expect(controls).toBeTruthy()
    expect(controls).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(html).toContain(`id="${controls}"`)
    expect(html).toMatch(new RegExp(`id="${controls}"[^>]*role="menu"[^>]*aria-label="Groupe"`))
    expect(count(html, 'role="menuitem"')).toBe(1)
    expect(html).toContain('<span class="fl-add-menu__chevron" aria-hidden="true">▾</span>')
  })

  it('imbriqué : déclencheur role="menuitem" focalisable par la liste parente, nœud role="none"', () => {
    const html = submenu(false, true)
    expect(html.startsWith('<div role="none"')).toBe(true)
    expect(html).toMatch(/<button[^>]*role="menuitem"[^>]*data-modmenu-item=""/)
    expect(submenu(false, false)).not.toContain('role="menuitem"')
  })

  it('section entière : au plus 6 entrées focalisables au premier niveau, libellés et noms traduits', () => {
    const entries = menuFor('username')
    const html = view(entries)
    // Tous les sous-menus repliés : une entrée role="menuitem" par entrée du plan.
    expect(count(html, 'role="menuitem"')).toBe(entries.length)
    expect(count(html, 'role="menu"')).toBe(1)
    expect(html).toContain('class="lp-menu-sub bd-modmenu"')
    const order = [t('packs.menu.fullPseudo'), t('modules.menu.all'), t('packs.name.pseudo'), t('packs.menu.externalTools')].map((label) =>
      html.indexOf(label)
    )
    expect(Math.min(...order)).toBeGreaterThanOrEqual(0)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // L'ancien titre « Add-ons » (div non focalisable) a disparu.
    expect(html).not.toContain('bd-addonmenu__title')
    // Groupe déplié : « Lancer le groupe » puis les modules, noms traduits.
    const open = view(entries, 'pack:pseudo')
    expect(count(open, 'role="menu"')).toBe(2)
    const run = open.indexOf(t('packs.menu.runGroup'))
    const github = open.indexOf(moduleDisplayName('github_profile', 'fr'))
    expect(run).toBeGreaterThan(0)
    expect(github).toBeGreaterThan(run)
    expect(open).toContain(moduleDisplayName('username_sites', 'fr'))
    // Outils externes dépliés : les add-ons et l'analyse de fichier.
    const tools = view(entries, 'tools')
    for (const id of addonsForEntityType('username').map((e) => e.id)) {
      expect(tools).toContain(ADDON_CATALOG.find((e) => e.id === id)!.name)
    }
  })

  it('noms des modules dans la langue de l’interface', () => {
    try {
      setLocale('en')
      const html = view(menuFor('username'), 'pack:pseudo')
      expect(html).toContain(moduleDisplayName('github_profile', 'en'))
      expect(html).toContain('Full username search')
      expect(html).toContain('External tools')
      setLocale('pl')
      expect(view(menuFor('username'), 'pack:pseudo')).toContain(moduleDisplayName('github_profile', 'pl'))
    } finally {
      setLocale('fr')
    }
  })

  it('infobulle « Jamais essayé en réel » : plus aucun module n’est concerné (E1, 10/12/2026)', () => {
    const footprint = ALL.find((m) => m.slug === 'domain_footprint')!
    expect(moduleMenuRowTitle(footprint)).not.toContain(t('packs.badge.neverTried'))
    expect(moduleMenuRowTitle(ALL.find((m) => m.slug === 'email_footprint')!)).not.toContain(t('packs.badge.neverTried'))
  })

  it('infobulle « Jamais essayé en réel » : sur un module du catalogue concerné, jamais sur un module personnel', () => {
    const set = NEVER_TRIED_LIVE_MODULES as Set<string>
    set.add('domain_footprint')
    try {
      const footprint = ALL.find((m) => m.slug === 'domain_footprint')!
      expect(moduleMenuRowTitle(footprint)).toContain(t('packs.badge.neverTried'))
      expect(moduleMenuRowTitle(ALL.find((m) => m.slug === 'rdap_domain')!)).not.toContain(t('packs.badge.neverTried'))
      expect(moduleMenuRowTitle(personal('domain_footprint', ['domain']))).not.toContain(t('packs.badge.neverTried'))
    } finally {
      set.delete('domain_footprint')
    }
  })

  it('section repliée : seulement le déclencheur', () => {
    const html = view(menuFor('username'), null, false)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('role="menu"')
    expect(html).toContain(t('modules.menu.title'))
  })
})

describe('clavier', () => {
  it('submenuKeyTarget : flèches en boucle, Début, Fin ; rien pour les autres touches', () => {
    expect(submenuKeyTarget('ArrowDown', -1, 4)).toBe(0)
    expect(submenuKeyTarget('ArrowDown', 0, 4)).toBe(1)
    expect(submenuKeyTarget('ArrowDown', 3, 4)).toBe(0)
    expect(submenuKeyTarget('ArrowUp', 0, 4)).toBe(3)
    expect(submenuKeyTarget('ArrowUp', -1, 4)).toBe(3)
    expect(submenuKeyTarget('ArrowUp', 2, 4)).toBe(1)
    expect(submenuKeyTarget('Home', 2, 4)).toBe(0)
    expect(submenuKeyTarget('End', 0, 4)).toBe(3)
    expect(submenuKeyTarget('ArrowDown', 0, 0)).toBeNull()
    for (const key of ['Escape', 'Tab', 'Enter', ' ', 'ArrowRight', 'ArrowLeft', 'a']) expect(submenuKeyTarget(key, 0, 4), key).toBeNull()
  })

  it('ownMenuItems : rien sans liste', () => {
    expect(ownMenuItems(null)).toEqual([])
  })

  const source = readFileSync(join(SRC, 'ModulesSubmenu.tsx'), 'utf8')
  /** Corps du bloc `{ … }` qui suit `start` (accolades équilibrées). */
  function block(text: string, start: string): string {
    const from = text.indexOf(start)
    expect(from, start).toBeGreaterThanOrEqual(0)
    const open = text.indexOf('{', from + start.length - 1)
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1)
    }
    return ''
  }

  it('Échap (et Flèche gauche) dans la liste : preventDefault, stopPropagation, repli, focus au déclencheur', () => {
    const list = source.slice(source.indexOf('const onListKeyDown'))
    const escape = block(list, "if (event.key === 'Escape' || event.key === 'ArrowLeft')")
    expect(escape).toContain('event.preventDefault()')
    expect(escape).toContain('event.stopPropagation()')
    expect(escape).toContain('onOpenChange(false)')
    expect(escape).toContain('toggleRef.current?.focus(')
    // Pas de preventScroll : la liste est dans un conteneur qui défile.
    expect(source).not.toMatch(/preventScroll:\s*true/)
  })

  it('Flèche droite sur le déclencheur : ouvre et place le focus sur la 1re entrée', () => {
    const toggle = source.slice(source.indexOf('const onToggleKeyDown'))
    const right = block(toggle, "if (event.key === 'ArrowRight')")
    expect(right).toContain('event.stopPropagation()')
    expect(right).toContain('openAndFocus()')
    expect(block(source, 'const openAndFocus')).toContain('focusFirst.current = true')
    expect(source).toContain('ownMenuItems(listRef.current)[0]?.focus()')
  })
})

describe('source de ModulesMenuSection et textes', () => {
  const source = readFileSync(join(SRC, 'ModulesMenuSection.tsx'), 'utf8')

  it('« Tous » passe par menuAllSlugs (run(allSlugs)), clé modules.menu.all inchangée ; plus de groupe « Add-ons »', () => {
    expect(source).toContain('run(allSlugs)')
    expect(source).not.toMatch(/run\(compatible\.map/)
    expect(source).not.toMatch(/run\(group\.modules\.map/)
    expect(source).toContain("t('modules.menu.all')")
    expect(source).not.toContain("'modules.addons.menu.title'")
    expect(source).toContain("t('packs.menu.externalTools')")
  })

  it('noms affichés par la table des noms (jamais module.name brut)', () => {
    expect(source).not.toMatch(/\{module\.name\}/)
    expect(readFileSync(join(SRC, 'modulesMenuPlan.ts'), 'utf8')).toContain('moduleDisplayName(module.slug, lang, module.name, isPersonalModule(module))')
  })

  it('le plan reste pur : ni React, ni store, ni @/i18n', () => {
    const plan = readFileSync(join(SRC, 'modulesMenuPlan.ts'), 'utf8')
    expect(plan).not.toMatch(/from 'react'/)
    expect(plan).not.toMatch(/from '@\/store/)
    expect(plan).not.toMatch(/from '@\/i18n'/)
    // Pas d'import circulaire avec le composant.
    expect(plan).not.toMatch(/from '\.\/ModulesMenuSection'/)
  })

  afterEach(() => setLocale('fr'))

  it('clés du menu présentes et non vides dans les trois langues', () => {
    const packs = PARTS.packs as unknown as Record<'fr' | 'en' | 'pl', Record<string, string>>
    for (const lang of ['fr', 'en', 'pl'] as const) {
      for (const key of [
        'packs.menu.fullPseudo',
        'packs.menu.fullPseudoHint',
        'packs.menu.fullPseudoMissing',
        'packs.menu.runGroup',
        'packs.menu.runGroupHint',
        'packs.menu.externalTools',
        'packs.market.other',
        'packs.badge.neverTried'
      ]) {
        expect(packs[lang][key]?.trim(), `${key} ${lang}`).toBeTruthy()
      }
      // « Prêt : … → Modules ▸ Outils externes » : le texte du Market cite bien le menu.
      setLocale(lang)
      expect(t('packs.addons.ready', { modules: t('modules.menu.title'), tools: t('packs.menu.externalTools') })).toContain(
        packs[lang]['packs.menu.externalTools']
      )
    }
  })

  it('groupes : noms des packs traduits, et seulement des groupes connus', () => {
    for (const type of ENTITY_TYPES) {
      for (const g of packGroupsForEntity(type, modulesForEntity(ALL, type))) {
        if (g.pack !== null) expect(t(`packs.name.${g.pack}` as const), `${type} ${g.pack}`).not.toBe(`packs.name.${g.pack}`)
      }
    }
  })
})
