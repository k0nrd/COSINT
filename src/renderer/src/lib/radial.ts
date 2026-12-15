/**
 * Famille radiale (T-0041, « anneaux et secteurs ») : disposition d'une composante « presque
 * arbre » de profondeur ≥ 2, demandée par le propriétaire pour des liens lisibles. Le moteur
 * (`layoutLinkedBlocks`) l'essaie seulement avec `LayoutOptions.radial` (hors zone, en
 * Intelligent et Par liens) et la garde si elle ne donne pas plus de défauts que l'arbre.
 *
 *  - racine au centre ; profondeur = parcours en largeur (voisins par rang) ;
 *  - branches de profondeur 1 (fiches qui ont des enfants) ordonnées autour de la racine : celles
 *    qui partagent des fiches côte à côte (exhaustif jusqu'à PERM_MAX branches, sinon glouton puis
 *    descente), puis les feuilles de profondeur 1 regroupées, dans l'ordre du rang ; si des feuilles
 *    de profondeur 1 sont reliées entre elles ou à une branche, un 2e ordre les range parmi les
 *    branches, et la pénalité choisit ;
 *  - fiche à plusieurs parents : rattachée au parent MÉDIAN (ordre angulaire), rangée du côté de
 *    ses autres parents parmi les enfants de celui-ci ;
 *  - secteur proportionnel au poids : 1 pour une feuille, sinon max(1, k/(k+1) × Σ poids des
 *    enfants) à la profondeur k (l'anneau suivant est plus grand) ; enfants dans le secteur du
 *    parent, centrés sur son angle (éventail vers l'extérieur) ;
 *  - anneau k : ellipse des centres STOCKÉS (règle des côtés), R en x et SY·R en y, R = premier
 *    multiple de STEP sans fiches trop proches ni lien trop court pour son étiquette ;
 *  - réparation fiche par fiche : jamais à moins de CONE de la diagonale (le côté d'attache
 *    basculerait), puis poussée vers l'extérieur le long du rayon ;
 *  - rotation : quelques essais, on garde le moins de défauts (liens + étiquettes).
 *
 * Module pur et déterministe : aucune lecture des positions actuelles, ni hasard ni horloge.
 */
import { handleDistance, labelBoxOf, linkCurve, segHitsRect, type ScoreCard } from './treeLinkScore'

/** Tailles et voisins, indexés par rang (mêmes tableaux que le moteur). */
export interface RadialGraph {
  adj: number[][]
  /** Tailles de calcul (multiples de la grille). */
  w: number[]
  h: number[]
  /** Tailles rendues. */
  rw: number[]
  rh: number[]
  /** Tailles stockées (centre de la règle des côtés). */
  cw: number[]
  ch: number[]
}

export interface RadialLayout {
  x: Map<number, number>
  y: Map<number, number>
  width: number
  height: number
}

export interface RadialInput {
  members: number[]
  root: number
  g: RadialGraph
  grid: number
  viewport: { width: number; height: number }
  /** Rotations (`radialTurns`). */
  turns: number
  /** Défauts de liens et d'étiquettes d'une disposition, aux vraies tailles. */
  penalty: (p: RadialLayout) => number
}

/** Écart minimal entre |dx| et |dy| de deux centres reliés (le côté d'attache ne bascule pas). */
const RADIAL_CONE = 44

function ceilG(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}

function roundG(value: number, grid: number): number {
  return Math.round(value / grid) * grid
}

/**
 * Largeur nominale d'une étiquette de lien (px). Le moteur ne connaît pas le texte ; les
 * étiquettes des modules mesurées en IBM Plex 11 px font 150 à 220 px (coupées à 220). Comptée aussi
 * sur les liens sans texte : le dessin ne change pas quand on ajoute un texte à un lien.
 */
export const LABEL_W = 200
/** Distance minimale entre les poignées d'un lien radial : étiquette la plus large (220) + 20. */
const RADIAL_LINK_MIN = 240
/** Écart minimal entre deux fiches d'un arbre radial (≥ 30 du contrat, un pas de plus d'air). */
const RADIAL_GAP = 44
/** Pas des rayons d'anneau (grossier : stabilité aux petits changements de taille). */
const RADIAL_STEP = 88
/** Pas de la poussée le long du rayon. */
const RADIAL_PUSH = 44
/** Anneaux en ellipse : hauteur / largeur (fiches plus larges que hautes, écran 16:10). */
const RADIAL_SY = 0.6
/** Rayons essayés par anneau. */
const RADIAL_TRIES = 24
/** Poussées supplémentaires essayées pour libérer les étiquettes d'une fiche. */
const RADIAL_PUSH_SOFT = 4
/** Garde de la poussée (chevauchement). */
const RADIAL_PUSH_HARD = 400
/** Branches ordonnées par recherche exhaustive jusqu'à ce nombre (7! = 5 040 ordres ; 9 : ~100 ms). */
const RADIAL_PERM_MAX = 7
/** Au-delà de PERM_MAX : descente sur le même coût, jusqu'à ce nombre de branches et de passes. */
const RADIAL_DESCENT_MAX = 20
const RADIAL_DESCENT_PASSES = 8
/**
 * Plancher de zoom (min(1600/L, 900/H)) : celui des grands tableaux (84 éléments ≥ 0,25). À 0,3, une
 * recherche de deux pseudos (26 fiches, zoom 0,26 à 0,34 selon l'ordre des modules) retombait
 * parfois sur l'ancienne forme, avec jusqu'à 21 étiquettes cachées.
 */
