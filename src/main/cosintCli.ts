/**
 * v2.0 — Lancement de la CLI Python `cosint/` (moteur des modules OSINT).
 *
 * Ce fichier n'importe PAS electron : il est testé directement par vitest
 * (tests/cosintCli.test.ts) avec un faux interpréteur (node + script fixture).
 * Le câblage IPC vit dans modules.ts.
 *
 * Règles de lancement (DECISIONS v2.0) :
 *  - spawn SANS shell (`shell: false`), fenêtre masquée, stdin fermé
 *    (`stdio: ['ignore', 'pipe', 'pipe']`) : un input() Python reçoit EOF et
 *    ne bloque jamais ;
 *  - environnement minimal (minimalEnv) : aucune variable sensible héritée ;
 *  - délai maximal, plafond de stdout, annulation : le processus et ses
 *    descendants (arbre sous Windows, groupe de processus ailleurs) sont tués,
 *    jamais abandonnés.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { posix, win32, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

/** Emplacement du dossier `cosint/` : resources/ une fois packagé, racine du dépôt en dev. */
export function resolveCosintRoot(opts: {
  isPackaged: boolean
  resourcesPath: string
  appPath: string
}): string {
  return opts.isPackaged ? join(opts.resourcesPath, 'cosint') : join(opts.appPath, 'cosint')
}

/** Interpréteur d'un environnement virtuel (Scripts\python.exe ou bin/python). */
export function pythonExecutableInVenv(venvDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? win32.join(venvDir, 'Scripts', 'python.exe')
    : posix.join(venvDir, 'bin', 'python')
}

/** Un interpréteur candidat : exécutable + arguments préalables (ex. `py` `-3`). */
export interface PythonCandidate {
  exe: string
  args: string[]
}

/** Python retenu (version au format « X.Y.Z »). */
export interface FoundPython extends PythonCandidate {
  version: string
}

export type FindPythonResult =
  | ({ ok: true } & FoundPython)
  | { ok: false; problem: 'python-missing' | 'python-too-old'; version: string | null }

/**
 * Liste ordonnée des interpréteurs à essayer : chemin configuré, venv géré
 * (userData), venv de développement (<racine>/.venv, jamais une fois packagé),
 * puis `py -3` (Windows), `python3`, `python`.
 */
export function pythonCandidates(opts: {
  configured: string | null
  managedVenv: string
  devRoot: string | null
  platform: NodeJS.Platform
}): PythonCandidate[] {
  const list: PythonCandidate[] = []
  if (opts.configured) list.push({ exe: opts.configured, args: [] })
  list.push({ exe: pythonExecutableInVenv(opts.managedVenv, opts.platform), args: [] })
  if (opts.devRoot) {
    const devVenv =
      opts.platform === 'win32' ? win32.join(opts.devRoot, '.venv') : posix.join(opts.devRoot, '.venv')
    list.push({ exe: pythonExecutableInVenv(devVenv, opts.platform), args: [] })
  }
  if (opts.platform === 'win32') list.push({ exe: 'py', args: ['-3'] })
  list.push({ exe: 'python3', args: [] }, { exe: 'python', args: [] })
  return list
}

/** Borne de version « majeur.mineur » (même forme que PyVersion des add-ons). */
export type PyMinor = readonly [number, number]

/**
 * Dernier mineur de Python 3 sondé quand la plage n'a pas de borne haute. À relever
 * quand une nouvelle version de Python sort (une sonde absente coûte un spawn raté).
 */
export const LATEST_PROBED_PY3_MINOR = 16

/**
 * Interpréteurs VERSIONNÉS de la plage [min, maxExclusive) : `py -3.X` (Windows) et
 * `python3.X`, du plus récent au plus ancien. Complète `py -3` / `python3` / `python`,
 * qui ne désignent que l'interpréteur par défaut : une machine dont le Python par défaut
 * est hors plage mais qui possède un 3.X convenable à côté est ainsi acceptée.
 * Python 3 uniquement ; plage vide ou invalide → liste vide.
 */
