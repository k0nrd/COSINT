/**
 * v2.0 — Catalogue des add-ons (src/shared/addonCatalog.ts) : invariants de TOUTES
 * les entrées, construction d'argv, validation des cibles et des requêtes, verrous
 * pip, motifs de sortie, registre des analyseurs et rapport final.
 *
 * Une entrée `stub: true` (provisoire) saute les seuls contrôles d'empreinte/URL
 * (it.todo) ; tout le reste est exigé dès maintenant.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ADDON_CATALOG,
  ADDON_IDS,
  ADDON_LANGS,
  ADDON_LIMITS,
  ADDON_PLACEHOLDERS,
  addonById,
  addonBySlug,
  addonConsentMaterial,
  addonEntryProblems,
  addonPythonPrefix,
  addonSourceRequirementText,
  addonTargetError,
  addonsForEntityType,
  buildAddonArgv,
  buildAddonPipArgv,
  buildAddonSourcePipArgv,
  isAllowedSourceUrl,
  isSafeHomeFilePath,
  buildAddonVersionCheckArgv,
  checkLockText,
  compileOutputPattern,
  hasAddonPrefix,
  isAddonSlug,
  lockSubsetText,
  normalizeAddonSeedTarget,
  normalizeAddonTarget,
  normalizeLockText,
  sniffImageExtension,
  validateAddonImageRunRequest,
  validateAddonRunRequest,
  type AddonCatalogEntry
} from '../src/shared/addonCatalog'
import { ADDON_PARSERS, addonRunVerdict, buildAddonReport, runAddonParser } from '../src/shared/addonParsers'
import { MODULE_KINDS, MODULE_LIMITS, SLUG_RE, isValidSlug, validateLookupRequest } from '../src/shared/cosintModules'

const LOCKS = join(__dirname, '..', 'addons', 'locks')
const SHA256_RE = /^[0-9a-f]{64}$/

function entry(id: string): AddonCatalogEntry {
  const e = addonById(id)
  if (!e) throw new Error(`entrée absente : ${id}`)
  return e
}

function lockDigest(text: string): string {
  return createHash('sha256').update(normalizeLockText(text), 'utf8').digest('hex')
}

describe('catalogue — structure', () => {
  it('contient exactement les 8 add-ons décidés, ids et slugs uniques', () => {
    expect(ADDON_CATALOG.map((e) => e.id).sort()).toEqual([...ADDON_IDS].sort())
    expect(ADDON_CATALOG).toHaveLength(8)
    expect(new Set(ADDON_CATALOG.map((e) => e.id)).size).toBe(8)
    expect(new Set(ADDON_CATALOG.map((e) => e.slug)).size).toBe(8)
  })

  it('D10 : PhoneInfoga est retiré du catalogue (aucune fiche, aucune exécution)', () => {
    expect((ADDON_IDS as readonly string[]).includes('phoneinfoga')).toBe(false)
    expect(Object.hasOwn(ADDON_PARSERS, 'phoneinfoga')).toBe(false)
    expect(addonById('phoneinfoga')).toBeNull()
    expect(addonBySlug('addon_phoneinfoga')).toBeNull()
    expect(isAddonSlug('addon_phoneinfoga')).toBe(false)
    expect(validateAddonRunRequest({ id: 'phoneinfoga', target: '+33612345678', kind: 'phone' })).toEqual({
      ok: false,
      error: 'invalid-request'
    })
  })

  it('un analyseur enregistré par add-on', () => {
    for (const id of ADDON_IDS) expect(typeof ADDON_PARSERS[id]).toBe('function')
  })

  it('recherche par id / slug (clés propres, préfixe réservé)', () => {
    expect(addonById('sherlock')?.slug).toBe('addon_sherlock')
    expect(addonBySlug('addon_maigret')?.id).toBe('maigret')
    expect(addonById('__proto__')).toBeNull()
    expect(addonById('constructor')).toBeNull()
    expect(addonBySlug('addon___proto__')).toBeNull()
    expect(addonBySlug('sherlock')).toBeNull()
    expect(isAddonSlug('addon_nope')).toBe(false)
    expect(hasAddonPrefix('addon_nope')).toBe(true)
    // Les slugs d'add-on passent la validation existante de modules:lookup.
    for (const e of ADDON_CATALOG) expect(isValidSlug(e.slug)).toBe(true)
    expect(validateLookupRequest({ target: 'x', kind: 'username', modules: ['addon_sherlock'] })).not.toBeNull()
  })

  it('add-ons proposés par type d’entité', () => {
    const ids = (t: string): string[] => addonsForEntityType(t).map((e) => e.id).sort()
    expect(ids('username')).toEqual(['instaloader', 'maigret', 'sherlock'])
    expect(ids('email_address')).toEqual(['holehe'])
    expect(ids('domain_name')).toEqual(['dnstwist', 'subfinder', 'theharvester'])
    expect(ids('phone_number')).toEqual([])
    expect(ids('image')).toEqual(['exiftool'])
    expect(ids('account_profile')).toEqual(['instaloader'])
    expect(ids('custom:x')).toEqual([])
  })
})

describe.each(ADDON_CATALOG.map((e) => [e.id, e] as const))('entrée %s', (id, e) => {
  it('respecte tous les invariants (addonEntryProblems vide)', () => {
    expect(addonEntryProblems(e)).toEqual([])
  })

  it('id / slug / version / dépôt', () => {
    expect(e.id).toMatch(/^[a-z][a-z0-9]{1,23}$/)
    expect(e.slug).toBe(`addon_${id}`)
    expect(e.slug).toMatch(SLUG_RE)
    expect(e.repo).toMatch(/^https:\/\//)
  })

  it('argv : marqueurs en élément ENTIER, aucun métacaractère de shell', () => {
    for (const a of e.argv) {
      if ((ADDON_PLACEHOLDERS as readonly string[]).includes(a)) continue
      expect(a).not.toMatch(/[{}]/)
      expect(a).not.toMatch(/[;&|`$<>\n\r\0]/)
    }
    if (e.input === 'text') {
      expect(e.argv.filter((a) => a === '{target}')).toHaveLength(1)
      expect(e.argv).not.toContain('{inputFile}')
      if (e.targetEndOfOptions) expect(e.argv[e.argv.indexOf('{target}') - 1]).toBe('--')
    } else {
      expect(e.argv).toContain('{inputFile}')
      expect(e.argv).not.toContain('{target}')
    }
  })

  it('délai, plafonds, entrées', () => {
    expect(e.timeoutMs).toBeLessThanOrEqual(ADDON_LIMITS.maxTimeoutMs)
    expect(e.timeoutMs).toBeGreaterThanOrEqual(10_000)
    expect(e.maxFindings).toBeLessThanOrEqual(MODULE_LIMITS.maxFindingsPerRun)
    for (const k of e.inputs) expect(MODULE_KINDS).toContain(k)
    for (const f of e.output.files) {
      expect(compileOutputPattern(f.pattern)).not.toBeNull()
      expect(f.maxBytes).toBeLessThanOrEqual(ADDON_LIMITS.maxOutputFileBytes)
    }
  })

  it('risque, contacts et avis dans les 3 langues', () => {
    expect(['passive', 'active', 'intrusive']).toContain(e.risk)
    for (const l of ADDON_LANGS) {
      expect(e.contacts[l].trim().length).toBeGreaterThan(0)
      expect(e.notice[l].trim().length).toBeGreaterThanOrEqual(40)
    }
  })

  if (e.install.type === 'pip') {
    const install = e.install
    it('pip : point d’entrée, exigence = distribution==version, verrou nommé <id>.txt', () => {
      expect(addonPythonPrefix(install.entry)).not.toBeNull()
      expect(install.requirement).toBe(`${install.distribution}==${e.version}`)
      expect(install.lockFile).toBe(`${id}.txt`)
    })
    if (e.stub) {
      it.todo(`pip : verrou addons/locks/${id}.txt + lockSha256 (entrée encore provisoire)`)
    } else {
      it('pip : verrou présent, empreinte = lockSha256, contenu conforme, exigence épinglée', () => {
        const file = join(LOCKS, install.lockFile)
        expect(existsSync(file)).toBe(true)
        const text = readFileSync(file, 'utf8')
        expect(install.lockSha256).toMatch(SHA256_RE)
        expect(lockDigest(text)).toBe(install.lockSha256)
        const check = checkLockText(text)
        expect(check).toMatchObject({ ok: true })
        if (check.ok) {
          const norm = install.distribution.toLowerCase().replace(/[._-]+/g, '-')
          if (install.source) {
            // Archive source épinglée : l'outil N'EST PAS dans le verrou, son backend y est.
            expect(check.packages.map((p) => p.name)).not.toContain(norm)
            expect(install.source.url).toMatch(/^https:\/\//)
            expect(install.source.sha256).toMatch(SHA256_RE)
            expect(lockSubsetText(text, install.source.buildRequires)).not.toBeNull()
          } else {
            expect(check.packages).toContainEqual(expect.objectContaining({ name: norm, version: e.version }))
          }
          // Exception sdist : paquets ET backend de construction présents dans le verrou.
          if (install.sdist) {
            const names = check.packages.map((p) => p.name)
            for (const n of [...install.sdist.packages, ...install.sdist.buildRequires]) expect(names).toContain(n)
            expect(lockSubsetText(text, install.sdist.buildRequires)).not.toBeNull()
          }
        }
        expect(text).not.toMatch(/^\s*-e\s|git\+|:\/\//m)
      })
    }
  } else {
    const install = e.install
    it('binaire : Windows x64 et Linux x64 déclarés, exe relatif sûr', () => {
      expect(Object.keys(install.assets).sort()).toEqual(['linux-x64', 'win32-x64'])
      for (const asset of Object.values(install.assets)) {
        expect(asset.exe).not.toMatch(/(^|\/)\.\.(\/|$)|^\/|\\|^[A-Za-z]:/)
      }
    })
    if (e.stub) {
      it.todo(`binaire : URLs https épinglées + sha256 des assets (entrée encore provisoire)`)
    } else {
      it('binaire : URLs https et sha256 hex de 64', () => {
        for (const asset of Object.values(install.assets)) {
          expect(asset.url).toMatch(/^https:\/\//)
          expect(asset.sha256).toMatch(SHA256_RE)
        }
      })
    }
  }
})

describe('règles propres à certains outils', () => {
  it('sherlock : --local obligatoire (liste de sites figée, jamais téléchargée)', () => {
    expect(entry('sherlock').argv).toContain('--local')
  })

  it('holehe : intrusif, sans récupération de mot de passe (-NP)', () => {
    const h = entry('holehe')
    expect(h.risk).toBe('intrusive')
    expect(h.argv).toContain('-NP')
  })

  it('instaloader : jamais de connexion ni de cookies', () => {
    const argv = entry('instaloader').argv
    for (const a of argv) expect(a).not.toMatch(/^(-l|--login|--sessionfile|--load-cookies|-f)$/)
  })

  it('theharvester : Python ≥ 3.14', () => {
    const t = entry('theharvester').install
    expect(t.type === 'pip' && t.python.min).toEqual([3, 14])
  })

  it('aucune entrée provisoire (stub) dans le catalogue', () => {
    expect(ADDON_CATALOG.filter((x) => x.stub).map((x) => x.id)).toEqual([])
  })
})

describe('archive source épinglée (install.source)', () => {
  const sha = 'a'.repeat(64)
  it('argv pip : sans index, sans dépendance, sans isolation, empreintes exigées', () => {
    const argv = buildAddonSourcePipArgv('/s/source.req.txt')
    expect(argv).toEqual(expect.arrayContaining(['--require-hashes', '--no-deps', '--no-index', '--no-build-isolation']))
    expect(argv.slice(-2)).toEqual(['-r', '/s/source.req.txt'])
    expect(argv.some((a) => a.startsWith('--index-url') || a.startsWith('--extra-index') || a === '--pre')).toBe(false)
  })

  it('exigence générée : file:/// + .tar.gz + empreinte, sinon null', () => {
    expect(addonSourceRequirementText('theHarvester', 'file:///C:/u/a%20b/src/x.tar.gz', sha)).toBe(
      `theHarvester @ file:///C:/u/a%20b/src/x.tar.gz --hash=sha256:${sha}\n`
    )
    expect(addonSourceRequirementText('theHarvester', 'https://evil/x.tar.gz', sha)).toBeNull()
    expect(addonSourceRequirementText('theHarvester', 'file:///C:/a b/x.tar.gz', sha)).toBeNull()
    expect(addonSourceRequirementText('theHarvester', 'file:///C:/x.tar.gz\n-e .', sha)).toBeNull()
    expect(addonSourceRequirementText('theHarvester', 'file:///C:/x.zip', sha)).toBeNull()
    expect(addonSourceRequirementText('theHarvester', 'file:///C:/x.tar.gz', 'zz')).toBeNull()
    expect(addonSourceRequirementText('a b', 'file:///C:/x.tar.gz', sha)).toBeNull()
  })

  it('hôtes admis : GitHub (https, sans identifiants ni port)', () => {
    expect(isAllowedSourceUrl('https://codeload.github.com/o/r/tar.gz/refs/tags/1.0')).toBe(true)
    expect(isAllowedSourceUrl('https://github.com/o/r/archive/refs/tags/1.0.tar.gz')).toBe(true)
    expect(isAllowedSourceUrl('http://codeload.github.com/o/r/tar.gz/1.0')).toBe(false)
    expect(isAllowedSourceUrl('https://github.com.evil.net/x.tar.gz')).toBe(false)
    expect(isAllowedSourceUrl('https://u:p@github.com/x.tar.gz')).toBe(false)
    expect(isAllowedSourceUrl('https://github.com:8443/x.tar.gz')).toBe(false)
  })

  it('invariants : URL, empreinte, plafond, backend, borne haute de Python', () => {
    const base = entry('theharvester')
    const pip = base.install
    if (pip.type !== 'pip' || !pip.source) throw new Error('source attendue')
    const src = pip.source
    const withSource = (source: object, python?: object): AddonCatalogEntry =>
      ({
        ...base,
        install: { ...pip, source: { ...src, ...source }, ...(python ? { python } : {}) }
      }) as AddonCatalogEntry
    expect(addonEntryProblems(base)).toEqual([])
    expect(addonEntryProblems(withSource({ url: 'https://example.com/x.tar.gz' }))).toContain('pip.source.url')
    expect(addonEntryProblems(withSource({ sha256: 'x' }))).toContain('pip.source.sha256')
    expect(addonEntryProblems(withSource({ maxBytes: ADDON_LIMITS.maxSourceArchiveBytes + 1 }))).toContain('pip.source.maxBytes')
    expect(addonEntryProblems(withSource({ buildRequires: [] }))).toContain('pip.source.buildRequires')
    expect(addonEntryProblems(withSource({}, { min: [3, 14], maxExclusive: null }))).toContain('pip.source.maxExclusive')
  })

  it('theHarvester : HOME par exécution + configuration fixe sans clé ni proxy', () => {
    const th = entry('theharvester')
    expect(th.ephemeralHome).toBe(true)
    const files = new Map((th.homeFiles ?? []).map((f) => [f.path, f.text]))
    expect([...files.keys()].sort()).toEqual(['.theHarvester/api-keys.yaml', '.theHarvester/proxies.yaml'])
    const keys = files.get('.theHarvester/api-keys.yaml') as string
    expect(keys.startsWith('apikeys:\n')).toBe(true)
    // Toutes les valeurs sont vides : chaque ligne est « nom: » sans rien après.
    for (const line of keys.split('\n').filter((l) => l !== '')) expect(line).toMatch(/^ *[A-Za-z]+:$/)
    // Mêmes fournisseurs que Core._API_KEY_FIELDS (4.11.1), dont hackertarget (lu même avec -q).
    const providers = keys.split('\n').filter((l) => /^ {2}[A-Za-z]+:$/.test(l)).map((l) => l.trim().slice(0, -1))
    expect(providers).toHaveLength(36)
    expect(providers).toEqual(expect.arrayContaining(['hackertarget', 'censys', 'fofa', 'tomba', 'zoomeye', 'shodan']))
    expect(keys).toMatch(/^ {2}censys:\n {4}id:\n {4}secret:\n/m)
    expect(files.get('.theHarvester/proxies.yaml')).toBe('http: []\nsocks5: []\n')
    // Les autres add-ons gardent leur HOME persistant (sessions, caches).
    expect(ADDON_CATALOG.filter((e) => e.ephemeralHome || e.homeFiles).map((e) => e.id)).toEqual(['theharvester'])
  })

  it('invariants homeFiles : ephemeralHome exigé, chemins relatifs sûrs, contenu borné sans NUL', () => {
    const base = entry('theharvester')
    const withFiles = (homeFiles: Array<{ path: string; text: string }>, ephemeral = true): AddonCatalogEntry =>
      ({ ...base, ephemeralHome: ephemeral ? true : undefined, homeFiles }) as AddonCatalogEntry
    expect(addonEntryProblems(withFiles([{ path: '.x/a.yaml', text: 'a' }]))).toEqual([])
    expect(addonEntryProblems(withFiles([{ path: '.x/a.yaml', text: 'a' }], false))).toContain('homeFiles.ephemeralHome')
    expect(addonEntryProblems(withFiles([]))).toContain('homeFiles.count')
    for (const bad of ['../a', '/etc/a', 'C:/a', 'a\\b', 'a//b', './a', 'a/..', 'CON', 'a/nul.txt', 'a.', 'a b', '']) {
      expect(isSafeHomeFilePath(bad)).toBe(false)
      expect(addonEntryProblems(withFiles([{ path: bad, text: 'a' }]))).toContain(`homeFiles.path:${bad}`)
    }
    expect(addonEntryProblems(withFiles([{ path: 'a', text: 'x' }, { path: 'A', text: 'y' }]))).toContain('homeFiles.path:A')
    expect(addonEntryProblems(withFiles([{ path: 'a', text: `x${String.fromCharCode(0)}` }]))).toContain('homeFiles.text:a')
    expect(addonEntryProblems(withFiles([{ path: 'a', text: 'x'.repeat(ADDON_LIMITS.maxHomeFileBytes + 1) }]))).toContain(
      'homeFiles.text:a'
    )
  })

  it('exiftool : entrée imageBytes, aucune cible texte', () => {
    const x = entry('exiftool')
    expect(x.input).toBe('imageBytes')
    expect(x.targetRule).toBe('none')
  })
})

describe('buildAddonArgv', () => {
  it('substitue chaque marqueur par un élément entier (cible hostile intacte, jamais interprétée)', () => {
    const argv = buildAddonArgv(entry('sherlock'), { target: '-rf', outDir: '/tmp/out' })
    expect(argv).not.toBeNull()
    expect(argv?.slice(-2)).toEqual(['--', '-rf'])
    expect(argv).toContain('/tmp/out')
  })

  it('cible commençant par « - » refusée si l’outil n’accepte pas « -- »', () => {
    expect(buildAddonArgv(entry('subfinder'), { target: '-x.com', outDir: '/o' })).toBeNull()
    expect(buildAddonArgv(entry('subfinder'), { target: 'example.com', outDir: '/o' })?.slice(-2)).toEqual([
      '-d',
      'example.com'
    ])
  })

  it('imageBytes : {inputFile} requis', () => {
    const x = entry('exiftool')
    expect(buildAddonArgv(x, { outDir: '/o' })).toBeNull()
    expect(buildAddonArgv(x, { outDir: '/o', inputFile: '/i/input.jpg' })?.at(-1)).toBe('/i/input.jpg')
  })

  it('refuse un gabarit avec marqueur partiel ou sans « -- »', () => {
    const base = entry('sherlock')
    expect(buildAddonArgv({ ...base, argv: ['--out={outDir}', '--', '{target}'] }, { target: 'a', outDir: '/o' })).toBeNull()
    expect(buildAddonArgv({ ...base, argv: ['{target}'] }, { target: 'a', outDir: '/o' })).toBeNull()
    expect(buildAddonArgv({ ...base, argv: ['--', 'x{target}'] }, { target: 'a', outDir: '/o' })).toBeNull()
  })

  it('préfixes Python fixes (-I -X utf8)', () => {
    expect(addonPythonPrefix({ module: 'sherlock_project' })).toEqual(['-I', '-X', 'utf8', '-m', 'sherlock_project'])
    expect(addonPythonPrefix({ callable: { module: 'holehe.core', func: 'main' } })).toEqual([
      '-I',
      '-X',
      'utf8',
      '-c',
      'import sys;from holehe.core import main;sys.exit(main())'
    ])
    expect(addonPythonPrefix({ module: 'os;import x' })).toBeNull()
    expect(addonPythonPrefix({ callable: { module: 'a', func: 'b()' } })).toBeNull()
  })

  it('préfixe { code } : lanceur fixe borné, sans NUL ni CR', () => {
    expect(addonPythonPrefix({ code: 'import sys\nprint(1)' })).toEqual(['-I', '-X', 'utf8', '-c', 'import sys\nprint(1)'])
    expect(addonPythonPrefix({ code: '' })).toBeNull()
    expect(addonPythonPrefix({ code: '   ' })).toBeNull()
    expect(addonPythonPrefix({ code: 'a\0b' })).toBeNull()
    expect(addonPythonPrefix({ code: 'a\r\nb' })).toBeNull()
    expect(addonPythonPrefix({ code: 'x'.repeat(ADDON_LIMITS.maxRunnerCodeLength + 1) })).toBeNull()
  })

  it('pip : --require-hashes --no-deps --only-binary TOUJOURS ; exception sdist nominative', () => {
    const argv = buildAddonPipArgv('/s/lock.txt')
    expect(argv).toEqual(expect.arrayContaining(['--require-hashes', '--no-deps', '--only-binary=:all:', '--no-cache-dir']))
    expect(argv?.slice(-2)).toEqual(['-r', '/s/lock.txt'])
    expect(argv).not.toContain('--no-build-isolation')
    expect(argv?.some((a) => a.startsWith('--no-binary'))).toBe(false)
    const sdist = buildAddonPipArgv('/s/lock.txt', ['holehe'])
    expect(sdist).toEqual(expect.arrayContaining(['--only-binary=:all:', '--no-binary=holehe', '--no-build-isolation']))
    expect(sdist?.slice(-2)).toEqual(['-r', '/s/lock.txt'])
    // Nom hostile : jamais une option pip.
    expect(buildAddonPipArgv('/s/lock.txt', [':all:'])).toBeNull()
    expect(buildAddonPipArgv('/s/lock.txt', ['a,--index-url=x'])).toBeNull()
    expect(buildAddonVersionCheckArgv("x');import os;('")).toBeNull()
    expect(buildAddonVersionCheckArgv('sherlock-project')?.at(-1)).toContain("m.version('sherlock-project')")
  })
})

describe('validation des cibles', () => {
  const user = entry('sherlock')
  it('username', () => {
    expect(normalizeAddonTarget(user, '  john_doe ')).toEqual({ ok: true, value: 'john_doe' })
    expect(addonTargetError(user, 'jöhn.doe-1')).toBeNull()
    expect(addonTargetError(user, '-rf')).toBeNull() // transmis après « -- »
    expect(addonTargetError(user, '{?}')).toBe('invalid-format')
    expect(addonTargetError(user, '../etc')).toBe('invalid-format')
    expect(addonTargetError(user, 'a/b')).toBe('invalid-format')
    expect(addonTargetError(user, 'a b')).toBe('invalid-format')
    expect(addonTargetError(user, '.hidden')).toBe('invalid-format')
    expect(addonTargetError(user, 'CON')).toBe('reserved-name')
    expect(addonTargetError(user, 'nul.txt')).toBe('reserved-name')
    expect(addonTargetError(user, 'a\u0000b')).toBe('control-chars')
    expect(addonTargetError(user, 'a\u202eb')).toBe('control-chars')
    expect(addonTargetError(user, 'x'.repeat(65))).toBe('invalid-format')
    expect(addonTargetError(user, 'x'.repeat(300))).toBe('too-long')
    expect(addonTargetError(user, '')).toBe('empty')
    expect(addonTargetError(user, 42)).toBe('not-text')
  })

  it('email', () => {
    const h = entry('holehe')
    expect(normalizeAddonTarget(h, 'John.Doe+x@Example.COM')).toEqual({ ok: true, value: 'John.Doe+x@example.com' })
    expect(addonTargetError(h, 'a/b@example.com')).toBe('invalid-format')
    expect(addonTargetError(h, 'nobody')).toBe('invalid-format')
    expect(addonTargetError(h, 'a@b')).toBe('invalid-format')
  })

  it('domain', () => {
    const s = entry('subfinder')
    expect(normalizeAddonTarget(s, 'Example.COM.')).toEqual({ ok: true, value: 'example.com' })
    expect(addonTargetError(s, 'xn--bcher-kva.de')).toBeNull()
    expect(addonTargetError(s, 'https://example.com')).toBe('invalid-format')
    expect(addonTargetError(s, '-x.com')).toBe('invalid-format')
    expect(addonTargetError(s, 'localhost')).toBe('invalid-format')
  })

  it('phone (E.164)', () => {
    // Aucun add-on du catalogue n'utilise la règle 'phone' en 2.0 (PhoneInfoga retiré,
    // D10) : elle reste générique, testée sur une entrée synthétique.
    const p: AddonCatalogEntry = { ...entry('holehe'), targetRule: 'phone', inputs: ['phone'] }
    expect(normalizeAddonTarget(p, '+33 6 12 34 56 78')).toEqual({ ok: true, value: '+33612345678' })
    expect(normalizeAddonTarget(p, '0033 (6) 12-34-56-78')).toEqual({ ok: true, value: '+33612345678' })
    expect(addonTargetError(p, '0612345678')).toBe('invalid-format')
    expect(addonTargetError(p, '+1;rm')).toBe('invalid-format')
  })

  it('instagram (URL et @ acceptés)', () => {
    const i = entry('instaloader')
    expect(normalizeAddonTarget(i, '@nasa')).toEqual({ ok: true, value: 'nasa' })
    expect(normalizeAddonTarget(i, 'https://www.instagram.com/nasa/')).toEqual({ ok: true, value: 'nasa' })
    expect(addonTargetError(i, '-shortcode')).toBe('invalid-format')
    expect(addonTargetError(i, '#tag')).toBe('invalid-format')
    expect(addonTargetError(i, ':feed')).toBe('invalid-format')
  })

  it('none : aucune cible texte pour imageBytes', () => {
    expect(addonTargetError(entry('exiftool'), 'photo')).toBe('invalid-format')
  })
})

describe('requêtes IPC', () => {
  it('validateAddonRunRequest', () => {
    expect(validateAddonRunRequest({ id: 'sherlock', target: 'alice', kind: 'username', lang: 'pl' })).toMatchObject({
      ok: true,
      target: 'alice',
      lang: 'pl'
    })
    expect(validateAddonRunRequest({ id: 'sherlock', target: 'alice', kind: 'email' })).toEqual({
      ok: false,
      error: 'invalid-request'
    })
    expect(validateAddonRunRequest({ id: 'exiftool', target: 'x', kind: 'image' })).toEqual({
      ok: false,
      error: 'invalid-request'
    })
    expect(validateAddonRunRequest({ id: 'sherlock', target: '../x', kind: 'username' })).toEqual({
      ok: false,
      error: 'invalid-target'
    })
    expect(validateAddonRunRequest({ id: 'nope', target: 'x', kind: 'username' }).ok).toBe(false)
    expect(validateAddonRunRequest(null).ok).toBe(false)
  })

  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0])

  it('validateAddonImageRunRequest : octets, taille, type déduit des octets', () => {
    const ok = validateAddonImageRunRequest({ id: 'exiftool', label: 'Photo', bytes: jpeg.buffer })
    expect(ok).toMatchObject({ ok: true, ext: 'jpg', label: 'Photo', lang: 'fr' })
    expect(validateAddonImageRunRequest({ id: 'exiftool', label: '', bytes: jpeg })).toMatchObject({ label: 'image' })
    expect(
      validateAddonImageRunRequest({ id: 'exiftool', label: 'x', bytes: new Uint8Array(ADDON_LIMITS.maxImageBytes + 1) })
    ).toEqual({ ok: false, error: 'image-too-large' })
    expect(validateAddonImageRunRequest({ id: 'exiftool', label: 'x', bytes: new Uint8Array(64) })).toEqual({
      ok: false,
      error: 'image-unsupported'
    })
    expect(validateAddonImageRunRequest({ id: 'sherlock', label: 'x', bytes: jpeg }).ok).toBe(false)
    expect(validateAddonImageRunRequest({ id: 'exiftool', label: 'x', bytes: 'C:/Windows/win.ini' }).ok).toBe(false)
  })

  it('sniffImageExtension', () => {
    const b = (s: string, pad = 16): Uint8Array => {
      const out = new Uint8Array(Math.max(pad, s.length))
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
      return out
    }
    expect(sniffImageExtension(b('\x89PNG\r\n\x1a\n'))).toBe('png')
    expect(sniffImageExtension(b('GIF89a'))).toBe('gif')
    expect(sniffImageExtension(b('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
    expect(sniffImageExtension(b('II*\0'))).toBe('tif')
    expect(sniffImageExtension(b('\0\0\0\x18ftypheic'))).toBe('heic')
    expect(sniffImageExtension(b('\0\0\0\x18ftypavif'))).toBe('avif')
    expect(sniffImageExtension(b('%PDF-1.7'))).toBeNull()
    expect(sniffImageExtension(new Uint8Array(4))).toBeNull()
  })
})

describe('verrous pip', () => {
  const H = 'a'.repeat(64)
  it('accepte nom==version + empreintes (continuations, commentaires, marqueurs)', () => {
    const text = [
      '# généré par uv',
      `requests==2.32.3 \\`,
      `    --hash=sha256:${H} \\`,
      `    --hash=sha256:${'b'.repeat(64)}`,
      '    # via sherlock-project',
      `colorama==0.4.6 ; sys_platform == 'win32' \\`,
      `    --hash=sha256:${H}`,
      `Sherlock_Project==0.15.0 --hash=sha256:${H}`
    ].join('\r\n')
    const res = checkLockText(text)
    expect(res).toEqual({
      ok: true,
      packages: [
        { name: 'requests', version: '2.32.3', line: `requests==2.32.3 --hash=sha256:${H} --hash=sha256:${'b'.repeat(64)}` },
        { name: 'colorama', version: '0.4.6', line: `colorama==0.4.6 ; sys_platform == 'win32' --hash=sha256:${H}` },
        { name: 'sherlock-project', version: '0.15.0', line: `Sherlock_Project==0.15.0 --hash=sha256:${H}` }
      ]
    })
  })

  it.each([
    ['sans empreinte', 'requests==2.32.3'],
    ['option pip', `--index-url https://evil.example/simple\nrequests==1 --hash=sha256:${H}`],
    ['option -e', `-e .\n`],
    ['url', `pkg @ https://x/y.whl --hash=sha256:${H}`],
    ['version non épinglée', `requests>=2 --hash=sha256:${H}`],
    ['empreinte md5', `requests==2 --hash=md5:${'a'.repeat(32)}`],
    ['vide', '# rien\n']
  ])('refuse : %s', (_label, text) => {
    expect(checkLockText(text).ok).toBe(false)
  })

  it('empreinte normalisée : CRLF, LF et BOM donnent la même valeur', () => {
    const lf = `a==1 --hash=sha256:${H}\n`
    expect(lockDigest(lf)).toBe(lockDigest(lf.replace(/\n/g, '\r\n')))
    expect(lockDigest(lf)).toBe(lockDigest(`\ufeff${lf}`))
  })
})

describe('motifs de sortie', () => {
  it('compile les motifs sûrs', () => {
    expect(compileOutputPattern('report_*_simple.json')?.test('report_alice_simple.json')).toBe(true)
    expect(compileOutputPattern('*.csv')?.test('sub/a.csv')).toBe(false)
    expect(compileOutputPattern('*/*.json')?.test('nasa/nasa_123.json')).toBe(true)
    expect(compileOutputPattern('report.json')?.test('reportxjson')).toBe(false)
  })
  it.each(['../x', '/abs', 'C:/x', 'a\\b', 'a/../b', '**/x', '', 'a/./b', 'a:b'])('refuse %s', (p) => {
    expect(compileOutputPattern(p)).toBeNull()
  })
})

