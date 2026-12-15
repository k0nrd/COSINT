/**
 * v2.0 — fenêtre de résultats « responsive » : la structure que results.css resserre
 * selon la taille RÉELLE de la fenêtre (zoom 80–150 %, mise à l'échelle Windows : de
 * ~680 × 430 à 2560 × 1440 px CSS). Rendu HTML statique + lecture des vraies règles CSS :
 *  - la barre a deux rangées rangées (recherche/état/tri/format, puis catégories sur UNE
 *    ligne qui défile de côté + « masquer ») ; sans catégories, une seule ;
 *  - tri + format (+ « masquer » sans catégories) forment un bloc calé à droite ;
 *  - libellés gardés pour les lecteurs d'écran quand l'écran n'affiche que l'icône ;
 *  - la liste n'impose plus 960 px : la catégorie a sa place de repli dans la cellule
 *    Site, « Ouvrir » peut devenir une icône (nom accessible gardé) ;
 *  - les avis du pied ont leur texte complet en infobulle (ligne abrégée en fenêtre basse) ;
 *  - le cadre est un conteneur de requêtes (largeur ET hauteur) ;
 *  - la molette verticale fait défiler une rangée de puces de côté.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/store/resultsDialog', async (original) => {
  const actual = await original<typeof import('@/store/resultsDialog')>()
  const store = actual.useResultsDialog
  const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
  return { ...actual, useResultsDialog: Object.assign(current, store) }
})
vi.mock('@/store/settings', async (original) => {
  const actual = await original<typeof import('@/store/settings')>()
  const store = actual.useSettings
  const current = (selector: (state: ReturnType<typeof store.getState>) => unknown): unknown => selector(store.getState())
  return { ...actual, useSettings: Object.assign(current, store) }
})
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { BoardNodeData, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { promotedNodeId } from '@/lib/resultListModel'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import { ResultsDialog } from '@/components/modules/results/ResultsDialog'
import { scrollRowSideways } from '@/lib/wheelScroll'
import { useResultsDialog } from '@/store/resultsDialog'
import { useSettings, type ResultsViewMode } from '@/store/settings'
import { setLocale } from '@/i18n'

const CSS = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/results/results.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

function row(id: string, site: string, extra: Partial<ModuleResultItem> = {}): ModuleResultItem {
  const url = `https://${site.toLowerCase()}.example/god`
  return { id, type: 'account_profile', title: url, site, url, confidence: 50, handle: 'god', ...extra }
}

const CATEGORIZED: ModuleResultItem[] = [
  row('gh', 'GitHub', { status: 'confirmed', category: 'tech', displayName: 'Alex Martin', bio: 'Rust et Go.' }),
  row('rd', 'Reddit', { status: 'unchecked', category: 'social', displayName: 'محمد العربي', bio: 'مطور برمجيات.' }),
  row('md', 'Mastodon', { status: 'confirmed', category: 'social' })
]
const PLAIN: ModuleResultItem[] = CATEGORIZED.map(({ category: _category, ...item }) => item)

function card(items: ModuleResultItem[], extra: Partial<ModuleResultList> = {}): BoardNodeData {
  const node = makeEntityNode({ entityType: 'other', x: 0, y: 0, title: 'god — 3 comptes' }, 'alice')
  return {
    ...node,
    id: 'card',
    results: {
      v: 1,
      slug: 'username_sites',
      tool: 'Recherche de pseudo multi-sites',
      seedId: 'seed',
      type: 'account_profile',
      autoTitle: '',
      items,
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: Date.UTC(2026, 10, 22, 10, 18),
      summary: '140 sites vérifiés sur 151',
      ...extra
    }
  }
}
const seed = (): BoardNodeData => ({ ...makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'god' }, 'alice'), id: 'seed' })

function render(nodes: BoardNodeData[], mode: ResultsViewMode): string {
  setLocale('fr')
  useSettings.setState({ resultsView: mode })
  useResultsDialog.setState({ nodeId: 'card' })
  const context = { canEdit: true, openExternal: () => undefined, handle: { doc: new Y.Doc() } } as unknown as BoardContextValue
  return renderToStaticMarkup(
    createElement(
      BoardContext.Provider,
      { value: context },
      createElement(ResultsDialog, { nodes, onPromote: () => undefined, onLocate: () => undefined })
    )
  )
}

/** Contenu (texte brut) de l'élément ouvrant `open` jusqu'à sa balise fermante de même nom (imbrication comprise). */
function element(html: string, open: string): string {
  const start = html.indexOf(open)
  if (start < 0) return ''
  const tag = open.slice(1, open.search(/[\s>]/))
  let depth = 0
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g')
  re.lastIndex = start
  for (let match = re.exec(html); match; match = re.exec(html)) {
    depth += match[1] === '/' ? -1 : 1
    if (depth === 0) return html.slice(start, re.lastIndex)
  }
  return html.slice(start)
}

