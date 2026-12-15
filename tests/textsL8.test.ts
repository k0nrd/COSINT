/**
 * T-0009 (lot L8) — textes du renderer.
 *
 *  - Tutoriel : l'étape « Où passent vos données » ne promet plus que rien ne sort des postes
 *    (défaut bloquant B6) ; elle dit que le serveur de signalisation voit l'adresse IP (pas les
 *    tableaux) et nomme l'exception (sites tiers, adresse IP). L'étape « Modules » cite le chemin
 *    du menu natif et les deux badges de résultat avec les mots exacts de l'interface. Une étape
 *    « Une recherche sort du poste » suit (IP, VPN qui couvre tout l'ordinateur, mode « 100 % local »).
 *  - Blocages : les 6 raisons du moteur sont traduites ; un quota (`rate_limit`), bloqué ou
 *    « degraded », est expliqué, et nomme le quota GitHub pour un module `github_…`. Un quota
 *    « degraded » qui a gardé des résultats dit « résultat partiel », raison donnée.
 *  - Avertissement IP/VPN : phrase sur le User-Agent, version 2 du texte.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding, ModuleOutcome } from '@shared/cosintModules'
import { isOpsecNoticeHidden, OPSEC_NOTICE_VERSION } from '@shared/opsecNotice'
import { BLOCKED_REASON_KEYS, blockedReasonLabel, describeOutcomes } from '@/components/modules/moduleUi'
import { TUTORIAL_STEPS } from '@/lib/tutorialSteps'
import { tutorialTextParams } from '@/lib/tutorialParams'
import { REPO_URL } from '@/lib/project'
import { LOCALES, setLocale, t, type MessageKey } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

const DICTS: Record<'fr' | 'en' | 'pl', Record<string, string>> = { fr, en, pl }
const ROOT = resolve(__dirname, '..')
/** Fins de ligne normalisées : le dépôt peut être extrait en CRLF sous Windows. */
const lf = (text: string): string => text.replace(/\r\n/g, '\n')
const source = (path: string): string => lf(readFileSync(resolve(ROOT, path), 'utf8'))

/** Les trois textes d'étape écrits par T-0009. */
const NEW_STEP_TEXTS = ['tutorial.privacy.text3', 'tutorial.modules.text2', 'tutorial.lookupPrivacy.text'] as const

afterEach(() => setLocale('fr'))

const stepById = (id: string): (typeof TUTORIAL_STEPS)[number] | undefined =>
  TUTORIAL_STEPS.find((candidate) => candidate.id === id)

