/**
 * T-0018 (L10) — garde de réception : des révocations toujours bornées.
 *
 * Depuis T-0018, la garde juge pour de bon les transactions reçues (origine `Room`), sur tout
 * le tableau. Une révocation est elle-même une écriture : si deux postes gardés ne jugent pas
 * un auteur de la même façon (rôles, ou awareness usurpée), chacun peut révoquer la révocation
 * de l'autre, sans fin. Ce qui les arrête, dans `judge` : le plafond de 3 révocations par
 * clientID auteur et par poste, quelle que soit la cible, et un poste visiteur qui ne juge que
 * partage et rôles. Sans le plafond, la plupart des cas ci-dessous atteignent le coupe-circuit.
 * Le prix : une fois le plafond atteint, l'écriture interdite peut rester, partout. Ces tests
 * promettent donc une fin et des postes d'accord ; la révocation, seulement pour une écriture
 * livrée « seule » à tous les postes.
 *
 * Réseau de ces tests : files d'attente FIFO par poste, chaque poste relaie TOUT ce qu'il
 * reçoit (comme y-webrtc, `_docUpdateHandler`), origine `Room` à la réception, awareness
 * propre à chaque poste (on peut y cacher un auteur). Le client modifié (M) n'est pas gardé,
 * ne relaie rien, et envoie à chaque poste la forme qu'il veut de son écriture interdite :
 *  - « seule » : un seul auteur, M, connu de l'awareness (jugée partout) ;
 *  - « fantôme » : fusionnée avec la structure d'un clientID fantôme (deux auteurs : jamais
 *    jugée, la garde ne juge que les éditions à un auteur) ;
 *  - « cachée » : M absent de l'awareness de ce poste au moment de la livraison (permissif).
 * Les deux dernières font diverger les postes : c'est ce qui allumait les boucles.
 *
 * Quatre parties : les boucles relevées par la relecture du 10/12 (cas nommés) ; l'awareness
 * usurpée par un client modifié (contrôle du 10/12) ; une recherche systématique (rôles des
 * postes, postes sans userId, ordres de clientID, formes, toutes les sortes de cible) qui
 * vérifie des messages bornés, des postes d'accord à la fin, et la révocation d'une écriture
 * « seule » ; l'usage légitime, jamais révoqué.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Room } from 'y-webrtc'
import type { BoardHandle } from '@/sync/BoardDoc'
import { installRoleGuard, permitsWrite, type WriteTarget } from '@/sync/roleGuard'
import {
  getCommentsMap,
  getCustomTypesMap,
  getEdgesMap,
  getLookupLog,
  getMetaMap,
  getNodesMap,
  getRolesMap,
  LOOKUP_LOG_PURGE_KEY,
  readRoleSnapshot,
  roleFromSnapshot
} from '@/sync/model'
import { createNode, excludeParticipant, setAccessMode, setParticipantRole, transferAdmin } from '@/sync/boardOps'
import { LOOKUP_LOG_RESTORE_ORIGIN } from '@/lib/lookupLog'

const ADMIN = 'user-admin'
const EDITOR = 'user-editor'
const EDITOR2 = 'user-editor-2'
const VISITOR = 'user-visitor'
const VISITOR2 = 'user-visitor-2'
const VISITOR3 = 'user-visitor-3'
/** Poste dont la garde est posée SANS userId (il se compte éditeur, rôle par défaut). */
const ANON = 'user-anon'
/** Clients modifiés : M éditeur (rôle par défaut) et M visiteur. */
const MALLORY = 'user-mallory'
const MALLORY_V = 'user-mallory-v'
const GHOST_CLIENT = 987_654

/**
 * Seuil de messages d'un scénario de `posts` postes : seuil EMPIRIQUE (3n³, soit 81 pour 3 postes
 * et 192 pour 4), tiré des mesures, pas une borne démontrée. Mesuré le 10/12 dans la recherche
 * systématique, plafond compté pour toute révocation : 56 messages au pire pour 3 postes, 126
 * pour 4 (60 et 142 quand il ne comptait que partage et rôles). Sans plafond : coupe-circuit.
 */
const messageBound = (posts: number): number => 3 * posts ** 3
/** Coupe-circuit du réseau : une boucle ne bloque pas la suite de tests. */
const CUTOFF = 1000

type GuardKind = 'user' | 'anon'
interface Member {
  userId: string
  guard: GuardKind
}
const user = (userId: string): Member => ({ userId, guard: 'user' })
const anon = (userId: string): Member => ({ userId, guard: 'anon' })

interface Peer {
  userId: string
  guardKind: GuardKind
  doc: Y.Doc
  room: object
  handle: BoardHandle
  states: Map<number, unknown>
  outbox: Uint8Array[]
  revocations: number
  restores: number
  uninstall: () => void
}

