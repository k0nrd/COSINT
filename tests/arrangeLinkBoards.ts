/**
 * Tableaux du verrou de lisibilité des liens (`arrangeLinks.test.ts`, `arrangeZones.test.ts`).
 *
 * Tous sont déterministes (graines fixes, aucune horloge) et reproduisent ceux du banc de mesure
 * des liens, pour que les chiffres des tests soient ceux du banc. Le tableau « a » est
 * `investigationItems84()` de `arrangeFakeEngine.ts`.
 *
 * - a : enquête de 84 éléments, 85 liens ;
 * - e : 4 personnes, 47 attributs, 12 liens croisés, 5 notes hautes, 3 PDF, 4 éléments sans lien ;
 * - f : une personne et 45 feuilles ; f12 à f60 : la même étoile à d'autres tailles ;
 * - g : 2 personnes qui partagent 10 attributs ; h : graphe de 40 éléments avec cycles ;
 * - eo : le graphe de e avec les tailles d'une vraie enquête (aperçus, PDF ouvert, longues notes) ;
 * - n10 : une note de synthèse reliée à 10 éléments ; g25 : 2 personnes de 25 attributs ;
 *   c60 : un pseudo relié à 60 comptes ; a3 : trois enquêtes de 84 éléments sur un même tableau ;
 * - zones : e, eo ou a rangés dans une zone (`linkBoardZone`, `inZone`).
 *
 * Module sans nom en `.test` : il est seulement importé par les tests.
 */
import type { ArrangeItem } from '@/lib/arrange/types'
import { investigationItems84, rng, type TestBoard } from './arrangeFakeEngine'

/** Tableau de test avec sa date de référence (celle des zones qu'on y ajoute). */
export interface LinkBoard extends TestBoard {
  t0: number
}

const DAY = 86_400_000
const HOUR = 3_600_000

function item(
  id: string,
  kind: ArrangeItem['kind'],
  x: number,
  y: number,
  width: number,
  height: number,
  title: string,
  createdAt: number,
  extra: Partial<ArrangeItem> = {}
): ArrangeItem {
  return { id, kind, x, y, width, height, storedWidth: width, storedHeight: height, title, createdAt, ...extra }
}

/** (a) enquête de 84 éléments, 85 liens. */
export function linkBoardA(): LinkBoard {
  return { ...investigationItems84(), t0: new Date(2026, 1, 2, 9).getTime() }
}

type Spec = { type: string; kind: ArrangeItem['kind']; w: number; h: number }
const ATTR: Record<string, Spec> = {
  username: { type: 'username', kind: 'entity', w: 260, h: 98 },
  email: { type: 'email_address', kind: 'entity', w: 260, h: 98 },
  phone: { type: 'phone_number', kind: 'entity', w: 260, h: 98 },
  account: { type: 'account_profile', kind: 'entity', w: 280, h: 200 },
  image: { type: '', kind: 'image', w: 320, h: 240 }
}

/**
 * (e) 4 personnes et leurs attributs (pseudos, e-mails, téléphones, comptes, images) sur 5 jours,
 * 12 liens croisés entre personnes (e-mail ou téléphone partagé), 5 notes hautes reliées à 2 ou
 * 3 éléments, 3 PDF reliés, 4 éléments sans lien. 63 éléments, 75 liens.
 */
