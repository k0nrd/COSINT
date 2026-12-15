/**
 * Market des modules — le catalogue LIVRÉ (cosint/market/index.json) face à l'arbre du
 * dépôt : le fichier est accepté par parseMarketIndex, ne contient aucune adresse, décrit
 * exactement les dossiers de cosint/market et de cosint/modules, et chaque fichier listé
 * existe avec la taille et l'empreinte annoncées (ce que l'installation vérifie ensuite).
 *
 * Vérifie aussi que le générateur Python (cosint/cli/market_index.py) garde les mêmes
 * constantes que le contrat TypeScript, et que l'empaquetage n'embarque ni tests ni
 * fixtures des modules du Market.
 *
 * Aucun réseau, aucun Python : lecture de fichiers seulement. L'index se régénère avec
 * `npm run market:index` (ou `python -m cli.cosint market index` depuis cosint/).
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_KINDS, ENTITY_TYPE_TO_MODULE_KIND, MARKET_ENTITY_TYPE_TO_KIND, moduleRunKind } from '../src/shared/cosintModules'
import {
  MARKET_BARE_FILES,
  MARKET_FILE_EXTENSIONS,
  MARKET_LIMITS,
  MARKET_SKIPPED_DIRS,
  MARKET_SLUG_RE,
  buildMarketItems,
  isAllowedModuleFile,
  isSafeModuleRelPath,
  parseMarketIndex,
  type MarketModuleItem
} from '../src/shared/moduleMarket'
import type { ModuleInfo } from '../src/shared/cosintModules'

const ROOT = join(__dirname, '..')
const MARKET_DIR = join(ROOT, 'cosint', 'market')
const BUNDLED_DIR = join(ROOT, 'cosint', 'modules')
const INDEX_PATH = join(MARKET_DIR, 'index.json')
const GENERATOR_PATH = join(ROOT, 'cosint', 'cli', 'market_index.py')

/** Dossiers de la racine d'un module jamais installés ni empaquetés. */
const REPO_ONLY_DIRS = ['tests', 'fixtures']

const indexBytes = readFileSync(INDEX_PATH)
const indexText = indexBytes.toString('utf8')
const index = parseMarketIndex(indexText)

/** Sous-dossiers réels (ni liens ni noms en « _ » / « . ») qui ont un manifest.yaml. */
function moduleFolders(parent: string): string[] {
  if (!existsSync(parent)) return []
  return readdirSync(parent)
    .filter((name) => !name.startsWith('_') && !name.startsWith('.'))
    .filter((name) => {
      const stat = lstatSync(join(parent, name))
      return stat.isDirectory() && !stat.isSymbolicLink() && existsSync(join(parent, name, 'manifest.yaml'))
    })
    .sort()
}

/** Fichiers installables d'un dossier de module, comme les liste le générateur. */
function installableFiles(root: string): string[] {
  const found: string[] = []
  const visit = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir)) {
      const stat = lstatSync(join(dir, name))
      if (stat.isDirectory()) {
        if ((MARKET_SKIPPED_DIRS as readonly string[]).includes(name)) continue
        if (prefix === '' && REPO_ONLY_DIRS.includes(name)) continue
        visit(join(dir, name), `${prefix}${name}/`)
        continue
      }
      const lower = name.toLowerCase()
      if (lower.endsWith('.pyc') || lower.endsWith('.pyo')) continue
      if (prefix === '' && name === 'market.json') continue
      found.push(`${prefix}${name}`)
    }
  }
  visit(root, '')
  return found.sort()
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Relit un littéral `NOM: … = { … }` du générateur Python, écrit comme du JSON valide. */
function pythonDict(source: string, name: string): Record<string, unknown> {
  const match = new RegExp(`^${name}\\b[^=\\n]*=\\s*(\\{[^}]*\\})`, 'm').exec(source)
  if (!match) throw new Error(`littéral ${name} introuvable dans market_index.py`)
  return JSON.parse(match[1]) as Record<string, unknown>
}

/** Relit un tuple de chaînes `NOM = ("a", "b")` du générateur Python. */
function pythonTuple(source: string, name: string): string[] {
  const match = new RegExp(`^${name}\\s*=\\s*\\(([^)]*)\\)`, 'm').exec(source)
  if (!match) throw new Error(`tuple ${name} introuvable dans market_index.py`)
  return [...match[1].matchAll(/"([^"]*)"/g)].map((m) => m[1])
}

