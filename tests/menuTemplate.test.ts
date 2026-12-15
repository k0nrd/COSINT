/**
 * v2.0 (T-0009, constats I5 et C3) — menu de l'application traduit, et menu Aide.
 *
 * Module pur `src/main/menuText.ts`, chargé sous Node sans simuler Electron :
 *  1. même structure dans les trois langues, sans aucune fonction ;
 *  2. aucun libellé vide, rien n'est resté en français ;
 *  3. « Affichage ▸ Ranger ▸ » construit depuis ARRANGE_MODES, masqué, sans accélérateur ;
 *  4. libellés partagés avec le renderer égaux à ceux des dictionnaires ;
 *  5. accélérateurs, ordre et rôles inchangés (relevés dans le menu.ts d'avant la traduction) ;
 *  6. « Outils de développement » seulement hors paquet ;
 *  7. menu Aide : entrées (dont « Nouveautés 2.0 », T-0017), adresses, guides présents dans le dépôt ;
 *  8. (tutoriel et menu d'accord : écrit après les lots A et D) ;
 *  9. dialogue « À propos ».
 * Le câblage Electron (clics, canal de langue, droit de « Ranger ») : tests/menuMain.test.ts.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ARRANGE_MODES, ARRANGE_SEPARATOR_BEFORE } from '../src/shared/arrangeModes'
import {
  HELP_LINKS,
  MENU_TEXT,
  aboutText,
  helpLink,
  isHelpCommand,
  menuTemplate,
  type MenuCommand,
  type MenuNode
} from '../src/main/menuText'
import type { WindowLang } from '../src/main/windowsCore'
import type { MessageKey } from '@/i18n'
import { REPO_URL } from '@/lib/project'
import { TUTORIAL_STEPS } from '@/lib/tutorialSteps'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const LANGS: WindowLang[] = ['fr', 'en', 'pl']
const DICTS: Record<WindowLang, Record<MessageKey, string>> = { fr, en, pl }

/** Tous les nœuds de l'arbre, en profondeur, dans l'ordre du menu. */
function walk(nodes: readonly MenuNode[]): MenuNode[] {
  return nodes.flatMap((node) => [node, ...walk(node.submenu ?? [])])
}

/** Copie de l'arbre sans aucun libellé. */
function withoutLabels(nodes: readonly MenuNode[]): MenuNode[] {
  return nodes.map((node) => {
    const copy: MenuNode = { ...node }
    delete copy.label
    if (node.submenu) copy.submenu = withoutLabels(node.submenu)
    return copy
  })
}

function byCommand(nodes: readonly MenuNode[], command: MenuCommand): MenuNode {
  const found = walk(nodes).filter((node) => node.command === command)
  expect(found, `commande ${command}`).toHaveLength(1)
  return found[0]
}

function byRole(nodes: readonly MenuNode[], role: NonNullable<MenuNode['role']>): MenuNode {
  const found = walk(nodes).filter((node) => node.role === role)
  expect(found, `rôle ${role}`).toHaveLength(1)
  return found[0]
}

/** Sous-menu « Affichage » (celui qui contient « Ranger »). */
function viewMenu(nodes: readonly MenuNode[]): MenuNode[] {
  const view = nodes.find((node) => node.submenu?.some((child) => child.id === 'view-arrange'))
  expect(view).toBeDefined()
  return view?.submenu ?? []
}

/** Notation courte d'un sous-menu : « — » pour un séparateur, sinon « commande : libellé ». */
function outline(nodes: readonly MenuNode[] | undefined): string[] {
  return (nodes ?? []).map((node) =>
    node.type === 'separator' ? '—' : `${node.command ?? node.role ?? node.id ?? '?'} : ${node.label}`
  )
}

