/**
 * v2.0 — autres fenêtres à toutes les tailles (zoom 80–150 %, mise à l'échelle Windows :
 * ~680 × 430 à 2560 × 1440 px CSS) :
 *  - marges des modales qui se réduisent sur une petite fenêtre (base.css, Modal, OPSEC) ;
 *  - Market : hauteur ajustée à la modale (plus de double défilement), pastilles groupées
 *    à droite de leur libellé, sur UNE ligne défilante en fenêtre basse ;
 *  - fiche de compte sur le tableau : présentation en `dir="auto"` (arabe, hébreu).
 * Rendu HTML statique + lecture des vraies règles CSS.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactFlowProvider } from '@xyflow/react'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { BoardNodeData, EntityField } from '@/types'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import { EntityNode } from '@/components/nodes/EntityNode'
import { Modal } from '@/components/common/Modal'
import { MarketChips } from '@/components/modules/market/MarketChips'
import { makeEntityNode } from '@/sync/boardOps'
import { getNodesMap } from '@/sync/model'
import { setLocale } from '@/i18n'

const read = (path: string): string =>
  readFileSync(resolve(__dirname, '../src/renderer/src', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const BASE = read('styles/base.css')
const MARKET = read('components/modules/market/market.css')

/** Corps de la règle (premier niveau) dont le sélecteur est exactement `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
}
/** Contenu d'un bloc `@media <condition> { … }`. */
function media(css: string, condition: string): string {
  const head = `@media ${condition} {`
  const start = css.indexOf(head)
  if (start < 0) return ''
  let depth = 0
  for (let i = start + head.length - 1; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(start + head.length, i)
  }
  return ''
}

describe('Modales : marges selon la taille de la fenêtre', () => {
  it('base.css : marges 24 / 36 px aux tailles courantes, jusqu’à 8 px sur une petite fenêtre', () => {
    const overlay = rule(BASE, '.cm-modal-overlay')
    expect(overlay).toMatch(/--cm-modal-gx:\s*clamp\(8px, 4vw - 20px, 24px\)/)
    expect(overlay).toMatch(/--cm-modal-gy:\s*clamp\(8px, 4vh - 12px, 36px\)/)
    const frame = rule(BASE, '.cm-modal')
    expect(frame).toMatch(/width:\s*min\(480px, calc\(100vw - 2 \* var\(--cm-modal-gx\)\)\)/)
    expect(frame).toMatch(/max-height:\s*calc\(100vh - 2 \* var\(--cm-modal-gy\)\)/)
  })

  it('Modal avec largeur propre : même marge de côté (plus de 48 px fixes)', () => {
    const html = renderToStaticMarkup(createElement(Modal, { title: 'Market', width: 960, onClose: () => undefined, children: 'x' }))
    expect(html).toContain('width:min(960px, calc(100vw - 2 * var(--cm-modal-gx, 24px)))')
    expect(html).not.toContain('100vw - 48px')
  })
})

describe('Market : hauteur et pastilles', () => {
  it('la zone du Market remplit la modale (aucun double défilement à 680 × 430)', () => {
    const body = rule(MARKET, '.bd-market')
    expect(body).toMatch(/height:\s*min\(640px, calc\(100vh - 2 \* var\(--cm-modal-gy, 36px\) - 132px\)\)/)
    expect(body).toMatch(/min-height:\s*200px/)
    expect(body).not.toMatch(/224px/)
  })

  it('fenêtre basse : chaque rangée de pastilles sur une ligne qui défile de côté', () => {
    expect(rule(MARKET, '.bd-market__chipset')).toMatch(/flex-wrap:\s*wrap/)
    const short = media(MARKET, '(max-height: 700px)')
    expect(short).toMatch(/\.bd-market__chipset\s*\{[^}]*flex-wrap:\s*nowrap[^}]*overflow-x:\s*auto/)
    expect(short).toMatch(/scrollbar-width:\s*none/)
  })

  it('libellé hors du groupe défilant ; « Effacer les filtres » reste visible', () => {
    setLocale('fr')
    const html = renderToStaticMarkup(createElement(MarketChips, { counts: { kinds: {}, states: {} } as never, filtersActive: true }))
    expect(html).toContain('<span class="bd-market__chiplabel">Type de donnée</span><span class="bd-market__chipset">')
    expect(html).toContain('<span class="bd-market__chiplabel">État</span><span class="bd-market__chipset">')
    expect(html.split('class="bd-market__chipset"').length - 1).toBe(2)
    // Le bouton d'effacement suit le groupe (hors de la zone qui défile).
    expect(html).toMatch(/<\/span><\/button><\/span><button type="button" class="cm-btn cm-btn--ghost cm-btn--sm bd-market__clear"/)
  })
})

describe('Fiche de compte sur le tableau : présentation dans le sens de son écriture', () => {
  it('la présentation porte dir="auto" (ponctuation arabe au bon bout), calée à gauche', () => {
    const doc = new Y.Doc()
    getNodesMap(doc)
    const handle = { doc, localOrigin: { source: 'test' } } as unknown as BoardHandle
    const field = (label: string, value: string, kind: EntityField['kind'] = 'text'): EntityField => ({
      id: `f-${label}`,
      label,
      kind,
      value,
      updatedBy: 'alice',
      updatedAt: 0
    })
    const board: BoardNodeData = {
      ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'محمد العربي' }, 'alice'),
      fields: [field('Pseudo', 'god'), field('Bio', 'مطور برمجيات ومصور هاوٍ.', 'longtext')]
    }
    const context = { handle, canEdit: true, customTypeMap: new Map(), updateNodeData: () => undefined, openEntityImageMenu: () => undefined } as unknown as BoardContextValue
    const props = { id: board.id, data: { board }, selected: false } as unknown as Parameters<typeof EntityNode>[0]
    const html = renderToStaticMarkup(
      createElement(ReactFlowProvider, null, createElement(BoardContext.Provider, { value: context }, createElement(EntityNode, props)))
    )
    expect(html).toMatch(/<p class="nd-entity-bio" title="مطور برمجيات ومصور هاوٍ\." dir="auto">/)
    expect(rule(read('components/nodes/entity.css'), '.nd-entity-bio')).toMatch(/text-align:\s*left/)
  })
})
