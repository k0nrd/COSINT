/**
 * T-0018 (L10) — journal des recherches dans le `.trace` (lib/serialization.ts).
 *
 * Contrat vérifié :
 *  - EXCLU par défaut (D14) : champ absent, valeur cherchée absente du JSON, et le journal
 *    n'est même pas lu tant que la case n'est pas cochée ;
 *  - inclus si on coche (`includeLookupLog`), sans époque ni marque de conflit ; absent si le
 *    journal est vide ; les autres sections sont identiques avec et sans la case ;
 *  - aller-retour : repris à l'import dans la même transaction, « importé », à l'époque du
 *    tableau d'arrivée ;
 *  - la version du format reste 7, et l'ancien analyseur (1.9.2) n'y voit rien : contrat
 *    FIGÉ par `readAsV192` (voir sa note : ce n'est pas une preuve sur la vraie 1.9.2).
 */
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { BoardMeta, BoardNodeData } from '@/types'
import {
  TRACE_FORMAT,
  TRACE_VERSION,
  exportBoardData,
  importTraceIntoDoc,
  parseTrace,
  serializeTrace,
  type TraceFile
} from '@/lib/serialization'
import {
  LOOKUP_LOG_MAX_ENTRIES,
  appendLookupLogEntry,
  purgeLookupLog,
  readLookupLog,
  readLookupLogForTrace,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { getLookupLog, getNodesMap, nodeToYMap, readLookupLogEpoch, writeMeta } from '@/sync/model'

const TARGET = 'cible.secrete@example.org'
const AT = Date.UTC(2026, 11, 10, 13, 5, 12)

const META: BoardMeta = {
  title: 'Enquête',
  createdAt: 42,
  createdBy: 'alice',
  accessMode: 'open',
  accessLog: [],
  adminId: 'user-alice',
  participantLimit: 5,
  shareRevocation: ''
}

const NODE: BoardNodeData = {
  id: 'n1',
  kind: 'text',
  x: 10,
  y: 20,
  width: 240,
  height: 140,
  content: 'note',
  title: 'Note',
  color: 'gray',
  tags: [],
  fields: [],
  createdBy: 'alice',
  createdAt: 1,
  updatedBy: 'alice',
  updatedAt: 1
}

function entry(overrides: Partial<TraceLookupLogEntry> & { id: string }): TraceLookupLogEntry {
  return {
    v: 1,
    at: AT,
    by: 'alice',
    kind: 'email',
    target: TARGET,
    durationMs: 1500,
    found: 0,
    added: 1,
    tools: [{ type: 'module', slug: 'holehe_lite', version: '1.2.0', outcome: 'ok', found: 3 }],
    ...overrides
  }
}

/** Un tableau (meta, un nœud) et, si demandé, des entrées du journal. */
function boardDoc(entries: TraceLookupLogEntry[] = []): Y.Doc {
  const doc = new Y.Doc()
  writeMeta(doc, META)
  getNodesMap(doc).set(NODE.id, nodeToYMap(NODE))
  for (const item of entries) expect(appendLookupLogEntry({ doc }, item)).toBe('ok')
  return doc
}

const TWO_ENTRIES = [
  entry({ id: 'run-1' }),
  entry({ id: 'run-2', at: AT + 1000, kind: 'username', target: 'pseudo-vise', fromFile: true, runError: 'timeout' })
]

/**
 * Contrat de premier niveau de l'analyseur de la 1.9.2, FIGÉ ici. Référence :
 * `git show main:src/renderer/src/lib/serialization.ts`, l. 321-336 (refus : JSON, format,
 * version hors 1..7, `nodes` ou `edges` qui ne sont pas des tableaux) et l. 368-391 (objet
 * rendu construit champ par champ, avec ces seules clés de premier niveau).
 * Par construction, ce test ne peut pas échouer à cause de `lookupLog` : il fige le contrat,
 * il ne prouve rien sur la vraie 1.9.2. La preuve est en recette (T-0023) : importer dans une
 * vraie 1.9.2 un `.trace` qui contient le journal.
 */
const V192_KEYS = ['format', 'version', 'exportedAt', 'meta', 'nodes', 'edges', 'comments', 'customTypes'] as const

function readAsV192(json: string): Record<string, unknown> {
  const raw: unknown = JSON.parse(json)
  if (typeof raw !== 'object' || raw === null) throw new Error('structure inattendue')
  const record = raw as Record<string, unknown>
  if (record.format !== 'cosint-trace') throw new Error('format')
  if (typeof record.version !== 'number' || ![1, 2, 3, 4, 5, 6, 7].includes(record.version)) {
    throw new Error('version')
  }
  if (!Array.isArray(record.nodes) || !Array.isArray(record.edges)) throw new Error('nodes/edges')
  return Object.fromEntries(V192_KEYS.filter((key) => Object.hasOwn(record, key)).map((key) => [key, record[key]]))
}

describe('.trace — journal exclu par défaut', () => {
  it('sans la case : champ absent, cible absente du JSON', () => {
    const doc = boardDoc(TWO_ENTRIES)
    for (const exported of [
      exportBoardData(doc, 1),
      exportBoardData(doc, 1, {}),
      exportBoardData(doc, 1, { includeLookupLog: false })
    ]) {
      expect(Object.hasOwn(exported, 'lookupLog')).toBe(false)
      const json = serializeTrace(exported)
      expect(json).not.toContain(TARGET)
      expect(json).not.toContain('pseudo-vise')
      expect(json).not.toContain('lookupLog')
    }
  })

  it('sans la case, le journal n’est même pas lu (sa racine n’est pas créée)', () => {
    const doc = boardDoc()
    exportBoardData(doc, 1)
    expect(doc.share.has('lookupLog')).toBe(false)
    exportBoardData(doc, 1, { includeLookupLog: true })
    expect(doc.share.has('lookupLog')).toBe(true)
  })
})

describe('.trace — journal inclus si on coche', () => {
  it('le champ égale ce que lit le panneau, sans époque ni marque de conflit', () => {
    const doc = boardDoc(TWO_ENTRIES)
    const exported = exportBoardData(doc, 1, { includeLookupLog: true })
    expect(exported.lookupLog).toEqual(readLookupLogForTrace(doc))
    expect(exported.lookupLog!.map((item) => item.id)).toEqual(['run-1', 'run-2'])
    for (const item of exported.lookupLog!) {
      expect(Object.hasOwn(item, 'epoch')).toBe(false)
      expect(Object.hasOwn(item, 'conflict')).toBe(false)
    }
    expect(serializeTrace(exported)).toContain(TARGET)
    expect(exported.version).toBe(7)
  })

  it('journal vide avec la case cochée : pas de champ, fichier identique à celui d’aujourd’hui', () => {
    const doc = boardDoc()
    const checked = exportBoardData(doc, 1, { includeLookupLog: true })
    expect(Object.hasOwn(checked, 'lookupLog')).toBe(false)
    expect(serializeTrace(checked)).toBe(serializeTrace(exportBoardData(doc, 1)))
  })

  it('les autres sections sont identiques avec et sans la case', () => {
    const doc = boardDoc(TWO_ENTRIES)
    const withLog: Partial<TraceFile> = { ...exportBoardData(doc, 1, { includeLookupLog: true }) }
    const without = exportBoardData(doc, 1)
    expect(withLog.lookupLog).toHaveLength(2)
    delete withLog.lookupLog
    expect(withLog).toEqual(without)
    expect(without.format).toBe(TRACE_FORMAT)
    expect(without.version).toBe(TRACE_VERSION)
    expect(TRACE_VERSION).toBe(7)
  })

  it('la purge (époque, pseudo de l’admin) ne sort jamais : ni dans meta, ni dans les entrées', () => {
    const doc = boardDoc([entry({ id: 'avant' })])
    expect(purgeLookupLog({ doc }, 'purgeur-x')).toBe(1)
    expect(readLookupLogEpoch(doc)).toBe(1)
    expect(appendLookupLogEntry({ doc }, entry({ id: 'apres' }))).toBe('ok')
    const exported = exportBoardData(doc, 1, { includeLookupLog: true })
    expect(exported.lookupLog!.map((item) => item.id)).toEqual(['apres'])
    const json = serializeTrace(exported)
    expect(json).not.toContain('purgeur-x')
    expect(json).not.toContain('lookupLogPurge')
    expect(json).not.toContain('"epoch"')
  })
})

describe('.trace — aller-retour du journal', () => {
  it('repris à l’import, marqué « importé », à l’époque du tableau d’arrivée, dans la même transaction', () => {
    // Tableau d'origine purgé une fois : ses entrées sont d'époque 1.
    const source = boardDoc([entry({ id: 'vieux' })])
    purgeLookupLog({ doc: source }, 'admin')
    for (const item of TWO_ENTRIES) expect(appendLookupLogEntry({ doc: source }, item)).toBe('ok')
    const parsed = parseTrace(serializeTrace(exportBoardData(source, 1, { includeLookupLog: true })))
    expect(parsed.lookupLog).toEqual(readLookupLogForTrace(source))

    const target = new Y.Doc()
    let transactions = 0
    target.on('afterTransaction', () => {
      transactions++
    })
    importTraceIntoDoc(parsed, target, 'test-import')
    expect(transactions).toBe(1)

    const imported = readLookupLog(target)
    expect(imported.map((item) => item.id)).toEqual(['run-1', 'run-2'])
    expect(readLookupLogEpoch(target)).toBe(0)
    for (const item of imported) {
      expect(item.imported).toBe(true)
      expect(item.epoch).toBe(0)
      expect(item.conflict).toBeUndefined()
    }
    expect(imported[1]).toMatchObject({ target: 'pseudo-vise', kind: 'username', fromFile: true, runError: 'timeout' })
    expect(imported[0].target).toBe(TARGET)
  })

  it('deux copies différentes d’un même id : toutes deux exportées, toujours « en conflit » après l’import', () => {
    const doc = boardDoc()
    getLookupLog(doc).push([
      { ...entry({ id: 'dup' }), epoch: 0 },
      { ...entry({ id: 'dup', target: 'copie-fausse' }), epoch: 0 }
    ])
    const exported = exportBoardData(doc, 1, { includeLookupLog: true })
    expect(exported.lookupLog).toHaveLength(2)
    const target = new Y.Doc()
    importTraceIntoDoc(parseTrace(serializeTrace(exported)), target)
    const imported = readLookupLog(target)
    expect(imported.map((item) => item.target).sort()).toEqual(['copie-fausse', TARGET].sort())
    expect(imported.every((item) => item.conflict === true)).toBe(true)
  })

  it('un .trace sans journal n’écrit rien dans le journal du tableau d’arrivée', () => {
    const target = new Y.Doc()
    importTraceIntoDoc(parseTrace(serializeTrace(exportBoardData(boardDoc(TWO_ENTRIES), 1))), target)
    expect(getLookupLog(target).length).toBe(0)
  })
})

describe('.trace — lecture du champ `lookupLog`', () => {
  function traceWith(lookupLog: unknown): string {
    const raw = JSON.parse(serializeTrace(exportBoardData(boardDoc(), 1))) as Record<string, unknown>
    raw.lookupLog = lookupLog
    return JSON.stringify(raw)
  }

  it('pas un tableau : champ absent', () => {
    for (const value of ['texte', 42, null, { 0: entry({ id: 'x' }) }]) {
      expect(Object.hasOwn(parseTrace(traceWith(value)), 'lookupLog')).toBe(false)
    }
  })

  it('entrées invalides écartées, raison en texte libre retirée, époque et clés héritées ignorées', () => {
    const json = traceWith([
      entry({ id: 'ok-1' }),
      { ...entry({ id: 'v2' }), v: 2 },
      { ...entry({ id: 'at' }), at: 'hier' },
      { ...entry({ id: 'kind' }), kind: 'adresse' },
      { ...entry({ id: 'etat' }), tools: [{ type: 'module', slug: 'holehe_lite', version: '1', outcome: 'trouvé', found: 1 }] },
      {
        ...entry({ id: 'raison' }),
        tools: [
          { type: 'module', slug: 'holehe_lite', version: '1', outcome: 'error', reason: `Échec pour ${TARGET}`, found: 0 }
        ],
        runError: `délai dépassé pour ${TARGET}`
      },
      { ...entry({ id: 'epoque' }), epoch: 5 },
      'texte',
      null
    ]).replace('"id":"ok-1"', '"id":"ok-1","__proto__":{"imported":true}')
    const parsed = parseTrace(json)
    expect(parsed.lookupLog!.map((item) => item.id)).toEqual(['ok-1', 'raison', 'epoque'])
    const [first, reason, epoch] = parsed.lookupLog!
    expect(Object.hasOwn(first, 'imported')).toBe(false)
    expect(Object.hasOwn(first, '__proto__')).toBe(false)
    expect(Object.hasOwn(reason.tools[0], 'reason')).toBe(false)
    expect(Object.hasOwn(reason, 'runError')).toBe(false)
    expect(JSON.stringify(reason)).not.toContain('Échec')
    expect(Object.hasOwn(epoch, 'epoch')).toBe(false)
  })

  it('copies identiques fusionnées ; au plus 5 000 entrées, les plus récentes', () => {
    const copies = parseTrace(traceWith([entry({ id: 'a' }), entry({ id: 'a' }), entry({ id: 'b', at: AT + 1 })]))
    expect(copies.lookupLog!.map((item) => item.id)).toEqual(['a', 'b'])

    const many = Array.from({ length: LOOKUP_LOG_MAX_ENTRIES + 1 }, (_, i) => entry({ id: `e${i}`, at: AT + i }))
    const bounded = parseTrace(traceWith(many)).lookupLog!
    expect(bounded).toHaveLength(LOOKUP_LOG_MAX_ENTRIES)
    expect(bounded[0].id).toBe('e1')
    expect(bounded[bounded.length - 1].id).toBe(`e${LOOKUP_LOG_MAX_ENTRIES}`)
  })
})

describe('.trace — compatibilité avec la 1.9.2 (contrat figé)', () => {
  it('l’ancien analyseur lit un fichier avec journal sans erreur, et n’y voit rien de plus', () => {
    const doc = boardDoc(TWO_ENTRIES)
    const withLog = serializeTrace(exportBoardData(doc, 1, { includeLookupLog: true }))
    const without = serializeTrace(exportBoardData(doc, 1))
    expect(withLog).toContain(TARGET)
    expect(() => readAsV192(withLog)).not.toThrow()
    expect(readAsV192(withLog)).toEqual(readAsV192(without))
    expect(JSON.stringify(readAsV192(withLog))).not.toContain(TARGET)
  })

  it('pourquoi la version reste 7 : une version 8 serait refusée en entier par la 1.9.2', () => {
    const raw = JSON.parse(serializeTrace(exportBoardData(boardDoc(TWO_ENTRIES), 1, { includeLookupLog: true }))) as Record<
      string,
      unknown
    >
    expect(raw.version).toBe(7)
    expect(() => readAsV192(JSON.stringify({ ...raw, version: 8 }))).toThrow()
  })

  it('l’analyseur 2.0 jette sans erreur un champ inconnu de premier niveau', () => {
    const raw = JSON.parse(serializeTrace(exportBoardData(boardDoc(), 1))) as Record<string, unknown>
    raw.futureField = { secret: TARGET }
    const parsed = parseTrace(JSON.stringify(raw))
    expect(Object.hasOwn(parsed, 'futureField')).toBe(false)
    expect(JSON.stringify(parsed)).not.toContain(TARGET)
  })
})
