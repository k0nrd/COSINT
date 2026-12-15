/**
 * T-0039 — défauts des essais réels (T-0021, notes E1) corrigés avant la sortie 2.0 :
 *  - D-E1-1 : Market, « Modules 0 » affiché pendant la première lecture des modules ;
 *  - D-E1-2 : journal, « lignes trouvées par les outils » (le toast de fin compte autre chose) ;
 *  - D-E1-7 : « résultat partiel » d'un add-on (Holehe) avec le nombre de sites limités ;
 *  - D-E1-8 : journal, type de la FICHE (IP, entreprise) et non le genre du module (domaine, méta) ;
 *  - D-E1-9 : pluriel de la synthèse de `domain_footprint` (test Python dans le module ; ici, l'index).
 * Textes : lot `i18n/parts/essais.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Stockage local en mémoire AVANT l'import des magasins (voir tests/lookupLog.test.ts).
vi.hoisted(() => {
  const g = globalThis as { window?: { localStorage?: unknown } }
  if (typeof g.window?.localStorage === 'object') return
  const data = new Map<string, string>()
  g.window = g.window ?? {}
  g.window.localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    }
  }
})

import type { LookupReport, ModuleFinding, ModuleKind, ModuleOutcome, OutcomeStatus } from '@shared/cosintModules'
import { setLocale, t, tn } from '@/i18n'
import { en as partEn, fr as partFr, pl as partPl } from '@/i18n/parts/essais'
import { MarketChips } from '@/components/modules/market/MarketChips'
import { MarketToolbar } from '@/components/modules/market/MarketToolbar'
import {
  marketCountLabel,
  marketCounts,
  marketModulesPending,
  type MarketCounts
} from '@/components/modules/market/marketUi'
import { describeOutcomes, limitedSitesOf } from '@/components/modules/moduleUi'
import {
  buildLookupLogEntry,
  logEntityType,
  sanitizeLookupLogEntry,
  type LookupRunInput,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { buildLookupLogMarkdown, logTypeLabel, lookupLogToRows } from '@/lib/lookupLogExport'

afterEach(() => setLocale('fr'))

const read = (path: string): string => readFileSync(resolve(__dirname, '..', path), 'utf8')

// ─────────────────────────────────────────────────────────────────────
// D-E1-1 — Market : pas de faux « Modules 0 » pendant la première lecture
// ─────────────────────────────────────────────────────────────────────

describe('D-E1-1 — Market : modules en cours de première lecture', () => {
  it('en attente seulement : lecture en cours, aucun module reçu, aucune erreur', () => {
    expect(marketModulesPending({ loading: true, modulesCount: 0, loadError: null })).toBe(true)
    // Lecture finie : zéro module est alors un vrai zéro.
    expect(marketModulesPending({ loading: false, modulesCount: 0, loadError: null })).toBe(false)
    // Relecture (après une installation) : les modules déjà lus restent affichés.
    expect(marketModulesPending({ loading: true, modulesCount: 28, loadError: null })).toBe(false)
    // Lecture en échec : le bandeau d'erreur parle déjà, pas de « chargement ».
    expect(marketModulesPending({ loading: true, modulesCount: 0, loadError: 'io' })).toBe(false)
  })

  it('compteur : « … » pendant l’attente, le nombre sinon (0 compris)', () => {
    expect(marketCountLabel(8, true)).toBe('…')
    expect(marketCountLabel(0, true)).toBe('…')
    expect(marketCountLabel(28, false)).toBe('28')
    expect(marketCountLabel(0, false)).toBe('0')
  })

  const counts: MarketCounts = marketCounts([], { segment: 'all', kindFilter: null, stateFilter: null })
  const segmentCounts = (html: string): string[] =>
    [...html.matchAll(/data-segment="(\w+)"[^>]*>[^<]*<span class="bd-market__chipcount">([^<]*)<\/span>/g)].map(
      (m) => `${m[1]}=${m[2]}`
    )

  it('segments : « Tout » et « Modules » en « … », « Add-ons » garde son nombre (déjà lu)', () => {
    setLocale('fr')
    const props = { counts, loading: true, searchRef: { current: null }, onRefresh: () => undefined, onOpenFolder: () => undefined }
    const waiting = renderToStaticMarkup(createElement(MarketToolbar, { ...props, pending: true }))
    expect(segmentCounts(waiting)).toEqual(['all=…', 'addon=0', 'module=…'])
    const done = renderToStaticMarkup(createElement(MarketToolbar, { ...props, pending: false }))
    expect(segmentCounts(done)).toEqual(['all=0', 'addon=0', 'module=0'])
    // Sans la propriété (appelants existants) : comportement d'avant.
    const legacy = renderToStaticMarkup(createElement(MarketToolbar, props))
    expect(segmentCounts(legacy)).toEqual(['all=0', 'addon=0', 'module=0'])
  })

  it('pastilles : « … » et jamais grisées pendant l’attente (leurs nombres sont partiels)', () => {
    setLocale('fr')
    const waiting = renderToStaticMarkup(createElement(MarketChips, { counts, filtersActive: false, pending: true }))
    expect(waiting).not.toContain('disabled')
    expect(waiting).toContain('<span class="bd-market__chipcount">…</span>')
    expect(waiting).not.toContain('<span class="bd-market__chipcount">0</span>')
    // Lecture finie, rien dans le catalogue : les pastilles à 0 sont grisées comme avant.
    const done = renderToStaticMarkup(createElement(MarketChips, { counts, filtersActive: false, pending: false }))
    expect(done).toContain('disabled')
    expect(done).toContain('<span class="bd-market__chipcount">0</span>')
  })

  it('la fenêtre pose la ligne d’état « Chargement des modules… » avec le texte existant', () => {
    const dialog = read('src/renderer/src/components/modules/market/MarketDialog.tsx')
    expect(dialog).toMatch(/marketModulesPending\(\{ loading, modulesCount: modules\.length, loadError \}\)/)
    expect(dialog).toMatch(/modulesPending && screen\.view !== 'loading' && segment !== 'addon'/)
    expect(dialog).toContain("t('modules.loading')")
    expect(dialog).toMatch(/role="status"/)
    expect(t('modules.loading')).toBe('Chargement des modules…')
  })
})

// ─────────────────────────────────────────────────────────────────────
// D-E1-8 — journal : type de la fiche
// ─────────────────────────────────────────────────────────────────────

const finding = (field: string): ModuleFinding => ({
  site: 'Site',
  url: 'https://example.test/x',
  field,
  value: 'x',
  confidence: 0.9,
  source: 'ip_network_report@1.0.1',
  fetchedAt: '2026-12-10T12:00:00Z'
})
const outcome = (slug: string, status: OutcomeStatus, findings: ModuleFinding[] = []): ModuleOutcome => ({
  slug,
  version: '1.0.1',
  status,
  durationS: 1,
  error: null,
  blockedReason: null,
  findings
})
const report = (kind: ModuleKind, value: string, outcomes: ModuleOutcome[]): LookupReport => ({
  target: { kind, value },
  runId: 'run-1',
  durationS: 3,
  totalFindings: outcomes.reduce((sum, item) => sum + item.findings.length, 0),
  outcomes
})
function runInput(kind: ModuleKind, target: string, overrides: Partial<LookupRunInput> = {}): LookupRunInput {
  return {
    id: 'run-1',
    by: 'Bob',
    kind,
    target,
    fromFile: false,
    type: 'module',
    slugs: ['ip_network_report'],
    versions: { ip_network_report: '1.0.1' },
    startedAt: 1000,
    now: 4500,
    cancelled: false,
    added: 2,
    event: { type: 'done', report: report(kind, target, [outcome('ip_network_report', 'ok', [finding('asn')])]) },
    ...overrides
  }
}

describe('D-E1-8 — journal : type de la fiche, pas le genre du module', () => {
  it('logEntityType : un type du registre dont le genre est celui de l’entrée, sinon rien', () => {
    expect(logEntityType('ip', 'domain')).toBe('ip')
    expect(logEntityType('company', 'meta')).toBe('company')
    expect(logEntityType('person', 'meta')).toBe('person')
    expect(logEntityType('username', 'username')).toBe('username')
    expect(logEntityType('email_address', 'email')).toBe('email_address')
    // Contredit le genre : jamais gardé.
    expect(logEntityType('ip', 'username')).toBe('')
    expect(logEntityType('company', 'domain')).toBe('')
    // Hors registre : types ouverts par l'utilisateur, anciens types, texte libre.
    expect(logEntityType('custom:mon-type', 'meta')).toBe('')
    expect(logEntityType('domain', 'domain')).toBe('')
    expect(logEntityType('__proto__', 'meta')).toBe('')
    expect(logEntityType('constructor', 'meta')).toBe('')
    expect(logEntityType('x'.repeat(41), 'meta')).toBe('')
    expect(logEntityType('', 'meta')).toBe('')
    expect(logEntityType(42, 'meta')).toBe('')
    expect(logEntityType(undefined, 'meta')).toBe('')
  })

  it('une recherche sur une IP ou une entreprise garde le type de la fiche', () => {
    const ip = buildLookupLogEntry(runInput('domain', '8.8.8.8', { entityType: 'ip' }))!
    expect(ip.kind).toBe('domain')
    expect(ip.entityType).toBe('ip')
    const company = buildLookupLogEntry(runInput('meta', 'Equinor', { entityType: 'company' }))!
    expect(company.kind).toBe('meta')
    expect(company.entityType).toBe('company')
    // Les clés restent dans un ordre fixe : le type suit le genre.
    const keys = Object.keys(ip)
    expect(keys.slice(keys.indexOf('kind'), keys.indexOf('kind') + 3)).toEqual(['kind', 'entityType', 'target'])
  })

  it('sans type de fiche (fichier analysé, entrée d’avant) : aucune clé, rien ne change', () => {
    const built = buildLookupLogEntry(runInput('image', 'photo.png', { fromFile: true }))!
    expect(Object.hasOwn(built, 'entityType')).toBe(false)
    // Type qui contredit le genre : écarté à la construction.
    const forged = buildLookupLogEntry(runInput('domain', '8.8.8.8', { entityType: 'company' }))!
    expect(Object.hasOwn(forged, 'entityType')).toBe(false)
  })

  it('une entrée reçue d’un autre poste est relue : type forgé écarté, type valide gardé', () => {
    const base = { ...buildLookupLogEntry(runInput('domain', '8.8.8.8', { entityType: 'ip' }))!, epoch: 0 }
    expect(sanitizeLookupLogEntry(base)?.entityType).toBe('ip')
    expect(Object.hasOwn(sanitizeLookupLogEntry({ ...base, entityType: 'company' })!, 'entityType')).toBe(false)
    expect(Object.hasOwn(sanitizeLookupLogEntry({ ...base, entityType: '<img src=x>' })!, 'entityType')).toBe(false)
    expect(Object.hasOwn(sanitizeLookupLogEntry({ ...base, entityType: { a: 1 } })!, 'entityType')).toBe(false)
  })

  const FR_LABELS: Array<[ModuleKind, string | undefined, string]> = [
    ['domain', 'ip', 'IP'],
    ['meta', 'company', 'Entreprise'],
    ['meta', 'person', 'Personne'],
    ['username', 'username', 'Nom d’utilisateur'],
    ['email', 'email_address', 'Adresse email'],
    // Sans type de fiche : le genre du module, comme avant.
    ['domain', undefined, 'Domaine'],
    ['meta', undefined, 'Métadonnées']
  ]
  it.each(FR_LABELS)('libellé : %s + %s → « %s »', (kind, entityType, label) => {
    setLocale('fr')
    expect(logTypeLabel({ kind, ...(entityType !== undefined ? { entityType } : {}) })).toBe(label)
  })

  it('libellés dans les trois langues, jamais la clé brute', () => {
    for (const lang of ['fr', 'en', 'pl'] as const) {
      setLocale(lang)
      for (const entityType of ['ip', 'company', 'institution', 'address', 'city', 'wallet', 'unique_identifier', 'location', 'person']) {
        const label = logTypeLabel({ kind: 'meta', entityType })
        expect(label, `${lang} ${entityType}`).not.toMatch(/^entityType\./)
        expect(label.length).toBeGreaterThan(0)
      }
    }
    setLocale('en')
    expect(logTypeLabel({ kind: 'domain', entityType: 'ip' })).toBe('IP')
    expect(logTypeLabel({ kind: 'meta', entityType: 'company' })).toBe('Company')
  })

  it('exports : colonne « Type » et ligne Markdown portent le type de la fiche', () => {
    setLocale('fr')
    const entries: TraceLookupLogEntry[] = [
      buildLookupLogEntry(runInput('domain', '8.8.8.8', { entityType: 'ip' }))!,
      buildLookupLogEntry(runInput('meta', 'Equinor', { id: 'run-2', entityType: 'company' }))!
    ]
    const rows = lookupLogToRows(entries.map((entry) => ({ ...entry, epoch: 0 })))
    const typeColumn = rows[0].indexOf(t('journal.csv.kind'))
    expect(rows.slice(1).map((row) => row[typeColumn])).toEqual(['IP', 'Entreprise'])
    const md = buildLookupLogMarkdown(entries.map((entry) => ({ ...entry, epoch: 0 })), 0)
    expect(md).toContain('**Type :** IP')
    expect(md).toContain('**Type :** Entreprise')
    expect(md).not.toContain('**Type :** Domaine')
    expect(md).not.toContain('**Type :** Métadonnées')
  })

  it('le lancement transmet le type de la fiche de départ au journal', () => {
    const runs = read('src/renderer/src/flow/useModuleRuns.ts')
    // Mise en file d'un module Python et d'un add-on : le type de la graine est gardé…
    expect(runs.match(/entityType: seed\.entityType,/g)).toHaveLength(2)
    // … et passé à l'entrée du journal.
    expect(runs).toMatch(/\.\.\.\(run\.entityType !== undefined \? \{ entityType: run\.entityType \} : \{\}\),/)
  })
})

// ─────────────────────────────────────────────────────────────────────
// D-E1-2 — journal : « lignes trouvées par les outils »
// ─────────────────────────────────────────────────────────────────────

describe('D-E1-2 — journal : lignes trouvées par les outils', () => {
  it('le journal et ses exports n’emploient plus « résultats » pour le total d’une recherche', () => {
    const panel = read('src/renderer/src/components/modules/LookupLogPanel.tsx')
    expect(panel).toContain("tn('journal.lines', entry.found)")
    expect(panel).toContain("tn('journal.toolLines', tool.found)")
    expect(panel).not.toContain("tn('journal.found'")
    const exp = read('src/renderer/src/lib/lookupLogExport.ts')
    expect(exp).toContain("tn('journal.lines', entry.found)")
    expect(exp).toContain("tn('journal.toolLines', tool.found)")
    expect(exp).toContain("t('journal.csv.lines')")
    expect(exp).not.toContain("tn('journal.found'")
    // La liste de résultats d'une fiche garde « résultats » : ce sont des lignes posées sur le tableau.
    expect(read('src/renderer/src/lib/resultListExport.ts')).toContain("tn('journal.found', list.items.length)")
  })

  it('13 lignes trouvées par les outils (l’exemple des essais réels) · 3 fiches ajoutées', () => {
    setLocale('fr')
    expect(tn('journal.lines', 13)).toBe('13 lignes trouvées par les outils')
    expect(tn('journal.lines', 1)).toBe('1 ligne trouvée par les outils')
    expect(tn('journal.lines', 0)).toBe('0 ligne trouvée par les outils')
    expect(tn('journal.toolLines', 7)).toBe('7 lignes trouvées')
    expect(tn('journal.toolLines', 1)).toBe('1 ligne trouvée')
    expect(t('journal.csv.lines')).toBe('Lignes trouvées')
    setLocale('en')
    expect(tn('journal.lines', 13)).toBe('13 lines found by the tools')
    expect(tn('journal.lines', 1)).toBe('1 line found by the tools')
    expect(tn('journal.toolLines', 2)).toBe('2 lines found')
    setLocale('pl')
    expect(tn('journal.lines', 1)).toBe('1 wiersz znaleziony przez narzędzia')
    expect(tn('journal.lines', 3)).toBe('3 wiersze znalezione przez narzędzia')
    expect(tn('journal.lines', 13)).toBe('13 wierszy znalezionych przez narzędzia')
    expect(tn('journal.lines', 22)).toBe('22 wiersze znalezione przez narzędzia')
    expect(tn('journal.toolLines', 5)).toBe('5 znalezionych wierszy')
  })
})

// ─────────────────────────────────────────────────────────────────────
// D-E1-7 — Holehe : combien de sites étaient limités
// ─────────────────────────────────────────────────────────────────────

function holeheReport(error: string | null, status: OutcomeStatus = 'degraded', findings = [finding('registered_on')]): LookupReport {
  return report('email', 'cible@exemple.test', [{ ...outcome('addon_holehe', status, findings), error }])
}
const NAMES = { addon_holehe: 'Holehe' }

describe('D-E1-7 — « résultat partiel » avec le nombre de sites limités', () => {
  it('limitedSitesOf lit « rate-limited N/M », seul ou suivi de « unreadable-lines K »', () => {
    expect(limitedSitesOf('rate-limited 78/117')).toEqual({ limited: 78, checked: 117 })
    expect(limitedSitesOf('rate-limited 3/10, unreadable-lines 1')).toEqual({ limited: 3, checked: 10 })
    expect(limitedSitesOf('  rate-limited 1/1  ')).toEqual({ limited: 1, checked: 1 })
  })

  it('limitedSitesOf refuse tout le reste (jamais un texte libre affiché)', () => {
    for (const bad of [
      null,
      undefined,
      42,
      '',
      'rate_limit',
      'rate-limited',
      'rate-limited 0/10',
      'rate-limited 11/10',
      'rate-limited -3/10',
      'rate-limited 3/10x',
      'unreadable-lines 1',
      'error: rate-limited 3/10',
      'rate-limited 1234567/2345678'
    ]) {
      expect(limitedSitesOf(bad), String(bad)).toBeNull()
    }
  })

  it('le message de l’enquêteur dit combien de sites étaient limités (français)', () => {
    setLocale('fr')
    const out = describeOutcomes(holeheReport('rate-limited 78/117'), NAMES, 'cible@exemple.test')
    expect(out.problems).toEqual(['Holehe : résultat partiel (78 sites sur 117 limités)'])
    const one = describeOutcomes(holeheReport('rate-limited 1/3, unreadable-lines 1'), NAMES)
    expect(one.problems).toEqual(['Holehe : résultat partiel (1 site sur 3 limité)'])
  })

  it('anglais et polonais', () => {
    setLocale('en')
    expect(describeOutcomes(holeheReport('rate-limited 78/117'), NAMES).problems).toEqual([
      'Holehe: partial result (78 of 117 sites limited)'
    ])
    setLocale('pl')
    expect(describeOutcomes(holeheReport('rate-limited 78/117'), NAMES).problems).toEqual([
      'Holehe: wynik częściowy (78 serwisów z 117 ograniczonych)'
    ])
    expect(describeOutcomes(holeheReport('rate-limited 3/10'), NAMES).problems).toEqual([
      'Holehe: wynik częściowy (3 serwisy z 10 ograniczone)'
    ])
  })

  it('sans diagnostic de sites limités : le texte d’avant « résultat partiel », sans détail', () => {
    setLocale('fr')
    expect(describeOutcomes(holeheReport('unreadable-lines 2'), NAMES).problems).toEqual(['Holehe : résultat partiel'])
    expect(describeOutcomes(holeheReport(null), NAMES).problems).toEqual(['Holehe : résultat partiel'])
  })

  it('le quota (`rate_limit`) garde son message propre ; un module « bloqué » n’est pas touché', () => {
    setLocale('fr')
    const quota = describeOutcomes(holeheReport('rate_limit'), NAMES).problems
    expect(quota).toHaveLength(1)
    expect(quota[0]).toMatch(/^Holehe : résultat partiel \(/)
    expect(quota[0]).not.toContain('sites sur')
    const blocked = describeOutcomes(
      { ...holeheReport('rate-limited 9/10', 'blocked', []), outcomes: [{ ...outcome('addon_holehe', 'blocked'), blockedReason: 'rate_limit', error: 'rate-limited 9/10' }] },
      NAMES
    )
    expect(blocked.blocked).toBe(1)
    expect(blocked.problems[0]).not.toContain('sites sur')
  })
})

// ─────────────────────────────────────────────────────────────────────
// Textes du lot « essais »
// ─────────────────────────────────────────────────────────────────────

describe('lot de traductions « essais »', () => {
  const params = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort()
  const EXPECTED: Record<string, string[]> = {
    'journal.lines.one': ['{count}'],
    'journal.lines.few': ['{count}'],
    'journal.lines.many': ['{count}'],
    'journal.toolLines.one': ['{count}'],
    'journal.toolLines.few': ['{count}'],
    'journal.toolLines.many': ['{count}'],
    'journal.csv.lines': [],
    'modules.outcome.partialLimited.one': ['{checked}', '{count}', '{name}'],
    'modules.outcome.partialLimited.few': ['{checked}', '{count}', '{name}'],
    'modules.outcome.partialLimited.many': ['{checked}', '{count}', '{name}']
  }

  it('les trois langues ont les mêmes clés, avec les paramètres qu’attend le code', () => {
    expect(Object.keys(partFr).sort()).toEqual(Object.keys(EXPECTED).sort())
    for (const [lang, dict] of [['fr', partFr], ['en', partEn], ['pl', partPl]] as const) {
      expect(Object.keys(dict).sort(), lang).toEqual(Object.keys(EXPECTED).sort())
      for (const [key, wanted] of Object.entries(EXPECTED)) {
        const text = (dict as Record<string, string>)[key]
        expect(text, `${lang} ${key}`).toBeTruthy()
        expect(params(text), `${lang} ${key}`).toEqual(wanted)
      }
    }
  })

  it('typographie : aucune apostrophe ni guillemet droit en français et en polonais', () => {
    for (const dict of [partFr, partPl] as const) {
      for (const [key, text] of Object.entries(dict)) {
        expect(text, key).not.toContain("'")
        expect(text, key).not.toContain('"')
        expect(text, key).not.toMatch(/\\u[0-9a-fA-F]{4}/)
      }
    }
  })

  it('aucun texte ne porte la valeur cherchée : pas de paramètre {target} ni {value}', () => {
    for (const dict of [partFr, partEn, partPl] as const) {
      for (const [key, text] of Object.entries(dict)) {
        expect(text, key).not.toMatch(/\{(target|value|email)\}/)
      }
    }
  })
})

// ─────────────────────────────────────────────────────────────────────
// D-E1-9 — domain_footprint : version, index, pluriel (le test Python est dans le module)
// ─────────────────────────────────────────────────────────────────────

describe('D-E1-9 — domain_footprint 1.0.2', () => {
  const manifestVersion = /^version:\s*"([^"]+)"/m.exec(read('cosint/market/domain_footprint/manifest.yaml'))?.[1]
  const index = JSON.parse(read('cosint/market/index.json')) as { modules: Array<{ slug: string; version: string }> }

  it('la version du manifeste et celle de l’index sont les mêmes (index régénéré)', () => {
    expect(manifestVersion).toBe('1.0.2')
    expect(index.modules.find((entry) => entry.slug === 'domain_footprint')?.version).toBe(manifestVersion)
  })

  it('la synthèse s’accorde au pluriel : « 1 autre non affiché », « 1 sous-domaine »', () => {
    const source = read('cosint/market/domain_footprint/module.py')
    expect(source).toContain('autre non affiché)')
    expect(source).toContain('autres non affichés)')
    expect(source).toMatch(/"" if state\.subdomains < 2 else "s"/)
    expect(source).not.toContain('autres non affichés)" in')
    expect(read('cosint/market/domain_footprint/tests/test_domain_footprint.py')).toContain('1 autre non affiché')
  })
})
