/**
 * Market des modules — contrat partagé (src/shared/moduleMarket.ts).
 *
 * Verrouille :
 *  1. les validateurs de slug et de chemin (remontée, antislash, chemin absolu, lettre
 *     de lecteur, profondeur, extension) : ce sont eux qui bornent la copie d'un dossier ;
 *  2. la lecture TOUT OU RIEN de index.json (chaque limite, slugs en double, types
 *     d'entité inconnus ou hors des cibles) ;
 *  3. la comparaison de versions ;
 *  4. les cinq règles de buildMarketItems : un seul élément par slug, quel que soit le
 *     mélange catalogue / dossiers utilisateur / liste du moteur ;
 *  5. decorateModules : seule une trace Market + une entrée du catalogue donnent
 *     `source: 'market'` et des `entityTypes` ;
 *  6. pour un module livré : notice légale, licence des données et attribution lues dans
 *     l'index et transmises à la fiche (absentes = admises ; présentes et fausses = refus).
 */
import { describe, expect, it } from 'vitest'
import {
  MARKET_BARE_FILES,
  MARKET_ERROR_CODES,
  MARKET_FILE_EXTENSIONS,
  MARKET_LIMITS,
  MARKET_SKIPPED_DIRS,
  MARKET_SLUG_RE,
  buildMarketItems,
  compareVersions,
  decorateModules,
  isAllowedModuleFile,
  isMarketErrorCode,
  isMarketLang,
  isMarketSlug,
  isSafeModuleRelPath,
  marketText,
  parseMarketIndex,
  type MarketIndex,
  type MarketIndexEntry,
  type MarketIncludedEntry,
  type MarketModuleItem,
  type MarketRecord
} from '@shared/moduleMarket'
import { LINT_IDENTITY_LIMITS, modulesForEntity, type ModuleInfo } from '@shared/cosintModules'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

function catalogEntry(over: Partial<MarketIndexEntry> = {}): MarketIndexEntry {
  return {
    slug: 'rdap_ip',
    version: '1.0.0',
    kind: 'domain',
    targets: ['domain'],
    entityTypes: ['ip', 'domain_name'],
    name: { fr: 'RDAP IP', en: 'RDAP IP' },
    description: { fr: 'Titulaire d’une adresse IP.', en: 'Holder of an IP address.' },
    notice: { fr: 'Source : registres RDAP publics.', en: 'Source: public RDAP registries.', pl: 'Źródło: publiczne rejestry RDAP.' },
    author: 'COSINT',
    license: 'MIT',
    domains: ['rdap.org', 'dns.google'],
    files: [
      { path: 'LEGAL.md', size: 100, sha256: SHA_A },
      { path: 'manifest.yaml', size: 200, sha256: SHA_B },
      { path: 'module.py', size: 300, sha256: SHA_A }
    ],
    bytes: 600,
    digest: SHA_B,
    ...over
  }
}

function includedEntry(over: Partial<MarketIncludedEntry> = {}): MarketIncludedEntry {
  return {
    slug: 'github_profile',
    version: '1.0.0',
    kind: 'username',
    targets: ['username'],
    name: 'GitHub',
    description: 'Profil public GitHub.',
    author: 'COSINT',
    license: 'MIT',
    domains: ['api.github.com'],
    ...over
  }
}

function indexOf(modules: unknown[] = [catalogEntry()], included: unknown[] = [includedEntry()]): string {
  return JSON.stringify({ schema: 1, modules, included })
}

function userModule(over: Partial<ModuleInfo> = {}): ModuleInfo {
  return {
    slug: 'mon_module',
    name: 'Mon module',
    version: '0.1.0',
    kind: 'username',
    targets: ['username'],
    tier: 'local',
    state: 'declared',
    origin: 'user',
    description: 'Description locale',
    author: 'Moi',
    domains: ['example.org'],
    issues: [],
    source: 'personal',
    license: 'MIT',
    ...over
  }
}

function record(over: Partial<MarketRecord> = {}): MarketRecord {
  return { slug: 'rdap_ip', source: 'market', version: '1.0.0', digest: SHA_B, installedAt: '2026-11-10T00:00:00.000Z', ...over }
}

describe('constantes du contrat', () => {
  it('valeurs exactes du plan', () => {
    expect(MARKET_LIMITS).toEqual({
      maxIndexBytes: 524288,
      maxModules: 200,
      maxFiles: 64,
      maxFileBytes: 524288,
      maxModuleBytes: 2097152,
      maxDepth: 3,
      maxEntriesVisited: 500,
      maxSegmentLength: 64,
      maxNameLength: 200,
      maxDescriptionLength: 500,
      maxNoticeLength: 800,
      maxDomains: 50,
      maxTargets: 20,
      maxAuthorLength: 120,
      maxImportIssues: 50,
      maxIncludedNoticeLength: 2400,
      maxAttributionLength: 500
    })
    expect(MARKET_SLUG_RE.source).toBe('^[a-z][a-z0-9_]{2,39}$')
    expect([...MARKET_FILE_EXTENSIONS]).toEqual(['.py', '.yaml', '.yml', '.md', '.txt', '.json', '.html', '.htm', '.xml', '.csv'])
    expect([...MARKET_BARE_FILES]).toEqual(['LICENSE', 'NOTICE'])
    expect([...MARKET_SKIPPED_DIRS]).toEqual(['__pycache__', '.pytest_cache', '.git', '.venv', '.idea', '.vscode'])
    expect([...MARKET_ERROR_CODES]).toEqual([
      'invalid-request', 'market-unavailable', 'unknown-module', 'already-installed', 'not-installed',
      'up-to-date', 'slug-invalid', 'slug-bundled', 'slug-conflict', 'tier-refused', 'busy', 'cancelled',
      'declined', 'python-not-ready', 'source-invalid', 'too-many-files', 'too-large', 'too-deep',
      'forbidden-file', 'symlink', 'lint-failed', 'integrity', 'locked', 'io'
    ])
  })

  it('les plafonds de parseLintIdentity (cosintModules) sont ceux du Market', () => {
    expect(LINT_IDENTITY_LIMITS.maxDomains).toBe(MARKET_LIMITS.maxDomains)
    expect(LINT_IDENTITY_LIMITS.maxNameLength).toBe(MARKET_LIMITS.maxNameLength)
    expect(LINT_IDENTITY_LIMITS.maxAuthorLength).toBe(MARKET_LIMITS.maxAuthorLength)
  })
})

