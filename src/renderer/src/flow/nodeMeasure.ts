/**
 * v2.0 — mesure de React Flow RÉINJECTÉE dans les nœuds du tableau (BoardView, §1d) :
 * la partie PURE, testable sans React ni navigateur.
 *
 * BoardView reconstruit tous les nœuds React Flow à chaque changement du document. Il
 * reporte sur chacun la mesure déjà prise par React Flow (`measured` du nœud interne) :
 * sans elle, React Flow réinitialiserait les `handleBounds` et masquerait les nœuds
 * auto-hauteur (§1d).
 *
 * Exception pour une ZONE (Q5 (a), constat U-2) : la mesure reportée est sa taille
 * STOCKÉE. Une zone n'est jamais auto-hauteur (`AUTO_HEIGHT_KINDS`) et son cadre a la
 * taille du style en ligne, donc la taille stockée. Or, quand une zone est agrandie
 * ailleurs (rangement reçu d'un pair, Ctrl+Y), sa mesure interne reste l'ancienne tant
 * que la vue ne touche pas l'ancien cadre, car React Flow ne remesure que les nœuds
 * montés. Reportée telle quelle, cette mesure périmée faisait deux dégâts : la zone
 * n'était pas montée quand la vue ne montrait que la partie ajoutée (la culture des
 * nœuds visibles lit `measured` avant `width`), et l'export PNG la rognait (son cadre
 * d'image lit aussi `measured`).
 *
 * La mesure reste présente : les `handleBounds` sont gardés, le défaut du §1d ne revient
 * pas. Les autres nœuds gardent la mesure lue, inchangée.
 */
import type { BoardNodeData } from '@/types'

/** Mesure d'un nœud par React Flow ; champs absents tant que le nœud n'a pas été mesuré. */
export interface NodeMeasure {
  width?: number
  height?: number
}

/**
 * Mesure à reporter sur le nœud React Flow reconstruit pour `board`, à partir de la
 * mesure `measured` lue sur le nœud interne (`getInternalNode(id)?.measured`).
 *
 * - zone déjà mesurée : sa taille stockée (`board.width`, `board.height`) ;
 * - tout autre cas (autre nœud, zone pas encore mesurée) : `measured`, inchangée ;
 * - sans mesure : `undefined` (rien à reporter).
 */
export function reinjectedMeasure(
  board: Pick<BoardNodeData, 'kind' | 'width' | 'height'>,
  measured: NodeMeasure | undefined
): NodeMeasure | undefined {
  if (!measured) return undefined
  if (board.kind === 'group' && measured.width !== undefined && measured.height !== undefined) {
    return { width: board.width, height: board.height }
  }
  return measured
}
