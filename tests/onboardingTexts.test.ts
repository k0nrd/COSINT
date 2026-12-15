/**
 * v2.0 (T-0017, L9) — textes de l'assistant des outils de recherche et de « Nouveautés 2.0 »
 * (i18n/parts/onboarding.ts), face au menu natif (src/main/menuText.ts).
 *
 *  1. Aide › « Nouveautés 2.0 » du menu natif = `onboarding.whatsNew.title`, au caractère près ;
 *  2. les lignes des Nouveautés ne contiennent aucun nombre (le nombre de modes de « Ranger »
 *     dépend d'une autre tâche) ; seuls les deux titres portent « 2.0 » ;
 *  3. les noms de menu cités sont ceux de l'interface : Modules (clic droit), Ranger, Market,
 *     Fichier › Nouvelle fenêtre (MENU_TEXT) ;
 *  4. le mode « 100 % local » porte son nom exact ;
 *  5. règles d'écriture : ni apostrophe droite, ni « @ », ni « avant chaque recherche » (le
 *     rappel OPSEC peut être masqué et ne revient pas pendant 12 h), ni « au plus une fois » (un
 *     refus ne fait pas taire le rappel), ni mot de passe pour l'outil intrusif (Holehe tourne
 *     sans récupération de mot de passe).
 *  6 à 11. Textes corrigés après la relecture adverse de T-0017 (clés jamais publiées, corrigées
 *     sur place ; les autres sont neuves) : aide des licences (MAIN-3), rappel OPSEC (B5),
 *     Fichier › Nouvelle fenêtre (B9), états du moteur Python à l'écran 5 (B9, EA-3, B7), outils
 *     non installés (B7), copie des packs interrompue (C1).
 */
import { describe, expect, it } from 'vitest'
import { OPSEC_ACK_TTL_MS } from '@shared/opsecNotice'
import { MENU_TEXT } from '../src/main/menuText'
import type { WindowLang } from '../src/main/windowsCore'
import type { MessageKey } from '@/i18n'
import { PARTS } from '@/i18n/parts'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const LANGS: WindowLang[] = ['fr', 'en', 'pl']
const DICTS: Record<WindowLang, Record<MessageKey, string>> = { fr, en, pl }
const PART = PARTS.onboarding as unknown as Record<WindowLang, Record<string, string>>

const LINE_KEYS = [
  'onboarding.whatsNew.line1',
  'onboarding.whatsNew.line2',
  'onboarding.whatsNew.line3',
  'onboarding.whatsNew.line4',
  'onboarding.whatsNew.line5'
] as const satisfies readonly MessageKey[]

