/**
 * Export / import de fichiers `.trace` (§7) : JSON complet du tableau,
 * images base64 incluses.
 *
 * v1.1 : le format passe en version 2 (entités, sources, connexions enrichies,
 * couleurs libres, mode d'accès). Les fichiers v1 (version 1) restent importables :
 * `parseTrace` les migre au vol (couleurs nommées → hex, champs manquants →
 * valeurs par défaut, nœuds anciens conservés comme nœuds libres).
 *
 * v2.0 (résultats regroupés) : une entité peut porter un champ OPTIONNEL `results` (la
 * liste d'une fiche de résultats). La version du format ne change PAS : un fichier écrit
 * ici reste lisible par v1.9.2, qui ignore ce champ.
 *
 * v2.0 (photos de profil) : les lignes d'une liste désignent leurs photos par hash ; le
 * `.trace` embarque ces fichiers dans un tableau de premier niveau OPTIONNEL `resultFiles`
 * (ignoré par v1.9.2). Seuls les fichiers COMPLETS sont exportés ; la ligne dont la photo
 * est incomplète perd ce hash dans la copie exportée (jamais de référence pendante). À
 * l'import, chaque fichier est revérifié (hash recalculé, sync/files registerVerifiedFiles).
 *
 * v2.0 (T-0018, journal des recherches) : « journal de travail, indicatif, non probant ».
 * Le `.trace` peut porter un tableau de premier niveau OPTIONNEL `lookupLog` (ignoré par
 * v1.9.2, qui ne lit que les clés qu'elle connaît : la version du format reste 7). Il est
 * ABSENT par défaut (D14) : le journal n'est même pas lu tant que l'utilisateur n'a pas coché
 * la case de l'export (`includeLookupLog`), et absent aussi quand le journal est vide. Les
 * entrées voyagent sans l'époque du tableau d'origine. À l'import, elles sont reprises dans
 * la même transaction, marquées « importées », à l'époque du tableau d'arrivée.
 */
import * as Y from 'yjs'
import type {
  AccessLogEntry,
  BoardComment,
  BoardEdgeData,
  BoardMeta,
  BoardNodeData,
  CustomEntityType,
  ModuleResultList
} from '@/types'
import { DEFAULT_PARTICIPANT_LIMIT } from '@/types'
import { colorHex, DEFAULT_EDGE_COLOR, DEFAULT_NODE_COLOR } from '@/lib/colors'
import { normalizeEntityType } from '@/lib/taxonomy'
import { sanitizeEventMarks } from '@/lib/timeline'
import { asStatus, hasStatusBadge } from '@/lib/status'
import { readFileStatus } from '@/sync/files'
import { inlineEntityImages, readEntityImages } from '@/lib/entityImages'
import { cloneResultList, resultListFileRefs, sanitizeResultList } from '@/lib/resultListModel'
import {
  importLookupLogEntries,
  readLookupLogForTrace,
  sanitizeTraceLookupLog,
  type TraceLookupLogEntry
} from '@/lib/lookupLog'
import { sniffImageMime } from '@shared/imageData'
import {
  asEdgeAnchor,
  edgeToYMap,
  getCommentsMap,
  getCustomTypesMap,
  getEdgesMap,
  getNodesMap,
  isNodeKind,
  nodeToYMap,
  readAllComments,
  readAllEdges,
  readAllNodes,
  readCustomTypes,
  readMeta,
  sanitizeCustomType,
  sanitizeEntityStyle,
  sanitizeField,
  sanitizeWaypoints,
  writeMeta
} from '@/sync/model'

