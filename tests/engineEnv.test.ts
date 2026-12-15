/**
 * v2.0 — Empreinte du verrou du moteur dans l'environnement géré (I23) : fonctions pures
 * de src/main/engineEnv.ts (sans electron, sans processus, sans fichier).
 */
import { describe, expect, it } from 'vitest'
import { lockFileDigest } from '../src/main/addonsCore'
import { pythonExecutableInVenv } from '../src/main/cosintCli'
import {
  ENGINE_ENV_MARKER,
  engineEnvMarkerText,
  engineEnvMatchesLock,
  engineLockDigest,
  isManagedVenvPython,
  parseEngineEnvMarker
} from '../src/main/engineEnv'

const DIGEST = 'a'.repeat(64)
const LOCK_LF =
  '# verrou de démonstration\n' +
  `demo==1.0.0 --hash=sha256:${'0123456789abcdef'.repeat(4)}\n` +
  `autre==2.1.0 \\\n    --hash=sha256:${'fedcba9876543210'.repeat(4)}\n`
const LOCK_CRLF = LOCK_LF.replace(/\n/g, '\r\n')

describe('parseEngineEnvMarker', () => {
  it('texte valide : rend l’empreinte', () => {
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: DIGEST, python: '3.12.1', preparedAt: '2026-11-30T10:00:00.000Z' }))).toBe(DIGEST)
    // Les autres champs ne sont pas exigés : seule l'empreinte est comparée.
    expect(parseEngineEnvMarker(`{"lockSha256":"${DIGEST}"}`)).toBe(DIGEST)
  })

  it('absent, vide, JSON cassé, tableau, empreinte de 63 caractères ou en majuscules : null', () => {
    expect(parseEngineEnvMarker(null)).toBeNull()
    expect(parseEngineEnvMarker('')).toBeNull()
    expect(parseEngineEnvMarker('   \n')).toBeNull()
    expect(parseEngineEnvMarker('{"lockSha256": "' + DIGEST)).toBeNull()
    expect(parseEngineEnvMarker('{ pas du json')).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify([DIGEST]))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify([{ lockSha256: DIGEST }]))).toBeNull()
    expect(parseEngineEnvMarker('null')).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify(DIGEST))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: 'a'.repeat(63) }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: 'a'.repeat(65) }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: 'A'.repeat(64) }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: 'g'.repeat(64) }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: ` ${DIGEST}` }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ lockSha256: 42 }))).toBeNull()
    expect(parseEngineEnvMarker(JSON.stringify({ sha256: DIGEST }))).toBeNull()
  })
})

describe('engineEnvMarkerText', () => {
  it('relu par parseEngineEnvMarker, redonne l’empreinte ; porte la version et la date', () => {
    const now = new Date('2026-11-30T10:11:12.000Z')
    const text = engineEnvMarkerText(DIGEST, '3.12.1', now)
    expect(parseEngineEnvMarker(text)).toBe(DIGEST)
    expect(JSON.parse(text)).toEqual({ lockSha256: DIGEST, python: '3.12.1', preparedAt: '2026-11-30T10:11:12.000Z' })
    expect(text.endsWith('\n')).toBe(true)
  })

  it('le nom du fichier est cosint-env.json', () => {
    expect(ENGINE_ENV_MARKER).toBe('cosint-env.json')
  })
})

describe('empreinte du verrou', () => {
  it('lockFileDigest : même empreinte pour le même verrou en LF et en CRLF (et avec BOM)', () => {
    const lf = lockFileDigest(Buffer.from(LOCK_LF, 'utf8'))
    expect(lf).toMatch(/^[0-9a-f]{64}$/)
    expect(lockFileDigest(Buffer.from(LOCK_CRLF, 'utf8'))).toBe(lf)
    expect(lockFileDigest(Buffer.from(`\ufeff${LOCK_CRLF}`, 'utf8'))).toBe(lf)
    // Un verrou différent donne une autre empreinte.
    expect(lockFileDigest(Buffer.from(LOCK_LF.replace('1.0.0', '1.0.1'), 'utf8'))).not.toBe(lf)
  })

  it('engineLockDigest est lockFileDigest appliqué au texte', () => {
    expect(engineLockDigest(LOCK_LF)).toBe(lockFileDigest(Buffer.from(LOCK_LF, 'utf8')))
    expect(engineLockDigest(LOCK_CRLF)).toBe(engineLockDigest(LOCK_LF))
  })

  it('engineEnvMatchesLock : vrai seulement avec l’empreinte du verrou livré', () => {
    const marker = engineEnvMarkerText(engineLockDigest(LOCK_LF), '3.12.1', new Date(0))
    expect(engineEnvMatchesLock(marker, LOCK_LF)).toBe(true)
    // Préparé sur un poste en LF, verrou livré en CRLF : même empreinte.
    expect(engineEnvMatchesLock(marker, LOCK_CRLF)).toBe(true)
    // Verrou rafraîchi : l'empreinte diffère.
    expect(engineEnvMatchesLock(marker, LOCK_LF.replace('2.1.0', '2.1.1'))).toBe(false)
    // Fichier d'empreinte absent ou faux.
    expect(engineEnvMatchesLock(null, LOCK_LF)).toBe(false)
    expect(engineEnvMatchesLock('{ pas du json', LOCK_LF)).toBe(false)
    expect(engineEnvMatchesLock(engineEnvMarkerText(DIGEST, '3.12.1', new Date(0)), LOCK_LF)).toBe(false)
    // Verrou livré illisible : jamais prêt (échec fermé).
    expect(engineEnvMatchesLock(marker, null)).toBe(false)
  })
})

