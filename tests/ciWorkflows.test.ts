// Garde-fous sur le TEXTE des workflows GitHub (T-0006, lot L2). Ils ne tournent pas sur un
// poste : sans ce fichier, un contrôle retiré, déplacé ou rendu inoffensif ne se verrait qu'au
// moment d'une publication.
//
// Lecture LIGNE PAR LIGNE, comme tests/packagingConfig.test.ts : js-yaml n'est pas une
// dépendance déclarée du dépôt. Le format attendu est celui des deux fichiers : jobs à
// 2 espaces, étapes ouvertes par « - » à 6 espaces, clés d'une étape à 8 espaces.
//
// Ce qui est verrouillé ici :
//  - release.yml vérifie le moteur autant que ci.yml : index du Market, lint de modules/ et de
//    market/, dépendances du verrou installées avant pytest (I1) ;
//  - le paquet construit est contrôlé puis lancé avant l'envoi des fichiers, et un échec empêche
//    le brouillon de release (I2) ;
//  - les tests et les contrôles hors ligne des scripts de mainteneur tournent (I3) ;
//  - la recherche réseau réelle ne part que sur un lancement à la main (D25, I25) ;
//  - aucune commande ne publie ni ne lance un outil de mainteneur qui contacte de vrais sites.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')
const WORKFLOWS = ['ci.yml', 'release.yml'] as const
/** Le job qui construit et empaquette l'application, dans chaque workflow. */
const BUILD_JOBS = [
  ['ci.yml', 'verify'],
  ['release.yml', 'build']
] as const

/**
 * Lignes d'un workflow SANS les lignes de commentaire : un mot cité dans un commentaire ne
 * compte ni pour ni contre. Fins de ligne CRLF acceptées (extraction sous Windows).
 */
const codeLines = (file: string): string[] =>
  readFileSync(join(ROOT, '.github', 'workflows', file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))

/** Texte d'un job : de « `  <nom>:` » jusqu'au job suivant. */
const job = (file: string, name: string): string => {
  const lines = codeLines(file)
  const start = lines.indexOf(`  ${name}:`)
  expect(start, `${file} : job « ${name} » introuvable`).toBeGreaterThanOrEqual(0)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^ {0,2}\S/.test(line))
  return rest.slice(0, end === -1 ? rest.length : end).join('\n')
}

/** Étapes d'un job, dans l'ordre, chacune avec son « - » d'ouverture. */
const steps = (jobText: string): string[] =>
  jobText
    .split(/^(?= {6}- )/m)
    .filter((part) => part.startsWith('      - '))
    .map((part) => part.trimEnd())

/** La seule étape du job qui contient `marker`. */
const onlyStep = (jobText: string, marker: string): string => {
  const found = steps(jobText).filter((step) => step.includes(marker))
  expect(found, `une seule étape attendue avec « ${marker} »`).toHaveLength(1)
  return found[0]
}

/** Lignes ramenées à leur commande : sans « - », « run: » ni guillemets simples autour. */
const commands = (text: string): string[] =>
  text.split('\n').map((line) =>
    line
      .trim()
      .replace(/^- /, '')
      .replace(/^run: /, '')
      .replace(/^'(.*)'$/, '$1')
  )

const LOCK_INSTALL =
  'python -m pip install --require-hashes --no-deps --only-binary=:all: -r requirements.lock.txt'
const SCRIPT_TESTS =
  'python -m pytest ../scripts/username-sites/test_scripts.py ../scripts/ip-ranges/test_refresh.py -q -p no:cacheprovider'
const SCRIPT_CHECKS = [
  'python ../scripts/username-sites/build_scope.py --check',
  'python ../scripts/ip-ranges/refresh.py --check',
  'python ../scripts/phone-data/refresh.py --check'
]

