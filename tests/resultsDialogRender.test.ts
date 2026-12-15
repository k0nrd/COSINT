/**
 * v2.0 (résultats soignés) — rendu de la fenêtre de résultats (HTML statique, sans
 * navigateur), d'après Main.dc.html : en-tête « god — 3 profils trouvés » et résumé sans
 * horodatage UTC, synthèse (photos du magasin du tableau, noms affichés), filtres d'état
 * et de catégorie traduits, cartes et liste avec le même contenu, badges « Confirmé /
 * À vérifier » en texte, AUCUN pourcentage ni « Confiance », repli « pas d'aperçu »,
 * lecture seule du visiteur, ligne déjà sur le tableau, pied de sélection, 500 lignes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Rendu « serveur » : zustand y lit l'état INITIAL d'un magasin, pas son état courant.
// Les deux magasins lus par la fenêtre sont donc servis par leur état COURANT (fiche
// ouverte, format choisi) ; le reste des modules est le vrai.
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
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { BoardNodeData, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import { getFilesMap } from '@/sync/model'
import { promotedNodeId, RESULT_LIST_MAX_ITEMS } from '@/lib/resultListModel'
import { BoardContext, type BoardContextValue } from '@/flow/BoardContext'
import { ResultsDialog, resultsSelectionLabel } from '@/components/modules/results/ResultsDialog'
import { resultListNotices } from '@/components/modules/results/ResultsCardBody'
import { useResultsDialog } from '@/store/resultsDialog'
import { useSettings, type ResultsViewMode } from '@/store/settings'
import { setLocale, t, tn } from '@/i18n'

const PHOTO_ALEX = 'h-alex-0000000001'
const PHOTO_ARCH = 'h-arch-0000000002'
const PNG = 'iVBORw0KGgo='

/** Fichier COMPLET dans le magasin du tableau (une métadonnée, un chunk). */
function putFile(doc: Y.Doc, hash: string, payload = PNG, mime = 'image/png'): void {
  const files = getFilesMap(doc)
  files.set(`m:${hash}`, { mime, chunkCount: 1, size: payload.length })
  files.set(`c:${hash}:0`, payload)
}

function row(id: string, site: string, extra: Partial<ModuleResultItem> = {}): ModuleResultItem {
  const url = `https://${site.toLowerCase().replace(/\s+/g, '')}.example/god`
  return { id, type: 'account_profile', title: url, site, url, confidence: 50, handle: 'god', ...extra }
}

const ITEMS: ModuleResultItem[] = [
  row('gh', 'GitHub', {
    status: 'confirmed',
    confidence: 70,
    category: 'tech',
    displayName: 'Alex Martin',
    bio: 'Développeur back-end. Surtout du Rust et du Go.',
    avatarHash: PHOTO_ALEX
  }),
  // Adresse de photo encore là (pas téléchargée) : elle ne doit JAMAIS finir dans la page.
  row('rd', 'Reddit', { status: 'unchecked', confidence: 45, category: 'social', imageUrl: 'https://cdn.example.org/rd.png' }),
  row('md', 'Mastodon', { status: 'confirmed', confidence: 55, category: 'social', displayName: 'Le Grand Architecte', avatarHash: PHOTO_ARCH })
]

const SUMMARY = '2026-11-22 11:18 UTC — 140 sites vérifiés sur 151 · 11 sans réponse claire'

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
      summary: SUMMARY,
      ...extra
    }
  }
}

const seed = (): BoardNodeData => ({ ...makeEntityNode({ entityType: 'username', x: 0, y: 0, title: 'god' }, 'alice'), id: 'seed' })

let doc: Y.Doc

