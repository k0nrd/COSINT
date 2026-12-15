/**
 * v2.0 — exécution des modules OSINT depuis le tableau (clic droit « Modules ▸ »,
 * sélection multiple).
 *
 * File d'attente locale : au plus MAX_IN_FLIGHT recherches lancées à la fois (le main
 * refuse au-delà avec « busy ») ; les suivantes attendent. Chaque rapport reçu est
 * transformé (lib/moduleResults) puis écrit en UNE transaction (createGraph + détails
 * ajoutés à la graine) : un seul Ctrl+Z retire tout le résultat, et les pairs le
 * reçoivent par Yjs.
 *
 * La file vit dans une SESSION par tableau (hors React), pas dans le composant : un
 * remontage du tableau (changement de langue de l'interface, StrictMode) ne perd ni
 * n'annule aucune recherche — la nouvelle instance reprend la session. Les recherches
 * ne sont annulées que si aucun tableau ne la reprend dans SESSION_GRACE_MS (tableau
 * fermé). Les rapports arrivés pendant ce court intervalle sont appliqués à la reprise.
 *
 * v2.0 — add-ons (outils externes) : un slug « addon_<id> » demandé par le clic droit
 * est lancé SEUL (une exécution par add-on, une seule entité, jamais via « Tous les
 * modules » ni la sélection multiple), par addonsRun / addonsRunImage ; au plus UN
 * add-on en cours par tableau (le main l'impose aussi). Les événements (progression,
 * rapport, erreur) arrivent par le même canal que les modules ; la dernière ligne de
 * progression est affichée sur la pastille, annulable comme une recherche.
 *
 * v2.0 — contre-vérification (Sherlock) : seconde étape de la MÊME exécution, annoncée
 * par un événement « stage » ; la pastille affiche « vérification des résultats… ».
 * L'annuler pendant cette étape n'abandonne PAS les résultats : le main livre le rapport
 * du premier passage, « non vérifié ». Le réglage (store/settings.addonCounterCheck) est
 * lu au lancement et transmis au main (`verify`).
 *
 * v2.0 — modules « à demande explicite » (username_sites, person_name_search ; cf.
 * EXPLICIT_ONLY_MODULES) : jamais lancés par « tous les modules compatibles » (liste de
 * slugs absente), au plus UNE recherche de ce genre en cours par tableau, et une
 * confirmation quand l'un d'eux est demandé sur plus de EXPLICIT_CONFIRM_ABOVE fiches.
 * Cette file ne voit que les recherches de SA fenêtre : la borne « une à la fois » pour
 * toute l'application est tenue par le main (`modules:lookup` répond « busy » tant qu'une
 * autre fenêtre en a une en cours ; la recherche revient alors en file et réessaie).
 *
 * v2.0 (L7) — « Lancer le groupe » (packRunSlugs : jamais d'add-on ni de module à demande
 * explicite) et « Recherche de pseudo complète » (fullPseudoSearch : username_sites et les
 * profils installés) arrivent ici comme une liste de slugs NOMMÉS, sans chemin propre :
 * une graine = UNE recherche avec tous ses modules ; la recherche complète contient
 * username_sites, elle suit donc la règle « une recherche explicite à la fois » et ne pose
 * qu'un rappel OPSEC. Les noms affichés et écrits suivent la langue de l'interface
 * (moduleDisplayNameOf).
 *
 * v2.0 — rappel « adresse IP / VPN » (OPSEC) : AVANT toute mise en file d'une recherche
 * qui quitte le poste (modules en ligne, add-ons marqués), la fenêtre de confirmation
 * est demandée (store/opsecNotice) — première fois, puis au plus une fois toutes les
 * 12 heures, toutes fenêtres confondues. Refusée : rien n'est mis en file. La
 * contre-vérification d'un add-on est la seconde étape de la MÊME exécution, faite par
 * le main : elle est couverte par cette unique demande, jamais par une seconde.
 *
 * v2.0 — photos de profil trouvées : APRÈS l'écriture d'un rapport, les photos qui
 * manquent sont demandées au main (octets seulement, adresses de SON rapport), décodées
 * ici puis rangées dans une transaction qui est son propre pas d'annulation (Ctrl+Z retire
 * les photos, puis la recherche ; flow/applyProfilePhotos). Rien en
 * visiteur, en « 100 % local » ou avec le réglage « Télécharger les photos de profil
 * trouvées » décoché ; le paragraphe du rappel OPSEC le dit.
 *
 * v2.0 (T-0018, L10) — journal des recherches : UNE entrée par recherche qui a quitté le
 * poste, écrite à la FIN, dans `handleEvent`, après l'écriture des résultats (lib/lookupLog),
 * seulement si le poste peut encore écrire. Jamais pour ce qui n'est pas parti (refus au
 * lancement, annulation en file, dialogue de fichier fermé). Le journal ne casse jamais la
 * fin d'une recherche (try/catch). Quand la file de la session se vide, un bilan EN NOMBRES
 * SEULEMENT (shared/lookupNotice) est envoyé au main, qui fait clignoter la fenêtre et
 * affiche la notification du système si elle n'est pas au premier plan : jamais la cible.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  defaultRunSlugs,
  entityTypeToModuleKind,
  isExplicitOnlyModule,
  moduleRunKind,
  modulesForEntity,
  type LookupReport,
  type ModuleEvent,
  type ModuleInfo,
  type ModuleKind,
  type ModuleRunError
} from '@shared/cosintModules'
import { isPersonalModule, moduleDisplayName } from '@shared/moduleNames'
import {
  ADDON_CATALOG,
  addonById,
  normalizeAddonSeedTarget,
  type AddonCatalogEntry,
  type AddonRunError,
  type AddonRunFileResult,
  type AddonRunResult
} from '@shared/addonCatalog'
import type { BoardEdgeData, BoardNodeData } from '@/types'
import type { BoardHandle } from '@/sync/BoardDoc'
import { addEntityField, createGraph, setNodeResults, updateEntityFieldValue } from '@/sync/boardOps'
import { readAllEdges, readAllNodes } from '@/sync/model'
import { readFileStatus } from '@/sync/files'
import { isInlineImageRef } from '@/lib/entityImages'
import { summarizeModuleRun } from '@/lib/moduleResults'
import { planModuleRun } from '@/lib/resultLists'
import { modulesApi, useModules } from '@/store/modules'
import { addonsApi } from '@/store/addons'
import { marketAddonId, useMarket } from '@/store/market'
import { opsecNoticeDue, requestOpsecNotice } from '@/store/opsecNotice'
import { useSettings } from '@/store/settings'
import { useToasts } from '@/store/toasts'
import {
  describeOutcomes,
  enabledModules,
  entityLookupTarget,
  runErrorMessage
} from '@/components/modules/moduleUi'
import {
  addonLang,
  addonRunErrorMessage,
  dataUrlToBytes,
  entityCoverImageRef,
  pickExplicitAddon,
  progressSnippet,
  splitRunSlugs,
  type AddonLocalRunError
} from '@/components/modules/addons/addonUi'
import { getLocale, t } from '@/i18n'
import {
  appendLookupLogEntry,
  buildLookupLogEntry,
  LOOKUP_LOG_NOTICE_VERSION,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { emptyLookupNotice, LOOKUP_NOTICE_MAX, type LookupDoneNotice } from '@shared/lookupNotice'
import { fetchAndApplyProfilePhotos } from './applyProfilePhotos'

/** Recherches simultanées (même plafond que le processus principal). */
const MAX_IN_FLIGHT = 3
/** Nouvel essai d'une recherche refusée « busy » (ms). */
const BUSY_RETRY_MS = 1500
/** Problèmes signalés par rapport (au-delà : silence, pour ne pas noyer l'écran). */
const MAX_PROBLEM_TOASTS = 3
/** Événements reçus avant la réponse de modulesLookup (runId encore inconnu). */
const MAX_ORPHAN_EVENTS = 20
/** Délai de reprise d'une session par un tableau remonté avant annulation (ms). */
export const SESSION_GRACE_MS = 2000
/**
 * Un module à demande explicite lancé sur PLUS de fiches que ce nombre demande une
 * confirmation (chaque fiche = un balayage complet, rien n'est mis en cache entre deux).
 */