describe('analyseurs et rapport', () => {
  const sherlock = entry('sherlock')
  const ctx = { target: 'alice', kind: 'username' as const, slug: sherlock.slug, version: sherlock.version, maxFindings: 2 }
  const input = { files: [], stdout: '', stderr: '', exitCode: 0 }

  it('un analyseur qui lève devient un résultat « error » ; plafond appliqué', () => {
    const crashing = { ...sherlock, output: { ...sherlock.output, parser: 'sherlock' as const } }
    const original = ADDON_PARSERS.sherlock
    const mutable = ADDON_PARSERS as Record<string, unknown>
    try {
      mutable['sherlock'] = () => {
        throw new Error('boom')
      }
      expect(runAddonParser(crashing, input, ctx)).toEqual({ findings: [], status: 'error', error: 'parser-crashed' })
      mutable['sherlock'] = () => ({
        findings: [1, 2, 3].map((n) => ({ site: 's', url: `https://s/${n}`, field: 'profile_url', value: `v${n}`, confidence: 1 }))
      })
      expect(runAddonParser(crashing, input, ctx).findings).toHaveLength(2)
    } finally {
      mutable['sherlock'] = original
    }
  })

  it('buildAddonReport passe par parseLookupReport (source, url filtrée, statut)', () => {
    const report = buildAddonReport(sherlock, {
      runId: 'r1',
      target: 'alice',
      kind: 'username',
      durationS: 3.5,
      exitOk: true,
      fetchedAt: '2026-01-01T00:00:00Z',
      result: {
        findings: [
          { site: 'GitHub', url: 'https://github.com/alice', field: 'profile_url', value: 'https://github.com/alice', confidence: 0.5 },
          { site: 'Evil', url: 'javascript:alert(1)', field: 'profile_url', value: 'x', confidence: 9 }
        ]
      }
    })
    expect(report).not.toBeNull()
    expect(report?.outcomes[0]).toMatchObject({ slug: 'addon_sherlock', status: 'ok', version: sherlock.version })
    expect(report?.outcomes[0].findings[0].source).toBe(`addon_sherlock@${sherlock.version}`)
    expect(report?.outcomes[0].findings[1].url).toBe('')
    expect(report?.outcomes[0].findings[1].confidence).toBe(1)
    expect(report?.target).toEqual({ kind: 'username', value: 'alice' })
  })

  it('code de sortie inattendu : ok → degraded, vide → error', () => {
    const base = { runId: 'r', target: 'a', kind: 'username' as const, durationS: 1, fetchedAt: '' }
    const one = { findings: [{ site: 's', url: '', field: 'username', value: 'a', confidence: 0.5 }] }
    expect(buildAddonReport(sherlock, { ...base, exitOk: false, result: one })?.outcomes[0].status).toBe('degraded')
    expect(buildAddonReport(sherlock, { ...base, exitOk: false, result: { findings: [] } })?.outcomes[0]).toMatchObject({
      status: 'error',
      error: 'exit-code'
    })
    expect(buildAddonReport(sherlock, { ...base, exitOk: true, result: { findings: [] } })?.outcomes[0].status).toBe('empty')
  })
})

