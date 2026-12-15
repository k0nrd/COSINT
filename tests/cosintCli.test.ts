/**
 * v2.0 — Lancement de la CLI Python (src/main/cosintCli.ts).
 *
 * Le faux exécutable est node lui-même (process.execPath) avec un script
 * fixture : on vérifie codes de sortie, relais des lignes de stderr, délai
 * maximal, plafond de stdout et annulation — sans dépendre de Python.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildEnginePipArgv,
  buildVenvArgv,
  findPython,
  findPythonInRange,
  formatPythonRange,
  isPythonEnvFailure,
  minimalEnv,
  parsePythonVersion,
  pipNullConfigFile,
  pythonCandidates,
  pythonExecutableInVenv,
  resolveCosintRoot,
  runCli,
  versionedPythonCandidates,
  type PythonCandidate,
  type RunCliOptions
} from '../src/main/cosintCli'
import { checkLockText } from '../src/shared/addonCatalog'

const FIXTURE = join(__dirname, 'fixtures', 'fake-cli.cjs')
const NODE = process.execPath

const pythonPresent = ((): boolean => {
  try {
    return spawnSync('python', ['-c', 'import os'], { timeout: 30_000, windowsHide: true, shell: false }).status === 0
  } catch {
    return false
  }
})()

function opts(extra: Partial<RunCliOptions> = {}): RunCliOptions {
  return {
    cwd: __dirname,
    env: minimalEnv(process.env),
    timeoutMs: 10_000,
    maxStdoutBytes: 1024 * 1024,
    ...extra
  }
}

describe('runCli — codes de sortie et sorties', () => {
  it('rend le code 0 et les deux flux', async () => {
    const res = await runCli(NODE, [FIXTURE], ['exit', '0'], opts())
    expect(res.code).toBe(0)
    expect(res.stdout).toContain('sortie standard')
    expect(res.stderr).toContain('erreur standard')
    expect(res).toMatchObject({ timedOut: false, cancelled: false, overflow: false, spawnError: null })
  })

  it('rend un code non nul tel quel', async () => {
    const res = await runCli(NODE, [FIXTURE], ['exit', '3'], opts())
    expect(res.code).toBe(3)
  })

  it('transmet les arguments sans shell (aucune interprétation)', async () => {
    const args = ['--target=-x; rm -rf /', '$(whoami)', '"quoted"', 'a&b|c', '%PATH%']
    const res = await runCli(NODE, [FIXTURE], ['echo-args', ...args], opts())
    expect(JSON.parse(res.stdout)).toEqual(args)
  })

  it('signale un exécutable introuvable sans lever', async () => {
    const res = await runCli(join(__dirname, 'introuvable-cosint-xyz'), [], [], opts())
    expect(res.code).toBeNull()
    expect(res.spawnError).not.toBeNull()
  })
})

describe('runCli — relais des lignes', () => {
  it('relaie stderr ligne par ligne, même coupée entre deux écritures', async () => {
    const lines: string[] = []
    const res = await runCli(NODE, [FIXTURE], ['stderr-lines'], opts({ onStderrLine: (l) => lines.push(l) }))
    expect(res.code).toBe(0)
    expect(lines).toEqual(['[cosint] mod_a: start', '[cosint] mod_a: ok é', 'dernière ligne sans saut'])
  })

  it('un abonné qui lève ne casse pas l’exécution', async () => {
    const res = await runCli(
      NODE,
      [FIXTURE],
      ['stderr-lines'],
      opts({
        onStderrLine: () => {
          throw new Error('boum')
        }
      })
    )
    expect(res.code).toBe(0)
  })
})

describe('runCli — délai, plafond, annulation', () => {
  it('tue le processus au-delà du délai', async () => {
    const started = Date.now()
    const res = await runCli(NODE, [FIXTURE], ['sleep'], opts({ timeoutMs: 400 }))
    expect(res.timedOut).toBe(true)
    expect(res.code).not.toBe(0)
    expect(Date.now() - started).toBeLessThan(8000)
  })

  it('tue le processus quand stdout dépasse le plafond', async () => {
    const res = await runCli(NODE, [FIXTURE], ['flood'], opts({ maxStdoutBytes: 200 * 1024 }))
    expect(res.overflow).toBe(true)
    expect(Buffer.byteLength(res.stdout)).toBeLessThanOrEqual(200 * 1024)
  })

  it('annule sur signal (AbortController)', async () => {
    const controller = new AbortController()
    const pending = runCli(NODE, [FIXTURE], ['sleep'], opts({ signal: controller.signal }))
    setTimeout(() => controller.abort(), 200)
    const res = await pending
    expect(res.cancelled).toBe(true)
    expect(res.timedOut).toBe(false)
  })

  it('ne lance rien si le signal est déjà annulé', async () => {
    const controller = new AbortController()
    controller.abort()
    const res = await runCli(NODE, [FIXTURE], ['exit', '0'], opts({ signal: controller.signal }))
    expect(res.cancelled).toBe(true)
    expect(res.code).toBeNull()
    expect(res.stdout).toBe('')
  })
})

describe('resolveCosintRoot / pythonExecutableInVenv', () => {
  it('packagé : resources/cosint ; dev : <app>/cosint', () => {
    expect(resolveCosintRoot({ isPackaged: true, resourcesPath: '/opt/COSINT/resources', appPath: '/x' })).toBe(
      join('/opt/COSINT/resources', 'cosint')
    )
    expect(resolveCosintRoot({ isPackaged: false, resourcesPath: '/r', appPath: '/repo' })).toBe(
      join('/repo', 'cosint')
    )
  })

  it('interpréteur du venv selon la plateforme', () => {
    expect(pythonExecutableInVenv('C:\\u\\python-env', 'win32')).toBe(
      win32.join('C:\\u\\python-env', 'Scripts', 'python.exe')
    )
    expect(pythonExecutableInVenv('/home/u/python-env', 'linux')).toBe(
      posix.join('/home/u/python-env', 'bin', 'python')
    )
  })

  it('ordre des candidats : configuré, venv géré, .venv de dev, py -3, python3, python', () => {
    const list = pythonCandidates({
      configured: 'C:\\Py\\python.exe',
      managedVenv: 'C:\\u\\python-env',
      devRoot: 'C:\\repo\\cosint',
      platform: 'win32'
    })
    expect(list.map((c) => [c.exe, ...c.args].join(' '))).toEqual([
      'C:\\Py\\python.exe',
      'C:\\u\\python-env\\Scripts\\python.exe',
      'C:\\repo\\cosint\\.venv\\Scripts\\python.exe',
      'py -3',
      'python3',
      'python'
    ])
    const linux = pythonCandidates({ configured: null, managedVenv: '/u/env', devRoot: null, platform: 'linux' })
    expect(linux.map((c) => c.exe)).toEqual(['/u/env/bin/python', 'python3', 'python'])
  })
})

describe('minimalEnv', () => {
  it('ne garde que les variables système utiles, puis les réglages Python', () => {
    const env = minimalEnv(
      {
        Path: 'C:\\Windows',
        SystemRoot: 'C:\\Windows',
        TEMP: 'C:\\Temp',
        GITHUB_TOKEN: 'secret',
        AWS_SECRET_ACCESS_KEY: 'secret',
        NODE_OPTIONS: '--inspect',
        ELECTRON_RUN_AS_NODE: '1',
        PYTHONPATH: 'C:\\malveillant',
        PYTHONSTARTUP: 'C:\\x.py'
      },
      { PYTHONPATH: 'C:\\app\\cosint', PYTHONPYCACHEPREFIX: 'C:\\u\\cache', IGNORED: undefined }
    )
    expect(env).toEqual({
      Path: 'C:\\Windows',
      SystemRoot: 'C:\\Windows',
      TEMP: 'C:\\Temp',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      NO_COLOR: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONNOUSERSITE: '1',
      // pip : aucun fichier de configuration utilisateur ou global n'est chargé.
      PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : '/dev/null',
      PYTHONPATH: 'C:\\app\\cosint',
      PYTHONPYCACHEPREFIX: 'C:\\u\\cache'
    })
  })

  it('PIP_CONFIG_FILE vaut os.devnull de Python (et non os.devNull de Node)', () => {
    // pip compare à `os.devnull` : « nul » sous Windows. « \\.\nul » (Node) ne désactive
    // que la configuration utilisateur, pas le pip.ini global ni celui du site.
    expect(pipNullConfigFile('win32')).toBe('nul')
    expect(pipNullConfigFile('linux')).toBe('/dev/null')
    expect(pipNullConfigFile('darwin')).toBe('/dev/null')
  })

  it.skipIf(!pythonPresent)('Python réel : la valeur transmise est exactement os.devnull', async () => {
    const res = await runCli(
      'python',
      [],
      ['-c', "import os;print(os.environ['PIP_CONFIG_FILE'] == os.devnull)"],
      opts()
    )
    expect(res.stdout.trim()).toBe('True')
  })

  it('l’environnement transmis est bien celui reçu par le processus', async () => {
    const res = await runCli(NODE, [FIXTURE], ['env'], opts({ env: minimalEnv({ ...process.env, SECRET_X: 'x' }) }))
    const seen = JSON.parse(res.stdout) as Record<string, string>
    expect(seen['SECRET_X']).toBeUndefined()
    expect(seen['PYTHONUTF8']).toBe('1')
  })
})

describe('findPython', () => {
  it('lit la version en tête de sys.version', () => {
    expect(parsePythonVersion('3.12.4 (main, Jun  6 2024) [MSC v.1940]')).toEqual({
      version: '3.12.4',
      major: 3,
      minor: 12
    })
    expect(parsePythonVersion('Python est introuvable')).toBeNull()
  })

  it('retient le premier candidat assez récent', async () => {
    const res = await findPython(
      [
        { exe: join(__dirname, 'absent-python-xyz'), args: [] },
        { exe: NODE, args: [FIXTURE, 'python', '3.10.2'] },
        { exe: NODE, args: [FIXTURE, 'python', '3.12.1'] },
        { exe: NODE, args: [FIXTURE, 'python', '3.13.0'] }
      ],
      { minMajor: 3, minMinor: 11 }
    )
    expect(res).toEqual({ ok: true, exe: NODE, args: [FIXTURE, 'python', '3.12.1'], version: '3.12.1' })
  })

  it('« python-too-old » si seules des versions anciennes répondent', async () => {
    const res = await findPython([{ exe: NODE, args: [FIXTURE, 'python', '3.9.18'] }], {
      minMajor: 3,
      minMinor: 11
    })
    expect(res).toEqual({ ok: false, problem: 'python-too-old', version: '3.9.18' })
  })

  it('« python-missing » si aucun candidat ne répond', async () => {
    const res = await findPython(
      [
        { exe: join(__dirname, 'absent-python-xyz'), args: [] },
        { exe: NODE, args: [FIXTURE, 'exit', '1'] }
      ],
      { minMajor: 3, minMinor: 11 }
    )
    expect(res).toEqual({ ok: false, problem: 'python-missing', version: null })
  })
})

describe('runCli — stderr volumineux : début ET fin conservés', () => {
  // 3000 lignes numérotées (~120 ko) puis la vraie dernière ligne, celle de l'erreur.
  const SCRIPT =
    "const l=[];for(let i=0;i<3000;i++)l.push('ligne '+String(i).padStart(5,'0')+' '+'x'.repeat(26));" +
    "l.push('ERREUR FINALE: aucune roue compatible');process.stderr.write(l.join('\\n')+'\\n',()=>process.exit(1))"

  it('au-delà du plafond, la dernière ligne reste la vraie dernière ligne', async () => {
    const max = 16 * 1024
    const res = await runCli(NODE, ['-e', SCRIPT], [], opts({ maxStderrBytes: max }))
    expect(res.code).toBe(1)
    const lines = res.stderr.split('\n').filter((l) => l.trim() !== '')
    expect(lines[0]).toMatch(/^ligne 00000 /)
    expect(lines[lines.length - 1]).toBe('ERREUR FINALE: aucune roue compatible')
    expect(res.stderr).toMatch(/… \[\d+ octets omis\] …/)
    // Borné : plafond + la ligne de séparation.
    expect(Buffer.byteLength(res.stderr)).toBeLessThanOrEqual(max + 64)
    // La fin est contiguë : la dernière ligne numérotée précède l'erreur.
    expect(lines[lines.length - 2]).toMatch(/^ligne 02999 /)
  })

  it('sous le plafond, stderr est rendu tel quel (aucune marque)', async () => {
    const res = await runCli(NODE, ['-e', SCRIPT], [], opts({ maxStderrBytes: 1024 * 1024 }))
    const lines = res.stderr.split('\n').filter((l) => l !== '')
    expect(lines).toHaveLength(3001)
    expect(res.stderr).not.toContain('octets omis')
  })

  it('le relais ligne par ligne voit toujours tout le flux', async () => {
    let count = 0
    await runCli(NODE, ['-e', SCRIPT], [], opts({ maxStderrBytes: 4096, onStderrLine: () => count++ }))
    expect(count).toBe(3001)
  })
})

describe('runCli — annulation : les descendants meurent aussi', () => {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  it('un petit-enfant (sous-processus de pip, d’un outil) ne survit pas', async () => {
    // L'enfant lance un petit-enfant qui dort, publie son PID, puis dort lui aussi.
    const script =
      "const {spawn}=require('node:child_process');" +
      "const g=spawn(process.execPath,['-e','setInterval(()=>undefined,1000)'],{stdio:'ignore'});" +
      "process.stdout.write('pid '+g.pid+'\\n');setInterval(()=>undefined,1000)"
    const controller = new AbortController()
    let grandchild = 0
    const pending = runCli(
      NODE,
      ['-e', script],
      [],
      opts({
        signal: controller.signal,
        onStdoutLine: (line) => {
          const m = /^pid (\d+)$/.exec(line.trim())
          if (m) {
            grandchild = Number(m[1])
            setTimeout(() => controller.abort(), 100)
          }
        }
      })
    )
    try {
      const res = await pending
      expect(res.cancelled).toBe(true)
      expect(grandchild).toBeGreaterThan(0)
      const deadline = Date.now() + 5000
      while (alive(grandchild) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
      expect(alive(grandchild)).toBe(false)
    } finally {
      if (grandchild > 0 && alive(grandchild)) {
        try {
          process.kill(grandchild, 'SIGKILL')
        } catch {
          // déjà terminé
        }
      }
    }
  }, 20_000)
})

describe('interpréteurs versionnés et plage acceptée', () => {
  const fake = (version: string): PythonCandidate => ({ exe: NODE, args: [FIXTURE, 'python', version] })
  /** Sonde factice : la « version » est le dernier argument du candidat ; '' = absent. */
  const probeOf =
    (calls: string[] = []) =>
    async (c: PythonCandidate): Promise<{ version: string; major: number; minor: number } | null> => {
      calls.push([c.exe, ...c.args].join(' '))
      return parsePythonVersion(c.args[c.args.length - 1] ?? '')
    }

  it('py -3.X (Windows) et python3.X pour chaque mineur de [min, max), du plus récent au plus ancien', () => {
    const win = versionedPythonCandidates([3, 11], [3, 15], 'win32').map((c) => [c.exe, ...c.args].join(' '))
    expect(win).toEqual([
      'py -3.14',
      'python3.14',
      'py -3.13',
      'python3.13',
      'py -3.12',
      'python3.12',
      'py -3.11',
      'python3.11'
    ])
    const linux = versionedPythonCandidates([3, 14], [3, 15], 'linux').map((c) => [c.exe, ...c.args].join(' '))
    expect(linux).toEqual(['python3.14'])
    // Sans borne haute : jusqu'au dernier mineur connu, jamais en dessous du minimum.
    const open = versionedPythonCandidates([3, 11], null, 'linux').map((c) => c.exe)
    expect(open[open.length - 1]).toBe('python3.11')
    expect(open).toContain('python3.15')
    expect(open).not.toContain('python3.10')
    // Plage vide ou hors Python 3 : rien.
    expect(versionedPythonCandidates([3, 15], [3, 15], 'linux')).toEqual([])
    expect(versionedPythonCandidates([4, 0], null, 'linux')).toEqual([])
  })

  it('nomme la plage', () => {
    expect(formatPythonRange([3, 11], [3, 15])).toBe('3.11 – 3.14')
    expect(formatPythonRange([3, 14], [3, 15])).toBe('3.14')
    expect(formatPythonRange([3, 11], null)).toBe('≥ 3.11')
    expect(formatPythonRange([3, 11], [4, 0])).toBe('≥ 3.11, < 4.0')
    // Affichée telle quelle en français, anglais et polonais : aucun mot, aucune lettre.
    for (const text of [formatPythonRange([3, 11], [3, 15]), formatPythonRange([3, 11], null), formatPythonRange([3, 11], [4, 0])]) {
      expect(text).not.toMatch(/\p{L}/u)
    }
  })

  it('Python par défaut trop récent mais 3.14 installé à côté → 3.14 retenu', async () => {
    const calls: string[] = []
    const res = await findPythonInRange(
      [fake('3.15.0'), { exe: 'absent', args: [''] }, fake('3.14.2')],
      { min: [3, 11], maxExclusive: [3, 15] },
      probeOf(calls)
    )
    expect(res).toEqual({ ok: true, exe: NODE, args: [FIXTURE, 'python', '3.14.2'], version: '3.14.2' })
    expect(calls).toHaveLength(3)
  })

  it('« python-too-new » (et non « too-old ») si le seul Python est au-dessus de la plage', async () => {
    const res = await findPythonInRange([fake('3.15.1')], { min: [3, 11], maxExclusive: [3, 15] }, probeOf())
    expect(res).toEqual({ ok: false, problem: 'python-too-new', version: '3.15.1', range: '3.11 – 3.14' })
  })

  it('« python-too-old » en dessous de la plage, « python-missing » si rien ne répond', async () => {
    const range = { min: [3, 14], maxExclusive: [3, 15] } as const
    expect(await findPythonInRange([fake('3.13.4')], range, probeOf())).toEqual({
      ok: false,
      problem: 'python-too-old',
      version: '3.13.4',
      range: '3.14'
    })
    expect(await findPythonInRange([{ exe: 'absent', args: [''] }], range, probeOf())).toEqual({
      ok: false,
      problem: 'python-missing',
      version: null,
      range: '3.14'
    })
  })

  it('le motif décrit le premier interpréteur qui répond ; aucun candidat n’est sondé deux fois', async () => {
    const calls: string[] = []
    const res = await findPythonInRange(
      [fake('3.16.0'), fake('3.16.0'), fake('3.9.1')],
      { min: [3, 11], maxExclusive: [3, 15] },
      probeOf(calls)
    )
    expect(res).toMatchObject({ ok: false, problem: 'python-too-new', version: '3.16.0' })
    expect(calls).toHaveLength(2)
  })

  it('s’arrête dès que le signal est annulé', async () => {
    const controller = new AbortController()
    controller.abort()
    const calls: string[] = []
    const res = await findPythonInRange(
      [fake('3.12.0')],
      { min: [3, 11], maxExclusive: null },
      probeOf(calls),
      controller.signal
    )
    expect(res.ok).toBe(false)
    expect(calls).toEqual([])
  })

  it('bout en bout avec le faux interpréteur : sonde réelle par runCli', async () => {
    const probe = async (c: PythonCandidate): Promise<{ version: string; major: number; minor: number } | null> => {
      const r = await runCli(c.exe, c.args, ['-c', 'import sys;print(sys.version)'], opts())
      return r.code === 0 ? parsePythonVersion(r.stdout) : null
    }
    const res = await findPythonInRange(
      [{ exe: join(__dirname, 'absent-python-xyz'), args: [] }, fake('3.15.0'), fake('3.13.7')],
      { min: [3, 11], maxExclusive: [3, 15] },
      probe
    )
    expect(res).toMatchObject({ ok: true, version: '3.13.7' })
  })
})

