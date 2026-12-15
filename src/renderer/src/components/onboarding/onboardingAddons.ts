/**
 * v2.0 (T-0017, L9) — écran 4 « Outils externes (facultatif) » : lignes de l'écran, file
 * d'installation des add-ons, textes de bilan, et bilan pour l'écran 5. Testé sans DOM
 * (tests/onboardingAddons.test.ts).
 *
 * Contrat gelé (socle) : `installAddons`, `cancelAddons`, `addonsRecap` et `AddonsRecap` gardent
 * leur nom et leur signature. Le reste (lignes, textes) est la logique pure de l'écran 4, rendue
 * par AddonsStep.tsx. Les fonctions de addonUi.ts et marketUi.ts sont reprises telles quelles.
 *
 * Quels add-ons (addonStepIds) : ceux des packs cochés. Après une application réussie de
 * l'écran 2, `lastApply.addons` (= planPacks(...).addons = packAddons de la sélection
 * appliquée) ; sinon ceux de la sélection qui décrit l'état réel (initialPackSelection de la
 * liste du Market, à défaut la base du brouillon). Ordre de la table des packs, sans doublon.
 *
 * Chaque ligne (addonStepRows) : le risque DU CATALOGUE (statique : Holehe reste « Intrusif » même
 * si la liste du main manque ou dit autre chose), en toutes lettres (intrusif :
 * `onboarding.addons.intrusiveHint`, jamais `modules.addons.riskHint.intrusive`, qui parle de
 * mot de passe alors que Holehe tourne avec -NP), ce qu'il contacte, sa taille (réelle s'il est
 * installé, approximative sinon), la plage de Python d'un add-on pip, et son état : installable,
 * à mettre à jour, à réparer, déjà installé, en cours d'installation, bloqué (raison du main :
 * « 100 % local », système non pris en charge…) ou liste pas encore lue. Aucune case n'est
 * cochée d'office (INITIAL_ADDON_CHECKS est vide, D9).
 *
 * `installAddons(ids, lang)` — bouton « Installer les outils cochés » :
 *  - refusé (rend sans rien faire) si une file tourne déjà (`addonRun` non fini) ou si `ids`
 *    ne contient aucun add-on connu ;
 *  - pose `addonRun = { ids, current: null, results: [], stopRequested: false, finished: false,
 *    stopped: false }`, puis installe UN add-on à la fois, en attendant la fin de chacun (le main
 *    n'a de verrou que par add-on : deux add-ons différents s'installeraient en parallèle).
 *    Chacun passe par le store des add-ons, donc par son dialogue natif de consentement ;
 *  - avant chaque add-on, s'arrête (`stopped`) si Annuler est demandé, sans `useMarket.canEdit`,
 *    en « 100 % local » ou sans pont ;
 *  - après chaque add-on : un refus du consentement, de la version de Python ou toute erreur
 *    propre à l'add-on (dont 'busy' : déjà en cours d'installation) passe au suivant ;
 *    'cancelled' et 'network-disabled' arrêtent la file ;
 *  - écrit par `useOnboarding.setState` (`current`, `results` dans l'ordre, `finished`) ;
 *  - ne rejette jamais. Fermer l'assistant n'arrête pas la file (elle vit ici et dans le store) :
 *    les dialogues natifs des add-ons suivants s'ouvrent encore, c'est l'action demandée.
 * `cancelAddons()` — bouton « Annuler » de la file : pose `stopRequested`, puis demande au store
 *    des add-ons d'interrompre l'installation en cours. C'est le SEUL endroit de
 *    components/onboarding/ qui annule quelque chose (jamais à la fermeture de l'assistant).
 * `addonsRecap(run)` — bilan pour l'écran 5 (lot B) ; ne lit que `run`, ne sonde rien. Un add-on
 *    interrompu par « Annuler » ('cancelled') compte comme « pas tenté », pas comme un échec.
 *
 * D26 : rien ici ne touche au mode réseau ni au profil d'organisation ; le mode local est
 * seulement LU (arrêt de la file). Décision n° 8 : rien ici ne sonde ; la liste des add-ons est
 * lue par AddonsStep à son montage, après les clics de l'utilisateur.
 */
