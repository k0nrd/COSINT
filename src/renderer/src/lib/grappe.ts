/**
 * Rosace (option O3d, T-0001) : disposition d'une composante reliée où chaque moyeu reçoit
 * ses enfants en ÉVENTAILS sur ses côtés libres (colonne à droite ou à gauche, rangée dessous
 * ou dessus ; le côté d'entrée, vers le parent, reste libre). Chaque enfant est lui-même une
 * grappe tournée vers l'extérieur. Le moteur (`layoutLinkedBlocks`) l'essaie quand un élément
 * de la composante a de 20 à 48 feuilles.
 *
 * Trois règles garantissent qu'aucun lien de l'arbre ne passe derrière une fiche (courbe de
 * Bézier de React Flow, côtés automatiques « |dx| ≥ |dy| → droite/gauche ») :
 *  1. CÔNE : chaque enfant est dans le cône du côté qui le porte
 *     (colonne : |dx| ≥ |dy| + marge ; rangée : |dy| > |dx| + marge), donc les deux
 *     poignées se font face et la courbe reste dans la boîte de ses deux points d'attache ;
 *  2. AFFLEUREMENT : une grappe n'a rien au-delà du bord d'entrée de son moyeu ; tous
 *     les blocs d'un éventail affleurent la même ligne ;
 *  3. BOÎTES LIBRES : la boîte entre les deux poignées d'un lien ne touche aucun bloc
 *     d'un autre éventail (`fixPair`).
 * Les « ponts » (au moins 2 éléments de degré 2 reliés aux deux mêmes moyeux) sont posés côte
 * à côte entre ces deux moyeux. Les liens hors de l'arbre se règlent par une petite recherche
 * déterministe (jusqu'à 3 racines, arbre couvrant en largeur ou « par moyeux », une passe
 * tournée vers les partenaires), jugée sur les vrais tracés et bornée par un budget.
 *
 * Module pur : aucune lecture des positions actuelles, ni hasard ni horloge. Tout part
 * des rangs (entiers) et des tailles.
 */

// ——— Constantes ———

/** Côtés d'une fiche : droite, bas, gauche, haut ; `OPP` donne le côté opposé. */
const R = 0
const B = 1
const L = 2
const T = 3
const OPP = [L, T, R, B]
/** Direction (x, y) de chaque côté. */
const DIR = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1]
]
/** Poignée : 10,5 px hors de la fiche ; une fiche traversée se mesure réduite de 4 px par bord. */
const HANDLE = 11
const SHRINK = 4
/** Une paire de liens couchés « coûte » autant que 4 % de surface en plus. */
const COUCHE_WEIGHT = 0.04
/** 2e passe : un lien croisé dont la grappe tourne le dos au partenaire coûte 6 % de surface. */
const PARTNER_WEIGHT = 0.06
/** Sélection : pénalité de compacité (points de score par facteur e de zoom perdu). */
const ZOOM_WEIGHT = 60
/** Au-delà de ce nombre d'éléments : une seule racine et un seul essai (durée). */
const SEARCH_MAX = 400
/** Au-delà de 150 éléments : 2 racines au lieu de 3. */
const SEARCH_ROOTS_MAX = 150
const ROOT_TRIES = 3
/** Essais au plus par composante (racines × arbres couvrants × passes). */
const MAX_RUNS = 18
/** Passes « partenaires » après chaque 1er essai. */
const PARTNER_PASSES = 1
/** Liens hors arbre (graphe contracté) à partir desquels on essaie aussi l'arbre « par moyeux » et la passe « partenaires ». */
const MIN_EXTRA_EDGES = 3
/** Au-delà : très grande composante (pas d'estimation des couchés, recherche des côtés réduite). */
const BIG_COMPONENT = 300
/** Force brute des côtés : enfants au plus (racine / autres moyeux), et pour une très grande composante. */
const BRUTE_ROOT = 4
const BRUTE_KID = 3
const BRUTE_ROOT_BIG = 3
const BRUTE_KID_BIG = 2
/** Une largeur compte 1/1,4 d'une hauteur dans le coût d'une grappe enfant (écran 16:9 : formes « paysage »). */
const ASPECT_W = 1.4
/** À partir de 30 éléments, une forme plus allongée que 3:1 est pénalisée (mêmes seuils que le moteur). */
const FIT_MAX_RATIO = 3
const FIT_MIN_ITEMS = 30

export interface GrappeInput {
  /** Rangs de la composante, croissants. */
  members: number[]
  /** Voisins distincts (rangs), croissants. */
  adj: number[][]
  /** Tailles de calcul q() (multiples de la grille). */
  w: number[]
  h: number[]
  /** Tailles rendues (mesure) et tailles du centre (taille stockée, règle des côtés). */
  rw: number[]
  rh: number[]
  cw: number[]
  ch: number[]
  gapX: number
  gapY: number
  rowGap: number
  grid: number
  viewport: { width: number; height: number }
  maxRowWidth: number
  /** Racine « la plus centrale » (chooseRoot du moteur). */
  root: number
  /**
   * Budget de recherche partagé par les composantes d'un même appel (unités : éléments × essais).
   * Consommé dans l'ordre des composantes (déterministe) ; une composante fait toujours au moins 1 essai.
   */
  budget?: { left: number }
}

export interface GrappeLayout {
  /** Positions relatives, indexées comme `members`. */
  x: number[]
  y: number[]
  width: number
  height: number
  anchor: number
}

// ——— Grille et tris ———

function ceilG(value: number, grid: number): number {
  return Math.ceil(value / grid) * grid
}
function floorG(value: number, grid: number): number {
  return Math.floor(value / grid) * grid
}
function roundG(value: number, grid: number): number {
  return Math.round(value / grid) * grid
}