describe('cosint/market/index.json — fichier livré', () => {
  it('est accepté en entier par parseMarketIndex', () => {
    expect(indexBytes.length).toBeLessThanOrEqual(MARKET_LIMITS.maxIndexBytes)
    expect(index).not.toBeNull()
    expect(index?.schema).toBe(1)
  })

  it('ne contient aucun « @ » (aucune adresse, ni d’auteur ni d’exemple)', () => {
    expect(indexText.includes('@')).toBe(false)
  })

  it('a la forme écrite par le générateur : LF seulement, clés triées, saut de ligne final', () => {
    expect(indexText.includes('\r')).toBe(false)
    expect(indexText.endsWith('}\n')).toBe(true)
    // Même rendu que json.dumps(indent=2, sort_keys=True, ensure_ascii=False).
    const sortKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(sortKeys)
      if (typeof value !== 'object' || value === null) return value
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key])
      return out
    }
    const data: unknown = JSON.parse(indexText)
    // Python écrit « [] » pour une liste vide ; JSON.stringify aussi.
    expect(indexText).toBe(`${JSON.stringify(sortKeys(data), null, 2)}\n`)
  })

  it('liste les modules et les modules inclus triés par slug', () => {
    const modules = (index?.modules ?? []).map((m) => m.slug)
    const included = (index?.included ?? []).map((m) => m.slug)
    expect(modules).toEqual([...modules].sort())
    expect(included).toEqual([...included].sort())
  })
})

describe('cosint/market/index.json — modules inclus', () => {
  it('« included » correspond exactement aux dossiers de cosint/modules', () => {
    const folders = moduleFolders(BUNDLED_DIR)
    expect(folders.length).toBeGreaterThanOrEqual(13)
    expect((index?.included ?? []).map((m) => m.slug)).toEqual(folders)
  })

  /** Valeur d'une clé de premier niveau d'un manifeste livré (pas d'analyseur YAML côté JS). */
  const manifestTop = (slug: string, key: string): string | null => {
    const manifest = readFileSync(join(BUNDLED_DIR, slug, 'manifest.yaml'), 'utf8')
    const match = new RegExp(`^${key}:\\s*["']?([^"'\\r\\n#]+?)["']?\\s*(?:#.*)?$`, 'm').exec(manifest)
    return match ? match[1].trim() : null
  }
  const dataSlugs = ['disposable_email', 'phone_parse', 'rdap_domain', 'username_sites']

  it('reprend la version, le type et la licence de chaque manifeste livré', () => {
    for (const entry of index?.included ?? []) {
      expect(manifestTop(entry.slug, 'slug'), entry.slug).toBe(entry.slug)
      expect(manifestTop(entry.slug, 'version'), entry.slug).toBe(entry.version)
      expect(manifestTop(entry.slug, 'kind'), entry.slug).toBe(entry.kind)
      expect(manifestTop(entry.slug, 'license'), entry.slug).toBe(entry.license)
      expect(entry.targets.length, entry.slug).toBeGreaterThan(0)
      for (const target of entry.targets) expect(MODULE_KINDS as readonly string[]).toContain(target)
    }
  })

  it('chaque module livré porte sa notice légale, remise en paragraphes', () => {
    expect(index?.included.length).toBeGreaterThanOrEqual(13)
    for (const entry of index?.included ?? []) {
      for (const lang of ['fr', 'en'] as const) {
        const text = entry.notice?.[lang] ?? ''
        const where = `${entry.slug}: notice.${lang}`
        expect(text.length, where).toBeGreaterThan(0)
        expect(text.length, where).toBeLessThanOrEqual(MARKET_LIMITS.maxIncludedNoticeLength)
        expect(text.includes('\r'), where).toBe(false)
        expect(text.includes('  '), where).toBe(false)
        // Un seul saut de ligne entre deux paragraphes, aucun en bordure.
        expect(text.includes('\n\n') || text.startsWith('\n') || text.endsWith('\n'), where).toBe(false)
      }
    }
  })

  it('la licence des données de l’index est celle du manifeste, absente des deux côtés sinon', () => {
    expect(indexText.includes('"dataLicense": null')).toBe(false)
    expect(indexText.includes('"dataAttribution": null')).toBe(false)
    for (const entry of index?.included ?? []) {
      expect(entry.dataLicense ?? null, entry.slug).toBe(manifestTop(entry.slug, 'data_license'))
    }
  })

  it('quatre modules livrés embarquent des données tierces, avec une attribution en trois langues', () => {
    const declared = (index?.included ?? []).filter((m) => m.dataLicense !== undefined)
    expect(declared.map((m) => m.slug)).toEqual(dataSlugs)
    for (const entry of declared) {
      for (const lang of ['fr', 'en', 'pl'] as const) {
        expect(entry.dataAttribution?.[lang]?.length ?? 0, `${entry.slug}: ${lang}`).toBeGreaterThan(0)
      }
    }
    for (const entry of (index?.included ?? []).filter((m) => !dataSlugs.includes(m.slug))) {
      expect(entry.dataAttribution, entry.slug).toBeUndefined()
    }
    // Les modules du Market ne portent jamais ces clés.
    const raw = JSON.parse(indexText) as { modules: Array<Record<string, unknown>> }
    for (const entry of raw.modules) {
      expect(entry, String(entry['slug'])).not.toHaveProperty('dataLicense')
      expect(entry, String(entry['slug'])).not.toHaveProperty('dataAttribution')
    }
  })

  it('username_sites : code sous MIT, liste des sites sous CC BY-SA 4.0, jusque dans la fiche du Market', () => {
    if (index === null) throw new Error('index livré refusé')
    const item = buildMarketItems({ index, records: [], installed: [], userDirs: [], modifiedSlugs: [] })
      .find((m) => m.slug === 'username_sites')
    expect(item?.license).toBe('MIT')
    expect(item?.dataLicense).toBe('CC-BY-SA-4.0')
    for (const lang of ['fr', 'en', 'pl'] as const) {
      expect(item?.dataAttribution?.[lang], lang).toContain('WhatsMyName')
      expect(item?.dataAttribution?.[lang], lang).toContain('Micah Hoffman')
    }
    expect(item?.notice?.fr).toContain('WhatsMyName')
    expect(item?.notice?.en).toContain('WhatsMyName')
  })
})

