/**
 * Market des modules — opérations du processus principal : lister, installer (copie
 * d'un dossier LIVRÉ avec l'application, aucun téléchargement), mettre à jour / réparer,
 * désinstaller ou supprimer, importer un dossier choisi par un dialogue natif.
 *
 * Règles (mêmes que modules.ts) : jamais de throw non géré, toute entrée du renderer
 * est `unknown` et validée, AUCUN chemin accepté du renderer (DECISIONS #21) : seuls un
 * slug et une langue traversent le pont. Chaque chemin est recalculé ici, sa contenance
 * vérifiée, aucun lien symbolique ni jonction n'est suivi, les échanges de dossiers
 * sont des renommages atomiques avec retour arrière. Rien ne passe par un shell.
 *
 * Aucun import d'electron : l'enregistrement des canaux (`handle`), le sélecteur de
 * dossier (`pickFolder`) et les confirmations natives (`confirm`) sont injectés par
 * modules.ts, ce qui rend le cycle de vie testable (tests/moduleMarketLifecycle.test.ts).
 * Aucun de ces canaux ne dépend du mode « 100 % local » : aucun réseau n'est utilisé.
 */
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import {
  buildLintArgv,
  isPathInside,
  isRecord,
  isValidSlug,
  parseLintIdentity,
  parseLintResult,
  type ModuleInfo,
  type ModuleLintIssue
} from '../shared/cosintModules'
import {
  MARKET_LIMITS,
  buildMarketItems,
  compareVersions,
  isMarketLang,
  isMarketSlug,
  marketText,
  parseMarketIndex,
  type MarketErrorCode,
  type MarketImportResult,
  type MarketIndex,
  type MarketLang,
  type MarketListResult,
  type MarketOpResult,
  type MarketRecord
} from '../shared/moduleMarket'
import { isProcessAlive, readSmallBytes } from './addonsCore'
import type { PythonCandidate, RunCliResult } from './cosintCli'
import {
  STAGED_OLD,
  STAGED_TREE,
  acquireMarketLock,
  copyFolderBounded,
  copyListedFiles,
  createOpDir,
  disposeOpDir,
  ensureRealRoot,
  entryKind,
  installedTreeDigest,
  isModuleFolder,
  listUserDirs,
  marketLockFile,
  marketLockedElsewhere,
  marketRecordFile,
  marketSourceDir,
  marketStagingRoot,
  readMarketRecords,
  readMarketRecordsState,
  releaseMarketLock,
  renameErrorCode,
  renameRetry,
  setAsideCorruptRecords,
  sweepMarketLeftovers,
  treeDigest,
  userDirNames,
  writeMarketRecords,
  type RenameFn
} from './moduleMarketCore'

// ─────────────────────────────────────────────────────────────────────
// Dépendances injectées
// ─────────────────────────────────────────────────────────────────────

export interface MarketPaths {
  cosintRoot: string
  bundledModulesDir: string
  userModulesDir: string
  userData: string
}

/** Confirmation native : bouton par défaut et d'annulation = Annuler. */
export interface MarketConfirmRequest {
  kind: 'repair' | 'uninstall' | 'delete' | 'import'
  title: string
  message: string
  detail: string
  confirmLabel: string
  cancelLabel: string
}

export type MarketIpcListener = (event: { sender: unknown }, payload: unknown) => Promise<unknown>

export interface MarketDeps {
  getPaths: () => MarketPaths
  /** Recherches en cours (modules ET add-ons) ; seule la taille est lue. */
  runs: { readonly size: number }
  /** Commandes courtes en cours (sondes, liste, lint, création). */
  shortRuns: { readonly size: number }
  isSetupRunning: () => boolean
  isQuitting: () => boolean
  readyPython: () => Promise<PythonCandidate | null>
  runShort: (py: PythonCandidate, argv: string[]) => Promise<RunCliResult>
  listModules: (refresh: boolean) => Promise<ModuleInfo[]>
  /** Liste déjà en cache (sans lancer Python) ; vide si aucune. */
  peekModules: () => ModuleInfo[]
  /** Oublie la liste en cache (modulesCache = null). */
  invalidateModules: () => void
  /** Dialogue natif de choix d'un dossier ; null si annulé. Le chemin ne quitte jamais le main. */
  pickFolder: (sender: unknown, title: string) => Promise<string | null>
  /** Dialogue natif de confirmation ; true seulement si l'utilisateur confirme. */
  confirm: (sender: unknown, request: MarketConfirmRequest) => Promise<boolean>
  /** ipcMain.handle (absent dans les tests, qui appellent les opérations directement). */
  handle?: (channel: string, listener: MarketIpcListener) => void
  /** Remplace fs.rename (tests : échec simulé). */
  rename?: RenameFn
  /** Délai de base entre deux reprises de rename (tests : 0). */
  renameDelayMs?: number
}

export interface ModuleMarket {
  list: () => Promise<MarketListResult>
  install: (payload: unknown) => Promise<MarketOpResult>
  update: (sender: unknown, payload: unknown) => Promise<MarketOpResult>
  remove: (sender: unknown, payload: unknown) => Promise<MarketOpResult>
  importFolder: (sender: unknown, payload: unknown) => Promise<MarketImportResult>
  /** Balayage des dossiers d'opération abandonnés (lancé au démarrage). */
  sweep: () => Promise<string[]>
}

