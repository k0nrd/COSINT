/**
 * v2.0 — octets d'images INVENTÉS pour les tests des photos de profil : seulement les
 * en-têtes que lisent les gardes (octets magiques, dimensions). Aucun fichier réel.
 */

const u32be = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u16le = (n: number): number[] => [n & 255, (n >>> 8) & 255]
const u24le = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255]
const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))

/** Remplit jusqu'à `size` octets (corps factice). */
function padded(head: number[], size = 0): Uint8Array {
  const out = new Uint8Array(Math.max(head.length, size))
  out.set(head)
  return out
}

export function pngBytes(width: number, height: number, size = 0): Uint8Array {
  return padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), ...text('IHDR'), ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0], size)
}

export function jpegBytes(width: number, height: number, size = 0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...text('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  return padded([0xff, 0xd8, ...app0, ...sof0, 0xff, 0xda, 0x00, 0x08], size)
}

export function gifBytes(width: number, height: number, frame?: { left: number; top: number; width: number; height: number }): Uint8Array {
  const f = frame ?? { left: 0, top: 0, width, height }
  return padded([
    ...text('GIF89a'),
    ...u16le(width),
    ...u16le(height),
    0x00,
    0,
    0,
    // extension de contrôle graphique
    0x21,
    0xf9,
    4,
    0,
    0,
    0,
    0,
    0,
    0x2c,
    ...u16le(f.left),
    ...u16le(f.top),
    ...u16le(f.width),
    ...u16le(f.height),
    0,
    2,
    0,
    0x3b
  ])
}

export function webpVp8Bytes(width: number, height: number): Uint8Array {
  return padded([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...text('VP8 '), 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height), 0, 0])
}

export function webpVp8lBytes(width: number, height: number): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
  return padded([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...text('VP8L'), 0, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255, 0, 0, 0, 0, 0])
}

export function webpVp8xBytes(width: number, height: number): Uint8Array {
  return padded([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...text('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1), 0, 0])
}

function box(type: string, body: number[]): number[] {
  return [...u32be(8 + body.length), ...text(type), ...body]
}

export function avifBytes(sizes: Array<[number, number]>, brand = 'avif'): Uint8Array {
  const ftyp = box('ftyp', [...text(brand), 0, 0, 0, 0, ...text('mif1'), ...text('miaf')])
  const ispes = sizes.flatMap(([w, h]) => box('ispe', [0, 0, 0, 0, ...u32be(w), ...u32be(h)]))
  const meta = box('meta', [0, 0, 0, 0, ...box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0, ...text('pict'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...box('iprp', box('ipco', ispes))])
  return padded([...ftyp, ...meta])
}

export function bmpBytes(): Uint8Array {
  return padded([0x42, 0x4d, ...new Array<number>(60).fill(0)])
}

export function svgBytes(): Uint8Array {
  return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"></svg>')
}
