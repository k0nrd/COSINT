/**
 * Market — grille des fiches, ligne de résultat (annoncée aux lecteurs d'écran) et états
 * vides. Clavier : les flèches passent d'une fiche à l'autre (position des fiches à l'écran,
 * marketGridMove), Début / Fin vont à la première / dernière, Entrée ouvre les détails.
 *
 * v2.0 (T-0016, L7) — fiches rangées par pack : une <section> par pack (titre, phrase, bouton
 * « Installer le pack (n) »), puis « Autres modules ». Chaque fiche n'apparaît qu'UNE fois
 * (groupMarketItems) : `data-market-id` reste unique, le retour du focus de MarketDialog le
 * suppose. Les flèches passent d'une section à l'autre ; la boîte des sections est la seule
 * zone qui défile. Pendant « Installer le pack », le bouton reste focalisable (aria-disabled)
 * pour que le focus ne tombe pas sur <body>.
 */
import { useRef, type KeyboardEvent } from 'react'
import { Download, FolderInput, LoaderCircle } from 'lucide-react'
import type { PackId } from '@shared/modulePacks'
import { t } from '@/i18n'
import { MarketCard } from './MarketCard'
import {
  marketGridMove,
  marketItemPlan,
  marketSectionDescription,
  marketSectionHeadingId,
  marketSectionTitle,
  type MarketAction,
  type MarketContext,
  type MarketImportPlan,
  type MarketItem,
  type MarketPackPlan,
  type MarketScreen,
  type MarketSection
} from './marketUi'

interface MarketGridProps {
  /** Fiches affichées, rangées par section (groupMarketItems). */
  sections: MarketSection[]
  /** Nombre de fiches affichées (ligne « n résultats »). */
  count: number
  screen: MarketScreen
  ctx: MarketContext
  importPlan: MarketImportPlan
  /** Bouton « Installer le pack » de chaque pack (marketPackPlans, calculé sur TOUTES les fiches). */
  packPlans: Readonly<Record<PackId, MarketPackPlan>>
  /** Suivi « Installation 1 sur 2 : nom… » du pack en cours ; null s'il est inconnu. */
  packProgress: string | null
  onOpen: (id: string) => void
  onAction: (item: MarketItem, action: MarketAction) => void
  onInstallPack: (id: PackId) => void
  onClear: () => void
  onImport: () => void
}

export function MarketGrid({
  sections,
  count,
  screen,
  ctx,
  importPlan,
  packPlans,
  packProgress,
  onOpen,
  onAction,
  onInstallPack,
  onClear,
  onImport
}: MarketGridProps): JSX.Element {
  const groupsRef = useRef<HTMLDivElement>(null)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const groups = groupsRef.current
    const target = event.target as HTMLElement
    if (!groups || !target.classList.contains('bd-marketcard__open')) return
    const cards = Array.from(groups.querySelectorAll<HTMLButtonElement>('.bd-marketcard__open'))
    const index = cards.indexOf(target as HTMLButtonElement)
    if (index === -1) return
    const rects = cards.map((card) => {
      const rect = card.getBoundingClientRect()
      return { top: rect.top, left: rect.left }
    })
    const next = marketGridMove(rects, index, event.key)
    if (next === null) return
    event.preventDefault()
    if (next === index) return
    cards[next].focus()
    cards[next].scrollIntoView({ block: 'nearest' })
  }

  if (screen.view !== 'list') {
    return (
      <div className="bd-market__empty" role="status">
        {screen.message && <p>{t(screen.message)}</p>}
        <div className="bd-market__emptyactions">
          {screen.canClear && (
            <button type="button" className="cm-btn cm-btn--sm" onClick={onClear}>
              {t('modules.market.filter.clear')}
            </button>
          )}
          {screen.offerImport && (
            <button type="button" className="cm-btn cm-btn--sm" onClick={onImport} disabled={importPlan.disabled}>
              <FolderInput size={13} />
              {t('modules.market.import')}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <p className="bd-market__count" aria-live="polite">
        {t('modules.market.results', { count })}
      </p>
      <div className="bd-market__groups" ref={groupsRef} onKeyDown={onKeyDown}>
        {sections.map((section) => {
          const headingId = marketSectionHeadingId(section.id)
          const hintId = `${headingId}-hint`
          const description = marketSectionDescription(section.id)
          const plan = section.id === 'other' ? null : packPlans[section.id]
          const packId = section.id === 'other' ? null : section.id
          return (
            <section key={section.id} className="bd-market__pack" aria-labelledby={headingId}>
              <div className="bd-market__packhead">
                <div className="bd-market__packtext">
                  {/* tabIndex -1 : le focus y revient quand le bouton du pack disparaît. */}
                  <h3 id={headingId} className="bd-market__packtitle" tabIndex={-1}>
                    {marketSectionTitle(section.id)}
                    <span className="bd-market__packcount">{section.items.length}</span>
                  </h3>
                  {/* Infobulle : la phrase entière, même coupée à 2 lignes en fenêtre basse. */}
                  {description !== '' && (
                    <p className="bd-market__packdesc" title={description}>
                      {description}
                    </p>
                  )}
                </div>
                {plan !== null && packId !== null && plan.show && (
                  <button
                    type="button"
                    className="cm-btn cm-btn--sm"
                    // En cours : reste focalisable (sinon le focus tomberait sur <body>).
                    disabled={plan.disabled && !plan.working}
                    aria-disabled={plan.disabled || undefined}
                    aria-describedby={hintId}
                    onClick={() => {
                      if (!plan.disabled) onInstallPack(packId)
                    }}
                  >
                    {plan.working ? <LoaderCircle size={13} className="bd-modules__spin" /> : <Download size={13} />}
                    {t('packs.market.installPack')} ({plan.slugs.length})
                  </button>
                )}
              </div>
              {plan !== null && plan.show && (
                <p id={hintId} className="cm-hint bd-market__packhint">
                  {t('packs.market.installPackHint', { optin: t('packs.market.optIn') })}
                </p>
              )}
              {plan !== null && plan.working && (
                <p className="bd-market__packstatus" role="status">
                  {packProgress ?? t('modules.market.working')}
                </p>
              )}
              <ul className="bd-market__grid">
                {section.items.map((item) => (
                  <MarketCard key={item.id} item={item} plan={marketItemPlan(item, ctx)} onOpen={onOpen} onAction={onAction} />
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </>
  )
}
