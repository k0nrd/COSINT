# Périmètre légal / Legal scope — ip_network_report

## Français

Ce module répond à une question : **quel réseau exploite cette adresse IP**.
Il n'interroge jamais l'adresse elle-même ni les serveurs de son titulaire.

### Ce qui quitte votre poste, et vers qui

| Destinataire | Ce qu'il reçoit | Quand |
|---|---|---|
| Google Public DNS (`dns.google`) | le nom d'hôte à résoudre ; puis l'adresse IP, sous la forme d'un nom de la zone publique de Team Cymru (`origin.asn.cymru.com`), et le numéro d'AS trouvé | toujours (2 requêtes pour une adresse, 1 ou 2 de plus pour un nom d'hôte) |
| Team Cymru | l'adresse IP et le numéro d'AS, **relayés par les résolveurs de Google** : Team Cymru voit Google, pas votre adresse (requêtes faites avec `edns_client_subnet=0.0.0.0/0`, voir plus bas) | idem |
| Serveurs DNS du domaine cherché (nom d'hôte seulement) | la question de résolution, **posée par les résolveurs de Google** ; aucune partie de votre adresse (même paramètre) | 1 ou 2 requêtes |
| RIPEstat (`stat.ripe.net`, RIPE NCC) | l'adresse IP | seulement si la source précédente ne répond pas (erreur, quota, blocage) : 1 requête |
| Projet Tor (`check.torproject.org`) | **rien sur la cible** : la liste des relais de sortie est téléchargée entière et comparée sur votre poste | adresses IPv4 : 1 requête |
| Google, Cloudflare, Fastly, Oracle, GitHub (plages d'adresses) | **rien** : leurs plages d'adresses sont livrées avec le module, aucune requête n'est faite à l'exécution | jamais |

**EDNS Client Subnet.** Sans précaution, Google Public DNS transmet aux
serveurs faisant autorité une partie de l'adresse du demandeur (en général
ses trois premiers octets). Pour un nom d'hôte, ces serveurs peuvent être ceux
de la personne ou de l'organisation cherchée. Le module ajoute donc à chaque
requête DNS le paramètre documenté `edns_client_subnet=0.0.0.0/0`, qui
désactive cette transmission. Effet non vérifié sur le réseau réel (aucune
requête n'a été envoyée pendant la construction).

**Noms jamais envoyés.** Un nom sans point ou à suffixe interne ou spécial
(`.lan`, `.local`, `.home`, `.corp`, `.internal`, `.intranet`, `.private`,
`.localdomain`, `.localhost`, `.test`, `.invalid`, `.onion`) n'est transmis à
aucun résolveur.

Comme pour toute recherche en ligne de COSINT, ces requêtes partent de votre
adresse IP, visible des services interrogés ; pour une enquête sensible,
activez un VPN avant de lancer.

### Conditions d'utilisation des sources

Lecture faite par le rapport de recherche du 2026-11-17 (outil de lecture qui
résume les pages : le texte exact est à relire sur la page avant publication).
« Non lues » veut dire non lues ; l'auteur du module n'a rouvert aucune page.

| Source | Page | État |
|---|---|---|
| Team Cymru, correspondance IP → AS | <https://www.team-cymru.com/ip-asn-mapping> | lue le 2026-11-17 : service gratuit ; l'interface DNS est celle demandée pour les recherches unitaires ; ne pas l'utiliser pour de la géolocalisation (le module n'émet ni pays ni ville) |
| Google Public DNS (API JSON) | <https://developers.google.com/speed/public-dns/docs/doh/json> | non lues pour ce module (hôte déjà utilisé par `rdap_ip`, `ipwhois_geo`, `dns_records`) |
| RIPEstat | <https://stat.ripe.net/docs/02.data-api/prefix-overview.html> | lues lors de l'étude du Market (2026-11-09) : usage automatisé couvert, pas de produit dérivé payant ; non relues ici |
| Liste des relais de sortie Tor | <https://check.torproject.org/torbulkexitlist> | non lues (liste publiée pour cet usage) |
| Plages AWS | <https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html> | lues le 2026-11-17 : plages publiées pour identifier le trafic AWS. **Données AWS non livrées dans cette version** (voir plus bas) |
| Plages Google | <https://support.google.com/a/answer/10026322> | non lues ; adresse de la page non vérifiée |
| Plages Cloudflare | <https://www.cloudflare.com/ips/> | non lues |
| Plages Fastly | <https://www.fastly.com/documentation/reference/api/utils/public-ip-list/> | non lues ; adresse de la page non vérifiée |
| Plages Oracle Cloud | <https://docs.oracle.com/en-us/iaas/Content/General/Concepts/addressranges.htm> | non lues ; adresse de la page non vérifiée |
| Plages GitHub | <https://docs.github.com/en/rest/meta/meta> | non lues |

**À faire avant publication** : relire les pages « non lues », et vérifier les
réponses des trois hôtes en ligne avec le User-Agent du moteur (non fait : les
relevés du 2026-11-17 utilisaient un User-Agent générique).

### Données livrées (`data/ranges/`)

- Fichiers `cidr,provider,service` produits par `scripts/ip-ranges/refresh.py`
  (dépôt uniquement) à partir des fichiers officiels des opérateurs ;
  `catalog.json` donne, par opérateur, l'URL d'origine, la date du relevé et
  l'empreinte de chaque fichier.
- Ce sont des faits techniques (plages d'adresses), sans donnée de personne.
  Ils sont reformatés, pas modifiés : une plage n'est ni ajoutée ni déduite.
- Relevé livré : **2026-11-17**, Google, Cloudflare (IPv4 seulement), Fastly,
  Oracle Cloud, GitHub. **AWS n'est pas livré** : le fichier AWS n'a pas été
  téléchargé en entier lors du relevé. La clé `actions` de GitHub est écartée
  (plages entières d'un hébergeur tiers, qui seraient attribuées à tort).
- Une plage change de main : chaque résultat porte la date du relevé, et
  l'absence de résultat ne prouve rien.

### Base juridique

- **Base RGPD** : intérêt légitime (article 6.1.f) sur des données techniques
  de routage publiées pour cet usage.
- **Usage** : une recherche à la demande, par cible. Jamais de collecte en
  masse. Aucune géolocalisation.
- **robots.txt** : politique stricte, sans exception. Relevé du rapport de
  recherche (2026-11-17, jeton `cosint`, non refait ici) : `dns.google`
  répond 404 (accès autorisé) ; `stat.ripe.net` et `check.torproject.org`
  autorisent les chemins utilisés.
- **Débit** : 1 requête/s par hôte, rafale 2 ; 5 requêtes au plus par
  recherche ; 8 s par requête ; plus aucune requête n'est lancée après 22 s.

### Données émises

- Numéro et nom du réseau d'origine (AS), préfixe annoncé.
- Opérateur et service d'après les plages livrées, avec la date du relevé.
- Présence dans la liste des relais de sortie Tor, avec la date de la liste.
- L'adresse analysée quand la cible était un nom d'hôte (simple détail).
- **Jamais émis ni demandé** : contact d'abus, e-mail, téléphone ou adresse
  postale de qui que ce soit ; pays ou ville ; nom inverse (PTR).
- Le nom d'un réseau est celui que son titulaire a publié dans les registres
  de routage. Pour un AS tenu par un particulier, ce nom peut être le sien :
  c'est la seule donnée de personne qui peut apparaître, et elle n'est pas
  recherchée pour elle-même.
- Une adresse non publique (privée, locale, réservée, documentation) n'est
  jamais envoyée.

Une sortie Tor ou une plage d'hébergeur décrit une **machine**, pas une
personne : l'adresse d'un relais Tor ou d'un nuage est partagée par de
nombreux utilisateurs.

### Procédure de retrait

Un service peut demander à être retiré : supprimer l'hôte de `scope.domains`
(et de `data_sources`) dans `manifest.yaml`, ou l'opérateur de
`data/ranges/` (fichiers et entrée du catalogue), incrémenter la version, puis
régénérer l'index du Market.

## English

This module answers one question: **which network operates this IP address**.
It never contacts the address itself or its holder's servers.

- **What leaves your computer**: Google Public DNS (`dns.google`) receives the
  host name to resolve, then the IP address as a name of Team Cymru's public
  zone, and the AS number found. Team Cymru sees Google's resolvers, not you;
  for a host name, so do the name servers of the domain looked up. Every DNS
  query carries the documented parameter `edns_client_subnet=0.0.0.0/0`, so
  Google forwards no part of your address to those servers (effect not
  verified on the live network). A name without a dot, or with an internal
  or special suffix (`.lan`, `.local`, `.home`, `.corp`, `.internal`,
  `.intranet`, `.private`, `.localdomain`, `.localhost`, `.test`, `.invalid`,
  `.onion`), is sent to no resolver.
  RIPEstat (`stat.ripe.net`) receives the IP address only when the first
  source does not answer. The Tor Project (`check.torproject.org`) receives
  nothing about the target: the exit list is downloaded whole and compared
  locally. The cloud providers receive nothing: their ranges ship with the
  module. Requests leave from your own IP address, which the services
  contacted can see; for a sensitive investigation, turn on a VPN first.
- **Terms**: table above. Read on 2026-11-17 through a summarising tool: Team
  Cymru (free service, DNS interface for individual lookups, not for
  geolocation) and the AWS range page. RIPEstat was read for the Market study
  (2026-11-09). **Not read**: Google Public DNS, the Tor list, the Google,
  Cloudflare, Fastly, Oracle and GitHub range pages (some page addresses are
  not verified). To be read before publishing. Answers with the engine
  User-Agent were not checked.
- **Shipped data** (`data/ranges/`): `cidr,provider,service` files built by
  `scripts/ip-ranges/refresh.py` from the providers' official files;
  `catalog.json` records source URL, snapshot date and file hash. Snapshot
  shipped: 2026-11-17, Google, Cloudflare (IPv4 only), Fastly, Oracle Cloud,
  GitHub. **AWS is not shipped** (its file was not fully downloaded). GitHub's
  `actions` key is left out (whole ranges of a third-party host).
- **Legal basis**: legitimate interest (GDPR art. 6.1.f) on public routing
  data. One lookup on demand; no bulk collection; no geolocation.
- **robots.txt**: strict policy, no exception.
- **Rate**: 1 request/s per host, burst 2; at most 5 requests per lookup; 8 s
  per request; no request starts after 22 s.
- **Data**: origin network number and name, announced prefix, provider and
  service from the shipped ranges (with the snapshot date), Tor exit status
  (with the list date), the analysed address for a host name. Never emitted or
  requested: abuse contact, any person's e-mail, phone or postal address,
  country or city, reverse name. A network's name is the one its holder
  published; for an AS held by an individual it can be that person's name.
  A non-public address is never sent.
  A Tor exit or a cloud range describes a machine shared by many users, not a
  person.
- **Takedown**: remove the host from `scope.domains` and `data_sources`, or
  the provider from `data/ranges/`, bump the version, regenerate the Market
  index.
