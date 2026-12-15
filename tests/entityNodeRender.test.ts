/**
 * v2.0 (D8 + pastille D7) — rendu HTML statique d'une fiche entité sur le tableau, cartes
 * 1, 2, 3 et 5 de la maquette Board.dc.html :
 *  1. photo de profil seule : ronde, à la place de la pastille d'icône ; « @pseudo » ;
 *  2. bannière + photo : bande en haut, photo posée dessus, en-tête empilé, présentation ;
 *  3. image dans la fiche : couverture inchangée, badge « +N » des images non montrées ;
 *  5. compte sans aperçu : pastille ronde en pointillés, pas de ligne « @pseudo » répétée,
 *     pastille « À vérifier ».
 * Les images sont focalisables et nommées (menu au clavier).
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactFlowProvider } from '@xyflow/react'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { BoardNodeData, EntityField, EntityImage } from '@/types'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import { EntityNode } from '@/components/nodes/EntityNode'
import { galleryTileRole } from '@/components/board/EntityGallery'
import { lightboxImageRole } from '@/components/board/EntityLightbox'
import { entityNodeImages } from '@/lib/entityImages'
import { makeEntityNode } from '@/sync/boardOps'
import { registerFile } from '@/sync/files'
import { getNodesMap } from '@/sync/model'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='
const PNG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M/AAAADhQGAWjR9awAAAABJRU5ErkJggg=='

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  getNodesMap(doc)
  return { doc, localOrigin: { source: 'test' } } as unknown as BoardHandle
}

function field(label: string, value: string, kind: EntityField['kind'] = 'text'): EntityField {
  return { id: `f-${label}`, label, kind, value, updatedBy: 'alice', updatedAt: 0 }
}

function render(handle: BoardHandle, board: BoardNodeData, canEdit = true): string {
  const context = {
    handle,
    canEdit,
    customTypeMap: new Map(),
    updateNodeData: () => undefined,
    openEntityImageMenu: () => undefined
  } as unknown as BoardContextValue
  const props = { id: board.id, data: { board }, selected: false } as unknown as Parameters<typeof EntityNode>[0]
  return renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(BoardContext.Provider, { value: context }, createElement(EntityNode, props))
    )
  )
}

function account(title: string, fields: EntityField[], images: EntityImage[] = []): BoardNodeData {
  const node = makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title }, 'alice')
  return { ...node, fields, ...(images.length > 0 ? { images } : {}) }
}

describe('EntityNode — carte 1 : photo de profil', () => {
  it('photo ronde à la place de la pastille d’icône, « @pseudo » sous le titre, lien raccourci, pastille Confirmé', async () => {
    const handle = makeHandle()
    const hash = (await registerFile(handle, PNG, { width: 128, height: 128 }))!
    const html = render(
      handle,
      account(
        'Alex Martin',
        [
          field('Plateforme', 'GitHub'),
          field('Pseudo', 'god'),
          field('Lien', 'https://github.com/god', 'url'),
          field('État', 'Confirmé')
        ],
        [{ hash, width: 128, height: 128, display: 'avatar' }]
      )
    )
    expect(html).toContain('class="nd-entity-avatar"')
    expect(html).toContain(`src="${PNG}"`)
    expect(html).not.toContain('nd-entity-ico')
    expect(html).not.toContain('nd-entity-banner')
    expect(html).not.toContain('nd-entity-image"')
    expect(html).toMatch(/class="nd-entity-handle"[^>]*>@god</)
    // Pseudo hors de la grille ; Plateforme, Lien, État dedans.
    expect(html).not.toMatch(/nd-entity-field-label[^>]*>Pseudo</)
    expect(html).toMatch(/nd-entity-field-value--link[^>]*title="https:\/\/github.com\/god"[^>]*>github\.com\/god</)
    expect(html).toMatch(/nd-entity-pill nd-entity-pill--confirmed[^>]*>Confirmé</)
    expect(html).not.toContain('%')
    // Image focalisable et nommée : le menu reste joignable au clavier.
    expect(html).toMatch(/class="nd-entity-avatar"[^>]*role="button"[^>]*tabindex="0"[^>]*aria-label="Photo de profil"/)
  })
})

describe('EntityNode — carte 2 : bannière + photo de profil', () => {
  it('bande en haut, photo 44 px posée dessus, en-tête empilé, présentation en paragraphe', async () => {
    const handle = makeHandle()
    const avatar = (await registerFile(handle, PNG, { width: 128, height: 128 }))!
    const banner = (await registerFile(handle, PNG_B, { width: 600, height: 200 }))!
    const html = render(
      handle,
      account(
        'Le Grand Architecte',
        [field('Pseudo', 'god'), field('Bio', 'Surtout des photos de ciel et de nuages.', 'longtext'), field('État', 'Confirmé')],
        [
          { hash: avatar, display: 'avatar' },
          { hash: banner, display: 'banner' }
        ]
      )
    )
    const bannerAt = html.indexOf('nd-entity-banner')
    const headAt = html.indexOf('nd-entity-head nd-entity-head--stacked')
    expect(bannerAt).toBeGreaterThanOrEqual(0)
    expect(headAt).toBeGreaterThan(bannerAt)
    expect(html).toContain('nd-entity-avatar nd-entity-avatar--lg')
    expect(html).toMatch(/class="nd-entity-banner"[^>]*aria-label="Bannière"/)
    expect(html).toMatch(/<p class="nd-entity-bio"[^>]*>Surtout des photos de ciel et de nuages\.<\/p>/)
    expect(html).not.toMatch(/nd-entity-field-label[^>]*>Bio</)
  })
})

describe('EntityNode — carte 3 : image dans la fiche', () => {
  it('couverture inchangée et « +N » = images non montrées (photo de profil exclue)', async () => {
    const handle = makeHandle()
    const cover = (await registerFile(handle, PNG))!
    const node = makeEntityNode({ entityType: 'building', x: 0, y: 0, title: 'Entrepôt quai 4' }, 'alice')
    const html = render(handle, {
      ...node,
      fields: [field('Adresse', '[ADRESSE]')],
      images: [{ hash: cover }, { hash: 'H002xxxxxxxxxxxxxxxxxx' }, { hash: 'H003xxxxxxxxxxxxxxxxxx', display: 'avatar' }, { hash: 'H004xxxxxxxxxxxxxxxxxx' }]
    })
    expect(html).toMatch(/class="nd-entity-image"[^>]*aria-label="Image dans la fiche"/)
    expect(html).toMatch(/nd-entity-image__more[^>]*>\+2</)
    // Photo de profil (fichier pas encore reçu) : rond d'attente, à la place de la pastille.
    expect(html).toContain('class="nd-entity-avatar"')
  })
})

describe('second review — tableau d’avant la v2.0 et focus du menu', () => {
  it('fiche 1.9.2 (galerie sans mode, hors compte) : en-tête, couverture « +2 » et champs comme avant', async () => {
    const handle = makeHandle()
    const first = (await registerFile(handle, PNG))!
    const node = makeEntityNode({ entityType: 'person', x: 0, y: 0, title: 'Jean Dupont' }, 'alice')
    const html = render(handle, {
      ...node,
      fields: [field('Téléphone', '+33 6 00 00 00 00', 'phone'), field('Notes', 'ligne 1\nligne 2', 'longtext')],
      images: [{ hash: first }, { hash: 'H002xxxxxxxxxxxxxxxxxx' }, { hash: 'H003xxxxxxxxxxxxxxxxxx' }]
    })
    // Pastille d'icône teintée, couverture = 1re image, « +2 » = les deux autres.
    expect(html).toMatch(/<span class="nd-entity-ico" style="background:/)
    expect(html).toMatch(/class="nd-entity-image"[\s\S]*?<img class="nd-entity-image__img" src="data:image\/png/)
    expect(html).toMatch(/nd-entity-image__more[^>]*>\+2</)
    // Valeurs des champs : mêmes balises qu'en 1.9.2 (monospace pour le téléphone, texte brut).
    expect(html).toContain('<span class="nd-entity-field-value cm-mono" title="+33 6 00 00 00 00">+33 6 00 00 00 00</span>')
    expect(html).toContain('<span class="nd-entity-field-value" title="ligne 1\nligne 2">ligne 1\nligne 2</span>')
    for (const v2 of ['nd-entity-avatar', 'nd-entity-banner', 'nd-entity-handle', 'nd-entity-bio', 'nd-entity-pill', 'nd-entity-ico--account', 'nd-entity-more-inline']) {
      expect(html).not.toContain(v2)
    }
  })

  it('chaque image montrée porte data-image-ref (hash de fichier) pour que le menu lui rende le focus', async () => {
    const handle = makeHandle()
    const avatar = (await registerFile(handle, PNG))!
    const html = render(
      handle,
      account('Alex', [field('Pseudo', 'god')], [
        { hash: avatar, display: 'avatar' },
        { hash: 'H002xxxxxxxxxxxxxxxxxx', display: 'banner' },
        { hash: PNG_B }
      ])
    )
    expect(html).toMatch(new RegExp(`class="nd-entity-avatar[^"]*"[^>]*data-image-ref="${avatar}"`))
    expect(html).toMatch(/class="nd-entity-banner"[^>]*data-image-ref="H002xxxxxxxxxxxxxxxxxx"/)
    // Data-URL inline (avant migration) : jamais recopiée dans un attribut.
    expect(html).toMatch(/class="nd-entity-image"(?![^>]*data-image-ref)[^>]*>/)
  })
})

describe('second review — rôle de l’image dans la galerie et la visionneuse', () => {
  const images: EntityImage[] = [
    { hash: 'H001xxxxxxxxxxxxxxxxxx', display: 'avatar' },
    { hash: 'H002xxxxxxxxxxxxxxxxxx', display: 'banner' },
    { hash: 'H003xxxxxxxxxxxxxxxxxx' },
    { hash: 'H004xxxxxxxxxxxxxxxxxx' }
  ]

  it('« Couverture » = première image dans la fiche (plus l’image 0) ; photo de profil et bannière nommées', () => {
    expect(images.map((_, i) => lightboxImageRole(images, i))).toEqual(['avatar', 'banner', 'cover', null])
    const shown = entityNodeImages(images)
    expect(images.map((image) => galleryTileRole(image, shown))).toEqual(['avatar', 'banner', 'cover', null])
    // Galerie 1.9.2 : l'image 0 reste la couverture.
    const old: EntityImage[] = [{ hash: 'H001xxxxxxxxxxxxxxxxxx' }, { hash: 'H002xxxxxxxxxxxxxxxxxx' }]
    expect(old.map((_, i) => lightboxImageRole(old, i))).toEqual(['cover', null])
    expect(lightboxImageRole([], 0)).toBeNull()
  })
})

describe('EntityNode — carte 5 : compte sans aperçu (lien seul)', () => {
  it('pastille ronde en pointillés, pas de « @pseudo » répété, pastille À vérifier', () => {
    const html = render(
      makeHandle(),
      account('Reddit — @god', [
        field('Plateforme', 'Reddit'),
        field('Pseudo', 'god'),
        field('Lien', 'https://www.reddit.com/user/god', 'url'),
        field('État', 'À vérifier')
      ])
    )
    expect(html).toContain('nd-entity-ico nd-entity-ico--account')
    expect(html).not.toContain('nd-entity-handle')
    expect(html).not.toContain('nd-entity-avatar')
    expect(html).toMatch(/nd-entity-field-value--link[^>]*>reddit\.com\/user\/god</)
    expect(html).toMatch(/nd-entity-pill nd-entity-pill--toCheck[^>]*>À vérifier</)
  })

  it('ancien champ « Vérification : Douteux » : pastille À vérifier, valeur telle qu’écrite', () => {
    const node = makeEntityNode({ entityType: 'person', x: 0, y: 0, title: 'X' }, 'alice')
    const html = render(makeHandle(), { ...node, fields: [field('Vérification', 'Douteux'), field('Confiance', '45 %')] })
    expect(html).toMatch(/nd-entity-pill--toCheck[^>]*>Douteux</)
    // Ancien « Confiance : NN % » : laissé tel quel (pas de migration).
    expect(html).toContain('45 %')
    // Hors compte : pastille d'icône habituelle.
    expect(html).toContain('class="nd-entity-ico"')
  })
})
