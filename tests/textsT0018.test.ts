/**
 * T-0018 (L10) — textes du journal des recherches (`i18n/parts/journal.ts`).
 *
 * Les clés neuves sont dans le lot « journal » (jamais dans fr.ts, en.ts, pl.ts : voir
 * tests/i18nParts.test.ts). Ce fichier vérifie, pour la liste du brief T-0018 §3 « Clés
 * i18n » : chaque clé existe dans les trois langues et dans les dictionnaires complets, avec
 * les paramètres `{…}` qu'attend le code ; `t()` et `tn()` les servent (pluriels `.one`,
 * `.few`, `.many`, règles CLDR du polonais) ; la typographie (apostrophe ’, guillemets de
 * chaque langue, aucun échappement `\u` resté en clair) ; et le fond des phrases qui
 * engagent : « non probant », la phrase d'information (six points), le toast qui nomme le
 * bouton, aucun paramètre qui pourrait porter la valeur cherchée.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, t, tn, type MessageKey } from '@/i18n'
import { en } from '@/i18n/en'
import { fr } from '@/i18n/fr'
import { pl } from '@/i18n/pl'
import { en as partEn, fr as partFr, pl as partPl } from '@/i18n/parts/journal'
import { LOOKUP_LOG_MAX_CHARS, LOOKUP_LOG_MAX_ENTRIES } from '@/lib/lookupLog'

type Lang = 'fr' | 'en' | 'pl'
const LANGS: Lang[] = ['fr', 'en', 'pl']
const DICTS: Record<Lang, Record<string, string>> = { fr, en, pl }
const PART: Record<Lang, Record<string, string>> = { fr: partFr, en: partEn, pl: partPl }
/** Paramètres `{nom}` d'un texte, triés. */
const params = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort()

const COUNT = ['{count}']
const plural = (base: string): Record<string, string[]> => ({
  [`${base}.one`]: COUNT,
  [`${base}.few`]: COUNT,
  [`${base}.many`]: COUNT
})
const columns = (base: string, names: string[]): Record<string, string[]> =>
  Object.fromEntries(names.map((name) => [`${base}.${name}`, []]))

/** Clés du contrat (brief T-0018 §3), avec les paramètres attendus par les lots B, C et E. */
const KEYS: Record<string, string[]> = {
  // Barre du haut et lien de l'indicateur.
  'journal.toolbar': [],
  'journal.runsLink': [],
  // Panneau.
  'journal.title': [],
  'journal.subtitle': [],
  ...plural('journal.count'),
  'journal.shown': ['{shown}', '{total}'],
  'journal.notice.body': [],
  'journal.notice.ok': [],
  'journal.search': [],
  'journal.filter.all': [],
  // Puce « tous les états » : clé à part, le polonais n'y dit pas « Wszyscy » (des personnes).
  'journal.filter.allStates': [],
  'journal.filter.operator': [],
  ...columns('journal.state', ['ok', 'empty', 'degraded', 'blocked', 'error', 'cancelled']),
  ...columns('journal.col', ['date', 'operator', 'target', 'tools', 'result', 'duration']),
  ...plural('journal.tools'),
  ...plural('journal.found'),
  ...plural('journal.added'),
  'journal.fromFile': [],
  'journal.imported': [],
  'journal.runError': [],
  'journal.locate': [],
  'journal.conflict': [],
  'journal.empty': [],
  'journal.noMatch': [],
  'journal.clockNote': [],
  'journal.purgedRow': ['{by}', '{date}'],
  'journal.full': [],
  'journal.omitted': COUNT,
  // Bouton « Afficher la suite » sous la liste (LOOKUP_LOG_PAGE_SIZE lignes à la fois).
  'journal.showMore': COUNT,
  // Toast de la première recherche inscrite.
  'journal.notice.toast': [],
  // Pied du panneau.
  'journal.exportCsv': COUNT,
  'journal.exportMd': COUNT,
  'journal.export.csvDone': [],
  'journal.export.mdDone': [],
  'journal.purge': [],
  'journal.purgeConfirm.title': [],
  'journal.purgeConfirm.body': [],
  'journal.purgeConfirm.confirm': [],
  'journal.purgeDone': COUNT,
  // Export CSV (une clé par colonne) et Markdown du journal.
  ...columns('journal.csv', [
    'date',
    'operator',
    'kind',
    'target',
    'fromFile',
    'tool',
    'version',
    'state',
    'reason',
    'found',
    'added',
    'duration',
    'runError',
    'imported',
    'conflict',
    'id'
  ]),
  'journal.md.title': [],
  'journal.md.warning': [],
  'journal.md.generated': ['{date}'],
  // Case du `.trace`.
  'journal.trace.title': [],
  'journal.trace.include': COUNT,
  'journal.trace.warning': [],
  'journal.trace.export': [],
  // C16 : export de la liste de résultats.
  'journal.results.exportCsv': [],
  'journal.results.exportMd': [],
  'journal.results.csvDone': [],
  'journal.results.mdDone': [],
  ...columns('journal.results.csv', ['site', 'title', 'url', 'state', 'verification', 'displayName', 'bio', 'eventDate', 'details']),
  'journal.results.md.title': [],
  'journal.results.md.generated': ['{date}']
}

