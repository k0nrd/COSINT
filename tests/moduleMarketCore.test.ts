/**
 * Market des modules — fonctions du processus principal sans electron
 * (src/main/moduleMarketCore.ts) : copies bornées, empreintes, dossiers d'opération,
 * balayage des restes, traces, renommage. Dossiers temporaires réels, aucun réseau.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MARKET_LIMITS, type MarketFile } from '../src/shared/moduleMarket'
import { OWNER_MARKER } from '../src/main/addonsCore'
import {
  OP_DIR_RE,
  copyFolderBounded,
  copyListedFiles,
  createOpDir,
  disposeOpDir,
  ensureRealRoot,
  entryKind,
  hashInstalledTree,
  installedTreeDigest,
  isModuleFolder,
  listUserDirs,
  marketRecordFile,
  marketSourceDir,
  marketStagingRoot,
  readMarketRecords,
  renameErrorCode,
  renameRetry,
  sweepMarketLeftovers,
  treeDigest,
  writeMarketRecords
} from '../src/main/moduleMarketCore'

let tmp = ''

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cosint-market-core-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function sha(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Écrit des fichiers {chemin relatif POSIX: contenu} sous `dir`. */
function writeTree(dir: string, files: Record<string, string | Buffer>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, ...rel.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
}

function listed(files: Record<string, string>): MarketFile[] {
  return Object.keys(files)
    .sort()
    .map((path) => ({ path, size: Buffer.byteLength(files[path]), sha256: sha(files[path]) }))
}

/** Crée une jonction (Windows) ou un lien de dossier ; false si la plateforme refuse. */
function linkDir(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'junction')
    return true
  } catch {
    return false
  }
}

function linkFile(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'file')
    return true
  } catch {
    return false
  }
}

const MODULE_FILES = {
  'manifest.yaml': 'slug: demo_mod\n',
  'module.py': 'print("demo")\n',
  'LEGAL.md': '# Legal\n',
  'README.md': '# Demo\n'
}

describe('chemins', () => {
  it('le dossier de préparation est un FRÈRE du dossier des modules', () => {
    expect(marketStagingRoot(join('u', 'data'))).toBe(join('u', 'data', 'cosint-modules-staging'))
    expect(marketRecordFile(join('u', 'data'))).toBe(join('u', 'data', 'cosint-market.json'))
    expect(marketSourceDir(join('r', 'cosint'))).toBe(join('r', 'cosint', 'market'))
  })
})

describe('entryKind / ensureRealRoot', () => {
  it('distingue absent, dossier, fichier et lien', async () => {
    writeTree(tmp, { 'f.txt': 'x' })
    mkdirSync(join(tmp, 'd'))
    expect(await entryKind(join(tmp, 'nope'))).toBe('missing')
    expect(await entryKind(join(tmp, 'f.txt', 'below'))).toBe('missing')
    expect(await entryKind(join(tmp, 'd'))).toBe('dir')
    expect(await entryKind(join(tmp, 'f.txt'))).toBe('file')
    if (linkDir(join(tmp, 'd'), join(tmp, 'j'))) expect(await entryKind(join(tmp, 'j'))).toBe('link')
  })

  it('crée la racine absente, refuse un lien ou une jonction sans rien créer derrière', async () => {
    const root = join(tmp, 'a', 'cosint-modules')
    expect(await ensureRealRoot(root)).toBe('ok')
    expect(await entryKind(root)).toBe('dir')
    writeTree(tmp, { 'file-root': 'x' })
    expect(await ensureRealRoot(join(tmp, 'file-root'))).toBe('io')
    const outside = join(tmp, 'outside')
    mkdirSync(outside)
    const linked = join(tmp, 'linked-root')
    if (linkDir(outside, linked)) {
      expect(await ensureRealRoot(linked)).toBe('symlink')
      expect(readdirSync(outside)).toEqual([])
    }
  })
})

describe('treeDigest', () => {
  it('sha256 des lignes « <sha256>  <chemin>\\n » dans l’ordre reçu', () => {
    const files = listed(MODULE_FILES)
    const expected = sha(files.map((f) => `${f.sha256}  ${f.path}\n`).join(''))
    expect(treeDigest(files)).toBe(expected)
    expect(treeDigest([...files].reverse())).not.toBe(expected)
  })
})

