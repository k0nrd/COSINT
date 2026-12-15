# Have I Been Pwned Breach Catalogue (`hibp_breach_catalog`)

> Module **bundled** — kind `breach`, cibles `breach` et `domain`, scope
> `haveibeenpwned.com`. Version 1.0.0.

## 1. Ce que fait le module

Il indique quelles fuites de données **publiquement connues** touchent une
organisation, à partir du catalogue public de Have I Been Pwned :

- **cible domaine** (`adobe.com`, `https://www.adobe.com/fr/`, `bücher.de`…) :
  `GET https://haveibeenpwned.com/api/v3/breaches?domain={domaine}` ;
- **cible nom de fuite** (`Adobe`, `Ashley Madison`, `Collection #1`…) :
  `GET https://haveibeenpwned.com/api/v3/breach/{Name}`.

Il ne fournit **jamais** d'identifiants, d'adresses ni de mots de passe, et ne
fait **aucune recherche par e-mail**.

## 2. Normalisation de la cible

- Valeur contenant un point ou `://` → traitée comme domaine : host extrait de
  l'URL, `www.` retiré, minuscules, encodage IDNA (`bücher.de` →
  `xn--bcher-kva.de`).
- Sinon → nom de fuite : espaces et ponctuation ASCII retirés
  (`Ashley Madison` → `AshleyMadison`), puis `^[A-Za-z0-9]{1,64}$` exigé.
- Valeur contenant `@` (e-mail) → refusée, **aucune requête** : la recherche
  par adresse exige une clé payante et réduire l'e-mail à son domaine serait
  trompeur.

## 3. Données extraites

Pour chaque fuite (au plus **25** par cible), `site = haveibeenpwned.com`,
`url = https://haveibeenpwned.com/Breach/{Name}` :

| `Finding.field` | Source JSON | Exemple | Confiance |
|---|---|---|---|
| `breach_name` | `Title` (`Name` à défaut) | `Adobe` | 0,95 (0,70 si non vérifiée ou fabriquée) |
| `domain` | `Domain` | `adobe.com` | 0,95 |
| `breach_date` | `BreachDate` | `2013-10-04` | 0,95 |
| `added_date` | `AddedDate` | `2013-12-04T00:00:00Z` | 0,95 |
| `pwn_count` | `PwnCount` | `152445165` | 0,95 |
| `data_classes` | `DataClasses` joints par `, ` | `Email addresses, Password hints, Passwords, Usernames` | 0,95 |
| `description` | `Description` sans HTML, 600 car. max | `In October 2013, 153 million Adobe accounts…` | 0,90 |
| `url` | liens `href` http(s) de la description | `http://www.troyhunt.com/2013/11/adobe-credentials-and-serious.html` | 0,70 |
| `avatar_url` | `LogoPath` (jamais téléchargé) | `https://logos.haveibeenpwned.com/Adobe.png` | 0,90 |

Les fuites `IsSensitive: true` sont ignorées. `data_classes` ne décrit que des
**catégories** (« Passwords »), jamais des valeurs.

## 4. Statuts

| Réponse HIBP | Résultat |
|---|---|
| 200 + liste/objet | findings |
| 200 `[]`, 404, 400 | aucun finding |
| 429 | `TransientError` (`Retry-After` ou 2 s) |
| 403, page Cloudflare, 401 | `Blocked` |
| 502 / 503 / 504 | `TransientError` |
| JSON invalide | `Degraded` |

## 5. Source, licence, limites

- Source : <https://haveibeenpwned.com/API/v3> (points d'accès gratuits).
  Données sous **CC BY 4.0**, créditées à haveibeenpwned.com.
- robots.txt vérifié le 2026-11-09 : les deux points d'accès sont autorisés.
- Débit : 0,5 req/s, rafale 1.
- Limites : seules les fuites **cataloguées** par HIBP apparaissent ; une
  organisation peut avoir subi des fuites non répertoriées. La recherche par
  domaine s'appuie sur le champ `Domain` déclaré par HIBP (une filiale ou un
  domaine secondaire peut ne rien renvoyer). Pas de recherche par e-mail ni
  par mot de passe.

## 6. Exemple

```bash
cosint lookup --target=adobe.com --kind domain --modules hibp_breach_catalog --format json
cosint lookup --target=Adobe --kind breach --modules hibp_breach_catalog --format json
```

Résultat (extrait) : `breach_name=Adobe`, `domain=adobe.com`,
`breach_date=2013-10-04`, `pwn_count=152445165`,
`data_classes=Email addresses, Password hints, Passwords, Usernames`.

## 7. Fixtures (`fixtures/`)

Réponses réelles relevées le 2026-11-09 avec l'UA du moteur, réduites :

- `hit.json` — `GET /api/v3/breach/Adobe` (200).
- `miss.txt` — `GET /api/v3/breach/NoSuchBreachXyz` (404 `Not found`).
- `soft_404.json`, `empty_list.json` — `GET /breaches?domain=example.com` (200 `[]`).
- `domain_list.json` — Adobe + AshleyMadison (réelle, `IsSensitive`) + une
  entrée synthétique non vérifiée/fabriquée.
- `many.json` — 30 entrées synthétiques (plafond de 25).
- `blocked.html` — interstitielle Cloudflare (403).
- `forbidden.html`, `unauthorized.json`, `rate_limit*.txt`, `malformed.json`,
  `maintenance.html` — cas d'erreur (statut dans `*.meta.json`).

## 8. Développement

```bash
cosint module lint  modules/hibp_breach_catalog
cosint module probe hibp_breach_catalog
pytest -q -p no:cacheprovider modules/hibp_breach_catalog/tests
```

## 9. Contact et retrait

Mainteneur : COSINT (https://github.com/k0nrd/COSINT). Procédure de retrait :
voir `LEGAL.md`.
