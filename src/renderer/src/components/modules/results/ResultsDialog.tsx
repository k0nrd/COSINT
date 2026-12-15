/**
 * v2.0 (résultats soignés) — fenêtre d'une fiche de résultats, refaite d'après la maquette
 * Main.dc.html : en-tête (outil, « god — 78 profils trouvés », résumé daté), bande de
 * synthèse (photos de profil trouvées, noms affichés), barre de filtres (recherche, état,
 * catégories, « masquer les lignes déjà sur le tableau », tri, Cartes / Liste), puis les
 * résultats en cartes ou en liste, et un pied de sélection.
 *
 * Aucune confiance chiffrée : un résultat est « Confirmé » ou « À vérifier » (badge en
 * texte, explication en infobulle et pour les lecteurs d'écran), ou n'a pas de badge.
 * Une ligne se coche (« Sur le tableau ») puis la sélection sort par le bouton du pied,
 * dans l'ordre AFFICHÉ ; au-delà du plafond d'une action, les lignes non sorties restent
 * cochées. Une ligne déjà sur le tableau n'a pas de case : « Déjà sur le tableau » + voir.
 * « Tout sélectionner » ne coche que les lignes AFFICHÉES ; une sélection masquée par la
 * recherche ou un filtre est annoncée, jamais emportée en silence.
 *
 * Lecture seule pour un visiteur : il consulte, cherche, filtre, trie et ouvre les liens,
 * sans case ni bouton de sortie. La fenêtre relit la fiche à chaque rendu (props) : une
 * relance ou une sortie faite par un pair s'affiche en direct ; si la fiche disparaît, la
 * fenêtre se ferme. Les photos viennent du magasin de fichiers du tableau, par hash
 * (useFileDataUrls, un seul abonnement) : jamais d'adresse distante chargée ici.
 *
 * Toute la logique (filtres, tris, synthèse, sélection, modèle d'une ligne) est dans
 * lib/resultsView (pure, testée). Modal fournit l'overlay `.cm-modal-overlay`, qui
 * neutralise déjà les raccourcis du tableau, et la fermeture par Échap.
 */
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, ExternalLink, LayoutGrid, List, LocateFixed, Search, UserRound, X } from 'lucide-react'
import type { BoardNodeData } from '@/types'
import { formatDateTime, t, tn } from '@/i18n'
import { Modal } from '@/components/common/Modal'
import { useBoardContext } from '@/flow/BoardContext'
import { RESULT_PROMOTE_MAX_NODES } from '@/lib/resultListModel'
import { buildResultListMarkdown, exportResultListCsv } from '@/lib/resultListExport'
import { categoryLabel, resultBadgeHint, resultBadgeLabel, type ResultBadge } from '@/lib/resultState'
import {
  activeSelection,
  allShownSelected,
  availableSorts,
  defaultSort,
  emptyViewReason,
  hiddenSelectionCount,
  listHasPreview,
  orderedSelection,
  RESULT_STATE_FILTERS,
  resultCardModel,
  resultsView,
  reuseCardModels,
  selectableIds,
  summaryWithoutStamp,
  synthesis,
  toggleAllShown,
  type ResultCardModel,
  type ResultsSort,
  type ResultStateFilter
} from '@/lib/resultsView'
import { scrollRowSideways } from '@/lib/wheelScroll'
import { useResultsDialog } from '@/store/resultsDialog'
import { useSettings, type ResultsViewMode } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { resultListNotices } from './ResultsCardBody'
import { useFileDataUrls } from './useFileDataUrls'
import './results.css'

interface ResultsDialogProps {
  /** Nœuds du tableau (état courant : la liste et l'état des lignes en dérivent). */
  nodes: BoardNodeData[]
  /** Sort des lignes sur le tableau (refusé par l'appelant pour un visiteur). */
  onPromote: (cardId: string, itemIds: string[]) => void
  /** Montre une fiche du tableau (la fenêtre se ferme). */
  onLocate: (nodeId: string) => void
}

/** Photos de profil montrées dans la synthèse ; noms affichés montrés en puces. */
export const SYNTHESIS_MAX_PHOTOS = 14
export const SYNTHESIS_MAX_NAMES = 7

/** Libellé de la sélection du pied (« 2 profils sélectionnés » ; « lignes » hors comptes). */
export function resultsSelectionLabel(count: number, accounts: boolean): string {
  if (count === 0) return t(accounts ? 'modules.results.selectedNone' : 'modules.results.selectedNoneRows')
  return tn(accounts ? 'modules.results.selectedCount' : 'modules.results.selectedRows', count)
}

const SORT_LABEL: Record<ResultsSort, 'modules.results.sort.category' | 'modules.results.sort.site' | 'modules.results.sort.state'> = {
  category: 'modules.results.sort.category',
  site: 'modules.results.sort.site',
  state: 'modules.results.sort.state'
}

/** Badge d'état : texte (jamais la couleur seule), explication en infobulle ET lue par les lecteurs d'écran. */
function StateBadge({ badge }: { badge: ResultBadge }): JSX.Element {
  const hint = resultBadgeHint(badge)
  return (
    <span className={`rs-pill rs-pill--${badge}`} title={hint}>
      {resultBadgeLabel(badge)}
      <span className="rs-sr">{` — ${hint}`}</span>
    </span>
  )
}

