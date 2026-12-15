# Périmètre légal — username_sites / Legal scope — username_sites

## FR

Ce module demande à une liste de sites publics si un compte portant le pseudo
cherché existe. Il lit une page publique par site ; quand le site répond oui,
il relit la même adresse avec un nom tiré au hasard pour écarter les sites
qui répondent oui à tout.

- **Ce qu'un résultat veut dire** : « un compte de ce nom existe sur ce
  site ». Jamais « il appartient à la même personne ». La confiance est
  plafonnée à 0,70 (elle sert au tri ; l'application ne l'affiche plus).
  Un nom affiché ou une photo relevés dans la page ne prouvent pas davantage
  l'identité de la personne.
- **Base légale RGPD** : intérêt légitime (art. 6.1.f) sur des pages
  publiques. Le rapprochement de comptes de plusieurs sites dresse un profil :
  `pii_level: medium`. Le module ne conserve rien.
- **Catégories jamais interrogées** : sites pour adultes, de rencontres, de
  santé, politiques, et les sites qui révèlent une orientation, une opinion,
  une religion ou une origine (liste nommée dans `data/overrides.json`,
  raison `sensitive`). Y figurer est en soi une information sensible, et une
  erreur d'homonyme y serait nuisible.
- **Conditions d'utilisation** : il n'existe pas de page de conditions unique
  pour plus de cent sites ; `legal.tos_url` pointe donc vers le
  dépôt du jeu de données. Les conditions de certains sites interdisent les
  accès automatisés. Ce risque ne peut pas être supprimé ; il est réduit par
  ce qui suit, et la notice le dit à l'utilisateur.
- **Identité** : User-Agent fixe du moteur (il nomme COSINT et son dépôt).
  Aucun déguisement en navigateur, aucun cookie, aucun en-tête ajouté.
- **Méthode** : GET uniquement. Jamais de formulaire, jamais de point d'entrée
  d'inscription, de connexion ou de réinitialisation de mot de passe (règle
  S12 : ces entrées du jeu de données sont écartées). Les redirections ne
  sont pas suivies. Les entrées qui exigent un en-tête, un cookie ou une
  protection anti-robot sont écartées. Sans clé : les entrées dont l'adresse
  porte une clé ou un identifiant d'application sont écartées, le module ne
  se sert jamais de l'accès d'un tiers.
- **Un compte, rien d'autre** : chaque adresse interrogée est celle d'un
  compte du site lui-même. Sont écartées (raisons `not_a_profile` et
  `third_party` de `data/overrides.json`) les entrées où le pseudo sert de
  terme de recherche, ou désigne une collection, un jeton, une invitation,
  une communauté, une page de don, et celles qui passent par un site tiers.
- **robots.txt** : politique `strict`, `robots_override: false`, une lecture
  par hôte et par recherche. Limite connue du moteur : un robots.txt
  illisible (erreur, 5xx, 403, redirection hors liste) vaut « pas de règle ».
  Pour cette raison la validation en ligne ne garde que les sites dont le
  robots.txt donne une réponse nette sur l'hôte lui-même.
- **Débit** : 1 requête par seconde et par hôte, rafale 2 ; 3 requêtes au plus
  par hôte et par recherche (robots.txt, page, contre-vérification) ; 300
  sites au plus ; 12 requêtes simultanées au plus ; arrêt à 54 s.
- **Hôtes contactés** : exactement ceux de `scope.domains` (liste fermée,
  sans joker, générée depuis les données ; voir `SITES.md`). Un hôte absent
  de cette liste n'est jamais contacté, même si les données le nomment.
- **Lancement** : seulement quand l'utilisateur le choisit (jamais dans
  « lancer tous les modules »), une recherche à la fois.
- **Votre adresse IP** : une recherche envoie plusieurs centaines de requêtes
  depuis votre connexion en moins d'une minute. Chaque site voit votre
  adresse IP et le pseudo cherché ; un employeur ou un fournisseur d'accès
  peut le remarquer. COSINT n'anonymise rien (`opsec_notice: true`) : pour
  une enquête sensible, activez un VPN avant de lancer.
