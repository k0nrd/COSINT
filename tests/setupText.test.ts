/**
 * v2.0 (T-0009, constat I6) — journal de préparation de Python et titre du choix de
 * l'interpréteur, traduits dans la langue du processus principal (src/main/locale.ts).
 *
 *  1. la table SETUP_TEXT a les mêmes entrées dans les 3 langues, aucune vide, et chaque
 *     fonction rend un texte qui contient ses paramètres ;
 *  2. le français est identique, au caractère près, aux textes qui étaient écrits en dur
 *     dans modules.ts (recopiés ici AVANT la modification) ;
 *  3. garde sur le source de modules.ts : plus aucun texte français en dur dans runSetup ni
 *     dans le titre du dialogue (deux textes sont au milieu d'une expression, donc une
 *     simple recherche de `progress('` ne suffirait pas) ;
 *  4. le VRAI modules.ts (Electron et runCli simulés) écrit son journal et son titre dans la
 *     langue courante : aucun venv créé, aucun Python lancé, aucun réseau.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { mainLocale, setMainLocale } from '../src/main/locale'
import { SETUP_TEXT, type SetupText } from '../src/main/setupText'
import type { RunCliOptions, RunCliResult } from '../src/main/cosintCli'
import { ENGINE_PYTHON_RANGE } from '../src/shared/pythonSupport'
import type { WindowLang } from '../src/main/windowsCore'

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown

const h = vi.hoisted(() => ({
  userData: '',
  appPath: '',
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>(),
  pickOptions: [] as Array<{ title?: string }>,
  cli: null as ((argv: string[], opts: RunCliOptions) => Promise<unknown>) | null
}))

vi.mock('electron', () => ({
  app: {
    on: () => undefined,
    getVersion: () => '9.9.9',
    getPath: () => h.userData,
    getAppPath: () => h.appPath,
    isPackaged: false,
    quit: () => undefined
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showOpenDialog: async (options: { title?: string }) => {
      h.pickOptions.push(options)
      return { canceled: true, filePaths: [] }
    },
    showMessageBox: async () => ({ response: 1, checkboxChecked: false })
  },
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      h.handlers.set(channel, fn)
    }
  },
  shell: { openPath: async () => '' },
  net: { fetch: async () => new Response('', { status: 500 }) }
}))

vi.mock('../src/main/windows', () => ({
  ownerIdOf: (sender: unknown) => {
    const id = (sender as { id?: unknown } | null)?.id
    return typeof id === 'number' ? id : -1
  },
  onWindowClosed: () => undefined,
  onWindowRendererGone: () => undefined,
  notifySharedChanged: () => undefined,
  broadcastToWindows: () => 0
}))

vi.mock('../src/main/cosintCli', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/cosintCli')>()
  return {
    ...real,
    runCli: (_exe: string, _pre: string[], argv: string[], opts: RunCliOptions) =>
      (h.cli as NonNullable<typeof h.cli>)(argv, opts) as Promise<RunCliResult>
  }
})

const LANGS: WindowLang[] = ['fr', 'en', 'pl']
const RANGE = '3.11 – 3.14'
const LOCK = 'requirements.lock.txt'

/** Lecture d'un source du dépôt, fins de ligne normalisées (comme tests/arrangeMenu.test.ts). */
const lf = (text: string): string => text.replace(/\r\n/g, '\n')
const source = (file: string): string => lf(readFileSync(resolve(__dirname, '..', file), 'utf8'))

/** Rend le texte d'une entrée, avec des paramètres reconnaissables pour les fonctions. */
function render(text: SetupText, key: keyof SetupText): string {
  const entry = text[key]
  if (typeof entry === 'string') return entry
  switch (key) {
    case 'lockMissing':
    case 'lockInvalid':
      return text[key](LOCK)
    case 'pythonTooNew':
    case 'pythonTooOld':
      return text[key]('3.15.0', RANGE)
    case 'pythonMissing':
    case 'pickPythonTitle':
      return text[key](RANGE)
    case 'creatingEnv':
      return text.creatingEnv('3.12.1')
    default:
      throw new Error(`entrée inconnue : ${String(key)}`)
  }
}

/**
 * Textes français qui étaient écrits en dur dans runSetup et dans modules:pick-python
 * (recopiés AVANT la modification de modules.ts). Apostrophes droites, « … » en un seul
 * caractère, tiret demi-cadratin dans la plage : exactement comme dans le source d'alors.
 */
