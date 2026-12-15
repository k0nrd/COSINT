# ipwho.is — géolocalisation et hébergeur d’une IP

> Module du Market COSINT — kind `domain`, cible `domain`, scope `ipwho.is`
> et `dns.google`, tier `local`. Proposé sur les entités `ip` et
> `domain_name` (`market.json`).

## 1. Ce que fait le module

Donne le pays, la ville approximative et le fournisseur d’accès ou hébergeur
d’une adresse IP, via le point d’accès gratuit et sans clé de ipwho.is
(`GET https://ipwho.is/<adresse>`).

| Cible | Requêtes |
|---|---|
| adresse IP (v4 ou v6, crochets acceptés) | 1 : ipwho.is |
| nom d’hôte ou URL | 1 ou 2 vers `dns.google` (`A`, puis `AAAA` si aucun `A` public), puis 1 vers ipwho.is |

Le moteur ne valide pas les valeurs : le module le fait lui-même.

- Une URL est réduite à son hôte ; si cet hôte est une adresse IP, aucune
  requête DNS n’est faite.
- Une adresse **non publique** (privée, de bouclage, lien local, CGNAT,
  multidiffusion, réservée, de documentation) n’est jamais envoyée au
  service : zéro requête, zéro résultat. Le test s’appuie sur les propriétés
  du module standard `ipaddress`, sans plage écrite en dur.
- Une valeur inexploitable (vide, plus de 500 caractères, espaces, adresse
  e-mail, nom d’hôte invalide) donne zéro résultat sans aucune requête.
  `accepts_target` permet au moteur de l’écarter hors ligne.
- Une adresse mal écrite (forme courte, zéro de tête, entier ou notation
  hexadécimale : dernier label purement numérique) n’est pas traitée comme
  un nom d’hôte : zéro requête, elle n’est envoyée ni au résolveur ni au
  service. Des chiffres de pleine chasse sont ramenés à l’adresse littérale
  correspondante, soumise au même contrôle d’adresse publique.
- Les caractères non imprimables (contrôle, inversion du sens d’écriture,
  largeur nulle) sont retirés des valeurs renvoyées par le service.
- Pour un nom d’hôte, seule la première adresse publique est géolocalisée
  (une requête ipwho.is par recherche, le quota étant journalier).
- Une réponse qui ne porte pas sur l’adresse demandée est écartée
  (`Degraded`) : sans adresse dans le chemin, le service décrirait
  l’appelant.

## 2. Données extraites

| `Finding.field` | Origine | Exemple | Confiance | Sur le tableau |
|---|---|---|---|---|
| `ip_address` | réponse DNS (cible = nom d’hôte seulement) | adresse résolue | 0.95 | entité IP |
| `country` | `country_code` (code ISO, même forme que `rdap_ip` : un seul nœud pays ; à défaut le nom) | `US` | 0.80 | entité pays |
| `country_name` | `country` | `United States` | 0.80 | détail |
| `approx_location` | `city` + `region`, suffixe `(approx.)` | `San Jose, California (approx.)` | 0.50 | détail (jamais une entité lieu : la géolocalisation est indicative) |
| `company` | `connection.org`, à défaut `connection.isp` | `Google LLC` | 0.80 | entité société |
| `isp` | `connection.isp` s’il diffère de `org` | — | 0.80 | détail |
| `asn` | `connection.asn` | `AS15169` | 0.90 | détail |
| `domain` | `connection.domain` (nom public valide, 1 au plus) | `google.com` | 0.70 | entité domaine |
| `coordinates` | `latitude`, `longitude` (4 décimales), suffixe `(approx.)` | `37.3394, -121.8950 (approx.)` | 0.50 | détail |
| `timezone` | `timezone.id` | `America/Los_Angeles` | 0.70 | détail |

Une recherche crée donc au plus quatre entités (pays, lieu, société,
domaine de l’opérateur), cinq quand la cible est un nom d’hôte ; le reste
est du texte sur la fiche. Le code postal, le continent, la capitale, le
drapeau et l’indicatif téléphonique renvoyés par le service ne sont pas
repris.

