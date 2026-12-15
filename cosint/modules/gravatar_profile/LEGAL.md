# Perimetre legal — gravatar_profile

## FR

Ce module calcule localement l'empreinte SHA-256 de l'adresse e-mail et
interroge l'API publique et documentée Gravatar (Profiles REST API v3),
utilisable sans clé dans la limite de 100 requêtes par heure ; l'adresse
elle-même n'est jamais transmise. Seul un profil que le titulaire a rendu
public est renvoyé. Base légale : intérêt légitime (RGPD art. 6.1.f).
Respect des CGU Gravatar ; exception robots.txt documentée (la règle vise
l'indexation, pas l'usage API documenté).

### Base juridique

- **RGPD** : intérêt légitime (art. 6.1.f) ; données publiées volontairement
  par leur titulaire sur son profil Gravatar public.
- **CGU** : <https://gravatar.com/tos>. L'API Profiles est documentée pour un
  usage programmatique non authentifié (<https://docs.gravatar.com/api/profiles/rest-api/>,
  « free to use … unauthenticated requests are limited to 100 per hour »).
- **Niveau PII** : moyen — le module relie une adresse e-mail à une identité.

### Exception robots.txt (documentée)

`api.gravatar.com/robots.txt` contient `User-Agent: *` / `Disallow: /v3/`
sous le commentaire « Do not allow indexing most API endpoints », puis
`Allow: /v3/openapi`. La règle vise les robots d'indexation ; ce module
effectue une recherche unique, déclenchée par l'utilisateur, sur l'API
documentée. Le manifeste déclare donc `robots_override: true` (autorisé
uniquement pour le tier `bundled`) et l'exception dans
`legal.robots_exceptions`. Le repli `gravatar.com/avatar/{hash}?d=404` est
autorisé par robots.txt (vérifié le 2026-11-09).

Si le module n'est pas chargé au tier `bundled` (copie hors de `modules/`),
le registre le ramène au tier `local`, revalide le manifeste et le **refuse**
(erreur L004 : `robots_override` est réservé au tier `bundled`).
Aucune requête n'est alors possible : l'exception ne peut jamais s'appliquer
hors du tier `bundled`.

### Données collectées

URL de profil Gravatar, nom affiché, URL d'avatar, comptes vérifiés non
masqués (URL + identifiant), employeur, intitulé de poste, localisation,
biographie, liens publics. **Jamais** : adresse e-mail (non transmise et non
renvoyée), mot de passe, coordonnées de contact privées.

### Retrait

Pour retirer une source : supprimer l'hôte de `scope.domains` dans
`manifest.yaml`, incrémenter la version et le noter dans `CHANGELOG.md`.

## EN

This module computes the SHA-256 hash of the email locally and queries
Gravatar's public, documented Profiles REST API v3, usable without a key
within 100 requests per hour; the address itself is never sent. Only a
profile the owner made public is returned. Legal basis: legitimate interest
(GDPR art. 6.1.f). It respects the Gravatar Terms; documented robots.txt
exception (the rule targets indexing, not documented API use).

- Terms: <https://gravatar.com/tos>
- robots.txt exception: `api.gravatar.com /v3/profiles` — documented public
  REST API (docs.gravatar.com); the robots rule targets indexing. Granted only
  at the `bundled` tier; a copy outside `modules/` is clamped to `local`,
  re-validated and refused by the registry (L004: `robots_override` is
  reserved for the `bundled` tier), so it never runs.
- PII level: medium (email-to-identity link). No email, password or private
  contact data is ever returned.
