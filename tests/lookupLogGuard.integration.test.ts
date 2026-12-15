/**
 * T-0018 (L10, lot A) — garde de réception du journal des recherches, avec le VRAI
 * y-webrtc sur le BroadcastChannel de Node (banc de tests/p2p.integration.test.ts).
 *
 * C'est le chemin de production : y-webrtc applique chaque message reçu avec son objet
 * `Room` comme origine (essai E3 du brief). Jusqu'en 2.0, la garde attendait le provider :
 * elle ne jugeait donc rien. Ici :
 *  - une entrée insérée par un VISITEUR (client modifié) est révoquée par le poste de
 *    l'admin, et la révocation revient chez le visiteur ;
 *  - une entrée supprimée par un ÉDITEUR (client modifié) est restaurée par le poste de
 *    l'admin (copie insérée), et la copie revient chez l'éditeur.
 *
 * Chaque client charge sa propre instance des modules (vi.resetModules) : y-webrtc y est
 * forcé dans le pipeline Vite (vitest.config.ts), la classe `Room` lue par la garde est donc
 * celle du client. Les deux postes fautifs ne portent pas la garde (client modifié).
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { PresenceUser } from '@/types'
import type { TraceLookupLogEntry } from '@/lib/lookupLog'

/** Charge une instance isolée des modules de synchro (un « client »). */
async function loadClient(): Promise<{
  shareCode: typeof import('@/lib/shareCode')
  boardDoc: typeof import('@/sync/BoardDoc')
  boardOps: typeof import('@/sync/boardOps')
  model: typeof import('@/sync/model')
  roleGuard: typeof import('@/sync/roleGuard')
  lookupLog: typeof import('@/lib/lookupLog')
  webrtc: typeof import('y-webrtc')
}> {
  vi.resetModules()
  return {
    shareCode: await import('@/lib/shareCode'),
    boardDoc: await import('@/sync/BoardDoc'),
    boardOps: await import('@/sync/boardOps'),
    model: await import('@/sync/model'),
    roleGuard: await import('@/sync/roleGuard'),
    lookupLog: await import('@/lib/lookupLog'),
    webrtc: await import('y-webrtc')
  }
}

