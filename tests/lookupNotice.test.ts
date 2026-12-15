/**
 * v2.0 (T-0018, lot L10) — bilan de fin d'un lot de recherches (src/shared/lookupNotice.ts)
 * et texte de la notification du système (src/main/lookupNoticeText.ts). Modules purs.
 *
 *  1. sanitizeLookupNotice n'accepte qu'un objet aux clés EXACTES, entiers 0..MAX, au moins
 *     une recherche : une chaîne, une clé en trop (`target`), une clé manquante, un nombre
 *     négatif, NaN, un décimal, un nombre trop grand sont refusés ;
 *  2. le texte, dans les 3 langues, n'est fait que de libellés fixes et de nombres : aucune
 *     table ne contient d'emplacement à remplir, et le corps ne contient que les chiffres
 *     du bilan.
 */
import { describe, expect, it } from 'vitest'
import {
  emptyLookupNotice,
  LOOKUP_DONE_CHANNEL,
  LOOKUP_NOTICE_KEYS,
  LOOKUP_NOTICE_MAX,
  sanitizeLookupNotice,
  type LookupDoneNotice
} from '../src/shared/lookupNotice'
import { LOOKUP_NOTICE_LABELS, lookupDoneText } from '../src/main/lookupNoticeText'
import type { WindowLang } from '../src/main/windowsCore'

const LANGS: WindowLang[] = ['fr', 'en', 'pl']

function notice(over: Partial<LookupDoneNotice> = {}): LookupDoneNotice {
  return { ...emptyLookupNotice(), runs: 1, ...over }
}

describe('sanitizeLookupNotice', () => {
  it('canal et clés : les neuf compteurs, dans l’ordre d’affichage', () => {
    expect(LOOKUP_DONE_CHANNEL).toBe('window:lookup-done')
    expect(LOOKUP_NOTICE_KEYS).toEqual([
      'runs',
      'findings',
      'ok',
      'empty',
      'degraded',
      'blocked',
      'error',
      'cancelled',
      'failedRuns'
    ])
    expect(Object.keys(emptyLookupNotice()).sort()).toEqual([...LOOKUP_NOTICE_KEYS].sort())
    expect(Object.values(emptyLookupNotice()).every((value) => value === 0)).toBe(true)
  })

  it('un bilan valide est rendu, copié (pas le même objet)', () => {
    const raw = notice({ runs: 3, findings: 12, ok: 4, empty: 2, degraded: 1, blocked: 1, error: 1, cancelled: 0, failedRuns: 1 })
    const clean = sanitizeLookupNotice(raw)
    expect(clean).toEqual(raw)
    expect(clean).not.toBe(raw)
    expect(sanitizeLookupNotice(notice({ runs: LOOKUP_NOTICE_MAX, findings: LOOKUP_NOTICE_MAX }))).not.toBeNull()
  })

  it('-0 devient 0', () => {
    const clean = sanitizeLookupNotice(notice({ findings: -0 }))
    expect(Object.is(clean?.findings, 0)).toBe(true)
  })

  it('refuse ce qui n’est pas un objet', () => {
    for (const raw of [null, undefined, 'runs=1', 3, true, [1, 2, 3], () => 1]) {
      expect(sanitizeLookupNotice(raw)).toBeNull()
    }
  })

  it('refuse une clé en trop (la cible), une clé manquante, une clé symbole ou cachée', () => {
    expect(sanitizeLookupNotice({ ...notice(), target: 'alice@example.org' })).toBeNull()
    expect(sanitizeLookupNotice({ ...notice(), title: 'Tableau' })).toBeNull()
    const missing: Record<string, unknown> = { ...notice() }
    delete missing.failedRuns
    expect(sanitizeLookupNotice(missing)).toBeNull()
    expect(sanitizeLookupNotice({ ...notice(), [Symbol('x')]: 1 })).toBeNull()
    const hidden = { ...notice() }
    Object.defineProperty(hidden, 'target', { value: 'alice@example.org', enumerable: false })
    expect(sanitizeLookupNotice(hidden)).toBeNull()
    expect(sanitizeLookupNotice(JSON.parse('{"__proto__":1}'))).toBeNull()
  })

  it('refuse un nombre négatif, NaN, l’infini, un décimal, un nombre trop grand, une chaîne', () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, LOOKUP_NOTICE_MAX + 1, '2', null, 2n]) {
      expect(sanitizeLookupNotice({ ...notice(), findings: bad })).toBeNull()
    }
  })

  it('refuse un bilan sans recherche', () => {
    expect(sanitizeLookupNotice(emptyLookupNotice())).toBeNull()
    expect(sanitizeLookupNotice(notice({ runs: 0, findings: 3 }))).toBeNull()
  })

  it('un accesseur qui lève donne null, sans exception', () => {
    const raw = { ...notice() } as Record<string, unknown>
    Object.defineProperty(raw, 'findings', {
      enumerable: true,
      get() {
        throw new Error('piège')
      }
    })
    expect(() => sanitizeLookupNotice(raw)).not.toThrow()
    expect(sanitizeLookupNotice(raw)).toBeNull()
  })
})

