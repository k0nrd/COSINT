/**
 * T-0031 — textes de l'application qui disaient autre chose que le code.
 *
 * Huit textes (clés neuves dans `parts/texts.ts`) et la description des paquets. Le COMPORTEMENT ne
 * change pas : en « 100 % local », la vérification des mises à jour reste active par défaut, avec une
 * case à décocher (DECISIONS.md §2). Ce fichier vérifie le branchement, que l'ancienne affirmation a
 * disparu des textes affichés, et que ce que les textes neufs affirment est vrai dans le code.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { envProblemMessage } from '@/components/modules/moduleUi'
import { setLocale, t } from '@/i18n'
import { en } from '@/i18n/en'
import { fr } from '@/i18n/fr'
import { pl } from '@/i18n/pl'
import { toTimelineItems } from '@/lib/timeline'
import { effectiveNetworkConfig } from '@/store/settings'

type Lang = 'fr' | 'en' | 'pl'
const DICTS: Record<Lang, Record<string, string>> = { fr, en, pl }
const LANGS: Lang[] = ['fr', 'en', 'pl']
const ROOT = resolve(__dirname, '..')
/** Fins de ligne normalisées : le dépôt peut être extrait en CRLF sous Windows. */
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n/g, '\n')
/** Nom d'un libellé sans sa parenthèse finale : « 100 % local (auto-hébergé) » → « 100 % local ». */
const bare = (label: string): string => label.replace(/ \(.*$/, '')

const NEW_KEYS = [
  'settings.modeLocalDesc2',
  'settings.recapVerdictCleanStd',
  'settings.orgProfileHint2',
  'timeline.tabAddedHint2',
  'modules.problem.env-missing2',
  'modules.problem.python-too-new2',
  'modules.addons.intro2',
  'modules.opsec.body4b'
] as const

const OLD_KEYS = [
  'settings.modeLocalDesc',
  'settings.orgProfileHint',
  'timeline.tabAddedHint',
  'modules.problem.env-missing',
  'modules.problem.python-too-new',
  'modules.addons.intro',
  'modules.opsec.body4'
] as const

afterEach(() => setLocale('fr'))

describe('T-0031 — clés neuves', () => {
  it('1. les huit clés neuves existent, non vides, dans les trois langues', () => {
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
      [
        'src/renderer/src/components/home/SettingsDialog.tsx',
        ['settings.modeLocalDesc2', 'settings.orgProfileHint2', 'settings.recapVerdictCleanStd'],
        ['settings.modeLocalDesc', 'settings.orgProfileHint']
      ],
      ['src/renderer/src/components/board/TimelinePanel.tsx', ['timeline.tabAddedHint2'], ['timeline.tabAddedHint']],
      ['src/renderer/src/components/modules/market/MarketDialog.tsx', ['modules.addons.intro2'], ['modules.addons.intro']],
      ['src/renderer/src/components/modules/OpsecNoticeDialog.tsx', ['modules.opsec.body4b'], ['modules.opsec.body4']]
    ]
    for (const [file, fresh, old] of expectations) {
      const text = source(file)
      for (const key of fresh) expect(text, `${file} : ${key}`).toContain(`'${key}'`)
      for (const key of old) expect(text, `${file} : ${key}`).not.toContain(`'${key}'`)
    }
  })
})

describe('T-0031 — « 100 % local » : la vérification des mises à jour reste active', () => {
  it('4. le code garde le comportement : active par défaut en 100 % local, décochable', () => {
    expect(source('src/renderer/src/store/settings.ts')).toMatch(/localUpdateCheck: true,/)
    const base = { networkMode: 'local' as const, customSignalingUrl: 'ws://10.0.0.5:4444', customIceServers: '', autoUpdateCheck: true }
    expect(effectiveNetworkConfig({ ...base, localUpdateCheck: true }).updateCheck).toBe(true)
    expect(effectiveNetworkConfig({ ...base, localUpdateCheck: false }).updateCheck).toBe(false)
  })

  it('5. la carte « 100 % local » ne dit plus que la vérification est coupée ; elle nomme la case', () => {
    const cut = { fr: /est coupée/i, en: /disabled/i, pl: /wyłączon/i } as const
    for (const lang of LANGS) {
      const text = DICTS[lang]['settings.modeLocalDesc2']
      expect(text, lang).not.toMatch(cut[lang])
      expect(text, lang).toContain('GitHub')
      // La case à décocher porte le libellé de `settings.autoUpdateLocalLabel`.
      expect(text, lang).toContain(bare(DICTS[lang]['settings.autoUpdateLocalLabel']))
    }
  })
})

describe('T-0031 — récapitulatif réseau, mode standard', () => {
  it('6. tout saisi + mises à jour décochées : « aucun service public » est la sortie propre au mode standard', () => {
    const config = effectiveNetworkConfig({
      networkMode: 'standard',
      customSignalingUrl: 'wss://signal.interne:443',
      customIceServers: 'stun:10.0.0.6:3478',
      autoUpdateCheck: false
    })
    // C'est ce cas qui affichait « Aucun service public ne sera contacté » à tort.
    expect(config.contactsPublicServices).toBe(false)
    expect(config.mode).toBe('standard')
    const third = { fr: /sites tiers/, en: /third-party/, pl: /zewnętrznymi/ } as const
    for (const lang of LANGS) {
      expect(DICTS[lang]['settings.recapVerdictCleanStd'], lang).toMatch(third[lang])
    }
  })

  it('7. le verdict propre au mode standard n’est affiché qu’en mode standard', () => {
    const text = source('src/renderer/src/components/home/SettingsDialog.tsx')
    expect(text).toContain(
      "t(config.mode === 'standard' ? 'settings.recapVerdictCleanStd' : 'settings.recapVerdictClean')"
    )
  })
})