describe('workflows — le moteur Python (I1, I3)', () => {
  it.each(WORKFLOWS)('%s : index du Market à jour, lint de modules/ et de market/', (file) => {
    const lines = commands(job(file, 'python'))
    expect(lines).toContain('python -m cli.cosint market index --check')
    expect(lines).toContain('for dir in modules/*/ market/*/; do')
  })

  it('release.yml vérifie le moteur avec les mêmes étapes que ci.yml', () => {
    for (const name of [
      'Index du Market à jour',
      'Lint de tous les modules livrés et du Market',
      'Scripts de mainteneur (tests et contrôles hors ligne)'
    ]) {
      const marker = `- name: ${name}\n`
      expect(onlyStep(job('release.yml', 'python'), marker), name).toBe(
        onlyStep(job('ci.yml', 'python'), marker)
      )
    }
  })

  it.each(WORKFLOWS)('%s : le verrou à empreintes est installé avant pytest', (file) => {
    const python = job(file, 'python')
    // Guillemets obligatoires : « :all: -r » contient « deux-points puis espace ».
    expect(python).toContain(`      - run: '${LOCK_INSTALL}'\n`)
    const lines = commands(python)
    const lock = lines.indexOf(LOCK_INSTALL)
    const project = lines.indexOf('python -m pip install -e ".[dev]"')
    const pytest = lines.indexOf('python -m pytest')
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(project).toBeGreaterThan(lock)
    expect(pytest).toBeGreaterThan(project)
  })

  it('ci.yml : Python 3.11 et 3.14, sous Linux et Windows', () => {
    const python = job('ci.yml', 'python')
    for (const [os, name] of [
      ['ubuntu-latest', 'linux'],
      ['windows-latest', 'windows']
    ]) {
      for (const version of ['3.11', '3.14']) {
        expect(python).toContain(`- { os: ${os}, name: ${name}, python: '${version}' }`)
      }
    }
    expect(python).toContain('python-version: ${{ matrix.python }}')
    // Le cache pip suit aussi le verrou.
    expect(commands(python)).toContain('cosint/requirements.lock.txt')
  })

  it.each(WORKFLOWS)('%s : tests et contrôles hors ligne des scripts de mainteneur', (file) => {
    const python = job(file, 'python')
    // Les chemins « ../scripts/ » supposent que le job travaille dans cosint/.
    expect(python).toContain('working-directory: cosint')
    const lines = commands(python)
    for (const command of [SCRIPT_TESTS, ...SCRIPT_CHECKS]) expect(lines).toContain(command)
  })

  it.each(WORKFLOWS)('%s : chaque script cité par une commande existe', (file) => {
    const cited = codeLines(file).join('\n').match(/scripts\/[\w./-]+\.(?:mjs|py)/g) ?? []
    expect(cited.length).toBeGreaterThan(0)
    for (const path of new Set(cited)) expect(existsSync(join(ROOT, path)), path).toBe(true)
  })
})

