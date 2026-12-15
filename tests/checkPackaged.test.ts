/**
 * Contrôle du paquet construit (I2) — scripts/check-packaged.mjs.
 *
 * Le script est lancé comme un PROCESSUS, comme en CI (un test TypeScript ne peut pas importer
 * un .mjs : le typecheck n'a pas allowJs). Chaque test construit un faux dépôt et un faux
 * dossier resources/ conformes dans un répertoire temporaire, puis y introduit un défaut.
 * Aucun réseau, aucun paquet réel.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')
const SCRIPT = join(ROOT, 'scripts', 'check-packaged.mjs')
const LICENCES = ['LICENSE', 'THIRD_PARTY.md', 'LICENSE-IBM-Plex.txt', 'licenses-npm.txt']
const INDEX = 'cosint/market/index.json'

/** Fichiers annoncés par le faux index, dans le module du Market « demo_module ». */
const MARKET_FILES: Record<string, string> = {
  'manifest.yaml': 'name: demo_module\n',
  'module.py': 'def run():\n    return []\n',
  'data/ranges/a.csv': 'debut,fin\n1,2\n3,4\n'
}

let work = ''
let repo = ''
let res = ''

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cosint-check-'))
  repo = join(work, 'repo')
  res = join(work, 'res')
  makeTree()
})
afterEach(() => {
  rmSync(work, { recursive: true, force: true })
})

function put(root: string, rel: string, content = 'x\n'): void {
  const file = join(root, rel)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

const entryFor = (path: string, content: string): { path: string; sha256: string; size: number } => ({
  path,
  sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
  size: Buffer.byteLength(content, 'utf8')
})

/** Index conforme, avec les champs en plus de l'index réel (author, bytes, digest, notice…). */
function goodIndex(): Record<string, unknown> {
  const files = Object.entries(MARKET_FILES).map(([path, content]) => entryFor(path, content))
  return {
    schema: 1,
    modules: [{ slug: 'demo_module', author: 'COSINT', bytes: 1, digest: 'abc', version: '1.0.0', files }],
    included: [{ slug: 'inclus_un', author: 'COSINT', notice: null, dataLicense: null, version: '1.0.0' }]
  }
}

const writeIndex = (index: unknown): void => put(res, INDEX, JSON.stringify(index))

/** Code du moteur et module livré : au dépôt ET dans le paquet. */
const ENGINE_SOURCES = [
  'cosint/cli/cosint.py',
  'cosint/cli/templates/module_scaffold/module.py.tmpl',
  'cosint/core/__init__.py',
  'cosint/core/environment.py',
  'cosint/modules/inclus_un/LEGAL.md',
  'cosint/modules/inclus_un/data/liste.csv',
  'cosint/modules/inclus_un/manifest.yaml',
  'cosint/modules/inclus_un/module.py'
]

/** Au dépôt seulement : le filtre d'electron-builder les écarte, le paquet ne les attend pas. */
const REPO_ONLY = [
  'cosint/core/__pycache__/environment.pyc',
  'cosint/core/.gitignore',
  'cosint/core/debug.log',
  'cosint/modules/inclus_un/.github/workflows/ci.yml',
  'cosint/modules/inclus_un/CHANGELOG.md',
  'cosint/modules/inclus_un/fixtures/hit.json',
  'cosint/modules/inclus_un/tests/test_module.py'
]

/** Faux dépôt (deux verrous d'add-ons, le moteur) et faux resources/ conformes. */
function makeTree(): void {
  for (const name of ['outil_a.txt', 'outil_b.txt']) {
    put(repo, `addons/locks/${name}`)
    put(res, `addons/locks/${name}`)
  }
  put(repo, 'addons/locks/README.md')
  for (const rel of ENGINE_SOURCES) {
    put(repo, rel)
    put(res, rel)
  }
  for (const rel of REPO_ONLY) put(repo, rel)
  put(res, 'cosint/requirements.lock.txt', `paquet==1.0 \\\n    --hash=sha256:${'a'.repeat(64)}\n`)
  for (const [path, content] of Object.entries(MARKET_FILES)) put(res, `cosint/market/demo_module/${path}`, content)
  writeIndex(goodIndex())
  for (const name of LICENCES) put(res, name)
  // Légitimes malgré leur nom : ils ne doivent rien déclencher.
  put(res, 'cosint/modules/inclus_un/data/fixtures.json')
  put(res, 'cosint/modules/inclus_un/data/tests.csv')
  put(res, 'cosint/modules/inclus_un/.github/workflows/module-ci.yml')
  put(res, 'cosint/core/build/outil.py')
  put(res, 'cosint/core/dist/outil.py')
}

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
  /** Lignes « ÉCART : … » de la sortie d'erreur, telles quelles. */
  gaps: string[]
}

