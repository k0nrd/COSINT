/**
 * v2.0 (P6, corrections d'intégration du lot « résultats soignés ») :
 *  1. « Ranger » : une fiche entité jamais affichée est estimée d'après ce qu'elle montre
 *     (bannière, photo de profil, présentation…), pas « hauteur stockée + 40 » ;
 *  2. une fiche de compte posée AVANT l'arrivée de sa photo réserve la place du pire cas
 *     (photo large → bannière, +72 px) : la photo ne la fait jamais chevaucher sa voisine ;
 *  3. la visionneuse rend le focus à l'élément qui l'a ouverte ;
 *  4. nettoyage i18n : plus d'ancres de lots, plus de clés « modules.results.* » mortes.
 *
 * Tests PURS. Rapports INVENTÉS (aucun vrai site, aucune requête).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getEdgesMap, getNodesMap, readAllNodes } from '@/sync/model'
import { createGraph } from '@/sync/boardOps'
import { moduleRunsInternals, type ModuleRunInternal, type ModuleRunsOwner } from '@/flow/useModuleRuns'
import { ENTITY_NODE_EXTRA, entityNodeParts } from '@/lib/entityNodeLayout'
import type { LookupReport, ModuleFinding } from '@shared/cosintModules'
import type { BoardNodeData, EntityImage, ModuleResultItem, ModuleResultList } from '@/types'
import { makeEntityNode } from '@/sync/boardOps'
import * as moduleResults from '@/lib/moduleResults'
import { estimateEntityCardHeight, moduleResultsToGraph, placeCreated } from '@/lib/moduleResults'
import { makeResultsCard, planModuleRun, promoteResultItems } from '@/lib/resultLists'
import { resultsCardHeight } from '@/lib/resultListModel'
import { unmeasuredNodeHeight } from '@/flow/useAutoArrange'
import { boardNodeSelector, lightboxFocusReturnTarget } from '@/components/board/EntityLightbox'
import { isPlaceholderImageUrl } from '@shared/profilePreview'
import { photoCandidates } from '@shared/profilePhotos'
import { addonById } from '@shared/addonCatalog'
import { runAddonParser } from '@shared/addonParsers'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'
import { setLocale } from '@/i18n'

beforeEach(() => setLocale('fr'))

const HANDLE = 'god'
const SLUG = 'username_sites'
const siteUrl = (i: number): string => `https://site${String(i).padStart(3, '0')}.example/${HANDLE}`
const siteName = (i: number): string => `Site ${String(i).padStart(3, '0')}`
const photoUrl = (i: number): string => `https://img.site${String(i).padStart(3, '0')}.example/avatar.png`

function finding(i: number, field: string, value: string): ModuleFinding {
  return {
    site: siteName(i),
    url: siteUrl(i),
    field,
    value,
    confidence: 0.7,
    source: `${SLUG}@1.1.0`,
    fetchedAt: '2026-11-22T14:02:00Z',
    verification: 'confirmed'
  }
}

/** `count` sites trouvés, chacun avec un nom affiché, une présentation et une adresse de photo. */
function usernameReport(count: number): LookupReport {
  const findings: ModuleFinding[] = []
  for (let i = 1; i <= count; i++) {
    findings.push(finding(i, 'profile_url', siteUrl(i)), finding(i, 'site_category', 'social'))
  }
  for (let i = 1; i <= count; i++) {
    findings.push(
      finding(i, 'profile_display_name', `Personne ${i}`),
      finding(i, 'profile_bio', 'Présentation inventée assez longue pour tenir sur deux lignes au moins.'),
      finding(i, 'profile_image_url', photoUrl(i))
    )
  }
  return {
    target: { kind: 'username', value: HANDLE },
    runId: 'run-p6',
    durationS: 2,
    totalFindings: findings.length,
    outcomes: [{ slug: SLUG, version: '1.1.0', status: 'ok', durationS: 2, error: null, blockedReason: null, findings }]
  }
}

const seedNode = (): BoardNodeData => makeEntityNode({ entityType: 'username', x: 100, y: 100, title: HANDLE }, 'alice')