/** Clés existantes reprises telles quelles par les lots (brief §3). */
const REUSED = ['common.cancel', 'common.close', 'export.failed', 'export.error']

afterEach(() => setLocale('fr'))

describe('T-0018 — clés du journal', () => {
  it('1. chaque clé du contrat existe, non vide, dans le lot « journal » et dans les trois dictionnaires', () => {
    for (const lang of LANGS) {
      for (const key of Object.keys(KEYS)) {
        expect(PART[lang][key], `parts/journal.ts ${lang} ${key}`).toMatch(/\S/)
        expect(DICTS[lang][key], `${lang} ${key}`).toBe(PART[lang][key])
      }
    }
  })

  it('2. paramètres {…} : ceux qu’attend le code, les mêmes dans les trois langues (toutes les clés du lot)', () => {
    for (const lang of LANGS) {
      for (const [key, expected] of Object.entries(KEYS)) {
        expect(params(DICTS[lang][key]), `${lang} ${key}`).toEqual([...expected].sort())
      }
      for (const key of Object.keys(partFr)) {
        expect(params(PART[lang][key]), `${lang} ${key}`).toEqual(params(partFr[key as keyof typeof partFr]))
      }
    }
  })

  it('3. t() sert chaque clé dans la langue courante et remplit ses paramètres', () => {
    for (const lang of LANGS) {
      setLocale(lang)
      for (const [key, names] of Object.entries(KEYS)) {
        expect(t(key as MessageKey), `${lang} ${key}`).toBe(DICTS[lang][key])
        const values = Object.fromEntries(names.map((name, index) => [name.slice(1, -1), `«${index}»`]))
        const filled = t(key as MessageKey, values)
        expect(filled, `${lang} ${key}`).not.toMatch(/\{\w+\}/)
        names.forEach((_, index) => expect(filled, `${lang} ${key}`).toContain(`«${index}»`))
      }
    }
  })

  it('4. pluriels : tn() choisit la bonne forme (français, anglais, polonais)', () => {
    setLocale('fr')
    expect(tn('journal.count', 0)).toBe('0 recherche')
    expect(tn('journal.count', 1)).toBe('1 recherche')
    expect(tn('journal.count', 3)).toBe('3 recherches')
    expect(tn('journal.added', 2)).toBe('2 fiches ajoutées')
    setLocale('en')
    expect(tn('journal.count', 1)).toBe('1 search')
    expect(tn('journal.count', 0)).toBe('0 searches')
    expect(tn('journal.tools', 2)).toBe('2 tools')
    setLocale('pl')
    expect(tn('journal.count', 1)).toBe('1 wyszukiwanie')
    expect(tn('journal.count', 3)).toBe('3 wyszukiwania')
    expect(tn('journal.count', 5)).toBe('5 wyszukiwań')
    expect(tn('journal.count', 22)).toBe('22 wyszukiwania')
    expect(tn('journal.found', 12)).toBe('12 wyników')
    expect(tn('journal.added', 4)).toBe('4 dodane karty')
  })

  it('5. typographie : apostrophe ’, aucun échappement \\u resté en clair, aucun guillemet droit', () => {
    for (const lang of LANGS) {
      for (const [key, text] of Object.entries(PART[lang])) {
        expect(text, `${lang} ${key}`).not.toMatch(/\\u[0-9a-fA-F]{4}/)
        expect(text, `${lang} ${key}`).not.toContain('"')
        if (lang !== 'en') expect(text, `${lang} ${key}`).not.toContain("'")
      }
    }
    expect(fr['journal.notice.ok']).toBe('J’ai compris')
    // Guillemets : « » (fr), “ ” (en), „ ” (pl).
    expect(fr['journal.notice.toast']).toContain('« Journal des recherches »')
    expect(en['journal.notice.toast']).toContain('“Search log”')
    expect(pl['journal.notice.toast']).toContain('„Dziennik wyszukiwań”')
  })

  it('6. les clés reprises telles quelles existent dans les trois langues', () => {
    for (const lang of LANGS) {
      for (const key of REUSED) expect(DICTS[lang][key], `${lang} ${key}`).toMatch(/\S/)
      for (const status of ['confirmed', 'doubtful', 'unchecked']) {
        expect(DICTS[lang][`modules.results.status.${status}`], `${lang} ${status}`).toMatch(/\S/)
      }
    }
  })
})

