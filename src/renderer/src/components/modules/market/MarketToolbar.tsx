/**
 * Market — barre du Catalogue : recherche, segments Tout / Add-ons / Modules (avec
 * compteurs), tri, « Par pack… », « Actualiser » et « Ouvrir le dossier des modules ». Les segments forment un groupe de boutons radio : flèches gauche /
 * droite pour passer de l'un à l'autre, un seul arrêt de tabulation.
 *
 * v2.0 (T-0017) : « Par pack… » ouvre l'assistant des outils de recherche, qui referme lui-même
 * le Market (même plan de fenêtre modale). Le Market n'est jamais ouvert pour un visiteur.
 */
import { useRef, type KeyboardEvent, type RefObject } from 'react'
import { Boxes, FolderOpen, RefreshCw, Search } from 'lucide-react'
import { useMarket } from '@/store/market'
import { useOnboarding } from '@/store/onboarding'
import { t, type MessageKey } from '@/i18n'
import {
  marketCountLabel,
  MARKET_SEGMENTS,
  MARKET_SORTS,
  type MarketCounts,
  type MarketSegment,
  type MarketSort
} from './marketUi'

interface MarketToolbarProps {
  counts: MarketCounts
  loading: boolean
  /** Modules en cours de première lecture (marketModulesPending) : « Tout » et « Modules » n'ont pas de nombre fiable. */
  pending?: boolean
  searchRef: RefObject<HTMLInputElement>
  /** « Actualiser » : modules du moteur (relecture forcée), Market et add-ons. */
  onRefresh: () => void
  /** « Ouvrir le dossier des modules » (dossier des modules personnels). */
  onOpenFolder: () => void
}

export function MarketToolbar({
  counts,
  loading,
  pending = false,
  searchRef,
  onRefresh,
  onOpenFolder
}: MarketToolbarProps): JSX.Element {
  const query = useMarket((state) => state.query)
  const segment = useMarket((state) => state.segment)
  const sort = useMarket((state) => state.sort)
  const setQuery = useMarket((state) => state.setQuery)
  const setSegment = useMarket((state) => state.setSegment)
  const setSort = useMarket((state) => state.setSort)
  const segmentsRef = useRef<HTMLDivElement>(null)

  const onSegmentKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const index = MARKET_SEGMENTS.indexOf(segment)
    const next = MARKET_SEGMENTS[(index + step + MARKET_SEGMENTS.length) % MARKET_SEGMENTS.length]
    setSegment(next)
    segmentsRef.current?.querySelector<HTMLButtonElement>(`[data-segment="${next}"]`)?.focus()
  }

  return (
    <div className="bd-market__toolbar">
      <div className="bd-market__searchwrap">
        <Search size={14} className="bd-market__searchicon" aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          className="cm-input bd-market__search"
          value={query}
          maxLength={80}
          placeholder={t('modules.market.search')}
          aria-label={t('modules.market.search')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div
        className="bd-market__segments"
        role="radiogroup"
        aria-label={t('modules.market.segmentLabel')}
        ref={segmentsRef}
        onKeyDown={onSegmentKey}
      >
        {MARKET_SEGMENTS.map((value: MarketSegment) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={segment === value}
            tabIndex={segment === value ? 0 : -1}
            data-segment={value}
            className={`bd-market__segment${segment === value ? ' bd-market__segment--active' : ''}`}
            onClick={() => setSegment(value)}
          >
            {t(`modules.market.segment.${value}` as MessageKey)}
            {/* Les add-ons sont déjà lus : seuls « Tout » et « Modules » attendent la liste des modules. */}
            <span className="bd-market__chipcount">{marketCountLabel(counts.segments[value], pending && value !== 'addon')}</span>
          </button>
        ))}
      </div>
      <label className="bd-market__sort">
        {t('modules.market.sort.label')}
        <select className="cm-select" value={sort} onChange={(event) => setSort(event.target.value as MarketSort)}>
          {MARKET_SORTS.map((value) => (
            <option key={value} value={value}>
              {t(`modules.market.sort.${value}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="cm-btn cm-btn--sm"
        onClick={() => useOnboarding.getState().openWizard()}
        title={t('onboarding.market.byPackHint')}
      >
        <Boxes size={14} aria-hidden="true" />
        {t('onboarding.market.byPack')}
      </button>
      <button
        type="button"
        className="cm-btn cm-btn--ghost cm-btn--icon"
        onClick={onRefresh}
        disabled={loading}
        title={t('modules.refresh')}
        aria-label={t('modules.refresh')}
      >
        <RefreshCw size={14} className={loading ? 'bd-modules__spin' : undefined} />
      </button>
      <button
        type="button"
        className="cm-btn cm-btn--ghost cm-btn--icon"
        onClick={onOpenFolder}
        title={t('modules.openUserFolder')}
        aria-label={t('modules.openUserFolder')}
      >
        <FolderOpen size={14} />
      </button>
    </div>
  )
}
