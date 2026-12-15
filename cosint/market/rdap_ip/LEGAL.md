# Périmètre légal / Legal scope — rdap_ip

## Français

Ce module interroge le protocole **RDAP** (RFC 9083), successeur standard du
WHOIS conçu pour les requêtes automatisées, via le service public
[rdap.org](https://about.rdap.org/) puis le serveur RDAP du registre Internet
régional (RIR) vers lequel rdap.org redirige : ARIN, RIPE NCC, APNIC, LACNIC ou
AFRINIC. Quand la cible est un nom d'hôte, il est d'abord résolu par
[Google Public DNS](https://developers.google.com/speed/public-dns/docs/doh/json).

### Conditions d'utilisation des sources

| Source | Conditions |
|---|---|
| rdap.org | <https://about.rdap.org/> |
| ARIN | <https://www.arin.net/resources/registry/whois/tou/> |
| RIPE NCC | <https://www.ripe.net/data-tools/support/documentation/terms> (lien publié dans chaque réponse RDAP du RIPE) |
| APNIC | <https://www.apnic.net/manage-ip/using-whois/bulk-access/copyright/> |
| LACNIC | <https://www.lacnic.net/> (conditions rappelées dans chaque réponse RDAP) |
| AFRINIC | <https://afrinic.net/whois/terms> |
| Registro.br (NIC.br) | <https://registro.br/> (registre national brésilien ; LACNIC y redirige les adresses du Brésil ; conditions non relues) |
| Google Public DNS | <https://developers.google.com/speed/public-dns/terms> |

**Conditions non relues** par l'auteur de ce module : aucune de ces pages n'a
été rouverte au moment de l'écriture (2026-11-10). L'appréciation ci-dessous
est celle du rapport de recherche du 2026-11-09, qui cite ces conditions de
mémoire : chaque registre autorise la consultation à la demande et interdit la
collecte en masse ainsi que l'usage à des fins de prospection ou de marketing.
Les adresses des pages APNIC, LACNIC et AFRINIC ci-dessus n'ont pas été
vérifiées. À relire avant une publication.

### Base juridique

- **Base RGPD** : intérêt légitime (article 6.1.f) sur des données
  d'attribution d'adresses publiques, publiées par les registres pour cet usage.
- **Usage** : une recherche à la demande, par cible. Jamais de collecte en
  masse, jamais d'usage marketing.
- **robots.txt** : politique stricte, sans exception, re-vérifiée par le moteur
  à chaque saut de redirection. Relevé du rapport de recherche (2026-11-09,
  non refait ici) : `/robots.txt` répond 400 sur rdap.org, 404 sur
  rdap.arin.net, rdap.db.ripe.net, rdap.apnic.net, rdap.afrinic.net et
  dns.google (accès autorisé) ; rdap.lacnic.net répond 301 vers un hôte hors
  périmètre, que le moteur ne suit pas (récupération en échec = accès autorisé).
- **Débit** : 0,2 requête/s par hôte, rafale 1 ; une requête RDAP par cible,
  précédée d'une ou deux requêtes DNS pour un nom d'hôte.
- **Résolution d'un nom d'hôte** : pour répondre, Google interroge les
  serveurs de noms du domaine cherché. Ils voient la question venir de
  Google, pas votre adresse IP : la requête porte le paramètre documenté
  `edns_client_subnet=0.0.0.0/0` (effet décrit par la documentation de
  Google, non vérifié sur le réseau réel).

### Données collectées

- Nom, identifiant et plage du réseau, registre compétent, dates
  d'enregistrement et de dernière modification.
- Organisation titulaire (vCard de type `org` portant le rôle `registrant`) et
  pays.
- Boîte de **rôle** « abuse » (vCard de type `org` ou `group`), en simple
  détail.
- Adresse IP résolue quand la cible était un nom d'hôte.
- **Jamais émis** : toute vCard de type `individual` (nom, e-mail, téléphone,
  adresse d'une personne physique), les téléphones et adresses postales des
  contacts, les contacts administratifs et techniques, le représentant légal
  publié par LACNIC. Aucun lien RDAP (entités, réseau parent) n'est suivi.
- Une adresse non publique (privée, locale, réservée, documentation) n'est
  jamais envoyée à un registre.

### Procédure de retrait

Un registre peut demander à être retiré : supprimer l'hôte de `scope.domains`
(et de `data_sources`) dans `manifest.yaml`, incrémenter la version, puis
régénérer l'index du Market.

## English

This module queries **RDAP** (RFC 9083), the standard WHOIS successor designed
for automated queries, through the public rdap.org service and then the RDAP
server of the regional Internet registry (ARIN, RIPE NCC, APNIC, LACNIC or
AFRINIC) rdap.org redirects to. A host name is first resolved through Google
Public DNS.

- **Terms**: links in the table above. **Terms not re-read** by the author of
  this module (written 2026-11-10); the assessment comes from the research
  report of 2026-11-09, which quotes them from memory: on-demand lookups are
  allowed, bulk harvesting and marketing use are forbidden. The APNIC, LACNIC
  and AFRINIC page addresses were not checked. Re-read before publishing.
- **Legal basis**: legitimate interest (GDPR art. 6.1.f) on public address
  allocation data.
- **robots.txt**: strict policy, no exceptions, re-checked by the engine on
  every redirect hop. Figures from the research report (2026-11-09, not
  repeated here): 400 on rdap.org, 404 on the ARIN, RIPE, APNIC, AFRINIC and
  dns.google hosts, 301 to an out-of-scope host on rdap.lacnic.net (not
  followed; a failed fetch means access is allowed).
- **Rate**: 0.2 request/s per host, burst 1; one RDAP request per target, after
  one or two DNS requests for a host name.
- **Data**: network name, handle and range, registry, registration and
  last-changed dates, holding organisation (`org` vCard with the `registrant`
  role), country, the "abuse" **role** mailbox (`org` or `group` vCard), and
  the resolved IP address when the target was a host name. Never emitted: any
  `individual` vCard, phones and postal addresses of contacts, administrative
  and technical contacts, the legal representative published by LACNIC. No
  RDAP link is followed. A non-public address is never sent to a registry.
- **Takedown**: remove the host from `scope.domains` and `data_sources` in
  `manifest.yaml`, bump the version, regenerate the Market index.