export function versionedPythonCandidates(
  min: PyMinor,
  maxExclusive: PyMinor | null,
  platform: NodeJS.Platform
): PythonCandidate[] {
  if (!Number.isInteger(min[0]) || !Number.isInteger(min[1]) || min[0] > 3) return []
  if (maxExclusive !== null && maxExclusive[0] < 3) return []
  const lowest = min[0] < 3 ? 0 : Math.max(0, min[1])
  const highest =
    maxExclusive === null || maxExclusive[0] > 3
      ? Math.max(LATEST_PROBED_PY3_MINOR, lowest)
      : Math.min(maxExclusive[1] - 1, 99)
  const list: PythonCandidate[] = []
  for (let minor = highest; minor >= lowest; minor--) {
    if (platform === 'win32') list.push({ exe: 'py', args: [`-3.${minor}`] })
    list.push({ exe: `python3.${minor}`, args: [] })
  }
  return list
}

/**
 * Plage lisible SANS mot d'aucune langue (elle est affichée telle quelle dans les trois
 * langues de l'interface) : « 3.11 – 3.14 », « 3.14 » (un seul mineur), « ≥ 3.11 ».
 */
export function formatPythonRange(min: PyMinor, maxExclusive: PyMinor | null): string {
  const low = `${min[0]}.${min[1]}`
  if (maxExclusive === null) return `≥ ${low}`
  if (maxExclusive[0] !== min[0] || maxExclusive[1] < 1) return `≥ ${low}, < ${maxExclusive[0]}.${maxExclusive[1]}`
  const high = `${maxExclusive[0]}.${maxExclusive[1] - 1}`
  return high === low ? low : `${low} – ${high}`
}

export type FindPythonInRangeResult =
  | ({ ok: true } & FoundPython)
  | {
      ok: false
      problem: 'python-missing' | 'python-too-old' | 'python-too-new'
      /** Version du premier interpréteur qui a répondu (hors plage) ; null si aucun. */
      version: string | null
      /** Plage acceptée, lisible (formatPythonRange). */
      range: string
    }

/**
 * Premier candidat dont la version est dans [min, maxExclusive). Les candidats sont
 * sondés dans l'ordre, un à la fois, sans doublon. Sinon, le motif décrit le PREMIER
 * interpréteur qui a répondu (celui que l'utilisateur considère comme « son » Python) :
 * « python-too-new » s'il est au-dessus de la plage, « python-too-old » s'il est en
 * dessous ; « python-missing » si aucun n'a répondu. `probe` est injecté (sonde suivie
 * et annulable dans modules.ts, faux interpréteur dans les tests).
 */
export async function findPythonInRange(
  candidates: readonly PythonCandidate[],
  range: { min: PyMinor; maxExclusive: PyMinor | null },
  probe: (candidate: PythonCandidate) => Promise<{ version: string; major: number; minor: number } | null>,
  signal?: AbortSignal
): Promise<FindPythonInRangeResult> {
  const { min, maxExclusive } = range
  const seen = new Set<string>()
  let first: { version: string; tooNew: boolean } | null = null
  for (const candidate of candidates) {
    if (signal?.aborted) break
    const key = JSON.stringify([candidate.exe, ...candidate.args])
    if (seen.has(key)) continue
    seen.add(key)
    const found = await probe(candidate)
    if (!found) continue
    const atLeastMin = found.major > min[0] || (found.major === min[0] && found.minor >= min[1])
    const belowMax =
      maxExclusive === null ||
      found.major < maxExclusive[0] ||
      (found.major === maxExclusive[0] && found.minor < maxExclusive[1])
    if (atLeastMin && belowMax) {
      return { ok: true, exe: candidate.exe, args: [...candidate.args], version: found.version }
    }
    if (first === null) first = { version: found.version, tooNew: atLeastMin }
  }
  const text = formatPythonRange(min, maxExclusive)
  if (first === null) return { ok: false, problem: 'python-missing', version: null, range: text }
  return {
    ok: false,
    problem: first.tooNew ? 'python-too-new' : 'python-too-old',
    version: first.version,
    range: text
  }
}

