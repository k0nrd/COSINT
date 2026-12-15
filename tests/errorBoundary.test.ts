/**
 * v2.0 (lot L4, constat I10) — filets d'erreur de React : `ErrorBoundary` (racine, fenêtres,
 * visionneuses) et l'enveloppe des nœuds du tableau (`components/nodes/NodeGuard.tsx`).
 *
 * LIMITE : vitest tourne sous Node, sans DOM de test (ni jsdom ni react-test-renderer), et
 * `renderToStaticMarkup` n'exécute PAS les filets d'erreur (il relance l'exception). AUCUN test
 * ne monte donc React avec un nœud qui plante. On teste à la place :
 *  - le contrat de la classe : `getDerivedStateFromError`, `render()` d'une instance mise en
 *    état d'erreur (les trois langues), `componentDidCatch`, la remise à zéro par `resetKey` ;
 *  - la transparence sans erreur : enfants rendus tels quels, `Modal` et nœuds inchangés ;
 *  - la table `nodeTypes` : neuf enveloppes, sans hook, repli avec ses quatre poignées ;
 *  - les filets posés (racine, Modal, visionneuses), vérifiés sur le TEXTE du source, faute de
 *    pouvoir les monter : un filet retiré ou une `key` remise sur la visionneuse fait échouer ;
 *  - l'envoi au journal depuis `componentDidCatch`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactFlowProvider } from '@xyflow/react'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { BoardNodeData, EntityField } from '@/types'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import type { CosintNodeProps } from '@/flow/flowTypes'
import { setLocale, t, type Locale } from '@/i18n'
import {
  ErrorBoundary,
  shouldResetBoundary,
  type ErrorBoundaryProps,
  type ErrorBoundaryState
} from '@/components/common/ErrorBoundary'
import { Modal } from '@/components/common/Modal'
import { nodeTypes } from '@/components/nodes'
import { EntityNode } from '@/components/nodes/EntityNode'
import { TextNode } from '@/components/nodes/TextNode'
import { NodeFallback, type GuardedNode } from '@/components/nodes/NodeGuard'
import { createNode, makeEntityNode } from '@/sync/boardOps'
import { getNodesMap, yMapToNode } from '@/sync/model'

afterEach(() => setLocale('fr'))

const failedState = (error: unknown = new Error('boom')): ErrorBoundaryState => ({ failed: true, error, report: null, at: 0 })

/** Repli d'une instance mise directement en état d'erreur. */
function renderFailed(props: ErrorBoundaryProps, state: ErrorBoundaryState = failedState()): string {
  const boundary = new ErrorBoundary(props)
  boundary.state = state
  return renderToStaticMarkup(boundary.render())
}

/** Remplace `setState` d'une instance hors React (aucune file de mise à jour). */
function stubSetState(boundary: ErrorBoundary): void {
  boundary.setState = ((update: Partial<ErrorBoundaryState>) => {
    boundary.state = { ...boundary.state, ...update }
  }) as ErrorBoundary['setState']
}

