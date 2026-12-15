/**
 * Application des rôles (§6 v1.4).
 *
 * Émission : l'UI masque/désactive proprement l'édition selon le rôle
 * (BoardContext.canEdit / canManageSharing), et les opérations d'écriture ne
 * sont jamais appelées pour un visiteur.
 *
 * Réception (défense en profondeur) : `installRoleGuard` vérifie CHAQUE
 * transaction DISTANTE et révoque celles émises par un pair dont le rôle ne les
 * autorise pas — un client officiel refuse ainsi d'intégrer une modification non
 * autorisée, pas seulement de l'émettre. Limite honnête (README) : en P2P sans
 * serveur, un client modifié par un utilisateur très avancé reste une limite
 * théorique du modèle ; l'auteur d'une transaction est identifié par son
 * clientID Yjs, non falsifiable par un client officiel.
 *
 * v2.0 (T-0018) — trois correctifs, appliqués ENSEMBLE (jamais l'un sans les autres) :
 *  1. Origine : y-webrtc applique un message reçu avec l'objet `Room` comme origine, pas le
 *     provider (y-webrtc.js, `readSyncMessage(…, room)`). Jusqu'en 2.0, la garde ne jugeait
 *     donc AUCUNE transaction reçue en production. `isRemoteOrigin` reconnaît les deux.
 *  2. Rôle jugé sur l'état d'AVANT la transaction (photographie des rôles, rafraîchie après
 *     chaque transaction) : sinon un pair qui écrit `adminId = lui` avec son écriture serait
 *     déjà admin quand on le juge, et un transfert d'admin tournerait en boucle.
 *  3. Pile du gardien vidée après sa propre révocation : les écouteurs d'un `undo()` lancé
 *     dans `afterTransaction` sont différés, le gardien empilait sa révocation et gardait
 *     ainsi la valeur révoquée hors du ramasse-miettes (encodée pour chaque arrivant).
 * Plus le journal des recherches (lib/lookupLog.ts) : une suppression d'entrée venue d'un
 * autre poste n'a pas d'auteur (aucune horloge n'avance) ; elle est contrôlée à part, AVANT
 * toute sortie, et réparée par des copies insérées.
 * Garde allumée, une révocation peut elle-même être révoquée : `judge` arrête ces boucles
 * (poste visiteur qui ne juge que partage et rôles ; plafond de révocations par auteur, quelle
 * que soit la cible) ; tests/roleGuardLoops.test.ts les cherche sur un réseau qui relaie tout,
 * comme y-webrtc.
 */
import * as Y from 'yjs'
import { Room } from 'y-webrtc'
import type { Awareness } from 'y-protocols/awareness'
import type { BoardRole } from '@/types'
import type { BoardHandle } from './BoardDoc'
import {
  getCommentsMap,
  findLookupLog,
  getCustomTypesMap,
  getEdgesMap,
  getLookupLog,
  getMetaMap,
  getNodesMap,
  getRolesMap,
  LOOKUP_LOG_PURGE_KEY,
  readRoleSnapshot,
  roleFromSnapshot,
  type RoleSnapshot
} from './model'
import {
  lostLookupLogEntries,
  missingLookupLogEntries,
  restoreLookupLogEntries,
  type LookupLogEntry
} from '@/lib/lookupLog'

/** Cible d'écriture, pour la décision d'autorisation. */
export type WriteTarget =
  | 'nodes'
  | 'edges'
  | 'comments'
  | 'roles'
  | 'meta-sharing'
  | 'meta-title'
  | 'custom-types'
  | 'files'
  // v2.0 (T-0018) : journal des recherches (éditeurs et admin, jamais un visiteur).
  | 'lookup-log'

/** Clés de `meta` relevant du PARTAGE (réservées à l'admin). Les autres (titre)
 * sont éditables par un éditeur. */
