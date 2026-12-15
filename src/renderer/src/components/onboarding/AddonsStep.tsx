/**
 * v2.0 (T-0017, L9) — écran 4 « Outils externes (facultatif) ».
 *
 * Contrat gelé (socle) : `AddonsStep(): JSX.Element`, conteneur sans props, monté par
 * OnboardingDialog (lot B) quand l'écran courant est 'addons' (jamais en « 100 % local » : l'écran
 * n'est alors pas dans la liste ; s'il l'est quand même, aucun bouton d'installation et le texte
 * `onboarding.done.local`). `AddonsStepView` est la vue pure (props seulement), rendue sans store
 * dans les tests.
 *  - Une ligne par add-on des packs cochés (addonStepIds, onboardingAddons.ts), regroupées par
 *    pack, avec son risque en toutes lettres, ce qu'il contacte, sa taille, la version de Python
 *    exigée et son état ; AUCUNE case cochée d'office ; Holehe toujours « Intrusif »
 *    (`onboarding.addons.intrusiveHint`). Sans add-on : `onboarding.addons.none`.
 *  - À son montage seulement (après les clics de l'utilisateur, décision n° 8) : lecture de la
 *    liste des add-ons si elle n'est pas encore lue ; relecture régulière tant qu'un add-on
 *    s'installe (comme le Market). Aucune sonde de Python ici.
 *  - « Installer les outils cochés » : installAddons ; « Annuler » : cancelAddons
 *    (onboardingAddons.ts). La file vit dans useOnboarding : fermer l'assistant ou changer
 *    d'écran ne l'arrête pas, et cet écran la retrouve en revenant.
 *  - « Suivant » (pied de l'assistant, lot B) reste possible pendant la file.
 *  - Progression et bilans annoncés par une zone `role="status"` toujours montée ; journal
 *    d'installation dans un `<pre role="log">` (non lu à voix haute, ligne par ligne).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import type { AddonId } from '@shared/addonCatalog'
import { addonLang } from '@/components/modules/addons/addonUi'
import { marketSectionTitle } from '@/components/modules/market/marketUi'
import { getLocale, t } from '@/i18n'
import { addonsApi, useAddons } from '@/store/addons'
import { useMarket } from '@/store/market'
import { useOnboarding, type AddonRun } from '@/store/onboarding'
import { useSettings } from '@/store/settings'
import {
  INITIAL_ADDON_CHECKS,
  addonOutcome,
  addonProgressText,
  addonRowGroups,
  addonRowStateText,
  addonRunActive,
  addonStepIds,
  addonStepRows,
  addonsToInstall,
  cancelAddons,
  installAddons,
  type AddonStepRow
} from './onboardingAddons'
import '../modules/addons/addons.css'
import './onboardingAddons.css'

/** Relecture de la liste des add-ons pendant une installation (même rythme que le Market). */
const POLL_MS = 3000

/** Lignes de journal affichées (les plus récentes). */
const LOG_LINES = 200

/** Journal vide (référence stable : le défilement du journal suit le tableau). */
const NO_LOG: readonly string[] = Object.freeze([])

export interface AddonsStepViewProps {
  readonly rows: readonly AddonStepRow[]
  /** Cases cochées par l'utilisateur (vide à l'arrivée). */
  readonly checked: readonly AddonId[]
  /** File d'installation (useOnboarding.addonRun). */
  readonly run: AddonRun | null
  /** Journal de l'add-on en cours d'installation. */
  readonly log: readonly string[]
  /** Liste des add-ons lue au moins une fois. */
  readonly loaded: boolean
  /** Pont des add-ons présent (absent : aperçu web, ancien preload). */
  readonly bridge: boolean
  /** Mode « 100 % local » (l'écran ne devrait pas être affiché). */
  readonly local: boolean
  /** Droits d'édition (useMarket.canEdit) ; un visiteur ne voit jamais l'assistant. */
  readonly canEdit: boolean
  readonly onToggle: (id: AddonId, on: boolean) => void
  readonly onInstall: () => void
  readonly onCancel: () => void
}

interface AddonRowViewProps {
  readonly row: AddonStepRow
  readonly checked: boolean
  readonly locked: boolean
  readonly onToggle: (id: AddonId, on: boolean) => void
}