export const TRACE_FORMAT = 'cosint-trace'
/**
 * Version courante du format. Les versions 1 (v1), 2 (v1.1) et 3 (v1.2–v1.5)
 * restent lues. La version 4 (v1.6) ajoute le routage manuel des liens (points de
 * passage + ancrages) et le bloc de code (langage). La version 5 (v1.7) ajoute la
 * date d'événement (`eventDate`) d'un nœud pour la Chronologie. La version 6 (v1.8)
 * ajoute la datation d'événement étendue (fenêtre au plus tôt/tard, drapeau heure)
 * et les types d'entité personnalisés du tableau (`customTypes`). La version 7 (v1.8.2)
 * ajoute la DURÉE précise d'événement (`eventFrom`/`eventTo`, de/à) — tous ces champs
 * sont OPTIONNELS, donc un fichier plus ancien s'ouvre sans erreur (champs absents
 * → valeurs par défaut / undefined), et un fichier v7 s'ouvre dans une version
 * antérieure en ignorant simplement les champs inconnus.
 */
export const TRACE_VERSION = 7
const SUPPORTED_VERSIONS = [1, 2, 3, 4, 5, 6, 7]

export interface TraceFile {
  format: typeof TRACE_FORMAT
  version: number
  exportedAt: number
  meta: BoardMeta
  nodes: BoardNodeData[]
  edges: BoardEdgeData[]
  comments: BoardComment[]
  /** Types d'entité personnalisés du tableau (§2 v1.8). Absent = aucun. */
  customTypes?: CustomEntityType[]
  /**
   * v2.0 — photos de profil des fiches de résultats (lignes `avatarHash` / `bannerHash`),
   * en data-URL, une par hash. Absent = aucune. Revérifiées à l'import.
   */
  resultFiles?: TraceResultFile[]
  /**
   * v2.0 (T-0018) — journal des recherches, « journal de travail, indicatif, non probant ».
   * Absent par défaut : seulement si l'utilisateur coche la case de l'export, et si le
   * journal n'est pas vide. Sans époque. Ignoré par v1.9.2. Les valeurs cherchées sont
   * souvent des données personnelles.
   */
  lookupLog?: TraceLookupLogEntry[]
}

/** Options de l'export `.trace`. */
export interface ExportBoardOptions {
  /** Inclure le journal des recherches (case de l'export, décochée par défaut). */
  includeLookupLog?: boolean
}

/** Fichier (photo de profil) embarqué dans un `.trace`. */
export interface TraceResultFile {
  hash: string
  dataUrl: string
}

/** Fichiers `resultFiles` relus au plus. */
export const TRACE_RESULT_FILES_MAX = 2000
/** Taille maximale (caractères) d'une data-URL de `resultFiles` (1 Mio). */
export const TRACE_RESULT_FILE_MAX_CHARS = 1024 * 1024
/** Hash d'un fichier du tableau (même règle que sync/files isFileHash). */
const FILE_HASH_RE = /^[A-Za-z0-9_-]{16,64}$/
/**
 * Photo de profil acceptée : PNG ou JPEG (formats du téléchargement), ou WebP (le renderer
 * réencode la photo en PNG, ou en WebP quand c'est plus petit — décision 8).
 */
const RESULT_FILE_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/

/**
 * Photo de profil embarquable / relisible : data-URL PNG, JPEG ou WebP en base64 dont la
 * SIGNATURE binaire (premiers octets) est bien celle du type déclaré — un « PNG » qui n'en
 * est pas un (SVG, HTML, autre fichier) n'entre jamais dans le tableau.
 */
function isResultFileDataUrl(dataUrl: string): boolean {
  const match = RESULT_FILE_DATA_URL_RE.exec(dataUrl)
  if (!match) return false
  try {
    const head = atob(match[2].slice(0, 16))
    const bytes = Uint8Array.from(head, (ch) => ch.charCodeAt(0))
    return sniffImageMime(bytes) === match[1]
  } catch {
    return false
  }
}

/**
 * Liste exportée : chaque ligne ne garde un hash de photo que si `keep(hash)` (fichier
 * complet, embarqué) ; sinon le hash est retiré de la copie. La liste du document n'est
 * jamais modifiée.
 */
