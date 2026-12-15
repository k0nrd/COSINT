# Périmètre légal — person_name_search

## FR

Ce module envoie un nom de personne à huit services publics, sans clé et en
lecture seule (GET uniquement) : une requête de recherche par service, plus
la lecture du `robots.txt` de theses.fr et d'IdRef (dix requêtes au plus).
Il ne rend que des **candidats** : des fiches qui portent ce nom, homonymes
tant que l'enquêteur ne les a pas vérifiées par un autre élément.

Ceci est une lecture attentive des textes cités, **pas un avis juridique**.

### Sources : conditions lues, et quand

Règle du projet : une source n'entre dans `scope.domains` que si ses
conditions ont été lues, et le module n'est publié qu'avec au moins quatre
sources dans ce cas. Les huit le sont. Toutes les lectures ci-dessous ont été
faites le **2026-11-22**, par un outil de lecture de pages web (pas par le
module, pas depuis le poste de l'utilisateur). « Lu » veut dire : le texte de
la page citée a été lu ce jour-là ; rien de plus.

| Source | Hôte | Conditions lues | Lu le |
|---|---|---|---|
| Recherche d'entreprises (État français, DINUM) | `recherche-entreprises.api.gouv.fr` | Fiche du service sur data.gouv.fr : accès « Ouvert », API « totalement ouverte d'accès », « 7 appels / seconde. L'administration s'autorise à baisser cette limite en cas de surcharge des serveurs », les entreprises non diffusibles ne sont pas exposées. **Ligne de licence** : la fiche ne donne pas de licence propre à l'API ; elle porte seulement la mention générale du site (« Sauf indication contraire, tout le contenu de ce site est disponible sous la licence Open Licence 2.0 »). <https://www.data.gouv.fr/dataservices/api-recherche-dentreprises/> | 2026-11-22 |
| OpenAlex (Impactstory, Inc.) | `api.openalex.org` | Conditions d'utilisation (PDF de référence, daté du 2026-10-02 par ses métadonnées) et page « Rate limits and authentication » (mise à jour le 2026-11-17). Sans clé : requêtes simples admises, budget quotidien compté **par adresse IP**, 10 requêtes par seconde ; budget épuisé ou débit dépassé : réponse 429. Les conditions interdisent notamment d'utiliser le service pour harceler ou nuire à une personne, de lui imposer une charge disproportionnée, et de copier les données « for any other unauthorized purpose ». Elles disent aussi que toute réutilisation non autorisée des données est interdite sans accord écrit, alors que la documentation du service présente les données comme libres (CC0) : **cette contradiction n'est pas levée**. Le module n'utilise que la recherche publique et ne recopie pas le jeu de données. <https://openalex.org/OpenAlex_termsofservice.pdf> | 2026-11-22 |
| theses.fr (Abes) | `theses.fr` | « Guide de réutilisation des données de theses.fr » (Abes, mise à jour mai 2022) : données « disponibles sous licence ouverte Etalab 2.0 » ; données personnelles « réduites au strict nécessaire » (noms et prénoms des personnes liées aux thèses, liste des thèses) ; droit d'accès et de rectification auprès de l'Abes. Fiche data.gouv.fr de l'API d'interrogation : accès ouvert, pas de limite de débit annoncée, pas de conditions propres à l'API. `robots.txt` lu : `Crawl-delay: 5`, et environ deux cents lignes `Disallow` qui désignent des fiches une à une. <https://abes.fr/guide-reutilisation-donnees-theses-fr> | 2026-11-22 |
| IdRef (Abes) | `www.idref.fr` | Page de l'Abes « Respect du RGPD dans le cadre du traitement des données bibliographiques, des autorités et des référentiels » : « la réutilisation des données de l'application IdRef est libre et gratuite sous réserve du respect de la licence ouverte de la mission Etalab » ; les auteurs « disposent d'un droit d'accès, de rectification et d'opposition ». Page « Formats de données disponibles » : réutilisation libre et gratuite sous réserve de citer la source et la date de récupération. Aucune condition propre à l'interface de recherche n'a été trouvée. `robots.txt` lu : `Crawl-delay: 5`, une centaine de lignes `Disallow` qui désignent des fiches. <https://abes.fr/rgpd-donnees-bibliographiques-et-autorites-abes> | 2026-11-22 |
| Library of Congress — noms d'autorité | `id.loc.gov` | Page « Legal » de la Library of Congress (datée du 17 décembre 2020) : la bibliothèque se réserve de bloquer les adresses IP qui n'honorent pas ses fichiers robots ; elle recommande au plus 10 requêtes par minute pour un programme. La page ne parle pas du service de données liées en particulier, et la page technique de ce service a répondu 403 à l'outil de lecture : **documentation du service de suggestion non lue**. `Crawl-delay: 3` relevé par l'étude préalable du 2026-11-17. <https://www.loc.gov/legal/> | 2026-11-22 |
| GND via lobid (hbz) | `lobid.org` | « Richtlinien einer rücksichtsvollen lobid-Nutzung » : données sous CC0, « an keinerlei Auflagen oder Bedingungen geknüpft » ; envoyer un agent utilisateur parlant et stable (c'est le cas : l'agent de COSINT nomme le projet) ; repères de 30 recherches complexes par minute ; ce sont des recommandations, pas des règles. À noter : la page de documentation de l'API a répondu par une page de protection contre les robots à l'outil de lecture. Si le service fait de même avec COSINT, la source est comptée « bloquée » et nommée dans la synthèse. <https://lobid.org/usage-policy/> | 2026-11-22 |
| data.bnf.fr (Bibliothèque nationale de France) | `data.bnf.fr` | Page « Licence » (mise à jour le 2026-04-28) : métadonnées descriptives placées sous Licence Ouverte depuis le 1er janvier 2014, réutilisation gratuite « sous réserve du maintien de la mention de leur source et de l'indication de leur date de récupération ». La version de la licence n'est pas précisée sur la page. Aucune condition propre au point d'accès SPARQL. <https://data.bnf.fr/fr/licence> | 2026-11-22 |
| Bluesky (Bluesky Social, PBC) | `public.api.bsky.app` | Conditions d'utilisation (mises à jour le 14 août 2025) : aucune clause sur l'accès automatisé, la collecte ou l'API ; elles disent que Bluesky « does not control how others may use your Content ». Guide « Labels and moderation » de la documentation (lu dans son dépôt source) : l'étiquette `!no-unauthenticated` « makes the content inaccessible to logged-out users in applications which respect the label » et fait partie des étiquettes qu'un compte peut se donner lui-même. Les règles de débit de l'interface publique n'ont pas pu être lues. <https://bsky.social/about/support/tos> | 2026-11-22 |

mastodon.social, source de la version 1.0.0, a été retiré en 1.1.0 : aucun
candidat lors des deux recherches réelles du 2026-11-22 ; décision du
propriétaire du projet du 2026-12-09. Le module ne l'interroge plus et ses
conditions ne sont plus reprises ici.

Non lus, à faire par un humain avant publication : la documentation du
service de suggestion d'id.loc.gov ; les règles de débit de l'interface
publique de Bluesky ; la politique de confidentialité d'OpenAlex ; la version
exacte de la Licence Ouverte retenue par la BnF ; le texte même de la Licence
Ouverte 2.0 (seules les pages des éditeurs qui la citent ont été lues).

### Attribution (licences qui la demandent)

Chaque ligne rendue porte le nom de sa source (champ `site`), un lien vers la
fiche à la source et l'heure de la requête ; la ligne de synthèse est datée.

- theses.fr et IdRef : données de l'Abes, Licence Ouverte Etalab 2.0.
- data.bnf.fr : Bibliothèque nationale de France, Licence Ouverte.
- Recherche d'entreprises : État français (données Insee et registre
  national des entreprises).
