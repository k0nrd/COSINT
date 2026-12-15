# GitHub Public User Profile (`github_profile`)

> Module par défaut : kind `username`, cible `username`, scope `api.github.com`,
> tier `bundled`, sans authentification.

## 1. Ce que fait le module

À partir d'un login GitHub, il lit le profil public via l'API REST officielle
et renvoie les champs que le titulaire a choisi de publier. Si le profil
existe, une deuxième requête lit les comptes sociaux que le titulaire a choisi
d'afficher sur son profil (rubrique « Social accounts ») et renvoie, pour
chacun, l'adresse du compte et l'identifiant lu dans cette adresse. Une
requête par cible, deux si le profil existe ; les liens renvoyés ne sont pas
visités.

Depuis la version 1.1.0, ce module reprend l'ancien module du Market
« GitHub Linked Social Accounts », retiré du catalogue.

Formes de cible acceptées : `torvalds`, `@torvalds`, `github.com/torvalds`,
`https://github.com/torvalds/linux` (le premier segment du chemin est pris).
Le login doit respecter `^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`. Sinon aucune
requête n'est envoyée et le résultat est vide : tirets bas, points, espaces
ou hôtes autres que github.com sont refusés.

Le login de la deuxième requête est celui de la cible, validé et encodé comme
pour la première, jamais le `login` renvoyé par GitHub.

## 2. Sources

- `GET https://api.github.com/users/{login}` :
  <https://docs.github.com/en/rest/users/users#get-a-user>
- `GET https://api.github.com/users/{login}/social_accounts` (seulement si le
  profil existe) :
  <https://docs.github.com/en/rest/users/social-accounts#list-social-accounts-for-a-user>
- Limites : <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api>

## 3. Données extraites

Les résultats du profil sortent d'abord, puis ceux des comptes liés.

### Profil (première requête)

`site="github.com"` et `url` = URL du profil (sauf pour le compte X).

| JSON | `Finding.field` | Confiance |
|---|---|---|
| `html_url` | `profile_url` | 0.95 |
| `login` | `username` | 0.95 |
| `name` | `name` | 0.80 |
| `avatar_url` | `avatar_url` | 0.90 |
| `blog` (préfixé `https://` s'il n'a pas de schéma) | `website` | 0.80 |
| `email` (e-mail public du profil) | `email` | 0.85 |
| `twitter_username` | `username` (`site="x.com"`, `url=https://x.com/<h>`) | 0.70 |
| `company` (sans `@` initial) | `company` | 0.65 |
| `location` | `location` | 0.60 |
| `bio` (espaces normalisés, 500 caractères max) | `bio` | 0.60 |
| `created_at` | `created_at` | 0.90 |
| `public_repos` | `public_repos` | 0.90 |
| `followers` | `followers_count` | 0.90 |

Les valeurs nulles ou vides sont ignorées. Aucun mot de passe ni jeton n'est lu.

### Comptes sociaux liés (deuxième requête)

Réponse : tableau d'objets `{provider, url}`. Pour chaque entrée, `site` =
hôte du lien (sans `www.`) et `url` = le lien lui-même.

| Cas | `Finding.field` | Confiance |
|---|---|---|
| lien d'un fournisseur reconnu, identifiant lisible | `profile_url` | 0.85 |
| idem, identifiant lu dans le chemin | `account_handle` (détail sur la fiche du compte, pas une entité) | 0.75 |
| lien libre (`generic`), fournisseur inconnu, ou forme non reconnue | `profile_url` seul | 0.60 |

Formes reconnues pour l'identifiant :

| `provider` | Hôte exigé | Chemin |
|---|---|---|
| `twitter` | `twitter.com`, `x.com` | `/<id>` |
| `instagram` | `instagram.com` | `/<id>` |
| `twitch` | `twitch.tv` | `/<id>` |
| `facebook` | `facebook.com` | `/<id>` (pas `profile.php`) |
| `bluesky` | `bsky.app` | `/profile/<id>` |
| `linkedin` | `linkedin.com` | `/in/<id>` |
| `reddit` | `reddit.com` | `/user/<id>` ou `/u/<id>` |
| `youtube` | `youtube.com` | `/@<id>`, `/user/<id>` ou `/c/<id>` |
| `npm` | `npmjs.com` | `/~<id>` |
| `mastodon`, `hometown` | hôte de l'instance | `/@<id>` ou `/users/<id>` |

L'identifiant doit respecter `^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$`. Si l'hôte
ne correspond pas au fournisseur annoncé, ou si le chemin a une autre forme,
seul le lien est renvoyé : aucun identifiant n'est deviné.

