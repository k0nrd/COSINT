/**
 * Preload strict (§8) : seul ce pont minimal est exposé au renderer.
 * contextIsolation: true, sandbox: true — aucun accès Node côté renderer.
 */
import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  LookupRequest,
  ModuleEvent,
  ModuleInfo,
  ModuleLintIssue,
  ModuleRunError,
  ModulesStatus,
  NewModuleRequest,
  NewModuleResult
} from '../shared/cosintModules'
import type {
  MarketImportResult,
  MarketLang,
  MarketListResult,
  MarketOpResult
} from '../shared/moduleMarket'
import type { PhotoFetchResult, PhotoRequest } from '../shared/profilePhotos'
import type {
  AddonInfo,
  AddonInstallResult,
  AddonLang,
  AddonRunFileRequest,
  AddonRunFileResult,
  AddonRunImageRequest,
  AddonRunRequest,
  AddonRunResult,
  AddonUninstallResult
} from '../shared/addons/types'
import type { ArrangeMenuAction } from '../shared/arrangeModes'
import type { RendererErrorReport } from '../shared/errorReport'
import type { LookupDoneNotice } from '../shared/lookupNotice'

export type MenuAction =
  | 'export-trace'
  | 'export-png'
  | 'import-trace'
  | 'open-settings'
  | 'import-csv'
  | 'export-csv'
  | 'open-market'
  /** v2.0 (T-0017) : Aide › Nouveautés 2.0. */
  | 'open-whats-new'
  | ArrangeMenuAction

type SaveResult = { saved: boolean; path?: string; error?: 'invalid' | 'write' }
type OpenResult =
  | { json: string; path: string }
  | { canceled: true }
  | { error: 'too-large' | 'read' }
type OpenTextResult =
  | { text: string; path: string; encoding: string }
  | { canceled: true }
  | { error: 'too-large' | 'read' }

/** v2.0 (plusieurs fenêtres) : état commun changé par une AUTRE fenêtre, à relire. */
export type SharedScope = 'env' | 'modules' | 'addons'

/** Langue des dialogues natifs du processus principal. */
type NativeLang = 'fr' | 'en' | 'pl'

/** État des mises à jour automatiques relayé par le main (v1.3, §5). */
export type UpdateStatus =
  | { state: 'available'; version: string }
  | { state: 'downloaded'; version: string }

