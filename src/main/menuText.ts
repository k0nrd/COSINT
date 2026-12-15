/**
 * v2.0 (T-0009, constats I5 et C3) — Textes et STRUCTURE du menu de l'application, dans les
 * trois langues de l'interface, et menu Aide.
 *
 * Module PUR (aucun import d'electron) : le menu y est décrit sans aucune fonction
 * (`MenuNode`, avec une `command` qui dit ce que fait l'entrée) ; `menu.ts` le traduit en
 * modèle Electron et y branche les clics. Les tests le chargent sous Node sans rien simuler
 * (tests/menuTemplate.test.ts).
 *
 * Pourquoi recopier les libellés au lieu d'importer l'i18n du renderer : tsconfig.node.json ne
 * compile que src/main, src/preload et src/shared, sans le DOM ; importer src/renderer/src/i18n
 * ici y ferait entrer du code de navigateur. Les libellés partagés avec le renderer (« Ranger »
 * et ses modes, « Paramètres », « Market »…) sont donc recopiés, et un test vérifie qu'ils sont
 * identiques dans les trois langues.
 *
 * Attention : « Outils → Market… » est cité par le tutoriel (étape des modules). Changer
 * `tools` ou `market` casse le test qui relie le tutoriel au menu.
 */
import {
  ARRANGE_MODES,
  ARRANGE_SEPARATOR_BEFORE,
  type ArrangeMenuAction,
  type ArrangeModeId
} from '../shared/arrangeModes'
import type { WindowLang } from './windowsCore'

/** Rôles natifs employés par ce menu (sous-ensemble des rôles d'Electron). */
export type MenuRole =
  | 'quit'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'resetZoom'
  | 'zoomIn'
  | 'zoomOut'
  | 'togglefullscreen'
  | 'toggleDevTools'

/**
 * Les 8 actions relayées au renderer de la fenêtre visée (`menu:action`), hors « Ranger ».
 * `open-whats-new` (T-0017) : Aide › « Nouveautés 2.0 », ignorée par le renderer pour un
 * visiteur et sans profil.
 */
export type RelayedMenuAction =
  | 'export-trace'
  | 'export-png'
  | 'import-trace'
  | 'open-settings'
  | 'import-csv'
  | 'export-csv'
  | 'open-market'
  | 'open-whats-new'

/** Les pages ouvertes par le menu Aide. */
export type HelpTopic = 'modules' | 'market' | 'addons' | 'report'

/** Commande d'une entrée du menu Aide, traitée par le processus principal (navigateur du système). */
export type HelpCommand = `help:${HelpTopic}`

/**
 * Ce que fait une entrée : une action relayée au renderer, un mode de « Ranger », ou une
 * commande locale du processus principal (nouvelle fenêtre, « À propos », menu Aide).
 */
export type MenuCommand = RelayedMenuAction | ArrangeMenuAction | 'new-window' | 'about' | HelpCommand

/** Une entrée du menu, sans aucune fonction : `menu.ts` y ajoute le clic selon `command`. */
export interface MenuNode {
  id?: string
  label?: string
  role?: MenuRole
  type?: 'separator'
  accelerator?: string
  visible?: boolean
  submenu?: MenuNode[]
  command?: MenuCommand
}

/** Libellés du menu, pour une langue. */
export interface MenuLabels {
  file: string
  newWindow: string
  exportTrace: string
  exportPng: string
  importTrace: string
  importCsv: string
  exportCsv: string
  settings: string
  quit: string
  edit: string
  undo: string
  redo: string
  cut: string
  copy: string
  paste: string
  selectAll: string
  view: string
  /** = `arrange.button` du renderer. */
  arrange: string
  /** = `arrange.mode.<mode>` du renderer. Un mode ajouté à ARRANGE_MODES doit être traduit ici. */
  arrangeModes: Record<ArrangeModeId, string>
  resetZoom: string
  zoomIn: string
  zoomOut: string
  fullScreen: string
  devTools: string
  /** Cité par le tutoriel (« Outils → Market… ») : ne pas changer seul. */
  tools: string
  /** = `toolbar.market` + « … ». Cité par le tutoriel. */
  market: string
  help: string
  /**
   * = `onboarding.whatsNew.title` du renderer, au caractère près (apostrophe ’ en anglais), sans
   * « … » (comme « À propos »). Le « 2.0 » est écrit en dur : une version suivante prendra un
   * libellé neuf, ici et dans le renderer.
   */
  whatsNew: string
  helpModules: string
  helpMarket: string
  helpAddons: string
  /** Mène à la liste publique des tickets : jamais « faille » ni « sécurité » (voir SECURITY.md). */
  helpReport: string
  /** = `settings.tabAbout` du renderer. */
  about: string
}

