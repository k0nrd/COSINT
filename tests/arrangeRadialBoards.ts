/**
 * Tableaux de la forme radiale (T-0041, `arrangeRadial.test.ts`) : résultats de recherches de
 * pseudo, repris du banc T-0041 (tailles, positions et ordre de création), titres neutres.
 * Module sans nom en `.test` : il est seulement importé par les tests.
 */
import type { ArrangeItem } from '@/lib/arrange/types'
import type { TestBoard } from './arrangeFakeEngine'

const T0 = new Date(2026, 11, 13, 21).getTime()
/** x, y, largeur, hauteur rendue, hauteur stockée, numéro du module qui a créé la fiche, type. */
type CardRow = [number, number, number, number, number, number, string]

function board(cards: CardRow[], links: Array<[number, number]>): TestBoard {
  const id = (i: number): string => `n${String(i).padStart(3, '0')}`
  const items = cards.map(
    ([x, y, width, height, storedHeight, step, entityType], i): ArrangeItem => ({
      id: id(i),
      kind: 'entity',
      entityType,
      title: id(i),
      x,
      y,
      width,
      height,
      storedWidth: width,
      storedHeight,
      createdAt: T0 + step * 1500
    })
  )
  return { items, edges: links.map(([a, b], i) => ({ id: `e${String(i).padStart(4, '0')}`, source: id(a), target: id(b) })), zones: [] }
}

/** (search) recherche d'un pseudo : 18 fiches, 19 liens, une personne commune à 3 comptes. */
export const searchBoard = (): TestBoard =>
  board(
  [
    [0, 0, 260, 78, 78, 0, 'username'],
    [-528, 1012, 260, 160, 78, 1, 'person'],
    [-528, 704, 260, 187, 78, 1, 'account_profile'],
    [-132, 880, 260, 111, 78, 1, 'unique_identifier'],
    [-132, 704, 260, 112, 78, 1, 'username'],
    [-132, 1056, 260, 112, 78, 1, 'url'],
    [528, 858, 260, 96, 78, 2, 'location'],
    [198, 704, 260, 115, 78, 2, 'account_profile'],
    [198, 946, 260, 96, 78, 2, 'person'],
    [528, 704, 260, 96, 78, 2, 'url'],
    [-330, 0, 260, 112, 78, 2, 'username'],
    [836, 154, 260, 96, 78, 3, 'location'],
    [506, 0, 260, 192, 78, 3, 'account_profile'],
    [836, 0, 260, 96, 78, 3, 'url'],
    [836, 308, 260, 96, 78, 4, 'location'],
    [506, 308, 260, 96, 78, 4, 'account_profile'],
    [506, 462, 260, 115, 78, 5, 'account_profile'],
    [-418, 176, 340, 324, 78, 6, 'generic_other']
  ],
  [
    [0, 17], [0, 10], [0, 16], [0, 2], [0, 15], [0, 12], [0, 7], [2, 4], [2, 3], [2, 5], [2, 1], [15, 14], [15, 1],
    [12, 13], [12, 11], [12, 1], [7, 8], [7, 6], [7, 9]
  ])

/** (search2) deux pseudos reliés par une personne commune : 26 fiches, 28 liens. */
export const twoSearchesBoard = (): TestBoard =>
  board(
  [
    [0, 0, 260, 78, 78, 0, 'username'],
    [940, 0, 260, 192, 78, 1, 'person'],
    [1240, 0, 260, 128, 78, 1, 'location'],
    [340, 0, 260, 192, 78, 1, 'account_profile'],
    [640, 0, 260, 96, 78, 1, 'url'],
    [300, 254, 260, 96, 78, 2, 'url'],
    [0, 254, 260, 96, 78, 2, 'account_profile'],
    [300, 390, 260, 112, 78, 3, 'url'],
    [0, 390, 260, 115, 78, 3, 'account_profile'],
    [0, 564, 260, 115, 78, 4, 'account_profile'],
    [300, 564, 260, 112, 78, 4, 'url'],
    [0, 722, 260, 187, 78, 5, 'account_profile'],
    [300, 722, 260, 111, 78, 5, 'unique_identifier'],
    [0, 1320, 260, 78, 78, 6, 'username'],
    [340, 1320, 260, 187, 78, 7, 'account_profile'],
    [940, 1320, 260, 111, 78, 7, 'unique_identifier'],
    [1240, 1320, 260, 112, 78, 7, 'url'],
    [640, 1320, 260, 112, 78, 7, 'username'],
    [600, 1574, 260, 96, 78, 8, 'location'],
    [0, 1574, 260, 192, 78, 8, 'account_profile'],
    [300, 1574, 260, 96, 78, 8, 'url'],
    [0, 1826, 260, 115, 78, 9, 'account_profile'],
    [300, 1826, 260, 112, 78, 9, 'url'],
    [300, 2006, 260, 96, 78, 10, 'url'],
    [0, 2006, 260, 96, 78, 10, 'account_profile'],
    [0, 2203, 340, 290, 78, 11, 'generic_other']
  ],
  [
    [0, 3], [3, 4], [3, 1], [3, 2], [0, 6], [6, 1], [6, 5], [0, 8], [8, 7], [0, 9], [9, 2], [9, 10], [0, 11],
    [11, 12], [13, 14], [14, 17], [14, 15], [14, 1], [14, 16], [13, 19], [19, 1], [19, 20], [19, 18], [13, 21],
    [21, 22], [13, 24], [24, 23], [13, 25]
  ])

