// v2.0 — Add-on « subfinder » (sous-domaines par sources passives ; binaire Go).
//
// Vérifié sur la source amont v2.17.0 (pkg/runner/options.go, outputter.go) :
//  - -d (StringSlice « normalized » : une virgule séparerait plusieurs domaines — la
//    règle 'domain' n'en laisse passer aucune ; jamais un fichier) ;
//  - -oJ = JSON Lines {host, input, source[, wildcard_certificate]} sur stdout
//    (aucun -o : rien n'est écrit sur disque) ; -silent = résultats seuls ;
//  - PASSIF uniquement : ni -active/-nW (résolution DNS des trouvailles), ni -oI,
//    ni -all, ni -recursive ; -duc coupe la vérification de mise à jour ;
//  - -timeout en secondes par source, -max-time en MINUTES (8 min < timeoutMs) ;
//  - configuration (config.yaml / provider-config.yaml) créée dans le HOME isolé
//    (userData/addons/subfinder/home) : vide, donc seules les sources SANS clé servent.
// Assets et sha256 : release officielle v2.17.0, empreintes du fichier
// subfinder_2.17.0_checksums.txt, recontrôlées sur les fichiers téléchargés ; archives
// lues par parseZip (src/main/addonsCore.ts) : 3 entrées, aucune refusée.
import type { AddonCatalogEntry } from '../types'

export const subfinder: AddonCatalogEntry = {
  id: 'subfinder',
  slug: 'addon_subfinder',
  name: 'subfinder',
  version: '2.17.0',
  repo: 'https://github.com/projectdiscovery/subfinder',
  license: 'MIT',
  install: {
    type: 'binary',
    assets: {
      'win32-x64': {
        url: 'https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_windows_amd64.zip',
        sha256: 'a3fd612928d591fb31c1e59a2e06055e364421ba32251e553073f5673a2d3103',
        archive: 'zip',
        exe: 'subfinder.exe'
      },
      'linux-x64': {
        url: 'https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_linux_amd64.zip',
        sha256: 'a39c3e5c7a26ef3c430915c4d6cbf7716a00f26769a75e9405aba796142eba37',
        archive: 'zip',
        exe: 'subfinder'
      }
    },
    // Archives ≈ 10,3 Mo, exécutable extrait ≈ 31 Mo.
    maxDownloadBytes: 32 * 1024 * 1024,
    maxExtractedBytes: 96 * 1024 * 1024,
    smokeArgv: ['-version', '-duc']
  },
  input: 'text',
  inputs: ['domain'],
  targetRule: 'domain',
  // Le paquet goflags prend la valeur suivante telle quelle ; la règle « domain »
  // refuse déjà toute cible commençant par « - » (et toute virgule).
  targetEndOfOptions: false,
  argv: ['-silent', '-oJ', '-nc', '-duc', '-timeout', '30', '-max-time', '8', '-d', '{target}'],
  output: { parser: 'subfinder', files: [] },
  timeoutMs: 600_000,
  maxFindings: 300,
  risk: 'passive',
  opsecNotice: true,
  contacts: {
    fr: 'Sources passives publiques sans clé (journaux Certificate Transparency, archives DNS…)',
    en: 'Keyless public passive sources (Certificate Transparency logs, DNS archives…)',
    pl: 'Publiczne źródła pasywne bez klucza (logi Certificate Transparency, archiwa DNS…)'
  },
  notice: {
    fr: "subfinder recense les sous-domaines du domaine recherché en interrogeant des sources passives publiques (journaux Certificate Transparency, archives DNS passives…). Le domaine visé n'est pas contacté et les sous-domaines trouvés ne sont pas résolus, mais ces services tiers voient le domaine recherché et votre adresse IP. Aucune clé d'API n'est utilisée ni lue. Les résultats peuvent être anciens ou incomplets : à vérifier avant toute conclusion. Respectez les conditions d'utilisation de ces services et le cadre légal de votre enquête. Outil tiers (licence MIT), binaire officiel téléchargé depuis GitHub et vérifié par empreinte SHA-256 ; COSINT ne le redistribue pas.",
    en: 'subfinder lists subdomains of the searched domain by querying public passive sources (Certificate Transparency logs, passive DNS archives…). The target domain is not contacted and the subdomains found are not resolved, but these third-party services see the searched domain and your IP address. No API key is used or read. Results may be outdated or incomplete: check them before drawing conclusions. Respect these services’ terms of use and the legal framework of your investigation. Third-party tool (MIT licence), official binary downloaded from GitHub and checked by SHA-256 hash; COSINT does not redistribute it.',
    pl: 'subfinder wyszukuje subdomeny szukanej domeny, odpytując publiczne źródła pasywne (logi Certificate Transparency, pasywne archiwa DNS…). Domena docelowa nie jest odpytywana, a znalezione subdomeny nie są rozwiązywane, ale te zewnętrzne usługi widzą szukaną domenę i Twój adres IP. Żaden klucz API nie jest używany ani odczytywany. Wyniki mogą być nieaktualne lub niepełne: sprawdź je przed wyciągnięciem wniosków. Przestrzegaj warunków korzystania z tych usług i ram prawnych swojego dochodzenia. Narzędzie zewnętrzne (licencja MIT), oficjalny plik binarny pobrany z GitHub i sprawdzony skrótem SHA-256; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 31,
  notes:
    'Passive only (no -active/-nW/-oI/-all/-recursive). Flags verified against v2.17.0 source; ' +
    'the binary could not be executed in the authoring sandbox, so the parser fixture is built from ' +
    'the upstream JSON schema (jsonSourceResult) rather than a live run.'
}