/** Avatar rond : la photo du magasin si elle est là, sinon les initiales sur la teinte du site. */
function Avatar({ model, photo, size }: { model: ResultCardModel; photo: string | undefined; size: 'lg' | 'sm' }): JSX.Element {
  return (
    <span className={`rs-avatar rs-avatar--${size} rs-hue-${model.hue}`} aria-hidden="true">
      {photo ? <img src={photo} alt="" loading="lazy" decoding="async" draggable={false} /> : model.initials || model.siteLetter}
    </span>
  )
}

/** La ligne a un aperçu : nom, présentation ou photo (même en attente, ou rangée en bannière). */
function hasPreview(model: ResultCardModel): boolean {
  return model.displayName !== '' || model.bio !== '' || model.hasPhoto
}

/** Nom principal d'une ligne de compte avec aperçu : nom affiché, sinon @pseudo, sinon le site. */
function previewName(model: ResultCardModel): string {
  return model.displayName || (model.handle !== '' ? `@${model.handle}` : model.site)
}

interface ItemProps {
  model: ResultCardModel
  canEdit: boolean
  checked: boolean
  /**
   * true si AUCUNE ligne de la liste n'a d'aperçu (Sherlock, liste ancienne) : l'outil ne
   * relève pas d'aperçu, la carte ne dit donc pas que « le site » n'en donne pas.
   */
  previewless: boolean
  /** Data-URL de la photo de profil (magasin du tableau), ou undefined. */
  photo: string | undefined
  onToggle: (itemId: string) => void
  onLocate: (nodeId: string) => void
  onOpenLink: (url: string) => void
  onCopyLink: (url: string) => void
}

function LocateButton({ site, nodeId, onLocate }: { site: string; nodeId: string; onLocate: (nodeId: string) => void }): JSX.Element {
  return (
    <button
      type="button"
      className="rs-icon-btn"
      title={t('modules.results.locate')}
      aria-label={`${t('modules.results.locate')} — ${site}`}
      onClick={() => onLocate(nodeId)}
    >
      <LocateFixed size={14} aria-hidden="true" />
    </button>
  )
}

function CopyButton({ model, link, onCopyLink, bare }: { model: ResultCardModel; link: string; onCopyLink: (url: string) => void; bare?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      className={bare ? 'rs-icon-btn rs-icon-btn--bare' : 'rs-icon-btn'}
      title={t('modules.results.copyLink')}
      aria-label={`${t('modules.results.copyLink')} — ${model.site}`}
      onClick={() => onCopyLink(link)}
    >
      <Copy size={bare ? 13 : 14} aria-hidden="true" />
    </button>
  )
}

/** Fin de carte : « Déjà sur le tableau » + voir, ou la case « Sur le tableau » (éditeur), ou rien (visiteur). */
function BoardAction({ model, canEdit, checked, onToggle, onLocate }: ItemProps): JSX.Element | null {
  const nodeId = model.onBoardNodeId
  if (nodeId !== null) {
    return (
      <span className="rs-onboard">
        <span className="rs-pill rs-pill--board">{t('modules.results.alreadyOnBoard')}</span>
        <LocateButton site={model.site} nodeId={nodeId} onLocate={onLocate} />
      </span>
    )
  }
  if (!canEdit) return null
  return (
    <label className="rs-pick">
      <input
        type="checkbox"
        checked={checked}
        onChange={() => onToggle(model.id)}
        aria-label={t('modules.results.pickAria', { name: model.site })}
      />
      {t('modules.results.pick')}
    </label>
  )
}

/** Bloc d'information d'une carte : aperçu du profil, « pas d'aperçu », ou titre et détails (autres types). */
function CardInfo({ model, photo, previewless }: { model: ResultCardModel; photo: string | undefined; previewless: boolean }): JSX.Element | null {
  if (model.kind === 'generic') {
    const showTitle = model.title !== model.site
    if (!showTitle && model.details.length === 0) return null
    return (
      <div className="rs-card__generic">
        {showTitle && (
          <span dir="auto" className="rs-card__name rs-card__name--generic" title={model.title}>
            {model.title}
          </span>
        )}
        {model.details.length > 0 && (
          <p className="rs-card__bio" title={model.details.join('\n')}>
            {model.details.join(' · ')}
          </p>
        )}
      </div>
    )
  }
  // Autres champs relevés par l'outil (pays, abonnés…) : une ligne discrète, tout en infobulle.
  const details =
    model.details.length > 0 ? (
      <span className="rs-card__details" title={model.details.join('\n')}>
        {model.details.join(' · ')}
      </span>
    ) : null
  if (!hasPreview(model) && previewless) {
    // Outil sans aperçu (Sherlock, liste ancienne) : le pseudo seul, sans avatar vide ni
    // phrase répétée sur chaque carte.
    if (model.handle === '' && details === null) return null
    return (
      <>
        {model.handle !== '' && <span className="rs-card__handle rs-card__handle--lone cm-mono">@{model.handle}</span>}
        {details}
      </>
    )
  }
  if (!hasPreview(model)) {
    return (
      <>
        <div className="rs-card__who">
          <span className="rs-avatar rs-avatar--lg rs-avatar--empty" aria-hidden="true">
            <UserRound size={18} />
          </span>
          <span className="rs-card__names">
            {model.handle !== '' && <span className="rs-card__handle rs-card__handle--lone cm-mono">@{model.handle}</span>}
            <span className="rs-card__nopreview">{t('modules.results.noPreview')}</span>
          </span>
        </div>
        {details}
      </>
    )
  }
  const name = previewName(model)
  return (
    <>
      <div className="rs-card__who">
        <Avatar model={model} photo={photo} size="lg" />
        <span className="rs-card__names">
          <span dir="auto" className="rs-card__name" title={name}>
            {name}
          </span>
          {model.displayName !== '' && model.handle !== '' && <span className="rs-card__handle cm-mono">@{model.handle}</span>}
        </span>
      </div>
      {model.bio !== '' && (
        <p dir="auto" className="rs-card__bio" title={model.bio}>
          {model.bio}
        </p>
      )}
      {details}
    </>
  )
}

