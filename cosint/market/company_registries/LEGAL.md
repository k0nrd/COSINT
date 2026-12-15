# Périmètre légal — company_registries

## FR

Ce module interroge cinq services publics de quatre pays, sans clé et en
lecture seule (GET uniquement). Un numéro n'est envoyé qu'au registre de son
pays (une requête, deux au plus pour le KRS polonais) ; un nom part vers la
Norvège et la Finlande (une requête chacune).

### Sources, licences, conditions

| Registre | Hôte | Licence / conditions | Lu le |
|---|---|---|---|
| Norvège — Enhetsregisteret (Brønnøysundregistrene) | `data.brreg.no` | Licence norvégienne pour les données publiques ouvertes, NLOD 2.0. Aucune limite de débit annoncée. Documentation : <https://data.brreg.no/enhetsregisteret/api/dokumentasjon/en/index.html> | 2026-11-17 (étude préalable) |
| Finlande — PRH / YTJ | `avoindata.prh.fi` | Creative Commons Attribution 4.0 (CC BY 4.0) : « Mention the original source when you use the data. » Source à citer : Office finlandais des brevets et de l'enregistrement (PRH), service de données ouvertes YTJ. <https://avoindata.prh.fi/en> | 2026-11-17 (étude préalable) |
| Tchéquie — ARES (ministère des Finances) | `ares.gov.cz` | **Conditions non lues.** La page des conditions d'exploitation est rendue par JavaScript : son texte n'a pu être lu ni le 2026-11-17 ni le 2026-11-22. Licence de réutilisation et limites de débit inconnues. | non lu |
| Pologne — KRS (ministère de la Justice) | `api-krs.ms.gov.pl` | **Conditions non lues.** Le portail des registres judiciaires est rendu par JavaScript : texte illisible le 2026-11-22. Le registre masque lui-même les noms et numéros PESEL des personnes ; le module ne lit de toute façon pas cette partie. | non lu |
| Pologne — liste blanche TVA (ministère des Finances, KAS) | `wl-api.mf.gov.pl` | Page « API Wykazu podatników VAT » lue le 2026-11-22 : méthode « search » limitée à **100 requêtes par jour** ; au-delà, l'accès « peut être bloqué jusqu'à 0 h 00 » ; le blocage couvre aussi le moteur de recherche du site. Aucune licence propre à l'API n'y figure. <https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat> | 2026-11-22 |

À faire par un humain avant publication : lire les conditions d'ARES et du
KRS dans un navigateur, et reporter ici la date et la licence. Tant que ce
n'est pas fait, l'avis du module le dit (« conditions non relues »).

### Attribution

- Norvège : contient des données sous licence NLOD 2.0, mises à disposition
  par Brønnøysundregistrene.
- Finlande : source PRH (Patentti- ja rekisterihallitus), données ouvertes
  YTJ, CC BY 4.0.

### Règles du module

- **robots.txt** : politique stricte, aucune exception. État relevé par
  l'étude préalable du 2026-11-17 (avec un agent générique, pas celui de
  COSINT) : `avoindata.prh.fi` et `ares.gov.cz` autorisent ;
  `api-krs.ms.gov.pl` et `wl-api.mf.gov.pl` répondent 404 (autorisé par
  défaut) ; `data.brreg.no` : fichier injoignable (le moteur traite ce cas
  comme « pas de règle »). Non revérifié avec l'agent de COSINT.
- **Débit** : 1 requête/s par hôte au plus (rafale 2), deux requêtes au plus
  par recherche. Aucune nouvelle tentative côté module.
- **Liste TVA polonaise** : chaque recherche d'un NIP compte dans la limite
  quotidienne de 100. Sur une réponse 429 le module s'arrête, sans réessayer.
- **Base RGPD** : intérêt légitime (article 6.1.f). Les données d'entreprise
  sont publiques par la loi dans les quatre pays.
- **Données personnelles**, niveau déclaré `medium` :
  - ne sont **jamais** lus ni émis : dirigeants, représentants, fondés de
    pouvoir, associés (même masqués par le registre), dates de naissance,
    numéros PESEL, comptes bancaires de la liste TVA, numéros de téléphone,
    adresses de messagerie, mention « c/o » des adresses finlandaises ;
  - entrepreneur individuel (forme ENK en Norvège, forme 26 en Finlande,
    formes 100 à 109, 424 et 425 en Tchéquie, sujet sans numéro KRS dans la
    liste TVA polonaise) : seul le nom commercial enregistré est émis, comme
    nom d'entreprise et jamais comme personne ; son adresse (souvent un
    domicile) n'est jamais émise. Ce nom commercial est souvent le nom de
    la personne elle-même : c'est une donnée personnelle, publiée par le
    registre. Une fiche norvégienne, finlandaise ou tchèque dont la forme
    juridique est absente ou illisible est traitée de la même façon (dans
    le doute, pas d'adresse). Les codes tchèques 424 et 425 (personne
    physique étrangère et son établissement) sont cités de mémoire : la
    liste officielle des formes juridiques n'a pas été relue ;
  - une recherche par nom n'affiche jamais un entrepreneur individuel :
    chercher le nom d'une personne ne renvoie pas son entreprise
    individuelle.
