# Périmètre légal — fr_company_registry

## FR

Ce module interroge l'API publique « Recherche d'entreprises » de l'État
français, sans clé et en lecture seule : une requête `GET /search` par cible.

- **Source** : `https://recherche-entreprises.api.gouv.fr/search` — données
  INSEE (répertoire Sirene) et Registre national des entreprises, publiées par
  l'État sous Licence Ouverte 2.0.
- **Conditions d'utilisation** : documentation et conditions du service à
  l'adresse <https://recherche-entreprises.api.gouv.fr/docs/>.
  **Conditions non relues** : le 2026-11-10, la page a été demandée une fois
  mais elle est rendue par JavaScript et son texte n'a pas pu être lu. La
  licence et la limite de débit ci-dessous viennent du rapport de sélection du
  2026-11-09, qui les citait de mémoire. À relire par un humain avant
  publication.
- **robots.txt** : politique stricte, aucune exception. Le 2026-11-09,
  `https://recherche-entreprises.api.gouv.fr/robots.txt` répondait 404 (accès
  autorisé par défaut). Si le service publie un jour un fichier restrictif, le
  moteur bloquera le module sans changement de code.
- **Débit** : 1 requête/s au plus (rafale 2), une seule requête par cible. La
  limite annoncée par le service (7 requêtes/s par adresse, non revérifiée)
  est très au-dessus.
- **Base RGPD** : intérêt légitime (article 6.1.f). Les données d'entreprise
  sont publiques par la loi.
- **Données personnelles** : le nom et la fonction des dirigeants personnes
  physiques, et le nom d'un entrepreneur individuel (qui est alors le nom de
  l'entreprise), peuvent être renvoyés. Niveau déclaré : `medium`.
  - Les dates et années de naissance présentes dans la réponse ne sont
    **jamais** lues ni émises.
  - Une fiche dont `statut_diffusion` n'est pas `O` (diffusion restreinte à la
    demande de la personne) est ignorée entièrement, y compris dans la liste
    des autres correspondances.
  - Si l'établissement siège n'est pas diffusible, ni SIRET, ni adresse, ni
    coordonnées ne sont émis.
  - Au plus cinq dirigeants deviennent des résultats « personne », et
    seulement pour une recherche par identifiant.
  - Pour un entrepreneur individuel, l'adresse et les coordonnées du siège
    (souvent le domicile de la personne) ne sont jamais émises.
  - Une recherche par nom n'émet qu'une ligne par candidat (nom, SIREN,
    commune).
- **Valeurs qui ne sont pas des noms** : le module est proposé sur les
  fiches « identifiant unique ». Un IBAN ou un numéro de compte, un numéro
  de passeport ou de pièce, un numéro de téléphone ou de sécurité sociale,
  une carte bancaire, une plaque, le numéro d'un registre étranger, un LEI,
  un nom d'hôte, une date ou une adresse de portefeuille n'est jamais
  envoyé au service comme nom d'entreprise (voir README, « Cible et
  validation »). Six chiffres qui se suivent, même séparés par des espaces,
  points, barres ou tirets, quelle que soit leur écriture, et même précédés
  d'un libellé (« N° SIREN 900 000 308 », « Passeport n° … »), ne partent
  jamais comme nom ; une plaque française (« AB 123 CD ») ou un numéro de
  passeport français (« 18 AV 12345 »), même coupés par des espaces et même
  précédés d'un libellé, non plus. Seuls un SIREN, un SIRET ou un numéro de
  TVA français à clé valide partent comme identifiant (le mot « SIREN » ou
  « SIRET » peut les précéder), et seul le SIREN est envoyé. Cette règle
  reste une heuristique : un numéro de cinq chiffres groupés au plus, un
  pseudo avec deux chiffres au plus, une date écrite en lettres, une plaque
  étrangère ou d'un ancien format écrite avec des espaces (« B AB 1234 »,
  « 123 ABC 75 »), un numéro de pièce étranger coupé par des espaces après
  un libellé ou fait surtout de lettres, ou un numéro
  dont les chiffres sont séparés par un autre signe (virgule, apostrophe,
  point médian…) et précédé d'un libellé plus long que lui peuvent encore
  partir comme nom (voir README, « Limites »).
