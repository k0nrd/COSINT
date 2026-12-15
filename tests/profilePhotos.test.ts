/**
 * v2.0 — photos de profil, règles PURES partagées (src/shared/profilePhotos.ts) : candidates
 * d'un rapport, forme de la demande du renderer, octets magiques, dimensions d'en-tête
 * (garde « bombe de décompression ») et mise en forme (carré / bannière).
 */
import { describe, expect, it } from 'vitest'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import {
  checkPhotoBytes,
  PHOTO_LIMITS,
  photoCandidates,
  photoDimensions,
  photoSizeAcceptable,
  planPhoto,
  sniffPhotoMime,
  validatePhotoRequest
} from '@shared/profilePhotos'
import {
  avifBytes,
  bmpBytes,
  gifBytes,
  jpegBytes,
  pngBytes,
  svgBytes,
  webpVp8Bytes,
  webpVp8lBytes,
  webpVp8xBytes
} from './photoFixtures'

function finding(field: string, value: string, url: string, verification?: ModuleFinding['verification']): ModuleFinding {
  return {
    site: 'Site 001',
    url,
    field,
    value,
    confidence: 0.7,
    source: 'username_sites@1.1.0',
    fetchedAt: '2026-11-22T10:00:00Z',
    ...(verification ? { verification } : {})
  }
}

function report(findings: ModuleFinding[], extra: ModuleFinding[] = []): LookupReport {
  return {
    target: { kind: 'username', value: 'god' },
    runId: 'r',
    durationS: 1,
    totalFindings: findings.length + extra.length,
    outcomes: [
      { slug: 'username_sites', version: '1.1.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings },
      ...(extra.length > 0
        ? [{ slug: 'addon_maigret', version: '0.5.0', status: 'ok' as const, durationS: 1, error: null, blockedReason: null, findings: extra }]
        : [])
    ]
  }
}

describe('photoCandidates — seules les photos https du rapport du main', () => {
  it('garde profile_image_url en https, nettoie //, ignore http, data:, javascript:, les autres champs', () => {
    const r = report([
      finding('profile_url', 'https://s1.example.org/god', 'https://s1.example.org/god', 'confirmed'),
      finding('profile_image_url', 'https://cdn.example.org/a.png', 'https://s1.example.org/god', 'confirmed'),
      finding('profile_image_url', '//cdn.example.org/b.png', 'https://s2.example.org/god'),
      finding('profile_image_url', 'http://cdn.example.org/c.png', 'https://s3.example.org/god'),
      finding('profile_image_url', 'data:image/png;base64,AAAA', 'https://s4.example.org/god'),
      finding('profile_image_url', 'javascript:alert(1)', 'https://s5.example.org/god'),
      finding('profile_image_url', 'https://u:p@cdn.example.org/d.png', 'https://s6.example.org/god'),
      finding('avatar_url', 'https://cdn.example.org/e.png', 'https://s7.example.org/god'),
      finding('profile_display_name', 'https://cdn.example.org/f.png', 'https://s8.example.org/god')
    ])
    expect(photoCandidates(r).map((c) => c.imageUrl)).toEqual(['https://cdn.example.org/a.png', 'https://cdn.example.org/b.png'])
  })

  it('sans doublon, comptes confirmés d’abord (ordre stable), confirmation lue sur le profil', () => {
    const r = report([
      finding('profile_image_url', 'https://cdn.example.org/1.png', 'https://s1.example.org/god'),
      finding('profile_image_url', 'https://cdn.example.org/2.png', 'https://s2.example.org/god'),
      // Confirmation portée par le résultat profile_url du même profil seulement.
      finding('profile_url', 'https://s2.example.org/god', 'https://s2.example.org/god', 'confirmed'),
      finding('profile_image_url', 'https://cdn.example.org/3.png', 'https://s3.example.org/god', 'unchecked'),
      finding('profile_image_url', 'https://cdn.example.org/1.png', 'https://s4.example.org/god', 'confirmed')
    ])
    const out = photoCandidates(r)
    expect(out.map((c) => [c.imageUrl, c.confirmed])).toEqual([
      ['https://cdn.example.org/1.png', true],
      ['https://cdn.example.org/2.png', true],
      ['https://cdn.example.org/3.png', false]
    ])
    expect(out[1].profileUrl).toBe('https://s2.example.org/god')
  })

  it('au plus 300 candidates (le main en télécharge 80 selon la demande), confirmés d’abord ; rapports malformés → []', () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      finding('profile_image_url', `https://cdn.example.org/${i}.png`, `https://s${i}.example.org/god`, i >= 100 ? 'confirmed' : undefined)
    )
    const out = photoCandidates(report(many))
    // Toutes gardées (P6) : un second plafond à 80 ici choisirait d'autres photos que la fenêtre.
    expect(out).toHaveLength(120)
    expect(out.slice(0, 20).every((c) => c.confirmed)).toBe(true)
    expect(out[0].imageUrl).toBe('https://cdn.example.org/100.png')
    const tooMany = Array.from({ length: 400 }, (_, i) =>
      finding('profile_image_url', `https://cdn.example.org/m${i}.png`, `https://m${i}.example.org/god`)
    )
    expect(photoCandidates(report(tooMany))).toHaveLength(PHOTO_LIMITS.maxCandidates)
    expect(photoCandidates(null)).toEqual([])
    expect(photoCandidates({} as LookupReport)).toEqual([])
    expect(photoCandidates({ outcomes: [{ findings: 'x' }, null] } as unknown as LookupReport)).toEqual([])
  })

  it('les photos de Maigret (autre module du rapport) comptent aussi', () => {
    const r = report([], [finding('profile_image_url', 'https://avatars.example.org/u/1', 'https://gh.example.org/god')])
    expect(photoCandidates(r).map((c) => c.imageUrl)).toEqual(['https://avatars.example.org/u/1'])
  })
})