const RADIAL_ZOOM_FLOOR = 0.25
/**
 * Budget par appel de layoutLinkedBlocks : fiches posées (taille × rotations × 2 variantes), toutes
 * composantes. Au pire 240 fiches estimées (EVAL_BUDGET) × 4 × 2 = 1 920. Le 2e ordre (feuilles de
 * profondeur 1 reliées) n'y est pas compté : il double la pose des composantes concernées.
 */
const RADIAL_BUDGET = 2000
/**
 * Plus petite composante concernée (décision du propriétaire, 15/12/2026) : en dessous, l'arbre
 * est déjà lisible et la forme radiale l'étalerait pour rien.
 */
const RADIAL_MIN_ITEMS = 8
/**
 * Rejet rapide : aire d'une disposition radiale en multiple de celle des fiches (écarts compris).
 * Mesuré de 1,7 (fiches de 1000 × 700) à 8,9 ; ce n'est pas une borne démontrée.
 */
const RADIAL_AREA_MIN = 1.5
/** Rotations finalistes départagées par la pénalité complète (liens couchés compris). */
const RADIAL_FINALISTS = 3
/** Choix de la rotation : pénalité − RADIAL_ZOOM_WEIGHT·ln(zoom) (un zoom ×1,28 vaut 3 points). */
const RADIAL_ZOOM_WEIGHT = 12
/**
 * Graphe « presque arbre » : liens hors de l'arbre (E − n + 1) au plus max(RADIAL_CYCLES,
 * ⌊n / RADIAL_CYCLE_NODES⌋). Une recherche de pseudo en a 0,11 à 0,14 par fiche (banc T-0041). Le
 * plancher de 4 sert aux petites recherches : une personne commune à 4 comptes en ajoute 3 (11
 * fiches : 7 liens sous une fiche et 9 étiquettes superposées en arbre, 0 et 0 en radial). Au-delà, la
 * disposition, qui suit un arbre, n'est pas essayée ; en deçà, la comparaison des défauts décide.
 */
const RADIAL_CYCLES = 4
const RADIAL_CYCLE_NODES = 4

interface RadialStructure {
  /** levels[k] : fiches de profondeur k dans l'ordre angulaire. */
  levels: number[][]
  parents: Map<number, number[]>
  kids: Map<number, number[]>
  weight: Map<number, number>
  /** Fiches partagées « équilibrées » (autant de parents de chaque côté) : sur l'axe du parent médian. */
  center: Set<number>
  /** Variante « au centre » : ordre des enfants des parents médians. */
  centeredKids: Map<number, number[]>
}

