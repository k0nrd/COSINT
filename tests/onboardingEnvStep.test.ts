/**
 * T-0017 (L9) — écran 3 de l'assistant des outils de recherche : « Préparer le moteur de
 * recherche » (components/onboarding/EnvStep.tsx, onboardingEnv.ts, et la variante 'wizard' de
 * components/modules/EnvSetupPanel.tsx).
 *
 * Prouve par le rendu (HTML statique, trois langues) :
 *  - prêt : « Tout est prêt », aucun bouton ;
 *  - à préparer (aussi : verrou changé) : nombre de paquets du verrou, durée, adresse IP visible
 *    (PyPI), un seul « Préparer », « Revérifier » ;
 *  - Python absent, trop ancien, trop récent : plage « 3.11 – 3.14 », bouton de téléchargement de
 *    Python 3.14, ligne 3.15, « Choisir Python… » et « Revérifier », jamais « Préparer » ;
 *    l'astuce Linux (python3-venv) seulement quand Python manque (EA-4) ;
 *  - préparation en cours : « Annuler », journal (role="log"), « vous pouvez fermer l'assistant » ;
 *  - « 100 % local » : le texte seul, sans panneau ni bouton, quel que soit le statut ;
 *  - statut inconnu : « Vérification de Python… ».
 * Et par la lecture des sources (décision n° 8) : seul EnvStep.tsx relit le store des modules, à
 * son montage, avec `refresh(false)` ; Python est déjà sondé à l'écran 2 par la liste du Market,
 * que seul l'écran 2 relit ; ni le reste de l'assistant ni App.tsx n'ajoutent de sonde.
 *
 * LIMITE : vitest tourne sous Node, sans DOM : les effets (la sonde à l'arrivée) ne tournent pas
 * au rendu statique. La décision est testée par envStepShouldProbe, son branchement par lecture
 * du source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ bridge: true }))

// Rendu « serveur » : zustand y lit l'état INITIAL d'un magasin. Les magasins lus par l'écran
// (modules, réglages) sont donc servis par leur état COURANT (même méthode que
// tests/modulesEnvTabRender.test.ts) ; le pont des modules est simulé (présent ou absent).
vi.mock('@/store/modules', async (original) => {
  const actual = await original<typeof import('@/store/modules')>()
  const store = actual.useModules
  const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
  return {
    ...actual,
    useModules: Object.assign(current, store),
    modulesApi: () => (h.bridge ? ({} as ReturnType<typeof actual.modulesApi>) : null)
  }
})
vi.mock('@/store/settings', async (original) => {
  const actual = await original<typeof import('@/store/settings')>()
  const store = actual.useSettings
  const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
  return { ...actual, useSettings: Object.assign(current, store) }
})

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ModulesEnvProblem, ModulesStatus } from '@shared/cosintModules'
import { ENGINE_PYTHON_RANGE, FIRST_UNSUPPORTED_PYTHON, RECOMMENDED_PYTHON } from '@shared/pythonSupport'
import { EnvStep } from '@/components/onboarding/EnvStep'
import {
  ENGINE_LOCK_PACKAGES,
  LINUX_VENV_COMMAND,
  envRecap,
  envStepPrimary,
  envStepProblemText,
  envStepShouldProbe,
  envStepShowsLater,
  envStepState,
  type EnvStepState
} from '@/components/onboarding/onboardingEnv'
import { envProblemMessage } from '@/components/modules/moduleUi'
import { useModules } from '@/store/modules'
import { useSettings } from '@/store/settings'
import { setLocale, t, type Locale } from '@/i18n'
import * as ONBOARDING_PARTS from '@/i18n/parts/onboarding'

const ROOT = resolve(__dirname, '..')
const LOCALES: Locale[] = ['fr', 'en', 'pl']

/** Statut du moteur ; `problem` null = prêt. */
function status(problem: ModulesEnvProblem | null, extra: Partial<ModulesStatus> = {}): ModulesStatus {
  return {
    ready: problem === null,
    problem,
    pythonPath: 'C:\\Python313\\python.exe',
    pythonVersion: '3.13.1',
    envReady: problem === null,
    cosintVersion: '2.0.0',
    userModulesDir: 'C:\\Users\\alice\\modules',
    ...extra
  }
}