- **Données** : `data/wmn-data.json` (WhatsMyName, CC BY-SA 4.0, non modifié).
  Attribution : `data/NOTICE.md`. Les comptes d'exemple (`known`) que le
  fichier contient ne sont jamais lus par le module ; seul le script de
  validation du mainteneur s'en sert.
- **Aperçu du profil (1.1.0)** : quand l'adresse lue est la page du profil et
  que la réponse est du HTML, le module relève dans l'en-tête public de cette
  page (balises Open Graph, Twitter, `description`, `<title>`) un nom affiché,
  une présentation et l'adresse d'une photo (lignes `profile_display_name`,
  `profile_bio`, `profile_image_url`, rendues après la synthèse). **Aucune
  requête de plus** : c'est la page déjà lue pour la détection. Le texte est
  nettoyé (entités, balises, caractères de contrôle et de direction retirés,
  longueur bornée), le nom du site et le pseudo sont retirés du titre, et une
  valeur identique sur la page de contre-vérification (générique, donc celle
  du site) est écartée. Données publiées volontairement par le titulaire du
  compte sur sa page publique : même base légale (art. 6.1.f), même
  `pii_level: medium`.
- **Photos de profil** : le module ne télécharge aucune image. L'**application**
  télécharge ensuite les photos trouvées à l'adresse donnée par chaque page de
  profil — n'importe quel serveur, souvent **hors** du site et de
  `scope.domains` — depuis votre adresse IP, sauf en mode « 100 % local » ou si
  le réglage « Télécharger les photos de profil trouvées » (Paramètres, Réseau)
  est décoché. Ce téléchargement a ses propres garde-fous dans l'application
  (https seulement, adresses publiques seulement, taille et durée bornées,
  aucun cookie ; images génériques d'un site écartées). Les photos sont rangées
  dans le fichier du tableau et partagées avec les collaborateurs de la
  session. La photo d'une fiche se retire par le menu de l'image ; celles des
  lignes d'une liste n'ont pas de commande de retrait et partent avec la fiche
  de résultats. Les octets déjà téléchargés **restent** dans le fichier du
  tableau (aucun nettoyage), chez vous comme chez les collaborateurs, même
  après un retrait ou une annulation ; un export `.trace` ne contient que les
  photos encore utilisées.
- **Verdict** : chaque compte trouvé porte `verification` = `confirmed`
  (contre-vérification « absent ») ou `unchecked` (pas de conclusion).
  L'application affiche « Confirmé » ou « À vérifier » et plus aucun
  pourcentage de confiance.

### État de la liste

Tant que `data/overrides.json` porte `"provisional": true`, la liste n'a
**pas** passé la validation en ligne (`scripts/username-sites/validate_live.py`)
et le module ne doit pas être publié : le test `test_not_provisional` échoue
exprès. La date `robots_checked_at` du manifeste devient celle de cette
validation.

### Procédure de retrait

Sur demande d'un site ou d'une personne concernée : ajouter l'entrée à
`disabled` dans `data/overrides.json`, relancer
`scripts/username-sites/build_scope.py`, incrémenter la version et le noter
dans `CHANGELOG.md`. L'hôte quitte alors `scope.domains` et ne peut plus être
contacté.

## EN

This module asks a list of public sites whether an account with the searched
username exists. It reads one public page per site; when the site answers
yes, it reads the same address again with a random name, to discard sites
that answer yes to everything.

- **What a result means**: "an account with this name exists on that site".
  Never "it belongs to the same person". Confidence is capped at 0.70 (used
  for sorting; the application no longer shows it). A display name or photo
  read from the page does not prove the person's identity either.
- **GDPR lawful basis**: legitimate interest (art. 6.1.f) on public pages.
  Matching accounts across sites builds a profile: `pii_level: medium`. The
  module stores nothing.
- **Never queried**: adult, dating, health and political sites, and sites
  that reveal an orientation, an opinion, a religion or an origin (named in
  `data/overrides.json`, reason `sensitive`).
- **Terms of service**: there is no single terms page for more than a hundred
  sites, so `legal.tos_url` points to the dataset repository. The terms of
  some sites forbid automated access. That risk cannot be removed; it is
  reduced by the points below and stated in the notice.
- **Identity**: the engine's fixed User-Agent (it names COSINT and its
  repository). No browser disguise, no cookie, no added header.