export function linkBoardE(): LinkBoard {
  const r = rng(1313)
  const t0 = new Date(2026, 10, 23, 9).getTime()
  const items: ArrangeItem[] = []
  const edges: TestBoard['edges'] = []
  const link = (source: string, target: string): void => {
    edges.push({ id: `l${String(edges.length).padStart(3, '0')}`, source, target })
  }
  const pos = (): [number, number] => [Math.round(r() * 3600) - 200, Math.round(r() * 2400) - 200]
  const when = (day: number): number => t0 + day * DAY + Math.floor(r() * 10 * HOUR)
  const counts = [12, 15, 9, 11]
  const plan: Array<keyof typeof ATTR> = ['username', 'email', 'phone', 'account', 'username', 'image', 'email', 'account', 'phone', 'account', 'username', 'image', 'account', 'email', 'phone']
  const attrsOf: Array<Array<{ id: string; type: keyof typeof ATTR }>> = []
  for (let p = 0; p < 4; p++) {
    const pid = `P${p + 1}`
    const [x, y] = pos()
    items.push(item(pid, 'entity', x, y, 280, 160, `Personne ${p + 1}`, when(p === 3 ? 1 : 0), { entityType: 'person' }))
    const list: Array<{ id: string; type: keyof typeof ATTR }> = []
    let firstUser: string | null = null
    for (let k = 0; k < counts[p]; k++) {
      const type = plan[(k + p * 3) % plan.length]
      const s = ATTR[type]
      const id = `${pid}${type[0]}${String(k).padStart(2, '0')}`
      const [ax, ay] = pos()
      const day = Math.min(4, Math.floor(k / 4) + (p >= 2 ? 1 : 0))
      items.push(item(id, s.kind, ax, ay, s.w, s.h, `${type} ${p + 1}.${k}`, when(day), s.kind === 'entity' ? { entityType: s.type } : {}))
      // Un compte se rattache au premier pseudo de la personne s'il existe.
      if (type === 'account' && firstUser) link(firstUser, id)
      else link(pid, id)
      if (type === 'username' && !firstUser) firstUser = id
      list.push({ id, type })
    }
    attrsOf.push(list)
  }
  const shared = (p: number): Array<{ id: string; type: keyof typeof ATTR }> => attrsOf[p].filter((a) => a.type === 'email' || a.type === 'phone')
  let made = 0
  let guard = 0
  const seen = new Set<string>()
  while (made < 12 && guard++ < 500) {
    const p = Math.floor(r() * 4)
    let q = Math.floor(r() * 4)
    if (q === p) q = (q + 1) % 4
    const a = shared(p)[Math.floor(r() * shared(p).length)]
    if (!a) continue
    const pool = attrsOf[q].filter((x) => x.type === a.type || x.type === 'username')
    const b = pool[Math.floor(r() * pool.length)]
    if (!a || !b) continue
    const k = [a.id, b.id].sort().join('|')
    if (seen.has(k)) continue
    seen.add(k)
    link(a.id, b.id)
    made++
  }
  const everyone = items.filter((i) => i.kind === 'entity' || i.kind === 'image').map((i) => i.id)
  for (let n = 0; n < 5; n++) {
    const id = `N${n + 1}`
    const [x, y] = pos()
    items.push(item(id, 'text', x, y, 280, 320, `Note d'analyse ${n + 1}`, when(1 + Math.floor(n / 2))))
    const k = 2 + Math.floor(r() * 2)
    const picked = new Set<string>()
    while (picked.size < k) picked.add(everyone[Math.floor(r() * everyone.length)])
    for (const t of [...picked].sort()) link(id, t)
  }
  for (let f = 0; f < 3; f++) {
    const id = `F${f + 1}`
    const [x, y] = pos()
    items.push(item(id, 'file', x, y, 260, 330, `piece-${f + 1}.pdf`, when(2 + f), { mime: 'application/pdf' }))
    const p = f % 4
    const accounts = attrsOf[p].filter((a) => a.type === 'account')
    link(accounts.length && f !== 1 ? accounts[0].id : `P${p + 1}`, id)
  }
  const lone: Array<[ArrangeItem['kind'], string, number, number, string?]> = [
    ['text', 'À faire', 280, 320],
    ['file', 'annexe.pdf', 260, 330, 'application/pdf'],
    ['link', 'source-web', 280, 120],
    ['image', 'capture.png', 320, 240]
  ]
  lone.forEach(([kind, title, w, h, mime], i) => {
    const [x, y] = pos()
    items.push(item(`U${i}`, kind, x, y, w, h, title, when(4), kind === 'file' ? { mime: mime ?? '' } : {}))
  })
  return { items, edges, zones: [], t0 }
}

/** (f) étoile : une personne et 45 feuilles. */
export function linkBoardF(): LinkBoard {
  return linkBoardStar(45, 4545)
}

/**
 * Étoile de `leaves` feuilles : une personne au centre, des attributs de cinq types tirés au
 * hasard autour. Graine 4545 pour (f), 4545 + n pour les autres tailles (f12 à f60).
 */
