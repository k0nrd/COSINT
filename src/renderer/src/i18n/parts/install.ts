/**
 * Traductions du lot « install » (v2.0) : Python, installeur, licences.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 */
export const fr = {
  // T-0005 (B3) : la plage de Python vient de src/shared/pythonSupport.ts ({range}, {version}, {next}).
  // Les noms de boutons cités (Revérifier, Choisir Python…) sont ceux de modules.env.recheck et modules.env.pick.
  // Remplacent modules.env.pythonOrg et modules.problem.python-missing / python-too-old (retirées par T-0022).
  'modules.env.downloadPython': 'Télécharger Python {version} (python.org)',
  'modules.env.pythonNextUnsupported': 'Python {next} n’est pas encore pris en charge : installez Python {version}. Il peut cohabiter avec une autre version.',
  'modules.problem.python-missing.range': 'Aucun Python pris en charge ({range}) n’a été trouvé sur ce poste. Installez Python {version} depuis python.org (cochez « Add python.exe to PATH »), puis cliquez sur Revérifier — ou indiquez son emplacement avec « Choisir Python… ».',
  'modules.problem.python-too-old.range': 'La version de Python trouvée est trop ancienne : versions prises en charge {range}.'
} as const

export const en: Record<keyof typeof fr, string> = {
  'modules.env.downloadPython': 'Download Python {version} (python.org)',
  'modules.env.pythonNextUnsupported': 'Python {next} is not supported yet: install Python {version}. It can sit beside another version.',
  'modules.problem.python-missing.range': 'No supported Python ({range}) was found on this computer. Install Python {version} from python.org (tick “Add python.exe to PATH”), then click Check again — or point to it with “Choose Python…”.',
  'modules.problem.python-too-old.range': 'The Python version found is too old: supported versions {range}.'
}

export const pl: Record<keyof typeof fr, string> = {
  'modules.env.downloadPython': 'Pobierz Pythona {version} (python.org)',
  'modules.env.pythonNextUnsupported': 'Python {next} nie jest jeszcze obsługiwany: zainstaluj Pythona {version}. Może działać obok innej wersji.',
  'modules.problem.python-missing.range': 'Nie znaleziono obsługiwanego Pythona ({range}) na tym komputerze. Zainstaluj Pythona {version} z python.org (zaznacz „Add python.exe to PATH”), a następnie kliknij Sprawdź ponownie — lub wskaż go przyciskiem „Wybierz Pythona…”.',
  'modules.problem.python-too-old.range': 'Znaleziona wersja Pythona jest za stara: obsługiwane wersje {range}.'
}
