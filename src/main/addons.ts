/**
 * v2.0 — Add-ons : installation, désinstallation, consentement et exécution des
 * outils OSINT externes du catalogue (src/shared/addonCatalog.ts).
 *
 * Règles (mêmes que modules.ts) :
 *  - toute entrée du renderer est `unknown` et validée ; AUCUN chemin ni commande
 *    n'en provient : l'entrée est résolue par id/slug, chaque chemin calculé ici ;
 *  - spawn SANS shell via runCli (argv seulement, minimalEnv + HOME isolé, délai,
 *    plafonds, annulation, arbre tué sous Windows) ;
 *  - échec fermé : en mode « 100 % local », ni installation ni exécution ;
 *  - jamais lancé par « Tous les modules », la sélection ou une exécution
 *    automatique : uniquement un clic explicite (une requête = un add-on) ;
 *  - au plus ADDON_LIMITS.maxConcurrentRuns exécution(s) d'add-on à la fois ;
 *  - consentement détenu par le MAIN (dialogue natif), clé
 *    sha256(id|version|risk|notice.fr) ; add-on « intrusive » : case à cocher
 *    obligatoire + confirmation à chaque exécution (« ne plus demander » ne vaut
 *    que 12 heures : la confirmation porte le rappel « adresse IP / VPN »).
 *
 * Les exécutions sont enregistrées dans la table `runs` de modules.ts :
 * `modules:cancel`, le passage en 100 % local et `will-quit` les interrompent.
 * L'installation publie sa progression sur `modules:event` (runId
 * 'addon-install:<id>') et s'annule par `modules:cancel('addon-install:<id>')`.
 */
import { BrowserWindow, app, dialog, ipcMain, net } from 'electron'
import type { WebContents } from 'electron'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ADDON_CATALOG,
  ADDON_LIMITS,
  addonById,
  addonBySlug,
  addonPlatformKey,
  addonSourceRequirementText,
  buildAddonArgv,
  buildAddonPipArgv,
  buildAddonSourcePipArgv,
  buildAddonVersionCheckArgv,
  canonicalPackageName,
  checkLockText,
  isAddonLang,
  isAllowedSourceUrl,
  lockSubsetText,
  normalizeAddonTarget,
  validateAddonImageRunRequest,
  validateAddonRunRequest,
  type AddonBinaryAsset,
  type AddonBinaryInstall,
  type AddonCatalogEntry,
  type AddonInfo,
  type AddonInstallError,
  type AddonInstallResult,
  type AddonLang,
  type AddonPipInstall,
  type AddonPlatform,
  type AddonRunError,
  type AddonRunResult,
  type AddonUninstallResult,
  type ImageExtension,
  type PyVersion
} from '../shared/addonCatalog'
import { addonRunVerdict, buildAddonReport, runAddonParser } from '../shared/addonParsers'
import {
  applyCounterCheck,
  buildCounterCheckArgv,
  counterCheckHits,
  counterCheckVerdicts,
  impossibleUsername,
  planCounterCheck
} from '../shared/addons/counterCheck'
import type { AddonParseResult, VerificationState, VerificationSummary } from '../shared/addons/types'
import { OPSEC_ACK_TTL_MS } from '../shared/opsecNotice'
import { notifySharedChanged } from './windows'
import {
  createProgressLimiter,
  isPathInside,
  type LookupRequest,
  type ModuleEvent,
  type ModuleKind,
  type ModuleRunError
} from '../shared/cosintModules'
import {
  addonCommand,
  addonConsentKey,
  addonHomeDirs,
  addonInstallState,
  addonNeedsReinstall,
  addonPaths,
  addonRunEnv,
  addonRunHome,
  addonsRoot,
  classifyPipError,
  collectOutputFiles,
  consentFile,
  dirSize,
  executableExists,
  expectedDigest,
  hasValidConsent,
  isProcessAlive,
  lastLine,
  lockFileDigest,
  OWNER_MARKER,
  parseTarGz,
  parseZip,
  pathExists,
  readAddonState,
  readConsents,
  readSmallBytes,
  removeTree,
  stagingDir,
  sweepAddonLeftovers,
  sweepWorkDirs,
  venvFailureHint,
  WORK_DIR_PREFIX,
  writeAddonState,
  writeAddonHomeFiles,
  writeArchiveFiles,
  writeConsents,
  writeInputImage,
  writeOwnerMarker,
  type ArchiveResult,
  type SweepOptions
} from './addonsCore'
import { minimalEnv, pythonExecutableInVenv, runCli, type RunCliResult } from './cosintCli'
import { checkInputFile, copyInputFile } from './addonsFileRun'
import { rememberRunPhotos } from './profilePhotos'
import {
  fileRunExtension,
  fileRunLabel,
  validateAddonFileRunRequest,
  type AddonRunFileResult
} from '../shared/addonCatalog'

/** Dépendances fournies par modules.ts (aucun import circulaire). */
export interface AddonDeps {
  getUserData: () => string
  /** Dossier des verrous pip (resources/addons/locks ou <dépôt>/addons/locks). */
  getLocksDir: () => string
  isNetworkAllowed: () => boolean
  isQuitting: () => boolean
  /** Table partagée des exécutions (modules + add-ons). */
  runs: Map<string, AbortController>
  maxConcurrentRuns: number
  /** Premier Python SYSTÈME (jamais le venv géré) dans [min, maxExclusive). */
  findSystemPython: (
    min: PyVersion,
    maxExclusive: PyVersion | null,
    signal: AbortSignal
  ) => Promise<
    | { ok: true; exe: string; args: string[]; version: string }
    | {
        ok: false
        problem: 'python-missing' | 'python-too-old' | 'python-too-new'
        /** Version du Python trouvé (hors plage) et plage acceptée, quand elles sont connues. */
        version?: string | null
        range?: string
      }
  >
}

const VENV_TIMEOUT_MS = 180_000
const PIP_TIMEOUT_MS = 15 * 60_000
const SMOKE_TIMEOUT_MS = 60_000
/** Téléchargement d'un binaire : durée totale maximale et silence maximal du serveur. */
const DOWNLOAD_TOTAL_TIMEOUT_MS = 10 * 60_000
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
/** Fermeture : attente maximale de la fin des exécutions/installations interrompues. */
const QUIT_GRACE_MS = 3_000
/** Dossier de travail SANS marqueur : supprimé au démarrage s'il a plus de 10 min. */
const UNMARKED_LEFTOVER_AGE_MS = 10 * 60_000
const INSTALL_PREFIX = 'addon-install:'

let deps: AddonDeps | null = null
/** Installations en cours : id → contrôleur. */
const installs = new Map<string, AbortController>()
/**
 * Désinstallations en cours (id) : du clic confirmé à la fin de la suppression. Tant
 * qu'un id y figure, ni installation, ni exécution, ni autre désinstallation de cet add-on.
 */
const uninstalling = new Set<string>()
/** Exécutions d'add-on en cours : runId → id. */
const activeRuns = new Map<string, string>()
/** Dossiers de préparation / de travail utilisés par CE processus (jamais balayés). */
const liveDirs = new Set<string>()
/** Installations et exécutions dont le nettoyage n'est pas terminé (attendues à la fermeture). */
const teardowns = new Set<Promise<unknown>>()
let quitWaited = false

function track<T>(promise: Promise<T>): Promise<T> {
  teardowns.add(promise)
  void promise.then(
    () => teardowns.delete(promise),
    () => teardowns.delete(promise)
  )
  return promise
}

function sweepOptions(): SweepOptions {
  return {
    keep: liveDirs,
    selfPid: process.pid,
    isAlive: isProcessAlive,
    now: Date.now(),
    unmarkedMinAgeMs: UNMARKED_LEFTOVER_AGE_MS
  }
}
/**
 * Confirmations « ne plus demander pendant cette session » : clé de consentement → instant
 * où la case a été cochée. Une case cochée ne vaut que OPSEC_ACK_TTL_MS (12 heures, la
 * durée du rappel « adresse IP / VPN » des autres recherches) : un add-on intrusif n'a pas
 * le dialogue de la fenêtre, sa confirmation native est son SEUL rappel. Dans une
 * application laissée ouverte, elle revient donc au moins toutes les 12 heures.
 */
const sessionSkip = new Map<string, number>()

/** La case « ne plus demander » cochée pour cette clé vaut-elle encore ? (expirée : oubliée) */
function sessionSkipValid(key: string, now: number): boolean {
  const at = sessionSkip.get(key)
  if (at === undefined) return false
  // Horloge reculée (instant dans le futur) : traité comme expiré, la confirmation revient.
  if (now >= at && now - at < OPSEC_ACK_TTL_MS) return true
  sessionSkip.delete(key)
  return false
}
/** Taille sur disque mise en cache : id → octets. */
const sizeCache = new Map<string, number>()