describe('workflows — le paquet construit (I2)', () => {
  it.each(BUILD_JOBS)('%s : contrôlé puis lancé après le build, avant l’envoi', (file, name) => {
    const all = steps(job(file, name))
    const position = (marker: string): number => {
      const index = all.findIndex((step) => step.includes(marker))
      expect(index, `étape « ${marker} » absente`).toBeGreaterThanOrEqual(0)
      return index
    }
    const build = position('npm run ${{ matrix.script }} -- --publish never')
    const check = position(
      'run: node scripts/check-packaged.mjs "release/${{ matrix.unpacked }}/resources"'
    )
    const smoke = position('scripts/smoke-packaged.mjs')
    const upload = position('actions/upload-artifact')
    expect(check).toBeGreaterThan(build)
    expect(smoke).toBeGreaterThan(check)
    expect(upload).toBeGreaterThan(smoke)

    for (const step of [all[check], all[smoke]]) {
      // Sous Windows, une étape de ce job sans shell tournerait en PowerShell.
      expect(step).toMatch(/^ {8}shell: bash$/m)
      // Ni sautée sous condition, ni seulement « informative ».
      expect(step).not.toMatch(/^ {8}(if|continue-on-error):/m)
    }
    // La commande exacte : un « || true » ajouté rendrait le contrôle sans effet.
    expect(commands(all[check])).toContain(
      'node scripts/check-packaged.mjs "release/${{ matrix.unpacked }}/resources"'
    )
    // L'envoi ne se force pas (« if: always() ») et le job ne tolère pas l'échec.
    expect(all[upload]).not.toMatch(/^ {8}(if|continue-on-error):/m)
    expect(job(file, name)).not.toMatch(/^ {4}continue-on-error:/m)
  })

  it.each(WORKFLOWS)('%s : aucune étape du moteur n’est facultative', (file) => {
    const python = job(file, 'python')
    expect(python).not.toMatch(/^ {4,8}(- )?(if|continue-on-error):/m)
  })

  it.each(BUILD_JOBS)('%s : le test de démarrage couvre Linux et Windows', (file, name) => {
    const jobText = job(file, name)
    const smoke = commands(onlyStep(jobText, 'scripts/smoke-packaged.mjs'))
    expect(smoke).toContain('if [ "$RUNNER_OS" = "Linux" ]; then')
    expect(smoke).toContain('xvfb-run -a node scripts/smoke-packaged.mjs release/linux-unpacked')
    expect(smoke).toContain('node scripts/smoke-packaged.mjs release/win-unpacked')
    // L'application est testée comme chez un utilisateur : son bac à sable reste actif.
    expect(smoke.join('\n')).not.toContain('--no-sandbox')
    // Le dossier que lit le contrôle du paquet est défini pour chaque système de la matrice.
    expect(jobText).toContain("name: linux, script: 'build:linux', unpacked: linux-unpacked }")
    expect(jobText).toContain("name: windows, script: 'build:win', unpacked: win-unpacked }")
  })

  it('release.yml : un échec du moteur ou du paquet empêche le brouillon', () => {
    const publish = job('release.yml', 'publish')
    expect(publish).toMatch(/^ {4}needs: \[python, build\]$/m)
    expect(publish).not.toMatch(/^ +(- )?if:/m)
  })
})

describe('workflows — réseau et publication', () => {
  const NETWORK_TEST = 'vitest run tests/modulesE2E.test.ts'
  const OFFLINE_FILTER = '-t "liste les modules|hors ligne"'
  const e2eLines = (file: string): string[] =>
    codeLines(file).filter((line) => line.includes(NETWORK_TEST))

  it('ci.yml : la recherche réelle ne part que sur un lancement à la main (D25)', () => {
    const unfiltered = (text: string): boolean =>
      text.split('\n').some((line) => line.includes(NETWORK_TEST) && !line.includes(' -t '))
    const found = steps(job('ci.yml', 'verify')).filter(unfiltered)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/^ {8}if: github\.event_name == 'workflow_dispatch'$/m)
    // Aucune autre commande sans filtre, ni ailleurs dans ci.yml ni dans release.yml.
    expect(e2eLines('ci.yml').filter(unfiltered)).toHaveLength(1)
    expect(e2eLines('release.yml').filter(unfiltered)).toHaveLength(0)
  })

  it.each(WORKFLOWS)('%s : les autres bouts en bout gardent le filtre hors ligne', (file) => {
    const filtered = e2eLines(file).filter((line) => line.includes(' -t '))
    expect(filtered).toHaveLength(1)
    expect(filtered[0]).toContain(OFFLINE_FILTER)
    // COSINT_E2E_PYTHON reste dans ces étapes : posée pour tout le job (env, GITHUB_ENV), elle
    // ferait faire la recherche réelle à `npm test`.
    const text = codeLines(file).join('\n')
    const count = (part: string): number => part.split('COSINT_E2E_PYTHON').length - 1
    const inE2eSteps = steps(text)
      .filter((step) => step.includes(NETWORK_TEST))
      .reduce((total, step) => total + count(step), 0)
    expect(inE2eSteps).toBe(count(text))
    expect(text).not.toContain('GITHUB_ENV')
  })

  it.each(WORKFLOWS)('%s : aucune commande ne publie ni ne contacte de vrais sites', (file) => {
    const text = codeLines(file).join('\n')
    for (const forbidden of [
      '--publish always',
      'npm run release',
      '--download',
      'module probe',
      'validate_live.py'
    ]) {
      expect(text, forbidden).not.toContain(forbidden)
    }
  })
})
