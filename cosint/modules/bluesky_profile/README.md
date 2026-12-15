# Bluesky Public Profile (`bluesky_profile`)

> Module par défaut COSINT 2.0 (`trust_tier: bundled`), kind `social`, cibles
> `social` et `username`. Une seule requête par cible vers
> `public.api.bsky.app`, sans authentification.

## 1. Ce que fait le module

Il résout un handle Bluesky, un nom d'utilisateur nu, un DID ou une URL de
profil `bsky.app` en profil public, via l'API officielle AT Protocol
(AppView) : `GET https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=<acteur>`.

### Normalisation de la cible

1. Espaces et `@` initial retirés, passage en minuscules.
2. Une URL `https://bsky.app/profile/<acteur>[/...]` est réduite à `<acteur>` ;
   toute autre URL est ignorée (aucune requête).
3. Sans `.` et sans préfixe `did:` : suffixe `.bsky.social` ajouté
   (`alice` → `alice.bsky.social`).
4. Validation : handle `^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$`
   (253 caractères max) ou DID `^did:(plc|web):[a-z0-9._:%-]{1,200}$`.
   Une cible invalide ne produit aucune requête et aucun finding.
5. **Écart assumé par rapport à la spec** : un nom d'utilisateur nu contenant
   `_` (interdit dans un handle Bluesky, par ex. `john_doe` venu d'une autre
   plateforme) est tenté sous la forme `john-doe.bsky.social`. C'est une
   hypothèse : toutes les confiances sont alors divisées par deux et le
   `confidence_breakdown` porte la clé `underscore_to_hyphen_guess`.

## 2. Données extraites

`site = "bsky.app"`, `url = https://bsky.app/profile/<handle>` (ou `<did>`
si le handle vaut `handle.invalid`).

| JSON | `Finding.field` | Confiance |
|---|---|---|
| (construit) | `profile_url` | 0.95 |
| `handle` | `handle` | 0.95 |
| `handle` hors `*.bsky.social` (domaine personnalisé prouvé par DNS / .well-known) | `domain` | 0.85 |
| `displayName` | `display_name` | 0.75 |
| `avatar` | `avatar_url` | 0.90 |
| `description` | `bio` | 0.60 |
| URLs `https?://\S+` de la bio (10 max, dédupliquées) | `url` | 0.50 |
| `website` (si renseigné) | `website` | 0.80 |
| `did` | `did` | 0.99 |
| `followersCount` | `followers_count` | 0.90 |
| `createdAt` | `created_at` | 0.90 |

Tous ces champs figurent dans `manifest.pii_classes` (sinon le PII gate les
jetterait). Aucun mot de passe, identifiant de connexion ni message privé.

## 3. Statuts

| Réponse | Résultat |
|---|---|
| 200 avec `did` | findings |
| 200 sans `did` (soft-404) | aucun finding |
| 400 `{"error":"InvalidRequest"}` (« Profile not found », identifiant refusé) | aucun finding (pas une erreur) |
| 404 | aucun finding |
| 429 | `TransientError`, délai = `Retry-After`, sinon `ratelimit-reset` − maintenant, sinon 60 s |
| 403 / page de challenge | `Blocked` |
| 5xx | `TransientError` |
| JSON invalide | `Degraded` |

## 4. Source et légalité

- Docs : <https://docs.bsky.app/docs/api/app-bsky-actor-get-profile>,
  <https://docs.bsky.app/docs/advanced-guides/api-directory>.
- robots.txt (vérifié le 2026-11-09) : `User-agent: * / Allow: /`, « a handful
  concurrent requests should be ok ». Débit : 1 req/s, rafale 2.
- CGU : <https://bsky.social/about/support/tos>. Voir `LEGAL.md`.

## 5. Limites

- v1 n'interroge pas `plc.directory` (`alsoKnownAs`, hôte PDS) ; l'hôte est
  donc absent de `scope.domains`.
- Le champ `website` n'est présent que si l'utilisateur l'a renseigné.
- Les URLs de la bio ne sont extraites que si elles sont écrites en entier
  (`https://…`) ; les liens raccourcis de l'app (facets) ne sont pas lus.
- Un handle par défaut `*.bsky.social` ne produit pas de finding `domain`.

## 6. Exemple

```bash
python -m cli.cosint lookup --target=jay.bsky.team --kind social \
  --modules bluesky_profile --format json
```

Résultat (2026-11-09) : `handle=jay.bsky.team`, `domain=jay.bsky.team`,
`did=did:plc:oky5czdrnfjpqslsw2a5iclo`, `display_name=Jay 🦋`,
`created_at=2022-11-17T06:31:40.296Z`, etc.

## 7. Fixtures (`fixtures/`)

- `hit.json` : réponse réelle tronquée pour `jay.bsky.team` (2026-11-09).
- `miss.json` + `miss.meta.json` : réponse réelle 400 « Profile not found ».
- `bad_identifier.json` (+ meta 400) : réponse réelle « Invalid AT identifier ».
- `soft_404.json` : 200 sans `did`.
- `blocked.html` : page de challenge Cloudflare (403 + en-têtes, défauts du harness).
- `rate_limit.json` (429 + `Retry-After: 3`), `rate_limit_reset.json`
  (+ meta 429 + `ratelimit-reset`), `upstream_502.html` (+ meta 502),
  `malformed.json` (JSON tronqué).
- `rich_profile.json`, `handle_invalid.json` : profils **synthétiques** (même
  forme que l'API) pour couvrir `website`, URLs de bio et `handle.invalid`.

## 8. Développement

```bash
python -m cli.cosint module lint modules/bluesky_profile
python -m cli.cosint module probe bluesky_profile
python -m pytest -q -p no:cacheprovider modules/bluesky_profile/tests
```

Contact / takedown : COSINT (https://github.com/k0nrd/COSINT), issue
`[TAKEDOWN] social/bluesky_profile`.
