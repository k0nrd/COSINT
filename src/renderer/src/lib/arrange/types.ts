import type { NodeKind } from '@/types'
import type {
  Box, LayoutBlock, LayoutEdge, LayoutOptions, LayoutRect, LayoutZone, PlaceOptions, PlaceRegion,
  Point, ZonedLayoutRect, ZonePartitionContext, ZoneRunOptions
} from '@/lib/autoLayout'

/**
 * Les sept modes (T-0019 : `event` = « Par date de l'événement », `declutter` = « Désencombrer »).
 * Doit rester identique à `ArrangeModeId` (`src/shared/arrangeModes.ts`) : test de type dans
 * tests/arrangeRun.test.ts.
 */
export type ArrangeMode = 'smart' | 'links' | 'type' | 'added' | 'event' | 'grid' | 'declutter'
/** Tranche CHOISIE (préférence par poste) : jamais 'year'. */
export type TimeBucket = 'auto' | 'day' | 'week' | 'month'
/** Tranche RÉELLE d'un plan. 'year' : seulement choisie par « Auto » en mode `event` (T-0019). */
export type BucketUnit = 'day' | 'week' | 'month' | 'year'

/**
 * Préférences par poste qui entrent dans le moteur (store/arrangePrefs.ts). L'option « Aperçu
 * avant d'appliquer » (T-0019) vit dans le même store mais n'entre PAS dans le moteur.
 */
export interface ArrangePrefs {
  /** Tranche des deux modes par date (« Par date de mise sur le tableau » et « Par date de l'événement »). */
  bucket: TimeBucket
}

export interface ArrangeItem {
  id: string
  kind: NodeKind
  x: number
  y: number
  /** Taille de calcul : mesure React Flow, sinon estimation. */
  width: number
  height: number
  /** Taille stockée (appartenance aux zones). */
  storedWidth: number
  storedHeight: number
  title: string
  createdAt: number
  entityType?: string
  /** Nœud `file` : MIME du fichier ('' si inconnu ou pas encore reçu). */
  mime?: string
  /** Fiche de résultats : `results.seedId`. */
  resultsSeedId?: string
  /** Masqué par un filtre (obstacle, jamais rangé). */
  hidden?: boolean
  /**
   * T-0019, mode `event` : début de la datation d'événement (`eventTimingOf(node).start`, ms
   * epoch), absent si l'élément n'est pas daté. Peut valoir 0 ou être négatif (avant 1970) : le
   * moteur le revalide (fini, |v| ≤ 8,64e15).
   */
  eventStart?: number
  /** T-0019 : fin de la datation (`eventTimingOf(node).end`) ; sert seulement à départager. */
  eventEnd?: number
}

export interface ArrangeEdge { id: string; source: string; target: string }

export interface ArrangeInput {
  mode: ArrangeMode
  /** TOUS les nœuds du tableau, zones comprises. */
  items: ArrangeItem[]
  /** TOUS les liens ; ceux de hiddenEdgeIds sont ignorés. */
  edges: ArrangeEdge[]
  hiddenEdgeIds: ReadonlySet<string>
  selectedIds: ReadonlySet<string>
  prefs: ArrangePrefs
  /** 'ask' (défaut) : demander si nécessaire ; réponse de la confirmation : 'all' | 'linked'. */
  unlinkedChoice?: 'ask' | 'all' | 'linked'
  /** Éléments sans lien déjà acceptés (« Ranger tout ») depuis l'ouverture du tableau dans cette fenêtre. */
  confirmedUnlinkedIds?: ReadonlySet<string>
  grid?: number   // défaut 22
}

/** Q5 (a) : nouvelle taille STOCKÉE d'une zone agrandie (coin haut-gauche inchangé). */
export interface ZoneSize { id: string; width: number; height: number }

export type ArrangeResult =
  /**
   * 'noEventDates' (T-0019) : mode `event`, aucun élément rangé n'a de date d'événement.
   * `selection` (T-0019, relecture U4) : présent (true) SEULEMENT avec 'noEventDates' quand la
   * portée est la sélection (au moins 2 éléments sélectionnés, hors zones et masqués) : seuls
   * ceux-là ont été examinés, le message le dit.
   */
  | { kind: 'nothing'; reason: 'tooFew' | 'filtered' | 'noLinked' | 'noEventDates'; selection?: true }
  | {
      kind: 'confirm'
      /** Éléments sans lien qui bougeraient, triés par id (leur nombre est affiché). */
      unlinkedIds: string[]
      /** true : Annuler · Éléments reliés seulement · Ranger tout ; false : Annuler · Ranger. */
      offerLinkedOnly: boolean
    }
  | {
      kind: 'arranged'
      /** Seulement les positions qui changent, triées par id. */
      moves: Array<{ id: string; x: number; y: number }>
      kept: number
      /**
       * Éléments rangés (recadrage), ordre de rang. Mode `declutter` (T-0019) : seulement les
       * éléments déplacés et ceux retenus en place, triés par id (le recadrage vise ce qui a changé).
       */
      scopeIds: string[]
      selection: boolean
      /** Mode 'added' seulement. */
      added?: { unit: BucketUnit; columns: number; unknown: boolean }
      /**
       * Mode 'event' seulement (T-0019). columns = tranches datées + (undated > 0 ? 1 : 0) ;
       * undated = nombre d'éléments rangés sans date d'événement (colonne « Sans date », en dernier).
       */
      event?: { unit: BucketUnit; columns: number; undated: number }
      /** Mode 'declutter' seulement (T-0019), toujours `true` quand présent : messages propres. */
      declutter?: true
      /** Q5 (a) : zones agrandies, triées par id ; présent SEULEMENT si non vide. */
      zoneSizes?: ZoneSize[]
    }

/** Moteur injectable (tests sans le lot MOTEUR). */
export interface ArrangeEngine {
  layoutLinkedBlocks(nodes: LayoutRect[], edges: LayoutEdge[], opts?: LayoutOptions): LayoutBlock[]
  placeBlocks(primary: PlaceRegion, side: PlaceRegion | null, current: ReadonlyMap<string, Point>, opts?: PlaceOptions): Map<string, Point>
  layoutByZones(
    nodes: ZonedLayoutRect[], zones: LayoutZone[], opts: ZoneRunOptions,
    layout: (ctx: ZonePartitionContext) => Map<string, Point>
  ): { moves: Map<string, Point>; kept: number }
}

export type { Box, LayoutBlock, Point }