const SHARING_META_KEYS = new Set([
  'accessMode',
  'accessLog',
  'adminId',
  'participantLimit',
  'shareRevocation',
  // Rotation transparente du code (§1b v1.5) : réservée à l'admin.
  'shareRotation',
  'createdAt',
  'createdBy',
  // v2.0 (T-0018) : purge du journal des recherches (époque) — admin seul.
  LOOKUP_LOG_PURGE_KEY
])

/**
 * Un rôle autorise-t-il d'écrire sur une cible donnée ? (Fonction PURE, testée.)
 *  - admin   : tout ;
 *  - éditeur : nœuds, connexions, commentaires, titre, journal des recherches —
 *              jamais les réglages de partage ni les rôles ;
 *  - visiteur: rien (lecture seule) ;
 *  - fichiers: toujours autorisés (adressés par contenu, auto-vérifiables — §1).
 */
export function permitsWrite(role: BoardRole, target: WriteTarget): boolean {
  if (target === 'files') return true
  if (role === 'admin') return true
  if (role === 'visitor') return false
  // editor
  return (
    target === 'nodes' ||
    target === 'edges' ||
    target === 'comments' ||
    target === 'meta-title' ||
    // §2 v1.8 : les types personnalisés du tableau sont éditables par un éditeur
    // (comme les nœuds/liens) — jamais par un visiteur.
    target === 'custom-types' ||
    // v2.0 (T-0018) : un éditeur inscrit ses recherches au journal.
    target === 'lookup-log'
  )
}

/**
 * v2.0 (T-0018) : la transaction vient-elle du réseau ? y-webrtc applique les messages reçus
 * avec son objet `Room` comme origine (`room.provider === provider`) ; l'origine `provider`
 * reste reconnue. Jamais `!transaction.local` : le chargement IndexedDB (origine = la
 * persistance) et la réinjection de l'état au changement de partage seraient jugés.
 */
export function isRemoteOrigin(origin: unknown, provider: unknown): boolean {
  if (provider === null || provider === undefined) return false
  return origin === provider || (origin instanceof Room && origin.provider === provider)
}

/** Remonte au type racine (nodes/edges/… ) d'un type Yjs éventuellement imbriqué. */
function rootOf(type: unknown): unknown {
  let current = type as { _item?: { parent?: unknown } | null }
  while (current._item && current._item.parent instanceof Y.AbstractType) {
    current = current._item.parent as { _item?: { parent?: unknown } | null }
  }
  return current
}

/** userId d'un état d'awareness (null si absent). */
function userIdOfState(state: unknown): string | null {
  const id = (state as { user?: { id?: unknown } } | undefined)?.user?.id
  return typeof id === 'string' && id !== '' ? id : null
}

/** userId associé à un clientID Yjs via l'awareness (null si inconnu). */
function userIdOfClient(awareness: Awareness, clientId: number): string | null {
  return userIdOfState(awareness.getStates().get(clientId))
}

/**
 * Cibles d'écriture touchées par une transaction (via `transaction.changed`,
 * en remontant au type racine pour les modifications de champ imbriquées).
 */
export function transactionTargets(
  doc: Y.Doc,
  transaction: Y.Transaction
): WriteTarget[] {
  const nodes = getNodesMap(doc)
  const edges = getEdgesMap(doc)
  const comments = getCommentsMap(doc)
  const meta = getMetaMap(doc)
  const roles = getRolesMap(doc)
  const customTypes = getCustomTypesMap(doc)
  // Sans la créer : une racine créée ici ouvrirait une transaction de plus (voir findLookupLog).
  const lookupLog = findLookupLog(doc)
  const targets = new Set<WriteTarget>()
  transaction.changed.forEach((keys, type) => {
    const root = rootOf(type as unknown)
    if (root === nodes) targets.add('nodes')
    else if (root === edges) targets.add('edges')
    else if (root === comments) targets.add('comments')
    else if (root === roles) targets.add('roles')
    else if (root === customTypes) targets.add('custom-types')
    else if (lookupLog !== undefined && root === lookupLog) targets.add('lookup-log')
    else if (root === meta) {
      keys.forEach((key) => {
        if (key !== null && SHARING_META_KEYS.has(key)) targets.add('meta-sharing')
        else targets.add('meta-title')
      })
    }
    // Le type racine `files` n'est pas gardé (toujours autorisé).
  })
  return [...targets]
}