- **Valeurs qui ne sont pas des noms** : le module est proposé sur les
  fiches « identifiant unique ». Un compte bancaire, une plaque, un numéro
  de pièce, une adresse de portefeuille, un nom d'hôte, une date ou un
  numéro de téléphone n'est envoyé à aucun registre (voir README, routage).
  Un numéro écrit sans le préfixe de son pays (`NO` ou `MVA`, `FI`, `CZ` ou
  `IČO`, `KRS`, `PL` ou `NIP`) n'est envoyé à aucun registre, même quand sa
  clé de contrôle passe : un SIREN français ou un numéro de téléphone ne
  part pas vers un registre étranger. Six chiffres qui se suivent, même
  séparés par des espaces, points, barres ou tirets, quelle que soit leur
  écriture, et même précédés d'un libellé (« SIREN 900 000 308 »,
  « Téléphone : 06 12 34 00 00 »), ne partent jamais comme nom : une
  entreprise dont le nom en contient se cherche par son numéro, avec son
  préfixe. Une plaque française (« AB 123 CD ») ou un numéro de passeport
  français (« 18 AV 12345 »), même coupés par des espaces et même précédés
  d'un libellé, ne partent jamais comme nom non plus. Cette règle reste une
  heuristique : un numéro de cinq chiffres
  groupés au plus, un pseudo avec deux chiffres au plus, une date écrite en
  lettres, une plaque étrangère ou d'un ancien format écrite avec des
  espaces (« B AB 1234 », « 123 ABC 75 ») ou un numéro dont les chiffres
  sont séparés par un autre signe (virgule, apostrophe, point médian…) et
  précédé d'un libellé plus long que lui peuvent encore partir comme nom
  vers la Norvège et la Finlande ; « No » sans point ni deux-points vaut le
  préfixe norvégien (voir README, « Limites connues »).
- **Homonymes** : une recherche par nom renvoie des candidats, une ligne de
  texte chacun, confiance 0,5 au plus. Ne présentez pas ces lignes comme un
  lien établi sans vérification.
- **Votre adresse IP** : les requêtes partent de votre connexion ; chaque
  registre interrogé voit votre adresse IP et le numéro ou le nom cherché.
  COSINT n'anonymise rien. Pour une enquête sensible, activez un VPN qui
  couvre tout l'ordinateur avant de lancer.

### Ce que ce module ajoute

`fr_company_registry` couvre la France et `gleif_lei` l'index mondial des
LEI. Ce module n'interroge ni l'un ni l'autre et ne réémet aucun de leurs
résultats : il ajoute la Norvège, la Finlande, la Tchéquie et la Pologne.

### Procédure de retrait

L'éditeur d'un registre peut demander le retrait de sa source : retirer son
hôte de `scope.domains` et de `HOSTS` (`module.py`), incrémenter la version
et le noter dans le journal des modifications. Contact du projet :
<https://github.com/k0nrd/COSINT>. Les demandes de rectification d'une fiche
relèvent du registre concerné, pas de COSINT.

## EN

This module queries five public services in four countries, without a key
and read-only (GET only). A number is sent only to the register of its own
country (one request, two at most for the Polish KRS); a name goes to Norway
and Finland (one request each).

### Sources, licences, terms

| Register | Host | Licence / terms | Read on |
|---|---|---|---|
| Norway — Enhetsregisteret (Brønnøysund Register Centre) | `data.brreg.no` | Norwegian Licence for Open Government Data, NLOD 2.0. No rate limit stated. Documentation: <https://data.brreg.no/enhetsregisteret/api/dokumentasjon/en/index.html> | 2026-11-17 (preliminary study) |
| Finland — PRH / YTJ | `avoindata.prh.fi` | Creative Commons Attribution 4.0 (CC BY 4.0): "Mention the original source when you use the data." Source to credit: Finnish Patent and Registration Office (PRH), YTJ open data service. <https://avoindata.prh.fi/en> | 2026-11-17 (preliminary study) |
| Czechia — ARES (Ministry of Finance) | `ares.gov.cz` | **Terms not read.** The operating-conditions page is rendered by JavaScript: its text could not be read on 2026-11-17 or on 2026-11-22. Reuse licence and rate limits unknown. | not read |
| Poland — KRS (Ministry of Justice) | `api-krs.ms.gov.pl` | **Terms not read.** The court registers portal is rendered by JavaScript: text unreadable on 2026-11-22. The register itself masks people's names and PESEL numbers; the module does not read that part anyway. | not read |
| Poland — VAT white list (Ministry of Finance, KAS) | `wl-api.mf.gov.pl` | Page "API Wykazu podatników VAT" read on 2026-11-22: the "search" method is limited to **100 queries per day**; beyond that, access "may be blocked until 0:00"; the block also covers the search tool of the website. The page carries no API-specific licence. <https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat> | 2026-11-22 |

