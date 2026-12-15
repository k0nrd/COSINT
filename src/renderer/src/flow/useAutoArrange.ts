/**
 * v2.0 — rangement automatique « Ranger ▾ » : branchement React du tableau.
 *
 * Un rangement = `buildArrangeInput` (état du tableau) → `arrangeBoard` (lib/arrange,
 * sept modes) → `planArrange` (messages, question, écriture). L'écriture se fait en UNE
 * transaction (`arrangeNodes`) : un seul Ctrl+Z rend positions ET tracés des liens, et
 * la taille des zones agrandies (Q5 (a)). Les pairs reçoivent le résultat par Yjs.
 *
 * Portée (lib/arrange/scope.ts) : ≥ 2 éléments sélectionnés (hors zones et masqués) → la
 * sélection ; sinon tout le tableau visible. Juste après une recherche (sélection encore
 * exactement celle de ses résultats), la fiche de départ s'y ajoute sans être sélectionnée
 * (T-0041, `withSearchSeed`). Sur tout le tableau, avant de déplacer des
 * éléments sans lien, une confirmation est demandée (`pendingConfirm`) ; la réponse
 * RECALCULE le rangement sur l'état courant (un pair a pu bouger des nœuds pendant la
 * question) et écrit une seule fois. Les éléments acceptés par « Ranger tout » sont
 * retenus EN MÉMOIRE (aucune écriture) jusqu'à la fermeture du tableau : BoardView est
 * remonté à chaque ouverture, l'ensemble repart alors vide.
 *
 * T-0019 — APERÇU avant d'appliquer (option par poste « Aperçu avant d'appliquer » du menu
 * ▾, lue à chaud dans `useArrangePrefs`). Désactivée : comportement d'avant, au bit près.
 * Activée : un calcul qui écrirait n'écrit RIEN ; il ouvre un aperçu (`preview`) — fantômes
 * en pointillés aux positions cibles, vue cadrée dessus, barre Appliquer / Annuler — et ne
 * pousse aucun message. « Rien à ranger », « déjà rangé » et la confirmation restent comme
 * avant ; la réponse à la confirmation ouvre l'aperçu.
 *  - Appliquer : écrit EXACTEMENT le plan montré (une transaction, un Ctrl+Z), puis pousse
 *    les messages gardés et recadre comme l'écriture directe (`commit` commun).
 *  - Annuler (bouton, Échap) : rien n'est écrit ; la vue d'avant le premier aperçu revient.
 *  - Annulation automatique (message, vue laissée telle quelle) dès que le tableau change :
 *    nœuds ou liens du document (`watchBoardEdits`, abonné à l'ouverture), filtres (par
 *    contenu), frise ou tracé, droit d'édition, document (`handle`). Le message dit la raison
 *    (`previewCancelledKey`) : le tableau a changé, l'affichage a changé, ou plus le droit.
 *  - Un nouveau déclenchement (barre, raccourci, clic droit, menu natif) REMPLACE l'aperçu ;
 *    la vue d'origine reste celle d'avant le premier. Pendant une confirmation : ignoré.
 *  - Chaque aperçu porte un numéro (`seq`, +1 à chaque ouverture ou remplacement) : la barre,
 *    qui reste montée, redonne le focus à « Appliquer » quand il change. La cible de retour du
 *    focus (`returnFocus`) est lue au PREMIER déclenchement de la suite, avant la question :
 *    quand l'aperçu suit la réponse, l'élément actif au rendu de la barre serait le bouton de
 *    la question, qui disparaît avec elle.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getViewportForBounds, useReactFlow, type Viewport } from '@xyflow/react'
import type { BoardEdgeData, BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import type { ArrangeModeId } from '@shared/arrangeModes'
import { arrangeNodes } from '@/sync/boardOps'
import { readFileMeta } from '@/sync/files'
import { arrangeBoard } from '@/lib/arrange'
import { AUTO_HEIGHT_KINDS } from '@/lib/nodeStyle'
import { estimateEntityCardHeight } from '@/lib/moduleResults'
import { useToasts } from '@/store/toasts'
import { effectiveBinding, useShortcuts } from '@/store/shortcuts'
import { useArrangePrefs } from '@/store/arrangePrefs'
import { formatBinding } from '@/lib/shortcuts'
import { t, type MessageKey } from '@/i18n'
import {
  buildArrangeInput,
  makePreviewKeyHandler,
  planArrange,
  previewBounds,
  previewGhosts,
  previewStaleReason,
  watchBoardEdits,
  withSearchSeed,
  PREVIEW_BLOCKING_UI_SELECTOR,
  type ArrangeOutcome,
  type Arranger,
  type PreviewContext,
  type PreviewGhosts,
  type PreviewRect,
  type PreviewStaleReason,
  type SearchFocus,
  type ToastSpec
} from './arrangeRun'

/** Marge ajoutée à la hauteur stockée d'un nœud à hauteur automatique jamais mesuré. */
const AUTO_HEIGHT_MARGIN = 40
const FIT_MAX_ZOOM = 1.25
/** Cadrage de l'aperçu : mêmes bornes que <ReactFlow minZoom> et que le recadrage d'après écriture. */
const PREVIEW_MIN_ZOOM = 0.05
const PREVIEW_PADDING = 0.2
const VIEW_DURATION = 400

