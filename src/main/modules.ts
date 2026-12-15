/**
 * v2.0 — Pont IPC vers les modules OSINT Python (dossier `cosint/`).
 *
 * Règles (mêmes que ipc.ts) : jamais de throw non géré, toute entrée du
 * renderer est `unknown` et validée (src/shared/cosintModules.ts), retour
 * neutre sur entrée invalide, AUCUN chemin accepté du renderer (DECISIONS #21).
 *
 * Réseau : une recherche contacte des sites tiers. Elle est REFUSÉE tant que le
 * renderer n'a pas explicitement autorisé le réseau (`modules:set-network-allowed`
 * avec `true`), comme `update:set-check` : échec fermé, jamais en mode
 * « 100 % local ». L'installation de l'environnement (pip) suit la même règle.
 *
 * Python : interpréteur choisi (Paramètres), sinon environnement géré dans
 * userData/python-env, sinon .venv de développement, sinon `py -3`/`python3`/
 * `python`. Rien n'est sondé au démarrage : l'application (et le mode
 * COSINT_SMOKE) démarre normalement sans Python.
 *
 * L'environnement géré n'est « prêt » que s'il porte l'empreinte du verrou livré
 * (python-env/cosint-env.json, écrite par la préparation) : voir engineEnv.ts.
 */
import { app, dialog, ipcMain, shell, BrowserWindow } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import {
  MODULE_LIMITS,
  buildLintArgv,
  buildListArgv,
  buildLookupArgv,
  buildNewArgv,
  classifyLookupRun,
  createProgressLimiter,
  isExplicitOnlyModule,
  isValidSlug,
  parseCosintVersion,
  parseLintResult,
  parseLookupReport,
  parseModuleList,
  parseNewModuleResult,
  validateLookupRequest,
  validateNewModuleRequest,
  type ModuleEvent,
  type ModuleInfo,
  type ModuleLintIssue,
  type ModuleRunError,
  type ModulesEnvProblem,
  type ModulesStatus,
  type NewModuleResult
} from '../shared/cosintModules'
import {
  buildEnginePipArgv,
  buildVenvArgv,
  findPythonInRange,
  isPythonEnvFailure,
  minimalEnv,
  parsePythonVersion,
  pythonCandidates,
  pythonExecutableInVenv,
  resolveCosintRoot,
  runCli,
  versionedPythonCandidates,
  type FindPythonInRangeResult,
  type PythonCandidate,
  type RunCliOptions,
  type RunCliResult
} from './cosintCli'
// v2.0 : add-ons (outils externes installés à la demande) — voir addons.ts.
import { checkLockText, hasAddonPrefix, type PyVersion } from '../shared/addonCatalog'
import { abortAllAddons, cancelAddonByRunId, runAddonFromLookup, setupAddons } from './addons'
import { addonLocksDir, venvFailureHint, writeFileAtomic } from './addonsCore'
// Plage de Python du moteur : une seule source pour le main, l'interface et les tests.
import { ENGINE_PYTHON_MAX_EXCLUSIVE, ENGINE_PYTHON_MIN, ENGINE_PYTHON_RANGE } from '../shared/pythonSupport'
// Langue des textes natifs et textes traduits du journal de préparation (T-0009, I6).
import { mainLocale } from './locale'
import { SETUP_TEXT } from './setupText'
// Empreinte du verrou écrite dans l'environnement géré (python-env/cosint-env.json) — voir engineEnv.ts.
import {
  ENGINE_ENV_MARKER,
  ENGINE_ENV_MARKER_MAX_BYTES,
  engineEnvMarkerText,
  engineEnvMatchesLock,
  engineLockDigest,
  isManagedVenvPython
} from './engineEnv'
// Market des modules (catalogue livré, installation par copie, import d'un dossier) — voir moduleMarket.ts.
import { decorateModules, type MarketIndex, type MarketRecord } from '../shared/moduleMarket'
import {
  isMarketBusy,
  isMarketBusyElsewhere,
  loadMarketIndex,
  setupModuleMarket,
  type MarketConfirmRequest
} from './moduleMarket'
import { marketRecordFile, readMarketRecords } from './moduleMarketCore'
// v2.0 : plusieurs fenêtres — diffusion des états communs, politique réseau par fenêtre.
import { broadcastToWindows, notifySharedChanged, onWindowClosed, onWindowRendererGone, ownerIdOf } from './windows'
import { NetworkPolicy } from './windowsCore'
// v2.0 : photos de profil trouvées (téléchargées après la recherche, octets seulement) — voir profilePhotos.ts.
import { abortAllPhotoFetches, rememberRunPhotos, setupProfilePhotos } from './profilePhotos'

/**
 * Version minimale exigée par cosint/pyproject.toml. Valeur tirée de
 * src/shared/pythonSupport.ts (ENGINE_PYTHON_MIN), source unique de la plage.
 */
const MIN_PYTHON = { minMajor: ENGINE_PYTHON_MIN[0], minMinor: ENGINE_PYTHON_MIN[1] }

/**
 * Verrou de l'environnement du moteur (cosint/requirements.lock.txt) : versions figées
 * et empreintes sha256, installé avec `--require-hashes --no-deps --only-binary=:all:`
 * comme les add-ons. Régénération : voir l'en-tête de cosint/requirements.lock.txt.
 */
const ENGINE_LOCK_FILE = 'requirements.lock.txt'
const MAX_LOCK_BYTES = 1024 * 1024

/**
 * Borne haute (exclue) du Python qui CRÉE l'environnement géré : le verrou n'installe
 * que des roues, et PyYAML 6.0.3 n'en publie pas au-delà de cp314. À relever avec le
 * verrou. (Un interpréteur choisi à la main, déjà équipé, n'est pas concerné.)
 * Nom gardé (l'en-tête du verrou le cite) ; valeur tirée de src/shared/pythonSupport.ts
 * (ENGINE_PYTHON_MAX_EXCLUSIVE) : c'est là qu'on la relève, les textes et le lien suivent.
 */
const ENGINE_SETUP_MAX_EXCLUSIVE: PyVersion = ENGINE_PYTHON_MAX_EXCLUSIVE

/** Recherches simultanées au plus. */
const MAX_CONCURRENT_RUNS = 3

/** Délais des commandes courtes (liste, lint, création) et de l'installation. */
const SHORT_TIMEOUT_MS = 120_000
const VENV_TIMEOUT_MS = 180_000
const PIP_TIMEOUT_MS = 10 * 60_000

/** Taille maximale relue pour le fichier de configuration et le rapport. */
const MAX_CONFIG_BYTES = 64 * 1024

