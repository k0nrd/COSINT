/**
 * v2.0 — photos de profil d'une recherche terminée (spec D2, décision 8) : demande au main,
 * DÉCODAGE ici (renderer sandboxé), rangement dans les fichiers du tableau.
 *
 * Déroulé, après l'écriture des résultats (useModuleRuns.applyReport) :
 *  1. rien du tout si l'on ne peut pas modifier le tableau (visiteur), en « 100 % local »,
 *     si le réglage « Télécharger les photos de profil trouvées » est décoché, sans pont
 *     IPC, ou si aucune photo ne manque ;
 *  2. le main télécharge (parmi les adresses de SON rapport) et rend des OCTETS vérifiés ;
 *     le réglage décoché, « 100 % local » ou le tableau fermé pendant l'attente
 *     interrompent tout (demande d'arrêt au main) ;
 *  3. chaque photo est revérifiée (octets magiques, dimensions), décodée par
 *     `createImageBitmap` (orientation EXIF appliquée), recadrée — carré de 128 px, ou
 *     bannière 600 × 200 au plus —, réencodée en PNG ou en WebP (le plus léger), bornée à
 *     96 Kio, puis rangée par hash (`registerFile`, une photo après l'autre) ;
 *  4. une SEULE transaction, SON PROPRE pas d'annulation (origine locale, entre deux
 *     `stopCapturing`), pose les hashes dans les lignes et les photos sur les fiches,
 *     calculée sur le tableau relu à cet instant (une fiche retirée entre-temps est
 *     ignorée) ; auteur et date des fiches inchangés. Ctrl+Z retire d'abord les photos, puis
 *     la recherche : jamais une recherche annulée dont la liste réécrite resterait. Si le
 *     pas de la recherche a déjà été annulé à l'arrivée des photos, rien n'est rangé ni
 *     écrit (la pile « Rétablir » de l'utilisateur est préservée).
 *
 * Le renderer ne charge JAMAIS l'adresse d'une photo (la CSP n'est pas élargie) : l'adresse
 * ne sert que de clé. Tout échec est silencieux (la fiche garde ses initiales).
 */
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { registerFile } from '@/sync/files'
import { getNodesMap, readAllNodes } from '@/sync/model'
import { resultListToJson } from '@/lib/resultListModel'
import { cloneEntityImages } from '@/lib/entityImages'
import { photoWants, photoWrites, type PhotoPlanInput, type StoredPhoto } from '@/lib/profilePhotoPlan'
import { useSettings } from '@/store/settings'
import {
  checkPhotoBytes,
  PHOTO_LIMITS,
  photoSizeAcceptable,
  planPhoto,
  type PhotoBytes,
  type PhotoFetchResult,
  type PhotoRequest,
  type PhotoShape
} from '@shared/profilePhotos'

export interface DecodedPhoto {
  dataUrl: string
  width: number
  height: number
  shape: PhotoShape
}

/** Pont IPC utilisé (sous-ensemble de window.cosint). */
export interface PhotoApi {
  modulesFetchPhotos: (req: PhotoRequest) => Promise<PhotoFetchResult>
  modulesCancelPhotos?: () => Promise<boolean>
}

// ——— Décodage (DOM) ———

interface BitmapLike {
  width: number
  height: number
  close?: () => void
}

interface ContextLike {
  imageSmoothingEnabled: boolean
  imageSmoothingQuality: ImageSmoothingQuality
  drawImage: (image: never, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void
}

interface CanvasLike {
  getContext: (kind: '2d') => ContextLike | null
  toDataURL: (type: string, quality?: number) => string
}

/** Environnement de décodage (DOM réel, ou faux dans les tests). */
export interface PhotoCanvasEnv {
  createImageBitmap: (blob: Blob, options: ImageBitmapOptions) => Promise<BitmapLike>
  createCanvas: (width: number, height: number) => CanvasLike
}

function domCanvasEnv(): PhotoCanvasEnv | null {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  return {
    createImageBitmap: (blob, options) => createImageBitmap(blob, options),
    createCanvas: (width, height) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      return canvas as unknown as CanvasLike
    }
  }
}

const OUTPUT_RE = /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/** Octets réels d'une data-URL base64 (sans le préfixe). */
function payloadBytes(dataUrl: string): number {
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return Math.floor((payload.length * 3) / 4) - padding
}

/** Data-URL produite acceptable : PNG ou WebP base64, sous la borne de sortie. */
function fits(dataUrl: unknown): dataUrl is string {
  return typeof dataUrl === 'string' && OUTPUT_RE.test(dataUrl) && payloadBytes(dataUrl) <= PHOTO_LIMITS.maxOutputBytes
}

