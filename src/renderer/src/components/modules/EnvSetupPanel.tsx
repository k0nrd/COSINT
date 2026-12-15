/**
 * Panneau « Environnement Python » : état de Python et de l'environnement géré par COSINT,
 * préparation (venv + dépendances, journal en direct), choix manuel de l'interpréteur,
 * explication claire de chaque problème (Python absent, mode 100 % local…). Après chaque action,
 * la liste du Market est relue (son état « Python prêt » conditionne l'import et les indications
 * des fiches).
 *
 * v2.0 (T-0017, L9) : extrait de l'onglet « Environnement » du Market (ModulesEnvTab, devenu une
 * enveloppe) pour servir aussi à l'écran 3 de l'assistant des outils de recherche.
 *  - `variant: 'market'` (défaut) : rendu de l'onglet, INCHANGÉ (état, faits, 4 boutons, journal).
 *    tests/modulesEnvTabRender.test.ts le vérifie dans les trois langues.
 *  - `variant: 'wizard'` (components/onboarding/EnvStep.tsx) : plus court pour tenir à 680×430.
 *    Ni faits ni « Ouvrir le dossier » ; « Préparer » seulement si l'environnement est à préparer
 *    ('env-missing', qui couvre aussi un verrou changé) ; « Choisir Python… » seulement pour un
 *    problème de Python ; « Revérifier » tant que tout n'est pas prêt. Le bloc d'état est annoncé
 *    (role="status") et le journal est un role="log".
 *
 * Ce panneau ne sonde jamais de lui-même (décision n° 8) : il lit le store des modules ; seuls
 * « Revérifier » et « Choisir Python… » relisent le statut, sur un clic.
 *
 * Les actions vivent hors du composant et passent par `getState()` : la préparation tourne dans
 * le store des modules, et son avis (toast) comme la relecture du Market arrivent même si le
 * panneau a été démonté entre-temps (Market fermé, assistant fermé par Échap ou « Plus tard »).
 * Fermer le panneau n'annule rien ; seul « Annuler » arrête la préparation.
 *
 * Le bouton de téléchargement de Python est le SEUL appel à l'ouverture externe de ce fichier, et
 * il ouvre PYTHON_DOWNLOAD_URL (@shared/pythonSupport) : aucune adresse écrite ici.
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { CircleCheck, ExternalLink, FolderOpen, RefreshCw, SquareTerminal, TriangleAlert } from 'lucide-react'
import type { ModulesStatus } from '@shared/cosintModules'
import { modulesApi, useModules } from '@/store/modules'
import { useMarket } from '@/store/market'
import { useToasts } from '@/store/toasts'
import { t } from '@/i18n'
import { FIRST_UNSUPPORTED_PYTHON, PYTHON_DOWNLOAD_URL, RECOMMENDED_PYTHON } from '@shared/pythonSupport'
import { envProblemMessage } from './moduleUi'
// Styles : `.bd-modenv*` de modules.css, déjà chargé par MarketDialog (importé par App) ; pas
// d'import ici, pour ne pas déplacer cette feuille dans l'ordre des styles de l'onglet.

export interface EnvSetupPanelProps {
  /** 'market' (défaut) : onglet Environnement du Market. 'wizard' : écran 3 de l'assistant. */
  variant?: 'market' | 'wizard'
  /**
   * Remplace le message d'un problème quand elle rend un texte (assistant : « à préparer » avec le
   * nombre de paquets, la durée et l'adresse IP visible) ; null : message habituel.
   */
  problemText?: (status: ModulesStatus) => string | null
  /** Ajouté sous un problème de Python, après le bouton de téléchargement (assistant : astuce Linux). */
  pythonExtra?: ReactNode
  /** Texte tant que le statut est inconnu (défaut : `modules.loading`). */
  pendingText?: string
}

/** Journal de l'assistant : plus bas que dans le Market (220 px), pour tenir à 680×430. */
const WIZARD_LOG_STYLE: CSSProperties = { maxHeight: 120 }

/** « Préparer » : venv + dépendances, puis liste du Market relue et avis du résultat. */
async function startSetup(): Promise<void> {
  const result = await useModules.getState().runSetup()
  void useMarket.getState().refresh()
  if (!result) return
  useToasts
    .getState()
    .push(t(result.envReady ? 'modules.env.setupDone' : 'modules.env.setupFailed'), result.envReady ? 'success' : 'error')
}

/** « Revérifier » : statut et liste du moteur, puis liste du Market. */
async function recheck(): Promise<void> {
  await useModules.getState().refresh(true)
  await useMarket.getState().refresh()
}

/** « Choisir Python… » : dialogue natif du main, puis revérification. */
async function pickPython(): Promise<void> {
  const api = modulesApi()
  if (!api) return
  try {
    useModules.getState().setStatus(await api.modulesPickPython())
    await recheck()
  } catch {
    // statut inchangé
  }
}

async function openUserFolder(): Promise<void> {
  const ok = await modulesApi()?.modulesOpenFolder()
  if (!ok) useToasts.getState().push(t('modules.openFolderFailed'), 'error')
}

