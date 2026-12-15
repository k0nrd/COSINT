# DEV Community Profile (`devto_profile`)

Module par défaut COSINT 2.0 — kind `username`, cible `username`,
scope `dev.to`, tier `bundled`.

## Ce qu'il fait

Pour un identifiant DEV Community, lit le profil public via l'API Forem v1 :

```
GET https://dev.to/api/users/by_username?url=<identifiant>
```

Une seule requête par cible, sans clé ni connexion.

## Cibles acceptées

- `ben`, `@ben`, ` ben ` (espaces retirés) ;
- une URL de profil `https://dev.to/ben`, `dev.to/ben`, `https://www.dev.to/@ben`.

L'identifiant doit respecter `^[A-Za-z0-9_]{1,30}$`. Toute autre valeur
(tiret, espace, autre site, e-mail…) ne déclenche **aucune requête** et ne
renvoie rien.

## Résultats (`Finding.field`)

| Champ JSON | field | site / url | confiance |
|---|---|---|---|
| (construit) | `profile_url` | dev.to / `https://dev.to/{username}` | 0,95 |
| `username` | `username` | dev.to | 0,95 |
| `name` | `name` | dev.to | 0,80 |
| `website_url` | `website` | dev.to | 0,80 |
| `github_username` | `username` | github.com / `https://github.com/{x}` | 0,75 |
| `twitter_username` | `username` | x.com / `https://x.com/{x}` | 0,75 |
| `profile_image` | `avatar_url` | dev.to | 0,85 |
| `location` | `location` | dev.to | 0,60 |
| `summary` | `bio` | dev.to | 0,60 |
| `joined_at` | `created_at` | dev.to | 0,90 |

`created_at` est converti de `Dec 27, 2015` en `2015-12-27` (valeur brute
conservée si le format change). Les champs vides ou `null` sont ignorés ;
`website` et `avatar_url` ne sont émis que s'ils sont des URL http(s).
Tous ces champs figurent dans `manifest.pii_classes`.

## Statuts

- 404 ou 200 sans profil (soft-404) : aucun résultat.
- 429 : `TransientError` (Retry-After, sinon 60 s), sans relance.
- Challenge Cloudflare / mur 403 : `Blocked`.
- 502/503/504 : `TransientError`. JSON invalide : `Degraded`.
- Redirection hors `dev.to` : `Degraded("tld_not_supported")`.

## Limites

- Ne couvre que dev.to (pas les autres instances Forem).
- Les comptes GitHub/X sont **déclarés** par le titulaire, non vérifiés.
- `location` et `bio` sont du texte libre (confiance 0,60).
- Pas de liste d'articles, d'abonnés ni d'organisations.

## Exemple

```bash
python -m cli.cosint lookup --target=ben --kind username \
  --modules devto_profile --format json
```

Résultat (2026-11-09) : `username=ben`, `name=Ben Halpern`,
`website=http://benhalpern.com`, `username=benhalpern` (github.com),
`username=bendhalpern` (x.com), `location=NY`, `created_at=2015-12-27`…

## Fixtures

- `fixtures/hit.json` : réponse réelle pour `ben` (2026-11-09).
- `fixtures/miss.json` : réponse 404 réelle `{"error":"not found","status":404}`.
- `fixtures/soft_404.json` : même corps servi en 200 (défense faux positif).
- `fixtures/blocked.html` : interstitiel Cloudflare (403 + `cf-mitigated`).
- `fixtures/malformed.json`, `upstream_error.html`, `sparse.json` : cas de test.

## Développement

```bash
python -m cli.cosint module lint modules/devto_profile
python -m cli.cosint module probe devto_profile
python -m pytest -q -p no:cacheprovider modules/devto_profile/tests
```

Sources : <https://developers.forem.com/api/v1#tag/users/operation/getUser>,
CGU <https://dev.to/terms>. Mentions légales : voir `LEGAL.md`.
