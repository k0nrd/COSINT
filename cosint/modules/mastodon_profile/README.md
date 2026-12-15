# Mastodon Public Profile Lookup

> Connecteur **universal-lookup** — kind `social` / `username`, scope
> `mastodon.social` (configurable). Sert de module de reference `community`
> pour la categorie social.

## 1. Objectif

Resoudre un handle Mastodon (`alice` ou `alice@autre.instance`) en un
ensemble de `Finding` publics (`profile_url`, `handle`, `display_name`,
`followers_count`) via l'endpoint documente `/api/v1/accounts/lookup`
de l'instance declaree. Read-only, non authentifie, respect strict du
pipeline d'admission a 4 phases du SDK.

## 2. Donnees extraites

| `Finding.field` | Type | `pii_class` | Exemple scrube |
|---|---|---|---|
| `profile_url` | str | low | `https://mastodon.social/@gargron` |
| `handle` | str | low | `gargron@mastodon.social` |
| `display_name` | str | medium | `"Eugen R."` |
| `followers_count` | int | low | `321` |

Tout champ hors `manifest.pii_classes` est **droppe** par
`ctx.emit_finding()` avant d'atteindre le rapport.

## 3. Base legale

- **CGU** : <https://mastodon.social/terms> — n'interdit pas la consultation
  non authentifiee des profils publics via l'API documentee.
- **robots.txt** : verifie le 2026-11-05 ; `/api/v1/accounts/lookup`
  n'est pas en `Disallow` pour l'UA `universal-lookup/1.0`.
- **Base RGPD** : interet legitime (art. 6.1.f) — donnees publiees
  volontairement par leur titulaire.
- **Retention** : 30 jours cote audit log engine.

## 4. Calibration de la confiance

| Signal observe | Contribution (`confidence_breakdown`) |
|---|---|
| `GET /api/v1/accounts/lookup` -> 200 | `api_200: 0.5` |
| Reponse contient `id` numerique | `id_numeric: 0.25` |
| `url` canonique renvoyee | `url_canonical: 0.1` |
| `acct` echoe exactement l'input | `acct_echoed: 0.45` |
| Champ texte present (display_name, bio...) | `field_present: 0.2..0.25` |

Un `confidence > 0.5` sans `confidence_breakdown` non-vide est refuse par
`Finding.__post_init__` (durcissement D16).

## 5. Configuration

`manifest.config_schema` declare une seule cle optionnelle :

- `instance` (str, defaut `"mastodon.social"`). Doit figurer dans
  `scope.domains` ; sinon l'engine refuse l'appel reseau.

Lecture via `ctx.require("instance", default="mastodon.social")`.

## 6. Developpement local

```bash
universal-lookup module lint   ./modules/mastodon_profile
universal-lookup module dev    ./modules/mastodon_profile
universal-lookup module check  ./modules/mastodon_profile          # replay strict
universal-lookup module check  ./modules/mastodon_profile --live-probe --allow-live
pytest modules/mastodon_profile/tests -q
```

## 7. Fixtures

- `fixtures/hit.json` — payload API Mastodon realiste (compte seed).
- `fixtures/miss.json` — reponse 404 standard.
- `fixtures/soft_404.json` — 200 avec body sans champ `id` (defense faux positif).
- `fixtures/cf_challenge.html` — interstitielle Cloudflare `cf-mitigated`.
- `fixtures/captcha.html` — hCaptcha/reCAPTCHA wall (en reserve).

## 8. Contact & takedown

- **Mainteneur** : COSINT (https://github.com/k0nrd/COSINT).
- **Takedown** : issue publique `[TAKEDOWN] social/mastodon_profile`
  + `make takedown MODULE=social/mastodon_profile`.

## 9. Historique

Voir `CHANGELOG.md`.
