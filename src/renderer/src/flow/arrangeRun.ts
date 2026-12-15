/**
 * v2.0 — rangement automatique « Ranger ▾ » : la partie PURE du branchement de
 * l'interface (testable sans React, sans moteur, sans tableau Yjs).
 *
 *  - `buildArrangeInput` traduit l'état du tableau (nœuds, liens, filtres, sélection,
 *    tailles mesurées, MIME des fichiers) en `ArrangeInput` pour `arrangeBoard` ;
 *  - `planArrange` traduit le résultat (`ArrangeResult`) en messages, question de
 *    confirmation, ou UNE écriture (positions + liens dont le tracé est remis à zéro
 *    + taille des zones agrandies, Q5 (a)) ;
 *  - `countArrangeCandidates` décide si « Ranger la sélection ▸ » s'affiche au clic droit
 *    (même définition des candidats que `lib/arrange/scope.ts` : nœud existant, hors zone,
 *    non masqué) ;
 *  - `withSearchSeed` (T-0041) ajoute à la portée, juste après une recherche, la fiche de
 *    départ qui n'est pas sélectionnée ; `keepSearchFocus` oublie la recherche dès que la
 *    sélection change ;
 *  - `shortcutBlockedByFocus` décide si l'élément focalisé garde une touche pour lui ou la
 *    laisse aux raccourcis du tableau (le « Ctrl + Z pour annuler » du toast doit marcher
 *    alors que le focus est resté sur « Ranger »).
 *
 * T-0019 (lot C) : date d'événement des éléments (mode `event`), messages des modes `event` et
 * `declutter`, et la partie pure de l'APERÇU avant d'appliquer : rectangles fantômes
 * (`previewGhosts`), cadre à montrer (`previewBounds`), raisons d'annuler un aperçu devenu
 * faux (`previewStaleReason`), décision et écouteur clavier (`previewKeyAction`,
 * `makePreviewKeyHandler`) et surveillance des nœuds et des liens du document (`watchBoardEdits`).
 */
import type * as Y from 'yjs'
import type {
  ArrangeEdge,
  ArrangeInput,
  ArrangeItem,
  ArrangePrefs,
  ArrangeResult,
  BucketUnit,
  ZoneSize
} from '@/lib/arrange/types'
import type { ArrangeModeId } from '@shared/arrangeModes'
import type { BoardEdgeData, BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { isFileHash, parseDataUrl } from '@/sync/files'
import { getEdgesMap, getNodesMap } from '@/sync/model'
import { innermostZoneOf } from '@/lib/arrange/zoneGrow'
import { eventTimingOf } from '@/lib/timeline'
import { t, type MessageKey } from '@/i18n'

export type Arranger = (input: ArrangeInput) => ArrangeResult

/** Champs et panneaux d'édition : aucun raccourci du tableau (Suppr sur un <select> du panneau…). */
export const SHORTCUT_FIELD_SELECTOR =
  'input, textarea, select, [contenteditable="true"], .bd-side, .et-bar, .cm-modal-overlay'
/**
 * Barres dont un bouton resté focalisé laisse passer les combinaisons avec modificateur.
 * T-0019 : la barre de l'aperçu du rangement en fait partie (« Appliquer » y prend le focus à
 * l'ouverture : sans elle, Ctrl + Maj + L ne relancerait rien pendant un aperçu).
 */
export const SHORTCUT_BAR_SELECTOR = '.bd-toolbar, .bd-topbar, .bd-arrange-preview'

/**
 * La touche reste-t-elle à l'élément focalisé (true : le tableau ne fait rien) ?
 * - champ, panneau d'édition, modale : toujours ;
 * - bouton : ses touches à lui (Entrée, Espace, Suppr, lettres…) ; mais un bouton de la
 *   barre d'outils, de la barre du haut ou de la barre de l'aperçu resté focalisé (Ranger ▾,
 *   focus rendu après la confirmation, Zoom, Annuler, « Appliquer »…) laisse passer les
 *   combinaisons AVEC Ctrl, Cmd ou Alt (Ctrl + Z, Ctrl + Maj + L…) ;
 * - sinon (canvas, <body>) : rien n'est gardé.
 */
export function shortcutBlockedByFocus(
  target: { closest?: (selector: string) => unknown } | null | undefined,
  keys: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }
): boolean {
  if (!target || typeof target.closest !== 'function') return false
  if (target.closest(SHORTCUT_FIELD_SELECTOR)) return true
  if (!target.closest('button')) return false
  const withModifier = !!(keys.ctrlKey || keys.metaKey || keys.altKey)
  return !(withModifier && target.closest(SHORTCUT_BAR_SELECTOR))
}

