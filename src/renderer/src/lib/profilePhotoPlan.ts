/**
 * v2.0 — photos de profil d'une recherche (spec D2) : QUOI demander et OÙ ranger ce qui
 * revient. Module PUR (ni DOM ni Yjs) → testable sous Node (tests/profilePhotoPlan.test.ts).
 *
 *  - `photoWants` : adresses d'images à demander au main après l'écriture des résultats —
 *    lignes des fiches de résultats écrites par CETTE recherche qui ont une adresse https
 *    et pas encore de photo, puis fiches de compte créées directement (`plan.previewImages`) ;
 *    comptes confirmés d'abord, sans doublon, au plus 80.
 *  - `photoWrites` : sur le tableau RELU après le téléchargement, lignes à compléter
 *    (`avatarHash` / `bannerHash` selon la forme, `imageUrl` retirée) et fiches à orner
 *    (photo insérée EN TÊTE avec son mode d'affichage). Une fiche disparue (annulation),
 *    qui n'est plus une entité, pleine (12 images), qui a déjà cette image ou déjà une image
 *    affichée de la même façon (choix de l'utilisateur) n'est pas touchée.
 */
import type { BoardNodeData, EntityImage, ModuleResultList } from '@/types'
import type { ModuleRunPlan } from '@/lib/resultLists'
import { cloneResultList, promotedNodeId } from '@/lib/resultListModel'
import { stateFieldBadge } from '@/lib/resultState'
import { cloneEntityImages, MAX_ENTITY_IMAGES } from '@/lib/entityImages'
import { PHOTO_LIMITS, type PhotoShape } from '@shared/profilePhotos'

/** Photo rangée dans les fichiers du tableau, prête à être référencée. */
export interface StoredPhoto {
  hash: string
  width: number
  height: number
  shape: PhotoShape
}

export interface PhotoWrites {
  /** Listes réécrites (seulement celles qui changent). */
  lists: Array<{ cardId: string; results: ModuleResultList }>
  /** Galeries réécrites : la liste COMPLÈTE à poser sur le nœud. */
  images: Array<{ nodeId: string; images: EntityImage[] }>
}

/** Ce que la recherche a écrit (sous-ensemble de ModuleRunPlan). */
export type PhotoPlanInput = Pick<ModuleRunPlan, 'cardNodes' | 'cardUpdates' | 'previewImages'>

/** Ids des fiches de résultats écrites par la recherche (neuves puis mises à jour). */
function planCardIds(plan: PhotoPlanInput): string[] {
  const ids: string[] = []
  for (const node of plan.cardNodes ?? []) if (!ids.includes(node.id)) ids.push(node.id)
  for (const update of plan.cardUpdates ?? []) if (!ids.includes(update.id)) ids.push(update.id)
  return ids
}

/** Listes ACTUELLES (tableau relu) des fiches de résultats de la recherche encore présentes. */
function currentLists(plan: PhotoPlanInput, byId: ReadonlyMap<string, BoardNodeData>): ModuleResultList[] {
  const lists: ModuleResultList[] = []
  for (const id of planCardIds(plan)) {
    const card = byId.get(id)
    if (card && card.kind === 'entity' && card.results) lists.push(card.results)
  }
  return lists
}

/**
 * Adresses à demander, d'après le tableau relu (`nodes`) : lignes des fiches de résultats
 * de la recherche (neuves puis mises à jour) avec `imageUrl` et sans photo, puis fiches de
 * compte créées directement, encore présentes et sans image ; confirmées d'abord (ordre
 * stable), sans doublon, au plus PHOTO_LIMITS.maxPerRun. Une fiche retirée entre-temps
 * (annulation) ne demande plus rien.
 */