/** clientIDs dont l'horloge a avancé dans la transaction (= auteurs). */
function authorsOf(transaction: Y.Transaction): number[] {
  const authors: number[] = []
  transaction.afterState.forEach((clock, client) => {
    if ((transaction.beforeState.get(client) ?? 0) < clock) authors.push(client)
  })
  return authors
}

/** Clés modifiées d'un type par la transaction (undefined s'il n'a pas changé). */
function changedKeysOf(transaction: Y.Transaction, type: unknown): Set<string | null> | undefined {
  let found: Set<string | null> | undefined
  transaction.changed.forEach((keys, changed) => {
    if ((changed as unknown) === type) found = keys
  })
  return found
}

/** Valeurs brutes des clés de partage (références Yjs : rien n'est copié). */
function readSharingValues(meta: Y.Map<unknown>): Map<string, unknown> {
  const values = new Map<string, unknown>()
  for (const key of SHARING_META_KEYS) values.set(key, meta.get(key))
  return values
}

/**
 * Même valeur avant et après (même référence, ou même JSON). Jamais pour un type Yjs : un
 * `Y.Text('visitor')` a le JSON de la chaîne, mais ni `roleFromSnapshot`, ni `isExcluded`,
 * ni `readMeta` ne le lisent comme elle (un visiteur redeviendrait éditeur sans être jugé).
 * L'application n'écrit que des valeurs simples dans `meta` et `roles` : une révocation
 * remet toujours une valeur simple.
 */
function sameValue(before: unknown, after: unknown): boolean {
  if (before === after) return true
  if (before === undefined || after === undefined) return false
  if (before instanceof Y.AbstractType || after instanceof Y.AbstractType) return false
  try {
    return JSON.stringify(before) === JSON.stringify(after)
  } catch {
    return false
  }
}

/**
 * Photographie suivante. L'admin connu est RETENU : une clé `adminId` vidée (une
 * suppression seule, sans auteur, n'est jamais révoquée — DECISIONS n°144) ne rend pas la
 * politique « inconnue », sinon un pair modifié pourrait l'effacer, puis se déclarer admin
 * sans être jugé. Aucune opération de l'application ne vide `adminId` d'un tableau partagé.
 */
function nextSnapshot(previous: RoleSnapshot, next: RoleSnapshot): RoleSnapshot {
  if (next.adminId === '' && previous.adminId !== '') return { adminId: previous.adminId, roles: next.roles }
  return next
}

/** Délai des autres postes avant de restaurer (le premier peut être un poste 1.9.2). */
const RESTORE_DELAY_MIN_MS = 3000
const RESTORE_DELAY_SPREAD_MS = 2000
/** Mise à jour reçue en partie (dépendance manquante) : nouvel essai, au plus N fois. */
const RESTORE_RETRY_MS = 500
const RESTORE_MAX_RETRIES = 10
/** Restaurations d'une même entrée par installation de la garde (anti-boucle). */
const MAX_RESTORES_PER_ID = 3
/** Révocations d'un même auteur (clientID), quelle que soit la cible, par installation de la
 * garde (anti-boucle, voir `judge`). */
const MAX_REVOCATIONS_PER_AUTHOR = 3

/**
 * Installe le filtre de réception : révoque toute transaction DISTANTE émise par
 * un pair dont le rôle n'autorise pas les cibles modifiées. Retourne la fonction
 * de désinstallation. Sans effet si le tableau n'est pas connecté (solo).
 *
 * `localUserId` (v2.0, facultatif) : rôle du poste local. Un poste visiteur ne restaure pas
 * les entrées du journal supprimées à tort, et ne juge que les clés de partage et les rôles
 * (voir `judge`). Sans lui, le poste compte comme éditeur (rôle par défaut).
 *
 * Fail-safe permissif : si l'auteur ou son rôle est momentanément inconnu
 * (awareness pas encore synchronisée), on N'ANNULE PAS (on évite de révoquer par
 * erreur une édition légitime) ; l'UI d'émission reste la garde principale.
 */
