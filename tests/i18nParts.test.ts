/**
 * v2.0 — socle des traductions par lot (`src/renderer/src/i18n/parts/`).
 *
 * Chaque lot de travail écrit ses clés neuves dans `parts/<lot>.ts` ; `parts/index.ts` les
 * réunit, et `fr.ts`, `en.ts`, `pl.ts` les étalent en dernière entrée. Le typecheck refuse
 * déjà une clé oubliée ou en double. Ce fichier le redit pour vitest (qui ne vérifie pas les
 * types) et couvre ce que le typecheck ne voit pas :
 *  - un fichier de lot oublié dans `parts/index.ts`, ou importé depuis le mauvais fichier ;
 *  - une clé en trop dans `en` ou `pl` tant que le `fr` du lot est vide ;
 *  - une clé écrite APRÈS l'étalement, qui écraserait celle d'un lot sans erreur ;
 *  - un texte vide, un paramètre `{…}` perdu dans une langue, une accolade mal écrite.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import { PARTS, partsEn, partsFr, partsPl, type DuplicateKeys } from '@/i18n/parts'

const LANGS = ['fr', 'en', 'pl'] as const
type Lang = (typeof LANGS)[number]
type Dict = Record<string, string>
type Part = Record<Lang, Dict>

const I18N_DIR = join(__dirname, '../src/renderer/src/i18n')
const read = (...path: string[]): string => readFileSync(join(I18N_DIR, ...path), 'utf8')

const FULL: Record<Lang, Dict> = { fr, en, pl }
const MERGED: Record<Lang, Dict> = { fr: partsFr, en: partsEn, pl: partsPl }
const LOTS: Record<string, Part> = PARTS

/** Paramètres `{nom}` d'un texte, triés. */
const params = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join(' ')

/** Défauts d'un jeu de lots, en clair. Liste vide : tout va bien. */
function partProblems(lots: Record<string, Part>): string[] {
  const problems: string[] = []
  const owner = new Map<string, string>()
  for (const [lot, part] of Object.entries(lots)) {
    for (const lang of ['en', 'pl'] as const) {
      for (const key of Object.keys(part.fr)) {
        if (!Object.hasOwn(part[lang], key)) problems.push(`${lot} : « ${key} » manque en ${lang}`)
      }
      for (const key of Object.keys(part[lang])) {
        if (!Object.hasOwn(part.fr, key)) problems.push(`${lot} : « ${key} » est en ${lang} mais pas en fr`)
      }
    }
    for (const key of Object.keys(part.fr)) {
      const first = owner.get(key)
      if (first) problems.push(`« ${key} » est dans deux lots : ${first} et ${lot}`)
      else owner.set(key, lot)
      for (const lang of LANGS) {
        const text = part[lang][key]
        if (typeof text !== 'string') continue
        if (text.trim() === '') problems.push(`${lot} : « ${key} » est vide en ${lang}`)
        else if (params(text) !== params(part.fr[key])) {
          problems.push(`${lot} : « ${key} » n’a pas les mêmes paramètres {…} en ${lang} qu’en fr`)
        } else if (/[{}]/.test(text.replace(/\{\w+\}/g, ''))) {
          // « {{count}} » ou « { count } » : t() les afficherait tels quels, dans les trois langues.
          problems.push(`${lot} : « ${key} » a une accolade mal écrite en ${lang}`)
        }
      }
    }
  }
  return problems
}