function d(): AddonDeps {
  if (!deps) throw new Error('addons not initialised')
  return deps
}

function platformKey(): AddonPlatform | null {
  return addonPlatformKey(process.platform, process.arch)
}

function binaryAsset(entry: AddonCatalogEntry): AddonBinaryAsset | null {
  if (entry.install.type !== 'binary') return null
  const key = platformKey()
  return key ? entry.install.assets[key] ?? null : null
}

function sendEvent(sender: WebContents, payload: ModuleEvent): void {
  try {
    if (!sender.isDestroyed()) sender.send('modules:event', payload)
  } catch {
    // fenêtre fermée
  }
}

function windowOf(sender: WebContents): BrowserWindow | null {
  try {
    return BrowserWindow.fromWebContents(sender)
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────
// Textes des dialogues natifs (le main n'a pas accès à l'i18n du renderer).
// ─────────────────────────────────────────────────────────────────────

const TEXT = {
  fr: {
    consentTitle: 'Add-on tiers — consentement',
    accept: 'Accepter et installer',
    acceptOnly: 'Accepter',
    cancel: 'Annuler',
    intrusiveCheck: "J'ai compris que cet outil est intrusif et j'assume son usage dans mon cadre légal",
    license: 'Licence',
    repo: 'Source',
    contacts: 'Contacte',
    size: 'Taille approximative',
    risk: 'Risque',
    risks: { passive: 'passif', active: 'actif', intrusive: 'INTRUSIF' },
    runTitle: "Confirmer l'exécution",
    runMessage: (name: string, target: string) => `${name} va être lancé sur « ${target} ».`,
    run: 'Lancer',
    skip: 'Ne plus demander pendant cette session (12 heures au plus)',
    uninstallTitle: "Désinstaller l'add-on",
    uninstallMessage: (name: string) => `Désinstaller ${name} et supprimer ses fichiers ?`,
    uninstall: 'Désinstaller',
    fileTitle: (name: string) => `${name} — analyser un fichier`,
    fileFilter: 'Fichiers pris en charge',
    reinstall: 'installation inutilisable (Python ou exécutable disparu) : réinstallez cet add-on',
    opsec:
      'Part de votre adresse IP : chaque service interrogé peut l’enregistrer. Enquête sensible ou à risque : activez un VPN avant de lancer. COSINT n’anonymise rien.',
    opsecVpn:
      'Il faut un VPN qui couvre tout l’ordinateur : une extension de navigateur ne protège pas COSINT. Un VPN masque votre adresse IP ; il ne masque pas la valeur recherchée aux services interrogés.'
  },
  en: {
    consentTitle: 'Third-party add-on — consent',
    accept: 'Accept and install',
    acceptOnly: 'Accept',
    cancel: 'Cancel',
    intrusiveCheck: 'I understand this tool is intrusive and I take responsibility for its use within my legal framework',
    license: 'Licence',
    repo: 'Source',
    contacts: 'Contacts',
    size: 'Approximate size',
    risk: 'Risk',
    risks: { passive: 'passive', active: 'active', intrusive: 'INTRUSIVE' },
    runTitle: 'Confirm run',
    runMessage: (name: string, target: string) => `${name} will be run on “${target}”.`,
    run: 'Run',
    skip: 'Do not ask again this session (12 hours at most)',
    uninstallTitle: 'Uninstall add-on',
    uninstallMessage: (name: string) => `Uninstall ${name} and delete its files?`,
    uninstall: 'Uninstall',
    fileTitle: (name: string) => `${name} — analyse a file`,
    fileFilter: 'Supported files',
    reinstall: 'installation no longer usable (Python or executable is gone): reinstall this add-on',
    opsec:
      'Leaves from your own IP address: every service contacted can log it. Sensitive or at-risk investigation: turn on a VPN first. COSINT does not anonymise anything.',
    opsecVpn:
      'It must be a VPN that covers the whole computer: a browser extension does not protect COSINT. A VPN hides your IP address; it does not hide the searched value from the services contacted.'
  },
  pl: {
    consentTitle: 'Dodatek zewnętrzny — zgoda',
    accept: 'Akceptuj i zainstaluj',
    acceptOnly: 'Akceptuj',
    cancel: 'Anuluj',
    intrusiveCheck: 'Rozumiem, że to narzędzie jest inwazyjne, i biorę odpowiedzialność za jego użycie w moich ramach prawnych',
    license: 'Licencja',
    repo: 'Źródło',
    contacts: 'Odpytuje',
    size: 'Przybliżony rozmiar',
    risk: 'Ryzyko',
    risks: { passive: 'pasywne', active: 'aktywne', intrusive: 'INWAZYJNE' },
    runTitle: 'Potwierdź uruchomienie',
    runMessage: (name: string, target: string) => `${name} zostanie uruchomiony dla „${target}”.`,
    run: 'Uruchom',
    skip: 'Nie pytaj ponownie w tej sesji (najwyżej przez 12 godzin)',
    uninstallTitle: 'Odinstaluj dodatek',
    uninstallMessage: (name: string) => `Odinstalować ${name} i usunąć jego pliki?`,
    uninstall: 'Odinstaluj',
    fileTitle: (name: string) => `${name} — analizuj plik`,
    fileFilter: 'Obsługiwane pliki',
    reinstall: 'instalacja nie nadaje się do użycia (brak Pythona lub pliku wykonywalnego): zainstaluj ten dodatek ponownie',
    opsec:
      'Wychodzi z Twojego adresu IP: każda odpytywana usługa może go zapisać. Dochodzenie wrażliwe lub ryzykowne: najpierw włącz VPN. COSINT niczego nie anonimizuje.',
    opsecVpn:
      'Musi to być VPN obejmujący cały komputer: rozszerzenie przeglądarki nie chroni COSINT. VPN ukrywa Twój adres IP; nie ukrywa wyszukiwanej wartości przed odpytywanymi usługami.'
  }
} as const

async function showBox(
  sender: WebContents,
  options: Electron.MessageBoxOptions
): Promise<Electron.MessageBoxReturnValue> {
  const win = windowOf(sender)
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
}

/**
 * Rappel « adresse IP / VPN » (ligne permanente, même texte que `modules.opsec.line` du
 * renderer) ajouté à la fin du détail d'un dialogue natif quand l'entrée le demande
 * (`opsecNotice` strictement true). `entry.notice` n'est jamais modifié : il entre dans la
 * clé de consentement, le changer annulerait tous les consentements déjà donnés.
 */
function withOpsecLine(detail: string, entry: AddonCatalogEntry, lang: AddonLang): string {
  return entry.opsecNotice === true ? `${detail}\n\n${TEXT[lang].opsec}` : detail
}

/**
 * Détail de la confirmation d'exécution d'un add-on intrusif (pur ; exporté pour les tests).
 * Cette confirmation est le SEUL rappel « adresse IP / VPN » d'un add-on intrusif (le
 * dialogue de la fenêtre lui est épargné pour ne jamais en montrer deux de suite) : après
 * la ligne permanente, elle porte donc aussi les deux phrases du dialogue (`body3`) qui
 * disent ce qu'un VPN couvre et ce qu'il ne masque pas.
 */
export function addonRunConfirmDetail(entry: AddonCatalogEntry, lang: AddonLang): string {
  const detail = withOpsecLine(`${entry.contacts[lang]}\n\n${entry.notice[lang]}`, entry, lang)
  return entry.opsecNotice === true ? `${detail}\n\n${TEXT[lang].opsecVpn}` : detail
}

/** Détail du dialogue de consentement (pur ; exporté pour les tests). */
export function addonConsentDetail(entry: AddonCatalogEntry, lang: AddonLang): string {
  const t = TEXT[lang]
  const detail = [
    entry.notice[lang],
    '',
    `${t.risk} : ${t.risks[entry.risk]}`,
    `${t.contacts} : ${entry.contacts[lang]}`,
    `${t.license} : ${entry.license}`,
    `${t.repo} : ${entry.repo}`,
    `${t.size} : ≈ ${entry.approxSizeMb} Mo`
  ].join('\n')
  return withOpsecLine(detail, entry, lang)
}

/** Dialogue de consentement (authoritatif). true si accepté (case cochée si intrusif). */
async function askConsent(sender: WebContents, entry: AddonCatalogEntry, lang: AddonLang, installing: boolean): Promise<boolean> {
  const t = TEXT[lang]
  const intrusive = entry.risk === 'intrusive'
  const detail = addonConsentDetail(entry, lang)
  const res = await showBox(sender, {
    type: intrusive ? 'warning' : 'info',
    title: t.consentTitle,
    message: `${entry.name} ${entry.version}`,
    detail,
    buttons: [installing ? t.accept : t.acceptOnly, t.cancel],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    ...(intrusive ? { checkboxLabel: t.intrusiveCheck, checkboxChecked: false } : {})
  })
  return res.response === 0 && (!intrusive || res.checkboxChecked)
}

async function storeConsent(entry: AddonCatalogEntry, granted: boolean): Promise<void> {
  const userData = d().getUserData()
  await mkdir(addonsRoot(userData), { recursive: true })
  const file = consentFile(userData)
  const map = await readConsents(file)
  if (granted) map.set(entry.id, { key: addonConsentKey(entry), at: new Date().toISOString() })
  else map.delete(entry.id)
  await writeConsents(file, map)
}

async function consentValid(entry: AddonCatalogEntry): Promise<boolean> {
  return hasValidConsent(await readConsents(consentFile(d().getUserData())), entry)
}

// ─────────────────────────────────────────────────────────────────────
// État / liste.
// ─────────────────────────────────────────────────────────────────────

async function stateOf(entry: AddonCatalogEntry): Promise<{
  state: AddonInfo['state']
  installedVersion: string | null
}> {
  const paths = addonPaths(d().getUserData(), entry.id)
  const saved = await readAddonState(paths.stateFile)
  const dirExists = await pathExists(paths.dir)
  const cmd = addonCommand(entry, paths, process.platform, platformKey())
  // stat (liens suivis) : un venv dont le Python de base a disparu est « broken ».
  const exeExists = cmd ? await executableExists(cmd.mustExist) : false
  const state = addonInstallState(entry, saved, { dirExists, exeExists, platform: platformKey() })
  return { state, installedVersion: saved && saved !== 'corrupt' ? saved.version : null }
}

function problemOf(entry: AddonCatalogEntry): AddonInfo['problem'] {
  if (entry.stub) return 'unavailable'
  if (entry.install.type === 'binary' && !binaryAsset(entry)) return 'platform-unsupported'
  if (!d().isNetworkAllowed()) return 'network-disabled'
  return null
}

async function infoOf(entry: AddonCatalogEntry, consents: Awaited<ReturnType<typeof readConsents>>): Promise<AddonInfo> {
  const { state, installedVersion } = await stateOf(entry)
  let sizeBytes: number | null = null
  if (state !== 'absent') {
    const cached = sizeCache.get(entry.id)
    if (cached !== undefined) sizeBytes = cached
    else {
      sizeBytes = await dirSize(addonPaths(d().getUserData(), entry.id).dir)
      sizeCache.set(entry.id, sizeBytes)
    }
  }
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    version: entry.version,
    installedVersion,
    repo: entry.repo,
    license: entry.license,
    risk: entry.risk,
    input: entry.input,
    inputs: [...entry.inputs],
    installType: entry.install.type,
    contacts: { ...entry.contacts },
    notice: { ...entry.notice },
    approxSizeMb: entry.approxSizeMb,
    unmaintained: entry.unmaintained === true,
    state,
    sizeBytes,
    consent: hasValidConsent(consents, entry),
    installing: installs.has(entry.id),
    running: [...activeRuns.values()].includes(entry.id),
    problem: problemOf(entry)
  }
}

export async function listAddons(): Promise<AddonInfo[]> {
  const consents = await readConsents(consentFile(d().getUserData()))
  const out: AddonInfo[] = []
  for (const entry of ADDON_CATALOG) out.push(await infoOf(entry, consents))
  return out
}

/** Add-ons installés, à jour et consentis (pour fusion éventuelle dans modules:list). */
export async function readyAddonIds(): Promise<string[]> {
  const list = await listAddons()
  return list.filter((a) => a.state === 'installed' && a.consent && a.problem === null).map((a) => a.id)
}

// ─────────────────────────────────────────────────────────────────────
// Installation.
// ─────────────────────────────────────────────────────────────────────

type StepResult = { ok: true } | { ok: false; error: AddonInstallError; detail?: string }

function runFailure(res: RunCliResult, fallback: AddonInstallError): StepResult {
  if (res.cancelled) return { ok: false, error: 'cancelled' }
  if (res.timedOut) return { ok: false, error: 'timeout' }
  if (res.spawnError) return { ok: false, error: fallback, detail: res.spawnError.slice(0, 300) }
  return { ok: false, error: fallback, detail: lastLine(res.stderr) ?? lastLine(res.stdout) }
}

const SOURCE_DIR = 'src'
const SOURCE_REQ_FILE = 'source.req.txt'

/**
 * Archive source épinglée (install.source) : contrôles du verrou (backend présent, outil
 * absent), téléchargement plafonné, sha256 vérifié AVANT écriture, puis fichier
 * d'exigence `<distribution> @ file:///… --hash=sha256:…` écrit dans le dossier de
 * préparation. Chemins calculés ici uniquement.
 */
async function prepareSourceArchive(
  entry: AddonCatalogEntry,
  install: AddonPipInstall,
  lockText: string,
  staging: string,
  signal: AbortSignal,
  progress: (line: string) => void
): Promise<{ ok: true; reqFile: string } | { ok: false; error: AddonInstallError; detail?: string }> {
  const source = install.source
  if (!source) return { ok: false, error: 'failed' }
  if (!isAllowedSourceUrl(source.url) || !/^[0-9a-f]{64}$/.test(source.sha256)) {
    return { ok: false, error: 'download-failed', detail: 'source-not-allowed' }
  }
  // Backend de construction épinglé dans le verrou ; l'outil lui-même n'y figure pas.
  if (!lockSubsetText(lockText, source.buildRequires)) return { ok: false, error: 'lock-mismatch', detail: 'build-requires' }
  const check = checkLockText(lockText)
  if (!check.ok || check.packages.some((p) => p.name === canonicalPackageName(install.distribution))) {
    return { ok: false, error: 'lock-mismatch', detail: 'source-in-lock' }
  }
  if (!d().isNetworkAllowed()) return { ok: false, error: 'network-disabled' }
  progress(`Téléchargement : ${source.url}`)
  const dl = await download(source.url, Math.min(source.maxBytes, ADDON_LIMITS.maxSourceArchiveBytes), signal, progress)
  if (!dl.ok) return dl
  if (dl.sha256 !== source.sha256) return { ok: false, error: 'hash-mismatch', detail: `sha256 ${dl.sha256}` }
  progress('Empreinte sha256 de l’archive source vérifiée.')
  const dir = join(staging, SOURCE_DIR)
  await mkdir(dir)
  const archive = join(dir, `${entry.id}-${entry.version}.tar.gz`)
  await writeFile(archive, dl.data, { flag: 'wx' })
  const req = addonSourceRequirementText(install.distribution, pathToFileURL(archive).href, source.sha256)
  if (!req) return { ok: false, error: 'failed', detail: 'source-requirement' }
  const reqFile = join(staging, SOURCE_REQ_FILE)
  await writeFile(reqFile, req, { flag: 'wx' })
  return { ok: true, reqFile }
}

/** Archive source et exigence générée (prepareSourceArchive) retirées du dossier de préparation. */
async function removeSourceArchive(staging: string): Promise<void> {
  await removeTree(join(staging, SOURCE_DIR))
  await removeTree(join(staging, SOURCE_REQ_FILE))
}

async function installPip(
  entry: AddonCatalogEntry,
  install: AddonPipInstall,
  staging: string,
  signal: AbortSignal,
  progress: (line: string) => void
): Promise<StepResult> {
  // 1. Verrou : lu UNE fois, empreinte vérifiée, contenu contrôlé, puis copié dans
  //    le dossier de préparation — pip lit exactement les octets vérifiés.
  if (!/^[a-z0-9]+\.txt$/.test(install.lockFile)) return { ok: false, error: 'lock-missing' }
  const lockBytes = await readSmallBytes(join(d().getLocksDir(), install.lockFile), ADDON_LIMITS.maxLockBytes)
  if (!lockBytes) return { ok: false, error: 'lock-missing' }
  if (lockFileDigest(lockBytes) !== install.lockSha256) return { ok: false, error: 'lock-mismatch' }
  const check = checkLockText(lockBytes.toString('utf8'))
  if (!check.ok) return { ok: false, error: 'lock-mismatch', detail: check.reason }
  const lockCopy = join(staging, 'requirements.lock.txt')
  await writeFile(lockCopy, lockBytes, { flag: 'wx' })

  // 1b. Archive source épinglée (outil absent de PyPI) : téléchargée et vérifiée AVANT
  //     tout le reste (échec rapide, rien n'est installé si l'empreinte diffère).
  let sourceReq: string | null = null
  if (install.source) {
    const prepared = await prepareSourceArchive(entry, install, lockBytes.toString('utf8'), staging, signal, progress)
    if (!prepared.ok) return prepared
    sourceReq = prepared.reqFile
  }

  // 2. Python système.
  progress('Python…')
  const py = await d().findSystemPython(install.python.min, install.python.maxExclusive, signal)
  if (signal.aborted) return { ok: false, error: 'cancelled' }
  if (!py.ok) {
    // Motif transmis tel quel (« python-too-new » compris) ; le détail nomme la version
    // trouvée et la plage acceptée.
    const error = py.problem
    const found = typeof py.version === 'string' ? py.version : ''
    const range = typeof py.range === 'string' ? py.range : ''
    // « Python 3.15.0 ≠ 3.11 – 3.14 » (trouvé ≠ accepté) ou « Python 3.11 – 3.14 » (aucun).
    const detail = (range ? (found ? `Python ${found} ≠ ${range}` : `Python ${range}`) : '').slice(0, 200)
    return detail ? { ok: false, error, detail } : { ok: false, error }
  }
  if (!d().isNetworkAllowed()) return { ok: false, error: 'network-disabled' }

  // 3. venv.
  const venv = join(staging, 'venv')
  const env = minimalEnv(process.env, { PIP_NO_INPUT: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' })
  progress(`Python ${py.version} : venv…`)
  const mk = await runCli(py.exe, py.args, ['-I', '-m', 'venv', venv], {
    cwd: staging,
    env,
    timeoutMs: VENV_TIMEOUT_MS,
    maxStdoutBytes: 4 * 1024 * 1024,
    signal,
    onStdoutLine: progress,
    onStderrLine: progress
  })
  if (mk.code !== 0 || mk.cancelled || mk.timedOut) {
    // Debian/Ubuntu sans python3-venv (« ensurepip is not available ») : cause nommée.
    const hint = mk.cancelled || mk.timedOut || mk.spawnError ? null : venvFailureHint(`${mk.stdout}\n${mk.stderr}`)
    return hint ? { ok: false, error: 'venv-missing', detail: hint } : runFailure(mk, 'failed')
  }
  const venvPython = pythonExecutableInVenv(venv, process.platform)
  const pipStep = async (argv: string[]): Promise<StepResult> => {
    const pip = await runCli(venvPython, [], argv, {
      cwd: staging,
      env,
      timeoutMs: PIP_TIMEOUT_MS,
      maxStdoutBytes: 64 * 1024 * 1024,
      signal,
      onStdoutLine: progress,
      onStderrLine: progress
    })
    if (pip.code !== 0 || pip.cancelled || pip.timedOut) {
      const base = runFailure(pip, 'failed')
      if (!base.ok && base.error === 'failed') {
        return { ok: false, error: classifyPipError(pip.stderr), detail: lastLine(pip.stderr) }
      }
      return base
    }
    return { ok: true }
  }

  // 4a. Exception sdist : backend de construction ÉPINGLÉ (extrait du verrou vérifié,
  //     roues seulement) installé d'abord ; la construction se fera sans isolation,
  //     donc sans aucun téléchargement hors verrou.
  const sdist = install.sdist?.packages ?? []
  if (install.sdist) {
    const subset = lockSubsetText(lockBytes.toString('utf8'), install.sdist.buildRequires)
    if (!subset) return { ok: false, error: 'lock-mismatch', detail: 'build-requires' }
    const buildLock = join(staging, 'build.lock.txt')
    await writeFile(buildLock, subset, { flag: 'wx' })
    const buildArgv = buildAddonPipArgv(buildLock)
    if (!buildArgv) return { ok: false, error: 'failed' }
    progress(`pip install (backend de construction : ${install.sdist.buildRequires.join(', ')})…`)
    const built = await pipStep(buildArgv)
    if (!built.ok) return built
  }

  // 4b. pip --require-hashes --no-deps --only-binary=:all: [--no-binary=<sdist> --no-build-isolation].
  progress(`pip install (${check.packages.length} paquets, empreintes exigées)…`)
  const pipArgv = buildAddonPipArgv(lockCopy, sdist)
  if (!pipArgv) return { ok: false, error: 'failed' }
  const installed = await pipStep(pipArgv)
  if (!installed.ok) return installed

  // 4c. Archive source (déjà vérifiée) : sans index, sans dépendance, sans isolation ;
  //     pip revérifie l'empreinte (--require-hashes).
  //     L'archive et l'exigence générée (chemin file:/// absolu du profil) n'ont plus
  //     d'usage une fois pip passé : supprimées AVANT que le dossier soit promu.
  if (sourceReq) {
    progress(`pip install (${install.distribution} ${entry.version} : archive source vérifiée)…`)
    const fromSource = await pipStep(buildAddonSourcePipArgv(sourceReq))
    await removeSourceArchive(staging)
    if (!fromSource.ok) return fromSource
  }

  // 5. Contrôle : version installée = version du catalogue.
  const argv = buildAddonVersionCheckArgv(install.distribution)
  if (!argv) return { ok: false, error: 'smoke-failed' }
  const ver = await runCli(venvPython, [], argv, {
    cwd: staging,
    env,
    timeoutMs: SMOKE_TIMEOUT_MS,
    maxStdoutBytes: 64 * 1024,
    signal
  })
  if (ver.code !== 0) return runFailure(ver, 'smoke-failed')
  const version = ver.stdout.trim()
  if (version !== entry.version) {
    return { ok: false, error: 'smoke-failed', detail: `version ${version.slice(0, 40)} ≠ ${entry.version}` }
  }
  return { ok: true }
}

let installerUserAgent: string | null = null
/**
 * User-Agent EXPLICITE (non navigateur) : SourceForge (ExifTool) répond 403 + page
 * HTML à l'User-Agent « Chrome/… Electron/… » que net.fetch envoie par défaut.
 */
function userAgent(): string {
  if (installerUserAgent === null) {
    let version = '0'
    try {
      version = app.getVersion()
    } catch {
      // hors application (tests)
    }
    installerUserAgent = `COSINT/${version} (add-on installer)`
  }
  return installerUserAgent
}

/** Télécharge `url` (https, redirections suivies) en mémoire, plafonné, avec sha256. */
async function download(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  progress: (line: string) => void
): Promise<{ ok: true; data: Buffer; sha256: string } | { ok: false; error: AddonInstallError; detail?: string }> {
  if (!url.startsWith('https://')) return { ok: false, error: 'download-failed', detail: 'not-https' }
  // Annulation utilisateur + durée totale + silence du serveur (transfert bloqué).
  const idle = new AbortController()
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const armIdle = (): void => {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => idle.abort(), DOWNLOAD_IDLE_TIMEOUT_MS)
  }
  const combined = AbortSignal.any([signal, idle.signal, AbortSignal.timeout(DOWNLOAD_TOTAL_TIMEOUT_MS)])
  const aborted = (): { ok: false; error: AddonInstallError } =>
    signal.aborted ? { ok: false, error: 'cancelled' } : { ok: false, error: 'timeout' }
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  const onAbort = (): void => {
    void reader?.cancel().catch(() => undefined)
  }
  combined.addEventListener('abort', onAbort, { once: true })
  try {
    armIdle()
    let response: Response
    try {
      response = await net.fetch(url, {
        signal: combined,
        redirect: 'follow',
        cache: 'no-store',
        headers: { 'User-Agent': userAgent(), Accept: 'application/octet-stream, */*;q=0.8' }
      })
    } catch (error) {
      if (combined.aborted) return aborted()
      return { ok: false, error: 'download-failed', detail: error instanceof Error ? error.message.slice(0, 200) : undefined }
    }
    if (!response.ok || !response.body) return { ok: false, error: 'download-failed', detail: `HTTP ${response.status}` }
    if (response.url && !response.url.startsWith('https://')) {
      return { ok: false, error: 'download-failed', detail: 'redirect-not-https' }
    }
    // Une page HTML (miroir, page d'attente, blocage) n'est jamais une archive.
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (contentType.startsWith('text/html')) {
      await response.body.cancel().catch(() => undefined)
      return { ok: false, error: 'download-failed', detail: 'html-response' }
    }
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) {
      // Corps annulé : sinon le transfert continue jusqu'à la collecte du socket.
      await response.body.cancel().catch(() => undefined)
      return { ok: false, error: 'download-too-large' }
    }
    reader = response.body.getReader()
    if (combined.aborted) return aborted()
    const hash = createHash('sha256')
    const chunks: Buffer[] = []
    let total = 0
    let nextReport = 5 * 1024 * 1024
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (combined.aborted) return aborted()
        if (done) break
        armIdle()
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          return { ok: false, error: 'download-too-large' }
        }
        hash.update(value)
        chunks.push(Buffer.from(value))
        if (total >= nextReport) {
          progress(`${Math.round(total / (1024 * 1024))} Mo…`)
          nextReport += 5 * 1024 * 1024
        }
      }
    } catch {
      if (combined.aborted) return aborted()
      return { ok: false, error: 'download-failed', detail: 'stream' }
    }
    return { ok: true, data: Buffer.concat(chunks, total), sha256: hash.digest('hex') }
  } finally {
    if (idleTimer !== null) clearTimeout(idleTimer)
    combined.removeEventListener('abort', onAbort)
  }
}