describe('isMarketSlug / isMarketLang / isMarketErrorCode', () => {
  it('slug : 3 à 40 caractères, minuscule en tête, jamais « all »', () => {
    for (const ok of ['abc', 'rdap_ip', 'btc_address', 'a23', `a${'b'.repeat(39)}`]) expect(isMarketSlug(ok), ok).toBe(true)
    for (const bad of [
      'ab', `a${'b'.repeat(40)}`, 'Rdap_ip', '1abc', '_abc', 'rdap-ip', 'rdap ip', 'rdap.ip', '../rdap', 'rdap/ip',
      'rdap\\ip', 'c:rdap', 'all', '', 'rdap_ip\n', ' rdap_ip', 'rdäp_ip'
    ]) {
      expect(isMarketSlug(bad), JSON.stringify(bad)).toBe(false)
    }
    for (const bad of [undefined, null, 42, ['rdap_ip'], { slug: 'rdap_ip' }]) expect(isMarketSlug(bad)).toBe(false)
  })

  it('langue et code d’erreur : valeurs de la liste seulement, clés propres', () => {
    for (const lang of ['fr', 'en', 'pl']) expect(isMarketLang(lang)).toBe(true)
    for (const bad of ['FR', 'de', '', 'constructor', '__proto__', undefined, null, 0, ['fr']]) expect(isMarketLang(bad)).toBe(false)
    for (const code of MARKET_ERROR_CODES) expect(isMarketErrorCode(code), code).toBe(true)
    for (const bad of ['', 'ok', 'BUSY', 'toString', 'constructor', undefined, null, 1]) expect(isMarketErrorCode(bad)).toBe(false)
  })
})

