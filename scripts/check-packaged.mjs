#!/usr/bin/env node
// L2 (T-0006) — Contrôle du paquet construit : ce que contient resources/ AVANT l'envoi (I2).
//
//   node scripts/check-packaged.mjs <dossier resources> [--repo <racine du dépôt>]
//   node scripts/check-packaged.mjs release/win-unpacked/resources
//
// Exigé : le moteur (cosint/cli/cosint.py), son verrou à empreintes, l'index du Market et chaque
// fichier qu'il annonce (taille puis SHA-256 des octets BRUTS, comme l'application à
// l'installation d'un module : aucune fin de ligne n'est normalisée), chaque fichier du dépôt
// (--repo) sous cosint/cli, cosint/core et les modules livrés que le filtre doit garder, les
// verrous des add-ons (liste lue dans le dépôt) et les licences.
// Refusé : tests, fixtures, caches, environnements virtuels, config.yaml, .env, traces
// d'exécution et liens, que le filtre extraResources d'electron-builder.yml doit écarter. Ce
// script est le filet de ce filtre, dans les deux sens.
//
// Codes de sortie : 0 conforme, 1 au moins un écart (tous listés), 2 erreur d'usage.
// Il ne modifie rien, ne lance rien et ne touche pas au réseau. Aucune dépendance.
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Contrat avec electron-builder.yml (extraResources) : à la racine de resources/, non vides.
const LICENCE_FILES = ['LICENSE', 'THIRD_PARTY.md', 'LICENSE-IBM-Plex.txt', 'licenses-npm.txt']

// Même règle que MARKET_SLUG_RE (src/shared/moduleMarket.ts).
const SLUG_RE = /^[a-z][a-z0-9_]{2,39}$/

// Noms refusés dans resources/cosint et resources/addons, à toute profondeur. La casse est
// ignorée : sous Windows, « Config.yaml » est le même fichier que « config.yaml » pour le moteur.
// `.github` n'est pas dans la liste, volontairement.
const FORBIDDEN_DIRS = new Set([
  'tests',
  'fixtures',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.cache',
  '.tox'
])
// À la racine de resources/cosint seulement : plus bas, ces noms peuvent être légitimes.
const FORBIDDEN_ENGINE_ROOT_DIRS = new Set(['build', 'dist'])
// Fichiers, mais aussi dossiers de ces noms (un environnement virtuel nommé « .env »).
const FORBIDDEN_NAMES = [
  /^config\.yaml$/i,
  /^\.env(\..*)?$/i,
  /\.py[co]$/i,
  /\.log$/i,
  /^\.coverage(\..*)?$/i,
  /\.egg-info$/i,
  /^last_blocked.*\.html$/i,
  /^last_login\.html$/i,
  /^page_auth\.html$/i,
  /^\.workflow_result\.json$/i,
  /^\.wf_journal\.jsonl$/i,
  /^\.wmn_hosts\.yaml$/i
]

// Exclus par le filtre sans être « interdits » : les attendre dans le paquet serait un faux écart.
const NOT_PACKAGED = new Set([
  '.github',
  '.gitignore',
  'pyproject.toml',
  'config.yaml.example',
  'contributing.md',
  'cosint_v2.md',
  'changelog.md'
])

const USAGE = 'usage : node scripts/check-packaged.mjs <dossier resources> [--repo <racine du dépôt>]'

/** Écarts trouvés, dans l'ordre, sans doublon : { path (relatif à resources/, avec des /), reason }. */
const gaps = []
const report = (path, reason) => {
  if (!gaps.some((gap) => gap.path === path && gap.reason === reason)) gaps.push({ path, reason })
}

function statOrNull(file) {
  try {
    return statSync(file)
  } catch {
    return null
  }
}

/** Le fichier est là (et non vide, sauf demande contraire). Sinon : écart, et false. */
function requireFile(resources, rel, { nonEmpty = true } = {}) {
  const stats = statOrNull(join(resources, rel))
  if (!stats) report(rel, 'manquant')
  else if (!stats.isFile()) report(rel, 'pas un fichier')
  else if (nonEmpty && stats.size === 0) report(rel, 'vide')
  else return true
  return false
}

/** Sans ce verrou, la préparation de l'environnement Python échoue chez l'utilisateur. */
function checkEngineLock(resources) {
  const rel = 'cosint/requirements.lock.txt'
  if (!requireFile(resources, rel)) return
  if (!readFileSync(join(resources, rel), 'utf8').includes('--hash=sha256:')) {
    report(rel, 'aucune empreinte « --hash=sha256: »')
  }
}

