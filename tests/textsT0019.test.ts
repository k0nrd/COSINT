/**
 * T-0019 — textes du lot C du rangement : « Par date de l'événement », « Désencombrer », tranche
 * des deux modes par date, aperçu avant d'appliquer.
 *
 * Les clés neuves sont dans `i18n/parts/arrange.ts` (jamais dans fr.ts, en.ts, pl.ts). Ce fichier
 * vérifie qu'elles existent dans les trois langues avec les mêmes paramètres `{…}`, que `t()` les
 * sert, que les libellés du menu natif (`src/main/menuText.ts`, recopiés à la main) leur sont
 * identiques au caractère près, que la typographie est la bonne (apostrophe ’, jamais d'échappement
 * `\u` resté en clair), et que le menu ▾ est branché sur les clés neuves des tranches et de l'aperçu.
 * Le branchement des messages (aperçu, Désencombrer, mode `event`) est vérifié par les tests du lot
 * APERÇU (tests/arrangeRun.test.ts, tests/arrangePreview.test.ts).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MENU_TEXT } from '../src/main/menuText'
import { setLocale, t, type MessageKey } from '@/i18n'
import { en } from '@/i18n/en'
import { fr } from '@/i18n/fr'
import { pl } from '@/i18n/pl'
import { en as partEn, fr as partFr, pl as partPl } from '@/i18n/parts/arrange'

type Lang = 'fr' | 'en' | 'pl'
const LANGS: Lang[] = ['fr', 'en', 'pl']
const DICTS: Record<Lang, Record<string, string>> = { fr, en, pl }
const PART: Record<Lang, Record<string, string>> = { fr: partFr, en: partEn, pl: partPl }
const ROOT = resolve(__dirname, '..')
/** Fins de ligne normalisées : le dépôt peut être extrait en CRLF sous Windows. */
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n/g, '\n')
/** Paramètres `{nom}` d'un texte, triés. */
const params = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort()

/** Les clés neuves du contrat (spec du lot C, §1.3), avec leurs paramètres attendus. */
const NEW_KEYS: Record<string, string[]> = {
  'arrange.mode.event': [],
  'arrange.mode.event.hint': [],
  'arrange.mode.event.title': [],
  'arrange.mode.declutter': [],
  'arrange.mode.declutter.hint': [],
  'arrange.opt.bucketDates': [],
  'arrange.opt.bucket.autoTitleDates': [],
  'arrange.opt.preview': [],
  'arrange.opt.preview.hint': [],
  'arrange.unit.year': [],
  'arrange.undatedNote': ['{undated}'],
  'arrange.nothingEventDates': [],
  'arrange.declutterDone': ['{count}', '{undo}'],
  'arrange.declutterDoneNoShortcut': ['{count}'],
  'arrange.declutterTidy': [],
  'arrange.preview.label': [],
  'arrange.preview.text': ['{count}', '{mode}', '{zones}'],
  'arrange.preview.zonesNote': ['{zones}'],
  'arrange.preview.apply': [],
  'arrange.preview.keys': [],
  'arrange.preview.cancelledChanged': [],
  // Relecture transversale : messages avec une sélection (U4), annulation sans lien au document.
  'arrange.nothingEventDatesSelection': [],
  'arrange.declutterTidySelection': [],
  'arrange.preview.cancelled': [],
  'arrange.preview.cancelledReadOnly': [],
  // T-0037 : avec une sélection, rien ne bouge dans les autres modes.
  'arrange.tidySelection': []
}

afterEach(() => setLocale('fr'))

