// v2.0 — Add-ons : outils OSINT externes (logiciels libres) installés À LA DEMANDE.
//
// Types partagés main / renderer / tests. Fichier PUR (aucun import electron, node
// ou DOM). Les entrées du catalogue vivent dans src/shared/addons/entries/<id>.ts,
// les analyseurs de sortie dans src/shared/addons/parsers/<id>.ts ; le catalogue
// assemblé et les fonctions de validation sont dans src/shared/addonCatalog.ts.
//
// Rappels de sécurité (voir DECISIONS.md, v2.0.0 §6) :
//  - aucun chemin ni aucune commande ne vient du renderer : le main résout
//    l'entrée du catalogue par son id/slug et calcule lui-même chaque chemin ;
//  - argv STATIQUE : les marqueurs {target} {outDir} {inputFile} remplacent un
//    élément ENTIER d'argv, jamais une partie de chaîne ;
//  - l'installation est vérifiée par empreintes sha256 épinglées ici même
//    (fichier de verrouillage pip, archive binaire).
import type { ModuleKind, OutcomeStatus } from '../cosintModules'

/**
 * Identifiants des add-ons du catalogue (un fichier d'entrée + un analyseur chacun).
 * v2.0 — PhoneInfoga retiré (décision D10) : amont non maintenu depuis 2024, jamais
 * essayé en réel. Le pack Téléphone n'a donc aucun add-on.
 */
export const ADDON_IDS = [
  'maigret',
  'sherlock',
  'holehe',
  'subfinder',
  'dnstwist',
  'theharvester',
  'exiftool',
  'instaloader'
] as const
export type AddonId = (typeof ADDON_IDS)[number]

/**
 * Niveau de risque affiché avant consentement.
 *  - passive : n'interroge que des sources publiques passives (DNS, CT logs, fichier local) ;
 *  - active : contacte directement de nombreux sites tiers avec la cible ;
 *  - intrusive : déclenche des formulaires (inscription, récupération de mot de passe…)
 *    susceptibles d'être vus par la cible ou ses fournisseurs — avertissement renforcé,
 *    consentement explicite et confirmation à chaque exécution.
 */
export type AddonRisk = 'passive' | 'active' | 'intrusive'
export const ADDON_RISKS: readonly AddonRisk[] = ['passive', 'active', 'intrusive']

/** Texte trilingue (mêmes langues que l'interface). */
export interface AddonText {
  fr: string
  en: string
  pl: string
}
export type AddonLang = keyof AddonText
export const ADDON_LANGS: readonly AddonLang[] = ['fr', 'en', 'pl']

/** Plateformes pour lesquelles un binaire peut être déclaré. */
export type AddonPlatform = 'win32-x64' | 'linux-x64'
export const ADDON_PLATFORMS: readonly AddonPlatform[] = ['win32-x64', 'linux-x64']

/** Version Python [majeure, mineure]. */
export type PyVersion = readonly [number, number]

/**
 * Point d'entrée Python :
 *  - { module } → `python -I -X utf8 -m <module> …`
 *  - { callable } → `python -I -X utf8 -c "import sys;from <module> import <func>;sys.exit(<func>())" …`
 *    pour les outils sans `__main__` (le code est FIXE, généré à partir
 *    d'identifiants validés, jamais d'une chaîne libre) ;
 *  - { code } → `python -I -X utf8 -c <code> …` : lanceur Python FIXE compilé dans le
 *    catalogue statique (ex. HOLEHE_RUNNER, qui neutralise l'auto-mise à jour amont).
 *    Jamais construit à partir d'une valeur de l'utilisateur : la cible n'arrive que
 *    par sys.argv. Borné (ADDON_LIMITS.maxRunnerCodeLength, sans NUL ni CR).
 */
export type AddonPythonEntry =
  | { module: string }
  | { callable: { module: string; func: string } }
  | { code: string }

/**
 * Exception « sdist » d'un verrou pip : paquets SANS aucune roue publiée, construits
 * depuis leur archive source (épinglée par empreinte dans le verrou).
 *  - packages : `--no-binary=<p1,p2>` ; TOUS les autres paquets restent `--only-binary` ;
 *  - buildRequires : paquets DU MÊME verrou (empreintes exigées, roues seulement)
 *    installés AVANT, puis la construction se fait avec `--no-build-isolation` : pip ne
 *    télécharge jamais de backend de construction non épinglé.
 */