async function installBinary(
  install: AddonBinaryInstall,
  asset: AddonBinaryAsset,
  staging: string,
  signal: AbortSignal,
  progress: (line: string) => void
): Promise<StepResult> {
  progress(`Téléchargement : ${asset.url}`)
  const dl = await download(asset.url, Math.min(install.maxDownloadBytes, ADDON_LIMITS.maxDownloadBytes), signal, progress)
  if (!dl.ok) return dl
  // Empreinte vérifiée AVANT toute extraction.
  if (dl.sha256 !== asset.sha256) {
    return { ok: false, error: 'hash-mismatch', detail: `sha256 ${dl.sha256}` }
  }
  progress('Empreinte sha256 vérifiée. Extraction…')
  const limits = {
    maxEntries: ADDON_LIMITS.maxArchiveEntries,
    maxTotalBytes: Math.min(install.maxExtractedBytes, ADDON_LIMITS.maxExtractedBytes)
  }
  let plan: ArchiveResult
  if (asset.archive === 'zip') plan = parseZip(dl.data, limits)
  else if (asset.archive === 'tar.gz') plan = parseTarGz(dl.data, limits)
  else plan = { ok: true, files: [{ path: asset.exe, data: dl.data, executable: true }] }
  if (!plan.ok) return { ok: false, error: 'unsafe-archive', detail: plan.reason }
  if (!plan.files.some((f) => f.path === asset.exe)) {
    return { ok: false, error: 'unsafe-archive', detail: `exe-missing:${asset.exe}` }
  }
  const bin = join(staging, 'bin')
  try {
    await writeArchiveFiles(bin, plan.files, asset.exe, process.platform)
  } catch (error) {
    return { ok: false, error: 'failed', detail: error instanceof Error ? error.message.slice(0, 200) : undefined }
  }
  // Contrôle facultatif (sans réseau) : code de sortie 0 exigé.
  if (install.smokeArgv && install.smokeArgv.length > 0) {
    const exe = join(bin, ...asset.exe.split('/'))
    const cmd = asset.launcher === 'perl' ? { exe: 'perl', pre: [exe] } : { exe, pre: [] as string[] }
    const home = join(staging, 'home')
    for (const dir of addonHomeDirs(home, process.platform)) await mkdir(dir, { recursive: true })
    const res = await runCli(cmd.exe, cmd.pre, [...install.smokeArgv], {
      cwd: staging,
      env: addonRunEnv(process.env, home, process.platform),
      timeoutMs: SMOKE_TIMEOUT_MS,
      maxStdoutBytes: 1024 * 1024,
      signal
    })
    if (res.code !== 0) return runFailure(res, 'smoke-failed')
    progress((lastLine(res.stdout) ?? lastLine(res.stderr) ?? 'ok').slice(0, 200))
  }
  return { ok: true }
}