/** Hauteur de la fiche une fois sa photo arrivée sous la forme `display` (comme lib/profilePhotoPlan). */
function heightWithPhoto(node: BoardNodeData, display: 'avatar' | 'banner'): number {
  const images: EntityImage[] = [{ hash: 'PhotoHashPPPPPPPPPPPPP', display }, ...(node.images ?? [])]
  return estimateEntityCardHeight({ ...node, images })
}

type Rect = { id: string; x: number; y: number; width: number; height: number }
/** Écart gardé entre les nœuds posés (PLACE_GAP de lib/moduleResults). */
const PLACE_GAP = 40
/** Deux rectangles plus proches que l'écart de placement (ou qui se recouvrent). */
const crowds = (a: Rect, b: Rect): boolean =>
  a.x - PLACE_GAP < b.x + b.width &&
  b.x < a.x + a.width + PLACE_GAP &&
  a.y - PLACE_GAP < b.y + b.height &&
  b.y < a.y + a.height + PLACE_GAP

/** Aucune paire de rectangles ne se recouvre ni ne perd l'écart de placement (message lisible en cas d'échec). */
function expectNoOverlap(rects: Rect[]): void {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(crowds(rects[i], rects[j]), `${rects[i].id} / ${rects[j].id}`).toBe(false)
    }
  }
}

describe('« Ranger » : hauteur d’un nœud jamais mesuré (P3 → P6)', () => {
  it('une fiche de compte avec bannière, photo et présentation est estimée comme au placement', () => {
    const card = makeEntityNode(
      {
        entityType: 'account_profile',
        x: 0,
        y: 0,
        title: 'Alex Martin',
        fields: [
          { id: 'f1', label: 'Pseudo', kind: 'text', value: 'alex', updatedBy: 'a', updatedAt: 1 },
          { id: 'f2', label: 'Bio', kind: 'longtext', value: 'x'.repeat(120), updatedBy: 'a', updatedAt: 1 }
        ]
      },
      'alice'
    )
    card.images = [
      { hash: 'BannerHashBBBBBBBBBBBB', display: 'banner' },
      { hash: 'AvatarHashAAAAAAAAAAAA', display: 'avatar' }
    ]
    const height = unmeasuredNodeHeight(card)
    expect(height).toBe(estimateEntityCardHeight(card))
    // L'ancien repli « hauteur stockée + 40 » oubliait la bannière, la photo et la présentation.
    expect(height).toBeGreaterThanOrEqual(card.height + 40 + ENTITY_NODE_EXTRA.banner + ENTITY_NODE_EXTRA.bannerAvatar)
  })

  it('fiche de résultats : d’après sa liste ; autres nœuds : règle inchangée', () => {
    const list: ModuleResultList = {
      v: 1,
      slug: SLUG,
      tool: 'Pseudo',
      seedId: 'seed',
      type: 'account_profile',
      autoTitle: '',
      items: Array.from({ length: 9 }, (_, i) => ({
        id: `r${i}`,
        type: 'account_profile',
        title: siteUrl(i),
        site: siteName(i),
        url: siteUrl(i),
        confidence: 70,
        status: 'confirmed' as const,
        category: ['social', 'coding', 'gaming'][i % 3],
        avatarHash: 'AvatarHashAAAAAAAAAAAA'
      })),
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 1
    }
    const results = makeResultsCard({ x: 0, y: 0 }, SLUG, list, 'bob')
    expect(unmeasuredNodeHeight(results)).toBe(Math.max(results.height + 40, resultsCardHeight(list)))
    const text = { ...seedNode(), kind: 'text' as const, height: 120 }
    expect(unmeasuredNodeHeight(text)).toBe(160)
    const image = { ...seedNode(), kind: 'image' as const, height: 300 }
    expect(unmeasuredNodeHeight(image)).toBe(300)
  })
})

