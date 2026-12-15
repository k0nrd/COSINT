/**
 * v2.0 — photos de profil côté renderer : quoi demander (photoWants), où ranger
 * (photoWrites), décodage / recadrage / réencodage (decodeProfilePhoto, DOM factice), et le
 * déroulé complet sur un VRAI document Yjs depuis useModuleRuns.applyReport (pont IPC
 * factice) : visiteur, « 100 % local », réglage décoché, annulation, transaction non
 * annulable. Aucun réseau.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { VerificationStatus } from '@shared/addons/types'
import { photoDimensions, sniffPhotoMime, type PhotoBytes, type PhotoFetchResult, type PhotoRequest } from '@shared/profilePhotos'
import type { BoardNodeData, EntityImage } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getFilesMap, getNodesMap, readAllNodes } from '@/sync/model'
import { createGraph, makeEntityNode } from '@/sync/boardOps'
import { planModuleRun, type ModuleRunPlan } from '@/lib/resultLists'
import { promotedNodeId } from '@/lib/resultListModel'
import { photoWants, photoWrites, type StoredPhoto } from '@/lib/profilePhotoPlan'
import { decodeProfilePhoto, fetchAndApplyProfilePhotos, type PhotoCanvasEnv } from '@/flow/applyProfilePhotos'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { useSettings } from '@/store/settings'
import { setLocale } from '@/i18n'
import { gifBytes, jpegBytes, pngBytes } from './photoFixtures'

// ——— Rapport de pseudonyme inventé (forme de username_sites 1.1.0) ———

const SLUG = 'username_sites'
const siteUrl = (i: number): string => `https://site${i}.example.org/god`
const photo = (i: number): string => `https://img.site${i}.example.org/avatar.png`

function hitFinding(i: number, field: string, value: string, verification: VerificationStatus): ModuleFinding {
  return {
    site: `Site ${i}`,
    url: siteUrl(i),
    field,
    value,
    confidence: verification === 'confirmed' ? 0.7 : 0.35,
    source: `${SLUG}@1.1.0`,
    fetchedAt: '2026-11-22T14:02:00Z',
    verification
  }
}

/** `count` sites ; confirmés aux rangs pairs ; une photo pour chacun sauf ceux de `noPhoto`. */
function usernameReport(count: number, noPhoto: number[] = []): LookupReport {
  const status = (i: number): VerificationStatus => (i % 2 === 0 ? 'confirmed' : 'unchecked')
  const findings: ModuleFinding[] = []
  for (let i = 1; i <= count; i++) {
    findings.push(hitFinding(i, 'profile_url', siteUrl(i), status(i)))
    findings.push(hitFinding(i, 'site_category', 'social', status(i)))
  }
  for (let i = 1; i <= count; i++) {
    findings.push(hitFinding(i, 'profile_display_name', `Alex Martin ${i}`, status(i)))
    if (!noPhoto.includes(i)) findings.push(hitFinding(i, 'profile_image_url', photo(i), status(i)))
  }
  return {
    target: { kind: 'username', value: 'god' },
    runId: 'run-1',
    durationS: 2,
    totalFindings: findings.length,
    outcomes: [{ slug: SLUG, version: '1.1.0', status: 'ok', durationS: 2, error: null, blockedReason: null, findings }]
  }
}

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], { trackedOrigins: new Set([localOrigin]), captureTimeout: 0 })
  return { doc, localOrigin, undo, boardId: 'board-photos' } as unknown as BoardHandle
}

function seedBoard(): { handle: BoardHandle; seed: BoardNodeData } {
  const handle = makeHandle()
  const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'god' }, 'alice')
  handle.doc.transact(() => createGraph(handle, [seed], []), handle.localOrigin)
  handle.undo.clear()
  return { handle, seed }
}

function makeOwner(handle: BoardHandle, canEdit = true): ModuleRunsOwner {
  return {
    options: { current: { handle, author: 'bob', canEdit, getNodes: () => [], getEdges: () => [], onResults: () => {} } },
    setRuns: () => {}
  }
}

