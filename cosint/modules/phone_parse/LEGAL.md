# Périmètre légal — phone_parse

## Français

Hors ligne : aucune requête ne quitte votre poste, votre adresse IP n'est vue
par personne. Le module déduit du seul numéro son format, son pays, sa zone,
son type de ligne et son fuseau horaire grâce à la bibliothèque libre
libphonenumber (Apache-2.0). Pour un numéro du plan français, il ajoute ce que
publie l'ARCEP (fichiers embarqués, Licence Ouverte) : l'attributaire
d'origine de la tranche, la date d'attribution et la catégorie d'usage de la
tranche. Ces informations décrivent une tranche de numéros, jamais une
personne ; la portabilité n'est pas visible, l'opérateur actuel peut donc être
différent. Aucun service tiers, aucun annuaire inversé. Base légale : intérêt
légitime (RGPD art. 6.1.f) ; métadonnées publiques du plan de numérotation.

- **Base RGPD** : intérêt légitime (article 6.1.f). Le numéro analysé est
  fourni par l'utilisateur ; le module n'y ajoute que des métadonnées
  publiques des plans de numérotation (ITU-T E.164, plan français).
- **Sources** :
  - bibliothèque `phonenumbers` (portage Python de libphonenumber de Google),
    licence Apache-2.0 :
    <https://github.com/daviddrysdale/python-phonenumbers/blob/dev/LICENSE> ;
  - ARCEP, jeux de données « Ressources en numérotation téléphonique » et
    « Identifiants de communications électroniques » publiés sur data.gouv.fr
    sous « Licence Ouverte / Open Licence ». Attribution, dates et
    modifications apportées : `data/NOTICE.md` et `data/dataset.lock.json`.
- **Réseau / robots.txt** : sans objet à l'exécution, aucune requête n'est
  émise (`offline: true`). L'hôte `github.com` déclaré dans `scope.domains`
  est un substitut exigé par le schéma du manifeste ; il n'est jamais
  contacté. Les fichiers ARCEP sont téléchargés à la main par le mainteneur
  (le robots.txt de l'éditeur interdit leur chemin aux robots) et livrés avec
  le module.
- **Ce que le module ne fait PAS** : identifier le titulaire, interroger un
  annuaire inversé, un HLR/opérateur, une messagerie ou une base de fuites ;
  détecter la portabilité ; localiser un appareil.
- **Données produites** : formats E.164, international et national, validité
  et raison d'invalidité, pays, code pays, zone géographique du préfixe, type
  de ligne, fuseau horaire, indicatif partagé, portabilité, portée, numéro
  court ; pour le plan français : attributaire d'origine de la tranche, date
  d'attribution, territoire, tranche non attribuée, catégorie d'usage, date
  du fichier. Les noms livrés sont des dénominations d'opérateurs ; quand
  l'attributaire inscrit au registre est une personne physique, son nom n'est
  ni livré ni affiché (le module écrit « l'attributaire de code X (nom non
  repris) »). Ni SIRET ni adresse ne sont livrés. Aucune donnée
  d'authentification.

### Retrait

Le module ne collecte rien auprès de tiers. Pour le désactiver : le
désélectionner dans l'application.

## English

Offline: no request leaves your computer, nobody sees your IP address. From
the number alone the module derives its format, country, area, line type and
time zone using the open-source libphonenumber library (Apache-2.0). For a
number of the French numbering plan it adds what ARCEP publishes (bundled
files, Licence Ouverte / Open Licence): the original holder of the range, the
allocation date and the usage category of the range. These facts describe a
range of numbers, never a person; number porting is not visible, so the
current operator may differ. No third-party service, no reverse directory.
Legal basis: legitimate interest (GDPR art. 6.1.f); public numbering-plan
metadata.

- **GDPR basis**: legitimate interest (art. 6.1.f). The number is supplied by
  the user; the module only adds public numbering-plan metadata.
- **Sources**: the `phonenumbers` library (Python port of Google's
  libphonenumber), Apache-2.0 licence; ARCEP datasets published on
  data.gouv.fr under the "Licence Ouverte / Open Licence" (attribution, dates
  and changes made: `data/NOTICE.md`, `data/dataset.lock.json`).
- **Network / robots.txt**: not applicable at run time, no request is ever
  made (`offline: true`). The `github.com` host in `scope.domains` is a
  placeholder required by the manifest schema and is never contacted. The
  ARCEP files are downloaded by hand by the maintainer (the publisher's
  robots.txt closes their path to robots) and shipped with the module.
- **What it does NOT do**: identify the subscriber, query a reverse directory,
  an HLR/carrier lookup, a messaging service or a breach database; detect
  number porting; locate a device.
- **Holder names** shipped are operator (company) names. When the registered
  holder is a natural person, the name is neither shipped nor shown (only the
  holder code is). No company number and no address is shipped.
