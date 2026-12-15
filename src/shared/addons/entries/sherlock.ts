// v2.0 — Add-on « sherlock » (recherche d'un pseudonyme sur ≈ 400 sites).
//
// Vérifié sur sherlock-project 0.16.2 (PyPI, sherlock_project/sherlock.py) :
//  - --local OBLIGATOIRE : la liste de sites livrée dans le paquet épinglé
//    (resources/data.json) est utilisée ; sans lui, data.json est retéléchargé depuis
//    GitHub à chaque exécution (liste de sites non couverte par les empreintes) ;
//  - --csv --folderoutput <out> → <out>/<cible>.csv ; --print-found : seules les
//    lignes « Claimed » ; --no-color ; --timeout 15 (défaut 60 s par requête) ;
//  - sites NSFW exclus par défaut (pas de --nsfw) ;
//  - « {?} » dans la cible est un joker : refusé par targetRule 'username' ;
//  - la vérification de mise à jour (GET api.github.com/…/releases/latest au démarrage)
//    ne peut PAS être désactivée en 0.16.2 : signalée dans `notice` ; son résultat
//    n'est qu'un message, jamais du code ou une liste de sites ;
//  - liste d'exclusions (sherlock_project/sites.py, EXCLUSIONS_URL) : à CHAQUE lancement,
//    même avec --local, GET raw.githubusercontent.com/sherlock-project/sherlock/…/
//    false_positive_exclusions.txt — une liste de NOMS de sites que les mainteneurs
//    savent en faux positif, retirés de la recherche. Seule `--ignore-exclusions` la
//    coupe, au prix de davantage de faux positifs : NON utilisée, le téléchargement est
//    signalé dans `contacts` et `notice`. Échec du téléchargement : l'outil continue sans.
// Contre-vérification (counterCheck, voir ../counterCheck.ts) — options relues sur le
// `--help` de l'outil installé (0.16.2) et dans sherlock.py :
//  - `--site SITE_NAME` : « Limit analysis to just the listed sites. Add multiple options
//    to specify more than one site. » ; comparaison insensible à la casse ; passé ici en
//    un seul élément `--site=<nom>` ;
//  - `--print-all` à la place de `--print-found` : le CSV contient alors TOUTES les
//    lignes, colonne `exists` = Claimed | Available | Unknown | Illegal | WAF ;
//  - coût : une requête de plus par site revérifié (≤ 150), plus la vérification de
//    version (api.github.com) et la liste d'exclusions (raw.githubusercontent.com) que
//    l'outil refait à chaque lancement.
// Mesure réelle « torvalds » : 73 s, 128 profils « Claimed » (dont de nombreux faux
// positifs, d'où la confiance 0,5).
import type { AddonCatalogEntry } from '../types'