function exportableResultList(list: ModuleResultList, keep: (hash: string) => boolean): ModuleResultList {
  if (resultListFileRefs(list).every(keep)) return list
  const copy = cloneResultList(list)
  for (const item of copy.items) {
    if (item.avatarHash !== undefined && !keep(item.avatarHash)) delete item.avatarHash
    if (item.bannerHash !== undefined && !keep(item.bannerHash)) delete item.bannerHash
  }
  return copy
}

/**
 * Assainit `resultFiles` d'un `.trace` : ≤ 2000 entrées, hash valide, data-URL image
 * PNG/JPEG/WebP ≤ 1 Mio dont la signature binaire confirme le type, sans doublon.
 */
export function sanitizeTraceResultFiles(raw: unknown): TraceResultFile[] {
  if (!Array.isArray(raw)) return []
  const out: TraceResultFile[] = []
  const seen = new Set<string>()
  for (const entry of raw.slice(0, TRACE_RESULT_FILES_MAX)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const hash = Object.hasOwn(record, 'hash') ? record.hash : undefined
    const dataUrl = Object.hasOwn(record, 'dataUrl') ? record.dataUrl : undefined
    if (typeof hash !== 'string' || !FILE_HASH_RE.test(hash) || seen.has(hash)) continue
    if (typeof dataUrl !== 'string' || dataUrl.length > TRACE_RESULT_FILE_MAX_CHARS) continue
    if (!isResultFileDataUrl(dataUrl)) continue
    seen.add(hash)
    out.push({ hash, dataUrl })
  }
  return out
}

/**
 * Capture l'état complet d'un document Yjs en structure exportable. Les nœuds
 * image référencent un hash de fichier (§1 v1.4) ; pour que le `.trace` reste
 * PORTABLE et auto-suffisant, on réintègre la data-URL inline (réassemblée depuis
 * `files`). Un fichier incomplet donne un nœud image vide plutôt qu'une référence
 * pendante. À l'import, ces data-URLs sont re-converties en chunks (migration).
 */
/**
 * §2 v1.9 (galerie) — nombre d'images d'entité que `exportBoardData` ne pourra pas
 * inliner (encore en réception depuis un pair, manquantes ou en erreur) : l'export
 * les retire du `.trace`, l'appelant prévient l'utilisateur.
 */
export function countUnexportableEntityImages(doc: Y.Doc): number {
  let missing = 0
  for (const node of readAllNodes(doc)) {
    if (!node.images || node.images.length === 0) continue
    const kept = inlineEntityImages(node.images, (hash) => {
      const file = readFileStatus(doc, hash)
      return file.status === 'complete' ? file.dataUrl : null
    })
    missing += node.images.length - kept.length
  }
  return missing
}

