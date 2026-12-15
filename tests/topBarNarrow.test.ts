/**
 * T-0038 — barre du haut : « Accueil » reste cliquable à fort zoom (110 → 173 %).
 *
 * Le défaut : `.bd-topbar__left` avait `min-width: 0`, alors que la droite (`min-width: max-content`)
 * ne rétrécit pas. Fenêtre minimale (1 024 px) à partir de 110 % de zoom, la gauche tombait à 0 px et
 * son contenu (overflow visible) passait SOUS le champ de recherche : un clic au centre d'« Accueil »
 * ouvrait la recherche. À 173 % avec 8 membres, la barre débordait même sans le journal.
 *
 * La mise en page se vérifie à l'écran (banc de mesure sur le vrai TopBar : 336 configurations de
 * zoom 100 → 173 %, 1 à 8 membres, fr/en/pl, deux vues, avec et sans journal) ; ici on fige les
 * règles qui la produisent, et ce qui garde le bouton Partage utilisable une fois réduit à son icône.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { TopBar } from '@/components/board/TopBar'
import { LOCALES, setLocale, t, type Locale } from '@/i18n'

const read = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const noop = (): void => undefined
const css = read('src/renderer/src/components/board/board.css')
const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '')

/** Bloc `@media (…)` qui commence par `head` (jusqu'à son « } » en colonne 0), sans commentaires. */
function media(width: number): string {
  const head = `@media (max-width: ${width}px) {`
  const start = css.indexOf(head)
  expect(start, head).toBeGreaterThan(0)
  return stripComments(css.slice(start, css.indexOf('\n}', start)))
}
/** Règle de base (hors @media) : texte entre accolades du sélecteur donné, sans commentaires. */
function base(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  expect(start, selector).toBeGreaterThan(0)
  return stripComments(css.slice(start, css.indexOf('}', start)))
}
const px = (rule: string, property: string): number => Number(new RegExp(`(^|[\\s;{])${property}:\\s*(\\d+)px;`).exec(rule)?.[2])

function renderBar(locale: Locale, extra: { solo?: boolean; others?: number; onOpenLookupLog?: () => void } = {}): string {
  setLocale(locale)
  const others = Array.from({ length: extra.others ?? 0 }, (_, i) => ({
    clientId: i + 10,
    user: { name: `Membre ${i}`, color: '#3a7', avatar: { type: 'initials', value: '' }, role: 'editor', status: 'available', userId: `u${i}` },
    cursor: null,
    selection: []
  }))
  return renderToStaticMarkup(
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
      accessMode: 'approval',
      solo: extra.solo ?? true,
      canRename: true,
      connection: { status: 'connected', peerCount: others.length, participantCount: others.length + 1, signaling: [], peers: [], lastError: null, webrtcBlocked: false },
      onOpenDiagnostics: noop,
      others: others as never,
      self: { name: 'Moi', color: '#a73', avatar: { type: 'initials', value: '' }, role: 'admin', status: 'available' },
      onToggleSearch: noop,
      searchActive: false,
      searchAvailable: true,
      onUndo: noop,
      onRedo: noop,
      canUndo: true,
      canRedo: false,
      onOpenLookupLog: extra.onOpenLookupLog
    })
  )
}