export interface AddonSdistException {
  packages: readonly string[]
  buildRequires: readonly string[]
}

/**
 * Archive SOURCE épinglée de l'outil lui-même, pour un outil absent de PyPI (ex.
 * theHarvester : seule l'archive de l'étiquette GitHub est publiée).
 *  - téléchargée par le main (même code que les binaires : https, User-Agent, page HTML
 *    refusée, taille et délais plafonnés), sha256 vérifié AVANT tout usage ;
 *  - installée APRÈS le verrou : `pip install --require-hashes --no-deps --no-index
 *    --no-build-isolation -r <exigence générée>` (`<distribution> @ file:///… --hash=…`,
 *    l'empreinte est donc revérifiée par pip) ; aucun accès à un index ;
 *  - buildRequires : backend de construction, paquets DU MÊME verrou (roues hachées),
 *    déjà installés par l'étape du verrou ;
 *  - la distribution n'apparaît PAS dans le verrou.
 */
export interface AddonSourceArchive {
  /** URL https d'une archive .tar.gz ÉPINGLÉE (hôte de ADDON_SOURCE_HOSTS). */
  url: string
  /** sha256 (hex minuscule, 64) du fichier téléchargé. */
  sha256: string
  /** Plafond du téléchargement (octets, ≤ ADDON_LIMITS.maxSourceArchiveBytes). */
  maxBytes: number
  buildRequires: readonly string[]
}

/** Installation pip dans un venv isolé : userData/addons/<id>/venv. */
export interface AddonPipInstall {
  type: 'pip'
  /** Nom de distribution PyPI (vérifié après installation via importlib.metadata). */
  distribution: string
  /** Exigence principale, `nom==version` (version identique à entry.version). */
  requirement: string
  /** Nom du fichier de verrouillage dans addons/locks/ (ex. 'sherlock.txt'). */
  lockFile: string
  /**
   * sha256 (hex minuscule, 64) du fichier de verrouillage APRÈS normalisation :
   * BOM retiré, CRLF → LF (voir lockFileDigest / `node addons/lock-sha256.mjs`).
   * Vérifié par le main AVANT d'appeler pip.
   */
  lockSha256: string
  /** Bornes de version de l'interpréteur de base (maxExclusive null = sans borne haute). */
  python: { min: PyVersion; maxExclusive: PyVersion | null }
  /**
   * Toujours `--only-binary=:all:` (aucun setup.py exécuté pour les paquets du verrou).
   * Un paquet qui n'a VRAIMENT aucune roue est déclaré dans `sdist` (exception
   * nominative, documentée dans `notes`), jamais en relâchant tout le verrou.
   */
  onlyBinary: true
  sdist?: AddonSdistException
  /** Outil installé depuis son archive source épinglée (voir AddonSourceArchive). */
  source?: AddonSourceArchive
  entry: AddonPythonEntry
}

/** Format d'une archive binaire téléchargée. 'none' = l'exécutable lui-même. */
export type AddonArchiveFormat = 'zip' | 'tar.gz' | 'none'

/** Un binaire téléchargeable pour une plateforme. */
export interface AddonBinaryAsset {
  /** URL https d'une version publiée ÉPINGLÉE (GitHub Releases ou site officiel). */
  url: string
  /** sha256 (hex minuscule, 64) du fichier téléchargé, vérifié AVANT extraction. */
  sha256: string
  archive: AddonArchiveFormat
  /**
   * Chemin RELATIF (séparateurs « / ») de l'exécutable sous userData/addons/<id>/bin
   * après extraction (pour 'none' : nom du fichier écrit, ex. 'outil.exe').
   */
  exe: string
  /**
   * Interpréteur SYSTÈME éventuel (ex. ExifTool Linux = script Perl) : le main lance
   * alors `perl <bin>/<exe> …`. Absent = `exe` est exécuté directement.
   */
  launcher?: 'perl'
}

/** Installation d'un binaire vérifié : userData/addons/<id>/bin. */
export interface AddonBinaryInstall {
  type: 'binary'
  assets: Partial<Record<AddonPlatform, AddonBinaryAsset>>
  /** Plafond du téléchargement (octets, ≤ ADDON_LIMITS.maxDownloadBytes). */
  maxDownloadBytes: number
  /** Plafond de la taille totale extraite (octets, ≤ ADDON_LIMITS.maxExtractedBytes). */
  maxExtractedBytes: number
  /**
   * argv facultatif d'un contrôle après installation (ex. ['-ver']) : code de sortie 0
   * exigé. Sans marqueur ; jamais de réseau.
   */
  smokeArgv?: readonly string[]
}

