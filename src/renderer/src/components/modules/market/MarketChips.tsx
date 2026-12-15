/**
 * Market — deux rangées de pastilles : type de donnée et état. Une pastille par rangée
 * au plus (un second clic la retire). Une pastille sans résultat est désactivée, jamais
 * masquée : la mise en page ne bouge pas pendant qu'on filtre.
 */
import { MODULE_KINDS } from '@shared/cosintModules'
import { useMarket } from '@/store/market'
import { scrollRowSideways } from '@/lib/wheelScroll'
import { t, type MessageKey } from '@/i18n'
import { marketCountLabel, MARKET_STATE_FILTERS, marketStateKey, type MarketCounts } from './marketUi'

interface MarketChipsProps {
  counts: MarketCounts
  /** true si une recherche ou un filtre est actif (bouton « Effacer les filtres »). */
  filtersActive: boolean
  /** Modules en cours de première lecture : les nombres sont partiels, donc « … » et pastilles non grisées. */
  pending?: boolean
}

export function MarketChips({ counts, filtersActive, pending = false }: MarketChipsProps): JSX.Element {
  const kindFilter = useMarket((state) => state.kindFilter)
  const stateFilter = useMarket((state) => state.stateFilter)
  const setKindFilter = useMarket((state) => state.setKindFilter)
  const setStateFilter = useMarket((state) => state.setStateFilter)
  const clearFilters = useMarket((state) => state.clearFilters)

  // Les pastilles d'une rangée sont groupées à droite de leur libellé : elles se replient
  // sous lui en fenêtre normale, et défilent de côté sur UNE ligne en fenêtre basse
  // (market.css), le libellé et « Effacer les filtres » restant visibles.
  return (
    <div className="bd-market__chips">
      <div className="bd-market__chiprow" role="group" aria-label={t('modules.market.filter.dataType')}>
        <span className="bd-market__chiplabel">{t('modules.market.filter.dataType')}</span>
        <span className="bd-market__chipset" onWheel={scrollRowSideways}>
          {MODULE_KINDS.map((kind) => {
            const active = kindFilter === kind
            return (
              <button
                key={kind}
                type="button"
                className={`bd-market__chip${active ? ' bd-market__chip--active' : ''}`}
                aria-pressed={active}
                disabled={!active && !pending && counts.kinds[kind] === 0}
                onClick={() => setKindFilter(active ? null : kind)}
              >
                {t(`modules.kind.${kind}` as MessageKey)}
                <span className="bd-market__chipcount">{marketCountLabel(counts.kinds[kind], pending)}</span>
              </button>
            )
          })}
        </span>
      </div>
      <div className="bd-market__chiprow" role="group" aria-label={t('modules.market.filter.state')}>
        <span className="bd-market__chiplabel">{t('modules.market.filter.state')}</span>
        <span className="bd-market__chipset" onWheel={scrollRowSideways}>
          {MARKET_STATE_FILTERS.map((state) => {
            const active = stateFilter === state
            return (
              <button
                key={state}
                type="button"
                className={`bd-market__chip${active ? ' bd-market__chip--active' : ''}`}
                aria-pressed={active}
                disabled={!active && !pending && counts.states[state] === 0}
                onClick={() => setStateFilter(active ? null : state)}
              >
                {t(marketStateKey(state))}
                <span className="bd-market__chipcount">{marketCountLabel(counts.states[state], pending)}</span>
              </button>
            )
          })}
        </span>
        {filtersActive && (
          <button type="button" className="cm-btn cm-btn--ghost cm-btn--sm bd-market__clear" onClick={clearFilters}>
            {t('modules.market.filter.clear')}
          </button>
        )}
      </div>
    </div>
  )
}
