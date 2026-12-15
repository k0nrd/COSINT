/**
 * v2.0 (T-0018, L10) — panneau du journal des recherches : une fenêtre (Modal, comme les
 * Résultats et le Diagnostic), réservée aux éditeurs et à l'admin (BoardView ne la monte
 * jamais pour un visiteur, qui ne voit que le tableau et la chronologie).
 *
 *  - sous-titre permanent « Journal de travail, indicatif, non probant » ;
 *  - phrase d'information en bandeau tant que sa version n'a pas été validée sur ce poste
 *    (réglage `lookupLogNoticeSeen`, store/settings.ts) ;
 *  - une ligne par recherche, la plus récente en premier ; outils dépliables ; cible isolée
 *    dans un <bdi> ; état toujours écrit en TEXTE (la couleur ne fait que le souligner) ;
 *    entrées « en conflit » marquées (copies différentes d'un même id, lib/lookupLog.ts) ;
 *  - filtres : recherche libre, puces d'état (`aria-pressed`), opérateur s'il y en a plus d'un ;
 *  - exports CSV et Markdown des lignes AFFICHÉES (filtres appliqués), par les rappels de
 *    BoardView ; « Purger… » pour l'admin seulement, confirmé DANS la même fenêtre (deux
 *    Modal empilées se fermeraient ensemble sur Échap), focus sur Annuler.
 *
 * Le journal est lu par un hook LOCAL (`useLookupLog`, appuyé sur `observeLookupLog`) : jamais
 * dans BoardView, sinon chaque écriture du journal redessinerait tout le tableau. Les entrées
 * viennent d'autres postes : seul ce que rend `readLookupLogState` (nettoyé) est affiché.
 */
import { memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Info, LocateFixed, Search, X } from 'lucide-react'
import type * as Y from 'yjs'
import type { ModuleRunError } from '@shared/cosintModules'
import { moduleDisplayName } from '@shared/moduleNames'
import type { BoardHandle } from '@/sync/BoardDoc'
import { readLookupLogPurge, type LookupLogPurge } from '@/sync/model'
import {
  isLookupLogFull,
  LOOKUP_LOG_NOTICE_VERSION,
  LOOKUP_OUTCOMES,
  observeLookupLog,
  purgeLookupLog,
  readLookupLogState,
  type LookupLogState,
  type LookupLogTool,
  type LookupLogView,
  type LookupOutcome
} from '@/lib/lookupLog'
import { logTypeLabel } from '@/lib/lookupLogExport'
import { formatDateTime, formatNumber, getLocale, t, tn } from '@/i18n'
import { Modal } from '@/components/common/Modal'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { blockedReasonLabel, runErrorMessage } from './moduleUi'
import './lookupLog.css'

// ——— Lecture du journal (hook local) ———

export interface LookupLogSnapshot {
  state: LookupLogState
  /** Dernière purge (ligne « Journal purgé par X le … »), ou null. */
  purge: LookupLogPurge | null
}

const EMPTY_STATE: LookupLogState = Object.freeze({ entries: [], omitted: 0, olderEpoch: 0, distinct: 0, chars: 0 })

/** Lecture défensive : une erreur de lecture donne un journal vide, jamais une fenêtre cassée. */
export function readLookupLogSnapshot(doc: Y.Doc): LookupLogSnapshot {
  try {
    return { state: readLookupLogState(doc), purge: readLookupLogPurge(doc) }
  } catch {
    return { state: EMPTY_STATE, purge: null }
  }
}

/** Journal du tableau, relu à chaque changement de ses entrées ou de sa clé de purge. */
export function useLookupLog(doc: Y.Doc): LookupLogSnapshot {
  const [snapshot, setSnapshot] = useState<LookupLogSnapshot>(() => readLookupLogSnapshot(doc))
  useEffect(() => {
    const refresh = (): void => setSnapshot(readLookupLogSnapshot(doc))
    refresh()
    return observeLookupLog(doc, refresh)
  }, [doc])
  return snapshot
}

