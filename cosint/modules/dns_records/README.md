# DNS Records (Google Public DNS JSON)

> Module par défaut COSINT 2.0 — kind `domain`, cibles `domain` et `email`,
> scope `dns.google`, tier `bundled`. Version 1.1.0 : absorbe l'ancien module
> du Market « DNS avancé — CAA, DNSSEC, SOA, PTR », supprimé.

## 1. Ce que fait le module

Lit les enregistrements DNS publics d'un domaine via l'API JSON documentée de
Google Public DNS (`GET https://dns.google/resolve?name=<d>&type=<T>`), sans
clé, l'une après l'autre (annulation vérifiée entre chaque requête) :

| Cible | Requêtes |
|---|---|
| domaine | la base : `A`, `AAAA`, `MX`, `NS`, `TXT`, puis `_dmarc.<d>` `TXT` (6) ; puis les enregistrements en plus : `CAA`, `SOA`, `DS`, `HTTPS`, `TXT` sur `_mta-sts.<d>`, `_smtp._tls.<d>` et `default._bimi.<d>` (7) ; enfin `PTR` du nom inverse de deux adresses publiques au plus, prises des réponses `A` de la base (pas de 2ᵉ requête `A`). Soit 13 à 15 requêtes |
| e-mail | seul le domaine après `@` : `MX`, `TXT`, `_dmarc.<d>` `TXT` (3), jamais les enregistrements en plus |
| adresse e-mail saisie dans une fiche domaine (`x@d`, `mailto:x@d`) | la base seule sur `d` (6), comme en 1.0.0, jamais les enregistrements en plus |
| adresse IP seule | aucune requête |

Les enregistrements en plus ne sont demandés que si la base n'a pas conclu
que le domaine n'existe pas : un NXDOMAIN ou un refus du résolveur
(HTTP 400/404) sur une requête de la base arrête tout (une seule requête pour
un domaine inexistant). Un nom préfixé de plus de 253 caractères n'est pas
demandé.

Normalisation de la cible (spec §0.7) : une URL (`https://www.Exemple.fr/x`)
est réduite à son hôte, `www.` initial retiré, minuscules, encodage IDNA
(`bücher.de` → `xn--bcher-kva.de`). Un e-mail est réduit à son domaine ; une
valeur de type domaine qui contient un `@` sans `://` aussi, mais elle ne
reçoit alors que la base (voir le tableau). Ne déclenchent **aucune
requête** : un nom invalide, une adresse IP littérale (v4, v6, entre
crochets, avec zone ou dans une URL) et, pour une cible domaine seulement,
une valeur de plus de 2048 caractères ou un nom dont la dernière étiquette
est numérique (`127.1`, `example.123`). Une cible e-mail garde la
normalisation de la 1.0.0 (`x@127.1` interroge `127.1`). En 1.0.0, une
adresse v6 nue (`2606:4700::1111`) partait vers `dns.google` sous le nom
`2606`.

## 2. Données extraites

Seules les réponses dont le `type` correspond au type demandé sont gardées
(les CNAME de chaîne, type 5, sont ignorés). Point final et guillemets TXT
retirés. Plafond de la base : 20 findings par type d'enregistrement.

| `Finding.field` | Origine | Exemple | Confiance |
|---|---|---|---|
| `ip_address` | A / AAAA | `140.82.121.4` | 0.95 |
| `mx_host` | MX (hôte après la priorité) | `github-com.mail.protection.outlook.com` | 0.95 |
| `mail_provider` | motif MX ou `include:`/`redirect=` SPF | `Microsoft 365` | 0.85 |
| `accepts_mail` | `true` si MX présent ; `false` si MX nul `0 .` (RFC 7505) ou NXDOMAIN sur une cible e-mail | `true` | 0.95 |
| `nameserver` | NS ; et serveur maître du SOA (`mname`) s'il n'est pas déjà parmi les NS | `ns-520.awsdns-01.net` | 0.95 |
| `spf` | TXT commençant par `v=spf1` | `v=spf1 ip4:… ~all` | 0.95 |
| `dmarc` | `_dmarc` TXT commençant par `v=DMARC1` | `v=DMARC1; p=quarantine; …` | 0.95 |
| `email` | adresses `mailto:` de `rua=`/`ruf=` du DMARC | `dmarc@github.com` | 0.80 |
| `dns_record` | autres TXT : `TXT <service>: <80 premiers caractères>` ; tous les CAA regroupés en une ligne | `TXT facebook: facebook-domain-verification=…`, `CAA issue: letsencrypt.org, pki.goog \| issuewild: none` | 0.90 (TXT), 0.95 (CAA) |
| `soa_serial` | numéro de série du SOA | `2026110901` | 0.95 |
| `dnssec` | `signed` si un DS existe et que le résolveur a validé la réponse (`AD`) ; `ds_published_unvalidated` si un DS existe sans validation | `signed` | 0.95 / 0.8 |
| `https_record` | premier enregistrement HTTPS, sans `ech`, `ipv4hint` ni `ipv6hint` | `1 . alpn=h3,h2` | 0.9 |
| `mta_sts` | TXT `v=STSv1` de `_mta-sts` | `v=STSv1; id=20261109T000000` | 0.95 |
| `tls_rpt` | TXT `v=TLSRPTv1` de `_smtp._tls`, destinataires réduits à leur domaine | `v=TLSRPTv1; rua: mailto:exemple.org` | 0.95 |
| `bimi` | TXT `v=BIMI1` de `default._bimi` | `v=BIMI1; l=https://exemple.org/logo.svg` | 0.95 |
| `domain` | nom inverse (PTR) d'une adresse du domaine, différent du domaine demandé ; trois au plus | `one.one.one.one` | 0.9 |

