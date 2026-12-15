/**
 * Collecte les licences des paquets npm embarqués dans COSINT (constat I7).
 *
 * Écrit `build/licenses-npm.txt` : pour chaque paquet livré, son nom, sa version, sa licence
 * déclarée, l'adresse de son dépôt et le texte de ses fichiers LICENSE / LICENCE / COPYING /
 * NOTICE. electron-builder place ce fichier à la racine de `resources/` (extraResources de
 * electron-builder.yml). pdf.js (Apache-2.0) exige que sa licence accompagne les copies.
 *
 * Paquets pris en compte :
 *   1. l'arbre de production de `npm ls --omit=dev --all --long --json` (`--long` donne le
 *      champ `path`, sans lequel on ne saurait pas où lire les fichiers) ;
 *   2. les paquets de `devDependencies` que Vite fond dans l'application : ils échappent à
 *      `--omit=dev`. Ils sont listés dans `scripts/collect-licenses.config.json`
 *      (`bundledDevPackages`), et lus dans `<root>/node_modules/<nom>`. Ne les déplacez pas
 *      dans `dependencies` : electron-builder copierait alors le paquet entier dans app.asar.
 *
 * Les nœuds sans `path` sont ignorés : ce sont les dépendances optionnelles non installées
 * (npm les rend comme des objets vides). Les licences d'Electron et de Chromium ne sont pas
 * ici : electron-builder les livre à côté de l'exécutable (LICENSE.electron.txt,
 * LICENSES.chromium.html).
 *
 * Garde-fou : le script échoue (code 1) si l'un des paquets de `dependencies` du package.json
 * de `--root` manque dans le résultat, ou si un paquet de bundledDevPackages est absent du
 * disque. Une sortie incomplète ne doit jamais partir dans un installeur.
 *
 * Sortie déterministe : UTF-8, fins de ligne LF, tri par nom puis par version, aucune date,
 * aucun chemin de la machine.
 *
 * Usage : node scripts/collect-licenses.mjs [--root <dossier>] [--tree <fichier.json>] [--out <fichier>]
 *   --root  racine du projet (défaut : la racine du dépôt, déduite de ce fichier)
 *   --tree  fichier JSON au format de `npm ls --long --json`, au lieu de lancer npm (tests)
 *   --out   fichier écrit (défaut : <root>/build/licenses-npm.txt)
 *
 * Sans dépendance : Node intégré seulement.
 */
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Racine du dépôt : ce fichier est dans <racine>/scripts. */
const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** Fichiers de la racine d'un paquet pris pour des licences (casse ignorée). */
const LICENSE_FILE_RE = /^(license|licence|copying|notice)/i
/** Un fichier de licence plus gros que cela n'est pas une licence : on l'ignore (avec un avertissement). */
const MAX_LICENSE_BYTES = 1024 * 1024
/** Sortie de `npm ls` : 354 Ko aujourd'hui, large marge. */
const NPM_LS_MAX_BUFFER = 256 * 1024 * 1024
const NPM_LS_ARGS = ['ls', '--omit=dev', '--all', '--long', '--json']
const RULE = '='.repeat(78)

/** Comparaison indépendante de la langue du poste (pas de localeCompare : sortie déterministe). */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** Erreur attendue : message pour l'utilisateur, code de sortie 1, pas de pile. */
class Failure extends Error {}

function parseArgs(argv) {
  const opts = { root: null, tree: null, out: null }
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]
    let value = null
    const eq = arg.indexOf('=')
    if (arg.startsWith('--') && eq !== -1) {
      value = arg.slice(eq + 1)
      arg = arg.slice(0, eq)
    }
    if (arg !== '--root' && arg !== '--tree' && arg !== '--out') throw new Failure(`Option inconnue : ${arg}`)
    if (value === null) value = argv[++i]
    if (!value) throw new Failure(`L'option ${arg} demande une valeur.`)
    opts[arg.slice(2)] = value
  }
  return opts
}

/** Retire un éventuel BOM UTF-8 (PowerShell en écrit un). Comparé par code, sans échappement dans le source. */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function readJsonFile(file, label) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    throw new Failure(`${label} illisible (${file}) : ${err.code ?? err.message}`)
  }
  try {
    return JSON.parse(stripBom(text))
  } catch (err) {
    throw new Failure(`${label} n'est pas du JSON valide (${file}) : ${err.message}`)
  }
}

