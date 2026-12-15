/**
 * v2.0 — gardes du téléchargement des photos de profil (src/main/profilePhotosCore.ts) :
 * adresses interdites (IPv4, IPv6, IPv4 encapsulée), adresses de photo, résolution DNS
 * gardée, type de contenu, transport Node (en-têtes, agent, adresse connectée) et file à
 * places limitées. Aucun réseau : résolveur et `https.request` factices.
 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  checkPhotoUrl,
  createSemaphore,
  guardedLookup,
  isForbiddenAddress,
  isPhotoContentType,
  nodeHttpsTransport,
  photoRequestHeaders,
  type ResolveAll
} from '../src/main/profilePhotosCore'

describe('isForbiddenAddress — portage de _ip_forbidden', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '255.255.255.255',
    '240.0.0.1',
    '224.0.0.1',
    '239.255.255.250',
    '192.0.0.8',
    '192.0.2.1',
    '192.88.99.1',
    '198.18.0.1',
    '198.19.255.255',
    '198.51.100.7',
    '203.0.113.9',
    '::',
    '::1',
    '[::1]',
    'fe80::1',
    'fe80::1%eth0',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '100::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1',
    '64:ff9b::127.0.0.1',
    '64:ff9b:1::1',
    '::127.0.0.1',
    '::7f00:1',
    '2002:0a00:0001::1',
    '2002:5db8:d822::1',
    '2001:db8::1',
    '2001::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '3fff::1',
    'garbage',
    '',
    '1.2.3',
    '1.2.3.4.5',
    '010.0.0.1',
    '256.1.1.1',
    '1:2:3:4:5:6:7:8:9'
  ])('interdite : %s', (ip) => {
    expect(isForbiddenAddress(ip)).toBe(true)
  })

  it.each(['93.184.216.34', '1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4007:80e::200e', '::ffff:93.184.216.34', '64:ff9b::5db8:d822'])(
    'publique : %s',
    (ip) => {
      expect(isForbiddenAddress(ip)).toBe(false)
    }
  )

  it('une valeur qui n’est pas une chaîne est interdite', () => {
    expect(isForbiddenAddress(undefined)).toBe(true)
    expect(isForbiddenAddress(2130706433)).toBe(true)
  })
})

describe('checkPhotoUrl — https, port par défaut, aucun identifiant, hôte public', () => {
  it('accepte une adresse https ordinaire (port 443 explicite compris)', () => {
    expect(checkPhotoUrl('https://cdn.example.org/a.jpg')?.href).toBe('https://cdn.example.org/a.jpg')
    expect(checkPhotoUrl('https://cdn.example.org:443/a.jpg')?.href).toBe('https://cdn.example.org/a.jpg')
    expect(checkPhotoUrl('https://93.184.216.34/a.jpg')).not.toBeNull()
  })

  it.each([
    'http://cdn.example.org/a.jpg',
    'cdn.example.org/a.jpg',
    '//cdn.example.org/a.jpg',
    'https://u:p@cdn.example.org/a.jpg',
    'https://u@cdn.example.org/a.jpg',
    'https://cdn.example.org:8443/a.jpg',
    'https://cdn.example.org:80/a.jpg',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[fe80::1]/',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/a.png',
    'https://api.localhost/a.png',
    'https://intranet/a.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    'ftp://cdn.example.org/a.png',
    `https://cdn.example.org/${'a'.repeat(480)}`,
    'https://cdn.example.org/a\u0000.png',
    // Étiquette vide : jamais confiée au résolveur du système.
    'https://127.0.0.1../a.png',
    'https://.example.org/a.png',
    'https://cdn..example.org/a.png'
  ])('refuse %s', (raw) => {
    expect(checkPhotoUrl(raw)).toBeNull()
  })

  it('refuse ce qui n’est pas une chaîne', () => {
    expect(checkPhotoUrl(null)).toBeNull()
    expect(checkPhotoUrl(new URL('https://cdn.example.org/a.png'))).toBeNull()
  })
})

type LookupResult = { error: NodeJS.ErrnoException | null; address?: unknown; family?: number }

function runLookup(resolver: ResolveAll, options: Record<string, unknown>): Promise<LookupResult> {
  const lookup = guardedLookup(resolver)
  return new Promise((resolve) => {
    lookup('cdn.example.org', options as never, ((error: NodeJS.ErrnoException | null, address?: unknown, family?: number) =>
      resolve({ error, address, family })) as never)
  })
}

describe('guardedLookup — la socket ne part que vers une adresse contrôlée', () => {
  it('[publique, privée] → échec EPHOTOFORBIDDEN (aucune adresse rendue)', async () => {
    const out = await runLookup(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.7', family: 4 }
    ], { all: true })
    expect(out.error?.code).toBe('EPHOTOFORBIDDEN')
    expect(out.address).toBeUndefined()
  })

  it('IPv6 mappée privée, NAT64 vers une IPv4 privée : refusées', async () => {
    expect((await runLookup(async () => [{ address: '::ffff:192.168.0.1', family: 6 }], { all: true })).error?.code).toBe('EPHOTOFORBIDDEN')
    expect((await runLookup(async () => [{ address: '64:ff9b::a00:1', family: 6 }], {})).error?.code).toBe('EPHOTOFORBIDDEN')
  })

  it('toutes publiques : `all` → la liste, sinon la première ; la famille demandée est respectée', async () => {
    const answers = async (): Promise<Array<{ address: string; family: number }>> => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 }
    ]
    const all = await runLookup(answers, { all: true })
    expect(all.error).toBeNull()
    expect(all.address).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 }
    ])
    const one = await runLookup(answers, {})
    expect([one.address, one.family]).toEqual(['93.184.216.34', 4])
    const v6 = await runLookup(answers, { family: 6 })
    expect([v6.address, v6.family]).toEqual(['2606:4700:4700::1111', 6])
  })

  it('aucune réponse ou erreur DNS → échec', async () => {
    expect((await runLookup(async () => [], { all: true })).error?.code).toBe('ENOTFOUND')
    expect((await runLookup(async () => Promise.reject(new Error('dns down')), { all: true })).error?.message).toBe('dns down')
  })
})

describe('isPhotoContentType', () => {
  it('image/* sauf SVG', () => {
    expect(isPhotoContentType('image/jpeg')).toBe(true)
    expect(isPhotoContentType('IMAGE/PNG; charset=binary')).toBe(true)
    expect(isPhotoContentType(['image/webp'])).toBe(true)
    expect(isPhotoContentType('image/svg+xml')).toBe(false)
    expect(isPhotoContentType('text/html')).toBe(false)
    expect(isPhotoContentType('application/octet-stream')).toBe(false)
    expect(isPhotoContentType(undefined)).toBe(false)
  })
})

/** Faux `https.request` : enregistre les options, simule socket et réponse. */
function fakeRequestImpl(
  remoteAddress: string,
  status = 200,
  onSocketCreated?: (socket: EventEmitter) => void
): {
  impl: typeof import('node:https').request
  seen: { url?: URL; options?: Record<string, unknown>; destroyed: unknown[]; ended: boolean; handshakeAfter: number[] }
} {
  const seen = {
    url: undefined as URL | undefined,
    options: undefined as Record<string, unknown> | undefined,
    destroyed: [] as unknown[],
    ended: false,
    handshakeAfter: [] as number[]
  }
  const impl = ((url: URL, options: Record<string, unknown>, callback: (res: unknown) => void) => {
    seen.url = url
    seen.options = options
    const request = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: unknown) => void }
    const socket = new EventEmitter() as EventEmitter & { remoteAddress?: string }
    onSocketCreated?.(socket)
    request.destroy = (error?: unknown) => {
      seen.destroyed.push(error ?? null)
      if (error) queueMicrotask(() => request.emit('error', error))
    }
    request.end = () => {
      seen.ended = true
      queueMicrotask(() => {
        request.emit('socket', socket)
        socket.remoteAddress = remoteAddress
        socket.emit('connect')
        if (seen.destroyed.length > 0) return
        const res = Object.assign(new PassThrough(), { statusCode: status, headers: { 'content-type': 'image/png' }, socket })
        callback(res)
        res.end(Buffer.from([1, 2, 3]))
      })
    }
    return request
  }) as unknown as typeof import('node:https').request
  return { impl, seen }
}

