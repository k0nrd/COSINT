/**
 * Verrou de lisibilité des liens après « Ranger » (T-0001).
 *
 * Les mesures sont celles du banc de mesure des liens, reprises dans `arrangeLinkGeometry.ts` :
 * fiches traversées par un lien, liens couchés l'un sur l'autre, croisements, zoom d'ajustement
 * et rapport de la boîte rangée.
 *
 * Origine des seuils : les passes de référence du moteur définitif, rosace d'une personne très
 * reliée comprise (`o3d-complet` : 54 lignes du banc d'origine ; `o3d-nouveaux` : 198 lignes des
 * nouveaux tableaux et des zones ; dossier durable COSINT-travail, links-impl). Règle de spec-links
 * §4.1.2 : fiches, couchés et croisements ≤ la valeur mesurée ; zoom ≥ la valeur de la boîte
 * exacte (largeur × hauteur, pas les valeurs déjà arrondies des passes) arrondie par défaut à
 * 3 décimales ; rapport ≤ la valeur de la boîte exacte arrondie par excès à 2 décimales.
 * Un seuil ne se relève jamais sans le dire dans la note de tâche et la spec.
 *
 * Lignes dont les seuils viennent de la rosace et non du socle : f (Intelligent et Par liens),
 * g25, f20, f30 et f40.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { arrangeBoard } from '@/lib/arrange'
import type { ArrangeInput, ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import { autoSide, scoreLinks } from '@/lib/treeLinkScore'
import { allVisibleNonZones, applyResult, arrangeViolations } from './arrangeFakeEngine'
import { LINK_BOARDS, type LinkBoardKey } from './arrangeLinkBoards'
import { autoAnchorSide, measureArranged, measureBoard } from './arrangeLinkGeometry'

// T-0019 : `event` (date de l'événement = date d'ajout) et `declutter` passent les mêmes invariants.
const MODES: ArrangeMode[] = ['smart', 'links', 'type', 'added', 'event', 'grid', 'declutter']

function input(key: LinkBoardKey, mode: ArrangeMode, reverse = false): ArrangeInput {
  const b = LINK_BOARDS[key]()
  const items = mode === 'event' ? b.items.map((i) => (i.kind === 'group' ? i : { ...i, eventStart: i.createdAt })) : b.items
  return {
    mode,
    items: reverse ? [...items].reverse() : items,
    edges: reverse ? [...b.edges].reverse() : b.edges,
    hiddenEdgeIds: new Set(),
    selectedIds: new Set(),
    prefs: { bucket: 'auto' },
    unlinkedChoice: 'all'
  }
}

function arranged(r: ArrangeResult): Extract<ArrangeResult, { kind: 'arranged' }> {
  if (r.kind !== 'arranged') throw new Error(`rangement attendu, reçu ${r.kind}`)
  return r
}

/** Boîte des éléments donnés, avec le zoom d'ajustement du banc et le rapport grand côté / petit côté. */
function fitBox(items: Array<{ x: number; y: number; width: number; height: number }>): { zoom: number; ratio: number } {
  const x0 = Math.min(...items.map((i) => i.x))
  const y0 = Math.min(...items.map((i) => i.y))
  const x1 = Math.max(...items.map((i) => i.x + i.width))
  const y1 = Math.max(...items.map((i) => i.y + i.height))
  const w = x1 - x0
  const h = y1 - y0
  return { zoom: Math.min(1920 / (1.2 * w), 1080 / (1.2 * h)), ratio: Math.max(w / h, h / w) }
}

// 1) L'aide reproduit le banc. Les lignes « avant » ne dépendent pas du moteur : elles restent
//    exactes (positions de départ, tracés automatiques).
describe("aide de mesure : identique au banc (lignes « avant », sans rangement)", () => {
  const AVANT: Record<'a' | 'e' | 'f' | 'g' | 'h' | 'eo', [number, number, number, number]> = {
    // fiches traversées, liens touchés, croisements, couchés
    a: [268, 75, 279, 45],
    e: [197, 65, 515, 130],
    f: [65, 34, 14, 66],
    g: [13, 10, 24, 31],
    h: [97, 43, 219, 46],
    eo: [244, 68, 499, 126]
  }
  it.each(Object.keys(AVANT) as Array<keyof typeof AVANT>)('tableau %s', (key) => {
    const b = LINK_BOARDS[key]()
    const m = measureBoard(b.items, b.edges)
    expect([m.cardHits, m.cardHitLinks, m.crossings, m.overlaps]).toEqual(AVANT[key])
  })
})