/**
 * Hauteur d'un nœud que React Flow n'a jamais mesuré (jamais affiché : hors de l'écran
 * avec `onlyRenderVisibleElements`). Une fiche entité est estimée d'après ce qu'elle
 * montre (bannière, photo de profil, présentation, couverture, champs ; liste pour une
 * fiche de résultats), comme au placement des résultats : sa hauteur stockée n'est
 * qu'un minimum. Autre nœud à hauteur automatique : hauteur stockée + marge.
 */
export function unmeasuredNodeHeight(node: BoardNodeData): number {
  if (node.kind === 'entity') return estimateEntityCardHeight(node)
  return AUTO_HEIGHT_KINDS.has(node.kind) ? node.height + AUTO_HEIGHT_MARGIN : node.height
}

export interface UseAutoArrangeOptions {
  handle: BoardHandle
  author: string
  canEdit: boolean
  /** true pendant le tracé d'un lien ou sur la frise : le rangement ne fait rien. */
  blocked: boolean
  getNodes: () => BoardNodeData[]
  getEdges: () => BoardEdgeData[]
  /**
   * T-0019 : taille du canevas en px, pour cadrer l'aperçu (`getViewportForBounds`). Absente,
   * nulle ou vide : l'aperçu s'ouvre sans recadrer. Le crochet n'appelle pas `useStore` (les
   * tests le rendent sans ReactFlowProvider).
   */
  getViewportSize?: () => { width: number; height: number } | null
  hiddenIds: ReadonlySet<string>
  /** Liens masqués par un filtre : ils ne relient rien pour le rangement (P10). */
  hiddenEdgeIds: ReadonlySet<string>
}

export interface PendingArrangeConfirm {
  mode: ArrangeModeId
  selectedIds: ReadonlySet<string>
  unlinkedIds: string[]
  offerLinkedOnly: boolean
}

/** T-0019 : aperçu ouvert (rien n'est encore écrit). */
export interface ArrangePreview {
  mode: ArrangeModeId
  /** Le plan EXACT qu'« Appliquer » écrira. */
  apply: NonNullable<ArrangeOutcome['apply']>
  /** Messages de l'écriture, poussés seulement à l'application. */
  toasts: ToastSpec[]
  ghosts: PreviewGhosts
  /** Cadre montré (null : rien à cadrer). */
  bounds: PreviewRect | null
  /** État du tableau à l'ouverture (annulation automatique s'il change). */
  snapshot: PreviewContext
  /**
   * Numéro de l'aperçu, +1 à chaque ouverture ou remplacement (même plan identique : relancer
   * « Intelligent » redonne souvent les mêmes valeurs). La barre, qui reste montée pendant un
   * remplacement, redonne alors le focus à « Appliquer ».
   */
  seq: number
  /**
   * Élément à qui la barre rendra le focus à sa disparition : celui qui l'avait au PREMIER
   * déclenchement de la suite (avant la question éventuelle), ou null (<body>).
   */
  returnFocus: HTMLElement | null
}