// ——— Filtres (fonctions pures, testées dans tests/lookupLogUi.test.ts) ———

export type LookupStateFilter = 'all' | LookupOutcome
export const LOOKUP_STATE_FILTERS: readonly LookupStateFilter[] = ['all', ...LOOKUP_OUTCOMES]

export interface LookupLogFilter {
  /** Recherche libre : cible, opérateur, type de cible, outil (nom, slug, version). */
  query: string
  state: LookupStateFilter
  /** Pseudo exact de l'opérateur ; '' = tous. */
  operator: string
}

/** Une entrée et sa clé d'affichage (unique même pour des copies en conflit d'un même id). */
export interface LookupLogRowModel {
  key: string
  entry: LookupLogView
}

/** Clés d'affichage : l'id, puis `id#2`, `id#3`… pour les copies différentes d'un même id. */
export function keyedLookupRows(entries: readonly LookupLogView[]): LookupLogRowModel[] {
  const seen = new Map<string, number>()
  return entries.map((entry) => {
    const count = (seen.get(entry.id) ?? 0) + 1
    seen.set(entry.id, count)
    return { key: count === 1 ? entry.id : `${entry.id}#${count}`, entry }
  })
}

/** États distincts des outils d'une recherche, dans l'ordre fixe de LOOKUP_OUTCOMES. */
export function entryOutcomes(entry: Pick<LookupLogView, 'tools'>): LookupOutcome[] {
  const present = new Set(entry.tools.map((tool) => tool.outcome))
  return LOOKUP_OUTCOMES.filter((outcome) => present.has(outcome))
}

/** Opérateurs distincts, triés (choix proposé seulement s'il y en a plus d'un). */
export function lookupLogOperators(entries: readonly LookupLogView[]): string[] {
  return [...new Set(entries.map((entry) => entry.by))].sort((a, b) => a.localeCompare(b))
}

function normalizeSearch(text: string): string {
  return text.normalize('NFKC').toLowerCase()
}

/** Nom affiché d'un outil : nom traduit du catalogue, sinon son slug. */
function toolName(tool: Pick<LookupLogTool, 'slug'>): string {
  return moduleDisplayName(tool.slug, getLocale())
}

/** Texte cherché d'une entrée, gardé par objet et par langue (un journal relu à chaque écriture). */
const searchCache = new WeakMap<object, { locale: string; text: string }>()

function searchText(entry: LookupLogView): string {
  const locale = getLocale()
  const cached = searchCache.get(entry)
  if (cached && cached.locale === locale) return cached.text
  const parts = [entry.target, entry.by, logTypeLabel(entry)]
  for (const tool of entry.tools) parts.push(tool.slug, toolName(tool), tool.version)
  const text = normalizeSearch(parts.join('\n'))
  searchCache.set(entry, { locale, text })
  return text
}

function matchesQuery(entry: LookupLogView, terms: readonly string[]): boolean {
  if (terms.length === 0) return true
  const text = searchText(entry)
  return terms.every((term) => text.includes(term))
}

function queryTerms(query: string): string[] {
  return normalizeSearch(query)
    .split(/\s+/)
    .filter((term) => term !== '')
}

/**
 * Lignes gardées par les filtres, dans l'ordre reçu. État : au moins un outil dans cet état.
 * Recherche : chaque mot doit apparaître (cible, opérateur, type, outils).
 */
export function filterLookupRows<T extends { entry: LookupLogView }>(rows: readonly T[], filter: LookupLogFilter): T[] {
  const terms = queryTerms(filter.query)
  return rows.filter(
    ({ entry }) =>
      (filter.operator === '' || entry.by === filter.operator) &&
      (filter.state === 'all' || entry.tools.some((tool) => tool.outcome === filter.state)) &&
      matchesQuery(entry, terms)
  )
}

