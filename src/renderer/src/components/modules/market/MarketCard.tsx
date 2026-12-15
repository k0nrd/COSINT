/**
 * Market — fiche de la grille : un grand bouton (nom, résumé, badges) qui ouvre les
 * détails, et un bouton d'action compact (Installer / Mettre à jour / Réparer / Annuler)
 * pour ne pas avoir à ouvrir la fiche. L'état est toujours écrit en toutes lettres.
 *
 * v2.0 (L7, D12) : badges « Jamais essayé en réel » et « À cocher vous-même » (un pack ne
 * l'installe jamais : le bouton Installer de la fiche reste là ; badge montré tant que le
 * module est disponible, marketShowsOptIn). Leur sens est en infobulle et dans les détails ;
 * le nom lu par un lecteur d'écran les reprend (marketCardLabel).
 */
import { Download, LoaderCircle, Plug, Puzzle, RefreshCw, ShieldAlert, TriangleAlert, Wrench, X } from 'lucide-react'
import { t, type MessageKey } from '@/i18n'
import { riskHint, riskLabel } from '../addons/addonUi'
import {
  marketActionKey,
  marketCardLabel,
  marketCardSummary,
  marketShowsOptIn,
  marketStateLabel,
  marketVersionLine,
  type MarketAction,
  type MarketItem,
  type MarketPlan
} from './marketUi'

/** Types de donnée affichés sur une fiche avant « +N ». */
const MAX_CARD_TYPES = 3

interface MarketCardProps {
  item: MarketItem
  plan: MarketPlan
  onOpen: (id: string) => void
  onAction: (item: MarketItem, action: MarketAction) => void
}

export function actionIcon(action: MarketAction): JSX.Element {
  if (action === 'repair') return <Wrench size={13} />
  if (action === 'update') return <RefreshCw size={13} />
  if (action === 'cancel') return <X size={13} />
  return <Download size={13} />
}

export function MarketCard({ item, plan, onOpen, onAction }: MarketCardProps): JSX.Element {
  const stateClass = item.busy ? 'busy' : item.state
  const versionLine = marketVersionLine(item)
  const extraTypes = item.dataTypes.length - MAX_CARD_TYPES
  const classes = ['bd-marketcard']
  if (item.busy) classes.push('bd-marketcard--busy')
  if (item.enabled === false) classes.push('bd-marketcard--off')

  return (
    <li className={classes.join(' ')}>
      <button
        type="button"
        className="bd-marketcard__open"
        data-market-id={item.id}
        aria-label={marketCardLabel(item)}
        title={t('modules.market.details')}
        onClick={() => onOpen(item.id)}
      >
        <span className="bd-marketcard__head">
          <span className={`bd-marketcard__icon${item.kind === 'addon' ? ' bd-marketcard__icon--addon' : ''}`}>
            {item.kind === 'addon' ? <Plug size={14} /> : <Puzzle size={14} />}
          </span>
          <span className="bd-marketcard__name">{item.name}</span>
        </span>
        <span className={`bd-marketcard__summary${item.summary === '' ? ' bd-marketcard__summary--empty' : ''}`}>
          {marketCardSummary(item, plan)}
        </span>
        <span className="bd-marketcard__badges">
          <span className="bd-modbadge bd-marketbadge--kind">{t(`modules.market.kind.${item.kind}` as MessageKey)}</span>
          <span className={`bd-modbadge bd-marketstate--${stateClass}`}>{marketStateLabel(item)}</span>
          {/* Module refusé au contrôle, ou identifiant en double : à regarder. */}
          {item.flag && (
            <span className="bd-modbadge bd-marketbadge--flag">
              <TriangleAlert size={10} />
              {t(item.flag === 'refused' ? 'modules.state.refused' : 'modules.market.flag.duplicate')}
            </span>
          )}
          {item.neverTried && (
            <span className="bd-modbadge bd-modbadge--warn" title={t('packs.badge.neverTriedHint')}>
              {t('packs.badge.neverTried')}
            </span>
          )}
          {marketShowsOptIn(item) && (
            <span className="bd-modbadge bd-marketbadge--optin" title={t('packs.market.optInHint')}>
              {t('packs.market.optIn')}
            </span>
          )}
          {item.addon && (
            <span className={`bd-risk bd-risk--${item.addon.risk}`} title={riskHint(item.addon.risk)}>
              {item.addon.risk === 'intrusive' && <ShieldAlert size={11} />}
              {riskLabel(item.addon.risk)}
            </span>
          )}
          {item.dataTypes.slice(0, MAX_CARD_TYPES).map((kind) => (
            <span key={kind} className="bd-modbadge">
              {t(`modules.kind.${kind}` as MessageKey)}
            </span>
          ))}
          {extraTypes > 0 && <span className="bd-modbadge">+{extraTypes}</span>}
        </span>
      </button>
      <div className="bd-marketcard__foot">
        {plan.working ? (
          <span className="bd-marketcard__working" role="status">
            <LoaderCircle size={13} className="bd-modules__spin" />
            {t('modules.market.working')}
          </span>
        ) : (
          <span className="bd-marketcard__version">{versionLine ?? ''}</span>
        )}
        {plan.primary !== null && (
          <button
            type="button"
            className={`cm-btn cm-btn--sm${plan.primary === 'cancel' ? '' : ' cm-btn--primary'}`}
            disabled={plan.primary !== 'cancel' && plan.disabled}
            title={plan.blockedBy ? t(plan.blockedBy) : undefined}
            onClick={() => onAction(item, plan.primary as MarketAction)}
          >
            {actionIcon(plan.primary)}
            {t(marketActionKey(plan.primary))}
          </button>
        )}
      </div>
    </li>
  )
}