function runArgs(args: string[], env: Record<string, string> = {}): RunResult {
  // GITHUB_ACTIONS neutralisé : le résultat ne doit pas dépendre de l'endroit où tourne vitest.
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', ...env }
  })
  const gaps = result.stderr.split('\n').filter((line) => line.includes('ÉCART : '))
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, gaps }
}

const run = (env: Record<string, string> = {}): RunResult => runArgs([res, '--repo', repo], env)

/** Échec attendu, avec exactement ces écarts (« chemin — raison »), dans n'importe quel ordre. */
function expectGaps(result: RunResult, ...expected: string[]): void {
  expect(result.status, result.stderr).toBe(1)
  expect([...result.gaps].sort()).toEqual(expected.map((gap) => `ÉCART : ${gap}`).sort())
  expect(result.stdout).not.toContain('OK')
}

describe('check-packaged : paquet conforme', () => {
  it('code 0, « OK » et les nombres vérifiés ; rien sur la sortie d’erreur', () => {
    const r = run()
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('check-packaged : OK')
    expect(r.stdout).toContain('3 fichiers du Market')
    expect(r.stdout).toContain('1 modules du Market')
    expect(r.stdout).toContain('1 modules livrés')
    expect(r.stdout).toContain(`${ENGINE_SOURCES.length} fichiers du moteur et des modules livrés`)
    expect(r.stdout).toContain("2 verrous d'add-ons")
    expect(r.stdout).toContain('4 licences')
  })

  it('sans --repo, les verrous et le code attendus viennent du dépôt qui contient le script', () => {
    const real = readdirSync(join(ROOT, 'addons', 'locks')).filter((name) => name.endsWith('.txt'))
    expect(real.length).toBeGreaterThan(0)
    const r = runArgs([res])
    expect(r.status).toBe(1)
    for (const name of real) expect(r.gaps).toContain(`ÉCART : addons/locks/${name} — manquant`)
    expect(r.gaps.some((gap) => gap.startsWith('ÉCART : cosint/core/'))).toBe(true)
  })

  it('ne modifie rien dans le dossier contrôlé', () => {
    const snapshot = (): string[] =>
      (readdirSync(work, { recursive: true }) as string[]).map((rel) => String(rel)).sort()
    const before = snapshot()
    const index = readFileSync(join(res, INDEX), 'utf8')
    expect(run().status).toBe(0)
    expect(snapshot()).toEqual(before)
    expect(readFileSync(join(res, INDEX), 'utf8')).toBe(index)
  })
})