// 2) La règle des côtés est copiée dans l'aide : elle doit rester celle de BoardView.tsx, et celle
//    de l'estimateur du moteur doit être la même.
describe("règle des côtés : autoAnchorSide de BoardView.tsx = celle de l'aide = celle de l'estimateur", () => {
  const RULE = /function autoAnchorSide\([\s\S]*?\n}\n/
  const lf = (s: string): string => s.replace(/\r\n/g, '\n')

  it("même texte de fonction dans BoardView.tsx et dans l'aide (fins de ligne normalisées)", () => {
    const board = lf(readFileSync(resolve(__dirname, '..', 'src/renderer/src/flow/BoardView.tsx'), 'utf8'))
    const helper = lf(readFileSync(resolve(__dirname, 'arrangeLinkGeometry.ts'), 'utf8'))
    const fromBoard = board.match(RULE)?.[0]
    expect(fromBoard).toBeDefined()
    expect(helper.match(RULE)?.[0]).toBe(fromBoard)
  })

  it("l'estimateur donne le même côté que l'aide, sur des écarts choisis", () => {
    const deltas = [-300, -100, -1, 0, 1, 100, 300]
    for (const dx of deltas) for (const dy of deltas) expect(autoSide(dx, dy), `${dx},${dy}`).toBe(autoAnchorSide(0, 0, dx, dy))
  })

  it("l'estimateur donne le même côté que l'aide, sur toute la grille de −200 à 200 (pas de 10)", () => {
    for (let dx = -200; dx <= 200; dx += 10) for (let dy = -200; dy <= 200; dy += 10) expect(autoSide(dx, dy), `${dx},${dy}`).toBe(autoAnchorSide(0, 0, dx, dy))
  })
})

// 3) L'estimateur du moteur reste proche de la mesure du banc sur les tableaux rangés en Intelligent :
//    même nombre de fiches (±1 sur f), mêmes croisements, jamais plus de liens couchés.
describe('estimateur scoreLinks : proche du banc après rangement (Intelligent)', () => {
  it.each(['a', 'e', 'f'] as const)('tableau %s', (key) => {
    const inp = input(key, 'smart')
    const res = arranged(arrangeBoard(inp))
    const { metrics, after } = measureArranged(inp.items, inp.edges, res.moves)
    const cards = after.filter((i) => i.kind !== 'group' && !i.hidden)
    const index = new Map(cards.map((c, i) => [c.id, i]))
    const pairs: Array<[number, number]> = []
    for (const e of inp.edges) {
      const a = index.get(e.source)
      const b = index.get(e.target)
      if (a !== undefined && b !== undefined) pairs.push([a, b])
    }
    const est = scoreLinks(
      cards.map((c) => ({ x: c.x, y: c.y, w: c.width, h: c.height, cw: c.storedWidth, ch: c.storedHeight })),
      pairs
    )
    expect(Math.abs(est.cards - metrics.cardHits), 'fiches').toBeLessThanOrEqual(key === 'f' ? 1 : 0)
    expect(est.crossings, 'croisements').toBe(metrics.crossings)
    expect(est.lying, 'couchés').toBeLessThanOrEqual(metrics.overlaps)
  })
})