/**
 * Libellés, par langue. Le français est celui du menu de la v1.9 (au caractère près). Les
 * guides n'existent qu'en français : les libellés anglais et polonais le disent.
 */
export const MENU_TEXT: Readonly<Record<WindowLang, MenuLabels>> = {
  fr: {
    file: 'Fichier',
    newWindow: 'Nouvelle fenêtre',
    exportTrace: 'Exporter le tableau (.trace)…',
    exportPng: 'Exporter en PNG…',
    importTrace: 'Importer un fichier .trace…',
    importCsv: 'Importer un CSV…',
    exportCsv: 'Exporter en CSV…',
    settings: 'Paramètres…',
    quit: 'Quitter',
    edit: 'Édition',
    undo: 'Annuler',
    redo: 'Rétablir',
    cut: 'Couper',
    copy: 'Copier',
    paste: 'Coller',
    selectAll: 'Tout sélectionner',
    view: 'Affichage',
    arrange: 'Ranger',
    arrangeModes: {
      smart: 'Intelligent',
      links: 'Par liens',
      type: 'Par type et famille de fichier',
      added: 'Par date de mise sur le tableau',
      // T-0019 : apostrophe typographique ’, comme `arrange.mode.event` (i18n/parts/arrange.ts).
      event: 'Par date de l’événement',
      grid: 'En grille',
      declutter: 'Désencombrer'
    },
    resetZoom: 'Taille réelle',
    zoomIn: 'Zoom avant',
    zoomOut: 'Zoom arrière',
    fullScreen: 'Plein écran',
    devTools: 'Outils de développement',
    tools: 'Outils',
    market: 'Market…',
    help: 'Aide',
    whatsNew: 'Nouveautés 2.0',
    helpModules: 'Guide des modules',
    helpMarket: 'Guide du Market',
    helpAddons: 'Guide des add-ons',
    helpReport: 'Signaler un problème…',
    about: 'À propos'
  },
  en: {
    file: 'File',
    newWindow: 'New window',
    exportTrace: 'Export the board (.trace)…',
    exportPng: 'Export as PNG…',
    importTrace: 'Import a .trace file…',
    importCsv: 'Import a CSV…',
    exportCsv: 'Export as CSV…',
    settings: 'Settings…',
    // « Exit » : la convention de Windows (et le libellé qu'Electron donne au rôle quit sous win32).
    quit: 'Exit',
    edit: 'Edit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    view: 'View',
    arrange: 'Arrange',
    arrangeModes: {
      smart: 'Smart',
      links: 'By links',
      type: 'By type and file family',
      added: 'By date added to the board',
      event: 'By event date',
      grid: 'In a grid',
      declutter: 'Declutter'
    },
    resetZoom: 'Actual size',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fullScreen: 'Full screen',
    devTools: 'Developer tools',
    tools: 'Tools',
    market: 'Market…',
    help: 'Help',
    whatsNew: 'What’s new in 2.0',
    helpModules: 'Modules guide (in French)',
    helpMarket: 'Market guide (in French)',
    helpAddons: 'Add-ons guide (in French)',
    helpReport: 'Report a problem…',
    about: 'About'
  },
  pl: {
    file: 'Plik',
    newWindow: 'Nowe okno',
    exportTrace: 'Eksportuj tablicę (.trace)…',
    exportPng: 'Eksportuj do PNG…',
    importTrace: 'Importuj plik .trace…',
    importCsv: 'Importuj CSV…',
    exportCsv: 'Eksportuj do CSV…',
    settings: 'Ustawienia…',
    quit: 'Zakończ',
    edit: 'Edycja',
    undo: 'Cofnij',
    redo: 'Ponów',
    cut: 'Wytnij',
    copy: 'Kopiuj',
    paste: 'Wklej',
    selectAll: 'Zaznacz wszystko',
    view: 'Widok',
    arrange: 'Uporządkuj',
    arrangeModes: {
      smart: 'Inteligentnie',
      links: 'Według połączeń',
      type: 'Według typu i rodzaju pliku',
      added: 'Według daty dodania do tablicy',
      event: 'Według daty wydarzenia',
      grid: 'W siatce',
      declutter: 'Rozsuń nakładające się'
    },
    resetZoom: 'Rzeczywisty rozmiar',
    zoomIn: 'Powiększ',
    zoomOut: 'Pomniejsz',
    fullScreen: 'Pełny ekran',
    devTools: 'Narzędzia deweloperskie',
    tools: 'Narzędzia',
    market: 'Market…',
    help: 'Pomoc',
    whatsNew: 'Nowości w wersji 2.0',
    helpModules: 'Przewodnik po modułach (po francusku)',
    helpMarket: 'Przewodnik po Markecie (po francusku)',
    helpAddons: 'Przewodnik po dodatkach (po francusku)',
    helpReport: 'Zgłoś problem…',
    about: 'O programie'
  }
}

