/**
 * v2.0 — mode d'affichage d'une image d'entité (`display`) : contrat minimal du nettoyage
 * (lib/entityImages). Seuls « avatar » et « banner » sont gardés ; « inline » ou toute
 * autre valeur revient à l'absence de clé (image dans la fiche, comme avant la v2.0).
 * Le reste (actions, nœud, menu, allers-retours Yjs / .trace / presse-papiers) est
 * couvert par tests/entityImageDisplay.test.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  appendEntityImages,
  cloneEntityImages,
  readEntityImages,
  sanitizeEntityImage,
  sanitizeEntityImages
} from '@/lib/entityImages'
import type { EntityImage } from '@/types'

const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaa'
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbb'
const HASH_C = 'cccccccccccccccccccccc'

describe('sanitizeEntityImage — display', () => {
  it('garde « avatar » et « banner »', () => {
    expect(sanitizeEntityImage({ hash: HASH_A, width: 128, height: 128, display: 'avatar' })).toEqual({
      hash: HASH_A,
      width: 128,
      height: 128,
      display: 'avatar'
    })
    expect(sanitizeEntityImage({ hash: HASH_B, display: 'banner' })).toEqual({ hash: HASH_B, display: 'banner' })
  })

  it('« inline » n’est jamais stocké : la clé disparaît', () => {
    const image = sanitizeEntityImage({ hash: HASH_A, display: 'inline' })
    expect(image).toEqual({ hash: HASH_A })
    expect(image).not.toHaveProperty('display')
  })

  it('toute autre valeur (donnée distante non fiable) est ignorée', () => {
    for (const display of ['Avatar', 'cover', '', 1, true, null, { kind: 'avatar' }, ['banner']]) {
      const image = sanitizeEntityImage({ hash: HASH_A, display })
      expect(image).toEqual({ hash: HASH_A })
      expect(image).not.toHaveProperty('display')
    }
  })

  it('une entrée 1.9.2 ({hash, width, height}) se relit sans display (image dans la fiche)', () => {
    expect(sanitizeEntityImage({ hash: HASH_A, width: 40, height: 30 })).toEqual({ hash: HASH_A, width: 40, height: 30 })
  })

  it('un display valide ne sauve pas une entrée invalide', () => {
    expect(sanitizeEntityImage({ hash: 'court', display: 'avatar' })).toBeNull()
  })
})

describe('galerie — display conservé', () => {
  it('sanitizeEntityImages et readEntityImages gardent le display de chaque image', () => {
    const raw = [
      { hash: HASH_A, display: 'avatar' },
      { hash: HASH_B, display: 'inline' },
      { hash: HASH_C, display: 'banner' }
    ]
    const expected: EntityImage[] = [
      { hash: HASH_A, display: 'avatar' },
      { hash: HASH_B },
      { hash: HASH_C, display: 'banner' }
    ]
    expect(sanitizeEntityImages(raw)).toEqual(expected)
    expect(readEntityImages({ images: raw })).toEqual(expected)
  })

  it('cloneEntityImages garde le display et rend des copies indépendantes', () => {
    const source: EntityImage[] = [{ hash: HASH_A, width: 128, height: 128, display: 'avatar' }, { hash: HASH_B }]
    const copy = cloneEntityImages(source)
    expect(copy).toEqual(source)
    expect(copy[0]).not.toBe(source[0])
    copy[0].display = 'banner'
    expect(source[0].display).toBe('avatar')
  })

  it('appendEntityImages garde le display des images ajoutées', () => {
    const { images } = appendEntityImages([{ hash: HASH_A }], [{ hash: HASH_B, display: 'avatar' }])
    expect(images).toEqual([{ hash: HASH_A }, { hash: HASH_B, display: 'avatar' }])
  })
})