describe('copyListedFiles', () => {
  it('copie seulement les fichiers listés et rend leurs empreintes', async () => {
    const src = join(tmp, 'src')
    writeTree(src, { ...MODULE_FILES, 'extra.py': 'not listed', 'tests/test_x.py': 'pass' })
    const dst = join(tmp, 'dst')
    const files = listed(MODULE_FILES)
    const res = await copyListedFiles(src, dst, files)
    expect(res).toEqual({ ok: true, files })
    expect(readdirSync(dst).sort()).toEqual(['LEGAL.md', 'README.md', 'manifest.yaml', 'module.py'])
    expect(await installedTreeDigest(dst)).toBe(treeDigest(files))
  })

  it('un octet modifié, une taille fausse ou un fichier absent → integrity, cible supprimée', async () => {
    const files = listed(MODULE_FILES)
    for (const tamper of ['byte', 'size', 'missing'] as const) {
      const src = join(tmp, `src-${tamper}`)
      writeTree(src, MODULE_FILES)
      if (tamper === 'byte') writeFileSync(join(src, 'module.py'), 'print("d3mo")\n')
      if (tamper === 'size') writeFileSync(join(src, 'module.py'), 'print("demo")\n# more\n')
      if (tamper === 'missing') rmSync(join(src, 'LEGAL.md'))
      const dst = join(tmp, `dst-${tamper}`)
      const res = await copyListedFiles(src, dst, files)
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).toBe('integrity')
      expect(existsSync(dst)).toBe(false)
    }
  })

  it('refuse un chemin listé dangereux ou d’un type interdit, sans rien lire hors du dossier', async () => {
    const src = join(tmp, 'src')
    writeTree(src, MODULE_FILES)
    writeTree(tmp, { 'secret.py': 'secret' })
    for (const path of ['../secret.py', 'a\\b.py', 'C:evil.py', '/abs.py', 'tool.exe']) {
      const dst = join(tmp, 'dst-bad')
      const res = await copyListedFiles(src, dst, [{ path, size: 6, sha256: sha('secret') }])
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).toBe('integrity')
      expect(existsSync(dst)).toBe(false)
    }
  })

  it('refuse un fichier listé ou un dossier intermédiaire qui est un lien', async () => {
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'module.py': MODULE_FILES['module.py'], 'x.py': 'x' })
    const src = join(tmp, 'src')
    writeTree(src, { 'manifest.yaml': MODULE_FILES['manifest.yaml'] })
    if (linkFile(join(outside, 'module.py'), join(src, 'module.py'))) {
      const res = await copyListedFiles(src, join(tmp, 'dst1'), listed({ 'module.py': MODULE_FILES['module.py'] }))
      expect(res).toMatchObject({ ok: false, error: 'symlink' })
    }
    if (linkDir(outside, join(src, 'sub'))) {
      const res = await copyListedFiles(src, join(tmp, 'dst2'), listed({ 'sub/x.py': 'x' }))
      expect(res).toMatchObject({ ok: false, error: 'symlink' })
      expect(existsSync(join(tmp, 'dst2'))).toBe(false)
    }
    const linkedSrc = join(tmp, 'linked-src')
    if (linkDir(outside, linkedSrc)) {
      const res = await copyListedFiles(linkedSrc, join(tmp, 'dst3'), listed({ 'x.py': 'x' }))
      expect(res).toMatchObject({ ok: false, error: 'symlink' })
    }
  })

  it('n’écrase jamais une cible existante', async () => {
    const src = join(tmp, 'src')
    writeTree(src, MODULE_FILES)
    const dst = join(tmp, 'dst')
    mkdirSync(dst)
    const res = await copyListedFiles(src, dst, listed(MODULE_FILES))
    expect(res).toMatchObject({ ok: false, error: 'io' })
  })
})

