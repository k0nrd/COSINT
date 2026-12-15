/**
 * T-0018 (L10, lot A) — journal des recherches : lib/lookupLog.ts et son réglage.
 *
 * Couvre (brief T-0018 §5, « A, lookupLog.test.ts ») :
 *  - le nettoyage d'une entrée venue d'un autre poste (v, at, kind, état, raison en texte
 *    libre, `__proto__`, `conflict` écrit dans le document) ;
 *  - la lecture : copies identiques fusionnées, copies différentes « en conflit », époque
 *    masquée (`olderEpoch`), plafond de 5 000 `id` distincts ou de 4 Mio (`omitted`) ;
 *  - l'écriture : `'full'` selon la même règle, 6 000 copies de 3 000 `id` : pas plein ;
 *  - `buildLookupLogEntry` pour une fin vide, bloquée, en erreur, annulée ;
 *  - Ctrl+Z n'efface jamais une entrée, ni ne défait une purge (essai E2-6) ;
 *  - import, purge, restauration, entrées d'époque ancienne, compaction IndexedDB ;
 *  - le réglage `lookupLogNoticeSeen` (migrate, merge), la version des réglages reste 11.
 * Relecture du 10/12/2026 : époque forgée plus grande que la courante jamais restaurée,
 * import qui garde les plus récentes, cible démesurée d'un `.trace` sans RangeError,
 * compaction chez tout poste quand une entrée d'époque ancienne est supprimée, et compaction
 * rattrapée au montage (époque compactée retenue dans le magasin `custom` de y-indexeddb).
 * Seconde passe : au plus une compaction toutes les 30 s (la dernière demande servie à la fin
 * du délai), clé effacée dès qu'une entrée d'époque ancienne est supprimée.
 * La garde de réception (révocations, restaurations entre postes) est dans
 * tests/lookupLogGuard.test.ts et tests/lookupLogGuard.integration.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

// Stockage local en mémoire AVANT l'import du store (voir tests/resultsView.test.ts) :
// sans lui, `persist` se désactive et n'expose ni `merge` ni `migrate`.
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

// Compaction IndexedDB : `storeState` simulé (aucune base dans Node).
const storeStateMock = vi.hoisted(() => vi.fn((..._args: unknown[]) => Promise.resolve()))
vi.mock('y-indexeddb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('y-indexeddb')>()),
  storeState: storeStateMock
}))

import * as Y from 'yjs'
import type { LookupReport, ModuleFinding, ModuleOutcome, OutcomeStatus } from '@shared/cosintModules'
import { openBoard, type BoardHandle } from '@/sync/BoardDoc'
import { createNode } from '@/sync/boardOps'
import {
  getLookupLog,
  getMetaMap,
  getNodesMap,
  LOOKUP_LOG_PURGE_KEY,
  readLookupLogEpoch,
  readLookupLogPurge
} from '@/sync/model'
import {
  appendLookupLogEntry,
  buildLookupLogEntry,
  dropOlderEpochEntries,
  importLookupLogEntries,
  isLookupLogFull,
  LOOKUP_LOG_MAX_CHARS,
  LOOKUP_LOG_MAX_ENTRIES,
  LOOKUP_LOG_NOTICE_VERSION,
  LOOKUP_LOG_ORIGIN,
  LOOKUP_LOG_RESTORE_ORIGIN,
  lostLookupLogEntries,
  missingLookupLogEntries,
  observeLookupLog,
  purgeLookupLog,
  readLookupLog,
  readLookupLogForTrace,
  readLookupLogState,
  restoreLookupLogEntries,
  sanitizeLookupLogEntry,
  sanitizeTraceLookupLog,
  watchLookupLogPurge,
  type LookupLogEntry,
  type LookupRunInput,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { sanitizeLookupLogNoticeSeen, useSettings } from '@/store/settings'

afterEach(() => {
  vi.useRealTimers()
  storeStateMock.mockReset()
  storeStateMock.mockImplementation(() => Promise.resolve())
})

// ——— Fabriques ———

/** Entrée valide du document (époque 0 par défaut). */
function entry(id: string, overrides: Partial<LookupLogEntry> = {}): LookupLogEntry {
  return {
    v: 1,
    id,
    epoch: 0,
    at: 1_765_000_000_000,
    by: 'Bob',
    kind: 'username',
    target: 'alice_cible',
    durationMs: 1200,
    found: 2,
    added: 1,
    tools: [{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 2 }],
    ...overrides
  }
}

/** Entrée telle qu'elle voyage dans un `.trace` (sans époque). */
function traceEntry(id: string, overrides: Partial<TraceLookupLogEntry> = {}): TraceLookupLogEntry {
  const { epoch: _epoch, ...rest } = entry(id)
  return { ...rest, ...overrides }
}

function newDoc(): Y.Doc {
  const doc = new Y.Doc()
  getLookupLog(doc)
  return doc
}

/** Écrit des éléments bruts dans le journal (comme une mise à jour reçue). */
function pushRaw(doc: Y.Doc, items: unknown[]): void {
  doc.transact(() => getLookupLog(doc).push(items))
}

/** Pose la clé de purge (époque) sans passer par purgeLookupLog. */
function setEpoch(doc: Y.Doc, epoch: number): void {
  getMetaMap(doc).set(LOOKUP_LOG_PURGE_KEY, { epoch, at: 1, by: 'Admin', count: 0 })
}

const ids = (entries: readonly { id: string }[]): string[] => entries.map((item) => item.id)
const ctrl = (code: number): string => String.fromCharCode(code)

function finding(field: string, value = 'x'): ModuleFinding {
  return {
    site: 'Site',
    url: 'https://example.test/alice_cible',
    field,
    value,
    confidence: 0.9,
    source: 'username_sites@1.2.0',
    fetchedAt: '2026-12-10T12:00:00Z'
  }
}

function outcome(slug: string, status: OutcomeStatus, findings: ModuleFinding[] = [], extra: Partial<ModuleOutcome> = {}): ModuleOutcome {
  return { slug, version: '1.2.0', status, durationS: 1, error: null, blockedReason: null, findings, ...extra }
}

function report(outcomes: ModuleOutcome[], durationS = 3): LookupReport {
  return {
    target: { kind: 'username', value: 'alice_cible' },
    runId: 'run-1',
    durationS,
    totalFindings: outcomes.reduce((sum, item) => sum + item.findings.length, 0),
    outcomes
  }
}

function runInput(overrides: Partial<LookupRunInput> = {}): LookupRunInput {
  return {
    id: 'run-1',
    by: 'Bob',
    kind: 'username',
    target: 'alice_cible',
    fromFile: false,
    type: 'module',
    slugs: ['username_sites'],
    versions: { username_sites: '1.1.0' },
    startedAt: 1_000,
    now: 4_500,
    cancelled: false,
    added: 2,
    event: { type: 'done', report: report([outcome('username_sites', 'ok', [finding('profile_url'), finding('site_category')])]) },
    ...overrides
  }
}

// ——— Nettoyage ———