export type AddonInstall = AddonPipInstall | AddonBinaryInstall

/**
 * Nature de l'entrée :
 *  - 'text' : la valeur de l'entité (titre), validée par targetRule → {target} ;
 *  - 'imageBytes' : les OCTETS de l'image d'une entité image (≤ 50 Mo), écrits par le
 *    main dans un dossier temporaire neuf sous un nom fixe → {inputFile}.
 */
export type AddonInput = 'text' | 'imageBytes'

/** Exécution sur un fichier ORIGINAL choisi dans un dialogue natif du main. */
export interface AddonFileRun {
  /** Extensions acceptées (minuscules, sans point, /^[a-z0-9]{1,5}$/). */
  extensions: readonly string[]
  /** Taille maximale du fichier (octets, ≤ ADDON_LIMITS.maxFileRunBytes). */
  maxBytes: number
}

/**
 * Règle de validation/normalisation de la cible texte (addonTargetError).
 * 'phone' : aucun add-on ne l'utilise en 2.0 (PhoneInfoga retiré, D10) ; règle gardée,
 * générique et testée, pour un futur add-on de numéro de téléphone.
 */
export type AddonTargetRule = 'username' | 'email' | 'domain' | 'phone' | 'instagram' | 'none'

/** Fichier de sortie attendu dans {outDir} (= cwd du processus). */
export interface AddonOutputFileSpec {
  /**
   * Chemin RELATIF à {outDir}, séparateurs « / ». Chaque segment peut contenir des
   * jokers « * » (n'importe quels caractères sauf « / »). Jamais « .. », jamais absolu.
   * Ex. 'report_*_simple.json', '*.csv', '*\/*.json'.
   */
  pattern: string
  /** Plafond par fichier (octets, ≤ ADDON_LIMITS.maxOutputFileBytes). */
  maxBytes: number
  /** Nombre maximal de fichiers retenus pour ce motif (≤ ADDON_LIMITS.maxOutputFiles). */
  maxFiles: number
}

export interface AddonOutputSpec {
  /** Analyseur : src/shared/addons/parsers/<id>.ts (un par add-on). */
  parser: AddonId
  /** Fichiers lus après l'exécution (texte UTF-8). Vide = stdout seul. */
  files: readonly AddonOutputFileSpec[]
  /** Codes de sortie considérés comme normaux (défaut [0]). */
  okExitCodes?: readonly number[]
}

/** Verdict de la contre-vérification d'un résultat (voir src/shared/addons/counterCheck.ts). */
export type VerificationStatus = 'confirmed' | 'doubtful' | 'unchecked'
export const VERIFICATION_STATUSES: readonly VerificationStatus[] = ['confirmed', 'doubtful', 'unchecked']

/** Issue de la contre-vérification d'une exécution. */
export type VerificationState =
  | 'done' // second passage terminé (ou rien à revérifier)
  | 'off' // réglage désactivé : seul le signal gratuit du premier passage est appliqué
  | 'cancelled' // interrompue (annulation, passage en 100 % local)
  | 'timeout'
  | 'failed' // l'outil n'a pas pu être relancé ou son rapport est illisible
export const VERIFICATION_STATES: readonly VerificationState[] = ['done', 'off', 'cancelled', 'timeout', 'failed']

/** Bilan porté par l'issue (ModuleOutcome.verification) d'un add-on contre-vérifiable. */
export interface VerificationSummary {
  state: VerificationState
  confirmed: number
  doubtful: number
  unchecked: number
}

/**
 * Contre-vérification des résultats (add-ons de recherche de pseudonyme) : le MÊME outil
 * installé est relancé, restreint aux sites qui ont répondu « trouvé », sur un pseudonyme
 * qui ne peut pas exister (aléatoire, généré par le main). Un site qui « trouve » aussi ce
 * pseudonyme a une détection cassée : son résultat est un faux positif certain.
 * Aucune requête n'est faite par COSINT lui-même : même outil, même consentement, mêmes
 * règles de mode réseau, même exécution (un seul runId).
 */