export const EXPLICIT_CONFIRM_ABOVE = 5

export interface ModuleRunEntry {
  key: string
  runId: string | null
  seedId: string
  target: string
  kind: ModuleKind
  slugs: string[]
  names: string[]
  state: 'queued' | 'starting' | 'running'
  /** v2.0 : id de l'add-on lancé (exécution seule) ; null pour des modules Python. */
  addon: string | null
  /** v2.0 : dernière ligne de progression reçue (add-ons) ; null sinon. */
  progress: string | null
  /** v2.0 : 'verify' pendant la contre-vérification des résultats ; absent avant. */
  stage?: 'verify'
  /** Sites en cours de contre-vérification (étape 'verify'). */
  verifyCount?: number
}

interface InternalRun extends ModuleRunEntry {
  cancelled: boolean
  addonEntry: AddonCatalogEntry | null
  /** v2.0 : exécution « Analyser un fichier… » (fichier original choisi dans le main). */
  fromFile: boolean
  /**
   * T-0018 : début de la recherche (ms) : runId reçu (repli : passage en « starting »), ou
   * création d'une recherche sur fichier. Facultatif (les tests construisent des recherches sans lui).
   */
  startedAt?: number
  /** T-0018 : versions des outils capturées à la mise en file, par slug (repli en cas d'erreur). */
  versions?: Record<string, string>
  /** T-0018 : fin déjà inscrite au journal et au bilan : jamais deux fois. */
  logged?: boolean
  /** T-0039 : type de la fiche de départ (« ip », « company »…), pour le journal. Absent : recherche sur fichier. */
  entityType?: string
}

/** Add-ons dont l'état exige une action sur leur fiche du Market (ouverte en détails). */
const ADDON_ERRORS_OPENING_CARD: readonly AddonRunError[] = [
  'not-installed',
  'outdated',
  'consent-required',
  'unavailable',
  'platform-unsupported'
]

/** Réponse au lancement : runId, erreur de module, erreur d'add-on ou refus local. */
type LaunchResult =
  | { runId: string }
  | { error: ModuleRunError }
  | { addonError: AddonRunError | AddonLocalRunError }

/** Graine d'une recherche : entité visée (déjà écrite dans le document). */
export interface ModuleRunSeed {
  id: string
  entityType: string
  target: string
  /**
   * Titre BRUT de l'entité (avant réduction d'une URL de profil à l'identifiant) :
   * un add-on propre à une plateforme (Instaloader) vérifie l'hôte de l'URL.
   * Absent = `target`.
   */
  raw?: string
}

interface UseModuleRunsOptions {
  handle: BoardHandle
  author: string
  canEdit: boolean
  getNodes: () => BoardNodeData[]
  getEdges: () => BoardEdgeData[]
  /** Appelé après l'écriture d'un résultat (sélection + recadrage). */
  onResults: (seedId: string, newIds: string[]) => void
}

/**
 * Graine d'une exécution « Analyser un fichier… » : appelée APRÈS le choix du fichier
 * (dialogue natif du main) avec son seul NOM ; renvoie l'id de l'entité qui recevra
 * les résultats (entité sélectionnée ou nouvelle entité « fichier »), ou null.
 */
export type FileRunSeedFactory = (fileName: string) => string | null

export interface ModuleRunsApi {
  runs: ModuleRunEntry[]
  /**
   * v2.0 : lance un add-on « fichier » (ExifTool) sur un fichier ORIGINAL choisi dans
   * un dialogue natif du main. Le fichier n'est jamais ajouté au tableau : seuls les
   * résultats y sont écrits, sur la graine fournie par `makeSeed`.
   */
  runFileAddon: (addonId: string, makeSeed: FileRunSeedFactory) => void
  /**
   * Lance les modules sur des entités du tableau. Slugs absents = tous les compatibles,
   * SAUF les modules à demande explicite (ils ne partent que nommés). Une recherche qui
   * quitte le poste passe d'abord par le rappel OPSEC s'il est dû.
   */
  runOnEntities: (entityIds: string[], slugs?: string[]) => void
  cancelRun: (key: string) => void
  /** Annule TOUTES les recherches du tableau (en attente et en cours). */
  cancelAll: () => void
}

/** Instance montée du hook qui possède la session (options à jour, état React). */
interface Owner {
  options: { current: UseModuleRunsOptions }
  setRuns: (runs: ModuleRunEntry[]) => void
}

interface Session {
  boardId: string
  queue: InternalRun[]
  orphans: Map<string, ModuleEvent>
  /** Fins de recherche reçues sans propriétaire monté : appliquées à la reprise. */
  pending: Array<{ run: InternalRun; event: ModuleEvent }>
  owner: Owner | null
  unsubscribe: (() => void) | null
  disposeTimer: ReturnType<typeof setTimeout> | null
  disposed: boolean
  /** T-0018 : bilan du lot en cours, cumulé jusqu'à ce que la file se vide (notification). */
  notice: LookupDoneNotice
  /** T-0018 : recherches du bilan NON annulées par l'utilisateur (aucun envoi si 0). */
  noticeWanted: number
  /** T-0018 : « journal plein » déjà dit pour ce tableau (une fois par session). */
  logFullAnnounced: boolean
}

const sessions = new Map<string, Session>()
let nextRunKey = 1
/**
 * T-0018 : la phrase d'information du journal a déjà été rappelée par un toast dans ce
 * lancement de l'application (une fois par lancement, tant que le bandeau n'est pas validé).
 */
let lookupLogToastShown = false

function pushToast(message: string, kind: 'info' | 'success' | 'error'): void {
  useToasts.getState().push(message, kind)
}

/**
 * v2.0 (L7, §6.4) — nom affiché d'un module dans la langue ACTUELLE de l'interface : celui
 * de la table des noms (shared/moduleNames) pour un module du catalogue ; le nom du
 * manifeste pour un module personnel (même s'il porte le slug d'un module du catalogue) ou
 * absent de la table ; à défaut, le slug. Les textes écrits sur le tableau (libellés des
 * liens, outil d'une fiche de résultats, ligne de synthèse) sont donc dans la langue de
 * celui qui lance : lib/moduleResults et lib/resultLists reconnaissent les autres noms.
 */
function moduleDisplayNameOf(module: Pick<ModuleInfo, 'slug' | 'name' | 'source' | 'origin'>): string {
  return moduleDisplayName(module.slug, getLocale(), module.name, isPersonalModule(module))
}

/** Nom affiché de chaque module (table sans prototype : un slug ne lit jamais d'héritage). */
function moduleNames(): Record<string, string> {
  const names: Record<string, string> = Object.create(null) as Record<string, string>
  // Seuls les modules de la liste ont un nom : un slug absent garde son slug (jamais de
  // repli sur la table pour un module qui n'est pas installé).
  for (const m of useModules.getState().modules) names[m.slug] = moduleDisplayNameOf(m)
  // v2.0 : les add-ons ne figurent pas dans modules:list ; leur nom vient du catalogue.
  for (const entry of ADDON_CATALOG) names[entry.slug] = entry.name
  return names
}

