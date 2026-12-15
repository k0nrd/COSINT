/**
 * Rangement automatique (§1.7, §2.2, §2.7) — familles, rangs stables, fiches de
 * résultats, blocs en grille. Tests purs (aucun moteur).
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { NodeKind } from '@/types'
import {
  ENTITY_CATEGORY_ORDER,
  ENTITY_TYPE_PRIORITY,
  FAMILY_OF_KIND,
  FILE_FAMILY_ORDER,
  createdAtKey,
  familyOf,
  fileFamilyOf,
  orderWithResultCards,
  stableRank,
  titleKey,
  type FamilyId
} from '@/lib/arrange/families'
import { ceilToGrid, columnBlock, gridBlock, gridColumns, groupBlocks, quantize } from '@/lib/arrange/blocks'
import type { ArrangeItem } from '@/lib/arrange/types'
import { makeItem } from './arrangeFakeEngine'

const ALL_KINDS: NodeKind[] = ['text', 'link', 'image', 'timestamped', 'group', 'entity', 'source', 'code', 'file']

function rankOrder(items: ArrangeItem[]): string[] {
  const rank = stableRank(items)
  return [...items].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).map((item) => item.id)
}

/** Permutation déterministe (Fisher–Yates sur un LCG). */
function permute<T>(list: T[], seed: number): T[] {
  const out = [...list]
  let s = seed >>> 0
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const j = s % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

describe('familles (§1.7)', () => {
  it('chaque genre sauf « group » a une famille ; « group » jette', () => {
    expectTypeOf(FAMILY_OF_KIND).toEqualTypeOf<Readonly<Record<Exclude<NodeKind, 'group'>, FamilyId>>>()
    expect(ALL_KINDS).toHaveLength(9)
    const nonGroup = ALL_KINDS.filter((kind) => kind !== 'group')
    expect(Object.keys(FAMILY_OF_KIND).sort()).toEqual([...nonGroup].sort())
    for (const kind of nonGroup) {
      const info = familyOf({ kind, title: 'x', entityType: kind === 'entity' ? 'person' : undefined })
      expect(info.familyRank).toBeGreaterThanOrEqual(0)
      expect(info.familyRank).toBeLessThanOrEqual(5)
    }
    expect(() => familyOf({ kind: 'group', title: 'zone' })).toThrow()
    expect(FAMILY_OF_KIND.image).toBe('file')
    expect(FAMILY_OF_KIND.file).toBe('file')
    expect(FAMILY_OF_KIND.timestamped).toBe('note')
  })

  it('rangs des grandes familles : entités, sources, notes, liens web, code, fichiers', () => {
    const items = [
      makeItem({ id: 'f', kind: 'file', title: 'a.pdf' }),
      makeItem({ id: 'c', kind: 'code' }),
      makeItem({ id: 'w', kind: 'link' }),
      makeItem({ id: 'n', kind: 'text' }),
      makeItem({ id: 's', kind: 'source' }),
      makeItem({ id: 'e', kind: 'entity', entityType: 'person' })
    ]
    expect(items.map((item) => familyOf(item).familyRank)).toEqual([5, 4, 3, 2, 1, 0])
    expect(rankOrder(items)).toEqual(['e', 's', 'n', 'w', 'c', 'f'])
    expect(familyOf(makeItem({ kind: 'timestamped' })).groupKey).toBe('note')
    expect(familyOf(makeItem({ kind: 'link' })).groupKey).toBe('web')
  })

  it('catégories d’entités dans l’ordre, types personnalisés en dernier', () => {
    expect(ENTITY_CATEGORY_ORDER).toEqual(['generic', 'internet', 'business', 'location', 'group', 'crypto', 'hardware', 'forensics'])
    const byCategory = [
      ['generic', 'animal'],
      ['internet', 'ip'],
      ['business', 'bank'],
      ['location', 'city'],
      ['group', 'ngo'],
      ['crypto', 'wallet'],
      ['hardware', 'drone'],
      ['forensics', 'hash']
    ] as const
    byCategory.forEach(([, type], index) => {
      expect(familyOf({ kind: 'entity', entityType: type, title: '' }).subRank).toBe(index)
    })
    const custom = familyOf({ kind: 'entity', entityType: 'custom:vehicule', title: '' })
    expect(custom.subRank).toBe(8)
    expect(custom.typeOrder).toBe(1_000_000)
    expect(custom.groupKey).toBe('entity:custom:vehicule')
    const unknown = familyOf({ kind: 'entity', entityType: 'zzz_inconnu', title: '' })
    expect(unknown.subRank).toBe(0)
    expect(unknown.typeOrder).toBe(999_999)
    const items = [
      makeItem({ id: 'custom', kind: 'entity', entityType: 'custom:x' }),
      makeItem({ id: 'forensics', kind: 'entity', entityType: 'hash' }),
      makeItem({ id: 'internet', kind: 'entity', entityType: 'ip' }),
      makeItem({ id: 'unknown', kind: 'entity', entityType: 'zzz_inconnu' }),
      makeItem({ id: 'generic', kind: 'entity', entityType: 'animal' })
    ]
    expect(rankOrder(items)).toEqual(['generic', 'unknown', 'internet', 'forensics', 'custom'])
  })

  it('dans Générique : personne, pseudo, alias, identifiant, e-mail, téléphone, puis animal', () => {
    expect(ENTITY_TYPE_PRIORITY).toEqual(['person', 'username', 'alias', 'user_id', 'email_address', 'phone_number'])
    const types = ['animal', 'phone_number', 'email_address', 'user_id', 'alias', 'username', 'person']
    const items = types.map((type) => makeItem({ id: type, kind: 'entity', entityType: type }))
    expect(rankOrder(items)).toEqual(['person', 'username', 'alias', 'user_id', 'email_address', 'phone_number', 'animal'])
    const orders = ['person', 'username', 'alias', 'user_id', 'email_address', 'phone_number', 'animal'].map(
      (type) => familyOf({ kind: 'entity', entityType: type, title: '' }).typeOrder
    )
    for (let i = 1; i < orders.length; i++) expect(orders[i]).toBeGreaterThan(orders[i - 1])
  })

  it('sous-familles de fichiers : PDF < images < bureautique < texte < code < audio < vidéo < autres', () => {
    expect(FILE_FAMILY_ORDER).toEqual(['pdf', 'image', 'office', 'text', 'code', 'audio', 'video', 'other'])
    const titles = ['x.bin', 'clip.mp4', 'son.mp3', 'script.py', 'notes.txt', 'tableur.xlsx', 'photo.png', 'rapport.pdf']
    const items = titles.map((title) => makeItem({ id: title, kind: 'file', title, mime: '' }))
    expect(rankOrder(items)).toEqual([
      'rapport.pdf',
      'photo.png',
      'tableur.xlsx',
      'notes.txt',
      'script.py',
      'son.mp3',
      'clip.mp4',
      'x.bin'
    ])
    expect(items.map((item) => familyOf(item).subRank).reverse()).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('un nœud image et un fichier photo.jpg ont le même groupe file:image', () => {
    expect(familyOf({ kind: 'image', title: 'capture' }).groupKey).toBe('file:image')
    expect(familyOf({ kind: 'file', title: 'photo.jpg', mime: '' }).groupKey).toBe('file:image')
    expect(fileFamilyOf('image', 'application/pdf', 'x.pdf')).toBe('image')
  })

  it('fichier sans métadonnée : l’extension du titre décide', () => {
    expect(familyOf({ kind: 'file', mime: '', title: 'rapport.pdf' }).groupKey).toBe('file:pdf')
    expect(familyOf({ kind: 'file', mime: '', title: 'photo.jpg' }).groupKey).toBe('file:image')
    expect(familyOf({ kind: 'file', mime: '', title: 'note.txt' }).groupKey).toBe('file:text')
    expect(familyOf({ kind: 'file', mime: '', title: 'x.bin' }).groupKey).toBe('file:other')
    expect(familyOf({ kind: 'file', title: 'sans-mime.pdf' }).groupKey).toBe('file:pdf')
    // Le MIME l'emporte quand il est connu.
    expect(familyOf({ kind: 'file', mime: 'application/pdf', title: 'document' }).groupKey).toBe('file:pdf')
    expect(familyOf({ kind: 'file', mime: 'audio/mpeg', title: 'enregistrement' }).groupKey).toBe('file:audio')
  })

  it('fichier sans aperçu : la nature du fichier décide (HEIC, TIFF, RAW, MKV, AVI…) (ALGO-3)', () => {
    // Le bon MIME, mais pas d'aperçu possible : toujours des images.
    expect(fileFamilyOf('file', 'image/heic', 'IMG_2042.heic')).toBe('image')
    expect(fileFamilyOf('file', 'image/heif', 'p.heif')).toBe('image')
    expect(fileFamilyOf('file', 'image/tiff', 'scan.tif')).toBe('image')
    expect(fileFamilyOf('file', 'IMAGE/X-ADOBE-DNG; foo=bar', 'brut')).toBe('image')
    // Sans MIME (ou octet-stream) : l'extension décide.
    expect(fileFamilyOf('file', '', 'x.heic')).toBe('image')
    expect(fileFamilyOf('file', 'application/octet-stream', 'scan.TIFF')).toBe('image')
    expect(fileFamilyOf('file', '', 'DSC0001.NEF')).toBe('image')
    expect(fileFamilyOf('file', '', 'film.mkv')).toBe('video')
    expect(fileFamilyOf('file', '', 'film.avi')).toBe('video')
    expect(fileFamilyOf('file', '', 'mémo.wma')).toBe('audio')
    // Le MIME vidéo / audio (déjà lu par l'aperçu) reste prioritaire.
    expect(fileFamilyOf('file', 'video/x-matroska', 'film.mkv')).toBe('video')
    expect(fileFamilyOf('file', 'audio/x-aiff', 'son.aiff')).toBe('audio')
    // Témoins : aucune régression sur les familles lues par l'aperçu.
    expect(fileFamilyOf('file', 'application/zip', 'a.zip')).toBe('other')
    expect(fileFamilyOf('file', '', 'x.raw')).toBe('other')
    expect(fileFamilyOf('file', 'application/octet-stream', 'rapport.pdf')).toBe('pdf')
    expect(fileFamilyOf('file', 'video/mp2t', 'app.ts')).toBe('code')
    expect(fileFamilyOf('file', 'image/jpeg', 'photo.jpg')).toBe('image')
    // Même groupe que les autres images (un seul bloc « images »).
    expect(familyOf({ kind: 'file', mime: 'image/heic', title: 'IMG_2042.heic' }).groupKey).toBe('file:image')
    expect(familyOf({ kind: 'file', mime: '', title: 'clip.avi' }).groupKey).toBe('file:video')
  })

  it('entité sans type : même repli que normalizeEntityType (generic_other)', () => {
    expect(familyOf({ kind: 'entity', title: '' }).groupKey).toBe('entity:generic_other')
  })
})

describe('rangs stables (§2.2)', () => {
  it('createdAt 0, négatif ou NaN → Infinity ; date connue gardée', () => {
    expect(createdAtKey(0)).toBe(Infinity)
    expect(createdAtKey(-5)).toBe(Infinity)
    expect(createdAtKey(Number.NaN)).toBe(Infinity)
    expect(createdAtKey(Infinity)).toBe(Infinity)
    expect(createdAtKey(1234)).toBe(1234)
  })

  it('clé de titre : NFC et minuscules', () => {
    expect(titleKey('Été')).toBe('été')
    expect(titleKey('ABC')).toBe('abc')
  })

  it('date d’ajout, puis titre, puis id ; dates inconnues en dernier', () => {
    const items = [
      makeItem({ id: 'z', title: 'b', createdAt: 0 }),
      makeItem({ id: 'y', title: 'a', createdAt: Number.NaN }),
      makeItem({ id: 'x', title: 'b', createdAt: -1 }),
      makeItem({ id: 'c', title: 'Zed', createdAt: 300 }),
      makeItem({ id: 'b', title: 'alpha', createdAt: 300 }),
      makeItem({ id: 'a', title: 'm', createdAt: 100 })
    ]
    expect(rankOrder(items)).toEqual(['a', 'b', 'c', 'y', 'x', 'z'])
  })

  it('plusieurs Infinity : même rang sur 20 permutations de l’entrée', () => {
    const items: ArrangeItem[] = []
    for (let i = 0; i < 30; i++) {
      items.push(
        makeItem({
          id: `i${i}`,
          kind: i % 3 === 0 ? 'file' : 'text',
          title: i % 3 === 0 ? `f${i % 4}.pdf` : `t${i % 5}`,
          createdAt: i % 2 === 0 ? 0 : i % 4 === 1 ? Number.NaN : 1_000 + (i % 7)
        })
      )
    }
    const reference = [...stableRank(items).entries()].sort((a, b) => a[1] - b[1])
    for (let seed = 1; seed <= 20; seed++) {
      const shuffled = permute(items, seed)
      const rank = [...stableRank(shuffled).entries()].sort((a, b) => a[1] - b[1])
      expect(rank).toEqual(reference)
    }
    expect(new Set(reference.map(([, r]) => r)).size).toBe(items.length)
  })
})

describe('fiches de résultats (§1.7, §2.7)', () => {
  it('une fiche suit son départ dans le même appel, même si son type diffère', () => {
    const seed = makeItem({ id: 'seed', kind: 'entity', entityType: 'username', createdAt: 100 })
    const other = makeItem({ id: 'other', kind: 'entity', entityType: 'username', createdAt: 200 })
    const card = makeItem({ id: 'card', kind: 'entity', entityType: 'generic_other', createdAt: 300, resultsSeedId: 'seed' })
    const items = [card, other, seed]
    const rank = stableRank(items)
    const ordered = orderWithResultCards(items, rank)
    expect(ordered.map((item) => item.id)).toEqual(['seed', 'card', 'other'])
    // Le groupe de la fiche devient celui du départ : un seul bloc.
    const blocks = groupBlocks(items, rank, 22)
    expect(blocks.map((block) => block.key)).toEqual(['group:entity:username'])
    expect(blocks[0].items.map((item) => item.id)).toEqual(['seed', 'card', 'other'])
  })

  it('plusieurs fiches pour un même départ : par rang ; fiche de fiche après sa fiche', () => {
    const seed = makeItem({ id: 's', kind: 'entity', entityType: 'person', createdAt: 10 })
    const c1 = makeItem({ id: 'c1', kind: 'entity', entityType: 'generic_other', createdAt: 30, resultsSeedId: 's' })
    const c2 = makeItem({ id: 'c2', kind: 'entity', entityType: 'generic_other', createdAt: 20, resultsSeedId: 's' })
    const c3 = makeItem({ id: 'c3', kind: 'entity', entityType: 'generic_other', createdAt: 40, resultsSeedId: 'c2' })
    const p2 = makeItem({ id: 'p2', kind: 'entity', entityType: 'person', createdAt: 15 })
    const items = [c3, c1, p2, c2, seed]
    const ordered = orderWithResultCards(items, stableRank(items))
    expect(ordered.map((item) => item.id)).toEqual(['s', 'c2', 'c3', 'c1', 'p2'])
  })

  it('départ absent de l’appel : la fiche reste à sa place de rang, dans son propre groupe', () => {
    const card = makeItem({ id: 'card', kind: 'entity', entityType: 'generic_other', resultsSeedId: 'absent' })
    const person = makeItem({ id: 'p', kind: 'entity', entityType: 'person' })
    const items = [card, person]
    const rank = stableRank(items)
    expect(orderWithResultCards(items, rank).map((item) => item.id)).toEqual(['p', 'card'])
    expect(groupBlocks(items, rank, 22).map((block) => block.key)).toEqual([
      'group:entity:person',
      'group:entity:generic_other'
    ])
  })

  it('autant d’éléments en sortie qu’en entrée, cycles compris', () => {
    const a = makeItem({ id: 'a', kind: 'entity', entityType: 'generic_other', resultsSeedId: 'b' })
    const b = makeItem({ id: 'b', kind: 'entity', entityType: 'generic_other', resultsSeedId: 'a' })
    const self = makeItem({ id: 'self', kind: 'entity', entityType: 'generic_other', resultsSeedId: 'self' })
    const c = makeItem({ id: 'c', kind: 'text', resultsSeedId: 'a' })
    for (const items of [[a, b], [a, b, self, c], [c], [], [self]]) {
      const out = orderWithResultCards(items, stableRank(items))
      expect(out).toHaveLength(items.length)
      expect(new Set(out.map((item) => item.id))).toEqual(new Set(items.map((item) => item.id)))
      const blocks = groupBlocks(items, stableRank(items), 22)
      expect(blocks.reduce((sum, block) => sum + block.items.length, 0)).toBe(items.length)
    }
    // Cycle rompu au plus petit rang : 'a' redevient un départ, 'b' et 'c' le suivent.
    expect(orderWithResultCards([b, c, a], stableRank([a, b, c])).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('blocs en grille (§2.1, §2.7)', () => {
  it('quantification q() et arrondi sur la grille', () => {
    expect(quantize(1, 22)).toBe(22)
    expect(quantize(23, 22)).toBe(44)
    expect(quantize(Number.NaN, 22)).toBe(22)
    expect(quantize(-50, 22)).toBe(22)
    expect(quantize(44, 22)).toBe(44)
    expect(quantize(10.2, 1)).toBe(11)
    expect(ceilToGrid(45, 22)).toBe(66)
    expect(gridColumns(0)).toBe(1)
    expect(gridColumns(1)).toBe(1)
    expect(gridColumns(10)).toBe(4)
    expect(gridColumns(16)).toBe(4)
  })

  it('gridBlock : colonnes à la plus large, rangées à la plus haute, multiples de 22', () => {
    const items = [
      makeItem({ id: 'a', width: 100, height: 50 }),
      makeItem({ id: 'b', width: 300, height: 20 }),
      makeItem({ id: 'c', width: 50, height: 200 }),
      makeItem({ id: 'd', width: 120, height: 40 })
    ]
    const block = gridBlock('group:x', items, 2, 22)
    // colW = [q(100)=110 vs q(50)=66 → 110, q(300)=308 vs q(120)=132 → 308]
    // rowH = [q(50)=66, q(20)=22 → 66 ; q(200)=220, q(40)=44 → 220]
    expect(block.items.map((item) => [item.id, item.x, item.y])).toEqual([
      ['a', 0, 0],
      ['b', ceilToGrid(110 + 60, 22), 0],
      ['c', 0, ceilToGrid(66 + 37, 22)],
      ['d', ceilToGrid(110 + 60, 22), ceilToGrid(66 + 37, 22)]
    ])
    expect(block.width).toBe(176 + 308)
    expect(block.height).toBe(110 + 220)
    expect(block.anchorId).toBe('a')
    for (const item of block.items) {
      expect(item.x % 22).toBe(0)
      expect(item.y % 22).toBe(0)
      expect(item.w % 22).toBe(0)
      expect(item.h % 22).toBe(0)
    }
    expect(block.width % 22).toBe(0)
    expect(block.height % 22).toBe(0)
    expect(gridBlock('k', items, 2, 22, 'c').anchorId).toBe('c')
  })

  it('columnBlock : sous-colonnes de rowsMax éléments, chacun à sa hauteur', () => {
    const items = [1, 2, 3, 4, 5].map((i) => makeItem({ id: `c${i}`, width: 100 + i * 10, height: 40 * i }))
    const block = columnBlock('added:x', items, 2, 22)
    const pos = block.items.map((item) => [item.id, item.x, item.y])
    const x1 = ceilToGrid(quantize(120, 22) + 60, 22)
    const x2 = ceilToGrid(x1 + quantize(140, 22) + 60, 22)
    expect(pos).toEqual([
      ['c1', 0, 0],
      ['c2', 0, ceilToGrid(quantize(40, 22) + 37, 22)],
      ['c3', x1, 0],
      ['c4', x1, ceilToGrid(quantize(120, 22) + 37, 22)],
      ['c5', x2, 0]
    ])
    expect(block.width).toBe(x2 + quantize(150, 22))
    expect(block.anchorId).toBe('c1')
  })

  it('groupBlocks : un bloc par groupe, nouvelle rangée à chaque grande famille', () => {
    const items = [
      makeItem({ id: 'pdf1', kind: 'file', title: 'a.pdf' }),
      makeItem({ id: 'img1', kind: 'image', title: 'capture' }),
      makeItem({ id: 'note1', kind: 'text' }),
      makeItem({ id: 'note2', kind: 'timestamped' }),
      makeItem({ id: 'p1', kind: 'entity', entityType: 'person' }),
      makeItem({ id: 'u1', kind: 'entity', entityType: 'username' }),
      makeItem({ id: 'img2', kind: 'file', title: 'b.jpg' })
    ]
    const blocks = groupBlocks(items, stableRank(items), 22)
    expect(blocks.map((block) => block.key)).toEqual([
      'group:entity:person',
      'group:entity:username',
      'group:note',
      'group:file:pdf',
      'group:file:image'
    ])
    expect(blocks.map((block) => block.newRow === true)).toEqual([false, false, true, true, false])
    // Même date d'ajout : le titre départage (« b.jpg » < « capture »).
    expect(blocks[4].items.map((item) => item.id)).toEqual(['img2', 'img1'])
  })
})
