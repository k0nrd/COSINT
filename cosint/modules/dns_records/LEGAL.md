# Périmètre légal — dns_records / Legal scope

## Français

Ce module lit des enregistrements DNS publics via l'API JSON documentée de
Google Public DNS (`https://dns.google/resolve`), sans clé. Les données DNS
sont publiques par conception ; aucune boîte aux lettres n'est contactée et
aucune donnée personnelle n'est recherchée. Base légale : intérêt légitime
(RGPD art. 6.1.f). Usage de l'API documentée sans contourner ses limites,
robots.txt respecté, débit prudent (conditions de Google Public DNS non
relues : voir plus bas).

Depuis la version 1.1.0, il reprend aussi les enregistrements de l'ancien
module du Market « DNS avancé » (supprimé) : CAA, SOA, DS, HTTPS,
politiques MTA-STS, TLS-RPT et BIMI, nom inverse (PTR) des adresses du
domaine. Ces « enregistrements en plus » ne sont demandés que pour une cible
domaine, jamais pour un e-mail (même saisi dans une fiche domaine : seule la
base est lue, comme en 1.0.0) ni pour une adresse IP seule.

- **Source** : <https://developers.google.com/speed/public-dns/docs/doh/json>
- **CGU** : <https://developers.google.com/speed/public-dns/terms>
- **robots.txt** : `https://dns.google/robots.txt` répond 404 (vérifié le
  2026-11-09) : accès autorisé. Politique `strict`, aucune exception ; le
  moteur relit robots.txt à chaque exécution et s'y conforme.
- **Enregistrements lus** : pour un domaine, la base (`A`, `AAAA`, `MX`,
  `NS`, `TXT`, `_dmarc.<d>` `TXT`) puis, si la base n'a pas conclu que le
  domaine n'existe pas, `CAA`, `SOA`, `DS`, `HTTPS`, `TXT` sur
  `_mta-sts.<d>`, `_smtp._tls.<d>` et `default._bimi.<d>`, enfin `PTR` de
  deux adresses publiques au plus, prises des réponses `A` de la base. Pour
  un e-mail : `MX`, `TXT` et `_dmarc` `TXT` de son domaine seul.
- **Débit** : 1 requête/s, rafale 3 ; 13 à 15 requêtes par domaine (une seule
  s'il n'existe pas), 3 par e-mail (6, la base, pour un e-mail saisi dans une
  fiche domaine), aucune pour une adresse IP seule.
- **Ce que voient les serveurs de noms du domaine cherché** : pour répondre,
  Google interroge les serveurs de noms du domaine (ceux de son titulaire ou
  de son hébergeur) et, pour le nom inverse, ceux de la zone inverse
  (l'opérateur de l'adresse). Ils voient la question venir de Google, pas
  votre adresse IP : chaque requête porte le paramètre documenté
  `edns_client_subnet=0.0.0.0/0`, qui empêche Google de leur transmettre une
  partie de votre adresse (effet décrit par la documentation de Google, non
  vérifié sur le réseau réel).