describe('isSafeModuleRelPath', () => {
  it('accepte les chemins relatifs POSIX jusqu’à trois segments', () => {
    for (const ok of ['module.py', 'manifest.yaml', 'LICENSE', 'tests/test_x.py', 'fixtures/a/b.json', 'data-1/x_y.z.txt', '_private.py']) {
      expect(isSafeModuleRelPath(ok), ok).toBe(true)
    }
  })

  it('refuse la remontée, l’antislash, le chemin absolu, la lettre de lecteur', () => {
    for (const bad of [
      '../module.py', 'a/../module.py', 'a/..', '..', '.', './module.py', 'a/./b.py',
      'a\\b.py', '..\\module.py', '\\module.py', '\\\\serveur\\partage\\x.py',
      '/abs/module.py', '/module.py', '//module.py',
      'C:/module.py', 'c:module.py', 'C:\\module.py', 'module.py:flux', 'a/b:c.py'
    ]) {
      expect(isSafeModuleRelPath(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  it('refuse la profondeur excessive, les segments vides, cachés, trop longs ou piégés', () => {
    expect(isSafeModuleRelPath('a/b/c.py')).toBe(true)
    expect(isSafeModuleRelPath('a/b/c/d.py')).toBe(false)
    for (const bad of [
      '', 'a//b.py', 'a/', 'a/b/', '.git/config', '.hidden.py', 'a/.env.txt', 'module.py.', 'dossier./x.py',
      'mod ule.py', 'module.py ', 'modülé.py', 'a\u0000.py', 'a\n.py', 'a*.py', 'a?.py', 'a|b.py', 'a<b>.py', '~x.py',
      'con', 'CON.py', 'nul.txt', 'aux/x.py', 'com1.json', 'LPT9.md'
    ]) {
      expect(isSafeModuleRelPath(bad), JSON.stringify(bad)).toBe(false)
    }
    expect(isSafeModuleRelPath(`${'a'.repeat(61)}.py`)).toBe(true) // 64 caractères
    expect(isSafeModuleRelPath(`${'a'.repeat(62)}.py`)).toBe(false) // 65 caractères
    expect(isSafeModuleRelPath(undefined as unknown as string)).toBe(false)
    expect(isSafeModuleRelPath(42 as unknown as string)).toBe(false)
  })
})

describe('isAllowedModuleFile', () => {
  it('extensions admises (casse ignorée) et fichiers nus', () => {
    for (const ok of [
      'module.py', 'manifest.yaml', 'x.yml', 'README.md', 'notes.txt', 'market.json', 'fixtures/hit.html', 'a.htm',
      'a.xml', 'a.csv', 'LICENSE', 'NOTICE', 'docs/LICENSE', 'MODULE.PY', 'Readme.MD', 'a.b.py'
    ]) {
      expect(isAllowedModuleFile(ok), ok).toBe(true)
    }
  })

  it('refuse tout le reste', () => {
    for (const bad of [
      'x.exe', 'x.dll', 'x.pyd', 'x.pyc', 'x.pyo', 'x.so', 'x.dylib', 'x.ps1', 'x.bat', 'x.cmd', 'x.sh', 'x.js', 'x.toml',
      'x.cfg', 'x.ini', 'x.lnk', 'x.zip', 'x.whl', 'x.py.exe', 'x.pyw', 'Makefile', 'license', 'LICENSE.exe', 'notice',
      '.py', 'tests/.py', 'x', 'x.', '', 'dossier/'
    ]) {
      expect(isAllowedModuleFile(bad), JSON.stringify(bad)).toBe(false)
    }
    expect(isAllowedModuleFile(undefined as unknown as string)).toBe(false)
  })
})

describe('compareVersions', () => {
  it('comparaison numérique pointée', () => {
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1)
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1)
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1)
    expect(compareVersions('0.1.0', '0.1.1')).toBe(-1)
    expect(compareVersions('1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.2.0.1', '1.2')).toBe(1)
    expect(compareVersions('10', '9')).toBe(1)
    expect(compareVersions(' 1.0.0 ', '1.0.0')).toBe(0)
  })

  it('pré-version sous la version finale ; métadonnées de build ignorées', () => {
    expect(compareVersions('1.0.0-rc1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0-rc1')).toBe(1)
    expect(compareVersions('1.0.1-rc1', '1.0.0')).toBe(1)
    expect(compareVersions('1.0.0+build5', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-a', '1.0.0-b')).toBe(0)
  })

  it('ne lève jamais : une partie illisible vaut 0', () => {
    expect(compareVersions('', '')).toBe(0)
    expect(compareVersions('abc', '0')).toBe(0)
    expect(compareVersions('1.x.3', '1.0.2')).toBe(1)
    expect(compareVersions('1.0.0', '')).toBe(1)
    expect(compareVersions(undefined as unknown as string, '1.0.0')).toBe(-1)
    expect(compareVersions('99999999999999999999', '1')).toBe(-1) // plus de 9 chiffres : illisible
  })
})

describe('marketText', () => {
  it('langue demandée, polonais absent → anglais', () => {
    const full = { fr: 'bonjour', en: 'hello', pl: 'cześć' }
    expect(marketText(full, 'fr')).toBe('bonjour')
    expect(marketText(full, 'en')).toBe('hello')
    expect(marketText(full, 'pl')).toBe('cześć')
    expect(marketText({ fr: 'bonjour', en: 'hello' }, 'pl')).toBe('hello')
    expect(marketText({ fr: 'bonjour', en: 'hello', pl: '' }, 'pl')).toBe('hello')
  })
})

describe('parseMarketIndex', () => {
  it('lit un index valide et ne recopie pas les clés inconnues', () => {
    const text = JSON.stringify({
      schema: 1,
      generated: 'ignoré',
      modules: [{ ...catalogEntry(), email: 'ignoré', extra: { a: 1 } }],
      included: [{ ...includedEntry(), path: '/ignoré' }, includedEntry({ slug: 'phone_parse', license: null, description: '', author: '' })]
    })
    const index = parseMarketIndex(text)
    expect(index).toEqual({
      schema: 1,
      modules: [catalogEntry()],
      included: [includedEntry(), includedEntry({ slug: 'phone_parse', license: null, description: '', author: '' })]
    })
    expect(index?.modules[0]).not.toHaveProperty('email')
    expect(index?.included[0]).not.toHaveProperty('path')
    expect(index).not.toHaveProperty('generated')
  })

  it('index vide admis (premier commit : aucun module, seulement les inclus)', () => {
    expect(parseMarketIndex(indexOf([], []))).toEqual({ schema: 1, modules: [], included: [] })
    expect(parseMarketIndex(indexOf([], [includedEntry()]))?.included).toHaveLength(1)
  })

  it('refuse ce qui n’est pas un index', () => {
    for (const bad of ['', 'bruit', '[]', 'null', '42', '{}', '{"schema":1}', '{"schema":1,"modules":[]}', '{"schema":1,"included":[]}']) {
      expect(parseMarketIndex(bad), bad).toBeNull()
    }
    expect(parseMarketIndex(JSON.stringify({ schema: 2, modules: [], included: [] }))).toBeNull()
    expect(parseMarketIndex(JSON.stringify({ schema: '1', modules: [], included: [] }))).toBeNull()
    expect(parseMarketIndex(JSON.stringify({ schema: 1, modules: {}, included: [] }))).toBeNull()
    expect(parseMarketIndex(undefined as unknown as string)).toBeNull()
  })

  it('tout ou rien : une seule entrée fausse annule tout l’index', () => {
    const good = catalogEntry()
    const bad = catalogEntry({ slug: 'gleif_lei', kind: 'nope' as never })
    expect(parseMarketIndex(indexOf([good, catalogEntry({ slug: 'gleif_lei' })]))?.modules).toHaveLength(2)
    expect(parseMarketIndex(indexOf([good, bad]))).toBeNull()
    expect(parseMarketIndex(indexOf([good, 'texte']))).toBeNull()
    expect(parseMarketIndex(indexOf([good, null]))).toBeNull()
    expect(parseMarketIndex(indexOf([good], [includedEntry(), { slug: 'x' }]))).toBeNull()
  })

  it('limite : taille du fichier', () => {
    const padded = JSON.stringify({ schema: 1, modules: [], included: [], pad: 'x'.repeat(MARKET_LIMITS.maxIndexBytes) })
    expect(parseMarketIndex(padded)).toBeNull()
  })

  it('limite : la taille du fichier se compte en OCTETS UTF-8, pas en caractères', () => {
    const withPad = (pad: string): string => JSON.stringify({ schema: 1, modules: [], included: [], pad })
    const overhead = withPad('').length
    // ASCII : exactement à la limite → lu ; un octet de plus → refusé.
    expect(parseMarketIndex(withPad('x'.repeat(MARKET_LIMITS.maxIndexBytes - overhead)))).not.toBeNull()
    expect(parseMarketIndex(withPad('x'.repeat(MARKET_LIMITS.maxIndexBytes - overhead + 1)))).toBeNull()
    // « é » = 2 octets : 300 000 caractères (sous la limite en caractères) pèsent 600 000 octets.
    const accented = withPad('é'.repeat(300000))
    expect(accented.length).toBeLessThan(MARKET_LIMITS.maxIndexBytes)
    expect(parseMarketIndex(accented)).toBeNull()
    // 2 octets par caractère, juste sous la limite → lu ; juste au-dessus → refusé.
    const half = Math.floor((MARKET_LIMITS.maxIndexBytes - overhead) / 2)
    expect(parseMarketIndex(withPad('é'.repeat(half)))).not.toBeNull()
    expect(parseMarketIndex(withPad('é'.repeat(half + 1)))).toBeNull()
    // « € » = 3 octets ; un caractère hors plan de base (paire de substitution) = 4 octets.
    expect(parseMarketIndex(withPad('€'.repeat(180000)))).toBeNull()
    expect(parseMarketIndex(withPad(String.fromCodePoint(0x1f600).repeat(140000)))).toBeNull()
    expect(parseMarketIndex(withPad(String.fromCodePoint(0x1f600).repeat(100000)))).not.toBeNull()
  })

  it('limite : nombre de modules (catalogue et inclus)', () => {
    const many = (n: number): MarketIndexEntry[] =>
      Array.from({ length: n }, (_, i) => catalogEntry({ slug: `mod_${i}` }))
    expect(parseMarketIndex(indexOf(many(MARKET_LIMITS.maxModules), []))?.modules).toHaveLength(MARKET_LIMITS.maxModules)
    expect(parseMarketIndex(indexOf(many(MARKET_LIMITS.maxModules + 1), []))).toBeNull()
    const inc = (n: number): MarketIncludedEntry[] => Array.from({ length: n }, (_, i) => includedEntry({ slug: `inc_${i}` }))
    expect(parseMarketIndex(indexOf([], inc(MARKET_LIMITS.maxModules)))?.included).toHaveLength(MARKET_LIMITS.maxModules)
    expect(parseMarketIndex(indexOf([], inc(MARKET_LIMITS.maxModules + 1)))).toBeNull()
  })

  it('limite : fichiers (nombre, taille unitaire, taille totale, chemins)', () => {
    type F = { path: string; size: number; sha256: string }
    const file = (i: number, size = 1): F => ({ path: `f${i}.py`, size, sha256: SHA_A })
    // Les trois fichiers obligatoires, de taille nulle pour ne pas peser dans les totaux.
    const required: F[] = ['LEGAL.md', 'manifest.yaml', 'module.py'].map((path) => ({ path, size: 0, sha256: SHA_A }))
    // `bytes` = somme des tailles numériques (contrôle séparé plus bas).
    const withFiles = (extra: unknown[]): string => {
      const files = [...required, ...extra]
      const bytes = files.reduce<number>((sum, f) => {
        const size = (f as { size?: unknown }).size
        return sum + (typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : 0)
      }, 0)
      return indexOf([{ ...catalogEntry(), files, bytes: Math.min(bytes, MARKET_LIMITS.maxModuleBytes) }])
    }
    const extras = (n: number): F[] => Array.from({ length: n }, (_, i) => file(i))
    expect(parseMarketIndex(withFiles([]))).not.toBeNull()
    expect(parseMarketIndex(withFiles(extras(MARKET_LIMITS.maxFiles - 3)))?.modules[0].files).toHaveLength(MARKET_LIMITS.maxFiles)
    expect(parseMarketIndex(withFiles(extras(MARKET_LIMITS.maxFiles - 2)))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...catalogEntry(), files: [], bytes: 0 }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...catalogEntry(), files: 'module.py', bytes: 0 }]))).toBeNull()
    expect(parseMarketIndex(withFiles([file(0, MARKET_LIMITS.maxFileBytes)]))).not.toBeNull()
    expect(parseMarketIndex(withFiles([file(0, MARKET_LIMITS.maxFileBytes + 1)]))).toBeNull()
    // 4 × 512 Kio = plafond du module ; un octet de plus le dépasse.
    const four = [0, 1, 2, 3].map((i) => file(i, MARKET_LIMITS.maxFileBytes))
    expect(parseMarketIndex(withFiles(four))?.modules[0].bytes).toBe(MARKET_LIMITS.maxModuleBytes)
    expect(parseMarketIndex(withFiles([...four, file(4, 1)]))).toBeNull()
    for (const size of [-1, 1.5, '1', null, Number.NaN]) expect(parseMarketIndex(withFiles([{ ...file(0), size }])), String(size)).toBeNull()
    const nul = String.fromCharCode(0)
    const backslash = String.fromCharCode(92)
    for (const path of [
      '../module.py', '/module.py', `a${backslash}b.py`, 'C:/x.py', 'a/b/c/d.py', 'x.exe', 'x.pyc', '.git/config', 'con.py', 'x.py.', 'x.py ',
      `x.py${nul}`, `x${nul}.py`, '', 42
    ]) {
      expect(parseMarketIndex(withFiles([{ ...file(0), path }])), JSON.stringify(path)).toBeNull()
    }
    for (const sha256 of ['', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64), `${'a'.repeat(64)} `, 42]) {
      expect(parseMarketIndex(withFiles([{ ...file(0), sha256 }])), String(sha256)).toBeNull()
    }
    // Même fichier deux fois, y compris à la casse près (un seul fichier sous Windows).
    expect(parseMarketIndex(withFiles([file(0), file(0)]))).toBeNull()
    expect(parseMarketIndex(withFiles([file(0), { ...file(0), path: 'F0.py' }]))).toBeNull()
    expect(parseMarketIndex(withFiles([{ ...file(0), path: 'Module.py' }]))).toBeNull()
  })

  it('fichiers obligatoires : manifest.yaml, module.py et LEGAL.md à la racine', () => {
    const all = catalogEntry().files
    for (const missing of ['manifest.yaml', 'module.py', 'LEGAL.md']) {
      const files = all.filter((f) => f.path !== missing)
      const bytes = files.reduce((sum, f) => sum + f.size, 0)
      expect(parseMarketIndex(indexOf([{ ...catalogEntry(), files, bytes }])), missing).toBeNull()
      // Le même nom dans un sous-dossier ne remplace pas le fichier de la racine.
      const moved = [...files, { path: `sub/${missing}`, size: 1, sha256: SHA_A }]
      expect(parseMarketIndex(indexOf([{ ...catalogEntry(), files: moved, bytes: bytes + 1 }])), `sub/${missing}`).toBeNull()
    }
    // Une seule entrée sans module.py annule aussi les entrées saines (tout ou rien).
    const broken = { ...catalogEntry({ slug: 'gleif_lei' }), files: all.filter((f) => f.path !== 'module.py'), bytes: 300 }
    expect(parseMarketIndex(indexOf([catalogEntry(), broken]))).toBeNull()
  })

  it('limite : octets et empreinte du module', () => {
    const base = catalogEntry()
    expect(parseMarketIndex(indexOf([base]))?.modules[0].bytes).toBe(600)
    // `bytes` doit être la somme exacte des tailles listées (600 ici).
    for (const bytes of [599, 601, 0, MARKET_LIMITS.maxModuleBytes, MARKET_LIMITS.maxModuleBytes + 1, -1, 0.5, '600', null, undefined]) {
      expect(parseMarketIndex(indexOf([{ ...base, bytes }])), String(bytes)).toBeNull()
    }
    for (const digest of ['', 'abc', 'Z'.repeat(64), 42, undefined]) {
      expect(parseMarketIndex(indexOf([{ ...base, digest }])), String(digest)).toBeNull()
    }
  })

  it('limite : textes (nom, description, notice), auteur, licence, version', () => {
    const base = catalogEntry()
    const L = MARKET_LIMITS
    const text = (n: number): { fr: string; en: string } => ({ fr: 'x'.repeat(n), en: 'y'.repeat(n) })
    expect(parseMarketIndex(indexOf([{ ...base, name: text(L.maxNameLength) }]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, name: text(L.maxNameLength + 1) }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, description: text(L.maxDescriptionLength) }]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, description: text(L.maxDescriptionLength + 1) }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, notice: text(L.maxNoticeLength) }]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, notice: text(L.maxNoticeLength + 1) }]))).toBeNull()
    // Le polonais, quand il est fourni, obéit à la même limite.
    expect(parseMarketIndex(indexOf([{ ...base, notice: { ...text(10), pl: 'z'.repeat(L.maxNoticeLength + 1) } }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, notice: { ...text(10), pl: 42 } }]))).toBeNull()
    for (const name of [{ fr: 'x' }, { en: 'x' }, { fr: '', en: 'x' }, { fr: '   ', en: 'x' }, { fr: 1, en: 'x' }, 'x', null, ['x', 'y'], { fr: 'a\nb', en: 'x' }]) {
      expect(parseMarketIndex(indexOf([{ ...base, name }])), JSON.stringify(name)).toBeNull()
    }
    // Saut de ligne admis dans une notice, pas les autres caractères de contrôle.
    expect(parseMarketIndex(indexOf([{ ...base, notice: { fr: 'a\nb', en: 'c\nd' } }]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, notice: { fr: 'a\u0007b', en: 'c' } }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, author: 'a'.repeat(L.maxAuthorLength) }]))).not.toBeNull()
    for (const author of ['a'.repeat(L.maxAuthorLength + 1), '', 42, null, { name: 'COSINT' }]) {
      expect(parseMarketIndex(indexOf([{ ...base, author }])), String(author)).toBeNull()
    }
    for (const license of ['', 'x'.repeat(65), null, 42]) expect(parseMarketIndex(indexOf([{ ...base, license }])), String(license)).toBeNull()
    for (const version of ['', 'v'.repeat(65), 1, null, '1.0\n']) expect(parseMarketIndex(indexOf([{ ...base, version }])), String(version)).toBeNull()
  })

  it('limite : domaines et cibles', () => {
    const base = catalogEntry()
    const hosts = (n: number): string[] => Array.from({ length: n }, (_, i) => `h${i}.example.org`)
    expect(parseMarketIndex(indexOf([{ ...base, domains: hosts(MARKET_LIMITS.maxDomains) }]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, domains: hosts(MARKET_LIMITS.maxDomains + 1) }]))).toBeNull()
    expect(parseMarketIndex(indexOf([{ ...base, domains: [] }]))).not.toBeNull()
    for (const domains of [['https://rdap.org'], ['rdap.org/x'], ['a b.org'], [''], [42], ['-x.org'], ['x.org.'], 'rdap.org', null, [`${'a'.repeat(254)}`]]) {
      expect(parseMarketIndex(indexOf([{ ...base, domains }])), JSON.stringify(domains)).toBeNull()
    }
    for (const targets of [[], ['nope'], ['domain', 'domain'], 'domain', null, Array.from({ length: MARKET_LIMITS.maxTargets + 1 }, () => 'domain')]) {
      expect(parseMarketIndex(indexOf([{ ...base, targets }])), JSON.stringify(targets)).toBeNull()
    }
    for (const slug of ['ab', 'Rdap', '../x', 'all', `a${'b'.repeat(40)}`, 42, null]) {
      expect(parseMarketIndex(indexOf([{ ...base, slug }])), String(slug)).toBeNull()
    }
  })

  it('slugs en double : dans le catalogue, dans les inclus, ou entre les deux listes', () => {
    expect(parseMarketIndex(indexOf([catalogEntry(), catalogEntry()]))).toBeNull()
    expect(parseMarketIndex(indexOf([], [includedEntry(), includedEntry()]))).toBeNull()
    expect(parseMarketIndex(indexOf([catalogEntry({ slug: 'github_profile' })], [includedEntry()]))).toBeNull()
    expect(parseMarketIndex(indexOf([catalogEntry()], [includedEntry({ slug: 'rdap_ip' })]))).toBeNull()
  })

  it('entityTypes : identifiant inconnu, ou type de cible absent de targets', () => {
    const base = catalogEntry()
    const ok = (entityTypes: unknown, targets: unknown = ['domain']): boolean =>
      parseMarketIndex(indexOf([{ ...base, entityTypes, targets }])) !== null
    expect(ok([])).toBe(true)
    expect(ok(['ip'])).toBe(true)
    expect(ok(['ip', 'domain_name', 'website'])).toBe(true)
    expect(ok(['company', 'institution', 'unique_identifier', 'address', 'city', 'wallet'], ['meta'])).toBe(true)
    // Inconnus.
    for (const id of ['person', 'note', 'custom:ip', 'IP', '', 'constructor', '__proto__', 'toString']) expect(ok([id]), id).toBe(false)
    expect(ok([42])).toBe(false)
    expect(ok('ip')).toBe(false)
    expect(ok(null)).toBe(false)
    expect(ok(undefined)).toBe(false)
    expect(ok(['ip', 'ip'])).toBe(false)
    // Connus, mais leur type de cible n'est pas accepté par le module.
    expect(ok(['company'])).toBe(false) // company → meta, cibles = [domain]
    expect(ok(['ip'], ['meta'])).toBe(false) // ip → domain
    expect(ok(['username'], ['domain'])).toBe(false)
    expect(ok(['ip', 'company'], ['domain', 'meta'])).toBe(true)
    expect(ok(Array.from({ length: MARKET_LIMITS.maxTargets + 1 }, () => 'ip'))).toBe(false)
  })

  it('inclus : slug du moteur admis (2 caractères), licence nulle admise, reste borné', () => {
    expect(parseMarketIndex(indexOf([], [includedEntry({ slug: 'ab' })]))).not.toBeNull()
    expect(parseMarketIndex(indexOf([], [includedEntry({ license: null })]))?.included[0].license).toBeNull()
    const { license: _omitted, ...withoutLicense } = includedEntry()
    void _omitted
    expect(parseMarketIndex(indexOf([], [withoutLicense]))?.included[0].license).toBeNull()
    for (const over of [
      { slug: 'Bad' }, { slug: 'all' }, { kind: 'nope' }, { targets: ['nope'] }, { name: '' }, { name: 'x'.repeat(201) },
      { description: 'x'.repeat(501) }, { description: 42 }, { author: 'x'.repeat(121) }, { license: '' }, { license: 42 },
      { domains: ['a b'] }, { version: '' }
    ]) {
      expect(parseMarketIndex(indexOf([], [{ ...includedEntry(), ...over }])), JSON.stringify(over)).toBeNull()
    }
  })
})