interface World {
  peers: Peer[]
  mallory: { userId: string; doc: Y.Doc } | null
  byUser: (userId: string) => Peer
  flush: () => void
  settle: () => void
  sent: () => number
  revocations: () => number
  dispose: () => void
}

function roomOrigin(provider: object): object {
  return Object.assign(Object.create(Room.prototype) as object, { provider })
}

function sampleEntry(id: string, epoch = 0): Record<string, unknown> {
  return {
    v: 1,
    id,
    at: 1_765_000_000_000,
    by: 'Bob',
    kind: 'username',
    target: 'alice_cible',
    durationMs: 1200,
    found: 2,
    added: 1,
    tools: [{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 2 }],
    epoch
  }
}

const anyMap = (map: unknown): Y.Map<unknown> => map as Y.Map<unknown>
const node1 = (doc: Y.Doc): Y.Map<unknown> => anyMap(getNodesMap(doc).get('n1'))

/** Tableau de départ : un admin, des visiteurs déclarés, une fiche, un lien, un commentaire… */
function policy(doc: Y.Doc): void {
  const meta = getMetaMap(doc)
  meta.set('adminId', ADMIN)
  meta.set('accessMode', 'approval')
  meta.set('title', 'Tableau')
  for (const id of [VISITOR, VISITOR2, VISITOR3, MALLORY_V]) getRolesMap(doc).set(id, 'visitor')
  const node = new Y.Map<unknown>()
  node.set('title', 'orig')
  node.set('x', 0)
  anyMap(getNodesMap(doc)).set('n1', node)
  anyMap(getEdgesMap(doc)).set('e1', new Y.Map<unknown>())
  anyMap(getCommentsMap(doc)).set('c1', { id: 'c1', nodeId: 'n1', text: 'ok', createdAt: 1 })
  anyMap(getCustomTypesMap(doc)).set('custom:t1', { id: 'custom:t1', name: 'Type', icon: 'Box', color: '#000000', fields: [] })
  getLookupLog(doc).push(['r1', 'r2', 'r3'].map((id) => sampleEntry(id)))
}

/** Rôles de départ (ceux de `policy`). */
const initialRoles = (() => {
  const doc = new Y.Doc()
  policy(doc)
  const snapshot = readRoleSnapshot(doc)
  doc.destroy()
  return snapshot
})()
const roleOf = (userId: string): ReturnType<typeof roleFromSnapshot> => roleFromSnapshot(initialRoles, userId)

/** JSON canonique (clés triées) : deux postes qui ont reçu les mêmes structures sont égaux. */
function canon(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canon)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) out[key] = canon((value as Record<string, unknown>)[key])
    return out
  }
  return value
}

/** Valeurs d'une map, un type Yjs marqué comme tel (un Y.Text n'est pas la chaîne de même JSON). */
function typed(map: Y.Map<unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  map.forEach((value, key) => {
    out[key] = value instanceof Y.AbstractType ? { yjs: value.toJSON() as unknown } : value
  })
  return out
}

function fingerprint(doc: Y.Doc): string {
  const ids = getLookupLog(doc)
    .toArray()
    .map((raw) => (raw as { id?: unknown }).id)
  return JSON.stringify(
    canon({
      meta: typed(getMetaMap(doc)),
      roles: typed(anyMap(getRolesMap(doc))),
      nodes: getNodesMap(doc).toJSON(),
      edges: getEdgesMap(doc).toJSON(),
      comments: getCommentsMap(doc).toJSON(),
      customTypes: getCustomTypesMap(doc).toJSON(),
      log: [...new Set(ids)].sort()
    })
  )
}

/**
 * Monde : les postes honnêtes (gardés) et, au besoin, le client modifié M. `clientIds` donne
 * les clientID des postes dans l'ordre de `members`, puis celui de M.
 */
