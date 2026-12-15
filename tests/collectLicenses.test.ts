/**
 * Licences npm embarquées (I7) — scripts/collect-licenses.mjs.
 *
 * Le script est lancé comme un PROCESSUS (un test TypeScript ne peut pas importer un .mjs :
 * le typecheck n'a pas allowJs), avec `--tree` : l'arbre est fourni par le test, donc npm
 * n'est jamais lancé et aucun réseau n'est touché. Les paquets sont de faux dossiers dans
 * un répertoire temporaire.
 *
 * Le dernier groupe lit le vrai dépôt : tout paquet importé par src/ doit être livré
 * (dependencies), fondu par Vite (bundledDevPackages) ou fourni par le runtime (electron).
 * Sinon sa licence partirait sans que personne s'en aperçoive.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const REPO = join(__dirname, '..')
const SCRIPT = join(REPO, 'scripts', 'collect-licenses.mjs')

let work = ''
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cosint-licenses-'))
})
afterEach(() => {
  rmSync(work, { recursive: true, force: true })
})

interface TreeNode {
  version?: string
  license?: string
  path?: string
  dependencies?: Record<string, TreeNode>
}

/** Fausse racine de projet : package.json, et la liste des paquets de développement fondus (si donnée). */
function makeRoot(dependencies: string[], bundled?: unknown): string {
  const root = join(work, 'proj')
  mkdirSync(join(root, 'scripts'), { recursive: true })
  const deps: Record<string, string> = {}
  for (const name of dependencies) deps[name] = '^1.0.0'
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fake', version: '1.0.0', dependencies: deps }))
  if (bundled !== undefined) {
    writeFileSync(join(root, 'scripts', 'collect-licenses.config.json'), JSON.stringify({ bundledDevPackages: bundled }))
  }
  return root
}

/** Faux paquet sur le disque : package.json et fichiers donnés. Rend son dossier. */
function writePackage(root: string, rel: string, name: string, version: string, license: string | undefined, files: Record<string, string> = {}): string {
  const dir = join(root, rel)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...(license ? { license } : {}) }))
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  return dir
}

function node(dir: string, version: string, license?: string, dependencies?: Record<string, TreeNode>): TreeNode {
  return { version, ...(license ? { license } : {}), path: dir, ...(dependencies ? { dependencies } : {}) }
}

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
  out: string
  /** Fichier produit, ou null s'il n'existe pas. */
  text: string | null
}

