# Périmètre légal — wayback_snapshots

## FR

Ce module lit uniquement les métadonnées d'archivage publiques de la Wayback
Machine (API de disponibilité et serveur CDX documentés par Internet Archive),
sans clé et en lecture seule : aucune demande d'archivage n'est envoyée.

- **Base RGPD** : intérêt légitime (article 6.1.f) sur des pages web publiques.
  Les données renvoyées sont des métadonnées techniques (dates de capture,
  adresses d'instantanés, hôte archivé), pas des données de profil.
- **CGU** : respect des conditions d'utilisation d'Internet Archive
  (<https://archive.org/about/terms.php>). Aucun appel à Save Page Now, aucune
  requête `matchType=domain` (coûteuse pour le service).
- **robots.txt** : politique stricte, aucune exception. `archive.org` n'interdit
  que `/control/` et `/report/` ; `web.archive.org/robots.txt` répond 404
  (accès autorisé). Vérifié le 2026-11-09.
- **Débit** : 0,25 requête/s par hôte (rafale 2), conformément à la demande
  d'Internet Archive (environ 15 requêtes/minute au plus). 3 requêtes par cible.
- **Données sensibles** : aucune donnée d'authentification, aucun mot de passe,
  aucun contenu de page n'est récupéré — seulement l'index d'archivage.

### Procédure de retrait

Internet Archive peut demander le retrait de son service du périmètre :
retirer `archive.org` et `web.archive.org` de `scope.domains` dans
`manifest.yaml`, incrémenter la version et le noter dans `CHANGELOG.md`.
Les demandes d'exclusion d'un site de l'archive elle-même relèvent
d'Internet Archive (info@archive.org), pas de COSINT.

## EN

This module reads only the public archival metadata of the Wayback Machine
(Availability API and CDX server documented by the Internet Archive), without a
key and read-only: no capture request is ever sent.

- **GDPR basis**: legitimate interest (art. 6.1.f) on public web pages. The
  returned data is technical metadata (capture dates, snapshot addresses,
  archived host), not profile data.
- **Terms**: it respects the Internet Archive Terms of Use. It never calls
  Save Page Now and never uses `matchType=domain`.
- **robots.txt**: strict policy, no exception. `archive.org` disallows only
  `/control/` and `/report/`; `web.archive.org/robots.txt` returns 404 (allowed).
  Checked on 2026-11-09.
- **Rate**: 0.25 request/s per host (burst 2), in line with the Internet
  Archive's request of about 15 requests per minute or less. 3 requests per target.
- **Sensitive data**: no credentials, no passwords, no page content — only the
  archive index.

### Takedown

The Internet Archive can ask for its service to be removed from scope: remove
both hosts from `scope.domains`, bump the version and note it in `CHANGELOG.md`.
Requests to exclude a site from the archive itself go to the Internet Archive.
