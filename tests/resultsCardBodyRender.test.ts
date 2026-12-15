/**
 * v2.0 (résultats soignés) — corps de la fiche de résultats sur le tableau (maquette
 * Board.dc.html, fiche 4), rendu en HTML statique : bande de photos (7 au plus) et
 * « N photos », badges « N confirmés » / « N à vérifier », ligne « N sur le tableau »,
 * 5 barres de catégories traduites (ou l'aperçu de trois lignes sans catégorie), bouton
 * « Ouvrir les résultats » ; aucun « % ». La hauteur rendue, calculée d'après les
 * hauteurs fixes de results.css, ne dépasse jamais resultsCardHeight(list).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { BoardNodeData, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { getFilesMap } from '@/sync/model'
import { promotedNodeId, resultsCardHeight } from '@/lib/resultListModel'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import { barShare, ResultsCardBody } from '@/components/modules/results/ResultsCardBody'
import { setLocale } from '@/i18n'

const PNG = 'iVBORw0KGgo='
const hash = (i: number): string => `h-photo-${String(i).padStart(9, '0')}`

function putFile(doc: Y.Doc, key: string, payload = PNG): void {
  const files = getFilesMap(doc)
  files.set(`m:${key}`, { mime: 'image/png', chunkCount: 1, size: payload.length })
  files.set(`c:${key}:0`, payload)
}

function row(i: number, extra: Partial<ModuleResultItem> = {}): ModuleResultItem {
  const url = `https://site${i}.example/god`
  return { id: `r${i}`, type: 'account_profile', title: url, site: `Site${i}`, url, confidence: 50, ...extra }
}

function listOf(items: ModuleResultItem[], extra: Partial<ModuleResultList> = {}): ModuleResultList {
  return {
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
    updatedAt: 0,
    ...extra
  }
}

/** Cas de la maquette : 78 comptes, 61 confirmés / 17 à vérifier, 6 catégories, 34 photos. */
function mockupList(): ModuleResultList {
  const cats: Array<[string, number]> = [
    ['tech', 21],
    ['social', 18],
    ['hobby', 16],
    ['gaming', 14],
    ['art', 6],
    ['music', 3]
  ]
  const items: ModuleResultItem[] = []
  for (const [category, n] of cats) {
    for (let k = 0; k < n; k++) {
      const i = items.length
      items.push(row(i, { category, status: i < 61 ? 'confirmed' : 'unchecked', ...(i < 34 ? { avatarHash: hash(i) } : {}) }))
    }
  }
  return listOf(items)
}

let doc: Y.Doc
let nodes: BoardNodeData[]

function render(list: ModuleResultList): string {
  const context = { handle: { doc }, getBoardNodes: () => nodes } as unknown as BoardContextValue
  return renderToStaticMarkup(createElement(BoardContext.Provider, { value: context }, createElement(ResultsCardBody, { nodeId: 'card', list })))
}
const count = (html: string, needle: string): number => html.split(needle).length - 1

beforeEach(() => {
  setLocale('fr')
  doc = new Y.Doc()
  nodes = []
})

