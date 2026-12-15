/**
 * v2.0 (lot L4, constat I10) — journal local des erreurs : câblage Electron.
 *
 * La logique (format, rotation, purge, limiteur) est dans errorLogCore.ts. Ici :
 *  - le dossier `userData/logs`, LU À CHAQUE ÉCRITURE (jamais à l'import : index.ts peut
 *    remplacer `userData` après le chargement des modules) ;
 *  - les chemins connus pour le masquage : l'application (`app.getAppPath()`,
 *    `process.resourcesPath`, le dossier de l'exécutable) → `<app>`, le dossier de
 *    l'utilisateur (`os.homedir()`) → `<user>` ;
 *  - le canal `app:log-renderer-error` (vérification du type et de la longueur, débit
 *    limité par fenêtre, retour true/false, ne lève jamais — règle de ipc.ts) ;
 *  - les écouteurs `uncaughtException` et `unhandledRejection` du processus principal.
 *
 * Choix à connaître : dès qu'un écouteur `uncaughtException` existe, Electron n'affiche
 * plus sa boîte « A JavaScript error occurred in the main process » (qui montrait une pile
 * avec les chemins de l'utilisateur). L'erreur est journalisée, masquée, et l'application
 * continue.
 *
 * windows.ts n'importe pas ce module : c'est lui qui s'abonne aux événements des fenêtres.
 */
import { app, ipcMain } from 'electron'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { describeThrown, sanitizeRendererReport, type KnownPaths } from '../shared/errorReport'
import { safeGoneReason } from './crashReload'
import {
  appendErrorLine,
  ErrorRateLimiter,
  formatErrorLine,
  MAIN_RATE_LIMITS,
  purgeErrorLogFiles,
  RENDERER_RATE_LIMITS,
  type ErrorLogProcess
} from './errorLogCore'
import { onWindowClosed, onWindowRendererGone, ownerIdOf } from './windows'

/** Natures des erreurs du processus principal. */
export type MainErrorKind = 'uncaughtException' | 'unhandledRejection'

const rendererLimiter = new ErrorRateLimiter(RENDERER_RATE_LIMITS)
const mainLimiter = new ErrorRateLimiter(MAIN_RATE_LIMITS)
let setupDone = false
const guardedProcesses = new WeakSet<object>()

/** Dossier du journal, lu à chaque écriture. null si Electron ne le donne pas. */
function logDir(): string | null {
  try {
    const userData = app.getPath('userData')
    return typeof userData === 'string' && userData !== '' ? join(userData, 'logs') : null
  } catch {
    return null
  }
}

function tryPath(read: () => unknown): string[] {
  try {
    const value = read()
    return typeof value === 'string' && value !== '' ? [value] : []
  } catch {
    return []
  }
}

/** Chemins connus de ce poste, pour le masquage. */
function knownPaths(): KnownPaths {
  return {
    app: [
      ...tryPath(() => app.getAppPath()),
      ...tryPath(() => (process as { resourcesPath?: unknown }).resourcesPath),
      ...tryPath(() => dirname(app.getPath('exe')))
    ],
    user: tryPath(() => homedir())
  }
}

function appVersion(): string {
  try {
    return app.getVersion()
  } catch {
    return 'unknown'
  }
}

/** Masque puis écrit une entrée. Rend true si elle est écrite ; ne lève jamais. */
function writeEntry(
  proc: ErrorLogProcess,
  kind: string,
  scope: string,
  raw: { message: string; stack: string }
): boolean {
  try {
    const dir = logDir()
    if (dir === null) return false
    const line = formatErrorLine({
      now: Date.now(),
      version: appVersion(),
      process: proc,
      kind,
      scope,
      raw,
      known: knownPaths()
    })
    return appendErrorLine(dir, line)
  } catch {
    return false
  }
}

/**
 * Journalise une erreur du processus principal (masquée, débit limité). Rend true si
 * elle est écrite ; ne lève jamais.
 */
export function writeMainError(kind: MainErrorKind, value: unknown): boolean {
  try {
    if (!mainLimiter.allow('main', Date.now())) return false
    return writeEntry('main', kind, 'main', describeThrown(value))
  } catch {
    return false
  }
}

/**
 * Canal `app:log-renderer-error` et abonnements aux fenêtres. À appeler une fois, quand
 * l'application est prête (après setupSecurity, avant setupIpc).
 */
export function setupErrorLog(): void {
  if (setupDone) return
  setupDone = true

  // Charge venue d'une zone non fiable : type et longueur vérifiés, débit limité par
  // fenêtre, de nouveau masquée ici avec les vrais chemins du poste.
  ipcMain.handle('app:log-renderer-error', (event, payload: unknown): boolean => {
    try {
      const report = sanitizeRendererReport(payload)
      if (report === null) return false
      if (!rendererLimiter.allow(ownerIdOf(event?.sender), Date.now())) return false
      return writeEntry('renderer', report.kind, report.scope, report)
    } catch {
      return false
    }
  })

  // Renderer disparu : une entrée qui ne contient que la raison (jamais de texte libre).
  onWindowRendererGone((_owner, reason) => {
    writeEntry('renderer', 'render-process-gone', 'window', { message: safeGoneReason(reason), stack: '' })
  })

  // Fenêtre fermée : son compteur de débit est oublié.
  onWindowClosed((owner) => rendererLimiter.forget(owner))
}

/** Ce qu'il faut d'un processus pour y poser les écouteurs (un faux `EventEmitter` en test). */
export interface GuardedProcess {
  on(event: 'uncaughtException' | 'unhandledRejection', listener: (value: unknown) => void): unknown
}

function handleMainError(kind: MainErrorKind, value: unknown): void {
  // Une exception levée DANS un gestionnaire d'`uncaughtException` tuerait le processus :
  // tout est sous try/catch, et le débit est vérifié AVANT d'écrire dans la console (une
  // console fermée lèverait EPIPE, qui reviendrait ici en boucle).
  try {
    if (!mainLimiter.allow('main', Date.now())) return
    if (!app.isPackaged) {
      try {
        console.error(`[COSINT] ${kind} :`, value)
      } catch {
        // console indisponible
      }
    }
    writeEntry('main', kind, 'main', describeThrown(value))
  } catch {
    // le journal ne lève jamais
  }
}

/**
 * Pose `uncaughtException` et `unhandledRejection` sur le processus (une fois par
 * processus). À appeler le plus tôt possible : index.ts le fait juste après le choix du
 * dossier de données.
 */
export function installMainProcessGuards(proc: GuardedProcess = process): void {
  try {
    if (guardedProcesses.has(proc)) return
    guardedProcesses.add(proc)
    proc.on('uncaughtException', (error) => handleMainError('uncaughtException', error))
    proc.on('unhandledRejection', (reason) => handleMainError('unhandledRejection', reason))
  } catch {
    // sans écouteurs, Electron garde son comportement par défaut
  }
}

/** Purge des entrées de plus de 30 jours (lancée en différé au démarrage). Ne lève jamais. */
export function purgeErrorLog(): void {
  try {
    const dir = logDir()
    if (dir !== null) purgeErrorLogFiles(dir, Date.now())
  } catch {
    // purge reprise au prochain démarrage
  }
}
