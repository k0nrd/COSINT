/**
 * T-0018 (L10, lot A) — garde de réception corrigée et journal des recherches.
 *
 * Toutes les mises à jour reçues sont appliquées avec une origine `Room`, comme le fait
 * y-webrtc (`readSyncMessage(…, room)`), jamais avec le provider seul : c'est le chemin de
 * production, que les tests de tests/roles.test.ts ne prenaient pas.
 *
 * Couvre : les trois correctifs de la garde (origine `Room`, rôle jugé sur l'état d'avant,
 * pile du gardien vidée après sa révocation), la cible `lookup-log`, la clé de purge réservée
 * à l'admin, les suppressions d'entrées refusées puis restaurées par un seul poste d'abord,
 * la purge par époque (y compris reçue en partie), et le poste de l'admin qui efface les
 * entrées d'époque ancienne. Relecture du 10/12 : garde posée après l'effacement de adminId,
 * valeur « à l'identique » jamais tenue pour un type Yjs, transaction à plusieurs auteurs
 * connus, minuteurs annulés à la désinstallation. Les boucles de révocations : roleGuardLoops.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Room } from 'y-webrtc'
import type { BoardHandle } from '@/sync/BoardDoc'
import { installRoleGuard, isRemoteOrigin, permitsWrite, transactionTargets } from '@/sync/roleGuard'
import {
  effectiveRole,
  getLookupLog,
  getMetaMap,
  getNodesMap,
  getRolesMap,
  isExcluded,
  LOOKUP_LOG_PURGE_KEY,
  readLookupLogEpoch
} from '@/sync/model'
import { createNode, setAccessMode, transferAdmin } from '@/sync/boardOps'
import {
  appendLookupLogEntry,
  LOOKUP_LOG_RESTORE_ORIGIN,
  purgeLookupLog,
  readLookupLog,
  readLookupLogState,
  watchLookupLogPurge,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'

const ADMIN = 'user-admin'
const EDITOR = 'user-editor'
const EDITOR2 = 'user-editor-2'
const MALLORY = 'user-mallory'
const VISITOR = 'user-visitor'

/** Origine d'une mise à jour reçue : l'objet `Room` de y-webrtc, rattaché au provider. */
function roomOrigin(provider: object): object {
  return Object.assign(Object.create(Room.prototype) as object, { provider })
}

function sampleEntry(id: string, target = 'alice_cible'): TraceLookupLogEntry {
  return {
    v: 1,
    id,
    at: 1_765_000_000_000,
    by: 'Bob',
    kind: 'username',
    target,
    durationMs: 1200,
    found: 2,
    added: 1,
    tools: [{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 2 }]
  }
}

interface Peer {
  userId: string
  doc: Y.Doc
  provider: object
  room: object
  handle: BoardHandle
  uninstall: () => void
  /** Révocations faites par la garde de ce poste (transactions d'origine UndoManager). */
  revocations: number
  /** Copies insérées par la restauration du journal. */
  restores: number
  /** Le gardien de ce poste, vu comme origine de sa première révocation. */
  guard: Y.UndoManager | null
}

interface NetOptions {
  /** Postes qui portent la garde (par défaut : tous). Un poste non gardé = client modifié. */
  guarded?: string[]
  /** clientID imposés (ordre de restauration). */
  clientIds?: number[]
  /** Politique posée avant toute garde (admin, rôles) et entrées de départ. */
  policy?: (doc: Y.Doc) => void
}

/**
 * Réseau en mémoire : chaque mise à jour d'un poste est appliquée à tous les autres avec
 * l'origine `Room` du poste qui la reçoit (y-webrtc relaie tout ; un doublon ne change rien).
 */
function makeNet(userIds: string[], options: NetOptions = {}): {
  peers: Peer[]
  byUser: (userId: string) => Peer
  setLinked: (value: boolean) => void
} {
  let linked = true
  let total = 0
  const seed = new Y.Doc()
  getLookupLog(seed)
  options.policy?.(seed)
  const seedState = Y.encodeStateAsUpdate(seed)
  const peers: Peer[] = userIds.map((userId, index) => {
    const doc = new Y.Doc()
    if (options.clientIds) doc.clientID = options.clientIds[index]
    getLookupLog(doc) // comme openBoard : racine déclarée avant toute mise à jour
    Y.applyUpdate(doc, seedState)
    const provider = { tag: `provider-${userId}` }
    return {
      userId,
      doc,
      provider,
      room: roomOrigin(provider),
      handle: null as unknown as BoardHandle,
      uninstall: () => undefined,
      revocations: 0,
      restores: 0,
      guard: null
    }
  })
  const states = new Map(peers.map((peer) => [peer.doc.clientID, { user: { id: peer.userId } }]))
  for (const peer of peers) {
    const awareness = { clientID: peer.doc.clientID, getStates: () => states }
    peer.handle = {
      doc: peer.doc,
      provider: peer.provider,
      awareness,
      localOrigin: { source: 'cosint-local' },
      persistence: null,
      whenLoaded: Promise.resolve()
    } as unknown as BoardHandle
    peer.doc.on('afterTransaction', (transaction: Y.Transaction) => {
      if (transaction.origin instanceof Y.UndoManager) {
        peer.revocations++
        peer.guard ??= transaction.origin
      }
      if (transaction.origin === LOOKUP_LOG_RESTORE_ORIGIN) peer.restores++
    })
    if (!options.guarded || options.guarded.includes(peer.userId)) {
      peer.uninstall = installRoleGuard(peer.handle, peer.userId)
    }
  }
  for (const peer of peers) {
    peer.doc.on('update', (update: Uint8Array) => {
      if (!linked) return
      // Coupe-circuit : une boucle de révocations ne bloque pas la suite de tests.
      if (++total > 2000) return
      for (const other of peers) {
        if (other !== peer) Y.applyUpdate(other.doc, update, other.room)
      }
    })
  }
  return {
    peers,
    byUser: (userId) => peers.find((peer) => peer.userId === userId)!,
    setLinked: (value) => {
      linked = value
    }
  }
}

