/**
 * v2.0 (D8) — modes d'affichage des images d'entité : photo de profil, bannière, image
 * dans la fiche. Logique pure (action « display », « cover », répartition du nœud),
 * opération annulable (boardOps.editEntityImages) et conservation du mode partout où une
 * galerie voyage : document Yjs, `.trace` (export inline puis re-découpage), fragment de
 * copier-coller, migration des data-URL. Un pair 1.9.2 (`{hash}` seul) se lit « dans la fiche ».
 */
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { BoardNodeData, EntityImage } from '@/types'
import {
  applyEntityImageAction,
  entityCover,
  entityImageDisplayOf,
  entityNodeImages,
  readEntityImages,
  replaceEntityImageRef
} from '@/lib/entityImages'
import { getNodesMap, nodeToYMap, yMapToNode } from '@/sync/model'
import { addEntityImages, createNode, editEntityImages, makeEntityNode } from '@/sync/boardOps'
import { migrateInlineImages, registerFile } from '@/sync/files'
import { exportBoardData, importTraceIntoDoc, parseTrace, serializeTrace } from '@/lib/serialization'
import { buildClip, parseClip, remapClip, serializeClip } from '@/lib/clipboard'

/** Hash de fichier factice valide (22 caractères base64url, comme hashPayload). */
function fakeHash(n: number): string {
  return `H${String(n).padStart(3, '0')}xxxxxxxxxxxxxxxxxx`.slice(0, 22)
}

function fakeImage(payloadLength: number, fill = 'A'): string {
  return `data:image/webp;base64,${fill.repeat(payloadLength)}`
}

/** Handle minimal avec UndoManager (comme BoardDoc : origine locale suivie). */
function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc)], {
    trackedOrigins: new Set([localOrigin]),
    captureTimeout: 0
  })
  return { doc, localOrigin, undo } as unknown as BoardHandle
}

function readNode(handle: BoardHandle, id: string): BoardNodeData {
  return yMapToNode(id, getNodesMap(handle.doc).get(id)!)
}

function entityNode(images?: EntityImage[]): BoardNodeData {
  const node = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'Alex Martin' }, 'alice')
  return images ? { ...node, images } : node
}

const shape = (images: EntityImage[] | undefined): Array<[string, string]> =>
  (images ?? []).map((image) => [image.hash, entityImageDisplayOf(image)])