function makeRun(seedId: string, runId: string | null = 'run-1'): ModuleRunInternal {
  return {
    key: `k-${Math.random()}`,
    runId,
    seedId,
    target: 'god',
    kind: 'username',
    slugs: [SLUG],
    names: ['Pseudo'],
    state: 'running',
    addon: null,
    progress: null,
    cancelled: false,
    addonEntry: null,
    fromFile: false
  }
}

/** Plan pur (sans écriture) et nœuds tels qu'ils seraient après l'écriture. */
function planned(count: number, noPhoto: number[] = []): { plan: ModuleRunPlan; nodes: BoardNodeData[] } {
  const seed = makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'god' }, 'alice')
  const plan = planModuleRun(seed, usernameReport(count, noPhoto), [seed], 'bob', {})
  return { plan, nodes: [seed, ...plan.nodes, ...plan.cardNodes] }
}

const stored = (hash: string, shape: 'avatar' | 'banner' = 'avatar'): StoredPhoto => ({
  hash,
  width: shape === 'avatar' ? 128 : 600,
  height: shape === 'avatar' ? 128 : 200,
  shape
})
const HASH = (n: number): string => `hash${String(n).padStart(4, '0')}abcdefghijkl`

beforeEach(() => {
  setLocale('fr')
  useSettings.setState({ networkMode: 'standard', profilePhotos: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useSettings.setState({ networkMode: 'standard', profilePhotos: true })
})

// ——— photoWants ———

describe('photoWants — quoi demander', () => {
  it('liste (7 sites) : les lignes avec une adresse et sans photo, confirmées d’abord', () => {
    const { plan, nodes } = planned(7)
    expect(plan.cardNodes).toHaveLength(1)
    expect(photoWants(plan, nodes)).toEqual([photo(2), photo(4), photo(6), photo(1), photo(3), photo(5), photo(7)])
  })

  it('une ligne qui a déjà une photo (relance) n’est plus demandée ; une ligne sans adresse non plus', () => {
    const { plan, nodes } = planned(7, [3])
    const list = plan.cardNodes[0].results!
    list.items.find((item) => item.url === siteUrl(2))!.avatarHash = HASH(1)
    list.items.find((item) => item.url === siteUrl(5))!.bannerHash = HASH(2)
    expect(photoWants(plan, nodes)).toEqual([photo(4), photo(6), photo(1), photo(7)])
  })

  it('fiches de compte créées directement (3 sites) : previewImages, confirmées d’abord', () => {
    const { plan, nodes } = planned(3)
    expect(plan.cardNodes).toHaveLength(0)
    expect(plan.previewImages).toHaveLength(3)
    expect(photoWants(plan, nodes)).toEqual([photo(2), photo(1), photo(3)])
  })

  it('une fiche créée disparue, ou qui a déjà une image, n’est pas demandée', () => {
    const { plan, nodes } = planned(3)
    const [first, second] = plan.previewImages
    const kept = nodes.filter((node) => node.id !== first.nodeId)
    const withImage = kept.map((node) => (node.id === second.nodeId ? { ...node, images: [{ hash: HASH(9) }] } : node))
    expect(photoWants(plan, withImage)).toEqual([photo(3)])
  })

  it('au plus 80 (100 sites), les confirmés en tête', () => {
    const { plan, nodes } = planned(100)
    const wants = photoWants(plan, nodes)
    expect(wants).toHaveLength(80)
    expect(wants.slice(0, 50).every((url) => Number(/site(\d+)\./.exec(url)![1]) % 2 === 0)).toBe(true)
  })

  it('adresses http (gardées dans les lignes) jamais demandées : elles ne prennent pas les 80 places', () => {
    const { plan, nodes } = planned(100)
    const list = plan.cardNodes[0].results!
    // 90 premières lignes en http : le main les ignorerait, la demande ne doit pas s'y épuiser.
    for (const item of list.items.slice(0, 90)) if (item.imageUrl) item.imageUrl = item.imageUrl.replace('https://', 'http://')
    const wants = photoWants(plan, nodes)
    expect(wants.every((url) => url.startsWith('https://'))).toBe(true)
    expect(wants).toHaveLength(list.items.slice(90).filter((item) => item.imageUrl).length)
    expect(wants.length).toBeGreaterThan(0)
  })
})

// ——— photoWrites ———

describe('photoWrites — où ranger', () => {
  it('lignes : avatarHash ou bannerHash selon la forme, imageUrl retirée', () => {
    const { plan, nodes } = planned(7)
    const photos = new Map([
      [photo(1), stored(HASH(1))],
      [photo(2), stored(HASH(2), 'banner')]
    ])
    const writes = photoWrites(photos, nodes, plan)
    expect(writes.lists).toHaveLength(1)
    const items = writes.lists[0].results.items
    const row1 = items.find((item) => item.url === siteUrl(1))!
    const row2 = items.find((item) => item.url === siteUrl(2))!
    const row3 = items.find((item) => item.url === siteUrl(3))!
    expect([row1.avatarHash, row1.bannerHash, row1.imageUrl]).toEqual([HASH(1), undefined, undefined])
    expect([row2.avatarHash, row2.bannerHash, row2.imageUrl]).toEqual([undefined, HASH(2), undefined])
    expect(row3.imageUrl).toBe(photo(3))
    // La liste d'origine (plan) n'est pas modifiée.
    expect(plan.cardNodes[0].results!.items.find((item) => item.url === siteUrl(1))!.imageUrl).toBe(photo(1))
    expect(writes.images).toEqual([])
  })

  it('fiche créée : la photo EN TÊTE avec son mode d’affichage ; déjà présente → intacte', () => {
    const { plan, nodes } = planned(3)
    const [a, b] = plan.previewImages
    const existing: EntityImage = { hash: HASH(50) }
    const board = nodes.map((node) => {
      if (node.id === a.nodeId) return { ...node, images: [existing] }
      if (node.id === b.nodeId) return { ...node, images: [{ hash: HASH(2) }] }
      return node
    })
    const writes = photoWrites(
      new Map([
        [a.imageUrl, stored(HASH(1))],
        [b.imageUrl, stored(HASH(2))]
      ]),
      board,
      plan
    )
    expect(writes.images).toEqual([
      { nodeId: a.nodeId, images: [{ hash: HASH(1), width: 128, height: 128, display: 'avatar' }, existing] }
    ])
  })

  it('fiche pleine (12 images), ou qui a déjà une photo de profil choisie → intacte ; bannière à côté d’un avatar → ajoutée', () => {
    const { plan, nodes } = planned(3)
    const [a, b, c] = plan.previewImages
    const board = nodes.map((node) => {
      if (node.id === a.nodeId) return { ...node, images: Array.from({ length: 12 }, (_, k) => ({ hash: HASH(100 + k) })) }
      if (node.id === b.nodeId) return { ...node, images: [{ hash: HASH(60), display: 'avatar' as const }] }
      if (node.id === c.nodeId) return { ...node, images: [{ hash: HASH(61), display: 'avatar' as const }] }
      return node
    })
    const writes = photoWrites(
      new Map([
        [a.imageUrl, stored(HASH(1))],
        [b.imageUrl, stored(HASH(2))],
        [c.imageUrl, stored(HASH(3), 'banner')]
      ]),
      board,
      plan
    )
    expect(writes.images).toEqual([
      {
        nodeId: c.nodeId,
        images: [{ hash: HASH(3), width: 600, height: 200, display: 'banner' }, { hash: HASH(61), display: 'avatar' }]
      }
    ])
  })

  it('nœud supprimé (annulation) ou fiche de résultats retirée → ignorés', () => {
    const listed = planned(7)
    const direct = planned(3)
    const photos = new Map([[photo(1), stored(HASH(1))]])
    expect(photoWrites(photos, [], listed.plan)).toEqual({ lists: [], images: [] })
    expect(photoWrites(photos, [], direct.plan)).toEqual({ lists: [], images: [] })
    // Un nœud du même id qui n'est plus une entité n'est pas touché non plus.
    const asNote = direct.nodes.map((node) => (node.id === direct.plan.previewImages[0].nodeId ? ({ ...node, kind: 'note' } as unknown as BoardNodeData) : node))
    expect(photoWrites(photos, asNote, direct.plan).images).toEqual([])
  })

  it('ligne déjà sortie sur le tableau (rn-<id>) avant l’arrivée de la photo : la fiche la reçoit aussi', () => {
    const { plan, nodes } = planned(7)
    const row = plan.cardNodes[0].results!.items.find((item) => item.url === siteUrl(4))!
    const promoted = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'Alex Martin 4' }, 'bob')
    promoted.id = promotedNodeId(row.id)
    const writes = photoWrites(new Map([[photo(4), stored(HASH(4))]]), [...nodes, promoted], plan)
    expect(writes.lists[0].results.items.find((item) => item.id === row.id)!.avatarHash).toBe(HASH(4))
    expect(writes.images).toEqual([{ nodeId: promoted.id, images: [{ hash: HASH(4), width: 128, height: 128, display: 'avatar' }] }])
  })

  it('aucune photo → rien', () => {
    const { plan, nodes } = planned(7)
    expect(photoWrites(new Map(), nodes, plan)).toEqual({ lists: [], images: [] })
  })
})