describe('isManagedVenvPython', () => {
  const cases: Array<{ platform: NodeJS.Platform; venvDir: string; other: string }> = [
    {
      platform: 'win32',
      venvDir: 'C:\\Users\\x\\AppData\\Roaming\\COSINT\\python-env',
      other: 'C:\\Users\\x\\AppData\\Roaming\\COSINT\\autre-env\\Scripts\\python.exe'
    },
    {
      platform: 'linux',
      venvDir: '/home/x/.config/COSINT/python-env',
      other: '/home/x/projet/.venv/bin/python'
    }
  ]

  for (const { platform, venvDir, other } of cases) {
    it(`${platform} : vrai pour l’interpréteur du venv géré sans argument, faux sinon`, () => {
      const managed = pythonExecutableInVenv(venvDir, platform)
      expect(isManagedVenvPython({ exe: managed, args: [] }, venvDir, platform)).toBe(true)
      // Python système, autre chemin, bon chemin avec des arguments préalables.
      expect(isManagedVenvPython({ exe: 'py', args: ['-3'] }, venvDir, platform)).toBe(false)
      expect(isManagedVenvPython({ exe: 'python3', args: [] }, venvDir, platform)).toBe(false)
      expect(isManagedVenvPython({ exe: other, args: [] }, venvDir, platform)).toBe(false)
      expect(isManagedVenvPython({ exe: managed, args: ['-3'] }, venvDir, platform)).toBe(false)
      expect(isManagedVenvPython({ exe: managed, args: ['-I'] }, venvDir, platform)).toBe(false)
    })
  }
})