export interface ToastSpec {
  key: MessageKey
  params?: Record<string, string | number>
  level: 'info' | 'success'
}

export interface ArrangeOutcome {
  toasts: ToastSpec[]
  confirm: { unlinkedIds: string[]; offerLinkedOnly: boolean } | null
  apply: {
    moves: Array<{ id: string; x: number; y: number }>
    resetEdgeIds: string[]
    fitIds: string[]
    /** Q5 (a) : présent seulement si non vide. */
    zoneSizes?: ZoneSize[]
  } | null
}

/** Candidat au rangement : nœud existant, hors zone, non masqué (même définition que resolveScope). */
export function countArrangeCandidates(
  selectedIds: ReadonlySet<string>,
  nodes: ReadonlyArray<Pick<BoardNodeData, 'id' | 'kind'>>,
  hiddenIds: ReadonlySet<string>
): number {
  if (selectedIds.size === 0) return 0
  const kindById = new Map<string, BoardNodeData['kind']>()
  for (const node of nodes) if (!kindById.has(node.id)) kindById.set(node.id, node.kind)
  let count = 0
  for (const id of selectedIds) {
    const kind = kindById.get(id)
    if (kind === undefined || kind === 'group' || hiddenIds.has(id)) continue
    count += 1
  }
  return count
}

/** T-0041 : sélection posée par une recherche de modules (ses fiches créées) et sa fiche de départ. */
export interface SearchFocus {
  seedId: string
  ids: ReadonlySet<string>
}

/**
 * T-0041 — à chaque changement de sélection : la sélection est-elle ENCORE celle de la
 * recherche ? Sinon on l'oublie pour de bon : re-sélectionner à la main les mêmes résultats,
 * sans la fiche de départ, range exactement ce qui est sélectionné. Une recherche ne
 * sélectionne aucun lien : en sélectionner un (`selectedEdges`) la fait oublier aussi.
 */
export function keepSearchFocus(
  focus: SearchFocus | null,
  selectedIds: ReadonlySet<string>,
  selectedEdges = 0
): SearchFocus | null {
  return focus && selectedEdges === 0 && sameIds(focus.ids, selectedIds) ? focus : null
}

/**
 * T-0041 — ce que « Ranger » (barre, raccourci, menu de l'application) doit ranger juste après
 * une recherche : ses résultats ET la fiche de départ, qui n'est pas sélectionnée. Laissée sur
 * place, elle resterait loin de ses résultats et ses liens traverseraient les fiches.
 *
 * Rend une NOUVELLE portée ; la sélection du tableau ne change pas, donc Suppr, glisser et le
 * clic droit n'agissent jamais sur la fiche de départ. Rend `selectedIds` tel quel (règles
 * habituelles) dès qu'une condition manque :
 *  - la sélection est exactement celle de la recherche, avec au moins 2 fiches rangeables
 *    (sinon « Ranger » vise déjà tout le tableau, fiche de départ comprise) ;
 *  - la fiche de départ existe, n'est pas masquée par un filtre et n'est dans aucune zone
 *    (centre de sa taille stockée, comme le moteur et `nodesOnZone`) ;
 *  - au moins un lien visible la relie à un résultat, et AUCUN lien, même masqué, ne la relie
 *    à autre chose : sinon la déplacer étirerait des liens que l'on ne range pas.
 */