describe('modules livrés : notice, licence des données et attribution', () => {
  // Notice : paragraphes séparés par un seul saut de ligne. Attribution : une ligne par langue.
  const NOTICE = {
    fr: 'Pages publiques seulement.\nVous restez responsable de l’usage (RGPD).',
    en: 'Public pages only.\nYou remain responsible for how you use them (GDPR).',
    pl: 'Tylko publiczne strony.\nOdpowiedzialność za użycie spoczywa na Tobie (RODO).'
  }
  const ATTRIBUTION = {
    fr: 'Données : Exemple, licence libre.',
    en: 'Data: Example, open licence.',
    pl: 'Dane: Przykład, wolna licencja.'
  }
  const SHORT = { fr: 'a', en: 'b' }
  const withData = (over: Partial<MarketIncludedEntry> = {}): MarketIncludedEntry =>
    includedEntry({ notice: NOTICE, dataLicense: 'CC-BY-SA-4.0', dataAttribution: ATTRIBUTION, ...over })
  /** Index à un seul module livré, avec des valeurs libres (même hors contrat). */
  const parseIncluded = (over: Record<string, unknown>): MarketIndex | null =>
    parseMarketIndex(indexOf([], [{ ...includedEntry(), ...over }]))

  it('lit les trois clés à l’identique, polonais compris', () => {
    expect(parseMarketIndex(indexOf([], [withData()]))?.included[0]).toEqual(withData())
    // Sans polonais, la clé `pl` n’est pas inventée.
    const noPl = withData({ notice: SHORT, dataAttribution: SHORT })
    const read = parseMarketIndex(indexOf([], [noPl]))?.included[0]
    expect(read).toEqual(noPl)
    expect(read?.notice).not.toHaveProperty('pl')
    expect(read?.dataAttribution).not.toHaveProperty('pl')
  })

  it('clés absentes : admises, et aucune n’est ajoutée à l’entrée lue', () => {
    const read = parseIncluded({})?.included[0]
    expect(read).toBeDefined()
    for (const key of ['notice', 'dataLicense', 'dataAttribution']) expect(read, key).not.toHaveProperty(key)
  })

  it('chaque clé est indépendante, sauf l’attribution qui exige la licence des données', () => {
    const noticeOnly = parseIncluded({ notice: SHORT })?.included[0]
    expect(noticeOnly?.notice).toEqual(SHORT)
    expect(noticeOnly).not.toHaveProperty('dataLicense')
    // Licence seule (cas CC0) : pas d’attribution.
    const licenseOnly = parseIncluded({ dataLicense: 'CC0-1.0' })?.included[0]
    expect(licenseOnly?.dataLicense).toBe('CC0-1.0')
    expect(licenseOnly).not.toHaveProperty('dataAttribution')
    expect(licenseOnly).not.toHaveProperty('notice')
    // La licence des données ne touche pas à la licence du code.
    expect(licenseOnly?.license).toBe('MIT')
    expect(parseIncluded({ dataAttribution: SHORT })).toBeNull()
  })

  it('limites propres : notice de 2 400 caractères, attribution de 500, licence de 64', () => {
    const L = MARKET_LIMITS
    const texts = (n: number): { fr: string; en: string; pl: string } => ({ fr: 'x'.repeat(n), en: 'y'.repeat(n), pl: 'z'.repeat(n) })
    // Deux paragraphes : le saut de ligne est admis dans la notice.
    expect(parseIncluded({ notice: { fr: 'Un.\nDeux.', en: 'One.\nTwo.' } })?.included[0].notice?.fr).toBe('Un.\nDeux.')
    // Bien au-delà des 800 caractères d’une notice du catalogue.
    expect(parseIncluded({ notice: texts(L.maxIncludedNoticeLength) })).not.toBeNull()
    expect(parseIncluded({ notice: texts(L.maxIncludedNoticeLength + 1) })).toBeNull()
    expect(parseIncluded({ dataLicense: 'x'.repeat(64) })).not.toBeNull()
    expect(parseIncluded({ dataLicense: 'x'.repeat(65) })).toBeNull()
    expect(parseIncluded({ dataLicense: 'CC0-1.0', dataAttribution: texts(L.maxAttributionLength) })).not.toBeNull()
    expect(parseIncluded({ dataLicense: 'CC0-1.0', dataAttribution: texts(L.maxAttributionLength + 1) })).toBeNull()
    // « Licence Ouverte 1.0 » n’a pas d’identifiant SPDX : un nom avec espaces est admis.
    const open = 'Licence Ouverte 1.0 (Etalab)'
    expect(parseIncluded({ dataLicense: open })?.included[0].dataLicense).toBe(open)
  })

  it('présente et invalide : l’index ENTIER est refusé', () => {
    const L = MARKET_LIMITS
    const bell = String.fromCharCode(7)
    const carriageReturn = String.fromCharCode(13)
    const refused: Array<[string, Record<string, unknown>]> = [
      ['notice : chaîne', { notice: 'texte' }],
      ['notice : null', { notice: null }],
      ['notice : sans en', { notice: { fr: 'a' } }],
      ['notice : en vide', { notice: { fr: 'a', en: '' } }],
      ['notice : fr trop long', { notice: { fr: 'x'.repeat(L.maxIncludedNoticeLength + 1), en: 'b' } }],
      ['notice : caractère de contrôle', { notice: { fr: `a${bell}b`, en: 'c' } }],
      ['notice : retour chariot', { notice: { fr: `a${carriageReturn}\nb`, en: 'c' } }],
      ['notice : pl non texte', { notice: { ...SHORT, pl: 42 } }],
      ['licence : vide', { dataLicense: '' }],
      ['licence : trop longue', { dataLicense: 'x'.repeat(65) }],
      ['licence : nombre', { dataLicense: 42 }],
      ['licence : null', { dataLicense: null }],
      ['licence : deux lignes', { dataLicense: 'CC0\n1.0' }],
      ['attribution : chaîne', { dataLicense: 'CC0-1.0', dataAttribution: 'texte' }],
      ['attribution : null', { dataLicense: 'CC0-1.0', dataAttribution: null }],
      ['attribution : sans en', { dataLicense: 'CC0-1.0', dataAttribution: { fr: 'a' } }],
      ['attribution : trop longue', { dataLicense: 'CC0-1.0', dataAttribution: { fr: 'x'.repeat(L.maxAttributionLength + 1), en: 'b' } }],
      ['attribution : saut de ligne', { dataLicense: 'CC0-1.0', dataAttribution: { fr: 'a\nb', en: 'c' } }],
      ['attribution : pl non texte', { dataLicense: 'CC0-1.0', dataAttribution: { ...SHORT, pl: 42 } }],
      ['attribution sans licence', { dataAttribution: SHORT }]
    ]
    // Témoin : la même liste, avec une entrée saine, est lue.
    const parseAll = (over: Record<string, unknown>): MarketIndex | null =>
      parseMarketIndex(indexOf([catalogEntry()], [includedEntry({ slug: 'phone_parse' }), { ...includedEntry(), ...over }]))
    expect(parseAll({ notice: SHORT, dataLicense: 'CC0-1.0', dataAttribution: SHORT })).not.toBeNull()
    for (const [label, over] of refused) expect(parseAll(over), label).toBeNull()
  })

  it('clés en snake_case ignorées ; sur un module du catalogue, les clés des données sont ignorées', () => {
    const snake = parseIncluded({ data_license: 'CC0-1.0', data_attribution: SHORT, legal_notice: SHORT })?.included[0]
    expect(snake).toEqual(includedEntry())
    for (const key of ['notice', 'dataLicense', 'dataAttribution', 'data_license', 'data_attribution', 'legal_notice']) {
      expect(snake, key).not.toHaveProperty(key)
    }
    for (const extra of [{ dataLicense: 'CC-BY-SA-4.0', dataAttribution: ATTRIBUTION }, { dataLicense: 42 }, { dataAttribution: null }]) {
      const read = parseMarketIndex(indexOf([{ ...catalogEntry(), ...extra }], []))?.modules[0]
      expect(read, JSON.stringify(extra)).toBeDefined()
      expect(read, JSON.stringify(extra)).not.toHaveProperty('dataLicense')
      expect(read, JSON.stringify(extra)).not.toHaveProperty('dataAttribution')
    }
  })

  it('fiche : un module livré porte sa notice, la licence de ses données et l’attribution, en copies', () => {
    const parsed = parseMarketIndex(indexOf([catalogEntry()], [withData({ slug: 'username_sites' })]))
    if (parsed === null) throw new Error('index d’essai refusé')
    const entry = parsed.included[0]
    const items = buildMarketItems({ index: parsed, records: [], installed: [], userDirs: [], modifiedSlugs: [] })
    const item = items.find((i) => i.slug === 'username_sites')
    expect(item?.license).toBe('MIT')
    expect(item?.dataLicense).toBe('CC-BY-SA-4.0')
    expect(item?.notice).toEqual(NOTICE)
    expect(item?.dataAttribution).toEqual(ATTRIBUTION)
    expect(item?.notice).not.toBe(entry.notice)
    expect(item?.dataAttribution).not.toBe(entry.dataAttribution)
  })

  it('fiche : rien n’est inventé quand l’index ne donne rien', () => {
    const [item] = buildMarketItems({
      index: { schema: 1, modules: [], included: [includedEntry()] },
      records: [],
      installed: [],
      userDirs: [],
      modifiedSlugs: []
    })
    expect(item.notice).toBeNull()
    expect(item).not.toHaveProperty('dataLicense')
    expect(item).not.toHaveProperty('dataAttribution')
  })

  it('fiche : les modules du Market et les modules personnels n’ont ni licence des données ni attribution', () => {
    const index: MarketIndex = { schema: 1, modules: [catalogEntry()], included: [withData({ slug: 'username_sites' })] }
    const base = { index, installed: [], modifiedSlugs: [] }
    const available = buildMarketItems({ ...base, records: [], userDirs: ['mon_module'] })
    const installed = buildMarketItems({ ...base, records: [record()], userDirs: ['rdap_ip'] })
    const others = [...available, ...installed].filter((i) => i.source !== 'bundled')
    expect(others.map((i) => [i.slug, i.state])).toEqual([
      ['rdap_ip', 'available'],
      ['mon_module', 'personal'],
      ['rdap_ip', 'installed']
    ])
    for (const item of others) {
      expect(item, item.slug).not.toHaveProperty('dataLicense')
      expect(item, item.slug).not.toHaveProperty('dataAttribution')
    }
  })
})