/** Index du Market lu et contrôlé : { modules, included } (listes vides s'il est illisible). */
function readMarketIndex(resources) {
  const rel = 'cosint/market/index.json'
  const empty = { modules: [], included: [] }
  if (!requireFile(resources, rel)) return empty
  let index
  try {
    index = JSON.parse(readFileSync(join(resources, rel), 'utf8'))
  } catch {
    report(rel, 'JSON invalide')
    return empty
  }
  if (index?.schema !== 1) report(rel, 'schema différent de 1')
  const lists = { ...empty }
  for (const key of ['modules', 'included']) {
    if (Array.isArray(index?.[key]) && index[key].length > 0) lists[key] = index[key]
    else report(rel, `liste « ${key} » absente ou vide`)
  }
  return lists
}

function checkSlug(slug, list) {
  if (typeof slug === 'string' && SLUG_RE.test(slug)) return true
  report('cosint/market/index.json', `slug refusé dans « ${list} » : ${JSON.stringify(slug)}`)
  return false
}

/** Chemin relatif qui ne sort pas du dossier de son module : « / » seulement, ni « . » ni « .. ». */
function isSafeRelPath(path) {
  if (typeof path !== 'string' || path.includes('\\') || path.includes(':')) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function checkMarketFile(resources, slug, file) {
  const rel = `cosint/market/${slug}/${file?.path}`
  if (!isSafeRelPath(file?.path)) return report(rel, 'chemin refusé')
  if (!statOrNull(join(resources, rel))?.isFile()) return report(rel, 'manquant')
  const bytes = readFileSync(join(resources, rel))
  if (bytes.length !== file.size) return report(rel, 'taille')
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) report(rel, 'empreinte')
}

/** Modules du Market : chaque fichier annoncé par l'index. Rend le nombre de fichiers annoncés. */
function checkMarketModules(resources, modules) {
  let count = 0
  for (const entry of modules) {
    if (!checkSlug(entry?.slug, 'modules')) continue
    if (!Array.isArray(entry.files) || entry.files.length === 0) {
      report(`cosint/market/${entry.slug}`, "aucun fichier annoncé par l'index")
      continue
    }
    for (const file of entry.files) checkMarketFile(resources, entry.slug, file)
    count += entry.files.length
  }
  return count
}

/** Modules livrés : l'index n'en liste pas les fichiers, on exige les deux indispensables. */
function checkIncludedModules(resources, included) {
  for (const entry of included) {
    if (!checkSlug(entry?.slug, 'included')) continue
    for (const name of ['manifest.yaml', 'module.py']) {
      requireFile(resources, `cosint/modules/${entry.slug}/${name}`, { nonEmpty: false })
    }
  }
}

