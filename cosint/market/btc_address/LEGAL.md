# Périmètre légal — btc_address

## FR

Ce module lit uniquement l'explorateur de blocs public mempool.space, sans clé
et en lecture seule, à raison d'une requête par recherche.

- **Source** : `https://mempool.space/api/address/<adresse>` (API REST publique
  de l'explorateur, sans inscription ; documentation :
  <https://mempool.space/docs/api/rest>).
- **Conditions d'utilisation** : <https://mempool.space/terms-of-service>.
  **Conditions non relues** lors de l'écriture de ce module : le site sert une
  application web dont le texte n'est pas lisible par une simple requête, et
  aucune lecture dans un navigateur n'a été faite. L'étude préalable
  (2026-11-09) en retient, de mémoire et sans citation : API publique sans
  clé, les gros consommateurs sont invités à héberger leur propre instance.
  À relire par une personne avant diffusion.
- **Débit** : 0,5 requête/s (rafale 1), une requête par cible. Le service ne
  publie pas de limite dans ses en-têtes ; il répond 429 en cas de rafale
  (relevé de l'étude préalable). Le module ne réessaie jamais.
- **robots.txt** : politique stricte, aucune exception. Le 2026-11-09,
  `mempool.space/robots.txt` renvoyait la page HTML de l'application avec un
  statut 200 (relevé de l'étude préalable, non revérifié depuis) : le moteur
  n'y lit aucune règle et autorise donc la requête. Si le site publie un jour
  un robots.txt restrictif, le module passera à « bloqué » sans changement de
  code.
- **Base RGPD** : intérêt légitime (article 6.1.f).
- **Données personnelles** : la chaîne de blocs Bitcoin est publique par
  construction, mais une adresse peut être rattachée à une personne ; son
  solde et son activité sont alors des données personnelles. Le module ne
  remonte que des compteurs agrégés (solde, total reçu, total dépensé, nombre
  de transactions) ; il ne lit ni la liste des transactions ni les adresses
  des contreparties.
- **Ce qui est envoyé** : l'adresse cherchée, à `mempool.space` uniquement.
  L'exploitant du service voit donc à quelle adresse vous vous intéressez,
  depuis votre adresse réseau.
- **Indépendance** : COSINT n'est ni fourni ni soutenu par le projet Mempool.

### Procédure de retrait

L'exploitant de mempool.space peut demander le retrait de son service du
périmètre : désinstaller le module depuis le Market, ou retirer
`mempool.space` de `scope.domains` dans `manifest.yaml` et incrémenter la
version.

## EN

This module reads only the public block explorer mempool.space, without a key
and read-only, with one request per lookup.

- **Source**: `https://mempool.space/api/address/<address>` (the explorer's
  public REST API, no registration; documentation:
  <https://mempool.space/docs/api/rest>).
- **Terms**: <https://mempool.space/terms-of-service>. **Terms not re-read**
  while writing this module: the site serves a web application whose text
  cannot be read with a plain request, and no browser reading was done. The
  preliminary study (2026-11-09) recorded, from memory and without a quote:
  public keyless API, heavy users are asked to host their own instance. To be
  read by a person before release.
- **Rate**: 0.5 request/s (burst 1), one request per target. The service
  publishes no limit in its headers; it answers 429 on bursts (recorded by the
  preliminary study). The module never retries.
- **robots.txt**: strict policy, no exception. On 2026-11-09,
  `mempool.space/robots.txt` returned the application's HTML page with status
  200 (recorded by the preliminary study, not re-checked since): the engine
  reads no rule in it and therefore allows the request. If the site later
  publishes a restrictive robots.txt, the module turns to "blocked" with no
  code change.
- **GDPR basis**: legitimate interest (art. 6.1.f).
- **Personal data**: the Bitcoin blockchain is public by design, but an address
  can be tied to a person; its balance and activity are then personal data.
  The module returns aggregate counters only (balance, total received, total
  spent, transaction count); it reads neither the transaction list nor
  counterparty addresses.
- **What is sent**: the address you look up, to `mempool.space` only. The
  service operator therefore sees which address you are interested in, from
  your network address.
- **Independence**: COSINT is neither provided nor supported by the Mempool
  project.

### Takedown

The operator of mempool.space can ask for its service to be removed from
scope: uninstall the module from the Market, or remove `mempool.space` from
`scope.domains` in `manifest.yaml` and bump the version.