/**
 * Adresses du menu Aide : des CONSTANTES en https, sur le dépôt public (même forme que
 * DEPLOY_GUIDE_URLS, src/renderer/src/lib/project.ts). Ouvertes dans le navigateur du système,
 * jamais contactées par l'application. Les guides n'existent qu'en français ; leurs liens ne
 * répondent qu'une fois la 2.0 publiée sur GitHub.
 */
export const HELP_LINKS: Readonly<Record<HelpTopic, string>> = Object.freeze({
  modules: 'https://github.com/k0nrd/COSINT/blob/main/docs/MODULES.fr.md',
  market: 'https://github.com/k0nrd/COSINT/blob/main/docs/MARKET.fr.md',
  addons: 'https://github.com/k0nrd/COSINT/blob/main/docs/ADDONS.fr.md',
  report: 'https://github.com/k0nrd/COSINT/issues'
})

const HELP_PREFIX = 'help:'

/** Vrai pour une commande du menu Aide qui a une adresse (lecture sans le prototype). */
export function isHelpCommand(command: string): command is HelpCommand {
  return (
    typeof command === 'string' &&
    command.startsWith(HELP_PREFIX) &&
    Object.hasOwn(HELP_LINKS, command.slice(HELP_PREFIX.length))
  )
}

/** 'help:market' → l'adresse du guide du Market. */
export function helpLink(command: HelpCommand): string {
  return HELP_LINKS[command.slice(HELP_PREFIX.length) as HelpTopic]
}

/**
 * Modèle du menu de l'application. Même structure dans les trois langues : seuls les libellés
 * changent. Ordre, rôles et accélérateurs sont ceux de la v1.9 ; « Outils de développement »
 * n'apparaît que si `devTools` est vrai (application non empaquetée).
 */
