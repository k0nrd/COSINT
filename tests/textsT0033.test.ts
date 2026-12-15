/**
 * T-0033 — nom du mode « 100 % local » dans six textes polonais, et panneau Diagnostic.
 *
 * Suite de T-0031 : six textes polonais nommaient le mode « 100% lokalny » / « 100% lokalnie », alors que
 * la carte des Paramètres s'appelle « W pełni lokalny » ; `diag.modeLocal` ne disait pas que la
 * vérification des mises à jour (GitHub) reste active. Clés neuves dans `parts/texts.ts` ; le
 * COMPORTEMENT ne change pas. Ce fichier vérifie les clés, leur branchement (dont les clés construites
 * par le code), que le polonais nomme le mode comme la carte, et que le texte du Diagnostic est vrai.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { addonCardPlan, addonProblemKey, addonRunErrorMessage, installErrorMessage } from '@/components/modules/addons/addonUi'
import { envProblemMessage } from '@/components/modules/moduleUi'
import { setLocale, t, type MessageKey } from '@/i18n'
import { en } from '@/i18n/en'
import { fr } from '@/i18n/fr'
import { pl } from '@/i18n/pl'
import { effectiveNetworkConfig } from '@/store/settings'

type Lang = 'fr' | 'en' | 'pl'
const DICTS: Record<Lang, Record<string, string>> = { fr, en, pl }
const LANGS: Lang[] = ['fr', 'en', 'pl']
const ROOT = resolve(__dirname, '..')
/** Fins de ligne normalisées : le dépôt peut être extrait en CRLF sous Windows. */
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n/g, '\n')
/** Nom d'un libellé sans sa parenthèse finale : « W pełni lokalny (własny hosting) » → « W pełni lokalny ». */
const bare = (label: string): string => label.replace(/ \(.*$/, '')

/** Les six textes qui nomment le mode, puis celui du Diagnostic (lui aussi nomme le mode). */
const MODE_KEYS = [
  'modules.problem.network-disabled2',
  'modules.addons.problem.network-disabled2',
  'modules.addons.installError.network-disabled2',
  'modules.addons.runError.network-disabled2',
  'modules.market.hint.localMode2',
  'settings.profilePhotosDesc2'
] as const
const NEW_KEYS = [...MODE_KEYS, 'diag.modeLocal2'] as const

const OLD_KEYS = [
  'modules.problem.network-disabled',
  'modules.addons.problem.network-disabled',
  'modules.addons.installError.network-disabled',
  'modules.addons.runError.network-disabled',
  'modules.market.hint.localMode',
  'settings.profilePhotosDesc',
  'diag.modeLocal'
] as const

afterEach(() => setLocale('fr'))

describe('T-0033 — clés neuves', () => {
  it('1. les sept clés neuves existent, non vides, dans les trois langues', () => {
    for (const lang of LANGS) {
      for (const key of NEW_KEYS) expect(DICTS[lang][key], `${lang} ${key}`).toMatch(/\S/)
    }
  })

  it('2. les anciennes clés sont retirées des trois dictionnaires (plus rien ne les emploie)', () => {
    for (const lang of LANGS) {
      for (const key of OLD_KEYS) expect(Object.keys(DICTS[lang]), `${lang} ${key}`).not.toContain(key)
    }
  })

  it('3. chaque composant affiche la clé neuve, plus l’ancienne', () => {
    const expectations: Array<[string, string[], string[]]> = [
      ['src/renderer/src/components/board/DiagnosticsPanel.tsx', ['diag.modeLocal2'], ['diag.modeLocal']],
      ['src/renderer/src/components/home/SettingsDialog.tsx', ['settings.profilePhotosDesc2'], ['settings.profilePhotosDesc']],
      [
        'src/renderer/src/components/modules/market/MarketDialog.tsx',
        ['modules.addons.problem.network-disabled2'],
        ['modules.addons.problem.network-disabled']
      ],
      ['src/renderer/src/components/modules/market/marketUi.ts', ['modules.market.hint.localMode2'], ['modules.market.hint.localMode']]
    ]
    for (const [file, fresh, old] of expectations) {
      const text = source(file)
      for (const key of fresh) expect(text, `${file} : ${key}`).toContain(`'${key}'`)
      for (const key of old) expect(text, `${file} : ${key}`).not.toContain(`'${key}'`)
    }
  })
})

describe('T-0033 — clés construites par le code : « network-disabled » va vers la clé « …2 »', () => {
  it('4. problème d’environnement, installation, exécution et problème d’add-on servent le texte neuf', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const d = DICTS[lang]
      expect(envProblemMessage({ problem: 'network-disabled' }), lang).toBe(d['modules.problem.network-disabled2'])
      expect(installErrorMessage('network-disabled'), lang).toBe(d['modules.addons.installError.network-disabled2'])
      expect(addonRunErrorMessage('network-disabled'), lang).toBe(d['modules.addons.runError.network-disabled2'])
      expect(t(addonProblemKey('network-disabled')), lang).toBe(d['modules.addons.problem.network-disabled2'])
    }
  })

  it('5. la fiche d’un add-on bloquée par le mode local nomme la clé neuve', () => {
    const plan = addonCardPlan({ state: 'outdated', installing: false, running: false, problem: 'network-disabled', consent: true })
    expect(plan.blockedBy).toBe('modules.addons.problem.network-disabled2')
  })

  it('6. les autres codes gardent leur clé (rien d’autre ne bouge)', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      expect(installErrorMessage('busy'), lang).toBe(t('modules.addons.installError.busy'))
      expect(addonRunErrorMessage('declined'), lang).toBe(t('modules.addons.runError.declined'))
      expect(addonProblemKey('platform-unsupported'), lang).toBe('modules.addons.problem.platform-unsupported')
      expect(envProblemMessage({ problem: 'cosint-missing' }), lang).toBe(t('modules.problem.cosint-missing', { range: '—' }))
    }
  })
})

