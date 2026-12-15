// v2.0 — Add-on « dnstwist » (domaines sosies / typosquatting).
//
// Vérifié sur la source amont 20250130 (dnstwist.py, argparse l. 1251-1277) :
//  - --registered : seules les variantes ENREGISTRÉES (au moins un enregistrement DNS) ;
//  - --format json : un tableau JSON sur stdout (aucun -o : rien n'est écrit sur disque) ;
//  - --threads 8 : requêtes DNS parallèles bornées (défaut amont = cpu + 4, ≤ 32) ;
//  - « -- » avant la cible (argparse) ;
//  - JAMAIS -b/--banners (HTTP/SMTP vers les sosies), -m/--mxcheck (SMTP),
//    -p/--phash, --screenshots, --lsh (récupération de pages web), -w/--whois,
//    -g/--geoip : sans ces options, dnstwist ne fait QUE des requêtes DNS
//    (dnspython, résolveur système) — ni le domaine visé ni les sosies ne sont
//    contactés en HTTP/SMTP.
// Verrou : dnstwist (aucune dépendance obligatoire) + dnspython (enregistrements
// NS/MX ; sans lui dnstwist se limite à getaddrinfo). Roues py3-none-any uniquement :
// installation réelle vérifiée sous Python 3.14 (Windows x64) avec
// --require-hashes --no-deps --only-binary=:all:.
// Essai réel : `-- example.com` → code 0 en ~194 s, 114 entrées (113 sosies).
import type { AddonCatalogEntry } from '../types'

export const dnstwist: AddonCatalogEntry = {
  id: 'dnstwist',
  slug: 'addon_dnstwist',
  name: 'dnstwist',
  version: '20250130',
  repo: 'https://github.com/elceef/dnstwist',
  license: 'Apache-2.0',
  install: {
    type: 'pip',
    distribution: 'dnstwist',
    requirement: 'dnstwist==20250130',
    lockFile: 'dnstwist.txt',
    lockSha256: 'c852b83378c47d4c905f7adcfa33ac70abe9598d370802021fa4d9c88d851eef',
    // Verrou vérifié jusqu'à cp314 : borné tant que la 3.15 n'a pas été essayée (D18).
    python: { min: [3, 11], maxExclusive: [3, 15] },
    onlyBinary: true,
    entry: { module: 'dnstwist' }
  },
  input: 'text',
  inputs: ['domain'],
  targetRule: 'domain',
  targetEndOfOptions: true,
  argv: ['--registered', '--format', 'json', '--threads', '8', '--', '{target}'],
  output: { parser: 'dnstwist', files: [] },
  // Sortie écrite seulement à la fin : un dépassement perd tout → marge maximale.
  timeoutMs: 600_000,
  maxFindings: 150,
  risk: 'passive',
  opsecNotice: true,
  contacts: {
    fr: 'Votre résolveur DNS et les serveurs DNS des variantes du domaine',
    en: 'Your DNS resolver and the DNS servers of the domain variants',
    pl: 'Twój resolver DNS i serwery DNS wariantów domeny'
  },
  notice: {
    fr: "dnstwist génère plusieurs milliers de variantes du domaine recherché (fautes de frappe, homoglyphes, changement d'extension…) et les résout par DNS pour repérer celles qui sont enregistrées (domaines sosies, typosquatting, hameçonnage possible). Seules des requêtes DNS sont faites, via votre résolveur : aucune page web ni aucun serveur de messagerie n'est contacté. Un domaine sosie n'est pas forcément malveillant ni lié à la cible : à vérifier. N'ouvrez pas ces domaines sans précaution. Outil tiers (licence Apache-2.0) installé depuis PyPI sur votre poste, avec des empreintes vérifiées ; COSINT ne le redistribue pas.",
    en: 'dnstwist generates several thousand variants of the searched domain (typos, homoglyphs, TLD swaps…) and resolves them through DNS to spot registered ones (lookalike domains, typosquatting, possible phishing). Only DNS queries are made, through your resolver: no web page or mail server is contacted. A lookalike domain is not necessarily malicious or related to the target: check before concluding. Do not open these domains without precautions. Third-party tool (Apache-2.0 licence) installed from PyPI on your machine with verified hashes; COSINT does not redistribute it.',
    pl: 'dnstwist generuje kilka tysięcy wariantów szukanej domeny (literówki, homoglify, zmiana rozszerzenia…) i rozwiązuje je przez DNS, aby wykryć zarejestrowane (domeny łudząco podobne, typosquatting, możliwy phishing). Wykonywane są wyłącznie zapytania DNS przez Twój resolver: żadna strona WWW ani serwer poczty nie są odpytywane. Podobna domena nie musi być złośliwa ani powiązana z celem: sprawdź przed wyciągnięciem wniosków. Nie otwieraj tych domen bez zachowania ostrożności. Narzędzie zewnętrzne (licencja Apache-2.0) instalowane z PyPI na Twoim komputerze ze sprawdzonymi skrótami; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 15
}
