/**
 * T-0018 (L10, lot E) — interface du journal des recherches, en rendu statique
 * (react-dom/server, environnement node sans DOM) :
 *  - bouton de la barre du haut : présent avec la prop, absent sans elle (cas du visiteur) ;
 *  - lien « Journal » de l'indicateur des recherches : même règle ;
 *  - panneau : sous-titre « non probant », cible isolée dans un <bdi>, « Purger… » pour l'admin
 *    seulement, entrées « en conflit », ligne des entrées anciennes non affichées, bandeau
 *    d'information selon le réglage, ligne « purgé par », états écrits en texte ;
 *  - fenêtre d'export du .trace : case DÉCOCHÉE, ligne des entrées non affichées ;
 *  - filtres du panneau (fonctions pures).
 * Les réglages et les toasts sont factices (le rendu serveur de zustand lirait l'état initial).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

const h = vi.hoisted(() => ({
  settings: { lookupLogNoticeSeen: 0, setLookupLogNoticeSeen: (_version: number): void => undefined },
  toasts: { push: (_message: string, _kind?: string): void => undefined }
}))

vi.mock('@/store/settings', () => ({
  useSettings: (selector: (s: typeof h.settings) => unknown) => selector(h.settings)
}))
vi.mock('@/store/toasts', () => ({
  useToasts: (selector: (s: typeof h.toasts) => unknown) => selector(h.toasts)
}))

import { TopBar } from '@/components/board/TopBar'
import { TraceExportDialog } from '@/components/board/TraceExportDialog'
import { ModuleRunsIndicator } from '@/components/modules/ModuleRunsIndicator'
import {
  entryOutcomes,
  filterLookupRows,
  keyedLookupRows,
  LOOKUP_LOG_PAGE_SIZE,
  LookupLogPanel,
  LookupLogRow,
  lookupLogOperators,
  lookupStateCounts,
  type LookupLogPanelProps
} from '@/components/modules/LookupLogPanel'
import type { ModuleRunEntry } from '@/flow/useModuleRuns'
import {
  appendLookupLogEntry,
  LOOKUP_LOG_MAX_ENTRIES,
  LOOKUP_LOG_NOTICE_VERSION,
  purgeLookupLog,
  readLookupLog,
  type LookupLogView,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { getLookupLog, getMetaMap } from '@/sync/model'
import { setLocale, t } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

afterEach(() => {
  setLocale('fr')
  h.settings.lookupLogNoticeSeen = 0
})

const decode = (html: string): string =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

const noop = (): void => undefined

function entry(id: string, overrides: Partial<TraceLookupLogEntry> = {}): TraceLookupLogEntry {
  return {
    v: 1,
    id,
    at: 1_765_000_000_000,
    by: 'Bob',
    kind: 'username',
    target: 'alice_cible',
    durationMs: 4200,
    found: 2,
    added: 1,
    tools: [{ type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'ok', found: 2 }],
    ...overrides
  }
}

function docWith(entries: TraceLookupLogEntry[]): Y.Doc {
  const doc = new Y.Doc()
  for (const item of entries) expect(appendLookupLogEntry({ doc }, item)).toBe('ok')
  return doc
}

function renderPanel(doc: Y.Doc, props: Partial<LookupLogPanelProps> = {}): string {
  return decode(
    renderToStaticMarkup(
      createElement(LookupLogPanel, {
        handle: { doc },
        canManageSharing: false,
        author: 'Bob',
        hasNode: () => false,
        onLocate: noop,
        onExportCsv: noop,
        onExportMarkdown: noop,
        onClose: noop,
        ...props
      })
    )
  )
}

function renderTopBar(onOpenLookupLog?: () => void): string {
  return decode(
    renderToStaticMarkup(
      createElement(TopBar, {
        title: 'Tableau',
        onRename: noop,
        onBack: noop,
        onShare: noop,
        onExportTrace: noop,
        onExportPng: noop,
        onExportReport: noop,
        onImportCsv: noop,
        onExportCsvEntities: noop,
        onExportCsvEdges: noop,
        onOpenSettings: noop,
        accessMode: 'open',
        solo: true,
        canRename: true,
        connection: {
          status: 'connected',
          peerCount: 0,
          participantCount: 1,
          signaling: [],
          peers: [],
          lastError: null,
          webrtcBlocked: false
        },
        onOpenDiagnostics: noop,
        others: [],
        self: { name: 'Bob', color: '#336699', avatar: { type: 'initials', value: '' }, role: 'editor', status: 'available' },
        onToggleSearch: noop,
        searchActive: false,
        searchAvailable: true,
        onUndo: noop,
        onRedo: noop,
        canUndo: false,
        canRedo: false,
        ...(onOpenLookupLog ? { onOpenLookupLog } : {})
      })
    )
  )
}

const RUN: ModuleRunEntry = {
  key: 'k1',
  runId: 'r1',
  seedId: 'n1',
  target: 'alice_cible',
  kind: 'username',
  slugs: ['username_sites'],
  names: ['Pseudo'],
  state: 'running',
  addon: null,
  progress: null
}

describe('barre du haut : bouton du journal', () => {
  it('présent avec la prop (éditeur, admin), dans les trois langues', () => {
    for (const [locale, dict] of [
      ['fr', fr],
      ['en', en],
      ['pl', pl]
    ] as const) {
      setLocale(locale)
      const html = renderTopBar(noop)
      expect(html).toContain(`aria-label="${dict['journal.toolbar']}"`)
      expect(html).toContain(`title="${dict['journal.toolbar']}"`)
    }
  })

  it('absent sans la prop (visiteur) ; sans aria-pressed ni data-tut', () => {
    expect(renderTopBar()).not.toContain(t('journal.toolbar'))
    const html = renderTopBar(noop)
    const at = html.indexOf(`aria-label="${t('journal.toolbar')}"`)
    const start = html.lastIndexOf('<button', at)
    const button = html.slice(start, html.indexOf('</button>', at))
    expect(button).not.toContain('aria-pressed')
    expect(button).not.toContain('data-tut')
  })

  it('le bouton est placé avant l’état de connexion', () => {
    const html = renderTopBar(noop)
    expect(html.indexOf(`aria-label="${t('journal.toolbar')}"`)).toBeLessThan(html.indexOf('bd-status'))
  })
})

describe('indicateur des recherches : lien « Journal »', () => {
  it('présent avec la prop, cliquable (classe à pointer-events), absent sans elle', () => {
    const withLink = decode(renderToStaticMarkup(createElement(ModuleRunsIndicator, { runs: [RUN], onCancel: noop, onOpenLog: noop })))
    expect(withLink).toContain('bd-modrun__log')
    expect(withLink).toContain(t('journal.runsLink'))
    const without = decode(renderToStaticMarkup(createElement(ModuleRunsIndicator, { runs: [RUN], onCancel: noop })))
    expect(without).not.toContain('bd-modrun__log')
  })
})

describe('panneau du journal', () => {
  it('sous-titre permanent « non probant », dans les trois langues', () => {
    const doc = docWith([entry('a1')])
    for (const [locale, dict] of [
      ['fr', fr],
      ['en', en],
      ['pl', pl]
    ] as const) {
      setLocale(locale)
      const html = renderPanel(doc)
      expect(html).toContain(dict['journal.subtitle'])
      expect(html).toContain(dict['journal.title'])
    }
  })

  it('cible isolée dans un <bdi>, état écrit en texte, durée et compteurs', () => {
    const doc = docWith([entry('a1', { target: 'مرحبا_cible' })])
    const html = renderPanel(doc)
    expect(html).toMatch(/<bdi class="lj-target__text"[^>]*>مرحبا_cible<\/bdi>/)
    expect(html).toContain(`>${t('journal.state.ok')}<`)
    expect(html).toContain(t('journal.duration', { seconds: '4,2' }))
    expect(html).toContain(t('journal.lines.many', { count: 2 }))
    expect(html).toContain(t('journal.added.one', { count: 1 }))
    expect(html).toContain('aria-expanded="false"')
  })

  it('« Purger… » pour l’admin seulement', () => {
    const doc = docWith([entry('a1')])
    expect(renderPanel(doc, { canManageSharing: true })).toContain(t('journal.purge'))
    expect(renderPanel(doc, { canManageSharing: false })).not.toContain(t('journal.purge'))
  })

  it('copies différentes d’un même id : toutes affichées, « en conflit »', () => {
    const doc = new Y.Doc()
    getLookupLog(doc).push([
      { ...entry('dup', { target: 'fausse_cible' }), epoch: 0 },
      { ...entry('dup'), epoch: 0 }
    ])
    const html = renderPanel(doc)
    expect(html.split(`>${t('journal.conflict')}<`).length - 1).toBe(2)
    expect(html).toContain(t('journal.conflict.hint'))
    expect(html).toContain('fausse_cible')
    expect(html).toContain('alice_cible')
  })

  it('ligne « entrées anciennes non affichées » quand le plafond coupe ; affichage par pages', () => {
    const doc = new Y.Doc()
    const raw = Array.from({ length: LOOKUP_LOG_MAX_ENTRIES + 3 }, (_, i) => ({
      ...entry(`e${i}`, { at: 1_765_000_000_000 + i }),
      epoch: 0
    }))
    getLookupLog(doc).push(raw)
    const html = renderPanel(doc)
    expect(html).toContain(t('journal.omitted', { count: 3 }))
    expect(html.split('class="lj-entry"').length - 1).toBe(LOOKUP_LOG_PAGE_SIZE)
  })

  it('pas de ligne « non affichées » sans coupe', () => {
    const html = renderPanel(docWith([entry('a1')]))
    expect(html).not.toContain(t('journal.omitted', { count: 0 }).split(':')[0])
  })

  it('bandeau d’information tant que sa version n’a pas été validée', () => {
    const doc = docWith([entry('a1')])
    h.settings.lookupLogNoticeSeen = 0
    const first = renderPanel(doc)
    expect(first).toContain(t('journal.notice.body'))
    expect(first).toContain(t('journal.notice.ok'))
    h.settings.lookupLogNoticeSeen = LOOKUP_LOG_NOTICE_VERSION
    expect(renderPanel(doc)).not.toContain(t('journal.notice.body'))
  })

  it('journal vide : message dédié, ni barre de filtres ni exports actifs', () => {
    const html = renderPanel(new Y.Doc())
    expect(html).toContain(t('journal.empty'))
    expect(html).not.toContain('lj-toolbar')
    expect(html).toMatch(/<button type="button" class="cm-btn" disabled="">[^<]*CSV/)
  })

  it('la plus récente en premier', () => {
    const doc = docWith([entry('old', { at: 1_000, target: 'ancienne' }), entry('new', { at: 2_000, target: 'recente' })])
    const html = renderPanel(doc)
    expect(html.indexOf('recente')).toBeLessThan(html.indexOf('ancienne'))
  })

  it('« Montrer la fiche » seulement si la fiche de départ existe encore', () => {
    const doc = docWith([entry('a1', { seedId: 'n1' })])
    expect(renderPanel(doc, { hasNode: (id) => id === 'n1' })).toContain(`aria-label="${t('journal.locate')}"`)
    expect(renderPanel(doc, { hasNode: () => false })).not.toContain(`aria-label="${t('journal.locate')}"`)
  })

  it('marques « fichier analysé » et « importée »', () => {
    const doc = docWith([entry('a1', { fromFile: true, imported: true })])
    const html = renderPanel(doc)
    expect(html).toContain(t('journal.fromFile'))
    expect(html).toContain(t('journal.imported'))
  })

  it('ligne « Journal purgé par … » après une purge de l’admin', () => {
    const doc = docWith([entry('a1')])
    getMetaMap(doc).set('adminId', 'user-admin')
    expect(purgeLookupLog({ doc }, 'Alice')).toBe(1)
    const html = renderPanel(doc, { canManageSharing: true })
    expect(html).toContain(t('journal.empty'))
    expect(html).toMatch(new RegExp(t('journal.purgedRow', { by: 'Alice', date: 'X' }).split('X')[0]))
  })

  it('exports : libellés avec le nombre de lignes affichées', () => {
    const html = renderPanel(docWith([entry('a1'), entry('a2', { target: 'autre' })]))
    expect(html).toContain(t('journal.exportCsv', { count: 2 }))
    expect(html).toContain(t('journal.exportMd', { count: 2 }))
    expect(html).toContain(t('journal.shown', { shown: 2, total: 2 }))
  })
})

describe('filtres du panneau', () => {
  const doc = docWith([
    entry('a1', { by: 'Bob', target: 'alice_cible' }),
    entry('a2', {
      by: 'Zoé',
      target: 'bob_cible',
      kind: 'email',
      tools: [
        { type: 'module', slug: 'email_breach', version: '', outcome: 'blocked', reason: 'rate_limit', found: 0 },
        { type: 'module', slug: 'username_sites', version: '1.0.0', outcome: 'empty', found: 0 }
      ],
      found: 0,
      added: 0
    }),
    entry('a3', { by: 'Bob', target: 'charlie', tools: [{ type: 'addon', slug: 'addon_maigret', version: '0.4.1', outcome: 'error', reason: 'timeout', found: 0 }], found: 0, added: 0, runError: 'timeout' })
  ])
  const rows = keyedLookupRows(readLookupLog(doc))

  it('recherche libre : cible, opérateur, outil ; chaque mot doit apparaître', () => {
    const ids = (query: string): string[] => filterLookupRows(rows, { query, state: 'all', operator: '' }).map((r) => r.entry.id)
    expect(ids('ALICE')).toEqual(['a1'])
    expect(ids('zoé')).toEqual(['a2'])
    expect(ids('maigret')).toEqual(['a3'])
    expect(ids('bob charlie')).toEqual(['a3'])
    expect(ids('')).toEqual(['a1', 'a2', 'a3'])
  })

  it('état : au moins un outil dans cet état ; opérateur exact', () => {
    expect(filterLookupRows(rows, { query: '', state: 'blocked', operator: '' }).map((r) => r.entry.id)).toEqual(['a2'])
    expect(filterLookupRows(rows, { query: '', state: 'all', operator: 'Bob' }).map((r) => r.entry.id)).toEqual(['a1', 'a3'])
  })

  it('compteurs des puces, opérateurs triés, états distincts dans l’ordre fixe', () => {
    const counts = lookupStateCounts(rows, { query: '', operator: '' })
    expect(counts).toMatchObject({ all: 3, ok: 1, empty: 1, blocked: 1, error: 1, degraded: 0, cancelled: 0 })
    expect(lookupLogOperators(rows.map((r) => r.entry))).toEqual(['Bob', 'Zoé'])
    expect(entryOutcomes(rows[1].entry)).toEqual(['empty', 'blocked'])
  })

  it('clés d’affichage uniques pour les copies en conflit', () => {
    const view = [{ id: 'x' }, { id: 'x' }, { id: 'y' }] as unknown as LookupLogView[]
    expect(keyedLookupRows(view).map((r) => r.key)).toEqual(['x', 'x#2', 'y'])
  })

  it('ligne repliée : chaque état distinct écrit en texte', () => {
    const html = renderPanel(doc)
    expect(html).toContain(`>${t('journal.state.blocked')}<`)
    expect(html).toContain(`>${t('journal.state.error')}<`)
    expect(html).toContain(`>${t('journal.state.empty')}<`)
  })

  const renderRow = (view: LookupLogView, open: boolean): string =>
    decode(
      renderToStaticMarkup(
        createElement(
          'table',
          null,
          createElement(LookupLogRow, { rowKey: view.id, entry: view, open, locatable: false, onToggle: noop, onLocate: noop })
        )
      )
    )

  it('ligne dépliée : outils, version, raison de blocage traduite, erreur de la recherche', () => {
    const blocked = rows[1].entry
    const html = renderRow(blocked, true)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('class="lj-details"')
    expect(html).toContain(t('modules.blocked.rate_limit'))
    expect(html).toContain(' 1.0.0')
    const failed = renderRow(rows[2].entry, true)
    expect(failed).toContain(t('journal.runError'))
    expect(failed).toContain(t('modules.error.timeout'))
    expect(failed).toContain('addon_maigret')
    expect(renderRow(blocked, false)).not.toContain('lj-details')
  })

  it('code d’erreur inconnu (autre poste) : le code borné, jamais une clé brute', () => {
    const view = { ...rows[2].entry, runError: 'code-futur', tools: [{ ...rows[2].entry.tools[0], reason: 'code-futur' }] }
    const html = renderRow(view, true)
    expect(html).toContain('code-futur')
    expect(html).not.toContain('modules.error.')
  })
})

describe('export du .trace : case du journal', () => {
  it('case DÉCOCHÉE par défaut, avec le nombre de recherches', () => {
    const html = decode(renderToStaticMarkup(createElement(TraceExportDialog, { count: 7, omitted: 0, onConfirm: noop, onClose: noop })))
    const input = /<input type="checkbox"[^>]*\/?>/.exec(html)?.[0] ?? ''
    expect(input).not.toBe('')
    expect(input).not.toContain('checked')
    expect(html).toContain(t('journal.trace.include', { count: 7 }))
    expect(html).toContain(t('journal.trace.warning'))
    expect(html).toContain(t('journal.trace.title'))
    expect(html).not.toContain(t('journal.omitted', { count: 0 }).split(':')[0])
  })

  it('ligne « entrées anciennes non affichées » si omitted > 0', () => {
    const html = decode(renderToStaticMarkup(createElement(TraceExportDialog, { count: 5000, omitted: 12, onConfirm: noop, onClose: noop })))
    expect(html).toContain(t('journal.omitted', { count: 12 }))
  })
})

describe('panneau, relecture du 10/12 : focus, colonnes étroites, barre du haut, puce d’état', () => {
  /** Source d'un fichier du dépôt, fins de ligne normalisées. */
  const read = async (file: string): Promise<string> => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    return readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
  }
  /** Bloc `@…` qui commence par `head` (jusqu'à son « } » en colonne 0). */
  const block = (css: string, head: string): string => {
    const start = css.indexOf(`${head} {`)
    expect(start, head).toBeGreaterThan(0)
    return css.slice(start, css.indexOf('\n}', start))
  }

  it('focus rendu dans la fenêtre : l’élément voulu, sinon le cadre de la Modal, jamais <body>', async () => {
    const { refocusInPanel } = await import('@/components/modules/LookupLogPanel')
    const calls: string[] = []
    const el = (name: string, frame: unknown = null): HTMLElement =>
      ({
        focus: (options?: FocusOptions) => calls.push(`${name}:${options?.preventScroll === true}`),
        closest: (selector: string) => (selector === '.cm-modal' ? frame : null)
      }) as unknown as HTMLElement
    const inside = el('bouton', el('cadre'))
    // Journal vide (pas de recherche) ou purgé (« Purger… » désactivé) : le cadre, pas <body>.
    refocusInPanel(null, inside)
    expect(calls).toEqual(['cadre:true'])
    calls.length = 0
    refocusInPanel(el('recherche'), inside)
    expect(calls).toEqual(['recherche:true'])
  })

  it('« J’ai compris » et la fin de la confirmation de purge passent par ce repli', async () => {
    const source = await read('src/renderer/src/components/modules/LookupLogPanel.tsx')
    expect(source).toContain('refocusInPanel(searchRef.current, event.currentTarget)')
    expect(source).toContain(
      'refocusInPanel(purgeButton && !purgeButton.disabled ? purgeButton : searchRef.current, scrollRef.current)'
    )
    expect(source).toContain('<div className="lj-scroll" ref={scrollRef}>')
    expect(source).not.toContain('searchRef.current?.focus(')
  })

  it('« Réinitialiser les filtres » et « Afficher la suite » (dernière page) passent aussi par ce repli, avant le changement d’état', async () => {
    const source = await read('src/renderer/src/components/modules/LookupLogPanel.tsx')
    // Ces boutons sont démontés au rendu suivant : sans repli, le focus tomberait sur <body>.
    expect(source).toMatch(/refocusInPanel\(searchRef\.current, event\.currentTarget\)\s*resetFilters\(\)/)
    expect(source).not.toContain('onClick={resetFilters}')
    // « Afficher la suite » garde le focus tant qu'il reste une page après celle-ci.
    expect(source).toMatch(
      /if \(shown\.length - visible\.length <= LOOKUP_LOG_PAGE_SIZE\) \{\s*refocusInPanel\(searchRef\.current, event\.currentTarget\)\s*\}\s*setLimit\(/
    )
  })

  it('fenêtre compacte : Opérateur et Durée restent dans la grille à largeur nulle (la ligne dépliée couvre 6 colonnes)', async () => {
    const css = await read('src/renderer/src/components/modules/lookupLog.css')
    // Seuil à 900 px : entre 760 et 900 px, les six colonnes ne laissaient que 30 à 100 px à la Cible.
    const compact = block(css, '@container lj (max-width: 899px)')
    const hidden = /\.lj-col--operator,\s*\.lj-col--duration\s*\{([^}]*)\}/.exec(compact)?.[1] ?? ''
    expect(hidden).toMatch(/(^|\s)width: 0;/)
    expect(hidden).toMatch(/(^|\s)padding: 0;/)
    expect(hidden).toContain('visibility: hidden;')
    // `display: none` les sortirait de la grille : la ligne dépliée (colSpan) en rouvrirait deux sans largeur.
    expect(css).not.toMatch(/\.lj-col--(operator|duration)[^{]*\{[^}]*display:\s*none/)
    const heads = renderPanel(docWith([entry('a1')])).split('<th ').length - 1
    const row = decode(
      renderToStaticMarkup(
        createElement(
          'table',
          null,
          createElement(LookupLogRow, { rowKey: 'a1', entry: readLookupLog(docWith([entry('a1')]))[0], open: true, locatable: false, onToggle: noop, onLocate: noop })
        )
      )
    )
    expect(Number(/colspan="(\d+)"/i.exec(row)?.[1])).toBe(heads)
  })

  it('barre du haut, fenêtre étroite : le champ de recherche se réduit à sa loupe (@container, ≤ 109 px de large), l’état de connexion est raccourci (≤ 840 px), nom accessible gardé', async () => {
    const css = await read('src/renderer/src/components/board/board.css')
    // T-0038 : la loupe ne dépend plus de la largeur de la fenêtre (elle était à 760 px) mais de celle
    // du champ lui-même ; le plafond du libellé de connexion vient dès 840 px. Les autres paliers
    // (Partage, point de connexion) sont testés dans topBarNarrow.test.ts.
    const loupe = block(css, '@container (max-width: 109px)')
    expect(loupe).toMatch(/\.bd-topbar__search-label\s*\{\s*display: none;\s*\}/)
    const searchRule = /\n\.bd-topbar__search \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(searchRule).toContain('container-type: inline-size;')
    expect(Number(/min-width:\s*(\d+)px;/.exec(searchRule)?.[1])).toBeLessThanOrEqual(36)
    // Après les règles de base du libellé, qui l'écraseraient sinon.
    expect(css.indexOf('@container (max-width: 109px)')).toBeGreaterThan(css.indexOf('.bd-topbar__search-label {'))
    const narrow = block(css, '@media (max-width: 840px)')
    const narrowAt = css.indexOf('@media (max-width: 840px)')
    const rules = narrow.replace(/\/\*[\s\S]*?\*\//g, '')
    // Loupe centrée au plus étroit : bordures (2 × 1 px) + padding horizontal × 2 + loupe (14 px).
    const padX = Number(/padding:\s*0 (\d+)px;/.exec(searchRule)?.[1])
    expect(2 + 2 * padX + 14).toBe(Number(/min-width:\s*(\d+)px;/.exec(searchRule)?.[1]))
    // Libellé de l'état de connexion plafonné (4 autres membres ou plus, zoom 157 % : Paramètres
    // sortait de l'écran), par une règle qui l'emporte sur celle de base, placée plus bas.
    const status = /([^{}]*\.bd-status__label)\s*\{([^}]*)\}/.exec(rules)
    expect(Number(/max-width:\s*(\d+)px;/.exec(status?.[2] ?? '')?.[1])).toBeLessThanOrEqual(90)
    const base = '.bd-status--topbar .bd-status__label'
    const baseAt = css.indexOf(`\n${base} {`)
    expect(baseAt).toBeGreaterThan(0)
    const classes = (selector: string): number => (selector.match(/\.[\w-]+/g) ?? []).length
    expect(narrowAt > baseAt || classes(status?.[1] ?? '') > classes(base)).toBe(true)
    const html = renderTopBar(noop)
    const at = html.indexOf('bd-topbar__search')
    const button = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at))
    expect(button).toContain(`aria-label="${t('toolbar.search')}"`)
    expect(button).toContain('bd-topbar__search-label')
  })

  it('polonais : la puce « tous les états » dit « Wszystkie », le choix de l’opérateur garde « Wszyscy »', () => {
    setLocale('pl')
    const html = renderPanel(docWith([entry('a1', { by: 'Bob' }), entry('a2', { by: 'Zoé' })]))
    const at = html.indexOf('class="lj-chips"')
    const chips = html.slice(at, html.indexOf('</div>', at))
    expect(chips).toContain(pl['journal.filter.allStates'])
    expect(chips).not.toContain(pl['journal.filter.all'])
    const select = html.slice(html.indexOf('<select'), html.indexOf('</select>'))
    expect(select).toContain(`>${pl['journal.filter.all']}</option>`)
  })
})