export function exportBoardData(
  doc: Y.Doc,
  exportedAt: number = Date.now(),
  options: ExportBoardOptions = {}
): TraceFile {
  // v2.0 (T-0018) — journal des recherches : lu SEULEMENT si la case est cochée (sinon il
  // n'entre même pas en mémoire dans l'objet exporté). Ce qu'affiche le panneau
  // (`readLookupLog`), sans époque ni marque de conflit ; jamais le contenu brut du document.
  const lookupLog = options.includeLookupLog === true ? readLookupLogForTrace(doc) : []
  // v2.0 — photos de profil des listes : un fichier embarqué par hash, s'il est complet et
  // relisible à l'import (mêmes règles que sanitizeTraceResultFiles) ; sinon le hash est
  // retiré de la ligne exportée.
  const resultFiles: TraceResultFile[] = []
  const resultFileKept = new Map<string, boolean>()
  const keepResultFile = (hash: string): boolean => {
    const known = resultFileKept.get(hash)
    if (known !== undefined) return known
    const file = readFileStatus(doc, hash)
    const ok =
      file.status === 'complete' &&
      resultFiles.length < TRACE_RESULT_FILES_MAX &&
      file.dataUrl.length <= TRACE_RESULT_FILE_MAX_CHARS &&
      isResultFileDataUrl(file.dataUrl)
    resultFileKept.set(hash, ok)
    if (ok && file.status === 'complete') resultFiles.push({ hash, dataUrl: file.dataUrl })
    return ok
  }
  const nodes = readAllNodes(doc).map((node) => {
    let out = node
    // §1 v1.4 / §5 v1.9 : les nœuds image ET fichier référencent un hash → on
    // réintègre la data-URL inline pour que le .trace reste PORTABLE et
    // auto-suffisant. Un contenu déjà inline (import non migré) est conservé.
    if (
      (node.kind === 'image' || node.kind === 'file') &&
      node.content !== '' &&
      !node.content.startsWith('data:')
    ) {
      const file = readFileStatus(doc, node.content)
      out = { ...out, content: file.status === 'complete' ? file.dataUrl : '' }
    }
    // §2 v1.9 (galerie) : images attachées à une entité — même principe (chaque hash →
    // data-URL inline ; une image incomplète est retirée, jamais de référence pendante).
    if (out.images && out.images.length > 0) {
      const images = inlineEntityImages(out.images, (hash) => {
        const file = readFileStatus(doc, hash)
        return file.status === 'complete' ? file.dataUrl : null
      })
      out = { ...out, images: images.length > 0 ? images : undefined }
    }
    if (out.results) {
      const results = exportableResultList(out.results, keepResultFile)
      if (results !== out.results) out = { ...out, results }
    }
    return out
  })
  const customTypes = readCustomTypes(doc)
  return {
    format: TRACE_FORMAT,
    version: TRACE_VERSION,
    exportedAt,
    meta: readMeta(doc),
    nodes,
    edges: readAllEdges(doc),
    comments: readAllComments(doc),
    ...(customTypes.length > 0 ? { customTypes } : {}),
    ...(resultFiles.length > 0 ? { resultFiles } : {}),
    ...(lookupLog.length > 0 ? { lookupLog } : {})
  }
}

/** Sérialise en JSON (contenu du fichier .trace). */
export function serializeTrace(trace: TraceFile): string {
  return JSON.stringify(trace, null, 2)
}

class TraceError extends Error {}

function fail(message: string): never {
  throw new TraceError(message)
}

function asString(value: unknown, fallback: string | null = null): string {
  if (typeof value === 'string') return value
  if (fallback !== null) return fallback
  fail('champ texte manquant')
}

function asNumber(value: unknown, fallback: number | null = null): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (fallback !== null) return fallback
  fail('champ numérique manquant')
}

/** Assainit un nœud brut (réutilisé par le presse-papiers §2 v1.7). Exporté pour
 *  éviter de dupliquer la logique défensive (migrations, couleurs, statut, style). */