/**
 * argv de création du venv géré. `clear` vide un dossier existant (`--clear`) : un venv
 * dont le Python de base a changé garde sinon des roues compilées pour l'ancienne ABI,
 * que pip croit satisfaites.
 */
export function buildVenvArgv(venvDir: string, clear: boolean): string[] {
  return clear ? ['-I', '-m', 'venv', '--clear', venvDir] : ['-I', '-m', 'venv', venvDir]
}

/**
 * argv pip de l'environnement du moteur, à partir du verrou cosint/requirements.lock.txt :
 * mêmes garanties que les add-ons (empreintes exigées, aucune dépendance hors verrou,
 * roues seulement), et `--isolated` : ni pip.ini / pip.conf de l'utilisateur ni variable
 * PIP_* ne modifient l'installation (`user = true` ferait refuser pip dans un venv).
 */
export function buildEnginePipArgv(lockPath: string): string[] {
  return [
    '-I',
    '-m',
    'pip',
    'install',
    '--isolated',
    '--disable-pip-version-check',
    '--no-input',
    '--progress-bar',
    'off',
    '--no-cache-dir',
    '--require-hashes',
    '--no-deps',
    '--only-binary=:all:',
    '-r',
    lockPath
  ]
}

/**
 * Échec dû à l'ENVIRONNEMENT Python et non à la commande : interpréteur introuvable
 * (ENOENT), lanceur de venv dont le Python de base a disparu, dépendance qui ne
 * s'importe plus. Le résultat mis en cache par modules.ts doit alors être re-sondé.
 */
export function isPythonEnvFailure(res: { spawnError: string | null; code: number | null; stderr: string }): boolean {
  if (res.spawnError !== null) return true
  if (res.code === 0) return false
  return /ModuleNotFoundError|ImportError|No module named|No Python at|did not find executable at|failed to locate pyvenv\.cfg/i.test(
    res.stderr
  )
}

/**
 * Valeur de PIP_CONFIG_FILE qui fait ignorer à pip TOUS ses fichiers de configuration
 * (global, utilisateur, site). pip compare la variable, chaîne pour chaîne, à
 * `os.devnull` de PYTHON : « nul » sous Windows, « /dev/null » ailleurs. Ce n'est PAS
 * `os.devNull` de Node (« \\.\nul » sous Windows), que pip prendrait pour un fichier
 * ordinaire : le pip.ini global (ProgramData) et celui du site resteraient chargés.
 */
export function pipNullConfigFile(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'nul' : '/dev/null'
}

/** Variables héritées conservées (comparaison insensible à la casse : « Path » sous Windows). */
const KEPT_ENV = new Set([
  'PATH',
  'SYSTEMROOT',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'COMSPEC',
  'PATHEXT',
  'LANG',
  // Proxys d'entreprise : pip (environnement du moteur, add-ons) les lit, et les outils des
  // add-ons les reçoivent. Les recherches des modules les IGNORENT (cosint/core/http.py,
  // trust_env=False) : ces variables ne les aident pas derrière un proxy.
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY'
])

/**
 * Environnement minimal du processus Python : seules les variables système
 * utiles sont héritées, puis les réglages Python fixes, puis `extra`
 * (ex. PYTHONPATH=<racine cosint>, PYTHONPYCACHEPREFIX=<userData>/…).
 * Une valeur `undefined` dans `extra` est ignorée.
 */