/**
 * PNG ou WebP (qualité 0,85), le plus léger des deux sous la borne de sortie ; à défaut,
 * WebP qualité 0,7 ; sinon null. Sans encodeur WebP, le canvas rend du PNG : ignoré.
 */
function smallestEncoding(canvas: CanvasLike): string | null {
  const webp = (quality: number): string | null => {
    const out = canvas.toDataURL('image/webp', quality)
    return typeof out === 'string' && out.startsWith('data:image/webp;') ? out : null
  }
  const candidates = [canvas.toDataURL('image/png'), webp(0.85)].filter(fits)
  if (candidates.length > 0) return candidates.reduce((best, next) => (next.length < best.length ? next : best))
  const lighter = webp(0.7)
  return fits(lighter) ? lighter : null
}

/**
 * Décode, recadre et réencode UNE photo reçue du main ; null pour tout échec (initiales).
 * Les octets sont revérifiés ici (zone du renderer, mais donnée venue du réseau) : type
 * reconnu à ses octets magiques et dimensions d'en-tête bornées AVANT tout décodage.
 */
export async function decodeProfilePhoto(
  photo: Pick<PhotoBytes, 'bytes'>,
  env: PhotoCanvasEnv | null = domCanvasEnv()
): Promise<DecodedPhoto | null> {
  if (!env) return null
  try {
    const mime = checkPhotoBytes(photo?.bytes)
    if (!mime) return null
    const copy = new Uint8Array(photo.bytes.length)
    copy.set(photo.bytes)
    const bitmap = await env.createImageBitmap(new Blob([copy], { type: mime }), { imageOrientation: 'from-image' })
    try {
      // Taille DÉCODÉE revérifiée : un en-tête qui ment (AVIF dont les `ispe` ne disent pas
      // la vraie taille) ne fait pas traiter une image géante par le canvas.
      if (!photoSizeAcceptable({ width: bitmap.width, height: bitmap.height })) return null
      // Dimensions de l'image ORIENTÉE (une rotation EXIF échange largeur et hauteur).
      const plan = planPhoto(bitmap.width, bitmap.height)
      if (!plan) return null
      const canvas = env.createCanvas(plan.width, plan.height)
      const context = canvas.getContext('2d')
      if (!context) return null
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      const { crop } = plan
      context.drawImage(bitmap as never, crop.x, crop.y, crop.width, crop.height, 0, 0, plan.width, plan.height)
      const dataUrl = smallestEncoding(canvas)
      return dataUrl ? { dataUrl, width: plan.width, height: plan.height, shape: plan.shape } : null
    } finally {
      try {
        bitmap.close?.()
      } catch {
        // déjà libérée
      }
    }
  } catch {
    return null
  }
}

// ——— Demande et rangement ———

function photoApi(): PhotoApi | null {
  if (typeof window === 'undefined' || typeof window.cosint === 'undefined') return null
  const api = window.cosint as Partial<PhotoApi>
  return typeof api.modulesFetchPhotos === 'function' ? (api as PhotoApi) : null
}

/** Réglages : jamais en « 100 % local », jamais réglage décoché. */
export function profilePhotosAllowed(): boolean {
  const state = useSettings.getState()
  return state.networkMode !== 'local' && state.profilePhotos !== false
}

export interface ApplyProfilePhotosArgs {
  handle: BoardHandle
  runId: string | null
  plan: PhotoPlanInput
  /** Relu à chaque étape : un passage en visiteur pendant le téléchargement arrête tout. */
  canEdit: boolean | (() => boolean)
  /**
   * Pas d'annulation écrit par la recherche (dernier élément de `handle.undo.undoStack`
   * juste après sa transaction), ou null si elle n'en a pas écrit. Absent de la pile à
   * l'arrivée des photos = recherche annulée (Ctrl+Z) : rien n'est rangé.
   */
  undoStep?: unknown
}

export interface ApplyProfilePhotosDeps {
  api?: PhotoApi | null
  decode?: (photo: PhotoBytes) => Promise<DecodedPhoto | null>
  register?: (handle: BoardHandle, dataUrl: string, dims: { width: number; height: number }) => Promise<string | null>
  allowed?: () => boolean
  /** Abonnement aux réglages (réglage décoché ou « 100 % local » pendant l'attente). */
  subscribe?: (listener: () => void) => () => void
}

const LEGACY_IMAGE_KEYS = ['imageHash', 'imageWidth', 'imageHeight'] as const

/**
 * Demande, décode et range les photos de profil d'une recherche. Renvoie le nombre de
 * photos rangées (0 si rien n'a été fait). Ne lève jamais, n'affiche rien.
 */