describe('tutoriel — vie privée et modules (B6)', () => {
  it('1. étape « privacy » : nouveau texte, qui nomme les sites tiers et l’adresse IP', () => {
    const step = stepById('privacy')
    expect(step?.textKey).toBe('tutorial.privacy.text3')
    expect(step?.anchor).toBe('connection')
    const thirdParty = { fr: 'tiers', en: 'third', pl: 'zewnętrzn' } as const
    // Le serveur de signalisation, nommé comme ailleurs dans chaque dictionnaire.
    const server = { fr: 'serveur de signalisation', en: 'signalling server', pl: 'serwer sygnalizacyjny' } as const
    const notBoards = { fr: 'pas vos tableaux', en: 'not board content', pl: 'nie treść tablic' } as const
    // T-0040 : le serveur voit des noms de salle dérivés du code, qu'on peut en théorie retrouver
    // (SECURITY.md, « Force du code de partage ») ; le texte ne dit plus qu'il ne voit pas le code.
    const fromCode = { fr: 'dérivés du code de partage', en: 'derived from the share code', pl: 'wyprowadzone z kodu udostępniania' } as const
    const inTheory = { fr: 'en théorie', en: 'in theory', pl: 'w teorii' } as const
    const oldClaim = { fr: /ni code de partage/i, en: /nor your share code/i, pl: /ani kodu udostępniania/i } as const
    /** Phrase de `text` qui commence à `word` (jusqu'au point suivant). */
    const sentenceFrom = (text: string, word: string): string => {
      const rest = text.slice(text.indexOf(word))
      return rest.slice(0, rest.indexOf('.'))
    }
    for (const locale of LOCALES) {
      const dict = DICTS[locale]
      const text = dict['tutorial.privacy.text3']
      expect(text, locale).toContain(thirdParty[locale])
      expect(text, locale).toContain('IP')
      // Le serveur voit l'adresse IP (mode standard comme 100 % local), pas les tableaux.
      expect(text, locale).toContain(server[locale])
      const serverSentence = sentenceFrom(text, server[locale])
      expect(serverSentence, locale).toContain('IP')
      expect(serverSentence, locale).toContain(notBoards[locale])
      expect(serverSentence, locale).toContain(fromCode[locale])
      expect(serverSentence, locale).toContain(inTheory[locale])
      expect(text, locale).not.toMatch(oldClaim[locale])
      // Terme EXISTANT : le même nom est déjà employé par un autre texte du dictionnaire.
      expect(
        Object.entries(dict).some(([key, value]) => key !== 'tutorial.privacy.text3' && value.includes(server[locale])),
        `${locale} : « ${server[locale]} » ailleurs dans le dictionnaire`
      ).toBe(true)
      // La recherche en ligne part de l'adresse IP de l'utilisateur, vers les sites tiers.
      expect(sentenceFrom(text, thirdParty[locale]), locale).toContain('IP')
    }
    // L'ancienne promesse générale a disparu du texte affiché.
    expect(fr['tutorial.privacy.text3']).not.toMatch(/nulle part ailleurs/i)
    expect(en['tutorial.privacy.text3']).not.toMatch(/nowhere but/i)
    expect(pl['tutorial.privacy.text3']).not.toMatch(/nigdzie poza/i)
    // Aucune étape n'affiche plus l'ancien texte.
    expect(TUTORIAL_STEPS.some((candidate) => (candidate.textKey as string) === 'tutorial.privacy.text')).toBe(false)
  })

  it('2. étape « lookup-privacy » : juste après « modules », ancre « modules », IP, VPN et le mode local', () => {
    const ids = TUTORIAL_STEPS.map((candidate) => candidate.id)
    const index = ids.indexOf('modules')
    expect(index).toBeGreaterThanOrEqual(0)
    expect(ids[index + 1]).toBe('lookup-privacy')
    const step = TUTORIAL_STEPS[index + 1]
    expect(step.anchor).toBe('modules')
    expect(step.scope).toBe('board')
    expect(step.titleKey).toBe('tutorial.lookupPrivacy.title')
    expect(step.textKey).toBe('tutorial.lookupPrivacy.text')
    // Les modules ignorent tout proxy (cosint/core/http.py, trust_env=False) et les photos
    // passent par Node sans proxy : seul un VPN qui couvre tout l'ordinateur protège. Mots
    // repris de l'avertissement (modules.opsec.body3) de la même langue.
    const wholeComputer = {
      fr: 'un VPN qui couvre tout l’ordinateur',
      en: 'a VPN that covers the whole computer',
      pl: 'VPN obejmujący cały komputer'
    } as const
    for (const locale of LOCALES) {
      const dict = DICTS[locale]
      const text = dict['tutorial.lookupPrivacy.text']
      expect(text, locale).toContain('VPN')
      expect(text, locale).toContain('IP')
      expect(text, locale).toContain(wholeComputer[locale])
      expect(dict['modules.opsec.body3'], locale).toContain(wholeComputer[locale])
      // Le mode est nommé comme dans les Paramètres (libellé avant la parenthèse).
      const modeName = dict['settings.modeLocal'].split(' (')[0]
      expect(text, `${locale} : « ${modeName} »`).toContain(modeName)
      expect(dict['tutorial.lookupPrivacy.title'].trim(), locale).not.toBe('')
    }
  })

  it('3. étape « modules » : chemin du menu natif et les deux badges, mots exacts de l’interface', () => {
    const step = stepById('modules')
    expect(step?.textKey).toBe('tutorial.modules.text2')
    expect(step?.anchor).toBe('modules')
    // Espaces ordinaires, flèche U+2192, points de suspension en un caractère (U+2026).
    const menuPath = { fr: 'Outils → Market…', en: 'Tools → Market…', pl: 'Narzędzia → Market…' } as const
    for (const locale of LOCALES) {
      const dict = DICTS[locale]
      const text = dict['tutorial.modules.text2']
      expect(text, locale).toContain(menuPath[locale])
      expect(text, locale).toContain(dict['modules.results.state.confirmed'])
      expect(text, locale).toContain(dict['modules.results.state.toCheck'])
      // Aucune version de Python : la plage acceptée appartient au moteur.
      expect(text, locale).not.toMatch(/\d\.\d/)
    }
  })

  it('4. aucune accolade dans aucun texte d’étape ; les 3 textes neufs tiennent en 320 caractères', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const params = tutorialTextParams({})
      for (const step of TUTORIAL_STEPS) {
        expect(t(step.textKey, params), `${locale} : ${step.id}`).not.toMatch(/[{}]/)
        expect(t(step.titleKey), `${locale} : ${step.id} (titre)`).not.toMatch(/[{}]/)
      }
      for (const key of NEW_STEP_TEXTS) {
        const text = t(key, params)
        expect(text.length, `${locale} : ${key} fait ${text.length} caractères`).toBeLessThanOrEqual(320)
        // Typographie des dictionnaires : ni apostrophe ni guillemet droits.
        expect(text, `${locale} : ${key}`).not.toMatch(/['"]/)
      }
    }
  })
})

