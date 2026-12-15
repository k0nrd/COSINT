/**
 * Table des composants de nœuds passée à <ReactFlow nodeTypes={...}>.
 * Record<NodeKind, …> garantit qu'aucun type de nœud n'est oublié.
 *
 * v2.0 (lot L4) — chaque composant passe par `guardNode` (NodeGuard.tsx) : un nœud qui plante
 * affiche un repli à sa place au lieu de vider toute la fenêtre. La table reste une constante
 * de module : React Flow avertit (erreur 002) si l'objet `nodeTypes` change entre deux rendus.
 */
import type { NodeTypes } from '@xyflow/react'
import type { NodeKind } from '@/types'
import { TextNode } from './TextNode'
import { LinkNode } from './LinkNode'
import { ImageNode } from './ImageNode'
import { TimestampedNode } from './TimestampedNode'
import { GroupNode } from './GroupNode'
import { EntityNode } from './EntityNode'
import { SourceNode } from './SourceNode'
import { CodeNode } from './CodeNode'
import { FileNode } from './FileNode'
import { guardNode } from './NodeGuard'

export const nodeTypes: Record<NodeKind, NodeTypes[string]> = {
  text: guardNode('text', TextNode),
  link: guardNode('link', LinkNode),
  image: guardNode('image', ImageNode),
  timestamped: guardNode('timestamped', TimestampedNode),
  group: guardNode('group', GroupNode),
  entity: guardNode('entity', EntityNode),
  source: guardNode('source', SourceNode),
  code: guardNode('code', CodeNode),
  file: guardNode('file', FileNode)
}