/** Comparaison numérique des tris (sans soustraction). */
function cmp(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// ——— Blocs et éventails ———

interface GBlock {
  /** Paires de liens couchés estimées dans la grappe (éventails, sous-grappes comprises). */
  couches: number
  /** Boîte relative au repère de la grappe (coin haut-gauche du moyeu, ou de la colonne de ponts). */
  minX: number
  minY: number
  maxX: number
  maxY: number
  /** Fiches reliées au parent (moyeu, ou ponts) : coin et taille dans le repère. */
  ex: number[]
  ey: number[]
  ew: number[]
  eh: number[]
  /** Enfants : nœud, côté d'entrée, position relative de leur repère. */
  kn: number[]
  ke: number[]
  kx: number[]
  ky: number[]
}

interface GFan {
  side: number
  nodes: number[]
  blocks: GBlock[]
  /** Coordonnée « le long » du repère de chaque bloc (repère du moyeu parent). */
  hub: number[]
  /** Centres d'entrée « le long » (toutes les fiches reliées au moyeu), et leur bloc. */
  entry: number[]
  entryOf: number[]
  entryIdx: number[]
  /** Plus petit et plus grand centre d'entrée (« le long »). */
  eMin: number
  eMax: number
  alongMin: number
  alongMax: number
  depthSize: number
  /** Ligne d'affleurement minimale (cône) : X_R, X_L, Y_B ou Y_T. `fixPair` l'écarte ensuite. */
  depth: number
  /** Paires couchées déjà calculées, par profondeur. */
  couchMemo: Map<number, number>
  /** Paires couchées à l'intérieur des blocs de l'éventail. */
  subCouches: number
}

interface GSpacing {
  gapX: number
  gapY: number
  rowGap: number
  grid: number
  cone: number
  safe: number
  /** Estimer les liens couchés des éventails (coûteux : coupé sur les très grandes composantes). */
  couch: boolean
}

/** Éventail : empilement le long du côté, alignement (centré, ou affleurant le bord d'entrée), profondeur du cône. */
function fanAlong(side: number, nodes: number[], blocks: GBlock[], W: number, H: number, entrySide: number, sp: GSpacing): GFan {
  const vertical = side === R || side === L
  const gap = vertical ? sp.rowGap : sp.gapX
  const hub: number[] = []
  const entry: number[] = []
  const entryOf: number[] = []
  const entryIdx: number[] = []
  let cursor = 0
  let depthSize = 0
  let total = 0
  nodes.forEach((_k, i) => {
    const b = blocks[i]
    const lo = vertical ? b.minY : b.minX
    const size = vertical ? b.maxY - b.minY : b.maxX - b.minX
    const hubPos = cursor - lo
    hub.push(hubPos)
    for (let e = 0; e < b.ex.length; e++) {
      entry.push(hubPos + (vertical ? b.ey[e] + b.eh[e] / 2 : b.ex[e] + b.ew[e] / 2))
      entryOf.push(i)
      entryIdx.push(e)
    }
    depthSize = Math.max(depthSize, vertical ? b.maxX - b.minX : b.maxY - b.minY)
    total = cursor + size
    cursor = ceilG(cursor + size + gap, sp.grid)
  })
  let eMin = Infinity
  let eMax = -Infinity
  for (const e of entry) {
    eMin = Math.min(eMin, e)
    eMax = Math.max(eMax, e)
  }
  const mid = (vertical ? H : W) / 2
  let a0 = roundG(mid - (eMin + eMax) / 2, sp.grid)
  // Affleurement du bord d'entrée du moyeu.
  if (vertical) {
    if (entrySide === T) a0 = Math.max(a0, 0)
    else if (entrySide === B) a0 = Math.min(a0, floorG(H - total, sp.grid))
  } else {
    if (entrySide === L) a0 = Math.max(a0, 0)
    else if (entrySide === R) a0 = Math.min(a0, floorG(W - total, sp.grid))
  }
  for (let i = 0; i < hub.length; i++) hub[i] += a0
  for (let i = 0; i < entry.length; i++) entry[i] += a0
  eMin += a0
  eMax += a0
  // Profondeur minimale + cône (chaque fiche reliée).
  let depth: number
  if (side === R) {
    depth = ceilG(W + sp.gapX, sp.grid)
    entry.forEach((c, j) => {
      const b = blocks[entryOf[j]]
      const e = entryIdx[j]
      const need = Math.abs(c - H / 2) + sp.cone + W / 2 - b.ex[e] - b.ew[e] / 2 + b.minX
      depth = Math.max(depth, ceilG(need, sp.grid))
    })
  } else if (side === L) {
    depth = floorG(-sp.gapX, sp.grid)
    entry.forEach((c, j) => {
      const b = blocks[entryOf[j]]
      const e = entryIdx[j]
      const need = W / 2 + b.maxX - b.ex[e] - b.ew[e] / 2 - Math.abs(c - H / 2) - sp.cone
      depth = Math.min(depth, floorG(need, sp.grid))
    })
  } else if (side === B) {
    depth = ceilG(H + sp.gapY, sp.grid)
    entry.forEach((c, j) => {
      const b = blocks[entryOf[j]]
      const e = entryIdx[j]
      const need = Math.abs(c - W / 2) + sp.cone + 1 + H / 2 - b.ey[e] - b.eh[e] / 2 + b.minY
      depth = Math.max(depth, ceilG(need, sp.grid))
    })
  } else {
    depth = floorG(-sp.gapY, sp.grid)
    entry.forEach((c, j) => {
      const b = blocks[entryOf[j]]
      const e = entryIdx[j]
      const need = H / 2 + b.maxY - b.ey[e] - b.eh[e] / 2 - Math.abs(c - W / 2) - sp.cone - 1
      depth = Math.min(depth, floorG(need, sp.grid))
    })
  }
  return {
    side,
    nodes,
    blocks,
    hub,
    entry,
    entryOf,
    entryIdx,
    eMin,
    eMax,
    alongMin: a0,
    alongMax: a0 + total,
    depthSize,
    depth,
    couchMemo: new Map(),
    subCouches: blocks.reduce((sum, b) => sum + b.couches, 0)
  }
}

/**
 * Contraintes entre une colonne (R/L) et une rangée (B/T), dans un repère ramené au
 * quadrant bas-droite. Écarte `depths[s.side]` ou `depths[r.side]` ; vrai si l'un a bougé.
 */
function fixPair(s: GFan, r: GFan, depths: number[], W: number, H: number, sp: GSpacing): boolean {
  const mx = s.side === L
  const my = r.side === T
  const hw = W / 2
  const hh = H / 2
  let ds = mx ? hw - depths[s.side] : depths[s.side] - hw
  const Ds = s.depthSize
  const sA = my ? hh - s.alongMax : s.alongMin - hh
  const sB = my ? hh - s.alongMin : s.alongMax - hh
  const sEmax = my ? hh - s.eMin : s.eMax - hh
  let dr = my ? hh - depths[r.side] : depths[r.side] - hh
  const Dr = r.depthSize
  const rA = mx ? hw - r.alongMax : r.alongMin - hw
  const rB = mx ? hw - r.alongMin : r.alongMax - hw
  const rEmax = mx ? hw - r.eMin : r.eMax - hw
  const ds0 = ds
  const dr0 = dr
  // (a) blocs qui se chevauchent : on écarte l'éventail qui coûte le moins.
  if (ds < rB + sp.gapX && rA < ds + Ds + sp.gapX && sA < dr + Dr + sp.gapX && dr < sB + sp.gapX) {
    const pushS = rB + sp.gapX - ds
    const pushR = sB + sp.gapX - dr
    if (pushS <= pushR) ds += pushS
    else dr += pushR
  }
  // (b) liens de la colonne au-dessus des blocs de la rangée.
  if (rB > hw + HANDLE + SHRINK && rA < ds - HANDLE - SHRINK && sEmax > dr + SHRINK - sp.safe) {
    dr = sEmax - SHRINK + sp.safe
  }
  // (c) liens de la rangée à gauche des blocs de la colonne.
  if (rEmax > ds + SHRINK - sp.safe && sB > hh + HANDLE + SHRINK && sA < dr - HANDLE - SHRINK) {
    ds = rEmax - SHRINK + sp.safe
  }
  if (ds === ds0 && dr === dr0) return false
  if (ds !== ds0) depths[s.side] = mx ? floorG(hw - ds, sp.grid) : ceilG(hw + ds, sp.grid)
  if (dr !== dr0) depths[r.side] = my ? floorG(hh - dr, sp.grid) : ceilG(hh + dr, sp.grid)
  return true
}

/** t tel que t²(3 − 2t) = 6/ΔY, tabulé par pas de 1 px de ΔY (0 … 8 191). */
const T6 = ((): Float64Array => {
  const table = new Float64Array(8192)
  for (let dY = 7; dY < 8192; dY++) {
    const target = 6 / dY
    let t = Math.sqrt(target / 3)
    for (let i = 0; i < 6; i++) {
      const f = t * t * (3 - 2 * t) - target
      const df = 6 * t * (1 - t)
      if (df <= 0) break
      t -= f / df
    }
    table[dY] = t
  }
  return table
})()

/**
 * Longueur de tracé commune (à moins de 6 px) de deux liens qui partent de la même poignée,
 * hors des 30 px du départ (critère des liens « couchés »). Bézier de React Flow ramenée à :
 * départ (0,0) vers +x, arrivées (d, Y1) et (d, Y2), tangentes horizontales ; au même
 * paramètre t, l'écart vaut |Y1 − Y2|·t²(3 − 2t).
 */
function overlapLength(d: number, Y1: number, Y2: number): number {
  if (d <= 0) return 0
  const dY = Math.abs(Y1 - Y2)
  if (dY <= 6) return Infinity
  const t = T6[Math.min(8191, Math.round(dY))]
  const Y = Math.abs(Y1) < Math.abs(Y2) ? Y1 : Y2
  const hh = t / 2
  const xm = d * (1.5 * hh * (1 - hh) + hh * hh * hh)
  const ym = Y * hh * hh * (3 - 2 * hh)
  const xt = d * (1.5 * t * (1 - t) + t * t * t)
  const yt = Y * t * t * (3 - 2 * t)
  return Math.hypot(xm, ym) + Math.hypot(xt - xm, yt - ym) - 30
}

/** Paires couchées d'un éventail (liens qui partent de la même poignée du moyeu). */
function fanCouches(f: GFan, depth: number, W: number, H: number): number {
  const n = f.entry.length
  if (n < 2) return 0
  const known = f.couchMemo.get(depth)
  if (known !== undefined) return known
  const dOf = (j: number): number => {
    const b = f.blocks[f.entryOf[j]]
    const e = f.entryIdx[j]
    if (f.side === R) return depth - b.minX + b.ex[e] - W - 2 * HANDLE
    if (f.side === L) return W - (depth - b.maxX + b.ex[e] + b.ew[e]) - W - 2 * HANDLE
    if (f.side === B) return depth - b.minY + b.ey[e] - H - 2 * HANDLE
    return H - (depth - b.maxY + b.ey[e] + b.eh[e]) - H - 2 * HANDLE
  }
  const mid = f.side === R || f.side === L ? H / 2 : W / 2
  let count = 0
  const window = n > 16 ? 4 : 9
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < Math.min(n, i + window); j++) {
      const d = (dOf(i) + dOf(j)) / 2
      if (overlapLength(d, f.entry[i] - mid, f.entry[j] - mid) >= 40) count++
      else if (j > i + 1) break
    }
  }
  f.couchMemo.set(depth, count)
  return count
}

