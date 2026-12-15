/**
 * Test de démarrage de l'application EMPAQUETÉE (constat I2) : lance COSINT en mode
 * COSINT_SMOKE=1 sur un profil TEMPORAIRE et rend un verdict. L'application vérifie
 * elle-même que son interface monte (runSmokeTest, src/main/index.ts), écrit « SMOKE_OK » ou
 * « SMOKE_FAIL » et sort. Cette logique est ici, et non dans le YAML de la CI, pour se tester
 * sur un poste avec un faux exécutable (tests/smokePackaged.test.ts).
 *
 * Usage : node scripts/smoke-packaged.mjs <dossier « unpacked » ou exécutable>
 *             [--timeout <secondes>] [-- <arguments pour l'exécutable>]
 *   dossier     lance COSINT.exe (Windows) ou cosint (ailleurs). Le dossier doit contenir
 *               resources/cosint/cli/cosint.py, sinon rien n'est lancé : un paquet 1.9.2 resté
 *               sur le poste ouvrirait le vrai profil.
 *   exécutable  lancé tel quel, avec les arguments placés après « -- »
 *   --timeout   délai maximum, en secondes entières (défaut : 120). Si l'interface ne se charge
 *               jamais, l'application ne sort pas d'elle-même : seul ce délai l'arrête.
 *
 * Succès, tout à la fois : pas de délai dépassé, code de sortie 0, une ligne qui commence par
 * « SMOKE_OK », aucun échec de chargement du preload (sans lui l'interface monte quand même, mais
 * sans menus ni modules), et le profil temporaire NON vide (preuve que l'application s'en est
 * servie). Les journaux d'erreurs du profil sont recopiés avant sa suppression.
 * Codes de sortie : 0 succès ; 1 échec, avec la raison en une ligne ; 2 erreur d'usage (rien
 * n'est lancé).
 *
 * Le vrai profil n'est pas visé, grâce à deux protections.
 *   1. COSINT_USER_DATA=<base>/profile, que l'application empaquetée n'accepte que pendant un
 *      test de démarrage (devUserDataOverride, src/main/windowsCore.ts).
 *   2. Second filet : deux options de Chromium ajoutées à la FIN des arguments de l'exécutable.
 *      --user-data-dir=<base>/chromium
 *        Un paquet construit AVANT la dérogation ci-dessus ignore COSINT_USER_DATA ; sans cette
 *        option il ouvrirait le vrai profil. Avec elle il reste dans <base>/chromium et laisse
 *        <base>/profile vide : le script rend alors « profil temporaire resté vide ». Un paquet
 *        à jour n'est pas gêné : app.setPath('userData', …) l'emporte sur l'option.
 *      --host-resolver-rules=MAP * ~NOTFOUND
 *        La pile réseau de Chromium (celle de la mise à jour automatique) ne résout plus aucun
 *        nom : le test de démarrage ne contacte personne, même avec un ancien paquet qui
 *        vérifierait les mises à jour.
 *
 * Sans dépendance : Node intégré seulement. Les dossiers temporaires sont toujours supprimés.
 */
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const USAGE =
  "usage : node scripts/smoke-packaged.mjs <dossier « unpacked » ou exécutable> [--timeout <secondes>] [-- <arguments pour l'exécutable>]"
const DEFAULT_TIMEOUT_SECONDS = 120
/** Nom de l'exécutable dans le dossier « unpacked » d'electron-builder. */
const EXECUTABLE_NAME = process.platform === 'win32' ? 'COSINT.exe' : 'cosint'

/** Mauvais appel : message, rappel de l'usage, code de sortie 2. */
class UsageError extends Error {}

function parseArgs(argv) {
  const separator = argv.indexOf('--')
  const own = separator === -1 ? argv : argv.slice(0, separator)
  const extra = separator === -1 ? [] : argv.slice(separator + 1)
  // Chromium ne lit plus aucune option après un « -- » : le second filet, ajouté à la fin,
  // serait ignoré.
  if (extra.includes('--')) throw new UsageError("« -- » est refusé parmi les arguments de l'exécutable.")

  let target = ''
  let timeoutSeconds = DEFAULT_TIMEOUT_SECONDS
  for (let i = 0; i < own.length; i++) {
    const arg = own[i]
    if (arg === '--timeout') {
      const value = own[++i] ?? ''
      if (!/^[1-9]\d{0,4}$/.test(value)) throw new UsageError('--timeout demande un nombre entier de secondes.')
      timeoutSeconds = Number(value)
    } else if (arg.startsWith('-')) {
      throw new UsageError(`option inconnue : ${arg}`)
    } else if (target !== '') {
      throw new UsageError(`argument en trop : ${arg} (ceux de l'exécutable se placent après « -- »).`)
    } else {
      target = arg
    }
  }
  if (target === '') throw new UsageError('cible manquante.')
  return { target, timeoutSeconds, extra }
}

