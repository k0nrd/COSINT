# Périmètre légal — keybase_profile / Legal scope

## Français

Ce module lit l'API publique documentée de Keybase (`user/lookup`) sans
compte ni clé. Les preuves d'identité renvoyées ont été publiées et signées
volontairement par le titulaire du compte. Base légale : intérêt légitime
(RGPD art. 6.1.f) sur des données publiques. Respect des CGU Keybase et de
robots.txt, débit prudent, aucune conservation par le module.

- **Source** : <https://keybase.io/docs/api/1.0/call/user/lookup>
- **CGU** : <https://keybase.io/docs/terms>
- **robots.txt** : `User-agent: *` sans `Disallow` (vérifié le 2026-11-09) ;
  politique `strict`, aucune exception déclarée.
- **Débit** : 0,5 requête/s, rafale 2, une seule requête par cible.
- **Données remontées** : URL de profil, nom d'utilisateur, nom complet,
  lieu, bio, et pour chaque preuve valide : compte lié (nom + URL), domaine
  DNS prouvé, site web prouvé.
- **Données jamais remontées** : aucun mot de passe, aucun secret, aucune
  clé ni signature, ni le champ technique `salt` renvoyé par l'API ; pas
  d'e-mail ni de téléphone.
- **Retrait** : retirer `keybase.io` de `scope.domains` ou supprimer le
  dossier du module (un commit, mention dans `CHANGELOG.md`).

## English

This module reads Keybase's public, documented API (`user/lookup`) without
an account or key. The identity proofs returned were published and signed
voluntarily by the account holder. Legal basis: legitimate interest (GDPR
art. 6.1.f) on public data. It respects the Keybase Terms and robots.txt,
uses a conservative rate and retains nothing.

- **Source**: <https://keybase.io/docs/api/1.0/call/user/lookup>
- **Terms**: <https://keybase.io/docs/terms>
- **robots.txt**: `User-agent: *` with no `Disallow` (checked 2026-11-09);
  `strict` policy, no declared exceptions.
- **Rate**: 0.5 request/s, burst 2, a single request per target.
- **Returned data**: profile URL, username, full name, location, bio, and
  for each valid proof: linked account (name + URL), proven DNS domain,
  proven website.
- **Never returned**: no password, secret, key or signature, nor the
  technical `salt` field of the API response; no email or phone.
- **Takedown**: remove `keybase.io` from `scope.domains` or delete the
  module folder (one commit, noted in `CHANGELOG.md`).
