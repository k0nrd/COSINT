/**
 * v2.0 — photos de profil côté processus principal (src/main/profilePhotos.ts +
 * profilePhotosCore.downloadPhoto) : registre à usage unique et par fenêtre, « 100 % local »,
 * redirections, contenu, taille, délai, simultanéité, plafond par recherche, en-têtes,
 * interruption. electron est remplacé ; transport et résolveur DNS FACTICES : aucune requête.
 */
import { isIP } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LookupReport, ModuleFinding } from '../src/shared/cosintModules'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => unknown>()
}))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '9.9.9' },
  ipcMain: {
    handle: (channel: string, fn: (event: { sender: unknown }, payload?: unknown) => unknown) => {
      h.handlers.set(channel, fn)
    }
  }
}))

import {
  createProfilePhotoService,
  photoLogHost,
  photoUserAgent,
  setupProfilePhotos,
  type ProfilePhotoService
} from '../src/main/profilePhotos'
import type { PhotoTransport, PhotoTransportRequest, ResolveAll } from '../src/main/profilePhotosCore'
import { PHOTO_LIMITS, type PhotoFetchResult } from '../src/shared/profilePhotos'
import { gifBytes, jpegBytes, pngBytes, svgBytes } from './photoFixtures'

// ——— Rapport et transport factices ———

function report(imageUrls: string[], runId = 'run-1'): LookupReport {
  const findings: ModuleFinding[] = imageUrls.map((value, i) => ({
    site: `Site ${i}`,
    url: `https://s${i}.example.org/god`,
    field: 'profile_image_url',
    value,
    confidence: 0.7,
    source: 'username_sites@1.1.0',
    fetchedAt: '2026-11-22T10:00:00Z'
  }))
  return {
    target: { kind: 'username', value: 'god' },
    runId,
    durationS: 1,
    totalFindings: findings.length,
    outcomes: [{ slug: 'username_sites', version: '1.1.0', status: 'ok', durationS: 1, error: null, blockedReason: null, findings }]
  }
}

interface Answer {
  status?: number
  headers?: Record<string, string>
  body?: Uint8Array | Uint8Array[]
  /** Adresse connectée rapportée (défaut : celle donnée par la résolution). */
  remote?: string
  /** Ne répond jamais (seul le signal l'interrompt). */
  hang?: boolean
  /** Délai avant la réponse (ms, minuteries réelles ou factices). */
  delay?: number
}

const PUBLIC = '93.184.216.34'

/** Résolution factice : *.internal.example → privée ; rebind.example.org → publique + privée. */
const resolveAll: ResolveAll = async (host) => {
  if (host.endsWith('.internal.example')) return [{ address: '10.0.0.5', family: 4 }]
  if (host === 'rebind.example.org') return [{ address: PUBLIC, family: 4 }, { address: '127.0.0.1', family: 4 }]
  if (host === 'v6.example.org') return [{ address: '::ffff:192.168.1.10', family: 6 }]
  return [{ address: PUBLIC, family: 4 }]
}

function makeTransport(route: (url: URL) => Answer): {
  transport: PhotoTransport
  calls: PhotoTransportRequest[]
  peak: () => number
} {
  const calls: PhotoTransportRequest[] = []
  let active = 0
  let peak = 0
  const transport: PhotoTransport = (req) =>
    new Promise((resolve, reject) => {
      calls.push(req)
      active++
      peak = Math.max(peak, active)
      let open = true
      const close = (): void => {
        if (open) {
          open = false
          active--
        }
      }
      req.signal.addEventListener(
        'abort',
        () => {
          close()
          reject(new Error('aborted'))
        },
        { once: true }
      )
      const answer = route(req.url)
      const respond = (address: string): void => {
        if (answer.hang) return
        const send = (): void => {
          if (req.signal.aborted) return
          const chunks = answer.body === undefined ? [pngBytes(400, 400)] : Array.isArray(answer.body) ? answer.body : [answer.body]
          resolve({
            status: answer.status ?? 200,
            headers: { 'content-type': 'image/png', ...(answer.headers ?? {}) },
            remoteAddress: answer.remote ?? address,
            body: (async function* () {
              for (const chunk of chunks) yield chunk
            })(),
            destroy: close
          })
        }
        if (answer.delay) setTimeout(send, answer.delay)
        else send()
      }
      // Comme net.connect : une IP littérale ne passe pas par la résolution.
      const host = req.url.hostname.replace(/^\[|\]$/g, '')
      if (isIP(host) !== 0) return respond(host)
      req.lookup(host, { all: true }, ((error: Error | null, addresses: Array<{ address: string }>) => {
        if (error) {
          close()
          reject(error)
        } else respond(addresses[0].address)
      }) as never)
    })
  return { transport, calls, peak: () => peak }
}