Les enregistrements en plus visent peu d'éléments : au plus un finding par
champ, sauf `domain` (trois au plus) ; six autorités au plus par étiquette
CAA. `none` dans la ligne CAA signifie que l'étiquette interdit toute émission
(valeur `;`). Un domaine sans DS ne produit aucun finding `dnssec` : l'absence
de signature n'est pas affirmée.

Fournisseurs reconnus — MX : `*.mail.protection.outlook.com` (Microsoft 365),
`*.google.com` / `*.googlemail.com` (Google Workspace), `*.mx.cloudflare.net`
(Cloudflare Email Routing), `*.protonmail.ch` (Proton), `*.ovh.net` (OVH),
`*.zoho.*` (Zoho), `*.icloud.com` (iCloud). SPF (hôte exact) :
`spf.protection.outlook.com`, `_spf.google.com`, `_spf.mx.cloudflare.net`,
`_spf.protonmail.ch`, `mx.ovh.com`, `zoho.com`/`zoho.eu`/`zohomail.com`,
`icloud.com`. Les inclusions génériques (ex. `_netblocks.google.com`) ne
désignent pas un fournisseur.

Service d'un TXT : `MS=` → `microsoft` ; une clé contenant `verification` ou
`verify` → premier segment (`google-site-verification` → `google`) ; sinon
`other`.

### Jamais renvoyé

Dans les enregistrements en plus : le contact du SOA (`rname`), les CAA
`iodef`, la partie locale des adresses `rua` de TLS-RPT. Toute boîte aux
lettres présente dans une valeur émise (paramètre d'un CAA, politique TXT)
est remplacée par `[masked]`. Les indications d'adresse de l'enregistrement
HTTPS ne sont pas renvoyées (les adresses viennent de `A`/`AAAA`).

**Différence voulue** : les adresses de rapport DMARC (`rua`/`ruf`) de la
base, elles, sont renvoyées en clair (champ `email`), comme en 1.0.0 : ce sont
des adresses publiées par le domaine, en général des adresses de rôle.

## 3. Statuts

| Réponse | Requêtes de la base | Requêtes en plus (CAA, SOA, DS, HTTPS, politiques, PTR) |
|---|---|---|
| JSON `Status` 0 | findings | findings (aucun si le type est absent) |
| `Status` 3 (NXDOMAIN) | e-mail : `accepts_mail=false` seul ; domaine : arrêt, rien. Sur `_dmarc` : simplement pas de DMARC | rien à lire, on continue (politique absente, pas de nom inverse : courant) |
| `Status` 2 (SERVFAIL) ou autre rcode | `Degraded` | CAA, SOA, DS, HTTPS : échec noté, on continue ; `Degraded` à la fin, résultats gardés. Politiques TXT et PTR : seulement journalisé (`dns_records_side_rcode`), pas un échec — zone mal déléguée, courant pour une zone inverse d'hébergeur ; un module lancé par défaut ne dit pas « résultat partiel » pour si peu (règle de l'ex-module « DNS avancé ») |
| HTTP 400 (nom refusé) / 404 | arrêt, aucun finding (sur `_dmarc` : on continue) | aucun finding pour cette requête, on continue (pas un échec) |
| HTTP 429 | `TransientError("rate_limit")` (`Retry-After`, 60 s par défaut), sans nouvel essai | idem, tout de suite ; les résultats déjà rendus restent |
| HTTP 5xx ou autre statut inattendu | `TransientError` | échec noté, on continue ; `Degraded` à la fin |
| page de blocage (403, challenge) | `Blocked` | `Blocked` tout de suite (même hôte : la suite serait refusée aussi) ; les résultats déjà rendus restent |
| JSON invalide | `Degraded` | échec noté, on continue ; `Degraded` à la fin |

Exception dans la base : sur une cible domaine, un échec de `_dmarc` (rcode,
HTTP 5xx ou inattendu, JSON illisible) est traité comme celui d'une requête
en plus (rcode compris, contrairement aux politiques) : noté, la lecture continue,
`Degraded` à la fin. Sur un e-mail, il lève tout de suite, comme en 1.0.0.

