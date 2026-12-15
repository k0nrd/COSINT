/**
 * Test de démarrage du paquet (I2) — scripts/smoke-packaged.mjs.
 *
 * Le script est lancé comme un PROCESSUS (un test TypeScript ne peut pas importer un .mjs).
 * Le faux exécutable est Node lui-même : le script lance « node <faux.mjs> <options> », et le
 * faux joue l'application selon la variable FAKE_MODE. Ni Electron ni paquet ne sont lancés,
 * et rien ne touche au réseau.
 *
 * Le script reçoit son propre dossier temporaire (TMPDIR, TEMP, TMP), situé sous os.tmpdir() :
 * on vérifie ainsi qu'il n'y laisse rien.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = join(__dirname, '..', 'scripts', 'smoke-packaged.mjs')
const EXECUTABLE_NAME = process.platform === 'win32' ? 'COSINT.exe' : 'cosint'
const RESOLVER_RULE = '--host-resolver-rules=MAP * ~NOTFOUND'

/**
 * La fausse application. Elle dit ce qu'elle a reçu (ligne « FAKE {…} »), écrit dans le profil
 * comme le ferait Electron, puis conclut selon FAKE_MODE.
 */
const FAKE_APP = `
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.env.FAKE_MODE
const args = process.argv.slice(2)
const profile = process.env.COSINT_USER_DATA
const option = args.find((arg) => arg.startsWith('--user-data-dir='))
const chromium = option ? option.slice('--user-data-dir='.length) : null

console.log('FAKE ' + JSON.stringify({
  COSINT_SMOKE: process.env.COSINT_SMOKE,
  COSINT_DISABLE_GPU: process.env.COSINT_DISABLE_GPU,
  COSINT_USER_DATA: profile,
  runAsNode: Object.keys(process.env).some((name) => name.toUpperCase() === 'ELECTRON_RUN_AS_NODE'),
  profileExisted: existsSync(profile),
  args
}))
console.error('[smoke][console] ligne de la sortie d’erreur')

if (mode === 'ancien-paquet') {
  // Paquet d'avant la dérogation : COSINT_USER_DATA ignoré, tout part dans --user-data-dir.
  mkdirSync(chromium, { recursive: true })
  writeFileSync(join(chromium, 'Preferences'), '{}')
  console.log('FAKE a écrit dans --user-data-dir')
} else if (mode !== 'sans-profil') {
  writeFileSync(join(profile, 'Preferences'), '{}')
}

if (mode === 'preload-ko') {
  // Le message d'Electron, relayé par runSmokeTest ; l'interface monte quand même.
  console.error('[smoke][console] Unable to load preload script: out/preload/index.js')
}
if (mode === 'journal') {
  mkdirSync(join(profile, 'logs'), { recursive: true })
  writeFileSync(join(profile, 'logs', 'erreurs.log'), 'uncaughtException du processus principal')
}

if (mode === 'bloque') {
  // Application figée, qui ignore en plus la demande d'arrêt.
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
} else if (mode === 'milieu') {
  // Le marqueur cité au milieu d'une ligne ne vaut pas un succès.
  console.log('[smoke][console] SMOKE_OK: renderer monté')
} else if (mode === 'echec') {
  console.log('SMOKE_FAIL: #root vide')
  process.exitCode = 1
} else if (mode !== 'muet') {
  console.log('SMOKE_OK: renderer monté')
  // « ok-puis-erreur » : le marqueur est là, mais l'application finit mal.
  if (mode === 'ok-puis-erreur') process.exitCode = 3
}
`

interface Seen {
  COSINT_SMOKE?: string
  COSINT_DISABLE_GPU?: string
  COSINT_USER_DATA: string
  runAsNode: boolean
  profileExisted: boolean
  args: string[]
}