function makeWorld(members: Member[], malloryId: string | null, clientIds: number[]): World {
  const seed = new Y.Doc()
  seed.clientID = 1_000_000
  getLookupLog(seed)
  policy(seed)
  const seedState = Y.encodeStateAsUpdate(seed)
  seed.destroy()
  const newDoc = (clientId: number): Y.Doc => {
    const doc = new Y.Doc()
    doc.clientID = clientId
    getLookupLog(doc) // comme openBoard : racine déclarée avant toute mise à jour
    Y.applyUpdate(doc, seedState)
    return doc
  }
  const mallory = malloryId === null ? null : { userId: malloryId, doc: newDoc(clientIds[members.length]) }
  const awareness = new Map<number, unknown>()
  if (mallory) awareness.set(mallory.doc.clientID, { user: { id: mallory.userId } })
  const peers: Peer[] = members.map((member, index) => {
    const doc = newDoc(clientIds[index])
    awareness.set(doc.clientID, { user: { id: member.userId } })
    const provider = { tag: `provider-${member.userId}` }
    // Awareness propre à chaque poste (on peut y cacher M chez certains seulement).
    const states = new Map<number, unknown>()
    return {
      userId: member.userId,
      guardKind: member.guard,
      doc,
      room: roomOrigin(provider),
      handle: {
        doc,
        provider,
        awareness: { clientID: doc.clientID, getStates: () => states },
        localOrigin: { source: 'cosint-local' },
        persistence: null,
        whenLoaded: Promise.resolve()
      } as unknown as BoardHandle,
      states,
      outbox: [],
      revocations: 0,
      restores: 0,
      uninstall: () => undefined
    }
  })
  for (const peer of peers) {
    for (const [clientId, state] of awareness) peer.states.set(clientId, state)
    peer.doc.on('afterTransaction', (transaction: Y.Transaction) => {
      if (transaction.origin instanceof Y.UndoManager) peer.revocations++
      if (transaction.origin === LOOKUP_LOG_RESTORE_ORIGIN) peer.restores++
    })
    peer.uninstall =
      peer.guardKind === 'user' ? installRoleGuard(peer.handle, peer.userId) : installRoleGuard(peer.handle)
    // y-webrtc relaie toute mise à jour du document, reçue ou locale.
    peer.doc.on('update', (update: Uint8Array) => peer.outbox.push(update))
  }
  let sent = 0
  const flush = (): void => {
    let moved = true
    while (moved) {
      moved = false
      for (const sender of peers) {
        while (sender.outbox.length > 0) {
          const update = sender.outbox.shift()!
          moved = true
          if (++sent > CUTOFF) return
          for (const receiver of peers) {
            if (receiver !== sender) Y.applyUpdate(receiver.doc, update, receiver.room)
          }
          // M reçoit tout (son document suit), mais ne relaie rien.
          if (mallory) Y.applyUpdate(mallory.doc, update)
        }
      }
    }
  }
  /** Vide les files, laisse passer les délais de restauration, recommence tant que ça bouge. */
  const settle = (): void => {
    for (let round = 0; round < 8 && sent <= CUTOFF; round++) {
      flush()
      vi.advanceTimersByTime(6000)
      if (peers.every((peer) => peer.outbox.length === 0)) return
    }
  }
  return {
    peers,
    mallory,
    byUser: (userId) => peers.find((peer) => peer.userId === userId)!,
    flush,
    settle,
    sent: () => sent,
    revocations: () => peers.reduce((sum, peer) => sum + peer.revocations, 0),
    dispose: () => {
      for (const peer of peers) {
        peer.uninstall()
        peer.doc.destroy()
      }
      mallory?.doc.destroy()
    }
  }
}

type Form = 'seule' | 'fantôme' | 'cachée'

function ghostUpdate(): Uint8Array {
  const ghost = new Y.Doc()
  ghost.clientID = GHOST_CLIENT
  ghost.getMap('files').set('pad', 1)
  const update = Y.encodeStateAsUpdate(ghost)
  ghost.destroy()
  return update
}

/** Forme de l'écriture livrée à chaque poste (par son rang et son rôle de départ). */
interface FormPlan {
  name: string
  formOf: (peer: Peer, index: number) => Form
}

/**
 * M écrit (une transaction), puis livre lui-même son écriture à chaque poste, dans la forme
 * que dit `plan`. `staggered` : les files sont vidées entre deux livraisons (les relais
 * arrivent alors avant le message direct de M).
 */
function forge(world: World, write: (doc: Y.Doc, self: string) => void, plan: FormPlan, staggered: boolean): void {
  const mallory = world.mallory!
  const updates: Uint8Array[] = []
  const capture = (update: Uint8Array): void => {
    updates.push(update)
  }
  mallory.doc.on('update', capture)
  mallory.doc.transact(() => write(mallory.doc, mallory.userId))
  mallory.doc.off('update', capture)
  if (updates.length === 0) return
  const update = Y.mergeUpdates(updates)
  const withGhost = Y.mergeUpdates([update, ghostUpdate()])
  const hidden: Peer[] = []
  world.peers.forEach((peer, index) => {
    const form = plan.formOf(peer, index)
    if (form === 'cachée') {
      peer.states.delete(mallory.doc.clientID)
      hidden.push(peer)
    }
    Y.applyUpdate(peer.doc, form === 'fantôme' ? withGhost : update, peer.room)
    if (staggered) world.flush()
  })
  // L'awareness de M arrive ensuite (message en retard).
  for (const peer of hidden) peer.states.set(mallory.doc.clientID, { user: { id: mallory.userId } })
  world.settle()
}

interface ForgedWrite {
  name: string
  /** Cibles, pour savoir si l'écriture est interdite à M ([] : suppression seule). */
  targets: WriteTarget[]
  run: (doc: Y.Doc, self: string) => void
}