describe('nettoyage d’une entrée (sanitizeLookupLogEntry)', () => {
  it('une entrée valide est rendue, `found` recalculé depuis les outils', () => {
    const clean = sanitizeLookupLogEntry({ ...entry('a'), found: 999 })
    expect(clean).not.toBeNull()
    expect(clean!.found).toBe(2)
    expect(clean!.id).toBe('a')
    expect(clean!.epoch).toBe(0)
  })

  it('refuse v ≠ 1, un `at` non fini, un type de cible inconnu, un état inconnu', () => {
    expect(sanitizeLookupLogEntry({ ...entry('a'), v: 2 })).toBeNull()
    expect(sanitizeLookupLogEntry({ ...entry('a'), v: '1' })).toBeNull()
    for (const at of [Number.NaN, Number.POSITIVE_INFINITY, '1765000000000', 9e15, null]) {
      expect(sanitizeLookupLogEntry({ ...entry('a'), at }), String(at)).toBeNull()
    }
    expect(sanitizeLookupLogEntry({ ...entry('a'), kind: 'person' })).toBeNull()
    const tool = { type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'found', found: 1 }
    expect(sanitizeLookupLogEntry({ ...entry('a'), tools: [tool] })).toBeNull()
  })

  it('refuse un id invalide, une époque absente ou négative, aucun outil ou plus de 32', () => {
    expect(sanitizeLookupLogEntry({ ...entry('a'), id: 'a b' })).toBeNull()
    expect(sanitizeLookupLogEntry({ ...entry('a'), id: 'x'.repeat(65) })).toBeNull()
    const { epoch: _epoch, ...noEpoch } = entry('a')
    expect(sanitizeLookupLogEntry(noEpoch)).toBeNull()
    expect(sanitizeLookupLogEntry({ ...entry('a'), epoch: -1 })).toBeNull()
    expect(sanitizeLookupLogEntry({ ...entry('a'), tools: [] })).toBeNull()
    const tool = entry('a').tools[0]
    expect(sanitizeLookupLogEntry({ ...entry('a'), tools: Array.from({ length: 33 }, () => tool) })).toBeNull()
    expect(sanitizeLookupLogEntry({ ...entry('a'), tools: [{ ...tool, slug: 'Bad-Slug' }] })).toBeNull()
  })

  it('une raison ou une erreur en texte libre est écartée ; un code est gardé', () => {
    const tools = [
      { type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'blocked', reason: 'robots', found: 0 },
      { type: 'module', slug: 'email_check', version: '1.0.0', outcome: 'blocked', reason: 'Bloqué pour alice_cible', found: 0 }
    ]
    const clean = sanitizeLookupLogEntry({ ...entry('a'), tools, runError: 'échec : alice_cible introuvable' })!
    expect(clean.tools[0].reason).toBe('robots')
    expect(Object.hasOwn(clean.tools[1], 'reason')).toBe(false)
    expect(Object.hasOwn(clean, 'runError')).toBe(false)
    expect(sanitizeLookupLogEntry({ ...entry('a'), runError: 'timeout' })!.runError).toBe('timeout')
  })

  it('`__proto__` et les propriétés héritées sont ignorés', () => {
    const json = JSON.stringify(entry('p1')).replace(/\}$/, ',"__proto__":{"imported":true,"fromFile":true,"seedId":"n1"}}')
    const raw: unknown = JSON.parse(json)
    expect(Object.hasOwn(raw as object, '__proto__')).toBe(true)
    const clean = sanitizeLookupLogEntry(raw)!
    expect(clean).not.toBeNull()
    expect(Object.hasOwn(clean, 'imported')).toBe(false)
    expect(Object.hasOwn(clean, 'fromFile')).toBe(false)
    expect(Object.hasOwn(clean, 'seedId')).toBe(false)
    // Entrée dont tous les champs sont hérités : refusée.
    expect(sanitizeLookupLogEntry(Object.create(entry('h1')) as unknown)).toBeNull()
  })

  it('un `conflict` écrit dans le document est ignoré', () => {
    const clean = sanitizeLookupLogEntry({ ...entry('a'), conflict: true })!
    expect(Object.hasOwn(clean, 'conflict')).toBe(false)
    const doc = newDoc()
    pushRaw(doc, [{ ...entry('a'), conflict: true }])
    expect(readLookupLog(doc)).toHaveLength(1)
    expect(Object.hasOwn(readLookupLog(doc)[0], 'conflict')).toBe(false)
  })

  it('textes bornés : contrôles retirés, cible coupée à 256 points de code, opérateur vide → « ? »', () => {
    const clean = sanitizeLookupLogEntry({
      ...entry('a'),
      target: `ali${ctrl(7)}ce${ctrl(0x9b)}` + '𝕏'.repeat(300),
      by: `  ${ctrl(0)}  `
    })!
    expect(clean.target.startsWith('alice')).toBe(true)
    expect(Array.from(clean.target)).toHaveLength(256)
    expect(clean.by).toBe('?')
    expect(sanitizeLookupLogEntry({ ...entry('a'), by: 'B'.repeat(100) })!.by).toHaveLength(64)
  })

  it('textes : même découpage qu’avant la relecture (contrôles, emoji, demi-surrogates, limite)', () => {
    // L'ancien découpage, à l'identique : contrôles retirés par unité de code, puis coupe aux
    // points de code de la chaîne entière (`Array.from`).
    const isControl = (code: number): boolean => code <= 0x1f || (code >= 0x7f && code <= 0x9f)
    const before = (value: string, max: number): string =>
      Array.from(
        value
          .split('')
          .filter((unit) => !isControl(unit.charCodeAt(0)))
          .join('')
      )
        .slice(0, max)
        .join('')
    const high = String.fromCharCode(0xd835)
    const low = String.fromCharCode(0xdd4f)
    const family = String.fromCodePoint(0x1f469, 0x200d, 0x1f469, 0x200d, 0x1f467)
    const cases = [
      'a'.repeat(300),
      '𝕏'.repeat(300),
      `ali${ctrl(7)}ce${ctrl(0x9b)}` + '𝕏'.repeat(300),
      // Paire reformée une fois le contrôle retiré : un seul point de code.
      (high + ctrl(1) + low).repeat(300),
      high.repeat(300),
      low.repeat(10) + high + 'x'.repeat(300),
      family.repeat(100),
      'a'.repeat(255) + '𝕏' + 'b',
      'a'.repeat(255) + high + ctrl(0x85) + low + 'b',
      'a'.repeat(256) + ctrl(0) + 'b',
      ctrl(1).repeat(1000),
      ''
    ]
    for (const target of cases) {
      const clean = sanitizeLookupLogEntry({ ...entry('a'), target, seedId: target === '' ? undefined : target })!
      expect(clean.target, JSON.stringify(target.slice(0, 20))).toBe(before(target, 256))
      if (clean.seedId !== undefined) expect(clean.seedId).toBe(before(target, 128))
    }
  })

  it('cible démesurée d’un .trace forgé (plus de 134 M caractères) : coupée à 256, sans RangeError', () => {
    // Avant : `Array.from` de la chaîne entière levait « Invalid array length », et parseTrace
    // refusait tout le tableau importé au lieu d'ignorer l'élément.
    const huge = 'a'.repeat(140_000_000)
    const out = sanitizeTraceLookupLog([{ ...traceEntry('big'), target: huge }, traceEntry('ok')])
    expect(ids(out)).toEqual(['big', 'ok'])
    expect(out[0].target).toBe('a'.repeat(256))
  }, 60_000)
})