- **Données collectées** : adresses IP (A/AAAA), serveurs MX et NS, politique
  SPF, politique DMARC et ses adresses de rapport (`rua`/`ruf`, adresses de
  rôle publiées dans le DNS), jetons TXT de vérification de services,
  fournisseur de messagerie déduit ; pour un domaine, en plus : autorités de
  certification autorisées (CAA `issue`, `issuewild`, `issuemail`,
  `issuevmc`), serveur maître et numéro de série du SOA, état DNSSEC
  (présence d'un DS et drapeau de validation du résolveur), enregistrement
  HTTPS, politiques MTA-STS, TLS-RPT et BIMI, nom inverse (PTR) de deux
  adresses au plus. Aucune donnée d'authentification, aucun mot de passe,
  aucun contact SMTP.
- **Données écartées** (enregistrements en plus) : toute boîte aux lettres
  publiée dans le DNS — le contact du SOA (`rname`), les CAA `iodef`, la
  partie locale des adresses `rua` de TLS-RPT (seul le domaine destinataire
  est gardé), et toute boîte présente dans une autre valeur (paramètre d'un
  CAA, politique TXT), remplacée par `[masked]`. Les indications `ipv4hint`
  / `ipv6hint` et la clé `ech` de l'enregistrement HTTPS ne sont pas
  renvoyées. Les adresses privées, réservées ou de documentation ne sont
  jamais interrogées en inverse.
- **Différence à connaître** : les adresses de rapport DMARC (`rua`/`ruf`)
  lues par la base **sont** renvoyées telles que le domaine les publie, comme
  en 1.0.0 (en général des adresses de rôle) ; seuls les enregistrements en
  plus sont masqués.
- **Point d'attention** : le nom inverse d'une adresse d'accès résidentiel
  peut contenir un identifiant d'abonné choisi par l'opérateur, et désigner
  ainsi un particulier ; c'est une donnée publique du DNS, à traiter comme une
  métadonnée technique.
- **Essais réels** : les types de la base ont été observés en réel sur
  github.com le 2026-11-09 (`hit.json`). Parmi les types ajoutés en 1.1.0,
  seul le PTR a été observé en réel (étude du 2026-11-09, un succès et un
  NXDOMAIN) ; les autres (CAA, SOA, DS, HTTPS, politiques TXT) utilisent le
  même point d'accès documenté, mais leurs fixtures sont synthétiques.
- **Catégorie** : métadonnées techniques (`technical_metadata`), niveau PII
  faible. Rétention indicative : 30 jours.

### Ce qui quitte le poste

| Destination | Reçoit |
|---|---|
| `dns.google` | le domaine cherché (pour un e-mail : son domaine seul, jamais la partie locale), les noms `_dmarc.<domaine>`, `_mta-sts.<domaine>`, `_smtp._tls.<domaine>` et `default._bimi.<domaine>`, et le nom inverse `<adresse>.in-addr.arpa` de deux adresses du domaine au plus ; votre adresse IP |
| les serveurs de noms du domaine cherché | la question DNS, **relayée par les résolveurs de Google** : ils voient Google, pas votre adresse IP (`edns_client_subnet=0.0.0.0/0`) |
| les serveurs de noms de la zone inverse (opérateur de l'adresse) | la question PTR, relayée de la même façon |
| la personne ou l'organisation cherchée | rien d'autre : ni courrier, ni requête directe vers ses serveurs |

### Sources, et date de lecture de leurs conditions

| Source | Lu | Lu le |
|---|---|---|
| Google Public DNS, conditions d'utilisation (<https://developers.google.com/speed/public-dns/terms>) | types de la 1.0.0 et types ajoutés en 1.1.0 | non relues (aucune date de lecture notée ; à relire avant publication si une vérification à jour est exigée) |
| Google Public DNS, documentation de l'API JSON (<https://developers.google.com/speed/public-dns/docs/doh/json>) | point d'accès, paramètres `name`, `type`, `edns_client_subnet` | date de lecture non notée |
| `https://dns.google/robots.txt` | réponse 404 : accès autorisé | 2026-11-09 |

### Procédure de retrait

Le fournisseur peut demander le retrait de son service : retirer `dns.google`
de `scope.domains` dans `manifest.yaml`, incrémenter la version et le
mentionner dans `CHANGELOG.md`. Contact : voir README.md.

## English

This module reads public DNS records through Google Public DNS's documented
JSON API, without a key. DNS data is public by design; no mailbox is
contacted and no personal data is searched. Legal basis: legitimate interest
(GDPR art. 6.1.f). It uses the documented API without bypassing its limits,
obeys robots.txt and uses a conservative rate (Google Public DNS terms not
re-read: see below).

Since version 1.1.0 it also reads the records of the former Market module
"Advanced DNS" (removed): CAA, SOA, DS, HTTPS, MTA-STS, TLS-RPT and BIMI
policies, reverse name (PTR) of the domain's addresses. These "extra records"
are only asked for a domain target, never for an e-mail (even one typed in a
domain record: only the basic queries are made, as in 1.0.0) nor for a bare
IP address.

- **Source**: <https://developers.google.com/speed/public-dns/docs/doh/json>
- **Terms**: <https://developers.google.com/speed/public-dns/terms>
- **robots.txt**: `https://dns.google/robots.txt` returns 404 (checked
  2026-11-09), so access is allowed. Policy `strict`, no exceptions; the
  engine re-reads robots.txt on every run and obeys it.
- **Records read**: for a domain, the basic ones (`A`, `AAAA`, `MX`, `NS`,
  `TXT`, `_dmarc.<d>` `TXT`) then, unless they showed that the domain does
  not exist, `CAA`, `SOA`, `DS`, `HTTPS`, `TXT` on `_mta-sts.<d>`,
  `_smtp._tls.<d>` and `default._bimi.<d>`, and finally `PTR` for at most
  two public addresses taken from the basic `A` answers. For an e-mail:
  `MX`, `TXT` and `_dmarc` `TXT` of its domain only.
- **Rate**: 1 request/s, burst 3; 13 to 15 requests per domain (a single one
  if it does not exist), 3 per e-mail (6, the basic ones, for an e-mail typed
  in a domain record), none for a bare IP address.
- **What the searched domain's name servers see**: to answer, Google asks the
  domain's name servers (its owner's or its host's) and, for the reverse
  name, those of the reverse zone (the address's operator). They see the
  question coming from Google, not your IP address: every request carries the
  documented parameter `edns_client_subnet=0.0.0.0/0`, which stops Google
  from passing part of your address on (effect as documented by Google, not
  checked on the real network).
- **Collected data**: IP addresses (A/AAAA), MX and NS hosts, SPF policy,
  DMARC policy and its report addresses (`rua`/`ruf`, role addresses
  published in DNS), service verification TXT tokens, inferred mail
  provider; for a domain, also: authorised certificate authorities (CAA
  `issue`, `issuewild`, `issuemail`, `issuevmc`), SOA primary server and
  serial number, DNSSEC state (DS presence and the resolver's validation
  flag), HTTPS record, MTA-STS, TLS-RPT and BIMI policies, reverse name (PTR)
  of at most two addresses. No credentials, no passwords, no SMTP contact.
- **Discarded data** (extra records): every mailbox published in DNS — the
  SOA contact (`rname`), CAA `iodef` entries, the local part of TLS-RPT
  `rua` addresses (only the receiving domain is kept), and any mailbox found
  inside another value (CAA parameter, TXT policy), replaced by `[masked]`.
  The `ipv4hint` / `ipv6hint` hints and the `ech` key of the HTTPS record
  are not returned. Private, reserved or documentation addresses are never
  looked up in reverse.
- **Difference to know**: the DMARC report addresses (`rua`/`ruf`) read by
  the basic queries **are** returned as the domain publishes them, as in
  1.0.0 (usually role addresses); only the extra records are masked.
- **Caveat**: the reverse name of a residential access address may contain a
  subscriber identifier chosen by the operator, and so point to a private
  individual; it is public DNS data, to be handled as technical metadata.
- **Live tests**: the basic types were observed live on github.com on
  2026-11-09 (`hit.json`). Among the types added in 1.1.0, only PTR was
  observed live (research of 2026-11-09, one hit and one NXDOMAIN); the
  others (CAA, SOA, DS, HTTPS, TXT policies) use the same documented
  endpoint, but their fixtures are synthetic.
- **Category**: technical metadata, low PII level. Retention hint: 30 days.

### What leaves your computer

| Destination | Receives |
|---|---|
| `dns.google` | the searched domain (for an e-mail: its domain only, never the local part), the names `_dmarc.<domain>`, `_mta-sts.<domain>`, `_smtp._tls.<domain>` and `default._bimi.<domain>`, and the reverse name `<address>.in-addr.arpa` of at most two of the domain's addresses; your IP address |
| the searched domain's name servers | the DNS question, **relayed by Google's resolvers**: they see Google, not your IP address (`edns_client_subnet=0.0.0.0/0`) |
| the reverse zone's name servers (the address's operator) | the PTR question, relayed the same way |
| the person or organisation searched | nothing else: no mail, no direct request to their servers |

### Sources, and when their terms were read

| Source | Read | Read on |
|---|---|---|
| Google Public DNS, terms of service (<https://developers.google.com/speed/public-dns/terms>) | 1.0.0 record types and types added in 1.1.0 | not re-read (no reading date recorded; re-read them before release if an up-to-date check is required) |
| Google Public DNS, JSON API documentation (<https://developers.google.com/speed/public-dns/docs/doh/json>) | endpoint, `name`, `type`, `edns_client_subnet` parameters | reading date not recorded |
| `https://dns.google/robots.txt` | 404 answer: access allowed | 2026-11-09 |

### Takedown

Remove `dns.google` from `scope.domains` in `manifest.yaml`, bump the version
and note it in `CHANGELOG.md`. Contact: see README.md.