/** (search3) un pseudo et 9 comptes, une personne commune à 3, un lieu commun à 2 : 22 fiches, 24 liens. */
export const nineAccountsBoard = (): TestBoard =>
  board(
  [
    [0, 0, 260, 78, 78, 0, 'username'],
    [1240, 0, 260, 160, 78, 1, 'person'],
    [940, 0, 260, 128, 78, 1, 'location'],
    [340, 0, 260, 192, 78, 1, 'account_profile'],
    [640, 0, 260, 96, 78, 1, 'url'],
    [300, 254, 260, 96, 78, 2, 'url'],
    [0, 254, 260, 96, 78, 2, 'account_profile'],
    [0, 440, 260, 187, 78, 3, 'account_profile'],
    [600, 440, 260, 111, 78, 3, 'unique_identifier'],
    [900, 440, 260, 112, 78, 3, 'url'],
    [300, 440, 260, 112, 78, 3, 'username'],
    [300, 680, 260, 96, 78, 4, 'person'],
    [0, 680, 260, 115, 78, 4, 'account_profile'],
    [600, 680, 260, 112, 78, 4, 'url'],
    [300, 854, 260, 112, 78, 5, 'url'],
    [0, 854, 260, 115, 78, 5, 'account_profile'],
    [0, 1028, 260, 115, 78, 6, 'account_profile'],
    [300, 1028, 260, 112, 78, 6, 'url'],
    [0, 1214, 260, 96, 78, 7, 'account_profile'],
    [340, 1200, 260, 96, 78, 8, 'account_profile'],
    [0, 1358, 260, 96, 78, 9, 'account_profile'],
    [1636, 0, 340, 324, 78, 10, 'generic_other']
  ],
  [
    [0, 3], [3, 4], [3, 2], [3, 1], [0, 6], [6, 1], [6, 5], [0, 7], [7, 10], [7, 8], [7, 9], [0, 12], [12, 11],
    [12, 13], [0, 15], [15, 14], [0, 16], [16, 1], [16, 17], [0, 18], [18, 2], [0, 19], [0, 20], [0, 21]
  ])

/** Tableau quelconque de `n` fiches identiques, liens donnés par numéros. */
export const graphBoard = (n: number, links: Array<[number, number]>): TestBoard =>
  board(
    Array.from({ length: n }, (_, k): CardRow => [(k * 330) % 9900, Math.floor(k / 30) * 220, 260, 112, 78, k, 'username']),
    links
  )

/** Plusieurs tableaux réunis, sans lien entre eux. */
export function mergeBoards(...boards: TestBoard[]): TestBoard {
  const at = (k: number, id: string): string => `${k}${id}`
  return {
    items: boards.flatMap((b, k) => b.items.map((i) => ({ ...i, id: at(k, i.id), title: at(k, i.title) }))),
    edges: boards.flatMap((b, k) => b.edges.map((e) => ({ id: at(k, e.id), source: at(k, e.source), target: at(k, e.target) }))),
    zones: []
  }
}

/** `count` arbres séparés de `1 + branches × (1 + leaves)` fiches. */
export function forestBoard(count: number, branches: number, leaves: number): TestBoard {
  const cards: CardRow[] = []
  const links: Array<[number, number]> = []
  const add = (parent: number | null): number => {
    const k = cards.length
    cards.push([(k * 330) % 9900, Math.floor(k / 30) * 220, 260, 112, 78, k, 'username'])
    if (parent !== null) links.push([parent, k])
    return k
  }
  for (let c = 0; c < count; c++) {
    const root = add(null)
    for (let b = 0; b < branches; b++) {
      const branch = add(root)
      for (let l = 0; l < leaves; l++) add(branch)
    }
  }
  return board(cards, links)
}
