// v2.0 — Add-on « theharvester » (sous-domaines, e-mails, IP d'un domaine).
//
// Sources PASSIVES uniquement, sans clé d'API. Python ≥ 3.14 (décision projet ; l'amont
// 4.11.1 — dernière version publiée, 2026-06-03 — déclare requires-python >= 3.12).
//
// Installation (vérifiée sous CPython 3.14, Windows x64) :
//  theHarvester n'est PAS publié sur PyPI (le nom « theHarvester » y porte un paquet
//  0.0.1 sans rapport — à ne JAMAIS installer). L'amont ne publie que l'archive de
//  l'étiquette GitHub → `install.source` (archive épinglée par sha256, vérifiée par le
//  main AVANT usage, puis revérifiée par pip --require-hashes) :
//    1. `setuptools` (roue hachée du verrou) — backend de l'exception sdist ;
//    2. verrou theharvester.txt : roues seulement, SAUF `shodan==1.31.0` (dépendance
//       amont publiée UNIQUEMENT en sdist, empreinte PyPI dans le verrou) construit
//       avec --no-binary=shodan --no-build-isolation ; le verrou installe aussi
//       flit-core (backend de theHarvester, pyproject : flit_core >=3.11,<4) ;
//    3. archive source : pip install --require-hashes --no-deps --no-index
//       --no-build-isolation -r « theHarvester @ file:///… --hash=sha256:… ».
//  Contrôle : importlib.metadata.version('theHarvester') == '4.11.1' (flit lit
//  theHarvester/__init__.py : __version__ = '4.11.1').
//
// Point d'entrée vérifié (pyproject [project.scripts]) :
//  theHarvester = "theHarvester.theHarvester:main" (pose la boucle winloop/uvloop puis
//  asyncio.run(__main__.entry_point())) — pas de __main__ exécutable seul.
//
// Options vérifiées sur la source 4.11.1 (theHarvester/__main__.py, lib/core.py) :
//  - -q : pas d'avertissements de clés manquantes (api-keys.yaml reste lu par
//    certaines sources, ex. hackertarget : d'où le fichier fixe sans clé) ;
//  - -b : sources sans clé seulement. crtsh, certspotter, otx, rapiddns,
//    subdomaincenter, thc n'ont pas de clé ; hackertarget fonctionne sans clé (il en
//    ajoute une seulement si une clé est configurée — api-keys.yaml FIXE sans clé, voir
//    « Données locales »). urlscan est
//    EXCLU (TypeError sans clé en 4.11.1, constaté) ; les moteurs de recherche (baidu,
//    duckduckgo, yahoo…) sont exclus (aspiration de pages de résultats, conditions
//    d'utilisation) ;
//  - -l 200 : plafond par source paginée ;
//  - -f report : « report.xml » + « report.json » dans le cwd (= {outDir}) ; le nom
//    relatif est assaini par l'amont (sanitize_filename). Pas de .jsonl en 4.11.1 ;
//  - JAMAIS -r/-n/-c (DNS sur la cible), -t (prise de contrôle), -a/-w (balayage d'API),
//    -s/--screenshot (Shodan / navigateur), -p (proxies), -e.
//  Sans -r, les hôtes ne sont pas résolus (json « hosts » = liste brute, parfois
//  « hôte:ip » quand la SOURCE fournit l'adresse).
//
// Données locales (HOME) — vérifié sur la source 4.11.1 :
//  - lib/stash.py : db_path = ~/.local/share/theHarvester ; CHAQUE exécution y ajoute le
//    domaine cherché et tous les hôtes/IP/e-mails trouvés (stash.sqlite, jamais purgé) →
//    `ephemeralHome` : HOME neuf par exécution, supprimé avec le dossier de travail ;
//  - lib/core.py : CONFIG_DIRS = [~/.theHarvester, /etc/theHarvester/,
//    /usr/local/etc/theHarvester/], premier fichier trouvé retenu. Sous Windows,
//    « /etc/… » se résout à la racine du lecteur (C:\etc\theHarvester, créable par tout
//    compte local) ; sous Linux, un paquet de distribution peut fournir
//    /etc/theHarvester/api-keys.yaml. SearchHackerTarget lit TOUJOURS sa clé (même -q)
//    et AsyncFetcher lit proxies.yaml → `homeFiles` : api-keys.yaml (toutes les clés
//    vides, mêmes fournisseurs que Core._API_KEY_FIELDS) et proxies.yaml (listes vides)
//    écrits dans ~/.theHarvester AVANT chaque exécution : /etc et C:\etc ne sont jamais lus.
import type { AddonCatalogEntry } from '../types'