describe('ErrorBoundary — contrat de la classe', () => {
  it('getDerivedStateFromError rend un état d’erreur', () => {
    const error = new Error('boom')
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ failed: true, error, report: null })
  })

  it('sans erreur : les enfants tels quels, sans aucun élément autour', () => {
    expect(renderToStaticMarkup(createElement(ErrorBoundary, { scope: 'modal' }, 'corps'))).toBe('corps')
    expect(
      renderToStaticMarkup(createElement(ErrorBoundary, { scope: 'root' }, createElement('span', { className: 'x' }, 'a')))
    ).toBe('<span class="x">a</span>')
    expect(renderToStaticMarkup(createElement(ErrorBoundary, { scope: 'viewer' }))).toBe('')
  })

  const ROOT: Record<Locale, { title: string; reload: string; copy: string }> = {
    fr: { title: 'COSINT a rencontré un problème', reload: 'Recharger la fenêtre', copy: 'Copier le détail' },
    en: { title: 'COSINT ran into a problem', reload: 'Reload window', copy: 'Copy details' },
    pl: { title: 'COSINT napotkał problem', reload: 'Przeładuj okno', copy: 'Kopiuj szczegóły' }
  }

  for (const locale of ['fr', 'en', 'pl'] as const) {
    it(`racine (${locale}) : écran d’alerte marqué pour le test de démarrage, Recharger et Copier traduits`, () => {
      setLocale(locale)
      const html = renderFailed({ scope: 'root', children: null }, failedState(new Error('Jean Dupont')))
      expect(html).toContain('data-crash-scope="root"')
      expect(html).toContain('role="alert"')
      expect(html).toContain(`>${ROOT[locale].title}</h1>`)
      expect(html).toContain(`>${ROOT[locale].reload}</button>`)
      expect(html).toContain(`>${ROOT[locale].copy}</button>`)
      expect(html).toContain(t('safety.crash.body'))
      expect(html).toContain(t('safety.crash.privacy'))
      // Le message d'erreur n'est jamais affiché (seulement copié, masqué, à la demande).
      expect(html).not.toContain('Jean')
    })
  }

  it('fenêtre (modal) : un encart avec « Copier le détail », sans bouton Fermer', () => {
    const html = renderFailed({ scope: 'modal' })
    expect(html).toContain('data-crash-scope="modal"')
    expect(html).toContain('Ce contenu n’a pas pu s’afficher')
    expect(html).toContain('>Copier le détail</button>')
    expect(html).not.toContain(`>${t('common.close')}</button>`)
    expect(html).not.toContain('data-crash-scope="root"')
  })

  it('visionneuse : petite fenêtre « Aperçu indisponible » avec le bouton Fermer (common.close)', () => {
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const html = renderFailed({ scope: 'viewer', onClose: () => undefined })
      expect(html).toContain('class="cm-modal-overlay" data-crash-scope="viewer"')
      expect(html).toContain('role="alertdialog" aria-modal="true"')
      expect(html).toContain(`>${t('safety.viewer.title')}</h2>`)
      expect(html).toContain(`>${t('common.close')}</button>`)
      expect(html).toContain(`>${t('safety.crash.copy')}</button>`)
    }
    setLocale('fr')
    expect(renderFailed({ scope: 'viewer' })).not.toContain('>Fermer</button>')
  })

  it('repli sur mesure (fallback) : rendu à la place du repli de la portée', () => {
    expect(renderFailed({ scope: 'node', fallback: createElement('i', null, 'repli') })).toBe('<i>repli</i>')
  })

  it('componentDidCatch garde un rapport masqué (pour « Copier le détail »)', () => {
    const boundary = new ErrorBoundary({ scope: 'node' })
    stubSetState(boundary)
    boundary.state = failedState()
    boundary.componentDidCatch(new TypeError("Cannot read properties of undefined (reading 'Jean Dupont')"), {
      componentStack: '\n    at EntityNode (C:\\Users\\Jean Dupont\\a.js:1:1)'
    })
    const report = boundary.state.report
    expect(report).not.toBeNull()
    expect(report?.kind).toBe('boundary')
    expect(report?.scope).toBe('node')
    expect(report?.stack).toContain('at EntityNode (<user>')
    expect(JSON.stringify(report)).not.toMatch(/Jean|Dupont/)
    expect(boundary.state.at).toBeGreaterThan(0)
  })
})

describe('ErrorBoundary — remise à zéro par resetKey', () => {
  it('règle : seulement une erreur déjà affichée, et une clé qui change', () => {
    expect(shouldResetBoundary(true, true, 'a', 'b')).toBe(true)
    expect(shouldResetBoundary(true, true, 'a', 'a')).toBe(false)
    expect(shouldResetBoundary(true, true, 5, 5)).toBe(false)
    expect(shouldResetBoundary(true, true, null, 'n1')).toBe(true)
    // Erreur survenue pendant la mise à jour même qui change la clé : pas de nouvel essai aussitôt.
    expect(shouldResetBoundary(false, true, 'a', 'b')).toBe(false)
    // Pas d'erreur : rien à effacer (les enfants ne sont jamais remontés).
    expect(shouldResetBoundary(false, false, 'a', 'b')).toBe(false)
  })

  it('instance : une clé différente efface l’erreur, la même valeur ne l’efface pas', () => {
    const boundary = new ErrorBoundary({ scope: 'node', resetKey: 2 })
    stubSetState(boundary)
    boundary.state = failedState()
    boundary.componentDidUpdate({ scope: 'node', resetKey: 2 }, failedState())
    expect(boundary.state.failed).toBe(true)
    boundary.componentDidUpdate({ scope: 'node', resetKey: 1 }, { failed: false, error: null, report: null, at: 0 })
    expect(boundary.state.failed).toBe(true)
    boundary.componentDidUpdate({ scope: 'node', resetKey: 1 }, failedState())
    expect(boundary.state).toEqual({ failed: false, error: null, report: null, at: 0 })
  })
})