export function sanitizeNode(raw: unknown): BoardNodeData | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return null
  if (!isNodeKind(record.kind)) return null
  const fields = Array.isArray(record.fields)
    ? record.fields.map(sanitizeField).filter((field): field is NonNullable<typeof field> => field !== null)
    : []
  const node: BoardNodeData = {
    id: record.id,
    kind: record.kind,
    x: asNumber(record.x, 0),
    y: asNumber(record.y, 0),
    width: asNumber(record.width, 240),
    height: asNumber(record.height, 140),
    content: asString(record.content, ''),
    title: asString(record.title, ''),
    color: colorHex(asString(record.color, DEFAULT_NODE_COLOR)),
    tags: Array.isArray(record.tags)
      ? record.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    fields,
    createdBy: asString(record.createdBy, '?'),
    createdAt: asNumber(record.createdAt, 0),
    updatedBy: asString(record.updatedBy, '?'),
    updatedAt: asNumber(record.updatedAt, 0)
  }
  // Migration v1.1 → id de taxonomie v1.2 (person, domain→domain_name, …).
  if (record.kind === 'entity') node.entityType = normalizeEntityType(record.entityType)
  if (record.kind === 'source') {
    node.sourceType = asString(record.sourceType, 'other')
    node.reliability = asString(record.reliability, '')
    node.credibility = asString(record.credibility, '')
  }
  // Bloc de code (§5 v1.6) : langage (défaut « texte brut »).
  if (record.kind === 'code') node.language = asString(record.language, 'plaintext')
  // Personnalisation visuelle (§4 v1.4).
  if (record.kind === 'entity' || record.kind === 'source') {
    const style = sanitizeEntityStyle(record.style)
    if (style) node.style = style
  }
  // §6/§2 v1.9 — icône propre + galerie d'images (entités). Une image peut être un
  // hash OU une data-URL inline (dans un .trace portable) → migrée à l'import.
  if (record.kind === 'entity') {
    if (typeof record.icon === 'string' && /^[A-Za-z0-9]{1,40}$/.test(record.icon)) {
      node.icon = record.icon
    }
    // §2 v1.9 (galerie) : liste `images` assainie (hash OU data-URL image inline,
    // doublons retirés, bornée) ; un .trace du build de travail (image unique
    // `imageHash`) est relu comme première image de la galerie.
    const images = readEntityImages(record)
    if (images.length > 0) node.images = images
    // v2.0 — fiche de résultats (champ optionnel `results`) : liste assainie ; illisible
    // → le nœud reste une entité ordinaire.
    const results = sanitizeResultList(record.results)
    if (results) node.results = results
  }
  // Badge de statut (§3 v1.5).
  const status = asStatus(record.status)
  if (hasStatusBadge(status)) node.status = status
  // Datation d'événement (§4 v1.7 + §1 v1.8) — champs optionnels, bornés à la plage
  // Date valide (±8,64e15 ms) pour éviter une Date invalide plus tard (frise/panneau).
  const eventMs = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15
      ? value
      : undefined
  const eventDate = eventMs(record.eventDate)
  if (eventDate !== undefined) node.eventDate = eventDate
  const eventEarliest = eventMs(record.eventEarliest)
  if (eventEarliest !== undefined) node.eventEarliest = eventEarliest
  const eventLatest = eventMs(record.eventLatest)
  if (eventLatest !== undefined) node.eventLatest = eventLatest
  // Durée précise de/à (§1 v1.8.2), bornée comme les autres dates d'événement.
  const eventFrom = eventMs(record.eventFrom)
  if (eventFrom !== undefined) node.eventFrom = eventFrom
  const eventTo = eventMs(record.eventTo)
  if (eventTo !== undefined) node.eventTo = eventTo
  // Repères sur une plage (§1 v1.8.3 ; objets §1 v1.8.4) — normalisés/rétro-compatibles.
  const eventMarks = sanitizeEventMarks(record.eventMarks)
  if (eventMarks.length > 0) node.eventMarks = eventMarks
  if (record.eventHasTime === true) node.eventHasTime = true
  return node
}

/** Assainit un lien brut (réutilisé par le presse-papiers §2 v1.7). Rejette un lien
 *  dont une extrémité n'est pas dans `nodeIds`. */