/**
 * Réseau à files d'attente, à poser sur un réseau `makeNet` coupé (`setLinked(false)`) :
 * chaque poste met ses mises à jour en file (y compris celles qu'il relaie, comme y-webrtc),
 * et `flush` les distribue dans l'ordre d'émission de chaque poste (FIFO par lien, comme un
 * canal WebRTC), jusqu'à ce que plus rien ne circule.
 */
function queuedNet(peers: Peer[]): { flush: () => void } {
  const outbox = new Map<Peer, Uint8Array[]>(peers.map((peer) => [peer, []]))
  for (const peer of peers) peer.doc.on('update', (update: Uint8Array) => outbox.get(peer)!.push(update))
  return {
    flush: () => {
      let sent = 0
      let moved = true
      while (moved) {
        moved = false
        for (const sender of peers) {
          const box = outbox.get(sender)!
          while (box.length > 0) {
            const update = box.shift()!
            moved = true
            // Coupe-circuit : une boucle de révocations ne bloque pas la suite de tests.
            if (++sent > 2000) return
            for (const receiver of peers) {
              if (receiver !== sender) Y.applyUpdate(receiver.doc, update, receiver.room)
            }
          }
        }
      }
    }
  }
}

/** Politique ordinaire : un admin, un visiteur déclaré ; les autres sont éditeurs (défaut). */
function basePolicy(doc: Y.Doc): void {
  getMetaMap(doc).set('adminId', ADMIN)
  getMetaMap(doc).set('accessMode', 'approval')
  getRolesMap(doc).set(VISITOR, 'visitor')
}

/** Politique + trois entrées de l'époque 0. */
function policyWithEntries(doc: Y.Doc): void {
  basePolicy(doc)
  getLookupLog(doc).push(['r1', 'r2', 'r3'].map((id) => ({ ...sampleEntry(id), epoch: 0 })))
}

const ids = (doc: Y.Doc): string[] => readLookupLog(doc).map((entry) => entry.id).sort()
const text = (update: Uint8Array): string => new TextDecoder('utf-8', { fatal: false }).decode(update)

afterEach(() => {
  vi.useRealTimers()
})

describe('garde — fonctions pures', () => {
  it('lookup-log : éditeur et admin oui, visiteur non', () => {
    expect(permitsWrite('admin', 'lookup-log')).toBe(true)
    expect(permitsWrite('editor', 'lookup-log')).toBe(true)
    expect(permitsWrite('visitor', 'lookup-log')).toBe(false)
  })

  it('transactionTargets : une entrée → lookup-log ; la clé de purge → meta-sharing', () => {
    const doc = new Y.Doc()
    getLookupLog(doc)
    const seen: string[][] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => seen.push(transactionTargets(doc, transaction)))
    doc.transact(() => getLookupLog(doc).push([{ ...sampleEntry('a'), epoch: 0 }]))
    expect(seen.at(-1)).toEqual(['lookup-log'])
    doc.transact(() => getMetaMap(doc).set(LOOKUP_LOG_PURGE_KEY, { epoch: 1, at: 1, by: 'A', count: 0 }))
    expect(seen.at(-1)).toEqual(['meta-sharing'])
    doc.transact(() => getMetaMap(doc).set('title', 'Titre'))
    expect(seen.at(-1)).toEqual(['meta-title'])
  })

  it('transactionTargets ne crée jamais la racine du journal (aucune transaction de plus)', () => {
    const doc = new Y.Doc()
    const seen: string[][] = []
    doc.on('afterTransaction', (transaction: Y.Transaction) => seen.push(transactionTargets(doc, transaction)))
    doc.transact(() => getNodesMap(doc).set('n', new Y.Map()))
    expect(seen).toEqual([['nodes']])
    expect(doc.share.has('lookupLog')).toBe(false)
  })

  it('isRemoteOrigin : le provider, ou la Room de CE provider ; rien d’autre', () => {
    const provider = { tag: 'p' }
    expect(isRemoteOrigin(provider, provider)).toBe(true)
    expect(isRemoteOrigin(roomOrigin(provider), provider)).toBe(true)
    expect(isRemoteOrigin(roomOrigin({ tag: 'autre' }), provider)).toBe(false)
    expect(isRemoteOrigin({ source: 'cosint-local' }, provider)).toBe(false)
    expect(isRemoteOrigin(null, provider)).toBe(false)
    expect(isRemoteOrigin(null, null)).toBe(false)
    expect(isRemoteOrigin(undefined, undefined)).toBe(false)
  })
})

