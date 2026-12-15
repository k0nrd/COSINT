# Périmètre légal / Legal scope — rdap_domain

## Français

Ce module interroge le protocole **RDAP** (RFC 9083), successeur standard du
WHOIS conçu pour les requêtes automatisées, via le service public
[rdap.org](https://about.rdap.org/) puis le serveur RDAP officiel du registre
vers lequel rdap.org redirige (Verisign, AFNIC, Public Interest Registry,
Google Registry, Nominet, Identity Digital).

### Base juridique

- **Base RGPD** : intérêt légitime (article 6.1.f) sur des données
  d'enregistrement publiques, publiées par les registres pour cet usage.
- **CGU** : respect des conditions d'utilisation de rdap.org et des registres
  (Verisign RDAP Terms of Service, AFNIC, PIR, Google Registry, Nominet,
  Identity Digital).
- **robots.txt** : politique stricte, sans exception, re-vérifiée à chaque saut
  de redirection. Vérifié le 2026-11-09 : rdap.org et rdap.verisign.com
  répondent 400 sur /robots.txt, rdap.nic.fr et pubapi.registry.google 404
  (accès autorisé) ; publicinterestregistry et identitydigital autorisent les
  chemins RDAP ; rdap.nominet.uk : erreur de récupération (fail-open du moteur).
- **Débit** : 0,2 requête/s par hôte, rafale 1, une seule requête par cible.

### Données collectées

- Domaine, bureau d'enregistrement (nom, identifiant IANA, site web, e-mail
  **abuse** de rôle), dates de création / expiration / dernière modification,
  statuts EPP, serveurs de noms.
- Organisation et pays du titulaire **uniquement s'ils sont publiés en clair**.
  Les données masquées au titre du RGPD (« REDACTED FOR PRIVACY »,
  « Data Protected », « Ano Nymous », champs listés dans `redacted` RFC 9537)
  restent masquées : le module ne tente jamais de les retrouver.
- Jamais émis : nom d'une personne physique, e-mails, téléphones et adresses
  des contacts titulaire / administratif / technique, mots de passe ou
  identifiants. Les liens `rel=related` (RDAP du bureau d'enregistrement) ne
  sont pas suivis.

### Procédure de retrait

Un registre peut demander à être retiré : supprimer l'hôte de
`scope.domains` (et de `data_sources`) dans `manifest.yaml`, incrémenter la
version patch, noter le changement dans `CHANGELOG.md`.

## English

This module queries **RDAP** (RFC 9083), the standard WHOIS successor designed
for automated queries, through the public rdap.org service and then the
registry's official RDAP server rdap.org redirects to.

- **Legal basis**: legitimate interest (GDPR art. 6.1.f) on public
  registration data.
- **Terms**: respects rdap.org's and the registries' terms of service.
- **robots.txt**: strict policy, no exceptions, re-checked on every redirect hop.
- **Rate**: 0.2 request/s per host, burst 1, one request per target.
- **Data**: domain, registrar (name, IANA id, website, role abuse e-mail),
  creation / expiry / last-changed dates, EPP status, name servers; registrant
  organisation and country only when published unredacted. GDPR-redacted data
  stays redacted. Personal contact data (names of natural persons, e-mails,
  phones, postal addresses of registrant/admin/tech contacts) and any
  credential are never emitted. `rel=related` registrar RDAP links are never
  followed.
- **Takedown**: remove the host from `scope.domains` in `manifest.yaml`, bump
  the patch version, record it in `CHANGELOG.md`.