/** Géométrie d'un moyeu et de ses éventails (objet réutilisé : aucune allocation par essai). */
interface GGeo {
  couches: number
  minX: number
  minY: number
  maxX: number
  maxY: number
  /** Éventail de chaque côté (R, B, L, T), ou null. */
  fans: Array<GFan | null>
  /** Ligne d'affleurement retenue de chaque côté, après `fixPair`. */
  depths: number[]
}

function newGeo(): GGeo {
  return { couches: 0, minX: 0, minY: 0, maxX: 0, maxY: 0, fans: [null, null, null, null], depths: [0, 0, 0, 0] }
}

/** Profondeurs (cône puis boîtes libres), boîte et paires couchées d'un moyeu W × H. */
function solveGeo(W: number, H: number, fans: Array<GFan | null>, sp: GSpacing, out: GGeo): GGeo {
  const depths = out.depths
  for (let side = 0; side < 4; side++) {
    out.fans[side] = fans[side]
    depths[side] = fans[side]?.depth ?? 0
  }
  const sR = fans[R]
  const sL = fans[L]
  const rB = fans[B]
  const rT = fans[T]
  if ((sR || sL) && (rB || rT)) {
    for (let guard = 0; guard < 32; guard++) {
      let changed = false
      if (sR && rB && fixPair(sR, rB, depths, W, H, sp)) changed = true
      if (sR && rT && fixPair(sR, rT, depths, W, H, sp)) changed = true
      if (sL && rB && fixPair(sL, rB, depths, W, H, sp)) changed = true
      if (sL && rT && fixPair(sL, rT, depths, W, H, sp)) changed = true
      if (!changed) break
    }
  }
  let minX = 0
  let minY = 0
  let maxX = W
  let maxY = H
  let couches = 0
  for (let side = 0; side < 4; side++) {
    const f = fans[side]
    if (!f) continue
    const depth = depths[side]
    if (side === R) {
      maxX = Math.max(maxX, depth + f.depthSize)
      minY = Math.min(minY, f.alongMin)
      maxY = Math.max(maxY, f.alongMax)
    } else if (side === L) {
      minX = Math.min(minX, depth - f.depthSize)
      minY = Math.min(minY, f.alongMin)
      maxY = Math.max(maxY, f.alongMax)
    } else if (side === B) {
      maxY = Math.max(maxY, depth + f.depthSize)
      minX = Math.min(minX, f.alongMin)
      maxX = Math.max(maxX, f.alongMax)
    } else {
      minY = Math.min(minY, depth - f.depthSize)
      minX = Math.min(minX, f.alongMin)
      maxX = Math.max(maxX, f.alongMax)
    }
    couches += (sp.couch ? fanCouches(f, depth, W, H) : 0) + f.subCouches
  }
  out.couches = couches
  out.minX = minX
  out.minY = minY
  out.maxX = maxX
  out.maxY = maxY
  return out
}

/** Bloc d'un moyeu (repère : son coin haut-gauche) d'après sa géométrie retenue. */
function geoToBlock(geo: GGeo, W: number, H: number): GBlock {
  const kn: number[] = []
  const ke: number[] = []
  const kx: number[] = []
  const ky: number[] = []
  for (let side = 0; side < 4; side++) {
    const f = geo.fans[side]
    if (!f) continue
    const depth = geo.depths[side]
    f.nodes.forEach((k, i) => {
      const b = f.blocks[i]
      kn.push(k)
      ke.push(OPP[side])
      if (side === R) {
        kx.push(depth - b.minX)
        ky.push(f.hub[i])
      } else if (side === L) {
        kx.push(depth - b.maxX)
        ky.push(f.hub[i])
      } else if (side === B) {
        kx.push(f.hub[i])
        ky.push(depth - b.minY)
      } else {
        kx.push(f.hub[i])
        ky.push(depth - b.maxY)
      }
    })
  }
  return {
    couches: geo.couches,
    minX: geo.minX,
    minY: geo.minY,
    maxX: geo.maxX,
    maxY: geo.maxY,
    ex: [0],
    ey: [0],
    ew: [W],
    eh: [H],
    kn,
    ke,
    kx,
    ky
  }
}

// ——— Mesure des vrais tracés (sélection entre essais) ———

interface GEval {
  cards: number
  crossings: number
  /** Paires de liens couchés estimées (liens qui partent de la même poignée). */
  couches: number
}

/** Point d'attache d'un lien sur le côté `side` d'une fiche (10,5 px hors du bord). */
function handleAt(side: number, x: number, y: number, w: number, h: number): [number, number] {
  if (side === R) return [x + w + 10.5, y + h / 2]
  if (side === L) return [x - 10.5, y + h / 2]
  if (side === B) return [x + w / 2, y + h + 10.5]
  return [x + w / 2, y - 10.5]
}