const api = {
  /** Ouvre une URL http(s) dans le navigateur externe — jamais dans l'app (§8).
   * L'URL est normalisée côté main (préfixe https:// si absent, §4). */
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('app:open-external', url),

  /** v2.0 (T-0017) : ouvre le THIRD_PARTY.md livré avec l'application (Paramètres › À propos).
   * Aucun argument : le main choisit seul le fichier. false si le fichier manque ou si rien
   * n'a pu être ouvert ni montré dans son dossier. */
  openLicenses: (): Promise<boolean> => ipcRenderer.invoke('app:open-licenses'),

  /** Copie un texte dans le presse-papiers via le processus principal (§2). */
  copyText: (text: string): Promise<boolean> => ipcRenderer.invoke('app:copy-text', text),

  /** Copie une IMAGE (data-URL) dans le presse-papiers système (§2 v1.8.1), pour la
   * coller dans un autre document. `text` optionnel = fragment COSINT posé en plus
   * (le collage dans l'appli garde la pleine fidélité). */
  copyImage: (dataUrl: string, text?: string): Promise<boolean> =>
    ipcRenderer.invoke('app:copy-image', { dataUrl, text }),

  /** §1 v1.9 : glisser une image HORS de l'application (bureau, autre logiciel). Le
   * main écrit un PNG temporaire (nom assaini) puis lance le glisser natif. */
  startImageDrag: (dataUrl: string, name: string): Promise<boolean> =>
    ipcRenderer.invoke('app:start-image-drag', { dataUrl, name }),

  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),

  /** Abonnement à l'état des mises à jour automatiques (§5). v2.0 : une fenêtre ouverte
   * APRÈS l'annonce reçoit d'emblée le dernier état connu (demandé à l'abonnement). */
  onUpdateStatus: (callback: (status: UpdateStatus) => void): (() => void) => {
    let active = true
    let received = false
    const listener = (_event: IpcRendererEvent, status: UpdateStatus): void => {
      received = true
      callback(status)
    }
    ipcRenderer.on('update:status', listener)
    void ipcRenderer
      .invoke('update:get-status')
      .then((status: UpdateStatus | null) => {
        // Un état arrivé entre-temps par l'abonnement est plus récent : il prime.
        if (active && !received && status) callback(status)
      })
      .catch(() => undefined)
    return () => {
      active = false
      ipcRenderer.removeListener('update:status', listener)
    }
  },

  /** Redémarre l'application pour installer la mise à jour téléchargée (§5). */
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),

  /** Politique de vérification des mises à jour (§réseau v1.7.1) : la
   * vérification GitHub n'est lancée que si le renderer l'autorise (en 100 % local,
   * tant que la case reste cochée). Sans appel, AUCUNE requête n'est émise. */
  setUpdateCheck: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('update:set-check', enabled),

  /** Dialogue « Enregistrer sous » pour un fichier .trace. */
  saveTrace: (defaultName: string, json: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-trace', { defaultName, json }),

  /** Dialogue « Ouvrir » pour un fichier .trace. */
  openTrace: (): Promise<OpenResult> => ipcRenderer.invoke('file:open-trace'),

  /** Dialogue « Enregistrer sous » pour l'export PNG (data-URL). */
  savePng: (defaultName: string, dataUrl: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-png', { defaultName, dataUrl }),

  /** Dialogue « Enregistrer sous » pour le rapport des sources (Markdown). */
  saveReport: (defaultName: string, markdown: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-report', { defaultName, markdown }),

  /** Dialogue « Enregistrer sous » pour un export CSV (§1 v1.7). */
  saveCsv: (defaultName: string, csv: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-csv', { defaultName, csv }),

  /** §5 v1.9 : Dialogue « Enregistrer sous » pour une pièce jointe importée
   * (fichier de tout type MIME, transmis en data-URL base64). */
  saveAttachment: (defaultName: string, dataUrl: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-attachment', { defaultName, dataUrl }),

  /** Dialogue « Ouvrir » pour un fichier CSV (encodage détecté côté main). */
  openCsv: (): Promise<OpenTextResult> => ipcRenderer.invoke('file:open-csv'),

  /** §1 v1.8.7 : Dialogue « Enregistrer sous » pour un profil d'organisation (.cosint-org). */
  saveOrgProfile: (defaultName: string, json: string): Promise<SaveResult> =>
    ipcRenderer.invoke('file:save-org-profile', { defaultName, json }),

  /** §1 v1.8.7 : Dialogue « Ouvrir » pour un profil d'organisation (.cosint-org). */
  openOrgProfile: (): Promise<OpenResult> => ipcRenderer.invoke('file:open-org-profile'),

  /** §1 v1.8.9 : le serveur attendu répond-il à cette adresse, avec la bonne identité ?
   * `expectedId` est une empreinte NON RÉVERSIBLE dérivée du jeton — jamais le jeton. */
  checkServer: (host: string, port: number, expectedId: string): Promise<boolean> =>
    ipcRenderer.invoke('net:check-server', { host, port, expectedId }),

  /** §1 v1.8.9 : retrouve le serveur sur le réseau local (adresse changée par DHCP).
   * Balaie les sous-réseaux PRIVÉS de cette machine, sur le seul port configuré. */
  discoverServer: (port: number, expectedId: string): Promise<{ host: string; port: number } | null> =>
    ipcRenderer.invoke('net:discover-server', { port, expectedId }),

  // ——— v2.0 : modules OSINT Python (src/main/modules.ts) ———
  // Aucun chemin n'est transmis au main : dossiers et interpréteurs y sont résolus.

  /** État de l'environnement Python (interpréteur, dépendances, réseau autorisé). */
  modulesStatus: (): Promise<ModulesStatus> => ipcRenderer.invoke('modules:status'),

  /** Crée l'environnement géré (venv + dépendances) ; progression sur onModuleEvent (runId 'setup'). */
  modulesSetup: (): Promise<ModulesStatus> => ipcRenderer.invoke('modules:setup'),

  /** Dialogue (côté main) pour choisir un interpréteur Python ≥ 3.11. */
  modulesPickPython: (): Promise<ModulesStatus> => ipcRenderer.invoke('modules:pick-python'),

  /** Modules découverts (mis en cache côté main ; `refresh` force une relecture). */
  modulesList: (refresh?: boolean): Promise<ModuleInfo[]> =>
    ipcRenderer.invoke('modules:list', refresh === true),

  /** Lance une recherche ; le résultat arrive par onModuleEvent (même runId). */
  modulesLookup: (req: LookupRequest): Promise<{ runId: string } | { error: ModuleRunError }> =>
    ipcRenderer.invoke('modules:lookup', req),

  /** Annule une recherche en cours (ou l'installation : runId 'setup'). */
  modulesCancel: (runId: string): Promise<boolean> => ipcRenderer.invoke('modules:cancel', runId),

  /** Abonnement aux événements des modules (progression, rapport, erreur). */
  onModuleEvent: (callback: (event: ModuleEvent) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: ModuleEvent): void => callback(payload)
    ipcRenderer.on('modules:event', listener)
    return () => ipcRenderer.removeListener('modules:event', listener)
  },

  /** Crée un module utilisateur (gabarit d'URL) dans le dossier des modules utilisateur. */
  modulesCreate: (req: NewModuleRequest): Promise<NewModuleResult> =>
    ipcRenderer.invoke('modules:create', req),

  /** Contrôle statique d'un module (dossier résolu côté main à partir du slug). */
  modulesLint: (slug: string): Promise<{ ok: boolean; issues: ModuleLintIssue[] }> =>
    ipcRenderer.invoke('modules:lint', slug),

  /** Ouvre le dossier des modules utilisateur, ou celui d'un module utilisateur. */
  modulesOpenFolder: (slug?: string): Promise<boolean> =>
    ipcRenderer.invoke('modules:open-folder', slug),

  /** Politique réseau (§réseau v1.7.1) : sans `true` explicite, aucune recherche. */
  modulesSetNetworkAllowed: (allowed: boolean): Promise<void> =>
    ipcRenderer.invoke('modules:set-network-allowed', allowed),

  /**
   * Photos de profil trouvées par une recherche terminée (runId) : le main ne télécharge que
   * des adresses de SON rapport, pour cette fenêtre, une seule fois, et rend des OCTETS
   * vérifiés (jamais une adresse à charger). Refusé en « 100 % local ».
   */
  modulesFetchPhotos: (req: PhotoRequest): Promise<PhotoFetchResult> =>
    ipcRenderer.invoke('modules:fetch-photos', req),

  /** Interrompt les téléchargements de photos de CETTE fenêtre (réglage décoché). */
  modulesCancelPhotos: (): Promise<boolean> => ipcRenderer.invoke('modules:cancel-photos'),

  // ——— Market des modules (src/main/moduleMarket.ts) ———
  // Catalogue LOCAL livré avec l'application : aucun téléchargement. Aucun chemin n'est
  // transmis : un slug, et la langue des dialogues natifs (confirmation, consentement).

  /** Modules livrés, du catalogue et personnels, avec leur état ; fonctionne sans Python. */
  modulesMarketList: (): Promise<MarketListResult> => ipcRenderer.invoke('modules:market-list'),

  /** Installe un module du catalogue (copie vérifiée vers le dossier des modules utilisateur). */
  modulesMarketInstall: (slug: string): Promise<MarketOpResult> =>
    ipcRenderer.invoke('modules:market-install', { slug }),

  /** Met à jour un module installé, ou répare une installation modifiée (confirmation native). */
  modulesMarketUpdate: (slug: string, lang: MarketLang): Promise<MarketOpResult> =>
    ipcRenderer.invoke('modules:market-update', { slug, lang }),

  /** Désinstalle un module du Market ou supprime un module personnel (confirmation native). */
  modulesDelete: (slug: string, lang: MarketLang): Promise<MarketOpResult> =>
    ipcRenderer.invoke('modules:delete', { slug, lang }),

  /** Importe un dossier de module choisi dans un dialogue du main (contrôle + consentement). */
  modulesImportFolder: (lang: MarketLang): Promise<MarketImportResult> =>
    ipcRenderer.invoke('modules:import-folder', { lang }),

  // ——— v2.0 : add-ons (outils externes du catalogue, src/main/addons.ts) ———
  // Aucun chemin ni commande transmis : seul un id du catalogue est accepté.
  // Progression d'installation et résultats d'exécution : onModuleEvent
  // (runId 'addon-install:<id>' pour l'installation ; runId rendu par addonsRun*).
  // Annulation d'une exécution : modulesCancel(runId).

  /** État de chaque add-on du catalogue (installé, consentement, taille, problème). */
  addonsList: (): Promise<AddonInfo[]> => ipcRenderer.invoke('addons:list'),

  /** Installe (ou met à jour) un add-on ; dialogue de consentement natif si nécessaire. */
  addonsInstall: (id: string, lang?: AddonLang): Promise<AddonInstallResult> =>
    ipcRenderer.invoke('addons:install', id, lang),

  /** Annule l'installation en cours de cet add-on. */
  addonsCancelInstall: (id: string): Promise<boolean> => ipcRenderer.invoke('addons:cancel-install', id),

  /** Désinstalle (dialogue de confirmation natif) et retire le consentement. */
  addonsUninstall: (id: string, lang?: AddonLang): Promise<AddonUninstallResult> =>
    ipcRenderer.invoke('addons:uninstall', id, lang),

  /** true → dialogue de consentement natif (le renderer ne peut pas le forger) ; false → retrait. */
  addonsSetConsent: (id: string, accepted: boolean, lang?: AddonLang): Promise<{ consent: boolean }> =>
    ipcRenderer.invoke('addons:set-consent', id, accepted, lang),

  /** Lance un add-on à entrée texte sur une cible (un clic explicite = un add-on). */
  addonsRun: (req: AddonRunRequest): Promise<AddonRunResult> => ipcRenderer.invoke('addons:run', req),

  /** Lance un add-on à entrée image sur les OCTETS de l'image (≤ 50 Mo). */
  addonsRunImage: (req: AddonRunImageRequest): Promise<AddonRunResult> =>
    ipcRenderer.invoke('addons:run-image', req),

  /**
   * « Analyser un fichier… » : le MAIN ouvre le dialogue natif et choisit le fichier ;
   * seul l'id part d'ici, seul le NOM du fichier revient (jamais le chemin).
   */
  addonsRunFile: (req: AddonRunFileRequest): Promise<AddonRunFileResult> =>
    ipcRenderer.invoke('addons:run-file', { id: req.id, lang: req.lang }),

  // ——— v2.0 : une application, plusieurs fenêtres (src/main/windows.ts) ———

  /** Ouvre une AUTRE fenêtre de l'application (même profil, mêmes données). */
  newWindow: (): Promise<boolean> => ipcRenderer.invoke('window:new'),

  /**
   * v2.0 (T-0018, L10) : fin d'un lot de recherches. Le bilan ne porte QUE des entiers
   * (src/shared/lookupNotice.ts) ; le principal le revérifie, fait clignoter CETTE fenêtre
   * si elle n'est pas au premier plan et fabrique lui-même le texte de la notification.
   * false : bilan refusé, fenêtre au premier plan, ou limiteur.
   */
  notifyLookupDone: (notice: LookupDoneNotice): Promise<boolean> =>
    ipcRenderer.invoke('window:lookup-done', notice),

  /**
   * Réserve un tableau pour CETTE fenêtre avant de l'ouvrir. false : il est ouvert dans
   * une autre fenêtre — le processus principal l'a déjà dit (dialogue natif, avec le
   * bouton qui amène à cette fenêtre) ; ne pas l'ouvrir.
   */
  claimBoard: (boardId: string, lang?: NativeLang): Promise<boolean> =>
    ipcRenderer.invoke('boards:claim', { boardId, intent: 'open', lang }),

  /** Avant « Supprimer de ce poste » : true si aucune AUTRE fenêtre n'a ce tableau ouvert. */
  checkBoardFree: (boardId: string, lang?: NativeLang): Promise<boolean> =>
    ipcRenderer.invoke('boards:claim', { boardId, intent: 'delete', lang }),

  /** Rend un tableau réservé (retour à l'accueil, changement de tableau). */
  releaseBoard: (boardId: string): Promise<boolean> => ipcRenderer.invoke('boards:release', boardId),

  /** Une autre fenêtre a changé un état commun (environnement, modules, add-ons). */
  onSharedChanged: (callback: (scope: SharedScope) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, scope: SharedScope): void => callback(scope)
    ipcRenderer.on('shared:changed', listener)
    return () => ipcRenderer.removeListener('shared:changed', listener)
  },

  /** Affiche (true) ou masque le sous-menu natif « Affichage ▸ Ranger » pour CETTE fenêtre. */
  setArrangeMenuAllowed: (allowed: boolean): Promise<boolean> =>
    ipcRenderer.invoke('menu:arrange-allowed', allowed === true),

  /**
   * Langue de l'interface, transmise au processus principal pour ses textes natifs (menu,
   * journal de préparation). Le main n'accepte que 'fr', 'en' ou 'pl' (faux sinon) et ne
   * reconstruit le menu que si la langue change. Nom distinct de `setLocale` de `@/i18n`.
   */
  setAppLocale: (lang: NativeLang): Promise<boolean> => ipcRenderer.invoke('app:set-locale', lang),

  /** v2.0 (L4) : écrit une erreur du renderer dans le journal local (déjà masquée ; le principal revérifie). */
  logRendererError: (report: RendererErrorReport): Promise<boolean> =>
    ipcRenderer.invoke('app:log-renderer-error', report),

  /** Abonnement aux actions du menu applicatif ; retourne le désabonnement. */
  onMenuAction: (callback: (action: MenuAction) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, action: MenuAction): void => callback(action)
    ipcRenderer.on('menu:action', listener)
    return () => ipcRenderer.removeListener('menu:action', listener)
  }
}

export type CosintApi = typeof api

contextBridge.exposeInMainWorld('cosint', api)