To be done by a human before release: read the ARES and KRS terms in a
browser and write the date and licence here. Until then the module notice
says so ("terms not re-read").

### Attribution

- Norway: contains data under the NLOD 2.0 licence, made available by the
  Brønnøysund Register Centre.
- Finland: source PRH (Finnish Patent and Registration Office), YTJ open
  data, CC BY 4.0.

### Module rules

- **robots.txt**: strict policy, no exception. State recorded by the
  preliminary study of 2026-11-17 (with a generic agent, not COSINT's):
  `avoindata.prh.fi` and `ares.gov.cz` allow; `api-krs.ms.gov.pl` and
  `wl-api.mf.gov.pl` answer 404 (allowed by default); `data.brreg.no`: file
  unreachable (the engine treats this as "no rules"). Not re-checked with
  COSINT's own agent.
- **Rate**: at most 1 request/s per host (burst 2), two requests at most per
  lookup. No retry on the module side.
- **Polish VAT list**: every NIP lookup counts against the daily limit of
  100. On a 429 answer the module stops and does not retry.
- **GDPR basis**: legitimate interest (art. 6.1.f). Company data is public
  by law in the four countries.
- **Personal data**, declared level `medium`:
  - **never** read or emitted: officers, representatives, proxies, partners
    (even when masked by the register), birth dates, PESEL numbers, bank
    accounts of the VAT list, phone numbers, mailbox addresses, the "c/o"
    line of Finnish addresses;
  - sole trader (form ENK in Norway, form 26 in Finland, forms 100 to 109,
    424 and 425 in Czechia, a subject without a KRS number in the Polish VAT
    list): only the registered business name is emitted, as a company name
    and never as a person; the address (often a home) is never emitted. That
    business name is often the person's own name: it is personal data,
    published by the register. A Norwegian, Finnish or Czech record whose
    legal form is missing or unreadable is handled the same way (when in
    doubt, no address). Czech codes 424 and 425 (foreign natural person and
    its branch) are quoted from memory: the official list of legal forms
    was not re-read;
  - a search by name never lists a sole trader: searching a person's name
    does not return that person's one-person business.
- **Values that are not names**: the module is offered on "unique
  identifier" cards. A bank account, a plate, a document number, a wallet
  address, a host name, a date or a phone number is sent to no register
  (see README, routing). A number written without its country prefix
  (`NO` or `MVA`, `FI`, `CZ` or `IČO`, `KRS`, `PL` or `NIP`) is sent to no
  register, even when its check digit passes: a French SIREN or a phone
  number does not go to a foreign register. Six digits in a row, even split
  by spaces, dots, slashes or dashes, whatever the script they are written
  in, and even after a label ("SIREN 900 000 308", "Téléphone : 06 12 34 00
  00"), are never sent as a name: a company whose name contains them is
  looked up by its number, with its prefix. A French plate ("AB 123 CD") or
  French passport number ("18 AV 12345"), even split by spaces and even
  after a label, is never sent as a name either. This rule remains a
  heuristic: a number of five grouped digits at most, a nickname with two
  digits at most, a date written in words, a foreign or old-format plate
  written with spaces ("B AB 1234", "123 ABC 75") or a number
  whose digits are split by another sign (comma, apostrophe, middle dot…)
  after a label longer than the number can still be sent as a name to
  Norway and Finland; "No" with no dot or colon counts as the Norwegian
  prefix (see the README, section "Limites connues").
- **Homonyms**: a search by name returns candidates, one line of text each,
  confidence 0.5 at most. Do not present these lines as an established link
  without checking.
- **Your IP address**: requests leave from your own connection; each
  register contacted sees your IP address and the number or name searched.
  COSINT does not anonymise anything. For a sensitive investigation, turn on
  a VPN that covers the whole computer first.

### What this module adds

`fr_company_registry` covers France and `gleif_lei` the global LEI index.
This module queries neither and re-emits none of their results: it adds
Norway, Finland, Czechia and Poland.

### Takedown

A register publisher can ask for its source to be removed: remove its host
from `scope.domains` and from `HOSTS` (`module.py`), bump the version and
note it in the changelog. Project contact:
<https://github.com/k0nrd/COSINT>. Requests to correct a record go to the
register concerned, not to COSINT.