import {
  ADDON_IDS,
  addonById,
  type AddonCatalogEntry,
  type AddonId,
  type AddonInfo,
  type AddonInstallError,
  type AddonInstallResult,
  type AddonLang,
  type AddonRisk,
  type PyVersion
} from '@shared/addonCatalog'
import { initialPackSelection, packAddons, packEnvFrom, packOfAddon, type PackId } from '@shared/modulePacks'
import {
  addonCardPlan,
  addonText,
  formatAddonSize,
  installErrorMessage,
  riskHint,
  riskLabel
} from '@/components/modules/addons/addonUi'
import { t, type Locale, type MessageKey } from '@/i18n'
import { addonsApi, useAddons, type AddonOp } from '@/store/addons'
import { useMarket } from '@/store/market'
import {
  useOnboarding,
  type AddonRun,
  type AddonRunResult,
  type PacksApplyResult,
  type PacksDraft
} from '@/store/onboarding'
import { useSettings } from '@/store/settings'

// ─────────────────────────────────────────────────────────────────────
// Lignes de l'écran (pur)
// ─────────────────────────────────────────────────────────────────────

const KNOWN_IDS: ReadonlySet<string> = new Set<string>(ADDON_IDS)

/** Add-ons connus du catalogue, dans l'ordre donné, sans doublon. */
function cleanIds(ids: readonly unknown[]): AddonId[] {
  const out: AddonId[] = []
  for (const id of ids) {
    if (typeof id === 'string' && KNOWN_IDS.has(id) && !out.includes(id as AddonId)) out.push(id as AddonId)
  }
  return out
}

/** Nom affiché d'un add-on (catalogue) ; l'identifiant s'il est inconnu. */
export function addonName(id: string): string {
  return addonById(id)?.name ?? id
}

/**
 * Plage de Python lisible SANS mot d'aucune langue : « 3.11 – 3.14 », « 3.14 » (un seul mineur),
 * « ≥ 3.11 ». Même forme que formatPythonRange (src/main/cosintCli.ts, fichier du main que le
 * renderer ne peut pas importer) : l'égalité est vérifiée par un test pour chaque add-on pip.
 */
export function pythonRangeText(min: PyVersion, maxExclusive: PyVersion | null): string {
  const low = `${min[0]}.${min[1]}`
  if (maxExclusive === null) return `≥ ${low}`
  if (maxExclusive[0] !== min[0] || maxExclusive[1] < 1) return `≥ ${low}, < ${maxExclusive[0]}.${maxExclusive[1]}`
  const high = `${maxExclusive[0]}.${maxExclusive[1] - 1}`
  return high === low ? low : `${low} – ${high}`
}

/** Plage de Python exigée par un add-on pip ; null pour un binaire (aucun Python). */
export function addonPythonRange(entry: Pick<AddonCatalogEntry, 'install'>): string | null {
  const install = entry.install
  return install.type === 'pip' ? pythonRangeText(install.python.min, install.python.maxExclusive) : null
}

/** Ce que lit addonStepIds, pris dans useOnboarding, useMarket et les réglages. */
export interface AddonStepSource {
  /** useOnboarding : bilan de la dernière application de l'écran 2. */
  readonly lastApply: PacksApplyResult | null
  /** useOnboarding : brouillon de l'écran 2 (sa base décrit l'état réel quand la liste a été lue). */
  readonly packsDraft: PacksDraft | null
  /** useMarket : liste du Market ; vide tant qu'elle n'est pas lue. */
  readonly marketModules: Parameters<typeof packEnvFrom>[0]
  /** Réglages : modules désactivés. */
  readonly disabledModules: readonly string[]
}

/** Add-ons proposés à l'écran 4 (voir l'en-tête), dans l'ordre de la table des packs. */
export function addonStepIds(source: AddonStepSource): AddonId[] {
  if (source.lastApply !== null && source.lastApply.error === null) return cleanIds(source.lastApply.addons)
  const real =
    source.marketModules.length > 0
      ? initialPackSelection(packEnvFrom(source.marketModules, source.disabledModules))
      : (source.packsDraft?.baseline ?? null)
  return real === null ? [] : cleanIds(packAddons(real))
}

/**
 * État d'une ligne :
 *  - 'loading' : liste des add-ons pas encore lue ;
 *  - 'install', 'update', 'repair' : case à cocher active ;
 *  - 'installed' : déjà installé et à jour (aucune case) ;
 *  - 'installing' : installation en cours (ici ou dans une autre fenêtre) ;
 *  - 'blocked' : le main refuse l'installation maintenant (`reason`).
 */
export type AddonRowStatus = 'loading' | 'install' | 'update' | 'repair' | 'installed' | 'installing' | 'blocked'