- GND : Deutsche Nationalbibliothek, servie par lobid (hbz), CC0.
- OpenAlex ; Library of Congress Name Authority File.

### Règles du module

- **robots.txt** : politique stricte du moteur, aucune exception. En plus, le
  module lit lui-même le `robots.txt` de theses.fr et d'IdRef : ces deux
  fichiers désignent des fiches une à une (cela ressemble à des demandes de
  retrait des moteurs de recherche ; aucune page ne l'explique, c'est une
  lecture de leur forme). Un candidat dont la fiche — ou, pour theses.fr,
  une des thèses — y figure est écarté. Si le fichier ne peut pas être lu
  (statut autre que 200, page HTML, fichier coupé), la source ne donne rien.
- **Délais demandés** : cinq secondes entre le `robots.txt` et la recherche
  sur theses.fr et IdRef (débit de 0,2 requête par seconde et par hôte) ; le
  module ne rend la main que cinq secondes après sa dernière requête à ces
  deux hôtes et trois secondes après celle à id.loc.gov, pour que deux
  recherches à la suite gardent l'écart. Limite : le moteur lit lui aussi le
  `robots.txt` de chaque hôte, sans délai, juste avant la première requête
  du module (comportement du moteur, commun à tous les modules).
- **Redirections** : jamais suivies. Le nom n'est pas renvoyé une seconde
  fois ; une source qui redirige est nommée « redirection non suivie ».
- **Quotas** : une réponse 429 (ou un message de quota) écarte la source,
  nommée dans la synthèse ; aucune nouvelle tentative. OpenAlex compte un
  petit budget quotidien par adresse IP : derrière une sortie de VPN
  partagée, il est souvent déjà dépensé.