describe('Fiche de résultats sur le tableau — rendu', () => {
  it('cas de la maquette : 7 photos et « 34 photos », badges, 5 barres traduites, bouton ; aucun « % »', () => {
    putFile(doc, hash(0))
    const html = render(mockupList())
    expect(count(html, 'class="nd-results__face ')).toBe(7)
    expect(html).toContain('<span class="nd-results__faces-count">34 photos</span>')
    expect(html).toContain(`src="data:image/png;base64,${PNG}"`)
    // Photo absente du magasin : initiales sur une teinte stable, jamais une adresse distante.
    expect(html).toMatch(/class="nd-results__face rs-hue-\d" title="Site1">S</)
    expect(html).not.toMatch(/src="https?:/)
    expect(html).toContain('>61 confirmés</span>')
    expect(html).toContain('>17 à vérifier</span>')
    expect(html).toContain('0 sur le tableau')
    const labels = [...html.matchAll(/class="nd-results__bar-label" title="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(['Tech', 'Réseaux sociaux', 'Loisirs', 'Jeux', 'Art'])
    const counts = [...html.matchAll(/class="nd-results__bar-count">(\d+)</g)].map((m) => Number(m[1]))
    expect(counts).toEqual([21, 18, 16, 14, 6])
    expect(html).toContain('style="--rs-bar:1"')
    expect(html).toContain('style="--rs-bar:0.86"')
    expect(html).toContain('>Ouvrir les résultats</button>')
    expect(html).not.toContain('%')
    expect(html).not.toContain('Confiance')
    expect(html).not.toContain('nd-results__preview')
  })

  it('badges seulement s’il y a des états ; « 1 confirmé » au singulier ; « à vérifier » seul', () => {
    expect(render(listOf([row(1), row(2)]))).not.toContain('nd-results__badges')
    const one = render(listOf([row(1, { status: 'confirmed' })]))
    expect(one).toContain('>1 confirmé</span>')
    expect(one).not.toContain('rs-pill--toCheck')
    const toCheck = render(listOf([row(1, { status: 'doubtful' }), row(2, { status: 'unchecked' })]))
    expect(toCheck).toContain('>2 à vérifier</span>')
    expect(toCheck).not.toContain('rs-pill--confirmed')
    expect(toCheck).toContain('title="La deuxième vérification n’a pas pu confirmer : ouvrez le lien pour vérifier."')
  })

  it('sans catégorie : aperçu des trois premières lignes et « + N autres » (accordé) ; sans photo : pas de bande', () => {
    const html = render(listOf([row(1), row(2), row(3), row(4), row(5)]))
    expect(html).not.toContain('nd-results__faces')
    expect(html).not.toContain('nd-results__bars')
    expect([...html.matchAll(/<li title="[^"]+">([^<]+)<\/li>/g)].map((m) => m[1])).toEqual(['Site1', 'Site2', 'Site3'])
    expect(html).toContain('>+ 2 autres</li>')
    expect(html).not.toContain('(s)')
    expect(render(listOf([row(1), row(2), row(3), row(4)]))).toContain('>+ 1 autre</li>')
    setLocale('pl')
    expect(render(listOf([row(1), row(2), row(3), row(4)]))).toContain('>+ 1 więcej</li>')
  })

  it('une seule catégorie et des lignes sans catégorie : barres « Tech » et « Autre »', () => {
    const html = render(listOf([row(1, { category: 'tech' }), row(2, { category: 'tech' }), row(3)]))
    const labels = [...html.matchAll(/class="nd-results__bar-label" title="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(['Tech', 'Autre'])
  })

  it('« N sur le tableau » dérivé du tableau, avertissement de liste incomplète', () => {
    nodes = [{ ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a'), id: promotedNodeId('r1') }]
    const html = render(listOf([row(1), row(2)], { partial: true }))
    expect(html).toContain('1 sur le tableau')
    expect(html).toContain('Liste incomplète')
    expect(html).toContain('Dernière recherche interrompue')
  })

  it('longueur des barres : part du maximum, jamais nulle pour une catégorie présente', () => {
    expect(barShare(21, 21)).toBe(1)
    expect(barShare(18, 21)).toBe(0.86)
    expect(barShare(1, 500)).toBe(0.04)
    expect(barShare(0, 10)).toBe(0)
    expect(barShare(3, 0)).toBe(0)
  })
})

describe('Fiche de résultats sur le tableau — hauteur', () => {
  const css = readFileSync(resolve(__dirname, '../src/renderer/src/components/modules/results/results.css'), 'utf8')
  /** Valeur en px d'une propriété dans un bloc `selector { … }` de results.css (le premier qui la donne). */
  const px = (selector: string, property: string): number => {
    const head = `\n${selector} {`
    for (let start = css.indexOf(head); start >= 0; start = css.indexOf(head, start + 1)) {
      const block = css.slice(start, css.indexOf('}', start))
      const match = new RegExp(`\\n\\s*${property}: (\\d+)px;`).exec(block)
      if (match) return Number(match[1])
    }
    throw new Error(`${selector} { ${property} } absent de results.css`)
  }
  /** Chrome d'une fiche entité compté par resultsCardHeight : en-tête 56 + marges 16 + étiquettes 26. */
  const CHROME = 56 + 16 + 26

  /** Hauteur du corps rendu, d'après les parties présentes dans le HTML et les hauteurs fixes du CSS. */
  function bodyHeight(html: string): number {
    const parts: number[] = []
    if (html.includes('class="nd-results__faces"')) parts.push(px('.nd-results__faces', 'height'))
    if (html.includes('class="nd-results__badges"')) parts.push(px('.nd-results__badges', 'height'))
    parts.push(px('.nd-results__onboard', 'height'))
    const bars = count(html, 'class="nd-results__bar-row"')
    if (bars > 0) parts.push(bars * px('.nd-results__bar-row', 'height') + (bars - 1) * px('.nd-results__bars', 'gap'))
    const previews = count(html, '<li ')
    if (previews > 0) parts.push(previews * px('.nd-results__preview li', 'height'))
    parts.push(px('.nd-results__open', 'height'))
    return parts.reduce((a, b) => a + b, 0) + (parts.length - 1) * px('.nd-results', 'gap')
  }

  it('le corps rendu tient dans resultsCardHeight(list) pour chaque combinaison de parties', () => {
    for (let i = 0; i < 34; i++) putFile(doc, hash(i))
    const cases: ModuleResultList[] = [
      mockupList(),
      listOf([]),
      listOf([row(1)]),
      listOf([row(1), row(2), row(3), row(4)]),
      listOf([row(1, { status: 'confirmed', avatarHash: hash(1) }), row(2, { status: 'unchecked' })]),
      listOf([row(1, { category: 'tech', status: 'confirmed' }), row(2)]),
      // Bannière seule : l'estimation compte la bande de photos, la fiche ne la montre pas.
      listOf([row(1, { bannerHash: hash(2) })]),
      listOf(Array.from({ length: 500 }, (_, i) => row(i, { category: ['social', 'tech', 'art', 'news', 'blog', 'video', 'misc'][i % 7], status: 'confirmed', avatarHash: hash(i % 40) })))
    ]
    for (const list of cases) {
      const html = render(list)
      const budget = resultsCardHeight(list) - CHROME
      expect(bodyHeight(html), `${list.items.length} lignes`).toBeLessThanOrEqual(budget)
    }
    // La maquette : estimation 363 px, corps rendu bien en dessous.
    expect(resultsCardHeight(mockupList())).toBe(363)
  })
})
