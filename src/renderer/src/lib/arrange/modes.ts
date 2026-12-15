/**
 * Rangement automatique (§2.10) — disposition d'UNE partition (zone ou hors zone)
 * selon le mode. Les blocs sont construits ici (arbres par le moteur, groupes,
 * colonnes de dates, grille), puis posés par `engine.placeBlocks` en positions
 * ABSOLUES. Aucune lecture de position hormis `current` (ancre du 1er bloc), les
 * membres sans lien en Par liens (obstacles fixes), le cadre de la zone et les obstacles.
 *
 * Dans une zone, Intelligent et Par liens vérifient que le résultat tient dans le cadre
 * intérieur ; sinon ils essaient des grilles de repli qui gardent les fiches reliées
 * voisines (`zoneFit.ts`) avant la grille par rang du moteur (T-0001).
 * Par date (ajout ou, T-0019, événement), hors zone : sous-colonnes plus hautes quand la bande
 * est trop allongée (`shape.ts`). « Désencombrer » (T-0019) ne passe jamais ici (declutter.ts).
 * Q5 (a) : compte rendu des essais « arbres » d'une zone (`report`), sondes (`trials: 'trees'`)
 * et étendue naturelle des arbres (`naturalExtent`), lus par `zoneGrow.ts`.
 */
import type { Box, LayoutOptions, PlaceOptions, Point, ZonedLayoutRect, ZonePartitionContext } from '@/lib/autoLayout'
import type { ArrangeEdge, ArrangeEngine, ArrangeItem, ArrangeMode, LayoutBlock } from './types'
import { orderWithResultCards } from './families'
import {
  ARRANGE_GAP_X,
  ARRANGE_ROW_GAP,
  DATE_GAP,
  DATE_MAX_COLUMNS_PER_ROW,
  GROUP_GAP,
  ceilToGrid,
  gridBlock,
  gridColumns,
  groupBlocks,
  quantize
} from './blocks'
import { dateBlocks, planBuckets, type BucketPlan, type DateField } from './buckets'
import { chooseDateRows } from './shape'
import { insideFrame, neighbourGrid, treeGrid, treeOrder, type Frame } from './zoneFit'

/** Écarts communs (§1.6, §2.1). */
export const ARRANGE_LAYOUT_GAPS = Object.freeze({ gapX: 60, gapY: 110, componentGap: 160, margin: 60 })

/** Q5 (a) : issue des essais « arbres » d'une partition de zone (§1.3, §5.3). */
export type ZoneVerdict = 'trees' | 'band' | 'grid'

export interface PartitionReport {
  verdict: ZoneVerdict
  /** Positions de l'essai 1 : arbres + bande par famille (smart) ; arbres (links). */
  trial1: ReadonlyMap<string, Point>
}

export interface PartitionArgs {
  mode: ArrangeMode
  ctx: ZonePartitionContext
  /** Liens visibles du pool. */
  edges: ArrangeEdge[]
  itemsById: ReadonlyMap<string, ArrangeItem>
  rank: ReadonlyMap<string, number>
  bucketPlan: BucketPlan | null
  grid: number
  engine: ArrangeEngine
  /** Q5 : 'trees' = sonde ; arrêt après les essais « arbres » (smart 1 à 3, links 1). Défaut 'all'. */
  trials?: 'all' | 'trees'
  /** Q5 : appelé une fois par appel, seulement dans une zone, en smart ou links, si la partition a au moins un arbre. */
  report?: (report: PartitionReport) => void
}

/** Éléments du tableau des membres (taille de calcul = celle du membre). */
function memberItemsOf(members: ReadonlyArray<ZonedLayoutRect>, itemsById: ReadonlyMap<string, ArrangeItem>): ArrangeItem[] {
  const memberItems: ArrangeItem[] = []
  for (const member of members) {
    const item = itemsById.get(member.id)
    memberItems.push(
      item
        ? { ...item, x: member.x, y: member.y, width: member.width, height: member.height }
        : {
            id: member.id,
            kind: 'text',
            x: member.x,
            y: member.y,
            width: member.width,
            height: member.height,
            storedWidth: member.width,
            storedHeight: member.height,
            title: '',
            createdAt: 0
          }
    )
  }
  return memberItems
}

/** Liens internes à la partition (deux bouts membres, distincts), dans l'ordre des liens. */
function internalEdges(edges: ReadonlyArray<ArrangeEdge>, memberIds: ReadonlySet<string>): Array<{ source: string; target: string }> {
  return edges
    .filter((edge) => memberIds.has(edge.source) && memberIds.has(edge.target) && edge.source !== edge.target)
    .map((edge) => ({ source: edge.source, target: edge.target }))
}