// ─────────────────────────────────────────────────────────────────────
// Textes des dialogues natifs (le main n'a pas accès à l'i18n du renderer).
// ─────────────────────────────────────────────────────────────────────

const TEXT = {
  fr: {
    cancel: 'Annuler',
    pickTitle: 'Choisir le dossier du module à importer',
    repairTitle: 'Réparer le module',
    repairMessage: (name: string) => `Remplacer les fichiers de « ${name} » par ceux du catalogue ?`,
    repairDetail: 'Les fichiers installés diffèrent du catalogue. Vos modifications locales seront perdues.',
    repair: 'Remplacer',
    uninstallTitle: 'Désinstaller le module',
    uninstallMessage: (name: string) => `Désinstaller « ${name} » et supprimer ses fichiers ?`,
    uninstallDetail: 'Le module pourra être réinstallé depuis le Market.',
    uninstall: 'Désinstaller',
    deleteTitle: 'Supprimer le module personnel',
    deleteMessage: (name: string) => `Supprimer définitivement « ${name} » ?`,
    deleteDetail: (slug: string) =>
      `Le dossier « ${slug} » et tout son contenu seront supprimés du dossier des modules. Cette action est irréversible.`,
    delete: 'Supprimer',
    importTitle: 'Importer un module tiers — consentement',
    importMessage: (name: string, version: string) => `Importer « ${name} » ${version} ?`,
    slug: 'Identifiant',
    version: 'Version',
    author: 'Auteur',
    unknown: 'non indiqué',
    contacts: 'Domaines contactés',
    none: 'aucun',
    importWarnings: [
      'Ce module est du code Python écrit par un tiers.',
      'Il s’exécutera avec vos droits d’utilisateur.',
      'La vérification qui vient de réussir est un contrôle d’hygiène, pas un bac à sable.',
      'N’importez que du code que vous avez lu.'
    ],
    import: 'Importer ce module'
  },
  en: {
    cancel: 'Cancel',
    pickTitle: 'Choose the folder of the module to import',
    repairTitle: 'Repair module',
    repairMessage: (name: string) => `Replace the files of “${name}” with those of the catalog?`,
    repairDetail: 'The installed files differ from the catalog. Your local edits will be lost.',
    repair: 'Replace',
    uninstallTitle: 'Uninstall module',
    uninstallMessage: (name: string) => `Uninstall “${name}” and delete its files?`,
    uninstallDetail: 'The module can be installed again from the Market.',
    uninstall: 'Uninstall',
    deleteTitle: 'Delete personal module',
    deleteMessage: (name: string) => `Permanently delete “${name}”?`,
    deleteDetail: (slug: string) =>
      `The folder “${slug}” and everything in it will be deleted from the modules folder. This cannot be undone.`,
    delete: 'Delete',
    importTitle: 'Import a third-party module — consent',
    importMessage: (name: string, version: string) => `Import “${name}” ${version}?`,
    slug: 'Identifier',
    version: 'Version',
    author: 'Author',
    unknown: 'not stated',
    contacts: 'Contacted domains',
    none: 'none',
    importWarnings: [
      'This module is Python code written by a third party.',
      'It will run with your user rights.',
      'The check that just passed is a hygiene control, not a sandbox.',
      'Import only code you have read.'
    ],
    import: 'Import this module'
  },
  pl: {
    cancel: 'Anuluj',
    pickTitle: 'Wybierz folder modułu do zaimportowania',
    repairTitle: 'Napraw moduł',
    repairMessage: (name: string) => `Zastąpić pliki modułu „${name}” plikami z katalogu?`,
    repairDetail: 'Zainstalowane pliki różnią się od katalogu. Twoje lokalne zmiany zostaną utracone.',
    repair: 'Zastąp',
    uninstallTitle: 'Odinstaluj moduł',
    uninstallMessage: (name: string) => `Odinstalować „${name}” i usunąć jego pliki?`,
    uninstallDetail: 'Moduł można ponownie zainstalować z Marketu.',
    uninstall: 'Odinstaluj',
    deleteTitle: 'Usuń moduł własny',
    deleteMessage: (name: string) => `Trwale usunąć „${name}”?`,
    deleteDetail: (slug: string) =>
      `Folder „${slug}” wraz z całą zawartością zostanie usunięty z folderu modułów. Tej operacji nie można cofnąć.`,
    delete: 'Usuń',
    importTitle: 'Import modułu innej osoby — zgoda',
    importMessage: (name: string, version: string) => `Zaimportować „${name}” ${version}?`,
    slug: 'Identyfikator',
    version: 'Wersja',
    author: 'Autor',
    unknown: 'nie podano',
    contacts: 'Odpytywane domeny',
    none: 'brak',
    importWarnings: [
      'Ten moduł to kod Python napisany przez inną osobę.',
      'Będzie uruchamiany z Twoimi uprawnieniami użytkownika.',
      'Weryfikacja, która właśnie się powiodła, to kontrola higieny, a nie piaskownica.',
      'Importuj tylko kod, który przeczytałeś.'
    ],
    import: 'Importuj ten moduł'
  }
} as const

/** Domaines affichés dans le dialogue de consentement, puis « +N ». */
const MAX_CONSENT_DOMAINS = 10

interface ImportIdentity {
  slug: string
  name: string
  version: string
  author: string
  domains: string[]
}