describe('placement avant l’arrivée de la photo (P3 → P6)', () => {
  it('réserve le pire cas : une photo large (bannière) plutôt qu’une photo carrée', () => {
    const plan = moduleResultsToGraph(seedNode(), usernameReport(1), [seedNode()], 'bob')
    const card = plan.nodes[0]
    expect(plan.previewImages.map((p) => p.nodeId)).toEqual([card.id])
    const reserved = estimateEntityCardHeight(card, { pendingPhoto: true })
    expect(reserved).toBe(Math.max(heightWithPhoto(card, 'banner'), heightWithPhoto(card, 'avatar')))
    expect(reserved - estimateEntityCardHeight(card)).toBe(ENTITY_NODE_EXTRA.banner)
    // Fiche de résultats, ou forme déjà présente : rien de plus à réserver pour elle.
    const withBanner = { ...card, images: [{ hash: 'BannerHashBBBBBBBBBBBB', display: 'banner' as const }] }
    expect(estimateEntityCardHeight(withBanner, { pendingPhoto: true })).toBe(heightWithPhoto(withBanner, 'avatar'))
  })

  it('recherche directe (une fiche par compte, deux rangées) : aucune photo ne fait chevaucher deux fiches', () => {
    const seed = seedNode()
    const plan = moduleResultsToGraph(seed, usernameReport(9), [seed], 'bob')
    expect(plan.nodes).toHaveLength(9)
    expect(plan.previewImages).toHaveLength(9)
    // Chaque photo arrive en bannière (pire cas) : les fiches gardent leurs positions.
    const rects: Rect[] = plan.nodes.map((node) => ({ ...node, height: heightWithPhoto(node, 'banner') }))
    rects.push({ ...seed, height: estimateEntityCardHeight(seed) })
    expectNoOverlap(rects)
  })

  it('fiche de résultats posée à côté des fiches dont la photo est attendue : place réservée aussi', () => {
    const seed = seedNode()
    // 4 comptes → fiches directes (≤ 6) ; 8 sites web → une fiche de résultats posée autour d'elles.
    const report = usernameReport(4)
    for (let k = 1; k <= 8; k++) {
      const url = `https://w${k}.example.org/`
      report.outcomes[0].findings.push({ ...finding(100 + k, 'website', url), site: `Site web ${k}`, url })
    }
    const plan = planModuleRun(seed, report, [seed], 'bob', { moduleNames: { [SLUG]: 'Pseudo' } })
    expect(plan.nodes).toHaveLength(4)
    expect(plan.cardNodes).toHaveLength(1)
    expect(plan.previewImages).toHaveLength(4)
    const pending = new Set(plan.previewImages.map((p) => p.nodeId))
    const rects: Rect[] = [
      ...plan.nodes.map((node) => ({ ...node, height: pending.has(node.id) ? heightWithPhoto(node, 'banner') : estimateEntityCardHeight(node) })),
      ...plan.cardNodes.map((node) => ({ ...node, height: estimateEntityCardHeight(node) })),
      { ...seed, height: estimateEntityCardHeight(seed) }
    ]
    expectNoOverlap(rects)
  })

  it('lignes sorties sur le tableau pendant l’attente des photos : place réservée', () => {
    const seed = seedNode()
    const items: ModuleResultItem[] = Array.from({ length: 9 }, (_, k) => ({
      id: `row${k}`,
      type: 'account_profile',
      title: siteUrl(k + 1),
      site: siteName(k + 1),
      url: siteUrl(k + 1),
      confidence: 70,
      status: 'confirmed',
      displayName: `Personne ${k + 1}`,
      handle: HANDLE,
      imageUrl: photoUrl(k + 1)
    }))
    const list: ModuleResultList = {
      v: 1,
      slug: SLUG,
      tool: 'Pseudo',
      seedId: seed.id,
      type: 'account_profile',
      autoTitle: '',
      items,
      truncated: 0,
      dropped: 0,
      partial: false,
      updatedAt: 1
    }
    const card = makeResultsCard({ x: 900, y: 100 }, SLUG, list, 'bob')
    const plan = promoteResultItems(card, items.map((i) => i.id), [seed, card], [], 'bob')
    expect(plan.nodes).toHaveLength(9)
    const rects: Rect[] = plan.nodes.map((node) => ({ ...node, height: heightWithPhoto(node, 'banner') }))
    rects.push({ ...seed, height: estimateEntityCardHeight(seed) }, { ...card, height: estimateEntityCardHeight(card) })
    expectNoOverlap(rects)
  })

  it('la place réservée écarte les rangées seulement quand une photo est attendue', () => {
    const seed = seedNode()
    const a = moduleResultsToGraph(seed, usernameReport(9), [seed], 'bob')
    const plain = a.nodes.map((node) => ({ ...node }))
    placeCreated(seed, plain, [seed])
    const reserved = a.nodes.map((node) => ({ ...node }))
    placeCreated(seed, reserved, [seed], [], new Set(reserved.map((node) => node.id)))
    // Les rangées s'écartent seulement quand une photo est attendue.
    const bottom = (nodes: BoardNodeData[]): number => Math.max(...nodes.map((node) => node.y))
    expect(bottom(reserved)).toBeGreaterThan(bottom(plain))
  })
})