describe('copyFolderBounded', () => {
  it('copie un dossier de module, tests compris, en ignorant caches et bytecode', async () => {
    const src = join(tmp, 'src')
    writeTree(src, {
      ...MODULE_FILES,
      'tests/test_demo.py': 'def test(): pass\n',
      'fixtures/hit.json': '{}',
      '__pycache__/module.cpython-312.pyc': 'bytecode',
      '.git/config': '[core]',
      '.pytest_cache/v/x': 'x',
      'stale.pyc': 'bytecode',
      'tests/__pycache__/t.pyc': 'bytecode'
    })
    const dst = join(tmp, 'dst')
    const res = await copyFolderBounded(src, dst)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.files.map((f) => f.path)).toEqual([
      'LEGAL.md',
      'README.md',
      'fixtures/hit.json',
      'manifest.yaml',
      'module.py',
      'tests/test_demo.py'
    ])
    expect(readFileSync(join(dst, 'tests', 'test_demo.py'), 'utf8')).toBe('def test(): pass\n')
    expect(existsSync(join(dst, '__pycache__'))).toBe(false)
    expect(existsSync(join(dst, '.git'))).toBe(false)
    expect(existsSync(join(dst, 'stale.pyc'))).toBe(false)
    // L'empreinte rendue est celle de l'arbre copié.
    expect(await hashInstalledTree(dst)).toEqual(res.files)
  })

  it('65 fichiers → too-many-files ; plus de 500 entrées visitées → too-many-files', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i < MARKET_LIMITS.maxFiles + 1; i++) many[`f${i}.txt`] = 'x'
    const src = join(tmp, 'src')
    writeTree(src, many)
    const res = await copyFolderBounded(src, join(tmp, 'dst'))
    expect(res).toMatchObject({ ok: false, error: 'too-many-files' })
    expect(existsSync(join(tmp, 'dst'))).toBe(false)

    const skipped: Record<string, string> = { 'manifest.yaml': 'x' }
    for (let i = 0; i < MARKET_LIMITS.maxEntriesVisited + 1; i++) skipped[`c${i}.pyc`] = ''
    const src2 = join(tmp, 'src2')
    writeTree(src2, skipped)
    expect(await copyFolderBounded(src2, join(tmp, 'dst2'))).toMatchObject({ ok: false, error: 'too-many-files' })
  })

  it('exactement 64 fichiers passent', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i < MARKET_LIMITS.maxFiles; i++) many[`f${i}.txt`] = 'x'
    const src = join(tmp, 'src')
    writeTree(src, many)
    const res = await copyFolderBounded(src, join(tmp, 'dst'))
    expect(res.ok).toBe(true)
  })

  it('un fichier de plus de 512 Kio ou un total de plus de 2 Mio → too-large', async () => {
    const src = join(tmp, 'src')
    writeTree(src, { 'big.txt': Buffer.alloc(MARKET_LIMITS.maxFileBytes + 1, 0x61) })
    expect(await copyFolderBounded(src, join(tmp, 'dst'))).toMatchObject({ ok: false, error: 'too-large' })
    expect(existsSync(join(tmp, 'dst'))).toBe(false)

    const chunk = Buffer.alloc(MARKET_LIMITS.maxFileBytes, 0x61)
    const src2 = join(tmp, 'src2')
    writeTree(src2, { 'a.txt': chunk, 'b.txt': chunk, 'c.txt': chunk, 'd.txt': chunk, 'e.txt': 'x' })
    expect(await copyFolderBounded(src2, join(tmp, 'dst2'))).toMatchObject({ ok: false, error: 'too-large' })
    expect(existsSync(join(tmp, 'dst2'))).toBe(false)
  })

  it('trois segments passent, un quatrième → too-deep', async () => {
    const ok = join(tmp, 'ok')
    writeTree(ok, { 'a/b/c.py': 'x' })
    expect((await copyFolderBounded(ok, join(tmp, 'dst-ok'))).ok).toBe(true)
    const deep = join(tmp, 'deep')
    writeTree(deep, { 'a/b/c/d.py': 'x' })
    expect(await copyFolderBounded(deep, join(tmp, 'dst-deep'))).toMatchObject({ ok: false, error: 'too-deep' })
    expect(existsSync(join(tmp, 'dst-deep'))).toBe(false)
  })

  it('extension ou nom hors liste blanche → forbidden-file avec le chemin relatif', async () => {
    for (const name of ['evil.exe', 'lib.pyd', 'run.ps1', 'run.sh', '.env', 'noext', 'tests/con.py', 'a b.py']) {
      const src = join(tmp, 'src')
      rmSync(src, { recursive: true, force: true })
      try {
        writeTree(src, { 'manifest.yaml': 'x', [name]: 'x' })
      } catch {
        continue // nom que ce système de fichiers refuse (périphérique Windows)
      }
      if (!existsSync(join(src, ...name.split('/')))) continue
      const res = await copyFolderBounded(src, join(tmp, 'dst'))
      expect(res, name).toMatchObject({ ok: false, error: 'forbidden-file' })
      if (!res.ok && name !== 'tests/con.py') expect(res.detail).toBe(name)
      expect(existsSync(join(tmp, 'dst'))).toBe(false)
    }
  })

  it('LICENSE et NOTICE sans extension sont admis', async () => {
    const src = join(tmp, 'src')
    writeTree(src, { LICENSE: 'MIT', NOTICE: 'n', 'manifest.yaml': 'x' })
    expect((await copyFolderBounded(src, join(tmp, 'dst'))).ok).toBe(true)
  })

  it('lien de fichier ou jonction de dossier dans le dossier importé → symlink, cible intacte', async () => {
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'secret.py': 'secret' })
    const src = join(tmp, 'src')
    writeTree(src, { 'manifest.yaml': 'x' })
    if (linkDir(outside, join(src, 'linked'))) {
      const res = await copyFolderBounded(src, join(tmp, 'dst'))
      expect(res).toMatchObject({ ok: false, error: 'symlink', detail: 'linked' })
      expect(existsSync(join(tmp, 'dst'))).toBe(false)
      expect(readFileSync(join(outside, 'secret.py'), 'utf8')).toBe('secret')
    }
    const src2 = join(tmp, 'src2')
    writeTree(src2, { 'manifest.yaml': 'x' })
    if (linkFile(join(outside, 'secret.py'), join(src2, 'module.py'))) {
      expect(await copyFolderBounded(src2, join(tmp, 'dst2'))).toMatchObject({ ok: false, error: 'symlink' })
    }
    // Un lien rangé dans un dossier ignoré n'est jamais suivi non plus (dossier non parcouru).
    const src3 = join(tmp, 'src3')
    writeTree(src3, { 'manifest.yaml': 'x', '__pycache__/a.pyc': '' })
    if (linkDir(outside, join(src3, '__pycache__', 'inner'))) {
      const res = await copyFolderBounded(src3, join(tmp, 'dst3'))
      expect(res.ok).toBe(true)
      expect(existsSync(join(tmp, 'dst3', '__pycache__'))).toBe(false)
    }
  })

  it('la source elle-même en lien → symlink ; source absente → source-invalid', async () => {
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'manifest.yaml': 'x' })
    if (linkDir(outside, join(tmp, 'linked-src'))) {
      expect(await copyFolderBounded(join(tmp, 'linked-src'), join(tmp, 'dst'))).toMatchObject({
        ok: false,
        error: 'symlink'
      })
    }
    expect(await copyFolderBounded(join(tmp, 'nope'), join(tmp, 'dst4'))).toMatchObject({
      ok: false,
      error: 'source-invalid'
    })
  })

  it('deux noms ne différant que par la casse → forbidden-file', async () => {
    const src = join(tmp, 'src')
    writeTree(src, { 'manifest.yaml': 'x', 'Module.py': 'a' })
    try {
      writeFileSync(join(src, 'module.py'), 'b', { flag: 'wx' })
    } catch {
      return // système de fichiers insensible à la casse : la collision ne peut pas exister
    }
    expect(await copyFolderBounded(src, join(tmp, 'dst'))).toMatchObject({ ok: false, error: 'forbidden-file' })
    expect(existsSync(join(tmp, 'dst'))).toBe(false)
  })

  it('n’écrit jamais dans une cible existante', async () => {
    const src = join(tmp, 'src')
    writeTree(src, MODULE_FILES)
    const dst = join(tmp, 'dst')
    writeTree(dst, { 'keep.txt': 'keep' })
    expect(await copyFolderBounded(src, dst)).toMatchObject({ ok: false, error: 'io' })
  })
})