/** Format « Cartes » : une carte de la grille. */
const ResultCard = memo(function ResultCard(props: ItemProps): JSX.Element {
  const { model, checked, photo, previewless, onOpenLink, onCopyLink } = props
  const { link } = model
  const openLabel = model.kind === 'account' ? t('modules.results.openProfile') : t('modules.results.openLink')
  const className = `rs-card${checked ? ' rs-card--picked' : ''}${model.onBoardNodeId !== null ? ' rs-card--on' : ''}`
  return (
    <li className={className} data-item-id={model.id}>
      <div className="rs-card__head">
        <span className={`rs-tile rs-hue-${model.hue}`} aria-hidden="true">
          {model.siteLetter}
        </span>
        <span className="rs-card__site" title={model.title}>
          {model.site}
        </span>
        {model.categoryLabel !== '' && <span className="rs-card__cat">· {model.categoryLabel}</span>}
        <span className="rs-grow" />
        {model.badge && <StateBadge badge={model.badge} />}
      </div>
      <CardInfo model={model} photo={photo} previewless={previewless} />
      {link !== null && (
        <div className="rs-card__url cm-mono" title={link}>
          {model.linkText}
        </div>
      )}
      <div className="rs-card__actions">
        {link !== null && (
          <>
            <button type="button" className="rs-open" aria-label={`${openLabel} — ${model.site}`} onClick={() => onOpenLink(link)}>
              {openLabel}
              <ExternalLink size={13} aria-hidden="true" />
            </button>
            <CopyButton model={model} link={link} onCopyLink={onCopyLink} />
          </>
        )}
        <span className="rs-grow" />
        <BoardAction {...props} />
      </div>
    </li>
  )
})

/** Cellule « Profil » de la liste. */
function LineProfile({ model, photo, previewless }: { model: ResultCardModel; photo: string | undefined; previewless: boolean }): JSX.Element {
  if (model.kind === 'generic') {
    return (
      <span className="rs-profile__text">
        <span dir="auto" className="rs-profile__name" title={model.title}>
          {model.title}
        </span>
        {model.details.length > 0 && (
          <span className="rs-profile__sub" title={model.details.join('\n')}>
            {model.details.join(' · ')}
          </span>
        )}
      </span>
    )
  }
  if (!hasPreview(model)) {
    return (
      <span className="rs-profile rs-profile--none" title={model.details.length > 0 ? model.details.join('\n') : undefined}>
        {model.handle !== '' && <span className="rs-profile__handle cm-mono">@{model.handle}</span>}
        {/* « pas d'aperçu » seulement quand l'outil en relève ailleurs dans la liste. */}
        {!previewless && (
          <span className="rs-profile__sub">
            {model.handle !== '' ? '· ' : ''}
            {t('modules.results.noPreviewShort')}
          </span>
        )}
        {/* Liste ancienne sans pseudo : les autres champs, sinon l'adresse du profil (jamais
            une colonne vide). */}
        {previewless && model.handle === '' && (
          <span className="rs-profile__sub" title={model.details.length > 0 ? undefined : model.title}>
            {model.details.length > 0 ? model.details.join(' · ') : model.linkText || model.title}
          </span>
        )}
      </span>
    )
  }
  const name = previewName(model)
  // Seconde ligne : présentation, sinon les autres champs relevés, sinon le pseudo.
  const second =
    model.bio !== ''
      ? model.bio
      : model.details.length > 0
        ? model.details.join(' · ')
        : model.displayName !== '' && model.handle !== ''
          ? `@${model.handle}`
          : ''
  return (
    <span className="rs-profile">
      <Avatar model={model} photo={photo} size="sm" />
      <span className="rs-profile__text">
        <span dir="auto" className="rs-profile__name" title={name}>
          {name}
        </span>
        {second !== '' && (
          <span dir="auto" className="rs-profile__sub" title={second}>
            {second}
          </span>
        )}
      </span>
    </span>
  )
}

