/**
 * Market — vue détails d'une fiche. Colonne principale : description, types d'entité
 * visés, domaines contactés, notice légale, avertissements ; pour un module, son contrôle
 * (refus, identifiant en double, résultat de « Vérifier », problèmes relevés) ; pour un
 * add-on, l'erreur et le journal d'installation en direct. Colonne latérale : faits (état,
 * version, auteur, licence, taille), interrupteur d'activation, consentement d'un add-on
 * et actions (installer…, « Analyser un fichier… », « Vérifier », dossier, dépôt).
 *
 * Le dépôt d'un add-on s'ouvre par openExternal (jamais un <a href>). Les confirmations
 * (désinstaller, supprimer, consentir) sont des dialogues natifs du main : la case de
 * consentement ne fait que les demander.
 *
 * v2.0 : sous « Domaines contactés », « + N autres » quand le manifeste déclare plus d'hôtes
 * que la fiche n'en liste ; ligne permanente « adresse IP / VPN » (modules.opsec.line) pour
 * un module ou un add-on qui la demande. Les deux règles sont des fonctions pures exportées
 * (marketDomainsMore, marketShowsOpsecLine), testées dans tests/marketUi.test.ts.
 *
 * v2.0 (T-0016, L7) — badges « Jamais essayé en réel » et « À cocher vous-même » ; notice
 * légale aussi pour un module LIVRÉ (marketShowsNotice ; en polonais, « (texte en anglais) »
 * faute de traduction) ; « Licence du code », « Licence des données » et « Source des données »
 * d'un module qui livre des données tierces ; ligne « Packs : … » ; ligne « hors ligne » à la
 * place des domaines d'un module livré déclaré `offline`. Testé dans tests/marketPacks.test.ts.
 */
import { Fragment, useEffect, useMemo, useRef, type RefObject } from 'react'
import { addonById } from '@shared/addonCatalog'
import { marketText, type MarketModuleItem } from '@shared/moduleMarket'
import {
  ArrowLeft,
  CircleCheck,
  ExternalLink,
  FileSearch,
  FolderOpen,
  Info,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  WifiOff
} from 'lucide-react'
import { modulesApi } from '@/store/modules'
import { useAddons, type AddonOp } from '@/store/addons'
import { useMarket } from '@/store/market'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import { getLocale, t, type MessageKey } from '@/i18n'
import {
  addonFileRunDisabledTitle,
  addonFileRunPlan,
  addonLang,
  addonText,
  formatAddonSize,
  installErrorMessage,
  riskHint,
  riskLabel
} from '../addons/addonUi'
import { tierLabel } from '../moduleUi'
import { moduleShowsOpsecLine } from '../ModulesMenuSection'
import { actionIcon } from './MarketCard'
import {
  entityTypeName,
  marketActionKey,
  marketCanOpenFolder,
  marketDataSource,
  marketLang,
  marketLicenseRows,
  marketModuleReview,
  marketNoticeInEnglish,
  marketPacksLine,
  marketShowsNotice,
  marketShowsOfflineLine,
  marketShowsOptIn,
  marketStateLabel,
  marketVersionLine,
  type MarketAction,
  type MarketItem,
  type MarketPlan
} from './marketUi'

/** Avertissements mis en avant (bord coloré) ; les autres sont de simples informations. */
const WARN_HINTS: readonly MessageKey[] = [
  'modules.market.hint.personal',
  'modules.market.hint.conflict',
  'modules.market.hint.modified',
  'packs.badge.neverTriedHint'
]

/**
 * Nombre d'hôtes déclarés par le manifeste AU-DELÀ de ceux listés sur la fiche (la liste
 * est coupée à 50 dans l'index, le total est dans `domainsTotal`). 0 : liste complète,
 * total inconnu ou valeur incohérente — rien n'est alors affiché.
 */
export function marketDomainsMore(mod: Pick<MarketModuleItem, 'domains' | 'domainsTotal'> | null): number {
  if (mod === null) return 0
  const total = mod.domainsTotal
  if (typeof total !== 'number' || !Number.isInteger(total)) return 0
  return Math.max(0, total - mod.domains.length)
}