/** Nom du mode local tel que l'affiche la carte des Paramètres, sans la parenthèse. */
const localModeName = (lang: WindowLang): string => DICTS[lang]['settings.modeLocal'].replace(/ \(.*$/, '')

describe('Nouveautés 2.0 — menu natif et fenêtre', () => {
  it('1. le libellé du menu Aide est le titre de la fenêtre, dans les trois langues', () => {
    const titles = new Set<string>()
    for (const lang of LANGS) {
      expect(MENU_TEXT[lang].whatsNew, lang).toBe(DICTS[lang]['onboarding.whatsNew.title'])
      expect(MENU_TEXT[lang].whatsNew.endsWith('…'), lang).toBe(false)
      titles.add(MENU_TEXT[lang].whatsNew)
    }
    // Traduit : rien n'est resté en français.
    expect(titles.size).toBe(LANGS.length)
  })

  it('2. aucun nombre dans les lignes (hors nom du mode « 100 % local ») ; « 2.0 » seulement dans les titres', () => {
    for (const lang of LANGS) {
      const dict = DICTS[lang]
      const mode = localModeName(lang)
      for (const key of [...LINE_KEYS, 'onboarding.whatsNew.tutorialHint', 'onboarding.welcome.local'] as const) {
        const text = dict[key]
        expect(text.trim(), `${lang} ${key}`).not.toBe('')
        expect(text.replaceAll(mode, ''), `${lang} ${key}`).not.toMatch(/\d/)
      }
      for (const [key, text] of Object.entries(PART[lang])) {
        if (key === 'onboarding.whatsNew.title' || key === 'onboarding.card.title') {
          expect(text, `${lang} ${key}`).toContain('2.0')
          continue
        }
        // Aucun numéro de version ailleurs (ni « 1.9 », ni « 2.0 »).
        expect(text, `${lang} ${key}`).not.toMatch(/\d\.\d/)
      }
    }
  })

  it('3. les noms de menu cités sont ceux de l’interface et du menu natif', () => {
    for (const lang of LANGS) {
      const dict = DICTS[lang]
      const menu = MENU_TEXT[lang]
      // Ligne 1 : clic droit sur une entité › Modules.
      expect(dict['onboarding.whatsNew.line1'], lang).toContain(`› ${dict['modules.menu.title']}`)
      // Ligne 2 : le Market.
      expect(dict['onboarding.whatsNew.line2'], lang).toContain(dict['toolbar.market'])
      // Ligne 3 : « Ranger », comme le bouton du tableau et le menu Affichage.
      expect(menu.arrange).toBe(dict['arrange.button'])
      expect(dict['onboarding.whatsNew.line3'].startsWith(dict['arrange.button']), lang).toBe(true)
      // Ligne 4 : Fichier › Nouvelle fenêtre, au caractère près.
      expect(dict['onboarding.whatsNew.line4'], lang).toContain(`${menu.file} › ${menu.newWindow}`)
      // L'indication du tutoriel cite aussi « Ranger ».
      expect(dict['onboarding.whatsNew.tutorialHint'], lang).toContain(dict['arrange.button'])
    }
  })

  it('4. le mode local porte son nom exact là où il est cité', () => {
    for (const lang of LANGS) {
      const dict = DICTS[lang]
      const mode = localModeName(lang)
      for (const key of ['onboarding.whatsNew.line5', 'onboarding.welcome.local', 'onboarding.done.local'] as const) {
        expect(dict[key], `${lang} ${key}`).toContain(mode)
      }
    }
    expect(LANGS.map(localModeName)).toEqual(['100 % local', '100% local', 'W pełni lokalny'])
  })
})

describe('assistant — règles d’écriture', () => {
  it('5. ni apostrophe droite, ni « @ », ni « avant chaque recherche », ni mot de passe', () => {
    for (const lang of LANGS) {
      const keys = Object.keys(PART[lang])
      expect(keys.sort(), lang).toEqual(Object.keys(PART.fr).sort())
      for (const [key, text] of Object.entries(PART[lang])) {
        expect(key.startsWith('onboarding.') || key.startsWith('home.market'), key).toBe(true)
        expect(text.trim(), `${lang} ${key}`).not.toBe('')
        expect(text, `${lang} ${key}`).not.toMatch(/['@]/)
        expect(text, `${lang} ${key}`).not.toMatch(/avant chaque|before each|before every|przed każd/i)
        // B5 : le silence de 12 h ne suit qu'une acceptation ; un refus laisse revenir le rappel.
        expect(text, `${lang} ${key}`).not.toMatch(/au plus une fois|at most once|najwyżej raz/i)
        expect(text, `${lang} ${key}`).not.toMatch(/mot de passe|password|hasł/i)
      }
    }
  })
})

/** Guillemets de chaque langue, tels que les écrivent les lots (espaces simples en français). */
const QUOTES: Record<WindowLang, readonly [string, string]> = {
  fr: ['« ', ' »'],
  en: ['“', '”'],
  pl: ['„', '”']
}

describe('assistant — textes corrigés après la relecture adverse', () => {
  it('6. MAIN-3 : l’aide des licences renvoie à THIRD_PARTY.md, sans placer toutes les licences dans resources', () => {
    // Montré dans son dossier, jamais ouvert (choix du propriétaire, 10/12) : l'aide et l'erreur le disent.
    const shows = { fr: /montre/i, en: /shows/i, pl: /pokazuje/i } as const
    const shown = { fr: /montré/i, en: /shown/i, pl: /pokazać/i } as const
    for (const lang of LANGS) {
      const text = PART[lang]['onboarding.about.licensesHintFolder']
      expect(text, lang).toContain('THIRD_PARTY.md')
      expect(text, lang).toMatch(shows[lang])
      expect(PART[lang]['onboarding.about.licensesShowError'], lang).toMatch(shown[lang])
      // Electron et Chromium sont à côté de l'exécutable, pas dans resources : ne rien y situer.
      expect(text, lang).not.toMatch(/resources/i)
      // Les anciennes phrases (« ouvre », « ouvert ») n'existent plus (aucune clé morte).
      for (const old of ['licensesHint', 'licensesHintWhere', 'licensesError']) {
        expect(Object.hasOwn(PART[lang], `onboarding.about.${old}`), `${lang} ${old}`).toBe(false)
      }
    }
  })

  it('7. B5 : rappel OPSEC — 12 h de silence après une acceptation seulement ; la variante masquée inchangée', () => {
    const hours = OPSEC_ACK_TTL_MS / 3_600_000
    const accepted: Record<WindowLang, RegExp> = { fr: /Une fois accepté,/, en: /Once accepted,/, pl: /Po zaakceptowaniu/ }
    for (const lang of LANGS) {
      const text = PART[lang]['onboarding.done.opsec']
      expect(text, lang).not.toMatch(/au plus une fois|at most once|najwyżej raz/i)
      expect(text, lang).not.toMatch(/avant chaque|before (each|every)|przed każd/i)
      expect(text, lang).toMatch(accepted[lang])
      expect(text, lang).toContain(`${hours} `)
      // Variante masquée : réactivable dans Paramètres › Réseau (case du rappel, onglet Réseau).
      expect(PART[lang]['onboarding.done.opsecHidden'], lang).toContain('{settings} › {network}')
    }
  })

  it('8. B9 : Fichier › Nouvelle fenêtre ouvre une seconde fenêtre (sur l’accueil), pas un tableau', () => {
    const opens: Record<WindowLang, string> = {
      fr: 'ouvre une seconde fenêtre',
      en: 'opens a second window',
      pl: 'otwiera drugie okno'
    }
    for (const lang of LANGS) {
      const menu = MENU_TEXT[lang]
      const line = DICTS[lang]['onboarding.whatsNew.line4']
      expect(line, lang).toContain(`${menu.file} › ${menu.newWindow} ${opens[lang]}`)
      // Ponctuation des autres lignes des Nouveautés : un point final.
      for (const key of LINE_KEYS) expect(DICTS[lang][key].endsWith('.'), `${lang} ${key}`).toBe(true)
    }
  })

  it('9. B9, EA-3, B7 : états du moteur Python à l’écran 5 (« Moteur Python : … »)', () => {
    // « Silnik » est masculin : « gotowy », comme « niesprawdzony ».
    expect(LANGS.map((lang) => PART[lang]['onboarding.done.pythonReady'])).toEqual(['prêt', 'ready', 'gotowy'])
    for (const lang of LANGS) {
      const part = PART[lang]
      // Préparation en cours : suivie dans Market › Environnement (le paramètre {tab}).
      expect(part['onboarding.done.pythonPreparing'], lang).toContain('Market › {tab}')
      expect(part['onboarding.done.pythonPreparing'], lang).not.toBe(part['onboarding.done.pythonTodo'])
      // Moteur absent de l'installation : l'onglet Environnement n'y peut rien, aucun renvoi.
      expect(part['onboarding.done.pythonMissing'], lang).toContain('cosint')
      expect(part['onboarding.done.pythonMissing'], lang).not.toMatch(/Market|[{}]/)
    }
  })

  it('10. B7 : outils externes non installés, à reprendre dans Market › {tab}', () => {
    for (const lang of LANGS) {
      expect(PART[lang]['onboarding.done.toolsNotInstalled'], lang).toMatch(/\{list\} .*Market › \{tab\}/)
      // Les add-ons se trouvent dans l'onglet Catalogue du Market (pas d'onglet « outils externes »).
      expect(DICTS[lang]['modules.market.tab.catalogue'], lang).toBeTruthy()
    }
  })

  it('11. C1 : copie des packs interrompue — raison du Market (point final), puis « Suivant » reprend', () => {
    for (const lang of LANGS) {
      const dict = DICTS[lang]
      const [open, close] = QUOTES[lang]
      const text = PART[lang]['onboarding.packs.stoppedRetry']
      expect(text, lang).toContain(`${open}{name}${close}`)
      // Le nom du bouton est celui du pied de l'assistant (tutorial.next).
      expect(text, lang).toContain(`{reason} ${open}${dict['tutorial.next']}${close}`)
      // Chaque raison possible (marketErrorMessage) finit par un point : « {reason} » n'en ajoute pas.
      const reasons = Object.entries(dict).filter(([key]) => key.startsWith('modules.market.error.'))
      expect(reasons.length, lang).toBeGreaterThan(10)
      for (const [key, reason] of reasons) expect(reason.endsWith('.'), `${lang} ${key}`).toBe(true)
    }
  })
})