/** Pourquoi l'aperçu se ferme tout seul : nœuds ou liens modifiés ('edited'), ou `previewStaleReason`. */
export type PreviewCancelReason = 'edited' | PreviewStaleReason

/**
 * Message de l'annulation automatique (et de la revérification au clic sur « Appliquer »),
 * d'après sa raison :
 *  - nœuds ou liens modifiés, autre document (partage reconfiguré) : le tableau a changé ;
 *  - frise, tracé de lien, filtres : c'est l'affichage qui a changé, pas le tableau →
 *    « Aperçu annulé. » ;
 *  - droit d'édition perdu : « vous ne pouvez plus modifier ce tableau ».
 */
export function previewCancelledKey(reason: PreviewCancelReason): MessageKey {
  switch (reason) {
    case 'edited':
    case 'handle':
      return 'arrange.preview.cancelledChanged'
    case 'blocked':
    case 'filters':
      return 'arrange.preview.cancelled'
    case 'canEdit':
      return 'arrange.preview.cancelledReadOnly'
  }
}

/**
 * Élément qui a le focus (hors <body>), ou null hors navigateur. Pas de `instanceof
 * HTMLElement` : les tests (sous Node) le remplacent par un faux `document`.
 */
function focusedElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement as HTMLElement | null
  return active && active !== document.body && typeof active.focus === 'function' ? active : null
}

export interface AutoArrangeApi {
  /**
   * mode défaut 'smart'. Sans effet pour un visiteur ; toast si bloqué ; ignoré si une
   * confirmation est ouverte. Pendant un aperçu : le remplace par le nouveau calcul.
   * T-0041 : `searchFocus` (barre, raccourci, menu de l'application ; jamais le clic droit)
   * ajoute à la portée la fiche de départ d'une recherche, selon `withSearchSeed`.
   */
  arrange: (selectedIds: ReadonlySet<string>, mode?: ArrangeModeId, searchFocus?: SearchFocus | null) => void
  pendingConfirm: PendingArrangeConfirm | null
  resolveConfirm: (choice: 'all' | 'linked' | 'cancel') => void
  /** T-0019 : aperçu ouvert, ou null. */
  preview: ArrangePreview | null
  /** Écrit le plan montré (revérifie droit d'édition, blocage, document et filtres). */
  applyPreview: () => void
  /** Ferme l'aperçu sans rien écrire et rend la vue d'avant. */
  cancelPreview: () => void
}

/** Option « Aperçu avant d'appliquer » (store du menu ▾), lue à chaque lancement. */
function previewEnabled(): boolean {
  return useArrangePrefs.getState().preview === true
}