describe('visionneuse : retour du focus à la fermeture (P3 → P6)', () => {
  interface Fake {
    name: string
    isConnected: boolean
    querySelector: (selector: string) => unknown
  }
  const body = { name: 'body' }
  const image = (): Fake => ({ name: 'image', isConnected: true, querySelector: () => null })
  const node = (inner: Fake | null): Fake => ({
    name: 'node',
    isConnected: true,
    querySelector: (selector: string) => (inner && selector.includes('data-image-ref="AvatarHashAAAAAAAAAAAA"') ? inner : null)
  })

  it('l’élément d’origine s’il est encore là et que le focus est retombé sur <body>', () => {
    const opener: Fake = { name: 'vignette', isConnected: true, querySelector: () => null }
    expect(lightboxFocusReturnTarget(opener, node(image()), 'AvatarHashAAAAAAAAAAAA', body, body)).toBe(opener)
    expect(lightboxFocusReturnTarget(opener, null, null, null, body)).toBe(opener)
  })

  it('un élément qui a pris le focus entre-temps le garde', () => {
    const opener: Fake = { name: 'vignette', isConnected: true, querySelector: () => null }
    expect(lightboxFocusReturnTarget(opener, null, null, { name: 'champ' }, body)).toBeNull()
  })

  it('ouverte depuis le menu de l’image (élément disparu) : l’image dans son nœud, sinon le nœud', () => {
    const gone: Fake = { name: 'menu', isConnected: false, querySelector: () => null }
    const inner = image()
    expect(lightboxFocusReturnTarget(gone, node(inner), 'AvatarHashAAAAAAAAAAAA', body, body)).toBe(inner)
    const bare = node(null)
    expect(lightboxFocusReturnTarget(null, bare, 'AvatarHashAAAAAAAAAAAA', body, body)).toBe(bare)
    expect(lightboxFocusReturnTarget(gone, null, 'AvatarHashAAAAAAAAAAAA', body, body)).toBeNull()
  })

  it('sélecteur du nœud : identifiant échappé', () => {
    expect(boardNodeSelector('n-1')).toBe('.react-flow__node[data-id="n-1"]')
    expect(boardNodeSelector('a"b\\c')).toBe('.react-flow__node[data-id="a\\"b\\\\c"]')
  })
})

// ——— Images génériques de site (revue de bout en bout, M2) ———