/** Texte du dialogue de consentement d'import (exporté pour les tests). */
export function importConsentRequest(identity: ImportIdentity, lang: MarketLang): MarketConfirmRequest {
  const t = TEXT[lang]
  const name = (identity.name || identity.slug).slice(0, MARKET_LIMITS.maxNameLength)
  const author = identity.author.slice(0, MARKET_LIMITS.maxAuthorLength)
  const shown = identity.domains.slice(0, MAX_CONSENT_DOMAINS).map((domain) => domain.slice(0, 253))
  const extra = identity.domains.length - shown.length
  const domains = shown.length === 0 ? t.none : shown.join(', ') + (extra > 0 ? `, +${extra}` : '')
  const detail = [
    `${t.slug} : ${identity.slug}`,
    `${t.version} : ${identity.version.slice(0, 64)}`,
    `${t.author} : ${author === '' ? t.unknown : author}`,
    `${t.contacts} : ${domains}`,
    '',
    ...t.importWarnings
  ].join('\n')
  return {
    kind: 'import',
    title: t.importTitle,
    message: t.importMessage(name, identity.version.slice(0, 64)),
    detail,
    confirmLabel: t.import,
    cancelLabel: t.cancel
  }
}

// ─────────────────────────────────────────────────────────────────────
// Verrou : une seule opération du Market à la fois.
// ─────────────────────────────────────────────────────────────────────

let marketBusy: string | null = null

/**
 * true pendant une opération du Market. modules:lookup, modules:lint et modules:create
 * le testent à leur dernier point synchrone : aucune commande Python ne démarre pendant
 * qu'un dossier de module est échangé.
 */
export function isMarketBusy(): boolean {
  return marketBusy !== null
}

/**
 * true si une AUTRE instance de l'application (même userData) mène une opération du
 * Market : le verrou en mémoire ci-dessus ne vaut que pour ce processus, le fichier
 * « market.lock » vaut pour tous. Lu par modules:lookup, modules:lint et modules:create
 * avant de lancer Python. Ne lève jamais.
 */
export function isMarketBusyElsewhere(userData: string): Promise<boolean> {
  return marketLockedElsewhere(marketLockFile(userData), {
    selfPid: process.pid,
    isAlive: isProcessAlive,
    now: Date.now()
  })
}

// ─────────────────────────────────────────────────────────────────────
// Catalogue livré (cosint/market/index.json)
// ─────────────────────────────────────────────────────────────────────

let indexCache: { file: string; mtimeMs: number; size: number; index: MarketIndex } | null = null

/**
 * Lit et valide le catalogue livré (tout ou rien, voir parseMarketIndex). null s'il est
 * absent, illisible, hors contrat ou s'il n'est pas un fichier ordinaire. Le résultat
 * valide est gardé tant que le fichier ne change pas (taille et date).
 */