function statOrNull(path) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** L'exécutable à lancer, pour une cible qui est un dossier « unpacked » ou un fichier. */
function findExecutable(target) {
  const path = resolve(target)
  const stats = statOrNull(path)
  if (stats === null) throw new UsageError(`cible introuvable : ${path}`)
  if (!stats.isDirectory()) return path
  // Garde-fou : sans le moteur, ce n'est pas un paquet 2.0.
  if (!statOrNull(join(path, 'resources', 'cosint', 'cli', 'cosint.py'))?.isFile()) {
    throw new UsageError(`resources/cosint/cli/cosint.py absent de ${path} : ce n'est pas un paquet 2.0, rien n'est lancé.`)
  }
  const executable = join(path, EXECUTABLE_NAME)
  if (!statOrNull(executable)?.isFile()) throw new UsageError(`${EXECUTABLE_NAME} absent de ${path}.`)
  return executable
}

/** Environnement de l'application : celui de ce processus, plus le mode test de démarrage. */
function childEnv(profile) {
  const env = { ...process.env }
  // ELECTRON_RUN_AS_NODE (laissée par exemple par le terminal de VS Code) ferait de
  // l'exécutable un simple Node. Sous Windows, les noms de variables ignorent la casse.
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[name]
  }
  return { ...env, COSINT_SMOKE: '1', COSINT_DISABLE_GPU: '1', COSINT_USER_DATA: profile }
}

function isEmptyDir(path) {
  try {
    return readdirSync(path).length === 0
  } catch {
    return true
  }
}

/** Recopie les journaux d'erreurs de l'application (userData/logs) : sans cela, ils disparaîtraient. */
function printProfileLogs(profile) {
  const dir = join(profile, 'logs')
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names.sort()) {
    try {
      console.log(`smoke-packaged : journal de l'application, ${name} :\n${readFileSync(join(dir, name), 'utf8').slice(-4000)}`)
    } catch {
      // Fichier illisible ou dossier : le verdict n'en dépend pas.
    }
  }
}

/** La raison de l'échec, ou null si toutes les conditions du succès sont réunies. */
function failureReason(result, log, profile) {
  if (result.error?.code === 'ETIMEDOUT') return 'délai dépassé'
  if (result.error) return `lancement impossible (${result.error.code ?? result.error.message})`
  // Arrêt par un signal : pas de code de sortie, on nomme le signal.
  if (result.status !== 0) return `code de sortie ${result.status ?? result.signal}`
  if (!log.split('\n').some((line) => line.startsWith('SMOKE_OK'))) return 'SMOKE_OK absent'
  // Message d'Electron, relayé par runSmokeTest (« [smoke][console] ») quand le preload manque
  // ou plante : window.cosint n'existe alors pas, alors que #root monte.
  if (log.includes('Unable to load preload script')) return 'preload en échec (window.cosint absent)'
  if (isEmptyDir(profile)) return 'profil temporaire resté vide'
  return null
}

/** Lance l'application sur un profil neuf, recopie son journal et rend la raison de l'échec (ou null). */
function smoke(executable, extra, timeoutSeconds) {
  const base = resolve(mkdtempSync(join(tmpdir(), 'cosint-smoke-')))
  try {
    // Le profil doit exister avant le lancement : app.setPath lève une erreur sinon.
    const profile = join(base, 'profile')
    mkdirSync(profile)
    // Le journal est HORS du profil, qui ne doit contenir que ce que l'application y écrit.
    const logPath = join(base, 'smoke.log')
    const args = [...extra, `--user-data-dir=${join(base, 'chromium')}`, '--host-resolver-rules=MAP * ~NOTFOUND']
    console.log(`smoke-packaged : lancement de ${executable} (délai ${timeoutSeconds} s, profil temporaire ${profile})`)

    // Un fichier et non un tube : l'application écrit « SMOKE_OK » puis sort aussitôt, et seule
    // une écriture dans un fichier est synchrone sur tous les systèmes. Pas de windowsHide : la
    // fenêtre s'ouvre comme chez un utilisateur.
    const fd = openSync(logPath, 'w')
    let result
    try {
      result = spawnSync(executable, args, {
        env: childEnv(profile),
        stdio: ['ignore', fd, fd],
        timeout: timeoutSeconds * 1000,
        // SIGTERM peut être ignoré par une application figée : spawnSync attendrait sans fin.
        killSignal: 'SIGKILL'
      })
    } finally {
      closeSync(fd)
    }

    // Recopié en entier : les lignes « [smoke][console] » aident à comprendre un échec en CI.
    const log = readFileSync(logPath, 'utf8')
    if (log !== '') process.stdout.write(log.endsWith('\n') ? log : `${log}\n`)
    printProfileLogs(profile)
    return failureReason(result, log, profile)
  } finally {
    // Un échec du nettoyage ne change jamais le verdict : sous Windows, des fichiers peuvent
    // rester tenus un instant.
    try {
      rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (err) {
      console.error(`smoke-packaged : dossier temporaire non supprimé (${base}) : ${err.code ?? err.message}`)
    }
  }
}

function main() {
  let options
  let executable
  try {
    options = parseArgs(process.argv.slice(2))
    executable = findExecutable(options.target)
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    console.error(`smoke-packaged : ${err.message}`)
    console.error(USAGE)
    return 2
  }
  const reason = smoke(executable, options.extra, options.timeoutSeconds)
  if (reason !== null) {
    console.error(`smoke-packaged : ÉCHEC — ${reason}`)
    return 1
  }
  console.log('smoke-packaged : OK')
  return 0
}

// exitCode plutôt que process.exit : le journal recopié est écrit en entier avant la fin.
process.exitCode = main()