/** Attend qu'une condition devienne vraie (échec au-delà de timeoutMs). */
function waitFor(check: () => boolean, timeoutMs: number, label: string): Promise<number> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const poll = (): void => {
      if (check()) {
        resolve(Date.now() - started)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Délai dépassé (${timeoutMs} ms) : ${label}`))
        return
      }
      setTimeout(poll, 25)
    }
    poll()
  })
}

function identity(id: string, name: string): PresenceUser {
  return {
    id,
    name,
    color: '#3b82f6',
    avatar: { type: 'initials', value: '' },
    role: 'Analyste',
    status: 'available'
  }
}

/** L'awareness de ce poste connaît-elle ce userId ? */
function knows(awareness: { getStates: () => Map<number, unknown> } | null, userId: string): boolean {
  if (!awareness) return false
  for (const state of awareness.getStates().values()) {
    if ((state as { user?: { id?: unknown } } | undefined)?.user?.id === userId) return true
  }
  return false
}

function sampleEntry(id: string): TraceLookupLogEntry {
  return {
    v: 1,
    id,
    at: Date.now(),
    by: 'Testeur',
    kind: 'username',
    target: 'alice_cible',
    durationMs: 1500,
    found: 1,
    added: 1,
    tools: [{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 1 }]
  }
}

const ADMIN = 'user-admin-integration'
const VISITOR = 'user-visitor-integration'
const EDITOR = 'user-editor-integration'

const cleanups: Array<() => void> = []
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) {
    try {
      cleanup()
    } catch {
      /* déjà détruit */
    }
  }
  // Laisse les destructions asynchrones (clé y-webrtc) se terminer.
  await new Promise((resolve) => setTimeout(resolve, 200))
})

describe('journal des recherches — garde de réception, vrai y-webrtc', () => {
  it(
    'une entrée insérée par un VISITEUR est révoquée par le poste de l’admin (origine Room)',
    { timeout: 20000 },
    async () => {
      const clientA = await loadClient()
      const clientB = await loadClient()
      const code = clientA.shareCode.generateShareCode()
      const secret = clientA.shareCode.generateSessionSecret()

      // ——— A : l'admin, poste officiel gardé ———
      const handleA = await clientA.boardDoc.openBoard({
        boardId: 'board-' + code,
        shareCode: code,
        signalingUrls: [],
        sessionSecret: secret,
        persist: false
      })
      cleanups.push(() => handleA.destroy())
      clientA.boardOps.initBoardMeta(handleA, 'Journal', 'admin', 'approval', ADMIN)
      clientA.boardOps.setParticipantRole(handleA, VISITOR, 'visitor')
      cleanups.push(clientA.roleGuard.installRoleGuard(handleA, ADMIN))
      let revocations = 0
      const logOrigins: unknown[] = []
      handleA.doc.on('afterTransaction', (transaction: Y.Transaction) => {
        if (transaction.origin instanceof Y.UndoManager) revocations++
        else if (clientA.model.findLookupLog(handleA.doc) !== undefined) {
          transaction.changed.forEach((_keys, type) => {
            if ((type as unknown) === clientA.model.getLookupLog(handleA.doc)) logOrigins.push(transaction.origin)
          })
        }
      })

      // ——— B : le visiteur, client modifié (sans garde) ———
      const handleB = await clientB.boardDoc.openBoard({
        boardId: 'board-' + code,
        shareCode: code,
        signalingUrls: [],
        sessionSecret: secret,
        persist: false
      })
      cleanups.push(() => handleB.destroy())
      clientA.boardDoc.setLocalPresence(handleA, identity(ADMIN, 'admin'))
      clientB.boardDoc.setLocalPresence(handleB, identity(VISITOR, 'visiteur'))

      await waitFor(() => clientB.model.readMeta(handleB.doc).adminId === ADMIN, 3000, 'politique reçue par B')
      await waitFor(() => clientB.model.getRolesMap(handleB.doc).get(VISITOR) === 'visitor', 3000, 'rôle reçu par B')
      await waitFor(() => knows(handleA.awareness, VISITOR), 3000, 'B visible dans l’awareness de A')

      // B écrit dans le journal malgré son rôle.
      expect(clientB.lookupLog.appendLookupLogEntry(handleB, sampleEntry('visiteur-1'))).toBe('ok')
      expect(clientB.model.getLookupLog(handleB.doc).length).toBe(1)

      await waitFor(() => revocations >= 1, 3000, 'révocation chez A')
      expect(clientA.model.getLookupLog(handleA.doc).length).toBe(0)
      // L'écriture est arrivée avec l'objet Room de y-webrtc comme origine (chemin de production).
      expect(logOrigins.some((origin) => origin instanceof clientA.webrtc.Room)).toBe(true)
      // La révocation revient chez le visiteur.
      await waitFor(() => clientB.model.getLookupLog(handleB.doc).length === 0, 3000, 'révocation reçue par B')
      expect(clientB.lookupLog.readLookupLog(handleB.doc)).toEqual([])
      expect(revocations).toBe(1)
    }
  )

  it(
    'une entrée supprimée par un ÉDITEUR est restaurée par le poste de l’admin',
    { timeout: 20000 },
    async () => {
      const clientA = await loadClient()
      const clientC = await loadClient()
      const code = clientA.shareCode.generateShareCode()
      const secret = clientA.shareCode.generateSessionSecret()

      const handleA = await clientA.boardDoc.openBoard({
        boardId: 'board-' + code,
        shareCode: code,
        signalingUrls: [],
        sessionSecret: secret,
        persist: false
      })
      cleanups.push(() => handleA.destroy())
      clientA.boardOps.initBoardMeta(handleA, 'Journal', 'admin', 'approval', ADMIN)
      cleanups.push(clientA.roleGuard.installRoleGuard(handleA, ADMIN))
      let restores = 0
      handleA.doc.on('afterTransaction', (transaction: Y.Transaction) => {
        if (transaction.origin === clientA.lookupLog.LOOKUP_LOG_RESTORE_ORIGIN) restores++
      })
      expect(clientA.lookupLog.appendLookupLogEntry(handleA, sampleEntry('admin-1'))).toBe('ok')

      // ——— C : un éditeur, client modifié (sans garde) ———
      const handleC = await clientC.boardDoc.openBoard({
        boardId: 'board-' + code,
        shareCode: code,
        signalingUrls: [],
        sessionSecret: secret,
        persist: false
      })
      cleanups.push(() => handleC.destroy())
      clientA.boardDoc.setLocalPresence(handleA, identity(ADMIN, 'admin'))
      clientC.boardDoc.setLocalPresence(handleC, identity(EDITOR, 'éditeur'))

      await waitFor(
        () => clientC.lookupLog.readLookupLog(handleC.doc).some((entry) => entry.id === 'admin-1'),
        3000,
        'entrée reçue par C'
      )
      await waitFor(() => knows(handleA.awareness, EDITOR), 3000, 'C visible dans l’awareness de A')

      // C supprime l'entrée : une suppression seule, sans auteur, jamais révoquée par undo().
      handleC.doc.transact(() => clientC.model.getLookupLog(handleC.doc).delete(0, 1))
      expect(clientC.lookupLog.readLookupLog(handleC.doc)).toEqual([])

      // A restaure : aussitôt s'il a le plus petit clientID, sinon après 3 à 5 s.
      await waitFor(() => restores >= 1, 8000, 'restauration chez A')
      expect(clientA.lookupLog.readLookupLog(handleA.doc).map((entry) => entry.id)).toEqual(['admin-1'])
      expect(clientA.model.getLookupLog(handleA.doc).length).toBe(1)
      await waitFor(
        () => clientC.lookupLog.readLookupLog(handleC.doc).some((entry) => entry.id === 'admin-1'),
        3000,
        'copie restaurée reçue par C'
      )
      expect(restores).toBe(1)
    }
  )
})