describe('cosint/market/index.json — modules du Market', () => {
  // ATTENDU EN ÉCHEC tant que l'index n'a pas été régénéré à l'intégration : le premier
  // index livré a « modules: [] » alors que les dossiers des modules existent déjà.
  // Correction : `npm run market:index`.
  it('chaque dossier de cosint/market ayant un manifest.yaml est dans l’index, et l’inverse', () => {
    expect((index?.modules ?? []).map((m) => m.slug)).toEqual(moduleFolders(MARKET_DIR))
  })

  it('aucun slug du Market n’est celui d’un module livré', () => {
    const bundled = new Set(moduleFolders(BUNDLED_DIR))
    for (const entry of index?.modules ?? []) {
      expect(bundled.has(entry.slug), entry.slug).toBe(false)
      expect(MARKET_SLUG_RE.test(entry.slug), entry.slug).toBe(true)
    }
  })

  it('chaque fichier listé existe avec la taille et le SHA-256 annoncés', () => {
    for (const entry of index?.modules ?? []) {
      for (const file of entry.files) {
        const label = `${entry.slug}/${file.path}`
        const path = join(MARKET_DIR, entry.slug, ...file.path.split('/'))
        expect(existsSync(path), label).toBe(true)
        const stat = lstatSync(path)
        expect(stat.isFile() && !stat.isSymbolicLink(), label).toBe(true)
        const data = readFileSync(path)
        expect(data.length, label).toBe(file.size)
        expect(sha256(data), label).toBe(file.sha256)
      }
    }
  })

  it('la liste des fichiers est exactement celle des fichiers installables du dossier', () => {
    for (const entry of index?.modules ?? []) {
      const listed = entry.files.map((f) => f.path)
      expect(listed, entry.slug).toEqual(installableFiles(join(MARKET_DIR, entry.slug)))
      for (const path of listed) {
        expect(isSafeModuleRelPath(path) && isAllowedModuleFile(path), `${entry.slug}/${path}`).toBe(true)
        expect(REPO_ONLY_DIRS.includes(path.split('/')[0]), `${entry.slug}/${path}`).toBe(false)
      }
      expect(listed).not.toContain('market.json')
    }
  })

  it('« bytes » et « digest » se recalculent depuis « files »', () => {
    for (const entry of index?.modules ?? []) {
      expect(entry.bytes, entry.slug).toBe(entry.files.reduce((sum, f) => sum + f.size, 0))
      const lines = entry.files.map((f) => `${f.sha256}  ${f.path}\n`).join('')
      expect(entry.digest, entry.slug).toBe(sha256(lines))
    }
  })

  it('chaque type d’entité déclaré mène à un type de cible du module', () => {
    for (const entry of index?.modules ?? []) {
      for (const entityType of entry.entityTypes) {
        const kind = moduleRunKind(entityType)
        expect(kind, `${entry.slug}:${entityType}`).not.toBeNull()
        expect(entry.targets, `${entry.slug}:${entityType}`).toContain(kind)
      }
    }
  })

  it('aucun manifeste de cosint/market ne contient de « @ » (contact par URL seulement)', () => {
    for (const slug of moduleFolders(MARKET_DIR)) {
      const manifest = readFileSync(join(MARKET_DIR, slug, 'manifest.yaml'), 'utf8')
      expect(manifest.includes('@'), slug).toBe(false)
    }
  })
})

