/**
 * T-0025 — textes qui promettaient « tout reste sur ce poste » (même famille que le défaut B6).
 *
 * Cinq textes disaient plus que le code ne tient :
 *  - `profile.privacyNote` (accueil, création du profil) : « tout reste sur ce poste » ;
 *  - `footer.local` (barre d'état) : « aucune donnée sur serveur » ;
 *  - `tutorial.introBullet1` : « une dizaine d'étapes » (le parcours en compte 19) ;
 *  - `tutorial.share.text` : « jamais par un serveur » (faux avec un serveur TURN saisi) ;
 *  - `tutorial.storage.text` : « personne d'autre ne l'a » (faux sur un tableau partagé).
 * Les clés neuves (`parts/texts.ts`) remplacent les anciennes ; ce fichier vérifie le branchement,
 * que l'ancienne promesse a disparu des textes affichés, et que ce que les textes neufs affirment
 * est vrai dans le code.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LOCALES, setLocale, t } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import { TUTORIAL_STEPS } from '@/lib/tutorialSteps'
import { tutorialTextParams } from '@/lib/tutorialParams'
import { parseIceServers } from '@/store/settings'

const DICTS: Record<'fr' | 'en' | 'pl', Record<string, string>> = { fr, en, pl }
const ROOT = resolve(__dirname, '..')
/** Fins de ligne normalisées : le dépôt peut être extrait en CRLF sous Windows. */
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n/g, '\n')

const NEW_KEYS = [
  'profile.privacyNote2',
  'footer.local2',
  'tutorial.introSteps',
  'tutorial.share.text2',
  'tutorial.storage.text2',
  // 2e passe : textes voisins, même défaut.
  'settings.networkHint2',
  'settings.recapContentDirect',
  'settings.recapContentRelay',
  'settings.aboutTagline2',
  'profile.subtitle2'
] as const

afterEach(() => setLocale('fr'))

describe('T-0025 — branchement des clés neuves', () => {
  it('1. chaque composant affiche la clé neuve, plus l’ancienne', () => {
    const expectations: Array<[string, string, string]> = [
      ['src/renderer/src/components/board/BoardFooter.tsx', 'footer.local2', 'footer.local'],
      ['src/renderer/src/components/home/HomeScreen.tsx', 'profile.privacyNote2', 'profile.privacyNote'],
      ['src/renderer/src/components/home/ProfileSetup.tsx', 'profile.privacyNote2', 'profile.privacyNote'],
      ['src/renderer/src/components/tutorial/TutorialIntro.tsx', 'tutorial.introSteps', 'tutorial.introBullet1']
    ]
    for (const [file, fresh, old] of expectations) {
      const text = source(file)
      expect(text, `${file} : ${fresh}`).toContain(`t('${fresh}')`)
      expect(text, `${file} : ${old}`).not.toContain(`t('${old}')`)
    }
  })

  it('2. les étapes « share » et « storage » utilisent les textes neufs', () => {
    const share = TUTORIAL_STEPS.find((step) => step.id === 'share')
    const storage = TUTORIAL_STEPS.find((step) => step.id === 'storage')
    expect(share?.textKey).toBe('tutorial.share.text2')
    expect(storage?.textKey).toBe('tutorial.storage.text2')
    expect(TUTORIAL_STEPS.some((step) => (step.textKey as string) === 'tutorial.share.text')).toBe(false)
    expect(TUTORIAL_STEPS.some((step) => (step.textKey as string) === 'tutorial.storage.text')).toBe(false)
  })

  it('3. les cinq clés existent, non vides, dans les trois langues', () => {
    for (const locale of LOCALES) {
      for (const key of NEW_KEYS) expect(DICTS[locale][key]?.trim(), `${locale} : ${key}`).toBeTruthy()
    }
  })
})