describe('buildMarketItems', () => {
  const index: MarketIndex = {
    schema: 1,
    modules: [
      catalogEntry(),
      catalogEntry({ slug: 'gleif_lei', kind: 'meta', targets: ['meta'], entityTypes: ['company'], version: '1.2.0' }),
      catalogEntry({ slug: 'btc_address', kind: 'meta', targets: ['meta'], entityTypes: ['wallet'], version: '1.10.0' }),
      catalogEntry({ slug: 'npm_maintainer', kind: 'username', targets: ['username'], entityTypes: [] })
    ],
    included: [includedEntry(), includedEntry({ slug: 'phone_parse', kind: 'phone', targets: ['phone'], license: null, author: '' })]
  }
  const build = (over: Partial<Parameters<typeof buildMarketItems>[0]> = {}): MarketModuleItem[] =>
    buildMarketItems({ index, records: [], installed: [], userDirs: [], modifiedSlugs: [], ...over })
  const bySlug = (items: MarketModuleItem[], slug: string): MarketModuleItem => {
    const found = items.filter((i) => i.slug === slug)
    expect(found, slug).toHaveLength(1)
    return found[0]
  }
  const expectUnique = (items: MarketModuleItem[]): void => {
    expect(new Set(items.map((i) => i.slug)).size).toBe(items.length)
  }

  it('règle 1 : modules livrés « included », non supprimables, texte recopié en fr et en', () => {
    const items = build()
    expect(bySlug(items, 'github_profile')).toEqual({
      slug: 'github_profile',
      source: 'bundled',
      state: 'included',
      name: { fr: 'GitHub', en: 'GitHub' },
      description: { fr: 'Profil public GitHub.', en: 'Profil public GitHub.' },
      notice: null,
      version: '1.0.0',
      catalogVersion: null,
      kind: 'username',
      targets: ['username'],
      entityTypes: [],
      domains: ['api.github.com'],
      author: 'COSINT',
      license: 'MIT',
      bytes: null,
      integrity: null,
      removable: false
    })
    const phone = bySlug(items, 'phone_parse')
    expect([phone.license, phone.author]).toEqual([null, null])
  })

  it('règle 3 : sans trace ni dossier, un module du catalogue est « available »', () => {
    const items = build()
    expect(items).toHaveLength(6)
    expectUnique(items)
    expect(bySlug(items, 'rdap_ip')).toEqual({
      slug: 'rdap_ip',
      source: 'market',
      state: 'available',
      name: { fr: 'RDAP IP', en: 'RDAP IP' },
      description: { fr: 'Titulaire d’une adresse IP.', en: 'Holder of an IP address.' },
      notice: { fr: 'Source : registres RDAP publics.', en: 'Source: public RDAP registries.', pl: 'Źródło: publiczne rejestry RDAP.' },
      version: null,
      catalogVersion: '1.0.0',
      kind: 'domain',
      targets: ['domain'],
      entityTypes: ['ip', 'domain_name'],
      domains: ['rdap.org', 'dns.google'],
      author: 'COSINT',
      license: 'MIT',
      bytes: 600,
      integrity: null,
      removable: false
    })
    expect(items.filter((i) => i.state === 'available').map((i) => i.slug)).toEqual(['rdap_ip', 'gleif_lei', 'btc_address', 'npm_maintainer'])
  })

  it('règle 2 : installé, mise à jour disponible, modifié', () => {
    const items = build({
      records: [
        record(),
        record({ slug: 'gleif_lei', version: '1.1.0' }),
        record({ slug: 'btc_address', version: '1.9.0' }),
        record({ slug: 'npm_maintainer', version: '0.9.0' })
      ],
      userDirs: ['rdap_ip', 'gleif_lei', 'btc_address', 'npm_maintainer'],
      installed: [userModule({ slug: 'rdap_ip' }), userModule({ slug: 'gleif_lei' })],
      modifiedSlugs: ['npm_maintainer']
    })
    expectUnique(items)
    expect(items).toHaveLength(6)
    const rdap = bySlug(items, 'rdap_ip')
    expect([rdap.source, rdap.state, rdap.version, rdap.catalogVersion, rdap.integrity, rdap.removable]).toEqual([
      'market', 'installed', '1.0.0', '1.0.0', 'verified', true
    ])
    // Le texte vient du catalogue, pas de la liste du moteur.
    expect(rdap.name.fr).toBe('RDAP IP')
    const gleif = bySlug(items, 'gleif_lei')
    expect([gleif.state, gleif.version, gleif.catalogVersion]).toEqual(['update', '1.1.0', '1.2.0'])
    // 1.10.0 > 1.9.0 : comparaison numérique, pas alphabétique.
    expect(bySlug(items, 'btc_address').state).toBe('update')
    // « modifié » l'emporte sur « mise à jour ».
    const npm = bySlug(items, 'npm_maintainer')
    expect([npm.state, npm.integrity, npm.removable]).toEqual(['modified', 'modified', true])
  })

  it('règle 2 : une trace plus récente que le catalogue reste « installed »', () => {
    const items = build({ records: [record({ version: '2.0.0' })], userDirs: ['rdap_ip'] })
    expect(bySlug(items, 'rdap_ip').state).toBe('installed')
  })

  it('règle 4 : dossier personnel détaillé par la liste du moteur', () => {
    const items = build({
      userDirs: ['mon_module'],
      installed: [userModule(), userModule({ slug: 'github_profile', origin: 'bundled', source: 'bundled' })],
      records: [record({ slug: 'mon_module', source: 'import', version: '0.1.0' })]
    })
    expectUnique(items)
    expect(bySlug(items, 'mon_module')).toEqual({
      slug: 'mon_module',
      source: 'personal',
      state: 'personal',
      name: { fr: 'Mon module', en: 'Mon module' },
      description: { fr: 'Description locale', en: 'Description locale' },
      notice: null,
      version: '0.1.0',
      catalogVersion: null,
      kind: 'username',
      targets: ['username'],
      entityTypes: [],
      domains: ['example.org'],
      author: 'Moi',
      license: 'MIT',
      bytes: null,
      integrity: null,
      removable: true
    })
  })

  it('règle 4 : sans Python, un dossier personnel est listé par son nom, kind null', () => {
    const items = build({ userDirs: ['mon_module', 'autre_module'], records: [record({ slug: 'autre_module', source: 'import', version: '3.1.0' })] })
    const mine = bySlug(items, 'mon_module')
    expect([mine.name, mine.kind, mine.version, mine.targets, mine.author, mine.license, mine.removable]).toEqual([
      { fr: 'mon_module', en: 'mon_module' }, null, null, [], null, null, true
    ])
    // La version de la trace d'import sert de repli.
    expect(bySlug(items, 'autre_module').version).toBe('3.1.0')
  })

  it('règle 4 : conflit avec un slug du catalogue — un seul élément, personnel, catalogVersion renseigné', () => {
    // Dossier « rdap_ip » posé à la main : aucune trace Market.
    const items = build({ userDirs: ['rdap_ip'], installed: [userModule({ slug: 'rdap_ip', name: 'Ma copie', version: '0.0.1' })] })
    expectUnique(items)
    expect(items).toHaveLength(6)
    const item = bySlug(items, 'rdap_ip')
    expect([item.source, item.state, item.version, item.catalogVersion, item.removable, item.name.fr, item.notice]).toEqual([
      'personal', 'personal', '0.0.1', '1.0.0', true, 'Ma copie', null
    ])
    // Une trace d'IMPORT ne vaut pas installation Market.
    const imported = build({ userDirs: ['rdap_ip'], records: [record({ source: 'import' })] })
    expect(bySlug(imported, 'rdap_ip').source).toBe('personal')
    expect(bySlug(imported, 'rdap_ip').catalogVersion).toBe('1.0.0')
    // Les modules personnels ordinaires n'ont pas de catalogVersion.
    expect(bySlug(build({ userDirs: ['mon_module'] }), 'mon_module').catalogVersion).toBeNull()
  })

  it('règle 1 : un dossier utilisateur portant un slug livré ne produit aucun second élément', () => {
    const items = build({
      userDirs: ['github_profile'],
      // parseModuleList fait gagner le module livré ; même une entrée « user » résiduelle est ignorée.
      installed: [userModule({ slug: 'github_profile', origin: 'bundled' }), userModule({ slug: 'phone_parse', origin: 'user' })],
      records: [record({ slug: 'github_profile', source: 'import' })]
    })
    expectUnique(items)
    expect(items).toHaveLength(6)
    const gh = bySlug(items, 'github_profile')
    expect([gh.source, gh.state, gh.removable]).toEqual(['bundled', 'included', false])
    expect(bySlug(items, 'phone_parse').source).toBe('bundled')
  })

  it('règle 5 : module personnel hors d’un dossier à son nom — listé, non supprimable', () => {
    // Le dossier s'appelle « collection », il contient le module « niche_module ».
    const items = build({
      userDirs: ['collection'],
      installed: [userModule({ slug: 'niche_module', name: 'Niché' }), userModule({ slug: 'mon_module' })]
    })
    expectUnique(items)
    const nested = bySlug(items, 'niche_module')
    expect([nested.source, nested.state, nested.removable, nested.name.fr, nested.kind]).toEqual(['personal', 'personal', false, 'Niché', 'username'])
    expect(bySlug(items, 'mon_module').removable).toBe(false)
    // Le dossier lui-même (manifest.yaml à sa racine) reste un élément supprimable, sans détails.
    const folder = bySlug(items, 'collection')
    expect([folder.removable, folder.kind]).toEqual([true, null])
  })

  it('aucun doublon, quel que soit le mélange', () => {
    const items = build({
      records: [record(), record(), record({ slug: 'gleif_lei', source: 'import' }), record({ slug: 'inconnu_au_catalogue' })],
      userDirs: ['rdap_ip', 'rdap_ip', 'gleif_lei', 'mon_module', 'mon_module', 'github_profile', 'Pas-Un-Slug', '..', ''],
      installed: [
        userModule({ slug: 'rdap_ip' }), userModule({ slug: 'gleif_lei' }), userModule(), userModule(),
        userModule({ slug: 'niche_module' }), userModule({ slug: 'niche_module' }),
        userModule({ slug: 'btc_address', origin: 'bundled' })
      ],
      modifiedSlugs: ['rdap_ip', 'rdap_ip', 'absent']
    })
    expectUnique(items)
    expect(items.map((i) => [i.slug, i.state]).sort()).toEqual(
      [
        ['github_profile', 'included'], ['phone_parse', 'included'], ['rdap_ip', 'modified'], ['gleif_lei', 'personal'],
        ['btc_address', 'available'], ['npm_maintainer', 'available'], ['mon_module', 'personal'], ['niche_module', 'personal']
      ].sort()
    )
    // Un nom de dossier qui n'est pas un slug n'est jamais listé.
    expect(items.some((i) => i.slug === 'Pas-Un-Slug' || i.slug === '..' || i.slug === '')).toBe(false)
  })

  it('ne partage aucun tableau avec l’index (une copie par élément)', () => {
    const items = build()
    bySlug(items, 'rdap_ip').entityTypes.push('company')
    bySlug(items, 'rdap_ip').name.fr = 'changé'
    bySlug(items, 'github_profile').targets.push('meta')
    expect(index.modules[0].entityTypes).toEqual(['ip', 'domain_name'])
    expect(index.modules[0].name.fr).toBe('RDAP IP')
    expect(index.included[0].targets).toEqual(['username'])
  })

  it('index vide : seuls les modules personnels', () => {
    const items = buildMarketItems({
      index: { schema: 1, modules: [], included: [] },
      records: [],
      installed: [userModule()],
      userDirs: ['mon_module'],
      modifiedSlugs: []
    })
    expect(items.map((i) => [i.slug, i.state])).toEqual([['mon_module', 'personal']])
  })
})