/** Lit un package.json, ou null s'il manque ou s'il est illisible. */
function readPackageJson(dir) {
  try {
    const value = JSON.parse(stripBom(readFileSync(join(dir, 'package.json'), 'utf8')))
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

// ── Arbre des dépendances ────────────────────────────────────────────────────

/** Lance `npm ls` et rend l'arbre. npm sort avec le code 1 pour un simple avertissement : on lit stdout quand même. */
function runNpmLs(root) {
  const options = {
    cwd: root,
    env: { ...process.env, npm_config_update_notifier: 'false' },
    encoding: 'utf8',
    maxBuffer: NPM_LS_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  }
  // Sous Windows, « npm » est npm.cmd : execFileSync('npm') échoue. Quand le script tourne sous
  // `npm run`, npm_execpath donne npm-cli.js, lancé avec le Node courant. Sinon (ou si c'est
  // un autre gestionnaire, pnpm ou yarn), on passe par le shell avec une chaîne fixe (la même
  // commande que NPM_LS_ARGS : aucune valeur externe n'y entre).
  const execpath = process.env.npm_execpath
  const viaNpmCli = Boolean(execpath) && /^npm/i.test(basename(execpath)) && existsSync(execpath)
  let stdout
  try {
    stdout = viaNpmCli
      ? execFileSync(process.execPath, [execpath, ...NPM_LS_ARGS], options)
      : execSync('npm ls --omit=dev --all --long --json', options)
  } catch (err) {
    stdout = typeof err.stdout === 'string' ? err.stdout : ''
    if (!stdout.trim().startsWith('{')) {
      const detail = typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr.trim().slice(-600) : err.message
      throw new Failure(`« npm ls » a échoué sans rendre de JSON : ${detail}`)
    }
  }
  try {
    return JSON.parse(stripBom(stdout))
  } catch (err) {
    throw new Failure(`La sortie de « npm ls » n'est pas du JSON valide : ${err.message}`)
  }
}

/** Licence déclarée : champ `license` (texte ou objet { type }), ou ancien champ `licenses` (liste). */
function declaredLicense(pkg) {
  if (!pkg || typeof pkg !== 'object') return null
  const one = (l) => {
    const text = typeof l === 'string' ? l : l && typeof l === 'object' && typeof l.type === 'string' ? l.type : ''
    return text.replace(/\s+/g, ' ').trim()
  }
  const single = one(pkg.license)
  if (single) return single
  const many = (Array.isArray(pkg.licenses) ? pkg.licenses : pkg.licenses ? [pkg.licenses] : []).map(one).filter(Boolean)
  return many.length ? many.join(' OR ') : null
}

/**
 * Adresse du dépôt, sans le préfixe « git+ », sans « .git » final, en https plutôt qu'en git://.
 * Les raccourcis npm « propriétaire/dépôt » et « github:propriétaire/dépôt » deviennent une adresse GitHub.
 */
function repositoryUrl(pkg) {
  if (!pkg || typeof pkg !== 'object') return null
  const repo = pkg.repository
  const raw = typeof repo === 'string' ? repo : repo && typeof repo === 'object' && typeof repo.url === 'string' ? repo.url : ''
  const url = raw
    .trim()
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/\.git$/, '')
    .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
  return url || null
}

function homepageUrl(pkg) {
  return pkg && typeof pkg.homepage === 'string' && pkg.homepage.trim() ? pkg.homepage.trim() : null
}

/** Texte d'une licence : sans BOM, fins de ligne LF, sans lignes vides autour. */
function normalizeText(buffer) {
  return stripBom(buffer.toString('utf8'))
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '')
}

/** Fichiers ordinaires license*, licence*, copying*, notice* de la racine du paquet (1 Mo au plus). */
function readLicenseFiles(dir, label) {
  const found = []
  for (const name of readdirSync(dir).sort(cmp)) {
    if (!LICENSE_FILE_RE.test(name)) continue
    const full = join(dir, name)
    const info = lstatSync(full)
    if (!info.isFile()) continue
    if (info.size > MAX_LICENSE_BYTES) {
      console.warn(`Avertissement : ${label}/${name} dépasse 1 Mo, ignoré.`)
      continue
    }
    const buffer = readFileSync(full)
    if (buffer.includes(0)) continue // binaire : pas un texte de licence
    const text = normalizeText(buffer)
    if (text) found.push({ file: name, text })
  }
  return found
}

/** Ajoute un paquet au résultat (une entrée par nom@version : la première rencontrée gagne). */
function addPackage(packages, dir, { name, version, license, repository, homepage }) {
  const key = `${name}@${version}`
  if (packages.has(key)) return
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Failure(`Le dossier de ${key} n'existe pas : ${dir}`)
  }
  packages.set(key, { name, version, license, repository, homepage, files: readLicenseFiles(dir, key) })
}

/** Parcourt `dependencies` en profondeur. Un nœud sans `path` (dépendance optionnelle absente) est ignoré. */
function collectFromTree(deps, root, packages) {
  if (!deps || typeof deps !== 'object') return
  for (const [key, node] of Object.entries(deps)) {
    if (!node || typeof node !== 'object') continue
    if (typeof node.path === 'string' && node.path && typeof node.version === 'string' && node.version) {
      const dir = resolve(root, node.path)
      const onDisk = readPackageJson(dir)
      addPackage(packages, dir, {
        name: typeof node.name === 'string' && node.name ? node.name : key,
        version: node.version,
        license: declaredLicense(node) ?? declaredLicense(onDisk),
        repository: repositoryUrl(node) ?? repositoryUrl(onDisk),
        homepage: homepageUrl(node) ?? homepageUrl(onDisk)
      })
    }
    collectFromTree(node.dependencies, root, packages)
  }
}