export function sanitizeEdge(raw: unknown, nodeIds: Set<string>): BoardEdgeData | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return null
  if (typeof record.source !== 'string' || typeof record.target !== 'string') return null
  // Une connexion vers un nœud inexistant est ignorée silencieusement.
  if (!nodeIds.has(record.source) || !nodeIds.has(record.target)) return null
  const direction = record.direction
  const style = record.style
  const width = record.width
  const pathType = record.pathType
  const edge: BoardEdgeData = {
    id: record.id,
    source: record.source,
    target: record.target,
    label: asString(record.label, ''),
    relationType: asString(record.relationType, ''),
    style: style === 'dashed' || style === 'dotted' ? style : 'solid',
    direction:
      direction === 'single' || direction === 'double' || direction === 'none' ? direction : 'none',
    width: width === 'thin' || width === 'thick' ? width : 'normal',
    pathType: pathType === 'straight' || pathType === 'step' ? pathType : 'bezier',
    color: colorHex(asString(record.color, DEFAULT_EDGE_COLOR)),
    createdBy: asString(record.createdBy, '?'),
    createdAt: asNumber(record.createdAt, 0),
    updatedBy: asString(record.updatedBy, '?'),
    updatedAt: asNumber(record.updatedAt, 0)
  }
  // Routage manuel (§1 v1.6) — assaini défensivement, sinon silencieusement ignoré.
  const waypoints = sanitizeWaypoints(record.waypoints)
  if (waypoints) edge.waypoints = waypoints
  const sourceAnchor = asEdgeAnchor(record.sourceAnchor)
  if (sourceAnchor) edge.sourceAnchor = sourceAnchor
  const targetAnchor = asEdgeAnchor(record.targetAnchor)
  if (targetAnchor) edge.targetAnchor = targetAnchor
  // Badge de statut (§3 v1.5).
  const status = asStatus(record.status)
  if (hasStatusBadge(status)) edge.status = status
  return edge
}

function sanitizeComment(raw: unknown, nodeIds: Set<string>): BoardComment | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return null
  if (typeof record.nodeId !== 'string' || !nodeIds.has(record.nodeId)) return null
  if (typeof record.text !== 'string') return null
  return {
    id: record.id,
    nodeId: record.nodeId,
    author: asString(record.author, '?'),
    text: record.text,
    createdAt: asNumber(record.createdAt, 0)
  }
}

function sanitizeAccessLog(raw: unknown): AccessLogEntry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry): entry is AccessLogEntry => {
      if (typeof entry !== 'object' || entry === null) return false
      const record = entry as Record<string, unknown>
      return (
        (record.mode === 'open' || record.mode === 'approval' || record.mode === 'private') &&
        typeof record.by === 'string' &&
        typeof record.at === 'number'
      )
    })
    .map((entry) => ({ mode: entry.mode, by: entry.by, at: entry.at }))
}

/**
 * Analyse et valide le contenu d'un fichier .trace (v1 ou v1.1).
 * Lève une erreur avec message français si le fichier est invalide ;
 * les éléments individuellement corrompus sont ignorés (import au mieux).
 */