// ——— Lecture ———

describe('lecture du document (readLookupLogState)', () => {
  it('éléments invalides écartés, tri par `at` croissant', () => {
    const doc = newDoc()
    pushRaw(doc, ['texte', 42, null, entry('b', { at: 2000 }), { v: 1 }, entry('a', { at: 1000 })])
    expect(ids(readLookupLog(doc))).toEqual(['a', 'b'])
  })

  it('copies IDENTIQUES d’un même id fusionnées, sans conflit', () => {
    const doc = newDoc()
    pushRaw(doc, [entry('a'), entry('a'), entry('b'), entry('a')])
    const state = readLookupLogState(doc)
    expect(ids(state.entries)).toEqual(['a', 'b'])
    expect(state.entries.every((item) => item.conflict === undefined)).toBe(true)
    expect(state.distinct).toBe(2)
  })

  it('copie DIFFÉRENTE de même id insérée avant l’originale : les deux rendues, « en conflit »', () => {
    const doc = newDoc()
    pushRaw(doc, [entry('a', { target: 'copie_fausse' }), entry('a'), entry('b')])
    const state = readLookupLogState(doc)
    const copies = state.entries.filter((item) => item.id === 'a')
    expect(copies.map((item) => item.target)).toEqual(['copie_fausse', 'alice_cible'])
    expect(copies.every((item) => item.conflict === true)).toBe(true)
    expect(state.entries.find((item) => item.id === 'b')!.conflict).toBeUndefined()
    // Le `.trace` n'emporte jamais la marque de conflit.
    expect(readLookupLogForTrace(doc).some((item) => Object.hasOwn(item, 'conflict'))).toBe(false)
  })

  it('entrées d’époque ancienne masquées et comptées dans `olderEpoch`', () => {
    const doc = newDoc()
    setEpoch(doc, 2)
    pushRaw(doc, [entry('old1', { epoch: 0 }), entry('old2', { epoch: 1 }), entry('old2', { epoch: 1 }), entry('cur', { epoch: 2 })])
    const state = readLookupLogState(doc)
    expect(ids(state.entries)).toEqual(['cur'])
    expect(state.olderEpoch).toBe(2)
    expect(state.distinct).toBe(1)
  })

  it('plus de 5 000 id distincts : les 5 000 plus récents gardés, le reste compté dans `omitted`', () => {
    const doc = newDoc()
    pushRaw(
      doc,
      Array.from({ length: LOOKUP_LOG_MAX_ENTRIES + 3 }, (_, index) => entry(`e${index}`, { at: 1000 + index }))
    )
    const state = readLookupLogState(doc)
    expect(state.entries).toHaveLength(LOOKUP_LOG_MAX_ENTRIES)
    expect(state.omitted).toBe(3)
    expect(state.distinct).toBe(LOOKUP_LOG_MAX_ENTRIES + 3)
    // Les plus anciennes du document sont celles qui manquent.
    expect(ids(state.entries).slice(0, 2)).toEqual(['e3', 'e4'])
    expect(isLookupLogFull(state)).toBe(true)
  })
})

// ——— Plafond ———

/** Entrée de grande taille (32 outils, cible longue) ; id de largeur fixe : même taille JSON. */
function bigEntry(index: number): LookupLogEntry {
  const tools = Array.from({ length: 32 }, (_, tool) => ({
    type: 'module' as const,
    slug: `m${String(tool).padStart(2, '0')}_${'a'.repeat(58)}`,
    version: '123456789.123456789.123456789.123456789',
    outcome: 'ok' as const,
    found: 1000
  }))
  return entry(`big-${String(index).padStart(5, '0')}`, { target: '𝕏'.repeat(256), by: 'B'.repeat(64), tools, found: 32_000 })
}

describe('plafond (une seule règle, à l’écriture et à la lecture)', () => {
  const handleOf = (doc: Y.Doc): Pick<BoardHandle, 'doc'> => ({ doc })

  it('écriture : origine du journal, époque courante, copie identique jamais réécrite', () => {
    const doc = newDoc()
    setEpoch(doc, 3)
    const origins: unknown[] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => origins.push(transaction.origin))
    expect(appendLookupLogEntry(handleOf(doc), traceEntry('a'))).toBe('ok')
    expect(origins).toEqual([LOOKUP_LOG_ORIGIN])
    expect(readLookupLog(doc)[0].epoch).toBe(3)
    expect(appendLookupLogEntry(handleOf(doc), traceEntry('a'))).toBe('ok')
    expect(getLookupLog(doc).length).toBe(1)
    expect(appendLookupLogEntry(handleOf(doc), { ...traceEntry('b'), kind: 'person' } as unknown as TraceLookupLogEntry)).toBe(
      'invalid'
    )
  })

  it('« full » à 5 000 id distincts ; rien n’est écrit', () => {
    const doc = newDoc()
    pushRaw(doc, Array.from({ length: LOOKUP_LOG_MAX_ENTRIES }, (_, index) => entry(`e${index}`)))
    expect(appendLookupLogEntry(handleOf(doc), traceEntry('nouvelle'))).toBe('full')
    expect(getLookupLog(doc).length).toBe(LOOKUP_LOG_MAX_ENTRIES)
    // Une copie identique déjà présente : rien à écrire, pas une erreur.
    expect(appendLookupLogEntry(handleOf(doc), traceEntry('e7'))).toBe('ok')
    expect(getLookupLog(doc).length).toBe(LOOKUP_LOG_MAX_ENTRIES)
  })

  it('6 000 copies de 3 000 id : pas plein, l’écriture suivante passe', () => {
    const doc = newDoc()
    const unique = Array.from({ length: 3000 }, (_, index) => entry(`e${index}`))
    pushRaw(doc, [...unique, ...unique])
    expect(getLookupLog(doc).length).toBe(6000)
    const state = readLookupLogState(doc)
    expect(state.distinct).toBe(3000)
    expect(state.entries).toHaveLength(3000)
    expect(state.omitted).toBe(0)
    expect(isLookupLogFull(state)).toBe(false)
    expect(appendLookupLogEntry(handleOf(doc), traceEntry('nouvelle'))).toBe('ok')
  })

  it('« full » quand le budget de caractères serait dépassé, avec moins de 5 000 id ; `omitted` compté à la lecture', () => {
    const size = JSON.stringify(sanitizeLookupLogEntry(bigEntry(0))).length
    expect(size).toBeGreaterThan(5000)
    const fit = Math.floor(LOOKUP_LOG_MAX_CHARS / size)
    expect(fit).toBeLessThan(LOOKUP_LOG_MAX_ENTRIES)
    const doc = newDoc()
    pushRaw(doc, Array.from({ length: fit }, (_, index) => bigEntry(index)))
    const before = readLookupLogState(doc)
    expect(before.chars).toBe(fit * size)
    expect(before.omitted).toBe(0)
    expect(isLookupLogFull(before)).toBe(false)
    // Une entrée de plus dépasserait le budget : refusée.
    const { epoch: _epoch, ...next } = bigEntry(fit)
    expect(appendLookupLogEntry(handleOf(doc), next)).toBe('full')
    expect(getLookupLog(doc).length).toBe(fit)
    // Reçue d'un autre poste malgré tout : la lecture coupe la plus ancienne.
    pushRaw(doc, [bigEntry(fit)])
    const after = readLookupLogState(doc)
    expect(after.omitted).toBe(1)
    expect(after.entries).toHaveLength(fit)
    expect(after.entries[0].id).toBe(bigEntry(1).id)
    expect(isLookupLogFull(after)).toBe(true)
  })
})