describe('garde — origine réelle (Room)', () => {
  it('un nœud écrit par un VISITEUR est révoqué (échoue sans le correctif d’origine)', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const visitor = net.byUser(VISITOR)
    createNode(visitor.handle, { kind: 'text', x: 0, y: 0, content: 'interdit' }, 'V')
    expect(getNodesMap(net.byUser(EDITOR).doc).size).toBe(0)
    // La révocation revient aussi chez le visiteur.
    expect(getNodesMap(visitor.doc).size).toBe(0)
    expect(net.byUser(EDITOR).revocations).toBe(1)
  })

  it('un nœud écrit par un ÉDITEUR est accepté', () => {
    const net = makeNet([ADMIN, EDITOR], { guarded: [ADMIN], policy: basePolicy })
    createNode(net.byUser(EDITOR).handle, { kind: 'text', x: 0, y: 0, content: 'permis' }, 'E')
    expect(getNodesMap(net.byUser(ADMIN).doc).size).toBe(1)
    expect(net.byUser(ADMIN).revocations).toBe(0)
  })

  it('après une révocation, la pile du gardien est vide et la valeur révoquée n’est plus encodée', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const editor = net.byUser(EDITOR)
    createNode(net.byUser(VISITOR).handle, { kind: 'text', x: 0, y: 0, content: 'SECRET-VISITEUR' }, 'V')
    expect(editor.revocations).toBe(1)
    expect(editor.guard).not.toBeNull()
    expect(editor.guard!.undoStack).toHaveLength(0)
    expect(editor.guard!.redoStack).toHaveLength(0)
    expect(text(Y.encodeStateAsUpdate(editor.doc))).not.toContain('SECRET-VISITEUR')
  })

  it('politique encore inconnue (aucun admin vu) : la synchro initiale de l’admin n’est pas révoquée', () => {
    // Un arrivant au document vide reçoit l'état écrit par l'admin SEUL (un seul auteur).
    const admin = new Y.Doc()
    const joiner = new Y.Doc()
    getLookupLog(joiner)
    const provider = { tag: 'p' }
    const states = new Map([
      [admin.clientID, { user: { id: ADMIN } }],
      [joiner.clientID, { user: { id: EDITOR } }]
    ])
    const handle = {
      doc: joiner,
      provider,
      awareness: { clientID: joiner.clientID, getStates: () => states }
    } as unknown as BoardHandle
    const uninstall = installRoleGuard(handle, EDITOR)
    basePolicy(admin)
    getNodesMap(admin).set('n1', new Y.Map())
    Y.applyUpdate(joiner, Y.encodeStateAsUpdate(admin), roomOrigin(provider))
    expect(getMetaMap(joiner).get('adminId')).toBe(ADMIN)
    expect(getNodesMap(joiner).size).toBe(1)
    uninstall()
  })
})

