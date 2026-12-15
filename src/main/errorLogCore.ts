/**
 * v2.0 (lot L4, constat I10) — journal local des erreurs : logique sans Electron.
 *
 * Le câblage (dossier `userData/logs`, canal `app:log-renderer-error`, écouteurs du
 * processus) est dans errorLog.ts. Ici, le dossier, l'horloge et les plafonds sont des
 * paramètres : tout est testé sous Node (tests/errorLog.test.ts).
 *
 * Format : `renderer-errors.log`, une entrée = une ligne JSON (JSONL), avec exactement
 * ces champs :
 *   t : date ISO ; v : version de l'application ; p : `main` ou `renderer` (le processus
 *   concerné) ; k : la nature ; w : l'endroit ; m : le message ; s : la pile.
 * Les retours à la ligne du message et de la pile sont échappés par JSON : un renderer ne
 * peut pas forger de fausse entrée, et la purge se fait ligne par ligne.
 *
 * Vie privée : message et pile passent TOUJOURS par `scrubReport` (chemins, chaînes citées,
 * e-mails, URL masqués ; 500 caractères pour le message, 2 000 au total).
 *
 * Disque : écriture synchrone (une entrée fait environ 2 Ko, et un gestionnaire
 * d'`uncaughtException` ne peut pas attendre) ; plafond de 1 Mo par fichier, avec une
 * rotation vers `renderer-errors.1.log` : 2 Mo au plus. Purge des entrées de plus de
 * 30 jours. Aucune fonction de ce module ne lève.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrubReport, type KnownPaths } from '../shared/errorReport'

export const ERROR_LOG_FILE = 'renderer-errors.log'
export const ERROR_LOG_ROTATED_FILE = 'renderer-errors.1.log'
/** Plafond d'un fichier du journal (1 Mo). */
export const MAX_ERROR_LOG_BYTES = 1024 * 1024
/** Durée de conservation d'une entrée (30 jours). */
export const ERROR_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** Un fichier bien plus gros que le plafond n'a pas été écrit par ce module : la purge le supprime sans le lire. */
const MAX_PURGE_READ_BYTES = 8 * MAX_ERROR_LOG_BYTES

export type ErrorLogProcess = 'main' | 'renderer'

export interface ErrorLogInput {
  /** Heure de l'entrée (ms). */
  now: number
  /** Version de l'application. */
  version: string
  process: ErrorLogProcess
  /** Nature : `boundary`, `error`, `uncaughtException`, `render-process-gone`… */
  kind: string
  /** Endroit : `root`, `node`, `main`, `window`… */
  scope: string
  /** Message et pile BRUTS : ils sont masqués ici. */
  raw: { message: string; stack: string }
  /** Chemins connus de l'application et de l'utilisateur, pour le masquage. */
  known?: KnownPaths
}

/** Étiquette courte (nature, endroit, version) : jamais de texte libre dans ces champs. */
function label(value: unknown, pattern: RegExp): string {
  return typeof value === 'string' && pattern.test(value) ? value : 'unknown'
}

const KIND_OR_SCOPE = /^[A-Za-z][A-Za-z-]{0,31}$/
/** U+2028 et U+2029 (construits par code : écrits tels quels, ils couperaient la ligne du source). */
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g')
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/

function isoDate(ms: number): string {
  try {
    return new Date(ms).toISOString()
  } catch {
    return new Date(0).toISOString()
  }
}

/**
 * Ligne JSON d'une entrée, sans le saut de ligne final. Le message et la pile sont masqués
 * et bornés par `scrubReport` ; U+2028 et U+2029, laissés tels quels par JSON, sont échappés
 * aussi (certains outils les lisent comme des fins de ligne).
 */
export function formatErrorLine(input: ErrorLogInput): string {
  const raw = input.raw ?? { message: '', stack: '' }
  const scrubbed = scrubReport(
    {
      message: typeof raw.message === 'string' ? raw.message : '',
      stack: typeof raw.stack === 'string' ? raw.stack : ''
    },
    input.known ?? {}
  )
  const entry = {
    t: isoDate(input.now),
    v: label(input.version, VERSION),
    p: input.process === 'main' ? 'main' : 'renderer',
    k: label(input.kind, KIND_OR_SCOPE),
    w: label(input.scope, KIND_OR_SCOPE),
    m: scrubbed.message,
    s: scrubbed.stack
  }
  return JSON.stringify(entry).replace(LINE_SEPARATORS, (char) => `\\u${char.charCodeAt(0).toString(16)}`)
}

function fileSize(file: string): number {
  const stat = statSync(file, { throwIfNoEntry: false })
  return stat ? stat.size : 0
}

/** Le fichier courant devient `renderer-errors.1.log` (l'ancien est remplacé). */
function rotate(dir: string): boolean {
  const current = join(dir, ERROR_LOG_FILE)
  const rotated = join(dir, ERROR_LOG_ROTATED_FILE)
  try {
    renameSync(current, rotated)
    return true
  } catch {
    try {
      rmSync(rotated, { force: true })
      renameSync(current, rotated)
      return true
    } catch {
      return false
    }
  }
}