// ——— Construire une entrée ———

describe('buildLookupLogEntry', () => {
  it('fin normale : une ligne de profil = 1 résultat (site_category et aperçus non comptés)', () => {
    const built = buildLookupLogEntry(
      runInput({
        event: {
          type: 'done',
          report: report([
            outcome('username_sites', 'ok', [
              finding('profile_url'),
              finding('site_category'),
              finding('profile_display_name'),
              finding('profile_bio')
            ])
          ])
        }
      })
    )!
    expect(built.tools).toEqual([{ type: 'module', slug: 'username_sites', version: '1.2.0', outcome: 'ok', found: 1 }])
    expect(built.found).toBe(1)
    expect(built.added).toBe(2)
    expect(built.durationMs).toBe(3500)
    expect(built.at).toBe(4500)
    expect(Object.hasOwn(built, 'epoch')).toBe(false)
    expect(Object.hasOwn(built, 'runError')).toBe(false)
  })

  it('fin vide : `ok` avec seulement la synthèse → `empty` ; `empty` reste `empty`', () => {
    const built = buildLookupLogEntry(
      runInput({
        added: 0,
        event: {
          type: 'done',
          report: report([outcome('username_sites', 'ok', [finding('lookup_summary')]), outcome('email_check', 'empty')])
        }
      })
    )!
    expect(built.tools.map((tool) => [tool.slug, tool.outcome, tool.found])).toEqual([
      ['username_sites', 'empty', 0],
      ['email_check', 'empty', 0]
    ])
    expect(built.found).toBe(0)
  })

  it('rapport sans outil lisible : les slugs mis en file, vides, avec la version capturée', () => {
    const built = buildLookupLogEntry(runInput({ event: { type: 'done', report: report([]) } }))!
    expect(built.tools).toEqual([{ type: 'module', slug: 'username_sites', version: '1.1.0', outcome: 'empty', found: 0 }])
  })

  it('fin bloquée : raison gardée si c’est un code, jamais un texte libre ; `degraded` gardé', () => {
    const built = buildLookupLogEntry(
      runInput({
        slugs: ['username_sites', 'email_check', 'domain_info'],
        event: {
          type: 'done',
          report: report([
            outcome('username_sites', 'blocked', [], { blockedReason: 'robots' }),
            outcome('email_check', 'blocked', [], { blockedReason: 'Refusé pour alice_cible' }),
            outcome('domain_info', 'degraded', [finding('registrar')])
          ])
        }
      })
    )!
    expect(built.tools[0]).toMatchObject({ outcome: 'blocked', reason: 'robots', found: 0 })
    expect(built.tools[1].outcome).toBe('blocked')
    expect(Object.hasOwn(built.tools[1], 'reason')).toBe(false)
    expect(built.tools[2]).toMatchObject({ outcome: 'degraded', found: 1 })
    // La cible n'apparaît qu'une fois : dans son champ, jamais dans une raison.
    expect(JSON.stringify(built).split('alice_cible')).toHaveLength(2)
  })

  it('version : celle du rapport si elle est valide, sinon celle capturée à la mise en file', () => {
    const built = buildLookupLogEntry(
      runInput({ event: { type: 'done', report: report([outcome('username_sites', 'ok', [finding('profile_url')], { version: 'v1-beta' })]) } })
    )!
    expect(built.tools[0].version).toBe('1.1.0')
  })

  it('erreur : chaque slug en erreur, raison et erreur de la recherche = le code, version capturée', () => {
    const built = buildLookupLogEntry(
      runInput({ slugs: ['username_sites', 'email_check'], versions: { username_sites: '1.1.0' }, event: { type: 'error', code: 'timeout' } })
    )!
    expect(built.runError).toBe('timeout')
    expect(built.tools).toEqual([
      { type: 'module', slug: 'username_sites', version: '1.1.0', outcome: 'error', reason: 'timeout', found: 0 },
      { type: 'module', slug: 'email_check', version: '', outcome: 'error', reason: 'timeout', found: 0 }
    ])
    expect(built.added).toBe(0)
  })

  it('annulée (erreur `cancelled`) : chaque slug annulé, sans raison', () => {
    const built = buildLookupLogEntry(runInput({ event: { type: 'error', code: 'cancelled' } }))!
    expect(built.runError).toBe('cancelled')
    expect(built.tools).toEqual([{ type: 'module', slug: 'username_sites', version: '1.1.0', outcome: 'cancelled', found: 0 }])
  })

  it('annulée par l’utilisateur (fin `done` sans application) : outils du rapport annulés, rien d’ajouté', () => {
    const built = buildLookupLogEntry(runInput({ cancelled: true, added: 5 }))!
    expect(built.runError).toBe('cancelled')
    expect(built.added).toBe(0)
    expect(built.found).toBe(0)
    expect(built.tools.every((tool) => tool.outcome === 'cancelled' && tool.found === 0)).toBe(true)
  })

  it('durée : repli sur la durée du rapport ; fichier, fiche de départ, add-on', () => {
    const built = buildLookupLogEntry(
      runInput({
        startedAt: undefined,
        fromFile: true,
        seedId: 'node-1',
        type: 'addon',
        slugs: ['addon_sherlock'],
        target: 'export.csv',
        event: { type: 'done', report: report([outcome('addon_sherlock', 'ok', [finding('profile_url')])], 7.25) }
      })
    )!
    expect(built.durationMs).toBe(7250)
    expect(built.fromFile).toBe(true)
    expect(built.seedId).toBe('node-1')
    expect(built.tools[0].type).toBe('addon')
  })

  it('entrée impossible (id invalide) → null', () => {
    expect(buildLookupLogEntry(runInput({ id: 'pas un id' }))).toBeNull()
  })
})

// ——— Ctrl+Z ———