/** rename avec quelques reprises (EBUSY/EPERM : antivirus ou indexeur Windows). */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 5 || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw error
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)))
    }
  }
}

/** Remplace atomiquement <id>/ par le dossier préparé (ancien conservé en cas d'échec). */
async function swapIn(staging: string, finalDir: string): Promise<void> {
  const old = (await pathExists(finalDir)) ? await moveAside(finalDir) : null
  try {
    await renameRetry(staging, finalDir)
  } catch (error) {
    if (old) {
      await renameRetry(old, finalDir).catch(() => undefined)
      await rm(join(finalDir, OWNER_MARKER), { force: true }).catch(() => undefined)
      liveDirs.delete(old)
    }
    throw error
  }
  if (old) {
    await removeTree(old)
    liveDirs.delete(old)
  }
}

/**
 * Renomme `dir` en `<dir>.old-<hex>` (atomique) et renvoie ce nom ; lève si le renommage
 * échoue (dossier alors intact). Le marqueur de propriété est posé AVANT le renommage :
 * le balayage d'une autre instance vivante ne supprime jamais ce dossier (ancienne
 * version restaurée si l'échange échoue). L'appelant retire le nom de `liveDirs`.
 */
async function moveAside(dir: string): Promise<string> {
  const old = `${dir}.old-${randomBytes(4).toString('hex')}`
  await writeOwnerMarker(dir).catch(() => undefined)
  liveDirs.add(old)
  try {
    await renameRetry(dir, old)
  } catch (error) {
    liveDirs.delete(old)
    await rm(join(dir, OWNER_MARKER), { force: true }).catch(() => undefined)
    throw error
  }
  return old
}