// ── Paquets de développement fondus dans l'application ───────────────────────

function readBundledDevPackages(root) {
  const file = join(root, 'scripts', 'collect-licenses.config.json')
  if (!existsSync(file)) return []
  const config = readJsonFile(file, 'collect-licenses.config.json')
  const list = config && typeof config === 'object' ? config.bundledDevPackages : undefined
  if (list === undefined) return []
  if (!Array.isArray(list) || list.some((n) => typeof n !== 'string' || !n)) {
    throw new Failure('collect-licenses.config.json : « bundledDevPackages » doit être une liste de noms de paquets.')
  }
  for (const name of list) {
    // Nom de paquet npm seulement : jamais de remontée de dossier.
    if (!/^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i.test(name)) {
      throw new Failure(`collect-licenses.config.json : nom de paquet invalide « ${name} ».`)
    }
  }
  return list
}

function addBundledDevPackages(names, root, packages) {
  for (const name of names) {
    const dir = join(root, 'node_modules', ...name.split('/'))
    const pkg = readPackageJson(dir)
    if (!pkg || typeof pkg.version !== 'string' || !pkg.version) {
      throw new Failure(`Le paquet embarqué « ${name} » (bundledDevPackages) est absent de ${join(root, 'node_modules')} : lancez npm ci.`)
    }
    addPackage(packages, dir, {
      name,
      version: pkg.version,
      license: declaredLicense(pkg),
      repository: repositoryUrl(pkg),
      homepage: homepageUrl(pkg)
    })
  }
}

// ── Sortie ───────────────────────────────────────────────────────────────────

function renderOutput(entries) {
  const lines = [
    'COSINT - licenses of the bundled npm packages',
    RULE,
    '',
    'This file lists the npm packages that ship inside the COSINT application (the production',
    'dependency tree, plus the development packages that the build bundles into the renderer,',
    'such as pdfjs-dist), each with its declared license and the text of the license files',
    'found in the package.',
    '',
    'The licenses of Electron and of Chromium are not repeated here: they are in',
    'LICENSE.electron.txt and LICENSES.chromium.html, next to the executable.',
    '',
    'COSINT itself is distributed under the MIT license (file LICENSE).',
    '',
    `Packages: ${entries.length}`,
    ''
  ]
  for (const entry of entries) {
    lines.push(RULE, `${entry.name}@${entry.version}`)
    lines.push(`License: ${entry.license ?? 'not declared'}`)
    if (entry.repository) lines.push(`Repository: ${entry.repository}`)
    else if (entry.homepage) lines.push(`Homepage: ${entry.homepage}`)
    lines.push(RULE, '')
    if (entry.files.length === 0) {
      lines.push(`(No license file in this package. Declared license: ${entry.license ?? 'not declared'}.)`, '')
    }
    for (const file of entry.files) {
      lines.push(`--- ${file.file} ---`, '', file.text, '')
    }
  }
  return lines.join('\n')
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const root = resolve(args.root ?? DEFAULT_ROOT)
  const out = resolve(args.out ?? join(root, 'build', 'licenses-npm.txt'))

  const rootPackage = readJsonFile(join(root, 'package.json'), 'package.json de --root')
  const tree = args.tree ? readJsonFile(resolve(args.tree), 'Arbre --tree') : runNpmLs(root)

  const packages = new Map()
  collectFromTree(tree && typeof tree === 'object' ? tree.dependencies : null, root, packages)
  addBundledDevPackages(readBundledDevPackages(root), root, packages)

  // Garde-fou : chaque dépendance directe de production doit être dans le résultat.
  const present = new Set([...packages.values()].map((p) => p.name))
  const declared = rootPackage && typeof rootPackage === 'object' ? rootPackage.dependencies : null
  const direct = declared && typeof declared === 'object' ? Object.keys(declared) : []
  const missing = direct.filter((name) => !present.has(name)).sort(cmp)
  if (missing.length > 0) {
    throw new Failure(`Dépendances directes absentes du résultat (node_modules incomplet ? lancez npm ci) : ${missing.join(', ')}`)
  }

  const entries = [...packages.values()].sort((a, b) => cmp(a.name, b.name) || cmp(a.version, b.version))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, renderOutput(entries), 'utf8')

  const without = entries.filter((e) => e.files.length === 0).map((e) => `${e.name}@${e.version}`)
  console.log(`Licences npm : ${entries.length} paquets écrits dans ${out}`)
  if (without.length > 0) console.log(`Sans fichier de licence (${without.length}) : ${without.join(', ')}`)
}

try {
  main()
} catch (err) {
  console.error(err instanceof Failure ? `collect-licenses : ${err.message}` : err)
  process.exit(1)
}