describe('Ctrl+Z (essai E2-6)', () => {
  it('annuler les actions du tableau n’efface jamais une entrée, ni ne défait une purge', async () => {
    const handle = await openBoard({ boardId: 't0018-undo', signalingUrls: [], persist: false })
    try {
      createNode(handle, { kind: 'text', x: 0, y: 0, content: 'A' }, 'Bob')
      expect(appendLookupLogEntry(handle, traceEntry('e1'))).toBe('ok')
      handle.undo.stopCapturing()
      createNode(handle, { kind: 'text', x: 10, y: 0, content: 'B' }, 'Bob')
      while (handle.undo.canUndo()) handle.undo.undo()
      expect(getNodesMap(handle.doc).size).toBe(0)
      expect(ids(readLookupLog(handle.doc))).toEqual(['e1'])
      while (handle.undo.canRedo()) handle.undo.redo()
      expect(getNodesMap(handle.doc).size).toBe(2)
      expect(getLookupLog(handle.doc).length).toBe(1)

      // Purge (admin posé hors de la pile d'annulation) : Ctrl+Z ne rétablit pas l'époque.
      handle.doc.transact(() => getMetaMap(handle.doc).set('adminId', 'user-admin'))
      const stack = handle.undo.undoStack.length
      expect(purgeLookupLog(handle, 'Admin')).toBe(1)
      expect(handle.undo.undoStack.length).toBe(stack)
      handle.undo.stopCapturing()
      createNode(handle, { kind: 'text', x: 20, y: 0, content: 'C' }, 'Bob')
      while (handle.undo.canUndo()) handle.undo.undo()
      expect(readLookupLogEpoch(handle.doc)).toBe(1)
      expect(getLookupLog(handle.doc).length).toBe(0)
    } finally {
      handle.destroy()
    }
  })
})

// ——— .trace et import ———

describe('.trace et import', () => {
  it('sanitizeTraceLookupLog : pas un tableau → [] ; époque ignorée ; copies identiques écartées ; tri', () => {
    expect(sanitizeTraceLookupLog(undefined)).toEqual([])
    expect(sanitizeTraceLookupLog({ 0: traceEntry('a') })).toEqual([])
    const out = sanitizeTraceLookupLog([
      { ...traceEntry('b', { at: 2000 }), epoch: 9 },
      traceEntry('a', { at: 1000 }),
      traceEntry('a', { at: 1000 }),
      'texte'
    ])
    expect(ids(out)).toEqual(['a', 'b'])
    expect(out.some((item) => Object.hasOwn(item, 'epoch'))).toBe(false)
  })

  it('readLookupLogForTrace : entrées lues, sans époque', () => {
    const doc = newDoc()
    setEpoch(doc, 1)
    pushRaw(doc, [entry('old', { epoch: 0 }), entry('cur', { epoch: 1 })])
    const out = readLookupLogForTrace(doc)
    expect(ids(out)).toEqual(['cur'])
    expect(Object.hasOwn(out[0], 'epoch')).toBe(false)
  })

  it('import : entrées marquées « importées », à l’époque du tableau d’arrivée, sans doublon', () => {
    const doc = newDoc()
    setEpoch(doc, 4)
    let count = 0
    doc.transact(() => {
      count = importLookupLogEntries(doc, [traceEntry('a'), traceEntry('b'), traceEntry('a')])
    })
    expect(count).toBe(2)
    const entries = readLookupLog(doc)
    expect(entries.every((item) => item.imported === true && item.epoch === 4)).toBe(true)
    // Le même fichier importé une seconde fois : rien de neuf.
    doc.transact(() => {
      count = importLookupLogEntries(doc, [traceEntry('a')])
    })
    expect(count).toBe(0)
    expect(importLookupLogEntries(doc, [])).toBe(0)
  })

  it('import : plafond respecté', () => {
    const doc = newDoc()
    pushRaw(doc, Array.from({ length: LOOKUP_LOG_MAX_ENTRIES - 1 }, (_, index) => entry(`e${index}`)))
    let count = 0
    doc.transact(() => {
      count = importLookupLogEntries(doc, [traceEntry('x1'), traceEntry('x2'), traceEntry('x3')])
    })
    expect(count).toBe(1)
    expect(readLookupLogState(doc).distinct).toBe(LOOKUP_LOG_MAX_ENTRIES)
  })

  it('import : plafond appliqué depuis la FIN (la plus récente gardée), entrées insérées dans l’ordre', () => {
    const doc = newDoc()
    pushRaw(doc, Array.from({ length: LOOKUP_LOG_MAX_ENTRIES - 1 }, (_, index) => entry(`e${index}`)))
    let count = 0
    doc.transact(() => {
      count = importLookupLogEntries(doc, [
        traceEntry('x1', { at: 1000 }),
        traceEntry('x2', { at: 2000 }),
        traceEntry('x3', { at: 3000 })
      ])
    })
    expect(count).toBe(1)
    expect(readLookupLog(doc).filter((item) => item.imported === true).map((item) => item.id)).toEqual(['x3'])

    // Tout tient : l'ordre du document reste celui du `.trace` (budget de lecture depuis la fin).
    const fresh = newDoc()
    fresh.transact(() => {
      count = importLookupLogEntries(fresh, [traceEntry('a', { at: 1000 }), traceEntry('b', { at: 2000 }), traceEntry('c', { at: 3000 })])
    })
    expect(count).toBe(3)
    expect(getLookupLog(fresh).toArray().map((raw) => (raw as { id: string }).id)).toEqual(['a', 'b', 'c'])
  })
})

// ——— Purge, époque, restauration ———

describe('purge et époque', () => {
  it('tableau sans admin : purge refusée (0), rien ne change', () => {
    const doc = newDoc()
    pushRaw(doc, [entry('a')])
    expect(purgeLookupLog({ doc }, 'Bob')).toBe(0)
    expect(getLookupLog(doc).length).toBe(1)
    expect(readLookupLogPurge(doc)).toBeNull()
  })

  it('purge : une transaction, époque + 1, tout supprimé, ligne « purgé par »', () => {
    const doc = newDoc()
    getMetaMap(doc).set('adminId', 'user-admin')
    pushRaw(doc, [entry('a'), entry('a'), entry('b')])
    const origins: unknown[] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => origins.push(transaction.origin))
    expect(purgeLookupLog({ doc }, `  Ad${ctrl(7)}min  `)).toBe(2)
    expect(origins).toEqual([LOOKUP_LOG_ORIGIN])
    expect(getLookupLog(doc).length).toBe(0)
    const purge = readLookupLogPurge(doc)!
    expect(purge).toMatchObject({ epoch: 1, by: 'Admin', count: 2 })
    expect(purgeLookupLog({ doc }, '')).toBe(0)
    expect(readLookupLogPurge(doc)).toMatchObject({ epoch: 2, by: '?', count: 0 })
  })

  it('clé de purge abîmée → « jamais purgé » (époque 0)', () => {
    const cases: unknown[] = [
      'epoch-1',
      [1],
      { epoch: -1, at: 1, by: 'A', count: 0 },
      { epoch: 1.5, at: 1, by: 'A', count: 0 },
      { epoch: 1, at: Number.NaN, by: 'A', count: 0 },
      { epoch: 1, at: 1, by: 7, count: 0 },
      { epoch: 1, at: 1, by: 'A', count: -2 },
      { epoch: 2_000_000_000, at: 1, by: 'A', count: 0 }
    ]
    for (const value of cases) {
      const doc = newDoc()
      getMetaMap(doc).set(LOOKUP_LOG_PURGE_KEY, value)
      expect(readLookupLogPurge(doc), JSON.stringify(value)).toBeNull()
      expect(readLookupLogEpoch(doc)).toBe(0)
    }
  })

  it('dropOlderEpochEntries : supprime seulement les entrées d’époque ancienne', () => {
    const doc = newDoc()
    expect(dropOlderEpochEntries(doc)).toBe(0)
    setEpoch(doc, 1)
    pushRaw(doc, [entry('o1'), entry('c1', { epoch: 1 }), entry('o2'), entry('o3'), entry('c2', { epoch: 1 }), entry('o4')])
    expect(dropOlderEpochEntries(doc)).toBe(4)
    expect(getLookupLog(doc).toArray().map((raw) => (raw as { id: string }).id)).toEqual(['c1', 'c2'])
    expect(readLookupLogState(doc).olderEpoch).toBe(0)
  })
})