export interface AddonCounterCheck {
  /**
   * argv du second passage. Marqueurs admis comme élément ENTIER : '{outDir}',
   * '{target}' (le pseudonyme impossible, précédé de '--') et '{sites}' (remplacé par un
   * élément `<siteOption>=<site>` par site à revérifier).
   */
  argv: readonly string[]
  /** Option de restriction à un site, sans « = » (ex. '--site'). */
  siteOption: string
  /** Sites revérifiés au plus (les suivants restent « non vérifiés »). */
  maxSites: number
  /** Délai maximal du second passage (ms, ≤ ADDON_LIMITS.maxTimeoutMs). */
  timeoutMs: number
  /** Fichiers lus après le second passage. */
  files: readonly AddonOutputFileSpec[]
}

/** Fichier fixe écrit dans le HOME d'une exécution (AddonCatalogEntry.homeFiles). */
export interface AddonHomeFile {
  /** Chemin RELATIF au HOME, séparateurs « / », segments [A-Za-z0-9._-] (jamais « . » ni « .. »). */
  path: string
  /** Contenu texte UTF-8 (≤ ADDON_LIMITS.maxHomeFileBytes, sans NUL). */
  text: string
}

/** Entrée du catalogue (statique, compilée dans l'application). */
export interface AddonCatalogEntry {
  /** /^[a-z][a-z0-9]{1,23}$/ — court (MAX_PATH Windows). */
  id: AddonId
  /** 'addon_' + id (= ModuleInfo.slug, compatible SLUG_RE). */
  slug: string
  name: string
  /** Version ÉPINGLÉE de l'outil (pip : identique à la version de `requirement`). */
  version: string
  /** Dépôt source https (affiché, ouvert via app:open-external). */
  repo: string
  /** Identifiant SPDX (liste blanche ADDON_LICENSES). */
  license: string
  /**
   * true tant que l'entrée n'est PAS finalisée (valeurs provisoires, TODO) : le main
   * refuse alors installation et exécution, les tests sautent les contrôles de
   * verrouillage/empreinte. À SUPPRIMER par l'agent outil une fois l'entrée vérifiée.
   */
  stub?: true
  /**
   * true si l'amont n'est plus maintenu (badge dans l'interface). Aucun add-on ne
   * l'utilise en 2.0 (PhoneInfoga retiré, D10) ; le badge et ses textes restent branchés.
   */
  unmaintained?: true
  /**
   * HOME isolé PAR EXÉCUTION (dossier neuf sous le dossier de travail, supprimé à la fin)
   * au lieu de userData/addons/<id>/home : pour un outil qui garde un historique des
   * recherches et des résultats dans son HOME (theHarvester : stash.sqlite). Le HOME
   * persistant éventuel d'une version antérieure est supprimé à l'exécution.
   */
  ephemeralHome?: true
  /**
   * Fichiers de configuration FIXES écrits dans le HOME de l'exécution AVANT le lancement
   * (exige ephemeralHome : dossier neuf, rien à suivre ni à écraser). Ex. configuration
   * sans clé ni proxy de theHarvester, cherchée dans ~ avant /etc (ou C:\etc sous Windows).
   * Contenu compilé dans le catalogue, jamais d'une valeur de l'utilisateur.
   */
  homeFiles?: readonly AddonHomeFile[]
  install: AddonInstall
  input: AddonInput
  /**
   * v2.0 — « Analyser un fichier… » (entrée imageBytes seulement) : le MAIN ouvre un
   * dialogue natif, contrôle extension et taille, COPIE le fichier choisi dans le
   * dossier de travail (`input.<ext>`) et le passe via {inputFile}. Le renderer
   * n'envoie que l'id ; il ne reçoit que le nom du fichier (jamais le chemin).
   */
  fileRun?: AddonFileRun
  /** Types de cible acceptés (sous-ensemble de MODULE_KINDS). */
  inputs: readonly ModuleKind[]
  targetRule: AddonTargetRule
  /**
   * true si l'outil accepte « -- » (fin des options) : argv DOIT alors contenir
   * '--' juste avant '{target}'. false : addonTargetError refuse toute cible
   * commençant par « - ».
   */
  targetEndOfOptions: boolean
  /**
   * argv de l'outil (après l'interpréteur / le point d'entrée). Seuls marqueurs
   * admis, comme élément ENTIER : '{target}', '{outDir}', '{inputFile}'.
   */
  argv: readonly string[]
  output: AddonOutputSpec
  /** Délai maximal d'une exécution (ms, ≤ ADDON_LIMITS.maxTimeoutMs). */
  timeoutMs: number
  /** Résultats retenus au plus (≤ MODULE_LIMITS.maxFindingsPerRun). */
  maxFindings: number
  risk: AddonRisk
  /**
   * Rappel « adresse IP / VPN » : true si l'outil envoie des requêtes depuis l'adresse IP
   * de l'utilisateur (sites, API, DNS, journaux de certificats…), false s'il travaille
   * entièrement sur le poste. Renseigné À LA MAIN d'après `contacts` ; obligatoire dès que
   * `risk` n'est pas 'passive'. Ajoute la ligne permanente aux dialogues natifs et au
   * Market, et soumet l'add-on à la confirmation commune des recherches en ligne.
   * N'entre PAS dans la matière du consentement (addonConsentMaterial).
   */
  opsecNotice: boolean
  /** Ce que l'outil contacte, en une ligne (« ≈ 400 sites publics »). */
  contacts: AddonText
  /** Avis complet (comportement, légalité, licence) affiché AVANT consentement. */
  notice: AddonText
  /** Taille approximative installée (Mo). */
  approxSizeMb: number
  /** Contre-vérification automatique des résultats (absent = non prise en charge). */
  counterCheck?: AddonCounterCheck
  /** Notes internes (choix d'options, absence de roue…) — non affichées. */
  notes?: string
}

