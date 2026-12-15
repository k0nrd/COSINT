// Configuration d'empaquetage (T-0005) : electron-builder.yml, build/installer.nsh et les
// scripts de construction de package.json.
//
// Lecture LIGNE PAR LIGNE, comme tests/moduleMarketIndex.test.ts : js-yaml n'est pas une
// dépendance déclarée du dépôt, et ce test doit rester lisible sans analyseur. Le format
// attendu (indentation de deux espaces, exclusions écrites « - '!…' ») est celui du fichier.
//
// Ce qui est verrouillé ici :
//  - app.asar ne reçoit que les trois bundles d'electron-vite (C6 : plus de out/types-*) ;
//  - les fixtures, tests et CI (.github) des modules livrés restent au dépôt (I28), sans
//    emporter module.py, manifest.yaml ni data/ ;
//  - les quatre licences sont posées à la racine de resources/ (I7, contrat avec
//    scripts/check-packaged.mjs), APRÈS le bloc addons/locks que lit moduleMarketIndex ;
//  - le .deb recommande python3 et python3-venv (I17) ;
//  - les licences sont générées avant electron-builder, qui reste la DERNIÈRE commande (la
//    CI ajoute « -- --publish never » à la fin de la ligne) ;
//  - la question de désinstallation existe dans les trois langues de l'installeur, cite
//    tout ce qu'elle efface, et garde « Non » par défaut (I18) ; l'ordre des lignes de la macro
//    (cibles IDYES/IDNO, SetShellVarContext rétabli sur les deux chemins) est verrouillé par indices.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')

const rawLines = (rel: string): string[] => readFileSync(join(ROOT, rel), 'utf8').split(/\r?\n/)
const trimmedLines = (rel: string): string[] => rawLines(rel).map((l) => l.trim())

/** Lignes (non coupées) d'un bloc de premier niveau du YAML : de `key:` à la clé suivante. */
const topLevelBlock = (lines: string[], key: string): string[] => {
  const start = lines.indexOf(`${key}:`)
  expect(start, `bloc « ${key}: » introuvable`).toBeGreaterThanOrEqual(0)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^[A-Za-z]/.test(l))
  return end === -1 ? rest : rest.slice(0, end)
}

// ——— Mini-moteur de motifs, même logique que tests/moduleMarketIndex.test.ts ———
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

/** Exclusions « - '!…' » du filtre de `- from: cosint` (jusqu'au bloc addons/locks). */
const cosintExclusions = (): string[] => {
  const lines = trimmedLines('electron-builder.yml')
  const start = lines.indexOf('- from: cosint')
  const end = lines.indexOf('- from: addons/locks')
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return lines.slice(start, end).flatMap((l) => {
    const match = /^- '!(.+)'$/.exec(l)
    return match ? [match[1]] : []
  })
}
const isPackaged = (relToCosint: string, exclusions: string[]): boolean =>
  !exclusions.some((glob) => expandBraces(glob).some((g) => globToRegExp(g).test(relToCosint)))

const walkFiles = (dir: string, rel = ''): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    const relPath = rel ? `${rel}/${name}` : name
    return statSync(full).isDirectory() ? walkFiles(full, relPath) : [relPath]
  })