export function withSearchSeed(
  selectedIds: ReadonlySet<string>,
  focus: SearchFocus | null,
  board: {
    nodes: ReadonlyArray<Pick<BoardNodeData, 'id' | 'kind' | 'x' | 'y' | 'width' | 'height'>>
    edges: ReadonlyArray<Pick<BoardEdgeData, 'id' | 'source' | 'target'>>
    hiddenIds: ReadonlySet<string>
    hiddenEdgeIds: ReadonlySet<string>
  }
): ReadonlySet<string> {
  if (!keepSearchFocus(focus, selectedIds) || !focus) return selectedIds
  const { seedId, ids } = focus
  const { nodes, edges, hiddenIds, hiddenEdgeIds } = board
  if (ids.has(seedId) || countArrangeCandidates(ids, nodes, hiddenIds) < 2) return selectedIds
  const seed = nodes.find((node) => node.id === seedId)
  if (!seed || seed.kind === 'group' || hiddenIds.has(seedId)) return selectedIds
  const zones = nodes.filter((node) => node.kind === 'group')
  const centre = { x: seed.x + seed.width / 2, y: seed.y + seed.height / 2 }
  if (innermostZoneOf(centre, zones) !== '') return selectedIds
  let linked = false
  for (const edge of edges) {
    if (edge.source === edge.target || (edge.source !== seedId && edge.target !== seedId)) continue
    const other = edge.source === seedId ? edge.target : edge.source
    if (!ids.has(other)) return selectedIds
    if (!hiddenEdgeIds.has(edge.id) && !hiddenIds.has(other)) linked = true
  }
  return linked ? new Set([...selectedIds, seedId]) : selectedIds
}

/** Contenu par hash → metaMime(hash) ; data-URL → parseDataUrl(content)?.mime ?? '' ; sinon ''. */
export function fileMimeOf(content: string, metaMime: (hash: string) => string): string {
  if (typeof content !== 'string' || content === '') return ''
  if (isFileHash(content)) {
    const mime = metaMime(content)
    return typeof mime === 'string' ? mime : ''
  }
  if (content.startsWith('data:')) return parseDataUrl(content)?.mime ?? ''
  return ''
}

export function buildArrangeInput(args: {
  mode: ArrangeModeId
  nodes: BoardNodeData[]
  edges: BoardEdgeData[]
  hiddenIds: ReadonlySet<string>
  hiddenEdgeIds: ReadonlySet<string>
  selectedIds: ReadonlySet<string>
  prefs: ArrangePrefs
  unlinkedChoice: 'ask' | 'all' | 'linked'
  confirmedUnlinkedIds: ReadonlySet<string>
  sizeOf: (node: BoardNodeData) => { width: number; height: number }
  /** Hash → MIME ('' si inconnu) ; appelé seulement pour kind 'file' dont le contenu est un hash. */
  mimeOf: (hash: string) => string
}): ArrangeInput {
  const items: ArrangeItem[] = args.nodes.map((node) => {
    // Zones : taille STOCKÉE (appartenance, comme nodesOnZone) ; autres : mesure ou estimation.
    const size = node.kind === 'group' ? { width: node.width, height: node.height } : args.sizeOf(node)
    const item: ArrangeItem = {
      id: node.id,
      kind: node.kind,
      x: node.x,
      y: node.y,
      width: size.width,
      height: size.height,
      storedWidth: node.width,
      storedHeight: node.height,
      title: typeof node.title === 'string' ? node.title : '',
      createdAt: node.createdAt
    }
    if (node.kind === 'entity' && node.entityType) item.entityType = node.entityType
    if (node.kind === 'file') item.mime = fileMimeOf(node.content, args.mimeOf)
    const seedId = node.results?.seedId
    if (typeof seedId === 'string' && seedId !== '') item.resultsSeedId = seedId
    if (args.hiddenIds.has(node.id)) item.hidden = true
    // T-0019, mode `event` : datation d'événement (durée, fenêtre ou date exacte, comme la
    // frise). Absente si le nœud n'est pas daté ; une valeur non finie n'est pas transmise
    // (le moteur revalide de toute façon : |v| ≤ 8,64e15, Date valide).
    const timing = eventTimingOf(node)
    if (timing) {
      if (Number.isFinite(timing.start)) item.eventStart = timing.start
      if (Number.isFinite(timing.end)) item.eventEnd = timing.end
    }
    return item
  })
  const edges: ArrangeEdge[] = args.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target }))
  return {
    mode: args.mode,
    items,
    edges,
    hiddenEdgeIds: args.hiddenEdgeIds,
    selectedIds: args.selectedIds,
    prefs: args.prefs,
    unlinkedChoice: args.unlinkedChoice,
    confirmedUnlinkedIds: args.confirmedUnlinkedIds
  }
}