/** Issue de module, sur le modèle de tests/modulesUi.test.ts. */
function outcome(fields: Pick<ModuleOutcome, 'slug' | 'status'> & Partial<ModuleOutcome>): ModuleOutcome {
  return { version: '1', durationS: 1, error: null, blockedReason: null, findings: [], ...fields }
}

function report(...outcomes: ModuleOutcome[]): LookupReport {
  return { target: { kind: 'username', value: 'x' }, runId: 'r', durationS: 1, totalFindings: 0, outcomes }
}

/** Un résultat obtenu avant le quota (le moteur le garde, cosint/core/engine.py). */
function finding(slug: string): ModuleFinding {
  return {
    site: 'example.org',
    url: 'https://example.org/x',
    field: 'record',
    value: 'v',
    confidence: 1,
    source: `${slug}@1`,
    fetchedAt: '2026-01-01T00:00:00Z'
  }
}

/** Noms affichés (sans « _ », pour que le test 5 ne voie que la raison). */
const NAMES: Record<string, string> = {
  some_mod: 'Module',
  github_profile: 'GitHub profile',
  github_social_accounts: 'GitHub social',
  dns_records: 'DNS',
  wayback_snapshots: 'Wayback'
}

/** Valeurs de `class BlockedReason` dans le source du moteur. */
function engineBlockedReasons(): string[] {
  const text = source('cosint/core/module_base.py')
  const start = text.indexOf('class BlockedReason(')
  expect(start, 'classe BlockedReason introuvable dans module_base.py').toBeGreaterThanOrEqual(0)
  const values: string[] = []
  for (const line of text.slice(start).split('\n').slice(1)) {
    if (line.trim() === '') continue
    // Fin du corps de la classe : première ligne non indentée.
    if (!/^\s/.test(line)) break
    const match = /^\s+[A-Z0-9_]+\s*=\s*["']([^"']+)["']/.exec(line)
    if (match) values.push(match[1])
  }
  return values
}

const RAW_FORMS = ['rate limit', 'wall 403', 'login required', 'robots disallow']

