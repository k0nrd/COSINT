# Périmètre légal — gleif_lei

## FR

Ce module lit uniquement l'index public des identifiants d'entité juridique
(LEI) publié par la GLEIF (Global Legal Entity Identifier Foundation), sans clé
et en lecture seule, à raison d'une requête par recherche.

- **Source** : `https://api.gleif.org/api/v1/lei-records` (API publique de la
  GLEIF, sans inscription).
- **Conditions d'utilisation** : « LEI Data Terms of Use »,
  <https://www.gleif.org/en/meta/lei-data-terms-of-use>. Page relue le
  2026-11-10 lors de l'écriture de ce module, au travers d'un outil qui en a
  restitué le contenu résumé avec citations (pas de lecture directe du HTML).
  Points retenus : les données sont fournies sous licence CC0 (section II.3) ;
  le service d'accès est gratuit (II.2) ; il est interdit de revendiquer des
  droits sur les données LEI (IV.1.a), de contourner les restrictions
  techniques (IV.1.b) et de laisser croire qu'un produit est fourni ou soutenu
  par la GLEIF (IV.2, IV.3). La page ne fixe aucune limite de débit.
- **Débit** : 0,5 requête/s (rafale 2), une requête par cible. La limite de
  60 requêtes par minute citée dans l'étude préalable vient de mémoire et n'a
  pas été relue sur une page officielle : le débit retenu reste très en dessous.
- **robots.txt** : politique stricte, aucune exception. `api.gleif.org/robots.txt`
  répondait `User-agent: *` / `Disallow:` (tout autorisé) le 2026-11-09, relevé
  fait lors de l'étude préalable ; non revérifié depuis.
- **Base RGPD** : intérêt légitime (article 6.1.f). L'index décrit des personnes
  morales : nom légal, LEI, numéro de registre, adresse légale, pays, statuts.
- **Données personnelles** : un entrepreneur individuel peut détenir un LEI et
  figurer dans l'index sous son propre nom. Le module remonte alors le nom
  publié mais jamais l'adresse (catégorie `SOLE_PROPRIETOR`). Aucune autre
  donnée de personne physique n'est lue.
- **Ce qui est envoyé** : le nom ou le LEI saisi, à `api.gleif.org` uniquement.
- **Valeurs qui ne sont pas des noms** : le module est proposé sur les
  fiches « identifiant unique ». Un SIREN ou un SIRET, un numéro de TVA ou
  d'un registre étranger, un compte bancaire, un numéro de pièce, de sécurité
  sociale ou de téléphone, une plaque, un nom d'hôte, une date ou une adresse
  de portefeuille n'est pas envoyé à la GLEIF, ni comme LEI ni en recherche
  plein texte (voir README, « Cible »). Seuls partent un LEI à clé de
  contrôle valide et un texte qui a la forme d'un nom. Six chiffres qui se
  suivent, même séparés par des espaces, points, barres ou tirets, quelle
  que soit leur écriture, et même précédés d'un libellé (« Numéro de
  sécurité sociale 1 85 … »), ne partent jamais comme nom : une société dont
  le nom en contient se cherche par son LEI. Une plaque française
  (« AB 123 CD ») ou un numéro de passeport français (« 18 AV 12345 »),
  même coupés par des espaces et même précédés d'un libellé, ne partent
  jamais comme nom non plus. Sans le mot « LEI » devant, une
  valeur n'est lue comme LEI que si elle est écrite d'un seul bloc, sans
  espace, et n'est pas faite de lettres puis seulement de chiffres : un LEI
  écrit avec des espaces se saisit avec « LEI » devant. Cette règle reste
  une heuristique. Peuvent encore partir : en recherche plein texte, un
  numéro de cinq chiffres groupés au plus, un pseudo avec deux chiffres au
  plus, une date écrite en lettres, une plaque étrangère ou d'un ancien
  format écrite avec des espaces (« B AB 1234 », « 123 ABC 75 »), un
  numéro dont les chiffres sont séparés par un autre signe (virgule,
  apostrophe, point médian…) et précédé d'un libellé plus long que lui ; en
  lecture directe, un libellé collé au numéro sans espace qui fait avec lui
  20 caractères et passe la clé LEI par hasard, une fois sur 97, ou ce qui
  suit le prénom ou le nom « Lei », pris pour le mot « LEI » (voir README,
  « Limites »).
