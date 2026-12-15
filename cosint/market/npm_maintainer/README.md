# npm — mainteneur de paquets (`npm_maintainer`)

> Module du Market : kind `username`, cible `username`, scope
> `registry.npmjs.org`, tier `local`, sans authentification.

## 1. Ce que fait le module

À partir d'un identifiant npm, il interroge la recherche du registre npm avec
le filtre `maintainer:` et renvoie ce que ce mainteneur publie avec ses
paquets : identifiant, adresse e-mail publique, paquets et dépôts GitHub. Une
seule requête par cible.

Formes de cible acceptées : `jdoe`, `@jdoe`, `~jdoe`, `npmjs.com/~jdoe`,
`https://www.npmjs.com/~jdoe`. L'identifiant est mis en minuscules et doit
respecter `^[a-z0-9][a-z0-9._-]{0,63}$`. Sinon aucune requête n'est envoyée et
le résultat est vide : adresse e-mail, espaces, deux-points, page de paquet ou
hôte autre que npmjs.com sont refusés.

## 2. Source

- `GET https://registry.npmjs.org/-/v1/search?text=maintainer:<identifiant>&size=20` :
  <https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md>
- Conditions : <https://docs.npmjs.com/policies/open-source-terms> (voir `LEGAL.md`).

## 3. Données extraites

`site="npmjs.com"` ; `url` = page du mainteneur, sauf pour `package` (page du
paquet).

| JSON | `Finding.field` | Confiance | Plafond |
|---|---|---|---|
| (construit) `https://www.npmjs.com/~<identifiant>` | `profile_url` | 0.85 | 1 |
| `maintainers[].username` / `publisher.username` | `username` | 0.95 | 1 |
| `email` de la même entrée | `email` | 0.85 | 3 |
| `total` | `package_count` | 0.80 | 1 |
| `package.name` | `package` | 0.90 | 5 |
| `package.links.repository` (github.com uniquement) | `repositories` (une seule ligne, dépôts séparés par des virgules) | 0.70 | 1 (3 dépôts) |

Règle centrale : la recherche npm est textuelle. Un paquet n'est retenu que si
l'identifiant exact (sans tenir compte de la casse) figure dans `maintainers`
ou `publisher`. Sans aucun paquet retenu, le module ne renvoie rien. Les
co-mainteneurs ne sont jamais renvoyés. `total` n'est repris que s'il est un
entier au moins égal au nombre de paquets retenus.

Sur le tableau : `username`, `email` et `profile_url` deviennent des
entités ; `package`, `package_count` et `repositories` restent des détails.

## 4. Statuts

| Réponse | Résultat |
|---|---|
| 200 avec l'identifiant exact | findings ci-dessus |
| 200 `{"objects":[],"total":0}` | aucun finding |
| 200 sans identifiant exact, ou forme JSON inattendue | aucun finding (soft-404) |
| 404 | aucun finding |
| 429 | `TransientError("rate_limit")`, `retry_after_s` = `Retry-After` borné entre 1 s et 1 h (60 s par défaut ou si illisible) |
| challenge WAF, 403 | `Blocked` |
| 5xx, autre statut | `TransientError` |
| JSON invalide | `Degraded` |

## 5. Limites

- Au plus 20 paquets lus (les mieux classés par npm) : `package` et `repositories` sont
  un échantillon, `package_count` donne le total annoncé par le registre.
- Un compte npm sans aucun paquet publié est invisible pour cette recherche.
- Un dépôt lié est celui du paquet : il peut appartenir à une organisation.
- La page `https://www.npmjs.com/~<identifiant>` n'est pas visitée ; son URL
  est construite à partir de l'identifiant trouvé dans le registre.

## 6. Tests

Depuis la racine du dépôt :

```
python -m pytest cosint/market/npm_maintainer -q
```

Depuis `cosint/` :

```
python -m cli.cosint module lint market/npm_maintainer --format json
python -m cli.cosint module probe market/npm_maintainer
```

Tous les tests sont hors ligne (fixtures de `fixtures/`, valeurs synthétiques
sur `example.org`). Les fixtures dérivent d'une réponse réelle du registre dont
chaque identifiant, adresse, nom de paquet et dépôt a été remplacé.