describe('suppressions refusées : entrées perdues et restauration', () => {
  it('lostLookupLogEntries : entrées préexistantes de l’époque courante seulement', () => {
    const doc = newDoc()
    doc.transact(() => setEpoch(doc, 1))
    pushRaw(doc, [entry('a', { epoch: 1 }), entry('old', { epoch: 0 }), entry('b', { epoch: 1 })])
    let lost: LookupLogEntry[] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => {
      lost = lostLookupLogEntries(doc, transaction)
    })
    doc.transact(() => {
      const log = getLookupLog(doc)
      log.delete(0, 2)
      log.push([entry('c', { epoch: 1 })])
      log.delete(log.length - 1, 1)
    })
    // `old` (époque ancienne) : suppression légitime. `c`, insérée et supprimée dans la même
    // transaction, n'était pas une entrée existante.
    expect(ids(lost)).toEqual(['a'])
    expect(ids(readLookupLog(doc))).toEqual(['b'])
  })

  it('lostLookupLogEntries : une purge (époque montée dans la même transaction) ne perd rien', () => {
    const doc = newDoc()
    getMetaMap(doc).set('adminId', 'user-admin')
    pushRaw(doc, [entry('a'), entry('b')])
    let lost: LookupLogEntry[] = [entry('marqueur')]
    doc.on('afterTransaction', (transaction: Y.Transaction) => {
      lost = lostLookupLogEntries(doc, transaction)
    })
    purgeLookupLog({ doc }, 'Admin')
    expect(lost).toEqual([])
  })

  it('lostLookupLogEntries : journal jamais déclaré → [] sans le créer', () => {
    const doc = new Y.Doc()
    let lost: LookupLogEntry[] = [entry('marqueur')]
    doc.on('afterTransaction', (transaction: Y.Transaction) => {
      lost = lostLookupLogEntries(doc, transaction)
    })
    doc.transact(() => getNodesMap(doc).set('n', new Y.Map()))
    expect(lost).toEqual([])
    expect(doc.share.has('lookupLog')).toBe(false)
  })

  it('lostLookupLogEntries : une copie forgée d’époque plus grande (999) supprimée par la purge n’est pas perdue', () => {
    // Seul l'admin fait monter l'époque : une entrée « d'époque 999 » est forgée. La compter
    // comme perdue ferait restaurer sa cible par les éditeurs honnêtes après la purge.
    const doc = newDoc()
    getMetaMap(doc).set('adminId', 'user-admin')
    pushRaw(doc, [entry('victime'), entry('victime', { epoch: 999 })])
    let lost: LookupLogEntry[] = [entry('marqueur')]
    doc.on('afterTransaction', (transaction: Y.Transaction) => {
      lost = lostLookupLogEntries(doc, transaction)
    })
    purgeLookupLog({ doc }, 'Admin')
    expect(readLookupLogEpoch(doc)).toBe(1)
    expect(getLookupLog(doc).length).toBe(0)
    expect(lost).toEqual([])
  })

  it('restauration : une entrée d’époque plus grande que la courante n’est jamais réinsérée', () => {
    const doc = newDoc()
    setEpoch(doc, 1)
    const lost = [entry('forgee', { epoch: 999 }), entry('courante', { epoch: 1 })]
    expect(ids(missingLookupLogEntries(doc, lost))).toEqual(['courante'])
    expect(restoreLookupLogEntries(doc, lost)).toBe(1)
    expect(getLookupLog(doc).toArray().map((raw) => (raw as { id: string }).id)).toEqual(['courante'])
  })

  it('restauration : seulement les entrées absentes, de l’époque courante, par copies (origine dédiée)', () => {
    const doc = newDoc()
    setEpoch(doc, 1)
    pushRaw(doc, [entry('present', { epoch: 1 }), entry('autre', { epoch: 1, target: 'copie_fausse' })])
    const origins: unknown[] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => origins.push(transaction.origin))
    const lost = [
      entry('present', { epoch: 1 }),
      entry('autre', { epoch: 1 }),
      entry('ancienne', { epoch: 0 }),
      entry('neuve', { epoch: 1 }),
      entry('neuve', { epoch: 1 })
    ]
    expect(ids(missingLookupLogEntries(doc, lost))).toEqual(['autre', 'neuve'])
    expect(restoreLookupLogEntries(doc, lost)).toBe(2)
    expect(origins).toEqual([LOOKUP_LOG_RESTORE_ORIGIN])
    // Une copie différente déjà présente ne remplace jamais l'originale : les deux, en conflit.
    const autre = readLookupLog(doc).filter((item) => item.id === 'autre')
    expect(autre).toHaveLength(2)
    expect(autre.every((item) => item.conflict === true)).toBe(true)
    expect(restoreLookupLogEntries(doc, lost)).toBe(0)
  })
})

// ——— Observation et surveillance des purges ———

describe('observeLookupLog', () => {
  it('prévient pour une entrée et pour la clé de purge, pas pour le titre ; désabonnement', () => {
    const doc = newDoc()
    const onChange = vi.fn()
    const stop = observeLookupLog(doc, onChange)
    pushRaw(doc, [entry('a')])
    expect(onChange).toHaveBeenCalledTimes(1)
    doc.transact(() => getMetaMap(doc).set('title', 'Titre'))
    expect(onChange).toHaveBeenCalledTimes(1)
    doc.transact(() => setEpoch(doc, 1))
    expect(onChange).toHaveBeenCalledTimes(2)
    stop()
    pushRaw(doc, [entry('b')])
    expect(onChange).toHaveBeenCalledTimes(2)
  })
})

