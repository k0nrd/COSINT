// v2.0 — Add-on « maigret » (recherche d'un pseudonyme sur les 500 sites les plus
// fréquentés de la base Maigret).
//
// Vérifié sur maigret 0.6.6 (PyPI, maigret/maigret.py) :
//  - --no-autoupdate : la base de sites livrée DANS le paquet épinglé
//    (maigret/resources/data.json) est utilisée ; aucune base n'est téléchargée
//    (sinon db_updater récupère db_meta.json + data.json depuis GitHub, hors empreintes) ;
//  - --no-recursion : pas de nouvelles recherches sur les pseudonymes trouvés dans les
//    pages (durée et nombre de requêtes bornés) ;
//  - l'extraction d'informations (ids : nom, lieu, liens…) reste ACTIVE : elle analyse
//    localement la page déjà reçue (checking.py extract_ids_data), sans requête de
//    plus (--enrich, lui, en ajoute et n'est pas utilisé) ;
//  - --top-sites 500 (≈ 509 sites réels) ; mesure réelle « torvalds » : 31 s, 116 profils ;
//  - -J simple → <out>/report_<cible>_simple.json (comptes « Claimed » seulement) ;
//  - settings.json lu aussi dans ~/.maigret et le cwd : HOME isolé + cwd neuf ⇒ aucun.
// Verrou : uv pip compile --universal --python-version 3.11 ; installé réellement sur
// CPython 3.14 (win_amd64) avec --only-binary=:all: ; roues vérifiées (pip --dry-run)
// pour cp311–cp314 × win_amd64 / manylinux x86_64.
import type { AddonCatalogEntry } from '../types'

export const maigret: AddonCatalogEntry = {
  id: 'maigret',
  slug: 'addon_maigret',
  name: 'Maigret',
  version: '0.6.6',
  repo: 'https://github.com/soxoj/maigret',
  license: 'MIT',
  install: {
    type: 'pip',
    distribution: 'maigret',
    requirement: 'maigret==0.6.6',
    lockFile: 'maigret.txt',
    lockSha256: 'c761963ae73669e766d6db2850ca5dc97c993c976844d0acea9c6f88aafcc530',
    // Verrou vérifié jusqu'à cp314 : borné tant que la 3.15 n'a pas été essayée (D18).
    python: { min: [3, 11], maxExclusive: [3, 15] },
    onlyBinary: true,
    entry: { module: 'maigret' }
  },
  input: 'text',
  inputs: ['username'],
  targetRule: 'username',
  targetEndOfOptions: true,
  argv: [
    '--no-autoupdate',
    '--no-recursion',
    '--no-progressbar',
    '--no-color',
    '--timeout',
    '15',
    '--retries',
    '0',
    '--top-sites',
    '500',
    '-J',
    'simple',
    '--folderoutput',
    '{outDir}',
    '--',
    '{target}'
  ],
  output: {
    parser: 'maigret',
    files: [{ pattern: 'report_*_simple.json', maxBytes: 8 * 1024 * 1024, maxFiles: 1 }]
  },
  timeoutMs: 360_000,
  maxFindings: 300,
  risk: 'active',
  opsecNotice: true,
  contacts: {
    fr: '≈ 500 sites publics (les plus fréquentés de la base Maigret)',
    en: '≈ 500 public websites (the most visited in the Maigret database)',
    pl: '≈ 500 publicznych serwisów (najpopularniejszych w bazie Maigret)'
  },
  notice: {
    fr: "Maigret envoie le pseudonyme recherché à environ 500 sites publics, directement depuis votre adresse IP, et lit les pages de profil trouvées pour en extraire nom, lieu ou liens. Les sites contactés voient et peuvent journaliser ces requêtes ; certains interdisent la collecte automatisée dans leurs conditions d'utilisation. Les profils trouvés peuvent appartenir à des homonymes : vérifiez-les avant toute conclusion, et ne traitez les données personnelles obtenues que dans un cadre légal (RGPD : finalité, minimisation). Outil tiers (licence MIT) installé depuis PyPI sur votre poste ; COSINT ne le redistribue pas.",
    en: 'Maigret sends the searched username to about 500 public websites, directly from your IP address, and reads the profile pages it finds to extract name, location or links. The contacted sites see and may log these requests; some forbid automated collection in their terms of use. Profiles found may belong to different people sharing the same username: verify them before drawing conclusions, and only process the personal data obtained within a lawful framework (GDPR: purpose, minimisation). Third-party tool (MIT licence) installed from PyPI on your machine; COSINT does not redistribute it.',
    pl: 'Maigret wysyła szukaną nazwę użytkownika do około 500 publicznych serwisów, bezpośrednio z Twojego adresu IP, i odczytuje znalezione strony profili, aby wyodrębnić imię i nazwisko, lokalizację lub linki. Odpytywane serwisy widzą te zapytania i mogą je rejestrować; niektóre zabraniają automatycznego pozyskiwania danych w swoich regulaminach. Znalezione profile mogą należeć do innych osób o tej samej nazwie: sprawdź je przed wyciągnięciem wniosków i przetwarzaj uzyskane dane osobowe wyłącznie zgodnie z prawem (RODO: cel, minimalizacja). Narzędzie zewnętrzne (licencja MIT) instalowane z PyPI na Twoim komputerze; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 155,
  notes:
    'Lock: 66 packages, all wheels (cp311–cp314, win_amd64 + manylinux x86_64). Live run 2026-11-09 on "torvalds": exit 0, 31 s, 116 claimed profiles, 32 with extracted ids.'
}