// ——— Décodage (DOM factice) ———

interface FakeDraw {
  tag: string
  args: number[]
}

/** createImageBitmap + canvas factices : dimensions lues dans l'en-tête, encodages de taille réglable. */
function fakeEnv(sizes: { png?: number; webp85?: number; webp70?: number; noWebp?: boolean } = {}): {
  env: PhotoCanvasEnv
  draws: FakeDraw[]
  options: ImageBitmapOptions[]
  closed: () => number
  canvases: Array<{ width: number; height: number }>
} {
  const draws: FakeDraw[] = []
  const options: ImageBitmapOptions[] = []
  const canvases: Array<{ width: number; height: number }> = []
  let closed = 0
  const encode = (type: string, tag: string, size: number): string => {
    const body = `${type}|${tag}|`.padEnd(Math.max(1, size), '.')
    return `data:${type};base64,${btoa(body)}`
  }
  const env: PhotoCanvasEnv = {
    createImageBitmap: async (blob, opts) => {
      options.push(opts)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const mime = sniffPhotoMime(bytes)
      const dims = mime ? photoDimensions(bytes, mime) : null
      if (!dims) throw new Error('decode')
      return { width: dims.width, height: dims.height, tag: `${mime}:${dims.width}x${dims.height}:${bytes.length}`, close: () => closed++ } as never
    },
    createCanvas: (width, height) => {
      canvases.push({ width, height })
      let last = ''
      return {
        getContext: () => ({
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
          drawImage: (image: never, ...args: number[]) => {
            last = (image as unknown as { tag: string }).tag
            draws.push({ tag: last, args })
          }
        }),
        toDataURL: (type: string, quality?: number) => {
          if (type === 'image/webp') {
            if (sizes.noWebp) return encode('image/png', last, sizes.png ?? 4000)
            return encode('image/webp', `${last}|${quality}`, quality === 0.7 ? (sizes.webp70 ?? 900) : (sizes.webp85 ?? 1500))
          }
          return encode('image/png', last, sizes.png ?? 4000)
        }
      }
    }
  }
  return { env, draws, options, closed: () => closed, canvases }
}