describe('hashInstalledTree', () => {
  it('ignore caches et bytecode ; tout autre changement modifie l’empreinte', async () => {
    const dir = join(tmp, 'mod')
    writeTree(dir, MODULE_FILES)
    const base = await installedTreeDigest(dir)
    expect(base).toBe(treeDigest(listed(MODULE_FILES)))

    writeTree(dir, { '__pycache__/module.cpython-312.pyc': 'x', '.pytest_cache/a': 'x', 'old.pyo': 'x' })
    expect(await installedTreeDigest(dir)).toBe(base)

    writeTree(dir, { 'notes.txt': 'hello' })
    expect(await installedTreeDigest(dir)).not.toBe(base)
    rmSync(join(dir, 'notes.txt'))
    expect(await installedTreeDigest(dir)).toBe(base)

    writeFileSync(join(dir, 'module.py'), 'print("changed")\n')
    expect(await installedTreeDigest(dir)).not.toBe(base)
    writeFileSync(join(dir, 'module.py'), MODULE_FILES['module.py'])
    rmSync(join(dir, 'README.md'))
    expect(await installedTreeDigest(dir)).not.toBe(base)
  })

  it('un fichier d’un type inattendu compte aussi (ajout = modifié)', async () => {
    const dir = join(tmp, 'mod')
    writeTree(dir, MODULE_FILES)
    const base = await installedTreeDigest(dir)
    writeTree(dir, { 'payload.exe': 'MZ' })
    const after = await installedTreeDigest(dir)
    expect(after).not.toBeNull()
    expect(after).not.toBe(base)
  })

  it('null si le dossier manque, est un lien, contient un lien ou dépasse un plafond', async () => {
    expect(await hashInstalledTree(join(tmp, 'nope'))).toBeNull()
    const dir = join(tmp, 'mod')
    writeTree(dir, MODULE_FILES)
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'x.py': 'x' })
    if (linkDir(dir, join(tmp, 'mod-link'))) expect(await hashInstalledTree(join(tmp, 'mod-link'))).toBeNull()
    if (linkDir(outside, join(dir, 'vendored'))) expect(await hashInstalledTree(dir)).toBeNull()

    const big = join(tmp, 'big')
    writeTree(big, { 'a.txt': Buffer.alloc(MARKET_LIMITS.maxFileBytes + 1, 0x61) })
    expect(await hashInstalledTree(big)).toBeNull()
    const deep = join(tmp, 'deep')
    writeTree(deep, { 'a/b/c/d.py': 'x' })
    expect(await hashInstalledTree(deep)).toBeNull()
  })
})