- **Homonymes** : une recherche par nom renvoie des candidats. La confiance
  reste à 0,5 au plus ; ne présentez pas ces résultats comme un lien établi
  sans vérification.
- **Prospection** : le champ `opposition_diffusion_commerciale` de la source
  signale une opposition à la prospection. Ce module ne sert pas à constituer
  des fichiers de prospection.

### Procédure de retrait

L'éditeur du service peut demander le retrait de sa source : retirer
`recherche-entreprises.api.gouv.fr` de `scope.domains` dans `manifest.yaml`,
incrémenter la version et le noter dans le journal des modifications. Contact
du projet : <https://github.com/k0nrd/COSINT>. Les demandes de rectification
ou de restriction de diffusion d'une fiche relèvent de l'INSEE et du greffe,
pas de COSINT.

## EN

This module queries the French State's public "Recherche d'entreprises" API,
without a key and read-only: one `GET /search` request per target.

- **Source**: `https://recherche-entreprises.api.gouv.fr/search` — INSEE
  (Sirene register) and National Business Register data, published by the
  State under Licence Ouverte 2.0.
- **Terms**: service documentation and terms at
  <https://recherche-entreprises.api.gouv.fr/docs/>. **Terms not re-read**: on
  2026-11-10 the page was requested once, but it is rendered by JavaScript and
  its text could not be read. The licence and rate limit below come from the
  selection report of 2026-11-09, which quoted them from memory. A human must
  re-read them before release.
- **robots.txt**: strict policy, no exception. On 2026-11-09 the host answered
  404 for `/robots.txt` (allowed by default). If the service later publishes a
  restrictive file, the engine blocks the module with no code change.
- **Rate**: at most 1 request/s (burst 2), a single request per target. The
  limit announced by the service (7 requests/s per address, not re-checked) is
  far above that.
- **GDPR basis**: legitimate interest (art. 6.1.f). Company data is public by
  law.
- **Personal data**: names and roles of officers who are natural persons, and
  the name of a sole trader (which is then the company name), may be returned.
  Declared level: `medium`.
  - Birth dates and birth years present in the response are **never** read or
    emitted.
  - A record whose `statut_diffusion` is not `O` (diffusion restricted at the
    person's request) is skipped entirely, including in the list of other
    matches.
  - If the head office is not diffusible, no SIRET, address or coordinates are
    emitted.
  - At most five officers become "person" results, and only for a lookup by
    identifier.
  - For a sole trader, the head-office address and coordinates (often the
    person's home) are never emitted.
  - A search by name emits one line per candidate only (name, SIREN, town).
- **Values that are not names**: the module is offered on "unique
  identifier" records. An IBAN or account number, a passport or ID document
  number, a phone or social security number, a bank card, a plate, a
  foreign register number, a LEI, a host name, a date or a wallet address
  is never sent to the service as a company name (see README, "Cible et
  validation"). Six digits in a row, even split by spaces, dots, slashes or
  dashes, whatever the script they are written in, and even after a label
  ("N° SIREN 900 000 308", "Passeport n° …"), are never sent as a name;
  neither is a French plate ("AB 123 CD") or French passport number ("18 AV
  12345"), even split by spaces and even after a label. Only a SIREN, a
  SIRET or a French VAT number with a valid check digit is sent as an
  identifier (the word "SIREN" or "SIRET" may come first), and only the
  SIREN is sent. This rule remains a heuristic: a number of five grouped
  digits at most, a nickname with two digits at most, a date written in
  words, a foreign or old-format plate written with spaces ("B AB 1234",
  "123 ABC 75"), a foreign ID document number split by spaces after a label
  or made mostly of letters, or a number whose digits are split by another
  sign (comma,
  apostrophe, middle dot…) after a label longer than the number may still
  be sent as a name (see README, "Limites").
- **Homonyms**: a search by name returns candidates. Confidence stays at 0.5
  or below; do not present these results as an established link without
  checking.
- **Canvassing**: the source field `opposition_diffusion_commerciale` flags an
  objection to commercial canvassing. This module is not meant for building
  canvassing lists.

### Takedown

The service publisher can ask for its source to be removed: remove the host
from `scope.domains` in `manifest.yaml`, bump the version and note it in the
changelog. Project contact: <https://github.com/k0nrd/COSINT>. Requests to
correct a record or restrict its diffusion go to INSEE and the registry, not
to COSINT.
