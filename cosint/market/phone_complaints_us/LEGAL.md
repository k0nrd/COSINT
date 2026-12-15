# Périmètre légal — phone_complaints_us

## FR

Ce module lit uniquement le jeu de données ouvertes « CGB - Consumer Complaints
Data » de la FCC (Federal Communications Commission, États-Unis), sans clé et
en lecture seule, à raison d'une requête par recherche.

- **Source** : `https://opendata.fcc.gov/resource/3xyp-aqkj.json` (API Socrata
  du portail de données ouvertes de la FCC, sans inscription ; page du jeu :
  <https://opendata.fcc.gov/d/3xyp-aqkj>).
- **Licence des données** : « Public Domain U.S. Government » (fiche du jeu,
  relevée le 2026-11-17 ; lien de la fiche :
  <https://www.usa.gov/government-works>). La page usa.gov elle-même n'a pas
  été relue lors de l'écriture du module.
- **Avertissement de la source** (fiche du jeu, 2026-11-17) : « The FCC does
  not verify the facts alleged in these complaints. » Les plaintes sont des
  déclarations de consommateurs, non vérifiées.
- **Ce qu'un résultat veut dire** : des consommateurs ont signalé des appels
  *affichant* ce numéro. Cela ne dit pas que le titulaire du numéro a appelé :
  les appelants usurpent couramment le numéro affiché. L'étude préalable a
  relevé 35 plaintes citant des numéros en `202-555-01xx`, plage réservée à
  la fiction et attribuée à aucun abonné. La confiance est plafonnée à 0,50.
- **Ce qu'une absence de résultat veut dire** : rien. Une part des numéros
  du jeu est écrite sous d'autres formes que les trois cherchées (étude
  préalable, 2026-11-17 : 1 017 694 des 1 791 812 lignes portant un numéro
  suivent la forme `ddd-ddd-dddd` ; la répartition du reste n'a pas été
  mesurée) ; le module n'émet alors aucun résultat, jamais un « numéro sain ».
- **Débit** : 1 requête/s (rafale 1), conforme au `Crawl-delay: 1` du
  robots.txt du portail ; une seule requête par cible ; délai de 15 s. Le
  module ne réessaie jamais et ne suit aucune redirection.
- **Quota sans jeton d'application** : documentation Socrata lue le 2026-11-22
  (<https://dev.socrata.com/docs/app-tokens.html>) : les requêtes sans jeton
  proviennent d'un quota partagé par adresse IP (« requests that aren't using
  an application token come from a shared pool via IP address »), une adresse
  qui envoie trop de requêtes peut être bridée, et la réponse est alors un
  statut 429. La page ne donne aucun chiffre. Le module n'utilise pas de
  jeton (aucune clé) ; depuis la version 1.0.1, un 429 est signalé comme un
  quota atteint, que l'application affiche « bloqué par le site (trop de
  requêtes, réessayez plus tard) », et non plus comme une simple absence de
  signalement ; le module ne réessaie pas. Derrière une sortie VPN partagée,
  ce quota peut être déjà consommé par d'autres.
- **robots.txt** : politique stricte, aucune exception. Le 2026-11-17,
  `opendata.fcc.gov/robots.txt` déclarait `Crawl-delay: 1` et n'interdisait
  pas `/resource/` (relevé de l'étude préalable, non revérifié depuis). Si le
  portail l'interdit un jour, le module passe à « bloqué » sans changement de
  code.
- **Base RGPD** : intérêt légitime (article 6.1.f).
- **Données personnelles** : un numéro de téléphone peut être rattaché à une
  personne. Le module ne remonte que trois agrégats (nombre de plaintes,
  période, répartition par motif). La requête demande au service une réponse
  déjà agrégée : la ville, l'État, le code postal du consommateur, sa
  position et les champs de texte libre ne sont ni demandés ni lus.
- **Ce qui est envoyé** : le numéro cherché, en trois écritures, à
  `opendata.fcc.gov` uniquement, un service de données du gouvernement
  américain (hébergé par un prestataire aux États-Unis). L'exploitant voit
  donc à quel numéro vous vous intéressez, depuis votre adresse IP. Seuls les
  numéros écrits avec l'indicatif `+1` (ou `001`) sont envoyés ; tout autre
  numéro ne produit aucune requête.
- **Votre adresse IP** : les requêtes partent de votre adresse IP, visible des
  services interrogés ; pour une enquête sensible, activez un VPN avant de
  lancer. COSINT n'anonymise rien.
- **Indépendance** : COSINT n'est ni fourni ni soutenu par la FCC.

### Non vérifié

- Aucune requête réelle n'a été envoyée par ce module (ni par le client du
  moteur) : les formes de réponse viennent des relevés du 2026-11-17, faits
  avec un autre client. Voir le contrôle F2 du plan de validation.