/**
 * Modules importés pour juger l'environnement prêt (cosint/requirements.txt). Toute
 * dépendance ajoutée à requirements.txt DOIT figurer ici ET dans le verrou
 * cosint/requirements.lock.txt (à régénérer, voir son en-tête) : un environnement préparé
 * avant l'ajout est alors signalé « à préparer » et « Préparer l'environnement
 * Python » relance pip (idempotent : seules les dépendances manquantes s'installent).
 */
const RUNTIME_IMPORTS = ['cli.cosint', 'httpx', 'pydantic', 'yaml', 'bs4', 'phonenumbers']

/** Préfixe du module CLI (lancé avec cwd = racine cosint/). */
const CLI_MODULE = ['-m', 'cli.cosint']

function meetsMinPython(v: { major: number; minor: number }): boolean {
  return v.major > MIN_PYTHON.minMajor || (v.major === MIN_PYTHON.minMajor && v.minor >= MIN_PYTHON.minMinor)
}

interface Paths {
  cosintRoot: string
  bundledModulesDir: string
  userModulesDir: string
  venvDir: string
  configFile: string
  pycacheDir: string
  userData: string
}

/** Interpréteur retenu et état de son environnement (mis en cache). */
interface Resolution {
  python: PythonCandidate | null
  pythonVersion: string | null
  envReady: boolean
  cosintVersion: string | null
  problem: 'python-missing' | 'python-too-old' | 'python-too-new' | 'env-missing' | null
  /** Plage acceptée pour préparer l'environnement (avec « python-too-new »). */
  pythonRange?: string
}

let paths: Paths | null = null
/**
 * Autorisation réseau EFFECTIVE. v2.0 (plusieurs fenêtres) : chaque fenêtre transmet sa
 * politique ; l'autorisation exige que toutes celles qui se sont prononcées l'accordent
 * (NetworkPolicy, windowsCore.ts) — une fenêtre en « 100 % local » l'emporte toujours.
 */
let networkAllowed = false
const networkPolicy = new NetworkPolicy()
let resolution: Resolution | null = null
let resolving: Promise<Resolution> | null = null
let modulesCache: ModuleInfo[] | null = null
/**
 * Avancé à chaque opération du Market qui change les dossiers de modules : une liste
 * dont la commande Python a démarré AVANT ne doit pas redevenir le cache APRÈS (elle
 * décrirait l'ancien contenu : module installé absent, module supprimé encore présent).
 */
let modulesEpoch = 0
let setupRunning: Promise<ModulesStatus> | null = null
const setupController = { current: null as AbortController | null }
const runs = new Map<string, AbortController>()
/**
 * Recherches « à demande explicite » en cours (runId ; cf. EXPLICIT_ONLY_MODULES) : au plus
 * UNE à la fois pour TOUTE l'application. Chaque fenêtre a sa propre file d'attente dans
 * son renderer et n'y voit que ses recherches : sans cette borne ici, deux ou trois
 * fenêtres lanceraient en même temps deux ou trois balayages de plusieurs centaines de
 * sites, chacun dans son processus Python avec son propre seau de débit.
 */
const explicitRuns = new Set<string>()
/** Commandes courtes en cours (sondes, liste, lint, création) : tuées à la fermeture. */
const shortRuns = new Set<AbortController>()
let quitting = false

/**
 * runCli suivi : le processus est enregistré dans `shortRuns` le temps de son
 * exécution et interrompu par `will-quit` (aucun Python ne survit à l'application).
 */
async function runTracked(
  exe: string,
  args: string[],
  argv: string[],
  opts: RunCliOptions
): Promise<RunCliResult> {
  const controller = new AbortController()
  const outer = opts.signal
  const forward = (): void => controller.abort()
  if (outer) {
    if (outer.aborted) controller.abort()
    else outer.addEventListener('abort', forward, { once: true })
  }
  if (quitting) controller.abort()
  shortRuns.add(controller)
  try {
    return await runCli(exe, args, argv, { ...opts, signal: controller.signal })
  } finally {
    shortRuns.delete(controller)
    outer?.removeEventListener('abort', forward)
  }
}

/** Version d'un interpréteur (`-c "import sys;print(sys.version)"`), sonde suivie. */
async function probeVersion(
  candidate: PythonCandidate,
  opts: { env: Record<string, string>; cwd: string; signal?: AbortSignal }
): Promise<{ version: string; major: number; minor: number } | null> {
  const res = await runTracked(candidate.exe, candidate.args, ['-c', 'import sys;print(sys.version)'], {
    cwd: opts.cwd,
    env: opts.env,
    timeoutMs: 15_000,
    maxStdoutBytes: 64 * 1024,
    signal: opts.signal
  })
  if (res.code !== 0 || res.timedOut || res.overflow || res.spawnError || res.cancelled) return null
  return parsePythonVersion(res.stdout)
}

function getPaths(): Paths {
  if (paths) return paths
  const userData = app.getPath('userData')
  const cosintRoot = resolveCosintRoot({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath()
  })
  paths = {
    cosintRoot,
    bundledModulesDir: join(cosintRoot, 'modules'),
    userModulesDir: join(userData, 'cosint-modules'),
    venvDir: join(userData, 'python-env'),
    configFile: join(userData, 'cosint-modules.json'),
    pycacheDir: join(userData, 'python-cache'),
    userData
  }
  return paths
}

function cliEnv(p: Paths): Record<string, string> {
  return minimalEnv(process.env, { PYTHONPATH: p.cosintRoot, PYTHONPYCACHEPREFIX: p.pycacheDir })
}