const PYTHON_PROBLEMS: Array<[ModulesEnvProblem, Partial<ModulesStatus>]> = [
  ['python-missing', { pythonPath: null, pythonVersion: null }],
  ['python-too-old', { pythonVersion: '3.9.13', pythonPath: 'C:\\Python39\\python.exe' }],
  ['python-too-new', { pythonVersion: '3.16.0', pythonPath: 'C:\\Python316\\python.exe', pythonRange: ENGINE_PYTHON_RANGE }]
]

function render(
  current: ModulesStatus | null,
  opts: { local?: boolean; setupRunning?: boolean; setupLog?: string[]; loading?: boolean } = {}
): string {
  useSettings.setState({ networkMode: opts.local ? 'local' : 'standard' })
  useModules.setState({
    status: current,
    loading: opts.loading ?? false,
    setupRunning: opts.setupRunning ?? false,
    setupLog: opts.setupLog ?? []
  })
  return renderToStaticMarkup(createElement(EnvStep))
}

/** Échappement du rendu statique de React : & < > " ' (les guillemets typographiques restent tels quels). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
}

const count = (html: string, needle: string): number => html.split(needle).length - 1

/** Le texte d'une clé, échappé comme dans le rendu, avec ses paramètres. */
const html = (key: Parameters<typeof t>[0], params?: Record<string, string | number>): string => escapeHtml(t(key, params))

beforeEach(() => {
  setLocale('fr')
  h.bridge = true
})
afterEach(() => {
  setLocale('fr')
  h.bridge = true
  useSettings.setState({ networkMode: 'standard' })
  useModules.setState({ status: null, loading: false, setupRunning: false, setupLog: [] })
})

// ─────────────────────────────────────────────────────────────────────
// Logique pure (onboardingEnv.ts)
// ─────────────────────────────────────────────────────────────────────

describe('envStepState', () => {
  const ctx = { local: false, setupRunning: false, bridge: true }

  it('ordre : pas de pont, puis 100 % local, puis préparation, puis statut', () => {
    expect(envStepState(status('env-missing'), { ...ctx, bridge: false, local: true })).toBe('unavailable')
    expect(envStepState(null, { ...ctx, bridge: false })).toBe('unavailable')
    // Le mode local se lit dans les réglages, jamais dans le statut (python-* passe avant
    // network-disabled côté main) : il l'emporte sur tout problème, et sur une préparation.
    for (const problem of ['python-missing', 'env-missing', 'network-disabled', null] as const) {
      expect(envStepState(status(problem), { ...ctx, local: true }), String(problem)).toBe('local')
    }
    expect(envStepState(status('env-missing'), { ...ctx, local: true, setupRunning: true })).toBe('local')
    expect(envStepState(status('env-missing'), { ...ctx, setupRunning: true })).toBe('preparing')
    expect(envStepState(null, { ...ctx, setupRunning: true })).toBe('preparing')
    expect(envStepState(null, ctx)).toBe('checking')
  })

  it('chaque statut donne son état', () => {
    const table: Array<[ModulesStatus, EnvStepState]> = [
      [status(null), 'ready'],
      [status('env-missing'), 'to-prepare'],
      [status('cosint-missing'), 'engine-missing'],
      [status('python-missing'), 'python-missing'],
      [status('python-too-old'), 'python-too-old'],
      [status('python-too-new'), 'python-too-new'],
      [status('network-disabled'), 'network-disabled']
    ]
    for (const [current, expected] of table) expect(envStepState(current, ctx), String(current.problem)).toBe(expected)
  })

  it('bouton du pied : Suivant si prêt ou local, Passer sinon', () => {
    const all: EnvStepState[] = [
      'unavailable',
      'local',
      'checking',
      'preparing',
      'ready',
      'to-prepare',
      'python-missing',
      'python-too-old',
      'python-too-new',
      'network-disabled',
      'engine-missing'
    ]
    for (const state of all) {
      expect(envStepPrimary(state), state).toBe(state === 'ready' || state === 'local' ? 'next' : 'skip')
    }
    expect(envRecap('ready')).toBe('ready')
    expect(envRecap('local')).toBe('local')
    expect(envRecap('checking')).toBe('unchecked')
    expect(envRecap('unavailable')).toBe('unchecked')
    // EA-3, B7 : une préparation en cours n'est pas « à préparer », et le moteur absent de
    // l'installation n'a rien à faire dans l'onglet Environnement.
    expect(envRecap('preparing')).toBe('preparing')
    expect(envRecap('engine-missing')).toBe('missing')
    const special = ['ready', 'local', 'checking', 'unavailable', 'preparing', 'engine-missing']
    for (const state of all.filter((s) => !special.includes(s))) {
      expect(envRecap(state), state).toBe('todo')
    }
  })

  it('« Rien ne presse » : seulement quand l’onglet Environnement peut encore servir', () => {
    for (const state of ['to-prepare', 'python-missing', 'python-too-old', 'python-too-new', 'network-disabled'] as const) {
      expect(envStepShowsLater(state), state).toBe(true)
    }
    for (const state of ['unavailable', 'local', 'checking', 'preparing', 'ready', 'engine-missing'] as const) {
      expect(envStepShowsLater(state), state).toBe(false)
    }
  })

  it('sonde à l’arrivée : jamais en local, sans pont, ni pendant une préparation ou une lecture', () => {
    const base = { local: false, bridge: true, setupRunning: false, loading: false }
    expect(envStepShouldProbe(base)).toBe(true)
    expect(envStepShouldProbe({ ...base, local: true })).toBe(false)
    expect(envStepShouldProbe({ ...base, bridge: false })).toBe(false)
    expect(envStepShouldProbe({ ...base, setupRunning: true })).toBe(false)
    expect(envStepShouldProbe({ ...base, loading: true })).toBe(false)
  })
})

