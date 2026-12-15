/**
 * Tableaux des tests Q5 (a), « Ranger agrandit la zone » (spec-q5a §7.3, §7.4 et §8.3).
 *
 * Ce sont des copies EXACTES (mêmes ids, mêmes nombres, même ordre) des tableaux sur lesquels les
 * valeurs attendues ont été mesurées (COSINT-travail/links-impl/essais/q5a/bilan/valeurs-tests.md) :
 * - banc Q5 (`essais/q5a/bench/src/boards.ts`) : zo4, zh, zf, zg et les tableaux du §8.3
 *   (`ZONE_GROWTH_BOARDS`) ;
 * - cas des juges (`attaque2/invariants/cas2.ts`) : B1a, B1b, B2, CE1x, C2-nan-*, V1320-* ;
 * - sonde des valeurs (`bilan/sondes/valeurs.ts`) : C2-temoin, C2-NaN, C2-NaN-x, C2-zero, inf-w,
 *   inf-h, nan-w, eo-1500, et le moteur qui décale le 1er bloc (N-Q5-8 a) ;
 * - balayage aléatoire (`attaque2/code/gen.ts`) : `fuzzCase` (f0196) ;
 * - stress N-Q5-15 (`tools/q5-stress.ts`) : `q5StressCase` ;
 * - charge N-Q5-6 et durées N-Q5-9 (`calibrage/jeu.ts`, `tools/q5-perf.ts`,
 *   `bilan/sondes/perf-b.ts`) : `withBig2000`, `zanLinked`, `ZONE_GROWTH_LOAD_CASES` ;
 * - garde « C2 cadre intérieur » (agent « moteur », 04/12/2026) : `guardBoard`, à la date
 *   `T_GUARD`, avec les aides exportées `tree`, `placeIn` et `group` ;
 * - moteurs perturbés des filets du 2e passage (§6.3, revue du 04/12, T-02 et garde) :
 *   `perturbedEngine` et ses recettes nommées `shiftFirstBlockEngine` (N-Q5-8 a) et
 *   `shiftZonePlacementEngine` (garde « C2 cadre intérieur »).
 * Les 28 tableaux communs au banc (zo, zo1 à zo3, z à z8, zp, zq, zr, za, zan, eo…) viennent de
 * `LINK_BOARDS` (`arrangeLinkBoards.ts`), sans copie. Ceux de N-Q5-3 (`narrowZoneBoard`,
 * `wideStarZoneBoard`, `subzoneCornerBoard`, `boardItems`) viennent de `arrangeFakeEngine.ts`.
 *
 * Module pur et déterministe (graines fixes, aucune horloge) ; aucun import à l'exécution du
 * moteur réel (le moteur perturbé enveloppe celui que le test lui passe). Module sans nom en
 * `.test` : il est seulement importé par les tests.
 */
import type { ArrangeEngine, ArrangeItem, LayoutBlock, Point } from '@/lib/arrange/types'
import type { LayoutZone } from '@/lib/autoLayout'
import { boardItems, makeItem, rng, type TestBoard } from './arrangeFakeEngine'
import { LINK_BOARDS, inZone, linkBoardEO, linkBoardF, linkBoardG, linkBoardH, type LinkBoardKey } from './arrangeLinkBoards'

type Edge = TestBoard['edges'][number]

/** Tableau d'un test Q5 ; `t0` : date de référence, quand la source en a une. */
export interface ZoneGrowthBoard extends TestBoard {
  t0?: number
}

const DAY = 86_400_000
const HOUR = 3_600_000
/** Date des éléments ajoutés pour Q5 (T_Q5 du banc, T0 des juges) : lundi 23 novembre 2026, 9 h. */
const T_Q5 = new Date(2026, 10, 23, 9).getTime()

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

/** Le tableau, avec ses zones (éléments `group`, dans l'ordre des éléments). */
function withZones(items: ArrangeItem[], edges: Edge[]): ZoneGrowthBoard {
  return { items, edges, zones: items.filter((i) => i.kind === 'group') }
}

// ——— Tableaux du banc Q5 (bench/src/boards.ts) ———
// zo désigne la zone `zE` (−440, −440, 4 400 × 5 600), de bord droit 3 960 et de bas 5 160, qui
// contient (eo).

/** (zo) avec des éléments en plus (zones comprises) ; `zone` remplace des champs de la zone zE. */
function zoWith(extra: ArrangeItem[] = [], extraEdges: Edge[] = [], zone: Partial<ArrangeItem> = {}): ZoneGrowthBoard {
  const e = linkBoardEO()
  const zE = { ...item('zE', 'group', -440, -440, 4400, 5600, 'Enquête', e.t0), ...zone }
  const zones = [zE, ...extra.filter((i) => i.kind === 'group')]
  return { items: [...e.items, zE, ...extra], edges: [...e.edges, ...extraEdges], zones, t0: e.t0 }
}

/** Copie de (eo) : ids préfixés (liens et fiche de résultats compris), décalée de (dx, dy). */
export function eoCopy(prefix: string, dx: number, dy: number): { items: ArrangeItem[]; edges: Edge[] } {
  const e = linkBoardEO()
  return {
    items: e.items.map((i) => ({
      ...i,
      id: `${prefix}${i.id}`,
      x: i.x + dx,
      y: i.y + dy,
      ...(i.resultsSeedId ? { resultsSeedId: `${prefix}${i.resultsSeedId}` } : {})
    })),
    edges: e.edges.map((l) => ({ id: `${prefix}${l.id}`, source: `${prefix}${l.source}`, target: `${prefix}${l.target}` }))
  }
}

/** (zo4) comme (zo), mais la plus large fiche fait 430 (PDF F1, notes N1 et N5). */
function boardZO4(): ZoneGrowthBoard {
  const b = LINK_BOARDS.zo()
  const items = b.items.map((i) => (i.id === 'F1' || i.id === 'N1' || i.id === 'N5' ? { ...i, width: 430, storedWidth: 430 } : i))
  return { ...b, items }
}

/** (zoV100) / (zoV200) : zo + zone vide zV à 100 / 200 px à droite (1 000 × 5 600). */
function boardZOV(gap: number): ZoneGrowthBoard {
  return zoWith([item('zV', 'group', 3960 + gap, -440, 1000, 5600, 'Voisine', T_Q5)])
}

/** (zoVB) : zo + zV (4 060, −440, 1 000 × 5 600) + zB (−440, 5 260, 4 400 × 1 000). */
function boardZOVB(): ZoneGrowthBoard {
  const zV = item('zV', 'group', 4060, -440, 1000, 5600, 'Voisine', T_Q5)
  const zB = item('zB', 'group', -440, 5260, 4400, 1000, 'Dessous', T_Q5)
  return zoWith([zV, zB])
}

/** (zoC) : zo + 6 fiches `link` sans lien de 430 × 290 en (4 060, −440 + 400·k). */
function boardZOC(): ZoneGrowthBoard {
  const cards = Array.from({ length: 6 }, (_, k) =>
    item(`C${k}`, 'link', 4060, -440 + 400 * k, 430, 290, `source-web ${k}`, T_Q5 + 4 * DAY + k * HOUR)
  )
  return zoWith(cards)
}

/** (zoX) : zo + une image masquée de 430 × 300 en (4 060, 1 000). */
function boardZOX(): ZoneGrowthBoard {
  return zoWith([item('X0', 'image', 4060, 1000, 430, 300, 'image masquée', T_Q5 + 4 * DAY, { hidden: true })])
}

/** (zoHZ) : zo, avec la zone masquée par un filtre. */
function boardZOHZ(): ZoneGrowthBoard {
  return zoWith([], [], { hidden: true })
}