export function photoWants(plan: PhotoPlanInput, nodes: readonly BoardNodeData[]): string[] {
  const confirmed: string[] = []
  const others: string[] = []
  const seen = new Set<string>()
  const add = (url: string | undefined, isConfirmed: boolean): void => {
    // https seul : le main ignore le reste ; demandé, il prendrait une des 80 places.
    if (typeof url !== 'string' || !url.startsWith('https://')) return
    if (seen.has(url)) {
      // Une même image vue d'abord sur une ligne non confirmée puis confirmée : remontée.
      if (isConfirmed && others.includes(url)) {
        others.splice(others.indexOf(url), 1)
        confirmed.push(url)
      }
      return
    }
    seen.add(url)
    ;(isConfirmed ? confirmed : others).push(url)
  }
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const list of currentLists(plan, byId)) {
    for (const item of list.items) {
      if (!item.imageUrl || item.avatarHash || item.bannerHash) continue
      add(item.imageUrl, item.status === 'confirmed')
    }
  }
  for (const { nodeId, imageUrl } of plan.previewImages ?? []) {
    const node = byId.get(nodeId)
    if (!node || node.kind !== 'entity') continue
    if ((node.images ?? []).length > 0) continue
    add(imageUrl, (node.fields ?? []).some((field) => stateFieldBadge(field) === 'confirmed'))
  }
  return [...confirmed, ...others].slice(0, PHOTO_LIMITS.maxPerRun)
}

/** Galerie avec la photo en tête, ou null si la fiche ne doit pas la recevoir. */
function withPhoto(node: BoardNodeData | undefined, photo: StoredPhoto): EntityImage[] | null {
  if (!node || node.kind !== 'entity') return null
  const images = node.images ?? []
  if (images.length >= MAX_ENTITY_IMAGES) return null
  if (images.some((image) => image.hash === photo.hash)) return null
  // Une image déjà affichée de cette façon (choisie par l'utilisateur ou un pair) prime.
  if (images.some((image) => image.display === photo.shape)) return null
  const entry: EntityImage = { hash: photo.hash, display: photo.shape }
  if (Number.isFinite(photo.width) && photo.width > 0) entry.width = Math.round(photo.width)
  if (Number.isFinite(photo.height) && photo.height > 0) entry.height = Math.round(photo.height)
  return [entry, ...cloneEntityImages(images)]
}

/**
 * Écritures à faire, calculées sur le tableau RELU (`nodes`) juste avant la transaction :
 *  - lignes des fiches de la recherche encore présentes : `avatarHash` ou `bannerHash`
 *    (selon la forme) posé, `imageUrl` retirée — jamais une ligne qui a déjà une photo ;
 *  - fiches de compte créées par la recherche (`previewImages`) et fiches déjà sorties
 *    d'une ligne (`rn-<id>`) : la photo en tête, avec son mode d'affichage.
 */
export function photoWrites(
  photos: ReadonlyMap<string, StoredPhoto>,
  nodes: readonly BoardNodeData[],
  plan: PhotoPlanInput
): PhotoWrites {
  const out: PhotoWrites = { lists: [], images: [] }
  if (photos.size === 0) return out
  const byId = new Map(nodes.map((node) => [node.id, node]))
  /** Galeries déjà calculées (une fiche visée deux fois ne reçoit qu'une photo de chaque forme). */
  const pending = new Map<string, EntityImage[]>()
  const attach = (nodeId: string, photo: StoredPhoto): void => {
    const base = byId.get(nodeId)
    const current = pending.has(nodeId) && base ? { ...base, images: pending.get(nodeId) } : base
    const next = withPhoto(current, photo)
    if (next) pending.set(nodeId, next)
  }

  for (const cardId of planCardIds(plan)) {
    const card = byId.get(cardId)
    if (!card || card.kind !== 'entity' || !card.results) continue
    const list = cloneResultList(card.results)
    let changed = false
    for (const item of list.items) {
      if (!item.imageUrl) continue
      const photo = photos.get(item.imageUrl)
      if (!photo) continue
      if (!item.avatarHash && !item.bannerHash) {
        if (photo.shape === 'banner') item.bannerHash = photo.hash
        else item.avatarHash = photo.hash
        delete item.imageUrl
        changed = true
      }
      // Ligne déjà sortie sur le tableau (avant l'arrivée de la photo) : la fiche la reçoit aussi.
      attach(promotedNodeId(item.id), photo)
    }
    if (changed) out.lists.push({ cardId, results: list })
  }
  for (const { nodeId, imageUrl } of plan.previewImages ?? []) {
    const photo = photos.get(imageUrl)
    if (photo) attach(nodeId, photo)
  }
  for (const [nodeId, images] of pending) out.images.push({ nodeId, images })
  return out
}