export function linkBoardStar(leaves: number, seed = 4545 + leaves): LinkBoard {
  const r = rng(seed)
  const t0 = new Date(2026, 10, 16, 9).getTime()
  const items: ArrangeItem[] = [item('S0', 'entity', 1200, 900, 280, 160, 'Personne', t0, { entityType: 'person' })]
  const edges: TestBoard['edges'] = []
  const types = ['username', 'email_address', 'phone_number', 'account_profile', 'url']
  for (let i = 0; i < leaves; i++) {
    const type = types[i % types.length]
    const h = type === 'account_profile' ? 200 : 98
    const id = `S${String(i + 1).padStart(2, '0')}`
    items.push(item(id, 'entity', Math.round(r() * 3000), Math.round(r() * 2000), type === 'account_profile' ? 280 : 260, h, `${type} ${i + 1}`, t0 + (i + 1) * 20 * 60_000, { entityType: type }))
    edges.push({ id: `l${String(i).padStart(2, '0')}`, source: 'S0', target: id })
  }
  return { items, edges, zones: [], t0 }
}

/** (g) 2 personnes qui partagent 10 attributs (cycles), plus 2 attributs propres chacune. */
export function linkBoardG(): LinkBoard {
  const r = rng(7070)
  const t0 = new Date(2026, 10, 18, 9).getTime()
  const items: ArrangeItem[] = [
    item('G1', 'entity', 300, 300, 280, 160, 'Personne A', t0, { entityType: 'person' }),
    item('G2', 'entity', 2200, 900, 280, 160, 'Personne B', t0 + HOUR, { entityType: 'person' })
  ]
  const edges: TestBoard['edges'] = []
  const link = (s: string, t: string): void => {
    edges.push({ id: `l${String(edges.length).padStart(2, '0')}`, source: s, target: t })
  }
  const types = ['email_address', 'phone_number', 'username', 'account_profile', 'url']
  for (let i = 0; i < 10; i++) {
    const type = types[i % types.length]
    const id = `GS${i}`
    items.push(item(id, 'entity', Math.round(r() * 2800), Math.round(r() * 1800), 260, type === 'account_profile' ? 200 : 98, `partagé ${type} ${i}`, t0 + (2 + i) * HOUR, { entityType: type }))
    link('G1', id)
    link('G2', id)
  }
  for (let p = 1; p <= 2; p++)
    for (let k = 0; k < 2; k++) {
      const id = `G${p}o${k}`
      items.push(item(id, 'entity', Math.round(r() * 2800), Math.round(r() * 1800), 260, 98, `propre ${p}.${k}`, t0 + DAY + (p * 2 + k) * HOUR, { entityType: k ? 'phone_number' : 'username' }))
      link(`G${p}`, id)
    }
  return { items, edges, zones: [], t0 }
}

/** (h) graphe non arborescent de 40 éléments, 3 composantes (20, 12, 8), avec cycles. */
export function linkBoardH(): LinkBoard {
  const r = rng(8080)
  const t0 = new Date(2026, 10, 10, 9).getTime()
  const items: ArrangeItem[] = []
  const edges: TestBoard['edges'] = []
  const seen = new Set<string>()
  const link = (s: string, t: string): boolean => {
    const k = [s, t].sort().join('|')
    if (s === t || seen.has(k)) return false
    seen.add(k)
    edges.push({ id: `l${String(edges.length).padStart(2, '0')}`, source: s, target: t })
    return true
  }
  const kinds: Array<[ArrangeItem['kind'], number, number, string?]> = [
    ['entity', 260, 98, 'username'],
    ['entity', 260, 98, 'email_address'],
    ['entity', 280, 200, 'account_profile'],
    ['entity', 260, 98, 'company'],
    ['text', 260, 220],
    ['image', 320, 240],
    ['entity', 260, 78, 'domain_name']
  ]
  let n = 0
  const sizes = [20, 12, 8]
  sizes.forEach((size, ci) => {
    const ids: string[] = []
    for (let k = 0; k < size; k++) {
      const [kind, w, h, type] = kinds[Math.floor(r() * kinds.length)]
      const id = `H${ci}_${String(k).padStart(2, '0')}`
      items.push(item(id, kind, Math.round(r() * 3400), Math.round(r() * 2200), w, h, `${type ?? kind} ${n++}`, t0 + Math.floor(r() * 4) * DAY + k * HOUR, kind === 'entity' ? { entityType: type } : {}))
      if (k > 0) link(ids[Math.floor(r() * k)], id)
      ids.push(id)
    }
    // Liens en plus (cycles) : environ 40 % de la taille de la composante.
    const extra = Math.round(size * 0.4)
    let made = 0
    let guard = 0
    while (made < extra && guard++ < 200) if (link(ids[Math.floor(r() * size)], ids[Math.floor(r() * size)])) made++
  })
  return { items, edges, zones: [], t0 }
}