- **Base RGPD** : intérêt légitime (article 6.1.f), à apprécier par
  l'enquêteur, qui est le responsable du traitement. COSINT ne conserve rien.
- **Exactitude (homonymes)** : candidats seulement, confiance 0,35 au plus
  (0,25 pour un profil, 0,15 dès que la source annonce plus de cinq fiches).
  Au-delà de 25 fiches, la source ne donne que leur nombre. Chaque mot saisi
  doit figurer dans le nom du candidat. Une ligne veut dire « une fiche à ce
  nom existe à la source », jamais « c'est la personne » ; aucun pourcentage
  n'est affiché.
- **Minimisation**, niveau déclaré `medium`. Par candidat : le nom tel que
  la source l'écrit, une ligne de contexte, la nature de la source, le lien.
  Ne sont **jamais** lus ni émis, même quand la réponse les contient :
  dates et années de naissance et de décès, nationalité, genre, conjoint,
  enfants, fratrie, lieux de naissance et de décès, photos et avatars,
  biographies, adresses, identifiants ORCID. Un chiffre présent dans un nom
  ou une vedette est retiré (une année de naissance s'y trouve souvent).
- **Entrepreneurs individuels** : jamais candidats (catégorie juridique 1xxx
  ou absente) ; l'« entreprise » y est la personne et le siège, souvent un
  domicile. Une fiche à diffusion partielle est écartée aussi.
- **Catégories particulières (article 9)** : aucune source politique,
  syndicale, religieuse, de santé, judiciaire ou de sanctions.
- **Refus exprimés à la source** : compte Bluesky portant une étiquette
  système (préfixe « ! », dont `!no-unauthenticated`) écarté ; fiches
  désignées par les `robots.txt` de theses.fr et d'IdRef écartées.
- **Bluesky** : seul endroit où un nom civil mène à un compte social. Gardé
  par décision du propriétaire du projet, parce que l'interface est publique
  et documentée, que le compte affiche lui-même ce nom et que les refus des
  titulaires sont respectés. Un compte dont seule la biographie contient les
  mots cherchés n'est jamais rendu.
- **Risque pour les personnes** : attribuer à quelqu'un l'activité d'un
  homonyme peut lui nuire ; révéler des informations qui exposent une
  personne à un risque est puni par l'article 223-1-1 du code pénal (rappel
  de la CNIL, « Recoupement d'informations en ligne », lu par l'étude
  préalable).
- **Votre adresse IP** : les requêtes partent de votre connexion ; chacun
  des huit services voit votre adresse IP et le nom cherché. COSINT
  n'anonymise rien. Pour une enquête sensible, activez un VPN qui couvre
  tout l'ordinateur avant de lancer ; il masque l'adresse IP, pas le nom.

## EN

This module sends a person's name to eight public services, without a key and
read-only (GET only): one search request per service, plus a read of the
`robots.txt` of theses.fr and IdRef (ten requests at most). It only
returns **candidates**: records that carry this name, namesakes until the
investigator has confirmed them with something else.

This is a careful reading of the texts quoted, **not legal advice**.

### Sources: terms read, and when