function publish(session: Session): void {
  session.owner?.setRuns(
    session.queue.map(({ key, runId, seedId, target, kind, slugs, names, state, addon, progress, stage, verifyCount }) => ({
      key,
      runId,
      seedId,
      target,
      kind,
      slugs,
      // La pastille affiche les noms : pour un add-on, la dernière ligne de progression
      // y est jointe (une exécution peut durer plusieurs minutes).
      // Contre-vérification : l'étape est nommée (les lignes de l'outil ne disent rien d'utile).
      names:
        addon !== null && stage === 'verify'
          ? [`${names[0] ?? addon} — ${t('modules.addons.verify.step', { count: verifyCount ?? 0 })}`]
          : addon !== null && progress
            ? [`${names[0] ?? addon} — ${progress}`]
            : names,
      state,
      addon,
      progress,
      ...(stage !== undefined ? { stage, verifyCount: verifyCount ?? 0 } : {})
    }))
  )
}

function remove(session: Session, key: string): void {
  session.queue = session.queue.filter((run) => run.key !== key)
  publish(session)
}

/**
 * Écrit le résultat d'un rapport sur le tableau et en fait le résumé. Rend le nombre de
 * fiches CRÉÉES sur le tableau (fiches ordinaires et fiches de résultats ; 0 si rien n'est
 * écrit) : le journal des recherches (T-0018) le garde.
 */
function applyReport(owner: Owner, run: InternalRun, report: LookupReport): number {
  const { handle, author, canEdit, onResults } = owner.options.current
  // Lu dans le DOCUMENT, jamais dans l'état React (getNodes / getEdges) : celui-ci
  // n'est à jour qu'au rendu suivant. Deux rapports traités avant ce rendu verraient
  // le même tableau — le second empilerait ses entités sur celles du premier et
  // recréerait celles qu'il vient d'ajouter.
  const nodes = readAllNodes(handle.doc)
  const seed = nodes.find((node) => node.id === run.seedId)
  if (!seed) {
    pushToast(t('modules.run.seedGone', { target: run.target }), 'info')
    return 0
  }
  if (!canEdit) {
    pushToast(t('modules.run.readOnly', { target: run.target }), 'info')
    return 0
  }
  const names = moduleNames()
  // Fiches ordinaires + fiches de résultats (beaucoup de résultats du même type → une
  // liste au lieu de dizaines de fiches, cf. lib/resultLists).
  const plan = planModuleRun(seed, report, nodes, author, {
    moduleNames: names,
    existingEdges: readAllEdges(handle.doc).map((edge) => ({ source: edge.source, target: edge.target }))
  })
  /** Pas d'annulation de cette recherche (photos : rien n'est rangé s'il a été annulé). */
  let undoStep: unknown = null
  if (
    plan.nodes.length > 0 ||
    plan.edges.length > 0 ||
    plan.seedFields.length > 0 ||
    plan.summaryUpdates.length > 0 ||
    plan.cardNodes.length > 0 ||
    plan.cardUpdates.length > 0 ||
    plan.verdictUpdates.length > 0
  ) {
    // Une seule transaction (nœuds, liens, fiches de résultats, détails de la graine) =
    // un seul pas d'annulation, distinct de l'action précédente de l'utilisateur.
    handle.undo.stopCapturing()
    const stackBefore = handle.undo.undoStack.length
    handle.doc.transact(() => {
      createGraph(handle, [...plan.nodes, ...plan.cardNodes], [...plan.edges, ...plan.cardEdges])
      for (const update of plan.cardUpdates) {
        setNodeResults(handle, update.id, update.results, update.title, author)
      }
      for (const field of plan.seedFields) {
        const id = addEntityField(handle, seed.id, field.label, 'text', author)
        if (id) updateEntityFieldValue(handle, seed.id, id, field.value, author)
      }
      // Synthèse datée d'un module : son champ est mis à jour, jamais empilé à chaque relance.
      for (const update of plan.summaryUpdates) {
        const id = update.fieldId ?? addEntityField(handle, seed.id, update.label, 'text', author)
        if (id) updateEntityFieldValue(handle, seed.id, id, update.value, author)
      }
      // Fiches déjà sur le tableau : leur champ « État » (ou un ancien « Vérification »)
      // suit le verdict que cette recherche vient d'établir, seulement si la pastille change
      // (même transaction, même Ctrl+Z).
      for (const update of plan.verdictUpdates) {
        for (const field of update.fields) {
          const id = field.fieldId ?? addEntityField(handle, update.nodeId, field.label, 'text', author)
          if (id) updateEntityFieldValue(handle, update.nodeId, id, field.value, author)
        }
      }
    }, handle.localOrigin)
    handle.undo.stopCapturing()
    if (handle.undo.undoStack.length > stackBefore) undoStep = handle.undo.undoStack[handle.undo.undoStack.length - 1]
    const createdIds = [...plan.nodes, ...plan.cardNodes].map((node) => node.id)
    if (createdIds.length > 0) onResults(seed.id, createdIds)
  }
  // T-0037 : la cible est redite dans « bloqué… » (plus de « Aucun résultat pour « cible » » à côté).
  const { empty, blocked, firstBlockedProblem, problems, notices } = describeOutcomes(report, names, run.target)
  // ExifTool sur l'image du TABLEAU : réencodée à l'import, elle n'a souvent plus de
  // métadonnées — on oriente vers « Analyser un fichier… » (fichier original).
  if (empty > 0 && !run.fromFile && run.addonEntry?.input === 'imageBytes' && run.addonEntry.fileRun) {
    pushToast(t('modules.addons.fileRun.reencodedHint', { name: run.addonEntry.name }), 'info')
  }
  const summary = summarizeModuleRun(plan, run.target, empty, blocked)
  // T-0037 : un module bloqué par le site (quota, captcha…) → « bloqué… » seul, pas « Aucun résultat ».
  // Sauf si le plafond des messages de problème (MAX_PROBLEM_TOASTS) COUPE le « bloqué… » : l'utilisateur
  // n'aurait alors plus aucun retour — on garde « Aucun résultat ».
  const blockedHidden = firstBlockedProblem === null || firstBlockedProblem >= MAX_PROBLEM_TOASTS
  if (!summary.quiet || blockedHidden) pushToast(summary.message, summary.kind)
  if (plan.verdictUpdates.length > 0) {
    pushToast(t('modules.run.verdictsRefreshed', { count: plan.verdictUpdates.length }), 'info')
  }
  for (const problem of problems.slice(0, MAX_PROBLEM_TOASTS)) pushToast(problem, 'error')
  // Résultats non transmis (plafond du moteur ou de l'add-on) et rapport partiel : dits
  // à l'utilisateur, jamais perdus en silence.
  for (const notice of notices.slice(0, MAX_PROBLEM_TOASTS)) pushToast(notice, 'info')
  // v2.0 — photos de profil trouvées : demandées APRÈS l'écriture des résultats, rangées
  // plus tard dans LEUR PROPRE pas d'annulation, sans message (flow/applyProfilePhotos).
  // Rien en visiteur, en « 100 % local » ou réglage décoché ; le droit d'écrire est relu
  // à chaque étape ; recherche annulée avant l'arrivée des photos → rien n'est rangé.
  if (run.runId !== null) {
    void fetchAndApplyProfilePhotos({
      handle,
      runId: run.runId,
      plan,
      canEdit: () => owner.options.current.canEdit,
      undoStep
    })
  }
  return plan.nodes.length + plan.cardNodes.length
}

/** Fin d'une recherche (rapport ou erreur) : les seuls événements inscrits au journal. */
type RunEndEvent = Extract<ModuleEvent, { type: 'done' } | { type: 'error' }>

/**
 * T-0018 : versions des outils d'une recherche, capturées à la mise en file (table sans
 * prototype : un slug ne lit jamais d'héritage). Une erreur n'a pas de rapport, donc pas de
 * version : celle-ci sert de repli.
 */