/** (zoP) / (zoPS) : zo dans une parente vide zP (−1 000, −1 000) de w × h. */
function boardZOP(w: number, h: number): ZoneGrowthBoard {
  return zoWith([item('zP', 'group', -1000, -1000, w, h, 'Parente', T_Q5)])
}

/** (zoR) : zo + zR (3 500, 3 000, 1 500 × 1 500), à cheval. */
function boardZOR(): ZoneGrowthBoard {
  return zoWith([item('zR', 'group', 3500, 3000, 1500, 1500, 'À cheval', T_Q5)])
}

/** (zoS) : zo + sous-zone zS (3 300, −396, 600 × 400) avec une fiche `link` de 200 × 80 en (3 500, −300). */
function boardZOS(): ZoneGrowthBoard {
  const zS = item('zS', 'group', 3300, -396, 600, 400, 'Sous-zone', T_Q5)
  const s0 = item('S0', 'link', 3500, -300, 200, 80, 'fiche de la sous-zone', T_Q5 + HOUR)
  return zoWith([zS, s0])
}

/** (zo2z) : zo + copie de (eo) (ids « b_ », +4 800 en x) dans zE2 (4 360, −440, 4 400 × 5 600). */
function boardZO2Z(): ZoneGrowthBoard {
  const c = eoCopy('b_', 4800, 0)
  const zE2 = item('zE2', 'group', 4360, -440, 4400, 5600, 'Enquête 2', T_Q5)
  return zoWith([zE2, ...c.items], c.edges)
}

/** (zoM) : zo + zone zM (−2 000, −2 000, 300 × 300) avec la chaîne a-b-c du test d'intégration (retenue). */
function boardZOM(): ZoneGrowthBoard {
  const zM = item('zM', 'group', -2000, -2000, 300, 300, 'Petite zone', T_Q5)
  const chain = [
    item('a', 'link', -1990, -1990, 200, 80, 'a', T_Q5 + 1000),
    item('b', 'link', -1990, -1850, 200, 80, 'b', T_Q5 + 2000),
    item('c', 'link', -1940, -1800, 200, 80, 'c', T_Q5 + 3000)
  ]
  const edges = [
    { id: 'ab', source: 'a', target: 'b' },
    { id: 'bc', source: 'b', target: 'c' }
  ]
  return zoWith([zM, ...chain], edges)
}

/** (zB1) : (z7) + zone X (3 700, −6 000, 6 000 × 5 440) avec une copie de (eo) (« x_ »). */
function boardZB1(): ZoneGrowthBoard {
  const z7 = LINK_BOARDS.z7()
  const X = item('X', 'group', 3700, -6000, 6000, 5440, 'X', T_Q5)
  const c = eoCopy('x_', 3700 + 440, -6000 + 440)
  return { items: [...z7.items, X, ...c.items], edges: [...z7.edges, ...c.edges], zones: [...z7.zones, X], t0: z7.t0 }
}

/** (zB2) : Y (0, 0, 9 000 × 6 100) avec (eo) (« y_ ») à gauche, et Z (4 466, 396, 4 400 × 5 600) dans Y avec (eo) (« z_ »). */
function boardZB2(): ZoneGrowthBoard {
  const Y = item('Y', 'group', 0, 0, 9000, 6100, 'Y', T_Q5)
  const Z = item('Z', 'group', 4466, 396, 4400, 5600, 'Z', T_Q5)
  const cy = eoCopy('y_', 440, 440)
  const cz = eoCopy('z_', 4466 + 440, 396 + 440)
  return { items: [Y, Z, ...cy.items, ...cz.items], edges: [...cy.edges, ...cz.edges], zones: [Y, Z], t0: linkBoardEO().t0 }
}

/** (zs14) : zone z (0, 0, 1 800 × 1 400) + étoile de 14 fiches `link` de 430 × 290 (h + 13 feuilles), tableau de N-Q5-10. */
function boardZS14(): ZoneGrowthBoard {
  const zone = item('z', 'group', 0, 0, 1800, 1400, 'Zone', T_Q5)
  const items: ArrangeItem[] = []
  const edges: Edge[] = []
  for (let i = 0; i < 14; i++) {
    const id = i === 0 ? 'h' : `f${String(i).padStart(2, '0')}`
    items.push(item(id, 'link', 22 + (i % 4) * 440, 66 + Math.floor(i / 4) * 330, 430, 290, i === 0 ? 'source principale' : `source ${i}`, T_Q5 + i * 60_000))
    if (i > 0) edges.push({ id: `e${String(i).padStart(2, '0')}`, source: 'h', target: id })
  }
  return { items: [...items, zone], edges, zones: [zone], t0: T_Q5 }
}

/** (zoD) : zo avec un coin en (−440,5 ; −440,25) et une zone de 4 400,37 × 5 600,61. */
function boardZOD(): ZoneGrowthBoard {
  return zoWith([], [], { x: -440.5, y: -440.25, width: 4400.37, height: 5600.61, storedWidth: 4400.37, storedHeight: 5600.61 })
}

/**
 * Tableaux du banc Q5 absents de `LINK_BOARDS`, par clé (clés et contenus de `BOARDS` du banc).
 * zh, zf, zg : (h), (f) et (g) resserrés dans une zone (`inZone` du dépôt, comme le banc).
 */
export const ZONE_GROWTH_BOARDS = {
  zo4: boardZO4,
  zh: (): ZoneGrowthBoard => inZone(linkBoardH(), 2400, 2600),
  zf: (): ZoneGrowthBoard => inZone(linkBoardF(), 2400, 2600),
  zg: (): ZoneGrowthBoard => inZone(linkBoardG(), 1800, 1800),
  zoV100: (): ZoneGrowthBoard => boardZOV(100),
  zoV200: (): ZoneGrowthBoard => boardZOV(200),
  zoVB: boardZOVB,
  zoC: boardZOC,
  zoX: boardZOX,
  zoHZ: boardZOHZ,
  zoP: (): ZoneGrowthBoard => boardZOP(9000, 9000),
  zoPS: (): ZoneGrowthBoard => boardZOP(5800, 7000),
  zoR: boardZOR,
  zoS: boardZOS,
  zo2z: boardZO2Z,
  zoM: boardZOM,
  zB1: boardZB1,
  zB2: boardZB2,
  zs14: boardZS14,
  zoD: boardZOD
} as const
export type ZoneGrowthBoardKey = keyof typeof ZONE_GROWTH_BOARDS

/** Un tableau par sa clé du banc : `LINK_BOARDS` d'abord, puis `ZONE_GROWTH_BOARDS`. */
export function boardByKey(key: LinkBoardKey | ZoneGrowthBoardKey): ZoneGrowthBoard {
  return key in LINK_BOARDS ? LINK_BOARDS[key as LinkBoardKey]() : ZONE_GROWTH_BOARDS[key as ZoneGrowthBoardKey]()
}

// ——— Cas des juges (attaque/cas.ts, attaque2/invariants/cas2.ts) ———

/** Zone (élément `group`) ; `t0` : date de création (T_Q5 des juges ; `T_GUARD` pour la garde). */
export function group(id: string, x: number, y: number, w: number, h: number, extra: Partial<ArrangeItem> = {}, t0 = T_Q5): ArrangeItem {
  return { id, kind: 'group', x, y, width: w, height: h, storedWidth: w, storedHeight: h, title: id, createdAt: t0, ...extra }
}

function card(id: string, x: number, y: number, w: number, h: number, extra: Partial<ArrangeItem> = {}): ArrangeItem {
  return { id, kind: 'link', x, y, width: w, height: h, storedWidth: w, storedHeight: h, title: id, createdAt: T_Q5 + 1000, ...extra }
}