describe('images génériques de site : ni aperçu, ni téléchargement (P6)', () => {
  const PLACEHOLDERS = [
    'https://abs.twimg.com/sticky/default_profile_images/default_profile.png',
    'https://pastebin.com/themes/pastebin/img/guest.png',
    'https://cdn.example.org/img/noavatar.png',
    'https://cdn.example.org/avatars/default-avatar.jpg',
    'https://cdn.example.org/static/No_Avatar.GIF',
    'https://cdn.example.org/u/blank-profile.webp',
    'https://cdn.example.org/assets/avatar-placeholder.png'
  ]
  const REAL = [
    'https://avatars.githubusercontent.com/u/1024025?v=4',
    'https://pbs.twimg.com/profile_images/1234/photo_400x400.jpg',
    'https://cdn.example.org/guestbook/alex.png',
    'https://cdn.example.org/u/default/alex.png',
    'https://placeholder.example.org/u/alex.png'
  ]

  it('le filtre partagé reconnaît la courte liste documentée, et seulement elle', () => {
    for (const url of PLACEHOLDERS) expect(isPlaceholderImageUrl(url), url).toBe(true)
    for (const url of REAL) expect(isPlaceholderImageUrl(url), url).toBe(false)
    expect(isPlaceholderImageUrl('pas une adresse')).toBe(false)
  })

  it('Maigret (sortie réelle) : les images par défaut de X/Twitter et Pastebin ne sont pas émises', () => {
    const entry = addonById('maigret')!
    const text = readFileSync(join(__dirname, 'fixtures', 'addons', 'maigret', 'report_torvalds_simple.json'), 'utf8')
    const ctx = { target: 'torvalds', kind: 'username' as const, slug: entry.slug, version: entry.version, maxFindings: entry.maxFindings }
    const parsed = runAddonParser(entry, { files: [{ name: 'report_torvalds_simple.json', text }], stdout: '', stderr: '', exitCode: 0 }, ctx)
    const images = parsed.findings.filter((f) => f.field === 'profile_image_url').map((f) => f.value)
    expect(images).toContain('https://avatars.githubusercontent.com/u/1024025?v=4')
    expect(images).toHaveLength(5)
    expect(images.some((url) => isPlaceholderImageUrl(url))).toBe(false)
  })

  it('graphe : une image générique ne devient ni l’aperçu d’une ligne ni une photo attendue ; le main ne la télécharge pas', () => {
    const report = usernameReport(2)
    for (const f of report.outcomes[0].findings) {
      if (f.field === 'profile_image_url' && f.site === siteName(1)) f.value = PLACEHOLDERS[0]
    }
    const direct = moduleResultsToGraph(seedNode(), report, [seedNode()], 'bob')
    expect(direct.previewImages.map((p) => p.imageUrl)).toEqual([photoUrl(2)])
    const listed = moduleResultsToGraph(seedNode(), report, [seedNode()], 'bob', { list: () => true })
    const rows = listed.listed.filter((line) => line.type === 'account_profile')
    expect(rows.find((line) => line.site === siteName(1))!.imageUrl).toBeUndefined()
    expect(rows.find((line) => line.site === siteName(2))!.imageUrl).toBe(photoUrl(2))
    expect(photoCandidates(report).map((c) => c.imageUrl)).toEqual([photoUrl(2)])
  })
})

// ——— Synthèse datée sur la graine (revue de bout en bout, L1) ———

function makeHandle(): BoardHandle {
  const doc = new Y.Doc()
  const localOrigin = { source: 'test' }
  const undo = new Y.UndoManager([getNodesMap(doc), getEdgesMap(doc)], { trackedOrigins: new Set([localOrigin]), captureTimeout: 10_000 })
  return { doc, localOrigin, undo, boardId: 'board-p6' } as unknown as BoardHandle
}
const owner = (handle: BoardHandle): ModuleRunsOwner => ({
  options: { current: { handle, author: 'bob', canEdit: true, getNodes: () => [], getEdges: () => [], onResults: () => {} } },
  setRuns: () => {}
})
const runOf = (seedId: string): ModuleRunInternal => ({
  key: `k-${Math.random()}`,
  runId: null,
  seedId,
  target: HANDLE,
  kind: 'username',
  slugs: [SLUG],
  names: ['Pseudo'],
  state: 'queued',
  addon: null,
  progress: null,
  cancelled: false,
  addonEntry: null,
  fromFile: false
})
/** Rapport de `count` comptes suivi de la ligne datée du module (heure `stamp`). */
function withSummary(count: number, stamp: string): LookupReport {
  const report = usernameReport(count)
  report.outcomes[0].findings.push({
    site: SLUG,
    url: '',
    field: 'lookup_summary',
    value: `2026-11-22 ${stamp} UTC — 151 sites vérifiés sur 151 · ${count} trouvés`,
    confidence: 0.5,
    source: `${SLUG}@1.1.0`,
    fetchedAt: '2026-11-22T14:02:00Z'
  })
  return report
}
const seedFieldsOf = (handle: BoardHandle, seedId: string): Array<[string, string]> =>
  readAllNodes(handle.doc).find((node) => node.id === seedId)!.fields.map((f) => [f.label, f.value])