function versionsOf(tools: ReadonlyArray<{ slug: string; version?: unknown }>): Record<string, string> {
  const versions: Record<string, string> = Object.create(null) as Record<string, string>
  for (const tool of tools) {
    if (typeof tool.version === 'string') versions[tool.slug] = tool.version
  }
  return versions
}

/**
 * T-0018 : ajoute une fin de recherche au bilan du lot. Que des entiers, bornés à
 * LOOKUP_NOTICE_MAX (le main refuse un bilan plus grand). Une recherche entière sans rapport
 * (délai, sortie illisible…) compte comme « recherche échouée », sans compter ses modules ;
 * sinon chaque outil compte dans son état, et ses résultats (hors aperçus et synthèse).
 */
function addToNotice(session: Session, run: InternalRun, event: RunEndEvent, entry: TraceLookupLogEntry | null): void {
  const notice = session.notice
  const bump = (key: keyof LookupDoneNotice, by: number): void => {
    const step = Number.isFinite(by) ? Math.max(0, Math.floor(by)) : 0
    notice[key] = Math.min(LOOKUP_NOTICE_MAX, notice[key] + step)
  }
  bump('runs', 1)
  if (!run.cancelled) session.noticeWanted++
  if (event.type === 'error' && event.code !== 'cancelled') {
    bump('failedRuns', 1)
    return
  }
  if (!entry) return
  bump('findings', entry.found)
  for (const tool of entry.tools) bump(tool.outcome, 1)
}

/** T-0018 : toast de la phrase d'information, à la première entrée écrite du lancement. */
function announceLookupLogOnce(): void {
  if (lookupLogToastShown) return
  const seen = useSettings.getState().lookupLogNoticeSeen
  if (typeof seen === 'number' && seen >= LOOKUP_LOG_NOTICE_VERSION) return
  lookupLogToastShown = true
  // Les toasts n'ont pas de lien : le texte nomme le bouton « Journal » de la barre du haut.
  pushToast(t('journal.notice.toast'), 'info')
}

/**
 * T-0018 : inscrit la fin d'une recherche au journal du tableau (une seule entrée, transaction
 * à part, hors Ctrl+Z) et l'ajoute au bilan du lot. Le droit d'écrire est relu AU MOMENT
 * d'écrire : un éditeur passé visiteur pendant la recherche n'écrit rien (les pairs le
 * révoqueraient). Ni le texte libre de l'erreur ni le `detail` d'un add-on : des codes
 * seulement (lib/lookupLog). Ne lève jamais : le journal ne casse ni les résultats déjà
 * écrits ni la suite de la file.
 */
function recordLookupEnd(session: Session, owner: Owner, run: InternalRun, event: RunEndEvent, added: number): void {
  if (run.logged) return
  run.logged = true
  try {
    const { handle, author, canEdit } = owner.options.current
    const entry = buildLookupLogEntry({
      id: run.runId ?? event.runId,
      by: author,
      kind: run.kind,
      ...(run.entityType !== undefined ? { entityType: run.entityType } : {}),
      target: run.target,
      seedId: run.seedId,
      fromFile: run.fromFile,
      type: run.addonEntry ? 'addon' : 'module',
      slugs: run.slugs,
      versions: run.versions ?? {},
      startedAt: run.startedAt,
      now: Date.now(),
      cancelled: run.cancelled,
      added,
      event: event.type === 'done' ? { type: 'done', report: event.report } : { type: 'error', code: event.code }
    })
    addToNotice(session, run, event, entry)
    if (entry === null || !canEdit) return
    const result = appendLookupLogEntry(handle, entry)
    if (result === 'ok') {
      announceLookupLogOnce()
    } else if (result === 'full' && !session.logFullAnnounced) {
      // Plein : rien n'est écrit (jamais de coupe automatique) ; dit une fois par tableau ouvert.
      session.logFullAnnounced = true
      pushToast(t('journal.full'), 'info')
    }
  } catch {
    // Journal illisible ou document fermé : la recherche reste terminée et ses résultats écrits.
  }
}

/** Pont du preload, FACULTATIF : `notifyLookupDone` est branché à part (lot D) et absent des tests. */
type LookupNotifyApi = { notifyLookupDone?: (notice: LookupDoneNotice) => Promise<boolean> }

/** T-0018 : envoie le bilan au main (que des entiers ; le main fabrique le texte). */
function sendLookupNotice(notice: LookupDoneNotice): void {
  if (typeof window === 'undefined') return
  const api = window.cosint as (Window['cosint'] & LookupNotifyApi) | undefined
  if (!api || typeof api.notifyLookupDone !== 'function') return
  void Promise.resolve(api.notifyLookupDone(notice)).catch(() => undefined)
}

/**
 * T-0018 : quand la file de la session est vide (plus rien en attente, en cours, ni de fin
 * différée), envoie le bilan cumulé du lot, s'il compte au moins une recherche non annulée
 * par l'utilisateur, puis le remet à zéro (un lot tout annulé ne s'ajoute pas au suivant).
 * Appelé à la fin de `handleEvent` et après les autres retraits (refus au lancement,
 * annulation en file), jamais dans `remove()` : dans `handleEvent`, `remove` passe avant le
 * cumul de la recherche qui se termine.
 */
function maybeNotify(session: Session): void {
  try {
    if (session.disposed || session.queue.length > 0 || session.pending.length > 0) return
    const notice = session.notice
    const wanted = session.noticeWanted
    session.notice = emptyLookupNotice()
    session.noticeWanted = 0
    if (notice.runs === 0 || wanted === 0) return
    sendLookupNotice(notice)
  } catch {
    // Jamais bloquant : la notification n'est qu'un confort.
  }
}

/**
 * true si la fin d'une exécution doit faire relire le statut de l'environnement : erreur
 * « spawn-failed » ou « bad-output » d'un MODULE (un add-on a son propre environnement).
 */
export function shouldRefreshStatusAfter(event: ModuleEvent, isAddon: boolean): boolean {
  return !isAddon && event.type === 'error' && (event.code === 'spawn-failed' || event.code === 'bad-output')
}

function handleEvent(session: Session, run: InternalRun, event: ModuleEvent): void {
  if (event.type === 'stage') {
    // Étape d'un add-on (jamais une fin) : la pastille change de texte.
    if (run.addonEntry && event.stage === 'verify') {
      run.stage = 'verify'
      run.verifyCount = typeof event.count === 'number' && Number.isFinite(event.count) ? Math.max(0, Math.floor(event.count)) : 0
      publish(session)
    }
    return
  }
  if (event.type === 'progress') {
    // Pendant la contre-vérification, le main ne relaie rien ; une ligne tardive est ignorée.
    if (run.addonEntry && run.stage !== 'verify') {
      const line = progressSnippet(event.line)
      if (line !== '' && line !== run.progress) {
        run.progress = line
        publish(session)
      }
    }
    return
  }
  remove(session, run.key)
  // Python introuvable ou réponse illisible : le main a re-sondé l'environnement, le
  // statut affiché (« prêt ») n'est peut-être plus vrai — on le relit.
  if (shouldRefreshStatusAfter(event, run.addonEntry !== undefined && run.addonEntry !== null)) {
    void useModules.getState().refreshStatus()
  }
  if (!session.owner) {
    // Tableau en cours de remontage : appliqué dès la reprise (ou abandonné à la fermeture).
    session.pending.push({ run, event })
    return
  }
  const owner = session.owner
  let added = 0
  if (event.type === 'done') {
    if (!run.cancelled) added = applyReport(owner, run, event.report)
  } else if (!(run.cancelled && event.code === 'cancelled')) {
    // Add-on : la dernière ligne utile de l'outil (stderr) complète le message générique.
    const detail = run.addonEntry && typeof event.detail === 'string' ? progressSnippet(event.detail) : ''
    const message = detail !== '' ? `${runErrorMessage(event.code)} (${detail})` : runErrorMessage(event.code)
    pushToast(t('modules.error.prefix', { target: run.target, message }), 'error')
  }
  // T-0018 : journal et bilan, APRÈS les résultats et seulement ici : une fin différée
  // (`pending`, rejouée par `attach`) ne passe qu'une fois après la sortie ci-dessus.
  recordLookupEnd(session, owner, run, event, added)
  maybeNotify(session)
}