const NOTHING_KEYS: Record<'tooFew' | 'filtered' | 'noLinked' | 'noEventDates', MessageKey> = {
  tooFew: 'arrange.nothingAny',
  filtered: 'arrange.nothingFiltered',
  noLinked: 'arrange.nothing',
  noEventDates: 'arrange.nothingEventDates'
}

const UNIT_KEYS: Record<BucketUnit, MessageKey> = {
  day: 'arrange.unit.day',
  week: 'arrange.unit.week',
  month: 'arrange.unit.month',
  year: 'arrange.unit.year'
}

/**
 * resetEdgeIds = TOUS les liens (masqués compris) dont un bout bouge ; undoLabel = raccourci formaté ou null.
 *
 * T-0019 (relecture U4) : avec une sélection (au moins 2 éléments sélectionnés, hors zones et
 * masqués : `lib/arrange/scope.ts`), seuls les éléments sélectionnés sont examinés. « Aucune date
 * d'événement » et « rien ne se chevauche » parlent alors de la sélection, pas du tableau.
 */
export function planArrange(
  result: ArrangeResult,
  edges: Array<Pick<BoardEdgeData, 'id' | 'source' | 'target'>>,
  undoLabel: string | null
): ArrangeOutcome {
  if (result.kind === 'nothing') {
    const key: MessageKey =
      result.reason === 'noEventDates' && result.selection === true
        ? 'arrange.nothingEventDatesSelection'
        : (NOTHING_KEYS[result.reason] ?? 'arrange.nothingAny')
    return { toasts: [{ key, level: 'info' }], confirm: null, apply: null }
  }
  if (result.kind === 'confirm') {
    return {
      toasts: [],
      confirm: { unlinkedIds: [...result.unlinkedIds], offerLinkedOnly: result.offerLinkedOnly },
      apply: null
    }
  }
  const toasts: ToastSpec[] = []
  if (result.kept > 0) toasts.push({ key: 'arrange.keptInZone', params: { count: result.kept }, level: 'info' })
  // Q5 (a) : zones agrandies par le rangement, écrites avec les positions (un seul Ctrl+Z).
  const zoneSizes = result.zoneSizes ?? []
  if (result.moves.length === 0 && zoneSizes.length === 0) {
    // Rien ne bouge : déjà rangé — sauf si des éléments ont été retenus par leur zone
    // (le message de zone suffit alors). Désencombrer : « rien ne se chevauche » ; avec une
    // sélection, « aucun élément sélectionné ne chevauche un autre » (un sélectionné posé sur un
    // élément non sélectionné ou masqué bouge : sans déplacement ni retenu, la phrase est vraie).
    // T-0037 : les autres modes disent « la sélection est déjà rangée » avec une sélection (seule
    // la sélection a été examinée), « le tableau est déjà rangé » sinon.
    if (result.kept === 0) {
      const tidy: MessageKey = result.declutter
        ? result.selection === true
          ? 'arrange.declutterTidySelection'
          : 'arrange.declutterTidy'
        : result.selection === true
          ? 'arrange.tidySelection'
          : 'arrange.tidy'
      toasts.push({ key: tidy, level: 'info' })
    }
    return { toasts, confirm: null, apply: null }
  }
  const moved = new Set(result.moves.map((move) => move.id))
  // Les points de passage sont en coordonnées ABSOLUES : tout lien dont une extrémité
  // bouge retrouve un tracé automatique (masqué par un filtre ou non).
  const resetEdgeIds = edges.filter((edge) => moved.has(edge.source) || moved.has(edge.target)).map((edge) => edge.id)
  // Aucun déplacement mais des zones agrandies : le message compte les zones.
  const count = result.moves.length > 0 ? result.moves.length : zoneSizes.length
  if (result.declutter) {
    // T-0019 : « N élément(s) écarté(s) » (seuls les éléments qui se chevauchaient bougent).
    toasts.push(
      undoLabel
        ? { key: 'arrange.declutterDone', params: { count, undo: undoLabel }, level: 'success' }
        : { key: 'arrange.declutterDoneNoShortcut', params: { count }, level: 'success' }
    )
  } else if (result.event) {
    // T-0019 : même message que « Par date de mise sur le tableau » (il ne nomme pas la
    // date) ; la note signale la dernière colonne, celle des éléments sans date.
    const params: Record<string, string | number> = {
      count,
      columns: result.event.columns,
      unit: t(UNIT_KEYS[result.event.unit]),
      note: result.event.undated > 0 ? t('arrange.undatedNote', { undated: result.event.undated }) : ''
    }
    if (undoLabel) params.undo = undoLabel
    toasts.push({
      key: undoLabel ? 'arrange.doneByAdded' : 'arrange.doneByAddedNoShortcut',
      params,
      level: 'success'
    })
  } else if (result.added) {
    const params: Record<string, string | number> = {
      count,
      columns: result.added.columns,
      unit: t(UNIT_KEYS[result.added.unit]),
      note: result.added.unknown ? t('arrange.unknownNote') : ''
    }
    if (undoLabel) params.undo = undoLabel
    toasts.push({
      key: undoLabel ? 'arrange.doneByAdded' : 'arrange.doneByAddedNoShortcut',
      params,
      level: 'success'
    })
  } else {
    toasts.push(
      undoLabel
        ? { key: 'arrange.done', params: { count, undo: undoLabel }, level: 'success' }
        : { key: 'arrange.doneNoShortcut', params: { count }, level: 'success' }
    )
  }
  return {
    toasts,
    confirm: null,
    apply: {
      moves: result.moves.map((move) => ({ id: move.id, x: move.x, y: move.y })),
      resetEdgeIds,
      // Le recadrage ne vise que les fiches, jamais la zone agrandie : la cadrer entière
      // rapetisserait l'écran à cause de sa partie vide.
      fitIds: [...result.scopeIds],
      ...(zoneSizes.length > 0
        ? { zoneSizes: zoneSizes.map((size) => ({ id: size.id, width: size.width, height: size.height })) }
        : {})
    }
  }
}