describe('environnement du moteur : venv, pip, verrou', () => {
  it('venv : --clear seulement sur demande, interpréteur isolé (-I)', () => {
    expect(buildVenvArgv('/u/python-env', false)).toEqual(['-I', '-m', 'venv', '/u/python-env'])
    expect(buildVenvArgv('/u/python-env', true)).toEqual(['-I', '-m', 'venv', '--clear', '/u/python-env'])
  })

  it('pip : empreintes exigées, roues seulement, aucune dépendance hors verrou, mode isolé', () => {
    const argv = buildEnginePipArgv('/tmp/x/requirements.lock.txt')
    expect(argv.slice(0, 4)).toEqual(['-I', '-m', 'pip', 'install'])
    for (const flag of [
      '--isolated',
      '--require-hashes',
      '--no-deps',
      '--only-binary=:all:',
      '--no-input',
      '--no-cache-dir'
    ]) {
      expect(argv).toContain(flag)
    }
    expect(argv.slice(-2)).toEqual(['-r', '/tmp/x/requirements.lock.txt'])
  })

  it('reconnaît un échec d’environnement (interpréteur ou dépendance disparus)', () => {
    const base = { spawnError: null, code: 1, stderr: '' }
    expect(isPythonEnvFailure({ ...base, code: null, spawnError: 'spawn python ENOENT' })).toBe(true)
    expect(isPythonEnvFailure({ ...base, stderr: "ModuleNotFoundError: No module named 'pydantic_core'" })).toBe(true)
    expect(isPythonEnvFailure({ ...base, stderr: 'ImportError: DLL load failed while importing _pydantic_core' })).toBe(
      true
    )
    expect(isPythonEnvFailure({ ...base, code: 103, stderr: "No Python at 'C:\\Py313\\python.exe'" })).toBe(true)
    expect(
      isPythonEnvFailure({ ...base, code: 103, stderr: "did not find executable at 'C:\\Py313\\python.exe'" })
    ).toBe(true)
    // Échec ordinaire de la commande, ou succès bavard : pas un problème d'environnement.
    expect(isPythonEnvFailure({ ...base, code: 2, stderr: 'usage: cosint lookup …' })).toBe(false)
    expect(isPythonEnvFailure({ ...base, code: 0, stderr: 'ImportError ignorée par un module' })).toBe(false)
  })

  const LOCK = join(__dirname, '..', 'cosint', 'requirements.lock.txt')
  const REQUIREMENTS = join(__dirname, '..', 'cosint', 'requirements.txt')

  it('le verrou livré est bien formé : nom==version + sha256, aucune option pip', () => {
    const check = checkLockText(readFileSync(LOCK, 'utf8'))
    expect(check.ok).toBe(true)
  })

  it('le verrou couvre chaque dépendance de requirements.txt et ses dépendances compilées', () => {
    const text = readFileSync(LOCK, 'utf8')
    const locked = new Set(
      text
        .split(/\r?\n/)
        .map((l) => /^([A-Za-z0-9._-]+)==/.exec(l.trim())?.[1]?.toLowerCase().replace(/[._]+/g, '-') ?? '')
        .filter((n) => n !== '')
    )
    const direct = readFileSync(REQUIREMENTS, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter((l) => l !== '')
      .map((l) => /^[A-Za-z0-9._-]+/.exec(l)?.[0].toLowerCase().replace(/[._]+/g, '-') ?? '')
    expect(direct.length).toBeGreaterThanOrEqual(5)
    for (const name of direct) expect(locked.has(name), name).toBe(true)
    // Transitives indispensables à l'import (pydantic → pydantic-core, [email] → email-validator).
    for (const name of ['pydantic-core', 'email-validator', 'httpcore', 'soupsieve']) {
      expect(locked.has(name), name).toBe(true)
    }
  })
})

// Intégration réelle (facultative) : exécutée seulement si un Python capable de
// lancer `python -m cli.cosint --version` est présent dans le dépôt.
const COSINT_DIR = join(__dirname, '..', 'cosint')
const realPythonWorks = ((): boolean => {
  if (!existsSync(join(COSINT_DIR, 'cli', 'cosint.py'))) return false
  try {
    const r = spawnSync('python', ['-m', 'cli.cosint', '--version'], {
      cwd: COSINT_DIR,
      env: minimalEnv(process.env, { PYTHONPATH: COSINT_DIR }),
      timeout: 30_000,
      windowsHide: true,
      shell: false
    })
    return r.status === 0
  } catch {
    return false
  }
})()

describe('intégration Python réelle', () => {
  it.skipIf(!realPythonWorks)('python -m cli.cosint --version répond par une version', async () => {
    const res = await runCli('python', [], ['-m', 'cli.cosint', '--version'], {
      cwd: COSINT_DIR,
      env: minimalEnv(process.env, { PYTHONPATH: COSINT_DIR }),
      timeoutMs: 30_000,
      maxStdoutBytes: 64 * 1024
    })
    expect(res.code).toBe(0)
    expect(`${res.stdout}${res.stderr}`).toMatch(/\d+\.\d+\.\d+/)
  })
})
