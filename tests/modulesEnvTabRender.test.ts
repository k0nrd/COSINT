/**
 * T-0005 — rendu de l'onglet « Environnement » du Market (HTML statique, sans navigateur).
 *
 * Prouve par le rendu, et non plus à la seule lecture du code, que :
 *  - les trois problèmes de Python (python-missing, python-too-old, python-too-new) affichent
 *    le bouton « Télécharger Python <version recommandée> » ET la ligne « Python <première
 *    version refusée> n'est pas encore pris en charge… » ;
 *  - les autres états (env-missing, network-disabled, cosint-missing, prêt) n'affichent ni l'un
 *    ni l'autre ;
 *  - c'est vrai en français, en anglais et en polonais.
 *
 * LIMITE : vitest tourne sous Node, sans DOM de test (ni jsdom ni happy-dom, voir
 * tests/errorBoundary.test.ts) : le clic ne peut pas être déclenché. Le branchement du bouton
 * (window.cosint.openExternal(PYTHON_DOWNLOAD_URL), aucune autre adresse) est donc vérifié par
 * lecture du fichier source, en fin de fichier.
 *
 * v2.0 (T-0017, L9) : le contenu de l'onglet vit dans EnvSetupPanel.tsx (partagé avec l'écran 3 de
 * l'assistant, tests/onboardingEnvStep.test.ts) ; ModulesEnvTab en est la variante 'market'. Les
 * tests de rendu passent toujours par ModulesEnvTab, sans changement ; la lecture du source
 * porte sur EnvSetupPanel.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Rendu « serveur » : zustand y lit l'état INITIAL d'un magasin, pas son état courant. Le magasin
// des modules (statut, journal) est donc servi par son état COURANT ; le reste est le vrai
// (même méthode que tests/resultsDialogRender.test.ts).
vi.mock('@/store/modules', async (original) => {
  const actual = await original<typeof import('@/store/modules')>()
  const store = actual.useModules
  const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
  return { ...actual, useModules: Object.assign(current, store) }
})
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ModulesEnvProblem, ModulesStatus } from '@shared/cosintModules'
import { FIRST_UNSUPPORTED_PYTHON, PYTHON_DOWNLOAD_URL, RECOMMENDED_PYTHON } from '@shared/pythonSupport'
import { ModulesEnvTab } from '@/components/modules/ModulesEnvTab'
import { envProblemMessage } from '@/components/modules/moduleUi'
import { useModules } from '@/store/modules'
import { setLocale, t, type Locale } from '@/i18n'

const LOCALES: Locale[] = ['fr', 'en', 'pl']

/** Statut du moteur ; `problem` null = prêt. Version de Python volontairement sans « 3.14 » ni « 3.15 ». */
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

function render(current: ModulesStatus): string {
  useModules.setState({ status: current, loading: false, setupRunning: false, setupLog: [] })
  return renderToStaticMarkup(createElement(ModulesEnvTab))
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

/** Texte visible : balises retirées, entités de base décodées, blancs réduits. */
function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
}

const count = (html: string, needle: string): number => html.split(needle).length - 1

/** Les deux textes attendus dans la langue courante. */
function expectedTexts(): { button: string; next: string } {
  return {
    button: t('modules.env.downloadPython', { version: RECOMMENDED_PYTHON }),
    next: t('modules.env.pythonNextUnsupported', { next: FIRST_UNSUPPORTED_PYTHON, version: RECOMMENDED_PYTHON })
  }
}

/** Le bouton de téléchargement : le lien « bd-modenv__link », son texte dedans. */
function downloadButton(html: string): string | null {
  const match = /<button[^>]*class="[^"]*bd-modenv__link[^"]*"[^>]*>(.*?)<\/button>/s.exec(html)
  return match ? match[1] : null
}

beforeEach(() => setLocale('fr'))
afterEach(() => {
  setLocale('fr')
  useModules.setState({ status: null, loading: false, setupRunning: false, setupLog: [] })
})

describe('Onglet Environnement — textes attendus', () => {
  it('chaque langue : textes complets (aucune clé ni variable brute), « 3.14 » et « 3.15 » dedans, trois libellés distincts', () => {
    const buttons = new Set<string>()
    for (const locale of LOCALES) {
      setLocale(locale)
      const { button, next } = expectedTexts()
      for (const text of [button, next]) {
        expect(text, locale).not.toMatch(/\{|\}|modules\.env\./)
      }
      expect(button, locale).toContain(RECOMMENDED_PYTHON)
      expect(next, locale).toContain(FIRST_UNSUPPORTED_PYTHON)
      expect(next, locale).toContain(RECOMMENDED_PYTHON)
      buttons.add(button)
    }
    // Un repli silencieux sur le français ferait passer les tests des autres langues pour de mauvaises raisons.
    expect(buttons.size).toBe(LOCALES.length)
  })
})