describe('decodeProfilePhoto — recadrage et réencodage dans le renderer', () => {
  it('photo de profil : orientation EXIF appliquée, carré central réduit à 128, encodage le plus léger', async () => {
    const fake = fakeEnv({ png: 4000, webp85: 1500 })
    const out = await decodeProfilePhoto({ bytes: jpegBytes(300, 1000) }, fake.env)
    expect(fake.options).toEqual([{ imageOrientation: 'from-image' }])
    expect(fake.canvases).toEqual([{ width: 128, height: 128 }])
    expect(fake.draws[0].args).toEqual([0, 350, 300, 300, 0, 0, 128, 128])
    expect(out?.shape).toBe('avatar')
    expect([out?.width, out?.height]).toEqual([128, 128])
    expect(out?.dataUrl.startsWith('data:image/webp;base64,')).toBe(true)
    expect(atob(out!.dataUrl.split(',')[1])).toContain('|0.85|')
    expect(fake.closed()).toBe(1)
  })

  it('PNG plus léger que WebP → PNG ; sans encodeur WebP → PNG', async () => {
    const small = await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, fakeEnv({ png: 500, webp85: 1500 }).env)
    expect(small?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    const noWebp = await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, fakeEnv({ noWebp: true, png: 3000 }).env)
    expect(noWebp?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('bannière (GIF 1500×500) → 600×200 ; trop lourde même en WebP 0,7 → null (initiales)', async () => {
    const fake = fakeEnv()
    const banner = await decodeProfilePhoto({ bytes: gifBytes(1500, 500) }, fake.env)
    expect([banner?.shape, banner?.width, banner?.height]).toEqual(['banner', 600, 200])
    expect(fake.draws[0].args).toEqual([0, 0, 1500, 500, 0, 0, 600, 200])
    const big = 97 * 1024
    const heavy = fakeEnv({ png: big, webp85: big, webp70: big })
    expect(await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, heavy.env)).toBeNull()
    expect(heavy.closed()).toBe(1)
    // Repli WebP 0,7 quand PNG et WebP 0,85 dépassent la borne.
    const fallback = await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, fakeEnv({ png: big, webp85: big, webp70: 2000 }).env)
    expect(atob(fallback!.dataUrl.split(',')[1])).toContain('|0.7|')
  })

  it('octets non reconnus, image géante, icône, décodage en échec, pas de DOM → null', async () => {
    const fake = fakeEnv()
    expect(await decodeProfilePhoto({ bytes: new TextEncoder().encode('<html>'.padEnd(64, ' ')) }, fake.env)).toBeNull()
    expect(await decodeProfilePhoto({ bytes: pngBytes(30000, 30000) }, fake.env)).toBeNull()
    expect(await decodeProfilePhoto({ bytes: pngBytes(20, 20) }, fake.env)).toBeNull()
    expect(fake.options).toHaveLength(0) // rien n'a été décodé
    const broken: PhotoCanvasEnv = { ...fake.env, createImageBitmap: async () => Promise.reject(new Error('corrupt')) }
    expect(await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, broken)).toBeNull()
    expect(await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, null)).toBeNull()
    expect(await decodeProfilePhoto({ bytes: 'x' as unknown as Uint8Array }, fake.env)).toBeNull()
  })

  it('en-tête qui ment (image décodée bien plus grande qu’annoncé) → null, aucun canvas', async () => {
    const fake = fakeEnv()
    const liar: PhotoCanvasEnv = {
      ...fake.env,
      createImageBitmap: async () => ({ width: 20000, height: 20000, close: () => undefined })
    }
    expect(await decodeProfilePhoto({ bytes: pngBytes(400, 400) }, liar)).toBeNull()
    expect(fake.canvases).toHaveLength(0)
  })
})