/**
 * Octets de l'image de COUVERTURE de l'entité visée (ExifTool), lus dans le document
 * (fichier en chunks ou data-URL inline), bornés à ADDON_LIMITS.maxImageBytes. Le main
 * revalide taille et format (octets magiques) et choisit lui-même le nom du fichier.
 */
function addonImageBytes(owner: Owner, run: InternalRun): Uint8Array | AddonLocalRunError | 'image-too-large' {
  const { handle, getNodes } = owner.options.current
  const ref = entityCoverImageRef(getNodes().find((node) => node.id === run.seedId))
  if (ref === null) return 'image-missing'
  let dataUrl: string
  if (isInlineImageRef(ref)) {
    dataUrl = ref
  } else {
    const file = readFileStatus(handle.doc, ref)
    if (file.status === 'loading') return 'image-loading'
    if (file.status !== 'complete') return 'image-missing'
    dataUrl = file.dataUrl
  }
  const decoded = dataUrlToBytes(dataUrl)
  if (!decoded.ok) return decoded.error === 'too-large' ? 'image-too-large' : 'image-missing'
  return decoded.bytes
}

/** Lance une recherche (modules Python groupés) ou UN add-on. */
function launch(session: Session, run: InternalRun): Promise<LaunchResult> {
  const entry = run.addonEntry
  if (entry === null) {
    const api = modulesApi()
    if (!api) return Promise.resolve({ error: 'spawn-failed' })
    return api.modulesLookup({ target: run.target, kind: run.kind, modules: run.slugs })
  }
  const api = addonsApi()
  if (!api || !session.owner) return Promise.resolve({ addonError: 'spawn-failed' })
  const lang = addonLang(getLocale())
  let pending: Promise<AddonRunResult>
  if (entry.input === 'imageBytes') {
    const bytes = addonImageBytes(session.owner, run)
    if (typeof bytes === 'string') return Promise.resolve({ addonError: bytes })
    pending = api.addonsRunImage({ id: entry.id, label: run.target, bytes, lang })
  } else {
    // Réglage lu au lancement : désactivé, le main ne fait aucun second passage.
    const verify = useSettings.getState().addonCounterCheck !== false
    pending = api.addonsRun({ id: entry.id, target: run.target, kind: run.kind, lang, verify })
  }
  return pending.then((result) => ('error' in result ? { addonError: result.error } : result))
}

/**
 * « Analyser un fichier… » : le main ouvre le dialogue, contrôle et lance ; on ne reçoit
 * que runId + nom du fichier. La graine n'est créée QU'APRÈS un choix confirmé (un
 * dialogue annulé ne laisse rien sur le tableau).
 */
async function startFileRun(
  session: Session,
  entry: AddonCatalogEntry,
  api: Pick<Window['cosint'], 'addonsRunFile' | 'modulesCancel'>,
  makeSeed: FileRunSeedFactory
): Promise<void> {
  let result: AddonRunFileResult
  try {
    result = await api.addonsRunFile({ id: entry.id, lang: addonLang(getLocale()) })
  } catch {
    result = { error: 'spawn-failed' }
  }
  if (session.disposed) {
    if ('runId' in result) void api.modulesCancel(result.runId)
    return
  }
  if ('error' in result) {
    // Dialogue fermé sans choix : rien à signaler.
    if (result.error === 'declined') return
    pushToast(t('modules.error.prefix', { target: entry.name, message: addonRunErrorMessage(result.error) }), 'error')
    if ((ADDON_ERRORS_OPENING_CARD as readonly string[]).includes(result.error)) {
      useMarket.getState().openMarket(marketAddonId(entry.id))
    }
    return
  }
  const seedId = session.owner && session.owner.options.current.canEdit ? makeSeed(result.fileName) : null
  if (seedId === null) {
    void api.modulesCancel(result.runId)
    return
  }
  const run: InternalRun = {
    key: `run-${nextRunKey++}`,
    runId: result.runId,
    seedId,
    target: result.fileName,
    kind: 'image',
    slugs: [entry.slug],
    names: [entry.name],
    state: 'running',
    addon: entry.id,
    progress: null,
    cancelled: false,
    addonEntry: entry,
    fromFile: true,
    // T-0018 : la recherche a déjà démarré dans le main (fichier choisi).
    startedAt: Date.now(),
    versions: versionsOf([entry])
  }
  session.queue.push(run)
  publish(session)
  const early = session.orphans.get(result.runId)
  if (early) {
    session.orphans.delete(result.runId)
    handleEvent(session, run, early)
  }
  pump(session)
}

/** Recherche de modules qui contient un module « à demande explicite » (jamais un add-on). */
function isExplicitOnlyRun(run: Pick<InternalRun, 'addonEntry' | 'slugs'>): boolean {
  return run.addonEntry === null && run.slugs.some((slug) => isExplicitOnlyModule(slug))
}

/** Démarre les recherches en attente tant que le plafond le permet. */
function pump(session: Session): void {
  if (!modulesApi() || session.disposed || !session.owner) return
  let inFlight = session.queue.filter((run) => run.state !== 'queued').length
  // Au plus UN add-on à la fois (chacun fait déjà des centaines de requêtes).
  let addonInFlight = session.queue.some((run) => run.state !== 'queued' && run.addonEntry !== null)
  // Au plus UNE recherche « à demande explicite » à la fois (plusieurs centaines de sites,
  // un seau de débit par processus) : les suivantes attendent, les autres modules passent.
  let explicitInFlight = session.queue.some((run) => run.state !== 'queued' && isExplicitOnlyRun(run))
  for (const run of session.queue) {
    if (inFlight >= MAX_IN_FLIGHT) break
    if (run.state !== 'queued') continue
    if (run.addonEntry !== null) {
      if (addonInFlight) continue
      addonInFlight = true
    } else if (isExplicitOnlyRun(run)) {
      if (explicitInFlight) continue
      explicitInFlight = true
    }
    run.state = 'starting'
    // T-0018 : début provisoire de la durée inscrite au journal (un nouvel essai après
    // « busy » repart d'ici) ; reposé quand le runId arrive (voir plus bas).
    run.startedAt = Date.now()
    inFlight++
    void launch(session, run)
      .then((result) => {
        if ('addonError' in result) {
          const code = result.addonError
          if (code === 'busy' && !run.cancelled && !session.disposed) {
            run.state = 'queued'
            publish(session)
            setTimeout(() => pump(session), BUSY_RETRY_MS)
            return
          }
          remove(session, run.key)
          // T-0018 : refusée au lancement (jamais partie, pas inscrite) ; si c'était la
          // dernière du lot, le bilan des précédentes part quand même.
          maybeNotify(session)
          if (!run.cancelled && !session.disposed) {
            // « declined » : l'utilisateur a refusé la confirmation native — simple info.
            pushToast(
              t('modules.error.prefix', { target: run.target, message: addonRunErrorMessage(code) }),
              code === 'declined' ? 'info' : 'error'
            )
            const entry = run.addonEntry
            if (entry && (ADDON_ERRORS_OPENING_CARD as readonly string[]).includes(code)) {
              useMarket.getState().openMarket(marketAddonId(entry.id))
            }
          }
          pump(session)
          return
        }
        if ('error' in result) {
          if (result.error === 'busy' && !run.cancelled && !session.disposed) {
            run.state = 'queued'
            publish(session)
            setTimeout(() => pump(session), BUSY_RETRY_MS)
            return
          }
          remove(session, run.key)
          maybeNotify(session)
          if (!run.cancelled && !session.disposed) {
            pushToast(t('modules.error.prefix', { target: run.target, message: runErrorMessage(result.error) }), 'error')
            if (result.error === 'not-ready') {
              useMarket.getState().openTab('env')
              void useModules.getState().refreshStatus()
            }
          }
          pump(session)
          return
        }
        run.runId = result.runId
        // T-0018 : la durée part du vrai démarrage (après la confirmation native d'un add-on
        // intrusif), comme startFileRun ; une fin déjà reçue en orphelin garde l'heure du
        // passage en « starting » (sinon elle serait rejouée avec une durée nulle).
        if (!session.orphans.has(result.runId)) run.startedAt = Date.now()
        run.state = 'running'
        publish(session)
        // Annulé pendant le démarrage (ou tableau fermé) : on stoppe aussitôt le processus.
        if (run.cancelled || session.disposed) void modulesApi()?.modulesCancel(result.runId)
        const early = session.orphans.get(result.runId)
        if (early) {
          session.orphans.delete(result.runId)
          handleEvent(session, run, early)
          pump(session)
        }
      })
      .catch(() => {
        remove(session, run.key)
        maybeNotify(session)
        if (!run.cancelled && !session.disposed) {
          pushToast(t('modules.error.prefix', { target: run.target, message: runErrorMessage('spawn-failed') }), 'error')
        }
        pump(session)
      })
  }
  publish(session)
}