function cmpNum(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Structure radiale (ne dépend pas des tailles) ; null si la racine n'a aucun petit-enfant.
 * `linked` : les feuilles de profondeur 1 reliées à une autre fiche de profondeur 1 sont ordonnées
 * avec les branches (sinon regroupées avec les autres feuilles, parfois loin de cette fiche).
 */
function radialStructure(members: number[], root: number, g: RadialGraph, linked: boolean): RadialStructure | null {
  const inComp = new Set(members)
  const depth = new Map<number, number>([[root, 0]])
  const bfsOrder = [root]
  for (let i = 0; i < bfsOrder.length; i++) {
    const v = bfsOrder[i]
    const dv = depth.get(v)!
    for (const u of g.adj[v]) {
      if (!inComp.has(u) || depth.has(u)) continue
      depth.set(u, dv + 1)
      bfsOrder.push(u)
    }
  }
  const parents = new Map<number, number[]>()
  const below = new Map<number, number[]>()
  for (const v of bfsOrder) {
    const dv = depth.get(v)!
    parents.set(v, g.adj[v].filter((u) => depth.get(u) === dv - 1))
    below.set(v, g.adj[v].filter((u) => depth.get(u) === dv + 1))
  }
  const d1 = bfsOrder.filter((v) => depth.get(v) === 1)
  if (!d1.some((v) => below.get(v)!.length > 0)) return null
  const ordered = (v: number): boolean =>
    below.get(v)!.length > 0 || (linked && g.adj[v].some((u) => depth.get(u) === 1))
  const branches = d1.filter(ordered)
  const leaves1 = d1.filter((v) => !ordered(v))
  const nb = branches.length
  const bIndex = new Map(branches.map((v, i) => [v, i]))
  // Branches d'origine (profondeur 1) de chaque fiche.
  const anc = new Map<number, number[]>()
  for (const v of bfsOrder) {
    const dv = depth.get(v)!
    if (dv === 0) anc.set(v, [])
    else if (dv === 1) anc.set(v, bIndex.has(v) ? [bIndex.get(v)!] : [])
    else {
      const set = new Set<number>()
      for (const p of parents.get(v)!) for (const i of anc.get(p)!) set.add(i)
      anc.set(v, [...set].sort(cmpNum))
    }
  }
  const wm: number[][] = branches.map(() => new Array<number>(nb).fill(0))
  const size = new Array<number>(nb).fill(0)
  for (const v of bfsOrder) for (const i of anc.get(v)!) size[i]++
  for (const v of bfsOrder) {
    if (v === root) continue
    for (const u of g.adj[v]) {
      if (!(u > v) || u === root || !depth.has(u)) continue
      for (const a of anc.get(v)!) for (const b of anc.get(u)!) if (a !== b) {
        wm[a][b]++
        wm[b][a]++
      }
    }
  }
  // Fiches de profondeur 2 partagées : branches parentes ; fiches propres de chaque branche.
  const shared2: number[][] = []
  const ownK = new Array<number>(nb).fill(0)
  for (const v of bfsOrder) {
    if (depth.get(v) !== 2) continue
    const ps = parents.get(v)!.map((p) => bIndex.get(p)!)
    if (ps.length >= 2) shared2.push(ps)
    else ownK[ps[0]]++
  }
  const cost = (pos: number[]): number => {
    let c = 0
    for (let i = 0; i < nb; i++) for (let j = i + 1; j < nb; j++) if (wm[i][j]) c += wm[i][j] * Math.abs(pos[i] - pos[j])
    for (const s of shared2) {
      let lo = Infinity
      let hi = -Infinity
      for (const i of s) {
        lo = Math.min(lo, pos[i])
        hi = Math.max(hi, pos[i])
      }
      for (let i = 0; i < nb; i++) {
        if (pos[i] <= lo || pos[i] >= hi) continue
        c += s.includes(i) ? ownK[i] : 2 * size[i]
      }
    }
    return c
  }
  let perm: number[] = branches.map((_, i) => i)
  const anyWeight = wm.some((row) => row.some((x) => x > 0))
  if (anyWeight && nb <= RADIAL_PERM_MAX) {
    let bestCost = Infinity
    const cur: number[] = []
    const used = new Array<boolean>(nb).fill(false)
    const pos = new Array<number>(nb).fill(0)
    const walk = (k: number): void => {
      if (k === nb) {
        const c = cost(pos)
        if (c < bestCost) {
          bestCost = c
          perm = [...cur]
        }
        return
      }
      for (let i = 0; i < nb; i++) {
        if (used[i]) continue
        used[i] = true
        cur.push(i)
        pos[i] = k
        walk(k + 1)
        cur.pop()
        used[i] = false
      }
    }
    walk(0)
  } else if (anyWeight) {
    // Glouton : la branche la plus liée à la séquence, au bout le moins coûteux.
    const seq: number[] = [0]
    const done = new Set<number>([0])
    while (seq.length < nb) {
      let pick = -1
      let pickW = -1
      for (let i = 0; i < nb; i++) {
        if (done.has(i)) continue
        let sum = 0
        for (const j of seq) sum += wm[i][j]
        if (sum > pickW) {
          pick = i
          pickW = sum
        }
      }
      let costLeft = 0
      let costRight = 0
      seq.forEach((j, k) => {
        costLeft += wm[pick][j] * (k + 1)
        costRight += wm[pick][j] * (seq.length - k)
      })
      if (costLeft < costRight) seq.unshift(pick)
      else seq.push(pick)
      done.add(pick)
    }
    perm = seq
    // Puis descente sur le coût de la recherche exhaustive : une branche change de place tant que
    // le coût baisse (le glouton ignore les branches intercalées entre les parents d'une fiche).
    if (nb <= RADIAL_DESCENT_MAX) {
      const costOf = (order: number[]): number => {
        const pos = new Array<number>(nb)
        order.forEach((i, k) => (pos[i] = k))
        return cost(pos)
      }
      let bestCost = costOf(perm)
      for (let pass = 0; pass < RADIAL_DESCENT_PASSES; pass++) {
        const before = bestCost
        for (let from = 0; from < nb; from++)
          for (let to = 0; to < nb; to++) {
            if (from === to) continue
            const order = [...perm]
            order.splice(to, 0, order.splice(from, 1)[0])
            const c = costOf(order)
            if (c < bestCost) {
              bestCost = c
              perm = order
            }
          }
        if (bestCost === before) break
      }
    }
  }
  const levels: number[][] = [[root], [...perm.map((i) => branches[i]), ...leaves1]]
  const kids = new Map<number, number[]>()
  for (const v of bfsOrder) kids.set(v, [])
  kids.set(root, [...levels[1]])
  const exclusive = (p: number): number => below.get(p)!.filter((u) => parents.get(u)!.length === 1).length
  const center = new Set<number>()
  const pulls = new Map<number, number[]>()
  for (let k = 1; ; k++) {
    const level = levels[k]
    const next = bfsOrder.filter((v) => depth.get(v) === k + 1)
    if (next.length === 0) break
    const idx = new Map(level.map((v, i) => [v, i]))
    const L = level.length
    const pull = new Map<number, number>()
    for (const v of next) {
      const ps = parents.get(v)!.map((p) => idx.get(p)!).sort(cmpNum)
      let owner = level[ps[0]]
      let pl = 0
      if (ps.length > 1) {
        // Ordre linéaire qui commence après le plus grand trou angulaire entre les parents.
        let gapAt = ps.length - 1
        let gapLen = ps[0] + L - ps[ps.length - 1]
        for (let i = 0; i + 1 < ps.length; i++) {
          const d = ps[i + 1] - ps[i]
          if (d > gapLen) {
            gapLen = d
            gapAt = i
          }
        }
        const rot = [...ps.slice(gapAt + 1), ...ps.slice(0, gapAt + 1)]
        let m = (rot.length - 1) >> 1
        if (rot.length % 2 === 0 && exclusive(level[rot[m + 1]]) < exclusive(level[rot[m]])) m++
        owner = level[rot[m]]
        for (let i = 0; i < rot.length; i++) if (i !== m) pl += i < m ? -1 : 1
      }
      pull.set(v, pl)
      kids.get(owner)!.push(v)
    }
    const nextLevel: number[] = []
    for (const v of level) {
      const list = kids.get(v)!
      list.sort((a, b) => cmpNum(pull.get(a)!, pull.get(b)!) || cmpNum(a, b))
      // Fiche partagée équilibrée (autant de parents de chaque côté) : variante « au centre ».
      for (const c of list) if (pull.get(c) === 0 && parents.get(c)!.length > 1) center.add(c)
      pulls.set(v, list.map((c) => pull.get(c)!))
      nextLevel.push(...list)
    }
    levels.push(nextLevel)
  }
  const weight = new Map<number, number>()
  for (let k = levels.length - 1; k >= 1; k--) {
    for (const v of levels[k]) {
      const list = kids.get(v)!
      if (list.length === 0) weight.set(v, 1)
      else {
        let sum = 0
        for (const c of list) sum += weight.get(c)!
        weight.set(v, Math.max(1, (k / (k + 1)) * sum))
      }
    }
  }
  // Variante « au centre » : la fiche partagée équilibrée au milieu des enfants de son parent
  // médian, ses frères de part et d'autre.
  const centeredKids = new Map<number, number[]>()
  for (const [v, list] of kids) {
    const pl = pulls.get(v)
    if (!pl || !list.some((c) => center.has(c))) continue
    const left = list.filter((_, i) => pl[i] < 0)
    const zero = list.filter((c, i) => pl[i] === 0 && !center.has(c))
    const mid = list.filter((c) => center.has(c))
    const right = list.filter((_, i) => pl[i] > 0)
    const half = Math.ceil(zero.length / 2)
    centeredKids.set(v, [...left, ...zero.slice(0, half), ...mid, ...zero.slice(half), ...right])
  }
  return { levels, parents, kids, weight, center, centeredKids }
}

/** Lien posé d'une disposition radiale : courbe, boîte englobante, étiquette nominale. */
interface RadialLink {
  a: number
  b: number
  p: number[]
  pts: Float64Array
  box: number[]
  lab: number[]
  /** Étiquette réduite de 2 px (étiquette barrée). */
  labIn: number[]
}

/** Disposition radiale à la rotation `theta0` (radians, début du secteur de la 1re branche). */
function radialPlace(
  st: RadialStructure,
  root: number,
  g: RadialGraph,
  grid: number,
  theta0: number,
  limit: { width: number; height: number },
  centered: boolean
): { p: RadialLayout; defects: number } | null {
  const N = g.w.length
  const px = new Float64Array(N)
  const py = new Float64Array(N)
  const theta = new Float64Array(N)
  const secA = new Float64Array(N)
  const secB = new Float64Array(N)
  const { levels, parents, kids, weight } = st
  // Angles : secteurs proportionnels aux poids, enfants centrés dans le secteur du parent.
  let total = 0
  for (const v of levels[1]) total += weight.get(v)!
  const unit = (2 * Math.PI) / total
  let cum = 0
  for (const v of levels[1]) {
    secA[v] = theta0 + cum * unit
    cum += weight.get(v)!
    secB[v] = theta0 + cum * unit
    theta[v] = (secA[v] + secB[v]) / 2
  }
  for (let k = 1; k < levels.length; k++) {
    for (const v of levels[k]) {
      const list = (centered ? st.centeredKids.get(v) : undefined) ?? kids.get(v)!
      if (list.length === 0) continue
      let sum = 0
      for (const c of list) sum += weight.get(c)!
      const span = secB[v] - secA[v]
      let cur = secA[v]
      for (const c of list) {
        secA[c] = cur
        cur += (span * weight.get(c)!) / sum
        secB[c] = cur
        theta[c] = (secA[c] + secB[c]) / 2
      }
      // Fiche partagée équilibrée : exactement sur l'axe du parent (elle passera au-delà). Ses
      // propres enfants gardent leur secteur, pour ne pas recouvrir ceux d'une autre fiche centrée.
      if (centered) for (const c of list) if (st.center.has(c)) theta[c] = theta[v]
    }
  }
  // Repère : fiche racine en (0, 0) ; anneaux autour de son centre stocké.
  const c0x = g.cw[root] / 2
  const c0y = g.ch[root] / 2
  const card = (v: number): ScoreCard => ({ x: px[v], y: py[v], w: g.rw[v], h: g.rh[v], cw: g.cw[v], ch: g.ch[v] })
  const tooClose = (u: number, v: number): boolean =>
    px[u] - RADIAL_GAP < px[v] + g.w[v] &&
    px[v] < px[u] + g.w[u] + RADIAL_GAP &&
    py[u] - RADIAL_GAP < py[v] + g.h[v] &&
    py[v] < py[u] + g.h[u] + RADIAL_GAP
  const onCard = (b: number[], u: number): boolean =>
    b[0] < px[u] + g.rw[u] && px[u] < b[2] && b[1] < py[u] + g.rh[u] && py[u] < b[3]
  const meet = (a: number[], b: number[]): boolean => a[0] - 1 < b[2] + 1 && b[0] - 1 < a[2] + 1 && a[1] - 1 < b[3] + 1 && b[1] - 1 < a[3] + 1
  const boxesMeet = (a: number[], b: number[]): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
  /** La ligne brisée entre-t-elle dans le rectangle [x0, y0, x1, y1] ? */
  const through = (L: RadialLink, r: number[]): boolean => {
    if (!boxesMeet(L.box, r)) return false
    const pts = L.pts
    for (let i = 0; i + 3 < pts.length; i += 2) if (segHitsRect(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], r[0], r[1], r[2], r[3])) return true
    return false
  }
  /** Deux liens se coupent-ils (hors des 14 px autour d'un point d'attache commun) ? */
  const crosses = (A: RadialLink, B: RadialLink): boolean => {
    if (!boxesMeet(A.box, B.box)) return false
    const ign: number[] = []
    for (const [na, ax, ay] of [[A.a, A.p[0], A.p[1]], [A.b, A.p[6], A.p[7]]])
      if (na === B.a || na === B.b) {
        const bx = na === B.a ? B.p[0] : B.p[6]
        const by = na === B.a ? B.p[1] : B.p[7]
        ign.push(ax, ay, bx, by)
      }
    const P = A.pts
    const Q = B.pts
    const qb = B.box
    for (let i = 0; i + 3 < P.length; i += 2) {
      const x0 = P[i]
      const y0 = P[i + 1]
      const x1 = P[i + 2]
      const y1 = P[i + 3]
      const sx0 = x0 < x1 ? x0 : x1
      const sx1 = x0 < x1 ? x1 : x0
      const sy0 = y0 < y1 ? y0 : y1
      const sy1 = y0 < y1 ? y1 : y0
      if (sx1 < qb[0] || sx0 > qb[2] || sy1 < qb[1] || sy0 > qb[3]) continue
      for (let j = 0; j + 3 < Q.length; j += 2) {
        const qx0 = Q[j]
        const qx1 = Q[j + 2]
        const qy0 = Q[j + 1]
        const qy1 = Q[j + 3]
        if ((qx0 < sx0 && qx1 < sx0) || (qx0 > sx1 && qx1 > sx1) || (qy0 < sy0 && qy1 < sy0) || (qy0 > sy1 && qy1 > sy1)) continue
        const rx = x1 - x0
        const ry = y1 - y0
        const sx = Q[j + 2] - Q[j]
        const sy = Q[j + 3] - Q[j + 1]
        const den = rx * sy - ry * sx
        if (den === 0) continue
        const t = ((Q[j] - x0) * sy - (Q[j + 1] - y0) * sx) / den
        const u = ((Q[j] - x0) * ry - (Q[j + 1] - y0) * rx) / den
        if (t < 0 || t > 1 || u < 0 || u > 1) continue
        const hx = x0 + t * rx
        const hy = y0 + t * ry
        let near = false
        for (let k = 0; k < ign.length; k += 2) if (Math.hypot(hx - ign[k], hy - ign[k + 1]) < 14) near = true
        if (!near) return true
      }
    }
    return false
  }
  const linkOf = (a: number, b: number): RadialLink => {
    const { p, pts } = linkCurve(card(a), card(b))
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i])
      x1 = Math.max(x1, pts[i])
      y0 = Math.min(y0, pts[i + 1])
      y1 = Math.max(y1, pts[i + 1])
    }
    const lab = labelBoxOf(card(a), card(b), LABEL_W)
    return { a, b, p, pts, box: [x0, y0, x1, y1], lab, labIn: [lab[0] + 2, lab[1] + 2, lab[2] - 2, lab[3] - 2] }
  }
  const placedSet = new Uint8Array(N)
  /** Jamais près de la diagonale vue d'un parent : on s'éloigne sur l'axe dominant. */
  const fix45 = (v: number): void => {
    for (let pass = 0; pass < 3; pass++) {
      let changed = false
      for (const q of parents.get(v)!) {
        if (!placedSet[q]) continue
        const dx = px[v] + g.cw[v] / 2 - (px[q] + g.cw[q] / 2)
        const dy = py[v] + g.ch[v] / 2 - (py[q] + g.ch[q] / 2)
        const ax = Math.abs(dx)
        const ay = Math.abs(dy)
        if (ax >= ay) {
          if (ax - ay < RADIAL_CONE) {
            px[v] += (dx < 0 ? -1 : 1) * ceilG(RADIAL_CONE - (ax - ay), grid)
            changed = true
          }
        } else if (ay - ax < RADIAL_CONE) {
          py[v] += (dy < 0 ? -1 : 1) * ceilG(RADIAL_CONE - (ay - ax), grid)
          changed = true
        }
      }
      if (!changed) return
    }
  }
  /** Pose v à l'angle θ, rayon R, poussé de `s` pas le long du rayon. */
  const put = (v: number, R: number, s: number): void => {
    const X = R * Math.cos(theta[v])
    const Y = R * RADIAL_SY * Math.sin(theta[v])
    const len = Math.hypot(X, Y)
    const ux = len > 0 ? X / len : 1
    const uy = len > 0 ? Y / len : 0
    px[v] = roundG(c0x + X + s * RADIAL_PUSH * ux - g.cw[v] / 2, grid)
    py[v] = roundG(c0y + Y + s * RADIAL_PUSH * uy - g.ch[v] / 2, grid)
    fix45(v)
  }
  /** Liens de v vers ses parents posés trop courts pour une étiquette. */
  const short = (v: number): number => {
    let c = 0
    const cv = card(v)
    for (const q of parents.get(v)!) if (placedSet[q] && handleDistance(card(q), cv) < RADIAL_LINK_MIN) c++
    return c
  }
  /** Liens de v vers les fiches déjà posées (parents, et voisins hors de l'arbre). */
  const newLinks = (v: number): RadialLink[] => {
    const out: RadialLink[] = []
    for (const u of g.adj[v]) if (placedSet[u]) out.push(linkOf(u, v))
    return out
  }
  /**
   * Défauts « doux » de v posé, face aux fiches et liens déjà posés : comme la pénalité estimée
   * (3 par fiche traversée, 1 par croisement) plus les étiquettes (sur une fiche, l'une sur
   * l'autre, barrée) et les liens trop courts. Arrêt dès `cap`.
   */
  const soft = (v: number, cap: number): number => {
    let c = 0
    const vb = [px[v], py[v], px[v] + g.rw[v], py[v] + g.rh[v]]
    const vIn = [vb[0] + 4, vb[1] + 4, vb[2] - 4, vb[3] - 4]
    for (const L of links) {
      if (boxesMeet(L.lab, vb) && onCard(L.lab, v)) c++
      // Aucun lien posé ne touche déjà v : pas de bout à exclure.
      if (through(L, vIn)) c += 3
      if (c >= cap) return c
    }
    const mine = newLinks(v)
    for (let i = 0; i < mine.length; i++) {
      const M = mine[i]
      if (Math.hypot(M.p[6] - M.p[0], M.p[7] - M.p[1]) < RADIAL_LINK_MIN) c++
      if (onCard(M.lab, v)) c++
      else
        for (const u of placed)
          if (onCard(M.lab, u)) {
            c++
            break
          }
      for (const u of placed) {
        if (u === M.a || u === M.b) continue
        if (through(M, inner[u])) c += 3
      }
      if (c >= cap) return c
      for (const L of links) {
        if (meet(M.lab, L.lab)) c++
        if (through(L, M.labIn)) c++
        if (through(M, L.labIn)) c++
        if (crosses(M, L)) c++
        if (c >= cap) return c
      }
      for (let j = i + 1; j < mine.length; j++) {
        const O = mine[j]
        if (meet(M.lab, O.lab)) c++
        if (through(O, M.labIn)) c++
        if (through(M, O.labIn)) c++
        if (crosses(M, O)) c++
      }
      if (c >= cap) return c
    }
    return c
  }
  /** Fiche posée réduite de 4 px (lien qui la traverse), comme la pénalité estimée. */
  const inner: number[][] = []
  const setInner = (u: number): void => {
    inner[u] = [px[u] + 4, py[u] + 4, px[u] + g.rw[u] - 4, py[u] + g.rh[u] - 4]
  }
  px[root] = 0
  py[root] = 0
  placedSet[root] = 1
  setInner(root)
  const placed: number[] = [root]
  const links: RadialLink[] = []
  let defects = 0
  let minX = 0
  let minY = 0
  let maxX = g.w[root]
  let maxY = g.h[root]
  let lastR = 0
  for (let k = 1; k < levels.length; k++) {
    const level = levels[k]
    // Anneau : premier rayon où aucune fiche n'en gêne une autre et où chaque lien a la place de
    // son étiquette (sinon le moins de défauts) ; les étiquettes gênées se règlent fiche par fiche.
    const start = k === 1 ? 2 * RADIAL_STEP : lastR + RADIAL_STEP
    let pickR = -1
    let pickC = Infinity
    for (let t = 0; t < RADIAL_TRIES; t++) {
      const R = start + t * RADIAL_STEP
      const others = [...placed]
      let c = 0
      for (const v of level) {
        put(v, R, 0)
        for (const u of others) if (tooClose(u, v)) c += 4
        c += short(v)
        if (c >= pickC) break
        others.push(v)
      }
      if (c < pickC) {
        pickC = c
        pickR = R
      }
      if (c === 0) break
    }
    lastR = pickR
    // Réparation fiche par fiche : d'abord les fiches à un seul parent (ordre angulaire), puis
    // les fiches partagées, qui passent au-delà des fiches propres de leurs parents.
    const single = level.filter((v) => parents.get(v)!.length <= 1)
    const multi = level.filter((v) => parents.get(v)!.length > 1)
    for (const v of [...single, ...multi]) {
      let bestS = -1
      let bestSoft = Infinity
      for (let s = 0; s < RADIAL_PUSH_HARD; s++) {
        put(v, pickR, s)
        let hard = false
        for (const u of placed)
          if (tooClose(u, v)) {
            hard = true
            break
          }
        if (hard) continue
        const c = soft(v, bestSoft)
        if (c < bestSoft) {
          bestSoft = c
          bestS = s
        }
        // Au plus RADIAL_PUSH_SOFT poussées sans progrès (le double pour une fiche partagée).
        if (c === 0 || s - bestS >= (parents.get(v)!.length > 1 ? 2 * RADIAL_PUSH_SOFT : RADIAL_PUSH_SOFT)) break
      }
      if (bestS < 0) return null
      defects += bestSoft
      put(v, pickR, bestS)
      // Filet de sécurité (jamais atteint : même pose qu'à l'essai retenu).
      for (const u of placed) if (tooClose(u, v)) return null
      links.push(...newLinks(v))
      placedSet[v] = 1
      setInner(v)
      placed.push(v)
      minX = Math.min(minX, px[v])
      minY = Math.min(minY, py[v])
      maxX = Math.max(maxX, px[v] + g.w[v])
      maxY = Math.max(maxY, py[v] + g.h[v])
      // Plus grande que le plancher de zoom ne le permet : inutile de continuer.
      if (maxX - minX > limit.width || maxY - minY > limit.height) return null
    }
  }
  const x = new Map<number, number>()
  const y = new Map<number, number>()
  let width = 0
  let height = 0
  for (const v of placed) {
    const vx = px[v] - minX
    const vy = py[v] - minY
    x.set(v, vx)
    y.set(v, vy)
    width = Math.max(width, vx + g.w[v])
    height = Math.max(height, vy + g.h[v])
  }
  return { p: { x, y, width, height }, defects }
}