// ————————————————————————————————————————————————————————————————————————————————
// T-0019 — aperçu avant d'appliquer (option par poste du menu ▾).
// ————————————————————————————————————————————————————————————————————————————————

/** Rectangle en coordonnées du tableau (comme le `Rect` de React Flow). */
export interface PreviewRect {
  x: number
  y: number
  width: number
  height: number
}

/** Rectangle fantôme : position CIBLE d'un élément déplacé, ou nouvelle taille d'une zone. */
export interface GhostRect extends PreviewRect {
  id: string
}

export interface PreviewGhosts {
  /** Éléments déplacés, à leur position cible, à leur taille de calcul (triés comme `moves`). */
  items: GhostRect[]
  /** Zones agrandies, coin haut-gauche inchangé, à leur nouvelle taille stockée. */
  zones: GhostRect[]
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
/** Taille de dessin : une taille absurde (≤ 0, NaN) devient 1, comme dans le moteur. */
const drawSize = (value: number): number => (finite(value) && value > 0 ? value : 1)

/** Premier élément par id (règle du moteur pour les doublons). */
function firstById(items: ReadonlyArray<ArrangeItem>): Map<string, ArrangeItem> {
  const byId = new Map<string, ArrangeItem>()
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item)
  return byId
}

/**
 * Rectangles fantômes d'un résultat : exactement ce que `arrangeNodes` écrirait (mêmes
 * filtres : position non finie ignorée ; taille de zone non finie ou ≤ 0 ignorée ; seule une
 * zone existante est agrandie). Tailles des éléments = tailles de CALCUL de l'entrée (mesure
 * React Flow ou estimation : celles que le moteur a supposées).
 */