describe('check-packaged : ce qui est exigé', () => {
  it.each([
    'cosint/cli/cosint.py',
    'cosint/requirements.lock.txt',
    INDEX,
    'cosint/market/demo_module/data/ranges/a.csv',
    'cosint/modules/inclus_un/module.py',
    'cosint/modules/inclus_un/manifest.yaml',
    'addons/locks/outil_b.txt',
    ...LICENCES
  ])('%s manquant : code 1, et le chemin est nommé', (rel) => {
    rmSync(join(res, rel))
    expectGaps(run(), `${rel} — manquant`)
  })

  it.each(['cosint/cli/cosint.py', 'cosint/requirements.lock.txt', 'addons/locks/outil_a.txt', ...LICENCES])(
    '%s vide : code 1',
    (rel) => {
      writeFileSync(join(res, rel), '')
      expectGaps(run(), `${rel} — vide`)
    }
  )

  it('un dossier à la place d’une licence : code 1', () => {
    rmSync(join(res, 'LICENSE'))
    mkdirSync(join(res, 'LICENSE'))
    expectGaps(run(), 'LICENSE — pas un fichier')
  })

  it('verrou du moteur sans empreinte : code 1', () => {
    put(res, 'cosint/requirements.lock.txt', 'paquet==1.0\n')
    expectGaps(run(), 'cosint/requirements.lock.txt — aucune empreinte « --hash=sha256: »')
  })

  it('un caractère changé, même longueur : « empreinte »', () => {
    put(res, 'cosint/market/demo_module/module.py', MARKET_FILES['module.py'].replace('run', 'ran'))
    expectGaps(run(), 'cosint/market/demo_module/module.py — empreinte')
  })

  it('un octet ajouté : « taille »', () => {
    appendFileSync(join(res, 'cosint/market/demo_module/module.py'), ' ')
    expectGaps(run(), 'cosint/market/demo_module/module.py — taille')
  })

  it('fins de ligne passées en CRLF (runner Windows mal réglé) : code 1', () => {
    put(res, 'cosint/market/demo_module/data/ranges/a.csv', MARKET_FILES['data/ranges/a.csv'].replaceAll('\n', '\r\n'))
    expectGaps(run(), 'cosint/market/demo_module/data/ranges/a.csv — taille')
  })

  it.each([
    'cosint/core/__init__.py',
    'cosint/cli/templates/module_scaffold/module.py.tmpl',
    'cosint/modules/inclus_un/data/liste.csv',
    'cosint/modules/inclus_un/LEGAL.md'
  ])('%s, présent au dépôt mais perdu dans le paquet : « manquant »', (rel) => {
    rmSync(join(res, rel))
    expectGaps(run(), `${rel} — manquant`)
  })

  it('cosint/core/ absent en entier (exclusion trop large du filtre) : code 1', () => {
    rmSync(join(res, 'cosint', 'core'), { recursive: true })
    expectGaps(run(), 'cosint/core/__init__.py — manquant', 'cosint/core/environment.py — manquant')
  })

  it('dépôt sans cosint/core : jamais un contrôle vide', () => {
    rmSync(join(repo, 'cosint', 'core'), { recursive: true })
    const r = run()
    expect(r.status).toBe(1)
    expect(r.gaps).toHaveLength(1)
    expect(r.gaps[0]).toContain('ÉCART : cosint/core — liste attendue inconnue')
  })

  // Sans index lisible, la liste des modules livrés est inconnue : seuls cli/ et core/ sont attendus.
  const CODE = ENGINE_SOURCES.filter((rel) => !rel.startsWith('cosint/modules/'))

  it('dossier cosint/ absent : des écarts, jamais une exception', () => {
    rmSync(join(res, 'cosint'), { recursive: true })
    expectGaps(
      run(),
      ...CODE.map((rel) => `${rel} — manquant`),
      'cosint/requirements.lock.txt — manquant',
      `${INDEX} — manquant`
    )
  })

  it('un paquet d’avant la 2.0 (app.asar, app-update.yml, elevate.exe) : tout ce qui manque est listé', () => {
    rmSync(res, { recursive: true })
    for (const name of ['app.asar', 'app-update.yml', 'elevate.exe']) put(res, name)
    expectGaps(
      run(),
      ...CODE.map((rel) => `${rel} — manquant`),
      'cosint/requirements.lock.txt — manquant',
      `${INDEX} — manquant`,
      'addons/locks/outil_a.txt — manquant',
      'addons/locks/outil_b.txt — manquant',
      ...LICENCES.map((name) => `${name} — manquant`)
    )
  })

  it.each([
    ['dossier absent', false],
    ['aucun .txt', true]
  ])('dépôt sans liste de verrous (%s) : code 1, jamais un contrôle vide', (_label, keepFolder) => {
    rmSync(join(repo, 'addons', 'locks'), { recursive: true })
    if (keepFolder) put(repo, 'addons/locks/README.md')
    const r = run()
    expect(r.status).toBe(1)
    expect(r.gaps).toHaveLength(1)
    expect(r.gaps[0]).toContain('ÉCART : addons/locks — liste attendue inconnue')
  })
})

