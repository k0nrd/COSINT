/**
 * v2.0 (T-0017, L9) — écran 2 « Que voulez-vous rechercher ? ». Lot C.
 *
 * Contrat gelé : `PacksStep(): JSX.Element` (conteneur sans props), monté par OnboardingDialog
 * (lot B) quand l'écran courant est 'packs'. Le titre de l'écran (h2), le pied (Plus tard, Retour,
 * Suivant) et le focus sont ceux de l'assistant ; « Suivant » appelle applyPacks
 * (onboardingPacks.ts) et l'attend. `PacksStepView` est la vue pure (props seulement), testée par
 * rendu statique dans tests/onboardingPacks.test.ts.
 *
 *  - À son montage (donc après « Commencer », décision n° 8) : relit la liste du Market. À la
 *    première liste lue, et seulement si `packsDraft` est null, pose
 *    `packsDraft = { baseline, selection }` = initialPackSelection(packEnvFrom(useMarket.modules,
 *    settings.disabledModules)). Une relecture n'écrase jamais les cases de l'utilisateur ; la
 *    sélection affichée est le brouillon rebasé sur l'état réel du moment.
 *  - Une carte par pack (8, ordre de PACK_IDS) : case, nom, phrase, comptes, niveau réseau lu dans
 *    la liste du Market, « Contacte : … » repliable, « à cocher vous-même » décochés d'office.
 *    Décocher un pack décoche ses « à cocher » ; « Tout cocher » = checkAllSelection(sélection
 *    affichée) ; « Choix par défaut » = DEFAULT_SELECTION. Personnes n'est jamais coché d'office.
 *  - Résumé des changements toujours visible : HORS de la zone qui défile (`ob-packs__scroll` :
 *    phrases, boutons et cartes), juste au-dessus du pied. Il ne recouvre donc jamais la case qui
 *    a le focus clavier (WCAG 2.4.11), même à 680 × 430. Phrase `onboarding.noSearchNow`.
 *  - Pendant `applying` : suivi des copies et contrôles désactivés ; après un refus, le texte
 *    `onboarding.packs.applyError` ; après un arrêt en route qui laisse des modules manquants
 *    (packsStopNotice sur `lastApply`), `onboarding.packs.stoppedRetry` : le module et la raison,
 *    et « Suivant » reprend le reste (le brouillon est gardé, OnboardingDialog n'avance pas).
 *  - Visiteur : rien (OnboardingDialog ne s'affiche pas non plus) ; aucune relecture.
 */
import { useEffect, useMemo, useState } from 'react'
import type { MarketErrorCode } from '@shared/moduleMarket'
import {
  DEFAULT_SELECTION,
  checkAllSelection,
  initialPackSelection,
  packEnvFrom,
  planPacks,
  type PackId,
  type PackSelection
} from '@shared/modulePacks'
import { t, tn, type MessageKey } from '@/i18n'
import { marketErrorMessage, marketLang, marketPackProgress } from '@/components/modules/market/marketUi'
import { useMarket } from '@/store/market'
import { useOnboarding } from '@/store/onboarding'
import { useSettings } from '@/store/settings'
import {
  editDraft,
  packCards,
  packChangeLines,
  packChangeSummary,
  packContactsLine,
  packNetworkLine,
  packsLoadState,
  packsStopNotice,
  setOptInChecked,
  setPackChecked,
  shownSelection,
  usePacksApplyRun,
  type PackCardModel,
  type PackChangeSummary,
  type PacksLoad,
  type PacksStopNotice
} from './onboardingPacks'
import './onboardingPacks.css'

export interface PacksStepViewProps {
  /** false pour un visiteur : rendu vide. */
  canEdit: boolean
  load: PacksLoad
  cards: readonly PackCardModel[]
  /** Résumé du plan pour la sélection affichée ; null tant que les cartes ne sont pas prêtes. */
  summary: PackChangeSummary | null
  applying: boolean
  /** « Installation 1 sur 3 : nom… » pendant les copies ; null sinon. */
  progress: string | null
  /** Refus de la dernière application (rien n'a changé) ; null sinon. */
  applyError: MarketErrorCode | null
  /** Arrêt en route avec des modules manquants (packsStopNotice) ; null sinon. */
  stopNotice: PacksStopNotice | null
  onTogglePack: (id: PackId, checked: boolean) => void
  onToggleOptIn: (slug: string, checked: boolean) => void
  onCheckAll: () => void
  onDefaults: () => void
  onRetry: () => void
}

const STEP_ATTRS = { className: 'ob-step ob-packs', 'data-ob-step': 'packs' } as const

function packName(id: PackId): string {
  return t(`packs.name.${id}` as MessageKey)
}

/** Comptes et niveau réseau d'une carte, en une ligne. */
function cardFacts(card: PackCardModel): string[] {
  const facts: string[] = []
  if (card.included > 0) facts.push(tn('packs.included', card.included))
  if (card.toAdd > 0) facts.push(tn('packs.toAdd', card.toAdd))
  const network = packNetworkLine(card.network)
  if (network !== null) facts.push(network)
  return facts
}