function getSession(boardId: string): Session {
  const existing = sessions.get(boardId)
  if (existing) return existing
  const session: Session = {
    boardId,
    queue: [],
    orphans: new Map(),
    pending: [],
    owner: null,
    unsubscribe: null,
    disposeTimer: null,
    disposed: false,
    notice: emptyLookupNotice(),
    noticeWanted: 0,
    logFullAnnounced: false
  }
  const api = modulesApi()
  if (api) {
    // Abonnement unique par session : il survit aux remontages du tableau.
    session.unsubscribe = api.onModuleEvent((event) => {
      if (event.runId === 'setup' || session.disposed) return
      const run = session.queue.find((candidate) => candidate.runId === event.runId)
      if (!run) {
        // Seules les FINS (rapport, erreur) sont gardées pour une exécution pas encore connue.
        if (event.type === 'done' || event.type === 'error') {
          const orphans = session.orphans
          orphans.set(event.runId, event)
          if (orphans.size > MAX_ORPHAN_EVENTS) orphans.delete(orphans.keys().next().value as string)
        }
        return
      }
      handleEvent(session, run, event)
      pump(session)
    })
  }
  sessions.set(boardId, session)
  return session
}

/** Tableau fermé pour de bon : recherches annulées, abonnement retiré, session oubliée. */
function disposeSession(session: Session): void {
  if (session.disposed) return
  session.disposed = true
  session.disposeTimer = null
  const api = modulesApi()
  // Recherches encore voulues par l'utilisateur : leur annulation est annoncée (une
  // exécution d'add-on de plusieurs minutes ne disparaît pas sans un mot).
  // S'y ajoutent les rapports arrivés pendant le délai de reprise et jamais écrits
  // (aucun tableau ne les a repris) : pour l'utilisateur, ils sont perdus de même.
  const lost =
    session.queue.filter((run) => !run.cancelled).length +
    session.pending.filter(({ run, event }) => !run.cancelled && event.type === 'done').length
  if (lost > 0) pushToast(t('modules.run.boardClosed', { count: lost }), 'info')
  for (const run of session.queue) {
    run.cancelled = true
    if (run.runId) void api?.modulesCancel(run.runId)
  }
  session.queue = []
  session.pending = []
  session.orphans.clear()
  // T-0018 : bilan oublié, sans envoi (le tableau est fermé ; le message ci-dessus suffit).
  session.notice = emptyLookupNotice()
  session.noticeWanted = 0
  session.unsubscribe?.()
  session.unsubscribe = null
  if (sessions.get(session.boardId) === session) sessions.delete(session.boardId)
}

/** Annule une recherche : retirée si en attente, sinon stoppée dans le main. */
function cancelQueuedOrRunning(session: Session, run: InternalRun): void {
  // Contre-vérification en cours : on n'interrompt QUE cette étape. Le main livre alors le
  // rapport du premier passage (« non vérifié »), qui doit être écrit — la recherche
  // elle-même est terminée et ses requêtes déjà faites.
  if (run.stage === 'verify' && run.runId && !run.cancelled) {
    void modulesApi()?.modulesCancel(run.runId)
    return
  }
  run.cancelled = true
  if (run.state === 'queued') {
    remove(session, run.key)
    // T-0018 : jamais partie, pas inscrite ; la file a pu se vider : bilan des précédentes.
    maybeNotify(session)
    return
  }
  if (run.runId) void modulesApi()?.modulesCancel(run.runId)
  // L'événement « cancelled » du main retire l'entrée ; en démarrage, la réponse
  // de modulesLookup s'en charge.
}

/** Annule toutes les recherches de la session (copie : la file change pendant la boucle). */
function cancelAllRuns(session: Session): void {
  for (const run of [...session.queue]) cancelQueuedOrRunning(session, run)
}

function attach(session: Session, owner: Owner): void {
  if (session.disposeTimer !== null) {
    clearTimeout(session.disposeTimer)
    session.disposeTimer = null
  }
  session.owner = owner
  publish(session)
  // Une à une (T-0018) : tant qu'il reste une fin différée, le bilan de notification attend
  // la dernière (maybeNotify regarde `pending`). Arrêt si le propriétaire change en route.
  while (session.pending.length > 0 && session.owner === owner) {
    const next = session.pending.shift()
    if (!next) break
    handleEvent(session, next.run, next.event)
  }
  pump(session)
}

function detach(session: Session, owner: Owner): void {
  if (session.owner !== owner) return
  session.owner = null
  if (session.disposeTimer !== null) clearTimeout(session.disposeTimer)
  session.disposeTimer = setTimeout(() => disposeSession(session), SESSION_GRACE_MS)
}

// ─────────────────────────────────────────────────────────────────────
// Lancement depuis le tableau : plan, confirmations, mise en file.
// ─────────────────────────────────────────────────────────────────────

interface PlannedModuleRun {
  seed: ModuleRunSeed
  kind: ModuleKind
  modules: ModuleInfo[]
}

interface PlannedAddonRun {
  seed: ModuleRunSeed
  kind: ModuleKind
  target: string
  entry: AddonCatalogEntry
}

/** Ce qu'un appel mettrait en file — calculé SANS effet de bord (ni file, ni message). */
interface RunPlan {
  moduleRuns: PlannedModuleRun[]
  addonRun: PlannedAddonRun | null
  missingTarget: boolean
  notice: string | null
}

/**
 * Plan d'un lancement : lit la liste des modules et les réglages AU MOMENT de l'appel.
 * Sans liste de slugs (« tous les compatibles », sélection multiple) : ni add-on, ni
 * module à demande explicite ; une graine dont le seul module compatible est de ce
 * genre est ignorée (jamais une recherche envoyée avec zéro module).
 */
