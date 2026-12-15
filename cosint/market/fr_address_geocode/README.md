# fr_address_geocode — Adresse (Base Adresse Nationale)

Module du Market COSINT (`kind: meta`, cible `meta`, tier `local`). Proposé sur
les entités `address`, `city` et `location` (voir `market.json`) : les lieux
créés par d'autres modules peuvent donc être vérifiés.

## Ce qu'il fait

Pour une adresse postale française ou un nom de commune en texte libre, il
interroge le service de géocodage de la Géoplateforme (IGN), qui s'appuie sur la
Base Adresse Nationale, et renvoie l'adresse normalisée et ses coordonnées.

| champ | exemple (fixture synthétique) | sur le tableau |
|---|---|---|
| `normalized_address` | `12 Rue de l’Exemple 75008 Paris` | détail |
| `postcode` | `75008` | détail |
| `city` | `Paris` | détail |
| `district` | `Paris 8e Arrondissement` | détail |
| `insee_code` | `75108` | détail |
| `context` | `75, Paris, Île-de-France` | détail |
| `address_type` | `housenumber`, `street`, `locality` ou `municipality` | détail |
| `ban_id` | identifiant BAN (UUID) | détail |
| `coordinates` | `48.870630, 2.316931` (latitude, longitude, WGS 84) | détail |
| `match_score` | `0.98` (score du service, de 0 à 1) | détail |

Aucune entité n'est créée : tout se range en texte sur la fiche de départ
(l'adresse, la commune ou le lieu sur lequel le module est lancé). Confiance : `0,4 + 0,55 × score`, soit 0,68 au seuil et 0,95 pour un
score de 1. `site` vaut `data.geopf.fr`, base RGPD « metadonnee technique ».

## Source

Une requête par cible, sans clé :

`GET https://data.geopf.fr/geocodage/search?q=<adresse>&limit=1`

Seul le premier résultat est lu. Il est écarté si son `score` est inférieur à
0,5 : une adresse mal reconnue ne doit pas passer pour une adresse vérifiée.

## Cible

Le moteur ne valide pas la valeur d'une cible `meta` ; le module le fait :

- espaces repliés, 3 à 200 caractères, premier caractère alphanumérique, au
  moins 3 lettres ou chiffres (règles du paramètre `q` du service) ;
- une URL (`://`), une adresse e-mail (`@`) ou un texte contenant des caractères
  de contrôle : aucune requête, aucun résultat.

## Limites

- France uniquement (métropole et outre-mer couverts par la BAN).
- Pas de géocodage inverse, pas de traitement par lot, pas d'autocomplétion.
- Un seul résultat : en cas d'adresses homonymes, précisez le code postal.
- Débit : 1 requête/s au plus (le service annonce 50 requêtes/s par adresse IP).
- Statuts : 429 → `TransientError` (Retry-After ou 5 s) ; page de challenge ou
  tout 403 → `Blocked` ; 400 → aucun résultat ; 5xx ou autre statut →
  `TransientError` ; JSON invalide ou forme inattendue → `Degraded`.

## Exemple

Depuis `cosint/`, module installé depuis le Market :

```sh
python -m cli.cosint lookup --target="12 rue de l'Exemple 75008 Paris" --kind meta --modules fr_address_geocode --format json
```

## Tests

Depuis la racine du dépôt :

```sh
python -m pytest cosint/market/fr_address_geocode -q
```

Hors ligne (`httpx.MockTransport`). Les fixtures de `fixtures/` reprennent la
forme des réponses réelles relevées le 2026-11-09, avec des valeurs synthétiques
(rue fictive, identifiants BAN factices). `blocked.html` et `rate_limit.json`
sont synthétiques : aucun blocage n'a été observé sur le service.

## Contact / retrait

Voir `LEGAL.md`.
