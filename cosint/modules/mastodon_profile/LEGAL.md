# Perimetre legal — mastodon_profile

Module de reference de la passe 1 du SDK. Interroge publiquement une instance
Mastodon declaree via son endpoint documente `/api/v1/accounts/lookup` et le
protocole WebFinger standard.

## Base juridique

- **Base RGPD** : interet legitime (article 6.1.f) sur des donnees publiees
  publiquement par leur titulaire.
- **CGU** : respect strict des Terms of Service de l'instance cible
  (par defaut mastodon.social).
- **robots.txt** : politique strict. Pas d'exceptions declarees.

## Donnees collectees

- Handle public, nom affiche, URL de profil, avatar URL, derniere activite
  publique, nombre de followers.
- Aucune donnee privee, aucune donnee d'authentification, aucun mail/telephone.

## Procedure de retrait

L'instance peut demander a etre retiree du scope du module. La procedure est
en un commit :

1. Editer `modules/mastodon_profile/manifest.yaml` : retirer l'host de
   `scope.domains`.
2. Bump version patch + commit + mention dans `CHANGELOG.md`.

Contact : voir README.md.