export function installRoleGuard(handle: BoardHandle, localUserId?: string): () => void {
  const doc = handle.doc
  const provider = handle.provider
  const awareness = handle.awareness
  if (!provider || !awareness) return () => undefined

  const meta = getMetaMap(doc)
  const roles = getRolesMap(doc)

  // UndoManager dédié aux transactions DISTANTES : sert uniquement à révoquer une
  // transaction non autorisée (restaure ajouts, modifications ET suppressions).
  // captureTimeout 0 = une entrée par transaction. Origines suivies : le provider et la
  // classe `Room` (le filtre de l'UndoManager accepte le constructeur de l'origine).
  const guard = new Y.UndoManager(
    [
      getNodesMap(doc),
      getEdgesMap(doc),
      getCommentsMap(doc),
      meta,
      roles,
      getCustomTypesMap(doc),
      getLookupLog(doc)
    ],
    { trackedOrigins: new Set<unknown>([provider, Room]), captureTimeout: 0 }
  )

  /** Photographie des rôles et des clés de partage d'AVANT la prochaine transaction. */
  let snapshot: RoleSnapshot = readRoleSnapshot(doc)
  let sharingBefore = readSharingValues(meta)
  /** Le document a-t-il déjà eu une clé `adminId`, même supprimée depuis ? (voir `judge`) */
  let adminSeenBefore = meta._map.has('adminId')
  let disposed = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const restoreCounts = new Map<string, number>()
  /** Révocations par clientID auteur, toutes cibles confondues. */
  const revocationsByAuthor = new Map<number, number>()

  const later = (run: () => void, delay: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (disposed) return
      try {
        run()
      } catch {
        /* le journal ne casse jamais la garde */
      }
    }, delay)
    timers.add(timer)
  }

  const localMayRestore = (): boolean =>
    permitsWrite(roleFromSnapshot(snapshot, localUserId ?? ''), 'lookup-log')

  /**
   * Cibles qui comptent vraiment. Une clé de partage ou un rôle RÉÉCRITS À L'IDENTIQUE ne
   * changent rien : c'est la forme d'une révocation faite par un autre poste (elle remet la
   * valeur d'avant). Les juger ferait se révoquer entre eux deux éditeurs qui ont révoqué
   * la même écriture, sans fin. Ce filtre ne couvre que ces deux cibles, et seulement si les
   * deux postes avaient la même valeur d'avant : le reste des boucles est arrêté dans `judge`
   * (un poste visiteur ne juge pas les fiches ; plafond de révocations par auteur).
   */
  const guardedTargets = (transaction: Y.Transaction): WriteTarget[] => {
    const targets = transactionTargets(doc, transaction)
    return targets.filter((target) => {
      if (target === 'meta-sharing') {
        const keys = changedKeysOf(transaction, meta)
        if (!keys) return true
        for (const key of keys) {
          if (key !== null && SHARING_META_KEYS.has(key) && !sameValue(sharingBefore.get(key), meta.get(key))) return true
        }
        return false
      }
      if (target === 'roles') {
        const keys = changedKeysOf(transaction, roles)
        if (!keys) return true
        for (const key of keys) {
          if (key === null || !sameValue(snapshot.roles.get(key), roles.get(key))) return true
        }
        return false
      }
      return true
    })
  }

  /** Juge une transaction distante ; true si elle a été révoquée. */
  const judge = (transaction: Y.Transaction): boolean => {
    const all = guardedTargets(transaction)
    // Un poste VISITEUR (ou exclu) ne juge que les clés de partage et les rôles, que le filtre
    // « à l'identique » protège. Sa révocation d'une fiche recréerait la valeur sous son propre
    // clientID, donc une écriture de visiteur, que les autres visiteurs gardés révoqueraient à
    // leur tour (6 080 révocations en 2 s à la relecture du 10/12 ; le plafond par auteur les
    // borne aujourd'hui, ce filtre évite ces révocations inutiles). Les fiches restent jugées par les éditeurs et
    // l'admin en ligne ; sans eux, la copie d'un visiteur garde l'écriture d'un client modifié.
    // Rôle local lu sur la photographie d'avant : un éditeur rétrogradé à l'instant est visiteur.
    const targets =
      roleFromSnapshot(snapshot, localUserId ?? '') === 'visitor'
        ? all.filter((target) => target === 'meta-sharing' || target === 'roles')
        : all
    if (targets.length === 0) return false
    const authors = authorsOf(transaction)
    // On NE garde QUE les éditions incrémentales à UN SEUL auteur : c'est la forme
    // d'une modification en direct. Les transactions MULTI-auteurs (synchro
    // initiale `syncStep2`, fusions d'historique) portent du contenu déjà validé
    // à l'époque de sa création — les révoquer effacerait tout le tableau à cause
    // d'un seul auteur aujourd'hui rétrogradé. Limite : un client OFFICIEL ne contrôle que
    // son propre clientID, mais un client MODIFIÉ peut joindre à son écriture la structure
    // d'un clientID fantôme (deux auteurs, jamais jugée) ou annoncer n'importe quel `user.id`
    // dans l'awareness : il passe la garde en un coup (limite théorique du modèle, README).
    if (authors.length !== 1) return false
    const userId = userIdOfClient(awareness, authors[0])
    // Rôle inconnu (awareness pas encore synchronisée) → permissif (fail-safe).
    if (userId === null) return false
    // Politique inconnue : ce document n'a JAMAIS eu de clé `adminId` (document vide d'un
    // arrivant, avant la première synchro) → permissif, comme le salon (`isPolicyReady`).
    // Sinon la synchro initiale écrite par l'admin seul serait jugée avec un rôle d'éditeur,
    // et révoquée en entier. Une clé supprimée reste dans `meta._map` (marquée supprimée),
    // même après rechargement depuis le disque : une garde posée APRÈS l'effacement de
    // `adminId` (suppression seule, jamais révoquée, DECISIONS n°144) juge donc encore, sinon
    // le visiteur qui l'a effacé se déclarerait admin chez chaque poste qui rouvre le tableau.
    if (snapshot.adminId === '' && !adminSeenBefore) return false
    // Rôle jugé sur la photographie d'AVANT la transaction, jamais sur le document modifié.
    const role = roleFromSnapshot(snapshot, userId)
    const refused = targets.filter((target) => !permitsWrite(role, target))
    if (refused.length === 0 || !guard.canUndo()) return false
    // Anti-boucle (relecture et contrôle du 10/12). Une révocation est elle-même une écriture :
    // deux postes officiels qui ne jugent pas un auteur de la même façon révoquent chacun la
    // révocation de l'autre, sans fin. Le jugement dépend des rôles et de l'admin (une clé de
    // partage ou un rôle que l'un a révoqué et l'autre laissé passer : deux auteurs, auteur
    // inconnu…), mais aussi de l'awareness, qui associe un clientID à un `user.id` : y-webrtc
    // l'applique sans vérifier qui l'envoie, et un client modifié peut y faire passer deux
    // éditeurs pour des visiteurs l'un chez l'autre (ils se révoquent alors leurs fiches).
    // Toute révocation compte donc, quelle que soit sa cible, par clientID auteur, et s'arrête
    // à 3 : aucune boucle, quelle qu'en soit la cause (essais : tests/roleGuardLoops.test.ts).
    // Rien ne distingue un poste honnête aux vues divergentes d'un attaquant : un client modifié
    // obstiné passe au 4e essai, quelle que soit la cible (et la 4e écriture d'un éditeur
    // rétrogradé dont l'interface est en retard est acceptée). Il passe déjà en un coup par la
    // forme fantôme (deux auteurs, voir plus haut) ou par une awareness usurpée.
    const count = revocationsByAuthor.get(authors[0]) ?? 0
    if (count >= MAX_REVOCATIONS_PER_AUTHOR) return false
    revocationsByAuthor.set(authors[0], count + 1)
    // Révoque la transaction non autorisée. L'annulation a l'origine de `guard`
    // (≠ provider, ≠ Room) → elle n'est pas re-filtrée, et se propage aux pairs.
    guard.undo()
    return true
  }

  /** Réinsère les entrées encore absentes (au plus 3 fois par entrée). */
  const restore = (entries: LookupLogEntry[], tries: number): void => {
    // Mise à jour reçue en partie : une purge peut avoir appliqué ses suppressions sans
    // sa nouvelle époque. Restaurer maintenant garderait des entrées purgées.
    if (doc.store.pendingStructs !== null && tries < RESTORE_MAX_RETRIES) {
      later(() => restore(entries, tries + 1), RESTORE_RETRY_MS)
      return
    }
    if (!localMayRestore()) return
    const allowed = entries.filter((entry) => (restoreCounts.get(entry.id) ?? 0) < MAX_RESTORES_PER_ID)
    const missing = missingLookupLogEntries(doc, allowed)
    if (missing.length === 0) return
    for (const entry of missing) restoreCounts.set(entry.id, (restoreCounts.get(entry.id) ?? 0) + 1)
    restoreLookupLogEntries(doc, missing)
  }

  /**
   * Un seul poste d'abord : l'éditeur ou l'admin au plus petit clientID de l'awareness
   * restaure aussitôt ; les autres attendent 3 à 5 s puis ne restaurent que ce qui manque
   * encore (sinon N éditeurs feraient N copies de chaque entrée).
   */
  const scheduleRestore = (entries: LookupLogEntry[]): void => {
    if (!localMayRestore()) return
    const localClient = typeof awareness.clientID === 'number' ? awareness.clientID : doc.clientID
    let first = true
    awareness.getStates().forEach((state, clientId) => {
      if (clientId >= localClient) return
      const userId = userIdOfState(state)
      if (userId !== null && permitsWrite(roleFromSnapshot(snapshot, userId), 'lookup-log')) first = false
    })
    const delay = first ? 0 : RESTORE_DELAY_MIN_MS + Math.random() * RESTORE_DELAY_SPREAD_MS
    later(() => restore(entries, 0), delay)
  }

  const onAfter = (transaction: Y.Transaction): void => {
    let lost: LookupLogEntry[] = []
    let revoked = false
    try {
      // Sa propre révocation n'est jamais jugée (le `finally` vide quand même la pile).
      // Seules les transactions distantes sont filtrées (les locales passent par l'UI,
      // déjà gardée ; le chargement IndexedDB a une autre origine).
      if (transaction.origin !== guard && isRemoteOrigin(transaction.origin, provider)) {
        // AVANT toute sortie et tout undo : une suppression seule n'a pas d'auteur.
        try {
          lost = lostLookupLogEntries(doc, transaction)
        } catch {
          lost = []
        }
        revoked = judge(transaction)
      }
    } finally {
      // Après CHAQUE transaction, quelle que soit son origine : la pile du gardien est
      // vidée (sinon il garde ce qu'il a révoqué), et la photographie des rôles est
      // reprise (après un `undo()`, le document est déjà revenu à l'état d'avant).
      guard.clear()
      snapshot = nextSnapshot(snapshot, readRoleSnapshot(doc))
      sharingBefore = readSharingValues(meta)
      adminSeenBefore = meta._map.has('adminId')
    }
    // Une transaction révoquée par `undo()` a déjà tout remis, journal compris.
    if (!revoked && lost.length > 0) scheduleRestore(lost)
  }

  doc.on('afterTransaction', onAfter)
  return () => {
    disposed = true
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    doc.off('afterTransaction', onAfter)
    guard.destroy()
  }
}