export function minimalEnv(
  base: NodeJS.ProcessEnv,
  extra: Record<string, string | undefined> = {}
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === 'string' && KEPT_ENV.has(key.toUpperCase())) env[key] = value
  }
  env['PYTHONUTF8'] = '1'
  env['PYTHONIOENCODING'] = 'utf-8'
  env['NO_COLOR'] = '1'
  env['PYTHONDONTWRITEBYTECODE'] = '1'
  env['PYTHONNOUSERSITE'] = '1'
  // pip (environnement du moteur, add-ons) : fichier de configuration = `os.devnull` de
  // Python (voir pipNullConfigFile), ce que pip traite comme « ne charger AUCUN fichier de configuration » (pip.ini /
  // pip.conf utilisateur ou global : `user = true`, index privé, no-binary…).
  env['PIP_CONFIG_FILE'] = pipNullConfigFile(process.platform)
  for (const [key, value] of Object.entries(extra)) {
    if (typeof value === 'string') env[key] = value
  }
  return env
}

export interface RunCliOptions {
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  maxStdoutBytes: number
  onStderrLine?: (line: string) => void
  /** Lignes de stdout au fil de l'eau (installation pip). */
  onStdoutLine?: (line: string) => void
  signal?: AbortSignal
  /**
   * Plafond de stderr conservé dans le résultat (défaut 1 Mo ; le flux de lignes continue).
   * Au-delà, le DÉBUT et la FIN sont gardés (moitié chacun, séparés par une ligne
   * « … [N octets omis] … ») : la dernière ligne, celle de l'erreur, reste la vraie.
   */
  maxStderrBytes?: number
}

export interface RunCliResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  cancelled: boolean
  overflow: boolean
  /** Message si le processus n'a pas pu être lancé (ENOENT…) ; null sinon. */
  spawnError: string | null
}

/** Longueur maximale d'une ligne relayée (une « ligne » sans fin est coupée). */
const MAX_LINE_LENGTH = 4000

/** Découpe un flux en lignes UTF-8 (sans \r final), lignes géantes tronquées. */
function lineSplitter(onLine: (line: string) => void): { push: (chunk: Buffer) => void; end: () => void } {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  const emit = (line: string): void => {
    const clean = line.endsWith('\r') ? line.slice(0, -1) : line
    try {
      onLine(clean.length > MAX_LINE_LENGTH ? clean.slice(0, MAX_LINE_LENGTH) : clean)
    } catch {
      // Un abonné défaillant ne doit jamais casser l'exécution.
    }
  }
  return {
    push(chunk) {
      pending += decoder.write(chunk)
      let index = pending.indexOf('\n')
      while (index !== -1) {
        emit(pending.slice(0, index))
        pending = pending.slice(index + 1)
        index = pending.indexOf('\n')
      }
      if (pending.length > MAX_LINE_LENGTH * 4) {
        emit(pending)
        pending = ''
      }
    },
    end() {
      pending += decoder.end()
      if (pending !== '') emit(pending)
      pending = ''
    }
  }
}

/**
 * Tue le processus. Sous Windows, l'arbre entier (`taskkill /T /F`, lancé sans
 * shell par son chemin absolu) : l'interpréteur d'un venv est un lanceur qui
 * démarre le vrai python.exe en processus enfant. Repli sur child.kill().
 * Ailleurs, le GROUPE de processus entier (runCli lance l'enfant en chef de groupe,
 * `detached`) : les sous-processus de pip ou d'un outil ne survivent pas à
 * l'annulation. Repli sur le seul enfant.
 */
function killProcess(child: ChildProcess): void {
  const stillRunning = (): boolean => child.exitCode === null && child.signalCode === null
  if (!stillRunning()) return
  if (process.platform === 'win32' && typeof child.pid === 'number') {
    try {
      const systemRoot = process.env['SystemRoot'] ?? process.env['SYSTEMROOT'] ?? 'C:\\Windows'
      const killer = spawn(
        win32.join(systemRoot, 'System32', 'taskkill.exe'),
        ['/pid', String(child.pid), '/T', '/F'],
        { shell: false, windowsHide: true, stdio: 'ignore' }
      )
      const fallback = (): void => {
        if (stillRunning()) child.kill()
      }
      killer.once('error', fallback)
      killer.once('exit', fallback)
      return
    } catch {
      // repli ci-dessous
    }
  }
  if (process.platform !== 'win32' && typeof child.pid === 'number') {
    try {
      process.kill(-child.pid, 'SIGKILL')
      return
    } catch {
      // pas de groupe à ce numéro (enfant non détaché) : repli ci-dessous
    }
  }
  try {
    child.kill(process.platform === 'win32' ? undefined : 'SIGKILL')
  } catch {
    // déjà terminé
  }
}