/** Lance le script (spawnSync : on lit le code de sortie, y compris en cas d'échec). */
function run(root: string, tree: unknown, outName = 'licenses.txt', treeText?: string): RunResult {
  const treeFile = join(work, 'tree.json')
  writeFileSync(treeFile, treeText ?? JSON.stringify(tree))
  const out = join(work, 'out', outName)
  const result = spawnSync(process.execPath, [SCRIPT, '--root', root, '--tree', treeFile, '--out', out], { encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, out, text: existsSync(out) ? readFileSync(out, 'utf8') : null }
}

/** Nombre de lignes égales (exactement) à `line`. */
function countLines(text: string, line: string): number {
  return text.split('\n').filter((l) => l === line).length
}

describe('collect-licenses : contenu', () => {
  it('un paquet avec LICENSE : son nom, sa version, sa licence déclarée et le texte', () => {
    const root = makeRoot(['alpha'])
    const dir = writePackage(root, 'node_modules/alpha', 'alpha', '1.2.3', 'MIT', { LICENSE: 'MIT License\n\nTEXTE-UNIQUE-ALPHA\n' })
    const r = run(root, { dependencies: { alpha: node(dir, '1.2.3', 'MIT') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('alpha@1.2.3')
    expect(r.text).toContain('License: MIT')
    expect(r.text).toContain('TEXTE-UNIQUE-ALPHA')
    expect(r.text).toContain('Packages: 1')
    expect(r.stdout).toContain('1 paquets')
  })

  it("l'en-tête renvoie aux licences d'Electron et de Chromium, sans aucune date", () => {
    const root = makeRoot([])
    const r = run(root, { dependencies: {} })
    expect(r.status).toBe(0)
    expect(r.text).toContain('LICENSE.electron.txt')
    expect(r.text).toContain('LICENSES.chromium.html')
    expect(r.text).not.toMatch(/\b(19|20)\d\d-\d\d-\d\d\b/)
    expect(r.text).toContain('Packages: 0')
  })

  it('LICENCE.md et NOTICE : les deux textes sont là, la casse est ignorée, README et dossiers ne le sont pas', () => {
    const root = makeRoot(['beta'])
    const dir = writePackage(root, 'node_modules/beta', 'beta', '2.0.0', 'Apache-2.0', {
      'LICENCE.md': 'TEXTE-LICENCE-BETA',
      NOTICE: 'TEXTE-NOTICE-BETA',
      'copying.txt': 'TEXTE-COPYING-BETA',
      'README.md': 'TEXTE-README-BETA'
    })
    mkdirSync(join(dir, 'LICENSES'))
    writeFileSync(join(dir, 'LICENSES', 'x.txt'), 'TEXTE-DOSSIER-BETA')
    const r = run(root, { dependencies: { beta: node(dir, '2.0.0', 'Apache-2.0') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('TEXTE-LICENCE-BETA')
    expect(r.text).toContain('TEXTE-NOTICE-BETA')
    expect(r.text).toContain('TEXTE-COPYING-BETA')
    expect(r.text).not.toContain('TEXTE-README-BETA')
    expect(r.text).not.toContain('TEXTE-DOSSIER-BETA')
  })

  it('un fichier de licence de plus de 1 Mo est ignoré', () => {
    const root = makeRoot(['gros'])
    const dir = writePackage(root, 'node_modules/gros', 'gros', '1.0.0', 'MIT', { LICENSE: 'x'.repeat(1024 * 1024 + 1) })
    const r = run(root, { dependencies: { gros: node(dir, '1.0.0', 'MIT') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('No license file in this package. Declared license: MIT.')
    expect(r.text).not.toContain('xxxxxxxxxx')
  })

  it('un paquet sans fichier de licence : une ligne explicite, avec la licence déclarée', () => {
    const root = makeRoot(['gamma'])
    const dir = writePackage(root, 'node_modules/gamma', 'gamma', '0.9.1', 'ISC', { 'index.js': '' })
    const r = run(root, { dependencies: { gamma: node(dir, '0.9.1', 'ISC') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('gamma@0.9.1')
    expect(r.text).toContain('(No license file in this package. Declared license: ISC.)')
    expect(r.stdout).toContain('gamma@0.9.1')
  })

  it("la licence manque dans l'arbre : elle est lue dans le package.json du paquet", () => {
    const root = makeRoot(['delta'])
    const dir = writePackage(root, 'node_modules/delta', 'delta', '3.0.0', 'BSD-3-Clause')
    const r = run(root, { dependencies: { delta: node(dir, '3.0.0') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('License: BSD-3-Clause')
  })
})

describe('collect-licenses : parcours de l’arbre', () => {
  it('un nœud vide {} (dépendance optionnelle non installée) et un nœud sans path sont ignorés', () => {
    const root = makeRoot(['alpha'])
    const dir = writePackage(root, 'node_modules/alpha', 'alpha', '1.0.0', 'MIT', { LICENSE: 'TEXTE-ALPHA' })
    const tree = { dependencies: { alpha: node(dir, '1.0.0', 'MIT'), immer: {}, bufferutil: {}, 'sans-path': { version: '1.0.0', license: 'MIT' } } }
    const r = run(root, tree)
    expect(r.status).toBe(0)
    expect(r.text).toContain('Packages: 1')
    expect(r.text).not.toContain('immer')
    expect(r.text).not.toContain('bufferutil')
    expect(r.text).not.toContain('sans-path')
  })

  it('le même nom@version deux fois : une seule entrée ; deux versions du même nom : deux entrées', () => {
    const root = makeRoot(['a', 'b'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const b1 = writePackage(root, 'node_modules/b', 'b', '1.0.0', 'MIT', { LICENSE: 'TEXTE-B1' })
    const bNested = writePackage(root, 'node_modules/a/node_modules/b', 'b', '1.0.0', 'MIT', { LICENSE: 'TEXTE-B1-BIS' })
    const b2 = writePackage(root, 'node_modules/c/node_modules/b', 'b', '2.0.0', 'MIT', { LICENSE: 'TEXTE-B2' })
    const tree = {
      dependencies: {
        a: node(a, '1.0.0', 'MIT', { b: node(bNested, '1.0.0', 'MIT') }),
        b: node(b1, '1.0.0', 'MIT'),
        c: node(join(root, 'node_modules/c'), '1.0.0', 'MIT', { b: node(b2, '2.0.0', 'MIT') })
      }
    }
    writePackage(root, 'node_modules/c', 'c', '1.0.0', 'MIT', { LICENSE: 'TEXTE-C' })
    const r = run(root, tree)
    expect(r.status).toBe(0)
    expect(r.text).toContain('Packages: 4') // a@1.0.0, b@1.0.0, b@2.0.0, c@1.0.0
    expect(countLines(r.text ?? '', 'b@1.0.0')).toBe(1)
    expect(countLines(r.text ?? '', 'b@2.0.0')).toBe(1)
    expect(r.text).toContain('TEXTE-B2')
  })

  it('un paquet imbriqué (node_modules/a/node_modules/b) est trouvé grâce à path', () => {
    const root = makeRoot(['a'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const b = writePackage(root, 'node_modules/a/node_modules/b', 'b', '4.5.6', 'ISC', { LICENSE: 'TEXTE-IMBRIQUE-B' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT', { b: node(b, '4.5.6', 'ISC') }) } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('b@4.5.6')
    expect(r.text).toContain('TEXTE-IMBRIQUE-B')
  })

  it("un paquet imbriqué dont le dossier n'existe pas : échec", () => {
    const root = makeRoot(['a'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT', { b: node(join(root, 'node_modules/a/node_modules/b'), '1.0.0', 'MIT') }) } })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('b@1.0.0')
  })

  it('un arbre enregistré par PowerShell (avec BOM) est lu', () => {
    const root = makeRoot(['a'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const tree = { dependencies: { a: node(a, '1.0.0', 'MIT') } }
    const r = run(root, tree, 'licenses.txt', String.fromCharCode(0xfeff) + JSON.stringify(tree))
    expect(r.status).toBe(0)
    expect(r.text).toContain('a@1.0.0')
  })
})

describe('collect-licenses : paquets de développement fondus (bundledDevPackages)', () => {
  it('un paquet listé et présent est inclus, même hors de l’arbre de production (nom simple et nom à portée)', () => {
    const root = makeRoot(['a'], ['dev-fondu', '@portee/fondu'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    writePackage(root, 'node_modules/dev-fondu', 'dev-fondu', '7.1.0', 'Apache-2.0', { LICENSE: 'TEXTE-APACHE-FONDU' })
    writePackage(root, 'node_modules/@portee/fondu', '@portee/fondu', '0.3.0', 'MIT', { LICENSE: 'TEXTE-PORTEE' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('dev-fondu@7.1.0')
    expect(r.text).toContain('TEXTE-APACHE-FONDU')
    expect(r.text).toContain('@portee/fondu@0.3.0')
    expect(r.text).toContain('TEXTE-PORTEE')
    expect(r.text).toContain('Packages: 3')
  })

  it("un paquet listé et déjà dans l'arbre n'est pas compté deux fois", () => {
    const root = makeRoot(['a'], ['a'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT') } })
    expect(r.status).toBe(0)
    expect(r.text).toContain('Packages: 1')
  })

  it('un paquet listé mais absent du disque : code non nul, et aucun fichier écrit', () => {
    const root = makeRoot([], ['introuvable'])
    const r = run(root, { dependencies: {} })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('introuvable')
    expect(r.text).toBeNull()
  })

  it('pas de fichier de configuration : liste vide, sans erreur', () => {
    const root = makeRoot([])
    expect(existsSync(join(root, 'scripts', 'collect-licenses.config.json'))).toBe(false)
    const r = run(root, { dependencies: {} })
    expect(r.status).toBe(0)
  })

  it('une configuration mal formée ou un nom qui remonte de dossier : code non nul', () => {
    expect(run(makeRoot([], 'pas-une-liste'), { dependencies: {} }).status).not.toBe(0)
    expect(run(makeRoot([], ['../dehors']), { dependencies: {} }).status).not.toBe(0)
  })
})

describe('collect-licenses : garde-fou et déterminisme', () => {
  it("une dépendance directe du package.json absente de l'arbre : code non nul, et aucun fichier écrit", () => {
    const root = makeRoot(['a', 'fantome'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT') } })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('fantome')
    expect(r.text).toBeNull()
  })

  it("une dépendance directe rendue comme un nœud vide (non installée) compte comme absente", () => {
    const root = makeRoot(['a', 'fantome'])
    const a = writePackage(root, 'node_modules/a', 'a', '1.0.0', 'MIT', { LICENSE: 'TEXTE-A' })
    const r = run(root, { dependencies: { a: node(a, '1.0.0', 'MIT'), fantome: {} } })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('fantome')
  })

  it('un package.json absent à la racine : code non nul', () => {
    const root = join(work, 'sans-package')
    mkdirSync(root)
    const r = run(root, { dependencies: {} })
    expect(r.status).not.toBe(0)
  })

  it('deux exécutions donnent deux fichiers identiques, sans retour chariot ni BOM, même si l’ordre des clés change', () => {
    const root = makeRoot(['zeta', 'alpha'])
    const zeta = writePackage(root, 'node_modules/zeta', 'zeta', '1.0.0', 'MIT', { LICENSE: 'ligne 1\r\nligne 2\r\n', NOTICE: String.fromCharCode(0xfeff) + 'notice avec BOM\r\n' })
    const alpha = writePackage(root, 'node_modules/alpha', 'alpha', '1.0.0', 'ISC', { LICENSE: 'texte alpha\n' })
    const first = run(root, { dependencies: { zeta: node(zeta, '1.0.0', 'MIT'), alpha: node(alpha, '1.0.0', 'ISC') } }, 'un.txt')
    const second = run(root, { dependencies: { alpha: node(alpha, '1.0.0', 'ISC'), zeta: node(zeta, '1.0.0', 'MIT') } }, 'deux.txt')
    expect(first.status).toBe(0)
    expect(second.status).toBe(0)
    expect(second.text).toBe(first.text)
    const bytes = readFileSync(first.out)
    expect(bytes.includes(13)).toBe(false) // aucun \r
    expect(bytes[0]).not.toBe(0xef) // aucun BOM
    expect(first.text).toContain('ligne 1\nligne 2')
    expect(first.text).toContain('notice avec BOM')
    expect(first.text).not.toContain(String.fromCharCode(0xfeff))
    // tri par nom : alpha avant zeta
    expect((first.text ?? '').indexOf('alpha@1.0.0')).toBeLessThan((first.text ?? '').indexOf('zeta@1.0.0'))
  })

  it('une option inconnue : code non nul', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--nimporte-quoi'], { encoding: 'utf8' })
    expect(result.status).not.toBe(0)
  })
})

describe('collect-licenses : le vrai dépôt', () => {
  /** Tous les fichiers de code de src/ (récursif). */
  function sourceFiles(dir: string): string[] {
    const found: string[] = []
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) found.push(...sourceFiles(full))
      else if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(entry)) found.push(full)
    }
    return found
  }

  /** « @scope/nom/sous/chemin?url » → « @scope/nom » ; « nom/sous/chemin » → « nom ». */
  function packageOf(specifier: string): string {
    const bare = specifier.split('?')[0]
    const parts = bare.split('/')
    return bare.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  }

  /** Paquets importés par src/ : `from '…'`, `import('…')` et `import '…'`, hors relatifs, alias et Node. */
  function importedPackages(): Set<string> {
    const found = new Set<string>()
    const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"\n]+)\1/gm
    for (const file of sourceFiles(join(REPO, 'src'))) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(re)) {
        const specifier = match[2]
        // Un texte entre guillemets qui suit le mot « from » (commentaire, chaîne) n'est pas un import.
        if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(\/[^\s'"]*)?$/i.test(specifier.split('?')[0])) continue
        if (specifier.startsWith('.') || specifier.startsWith('@/') || specifier === '@shared' || specifier.startsWith('@shared/')) continue
        if (specifier.startsWith('node:') || builtinModules.includes(specifier.split('/')[0])) continue
        found.add(packageOf(specifier))
      }
    }
    return found
  }

  const packageJson = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
  const config = JSON.parse(readFileSync(join(REPO, 'scripts', 'collect-licenses.config.json'), 'utf8')) as { bundledDevPackages?: unknown }

  it('la configuration liste des noms de paquets, et pdfjs-dist en fait partie', () => {
    expect(Array.isArray(config.bundledDevPackages)).toBe(true)
    expect(config.bundledDevPackages as string[]).toContain('pdfjs-dist')
  })

  it('tout paquet importé par src/ est livré (dependencies), fondu (bundledDevPackages) ou fourni par Electron', () => {
    const imported = importedPackages()
    // Sentinelles : si la lecture de src/ ne voyait plus rien, le test passerait à vide.
    expect(imported.has('react')).toBe(true)
    expect(imported.has('pdfjs-dist')).toBe(true)
    expect(imported.has('electron')).toBe(true)

    const covered = new Set<string>([...Object.keys(packageJson.dependencies ?? {}), ...(config.bundledDevPackages as string[]), 'electron'])
    const uncovered = [...imported].filter((name) => !covered.has(name)).sort()
    expect(uncovered, `paquets importés par src/ sans licence livrée : ${uncovered.join(', ')}`).toEqual([])
  })
})