describe('Modal — corps sous filet, rendu inchangé', () => {
  it('le corps est toujours <div class="cm-modal__body">corps</div>', () => {
    const html = renderToStaticMarkup(createElement(Modal, { title: 'X', onClose: () => undefined, children: 'corps' }))
    expect(html).toContain('<div class="cm-modal__body">corps</div>')
    expect(html).not.toContain('data-crash-scope')
  })
})

// ——— Nœuds ———

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  getNodesMap(doc)
  return { doc, localOrigin: { source: 'test' } } as unknown as BoardHandle
}

/** Note texte réelle, créée dans le document puis relue. */
function textNode(handle: BoardHandle, content: string): BoardNodeData {
  const id = createNode(handle, { kind: 'text', x: 0, y: 0, content }, 'alice')
  return yMapToNode(id, getNodesMap(handle.doc).get(id)!)
}

function field(label: string, value: string, kind: EntityField['kind'] = 'text'): EntityField {
  return { id: `f-${label}`, label, kind, value, updatedBy: 'alice', updatedAt: 0 }
}

function nodeProps(board: BoardNodeData, extra: Partial<CosintNodeProps> = {}): CosintNodeProps {
  return { id: board.id, data: { board }, selected: false, ...extra } as unknown as CosintNodeProps
}

function renderInBoard(handle: BoardHandle, element: ReactElement): string {
  const context = {
    handle,
    canEdit: true,
    customTypeMap: new Map(),
    updateNodeData: () => undefined,
    openEntityImageMenu: () => undefined
  } as unknown as BoardContextValue
  return renderToStaticMarkup(
    createElement(ReactFlowProvider, null, createElement(BoardContext.Provider, { value: context }, element))
  )
}

const KINDS = ['code', 'entity', 'file', 'group', 'image', 'link', 'source', 'text', 'timestamped']
const guarded = (kind: keyof typeof nodeTypes): GuardedNode => nodeTypes[kind] as unknown as GuardedNode

describe('nodeTypes — chaque type de nœud sous filet', () => {
  it('exactement les neuf types, chacun enveloppé (displayName « NodeGuard(<type>) »)', () => {
    expect(Object.keys(nodeTypes).sort()).toEqual(KINDS)
    for (const kind of Object.keys(nodeTypes) as Array<keyof typeof nodeTypes>) {
      expect((nodeTypes[kind] as { displayName?: string }).displayName).toBe(`NodeGuard(${kind})`)
    }
  })

  it('l’enveloppe n’a aucun hook : appelée hors de React, elle rend le filet du nœud (resetKey = updatedAt)', () => {
    const board = { ...textNode(makeHandle(), 'note'), updatedAt: 1234 }
    const element = guarded('text').type(nodeProps(board)) as ReactElement<ErrorBoundaryProps>
    expect(element.type).toBe(ErrorBoundary)
    expect(element.props.scope).toBe('node')
    expect(element.props.resetKey).toBe(1234)
    expect(element.props.fallback).toBeDefined()
    // Nœud mal formé, sans `board` : l'enveloppe elle-même ne plante pas.
    const broken = guarded('entity').type({ id: 'x', data: {} } as unknown as CosintNodeProps) as ReactElement<ErrorBoundaryProps>
    expect(broken.props.resetKey).toBeUndefined()
  })

  it('repli d’un nœud : « Élément illisible » (3 langues), infobulle, taille du nœud et les quatre poignées', () => {
    const board = textNode(makeHandle(), 'note')
    const element = guarded('text').type(nodeProps(board, { width: 240, height: 120 })) as ReactElement<ErrorBoundaryProps>
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const html = renderToStaticMarkup(createElement(ReactFlowProvider, null, renderFailedNode(element.props)))
      expect(html).toContain('data-crash-scope="node"')
      expect(html).toContain(`>${t('safety.node.unreadable')}</span>`)
      expect(html).toContain(`title="${t('safety.node.hint')}"`)
      expect(html).toContain('width:240px;height:120px;min-height:60px')
      for (const id of ['l', 't', 'r', 'b']) expect(html).toContain(`data-handleid="${id}"`)
      for (const side of ['left', 'top', 'right', 'bottom']) expect(html).toContain(`nd-handle nd-handle--${side}`)
    }
    expect(['fr', 'en', 'pl'].map((locale) => (setLocale(locale as Locale), t('safety.node.unreadable')))).toEqual([
      'Élément illisible',
      'Unreadable item',
      'Element nieczytelny'
    ])
  })

  it('repli d’un nœud aux dimensions illisibles : hauteur minimale seule', () => {
    const html = renderToStaticMarkup(
      createElement(ReactFlowProvider, null, createElement(NodeFallback, { width: 'abc', height: Number.NaN, selected: true }))
    )
    expect(html).toContain('style="min-height:60px"')
    expect(html).toContain('nd-shell nd-crash nd-shell--selected')
  })

  it('transparence : sans erreur, le HTML d’un nœud enveloppé est identique au composant seul', () => {
    const handle = makeHandle()
    const entity: BoardNodeData = {
      ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'Alex Martin' }, 'alice'),
      fields: [field('Plateforme', 'GitHub'), field('Pseudo', 'god'), field('Lien', 'https://github.com/god', 'url'), field('État', 'Confirmé')]
    }
    const direct = renderInBoard(handle, createElement(EntityNode, nodeProps(entity)))
    const wrapped = renderInBoard(handle, createElement(guarded('entity'), nodeProps(entity)))
    expect(direct).toContain('nd-entity')
    expect(wrapped).toBe(direct)

    const text = textNode(handle, '**gras**')
    expect(renderInBoard(handle, createElement(guarded('text'), nodeProps(text)))).toBe(
      renderInBoard(handle, createElement(TextNode, nodeProps(text)))
    )
  })
})