describe('listUserDirs / isModuleFolder', () => {
  it('ne garde que les vrais dossiers au slug valide qui ont un manifest.yaml ordinaire', async () => {
    const root = join(tmp, 'cosint-modules')
    writeTree(root, {
      'good_mod/manifest.yaml': 'x',
      'another/manifest.yaml': 'x',
      'no_manifest/module.py': 'x',
      'Bad-Name/manifest.yaml': 'x',
      '_hidden/manifest.yaml': 'x',
      'all/manifest.yaml': 'x',
      'file_entry': 'x'
    })
    mkdirSync(join(root, 'manifest_is_dir', 'manifest.yaml'), { recursive: true })
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'manifest.yaml': 'x' })
    const linked = linkDir(outside, join(root, 'linked_mod'))
    expect(await listUserDirs(root)).toEqual(['another', 'good_mod'])
    expect(await isModuleFolder(join(root, 'good_mod'))).toBe(true)
    expect(await isModuleFolder(join(root, 'no_manifest'))).toBe(false)
    if (linked) expect(await isModuleFolder(join(root, 'linked_mod'))).toBe(false)
  })

  it('liste vide si le dossier manque ou est lui-même un lien', async () => {
    expect(await listUserDirs(join(tmp, 'nope'))).toEqual([])
    const real = join(tmp, 'real')
    writeTree(real, { 'good_mod/manifest.yaml': 'x' })
    if (linkDir(real, join(tmp, 'link'))) expect(await listUserDirs(join(tmp, 'link'))).toEqual([])
  })
})