describe('addonRunVerdict : code de sortie inattendu', () => {
  const none = { findings: [] }
  it('code normal ou résultats → rapport', () => {
    expect(addonRunVerdict(none, true)).toBe('report')
    expect(addonRunVerdict({ findings: [{ site: 's', url: '', field: 'f', value: 'v', confidence: 1 }] }, false)).toBe('report')
  })
  it('diagnostic précis de l’analyseur conservé (Instaloader --abort-on 429 → code 4)', () => {
    const res = { findings: [], status: 'error' as const, error: 'rate-limited' }
    expect(addonRunVerdict(res, false)).toBe('report')
    const report = buildAddonReport(entry('instaloader'), {
      runId: 'r', target: 'instagram', kind: 'username', durationS: 1, fetchedAt: '', exitOk: false, result: res
    })
    expect(report?.outcomes[0]).toMatchObject({ status: 'error', error: 'rate-limited' })
  })
  it('T-0037 : statut « bloqué » (diagnostic précis) conservé, même avec un code de sortie inattendu', () => {
    const res = { findings: [], status: 'blocked' as const, blockedReason: 'rate_limit', error: 'rate-limited 9/10' }
    expect(addonRunVerdict(res, false)).toBe('report')
    expect(addonRunVerdict(res, true)).toBe('report')
    const report = buildAddonReport(entry('holehe'), {
      runId: 'r', target: 'a@b.c', kind: 'email', durationS: 1, fetchedAt: '', exitOk: false, result: res
    })
    expect(report?.outcomes[0]).toMatchObject({ status: 'blocked', blockedReason: 'rate_limit', error: 'rate-limited 9/10' })
    // « bloqué » sans raison : rapport valide, raison absente (le texte dit alors « bloqué par le site »).
    const noReason = buildAddonReport(entry('holehe'), {
      runId: 'r', target: 'a@b.c', kind: 'email', durationS: 1, fetchedAt: '', exitOk: true, result: { findings: [], status: 'blocked' }
    })
    expect(noReason?.outcomes[0]).toMatchObject({ status: 'blocked', blockedReason: null })
  })
  it('rien d’exploitable → bad-output', () => {
    expect(addonRunVerdict(none, false)).toBe('bad-output')
    for (const error of ['no-output', 'parser-crashed', 'bad-parser-result', 'no-parser', '', '  ']) {
      expect(addonRunVerdict({ findings: [], status: 'error', error }, false)).toBe('bad-output')
    }
    expect(addonRunVerdict({ findings: [], status: 'empty', error: 'x' }, false)).toBe('bad-output')
  })
})