function PackCard(props: {
  card: PackCardModel
  applying: boolean
  onTogglePack: PacksStepViewProps['onTogglePack']
  onToggleOptIn: PacksStepViewProps['onToggleOptIn']
}): JSX.Element {
  const { card, applying } = props
  const base = `ob-pack-${card.id}`
  const facts = cardFacts(card)
  const contacts = packContactsLine(card.network)
  const described = facts.length > 0 ? `${base}-desc ${base}-facts` : `${base}-desc`
  return (
    <li className={`ob-pack${card.checked ? ' ob-pack--on' : ''}`} data-pack={card.id}>
      <div className="ob-pack__head">
        <input
          type="checkbox"
          id={base}
          className="ob-pack__check"
          checked={card.checked}
          disabled={applying}
          aria-describedby={described}
          onChange={(e) => props.onTogglePack(card.id, e.currentTarget.checked)}
        />
        <label htmlFor={base} className="ob-pack__name">
          {packName(card.id)}
        </label>
      </div>
      <p id={`${base}-desc`} className="ob-pack__desc">
        {t(`packs.desc.${card.id}` as MessageKey)}
      </p>
      {facts.length > 0 && (
        <p id={`${base}-facts`} className="ob-pack__facts">
          {facts.join(' · ')}
        </p>
      )}
      {contacts !== null && (
        <details className="ob-pack__hosts">
          <summary>{t('onboarding.packs.showHosts')}</summary>
          <p>{contacts}</p>
        </details>
      )}
      {card.optIns.length > 0 && (
        <fieldset className="ob-pack__optins">
          <legend>{t('packs.market.optIn')}</legend>
          <p className="ob-pack__optin-hint">{t('onboarding.packs.optInHint')}</p>
          {card.optIns.map((row) => {
            const id = `ob-optin-${row.slug}`
            return (
              <div key={row.slug} className={`ob-pack__optin${row.locked ? ' ob-pack__optin--locked' : ''}`}>
                <input
                  type="checkbox"
                  id={id}
                  checked={row.checked}
                  disabled={applying || row.locked}
                  aria-describedby={row.locked ? `${id}-lock` : undefined}
                  onChange={(e) => props.onToggleOptIn(row.slug, e.currentTarget.checked)}
                />
                <label htmlFor={id}>{row.name}</label>
                {row.neverTried && (
                  <span className="ob-pack__badge" title={t('packs.badge.neverTriedHint')}>
                    {t('packs.badge.neverTried')}
                  </span>
                )}
                {row.locked && (
                  <span id={`${id}-lock`} className="ob-pack__lock">
                    {t('onboarding.packs.optInLocked', { pack: packName(card.id) })}
                  </span>
                )}
              </div>
            )
          })}
        </fieldset>
      )}
    </li>
  )
}