describe('garde — rôle jugé sur l’état d’avant la transaction', () => {
  it('un VISITEUR qui se déclare admin avec une écriture est révoqué', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => {
      getMetaMap(visitor.doc).set('adminId', VISITOR)
      getNodesMap(visitor.doc).set('n', new Y.Map())
    })
    const editor = net.byUser(EDITOR)
    expect(getMetaMap(editor.doc).get('adminId')).toBe(ADMIN)
    expect(getNodesMap(editor.doc).size).toBe(0)
  })

  it('un ÉDITEUR qui se déclare admin avec une écriture est révoqué', () => {
    const net = makeNet([ADMIN, MALLORY], { guarded: [ADMIN], policy: basePolicy })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => {
      getMetaMap(mallory.doc).set('adminId', MALLORY)
      getMetaMap(mallory.doc).set('accessMode', 'open')
    })
    const admin = net.byUser(ADMIN)
    expect(getMetaMap(admin.doc).get('adminId')).toBe(ADMIN)
    expect(getMetaMap(admin.doc).get('accessMode')).toBe('approval')
  })

  it('un membre qui se promeut par la map des rôles est révoqué', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => getRolesMap(visitor.doc).set(VISITOR, 'editor'))
    expect(getRolesMap(net.byUser(EDITOR).doc).get(VISITOR)).toBe('visitor')
  })

  it('effacer adminId (suppression seule) puis se déclarer admin : la seconde écriture est révoquée', () => {
    const net = makeNet([ADMIN, MALLORY], { guarded: [ADMIN], policy: basePolicy })
    const mallory = net.byUser(MALLORY)
    // Suppression seule : aucun auteur, jamais révoquée (DECISIONS n°144).
    mallory.doc.transact(() => getMetaMap(mallory.doc).delete('adminId'))
    mallory.doc.transact(() => {
      getMetaMap(mallory.doc).set('adminId', MALLORY)
      getNodesMap(mallory.doc).set('n', new Y.Map())
    })
    const admin = net.byUser(ADMIN)
    expect(getMetaMap(admin.doc).get('adminId')).not.toBe(MALLORY)
    expect(getNodesMap(admin.doc).size).toBe(0)
  })

  it('garde posée APRÈS l’effacement de adminId (réouverture) : l’auto-promotion reste révoquée', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const editor = net.byUser(EDITOR)
    const visitor = net.byUser(VISITOR)
    // Suppression seule : aucun auteur, jamais révoquée (DECISIONS n°144).
    visitor.doc.transact(() => getMetaMap(visitor.doc).delete('adminId'))
    expect(getMetaMap(editor.doc).has('adminId')).toBe(false)
    // L'éditeur ferme puis rouvre le tableau : nouvelle garde, qui n'a jamais vu d'admin.
    editor.uninstall()
    editor.uninstall = installRoleGuard(editor.handle, EDITOR)
    visitor.doc.transact(() => {
      getMetaMap(visitor.doc).set('adminId', VISITOR)
      getNodesMap(visitor.doc).set('n', new Y.Map())
    })
    expect(getMetaMap(editor.doc).get('adminId')).toBeUndefined()
    expect(getNodesMap(editor.doc).size).toBe(0)
    expect(effectiveRole(editor.doc, VISITOR)).toBe('visitor')
  })

  it('même chose sur un document rechargé depuis l’état encodé (disque) : la clé effacée y est encore', () => {
    const before = new Y.Doc()
    basePolicy(before)
    getMetaMap(before).delete('adminId')
    const visitor = new Y.Doc()
    Y.applyUpdate(visitor, Y.encodeStateAsUpdate(before))
    // Comme BoardView : la garde est posée, puis l'état du disque se charge (origine = persistance).
    const reopened = new Y.Doc()
    getLookupLog(reopened)
    const provider = { tag: 'p' }
    const states = new Map([
      [reopened.clientID, { user: { id: EDITOR } }],
      [visitor.clientID, { user: { id: VISITOR } }]
    ])
    const handle = {
      doc: reopened,
      provider,
      awareness: { clientID: reopened.clientID, getStates: () => states }
    } as unknown as BoardHandle
    const uninstall = installRoleGuard(handle, EDITOR)
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(before), { source: 'persistence' })
    expect(getMetaMap(reopened).get('adminId')).toBeUndefined()
    const sv = Y.encodeStateVector(visitor)
    visitor.transact(() => {
      getMetaMap(visitor).set('adminId', VISITOR)
      getNodesMap(visitor).set('n', new Y.Map())
    })
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(visitor, sv), roomOrigin(provider))
    expect(getMetaMap(reopened).get('adminId')).toBeUndefined()
    expect(getNodesMap(reopened).size).toBe(0)
    expect(effectiveRole(reopened, VISITOR)).toBe('visitor')
    uninstall()
  })

  it('transfert d’admin entre deux postes gardés : accepté, sans aucune révocation', () => {
    const net = makeNet([ADMIN, EDITOR], { policy: basePolicy })
    const admin = net.byUser(ADMIN)
    const editor = net.byUser(EDITOR)
    transferAdmin(admin.handle, EDITOR)
    expect(getMetaMap(admin.doc).get('adminId')).toBe(EDITOR)
    expect(getMetaMap(editor.doc).get('adminId')).toBe(EDITOR)
    expect(admin.revocations + editor.revocations).toBe(0)
    // Le nouvel admin règle le partage : accepté chez l'ancien.
    setAccessMode(editor.handle, 'open', 'E')
    expect(getMetaMap(admin.doc).get('accessMode')).toBe('open')
    expect(admin.revocations + editor.revocations).toBe(0)
    // L'ancien admin, redevenu éditeur, ne le peut plus : révoqué chez le nouveau.
    admin.doc.transact(() => getMetaMap(admin.doc).set('accessMode', 'private'))
    expect(getMetaMap(editor.doc).get('accessMode')).toBe('open')
    expect(getMetaMap(admin.doc).get('accessMode')).toBe('open')
    expect(editor.revocations).toBe(1)
  })

  it('deux éditeurs gardés révoquent la même écriture de partage sans se révoquer l’un l’autre', () => {
    const net = makeNet([EDITOR, EDITOR2, VISITOR], { guarded: [EDITOR, EDITOR2], policy: basePolicy })
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => {
      getMetaMap(visitor.doc).set('adminId', VISITOR)
      getRolesMap(visitor.doc).set(VISITOR, 'editor')
    })
    for (const peer of net.peers) {
      expect(getMetaMap(peer.doc).get('adminId'), peer.userId).toBe(ADMIN)
      expect(getRolesMap(peer.doc).get(VISITOR), peer.userId).toBe('visitor')
    }
    // Une révocation par poste gardé, au plus : pas de ping-pong.
    expect(net.byUser(EDITOR).revocations).toBeLessThanOrEqual(1)
    expect(net.byUser(EDITOR2).revocations).toBeLessThanOrEqual(1)
  })

  it('deux éditeurs qui ont CHACUN révoqué la même écriture reçoivent la révocation de l’autre sans la juger', () => {
    // Le cas précédent ne le montre pas : dans le réseau synchrone de makeNet, la révocation
    // du premier éditeur arrive chez le second AVANT l'écriture du visiteur (transaction à
    // deux auteurs, jamais jugée). Ici, réseau à files d'attente : chacun reçoit l'écriture
    // du visiteur et la révoque, puis reçoit la révocation de l'autre. Une clé remise à sa
    // valeur d'avant ne change rien : elle n'est pas jugée (sinon : révocation de la
    // révocation, sans fin).
    const net = makeNet([EDITOR, EDITOR2, VISITOR], { guarded: [EDITOR, EDITOR2], policy: basePolicy })
    net.setLinked(false)
    const queued = queuedNet(net.peers)
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => {
      getMetaMap(visitor.doc).set('adminId', VISITOR)
      getRolesMap(visitor.doc).set(VISITOR, 'editor')
    })
    queued.flush()
    expect(net.byUser(EDITOR).revocations).toBe(1)
    expect(net.byUser(EDITOR2).revocations).toBe(1)
    for (const peer of net.peers) {
      expect(getMetaMap(peer.doc).get('adminId'), peer.userId).toBe(ADMIN)
      expect(getRolesMap(peer.doc).get(VISITOR), peer.userId).toBe('visitor')
    }
  })
})