function cosintPresent(p: Paths): boolean {
  try {
    return statSync(join(p.cosintRoot, 'cli', 'cosint.py')).isFile()
  } catch {
    return false
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Lit un petit fichier via un seul descripteur : taille vérifiée sur le handle
 * (fstat) AVANT toute lecture, puis au plus maxBytes + 1 octets lus — un fichier
 * qui grossit entre-temps est refusé sans jamais être chargé en entier.
 */
async function readSmallFile(path: string, maxBytes: number): Promise<string | null> {
  try {
    const handle = await open(path, 'r')
    try {
      const info = await handle.stat()
      if (info.size > maxBytes) return null
      const chunks: Buffer[] = []
      let total = 0
      const chunkSize = Math.max(1, Math.min(maxBytes + 1, info.size + 1, 1024 * 1024))
      while (total <= maxBytes) {
        const chunk = Buffer.alloc(Math.min(chunkSize, maxBytes + 1 - total))
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, total)
        if (bytesRead === 0) break
        chunks.push(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead))
        total += bytesRead
      }
      return total > maxBytes ? null : Buffer.concat(chunks, total).toString('utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
  } catch {
    return null
  }
}

/** Chemin d'interpréteur choisi par l'utilisateur (cosint-modules.json) ; null sinon. */
async function readConfiguredPython(p: Paths): Promise<string | null> {
  const text = await readSmallFile(p.configFile, MAX_CONFIG_BYTES)
  if (text === null) return null
  try {
    const data = JSON.parse(text) as { pythonPath?: unknown }
    const value = data.pythonPath
    if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return null
    return isAbsolute(value) ? value : null
  } catch {
    return null
  }
}

/**
 * L'environnement GÉRÉ porte-t-il l'empreinte du verrou livré ? Deux lectures de fichier,
 * aucun processus. Faux si le verrou est illisible, si python-env/cosint-env.json manque
 * ou est faux, ou si les deux empreintes diffèrent (verrou rafraîchi par une mise à jour).
 */
async function managedEnvMatchesLock(p: Paths): Promise<boolean> {
  const lockText = await readSmallFile(join(p.cosintRoot, ENGINE_LOCK_FILE), MAX_LOCK_BYTES)
  if (lockText === null) return false
  const marker = await readSmallFile(join(p.venvDir, ENGINE_ENV_MARKER), ENGINE_ENV_MARKER_MAX_BYTES)
  return engineEnvMatchesLock(marker, lockText)
}

/**
 * Dépendances importables ? Puis version via `-m cli.cosint --version` (facultative).
 *
 * Environnement géré (userData/python-env, créé par runSetup) : il n'est prêt que s'il
 * porte AUSSI l'empreinte du verrou livré, contrôlée avant de lancer Python. Sans cela,
 * un verrou rafraîchi (correctif de sécurité) n'atteindrait jamais un poste déjà préparé.
 * Est « géré » tout interpréteur rangé dans python-env/Scripts (ou bin), y compris choisi
 * à la main (isManagedVenvPython). Un interpréteur choisi ailleurs, le .venv de développement
 * ou un Python système déjà équipé ne sont pas créés par runSetup : ils restent jugés sur
 * leurs imports seuls.
 * `ignoreLock` : imports seuls, même pour le venv géré (runSetup, avant d'écrire l'empreinte).
 */
async function checkCosintEnv(
  py: PythonCandidate,
  p: Paths,
  opts: { ignoreLock?: boolean } = {}
): Promise<{ ready: boolean; version: string | null }> {
  if (opts.ignoreLock !== true && isManagedVenvPython(py, p.venvDir, process.platform)) {
    if (!(await managedEnvMatchesLock(p))) return { ready: false, version: null }
  }
  const base = { cwd: p.cosintRoot, env: cliEnv(p), timeoutMs: 30_000, maxStdoutBytes: 256 * 1024 }
  // La CLI importe ses dépendances paresseusement : on vérifie donc
  // explicitement qu'elles sont importables (requirements.txt).
  const deps = await runTracked(py.exe, py.args, ['-c', `import ${RUNTIME_IMPORTS.join(', ')}`], base)
  if (deps.code !== 0) return { ready: false, version: null }
  const version = await runTracked(py.exe, py.args, [...CLI_MODULE, '--version'], base)
  return {
    ready: true,
    version: version.code === 0 ? parseCosintVersion(`${version.stdout}\n${version.stderr}`) : null
  }
}

/** true si « X.Y.Z » est sous la borne haute (exclue) de la préparation du moteur. */
function belowEngineSetupMax(version: string): boolean {
  const match = /^(\d+)\.(\d+)/.exec(version)
  if (!match) return true
  const major = Number(match[1])
  const minor = Number(match[2])
  return major < ENGINE_SETUP_MAX_EXCLUSIVE[0] || (major === ENGINE_SETUP_MAX_EXCLUSIVE[0] && minor < ENGINE_SETUP_MAX_EXCLUSIVE[1])
}

/**
 * Choisit l'interpréteur : le premier candidat ≥ 3.11 dont l'environnement
 * importe la CLI ; à défaut le premier ≥ 3.11 (environnement à installer).
 */
async function resolvePython(p: Paths): Promise<Resolution> {
  const configured = await readConfiguredPython(p)
  const candidates = pythonCandidates({
    configured,
    managedVenv: p.venvDir,
    devRoot: app.isPackaged ? null : p.cosintRoot,
    platform: process.platform
  })
  const env = cliEnv(p)
  let fallback: { py: PythonCandidate; version: string } | null = null
  let sawTooOld = false
  const present = cosintPresent(p)
  for (const candidate of candidates) {
    const probe = await probeVersion(candidate, { env, cwd: p.userData })
    if (!probe) continue
    if (!meetsMinPython(probe)) {
      sawTooOld = true
      continue
    }
    if (!fallback) fallback = { py: candidate, version: probe.version }
    if (!present) break
    const check = await checkCosintEnv(candidate, p)
    if (check.ready) {
      return {
        python: candidate,
        pythonVersion: probe.version,
        envReady: true,
        cosintVersion: check.version,
        problem: null
      }
    }
  }
  if (!fallback) {
    // Le Python par défaut est absent ou trop ancien : un interpréteur VERSIONNÉ de la
    // plage (`py -3.X`, `python3.X`, ex. python3.12 à côté d'un python3 3.10) convient
    // pour préparer l'environnement — sans cela l'état resterait « trop ancien » et la
    // préparation, qui sait le trouver (findSystemPython), ne serait jamais proposée.
    const versioned = versionedPythonCandidates(
      [MIN_PYTHON.minMajor, MIN_PYTHON.minMinor],
      ENGINE_SETUP_MAX_EXCLUSIVE,
      process.platform
    )
    for (const candidate of versioned) {
      if (quitting) break
      const probe = await probeVersion(candidate, { env, cwd: p.userData })
      if (!probe || !meetsMinPython(probe)) continue
      if (present) {
        const check = await checkCosintEnv(candidate, p)
        if (check.ready) {
          return {
            python: candidate,
            pythonVersion: probe.version,
            envReady: true,
            cosintVersion: check.version,
            problem: null
          }
        }
      }
      fallback = { py: candidate, version: probe.version }
      break
    }
  }
  if (fallback) {
    // Python ≥ 3.11 trouvé mais AU-DESSUS de la plage couverte par le verrou (3.15 seul
    // sur le poste) : la préparation échouerait. On vérifie qu'aucun interpréteur système
    // de la plage n'existe (mêmes candidats que la préparation) ; si c'est le cas, l'état
    // dit pourquoi, avec la plage, au lieu de proposer une préparation vouée à l'échec.
    if (present && !quitting && !belowEngineSetupMax(fallback.version)) {
      const search = await findSystemPython([MIN_PYTHON.minMajor, MIN_PYTHON.minMinor], ENGINE_SETUP_MAX_EXCLUSIVE)
      if (!search.ok && search.problem === 'python-too-new') {
        return {
          python: fallback.py,
          pythonVersion: fallback.version,
          envReady: false,
          cosintVersion: null,
          problem: 'python-too-new',
          pythonRange: search.range
        }
      }
    }
    return {
      python: fallback.py,
      pythonVersion: fallback.version,
      envReady: false,
      cosintVersion: null,
      problem: 'env-missing'
    }
  }
  return {
    python: null,
    pythonVersion: null,
    envReady: false,
    cosintVersion: null,
    problem: sawTooOld ? 'python-too-old' : 'python-missing'
  }
}

/** Résolution mise en cache ; `force` la recalcule (après installation ou choix). */
async function getResolution(force = false): Promise<Resolution> {
  if (!force && resolution) return resolution
  if (resolving) {
    if (!force) return resolving
    // Recalcul forcé (fin d'installation, choix de Python) : une sonde lancée
    // AVANT l'installation renverrait un état périmé (« à installer » alors
    // que pip vient de réussir). On l'attend, puis on relance une sonde neuve.
    await resolving.catch(() => undefined)
    if (resolving) return resolving
  }
  const p = getPaths()
  resolving = resolvePython(p)
    .catch(
      (): Resolution => ({
        python: null,
        pythonVersion: null,
        envReady: false,
        cosintVersion: null,
        problem: 'python-missing'
      })
    )
    .then((r) => {
      resolution = r
      return r
    })
    .finally(() => {
      resolving = null
    })
  return resolving
}

function toStatus(r: Resolution): ModulesStatus {
  const p = getPaths()
  let problem: ModulesEnvProblem | null = null
  if (!cosintPresent(p)) problem = 'cosint-missing'
  else if (r.problem === 'python-missing' || r.problem === 'python-too-old' || r.problem === 'python-too-new') {
    problem = r.problem
  } else if (!networkAllowed) problem = 'network-disabled'
  else if (r.problem === 'env-missing' || !r.envReady) problem = 'env-missing'
  return {
    ready: problem === null,
    problem,
    pythonPath: r.python ? [r.python.exe, ...r.python.args].join(' ') : null,
    pythonVersion: r.pythonVersion,
    ...(problem === 'python-too-new' && r.pythonRange ? { pythonRange: r.pythonRange } : {}),
    envReady: r.envReady,
    cosintVersion: r.cosintVersion,
    userModulesDir: p.userModulesDir
  }
}

async function currentStatus(force = false): Promise<ModulesStatus> {
  try {
    return toStatus(await getResolution(force))
  } catch {
    return {
      ready: false,
      problem: 'python-missing',
      pythonPath: null,
      pythonVersion: null,
      envReady: false,
      cosintVersion: null,
      userModulesDir: getPaths().userModulesDir
    }
  }
}

/** Envoi vers le renderer demandeur, seulement s'il existe encore. */
function sendEvent(sender: WebContents, payload: ModuleEvent): void {
  try {
    if (!sender.isDestroyed()) sender.send('modules:event', payload)
  } catch {
    // fenêtre fermée entre-temps
  }
}

/** Interpréteur prêt (environnement installé) ou null. */
async function readyPython(): Promise<PythonCandidate | null> {
  const r = await getResolution()
  return r.python && r.envReady && cosintPresent(getPaths()) ? r.python : null
}

/** Lance une commande courte de la CLI (liste, lint, création). */
async function runShort(py: PythonCandidate, argv: string[]): Promise<RunCliResult> {
  const p = getPaths()
  return runTracked(py.exe, py.args, [...CLI_MODULE, ...argv], {
    cwd: p.cosintRoot,
    env: cliEnv(p),
    timeoutMs: SHORT_TIMEOUT_MS,
    maxStdoutBytes: MODULE_LIMITS.maxStdoutBytes
  })
}

async function listModules(refresh: boolean): Promise<ModuleInfo[]> {
  if (!refresh && modulesCache) return modulesCache
  const py = await readyPython()
  if (!py) return []
  const p = getPaths()
  await mkdir(p.userModulesDir, { recursive: true }).catch(() => undefined)
  const epoch = modulesEpoch
  const res = await runShort(py, buildListArgv([p.bundledModulesDir, p.userModulesDir]))
  if (!res.cancelled && !res.timedOut && isPythonEnvFailure(res)) {
    // L'environnement a peut-être disparu depuis la dernière sonde : on re-sonde. S'il
    // est toujours prêt (échec propre à cette commande), la liste connue est conservée.
    const previous = modulesCache
    await reprobeEnvironment()
    if (!resolution?.envReady) return []
    modulesCache = previous
    return previous ?? []
  }
  if (res.code !== 0 || res.timedOut || res.overflow) return modulesCache ?? []
  // v2.0 : « addon_ » est un espace de noms réservé aux add-ons (jamais un module Python).
  const parsed = parseModuleList(res.stdout, { bundled: p.bundledModulesDir, user: p.userModulesDir }).filter(
    (m) => !hasAddonPrefix(m.slug)
  )
  // Market : `source` et, pour une installation du Market, les types d'entité du catalogue.
  // Catalogue ou traces illisibles : valeurs par défaut (aucun module n'est écarté).
  let index: MarketIndex | null = null
  let records: MarketRecord[] = []
  try {
    index = await loadMarketIndex(p.cosintRoot)
    records = await readMarketRecords(marketRecordFile(p.userData))
  } catch {
    // valeurs par défaut ci-dessus
  }
  const decorated = decorateModules(parsed, index, records)
  // Dossiers changés par le Market pendant la commande : résultat rendu, jamais mis en cache.
  if (epoch !== modulesEpoch) return decorated
  modulesCache = decorated
  return decorated
}

/**
 * L'environnement mis en cache n'est plus fiable (interpréteur ou venv disparu pendant
 * que l'application tourne : mise à jour de Python, quarantaine antivirus, nettoyage) :
 * on oublie la résolution et la liste des modules, puis on relance UNE sonde. Le
 * prochain `modules:status` dit alors la vérité au lieu de « prêt ».
 */
async function reprobeEnvironment(): Promise<void> {
  resolution = null
  modulesCache = null
  if (quitting) return
  await getResolution(true).catch(() => undefined)
}

/** Dernière ligne non vide de stderr (détail d'erreur, borné). */
function lastLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const last = lines[lines.length - 1]
  return last ? last.slice(0, 300) : undefined
}

/** Exécute une recherche et pousse progress / done / error au renderer. */
async function executeLookup(
  runId: string,
  sender: WebContents,
  controller: AbortController,
  py: PythonCandidate,
  argvFor: (outFile: string) => string[]
): Promise<void> {
  const p = getPaths()
  let tempDir: string | null = null
  const onDestroyed = (): void => controller.abort()
  try {
    sender.once('destroyed', onDestroyed)
    tempDir = await mkdtemp(join(tmpdir(), 'cosint-lookup-'))
    const outFile = join(tempDir, 'report.json')
    // Défense en profondeur : mode 100 % local activé pendant mkdtemp → annulé
    // (runCli ne lance rien si le signal est déjà annulé).
    if (!networkAllowed || quitting) controller.abort()
    // Progression plafonnée par exécution (lignes et longueur) : un module bavard ne
    // peut pas inonder l'IPC ni le renderer.
    const limitProgress = createProgressLimiter()
    const res = await runCli(py.exe, py.args, [...CLI_MODULE, ...argvFor(outFile)], {
      cwd: p.cosintRoot,
      env: cliEnv(p),
      timeoutMs: MODULE_LIMITS.runTimeoutMs,
      maxStdoutBytes: MODULE_LIMITS.maxStdoutBytes,
      signal: controller.signal,
      onStderrLine: (line) => {
        const limited = limitProgress(line)
        if (limited !== null) sendEvent(sender, { runId, type: 'progress', line: limited })
      }
    })
    const fail = (code: ModuleRunError, detail?: string): void =>
      sendEvent(sender, detail ? { runId, type: 'error', code, detail } : { runId, type: 'error', code })
    // Le rapport est lu AVANT de conclure au délai dépassé : écrit de façon atomique,
    // il est cohérent même si le processus a été tué pendant un arrêt trop lent. Tué ou
    // arrêté anormalement en cours de run, il reste l'instantané `partial: true` du
    // moteur : classifyLookupRun le garde (résultats déjà obtenus) au lieu de tout jeter.
    const readable = !res.cancelled && !res.spawnError && !res.overflow
    const text = readable ? await readSmallFile(outFile, MODULE_LIMITS.maxStdoutBytes) : null
    const report = text === null ? null : parseLookupReport(text)
    // Sans module éligible, la CLI écrit un rapport VIDE et sort avec le code 1.
    const result = classifyLookupRun(
      {
        code: res.code,
        timedOut: res.timedOut,
        cancelled: res.cancelled,
        overflow: res.overflow,
        spawnFailed: res.spawnError !== null
      },
      report
    )
    if (result.kind === 'done') {
      // Photos candidates notées AVANT `done` : le renderer les demande dès qu'il a écrit
      // les résultats, et seules les adresses de CE rapport, pour CETTE fenêtre, seront servies.
      rememberRunPhotos(runId, sender.id, result.report)
      sendEvent(sender, { runId, type: 'done', report: result.report })
      return
    }
    // Interpréteur introuvable ou dépendance qui ne s'importe plus (aucun rapport) :
    // l'état « prêt » en cache est faux, on re-sonde avant de signaler l'erreur.
    if (
      result.code === 'spawn-failed' ||
      (result.code === 'bad-output' && report === null && !res.overflow && isPythonEnvFailure(res))
    ) {
      await reprobeEnvironment()
    }
    if (result.code === 'spawn-failed') return fail('spawn-failed', res.spawnError?.slice(0, 300))
    return fail(result.code, result.code === 'bad-output' ? lastLine(res.stderr) : undefined)
  } catch {
    sendEvent(sender, { runId, type: 'error', code: 'spawn-failed' })
  } finally {
    runs.delete(runId)
    explicitRuns.delete(runId)
    try {
      sender.removeListener('destroyed', onDestroyed)
    } catch {
      // déjà détruit
    }
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Premier interpréteur SYSTÈME (jamais le venv géré python-env) dont la version est
 * dans [min, maxExclusive) : interpréteur choisi (Paramètres) d'abord, puis `py -3`,
 * `python3`, `python` (interpréteur par défaut), puis les interpréteurs VERSIONNÉS de
 * la plage (`py -3.X`, `python3.X`) : un Python par défaut trop récent ou trop ancien
 * n'empêche plus d'utiliser un 3.X convenable installé à côté. En cas d'échec, le
 * motif distingue « trop ancien » de « trop récent » et porte la plage acceptée.
 * Sondes suivies et annulables. Partagé par la préparation de l'environnement et
 * l'installation des add-ons (v2.0).
 */
async function findSystemPython(
  min: PyVersion,
  maxExclusive: PyVersion | null,
  signal?: AbortSignal
): Promise<FindPythonInRangeResult> {
  const p = getPaths()
  const configured = await readConfiguredPython(p)
  // Le venv géré est écarté avec la même règle que le contrôle d'empreinte : un interpréteur
  // choisi à la main qui le désigne sous une autre écriture (bin/python3, autre casse) en fait
  // partie. Sinon la préparation recréerait python-env (--clear) avec un interpréteur rangé dedans.
  const system = pythonCandidates({
    configured,
    managedVenv: p.venvDir,
    devRoot: null,
    platform: process.platform
  }).filter((c) => !isManagedVenvPython(c, p.venvDir, process.platform))
  const env = cliEnv(p)
  return findPythonInRange(
    [...system, ...versionedPythonCandidates(min, maxExclusive, process.platform)],
    { min, maxExclusive },
    (candidate) => probeVersion(candidate, { env, cwd: p.userData, signal }),
    signal
  )
}

/**
 * Crée l'environnement géré : venv, puis pip à partir du verrou à empreintes
 * (cosint/requirements.lock.txt), puis vérification que les dépendances s'importent,
 * puis empreinte du verrou dans python-env/cosint-env.json (sans elle : « à préparer »).
 */
async function runSetup(sender: WebContents): Promise<ModulesStatus> {
  const p = getPaths()
  // Langue du journal : lue UNE seule fois (elle ne change pas au milieu d'un journal).
  const text = SETUP_TEXT[mainLocale()]
  const limitProgress = createProgressLimiter()
  const progress = (line: string): void => {
    const limited = limitProgress(line)
    if (limited === null) return
    // La préparation est COMMUNE à toutes les fenêtres (une seule à la fois, voir
    // `setupRunning`) : son journal va à la fenêtre qui l'a lancée ET aux autres — une
    // fenêtre qui s'y joint en cours de route voit la suite.
    const payload: ModuleEvent = { runId: 'setup', type: 'progress', line: limited }
    sendEvent(sender, payload)
    broadcastToWindows('modules:event', payload, sender)
  }
  if (!cosintPresent(p) || !networkAllowed) return currentStatus()
  // Verrou à empreintes livré avec le moteur. Échec fermé : jamais de repli sur une
  // installation non épinglée (requirements.txt ne sert plus qu'à produire le verrou).
  const lockSource = join(p.cosintRoot, ENGINE_LOCK_FILE)
  if (!existsSync(lockSource)) {
    progress(text.lockMissing(ENGINE_LOCK_FILE))
    return currentStatus()
  }
  // Relu une seule fois et contrôlé : uniquement des lignes `nom==version --hash=sha256:…`
  // (aucune option pip, URL ni chemin). pip installe ensuite CES octets, pas le fichier.
  const lockText = await readSmallFile(lockSource, MAX_LOCK_BYTES)
  const lockCheck = lockText === null ? null : checkLockText(lockText)
  if (lockText === null || !lockCheck || !lockCheck.ok) {
    progress(text.lockInvalid(ENGINE_LOCK_FILE))
    return currentStatus()
  }

  // Contrôleur publié AVANT toute attente : passer en mode 100 % local pendant
  // la recherche de Python doit pouvoir annuler la préparation.
  const controller = new AbortController()
  setupController.current = controller
  const stopped = (): boolean => !networkAllowed || controller.signal.aborted
  let stagingDir: string | null = null
  try {
    // Interpréteur SYSTÈME (jamais le venv géré lui-même) pour créer l'environnement :
    // premier dans la plage couverte par le verrou (sondes suivies et annulables).
    const env = cliEnv(p)
    const search = stopped()
      ? null
      : await findSystemPython(
          [MIN_PYTHON.minMajor, MIN_PYTHON.minMinor],
          ENGINE_SETUP_MAX_EXCLUSIVE,
          controller.signal
        )
    if (search && !search.ok && !stopped()) {
      if (search.problem === 'python-too-new') {
        progress(text.pythonTooNew(search.version ?? '', search.range))
      } else if (search.problem === 'python-too-old') {
        progress(text.pythonTooOld(search.version ?? '', search.range))
      } else {
        progress(text.pythonMissing(search.range))
      }
    }
    const found = search && search.ok ? search : null
    if (!found || stopped()) return currentStatus(true)

    // Un venv existant qui n'importe plus ses dépendances (Python de base mis à jour ou
    // retiré : roues compilées pour l'ancienne ABI, que pip croirait satisfaites) est
    // VIDÉ avant d'être recréé. Un venv sain est conservé (réinstallation idempotente).
    const venvPython = pythonExecutableInVenv(p.venvDir, process.platform)
    // Idem si le venv a été créé par un AUTRE mineur de Python que celui retenu : `venv`
    // le rattacherait au nouveau Python en gardant les roues de l'ancien.
    // Imports seuls (`ignoreLock`) : un venv sain dont seule l'empreinte diffère (verrou
    // rafraîchi) n'est PAS vidé ; pip, lancé sur le verrou, remet chaque paquet à la version
    // épinglée et ne télécharge que ce qui a changé. (Un paquet retiré du verrou reste installé.)
    let clear = false
    if (existsSync(p.venvDir)) {
      const current = await probeVersion({ exe: venvPython, args: [] }, { env, cwd: p.userData, signal: controller.signal })
      const sameMinor = current !== null && found.version.startsWith(`${current.major}.${current.minor}.`)
      clear = !sameMinor || !(await checkCosintEnv({ exe: venvPython, args: [] }, p, { ignoreLock: true })).ready
    }
    if (stopped()) return currentStatus(true)

    progress(text.creatingEnv(found.version))
    const venv = await runCli(found.exe, found.args, buildVenvArgv(p.venvDir, clear), {
      cwd: p.userData,
      env,
      timeoutMs: VENV_TIMEOUT_MS,
      maxStdoutBytes: 4 * 1024 * 1024,
      signal: controller.signal,
      onStdoutLine: progress,
      onStderrLine: progress
    })
    if (venv.code !== 0) {
      progress(lastLine(venv.stderr) ?? text.venvFailed)
      // Debian/Ubuntu sans python3-venv (« ensurepip is not available », écrit sur STDOUT) :
      // la cause et la commande apt en DERNIÈRE ligne, comme pour les add-ons (addons.ts).
      // Rien après une annulation, un délai dépassé ou un lancement impossible.
      const hint =
        venv.cancelled || venv.timedOut || venv.spawnError ? null : venvFailureHint(`${venv.stdout}\n${venv.stderr}`)
      if (hint) progress(hint)
      return currentStatus(true)
    }
    if (stopped()) return currentStatus(true)
    progress(text.installingDeps)
    stagingDir = await mkdtemp(join(tmpdir(), 'cosint-setup-'))
    const lockCopy = join(stagingDir, ENGINE_LOCK_FILE)
    await writeFile(lockCopy, lockText, 'utf8')
    if (stopped()) return currentStatus(true)
    const pip = await runCli(venvPython, [], buildEnginePipArgv(lockCopy), {
      cwd: stagingDir,
      env,
      timeoutMs: PIP_TIMEOUT_MS,
      maxStdoutBytes: 64 * 1024 * 1024,
      signal: controller.signal,
      onStdoutLine: progress,
      onStderrLine: progress
    })
    if (pip.code !== 0) {
      progress(pip.timedOut ? text.installTimeout : lastLine(pip.stderr) ?? text.pipFailed)
    } else if (stopped()) {
      return currentStatus(true)
    } else if ((await checkCosintEnv({ exe: venvPython, args: [] }, p, { ignoreLock: true })).ready) {
      // Empreinte des octets que pip vient d'installer (lockText, relu et contrôlé au début :
      // jamais une seconde lecture du fichier), écrite APRÈS le contrôle des imports et AVANT
      // « prêt ». Une écriture qui échoue tombe dans le catch : l'environnement reste « à
      // préparer » (échec fermé). `venv --clear` efface ce fichier : il n'est écrit qu'ici.
      await writeFileAtomic(
        join(p.venvDir, ENGINE_ENV_MARKER),
        engineEnvMarkerText(engineLockDigest(lockText), found.version, new Date())
      )
      progress(text.ready)
    } else {
      // pip a réussi mais les dépendances ne s'importent pas : ne jamais annoncer « prêt ».
      progress(text.importsFail)
    }
  } catch {
    progress(text.setupFailed)
  } finally {
    setupController.current = null
    if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
  }
  modulesCache = null
  return currentStatus(true)
}

function windowOf(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

/** Fenêtre de l'expéditeur d'un canal du Market (null si elle n'existe plus). */
function marketWindow(sender: unknown): BrowserWindow | null {
  try {
    return BrowserWindow.fromWebContents(sender as WebContents)
  } catch {
    return null
  }
}

/**
 * Market : choix du dossier à importer par un dialogue du processus principal (même
 * schéma que modules:pick-python). Le chemin choisi ne quitte jamais le main.
 */
async function pickMarketFolder(sender: unknown, title: string): Promise<string | null> {
  const win = marketWindow(sender)
  const options = { title, properties: ['openDirectory' as const] }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const picked = result.filePaths[0]
  if (result.canceled || !picked || !isAbsolute(picked)) return null
  return picked
}

/** Market : confirmation native ; bouton par défaut et d'annulation = Annuler. */
async function confirmMarket(sender: unknown, request: MarketConfirmRequest): Promise<boolean> {
  const win = marketWindow(sender)
  const options = {
    type: request.kind === 'uninstall' ? ('question' as const) : ('warning' as const),
    title: request.title,
    message: request.message,
    detail: request.detail,
    buttons: [request.confirmLabel, request.cancelLabel],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  }
  const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  return result.response === 0
}

export function setupCosintModules(): void {
  // Tant que l'environnement n'est pas prêt, chaque demande re-sonde (Python a
  // pu être installé entre-temps) ; une fois prêt, le résultat est mis en cache.
  ipcMain.handle('modules:status', async (): Promise<ModulesStatus> =>
    currentStatus(resolution !== null && !resolution.envReady)
  )

  ipcMain.handle('modules:setup', async (event): Promise<ModulesStatus> => {
    try {
      if (!setupRunning) {
        const starter = event.sender
        setupRunning = runSetup(starter).finally(() => {
          setupRunning = null
          // Les autres fenêtres relisent l'état de l'environnement (prêt ou non).
          notifySharedChanged('env', starter)
        })
      }
      return await setupRunning
    } catch {
      return currentStatus()
    }
  })

  ipcMain.handle('modules:pick-python', async (event): Promise<ModulesStatus> => {
    try {
      const p = getPaths()
      const win = windowOf(event)
      const options = {
        title: SETUP_TEXT[mainLocale()].pickPythonTitle(ENGINE_PYTHON_RANGE),
        properties: ['openFile' as const],
        filters: process.platform === 'win32' ? [{ name: 'Python', extensions: ['exe'] }] : []
      }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      const picked = result.filePaths[0]
      if (result.canceled || !picked || !isAbsolute(picked)) return currentStatus()
      const probe = await probeVersion({ exe: picked, args: [] }, { env: cliEnv(p), cwd: p.userData })
      if (probe === null || !meetsMinPython(probe)) return currentStatus()
      await mkdir(p.userData, { recursive: true }).catch(() => undefined)
      await writeFile(p.configFile, JSON.stringify({ pythonPath: picked }, null, 2), 'utf8')
      modulesCache = null
      notifySharedChanged('env', event.sender)
      return currentStatus(true)
    } catch {
      return currentStatus()
    }
  })

  ipcMain.handle('modules:list', async (_event, refresh: unknown): Promise<ModuleInfo[]> => {
    try {
      return await listModules(refresh === true)
    } catch {
      return []
    }
  })

  ipcMain.handle(
    'modules:lookup',
    async (event, payload: unknown): Promise<{ runId: string } | { error: ModuleRunError }> => {
      try {
        const req = validateLookupRequest(payload)
        if (!req) return { error: 'invalid-request' }
        // Échec fermé : aucune recherche sans autorisation réseau explicite.
        if (!networkAllowed) return { error: 'not-ready' }
        // v2.0 : un add-on se lance SEUL (un clic = un add-on) ; jamais mêlé à des
        // modules Python ni à un autre add-on. Il n'exige pas l'environnement cosint.
        if (req.modules.some((slug) => hasAddonPrefix(slug))) {
          if (req.modules.length !== 1) return { error: 'invalid-request' }
          return await runAddonFromLookup(event.sender, req)
        }
        if (runs.size >= MAX_CONCURRENT_RUNS) return { error: 'busy' }
        // Module « à demande explicite » : une seule recherche de ce genre à la fois, toutes
        // fenêtres confondues. « busy » : la fenêtre remet la sienne en file et réessaie.
        const explicit = req.modules.some((slug) => isExplicitOnlyModule(slug))
        if (explicit && explicitRuns.size > 0) return { error: 'busy' }
        const py = await readyPython()
        if (!py) return { error: 'not-ready' }
        // Seuls des modules admis, connus et non offensifs peuvent être lancés.
        const known = await listModules(false)
        const allowed = req.modules.every((slug) =>
          known.some((m) => m.slug === slug && m.state === 'declared' && m.tier !== 'offensive')
        )
        if (!allowed) return { error: 'invalid-request' }
        // Autre instance de l'application (même userData) en pleine opération du Market :
        // son verrou en mémoire est invisible d'ici, son fichier-verrou ne l'est pas.
        if (await isMarketBusyElsewhere(getPaths().userData)) return { error: 'not-ready' }
        if (runs.size >= MAX_CONCURRENT_RUNS) return { error: 'busy' }
        // Re-vérification après les attentes : le mode 100 % local a pu être
        // activé entre-temps, alors que cette recherche n'était pas encore dans
        // `runs` (et n'a donc pas été annulée). Aucun await entre ici et runs.set.
        if (!networkAllowed) return { error: 'not-ready' }
        // Même point synchrone : aucune recherche ne démarre pendant qu'une opération du
        // Market échange ou retire un dossier de module.
        if (isMarketBusy()) return { error: 'not-ready' }
        // Même point synchrone : une autre fenêtre a pu lancer la sienne pendant les attentes.
        if (explicit && explicitRuns.size > 0) return { error: 'busy' }
        const p = getPaths()
        const runId = randomUUID()
        const controller = new AbortController()
        runs.set(runId, controller)
        if (explicit) explicitRuns.add(runId)
        const timeoutS = Math.max(5, Math.floor(MODULE_LIMITS.runTimeoutMs / 1000) - 10)
        void executeLookup(runId, event.sender, controller, py, (outFile) =>
          buildLookupArgv(req, {
            outFile,
            modulesDirs: [p.bundledModulesDir, p.userModulesDir],
            timeoutS
          })
        )
        return { runId }
      } catch {
        return { error: 'spawn-failed' }
      }
    }
  )

  ipcMain.handle('modules:cancel', (_event, runId: unknown): boolean => {
    if (typeof runId !== 'string') return false
    if (runId === 'setup') {
      const controller = setupController.current
      if (!controller) return false
      controller.abort()
      return true
    }
    // v2.0 : installation d'add-on en cours ('addon-install:<id>').
    const addonCancel = cancelAddonByRunId(runId)
    if (addonCancel !== null) return addonCancel
    const controller = runs.get(runId)
    if (!controller) return false
    controller.abort()
    return true
  })

  ipcMain.handle('modules:create', async (event, payload: unknown): Promise<NewModuleResult> => {
    try {
      const req = validateNewModuleRequest(payload)
      if (!req) return { ok: false, error: 'invalid-request' }
      const py = await readyPython()
      if (!py) return { ok: false, error: 'not-ready' }
      const p = getPaths()
      await mkdir(p.userModulesDir, { recursive: true })
      if (await isMarketBusyElsewhere(p.userData)) return { ok: false, error: 'not-ready' }
      // Dernier point synchrone avant de lancer Python : refus pendant une opération du Market.
      if (isMarketBusy()) return { ok: false, error: 'not-ready' }
      const res = await runShort(py, buildNewArgv(req, p.userModulesDir))
      modulesCache = null
      notifySharedChanged('modules', event.sender)
      const parsed = parseNewModuleResult(res.stdout)
      if (parsed) return parsed
      return { ok: false, error: lastLine(res.stderr) ?? 'failed' }
    } catch {
      return { ok: false, error: 'failed' }
    }
  })

  ipcMain.handle(
    'modules:lint',
    async (_event, slug: unknown): Promise<{ ok: boolean; issues: ModuleLintIssue[] }> => {
      const neutral = { ok: false, issues: [] }
      try {
        if (!isValidSlug(slug)) return neutral
        const py = await readyPython()
        if (!py) return neutral
        const p = getPaths()
        // Dossier résolu CÔTÉ MAIN à partir du slug (jamais un chemin du renderer).
        const userDir = join(p.userModulesDir, slug)
        const bundledDir = join(p.bundledModulesDir, slug)
        const dir = isDirectory(userDir) ? userDir : isDirectory(bundledDir) ? bundledDir : null
        if (!dir) return neutral
        if (await isMarketBusyElsewhere(p.userData)) return neutral
        // Dernier point synchrone avant de lancer Python : refus pendant une opération du Market.
        if (isMarketBusy()) return neutral
        const res = await runShort(py, buildLintArgv(dir))
        return parseLintResult(res.stdout) ?? neutral
      } catch {
        return neutral
      }
    }
  )

  ipcMain.handle('modules:open-folder', async (_event, slug: unknown): Promise<boolean> => {
    try {
      const p = getPaths()
      let target: string
      if (slug === undefined || slug === null) {
        await mkdir(p.userModulesDir, { recursive: true })
        target = p.userModulesDir
      } else {
        // Seuls les modules UTILISATEUR s'ouvrent ; un module embarqué → false.
        if (!isValidSlug(slug)) return false
        target = join(p.userModulesDir, slug)
        if (!isDirectory(target)) return false
      }
      return (await shell.openPath(target)) === ''
    } catch {
      return false
    }
  })

  /** Applique l'autorisation effective ; son retrait interrompt tout ce qui tourne. */
  const applyNetworkPolicy = (next: { allowed: boolean; changed: boolean }, origin?: unknown): void => {
    networkAllowed = next.allowed
    // Passage en « 100 % local » : les recherches en cours sont interrompues.
    if (!networkAllowed) {
      for (const controller of runs.values()) controller.abort()
      setupController.current?.abort()
      abortAllAddons()
      // Photos de profil en cours de téléchargement : interrompues, rien n'est rendu.
      abortAllPhotoFetches()
    }
    // Les autres fenêtres affichent l'état réseau des modules : elles le relisent.
    if (next.changed) notifySharedChanged('env', origin)
  }

  ipcMain.handle('modules:set-network-allowed', (event, allowed: unknown): void => {
    applyNetworkPolicy(networkPolicy.set(ownerIdOf(event.sender), allowed === true), event.sender)
  })

  // Fenêtre fermée : sa politique ne compte plus (plus aucune fenêtre → refus).
  onWindowClosed((owner) => applyNetworkPolicy(networkPolicy.forget(owner)))
  // Renderer planté : même chose (sinon son ancien « 100 % local » bloquerait toutes les
  // autres fenêtres jusqu'à la fermeture de celle-ci) ; la page rechargée se prononce à nouveau.
  onWindowRendererGone((owner) => applyNetworkPolicy(networkPolicy.forget(owner)))

  // Aucun processus Python ne survit à l'application.
  // Recherches, préparation ET commandes courtes (sondes, liste, lint, création).
  app.on('will-quit', () => {
    quitting = true
    for (const controller of runs.values()) controller.abort()
    for (const controller of shortRuns) controller.abort()
    setupController.current?.abort()
    abortAllAddons()
    abortAllPhotoFetches()
  })

  // v2.0 : photos de profil (`modules:fetch-photos`, `modules:cancel-photos`). Même
  // autorisation réseau que les recherches : refusées en « 100 % local » et à la fermeture.
  setupProfilePhotos({ isNetworkAllowed: () => networkAllowed, isQuitting: () => quitting })

  // v2.0 : add-ons. Exécutions dans la même table `runs` (annulation, 100 % local,
  // fermeture) ; installation/exécution refusées sans autorisation réseau.
  setupAddons({
    getUserData: () => getPaths().userData,
    getLocksDir: () =>
      addonLocksDir({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }),
    isNetworkAllowed: () => networkAllowed,
    isQuitting: () => quitting,
    runs,
    maxConcurrentRuns: MAX_CONCURRENT_RUNS,
    // Motif (« python-too-new » compris), version vue et plage acceptée transmis tels quels.
    findSystemPython
  })

  // Market des modules : cinq canaux (liste, installation, mise à jour, suppression,
  // import). Aucun ne dépend du mode « 100 % local » : rien n'est téléchargé.
  setupModuleMarket({
    getPaths,
    runs,
    shortRuns,
    isSetupRunning: () => setupRunning !== null,
    isQuitting: () => quitting,
    readyPython,
    runShort,
    listModules,
    peekModules: () => modulesCache ?? [],
    invalidateModules: () => {
      modulesCache = null
      modulesEpoch++
    },
    pickFolder: pickMarketFolder,
    confirm: confirmMarket,
    // Une opération du Market change les dossiers de modules pour TOUTES les fenêtres :
    // une fois terminée, les autres relisent leur liste (la lecture seule n'annonce rien).
    handle: (channel, listener) =>
      ipcMain.handle(channel, async (event, payload) => {
        try {
          return await listener(event, payload)
        } finally {
          if (channel !== 'modules:market-list') notifySharedChanged('modules', event.sender)
        }
      })
  })
}