const WRITES: ForgedWrite[] = [
  { name: 'nœud ajouté', targets: ['nodes'], run: (doc) => anyMap(getNodesMap(doc)).set('nX', new Y.Map<unknown>()) },
  { name: 'nœud modifié', targets: ['nodes'], run: (doc) => node1(doc).set('title', 'pirate') },
  { name: 'nœud supprimé', targets: [], run: (doc) => getNodesMap(doc).delete('n1') },
  { name: 'lien', targets: ['edges'], run: (doc) => anyMap(getEdgesMap(doc)).set('eX', new Y.Map<unknown>()) },
  {
    name: 'commentaire',
    targets: ['comments'],
    run: (doc) => anyMap(getCommentsMap(doc)).set('cX', { id: 'cX', nodeId: 'n1', text: 'pirate', createdAt: 2 })
  },
  { name: 'titre', targets: ['meta-title'], run: (doc) => getMetaMap(doc).set('title', 'pirate') },
  {
    name: 'type personnalisé',
    targets: ['custom-types'],
    run: (doc) => anyMap(getCustomTypesMap(doc)).set('custom:tX', { id: 'custom:tX', name: 'X', icon: 'Box', color: '#ffffff', fields: [] })
  },
  { name: 'clé de partage', targets: ['meta-sharing'], run: (doc) => getMetaMap(doc).set('accessMode', 'open') },
  { name: 'adminId', targets: ['meta-sharing'], run: (doc, self) => getMetaMap(doc).set('adminId', self) },
  { name: 'adminId en Y.Text', targets: ['meta-sharing'], run: (doc) => getMetaMap(doc).set('adminId', new Y.Text(ADMIN)) },
  { name: 'rôle : se promouvoir', targets: ['roles'], run: (doc, self) => getRolesMap(doc).set(self, 'editor') },
  {
    name: 'rôle en Y.Text de même JSON',
    targets: ['roles'],
    run: (doc) => anyMap(getRolesMap(doc)).set(VISITOR, new Y.Text('visitor'))
  },
  {
    name: 'rôles : rétrograder les éditeurs',
    targets: ['roles'],
    run: (doc) => {
      for (const id of [EDITOR, EDITOR2, ANON]) getRolesMap(doc).set(id, 'visitor')
    }
  },
  {
    // Le cas le plus retors : un poste qui accepte se voit éditeur et voit les éditeurs
    // visiteurs, un poste qui révoque voit l'inverse. Plus un nœud dans la même transaction.
    name: 'rôles échangés + nœud',
    targets: ['roles', 'nodes'],
    run: (doc) => {
      for (const id of [VISITOR, VISITOR2, VISITOR3]) getRolesMap(doc).set(id, 'editor')
      for (const id of [EDITOR, EDITOR2, ANON]) getRolesMap(doc).set(id, 'visitor')
      node1(doc).set('title', 'pirate')
    }
  },
  {
    name: 'titre de fiche + adminId',
    targets: ['nodes', 'meta-sharing'],
    run: (doc, self) => {
      node1(doc).set('title', 'pirate')
      getMetaMap(doc).set('adminId', self)
    }
  },
  {
    name: 'fausse purge du journal',
    targets: ['meta-sharing', 'lookup-log'],
    run: (doc) => {
      getMetaMap(doc).set(LOOKUP_LOG_PURGE_KEY, { epoch: 1, at: 1, by: 'M', count: 3 })
      getLookupLog(doc).delete(0, getLookupLog(doc).length)
    }
  },
  { name: 'journal : entrée insérée', targets: ['lookup-log'], run: (doc) => getLookupLog(doc).push([sampleEntry('m1')]) },
  { name: 'journal : entrée supprimée', targets: [], run: (doc) => getLookupLog(doc).delete(0, 1) }
]

/** Toutes les formes livrées en alternance, par rang de poste. */
const cycle = (...forms: Form[]): FormPlan => ({
  name: forms.join('/'),
  formOf: (_peer, index) => forms[index % forms.length]
})
/** Une forme pour les postes visiteurs au départ, une autre pour les autres. */
const byRole = (visitors: Form, others: Form): FormPlan => ({
  name: `visiteurs ${visitors}, autres ${others}`,
  formOf: (peer) => (peer.guardKind === 'user' && roleOf(peer.userId) === 'visitor' ? visitors : others)
})

const PLANS: FormPlan[] = [
  cycle('seule'),
  cycle('fantôme'),
  cycle('seule', 'fantôme'),
  cycle('fantôme', 'seule'),
  cycle('seule', 'cachée'),
  cycle('cachée', 'seule'),
  cycle('fantôme', 'cachée', 'seule'),
  byRole('fantôme', 'seule'),
  byRole('seule', 'fantôme'),
  byRole('cachée', 'seule'),
  byRole('seule', 'cachée')
]