const state = { network: true, quitting: false }
const sender = (id: number): { id: number } => ({ id })

function service(transport: PhotoTransport): ProfilePhotoService {
  return createProfilePhotoService({
    isNetworkAllowed: () => state.network,
    isQuitting: () => state.quitting,
    transport,
    resolveAll,
    userAgent: () => photoUserAgent('9.9.9'),
    warn: () => undefined
  })
}

const urls = (n: number, prefix = 'https://cdn.example.org/p'): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}.png`)

async function fetchOne(answer: Answer | ((url: URL) => Answer), url = 'https://cdn.example.org/a.png'): Promise<{
  result: PhotoFetchResult
  calls: PhotoTransportRequest[]
}> {
  const { transport, calls } = makeTransport(typeof answer === 'function' ? answer : () => answer)
  const s = service(transport)
  s.remember('run-1', 1, report([url]))
  const result = await s.fetch(sender(1), { runId: 'run-1', imageUrls: [url] })
  return { result, calls }
}

const photoCount = (result: PhotoFetchResult): number => (result.ok ? result.photos.length : -1)

beforeEach(() => {
  state.network = true
  state.quitting = false
})

afterEach(() => {
  vi.useRealTimers()
})

// ——— Registre et autorisations ———

describe('modules:fetch-photos — registre et autorisations', () => {
  it('« 100 % local » ou fermeture → network-off, et le transport n’est JAMAIS appelé', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const s = service(transport)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    state.network = false
    expect(await s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({ ok: false, error: 'network-off' })
    state.network = true
    state.quitting = true
    expect(await s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({ ok: false, error: 'network-off' })
    expect(calls).toHaveLength(0)
  })

  it('demande invalide → invalid-request (rien de lancé)', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const s = service(transport)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    expect(await s.fetch(sender(1), null)).toEqual({ ok: false, error: 'invalid-request' })
    expect(await s.fetch(sender(1), { runId: 'run-1', imageUrls: urls(81) })).toEqual({ ok: false, error: 'invalid-request' })
    expect(calls).toHaveLength(0)
  })

  it('recherche inconnue, autre fenêtre, second appel (usage unique) → unknown-run', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const s = service(transport)
    const url = 'https://cdn.example.org/a.png'
    s.remember('run-1', 1, report([url]))
    expect(await s.fetch(sender(1), { runId: 'nope', imageUrls: [url] })).toEqual({ ok: false, error: 'unknown-run' })
    // Une autre fenêtre ne consomme pas l'entrée de la fenêtre qui a lancé la recherche.
    expect(await s.fetch(sender(2), { runId: 'run-1', imageUrls: [url] })).toEqual({ ok: false, error: 'unknown-run' })
    expect(calls).toHaveLength(0)
    expect(photoCount(await s.fetch(sender(1), { runId: 'run-1', imageUrls: [url] }))).toBe(1)
    expect(await s.fetch(sender(1), { runId: 'run-1', imageUrls: [url] })).toEqual({ ok: false, error: 'unknown-run' })
    expect(calls).toHaveLength(1)
  })

  it('seules les adresses du rapport du main sont téléchargées (une adresse forgée par le renderer est ignorée)', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const s = service(transport)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    const result = await s.fetch(sender(1), {
      runId: 'run-1',
      imageUrls: ['https://evil.example.org/x.png', 'https://cdn.example.org/a.png', 'https://cdn.example.org/a.png']
    })
    expect(calls.map((c) => c.url.href)).toEqual(['https://cdn.example.org/a.png'])
    expect(result.ok && result.photos.map((p) => p.imageUrl)).toEqual(['https://cdn.example.org/a.png'])
  })

  it('rapport sans photo, owner invalide : rien n’est noté ; entrée expirée au bout de 10 min ; 16 entrées au plus', async () => {
    let now = 1_000_000
    const { transport } = makeTransport(() => ({}))
    const s = createProfilePhotoService({
      isNetworkAllowed: () => true,
      isQuitting: () => false,
      transport,
      resolveAll,
      userAgent: () => 'ua',
      now: () => now,
      warn: () => undefined
    })
    s.remember('empty', 1, report([]))
    s.remember('bad-owner', Number.NaN, report(['https://cdn.example.org/a.png']))
    expect(s.pending()).toBe(0)
    s.remember('old', 1, report(['https://cdn.example.org/a.png']))
    now += PHOTO_LIMITS.registryTtlMs + 1
    expect(await s.fetch(sender(1), { runId: 'old', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({ ok: false, error: 'unknown-run' })
    for (let i = 0; i < 20; i++) s.remember(`r${i}`, 1, report(['https://cdn.example.org/a.png']))
    expect(s.pending()).toBe(PHOTO_LIMITS.registryMax)
    expect(await s.fetch(sender(1), { runId: 'r0', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({ ok: false, error: 'unknown-run' })
    expect(photoCount(await s.fetch(sender(1), { runId: 'r19', imageUrls: ['https://cdn.example.org/a.png'] }))).toBe(1)
  })
})

// ——— Gardes du téléchargement ———

describe('téléchargement — gardes', () => {
  it('une photo PNG publique est rendue en OCTETS (jamais une adresse à charger)', async () => {
    const { result } = await fetchOne({})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.photos).toHaveLength(1)
    expect(result.photos[0].mime).toBe('image/png')
    expect(result.photos[0].bytes).toBeInstanceOf(Uint8Array)
    expect(Object.keys(result.photos[0]).sort()).toEqual(['bytes', 'imageUrl', 'mime'])
  })

  it('en-têtes : User-Agent honnête, aucun cookie, ni Referer, ni Authorization, pas de compression', async () => {
    const { calls } = await fetchOne({})
    const headers = Object.fromEntries(Object.entries(calls[0].headers).map(([k, v]) => [k.toLowerCase(), v]))
    expect(headers['user-agent']).toBe('COSINT/9.9.9 (profile photos; +https://github.com/k0nrd/COSINT)')
    expect(headers['accept-encoding']).toBe('identity')
    expect(headers.cookie).toBeUndefined()
    expect(headers.referer).toBeUndefined()
    expect(headers.authorization).toBeUndefined()
    expect(Object.keys(headers).sort()).toEqual(['accept', 'accept-encoding', 'user-agent'])
  })

  it('journal d’un échec : domaine seul, jamais le pseudonyme mis en sous-domaine', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { transport } = makeTransport(() => ({ status: 404 }))
      const s = createProfilePhotoService({
        isNetworkAllowed: () => true,
        isQuitting: () => false,
        transport,
        resolveAll,
        userAgent: () => photoUserAgent('9.9.9')
      })
      const url = 'https://alex-martin.blog.example.org/avatar.png'
      s.remember('run-1', 1, report([url]))
      expect(photoCount(await s.fetch(sender(1), { runId: 'run-1', imageUrls: [url] }))).toBe(0)
      const lines = warn.mock.calls.map((call) => call.join(' '))
      expect(lines).toEqual(['[photos] example.org : status-404'])
    } finally {
      warn.mockRestore()
    }
    expect(photoLogHost('alex.example.org.')).toBe('example.org')
    expect(photoLogHost('[2606:4700::1111]')).toBe('2606:4700::1111')
    expect(photoLogHost('93.184.216.34')).toBe('93.184.216.34')
  })

  it('Set-Cookie reçu : ignoré, jamais renvoyé à la redirection suivante', async () => {
    const { result, calls } = await fetchOne((url) =>
      url.pathname === '/a.png'
        ? { status: 302, headers: { location: '/b.png', 'set-cookie': 'track=1' } }
        : {}
    )
    expect(photoCount(result)).toBe(1)
    expect(calls).toHaveLength(2)
    expect(Object.keys(calls[1].headers).map((k) => k.toLowerCase())).not.toContain('cookie')
  })

  it('redirection vers http, vers une IP privée, vers un port non standard, avec identifiants → pas de photo', async () => {
    for (const location of [
      'http://cdn.example.org/b.png',
      'https://127.0.0.1/b.png',
      'https://[::1]/b.png',
      'https://169.254.169.254/latest/',
      'https://cdn.example.org:8443/b.png',
      'https://u:p@cdn.example.org/b.png',
      'https://localhost/b.png',
      'javascript:alert(1)'
    ]) {
      const { result, calls } = await fetchOne((url) => (url.pathname === '/a.png' ? { status: 301, headers: { location } } : {}))
      expect(photoCount(result), location).toBe(0)
      expect(calls, location).toHaveLength(1)
    }
  })

  it('redirection vers un nom qui se résout en adresse privée → refusée par la résolution gardée', async () => {
    const { result, calls } = await fetchOne((url) =>
      url.hostname === 'cdn.example.org' ? { status: 307, headers: { location: 'https://admin.internal.example/b.png' } } : {}
    )
    expect(photoCount(result)).toBe(0)
    expect(calls).toHaveLength(2) // la seconde requête échoue AVANT toute connexion (lookup)
  })

  it('DNS : [publique, privée] (rebinding) ou IPv6 mappée privée → pas de photo', async () => {
    expect(photoCount((await fetchOne({}, 'https://rebind.example.org/a.png')).result)).toBe(0)
    expect(photoCount((await fetchOne({}, 'https://v6.example.org/a.png')).result)).toBe(0)
    expect(photoCount((await fetchOne({}, 'https://cdn.internal.example/a.png')).result)).toBe(0)
  })

  it('adresse réellement connectée interdite (rapportée par la socket) → pas de photo', async () => {
    expect(photoCount((await fetchOne({ remote: '192.168.0.10' })).result)).toBe(0)
    expect(photoCount((await fetchOne({ remote: '::1' })).result)).toBe(0)
    expect(photoCount((await fetchOne({ remote: PUBLIC })).result)).toBe(1)
  })

  it('3 redirections suivies, la 4e refusée', async () => {
    const hops = (count: number) => (url: URL): Answer => {
      const n = Number(url.pathname.replace(/\D/g, '') || '0')
      return n < count ? { status: 302, headers: { location: `/r${n + 1}.png` } } : {}
    }
    const three = await fetchOne(hops(3), 'https://cdn.example.org/r0.png')
    expect(photoCount(three.result)).toBe(1)
    expect(three.calls).toHaveLength(4)
    const four = await fetchOne(hops(4), 'https://cdn.example.org/r0.png')
    expect(photoCount(four.result)).toBe(0)
    expect(four.calls).toHaveLength(4)
  })

  it('statut ≠ 200, redirection sans Location → pas de photo', async () => {
    expect(photoCount((await fetchOne({ status: 404 })).result)).toBe(0)
    expect(photoCount((await fetchOne({ status: 302 })).result)).toBe(0)
  })

  it('text/html ou image/svg+xml → pas de photo, même avec des octets PNG', async () => {
    expect(photoCount((await fetchOne({ headers: { 'content-type': 'text/html' } })).result)).toBe(0)
    expect(photoCount((await fetchOne({ headers: { 'content-type': 'image/svg+xml' }, body: svgBytes() })).result)).toBe(0)
  })

  it('octets GIF annoncés image/png : rendus comme GIF (le type vient des octets) ; HTML annoncé image/png → refusé', async () => {
    const gif = await fetchOne({ headers: { 'content-type': 'image/png' }, body: gifBytes(200, 200) })
    expect(gif.result.ok && gif.result.photos[0].mime).toBe('image/gif')
    const html = await fetchOne({ headers: { 'content-type': 'image/png' }, body: new TextEncoder().encode('<html>'.padEnd(200, ' ')) })
    expect(photoCount(html.result)).toBe(0)
  })

  it('corps de 600 Ko (en plusieurs morceaux) → lecture arrêtée, pas de photo ; Content-Length > 512 Ko → refus d’emblée', async () => {
    const chunk = new Uint8Array(100 * 1024)
    const big = [pngBytes(400, 400, 100 * 1024), chunk, chunk, chunk, chunk, chunk]
    expect(photoCount((await fetchOne({ body: big })).result)).toBe(0)
    expect(photoCount((await fetchOne({ headers: { 'content-length': String(600 * 1024) } })).result)).toBe(0)
    expect(photoCount((await fetchOne({ body: pngBytes(400, 400, PHOTO_LIMITS.maxBytes) })).result)).toBe(1)
  })

  it('corps sans fin : la lecture s’arrête dès que 512 Kio sont dépassés (pas d’attente du délai)', async () => {
    let pulled = 0
    const endless: PhotoTransport = async (req) => ({
      status: 200,
      headers: { 'content-type': 'image/png' },
      remoteAddress: PUBLIC,
      body: (async function* () {
        yield pngBytes(400, 400, 100 * 1024)
        for (let i = 0; i < 200 && !req.signal.aborted; i++) {
          pulled++
          yield new Uint8Array(100 * 1024)
        }
      })(),
      destroy: () => undefined
    })
    const s = service(endless)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    const started = Date.now()
    expect(photoCount(await s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] }))).toBe(0)
    expect(pulled).toBeLessThanOrEqual(6)
    expect(Date.now() - started).toBeLessThan(PHOTO_LIMITS.timeoutMs)
  })

  it('image géante annoncée (bombe de décompression) → refusée sans être transmise', async () => {
    expect(photoCount((await fetchOne({ body: jpegBytes(30000, 30000) })).result)).toBe(0)
  })

  it('serveur muet : abandon au bout de 5 s (minuteries factices), aucune photo', async () => {
    vi.useFakeTimers()
    const { transport, calls } = makeTransport(() => ({ hang: true }))
    const s = service(transport)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    let settled: PhotoFetchResult | null = null
    void s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] }).then((r) => (settled = r))
    await vi.advanceTimersByTimeAsync(PHOTO_LIMITS.timeoutMs - 100)
    expect(settled).toBeNull()
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(settled).toEqual({ ok: true, photos: [] })
  })

  it('corps au compte-gouttes (sourd au signal) : coupé à 5 s, la photo complète arrivée après n’est pas rendue', async () => {
    vi.useFakeTimers()
    const whole = pngBytes(400, 400)
    let delivered = 0
    const drip: PhotoTransport = async () => ({
      status: 200,
      headers: { 'content-type': 'image/png' },
      remoteAddress: PUBLIC,
      // Un morceau par seconde, sans jamais regarder le signal (serveur lent et malveillant).
      body: (async function* () {
        for (let at = 0; at < whole.length; at += Math.ceil(whole.length / 10)) {
          await new Promise((resolve) => setTimeout(resolve, 1000))
          delivered++
          yield whole.slice(at, at + Math.ceil(whole.length / 10))
        }
      })(),
      destroy: () => undefined
    })
    const s = service(drip)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    let settled: PhotoFetchResult | null = null
    void s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] }).then((r) => (settled = r))
    await vi.advanceTimersByTimeAsync(PHOTO_LIMITS.timeoutMs + 100)
    expect(settled).toEqual({ ok: true, photos: [] })
    expect(delivered).toBeLessThan(10)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(settled).toEqual({ ok: true, photos: [] })
  })

  it('le délai de 5 s couvre aussi les redirections (une chaîne lente est coupée)', async () => {
    vi.useFakeTimers()
    const { transport, calls } = makeTransport((url) =>
      url.pathname === '/a.png' ? { status: 302, headers: { location: '/b.png' }, delay: 3000 } : { delay: 3000 }
    )
    const s = service(transport)
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    let settled: PhotoFetchResult | null = null
    void s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] }).then((r) => (settled = r))
    await vi.advanceTimersByTimeAsync(6500)
    expect(calls).toHaveLength(2)
    expect(settled).toEqual({ ok: true, photos: [] })
  })
})

// ——— Simultanéité, plafond, interruption ———

describe('simultanéité, plafond par recherche, interruption', () => {
  it('jamais plus de 4 transferts en vol, même avec deux fenêtres', async () => {
    const { transport, calls, peak } = makeTransport(() => ({ delay: 5 }))
    const s = service(transport)
    s.remember('run-a', 1, report(urls(20, 'https://cdn.example.org/a')))
    s.remember('run-b', 2, report(urls(20, 'https://cdn.example.org/b')))
    const [a, b] = await Promise.all([
      s.fetch(sender(1), { runId: 'run-a', imageUrls: urls(20, 'https://cdn.example.org/a') }),
      s.fetch(sender(2), { runId: 'run-b', imageUrls: urls(20, 'https://cdn.example.org/b') })
    ])
    expect(photoCount(a) + photoCount(b)).toBe(40)
    expect(calls).toHaveLength(40)
    expect(peak()).toBeLessThanOrEqual(PHOTO_LIMITS.concurrency)
    expect(peak()).toBe(PHOTO_LIMITS.concurrency)
  })

  it('100 photos dans le rapport : le main télécharge les 80 que la fenêtre demande, dans SON ordre (P6)', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const s = service(transport)
    const all = urls(100)
    s.remember('run-1', 1, report(all))
    // La fenêtre demande les 80 dernières (confirmées d'abord chez elle, ordre différent du
    // rapport) : ce sont exactement celles-là qui partent — plus de second plafond côté main.
    const wanted = all.slice(20).reverse()
    const result = await s.fetch(sender(1), { runId: 'run-1', imageUrls: wanted })
    expect(calls).toHaveLength(PHOTO_LIMITS.maxPerRun)
    expect(photoCount(result)).toBe(PHOTO_LIMITS.maxPerRun)
    expect(new Set(calls.map((call) => call.url.href))).toEqual(new Set(wanted))
    // Une adresse hors du rapport reste refusée.
    s.remember('run-2', 1, report(all.slice(0, 10)))
    const forged = await s.fetch(sender(1), { runId: 'run-2', imageUrls: ['https://cdn.example.org/forged.png', all[0]] })
    expect(photoCount(forged)).toBe(1)
  })

  it('abortAll (« 100 % local ») pendant un transfert → network-off, rien n’est rendu, la suite ne part pas', async () => {
    const { transport, calls } = makeTransport(() => ({ hang: true }))
    const s = service(transport)
    s.remember('run-1', 1, report(urls(10)))
    const pending = s.fetch(sender(1), { runId: 'run-1', imageUrls: urls(10) })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(calls).toHaveLength(4)
    s.abortAll()
    expect(await pending).toEqual({ ok: false, error: 'network-off' })
    expect(calls).toHaveLength(4)
    // Le service reste utilisable ensuite.
    const { transport: t2 } = makeTransport(() => ({}))
    const s2 = service(t2)
    s2.remember('run-2', 1, report(['https://cdn.example.org/z.png']))
    expect(photoCount(await s2.fetch(sender(1), { runId: 'run-2', imageUrls: ['https://cdn.example.org/z.png'] }))).toBe(1)
  })

  it('après abortAll, une nouvelle demande fonctionne (nouveau contrôleur global)', async () => {
    const { transport } = makeTransport(() => ({}))
    const s = service(transport)
    s.abortAll()
    s.remember('run-1', 1, report(['https://cdn.example.org/a.png']))
    expect(photoCount(await s.fetch(sender(1), { runId: 'run-1', imageUrls: ['https://cdn.example.org/a.png'] }))).toBe(1)
  })

  it('cancelOwner (réglage décoché) n’interrompt QUE la fenêtre concernée → cancelled', async () => {
    const { transport } = makeTransport((url) => (url.pathname.startsWith('/a') ? { hang: true } : { delay: 20 }))
    const s = service(transport)
    s.remember('run-a', 1, report(['https://cdn.example.org/a1.png']))
    s.remember('run-b', 2, report(['https://cdn.example.org/b1.png']))
    const a = s.fetch(sender(1), { runId: 'run-a', imageUrls: ['https://cdn.example.org/a1.png'] })
    const b = s.fetch(sender(2), { runId: 'run-b', imageUrls: ['https://cdn.example.org/b1.png'] })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(s.cancelOwner(1)).toBe(true)
    expect(await a).toEqual({ ok: false, error: 'cancelled' })
    expect(photoCount(await b)).toBe(1)
    expect(s.cancelOwner(1)).toBe(false)
  })

  it('« 100 % local » pendant l’attente d’une place : la tâche ne part pas', async () => {
    const { transport, calls } = makeTransport(() => ({ delay: 10 }))
    const s = service(transport)
    s.remember('run-1', 1, report(urls(8)))
    const pending = s.fetch(sender(1), { runId: 'run-1', imageUrls: urls(8) })
    await new Promise((resolve) => setTimeout(resolve, 2))
    state.network = false
    expect(await pending).toEqual({ ok: false, error: 'network-off' })
    expect(calls.length).toBeLessThanOrEqual(4)
  })
})

// ——— Câblage IPC ———

describe('setupProfilePhotos — canaux IPC', () => {
  it('enregistre fetch-photos et cancel-photos ; l’expéditeur réel sert de propriétaire', async () => {
    const { transport, calls } = makeTransport(() => ({}))
    const created = setupProfilePhotos({ isNetworkAllowed: () => true, isQuitting: () => false, transport, resolveAll })
    expect([...h.handlers.keys()].sort()).toEqual(['modules:cancel-photos', 'modules:fetch-photos'])
    const { rememberRunPhotos } = await import('../src/main/profilePhotos')
    rememberRunPhotos('run-ipc', 7, report(['https://cdn.example.org/a.png']))
    const fetchHandler = h.handlers.get('modules:fetch-photos')!
    expect(await fetchHandler({ sender: { id: 8 } }, { runId: 'run-ipc', imageUrls: ['https://cdn.example.org/a.png'] })).toEqual({
      ok: false,
      error: 'unknown-run'
    })
    const ok = (await fetchHandler({ sender: { id: 7 } }, { runId: 'run-ipc', imageUrls: ['https://cdn.example.org/a.png'] })) as PhotoFetchResult
    expect(photoCount(ok)).toBe(1)
    expect(calls[0].headers['User-Agent']).toBe('COSINT/9.9.9 (profile photos; +https://github.com/k0nrd/COSINT)')
    expect(h.handlers.get('modules:cancel-photos')!({ sender: { id: 7 } })).toBe(false)
    expect(created.pending()).toBe(0)
  })
})