// 4) Le verrou : fiches traversées, liens couchés, croisements ≤ seuil ; zoom ≥ seuil et rapport ≤ seuil.
//    [fiches, couchés, croisements, zoom min, rapport max] ; zoom et rapport sont `null` dans une
//    zone (la zone garde sa taille : le zoom d'ajustement n'a pas de sens).
type Crit = [number, number, number, number | null, number | null]
const CRITERES: Record<string, Crit> = {
  // Tableau a : enquête de 84 éléments
  'a smart': [12, 16, 12, 0.285, 1.63],
  'a links': [12, 16, 12, 0.285, 1.63],
  'a type': [389, 304, 768, 0.361, 1.59],
  'a added': [162, 35, 80, 0.442, 1.74],
  'a grid': [252, 124, 416, 0.409, 2.12],
  // Tableau e : 4 personnes, notes et PDF
  'e smart': [29, 11, 23, 0.241, 1.31],
  'e links': [29, 11, 23, 0.241, 1.08],
  'e type': [215, 128, 374, 0.262, 1.15],
  'e added': [204, 131, 465, 0.375, 2.03],
  'e grid': [249, 169, 599, 0.465, 1.58],
  // Tableau f : une personne et 45 feuilles (rosace : aucune fiche traversée)
  'f smart': [0, 159, 4, 0.302, 1.03],
  'f links': [0, 159, 4, 0.302, 1.03],
  'f type': [146, 286, 31, 0.514, 1.32],
  'f added': [170, 281, 45, 0.644, 1.75],
  'f grid': [154, 311, 43, 0.668, 1.83],
  // Tableau g : 2 personnes qui partagent 10 attributs
  'g smart': [20, 4, 7, 0.655, 1.4],
  'g links': [20, 4, 7, 0.655, 1.4],
  'g type': [31, 16, 33, 0.995, 1.46],
  'g added': [43, 52, 25, 0.634, 1.41],
  'g grid': [40, 11, 27, 1.236, 1.78],
  // Tableau h : graphe de 40 éléments avec cycles. T-0041 : un de ses petits groupes devient radial
  // (avant : [19, 7, 4, 0.371, 1.51]).
  'h smart': [14, 7, 4, 0.361, 1.63],
  'h links': [14, 7, 4, 0.361, 1.63],
  'h type': [147, 63, 196, 0.368, 1.07],
  'h added': [90, 45, 147, 0.459, 1.61],
  'h grid': [129, 61, 265, 0.612, 1.95],
  // e aux tailles d'une vraie enquête
  'eo smart': [32, 20, 29, 0.219, 1.64],
  'eo links': [32, 20, 29, 0.219, 1.36],
  // 2 personnes de 25 attributs (rosace)
  'g25 smart': [0, 73, 0, 0.241, 1.36],
  'g25 links': [0, 73, 0, 0.241, 1.36],
  // 3 enquêtes de 84 sur un tableau : la 3e garde l'ancienne forme (budget)
  'a3 smart': [64, 39, 46, 0.142, 1.66],
  'a3 links': [64, 39, 46, 0.142, 1.66],
  // Note de synthèse reliée à 10 éléments. Seuils changés par T-0041 (forme radiale, 15/12/2026) :
  // avant [45, 32, 63, 0.262, 1.27] et [45, 32, 63, 0.369, 1.91]. Les liens sont bien plus lisibles ;
  // en échange, l'espace demandé par le propriétaire (rapport et zoom moins bons).
  'n10 smart': [4, 9, 7, 0.252, 1.79],
  'n10 links': [4, 9, 7, 0.252, 1.66],
  // Un pseudo relié à 60 comptes : pire que le vrac, valeurs de la référence gardées
  'c60 smart': [223, 574, 81, 0.396, 1.51],
  'c60 links': [223, 574, 81, 0.396, 1.51],
  // Étoiles de 12, 13 et 20 feuilles (rosace), puis de 30, 40 (rosace) et 60 feuilles (lignes « limite »)
  'f12 smart': [0, 4, 0, 0.9, 1.49],
  'f12 links': [0, 4, 0, 0.9, 1.49],
  'f13 smart': [0, 7, 0, 0.862, 1.73],
  'f13 links': [0, 7, 0, 0.862, 1.73],
  'f20 smart': [0, 0, 0, 0.625, 1.12],
  'f20 links': [0, 0, 0, 0.625, 1.12],
  'f30 smart': [0, 36, 2, 0.417, 1.01],
  'f30 links': [0, 36, 2, 0.417, 1.01],
  'f40 smart': [0, 107, 3, 0.332, 1.05],
  'f40 links': [0, 107, 3, 0.332, 1.05],
  'f60 smart': [195, 298, 80, 0.535, 1.64],
  'f60 links': [195, 298, 80, 0.535, 1.64],
  // Zones : e, eo et a rangés dans une zone, sans zoom ni rapport
  'z smart': [29, 11, 23, null, null],
  'z links': [29, 11, 23, null, null],
  'z6 smart': [50, 50, 64, null, null],
  'z6 links': [54, 50, 64, null, null],
  'z7 smart': [65, 23, 62, null, null],
  'z7 links': [92, 42, 97, null, null],
  'zp smart': [29, 11, 23, null, null],
  'zp links': [75, 29, 56, null, null],
  'zq smart': [65, 23, 62, null, null],
  'zq links': [91, 37, 81, null, null],
  'zr smart': [99, 33, 93, null, null],
  'zr links': [84, 37, 69, null, null],
  'za smart': [9, 21, 8, null, null],
  'za links': [9, 21, 8, null, null],
  'zan smart': [135, 31, 73, null, null],
  'zan links': [135, 31, 73, null, null],
  'zo smart': [83, 46, 96, null, null],
  'zo links': [123, 63, 183, null, null],
  'zo1 smart': [103, 56, 131, null, null],
  'zo1 links': [84, 59, 96, null, null],
  'zo2 smart': [64, 27, 63, null, null],
  'zo2 links': [94, 51, 106, null, null]
}