export interface AddonStepRow {
  readonly id: AddonId
  readonly name: string
  /** Pack qui propose l'add-on (titre du groupe) ; null s'il n'est dans aucun. */
  readonly pack: PackId | null
  /** TOUJOURS le risque du catalogue (statique), jamais celui de la liste du main. */
  readonly risk: AddonRisk
  /** « Passif », « Actif », « Intrusif ». */
  readonly riskName: string
  /** Le risque en toutes lettres (affiché, pas en infobulle). */
  readonly riskText: string
  /** « Contacte : … » (texte du catalogue dans la langue de l'interface). */
  readonly contacts: string
  /** Taille réelle si installé, sinon « ≈ 155 Mo ». */
  readonly sizeText: string
  /** Plage de Python d'un add-on pip (« 3.11 – 3.14 ») ; null pour un binaire. */
  readonly python: string | null
  readonly status: AddonRowStatus
  /** Case à cocher utilisable (install, update, repair). */
  readonly checkable: boolean
  /** Raison d'un add-on bloqué (clé i18n), ou null. */
  readonly reason: MessageKey | null
  /** Installé mais avis pas encore accepté (il le sera dans le Market, au premier usage). */
  readonly needsConsent: boolean
}

function rowStatus(
  info: AddonInfo | null,
  localInstalling: boolean,
  loaded: boolean
): { status: AddonRowStatus; reason: MessageKey | null } {
  if (localInstalling) return { status: 'installing', reason: null }
  if (info === null) {
    // Liste lue sans cet add-on (catalogue du main plus ancien…) : pas installable d'ici.
    return loaded ? { status: 'blocked', reason: 'modules.addons.problem.unavailable' } : { status: 'loading', reason: null }
  }
  const plan = addonCardPlan(info, false)
  if (plan.primary === 'cancel') return { status: 'installing', reason: null }
  if (plan.primary === null) return { status: 'installed', reason: null }
  if (plan.blockedBy !== null) return { status: 'blocked', reason: plan.blockedBy }
  return { status: plan.primary, reason: null }
}

/** Risque en toutes lettres : la clé neuve de l'assistant pour un intrusif (Holehe). */
function riskSentence(risk: AddonRisk): string {
  return risk === 'intrusive' ? t('onboarding.addons.intrusiveHint') : riskHint(risk)
}

/**
 * Lignes de l'écran 4 pour `ids` (addonStepIds). `infos` : liste du main (useAddons.addons) ;
 * `ops` : opérations de cette fenêtre (useAddons.ops) ; `loaded` : liste lue au moins une fois.
 */
export function addonStepRows(
  ids: readonly AddonId[],
  infos: readonly AddonInfo[],
  ops: Readonly<Record<string, AddonOp>>,
  locale: Locale,
  loaded: boolean
): AddonStepRow[] {
  const rows: AddonStepRow[] = []
  for (const id of cleanIds(ids)) {
    const entry = addonById(id)
    if (entry === null) continue
    const info = infos.find((candidate) => candidate.id === id) ?? null
    const installing = Object.hasOwn(ops, id) && ops[id].installing === true
    const { status, reason } = rowStatus(info, installing, loaded)
    const risk = entry.risk
    rows.push({
      id,
      name: entry.name,
      pack: packOfAddon(id),
      risk,
      riskName: riskLabel(risk),
      riskText: riskSentence(risk),
      contacts: t('modules.addons.contacts', { list: addonText(entry.contacts, locale) }),
      sizeText:
        info !== null && info.state !== 'absent' && info.sizeBytes !== null
          ? formatAddonSize(info.sizeBytes)
          : t('modules.addons.approxSize', { n: entry.approxSizeMb }),
      python: addonPythonRange(entry),
      status,
      checkable: status === 'install' || status === 'update' || status === 'repair',
      reason,
      needsConsent: status === 'installed' && info !== null && !info.consent
    })
  }
  return rows
}

/** Groupe de lignes d'un même pack, dans l'ordre d'apparition. */
export interface AddonRowGroup {
  readonly pack: PackId | null
  readonly rows: readonly AddonStepRow[]
}

export function addonRowGroups(rows: readonly AddonStepRow[]): AddonRowGroup[] {
  const groups: { pack: PackId | null; rows: AddonStepRow[] }[] = []
  for (const row of rows) {
    const group = groups.find((candidate) => candidate.pack === row.pack)
    if (group) group.rows.push(row)
    else groups.push({ pack: row.pack, rows: [row] })
  }
  return groups
}

/** Texte d'état court d'une ligne (à côté du nom) ; '' s'il n'y a rien à dire. */
export function addonRowStateText(row: AddonStepRow): string {
  switch (row.status) {
    case 'update':
      return t('modules.addons.state.outdated')
    case 'repair':
      return t('modules.addons.state.broken')
    case 'installing':
      return t('modules.addons.state.installing')
    case 'installed':
      return row.needsConsent
        ? `${t('modules.addons.state.installed')} · ${t('modules.addons.menu.needsConsent')}`
        : t('modules.addons.state.installed')
    default:
      return ''
  }
}