describe('cosint/market/index.json — domainsTotal, opsecNotice, offline', () => {
  /** Clés de premier niveau d'un manifeste (pas d'analyseur YAML côté JS). */
  const manifestFlag = (dir: string, slug: string, key: string): boolean =>
    new RegExp(`^${key}:\\s*true\\s*(?:#.*)?$`, 'm').test(readFileSync(join(dir, slug, 'manifest.yaml'), 'utf8'))

  it('chaque module livré annonce son nombre réel d’hôtes', () => {
    const raw = JSON.parse(indexText) as { included: Array<Record<string, unknown>> }
    for (const entry of raw.included) {
      expect(typeof entry['domainsTotal'], String(entry['slug'])).toBe('number')
      expect(entry['domainsTotal'] as number, String(entry['slug'])).toBeGreaterThanOrEqual((entry['domains'] as unknown[]).length)
    }
    for (const entry of index?.included ?? []) {
      expect(entry.domainsTotal, entry.slug).toBeGreaterThanOrEqual(entry.domains.length)
    }
  })

  it('les drapeaux de l’index sont ceux des manifestes, écrits seulement quand ils sont vrais', () => {
    expect(indexText.includes('"opsecNotice": false')).toBe(false)
    expect(indexText.includes('"offline": false')).toBe(false)
    for (const [dir, entries] of [[BUNDLED_DIR, index?.included ?? []], [MARKET_DIR, index?.modules ?? []]] as const) {
      for (const entry of entries) {
        expect(entry.opsecNotice === true, `${entry.slug}: opsecNotice`).toBe(manifestFlag(dir, entry.slug, 'opsec_notice'))
        expect(entry.offline === true, `${entry.slug}: offline`).toBe(manifestFlag(dir, entry.slug, 'offline'))
        expect(entry.opsecNotice === true && entry.offline === true, entry.slug).toBe(false)
      }
    }
  })

  // La liste des sites de username_sites est générée ; les documents en citent le nombre.
  // Un site retiré (demande de retrait, relecture) change ce nombre : ce cas échoue tant
  // que les documents ne suivent pas (relecture finale : 158 → 151).
  it('les documents citent le nombre de sites de username_sites donné par l’index', () => {
    const total = index?.included.find((entry) => entry.slug === 'username_sites')?.domainsTotal
    expect(typeof total).toBe('number')
    const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf8')
    // Source de vérité : la liste générée du module (une ligne par site).
    const sites = read('cosint', 'modules', 'username_sites', 'SITES.md')
    expect(/Sites listés : \*\*(\d+)\*\*/.exec(sites)?.[1]).toBe(String(total))
    expect(sites.split('\n').filter((line) => /^\| \d+ \|/.test(line))).toHaveLength(total as number)
    const quotes: Array<[file: string[], patterns: RegExp[]]> = [
      [['README.md'], [/up on (\d+) public sites/, /sites, out of (\d+),/]],
      [['README.fr.md'], [/pseudo sur (\d+) sites publics/, /sites, parmi (\d+),/]],
      [['README.pl.md'], [/na (\d+) publicznych witrynach/, /spośród (\d+),/]],
      [['GUIDE.fr.md'], [/\*\*(\d+) sites publics\*\*/]],
      [['docs', 'MODULES.fr.md'], [/\*\*(\d+) sites publics\*\*/, /Oui \((\d+) sites\)/, /50 affichés sur (\d+)\)/, /\| (\d+) sites publics ;/]],
      [['docs', 'MARKET.fr.md'], [/`username_sites` : (\d+) sites\)/]],
      [['docs', 'ADDONS.fr.md'], [/pseudo sur\s+(\d+) sites/]],
      [['cosint', 'README.md'], [/\| (\d+) sites publics,/]],
      [['cosint', 'modules', 'username_sites', 'README.md'], [/sites publics \((\d+) dans/, /la liste validée en compte (\d+)\)/]],
      [['cosint', 'modules', 'username_sites', 'manifest.yaml'], [/sites publics \((\d+) au /]]
    ]
    for (const [file, patterns] of quotes) {
      const text = read(...file)
      for (const pattern of patterns) {
        const found = pattern.exec(text)
        expect(found, `${file.join('/')} : ${pattern.source}`).not.toBeNull()
        expect(found?.[1], `${file.join('/')} : ${pattern.source}`).toBe(String(total))
      }
    }
  })
})