/**
 * (eo) le graphe de (e) avec les tailles d'une vraie enquête : comptes et images en aperçus de
 * 430 × 290 ou 430 × 430, un PDF ouvert de 800 × 630, des notes longues jusqu'à 560 × 690.
 */
export function linkBoardEO(): LinkBoard {
  const e = linkBoardE()
  const noteSize: Record<string, [number, number]> = { N1: [560, 690], N2: [250, 260], N3: [250, 420], N4: [250, 300], N5: [470, 300], U0: [250, 260] }
  let img = 0
  const items = e.items.map((i) => {
    let w = i.width
    let h = i.height
    if (noteSize[i.id]) [w, h] = noteSize[i.id]
    else if (i.id === 'F1') [w, h] = [800, 630]
    else if (i.id === 'F2' || i.id === 'F3') [w, h] = [430, 300]
    else if (i.id === 'U1') [w, h] = [430, 600]
    else if (i.kind === 'image') {
      ;[w, h] = img++ % 2 ? [430, 430] : [430, 300]
    } else if (i.entityType === 'account_profile') [w, h] = [430, 290]
    return { ...i, width: w, height: h, storedWidth: w, storedHeight: h }
  })
  return { items, edges: e.edges, zones: [], t0: e.t0 }
}

/**
 * (n10) 3 personnes de 10 attributs ; une note de synthèse reliée à 10 éléments (les 3 personnes
 * et 7 attributs) ; 2 notes reliées à 2 éléments ; 3 éléments sans lien.
 */
export function linkBoardN10(): LinkBoard {
  const r = rng(1010)
  const t0 = new Date(2026, 10, 24, 9).getTime()
  const items: ArrangeItem[] = []
  const edges: TestBoard['edges'] = []
  const link = (s: string, t: string): void => {
    edges.push({ id: `l${String(edges.length).padStart(3, '0')}`, source: s, target: t })
  }
  const pos = (): [number, number] => [Math.round(r() * 3200) - 200, Math.round(r() * 2200) - 200]
  const plan: Array<keyof typeof ATTR> = ['username', 'email', 'phone', 'account', 'username', 'image', 'email', 'account', 'phone', 'account']
  const attrs: string[][] = []
  for (let p = 0; p < 3; p++) {
    const pid = `P${p + 1}`
    const [x, y] = pos()
    items.push(item(pid, 'entity', x, y, 280, 160, `Personne ${p + 1}`, t0 + p * HOUR, { entityType: 'person' }))
    const list: string[] = []
    let firstUser: string | null = null
    for (let k = 0; k < 10; k++) {
      const type = plan[(k + p * 2) % plan.length]
      const s = ATTR[type]
      const id = `${pid}${type[0]}${String(k).padStart(2, '0')}`
      const [ax, ay] = pos()
      items.push(item(id, s.kind, ax, ay, s.w, s.h, `${type} ${p + 1}.${k}`, t0 + Math.floor(k / 4) * DAY + (p * 10 + k) * 60_000, s.kind === 'entity' ? { entityType: s.type } : {}))
      if (type === 'account' && firstUser) link(firstUser, id)
      else link(pid, id)
      if (type === 'username' && !firstUser) firstUser = id
      list.push(id)
    }
    attrs.push(list)
  }
  const [nx, ny] = pos()
  items.push(item('N0', 'text', nx, ny, 280, 420, 'Synthèse', t0 + 2 * DAY))
  for (const t of ['P1', 'P2', 'P3', attrs[0][1], attrs[0][4], attrs[0][7], attrs[1][2], attrs[1][5], attrs[2][3], attrs[2][8]]) link('N0', t)
  for (let n = 1; n <= 2; n++) {
    const [x, y] = pos()
    items.push(item(`N${n}`, 'text', x, y, 280, 320, `Note ${n}`, t0 + 2 * DAY + n * HOUR))
    link(`N${n}`, attrs[n - 1][6])
    link(`N${n}`, attrs[n][0])
  }
  const lone: Array<[ArrangeItem['kind'], string, number, number, string?]> = [
    ['text', 'À faire', 280, 320],
    ['file', 'annexe.pdf', 260, 330, 'application/pdf'],
    ['link', 'source-web', 280, 120]
  ]
  lone.forEach(([kind, title, w, h, mime], i) => {
    const [x, y] = pos()
    items.push(item(`U${i}`, kind, x, y, w, h, title, t0 + 2 * DAY + 5 * HOUR, kind === 'file' ? { mime: mime ?? '' } : {}))
  })
  return { items, edges, zones: [], t0 }
}