describe('messages de blocage (I11)', () => {
  it('5. les 6 raisons : message traduit dans chaque langue, jamais la forme brute', () => {
    const reasons = Object.keys(BLOCKED_REASON_KEYS) as Array<keyof typeof BLOCKED_REASON_KEYS>
    expect(reasons).toHaveLength(6)
    for (const locale of LOCALES) {
      setLocale(locale)
      const seen = new Set<string>()
      for (const reason of reasons) {
        const { problems } = describeOutcomes(
          report(outcome({ slug: 'some_mod', status: 'blocked', blockedReason: reason })),
          NAMES
        )
        expect(problems).toHaveLength(1)
        const label = t(BLOCKED_REASON_KEYS[reason])
        expect(label, `${locale} : ${reason}`).not.toContain('modules.')
        expect(problems[0]).toBe(t('modules.outcome.blocked', { name: 'Module', reason: label }))
        expect(problems[0], `${locale} : ${reason}`).not.toContain('_')
        for (const raw of RAW_FORMS) expect(problems[0].toLowerCase(), `${locale} : ${reason}`).not.toContain(raw)
        seen.add(label)
      }
      // Six textes distincts dans chaque langue.
      expect(seen.size, locale).toBe(6)
      // Le moteur renvoie aussi wall_403 sans statut 403 (marqueur de manifeste, repli de
      // username_sites) : le texte ne cite aucun code HTTP.
      expect(t('modules.blocked.wall_403'), locale).not.toContain('403')
    }
  })

  it('6. la table couvre exactement les raisons du moteur (class BlockedReason)', () => {
    const engine = engineBlockedReasons()
    expect(engine.length).toBeGreaterThanOrEqual(6)
    expect(Object.keys(BLOCKED_REASON_KEYS).sort()).toEqual([...engine].sort())
    // Chaque clé visée existe et n'est pas vide dans les trois langues.
    for (const key of Object.values(BLOCKED_REASON_KEYS)) {
      for (const locale of LOCALES) expect(DICTS[locale][key as MessageKey]?.trim(), `${locale} : ${key}`).toBeTruthy()
    }
  })

  it('7. quota GitHub « degraded » (TransientError rate_limit) sans résultat : le quota est nommé, pas « résultat partiel »', () => {
    // « Une heure » est une borne haute (limite secondaire : souvent une minute) : « d'ici ».
    const withinAnHour = { fr: 'd’ici une heure', en: 'within an hour', pl: 'w ciągu godziny' } as const
    for (const locale of LOCALES) {
      setLocale(locale)
      expect(t('modules.blocked.github_quota'), locale).toContain(withinAnHour[locale])
      for (const slug of ['github_profile', 'github_social_accounts']) {
        const result = describeOutcomes(
          report(outcome({ slug, status: 'degraded', error: 'rate_limit', blockedReason: null })),
          NAMES
        )
        expect(result.problems).toHaveLength(1)
        expect(result.problems[0], `${locale} : ${slug}`).toBe(
          t('modules.outcome.blocked', { name: NAMES[slug], reason: t('modules.blocked.github_quota') })
        )
        expect(result.problems[0]).toContain('GitHub')
        expect(result.problems[0]).not.toBe(t('modules.outcome.degraded', { name: NAMES[slug] }))
        // T-0037 : un quota atteint n'est plus compté « sans résultat » (on ne sait pas s'il y en
        // avait) : il est compté « bloqué », et « Aucun résultat » n'est plus affiché à côté.
        expect(result.empty).toBe(0)
        expect(result.blocked).toBe(1)
      }
      // La forme « blocked » du même quota, pour un module GitHub, nomme aussi GitHub.
      const blocked = describeOutcomes(
        report(outcome({ slug: 'github_profile', status: 'blocked', blockedReason: 'rate_limit' })),
        NAMES
      )
      expect(blocked.problems[0]).toContain(t('modules.blocked.github_quota'))
    }
  })

  it('8. quota d’un autre module (« degraded », rate_limit) sans résultat : message général « trop de requêtes »', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const { problems } = describeOutcomes(
        report(outcome({ slug: 'dns_records', status: 'degraded', error: 'rate_limit' })),
        NAMES
      )
      expect(problems).toHaveLength(1)
      expect(problems[0]).toBe(t('modules.outcome.blocked', { name: 'DNS', reason: t('modules.blocked.rate_limit') }))
      expect(problems[0]).not.toContain(t('modules.blocked.github_quota'))
    }
  })

  it('8 bis. quota « degraded » qui a gardé des résultats : « résultat partiel », raison donnée', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const dict = DICTS[locale]
      // La clé existe dans la langue, avec ses deux paramètres.
      expect(dict['modules.outcome.partialReason'], locale).toContain('{name}')
      expect(dict['modules.outcome.partialReason'], locale).toContain('{reason}')

      // Module quelconque : le texte « trop de requêtes » de la langue.
      const dns = describeOutcomes(
        report(outcome({ slug: 'dns_records', status: 'degraded', error: 'rate_limit', findings: [finding('dns_records')] })),
        NAMES
      )
      expect(dns.problems).toHaveLength(1)
      expect(dns.problems[0], locale).toBe(
        t('modules.outcome.partialReason', { name: 'DNS', reason: t('modules.blocked.rate_limit') })
      )
      expect(dns.problems[0], locale).toContain(dict['modules.blocked.rate_limit'])
      // Même forme que « résultat partiel » (modules.outcome.degraded) de la langue, raison en plus.
      expect(dns.problems[0].startsWith(t('modules.outcome.degraded', { name: 'DNS' })), locale).toBe(true)
      expect(dns.problems[0], locale).not.toBe(
        t('modules.outcome.blocked', { name: 'DNS', reason: t('modules.blocked.rate_limit') })
      )
      // Des résultats sont arrivés : rien n'est compté comme vide.
      expect(dns.empty).toBe(0)

      // Module GitHub : le quota GitHub.
      const github = describeOutcomes(
        report(
          outcome({
            slug: 'github_profile',
            status: 'degraded',
            error: 'rate_limit',
            blockedReason: null,
            findings: [finding('github_profile')]
          })
        ),
        NAMES
      )
      expect(github.problems).toEqual([
        t('modules.outcome.partialReason', { name: 'GitHub profile', reason: dict['modules.blocked.github_quota'] })
      ])
      expect(github.problems[0].startsWith(t('modules.outcome.degraded', { name: 'GitHub profile' })), locale).toBe(true)
      expect(github.empty).toBe(0)
    }
  })

  it('9. autre erreur « degraded » : message inchangé (résultat partiel)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const { problems } = describeOutcomes(
        report(
          outcome({ slug: 'wayback_snapshots', status: 'degraded', error: 'upstream 503 on https://web.archive.org/x' })
        ),
        NAMES
      )
      expect(problems).toEqual([t('modules.outcome.degraded', { name: 'Wayback' })])
    }
  })

  it('10. raison inconnue, vide, héritée du prototype ou trop longue : texte brut borné', () => {
    setLocale('fr')
    const weird = describeOutcomes(report(outcome({ slug: 'some_mod', status: 'blocked', blockedReason: 'weird_thing' })), NAMES)
    expect(weird.problems[0]).toBe(t('modules.outcome.blocked', { name: 'Module', reason: 'weird thing' }))

    for (const empty of ['', '   ', null]) {
      expect(blockedReasonLabel(empty, 'some_mod')).toBe(t('modules.blocked.unknown'))
    }
    const viaReport = describeOutcomes(report(outcome({ slug: 'some_mod', status: 'blocked', blockedReason: '' })), NAMES)
    expect(viaReport.problems[0]).toContain(t('modules.blocked.unknown'))

    // Jamais une valeur du prototype (ni fonction, ni « [object … »).
    expect(blockedReasonLabel('constructor', 'some_mod')).toBe('constructor')
    expect(blockedReasonLabel('__proto__', 'some_mod')).toBe('proto')
    for (const name of ['toString', 'hasOwnProperty', 'valueOf']) {
      expect(blockedReasonLabel(name, 'some_mod')).toBe(name)
    }
    for (const name of ['constructor', '__proto__', 'toString']) {
      const { problems } = describeOutcomes(report(outcome({ slug: 'some_mod', status: 'blocked', blockedReason: name })), NAMES)
      expect(problems[0]).not.toContain('function')
      expect(problems[0]).not.toContain('[object')
    }

    // 500 caractères : coupé à 60.
    const long = blockedReasonLabel('x'.repeat(500), 'some_mod')
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long.length).toBeGreaterThan(0)
    // Coupe par points de code : jamais une moitié de paire de substitution.
    const emoji = blockedReasonLabel('😀'.repeat(100), 'some_mod')
    expect(Array.from(emoji)).toHaveLength(60)
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})

