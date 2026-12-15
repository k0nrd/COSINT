# Périmètre légal — github_profile / Legal scope — github_profile

## FR

Ce module interroge l'API REST publique et documentée de GitHub sans
authentification, dans la limite publique de 60 requêtes par heure : une
requête par cible, deux si le profil existe.

1. `GET https://api.github.com/users/{login}` : le profil public.
2. Seulement si le profil existe (réponse 200 avec `login` et `id`) :
   `GET https://api.github.com/users/{login}/social_accounts`, les comptes
   sociaux que l'utilisateur a choisi d'afficher sur son profil. Aucun de ces
   liens n'est visité par le module.

Seules les informations que l'utilisateur a choisi de rendre publiques sur
son profil sont lues. Le login de la deuxième requête est celui de la cible,
validé et encodé comme pour la première : aucune valeur renvoyée par GitHub
n'entre dans une adresse.

- **Base légale RGPD** : intérêt légitime (art. 6.1.f) sur des données
  publiées volontairement par leur titulaire.
- **CGU** : <https://docs.github.com/en/site-policy/github-terms/github-terms-of-service>
  — usage de l'API officielle, sans contournement de la limite de débit
  (aucun jeton, aucune rotation d'IP ou d'User-Agent).
- **Conditions non relues (2026-11-10)** : pour la deuxième requête
  (`/social_accounts`, reprise en 1.1.0 de l'ancien module du Market
  « GitHub Linked Social Accounts »), la page des conditions n'a pas été
  relue lors de l'écriture du code (2026-11-10). L'évaluation repose sur
  celle de la première requête, qui utilise la même API sur la même base, et
  sur le rapport de sélection du Market, qui cite cette adresse de mémoire.
  Une relecture humaine est à faire avant publication.
- **robots.txt** : `https://api.github.com/robots.txt` répond 404 (vérifié le
  2026-11-09), donc accès autorisé ; politique `strict`, aucune exception,
  `robots_override: false`. Même hôte pour les deux requêtes.
- **Débit et quota partagé** : 0,5 requête/s, rafale 2 ; une requête par
  cible, deux si le profil existe (les deux tiennent dans la rafale). La
  limite publique de GitHub est de 60 requêtes par heure et par adresse IP ;
  elle est commune à ce module et aux modules inclus `avatar_owner_lookup` et
  `email_footprint`. Si elle est atteinte (403/429 avec
  `X-RateLimit-Remaining: 0`, ou limite secondaire avec `Retry-After`), à
  l'une ou l'autre requête, le module s'arrête et signale le délai ; si c'est
  à la deuxième, les résultats du profil déjà lus sont gardés.
- **Données lues** :
  - profil : URL du profil, login, nom affiché, avatar, site web, e-mail
    public du profil, compte X lié, entreprise, localisation, bio, date de
    création, nombre de dépôts publics et d'abonnés ;
  - comptes liés : adresses de profils sur d'autres réseaux (X, Mastodon,
    Bluesky, Instagram, LinkedIn, etc.) et identifiant lu dans chaque
    adresse, au plus 20. Ces liens sont déclarés par la personne ; GitHub ne
    vérifie pas qu'ils lui appartiennent. Le module ne les visite pas.

  Aucun mot de passe, jeton ou donnée privée n'est lu ni renvoyé.
- **Conservation** : le module ne stocke rien ; indication de rétention côté
  moteur : 30 jours.

### Ce qui quitte le poste

| Destination | Reçoit |
|---|---|
| `api.github.com` | le login cherché, une fois (`/users/{login}`), puis une deuxième fois si le profil existe (`/users/{login}/social_accounts`) ; avec votre adresse IP et l'User-Agent de COSINT |
| les sites des comptes liés (X, Mastodon, Bluesky, etc.) | rien : aucun lien n'est visité |
| la personne cherchée | rien de la part du module : aucun message, aucune requête directe |

Les requêtes partent de votre adresse IP, visible de GitHub ; pour une
enquête sensible, activez un VPN avant de lancer. GitHub compte ses quotas
par adresse IP : derrière un VPN partagé ils sont souvent épuisés.

### Sources, et date de lecture de leurs conditions

| Source | Requête | Conditions / robots.txt | Lu le |
|---|---|---|---|
| GitHub, profil | `GET /users/{login}` | CGU GitHub (lien plus haut) et documentation de l'endpoint (<https://docs.github.com/en/rest/users/users#get-a-user>) ; `robots.txt` de `api.github.com` absent (404) | `robots.txt` : 2026-11-09 ; date de lecture des conditions non consignée |
| GitHub, comptes sociaux liés | `GET /users/{login}/social_accounts` | documentation de l'endpoint (<https://docs.github.com/en/rest/users/social-accounts#list-social-accounts-for-a-user>) ; CGU **non relues** (voir plus haut) ; `robots.txt` : même hôte, constat du 2026-11-09 non refait | conditions : non relues |
| GitHub, limites de débit | — | <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api> | date non consignée |