/** Règle des côtés automatiques : |dx| ≥ |dy| → droite ou gauche, sinon bas ou haut. */
function sideOf(dx: number, dy: number): number {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? R : L
  return dy >= 0 ? B : T
}

/** Point de contrôle de la courbe de Bézier de React Flow, au départ du côté `side`. */
function controlOf(side: number, x1: number, y1: number, x2: number, y2: number): [number, number] {
  const off = (d: number): number => (d >= 0 ? 0.5 * d : 0.25 * 25 * Math.sqrt(-d))
  if (side === L) return [x1 - off(x1 - x2), y1]
  if (side === R) return [x1 + off(x2 - x1), y1]
  if (side === T) return [x1, y1 - off(y1 - y2)]
  return [x1, y1 + off(y2 - y1)]
}

/** Côté des cases de la grille de recherche (px). */
const CELL = 128
/** Échantillons par tracé : selon la longueur, entre 16 et 63 (codage lien·64 + segment). */
const MIN_SAMPLES = 16
const MAX_SAMPLES = 63

/** Le segment traverse-t-il l'intérieur du rectangle (Liang–Barsky) ? */
function segHitsRect(x1: number, y1: number, x2: number, y2: number, rx0: number, ry0: number, rx1: number, ry1: number): boolean {
  if (rx1 <= rx0 || ry1 <= ry0) return false
  // Boîtes disjointes : rien à couper.
  if (Math.max(x1, x2) <= rx0 || Math.min(x1, x2) >= rx1 || Math.max(y1, y2) <= ry0 || Math.min(y1, y2) >= ry1) return false
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (let i = 0; i < 4; i++) {
    const p = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dy : dy
    const q = i === 0 ? x1 - rx0 : i === 1 ? rx1 - x1 : i === 2 ? y1 - ry0 : ry1 - y1
    if (p === 0) {
      if (q <= 0) return false
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
  }
  return t1 > t0
}

/**
 * Mesure les vrais tracés d'une composante (côtés automatiques, Bézier de React Flow) :
 * fiches traversées (segment contre fiche réduite de 4 px), paires de liens qui se croisent
 * (hors des 14 px d'une extrémité commune), paires couchées estimées par poignée.
 */
function evalComponent(input: GrappeInput, px: number[], py: number[], edges: Array<[number, number]>): GEval {
  const { members } = input
  const idx = new Map<number, number>()
  members.forEach((v, i) => idx.set(v, i))
  const rw = input.rw
  const rh = input.rh
  const cw = input.cw
  const ch = input.ch
  const cells = new Map<number, number[]>()
  const cellKey = (cx: number, cy: number): number => (cx + 32768) * 65536 + (cy + 32768)
  members.forEach((v, i) => {
    const x0 = Math.floor((px[i] + SHRINK) / CELL)
    const x1 = Math.floor((px[i] + rw[v] - SHRINK) / CELL)
    const y0 = Math.floor((py[i] + SHRINK) / CELL)
    const y1 = Math.floor((py[i] + rh[v] - SHRINK) / CELL)
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const k = cellKey(cx, cy)
        const list = cells.get(k)
        if (list) list.push(i)
        else cells.set(k, [i])
      }
  })
  const segCells = new Map<number, number[]>()
  const polys: Float64Array[] = []
  const ends: Array<[number, number, number, number, number, number]> = []
  /** Liens par poignée : clé nœud·4 + côté → [lien, bout lointain x, y]. */
  const byHandle = new Map<number, number[]>()
  const addHandle = (node: number, side: number, e: number, fx: number, fy: number): void => {
    const k = node * 4 + side
    const list = byHandle.get(k)
    if (list) list.push(e, fx, fy)
    else byHandle.set(k, [e, fx, fy])
  }
  let cards = 0
  edges.forEach(([a, b], e) => {
    const ia = idx.get(a)!
    const ib = idx.get(b)!
    const ax = px[ia] + cw[a] / 2
    const ay = py[ia] + ch[a] / 2
    const bx = px[ib] + cw[b] / 2
    const by = py[ib] + ch[b] / 2
    const sa = sideOf(bx - ax, by - ay)
    const sb = sideOf(ax - bx, ay - by)
    const [x0, y0] = handleAt(sa, px[ia], py[ia], rw[a], rh[a])
    const [x3, y3] = handleAt(sb, px[ib], py[ib], rw[b], rh[b])
    const [x1, y1] = controlOf(sa, x0, y0, x3, y3)
    const [x2, y2] = controlOf(sb, x3, y3, x0, y0)
    addHandle(a, sa, e, x3, y3)
    addHandle(b, sb, e, x0, y0)
    const chord = Math.abs(x3 - x0) + Math.abs(y3 - y0)
    const S = Math.max(MIN_SAMPLES, Math.min(MAX_SAMPLES, Math.ceil(chord / 24)))
    const poly = new Float64Array(2 * (S + 1))
    for (let k = 0; k <= S; k++) {
      const t = k / S
      const u = 1 - t
      poly[2 * k] = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3
      poly[2 * k + 1] = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3
    }
    const hitCards = new Set<number>()
    for (let k = 0; k < S; k++) {
      const sx1 = poly[2 * k]
      const sy1 = poly[2 * k + 1]
      const sx2 = poly[2 * k + 2]
      const sy2 = poly[2 * k + 3]
      const cx0 = Math.floor(Math.min(sx1, sx2) / CELL)
      const cx1 = Math.floor(Math.max(sx1, sx2) / CELL)
      const cy0 = Math.floor(Math.min(sy1, sy2) / CELL)
      const cy1 = Math.floor(Math.max(sy1, sy2) / CELL)
      for (let cx = cx0; cx <= cx1; cx++)
        for (let cy = cy0; cy <= cy1; cy++) {
          const key = cellKey(cx, cy)
          const list = cells.get(key)
          if (list) {
            for (const c of list) {
              if (c === ia || c === ib || hitCards.has(c)) continue
              const v = members[c]
              if (segHitsRect(sx1, sy1, sx2, sy2, px[c] + SHRINK, py[c] + SHRINK, px[c] + rw[v] - SHRINK, py[c] + rh[v] - SHRINK)) hitCards.add(c)
            }
          }
          const segs = segCells.get(key)
          if (segs) segs.push(e * 64 + k)
          else segCells.set(key, [e * 64 + k])
        }
    }
    cards += hitCards.size
    polys.push(poly)
    ends.push([a, b, x0, y0, x3, y3])
  })
  const crossed = new Set<number>()
  const E = edges.length
  for (const list of segCells.values()) {
    for (let i = 0; i < list.length; i++) {
      const e1 = Math.floor(list[i] / 64)
      const k1 = list[i] % 64
      const P = polys[e1]
      const ax = P[2 * k1]
      const ay = P[2 * k1 + 1]
      const bx = P[2 * k1 + 2]
      const by = P[2 * k1 + 3]
      const pMinX = Math.min(ax, bx)
      const pMaxX = Math.max(ax, bx)
      const pMinY = Math.min(ay, by)
      const pMaxY = Math.max(ay, by)
      for (let j = i + 1; j < list.length; j++) {
        const e2 = Math.floor(list[j] / 64)
        if (e1 === e2) continue
        const k2 = list[j] % 64
        const Q = polys[e2]
        const cx = Q[2 * k2]
        const cy = Q[2 * k2 + 1]
        const dx = Q[2 * k2 + 2]
        const dy = Q[2 * k2 + 3]
        // Boîtes disjointes : pas de croisement possible.
        if (Math.max(cx, dx) < pMinX || Math.min(cx, dx) > pMaxX || Math.max(cy, dy) < pMinY || Math.min(cy, dy) > pMaxY) continue
        const pairKey = Math.min(e1, e2) * E + Math.max(e1, e2)
        if (crossed.has(pairKey)) continue
        const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
        const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
        const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
        if (!(d1 * d2 < 0 && d3 * d4 < 0)) continue
        // Point d'intersection, ignoré près d'une extrémité commune.
        const tt = d3 / (d3 - d4)
        const ix = ax + tt * (bx - ax)
        const iy = ay + tt * (by - ay)
        const [a1, b1, sx1, sy1, tx1, ty1] = ends[e1]
        const [a2, b2, sx2, sy2, tx2, ty2] = ends[e2]
        let skip = false
        const nearPt = (x: number, y: number): boolean => Math.hypot(ix - x, iy - y) < 14
        if ((a1 === a2 || a1 === b2) && nearPt(sx1, sy1)) skip = true
        if ((b1 === a2 || b1 === b2) && nearPt(tx1, ty1)) skip = true
        if ((a2 === a1 || a2 === b1) && nearPt(sx2, sy2)) skip = true
        if ((b2 === a1 || b2 === b1) && nearPt(tx2, ty2)) skip = true
        if (!skip) crossed.add(pairKey)
      }
    }
  }
  // Couchés : liens qui partent de la même poignée, rangés par écart latéral.
  let couches = 0
  for (const [k, list] of byHandle) {
    const n = list.length / 3
    if (n < 2) continue
    const node = Math.floor(k / 4)
    const side = k % 4
    const i = idx.get(node)!
    const [hx, hy] = handleAt(side, px[i], py[i], rw[node], rh[node])
    const ax = DIR[side][0]
    const ay = DIR[side][1]
    const dd: number[] = []
    const yy: number[] = []
    for (let j = 0; j < n; j++) {
      const fx = list[3 * j + 1] - hx
      const fy = list[3 * j + 2] - hy
      dd.push(fx * ax + fy * ay)
      yy.push(-fx * ay + fy * ax)
    }
    const order = dd.map((_d, j) => j).sort((p, q) => cmp(yy[p], yy[q]) || cmp(p, q))
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const jp = order[p]
        const jq = order[q]
        const d = (Math.max(0, dd[jp]) + Math.max(0, dd[jq])) / 2
        if (overlapLength(d, yy[jp], yy[jq]) >= 40) couches++
        else if (q > p + 1) break
      }
    }
  }
  return { cards, crossings: crossed.size, couches }
}