describe('verrou du moteur et commande Linux', () => {
  it('ENGINE_LOCK_PACKAGES = nombre de paquets épinglés de cosint/requirements.lock.txt', () => {
    const lock = readFileSync(join(ROOT, 'cosint', 'requirements.lock.txt'), 'utf8')
    const pinned = lock.split(/\r?\n/).filter((line) => /^[A-Za-z0-9][A-Za-z0-9._-]*==/.test(line))
    expect(pinned.length).toBeGreaterThan(0)
    expect(ENGINE_LOCK_PACKAGES).toBe(pinned.length)
  })

  it('LINUX_VENV_COMMAND installe python3 et python3-venv par apt', () => {
    expect(LINUX_VENV_COMMAND).toBe('sudo apt install python3 python3-venv')
  })
})

describe('textes de l’écran 3', () => {
  const ENV_KEYS = Object.keys(ONBOARDING_PARTS.fr).filter((key) => key.startsWith('onboarding.env.'))

  it('trois langues : aucune apostrophe droite, aucun « @ », aucune accolade en trop', () => {
    expect(ENV_KEYS.length).toBeGreaterThan(5)
    for (const [lang, dict] of Object.entries({ fr: ONBOARDING_PARTS.fr, en: ONBOARDING_PARTS.en, pl: ONBOARDING_PARTS.pl })) {
      const texts = dict as Record<string, string>
      for (const key of [...ENV_KEYS, 'onboarding.done.local']) {
        const text = texts[key]
        expect(text?.trim(), `${lang} ${key}`).toBeTruthy()
        expect(text.includes("'"), `${lang} ${key}`).toBe(false)
        expect(text.includes('@'), `${lang} ${key}`).toBe(false)
        expect(text.replace(/\{(count|command|tab)\}/g, ''), `${lang} ${key}`).not.toMatch(/[{}]/)
      }
    }
  })

  it('« à préparer » : nombre de paquets, durée, PyPI et adresse IP, dans chaque langue', () => {
    const seen = new Set<string>()
    for (const locale of LOCALES) {
      setLocale(locale)
      const text = envStepProblemText(status('env-missing'))
      expect(text, locale).not.toBeNull()
      expect(text, locale).toContain(String(ENGINE_LOCK_PACKAGES))
      expect(text, locale).toMatch(/1\s*(à|to|–)\s*3/)
      expect(text, locale).toContain('PyPI')
      expect(text, locale).toContain('IP')
      expect(text, locale).not.toMatch(/[{}]/)
      seen.add(text!)
    }
    // Un repli silencieux sur le français ferait passer les autres langues pour de mauvaises raisons.
    expect(seen.size).toBe(LOCALES.length)
    for (const problem of ['python-missing', 'python-too-old', 'python-too-new', 'network-disabled', 'cosint-missing', null] as const) {
      expect(envStepProblemText(status(problem)), String(problem)).toBeNull()
    }
  })
})