const TREE_SIZES: Array<[number, number, ArrangeItem['kind'], string | undefined]> = [
  [260, 98, 'entity', 'username'],
  [260, 98, 'entity', 'email_address'],
  [280, 200, 'entity', 'account_profile'],
  [430, 290, 'link', undefined],
  [260, 98, 'entity', 'phone_number'],
  [430, 300, 'image', undefined],
  [250, 260, 'text', undefined]
]

/**
 * Arbre d'enquête de n éléments : une personne, puis des niveaux (7 enfants à la racine, puis
 * les nœuds suivants à tour de rôle) ; `cross` liens transverses. Positions (0, 0) : `placeIn`
 * les pose ensuite. `t0` : date de la personne, les enfants suivent de minute en minute (T_Q5
 * des juges ; `T_GUARD` pour la garde : la date fixe les rangs, donc les valeurs attendues).
 */
export function tree(prefix: string, n: number, seed: number, cross = 0, t0 = T_Q5): { items: ArrangeItem[]; edges: Edge[] } {
  const r = rng(seed)
  const items: ArrangeItem[] = [
    { id: `${prefix}P`, kind: 'entity', x: 0, y: 0, width: 280, height: 160, storedWidth: 280, storedHeight: 160, title: `${prefix} personne`, createdAt: t0, entityType: 'person' }
  ]
  const edges: Edge[] = []
  const parents: string[] = [`${prefix}P`]
  let next = 0
  for (let i = 1; i < n; i++) {
    const parent = i <= 7 ? `${prefix}P` : parents[1 + (next++ % Math.max(1, parents.length - 1))]
    const s = TREE_SIZES[Math.floor(r() * TREE_SIZES.length)]
    const id = `${prefix}${String(i).padStart(3, '0')}`
    items.push({ id, kind: s[2], x: 0, y: 0, width: s[0], height: s[1], storedWidth: s[0], storedHeight: s[1], title: `${prefix} ${i}`, createdAt: t0 + i * 60_000, ...(s[3] ? { entityType: s[3] } : {}) })
    edges.push({ id: `${prefix}e${i}`, source: parent, target: id })
    parents.push(id)
  }
  for (let k = 0; k < cross; k++) {
    const a = 1 + Math.floor(r() * (n - 1))
    const b = 1 + Math.floor(r() * (n - 1))
    if (a === b) continue
    edges.push({ id: `${prefix}x${k}`, source: items[a].id, target: items[b].id })
  }
  return { items, edges }
}

/** Pose les éléments en grille de CENTRES strictement dans le rectangle (recouvrements permis). */
export function placeIn(items: ArrangeItem[], x: number, y: number, w: number, h: number): ArrangeItem[] {
  const n = items.length
  const cols = Math.max(1, Math.ceil(Math.sqrt((n * w) / Math.max(1, h))))
  const rows = Math.max(1, Math.ceil(n / cols))
  const sx = w / cols
  const sy = h / rows
  return items.map((it, k) => {
    const cx = x + ((k % cols) + 0.5) * sx
    const cy = y + (Math.floor(k / cols) + 0.5) * sy
    return { ...it, x: Math.round(cx - it.storedWidth / 2), y: Math.round(cy - it.storedHeight / 2) }
  })
}

/** Zone + arbre de n éléments dont les centres sont dans la zone. */
function zoneTree(id: string, x: number, y: number, w: number, h: number, prefix: string, n: number, seed: number): { zone: ArrangeItem; items: ArrangeItem[]; edges: Edge[] } {
  const zone = group(id, x, y, w, h)
  const t = tree(prefix, n, seed)
  return { zone, items: placeIn(t.items, x + 40, y + 60, Math.max(80, w - 80), Math.max(80, h - 100)), edges: t.edges }
}

/** Petites fiches : toutes à 260 × 98. */
const small = (list: ArrangeItem[]): ArrangeItem[] => list.map((i) => ({ ...i, width: 260, height: 98, storedWidth: 260, storedHeight: 98 }))

/**
 * B1 (une voisine W en diagonale, en haut à droite de Z ; Z, arbre de 22, grandit vers la droite).
 * 'a' : W petite (1 800 × 300, avant Z), qui grandit vers le bas ; 'b' : W grande (3 000 × 1 000, après Z).
 * Clés des juges : `B1a-gx${gx}-gy${gy}`, `B1b-gx${gx}-gy${gy}` (N-Q5-8 b : gx 100, gy 80).
 */
export function caseB1(variant: 'a' | 'b', gx: number, gy: number): ZoneGrowthBoard {
  const z = zoneTree('Z', 0, 0, 1700, 1600, 'z', 22, 901)
  if (variant === 'a') {
    const W = group('W', 1700 + gx, -(300 + gy), 1800, 300)
    const tw = tree('w', 11, 702)
    return withZones([z.zone, ...z.items, W, ...placeIn(small(tw.items), W.x + 30, W.y + 30, 1740, 240)], [...z.edges, ...tw.edges])
  }
  const W2 = group('W', 1700 + gx, -(1000 + gy), 3000, 1000)
  const tw2 = tree('w', 30, 601)
  return withZones([z.zone, ...z.items, W2, ...placeIn(tw2.items, W2.x + 40, W2.y + 60, 2920, 900)], [...z.edges, ...tw2.edges])
}

/**
 * B2 (la parente P grandit ; la sous-zone S, collée à son bord droit, n'aurait de la place qu'au
 * clic suivant : contrôle C3). `tag` : position de S ('coin' : y 2 340, h 630 ; 'droite' : y 1 000,
 * h 630 ; 'coin-haut' : y 2 100, h 870). Clé des juges : `B2-${tag}-g${seed}` (graines 601, 1601).
 */
export function caseB2(tag: 'coin' | 'droite' | 'coin-haut', seed: number): ZoneGrowthBoard {
  const [sy, sh] = tag === 'coin' ? [2340, 630] : tag === 'droite' ? [1000, 630] : [2100, 870]
  const P = group('P', 0, 0, 1800, 3000)
  const tp = tree('p', 20, seed)
  const pItems = placeIn(tp.items, 40, 60, 700, 2000)
  const S = group('S', 1800 - 30 - 1000, sy, 1000, sh)
  const ts = tree('s', 11, 702)
  const sItems = placeIn(small(ts.items), S.x + 30, S.y + 50, 940, sh - 80)
  return withZones([P, S, ...pItems, ...sItems], [...tp.edges, ...ts.edges])
}

/**
 * CE1 (contrôle C1) : G (42 000 × 1 100, arbre de 20 avec `cross` liens transverses) et T
 * (7 200 × 7 800, arbres de 150 et de `un`). Clé des juges : `CE1x-c${cross}-s${seed}` (un = 75),
 * sinon `CE1x-c${cross}-s${seed}-u${un}`.
 */
export function caseCE1x(cross: number, seed: number, un = 75): ZoneGrowthBoard {
  const G = group('G', 0, 0, 42000, 1100)
  const tg = tree('g', 20, seed, cross)
  const gItems = placeIn(tg.items, 40, 60, 41920, 1000)
  const T = group('T', 0, 1100 + 400, 7200, 7800)
  const t1 = tree('t', 150, 1100)
  const t2 = tree('u', un, 1101)
  const tItems = placeIn([...t1.items, ...t2.items], T.x + 40, T.y + 60, 7120, 7700)
  return withZones([G, ...gItems, T, ...tItems], [...tg.edges, ...t1.edges, ...t2.edges])
}

/** C2 (cas2) : zo décalée de −4 400 en x, plus une fiche à (NaN, NaN), masquée ou visible. */
function caseC2Nan(hidden: boolean): ZoneGrowthBoard {
  const zo = LINK_BOARDS.zo()
  const shifted = zo.items.map((i) => ({ ...i, x: i.x - 4400, y: i.y }))
  const extra = hidden ? card('H0', NaN, NaN, 200, 80, { hidden: true }) : card('V0', NaN, NaN, 200, 80)
  return withZones([...shifted, extra], zo.edges)
}