/**
 * Ligne permanente « adresse IP / VPN » : module dont le manifeste la demande
 * (`opsec_notice: true`), module personnel qui déclare au moins un hôte (il ne peut pas
 * taire le rappel : moduleShowsOpsecLine), ou add-on marqué au catalogue (`opsecNotice`).
 * Toujours affichée, quelle que soit la case « Ne plus afficher » du dialogue. `offline`
 * n'est pas lu ici : un module personnel peut se déclarer hors ligne à tort. Seul un module
 * LIVRÉ déclaré `offline` a la ligne « hors ligne », à la place de ses domaines
 * (marketShowsOfflineLine, v2.0 L7).
 */
export function marketShowsOpsecLine(item: Pick<MarketItem, 'addon' | 'module'>): boolean {
  if (item.addon !== null) return addonById(item.addon.id)?.opsecNotice === true
  return item.module !== null && moduleShowsOpsecLine(item.module)
}

interface MarketDetailsProps {
  item: MarketItem
  plan: MarketPlan
  /** Journal et erreur d'installation de l'add-on (store/addons) ; null pour un module. */
  addonOp: AddonOp | null
  headingRef: RefObject<HTMLHeadingElement>
  onBack: () => void
  onAction: (item: MarketItem, action: MarketAction) => void
  /**
   * « Analyser un fichier… » d'un add-on sur le tableau ouvert ; null hors tableau ou pour
   * un visiteur (bouton désactivé, avec la raison).
   */
  onRunFile: ((addonId: string) => void) | null
}