export async function fetchAndApplyProfilePhotos(
  args: ApplyProfilePhotosArgs,
  deps: ApplyProfilePhotosDeps = {}
): Promise<number> {
  const canEdit = typeof args.canEdit === 'function' ? args.canEdit : (): boolean => args.canEdit === true
  const allowed = deps.allowed ?? profilePhotosAllowed
  const undo = args.handle.undo
  const step = args.undoStep ?? null
  /** La recherche a été annulée depuis (son pas n'est plus dans la pile d'annulation). */
  const runUndone = (): boolean => step !== null && !(undo?.undoStack ?? []).includes(step as never)
  let unsubscribe: () => void = () => undefined
  let closed = false
  let onDestroy: (() => void) | null = null
  try {
    const api = deps.api === undefined ? photoApi() : deps.api
    if (!api || typeof args.runId !== 'string' || args.runId === '') return 0
    if (!canEdit() || !allowed()) return 0
    const wants = photoWants(args.plan, readAllNodes(args.handle.doc))
    if (wants.length === 0) return 0

    let stopped = false
    const stop = (): void => {
      if (stopped) return
      stopped = true
      try {
        void api.modulesCancelPhotos?.()?.catch(() => undefined)
      } catch {
        // pont absent
      }
    }
    const subscribe = deps.subscribe ?? ((listener: () => void) => useSettings.subscribe(listener))
    unsubscribe = subscribe(() => {
      if (!allowed()) stop()
    })
    // Tableau fermé pendant l'attente : les téléchargements de cette fenêtre s'arrêtent.
    onDestroy = (): void => {
      closed = true
      stop()
    }
    args.handle.doc.on('destroy', onDestroy)
    const live = (): boolean => !stopped && !closed && canEdit() && allowed() && !runUndone()

    const result = await api.modulesFetchPhotos({ runId: args.runId, imageUrls: wants })
    if (!live() || !result || result.ok !== true || !Array.isArray(result.photos)) return 0

    const decode = deps.decode ?? ((photo: PhotoBytes) => decodeProfilePhoto(photo))
    const register = deps.register ?? registerFile
    // Relu après l'attente : une fiche retirée entre-temps (Ctrl+Z) ne fait plus ranger de
    // fichier orphelin.
    const still = new Set(photoWants(args.plan, readAllNodes(args.handle.doc)))
    const wanted = new Set(wants.filter((url) => still.has(url)))
    const stored = new Map<string, StoredPhoto>()
    for (const photo of result.photos) {
      if (!live()) return 0
      if (!photo || typeof photo.imageUrl !== 'string' || !wanted.has(photo.imageUrl) || stored.has(photo.imageUrl)) continue
      const decoded = await decode(photo)
      if (!decoded || !live()) continue
      const hash = await register(args.handle, decoded.dataUrl, { width: decoded.width, height: decoded.height })
      if (!hash) continue
      stored.set(photo.imageUrl, { hash, width: decoded.width, height: decoded.height, shape: decoded.shape })
    }
    if (stored.size === 0 || !live()) return 0

    // Relu MAINTENANT, écrit dans le même tour : rien ne peut s'intercaler.
    const writes = photoWrites(stored, readAllNodes(args.handle.doc), args.plan)
    if (writes.lists.length === 0 && writes.images.length === 0) return 0
    const nodesMap = getNodesMap(args.handle.doc)
    // SON PROPRE pas d'annulation (origine locale suivie, isolé par deux stopCapturing) :
    // Ctrl+Z retire les photos, puis la recherche. Écrites sans suivi, elles empêcheraient
    // Yjs de rétablir la liste d'avant une relance qui a mis à jour une fiche existante.
    undo?.stopCapturing()
    args.handle.doc.transact(() => {
      for (const { cardId, results } of writes.lists) {
        const map = nodesMap.get(cardId)
        if (map instanceof Y.Map && map.get('kind') === 'entity' && map.has('results')) {
          map.set('results', resultListToJson(results))
        }
      }
      for (const { nodeId, images } of writes.images) {
        const map = nodesMap.get(nodeId)
        if (!(map instanceof Y.Map) || map.get('kind') !== 'entity') continue
        map.set('images', cloneEntityImages(images))
        for (const legacy of LEGACY_IMAGE_KEYS) if (map.has(legacy)) map.delete(legacy)
      }
    }, args.handle.localOrigin)
    undo?.stopCapturing()
    return stored.size
  } catch {
    return 0
  } finally {
    try {
      unsubscribe()
    } catch {
      // déjà désabonné
    }
    try {
      if (onDestroy) args.handle.doc.off('destroy', onDestroy)
    } catch {
      // document déjà détruit
    }
  }
}