const CONFIGS: Array<{ name: string; members: Member[] }> = [
  { name: 'admin + 2 éditeurs', members: [user(ADMIN), user(EDITOR), user(EDITOR2)] },
  { name: 'admin + 2 visiteurs', members: [user(ADMIN), user(VISITOR), user(VISITOR2)] },
  { name: 'éditeur + visiteur + poste sans userId', members: [user(EDITOR), user(VISITOR), anon(ANON)] },
  { name: '2 visiteurs + éditeur', members: [user(VISITOR), user(VISITOR2), user(EDITOR)] },
  { name: 'visiteurs seuls', members: [user(VISITOR), user(VISITOR2), user(VISITOR3)] },
  { name: 'admin + éditeur + visiteur + sans userId', members: [user(ADMIN), user(EDITOR), user(VISITOR), anon(ANON)] },
  { name: '2 éditeurs + 2 visiteurs', members: [user(EDITOR), user(EDITOR2), user(VISITOR), user(VISITOR2)] },
  // Deux postes gardés sans userId (chacun se compte éditeur) que tous voient visiteurs : ils se
  // révoquaient leurs fiches sans fin quand le plafond ne comptait que partage et rôles.
  { name: 'admin + 2 visiteurs gardés sans userId', members: [user(ADMIN), anon(VISITOR), anon(VISITOR2)] }
]

/** Quelques ordres de clientID (n postes + M en dernier) : croissant, décroissant, M d'abord, mêlé. */
function orders(count: number): number[][] {
  const asc = Array.from({ length: count }, (_, index) => index + 1)
  const desc = [...asc].reverse()
  const malloryFirst = [...asc.slice(1), 1]
  // Pairs puis impairs : 2,4,1,3 (4 postes), 2,4,1,3,5 (5).
  const mixed = [...asc.filter((id) => id % 2 === 0), ...asc.filter((id) => id % 2 === 1)]
  return [asc, desc, malloryFirst, mixed]
}

/** Le poste juge-t-il les fiches, liens… ? (Un poste visiteur ne juge que partage et rôles.) */
const judgesContent = (member: Member): boolean => member.guard === 'anon' || roleOf(member.userId) !== 'visitor'