export async function loadMarketIndex(cosintRoot: string): Promise<MarketIndex | null> {
  const file = join(marketSourceDir(cosintRoot), 'index.json')
  try {
    const st = await lstat(file)
    if (st.isSymbolicLink() || !st.isFile() || st.size > MARKET_LIMITS.maxIndexBytes) return null
    if (indexCache && indexCache.file === file && indexCache.mtimeMs === st.mtimeMs && indexCache.size === st.size) {
      return indexCache.index
    }
    const bytes = await readSmallBytes(file, MARKET_LIMITS.maxIndexBytes, { dev: st.dev, ino: st.ino })
    if (!bytes) return null
    const index = parseMarketIndex(bytes.toString('utf8'))
    if (index) indexCache = { file, mtimeMs: st.mtimeMs, size: st.size, index }
    return index
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────
// Outils
// ─────────────────────────────────────────────────────────────────────

function opError(error: MarketErrorCode, detail?: string): { ok: false; error: MarketErrorCode; detail?: string } {
  return detail === undefined ? { ok: false, error } : { ok: false, error, detail: detail.slice(0, 200) }
}

function langOf(payload: unknown): MarketLang {
  const raw = isRecord(payload) ? payload['lang'] : undefined
  return isMarketLang(raw) ? raw : 'fr'
}

/**
 * Nom affiché dans un dialogue natif, sur UNE ligne : le nom d'un module personnel vient
 * de son manifeste (code tiers) et ne doit pas pouvoir ajouter de lignes au dialogue.
 */
function oneLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim()
}

/** `a` dans `b`, `b` dans `a`, ou identiques. */
function overlaps(a: string, b: string): boolean {
  return isPathInside(a, b) || isPathInside(b, a)
}

/** Erreurs d'abord, au plus maxImportIssues, chemins rendus relatifs au module. */
function publicIssues(issues: readonly ModuleLintIssue[], stagedDir: string | null): ModuleLintIssue[] {
  const prefixes =
    stagedDir === null ? [] : [stagedDir, stagedDir.replace(/\\/g, '/'), stagedDir.replace(/\//g, '\\')]
  const strip = (text: string): string => {
    let out = text
    for (const prefix of prefixes) out = out.split(prefix).join('')
    return out
  }
  const clean = (issue: ModuleLintIssue): ModuleLintIssue => {
    const next: ModuleLintIssue = { code: issue.code, severity: issue.severity, message: strip(issue.message) }
    if (issue.file !== undefined) {
      let file = strip(issue.file).replace(/\\/g, '/').replace(/^\/+/, '')
      // Jamais de chemin absolu du poste dans une réponse : seul le nom du fichier reste.
      if (isAbsolute(issue.file) && file === issue.file.replace(/\\/g, '/').replace(/^\/+/, '')) {
        file = file.slice(file.lastIndexOf('/') + 1)
      }
      if (file !== '') next.file = file
    }
    if (issue.line !== undefined) next.line = issue.line
    return next
  }
  const errors = issues.filter((issue) => issue.severity === 'error')
  const warnings = issues.filter((issue) => issue.severity !== 'error')
  return [...errors, ...warnings].slice(0, MARKET_LIMITS.maxImportIssues).map(clean)
}

// ─────────────────────────────────────────────────────────────────────
// Opérations
// ─────────────────────────────────────────────────────────────────────

export function createModuleMarket(d: MarketDeps): ModuleMarket {
  /** Dossiers d'opération en cours dans CE processus (jamais balayés). */
  const live = new Set<string>()

  const mv = (from: string, to: string): Promise<void> =>
    renameRetry(from, to, { rename: d.rename, delayMs: d.renameDelayMs })

  /**
   * Pose le verrou de façon SYNCHRONE (aucun await avant) puis exécute `body`.
   * `mutation` : l'opération échange ou retire un dossier existant, ou lance Python ;
   * elle est refusée tant qu'une recherche, une commande courte ou la préparation de
   * l'environnement est en cours. Toute exception devient 'io'.
   *
   * Le verrou en mémoire ne vaut que pour CE processus ; rien n'interdit de lancer
   * l'application deux fois sur le même userData. Un fichier-verrou (« market.lock »,
   * pid du détenteur) est donc pris ensuite : une seconde instance répond 'busy' au lieu
   * d'échanger les mêmes dossiers ou de réécrire le fichier des traces en même temps.
   */
  async function locked<T>(name: string, mutation: boolean, body: () => Promise<T>): Promise<T | { ok: false; error: MarketErrorCode }> {
    if (marketBusy !== null || d.isQuitting()) return opError('busy')
    if (mutation && (d.runs.size > 0 || d.shortRuns.size > 0 || d.isSetupRunning())) return opError('busy')
    marketBusy = name
    let lockFile: string | null = null
    try {
      const userData = d.getPaths().userData
      const staging = await ensureRealRoot(marketStagingRoot(userData))
      if (staging !== 'ok') return opError(staging)
      const file = marketLockFile(userData)
      const taken = await acquireMarketLock(file, { selfPid: process.pid, isAlive: isProcessAlive, now: Date.now() })
      if (taken !== 'ok') return opError(taken)
      lockFile = file
      return await body()
    } catch {
      return opError('io')
    } finally {
      if (lockFile !== null) await releaseMarketLock(lockFile, process.pid)
      marketBusy = null
    }
  }

  /** Les deux racines existent et sont de VRAIS dossiers ; sinon code d'erreur. */
  async function checkRoots(p: MarketPaths): Promise<'symlink' | 'io' | null> {
    for (const dir of [p.userModulesDir, marketStagingRoot(p.userData)]) {
      const state = await ensureRealRoot(dir)
      if (state !== 'ok') return state
    }
    return null
  }

  /** Dossier final d'un slug, contenu dans le dossier des modules et distinct de lui. */
  function userModuleDir(p: MarketPaths, slug: string): string | null {
    if (!isValidSlug(slug)) return null
    const dir = join(p.userModulesDir, slug)
    return isPathInside(dir, p.userModulesDir) && dir !== p.userModulesDir ? dir : null
  }

  async function isBundledSlug(p: MarketPaths, index: MarketIndex | null, slug: string): Promise<boolean> {
    if (index && index.included.some((entry) => entry.slug === slug)) return true
    return (await entryKind(join(p.bundledModulesDir, slug))) !== 'missing'
  }

  /** Une entrée du dossier utilisateur porte ce slug à la casse près (autre que `slug` exact si `exact` est faux). */
  async function userNameClash(p: MarketPaths, slug: string, includeExact: boolean): Promise<boolean> {
    const names = await userDirNames(p.userModulesDir)
    return names.some((name) => name.toLowerCase() === slug && (includeExact || name !== slug))
  }

  /**
   * Le dossier porte-t-il EXACTEMENT ce nom ? Sur un système de fichiers insensible à la
   * casse, `cosint-modules/My_Mod` répond aussi au chemin `my_mod` : sans ce contrôle, un
   * slug valide désignerait un dossier que la liste ne présente pas sous ce nom.
   */
  async function hasExactUserDir(p: MarketPaths, slug: string): Promise<boolean> {
    return (await userDirNames(p.userModulesDir)).includes(slug)
  }

  /**
   * Traces relues pour être RÉÉCRITES (toujours sous le verrou). Un fichier présent mais
   * illisible, ou d'un format plus récent, n'est jamais remplacé : lève, l'appelant
   * annule son opération ('io'). Un fichier corrompu est mis de côté avant réécriture.
   */
  async function recordsForWrite(file: string): Promise<MarketRecord[]> {
    const read = await readMarketRecordsState(file)
    if (read.state === 'unreadable') throw new Error('market-records-unreadable')
    if (read.state === 'corrupt') await setAsideCorruptRecords(file)
    return read.records
  }

  async function putRecord(p: MarketPaths, record: MarketRecord): Promise<void> {
    const file = marketRecordFile(p.userData)
    const records = (await recordsForWrite(file)).filter((r) => r.slug !== record.slug)
    records.push(record)
    await writeMarketRecords(file, records)
  }

  async function dropRecord(p: MarketPaths, slug: string): Promise<void> {
    const file = marketRecordFile(p.userData)
    const read = await readMarketRecordsState(file)
    if (read.state === 'unreadable') throw new Error('market-records-unreadable')
    // Fichier absent ou corrompu : aucune trace lisible à retirer, rien n'est réécrit.
    if (!read.records.some((r) => r.slug === slug)) return
    await writeMarketRecords(file, read.records.filter((r) => r.slug !== slug))
  }

  /** Empreinte attendue d'une installation du Market (voir modifiedSlugs). */
  function expectedDigest(record: MarketRecord, entry: { version: string; digest: string }): string {
    // Même version : le catalogue fait foi. Version différente (mise à jour disponible) :
    // l'arbre installé se compare à l'empreinte notée à l'installation, sinon toute
    // installation à mettre à jour paraîtrait « modifiée ».
    return record.version === entry.version ? entry.digest : record.digest
  }

  // ── Liste ──────────────────────────────────────────────────────────

  async function list(): Promise<MarketListResult> {
    try {
      const p = d.getPaths()
      const index = await loadMarketIndex(p.cosintRoot)
      if (!index) return { ok: false, error: 'market-unavailable' }
      if ((await entryKind(p.userModulesDir)) === 'link') return { ok: false, error: 'symlink' }
      const py = await d.readyPython().catch(() => null)
      const installed = py ? await d.listModules(false).catch((): ModuleInfo[] => []) : []
      const userDirs = await listUserDirs(p.userModulesDir)
      const present = new Set(userDirs)
      // Une trace dont le dossier a disparu (retiré à la main) ne vaut plus installation.
      const records = (await readMarketRecords(marketRecordFile(p.userData))).filter((r) => present.has(r.slug))
      const modifiedSlugs: string[] = []
      for (const record of records) {
        if (record.source !== 'market') continue
        const entry = index.modules.find((e) => e.slug === record.slug)
        if (!entry) continue
        const digest = await installedTreeDigest(join(p.userModulesDir, record.slug))
        if (digest === null || digest !== expectedDigest(record, entry)) modifiedSlugs.push(record.slug)
      }
      return {
        ok: true,
        modules: buildMarketItems({ index, records, installed, userDirs, modifiedSlugs }),
        pythonReady: py !== null
      }
    } catch {
      return { ok: false, error: 'io' }
    }
  }

  // ── Installation ───────────────────────────────────────────────────

  /**
   * Prépare dans `op/m` l'arbre du catalogue pour `slug` : seuls les fichiers listés,
   * chaque sha256 puis l'empreinte de l'arbre vérifiés. Rend le chemin préparé ou l'erreur.
   */
  async function stageCatalogTree(
    p: MarketPaths,
    op: string,
    entry: MarketIndex['modules'][number]
  ): Promise<{ ok: true; staged: string } | { ok: false; error: MarketErrorCode; detail?: string }> {
    const marketDir = marketSourceDir(p.cosintRoot)
    const marketKind = await entryKind(marketDir)
    if (marketKind === 'link') return opError('symlink')
    if (marketKind !== 'dir') return opError('market-unavailable')
    const source = join(marketDir, entry.slug)
    if (!isPathInside(source, marketDir) || source === marketDir) return opError('slug-invalid')
    const staged = join(op, STAGED_TREE)
    const copy = await copyListedFiles(source, staged, entry.files)
    if (!copy.ok) return copy
    if (treeDigest(copy.files) !== entry.digest) return opError('integrity')
    return { ok: true, staged }
  }

  async function install(payload: unknown): Promise<MarketOpResult> {
    if (!isRecord(payload)) return opError('invalid-request')
    const slug = payload['slug']
    if (!isMarketSlug(slug)) return opError('slug-invalid')
    return locked('install', false, async (): Promise<MarketOpResult> => {
      const p = d.getPaths()
      const rootError = await checkRoots(p)
      if (rootError) return opError(rootError)
      const index = await loadMarketIndex(p.cosintRoot)
      if (!index) return opError('market-unavailable')
      if (await isBundledSlug(p, index, slug)) return opError('slug-bundled')
      const entry = index.modules.find((e) => e.slug === slug)
      if (!entry) return opError('unknown-module')
      const finalDir = userModuleDir(p, slug)
      if (!finalDir) return opError('slug-invalid')
      const kind = await entryKind(finalDir)
      if (kind === 'link') return opError('symlink')
      if (kind !== 'missing') {
        // Jamais d'écrasement : un dossier déjà là est soit notre installation, soit un conflit.
        const records = await readMarketRecords(marketRecordFile(p.userData))
        const ours = kind === 'dir' && records.some((r) => r.slug === slug && r.source === 'market')
        return opError(ours ? 'already-installed' : 'slug-conflict')
      }
      // Même slug à la casse près, ou module utilisateur de ce slug rangé ailleurs.
      if (await userNameClash(p, slug, false)) return opError('slug-conflict')
      if (d.peekModules().some((m) => m.slug === slug && m.origin === 'user')) return opError('slug-conflict')

      const op = await createOpDir(marketStagingRoot(p.userData), live)
      try {
        const staged = await stageCatalogTree(p, op, entry)
        if (!staged.ok) return staged
        if ((await entryKind(finalDir)) !== 'missing') return opError('slug-conflict')
        // La trace AVANT le renommage : un arrêt brutal entre les deux laisse une trace
        // sans dossier (ignorée par la liste, remplacée à la prochaine installation),
        // jamais un dossier du catalogue sans trace, qui passerait pour un module
        // personnel en conflit qu'installer et mettre à jour refuseraient ensuite.
        try {
          await putRecord(p, {
            slug,
            source: 'market',
            version: entry.version,
            digest: entry.digest,
            installedAt: new Date().toISOString()
          })
        } catch {
          return opError('io')
        }
        try {
          await mv(staged.staged, finalDir)
        } catch (error) {
          await dropRecord(p, slug).catch(() => undefined)
          return opError(renameErrorCode(error))
        }
        d.invalidateModules()
        return { ok: true, slug, version: entry.version }
      } finally {
        await disposeOpDir(op, live)
      }
    })
  }

  // ── Mise à jour / réparation ───────────────────────────────────────

  async function update(sender: unknown, payload: unknown): Promise<MarketOpResult> {
    if (!isRecord(payload)) return opError('invalid-request')
    const slug = payload['slug']
    if (!isMarketSlug(slug)) return opError('slug-invalid')
    const lang = langOf(payload)
    return locked('update', true, async (): Promise<MarketOpResult> => {
      const p = d.getPaths()
      const rootError = await checkRoots(p)
      if (rootError) return opError(rootError)
      const index = await loadMarketIndex(p.cosintRoot)
      if (!index) return opError('market-unavailable')
      const entry = index.modules.find((e) => e.slug === slug)
      if (!entry) return opError('unknown-module')
      const finalDir = userModuleDir(p, slug)
      if (!finalDir) return opError('slug-invalid')
      const kind = await entryKind(finalDir)
      if (kind === 'link') return opError('symlink')
      if (kind === 'missing' || !(await hasExactUserDir(p, slug))) return opError('not-installed')
      const record = (await readMarketRecords(marketRecordFile(p.userData))).find((r) => r.slug === slug)
      if (kind !== 'dir' || !record || record.source !== 'market') return opError('slug-conflict')

      const digest = await installedTreeDigest(finalDir)
      const modified = digest === null || digest !== expectedDigest(record, entry)
      const newer = compareVersions(entry.version, record.version) > 0
      if (!newer && !modified) return opError('up-to-date')
      if (modified) {
        const t = TEXT[lang]
        const accepted = await d
          .confirm(sender, {
            kind: 'repair',
            title: t.repairTitle,
            message: t.repairMessage(marketText(entry.name, lang)),
            detail: t.repairDetail,
            confirmLabel: t.repair,
            cancelLabel: t.cancel
          })
          .catch(() => false)
        if (!accepted) return opError('declined')
        if (d.isQuitting()) return opError('busy')
        // Le dossier a pu changer pendant le dialogue : il doit rester un vrai dossier.
        const again = await entryKind(finalDir)
        if (again === 'link') return opError('symlink')
        if (again !== 'dir') return opError('not-installed')
      }

      const op = await createOpDir(marketStagingRoot(p.userData), live)
      try {
        const staged = await stageCatalogTree(p, op, entry)
        if (!staged.ok) return staged
        // L'ancien arbre part dans le dossier de préparation, JAMAIS à côté du dossier
        // final : le moteur parcourt cosint-modules et chargerait une seconde copie.
        const oldDir = join(op, STAGED_OLD)
        try {
          await mv(finalDir, oldDir)
        } catch (error) {
          return opError(renameErrorCode(error))
        }
        try {
          await mv(staged.staged, finalDir)
        } catch (error) {
          await mv(oldDir, finalDir).catch(() => undefined)
          return opError(renameErrorCode(error))
        }
        try {
          await putRecord(p, {
            slug,
            source: 'market',
            version: entry.version,
            digest: entry.digest,
            installedAt: new Date().toISOString()
          })
        } catch {
          // Trace non écrite : l'ancien arbre (celui que la trace décrit) revient.
          try {
            await mv(finalDir, join(op, 'undone'))
            await mv(oldDir, finalDir)
          } catch {
            // retour arrière impossible : l'état sur disque reste celui du nouvel arbre
          }
          d.invalidateModules()
          return opError('io')
        }
        d.invalidateModules()
        return { ok: true, slug, version: entry.version }
      } finally {
        await disposeOpDir(op, live)
      }
    })
  }

  // ── Désinstallation (Market) / suppression (personnel) ─────────────

  async function remove(sender: unknown, payload: unknown): Promise<MarketOpResult> {
    if (!isRecord(payload)) return opError('invalid-request')
    const slug = payload['slug']
    // Règle du moteur (pas celle du Market) : un module personnel au slug plus long reste supprimable.
    if (!isValidSlug(slug)) return opError('slug-invalid')
    const lang = langOf(payload)
    return locked('delete', true, async (): Promise<MarketOpResult> => {
      const p = d.getPaths()
      const rootError = await checkRoots(p)
      if (rootError) return opError(rootError)
      const index = await loadMarketIndex(p.cosintRoot)
      // Un module livré n'est jamais supprimable (même si un dossier utilisateur le masque).
      if (await isBundledSlug(p, index, slug)) return opError('slug-bundled')
      const dir = userModuleDir(p, slug)
      if (!dir) return opError('slug-invalid')
      const kind = await entryKind(dir)
      if (kind === 'link') return opError('symlink')
      if (kind !== 'dir' || !(await isModuleFolder(dir)) || !(await hasExactUserDir(p, slug))) return opError('not-installed')

      const record = (await readMarketRecords(marketRecordFile(p.userData))).find((r) => r.slug === slug)
      const entry = index ? index.modules.find((e) => e.slug === slug) : undefined
      const fromMarket = record !== undefined && record.source === 'market' && entry !== undefined
      const known = d.peekModules().find((m) => m.slug === slug && m.origin === 'user')
      const name =
        oneLine((fromMarket && entry ? marketText(entry.name, lang) : known ? known.name : slug).slice(0, MARKET_LIMITS.maxNameLength)) ||
        slug
      const t = TEXT[lang]
      const accepted = await d
        .confirm(
          sender,
          fromMarket
            ? {
                kind: 'uninstall',
                title: t.uninstallTitle,
                message: t.uninstallMessage(name),
                detail: t.uninstallDetail,
                confirmLabel: t.uninstall,
                cancelLabel: t.cancel
              }
            : {
                kind: 'delete',
                title: t.deleteTitle,
                message: t.deleteMessage(name),
                detail: t.deleteDetail(slug),
                confirmLabel: t.delete,
                cancelLabel: t.cancel
              }
        )
        .catch(() => false)
      if (!accepted) return opError('declined')
      if (d.isQuitting()) return opError('busy')
      // Revérifié après le dialogue : le dossier a pu être remplacé par un lien entre-temps.
      const again = await entryKind(dir)
      if (again === 'link') return opError('symlink')
      if (again !== 'dir') return opError('not-installed')

      const op = await createOpDir(marketStagingRoot(p.userData), live)
      try {
        // Le renommage retire le module du moteur d'un seul coup ; la suppression qui
        // suit (removeTree) ne suit aucun lien ni jonction contenu dans le dossier.
        try {
          await mv(dir, join(op, STAGED_OLD))
        } catch (error) {
          return opError(renameErrorCode(error))
        }
        await dropRecord(p, slug).catch(() => undefined)
        d.invalidateModules()
        return { ok: true, slug, version: record ? record.version : null }
      } finally {
        await disposeOpDir(op, live)
      }
    })
  }

  // ── Import d'un dossier ────────────────────────────────────────────

  /** Le dossier choisi est-il importable ? (vrai dossier, manifeste, hors de nos dossiers) */
  async function sourceAllowed(p: MarketPaths, picked: string): Promise<boolean> {
    if (typeof picked !== 'string' || picked === '' || picked.includes('\0') || !isAbsolute(picked)) return false
    if ((await entryKind(picked)) !== 'dir') return false
    if ((await entryKind(join(picked, 'manifest.yaml'))) !== 'file') return false
    let real: string
    try {
      real = await realpath(picked)
    } catch {
      return false
    }
    const own = [p.userModulesDir, marketStagingRoot(p.userData), p.cosintRoot]
    for (const candidate of [picked, real]) {
      for (const dir of own) if (overlaps(candidate, dir)) return false
    }
    return true
  }

  async function importFolder(sender: unknown, payload: unknown): Promise<MarketImportResult> {
    if (!isRecord(payload)) return { ok: false, error: 'invalid-request' }
    const lang = langOf(payload)
    return locked('import', true, async (): Promise<MarketImportResult> => {
      // (1) Le contrôle (lint) est obligatoire : sans Python, rien n'est demandé ni copié.
      const py = await d.readyPython().catch(() => null)
      if (!py) return { ok: false, error: 'python-not-ready' }
      const p = d.getPaths()
      const rootError = await checkRoots(p)
      if (rootError) return { ok: false, error: rootError }
      // Sans catalogue lisible, le conflit de slug avec le Market ne peut pas être jugé.
      const index = await loadMarketIndex(p.cosintRoot)
      if (!index) return { ok: false, error: 'market-unavailable' }

      // (3) Dossier choisi par un dialogue du main ; le chemin n'atteint jamais le renderer.
      const picked = await d.pickFolder(sender, TEXT[lang].pickTitle).catch(() => null)
      if (picked === null) return { ok: false, error: 'cancelled' }
      if (d.isQuitting()) return { ok: false, error: 'busy' }
      // (4)
      if (!(await sourceAllowed(p, picked))) return { ok: false, error: 'source-invalid' }

      const op = await createOpDir(marketStagingRoot(p.userData), live)
      try {
        // (5) Copie bornée : seule la copie est contrôlée puis admise, jamais l'original.
        const staged = join(op, STAGED_TREE)
        const copy = await copyFolderBounded(picked, staged)
        if (!copy.ok) return { ok: false, error: copy.error }
        // Empreinte de référence : celle des octets COPIÉS, prise avant le contrôle. Toute
        // écriture ultérieure dans la copie (pendant le lint, la lecture de la liste ou le
        // dialogue) est donc vue, et ce qui est admis est bien ce qui a été contrôlé.
        const reference = treeDigest(copy.files)

        // (6) Contrôle statique de la copie (jamais `module probe`, qui exécute le code).
        const lint = await d.runShort(py, buildLintArgv(staged))
        const parsed = lint.spawnError || lint.timedOut || lint.cancelled || lint.overflow ? null : parseLintResult(lint.stdout)
        if (!parsed) return { ok: false, error: 'lint-failed', issues: [] }
        const identity = parsed.ok ? parseLintIdentity(lint.stdout) : null
        if (!parsed.ok || !identity) {
          return { ok: false, error: 'lint-failed', issues: publicIssues(parsed.issues, staged) }
        }

        // (7) Identité : celle du manifeste CONTRÔLÉ, jamais le nom du dossier choisi.
        const slug = identity.slug
        if (!isMarketSlug(slug)) return { ok: false, error: 'slug-invalid' }
        if (await isBundledSlug(p, index, slug)) return { ok: false, error: 'slug-bundled' }
        if (index.modules.some((e) => e.slug === slug)) return { ok: false, error: 'slug-conflict' }
        if (await userNameClash(p, slug, true)) return { ok: false, error: 'slug-conflict' }
        const known = await d.listModules(false).catch((): ModuleInfo[] => [])
        const clash = known.find((m) => m.slug === slug)
        if (clash) return { ok: false, error: clash.origin === 'bundled' ? 'slug-bundled' : 'slug-conflict' }
        if (identity.tier === 'offensive') return { ok: false, error: 'tier-refused' }
        const finalDir = userModuleDir(p, slug)
        if (!finalDir) return { ok: false, error: 'slug-invalid' }

        // (8) La copie est toujours celle qui a été copiée puis contrôlée (l'identité
        // montrée dans le dialogue la décrit), puis consentement explicite.
        const before = await installedTreeDigest(staged)
        if (before === null || before !== reference) return { ok: false, error: 'integrity' }
        const accepted = await d.confirm(sender, importConsentRequest(identity, lang)).catch(() => false)
        if (!accepted) return { ok: false, error: 'declined' }
        if (d.isQuitting()) return { ok: false, error: 'busy' }

        // (9) Ce qui est admis est ce qui a été contrôlé : seconde empreinte identique.
        const after = await installedTreeDigest(staged)
        if (after === null || after !== reference) return { ok: false, error: 'integrity' }
        if ((await entryKind(finalDir)) !== 'missing') return { ok: false, error: 'slug-conflict' }
        if (await userNameClash(p, slug, true)) return { ok: false, error: 'slug-conflict' }
        try {
          await mv(staged, finalDir)
        } catch (error) {
          return { ok: false, error: renameErrorCode(error) }
        }
        const version = identity.version.slice(0, 64) || '0'
        const retract = async (): Promise<void> => {
          await mv(finalDir, join(op, 'rejected')).catch(() => undefined)
          await dropRecord(p, slug).catch(() => undefined)
          d.invalidateModules()
        }
        try {
          await putRecord(p, { slug, source: 'import', version, digest: after, installedAt: new Date().toISOString() })
        } catch {
          await retract()
          return { ok: false, error: 'io' }
        }

        // (10) Réussir le contrôle n'est pas être admis : le moteur plafonne le niveau de
        // confiance, revalide et refuse un (slug, version) déjà vu. Refusé → retiré.
        d.invalidateModules()
        const modules = await d.listModules(true).catch((): ModuleInfo[] => [])
        const admitted = modules.find((m) => m.slug === slug && m.origin === 'user' && m.state === 'declared')
        if (!admitted) {
          const seen = modules.find((m) => m.slug === slug)
          const issues = seen ? (seen.origin === 'user' ? seen.issues : (seen.duplicateIssues ?? [])) : []
          await retract()
          return { ok: false, error: 'lint-failed', issues: publicIssues(issues, finalDir) }
        }
        return { ok: true, slug, name: (identity.name || slug).slice(0, MARKET_LIMITS.maxNameLength), version }
      } finally {
        await disposeOpDir(op, live)
      }
    })
  }

  // ── Restes ─────────────────────────────────────────────────────────

  async function sweep(): Promise<string[]> {
    try {
      const root = marketStagingRoot(d.getPaths().userData)
      return await sweepMarketLeftovers(root, {
        keep: live,
        selfPid: process.pid,
        isAlive: isProcessAlive,
        now: Date.now(),
        unmarkedMinAgeMs: 60 * 60_000
      })
    } catch {
      return []
    }
  }

  return { list, install, update, remove, importFolder, sweep }
}

/**
 * Enregistre les cinq canaux du Market et balaie les restes d'opérations interrompues.
 * Appelé une fois par modules.ts, à côté de setupAddons.
 */
export function setupModuleMarket(deps: MarketDeps): ModuleMarket {
  const market = createModuleMarket(deps)
  const handle = deps.handle
  if (handle) {
    handle('modules:market-list', () => market.list())
    handle('modules:market-install', (_event, payload) => market.install(payload))
    handle('modules:market-update', (event, payload) => market.update(event.sender, payload))
    handle('modules:delete', (event, payload) => market.remove(event.sender, payload))
    handle('modules:import-folder', (event, payload) => market.importFolder(event.sender, payload))
  }
  void market.sweep()
  return market
}
