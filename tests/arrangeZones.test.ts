/**
 * Rangement des liens dans une zone (T-0001) : arbres gardés quand ils tiennent, sinon grille
 * « voisinage » (une fiche à côté de celle à qui elle est reliée, une très grande fiche sur
 * plusieurs cases), jamais hors du cadre ni trop près d'un obstacle, jamais trop lent.
 *
 * Les tableaux viennent de `arrangeLinkBoards.ts` (e, eo et a rangés dans une zone) et de
 * `arrangeFakeEngine.ts` (zones étroites, étoile large, sous-zone au coin). Les seuils de
 * lisibilité (fiches, couchés, croisements) sont dans `arrangeLinks.test.ts`.
 *
 * Q5 (a) (spec-q5a §7.2) : « Ranger » peut agrandir une zone trop petite (`zoneSizes`). Les
 * contrôles appliquent donc les déplacements ET les tailles (`applyResult`) : le cadre est celui
 * de la zone agrandie, la 2e passe ne déplace rien et n'agrandit rien, le déterminisme compare
 * aussi `zoneSizes`. Les tests de Q5 eux-mêmes sont dans `arrangeZoneGrowth.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard } from '@/lib/arrange'
import type { ArrangeInput, ArrangeItem, ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import {
  applyMoves,
  applyResult,
  arrangeViolations,
  makeItem,
  narrowZoneBoard,
  perfMs,
  rng,
  subzoneCornerBoard,
  wideStarZoneBoard,
  type TestBoard
} from './arrangeFakeEngine'
import { LINK_BOARDS, type LinkBoardKey } from './arrangeLinkBoards'

type Edge = TestBoard['edges'][number]
type ZoneMode = Extract<ArrangeMode, 'smart' | 'links'>
const ZONE_MODES: ZoneMode[] = ['smart', 'links']

const byNumber = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Taille d'une fiche une fois arrondie à la grille de 22 px (ce que le rangement lui réserve). */
const onGrid = (v: number): number => Math.ceil(Math.max(1, Math.ceil(v)) / 22) * 22

function input(mode: ArrangeMode, items: ArrangeItem[], edges: Edge[], selectedIds: ReadonlySet<string> = new Set<string>()): ArrangeInput {
  return { mode, items, edges, hiddenEdgeIds: new Set<string>(), selectedIds: new Set(selectedIds), prefs: { bucket: 'auto' }, unlinkedChoice: 'all' }
}

function arranged(
  mode: ArrangeMode,
  items: ArrangeItem[],
  edges: Edge[],
  selectedIds: ReadonlySet<string> = new Set<string>()
): Extract<ArrangeResult, { kind: 'arranged' }> {
  const r = arrangeBoard(input(mode, items, edges, selectedIds))
  if (r.kind !== 'arranged') throw new Error(`rangement attendu, reçu ${r.kind}`)
  return r
}

/**
 * Sélection « tout » : tous les éléments visibles qui ne sont pas des zones. Même rangement que
 * tout le tableau avec `unlinkedChoice: 'all'`, mais sans agrandissement de zone (Q5 ne
 * s'applique pas à une sélection, spec-q5a §7.2).
 */
const allSelected = (items: ArrangeItem[]): Set<string> =>
  new Set(items.filter((i) => i.kind !== 'group' && i.hidden !== true).map((i) => i.id))

/** Déplacements triés par id : deux rangements sont identiques quand leurs signatures le sont. */
const signature = (moves: Array<{ id: string; x: number; y: number }>): string =>
  [...moves]
    .sort(byId)
    .map((m) => `${m.id}:${m.x},${m.y}`)
    .join(';')

/** Meilleure durée de 3 rangements, après un rangement d'échauffement (en millisecondes). */
function bestOfThree(run: () => unknown): number {
  run()
  let best = Infinity
  for (let k = 0; k < 3; k++) {
    const start = performance.now()
    run()
    best = Math.min(best, perfMs(performance.now() - start))
  }
  return best
}

/**
 * Part des liens entre cases voisines : colonnes = x distincts triés, rangées = y distincts
 * triés ; deux fiches sont voisines si max(|écart de rangée|, |écart de colonne|) ≤ 1 (8 directions).
 */
function neighbourShare(items: ArrangeItem[], edges: Edge[]): number {
  const xs = [...new Set(items.map((i) => i.x))].sort(byNumber)
  const ys = [...new Set(items.map((i) => i.y))].sort(byNumber)
  const at = new Map(items.map((i) => [i.id, [ys.indexOf(i.y), xs.indexOf(i.x)]]))
  let near = 0
  let total = 0
  for (const e of edges) {
    const a = at.get(e.source)
    const b = at.get(e.target)
    if (!a || !b) continue
    total++
    if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= 1) near++
  }
  return total ? near / total : 0
}

