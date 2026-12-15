/**
 * v2.0 (lot L4, constat I10) — filet d'erreur de chaque nœud du tableau.
 *
 * React Flow n'a aucun filet : un nœud qui plante (nœud mal formé reçu d'un pair…) vidait
 * toute la fenêtre. `guardNode` enveloppe le composant d'un type de nœud dans la table
 * `nodeTypes` ; le repli s'affiche DANS `div.react-flow__node`, qui gère la position, la
 * sélection, le déplacement et la suppression : le nœud reste donc déplaçable et supprimable.
 *
 * Règles :
 *  - l'enveloppe n'a ni hook ni contexte : elle est rendue pour chaque nœud d'un tableau de
 *    plus de 1 000 nœuds ;
 *  - `resetKey` est `data.board.updatedAt`, et non l'objet `board` : `BoardView` reconstruit
 *    tous les objets `board` à chaque mise à jour du document, un nœud illisible serait alors
 *    réessayé (et journalisé) à chaque fois ; `updatedAt` ne change que si CE nœud change ;
 *  - le repli garde les quatre poignées `l`, `t`, `r`, `b` (mêmes classes que `NodeShell`) :
 *    les liens les désignent, sans elles React Flow ne dessine plus les liens du nœud.
 */
import { memo, type ComponentType, type MemoExoticComponent } from 'react'
import { Handle, Position } from '@xyflow/react'
import type { NodeKind } from '@/types'
import type { CosintNodeProps } from '@/flow/flowTypes'
import { t } from '@/i18n'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import './nodes.css'

/** Hauteur minimale du repli quand le nœud n'a pas de hauteur fixée (nœuds auto-hauteur). */
const FALLBACK_MIN_HEIGHT = 60

/** Dimension utilisable (le nœud qui a planté peut porter n'importe quoi). */
function size(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Repli d'un nœud illisible : cadre à la taille du nœud, texte, et les quatre poignées. */
export function NodeFallback({ width, height, selected }: { width?: unknown; height?: unknown; selected?: boolean }): JSX.Element {
  return (
    <div
      className={`nd-shell nd-crash${selected ? ' nd-shell--selected' : ''}`}
      data-crash-scope="node"
      title={t('safety.node.hint')}
      style={{ width: size(width), height: size(height), minHeight: FALLBACK_MIN_HEIGHT }}
    >
      <span className="nd-crash__label">{t('safety.node.unreadable')}</span>
      <Handle type="source" position={Position.Left} id="l" className="nd-handle nd-handle--left" />
      <Handle type="source" position={Position.Top} id="t" className="nd-handle nd-handle--top" />
      <Handle type="source" position={Position.Right} id="r" className="nd-handle nd-handle--right" />
      <Handle type="source" position={Position.Bottom} id="b" className="nd-handle nd-handle--bottom" />
    </div>
  )
}

/** Composant d'un type de nœud enveloppé dans son filet (mêmes props que le composant). */
export type GuardedNode = MemoExoticComponent<(props: CosintNodeProps) => JSX.Element>

/**
 * Enveloppe `Component` (type `kind`) dans un `ErrorBoundary` de portée `node`. Le résultat
 * est mémoïsé comme les composants actuels (même règle de rendu) et porte le `displayName`
 * « NodeGuard(<type>) ».
 */
export function guardNode(kind: NodeKind, Component: ComponentType<CosintNodeProps>): GuardedNode {
  function NodeGuard(props: CosintNodeProps): JSX.Element {
    // Lecture défensive : un nœud mal formé peut arriver sans `board`.
    const board = props.data?.board as { updatedAt?: unknown } | undefined
    return (
      <ErrorBoundary
        scope="node"
        resetKey={board?.updatedAt}
        fallback={<NodeFallback width={props.width} height={props.height} selected={props.selected} />}
      >
        <Component {...props} />
      </ErrorBoundary>
    )
  }
  const guarded = memo(NodeGuard)
  guarded.displayName = `NodeGuard(${kind})`
  return guarded
}