/** V1320 (cas2) : voisine zV à 60 + 1 320 px du bord droit de zE ; 'decimal' : coin et largeur de zE décimaux. */
function caseV1320(decimal: boolean): ZoneGrowthBoard {
  const zo = LINK_BOARDS.zo()
  const zE = zo.items.find((i) => i.kind === 'group')!
  const R = zE.x + zE.storedWidth
  if (!decimal) return withZones([...zo.items, group('zV', R + 60 + 1320, -440, 1000, 5600)], zo.edges)
  const zoNoZone = zo.items.filter((i) => i.kind !== 'group')
  const zx = -440.07
  const W = 4400.03
  const X = zx + W + 60 + 1320
  const z = { ...zE, x: zx, width: W, storedWidth: W }
  return withZones([...zoNoZone, z, group('zV', X, -440, 1000, 5600)], zo.edges)
}

/** C2 « divers » (sonde des valeurs) : zo décalée de −4 500 en x, plus une fiche masquée 200 × 80 (ou rien). */
function caseC2Divers(hiddenCard: { id: string; x: number; y: number } | null): ZoneGrowthBoard {
  const zo = LINK_BOARDS.zo()
  const sh = zo.items.map((i) => ({ ...i, x: i.x - 4500 }))
  return withZones(hiddenCard ? [...sh, card(hiddenCard.id, hiddenCard.x, hiddenCard.y, 200, 80, { hidden: true })] : sh, zo.edges)
}

/** Taille non finie (sonde des valeurs) : le 1er élément relié de zo (P1) reçoit `patch`. */
function caseNonFinite(patch: Partial<ArrangeItem>): ZoneGrowthBoard {
  const zo = LINK_BOARDS.zo()
  const victim = zo.items.find((i) => i.kind !== 'group' && zo.edges.some((e) => e.target === i.id || e.source === i.id))!
  return withZones(zo.items.map((i) => (i.id === victim.id ? { ...i, ...patch } : i)), zo.edges)
}

// ——— Balayage aléatoire (attaque2/code/gen.ts) ———

const FUZZ_SIZES: Array<[number, number, ArrangeItem['kind']]> = [
  [260, 98, 'entity'],
  [260, 98, 'entity'],
  [280, 200, 'entity'],
  [430, 290, 'link'],
  [430, 300, 'image'],
  [250, 260, 'text']
]

/** Arbre de n fiches en grille de centres dans le rectangle ; part `measured` de tailles mesurées ≠ stockées. */
function fuzzTreeIn(prefix: string, n: number, r: () => number, x: number, y: number, w: number, h: number, measured: number): { items: ArrangeItem[]; edges: Edge[] } {
  const items: ArrangeItem[] = []
  const edges: Edge[] = []
  const cols = Math.max(1, Math.ceil(Math.sqrt((n * w) / Math.max(1, h))))
  const rows = Math.max(1, Math.ceil(n / cols))
  for (let i = 0; i < n; i++) {
    const s = FUZZ_SIZES[Math.floor(r() * FUZZ_SIZES.length)]
    const cx = x + ((i % cols) + 0.5) * (w / cols)
    const cy = y + (Math.floor(i / cols) + 0.5) * (h / rows)
    const it = card(`${prefix}${String(i).padStart(3, '0')}`, Math.round(cx - s[0] / 2), Math.round(cy - s[1] / 2), s[0], s[1], { kind: s[2] })
    // Taille mesurée ≠ taille stockée (le centre reste calculé sur la taille stockée).
    if (r() < measured) {
      const dw = Math.round((r() - 0.3) * 120)
      const dh = Math.round((r() - 0.3) * 80)
      it.width = Math.max(40, s[0] + dw)
      it.height = Math.max(30, s[1] + dh)
    }
    items.push(it)
    if (i > 0) {
      const parent = i <= 6 ? 0 : 1 + Math.floor(r() * (i - 1))
      edges.push({ id: `${prefix}e${i}`, source: `${prefix}${String(parent).padStart(3, '0')}`, target: it.id })
    }
  }
  return { items, edges }
}

/**
 * Cas du balayage aléatoire de l'attaque « code » (`genCase(seed)` de gen.ts, clé `f${seed}` sur
 * 4 chiffres) : zone Z avec un arbre de 12 à 56, voisines, sous-zone, parente, masqués, arbre hors
 * zone, sans-lien, 2e zone, tirés à la graine `seed · 7 919 + 17`.
 */
export function fuzzCase(seed: number): ZoneGrowthBoard & { key: string; note: string } {
  const r = rng(seed * 7919 + 17)
  const notes: string[] = []
  const n = 12 + Math.floor(r() * 45)
  const side = Math.sqrt(n * 300000)
  const zx = Math.round((r() - 0.5) * 2000) + (r() < 0.3 ? Math.round(r() * 99) / 100 : 0)
  const zy = Math.round((r() - 0.5) * 2000) + (r() < 0.3 ? Math.round(r() * 99) / 100 : 0)
  const zw = Math.max(700, Math.round(side * (0.45 + r() * 0.5))) + (r() < 0.3 ? Math.round(r() * 99) / 100 : 0)
  const zh = Math.max(600, Math.round(side * (0.6 + r() * 0.7))) + (r() < 0.3 ? Math.round(r() * 99) / 100 : 0)
  const Z = group('Z', zx, zy, zw, zh)
  const items: ArrangeItem[] = [Z]
  const edges: Edge[] = []
  const t = fuzzTreeIn('t', n, r, zx + 30, zy + 60, zw - 60, zh - 90, r() < 0.4 ? 0.5 : 0)
  items.push(...t.items)
  edges.push(...t.edges)
  notes.push(`arbre ${n} dans ${zw}×${zh}`)
  const R = zx + zw
  const B = zy + zh
  const gapOf = (): number => [40, 59, 60, 61, 82, 121, 150, 200, 300, 400][Math.floor(r() * 10)]
  if (r() < 0.35) {
    const g = gapOf()
    items.push(group('V', R + g, zy + Math.round((r() - 0.5) * 600), 600 + Math.round(r() * 800), zh + Math.round((r() - 0.5) * 800)))
    notes.push(`voisine droite ${g}`)
  }
  if (r() < 0.25) {
    const g = gapOf()
    items.push(group('W', zx + Math.round((r() - 0.5) * 600), B + g, zw + Math.round(r() * 800), 500 + Math.round(r() * 500)))
    notes.push(`voisine bas ${g}`)
  }
  if (r() < 0.25) {
    const sw = 300 + Math.round(r() * 400)
    const sh = 200 + Math.round(r() * 300)
    const d = [0, 10, 22, 30, 60][Math.floor(r() * 5)]
    const sx = R - sw - d
    const sy = r() < 0.5 ? zy + 60 : B - sh - d
    const hidden = r() < 0.3
    items.push(group('S', sx, sy, sw, sh, hidden ? { hidden: true } : {}))
    if (r() < 0.6) items.push(card('s1', sx + 40, sy + 60, 200, 80))
    notes.push(`sous-zone à ${d} du bord${hidden ? ' (masquée)' : ''}`)
  }
  if (r() < 0.25) {
    const pr = [0, 22, 30, 200, 600, 2000][Math.floor(r() * 6)]
    const pb = [0, 22, 30, 200, 600, 2000][Math.floor(r() * 6)]
    items.push(group('P', zx - 200, zy - 200, zw + 200 + pr, zh + 200 + pb, r() < 0.2 ? { hidden: true } : {}))
    notes.push(`parente marges ${pr}/${pb}`)
  }
  const hiddenCount = r() < 0.4 ? 1 + Math.floor(r() * 3) : 0
  for (let k = 0; k < hiddenCount; k++) {
    const w = 200 + Math.round(r() * 300)
    const h = 80 + Math.round(r() * 200)
    const d = [-2, -1, 0, 1, 2, 30, 61, 120][Math.floor(r() * 8)]
    const right = r() < 0.6
    const cx = right ? R + d : zx + r() * zw
    const cy = right ? zy + r() * zh : B + d
    items.push(card(`h${k}`, cx - w / 2, cy - h / 2, w, h, { hidden: true, kind: 'image' }))
    notes.push(`masqué ${right ? 'droite' : 'bas'} ${d}`)
  }
  if (r() < 0.3) {
    const g = [0, 20, 61, 120, 200][Math.floor(r() * 5)]
    const o = fuzzTreeIn('o', 6 + Math.floor(r() * 6), r, R + g, zy + r() * zh * 0.5, 1400, 900, 0)
    items.push(...o.items)
    edges.push(...o.edges)
    notes.push(`arbre hors zone à ${g}`)
  }
  if (r() < 0.3) {
    const k = 2 + Math.floor(r() * 6)
    for (let i = 0; i < k; i++) items.push(card(`u${i}`, Math.round(zx + 40 + r() * (zw - 300)), Math.round(zy + 60 + r() * (zh - 200)), 240, 100, { kind: 'text' }))
    notes.push(`${k} sans-lien dans Z`)
  }
  if (r() < 0.2) {
    const n2 = 12 + Math.floor(r() * 20)
    const s2 = Math.sqrt(n2 * 300000) * 0.6
    const below = r() < 0.5
    const x2 = below ? zx : R + 400 + Math.round(r() * 400)
    const y2 = below ? B + 400 + Math.round(r() * 400) : zy
    items.push(group('Z2', x2, y2, Math.round(s2), Math.round(s2 * 1.2)))
    const t2 = fuzzTreeIn('q', n2, r, x2 + 30, y2 + 60, s2 - 60, s2 * 1.2 - 90, 0)
    items.push(...t2.items)
    edges.push(...t2.edges)
    notes.push(`2e zone (${n2}) ${below ? 'dessous' : 'à droite'}`)
  }
  return { ...withZones(items, edges), key: `f${String(seed).padStart(4, '0')}`, note: notes.join(', ') }
}