describe('garde — une valeur « réécrite à l’identique » n’est jamais un type Yjs', () => {
  it('un rôle réécrit en Y.Text de même JSON est jugé : le visiteur reste visiteur', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const editor = net.byUser(EDITOR)
    const visitor = net.byUser(VISITOR)
    // JSON.stringify(Y.Text('visitor')) === '"visitor"', mais roleFromSnapshot ne le lit pas.
    visitor.doc.transact(() => (getRolesMap(visitor.doc) as unknown as Y.Map<unknown>).set(VISITOR, new Y.Text('visitor')))
    expect(editor.revocations).toBe(1)
    expect(getRolesMap(editor.doc).get(VISITOR)).toBe('visitor')
    expect(effectiveRole(editor.doc, VISITOR)).toBe('visitor')
    // Son écriture suivante reste refusée.
    createNode(visitor.handle, { kind: 'text', x: 0, y: 0, content: 'interdit' }, 'V')
    expect(getNodesMap(editor.doc).size).toBe(0)
  })

  it('un exclu qui réécrit « excluded » en Y.Text reste exclu ; adminId en Y.Text est révoqué', () => {
    const net = makeNet([ADMIN, MALLORY], {
      guarded: [ADMIN],
      policy: (doc) => {
        basePolicy(doc)
        getRolesMap(doc).set(MALLORY, 'excluded')
      }
    })
    const admin = net.byUser(ADMIN)
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => (getRolesMap(mallory.doc) as unknown as Y.Map<unknown>).set(MALLORY, new Y.Text('excluded')))
    expect(isExcluded(admin.doc, MALLORY)).toBe(true)
    mallory.doc.transact(() => getMetaMap(mallory.doc).set('adminId', new Y.Text(ADMIN)))
    expect(getMetaMap(admin.doc).get('adminId')).toBe(ADMIN)
    expect(admin.revocations).toBe(2)
  })
})