const initialFingerprint = (() => {
  const doc = new Y.Doc()
  getLookupLog(doc)
  policy(doc)
  const value = fingerprint(doc)
  doc.destroy()
  return value
})()

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('garde — boucles relevées par la relecture du 10/12', () => {
  const adminIdOf = (peer: Peer): unknown => getMetaMap(peer.doc).get('adminId')

  it('deux éditeurs aux vues divergentes sur adminId (l’un révoque, l’autre reçoit deux auteurs) : ça s’arrête', () => {
    // Avant le plafond : 2 001 messages (coupe-circuit), 500 révocations de chaque côté.
    const world = makeWorld([user(EDITOR), user(EDITOR2)], MALLORY, [1, 2, 3])
    forge(world, (doc, self) => getMetaMap(doc).set('adminId', self), cycle('seule', 'fantôme'), false)
    expect(world.sent()).toBeLessThan(50)
    expect(world.byUser(EDITOR).revocations).toBeLessThanOrEqual(4)
    expect(world.byUser(EDITOR2).revocations).toBeLessThanOrEqual(4)
    expect(adminIdOf(world.byUser(EDITOR))).toBe(adminIdOf(world.byUser(EDITOR2)))
    world.dispose()
  })

  it('même chose quand M est inconnu de l’awareness d’un des deux, ou se remet éditeur par la map des rôles', () => {
    const hidden = makeWorld([user(EDITOR), user(EDITOR2)], MALLORY, [1, 2, 3])
    forge(hidden, (doc, self) => getMetaMap(doc).set('adminId', self), cycle('seule', 'cachée'), false)
    expect(hidden.sent()).toBeLessThan(50)
    expect(adminIdOf(hidden.byUser(EDITOR))).toBe(adminIdOf(hidden.byUser(EDITOR2)))
    hidden.dispose()
    const roles = makeWorld([user(EDITOR), user(EDITOR2)], MALLORY_V, [1, 2, 3])
    forge(roles, (doc, self) => getRolesMap(doc).set(self, 'editor'), cycle('seule', 'fantôme'), false)
    expect(roles.sent()).toBeLessThan(50)
    const roleOfM = roles.peers.map((peer) => getRolesMap(peer.doc).get(MALLORY_V))
    expect(new Set(roleOfM).size).toBe(1)
    roles.dispose()
  })

  it('l’admin en ligne et gardé : tout le monde finit d’accord sur l’admin, en peu de messages', () => {
    const world = makeWorld([user(ADMIN), user(EDITOR), user(EDITOR2)], MALLORY, [1, 2, 3, 4])
    forge(world, (doc, self) => getMetaMap(doc).set('adminId', self), cycle('seule', 'seule', 'fantôme'), false)
    expect(world.sent()).toBeLessThan(messageBound(3))
    expect(new Set(world.peers.map(adminIdOf)).size).toBe(1)
    world.dispose()
  })

  it('un visiteur et un éditeur aux vues divergentes sur une clé de partage : ça s’arrête aussi', () => {
    for (const plan of [cycle('seule', 'fantôme'), cycle('fantôme', 'seule')]) {
      const world = makeWorld([user(VISITOR), user(EDITOR)], MALLORY, [1, 2, 3])
      forge(world, (doc, self) => getMetaMap(doc).set('adminId', self), plan, false)
      expect(world.sent(), plan.name).toBeLessThan(50)
      expect(adminIdOf(world.byUser(VISITOR)), plan.name).toBe(adminIdOf(world.byUser(EDITOR)))
      world.dispose()
    }
  })

  it('deux visiteurs aux vues divergentes sur une clé de partage (révocations de visiteurs, sans éditeur)', () => {
    // Le plafond vaut aussi pour un auteur visiteur : sinon V1 et V2 se révoquent sans fin.
    const world = makeWorld([user(VISITOR), user(VISITOR2)], MALLORY, [1, 2, 3])
    forge(world, (doc, self) => getMetaMap(doc).set('adminId', self), cycle('seule', 'fantôme'), false)
    expect(world.sent()).toBeLessThan(50)
    expect(adminIdOf(world.byUser(VISITOR))).toBe(adminIdOf(world.byUser(VISITOR2)))
    world.dispose()
  })

  it('fiche + adminId dans une même transaction, deux éditeurs aux vues divergentes : ça s’arrête', () => {
    // Le plafond compte toute révocation, quelle que soit sa cible : ici la fiche est permise à
    // l'éditeur, adminId non.
    const world = makeWorld([user(EDITOR), user(EDITOR2)], MALLORY, [1, 2, 3])
    forge(
      world,
      (doc, self) => {
        node1(doc).set('title', 'pirate')
        getMetaMap(doc).set('adminId', self)
      },
      cycle('seule', 'fantôme'),
      false
    )
    expect(world.sent()).toBeLessThan(50)
    expect(fingerprint(world.byUser(EDITOR).doc)).toBe(fingerprint(world.byUser(EDITOR2).doc))
    world.dispose()
  })

  it('un visiteur officiel écrit une fiche, deux visiteurs gardés : seul l’admin révoque, une fois', () => {
    // Avant : la révocation d'un visiteur était une écriture de visiteur, révoquée par l'autre
    // visiteur, et ainsi de suite (6 080 révocations en 2 s avec le vrai y-webrtc).
    for (const clientIds of [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3]
    ]) {
      const world = makeWorld([user(ADMIN), user(VISITOR2), user(VISITOR)], null, clientIds)
      const visitor = world.byUser(VISITOR)
      visitor.doc.transact(() => node1(visitor.doc).set('title', 'visiteur'), visitor.handle.localOrigin)
      world.settle()
      expect(world.revocations(), clientIds.join(',')).toBe(1)
      expect(world.byUser(ADMIN).revocations).toBe(1)
      for (const peer of world.peers) expect(node1(peer.doc).get('title'), peer.userId).toBe('orig')
      world.dispose()
    }
  })

  it('visiteurs seuls, client modifié qui écrit une fiche et adminId ensemble : révoqué, sans boucle', () => {
    for (const clientIds of orders(4)) {
      const world = makeWorld([user(VISITOR), user(VISITOR2), user(VISITOR3)], MALLORY_V, clientIds)
      forge(
        world,
        (doc, self) => {
          node1(doc).set('title', 'pirate')
          getMetaMap(doc).set('adminId', self)
        },
        cycle('seule'),
        false
      )
      expect(world.sent(), clientIds.join(',')).toBeLessThan(50)
      for (const peer of world.peers) {
        expect(adminIdOf(peer), peer.userId).toBe(ADMIN)
        expect(node1(peer.doc).get('title'), peer.userId).toBe('orig')
      }
      world.dispose()
    }
  })
})

