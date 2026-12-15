# Keybase Public Profile and Proofs (`keybase_profile`)

> Module par défaut COSINT 2.0 — kind `username`, cible `username`,
> scope `keybase.io`, tier `bundled`.

## 1. Ce que fait le module

À partir d'un nom d'utilisateur, il interroge l'API publique Keybase
`user/lookup` et remonte le profil ainsi que les **preuves d'identité
signées cryptographiquement** par le titulaire : comptes X/Twitter, GitHub,
Reddit, Hacker News, Mastodon…, domaines DNS et sites web possédés.

Une seule requête par cible :

```
GET https://keybase.io/_/api/1.0/user/lookup.json?usernames={u}&fields=basics,profile,proofs_summary
```

## 2. Normalisation de la cible

La valeur est nettoyée (espaces, `@` initial, minuscules) ; une URL
`keybase.io/<nom>` ou `https://keybase.io/<nom>/` est réduite à `<nom>`.
Le résultat doit respecter `^[a-z0-9_]{2,16}$`, sinon **aucune requête**
n'est faite et aucun résultat n'est renvoyé.

## 3. Données extraites

| `Finding.field` | Origine | site / url | Confiance |
|---|---|---|---|
| `profile_url` | construit : `https://keybase.io/<nom>` | keybase.io | 0,95 |
| `username` | `them[0].basics.username` | keybase.io | 0,95 |
| `full_name` | `them[0].profile.full_name` | keybase.io | 0,80 |
| `location` | `them[0].profile.location` | keybase.io | 0,60 |
| `bio` | `them[0].profile.bio` | keybase.io | 0,60 |
| `username` | preuve sociale : `nametag` | hôte de `service_url` | 0,90 |
| `profile_url` | preuve sociale : `service_url` | hôte de `service_url` | 0,90 |
| `domain` | preuve `dns` : `nametag` | `https://<domaine>` | 0,90 |
| `website` | preuve `generic_web_site` : `service_url` (ou `https://<nametag>`) | idem | 0,90 |

Tous ces champs figurent dans `manifest.pii_classes` (sinon ils seraient
écartés silencieusement par `ctx.emit_finding`).

## 4. Limites

- Keybase est en mode maintenance depuis 2020 ; l'API répond encore en
  novembre 2026 mais peut disparaître. `probe()` renvoie `DEGRADED` en cas
  d'échec réseau ou de statut ≥ 400 (échec « doux »).
- Un compte inconnu répond **HTTP 200** : `{"status":{"code":0},"them":[null]}`
  (constaté en direct le 2026-11-09 ; la spec mentionnait
  `INPUT_ERROR` code 100, qui est renvoyé pour une entrée invalide). Les deux
  formes, ainsi que `them: []`, donnent zéro résultat.
- Seules les preuves à l'état valide (`state == 1`) sont remontées ; les
  preuves révoquées ou cassées sont ignorées. Une preuve sociale sans
  `service_url` http(s) exploitable est ignorée.
- 429 → `TransientError` (Retry-After ou 60 s) ; 5xx → `TransientError` ;
  page de challenge (Cloudflare, CAPTCHA) → `Blocked` ; JSON invalide →
  `Degraded`.
- Aucun secret n'est remonté (le champ `salt` de l'API est ignoré).

## 5. Exemple

```
python -m cli.cosint lookup --target=chris --kind username --modules keybase_profile --format json
```

Résultat (extrait, compte `chris`) :

```
profile_url = https://keybase.io/chris          (keybase.io, 0.95)
username    = chris                             (keybase.io, 0.95)
full_name   = Chris Coyne                       (keybase.io, 0.80)
location    = Maine                             (keybase.io, 0.60)
username    = malgorithms                       (twitter.com, 0.90)
profile_url = https://twitter.com/malgorithms   (twitter.com, 0.90)
domain      = chriscoyne.com                    (chriscoyne.com, 0.90)
website     = https://chriscoyne.com            (chriscoyne.com, 0.90)
```

## 6. Tests

```
python -m pytest -q -p no:cacheprovider modules/keybase_profile/tests
python -m cli.cosint module probe keybase_profile
```

Les fixtures (`fixtures/`) sont des réponses réelles réduites, capturées le
2026-11-09 : `hit.json` (compte `chris`), `miss.json` (`them: [null]`),
`input_error.json` (code 100), `soft_404.json` (`them: []`),
`cf_challenge.html`, `malformed.json`, `upstream_502.html`, `edge.json`
(cas limites synthétiques).

## 7. Sources

- API : <https://keybase.io/docs/api/1.0/call/user/lookup>
- CGU : <https://keybase.io/docs/terms>
- Mentions légales : voir `LEGAL.md`.