export function EnvSetupPanel({
  variant = 'market',
  problemText,
  pythonExtra,
  pendingText
}: EnvSetupPanelProps): JSX.Element {
  const status = useModules((state) => state.status)
  const loading = useModules((state) => state.loading)
  const setupRunning = useModules((state) => state.setupRunning)
  const setupLog = useModules((state) => state.setupLog)
  const cancelSetup = useModules((state) => state.cancelSetup)
  const logRef = useRef<HTMLPreElement>(null)
  const wizard = variant === 'wizard'

  // Le journal suit la dernière ligne.
  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [setupLog])

  const problem = status?.problem ?? null
  // Les trois problèmes de Python : même bouton de téléchargement (version recommandée) et même
  // avertissement, puisque python.org met d'abord en avant une version peut-être non prise en charge.
  const pythonProblem = problem === 'python-missing' || problem === 'python-too-old' || problem === 'python-too-new'
  const canSetup =
    status !== null &&
    !setupRunning &&
    problem !== 'cosint-missing' &&
    problem !== 'python-missing' &&
    problem !== 'python-too-old' &&
    problem !== 'python-too-new' &&
    problem !== 'network-disabled'

  // Boutons : les quatre dans le Market ; dans l'assistant, seulement ceux qui servent (en-tête).
  const showSetup = !wizard || problem === 'env-missing'
  const showPick = !wizard || pythonProblem
  const showRecheck = !wizard || status?.ready !== true
  const showFolder = !wizard
  const showButtons = setupRunning || showSetup || showPick || showRecheck || showFolder

  const state = status?.ready ? (
    <p className="bd-modenv__state bd-modenv__state--ok">
      <CircleCheck size={15} />
      {t('modules.env.allGood')}
    </p>
  ) : problem ? (
    <div className="bd-modenv__state bd-modenv__state--warn">
      <TriangleAlert size={15} />
      <div>
        <p>{(status && problemText?.(status)) ?? envProblemMessage(status)}</p>
        {pythonProblem && (
          <>
            {/* <div> et non <p> : « .bd-modenv__state p » remet la marge à 0 et collerait la ligne au message. */}
            <div className="cm-hint">
              {t('modules.env.pythonNextUnsupported', { next: FIRST_UNSUPPORTED_PYTHON, version: RECOMMENDED_PYTHON })}
            </div>
            <button
              className="cm-btn cm-btn--sm bd-modenv__link"
              onClick={() => void window.cosint.openExternal(PYTHON_DOWNLOAD_URL)}
            >
              <ExternalLink size={13} />
              {t('modules.env.downloadPython', { version: RECOMMENDED_PYTHON })}
            </button>
            {pythonExtra}
          </>
        )}
      </div>
    </div>
  ) : (
    <p className="cm-hint">{pendingText ?? t('modules.loading')}</p>
  )

  return (
    <div className={wizard ? 'bd-modenv bd-modenv--wizard' : 'bd-modenv'}>
      {/* Assistant : le résultat de la sonde est annoncé (conteneur stable, son contenu change). */}
      {wizard ? <div role="status">{state}</div> : state}

      {!wizard && status && (
        <dl className="bd-modenv__facts">
          <dt>{t('modules.env.python')}</dt>
          <dd className="cm-mono">
            {status.pythonVersion ?? t('modules.env.notFound')}
            {status.pythonPath && <span className="bd-modenv__path">{status.pythonPath}</span>}
          </dd>
          <dt>{t('modules.env.venv')}</dt>
          <dd>{t(status.envReady ? 'modules.env.ready' : 'modules.env.notReady')}</dd>
          <dt>{t('modules.env.engine')}</dt>
          <dd className="cm-mono">{status.cosintVersion ?? '—'}</dd>
          <dt>{t('modules.env.userFolder')}</dt>
          <dd className="cm-mono bd-modenv__path">{status.userModulesDir}</dd>
        </dl>
      )}

      {showButtons && (
        <div className="bd-modenv__buttons">
          {setupRunning ? (
            <button className="cm-btn cm-btn--sm" onClick={cancelSetup}>
              {t('modules.env.cancel')}
            </button>
          ) : (
            showSetup && (
              <button
                className="cm-btn cm-btn--primary cm-btn--sm"
                onClick={() => void startSetup()}
                disabled={!canSetup}
              >
                <SquareTerminal size={13} />
                {t('modules.env.setup')}
              </button>
            )
          )}
          {showPick && (
            <button className="cm-btn cm-btn--ghost cm-btn--sm" onClick={() => void pickPython()} disabled={setupRunning}>
              {t('modules.env.pick')}
            </button>
          )}
          {showRecheck && (
            <button
              className="cm-btn cm-btn--ghost cm-btn--sm"
              onClick={() => void recheck()}
              disabled={loading || setupRunning}
            >
              <RefreshCw size={13} className={loading ? 'bd-modules__spin' : undefined} />
              {t('modules.env.recheck')}
            </button>
          )}
          {showFolder && (
            <button className="cm-btn cm-btn--ghost cm-btn--sm" onClick={() => void openUserFolder()}>
              <FolderOpen size={13} />
              {t('modules.openUserFolder')}
            </button>
          )}
        </div>
      )}

      {(setupRunning || setupLog.length > 0) && (
        <section className="bd-modenv__logwrap">
          <div className="cm-label">
            {setupRunning ? t('modules.env.setupRunning') : t('modules.env.log')}
          </div>
          <pre
            className="bd-modenv__log"
            ref={logRef}
            role={wizard ? 'log' : undefined}
            aria-live={wizard ? undefined : 'polite'}
            style={wizard ? WIZARD_LOG_STYLE : undefined}
          >
            {setupLog.join('\n')}
          </pre>
        </section>
      )}
    </div>
  )
}