describe('synthèse datée d’un module sur la graine (P6)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const start = (fields: BoardNodeData['fields'] = []): { handle: BoardHandle; seed: BoardNodeData } => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) })
    const handle = makeHandle()
    const seed = makeEntityNode({ entityType: 'username', x: 100, y: 100, title: HANDLE, fields }, 'bob')
    createGraph(handle, [seed], [])
    handle.undo.clear()
    return { handle, seed }
  }

  it('recherche directe relancée : UN champ « Synthèse — module », mis à jour, jamais empilé', () => {
    const { handle, seed } = start()
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(3, '14:02'))
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(3, '15:30'))
    const summaries = seedFieldsOf(handle, seed.id).filter(([label]) => label.startsWith('Synthèse'))
    expect(summaries).toEqual([[`Synthèse — ${SLUG}`, '2026-11-22 15:30 UTC — 151 sites vérifiés sur 151 · 3 trouvés']])
    expect(seedFieldsOf(handle, seed.id).some(([label]) => label === 'Lookup summary')).toBe(false)
    // Même synthèse relue : rien à écrire, aucun pas d'annulation de plus.
    const steps = handle.undo.undoStack.length
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(3, '15:30'))
    expect(handle.undo.undoStack.length).toBe(steps)
  })

  it('résultats rangés dans une fiche de résultats : la synthèse vit dans la liste, rien sur la graine', () => {
    const { handle, seed } = start()
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(9, '14:02'))
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(9, '15:30'))
    expect(seedFieldsOf(handle, seed.id).some(([label]) => /Synth|summary/i.test(label))).toBe(false)
    const card = readAllNodes(handle.doc).find((node) => node.results)!
    expect(card.results!.summary).toContain('15:30 UTC')
  })

  it('ancien tableau : le champ « Lookup summary » reste tel quel ; le libellé suit la langue', () => {
    const old = { id: 'old', label: 'Lookup summary', kind: 'text' as const, value: '2026-11-01 10:00 UTC — ancien', updatedBy: 'a', updatedAt: 1 }
    const { handle, seed } = start([old])
    setLocale('pl')
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(2, '14:02'))
    setLocale('en')
    moduleRunsInternals.applyReport(owner(handle), runOf(seed.id), withSummary(2, '15:30'))
    expect(seedFieldsOf(handle, seed.id)).toEqual([
      ['Lookup summary', '2026-11-01 10:00 UTC — ancien'],
      // Écrit en polonais, reconnu puis mis à jour sous l'interface anglaise (libellé gardé).
      [`Podsumowanie — ${SLUG}`, '2026-11-22 15:30 UTC — 151 sites vérifiés sur 151 · 2 trouvés']
    ])
  })
})

// ——— Fenêtre et fiche de compte (revue de bout en bout, L2, L7) ———

describe('case « Sur le tableau » et fiche de compte sans aperçu (P6)', () => {
  it('la case de chaque ligne dit qu’elle SÉLECTIONNE, et son nom contient le libellé visible', () => {
    const verbs = { fr: 'sélectionner', en: 'select', pl: 'zaznacz' } as const
    for (const [lang, dict] of Object.entries(DICTS) as Array<[keyof typeof verbs, typeof fr]>) {
      const aria = dict['modules.results.pickAria'].toLowerCase()
      expect(aria, lang).toContain(dict['modules.results.pick'].toLowerCase())
      expect(aria.startsWith(verbs[lang]), lang).toBe(true)
    }
  })

  it('ligne sans aperçu sortie sur le tableau : « Site — @pseudo », grille Lien + État (maquette carte 5)', () => {
    const seed = seedNode()
    const bare: ModuleResultItem = {
      id: 'bare',
      type: 'account_profile',
      title: siteUrl(60),
      site: siteName(60),
      url: siteUrl(60),
      confidence: 35,
      status: 'unchecked',
      handle: HANDLE
    }
    const named: ModuleResultItem = { ...bare, id: 'named', title: siteUrl(61), url: siteUrl(61), site: siteName(61), displayName: 'Alex Martin' }
    const list: ModuleResultList = {
      v: 1, slug: SLUG, tool: 'Pseudo', seedId: seed.id, type: 'account_profile', autoTitle: '',
      items: [bare, named], truncated: 0, dropped: 0, partial: false, updatedAt: 1
    }
    const card = makeResultsCard({ x: 900, y: 100 }, SLUG, list, 'bob')
    const plan = promoteResultItems(card, ['bare', 'named'], [seed, card], [], 'bob')
    const node = plan.nodes.find((n) => n.title === 'Site 060 — @god')!
    expect(node).toBeDefined()
    expect(entityNodeParts(node).fields.map((f) => f.label)).toEqual(['Lien', 'État'])
    // La donnée reste complète (panneau Détails) : Plateforme et Pseudo sont gardés.
    expect(node.fields.map((f) => f.label)).toEqual(['Plateforme', 'Pseudo', 'Lien', 'État'])
    // Avec un nom affiché, le titre ne dit plus le site : « Plateforme » reste dans la grille.
    const withName = plan.nodes.find((n) => n.title === 'Alex Martin')!
    expect(entityNodeParts(withName).fields.map((f) => f.label)).toEqual(['Plateforme', 'Lien', 'État'])
  })
})