/**
 * Contrôles communs d'un tableau rangé dans une zone : rien de retenu, chaque membre dans le cadre
 * intérieur (22 px à gauche, à droite et en bas, 44 px en haut), second rangement sans effet,
 * aucune violation, même résultat avec `items` et `edges` inversés. Rend les x distincts et la
 * part de liens entre cases voisines.
 *
 * Q5 (a) : le résultat est appliqué avec ses tailles de zone (`applyResult`). Le cadre intérieur
 * est celui de la zone AGRANDIE (celui d'origine si `zoneSizes` est absent) ; la 2e passe part de
 * ce résultat et ne rend ni déplacement ni taille ; les violations tiennent compte de
 * `zoneSizes` ; les entrées inversées donnent aussi les mêmes `zoneSizes`.
 * `selectAll` : lancement « tout sélectionné » (`allSelected`), sans agrandissement.
 */
function checkZoneBoard(key: LinkBoardKey, mode: ZoneMode, selectAll = false): { xs: number; share: number } {
  const b = LINK_BOARDS[key]()
  const selected = selectAll ? allSelected(b.items) : new Set<string>()
  const r = arranged(mode, b.items, b.edges, selected)
  const after = applyResult(b.items, r)
  // Zone d'après rangement : coin d'origine, taille agrandie s'il y a lieu.
  const zone = after.find((i) => i.kind === 'group')!
  const scope = new Set(r.scopeIds)
  const members = after.filter((i) => scope.has(i.id) && i.kind !== 'group')
  const outside = members.filter(
    (i) => !(i.x >= zone.x + 22 && i.y >= zone.y + 44 && i.x + onGrid(i.width) <= zone.x + zone.width - 22 && i.y + onGrid(i.height) <= zone.y + zone.height - 22)
  )
  const second = arrangeBoard(input(mode, after, b.edges, selected))
  const reversed = arranged(mode, [...b.items].reverse(), [...b.edges].reverse(), selected)
  expect(r.kept, 'éléments retenus').toBe(0)
  if (selectAll) expect(r.zoneSizes, 'tout sélectionné : aucune zone agrandie').toBeUndefined()
  expect(
    outside.map((i) => i.id),
    'membres hors du cadre intérieur'
  ).toEqual([])
  expect(second.kind === 'arranged' ? second.moves : [], '2e passe').toEqual([])
  expect(second.kind === 'arranged' ? second.zoneSizes : undefined, '2e passe : tailles de zone').toBeUndefined()
  expect(arrangeViolations(b.items, r.moves, r.scopeIds, { zoneSizes: r.zoneSizes }), 'violations').toEqual([])
  expect(signature(reversed.moves), 'entrées inversées').toBe(signature(r.moves))
  expect(reversed.kept).toBe(r.kept)
  expect(reversed.zoneSizes, 'entrées inversées : tailles de zone').toEqual(r.zoneSizes)
  return { xs: new Set(members.map((i) => i.x)).size, share: neighbourShare(members, b.edges) }
}

// N-Z1 (a) : e dans une zone de 4 400 × 4 800. Les arbres sont gardés : plus de colonnes distinctes
// qu'une grille par famille (11).
describe('N-Z1 (a) e dans une zone de 4 400 × 4 800 : des arbres, pas une grille', () => {
  it.each(ZONE_MODES)('%s', (mode) => {
    const { xs } = checkZoneBoard('z', mode)
    expect(xs, 'x distincts').toBeGreaterThan(11)
  })
})

// N-Z1 (b) : zones plus étroites, où l'arbre ne tient pas : grille « voisinage », chaque fiche à
// côté de celle à qui elle est reliée.
// Q5 (a) (spec-q5a §7.2) : sur tout le tableau, zq et zr grandissent et passent en arbres. Le seuil
// de 40 % s'applique au lancement « tout sélectionné » (même rangement, sans agrandissement) ; le
// lancement sur tout le tableau reçoit les contrôles de N-Q5-2 (2e passe sans déplacement ni
// taille, aucune violation, entrées inversées = même résultat), dans le cadre de la zone agrandie.
describe('N-Z1 (b) zones étroites zq et zr : au moins 40 % des liens entre cases voisines', () => {
  it.each(['zq', 'zr'] as const)('%s', (key) => {
    for (const mode of ZONE_MODES) {
      const { share } = checkZoneBoard(key, mode, true)
      expect(share, `${key} ${mode} : part de liens entre cases voisines`).toBeGreaterThanOrEqual(0.4)
      checkZoneBoard(key, mode)
    }
  })
})