describe('index — lecture de domainsTotal / opsecNotice / offline et report sur les éléments du Market', () => {
  const SHA = 'a'.repeat(64)
  const files = ['manifest.yaml', 'module.py', 'LEGAL.md'].map((path) => ({ path, size: 10, sha256: SHA }))
  const catalogEntry = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    slug: 'name_search',
    version: '1.0.0',
    kind: 'meta',
    targets: ['meta'],
    entityTypes: ['person'],
    name: { fr: 'Recherche par nom (candidats)', en: 'Name search (candidates)' },
    description: { fr: 'Description.', en: 'Description.' },
    notice: { fr: 'Notice.', en: 'Notice.' },
    author: 'COSINT',
    license: 'MIT',
    domains: ['example.org'],
    files,
    bytes: 30,
    digest: SHA,
    ...extra
  })
  const hosts = (n: number): string[] => Array.from({ length: n }, (_, i) => `d${i}.example.org`)
  const includedEntry = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    slug: 'username_sites',
    version: '1.0.0',
    kind: 'username',
    targets: ['username'],
    name: 'Username sites',
    description: 'Description.',
    author: 'COSINT',
    license: 'MIT',
    domains: hosts(50),
    ...extra
  })
  const parse = (modules: unknown[], included: unknown[]): ReturnType<typeof parseMarketIndex> =>
    parseMarketIndex(JSON.stringify({ schema: 1, modules, included }))
  const info = (extra: Partial<ModuleInfo>): ModuleInfo => ({
    slug: 'username_sites',
    name: 'Username sites',
    version: '1.0.0',
    kind: 'username',
    targets: ['username'],
    tier: 'bundled',
    state: 'declared',
    origin: 'bundled',
    description: '',
    author: 'COSINT',
    domains: [],
    issues: [],
    ...extra
  })
  const items = (
    modules: unknown[],
    included: unknown[],
    more: { installed?: ModuleInfo[]; records?: Array<{ slug: string; source: 'market' | 'import'; version: string; digest: string; installedAt: string }>; userDirs?: string[] } = {}
  ): MarketModuleItem[] => {
    const parsed = parse(modules, included)
    if (parsed === null) throw new Error('index d’essai refusé')
    return buildMarketItems({
      index: parsed,
      records: more.records ?? [],
      installed: more.installed ?? [],
      userDirs: more.userDirs ?? [],
      modifiedSlugs: []
    })
  }
  const record = { slug: 'name_search', source: 'market' as const, version: '1.0.0', digest: SHA, installedAt: '2026-11-01T00:00:00Z' }

  it('domainsTotal d’un module livré : lu (463 pour 50 listés) et recopié sur l’élément', () => {
    const parsed = parse([], [includedEntry({ domainsTotal: 463 })])
    expect(parsed?.included[0].domainsTotal).toBe(463)
    expect(parsed?.included[0].domains).toHaveLength(50)
    const [item] = items([], [includedEntry({ domainsTotal: 463 })])
    expect(item.domains).toHaveLength(50)
    expect(item.domainsTotal).toBe(463)
    // Égal au nombre listé : gardé tel quel (l'interface n'affiche alors rien).
    expect(items([], [includedEntry({ domainsTotal: 50 })])[0].domainsTotal).toBe(50)
  })

  it('domainsTotal inconnu, négatif, trop petit ou démesuré : ignoré, l’index reste accepté', () => {
    for (const bad of [undefined, null, -1, 49, 2001, 12.5, '463', true, [463]]) {
      const parsed = parse([], [includedEntry({ domainsTotal: bad })])
      expect(parsed, String(bad)).not.toBeNull()
      expect(parsed?.included[0], String(bad)).not.toHaveProperty('domainsTotal')
      expect(items([], [includedEntry({ domainsTotal: bad })])[0], String(bad)).not.toHaveProperty('domainsTotal')
    }
    // La clé snake_case de la liste du moteur n'est pas celle de l'index.
    expect(parse([], [includedEntry({ domains_total: 463 })])?.included[0]).not.toHaveProperty('domainsTotal')
    // Une entrée du catalogue (au plus 50 hôtes) n'a pas de total : clé ignorée.
    expect(parse([catalogEntry({ domainsTotal: 463 })], [])?.modules[0]).not.toHaveProperty('domainsTotal')
  })

  it('opsecNotice / offline : lus pour true seulement, dans les deux listes', () => {
    const parsed = parse([catalogEntry({ opsecNotice: true })], [includedEntry({ slug: 'phone_parse', offline: true })])
    expect(parsed?.modules[0].opsecNotice).toBe(true)
    expect(parsed?.modules[0]).not.toHaveProperty('offline')
    expect(parsed?.included[0].offline).toBe(true)
    expect(parsed?.included[0]).not.toHaveProperty('opsecNotice')
    for (const bad of [false, 'true', 1, null, undefined, {}]) {
      const other = parse([catalogEntry({ opsecNotice: bad, offline: bad })], [includedEntry({ opsecNotice: bad, offline: bad })])
      expect(other, String(bad)).not.toBeNull()
      for (const entry of [other?.modules[0], other?.included[0]]) {
        expect(entry, String(bad)).not.toHaveProperty('opsecNotice')
        expect(entry, String(bad)).not.toHaveProperty('offline')
      }
    }
    expect(parse([catalogEntry({ opsec_notice: true })], [])?.modules[0]).not.toHaveProperty('opsecNotice')
  })

  it('un module du catalogue peut viser une fiche personne (type de cible « meta »)', () => {
    expect(parse([catalogEntry()], [])?.modules[0].entityTypes).toEqual(['person'])
    expect(parse([catalogEntry({ kind: 'username', targets: ['username'] })], [])).toBeNull()
  })

  it('élément du Market : drapeaux du catalogue tant que le module n’est pas listé par le moteur', () => {
    const [available] = items([catalogEntry({ opsecNotice: true })], [])
    expect(available.state).toBe('available')
    expect(available.opsecNotice).toBe(true)
    expect(available).not.toHaveProperty('offline')
    const [plain] = items([catalogEntry()], [])
    expect(plain).not.toHaveProperty('opsecNotice')
    const [bundledOffline] = items([], [includedEntry({ slug: 'phone_parse', offline: true })])
    expect(bundledOffline.offline).toBe(true)
    // Installé mais Python pas prêt (liste du moteur vide) : valeur du catalogue.
    const [installedNoEngine] = items([catalogEntry({ opsecNotice: true })], [], { records: [record], userDirs: ['name_search'] })
    expect(installedNoEngine.state).toBe('installed')
    expect(installedNoEngine.opsecNotice).toBe(true)
  })

  it('élément du Market : pour un module installé, la valeur du module installé l’emporte', () => {
    const user = (extra: Partial<ModuleInfo>): ModuleInfo =>
      info({ slug: 'name_search', kind: 'meta', targets: ['meta'], tier: 'local', origin: 'user', ...extra })
    const more = (mod: ModuleInfo): Parameters<typeof items>[2] => ({ records: [record], userDirs: ['name_search'], installed: [mod] })
    // Catalogue sans drapeau, copie installée qui le demande : affiché.
    expect(items([catalogEntry()], [], more(user({ opsecNotice: true })))[0].opsecNotice).toBe(true)
    // Catalogue avec drapeau, copie installée (admise) sans : la copie installée gagne.
    expect(items([catalogEntry({ opsecNotice: true })], [], more(user({})))[0]).not.toHaveProperty('opsecNotice')
    // Copie installée REFUSÉE : elle ne s'exécute pas, on garde l'information du catalogue.
    expect(items([catalogEntry({ opsecNotice: true })], [], more(user({ state: 'refused' })))[0].opsecNotice).toBe(true)
    // Module livré : la liste du moteur gagne aussi.
    const [bundled] = items([], [includedEntry({ opsecNotice: true })], { installed: [info({ offline: true })] })
    expect(bundled.offline).toBe(true)
    expect(bundled).not.toHaveProperty('opsecNotice')
    // Une copie UTILISATEUR d'un slug livré ne décide pas pour le module livré.
    const [shadowed] = items([], [includedEntry({ opsecNotice: true })], { installed: [info({ origin: 'user', tier: 'local', offline: true })] })
    expect(shadowed.opsecNotice).toBe(true)
    expect(shadowed).not.toHaveProperty('offline')
  })

  it('module personnel : drapeaux et total pris dans la liste du moteur', () => {
    const perso = info({ slug: 'perso_mod', tier: 'local', origin: 'user', domains: hosts(3), domainsTotal: 120, opsecNotice: true })
    const [item] = items([], [], { installed: [perso], userDirs: ['perso_mod'] })
    expect(item.source).toBe('personal')
    expect(item.domainsTotal).toBe(120)
    expect(item.opsecNotice).toBe(true)
    const [bare] = items([], [], { userDirs: ['perso_mod'] })
    expect(bare).not.toHaveProperty('opsecNotice')
    expect(bare).not.toHaveProperty('offline')
    expect(bare).not.toHaveProperty('domainsTotal')
  })
})