Liens écartés : schéma autre que http/https, espace, caractère de contrôle ou
invisible (sens d'écriture, largeur nulle), caractère interdit dans une adresse
(chevrons, guillemet double, accent grave, accolades, barre verticale, accent
circonflexe, barre oblique inverse), hôte mal formé ou sans point,
informations d'identification dans l'adresse, plus de 500 caractères,
doublon. Au plus 20 comptes par cible.

Ces liens sont déclaratifs : GitHub ne vérifie pas qu'ils appartiennent à la
même personne. Sur le tableau, chaque compte lié donne une seule fiche (son
adresse) ; l'identifiant est un détail rangé sur cette fiche.

## 4. Statuts

### Première requête (profil)

| Réponse | Résultat |
|---|---|
| 200 avec profil (`login` texte et `id` entier, pas un booléen) | findings du profil, puis la deuxième requête |
| idem, avec `X-RateLimit-Remaining: 0` (quota épuisé par cette requête) | findings du profil, puis `TransientError("rate_limit")` sans deuxième requête ; profil gardé |
| 200 sans `login`/`id` valides | aucun finding (soft-404), pas de deuxième requête |
| 404 | aucun finding, pas de deuxième requête |
| 403/429 avec `X-RateLimit-Remaining: 0` | `TransientError("rate_limit")`, `retry_after_s = X-RateLimit-Reset - maintenant` (min. 1) |
| 403/429 avec `Retry-After` (limite secondaire GitHub), ou 429 seul | `TransientError("rate_limit")` |
| autre 403, challenge WAF | `Blocked` |
| 5xx | `TransientError` |
| JSON invalide | `Degraded` |

### Deuxième requête (comptes sociaux liés)

Elle n'a lieu que si le profil existe et que sa réponse n'annonce pas un quota
épuisé, et après la sortie de ses résultats :
en cas d'erreur, le moteur garde les résultats du profil et le module finit
en `degraded`. L'application affiche alors « résultat partiel » ; pour le
quota, « {nom du module} : résultat partiel (quota GitHub atteint, rétabli
d'ici une heure) ».

| Réponse | Résultat |
|---|---|
| 200 avec tableau non vide | findings des comptes liés, après ceux du profil |
| 200 `[]` (compte sans lien) ou 200 d'une autre forme | rien de plus |
| 404 | rien de plus |
| 403/429 avec `X-RateLimit-Remaining: 0`, ou `Retry-After`, ou 429 seul | `TransientError("rate_limit")` ; profil gardé |
| autre 403, challenge WAF | `Degraded("social_accounts: blocked (…)")`, pas `Blocked`, et avertissement `github_blocked` (`step="social_accounts"`) dans le journal ; profil gardé |
| 5xx | `TransientError` ; profil gardé |
| JSON invalide | `Degraded` ; profil gardé |
| délai réseau (5 s) | `TransientError` (erreur réseau) ; profil gardé |

Une annulation entre les deux requêtes arrête le module avant la deuxième.

## 5. Limites

- 60 requêtes/heure/IP sans jeton, partagées avec tout autre usage
  d'`api.github.com` depuis la même IP, dont les modules inclus
  `avatar_owner_lookup` et `email_footprint`. Un profil existant coûte deux
  requêtes : environ 30 profils par heure au plus, moins si ces autres
  modules tournent aussi.
- Délais : 10 s pour le profil, 5 s pour les comptes liés, 20 s par cible au
  total (`per_target_timeout_s`). Le `robots.txt` d'`api.github.com` est lu
  avant la première requête d'un lancement (délai de 5 s) : en temps normal
  5 + 10 + 5 = 20 s, le budget tout juste, comme en 1.0.0 (5 + 10 = 15 s). Ce
  n'est pas un plafond : chaque délai borne une étape (connexion, attente d'un
  bloc lu), pas la requête entière. La borne réelle est le budget de 20 s :
  au-delà, le moteur abandonne le module (`error`, et non `degraded`) en
  gardant les résultats du profil déjà sortis.
- `probe()` n'envoie aucune requête, pour ne pas consommer ce quota.
- L'e-mail n'est renvoyé que s'il est public sur le profil (souvent `null`).
- `/users/{login}` renvoie aussi les organisations ; elles sont traitées comme
  un profil. Elles n'ont pas de comptes sociaux à `/social_accounts`.
- Le tiret bas n'est pas admis dans le login : les comptes « Enterprise
  Managed Users » de github.com (suffixe `_` + code court de l'entreprise)
  ne sont pas couverts, ni pour le profil ni pour les comptes liés. L'ancien
  module du Market les acceptait pour les comptes liés.
- Le compte X peut apparaître deux fois : `twitter_username` du profil donne
  un `username` sur `x.com`, et un lien `twitter.com/…` des comptes liés donne
  un `profile_url`.
- La sonde hors ligne `cosint module probe` utilise la cible fixe
  `cosint_probe`, qui n'est pas un login GitHub valide (tiret bas). Le module
  la laisse passer telle quelle (constante `PROBE_SENTINEL`, seule cette valeur
  exacte) : les quatre sondes (`hit`, `miss`, `blocked`, `soft_404`) passent,
  hors ligne. Dans la sonde `hit`, la deuxième requête reçoit la même fixture
  que le profil ; ce n'est pas une liste, donc aucun compte lié n'en sort.
  Dans un vrai lancement, GitHub répond 404 pour ce login. Les tests couvrent
  les vrais logins.
- Aucun appel réel à `/social_accounts` n'a été fait lors de l'écriture de ce
  code : la forme de la réponse vient de l'échantillon relevé le 2026-11-09
  pour la sélection du Market (4 comptes, 276 octets).

## 6. Exemple

```bash
python -m cli.cosint lookup --target=torvalds --kind username --modules github_profile --format json
```

Résultat réel du profil (2026-11-09) : `profile_url=https://github.com/torvalds`,
`username=torvalds`, `name=Linus Torvalds`,
`avatar_url=https://avatars.githubusercontent.com/u/1024025?v=4`,
`company=Linux Foundation`, `location=Portland, OR`,
`created_at=2011-09-03T15:26:22Z`, plus `public_repos` et `followers_count`.
Cet essai date d'avant l'ajout de la deuxième requête.

## 7. Fixtures

Profil :

- `fixtures/hit.json` : réponse réelle `torvalds`, abrégée.
- `fixtures/hit_full.json` : réponse réelle `benhalpern` (blog, compte X, bio), abrégée.
- `fixtures/hit_edge.json` : profil synthétique (valeurs `example.org`) pour
  les cas limites : blog sans schéma, `@entreprise`, e-mail public, champs vides.
- `fixtures/soft_404.json` : 200 sans profil.
- `fixtures/malformed.json` : JSON tronqué du profil.

Comptes sociaux liés (valeurs personnelles synthétiques : `cosint_sample`,
hôtes `example.org`) :

- `fixtures/social_hit.json` : même structure que l'échantillon réel
  (twitter, mastodon, bluesky, instagram), identifiants remplacés.
- `fixtures/social_hit_edge.json` : autres fournisseurs, liens libres,
  doublon et entrées invalides.
- `fixtures/social_hit_hostile.json` : liens à écarter (caractères
  invisibles, de contrôle ou interdits dans une adresse, hôtes mal formés).
  Fichier à copier tel quel, jamais à réécrire : il contient des échappements
  JSON de caractères de contrôle.
- `fixtures/social_hit_many.json` : 25 liens, pour la borne de 20.
- `fixtures/social_empty.json` : 200 `[]`, compte sans lien.
- `fixtures/social_not_a_list.json` : 200 qui n'est pas un tableau.
- `fixtures/social_malformed.json` : JSON tronqué.

Communes aux deux requêtes :

- `fixtures/miss.json` : 404 réel de GitHub.
- `fixtures/blocked.html` : page de challenge (403).
- `fixtures/rate_limit.json`, `fixtures/rate_limit_403.json`,
  `fixtures/rate_limit_secondary.json` (+ `.meta.json`) : 429, 403 de limite
  primaire et 403 de limite secondaire (`Retry-After`) de GitHub.
- `fixtures/forbidden.json`, `fixtures/server_error.html` : 403 simple, 502.

Les cas sans fichier (`id` booléen, profil servi avec
`X-RateLimit-Remaining: 0`) sont des réponses écrites dans
`tests/test_github_profile_social.py`.

## 8. Tests et contrôles

Depuis `cosint/` :

```bash
python -m pytest -q -p no:cacheprovider modules/github_profile
python -m cli.cosint module lint modules/github_profile --format json
python -m cli.cosint module probe modules/github_profile --format json
```

- `tests/test_github_profile.py` : profil, statuts de la première requête,
  normalisation du login ; une seule requête quand le profil n'existe pas.
- `tests/test_github_profile_social.py` : comptes liés, avec un harness qui
  sert une fixture par adresse ; résultats partiels quand la deuxième requête
  échoue (quota, blocage, 5xx, JSON invalide) ou n'a pas lieu (quota épuisé
  annoncé par le profil), annulation entre les deux requêtes, login de la
  deuxième requête, manifeste.