describe('T-0031 — profil d’organisation : l’import remplit le formulaire', () => {
  it('8. importOrgProfile ne touche qu’au brouillon : rien ne s’applique avant « Enregistrer »', () => {
    const text = source('src/renderer/src/components/home/SettingsDialog.tsx')
    const start = text.indexOf('const importOrgProfile')
    const end = text.indexOf('const exportOrgProfile')
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    const body = text.slice(start, end)
    expect(body).toContain('setModeDraft(')
    expect(body).not.toMatch(/useSettings\.setState|\.getState\(\)|setNetworkMode\(/)
  })

  it('9. le texte dit « rien n’est appliqué avant Enregistrer », avec le vrai nom du bouton', () => {
    const applies = { fr: /applique le fichier/, en: /applies the file/, pl: /stosuje plik/ } as const
    for (const lang of LANGS) {
      const text = DICTS[lang]['settings.orgProfileHint2']
      expect(text, lang).not.toMatch(applies[lang])
      expect(text, lang).toContain(DICTS[lang]['settings.save'])
    }
  })
})

describe('T-0031 — chronologie : l’onglet « Ajouts » n’utilise que la date d’ajout', () => {
  it('10. toTimelineItems date chaque élément par `createdAt`, jamais par une date d’événement', () => {
    const node = {
      id: 'n1',
      createdAt: 1_700_000_000_000,
      createdBy: 'u1',
      kind: 'entity',
      entityType: 'person',
      status: 'unverified',
      title: 'Alice',
      fields: [{ key: 'date', label: 'Date', value: '2001-01-01' }]
    }
    const items = toTimelineItems([node] as never)
    expect(items).toHaveLength(1)
    expect(items[0].date).toBe(node.createdAt)
    expect(items[0].isEventDate).toBe(false)
  })

  it('11. le texte dit « date d’ajout » et plus « date de saisie ou d’événement »', () => {
    const old = { fr: /date de saisie ou d’événement/, en: /entry or event date/, pl: /data wprowadzenia lub wydarzenia/ } as const
    const added = { fr: /date d’ajout/, en: /date it was added/, pl: /data dodania/ } as const
    for (const lang of LANGS) {
      const text = DICTS[lang]['timeline.tabAddedHint2']
      expect(text, lang).not.toMatch(old[lang])
      expect(text, lang).toMatch(added[lang])
    }
  })
})

describe('T-0031 — modules', () => {
  it('12. « env-missing » : plus de « seules les dépendances manquantes », et le vrai bouton nommé', () => {
    const old = { fr: /seules les dépendances manquantes/, en: /only missing dependencies/, pl: /tylko brakujące zależności/ } as const
    for (const lang of LANGS) {
      setLocale(lang)
      const text = envProblemMessage({ problem: 'env-missing' }) ?? ''
      expect(text, lang).toBe(DICTS[lang]['modules.problem.env-missing2'])
      expect(text, lang).not.toMatch(old[lang])
      expect(text, lang).toContain(DICTS[lang]['modules.env.setup'])
    }
  })

  it('13. « python-too-new » : noms de boutons exacts dans chaque langue, plage transmise', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      const text = envProblemMessage({ problem: 'python-too-new', pythonRange: '3.11 – 3.14' }) ?? ''
      expect(text, lang).toContain('3.11 – 3.14')
      expect(text, lang).toContain(DICTS[lang]['modules.env.recheck'])
      expect(text, lang).toContain(DICTS[lang]['modules.env.pick'])
    }
  })

  it('14. les add-ons ne se lancent jamais avec le bouton « Tous les modules compatibles » (nom exact)', () => {
    for (const lang of LANGS) {
      expect(DICTS[lang]['modules.addons.intro2'], lang).toContain(DICTS[lang]['modules.menu.all'])
    }
  })

  it('15. le rappel nomme le mode « 100 % local » comme la carte des Paramètres, dans chaque langue', () => {
    for (const lang of LANGS) {
      expect(DICTS[lang]['modules.opsec.body4b'], lang).toContain(bare(DICTS[lang]['settings.modeLocal']))
    }
    expect(pl['modules.opsec.body4b']).toContain('W pełni lokalny')
  })

  it('16. t() sert les clés neuves dans la langue courante', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      for (const key of NEW_KEYS) {
        const expected = DICTS[lang][key].replaceAll('{range}', '3.11 – 3.14')
        expect(t(key, { range: '3.11 – 3.14' }), `${lang} ${key}`).toBe(expected)
      }
    }
  })
})

describe('T-0031 — description des paquets', () => {
  it('17. package.json et electron-builder.yml ne promettent plus « aucun serveur »', () => {
    const pkg = JSON.parse(source('package.json')) as { description: string }
    const builder = source('electron-builder.yml')
    const promise = /aucune donnée sur serveur|aucun serveur|ne transitent\s+par aucun/i
    expect(pkg.description).not.toMatch(promise)
    expect(builder).not.toMatch(promise)
    // Même formule que « À propos » (`settings.aboutTagline2`).
    expect(pkg.description).toContain('vos tableaux restent sur les postes des participants')
    expect(builder).toContain('synopsis: Tableau collaboratif OSINT en pair-à-pair — vos tableaux restent sur les postes des participants')
  })
})