// ——— Stress N-Q5-15 (tools/q5-stress.ts) ———

/** Date de référence du stress : 1er avril 2026, 9 h. */
const T_STRESS = new Date(2026, 3, 1, 9).getTime()
const STRESS_ENTITY = ['person', 'username', 'email_address', 'phone_number', 'url', 'account_profile']

/**
 * Tableau n° i du stress N-Q5-15 (`genCase(i)` de q5-stress.ts, graine 70 001 + 7 919·i) : une
 * zone étroite ZN (50 à 95 % de la largeur naturelle estimée) avec un arbre de 12 à 120
 * éléments, 0 à 2 sous-zones près des bords, 0 à 2 voisines à 60-200 px, une zone à cheval
 * (≈ 20 %), ≈ 2 % de masqués près des bords, 0 à 30 fiches hors zone, 10 % de zones décimales.
 * `name` : `q5s-NNN` ; `tags` : caractéristiques (dégagé, sous-zone, voisine-droite…).
 */
export function q5StressCase(i: number): ZoneGrowthBoard & { name: string; tags: string[] } {
  const r = rng(70_001 + i * 7919)
  const U = (a: number, b: number): number => a + r() * (b - a)
  const I = (a: number, b: number): number => a + Math.floor(r() * (b - a + 1))
  const items: ArrangeItem[] = []
  const edges: Edge[] = []
  const tags: string[] = []
  let eid = 0
  const link = (s: string, t: string): void => {
    edges.push({ id: `e${String(eid++).padStart(4, '0')}`, source: s, target: t })
  }
  // Fiche d'entité ; taille stockée parfois plus petite (fiche à hauteur automatique).
  const entity = (id: string, x: number, y: number, extra: Partial<ArrangeItem> = {}): ArrangeItem => {
    const w = 180 + Math.round(r() * 160)
    const h = 60 + Math.round(r() * 180)
    const sh = r() < 0.3 ? Math.max(40, h - Math.round(r() * 80)) : h
    return {
      id,
      kind: 'entity',
      entityType: STRESS_ENTITY[Math.floor(r() * STRESS_ENTITY.length)],
      x: Math.round(x),
      y: Math.round(y),
      width: w,
      height: h,
      storedWidth: w,
      storedHeight: sh,
      title: id,
      createdAt: T_STRESS + Math.floor(r() * 20) * 86_400_000 + Math.floor(r() * 3_600_000),
      ...extra
    }
  }
  const file = (id: string, x: number, y: number): ArrangeItem =>
    makeItem({ id, kind: 'file', title: `${id}.pdf`, mime: 'application/pdf', x: Math.round(x), y: Math.round(y), width: 260, height: 160, createdAt: T_STRESS + Math.floor(r() * 9) * 86_400_000 })
  const zoneItem = (id: string, x: number, y: number, w: number, h: number): ArrangeItem =>
    makeItem({ id, kind: 'group', x, y, width: w, height: h, createdAt: T_STRESS })

  // ——— Zone étroite principale ———
  // 35 % de tableaux « dégagés » : ni voisine, ni zone à cheval, masqués seulement à l'intérieur
  // du bord, fiches hors zone loin. Ils éprouvent le chemin « agrandi » ; les autres, les collisions.
  const clean = r() < 0.35
  if (clean) tags.push('dégagé')
  const n = I(12, 120)
  const decimal = r() < 0.1
  const zx = decimal ? -0.5 : 0
  const zy = decimal ? 0.25 : 0
  // Forme naturelle des arbres estimée en 16:9 (cadrage de référence 1 600 × 900), d'aire
  // ≈ 280 000 px² par élément. Largeur : 50 à 95 % de la largeur naturelle ; hauteur : 95 à 130 %
  // de la hauteur naturelle (70 % des tableaux) ou 60 à 95 % (30 % : les deux manquent).
  const natW = Math.sqrt((280_000 * n * 16) / 9)
  const natH = Math.sqrt((280_000 * n * 9) / 16)
  const both = r() < 0.3
  if (both) tags.push('étroite-et-basse')
  const zw = Math.round(Math.min(9000, Math.max(1300, U(0.5, 0.95) * natW))) + (decimal ? 0.37 : 0)
  const zh = Math.max(1200, Math.round(natH * (both ? U(0.6, 0.95) : U(0.95, 1.3)))) + (decimal ? 0.61 : 0)
  items.push(zoneItem('ZN', zx, zy, zw, zh))
  if (decimal) tags.push('décimale')
  tags.push(n >= 60 ? 'arbre≥60' : 'arbre<60')
  // Arbre : la moitié « en étoile » (60 % des fiches pendues aux 3 premières), l'autre moitié
  // récursif aléatoire ; plus 0 à 15 % de liens transverses ; centres dans la zone.
  const star = r() < 0.5
  tags.push(star ? 'étoile' : 'récursif')
  const treeIds: string[] = []
  for (let k = 0; k < n; k++) {
    const id = `t${String(k).padStart(3, '0')}`
    items.push(entity(id, zx + 30 + r() * (zw - 400), zy + 60 + r() * (zh - 300)))
    if (k > 0) link(treeIds[star && r() < 0.6 ? Math.floor(r() * Math.min(k, 3)) : Math.floor(r() * k)], id)
    treeIds.push(id)
  }
  const cross = [0, 0.05, 0.15][I(0, 2)]
  for (let k = 0; k < Math.round(n * cross); k++) {
    const a = Math.floor(r() * n)
    const b = Math.floor(r() * n)
    if (a !== b) link(treeIds[a], treeIds[b])
  }
  // Sans-lien dans la zone.
  for (let k = 0, m = I(0, 6); k < m; k++) items.push(file(`u${k}`, zx + 30 + r() * (zw - 400), zy + 60 + r() * (zh - 300)))

  // ——— 0 à 2 sous-zones près des bords ———
  const nSub = r() < 0.4 ? 0 : r() < 0.67 ? 1 : 2
  for (let s = 0; s < nSub; s++) {
    const sw = Math.round(U(300, 800))
    const sh = Math.round(U(250, 600))
    if (zw < sw + 60 || zh < sh + 120) continue
    const right = r() < 0.5
    const sx = right ? zx + zw - sw - Math.round(r() * 80) : zx + Math.round(r() * (zw - sw - 20))
    const sy = right ? zy + 60 + Math.round(r() * (zh - sh - 80)) : zy + zh - sh - Math.round(r() * 80)
    items.push(zoneItem(`S${s}`, sx, sy, sw, sh))
    const members: string[] = []
    for (let k = 0, m = I(0, 3); k < m && sw >= 260 && sh >= 160; k++) {
      const id = `s${s}_${k}`
      items.push(makeItem({ id, kind: 'link', title: id, x: Math.round(sx + 20 + r() * (sw - 240)), y: Math.round(sy + 50 + r() * (sh - 140)), width: 200, height: 80, createdAt: T_STRESS + k }))
      members.push(id)
    }
    if (members.length >= 2 && r() < 0.6) link(members[0], members[1])
    if (!tags.includes('sous-zone')) tags.push('sous-zone')
  }

  // ——— 0 à 2 voisines à 60-200 px, à droite ou dessous ———
  const nNb = clean ? 0 : I(0, 2)
  for (let v = 0; v < nNb; v++) {
    const gap = Math.round(U(60, 200))
    const vw = Math.round(U(400, 2000))
    const vh = Math.round(U(400, 3000))
    const right = r() < 0.6
    const vx = right ? Math.ceil(zx + zw) + gap : Math.round(zx - 300 + r() * zw)
    const vy = right ? Math.round(zy - 300 + r() * zh) : Math.ceil(zy + zh) + gap
    items.push(zoneItem(`V${v}`, vx, vy, vw, vh))
    const kind = r()
    if (kind < 0.5) {
      // vide
    } else if (kind < 0.8) {
      for (let k = 0, m = I(1, 4); k < m && vw >= 320 && vh >= 260; k++) items.push(file(`v${v}_${k}`, vx + 20 + r() * (vw - 300), vy + 50 + r() * (vh - 220)))
    } else if (vw >= 420 && vh >= 320) {
      const ids: string[] = []
      for (let k = 0, m = I(3, 14); k < m; k++) {
        const id = `v${v}_t${String(k).padStart(2, '0')}`
        items.push(entity(id, vx + 20 + r() * (vw - 380), vy + 50 + r() * (vh - 300)))
        if (k > 0) link(ids[Math.floor(r() * k)], id)
        ids.push(id)
      }
    }
    const tag = right ? 'voisine-droite' : 'voisine-dessous'
    if (!tags.includes(tag)) tags.push(tag)
  }

  // ——— 20 % : une zone à cheval sur le bord droit ou bas (31 % des tableaux non dégagés) ———
  if (!clean && r() < 0.31) {
    const ww = Math.round(U(400, 1500))
    const wh = Math.round(U(400, 1500))
    const onRight = r() < 0.5
    const wx = onRight ? Math.round(zx + zw - ww * U(0.2, 0.8)) : Math.round(zx + r() * Math.max(1, zw - ww))
    const wy = onRight ? Math.round(zy + r() * Math.max(1, zh - wh)) : Math.round(zy + zh - wh * U(0.2, 0.8))
    items.push(zoneItem('W', wx, wy, ww, wh))
    for (let k = 0, m = I(0, 3); k < m && ww >= 320 && wh >= 260; k++) items.push(file(`w${k}`, wx + 20 + r() * (ww - 300), wy + 50 + r() * (wh - 220)))
    tags.push('à-cheval')
  }

  // ——— 0 à 30 fiches hors zone (60 % sans lien, 40 % en petits arbres, parfois reliées à l'arbre de la zone) ———
  // 30 % près du bord droit (0 à 400 px), 20 % près du bas, 50 % loin à gauche.
  const nOut = I(0, 30)
  let chain: string[] = []
  for (let k = 0; k < nOut; k++) {
    const where = clean ? 1 : r()
    const x = where < 0.3 ? zx + zw + r() * 400 : where < 0.5 ? zx - 200 + r() * zw : zx - 600 - r() * 2400
    const y = where < 0.3 ? zy - 200 + r() * zh : where < 0.5 ? zy + zh + r() * 400 : zy - 500 + r() * zh
    const id = `o${String(k).padStart(2, '0')}`
    if (r() < 0.6) {
      items.push(file(id, x, y))
      chain = []
    } else {
      items.push(entity(id, x, y))
      if (chain.length && r() < 0.8) link(chain[Math.floor(r() * chain.length)], id)
      else if (r() < 0.1) link(treeIds[Math.floor(r() * n)], id)
      chain.push(id)
      if (chain.length >= 6) chain = []
    }
  }
  if (nOut >= 10) tags.push('hors-zone≥10')

  // ——— ≈ 2 % de masqués près des bords droit et bas (dedans ou dehors, à ±150 px) ———
  const nonZone = items.filter((it) => it.kind !== 'group').length
  const nHidden = Math.floor(nonZone * 0.02 + r())
  for (let k = 0; k < nHidden; k++) {
    const right = r() < 0.5
    // Centre à ±150 px du bord (dedans ou dehors) ; tableau dégagé : dedans seulement (−150 à −10 px).
    const off = clean ? -150 + r() * 140 : -150 + r() * 300
    const x = right ? zx + zw + off - 130 : zx + r() * Math.max(1, zw - 260)
    const y = right ? zy + r() * Math.max(1, zh - 160) : zy + zh + off - 80
    items.push(makeItem({ id: `hid${k}`, kind: 'image', title: `masqué ${k}`, x: Math.round(x), y: Math.round(y), width: 260, height: 160, createdAt: T_STRESS, hidden: true }))
  }
  if (nHidden) tags.push('masqués')
  return { ...withZones(items, edges), name: `q5s-${String(i).padStart(3, '0')}`, tags }
}