function planRunOnSeeds(seeds: readonly ModuleRunSeed[], slugs?: readonly string[]): RunPlan {
  const active = enabledModules(useModules.getState().modules, useSettings.getState().disabledModules)
  // v2.0 : slugs d'add-on séparés des modules Python. Sans slugs (« tous » /
  // sélection multiple), aucun add-on n'est jamais lancé.
  const requested = slugs ? splitRunSlugs(slugs) : null
  const moduleSlugs = requested ? requested.modules : null
  const plan: RunPlan = { moduleRuns: [], addonRun: null, missingTarget: false, notice: null }
  if (moduleSlugs === null || moduleSlugs.length > 0) {
    for (const seed of seeds) {
      // moduleRunKind : table de base + types ouverts aux modules du Market (ip, société…).
      const kind = moduleRunKind(seed.entityType)
      if (kind === null) continue
      if (seed.target === '') {
        plan.missingTarget = true
        continue
      }
      const compatible = modulesForEntity(active, seed.entityType)
      let modules: ModuleInfo[]
      if (moduleSlugs === null) {
        // « Tous » : les modules à demande explicite ne partent jamais d'ici.
        modules = []
        for (const slug of defaultRunSlugs(compatible)) {
          const found = compatible.find((m) => m.slug === slug)
          if (found) modules.push(found)
        }
      } else {
        modules = compatible.filter((m) => moduleSlugs.includes(m.slug))
      }
      if (modules.length === 0) continue
      plan.moduleRuns.push({ seed, kind, modules })
    }
  }
  if (requested && addonsApi()) {
    const pick = pickExplicitAddon(seeds.length, requested.addons)
    if ('entry' in pick) {
      const entry = pick.entry
      const seed = seeds[0]
      const kind = entityTypeToModuleKind(seed.entityType)
      let target: string | null = null
      if (kind === null || !entry.inputs.includes(kind)) {
        plan.notice = t('modules.run.noneCompatible')
      } else if (entry.input === 'imageBytes') {
        // Le libellé n'est qu'informatif : ce sont les octets de l'image qui sont analysés.
        target = seed.target !== '' ? seed.target : t('modules.kind.image')
      } else {
        const normalized = normalizeAddonSeedTarget(entry, kind, seed.target, seed.raw ?? seed.target)
        if (normalized.ok) target = normalized.value
        else if (normalized.error === 'empty') plan.missingTarget = true
        else {
          plan.notice = t('modules.error.prefix', {
            target: seed.target,
            message: t(`modules.addons.targetError.${normalized.error}`)
          })
        }
      }
      if (target !== null && kind !== null) plan.addonRun = { seed, kind, target, entry }
    } else if (pick.refused !== 'none') {
      plan.notice = t('modules.addons.run.single')
    }
  }
  return plan
}

function planIsEmpty(plan: RunPlan): boolean {
  return plan.moduleRuns.length === 0 && plan.addonRun === null
}

/** Messages d'un plan (cible manquante, refus d'add-on, rien de compatible). */
function toastPlanNotices(plan: RunPlan): void {
  if (plan.missingTarget) pushToast(t('modules.run.noTarget'), 'info')
  if (plan.notice !== null) pushToast(plan.notice, 'info')
  else if (planIsEmpty(plan) && !plan.missingTarget) pushToast(t('modules.run.noneCompatible'), 'info')
}

/** Met le plan en file et démarre ce qui peut l'être. */
function enqueuePlan(session: Session, plan: RunPlan): void {
  for (const { seed, kind, modules } of plan.moduleRuns) {
    session.queue.push({
      key: `run-${nextRunKey++}`,
      runId: null,
      seedId: seed.id,
      target: seed.target,
      kind,
      entityType: seed.entityType,
      slugs: modules.map((m) => m.slug),
      names: modules.map((m) => moduleDisplayNameOf(m)),
      state: 'queued',
      addon: null,
      progress: null,
      cancelled: false,
      addonEntry: null,
      fromFile: false,
      // T-0018 : seul moment où la version de chaque module est connue (une erreur n'a pas de rapport).
      versions: versionsOf(modules)
    })
  }
  if (plan.addonRun) {
    const { seed, kind, target, entry } = plan.addonRun
    session.queue.push({
      key: `run-${nextRunKey++}`,
      runId: null,
      seedId: seed.id,
      target,
      kind,
      entityType: seed.entityType,
      slugs: [entry.slug],
      names: [entry.name],
      state: 'queued',
      addon: entry.id,
      progress: null,
      cancelled: false,
      addonEntry: entry,
      fromFile: false,
      versions: versionsOf([entry])
    })
    // Un autre add-on occupe déjà le tableau : celui-ci attend son tour.
    if (session.queue.some((run) => run.addonEntry !== null && run.state !== 'queued')) {
      pushToast(t('modules.addons.run.waiting', { name: entry.name }), 'info')
    }
  }
  toastPlanNotices(plan)
  if (!planIsEmpty(plan)) pump(session)
}

/** Sites ou services déclarés par un module (total du manifeste s'il dépasse la liste). */
function moduleSiteCount(module: ModuleInfo): number {
  const total = module.domainsTotal
  const listed = Array.isArray(module.domains) ? module.domains.length : 0
  return typeof total === 'number' && Number.isInteger(total) && total > listed ? total : listed
}

/** Une confirmation « plus de EXPLICIT_CONFIRM_ABOVE fiches » à poser avant le lancement. */
type ExplicitConfirm =
  | { type: 'module'; module: ModuleInfo; count: number }
  /** Recherche de pseudo complète : `sites` = somme des moduleSiteCount de SES modules. */
  | { type: 'fullPseudo'; count: number; sites: number }

/** Clé de la recherche complète dans la table des confirmations (jamais un slug). */
const FULL_PSEUDO_CONFIRM_KEY = ':fullPseudo'

/**
 * Recherche d'une graine = « Recherche de pseudo complète » : username_sites ET d'autres
 * modules dans la même recherche (fullPseudoSearch, menu du clic droit).
 */
function isFullPseudoRun(run: PlannedModuleRun): boolean {
  return run.modules.length > 1 && run.modules.some((module) => module.slug === 'username_sites')
}

/**
 * Confirmations à poser quand le plan lance plus de EXPLICIT_CONFIRM_ABOVE balayages (fiches
 * visées par au moins un module à demande explicite), dans l'ordre où elles apparaissent.
 * Le seuil porte sur le TOTAL du lancement, pas sur chaque module : 3 pseudos + 3 personnes
 * nommant les deux modules font 6 balayages, et demandent donc confirmation.
 * La recherche de pseudo complète a SA confirmation, une seule pour toutes ses fiches (pas
 * une par module explicite) : elle annonce la somme des sites de TOUS ses modules, comme
 * l'infobulle du menu (modulesMenuPlan.fullPseudoMenuEntry), et non ceux de username_sites
 * seul. Plusieurs fiches de modules installés différents (pseudo, alias) : le plus grand total.
 */
function explicitOnlyOverLimit(plan: RunPlan): ExplicitConfirm[] {
  const confirms = new Map<string, ExplicitConfirm>()
  let sweeps = 0
  for (const run of plan.moduleRuns) {
    const explicit = run.modules.filter((module) => isExplicitOnlyModule(module.slug))
    if (explicit.length === 0) continue
    sweeps++
    if (isFullPseudoRun(run)) {
      const sites = run.modules.reduce((sum, module) => sum + moduleSiteCount(module), 0)
      const entry = confirms.get(FULL_PSEUDO_CONFIRM_KEY)
      if (entry && entry.type === 'fullPseudo') {
        entry.count++
        entry.sites = Math.max(entry.sites, sites)
      } else confirms.set(FULL_PSEUDO_CONFIRM_KEY, { type: 'fullPseudo', count: 1, sites })
      continue
    }
    for (const module of explicit) {
      const entry = confirms.get(module.slug)
      if (entry) entry.count++
      else confirms.set(module.slug, { type: 'module', module, count: 1 })
    }
  }
  return sweeps > EXPLICIT_CONFIRM_ABOVE ? [...confirms.values()] : []
}