- **Indépendance** : COSINT n'est ni fourni ni soutenu par la GLEIF ni par une
  unité opérationnelle locale (LOU).

### Procédure de retrait

La GLEIF peut demander le retrait de son service du périmètre : désinstaller le
module depuis le Market, ou retirer `api.gleif.org` de `scope.domains` dans
`manifest.yaml` et incrémenter la version. La correction ou la contestation
d'un enregistrement LEI relève de la GLEIF et de l'émetteur du LEI, pas de
COSINT.

## EN

This module reads only the public Legal Entity Identifier (LEI) index published
by GLEIF (Global Legal Entity Identifier Foundation), without a key and
read-only, with one request per lookup.

- **Source**: `https://api.gleif.org/api/v1/lei-records` (GLEIF public API, no
  registration).
- **Terms**: "LEI Data Terms of Use",
  <https://www.gleif.org/en/meta/lei-data-terms-of-use>. Page re-read on
  2026-11-10 while writing this module, through a tool that returned a quoted
  summary of it (the HTML was not read directly). Points kept: the data is
  provided under the CC0 licence (section II.3); the access service is free
  (II.2); users must not claim rights in LEI data (IV.1.a), circumvent technical
  restrictions (IV.1.b) or give the impression that a product is provided or
  supported by GLEIF (IV.2, IV.3). The page states no rate limit.
- **Rate**: 0.5 request/s (burst 2), one request per target. The limit of 60
  requests per minute quoted in the preliminary study came from memory and was
  not re-read on an official page: the chosen rate stays far below it.
- **robots.txt**: strict policy, no exception. `api.gleif.org/robots.txt`
  answered `User-agent: *` / `Disallow:` (everything allowed) on 2026-11-09,
  recorded during the preliminary study; not re-checked since.
- **GDPR basis**: legitimate interest (art. 6.1.f). The index describes legal
  entities: legal name, LEI, registry number, legal address, country, statuses.
- **Personal data**: a sole proprietor can hold an LEI and be listed under
  their own name. The module then returns the published name but never the
  address (category `SOLE_PROPRIETOR`). No other data about natural persons is
  read.
- **What is sent**: the name or LEI you enter, to `api.gleif.org` only.
- **Values that are not names**: the module is offered on "unique
  identifier" cards. A SIREN or SIRET, a VAT or foreign register number, a
  bank account, a document, social security or phone number, a plate, a host
  name, a date or a wallet address is not sent to GLEIF, neither as an LEI
  nor as a full-text search (see the README, section "Cible"). Only an LEI
  with a valid check digit and a text shaped like a name are sent. Six
  digits in a row, even split by spaces, dots, slashes or dashes, whatever
  the script they are written in, and even after a label ("Numéro de
  sécurité sociale 1 85 …"), are never sent as a name: a company whose name
  contains them is looked up by its LEI. A French plate ("AB 123 CD") or
  French passport number ("18 AV 12345"), even split by spaces and even
  after a label, is never sent as a name either. Without the word "LEI" in
  front, a
  value is read as an LEI only when it is written as one block, with no
  space, and is not made of letters followed only by digits: an LEI written
  with spaces is entered with "LEI" in front. This rule remains a heuristic.
  What can still be sent: as a full-text search, a number of five grouped
  digits at most, a nickname with two digits at most, a date written in
  words, a foreign or old-format plate written with spaces ("B AB 1234",
  "123 ABC 75"), a number whose digits are split by
  another sign (comma, apostrophe, middle dot…) after a label longer than
  the number; as a direct lookup, a label stuck to the number with no space
  that makes 20 characters with it and passes the LEI check digit by
  chance, once in 97 times, or what follows the first name or surname
  "Lei", taken for the word "LEI" (see the README, section "Limites").
- **Independence**: COSINT is neither provided nor supported by GLEIF or by any
  Local Operating Unit (LOU).

### Takedown

GLEIF can ask for its service to be removed from scope: uninstall the module
from the Market, or remove `api.gleif.org` from `scope.domains` in
`manifest.yaml` and bump the version. Correcting or challenging an LEI record
is a matter for GLEIF and the LEI issuer, not for COSINT.