export function installAddon(sender: WebContents, rawId: unknown, rawLang: unknown): Promise<AddonInstallResult> {
  // Suivie : la fermeture attend (brièvement) la suppression du dossier de préparation.
  return track(installAddonInner(sender, rawId, rawLang))
}

async function installAddonInner(sender: WebContents, rawId: unknown, rawLang: unknown): Promise<AddonInstallResult> {
  const entry = addonById(rawId)
  if (!entry) return { ok: false, error: 'invalid-request' }
  const lang: AddonLang = isAddonLang(rawLang) ? rawLang : 'fr'
  if (entry.stub) return { ok: false, error: 'unavailable' }
  const asset = binaryAsset(entry)
  if (entry.install.type === 'binary' && !asset) return { ok: false, error: 'platform-unsupported' }
  if (!d().isNetworkAllowed() || d().isQuitting()) return { ok: false, error: 'network-disabled' }
  if (occupied(entry.id)) return { ok: false, error: 'busy' }
  // Contrôleur publié AVANT toute attente (annulation, 100 % local, fermeture).
  const controller = new AbortController()
  installs.set(entry.id, controller)
  const runId = `${INSTALL_PREFIX}${entry.id}`
  const limit = createProgressLimiter(1000)
  const progress = (line: string): void => {
    const limited = limit(line)
    if (limited !== null) sendEvent(sender, { runId, type: 'progress', line: limited })
  }
  const userData = d().getUserData()
  let staging: string | null = null
  try {
    if (!(await consentValid(entry))) {
      const accepted = await askConsent(sender, entry, lang, true)
      if (!accepted) return { ok: false, error: 'consent-declined' }
      await storeConsent(entry, true)
    }
    if (controller.signal.aborted) return { ok: false, error: 'cancelled' }
    if (!d().isNetworkAllowed()) return { ok: false, error: 'network-disabled' }
    await mkdir(addonsRoot(userData), { recursive: true })
    // Restes d'une installation précédente interrompue (fermeture, plantage) de CET add-on.
    await sweepAddonLeftovers(addonsRoot(userData), { ...sweepOptions(), id: entry.id }).catch(() => [])
    staging = stagingDir(userData, entry.id)
    liveDirs.add(staging)
    await mkdir(staging, { recursive: false })
    await writeOwnerMarker(staging)
    const step =
      entry.install.type === 'pip'
        ? await installPip(entry, entry.install, staging, controller.signal, progress)
        : await installBinary(entry.install, asset as AddonBinaryAsset, staging, controller.signal, progress)
    if (!step.ok) {
      if (step.detail) progress(step.detail)
      return controller.signal.aborted && step.error !== 'cancelled' ? { ok: false, error: 'cancelled' } : step
    }
    if (controller.signal.aborted) return { ok: false, error: 'cancelled' }
    const paths = addonPaths(userData, entry.id)
    const digest = expectedDigest(entry, platformKey()) ?? ''
    await writeAddonState(join(staging, 'addon.json'), {
      id: entry.id,
      version: entry.version,
      installType: entry.install.type,
      digest,
      platform: platformKey(),
      installedAt: new Date().toISOString()
    })
    if (!isPathInside(paths.dir, addonsRoot(userData))) return { ok: false, error: 'failed' }
    await rm(join(staging, OWNER_MARKER), { force: true })
    await swapIn(staging, paths.dir)
    liveDirs.delete(staging)
    staging = null
    sizeCache.delete(entry.id)
    progress('OK')
    const consents = await readConsents(consentFile(userData))
    return { ok: true, info: await infoOf(entry, consents) }
  } catch (error) {
    return { ok: false, error: 'failed', detail: error instanceof Error ? error.message.slice(0, 200) : undefined }
  } finally {
    installs.delete(entry.id)
    if (staging) {
      await removeTree(staging)
      liveDirs.delete(staging)
    }
  }
}