interface LineProps extends ItemProps {
  showCategory: boolean
  showBadge: boolean
}

/** Format « Liste » : une ligne du tableau. */
const ResultLine = memo(function ResultLine(props: LineProps): JSX.Element {
  const { model, canEdit, checked, photo, previewless, showCategory, showBadge, onToggle, onLocate, onOpenLink, onCopyLink } = props
  const { link } = model
  const nodeId = model.onBoardNodeId
  const category = model.categoryLabel || categoryLabel(undefined)
  return (
    <tr className={`rs-row${checked ? ' rs-row--picked' : ''}${nodeId !== null ? ' rs-row--on' : ''}`} data-item-id={model.id}>
      <td className="rs-td rs-td--pick">
        {nodeId !== null ? (
          <LocateButton site={model.site} nodeId={nodeId} onLocate={onLocate} />
        ) : (
          canEdit && (
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggle(model.id)}
              aria-label={t('modules.results.pickAria', { name: model.site })}
            />
          )
        )}
      </td>
      <td className="rs-td">
        <span className="rs-site">
          <span className={`rs-tile rs-tile--sm rs-hue-${model.hue}`} aria-hidden="true">
            {model.siteLetter}
          </span>
          <span className="rs-site__text">
            <span className="rs-site__name" title={model.title}>
              {model.site}
            </span>
            {(nodeId !== null || showCategory) && (
              <span className="rs-site__sub">
                {/* Catégorie montrée ICI seulement quand la fenêtre est trop étroite pour sa
                    colonne (results.css) : la colonne disparaît, l'information reste. */}
                {showCategory && <span className="rs-site__cat">{category}</span>}
                {nodeId !== null && <span className="rs-site__note">{t('modules.results.alreadyOnBoard')}</span>}
              </span>
            )}
          </span>
        </span>
      </td>
      <td className="rs-td">
        <LineProfile model={model} photo={photo} previewless={previewless} />
      </td>
      {showCategory && <td className="rs-td rs-td--dim rs-td--cat">{category}</td>}
      {showBadge && <td className="rs-td">{model.badge && <StateBadge badge={model.badge} />}</td>}
      <td className="rs-td">
        {link !== null ? (
          <span className="rs-linkcell">
            <button
              type="button"
              className="rs-link"
              title={link}
              aria-label={`${t('modules.results.openLink')} — ${model.site}`}
              onClick={() => onOpenLink(link)}
            >
              <span className="rs-link__text">{t('modules.results.openLink')}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </button>
            <CopyButton model={model} link={link} onCopyLink={onCopyLink} bare />
          </span>
        ) : (
          <span className="rs-td--dim">{t('modules.results.noLink')}</span>
        )}
      </td>
    </tr>
  )
})

/**
 * v2.0 (T-0018, C16) — nom proposé de l'export de la liste : l'outil, JAMAIS la cible
 * (Windows garde les noms de fichier en historique). Coupé à 60 pour que le main, qui recoupe
 * à 80, garde le suffixe ; il nettoie encore le nom (safeDefaultPath).
 */
function resultListFileName(tool: string, extension: 'csv' | 'md'): string {
  const base = tool.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'liste'
  return `${base}_resultats.${extension}`
}

/** « libellé : valeur » avec la ponctuation de la langue de l'interface. */
function formatPair(label: string, value: string): string {
  return t('modules.results.pair', { label, value })
}

/** Id de la première ligne (ou carte) visible dans la zone défilante ; null tout en haut. */
function firstVisibleItemId(box: HTMLElement | null): string | null {
  if (!box || box.scrollTop <= 0) return null
  const head = box.querySelector('thead')
  const top = box.getBoundingClientRect().top + (head ? head.getBoundingClientRect().height : 0)
  for (const element of box.querySelectorAll<HTMLElement>('[data-item-id]')) {
    if (element.getBoundingClientRect().bottom > top + 1) return element.dataset.itemId ?? null
  }
  return null
}

/** Ramène la ligne `itemId` en haut de la zone défilante (sous l'en-tête collant de la liste). */
function scrollItemToTop(box: HTMLElement | null, itemId: string): void {
  if (!box) return
  for (const element of box.querySelectorAll<HTMLElement>('[data-item-id]')) {
    if (element.dataset.itemId !== itemId) continue
    const head = box.querySelector('thead')
    const offset = head ? head.getBoundingClientRect().height : 0
    box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top - offset
    return
  }
}

const VIEW_MODES: ReadonlyArray<{ mode: ResultsViewMode; icon: typeof List; label: 'modules.results.view.list' | 'modules.results.view.cards' }> = [
  { mode: 'cards', icon: LayoutGrid, label: 'modules.results.view.cards' },
  { mode: 'list', icon: List, label: 'modules.results.view.list' }
]