// ——— Déroulé complet depuis applyReport ———

interface Bridge {
  calls: PhotoRequest[]
  cancels: () => number
  release: () => void
}

/** Pont IPC factice (window.cosint) + DOM factice (globals) : déroulé réel du renderer. */
function installBridge(opts: { result?: PhotoFetchResult; deferred?: boolean; bytes?: (url: string, i: number) => Uint8Array } = {}): Bridge {
  const calls: PhotoRequest[] = []
  let cancels = 0
  let release: () => void = () => undefined
  const gate = opts.deferred ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    cosint: {
      modulesFetchPhotos: async (req: PhotoRequest): Promise<PhotoFetchResult> => {
        calls.push(req)
        await gate
        if (opts.result) return opts.result
        const photos: PhotoBytes[] = req.imageUrls.map((imageUrl, i) => ({
          imageUrl,
          mime: 'image/png',
          bytes: opts.bytes ? opts.bytes(imageUrl, i) : pngBytes(400, 400 + i)
        }))
        return { ok: true, photos }
      },
      modulesCancelPhotos: async () => {
        cancels++
        return true
      }
    }
  })
  const fake = fakeEnv()
  vi.stubGlobal('createImageBitmap', fake.env.createImageBitmap)
  vi.stubGlobal('document', { createElement: () => fake.env.createCanvas(0, 0) })
  return { calls, cancels: () => cancels, release }
}