const FRANCAIS_ACTUEL: Record<keyof SetupText, string> = {
  lockMissing: 'Verrou des dépendances introuvable (requirements.lock.txt).',
  lockInvalid: 'Verrou des dépendances invalide (requirements.lock.txt).',
  pythonTooNew: 'Python 3.15.0 est trop récent : versions prises en charge 3.11 – 3.14.',
  pythonTooOld: 'Python 3.15.0 est trop ancien : versions prises en charge 3.11 – 3.14.',
  pythonMissing: 'Python introuvable : versions prises en charge 3.11 – 3.14.',
  creatingEnv: "Python 3.12.1 : création de l'environnement…",
  venvFailed: "Échec de la création de l'environnement.",
  installingDeps: 'Installation des dépendances (pip)…',
  installTimeout: "Délai dépassé pendant l'installation.",
  pipFailed: 'Échec de pip.',
  ready: 'Environnement prêt.',
  importsFail: "Installation terminée, mais les dépendances ne s'importent pas : relancez la préparation.",
  setupFailed: "Échec de la préparation de l'environnement.",
  pickPythonTitle: "Choisir l'interpréteur Python (3.11 – 3.14)"
}

describe('SETUP_TEXT : les 3 langues', () => {
  it('mêmes entrées dans fr, en et pl, de même nature (texte ou fonction)', () => {
    const keysFr = Object.keys(SETUP_TEXT.fr).sort()
    expect(keysFr.length).toBeGreaterThanOrEqual(14)
    for (const lang of ['en', 'pl'] as const) {
      expect(Object.keys(SETUP_TEXT[lang]).sort()).toEqual(keysFr)
      for (const key of keysFr as Array<keyof SetupText>) {
        expect(typeof SETUP_TEXT[lang][key]).toBe(typeof SETUP_TEXT.fr[key])
      }
    }
    // La table couvre exactement les textes recopiés dans ce test.
    expect(keysFr).toEqual(Object.keys(FRANCAIS_ACTUEL).sort())
  })

  it('aucun texte vide, ni avec espaces aux bords, ni avec accolade restante', () => {
    for (const lang of LANGS) {
      for (const key of Object.keys(SETUP_TEXT[lang]) as Array<keyof SetupText>) {
        const text = render(SETUP_TEXT[lang], key)
        expect(text.trim(), `${lang}.${key}`).not.toBe('')
        expect(text, `${lang}.${key}`).toBe(text.trim())
        expect(text, `${lang}.${key}`).not.toMatch(/[{}]/)
        expect(text, `${lang}.${key}`).not.toContain('undefined')
      }
    }
  })

  it('chaque fonction rend un texte qui contient ses paramètres, tels quels', () => {
    for (const lang of LANGS) {
      const t = SETUP_TEXT[lang]
      expect(t.lockMissing(LOCK), lang).toContain(LOCK)
      expect(t.lockInvalid(LOCK), lang).toContain(LOCK)
      for (const text of [t.pythonTooNew('3.15.0', RANGE), t.pythonTooOld('3.15.0', RANGE)]) {
        expect(text, lang).toContain('3.15.0')
        expect(text, lang).toContain(RANGE)
      }
      expect(t.pythonMissing(RANGE), lang).toContain(RANGE)
      expect(t.creatingEnv('3.12.1'), lang).toContain('3.12.1')
      expect(t.pickPythonTitle(RANGE), lang).toContain(RANGE)
    }
  })

  it('anglais et polonais ne sont pas restés en français (chaque entrée diffère du français)', () => {
    for (const lang of ['en', 'pl'] as const) {
      for (const key of Object.keys(SETUP_TEXT.fr) as Array<keyof SetupText>) {
        expect(render(SETUP_TEXT[lang], key), `${lang}.${key}`).not.toBe(render(SETUP_TEXT.fr, key))
      }
    }
  })

  it('anglais et polonais ne contiennent aucun mot français du journal', () => {
    const frenchWords =
      /(?<![\p{L}])(Environnement|Échec|dépendances|Verrou|création|introuvable|prêt|relancez|Délai|préparation)(?![\p{L}])/iu
    for (const lang of ['en', 'pl'] as const) {
      for (const key of Object.keys(SETUP_TEXT.fr) as Array<keyof SetupText>) {
        expect(render(SETUP_TEXT[lang], key), `${lang}.${key}`).not.toMatch(frenchWords)
      }
    }
  })
})

