/**
 * Plage de Python prise en charge par le moteur : une seule source pour le processus principal
 * (résolution de l'interpréteur, préparation), l'interface (textes, lien de téléchargement)
 * et les tests. Module pur : aucun import d'electron ni de node.
 *
 * Quand le verrou du moteur (cosint/requirements.lock.txt) est relevé pour une nouvelle
 * version de Python, seule ENGINE_PYTHON_MAX_EXCLUSIVE change ici ; les textes et le lien suivent.
 */
import type { PyVersion } from './addons/types'

/** Plage de Python couverte par le verrou du moteur (cosint/requirements.lock.txt). À relever avec lui. */
export const ENGINE_PYTHON_MIN: PyVersion = [3, 11]
export const ENGINE_PYTHON_MAX_EXCLUSIVE: PyVersion = [3, 15]

/** Dernier mineur pris en charge, celui que le bouton propose : « 3.14 ». */
export const RECOMMENDED_PYTHON = `${ENGINE_PYTHON_MAX_EXCLUSIVE[0]}.${ENGINE_PYTHON_MAX_EXCLUSIVE[1] - 1}`

/** Premier mineur refusé : « 3.15 ». */
export const FIRST_UNSUPPORTED_PYTHON = `${ENGINE_PYTHON_MAX_EXCLUSIVE[0]}.${ENGINE_PYTHON_MAX_EXCLUSIVE[1]}`

/** « 3.11 – 3.14 » : même forme que formatPythonRange (src/main/cosintCli.ts), vérifié par un test. */
export const ENGINE_PYTHON_RANGE = `${ENGINE_PYTHON_MIN[0]}.${ENGINE_PYTHON_MIN[1]} – ${RECOMMENDED_PYTHON}`

/**
 * Page python.org de la dernière version du mineur recommandé (pas la page générale, qui met
 * en avant la version la plus récente, peut-être pas encore prise en charge).
 */
export const PYTHON_DOWNLOAD_URL = `https://www.python.org/downloads/latest/python${RECOMMENDED_PYTHON}/`