/** Repli rendu par le filet d'un nœud mis en état d'erreur. */
function renderFailedNode(props: ErrorBoundaryProps): ReactElement {
  const boundary = new ErrorBoundary(props)
  boundary.state = failedState()
  return boundary.render() as ReactElement
}

/** Source du renderer, fins de ligne normalisées. */
const rendererSource = (path: string): string =>
  readFileSync(join(__dirname, '../src/renderer/src', path), 'utf8').replace(/\r\n/g, '\n')

describe('filets posés — texte du source (aucun DOM de test pour les monter)', () => {
  const CLOSE_EFFECT = 'useEffect(() => () => useEntityLightbox.getState().close(), [])'

  it('visionneuse d’images : effet de fermeture dans l’enveloppe seulement, vue sous filet et sans key (piège 2)', () => {
    const text = rendererSource('components/board/EntityLightbox.tsx')
    expect(text.split(CLOSE_EFFECT)).toHaveLength(2)
    expect(text.indexOf(CLOSE_EFFECT)).toBeLessThan(text.indexOf('function EntityLightboxView('))
    expect(text).toMatch(/<ErrorBoundary scope="viewer" resetKey=\{nodeId\} onClose=\{close\}>\s*<EntityLightboxView \/>/)
  })

  it('visionneuse de fichiers, corps de Modal, racine (premier import compris)', () => {
    expect(rendererSource('components/board/FileViewer.tsx')).toContain('<ErrorBoundary scope="viewer" resetKey={nodeId} onClose={close}>')
    expect(rendererSource('components/common/Modal.tsx')).toMatch(
      /<div className="cm-modal__body">\s*(?:\{\/\*[^]*?\*\/\}\s*)?<ErrorBoundary scope="modal">\{children\}<\/ErrorBoundary>/
    )
    const main = rendererSource('main.tsx')
    expect(main.match(/^import .*$/m)?.[0]).toBe("import './lib/crashHandlersBoot'")
    expect(main).toMatch(/<ErrorBoundary scope="root">\s*<App \/>\s*<\/ErrorBoundary>/)
  })
})

describe('ErrorBoundary — envoi au journal', () => {
  const g = globalThis as { window?: unknown }
  afterEach(() => {
    delete g.window
  })

  it('componentDidCatch envoie un seul rapport « boundary » masqué par window.cosint.logRendererError', () => {
    const logRendererError = vi.fn((_report: unknown) => Promise.resolve(true))
    g.window = { cosint: { logRendererError } }
    const boundary = new ErrorBoundary({ scope: 'node' })
    stubSetState(boundary)
    boundary.componentDidCatch(new TypeError("unique-envoi-t0004 (reading 'Jean Dupont')"), { componentStack: '\n    at EntityNode' })
    expect(logRendererError).toHaveBeenCalledTimes(1)
    const report = logRendererError.mock.calls[0][0]
    expect(report).toMatchObject({ kind: 'boundary', scope: 'node' })
    expect(JSON.stringify(report)).not.toContain('Jean')
  })
})
