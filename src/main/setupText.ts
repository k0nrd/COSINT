/**
 * v2.0 (T-0009, constat I6) — Textes du journal de préparation de Python (runSetup, modules.ts)
 * et titre du dialogue « Choisir l'interpréteur Python » (modules:pick-python), dans les trois
 * langues de l'application.
 *
 * Module PUR (aucun import d'electron) : le processus principal n'a pas accès à l'i18n du
 * renderer, il garde donc sa propre table, sur le modèle de `TEXT` dans moduleMarket.ts
 * (des chaînes et de petites fonctions). La langue vient de mainLocale() (locale.ts).
 *
 * Ne sont PAS traduits : la plage de versions (`range`, déjà neutre : « 3.11 – 3.14 »), la
 * version de Python, le nom du fichier de verrou, les lignes brutes de `venv` et de `pip`
 * (messages des outils) et l'indication de venvFailureHint (addonsCore.ts), neutre elle aussi.
 *
 * Le FRANÇAIS reste identique, au caractère près, à l'ancien texte écrit en dur dans
 * modules.ts (apostrophe droite, « … » en un seul caractère) : tests/setupText.test.ts le compare.
 */
import type { WindowLang } from './windowsCore'

export interface SetupText {
  /** Le verrou des dépendances livré avec le moteur est absent. */
  lockMissing: (file: string) => string
  /** Le verrou des dépendances est illisible ou ne respecte pas le format attendu. */
  lockInvalid: (file: string) => string
  /** Le Python trouvé est plus récent que la plage prise en charge. */
  pythonTooNew: (version: string, range: string) => string
  /** Le Python trouvé est plus ancien que la plage prise en charge. */
  pythonTooOld: (version: string, range: string) => string
  /** Aucun Python utilisable n'a été trouvé. */
  pythonMissing: (range: string) => string
  /** Début de la création du venv. */
  creatingEnv: (version: string) => string
  /** `venv` a échoué sans dire pourquoi (aucune ligne d'erreur). */
  venvFailed: string
  /** Début de l'installation par pip. */
  installingDeps: string
  /** pip a dépassé le délai. */
  installTimeout: string
  /** pip a échoué sans dire pourquoi (aucune ligne d'erreur). */
  pipFailed: string
  /** Environnement prêt : dernière ligne d'une préparation réussie. */
  ready: string
  /** pip a réussi, mais les dépendances ne s'importent pas. */
  importsFail: string
  /** Erreur inattendue pendant la préparation. */
  setupFailed: string
  /** Titre du dialogue de choix de l'interpréteur Python. */
  pickPythonTitle: (range: string) => string
}

export const SETUP_TEXT: Record<WindowLang, SetupText> = {
  fr: {
    lockMissing: (file) => `Verrou des dépendances introuvable (${file}).`,
    lockInvalid: (file) => `Verrou des dépendances invalide (${file}).`,
    pythonTooNew: (version, range) => `Python ${version} est trop récent : versions prises en charge ${range}.`,
    pythonTooOld: (version, range) => `Python ${version} est trop ancien : versions prises en charge ${range}.`,
    pythonMissing: (range) => `Python introuvable : versions prises en charge ${range}.`,
    creatingEnv: (version) => `Python ${version} : création de l'environnement…`,
    venvFailed: "Échec de la création de l'environnement.",
    installingDeps: 'Installation des dépendances (pip)…',
    installTimeout: "Délai dépassé pendant l'installation.",
    pipFailed: 'Échec de pip.',
    ready: 'Environnement prêt.',
    importsFail: "Installation terminée, mais les dépendances ne s'importent pas : relancez la préparation.",
    setupFailed: "Échec de la préparation de l'environnement.",
    pickPythonTitle: (range) => `Choisir l'interpréteur Python (${range})`
  },
  en: {
    lockMissing: (file) => `Dependency lock file not found (${file}).`,
    lockInvalid: (file) => `Dependency lock file is invalid (${file}).`,
    pythonTooNew: (version, range) => `Python ${version} is too recent: supported versions ${range}.`,
    pythonTooOld: (version, range) => `Python ${version} is too old: supported versions ${range}.`,
    pythonMissing: (range) => `Python not found: supported versions ${range}.`,
    creatingEnv: (version) => `Python ${version}: creating the environment…`,
    venvFailed: 'Failed to create the environment.',
    installingDeps: 'Installing dependencies (pip)…',
    installTimeout: 'Timed out during installation.',
    pipFailed: 'pip failed.',
    ready: 'Environment ready.',
    importsFail: 'Installation finished, but the dependencies cannot be imported: run the setup again.',
    setupFailed: 'Environment setup failed.',
    pickPythonTitle: (range) => `Choose the Python interpreter (${range})`
  },
  pl: {
    lockMissing: (file) => `Nie znaleziono pliku blokady zależności (${file}).`,
    lockInvalid: (file) => `Plik blokady zależności jest nieprawidłowy (${file}).`,
    pythonTooNew: (version, range) => `Python ${version} jest zbyt nowy: obsługiwane wersje ${range}.`,
    pythonTooOld: (version, range) => `Python ${version} jest za stary: obsługiwane wersje ${range}.`,
    pythonMissing: (range) => `Nie znaleziono Pythona: obsługiwane wersje ${range}.`,
    creatingEnv: (version) => `Python ${version}: tworzenie środowiska…`,
    venvFailed: 'Nie udało się utworzyć środowiska.',
    installingDeps: 'Instalowanie zależności (pip)…',
    installTimeout: 'Przekroczono limit czasu podczas instalacji.',
    pipFailed: 'Polecenie pip nie powiodło się.',
    ready: 'Środowisko gotowe.',
    importsFail: 'Instalacja zakończona, ale zależności nie dają się zaimportować: uruchom przygotowanie ponownie.',
    setupFailed: 'Przygotowanie środowiska nie powiodło się.',
    pickPythonTitle: (range) => `Wybierz interpreter Pythona (${range})`
  }
}
