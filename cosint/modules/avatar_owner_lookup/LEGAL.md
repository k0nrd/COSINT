# Périmètre légal — avatar_owner_lookup

## Français

Ce module ne fait **aucune recherche d'image inversée** : il lit l'identifiant
de compte inscrit dans l'adresse d'un avatar GitHub ou Mastodon, puis interroge
l'API publique documentée de la plateforme concernée (GitHub REST
`GET /user/{id}`, Mastodon `GET /api/v1/accounts/{id}`) sans clé. L'image
n'est jamais téléchargée et les CDN d'avatars (`avatars.githubusercontent.com`,
`files.mastodon.social`) ne sont jamais contactés. Seules des informations de
profil publiées volontairement sont lues.

- **Base RGPD** : intérêt légitime (article 6.1.f).
- **CGU** : GitHub Terms of Service
  (<https://docs.github.com/en/site-policy/github-terms/github-terms-of-service>)
  et conditions de mastodon.social (<https://mastodon.social/terms>). Accès
  anonyme dans la limite publique (60 requêtes/heure pour GitHub), débit
  0,5 requête/s.
- **robots.txt** : politique stricte, aucune exception. `api.github.com/robots.txt`
  répond 404 (accès autorisé) ; le robots.txt de mastodon.social ne bloque que
  des robots d'IA nommés et autorise `/api/v1/accounts/` (vérifié le 2026-11-09).
- **Données lues** : URL de profil, identifiant, nom ou nom affiché, avatar,
  sites web publiés, e-mail public du profil GitHub s'il est rendu public,
  entreprise, localisation, date de création du compte.
- **Jamais** : mot de passe, jeton, donnée privée, contenu de l'image.
- **Conservation** : le module ne conserve rien ; indication de rétention 30 jours
  pour les résultats côté application.

## English

This module performs **no reverse-image search**: it reads the account ID
embedded in a GitHub or Mastodon avatar URL, then queries that platform's
public, documented API (GitHub REST `GET /user/{id}`, Mastodon
`GET /api/v1/accounts/{id}`) without a key. The image is never downloaded and
the avatar CDNs are never contacted. Only voluntarily published profile
information is read.

- **Legal basis (GDPR)**: legitimate interest (art. 6.1.f).
- **Terms**: GitHub Terms of Service and mastodon.social terms; anonymous access
  within the public limits, 0.5 request/s.
- **robots.txt**: strict policy, no exceptions (api.github.com returns 404;
  mastodon.social allows `/api/v1/accounts/`).
- **Never collected**: passwords, tokens, private data, image content.

## Procédure de retrait / Takedown

Une plateforme peut demander à être retirée : retirer son hôte de
`scope.domains` dans `manifest.yaml`, supprimer la branche correspondante de
`module.py`, bump de version patch et mention dans `CHANGELOG.md`.
A platform may request removal: drop its host from `scope.domains`, remove the
matching branch in `module.py`, bump the patch version and log it in the
changelog.