La géolocalisation par IP est **indicative** : lors des essais du projet, la
ville donnée pour une même adresse différait de deux autres sources. D’où la
confiance basse et le suffixe `(approx.)` sur le lieu et les coordonnées.

## 3. Statuts

| Réponse | Résultat |
|---|---|
| ipwho.is 200, `success: true` | findings |
| ipwho.is 200, `success: false` (`Reserved range`, `Invalid IP address`) | aucun finding |
| ipwho.is 429, ou `success: false` avec un message de quota | `Blocked` (`rate_limit`), sans nouvel essai |
| ipwho.is 400 / 404 / 414 | aucun finding |
| DNS `Status` 3 (NXDOMAIN), ou aucune adresse publique | aucun finding |
| DNS autre rcode (SERVFAIL…) | `Degraded` |
| DNS 429 | `TransientError` (`Retry-After`, 60 s par défaut) |
| HTTP 5xx, ou autre statut inattendu | `TransientError` |
| page de blocage (403, challenge) | `Blocked` |
| JSON invalide, champ `success` ou `Status` absent | `Degraded` |

`probe()` ne fait aucune requête.

## 4. Limites

- Quota gratuit : 1 000 requêtes par jour **par adresse IP cliente** ; sur
  une adresse partagée (bureau, VPN), il est commun à tous les utilisateurs.
- Vue d’un seul fournisseur de géolocalisation ; aucune vérification
  croisée.
- Pour un nom d’hôte derrière un CDN, le résultat décrit le CDN, pas
  l’hébergeur d’origine.
- La réponse au quota dépassé (429) est décrite par la documentation du
  service mais n’a pas été observée ; la variante « 200 avec message de
  quota » est une précaution non documentée.

## 5. Exemple

```bash
python -m cli.cosint lookup --target=example.org --kind domain --modules ipwhois_geo --modules-dir market --format json
```

## 6. Source, légal, développement

- Documentation et conditions : <https://ipwhois.io/documentation> ; voir
  `LEGAL.md` (FR/EN), qui précise ce qui a été relu et ce qui ne l’a pas été.

```bash
python -m cli.cosint module lint market/ipwhois_geo --format json
python -m cli.cosint module probe market/ipwhois_geo
python -m pytest -q -p no:cacheprovider market/ipwhois_geo
```

Fixtures (`fixtures/`), dérivées de l’échantillon réel du projet (adresse
d’un résolveur DNS public, aucune donnée personnelle) :

- sondes du gate, où toutes les requêtes reçoivent le même corps — d’où des
  objets composites réponse DNS + réponse ipwho.is : `hit.json`, `miss.json`
  (+ `miss.meta.json`, statut 200), `blocked.html` (page de challenge
  synthétique, statut 403) ;
- réponses ipwho.is seules : `ipwho_hit.json`, `ipwho_miss.json`
  (échantillons réels), `ipwho_hit_v6.json`, `ipwho_other_ip.json`,
  `ipwho_sparse.json`, `ipwho_distinct.json`, `ipwho_quota.json` (429
  documenté, synthétique), `ipwho_soft_quota.json` (synthétiques) ;
- réponses DNS seules (synthétiques, nom `cosint-probe.example`) :
  `doh_a.json`, `doh_aaaa.json`, `doh_private.json`, `doh_empty.json`,
  `doh_nxdomain.json`, `doh_servfail.json` ;
- erreurs : `malformed.txt`, `upstream_502.html`, `rate_limit.json`,
  `not_found.json` (404), `unexpected_418.json` (statut inattendu),
  `no_marker.json` (JSON sans `success` ni `Status`),
  `ipwho_control_chars.json` (caractères non imprimables), tous synthétiques.

Contact / retrait : dépôt du projet, <https://github.com/k0nrd/COSINT>.