/** Cases cochées à l'arrivée sur l'écran : aucune (D9 : aucun add-on coché d'office). */
export const INITIAL_ADDON_CHECKS: readonly AddonId[] = Object.freeze([] as AddonId[])

/** File de « Installer les outils cochés » : cochés ET installables, dans l'ordre des lignes. */
export function addonsToInstall(checked: readonly AddonId[], rows: readonly AddonStepRow[]): AddonId[] {
  const wanted = new Set<string>(checked)
  return rows.filter((row) => row.checkable && wanted.has(row.id)).map((row) => row.id)
}

/** Une file tourne (pas finie). */
export function addonRunActive(run: AddonRun | null): boolean {
  return run !== null && !run.finished
}

/** « Installation de Sherlock (2 sur 3)… » ; null hors installation. */
export function addonProgressText(run: AddonRun | null): string | null {
  if (run === null || run.finished || run.current === null) return null
  const index = run.ids.indexOf(run.current) + 1
  return t('onboarding.addons.progress', { name: addonName(run.current), index, total: run.ids.length })
}

// ─────────────────────────────────────────────────────────────────────
// Textes de bilan d'un add-on (pur)
// ─────────────────────────────────────────────────────────────────────

const PYTHON_ERRORS: ReadonlySet<AddonInstallError> = new Set<AddonInstallError>([
  'python-missing',
  'python-too-old',
  'python-too-new'
])

/**
 * Version de Python trouvée, lue dans le détail du main (« Python 3.15.0 ≠ 3.11 – 3.14 ») ;
 * null si le détail n'en nomme pas (aucun Python trouvé : « Python 3.11 – 3.14 »).
 */
export function foundPythonVersion(detail: string | null | undefined): string | null {
  if (typeof detail !== 'string') return null
  const match = /^Python (\S{1,32}) ≠ /.exec(detail.trim())
  return match ? match[1] : null
}

export type AddonOutcomeTone = 'ok' | 'neutral' | 'error'

/** Ligne de bilan d'un add-on de la file. */
export interface AddonOutcome {
  readonly id: AddonId
  readonly tone: AddonOutcomeTone
  readonly text: string
  /** Détail à montrer tel quel (commande apt…), ou null. */
  readonly detail: string | null
}

/**
 * Bilan lisible d'un add-on : installé ; refusé dans le dialogue (on passe au suivant) ;
 * interrompu ; refus de la version de Python dit en clair, avec la version trouvée et la plage
 * exigée (`onboarding.addons.pythonRefused`) ; sinon le message d'erreur d'installation du
 * Market, suivi du détail du main.
 */
export function addonOutcome(result: AddonRunResult): AddonOutcome {
  const id = result.id
  const entry = addonById(id)
  const name = entry?.name ?? id
  const error = result.error
  if (error === null) return { id, tone: 'ok', text: t('modules.addons.installed', { name }), detail: null }
  if (error === 'consent-declined') {
    return { id, tone: 'neutral', text: t('onboarding.addons.declined', { name }), detail: null }
  }
  const failed = t('modules.addons.installFailed', { name, reason: installErrorMessage(error) })
  if (error === 'cancelled') return { id, tone: 'neutral', text: failed, detail: null }
  if (PYTHON_ERRORS.has(error)) {
    const range = entry !== null ? addonPythonRange(entry) : null
    const found = foundPythonVersion(result.detail)
    if (range !== null && found !== null) {
      return { id, tone: 'error', text: t('onboarding.addons.pythonRefused', { name, detail: found, range }), detail: null }
    }
    // Aucun Python dans la plage : le message du Market, puis la plage exigée.
    if (range !== null) {
      return { id, tone: 'error', text: `${failed} ${t('onboarding.addons.needsPython', { range })}`, detail: null }
    }
  }
  return { id, tone: 'error', text: failed, detail: result.detail }
}

// ─────────────────────────────────────────────────────────────────────
// File d'installation (écrit dans useOnboarding)
// ─────────────────────────────────────────────────────────────────────

