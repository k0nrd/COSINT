# Périmètre légal — ipwhois_geo / Legal scope

## Français

Ce module interroge le point d’accès gratuit et sans clé de ipwho.is
(`GET https://ipwho.is/<adresse>`) pour une adresse IP publique : pays, ville
approximative, opérateur du réseau. Quand la cible est un nom d’hôte, il est
d’abord résolu par l’API JSON de Google Public DNS
(`https://dns.google/resolve`). Base légale : intérêt légitime (RGPD
art. 6.1.f).

- **Source** : ipwho.is, service de ipwhois.io — <https://ipwho.is/>
- **Conditions** : <https://ipwhois.io/documentation> (rubriques « Rate
  limits » et tableau des offres). Point d’accès gratuit : sans clé,
  1 000 requêtes par jour et par adresse IP cliente, « Commercial use
  allowed », pas de garantie de disponibilité ; au-delà du quota, réponse
  HTTP 429.
- **Lecture des conditions** : la page a été lue en ligne le 2026-11-09 par
  la passe de recherche du projet. L’auteur de ce module ne l’a **pas relue en
  ligne** : seule la copie locale enregistrée ce jour-là a été relue, le
  2026-11-10. Aucune page distincte de conditions générales de ipwhois.io n’a été
  lue. Conditions à relire avant toute publication.
- **Google Public DNS** : <https://developers.google.com/speed/public-dns/docs/doh/json>
  (même base que le module inclus `dns_records`) ; conditions non relues.
- **robots.txt** : `https://ipwho.is/robots.txt` répondait 404 le 2026-11-09
  (relevé de la passe de recherche, non revérifié) : accès autorisé. Politique
  `strict`, aucune exception.
- **Débit** : 1 requête/s par hôte, rafale 2 ; au plus 2 requêtes DNS et
  1 requête ipwho.is par recherche. Aucune requête de test (`probe()` ne
  contacte rien) et aucun nouvel essai quand le quota est atteint.
- **Données transmises** : l’adresse IP recherchée est envoyée à ipwho.is ;
  le nom d’hôte recherché est envoyé à Google Public DNS. Une adresse privée,
  réservée, de bouclage ou de documentation n’est jamais transmise. Pour
  répondre, Google interroge les serveurs de noms du domaine cherché : ils
  voient la question venir de Google, pas votre adresse IP (requête faite
  avec le paramètre documenté `edns_client_subnet=0.0.0.0/0` ; effet décrit
  par la documentation de Google, non vérifié sur le réseau réel).
- **Données collectées** : pays, ville et région (approximatives),
  coordonnées (approximatives), fuseau horaire, nom de l’opérateur du réseau
  (organisation et fournisseur d’accès), numéro d’AS, domaine de l’opérateur,
  adresse IP résolue. Ni code postal, ni contact, ni donnée
  d’authentification.
- **Catégorie** : métadonnées techniques (`technical_metadata`), niveau PII
  faible. Rétention indicative : 30 jours.

### Mise en garde

Une adresse IP peut être une donnée personnelle lorsqu’elle est attribuée à
un particulier. La géolocalisation par IP est indicative (la ville peut
différer d’une source à l’autre) : elle situe le plus souvent l’opérateur ou
son point de présence, jamais une personne ni un domicile. Ne pas présenter
ce résultat comme une localisation.

### Procédure de retrait

Le fournisseur peut demander le retrait de son service : retirer `ipwho.is`
de `scope.domains` dans `manifest.yaml`, incrémenter la version et le
mentionner dans `CHANGELOG.md`. Contact : dépôt du projet,
<https://github.com/k0nrd/COSINT>.

## English

This module queries the free, keyless ipwho.is endpoint
(`GET https://ipwho.is/<address>`) for a public IP address: country,
approximate city, network operator. When the target is a hostname, it is
first resolved through the Google Public DNS JSON API
(`https://dns.google/resolve`). Legal basis: legitimate interest (GDPR
art. 6.1.f).

- **Source**: ipwho.is, a service of ipwhois.io — <https://ipwho.is/>
- **Terms**: <https://ipwhois.io/documentation> ("Rate limits" section and
  plan table). Free endpoint: no key, 1,000 requests per day per client IP
  address, "Commercial use allowed", no uptime guarantee; HTTP 429 beyond the
  quota.
- **Reading of the terms**: the page was read live on 2026-11-09 by the
  project's research pass. The author of this module did **not re-read it
  live**: on 2026-11-10 only the local copy saved that day was re-read. No separate
  ipwhois.io general terms page was read. Terms to be re-read before any
  release.
- **Google Public DNS**: <https://developers.google.com/speed/public-dns/docs/doh/json>
  (same basis as the bundled `dns_records` module); terms not re-read.
- **robots.txt**: `https://ipwho.is/robots.txt` returned 404 on 2026-11-09
  (research pass record, not re-checked), so access is allowed. Policy
  `strict`, no exceptions.
- **Rate**: 1 request/s per host, burst 2; at most 2 DNS requests and
  1 ipwho.is request per lookup. No test request (`probe()` contacts
  nothing) and no retry once the quota is reached.
- **Data sent**: the looked-up IP address is sent to ipwho.is; the looked-up
  hostname is sent to Google Public DNS. A private, reserved, loopback or
  documentation address is never sent.
- **Collected data**: country, city and region (approximate), coordinates
  (approximate), time zone, network operator name (organisation and access
  provider), AS number, operator domain, resolved IP address. No postal code,
  no contact, no credentials.
- **Category**: technical metadata, low PII level. Retention hint: 30 days.

### Caution

An IP address can be personal data when it is assigned to an individual. IP
geolocation is indicative (the city may differ from one source to another):
it usually locates the operator or its point of presence, never a person or
a home. Do not present this result as a location fix.

### Takedown

Remove `ipwho.is` from `scope.domains` in `manifest.yaml`, bump the version
and note it in `CHANGELOG.md`. Contact: project repository,
<https://github.com/k0nrd/COSINT>.