describe('T-0038 — barre du haut : la gauche garde sa largeur (Accueil toujours cliquable)', () => {
  afterEach(() => setLocale('fr'))

  it('la partie gauche a un plancher : Accueil + › + un bout de titre (plus de min-width: 0)', () => {
    const left = base('.bd-topbar__left')
    const floor = px(left, 'min-width')
    // Accueil (30 px) + chevron (13 px) + deux écarts de 4 px = 51 px ; en dessous, Accueil serait recouvert.
    expect(floor).toBeGreaterThanOrEqual(51 + 30)
    // Un plancher trop haut mangerait la place de la droite : les paliers ont été mesurés avec 96 px.
    expect(floor).toBeLessThanOrEqual(120)
    expect(left).toMatch(/flex:\s*1 1 0;/)
    // La droite ne rétrécit toujours pas : c'est le champ de recherche qui cède.
    expect(base('.bd-topbar__right')).toMatch(/min-width:\s*max-content;/)
    expect(base('.bd-topbar__search')).toMatch(/flex:\s*0 1 340px;/)
  })

  it('champ de recherche : il cède seul, jusqu’à sa loupe, et masque son libellé selon SA largeur (@container), pas celle de la fenêtre', () => {
    const rule = base('.bd-topbar__search')
    expect(px(rule, 'min-width')).toBe(34)
    // 34 px = bordures (2 × 1 px) + padding (2 × 9 px) + loupe (14 px) : la loupe reste centrée.
    expect(2 + 2 * Number(/padding:\s*0 (\d+)px;/.exec(rule)?.[1]) + 14).toBe(34)
    expect(rule).toContain('container-type: inline-size;')
    const query = /@container \(max-width: (\d+)px\) \{([^}]*\{[^}]*\})\s*\}/.exec(stripComments(css))
    expect(query, '@container du champ de recherche').not.toBeNull()
    // Seuil : loupe (14) + écart (8) + ~60 px de texte + padding (18) + bordures (2) ≈ 102 → 109 px.
    expect(Number(query?.[1])).toBeGreaterThanOrEqual(100)
    expect(Number(query?.[1])).toBeLessThanOrEqual(120)
    expect(query?.[2]).toMatch(/\.bd-topbar__search-label\s*\{\s*display: none;\s*\}/)
    // Plus de masquage du libellé par la largeur de la fenêtre (T-0018 le faisait à 760 px).
    expect(stripComments(css)).not.toMatch(/@media[^{]*\{\s*\.bd-topbar__search-label/)
  })

  it('paliers de la droite, du plus large au plus étroit : resserrée (840), Partage en icône (760), connexion en point (680)', () => {
    const at = (width: number): number => css.indexOf(`@media (max-width: ${width}px) {`)
    expect(at(840)).toBeGreaterThan(0)
    expect(at(840)).toBeLessThan(at(760))
    expect(at(760)).toBeLessThan(at(680))
    // 2) droite resserrée
    const tight = media(840)
    expect(tight).toMatch(/\.bd-topbar__right\s*\{\s*gap:\s*var\(--sp-1\);\s*\}/)
    expect(px(/\.bd-status\.bd-status--topbar \.bd-status__label\s*\{([^}]*)\}/.exec(tight)?.[1] ?? '', 'max-width')).toBeLessThanOrEqual(90)
    // 3) Partage : icône seule, étiquette cachée (jamais le bouton)
    const share = media(760)
    expect(share).toMatch(/\.bd-topbar \.bd-topbar__share\s*\{\s*padding:\s*6px;\s*\}/)
    expect(share).toMatch(/\.bd-topbar__share-label\s*\{\s*display: none;\s*\}/)
    // 4) connexion : le libellé disparaît, la pastille (point + aria-label) reste cliquable
    const dot = media(680)
    expect(dot).toMatch(/\.bd-status\.bd-status--topbar \.bd-status__label\s*\{\s*display: none;\s*\}/)
  })

  it('aucun palier ne cache un bouton : seuls des libellés disparaissent', () => {
    const containerBlock = stripComments(css.slice(css.indexOf('@container (max-width:'), css.indexOf('/* 2) La droite se resserre')))
    const blocks = [containerBlock, ...[840, 760, 680].map(media)]
    for (const rules of blocks) {
      // Règles les plus internes seulement (sans accolade dedans) : l'en-tête @media n'en fait pas partie.
      for (const [, selector] of rules.matchAll(/([^{}]+)\{[^{}]*display:\s*none;[^{}]*\}/g)) {
        // Seuls des libellés (`…-label`) peuvent être masqués, jamais un bouton ni son conteneur.
        expect(selector.trim()).toMatch(/[-_]label$/)
      }
    }
  })

  it('les règles des paliers viennent APRÈS les règles de base qu’elles écrasent', () => {
    const baseStatus = css.indexOf('\n.bd-status--topbar .bd-status__label {')
    expect(baseStatus).toBeGreaterThan(0)
    // Sélecteur à trois classes : l'emporte sur la règle de base (deux classes), où qu'il soit placé.
    expect(css).toMatch(/\.bd-status\.bd-status--topbar \.bd-status__label\s*\{/)
    // La règle de base de .bd-topbar__share n'existe pas : le palier 3 (deux classes) l'emporte sur .cm-btn.
    expect(css.indexOf('\n.bd-topbar__share {')).toBe(-1)
    expect(css.indexOf('@container (max-width:')).toBeGreaterThan(css.indexOf('\n.bd-topbar__search-label {'))
  })

  it('Partage réduit à son icône garde son nom accessible, identique au libellé, dans les trois langues', () => {
    for (const locale of LOCALES) {
      const html = renderBar(locale)
      const at = html.indexOf('bd-topbar__share')
      expect(at, locale).toBeGreaterThan(0)
      const button = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at))
      setLocale(locale)
      expect(button, locale).toContain(`aria-label="${t('toolbar.share')}"`)
      expect(button, locale).toContain(`title="${t('share.title')}"`)
      // Le libellé est dans un <span> à part (c'est lui que le palier masque), et l'ancrage du tutoriel reste.
      expect(button, locale).toContain(`<span class="bd-topbar__share-label">${t('toolbar.share')}</span>`)
      expect(button, locale).toContain('data-tut="share"')
    }
  })

  it('la pastille de connexion garde un nom accessible complet quand son libellé disparaît (solo et partagé)', () => {
    for (const locale of LOCALES) {
      setLocale(locale)
      const solo = renderBar(locale, { solo: true })
      expect(solo, locale).toContain(`aria-label="${t('status.solo')}"`)
      const shared = renderBar(locale, { solo: false, others: 3 })
      expect(shared, locale).toContain(`${t('status.connected', { count: 3 })} — ${t('status.openDiagnostics')}`)
    }
  })

  it('la barre garde le même ordre de contrôles (Accueil, titre, recherche, …, Partage, Export, Paramètres) avec ou sans journal', () => {
    const order = (html: string): number[] =>
      ['board.backHome', 'toolbar.search', 'toolbar.undo', 'status.solo', 'toolbar.share', 'toolbar.export', 'settings.title'].map((key) => {
        setLocale('fr')
        return html.indexOf(`aria-label="${t(key as never)}`)
      })
    for (const html of [renderBar('fr'), renderBar('fr', { onOpenLookupLog: noop })]) {
      const positions = order(html)
      expect(positions.every((p) => p > 0)).toBe(true)
      expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    }
  })
})