describe('traductions par lot — branchement', () => {
  it('chaque fichier de parts/ est déclaré dans PARTS, et inversement', () => {
    const files = readdirSync(join(I18N_DIR, 'parts'))
      .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
      .map((name) => name.slice(0, -'.ts'.length))
      .sort()
    expect(Object.keys(PARTS).sort()).toEqual(files)
  })

  it('chaque lot est étalé dans les trois langues par parts/index.ts', () => {
    const source = read('parts', 'index.ts')
    for (const lot of Object.keys(PARTS)) {
      // Un import copié-collé (« import * as menu from './texts' ») ne se verrait nulle part ailleurs.
      expect(source.includes(`import * as ${lot} from './${lot}'`), `parts/index.ts : mauvais import pour ${lot}`).toBe(true)
      for (const lang of LANGS) {
        expect(source.includes(`...${lot}.${lang}`), `parts/index.ts n’étale pas ${lot}.${lang}`).toBe(true)
      }
    }
  })

  it('fr.ts, en.ts et pl.ts étalent les lots en DERNIÈRE entrée', () => {
    // Une clé écrite après l'étalement écraserait celle d'un lot sans erreur de compilation.
    expect(/\n\s*\.\.\.partsFr,?\s*\n\} as const\s*$/.test(read('fr.ts')), 'fr.ts').toBe(true)
    expect(/\n\s*\.\.\.partsEn,?\s*\n\}\s*$/.test(read('en.ts')), 'en.ts').toBe(true)
    expect(/\n\s*\.\.\.partsPl,?\s*\n\}\s*$/.test(read('pl.ts')), 'pl.ts').toBe(true)
  })

  it('les dictionnaires complets servent le texte de chaque lot', () => {
    for (const [lot, part] of Object.entries(LOTS)) {
      for (const lang of LANGS) {
        for (const [key, text] of Object.entries(part[lang])) {
          expect(MERGED[lang][key], `${lot} : ${lang}.${key} (parts/index.ts)`).toBe(text)
          expect(FULL[lang][key], `${lot} : ${lang}.${key} (${lang}.ts)`).toBe(text)
        }
      }
    }
  })

  it('aucune clé de lot n’est écrite dans fr.ts, en.ts ou pl.ts', () => {
    // Dans ces trois fichiers, une clé s'écrit toujours « 'clé': » (guillemets simples).
    for (const lang of LANGS) {
      const source = read(`${lang}.ts`)
      for (const key of Object.keys(MERGED[lang])) {
        expect(source.includes(`'${key}':`), `${lang}.ts redéclare « ${key} »`).toBe(false)
      }
    }
  })
})

describe('traductions par lot — contenu', () => {
  it('les lots réels sont sans défaut', () => {
    expect(partProblems(LOTS)).toEqual([])
  })

  // Les lots démarrent vides : ces cas prouvent que le contrôle ci-dessus voit chaque défaut.
  const good: Part = {
    fr: { 'x.title': 'Titre', 'x.count': '{count} sur {total}' },
    en: { 'x.title': 'Title', 'x.count': '{count} of {total}' },
    pl: { 'x.title': 'Tytuł', 'x.count': '{count} z {total}' }
  }

  it('un lot complet ne signale rien', () => {
    expect(partProblems({ a: good })).toEqual([])
  })

  it('clé oubliée dans une langue', () => {
    const part: Part = { ...good, pl: { 'x.title': 'Tytuł' } }
    expect(partProblems({ a: part })).toEqual(['a : « x.count » manque en pl'])
  })

  it('clé en trop dans une langue', () => {
    const part: Part = { ...good, en: { ...good.en, 'x.extra': 'Extra' } }
    expect(partProblems({ a: part })).toEqual(['a : « x.extra » est en en mais pas en fr'])
  })

  it('texte vide', () => {
    const part: Part = { ...good, en: { ...good.en, 'x.title': '  ' } }
    expect(partProblems({ a: part })).toEqual(['a : « x.title » est vide en en'])
  })

  it('paramètre {…} perdu ou renommé', () => {
    const part: Part = { ...good, pl: { ...good.pl, 'x.count': '{count} z {sum}' } }
    expect(partProblems({ a: part })).toEqual(['a : « x.count » n’a pas les mêmes paramètres {…} en pl qu’en fr'])
  })

  it('accolade mal écrite, même identique dans les trois langues', () => {
    const part: Part = { fr: { 'x.n': '{{count}} lignes' }, en: { 'x.n': '{{count}} rows' }, pl: { 'x.n': '{{count}} wierszy' } }
    expect(partProblems({ a: part })).toEqual([
      'a : « x.n » a une accolade mal écrite en fr',
      'a : « x.n » a une accolade mal écrite en en',
      'a : « x.n » a une accolade mal écrite en pl'
    ])
  })

  it('même clé dans deux lots', () => {
    const other: Part = { fr: { 'x.title': 'Autre' }, en: { 'x.title': 'Other' }, pl: { 'x.title': 'Inny' } }
    expect(partProblems({ a: good, b: other })).toEqual(['« x.title » est dans deux lots : a et b'])
  })

  it('le contrôle de type des doublons voit une clé commune à deux lots', () => {
    expectTypeOf<DuplicateKeys<{ a: { x: 1; y: 1 }; b: { z: 1 }; c: Record<never, string> }>>().toBeNever()
    expectTypeOf<DuplicateKeys<{ a: { x: 1; y: 1 }; b: { y: 1 }; c: { z: 1 } }>>().toEqualTypeOf<'y'>()
  })
})