describe('T-0025 — les anciennes promesses ont disparu des textes neufs', () => {
  /** Formes absolues relevées dans les anciens textes, dans chaque langue. */
  const FORBIDDEN = [
    /tout reste sur ce poste/i,
    /aucune donnée sur (un )?serveur/i,
    /jamais par un serveur/i,
    /personne d’autre/i,
    /everything stays on this computer/i,
    /no data on (a|any) server/i,
    /never through a server/i,
    /nobody else/i,
    /wszystko pozostaje na tym komputerze/i,
    /żadnych danych na serwerze/i,
    /nigdy przez serwer/i,
    /nikt inny/i,
    /dizaine|a dozen|kilkana/i,
    // 2e passe : « le contenu ne passe jamais par un serveur » (Paramètres → Réseau).
    /ne passe jamais par un serveur/i,
    /never goes through a server/i,
    /nigdy nie przechodzi przez serwer/i
  ]

  it('4. aucun texte neuf ne reprend une promesse absolue', () => {
    for (const locale of LOCALES) {
      for (const key of NEW_KEYS) {
        const text = DICTS[locale][key]
        for (const forbidden of FORBIDDEN) expect(text, `${locale} : ${key}`).not.toMatch(forbidden)
      }
    }
  })

  it('5. la note de confidentialité nomme la condition : tant qu’on ne partage pas', () => {
    const condition = { fr: 'tant que vous ne les partagez pas', en: 'until you share them', pl: 'dopóki ich nie udostępnisz' } as const
    for (const locale of LOCALES) expect(DICTS[locale]['profile.privacyNote2'], locale).toContain(condition[locale])
  })

  it('6. la barre d’état ne dit que ce qui reste vrai : pair-à-pair, chiffré', () => {
    const encrypted = { fr: 'chiffré de bout en bout', en: 'end-to-end encrypted', pl: 'szyfrowanie end-to-end' } as const
    for (const locale of LOCALES) {
      expect(DICTS[locale]['footer.local2'], locale).toContain(encrypted[locale])
      expect(DICTS[locale]['footer.local2'], locale).not.toMatch(/serveur|server|serwer/i)
    }
  })

  it('7. l’entrée du tutoriel ne donne aucun nombre d’étapes : « Étape 1 / N » le donne juste dessous', () => {
    for (const locale of LOCALES) expect(DICTS[locale]['tutorial.introSteps'], locale).not.toMatch(/\d/)
    // La fenêtre affiche bien le total réel sous les puces.
    expect(source('src/renderer/src/components/tutorial/TutorialIntro.tsx')).toContain('total: TUTORIAL_STEPS.length')
    expect(TUTORIAL_STEPS.length).toBeGreaterThan(12)
  })

  it('8. l’étape « share » nomme le serveur TURN ; l’étape « storage » nomme la copie de chaque participant', () => {
    const turn = { fr: 'TURN', en: 'TURN', pl: 'TURN' } as const
    const copy = { fr: 'chaque participant garde une copie complète', en: 'each participant keeps a full copy', pl: 'każdy uczestnik ma pełną kopię' } as const
    for (const locale of LOCALES) {
      expect(DICTS[locale]['tutorial.share.text2'], locale).toContain(turn[locale])
      expect(DICTS[locale]['tutorial.share.text2'], locale).toContain('12')
      expect(DICTS[locale]['tutorial.storage.text2'], locale).toContain(copy[locale])
      expect(DICTS[locale]['tutorial.storage.text2'], locale).toContain('.trace')
    }
  })

  it('9. les deux textes d’étape tiennent en 320 caractères, sans accolade ni apostrophe droite', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const params = tutorialTextParams({})
      for (const key of ['tutorial.share.text2', 'tutorial.storage.text2'] as const) {
        const text = t(key, params)
        expect(text.length, `${locale} : ${key} fait ${text.length} caractères`).toBeLessThanOrEqual(320)
        expect(text, `${locale} : ${key}`).not.toMatch(/[{}'"]/)
      }
    }
  })
})