/** La composante a-t-elle la forme voulue (taille, « presque arbre », pas une simple étoile) ? */
export function radialShape(members: number[], adj: number[][]): boolean {
  const n = members.length
  if (n < RADIAL_MIN_ITEMS) return false
  let degrees = 0
  for (const v of members) {
    if (adj[v].length === n - 1) return false
    degrees += adj[v].length
  }
  return degrees / 2 - n + 1 <= Math.max(RADIAL_CYCLES, Math.floor(n / RADIAL_CYCLE_NODES))
}

/** Rotations au plus selon la taille (durée). */
function turnsFor(n: number, turns: number): number {
  return Math.min(turns, n <= 40 ? 8 : n <= 100 ? 4 : 2)
}

/**
 * Plafond de rotations, commun à toutes les composantes d'un appel (`sizes` : leurs tailles) ;
 * `turnsFor` le réduit pour les grandes. 0 si le budget n'en permet aucune : filet de sécurité, le
 * moteur n'estime jamais plus de 240 fiches (soit 8 ou 4).
 */
export function radialTurns(sizes: number[]): number {
  for (let turns = 8; turns >= 1; turns /= 2) {
    let cost = 0
    for (const n of sizes) cost += 2 * n * turnsFor(n, turns)
    if (cost <= RADIAL_BUDGET) return turns
  }
  return 0
}

