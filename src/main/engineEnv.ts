/**
 * v2.0 — Empreinte du verrou du moteur dans l'environnement géré (constat I23).
 *
 * Ce fichier n'importe PAS electron : il est testé directement (tests/engineEnv.test.ts).
 * Le câblage (lecture des fichiers, préparation) vit dans modules.ts.
 *
 * Règle : l'environnement GÉRÉ (userData/python-env, créé par la préparation) n'est
 * « prêt » que si ses imports passent ET si python-env/cosint-env.json porte l'empreinte
 * du verrou livré (cosint/requirements.lock.txt). Sinon, un verrou rafraîchi par une mise
 * à jour (correctif de sécurité d'une dépendance) n'atteindrait jamais un poste déjà
 * préparé. La règle suit l'interpréteur RANGÉ dans python-env, quelle que soit la façon
 * dont il a été désigné : un interpréteur choisi à la main qui pointe dans le venv géré
 * (même sous une autre écriture) est contrôlé comme lui (isManagedVenvPython). Un
 * interpréteur choisi à la main ailleurs, le .venv de développement ou un Python système
 * déjà équipé n'ont pas été créés par la préparation : ils restent jugés sur leurs
 * imports seuls.
 *
 * Contenu du fichier : { "lockSha256": "<64 hex>", "python": "3.12.1", "preparedAt": "<ISO>" }.
 * Seul `lockSha256` est comparé ; le reste aide au diagnostic.
 */
import { posix, win32 } from 'node:path'
import { lockFileDigest } from './addonsCore'
import { pythonExecutableInVenv, type PythonCandidate } from './cosintCli'

/** Nom du fichier d'empreinte, à la racine du venv géré. */
export const ENGINE_ENV_MARKER = 'cosint-env.json'

/** Taille maximale relue pour le fichier d'empreinte (quelques dizaines d'octets attendus). */
export const ENGINE_ENV_MARKER_MAX_BYTES = 4 * 1024

const SHA256_HEX_RE = /^[0-9a-f]{64}$/

/**
 * Empreinte du verrou du moteur : SHA-256 du texte NORMALISÉ (BOM retiré, CRLF → LF),
 * comme les verrous des add-ons. Indispensable : le verrou est en CRLF sur un poste
 * Windows (.gitattributes : text=auto) et en LF dans la CI.
 */
export function engineLockDigest(lockText: string): string {
  return lockFileDigest(Buffer.from(lockText, 'utf8'))
}

/** Texte du fichier écrit après une préparation réussie. */
export function engineEnvMarkerText(lockSha256: string, pythonVersion: string, now: Date): string {
  return `${JSON.stringify({ lockSha256, python: pythonVersion, preparedAt: now.toISOString() }, null, 2)}\n`
}

/**
 * Empreinte lue dans le fichier, ou null : fichier absent, JSON faux, autre chose qu'un
 * objet, ou `lockSha256` qui n'est pas exactement 64 caractères hexadécimaux minuscules.
 */
export function parseEngineEnvMarker(text: string | null): string | null {
  if (typeof text !== 'string' || text.trim() === '') return null
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const value = (data as { lockSha256?: unknown }).lockSha256
  return typeof value === 'string' && SHA256_HEX_RE.test(value) ? value : null
}

/**
 * true seulement si le fichier d'empreinte est lisible et porte l'empreinte du verrou
 * livré. Verrou illisible (null) : false (échec fermé).
 */
export function engineEnvMatchesLock(markerText: string | null, lockText: string | null): boolean {
  if (typeof lockText !== 'string') return false
  const recorded = parseEngineEnvMarker(markerText)
  return recorded !== null && recorded === engineLockDigest(lockText)
}

/**
 * true si le candidat est un interpréteur du venv géré : aucun argument préalable, un
 * exécutable en chemin ABSOLU (règles de `platform`, pas de l'hôte) et rangé directement
 * dans le dossier Scripts (Windows) ou bin (ailleurs) de python-env.
 *
 * Pourquoi le dossier et non la chaîne exacte : un interpréteur choisi à la main
 * (« Choisir Python… », cosint-modules.json) qui désigne le venv géré sous une autre
 * écriture doit être contrôlé comme lui. Sinon un venv géré périmé serait dit prêt. Sous
 * Linux, venv crée bin/python3 et bin/python3.X à côté de bin/python ; sous Windows, le
 * même fichier s'écrit avec une autre casse, des « / » ou un segment « .. ».
 *
 * Comparaison purement lexicale : chemin normalisé (séparateurs, « . », « .. »), puis son
 * dossier (dirname ne laisse pas de séparateur final), casse ignorée sous Windows. Pas de
 * realpath : sous Linux, bin/python est un lien vers le Python de base (/usr/bin/python3.X),
 * qui n'est pas dans python-env. Ne sont jamais concernés : un candidat relatif (`py`,
 * `python3`), le .venv de développement, un dossier voisin (python-env-old, python-env2)
 * ou un autre dossier de python-env (Lib).
 */
export function isManagedVenvPython(candidate: PythonCandidate, venvDir: string, platform: NodeJS.Platform): boolean {
  if (candidate.args.length !== 0) return false
  const path = platform === 'win32' ? win32 : posix
  if (!path.isAbsolute(candidate.exe)) return false
  const folderOf = (exe: string): string => path.dirname(path.normalize(exe))
  const actual = folderOf(candidate.exe)
  const managed = folderOf(pythonExecutableInVenv(venvDir, platform))
  return platform === 'win32' ? actual.toLowerCase() === managed.toLowerCase() : actual === managed
}