// ——— Tas binaire à clé lexicographique (k1, k2, k3), charge (u, p) ———

class MinHeap {
  private readonly data: number[] = []
  size = 0
  private less(i: number, j: number): boolean {
    const d = this.data
    const a = i * 5
    const b = j * 5
    if (d[a] !== d[b]) return d[a] < d[b]
    if (d[a + 1] !== d[b + 1]) return d[a + 1] < d[b + 1]
    return d[a + 2] < d[b + 2]
  }
  private swap(i: number, j: number): void {
    const d = this.data
    for (let k = 0; k < 5; k++) {
      const t = d[i * 5 + k]
      d[i * 5 + k] = d[j * 5 + k]
      d[j * 5 + k] = t
    }
  }
  push(k1: number, k2: number, k3: number, u: number, p: number): void {
    this.data.push(k1, k2, k3, u, p)
    let i = this.size++
    while (i > 0) {
      const up = (i - 1) >> 1
      if (!this.less(i, up)) break
      this.swap(i, up)
      i = up
    }
  }
  pop(): [number, number] {
    const d = this.data
    const out: [number, number] = [d[3], d[4]]
    const last = --this.size
    if (last > 0) {
      for (let k = 0; k < 5; k++) d[k] = d[last * 5 + k]
    }
    d.length = last * 5
    let i = 0
    for (;;) {
      const l = 2 * i + 1
      const r = l + 1
      let m = i
      if (l < this.size && this.less(l, m)) m = l
      if (r < this.size && this.less(r, m)) m = r
      if (m === i) break
      this.swap(i, m)
      i = m
    }
    return out
  }
}

// ——— Disposition d'une composante ———

/**
 * Rosace d'une composante reliée. Essaie quelques racines et arbres couvrants (dans le budget)
 * et garde l'essai au meilleur score sur les vrais tracés : fiches traversées × 3, croisements,
 * paires couchées × 2, perte de zoom. Positions relatives au coin haut-gauche de la boîte.
 */