export function ResultsDialog({ nodes, onPromote, onLocate }: ResultsDialogProps): JSX.Element | null {
  const nodeId = useResultsDialog((state) => state.nodeId)
  const close = useResultsDialog((state) => state.close)
  const mode = useSettings((state) => state.resultsView)
  const setMode = useSettings((state) => state.setResultsView)
  const pushToast = useToasts((state) => state.push)
  const { canEdit, openExternal, handle } = useBoardContext()
  const card = nodeId !== null ? nodes.find((node) => node.id === nodeId) : undefined
  const list = card?.kind === 'entity' ? card.results : undefined

  const [query, setQuery] = useState('')
  /** Tri choisi (null = tri par défaut de la liste). */
  const [sortChoice, setSortChoice] = useState<ResultsSort | null>(null)
  const [stateFilter, setStateFilter] = useState<ResultStateFilter>('all')
  const [category, setCategory] = useState('')
  const [hideOnBoard, setHideOnBoard] = useState(false)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const deferredQuery = useDeferredValue(query)

  // Autre fiche ouverte : vue et sélection repartent de zéro (le format, lui, est gardé).
  useEffect(() => {
    setQuery('')
    setSortChoice(null)
    setStateFilter('all')
    setCategory('')
    setHideOnBoard(false)
    setPicked(new Set())
  }, [nodeId])

  // Fiche supprimée ou liste disparue pendant l'affichage (pair, annulation) : fermeture.
  const gone = nodeId !== null && !list
  useEffect(() => {
    if (gone) close()
  }, [gone, close])

  const sorts = useMemo(() => (list ? availableSorts(list) : []), [list])
  const sort: ResultsSort = list ? (sortChoice !== null && sorts.includes(sortChoice) ? sortChoice : defaultSort(list)) : 'site'
  const view = useMemo(
    () => (list ? resultsView(list, nodes, { query: deferredQuery, sort, hideOnBoard, state: stateFilter, category }) : null),
    [list, nodes, deferredQuery, sort, hideOnBoard, stateFilter, category]
  )
  /**
   * Modèles d'affichage. `nodes` est un tableau NEUF à chaque transaction du tableau (un
   * pair déplace une fiche, une recherche écrit) : la vue est alors recalculée, mais le
   * modèle d'une ligne inchangée garde son identité (reuseCardModels) — seules les lignes
   * réellement modifiées sont redessinées (ResultLine / ResultCard sont mémoïsées).
   */
  const modelCache = useRef<Map<string, ResultCardModel>>(new Map())
  const models = useMemo(() => {
    if (!view || !list) {
      modelCache.current = new Map()
      return []
    }
    const reused = reuseCardModels(
      modelCache.current,
      view.rows.map((row) => resultCardModel(row, formatPair))
    )
    modelCache.current = reused.byId
    return reused.models
  }, [view, list])
  const synth = useMemo(() => (list ? synthesis(list) : null), [list])
  const previewless = useMemo(() => (list ? !listHasPreview(list) : false), [list])
  // UN abonnement aux photos de toute la liste (cartes, lignes et synthèse partagent la table).
  const photoHashes = useMemo(() => (synth ? synth.photos.map((photo) => photo.hash) : []), [synth])
  const photoUrls = useFileDataUrls(handle, photoHashes)

  /** Lignes AFFICHÉES encore disponibles (cases à cocher, « tout sélectionner »). */
  const availableShown = useMemo(() => (view ? selectableIds(view.rows) : []), [view])
  /** Sélection utile : seulement des lignes encore disponibles de CETTE liste (un pair
   *  vient de sortir une ligne cochée → elle se décoche toute seule). Un visiteur ne
   *  sélectionne rien (droit d'écriture perdu fenêtre ouverte compris). */
  const selection = useMemo(() => (list ? activeSelection(canEdit, picked, list, nodes) : []), [canEdit, list, nodes, picked])
  const selected = useMemo(() => new Set(selection), [selection])
  // Une ligne sortie (par moi ou par un pair) quitte la sélection POUR DE BON : si sa fiche
  // est supprimée plus tard, elle ne redevient pas cochée en silence. Les lignes non
  // sorties (plafond d'une action) restent cochées.
  useEffect(() => {
    if (canEdit && list && picked.size !== selection.length) setPicked(new Set(selection))
  }, [canEdit, list, picked, selection])

  const scrollRef = useRef<HTMLDivElement | null>(null)

  const toggle = useCallback((itemId: string) => {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }, [])
  const locate = useCallback(
    (id: string) => {
      close()
      onLocate(id)
    },
    [close, onLocate]
  )
  const copyLink = useCallback(
    (url: string) => {
      const failed = (): void => pushToast(t('modules.results.copyFailed'), 'error')
      const api = typeof window !== 'undefined' ? window.cosint : undefined
      if (!api?.copyText) return failed()
      api.copyText(url).then((ok) => (ok ? pushToast(t('modules.results.linkCopied'), 'success') : failed()), failed)
    },
    [pushToast]
  )
  /**
   * v2.0 (T-0018, C16) : export de TOUTE la liste (pas seulement les lignes affichées), en CSV
   * ou en Markdown, neutralisé par lib/resultListExport. Éditeurs seulement.
   */
  const exportList = useCallback(
    async (format: 'csv' | 'md') => {
      if (!canEdit || !list) return
      const api = typeof window !== 'undefined' ? window.cosint : undefined
      try {
        const name = resultListFileName(list.tool, format)
        const result =
          format === 'csv'
            ? await api?.saveCsv(name, exportResultListCsv(list, nodes))
            : await api?.saveReport(name, buildResultListMarkdown(list, nodes))
        if (result?.saved) pushToast(t(format === 'csv' ? 'journal.results.csvDone' : 'journal.results.mdDone'), 'success')
        else if (!result || result.error) pushToast(t('export.failed'), 'error')
      } catch (error) {
        pushToast(t('export.error', { message: String(error) }), 'error')
      }
    },
    [canEdit, list, nodes, pushToast]
  )

  if (nodeId === null || !card || !list || !view || !synth) return null

  const accounts = list.type === 'account_profile'
  const allShownPicked = allShownSelected(selected, availableShown)
  const toggleAll = (): void => setPicked((current) => toggleAllShown(current, selected, availableShown))
  const promoteSelection = (): void => {
    if (selection.length === 0) return
    // Ordre AFFICHÉ : si le plafond de l'action coupe la sortie, ce sont les premières
    // lignes vues qui sortent. La sélection n'est pas vidée : les lignes sorties la
    // quittent d'elles-mêmes, les autres restent cochées.
    onPromote(nodeId, orderedSelection(selection, view.rows))
  }
  /** Vue vide : la bonne phrase et le bon bouton (jamais effacer une recherche innocente). */
  const emptyReason = emptyViewReason(view, deferredQuery, hideOnBoard)
  const resetFilters = (): void => {
    if (emptyReason === 'search' || emptyReason === 'mixed') setQuery('')
    if (emptyReason !== 'search') {
      setStateFilter('all')
      setCategory('')
      setHideOnBoard(false)
    }
  }
  /** Bascule Cartes / Liste : la première ligne visible reste la première ligne visible. */
  const switchMode = (value: ResultsViewMode): void => {
    if (value === mode) return
    const anchor = firstVisibleItemId(scrollRef.current)
    setMode(value)
    if (anchor !== null && typeof requestAnimationFrame === 'function') {
      // Après le rendu du nouveau format, avant l'affichage.
      requestAnimationFrame(() => scrollItemToTop(scrollRef.current, anchor))
    }
  }

  // ——— En-tête : outil, « cible — N profils trouvés », résumé daté ———
  const seed = nodes.find((node) => node.id === list.seedId)
  const target = seed?.title.trim() ?? ''
  const plainTitle = card.title || list.autoTitle || list.tool
  const headline =
    target !== ''
      ? tn(accounts ? 'modules.results.headline.account' : 'modules.results.headline.other', view.total, { target })
      : plainTitle
  // La cible est ISOLÉE (<bdi>) : un pseudo écrit de droite à gauche ne fait pas passer
  // « — 78 » devant lui.
  const titleContent =
    target !== '' && headline.startsWith(target) ? (
      <>
        <bdi>{target}</bdi>
        <span className="rs-title-rest">{headline.slice(target.length)}</span>
      </>
    ) : undefined
  const summary = summaryWithoutStamp(list.summary)
  const date = list.updatedAt > 0 ? formatDateTime(list.updatedAt) : ''
  // Sans résumé du module (Sherlock, Maigret, liste ancienne) : ce que le titre et la ligne
  // de l'outil ne disent pas déjà — le nombre de lignes (seulement sans cible dans le
  // titre), puis combien sont sur le tableau, accordés au nombre.
  const fallback = [
    target === '' ? tn('modules.results.rowsCount', view.total) : '',
    t('modules.results.onBoardCount', { count: view.onBoard })
  ]
  const subtitle = [...(summary !== '' ? [summary] : fallback), date].filter((part) => part !== '').join(' · ')

  const notices = resultListNotices(list)
  const hiddenPicked = hiddenSelectionCount(selection, view.rows)
  const shownQuery = deferredQuery.trim()
  const showCategory = view.categories.length > 0 || list.items.some((item) => !!item.category)
  const showBadge = view.filterable
  const shownPhotos = synth.photos.slice(0, SYNTHESIS_MAX_PHOTOS)
  const shownNames = synth.names.slice(0, SYNTHESIS_MAX_NAMES)
  const itemProps = { canEdit, previewless, onToggle: toggle, onLocate: locate, onOpenLink: openExternal, onCopyLink: copyLink }
  const selectionLabel = resultsSelectionLabel(selection.length, accounts)
  /** Rangée des catégories (seconde rangée de la barre) : seulement s'il y a des puces. */
  const categoryRow = view.categories.length > 0
  const hideOnBoardCheck = (
    <label className="rs-check" title={t('modules.results.hideOnBoard')}>
      <input type="checkbox" checked={hideOnBoard} onChange={(event) => setHideOnBoard(event.target.checked)} />
      <span className="rs-check__label">{t('modules.results.hideOnBoard')}</span>
    </label>
  )

  const footer = (
    <>
      <div className="rs-foot">
        {canEdit ? (
          <span className="rs-foot__count" role="status">
            {selectionLabel}
          </span>
        ) : (
          <span className="rs-foot__readonly">{t('modules.results.readOnly')}</span>
        )}
        {selection.length > RESULT_PROMOTE_MAX_NODES && (
          <span className="rs-notice" role="status">
            {t('modules.results.selectionCap', { max: RESULT_PROMOTE_MAX_NODES })}
          </span>
        )}
        {hiddenPicked > 0 && (
          <span className="rs-notice rs-notice--action" role="status">
            {tn('modules.results.hiddenSelectionCount', hiddenPicked)}
            {/* Libellé distinct de « Tout désélectionner » (lignes affichées seulement) : celui-ci
                vide TOUTE la sélection, lignes masquées comprises. */}
            <button type="button" className="cm-btn cm-btn--sm" onClick={() => setPicked(new Set())}>
              {t('modules.results.clearAllSelection')}
            </button>
          </span>
        )}
        {notices.length > 0 && (
          // Fenêtre basse : ces avis (informatifs) tiennent sur UNE ligne abrégée, le texte
          // complet en infobulle (results.css) ; ailleurs, chacun sur sa ligne.
          <span className="rs-foot__notices" title={notices.join('\n')}>
            {notices.map((notice) => (
              <span key={notice} className="rs-notice">
                {notice}
              </span>
            ))}
          </span>
        )}
      </div>
      {canEdit && (
        <div className="rs-foot__actions">
          {/* v2.0 (T-0018, C16) : toute la liste, quels que soient les filtres. */}
          <button type="button" className="rs-btn" disabled={list.items.length === 0} onClick={() => void exportList('csv')}>
            {t('journal.results.exportCsv')}
          </button>
          <button type="button" className="rs-btn" disabled={list.items.length === 0} onClick={() => void exportList('md')}>
            {t('journal.results.exportMd')}
          </button>
          <button type="button" className="rs-btn" disabled={availableShown.length === 0} onClick={toggleAll}>
            {allShownPicked ? t('modules.results.unselectAllShown') : t('modules.results.selectAllShown')}
          </button>
          <button type="button" className="rs-btn rs-btn--primary" disabled={selection.length === 0} onClick={promoteSelection}>
            {t('modules.results.promotePicked')}
          </button>
        </div>
      )}
    </>
  )

  return (
    <Modal
      title={headline}
      titleContent={titleContent}
      kicker={list.tool}
      subtitle={subtitle}
      onClose={close}
      className="rs-modal"
      footer={footer}
    >
      {(shownPhotos.length > 0 || shownNames.length > 0) && (
        <section className="rs-synth" aria-label={t('modules.results.synthesis')}>
          {shownPhotos.length > 0 && (
            <div className="rs-synth__col rs-synth__col--photos">
              <div className="rs-synth__title">
                {t('modules.results.photosFound')} <span className="rs-synth__count">({synth.photos.length})</span>
              </div>
              <ul className="rs-synth__faces">
                {shownPhotos.map((photo) => {
                  const url = photoUrls.get(photo.hash)
                  return (
                    <li key={photo.hash} className={`rs-face rs-hue-${photo.hue}`} title={photo.site}>
                      {url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : <span aria-hidden="true">{photo.initials}</span>}
                      <span className="rs-sr">{photo.site}</span>
                    </li>
                  )
                })}
                {synth.photos.length > shownPhotos.length && (
                  <li className="rs-synth__more">{t('modules.results.moreCount', { count: synth.photos.length - shownPhotos.length })}</li>
                )}
              </ul>
            </div>
          )}
          {shownNames.length > 0 && (
            <div className="rs-synth__col rs-synth__col--names">
              <div className="rs-synth__title">
                {t('modules.results.namesFound')} <span className="rs-synth__count">({synth.names.length})</span>
              </div>
              <div className="rs-synth__names" onWheel={scrollRowSideways}>
                {shownNames.map(({ name }) => (
                  <button
                    key={name}
                    dir="auto"
                    type="button"
                    className="rs-name-chip"
                    title={name}
                    aria-label={t('modules.results.filterOnName', { name })}
                    onClick={() => setQuery(name)}
                  >
                    {name}
                  </button>
                ))}
                {synth.names.length > shownNames.length && (
                  <span className="rs-synth__more">{t('modules.results.moreCount', { count: synth.names.length - shownNames.length })}</span>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Deux rangées : (1) recherche, état, tri, format ; (2) catégories sur UNE
          ligne qui défile de côté + « masquer… ». Sans catégories, une seule rangée. Les
          rangées se replient proprement quand la fenêtre rétrécit (results.css). */}
      <div className="rs-toolbar" role="toolbar" aria-label={t('modules.results.toolbar')}>
        <div className="rs-toolbar__row">
          <label className="rs-search">
            <Search size={14} aria-hidden="true" />
            <span className="rs-sr">{t('modules.results.search')}</span>
            <input
              type="search"
              autoFocus
              value={query}
              placeholder={t('modules.results.searchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // Échap dans une recherche remplie : on l'efface, la fenêtre reste ouverte
                // (sélection, filtres et tri gardés). Un second Échap ferme.
                if (event.key === 'Escape' && query !== '') {
                  event.stopPropagation()
                  event.preventDefault()
                  setQuery('')
                }
              }}
            />
          </label>
          {view.filterable && (
            <div className="rs-chips" role="group" aria-label={t('modules.results.stateFilter')}>
              {RESULT_STATE_FILTERS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className="rs-chip"
                  aria-pressed={view.state === value}
                  title={value === 'all' ? undefined : resultBadgeHint(value)}
                  onClick={() => setStateFilter(value)}
                >
                  {t(`modules.results.stateFilter.${value}`)}{' '}
                  <span className="rs-chip__count">{value === 'all' ? view.matching : view.counts[value]}</span>
                </button>
              ))}
            </div>
          )}
          <span className="rs-grow" />
          {/* « Masquer » (sans rangée de catégories), tri et format restent ensemble, calés à
              droite, même quand la rangée se replie. */}
          <div className="rs-toolbar__view">
            {!categoryRow && hideOnBoardCheck}
            {sorts.length > 1 && (
              <label className="rs-sort">
                <span className="rs-sort__label">{t('modules.results.sort')}</span>
                <select value={sort} onChange={(event) => setSortChoice(event.target.value as ResultsSort)}>
                  {sorts.map((value) => (
                    <option key={value} value={value}>
                      {t(SORT_LABEL[value])}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="rs-seg" role="group" aria-label={t('modules.results.view')}>
              {VIEW_MODES.map(({ mode: value, icon: Icon, label }) => (
                <button
                  key={value}
                  type="button"
                  className="rs-seg__btn"
                  aria-pressed={mode === value}
                  title={t(label)}
                  onClick={() => switchMode(value)}
                >
                  <Icon size={14} aria-hidden="true" />
                  {/* Fenêtre étroite : icône seule à l'écran, libellé gardé pour les lecteurs d'écran. */}
                  <span className="rs-seg__label">{t(label)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        {categoryRow && (
          <div className="rs-toolbar__row rs-toolbar__row--filters">
            <div
              className="rs-chips rs-chips--scroll"
              role="group"
              aria-label={t('modules.results.categoryFilter')}
              onWheel={scrollRowSideways}
            >
              <button type="button" className="rs-chip rs-chip--round" aria-pressed={view.category === ''} onClick={() => setCategory('')}>
                {t('modules.results.categoryFilter.all')} <span className="rs-chip__count">{view.categoryTotal}</span>
              </button>
              {view.categories.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className="rs-chip rs-chip--round"
                  aria-pressed={view.category === entry.key}
                  onClick={() => setCategory(entry.key)}
                >
                  {entry.label} <span className="rs-chip__count">{entry.count}</span>
                </button>
              ))}
            </div>
            {hideOnBoardCheck}
          </div>
        )}
      </div>

      {list.items.length === 0 ? (
        <p className="rs-empty">{t('modules.results.empty')}</p>
      ) : view.rows.length === 0 ? (
        <div className="rs-empty">
          <p>
            {emptyReason === 'search'
              ? t('modules.results.noMatch', { query: shownQuery })
              : t(accounts ? 'modules.results.emptyFilters' : 'modules.results.noMatchFilter')}
          </p>
          <button type="button" className="cm-btn cm-btn--sm" onClick={resetFilters}>
            <X size={13} aria-hidden="true" />
            {emptyReason === 'search' ? t('modules.results.clearSearch') : t('modules.results.resetFilters')}
          </button>
        </div>
      ) : mode === 'cards' ? (
        <div className="rs-scroll" ref={scrollRef}>
          <ul className="rs-cards">
            {models.map((model) => (
              <ResultCard
                key={model.id}
                model={model}
                checked={selected.has(model.id)}
                photo={model.avatarHash !== null ? photoUrls.get(model.avatarHash) : undefined}
                {...itemProps}
              />
            ))}
          </ul>
        </div>
      ) : (
        <div className="rs-scroll" ref={scrollRef}>
          <table className="rs-table">
            <thead>
              <tr>
                <th scope="col" className="rs-th rs-th--pick">
                  <span className="rs-sr">{t('modules.results.col.pick')}</span>
                </th>
                <th scope="col" className="rs-th rs-th--site">
                  {t('modules.results.col.site')}
                </th>
                <th scope="col" className="rs-th">
                  {t(accounts ? 'modules.results.col.profile' : 'modules.results.col.details')}
                </th>
                {showCategory && (
                  <th scope="col" className="rs-th rs-th--cat">
                    {t('modules.results.col.category')}
                  </th>
                )}
                {showBadge && (
                  <th scope="col" className="rs-th rs-th--badge">
                    {t('modules.results.col.badge')}
                  </th>
                )}
                <th scope="col" className="rs-th rs-th--link">
                  {t('modules.results.col.link')}
                </th>
              </tr>
            </thead>
            <tbody>
              {models.map((model) => (
                <ResultLine
                  key={model.id}
                  model={model}
                  checked={selected.has(model.id)}
                  photo={model.avatarHash !== null ? photoUrls.get(model.avatarHash) : undefined}
                  showCategory={showCategory}
                  showBadge={showBadge}
                  {...itemProps}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