describe('applyEntityImageAction — « Afficher comme »', () => {
  const three: EntityImage[] = [{ hash: fakeHash(1) }, { hash: fakeHash(2) }, { hash: fakeHash(3) }]

  it('pose le mode demandé sans changer l’ordre ; « inline » retire la clé', () => {
    const avatar = applyEntityImageAction(three, { type: 'display', hash: fakeHash(2), display: 'avatar' })
    expect(shape(avatar)).toEqual([
      [fakeHash(1), 'inline'],
      [fakeHash(2), 'avatar'],
      [fakeHash(3), 'inline']
    ])
    expect(avatar[1]).toEqual({ hash: fakeHash(2), display: 'avatar' })
    const back = applyEntityImageAction(avatar, { type: 'display', hash: fakeHash(2), display: 'inline' })
    expect(back[1]).toEqual({ hash: fakeHash(2) })
    expect('display' in back[1]).toBe(false)
    // L'entrée n'est jamais modifiée (pur).
    expect(three[1]).toEqual({ hash: fakeHash(2) })
  })

  it('au plus UNE photo de profil et UNE bannière : l’ancienne revient dans la fiche', () => {
    let images = applyEntityImageAction(three, { type: 'display', hash: fakeHash(1), display: 'avatar' })
    images = applyEntityImageAction(images, { type: 'display', hash: fakeHash(2), display: 'banner' })
    images = applyEntityImageAction(images, { type: 'display', hash: fakeHash(3), display: 'avatar' })
    expect(shape(images)).toEqual([
      [fakeHash(1), 'inline'],
      [fakeHash(2), 'banner'],
      [fakeHash(3), 'avatar']
    ])
    images = applyEntityImageAction(images, { type: 'display', hash: fakeHash(3), display: 'banner' })
    expect(shape(images)).toEqual([
      [fakeHash(1), 'inline'],
      [fakeHash(2), 'inline'],
      [fakeHash(3), 'banner']
    ])
    // Données de pair incohérentes (deux photos de profil) : la nouvelle les remplace toutes.
    const twoAvatars: EntityImage[] = [
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2), display: 'avatar' },
      { hash: fakeHash(3) }
    ]
    expect(shape(applyEntityImageAction(twoAvatars, { type: 'display', hash: fakeHash(3), display: 'avatar' }))).toEqual([
      [fakeHash(1), 'inline'],
      [fakeHash(2), 'inline'],
      [fakeHash(3), 'avatar']
    ])
  })

  it('hash inconnu ou mode invalide : aucune photo/bannière inventée', () => {
    expect(applyEntityImageAction(three, { type: 'display', hash: fakeHash(99), display: 'avatar' })).toEqual(three)
    const junk = applyEntityImageAction([{ hash: fakeHash(1), display: 'avatar' }], {
      type: 'display',
      hash: fakeHash(1),
      display: 'poster' as never
    })
    expect(junk).toEqual([{ hash: fakeHash(1) }])
  })

  it('« cover » place l’image en tête ET la remet dans la fiche (même déjà en tête)', () => {
    const images: EntityImage[] = [
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2) },
      { hash: fakeHash(3), display: 'banner' }
    ]
    expect(applyEntityImageAction(images, { type: 'cover', hash: fakeHash(3) })).toEqual([
      { hash: fakeHash(3) },
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2) }
    ])
    expect(applyEntityImageAction(images, { type: 'cover', hash: fakeHash(1) })).toEqual([
      { hash: fakeHash(1) },
      { hash: fakeHash(2) },
      { hash: fakeHash(3), display: 'banner' }
    ])
    // « move » et « remove » gardent les modes.
    expect(applyEntityImageAction(images, { type: 'move', hash: fakeHash(1), delta: 1 })[1]).toEqual({
      hash: fakeHash(1),
      display: 'avatar'
    })
  })
})

describe('entityNodeImages — ce que montre le nœud', () => {
  it('photo de profil, bannière, couverture = 1re image dans la fiche ; « +N » = le reste', () => {
    const images: EntityImage[] = [
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2) },
      { hash: fakeHash(3), display: 'banner' },
      { hash: fakeHash(4) },
      { hash: fakeHash(5) }
    ]
    const shown = entityNodeImages(images)
    expect(shown.avatar).toBe(images[0])
    expect(shown.banner).toBe(images[2])
    expect(shown.cover).toBe(images[1])
    expect(shown.hidden).toBe(2)
    expect(shown.firstHiddenIndex).toBe(3)
    // La couverture « historique » (1re image) garde son sens pour ExifTool et la visionneuse.
    expect(entityCover(images)).toBe(images[0])
  })

  it('photo de profil seule : pas de couverture, rien de caché', () => {
    const shown = entityNodeImages([{ hash: fakeHash(1), display: 'avatar' }])
    expect(shown.cover).toBeNull()
    expect(shown.banner).toBeNull()
    expect(shown).toMatchObject({ hidden: 0, firstHiddenIndex: -1 })
  })

  it('galerie 1.9 (sans mode) : couverture = 1re image, « +N » = les autres (comme avant)', () => {
    const shown = entityNodeImages([{ hash: fakeHash(1) }, { hash: fakeHash(2) }, { hash: fakeHash(3) }])
    expect(shown.avatar).toBeNull()
    expect(shown.cover?.hash).toBe(fakeHash(1))
    expect(shown).toMatchObject({ hidden: 2, firstHiddenIndex: 1 })
    expect(entityNodeImages(undefined)).toMatchObject({ avatar: null, banner: null, cover: null, hidden: 0 })
  })

  it('une 2e photo de profil (pair incohérent) n’est pas montrée : elle compte dans « +N »', () => {
    const images: EntityImage[] = [
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2), display: 'avatar' }
    ]
    expect(entityNodeImages(images)).toMatchObject({ hidden: 1, firstHiddenIndex: 1, cover: null })
  })
})