/** Installation, désinstallation ou exécution en cours pour cet add-on. */
function occupied(id: string): boolean {
  return installs.has(id) || uninstalling.has(id) || [...activeRuns.values()].includes(id)
}

export function cancelAddonInstall(id: string): boolean {
  const controller = installs.get(id)
  if (!controller) return false
  controller.abort()
  return true
}

/** Annule TOUTES les installations (100 % local, fermeture). Les exécutions sont dans `runs`. */
export function abortAllAddons(): void {
  for (const controller of installs.values()) controller.abort()
}

export async function uninstallAddon(sender: WebContents, rawId: unknown, rawLang: unknown): Promise<AddonUninstallResult> {
  const entry = addonById(rawId)
  if (!entry) return { ok: false, error: 'invalid-request' }
  const lang: AddonLang = isAddonLang(rawLang) ? rawLang : 'fr'
  if (occupied(entry.id)) return { ok: false, error: 'busy' }
  const t = TEXT[lang]
  const res = await showBox(sender, {
    type: 'question',
    title: t.uninstallTitle,
    message: t.uninstallMessage(entry.name),
    buttons: [t.uninstall, t.cancel],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  })
  if (res.response !== 0) return { ok: false, error: 'declined' }
  if (occupied(entry.id)) return { ok: false, error: 'busy' }
  const userData = d().getUserData()
  const paths = addonPaths(userData, entry.id)
  if (!isPathInside(paths.dir, addonsRoot(userData)) || paths.dir === addonsRoot(userData)) {
    return { ok: false, error: 'failed' }
  }
  // Marqueur publié AVANT toute attente : installation et exécution répondent « busy »
  // pendant toute la suppression (plusieurs secondes pour un venv).
  uninstalling.add(entry.id)
  try {
    // Consentement retiré D'ABORD : quoi qu'il arrive ensuite, plus aucune exécution.
    sessionSkip.delete(addonConsentKey(entry))
    await storeConsent(entry, false).catch(() => undefined)
    sizeCache.delete(entry.id)
    if (await pathExists(paths.dir)) {
      // Renommage atomique puis suppression : jamais d'arbre à moitié supprimé sous
      // <id>/ ; un fichier verrouillé (antivirus) laisse l'installation intacte.
      let old: string
      try {
        old = await moveAside(paths.dir)
      } catch {
        return { ok: false, error: 'failed' }
      }
      await removeTree(old)
      liveDirs.delete(old)
    }
    // Restes de cet add-on (préparation abandonnée, ancienne version non effacée).
    await sweepAddonLeftovers(addonsRoot(userData), { ...sweepOptions(), id: entry.id }).catch(() => [])
    return (await pathExists(paths.dir)) ? { ok: false, error: 'failed' } : { ok: true }
  } finally {
    uninstalling.delete(entry.id)
  }
}

export async function setAddonConsent(
  sender: WebContents,
  rawId: unknown,
  accepted: unknown,
  rawLang: unknown
): Promise<{ consent: boolean }> {
  const entry = addonById(rawId)
  if (!entry) return { consent: false }
  const lang: AddonLang = isAddonLang(rawLang) ? rawLang : 'fr'
  if (accepted !== true) {
    await storeConsent(entry, false).catch(() => undefined)
    sessionSkip.delete(addonConsentKey(entry))
    return { consent: false }
  }
  if (await consentValid(entry)) return { consent: true }
  const ok = await askConsent(sender, entry, lang, false)
  if (ok) await storeConsent(entry, true)
  return { consent: ok }
}

// ─────────────────────────────────────────────────────────────────────
// Exécution.
// ─────────────────────────────────────────────────────────────────────

interface RunSpec {
  entry: AddonCatalogEntry
  kind: ModuleKind
  /** Cible normalisée (texte) ou libellé de l'image. */
  target: string
  lang: AddonLang
  /** Contre-vérification automatique voulue par l'utilisateur (add-on qui la prend en charge). */
  verify: boolean
  image?: { bytes: Uint8Array; ext: ImageExtension }
  /** « Analyser un fichier… » : chemin choisi dans le dialogue NATIF (jamais du renderer). */
  file?: { source: string; ext: string; maxBytes: number }
}

/** Choix différé de l'entrée (dialogue natif) : après les contrôles, avant le lancement. */
type RunPicker = () => Promise<{ error: AddonRunError } | Pick<RunSpec, 'target' | 'file'>>

function busy(): boolean {
  return activeRuns.size >= ADDON_LIMITS.maxConcurrentRuns || d().runs.size >= d().maxConcurrentRuns
}