/** Fichier de sortie lu par le main et transmis à l'analyseur. */
export interface AddonOutputFile {
  /** Chemin relatif à {outDir}, séparateurs « / ». */
  name: string
  /** Contenu décodé UTF-8 (≤ maxBytes du motif). */
  text: string
}

/** Ce que l'analyseur reçoit de l'exécution. */
export interface AddonParserInput {
  /** Fichiers retenus, dans l'ordre des motifs puis par nom. */
  files: readonly AddonOutputFile[]
  /** stdout complet (≤ 8 Mo). */
  stdout: string
  /** stderr conservé (≤ 1 Mo). */
  stderr: string
  exitCode: number | null
}

/** Contexte de l'exécution. */
export interface AddonParserContext {
  /** Cible normalisée (pour imageBytes : libellé de l'entité, informatif). */
  target: string
  kind: ModuleKind
  slug: string
  version: string
  /** Plafond de résultats de l'entrée (l'analyseur s'arrête dès qu'il est atteint). */
  maxFindings: number
}

/**
 * Résultat brut produit par l'analyseur. `source` et `fetched_at` sont ajoutés par
 * buildAddonReport ; le tout passe ensuite par parseLookupReport (contrôle unique :
 * chaînes plafonnées, URL http(s) seulement, confiance bornée).
 */
export interface AddonRawFinding {
  /** Nom du site / de la source (« GitHub », « crt.sh »…). */
  site: string
  /** URL de preuve (http/https ; sinon '' — filtrée par parseLookupReport). */
  url: string
  /** Champ COSINT (voir FINDING_FIELD_TO_ENTITY_TYPE : profile_url, domain, ip_address…). */
  field: string
  value: string
  /** 0..1 */
  confidence: number
  /** Verdict de la contre-vérification (absent = l'add-on n'en fait pas). */
  verification?: VerificationStatus
}

export interface AddonParseResult {
  findings: AddonRawFinding[]
  /**
   * Défaut : 'ok' si findings, sinon 'empty'. 'degraded' = résultat partiel. 'blocked' (T-0037) =
   * le site a refusé de répondre et rien n'a été trouvé (ex. Holehe : plus de la moitié des sites
   * répondent « trop de requêtes ») : ce n'est pas « aucun résultat ». Raison dans `blockedReason`.
   */
  status?: Extract<OutcomeStatus, 'ok' | 'empty' | 'degraded' | 'blocked' | 'error'>
  /** Message court (lignes limitées, sites bloqués…) ; null/absent sinon. */
  error?: string | null
  /**
   * Raison d'un statut 'blocked' (mêmes identifiants que le moteur : `rate_limit`, `captcha`…),
   * recopiée dans `blocked_reason` du rapport. Ignorée avec un autre statut.
   */
  blockedReason?: string | null
  /** Résultats écartés par le plafond maxFindings (absent ou 0 = aucun). */
  truncated?: number
}