let work = ''
/** Dossier temporaire donné au script. */
let temp = ''
let fake = ''

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cosint-demarrage-'))
  temp = join(work, 'tmp')
  mkdirSync(temp)
  fake = join(work, 'fake.mjs')
  writeFileSync(fake, FAKE_APP)
})
afterEach(() => {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

/** Lance le script ; `seen` est ce que la fausse application dit avoir reçu (null si rien n'a été lancé). */
function runScript(args: string[], mode = 'ok', extraEnv: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, FAKE_MODE: mode, ...extraEnv },
    // Filet pour le test lui-même : un script qui ne rendrait pas la main ne bloque pas la suite.
    timeout: 60_000
  })
  const line = result.stdout.split('\n').find((l) => l.startsWith('FAKE {'))
  const seen = line ? (JSON.parse(line.slice('FAKE '.length)) as Seen) : null
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, seen }
}

/** Le cas courant : la fausse application, un délai large, un argument à elle. */
function launch(mode: string, extraEnv: Record<string, string> = {}) {
  return runScript([process.execPath, '--timeout', '20', '--', fake, '--marqueur'], mode, extraEnv)
}

describe('smoke-packaged : verdict', { timeout: 90_000 }, () => {
  it('SMOKE_OK, code 0 et profil utilisé : succès, avec le journal recopié', () => {
    const r = launch('ok')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('SMOKE_OK: renderer monté')
    expect(r.stdout).toContain('[smoke][console] ligne de la sortie d’erreur')
    expect(r.stdout).toContain('smoke-packaged : OK')
  })

  it("l'application reçoit le mode test et un profil temporaire neuf, supprimé ensuite", () => {
    const r = launch('ok')
    const seen = r.seen!
    expect(seen.COSINT_SMOKE).toBe('1')
    expect(seen.COSINT_DISABLE_GPU).toBe('1')
    expect(isAbsolute(seen.COSINT_USER_DATA)).toBe(true)
    // Sous le dossier temporaire du script, lui-même sous os.tmpdir().
    expect(seen.COSINT_USER_DATA.startsWith(join(temp, 'cosint-smoke-'))).toBe(true)
    expect(seen.COSINT_USER_DATA.startsWith(tmpdir())).toBe(true)
    expect(basename(seen.COSINT_USER_DATA)).toBe('profile')
    expect(seen.profileExisted).toBe(true)
    expect(existsSync(seen.COSINT_USER_DATA)).toBe(false)
    expect(readdirSync(temp)).toEqual([])
  })

  it("les deux options de Chromium arrivent APRÈS les arguments donnés, avec un dossier frère du profil", () => {
    const seen = launch('ok').seen!
    const chromium = join(dirname(seen.COSINT_USER_DATA), 'chromium')
    expect(chromium).not.toBe(seen.COSINT_USER_DATA)
    // La règle de résolution est UN seul argument, espaces compris.
    expect(seen.args).toEqual(['--marqueur', `--user-data-dir=${chromium}`, RESOLVER_RULE])
  })

  it('les journaux d’erreurs du profil sont recopiés avant sa suppression', () => {
    const r = launch('journal')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain("journal de l'application, erreurs.log")
    expect(r.stdout).toContain('uncaughtException du processus principal')
    expect(readdirSync(temp)).toEqual([])
  })

  it.each([
    ['muet', 'SMOKE_OK absent'],
    ['milieu', 'SMOKE_OK absent'],
    ['preload-ko', 'preload en échec'],
    ['echec', 'code de sortie 1'],
    ['ok-puis-erreur', 'code de sortie 3'],
    ['sans-profil', 'profil temporaire resté vide']
  ])('mode « %s » : échec, raison « %s »', (mode, reason) => {
    const r = launch(mode)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`ÉCHEC — ${reason}`)
    expect(r.stdout).not.toContain('smoke-packaged : OK')
    expect(readdirSync(temp)).toEqual([])
  })

  it('un paquet qui ignore COSINT_USER_DATA reste dans --user-data-dir et échoue', () => {
    const r = launch('ancien-paquet')
    expect(r.stdout).toContain('FAKE a écrit dans --user-data-dir')
    expect(r.stdout).toContain('SMOKE_OK: renderer monté')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('ÉCHEC — profil temporaire resté vide')
    expect(readdirSync(temp)).toEqual([])
  })

  it('une application qui ne sort jamais est arrêtée au bout du délai', () => {
    const started = Date.now()
    const r = runScript([process.execPath, '--timeout', '2', '--', fake], 'bloque')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('ÉCHEC — délai dépassé')
    expect(Date.now() - started).toBeLessThan(30_000)
    expect(readdirSync(temp)).toEqual([])
  })

  it('ELECTRON_RUN_AS_NODE est retirée, quelle que soit sa casse', () => {
    for (const name of ['ELECTRON_RUN_AS_NODE', 'Electron_Run_As_Node']) {
      const r = launch('ok', { [name]: '1' })
      expect(r.status, r.stderr).toBe(0)
      expect(r.seen!.runAsNode).toBe(false)
    }
  })

  it('une cible qui ne se lance pas : échec, sans dossier laissé', () => {
    const target = join(work, 'pas-un-programme.txt')
    writeFileSync(target, '')
    const r = runScript([target])
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('ÉCHEC — lancement impossible')
    expect(readdirSync(temp)).toEqual([])
  })
})