/** Vue pure de l'écran 2. */
export function PacksStepView(props: PacksStepViewProps): JSX.Element {
  if (!props.canEdit) return <div {...STEP_ATTRS} />
  const { load, applying, stopNotice } = props
  return (
    <div {...STEP_ATTRS} aria-busy={applying || load.status === 'loading'}>
      {/* Seule cette zone défile : le résumé, rendu après elle, ne passe jamais par-dessus. */}
      <div className="ob-packs__scroll">
        <p className="ob-packs__intro">{t('onboarding.packs.intro')}</p>
        <p className="ob-packs__nosearch">{t('onboarding.noSearchNow')}</p>
        {load.status === 'loading' && (
          <p className="ob-packs__status" role="status">
            {t('onboarding.packs.loading')}
          </p>
        )}
        {load.status === 'error' && (
          <div className="ob-packs__error" role="alert">
            <p>{marketErrorMessage(load.error)}</p>
            <button type="button" className="cm-btn cm-btn--sm" onClick={props.onRetry}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {load.status === 'ready' && (
          <>
            <div className="ob-packs__actions">
              <button type="button" className="cm-btn cm-btn--ghost cm-btn--sm" disabled={applying} onClick={props.onCheckAll}>
                {t('onboarding.packs.checkAll')}
              </button>
              <button
                type="button"
                className="cm-btn cm-btn--ghost cm-btn--sm"
                disabled={applying}
                aria-describedby="ob-packs-defaults-hint"
                onClick={props.onDefaults}
              >
                {t('onboarding.packs.defaults')}
              </button>
              <span id="ob-packs-defaults-hint" className="ob-packs__hint">
                {t('onboarding.packs.defaultsHint')}
              </span>
            </div>
            <ul className="ob-packs__list">
              {props.cards.map((card) => (
                <PackCard
                  key={card.id}
                  card={card}
                  applying={applying}
                  onTogglePack={props.onTogglePack}
                  onToggleOptIn={props.onToggleOptIn}
                />
              ))}
            </ul>
          </>
        )}
      </div>
      {load.status === 'ready' && (
        <section className="ob-packs__summary" aria-labelledby="ob-packs-summary-title">
          <h3 id="ob-packs-summary-title" className="ob-packs__summary-title">
            {t('onboarding.packs.summaryTitle', { next: t('tutorial.next') })}
          </h3>
          <ul className="ob-packs__summary-lines" aria-live="polite">
            {(props.summary ? packChangeLines(props.summary) : [t('onboarding.packs.noChange')]).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {applying && (
            <p className="ob-packs__applying" role="status">
              {props.progress === null
                ? t('onboarding.packs.applying')
                : `${t('onboarding.packs.applying')} ${props.progress}`}
            </p>
          )}
          {!applying && props.applyError !== null && (
            <p className="ob-packs__apply-error" role="alert">
              {t('onboarding.packs.applyError', { reason: marketErrorMessage(props.applyError) })}
            </p>
          )}
          {!applying && props.applyError === null && stopNotice !== null && (
            <p className="ob-packs__apply-error" role="alert">
              {t('onboarding.packs.stoppedRetry', { name: stopNotice.name, reason: marketErrorMessage(stopNotice.error) })}
            </p>
          )}
        </section>
      )}
    </div>
  )
}

/** Écran 2, branché sur les stores (voir l'en-tête). */
export function PacksStep(): JSX.Element {
  const canEdit = useMarket((s) => s.canEdit)
  const modules = useMarket((s) => s.modules)
  const loading = useMarket((s) => s.loading)
  const loadError = useMarket((s) => s.loadError)
  const busySlug = useMarket((s) => s.busySlug)
  const disabledModules = useSettings((s) => s.disabledModules)
  const language = useSettings((s) => s.language)
  const draft = useOnboarding((s) => s.packsDraft)
  const applying = useOnboarding((s) => s.applying)
  const lastApply = useOnboarding((s) => s.lastApply)
  const run = usePacksApplyRun((s) => s.run)
  const [requested, setRequested] = useState(false)

  // Arrivée sur l'écran (après « Commencer ») : liste du Market relue, sauf pendant une
  // application (elle relit elle-même) ou pour un visiteur.
  useEffect(() => {
    if (!useMarket.getState().canEdit) return
    if (!useOnboarding.getState().applying) void useMarket.getState().refresh()
    setRequested(true)
  }, [])

  const listReady = requested && !loading && loadError === null && modules.length > 0
  // Première liste lue : brouillon = état réel. Jamais par-dessus un brouillon existant.
  useEffect(() => {
    if (!canEdit || !listReady || draft !== null) return
    if (useOnboarding.getState().packsDraft !== null) return
    const env = packEnvFrom(useMarket.getState().modules, useSettings.getState().disabledModules)
    const base = initialPackSelection(env)
    useOnboarding.setState({ packsDraft: { baseline: base, selection: base } })
  }, [canEdit, listReady, draft])

  const env = useMemo(() => packEnvFrom(modules, disabledModules), [modules, disabledModules])
  const current = useMemo(() => initialPackSelection(env), [env])
  const shown = useMemo(() => (draft === null ? null : shownSelection(draft, current)), [draft, current])
  // Les noms des modules suivent la langue de l'interface.
  const cards = useMemo(
    () => (shown === null ? [] : packCards(shown, env, modules, marketLang(language))),
    [shown, env, modules, language]
  )
  const summary = useMemo(() => (shown === null ? null : packChangeSummary(planPacks(shown, env))), [shown, env])

  /** Modifie le brouillon à partir de la sélection affichée et de l'état réel du moment. */
  const edit = (change: (shown: PackSelection, current: PackSelection) => PackSelection): void => {
    const state = useOnboarding.getState()
    if (state.applying || state.packsDraft === null) return
    const market = useMarket.getState()
    if (market.modules.length === 0) return
    const now = initialPackSelection(packEnvFrom(market.modules, useSettings.getState().disabledModules))
    useOnboarding.setState({ packsDraft: editDraft(state.packsDraft, now, change) })
  }

  return (
    <PacksStepView
      canEdit={canEdit}
      load={packsLoadState({ modules, loading, loadError }, requested, draft !== null)}
      cards={cards}
      summary={summary}
      applying={applying}
      progress={applying ? marketPackProgress(run, busySlug) : null}
      applyError={lastApply?.error ?? null}
      stopNotice={packsStopNotice(lastApply ?? null, modules, marketLang(language))}
      onTogglePack={(id, checked) => edit((sel, now) => setPackChecked(sel, id, checked, now))}
      onToggleOptIn={(slug, checked) => edit((sel) => setOptInChecked(sel, slug, checked))}
      onCheckAll={() => edit((sel) => checkAllSelection(sel))}
      onDefaults={() => edit(() => DEFAULT_SELECTION)}
      onRetry={() => {
        if (useMarket.getState().canEdit) void useMarket.getState().refresh()
      }}
    />
  )
}
