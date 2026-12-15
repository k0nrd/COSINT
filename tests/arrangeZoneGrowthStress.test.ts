/**
 * Q5 (a) — N-Q5-15 stress (et plafonds de N-Q5-5) : 300 tableaux, Intelligent et Par liens
 * (spec-q5a §7.4).
 *
 * Fichier à part (revue du 04/12/2026, T-05) : Vitest ne répartit pas les tests d'un même
 * fichier entre ses processus ; dans arrangeZoneGrowth.test.ts, le stress (≈ 60 s) allongeait
 * d'autant le fichier le plus long de la suite. Ici, il tourne en parallèle. Rien n'est réduit :
 * c'est le seul test qui voit un 2e passage lancé depuis P0 au lieu de P1 (mutant m23 de la
 * revue), et il porte l'essentiel des contrôles de plafonds (×2, ×2,25).
 *
 * Tableaux de tools/q5-stress.ts (`q5StressCase`). Pour chaque clic : entrées inversées
 * identiques, 2e passe sans déplacement ni taille, aucune violation (`arrangeViolations` avec
 * `zoneSizes`), plafonds (`capViolations`) et cadre intérieur des zones agrandies
 * (`outsideGrownFrame`). Aides communes : arrangeFakeEngine.ts.
 */
import { describe, expect, it } from 'vitest'
import { arrangeBoard, arrangeBoardTrace } from '@/lib/arrange'
import type { ArrangeMode, ArrangeResult } from '@/lib/arrange/types'
import { zoneInnerFrame } from '@/lib/autoLayout'
import {
  applyResult,
  arrangeInput as input,
  arrangeViolations,
  canonResult as canon,
  capViolations,
  outsideGrownFrame,
  reversedBoard as reversed
} from './arrangeFakeEngine'
import { q5StressCase } from './arrangeZoneGrowthBoards'

const MODES: Array<Extract<ArrangeMode, 'smart' | 'links'>> = ['smart', 'links']

describe('N-Q5-15 stress (et plafonds de N-Q5-5) : 300 tableaux, Intelligent et Par liens', () => {
  // Les comptes (dernier test) se lisent sur les 10 lots : sans eux (filtre -t, lot filtré), le
  // test des comptes est sauté, et un lot en échec reste visible par son propre test (T-04).
  const tally = { cases: 0, needy: 0, grown: 0, refused: {} as Record<string, number>, c2: [] as string[] }
  const BATCH = 30
  it.each(Array.from({ length: 10 }, (_, k) => k))(
    'lot %i (30 tableaux)',
    (k) => {
      const problems: string[] = []
      for (let i = k * BATCH; i < (k + 1) * BATCH; i++) {
        const c = q5StressCase(i)
        for (const mode of MODES) {
          const label = `${c.name} ${mode}`
          const t = arrangeBoardTrace(input(mode, c))
          const inv = arrangeBoard(input(mode, reversed(c)))
          tally.cases++
          const key = (res: ArrangeResult): string => JSON.stringify(res.kind === 'arranged' ? canon(res) : res)
          if (key(inv) !== key(t.result)) problems.push(`${label} : non déterministe`)
          if (t.growth.needy.length > 0) tally.needy++
          if (t.growth.refused) {
            tally.refused[t.growth.refused] = (tally.refused[t.growth.refused] ?? 0) + 1
            if (t.growth.refused === 'C2') tally.c2.push(label)
          }
          if (t.result.kind !== 'arranged') continue
          const r = t.result
          const sizes = r.zoneSizes ?? []
          if (sizes.length > 0) tally.grown++
          const second = arrangeBoard(input(mode, { items: applyResult(c.items, r), edges: c.edges }))
          if (second.kind === 'arranged' && (second.moves.length > 0 || second.zoneSizes)) {
            problems.push(`${label} : 2e passe ${second.moves.length} déplacement(s)${second.zoneSizes ? ', ré-agrandie' : ''}`)
          }
          const v = [
            ...arrangeViolations(c.items, r.moves, r.scopeIds, { zoneSizes: sizes }),
            ...capViolations(c.items, sizes),
            ...outsideGrownFrame(c.items, r, zoneInnerFrame)
          ]
          if (v.length > 0) problems.push(`${label} : ${v.length} violation(s) : ${v.slice(0, 3).join(' ; ')}`)
        }
      }
      expect(problems).toEqual([])
    },
    240_000
  )

  it('comptes : 485 zones à agrandir, 37 agrandies ; refus cost 106, plan 342', (ctx) => {
    if (tally.cases !== 600) ctx.skip(`les 10 lots n'ont pas tous tourné (${tally.cases} clics sur 600)`)
    expect(tally.cases).toBe(600)
    expect(tally.needy).toBe(485)
    expect(tally.grown).toBe(37)
    expect(tally.refused).toEqual({ cost: 106, plan: 342 })
    // q5s-140 et q5s-220 en Par liens, refusés par la garde « C2 cadre intérieur » avant la
    // correction INV-1 (04/12), sont maintenant refusés dès la sonde (plan) : plus aucun refus C2.
    expect(tally.c2.sort()).toEqual([])
  })
})