Le moteur garde les findings rendus avant une exception : un `Degraded` levé
à la fin d'une lecture incomplète n'efface rien. Son message nomme les
requêtes en échec (ex. `dns DMARC rcode 2, CAA rcode 2, PTR http 502 on exemple.org`).
Une erreur HTTP ou une réponse illisible sur une politique ou un PTR reste
notée : c'est une panne de la source, pas une zone mal déléguée.

`probe()` ne fait aucune requête (le budget de 1 req/s est réservé au lookup) ;
les erreurs réelles remontent de `run()`.

## 4. Limites

- Vue du résolveur Google uniquement (pas de requête directe aux serveurs
  faisant autorité, pas d'AXFR, pas de sous-domaines).
- Pas d'en-têtes personnalisés possibles (§0.1) : d'où `dns.google/resolve`
  plutôt que Cloudflare DoH.
- Le fournisseur e-mail est une déduction par motifs : un domaine `gmail.com`
  ressort comme « Google Workspace » (mêmes serveurs MX).
- Absence de MX sans NXDOMAIN : aucun `accepts_mail` (la livraison implicite
  via A/AAAA n'est pas évaluée).
- Les TXT au-delà de 20 sont tronqués (ex. github.com en publie 24).
- CAA, SOA et DS sont lus sur le nom demandé, sans remonter à la zone
  parente : sur un sous-domaine, ils sont souvent absents.
- Le nom inverse n'est demandé que pour les adresses IPv4 (`A`) publiques du
  domaine, deux au plus ; jamais pour une adresse IP saisie seule.
- Parmi les types ajoutés en 1.1.0, seul le PTR a été observé en réel ; le
  format texte des CAA et HTTPS suit la documentation. Une réponse en forme
  générique (`\# …`) est ignorée plutôt que mal interprétée.
- Un domaine coûte 13 à 15 requêtes à 1 requête/s (rafale 3) : compter une
  quinzaine de secondes. Délai par cible : 40 s.
- Sur le tableau, l'application limite le nombre d'entités `dns_record` par
  module (4) : au-delà, la ligne CAA, lue après les TXT, rejoint le champ
  texte qui regroupe le reste.

## 5. Exemple

```bash
python -m cli.cosint lookup --target=github.com --kind domain --modules dns_records --format json
```

Extrait (2026-11-09, types de la base) : `ip_address=140.82.121.4`,
`mx_host=github-com.mail.protection.outlook.com`, `mail_provider=Microsoft 365`,
`accepts_mail=true`, `nameserver=dns1.p08.nsone.net`, `spf=v=spf1 ip4:192.30.252.0/22 …`,
`dmarc=v=DMARC1; p=quarantine; …`, `email=dmarc@github.com`,
`dns_record=TXT facebook: facebook-domain-verification=…`.

## 6. Source, légal, développement

- Doc : <https://developers.google.com/speed/public-dns/docs/doh/json> ;
  CGU : <https://developers.google.com/speed/public-dns/terms> (non relues,
  ni pour la 1.0.0 ni pour les types ajoutés en 1.1.0 : aucune date de
  lecture notée, voir `LEGAL.md`) ;
  robots.txt de `dns.google` : 404 (autorisé), vérifié le 2026-11-09.
- Voir `LEGAL.md` (FR/EN), dont « Ce qui quitte le poste ».

```bash
python -m cli.cosint module lint modules/dns_records --format json
python -m cli.cosint module probe dns_records
python -m pytest -q -p no:cacheprovider modules/dns_records/tests
```

Tests : `tests/test_dns_records.py` (base, cibles, manifeste, sondes) et
`tests/test_dns_records_extra.py` (enregistrements en plus, repris de
l'ancien module « DNS avancé », avec un harness qui sert une réponse par nom
et type).

Fixtures (`fixtures/`) :

- base : `hit.json` (composite réel github.com, une réponse par type filtrée
  par le module), `miss.json` (NXDOMAIN, HTTP 200), `soft_404.json`
  (`Status` 0 sans `Answer`), `blocked.html` (challenge), `servfail.json`,
  `malformed.txt`, `nullmx.json`, `google_mx.json`, `many.json`,
  `bad_request.html`, `upstream_502.meta.json` ;
- enregistrements en plus (repris de l'ancien module) : `extra_hit.json`
  (ex-`hit.json`, composite synthétique), `edge.json` (formes génériques,
  `iodef`, DS non validé), `mailbox_params.json` (boîtes dans un CAA et une
  politique, nom inverse coupé par un saut de ligne), `many_a.json` (plafond
  de deux adresses), `many_ptr.json` (plafond de trois noms), `ptr_hit.json`,
  `ptr_miss.json`, `not_found.meta.json`. Seule la réponse PTR de
  `one.one.one.one` vient d'une réponse réelle ; tous les autres noms,
  adresses et boîtes de ces fixtures sont synthétiques.

Contact / retrait : COSINT (https://github.com/k0nrd/COSINT).