describe('générateur Python — mêmes constantes que le contrat TypeScript', () => {
  const source = readFileSync(GENERATOR_PATH, 'utf8')

  it('LIMITS = MARKET_LIMITS', () => {
    expect(pythonDict(source, 'LIMITS')).toEqual({ ...MARKET_LIMITS })
  })

  it('ENTITY_TYPE_TO_KIND suit moduleRunKind, et couvre les deux tables', () => {
    const table = pythonDict(source, 'ENTITY_TYPE_TO_KIND')
    for (const [entityType, kind] of Object.entries(table)) {
      expect(moduleRunKind(entityType), entityType).toBe(kind)
    }
    for (const entityType of [...Object.keys(ENTITY_TYPE_TO_MODULE_KIND), ...Object.keys(MARKET_ENTITY_TYPE_TO_KIND)]) {
      expect(Object.hasOwn(table, entityType), entityType).toBe(true)
    }
    // Recherche par nom : une fiche personne mène au type de cible « meta », des deux côtés.
    expect(table['person']).toBe('meta')
    expect(MARKET_ENTITY_TYPE_TO_KIND['person']).toBe('meta')
  })

  it('extensions, fichiers nus, dossiers ignorés et types de cible identiques', () => {
    expect(pythonTuple(source, 'FILE_EXTENSIONS')).toEqual([...MARKET_FILE_EXTENSIONS])
    expect(pythonTuple(source, 'BARE_FILES')).toEqual([...MARKET_BARE_FILES])
    expect(pythonTuple(source, 'SKIPPED_DIRS')).toEqual([...MARKET_SKIPPED_DIRS])
    expect(pythonTuple(source, 'KINDS')).toEqual([...MODULE_KINDS])
    expect(pythonTuple(source, 'REPO_ONLY_DIRS')).toEqual(REPO_ONLY_DIRS)
  })

  it('même règle de slug', () => {
    expect(source).toContain(`MARKET_SLUG_RE = re.compile(r"${MARKET_SLUG_RE.source.replace(/\$$/, '\\Z')}")`)
  })
})