export function previewGhosts(input: Pick<ArrangeInput, 'items'>, result: ArrangeResult): PreviewGhosts {
  if (result.kind !== 'arranged') return { items: [], zones: [] }
  const byId = firstById(input.items)
  const items: GhostRect[] = []
  for (const move of result.moves) {
    const item = byId.get(move.id)
    if (!item || !finite(move.x) || !finite(move.y)) continue
    items.push({ id: move.id, x: move.x, y: move.y, width: drawSize(item.width), height: drawSize(item.height) })
  }
  const zones: GhostRect[] = []
  for (const size of result.zoneSizes ?? []) {
    const zone = byId.get(size.id)
    if (!zone || zone.kind !== 'group' || !finite(zone.x) || !finite(zone.y)) continue
    if (!finite(size.width) || !finite(size.height) || size.width <= 0 || size.height <= 0) continue
    zones.push({ id: size.id, x: zone.x, y: zone.y, width: size.width, height: size.height })
  }
  return { items, zones }
}

/**
 * Cadre de l'aperçu : union des rectangles APRÈS écriture des éléments de `scopeIds` (position
 * cible s'ils bougent, position actuelle sinon), sans les zones — comme le recadrage qui suit
 * l'écriture (`fitIds` = `scopeIds`). null si rien à cadrer.
 */