describe('electron-builder.yml', () => {
  it('app.asar ne reçoit que out/main, out/preload et out/renderer (pas out/types-*)', () => {
    const lines = trimmedLines('electron-builder.yml')
    const files = topLevelBlock(rawLines('electron-builder.yml'), 'files')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- '))
    expect(files).toEqual(["- 'out/main/**'", "- 'out/preload/**'", "- 'out/renderer/**'"])
    expect(lines).not.toContain("- 'out/**'")
    expect(lines.some((l) => l.includes('types-') && l.startsWith('- '))).toBe(false)
  })

  it('le filtre de cosint exclut tests, fixtures et CI des modules livrés', () => {
    const exclusions = cosintExclusions()
    // Écritures exactes : le test du Market (moduleMarketIndex) les lit telles quelles.
    expect(exclusions).toContain('modules/*/tests{,/**}')
    expect(exclusions).toContain('modules/*/fixtures{,/**}')
    expect(exclusions).toContain('modules/*/.github{,/**}')
    for (const rel of [
      'modules/x/fixtures',
      'modules/x/fixtures/hit.html',
      'modules/x/fixtures/sub/profil.json',
      'modules/x/tests/test_x.py',
      'modules/x/.github',
      'modules/mastodon_profile/.github/workflows/module-ci.yml',
    ]) {
      expect(isPackaged(rel, exclusions), rel).toBe(false)
    }
    for (const rel of [
      'modules/__init__.py',
      'modules/x/module.py',
      'modules/x/manifest.yaml',
      'modules/x/README.md',
      'modules/x/LEGAL.md',
      'modules/x/LICENSE',
      'modules/x/data/liste.txt',
      'modules/x/data/fixtures.json',
      'modules/x/data/sub/tests.csv',
      'requirements.lock.txt',
    ]) {
      expect(isPackaged(rel, exclusions), rel).toBe(true)
    }
  })

  it('sur le vrai dépôt, chaque module livré garde module.py, manifest.yaml et data/', () => {
    const exclusions = cosintExclusions()
    const modulesDir = join(ROOT, 'cosint', 'modules')
    const modules = readdirSync(modulesDir).filter(
      (name) => statSync(join(modulesDir, name)).isDirectory() && existsSync(join(modulesDir, name, 'manifest.yaml')),
    )
    expect(modules.length).toBeGreaterThan(5)
    for (const name of modules) {
      const files = walkFiles(join(modulesDir, name)).map((rel) => `modules/${name}/${rel}`)
      const shipped = files.filter((rel) => isPackaged(rel, exclusions))
      expect(shipped, name).toContain(`modules/${name}/module.py`)
      expect(shipped, name).toContain(`modules/${name}/manifest.yaml`)
      for (const rel of files.filter((f) => f.startsWith(`modules/${name}/data/`))) {
        expect(isPackaged(rel, exclusions), rel).toBe(true)
      }
      // Rien de caché (.github, caches d'outils…) ni de fixture ne part dans l'installeur.
      for (const rel of shipped) {
        const segments = rel.split('/').slice(2)
        expect(segments.some((s) => s.startsWith('.')), rel).toBe(false)
        expect(segments[0] === 'fixtures' || segments[0] === 'tests', rel).toBe(false)
      }
    }
  })

  it('les quatre licences vont à la racine de resources/, après le bloc addons/locks', () => {
    const lines = trimmedLines('electron-builder.yml')
    const extra = topLevelBlock(rawLines('electron-builder.yml'), 'extraResources').map((l) => l.trim())
    const locks = lines.indexOf('- from: addons/locks')
    expect(locks).toBeGreaterThanOrEqual(0)
    const pairs: Array<[string, string]> = [
      ['THIRD_PARTY.md', 'THIRD_PARTY.md'],
      ['src/renderer/src/assets/fonts/LICENSE-IBM-Plex.txt', 'LICENSE-IBM-Plex.txt'],
      ['build/licenses-npm.txt', 'licenses-npm.txt'],
      ['LICENSE', 'LICENSE'],
    ]
    for (const [from, to] of pairs) {
      const at = lines.indexOf(`- from: ${from}`)
      expect(at, from).toBeGreaterThan(locks)
      // `to:` explicite, nom de FICHIER (un `to:` de dossier créerait un fichier de ce nom).
      expect(lines[at + 1], from).toBe(`to: ${to}`)
      expect(extra, from).toContain(`- from: ${from}`)
      // Les sources versionnées existent ; licenses-npm.txt est généré par build:licenses.
      if (from !== 'build/licenses-npm.txt') expect(existsSync(join(ROOT, from)), from).toBe(true)
    }
  })

  it('le .deb recommande libappindicator3-1, python3 et python3-venv', () => {
    const deb = topLevelBlock(rawLines('electron-builder.yml'), 'deb').map((l) => l.trim())
    const recommends = deb.indexOf('recommends:')
    expect(recommends).toBeGreaterThanOrEqual(0)
    const items = deb.slice(recommends + 1).filter((l) => l.startsWith('- '))
    expect(items).toEqual(['- libappindicator3-1', '- python3', '- python3-venv'])
  })

  it('mainteneur générique gardé, aucune autre adresse e-mail', () => {
    const text = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')
    expect(trimmedLines('electron-builder.yml')).toContain('maintainer: COSINT <cosint@interne.local>')
    const emails = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
    expect(new Set(emails)).toEqual(new Set(['cosint@interne.local']))
    expect(text).not.toMatch(/remplacez par votre contact/i)
  })
})