describe('decorateModules', () => {
  const index: MarketIndex = { schema: 1, modules: [catalogEntry()], included: [includedEntry()] }
  const bundled = userModule({ slug: 'github_profile', origin: 'bundled', tier: 'bundled', source: undefined })
  const installedMarket = userModule({ slug: 'rdap_ip', kind: 'domain', targets: ['domain'], source: 'personal' })
  const personal = userModule({ source: undefined })

  it('trace Market + entrée du catalogue → source « market » et entityTypes du catalogue', () => {
    const out = decorateModules([bundled, installedMarket, personal], index, [record()])
    expect(out.map((m) => [m.slug, m.source, m.entityTypes])).toEqual([
      ['github_profile', 'bundled', undefined],
      ['rdap_ip', 'market', ['ip', 'domain_name']],
      ['mon_module', 'personal', undefined]
    ])
    // Effet attendu : proposé sur une IP, alors que la table de base l'ignore.
    expect(modulesForEntity(out, 'ip').map((m) => m.slug)).toEqual(['rdap_ip'])
    expect(modulesForEntity([bundled, installedMarket, personal], 'ip')).toEqual([])
  })

  it('ne modifie ni les objets reçus ni l’index', () => {
    const out = decorateModules([installedMarket], index, [record()])
    expect(out[0]).not.toBe(installedMarket)
    expect(installedMarket.source).toBe('personal')
    expect(installedMarket).not.toHaveProperty('entityTypes')
    out[0].entityTypes?.push('company')
    expect(index.modules[0].entityTypes).toEqual(['ip', 'domain_name'])
  })

  it('sans trace Market, sans catalogue ou pour un module livré : valeurs par défaut', () => {
    const src = (mods: ModuleInfo[], idx: MarketIndex | null, recs: MarketRecord[]): Array<string | undefined> =>
      decorateModules(mods, idx, recs).map((m) => m.source)
    expect(src([installedMarket], index, [])).toEqual(['personal'])
    expect(src([installedMarket], index, [record({ source: 'import' })])).toEqual(['personal'])
    expect(src([installedMarket], null, [record()])).toEqual(['personal'])
    expect(src([installedMarket], { schema: 1, modules: [], included: [] }, [record()])).toEqual(['personal'])
    // Une trace portant le slug d'un module LIVRÉ ne le fait jamais passer pour un module du Market.
    const shadow = userModule({ slug: 'rdap_ip', origin: 'bundled', source: undefined })
    expect(src([shadow], index, [record()])).toEqual(['bundled'])
    // Une source « market » déjà posée mais sans trace retombe sur l'origine.
    expect(src([userModule({ slug: 'rdap_ip', source: 'market' })], index, [])).toEqual(['personal'])
    expect(decorateModules([], index, [record()])).toEqual([])
  })

  it('un module importé n’a pas d’entityTypes : il suit la règle de base', () => {
    const importedMeta = userModule({ slug: 'perso_meta', kind: 'meta', targets: ['meta'] })
    const out = decorateModules([importedMeta], index, [record({ slug: 'perso_meta', source: 'import' })])
    expect(out[0]).not.toHaveProperty('entityTypes')
    expect(modulesForEntity(out, 'company')).toEqual([])
  })
})