describe('SETUP_TEXT.fr : identique au journal d’avant', () => {
  it('chaque entrée est identique, caractère pour caractère, au texte qui était en dur', () => {
    for (const key of Object.keys(FRANCAIS_ACTUEL) as Array<keyof SetupText>) {
      expect(render(SETUP_TEXT.fr, key), key).toBe(FRANCAIS_ACTUEL[key])
    }
  })

  it('les caractères typographiques du journal d’avant sont conservés', () => {
    // Apostrophe droite U+0027 (jamais U+2019), points de suspension U+2026, tiret U+2013 dans la plage.
    expect(SETUP_TEXT.fr.venvFailed).toContain("l'environnement")
    expect(SETUP_TEXT.fr.venvFailed.includes('’')).toBe(false)
    expect(SETUP_TEXT.fr.installingDeps.endsWith('…')).toBe(true)
    expect(SETUP_TEXT.fr.creatingEnv('3.12.1').endsWith('…')).toBe(true)
    expect(SETUP_TEXT.fr.pickPythonTitle(RANGE)).toContain('–')
    expect(RANGE).toContain('–')
  })

  it('le titre du choix de l’interpréteur rend la plage de la source unique', () => {
    expect(SETUP_TEXT.fr.pickPythonTitle(ENGINE_PYTHON_RANGE)).toBe(`Choisir l'interpréteur Python (${ENGINE_PYTHON_RANGE})`)
  })
})

