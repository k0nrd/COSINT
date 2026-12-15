/**
 * v2.0 (lot L4, constat I10) — erreurs du renderer envoyées au journal local.
 *
 * Deux sources :
 *  - les filets d'erreur de React (`components/common/ErrorBoundary.tsx`), par `reportCrash` ;
 *  - les erreurs que rien n'a prises (`error` et `unhandledrejection` de la fenêtre), par
 *    `installCrashHandlers`, posé au tout début du chargement (`crashHandlersBoot.ts`).
 *
 * Chaque rapport est masqué ICI (`scrubReport` de `@shared/errorReport` : chaînes citées,
 * dossier de l'utilisateur, chemin de l'application) avant de quitter la fenêtre ; le
 * processus principal le masque encore avec les vrais chemins avant d'écrire.
 *
 * Garde-fous contre les boucles :
 *  - l'envoi avale son propre échec : sans cela, un pont qui rejette déclencherait
 *    `unhandledrejection`, donc un nouvel envoi, sans fin ;
 *  - la même erreur (message et première ligne de pile) n'est envoyée qu'une fois par
 *    minute : en développement, React relance sur `window` une erreur déjà prise par un
 *    filet, et une erreur dans une boucle d'animation se répète à chaque image ;
 *  - 20 envois par minute au plus ;
 *  - un écouteur d'erreur ne lève jamais (sa propre exception redéclencherait `error`).
 *
 * Ce module est évalué avant tout le reste de l'application : il n'importe que
 * `@shared/errorReport` et `./version` (ni store, ni i18n, ni composant).
 */
import {
  describeThrown,
  scrubReport,
  type ErrorScope,
  type KnownPaths,
  type RendererErrorKind,
  type RendererErrorReport
} from '@shared/errorReport'
import { APP_VERSION } from './version'

/** Une même erreur n'est pas renvoyée avant ce délai. */
export const CRASH_DEDUPE_MS = 60_000
/** Envois au plus par fenêtre glissante d'une minute. */
export const CRASH_MAX_PER_MINUTE = 20
const RATE_WINDOW_MS = 60_000
/** Borne de la mémoire du dédoublonnage (les entrées de plus d'une minute sont oubliées). */
const MAX_REMEMBERED = 200

export interface CrashInput {
  kind: RendererErrorKind
  scope: ErrorScope
  /** Valeur levée ou rejetée, quelle qu'elle soit (jamais sérialisée). */
  error: unknown
  /** Pile des composants fournie par React à un filet d'erreur. */
  componentStack?: string | null
}

export interface CrashReporterOptions {
  /** Horloge en millisecondes (`Date.now` par défaut). */
  now?: () => number
  /** Pont preload, relu à chaque envoi (`window.cosint` par défaut). */
  bridge?: () => unknown
  /** Adresse de la page, relue à chaque rapport (`window.location.href` par défaut). */
  href?: () => string | undefined
}

export interface CrashReporter {
  /** Masque, envoie si les garde-fous le permettent, et rend le rapport masqué. */
  report: (input: CrashInput) => RendererErrorReport
}

/**
 * Chemin de l'application vu du renderer : le début de l'adresse `file:` de la page,
 * jusqu'à `/out/renderer/` (exclu). Il est masqué en `<app>`, comme le fait le processus
 * principal avec `app.getAppPath()`. Null hors `file:` (serveur de développement).
 */
export function appPathFromHref(href: unknown): string | null {
  if (typeof href !== 'string' || !/^file:/i.test(href)) return null
  const at = href.indexOf('/out/renderer/')
  return at > 0 ? href.slice(0, at) : null
}

/** Rapport masqué d'une erreur (fonction pure, rien n'est envoyé). */
export function buildCrashReport(input: CrashInput, href?: string): RendererErrorReport {
  const raw = describeThrown(input.error)
  const components = typeof input.componentStack === 'string' ? input.componentStack.replace(/^\s*\n/, '') : ''
  const stack = components ? (raw.stack ? `${raw.stack}\n${components}` : components) : raw.stack
  const app = appPathFromHref(href)
  const known: KnownPaths = app ? { app: [app] } : {}
  return { kind: input.kind, scope: input.scope, ...scrubReport({ message: raw.message, stack }, known) }
}

/** Texte de « Copier le détail » : version, endroit, date, message et pile (déjà masqués). */
export function crashDetailText(report: RendererErrorReport, at: number, version: string = APP_VERSION): string {
  let date = ''
  try {
    date = new Date(at).toISOString()
  } catch {
    date = '?'
  }
  const lines = [`COSINT ${version}`, `scope: ${report.scope}`, `kind: ${report.kind}`, `date: ${date}`, `message: ${report.message}`]
  if (report.stack) lines.push('stack:', report.stack)
  return lines.join('\n')
}

/** Clé du dédoublonnage : le message et la première ligne de pile (`at …`). */
function dedupeKey(report: RendererErrorReport): string {
  const lines = report.stack.split('\n')
  const frame = lines.find((line) => /^\s*at\s/.test(line)) ?? lines[0] ?? ''
  return `${report.message}\n${frame.trim()}`
}