describe('empaquetage et fins de ligne', () => {
  it('electron-builder n’embarque ni tests ni fixtures des modules du Market', () => {
    const lines = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8').split(/\r?\n/).map((l) => l.trim())
    expect(lines).toContain("- '!market/*/tests{,/**}'")
    expect(lines).toContain("- '!market/*/fixtures{,/**}'")
    // Rien du dossier market n'est exclu en bloc : index.json et les modules sont livrés.
    expect(lines.some((l) => /^- '!\**\/?market(\{|\/\*\*|')/.test(l))).toBe(false)
  })

  // Un fichier listé dans l'index mais écarté par le filtre d'empaquetage manquerait à
  // l'application installée : toute installation du module échouerait (empreinte).
  const packagingExclusions = (): string[] => {
    const lines = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8').split(/\r?\n/).map((l) => l.trim())
    const start = lines.indexOf('- from: cosint')
    const end = lines.indexOf('- from: addons/locks')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    return lines.slice(start, end).flatMap((l) => {
      const match = /^- '!(.+)'$/.exec(l)
      return match ? [match[1]] : []
    })
  }
  const expandBraces = (glob: string): string[] => {
    const match = /\{([^}]*)\}/.exec(glob)
    if (!match) return [glob]
    const before = glob.slice(0, match.index)
    const after = glob.slice(match.index + match[0].length)
    return match[1].split(',').flatMap((alt) => expandBraces(`${before}${alt}${after}`))
  }
  const globToRegExp = (glob: string): RegExp => {
    let re = ''
    for (let i = 0; i < glob.length; ) {
      if (glob.startsWith('**/', i)) {
        re += '(?:.*/)?'
        i += 3
      } else if (glob.startsWith('**', i)) {
        re += '.*'
        i += 2
      } else if (glob[i] === '*') {
        re += '[^/]*'
        i += 1
      } else {
        re += glob[i].replace(/[.+^$()|[\]\\?]/g, '\\$&')
        i += 1
      }
    }
    return new RegExp(`^${re}$`)
  }
  const isPackaged = (relToCosint: string): boolean =>
    !packagingExclusions().some((glob) => expandBraces(glob).some((g) => globToRegExp(g).test(relToCosint)))

  it('le filtre d’empaquetage livre l’index et les fichiers installables, pas le reste', () => {
    expect(packagingExclusions().length).toBeGreaterThan(10)
    for (const rel of ['market/index.json', 'market/x/module.py', 'market/x/manifest.yaml', 'market/x/LEGAL.md',
      'market/x/README.md', 'market/x/data/liste.txt', 'market/x/market.json', 'modules/x/module.py']) {
      expect(isPackaged(rel), rel).toBe(true)
    }
    for (const rel of ['market/x/tests/test_x.py', 'market/x/fixtures/hit.html', 'market/x/config.yaml',
      'market/x/data/config.yaml', 'market/x/venv/a.py', 'market/x/x.egg-info/a.txt', 'market/x/last_login.html',
      'market/x/last_blocked_proxy.html', 'market/x/page_auth.html', 'tests/test_a.py', 'pyproject.toml']) {
      expect(isPackaged(rel), rel).toBe(false)
    }
  })

  it('chaque fichier listé dans l’index est réellement empaqueté', () => {
    for (const entry of index?.modules ?? []) {
      for (const file of entry.files) {
        expect(isPackaged(`market/${entry.slug}/${file.path}`), `${entry.slug}/${file.path}`).toBe(true)
      }
    }
  })

  it('le générateur refuse tout nom que le filtre d’empaquetage écarte à toute profondeur', () => {
    const unshipped = pythonTuple(readFileSync(GENERATOR_PATH, 'utf8'), 'UNSHIPPED_NAMES')
    const deep = packagingExclusions().filter((glob) => glob.startsWith('**/')).map((glob) => glob.slice(3).replace(/\{.*$/, ''))
    expect(deep.length).toBeGreaterThan(5)
    for (const name of deep) {
      // Déjà refusés ou ignorés par ailleurs : nom caché (segment en « . »), dossier
      // ignoré, extension hors de la liste admise.
      const extension = /^\*(\.[A-Za-z0-9]+)$/.exec(name)
      const handledElsewhere =
        name.startsWith('.') ||
        (MARKET_SKIPPED_DIRS as readonly string[]).includes(name) ||
        (extension !== null && !(MARKET_FILE_EXTENSIONS as readonly string[]).includes(extension[1]))
      if (!handledElsewhere) expect(unshipped, name).toContain(name)
    }
    // Ignorés par cosint/.gitignore : jamais dans le dépôt, donc jamais livrés.
    expect(unshipped).toContain('build')
    expect(unshipped).toContain('dist')
  })

  it('.gitattributes force LF sur cosint/market, fixtures exclues APRÈS (la dernière règle gagne)', () => {
    const lines = readFileSync(join(ROOT, '.gitattributes'), 'utf8').split(/\r?\n/).map((l) => l.trim())
    const lf = lines.indexOf('cosint/market/** text eol=lf')
    const fixtures = lines.indexOf('cosint/market/*/fixtures/** -text')
    expect(lf).toBeGreaterThanOrEqual(0)
    expect(fixtures).toBeGreaterThan(lf)
  })

  it('package.json expose la commande de régénération, sans nouvelle dépendance Python côté npm', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['market:index']).toBe('cd cosint && python -m cli.cosint market index')
  })
})