describe('watchLookupLogPurge : compaction et entrées d’époque ancienne', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

  function watched(persistence: object | null): BoardHandle {
    const doc = newDoc()
    doc.transact(() => getMetaMap(doc).set('adminId', 'user-admin'))
    return { doc, persistence, whenLoaded: Promise.resolve() } as unknown as BoardHandle
  }

  it('époque montée par une purge : compaction (storeState(…, true)), une fois', async () => {
    const persistence = { tag: 'idb' }
    const handle = watched(persistence)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    // Purge reçue d'un autre poste (origine quelconque, pas la persistance).
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 1), { tag: 'room' })
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(storeStateMock).toHaveBeenCalledWith(persistence, true)
    stop()
  })

  it('époque lue au chargement du disque (origine = la persistance) : pas de compaction', async () => {
    const persistence = { tag: 'idb' }
    const handle = watched(persistence)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 3), persistence)
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    stop()
  })

  it('sans persistance, ou après désinstallation : rien ; un échec de storeState ne remonte pas', async () => {
    const solo = watched(null)
    const stopSolo = watchLookupLogPurge(solo, 'user-admin')
    purgeLookupLog(solo, 'Admin')
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    stopSolo()

    const handle = watched({ tag: 'idb' })
    storeStateMock.mockImplementation(() => Promise.reject(new Error('base fermée')))
    const stop = watchLookupLogPurge(handle, 'user-admin')
    purgeLookupLog(handle, 'Admin')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    stop()
    purgeLookupLog(handle, 'Admin')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
  })

  it('poste de l’admin : une entrée d’époque ancienne reçue est supprimée, puis compactée', async () => {
    const handle = watched({ tag: 'idb' })
    handle.doc.transact(() => setEpoch(handle.doc, 1))
    const stop = watchLookupLogPurge(handle, 'user-admin')
    await tick()
    storeStateMock.mockClear()
    pushRaw(handle.doc, [entry('hors-ligne', { epoch: 0 }), entry('courante', { epoch: 1 })])
    await tick()
    expect(getLookupLog(handle.doc).toArray().map((raw) => (raw as { id: string }).id)).toEqual(['courante'])
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    stop()
  })

  it('poste d’un éditeur : l’entrée d’époque ancienne reste (masquée), rien n’est supprimé', async () => {
    const handle = watched({ tag: 'idb' })
    handle.doc.transact(() => setEpoch(handle.doc, 1))
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    pushRaw(handle.doc, [entry('hors-ligne', { epoch: 0 })])
    await tick()
    expect(getLookupLog(handle.doc).length).toBe(1)
    expect(readLookupLog(handle.doc)).toEqual([])
    stop()
  })

  it('poste d’un éditeur : la suppression reçue d’une entrée d’époque ANCIENNE compacte ; pas celle d’une entrée courante', async () => {
    const persistence = { tag: 'idb' }
    const handle = watched(persistence)
    handle.doc.transact(() => setEpoch(handle.doc, 1))
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    pushRaw(handle.doc, [entry('disque', { epoch: 0 }), entry('hors-ligne', { epoch: 0 }), entry('courante', { epoch: 1 })])
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    // Entrée de l'époque courante supprimée (suppression refusée, puis restaurée) : rien.
    Y.applyUpdate(handle.doc, remoteUpdate(handle.doc, (other) => getLookupLog(other).delete(2, 1)), ROOM)
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    // Relue du disque (origine = la persistance) : pas une suppression neuve.
    Y.applyUpdate(handle.doc, remoteUpdate(handle.doc, (other) => getLookupLog(other).delete(0, 1)), persistence)
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    // Supprimée par l'admin, reçue : l'ajout brut (cible comprise) est encore dans la base.
    Y.applyUpdate(handle.doc, remoteUpdate(handle.doc, (other) => getLookupLog(other).delete(0, 1)), ROOM)
    await tick()
    expect(getLookupLog(handle.doc).length).toBe(0)
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(storeStateMock).toHaveBeenCalledWith(persistence, true)
    stop()
  })

  it('tableau jamais purgé : rien à rattraper au montage', async () => {
    const persistence = idbWithStore()
    const stop = watchLookupLogPurge(watched(persistence), 'user-editor')
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    expect(persistence.values.size).toBe(0)
    stop()
  })

  it('purge appliquée avant le montage : compactée au montage, une fois ; l’époque est retenue dans la base', async () => {
    const persistence = idbWithStore()
    const handle = watched(persistence)
    // Reçue d'un pair pendant le chargement, avant que BoardView monte le veilleur.
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 2), ROOM)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(storeStateMock).toHaveBeenCalledWith(persistence, true)
    expect(persistence.values.get(COMPACTED_EPOCH_KEY)).toBe(2)
    stop()
    // Tableau rouvert : la compaction est faite, rien à rattraper.
    const again = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    again()
  })

  it('compaction interrompue (tableau fermé avant, ou storeState en échec) : rattrapée à la réouverture', async () => {
    const persistence = idbWithStore()
    const handle = watched(persistence)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 1), ROOM)
    stop() // fermé avant le tour suivant
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    // Réouverture : storeState échoue, l'époque n'est pas retenue.
    storeStateMock.mockImplementation(() => Promise.reject(new Error('base fermée')))
    const second = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(persistence.values.has(COMPACTED_EPOCH_KEY)).toBe(false)
    second()
    // Réouverture suivante : compactée, puis retenue.
    storeStateMock.mockImplementation(() => Promise.resolve())
    const third = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(2)
    expect(persistence.values.get(COMPACTED_EPOCH_KEY)).toBe(1)
    third()
  })

  it('compactions espacées de 30 s : 20 suppressions d’entrées anciennes en 20 tours, 2 compactions, la dernière après la dernière suppression', async () => {
    vi.useFakeTimers()
    const persistence = idbWithStore()
    const handle = compactedWithOlder(persistence, 20)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await vi.advanceTimersByTimeAsync(10)
    expect(storeStateMock).not.toHaveBeenCalled()
    // Un client modifié insère puis supprime, ou fait révoquer, des entrées d'époque 0.
    for (let index = 0; index < 20; index++) {
      deleteFirstFromRoom(handle.doc)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(getLookupLog(handle.doc).length).toBe(0)
    // La première tout de suite ; les 19 autres attendent la fin du délai.
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(persistence.values.has(COMPACTED_EPOCH_KEY)).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(storeStateMock).toHaveBeenCalledTimes(2)
    expect(persistence.values.get(COMPACTED_EPOCH_KEY)).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(storeStateMock).toHaveBeenCalledTimes(2)
    stop()
  })

  it('délai : une purge sans compaction récente est compactée au tour suivant, sinon à la fin du délai ; désinstallé, plus rien', async () => {
    vi.useFakeTimers()
    const handle = watched({ tag: 'idb' })
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await vi.advanceTimersByTimeAsync(10)
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 1), ROOM)
    await vi.advanceTimersByTimeAsync(10)
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    // 10 s plus tard : attend la fin du délai, 30 s après la précédente.
    await vi.advanceTimersByTimeAsync(10_000)
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 2), ROOM)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(storeStateMock).toHaveBeenCalledTimes(2)
    // Longtemps après : au tour suivant.
    await vi.advanceTimersByTimeAsync(60_000)
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 3), ROOM)
    await vi.advanceTimersByTimeAsync(10)
    expect(storeStateMock).toHaveBeenCalledTimes(3)
    // Purge pendant le délai, puis désinstallation : le minuteur est annulé.
    Y.applyUpdate(handle.doc, purgeUpdate(handle.doc, 4), ROOM)
    await vi.advanceTimersByTimeAsync(10)
    stop()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(storeStateMock).toHaveBeenCalledTimes(3)
  })

  it('entrée d’époque ancienne supprimée, tableau fermé avant la compaction : la clé est invalidée, rattrapée à la réouverture', async () => {
    const persistence = idbWithStore()
    const handle = compactedWithOlder(persistence, 1)
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    deleteFirstFromRoom(handle.doc)
    stop() // fermé avant le tour suivant
    await tick()
    expect(storeStateMock).not.toHaveBeenCalled()
    expect(persistence.values.has(COMPACTED_EPOCH_KEY)).toBe(false)
    const again = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1)
    expect(persistence.values.get(COMPACTED_EPOCH_KEY)).toBe(1)
    again()
  })

  it('entrée d’époque ancienne supprimée PENDANT une compaction : la clé n’est pas réécrite, rattrapée à la réouverture', async () => {
    const persistence = idbWithStore()
    const handle = compactedWithOlder(persistence, 2)
    let finish: () => void = () => undefined
    storeStateMock.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const stop = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    deleteFirstFromRoom(handle.doc)
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(1) // en cours
    // Seconde suppression pendant la compaction : elle n'y est peut-être pas.
    deleteFirstFromRoom(handle.doc)
    finish()
    await tick()
    expect(persistence.values.has(COMPACTED_EPOCH_KEY)).toBe(false)
    stop() // fermé pendant le délai : la compaction différée n'a pas lieu
    storeStateMock.mockImplementation(() => Promise.resolve())
    const again = watchLookupLogPurge(handle, 'user-editor')
    await tick()
    expect(storeStateMock).toHaveBeenCalledTimes(2)
    expect(persistence.values.get(COMPACTED_EPOCH_KEY)).toBe(1)
    again()
  })
})