/** Compteurs des puces d'état : recherche et opérateur appliqués, état ignoré. */
export function lookupStateCounts(
  rows: readonly { entry: LookupLogView }[],
  filter: Omit<LookupLogFilter, 'state'>
): Record<LookupStateFilter, number> {
  const counts = Object.fromEntries(LOOKUP_STATE_FILTERS.map((value) => [value, 0])) as Record<LookupStateFilter, number>
  for (const row of filterLookupRows(rows, { ...filter, state: 'all' })) {
    counts.all++
    for (const outcome of entryOutcomes(row.entry)) counts[outcome]++
  }
  return counts
}

// ——— Textes ———

const RUN_ERRORS: ReadonlySet<string> = new Set<ModuleRunError>([
  'invalid-request',
  'not-ready',
  'busy',
  'timeout',
  'cancelled',
  'spawn-failed',
  'bad-output',
  'no-eligible-module'
])

/** Code d'erreur → texte ; un code inconnu (autre version, autre poste) reste le code, déjà borné. */
function runErrorText(code: string | undefined): string {
  if (code === undefined || code === '') return ''
  return RUN_ERRORS.has(code) ? runErrorMessage(code as ModuleRunError) : code
}

/** Raison affichée à côté d'un outil : blocage traduit, ou erreur de la recherche. */
function toolReason(tool: LookupLogTool): string {
  if (tool.outcome === 'blocked') return blockedReasonLabel(tool.reason ?? null, tool.slug)
  if (tool.outcome === 'error') return runErrorText(tool.reason)
  return ''
}

function stateLabel(outcome: LookupOutcome): string {
  return t(`journal.state.${outcome}`)
}

function durationText(ms: number): string {
  return t('journal.duration', { seconds: formatNumber(ms / 1000) })
}

// ——— Une recherche ———

export interface LookupLogRowProps {
  rowKey: string
  entry: LookupLogView
  open: boolean
  /** La fiche de départ existe encore sur le tableau : bouton « Montrer la fiche ». */
  locatable: boolean
  onToggle: (key: string) => void
  onLocate: (nodeId: string) => void
}