describe('T-0025 — 2e passe : Paramètres, « À propos », création du profil', () => {
  it('13. chaque composant affiche la clé neuve, plus l’ancienne', () => {
    const settings = source('src/renderer/src/components/home/SettingsDialog.tsx')
    expect(settings).toContain("t('settings.networkHint2')")
    expect(settings).toContain("t('settings.aboutTagline2')")
    expect(settings).toContain("'settings.recapContentRelay'")
    expect(settings).toContain("'settings.recapContentDirect'")
    for (const old of ['settings.networkHint', 'settings.aboutTagline', 'settings.recapContentValue']) {
      expect(settings, old).not.toContain(`t('${old}')`)
    }
    expect(source('src/renderer/src/components/home/ProfileSetup.tsx')).toContain("t('profile.subtitle2')")
    expect(source('src/renderer/src/components/home/ProfileSetup.tsx')).not.toContain("t('profile.subtitle')")
  })

  it('14. le récapitulatif choisit la phrase selon la présence d’un serveur TURN dans la liste ICE effective', () => {
    const settings = source('src/renderer/src/components/home/SettingsDialog.tsx')
    // Même reconnaissance que `parseIceServers` : « turn: » et « turns: ».
    expect(settings).toContain('/^turns?:/i.test(url)')
    expect(settings).toMatch(/t\(usesRelay \? 'settings\.recapContentRelay' : 'settings\.recapContentDirect'\)/)
    // Le motif reconnaît les serveurs TURN saisis, et jamais le STUN par défaut.
    const isTurn = (url: string): boolean => /^turns?:/i.test(url)
    for (const url of ['turn:10.0.0.6:3478', 'turns:coturn.interne:5349', 'TURN:hote']) expect(isTurn(url), url).toBe(true)
    for (const url of ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478']) expect(isTurn(url), url).toBe(false)
    for (const saisi of parseIceServers('turn:10.0.0.6:3478 u p\nturns:h:5349 u p').servers) {
      expect(isTurn(String(saisi.urls))).toBe(true)
    }
  })

  it('15. avec un TURN, le récapitulatif ne dit pas « aucun serveur » ; sans TURN, il le dit', () => {
    const noServer = { fr: /aucun serveur/i, en: /no server/i, pl: /żaden serwer/i } as const
    const turn = /TURN/
    for (const locale of LOCALES) {
      const direct = DICTS[locale]['settings.recapContentDirect']
      const relay = DICTS[locale]['settings.recapContentRelay']
      expect(direct, locale).toMatch(noServer[locale])
      expect(direct, locale).not.toMatch(turn)
      expect(relay, locale).toMatch(turn)
      expect(relay, locale).not.toMatch(noServer[locale])
      // Dans les deux cas, le contenu est chiffré.
      expect(direct, locale).toMatch(/chiffré|encrypted|szyfrowan/)
      expect(relay, locale).toMatch(/chiffré|encrypted|szyfrowan/)
    }
  })

  it('16. Paramètres → Réseau nomme le serveur TURN ; « À propos » ne répète pas « aucun serveur central »', () => {
    for (const locale of LOCALES) {
      expect(DICTS[locale]['settings.networkHint2'], locale).toContain('TURN')
      // « aucun serveur central » est dit par `settings.about`, en bas du même onglet.
      expect(DICTS[locale]['settings.aboutTagline2'], locale).not.toMatch(/central|centraln/i)
      expect(DICTS[locale]['settings.aboutTagline2'], locale).not.toMatch(/\{/)
    }
    expect(DICTS.fr['settings.about']).toContain('aucun serveur central')
  })

  it('17. le sous-titre du profil dit que le pseudo se voit quand on partage, et garde « aucun compte »', () => {
    const share = { fr: 'quand vous partagez un tableau', en: 'when you share a board', pl: 'gdy udostępniasz tablicę' } as const
    for (const locale of LOCALES) expect(DICTS[locale]['profile.subtitle2'], locale).toContain(share[locale])
    expect(DICTS.fr['profile.subtitle2']).toContain('Aucun compte')
    expect(DICTS.en['profile.subtitle2']).toContain('No account')
  })
})

describe('T-0025 — ce que les textes neufs affirment est vrai dans le code', () => {
  it('10. un serveur TURN saisi dans les Paramètres est accepté (c’est ce qui rend « jamais par un serveur » faux)', () => {
    const parsed = parseIceServers('turn:10.0.0.6:3478 utilisateur motdepasse')
    expect(parsed.invalid).toEqual([])
    expect(parsed.servers).toHaveLength(1)
    expect(String(parsed.servers[0].urls)).toMatch(/^turn:/)
  })

  it('11. les serveurs ICE par défaut sont du STUN seul : sans TURN saisi, le contenu ne passe par aucun serveur', () => {
    const network = source('src/renderer/src/sync/network.ts')
    const start = network.indexOf('export const ICE_SERVERS')
    expect(start).toBeGreaterThanOrEqual(0)
    // Fin de la liste : le `]` seul en début de ligne (les `]` des `urls: [...]` sont en milieu de ligne).
    const end = network.indexOf('\n]', start)
    expect(end).toBeGreaterThan(start)
    const block = network.slice(start, end)
    expect(block).toContain('stun:global.stun.twilio.com')
    expect(block).not.toMatch(/turns?:/)
  })

  it('12. chaque tableau ouvert est conservé dans IndexedDB, chez chaque participant (copie complète)', () => {
    const board = source('src/renderer/src/sync/BoardDoc.ts')
    expect(board).toContain('new IndexeddbPersistence(storageName(options.boardId), doc)')
    // Aucun appelant ne coupe la persistance : un participant garde donc toujours sa copie.
    for (const file of ['src/renderer/src/App.tsx', 'src/renderer/src/sync/boardOps.ts', 'src/renderer/src/store/board.ts']) {
      let text = ''
      try {
        text = source(file)
      } catch {
        continue
      }
      expect(text, file).not.toMatch(/persist:\s*false/)
    }
  })
})