/** Positions ABSOLUES des membres rangés de la partition (absent = ne bouge pas). */
export function layoutPartition(args: PartitionArgs): Map<string, Point> {
  const { mode, ctx, rank, grid, engine } = args
  const members = ctx.members
  if (!members || members.length === 0) return new Map()
  const memberIds = new Set(members.map((member) => member.id))
  const current = new Map<string, Point>()
  for (const member of members) current.set(member.id, { x: member.x, y: member.y })
  /** Éléments du tableau des membres (taille de calcul = celle du membre). */
  const memberItems: ArrangeItem[] = memberItemsOf(members, args.itemsById)

  const layoutOpts: LayoutOptions = {
    gapX: ARRANGE_LAYOUT_GAPS.gapX,
    gapY: ARRANGE_LAYOUT_GAPS.gapY,
    componentGap: ARRANGE_LAYOUT_GAPS.componentGap,
    grid,
    rank,
    viewport: ctx.viewport,
    maxRowWidth: ctx.maxRowWidth,
    evalBudget: ctx.evalBudget,
    // T-0041 : forme radiale seulement hors zone, en Intelligent et Par liens (jamais par
    // naturalExtent, qui fixe la taille des zones).
    radial: ctx.zone === null && (mode === 'smart' || mode === 'links')
  }
  const placeOpts = (extraObstacles: Box[] = []): PlaceOptions => ({
    grid,
    margin: ARRANGE_LAYOUT_GAPS.margin,
    componentGap: ARRANGE_LAYOUT_GAPS.componentGap,
    obstacles: extraObstacles.length > 0 ? [...(ctx.obstacles ?? []), ...extraObstacles] : [...(ctx.obstacles ?? [])],
    anchorAt: ctx.anchorAt,
    maxRowWidth: ctx.maxRowWidth
  })
  const linkedTrees = (): LayoutBlock[] => {
    const edges = internalEdges(args.edges, memberIds)
    if (edges.length === 0) return []
    return engine.layoutLinkedBlocks(members, edges, layoutOpts).filter((block) => block.items.length > 0)
  }
  /** Membres par id (tailles brutes) : tests de cadre et grilles de repli. */
  const memberById = new Map(members.map((member) => [member.id, member]))
  /**
   * Cadre intérieur de la zone : coin `anchorAt`, largeur `maxRowWidth` (sinon celle du
   * viewport), hauteur du viewport. null hors zone : aucun repli.
   */
  const innerFrame = (): Frame | null =>
    ctx.zone && ctx.anchorAt && ctx.viewport
      ? { x: ctx.anchorAt.x, y: ctx.anchorAt.y, w: ctx.maxRowWidth ?? ctx.viewport.width, h: ctx.viewport.height }
      : null
  /**
   * Le moteur garderait-il ces positions (§2.6, étape 1) ? Chaque membre positionné tient dans
   * le rectangle ENTIER de sa zone, en taille q(), comme `inFrame` de `layoutByZones` ; hors
   * zone : toujours vrai.
   */
  const keptByEngine = (pos: ReadonlyMap<string, Point>): boolean => {
    const zone = ctx.zone
    if (!zone) return true
    for (const [id, p] of pos) {
      const m = memberById.get(id)
      if (!m) continue
      const w = quantize(m.width, grid)
      const h = quantize(m.height, grid)
      if (p.x < zone.x || p.y < zone.y || p.x + w > zone.x + zone.width || p.y + h > zone.y + zone.height) return false
    }
    return true
  }
  const idsIn = (blocks: LayoutBlock[]): Set<string> => {
    const ids = new Set<string>()
    for (const block of blocks) for (const item of block.items) ids.add(item.id)
    return ids
  }

  switch (mode) {
    case 'links': {
      const trees = linkedTrees()
      if (trees.length === 0) return new Map()
      const inTrees = idsIn(trees)
      // Membres hors arbres : ils ne bougent pas et sont contournés.
      const fixed: Box[] = members
        .filter((member) => !inTrees.has(member.id))
        .map((member) => ({ x: member.x, y: member.y, width: member.width, height: member.height }))
      const placed = engine.placeBlocks({ blocks: trees }, null, current, placeOpts(fixed))
      // Dans une zone, on rend le 1er essai qui réussit : 1) les arbres, s'ils tiennent dans le
      // cadre intérieur ou si le moteur les garderait ; 2) et 3) la grille « voisinage » à cases
      // larges, puis étroites ; 4) la grille en pré-ordre des arbres ; sinon les arbres (le moteur
      // passe à sa grille par rang). Dans les grilles, les membres hors arbres restent des
      // obstacles, en taille q().
      const frame = innerFrame()
      if (!frame) return placed
      if (insideFrame(placed, memberById, frame) || keptByEngine(placed)) {
        args.report?.({ verdict: 'trees', trial1: placed })
        return placed
      }
      // Q5 (a) : l'essai 1 n'a pas tenu. Une sonde s'arrête là (aucune grille calculée).
      const gridReport = (): void => args.report?.({ verdict: 'grid', trial1: placed })
      if (args.trials === 'trees') {
        gridReport()
        return placed
      }
      const obstacles: Box[] = [
        ...(ctx.obstacles ?? []),
        ...fixed.map((box) => ({
          x: box.x,
          y: box.y,
          width: ceilToGrid(Math.max(1, Math.ceil(box.width)), grid),
          height: ceilToGrid(Math.max(1, Math.ceil(box.height)), grid)
        }))
      ]
      const margin = ARRANGE_LAYOUT_GAPS.margin
      for (const cells of ['wide', 'narrow'] as const) {
        const near = neighbourGrid(trees, args.edges, memberIds, rank, [], memberById, frame, obstacles, grid, margin, cells)
        if (near && insideFrame(near, memberById, frame)) {
          gridReport()
          return near
        }
      }
      const preorder = treeGrid(treeOrder(trees, args.edges, memberIds, rank), memberById, frame, obstacles, grid, margin)
      gridReport()
      return preorder && insideFrame(preorder, memberById, frame) ? preorder : placed
    }
    case 'smart': {
      const trees = linkedTrees()
      const inTrees = idsIn(trees)
      const rest = memberItems.filter((item) => !inTrees.has(item.id))
      const groups = groupBlocks(rest, rank, grid)
      if (trees.length === 0 && groups.length === 0) return new Map()
      // Bande par famille : région ORDONNÉE (un obstacle sur le chemin ne fait pas passer un
      // groupe derrière le suivant ni dans la rangée d'une autre famille).
      if (trees.length === 0) {
        return engine.placeBlocks({ blocks: groups, gap: GROUP_GAP, ordered: true }, null, current, placeOpts())
      }
      const first = engine.placeBlocks(
        { blocks: trees },
        groups.length > 0 ? { blocks: groups, gap: GROUP_GAP, ordered: true } : null,
        current,
        placeOpts()
      )
      // Dans une zone, on rend le 1er essai qui réussit :
      //  1) arbres + bande par famille, s'ils tiennent dans le cadre intérieur ;
      //  2) le même essai si le moteur le garderait (ses blocs par famille restent) ;
      //  3) s'il y a des sans-lien : arbres + bande en UNE grille (même ordre : famille puis ordre
      //     d'ajout), si elle tient ;
      //  4) et 5) la grille « voisinage » à cases larges, puis étroites (sans-lien en dessous) ;
      //  6) la grille en pré-ordre des arbres, suivie des sans-lien ;
      //  sinon le 1er essai (le moteur passe à sa grille par rang).
      const frame = innerFrame()
      if (!frame) return first
      if (insideFrame(first, memberById, frame)) {
        args.report?.({ verdict: 'trees', trial1: first })
        return first
      }
      if (keptByEngine(first)) {
        args.report?.({ verdict: 'trees', trial1: first })
        return first
      }
      const ordered = orderWithResultCards(rest, rank)
      if (rest.length > 0) {
        const band = gridBlock('band:all', ordered, gridColumns(ordered.length), grid)
        const second = engine.placeBlocks({ blocks: trees }, { blocks: [band], gap: GROUP_GAP, ordered: true }, current, placeOpts())
        if (insideFrame(second, memberById, frame)) {
          // Point 8 accepté : arbres + bande en une grille reste un succès (pas de croissance).
          args.report?.({ verdict: 'band', trial1: first })
          return second
        }
      }
      // Q5 (a) : essais 1 à 3 ratés. Une sonde s'arrête là (aucune grille calculée).
      const gridReport = (): void => args.report?.({ verdict: 'grid', trial1: first })
      if (args.trials === 'trees') {
        gridReport()
        return first
      }
      const restIds = ordered.map((item) => item.id)
      const obstacles = ctx.obstacles ?? []
      const margin = ARRANGE_LAYOUT_GAPS.margin
      for (const cells of ['wide', 'narrow'] as const) {
        const near = neighbourGrid(trees, args.edges, memberIds, rank, restIds, memberById, frame, obstacles, grid, margin, cells)
        if (near && insideFrame(near, memberById, frame)) {
          gridReport()
          return near
        }
      }
      const sequence = [...treeOrder(trees, args.edges, memberIds, rank), ...restIds]
      const preorder = treeGrid(sequence, memberById, frame, obstacles, grid, margin)
      gridReport()
      return preorder && insideFrame(preorder, memberById, frame) ? preorder : first
    }
    case 'type': {
      const blocks = groupBlocks(memberItems, rank, grid)
      if (blocks.length === 0) return new Map()
      return engine.placeBlocks({ blocks, gap: GROUP_GAP, ordered: true }, null, current, placeOpts())
    }
    case 'added':
    case 'event': {
      // T-0019 : « Par date de l'événement » partage tout le placement de « Par date de mise sur
      // le tableau » (sous-colonnes, écart 132, 12 colonnes par rangée, ordre imposé) ; seul le
      // champ de date change (`eventStart`, colonne « Sans date » en dernier).
      const field: DateField = mode === 'event' ? 'event' : 'added'
      const plan = args.bucketPlan ?? planBuckets(memberItems, 'auto', field)
      let blocks = dateBlocks(memberItems, plan, grid, field)
      if (blocks.length === 0) return new Map()
      // Hors zone seulement : bande trop allongée (> 3:1) → sous-colonnes plus hautes pour tendre
      // vers 16:10 (shape.ts). Les colonnes restent sur une rangée ; l'ordre dans chaque colonne
      // est celui du §2.8. Dans une zone, R reste celui du plan, calculé sur toute la portée.
      if (ctx.zone === null) {
        const rowsMax = chooseDateRows(
          blocks.map((block) => block.items),
          plan.rowsMax,
          DATE_MAX_COLUMNS_PER_ROW,
          grid,
          { column: DATE_GAP, sub: ARRANGE_GAP_X, row: ARRANGE_ROW_GAP }
        )
        if (rowsMax !== null) blocks = dateBlocks(memberItems, { ...plan, rowsMax }, grid, field)
      }
      return engine.placeBlocks(
        // Colonnes dans l'ordre chronologique, même avec une zone sur le chemin (§1.6).
        { blocks, gap: DATE_GAP, maxRowWidth: Infinity, maxPerRow: DATE_MAX_COLUMNS_PER_ROW, ordered: true },
        null,
        current,
        placeOpts()
      )
    }
    case 'grid': {
      const ordered = orderWithResultCards(memberItems, rank)
      const block = gridBlock('grid:all', ordered, gridColumns(ordered.length), grid)
      if (block.items.length === 0) return new Map()
      return engine.placeBlocks({ blocks: [block] }, null, current, placeOpts())
    }
    default:
      return new Map()
  }
}