export function parseTrace(json: string): TraceFile {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    fail('le fichier ne contient pas de JSON valide')
  }
  if (typeof raw !== 'object' || raw === null) fail('structure inattendue')
  const record = raw as Record<string, unknown>
  if (record.format !== TRACE_FORMAT) fail('ce fichier n’est pas un fichier .trace COSINT')
  if (typeof record.version !== 'number' || !SUPPORTED_VERSIONS.includes(record.version)) {
    fail(`version de fichier non supportée (${String(record.version)})`)
  }
  if (!Array.isArray(record.nodes) || !Array.isArray(record.edges)) {
    fail('sections nodes/edges manquantes')
  }

  const nodes = (record.nodes as unknown[])
    .map(sanitizeNode)
    .filter((node): node is BoardNodeData => node !== null)
  const nodeIds = new Set(nodes.map((node) => node.id))
  const edges = (record.edges as unknown[])
    .map((edge) => sanitizeEdge(edge, nodeIds))
    .filter((edge): edge is BoardEdgeData => edge !== null)
  const comments = (Array.isArray(record.comments) ? (record.comments as unknown[]) : [])
    .map((comment) => sanitizeComment(comment, nodeIds))
    .filter((comment): comment is BoardComment => comment !== null)

  // Types d'entité personnalisés (§2 v1.8) — présents seulement à partir de la v6 ;
  // assainis (id `custom:` requis), les entrées malformées sont ignorées.
  const customTypes = (Array.isArray(record.customTypes) ? (record.customTypes as unknown[]) : [])
    .map((raw) => {
      const rec = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
      const id = typeof rec.id === 'string' ? rec.id : ''
      return sanitizeCustomType(id, rec)
    })
    .filter((type): type is CustomEntityType => type !== null)

  // v2.0 — photos de profil des listes (absentes avant v2.0) : assainies ici, revérifiées
  // (hash recalculé) à l'enregistrement dans le document.
  const resultFiles = sanitizeTraceResultFiles(record.resultFiles)

  // v2.0 (T-0018) — journal des recherches (absent par défaut) : relu par le même lecteur
  // que le document (bornes, codes, copies identiques écartées, époque ignorée).
  const lookupLog = sanitizeTraceLookupLog(record.lookupLog)

  const metaRaw = (
    typeof record.meta === 'object' && record.meta !== null ? record.meta : {}
  ) as Record<string, unknown>

  const accessMode =
    metaRaw.accessMode === 'approval' || metaRaw.accessMode === 'private'
      ? metaRaw.accessMode
      : 'open' // Les tableaux v1 (sans mode) deviennent « ouverts ».

  return {
    format: TRACE_FORMAT,
    version: TRACE_VERSION,
    exportedAt: asNumber(record.exportedAt, 0),
    meta: {
      title: asString(metaRaw.title, ''),
      createdAt: asNumber(metaRaw.createdAt, 0),
      createdBy: asString(metaRaw.createdBy, ''),
      accessMode,
      accessLog: sanitizeAccessLog(metaRaw.accessLog),
      // §6 v1.4 : l'adminId d'origine n'est pas repris (l'importateur devient
      // admin) ; la limite de participants est conservée si présente.
      adminId: asString(metaRaw.adminId, ''),
      participantLimit:
        typeof metaRaw.participantLimit === 'number'
          ? metaRaw.participantLimit
          : DEFAULT_PARTICIPANT_LIMIT,
      shareRevocation: ''
    },
    nodes,
    edges,
    comments,
    ...(customTypes.length > 0 ? { customTypes } : {}),
    ...(resultFiles.length > 0 ? { resultFiles } : {}),
    ...(lookupLog.length > 0 ? { lookupLog } : {})
  }
}

/**
 * Recrée le contenu d'un .trace dans un document Yjs (idéalement vierge).
 * Les photos `resultFiles` ne sont PAS écrites ici : l'appelant les enregistre ensuite
 * (sync/files registerVerifiedFiles, écriture en morceaux, hash revérifié).
 * v2.0 (T-0018) : le journal des recherches (`lookupLog`), s'il est présent, est repris dans
 * la MÊME transaction, chaque entrée marquée « importée », à l'époque du tableau d'arrivée
 * (lue après `writeMeta`), dans la limite du plafond du journal. Il reste hors du Ctrl+Z :
 * sa racine n'est pas suivie par le gestionnaire d'annulation (sync/BoardDoc.ts).
 * L'appelant fournit l'origine de transaction (pour l'undo et la traçabilité).
 */
export function importTraceIntoDoc(trace: TraceFile, doc: Y.Doc, origin?: unknown): void {
  doc.transact(() => {
    const nodes = getNodesMap(doc)
    const edges = getEdgesMap(doc)
    const comments = getCommentsMap(doc)
    for (const node of trace.nodes) nodes.set(node.id, nodeToYMap(node))
    for (const edge of trace.edges) edges.set(edge.id, edgeToYMap(edge))
    for (const comment of trace.comments) comments.set(comment.id, comment)
    // Types personnalisés (§2 v1.8) : recréés à l'identique (id `custom:` conservé →
    // les entités importées qui les référencent restent correctement typées).
    if (trace.customTypes && trace.customTypes.length > 0) {
      const customTypes = getCustomTypesMap(doc)
      for (const type of trace.customTypes) customTypes.set(type.id, { ...type })
    }
    writeMeta(doc, trace.meta)
    if (trace.lookupLog && trace.lookupLog.length > 0) importLookupLogEntries(doc, trace.lookupLog)
  }, origin)
}