describe('T-0019 — clés neuves', () => {
  it('1. chaque clé existe, non vide, dans le lot « arrange » et dans les trois dictionnaires', () => {
    for (const lang of LANGS) {
      for (const key of Object.keys(NEW_KEYS)) {
        expect(PART[lang][key], `parts/arrange.ts ${lang} ${key}`).toMatch(/\S/)
        expect(DICTS[lang][key], `${lang} ${key}`).toBe(PART[lang][key])
      }
    }
  })

  it('2. mêmes paramètres {…} dans les trois langues, ceux qu’attend le code', () => {
    for (const lang of LANGS) {
      for (const [key, expected] of Object.entries(NEW_KEYS)) {
        expect(params(DICTS[lang][key]), `${lang} ${key}`).toEqual(expected)
      }
    }
  })

  it('3. t() sert chaque clé dans la langue courante et remplit ses paramètres', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      for (const [key, names] of Object.entries(NEW_KEYS)) {
        expect(t(key as MessageKey), `${lang} ${key}`).toBe(DICTS[lang][key])
        const values = Object.fromEntries(names.map((name, index) => [name.slice(1, -1), `«${index}»`]))
        const filled = t(key as MessageKey, values)
        expect(filled, `${lang} ${key}`).not.toMatch(/\{\w+\}/)
        names.forEach((_, index) => expect(filled, `${lang} ${key}`).toContain(`«${index}»`))
      }
    }
  })

  it('4. typographie : apostrophe ’ en français, aucun échappement \\u resté en clair, guillemets de chaque langue', () => {
    for (const lang of LANGS) {
      for (const key of Object.keys(NEW_KEYS)) {
        const text = DICTS[lang][key]
        expect(text, `${lang} ${key}`).not.toMatch(/\\u[0-9a-fA-F]{4}/)
        // React échapperait une apostrophe droite (&#x27;) : les libellés du menu ne seraient plus trouvés.
        if (lang !== 'en') expect(text, `${lang} ${key}`).not.toContain("'")
        expect(text, `${lang} ${key}`).not.toContain('"')
      }
    }
    expect(fr['arrange.mode.event']).toBe('Par date de l’événement')
    expect(fr['arrange.opt.preview']).toBe('Aperçu avant d’appliquer')
    // Guillemets : « » (fr), “ ” (en), „ ” (pl).
    expect(fr['arrange.preview.text']).toContain('« {mode} »')
    expect(en['arrange.preview.text']).toContain('“{mode}”')
    expect(pl['arrange.preview.text']).toContain('„{mode}”')
  })

  it('4 bis. relecture transversale : variantes « sélection » (U4) et annulations d’aperçu', () => {
    // Les variantes parlent de la sélection, et diffèrent des textes du tableau entier.
    const selected: Record<Lang, string> = { fr: 'sélectionné', en: 'selected', pl: 'zaznaczony' }
    for (const lang of LANGS) {
      for (const [variant, board] of [
        ['arrange.nothingEventDatesSelection', 'arrange.nothingEventDates'],
        ['arrange.declutterTidySelection', 'arrange.declutterTidy']
      ]) {
        expect(DICTS[lang][variant], `${lang} ${variant}`).toContain(selected[lang])
        expect(DICTS[lang][variant], `${lang} ${variant}`).not.toBe(DICTS[lang][board])
      }
      expect(DICTS[lang]['arrange.preview.cancelled'], lang).not.toBe(DICTS[lang]['arrange.preview.cancelledChanged'])
      expect(DICTS[lang]['arrange.preview.cancelledReadOnly'], lang).not.toBe(DICTS[lang]['arrange.preview.cancelled'])
    }
    // Apostrophe typographique ’ en français (le test 4 refuse l'apostrophe droite).
    expect(fr['arrange.nothingEventDatesSelection']).toContain('aucun élément sélectionné et visible n’a de date d’événement')
    expect(fr['arrange.nothingEventDatesSelection']).toContain('« Datation de l’événement »')
    expect(fr['arrange.declutterTidySelection']).toBe('Aucun élément sélectionné et visible ne chevauche un autre : rien à écarter.')
    expect(fr['arrange.preview.cancelled']).toBe('Aperçu annulé.')
    expect(fr['arrange.preview.cancelledReadOnly']).toBe('Aperçu annulé : vous ne pouvez plus modifier ce tableau.')
  })

  it('4 ter. T-0037 : « la sélection est déjà rangée » diffère de « le tableau est déjà rangé », dans les trois langues', () => {
    const selection: Record<Lang, string> = { fr: 'sélection', en: 'selection', pl: 'Zaznaczenie' }
    for (const lang of LANGS) {
      expect(DICTS[lang]['arrange.tidySelection'], lang).toContain(selection[lang])
      expect(DICTS[lang]['arrange.tidySelection'], lang).not.toBe(DICTS[lang]['arrange.tidy'])
      // Même forme que le texte du tableau : « … : rien à déplacer ».
      expect(DICTS[lang]['arrange.tidySelection'], lang).toContain(':')
    }
    expect(fr['arrange.tidySelection']).toBe('La sélection est déjà rangée : rien à déplacer.')
  })
})

describe('T-0019 — menu natif : libellés recopiés au caractère près', () => {
  it('5. MENU_TEXT.*.arrangeModes = arrange.mode.event / arrange.mode.declutter, dans les trois langues', () => {
    for (const lang of LANGS) {
      expect(MENU_TEXT[lang].arrangeModes.event, lang).toBe(DICTS[lang]['arrange.mode.event'])
      expect(MENU_TEXT[lang].arrangeModes.declutter, lang).toBe(DICTS[lang]['arrange.mode.declutter'])
    }
  })

  it('6. les libellés des nouveaux modes ne répètent aucun autre libellé de mode', () => {
    for (const lang of LANGS) {
      const labels = Object.values(MENU_TEXT[lang].arrangeModes)
      expect(new Set(labels).size, lang).toBe(labels.length)
    }
  })
})

describe('T-0019 — menu ▾ branché sur les clés neuves', () => {
  const menu = source('src/renderer/src/components/board/ArrangeMenu.tsx')

  it('7. tranches des deux modes par date, case d’aperçu et textes des deux modes neufs', () => {
    for (const key of [
      'arrange.opt.bucketDates',
      'arrange.opt.bucket.autoTitleDates',
      'arrange.opt.preview',
      'arrange.opt.preview.hint',
      'arrange.mode.event',
      'arrange.mode.event.hint',
      'arrange.mode.event.title',
      'arrange.mode.declutter',
      'arrange.mode.declutter.hint'
    ]) {
      expect(menu, key).toContain(`'${key}'`)
    }
  })

  it('8. le menu ▾ n’affiche plus les anciens textes de la tranche (mode date seul)', () => {
    expect(menu).not.toContain("'arrange.opt.bucket'")
    expect(menu).not.toContain("'arrange.opt.bucket.autoTitle'")
  })

  it('8 bis. T-0037 : les deux clés mortes sont retirées des trois dictionnaires, les autres restent', () => {
    for (const lang of LANGS) {
      for (const dead of ['arrange.opt.bucket', 'arrange.opt.bucket.autoTitle']) {
        expect(Object.hasOwn(DICTS[lang], dead), `${lang} ${dead}`).toBe(false)
      }
      // Jour, semaine, mois et Auto servent toujours (ArrangeMenu.tsx).
      for (const live of ['auto', 'day', 'week', 'month']) {
        expect(DICTS[lang][`arrange.opt.bucket.${live}`], `${lang} ${live}`).toBeTruthy()
      }
    }
  })
})