describe('menu de l’application — structure', () => {
  it('1. même structure dans les trois langues, sans aucune fonction', () => {
    for (const devTools of [false, true]) {
      const reference = withoutLabels(menuTemplate('fr', { devTools }))
      for (const lang of LANGS) {
        const tree = menuTemplate(lang, { devTools })
        expect(withoutLabels(tree)).toEqual(reference)
        // Aucune fonction ni valeur spéciale : l'arbre survit tel quel à JSON.
        expect(JSON.parse(JSON.stringify(tree))).toEqual(tree)
      }
    }
  })

  it('module pur : aucun import d’electron', () => {
    const source = readFileSync(resolve(__dirname, '..', 'src/main/menuText.ts'), 'utf8')
    expect(source).not.toMatch(/from\s+['"]electron['"]/)
    expect(source).not.toMatch(/require\(\s*['"]electron['"]\s*\)/)
  })

  it('2. aucun libellé vide ; rien n’est resté en français en anglais ni en polonais', () => {
    for (const lang of LANGS) {
      for (const devTools of [false, true]) {
        for (const node of walk(menuTemplate(lang, { devTools }))) {
          if (node.type === 'separator') {
            expect(node.label).toBeUndefined()
            continue
          }
          expect(typeof node.label, JSON.stringify(node)).toBe('string')
          expect((node.label ?? '').trim(), JSON.stringify(node)).not.toBe('')
        }
      }
    }
    const top = (lang: WindowLang): string[] => menuTemplate(lang, { devTools: true }).map((node) => node.label ?? '')
    expect(top('fr')).toEqual(['Fichier', 'Édition', 'Affichage', 'Outils', 'Aide'])
    for (const lang of ['en', 'pl'] as const) {
      top(lang).forEach((label, index) => expect(label).not.toBe(top('fr')[index]))
    }
    // Mêmes entrées dans les trois tables (un libellé oublié se verrait au typecheck, mais pas un
    // libellé en trop).
    for (const lang of LANGS) {
      expect(Object.keys(MENU_TEXT[lang]).sort()).toEqual(Object.keys(MENU_TEXT.fr).sort())
      expect(Object.keys(MENU_TEXT[lang].arrangeModes).sort()).toEqual([...ARRANGE_MODES].sort())
    }
  })
})

describe('menu de l’application — « Affichage ▸ Ranger ▸ »', () => {
  it('3. construit depuis ARRANGE_MODES, masqué, séparateur masqué, aucun accélérateur', () => {
    for (const lang of LANGS) {
      for (const devTools of [false, true]) {
        const view = viewMenu(menuTemplate(lang, { devTools }))
        const index = view.findIndex((node) => node.id === 'view-arrange')
        const arrange = view[index]
        expect(arrange.label).toBe(MENU_TEXT[lang].arrange)
        expect(arrange.visible).toBe(false)
        expect(arrange.accelerator).toBeUndefined()
        expect(arrange.command).toBeUndefined()
        const submenu = arrange.submenu ?? []
        // T-0019 : les modes, puis un trait (sans id ni libellé) avant chaque mode de
        // ARRANGE_SEPARATOR_BEFORE (« Désencombrer »). Aucune option (ni tranche, ni aperçu).
        const modes = submenu.filter((node) => node.type !== 'separator')
        expect(modes.map((node) => node.command)).toEqual(ARRANGE_MODES.map((mode) => 'auto-arrange:' + mode))
        expect(modes.map((node) => node.label)).toEqual(ARRANGE_MODES.map((mode) => MENU_TEXT[lang].arrangeModes[mode]))
        const separators = submenu.flatMap((node, at) => (node.type === 'separator' ? [at] : []))
        expect(separators).toEqual(
          [...ARRANGE_SEPARATOR_BEFORE].map((mode) => submenu.findIndex((node) => node.command === 'auto-arrange:' + mode) - 1)
        )
        for (const at of separators) expect(submenu[at]).toEqual({ type: 'separator' })
        for (const node of submenu) {
          expect(node.accelerator).toBeUndefined()
          expect(node.submenu).toBeUndefined()
        }
        expect(view[index + 1]).toEqual({ id: 'view-arrange-sep', type: 'separator', visible: false })
        // Ids uniques dans tout le menu (getMenuItemById en dépend).
        const ids = walk(menuTemplate(lang, { devTools }))
          .map((node) => node.id)
          .filter((id): id is string => id !== undefined)
        expect(new Set(ids).size).toBe(ids.length)
        expect(ids.sort()).toEqual(['view-arrange', 'view-arrange-sep'])
      }
    }
  })
})

describe('menu de l’application — libellés partagés avec le renderer', () => {
  it('4. égaux aux clés des dictionnaires, dans les trois langues', () => {
    for (const lang of LANGS) {
      const dict = DICTS[lang]
      const tree = menuTemplate(lang, { devTools: true })
      expect(byCommand(tree, 'export-trace').label).toBe(dict['export.trace'] + '…')
      expect(byCommand(tree, 'import-trace').label).toBe(dict['home.import'] + '…')
      expect(byCommand(tree, 'import-csv').label).toBe(dict['csv.menuImport'])
      expect(byCommand(tree, 'export-csv').label).toBe(dict['csv.menuExport'])
      expect(byCommand(tree, 'open-settings').label).toBe(dict['settings.title'] + '…')
      expect(byRole(tree, 'undo').label).toBe(dict['shortcut.undo'])
      expect(byRole(tree, 'redo').label).toBe(dict['shortcut.redo'])
      expect(byRole(tree, 'copy').label).toBe(dict['common.copy'])
      expect(MENU_TEXT[lang].arrange).toBe(dict['arrange.button'])
      for (const mode of ARRANGE_MODES) {
        expect(MENU_TEXT[lang].arrangeModes[mode]).toBe(dict[`arrange.mode.${mode}` as MessageKey])
        expect(byCommand(tree, `auto-arrange:${mode}`).label).toBe(dict[`arrange.mode.${mode}` as MessageKey])
      }
      expect(byCommand(tree, 'open-market').label).toBe(dict['toolbar.market'] + '…')
      expect(MENU_TEXT[lang].market).toBe(dict['toolbar.market'] + '…')
      expect(byCommand(tree, 'about').label).toBe(dict['settings.tabAbout'])
      // T-0017 : Aide › « Nouveautés 2.0 » = titre de la fenêtre du renderer, au caractère près.
      expect(byCommand(tree, 'open-whats-new').label).toBe(dict['onboarding.whatsNew.title'])
      expect(MENU_TEXT[lang].whatsNew).toBe(dict['onboarding.whatsNew.title'])
    }
  })

  it('« Outils » et « Market… » : les mots que cite le tutoriel', () => {
    expect([MENU_TEXT.fr.tools, MENU_TEXT.en.tools, MENU_TEXT.pl.tools]).toEqual(['Outils', 'Tools', 'Narzędzia'])
    for (const lang of LANGS) {
      expect(MENU_TEXT[lang].market).toBe('Market…')
      // Un seul caractère « … » (U+2026), jamais trois points.
      expect(MENU_TEXT[lang].market.endsWith('…')).toBe(true)
      expect(MENU_TEXT[lang].market).not.toContain('...')
    }
  })
})

describe('menu de l’application — accélérateurs, ordre et rôles inchangés', () => {
  // Relevés dans src/main/menu.ts AVANT la traduction (v1.9 + « Nouvelle fenêtre » de la v2.0).
  const ACCELERATORS: Array<[string, string]> = [
    ['new-window', 'CmdOrCtrl+Shift+N'],
    ['export-trace', 'CmdOrCtrl+E'],
    ['export-png', 'CmdOrCtrl+Shift+E'],
    ['import-trace', 'CmdOrCtrl+O'],
    ['import-csv', 'CmdOrCtrl+Shift+I'],
    ['open-settings', 'CmdOrCtrl+,']
  ]

  it('5. mêmes couples (commande, accélérateur) dans les trois langues', () => {
    for (const lang of LANGS) {
      for (const devTools of [false, true]) {
        const pairs = walk(menuTemplate(lang, { devTools }))
          .filter((node) => node.accelerator !== undefined)
          .map((node) => [node.command ?? node.role ?? '?', node.accelerator])
        expect(pairs).toEqual(ACCELERATORS)
      }
    }
  })

  it('5. le menu français est celui d’avant, entrée par entrée (plus le menu Aide)', () => {
    const tree = menuTemplate('fr', { devTools: true })
    expect(tree.map((node) => node.label)).toEqual(['Fichier', 'Édition', 'Affichage', 'Outils', 'Aide'])
    expect(outline(tree[0].submenu)).toEqual([
      'new-window : Nouvelle fenêtre',
      '—',
      'export-trace : Exporter le tableau (.trace)…',
      'export-png : Exporter en PNG…',
      'import-trace : Importer un fichier .trace…',
      '—',
      'import-csv : Importer un CSV…',
      'export-csv : Exporter en CSV…',
      '—',
      'open-settings : Paramètres…',
      '—',
      'quit : Quitter'
    ])
    expect(outline(tree[1].submenu)).toEqual([
      'undo : Annuler',
      'redo : Rétablir',
      '—',
      'cut : Couper',
      'copy : Copier',
      'paste : Coller',
      'selectAll : Tout sélectionner'
    ])
    expect(outline(tree[2].submenu)).toEqual([
      'view-arrange : Ranger',
      '—',
      'resetZoom : Taille réelle',
      'zoomIn : Zoom avant',
      'zoomOut : Zoom arrière',
      '—',
      'togglefullscreen : Plein écran',
      '—',
      'toggleDevTools : Outils de développement'
    ])
    expect(outline(tree[2].submenu?.[0].submenu)).toEqual([
      'auto-arrange:smart : Intelligent',
      'auto-arrange:links : Par liens',
      'auto-arrange:type : Par type et famille de fichier',
      'auto-arrange:added : Par date de mise sur le tableau',
      'auto-arrange:event : Par date de l’événement',
      'auto-arrange:grid : En grille',
      '—',
      'auto-arrange:declutter : Désencombrer'
    ])
    expect(outline(tree[3].submenu)).toEqual(['open-market : Market…'])
    expect(outline(tree[4].submenu)).toEqual([
      'open-whats-new : Nouveautés 2.0',
      '—',
      'help:modules : Guide des modules',
      'help:market : Guide du Market',
      'help:addons : Guide des add-ons',
      '—',
      'help:report : Signaler un problème…',
      '—',
      'about : À propos'
    ])
  })
})

describe('menu de l’application — outils de développement', () => {
  it('6. présents avec devTools: true, absents avec false', () => {
    for (const lang of LANGS) {
      const withTools = menuTemplate(lang, { devTools: true })
      const devTools = byRole(withTools, 'toggleDevTools')
      expect(devTools.label).toBe(MENU_TEXT[lang].devTools)
      const view = viewMenu(withTools)
      expect(view[view.length - 1]).toBe(devTools)
      expect(view[view.length - 2]).toEqual({ type: 'separator' })

      const without = menuTemplate(lang, { devTools: false })
      expect(walk(without).some((node) => node.role === 'toggleDevTools')).toBe(false)
      const plainView = viewMenu(without)
      expect(plainView[plainView.length - 1].role).toBe('togglefullscreen')
      expect(plainView).toHaveLength(view.length - 2)
    }
  })
})

describe('menu de l’application — Aide', () => {
  it('7. « Nouveautés 2.0 », trois guides, « Signaler un problème… », « À propos », dans cet ordre', () => {
    for (const lang of LANGS) {
      const tree = menuTemplate(lang, { devTools: true })
      const help = tree[tree.length - 1]
      expect(help.label).toBe(MENU_TEXT[lang].help)
      expect((help.submenu ?? []).map((node) => (node.type === 'separator' ? '—' : node.command))).toEqual([
        'open-whats-new',
        '—',
        'help:modules',
        'help:market',
        'help:addons',
        '—',
        'help:report',
        '—',
        'about'
      ])
      // T-0017 : une seule entrée « Nouveautés 2.0 » dans tout le menu, dans le menu Aide, sans
      // accélérateur ni sous-menu, libellé sans « … » (elle ouvre une fenêtre d'information,
      // comme « À propos »).
      const whatsNew = walk(tree).filter((node) => node.command === 'open-whats-new')
      expect(whatsNew).toHaveLength(1)
      expect(help.submenu?.[0]).toEqual({ label: MENU_TEXT[lang].whatsNew, command: 'open-whats-new' })
      expect(MENU_TEXT[lang].whatsNew.endsWith('…')).toBe(false)
      expect(MENU_TEXT[lang].whatsNew).toContain('2.0')
      // Le menu Aide ne relaie au renderer que « Nouveautés 2.0 » : le reste est local.
      for (const node of help.submenu ?? []) {
        if (node.command === undefined) continue
        expect(isHelpCommand(node.command) || node.command === 'about' || node.command === 'open-whats-new').toBe(
          true
        )
      }
    }
    expect([MENU_TEXT.fr.whatsNew, MENU_TEXT.en.whatsNew, MENU_TEXT.pl.whatsNew]).toEqual([
      'Nouveautés 2.0',
      'What’s new in 2.0',
      'Nowości w wersji 2.0'
    ])
    // Apostrophe typographique (U+2019), jamais l'apostrophe droite.
    expect(MENU_TEXT.en.whatsNew).toContain(String.fromCharCode(0x2019))
    expect(MENU_TEXT.en.whatsNew).not.toContain("'")
    // Les guides n'existent qu'en français : les libellés anglais et polonais le disent.
    for (const key of ['helpModules', 'helpMarket', 'helpAddons'] as const) {
      expect(MENU_TEXT.fr[key]).not.toContain('(')
      expect(MENU_TEXT.en[key].endsWith(' (in French)')).toBe(true)
      expect(MENU_TEXT.pl[key].endsWith(' (po francusku)')).toBe(true)
    }
    // Liste publique des tickets : SECURITY.md demande de ne pas y signaler une faille.
    for (const lang of LANGS) {
      expect(MENU_TEXT[lang].helpReport).not.toMatch(/faille|sécurité|securit|vuln|bezpiecz|podatn/i)
      expect(MENU_TEXT[lang].helpReport.endsWith('…')).toBe(true)
    }
  })

  it('7. adresses : constantes https sur github.com, sous REPO_URL ; les guides existent', () => {
    expect(Object.isFrozen(HELP_LINKS)).toBe(true)
    expect(Object.keys(HELP_LINKS).sort()).toEqual(['addons', 'market', 'modules', 'report'])
    for (const url of Object.values(HELP_LINKS)) {
      const parsed = new URL(url)
      expect(parsed.protocol).toBe('https:')
      expect(parsed.hostname).toBe('github.com')
      expect(url.startsWith(REPO_URL + '/')).toBe(true)
      // Déjà sous la forme que rend normalizeExternalUrl (href) : rien n'est réécrit au clic.
      expect(parsed.href).toBe(url)
    }
    expect(HELP_LINKS.report).toBe(REPO_URL + '/issues')
    const guides = [HELP_LINKS.modules, HELP_LINKS.market, HELP_LINKS.addons].map((url) =>
      url.slice(url.indexOf('/docs/') + 1)
    )
    expect(guides).toEqual(['docs/MODULES.fr.md', 'docs/MARKET.fr.md', 'docs/ADDONS.fr.md'])
    for (const file of guides) {
      expect(existsSync(resolve(__dirname, '..', file)), `fichier manquant : ${file}`).toBe(true)
    }
    for (const url of Object.values(HELP_LINKS)) {
      expect(url.startsWith(REPO_URL + '/blob/main/docs/') || url === REPO_URL + '/issues').toBe(true)
    }
  })

  it('7. chaque commande d’aide du menu a son adresse ; rien d’autre n’est une commande d’aide', () => {
    const tree = menuTemplate('fr', { devTools: true })
    const helpCommands = walk(tree)
      .map((node) => node.command)
      .filter((command): command is MenuCommand => command !== undefined && isHelpCommand(command))
    expect(helpCommands).toEqual(['help:modules', 'help:market', 'help:addons', 'help:report'])
    expect(helpLink('help:modules')).toBe(HELP_LINKS.modules)
    expect(helpLink('help:market')).toBe(HELP_LINKS.market)
    expect(helpLink('help:addons')).toBe(HELP_LINKS.addons)
    expect(helpLink('help:report')).toBe(HELP_LINKS.report)
    for (const forged of [
      'help:',
      'help:constructor',
      'help:__proto__',
      'help:toString',
      'open-market',
      'open-whats-new',
      'about'
    ]) {
      expect(isHelpCommand(forged), forged).toBe(false)
    }
  })
})

describe('tutoriel et menu d’accord', () => {
  it('8. l’étape « modules » cite le chemin du menu natif avec ses libellés exacts, dans chaque langue', () => {
    const step = TUTORIAL_STEPS.find((s) => s.id === 'modules')
    expect(step).toBeDefined()
    if (!step) return
    const paths = new Set<string>()
    for (const lang of LANGS) {
      const text = DICTS[lang][step.textKey]
      const path = `${MENU_TEXT[lang].tools} → ${MENU_TEXT[lang].market}`
      expect(text, lang).toContain(path)
      paths.add(path)
    }
    // Rien n'est resté en français dans les autres langues.
    expect(paths.size).toBe(LANGS.length)
  })
})

describe('dialogue « À propos »', () => {
  it('9. le détail donne la version et ne promet plus « restent sur votre poste »', () => {
    const details = new Set<string>()
    for (const lang of LANGS) {
      const about = aboutText(lang, '9.8.7')
      expect(about.title).toContain('COSINT')
      expect(about.message).toBe('COSINT')
      expect(about.detail).toContain('9.8.7')
      expect(about.detail).not.toContain('restent sur votre poste')
      expect(about.detail).not.toContain('les données restent')
      details.add(about.detail)
    }
    expect(details.size).toBe(3)
    expect(aboutText('fr', '2.0.0')).toEqual({
      title: 'À propos de COSINT',
      message: 'COSINT',
      detail:
        'Version 2.0.0\nAucune télémétrie. Vos tableaux restent sur les postes des participants ; une recherche en ligne interroge des sites tiers.'
    })
    // Les trois langues disent la même chose : les tableaux restent sur les postes de TOUS les
    // participants, et une recherche EN LIGNE (pas seulement « de module ») interroge des tiers.
    expect(aboutText('en', '2.0.0').detail).toBe(
      'Version 2.0.0\nNo telemetry. Your boards stay on the participants’ computers; an online search queries third-party sites.'
    )
    expect(aboutText('pl', '2.0.0').detail).toBe(
      'Wersja 2.0.0\nBrak telemetrii. Twoje tablice pozostają na komputerach uczestników; wyszukiwanie online odpytuje zewnętrzne witryny.'
    )
    // L'exception est nommée dans chaque langue : les sites tiers.
    expect(aboutText('en', '2.0.0').detail).toContain('third-party sites')
    expect(aboutText('pl', '2.0.0').detail).toContain('zewnętrzne witryny')
    expect(aboutText('en', '2.0.0').detail.startsWith('Version 2.0.0\n')).toBe(true)
    expect(aboutText('pl', '2.0.0').detail.startsWith('Wersja 2.0.0\n')).toBe(true)
  })
})
