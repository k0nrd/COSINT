/**
 * v2.0 (T-0005, B3) — la plage de Python prise en charge a UNE source
 * (src/shared/pythonSupport.ts) : le lien de téléchargement, les textes de l'onglet
 * Environnement et le bandeau du Catalogue la suivent, dans les trois langues.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { formatPythonRange } from '../src/main/cosintCli'
import {
  ENGINE_PYTHON_MAX_EXCLUSIVE,
  ENGINE_PYTHON_MIN,
  ENGINE_PYTHON_RANGE,
  FIRST_UNSUPPORTED_PYTHON,
  PYTHON_DOWNLOAD_URL,
  RECOMMENDED_PYTHON
} from '../src/shared/pythonSupport'
import { envProblemMessage } from '@/components/modules/moduleUi'
import { setLocale, t, type Locale } from '@/i18n'

const LOCALES: Locale[] = ['fr', 'en', 'pl']

afterEach(() => setLocale('fr'))

describe('plage de Python : source unique', () => {
  it('le lien mène à la page de la version recommandée sur python.org, pas à la page générale', () => {
    expect(PYTHON_DOWNLOAD_URL.startsWith('https://www.python.org/')).toBe(true)
    expect(PYTHON_DOWNLOAD_URL).toContain(RECOMMENDED_PYTHON)
    // Valide pour app:open-external (http ou https seulement).
    expect(new URL(PYTHON_DOWNLOAD_URL).protocol).toBe('https:')
    expect(PYTHON_DOWNLOAD_URL).not.toBe('https://www.python.org/downloads/')
  })

  it('version recommandée : 3.14 ; première version refusée : 3.15', () => {
    expect(RECOMMENDED_PYTHON).toBe('3.14')
    expect(FIRST_UNSUPPORTED_PYTHON).toBe('3.15')
  })

  it('la plage affichée est celle de formatPythonRange (processus principal)', () => {
    expect(ENGINE_PYTHON_RANGE).toBe(formatPythonRange(ENGINE_PYTHON_MIN, ENGINE_PYTHON_MAX_EXCLUSIVE))
    expect(ENGINE_PYTHON_RANGE).toBe('3.11 – 3.14')
  })
})

describe('textes Python — fr, en, pl', () => {
  const params = { range: ENGINE_PYTHON_RANGE, version: RECOMMENDED_PYTHON, next: FIRST_UNSUPPORTED_PYTHON }
  const KEYS = [
    'modules.env.downloadPython',
    'modules.env.pythonNextUnsupported',
    'modules.problem.python-missing.range',
    'modules.problem.python-too-old.range'
  ] as const

  it('les quatre clés neuves, rendues avec leurs paramètres, n’ont plus d’accolade ni de clé brute', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      for (const key of KEYS) {
        const text = t(key, params)
        expect(text, `${locale} ${key}`).not.toMatch(/[{}]/)
        expect(text, `${locale} ${key}`).not.toBe(key)
        expect(text.trim(), `${locale} ${key}`).not.toBe('')
      }
    }
  })

  it('le bouton dit « Python 3.14 » ; la phrase d’avertissement nomme 3.15 et 3.14', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const button = t('modules.env.downloadPython', params)
      expect(button, locale).toMatch(/Python/)
      expect(button, locale).toContain('3.14')
      const warning = t('modules.env.pythonNextUnsupported', params)
      expect(warning, locale).toContain('3.15')
      expect(warning, locale).toContain('3.14')
    }
  })

  it('les noms de boutons cités dans « Python introuvable » sont ceux de modules.env.recheck et modules.env.pick', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const text = t('modules.problem.python-missing.range', params)
      expect(text, locale).toContain(t('modules.env.recheck'))
      expect(text, locale).toContain(t('modules.env.pick'))
    }
  })

  it('« Python introuvable » et « trop ancien » nomment la plage 3.11 – 3.14, sans « ou plus récent »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      for (const problem of ['python-missing', 'python-too-old'] as const) {
        const text = envProblemMessage({ problem })
        expect(text, `${locale} ${problem}`).toContain('3.11 – 3.14')
        expect(text, `${locale} ${problem}`).not.toMatch(/[{}]/)
        expect(text, `${locale} ${problem}`).not.toContain('modules.problem')
        expect(text, `${locale} ${problem}`).not.toMatch(/ou plus récent|or newer|lub nowsz/)
      }
    }
    setLocale('fr')
    for (const problem of ['python-missing', 'python-too-old'] as const) {
      expect(envProblemMessage({ problem })).not.toContain('ou plus récent')
    }
  })

  it('une plage transmise par le processus principal l’emporte sur celle du moteur', () => {
    for (const problem of ['python-missing', 'python-too-old', 'python-too-new'] as const) {
      const text = envProblemMessage({ problem, pythonRange: '3.12 – 3.13' })
      expect(text, problem).toContain('3.12 – 3.13')
      expect(text, problem).not.toContain('3.11 – 3.14')
    }
  })

  it('« python-too-new » garde son texte et sa plage ; les autres problèmes ne changent pas', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      expect(envProblemMessage({ problem: 'python-too-new', pythonRange: ENGINE_PYTHON_RANGE }), locale).toContain('3.11 – 3.14')
      for (const problem of ['env-missing', 'cosint-missing', 'network-disabled'] as const) {
        const text = envProblemMessage({ problem })
        // T-0031 : « env-missing » a un texte revu, sous la clé « env-missing2 ». T-0033 : « network-disabled »
        // aussi (« network-disabled2 »).
        const key: Parameters<typeof t>[0] =
          problem === 'env-missing'
            ? 'modules.problem.env-missing2'
            : problem === 'network-disabled'
              ? 'modules.problem.network-disabled2'
              : `modules.problem.${problem}`
        expect(text, `${locale} ${problem}`).toBe(t(key, { range: '—' }))
      }
    }
    setLocale('fr')
    expect(envProblemMessage({ problem: null })).toBeNull()
    expect(envProblemMessage(null)).toBeNull()
  })
})