export function useAutoArrange(options: UseAutoArrangeOptions, arranger: Arranger = arrangeBoard): AutoArrangeApi {
  const reactFlow = useReactFlow()
  const pushToast = useToasts((state) => state.push)
  // Lu à chaud : l'action est appelée depuis des gestionnaires montés une fois.
  const optionsRef = useRef(options)
  optionsRef.current = options
  const arrangerRef = useRef(arranger)
  arrangerRef.current = arranger
  /** Éléments sans lien acceptés (« Ranger tout ») depuis l'ouverture du tableau. */
  const confirmedRef = useRef<Set<string>>(new Set())
  const [pendingConfirm, setPendingConfirmState] = useState<PendingArrangeConfirm | null>(null)
  // Miroir synchrone : deux déclenchements dans le même tour (menu natif + clic) ne
  // doivent pas ouvrir deux questions.
  const pendingRef = useRef<PendingArrangeConfirm | null>(null)
  const setPendingConfirm = useCallback((next: PendingArrangeConfirm | null) => {
    pendingRef.current = next
    setPendingConfirmState(next)
  }, [])

  // ——— T-0019 : aperçu (état pour le rendu + miroir synchrone, comme la question). ———
  const [preview, setPreviewState] = useState<ArrangePreview | null>(null)
  const previewRef = useRef<ArrangePreview | null>(null)
  /** Vue d'avant le PREMIER aperçu d'une suite (remplacements compris), rendue par Annuler. */
  const originViewportRef = useRef<Viewport | null>(null)
  /** Désabonnement de la surveillance du document pour l'aperçu ouvert. */
  const unwatchRef = useRef<(() => void) | null>(null)
  /** Dernier numéro d'aperçu donné (`ArrangePreview.seq`). */
  const seqRef = useRef(0)
  /** Élément focalisé au PREMIER déclenchement de la suite (`ArrangePreview.returnFocus`). */
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const setPreview = useCallback((next: ArrangePreview | null) => {
    previewRef.current = next
    setPreviewState(next)
  }, [])

  /** Ferme l'aperçu ouvert (plus de surveillance) ; rend la vue d'origine si `restoreView`. */
  const closePreview = useCallback(
    (restoreView: boolean) => {
      unwatchRef.current?.()
      unwatchRef.current = null
      const origin = originViewportRef.current
      originViewportRef.current = null
      if (!previewRef.current) return
      setPreview(null)
      if (restoreView && origin) void reactFlow.setViewport(origin, { duration: VIEW_DURATION })
    },
    [reactFlow, setPreview]
  )

  /** Le tableau ou l'affichage a changé pendant l'aperçu : fermé, message, vue laissée telle quelle. */
  const dropStalePreview = useCallback(
    (reason: PreviewCancelReason) => {
      if (!previewRef.current) return
      closePreview(false)
      pushToast(t(previewCancelledKey(reason)), 'info')
    },
    [closePreview, pushToast]
  )

  /** UNE écriture (un Ctrl+Z), puis recadrage sur les fiches rangées (jamais la zone agrandie). */
  const commit = useCallback(
    (handle: BoardHandle, author: string, apply: NonNullable<ArrangeOutcome['apply']>) => {
      arrangeNodes(handle, apply.moves, apply.resetEdgeIds, author, apply.zoneSizes ?? [])
      const ids = apply.fitIds
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          void reactFlow.fitView({
            nodes: ids.map((id) => ({ id })),
            padding: 0.2,
            duration: VIEW_DURATION,
            maxZoom: FIT_MAX_ZOOM
          })
        )
      )
    },
    [reactFlow]
  )

  /** Ouvre (ou remplace) l'aperçu, s'abonne au document et cadre les fantômes. */
  const openPreview = useCallback(
    (next: Omit<ArrangePreview, 'seq' | 'returnFocus'>) => {
      // Premier aperçu d'une suite : mémoriser la vue AVANT de cadrer.
      if (!previewRef.current) originViewportRef.current = reactFlow.getViewport()
      unwatchRef.current?.()
      unwatchRef.current = watchBoardEdits(next.snapshot.handle.doc, () => dropStalePreview('edited'))
      // Nouveau numéro à CHAQUE aperçu : la barre redonne le focus à « Appliquer ».
      seqRef.current += 1
      setPreview({ ...next, seq: seqRef.current, returnFocus: returnFocusRef.current })
      const size = optionsRef.current.getViewportSize?.() ?? null
      if (!next.bounds || !size || !(size.width > 0) || !(size.height > 0)) return
      // Pas fitBounds : il n'a pas de zoom maximal (il monterait à 400 % sur un seul fantôme).
      const viewport = getViewportForBounds(
        next.bounds,
        size.width,
        size.height,
        PREVIEW_MIN_ZOOM,
        FIT_MAX_ZOOM,
        PREVIEW_PADDING
      )
      void reactFlow.setViewport(viewport, { duration: VIEW_DURATION })
    },
    [reactFlow, dropStalePreview, setPreview]
  )

  const run = useCallback(
    (selectedIds: ReadonlySet<string>, mode: ArrangeModeId, unlinkedChoice: 'ask' | 'all' | 'linked') => {
      const { handle, author, canEdit, blocked, getNodes, getEdges, hiddenIds, hiddenEdgeIds } = optionsRef.current
      if (!canEdit) return
      if (blocked) {
        pushToast(t('arrange.unavailable'), 'info')
        return
      }
      const nodes = getNodes()
      const edges = getEdges()
      const sizeOf = (node: BoardNodeData): { width: number; height: number } => {
        // Mesure réelle si React Flow l'a ; sinon (nœud jamais affiché) hauteur estimée.
        const measured = reactFlow.getInternalNode(node.id)?.measured
        const width = measured?.width ?? node.width
        const height = measured?.height ?? unmeasuredNodeHeight(node)
        return { width, height }
      }
      const input = buildArrangeInput({
        mode,
        nodes,
        edges,
        hiddenIds,
        hiddenEdgeIds,
        selectedIds,
        prefs: useArrangePrefs.getState().prefs,
        unlinkedChoice,
        confirmedUnlinkedIds: confirmedRef.current,
        sizeOf,
        mimeOf: (hash) => readFileMeta(handle.doc, hash)?.mime ?? ''
      })
      // Raccourci RÉEL d'annulation (modifiable dans les préférences ; null = aucun).
      const undo = effectiveBinding('undo', useShortcuts.getState().overrides)
      const result = arrangerRef.current(input)
      const outcome = planArrange(result, edges, undo ? formatBinding(undo) : null)
      if (outcome.apply && previewEnabled()) {
        // T-0019 : rien n'est écrit ni annoncé ; les messages attendent « Appliquer ».
        openPreview({
          mode,
          apply: outcome.apply,
          toasts: outcome.toasts,
          ghosts: previewGhosts(input, result),
          bounds: previewBounds(input, result),
          snapshot: { handle, canEdit, blocked, hiddenIds, hiddenEdgeIds }
        })
        return
      }
      // Un aperçu remplacé par un calcul qui n'en ouvre pas se ferme : la vue d'origine
      // revient, sauf si une écriture directe recadre elle-même.
      if (previewRef.current) closePreview(!outcome.apply)
      for (const toast of outcome.toasts) pushToast(t(toast.key, toast.params), toast.level)
      if (outcome.confirm) {
        setPendingConfirm({
          mode,
          selectedIds: new Set(selectedIds),
          unlinkedIds: outcome.confirm.unlinkedIds,
          offerLinkedOnly: outcome.confirm.offerLinkedOnly
        })
        return
      }
      const apply = outcome.apply
      if (!apply) return
      commit(handle, author, apply)
    },
    [reactFlow, pushToast, setPendingConfirm, openPreview, closePreview, commit]
  )

  const arrange = useCallback(
    (selectedIds: ReadonlySet<string>, mode: ArrangeModeId = 'smart', searchFocus: SearchFocus | null = null) => {
      if (!optionsRef.current.canEdit) return
      // Une question est déjà posée : un nouveau déclenchement (menu natif, clic) est ignoré.
      if (pendingRef.current) return
      // Premier déclenchement d'une suite (ni question ni aperçu) : l'élément focalisé sera la
      // cible de retour du focus de la barre d'aperçu (« Ranger », ▾…). Lu ICI, avant la
      // question : sinon ce serait le bouton de la question, retiré avec elle. Simple lecture,
      // sans effet : le chemin sans aperçu reste celui d'avant.
      if (!previewRef.current) returnFocusRef.current = focusedElement()
      // T-0041 : portée seulement (la sélection du tableau ne change pas), figée ici.
      const { getNodes, getEdges, hiddenIds, hiddenEdgeIds } = optionsRef.current
      const scope = searchFocus
        ? withSearchSeed(selectedIds, searchFocus, { nodes: getNodes(), edges: getEdges(), hiddenIds, hiddenEdgeIds })
        : selectedIds
      run(scope, mode, 'ask')
    },
    [run]
  )

  const resolveConfirm = useCallback(
    (choice: 'all' | 'linked' | 'cancel') => {
      const pending = pendingRef.current
      setPendingConfirm(null)
      if (!pending || choice === 'cancel') return
      if (choice === 'all') for (const id of pending.unlinkedIds) confirmedRef.current.add(id)
      // `run` revérifie le droit d'édition et le blocage (frise, tracé) avant d'écrire
      // (ou d'ouvrir l'aperçu, T-0019).
      run(pending.selectedIds, pending.mode, choice)
    },
    [run, setPendingConfirm]
  )

  const applyPreview = useCallback(() => {
    const shown = previewRef.current
    if (!shown) return
    // Vider l'aperçu AVANT d'écrire : sinon l'écriture déclencherait sa propre annulation.
    closePreview(false)
    const current = optionsRef.current
    // Revérifié au clic : droit d'édition, frise ou tracé, document, filtres (même message
    // que l'annulation automatique).
    const reason = previewStaleReason(shown.snapshot, current)
    if (reason !== null) {
      pushToast(t(previewCancelledKey(reason)), 'info')
      return
    }
    for (const toast of shown.toasts) pushToast(t(toast.key, toast.params), toast.level)
    commit(current.handle, current.author, shown.apply)
  }, [closePreview, pushToast, commit])

  const cancelPreview = useCallback(() => {
    if (!previewRef.current) return
    closePreview(true)
  }, [closePreview])

  // Annulation automatique : filtres (par contenu), frise ou tracé, droit d'édition, document.
  // (Les tests rendent le crochet côté serveur, où les effets ne tournent pas : le corps et les
  // dépendances de cet effet et du suivant sont figés par tests/arrangePreview.test.ts.)
  const { handle, canEdit, blocked, hiddenIds, hiddenEdgeIds } = options
  useEffect(() => {
    const shown = previewRef.current
    if (!shown) return
    const reason = previewStaleReason(shown.snapshot, { handle, canEdit, blocked, hiddenIds, hiddenEdgeIds })
    if (reason !== null) dropStalePreview(reason)
  }, [preview, handle, canEdit, blocked, hiddenIds, hiddenEdgeIds, dropStalePreview])

  // Clavier pendant l'aperçu : Entrée applique, Échap annule. En CAPTURE sur window : passe
  // avant l'écouteur du tableau et les nœuds React Flow (sélection par Entrée / Échap).
  // Hors aperçu, AUCUN écouteur : sinon Entrée et Échap du tableau seraient avalées.
  const previewOpen = preview !== null
  useEffect(() => {
    if (!previewOpen) return
    const onPreviewKey = makePreviewKeyHandler({
      apply: applyPreview,
      cancel: cancelPreview,
      blockingUiOpen: () => document.querySelector(PREVIEW_BLOCKING_UI_SELECTOR) !== null
    })
    window.addEventListener('keydown', onPreviewKey, true)
    return () => window.removeEventListener('keydown', onPreviewKey, true)
  }, [previewOpen, applyPreview, cancelPreview])

  // Démontage du tableau : plus de surveillance du document.
  useEffect(
    () => () => {
      unwatchRef.current?.()
      unwatchRef.current = null
    },
    []
  )

  return { arrange, pendingConfirm, resolveConfirm, preview, applyPreview, cancelPreview }
}