// ——— Nettoyage i18n ———

const DICTS = { fr, en, pl } as const
const I18N_DIR = join(__dirname, '../src/renderer/src/i18n')
const I18N_PARTS_DIR = join(I18N_DIR, 'parts')

function sourceFiles(dir: string, out: string[] = []): string[] {
  // Les fichiers de `parts/` sont des dictionnaires, pas du code qui utilise une clé.
  if (dir === I18N_PARTS_DIR) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sourceFiles(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !(dir === I18N_DIR && /^(fr|en|pl)\.ts$/.test(name))) out.push(path)
  }
  return out
}

describe('nettoyage i18n de fin de chantier', () => {
  it('avis sur les photos : elles viennent de l’adresse donnée par la page de profil (tout serveur), pas « des serveurs d’images des sites »', () => {
    const page = { fr: 'page de profil', en: 'profile page', pl: 'stronę profilu' } as const
    for (const [lang, dict] of Object.entries(DICTS) as Array<[keyof typeof page, typeof fr]>) {
      // T-0033 : « settings.profilePhotosDesc2 » remplace « settings.profilePhotosDesc ».
      for (const key of ['modules.opsec.photos', 'settings.profilePhotosDesc2'] as const) {
        expect(dict[key], `${lang} ${key}`).toContain(page[lang])
        expect(dict[key], `${lang} ${key}`).not.toMatch(/serveurs d’images des sites|sites’ image servers|serwerów obrazów/)
      }
    }
  })

  it('plus aucune ancre de lot dans les dictionnaires', () => {
    for (const lang of ['fr', 'en', 'pl']) {
      expect(readFileSync(join(I18N_DIR, `${lang}.ts`), 'utf8'), lang).not.toMatch(/@@P\d@@/)
    }
  })

  it('les clés remplacées par le lot ont disparu des trois langues', () => {
    const gone = [
      'modules.results.noun.account_profile',
      'modules.results.col.confidence',
      'modules.results.noConfidence',
      'modules.results.confidence',
      'modules.results.confidenceUnknown',
      'modules.results.sort.confidence',
      'modules.results.statusHint.doubtful',
      'modules.results.filter.unchecked',
      'modules.results.truncated',
      'modules.results.dropped',
      'modules.results.header',
      'modules.results.updatedAt'
    ]
    for (const [lang, dict] of Object.entries(DICTS)) {
      for (const key of gone) expect(Object.keys(dict), `${lang}: ${key}`).not.toContain(key)
    }
    // Code mort retiré avec elles.
    expect('verificationLabel' in moduleResults).toBe(false)
  })

  it('chaque clé « modules.results.* » est encore utilisée par le code', () => {
    const code = sourceFiles(join(__dirname, '../src')).map((file) => readFileSync(file, 'utf8')).join('\n')
    const quoted = (key: string): boolean => code.includes(`'${key}'`) || code.includes(`"${key}"`) || code.includes(`\`${key}\``)
    // Clés construites : `modules.results.category.${key}`, `modules.results.status.${status}`…
    const prefixes = [...code.matchAll(/`(modules\.results\.[\w.]*\.)\$\{/g)].map((m) => m[1])
    const unused = Object.keys(fr)
      .filter((key) => key.startsWith('modules.results.'))
      .filter((key) => {
        if (quoted(key) || prefixes.some((prefix) => key.startsWith(prefix))) return false
        const plural = /^(.*)\.(one|few|many)$/.exec(key)
        return !(plural && quoted(plural[1]))
      })
    expect(unused).toEqual([])
  })
})