describe('journal — écriture et révocation', () => {
  it('une entrée insérée par un VISITEUR est révoquée chez tous', () => {
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: basePolicy })
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => getLookupLog(visitor.doc).push([{ ...sampleEntry('v1'), epoch: 0 }]))
    expect(getLookupLog(net.byUser(EDITOR).doc).length).toBe(0)
    expect(getLookupLog(visitor.doc).length).toBe(0)
  })

  it('une entrée écrite par un ÉDITEUR est acceptée', () => {
    const net = makeNet([ADMIN, EDITOR], { policy: basePolicy })
    expect(appendLookupLogEntry(net.byUser(EDITOR).handle, sampleEntry('e1'))).toBe('ok')
    expect(ids(net.byUser(ADMIN).doc)).toEqual(['e1'])
  })

  it('suppression distante d’un éditeur : restaurée (une copie), le pair la reçoit', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, MALLORY], { guarded: [EDITOR], policy: policyWithEntries, clientIds: [1, 2] })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 1))
    vi.advanceTimersByTime(10)
    const editor = net.byUser(EDITOR)
    expect(ids(editor.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(getLookupLog(editor.doc).length).toBe(3)
    expect(ids(mallory.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(editor.restores).toBe(1)
  })

  it('une suppression mêlée à une insertion d’un éditeur (un auteur, permis) est restaurée aussi', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, MALLORY], { guarded: [EDITOR], policy: policyWithEntries, clientIds: [1, 2] })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => {
      getLookupLog(mallory.doc).delete(0, 2)
      getLookupLog(mallory.doc).push([{ ...sampleEntry('m1'), epoch: 0 }])
    })
    vi.advanceTimersByTime(10)
    expect(ids(net.byUser(EDITOR).doc)).toEqual(['m1', 'r1', 'r2', 'r3'])
  })

  it('au plus 3 restaurations par entrée et par poste : la 4e suppression gagne', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, MALLORY], { guarded: [EDITOR], policy: policyWithEntries, clientIds: [1, 2] })
    const mallory = net.byUser(MALLORY)
    const deleteR1 = (): void => {
      const log = getLookupLog(mallory.doc)
      const index = log.toArray().findIndex((raw) => (raw as { id: string }).id === 'r1')
      mallory.doc.transact(() => log.delete(index, 1))
      vi.advanceTimersByTime(10)
    }
    for (let i = 0; i < 3; i++) {
      deleteR1()
      expect(ids(net.byUser(EDITOR).doc)).toContain('r1')
    }
    deleteR1()
    expect(ids(net.byUser(EDITOR).doc)).toEqual(['r2', 'r3'])
  })

  it('un poste local VISITEUR ne restaure pas', () => {
    vi.useFakeTimers()
    const net = makeNet([VISITOR, MALLORY], { guarded: [VISITOR], policy: policyWithEntries, clientIds: [1, 2] })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 1))
    vi.advanceTimersByTime(6000)
    expect(ids(net.byUser(VISITOR).doc)).toEqual(['r2', 'r3'])
    expect(net.byUser(VISITOR).restores).toBe(0)
  })

  it('Ctrl+Z distant : une révocation d’insertion de visiteur ne fait pas de copie en plus', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, VISITOR], { guarded: [EDITOR], policy: policyWithEntries })
    const visitor = net.byUser(VISITOR)
    visitor.doc.transact(() => {
      getLookupLog(visitor.doc).delete(0, 1)
      getLookupLog(visitor.doc).push([{ ...sampleEntry('v1'), epoch: 0 }])
    })
    vi.advanceTimersByTime(6000)
    const editor = net.byUser(EDITOR)
    // Révoquée par undo() (un auteur, visiteur) : l'entrée supprimée revient par l'annulation,
    // la restauration par copie n'ajoute rien.
    expect(ids(editor.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(getLookupLog(editor.doc).length).toBe(3)
    expect(editor.restores).toBe(0)
  })
})

describe('journal — trois postes, un seul restaure d’abord', () => {
  it('le plus petit clientID éditeur restaure aussitôt ; l’autre, après le délai, ne copie rien', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, EDITOR2, MALLORY], {
      guarded: [EDITOR, EDITOR2],
      policy: policyWithEntries,
      clientIds: [1, 2, 3]
    })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 3))
    vi.advanceTimersByTime(10)
    expect(net.byUser(EDITOR).restores).toBe(1)
    expect(net.byUser(EDITOR2).restores).toBe(0)
    vi.advanceTimersByTime(6000)
    expect(net.byUser(EDITOR2).restores).toBe(0)
    for (const peer of net.peers) {
      expect(getLookupLog(peer.doc).length, peer.userId).toBe(3)
      expect(ids(peer.doc), peer.userId).toEqual(['r1', 'r2', 'r3'])
    }
    // L'écriture suivante n'est pas refusée : les copies ne remplissent pas le journal.
    expect(appendLookupLogEntry(net.byUser(EDITOR2).handle, sampleEntry('n1'))).toBe('ok')
  })

  it('si le plus petit clientID est le fautif, un seul des deux autres restaure, après 3 à 5 s', () => {
    vi.useFakeTimers()
    const net = makeNet([MALLORY, EDITOR, EDITOR2], {
      guarded: [EDITOR, EDITOR2],
      policy: policyWithEntries,
      clientIds: [1, 2, 3]
    })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 3))
    vi.advanceTimersByTime(2900)
    expect(net.byUser(EDITOR).restores + net.byUser(EDITOR2).restores).toBe(0)
    vi.advanceTimersByTime(2200)
    expect(net.byUser(EDITOR).restores + net.byUser(EDITOR2).restores).toBe(1)
    for (const peer of net.peers) expect(getLookupLog(peer.doc).length, peer.userId).toBe(3)
  })

  it('un VISITEUR au plus petit clientID ne compte pas : le premier ÉDITEUR restaure aussitôt', () => {
    vi.useFakeTimers()
    const net = makeNet([VISITOR, EDITOR, MALLORY], {
      guarded: [VISITOR, EDITOR],
      policy: policyWithEntries,
      clientIds: [1, 2, 3]
    })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 1))
    vi.advanceTimersByTime(10)
    expect(net.byUser(EDITOR).restores).toBe(1)
    expect(ids(net.byUser(EDITOR).doc)).toEqual(['r1', 'r2', 'r3'])
  })

  it('garde désinstallée pendant le délai de 3 à 5 s : minuteurs annulés, aucune restauration', () => {
    vi.useFakeTimers()
    const net = makeNet([MALLORY, EDITOR, EDITOR2], {
      guarded: [EDITOR, EDITOR2],
      policy: policyWithEntries,
      clientIds: [1, 2, 3]
    })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => getLookupLog(mallory.doc).delete(0, 1))
    vi.advanceTimersByTime(100)
    expect(vi.getTimerCount()).toBe(2)
    for (const peer of net.peers) peer.uninstall()
    // Compté JUSTE APRÈS la désinstallation : après l'avance, tous seraient partis de toute façon.
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(6000)
    expect(net.byUser(EDITOR).restores + net.byUser(EDITOR2).restores).toBe(0)
  })
})

