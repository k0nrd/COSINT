# Perimetre legal — devto_profile

## Français

Ce module interroge l'API publique documentée Forem v1 de dev.to
(`GET /api/users/by_username`), sans clé, pour lire un profil que son
titulaire a rendu public. Base légale : intérêt légitime (RGPD art. 6.1.f).
Respect des CGU de DEV Community (<https://dev.to/terms>) et de robots.txt,
débit prudent (0,5 requête/s, rafale 2), aucune conservation.

- **robots.txt** (vérifié le 2026-11-09) : dev.to n'interdit que des chemins
  de recherche, d'authentification et de modération ; `/api/users/by_username`
  est autorisé. Politique `strict`, aucune exception déclarée.
- **Données lues** : identifiant, nom affiché, site web, comptes GitHub et X
  déclarés par le titulaire, avatar, localisation libre, bio, date d'inscription.
- **Jamais** : e-mail, mot de passe, jeton, donnée d'authentification ou
  contenu privé. Aucune page derrière connexion.
- **Arrêt propre** sur challenge Cloudflare (Blocked) et sur 429 (TransientError,
  sans relance côté module).

### Procédure de retrait

Retirer `dev.to` de `scope.domains` dans `manifest.yaml` (ou supprimer le
dossier du module), incrémenter la version et le noter dans `CHANGELOG.md`.

## English

This module queries dev.to's public, documented Forem v1 API
(`GET /api/users/by_username`), without a key, to read a profile its owner
made public. Legal basis: legitimate interest (GDPR art. 6.1.f). It respects
the DEV Community Terms (<https://dev.to/terms>) and robots.txt, uses a
conservative rate (0.5 req/s, burst 2) and retains nothing.

- **robots.txt** (checked 2026-11-09): dev.to only disallows search, auth and
  moderation paths; `/api/users/by_username` is allowed. Policy `strict`, no
  exceptions.
- **Data read**: username, display name, website, GitHub and X accounts the
  owner declared, avatar, free-text location, bio, join date.
- **Never**: email, password, token, credentials or private content. No
  logged-in pages.
- **Clean stop** on Cloudflare challenges (Blocked) and on 429
  (TransientError, no module-side retry).

### Takedown

Remove `dev.to` from `scope.domains` in `manifest.yaml` (or delete the module
folder), bump the version and record it in `CHANGELOG.md`.