describe('check-packaged : index du Market', () => {
  it.each([
    ['JSON cassé', '{ "schema": 1, ', 'JSON invalide'],
    ['schema 2', JSON.stringify({ ...goodIndex(), schema: 2 }), 'schema différent de 1'],
    ['modules vide', JSON.stringify({ ...goodIndex(), modules: [] }), 'liste « modules » absente ou vide'],
    ['included vide', JSON.stringify({ ...goodIndex(), included: [] }), 'liste « included » absente ou vide']
  ])('%s : code 1', (_label, text, reason) => {
    put(res, INDEX, text)
    expectGaps(run(), `${INDEX} — ${reason}`)
  })

  it('« null » à la place de l’objet : des écarts, pas une exception', () => {
    put(res, INDEX, 'null')
    expectGaps(
      run(),
      `${INDEX} — schema différent de 1`,
      `${INDEX} — liste « modules » absente ou vide`,
      `${INDEX} — liste « included » absente ou vide`
    )
  })

  it('module sans aucun fichier annoncé : code 1', () => {
    writeIndex({ ...goodIndex(), modules: [{ slug: 'demo_module', files: [] }] })
    expectGaps(run(), "cosint/market/demo_module — aucun fichier annoncé par l'index")
  })

  it.each(['modules', 'included'])('slug qui sortirait du dossier, dans « %s » : refusé', (list) => {
    const index = goodIndex()
    ;(index[list] as Array<Record<string, unknown>>)[0].slug = '../cli'
    writeIndex(index)
    expectGaps(run(), `${INDEX} — slug refusé dans « ${list} » : "../cli"`)
  })

  it('chemin qui sort du module, même si le fichier visé existe avec la bonne empreinte : « chemin refusé »', () => {
    const content = 'dehors\n'
    put(res, 'cosint/dehors.txt', content)
    writeIndex({ ...goodIndex(), modules: [{ slug: 'demo_module', files: [entryFor('../../dehors.txt', content)] }] })
    expectGaps(run(), 'cosint/market/demo_module/../../dehors.txt — chemin refusé')
  })

  it.each(['/module.py', 'data\\ranges\\a.csv', 'data//ranges/a.csv', './module.py', 'data/', 'C:/module.py', ''])(
    'chemin « %s » : « chemin refusé »',
    (path) => {
      writeIndex({ ...goodIndex(), modules: [{ slug: 'demo_module', files: [entryFor(path, 'x')] }] })
      expectGaps(run(), `cosint/market/demo_module/${path} — chemin refusé`)
    }
  )
})