/**
 * Ajoute une ligne au journal du dossier `dir` (créé au besoin). Si le fichier dépasserait
 * `maxBytes`, il est d'abord tourné. Une ligne plus grande que le plafond, ou une rotation
 * impossible, n'est pas écrite : le plafond est toujours tenu. Rend true si la ligne est
 * écrite ; ne lève jamais.
 */
export function appendErrorLine(dir: string, line: string, maxBytes: number = MAX_ERROR_LOG_BYTES): boolean {
  try {
    if (typeof line !== 'string' || line.length === 0 || /[\r\n]/.test(line)) return false
    const data = `${line}\n`
    const bytes = Buffer.byteLength(data, 'utf8')
    if (bytes > maxBytes) return false
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, ERROR_LOG_FILE)
    const size = fileSize(file)
    if (size > 0 && size + bytes > maxBytes && !rotate(dir)) return false
    appendFileSync(file, data, { encoding: 'utf8', mode: 0o600 })
    return true
  } catch {
    return false
  }
}

/** Une ligne est gardée si c'est une entrée JSON valide de moins de `retentionMs`. */
function isFreshLine(line: string, now: number, retentionMs: number): boolean {
  if (line.trim() === '') return false
  try {
    const value = JSON.parse(line) as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const time = Date.parse(String((value as { t?: unknown }).t))
    if (!Number.isFinite(time)) return false
    return now - time < retentionMs
  } catch {
    return false
  }
}

function purgeFile(file: string, now: number, retentionMs: number): void {
  const size = fileSize(file)
  if (size === 0) {
    // Absent : rien à faire. Vide : supprimé.
    rmSync(file, { force: true })
    return
  }
  if (size > MAX_PURGE_READ_BYTES) {
    rmSync(file, { force: true })
    return
  }
  const text = readFileSync(file, 'utf8')
  const kept = text.split('\n').filter((line) => isFreshLine(line, now, retentionMs))
  if (kept.length === 0) {
    rmSync(file, { force: true })
    return
  }
  const next = `${kept.join('\n')}\n`
  if (next === text) return
  // Réécriture par fichier temporaire puis renommage : un arrêt brutal ne laisse jamais
  // un journal à moitié écrit.
  const temp = `${file}.tmp`
  writeFileSync(temp, next, { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, file)
}

/**
 * Purge des deux fichiers du journal : seules les lignes JSON valides de moins de
 * `retentionMs` restent ; un fichier devenu vide est supprimé ; un fichier absent n'est
 * pas une erreur. Ne lève jamais.
 */
export function purgeErrorLogFiles(dir: string, now: number, retentionMs: number = ERROR_LOG_RETENTION_MS): void {
  for (const name of [ERROR_LOG_FILE, ERROR_LOG_ROTATED_FILE]) {
    try {
      purgeFile(join(dir, name), now, retentionMs)
    } catch {
      // fichier illisible ou verrouillé : il sera repris au prochain démarrage
    }
  }
}

// ——— Limiteur de débit ———

export interface RateLimits {
  /** Entrées au plus par clé (une fenêtre) dans la fenêtre de temps. */
  perKey: number
  /** Entrées au plus, toutes clés réunies. */
  total: number
  /** Fenêtre de temps glissante (ms). */
  windowMs: number
}

/** Renderer : 30 entrées par minute et par fenêtre, 120 au total. */
export const RENDERER_RATE_LIMITS: RateLimits = { perKey: 30, total: 120, windowMs: 60_000 }
/** Processus principal : 30 entrées par minute (une erreur qui se répète en boucle). */
export const MAIN_RATE_LIMITS: RateLimits = { perKey: 30, total: 30, windowMs: 60_000 }

/**
 * Limiteur pur, horloge injectée : le renderer est une zone non fiable, et une erreur
 * dans une boucle d'animation ne doit pas remplir le disque. Une heure revenue en arrière
 * efface les entrées « futures » au lieu de bloquer la clé.
 */
export class ErrorRateLimiter {
  private readonly byKey = new Map<string | number, number[]>()
  private all: number[] = []

  constructor(private readonly limits: RateLimits = RENDERER_RATE_LIMITS) {}

  private fresh(times: number[], now: number): number[] {
    return times.filter((time) => now - time >= 0 && now - time < this.limits.windowMs)
  }

  /** true si une entrée de plus est permise pour `key` à l'heure `now` (et la compte). */
  allow(key: string | number, now: number): boolean {
    this.all = this.fresh(this.all, now)
    const times = this.fresh(this.byKey.get(key) ?? [], now)
    if (times.length >= this.limits.perKey || this.all.length >= this.limits.total) {
      if (times.length === 0) this.byKey.delete(key)
      else this.byKey.set(key, times)
      return false
    }
    times.push(now)
    this.byKey.set(key, times)
    this.all.push(now)
    return true
  }

  /** Oublie une clé (fenêtre fermée). */
  forget(key: string | number): void {
    this.byKey.delete(key)
  }

  /** Nombre de clés suivies (tests). */
  trackedKeys(): number {
    return this.byKey.size
  }
}