/** Envoi au processus principal ; ne lève jamais et avale l'échec de la promesse. */
function sendReport(bridge: unknown, report: RendererErrorReport): void {
  try {
    if (typeof bridge !== 'object' || bridge === null) return
    const log = (bridge as { logRendererError?: unknown }).logRendererError
    if (typeof log !== 'function') return
    const result: unknown = log.call(bridge, report)
    if (result !== null && typeof result === 'object' && typeof (result as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(result).catch(() => undefined)
    }
  } catch {
    // pont absent ou cassé : l'erreur reste seulement à l'écran
  }
}

function defaultBridge(): unknown {
  return typeof window !== 'undefined' ? (window as { cosint?: unknown }).cosint : undefined
}

function defaultHref(): string | undefined {
  try {
    return typeof window !== 'undefined' ? window.location?.href : undefined
  } catch {
    return undefined
  }
}

/** Rapporteur avec son propre état (dédoublonnage, débit) ; l'horloge et le pont sont injectables. */
export function createCrashReporter(options: CrashReporterOptions = {}): CrashReporter {
  const now = options.now ?? Date.now
  const bridge = options.bridge ?? defaultBridge
  const href = options.href ?? defaultHref
  const lastSent = new Map<string, number>()
  let sentAt: number[] = []

  const forgetOld = (time: number): void => {
    sentAt = sentAt.filter((t) => time - t < RATE_WINDOW_MS && t <= time)
    for (const [key, t] of lastSent) {
      if (time - t >= CRASH_DEDUPE_MS || t > time) lastSent.delete(key)
    }
    // Filet ultime : la carte ne grossit jamais sans fin.
    while (lastSent.size > MAX_REMEMBERED) {
      const oldest = lastSent.keys().next().value
      if (oldest === undefined) break
      lastSent.delete(oldest)
    }
  }

  return {
    report(input) {
      let report: RendererErrorReport
      try {
        report = buildCrashReport(input, href())
      } catch {
        report = { kind: input.kind, scope: input.scope, message: 'Unreadable error', stack: '' }
      }
      try {
        const time = now()
        forgetOld(time)
        const key = dedupeKey(report)
        if (lastSent.has(key) || sentAt.length >= CRASH_MAX_PER_MINUTE) return report
        lastSent.set(key, time)
        sentAt.push(time)
        sendReport(bridge(), report)
      } catch {
        // garde-fou : rapporter une erreur ne doit jamais en créer une autre
      }
      return report
    }
  }
}

const defaultReporter = createCrashReporter()

/** Rapporte une erreur prise par un filet ; rend le rapport masqué (« Copier le détail »). */
export function reportCrash(input: CrashInput): RendererErrorReport {
  return defaultReporter.report(input)
}

/** Bruit connu et sans gravité (fréquent avec React Flow) : jamais journalisé. */
function isResizeObserverNoise(error: unknown): boolean {
  const text = typeof error === 'string' ? error : describeThrown(error).message
  return /^(?:Uncaught\s+)?(?:\w*Error:\s*)?ResizeObserver loop\b/.test(text)
}

/** Cible des écouteurs (la fenêtre, ou une fausse cible dans les tests). */
export interface CrashTarget {
  addEventListener: (type: 'error' | 'unhandledrejection', listener: (event: unknown) => void) => void
  removeEventListener?: (type: 'error' | 'unhandledrejection', listener: (event: unknown) => void) => void
}

const installedOn = new WeakSet<object>()

/**
 * Écoute `error` et `unhandledrejection` sur `target` (la fenêtre par défaut), une seule fois
 * par cible. Rend la fonction qui retire les écouteurs. N'appelle jamais `preventDefault()` :
 * la console de développement reste utile. `event.filename` (une adresse `file:///C:/Users/…`)
 * n'est jamais lu.
 */
export function installCrashHandlers(target?: CrashTarget, reporter: CrashReporter = defaultReporter): () => void {
  const where: CrashTarget | undefined =
    target ?? (typeof window !== 'undefined' ? (window as unknown as CrashTarget) : undefined)
  if (!where || typeof where.addEventListener !== 'function' || installedOn.has(where)) return () => undefined
  installedOn.add(where)

  const onError = (event: unknown): void => {
    try {
      const value = (event ?? {}) as { error?: unknown; message?: unknown }
      const error =
        value.error !== undefined && value.error !== null
          ? value.error
          : typeof value.message === 'string'
            ? value.message
            : 'Unknown error event'
      if (isResizeObserverNoise(error)) return
      reporter.report({ kind: 'error', scope: 'window', error })
    } catch {
      // un écouteur d'erreur qui lève redéclencherait `error`
    }
  }
  const onRejection = (event: unknown): void => {
    try {
      const reason = ((event ?? {}) as { reason?: unknown }).reason
      reporter.report({ kind: 'unhandledrejection', scope: 'window', error: reason })
    } catch {
      // idem
    }
  }

  where.addEventListener('error', onError)
  where.addEventListener('unhandledrejection', onRejection)
  return () => {
    try {
      where.removeEventListener?.('error', onError)
      where.removeEventListener?.('unhandledrejection', onRejection)
    } finally {
      installedOn.delete(where)
    }
  }
}