describe('lookupDoneText', () => {
  it('les trois langues ont les mêmes libellés, aucun vide, aucun emplacement à remplir', () => {
    const keys = Object.keys(LOOKUP_NOTICE_LABELS.fr).sort()
    for (const lang of LANGS) {
      expect(Object.keys(LOOKUP_NOTICE_LABELS[lang]).sort()).toEqual(keys)
      for (const value of Object.values(LOOKUP_NOTICE_LABELS[lang])) {
        expect(value.length).toBeGreaterThan(0)
        expect(value).not.toMatch(/[{}<>%$]/)
      }
    }
  })

  it('français : titre selon une ou plusieurs recherches, compteurs non nuls seulement', () => {
    expect(lookupDoneText('fr', notice({ findings: 4, ok: 2 }))).toEqual({
      title: 'COSINT : recherche terminée',
      body: 'Recherches : 1 · Résultats : 4 · Modules réussis : 2'
    })
    expect(
      lookupDoneText('fr', notice({ runs: 3, findings: 12, ok: 5, empty: 2, degraded: 1, blocked: 1, error: 1, cancelled: 1, failedRuns: 1 }))
    ).toEqual({
      title: 'COSINT : recherches terminées',
      body:
        'Recherches : 3 · Résultats : 12 · Modules réussis : 5 · Modules sans résultat : 2 · Modules partiels : 1 · ' +
        'Modules bloqués : 1 · Modules en erreur : 1 · Modules annulés : 1 · Recherches échouées : 1'
    })
    // Recherches et résultats toujours affichés, même à 0 résultat.
    expect(lookupDoneText('fr', notice({ empty: 1 })).body).toBe('Recherches : 1 · Résultats : 0 · Modules sans résultat : 1')
  })

  it('anglais et polonais : deux-points collé au libellé', () => {
    expect(lookupDoneText('en', notice({ runs: 2, findings: 7, blocked: 1 }))).toEqual({
      title: 'COSINT: lookups finished',
      body: 'Lookups: 2 · Results: 7 · Blocked modules: 1'
    })
    expect(lookupDoneText('en', notice()).title).toBe('COSINT: lookup finished')
    expect(lookupDoneText('pl', notice({ runs: 5, findings: 0, error: 2 }))).toEqual({
      title: 'COSINT: wyszukiwania zakończone',
      body: 'Wyszukiwania: 5 · Wyniki: 0 · Moduły z błędem: 2'
    })
    expect(lookupDoneText('pl', notice()).title).toBe('COSINT: wyszukiwanie zakończone')
  })

  it('le texte ne contient que des libellés fixes et les chiffres du bilan', () => {
    const full = notice({ runs: 4, findings: 99, ok: 3, empty: 3, degraded: 3, blocked: 3, error: 3, cancelled: 3, failedRuns: 3 })
    for (const lang of LANGS) {
      const text = lookupDoneText(lang, full)
      const labels = Object.values(LOOKUP_NOTICE_LABELS[lang]).sort((a, b) => b.length - a.length)
      let rest = `${text.title} ${text.body}`
      for (const label of labels) rest = rest.split(label).join(' ')
      // Une fois les libellés retirés : séparateurs, deux-points et chiffres seulement.
      expect(rest).toMatch(/^[\s·:0-9]*$/)
      expect(rest.match(/\d+/g)?.map(Number).sort((a, b) => a - b)).toEqual([3, 3, 3, 3, 3, 3, 3, 4, 99])
    }
  })
})