function AddonRowView({ row, checked, locked, onToggle }: AddonRowViewProps): JSX.Element {
  const descId = `ob-addon-${row.id}-desc`
  const stateText = addonRowStateText(row)
  const intrusive = row.risk === 'intrusive'
  return (
    <li className={`ob-addons__row ob-addons__row--${row.status}`} data-addon={row.id}>
      <div className="ob-addons__head">
        {row.status === 'installed' ? (
          <span className="ob-addons__done">
            <Check size={14} aria-hidden="true" />
            <span className="ob-addons__name">{row.name}</span>
          </span>
        ) : (
          <label className="ob-addons__check">
            <input
              type="checkbox"
              checked={checked}
              disabled={locked || !row.checkable}
              aria-describedby={descId}
              onChange={(event) => onToggle(row.id, event.currentTarget.checked)}
            />
            <span className="ob-addons__name">{row.name}</span>
          </label>
        )}
        <span className={`bd-risk bd-risk--${row.risk}`}>{row.riskName}</span>
        <span className="ob-addons__size">{row.sizeText}</span>
        {stateText !== '' && <span className={`ob-addons__state ob-addons__state--${row.status}`}>{stateText}</span>}
      </div>
      <div className="ob-addons__desc" id={descId}>
        <p className={`ob-addons__risk${intrusive ? ' ob-addons__risk--intrusive' : ''}`}>
          {intrusive && <TriangleAlert size={13} aria-hidden="true" />}
          <span>{row.riskText}</span>
        </p>
        <p className="ob-addons__meta">{row.contacts}</p>
        {row.python !== null && (
          <p className="ob-addons__meta">{t('onboarding.addons.needsPython', { range: row.python })}</p>
        )}
        {row.status === 'blocked' && row.reason !== null && <p className="ob-addons__reason">{t(row.reason)}</p>}
      </div>
    </li>
  )
}