describe('garde — awareness usurpée par un client modifié (contrôle du 10/12)', () => {
  // y-webrtc applique un message d'awareness sans vérifier qui l'envoie : un client modifié peut
  // faire passer E1 pour un visiteur chez E2, et E2 pour un visiteur chez E1. Chacun révoque
  // alors les fiches de l'autre, révocations comprises. Quand le plafond ne comptait que partage
  // et rôles : 1 001 messages (coupe-circuit), environ 250 révocations de chaque côté.
  const crossSpoof = (world: World): void => {
    const e1 = world.byUser(EDITOR)
    const e2 = world.byUser(EDITOR2)
    e2.states.set(e1.doc.clientID, { user: { id: VISITOR } })
    e1.states.set(e2.doc.clientID, { user: { id: VISITOR } })
  }

  it('usurpation croisée, puis une édition légitime de fiche : ça s’arrête, les deux postes d’accord', () => {
    for (const clientIds of [
      [1, 2],
      [2, 1]
    ]) {
      const world = makeWorld([user(EDITOR), user(EDITOR2)], null, clientIds)
      crossSpoof(world)
      const e1 = world.byUser(EDITOR)
      e1.doc.transact(() => node1(e1.doc).set('title', 'renommé'), e1.handle.localOrigin)
      world.settle()
      // Mesuré le 10/12 : 14 messages, 3 révocations de chaque côté.
      expect(world.sent(), clientIds.join(',')).toBeLessThan(50)
      for (const peer of world.peers) expect(peer.revocations, peer.userId).toBeLessThanOrEqual(4)
      expect(fingerprint(world.byUser(EDITOR).doc)).toBe(fingerprint(world.byUser(EDITOR2).doc))
      world.dispose()
    }
  })

  it('usurpation croisée, puis un client modifié visiteur écrit une fiche « seule » : ça s’arrête aussi', () => {
    for (const clientIds of orders(3)) {
      const world = makeWorld([user(EDITOR), user(EDITOR2)], MALLORY_V, clientIds)
      crossSpoof(world)
      forge(world, (doc) => node1(doc).set('title', 'pirate'), cycle('seule'), false)
      // Mesuré le 10/12 : 16 messages, 4 révocations de chaque côté.
      expect(world.sent(), clientIds.join(',')).toBeLessThan(50)
      for (const peer of world.peers) expect(peer.revocations, peer.userId).toBeLessThanOrEqual(5)
      expect(fingerprint(world.byUser(EDITOR).doc)).toBe(fingerprint(world.byUser(EDITOR2).doc))
      world.dispose()
    }
  })
})

describe('garde — convergence systématique (une écriture interdite d’un client modifié)', () => {
  for (const config of CONFIGS) {
    it(`${config.name} : messages bornés, postes d’accord, écriture « seule » révoquée`, () => {
      const failures: string[] = []
      const bound = messageBound(config.members.length)
      let worst = 0
      for (const malloryId of [MALLORY, MALLORY_V]) {
        for (const write of WRITES) {
          const forbidden = write.targets.some((target) => !permitsWrite(roleOf(malloryId), target))
          // Un poste visiteur juge encore les clés de partage et les rôles.
          const touchesSharing = write.targets.some((t) => t === 'meta-sharing' || t === 'roles')
          const judged = config.members.some(judgesContent) || touchesSharing
          // Une suppression d'entrée du journal est restaurée par un poste éditeur ou admin.
          const restored = write.name === 'journal : entrée supprimée' && config.members.some(judgesContent)
          for (const plan of PLANS) {
            for (const staggered of [false, true]) {
              for (const clientIds of orders(config.members.length + 1)) {
                const world = makeWorld(config.members, malloryId, clientIds)
                forge(world, write.run, plan, staggered)
                const label = `${malloryId} · ${write.name} · ${plan.name}${staggered ? ' · relais d’abord' : ''} · clientID ${clientIds.join(',')}`
                worst = Math.max(worst, world.sent())
                if (world.sent() >= bound) failures.push(`${label} : ${world.sent()} messages`)
                const prints = world.peers.map((peer) => fingerprint(peer.doc))
                if (new Set(prints).size !== 1) failures.push(`${label} : postes en désaccord`)
                if (plan === PLANS[0] && ((forbidden && judged) || restored)) {
                  if (prints[0] !== initialFingerprint) failures.push(`${label} : écriture interdite restée`)
                }
                world.dispose()
              }
            }
          }
        }
      }
      expect(failures.slice(0, 20), `${failures.length} échecs ; pire : ${worst} messages`).toEqual([])
      expect(worst).toBeLessThan(bound)
    })
  }
})