### Procédure de retrait

Sur demande de GitHub ou d'une personne concernée : retirer le module
(`modules/github_profile/`) ou l'hôte de `scope.domains`, incrémenter la
version et le mentionner dans `CHANGELOG.md`.

La deuxième requête (comptes sociaux liés) peut être retirée seule : retirer
l'appel à `_social` de `run()`, `account_handle` de `pii_classes` et le
second paragraphe de `legal_notice`, incrémenter la version, régénérer
l'index du Market (la notice des modules livrés y est reprise) et le
mentionner dans `CHANGELOG.md`.

## EN

This module queries GitHub's public, documented REST API without
authentication, within the public limit of 60 requests per hour: one request
per target, two when the profile exists.

1. `GET https://api.github.com/users/{login}`: the public profile.
2. Only when the profile exists (200 response with `login` and `id`):
   `GET https://api.github.com/users/{login}/social_accounts`, the social
   accounts the user chose to display on their profile. The module visits
   none of those links.

Only information the user chose to make public on their profile is read. The
login of the second request is the target's, validated and encoded as for the
first: no value returned by GitHub goes into an address.

- **GDPR legal basis**: legitimate interest (art. 6.1.f) on data voluntarily
  published by its owner.
- **Terms of Service**: <https://docs.github.com/en/site-policy/github-terms/github-terms-of-service>
  — official API only, no rate-limit circumvention (no token, no IP or
  User-Agent rotation).
- **Terms not re-read (2026-11-10)**: for the second request
  (`/social_accounts`, taken over in 1.1.0 from the former Market module
  "GitHub Linked Social Accounts"), the terms page was not re-read when the
  code was written (2026-11-10). The assessment relies on that of the first
  request, which uses the same API on the same basis, and on the Market
  selection report, which quotes this address from memory. A human read is
  needed before release.
- **robots.txt**: `https://api.github.com/robots.txt` returns 404 (checked
  2026-11-09), so access is allowed; `strict` policy, no exceptions,
  `robots_override: false`. Same host for both requests.
- **Rate and shared quota**: 0.5 request/s, burst 2; one request per target,
  two when the profile exists (both fit in the burst). GitHub's public limit
  is 60 requests per hour per IP address; this module and the included
  modules `avatar_owner_lookup` and `email_footprint` all draw on it. When it
  is reached (403/429 with `X-RateLimit-Remaining: 0`, or a secondary limit
  with `Retry-After`) on either request, the module stops and reports the
  delay; if it happens on the second one, the profile results already read
  are kept.
- **Data read**:
  - profile: profile URL, login, display name, avatar, website, public
    profile email, linked X account, company, location, bio, creation date,
    public repository and follower counts;
  - linked accounts: profile addresses on other networks (X, Mastodon,
    Bluesky, Instagram, LinkedIn, etc.) and the handle read from each
    address, 20 at most. These links are declared by the person; GitHub does
    not check that they belong to them. The module does not visit them.

  No password, token or private data is read or returned.
- **Retention**: the module stores nothing; engine retention hint: 30 days.

### What leaves the computer

| Destination | Receives |
|---|---|
| `api.github.com` | the searched login, once (`/users/{login}`), then a second time when the profile exists (`/users/{login}/social_accounts`); with your IP address and COSINT's User-Agent |
| the linked accounts' sites (X, Mastodon, Bluesky, etc.) | nothing: no link is visited |
| the person searched | nothing from the module: no message, no direct request |

Requests leave from your own IP address, which GitHub can see; for a
sensitive investigation, turn on a VPN first. GitHub counts its quotas per IP
address: behind a shared VPN they are often spent.

### Sources, and when their terms were read

| Source | Request | Terms / robots.txt | Read on |
|---|---|---|---|
| GitHub, profile | `GET /users/{login}` | GitHub Terms of Service (link above) and endpoint documentation (<https://docs.github.com/en/rest/users/users#get-a-user>); `robots.txt` of `api.github.com` absent (404) | `robots.txt`: 2026-11-09; date the terms were read not recorded |
| GitHub, linked social accounts | `GET /users/{login}/social_accounts` | endpoint documentation (<https://docs.github.com/en/rest/users/social-accounts#list-social-accounts-for-a-user>); Terms **not re-read** (see above); `robots.txt`: same host, 2026-11-09 check not repeated | terms: not re-read |
| GitHub, rate limits | — | <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api> | date not recorded |

### Takedown

On request from GitHub or a data subject: remove the module
(`modules/github_profile/`) or the host from `scope.domains`, bump the
version and note it in `CHANGELOG.md`.

The second request (linked social accounts) can be removed on its own: drop
the `_social` call from `run()`, `account_handle` from `pii_classes` and the
second paragraph of `legal_notice`, bump the version, regenerate the Market
index (it carries the notice of included modules) and note it in
`CHANGELOG.md`.