// ——— Charge N-Q5-6 et durées N-Q5-9 (calibrage/jeu.ts, tools/q5-perf.ts, bilan/sondes/perf-b.ts) ———

/** Les 2 000 éléments de N-Q5-9 : `boardItems(2000, 7, 0.25, 0.3, 0)` (x de 0 à ≈ 19 000, sans zone). */
export function big2000(): TestBoard {
  return boardItems(2000, 7, 0.25, 0.3, 0)
}

/**
 * Les 2 000 éléments, puis le tableau décalé de −22 000 en x (multiple de 22) ; ids (liens et
 * fiches de résultats compris) préfixés par `prefix` s'il est donné (« j_ » pour N-Q5-9 d').
 * Lève une erreur si un id est en double.
 */
export function withBig2000(board: { items: ArrangeItem[]; edges: Edge[] }, prefix = ''): ZoneGrowthBoard {
  const big = big2000()
  const moved = board.items.map((i) => ({
    ...i,
    ...(prefix ? { id: prefix + i.id, ...(i.resultsSeedId ? { resultsSeedId: prefix + i.resultsSeedId } : {}) } : {}),
    x: i.x - 22000
  }))
  const edges = prefix ? board.edges.map((e) => ({ id: prefix + e.id, source: prefix + e.source, target: prefix + e.target })) : board.edges
  const items = [...big.items, ...moved]
  const ids = new Set<string>()
  for (const i of items) {
    if (ids.has(i.id)) throw new Error(`id en double ${i.id}`)
    ids.add(i.id)
  }
  return withZones(items, [...big.edges, ...edges])
}

