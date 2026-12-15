# Périmètre légal — hibp_breach_catalog / Legal scope

## FR

Ce module lit le catalogue public des fuites de **Have I Been Pwned** (API v3,
points d'accès **sans clé** `/api/v3/breaches?domain=` et `/api/v3/breach/{Name}`).

### Base juridique

- **Base RGPD** : intérêt légitime (article 6.1.f). Les données renvoyées sont
  des métadonnées sur des **organisations** victimes de fuites, pas sur des
  personnes.
- **Licence des données** : le catalogue HIBP est publié sous licence
  **CC BY 4.0** (<https://haveibeenpwned.com/API/v3#License>). Le crédit est
  assuré : chaque résultat pointe vers `https://haveibeenpwned.com/Breach/{Name}`
  et la mention légale du module cite haveibeenpwned.com.
- **CGU** : <https://haveibeenpwned.com/TermsOfUse>. Seuls les points d'accès
  documentés et gratuits sont utilisés, sans clé, sans contournement.
- **robots.txt** : politique `strict`, aucune exception. Vérifié le 2026-11-09 :
  `/api/v3/breaches` et `/api/v3/breach/` ne sont pas interdits (seuls
  `/BreachSummary`, `/account/*`, `/unifiedsearch/*`, `/optout/*`… le sont).
- **Débit** : 0,5 requête/s, rafale 1, aucune relance côté module.

### Données collectées

- Nom de la fuite, domaine de l'organisation, date de la fuite, date d'ajout
  au catalogue, nombre de comptes touchés, catégories de données exposées,
  description (texte sans HTML, 600 caractères max), liens cités dans la
  description, URL du logo (jamais téléchargé).
- **Jamais** : adresse e-mail, mot de passe, empreinte, identifiant ou toute
  donnée de compte. **Aucune recherche par e-mail** (elle exige une clé payante
  et une base légale distincte) : une cible e-mail est refusée sans requête.
- Les fuites marquées `IsSensitive` sont ignorées, comme HIBP le fait lui-même
  dans sa recherche publique.

### Procédure de retrait

HIBP peut demander le retrait du module : retirer `haveibeenpwned.com` de
`scope.domains` dans `manifest.yaml`, incrémenter la version, mentionner le
retrait dans `CHANGELOG.md`. Contact : voir README.md.

## EN

This module reads **Have I Been Pwned**'s public breach catalogue (API v3,
**keyless** `/api/v3/breaches?domain=` and `/api/v3/breach/{Name}` endpoints).

- **GDPR basis**: legitimate interest (art. 6.1.f). Output is metadata about
  breached **organisations**, not about individuals.
- **Data licence**: CC BY 4.0. Attribution is kept: every finding links to
  `https://haveibeenpwned.com/Breach/{Name}` and the legal notice credits
  haveibeenpwned.com.
- **Terms of Use**: <https://haveibeenpwned.com/TermsOfUse>. Only the free,
  documented endpoints are used; no key, no workaround.
- **robots.txt**: strict policy, no exceptions; both endpoints were allowed on
  2026-11-09.
- **Never returned**: e-mail addresses, passwords, hashes, usernames or any
  account data. **No per-email search**; e-mail targets are refused without
  any request. Breaches flagged `IsSensitive` are skipped.
- **Takedown**: remove `haveibeenpwned.com` from `scope.domains`, bump the
  version and note it in `CHANGELOG.md`.