// ————————————————————————————————————————————————————————————————————————————————
describe('BoardView : branchement du journal (lecture de la source)', () => {
  /** Code de BoardView.tsx, fins de ligne normalisées, SANS les commentaires : ils citent
   *  volontiers ce qu'il ne faut pas faire. */
  const boardCode = async (): Promise<string> => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    return readFileSync(resolve(__dirname, '..', 'src/renderer/src/flow/BoardView.tsx'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
  }
  const occurrences = (source: string, needle: string): number => source.split(needle).length - 1
  /** Le JSX d'un élément, de `<Nom` à la fin de sa balise ouvrante auto-fermante. */
  const element = (source: string, name: string): string => {
    const start = source.indexOf(`<${name}`)
    expect(start, name).toBeGreaterThan(0)
    return source.slice(start, source.indexOf('/>', start))
  }

  it('garde des rôles et veille des purges : avec l’identifiant du profil (un visiteur n’y passe pas pour un éditeur)', async () => {
    const code = await boardCode()
    expect(code).toContain('useEffect(() => installRoleGuard(handle, profile.userId), [handle, profile.userId])')
    expect(code).toContain('useEffect(() => watchLookupLogPurge(handle, profile.userId), [handle, profile.userId])')
    expect(occurrences(code, 'installRoleGuard(')).toBe(1)
    expect(occurrences(code, 'watchLookupLogPurge(')).toBe(1)
    expect(code).toContain('const role = useMyRole(handle, profile.userId)')
    expect(code).toContain("const canEdit = role !== 'visitor'")
  })

  it('visiteur (Q2) : ni bouton, ni lien, ni panneau, ni fenêtre du .trace ; rôle perdu en direct → tout se ferme', async () => {
    const code = await boardCode()
    expect(code).toContain('onOpenLookupLog={canEdit ? openLookupLog : undefined}')
    expect(code).toContain('onOpenLog={canEdit ? openLookupLog : undefined}')
    expect(code).toMatch(/\{lookupLogOpen && canEdit && \(\s*<LookupLogPanel\s/)
    expect(code).toMatch(/\{traceExport && canEdit && \(\s*<TraceExportDialog\s/)
    expect(code).toContain('const log = canEdit ? readLookupLogState(handle.doc) : null')
    expect(code).toContain('writeTrace(includeLookupLog && canEdit)')
    expect(code).toMatch(/if \(canEdit\) return\s*setLookupLogOpen\(false\)\s*setTraceExport\(null\)/)
  })

  it('chaque montage une seule fois : aucun second montage sans garde', async () => {
    const code = await boardCode()
    for (const needle of [
      '<LookupLogPanel',
      '<TraceExportDialog',
      'onOpenLookupLog=',
      'onOpenLog=',
      'readLookupLogState(',
      'setTraceExport({',
      'setLookupLogOpen(true)'
    ]) {
      expect(occurrences(code, needle), needle).toBe(1)
    }
  })

  it('« Montrer la fiche » (journal, frise) : repasse au canevas, PUIS centre la fiche', async () => {
    const code = await boardCode()
    // En vue Chronologie, React Flow reste monté sous la frise opaque : centrer sans changer
    // de vue ne montrerait rien.
    expect(code).toMatch(
      /const locateOnCanvas = useCallback\(\s*\(nodeId: string\) => \{\s*setView\('canvas'\)\s*requestAnimationFrame\(\(\) => locateNode\(nodeId\)\)\s*\},\s*\[locateNode\]\s*\)/
    )
    expect(element(code, 'LookupLogPanel')).toContain('onLocate={locateOnCanvas}')
    expect(element(code, 'TimelinePanel')).toContain('onLocate={locateOnCanvas}')
  })

  it('tableau SOLO sans admin déclaré : son utilisateur en devient l’admin, pile du Ctrl+Z vidée aussitôt', async () => {
    const code = await boardCode()
    expect(code).toMatch(
      /useEffect\(\(\) => \{\s*if \(!solo \|\| profile\.userId === '' \|\| readMeta\(handle\.doc\)\.adminId !== ''\) return\s*transferAdmin\(handle, profile\.userId\)\s*handle\.undo\.clear\(\)\s*\}, \[handle, profile\.userId, solo\]\)/
    )
    // Solo = ni code ni connexion : un tableau partagé n'est jamais concerné.
    expect(code).toContain('const solo = handle.shareCode === null && !handle.provider')
  })

  it('le geste lui-même : sans vider la pile, un Ctrl+Z rendrait `adminId` vide ; avec, la purge marche', async () => {
    const { initBoardMeta, transferAdmin } = await import('@/sync/boardOps')
    type Handle = Parameters<typeof transferAdmin>[0]
    /** Tableau d'avant la v1.4 : `adminId` vide ; Ctrl+Z réglé comme openBoard (origine locale). */
    const oldBoard = (): { doc: Y.Doc; handle: Handle; undo: Y.UndoManager } => {
      const doc = new Y.Doc()
      const localOrigin = { source: 'cosint-local' }
      const undo = new Y.UndoManager([getMetaMap(doc)], { trackedOrigins: new Set([localOrigin]), captureTimeout: 500 })
      const handle = { doc, localOrigin, undo } as unknown as Handle
      initBoardMeta(handle, 'Vieux', 'Bob', 'approval')
      undo.clear()
      expect(appendLookupLogEntry({ doc }, entry('e1'))).toBe('ok')
      return { doc, handle, undo }
    }

    const before = oldBoard()
    expect(getMetaMap(before.doc).get('adminId')).toBe('')
    expect(purgeLookupLog({ doc: before.doc }, 'Bob')).toBe(0)

    const withoutClear = oldBoard()
    transferAdmin(withoutClear.handle, 'u-bob')
    withoutClear.undo.undo()
    expect(getMetaMap(withoutClear.doc).get('adminId')).toBe('')

    const fixed = oldBoard()
    transferAdmin(fixed.handle, 'u-bob')
    fixed.undo.clear()
    fixed.undo.undo()
    expect(getMetaMap(fixed.doc).get('adminId')).toBe('u-bob')
    expect(purgeLookupLog({ doc: fixed.doc }, 'Bob')).toBe(1)
    expect(readLookupLog(fixed.doc)).toHaveLength(0)
  })
})