describe('T-0033 — le mode porte son nom réel', () => {
  it('7. chaque texte nomme le mode comme la carte des Paramètres, dans chaque langue', () => {
    for (const lang of LANGS) {
      const name = bare(DICTS[lang]['settings.modeLocal'])
      for (const key of MODE_KEYS) expect(DICTS[lang][key], `${lang} ${key}`).toContain(name)
      // Le Diagnostic le dit après « Tryb sieci: » / « Network mode: » : sans majuscule de tête en polonais.
      expect(DICTS[lang]['diag.modeLocal2'].toLowerCase(), lang).toContain(name.toLowerCase())
    }
    expect(bare(pl['settings.modeLocal'])).toBe('W pełni lokalny')
  })

  it('8. plus aucun texte polonais ne nomme le mode « 100% lokalny » ou « 100% lokalnie »', () => {
    for (const [key, text] of Object.entries(pl)) {
      expect(text, key).not.toMatch(/100\s?%\s*lokaln/i)
    }
  })

  it('9. le français et l’anglais des six textes sont inchangés (recopiés tels quels)', () => {
    expect(fr['modules.problem.network-disabled2']).toBe(
      'Mode 100 % local actif : les modules contactent des sites publics, ils sont donc désactivés. Repassez en mode standard dans les Paramètres pour les utiliser.'
    )
    expect(fr['modules.addons.installError.network-disabled2']).toBe('mode réseau « 100 % local » : installation refusée.')
    expect(en['modules.addons.installError.network-disabled2']).toBe('“100% local” network mode: installation refused.')
    expect(en['modules.market.hint.localMode2']).toBe(
      '100% local mode: installing still works, but the module cannot run while the network is off.'
    )
  })
})

describe('T-0033 — Diagnostic : la vérification des mises à jour reste active en « 100 % local »', () => {
  it('10. le code garde le comportement : active par défaut, décochable', () => {
    expect(source('src/renderer/src/store/settings.ts')).toMatch(/localUpdateCheck: true,/)
    const base = { networkMode: 'local' as const, customSignalingUrl: 'ws://10.0.0.5:4444', customIceServers: '', autoUpdateCheck: true }
    expect(effectiveNetworkConfig({ ...base, localUpdateCheck: true }).updateCheck).toBe(true)
    expect(effectiveNetworkConfig({ ...base, localUpdateCheck: false }).updateCheck).toBe(false)
  })

  it('11. le texte neuf garde la phrase d’avant, puis dit que les mises à jour (GitHub) restent actives', () => {
    const before = {
      fr: 'seuls les serveurs internes saisis dans les Paramètres sont contactés',
      en: 'only the internal servers entered in Settings are contacted',
      pl: 'kontaktowane są tylko wewnętrzne serwery wpisane w Ustawieniach'
    } as const
    const updates = { fr: /vérification des mises à jour/, en: /update check/, pl: /sprawdzania aktualizacji/ } as const
    const stays = { fr: /active tant que vous ne la décochez pas/, en: /stays on unless you untick/, pl: /pozostaje włączone, dopóki nie odznaczysz/ } as const
    for (const lang of LANGS) {
      const text = DICTS[lang]['diag.modeLocal2']
      expect(text, lang).toContain(before[lang])
      expect(text, lang).toMatch(updates[lang])
      expect(text, lang).toContain('GitHub')
      expect(text, lang).toMatch(stays[lang])
    }
  })

  it('12. t() sert les clés neuves dans la langue courante', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      for (const key of NEW_KEYS) expect(t(key as MessageKey), `${lang} ${key}`).toBe(DICTS[lang][key])
    }
  })
})