/** (zan) avec k reliés (k ≥ 84) : k − 84 feuilles `url` ajoutées aux comptes, dans la zone. */
export function zanLinked(k: number): ZoneGrowthBoard {
  const t = LINK_BOARDS.zan()
  const accounts = t.items
    .filter((i) => i.entityType === 'account_profile')
    .map((i) => i.id)
    .sort()
  const zone = t.items.find((i) => i.kind === 'group')!
  const items = [...t.items]
  const edges = [...t.edges]
  for (let j = 0; j < k - 84; j++) {
    const id = `x${String(j).padStart(3, '0')}`
    items.push({ id, kind: 'entity', entityType: 'url', x: zone.x + 100 + (j % 8) * 300, y: zone.y + zone.storedHeight - 300 - Math.floor(j / 8) * 120, width: 240, height: 90, storedWidth: 240, storedHeight: 90, title: id, createdAt: 1_770_000_000_000 + j })
    edges.push({ id: `lx${j}`, source: accounts[j % accounts.length], target: id })
  }
  return { items, edges, zones: t.zones, t0: t.t0 }
}

/**
 * Tableaux de charge, par clé du calibrage (N-Q5-6, T̂ du §1.5) et de N-Q5-9 :
 * (a) zo + 2 000 ; (b) zone de 90 reliés + 2 000 ; (c) zoM + 2 000 ; (d) zB2 + 2 000 ;
 * (e) zo2z + 2 000 ; (d') B2-coin-haut-g601 + 2 000, ids « j_ » (remplace d).
 */
export const ZONE_GROWTH_LOAD_CASES = {
  'a:zo+2000': (): ZoneGrowthBoard => withBig2000(LINK_BOARDS.zo()),
  'zan+2000': (): ZoneGrowthBoard => withBig2000(LINK_BOARDS.zan()),
  'b:90+2000': (): ZoneGrowthBoard => withBig2000(zanLinked(90)),
  '100+2000': (): ZoneGrowthBoard => withBig2000(zanLinked(100)),
  'c:zoM+2000': (): ZoneGrowthBoard => withBig2000(boardZOM()),
  'd:zB2+2000': (): ZoneGrowthBoard => withBig2000(boardZB2()),
  'e:zo2z+2000': (): ZoneGrowthBoard => withBig2000(boardZO2Z()),
  'B2-coin-haut-g601+2000': (): ZoneGrowthBoard => withBig2000(caseB2('coin-haut', 601), 'j_')
} as const

// ——— Cas des tests N-Q5 hors banc, par clé ———

/**
 * Cas des juges et des sondes cités par valeurs-tests.md, par clé :
 * - N-Q5-5 : eo-1500 (eo dans une zone de 1 500 × 1 500) ;
 * - N-Q5-8 (b) : B1a-gx100-gy80, B1b-gx100-gy80, B2-coin-g601, B2-coin-haut-g601 ;
 * - correction : CE1x-c4-s1777 et ses témoins -u70, -u50 ; C2-nan-masque, C2-nan-visible ;
 *   C2-temoin, C2-NaN, C2-NaN-x, C2-zero (zo décalée de −4 500) ; inf-w, inf-h, nan-w (P1) ;
 *   V1320-entier, V1320-decimal ; f0196.
 */
export const ZONE_GROWTH_CASES = {
  'eo-1500': (): ZoneGrowthBoard => inZone(linkBoardEO(), 1500, 1500),
  'B1a-gx100-gy80': (): ZoneGrowthBoard => caseB1('a', 100, 80),
  'B1b-gx100-gy80': (): ZoneGrowthBoard => caseB1('b', 100, 80),
  'B2-coin-g601': (): ZoneGrowthBoard => caseB2('coin', 601),
  'B2-coin-haut-g601': (): ZoneGrowthBoard => caseB2('coin-haut', 601),
  'CE1x-c4-s1777': (): ZoneGrowthBoard => caseCE1x(4, 1777),
  'CE1x-c4-s1777-u70': (): ZoneGrowthBoard => caseCE1x(4, 1777, 70),
  'CE1x-c4-s1777-u50': (): ZoneGrowthBoard => caseCE1x(4, 1777, 50),
  'C2-nan-masque': (): ZoneGrowthBoard => caseC2Nan(true),
  'C2-nan-visible': (): ZoneGrowthBoard => caseC2Nan(false),
  'C2-temoin': (): ZoneGrowthBoard => caseC2Divers(null),
  'C2-NaN': (): ZoneGrowthBoard => caseC2Divers({ id: 'hNaN', x: NaN, y: NaN }),
  'C2-NaN-x': (): ZoneGrowthBoard => caseC2Divers({ id: 'hNaN', x: NaN, y: 0 }),
  'C2-zero': (): ZoneGrowthBoard => caseC2Divers({ id: 'h00', x: 0, y: 0 }),
  'inf-w': (): ZoneGrowthBoard => caseNonFinite({ width: Infinity }),
  'inf-h': (): ZoneGrowthBoard => caseNonFinite({ height: Infinity }),
  'nan-w': (): ZoneGrowthBoard => caseNonFinite({ width: NaN }),
  'V1320-entier': (): ZoneGrowthBoard => caseV1320(false),
  'V1320-decimal': (): ZoneGrowthBoard => caseV1320(true),
  f0196: (): ZoneGrowthBoard => fuzzCase(196)
} as const
export type ZoneGrowthCaseKey = keyof typeof ZONE_GROWTH_CASES

// ——— Garde « C2 cadre intérieur » (décision du 04/12/2026, spec-q5a §6.3) ———

/** Date des tableaux de la garde : elle fixe les rangs, donc les valeurs attendues. */
export const T_GUARD = 1_795_000_000_000

/** Variantes du tableau minimal de la garde (agent « moteur ») : voir `guardBoard`. */
export type GuardVariant = 'seule' | 'N3-milieu-large' | 'N3-milieu-juste' | 'SZ-place-juste'

/**
 * Tableau minimal de la garde : une zone Z (600, 600, 1 300 × 1 600) et un arbre de 18 éléments
 * (graine 601) posé dans son cadre ; N3-milieu-large / N3-milieu-juste : Z dans Y (4 000 ou
 * 2 400 × 3 000), elle-même dans X (9 000 × 7 000) ; SZ-place-juste : sous-zone S
 * (3 470, 300, 1 300 × 1 600) dans P (6 000 × 4 000). Tout à la date `T_GUARD`.
 */
export function guardBoard(variant: GuardVariant): ZoneGrowthBoard {
  if (variant === 'SZ-place-juste') {
    const t = tree('s', 18, 601, 0, T_GUARD)
    const P = group('P', 0, 0, 6000, 4000, {}, T_GUARD)
    const S = group('S', 3470, 300, 1300, 1600, {}, T_GUARD)
    return withZones([P, S, ...placeIn(t.items, 3510, 360, 1220, 1500)], t.edges)
  }
  const t = tree('z', 18, 601, 0, T_GUARD)
  const Z = group('Z', 600, 600, 1300, 1600, {}, T_GUARD)
  const members = placeIn(t.items, 640, 660, 1220, 1500)
  if (variant === 'seule') return withZones([Z, ...members], t.edges)
  const X = group('X', 0, 0, 9000, 7000, {}, T_GUARD)
  const Y = group('Y', 500, 500, variant === 'N3-milieu-large' ? 4000 : 2400, 3000, {}, T_GUARD)
  return withZones([X, Y, Z, ...members], t.edges)
}