describe('package.json : scripts de construction', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }

  it('build:licenses existe et lance scripts/collect-licenses.mjs', () => {
    expect(pkg.scripts['build:licenses']).toContain('scripts/collect-licenses.mjs')
  })

  it.each(['build:win', 'build:linux', 'release'])('%s génère les licences avant electron-builder, qui reste la dernière commande', (name) => {
    const commands = (pkg.scripts[name] ?? '').split('&&').map((c) => c.trim())
    const licenses = commands.indexOf('npm run build:licenses')
    const builder = commands.findIndex((c) => c.startsWith('electron-builder'))
    expect(licenses, name).toBeGreaterThanOrEqual(0)
    expect(builder, name).toBeGreaterThan(licenses)
    expect(builder, name).toBe(commands.length - 1)
  })
})

describe('build/installer.nsh : question de désinstallation', () => {
  const bytes = readFileSync(join(ROOT, 'build', 'installer.nsh'))
  const text = bytes.toString('utf8')
  const lines = text.split(/\r?\n/)
  /** LangString <id> <LCID> "<texte>" : le texte ne contient aucun guillemet droit. */
  const langStrings = (): Array<{ id: string; lcid: number; text: string }> =>
    lines
      .filter((l) => l.startsWith('LangString '))
      .map((l) => {
        const match = /^LangString (\S+) (\d+) "([^"]*)"$/.exec(l)
        expect(match, l.slice(0, 60)).not.toBeNull()
        return { id: match![1], lcid: Number(match![2]), text: match![3] }
      })

  it('UTF-8 sans BOM (makensis -INPUTCHARSET UTF8)', () => {
    expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf])
    // Caractère de remplacement : signe d'un fichier enregistré dans un autre encodage.
    expect(text).not.toContain(String.fromCharCode(0xfffd))
    expect(Buffer.from(text, 'utf8').equals(bytes)).toBe(true)
  })

  it('chaque LangString existe en français, anglais et polonais (LCID numériques), et seulement eux', () => {
    const all = langStrings()
    expect(all.length).toBeGreaterThanOrEqual(3)
    const ids = [...new Set(all.map((s) => s.id))]
    for (const id of ids) {
      const lcids = all.filter((s) => s.id === id).map((s) => s.lcid)
      // -WX : une langue oubliée ou définie deux fois fait échouer la construction.
      expect(lcids.slice().sort((a, b) => a - b), id).toEqual([1033, 1036, 1045])
    }
    // Inclus AVANT MUI_LANGUAGE : les constantes ${LANG_…} n'existent pas encore.
    expect(text).not.toContain('${LANG_')
  })

  it('chaque texte cite tout ce qui est effacé', () => {
    for (const { id, lcid, text: message } of langStrings()) {
      for (const word of ['$APPDATA\\COSINT', 'python-env', 'addons', 'cosint-modules', 'logs']) {
        expect(message, `${id} ${lcid}`).toContain(word)
      }
      expect(message, `${id} ${lcid}`).toContain('$\\r$\\n')
    }
  })

  it('« Non » par défaut, jamais pendant une mise à jour, et seul $APPDATA\\COSINT est effacé', () => {
    expect(text).toContain('!macro customUnInstall')
    expect(text).toContain('${isUpdated}')
    const messageBox = lines.find((l) => l.trim().startsWith('MessageBox '))
    expect(messageBox).toBeDefined()
    expect(messageBox).toContain('MB_DEFBUTTON2')
    expect(messageBox).toContain('/SD IDNO')
    expect(messageBox).toContain('$(cosintAskDeleteData)')
    const guard = lines.findIndex((l) => l.trim() === '${ifNot} ${isUpdated}')
    expect(guard).toBeGreaterThanOrEqual(0)
    expect(guard).toBeLessThan(lines.indexOf(messageBox!))
    const rmdirs = lines.filter((l) => /^\s*RMDir\b/.test(l)).map((l) => l.trim())
    expect(rmdirs).toEqual(['RMDir /r "$APPDATA\\COSINT"'])
    // Installation « pour tous » : $APPDATA doit désigner l'utilisateur, puis être rétabli.
    expect(text).toContain('SetShellVarContext current')
    expect(text).toContain('SetShellVarContext all')
  })

  // Verrouille l'ORDRE des lignes de la macro, par indices : une inversion des cibles de la
  // MessageBox ou un SetShellVarContext déplacé compileraient sans erreur NSIS, mais « Non »
  // (défaut) ou le mode silencieux effaceraient les données, ou le désinstallateur resterait en
  // contexte « current » sur le chemin « Non ».
  it('customUnInstall : IDYES efface, IDNO (et /SD IDNO) conserve, et le contexte est rétabli sur les deux chemins', () => {
    const start = lines.findIndex((l) => l.trim() === '!macro customUnInstall')
    expect(start, '!macro customUnInstall introuvable').toBeGreaterThanOrEqual(0)
    const end = lines.findIndex((l, i) => i > start && l.trim() === '!macroend')
    expect(end, '!macroend introuvable').toBeGreaterThan(start)

    // Indices (dans `lines`) des lignes de la macro dont le texte nettoyé satisfait `pred`.
    const within = (pred: (l: string) => boolean): number[] =>
      lines.flatMap((l, i) => (i > start && i < end && pred(l.trim()) ? [i] : []))
    // Exactement une occurrence, sinon l'assertion suivante ne désignerait plus une ligne précise.
    const only = (what: string, found: number[]): number => {
      expect(found.length, `${what} : une seule occurrence attendue dans la macro`).toBe(1)
      return found[0]
    }
    // Blocs de LogicLib (insensibles à la casse : « ${endIf} » comme « ${endif} »).
    const isOpen = (l: string): boolean => /^\$\{(?:if|ifnot|unless)\}/i.test(l)
    const isElse = (l: string): boolean => /^\$\{else/i.test(l)
    const isClose = (l: string): boolean => /^\$\{endif\}$/i.test(l)
    const isBlankOrComment = (l: string): boolean => l.trim() === '' || l.trim().startsWith(';')

    // Garde « ${ifNot} ${isUpdated} » et sa fin : tout ce qui suit doit y être enfermé.
    const guard = only('garde ifNot isUpdated', within((l) => l === '${ifNot} ${isUpdated}'))
    let depth = 0
    let guardEnd = -1
    for (let i = guard; i < end && guardEnd === -1; i++) {
      const l = lines[i].trim()
      if (isOpen(l)) depth += 1
      else if (isClose(l) && --depth === 0) guardEnd = i
    }
    expect(guardEnd, 'fin de la garde introuvable (blocs déséquilibrés)').toBeGreaterThan(guard)
    expect(lines.slice(guardEnd + 1, end).every(isBlankOrComment), 'du code après la garde').toBe(true)

    // MessageBox : « Non » en mode silencieux, cibles IDYES / IDNO distinctes.
    const mb = only('MessageBox', within((l) => l.startsWith('MessageBox ')))
    expect(mb).toBeGreaterThan(guard)
    expect(mb).toBeLessThan(guardEnd)
    const box = lines[mb]
    expect(box).toMatch(/\/SD IDNO\b/)
    const yesTarget = /\bIDYES (?!ID)(\w+)/.exec(box)?.[1]
    const noTarget = /\bIDNO (?!ID)(\w+)/.exec(box)?.[1]
    expect(yesTarget, 'cible de IDYES').toBeDefined()
    expect(noTarget, 'cible de IDNO').toBeDefined()
    expect(yesTarget).not.toBe(noTarget)

    // IDYES : l'étiquette placée juste avant RMDir (seuls blancs et commentaires entre les deux).
    const rmdir = only('RMDir', within((l) => /^RMDir\b/.test(l)))
    const yesAt = only(`étiquette ${yesTarget}`, within((l) => l === `${yesTarget}:`))
    expect(yesAt).toBeGreaterThan(mb)
    expect(yesAt).toBeLessThan(rmdir)
    expect(lines.slice(yesAt + 1, rmdir).every(isBlankOrComment), 'du code entre l’étiquette IDYES et RMDir').toBe(true)
    // IDNO : une étiquette placée APRÈS RMDir, qui saute donc la suppression.
    const noAt = only(`étiquette ${noTarget}`, within((l) => l === `${noTarget}:`))
    expect(noAt).toBeGreaterThan(rmdir)
    expect(noAt).toBeLessThan(guardEnd)

    // Contexte : « current » avant la question, « all » rétabli APRÈS l'étiquette IDNO, donc sur
    // les deux chemins (Oui : après RMDir ; Non : en sautant RMDir), et toujours dans la garde.
    expect(within((l) => l.startsWith('SetShellVarContext ')).length, 'SetShellVarContext inattendu').toBe(2)
    const toCurrent = only('SetShellVarContext current', within((l) => l === 'SetShellVarContext current'))
    const toAll = only('SetShellVarContext all', within((l) => l === 'SetShellVarContext all'))
    expect(toCurrent).toBeGreaterThan(guard)
    expect(toCurrent).toBeLessThan(mb)
    expect(toAll).toBeGreaterThan(noAt)
    expect(toAll).toBeLessThan(guardEnd)

    // Chaque SetShellVarContext est dans le « then » d'un bloc « ${if} $installMode == "all" ».
    const stack: string[] = []
    const enclosing = new Map<number, string>()
    for (let i = start + 1; i < end; i++) {
      const l = lines[i].trim()
      if (isClose(l)) stack.pop()
      else if (isOpen(l)) stack.push(l)
      else if (isElse(l)) stack[stack.length - 1] = l
      else if (l.startsWith('SetShellVarContext ')) enclosing.set(i, stack[stack.length - 1] ?? '(aucun bloc)')
    }
    for (const at of [toCurrent, toAll]) {
      expect(enclosing.get(at), lines[at].trim()).toMatch(/^\$\{if\} \$installMode == "all"$/i)
    }
  })

  it('les étiquettes visées par la MessageBox existent, une seule fois chacune', () => {
    const labels = lines.map((l) => /^\s*([A-Za-z_]\w*):\s*$/.exec(l)?.[1]).filter((l): l is string => l !== undefined)
    expect(new Set(labels).size).toBe(labels.length)
    const messageBox = lines.find((l) => l.trim().startsWith('MessageBox ')) ?? ''
    // « /SD IDNO IDYES … » : la cible est le mot qui suit IDYES ou IDNO et n'est pas un autre ID.
    const targets = [...messageBox.matchAll(/\bID(?:YES|NO) (?!ID)(\w+)/g)].map((m) => m[1])
    expect(targets.length).toBe(2)
    for (const target of targets) expect(labels, target).toContain(target)
  })
})