describe('smoke-packaged : cible « dossier »', { timeout: 90_000 }, () => {
  it(`sans resources/cosint/cli/cosint.py rien n'est lancé ; avec lui, ${EXECUTABLE_NAME} est lancé`, () => {
    // Un vrai programme sous le nom attendu (une copie de Node) : s'il était lancé à tort, la
    // fausse application le dirait.
    const unpacked = join(work, 'unpacked')
    mkdirSync(unpacked)
    copyFileSync(process.execPath, join(unpacked, EXECUTABLE_NAME))
    const args = [unpacked, '--timeout', '20', '--', fake]

    const refused = runScript(args)
    expect(refused.status).toBe(2)
    expect(refused.stderr).toContain('resources/cosint/cli/cosint.py absent')
    expect(refused.stdout).toBe('')
    expect(refused.seen).toBeNull()
    expect(readdirSync(temp)).toEqual([])

    mkdirSync(join(unpacked, 'resources', 'cosint', 'cli'), { recursive: true })
    writeFileSync(join(unpacked, 'resources', 'cosint', 'cli', 'cosint.py'), '# moteur factice\n')
    const accepted = runScript(args)
    expect(accepted.status, accepted.stderr).toBe(0)
    expect(accepted.stdout).toContain(`lancement de ${join(unpacked, EXECUTABLE_NAME)}`)
    expect(accepted.seen!.args.at(-1)).toBe(RESOLVER_RULE)
  })

  it("avec le moteur mais sans l'exécutable : erreur d'usage", () => {
    const unpacked = join(work, 'unpacked')
    mkdirSync(join(unpacked, 'resources', 'cosint', 'cli'), { recursive: true })
    writeFileSync(join(unpacked, 'resources', 'cosint', 'cli', 'cosint.py'), '# moteur factice\n')
    const r = runScript([unpacked])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain(`${EXECUTABLE_NAME} absent`)
    expect(r.stdout).toBe('')
  })
})

describe('smoke-packaged : usage', { timeout: 90_000 }, () => {
  // « NODE » et « FAKE » sont remplacés par l'exécutable et la fausse application.
  it.each([
    ['sans argument', []],
    ['une cible introuvable', ['NODE-absent']],
    ['--timeout sans valeur', ['NODE', '--timeout']],
    ['--timeout qui n’est pas un nombre', ['NODE', '--timeout', 'vite', '--', 'FAKE']],
    ['--timeout nul', ['NODE', '--timeout', '0', '--', 'FAKE']],
    ['une option inconnue', ['NODE', '--vite', '--', 'FAKE']],
    ['deux cibles', ['NODE', 'FAKE']],
    // Chromium cesserait de lire les options : le second filet serait perdu.
    ['un « -- » parmi les arguments de l’exécutable', ['NODE', '--', 'FAKE', '--', 'x']]
  ])('%s : code 2 et rien n’est lancé', (_label, args: string[]) => {
    const values: Record<string, string> = { NODE: process.execPath, 'NODE-absent': join(work, 'absent.exe'), FAKE: fake }
    const r = runScript(args.map((arg) => values[arg] ?? arg))
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('usage : node scripts/smoke-packaged.mjs')
    expect(r.stdout).toBe('')
    expect(readdirSync(temp)).toEqual([])
  })
})