/** Fournisseurs et champs de Core._API_KEY_FIELDS (4.11.1) : tous laissés vides. */
const THEHARVESTER_KEY_FIELDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['bevigil', ['key']],
  ['bitbucket', ['key']],
  ['brave', ['key']],
  ['bufferoverun', ['key']],
  ['builtwith', ['key']],
  ['censys', ['id', 'secret']],
  ['criminalip', ['key']],
  ['dehashed', ['key']],
  ['dnsdumpster', ['key']],
  ['dymo', ['key']],
  ['fofa', ['key', 'email']],
  ['fullhunt', ['key']],
  ['github', ['key']],
  ['hackertarget', ['key']],
  ['haveibeenpwned', ['key']],
  ['hunter', ['key']],
  ['hunterhow', ['key']],
  ['intelx', ['key']],
  ['leaklookup', ['key']],
  ['leakix', ['key']],
  ['mojeek', ['key']],
  ['netlas', ['key']],
  ['onyphe', ['key']],
  ['pentestTools', ['key']],
  ['projectDiscovery', ['key']],
  ['rocketreach', ['key']],
  ['securityscorecard', ['key']],
  ['securityTrails', ['key']],
  ['sherlockeye', ['key']],
  ['shodan', ['key']],
  ['tomba', ['key', 'secret']],
  ['venacus', ['key']],
  ['virustotal', ['key']],
  ['whoisxml', ['key']],
  ['windvane', ['key']],
  ['zoomeye', ['key']]
]

/** api-keys.yaml sans aucune clé (valeurs YAML nulles, comme le modèle amont data/api-keys.yaml). */
export const THEHARVESTER_API_KEYS_YAML =
  'apikeys:\n' +
  THEHARVESTER_KEY_FIELDS.map(([provider, fields]) => `  ${provider}:\n${fields.map((f) => `    ${f}:\n`).join('')}`).join('')

/** proxies.yaml sans aucun proxy (Core._proxy_urls → listes vides). */
export const THEHARVESTER_PROXIES_YAML = 'http: []\nsocks5: []\n'