describe('boardOps.editEntityImages — changement de mode annulable', () => {
  it('un changement de mode SEUL s’écrit, en exactement un pas d’annulation', () => {
    const handle = makeHandle()
    const id = createNode(handle, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(handle, id, [{ hash: fakeHash(1) }, { hash: fakeHash(2) }], 'alice')
    handle.undo.clear()

    editEntityImages(handle, id, { type: 'display', hash: fakeHash(2), display: 'avatar' }, 'bob')
    expect(readNode(handle, id).images).toEqual([{ hash: fakeHash(1) }, { hash: fakeHash(2), display: 'avatar' }])
    expect(readNode(handle, id).updatedBy).toBe('bob')
    expect(handle.undo.undoStack).toHaveLength(1)

    handle.undo.undo()
    expect(readNode(handle, id).images).toEqual([{ hash: fakeHash(1) }, { hash: fakeHash(2) }])
    expect(handle.undo.undoStack).toHaveLength(0)
  })

  it('le mode déjà en place n’écrit rien (ni auteur, ni pas d’annulation)', () => {
    const handle = makeHandle()
    const id = createNode(handle, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(handle, id, [{ hash: fakeHash(1), display: 'banner' }], 'alice')
    handle.undo.clear()
    const before = readNode(handle, id).updatedAt
    editEntityImages(handle, id, { type: 'display', hash: fakeHash(1), display: 'banner' }, 'bob')
    expect(readNode(handle, id).updatedBy).toBe('alice')
    expect(readNode(handle, id).updatedAt).toBe(before)
    expect(handle.undo.undoStack).toHaveLength(0)
  })

  it('second review — P2P : deux pairs choisissent chacun une photo de profil, les documents convergent avec UNE seule', () => {
    const alice = makeHandle()
    const bob = makeHandle()
    const sync = (): void => {
      Y.applyUpdate(bob.doc, Y.encodeStateAsUpdate(alice.doc))
      Y.applyUpdate(alice.doc, Y.encodeStateAsUpdate(bob.doc))
    }
    const id = createNode(alice, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(alice, id, [{ hash: fakeHash(1) }, { hash: fakeHash(2) }, { hash: fakeHash(3) }], 'alice')
    sync()
    // Choix simultanés, avant tout échange : chaque pair réécrit la liste entière.
    editEntityImages(alice, id, { type: 'display', hash: fakeHash(1), display: 'avatar' }, 'alice')
    editEntityImages(bob, id, { type: 'display', hash: fakeHash(2), display: 'avatar' }, 'bob')
    editEntityImages(bob, id, { type: 'display', hash: fakeHash(3), display: 'banner' }, 'bob')
    sync()
    const mine = readNode(alice, id).images
    expect(readNode(bob, id).images).toEqual(mine)
    expect(mine!.filter((image) => image.display === 'avatar')).toHaveLength(1)
    expect(mine!.filter((image) => image.display === 'banner').length).toBeLessThanOrEqual(1)
  })

  it('second review — l’annulation d’un pair n’écrase pas le mode choisi ENSUITE par un autre pair', () => {
    const alice = makeHandle()
    const bob = makeHandle()
    const toBob = (): void => Y.applyUpdate(bob.doc, Y.encodeStateAsUpdate(alice.doc))
    const toAlice = (): void => Y.applyUpdate(alice.doc, Y.encodeStateAsUpdate(bob.doc))
    const id = createNode(alice, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(alice, id, [{ hash: fakeHash(1) }, { hash: fakeHash(2) }], 'alice')
    toBob()
    alice.undo.clear()
    editEntityImages(alice, id, { type: 'display', hash: fakeHash(1), display: 'avatar' }, 'alice')
    toBob()
    editEntityImages(bob, id, { type: 'display', hash: fakeHash(2), display: 'banner' }, 'bob')
    toAlice()
    // Alice annule SON changement : celui de Bob, plus récent, reste (pas de retour en arrière forcé).
    alice.undo.undo()
    toBob()
    toAlice()
    const expected = [
      { hash: fakeHash(1), display: 'avatar' },
      { hash: fakeHash(2), display: 'banner' }
    ]
    expect(readNode(alice, id).images).toEqual(expected)
    expect(readNode(bob, id).images).toEqual(expected)
  })

  it('« Couverture » sur la photo de profil déjà en tête : elle revient dans la fiche', () => {
    const handle = makeHandle()
    const id = createNode(handle, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(handle, id, [{ hash: fakeHash(1), display: 'avatar' }, { hash: fakeHash(2) }], 'alice')
    handle.undo.clear()
    editEntityImages(handle, id, { type: 'cover', hash: fakeHash(1) }, 'alice')
    expect(readNode(handle, id).images).toEqual([{ hash: fakeHash(1) }, { hash: fakeHash(2) }])
    expect(handle.undo.undoStack).toHaveLength(1)
  })
})

describe('le mode voyage avec la galerie', () => {
  const images: EntityImage[] = [
    { hash: fakeHash(1), width: 128, height: 128, display: 'avatar' },
    { hash: fakeHash(2), width: 600, height: 200, display: 'banner' },
    { hash: fakeHash(3) }
  ]

  it('document Yjs : aller-retour Y.Map', () => {
    const node = entityNode(images)
    const doc = new Y.Doc()
    getNodesMap(doc).set(node.id, nodeToYMap(node))
    expect(yMapToNode(node.id, getNodesMap(doc).get(node.id)!).images).toEqual(images)
  })

  it('pair 1.9.2 : une entrée `{hash}` se lit « dans la fiche » (couverture)', () => {
    const node = entityNode()
    const doc = new Y.Doc()
    const map = nodeToYMap(node)
    getNodesMap(doc).set(node.id, map)
    map.set('images', [{ hash: fakeHash(7), width: 10, height: 10 }])
    const read = yMapToNode(node.id, map).images!
    expect(entityImageDisplayOf(read[0])).toBe('inline')
    expect(entityNodeImages(read).cover?.hash).toBe(fakeHash(7))
    expect(readEntityImages({ images: [{ hash: fakeHash(7) }] })[0]).toEqual({ hash: fakeHash(7) })
  })

  it('.trace : export inline puis import re-découpé, modes conservés', async () => {
    const source = makeHandle()
    const avatarUrl = fakeImage(2_000, 'B')
    const bannerUrl = fakeImage(3_000, 'C')
    const coverUrl = fakeImage(1_000, 'D')
    const h1 = (await registerFile(source, avatarUrl, { width: 128, height: 128 }))!
    const h2 = (await registerFile(source, bannerUrl, { width: 600, height: 200 }))!
    const h3 = (await registerFile(source, coverUrl))!
    const id = createNode(source, { kind: 'entity', x: 0, y: 0, entityType: 'account_profile' }, 'alice')
    addEntityImages(
      source,
      id,
      [
        { hash: h1, width: 128, height: 128, display: 'avatar' },
        { hash: h2, width: 600, height: 200, display: 'banner' },
        { hash: h3 }
      ],
      'alice'
    )
    const trace = exportBoardData(source.doc, 1)
    const exported = trace.nodes.find((node) => node.id === id)!
    expect(shape(exported.images)).toEqual([
      [avatarUrl, 'avatar'],
      [bannerUrl, 'banner'],
      [coverUrl, 'inline']
    ])
    const target = makeHandle()
    importTraceIntoDoc(parseTrace(serializeTrace(trace)), target.doc)
    await migrateInlineImages(target)
    expect(readNode(target, id).images).toEqual([
      { hash: h1, width: 128, height: 128, display: 'avatar' },
      { hash: h2, width: 600, height: 200, display: 'banner' },
      { hash: h3 }
    ])
  })

  it('copier-coller : fragment sérialisé puis remappé, modes conservés', () => {
    const node = entityNode(images)
    const parsed = parseClip(serializeClip(buildClip([node], [], [], 'nonce-d8')))!
    expect(parsed.nodes[0].images).toEqual(images)
    const remapped = remapClip(parsed, { dx: 10, dy: 10 }, 'bob', 42)
    expect(remapped.nodes[0].images).toEqual(images)
    expect(remapped.nodes[0].images![0]).not.toBe(parsed.nodes[0].images![0])
  })

  it('migration des data-URL : la référence change, le mode reste', () => {
    const inline = fakeImage(16)
    const migrated = replaceEntityImageRef(
      [{ hash: inline, width: 128, height: 128, display: 'avatar' }, { hash: fakeHash(3) }],
      inline,
      fakeHash(9)
    )
    expect(migrated).toEqual([{ hash: fakeHash(9), width: 128, height: 128, display: 'avatar' }, { hash: fakeHash(3) }])
  })
})