const ROOM = { tag: 'room' }
/** Clé du magasin `custom` de y-indexeddb où le veilleur retient l'époque compactée. */
const COMPACTED_EPOCH_KEY = 'cosint.lookupLogCompactedEpoch'

/** Fausse persistance avec le magasin `custom` de y-indexeddb (`get`, `set`, `del`). */
function idbWithStore(): {
  tag: string
  values: Map<string, unknown>
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<unknown>
  del: (key: string) => Promise<undefined>
} {
  const values = new Map<string, unknown>()
  return {
    tag: 'idb',
    values,
    get: (key) => Promise.resolve(values.get(key)),
    set: (key, value) => {
      values.set(key, value)
      return Promise.resolve(value)
    },
    del: (key) => {
      values.delete(key)
      return Promise.resolve(undefined)
    }
  }
}

/** Tableau à l'époque 1 déjà compactée (clé retenue), avec des entrées d'époque 0 (hors ligne). */
function compactedWithOlder(persistence: ReturnType<typeof idbWithStore>, count: number): BoardHandle {
  const doc = newDoc()
  doc.transact(() => {
    getMetaMap(doc).set('adminId', 'user-admin')
    setEpoch(doc, 1)
  })
  persistence.values.set(COMPACTED_EPOCH_KEY, 1)
  pushRaw(doc, Array.from({ length: count }, (_, index) => entry(`hors-ligne-${index}`, { epoch: 0 })))
  return { doc, persistence, whenLoaded: Promise.resolve() } as unknown as BoardHandle
}

/** Suppression, reçue d'un autre poste, de la première entrée du journal. */
function deleteFirstFromRoom(doc: Y.Doc): void {
  Y.applyUpdate(doc, remoteUpdate(doc, (other) => getLookupLog(other).delete(0, 1)), ROOM)
}

/** Mise à jour d'un autre poste : `change` appliqué à une copie de l'état de `doc`. */
function remoteUpdate(doc: Y.Doc, change: (other: Y.Doc) => void): Uint8Array {
  const other = new Y.Doc()
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
  const before = Y.encodeStateVector(other)
  other.transact(() => change(other))
  return Y.encodeStateAsUpdate(other, before)
}

/** Mise à jour d'un autre poste qui pose la clé de purge à `epoch` (sur l'état de `doc`). */
function purgeUpdate(doc: Y.Doc, epoch: number): Uint8Array {
  const other = new Y.Doc()
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
  const before = Y.encodeStateVector(other)
  setEpoch(other, epoch)
  return Y.encodeStateAsUpdate(other, before)
}

// ——— Réglage : phrase d'information ———

describe('réglage lookupLogNoticeSeen', () => {
  it('la version des réglages reste 11 ; valeur par défaut 0 ; version du texte ≥ 1', () => {
    expect(useSettings.persist.getOptions().version).toBe(11)
    expect(useSettings.getState().lookupLogNoticeSeen).toBe(0)
    expect(LOOKUP_LOG_NOTICE_VERSION).toBeGreaterThanOrEqual(1)
  })

  it('setLookupLogNoticeSeen : entier ≥ 0, sinon 0', () => {
    useSettings.getState().setLookupLogNoticeSeen(LOOKUP_LOG_NOTICE_VERSION)
    expect(useSettings.getState().lookupLogNoticeSeen).toBe(LOOKUP_LOG_NOTICE_VERSION)
    useSettings.getState().setLookupLogNoticeSeen(Number.NaN)
    expect(useSettings.getState().lookupLogNoticeSeen).toBe(0)
    useSettings.getState().setLookupLogNoticeSeen(-1)
    expect(useSettings.getState().lookupLogNoticeSeen).toBe(0)
    for (const raw of [undefined, null, '1', 1.5, -3, true, { v: 1 }]) {
      expect(sanitizeLookupLogNoticeSeen(raw), JSON.stringify(raw)).toBe(0)
    }
    expect(sanitizeLookupLogNoticeSeen(2)).toBe(2)
  })

  it('migrate et merge : absent ou abîmé → 0 ; valeur valide gardée', () => {
    const { merge, migrate } = useSettings.persist.getOptions()
    const current = useSettings.getState()
    expect(merge!({ theme: 'light' }, current).lookupLogNoticeSeen).toBe(0)
    expect(merge!({ lookupLogNoticeSeen: 1 }, current).lookupLogNoticeSeen).toBe(1)
    expect(merge!({ lookupLogNoticeSeen: -1 }, current).lookupLogNoticeSeen).toBe(0)
    expect(merge!({ lookupLogNoticeSeen: '1' }, current).lookupLogNoticeSeen).toBe(0)
    expect(merge!(undefined, current).lookupLogNoticeSeen).toBe(0)
    const old = migrate!({ theme: 'dark' }, 10) as { lookupLogNoticeSeen: number; theme: string }
    expect(old.lookupLogNoticeSeen).toBe(0)
    expect(old.theme).toBe('dark')
    expect((migrate!({ lookupLogNoticeSeen: 1 }, 11) as { lookupLogNoticeSeen: number }).lookupLogNoticeSeen).toBe(1)
    expect((migrate!({ lookupLogNoticeSeen: 1.5 }, 11) as { lookupLogNoticeSeen: number }).lookupLogNoticeSeen).toBe(0)
  })
})