describe('lockSubsetText : backend de construction extrait du verrou vérifié', () => {
  const lock = [
    'alpha==1.0 \\',
    `    --hash=sha256:${'a'.repeat(64)}`,
    'Set_Up.Tools==2.0 ; python_version >= "3.11" \\',
    `    --hash=sha256:${'b'.repeat(64)} \\`,
    `    --hash=sha256:${'c'.repeat(64)}`
  ].join('\n')
  it('lignes logiques des seuls paquets demandés (nom normalisé)', () => {
    expect(lockSubsetText(lock, ['set-up-tools'])).toBe(
      `Set_Up.Tools==2.0 ; python_version >= "3.11" --hash=sha256:${'b'.repeat(64)} --hash=sha256:${'c'.repeat(64)}\n`
    )
  })
  it('nom absent, liste vide ou verrou invalide → null', () => {
    expect(lockSubsetText(lock, ['setuptools', 'alpha'])).toBeNull()
    expect(lockSubsetText(lock, [])).toBeNull()
    expect(lockSubsetText('--index-url https://evil\nalpha==1', ['alpha'])).toBeNull()
  })
})

describe('normalizeAddonSeedTarget : add-on propre à une plateforme', () => {
  const insta = entry('instaloader')
  it('profil social : seule une URL instagram.com est acceptée', () => {
    expect(normalizeAddonSeedTarget(insta, 'social', 'torvalds', 'https://github.com/torvalds')).toEqual({
      ok: false,
      error: 'wrong-platform'
    })
    expect(normalizeAddonSeedTarget(insta, 'social', 'elonmusk', 'https://x.com/elonmusk')).toEqual({
      ok: false,
      error: 'wrong-platform'
    })
    expect(normalizeAddonSeedTarget(insta, 'social', 'x', 'https://instagram.com.evil.net/x')).toMatchObject({ ok: false })
    expect(normalizeAddonSeedTarget(insta, 'social', 'instagram', '@instagram')).toMatchObject({ ok: false })
    for (const raw of [
      'https://www.instagram.com/instagram/',
      'https://instagram.com/instagram',
      'instagram.com/instagram',
      'http://m.instagram.com/instagram?hl=fr'
    ]) {
      expect(normalizeAddonSeedTarget(insta, 'social', 'instagram', raw)).toEqual({ ok: true, value: 'instagram' })
    }
  })
  it('nom d’utilisateur : inchangé (normalizeAddonTarget)', () => {
    expect(normalizeAddonSeedTarget(insta, 'username', 'torvalds', 'torvalds')).toEqual({ ok: true, value: 'torvalds' })
    const sherlock = entry('sherlock')
    expect(normalizeAddonSeedTarget(sherlock, 'social', 'torvalds', 'https://github.com/torvalds')).toEqual({
      ok: true,
      value: 'torvalds'
    })
  })
})