/**
 * Q5 : étendue (tailles q()) des arbres comme hors zone, posés sans obstacle depuis (0, 0) ;
 * null sans arbre. `viewport` et `maxRowWidth` absents (REF_VIEWPORT, ∞). En smart, la bande
 * par famille des sans-lien est placée DESSOUS (largeur d'étagère = largeur des arbres).
 * Le budget d'estimation est celui de `ctx.evalBudget` : l'appelant passe une COPIE.
 */
export function naturalExtent(args: PartitionArgs): { width: number; height: number } | null {
  const { ctx, rank, grid, engine } = args
  const members = ctx.members
  if (!members || members.length === 0) return null
  const memberIds = new Set(members.map((member) => member.id))
  const edges = internalEdges(args.edges, memberIds)
  if (edges.length === 0) return null
  const trees = engine
    .layoutLinkedBlocks(members, edges, {
      gapX: ARRANGE_LAYOUT_GAPS.gapX,
      gapY: ARRANGE_LAYOUT_GAPS.gapY,
      componentGap: ARRANGE_LAYOUT_GAPS.componentGap,
      grid,
      rank,
      evalBudget: ctx.evalBudget
    })
    .filter((block) => block.items.length > 0)
  if (trees.length === 0) return null
  const sizeById = new Map(members.map((member) => [member.id, member]))
  /** Étendue depuis l'origine : max(x + q(largeur)), max(y + q(hauteur)). */
  const extent = (positions: ReadonlyMap<string, Point>): { width: number; height: number } => {
    let width = 0
    let height = 0
    for (const [id, p] of positions) {
      const member = sizeById.get(id)
      if (!member) continue
      width = Math.max(width, p.x + quantize(member.width, grid))
      height = Math.max(height, p.y + quantize(member.height, grid))
    }
    return { width, height }
  }
  const opts: PlaceOptions = {
    grid,
    margin: ARRANGE_LAYOUT_GAPS.margin,
    componentGap: ARRANGE_LAYOUT_GAPS.componentGap,
    obstacles: [],
    anchorAt: { x: 0, y: 0 }
  }
  const alone = extent(engine.placeBlocks({ blocks: trees }, null, new Map(), opts))
  if (args.mode !== 'smart') return alone
  const inTrees = new Set<string>()
  for (const block of trees) for (const item of block.items) inTrees.add(item.id)
  const groups = groupBlocks(memberItemsOf(members, args.itemsById).filter((item) => !inTrees.has(item.id)), rank, grid)
  if (groups.length === 0) return alone
  return extent(
    engine.placeBlocks({ blocks: trees }, { blocks: groups, gap: GROUP_GAP, ordered: true }, new Map(), {
      ...opts,
      maxRowWidth: alone.width
    })
  )
}