describe('T-0018 — le fond des phrases', () => {
  it('7. « journal de travail, indicatif, non probant » : sous-titre du panneau et en-tête du Markdown', () => {
    expect(fr['journal.subtitle']).toBe('Journal de travail, indicatif, non probant')
    expect(en['journal.subtitle']).toContain('not evidence')
    expect(pl['journal.subtitle']).toContain('bez mocy dowodowej')
    for (const lang of LANGS) {
      expect(DICTS[lang]['journal.md.warning'], lang).toBe(`${DICTS[lang]['journal.subtitle']}.`)
    }
  })

  it('8. la phrase d’information dit les six points, dans les trois langues', () => {
    const points: Record<Lang, string[]> = {
      // données personnelles ; copiées chez tous, visiteurs compris ; supprimer une fiche
      // n'efface pas ; exclu du .trace par défaut ; l'admin purge ; heures de chaque poste.
      fr: ['données personnelles', 'visiteurs compris', 'Supprimer une fiche n’efface pas', 'exclu de l’export .trace par défaut', 'administrateur peut le purger', 'heures sont celles du poste de chaque membre'],
      en: ['personal data', 'visitors included', 'Deleting a card does not remove', 'left out of the .trace export by default', 'administrator can purge', 'Times come from each member’s computer'],
      pl: ['dane osobowe', 'także do gości', 'Usunięcie karty nie usuwa', 'pomijany w eksporcie .trace', 'administrator może go wyczyścić', 'Godziny pochodzą z komputera każdego członka']
    }
    for (const lang of LANGS) {
      for (const point of points[lang]) expect(DICTS[lang]['journal.notice.body'], `${lang} ${point}`).toContain(point)
    }
  })

  it('9. le toast de la première recherche inscrite nomme le bouton de la barre du haut', () => {
    for (const lang of LANGS) {
      expect(DICTS[lang]['journal.notice.toast'], lang).toContain(DICTS[lang]['journal.toolbar'])
    }
  })

  it('10. ni la phrase d’information, ni le toast, ni le plafond n’ont de paramètre (jamais la valeur cherchée)', () => {
    for (const lang of LANGS) {
      for (const key of ['journal.notice.body', 'journal.notice.toast', 'journal.full', 'journal.trace.warning']) {
        expect(DICTS[lang][key], `${lang} ${key}`).not.toMatch(/[{}]/)
      }
    }
  })

  it('11. le message de plafond donne les vrais chiffres (5 000 recherches, 4 Mio)', () => {
    expect(LOOKUP_LOG_MAX_ENTRIES).toBe(5000)
    expect(LOOKUP_LOG_MAX_CHARS).toBe(4 * 1024 * 1024)
    for (const lang of LANGS) {
      expect(DICTS[lang]['journal.full'].replace(/\D/g, ''), lang).toBe('50004')
    }
  })

  it('12. la confirmation de purge dit que purger n’efface ni le disque à coup sûr, ni les copies', () => {
    expect(fr['journal.purgeConfirm.body']).toContain('n’efface pas le disque à coup sûr')
    expect(en['journal.purgeConfirm.body']).toContain('does not reliably erase the disk')
    expect(pl['journal.purgeConfirm.body']).toContain('nie gwarantuje usunięcia danych z dysku')
    for (const lang of LANGS) expect(DICTS[lang]['journal.purgeConfirm.body'], lang).toContain('.trace')
  })

  it('13. la confirmation de purge ne promet pas plus que le code : chaque membre dès sa connexion (tout de suite s’il est connecté), sinon il garde sa copie', () => {
    // purgeLookupLog est une transaction Yjs : elle n'atteint un poste qu'à sa synchronisation,
    // en direct pour les membres connectés.
    expect(fr['journal.purgeConfirm.body']).toContain(
      'chez chaque membre dès sa connexion au tableau (tout de suite pour ceux qui y sont connectés)'
    )
    expect(fr['journal.purgeConfirm.body']).toContain('garde sa copie')
    expect(en['journal.purgeConfirm.body']).toContain(
      'for each member as soon as they connect to the board (right away for those already connected)'
    )
    expect(en['journal.purgeConfirm.body']).toContain('keeps their copy')
    expect(pl['journal.purgeConfirm.body']).toContain(
      'u każdego członka, gdy tylko połączy się z tablicą (od razu u tych, którzy są już połączeni)'
    )
    expect(pl['journal.purgeConfirm.body']).toContain('zachowa swoją kopię')
    for (const lang of LANGS) {
      expect(DICTS[lang]['journal.purgeConfirm.body'], lang).not.toMatch(/prochaine connexion|next time they connect|następnym połączeniu/)
    }
    for (const lang of LANGS) {
      expect(DICTS[lang]['journal.purgeConfirm.body'], lang).not.toMatch(/tous les membres|all members|wszystkich członków/)
    }
  })

  it('14. puce « tous les états » : « Wszystkie » en polonais, « Wszyscy » reste au choix de l’opérateur', () => {
    expect(pl['journal.filter.allStates']).toBe('Wszystkie')
    expect(pl['journal.filter.all']).toBe('Wszyscy')
    expect(fr['journal.filter.allStates']).toBe('Tous')
    expect(en['journal.filter.allStates']).toBe('All')
  })
})
