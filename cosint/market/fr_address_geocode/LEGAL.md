# Périmètre légal — fr_address_geocode

## FR

Ce module envoie l'adresse (ou le nom de commune) saisie au service public de
géocodage de la Géoplateforme, opéré par l'IGN, et lit la réponse issue de la
Base Adresse Nationale (BAN). Sans clé, en lecture seule, une requête par cible :
`GET https://data.geopf.fr/geocodage/search?q=<adresse>&limit=1`.

- **Source** : service de géocodage de la Géoplateforme (`data.geopf.fr`),
  documenté sur
  <https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/geocodage/>
  (description OpenAPI : <https://data.geopf.fr/geocodage/openapi>).
- **Conditions d'utilisation** : <https://cartes.gouv.fr/cgu/> (l'ancienne
  adresse <https://geoservices.ign.fr/cgu-licences> y redirige).
  **Relues le 2026-11-10** par l'auteur du module, à travers un outil qui
  résume la page (lecture indirecte, pas une lecture juridique mot à mot),
  version affichée « 15 octobre 2024 ». Points retenus :
  - l'utilisation des géodonnées et géoservices de la Géoplateforme est
    gratuite, sauf licence spécifique ;
  - les données sont soumises à la licence choisie par leur fournisseur, à
    défaut la Licence Ouverte / Open Licence Etalab ; la BAN est diffusée sous
    Licence Ouverte 2.0 (ce dernier point vient du rapport de sélection, il n'a
    pas été relu sur la page de la BAN) ;
  - limite d'usage du géocodage : 50 requêtes par seconde et par adresse IP ;
    un dépassement renvoie une erreur 429 et un blocage temporaire ;
  - il est interdit de nuire au bon fonctionnement des API.

  Seconde lecture le 2026-11-10 par le relecteur du module, de la même façon
  indirecte (outil qui résume la page) : même version, mêmes points, et la
  durée du blocage après un dépassement y est donnée à 5 secondes.
- **Débit du module** : 1 requête/s au plus (rafale 1), très en dessous de la
  limite publiée. Aucune nouvelle tentative côté module.
- **robots.txt** : politique stricte, aucune exception.
  `https://data.geopf.fr/robots.txt` répondait 404 (donc aucun interdit) lors du
  relevé du 2026-11-09 ; le moteur le relit à chaque exécution.
- **Base RGPD** : intérêt légitime (article 6.1.f). La réponse ne contient aucun
  nom d'occupant : adresse normalisée, code postal, commune, arrondissement,
  code INSEE, département et région, type de résultat, identifiant BAN,
  coordonnées, score. Une adresse postale peut toutefois être le domicile d'une
  personne physique et devient alors une donnée personnelle dans votre enquête.
- **Ce qui sort de votre poste** : le texte saisi (l'adresse recherchée) est
  transmis à l'IGN, avec l'adresse IP de votre connexion. Rien d'autre.
- **Données sensibles** : aucune donnée d'authentification, aucun géocodage
  inverse, aucun traitement par lot.

### Procédure de retrait

L'IGN peut demander le retrait de son service du périmètre : retirer
`data.geopf.fr` de `scope.domains` dans `manifest.yaml`, incrémenter la version
et régénérer l'index du Market. Les demandes de correction d'une adresse de la
BAN relèvent de la commune concernée et de la BAN, pas de COSINT.

## EN

This module sends the address (or town name) you typed to the public geocoding
service of the French Géoplateforme, run by IGN, and reads the answer taken from
the national address base (BAN). No key, read-only, one request per target.

- **Source**: Géoplateforme geocoding service (`data.geopf.fr`), documented at
  the address given above.
- **Terms of use**: <https://cartes.gouv.fr/cgu/>. **Re-read on 2026-11-10** by
  the module author through a tool that summarises the page (an indirect
  reading, not a word-for-word legal review), version shown "15 October 2024".
  Retained points: use of Géoplateforme geodata and geoservices is free unless a
  specific licence applies; data follows the licence chosen by its provider,
  Etalab Open Licence by default (the BAN is published under Open Licence 2.0
  according to the selection report; that point was not re-read on the BAN
  site); geocoding is limited to 50 requests per second per IP address, and
  exceeding it returns a 429 error with a temporary block; harming the proper
  functioning of the APIs is forbidden. A second reading by the module reviewer
  on the same day, through the same kind of summarising tool, gave the same
  version and points, and a block of 5 seconds after the limit is exceeded.
- **Module rate**: 1 request/s at most (burst 1). No retry inside the module.
- **robots.txt**: strict policy, no exception. `https://data.geopf.fr/robots.txt`
  answered 404 (nothing disallowed) when sampled on 2026-11-09; the engine reads
  it again on every run.
- **GDPR basis**: legitimate interest (art. 6.1.f). The answer holds no occupant
  name: normalised address, postcode, town, district, INSEE code, département
  and region, result type, BAN identifier, coordinates, score. A postal address
  can still be a natural person's home and is then personal data in your
  investigation.
- **What leaves your machine**: the text you typed (the address searched) is
  sent to IGN, together with the IP address of your connection. Nothing else.

### Takedown

IGN can ask for its service to be removed from scope: remove `data.geopf.fr`
from `scope.domains`, bump the version and regenerate the Market index.