/** Une recherche : ligne repliée, puis ses outils quand elle est dépliée (`<tbody>` à part). */
export const LookupLogRow = memo(function LookupLogRow({
  rowKey,
  entry,
  open,
  locatable,
  onToggle,
  onLocate
}: LookupLogRowProps): JSX.Element {
  const detailsId = useId()
  const outcomes = entryOutcomes(entry)
  const conflictHint = t('journal.conflict.hint')
  // T-0039 (D-E1-2) : « lignes trouvées par les outils », pas « résultats » : le toast de fin compte ce
  // qui arrive sur le tableau, le journal les lignes brutes des outils (les deux nombres sont justes).
  const counts = [tn('journal.lines', entry.found), ...(entry.added > 0 ? [tn('journal.added', entry.added)] : [])].join(' · ')
  return (
    <tbody className="lj-entry">
      <tr className={open ? 'lj-row lj-row--open' : 'lj-row'}>
        <td className="lj-td lj-td--dim lj-col--date">
          <span className="lj-line">{formatDateTime(entry.at)}</span>
        </td>
        <td className="lj-td lj-col--operator">
          <bdi className="lj-line" title={entry.by}>
            {entry.by}
          </bdi>
        </td>
        <td className="lj-td lj-col--target">
          <div className="lj-target">
            {/* Cible ISOLÉE : un pseudo écrit de droite à gauche ne réordonne pas la ligne. */}
            <bdi className="lj-target__text" title={entry.target}>
              {entry.target}
            </bdi>
            {locatable && entry.seedId !== undefined && (
              <button
                type="button"
                className="lj-icon-btn"
                title={t('journal.locate')}
                aria-label={t('journal.locate')}
                onClick={() => onLocate(entry.seedId as string)}
              >
                <LocateFixed size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="lj-sub">
            <span>{logTypeLabel(entry)}</span>
            {entry.fromFile && <span className="lj-tag">{t('journal.fromFile')}</span>}
            {entry.imported && <span className="lj-tag">{t('journal.imported')}</span>}
            {entry.conflict && (
              <span className="lj-pill lj-pill--conflict" title={conflictHint}>
                {t('journal.conflict')}
                <span className="lj-sr">{` — ${conflictHint}`}</span>
              </span>
            )}
          </div>
        </td>
        <td className="lj-td lj-col--tools">
          <button
            type="button"
            className="lj-toggle"
            aria-expanded={open}
            aria-controls={open ? detailsId : undefined}
            onClick={() => onToggle(rowKey)}
          >
            <ChevronRight size={14} aria-hidden="true" />
            {tn('journal.tools', entry.tools.length)}
          </button>
        </td>
        <td className="lj-td lj-col--result">
          <div className="lj-pills">
            {outcomes.map((outcome) => (
              <span key={outcome} className={`lj-pill lj-pill--${outcome}`}>
                {stateLabel(outcome)}
              </span>
            ))}
          </div>
          <div className="lj-sub">{counts}</div>
        </td>
        <td className="lj-td lj-td--dim lj-col--duration">{durationText(entry.durationMs)}</td>
      </tr>
      {open && (
        <tr className="lj-details" id={detailsId}>
          <td className="lj-td" colSpan={6}>
            <ul className="lj-tools">
              {entry.tools.map((tool) => {
                const reason = toolReason(tool)
                return (
                  <li key={tool.slug} className="lj-tool">
                    <span className="lj-tool__name" title={tool.slug}>
                      {toolName(tool)}
                      {tool.version !== '' && <span className="lj-tool__version">{` ${tool.version}`}</span>}
                    </span>
                    <span className={`lj-pill lj-pill--${tool.outcome}`}>{stateLabel(tool.outcome)}</span>
                    <span className="lj-tool__reason" title={reason || undefined}>
                      {reason}
                    </span>
                    <span className="lj-tool__found">{tn('journal.toolLines', tool.found)}</span>
                  </li>
                )
              })}
            </ul>
            {entry.runError !== undefined && (
              <p className="lj-run">
                <span className="lj-run__label">{t('journal.runError')}</span>
                <span>{runErrorText(entry.runError)}</span>
              </p>
            )}
          </td>
        </tr>
      )}
    </tbody>
  )
})

// ——— Panneau ———

/** Recherches affichées d'un coup (puis « Afficher la suite ») : un journal plein en compte 5 000. */
export const LOOKUP_LOG_PAGE_SIZE = 200

/**
 * Rend le focus dans la fenêtre quand l'élément qui l'avait vient d'être démonté (bandeau
 * validé, confirmation de purge refermée, filtres réinitialisés, dernière page affichée) :
 * `preferred` s'il existe, sinon le CADRE de la
 * Modal (tabIndex -1), trouvé depuis `inside`. Jamais <body> : le piège de tabulation de la
 * Modal est posé sur son cadre, et Tab depuis <body> sortirait de la fenêtre (journal vide :
 * pas de recherche ; après une purge : « Purger… » désactivé).
 */
export function refocusInPanel(preferred: HTMLElement | null, inside: HTMLElement | null): void {
  const target = preferred ?? inside?.closest<HTMLElement>('.cm-modal') ?? null
  target?.focus({ preventScroll: true })
}

export interface LookupLogPanelProps {
  handle: Pick<BoardHandle, 'doc'>
  /** Admin du tableau : bouton « Purger… ». */
  canManageSharing: boolean
  /** Pseudo de l'opérateur local (ligne « purgé par »). */
  author: string
  /** La fiche existe-t-elle encore sur le tableau ? */
  hasNode: (id: string) => boolean
  /** Montre la fiche sur le tableau (le panneau se ferme d'abord). */
  onLocate: (id: string) => void
  /** Exports des lignes AFFICHÉES (filtres appliqués), dans l'ordre chronologique. */
  onExportCsv: (entries: LookupLogView[]) => void
  onExportMarkdown: (entries: LookupLogView[]) => void
  onClose: () => void
}

export function LookupLogPanel({
  handle,
  canManageSharing,
  author,
  hasNode,
  onLocate,
  onExportCsv,
  onExportMarkdown,
  onClose
}: LookupLogPanelProps): JSX.Element {
  const { state, purge } = useLookupLog(handle.doc)
  const noticeSeen = useSettings((s) => s.lookupLogNoticeSeen)
  const setNoticeSeen = useSettings((s) => s.setLookupLogNoticeSeen)
  const pushToast = useToasts((s) => s.push)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [stateFilter, setStateFilter] = useState<LookupStateFilter>('all')
  const [operator, setOperator] = useState('')
  const [limit, setLimit] = useState(LOOKUP_LOG_PAGE_SIZE)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [confirming, setConfirming] = useState(false)
  const noticeTextId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const purgeRef = useRef<HTMLButtonElement>(null)
  /** Zone de la liste, toujours montée hors confirmation : point de départ vers le cadre. */
  const scrollRef = useRef<HTMLDivElement>(null)
  /** Le focus revient au pied après la confirmation (le bouton qui l'a ouverte a été démonté). */
  const refocus = useRef(false)

  // Rappels stables pour les lignes mémoïsées (BoardView peut en donner de neufs à chaque rendu).
  const latest = useRef({ onClose, onLocate })
  latest.current = { onClose, onLocate }
  const locate = useCallback((id: string) => {
    latest.current.onClose()
    latest.current.onLocate(id)
  }, [])
  const toggle = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const rows = useMemo(() => keyedLookupRows(state.entries), [state.entries])
  const operators = useMemo(() => lookupLogOperators(state.entries), [state.entries])
  // Opérateur choisi qui n'a plus d'entrée (purge) : retour à « Tous ».
  const activeOperator = operators.includes(operator) ? operator : ''
  const filtered = useMemo(
    () => filterLookupRows(rows, { query: deferredQuery, state: stateFilter, operator: activeOperator }),
    [rows, deferredQuery, stateFilter, activeOperator]
  )
  const counts = useMemo(
    () => lookupStateCounts(rows, { query: deferredQuery, operator: activeOperator }),
    [rows, deferredQuery, activeOperator]
  )
  /** La plus récente en premier. */
  const shown = useMemo(() => [...filtered].reverse(), [filtered])
  const visible = shown.slice(0, limit)
  /** Exports : les lignes affichées, dans l'ordre chronologique du journal. */
  const exported = useMemo(() => filtered.map((row) => row.entry), [filtered])

  useEffect(() => {
    if (confirming || !refocus.current) return
    refocus.current = false
    const purgeButton = purgeRef.current
    // Après une purge, « Purger… » est désactivé et la recherche démontée : repli sur le cadre.
    refocusInPanel(purgeButton && !purgeButton.disabled ? purgeButton : searchRef.current, scrollRef.current)
  }, [confirming])

  const total = state.entries.length
  const showNotice = noticeSeen < LOOKUP_LOG_NOTICE_VERSION
  const full = isLookupLogFull(state)
  const canPurge = canManageSharing && (state.distinct > 0 || state.olderEpoch > 0)

  const resetPage = (): void => setLimit(LOOKUP_LOG_PAGE_SIZE)
  const resetFilters = (): void => {
    setQuery('')
    setStateFilter('all')
    setOperator('')
    resetPage()
  }
  const cancelPurge = useCallback(() => {
    refocus.current = true
    setConfirming(false)
  }, [])
  const confirmPurge = (): void => {
    refocus.current = true
    setConfirming(false)
    if (!canManageSharing) return
    const count = purgeLookupLog(handle, author)
    pushToast(t('journal.purgeDone', { count }), 'success')
  }

  const footer = confirming ? (
    <div className="lj-foot__actions">
      {/* Focus sur Annuler : Entrée ne purge pas par réflexe. */}
      <button type="button" className="cm-btn" autoFocus onClick={cancelPurge}>
        {t('common.cancel')}
      </button>
      <button type="button" className="cm-btn cm-btn--danger" onClick={confirmPurge}>
        {t('journal.purgeConfirm.confirm')}
      </button>
    </div>
  ) : (
    <>
      <div className="lj-foot">
        <span role="status">{t('journal.shown', { shown: filtered.length, total })}</span>
      </div>
      <div className="lj-foot__actions">
        <button type="button" className="cm-btn" disabled={exported.length === 0} onClick={() => onExportCsv(exported)}>
          {t('journal.exportCsv', { count: exported.length })}
        </button>
        <button
          type="button"
          className="cm-btn"
          disabled={exported.length === 0}
          onClick={() => onExportMarkdown(exported)}
        >
          {t('journal.exportMd', { count: exported.length })}
        </button>
        {canManageSharing && (
          <button
            ref={purgeRef}
            type="button"
            className="cm-btn cm-btn--danger"
            disabled={!canPurge}
            onClick={() => setConfirming(true)}
          >
            {t('journal.purge')}
          </button>
        )}
      </div>
    </>
  )

  const subtitle = `${t('journal.subtitle')} · ${tn('journal.count', total)}`

  return (
    <Modal
      title={t('journal.title')}
      subtitle={subtitle}
      // Pendant la confirmation, Échap (et ✕) reviennent au journal sans purger.
      onClose={confirming ? cancelPurge : onClose}
      className="lj-modal"
      footer={footer}
    >
      {confirming ? (
        <section className="lj-confirm" aria-label={t('journal.purgeConfirm.title')}>
          <h3 className="lj-confirm__title">{t('journal.purgeConfirm.title')}</h3>
          <p className="lj-confirm__body">{t('journal.purgeConfirm.body')}</p>
        </section>
      ) : (
        <>
          <div className="lj-notices">
            {showNotice && (
              <div className="lj-notice" role="note">
                <Info size={16} className="lj-notice__icon" aria-hidden="true" />
                <p className="lj-notice__text" id={noticeTextId}>
                  {t('journal.notice.body')}
                </p>
                {/* Focus ici à l'ouverture : la phrase est lue avec le bouton (aria-describedby). */}
                <button
                  type="button"
                  className="cm-btn cm-btn--sm"
                  autoFocus
                  aria-describedby={noticeTextId}
                  onClick={(event) => {
                    setNoticeSeen(LOOKUP_LOG_NOTICE_VERSION)
                    // Journal vide : pas de recherche, le cadre est pris tant que ce bouton est monté.
                    refocusInPanel(searchRef.current, event.currentTarget)
                  }}
                >
                  {t('journal.notice.ok')}
                </button>
              </div>
            )}
            {full && (
              <p className="lj-alert" role="status">
                {t('journal.full')}
              </p>
            )}
            {state.omitted > 0 && <p className="lj-info">{t('journal.omitted', { count: state.omitted })}</p>}
          </div>

          {total > 0 && (
            <div className="lj-toolbar">
              <label className="lj-search">
                <Search size={14} aria-hidden="true" />
                <span className="lj-sr">{t('journal.search')}</span>
                <input
                  ref={searchRef}
                  type="search"
                  autoFocus={!showNotice}
                  value={query}
                  placeholder={t('journal.search')}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    resetPage()
                  }}
                  onKeyDown={(event) => {
                    // Échap dans une recherche remplie : on l'efface, la fenêtre reste ouverte.
                    if (event.key === 'Escape' && query !== '') {
                      event.stopPropagation()
                      event.preventDefault()
                      setQuery('')
                      resetPage()
                    }
                  }}
                />
              </label>
              <div className="lj-chips" role="group" aria-label={t('journal.col.result')}>
                {LOOKUP_STATE_FILTERS.filter((value) => value === 'all' || value === stateFilter || counts[value] > 0).map(
                  (value) => (
                    <button
                      key={value}
                      type="button"
                      className="lj-chip"
                      aria-pressed={stateFilter === value}
                      onClick={() => {
                        setStateFilter(value)
                        resetPage()
                      }}
                    >
                      {value === 'all' ? t('journal.filter.allStates') : stateLabel(value)}{' '}
                      <span className="lj-chip__count">{counts[value]}</span>
                    </button>
                  )
                )}
              </div>
              {operators.length > 1 && (
                <label className="lj-operator">
                  <span>{t('journal.filter.operator')}</span>
                  <select
                    value={activeOperator}
                    onChange={(event) => {
                      setOperator(event.target.value)
                      resetPage()
                    }}
                  >
                    <option value="">{t('journal.filter.all')}</option>
                    {operators.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="lj-scroll" ref={scrollRef}>
            {total === 0 ? (
              <p className="lj-empty">{t('journal.empty')}</p>
            ) : shown.length === 0 ? (
              <div className="lj-empty">
                <p>{t('journal.noMatch')}</p>
                <button
                  type="button"
                  className="cm-btn cm-btn--sm"
                  onClick={(event) => {
                    // Ce bouton disparaît avec le filtre : le focus passe à la recherche, pas à <body>.
                    refocusInPanel(searchRef.current, event.currentTarget)
                    resetFilters()
                  }}
                >
                  <X size={13} aria-hidden="true" />
                  {t('modules.results.resetFilters')}
                </button>
              </div>
            ) : (
              <>
                <table className="lj-table">
                  <thead>
                    <tr>
                      <th className="lj-th lj-col--date" scope="col">
                        {t('journal.col.date')}
                      </th>
                      <th className="lj-th lj-col--operator" scope="col">
                        {t('journal.col.operator')}
                      </th>
                      <th className="lj-th lj-col--target" scope="col">
                        {t('journal.col.target')}
                      </th>
                      <th className="lj-th lj-col--tools" scope="col">
                        {t('journal.col.tools')}
                      </th>
                      <th className="lj-th lj-col--result" scope="col">
                        {t('journal.col.result')}
                      </th>
                      <th className="lj-th lj-col--duration" scope="col">
                        {t('journal.col.duration')}
                      </th>
                    </tr>
                  </thead>
                  {visible.map(({ key, entry }) => (
                    <LookupLogRow
                      key={key}
                      rowKey={key}
                      entry={entry}
                      open={expanded.has(key)}
                      locatable={entry.seedId !== undefined && hasNode(entry.seedId)}
                      onToggle={toggle}
                      onLocate={locate}
                    />
                  ))}
                </table>
                {shown.length > visible.length && (
                  <div className="lj-more">
                    <button
                      type="button"
                      className="cm-btn cm-btn--sm"
                      onClick={(event) => {
                        // Dernière page : ce bouton va disparaître, le focus passe à la recherche
                        // (sinon il resterait ici, pour la page suivante).
                        if (shown.length - visible.length <= LOOKUP_LOG_PAGE_SIZE) {
                          refocusInPanel(searchRef.current, event.currentTarget)
                        }
                        setLimit((current) => current + LOOKUP_LOG_PAGE_SIZE)
                      }}
                    >
                      {t('journal.showMore', { count: shown.length - visible.length })}
                    </button>
                  </div>
                )}
              </>
            )}
            {purge !== null && (
              <p className="lj-purged">{t('journal.purgedRow', { by: purge.by, date: formatDateTime(purge.at) })}</p>
            )}
            {total > 0 && <p className="lj-clock">{t('journal.clockNote')}</p>}
          </div>
        </>
      )}
    </Modal>
  )
}