describe('check-packaged : ce qui est refusé', () => {
  // [fichier créé dans resources/, chemin que l'écart doit nommer, nature]
  it.each([
    ['cosint/modules/inclus_un/tests/test_x.py', 'cosint/modules/inclus_un/tests', 'dossier'],
    ['cosint/modules/inclus_un/fixtures/hit.json', 'cosint/modules/inclus_un/fixtures', 'dossier'],
    ['cosint/market/demo_module/fixtures/x.json', 'cosint/market/demo_module/fixtures', 'dossier'],
    ['cosint/tests/test_core.py', 'cosint/tests', 'dossier'],
    ['cosint/core/__pycache__/x.pyc', 'cosint/core/__pycache__', 'dossier'],
    ['cosint/.venv/pyvenv.cfg', 'cosint/.venv', 'dossier'],
    ['cosint/venv/pyvenv.cfg', 'cosint/venv', 'dossier'],
    ['cosint/.pytest_cache/v/lastfailed', 'cosint/.pytest_cache', 'dossier'],
    ['cosint/.mypy_cache/x.json', 'cosint/.mypy_cache', 'dossier'],
    ['cosint/core/.ruff_cache/x', 'cosint/core/.ruff_cache', 'dossier'],
    ['cosint/.cache/http/x', 'cosint/.cache', 'dossier'],
    ['cosint/.tox/py/x', 'cosint/.tox', 'dossier'],
    ['cosint/cosint.egg-info/PKG-INFO', 'cosint/cosint.egg-info', 'dossier'],
    ['cosint/build/lib/x.py', 'cosint/build', 'dossier'],
    ['cosint/dist/cosint.whl', 'cosint/dist', 'dossier'],
    ['addons/locks/__pycache__/x', 'addons/locks/__pycache__', 'dossier'],
    ['cosint/.env/pyvenv.cfg', 'cosint/.env', 'dossier'],
    ['cosint/config.yaml', 'cosint/config.yaml', 'fichier'],
    ['cosint/core/Config.YAML', 'cosint/core/Config.YAML', 'fichier'],
    // Nom de dossier en majuscules, et interdit caché dans un dossier caché permis.
    ['cosint/modules/inclus_un/Fixtures/x.json', 'cosint/modules/inclus_un/Fixtures', 'dossier'],
    ['cosint/modules/inclus_un/.github/config.yaml', 'cosint/modules/inclus_un/.github/config.yaml', 'fichier'],
    ['cosint/modules/inclus_un/.env', 'cosint/modules/inclus_un/.env', 'fichier'],
    ['cosint/.env.local', 'cosint/.env.local', 'fichier'],
    ['cosint/core/x.pyc', 'cosint/core/x.pyc', 'fichier'],
    ['cosint/core/x.pyo', 'cosint/core/x.pyo', 'fichier'],
    ['cosint/modules/inclus_un/server.log', 'cosint/modules/inclus_un/server.log', 'fichier'],
    ['cosint/.coverage', 'cosint/.coverage', 'fichier'],
    ['cosint/.coverage.poste.123', 'cosint/.coverage.poste.123', 'fichier'],
    ['cosint/core/last_blocked_2.html', 'cosint/core/last_blocked_2.html', 'fichier'],
    ['cosint/last_blocked.html', 'cosint/last_blocked.html', 'fichier'],
    ['cosint/last_login.html', 'cosint/last_login.html', 'fichier'],
    ['cosint/page_auth.html', 'cosint/page_auth.html', 'fichier'],
    ['cosint/.workflow_result.json', 'cosint/.workflow_result.json', 'fichier'],
    ['cosint/.wf_journal.jsonl', 'cosint/.wf_journal.jsonl', 'fichier'],
    ['cosint/.wmn_hosts.yaml', 'cosint/.wmn_hosts.yaml', 'fichier'],
    ['addons/config.yaml', 'addons/config.yaml', 'fichier']
  ])('%s : code 1', (created, named, kind) => {
    put(res, created)
    expectGaps(run(), `${named} — ${kind} interdit dans le paquet`)
  })

  it('un dossier interdit est signalé une fois, sans descendre dedans', () => {
    for (const name of ['a.json', 'b.json', 'sub/config.yaml', 'sub/tests/c.py']) {
      put(res, `cosint/modules/inclus_un/fixtures/${name}`)
    }
    expectGaps(run(), 'cosint/modules/inclus_un/fixtures — dossier interdit dans le paquet')
  })

  it('tout lien est refusé, sans être suivi', () => {
    // Jonction sous Windows (aucun droit particulier), lien symbolique ailleurs.
    const outside = join(work, 'dehors')
    put(outside, 'config.yaml')
    symlinkSync(outside, join(res, 'cosint', 'core', 'raccourci'), 'junction')
    symlinkSync(outside, join(res, 'cosint', 'core', '.venv'), 'junction')
    expectGaps(
      run(),
      'cosint/core/.venv — lien interdit dans le paquet',
      'cosint/core/raccourci — lien interdit dans le paquet'
    )
  })

  it('resources/addons qui est lui-même un lien : refusé', () => {
    const outside = join(work, 'ailleurs')
    for (const name of ['outil_a.txt', 'outil_b.txt']) put(outside, `locks/${name}`)
    rmSync(join(res, 'addons'), { recursive: true })
    symlinkSync(outside, join(res, 'addons'), 'junction')
    expectGaps(run(), 'addons — lien interdit dans le paquet')
  })

  it('plusieurs écarts : ils sont tous listés, sans arrêt au premier', () => {
    rmSync(join(res, 'LICENSE'))
    put(res, 'cosint/config.yaml')
    appendFileSync(join(res, 'cosint/market/demo_module/module.py'), ' ')
    const r = run()
    expectGaps(
      r,
      'LICENSE — manquant',
      'cosint/config.yaml — fichier interdit dans le paquet',
      'cosint/market/demo_module/module.py — taille'
    )
    expect(r.stderr).toContain('3 écart(s)')
    expect(r.stderr).not.toContain('::error::')
  })

  it('dans GitHub Actions, chaque écart est une annotation « ::error:: »', () => {
    rmSync(join(res, 'LICENSE'))
    put(res, 'cosint/config.yaml')
    const r = run({ GITHUB_ACTIONS: 'true' })
    expect(r.status).toBe(1)
    expect(r.gaps).toHaveLength(2)
    for (const line of r.gaps) expect(line.startsWith('::error::ÉCART : '), line).toBe(true)
  })
})

describe('check-packaged : erreurs d’usage (code 2)', () => {
  it.each([
    ['sans argument', (): string[] => []],
    ['dossier introuvable', (): string[] => [join(work, 'nulle-part')]],
    ['fichier à la place du dossier', (): string[] => [join(res, 'LICENSE')]],
    ['--repo sans valeur', (): string[] => [res, '--repo']],
    ['option inconnue', (): string[] => [res, '--depot', repo]],
    ['deux dossiers', (): string[] => [res, res]]
  ])('%s', (_label, args) => {
    const r = runArgs(args())
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('usage : node scripts/check-packaged.mjs')
    expect(r.gaps).toEqual([])
    expect(r.stdout).toBe('')
  })
})