export function layoutGrappe(input: GrappeInput): GrappeLayout {
  const { members, adj, w: gw, h: gh, grid, viewport, maxRowWidth } = input
  const sp: GSpacing = {
    gapX: input.gapX,
    gapY: input.gapY,
    rowGap: input.rowGap,
    grid,
    cone: Math.max(2, grid),
    safe: Math.max(2, Math.ceil(grid / 2) + 1),
    couch: members.length <= BIG_COMPONENT
  }
  /** Très grande composante : recherche réduite (durée). */
  const big = !sp.couch
  const N = adj.length
  const inComp = new Set(members)
  // ——— Ponts : éléments de degré 2 entre les deux mêmes moyeux (≥ 2 par paire). ———
  const pairBridges = new Map<number, number[]>()
  for (const u of members) {
    const a = adj[u]
    if (a.length !== 2) continue
    const key = a[0] * N + a[1]
    const list = pairBridges.get(key)
    if (list) list.push(u)
    else pairBridges.set(key, [u])
  }
  const groups: Array<{ a: number; b: number; bridges: number[] }> = []
  const isBridge = new Set<number>()
  const isEnd = new Set<number>()
  const keys = [...pairBridges.keys()].sort((x, y) => cmp(pairBridges.get(y)!.length, pairBridges.get(x)!.length) || cmp(x, y))
  for (const key of keys) {
    const list = pairBridges.get(key)!
    if (list.length < 2) continue
    const a = Math.floor(key / N)
    const b = key % N
    if (isBridge.has(a) || isBridge.has(b) || list.some((u) => isEnd.has(u) || isBridge.has(u))) continue
    groups.push({ a, b, bridges: [...list].sort(cmp) })
    for (const u of list) isBridge.add(u)
    isEnd.add(a)
    isEnd.add(b)
  }
  const groupOf = (v: number): { a: number; b: number; bridges: number[] } => groups[v - N]
  /** Clé de tri : rang ; groupe de ponts = rang de son 1er pont. */
  const sortKey = (v: number): number => (v >= N ? groupOf(v).bridges[0] : v)
  // Graphe contracté (ponts → nœud virtuel N + j).
  const adjC = new Map<number, number[]>()
  for (const v of members) if (!isBridge.has(v)) adjC.set(v, adj[v].filter((u) => !isBridge.has(u)))
  groups.forEach((grp, j) => {
    adjC.get(grp.a)!.push(N + j)
    adjC.get(grp.b)!.push(N + j)
    adjC.set(N + j, [grp.a, grp.b])
  })
  for (const list of adjC.values()) list.sort((x, y) => cmp(sortKey(x), sortKey(y)))
  const realMembers = members.filter((v) => !isBridge.has(v))

  // Racines candidates : la plus centrale d'abord, puis les plus forts degrés.
  const rootCandidates: number[] = []
  {
    let r0 = input.root
    if (isBridge.has(r0)) {
      const [a, b] = adj[r0]
      r0 = adj[a].length >= adj[b].length ? a : b
    }
    rootCandidates.push(r0)
    const byDegree = [...realMembers].sort((x, y) => cmp(adj[y].length, adj[x].length) || cmp(x, y))
    for (const v of byDegree) {
      if (rootCandidates.length >= ROOT_TRIES) break
      if (!rootCandidates.includes(v) && adj[v].length >= 3) rootCandidates.push(v)
    }
  }
  const searching = members.length <= SEARCH_MAX
  const edgeList: Array<[number, number]> = []
  for (const v of members) for (const u of adj[v]) if (u > v && inComp.has(u)) edgeList.push([v, u])

  type Run = { x: number[]; y: number[]; width: number; height: number; anchor: number; score: number }
  type Tree = { root: number; parent: Map<number, number>; order: number[]; sig: string }
  /** Arbre couvrant du graphe contracté depuis `root` : en largeur, ou « par moyeux » (Prim). */
  const treeOf = (root: number, prim: boolean): Tree => {
    const parent = new Map<number, number>([[root, -1]])
    const order = [root]
    if (prim) {
      // Arbre couvrant « par moyeux » (Prim, poids = degré le plus fort des deux bouts) :
      // chaque attribut se rattache à son moyeu, pas au premier voisin découvert.
      const degC = (v: number): number => adjC.get(v)?.length ?? 0
      const heap = new MinHeap()
      const push = (p: number, u: number): void => {
        // Clé : poids décroissant, puis rang de l'enfant, puis rang du parent.
        heap.push(-Math.max(degC(p), degC(u)), sortKey(u), sortKey(p), u, p)
      }
      for (const u of adjC.get(root) ?? []) push(root, u)
      while (heap.size > 0) {
        const [u, p] = heap.pop()
        if (parent.has(u)) continue
        parent.set(u, p)
        order.push(u)
        for (const x of adjC.get(u) ?? []) if (!parent.has(x)) push(u, x)
      }
      // Ordre « parents avant enfants » : profondeur croissante (le post-ordre l'exige).
      const depth = new Map<number, number>([[root, 0]])
      for (const v of order) if (v !== root) depth.set(v, depth.get(parent.get(v)!)! + 1)
      order.sort((a, b) => cmp(depth.get(a)!, depth.get(b)!) || cmp(sortKey(a), sortKey(b)))
    } else {
      // Arbre couvrant en largeur sur le graphe contracté.
      for (let head = 0; head < order.length; head++) {
        const v = order[head]
        for (const u of adjC.get(v) ?? []) {
          if (parent.has(u)) continue
          parent.set(u, v)
          order.push(u)
        }
      }
    }
    // Signature (parent de chaque nœud, par rang) : deux arbres identiques ne sont essayés qu'une fois.
    const sig = [...parent.entries()].sort((a, b) => cmp(a[0], b[0])).map((e) => e[1]).join(',')
    return { root, parent, order, sig }
  }
  /** Un essai : grappes de bas en haut (post-ordre), positions, puis score sur les vrais tracés. */
  const runOnce = (tree: Tree, partnerPos: Map<number, [number, number]> | null): Run => {
    const { root, parent, order } = tree
    const kids = new Map<number, number[]>()
    for (const v of order) kids.set(v, [])
    for (const v of order) {
      const p = parent.get(v)!
      if (p >= 0) kids.get(p)!.push(v)
    }
    for (const list of kids.values()) list.sort((x, y) => cmp(sortKey(x), sortKey(y)))
    for (const u of isBridge) kids.set(u, [])
    const subArea = new Map<number, number>()
    for (let i = order.length - 1; i >= 0; i--) {
      const v = order[i]
      let a = 0
      if (v >= N) for (const u of groupOf(v).bridges) a += gw[u] * gh[u]
      else a = gw[v] * gh[v]
      for (const k of kids.get(v)!) a += subArea.get(k)!
      subArea.set(v, a)
    }
    // 2e passe : direction des partenaires (liens hors arbre) de chaque sous-arbre.
    const pull = new Map<number, [number, number, number]>()
    if (partnerPos) {
      const treeEdge = (a: number, b: number): boolean => {
        if (isBridge.has(a) || isBridge.has(b)) {
          const u = isBridge.has(a) ? a : b
          const w = u === a ? b : a
          for (const grp of groups) {
            if (!grp.bridges.includes(u)) continue
            const j = groups.indexOf(grp) + N
            return parent.get(j) === w || parent.get(w) === j
          }
        }
        return parent.get(a) === b || parent.get(b) === a
      }
      const depthOf = new Map<number, number>([[root, 0]])
      for (const v of order) if (v !== root) depthOf.set(v, depthOf.get(parent.get(v)!)! + 1)
      const lift = (v: number): number => {
        if (!isBridge.has(v)) return v
        for (let j = 0; j < groups.length; j++) if (groups[j].bridges.includes(v)) return N + j
        return v
      }
      for (const [a0, b0] of edgeList) {
        if (treeEdge(a0, b0)) continue
        const pa = partnerPos.get(a0)
        const pb = partnerPos.get(b0)
        if (!pa || !pb) continue
        let a = lift(a0)
        let b = lift(b0)
        const pathA: number[] = []
        const pathB: number[] = []
        while (a !== b) {
          if ((depthOf.get(a) ?? 0) >= (depthOf.get(b) ?? 0)) {
            pathA.push(a)
            a = parent.get(a)!
          } else {
            pathB.push(b)
            b = parent.get(b)!
          }
          if (a === undefined || b === undefined) break
        }
        const add = (list: number[], target: [number, number]): void => {
          for (const v of list) {
            const p = parent.get(v)!
            const from = p >= 0 ? partnerPos.get(p >= N ? groupOf(p).bridges[0] : p) : undefined
            if (!from) continue
            const dx = target[0] - from[0]
            const dy = target[1] - from[1]
            const len = Math.hypot(dx, dy)
            if (len < 1) continue
            const cur = pull.get(v) ?? [0, 0, 0]
            pull.set(v, [cur[0] + dx / len, cur[1] + dy / len, cur[2] + 1])
          }
        }
        add(pathA, pb)
        add(pathB, pa)
      }
    }
    const memo = new Map<number, GBlock>()
    const leafBlock = (k: number): GBlock => ({
      couches: 0,
      minX: 0,
      minY: 0,
      maxX: gw[k],
      maxY: gh[k],
      ex: [0],
      ey: [0],
      ew: [gw[k]],
      eh: [gh[k]],
      kn: [],
      ke: [],
      kx: [],
      ky: []
    })
    /** Coût d'une grappe selon l'éventail qui la recevra : colonne (entrée G/D) → la hauteur compte double. */
    const blockCost = (geo: GGeo, entrySide: number): number => {
      // Largeurs ramenées à l'écran (16:9) : une largeur coûte moins qu'une hauteur.
      const w = (geo.maxX - geo.minX) / ASPECT_W
      const h = geo.maxY - geo.minY
      const size = entrySide === L || entrySide === R ? h * (h + w) : w * (w + h)
      return Math.log(size) + COUCHE_WEIGHT * geo.couches
    }
    /** Coût de la grappe racine : perte de zoom, couchés, forme trop allongée, largeur hors limite. */
    const rootCost = (geo: GGeo): number => {
      const w = geo.maxX - geo.minX
      const h = geo.maxY - geo.minY
      const z = Math.min(viewport.width / w, viewport.height / h)
      let cost = -Math.log(z) + COUCHE_WEIGHT * geo.couches + w * h * 1e-12
      if (members.length >= FIT_MIN_ITEMS && Math.max(w / h, h / w) > FIT_MAX_RATIO) cost += 1
      if (w > maxRowWidth) cost += 1e3 + w
      return cost
    }
    /** Groupe de ponts : ponts côte à côte face à l'entrée, puis le moyeu lointain dans leur cône. */
    const buildBridge = (v: number, entrySide: number): GBlock => {
      const grp = groupOf(v)
      const far = kids.get(v)!.length > 0 ? kids.get(v)![0] : -1
      const vertical = entrySide === L || entrySide === R
      const Bs = grp.bridges
      let maxW = 0
      let maxH = 0
      for (const u of Bs) {
        maxW = Math.max(maxW, gw[u])
        maxH = Math.max(maxH, gh[u])
      }
      const bx: number[] = []
      const by: number[] = []
      let cursor = 0
      for (const u of Bs) {
        if (vertical) {
          bx.push(entrySide === L ? 0 : maxW - gw[u])
          by.push(cursor)
          cursor = ceilG(cursor + gh[u] + sp.rowGap, grid)
        } else {
          by.push(entrySide === T ? 0 : maxH - gh[u])
          bx.push(cursor)
          cursor = ceilG(cursor + gw[u] + sp.gapX, grid)
        }
      }
      let minX = 0
      let minY = 0
      let maxX = vertical ? maxW : bx[bx.length - 1] + gw[Bs[Bs.length - 1]]
      let maxY = vertical ? by[by.length - 1] + gh[Bs[Bs.length - 1]] : maxH
      const kn: number[] = [...Bs]
      const ke: number[] = Bs.map(() => entrySide)
      const kx: number[] = [...bx]
      const ky: number[] = [...by]
      let couches = 0
      if (far >= 0) {
        const fe = entrySide // le moyeu lointain est tourné vers les ponts
        const fb = build(far, fe)
        const fw = gw[far]
        const fh = gh[far]
        const centers = Bs.map((u, i) => (vertical ? by[i] + gh[u] / 2 : bx[i] + gw[u] / 2))
        const midC = (centers[0] + centers[centers.length - 1]) / 2
        let hx: number
        let hy: number
        if (vertical) {
          hy = roundG(midC - fh / 2, grid)
          const fcy = hy + fh / 2
          if (entrySide === L) {
            hx = ceilG(maxW + sp.gapX, grid)
            Bs.forEach((u, i) => {
              const need = Math.abs(fcy - centers[i]) + sp.cone + bx[i] + gw[u] / 2 - fw / 2
              hx = Math.max(hx, ceilG(need, grid))
            })
          } else {
            hx = floorG(-sp.gapX - fw, grid)
            Bs.forEach((u, i) => {
              const need = bx[i] + gw[u] / 2 - Math.abs(fcy - centers[i]) - sp.cone - fw / 2
              hx = Math.min(hx, floorG(need, grid))
            })
          }
        } else {
          hx = roundG(midC - fw / 2, grid)
          const fcx = hx + fw / 2
          if (entrySide === T) {
            hy = ceilG(maxH + sp.gapY, grid)
            Bs.forEach((u, i) => {
              const need = Math.abs(fcx - centers[i]) + sp.cone + 1 + by[i] + gh[u] / 2 - fh / 2
              hy = Math.max(hy, ceilG(need, grid))
            })
          } else {
            hy = floorG(-sp.gapY - fh, grid)
            Bs.forEach((u, i) => {
              const need = by[i] + gh[u] / 2 - Math.abs(fcx - centers[i]) - sp.cone - 1 - fh / 2
              hy = Math.min(hy, floorG(need, grid))
            })
          }
        }
        kn.push(far)
        ke.push(fe)
        kx.push(hx)
        ky.push(hy)
        minX = Math.min(minX, hx + fb.minX)
        minY = Math.min(minY, hy + fb.minY)
        maxX = Math.max(maxX, hx + fb.maxX)
        maxY = Math.max(maxY, hy + fb.maxY)
        // Liens ponts → moyeu lointain : éventail sur la poignée d'entrée du moyeu.
        let d = 0
        const Ys: number[] = []
        Bs.forEach((u, i) => {
          if (entrySide === L) d += hx - HANDLE - (bx[i] + gw[u] + HANDLE)
          else if (entrySide === R) d += bx[i] - HANDLE - (hx + fw + HANDLE)
          else if (entrySide === T) d += hy - HANDLE - (by[i] + gh[u] + HANDLE)
          else d += by[i] - HANDLE - (hy + fh + HANDLE)
          Ys.push(centers[i] - (vertical ? hy + fh / 2 : hx + fw / 2))
        })
        d /= Bs.length
        for (let i = 0; i < Bs.length; i++)
          for (let j = i + 1; j < Math.min(Bs.length, i + 9); j++) if (overlapLength(d, Ys[i], Ys[j]) >= 40) couches++
        couches += fb.couches
      }
      return {
        couches,
        minX,
        minY,
        maxX,
        maxY,
        ex: [...bx],
        ey: [...by],
        ew: Bs.map((u) => gw[u]),
        eh: Bs.map((u) => gh[u]),
        kn,
        ke,
        kx,
        ky
      }
    }

    /** Grappe de `v` entrée par `entrySide` (−1 : racine) : côté de chaque enfant, puis géométrie (mémo). */
    const build = (v: number, entrySide: number): GBlock => {
      const key = v * 5 + entrySide + 1
      const hit = memo.get(key)
      if (hit) return hit
      if (v >= N) {
        const block = buildBridge(v, entrySide)
        memo.set(key, block)
        return block
      }
      const children = kids.get(v) ?? []
      if (children.length === 0) {
        const leaf = leafBlock(v)
        memo.set(key, leaf)
        return leaf
      }
      const W = gw[v]
      const H = gh[v]
      const allowed = [R, B, L, T].filter((s) => s !== entrySide)
      const baseCost = entrySide < 0 ? rootCost : (g: GGeo): number => blockCost(g, entrySide)
      const n = children.length
      const sides = new Int8Array(n).fill(-1)
      // 2e passe : pénalité de chaque enfant selon le côté qui le porte (enfants qui tournent le dos à leurs partenaires).
      const pterm = partnerPos ? new Float64Array(n * 4) : null
      if (pterm) {
        children.forEach((k, i) => {
          const p = pull.get(k)
          if (!p) return
          const len = Math.hypot(p[0], p[1])
          if (len < 1e-9) return
          for (let s = 0; s < 4; s++) {
            const cos = (p[0] * DIR[s][0] + p[1] * DIR[s][1]) / len
            pterm[i * 4 + s] = (PARTNER_WEIGHT * p[2] * (1 - cos)) / 2
          }
        })
      }
      // Éventail d'un côté pour l'affectation courante (enfants par rang), mis en cache par (côté, sous-ensemble).
      const useMask = n <= 30
      const tplCache = new Map<number, GFan>()
      const fanOf = (side: number): GFan | null => {
        let mask = 0
        let count = 0
        for (let i = 0; i < n; i++) {
          if (sides[i] !== side) continue
          count++
          if (useMask) mask |= 1 << i
        }
        if (count === 0) return null
        const cacheKey = side * 1073741824 + (mask >>> 0)
        if (useMask) {
          const hitFan = tplCache.get(cacheKey)
          if (hitFan) return hitFan
        }
        const nodes: number[] = []
        const blocks: GBlock[] = []
        for (let i = 0; i < n; i++) {
          if (sides[i] !== side) continue
          nodes.push(children[i])
          blocks.push(build(children[i], OPP[side]))
        }
        const fan = fanAlong(side, nodes, blocks, W, H, entrySide, sp)
        if (useMask) tplCache.set(cacheKey, fan)
        return fan
      }
      const cur: Array<GFan | null> = [null, null, null, null]
      const geo = newGeo()
      const evalNow = (): number => {
        let cost = baseCost(solveGeo(W, H, cur, sp, geo))
        if (pterm) for (let i = 0; i < n; i++) if (sides[i] >= 0) cost += pterm[i * 4 + sides[i]]
        return cost
      }
      /** Change le côté de l'enfant i (−1 : retiré) et met à jour les deux éventails touchés. */
      const setSide = (i: number, side: number): void => {
        const old = sides[i]
        if (old === side) return
        sides[i] = side
        if (old >= 0) cur[old] = fanOf(old)
        if (side >= 0) cur[side] = fanOf(side)
      }
      let bestCost = Infinity
      if (n <= (entrySide < 0 ? (big ? BRUTE_ROOT_BIG : BRUTE_ROOT) : big ? BRUTE_KID_BIG : BRUTE_KID)) {
        // Petit moyeu : toutes les affectations.
        const m = allowed.length
        const total = m ** n
        let best = 0
        for (let code = 0; code < total; code++) {
          let c = code
          for (let i = 0; i < n; i++) {
            sides[i] = allowed[c % m]
            c = Math.floor(c / m)
          }
          for (let s = 0; s < 4; s++) cur[s] = fanOf(s)
          const value = evalNow()
          if (value < bestCost) {
            bestCost = value
            best = code
          }
        }
        let c = best
        for (let i = 0; i < n; i++) {
          sides[i] = allowed[c % m]
          c = Math.floor(c / m)
        }
        for (let s = 0; s < 4; s++) cur[s] = fanOf(s)
      } else {
        // Glouton : plus gros sous-arbres d'abord, puis passes d'amélioration (premier gain).
        const index = new Map(children.map((k, i) => [k, i]))
        const processing = [...children].sort((a, b) => cmp(subArea.get(b)!, subArea.get(a)!) || cmp(sortKey(a), sortKey(b)))
        for (const k of processing) {
          const i = index.get(k)!
          let bestSide = allowed[0]
          let best = Infinity
          for (const side of allowed) {
            setSide(i, side)
            const value = evalNow()
            if (value < best) {
              best = value
              bestSide = side
            }
          }
          setSide(i, bestSide)
          bestCost = best
        }
        for (let round = 0; round < (big || n > 40 ? 0 : n > 20 ? 2 : 4); round++) {
          let improved = false
          for (let i = 0; i < n; i++) {
            const keep = sides[i]
            for (const side of allowed) {
              if (side === keep) continue
              setSide(i, side)
              const value = evalNow()
              if (value < bestCost - 1e-9) {
                bestCost = value
                improved = true
                break
              }
              setSide(i, keep)
            }
          }
          if (!improved) break
        }
      }
      const block = geoToBlock(solveGeo(W, H, cur, sp, geo), W, H)
      memo.set(key, block)
      return block
    }

    const top = build(root, -1)
    // Positions : on descend l'arbre des blocs retenus depuis la racine.
    const posX = new Map<number, number>([[root, 0]])
    const posY = new Map<number, number>([[root, 0]])
    const stack: Array<[number, number]> = [[root, -1]]
    while (stack.length > 0) {
      const [v, e] = stack.pop()!
      const b = memo.get(v * 5 + e + 1)
      if (!b) continue
      const x0 = posX.get(v)!
      const y0 = posY.get(v)!
      b.kn.forEach((k, i) => {
        posX.set(k, x0 + b.kx[i])
        posY.set(k, y0 + b.ky[i])
        if (!isBridge.has(k) || v < N) stack.push([k, b.ke[i]])
      })
    }
    const x = members.map((v) => posX.get(v)! - top.minX)
    const y = members.map((v) => posY.get(v)! - top.minY)
    const width = top.maxX - top.minX
    const height = top.maxY - top.minY
    let score = 0
    if (searching) {
      const ev = evalComponent(input, x, y, edgeList)
      const z = Math.min(viewport.width / width, viewport.height / height)
      score = 3 * ev.cards + ev.crossings + 2 * ev.couches - ZOOM_WEIGHT * Math.log(z)
      if (width > maxRowWidth) score += 1e6
    }
    return { x, y, width, height, anchor: root, score }
  }

  let best: Run | null = null
  const roots = searching ? rootCandidates.slice(0, members.length > SEARCH_ROOTS_MAX ? 2 : ROOT_TRIES) : rootCandidates.slice(0, 1)
  // Liens hors arbre du graphe CONTRACTÉ (ponts regroupés) : ≥ 3 → l'arbre couvrant et
  // l'orientation vers les partenaires comptent (sinon un seul essai par racine).
  let edgesC = 0
  for (const list of adjC.values()) edgesC += list.length
  const cyclic = edgesC / 2 - (adjC.size - 1) >= MIN_EXTRA_EDGES
  // Budget : chaque essai coûte |composante| unités ; le 1er essai est toujours fait.
  let units = input.budget ? input.budget.left : Infinity
  let runsLeft = MAX_RUNS
  const take = (): boolean => {
    if (best && (units < members.length || runsLeft <= 0)) return false
    units -= members.length
    runsLeft--
    return true
  }
  const same = (a: Run, b: Run): boolean => a.x.every((v, i) => v === b.x[i]) && a.y.every((v, i) => v === b.y[i])
  search: for (const root of roots) {
    // Arbres couvrants essayés : en largeur, et (graphes à cycles) « par moyeux » s'il diffère.
    const trees = [treeOf(root, false)]
    if (searching && cyclic) {
      const t2 = treeOf(root, true)
      if (t2.sig !== trees[0].sig) trees.push(t2)
    }
    for (const tree of trees) {
      if (!take()) break search
      const first = runOnce(tree, null)
      if (!best || first.score < best.score - 1e-9) best = first
      if (!searching || !cyclic) continue
      // 2e passe : grappes tournées vers leurs partenaires (positions de la passe précédente).
      let prev = first
      for (let pass = 0; pass < PARTNER_PASSES; pass++) {
        if (!take()) break search
        const pos = new Map<number, [number, number]>()
        members.forEach((v, i) => pos.set(v, [prev.x[i] + gw[v] / 2, prev.y[i] + gh[v] / 2]))
        const next = runOnce(tree, pos)
        if (next.score < best.score - 1e-9) best = next
        if (same(next, prev)) break
        prev = next
      }
    }
  }
  if (input.budget) input.budget.left = Math.max(0, units)
  const b = best!
  return { x: b.x, y: b.y, width: b.width, height: b.height, anchor: b.anchor }
}