/**
 * Signature EXACTE d'un analyseur. PUR, ne lève jamais (toute entrée hostile →
 * résultat vide ou partiel), clés PROPRES uniquement (Object.hasOwn / Map),
 * s'arrête à ctx.maxFindings.
 */
export type AddonParser = (input: AddonParserInput, ctx: AddonParserContext) => AddonParseResult

// ─────────────────────────────────────────────────────────────────────
// État exposé au renderer (addons:list) et résultats des appels IPC.
// ─────────────────────────────────────────────────────────────────────

export type AddonInstallState = 'absent' | 'installed' | 'outdated' | 'broken'

/** Raison pour laquelle installation/exécution sont impossibles maintenant. */
export type AddonProblem =
  | 'network-disabled'
  | 'platform-unsupported'
  | 'unavailable' // entrée encore provisoire (stub) : ni installation ni exécution

export interface AddonInfo {
  id: AddonId
  slug: string
  name: string
  /** Version du catalogue. */
  version: string
  /** Version installée (addon.json) ; null si absente. */
  installedVersion: string | null
  repo: string
  license: string
  risk: AddonRisk
  input: AddonInput
  inputs: ModuleKind[]
  installType: 'pip' | 'binary'
  contacts: AddonText
  notice: AddonText
  approxSizeMb: number
  unmaintained: boolean
  state: AddonInstallState
  /** Taille réelle sur disque (octets) si installé ; null sinon. */
  sizeBytes: number | null
  /** Consentement valide pour la version/risque/avis actuels. */
  consent: boolean
  installing: boolean
  running: boolean
  problem: AddonProblem | null
}

export type AddonInstallError =
  | 'invalid-request'
  | 'unavailable'
  | 'network-disabled'
  | 'platform-unsupported'
  | 'busy'
  | 'consent-declined'
  | 'python-missing'
  | 'python-too-old'
  /** Seuls des Python plus récents que la plage de l'add-on (détail : version et plage). */
  | 'python-too-new'
  /** Python ne sait pas créer de venv (Debian/Ubuntu sans python3-venv ; détail : commande apt). */
  | 'venv-missing'
  | 'lock-missing'
  | 'lock-mismatch'
  | 'download-failed'
  | 'download-too-large'
  | 'hash-mismatch'
  | 'unsafe-archive'
  | 'no-wheel'
  | 'long-path'
  | 'smoke-failed'
  | 'cancelled'
  | 'timeout'
  | 'failed'

export type AddonInstallResult =
  | { ok: true; info: AddonInfo }
  | { ok: false; error: AddonInstallError; detail?: string }

export type AddonUninstallResult = { ok: true } | { ok: false; error: 'invalid-request' | 'busy' | 'declined' | 'failed' }

export type AddonRunError =
  | 'invalid-request'
  | 'invalid-target'
  | 'unavailable'
  | 'network-disabled'
  | 'platform-unsupported'
  | 'not-installed'
  | 'outdated'
  | 'consent-required'
  | 'declined'
  | 'busy'
  | 'image-too-large'
  | 'image-unsupported'
  | 'file-too-large'
  | 'file-unsupported'
  | 'file-unreadable'
  | 'spawn-failed'

export type AddonRunResult = { runId: string } | { error: AddonRunError }

/**
 * Demande « Analyser un fichier… » (renderer → main) : l'id SEULEMENT (et la langue
 * des dialogues). Aucun chemin : le main ouvre lui-même le dialogue natif.
 */
export interface AddonRunFileRequest {
  id: string
  lang?: AddonLang
}

/**
 * Réponse : runId + NOM du fichier choisi (sans dossier, nettoyé, borné) pour titrer
 * la graine ; « declined » si le dialogue est annulé.
 */
export type AddonRunFileResult = { runId: string; fileName: string } | { error: AddonRunError }

/** Demande d'exécution texte (renderer → main). */
export interface AddonRunRequest {
  id: string
  target: string
  kind: ModuleKind
  lang?: AddonLang
  /**
   * Contre-vérification automatique des résultats (réglage de l'utilisateur). Absent ou
   * autre chose que `false` = activée. Ne peut que RETIRER des requêtes.
   */
  verify?: boolean
}

/** Demande d'exécution sur les octets d'une image (renderer → main). */
export interface AddonRunImageRequest {
  id: string
  /** Libellé de l'entité image (informatif, repris dans le rapport). */
  label: string
  bytes: ArrayBuffer | Uint8Array
  lang?: AddonLang
}
