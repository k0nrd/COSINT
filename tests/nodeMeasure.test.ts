/**
 * v2.0 — Q5 (a), constat U-2 : la mesure de React Flow réinjectée par BoardView (§1d).
 *
 * Une zone agrandie ailleurs (rangement reçu d'un pair, Ctrl+Y) gardait sa mesure interne
 * périmée : React Flow ne la montait pas quand la vue ne montrait que la partie ajoutée, et
 * l'export PNG la rognait. `reinjectedMeasure` reporte la taille STOCKÉE pour une zone, et
 * laisse la mesure lue telle quelle pour tous les autres nœuds.
 */
import { describe, expect, it } from 'vitest'
import { getNodesBounds } from '@xyflow/react'
import type { NodeKind } from '@/types'
import { AUTO_HEIGHT_KINDS } from '@/lib/nodeStyle'
import { reinjectedMeasure, type NodeMeasure } from '@/flow/nodeMeasure'

const CARD_KINDS: NodeKind[] = ['text', 'link', 'image', 'timestamped', 'entity', 'source', 'code', 'file']

function board(kind: NodeKind, width: number, height: number): { kind: NodeKind; width: number; height: number } {
  return { kind, width, height }
}

describe('reinjectedMeasure : quelle mesure reporter', () => {
  it('zone mesurée : sa taille stockée, pas la mesure interne périmée', () => {
    const stale: NodeMeasure = { width: 1800, height: 1400 }
    expect(reinjectedMeasure(board('group', 2790, 1950), stale)).toEqual({ width: 2790, height: 1950 })
    // Zone rétrécie (Ctrl+Z) : même règle.
    expect(reinjectedMeasure(board('group', 1800, 1400), { width: 2790, height: 1950 })).toEqual({
      width: 1800,
      height: 1400
    })
  })

  it('zone : un objet neuf, la mesure interne n’est pas modifiée', () => {
    const stale: NodeMeasure = { width: 1800, height: 1400 }
    const out = reinjectedMeasure(board('group', 2790, 1950), stale)
    expect(out).not.toBe(stale)
    expect(stale).toEqual({ width: 1800, height: 1400 })
  })

  it('cartes : la mesure lue est gardée telle quelle (auto-hauteur ou non)', () => {
    for (const kind of CARD_KINDS) {
      const measured: NodeMeasure = { width: 270, height: 164 }
      expect(reinjectedMeasure(board(kind, 260, 118), measured), kind).toBe(measured)
      expect(measured, kind).toEqual({ width: 270, height: 164 })
    }
  })

  it('sans mesure : rien à reporter', () => {
    expect(reinjectedMeasure(board('group', 2790, 1950), undefined)).toBeUndefined()
    for (const kind of CARD_KINDS) {
      expect(reinjectedMeasure(board(kind, 260, 118), undefined), kind).toBeUndefined()
    }
  })

  it('zone pas encore mesurée (champs absents) : la mesure est reportée telle quelle, comme avant', () => {
    // Nœud interne d'une zone jamais montée (masquée par exemple) : React Flow garde
    // `measured: { width: undefined, height: undefined }`. On n'invente pas de mesure.
    for (const measured of [{}, { width: 1800 }, { height: 1400 }] as NodeMeasure[]) {
      expect(reinjectedMeasure(board('group', 2790, 1950), measured)).toBe(measured)
    }
  })

  it('une zone n’est jamais auto-hauteur : sa taille stockée est celle de son cadre', () => {
    // BoardView passe `height: board.height` à React Flow pour une zone, donc le style en
    // ligne, et le cadre mesuré, ont la taille stockée. Si les zones devenaient auto-hauteur,
    // la règle de `reinjectedMeasure` serait à revoir.
    expect(AUTO_HEIGHT_KINDS.has('group')).toBe(false)
  })
})

describe('effet sur le cadre de l’export PNG (getNodesBounds, comme lib/exportPng.ts)', () => {
  // zs14 chez le pair : zone agrandie de 1800x1400 à 2790x1950, mesure interne restée
  // 1800x1400 ; une fiche dans la partie ajoutée, mesurée (pas de hauteur automatique).
  const zone = { id: 'z', ...board('group', 2790, 1950), x: 0, y: 0, internal: { width: 1800, height: 1400 } }
  const card = { id: 'f10', ...board('link', 260, 118), x: 2300, y: 600, internal: { width: 260, height: 118 } }

  /** Nœuds React Flow comme les construit BoardView (l. « flowNodes »). */
  function flowNodes(reinject: (b: typeof zone, m: NodeMeasure) => NodeMeasure | undefined) {
    return [zone, card].map((b) => {
      const measured = reinject(b, b.internal)
      return {
        id: b.id,
        position: { x: b.x, y: b.y },
        width: b.width,
        height: AUTO_HEIGHT_KINDS.has(b.kind) ? undefined : b.height,
        ...(measured ? { measured } : {}),
        data: {}
      }
    })
  }

  it('témoin : la mesure périmée reportée telle quelle rogne la zone', () => {
    const bounds = getNodesBounds(flowNodes((_b, m) => m))
    expect(bounds.x + bounds.width).toBeLessThan(2790)
    expect(bounds.y + bounds.height).toBeLessThan(1950)
  })

  it('avec reinjectedMeasure : le cadre couvre toute la zone stockée', () => {
    const bounds = getNodesBounds(flowNodes((b, m) => reinjectedMeasure(b, m)))
    expect(bounds).toEqual({ x: 0, y: 0, width: 2790, height: 1950 })
  })
})