export const sherlock: AddonCatalogEntry = {
  id: 'sherlock',
  slug: 'addon_sherlock',
  name: 'Sherlock',
  version: '0.16.2',
  repo: 'https://github.com/sherlock-project/sherlock',
  license: 'MIT',
  install: {
    type: 'pip',
    distribution: 'sherlock-project',
    requirement: 'sherlock-project==0.16.2',
    lockFile: 'sherlock.txt',
    lockSha256: 'c289968a65798ae29ee2fe359c926b7af36da3fb0c4cdb9191e25922d28d0bcf',
    // Verrou vérifié jusqu'à cp314 : borné tant que la 3.15 n'a pas été essayée (D18).
    python: { min: [3, 11], maxExclusive: [3, 15] },
    onlyBinary: true,
    entry: { module: 'sherlock_project' }
  },
  input: 'text',
  inputs: ['username'],
  targetRule: 'username',
  targetEndOfOptions: true,
  argv: [
    '--local',
    '--print-found',
    '--no-color',
    '--timeout',
    '15',
    '--csv',
    '--folderoutput',
    '{outDir}',
    '--',
    '{target}'
  ],
  output: {
    parser: 'sherlock',
    files: [{ pattern: '*.csv', maxBytes: 8 * 1024 * 1024, maxFiles: 1 }]
  },
  timeoutMs: 300_000,
  maxFindings: 150,
  counterCheck: {
    argv: [
      '--local',
      '--print-all',
      '--no-color',
      '--timeout',
      '15',
      '--csv',
      '--folderoutput',
      '{outDir}',
      '{sites}',
      '--',
      '{target}'
    ],
    siteOption: '--site',
    maxSites: 150,
    timeoutMs: 120_000,
    files: [{ pattern: '*.csv', maxBytes: 8 * 1024 * 1024, maxFiles: 1 }]
  },
  risk: 'active',
  opsecNotice: true,
  contacts: {
    fr: '≈ 400 sites publics + api.github.com (vérification de version) + raw.githubusercontent.com (liste d’exclusions)',
    en: '≈ 400 public websites + api.github.com (version check) + raw.githubusercontent.com (exclusion list)',
    pl: '≈ 400 publicznych serwisów + api.github.com (sprawdzenie wersji) + raw.githubusercontent.com (lista wykluczeń)'
  },
  notice: {
    fr: "Sherlock envoie le pseudonyme recherché à environ 400 sites publics, directement depuis votre adresse IP, et interroge aussi GitHub à chaque lancement : api.github.com pour vérifier sa version, raw.githubusercontent.com pour télécharger la liste des sites que ses auteurs savent en faux positif (ils sont retirés de la recherche). Contre-vérification automatique (désactivable dans la fiche de l'add-on) : après une recherche, Sherlock est relancé une fois sur les seuls sites qui ont répondu « trouvé », avec un pseudonyme aléatoire qui n'existe pas, pour écarter les sites qui « trouvent » n'importe quoi — soit une requête de plus par site concerné, et les deux requêtes vers GitHub une seconde fois. Les sites contactés voient et peuvent journaliser ces requêtes ; certains interdisent la collecte automatisée dans leurs conditions d'utilisation. Taux de faux positifs élevé : un profil « trouvé » peut ne pas exister ou appartenir à un homonyme, vérifiez chacun avant toute conclusion, et ne traitez les données personnelles que dans un cadre légal (RGPD). Outil tiers (licence MIT) installé depuis PyPI sur votre poste ; COSINT ne le redistribue pas.",
    en: 'Sherlock sends the searched username to about 400 public websites, directly from your IP address, and also contacts GitHub at every launch: api.github.com to check its version, raw.githubusercontent.com to download the list of sites its authors know to give false positives (they are left out of the search). Automatic counter-check (can be switched off on the add-on card): after a search, Sherlock is run once more on only the sites that answered "found", with a random username that does not exist, to rule out sites that "find" anything — that is one more request per such site, and the two GitHub requests a second time. The contacted sites see and may log these requests; some forbid automated collection in their terms of use. High false-positive rate: a "found" profile may not exist or may belong to someone else with the same username, so verify each one before drawing conclusions, and only process personal data within a lawful framework (GDPR). Third-party tool (MIT licence) installed from PyPI on your machine; COSINT does not redistribute it.',
    pl: 'Sherlock wysyła szukaną nazwę użytkownika do około 400 publicznych serwisów, bezpośrednio z Twojego adresu IP, a przy każdym uruchomieniu łączy się też z GitHubem: z api.github.com, aby sprawdzić swoją wersję, oraz z raw.githubusercontent.com, aby pobrać listę serwisów, o których autorzy wiedzą, że dają fałszywe trafienia (są pomijane w wyszukiwaniu). Automatyczna kontrweryfikacja (można ją wyłączyć na karcie dodatku): po wyszukiwaniu Sherlock jest uruchamiany jeszcze raz, tylko dla serwisów, które odpowiedziały „znaleziono”, z losową nazwą użytkownika, która nie istnieje, aby odrzucić serwisy „znajdujące” cokolwiek — czyli jedno dodatkowe zapytanie na każdy taki serwis oraz drugi raz oba zapytania do GitHuba. Odpytywane serwisy widzą te zapytania i mogą je rejestrować; niektóre zabraniają automatycznego pozyskiwania danych w swoich regulaminach. Wysoki odsetek fałszywych trafień: „znaleziony” profil może nie istnieć lub należeć do innej osoby o tej samej nazwie, więc sprawdź każdy przed wyciągnięciem wniosków i przetwarzaj dane osobowe wyłącznie zgodnie z prawem (RODO). Narzędzie zewnętrzne (licencja MIT) instalowane z PyPI na Twoim komputerze; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 140,
  notes:
    'Lock generated with `--no-emit-package stem`: stem (Tor controller) is still a declared dependency of sherlock-project 0.16.2 but is never imported (Tor support was removed upstream; verified by listing every import of the wheel), and stem publishes NO wheel, only an sdist whose setup.py would run at install time. Excluding it keeps onlyBinary: true (pip runs with --no-deps, so the missing declared dependency is not checked). numpy/pandas/openpyxl are pulled by the unused --xlsx export but are imported unconditionally, so they stay. Live run 2026-11-09 on "torvalds": exit 0, 73 s, 128 claimed rows.'
}