const settle = (ms = 40): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function resultsCard(handle: BoardHandle): BoardNodeData | undefined {
  return readAllNodes(handle.doc).find((node) => node.results !== undefined)
}

describe('fetchAndApplyProfilePhotos — depuis applyReport, sur un vrai document', () => {
  it('liste : demande la bonne recherche, range les photos par hash, pose les hashes dans les lignes', async () => {
    const bridge = installBridge()
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await vi.waitFor(() => expect(resultsCard(handle)?.results?.items.every((item) => item.avatarHash)).toBe(true))
    expect(bridge.calls).toEqual([{ runId: 'run-1', imageUrls: [photo(2), photo(4), photo(6), photo(1), photo(3), photo(5), photo(7)] }])
    const items = resultsCard(handle)!.results!.items
    expect(items.some((item) => item.imageUrl !== undefined)).toBe(false)
    const files = getFilesMap(handle.doc)
    for (const item of items) {
      const meta = files.get(`m:${item.avatarHash}`) as { mime: string; width: number; height: number }
      expect(['image/png', 'image/webp']).toContain(meta.mime)
      expect([meta.width, meta.height]).toEqual([128, 128])
    }
    expect(new Set(items.map((item) => item.avatarHash)).size).toBe(7)
  })

  it('les photos sont LEUR PROPRE pas d’annulation : Ctrl+Z les retire, puis Ctrl+Z retire la recherche', async () => {
    installBridge()
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    const before = resultsCard(handle)!
    const stack = handle.undo.undoStack.length
    await vi.waitFor(() => expect(resultsCard(handle)?.results?.items[0].avatarHash).toBeDefined())
    const after = resultsCard(handle)!
    expect(handle.undo.undoStack.length).toBe(stack + 1)
    // Auteur et date de la fiche : ceux de la recherche (les photos ne réattribuent rien).
    expect([after.updatedBy, after.updatedAt]).toEqual([before.updatedBy, before.updatedAt])
    handle.undo.undo()
    expect(resultsCard(handle)!.results).toEqual(before.results)
    handle.undo.undo()
    expect(resultsCard(handle)).toBeUndefined()
    // Rétablir rejoue la recherche, puis les photos.
    handle.undo.redo()
    expect(resultsCard(handle)!.results).toEqual(before.results)
    handle.undo.redo()
    expect(resultsCard(handle)!.results).toEqual(after.results)
  })

  it('relance qui MET À JOUR une fiche de résultats existante : deux Ctrl+Z rendent exactement la liste d’avant la relance', async () => {
    const bridge = installBridge()
    const { handle, seed } = seedBoard()
    // 1re recherche, photos décochées : la fiche garde ses adresses d'images.
    useSettings.setState({ profilePhotos: false })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    const first = resultsCard(handle)!
    useSettings.setState({ profilePhotos: true })
    // 2e recherche (9 sites) : même fiche, liste mise à jour ; puis les photos arrivent.
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id, 'run-2'), usernameReport(9))
    const second = resultsCard(handle)!
    expect(second.id).toBe(first.id)
    expect(second.results!.items).toHaveLength(9)
    await vi.waitFor(() => expect(resultsCard(handle)!.results!.items.every((item) => item.avatarHash)).toBe(true))
    expect(bridge.calls.map((call) => call.runId)).toEqual(['run-2'])
    handle.undo.undo() // les photos
    expect(resultsCard(handle)!.results).toEqual(second.results)
    handle.undo.undo() // la relance
    expect(resultsCard(handle)!.results).toEqual(first.results)
    handle.undo.undo() // la 1re recherche
    expect(resultsCard(handle)).toBeUndefined()
  })

  it('relance annulée (Ctrl+Z) avant l’arrivée des photos : rien n’est rangé ni écrit, « Rétablir » reste possible', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    useSettings.setState({ profilePhotos: false })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    const first = resultsCard(handle)!
    useSettings.setState({ profilePhotos: true })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id, 'run-2'), usernameReport(9))
    const second = resultsCard(handle)!
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    handle.undo.undo()
    expect(resultsCard(handle)!.results).toEqual(first.results)
    bridge.release()
    await settle()
    // Les lignes de la 1re recherche ont les mêmes adresses : rien ne doit pourtant y être posé.
    expect(resultsCard(handle)!.results).toEqual(first.results)
    expect(getFilesMap(handle.doc).size).toBe(0)
    expect(handle.undo.redoStack).toHaveLength(1)
    handle.undo.redo()
    expect(resultsCard(handle)!.results).toEqual(second.results)
  })

  it('tableau fermé pendant le téléchargement : arrêt demandé au main, rien n’est rangé', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    handle.doc.destroy()
    expect(bridge.cancels()).toBe(1)
    bridge.release()
    await settle()
    expect(getFilesMap(handle.doc).size).toBe(0)
    expect(resultsCard(handle)!.results!.items.some((item) => item.avatarHash)).toBe(false)
  })

  it('fiches de compte créées directement : photo en tête, affichée en photo de profil ou en bannière', async () => {
    installBridge({ bytes: (url, i) => (url === photo(2) ? pngBytes(1500, 500) : pngBytes(400, 400 + i)) })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(3))
    const accounts = (): BoardNodeData[] => readAllNodes(handle.doc).filter((node) => node.entityType === 'account_profile')
    await vi.waitFor(() => expect(accounts().every((node) => (node.images ?? []).length === 1)).toBe(true))
    const byTitle = new Map(accounts().map((node) => [node.title, node.images![0]]))
    expect(byTitle.get('Alex Martin 1')?.display).toBe('avatar')
    expect(byTitle.get('Alex Martin 2')).toMatchObject({ display: 'banner', width: 600, height: 200 })
    expect(byTitle.get('Alex Martin 3')?.display).toBe('avatar')
  })

  it('visiteur : aucune demande ; droit d’écrire retiré pendant l’attente : rien n’est rangé', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle, false), makeRun(seed.id), usernameReport(7))
    await settle()
    expect(bridge.calls).toHaveLength(0)
    const owner = makeOwner(handle)
    moduleRunsInternals.applyReport(owner, makeRun(seed.id), usernameReport(7))
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    owner.options.current.canEdit = false
    bridge.release()
    await settle()
    expect(resultsCard(handle)!.results!.items.some((item) => item.avatarHash)).toBe(false)
    expect(getFilesMap(handle.doc).size).toBe(0)
  })

  it('« 100 % local » ou réglage décoché : aucune demande', async () => {
    const bridge = installBridge()
    const { handle, seed } = seedBoard()
    useSettings.setState({ networkMode: 'local' })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await settle()
    useSettings.setState({ networkMode: 'standard', profilePhotos: false })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id, 'run-2'), usernameReport(7))
    await settle()
    expect(bridge.calls).toHaveLength(0)
    expect(resultsCard(handle)!.results!.items.some((item) => item.avatarHash)).toBe(false)
  })

  it('réglage décoché pendant le téléchargement : interruption demandée au main, rien n’est rangé', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    useSettings.getState().setProfilePhotos(false)
    expect(bridge.cancels()).toBe(1)
    bridge.release()
    await settle()
    expect(getFilesMap(handle.doc).size).toBe(0)
    expect(resultsCard(handle)!.results!.items.some((item) => item.avatarHash)).toBe(false)
  })

  it('« 100 % local » pendant le téléchargement : rien n’est rangé', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    useSettings.setState({ networkMode: 'local' })
    bridge.release()
    await settle()
    expect(getFilesMap(handle.doc).size).toBe(0)
  })

  it('recherche annulée (Ctrl+Z) avant l’arrivée des photos : rien n’est écrit, aucune erreur', async () => {
    const bridge = installBridge({ deferred: true })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(3))
    await vi.waitFor(() => expect(bridge.calls).toHaveLength(1))
    handle.undo.undo()
    expect(readAllNodes(handle.doc).filter((node) => node.entityType === 'account_profile')).toHaveLength(0)
    bridge.release()
    await settle()
    expect(readAllNodes(handle.doc).map((node) => node.id)).toEqual([seed.id])
    // Aucun fichier orphelin : les photos arrivées pour des fiches retirées ne sont pas rangées.
    expect(getFilesMap(handle.doc).size).toBe(0)
  })

  it('refus du main (network-off), octets illisibles, adresse non demandée : rien n’est rangé', async () => {
    const off = installBridge({ result: { ok: false, error: 'network-off' } })
    const { handle, seed } = seedBoard()
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id), usernameReport(7))
    await settle()
    expect(off.calls).toHaveLength(1)
    expect(getFilesMap(handle.doc).size).toBe(0)

    vi.unstubAllGlobals()
    installBridge({ bytes: () => new TextEncoder().encode('<!doctype html>'.padEnd(200, ' ')) })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id, 'run-2'), usernameReport(7))
    await settle()
    expect(getFilesMap(handle.doc).size).toBe(0)

    vi.unstubAllGlobals()
    installBridge({
      result: { ok: true, photos: [{ imageUrl: 'https://evil.example.org/x.png', mime: 'image/png', bytes: pngBytes(400, 400) }] }
    })
    moduleRunsInternals.applyReport(makeOwner(handle), makeRun(seed.id, 'run-3'), usernameReport(7))
    await settle()
    expect(getFilesMap(handle.doc).size).toBe(0)
  })

  it('sans runId, sans pont IPC : rien ; jamais d’exception', async () => {
    const { handle, seed } = seedBoard()
    const plan = planModuleRun(readAllNodes(handle.doc)[0], usernameReport(7), readAllNodes(handle.doc), 'bob')
    expect(await fetchAndApplyProfilePhotos({ handle, runId: null, plan, canEdit: true }, { api: { modulesFetchPhotos: vi.fn() } })).toBe(0)
    expect(await fetchAndApplyProfilePhotos({ handle, runId: 'r', plan, canEdit: true }, { api: null })).toBe(0)
    const throwing = { modulesFetchPhotos: async () => Promise.reject(new Error('ipc')) }
    expect(await fetchAndApplyProfilePhotos({ handle, runId: 'r', plan, canEdit: true }, { api: throwing })).toBe(0)
    expect(seed.id).toBeTruthy()
  })
})

