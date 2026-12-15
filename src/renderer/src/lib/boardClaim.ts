/**
 * v2.0 — une application, plusieurs fenêtres : un même tableau n'est ouvert que dans
 * UNE fenêtre à la fois.
 *
 * Pourquoi : toutes les fenêtres partagent la même base IndexedDB, mais y-indexeddb ne
 * lit la base qu'à l'ouverture, et un tableau solo n'a aucun canal entre fenêtres. Deux
 * fenêtres sur le même tableau afficheraient deux contenus qui divergent en silence
 * (et, pour un tableau partagé, le même utilisateur compterait deux fois).
 *
 * L'arbitre est le processus principal (`boards:claim`) : il tient le registre
 * « tableau → fenêtre », refuse la seconde et affiche LUI-MÊME le dialogue natif
 * (« déjà ouvert dans une autre fenêtre », bouton pour y aller). Ici : de simples
 * appels au pont, tolérants à son absence (aperçu web, tests : une seule fenêtre).
 */
type Lang = 'fr' | 'en' | 'pl'

type ClaimBridge = Partial<Pick<Window['cosint'], 'claimBoard' | 'checkBoardFree' | 'releaseBoard'>>

function bridge(): ClaimBridge | null {
  if (typeof window === 'undefined' || typeof window.cosint === 'undefined') return null
  return window.cosint
}

/**
 * Réserve le tableau pour cette fenêtre, AVANT de l'ouvrir. false : il est ouvert
 * ailleurs (l'utilisateur en a déjà été informé) — ne pas l'ouvrir.
 * Pont absent ou en panne : true (une seule fenêtre possible, ou garde indisponible —
 * on ne bloque pas l'accès aux tableaux, dont les données ne risquent rien).
 */
export async function claimBoard(boardId: string, lang: Lang): Promise<boolean> {
  const api = bridge()
  if (!api || typeof api.claimBoard !== 'function') return true
  try {
    return (await api.claimBoard(boardId, lang)) !== false
  } catch {
    return true
  }
}

/**
 * Avant « Supprimer de ce poste » : false si une AUTRE fenêtre a ce tableau ouvert
 * (dialogue natif déjà affiché). Pont en panne : false — on ne supprime pas à l'aveugle.
 */
export async function isBoardFreeToDelete(boardId: string, lang: Lang): Promise<boolean> {
  const api = bridge()
  if (!api || typeof api.checkBoardFree !== 'function') return true
  try {
    return (await api.checkBoardFree(boardId, lang)) === true
  } catch {
    return false
  }
}

/**
 * « Rejoindre » avec un code : tableau DÉJÀ connu de ce poste sous un autre identifiant
 * que celui dérivé du code (tableau créé ici puis partagé, ou code changé depuis).
 * Il faut alors rouvrir CE tableau — par son identifiant, donc par la garde « un tableau
 * = une fenêtre » — au lieu d'en créer une seconde copie locale sous l'identifiant
 * dérivé, que la garde ne reconnaîtrait pas. null : aucun, suivre le parcours normal.
 * Plusieurs candidats : le plus récemment ouvert.
 */
export function knownBoardForCode<T extends { boardId: string; shareCode: string | null; lastOpenedAt: number }>(
  entries: readonly T[],
  code: string,
  derivedBoardId: string
): T | null {
  let best: T | null = null
  for (const entry of entries) {
    if (entry.shareCode !== code || entry.boardId === derivedBoardId) continue
    if (best === null || entry.lastOpenedAt > best.lastOpenedAt) best = entry
  }
  return best
}

/** Rend le tableau (retour à l'accueil, remplacement par un autre). Ne lève jamais. */
export function releaseBoard(boardId: string): void {
  const api = bridge()
  if (!api || typeof api.releaseBoard !== 'function') return
  try {
    void api.releaseBoard(boardId).catch(() => undefined)
  } catch {
    // pont indisponible : la fermeture de la fenêtre rendra le tableau
  }
}

/**
 * Enchaînement d'ouverture d'un tableau dans cette fenêtre, réservation comprise :
 *  - `currentId` : tableau déjà affiché ici (null à l'accueil). Rouvrir le MÊME tableau
 *    (reconfiguration du partage) ne redemande rien ;
 *  - réservation refusée → null, rien n'est ouvert ;
 *  - `open` échoue (ou rend null) → la réservation est rendue ;
 *  - réussite → l'ancien tableau est rendu.
 */
export async function openWithClaim<T>(
  boardId: string,
  currentId: string | null,
  lang: Lang,
  open: () => Promise<T | null>
): Promise<T | null> {
  const fresh = currentId !== boardId
  if (fresh && !(await claimBoard(boardId, lang))) return null
  let opened: T | null = null
  try {
    opened = await open()
    return opened
  } finally {
    if (fresh) {
      if (opened === null) releaseBoard(boardId)
      else if (currentId !== null) releaseBoard(currentId)
    }
  }
}