describe('Onglet Environnement — problèmes de Python', () => {
  const PYTHON_PROBLEMS: Array<[ModulesEnvProblem, Partial<ModulesStatus>]> = [
    ['python-missing', { pythonPath: null, pythonVersion: null }],
    ['python-too-old', { pythonVersion: '3.9.13', pythonPath: 'C:\\Python39\\python.exe' }],
    ['python-too-new', { pythonVersion: '3.16.0', pythonPath: 'C:\\Python316\\python.exe', pythonRange: '3.11 – 3.14' }]
  ]

  for (const locale of LOCALES) {
    for (const [problem, extra] of PYTHON_PROBLEMS) {
      it(`${locale} — ${problem} : bouton « Télécharger Python » et ligne « pas encore pris en charge », une fois chacun`, () => {
        setLocale(locale)
        const html = render(status(problem, extra))
        const { button, next } = expectedTexts()

        // Le bouton : le lien dédié contient le texte attendu, et lui seul le porte.
        expect(count(html, escapeHtml(button)), 'texte du bouton').toBe(1)
        expect(downloadButton(html)).toContain(escapeHtml(button))
        // La ligne d'avertissement : une fois, hors du bouton, dans un bloc « cm-hint ».
        expect(count(html, escapeHtml(next)), 'ligne « pas encore pris en charge »').toBe(1)
        expect(html).toMatch(new RegExp(`<div class="cm-hint">${escapeHtml(next).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</div>`))
        expect(downloadButton(html)).not.toContain(escapeHtml(next))

        // Texte visible : « 3.14 » (version à installer) et « 3.15 » (première refusée).
        const text = visibleText(html)
        expect(text).toContain(RECOMMENDED_PYTHON)
        expect(text).toContain(FIRST_UNSUPPORTED_PYTHON)
        expect(text).toContain(button)
        expect(text).toContain(next)
      })
    }
  }

  it('le message du problème est lui aussi affiché, au-dessus de la ligne et du bouton', () => {
    const html = render(status('python-missing', { pythonPath: null, pythonVersion: null }))
    const warn = html.indexOf('bd-modenv__state--warn')
    const message = html.indexOf(escapeHtml(envProblemMessage(status('python-missing')) ?? ''))
    const next = html.indexOf(escapeHtml(expectedTexts().next))
    const button = html.indexOf('bd-modenv__link')
    expect(warn).toBeGreaterThanOrEqual(0)
    expect(message).toBeGreaterThan(warn)
    expect(next).toBeGreaterThan(message)
    expect(button).toBeGreaterThan(next)
  })
})

describe('Onglet Environnement — autres états', () => {
  const OTHERS: Array<[string, ModulesStatus]> = [
    ['env-missing', status('env-missing', { envReady: false })],
    ['network-disabled', status('network-disabled')],
    ['cosint-missing', status('cosint-missing', { cosintVersion: null })],
    ['prêt', status(null)]
  ]

  for (const locale of LOCALES) {
    for (const [name, current] of OTHERS) {
      it(`${locale} — ${name} : ni bouton « Télécharger Python » ni ligne « pas encore pris en charge »`, () => {
        setLocale(locale)
        const html = render(current)
        const { button, next } = expectedTexts()
        expect(html).not.toContain(escapeHtml(button))
        expect(html).not.toContain(escapeHtml(next))
        expect(html).not.toContain('bd-modenv__link')
        expect(downloadButton(html)).toBeNull()
        // Les boutons habituels (préparer, choisir, revérifier, dossier) sont bien là : le rendu n'est pas vide.
        expect(count(html, '<button')).toBe(4)
      })
    }
  }

  it('statut pas encore connu : message de chargement, ni bouton ni ligne', () => {
    useModules.setState({ status: null, loading: false, setupRunning: false, setupLog: [] })
    const html = renderToStaticMarkup(createElement(ModulesEnvTab))
    const { button, next } = expectedTexts()
    expect(html).toContain(escapeHtml(t('modules.loading')))
    expect(html).not.toContain(escapeHtml(button))
    expect(html).not.toContain(escapeHtml(next))
  })
})

describe('Onglet Environnement — branchement du bouton (lecture du source)', () => {
  // T-0017 : le bouton est dans le panneau extrait ; l'onglet n'est plus qu'une enveloppe.
  const source = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/EnvSetupPanel.tsx'), 'utf8')
  const tab = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/ModulesEnvTab.tsx'), 'utf8')

  it('l’onglet est une enveloppe : le panneau, variante par défaut (market), sans adresse ni ouverture externe', () => {
    expect(tab).toMatch(/import\s*\{\s*EnvSetupPanel\s*\}\s*from\s*'\.\/EnvSetupPanel'/)
    expect(tab).toContain('return <EnvSetupPanel />')
    expect(tab).not.toContain('openExternal(')
    expect(tab).not.toMatch(/https?:/i)
    expect(tab).not.toContain('variant=')
  })

  it('importe PYTHON_DOWNLOAD_URL depuis @shared/pythonSupport', () => {
    expect(source).toMatch(/import\s*\{[^}]*\bPYTHON_DOWNLOAD_URL\b[^}]*\}\s*from\s*'@shared\/pythonSupport'/)
  })

  it('le seul openExternal du fichier ouvre PYTHON_DOWNLOAD_URL', () => {
    expect(count(source, 'openExternal(')).toBe(1)
    expect(source).toContain('window.cosint.openExternal(PYTHON_DOWNLOAD_URL)')
  })

  it('aucune adresse en dur : pas d’URL http(s), pas de chemin python.org', () => {
    expect(source).not.toMatch(/https?:\/\//i)
    expect(source).not.toMatch(/python\.org\//i)
    // L'adresse elle-même vient de la source unique (tests/pythonSupport.test.ts la vérifie en détail).
    expect(PYTHON_DOWNLOAD_URL).toBe(`https://www.python.org/downloads/latest/python${RECOMMENDED_PYTHON}/`)
  })
})