describe('verrou de lisibilité des liens après rangement (seuils de spec-links.md)', () => {
  it.each(Object.keys(CRITERES))('%s', (name) => {
    const [key, mode] = name.split(' ') as [LinkBoardKey, ArrangeMode]
    const [hits, overlaps, crossings, zoom, ratio] = CRITERES[name]
    const inp = input(key, mode)
    const res = arranged(arrangeBoard(inp))
    const { metrics: m, after } = measureArranged(inp.items, inp.edges, res.moves)
    const why = JSON.stringify(m.samples)
    expect(m.cardHits, `fiches traversées ${why}`).toBeLessThanOrEqual(hits)
    expect(m.overlaps, `liens couchés ${why}`).toBeLessThanOrEqual(overlaps)
    expect(m.crossings, `croisements ${why}`).toBeLessThanOrEqual(crossings)
    if (zoom !== null && ratio !== null) {
      const scope = new Set(res.scopeIds)
      const box = fitBox(after.filter((i) => scope.has(i.id)))
      expect(box.zoom, "zoom d'ajustement").toBeGreaterThanOrEqual(zoom)
      expect(box.ratio, 'rapport de la boîte').toBeLessThanOrEqual(ratio)
    }
  })
})

// 5) Point fixe et invariants : un second rangement ne déplace rien ; aucune règle d'espacement,
//    de zone ni de grille n'est violée. Q5 (a) (spec-q5a §7.2) : « Ranger » peut agrandir une zone
//    (zo en Intelligent et Par liens) ; le résultat est appliqué avec ses tailles (`applyResult`),
//    les violations tiennent compte de `zoneSizes` et la 2e passe ne rend ni déplacement ni taille.
const INVARIANT_BOARDS: LinkBoardKey[] = ['a', 'e', 'f', 'g', 'h', 'eo', 'z', 'zo']
const INVARIANT_CASES = INVARIANT_BOARDS.flatMap((k) => MODES.map((m) => [k, m] as const))

describe('formes rangées : 2e passe = 0, aucune violation', () => {
  it.each(INVARIANT_CASES)('%s / %s', (key, mode) => {
    const inp = input(key, mode)
    const res = arranged(arrangeBoard(inp))
    // Désencombrer : la portée est tout le visible (scopeIds ne liste que les déplacés et les
    // retenus) ; un déplacé se tient à 30 px de tout élément, rangeable ou non.
    const scope = mode === 'declutter' ? [...allVisibleNonZones(inp.items)] : res.scopeIds
    expect(arrangeViolations(inp.items, res.moves, scope, { zoneSizes: res.zoneSizes })).toEqual([])
    const second = arrangeBoard({ ...inp, items: applyResult(inp.items, res) })
    expect(second.kind === 'arranged' ? second.moves : []).toEqual([])
    expect(second.kind === 'arranged' ? second.zoneSizes : undefined, '2e passe : tailles de zone').toBeUndefined()
  })
})

// 6) Déterminisme : entrées inversées, même résultat (tailles de zone comprises, Q5 (a)).
describe('formes rangées : déterminisme (items et edges inversés)', () => {
  it.each(INVARIANT_CASES)('%s / %s', (key, mode) => {
    const a = arranged(arrangeBoard(input(key, mode)))
    const b = arranged(arrangeBoard(input(key, mode, true)))
    expect(b.moves).toEqual(a.moves)
    expect(b.kept).toBe(a.kept)
    expect(b.zoneSizes, 'tailles de zone').toEqual(a.zoneSizes)
  })
})