// ——— Moteurs perturbés : filets du 2e passage (spec-q5a §6.3) ———

/**
 * Perturbation d'UN appel de `layoutByZones` (et des appels au moteur faits pendant cet appel).
 * Les champs absents ne changent rien ; plusieurs champs s'appliquent ensemble.
 */
export interface Perturbation {
  /** `layoutLinkedBlocks` : le 1er bloc rendu est décalé de `shiftFirstBlock` px vers la droite (`x` de ses éléments et `width` du bloc). */
  shiftFirstBlock?: number
  /**
   * `layoutLinkedBlocks` : dans chaque bloc, les éléments de même taille (w × h) échangent leurs
   * places (chacun prend celle de l'élément une demi-longueur plus loin dans la liste de sa
   * taille, ordre du bloc). Aucun chevauchement : seuls les liens se dégradent.
   */
  swapSameSize?: boolean
  /** `placeBlocks` appelé avec `anchorAt` (partition de ZONE ; le hors zone n'a pas d'ancre) : positions rendues décalées de (dx, dy). */
  shiftZonePlacement?: { dx: number; dy: number }
  /** `layout` de la partition `key` : `maxRowWidth` et `viewport` réduits à `size` px (zone serrée). */
  squeeze?: { key: string; size: number }
  /** Résultat de `layoutByZones` : `kept` augmenté de `keptPlus`. */
  keptPlus?: number
  /** Résultat de `layoutByZones` : l'élément `id` est posé en (x, y) (déplacement ajouté ou remplacé). */
  teleport?: { id: string; x: number; y: number }
}

/** Moteur perturbé : le moteur enveloppé et son compteur d'appels de `layoutByZones`. */
export interface ShiftedEngine {
  engine: ArrangeEngine
  /** Remet le compteur d'appels de `layoutByZones` à zéro : à appeler avant chaque rangement. */
  reset(): void
  /** Appels de `layoutByZones` depuis le dernier `reset`. */
  readonly calls: number
}

/** `ShiftedEngine`, plus ce qu'a reçu et rendu le dernier appel perturbé. */
export interface PerturbedEngine extends ShiftedEngine {
  /** Dernier appel perturbé depuis `reset()` : cadres reçus et déplacements rendus (null : aucun). */
  readonly perturbed: { zones: LayoutZone[]; moves: Map<string, Point> } | null
}

/** Échange des places entre éléments de même taille (w × h) d'un bloc (voir `Perturbation.swapSameSize`). */
function swapSameSize(block: LayoutBlock): LayoutBlock {
  const items = block.items.map((it) => ({ ...it }))
  const bySize = new Map<string, number[]>()
  items.forEach((it, k) => bySize.set(`${it.w}x${it.h}`, [...(bySize.get(`${it.w}x${it.h}`) ?? []), k]))
  for (const list of bySize.values()) {
    const places = list.map((k) => ({ x: items[k].x, y: items[k].y }))
    list.forEach((k, j) => {
      const p = places[(j + Math.floor(list.length / 2)) % list.length]
      items[k].x = p.x
      items[k].y = p.y
    })
  }
  return { ...block, items }
}

/**
 * Enveloppe `base` (le moteur réel, passé par le test) : au n-ième appel de `layoutByZones`
 * depuis `reset()`, applique `at(n)` (null : appel inchangé). Filets du §6.3 (revue du 04/12,
 * T-02) : au 2e appel (2e passage), un dérapage du moteur doit faire rendre le 1er passage ;
 * au 3e (point fixe des retenus), refus C4. Les sondes du plan, entre le 1er et le 2e appel, et
 * le contrôle C3, après, ne sont jamais perturbés.
 */
export function perturbedEngine(base: ArrangeEngine, at: (call: number) => Perturbation | null): PerturbedEngine {
  let calls = 0
  let cur: Perturbation | null = null
  let perturbed: { zones: LayoutZone[]; moves: Map<string, Point> } | null = null
  const engine: ArrangeEngine = {
    layoutLinkedBlocks: (nodes, edges, opts) => {
      let blocks = base.layoutLinkedBlocks(nodes, edges, opts)
      if (!cur || blocks.length === 0) return blocks
      const shift = cur.shiftFirstBlock
      if (shift !== undefined) {
        blocks = blocks.map((bl, i) => (i === 0 ? { ...bl, width: bl.width + shift, items: bl.items.map((it) => ({ ...it, x: it.x + shift })) } : bl))
      }
      if (cur.swapSameSize) blocks = blocks.map(swapSameSize)
      return blocks
    },
    placeBlocks: (primary, side, current, opts) => {
      const out = base.placeBlocks(primary, side, current, opts)
      const d = cur?.shiftZonePlacement
      if (!d || !opts?.anchorAt) return out
      const shifted = new Map<string, Point>()
      for (const [id, p] of out) shifted.set(id, { x: p.x + d.dx, y: p.y + d.dy })
      return shifted
    },
    layoutByZones: (nodes, zones, opts, layout) => {
      calls++
      const p = at(calls)
      cur = p
      try {
        if (!p) return base.layoutByZones(nodes, zones, opts, layout)
        const sq = p.squeeze
        const lay: typeof layout = sq
          ? (ctx) => layout(ctx.key === sq.key ? { ...ctx, maxRowWidth: sq.size, viewport: { width: sq.size, height: sq.size } } : ctx)
          : layout
        let r = base.layoutByZones(nodes, zones, opts, lay)
        if (p.keptPlus) r = { ...r, kept: r.kept + p.keptPlus }
        if (p.teleport) {
          const moves = new Map(r.moves)
          moves.set(p.teleport.id, { x: p.teleport.x, y: p.teleport.y })
          r = { ...r, moves }
        }
        perturbed = { zones: zones.map((z) => ({ ...z })), moves: r.moves }
        return r
      } finally {
        cur = null
      }
    }
  }
  return {
    engine,
    reset: () => {
      calls = 0
      perturbed = null
    },
    get calls() {
      return calls
    },
    get perturbed() {
      return perturbed
    }
  }
}

/**
 * N-Q5-8 (a) : pendant le 2e appel de `layoutByZones` depuis `reset()`, `layoutLinkedBlocks`
 * décale le 1er bloc rendu de `shift` px vers la droite (`x` de chaque élément et `width` du bloc
 * augmentés de `shift`). Le reste passe tel quel. 220 px sur zo, zq ou zan donnent un refus C1 ;
 * 22 px ne suffisent pas.
 */
export function shiftFirstBlockEngine(base: ArrangeEngine, shift = 220): PerturbedEngine {
  return perturbedEngine(base, (n) => (n === 2 ? { shiftFirstBlock: shift } : null))
}

/**
 * Garde « C2 cadre intérieur » (INV-1, recette de l'agent « moteur ») : au 2e appel de
 * `layoutByZones` depuis `reset()`, décale de (dx, dy) les positions rendues par `placeBlocks`
 * quand `opts.anchorAt` est donné (partitions de ZONE ; le hors zone n'a pas d'ancre). Les
 * sondes (entre le 1er et le 2e appel) et C3 (après) ne sont pas touchées. Avec dx = −22 sur zo,
 * zq et zan, les arbres restent dans la zone agrandie (verdict « trees », appartenance gardée,
 * liens inchangés : C1 et C2 « appartenance » tiennent) mais sortent de 22 px de son cadre
 * intérieur, à gauche : la garde refuse (C2).
 */
export function shiftZonePlacementEngine(base: ArrangeEngine, dx = -22, dy = 0): PerturbedEngine {
  return perturbedEngine(base, (n) => (n === 2 ? { shiftZonePlacement: { dx, dy } } : null))
}