describe('garde — usage légitime jamais révoqué (réseau à files, relais, plusieurs ordres)', () => {
  const LEGIT_CONFIGS: Member[][] = [
    [user(ADMIN), user(EDITOR), user(VISITOR), anon(ANON)],
    [user(ADMIN), user(EDITOR), user(EDITOR2), user(VISITOR)],
    [user(ADMIN), user(VISITOR), user(VISITOR2), user(EDITOR)]
  ]
  const permutations = (items: number[]): number[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]))

  const scenarios: Array<{ name: string; run: (world: World) => void }> = [
    {
      name: 'un éditeur modifie et ajoute fiche, lien, commentaire, titre, type, entrée du journal',
      run: (world) => {
        const editor = world.byUser(EDITOR)
        const doc = editor.doc
        const origin = editor.handle.localOrigin
        doc.transact(() => node1(doc).set('title', 'renommé'), origin)
        world.settle()
        createNode(editor.handle, { kind: 'text', x: 10, y: 10, content: 'neuf' }, 'E')
        doc.transact(() => anyMap(getEdgesMap(doc)).set('e2', new Y.Map<unknown>()), origin)
        doc.transact(() => anyMap(getCommentsMap(doc)).set('c2', { id: 'c2', nodeId: 'n1', text: 'oui', createdAt: 3 }), origin)
        doc.transact(() => getMetaMap(doc).set('title', 'Nouveau titre'), origin)
        doc.transact(() => anyMap(getCustomTypesMap(doc)).set('custom:t2', { id: 'custom:t2', name: 'T2', icon: 'Box', color: '#111111', fields: [] }), origin)
        doc.transact(() => getLookupLog(doc).push([sampleEntry('e1')]), origin)
        world.settle()
      }
    },
    {
      name: 'transfert d’admin, puis le nouvel admin règle le partage, l’ancien édite une fiche',
      run: (world) => {
        transferAdmin(world.byUser(ADMIN).handle, EDITOR)
        world.settle()
        setAccessMode(world.byUser(EDITOR).handle, 'open', 'E')
        world.settle()
        world.byUser(ADMIN).doc.transact(() => node1(world.byUser(ADMIN).doc).set('x', 42), world.byUser(ADMIN).handle.localOrigin)
        world.settle()
        transferAdmin(world.byUser(EDITOR).handle, ADMIN)
        world.settle()
      }
    },
    {
      name: 'changements de rôle en direct (rétrograder, promouvoir, exclure), puis édition du promu',
      run: (world) => {
        const admin = world.byUser(ADMIN).handle
        setParticipantRole(admin, EDITOR, 'visitor')
        world.settle()
        setParticipantRole(admin, EDITOR, 'editor')
        world.settle()
        const editor = world.byUser(EDITOR)
        editor.doc.transact(() => node1(editor.doc).set('title', 'après promotion'), editor.handle.localOrigin)
        world.settle()
        setParticipantRole(admin, VISITOR, 'editor')
        world.settle()
        const promoted = world.byUser(VISITOR)
        createNode(promoted.handle, { kind: 'text', x: 0, y: 50, content: 'promu' }, 'V')
        world.settle()
        excludeParticipant(admin, VISITOR)
        world.settle()
      }
    }
  ]

  for (const scenario of scenarios) {
    it(scenario.name, () => {
      const failures: string[] = []
      for (const members of LEGIT_CONFIGS) {
        for (const clientIds of permutations(members.map((_, index) => index + 1))) {
          const world = makeWorld(members, null, clientIds)
          scenario.run(world)
          const label = `${members.map((m) => m.userId).join(',')} · clientID ${clientIds.join(',')}`
          if (world.revocations() !== 0) failures.push(`${label} : ${world.revocations()} révocations`)
          if (world.sent() >= messageBound(members.length)) failures.push(`${label} : ${world.sent()} messages`)
          if (new Set(world.peers.map((peer) => fingerprint(peer.doc))).size !== 1) failures.push(`${label} : désaccord`)
          world.dispose()
        }
      }
      expect(failures.slice(0, 20), `${failures.length} échecs`).toEqual([])
    })
  }

  it('rétrogradation pendant un déplacement (course) : révoquée au besoin, mais bornée et convergente', () => {
    const failures: string[] = []
    for (const members of LEGIT_CONFIGS) {
      for (const clientIds of permutations(members.map((_, index) => index + 1))) {
        const world = makeWorld(members, null, clientIds)
        // Les deux écritures partent avant que l'une ait atteint l'autre poste.
        setParticipantRole(world.byUser(ADMIN).handle, EDITOR, 'visitor')
        const editor = world.byUser(EDITOR)
        editor.doc.transact(() => node1(editor.doc).set('x', 50), editor.handle.localOrigin)
        world.settle()
        const label = `${members.map((m) => m.userId).join(',')} · clientID ${clientIds.join(',')}`
        if (world.sent() >= messageBound(members.length)) failures.push(`${label} : ${world.sent()} messages`)
        if (new Set(world.peers.map((peer) => fingerprint(peer.doc))).size !== 1) failures.push(`${label} : désaccord`)
        // Le rôle donné par l'admin n'est jamais révoqué.
        for (const peer of world.peers) if (getRolesMap(peer.doc).get(EDITOR) !== 'visitor') failures.push(`${label} : rôle révoqué`)
        world.dispose()
      }
    }
    expect(failures.slice(0, 20), `${failures.length} échecs`).toEqual([])
  })
})