export function MarketDetails({
  item,
  plan,
  addonOp,
  headingRef,
  onBack,
  onAction,
  onRunFile
}: MarketDetailsProps): JSX.Element {
  const setModuleEnabled = useSettings((state) => state.setModuleEnabled)
  const counterCheck = useSettings((state) => state.addonCounterCheck)
  const setCounterCheck = useSettings((state) => state.setAddonCounterCheck)
  const setConsent = useAddons((state) => state.setConsent)
  const clearAddonError = useAddons((state) => state.clearError)
  const pushToast = useToasts((state) => state.push)
  const logRef = useRef<HTMLPreElement>(null)
  // Résultat de « Vérifier » : tenu par store/market (il survit à un changement d'onglet).
  const lint = useMarket((state) => (Object.hasOwn(state.lintBySlug, item.slug) ? state.lintBySlug[item.slug] : null))
  const linting = useMarket((state) => state.lintingSlug !== null)
  const runLint = useMarket((state) => state.lint)
  const locale = getLocale()
  const addon = item.addon
  const mod = item.module
  const log = addonOp?.log ?? []

  // Le journal suit la dernière ligne.
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log.length])

  const openFolder = async (): Promise<void> => {
    const ok = await modulesApi()?.modulesOpenFolder(item.slug)
    if (!ok) pushToast(t('modules.openFolderFailed'), 'error')
  }

  const notice = addon ? addonText(addon.notice, locale) : mod && mod.notice ? marketText(mod.notice, marketLang(locale)) : ''
  const versionLine = marketVersionLine(item)
  const sizeText = addon
    ? addon.state !== 'absent' && addon.sizeBytes !== null
      ? formatAddonSize(addon.sizeBytes)
      : t('modules.addons.approxSize', { n: addon.approxSizeMb })
    : mod && mod.bytes !== null
      ? formatAddonSize(mod.bytes)
      : null
  const stateClass = item.busy ? 'busy' : item.state
  const canOpenFolder = marketCanOpenFolder(item)
  const intrusive = addon?.risk === 'intrusive'
  const domainsMore = marketDomainsMore(mod)
  const opsecLine = marketShowsOpsecLine(item)
  const offlineLine = marketShowsOfflineLine(item)
  const showNotice = marketShowsNotice(item)
  const noticeInEnglish = marketNoticeInEnglish(item, locale)
  const dataSource = marketDataSource(item, locale)
  const licenseRows = marketLicenseRows(item)
  const packsLine = marketPacksLine(item)
  const secondary = plan.secondary.filter((action) => action !== 'open-repo')
  const review = useMemo(() => marketModuleReview(item, lint), [item, lint])
  // « Analyser un fichier… » : mêmes règles que le clic droit (addonFileRunPlan).
  const filePlan = useMemo(
    () => (addon ? addonFileRunPlan(addonById(addon.id), addon, onRunFile !== null) : { show: false, disabledBy: null }),
    [addon, onRunFile]
  )

  return (
    <>
      <div className="bd-market__detailshead">
        <button type="button" className="cm-btn cm-btn--ghost cm-btn--sm" onClick={onBack}>
          <ArrowLeft size={14} />
          {t('common.back')}
        </button>
        <h3 className="bd-market__detailstitle" tabIndex={-1} ref={headingRef}>
          {item.name}
        </h3>
        <span className="bd-modbadge bd-marketbadge--kind">{t(`modules.market.kind.${item.kind}` as MessageKey)}</span>
        <span className={`bd-modbadge bd-marketstate--${stateClass}`}>{marketStateLabel(item)}</span>
        {review.tier !== null && (
          <span className={`bd-modbadge bd-modbadge--tier-${review.tier}`}>{tierLabel(review.tier)}</span>
        )}
        {review.refused && <span className="bd-modbadge bd-modbadge--state-refused">{t('modules.state.refused')}</span>}
        {addon && (
          <span className={`bd-risk bd-risk--${addon.risk}`} title={riskHint(addon.risk)}>
            {riskLabel(addon.risk)}
          </span>
        )}
        {addon && <span className="bd-modbadge">{t(`modules.addons.installType.${addon.installType}`)}</span>}
        {addon?.unmaintained && (
          <span className="bd-modbadge bd-modbadge--warn" title={t('modules.addons.unmaintainedHint')}>
            {t('modules.addons.unmaintained')}
          </span>
        )}
        {item.neverTried && (
          <span className="bd-modbadge bd-modbadge--warn" title={t('packs.badge.neverTriedHint')}>
            {t('packs.badge.neverTried')}
          </span>
        )}
        {/* « À cocher vous-même » : tant que le module est disponible (marketShowsOptIn). */}
        {marketShowsOptIn(item) && (
          <span className="bd-modbadge bd-marketbadge--optin" title={t('packs.market.optInHint')}>
            {t('packs.market.optIn')}
          </span>
        )}
      </div>

      <div className="bd-market__details">
        <div className="bd-market__main">
          <h4 className="cm-section-title">{t('modules.market.description')}</h4>
          {addon ? (
            <p className="bd-market__text">{t('modules.addons.contacts', { list: item.summary })}</p>
          ) : (
            <p className={`bd-market__text${item.summary === '' ? ' bd-market__text--dim' : ''}`}>
              {item.summary !== '' ? item.summary : '—'}
            </p>
          )}

          {mod && mod.entityTypes.length > 0 && (
            <>
              <h4 className="cm-section-title">{t('modules.market.appliesTo')}</h4>
              <ul className="bd-market__domains">
                {mod.entityTypes.map((type) => (
                  <li key={type} className="bd-modbadge">
                    {entityTypeName(type)}
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* Module livré hors ligne : son « github.com » (adresse de sa liste) n'est jamais contacté. */}
          {mod && offlineLine && (
            <p className="bd-market__offline" role="note">
              <WifiOff size={14} />
              <span>{t('modules.opsec.offlineLine')}</span>
            </p>
          )}

          {mod && !offlineLine && (
            <>
              <h4 className="cm-section-title">{t('modules.market.domainsTitle')}</h4>
              {mod.domains.length > 0 || domainsMore > 0 ? (
                <ul className="bd-market__domains">
                  {mod.domains.map((domain) => (
                    <li key={domain} className="bd-market__domain">
                      {domain}
                    </li>
                  ))}
                  {domainsMore > 0 && (
                    <li className="bd-market__domainsmore">{t('modules.market.domainsMore', { count: domainsMore })}</li>
                  )}
                </ul>
              ) : (
                <p className="bd-market__text bd-market__text--dim">{t('modules.noDomains')}</p>
              )}
            </>
          )}

          {intrusive && (
            <p className="bd-addoncard__danger">
              <TriangleAlert size={14} />
              <span>{t('modules.addons.intrusiveWarning')}</span>
            </p>
          )}

          {/* Au-dessus de la notice ; affichée aussi quand la fiche n'en a pas (module personnel). */}
          {opsecLine && (
            <p className="bd-market__opsec" role="note">
              <ShieldAlert size={14} />
              <span>{t('modules.opsec.line')}</span>
            </p>
          )}

          {/* Add-on, module du Market, module livré qui a une notice (jamais un module personnel). */}
          {showNotice && (
            <>
              <h4 className="cm-section-title">{t('modules.market.legalNotice')}</h4>
              {notice !== '' ? (
                <p className="bd-market__notice">{notice}</p>
              ) : (
                <p className="bd-market__text bd-market__text--dim">{t('modules.market.noNotice')}</p>
              )}
              {noticeInEnglish && notice !== '' && <p className="cm-hint">{t('packs.market.noticeEnglish')}</p>}
              {addon && <p className="cm-hint">{t('modules.addons.noticeCommon')}</p>}
            </>
          )}

          {/* Données tierces livrées avec le module (liste de sites, fichiers de l'ARCEP…). */}
          {dataSource !== '' && (
            <>
              <h4 className="cm-section-title">{t('packs.market.dataSource')}</h4>
              <p className="bd-market__text bd-market__datasource">{dataSource}</p>
            </>
          )}

          {(plan.hints.length > 0 || review.duplicateNotice !== null || review.offensive) && (
            <ul className="bd-market__hints">
              {review.duplicateNotice !== null && (
                <li className="bd-market__hint bd-market__hint--warn" role="note">
                  <TriangleAlert size={13} />
                  <span>{review.duplicateNotice}</span>
                </li>
              )}
              {review.offensive && (
                <li className="bd-market__hint" role="note">
                  <Info size={13} />
                  <span>{t('modules.offensiveHint')}</span>
                </li>
              )}
              {plan.hints.map((hint) => {
                const warn = WARN_HINTS.includes(hint)
                return (
                  <li key={hint} className={`bd-market__hint${warn ? ' bd-market__hint--warn' : ''}`} role="note">
                    {warn ? <TriangleAlert size={13} /> : <Info size={13} />}
                    <span>{t(hint)}</span>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Contrôle du module : résultat de « Vérifier », puis problèmes relevés. */}
          {(review.lintKey !== null || review.issues.length > 0) && (
            <section className="bd-market__review">
              <h4 className="cm-section-title">{t('modules.issues')}</h4>
              {review.lintKey !== null && (
                <p className={`bd-modcard__lint${review.lintOk ? ' bd-modcard__lint--ok' : ''}`} role="status">
                  {t(review.lintKey, { count: review.issues.length })}
                </p>
              )}
              {review.issues.length > 0 && (
                <ul className="bd-market__issuelist">
                  {review.issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`} className={`bd-modissue bd-modissue--${issue.severity}`}>
                      <span className="cm-mono">{issue.code}</span> {issue.message}
                      {issue.file && (
                        <span className="bd-modissue__loc cm-mono">
                          {' '}
                          ({issue.file}
                          {issue.line !== undefined ? `:${issue.line}` : ''})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {addon && addonOp?.error && (
            <div className="bd-addoncard__error" role="alert">
              <p>{installErrorMessage(addonOp.error)}</p>
              {addonOp.detail && <p className="cm-mono bd-addoncard__detail">{addonOp.detail}</p>}
              <button type="button" className="cm-btn cm-btn--ghost cm-btn--sm" onClick={() => clearAddonError(addon.id)}>
                {t('common.close')}
              </button>
            </div>
          )}
          {addon && (item.busy || log.length > 0) && (
            <section className="bd-addoncard__logwrap">
              <h4 className="cm-section-title">
                {item.busy ? t('modules.addons.installing') : t('modules.addons.log')}
              </h4>
              <pre className="bd-modenv__log" ref={logRef} aria-live="polite">
                {log.join('\n')}
              </pre>
            </section>
          )}
        </div>

        <aside className="bd-market__side" aria-label={t('modules.market.details')}>
          <p className="bd-market__slug cm-mono">
            {item.slug}
            {versionLine && <span> · {versionLine}</span>}
          </p>
          <dl className="bd-market__facts">
            <dt>{t('modules.market.filter.state')}</dt>
            <dd>{marketStateLabel(item)}</dd>
            <dt>{t('modules.market.author')}</dt>
            <dd>{item.author ?? t('modules.market.authorUnknown')}</dd>
            {licenseRows.map((row) => (
              <Fragment key={row.label}>
                <dt>{t(row.label)}</dt>
                <dd className="cm-mono">{row.value}</dd>
              </Fragment>
            ))}
            {item.dataTypes.length > 0 && (
              <>
                <dt>{t('modules.market.filter.dataType')}</dt>
                <dd>{item.dataTypes.map((kind) => t(`modules.kind.${kind}` as MessageKey)).join(', ')}</dd>
              </>
            )}
            {packsLine !== '' && (
              <>
                <dt>{t('packs.market.packsFact')}</dt>
                <dd>{packsLine}</dd>
              </>
            )}
          </dl>
          {sizeText && <p className="cm-hint bd-market__blocked">{t('modules.addons.size', { size: sizeText })}</p>}

          {plan.showToggle && item.enabled !== null && (
            <label className="bd-market__toggle">
              <input
                type="checkbox"
                checked={item.enabled && !review.refused}
                disabled={review.refused}
                onChange={(event) => setModuleEnabled(item.slug, event.target.checked)}
              />
              <span>{t('modules.enabled')}</span>
            </label>
          )}

          {addon && plan.showConsent && (
            <label className={`bd-addoncard__consent${intrusive ? ' bd-addoncard__consent--strong' : ''}`}>
              <input
                type="checkbox"
                checked={addon.consent}
                disabled={item.busy}
                onChange={(event) => void setConsent(addon.id, event.target.checked, addonLang(locale))}
              />
              <span>{t(intrusive ? 'modules.addons.consentIntrusive' : 'modules.addons.consent')}</span>
            </label>
          )}
          {addon && addonById(addon.id)?.counterCheck && (
            <>
              <label className="bd-market__toggle">
                <input
                  type="checkbox"
                  checked={counterCheck}
                  onChange={(event) => setCounterCheck(event.target.checked)}
                />
                <span>{t('modules.addons.verify.setting')}</span>
              </label>
              <p className="cm-hint">{t('modules.addons.verify.settingHint')}</p>
            </>
          )}
          {addon && addon.state === 'installed' && addon.consent && (
            <p className="bd-addoncard__ready">
              <CircleCheck size={13} />
              {/* v2.0 (L7) : les add-ons sont dans « Modules ▸ Outils externes ». */}
              {t('packs.addons.ready', { modules: t('modules.menu.title'), tools: t('packs.menu.externalTools') })}
            </p>
          )}

          {plan.blockedBy && <p className="cm-hint bd-market__blocked">{t(plan.blockedBy)}</p>}

          <div className="bd-market__actions">
            {plan.working && (
              <span className="bd-marketcard__working" role="status">
                <LoaderCircle size={13} className="bd-modules__spin" />
                {t('modules.market.working')}
              </span>
            )}
            {plan.primary !== null && (
              <button
                type="button"
                className={`cm-btn${plan.primary === 'cancel' ? '' : ' cm-btn--primary'}`}
                disabled={plan.primary !== 'cancel' && plan.disabled}
                onClick={() => onAction(item, plan.primary as MarketAction)}
              >
                {actionIcon(plan.primary)}
                {t(marketActionKey(plan.primary))}
              </button>
            )}
            {addon && filePlan.show && (
              <>
                <button
                  type="button"
                  className="cm-btn"
                  disabled={filePlan.disabledBy !== null}
                  title={t(addonFileRunDisabledTitle(filePlan.disabledBy, addon) ?? 'modules.addons.fileRun.tip')}
                  onClick={() => onRunFile?.(addon.id)}
                >
                  <FileSearch size={13} />
                  {t('modules.addons.fileRun.action')}
                </button>
                {/* La raison est aussi écrite : une infobulle ne s'ouvre pas sur un bouton désactivé au clavier. */}
                {filePlan.disabledBy !== null && (
                  <p className="cm-hint bd-market__blocked">
                    {t(addonFileRunDisabledTitle(filePlan.disabledBy, addon) ?? filePlan.disabledBy)}
                  </p>
                )}
              </>
            )}
            {review.canLint && (
              <button type="button" className="cm-btn" onClick={() => void runLint(item.slug)} disabled={linting}>
                {linting ? <LoaderCircle size={13} className="bd-modules__spin" /> : <ShieldCheck size={13} />}
                {t('modules.lint')}
              </button>
            )}
            {secondary.map((action) => (
              <button
                key={action}
                type="button"
                className="cm-btn cm-btn--danger"
                disabled={item.addon ? false : plan.disabled}
                onClick={() => onAction(item, action)}
              >
                <Trash2 size={13} />
                {t(marketActionKey(action))}
              </button>
            ))}
            {canOpenFolder && (
              <button type="button" className="cm-btn cm-btn--ghost" onClick={() => void openFolder()}>
                <FolderOpen size={13} />
                {t('modules.openFolder')}
              </button>
            )}
            {addon && plan.secondary.includes('open-repo') && (
              <button
                type="button"
                className="cm-btn cm-btn--ghost"
                title={addon.repo}
                onClick={() => onAction(item, 'open-repo')}
              >
                <ExternalLink size={13} />
                {t('modules.market.repo')}
              </button>
            )}
          </div>
        </aside>
      </div>
    </>
  )
}