describe('modules.ts : le journal est traduit (garde sur le source)', () => {
  const modules = source('src/main/modules.ts')
  /** Corps de runSetup : de sa déclaration à la fonction suivante. */
  const runSetupStart = modules.indexOf('async function runSetup(')
  const runSetupEnd = modules.indexOf('\nfunction windowOf(')
  const runSetup = modules.slice(runSetupStart, runSetupEnd)

  /** Un texte du source peut s'écrire avec une apostrophe échappée dans une chaîne simple. */
  const forms = (fragment: string): string[] => [fragment, fragment.replace(/'/g, "\\'")]

  it('le corps de runSetup est bien isolé', () => {
    expect(runSetupStart).toBeGreaterThan(0)
    expect(runSetupEnd).toBeGreaterThan(runSetupStart)
    expect(runSetup).toContain('progress')
  })

  it('aucun texte fixe de SETUP_TEXT.fr ne reste dans modules.ts', () => {
    const fixed = [
      SETUP_TEXT.fr.venvFailed,
      SETUP_TEXT.fr.installingDeps,
      SETUP_TEXT.fr.installTimeout,
      SETUP_TEXT.fr.pipFailed,
      SETUP_TEXT.fr.ready,
      SETUP_TEXT.fr.importsFail,
      SETUP_TEXT.fr.setupFailed
    ]
    for (const text of fixed) {
      for (const form of forms(text)) expect(modules, `« ${text} »`).not.toContain(form)
    }
  })

  it('aucun morceau fixe d’un texte à paramètres ne reste dans modules.ts', () => {
    const pieces = [
      'est trop récent :',
      'est trop ancien :',
      'Python introuvable :',
      'Verrou des dépendances',
      "création de l'environnement",
      'versions prises en charge',
      "Choisir l'interpréteur"
    ]
    for (const piece of pieces) {
      for (const form of forms(piece)) expect(modules, `« ${piece} »`).not.toContain(form)
    }
  })

  it('runSetup n’appelle jamais progress avec un texte écrit en dur', () => {
    // progress('…'), progress(`…`) et progress("…") sont interdits ; progress(text.…), progress(hint)
    // et progress(lastLine(…) ?? text.…) restent permis (messages des outils : lignes brutes).
    expect(runSetup).not.toMatch(/progress\(\s*['"`]/)
    // Pas de littéral de chaîne contenant du texte au milieu d'une expression passée à progress
    // (ternaire, `??`). Une chaîne vide de repli (`search.version ?? ''`) reste permise.
    expect(runSetup).not.toMatch(/progress\([^\n]*(['"`])[^'"`\n]*\p{L}[^'"`\n]*\1/u)
  })

  it('runSetup lit la langue une seule fois, au début, par mainLocale()', () => {
    expect(modules).toMatch(/from '\.\/setupText'/)
    expect(modules).toMatch(/from '\.\/locale'/)
    expect(runSetup.match(/SETUP_TEXT\[mainLocale\(\)\]/g)).toHaveLength(1)
    expect(runSetup).toMatch(/const text = SETUP_TEXT\[mainLocale\(\)\]/)
  })

  it('le titre de modules:pick-python vient de SETUP_TEXT', () => {
    const start = modules.indexOf("'modules:pick-python'")
    expect(start).toBeGreaterThan(0)
    const handler = modules.slice(start, start + 800)
    expect(handler).toMatch(/title:\s*SETUP_TEXT\[mainLocale\(\)\]\.pickPythonTitle\(ENGINE_PYTHON_RANGE\)/)
  })

  it('les lignes brutes de venv et de pip restent brutes (messages des outils)', () => {
    expect(runSetup).toContain('onStdoutLine: progress')
    expect(runSetup).toContain('lastLine(venv.stderr)')
    expect(runSetup).toContain('lastLine(pip.stderr)')
    expect(runSetup).toContain('venvFailureHint(')
  })

  it('setupText.ts reste pur : aucun import d’electron', () => {
    const text = source('src/main/setupText.ts')
    expect(text).not.toMatch(/from\s+['"]electron['"]/)
    expect(text).not.toMatch(/require\(\s*['"]electron['"]/)
  })
})

describe('modules.ts réel : journal et titre dans la langue courante', () => {
  let root = ''

  afterAll(() => {
    setMainLocale('fr')
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('verrou introuvable et titre du choix de Python : fr, en puis pl', async () => {
    root = mkdtempSync(join(tmpdir(), 'cosint-setup-text-'))
    h.appPath = join(root, 'app')
    h.userData = join(root, 'userData')
    mkdirSync(h.userData, { recursive: true })
    const cosintRoot = join(h.appPath, 'cosint')
    // Moteur présent mais SANS verrou : runSetup s'arrête sur sa première ligne de journal.
    for (const [rel, content] of Object.entries({
      'cli/cosint.py': '# stub\n',
      'modules/phone_parse/manifest.yaml': 'slug: phone_parse\n'
    })) {
      const file = join(cosintRoot, rel)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, content)
    }
    const done = (stdout: string): RunCliResult => ({
      code: 0,
      stdout,
      stderr: '',
      timedOut: false,
      cancelled: false,
      overflow: false,
      spawnError: null
    })
    h.cli = async (argv) => {
      if (argv.includes('import sys;print(sys.version)')) return done('3.12.1 (main)')
      if (argv[0] === '-c') return done('')
      if (argv.includes('--version')) return done('cosint 2.0.0')
      return done('{}')
    }

    const { setupCosintModules } = await import('../src/main/modules')
    setupCosintModules()
    const events: Array<{ runId: string; type: string; line?: string }> = []
    const win = {
      id: 1,
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => {
        if (channel === 'modules:event') events.push(payload as (typeof events)[number])
      },
      once: () => undefined,
      removeListener: () => undefined
    }
    const call = (channel: string, payload?: unknown): Promise<unknown> => {
      const handler = h.handlers.get(channel)
      if (!handler) throw new Error(`pas de canal ${channel}`)
      return Promise.resolve(handler({ sender: win }, payload))
    }
    // Une fenêtre se prononce pour le réseau (échec fermé sinon : la préparation ne démarre pas).
    await call('modules:set-network-allowed', true)

    const EXPECTED: Record<WindowLang, { line: string; title: string }> = {
      fr: {
        line: 'Verrou des dépendances introuvable (requirements.lock.txt).',
        title: `Choisir l'interpréteur Python (${ENGINE_PYTHON_RANGE})`
      },
      en: {
        line: SETUP_TEXT.en.lockMissing(LOCK),
        title: SETUP_TEXT.en.pickPythonTitle(ENGINE_PYTHON_RANGE)
      },
      pl: {
        line: SETUP_TEXT.pl.lockMissing(LOCK),
        title: SETUP_TEXT.pl.pickPythonTitle(ENGINE_PYTHON_RANGE)
      }
    }
    expect(mainLocale()).toBe('fr')

    for (const lang of LANGS) {
      setMainLocale(lang)
      events.length = 0
      h.pickOptions.length = 0

      await call('modules:setup')
      const lines = events.filter((event) => event.runId === 'setup' && event.type === 'progress').map((event) => event.line)
      expect(lines, lang).toEqual([EXPECTED[lang].line])

      await call('modules:pick-python')
      expect(h.pickOptions, lang).toHaveLength(1)
      expect(h.pickOptions[0].title, lang).toBe(EXPECTED[lang].title)
    }
    // Les trois langues donnent trois textes différents.
    expect(new Set(LANGS.map((lang) => EXPECTED[lang].line)).size).toBe(3)
    expect(new Set(LANGS.map((lang) => EXPECTED[lang].title)).size).toBe(3)
  })
})