function render(nodes: BoardNodeData[], mode: ResultsViewMode, canEdit = true): string {
  useSettings.setState({ resultsView: mode })
  useResultsDialog.setState({ nodeId: 'card' })
  const context = { canEdit, openExternal: () => undefined, handle: { doc } } as unknown as BoardContextValue
  return renderToStaticMarkup(
    createElement(
      BoardContext.Provider,
      { value: context },
      createElement(ResultsDialog, { nodes, onPromote: () => undefined, onLocate: () => undefined })
    )
  )
}
const count = (html: string, needle: string): number => html.split(needle).length - 1
/** Ordre d'apparition des lignes (attribut data-item-id). */
const order = (html: string): string[] => [...html.matchAll(/data-item-id="([^"]+)"/g)].map((match) => match[1])
/** Texte visible (balises retirées, entités de base décodées). */
const text = (html: string): string =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')

beforeEach(() => {
  setLocale('fr')
  doc = new Y.Doc()
  putFile(doc, PHOTO_ALEX)
})

describe('Fenêtre de résultats — rendu', () => {
  it('aucun pourcentage ni « Confiance » dans les deux formats', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS)], mode)
      expect(html).not.toContain('%')
      expect(html).not.toContain('Confiance')
      expect(html).not.toContain('Vérification')
    }
  })

  it('en-tête : outil, « god — 3 profils trouvés », résumé sans horodatage UTC suivi de la date locale', () => {
    const html = render([seed(), card(ITEMS)], 'cards')
    expect(html).toContain('aria-label="god — 3 profils trouvés"')
    // Cible isolée (<bdi>) : un pseudo écrit de droite à gauche ne déplace pas « — 3 ».
    expect(html).toContain('<bdi>god</bdi><span class="rs-title-rest"> — 3 profils trouvés</span>')
    // Fenêtre modale pour les lecteurs d'écran ; le cadre peut recevoir le focus.
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-label="god — 3 profils trouvés" tabindex="-1"/)
    // Texte complet en infobulle : une fenêtre basse ou étroite abrège l'outil et le résumé.
    expect(html).toContain('<div class="cm-modal__kicker" title="Recherche de pseudo multi-sites">Recherche de pseudo multi-sites</div>')
    expect(html).toMatch(/<div class="cm-modal__subtitle" title="140 sites vérifiés sur 151 · [^"]*">140 sites vérifiés sur 151 · 11 sans réponse claire · [^<]*2026[^<]*<\/div>/)
    expect(html).not.toContain('UTC —')
    // Graine supprimée : l'ancien titre de la fiche, sans « profils trouvés » collé derrière.
    const orphan = render([card(ITEMS)], 'cards')
    expect(orphan).toContain('aria-label="god — 3 comptes"')
    expect(orphan).not.toContain('profils trouvés')
    // Sans résumé : ce que le titre et l'outil (ligne du haut) ne disent pas déjà, accordé.
    const plain = render([seed(), card(ITEMS, { summary: undefined })], 'cards')
    expect(plain).toMatch(/cm-modal__subtitle" title="[^"]*">0 sur le tableau · [^<]*2026[^<]*<\/div>/)
    expect(plain).not.toContain('(s)')
    // Sans graine (titre sans nombre) : le nombre de lignes, au bon nombre.
    expect(render([card(ITEMS, { summary: undefined })], 'cards')).toMatch(/cm-modal__subtitle" title="[^"]*">3 lignes · 0 sur le tableau · /)
    expect(render([card(ITEMS.slice(0, 1), { summary: undefined })], 'cards')).toMatch(/cm-modal__subtitle" title="[^"]*">1 ligne · 0 sur le tableau · /)
  })

  it('badges « Confirmé » / « À vérifier » en texte, avec leur explication ; aucun badge sans contre-vérification', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS)], mode)
      expect(count(html, 'class="rs-pill rs-pill--confirmed"')).toBe(2)
      expect(count(html, 'class="rs-pill rs-pill--toCheck"')).toBe(1)
      expect(html).toMatch(/rs-pill--confirmed" title="La deuxième vérification a confirmé ce compte\.">Confirmé<span class="rs-sr"> — La deuxième/)
      expect(html).toMatch(/rs-pill--toCheck"[^>]*>À vérifier<span class="rs-sr">/)
      // Filtre d'état avec ses compteurs.
      expect(html).toContain('role="group" aria-label="État"')
      expect(text(html)).toMatch(/Tous\s+3/)
      expect(text(html)).toMatch(/Confirmés\s+2/)
      expect(text(html)).toMatch(/À vérifier\s+1/)
    }
    const bare = ITEMS.map(({ status: _status, ...rest }) => rest)
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(bare)], mode)
      expect(html).not.toContain('rs-pill--confirmed')
      expect(html).not.toContain('rs-pill--toCheck')
      expect(html).not.toContain('aria-label="État"')
    }
  })

  it('aperçu du profil (nom, @pseudo, présentation) ou repli « Le site ne donne pas d’aperçu du profil. »', () => {
    const withBare = [...ITEMS, row('st', 'Steam', { status: 'unchecked' })]
    const cards = render([seed(), card(withBare)], 'cards')
    expect(cards).toContain('Alex Martin')
    expect(cards).toContain('@god')
    expect(cards).toContain('Développeur back-end. Surtout du Rust et du Go.')
    expect(count(cards, 'Le site ne donne pas d’aperçu du profil.')).toBe(1)
    expect(cards).toContain('github.example/god')
    expect(cards).toContain('Ouvrir le profil')
    expect(cards).toContain('aria-label="Copier le lien — GitHub"')
    const list = render([seed(), card(withBare)], 'list')
    expect(text(list).match(/@god\s+·\s+pas d’aperçu/g)).toHaveLength(1)
    expect(list).toContain('>Ouvrir<')
  })

  it('une ligne dont le site a donné SEULEMENT une photo (adresse en attente ou bannière rangée) n’affiche jamais « pas d’aperçu » (P6)', () => {
    const photoOnly = [
      ITEMS[0],
      row('url', 'Reddit', { status: 'unchecked', imageUrl: 'https://cdn.example.org/rd.png' }),
      row('ban', 'Steam', { status: 'confirmed', bannerHash: 'h-banner-000000003' })
    ]
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(photoOnly)], mode)
      expect(html, mode).not.toContain('Le site ne donne pas d’aperçu du profil.')
      expect(html, mode).not.toContain('pas d’aperçu')
      expect(html, mode).not.toContain('rs-avatar--empty')
      // Le nom principal retombe sur le @pseudo, l'avatar sur les initiales.
      expect(text(html).match(/@\s*god/g)!.length, mode).toBeGreaterThanOrEqual(2)
      expect(html, mode).not.toContain('cdn.example.org')
    }
  })

  it('autres champs d’un compte (outil comme Maigret) : visibles, « libellé : valeur » à la ponctuation de la langue', () => {
    const withExtras = [row('mg', 'Gitlab', { extras: [{ label: 'Pays', value: 'FR' }], displayName: 'Alex' })]
    for (const mode of ['cards', 'list'] as const) expect(render([seed(), card(withExtras)], mode)).toContain('Pays : FR')
    setLocale('en')
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(withExtras)], mode)
      expect(html).toContain('Pays: FR')
      expect(html).not.toContain('Pays : FR')
    }
  })

  it('photos : lues dans le magasin du tableau par hash ; initiales sinon ; jamais l’adresse distante', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS)], mode)
      // Avatar de la carte (46 px) ou de la ligne (28 px) ET pastille de la synthèse.
      const size = mode === 'cards' ? 'lg' : 'sm'
      expect(html).toMatch(new RegExp(`class="rs-avatar rs-avatar--${size} rs-hue-\\d" aria-hidden="true"><img src="data:image/png;base64,${PNG}"`))
      expect(html).toMatch(new RegExp(`class="rs-face rs-hue-\\d" title="GitHub"><img src="data:image/png;base64,${PNG}"`))
      expect(html).toContain('loading="lazy"')
      // Photo de Mastodon pas encore arrivée : initiales sur une teinte stable.
      expect(html).toMatch(/rs-avatar[^"]* rs-hue-\d"[^>]*>LA</)
      expect(html).not.toContain('cdn.example.org')
      expect(html).not.toMatch(/src="https?:/)
    }
    // Un hash qui désigne autre chose qu'une image (un PDF) n'est jamais passé à <img>.
    doc = new Y.Doc()
    putFile(doc, PHOTO_ALEX, 'JVBERi0x', 'application/pdf')
    expect(render([seed(), card(ITEMS)], 'cards')).not.toContain('data:application/pdf')
  })

  it('synthèse : photos de profil trouvées et noms affichés (boutons qui filtrent)', () => {
    const html = render([seed(), card(ITEMS)], 'cards')
    expect(html).toContain('<section class="rs-synth" aria-label="Synthèse">')
    expect(html).toContain('Photos de profil trouvées <span class="rs-synth__count">(2)</span>')
    expect(html).toContain('Noms affichés <span class="rs-synth__count">(2)</span>')
    // Nom long coupé par « … » : le nom complet reste lisible en infobulle.
    expect(html).toContain('title="Alex Martin" aria-label="Filtrer sur « Alex Martin »"')
    expect(html).toContain('aria-label="Filtrer sur « Le Grand Architecte »"')
    // Sans photo ni nom : pas de bande.
    const bare = ITEMS.map(({ displayName: _d, avatarHash: _a, ...rest }) => rest)
    expect(render([seed(), card(bare)], 'cards')).not.toContain('rs-synth')
  })

  it('barre : puces de catégorie traduites, tri « Catégorie » par défaut, bascule Cartes / Liste (jamais « Tableau »)', () => {
    const html = render([seed(), card(ITEMS)], 'cards')
    expect(html).toContain('role="toolbar" aria-label="Filtres et affichage"')
    expect(html).toContain('placeholder="Site, nom…"')
    expect(html).toContain('role="group" aria-label="Catégorie"')
    expect(text(html)).toMatch(/Toutes\s+3/)
    expect(text(html)).toMatch(/Réseaux sociaux\s+2/)
    expect(text(html)).toMatch(/Tech\s+1/)
    expect(html).toContain('<option value="category" selected="">Catégorie</option>')
    expect(html).toContain('<option value="site">Site</option>')
    expect(html).toContain('<option value="state">État</option>')
    expect(html).toContain('Masquer les lignes déjà sur le tableau')
    // Libellé dans un <span> (icône seule à l'écran en fenêtre étroite, nom accessible gardé).
    expect(html).toMatch(/aria-pressed="true"[^>]*>(<svg.*?<\/svg>)?<span class="rs-seg__label">Cartes</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>(<svg.*?<\/svg>)?<span class="rs-seg__label">Liste</)
    expect(html).not.toMatch(/aria-pressed="(true|false)"[^>]*>(<svg.*?<\/svg>)?(<span[^>]*>)?Tableau/)
    expect(html).toContain('<ul class="rs-cards">')
    expect(html).not.toContain('rs-table')
    const list = render([seed(), card(ITEMS)], 'list')
    expect(list).toMatch(/aria-pressed="true"[^>]*>(<svg.*?<\/svg>)?<span class="rs-seg__label">Liste</)
    expect(list).toContain('<table class="rs-table">')
    expect(list).not.toContain('rs-cards')
    for (const header of ['Site', 'Profil', 'Catégorie', 'État', 'Lien']) expect(list).toContain(`>${header}</th>`)
  })

  it('les deux formats montrent les mêmes lignes dans le même ordre (Catégorie : Réseaux sociaux, puis Tech)', () => {
    const cards = render([seed(), card(ITEMS)], 'cards')
    const list = render([seed(), card(ITEMS)], 'list')
    expect(order(cards)).toEqual(['md', 'rd', 'gh'])
    expect(order(list)).toEqual(['md', 'rd', 'gh'])
    // Catégorie dans l'en-tête de carte, traduite.
    expect(cards).toContain('· Réseaux sociaux')
  })

  it('éditeur : une case « Sur le tableau » par ligne disponible, pied « Tout sélectionner » / « Sortir la sélection »', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS)], mode)
      // Une case par ligne + « masquer ».
      expect(count(html, 'type="checkbox"')).toBe(4)
      expect(html).toContain('aria-label="Sélectionner pour sortir sur le tableau — Reddit"')
      expect(html).toContain('Aucun profil sélectionné')
      expect(html).toContain('Tout sélectionner')
      expect(html).toMatch(/<button type="button" class="rs-btn rs-btn--primary" disabled="">Sortir la sélection sur le tableau<\/button>/)
      // v2.0 (T-0018, C16) : export de toute la liste, réservé aux éditeurs (Q15).
      expect(count(html, `>${t('journal.results.exportCsv')}</button>`)).toBe(1)
      expect(count(html, `>${t('journal.results.exportMd')}</button>`)).toBe(1)
    }
    expect(render([seed(), card(ITEMS)], 'cards')).toContain('>Sur le tableau</label>')
  })

  it('libellé du pied : « 2 profils sélectionnés », pluriels, et « lignes » pour un autre type de liste', () => {
    expect(resultsSelectionLabel(0, true)).toBe('Aucun profil sélectionné')
    expect(resultsSelectionLabel(1, true)).toBe('1 profil sélectionné')
    expect(resultsSelectionLabel(2, true)).toBe('2 profils sélectionnés')
    expect(resultsSelectionLabel(0, false)).toBe('Aucune ligne sélectionnée')
    expect(resultsSelectionLabel(3, false)).toBe('3 lignes sélectionnées')
    setLocale('pl')
    expect(resultsSelectionLabel(5, true)).toBe('5 profili wybranych')
  })

  it('visiteur : ni case de ligne, ni sortie, ni « Tout sélectionner » ; il consulte tout le reste', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS)], mode, false)
      expect(count(html, 'type="checkbox"')).toBe(1)
      expect(html).not.toContain('Sortir sur le tableau')
      expect(html).not.toContain('Sortir la sélection')
      expect(html).not.toContain('Tout sélectionner')
      expect(html).not.toContain('profil sélectionné')
      // Ni export CSV ni export Markdown de la liste (C16, Q15) : ces boutons ne doivent pas sortir
      // du bloc réservé aux éditeurs.
      expect(html).not.toContain(t('journal.results.exportCsv'))
      expect(html).not.toContain(t('journal.results.exportMd'))
      expect(html).toContain('Lecture seule')
      expect(html).toContain('https://github.example/god')
      expect(html).toContain('aria-label="État"')
      expect(html).toContain('aria-label="Format d’affichage"')
    }
  })

  it('ligne déjà sur le tableau : « Déjà sur le tableau » et le bouton pour la voir, pas de case', () => {
    const onBoard: BoardNodeData = { ...makeEntityNode({ entityType: 'account_profile', x: 0, y: 0, title: 'x' }, 'a'), id: promotedNodeId('gh') }
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS), onBoard], mode)
      expect(count(html, 'Déjà sur le tableau')).toBe(1)
      expect(count(html, 'aria-label="Voir sur le tableau — GitHub"')).toBe(1)
      expect(html).not.toContain('aria-label="Sélectionner pour sortir sur le tableau — GitHub"')
      expect(count(html, 'type="checkbox"')).toBe(3)
    }
  })

  it('liste d’un autre type : colonne « Détails », titre « résultats », libellés « lignes »', () => {
    const generic = [
      { id: 'a', type: 'domain_name', title: 'exemple.invalid', site: 'Annuaire', url: '', confidence: null, extras: [{ label: 'Registrar', value: 'X' }] }
    ]
    const html = render([seed(), card(generic, { type: 'domain_name', summary: undefined })], 'list')
    expect(html).toContain('aria-label="god — 1 résultat"')
    expect(html).toContain('>Détails</th>')
    expect(html).not.toContain('>Profil</th>')
    expect(html).toContain('Registrar : X')
    expect(html).toContain('Aucune ligne sélectionnée')
    expect(html).toContain('Pas de lien')
  })

  it('avis (tronquée, non conservées, partielle), liste vide', () => {
    for (const mode of ['cards', 'list'] as const) {
      const html = render([seed(), card(ITEMS, { truncated: 12, dropped: 3, partial: true })], mode)
      expect(count(html, 'class="rs-notice"')).toBe(3)
      expect(html).toContain('12 résultats de plus')
      expect(html).toContain('3 lignes non conservées')
      expect(html).not.toContain('(s)')
      expect(html).toContain('Dernière recherche interrompue')
      expect(render([seed(), card([])], mode)).toContain('Cette liste est vide.')
    }
  })

  it('avis accordés au nombre (P6) : singulier, pluriel, polonais', () => {
    const notices = (truncated: number, dropped: number): string[] =>
      resultListNotices({ truncated, dropped, partial: false })
    expect(notices(1, 1)).toEqual([
      'L’outil a trouvé 1 résultat de plus, non transmis (limite par module).',
      `1 ligne non conservée : la liste est limitée à ${RESULT_LIST_MAX_ITEMS} lignes.`
    ])
    expect(notices(2, 2).join(' ')).toContain('2 résultats de plus')
    expect(notices(2, 2).join(' ')).toContain('2 lignes non conservées')
    setLocale('en')
    expect(notices(1, 1).join(' ')).toContain('1 more result that was not passed on')
    expect(notices(3, 3).join(' ')).toContain('3 rows not kept')
    setLocale('pl')
    expect(notices(1, 1).join(' ')).toContain('1 wynik, którego')
    expect(notices(2, 2).join(' ')).toContain('2 wyniki, których')
    expect(notices(5, 5).join(' ')).toContain('5 wyników, których')
    expect(notices(1, 1).join(' ')).toContain('Nie zachowano 1 wiersza')
    expect(notices(5, 5).join(' ')).toContain('Nie zachowano 5 wierszy')
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      // Jamais « résultat(s) », « conservée(s) », « wynik(ów) ».
      for (const n of [1, 2, 5, 22]) expect(notices(n, n).join(' ')).not.toMatch(/\p{L}\((s|ów)\)/u)
    }
    setLocale('fr')
  })

  it('outil sans aucun aperçu (Sherlock, liste ancienne) : ni avatar vide ni « le site ne donne pas d’aperçu » répété', () => {
    const sherlock = ['GitHub', 'Reddit', 'Steam'].map((site, i) =>
      row(`s${i}`, site, { status: i === 1 ? 'unchecked' : 'confirmed' })
    )
    const cards = render([seed(), card(sherlock, { slug: 'addon_sherlock', tool: 'Sherlock', summary: undefined })], 'cards')
    expect(cards).not.toContain('Le site ne donne pas d’aperçu du profil.')
    expect(cards).not.toContain('rs-avatar--empty')
    expect(count(cards, 'class="rs-card__handle rs-card__handle--lone cm-mono"')).toBe(3)
    expect(text(cards).match(/@\s*god/g)).toHaveLength(3)
    expect(cards).not.toContain('rs-synth')
    const list = render([seed(), card(sherlock, { slug: 'addon_sherlock', tool: 'Sherlock', summary: undefined })], 'list')
    expect(list).not.toContain('pas d’aperçu')
    // Liste ancienne : ni pseudo ni aperçu → la carte n'a pas de bloc vide.
    const old = render([seed(), card([{ id: 'o', type: 'account_profile', title: 'https://old.example/u', site: 'Old', url: 'https://old.example/u', confidence: 60 }], { summary: undefined })], 'cards')
    expect(old).not.toContain('rs-card__who')
    expect(old).not.toContain('Le site ne donne pas')
    // …et sa ligne de liste n'a pas de colonne « Profil » vide : l'adresse du profil.
    const oldList = render([seed(), card([{ id: 'o', type: 'account_profile', title: 'https://old.example/u', site: 'Old', url: 'https://old.example/u', confidence: 60 }], { summary: undefined })], 'list')
    expect(oldList).toMatch(/class="rs-profile__sub" title="https:\/\/old\.example\/u">old\.example\/u</)
    // Dès qu'une ligne a un aperçu, le repli de la maquette revient pour les autres.
    expect(render([seed(), card([...ITEMS, row('st', 'Steam')])], 'cards')).toContain('Le site ne donne pas d’aperçu du profil.')
  })

  it('textes accordés au nombre (fr / en / pl) : sélection masquée, « + N autres », lignes ; bouton distinct de « Tout désélectionner »', () => {
    expect(tn('modules.results.hiddenSelectionCount', 1)).toBe(
      '1 ligne sélectionnée n’est pas affichée (recherche ou filtre) : elle serait sortie aussi.'
    )
    expect(tn('modules.results.hiddenSelectionCount', 3)).toMatch(/^3 lignes sélectionnées ne sont pas affichées/)
    expect(tn('modules.results.moreRows', 1)).toBe('+ 1 autre')
    expect(tn('modules.results.moreRows', 4)).toBe('+ 4 autres')
    expect(tn('modules.results.rowsCount', 0)).toBe('0 ligne')
    expect(t('modules.results.clearAllSelection')).not.toBe(t('modules.results.unselectAllShown'))
    setLocale('en')
    expect(tn('modules.results.hiddenSelectionCount', 1)).toMatch(/^1 selected row is not shown/)
    expect(tn('modules.results.rowsCount', 2)).toBe('2 rows')
    expect(t('modules.results.clearAllSelection')).not.toBe(t('modules.results.unselectAllShown'))
    setLocale('pl')
    expect(tn('modules.results.hiddenSelectionCount', 2)).toMatch(/^2 zaznaczone wiersze nie są widoczne/)
    expect(tn('modules.results.hiddenSelectionCount', 5)).toMatch(/^5 zaznaczonych wierszy nie jest widocznych/)
    expect(tn('modules.results.rowsCount', 22)).toBe('22 wiersze')
    expect(tn('modules.results.rowsCount', 25)).toBe('25 wierszy')
    expect(t('modules.results.clearAllSelection')).not.toBe(t('modules.results.unselectAllShown'))
  })

  it('500 lignes : les deux formats sont rendus en entier, sans abonnement par ligne, en un temps borné', () => {
    const cats = ['social', 'tech', 'gaming', 'hobby', 'music']
    const big = Array.from({ length: 500 }, (_, i) =>
      row(`i${i}`, `Site${i}`, {
        status: i % 4 === 0 ? 'unchecked' : 'confirmed',
        category: cats[i % 5],
        ...(i % 3 === 0 ? { displayName: `Nom ${i}`, bio: 'Présentation du profil.', avatarHash: i % 6 === 0 ? PHOTO_ALEX : `h-photo-${String(i).padStart(9, '0')}` } : {})
      })
    )
    const observe = vi.spyOn(getFilesMap(doc), 'observe')
    for (const mode of ['cards', 'list'] as const) {
      const start = performance.now()
      const html = render([seed(), card(big)], mode)
      const elapsed = performance.now() - start
      expect(order(html)).toHaveLength(500)
      expect(html).not.toContain('%')
      // Borne très large (machine lente) ; mesure réelle consignée dans le journal du lot.
      expect(elapsed).toBeLessThan(5000)
    }
    // Rendu statique : aucun effet, donc aucun abonnement ; en vrai, UN seul (useFileDataUrls.test).
    expect(observe).not.toHaveBeenCalled()
  })

  it('fenêtre fermée ou fiche disparue : rien n’est rendu', () => {
    useResultsDialog.setState({ nodeId: null })
    const context = { canEdit: true, openExternal: () => undefined, handle: { doc } } as unknown as BoardContextValue
    const closed = renderToStaticMarkup(
      createElement(
        BoardContext.Provider,
        { value: context },
        createElement(ResultsDialog, { nodes: [card(ITEMS)], onPromote: () => undefined, onLocate: () => undefined })
      )
    )
    expect(closed).toBe('')
    expect(render([], 'cards')).toBe('')
  })
})