describe('avertissement IP/VPN — User-Agent (I12)', () => {
  it('11. version 2 du texte : le rappel revient chez ceux qui avaient masqué la version 1', () => {
    expect(OPSEC_NOTICE_VERSION).toBe(2)
    expect(isOpsecNoticeHidden(1)).toBe(false)
    expect(isOpsecNoticeHidden(2)).toBe(true)
  })

  it('12. modules.opsec.userAgent nomme « User-Agent » et « cosint », sans parler des add-ons', () => {
    for (const locale of LOCALES) {
      const text = DICTS[locale]['modules.opsec.userAgent']
      expect(text, locale).toContain('User-Agent')
      expect(text, locale).toContain('cosint')
      expect(text, locale).toContain('VPN')
      // Un add-on envoie le User-Agent de son propre outil : la phrase ne le couvre pas.
      expect(text.toLowerCase(), locale).not.toMatch(/add-on|dodat/)
    }
    // La phrase est vraie : le moteur et le téléchargement des photos s'annoncent bien
    // « cosint » / « COSINT », avec l'adresse du projet.
    const engine = source('cosint/core/__init__.py')
    expect(engine).toMatch(/USER_AGENT = f"cosint\/\{__version__\} \(\+https:\/\/github\.com\/k0nrd\/COSINT\)"/)
    const photos = source('src/main/profilePhotos.ts')
    expect(photos).toContain(`COSINT/\${version} (profile photos; +${REPO_URL})`)
  })
})