/** Fichiers du dépôt sous `rel` que le paquet doit contenir (interdits et exclus mis à part). */
function listRepoFiles(repo, rel) {
  let entries
  try {
    entries = readdirSync(join(repo, rel), { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const lower = entry.name.toLowerCase()
    if (NOT_PACKAGED.has(lower) || FORBIDDEN_DIRS.has(lower)) return []
    if (FORBIDDEN_NAMES.some((pattern) => pattern.test(entry.name))) return []
    const child = `${rel}/${entry.name}`
    return entry.isDirectory() ? listRepoFiles(repo, child) : [child]
  })
}

/**
 * Le filtre ne doit rien perdre : le code du moteur et chaque module livré (données, LEGAL.md…),
 * tels qu'ils sont au dépôt, sont dans le paquet. Rend le nombre de fichiers attendus.
 */
function checkEngineSources(resources, repo, included) {
  const folders = [
    'cosint/cli',
    'cosint/core',
    ...included.filter((entry) => SLUG_RE.test(entry?.slug)).map((entry) => `cosint/modules/${entry.slug}`)
  ]
  let count = 0
  for (const folder of folders) {
    const files = listRepoFiles(repo, folder)
    if (files.length === 0) report(folder, `liste attendue inconnue : aucun fichier dans ${join(repo, folder)}`)
    for (const rel of files) requireFile(resources, rel, { nonEmpty: false })
    count += files.length
  }
  return count
}

/** Verrous des add-ons : la liste attendue vient du dépôt. Rend leur nombre. */
function checkAddonLocks(resources, repo) {
  const source = join(repo, 'addons', 'locks')
  let names = []
  try {
    names = readdirSync(source)
      .filter((name) => name.endsWith('.txt'))
      .sort()
  } catch {
    // Dossier absent ou illisible : signalé ci-dessous, un contrôle vide ne vaut rien.
  }
  if (names.length === 0) report('addons/locks', `liste attendue inconnue : aucun verrou .txt dans ${source}`)
  for (const name of names) requireFile(resources, `addons/locks/${name}`)
  return names.length
}

/**
 * Parcours de resources/<rel> sans suivre les liens, entrées cachées comprises. Un dossier
 * interdit est signalé une fois, sans descendre dedans. Rend le nombre d'entrées vues.
 */
function checkForbidden(resources, rel) {
  let entries
  try {
    entries = readdirSync(join(resources, rel), { withFileTypes: true })
  } catch (error) {
    // Dossier absent : les fichiers exigés le disent déjà.
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') report(rel, `illisible (${error.code})`)
    return 0
  }
  let seen = 0
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const child = `${rel}/${entry.name}`
    const lower = entry.name.toLowerCase()
    // Rien de légitime n'est un lien : l'application refuse d'ailleurs d'installer depuis un lien.
    const isLink = entry.isSymbolicLink()
    const forbidden =
      isLink ||
      (entry.isDirectory() && FORBIDDEN_DIRS.has(lower)) ||
      (entry.isDirectory() && rel === 'cosint' && FORBIDDEN_ENGINE_ROOT_DIRS.has(lower)) ||
      FORBIDDEN_NAMES.some((pattern) => pattern.test(entry.name))
    seen += 1
    if (forbidden) {
      const kind = isLink ? 'lien' : entry.isDirectory() ? 'dossier' : 'fichier'
      report(child, `${kind} interdit dans le paquet`)
    } else if (entry.isDirectory()) {
      seen += checkForbidden(resources, child)
    }
  }
  return seen
}

function parseArgs(argv) {
  let resources = ''
  let repo = join(dirname(fileURLToPath(import.meta.url)), '..')
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--repo') {
      const value = argv[++i]
      if (!value) return { error: '--repo attend un dossier' }
      repo = resolve(value)
    } else if (arg.startsWith('-')) return { error: `option inconnue : ${arg}` }
    else if (resources) return { error: 'un seul dossier resources attendu' }
    else resources = arg
  }
  if (!resources) return { error: 'dossier resources manquant' }
  if (!statOrNull(resources)?.isDirectory()) return { error: `dossier introuvable : ${resources}` }
  return { resources: resolve(resources), repo }
}

function main() {
  const { error, resources, repo } = parseArgs(process.argv.slice(2))
  if (error) {
    console.error(`check-packaged : ${error}\n${USAGE}`)
    return 2
  }

  requireFile(resources, 'cosint/cli/cosint.py')
  checkEngineLock(resources)
  const { modules, included } = readMarketIndex(resources)
  const marketFiles = checkMarketModules(resources, modules)
  checkIncludedModules(resources, included)
  const sources = checkEngineSources(resources, repo, included)
  const addonLocks = checkAddonLocks(resources, repo)
  for (const name of LICENCE_FILES) requireFile(resources, name)
  let entries = 0
  for (const rel of ['cosint', 'addons']) {
    // Le dossier lui-même en lien : readdirSync le suivrait.
    if (lstatSync(join(resources, rel), { throwIfNoEntry: false })?.isSymbolicLink()) {
      report(rel, 'lien interdit dans le paquet')
    } else entries += checkForbidden(resources, rel)
  }

  if (gaps.length > 0) {
    const prefix = process.env.GITHUB_ACTIONS === 'true' ? '::error::' : ''
    // Un caractère de contrôle venu d'un nom ou de l'index ne doit pas fabriquer de fausse ligne.
    for (const { path, reason } of gaps) {
      console.error(`${prefix}ÉCART : ${`${path} — ${reason}`.replace(/\p{Cc}/gu, '?')}`)
    }
    console.error(`check-packaged : ${gaps.length} écart(s) dans ${resources}`)
    return 1
  }
  console.log(
    `check-packaged : OK — ${marketFiles} fichiers du Market (taille et SHA-256), ` +
      `${modules.length} modules du Market, ${included.length} modules livrés, ` +
      `${sources} fichiers du moteur et des modules livrés, ` +
      `${addonLocks} verrous d'add-ons, ${LICENCE_FILES.length} licences, ` +
      `${entries} entrées parcourues sans interdit`
  )
  return 0
}

// exitCode plutôt que exit() : la sortie est vidée entièrement, même redirigée vers un tube.
process.exitCode = main()