describe('traces (cosint-market.json)', () => {
  const record = {
    slug: 'demo_mod',
    source: 'market' as const,
    version: '1.0.0',
    digest: 'a'.repeat(64),
    installedAt: '2026-01-01T00:00:00.000Z'
  }

  it('aller-retour, écriture atomique sans fichier temporaire restant', async () => {
    const file = marketRecordFile(tmp)
    const other = { ...record, slug: 'alpha_mod', source: 'import' as const }
    await writeMarketRecords(file, [record, other])
    expect(await readMarketRecords(file)).toEqual([other, record])
    expect(readdirSync(tmp)).toEqual(['cosint-market.json'])
  })

  it('fichier absent, corrompu ou hors format → aucune trace, sans lever', async () => {
    const file = marketRecordFile(tmp)
    expect(await readMarketRecords(file)).toEqual([])
    for (const text of ['{not json', '[]', '{"schema":2,"records":[]}', '{"schema":1,"records":{}}', '']) {
      writeFileSync(file, text)
      expect(await readMarketRecords(file)).toEqual([])
    }
    writeFileSync(file, Buffer.alloc(300 * 1024, 0x20))
    expect(await readMarketRecords(file)).toEqual([])
  })

  it('une trace invalide est ignorée seule ; un slug en double ne compte qu’une fois', async () => {
    const file = marketRecordFile(tmp)
    writeFileSync(
      file,
      JSON.stringify({
        schema: 1,
        records: [
          record,
          { ...record, version: '9.9.9' },
          { ...record, slug: '../evil' },
          { ...record, slug: 'bad_source', source: 'web' },
          { ...record, slug: 'bad_digest', digest: 'xyz' },
          { ...record, slug: 'no_version', version: '' },
          'text',
          null,
          { ...record, slug: 'kept_mod', installedAt: 42 }
        ]
      })
    )
    expect(await readMarketRecords(file)).toEqual([record, { ...record, slug: 'kept_mod', installedAt: '' }])
  })
})

