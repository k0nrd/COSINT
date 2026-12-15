/**
 * v2.0 (T-0005, B3) — bornes de Python des add-ons pip.
 *
 * Python 3.15 est sorti, mais les verrous des add-ons n'ont été vérifiés que jusqu'à cp314 :
 * un add-on sans borne haute proposerait donc l'installation sur la seule version qui
 * échoue. Ce fichier garde les quatre add-ons bornés (maigret, sherlock, instaloader,
 * dnstwist) et empêche d'en oublier un plus tard.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { findPythonInRange, parsePythonVersion, type PythonCandidate } from '../src/main/cosintCli'
import { ADDON_CATALOG, addonById } from '../src/shared/addonCatalog'
import { setLocale, t, type Locale } from '@/i18n'

afterEach(() => setLocale('fr'))

const BOUNDED = ['maigret', 'sherlock', 'instaloader', 'dnstwist'] as const

/** Faux interpréteur : sa « version » est son seul argument (même modèle que tests/cosintCli.test.ts). */
const fake = (version: string): PythonCandidate => ({ exe: 'python-fictif', args: [version] })
const probe = async (candidate: PythonCandidate): Promise<{ version: string; major: number; minor: number } | null> =>
  parsePythonVersion(candidate.args[candidate.args.length - 1] ?? '')

function pythonRangeOf(id: string): { min: readonly [number, number]; maxExclusive: readonly [number, number] | null } {
  const entry = addonById(id)
  if (!entry || entry.install.type !== 'pip') throw new Error(`add-on pip attendu : ${id}`)
  return entry.install.python
}

describe('bornes de Python des add-ons pip', () => {
  it('tout add-on pip du catalogue a une borne haute', () => {
    const pip = ADDON_CATALOG.filter((entry) => entry.install.type === 'pip')
    expect(pip.length).toBeGreaterThanOrEqual(BOUNDED.length)
    for (const entry of pip) {
      if (entry.install.type !== 'pip') continue
      expect(entry.install.python.maxExclusive, `${entry.id} : python.maxExclusive`).not.toBeNull()
    }
  })

  it.each(BOUNDED)('%s : Python 3.11 inclus, 3.15 exclu', (id) => {
    expect(pythonRangeOf(id)).toEqual({ min: [3, 11], maxExclusive: [3, 15] })
  })

  it.each(BOUNDED)('%s : un Python 3.15.0 seul est refusé « python-too-new », plage 3.11 – 3.14', async (id) => {
    const res = await findPythonInRange([fake('3.15.0')], pythonRangeOf(id), probe)
    expect(res).toEqual({ ok: false, problem: 'python-too-new', version: '3.15.0', range: '3.11 – 3.14' })
  })

  it.each(BOUNDED)('%s : avec 3.15.0 puis 3.14.2, le 3.14.2 est retenu', async (id) => {
    const res = await findPythonInRange([fake('3.15.0'), fake('3.14.2')], pythonRangeOf(id), probe)
    expect(res).toEqual({ ok: true, exe: 'python-fictif', args: ['3.14.2'], version: '3.14.2' })
  })

  it.each(BOUNDED)('%s : 3.11.0 (borne basse incluse) et 3.10.9 (trop ancien)', async (id) => {
    const low = await findPythonInRange([fake('3.11.0')], pythonRangeOf(id), probe)
    expect(low.ok).toBe(true)
    const old = await findPythonInRange([fake('3.10.9')], pythonRangeOf(id), probe)
    expect(old).toEqual({ ok: false, problem: 'python-too-old', version: '3.10.9', range: '3.11 – 3.14' })
  })

  it('le refus nomme sa cause dans les trois langues (modules.addons.installError.python-too-new)', () => {
    for (const locale of ['fr', 'en', 'pl'] as Locale[]) {
      setLocale(locale)
      const text = t('modules.addons.installError.python-too-new')
      expect(text.trim(), locale).not.toBe('')
      expect(text, locale).not.toBe('modules.addons.installError.python-too-new')
    }
  })
})