// ─────────────────────────────────────────────────────────────────────
// Rendu de l'écran (EnvStep → EnvSetupPanel variante 'wizard')
// ─────────────────────────────────────────────────────────────────────

describe('écran 3 — rendu', () => {
  for (const locale of LOCALES) {
    describe(locale, () => {
      beforeEach(() => setLocale(locale))

      it('prêt : « Tout est prêt », aucun bouton, ni « Rien ne presse »', () => {
        const out = render(status(null))
        const tab = t('modules.tab.env')
        expect(out).toContain(html('onboarding.env.intro'))
        expect(out).toContain(html('modules.env.allGood'))
        expect(count(out, '<button')).toBe(0)
        expect(out).not.toContain(html('onboarding.env.later', { tab }))
        expect(out).not.toContain('bd-modenv__facts')
      })

      it('à préparer : paquets, durée, IP ; un seul « Préparer », « Revérifier », rien d’autre', () => {
        const current = status('env-missing')
        const out = render(current)
        expect(out).toContain(escapeHtml(envStepProblemText(current)!))
        // Le texte de l'onglet est remplacé, pas ajouté.
        expect(out).not.toContain(escapeHtml(envProblemMessage(current)!))
        expect(count(out, html('modules.env.setup'))).toBe(1)
        expect(out).toContain(html('modules.env.recheck'))
        expect(out).not.toContain(html('modules.env.pick'))
        expect(out).not.toContain(html('modules.openUserFolder'))
        expect(out).not.toContain('bd-modenv__link')
        expect(out).not.toContain('bd-modenv__facts')
        expect(count(out, '<button')).toBe(2)
        expect(out).toContain(html('onboarding.env.later', { tab: t('modules.tab.env') }))
        expect(out).toContain('role="status"')
      })

      for (const [problem, extra] of PYTHON_PROBLEMS) {
        const tip = problem === 'python-missing' ? 'astuce Linux' : 'sans astuce Linux'
        it(`${problem} : plage, téléchargement de Python ${RECOMMENDED_PYTHON}, ligne ${FIRST_UNSUPPORTED_PYTHON}, ${tip}, Choisir et Revérifier, jamais Préparer`, () => {
          const current = status(problem, extra)
          const out = render(current)
          expect(out).toContain(escapeHtml(envProblemMessage(current)!))
          expect(out).toContain(ENGINE_PYTHON_RANGE)
          expect(count(out, html('modules.env.downloadPython', { version: RECOMMENDED_PYTHON }))).toBe(1)
          expect(out).toContain(
            html('modules.env.pythonNextUnsupported', { next: FIRST_UNSUPPORTED_PYTHON, version: RECOMMENDED_PYTHON })
          )
          // EA-4 : « apt install python3 » ne change pas la version du système (Ubuntu 22.04 → 3.10) :
          // l'astuce ne sert que quand Python manque.
          if (problem === 'python-missing') {
            expect(out).toContain(html('onboarding.env.linuxTip', { command: LINUX_VENV_COMMAND }))
            expect(out).toContain('python3-venv')
          } else {
            expect(out).not.toContain(html('onboarding.env.linuxTip', { command: LINUX_VENV_COMMAND }))
            expect(out).not.toContain(LINUX_VENV_COMMAND)
          }
          expect(out).toContain(html('modules.env.pick'))
          expect(out).toContain(html('modules.env.recheck'))
          expect(out).not.toContain(html('modules.env.setup'))
          expect(count(out, 'bd-modenv__link')).toBe(1)
          // Téléchargement, Choisir Python…, Revérifier.
          expect(count(out, '<button')).toBe(3)
          expect(out).toContain(html('onboarding.env.later', { tab: t('modules.tab.env') }))
        })
      }

      it('network-disabled hors mode local (avant le premier vote réseau) : message, Revérifier, pas de Préparer', () => {
        const current = status('network-disabled')
        const out = render(current)
        expect(out).toContain(escapeHtml(envProblemMessage(current)!))
        expect(out).not.toContain(html('modules.env.setup'))
        expect(count(out, '<button')).toBe(1)
        expect(out).toContain(html('modules.env.recheck'))
      })

      it('moteur absent de l’installation : message, Revérifier, ni Préparer ni « Rien ne presse »', () => {
        const current = status('cosint-missing', { cosintVersion: null })
        const out = render(current)
        expect(out).toContain(escapeHtml(envProblemMessage(current)!))
        expect(out).not.toContain(html('modules.env.setup'))
        expect(count(out, '<button')).toBe(1)
        expect(out).not.toContain(html('onboarding.env.later', { tab: t('modules.tab.env') }))
      })

      it('statut inconnu : « Vérification de Python… », pas le texte du Market', () => {
        const out = render(null)
        expect(out).toContain(html('onboarding.env.checking'))
        expect(out).not.toContain(html('modules.loading'))
        expect(out).not.toContain(html('modules.env.setup'))
      })

      it('préparation en cours : Annuler, journal (role="log"), « vous pouvez fermer l’assistant »', () => {
        const out = render(status('env-missing'), { setupRunning: true, setupLog: ['Collecting pyyaml', 'ok'] })
        const tab = t('modules.tab.env')
        expect(out).toContain(html('modules.env.cancel'))
        expect(out).not.toContain(html('modules.env.setup'))
        expect(out).toMatch(/<pre class="bd-modenv__log" role="log"[^>]*>Collecting pyyaml\nok<\/pre>/)
        expect(out).toContain(html('modules.env.setupRunning'))
        expect(out).toContain(html('onboarding.env.keepsRunning', { tab }))
        expect(out).not.toContain(html('onboarding.env.later', { tab }))
        expect(html('onboarding.env.keepsRunning', { tab })).toContain(escapeHtml(tab))
      })

      it('100 % local : le texte seul, sans panneau ni bouton, quel que soit le statut', () => {
        for (const current of [
          status('python-missing', { pythonPath: null, pythonVersion: null }),
          status('env-missing'),
          status('network-disabled'),
          status(null),
          null
        ]) {
          const out = render(current, { local: true })
          const label = String(current?.problem)
          expect(out, label).toContain(html('onboarding.done.local'))
          expect(out, label).not.toContain('<button')
          expect(out, label).not.toContain('bd-modenv')
          expect(out, label).not.toContain(html('modules.env.setup'))
          expect(out, label).not.toContain(html('modules.env.pick'))
          expect(out, label).not.toContain(html('onboarding.env.intro'))
        }
        // Même une préparation lancée avant le passage en local n'affiche pas le panneau (le main
        // l'interrompt au passage en local).
        const running = render(status('env-missing'), { local: true, setupRunning: true, setupLog: ['x'] })
        expect(running).not.toContain('<button')
      })

      it('sans pont des modules : le texte du Market, rien d’autre', () => {
        h.bridge = false
        const out = render(status('env-missing'))
        expect(out).toContain(html('modules.unavailable'))
        expect(out).not.toContain('<button')
      })
    })
  }
})

