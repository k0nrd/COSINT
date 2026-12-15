# Périmètre légal — openpgp_key_lookup

## FR

Ce module interroge l'API publique et documentée VKS de keys.openpgp.org
(une requête par adresse, sans clé d'accès). Une adresse n'y est trouvable
qu'après confirmation par son titulaire : seules des données publiées
volontairement sont renvoyées (empreinte de clé, nom déclaré dans la clé,
date de création). La recherche n'envoie aucun message au titulaire.
Base légale : intérêt légitime (RGPD art. 6.1.f). robots.txt respecté ;
débit limité à une requête toutes les cinq secondes.

### Source et conditions

- **Source** : keys.openpgp.org, serveur de clés OpenPGP à adresses vérifiées.
- **Documentation de l'API** : <https://keys.openpgp.org/about/api>
  (interface VKS, point d'accès `GET /vks/v1/by-email/{adresse}`).
- **Politique de confidentialité / conditions** :
  <https://keys.openpgp.org/about/privacy>.
- **Conditions non relues** (*terms not re-read*) : ces deux pages n'ont
  **pas** été relues en ligne lors de l'écriture du module (2026-11-10).
  Ce qui est écrit ici vient de l'étude préalable du 2026-11-09, qui citait
  ces pages de mémoire. Une relecture humaine est à faire avant diffusion.
- **robots.txt** : `https://keys.openpgp.org/robots.txt` répondait 404 le
  2026-11-09 (relevé de l'étude préalable) : aucune règle, accès autorisé.
  Le module tourne au tier `local`, où robots.txt est toujours appliqué par
  le moteur ; aucune exception n'est déclarée.

### Base juridique

- **RGPD** : intérêt légitime (art. 6.1.f). Le service ne rend une adresse
  consultable qu'après un courriel de confirmation envoyé à son titulaire :
  la publication est volontaire.
- **Niveau PII** : moyen — le module relie une adresse e-mail à une identité
  (nom déclaré dans la clé) et à une empreinte de clé.

### Données transmises et collectées

- **Transmis au service** : l'adresse e-mail recherchée (dans l'URL), rien
  d'autre. Le titulaire de la clé n'est pas prévenu et ne reçoit rien.
- **Collecté** : empreinte de la clé (`pgp_fingerprint`), lien vers la clé
  publique (`url`), nom déclaré dans chaque identité de la clé (`name`,
  cinq au plus), date de création de la clé (`created_at`).
- **Jamais** : le contenu de la clé n'est ni stocké ni analysé au-delà de
  ses douze premiers octets ; aucune adresse e-mail n'est renvoyée (les
  adresses des identités sont tronquées par le serveur et ne servent qu'à
  une comparaison locale avec la cible).

### Limites d'usage

- Une requête par cible, 0,2 requête/s, aucune nouvelle tentative
  automatique. L'étude préalable indique que le service limite les
  recherches par adresse : pas d'usage en masse.
- Le nom d'une identité est **déclaré par le titulaire** ; le service ne
  vérifie que l'adresse.

### Retrait

Pour retirer la source : désinstaller le module depuis le Market, ou
supprimer l'hôte de `scope.domains` dans `manifest.yaml` et incrémenter la
version.

## EN

This module queries the public, documented VKS API of keys.openpgp.org (one
request per address, no access key). An address can only be found there
after its owner confirmed it: only voluntarily published data is returned
(key fingerprint, name declared in the key, creation date). The lookup sends
no message to the key owner. Legal basis: legitimate interest (GDPR art.
6.1.f). robots.txt is honoured; the rate is limited to one request every
five seconds.

- Source: keys.openpgp.org, an OpenPGP key server with verified addresses.
- API documentation: <https://keys.openpgp.org/about/api>
- Privacy policy / terms: <https://keys.openpgp.org/about/privacy>
- **Terms not re-read**: neither page was re-read online when this module
  was written (2026-11-10). The statements above come from the preliminary
  study of 2026-11-09, which quoted them from memory. A human read is
  required before release.
- robots.txt: answered 404 on 2026-11-09 (log of the preliminary study), so
  no rule applies; the module runs at the `local` tier, where the engine
  always enforces robots.txt.
- Sent to the service: the searched e-mail address only.
- PII level: medium (e-mail-to-identity link). No e-mail address is ever
  returned; the key material itself is neither stored nor analysed beyond
  its first twelve bytes.