describe('nodeHttpsTransport — https.request de Node, sans cookie ni keep-alive', () => {
  it('passe la résolution gardée, un agent sans keep-alive et les seuls en-têtes prévus', async () => {
    const { impl, seen } = fakeRequestImpl('93.184.216.34')
    const lookup = guardedLookup(async () => [{ address: '93.184.216.34', family: 4 }])
    const headers = photoRequestHeaders('COSINT/9.9.9 (profile photos; +https://github.com/k0nrd/COSINT)')
    const res = await nodeHttpsTransport(impl)({
      url: new URL('https://cdn.example.org/a.png'),
      headers,
      lookup,
      signal: new AbortController().signal
    })
    expect(seen.ended).toBe(true)
    expect(seen.options?.lookup).toBe(lookup)
    expect(seen.options?.method).toBe('GET')
    expect((seen.options?.agent as { keepAlive?: boolean }).keepAlive).toBe(false)
    const sent = Object.keys(seen.options?.headers as Record<string, string>).map((k) => k.toLowerCase())
    expect(sent.sort()).toEqual(['accept', 'accept-encoding', 'user-agent'])
    expect((seen.options?.headers as Record<string, string>)['Accept-Encoding']).toBe('identity')
    expect(res.status).toBe(200)
    expect(res.remoteAddress).toBe('93.184.216.34')
    const chunks: number[] = []
    for await (const chunk of res.body) chunks.push(...chunk)
    expect(chunks).toEqual([1, 2, 3])
  })

  it('socket connectée à une adresse interdite : requête détruite, aucune réponse', async () => {
    const { impl, seen } = fakeRequestImpl('10.0.0.9')
    const pending = nodeHttpsTransport(impl)({
      url: new URL('https://cdn.example.org/a.png'),
      headers: photoRequestHeaders('ua'),
      lookup: guardedLookup(async () => [{ address: '93.184.216.34', family: 4 }]),
      signal: new AbortController().signal
    })
    await expect(pending).rejects.toMatchObject({ code: 'EPHOTOFORBIDDEN' })
    expect(seen.destroyed).toHaveLength(1)
  })

  it('adresse interdite coupée AVANT le départ de la poignée de main TLS (écouteur « connect » posé avant)', async () => {
    const { impl, seen } = fakeRequestImpl('10.0.0.9', 200, (socket) => {
      // Comme tls.connect : le départ du ClientHello attend déjà « connect ».
      socket.once('connect', () => seen.handshakeAfter.push(seen.destroyed.length))
    })
    const pending = nodeHttpsTransport(impl)({
      url: new URL('https://cdn.example.org/a.png'),
      headers: photoRequestHeaders('ua'),
      lookup: guardedLookup(async () => [{ address: '93.184.216.34', family: 4 }]),
      signal: new AbortController().signal
    })
    await expect(pending).rejects.toMatchObject({ code: 'EPHOTOFORBIDDEN' })
    // Quand la poignée de main TLS aurait démarré, la requête était déjà détruite.
    expect(seen.handshakeAfter).toEqual([1])
  })
})

describe('createSemaphore', () => {
  it('au plus N tâches à la fois ; une tâche dont le signal est interrompu ne démarre pas', async () => {
    const run = createSemaphore(2)
    let active = 0
    let peak = 0
    const signal = new AbortController().signal
    const task = async (): Promise<number> => {
      active++
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active--
      return 1
    }
    const results = await Promise.all(Array.from({ length: 7 }, () => run(signal, task)))
    expect(results).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(peak).toBe(2)
    const stopped = new AbortController()
    stopped.abort()
    let started = false
    expect(await run(stopped.signal, async () => (started = true))).toBeNull()
    expect(started).toBe(false)
  })
})