describe('dossiers d’opération et balayage', () => {
  it('createOpDir : nom de 8 chiffres hexadécimaux, marqueur posé, suivi dans `live`', async () => {
    const root = marketStagingRoot(tmp)
    mkdirSync(root)
    const live = new Set<string>()
    const op = await createOpDir(root, live)
    expect(OP_DIR_RE.test(op.slice(root.length + 1))).toBe(true)
    expect(readFileSync(join(op, OWNER_MARKER), 'utf8')).toBe(String(process.pid))
    expect(live.has(op)).toBe(true)
    await disposeOpDir(op, live)
    expect(existsSync(op)).toBe(false)
    expect(live.size).toBe(0)
  })

  it('createOpDir échoue si le dossier de préparation manque (jamais créé en cascade)', async () => {
    const live = new Set<string>()
    await expect(createOpDir(join(tmp, 'missing-root'), live)).rejects.toThrow()
    expect(live.size).toBe(0)
  })

  it('balaie les restes : processus mort ou soi-même, jamais une instance vivante ni `keep`', async () => {
    const root = marketStagingRoot(tmp)
    const make = (name: string, pid: number | null): string => {
      const dir = join(root, name)
      writeTree(dir, { 'old/module.py': 'x' })
      if (pid !== null) writeFileSync(join(dir, OWNER_MARKER), String(pid))
      return dir
    }
    make('aaaaaaaa', 111) // processus disparu
    make('bbbbbbbb', 222) // autre instance vivante
    make('cccccccc', 999) // ce processus, abandonné
    const kept = make('dddddddd', 999) // ce processus, en cours
    const fresh = make('eeeeeeee', null) // sans marqueur, récent
    const stale = make('ffffffff', null) // sans marqueur, ancien
    const longAgo = new Date(Date.now() - 2 * 60 * 60_000)
    utimesSync(stale, longAgo, longAgo)
    make('not-an-op-dir', 111)
    make('ABCDEF12', 111)
    writeTree(root, { '12345678': 'a file, not a directory' })
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'precious.txt': 'keep me' })
    const linked = linkDir(outside, join(root, '0a0a0a0a'))

    const removed = await sweepMarketLeftovers(root, {
      keep: new Set([kept]),
      selfPid: 999,
      isAlive: (pid) => pid === 222,
      now: Date.now(),
      unmarkedMinAgeMs: 60 * 60_000
    })
    expect(removed.sort()).toEqual(['aaaaaaaa', 'cccccccc', 'ffffffff'])
    expect(existsSync(join(root, 'bbbbbbbb'))).toBe(true)
    expect(existsSync(kept)).toBe(true)
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(join(root, 'not-an-op-dir'))).toBe(true)
    expect(existsSync(join(root, '12345678'))).toBe(true)
    if (linked) expect(existsSync(join(root, '0a0a0a0a'))).toBe(true)
    expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('keep me')
  })

  it('un reste contenant une jonction vers l’extérieur est supprimé sans toucher la cible', async () => {
    const root = marketStagingRoot(tmp)
    const dir = join(root, 'aaaaaaaa')
    writeTree(dir, { [OWNER_MARKER]: '111', 'old/module.py': 'x' })
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'precious.txt': 'keep me' })
    if (!linkDir(outside, join(dir, 'old', 'escape'))) return
    const removed = await sweepMarketLeftovers(root, {
      keep: new Set(),
      selfPid: 999,
      isAlive: () => false,
      now: Date.now(),
      unmarkedMinAgeMs: 0
    })
    expect(removed).toEqual(['aaaaaaaa'])
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('keep me')
  })

  it('ne balaie rien si le dossier de préparation manque ou est un lien', async () => {
    const opts = { keep: new Set<string>(), selfPid: 999, isAlive: () => false, now: Date.now(), unmarkedMinAgeMs: 0 }
    expect(await sweepMarketLeftovers(join(tmp, 'nope'), opts)).toEqual([])
    const outside = join(tmp, 'outside')
    writeTree(outside, { 'aaaaaaaa/x.txt': 'keep me' })
    if (linkDir(outside, join(tmp, 'staging-link'))) {
      expect(await sweepMarketLeftovers(join(tmp, 'staging-link'), opts)).toEqual([])
      expect(existsSync(join(outside, 'aaaaaaaa', 'x.txt'))).toBe(true)
    }
  })
})

describe('renameRetry', () => {
  function errno(code: string): NodeJS.ErrnoException {
    const error: NodeJS.ErrnoException = new Error(code)
    error.code = code
    return error
  }

  it('reprend sur EBUSY / EPERM / EACCES puis réussit', async () => {
    let calls = 0
    await renameRetry('a', 'b', {
      delayMs: 0,
      rename: async () => {
        if (++calls < 3) throw errno(calls === 1 ? 'EBUSY' : 'EPERM')
      }
    })
    expect(calls).toBe(3)
  })

  it('abandonne après les reprises, sans reprise pour une autre erreur', async () => {
    let calls = 0
    await expect(
      renameRetry('a', 'b', {
        delayMs: 0,
        tries: 2,
        rename: async () => {
          calls++
          throw errno('EBUSY')
        }
      })
    ).rejects.toMatchObject({ code: 'EBUSY' })
    expect(calls).toBe(3)
    calls = 0
    await expect(
      renameRetry('a', 'b', {
        delayMs: 0,
        rename: async () => {
          calls++
          throw errno('ENOENT')
        }
      })
    ).rejects.toMatchObject({ code: 'ENOENT' })
    expect(calls).toBe(1)
  })

  it('renomme réellement un dossier, et classe les erreurs', async () => {
    writeTree(join(tmp, 'from'), { 'a.txt': 'x' })
    await renameRetry(join(tmp, 'from'), join(tmp, 'to'))
    expect(readFileSync(join(tmp, 'to', 'a.txt'), 'utf8')).toBe('x')
    expect(renameErrorCode(errno('EBUSY'))).toBe('locked')
    expect(renameErrorCode(errno('EPERM'))).toBe('locked')
    expect(renameErrorCode(errno('EACCES'))).toBe('locked')
    expect(renameErrorCode(errno('ENOSPC'))).toBe('io')
    expect(renameErrorCode(null)).toBe('io')
  })
})
