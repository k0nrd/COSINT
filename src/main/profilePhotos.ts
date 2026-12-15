/**
 * v2.0 — photos de profil trouvées par une recherche (spec D2, décision 8) : registre des
 * photos attendues et canal IPC `modules:fetch-photos`.
 *
 * Déroulé :
 *  1. Juste avant d'envoyer `done`, le main note les photos CANDIDATES de la recherche,
 *     tirées du rapport qu'il a lu lui-même (`rememberRunPhotos`) ;
 *  2. le renderer écrit les résultats puis demande les photos qui lui manquent ;
 *  3. le main télécharge, parmi ces candidates SEULEMENT, avec toutes les gardes de
 *     profilePhotosCore, et rend des OCTETS vérifiés — jamais une adresse à charger ;
 *  4. le renderer (sandboxé) les décode, les réencode et les range dans le tableau.
 *
 * Règles : rien n'est demandé si le réseau n'est pas autorisé (« 100 % local » dans une
 * fenêtre) ou pendant la fermeture ; une entrée ne sert qu'UNE fois et seulement à la
 * fenêtre qui a lancé la recherche ; 80 photos au plus par recherche, 4 téléchargements
 * à la fois pour toute l'application ; le passage en « 100 % local » interrompt tout ;
 * une fenêtre peut interrompre ses propres téléchargements (réglage décoché, fenêtre
 * fermée). Les échecs sont silencieux (la fiche garde ses initiales).
 */
import { app, ipcMain } from 'electron'
import type { WebContents } from 'electron'
import type { LookupReport } from '../shared/cosintModules'
import {
  PHOTO_LIMITS,
  photoCandidates,
  validatePhotoRequest,
  type PhotoBytes,
  type PhotoCandidate,
  type PhotoFetchResult
} from '../shared/profilePhotos'
import {
  createSemaphore,
  downloadPhoto,
  nodeHttpsTransport,
  type PhotoTransport,
  type ResolveAll
} from './profilePhotosCore'

interface RegistryEntry {
  owner: number
  at: number
  candidates: PhotoCandidate[]
}

/** Expéditeur IPC (sous-ensemble de WebContents). */
export interface PhotoSender {
  id: number
  once?: (event: 'destroyed', listener: () => void) => unknown
  removeListener?: (event: 'destroyed', listener: () => void) => unknown
}

export interface ProfilePhotoDeps {
  isNetworkAllowed: () => boolean
  isQuitting: () => boolean
  transport: PhotoTransport
  userAgent: () => string
  resolveAll?: ResolveAll
  now?: () => number
  warn?: (host: string, reason: string) => void
}

export interface ProfilePhotoService {
  remember: (runId: string, owner: number, report: LookupReport | null | undefined) => void
  fetch: (sender: PhotoSender, payload: unknown) => Promise<PhotoFetchResult>
  /** Interrompt les téléchargements d'UNE fenêtre. */
  cancelOwner: (owner: number) => boolean
  /** Interrompt tout (passage en « 100 % local », fermeture de l'application). */
  abortAll: () => void
  /** Entrées en attente (tests). */
  pending: () => number
}

/**
 * Hôte tel qu'il est journalisé : ses deux derniers niveaux seulement. Beaucoup de sites
 * mettent le pseudonyme en sous-domaine (« alex.example-blog.org ») : il ne doit pas
 * finir dans le journal.
 */
export function photoLogHost(host: string): string {
  const bare = host.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (bare.includes(':') || /^\d+(\.\d+){3}$/.test(bare)) return bare
  return bare.split('.').slice(-2).join('.')
}

/** Une ligne de journal : le domaine seul, jamais l'adresse complète ni le pseudonyme. */
function defaultWarn(host: string, reason: string): void {
  console.warn(`[photos] ${photoLogHost(host)} : ${reason}`)
}