describe('Fenêtre de résultats — structure responsive', () => {
  it('barre : rangée principale, puis catégories sur une ligne défilante + « masquer »', () => {
    const html = render([seed(), card(CATEGORIZED)], 'cards')
    const toolbar = element(html, '<div class="rs-toolbar"')
    expect(toolbar.split('class="rs-toolbar__row').length - 1).toBe(2)
    const filters = element(toolbar, '<div class="rs-toolbar__row rs-toolbar__row--filters">')
    expect(filters).toContain('class="rs-chips rs-chips--scroll" role="group" aria-label="Catégorie"')
    expect(filters).toContain('Masquer les lignes déjà sur le tableau')
    // Tri + format : un bloc calé à droite, sans « masquer » (il est dans la rangée des catégories).
    const view = element(toolbar, '<div class="rs-toolbar__view">')
    expect(view).toContain('<select')
    expect(view).toContain('class="rs-seg"')
    expect(view).not.toContain('rs-check')
  })

  it('barre sans catégories : une seule rangée, « masquer » rejoint le bloc tri + format', () => {
    const html = render([seed(), card(PLAIN)], 'cards')
    const toolbar = element(html, '<div class="rs-toolbar"')
    expect(toolbar.split('class="rs-toolbar__row').length - 1).toBe(1)
    expect(toolbar).not.toContain('rs-chips--scroll')
    const view = element(toolbar, '<div class="rs-toolbar__view">')
    expect(view).toContain('class="rs-check"')
    expect(view).toContain('Masquer les lignes déjà sur le tableau')
  })

  it('libellés masquables gardés pour les lecteurs d’écran (tri, Cartes / Liste, « masquer »)', () => {
    const html = render([seed(), card(CATEGORIZED)], 'cards')
    expect(html).toMatch(/<label class="rs-sort"><span class="rs-sort__label">Trier par<\/span><select/)
    expect(html).toMatch(/class="rs-seg__btn" aria-pressed="true" title="Cartes">.*?<span class="rs-seg__label">Cartes<\/span>/)
    expect(html).toMatch(/class="rs-seg__btn" aria-pressed="false" title="Liste">.*?<span class="rs-seg__label">Liste<\/span>/)
    expect(html).toContain('<label class="rs-check" title="Masquer les lignes déjà sur le tableau">')
  })

  it('liste : catégorie aussi dans la cellule Site (repli), « Ouvrir » dans un span, colonnes nommées', () => {
    const onBoard: BoardNodeData = { ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a'), id: promotedNodeId('gh') }
    const html = render([seed(), card(CATEGORIZED), onBoard], 'list')
    expect(html).toContain('<td class="rs-td rs-td--dim rs-td--cat">Tech</td>')
    // Ligne déjà sur le tableau : catégorie de repli PUIS la mention, sur une seule sous-ligne.
    expect(html).toContain('<span class="rs-site__sub"><span class="rs-site__cat">Tech</span><span class="rs-site__note">Déjà sur le tableau</span></span>')
    expect(html).toContain('<span class="rs-site__sub"><span class="rs-site__cat">Réseaux sociaux</span></span>')
    expect(html).toMatch(/aria-label="Ouvrir — GitHub"><span class="rs-link__text">Ouvrir<\/span>/)
    for (const cls of ['rs-th--site', 'rs-th--cat', 'rs-th--badge', 'rs-th--link']) expect(html).toContain(cls)
  })

  it('liste sans catégories : pas de sous-ligne vide dans la cellule Site', () => {
    const html = render([seed(), card(PLAIN)], 'list')
    expect(html).not.toContain('rs-site__sub')
    expect(html).not.toContain('rs-site__cat')
  })

  it('textes écrits par le site en `dir="auto"` (arabe, hébreu : ponctuation au bon bout)', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(CATEGORIZED)], mode)
      expect(html, mode).toMatch(/dir="auto" class="rs-(card|profile)__name" title="محمد العربي"/)
      expect(html, mode).toMatch(/dir="auto" class="rs-(card__bio|profile__sub)" title="مطور برمجيات\."/)
    }
    expect(render([seed(), card(CATEGORIZED)], 'cards')).toMatch(/<button dir="auto" type="button" class="rs-name-chip" title="محمد العربي"/)
  })

  it('pied : avis groupés, texte complet en infobulle (ligne abrégée en fenêtre basse)', () => {
    const html = render([seed(), card(CATEGORIZED, { truncated: 12, dropped: 3, partial: true })], 'cards')
    const notices = element(html, '<span class="rs-foot__notices"')
    expect(notices.split('class="rs-notice"').length - 1).toBe(3)
    const title = /<span class="rs-foot__notices" title="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(title.split('\n')).toHaveLength(3)
    expect(title).toContain('12 résultats de plus')
    expect(render([seed(), card(CATEGORIZED)], 'cards')).not.toContain('rs-foot__notices')
  })
})