- **Method**: GET only. Never a form, never a sign-up, login or
  password-reset endpoint (rule S12 drops those dataset entries). Redirects
  are not followed. Entries that need a header, a cookie or an anti-bot
  protection are dropped. Keyless: entries whose address carries an
  application key or identifier are dropped; the module never uses a third
  party's access.
- **An account, nothing else**: every address asked is the page of an account
  on the site itself. Entries where the username is a search term, or names
  a collection, a token, an invitation, a community or a donation page, and
  entries that go through a third-party site, are dropped (reasons
  `not_a_profile` and `third_party` in `data/overrides.json`).
- **robots.txt**: `strict` policy, `robots_override: false`, one read per
  host per search. Known engine limit: an unreadable robots.txt (error, 5xx,
  403, off-list redirect) counts as "no rules". For that reason the live
  validation only keeps sites whose robots.txt gives a definite answer on
  the host itself.
- **Rate**: 1 request per second per host, burst 2; at most 3 requests per
  host per search (robots.txt, page, counter-check); at most 300 sites; at
  most 12 requests at a time; stop at 54 s.
- **Hosts contacted**: exactly those of `scope.domains` (closed list, no
  wildcard, generated from the data; see `SITES.md`).
- **Start**: only when the user picks it, one search at a time.
- **Your IP address**: one search sends several hundred requests from your
  connection in under a minute. Every site sees your IP address and the
  username searched. COSINT anonymises nothing (`opsec_notice: true`): for a
  sensitive investigation, turn on a VPN first.
- **Data**: `data/wmn-data.json` (WhatsMyName, CC BY-SA 4.0, unmodified).
  Attribution: `data/NOTICE.md`. The sample accounts (`known`) inside the
  file are never read by the module; only the maintainer's validation script
  uses them.
- **Profile preview (1.1.0)**: when the address read is the profile page and
  the answer is HTML, the module reads from the public head of that page
  (Open Graph and Twitter tags, `description`, `<title>`) a display name, a
  bio and a photo address (findings `profile_display_name`, `profile_bio`,
  `profile_image_url`, emitted after the summary). **No extra request**: it
  is the page already fetched for detection. The text is cleaned (entities,
  tags, control and bidi characters removed, length capped), the site name
  and the username are removed from the title, and a value identical on the
  counter-check page (generic, so the site's own) is dropped. Data the
  account holder published on a public page: same lawful basis (art. 6.1.f),
  same `pii_level: medium`.
- **Profile photos**: the module downloads no image. The **application** then
  downloads the photos found from the address given by each profile page —
  any server, often **outside** the site and `scope.domains` — from your IP
  address, unless "100% local" mode is on or the "Download the profile photos
  found" setting (Settings, Network) is unticked. That download has its own
  guards in the application (https only, public addresses only, bounded size
  and time, no cookie; a site's generic images left out). Photos are stored in
  the board file and shared with the collaborators of the session. A card's
  photo is removed from the image menu; the photos of list rows have no remove
  action and go with the results card. Bytes already downloaded **stay** in
  the board file (no clean-up), on your side and your collaborators', even
  after a removal or an undo; a `.trace` export only holds the photos still in
  use.
- **Verdict**: every account found carries `verification` = `confirmed`
  (counter-check "absent") or `unchecked` (no conclusion). The application
  shows "Confirmed" or "To check" and no longer any confidence percentage.

### List status

While `data/overrides.json` says `"provisional": true`, the list has **not**
passed the live validation and the module must not be released: the test
`test_not_provisional` fails on purpose.

### Takedown

On request from a site or a data subject: add the entry to `disabled` in
`data/overrides.json`, run `scripts/username-sites/build_scope.py` again,
bump the version and note it in `CHANGELOG.md`.