async function startRun(sender: WebContents, initial: RunSpec, pick?: RunPicker): Promise<AddonRunResult> {
  let spec = initial
  const { entry } = spec
  if (entry.stub) return { error: 'unavailable' }
  if (entry.install.type === 'binary' && !binaryAsset(entry)) return { error: 'platform-unsupported' }
  if (!d().isNetworkAllowed() || d().isQuitting()) return { error: 'network-disabled' }
  if (installs.has(entry.id) || uninstalling.has(entry.id) || busy()) return { error: 'busy' }
  const { state } = await stateOf(entry)
  if (state === 'absent' || state === 'broken') return { error: 'not-installed' }
  if (state === 'outdated') return { error: 'outdated' }
  if (!(await consentValid(entry))) return { error: 'consent-required' }
  // Dialogue de choix (fichier) seulement une fois l'add-on prêt : jamais de dialogue
  // inutile ; tout est revérifié après (l'utilisateur peut y rester longtemps).
  if (pick) {
    const picked = await pick()
    if ('error' in picked) return picked
    spec = { ...spec, ...picked }
  }
  // Intrusif : confirmation native à CHAQUE exécution (sauf « ne plus demander », qui ne
  // vaut que 12 heures : voir sessionSkip).
  const key = addonConsentKey(entry)
  if (entry.risk === 'intrusive' && !sessionSkipValid(key, Date.now())) {
    const t = TEXT[spec.lang]
    const res = await showBox(sender, {
      type: 'warning',
      title: t.runTitle,
      message: t.runMessage(entry.name, spec.target),
      detail: addonRunConfirmDetail(entry, spec.lang),
      buttons: [t.run, t.cancel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      checkboxLabel: t.skip,
      checkboxChecked: false
    })
    if (res.response !== 0) return { error: 'declined' }
    if (res.checkboxChecked) sessionSkip.set(key, Date.now())
  }
  // Consentement retiré (ou add-on désinstallé) pendant un dialogue — choix du fichier
  // OU confirmation d'un add-on intrusif : refusé. Toujours revérifié (sans condition).
  if (!(await consentValid(entry))) return { error: 'consent-required' }
  if ((await stateOf(entry)).state !== 'installed') return { error: 'not-installed' }
  // Re-vérifications après les attentes ; aucun await entre ici et runs.set.
  if (!d().isNetworkAllowed() || d().isQuitting()) return { error: 'network-disabled' }
  if (installs.has(entry.id) || uninstalling.has(entry.id) || busy()) return { error: 'busy' }
  const runId = randomUUID()
  const controller = new AbortController()
  d().runs.set(runId, controller)
  activeRuns.set(runId, entry.id)
  void track(executeRun(runId, sender, controller, spec))
  return { runId }
}

/**
 * Seconde étape d'une exécution : l'outil est relancé, restreint aux sites qui ont répondu
 * « trouvé », sur un pseudonyme impossible (voir shared/addons/counterCheck.ts). Ne lève
 * jamais et ne fait jamais échouer l'exécution : annulée, hors délai ou en échec, les
 * résultats du premier passage reviennent « non vérifiés » (le signal gratuit du code HTTP
 * du premier passage reste appliqué).
 *
 * Aucun dialogue : le consentement et la confirmation éventuelle ont été obtenus par
 * startRun pour cette exécution. Le mode réseau ET le consentement (il peut être retiré
 * pendant le premier passage) sont revérifiés juste avant le lancement.
 */
async function counterCheckRun(ctx: {
  runId: string
  sender: WebContents
  controller: AbortController
  spec: RunSpec
  cmd: NonNullable<ReturnType<typeof addonCommand>>
  env: Record<string, string>
  workDir: string
  files: Awaited<ReturnType<typeof collectOutputFiles>>
  result: AddonParseResult
}): Promise<{ result: AddonParseResult; summary: VerificationSummary }> {
  const { entry } = ctx.spec
  const hits = counterCheckHits(entry, ctx.files)
  const finish = (
    state: VerificationState,
    verdicts: Parameters<typeof applyCounterCheck>[2] = null
  ): { result: AddonParseResult; summary: VerificationSummary } => applyCounterCheck(ctx.result, hits, verdicts, state)
  try {
    const spec = entry.counterCheck
    if (!spec) return finish('off')
    if (!ctx.spec.verify) return finish('off')
    const plan = planCounterCheck(entry, hits, ctx.result.findings)
    // Rien à revérifier (sortie de repli sans CSV, ou tout est déjà « douteux »).
    if (plan.sites.length === 0) return finish(hits.length > 0 ? 'done' : 'failed')
    if (ctx.controller.signal.aborted || !d().isNetworkAllowed() || d().isQuitting()) return finish('cancelled')
    // Consentement retiré pendant le premier passage (case décochée dans le Market) : aucun
    // NOUVEAU processus, aucune requête de plus. Comme startRun avant chaque lancement.
    if (!(await consentValid(entry))) return finish('cancelled')
    if (ctx.controller.signal.aborted || !d().isNetworkAllowed() || d().isQuitting()) return finish('cancelled')
    const username = impossibleUsername((size) => randomBytes(size))
    if (!username) return finish('failed')
    const checkDir = join(ctx.workDir, 'check')
    await mkdir(checkDir)
    const argv = buildCounterCheckArgv(entry, { outDir: checkDir, username, sites: plan.sites })
    if (!argv) return finish('failed')
    sendEvent(ctx.sender, { runId: ctx.runId, type: 'stage', stage: 'verify', count: plan.sites.length })
    // Sortie non relayée : elle ne porte que le pseudonyme impossible, jamais un résultat.
    const res = await runCli(ctx.cmd.exe, ctx.cmd.preArgs, argv, {
      cwd: checkDir,
      env: ctx.env,
      timeoutMs: Math.min(spec.timeoutMs, ADDON_LIMITS.maxTimeoutMs),
      maxStdoutBytes: ADDON_LIMITS.maxStdoutBytes,
      signal: ctx.controller.signal
    })
    if (res.cancelled) return finish('cancelled')
    if (res.timedOut) return finish('timeout')
    if (res.spawnError || res.overflow) return finish('failed')
    const verdicts = counterCheckVerdicts(entry, await collectOutputFiles(checkDir, spec.files), username)
    return verdicts ? finish('done', verdicts) : finish('failed')
  } catch {
    return finish('failed')
  }
}

async function executeRun(runId: string, sender: WebContents, controller: AbortController, spec: RunSpec): Promise<void> {
  const { entry } = spec
  const userData = d().getUserData()
  const paths = addonPaths(userData, entry.id)
  let workDir: string | null = null
  const onDestroyed = (): void => controller.abort()
  const fail = (code: ModuleRunError, detail?: string): void =>
    sendEvent(sender, detail ? { runId, type: 'error', code, detail } : { runId, type: 'error', code })
  try {
    sender.once('destroyed', onDestroyed)
    workDir = await mkdtemp(join(tmpdir(), WORK_DIR_PREFIX))
    liveDirs.add(workDir)
    // Propriétaire : un dossier abandonné (fermeture, plantage) est balayé au démarrage.
    await writeOwnerMarker(workDir)
    const outDir = join(workDir, 'out')
    await mkdir(outDir)
    let inputFile: string | undefined
    let inDir: string | null = null
    if (spec.image) {
      inDir = join(workDir, 'in')
      await mkdir(inDir)
      inputFile = await writeInputImage(inDir, spec.image.bytes, spec.image.ext)
    } else if (spec.file) {
      // Fichier ORIGINAL : copie bornée (descripteur unique, plafond revérifié).
      inDir = join(workDir, 'in')
      await mkdir(inDir)
      const copied = await copyInputFile(spec.file.source, inDir, spec.file.ext, spec.file.maxBytes)
      if (!copied.ok) return fail('invalid-request', copied.error)
      inputFile = copied.file
    }
    // Défense en profondeur : 100 % local activé pendant mkdtemp → annulé.
    if (!d().isNetworkAllowed() || d().isQuitting()) controller.abort()
    const argv = buildAddonArgv(entry, { target: spec.target, outDir, inputFile })
    const cmd = addonCommand(entry, paths, process.platform, addonPlatformKey(process.platform, process.arch))
    if (!argv || !cmd) return fail('spawn-failed', 'addon-argv')
    // HOME : neuf par exécution (ephemeralHome, supprimé avec workDir) ou persistant.
    const home = addonRunHome(entry, paths, workDir)
    if (entry.ephemeralHome) {
      // HOME persistant d'une version antérieure (historique des recherches) : effacé.
      await removeTree(paths.home)
    }
    // Restes d'une installation antérieure (archive source, exigence file:/// du profil).
    if (entry.install.type === 'pip' && entry.install.source) await removeSourceArchive(paths.dir)
    for (const dir of addonHomeDirs(home, process.platform)) await mkdir(dir, { recursive: true })
    await writeAddonHomeFiles(home, entry.homeFiles)
    const limitProgress = createProgressLimiter()
    const relay = (line: string): void => {
      const limited = limitProgress(line)
      if (limited !== null) sendEvent(sender, { runId, type: 'progress', line: limited })
    }
    const started = Date.now()
    const env = addonRunEnv(process.env, home, process.platform, cmd.pathFirst)
    const res = await runCli(cmd.exe, cmd.preArgs, argv, {
      cwd: outDir,
      env,
      timeoutMs: Math.min(entry.timeoutMs, ADDON_LIMITS.maxTimeoutMs),
      maxStdoutBytes: ADDON_LIMITS.maxStdoutBytes,
      signal: controller.signal,
      onStderrLine: relay,
      onStdoutLine: relay
    })
    // La copie de l'image n'a plus d'usage dès la fin du processus : supprimée aussitôt.
    if (inDir) await removeTree(inDir)
    if (res.cancelled) return fail('cancelled')
    if (res.timedOut) return fail('timeout')
    // Python de base du venv désinstallé, exécutable disparu : réinstaller l'add-on.
    if (addonNeedsReinstall(res, cmd.exe === cmd.mustExist)) return fail('spawn-failed', TEXT[spec.lang].reinstall)
    if (res.spawnError) return fail('spawn-failed', res.spawnError.slice(0, 300))
    if (res.overflow) return fail('bad-output', 'stdout-overflow')
    const files = await collectOutputFiles(outDir, entry.output.files)
    const okCodes = entry.output.okExitCodes ?? [0]
    const exitOk = res.code !== null && okCodes.includes(res.code)
    let result = runAddonParser(
      entry,
      { files, stdout: res.stdout, stderr: res.stderr, exitCode: res.code },
      { target: spec.target, kind: spec.kind, slug: entry.slug, version: entry.version, maxFindings: entry.maxFindings }
    )
    // Code inattendu : le diagnostic précis de l'analyseur (rate-limited…) est conservé.
    if (addonRunVerdict(result, exitOk) === 'bad-output') {
      return fail('bad-output', lastLine(res.stderr) ?? `exit ${String(res.code)}`)
    }
    // Contre-vérification : seconde étape de la MÊME exécution (même runId, même
    // contrôleur, même place dans la table des exécutions). Quoi qu'il lui arrive, le
    // rapport du premier passage est livré.
    let verification: VerificationSummary | null = null
    if (entry.counterCheck && result.findings.length > 0) {
      const checked = await counterCheckRun({
        runId,
        sender,
        controller,
        spec,
        cmd,
        env,
        workDir,
        files,
        result
      })
      result = checked.result
      verification = checked.summary
    }
    const report = buildAddonReport(entry, {
      runId,
      target: spec.target,
      kind: spec.kind,
      durationS: (Date.now() - started) / 1000,
      result,
      exitOk,
      fetchedAt: new Date().toISOString(),
      verification
    })
    if (!report) return fail('bad-output')
    rememberRunPhotos(runId, sender.id, report) // photos de profil (Maigret) : candidates notées avant `done`
    sendEvent(sender, { runId, type: 'done', report })
  } catch {
    fail('spawn-failed')
  } finally {
    d().runs.delete(runId)
    activeRuns.delete(runId)
    try {
      sender.removeListener('destroyed', onDestroyed)
    } catch {
      // déjà détruit
    }
    if (workDir) {
      await removeTree(workDir)
      liveDirs.delete(workDir)
    }
  }
}

/** Exécution texte (addons:run). */
export async function runAddonText(sender: WebContents, payload: unknown): Promise<AddonRunResult> {
  const v = validateAddonRunRequest(payload)
  if (!v.ok) return { error: v.error }
  return startRun(sender, { entry: v.entry, kind: v.kind, target: v.target, lang: v.lang, verify: v.verify })
}

/** Exécution sur les octets d'une image (addons:run-image). */
export async function runAddonImage(sender: WebContents, payload: unknown): Promise<AddonRunResult> {
  const v = validateAddonImageRunRequest(payload)
  if (!v.ok) return { error: v.error }
  return startRun(sender, {
    entry: v.entry,
    kind: 'image',
    target: v.label,
    lang: v.lang,
    verify: false,
    image: { bytes: v.bytes, ext: v.ext }
  })
}

/**
 * « Analyser un fichier… » (addons:run-file) : le renderer n'envoie QUE l'id (et la
 * langue). Une fois l'add-on prêt (installé, consenti, réseau autorisé, libre), le MAIN
 * ouvre un dialogue natif ; le chemin choisi est contrôlé (absolu, fichier ordinaire,
 * extension de la liste, taille ≤ fileRun.maxBytes) puis copié dans le dossier de
 * travail par executeRun. Seul le NOM du fichier (nettoyé, borné) revient au renderer.
 */
export async function runAddonFile(sender: WebContents, payload: unknown): Promise<AddonRunFileResult> {
  const v = validateAddonFileRunRequest(payload)
  if (!v.ok) return { error: v.error }
  const { entry, lang } = v
  const fileRun = entry.fileRun
  const maxBytes = Math.min(fileRun.maxBytes, ADDON_LIMITS.maxFileRunBytes)
  let fileName = ''
  const pick: RunPicker = async () => {
    const t = TEXT[lang]
    const options: Electron.OpenDialogOptions = {
      title: t.fileTitle(entry.name),
      properties: ['openFile', 'dontAddToRecent'],
      filters: [{ name: t.fileFilter, extensions: [...fileRun.extensions] }]
    }
    const win = windowOf(sender)
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const source = res.canceled ? undefined : res.filePaths[0]
    if (typeof source !== 'string' || source === '') return { error: 'declined' }
    const ext = fileRunExtension(entry, source)
    if (!ext) return { error: 'file-unsupported' }
    const checked = await checkInputFile(source, maxBytes)
    if (!checked.ok) return { error: checked.error }
    fileName = fileRunLabel(source)
    return { target: fileName, file: { source, ext, maxBytes } }
  }
  const res = await startRun(sender, { entry, kind: 'image', target: 'file', lang, verify: false }, pick)
  return 'runId' in res ? { runId: res.runId, fileName } : res
}

/** Erreur d'add-on → code du canal modules:lookup (contrat existant). */
export function addonErrorToModuleError(error: AddonRunError): ModuleRunError {
  switch (error) {
    case 'busy':
      return 'busy'
    case 'spawn-failed':
      return 'spawn-failed'
    case 'declined':
      return 'cancelled'
    case 'network-disabled':
    case 'not-installed':
    case 'outdated':
    case 'consent-required':
      return 'not-ready'
    default:
      return 'invalid-request'
  }
}

/**
 * Routage de `modules:lookup` : une requête dont l'UNIQUE slug est « addon_<id> »
 * (requête déjà validée par validateLookupRequest). Mélange ou plusieurs add-ons →
 * invalid-request (vérifié par l'appelant).
 */
export async function runAddonFromLookup(
  sender: WebContents,
  req: LookupRequest
): Promise<{ runId: string } | { error: ModuleRunError }> {
  const entry = addonBySlug(req.modules[0])
  if (!entry || entry.input !== 'text' || !entry.inputs.includes(req.kind)) return { error: 'invalid-request' }
  const target = normalizeAddonTarget(entry, req.target)
  if (!target.ok) return { error: 'invalid-request' }
  // Ce canal ne transporte pas le réglage de l'utilisateur : pas de contre-vérification
  // (jamais plus de requêtes que ce qui a été demandé). L'interface passe par addons:run.
  const res = await startRun(sender, { entry, kind: req.kind, target: target.value, lang: 'fr', verify: false })
  return 'runId' in res ? res : { error: addonErrorToModuleError(res.error) }
}

/** Annulation via modules:cancel : 'addon-install:<id>'. */
export function cancelAddonByRunId(runId: string): boolean | null {
  if (!runId.startsWith(INSTALL_PREFIX)) return null
  return cancelAddonInstall(runId.slice(INSTALL_PREFIX.length))
}

/**
 * Balaye les restes d'une session précédente (fermeture pendant une exécution ou une
 * installation, plantage, coupure) : <tmpdir>/cosint-addon-* (copie d'image, sorties
 * de l'outil) et userData/addons/<id>.staging-* | <id>.old-*. Jamais un dossier
 * d'une AUTRE instance vivante de COSINT (marqueur pid).
 */
export async function sweepAddonLeftoversNow(): Promise<{ addons: string[]; work: string[] }> {
  const opts = sweepOptions()
  const [addons, work] = await Promise.all([
    sweepAddonLeftovers(addonsRoot(d().getUserData()), opts).catch(() => [] as string[]),
    sweepWorkDirs(tmpdir(), opts).catch(() => [] as string[])
  ])
  return { addons, work }
}

/** Promesse résolue quand installations/exécutions interrompues ont fini leur nettoyage (bornée). */
export function waitForAddonTeardown(maxMs: number): Promise<void> {
  if (teardowns.size === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, maxMs)
    void Promise.allSettled([...teardowns]).then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export function setupAddons(dependencies: AddonDeps): void {
  deps = dependencies
  void sweepAddonLeftoversNow()

  // Fermeture : modules.ts a déjà tout interrompu (will-quit enregistré avant) ; on
  // retarde la sortie (≤ QUIT_GRACE_MS) le temps que les processus meurent et que la
  // copie de l'image, les sorties et le dossier de préparation soient supprimés.
  app.on('will-quit', (event) => {
    abortAllAddons()
    if (quitWaited || teardowns.size === 0) return
    quitWaited = true
    event.preventDefault()
    void waitForAddonTeardown(QUIT_GRACE_MS).then(() => app.quit())
  })

  ipcMain.handle('addons:list', async (): Promise<AddonInfo[]> => {
    try {
      return await listAddons()
    } catch {
      return []
    }
  })

  ipcMain.handle('addons:install', async (event, id: unknown, lang: unknown): Promise<AddonInstallResult> => {
    try {
      return await installAddon(event.sender, id, lang)
    } catch {
      return { ok: false, error: 'failed' }
    } finally {
      // v2.0 (plusieurs fenêtres) : l'état des add-ons est commun — les autres le relisent.
      notifySharedChanged('addons', event.sender)
    }
  })

  ipcMain.handle('addons:cancel-install', (_event, id: unknown): boolean =>
    typeof id === 'string' ? cancelAddonInstall(id) : false
  )

  ipcMain.handle('addons:uninstall', async (event, id: unknown, lang: unknown): Promise<AddonUninstallResult> => {
    try {
      return await uninstallAddon(event.sender, id, lang)
    } catch {
      return { ok: false, error: 'failed' }
    } finally {
      notifySharedChanged('addons', event.sender)
    }
  })

  ipcMain.handle(
    'addons:set-consent',
    async (event, id: unknown, accepted: unknown, lang: unknown): Promise<{ consent: boolean }> => {
      try {
        return await setAddonConsent(event.sender, id, accepted, lang)
      } catch {
        return { consent: false }
      } finally {
        notifySharedChanged('addons', event.sender)
      }
    }
  )

  ipcMain.handle('addons:run', async (event, payload: unknown): Promise<AddonRunResult> => {
    try {
      return await runAddonText(event.sender, payload)
    } catch {
      return { error: 'spawn-failed' }
    }
  })

  ipcMain.handle('addons:run-image', async (event, payload: unknown): Promise<AddonRunResult> => {
    try {
      return await runAddonImage(event.sender, payload)
    } catch {
      return { error: 'spawn-failed' }
    }
  })

  ipcMain.handle('addons:run-file', async (event, payload: unknown): Promise<AddonRunFileResult> => {
    try {
      return await runAddonFile(event.sender, payload)
    } catch {
      return { error: 'spawn-failed' }
    }
  })
}
