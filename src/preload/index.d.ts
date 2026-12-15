/** Types du pont preload, visibles du renderer via `window.cosint`. */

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

export interface SaveResult {
  saved: boolean
  path?: string
  /** Absent si annulation par l'utilisateur ; défini en cas d'échec réel. */
  error?: 'invalid' | 'write'
}

export type OpenResult =
  | { json: string; path: string }
  | { canceled: true }
  | { error: 'too-large' | 'read' }

/** Ouverture d'un fichier texte (CSV) avec encodage détecté (§1 v1.7). */
export type OpenTextResult =
  | { text: string; path: string; encoding: string }
  | { canceled: true }
  | { error: 'too-large' | 'read' }

/** v2.0 (plusieurs fenêtres) : état commun changé par une AUTRE fenêtre, à relire. */
export type SharedScope = 'env' | 'modules' | 'addons'

/** État des mises à jour automatiques (v1.3, §5). */
export type UpdateStatus =
  | { state: 'available'; version: string }
  | { state: 'downloaded'; version: string }

export interface CosintApi {
  openExternal: (url: string) => Promise<boolean>
  /** v2.0 (T-0017) : ouvre le THIRD_PARTY.md livré (canal sans argument `app:open-licenses`) ;
   * false si le fichier manque ou si rien n'a pu être ouvert. */
  openLicenses: () => Promise<boolean>
  copyText: (text: string) => Promise<boolean>
  /** Copie une image (data-URL) dans le presse-papiers système (§2 v1.8.1). */
  copyImage: (dataUrl: string, text?: string) => Promise<boolean>
  /** §1 v1.9 : glisse une image (data-URL PNG) hors de l'application (fichier temporaire). */
  startImageDrag: (dataUrl: string, name: string) => Promise<boolean>
  getVersion: () => Promise<string>
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void
  installUpdate: () => Promise<void>
  /** Autorise (ou non) la vérification de mise à jour GitHub (§réseau v1.7.1). */
  setUpdateCheck: (enabled: boolean) => Promise<void>
  saveTrace: (defaultName: string, json: string) => Promise<SaveResult>
  openTrace: () => Promise<OpenResult>
  savePng: (defaultName: string, dataUrl: string) => Promise<SaveResult>
  saveReport: (defaultName: string, markdown: string) => Promise<SaveResult>
  saveCsv: (defaultName: string, csv: string) => Promise<SaveResult>
  /** §5 v1.9 : enregistre une pièce jointe importée (fichier de tout type). */
  saveAttachment: (defaultName: string, dataUrl: string) => Promise<SaveResult>
  openCsv: () => Promise<OpenTextResult>
  /** §1 v1.8.7 : profil d'organisation (.cosint-org) — export/import. */
  saveOrgProfile: (defaultName: string, json: string) => Promise<SaveResult>
  openOrgProfile: () => Promise<OpenResult>
  /** §1 v1.8.9 : découverte du serveur de signalisation sur le réseau local. */
  checkServer: (host: string, port: number, expectedId: string) => Promise<boolean>
  discoverServer: (port: number, expectedId: string) => Promise<{ host: string; port: number } | null>
  // ——— v2.0 : modules OSINT Python ———
  modulesStatus(): Promise<ModulesStatus>
  modulesSetup(): Promise<ModulesStatus>
  modulesPickPython(): Promise<ModulesStatus>
  modulesList(refresh?: boolean): Promise<ModuleInfo[]>
  modulesLookup(req: LookupRequest): Promise<{ runId: string } | { error: ModuleRunError }>
  modulesCancel(runId: string): Promise<boolean>
  onModuleEvent(cb: (e: ModuleEvent) => void): () => void
  modulesCreate(req: NewModuleRequest): Promise<NewModuleResult>
  modulesLint(slug: string): Promise<{ ok: boolean; issues: ModuleLintIssue[] }>
  modulesOpenFolder(slug?: string): Promise<boolean>
  modulesSetNetworkAllowed(allowed: boolean): Promise<void>
  /** Photos de profil d'une recherche terminée : octets vérifiés par le main (jamais une adresse à charger). */
  modulesFetchPhotos(req: PhotoRequest): Promise<PhotoFetchResult>
  /** Interrompt les téléchargements de photos de cette fenêtre. */
  modulesCancelPhotos(): Promise<boolean>
  // ——— Market des modules (catalogue local, aucun chemin transmis) ———
  modulesMarketList(): Promise<MarketListResult>
  modulesMarketInstall(slug: string): Promise<MarketOpResult>
  /** Met à jour, ou répare une installation modifiée ; `lang` = langue du dialogue natif. */
  modulesMarketUpdate(slug: string, lang: MarketLang): Promise<MarketOpResult>
  /** Désinstalle (Market) ou supprime (personnel). */
  modulesDelete(slug: string, lang: MarketLang): Promise<MarketOpResult>
  /** Dossier choisi par un dialogue du processus principal. */
  modulesImportFolder(lang: MarketLang): Promise<MarketImportResult>
  // ——— v2.0 : add-ons (outils externes du catalogue) ———
  addonsList(): Promise<AddonInfo[]>
  addonsInstall(id: string, lang?: AddonLang): Promise<AddonInstallResult>
  addonsCancelInstall(id: string): Promise<boolean>
  addonsUninstall(id: string, lang?: AddonLang): Promise<AddonUninstallResult>
  addonsSetConsent(id: string, accepted: boolean, lang?: AddonLang): Promise<{ consent: boolean }>
  addonsRun(req: AddonRunRequest): Promise<AddonRunResult>
  addonsRunImage(req: AddonRunImageRequest): Promise<AddonRunResult>
  addonsRunFile(req: AddonRunFileRequest): Promise<AddonRunFileResult>
  // ——— v2.0 : une application, plusieurs fenêtres ———
  /** Ouvre une autre fenêtre de l'application (même profil, mêmes données). */
  newWindow(): Promise<boolean>
  /** v2.0 (T-0018) : bilan d'un lot de recherches (que des entiers) ; false = refusé ou fenêtre au premier plan. */
  notifyLookupDone(notice: LookupDoneNotice): Promise<boolean>
  /** Réserve un tableau pour cette fenêtre ; false = ouvert ailleurs (dialogue natif déjà affiché). */
  claimBoard(boardId: string, lang?: 'fr' | 'en' | 'pl'): Promise<boolean>
  /** true si aucune autre fenêtre n'a ce tableau ouvert (avant suppression). */
  checkBoardFree(boardId: string, lang?: 'fr' | 'en' | 'pl'): Promise<boolean>
  releaseBoard(boardId: string): Promise<boolean>
  onSharedChanged(callback: (scope: SharedScope) => void): () => void
  /** Affiche (true) ou masque le sous-menu natif « Affichage ▸ Ranger » pour CETTE fenêtre. */
  setArrangeMenuAllowed: (allowed: boolean) => Promise<boolean>
  /** Langue de l'interface pour les textes natifs du processus principal (menu, journal) ; faux si la valeur est refusée. */
  setAppLocale: (lang: 'fr' | 'en' | 'pl') => Promise<boolean>
  /** v2.0 (L4) : écrit une erreur du renderer dans le journal local (déjà masquée ; le principal revérifie). */
  logRendererError: (report: RendererErrorReport) => Promise<boolean>
  onMenuAction: (callback: (action: MenuAction) => void) => () => void
}

declare global {
  interface Window {
    cosint: CosintApi
  }
}

export {}