/** (g25) 2 personnes de 25 attributs, dont 3 partagés (22 propres chacune). */
export function linkBoardG25(): LinkBoard {
  const r = rng(2525)
  const t0 = new Date(2026, 10, 18, 9).getTime()
  const items: ArrangeItem[] = [
    item('A', 'entity', 400, 400, 280, 160, 'Personne A', t0, { entityType: 'person' }),
    item('B', 'entity', 2600, 900, 280, 160, 'Personne B', t0 + HOUR, { entityType: 'person' })
  ]
  const edges: TestBoard['edges'] = []
  const link = (s: string, t: string): void => {
    edges.push({ id: `l${String(edges.length).padStart(3, '0')}`, source: s, target: t })
  }
  const types = ['username', 'email_address', 'phone_number', 'account_profile', 'url']
  for (let i = 0; i < 3; i++) {
    const type = types[i % types.length]
    const id = `S${i}`
    items.push(item(id, 'entity', Math.round(r() * 3400), Math.round(r() * 2200), type === 'account_profile' ? 280 : 260, type === 'account_profile' ? 200 : 98, `partagé ${type} ${i}`, t0 + (2 + i) * HOUR, { entityType: type }))
    link('A', id)
    link('B', id)
  }
  for (const p of ['A', 'B'])
    for (let k = 0; k < 22; k++) {
      const type = types[(k + (p === 'B' ? 2 : 0)) % types.length]
      const id = `${p}${String(k).padStart(2, '0')}`
      items.push(item(id, 'entity', Math.round(r() * 3400), Math.round(r() * 2200), type === 'account_profile' ? 280 : 260, type === 'account_profile' ? 200 : 98, `${p} ${type} ${k}`, t0 + DAY + k * 20 * 60_000 + (p === 'B' ? 30_000 : 0), { entityType: type }))
      link(p, id)
    }
  return { items, edges, zones: [], t0 }
}

/** (c60) une personne reliée à 2 pseudos, un e-mail et un téléphone ; le 1er pseudo relié à 60 comptes. */
export function linkBoardC60(): LinkBoard {
  const r = rng(6060)
  const t0 = new Date(2026, 10, 20, 9).getTime()
  const items: ArrangeItem[] = [item('P', 'entity', 1400, 900, 280, 160, 'Personne', t0, { entityType: 'person' })]
  const edges: TestBoard['edges'] = []
  const link = (s: string, t: string): void => {
    edges.push({ id: `l${String(edges.length).padStart(3, '0')}`, source: s, target: t })
  }
  const own: Array<[string, string]> = [
    ['U1', 'username'],
    ['U2', 'username'],
    ['M', 'email_address'],
    ['T', 'phone_number']
  ]
  own.forEach(([id, type], k) => {
    items.push(item(id, 'entity', Math.round(r() * 3000), Math.round(r() * 2000), 260, 98, `${type} ${k}`, t0 + (k + 1) * HOUR, { entityType: type }))
    link('P', id)
  })
  for (let i = 0; i < 60; i++) {
    const id = `C${String(i).padStart(2, '0')}`
    items.push(item(id, 'entity', Math.round(r() * 3400), Math.round(r() * 2400), 280, 200, `compte ${i}`, t0 + DAY + i * 60_000, { entityType: 'account_profile' }))
    link('U1', id)
  }
  return { items, edges, zones: [], t0 }
}

/** (a3) trois copies de (a) sur le même tableau : 252 éléments reliés, au-delà du budget d'estimation. */
export function linkBoardA3(): LinkBoard {
  const b = investigationItems84()
  const items: ArrangeItem[] = []
  const edges: TestBoard['edges'] = []
  for (let c = 0; c < 3; c++) {
    for (const i of b.items) items.push({ ...i, id: `k${c}_${i.id}`, x: i.x + c * 3000, y: i.y + c * 400 })
    for (const e of b.edges) edges.push({ id: `k${c}_${e.id}`, source: `k${c}_${e.source}`, target: `k${c}_${e.target}` })
  }
  return { items, edges, zones: [], t0: new Date(2026, 1, 2, 9).getTime() }
}