/** Vue pure de l'écran 4 (aucun store) : voir l'en-tête. */
export function AddonsStepView(props: AddonsStepViewProps): JSX.Element {
  const { rows, checked, run, log, loaded, bridge, local, canEdit, onToggle, onInstall, onCancel } = props
  const logRef = useRef<HTMLPreElement>(null)
  const active = addonRunActive(run)
  const canInstall = bridge && !local && canEdit
  const locked = active || !canInstall
  // Pendant la file, les cases montrent ce qui a été demandé (même après un retour sur l'écran).
  const shown = new Set<string>(active && run !== null ? run.ids : checked)
  const queue = addonsToInstall(checked, rows)
  const progress = addonProgressText(run)
  const outcomes = run !== null ? run.results.map(addonOutcome) : []
  const stopped = run !== null && run.finished && run.stopped
  const live = progress ?? (stopped ? t('onboarding.addons.stopped') : (outcomes[outcomes.length - 1]?.text ?? ''))

  // Le journal suit la dernière ligne (le tableau change à chaque ligne, même une fois plafonné).
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  return (
    <div className="ob-step ob-addons" data-ob-step="addons">
      <p className="ob-addons__intro">{t('onboarding.addons.intro')}</p>
      {local ? (
        <p className="ob-addons__note ob-addons__note--warn" role="note" data-ob="local">
          {t('onboarding.done.local')}
        </p>
      ) : (
        <p className="ob-addons__note" role="note">
          {t('onboarding.addons.download')}
        </p>
      )}
      {!bridge && (
        <p className="ob-addons__note ob-addons__note--warn" role="note">
          {t('modules.unavailable')}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="ob-addons__none">{t('onboarding.addons.none')}</p>
      ) : (
        <>
          {bridge && !loaded && <p className="cm-hint">{t('onboarding.addons.loading')}</p>}
          {addonRowGroups(rows).map((group) => (
            <section className="ob-addons__group" key={group.pack ?? 'other'}>
              {group.pack !== null && <h3 className="cm-section-title">{marketSectionTitle(group.pack)}</h3>}
              <ul className="ob-addons__list">
                {group.rows.map((row) => (
                  <AddonRowView key={row.id} row={row} checked={shown.has(row.id)} locked={locked} onToggle={onToggle} />
                ))}
              </ul>
            </section>
          ))}

          {!local && (
            <div className="ob-addons__actions">
              {active && run !== null ? (
                <>
                  <p className="ob-addons__progress">{progress ?? t('modules.addons.installing')}</p>
                  <button
                    type="button"
                    className="cm-btn cm-btn--sm"
                    data-ob="addonsCancel"
                    onClick={onCancel}
                    disabled={run.stopRequested}
                  >
                    {t('modules.addons.cancel')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="cm-btn cm-btn--primary cm-btn--sm"
                  data-ob="addonsInstall"
                  onClick={onInstall}
                  disabled={locked || queue.length === 0}
                >
                  {t('onboarding.addons.install')}
                </button>
              )}
            </div>
          )}
          {active && (
            <pre
              className="bd-modenv__log ob-addons__log"
              ref={logRef}
              role="log"
              aria-live="off"
              aria-label={t('modules.addons.log')}
              tabIndex={0}
            >
              {log.slice(-LOG_LINES).join('\n')}
            </pre>
          )}
          {outcomes.length > 0 && (
            <ul className="ob-addons__results">
              {outcomes.map((outcome) => (
                <li key={outcome.id} className={`ob-addons__result ob-addons__result--${outcome.tone}`}>
                  <span>{outcome.text}</span>
                  {outcome.detail !== null && <span className="ob-addons__detail">{outcome.detail}</span>}
                </li>
              ))}
            </ul>
          )}
          {stopped && (
            <p className="ob-addons__stopped" role="note">
              {t('onboarding.addons.stopped')}
            </p>
          )}
        </>
      )}

      <p className="cm-hint">{t('onboarding.addons.later')}</p>
      {/* Toujours montée : un contenu présent au montage n'est pas annoncé, ses changements oui. */}
      <p className="ob-addons__sr" role="status" aria-live="polite" aria-atomic="true">
        {live}
      </p>
    </div>
  )
}

/** Écran 4, branché sur les stores (voir l'en-tête). */
export function AddonsStep(): JSX.Element {
  const lastApply = useOnboarding((s) => s.lastApply)
  const packsDraft = useOnboarding((s) => s.packsDraft)
  const run = useOnboarding((s) => s.addonRun)
  const marketModules = useMarket((s) => s.modules)
  const canEdit = useMarket((s) => s.canEdit)
  const disabledModules = useSettings((s) => s.disabledModules)
  const local = useSettings((s) => s.networkMode === 'local')
  const infos = useAddons((s) => s.addons)
  const ops = useAddons((s) => s.ops)
  const loaded = useAddons((s) => s.loaded)
  const refreshAddons = useAddons((s) => s.refresh)
  const [checked, setChecked] = useState<readonly AddonId[]>(INITIAL_ADDON_CHECKS)
  const locale = getLocale()
  const bridge = addonsApi() !== null

  // À l'arrivée sur l'écran seulement : état des add-ons (installé, consentement, taille).
  useEffect(() => {
    useAddons.getState().ensureLoaded()
  }, [])

  // Un add-on s'installe (ici ou dans une autre fenêtre) : état relu régulièrement.
  const busy = infos.some((info) => info.installing)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void refreshAddons(), POLL_MS)
    return () => clearInterval(timer)
  }, [busy, refreshAddons])

  const ids = useMemo(
    () => addonStepIds({ lastApply, packsDraft, marketModules, disabledModules }),
    [lastApply, packsDraft, marketModules, disabledModules]
  )
  const rows = useMemo(() => addonStepRows(ids, infos, ops, locale, loaded), [ids, infos, ops, locale, loaded])
  const current = run !== null && !run.finished ? run.current : null
  const log = current !== null && Object.hasOwn(ops, current) ? ops[current].log : NO_LOG

  const onToggle = useCallback((id: AddonId, on: boolean) => {
    setChecked((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)))
  }, [])
  const onInstall = useCallback(() => {
    const queue = addonsToInstall(checked, rows)
    if (queue.length === 0) return
    // Les cases montrent la file pendant l'installation ; rien ne reste coché après.
    setChecked(INITIAL_ADDON_CHECKS)
    void installAddons(queue, addonLang(getLocale()))
  }, [checked, rows])
  const onCancel = useCallback(() => cancelAddons(), [])

  return (
    <AddonsStepView
      rows={rows}
      checked={checked}
      run={run}
      log={log}
      loaded={loaded}
      bridge={bridge}
      local={local}
      canEdit={canEdit}
      onToggle={onToggle}
      onInstall={onInstall}
      onCancel={onCancel}
    />
  )
}