// ─────────────────────────────────────────────────────────────────────
// Lecture des sources : décision n° 8, Échap, D26
// ─────────────────────────────────────────────────────────────────────

const ONBOARDING_DIR = join(ROOT, 'src', 'renderer', 'src', 'components', 'onboarding')
const read = (path: string): string => readFileSync(path, 'utf8')

describe('écran 3 — lecture des sources', () => {
  const envStep = read(join(ONBOARDING_DIR, 'EnvStep.tsx'))
  const envPure = read(join(ONBOARDING_DIR, 'onboardingEnv.ts'))
  const panel = read(join(ROOT, 'src', 'renderer', 'src', 'components', 'modules', 'EnvSetupPanel.tsx'))

  it('EnvStep sonde une fois, à son montage (effet sur [local]), par refresh(false)', () => {
    expect(count(envStep, '.refresh(')).toBe(1)
    expect(envStep).toMatch(/useEffect\(\(\) => \{[\s\S]*?envStepShouldProbe\([\s\S]*?\.refresh\(false\)\s*\}, \[local\]\)/)
    for (const forbidden of ['refreshStatus', 'ensureLoaded', 'modulesStatus', 'modulesSetup', 'runSetup']) {
      expect(envStep, forbidden).not.toContain(forbidden)
    }
    expect(envStep).toContain('variant="wizard"')
  })

  it('fermer l’assistant n’annule rien : aucun cancelSetup( dans l’assistant, et pas d’ouverture externe ni d’adresse', () => {
    for (const name of readdirSync(ONBOARDING_DIR).filter((n) => /\.tsx?$/.test(n))) {
      const source = read(join(ONBOARDING_DIR, name))
      expect(source, name).not.toContain('cancelSetup(')
    }
    for (const [name, source] of [['EnvStep.tsx', envStep], ['onboardingEnv.ts', envPure]] as const) {
      expect(source, name).not.toContain('openExternal(')
      expect(source, name).not.toMatch(/https?:\/\//)
    }
  })

  it('seul EnvStep relit le store des modules (useModules) ; la liste du Market, qui sonde Python, n’est relue que par l’écran 2', () => {
    // Le store des modules : l'écran 4 lit l'état des add-ons (autre store) à son arrivée.
    // La liste du Market (modules:market-list → readyPython) sonde Python dès l'écran 2, après
    // « Commencer » : seuls PacksStep.tsx et onboardingPacks.ts la relisent (EA-5).
    const MARKET_READERS = ['PacksStep.tsx', 'onboardingPacks.ts']
    for (const name of readdirSync(ONBOARDING_DIR).filter((n) => /\.tsx?$/.test(n) && n !== 'EnvStep.tsx')) {
      const source = read(join(ONBOARDING_DIR, name))
      expect(source, name).not.toMatch(/\b(modulesStatus|modulesSetup)\b/)
      expect(source, name).not.toMatch(/useModules[^;\n]*\.(refresh|refreshStatus|ensureLoaded|runSetup)\(/)
      if (!MARKET_READERS.includes(name)) expect(source, name).not.toMatch(/useMarket[^;\n]*\.refresh\(/)
    }
  })

  it('les en-têtes disent que Python est déjà sondé à l’écran 2 (EA-5)', () => {
    expect(envPure).not.toMatch(/rien n.est sondé avant l.arrivée sur l.écran 3/)
    expect(envStep).not.toMatch(/seul fichier de l.assistant qui sonde/)
    for (const [name, source] of [['EnvStep.tsx', envStep], ['onboardingEnv.ts', envPure]] as const) {
      expect(source, name).toMatch(/sondé dès l.écran 2/)
      expect(source, name).toMatch(/seul à relire le store des modules/)
    }
  })

  it('App.tsx n’ajoute aucune sonde des modules (seule la relecture après un changement de mode, si déjà chargé)', () => {
    const app = read(join(ROOT, 'src', 'renderer', 'src', 'App.tsx'))
    expect(app).not.toContain('ensureLoaded')
    expect(app).not.toMatch(/useModules[^;\n]*\.refresh\(/)
    for (const line of app.split('\n').filter((l) => l.includes('refreshStatus'))) {
      expect(line).toContain('.loaded)')
    }
  })

  it('le panneau ne sonde jamais de lui-même : son seul effet fait défiler le journal', () => {
    expect(count(panel, 'useEffect(')).toBe(1)
    expect(panel).toMatch(/useEffect\(\(\) => \{[^}]*scrollTop[^}]*\}, \[setupLog\]\)/)
  })

  it('D26 : l’écran 3 ne touche ni au mode réseau, ni au profil d’organisation, ni au rappel OPSEC', () => {
    for (const source of [envStep, envPure]) {
      expect(source).not.toMatch(/setNetworkMode|setModeDraft|modulesSetNetworkAllowed|parseOrgProfile|acknowledgeOpsec/)
    }
  })
})