describe('Fenêtre de résultats — règles de taille (results.css)', () => {
  /** Corps de la règle top-level dont le sélecteur est exactement `selector`. */
  const rule = (selector: string): string => {
    const match = new RegExp(`(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(CSS)
    return match?.[2] ?? ''
  }
  /** Contenu du bloc `@container rs <condition> { … }`. */
  const container = (condition: string): string => {
    const head = `@container rs ${condition} {`
    const start = CSS.indexOf(head)
    if (start < 0) return ''
    let depth = 0
    for (let i = start + head.length - 1; i < CSS.length; i++) {
      if (CSS[i] === '{') depth++
      else if (CSS[i] === '}' && --depth === 0) return CSS.slice(start + head.length, i)
    }
    return ''
  }

  it('cadre : marges qui suivent la fenêtre, plafond centré, conteneur de requêtes largeur + hauteur', () => {
    const frame = rule('.cm-modal.rs-modal')
    expect(frame).toMatch(/width:\s*min\(1500px,\s*calc\(100vw - 2 \* var\(--rs-gx\)\)\)/)
    expect(frame).toMatch(/height:\s*min\(\d{4}px,\s*calc\(100vh - 2 \* var\(--rs-gy\)\)\)/)
    expect(frame).toMatch(/--rs-gx:\s*clamp\(8px,/)
    expect(frame).toMatch(/--rs-gy:\s*clamp\(8px,/)
    expect(frame).toMatch(/container:\s*rs \/ size/)
    expect(frame).not.toMatch(/94vw|90vh/)
  })

  it('liste : plus de largeur minimale imposée (aucun défilement horizontal)', () => {
    expect(rule('.rs-table')).not.toMatch(/min-width/)
    const narrow = container('(max-width: 899px)')
    expect(narrow).toMatch(/\.rs-th--cat,\s*\.rs-td--cat\s*\{\s*display:\s*none/)
    expect(narrow).toMatch(/\.rs-site__cat\s*\{\s*display:\s*block/)
    expect(narrow).toMatch(/\.rs-link__text\s*\{\s*display:\s*none/)
  })

  it('cartes : colonnes au nombre de la largeur, jamais plus larges que la zone', () => {
    expect(rule('.rs-cards')).toMatch(/grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(100%,\s*300px\),\s*1fr\)\)/)
    expect(rule('.rs-card__actions')).toMatch(/flex-wrap:\s*wrap/)
  })

  it('catégories et noms : une ligne qui défile de côté, barre masquée, bord fondu', () => {
    for (const selector of ['.rs-chips--scroll', '.rs-synth__names']) {
      const body = rule(selector)
      expect(body, selector).toMatch(/flex-wrap:\s*nowrap/)
      expect(body, selector).toMatch(/overflow-x:\s*auto/)
      expect(body, selector).toMatch(/scrollbar-width:\s*none/)
      expect(body, selector).toMatch(/mask-image:/)
    }
  })

  it('fenêtre compacte (basse ou étroite) : en-tête 2 lignes, synthèse en une rangée, avis sur une ligne', () => {
    const compact = container('(max-height: 699px) or (max-width: 759px)')
    expect(compact).toMatch(/grid-template-areas:\s*'title title'\s*'kicker sub'/)
    expect(compact).toMatch(/\.rs-modal \.cm-modal__title\s*\{[^}]*-webkit-line-clamp:\s*1/)
    expect(compact).toMatch(/\.rs-modal \.cm-modal__subtitle\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(compact).toMatch(/\.rs-synth\s*\{\s*display:\s*flex/)
    expect(compact).toMatch(/\.rs-synth__faces\s*\{[^}]*flex-wrap:\s*nowrap/)
    expect(compact).toMatch(/\.rs-foot__notices\s*\{[^}]*white-space:\s*nowrap/)
    expect(container('(max-height: 469px)')).toMatch(/\.rs-synth\s*\{\s*display:\s*none/)
    // Libellés visuellement masqués (jamais display:none : ils nomment les contrôles).
    const iconOnly = container('(max-width: 879px)')
    expect(iconOnly).toMatch(/\.rs-sort__label,\s*\.rs-seg__label\s*\{[^}]*clip:/)
    expect(iconOnly).not.toMatch(/\.rs-seg__label[^{]*\{[^}]*display:\s*none/)
  })
})

describe('scrollRowSideways — molette verticale sur une rangée de puces', () => {
  const wheel = (deltaX: number, deltaY: number, scrollWidth: number, clientWidth: number) => {
    const row = { scrollLeft: 10, scrollWidth, clientWidth }
    scrollRowSideways({ deltaX, deltaY, currentTarget: row })
    return row.scrollLeft
  }
  it('fait défiler de côté une rangée qui déborde', () => {
    expect(wheel(0, 100, 900, 400)).toBe(110)
    expect(wheel(0, -40, 900, 400)).toBe(-30)
  })
  it('ne touche à rien sans débordement, ou avec une molette / un pavé horizontal', () => {
    expect(wheel(0, 100, 400, 400)).toBe(10)
    expect(wheel(25, 100, 900, 400)).toBe(10)
    expect(wheel(0, 0, 900, 400)).toBe(10)
  })
})