/**
 * Disposition radiale d'une composante : plusieurs rotations, le moins de défauts (liens et
 * étiquettes) à zoom comparable, puis le premier essai. null si la forme ne s'applique pas ou si
 * elle passe sous le plancher de zoom.
 */
export function layoutRadial(input: RadialInput): RadialLayout | null {
  const { members, root, grid, viewport, penalty, g } = input
  const limit = { width: viewport.width / RADIAL_ZOOM_FLOOR, height: viewport.height / RADIAL_ZOOM_FLOOR }
  // Rejet rapide des groupes qui ne tiendraient pas au-dessus du plancher de zoom.
  let area = 0
  for (const v of members) area += (g.w[v] + RADIAL_GAP) * (g.h[v] + RADIAL_GAP)
  if (RADIAL_AREA_MIN * area > limit.width * limit.height) return null
  const st = radialStructure(members, root, g, false)
  if (!st) return null
  // 2e ordre seulement s'il diffère du premier.
  const linked = radialStructure(members, root, g, true)
  const orders = linked && linked.levels[1].some((v, i) => v !== st.levels[1][i]) ? [st, linked] : [st]
  // La pose prend les tailles de calcul (grille) à la place des tailles rendues : une fiche qui change
  // de quelques pixels fait bien moins souvent basculer la rotation choisie (T-0041, 100 tirages).
  const gq: RadialGraph = { ...g, rw: g.w, rh: g.h }
  const turns = turnsFor(members.length, input.turns)
  let total = 0
  let leafW = 0
  for (const v of st.levels[1]) {
    const w = st.weight.get(v)!
    total += w
    if (st.kids.get(v)!.length === 0) leafW += w
  }
  const unit = (2 * Math.PI) / total
  // Rotation 0 : feuilles de profondeur 1 (sinon fin de la séquence) centrées en haut.
  const base = -Math.PI / 2 - (total - leafW / 2) * unit
  const zoomOf = (p: RadialLayout): number => Math.min(viewport.width / p.width, viewport.height / p.height)
  // 1er tri : défauts relevés pendant la pose ; puis pénalité complète des RADIAL_FINALISTS meilleurs.
  const tried: Array<{ p: RadialLayout; zoomCost: number; score: number; order: number }> = []
  for (const s of orders)
    for (const centered of s.center.size > 0 ? [false, true] : [false])
      for (let j = 0; j < turns; j++) {
        const r = radialPlace(s, root, gq, grid, base + (j * 2 * Math.PI) / turns, limit, centered)
        if (!r) continue
        const zoomCost = -RADIAL_ZOOM_WEIGHT * Math.log(zoomOf(r.p))
        tried.push({ p: r.p, zoomCost, score: r.defects + zoomCost, order: tried.length })
      }
  tried.sort((a, b) => cmpNum(a.score, b.score) || cmpNum(a.order, b.order))
  let best: { p: RadialLayout; score: number } | null = null
  for (const t of tried.slice(0, RADIAL_FINALISTS * orders.length)) {
    const score = penalty(t.p) + t.zoomCost
    if (!best || score < best.score) best = { p: t.p, score }
  }
  return best && zoomOf(best.p) >= RADIAL_ZOOM_FLOOR ? best.p : null
}