/**
 * Lance `<exe> <preArgs…> <argv…>` sans shell et attend sa fin. Ne rejette
 * jamais : toute anomalie est décrite dans le résultat (timedOut, cancelled,
 * overflow, spawnError).
 */
export function runCli(
  exe: string,
  preArgs: string[],
  argv: string[],
  opts: RunCliOptions
): Promise<RunCliResult> {
  return new Promise((resolve) => {
    const result: RunCliResult = {
      code: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    }
    if (opts.signal?.aborted) {
      result.cancelled = true
      resolve(result)
      return
    }

    let child: ChildProcess
    try {
      child = spawn(exe, [...preArgs, ...argv], {
        cwd: opts.cwd,
        env: opts.env,
        shell: false,
        windowsHide: true,
        // POSIX : l'enfant devient chef de son propre groupe, pour pouvoir tuer le
        // groupe entier (killProcess). Sous Windows, `detached` ouvrirait une console.
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      result.spawnError = error instanceof Error ? error.message : String(error)
      resolve(result)
      return
    }

    const maxStderr = Math.max(0, Math.floor(opts.maxStderrBytes ?? 1024 * 1024))
    const stderrTailMax = Math.floor(maxStderr / 2)
    const stdoutChunks: Buffer[] = []
    // stderr : les `maxStderr` premiers octets, puis une fenêtre glissante sur la fin.
    const stderrChunks: Buffer[] = []
    let stderrTail: Buffer[] = []
    let stderrTailBytes = 0
    let stdoutBytes = 0
    let stderrBytes = 0
    let stderrTotal = 0
    const stderrText = (): string => {
      const head = Buffer.concat(stderrChunks)
      if (stderrTotal <= maxStderr) return head.toString('utf8')
      // Fin réelle du flux : fin de la tête + débordement, limitée à stderrTailMax.
      const tailSource = Buffer.concat([head, ...stderrTail])
      const tail = tailSource.subarray(Math.max(0, tailSource.length - stderrTailMax))
      const kept = head.subarray(0, maxStderr - stderrTailMax)
      return `${kept.toString('utf8')}\n… [${stderrTotal - maxStderr} octets omis] …\n${tail.toString('utf8')}`
    }
    let settled = false
    let exitTimer: NodeJS.Timeout | undefined
    const stdoutLines = opts.onStdoutLine ? lineSplitter(opts.onStdoutLine) : null
    const stderrLines = opts.onStderrLine ? lineSplitter(opts.onStderrLine) : null

    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (exitTimer) clearTimeout(exitTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      stdoutLines?.end()
      stderrLines?.end()
      result.stdout = Buffer.concat(stdoutChunks).toString('utf8')
      result.stderr = stderrText()
      resolve(result)
    }

    const timer = setTimeout(
      () => {
        result.timedOut = true
        killProcess(child)
      },
      Math.max(1, opts.timeoutMs)
    )

    const onAbort = (): void => {
      result.cancelled = true
      killProcess(child)
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      if (result.overflow) return
      stdoutBytes += chunk.length
      if (stdoutBytes > opts.maxStdoutBytes) {
        result.overflow = true
        killProcess(child)
        return
      }
      stdoutChunks.push(chunk)
      stdoutLines?.push(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTotal += chunk.length
      let rest = chunk
      if (stderrBytes < maxStderr) {
        const slice = chunk.subarray(0, maxStderr - stderrBytes)
        stderrChunks.push(slice)
        stderrBytes += slice.length
        rest = chunk.subarray(slice.length)
      }
      if (rest.length > 0 && stderrTailMax > 0) {
        stderrTail.push(rest)
        stderrTailBytes += rest.length
        // Fenêtre glissante : on ne garde que les morceaux couvrant la fin.
        while (stderrTail.length > 1 && stderrTailBytes - stderrTail[0].length >= stderrTailMax) {
          stderrTailBytes -= stderrTail[0].length
          stderrTail.shift()
        }
        if (stderrTail.length === 1 && stderrTailBytes > stderrTailMax) {
          stderrTail = [Buffer.from(stderrTail[0].subarray(stderrTailBytes - stderrTailMax))]
          stderrTailBytes = stderrTailMax
        }
      }
      stderrLines?.push(chunk)
    })

    child.once('error', (error) => {
      // Échec de lancement (ENOENT, EACCES…) : 'close' peut ne jamais venir.
      if (child.pid === undefined) {
        result.spawnError = error.message
        finish()
      }
    })
    child.once('exit', (code) => {
      result.code = code
      // Un petit-enfant peut garder les tubes ouverts : on n'attend pas 'close'
      // indéfiniment une fois le processus lui-même terminé.
      exitTimer = setTimeout(finish, 2000)
    })
    child.once('close', (code) => {
      if (result.code === null) result.code = code
      finish()
    })
  })
}

/** Version « X.Y.Z » en tête de `sys.version` ; null si illisible. */
export function parsePythonVersion(output: string): { version: string; major: number; minor: number } | null {
  const match = /^\s*(\d+)\.(\d+)\.(\d+)/.exec(output)
  if (!match) return null
  return { version: `${match[1]}.${match[2]}.${match[3]}`, major: Number(match[1]), minor: Number(match[2]) }
}

/** Interroge un interpréteur : `<exe> <args> -c "import sys;print(sys.version)"`. */
export async function probePythonVersion(
  candidate: PythonCandidate,
  opts: { env?: Record<string, string>; cwd?: string; timeoutMs?: number } = {}
): Promise<{ version: string; major: number; minor: number } | null> {
  const res = await runCli(candidate.exe, candidate.args, ['-c', 'import sys;print(sys.version)'], {
    cwd: opts.cwd ?? process.cwd(),
    env: opts.env ?? minimalEnv(process.env),
    timeoutMs: opts.timeoutMs ?? 15_000,
    maxStdoutBytes: 64 * 1024
  })
  if (res.code !== 0 || res.timedOut || res.overflow || res.spawnError) return null
  return parsePythonVersion(res.stdout)
}

function meetsMinimum(v: { major: number; minor: number }, minMajor: number, minMinor: number): boolean {
  return v.major > minMajor || (v.major === minMajor && v.minor >= minMinor)
}

/**
 * Premier candidat dont la version est ≥ min. Sinon : « python-too-old » si au
 * moins un interpréteur a répondu (version la plus récente vue), sinon
 * « python-missing ». Les candidats sont essayés dans l'ordre, un à la fois.
 */
export async function findPython(
  candidates: PythonCandidate[],
  opts: { minMajor: number; minMinor: number; env?: Record<string, string>; cwd?: string; timeoutMs?: number }
): Promise<FindPythonResult> {
  let tooOld: string | null = null
  for (const candidate of candidates) {
    const probe = await probePythonVersion(candidate, opts)
    if (!probe) continue
    if (meetsMinimum(probe, opts.minMajor, opts.minMinor)) {
      return { ok: true, exe: candidate.exe, args: [...candidate.args], version: probe.version }
    }
    if (tooOld === null) tooOld = probe.version
  }
  return tooOld === null
    ? { ok: false, problem: 'python-missing', version: null }
    : { ok: false, problem: 'python-too-old', version: tooOld }
}