/** Texte d'une confirmation « plus de EXPLICIT_CONFIRM_ABOVE fiches ». */
function explicitConfirmMessage(question: ExplicitConfirm): string {
  if (question.type === 'fullPseudo') {
    return t('packs.menu.fullPseudoConfirm', { count: question.count, sites: question.sites })
  }
  return t('modules.run.explicitOnlyConfirm', {
    name: moduleDisplayNameOf(question.module),
    count: question.count,
    sites: moduleSiteCount(question.module)
  })
}

/**
 * Confirmation native (même moyen que la suppression de plusieurs éléments). Sans
 * fenêtre capable de la poser, la réponse est NON : dans le doute, rien n'est lancé.
 */
function confirmNative(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return false
  return window.confirm(message) === true
}

/** Dialogues OPSEC dont le refus a déjà été annoncé (plusieurs lancements, UNE réponse). */
const cancelledAnnounced = new WeakSet<Promise<boolean>>()

/** « Recherche annulée » : une seule fois par dialogue refusé, même partagé. */
function toastCancelledOnce(asked: Promise<boolean>): void {
  if (cancelledAnnounced.has(asked)) return
  cancelledAnnounced.add(asked)
  pushToast(t('modules.run.cancelled'), 'info')
}

/** Modules distincts du plan (pour décider du rappel OPSEC et le décrire). */
function planModules(plan: RunPlan): ModuleInfo[] {
  const seen = new Set<string>()
  const modules: ModuleInfo[] = []
  for (const run of plan.moduleRuns) {
    for (const module of run.modules) {
      if (seen.has(module.slug)) continue
      seen.add(module.slug)
      modules.push(module)
    }
  }
  return modules
}

/**
 * Lancement demandé depuis le tableau. Ordre des confirmations :
 *  1. module à demande explicite sur plus de EXPLICIT_CONFIRM_ABOVE fiches (recherche de
 *     pseudo complète : UNE question pour elle, avec la somme de ses sites) ; refusée,
 *     rien d'autre n'est montré ;
 *  2. rappel OPSEC si la recherche quitte le poste et qu'il est dû (réglages partagés) ;
 *     RIEN n'est mis en file tant qu'il n'est pas accepté. Deux lancements pendant que
 *     le dialogue est ouvert partagent la même réponse.
 * Après l'attente, le plan est recalculé : la liste des modules, les modules désactivés
 * ou le droit d'écrire ont pu changer pendant que le dialogue était ouvert.
 * `now` : horloge injectable (tests).
 */
function requestRunOnSeeds(
  session: Session,
  canEdit: () => boolean,
  seeds: readonly ModuleRunSeed[],
  slugs?: readonly string[],
  now: number = Date.now()
): void {
  if (!canEdit() || !modulesApi()) return
  const plan = planRunOnSeeds(seeds, slugs)
  if (planIsEmpty(plan)) {
    toastPlanNotices(plan)
    return
  }
  for (const question of explicitOnlyOverLimit(plan)) {
    if (!confirmNative(explicitConfirmMessage(question))) {
      pushToast(t('modules.run.cancelled'), 'info')
      return
    }
  }
  // Le rappel nomme les modules dans la langue de l'interface (opsecNotice lit `name`).
  const named = planModules(plan).map((module) => ({ ...module, name: moduleDisplayNameOf(module) }))
  const context = opsecNoticeDue(named, plan.addonRun ? plan.addonRun.entry : null, now)
  if (context === null) {
    enqueuePlan(session, plan)
    return
  }
  const asked = requestOpsecNotice(context)
  void asked.then((ok) => {
    if (!ok) {
      toastCancelledOnce(asked)
      return
    }
    // Tableau fermé ou passé en lecture seule pendant l'attente : plus rien à lancer.
    // Le droit d'écrire est aussi relu sur le propriétaire ACTUEL de la session : après un
    // remontage du tableau, `canEdit` de l'appelant lit les options figées de l'ancienne instance.
    const owner = session.owner
    if (session.disposed || !canEdit() || (owner !== null && !owner.options.current.canEdit) || !modulesApi()) return
    enqueuePlan(session, planRunOnSeeds(seeds, slugs))
  })
}

export function useModuleRuns(options: UseModuleRunsOptions): ModuleRunsApi {
  const [runs, setRuns] = useState<ModuleRunEntry[]>([])
  const optionsRef = useRef(options)
  optionsRef.current = options
  const boardId = options.handle.boardId

  useEffect(() => {
    const session = getSession(boardId)
    const owner: Owner = { options: optionsRef, setRuns }
    attach(session, owner)
    return () => detach(session, owner)
  }, [boardId])

  const runOnSeeds = useCallback(
    (seeds: ModuleRunSeed[], slugs?: string[]) => {
      requestRunOnSeeds(getSession(boardId), () => optionsRef.current.canEdit, seeds, slugs)
    },
    [boardId]
  )

  const runOnEntities = useCallback(
    (entityIds: string[], slugs?: string[]) => {
      const wanted = new Set(entityIds)
      const seeds: ModuleRunSeed[] = []
      for (const node of optionsRef.current.getNodes()) {
        // Une fiche de résultats n'est jamais une cible (son titre est « Sherlock — 42
        // comptes » ; un pair ancien peut en avoir changé le type).
        if (!wanted.has(node.id) || node.kind !== 'entity' || !node.entityType || node.results) continue
        seeds.push({
          id: node.id,
          entityType: node.entityType,
          target: entityLookupTarget(node, moduleRunKind(node.entityType)),
          raw: entityLookupTarget(node)
        })
      }
      runOnSeeds(seeds, slugs)
    },
    [runOnSeeds]
  )

  const cancelRun = useCallback(
    (key: string) => {
      const session = getSession(boardId)
      const run = session.queue.find((candidate) => candidate.key === key)
      if (!run) return
      cancelQueuedOrRunning(session, run)
    },
    [boardId]
  )

  const cancelAll = useCallback(() => cancelAllRuns(getSession(boardId)), [boardId])

  const runFileAddon = useCallback(
    (addonId: string, makeSeed: FileRunSeedFactory) => {
      const entry = addonById(addonId)
      const api = addonsApi()
      if (!entry || !entry.fileRun || !api || typeof api.addonsRunFile !== 'function') return
      if (!optionsRef.current.canEdit) return
      const session = getSession(boardId)
      // Un add-on à la fois par tableau : pas de dialogue si un autre est en cours.
      const busy = (): boolean => {
        if (!session.queue.some((run) => run.addonEntry !== null)) return false
        pushToast(t('modules.addons.run.waiting', { name: entry.name }), 'info')
        return true
      }
      if (busy()) return
      // Rappel OPSEC si l'add-on « fichier » contacte un service (ExifTool : analyse
      // locale, jamais de rappel) — avant le dialogue natif de choix du fichier.
      const context = opsecNoticeDue([], entry)
      if (context === null) {
        void startFileRun(session, entry, api, makeSeed)
        return
      }
      const asked = requestOpsecNotice(context)
      void asked.then((ok) => {
        if (!ok) {
          toastCancelledOnce(asked)
          return
        }
        if (session.disposed || !optionsRef.current.canEdit || busy()) return
        void startFileRun(session, entry, api, makeSeed)
      })
    },
    [boardId]
  )

  return { runs, runOnEntities, cancelRun, cancelAll, runFileAddon }
}

/**
 * Accès aux rouages de la session pour les TESTS unitaires (sans React ni preload) :
 * ne pas utiliser dans l'application.
 */
export const moduleRunsInternals = {
  getSession,
  attach,
  detach,
  applyReport,
  cancelAllRuns,
  handleEvent,
  cancelQueuedOrRunning,
  launch,
  pump,
  planRunOnSeeds,
  requestRunOnSeeds
}
export type { InternalRun as ModuleRunInternal, Owner as ModuleRunsOwner }