describe('validatePhotoRequest — demande du renderer (non fiable)', () => {
  it('accepte une forme bornée', () => {
    expect(validatePhotoRequest({ runId: 'abc-1', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({
      runId: 'abc-1',
      imageUrls: ['https://cdn.example.org/a.png']
    })
    expect(validatePhotoRequest({ runId: 'x'.repeat(64), imageUrls: [] })).not.toBeNull()
  })

  it('refuse le reste', () => {
    const url = 'https://cdn.example.org/a.png'
    expect(validatePhotoRequest(null)).toBeNull()
    expect(validatePhotoRequest([])).toBeNull()
    expect(validatePhotoRequest({ runId: '', imageUrls: [] })).toBeNull()
    expect(validatePhotoRequest({ runId: 'x'.repeat(65), imageUrls: [] })).toBeNull()
    expect(validatePhotoRequest({ runId: 'a b', imageUrls: [] })).toBeNull()
    expect(validatePhotoRequest({ runId: 7, imageUrls: [] })).toBeNull()
    expect(validatePhotoRequest({ runId: 'r', imageUrls: 'x' })).toBeNull()
    expect(validatePhotoRequest({ runId: 'r', imageUrls: Array.from({ length: 81 }, () => url) })).toBeNull()
    expect(validatePhotoRequest({ runId: 'r', imageUrls: [url, 3] })).toBeNull()
    expect(validatePhotoRequest({ runId: 'r', imageUrls: [''] })).toBeNull()
    expect(validatePhotoRequest({ runId: 'r', imageUrls: [`https://cdn.example.org/${'a'.repeat(480)}`] })).toBeNull()
  })
})

describe('octets magiques et dimensions d’en-tête', () => {
  it('reconnaît PNG, JPEG, WebP (3 variantes), GIF et AVIF ; refuse BMP, SVG, HTML, vide', () => {
    expect(sniffPhotoMime(pngBytes(100, 100))).toBe('image/png')
    expect(sniffPhotoMime(jpegBytes(100, 100))).toBe('image/jpeg')
    expect(sniffPhotoMime(webpVp8Bytes(100, 100))).toBe('image/webp')
    expect(sniffPhotoMime(webpVp8lBytes(100, 100))).toBe('image/webp')
    expect(sniffPhotoMime(webpVp8xBytes(100, 100))).toBe('image/webp')
    expect(sniffPhotoMime(gifBytes(100, 100))).toBe('image/gif')
    expect(sniffPhotoMime(avifBytes([[100, 100]]))).toBe('image/avif')
    expect(sniffPhotoMime(avifBytes([[100, 100]], 'avis'))).toBe('image/avif')
    expect(sniffPhotoMime(avifBytes([[100, 100]], 'heic'))).toBeNull()
    expect(sniffPhotoMime(bmpBytes())).toBeNull()
    expect(sniffPhotoMime(svgBytes())).toBeNull()
    expect(sniffPhotoMime(new TextEncoder().encode('<!doctype html><html></html>'))).toBeNull()
    expect(sniffPhotoMime(new Uint8Array(0))).toBeNull()
  })

  it('lit les dimensions de chaque format', () => {
    expect(photoDimensions(pngBytes(400, 300), 'image/png')).toEqual({ width: 400, height: 300 })
    expect(photoDimensions(jpegBytes(640, 480), 'image/jpeg')).toEqual({ width: 640, height: 480 })
    expect(photoDimensions(webpVp8Bytes(320, 200), 'image/webp')).toEqual({ width: 320, height: 200 })
    expect(photoDimensions(webpVp8lBytes(320, 200), 'image/webp')).toEqual({ width: 320, height: 200 })
    expect(photoDimensions(webpVp8xBytes(5000, 200), 'image/webp')).toEqual({ width: 5000, height: 200 })
    expect(photoDimensions(gifBytes(120, 90), 'image/gif')).toEqual({ width: 120, height: 90 })
    expect(photoDimensions(avifBytes([[512, 512], [64, 64]]), 'image/avif')).toEqual({ width: 512, height: 512 })
  })

  it('GIF : un premier cadre plus grand que l’écran logique compte (Chromium agrandit)', () => {
    expect(photoDimensions(gifBytes(100, 100, { left: 0, top: 0, width: 30000, height: 30000 }), 'image/gif')).toEqual({
      width: 30000,
      height: 30000
    })
  })

  it('« bombe de décompression » et icônes refusées ; en-têtes tronqués → null', () => {
    expect(checkPhotoBytes(pngBytes(400, 400))).toBe('image/png')
    expect(checkPhotoBytes(pngBytes(30000, 30000))).toBeNull()
    expect(checkPhotoBytes(pngBytes(4096, 4096))).toBe('image/png')
    expect(checkPhotoBytes(pngBytes(4097, 100))).toBeNull()
    expect(checkPhotoBytes(jpegBytes(65000, 65000))).toBeNull()
    expect(checkPhotoBytes(gifBytes(100, 100, { left: 0, top: 0, width: 30000, height: 30000 }))).toBeNull()
    expect(checkPhotoBytes(webpVp8xBytes(16000, 16000))).toBeNull()
    expect(checkPhotoBytes(avifBytes([[400, 400], [20000, 20000]]))).toBeNull()
    expect(checkPhotoBytes(pngBytes(32, 32))).toBeNull()
    expect(checkPhotoBytes(pngBytes(400, 400).slice(0, 20))).toBeNull()
    expect(checkPhotoBytes(jpegBytes(400, 400).slice(0, 12))).toBeNull()
    expect(checkPhotoBytes(avifBytes([]))).toBeNull()
    expect(checkPhotoBytes(pngBytes(400, 400, PHOTO_LIMITS.maxBytes + 1))).toBeNull()
    expect(checkPhotoBytes('PNG')).toBeNull()
    expect(photoSizeAcceptable(null)).toBe(false)
  })
})

describe('planPhoto — carré de 128 px ou bannière 600 × 200 au plus', () => {
  it('400×400 → photo de profil 128', () => {
    expect(planPhoto(400, 400)).toEqual({ shape: 'avatar', crop: { x: 0, y: 0, width: 400, height: 400 }, width: 128, height: 128 })
  })
  it('1500×500 → bannière 600×200 sans recadrage', () => {
    expect(planPhoto(1500, 500)).toEqual({ shape: 'banner', crop: { x: 0, y: 0, width: 1500, height: 500 }, width: 600, height: 200 })
  })
  it('1000×500 → bannière 600×200 recadrée au centre en hauteur (« cover »)', () => {
    expect(planPhoto(1000, 500)).toEqual({ shape: 'banner', crop: { x: 0, y: 83, width: 1000, height: 333 }, width: 600, height: 200 })
  })
  it('bannière étroite jamais agrandie', () => {
    expect(planPhoto(400, 200)).toEqual({ shape: 'banner', crop: { x: 0, y: 0, width: 400, height: 200 }, width: 400, height: 200 })
  })
  it('30×30 → null ; 300×1000 → carré central ; 64×64 → jamais agrandi', () => {
    expect(planPhoto(30, 30)).toBeNull()
    expect(planPhoto(300, 1000)).toEqual({ shape: 'avatar', crop: { x: 0, y: 350, width: 300, height: 300 }, width: 128, height: 128 })
    expect(planPhoto(64, 64)?.width).toBe(64)
    expect(planPhoto(Number.NaN, 100)).toBeNull()
  })
  it('rapport 1,6 exactement → photo de profil', () => {
    expect(planPhoto(160, 100)?.shape).toBe('avatar')
    expect(planPhoto(161, 100)?.shape).toBe('banner')
  })
})