Project rule: a source enters `scope.domains` only when its terms have been
read, and the module ships only with at least four such sources. All eight
qualify. Every reading below was done on **2026-11-22**, with a web page
reading tool (not by the module, not from the user's computer). "Read" means:
the text of the page quoted was read that day; nothing more.

| Source | Host | Terms read | Read on |
|---|---|---|---|
| French State company search (DINUM) | `recherche-entreprises.api.gouv.fr` | Service page on data.gouv.fr: access "Ouvert", "7 appels / seconde", the administration may lower the limit, non-disclosable companies are not exposed. **Licence line**: the page states no licence for the API itself, only the site-wide mention (content under Open Licence 2.0 unless stated otherwise). | 2026-11-22 |
| OpenAlex (Impactstory, Inc.) | `api.openalex.org` | Terms of use (reference PDF, dated 2026-10-02 by its metadata) and the "Rate limits and authentication" page (updated 2026-11-17). Without a key: basic queries allowed, a daily budget counted **per IP address**, 10 requests per second, 429 when spent. The terms forbid using the service to harass or harm a person, imposing a disproportionate load, and copying the data "for any other unauthorized purpose". They also say unauthorised reuse of the data needs written consent while the documentation presents the data as CC0: **this contradiction is not resolved**. The module only uses the public search. | 2026-11-22 |
| theses.fr (Abes) | `theses.fr` | Abes reuse guide (updated May 2022): data under Etalab Open Licence 2.0; personal data reduced to names and the list of theses; access and rectification through Abes. data.gouv.fr page of the query API: open, no rate limit stated, no API-specific terms. `robots.txt` read: `Crawl-delay: 5` and about two hundred `Disallow` lines naming single records. | 2026-11-22 |
| IdRef (Abes) | `www.idref.fr` | Abes GDPR page: reuse of IdRef data is free subject to the Etalab open licence; authors have a right of access, rectification and objection. "Available data formats" page: quote the source and the retrieval date. No terms specific to the search interface were found. `robots.txt` read: `Crawl-delay: 5`, about a hundred `Disallow` lines naming records. | 2026-11-22 |
| Library of Congress — name authorities | `id.loc.gov` | Library of Congress "Legal" page (dated 17 December 2020): IP addresses that do not honour its robots files may be blocked; no more than 10 requests per minute recommended for a program. The page does not mention the linked data service, and that service's technical page answered 403 to the reading tool: **suggest service documentation not read**. `Crawl-delay: 3` as measured by the research of 2026-11-17. | 2026-11-22 |
| GND through lobid (hbz) | `lobid.org` | lobid usage guidelines: data under CC0 with no conditions; send a meaningful, stable User-Agent (COSINT's names the project); about 30 complex searches per minute; recommendations, not rules. Note: the API documentation page answered the reading tool with a bot-protection page. If the service does the same to COSINT, the source is counted as "blocked" and named in the summary. | 2026-11-22 |
| data.bnf.fr (Bibliothèque nationale de France) | `data.bnf.fr` | "Licence" page (updated 2026-04-28): descriptive metadata under the Open Licence since 1 January 2014, free reuse provided the source and the retrieval date are kept. Licence version not stated on the page. No terms specific to the SPARQL endpoint. | 2026-11-22 |
| Bluesky (Bluesky Social, PBC) | `public.api.bsky.app` | Terms of Service (updated 14 August 2025): no clause on automated access, collection or the API. "Labels and moderation" guide (read in its source repository): `!no-unauthenticated` "makes the content inaccessible to logged-out users in applications which respect the label" and is one of the labels an account can give itself. The rate rules of the public interface could not be read. | 2026-11-22 |

mastodon.social, a source in version 1.0.0, was removed in 1.1.0: no
candidate in the two live searches of 2026-11-22; decision of the project
owner of 2026-12-09. The module no longer queries it and its terms are no
longer listed here.

Not read, for a human before release: the documentation of the id.loc.gov
suggest service; the rate rules of the Bluesky public interface; the OpenAlex
privacy policy; the exact Open Licence version used by the BnF; the text of
the Open Licence 2.0 itself.

### Module rules

- **robots.txt**: strict engine policy, no exception. In addition, the
  module reads the `robots.txt` of theses.fr and IdRef itself: both files
  name single records (they read like de-indexing requests; no page explains
  them, this is a reading of their shape). A candidate whose record — or,
  for theses.fr, one of whose theses — is listed there is dropped. If the
  file cannot be read, the source contributes nothing.
- **Requested delays**: five seconds between `robots.txt` and the search on
  theses.fr and IdRef; the module returns only five seconds after its last
  request to these two hosts and three seconds after the one to id.loc.gov.
  Limit: the engine also reads each host's `robots.txt`, with no delay, just
  before the module's first request.
- **Redirects**: never followed.
- **Quotas**: a 429 skips the source, which is named in the summary; no
  retry. OpenAlex counts a small daily budget per IP address: behind a
  shared VPN exit it is often already spent.
- **GDPR basis**: legitimate interest (article 6.1.f), to be assessed by the
  investigator, who is the controller. COSINT stores nothing.
- **Accuracy (namesakes)**: candidates only, confidence 0.35 at most (0.25
  for a profile, 0.15 once the source reports more than five records).
  Above 25 records the source only gives their number. Every typed word
  must be in the candidate's name.
- **Minimisation**, declared level `medium`. Never read or emitted: birth
  and death dates and years, nationality, gender, spouse, children,
  siblings, places of birth and death, photos and avatars, biographies,
  addresses, ORCID identifiers. Any digit found in a name or heading is
  removed.
- **Sole traders**: never candidates. Partially disclosed records are
  dropped too.
- **Special categories (article 9)**: no political, union, religious,
  health, judicial or sanctions source.
- **Opt-outs obeyed**: a Bluesky account carrying a system label (prefix
  "!", including `!no-unauthenticated`) is dropped; records named by the
  `robots.txt` of theses.fr and IdRef are dropped.
- **Bluesky**: the only place where a civil name leads to a social account.
  Kept by decision of the project owner. An account whose biography alone
  contains the words is never returned.
- **Your IP address**: requests leave from your own connection; each of the
  eight services sees your IP address and the name searched. COSINT does not
  anonymise anything. For a sensitive investigation, turn on a VPN that
  covers the whole computer first; it hides the IP address, not the name.