// ——— Réglage ———

describe('réglage « Télécharger les photos de profil trouvées »', () => {
  /** Stockage commun à deux « fenêtres » (même profil local). */
  function memoryStorage(): Storage {
    const data = new Map<string, string>()
    return {
      get length() {
        return data.size
      },
      clear: () => data.clear(),
      key: (index: number) => [...data.keys()][index] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key)
    }
  }

  async function openWindow(storage: Storage): Promise<typeof useSettings> {
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('navigator', { language: 'fr-FR' })
    return (await import('@/store/settings')).useSettings
  }

  it('actif par défaut ; un refus explicite est conservé à la migration et à la relecture', async () => {
    const store = await openWindow(memoryStorage())
    expect(store.getState().profilePhotos).toBe(true)
    const options = store.persist.getOptions()
    const migrate = options.migrate as (state: unknown, version: number) => { profilePhotos: boolean }
    expect(migrate({}, 10).profilePhotos).toBe(true)
    expect(migrate({ profilePhotos: false }, 11).profilePhotos).toBe(false)
    expect(migrate({ profilePhotos: 'non' }, 11).profilePhotos).toBe(true)
    const current = store.getState()
    const merge = options.merge as (persisted: unknown, state: typeof current) => typeof current
    expect(merge({ profilePhotos: false }, current).profilePhotos).toBe(false)
    expect(merge({ profilePhotos: 0 }, current).profilePhotos).toBe(true)
    expect(merge({}, current).profilePhotos).toBe(true)
  })

  it('persisté et relu par une autre fenêtre (même profil local)', async () => {
    const storage = memoryStorage()
    const a = await openWindow(storage)
    a.getState().setProfilePhotos(false)
    expect(JSON.parse(storage.getItem('cosint:settings') ?? '{}').state.profilePhotos).toBe(false)
    const b = await openWindow(storage)
    expect(b.getState().profilePhotos).toBe(false)
    a.getState().setProfilePhotos(true)
    await b.persist.rehydrate()
    expect(b.getState().profilePhotos).toBe(true)
  })
})