/** Bilan de la file d'add-ons, pour l'écran 5. */
export interface AddonsRecap {
  /** Installés par la file, dans l'ordre. */
  readonly installed: readonly AddonId[]
  /** Consentement refusé dans le dialogue natif. */
  readonly declined: readonly AddonId[]
  /** Échecs (dont refus de la version de Python). */
  readonly failed: readonly AddonId[]
  /** Pas tentés : file arrêtée avant eux, interrompus par « Annuler », ou pas encore atteints. */
  readonly notAttempted: readonly AddonId[]
  /** La file tourne encore. */
  readonly running: boolean
}

/**
 * Modifie la file en cours, si c'est bien celle-ci (même tableau `ids` : chaque modification
 * le reprend tel quel) ; une file remplacée entre-temps n'est jamais réécrite.
 */
function patchRun(ids: readonly AddonId[], patch: Partial<AddonRun>): void {
  const run = useOnboarding.getState().addonRun
  if (run === null || run.ids !== ids) return
  useOnboarding.setState({ addonRun: { ...run, ...patch } })
}

/** Raison d'arrêter la file AVANT l'add-on suivant. */
function mustStop(run: AddonRun): boolean {
  return (
    run.stopRequested ||
    !useMarket.getState().canEdit ||
    useSettings.getState().networkMode === 'local' ||
    addonsApi() === null
  )
}

/** Installe un add-on par le store des add-ons (dialogue natif compris) ; ne rejette jamais. */
async function installOne(id: AddonId, lang: AddonLang): Promise<AddonRunResult> {
  const store = useAddons.getState()
  // Déjà en cours d'installation dans cette fenêtre (lancée depuis le Market) : on passe.
  if (Object.hasOwn(store.ops, id) && store.ops[id].installing) return { id, error: 'busy', detail: null }
  let result: AddonInstallResult | null = null
  try {
    result = await store.install(id, lang)
  } catch {
    result = null
  }
  if (result === null) {
    // Le store a rangé l'erreur de l'appel dans ops[id] (échec du pont : 'failed').
    const ops = useAddons.getState().ops
    const error = Object.hasOwn(ops, id) ? ops[id].error : null
    return { id, error: error ?? 'failed', detail: null }
  }
  if (result.ok) return { id, error: null, detail: null }
  return { id, error: result.error, detail: typeof result.detail === 'string' ? result.detail : null }
}

/** Installe les add-ons cochés, un à la fois (voir l'en-tête). Ne rejette jamais. */
export async function installAddons(ids: readonly AddonId[], lang: AddonLang): Promise<void> {
  const previous = useOnboarding.getState().addonRun
  if (previous !== null && !previous.finished) return
  const queue = cleanIds(ids)
  if (queue.length === 0) return
  useOnboarding.setState({
    addonRun: { ids: queue, current: null, results: [], stopRequested: false, finished: false, stopped: false }
  })
  let stopped = false
  try {
    for (const id of queue) {
      const run = useOnboarding.getState().addonRun
      if (run === null || run.ids !== queue) return
      if (mustStop(run)) {
        stopped = true
        break
      }
      patchRun(queue, { current: id })
      const result = await installOne(id, lang)
      const after = useOnboarding.getState().addonRun
      if (after === null || after.ids !== queue) return
      patchRun(queue, { current: null, results: [...after.results, result] })
      if (result.error === 'cancelled' || result.error === 'network-disabled') {
        stopped = true
        break
      }
    }
  } catch {
    stopped = true
  } finally {
    patchRun(queue, { current: null, finished: true, stopped })
  }
}

/** « Annuler » : arrête la file avant l'add-on suivant et interrompt celui en cours. */
export function cancelAddons(): void {
  const run = useOnboarding.getState().addonRun
  if (run === null || run.finished || run.stopRequested) return
  useOnboarding.setState({ addonRun: { ...run, stopRequested: true } })
  if (run.current !== null) useAddons.getState().cancelInstall(run.current)
}

/** Bilan de la file pour l'écran 5. */
export function addonsRecap(run: AddonRun | null): AddonsRecap {
  if (run === null) return { installed: [], declined: [], failed: [], notAttempted: [], running: false }
  const errors = new Map<AddonId, AddonInstallError | null>()
  for (const result of run.results) errors.set(result.id, result.error)
  const installed: AddonId[] = []
  const declined: AddonId[] = []
  const failed: AddonId[] = []
  const notAttempted: AddonId[] = []
  for (const id of run.ids) {
    if (!errors.has(id)) {
      notAttempted.push(id)
      continue
    }
    const error = errors.get(id) ?? null
    if (error === null) installed.push(id)
    else if (error === 'consent-declined') declined.push(id)
    else if (error === 'cancelled') notAttempted.push(id)
    else failed.push(id)
  }
  return { installed, declined, failed, notAttempted, running: !run.finished }
}
