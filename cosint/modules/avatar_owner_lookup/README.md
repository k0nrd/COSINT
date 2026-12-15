# Avatar URL Owner Lookup (`avatar_owner_lookup`)

> Module par défaut : kind `image`, cible `image`, scope `api.github.com` et
> `mastodon.social`, tier `bundled`, sans authentification.

## 1. Ce que fait le module

À partir de l'**adresse d'un avatar** GitHub ou Mastodon, il retrouve le compte
propriétaire en lisant l'identifiant numérique inscrit dans l'URL, puis lit le
profil public de ce compte via l'API officielle de la plateforme.

Ce n'est **pas** une recherche d'image inversée : l'image n'est jamais
téléchargée ni comparée, et les CDN d'avatars ne sont jamais contactés.

L'URL est d'abord analysée hors ligne. Si elle ne correspond à aucun format
reconnu, le module rend un résultat vide **sans aucune requête**.

| Format accepté (https uniquement) | Requête envoyée |
|---|---|
| `https://avatars.githubusercontent.com/u/{id}` (query `?v=4`, `?s=460` ignorée ; `id` = 1 à 12 chiffres) | `GET https://api.github.com/user/{id}` |
| `https://files.mastodon.social/accounts/avatars/{000}/{000}/{001}/original/{fichier}` (ou `static`) | `GET https://mastodon.social/api/v1/accounts/{id}` |

Pour Mastodon, les groupes de 3 chiffres sont concaténés et les zéros de tête
retirés : `000/000/001` donne l'id `1`, `109/366/347/437/914/870` donne
`109366347437914870`.

Refusés sans requête : `http://`, URL sans schéma, identifiants `user:pass@`,
port autre que 443, autre hôte (y compris `github.com/<login>.png`), dossiers
`headers/`, `cache/accounts/...` (comptes distants), tailles autres que
`original`/`static`, id nul ou non numérique.

## 2. Sources

- GitHub : <https://docs.github.com/en/rest/users/users#get-a-user-using-their-id>
- Mastodon : <https://docs.joinmastodon.org/methods/accounts/#get>
- CGU : <https://docs.github.com/en/site-policy/github-terms/github-terms-of-service>,
  <https://mastodon.social/terms>

## 3. Données extraites

Chaque finding porte l'URL de l'avatar ciblé dans `Finding.url`
(`site="github.com"` ou `"mastodon.social"`). Le profil n'est retenu que si
l'`id` renvoyé par l'API est **exactement** celui de l'URL (sinon : aucun
finding).

**GitHub** (comme `github_profile`, sauf `profile_url` à 0.90) :

| JSON | `Finding.field` | Confiance |
|---|---|---|
| `html_url` | `profile_url` | 0.90 |
| `login` | `username` | 0.95 |
| `name` | `name` | 0.80 |
| `avatar_url` | `avatar_url` | 0.90 |
| `blog` (préfixé `https://` sans schéma) | `website` | 0.80 |
| `email` (e-mail public du profil) | `email` | 0.85 |
| `twitter_username` | `username` (`site="x.com"`) | 0.70 |
| `company` (sans `@` initial) | `company` | 0.65 |
| `location` | `location` | 0.60 |
| `created_at` | `created_at` | 0.90 |

`bio`, `public_repos` et `followers` ne sont pas émis (hors `pii_classes` de ce
module, conformément à la spec).

**Mastodon** :

| JSON | `Finding.field` | Confiance |
|---|---|---|
| `url` | `profile_url` | 0.90 |
| `acct` | `username` | 0.90 |
| `display_name` | `display_name` | 0.75 |
| `avatar` | `avatar_url` | 0.90 |
| liens `href` de `fields[].value` | `website` | 0.85 si `verified_at`, sinon 0.60 |
| `created_at` | `created_at` | 0.90 |

Aucun mot de passe, jeton ou donnée privée n'est lu.

## 4. Statuts

| Réponse | Résultat |
|---|---|
| 200 avec profil dont l'id correspond | findings ci-dessus |
| 200 sans profil ou id différent | aucun finding (soft-404) |
| 404 / 410 | aucun finding |
| GitHub 403/429 avec `X-RateLimit-Remaining: 0` | `TransientError("rate_limit")`, attente = `X-RateLimit-Reset - maintenant` (min. 1 s) |
| GitHub 403/429 avec `Retry-After`, ou 429 | `TransientError("rate_limit")` |
| Mastodon 429 | `TransientError("rate_limit")`, attente = `Retry-After` ou 60 s |
| challenge WAF, autre 403 | `Blocked` |
| 5xx | `TransientError` |
| JSON invalide | `Degraded` |
| redirection hors scope | `Degraded` |

## 5. Limites

- Seuls GitHub et l'instance **mastodon.social** sont couverts. Les avatars
  d'autres instances Mastodon et les avatars de comptes distants mis en cache
  (`files.mastodon.social/cache/accounts/avatars/...`) sont ignorés.
- L'URL d'avatar peut être ancienne : l'identifiant reste stable, mais le
  compte peut avoir changé de nom, été supprimé (404) ou suspendu.
- GitHub limite l'accès anonyme à 60 requêtes par heure et par IP.
- `probe()` ne fait aucune requête (renvoie OK) pour préserver ce quota.
- Sonde de fixtures de l'engine (`cosint module probe`) : elle exécute le
  module avec la valeur fixe `cosint_probe`, qui n'est pas une URL d'avatar.
  Le module la laisse passer (constante `PROBE_SENTINEL`) et interroge l'id
  GitHub `0`, qui n'existe pas : les quatre sondes (`hit`, `miss`, `blocked`,
  `soft_404`) passent, hors ligne. Seule cette valeur exacte est acceptée, et
  pour elle seule l'id du profil rendu n'est pas comparé à celui de la cible.
  Les tests du module (`tests/test_avatar_owner_lookup.py`) couvrent les vraies
  URL.

## 6. Exemple

```bash
python -m cli.cosint lookup --target="https://avatars.githubusercontent.com/u/1024025?v=4" \
  --kind image --modules avatar_owner_lookup --format json
```

Résultat (extrait) : `profile_url=https://github.com/torvalds`,
`username=torvalds`, `name=Linus Torvalds`, `company=Linux Foundation`,
`location=Portland, OR`, `created_at=2011-09-03T15:26:22Z`.

## 7. Fixtures

Réponses réelles réduites, capturées le 2026-11-09 : `hit.json`
(`/user/1024025`), `mastodon_hit.json` (`/api/v1/accounts/1`), plus `miss`,
`mastodon_miss`, `soft_404`, `blocked.html`, `rate_limit`, `rate_limit_403`,
`forbidden`, `server_error`, `malformed`, `hit_full` (profil synthétique
complet).