- Le nom des colonnes agrégées (`count`, `min_ticket_created`,
  `max_ticket_created`) vient d'un relevé sans `$group` ; la réponse avec
  `$group=issue` n'a pas été relevée.
- L'adresse courte de la page du jeu (`/d/3xyp-aqkj`) n'a pas été ouverte.
- Les autres écritures de numéros présentes dans le jeu n'ont pas été
  mesurées.

### Procédure de retrait

L'exploitant du portail peut demander le retrait de son service du périmètre :
désinstaller le module depuis le Market, ou retirer `opendata.fcc.gov` de
`scope.domains` dans `manifest.yaml` et incrémenter la version.

## EN

This module reads only the FCC (Federal Communications Commission, United
States) open dataset "CGB - Consumer Complaints Data", without a key and
read-only, with one request per lookup.

- **Source**: `https://opendata.fcc.gov/resource/3xyp-aqkj.json` (Socrata API
  of the FCC open data portal, no registration; dataset page:
  <https://opendata.fcc.gov/d/3xyp-aqkj>).
- **Data licence**: "Public Domain U.S. Government" (dataset record, read on
  2026-11-17; link given by the record:
  <https://www.usa.gov/government-works>). The usa.gov page itself was not
  re-read while writing this module.
- **Source disclaimer** (dataset record, 2026-11-17): "The FCC does not verify
  the facts alleged in these complaints." Complaints are consumers' statements
  and are not verified.
- **What a result means**: consumers reported calls *showing* this number. It
  does not say that the number's holder made the calls: callers routinely
  spoof the number they display. The preliminary study found 35 complaints
  naming numbers in `202-555-01xx`, a range reserved for fiction and held by
  no subscriber. Confidence is capped at 0.50.
- **What no result means**: nothing. Part of the numbers in the dataset
  are written in other forms than the three searched (preliminary study,
  2026-11-17: 1,017,694 of the 1,791,812 rows carrying a number use the
  `ddd-ddd-dddd` form; the distribution of the rest was not measured); the
  module then returns no result, never a "clean number".
- **Rate**: 1 request/s (burst 1), matching the portal's robots.txt
  `Crawl-delay: 1`; a single request per target; 15 s timeout. The module
  never retries and follows no redirect.
- **Quota without an application token**: Socrata documentation read on
  2026-11-22 (<https://dev.socrata.com/docs/app-tokens.html>): requests
  without a token "come from a shared pool via IP address", an address that
  sends too many requests may be throttled, and the answer is then a 429
  status. The page gives no figure. The module uses no token (no key); since
  version 1.0.1, a 429 is reported as a spent quota, which the application
  shows as "blocked by the site (too many requests, try again later)", no
  longer as a mere absence of complaints; the module does not retry. Behind a
  shared VPN exit, that quota may already be spent by others.
- **robots.txt**: strict policy, no exception. On 2026-11-17,
  `opendata.fcc.gov/robots.txt` declared `Crawl-delay: 1` and did not disallow
  `/resource/` (recorded by the preliminary study, not re-checked since). If
  the portal disallows it later, the module turns to "blocked" with no code
  change.
- **GDPR basis**: legitimate interest (art. 6.1.f).
- **Personal data**: a phone number can be tied to a person. The module
  returns three aggregates only (number of complaints, period, breakdown by
  reason). The query asks the service for an already aggregated answer: the
  consumer's city, state, zip code, location and the free-text fields are
  neither requested nor read.
- **What is sent**: the number you look up, in three spellings, to
  `opendata.fcc.gov` only, a U.S. government data service (hosted by a
  contractor in the United States). The operator therefore sees which number
  you are interested in, from your IP address. Only numbers written with the
  `+1` (or `001`) country code are sent; any other number produces no request.
- **Your IP address**: requests leave from your own IP address, which the
  services contacted can see; for a sensitive investigation, turn on a VPN
  first. COSINT does not anonymise anything.
- **Independence**: COSINT is neither provided nor supported by the FCC.

### Not verified

- No real request was sent by this module (nor by the engine client): the
  answer shapes come from the 2026-11-17 samples, taken with another client.
  See check F2 of the validation plan.
- The names of the aggregated columns (`count`, `min_ticket_created`,
  `max_ticket_created`) come from a sample without `$group`; the answer with
  `$group=issue` was not sampled.
- The short address of the dataset page (`/d/3xyp-aqkj`) was not opened.
- The other spellings of numbers present in the dataset were not measured.

### Takedown

The portal operator can ask for its service to be removed from scope:
uninstall the module from the Market, or remove `opendata.fcc.gov` from
`scope.domains` in `manifest.yaml` and bump the version.