export function menuTemplate(lang: WindowLang, options: { devTools: boolean }): MenuNode[] {
  const text = MENU_TEXT[lang]
  const separator = (): MenuNode => ({ type: 'separator' })

  const file: MenuNode = {
    label: text.file,
    submenu: [
      // Une autre fenêtre de la MÊME application (même profil, mêmes données), pour ouvrir
      // plusieurs tableaux côte à côte. Relancer COSINT fait la même chose.
      { label: text.newWindow, accelerator: 'CmdOrCtrl+Shift+N', command: 'new-window' },
      separator(),
      { label: text.exportTrace, accelerator: 'CmdOrCtrl+E', command: 'export-trace' },
      { label: text.exportPng, accelerator: 'CmdOrCtrl+Shift+E', command: 'export-png' },
      { label: text.importTrace, accelerator: 'CmdOrCtrl+O', command: 'import-trace' },
      separator(),
      { label: text.importCsv, accelerator: 'CmdOrCtrl+Shift+I', command: 'import-csv' },
      { label: text.exportCsv, command: 'export-csv' },
      separator(),
      { label: text.settings, accelerator: 'CmdOrCtrl+,', command: 'open-settings' },
      separator(),
      { role: 'quit', label: text.quit }
    ]
  }

  // Ces rôles ne servent qu'aux champs texte ; l'annuler/rétablir du canvas est géré au
  // clavier par le renderer.
  const edit: MenuNode = {
    label: text.edit,
    submenu: [
      { role: 'undo', label: text.undo },
      { role: 'redo', label: text.redo },
      separator(),
      { role: 'cut', label: text.cut },
      { role: 'copy', label: text.copy },
      { role: 'paste', label: text.paste },
      { role: 'selectAll', label: text.selectAll }
    ]
  }

  // Les 7 modes, dans l'ordre partagé ; un trait avant « Désencombrer » (ARRANGE_SEPARATOR_BEFORE),
  // SANS id ni libellé (les ids du menu restent 'view-arrange' et 'view-arrange-sep'). Aucune
  // option ici : ni tranche, ni case « Aperçu » (elle ne se règle que dans le menu ▾, mais
  // s'applique aussi aux modes lancés d'ici).
  const arrangeModes = ARRANGE_MODES.flatMap((mode): MenuNode[] => {
    const command: ArrangeMenuAction = `auto-arrange:${mode}`
    const item: MenuNode = { label: text.arrangeModes[mode], command }
    return ARRANGE_SEPARATOR_BEFORE.has(mode) ? [separator(), item] : [item]
  })

  const viewSubmenu: MenuNode[] = [
    // Rangement automatique « Ranger ▸ ». Sans accélérateur : le raccourci (Ctrl+Maj+L par
    // défaut, réassignable, mode Intelligent) est géré par le renderer ; un accélérateur natif
    // le court-circuiterait. Masqué tant que la fenêtre visée n'a pas déclaré un tableau ouvert
    // en édition (`menu:arrange-allowed`, menu.ts).
    { id: 'view-arrange', label: text.arrange, visible: false, submenu: arrangeModes },
    { id: 'view-arrange-sep', type: 'separator', visible: false },
    { role: 'resetZoom', label: text.resetZoom },
    { role: 'zoomIn', label: text.zoomIn },
    { role: 'zoomOut', label: text.zoomOut },
    separator(),
    { role: 'togglefullscreen', label: text.fullScreen }
  ]
  if (options.devTools) {
    viewSubmenu.push(separator(), { role: 'toggleDevTools', label: text.devTools })
  }
  const view: MenuNode = { label: text.view, submenu: viewSubmenu }

  // Modules OSINT (moteur Python local) : tout se gère dans le Market (add-ons et modules
  // réunis, création d'un module, environnement Python).
  const tools: MenuNode = {
    label: text.tools,
    submenu: [{ label: text.market, command: 'open-market' }]
  }

  // Menu Aide (C3) : « Nouveautés 2.0 », guides, signalement d'un problème, « À propos ».
  // « Nouveautés 2.0 » (T-0017) est la seule entrée relayée au renderer de la fenêtre visée
  // (`open-whats-new`), qui ouvre sa fenêtre des nouveautés ; sans accélérateur. Les liens
  // s'ouvrent depuis le processus principal, « À propos » aussi : rien d'autre n'est envoyé.
  const help: MenuNode = {
    label: text.help,
    submenu: [
      { label: text.whatsNew, command: 'open-whats-new' },
      separator(),
      { label: text.helpModules, command: 'help:modules' },
      { label: text.helpMarket, command: 'help:market' },
      { label: text.helpAddons, command: 'help:addons' },
      separator(),
      { label: text.helpReport, command: 'help:report' },
      separator(),
      { label: text.about, command: 'about' }
    ]
  }

  return [file, edit, view, tools, help]
}

/** Contenu du dialogue « À propos ». */
export interface AboutText {
  title: string
  message: string
  detail: string
}

/**
 * Textes du dialogue « À propos ». Le détail ne promet plus que « les données restent sur
 * votre poste » : c'est faux depuis les modules (une recherche en ligne interroge des sites
 * tiers). « En ligne » et non « de module » : les add-ons contactent aussi des tiers, et deux
 * modules sont hors ligne. « Les postes des participants » (et non « votre poste ») : ceux de
 * tous les participants au tableau, comme « the participants’ computers » en anglais.
 */
const ABOUT: Readonly<Record<WindowLang, { title: string; version: string; privacy: string }>> = {
  fr: {
    title: 'À propos de COSINT',
    version: 'Version',
    privacy:
      'Aucune télémétrie. Vos tableaux restent sur les postes des participants ; une recherche en ligne interroge des sites tiers.'
  },
  en: {
    title: 'About COSINT',
    version: 'Version',
    privacy:
      'No telemetry. Your boards stay on the participants’ computers; an online search queries third-party sites.'
  },
  pl: {
    title: 'O programie COSINT',
    version: 'Wersja',
    privacy:
      'Brak telemetrii. Twoje tablice pozostają na komputerach uczestników; wyszukiwanie online odpytuje zewnętrzne witryny.'
  }
}

/** Titre, message et détail du dialogue « À propos », avec le numéro de version. */
export function aboutText(lang: WindowLang, version: string): AboutText {
  const text = ABOUT[lang]
  return {
    title: text.title,
    message: 'COSINT',
    detail: `${text.version} ${version}\n${text.privacy}`
  }
}