export const theharvester: AddonCatalogEntry = {
  id: 'theharvester',
  slug: 'addon_theharvester',
  name: 'theHarvester',
  version: '4.11.1',
  repo: 'https://github.com/laramies/theHarvester',
  license: 'GPL-2.0-only',
  ephemeralHome: true,
  homeFiles: [
    { path: '.theHarvester/api-keys.yaml', text: THEHARVESTER_API_KEYS_YAML },
    { path: '.theHarvester/proxies.yaml', text: THEHARVESTER_PROXIES_YAML }
  ],
  install: {
    type: 'pip',
    distribution: 'theHarvester',
    requirement: 'theHarvester==4.11.1',
    lockFile: 'theharvester.txt',
    lockSha256: '3c11be1312f0a6a55b72fb1138577f20a5cd131d4710c4c4c72581d82f947b21',
    // Constructions depuis la source (shodan, theHarvester) : bornées à la version essayée.
    python: { min: [3, 14], maxExclusive: [3, 15] },
    onlyBinary: true,
    sdist: { packages: ['shodan'], buildRequires: ['setuptools'] },
    source: {
      url: 'https://codeload.github.com/laramies/theHarvester/tar.gz/refs/tags/4.11.1',
      sha256: '73a931f6e346972939203a82ae38fed24570b3137bfce5d1ae5517e8284df6df',
      maxBytes: 8 * 1024 * 1024,
      buildRequires: ['flit-core']
    },
    entry: { callable: { module: 'theHarvester.theHarvester', func: 'main' } }
  },
  input: 'text',
  inputs: ['domain'],
  targetRule: 'domain',
  // argparse accepterait « -- », mais -d attend sa valeur juste après ; la règle
  // « domain » refuse toute cible commençant par « - ».
  targetEndOfOptions: false,
  argv: [
    '-q',
    '-b',
    'crtsh,certspotter,hackertarget,otx,rapiddns,subdomaincenter,thc',
    '-l',
    '200',
    '-f',
    'report',
    '-d',
    '{target}'
  ],
  output: {
    parser: 'theharvester',
    files: [{ pattern: 'report.json', maxBytes: 8 * 1024 * 1024, maxFiles: 1 }]
  },
  timeoutMs: 480_000,
  maxFindings: 300,
  risk: 'passive',
  opsecNotice: true,
  contacts: {
    fr: 'Sources passives publiques sans clé (crt.sh, Cert Spotter, HackerTarget, AlienVault OTX, RapidDNS, Subdomain Center, THC)',
    en: 'Keyless public passive sources (crt.sh, Cert Spotter, HackerTarget, AlienVault OTX, RapidDNS, Subdomain Center, THC)',
    pl: 'Publiczne źródła pasywne bez klucza (crt.sh, Cert Spotter, HackerTarget, AlienVault OTX, RapidDNS, Subdomain Center, THC)'
  },
  notice: {
    fr: "theHarvester recense les sous-domaines, adresses IP et e-mails publics du domaine recherché en interrogeant uniquement des sources passives publiques sans clé (journaux de certificats, archives DNS passives…). Le domaine visé n'est pas contacté et les noms trouvés ne sont pas résolus, mais ces services tiers voient le domaine recherché et votre adresse IP. Les résultats peuvent être anciens, incomplets ou contenir des noms sans lien réel : à vérifier. Les e-mails éventuels sont des données personnelles (RGPD) : ne les conservez que si votre enquête le justifie. Outil tiers sous licence GPL-2.0, téléchargé et installé sur votre poste avec des empreintes vérifiées ; COSINT ne le redistribue pas.",
    en: 'theHarvester lists public subdomains, IP addresses and e-mail addresses of the searched domain by querying only keyless public passive sources (certificate logs, passive DNS archives…). The target domain is not contacted and the names found are not resolved, but these third-party services see the searched domain and your IP address. Results may be outdated, incomplete or include unrelated names: check them. Any e-mail addresses are personal data (GDPR): keep them only if your investigation justifies it. Third-party tool under the GPL-2.0 licence, downloaded and installed on your machine with verified hashes; COSINT does not redistribute it.',
    pl: 'theHarvester wyszukuje publiczne subdomeny, adresy IP i adresy e-mail szukanej domeny, odpytując wyłącznie publiczne źródła pasywne bez klucza (logi certyfikatów, pasywne archiwa DNS…). Domena docelowa nie jest odpytywana, a znalezione nazwy nie są rozwiązywane, ale te zewnętrzne usługi widzą szukaną domenę i Twój adres IP. Wyniki mogą być nieaktualne, niepełne lub zawierać niepowiązane nazwy: sprawdź je. Ewentualne adresy e-mail to dane osobowe (RODO): przechowuj je tylko wtedy, gdy uzasadnia to Twoje dochodzenie. Narzędzie zewnętrzne na licencji GPL-2.0, pobierane i instalowane na Twoim komputerze ze sprawdzonymi skrótami; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 210,
  notes:
    'Not on PyPI (PyPI "theHarvester" 0.0.1 is unrelated): installed from the hash-pinned GitHub tag archive (install.source, ' +
    'flit-core backend from the lock, --no-index --no-build-isolation --require-hashes). Its dependency shodan 1.31.0 has no wheel: ' +
    'nominative sdist exception (setuptools from the lock, --no-binary=shodan --no-build-isolation). Verified on CPython 3.14 (Windows x64).'
}