describe('journal — purge par époque', () => {
  it('purge de l’admin : acceptée, rien n’est restauré, la valeur purgée n’est plus encodée', () => {
    vi.useFakeTimers()
    const net = makeNet([ADMIN, EDITOR], {
      policy: (doc) => {
        basePolicy(doc)
        getLookupLog(doc).push([{ ...sampleEntry('s1', 'SECRET-JOURNAL'), epoch: 0 }])
      }
    })
    const admin = net.byUser(ADMIN)
    const editor = net.byUser(EDITOR)
    expect(purgeLookupLog(admin.handle, 'Admin')).toBe(1)
    vi.advanceTimersByTime(6000)
    expect(readLookupLogEpoch(editor.doc)).toBe(1)
    expect(getLookupLog(editor.doc).length).toBe(0)
    expect(editor.restores + admin.restores).toBe(0)
    expect(editor.revocations).toBe(0)
    expect(text(Y.encodeStateAsUpdate(editor.doc))).not.toContain('SECRET-JOURNAL')
    expect(text(Y.encodeStateAsUpdate(admin.doc))).not.toContain('SECRET-JOURNAL')
  })

  it('fausse purge d’un éditeur : révoquée, sans doublon', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, MALLORY], { guarded: [EDITOR], policy: policyWithEntries })
    purgeLookupLog(net.byUser(MALLORY).handle, 'Mallory')
    vi.advanceTimersByTime(6000)
    const editor = net.byUser(EDITOR)
    expect(readLookupLogEpoch(editor.doc)).toBe(0)
    expect(getLookupLog(editor.doc).length).toBe(3)
    expect(ids(editor.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(editor.restores).toBe(0)
  })

  it('fausse purge qui écrit aussi adminId = lui : révoquée', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR, MALLORY], { guarded: [EDITOR], policy: policyWithEntries })
    const mallory = net.byUser(MALLORY)
    mallory.doc.transact(() => {
      getMetaMap(mallory.doc).set('adminId', MALLORY)
      getMetaMap(mallory.doc).set(LOOKUP_LOG_PURGE_KEY, { epoch: 1, at: 1, by: 'Mallory', count: 3 })
      getLookupLog(mallory.doc).delete(0, getLookupLog(mallory.doc).length)
    })
    vi.advanceTimersByTime(6000)
    const editor = net.byUser(EDITOR)
    expect(getMetaMap(editor.doc).get('adminId')).toBe(ADMIN)
    expect(readLookupLogEpoch(editor.doc)).toBe(0)
    expect(getLookupLog(editor.doc).length).toBe(3)
  })

  it('synchro à plusieurs auteurs qui supprime : restaurée ; qui purge : non restaurée', () => {
    vi.useFakeTimers()
    const net = makeNet([EDITOR], { policy: policyWithEntries })
    const editor = net.byUser(EDITOR)
    // Deux autres postes, hors de l'awareness : leurs écritures arrivent en un seul bloc.
    const build = (purge: boolean): Uint8Array => {
      const x1 = new Y.Doc()
      const x2 = new Y.Doc()
      Y.applyUpdate(x1, Y.encodeStateAsUpdate(editor.doc))
      x1.transact(() => {
        if (purge) getMetaMap(x1).set(LOOKUP_LOG_PURGE_KEY, { epoch: 1, at: 1, by: 'X', count: 3 })
        getLookupLog(x1).delete(0, getLookupLog(x1).length)
        getNodesMap(x1).set('x1', new Y.Map())
      })
      getNodesMap(x2).set('x2', new Y.Map())
      Y.applyUpdate(x1, Y.encodeStateAsUpdate(x2))
      return Y.encodeStateAsUpdate(x1, Y.encodeStateVector(editor.doc))
    }
    Y.applyUpdate(editor.doc, build(false), editor.room)
    vi.advanceTimersByTime(10)
    expect(ids(editor.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(editor.restores).toBe(1)

    Y.applyUpdate(editor.doc, build(true), editor.room)
    vi.advanceTimersByTime(6000)
    expect(readLookupLogEpoch(editor.doc)).toBe(1)
    expect(readLookupLog(editor.doc)).toEqual([])
    expect(editor.restores).toBe(1)
  })

  it('synchro à plusieurs auteurs CONNUS (des visiteurs) : jamais révoquée, la suppression est restaurée', () => {
    // Le test précédent passe par « auteur inconnu » ; ici, la règle « jamais d'undo sur une
    // transaction à plusieurs auteurs » est seule à empêcher de révoquer toute la synchro.
    vi.useFakeTimers()
    const net = makeNet([EDITOR], { policy: policyWithEntries })
    const editor = net.byUser(EDITOR)
    const x1 = new Y.Doc()
    const x2 = new Y.Doc()
    const states = editor.handle.awareness!.getStates() as Map<number, unknown>
    states.set(x1.clientID, { user: { id: VISITOR } })
    states.set(x2.clientID, { user: { id: VISITOR } })
    Y.applyUpdate(x1, Y.encodeStateAsUpdate(editor.doc))
    x1.transact(() => {
      getLookupLog(x1).delete(0, getLookupLog(x1).length)
      getNodesMap(x1).set('x1', new Y.Map())
    })
    getNodesMap(x2).set('x2', new Y.Map())
    Y.applyUpdate(x1, Y.encodeStateAsUpdate(x2))
    Y.applyUpdate(editor.doc, Y.encodeStateAsUpdate(x1, Y.encodeStateVector(editor.doc)), editor.room)
    vi.advanceTimersByTime(10)
    expect(editor.revocations).toBe(0)
    expect(getNodesMap(editor.doc).has('x1')).toBe(true)
    expect(getNodesMap(editor.doc).has('x2')).toBe(true)
    expect(ids(editor.doc)).toEqual(['r1', 'r2', 'r3'])
    expect(editor.restores).toBe(1)
  })

  it('purge reçue avec sa clé meta en attente : rien n’est restauré avec l’ancienne époque', () => {
    vi.useFakeTimers()
    const net = makeNet([ADMIN, EDITOR], { guarded: [EDITOR], policy: policyWithEntries, clientIds: [2, 1] })
    const admin = net.byUser(ADMIN)
    const editor = net.byUser(EDITOR)
    net.setLinked(false)
    const updates: Uint8Array[] = []
    admin.doc.on('update', (update: Uint8Array) => updates.push(update))
    // T1 : une première valeur de la clé, jamais reçue par l'éditeur ; T2 : la purge.
    admin.doc.transact(() =>
      getMetaMap(admin.doc).set(LOOKUP_LOG_PURGE_KEY, { epoch: 0, at: 1, by: 'Admin', count: 0 })
    )
    purgeLookupLog(admin.handle, 'Admin')
    expect(updates).toHaveLength(2)
    // Seule T2 arrive : ses suppressions s'appliquent, sa nouvelle époque attend T1.
    Y.applyUpdate(editor.doc, updates[1], editor.room)
    expect(editor.doc.store.pendingStructs).not.toBeNull()
    expect(getLookupLog(editor.doc).length).toBe(0)
    vi.advanceTimersByTime(1200)
    expect(editor.restores).toBe(0)
    // T1 arrive : l'époque passe à 1, rien n'est restauré à la nouvelle tentative.
    Y.applyUpdate(editor.doc, updates[0], editor.room)
    expect(readLookupLogEpoch(editor.doc)).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(editor.restores).toBe(0)
    expect(getLookupLog(editor.doc).length).toBe(0)
  })

  it('poste de l’admin : une entrée d’époque ancienne reçue est supprimée, et pas restaurée', async () => {
    vi.useFakeTimers()
    const net = makeNet([ADMIN, EDITOR, EDITOR2], { guarded: [ADMIN, EDITOR], policy: policyWithEntries })
    const admin = net.byUser(ADMIN)
    const editor = net.byUser(EDITOR)
    const offline = net.byUser(EDITOR2)
    const stop = watchLookupLogPurge(admin.handle, ADMIN)
    await vi.advanceTimersByTimeAsync(10)
    // Le troisième poste est hors ligne pendant la purge, et écrit avec l'ancienne époque.
    net.setLinked(false)
    const before = Y.encodeStateVector(offline.doc)
    purgeLookupLog(admin.handle, 'Admin')
    Y.applyUpdate(editor.doc, Y.encodeStateAsUpdate(admin.doc, Y.encodeStateVector(editor.doc)), editor.room)
    expect(appendLookupLogEntry(offline.handle, sampleEntry('hors-ligne'))).toBe('ok')
    expect(readLookupLogEpoch(offline.doc)).toBe(0)
    net.setLinked(true)
    // Retour du poste : seule son entrée part (la purge lui arrive ensuite).
    const late = Y.encodeStateAsUpdate(offline.doc, before)
    Y.applyUpdate(admin.doc, late, admin.room)
    Y.applyUpdate(editor.doc, late, editor.room)
    expect(readLookupLogState(editor.doc).olderEpoch).toBe(1)
    await vi.advanceTimersByTimeAsync(10)
    // L'admin l'a supprimée ; l'éditeur ne la restaure pas (époque ancienne : suppression légitime).
    await vi.advanceTimersByTimeAsync(6000)
    expect(getLookupLog(admin.doc).length).toBe(0)
    expect(getLookupLog(editor.doc).length).toBe(0)
    expect(editor.restores).toBe(0)
    stop()
  })
})