/**
 * Le tableau `src` avec une zone « Enquête » dont le coin est en (`x`, `y`) et qui fait `w` × `h`.
 * Les éléments gardent leurs positions : seule la zone s'ajoute (z à z8 sur e, zo à zo3 sur eo).
 */
export function linkBoardZone(src: LinkBoard, x: number, y: number, w: number, h: number): LinkBoard {
  const zone = item('zE', 'group', x, y, w, h, 'Enquête', src.t0)
  return { items: [...src.items, zone], edges: src.edges, zones: [zone], t0: src.t0 }
}

/**
 * Le tableau `src` entièrement dans une zone « Enquête » de `w` × `h`, coin en (−440, −440).
 * Les positions de départ sont resserrées pour que chaque centre tombe dans la zone : dans une
 * zone, les positions de départ comptent (zp, zq, zr sur e ; za, zan sur a).
 */
export function inZone(src: LinkBoard, w: number, h: number): LinkBoard {
  const zx = -440
  const zy = -440
  const cx = src.items.map((i) => i.x + i.width / 2)
  const cy = src.items.map((i) => i.y + i.height / 2)
  const minX = Math.min(...cx)
  const minY = Math.min(...cy)
  const sx = Math.min(1, (w - 600) / Math.max(1, Math.max(...cx) - minX))
  const sy = Math.min(1, (h - 600) / Math.max(1, Math.max(...cy) - minY))
  const items = src.items.map((i, k) => ({
    ...i,
    x: Math.round(zx + 300 + (cx[k] - minX) * sx - i.width / 2),
    y: Math.round(zy + 300 + (cy[k] - minY) * sy - i.height / 2)
  }))
  const zone = item('zE', 'group', zx, zy, w, h, 'Enquête', src.t0)
  return { items: [...items, zone], edges: src.edges, zones: [zone], t0: src.t0 }
}

/** Tous les tableaux du verrou, par clé (les zones sont des tableaux entiers dans une zone). */
export const LINK_BOARDS = {
  a: linkBoardA,
  e: linkBoardE,
  f: linkBoardF,
  g: linkBoardG,
  h: linkBoardH,
  eo: linkBoardEO,
  n10: linkBoardN10,
  g25: linkBoardG25,
  c60: linkBoardC60,
  a3: linkBoardA3,
  f12: () => linkBoardStar(12),
  f13: () => linkBoardStar(13),
  f20: () => linkBoardStar(20),
  f30: () => linkBoardStar(30),
  f40: () => linkBoardStar(40),
  f60: () => linkBoardStar(60),
  z: () => linkBoardZone(linkBoardE(), -440, -440, 4400, 4800),
  z2: () => linkBoardZone(linkBoardE(), -440, -440, 6000, 4000),
  z3: () => linkBoardZone(linkBoardE(), -440, -440, 4400, 6400),
  z4: () => linkBoardZone(linkBoardE(), -440, -440, 5200, 4800),
  z5: () => linkBoardZone(linkBoardE(), -440, -440, 4000, 6400),
  z6: () => linkBoardZone(linkBoardE(), -110, -440, 3700, 7600),
  z7: () => linkBoardZone(linkBoardE(), -110, -440, 3700, 5000),
  z8: () => linkBoardZone(linkBoardE(), -90, -440, 3600, 7600),
  zo: () => linkBoardZone(linkBoardEO(), -440, -440, 4400, 5600),
  zo1: () => linkBoardZone(linkBoardEO(), -440, -440, 4400, 6400),
  zo2: () => linkBoardZone(linkBoardEO(), -440, -440, 5200, 5600),
  zo3: () => linkBoardZone(linkBoardEO(), -440, -440, 6400, 5600),
  zp: () => inZone(linkBoardE(), 4200, 5000),
  zq: () => inZone(linkBoardE(), 3600, 4600),
  zr: () => inZone(linkBoardE(), 2600, 7000),
  za: () => inZone(linkBoardA(), 4200, 5000),
  zan: () => inZone(linkBoardA(), 3000, 3600)
} as const
export type LinkBoardKey = keyof typeof LINK_BOARDS