// N-Z1 (c) : mêmes contrôles sur la capture reproduite (zo, zo2), l'enquête de 84 dans une zone
// étroite (zan) et e dans 3 700 × 5 000 (z7), sans seuil de cases voisines. Q5 (a) : cadre de la
// zone agrandie (z7 en Par liens n'est pas agrandie, refus `plan` : cadre d'origine).
describe('N-Z1 (c) zo, zo2, zan, z7 : cadre, 2e passe, violations, déterminisme', () => {
  it.each(['zo', 'zo2', 'zan', 'z7'] as const)('%s', (key) => {
    for (const mode of ZONE_MODES) checkZoneBoard(key, mode)
  })
})

// N-Z1 (d) : zones étroites avec une sous-zone de 600 × 400 et un membre, arbres de 12 à 150
// éléments, quelques fiches sans lien en bas : aucune violation (60 px à la sous-zone), 2e passe 0.
const T0 = new Date(2026, 3, 1, 9).getTime()

function entity(id: string, random: () => number, x: number, y: number): ArrangeItem {
  const w = 180 + Math.round(random() * 160)
  const h = 60 + Math.round(random() * 180)
  // Taille stockée parfois plus petite que la taille mesurée (fiche à hauteur automatique).
  const sh = random() < 0.3 ? Math.max(40, h - Math.round(random() * 80)) : h
  return {
    id,
    kind: 'entity',
    entityType: ['person', 'username', 'email_address', 'phone_number', 'url'][Math.floor(random() * 5)],
    x,
    y,
    width: w,
    height: h,
    storedWidth: w,
    storedHeight: sh,
    title: id,
    createdAt: T0 + Math.floor(random() * 20) * 86_400_000 + Math.floor(random() * 3_600_000)
  }
}

/** Arbre aléatoire de `n` éléments (des pivots d'abord), plus `cross` × n liens transverses. */
function randomTree(prefix: string, n: number, seed: number, cross: number): { items: ArrangeItem[]; edges: Edge[] } {
  const random = rng(seed)
  const items: ArrangeItem[] = []
  const edges: Edge[] = []
  for (let i = 0; i < n; i++) items.push(entity(`${prefix}${String(i).padStart(3, '0')}`, random, Math.round(random() * 3000), Math.round(random() * 3000)))
  for (let i = 1; i < n; i++) {
    const p = random() < 0.6 ? Math.floor(random() * Math.min(i, 3)) : Math.floor(random() * i)
    edges.push({ id: `${prefix}e${i}`, source: items[p].id, target: items[i].id })
  }
  for (let k = 0; k < Math.round(n * cross); k++) {
    const a = Math.floor(random() * n)
    const b = Math.floor(random() * n)
    if (a !== b) edges.push({ id: `${prefix}x${k}`, source: items[a].id, target: items[b].id })
  }
  return { items, edges }
}

const zoneItem = (id: string, x: number, y: number, w: number, h: number): ArrangeItem => makeItem({ id, kind: 'group', x, y, width: w, height: h, createdAt: T0 })

function narrowZoneWithSubzone(n: number, zw: number, seed: number): { items: ArrangeItem[]; edges: Edge[] } {
  const zh = Math.max(1600, Math.round((n * 260000) / zw))
  const tree = randomTree('n', n, seed * 31 + n, 0.15)
  tree.items.forEach((it, i) => {
    it.x = 60 + ((i * 97) % Math.max(200, zw - 400))
    it.y = 120 + Math.floor((i * 97) / Math.max(200, zw - 400)) * 140
  })
  const lone = Array.from({ length: 4 }, (_, i) => makeItem({ id: `nu${i}`, kind: 'file', title: `f${i}.pdf`, x: 80 + i * 260, y: zh - 300, createdAt: T0 + i }))
  const items: ArrangeItem[] = [zoneItem('ZN', 0, 0, zw, zh), ...tree.items, ...lone]
  items.push(zoneItem('ZS', zw - 700, zh - 520, 600, 420), makeItem({ id: 'sm0', kind: 'text', title: 'sous', x: zw - 600, y: zh - 400, width: 200, height: 100, createdAt: T0 }))
  return { items, edges: tree.edges }
}