// Un interpréteur choisi à la main qui désigne le venv géré sous une autre écriture est
// contrôlé comme lui. Chemins écrits en clair et règles de `platform` : mêmes résultats
// quel que soit l'hôte qui lance les tests.
describe('isManagedVenvPython — autres écritures du venv géré', () => {
  const managedFor = (exe: string, platform: NodeJS.Platform, venvDir: string): boolean =>
    isManagedVenvPython({ exe, args: [] }, venvDir, platform)

  describe('win32', () => {
    const platform: NodeJS.Platform = 'win32'
    const base = 'C:\\Users\\x\\AppData\\Roaming\\COSINT'
    const venvDir = `${base}\\python-env`
    const is = (exe: string): boolean => managedFor(exe, platform, venvDir)

    it('vrai : autre casse du fichier ou du dossier, « / », segments « . » et « .. », autre exécutable de Scripts', () => {
      expect(pythonExecutableInVenv(venvDir, platform)).toBe(`${venvDir}\\Scripts\\python.exe`)
      expect(is(`${venvDir}\\Scripts\\PYTHON.EXE`)).toBe(true)
      expect(is(`${base}\\PYTHON-ENV\\SCRIPTS\\python.exe`)).toBe(true)
      expect(is('c:\\users\\X\\appdata\\roaming\\cosint\\python-env\\scripts\\python.exe')).toBe(true)
      expect(is('C:/Users/x/AppData/Roaming/COSINT/python-env/Scripts/python.exe')).toBe(true)
      expect(is(`${venvDir}/Scripts\\python.exe`)).toBe(true)
      expect(is(`${venvDir}\\\\Scripts\\python.exe`)).toBe(true)
      expect(is(`${venvDir}\\.\\Scripts\\python.exe`)).toBe(true)
      expect(is(`${venvDir}\\Lib\\..\\Scripts\\python.exe`)).toBe(true)
      expect(is(`${venvDir}\\Scripts\\..\\Scripts\\python.exe`)).toBe(true)
      expect(is(`${base}\\autre-env\\..\\python-env\\Scripts\\python.exe`)).toBe(true)
      expect(is(`${venvDir}\\Scripts\\pythonw.exe`)).toBe(true)
    })

    it('faux : candidat relatif, dossier voisin, préfixe trompeur, « .. » qui sort, arguments', () => {
      // Relatifs (y compris « C:… » sans séparateur, relatif au dossier courant du lecteur).
      expect(is('python.exe')).toBe(false)
      expect(is('python-env\\Scripts\\python.exe')).toBe(false)
      expect(is('Scripts\\python.exe')).toBe(false)
      expect(is('C:python-env\\Scripts\\python.exe')).toBe(false)
      expect(isManagedVenvPython({ exe: 'py', args: ['-3'] }, venvDir, platform)).toBe(false)
      // Dossiers voisins ou autres dossiers de python-env.
      expect(is(`${base}\\python-env-old\\Scripts\\python.exe`)).toBe(false)
      expect(is(`${venvDir}\\Lib\\python.exe`)).toBe(false)
      expect(is(`${venvDir}\\python.exe`)).toBe(false)
      expect(is(`${venvDir}\\Scripts\\sous\\python.exe`)).toBe(false)
      expect(is(`${base}\\python-env2\\Scripts\\python.exe`)).toBe(false)
      expect(is(`${venvDir}\\Scripts\\..\\..\\autre-env\\Scripts\\python.exe`)).toBe(false)
      // .venv de développement, autre lecteur.
      expect(is('C:\\projet\\cosint\\.venv\\Scripts\\python.exe')).toBe(false)
      expect(is('D:\\Users\\x\\AppData\\Roaming\\COSINT\\python-env\\Scripts\\python.exe')).toBe(false)
      // Bon dossier, mais des arguments préalables.
      expect(isManagedVenvPython({ exe: `${venvDir}\\Scripts\\PYTHON.EXE`, args: ['-I'] }, venvDir, platform)).toBe(false)
      expect(isManagedVenvPython({ exe: 'C:/Users/x/AppData/Roaming/COSINT/python-env/Scripts/python.exe', args: ['-3'] }, venvDir, platform)).toBe(false)
    })
  })

  describe('linux', () => {
    const platform: NodeJS.Platform = 'linux'
    const base = '/home/x/.config/COSINT'
    const venvDir = `${base}/python-env`
    const is = (exe: string): boolean => managedFor(exe, platform, venvDir)

    it('vrai : bin/python3 et bin/python3.12 (liens créés par venv), « // », « . » et « .. »', () => {
      expect(pythonExecutableInVenv(venvDir, platform)).toBe(`${venvDir}/bin/python`)
      expect(is(`${venvDir}/bin/python3`)).toBe(true)
      expect(is(`${venvDir}/bin/python3.12`)).toBe(true)
      expect(is(`${venvDir}//bin/python3`)).toBe(true)
      expect(is(`${venvDir}/./bin/python`)).toBe(true)
      expect(is(`${venvDir}/lib/../bin/python3`)).toBe(true)
    })

    it('faux : candidat relatif, dossier voisin, préfixe trompeur, autre casse, chemin Windows, arguments', () => {
      expect(is('python3')).toBe(false)
      expect(is('python3.12')).toBe(false)
      expect(is('bin/python3')).toBe(false)
      expect(is('python-env/bin/python')).toBe(false)
      expect(is(`${base}/python-env-old/bin/python`)).toBe(false)
      expect(is(`${venvDir}/lib/python`)).toBe(false)
      expect(is(`${venvDir}/python`)).toBe(false)
      expect(is(`${base}/python-env2/bin/python`)).toBe(false)
      expect(is(`${venvDir}/bin/../../autre-env/bin/python`)).toBe(false)
      expect(is('/home/x/projet/.venv/bin/python')).toBe(false)
      // La casse compte hors de Windows.
      expect(is(`${base}/PYTHON-ENV/bin/python`)).toBe(false)
      expect(is(`${venvDir}/BIN/python`)).toBe(false)
      // Un chemin Windows n'est pas absolu sous Linux.
      expect(is('C:\\Users\\x\\AppData\\Roaming\\COSINT\\python-env\\Scripts\\python.exe')).toBe(false)
      expect(isManagedVenvPython({ exe: `${venvDir}/bin/python3`, args: ['-I'] }, venvDir, platform)).toBe(false)
    })
  })
})
