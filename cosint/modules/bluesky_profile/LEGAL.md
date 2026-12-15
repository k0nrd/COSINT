# Périmètre légal — bluesky_profile

## Français

Ce module interroge l'API publique officielle du réseau Bluesky (AppView AT
Protocol, `app.bsky.actor.getProfile`), documentée et ouverte sans
authentification, dont le robots.txt autorise explicitement l'accès. Seul le
profil public que le titulaire a publié est lu. Base légale : intérêt
légitime (RGPD art. 6.1.f). Respect des CGU Bluesky et des signaux de
limitation (HTTP 429).

- **Hôte interrogé** : `public.api.bsky.app` uniquement (une requête par
  cible). `plc.directory` n'est pas interrogé en v1.
- **robots.txt** (vérifié le 2026-11-09) : « Crawling the public parts of the
  API is allowed […] User-agent: * / Allow: / ». Politique `strict`, aucune
  exception déclarée.
- **CGU** : <https://bsky.social/about/support/tos>.
- **Données collectées** : URL de profil, handle, domaine personnalisé du
  handle, nom affiché, URL d'avatar, bio et URLs qu'elle contient, site web
  déclaré, DID, nombre d'abonnés, date de création du compte.
- **Jamais** : aucune donnée privée, aucun identifiant de connexion, aucun
  mot de passe, aucune publication, aucun message privé.
- **Rétention indicative** : 30 jours.

## English

This module queries the Bluesky network's official public API (AT Protocol
AppView, `app.bsky.actor.getProfile`), documented and open without
authentication, whose robots.txt explicitly allows access. Only the public
profile published by its owner is read. Legal basis: legitimate interest
(GDPR art. 6.1.f). It respects the Bluesky Terms and rate-limit signals
(HTTP 429).

- **Host contacted**: `public.api.bsky.app` only (one request per target).
  `plc.directory` is not queried in v1.
- **robots.txt** (checked 2026-11-09): "Crawling the public parts of the API
  is allowed […] User-agent: * / Allow: /". Policy `strict`, no exceptions.
- **Terms**: <https://bsky.social/about/support/tos>.
- **Collected**: profile URL, handle, custom handle domain, display name,
  avatar URL, bio and the URLs it contains, declared website, DID, follower
  count, account creation date.
- **Never**: no private data, no login credentials, no passwords, no posts,
  no direct messages.
- **Retention hint**: 30 days.

## Procédure de retrait / Takedown

Retirer `public.api.bsky.app` de `scope.domains` (ou supprimer le dossier du
module), incrémenter la version et le mentionner dans `CHANGELOG.md`.
Contact : voir `README.md`.