// Q5 (a) : des zones étroites grandissent. Violations avec `zoneSizes`, 2e passe sur `applyResult`
// (ni déplacement ni taille).
describe('N-Z1 (d) zone étroite avec sous-zone : aucune violation, 2e passe 0', () => {
  const cases = [12, 25, 45, 80, 150].flatMap((n) => [1300, 2000, 3000].map((zw) => [n, zw] as const))
  it.each(cases)('arbre de %i éléments dans une zone de %i px de large', (n, zw) => {
    for (const seed of [1, 3])
      for (const mode of ZONE_MODES) {
        const b = narrowZoneWithSubzone(n, zw, seed)
        const r = arranged(mode, b.items, b.edges)
        expect(arrangeViolations(b.items, r.moves, r.scopeIds, { zoneSizes: r.zoneSizes }), `graine ${seed} ${mode} : violations`).toEqual([])
        const second = arrangeBoard(input(mode, applyResult(b.items, r), b.edges))
        expect(second.kind === 'arranged' ? second.moves : [], `graine ${seed} ${mode} : 2e passe`).toEqual([])
        expect(second.kind === 'arranged' ? second.zoneSizes : undefined, `graine ${seed} ${mode} : 2e passe, tailles de zone`).toBeUndefined()
      }
  })
})

// N-Z1 (e) et (f) : durée sur de très grosses étoiles dans une zone étroite avec une sous-zone.
function starInNarrowZone(leaves: number, zw: number, zh: number, wideEvery = 0): { items: ArrangeItem[]; edges: Edge[] } {
  const items: ArrangeItem[] = [
    zoneItem('Z', 0, 0, zw, zh),
    zoneItem('S', zw / 2 - 300, 3000, 600, 400),
    makeItem({ id: 's0', kind: 'text', x: zw / 2 - 200, y: 3100, width: 200, height: 100, createdAt: T0 }),
    makeItem({ id: 'hub', kind: 'entity', entityType: 'person', x: 100, y: 100, width: 280, height: 160, createdAt: T0 })
  ]
  const edges: Edge[] = []
  for (let i = 0; i < leaves; i++) {
    const id = `l${String(i).padStart(4, '0')}`
    items.push(
      makeItem({
        id,
        kind: 'entity',
        entityType: 'username',
        x: 100 + ((i * 37) % (zw - 400)),
        y: 400 + Math.floor((i * 37) / (zw - 400)) * 120,
        width: wideEvery && i % wideEvery === 0 ? 600 : 260,
        height: 98,
        createdAt: T0 + i
      })
    )
    edges.push({ id: `e${i}`, source: 'hub', target: id })
  }
  return { items, edges }
}

describe('N-Z1 (e) étoile de 2 000 feuilles dans 6 000 × 60 000 avec sous-zone : moins de 200 ms', () => {
  // Borne la durée ; ne détecte pas à lui seul l'absence du mémo de la recherche du plus proche
  // (sans lui : 51 à 58 ms mesurés, sous la borne).
  it.each(ZONE_MODES)('%s', (mode) => {
    const b = starInNarrowZone(2000, 6000, 60000)
    expect(bestOfThree(() => arranged(mode, b.items, b.edges))).toBeLessThan(200)
  })
})

describe("N-Z1 (f) étoile de 1 500 feuilles dont une sur 12 de 600 px de large, zone 6 000 × 18 000 : tout rangé, moins de 200 ms", () => {
  // Protège les cases étroites : sans elles, la grille « voisinage » ne tient pas et tout est retenu.
  it.each(ZONE_MODES)('%s', (mode) => {
    const b = starInNarrowZone(1500, 6000, 18000, 12)
    expect(arranged(mode, b.items, b.edges).kept, 'éléments retenus').toBe(0)
    expect(bestOfThree(() => arranged(mode, b.items, b.edges))).toBeLessThan(200)
  })
})

// N-Z2 : les trois tableaux de zone de `arrangeFakeEngine.ts`.
describe('N-Z2 tableaux de zone des tests : aucune violation, 2e passe 0, éléments retenus', () => {
  const BOARDS = [
    ['narrowZoneBoard', narrowZoneBoard, 0],
    ['wideStarZoneBoard', wideStarZoneBoard, 0],
    ['subzoneCornerBoard', subzoneCornerBoard, 2]
  ] as const
  const cases = BOARDS.flatMap(([name, make, kept]) => ZONE_MODES.map((mode) => [name, make, kept, mode] as const))
  it.each(cases)('%s / %s', (_name, make, kept, mode) => {
    const b = make()
    const r = arrangeBoard(input(mode, b.items, b.edges))
    // Par liens, sur un tableau SANS lien : il n'y a rien à ranger.
    if (mode === 'links' && b.edges.length === 0) {
      expect(r.kind).toBe('nothing')
      return
    }
    if (r.kind !== 'arranged') throw new Error(`rangement attendu, reçu ${r.kind}`)
    const second = arrangeBoard(input(mode, applyMoves(b.items, r.moves), b.edges))
    expect(arrangeViolations(b.items, r.moves, r.scopeIds), 'violations').toEqual([])
    expect(second.kind === 'arranged' ? second.moves : [], '2e passe').toEqual([])
    expect(r.kept, 'éléments retenus').toBe(kept)
  })
})