export function previewBounds(input: Pick<ArrangeInput, 'items'>, result: ArrangeResult): PreviewRect | null {
  if (result.kind !== 'arranged') return null
  const byId = firstById(input.items)
  const targets = new Map<string, { x: number; y: number }>()
  for (const move of result.moves) {
    if (finite(move.x) && finite(move.y) && !targets.has(move.id)) targets.set(move.id, move)
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const id of result.scopeIds) {
    const item = byId.get(id)
    if (!item || item.kind === 'group') continue
    const at = targets.get(id) ?? item
    if (!finite(at.x) || !finite(at.y)) continue
    minX = Math.min(minX, at.x)
    minY = Math.min(minY, at.y)
    maxX = Math.max(maxX, at.x + drawSize(item.width))
    maxY = Math.max(maxY, at.y + drawSize(item.height))
  }
  if (minX === Infinity) return null
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** État du tableau qui rend un aperçu juste (pris à l'ouverture, comparé ensuite). */
export interface PreviewContext {
  handle: BoardHandle
  canEdit: boolean
  /** Tracé de lien en cours ou vue Chronologie. */
  blocked: boolean
  hiddenIds: ReadonlySet<string>
  hiddenEdgeIds: ReadonlySet<string>
}

export type PreviewStaleReason = 'handle' | 'canEdit' | 'blocked' | 'filters'

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * Pourquoi l'aperçu ne vaut plus (null : il vaut encore). Les filtres sont comparés par
 * CONTENU : BoardView recrée ses ensembles masqués à chaque changement du tableau, sans que
 * le filtre lui-même change. Le document (positions, ajouts, suppressions) est surveillé à
 * part, par `watchBoardEdits`.
 */
export function previewStaleReason(snapshot: PreviewContext, current: PreviewContext): PreviewStaleReason | null {
  if (current.handle !== snapshot.handle) return 'handle'
  if (!current.canEdit) return 'canEdit'
  if (current.blocked) return 'blocked'
  if (!sameIds(snapshot.hiddenIds, current.hiddenIds) || !sameIds(snapshot.hiddenEdgeIds, current.hiddenEdgeIds)) {
    return 'filters'
  }
  return null
}

/** Modale, visionneuse ou menu ouvert : l'aperçu leur laisse le clavier. */
export const PREVIEW_BLOCKING_UI_SELECTOR = '.cm-modal-overlay, [role="menu"], .fl-add-menu'
/** Champs de saisie : Entrée et Échap leur appartiennent. */
export const PREVIEW_FIELD_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
/** Éléments qui agissent eux-mêmes sur Entrée (clic natif). */
export const PREVIEW_OWN_ENTER_SELECTOR = 'button, [role="button"], a[href]'

/**
 * Touche pendant un aperçu (écouteur `keydown` en capture sur window) :
 *  - rien pendant une composition (IME), avec Ctrl, Cmd ou Alt, si une modale ou un menu est
 *    ouvert (`blockingUiOpen`, ou cible dedans), ou si la cible est un champ ;
 *  - Échap → 'cancel' ;
 *  - Entrée → 'apply', sauf sur un bouton ou un lien : il agit lui-même (« Appliquer » a le
 *    focus à l'ouverture ; « Annuler » focalisé n'applique pas).
 */
export function previewKeyAction(
  target: { closest?: (selector: string) => unknown } | null | undefined,
  key: string,
  ctx: { isComposing?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; blockingUiOpen?: boolean }
): 'apply' | 'cancel' | null {
  if (key !== 'Escape' && key !== 'Enter') return null
  if (ctx.isComposing || ctx.blockingUiOpen) return null
  if (ctx.ctrlKey || ctx.metaKey || ctx.altKey) return null
  const element = target && typeof target.closest === 'function' ? target : null
  if (element?.closest?.(PREVIEW_BLOCKING_UI_SELECTOR)) return null
  if (element?.closest?.(PREVIEW_FIELD_SELECTOR)) return null
  if (key === 'Escape') return 'cancel'
  if (element?.closest?.(PREVIEW_OWN_ENTER_SELECTOR)) return null
  return 'apply'
}

/** Ce que l'écouteur clavier de l'aperçu lit d'un `KeyboardEvent`. */
export interface PreviewKeyEvent {
  key: string
  /** Cible de l'événement (`EventTarget`) ; lue par `closest` seulement si elle l'a. */
  target: unknown
  isComposing?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  preventDefault: () => void
  stopPropagation: () => void
}

/**
 * Écouteur `keydown` de l'aperçu (à poser en CAPTURE sur window, et seulement pendant un
 * aperçu) : décision par `previewKeyAction` ; action prise → `preventDefault()` et
 * `stopPropagation()` (ni le tableau ni le nœud focalisé ne la voient), puis Appliquer ou
 * Annuler. `blockingUiOpen` (modale, visionneuse ou menu ouvert) n'est interrogé que pour
 * Entrée et Échap.
 */
export function makePreviewKeyHandler(actions: {
  apply: () => void
  cancel: () => void
  blockingUiOpen: () => boolean
}): (event: PreviewKeyEvent) => void {
  return (event) => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return
    const target = event.target as { closest?: (selector: string) => unknown } | null | undefined
    const action = previewKeyAction(target, event.key, {
      isComposing: event.isComposing,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      blockingUiOpen: actions.blockingUiOpen()
    })
    if (!action) return
    event.preventDefault()
    event.stopPropagation()
    if (action === 'apply') actions.apply()
    else actions.cancel()
  }
}

/**
 * T-0037 — « Annuler » (Ctrl+Z, bouton du haut) pendant un aperçu de rangement. Les fantômes ne
 * sont PAS une modification du tableau : l'annulation ferme l'aperçu (comme « Annuler » de la
 * barre, vue d'origine rendue) au lieu de défaire la dernière vraie modification, ce qui fermerait
 * de toute façon l'aperçu par « le tableau a changé ». Hors aperçu : l'annulation habituelle.
 * Rien d'autre n'est touché (Rétablir garde son comportement). Rend ce qui a été fait.
 */
export function undoOrClosePreview(
  previewOpen: boolean,
  actions: { undo: () => void; cancelPreview: () => void }
): 'closed-preview' | 'undone' {
  if (previewOpen) {
    actions.cancelPreview()
    return 'closed-preview'
  }
  actions.undo()
  return 'undone'
}

/** T-0037 — le bouton « Annuler » du haut est actif aussi quand un aperçu est ouvert (il le ferme). */
export function canUndoOrClosePreview(canUndo: boolean, previewOpen: boolean): boolean {
  return canUndo || previewOpen
}

/**
 * Surveille les nœuds et les liens du document (local ou distant), comme `useBoardData`
 * (sync/hooks.ts) : `observeDeep` sur ces deux maps seulement — PAS `doc.on('update')`, qui
 * réagit aussi aux morceaux de fichiers reçus des pairs et à la méta. Rend le désabonnement
 * (appel répété sans effet).
 */
export function watchBoardEdits(doc: Y.Doc, onChange: () => void): () => void {
  const nodes = getNodesMap(doc)
  const edges = getEdgesMap(doc)
  const listener = (): void => onChange()
  nodes.observeDeep(listener)
  edges.observeDeep(listener)
  let active = true
  return () => {
    if (!active) return
    active = false
    nodes.unobserveDeep(listener)
    edges.unobserveDeep(listener)
  }
}