// ─── Rappel « adresse IP / VPN » (opsecNotice) ─────────────────────

describe('opsecNotice : rappel « adresse IP / VPN »', () => {
  it('chaque entrée porte un booléen', () => {
    for (const e of ADDON_CATALOG) expect(typeof e.opsecNotice, e.id).toBe('boolean')
  })

  it('tout add-on non passif est signalé ; ExifTool (analyse locale) ne l’est pas', () => {
    for (const e of ADDON_CATALOG) {
      if (e.risk !== 'passive') expect(e.opsecNotice, e.id).toBe(true)
    }
    expect(entry('exiftool').opsecNotice).toBe(false)
    // Tous les autres envoient des requêtes depuis l'adresse IP de l'utilisateur.
    expect(ADDON_CATALOG.filter((e) => !e.opsecNotice).map((e) => e.id)).toEqual(['exiftool'])
  })

  it('validation : booléen strict, obligatoire dès que le risque n’est pas « passive »', () => {
    const sherlock = entry('sherlock')
    const exiftool = entry('exiftool')
    const withFlag = (e: AddonCatalogEntry, opsecNotice: unknown): AddonCatalogEntry =>
      ({ ...e, opsecNotice }) as AddonCatalogEntry
    for (const bad of [undefined, null, 'true', 1, 0]) {
      expect(addonEntryProblems(withFlag(sherlock, bad)), String(bad)).toContain('opsecNotice')
      expect(addonEntryProblems(withFlag(exiftool, bad)), String(bad)).toContain('opsecNotice')
    }
    expect(addonEntryProblems(withFlag(sherlock, false))).toEqual(['opsecNotice.risk'])
    expect(addonEntryProblems(withFlag(entry('holehe'), false))).toEqual(['opsecNotice.risk'])
    // Passif : les deux valeurs sont admises (ExifTool hors ligne, Subfinder en ligne).
    expect(addonEntryProblems(withFlag(exiftool, true))).toEqual([])
    expect(addonEntryProblems(withFlag(entry('subfinder'), false))).toEqual([])
  })

  it('clé de consentement de chaque entrée inchangée par l’ajout du champ', () => {
    // Valeurs calculées AVANT l'ajout de `opsecNotice` (sha256 de id|version|risk|notice.fr).
    // Une différence ici = les consentements déjà donnés seraient annulés. À ne mettre à
    // jour que pour un changement VOULU de version, de risque ou d'avis d'un add-on.
    const before: Record<string, string> = {
      maigret: 'ab599466908e8a0c2e9315ea7036baef3abf286c9cc86a1e1f7bfa0feedef525',
      sherlock: '1ef6b72dfa44a1b5aa5af354af191b25c60f3221ae771d758c022fc4c134b43f',
      holehe: 'a1836c950ce23b4796377421b2cb9ed688839684ab80e167a11e8a4d12ac41f7',
      subfinder: '9da69709460df4f306fd480eb3d83daa3fcbd561b85d7fa43aa4381cd0ee8b4b',
      dnstwist: '63062ec23f4ea8b975e89f1b3c6411367cc5dd11b64f744ee40f5ac92b76dca0',
      theharvester: 'c2150fa88ef461dc086d3d6b27380fab31ebf812e6bf3af7c735fe8f8d70eb86',
      exiftool: '3c8631ead42328869e2b548217820c2fbe106239c15b1449713f997679520d92',
      instaloader: '3c50e793e8babbea4d9b00bec8cc478539744d9ce7c515fb96502ca369aaa297'
    }
    const now: Record<string, string> = {}
    for (const e of ADDON_CATALOG) {
      now[e.id] = createHash('sha256').update(addonConsentMaterial(e), 'utf8').digest('hex')
    }
    expect(now).toEqual(before)
    // Le champ n'entre pas dans la matière du consentement.
    const s = entry('subfinder')
    expect(addonConsentMaterial({ ...s, opsecNotice: !s.opsecNotice })).toBe(addonConsentMaterial(s))
  })
})