/** Service complet, dépendances injectées (les tests n'emploient ni réseau ni electron). */
export function createProfilePhotoService(deps: ProfilePhotoDeps): ProfilePhotoService {
  const now = deps.now ?? Date.now
  const registry = new Map<string, RegistryEntry>()
  const byOwner = new Map<number, Set<AbortController>>()
  const semaphore = createSemaphore(PHOTO_LIMITS.concurrency)
  let global = new AbortController()

  const purge = (): void => {
    const limit = now() - PHOTO_LIMITS.registryTtlMs
    for (const [runId, entry] of registry) if (entry.at < limit) registry.delete(runId)
  }

  const remember: ProfilePhotoService['remember'] = (runId, owner, report) => {
    try {
      if (typeof runId !== 'string' || runId === '' || runId.length > PHOTO_LIMITS.runIdMax) return
      if (!Number.isInteger(owner)) return
      purge()
      registry.delete(runId)
      const candidates = photoCandidates(report)
      if (candidates.length === 0) return
      registry.set(runId, { owner, at: now(), candidates })
      // Au plus `registryMax` entrées : la plus ancienne part.
      while (registry.size > PHOTO_LIMITS.registryMax) {
        const oldest = registry.keys().next().value
        if (oldest === undefined) break
        registry.delete(oldest)
      }
    } catch {
      // jamais d'erreur vers l'appelant (la recherche est déjà livrée)
    }
  }

  const fetch: ProfilePhotoService['fetch'] = async (sender, payload) => {
    const request = validatePhotoRequest(payload)
    if (!request) return { ok: false, error: 'invalid-request' }
    // Réseau non autorisé (une fenêtre en « 100 % local ») ou fermeture : aucune requête.
    if (!deps.isNetworkAllowed() || deps.isQuitting()) return { ok: false, error: 'network-off' }
    purge()
    const owner = sender?.id
    const entry = registry.get(request.runId)
    // Recherche inconnue, expirée, déjà servie, ou lancée par une AUTRE fenêtre.
    if (!entry || !Number.isInteger(owner) || entry.owner !== owner) return { ok: false, error: 'unknown-run' }
    registry.delete(request.runId)
    const allowed = new Set(entry.candidates.map((candidate) => candidate.imageUrl))
    const urls: string[] = []
    for (const url of request.imageUrls) {
      if (urls.length >= PHOTO_LIMITS.maxPerRun) break
      if (allowed.has(url) && !urls.includes(url)) urls.push(url)
    }
    if (urls.length === 0) return { ok: true, photos: [] }

    const controller = new AbortController()
    const parent = global.signal
    const onParentAbort = (): void => controller.abort()
    if (parent.aborted) controller.abort()
    else parent.addEventListener('abort', onParentAbort, { once: true })
    let cancelled = false
    const ownerSet = byOwner.get(owner) ?? new Set<AbortController>()
    byOwner.set(owner, ownerSet)
    ownerSet.add(controller)
    const onDestroyed = (): void => {
      cancelled = true
      controller.abort()
    }
    try {
      sender.once?.('destroyed', onDestroyed)
    } catch {
      // expéditeur sans événements (tests)
    }
    try {
      const userAgent = deps.userAgent()
      const downloaded = await Promise.all(
        urls.map((imageUrl) =>
          semaphore(controller.signal, async (): Promise<PhotoBytes | null> => {
            if (!deps.isNetworkAllowed() || deps.isQuitting()) {
              controller.abort()
              return null
            }
            const photo = await downloadPhoto(imageUrl, {
              transport: deps.transport,
              userAgent,
              signal: controller.signal,
              resolveAll: deps.resolveAll,
              warn: deps.warn ?? defaultWarn
            })
            return photo ? { imageUrl, mime: photo.mime, bytes: photo.bytes } : null
          })
        )
      )
      if (cancelled || (controller.signal.aborted && !parent.aborted && deps.isNetworkAllowed())) {
        return { ok: false, error: 'cancelled' }
      }
      // « 100 % local » pendant le téléchargement : rien n'est rendu (donc rien n'est rangé).
      if (controller.signal.aborted || !deps.isNetworkAllowed() || deps.isQuitting()) {
        return { ok: false, error: 'network-off' }
      }
      return { ok: true, photos: downloaded.filter((photo): photo is PhotoBytes => photo !== null) }
    } finally {
      parent.removeEventListener('abort', onParentAbort)
      ownerSet.delete(controller)
      if (ownerSet.size === 0) byOwner.delete(owner)
      try {
        sender.removeListener?.('destroyed', onDestroyed)
      } catch {
        // déjà détruit
      }
    }
  }

  const cancelOwner: ProfilePhotoService['cancelOwner'] = (owner) => {
    const set = byOwner.get(owner)
    if (!set || set.size === 0) return false
    for (const controller of set) controller.abort()
    return true
  }

  const abortAll = (): void => {
    const previous = global
    global = new AbortController()
    previous.abort()
  }

  return { remember, fetch, cancelOwner, abortAll, pending: () => registry.size }
}

let service: ProfilePhotoService | null = null

/** Note les photos candidates d'une recherche terminée (à appeler AVANT l'envoi de `done`). */
export function rememberRunPhotos(runId: string, owner: number, report: LookupReport | null | undefined): void {
  service?.remember(runId, owner, report)
}

/** Interrompt tous les téléchargements en cours (« 100 % local », fermeture). */
export function abortAllPhotoFetches(): void {
  service?.abortAll()
}

export interface SetupProfilePhotosOptions {
  isNetworkAllowed: () => boolean
  isQuitting: () => boolean
  /** Tests : transport et résolveur factices (aucune requête réelle). */
  transport?: PhotoTransport
  resolveAll?: ResolveAll
}

/** User-Agent honnête : l'application, sa version et son dépôt public. */
export function photoUserAgent(version: string): string {
  return `COSINT/${version} (profile photos; +https://github.com/k0nrd/COSINT)`
}

/** Enregistre `modules:fetch-photos` et `modules:cancel-photos`. */
export function setupProfilePhotos(options: SetupProfilePhotosOptions): ProfilePhotoService {
  const created = createProfilePhotoService({
    isNetworkAllowed: options.isNetworkAllowed,
    isQuitting: options.isQuitting,
    transport: options.transport ?? nodeHttpsTransport(),
    resolveAll: options.resolveAll,
    userAgent: () => {
      let version = '0'
      try {
        version = app.getVersion()
      } catch {
        // version inconnue
      }
      return photoUserAgent(version)
    }
  })
  service = created
  ipcMain.handle('modules:fetch-photos', async (event, payload: unknown): Promise<PhotoFetchResult> => {
    try {
      return await created.fetch(event.sender as unknown as WebContents & PhotoSender, payload)
    } catch {
      return { ok: false, error: 'invalid-request' }
    }
  })
  ipcMain.handle('modules:cancel-photos', (event): boolean => {
    const owner = (event.sender as { id?: unknown } | null)?.id
    return typeof owner === 'number' ? created.cancelOwner(owner) : false
  })
  return created
}
