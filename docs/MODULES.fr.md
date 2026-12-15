# Modules OSINT — guide d'utilisation (COSINT 2.0)

Les modules OSINT permettent de lancer une recherche **depuis une entité du tableau** et
d'obtenir les résultats sous forme d'**entités reliées**. Ce guide couvre :

1. [Prérequis et préparation](#1-prérequis-et-préparation) — et
   [les 15 modules livrés](#les-15-modules-livrés),
   [ce que les recherches universelles trouvent](#ce-que-les-recherches--universelles--trouvent-et-ne-trouvent-pas),
   [votre adresse IP et votre anonymat](#votre-adresse-ip-et-votre-anonymat)
2. [Lancer une recherche (clic droit)](#2-lancer-une-recherche-clic-droit)
3. [Ce que deviennent les résultats](#3-ce-que-deviennent-les-résultats)
4. [Les modules dans le Market](#4-les-modules-dans-le-market)
5. [Créer un module depuis l'application](#5-créer-un-module-depuis-lapplication)
6. [Modifier le module généré](#6-modifier-le-module-généré)
7. [Ranger](#7-ranger)
8. [Sécurité : ce qu'il faut savoir](#8-sécurité--ce-quil-faut-savoir)
9. [Dépannage](#9-dépannage)
10. [Add-ons : outils OSINT externes](#10-add-ons--outils-osint-externes) — guide complet :
    [ADDONS.fr.md](ADDONS.fr.md)
11. [Market : modules facultatifs et import](#11-market--modules-facultatifs-et-import) —
    guide complet : [MARKET.fr.md](MARKET.fr.md)

---

## 1. Prérequis et préparation

- **Python 3.11 à 3.14** installé sur le poste. Vérifiez avec `python --version`, ou
  `py -3 --version` sous Windows. Sous Windows, cochez *Add python.exe to PATH* à
  l'installation. La préparation de l'environnement exige cette plage (les dépendances
  épinglées n'ont pas encore de paquets précompilés pour Python 3.15) ; si votre Python
  par défaut est plus récent ou plus ancien, COSINT cherche de lui-même un interpréteur
  de la plage installé à côté (`py -3.13`, `python3.12`…).
- **Une seule fois par poste** : ouvrez le **Market** (bouton *Market* de la barre
  d'outils ou de l'écran d'accueil, ou menu **Outils › Market…**) › onglet **Environnement** › **Préparer l'environnement Python**. L'assistant « Choisir mes
  outils de recherche » (Market › **Par pack…**) propose la même préparation à son écran
  Python. COSINT crée alors son propre environnement virtuel dans son dossier de données
  (`python-env/`) et y installe les dépendances du moteur (httpx, pydantic, pyyaml,
  beautifulsoup4, phonenumbers). Votre Python système n'est pas modifié.
  L'installation suit un **verrou à empreintes** livré avec l'application
  (`cosint/requirements.lock.txt`, 17 paquets épinglés avec leur SHA-256) :
  `pip --require-hashes --no-deps --only-binary=:all: --isolated`. Chaque paquet doit
  correspondre exactement à une empreinte du verrou, aucune dépendance n'est résolue en
  ligne, seules des roues précompilées sont acceptées (aucun `setup.py` exécuté) et la
  configuration pip du poste est ignorée. Sans verrou valide, la préparation est refusée.
  Pour rafraîchir ce verrou (développement) :
  [`addons/locks/README.md`](../addons/locks/README.md#rafraîchir-les-verrous-python).
- **Après une mise à jour de COSINT** : l'environnement géré note le verrou avec lequel il
  a été préparé (`python-env/cosint-env.json`). Si le verrou a changé, l'onglet
  **Environnement** affiche *à préparer* et **aucun** module ne peut être lancé tant que
  vous n'avez pas recliqué sur **Préparer l'environnement Python**. Si les dépendances
  s'importent encore, seul ce qui a changé est téléchargé ; s'il en manque une, ou si la
  version mineure de Python a changé, l'environnement est reconstruit entièrement.
- Sous Debian ou Ubuntu, il faut aussi le paquet `python3-venv`. S'il manque, le
  *Journal de préparation* se termine par la commande à lancer
  (`sudo apt install python3-venv`, ou le paquet de votre version de Python).
- Cette préparation **télécharge des paquets** : elle demande le réseau et elle est donc
  refusée en mode « 100 % local ».
- L'état affiché passe à **prêt** quand tout est en place. Si Python n'est pas trouvé
  alors qu'il est installé, utilisez **Choisir Python…** pour indiquer son emplacement, puis
  **Revérifier**.
- Un Python choisi à la main, ou un Python du système qui a déjà tous les paquets, est
  utilisé tel quel (3.11 ou plus, même 3.15) : COSINT vérifie seulement qu'il importe les
  dépendances, pas leurs versions, et n'affiche alors pas *à préparer*, même si son propre
  environnement est périmé.

COSINT reste entièrement utilisable sans Python. Seuls les modules en ont besoin.

### Les 15 modules livrés

Le moteur `cosint` (v0.4.1) est livré avec l'application, avec **15 modules prêts à
l'emploi**. Tous sont du palier
`bundled` (*Officiel*), interrogent uniquement des **sources publiques et documentées,
sans clé ni compte**, respectent `robots.txt` (une seule exception, documentée :
Gravatar) et ne renvoient **jamais de mot de passe ni d'identifiant de connexion**. Aucun
n'utilise un formulaire d'inscription, de connexion ou de mot de passe oublié.

| Module | Type de cible (entité du tableau) | Source | Ce qu'il trouve | Réseau | Limites / quota |
| --- | --- | --- | --- | --- | --- |
| `mastodon_profile` | `username`, `social` (Nom d'utilisateur, Compte / profil) | API publique de mastodon.social (`/api/v1/accounts/lookup`) | URL du profil, handle, nom affiché, avatar, abonnés, dernière activité publique | Oui (mastodon.social) | Instance mastodon.social seulement ; 0,5 requête/s |
| `github_profile` (1.1.0) — « GitHub — profil public et comptes liés » | `username` (Nom d'utilisateur) | API REST GitHub (`api.github.com/users/…`, puis `/social_accounts` si le profil existe) | Profil, nom, avatar, e-mail public, entreprise, localisation, site, compte X, bio, date de création, dépôts publics, abonnés ; **comptes sociaux liés** que le titulaire a choisi d'afficher sur son profil (adresse de chaque compte et identifiant lu dans cette adresse) | Oui (api.github.com) | **60 requêtes/heure par IP** sans clé, quota partagé avec `avatar_owner_lookup` et `email_footprint` ; un profil existant coûte 2 requêtes (environ 30 profils par heure au plus) ; les comptes d'organisation sont traités comme des profils ; les comptes « Enterprise Managed Users » (nom avec `_`) ne sont pas couverts |
| `keybase_profile` | `username` | API Keybase `user/lookup` | Profil, nom complet, localisation, bio, **comptes prouvés** (X/Twitter, GitHub, Reddit, Hacker News…), domaines et sites prouvés | Oui (keybase.io) | Seules les preuves valides sont gardées ; jamais de clé, signature ni `salt` ; 0,5 requête/s |
| `devto_profile` | `username` | API Forem v1 de dev.to (`users/by_username`) | Profil, nom, site, comptes GitHub et X liés, avatar, localisation, bio, date d'inscription (ISO) | Oui (dev.to) | 0,5 requête/s |
| `username_sites` — « Recherche de pseudo multi-sites » | `username` | 151 sites publics ; règles de détection du jeu de données WhatsMyName (CC BY-SA 4.0), liste dans `SITES.md` du module | Les sites où un compte de ce nom existe : lien du profil, catégorie du site, état (*Confirmé* / *À vérifier*) et, quand la page en donne un, un aperçu du profil (nom, présentation, photo) ; une ligne de synthèse datée (en tête de la fenêtre de résultats, ou sur la fiche de départ) | Oui (151 sites) | **À lancer vous-même**, jamais dans « Tous les modules » ; une recherche à la fois ; 3 requêtes au plus par site ; arrêt à 54 s ; 150 résultats au plus ; voir [plus bas](#ce-que-les-recherches--universelles--trouvent-et-ne-trouvent-pas) |
| `email_footprint` — « Empreinte publique d'une adresse e-mail » | `email` (Adresse email) | Libravatar, API GitHub (recherche par adresse publique de profil + un appel de confirmation), Google Public DNS ; analyse hors ligne | Ce que le titulaire a publié lui-même : avatar, profil GitHub affichant l'adresse ; type d'adresse (webmail, domaine propre, alias, fonction) ; « pseudo possible » (simple ligne) | Oui (3 services) | 4 requêtes au plus ; l'adresse en clair va à GitHub, son empreinte à Libravatar ; quota GitHub partagé (60 requêtes/heure par IP) ; ne dit **pas** si la boîte existe ni où un compte existe |
| `gravatar_profile` | `email` (Adresse email) | API Gravatar Profiles v3 + `gravatar.com/avatar` | Profil public, nom affiché, avatar, comptes vérifiés (et leurs identifiants), entreprise, poste, localisation, bio, sites | Oui (api.gravatar.com, gravatar.com) | **L'adresse ne sort jamais du poste** : seule son empreinte SHA-256 est envoyée. **100 requêtes/heure** sans clé, 0,2 requête/s. Exception `robots.txt` documentée (voir `DECISIONS.md`) |
| `disposable_email` | `email`, `domain` | Liste CC0 *disposable-email-domains* embarquée (10 181 domaines, instantané du 2026-11-09) | Domaine de l'adresse et `disposable` = `true`/`false` (sous-domaines compris) | **Non** (hors ligne) | Instantané figé, rafraîchi à chaque version ; « false » veut seulement dire « absent de la liste » (confiance 0,60) |
| `dns_records` (1.1.0) | `domain`, `email` (Nom de domaine, Site web, URL, Adresse email) | API JSON de Google Public DNS (`dns.google/resolve`) | IP (A/AAAA), serveurs de noms, MX et fournisseur de messagerie (Microsoft 365, Google Workspace…), `accepts_mail`, SPF, DMARC (et son e-mail de rapport), enregistrements TXT de vérification ; sur un domaine, en plus : autorités de certification autorisées (CAA), serveur maître et numéro de série du SOA, état DNSSEC (DS), enregistrement HTTPS, politiques MTA-STS, TLS-RPT et BIMI, nom inverse (PTR) de 2 adresses au plus | Oui (dns.google) | 13 à 15 requêtes par domaine (6 de base, puis 7 de plus et le nom inverse de 2 adresses au plus si le domaine existe), 3 par e-mail (MX, TXT, `_dmarc`), 6 pour une adresse e-mail saisie dans une fiche domaine, aucune pour une adresse IP seule ; 1 requête/s, délai de 40 s par cible ; 20 valeurs max par type ; gmail.com est étiqueté « Google Workspace » |
| `rdap_domain` | `domain` | RDAP via rdap.org puis le registre (Verisign, PIR, AFNIC, Google, Nominet, Identity Digital) | Domaine enregistrable, bureau d'enregistrement (nom, n° IANA, site, e-mail d'abus), dates de création/expiration/mise à jour, statuts, serveurs de noms, organisation et pays du titulaire s'ils ne sont pas masqués | Oui (rdap.org + 6 registres) | 0,2 requête/s ; registre hors de ces 7 hôtes → `degraded` ; jamais de contact admin/tech ni de personne physique ; pas la Public Suffix List complète (un extrait de 28 suffixes, recopié dans le code) |
| `phone_parse` (1.1.0) — « Rapport sur un numéro de téléphone (hors ligne) » | `phone` (Numéro de téléphone) | Bibliothèque `phonenumbers` (libphonenumber, Apache-2.0) ; pour la France, plan de numérotation de l'ARCEP embarqué (fichiers des 2026-11-06 et 2026-11-13, Licence Ouverte 1.0) | Format E.164, international et national, validité (et raison d'une invalidité), pays, code pays, zone, type de ligne, fuseau horaire, numéro court, indicatif partagé ; pour la France : **attributaire d'origine de la tranche**, date d'attribution, territoire, **catégorie d'usage** de la tranche | **Non** (hors ligne) | Région par défaut FR pour un numéro sans `+` ; l'opérateur est toujours celui **d'origine de la tranche** (la portabilité n'est pas vue) ; les données ARCEP valent à la date du fichier ; aucun annuaire inversé |
| `bluesky_profile` | `social`, `username` (Compte / profil, Nom d'utilisateur) | AppView publique Bluesky (`public.api.bsky.app`, `getProfile`) | Profil, handle, domaine du handle, nom affiché, avatar, bio et ses liens, site, DID, abonnés, date de création | Oui (public.api.bsky.app) | 1 requête/s ; un nom avec `_` est essayé avec `-` (`john_doe` → `john-doe.bsky.social`) et sa confiance est **divisée par deux** ; `plc.directory` n'est pas interrogé |
| `hibp_breach_catalog` | `domain`, `breach` (Nom de domaine ; Événement dont le titre est le nom de la fuite) | Catalogue public des fuites Have I Been Pwned (API v3 sans clé, CC BY 4.0) | Fuites connues d'un domaine ou d'une fuite nommée : nom, date, date d'ajout, nombre de comptes, catégories de données, description, lien, logo | Oui (haveibeenpwned.com) | **Pas de recherche par e-mail** (clé payante) ; métadonnées d'organisation seulement ; fuites « sensibles » ignorées ; 25 fuites max ; 0,5 requête/s |
| `avatar_owner_lookup` | `image` (Image dont le titre est l'URL de l'avatar) | API GitHub (`/user/{id}`) et API mastodon.social (`/api/v1/accounts/{id}`) | Le compte propriétaire d'une URL d'avatar GitHub ou mastodon.social : profil, identifiant, nom, avatar, sites, entreprise, localisation, date de création | Oui (api.github.com, mastodon.social) | **Pas de recherche d'image inversée** : lit l'identifiant inscrit dans l'URL. Seules `avatars.githubusercontent.com/u/…` et `files.mastodon.social/accounts/avatars/…` sont acceptées ; quota GitHub de 60 requêtes/heure partagé |
| `wayback_snapshots` | `domain`, `meta` (Nom de domaine, Site web, URL ; `meta` en ligne de commande seulement) | API de disponibilité et serveur CDX de la Wayback Machine (Internet Archive) | Instantané le plus proche, première et dernière capture (dates et liens), domaine, années d'activité | Oui (archive.org, web.archive.org) | Lent (CDX : 10 à 26 s par requête pour un grand site, ~4 requêtes) ; 0,25 requête/s (~15/min, comme demandé par l'Internet Archive) ; URL exacte seulement, jamais d'archivage déclenché |

Remarques :

- **Réseau « non »** : `disposable_email` et `phone_parse` ne font **aucune requête** (le
  domaine `github.com` de leur manifeste est un simple espace réservé imposé par le
  schéma, jamais contacté). Leur manifeste le déclare (`offline: true`) et le contrôle
  automatique refuse alors toute requête dans leur code. Ils ne déclenchent pas le rappel
  « adresse IP / VPN ». Comme toute recherche, ils restent refusés en mode « 100 % local ».
- **Noms des modules** : les menus, pastilles, messages et libellés de liens montrent le
  nom d'un module dans la langue de l'interface (français, anglais ou polonais), lue au
  moment du lancement. `phone_parse` s'affiche ainsi « Rapport sur un numéro de téléphone
  (hors ligne) » en français et « Phone number report (offline) » en anglais. Les noms
  cités dans ce guide sont les noms français ; la première colonne du tableau donne
  l'identifiant (*slug*). Un module personnel garde toujours son propre nom. Une ligne de
  synthèse déjà écrite sur un tableau est reconnue quelle que soit sa langue ou l'ancien
  nom du module : elle n'est jamais doublée, et une fiche de résultats n'est pas réécrite
  quand seule la langue change. Les neuf champs d'origine de `phone_parse` gardent leur
  nom ; les tableaux existants ne changent pas.
- **Données livrées sous une autre licence que le code** : la liste de sites de
  `username_sites` (CC BY-SA 4.0), le plan de numérotation de `phone_parse` (Licence
  Ouverte), la liste de `disposable_email` (CC0) et l'extrait de la Public Suffix List
  recopié dans `rdap_domain` (MPL 2.0). La fiche du module, dans le Market, affiche
  **Licence du code**, **Licence des données** et **Source des données**. Attribution :
  [`THIRD_PARTY.md`](../THIRD_PARTY.md).
- **Recherches de fuites** : `hibp_breach_catalog` ne dit **pas** si une adresse
  e-mail précise a fuité (l'API le réserve aux clés payantes). Il décrit les fuites
  connues d'une organisation.
- **Quota GitHub** : `github_profile`, `avatar_owner_lookup` et `email_footprint` partagent
  les 60 requêtes par heure et par IP de l'API anonyme. Un profil GitHub existant coûte
  deux requêtes (le profil, puis ses comptes liés) : environ 30 profils par heure au plus.
  Au-delà, le résultat est `degraded` jusqu'à la remise à zéro ; `email_footprint` ignore
  alors la source GitHub et le dit dans sa ligne de synthèse. Derrière un VPN partagé, ce
  quota est souvent déjà épuisé.
- **Comptes liés d'un profil GitHub** : depuis la 1.1.0, `github_profile` reprend l'ancien
  module du Market « GitHub, comptes sociaux liés ». Seuls les comptes que le titulaire a
  lui-même choisi d'afficher sur son profil sont lus ; leurs liens ne sont pas visités. Les
  comptes « Enterprise Managed Users » (nom avec `_`), que couvrait l'ancien module, ne le
  sont plus. Le compte X peut apparaître deux fois (compte X du profil, puis lien X des
  comptes liés). Les conditions d'utilisation de cet appel n'ont pas été relues : la notice
  du module le dit.
- **DNS avancé dans `dns_records`** : depuis la 1.1.0, le module reprend l'ancien module du
  Market « DNS avancé ». Sur un domaine, il lit d'office les enregistrements en plus et le
  nom inverse de 2 adresses au plus ; rien ne change pour un e-mail (3 requêtes) ni pour une
  adresse saisie dans une fiche domaine (6). Aucun module ne demande plus le nom inverse
  d'une adresse IP seule. Une erreur de la source sur une requête en plus donne « résultat
  partiel » ; un simple SERVFAIL sur une politique (MTA-STS, TLS-RPT, BIMI) ou sur un nom
  inverse est seulement journalisé, car il est courant. Jamais renvoyés : le contact du SOA,
  les CAA `iodef`, la partie locale des adresses de rapport TLS-RPT ; toute autre boîte aux
  lettres trouvée dans ces enregistrements est masquée. Le nom inverse d'une adresse peut
  exceptionnellement désigner un particulier (son accès Internet). Google voit chaque
  question ; les conditions de Google Public DNS n'ont pas été relues : la notice le dit.
- Chaque module a son `README.md` (français) et son `LEGAL.md` dans
  `cosint/modules/<slug>/`.
- **Treize modules de plus, facultatifs**, s'installent depuis le **Market** (adresse IP,
  entreprise, adresse postale, portefeuille Bitcoin, clé OpenPGP, npm, recherche par nom…).
  Ils sont livrés avec l'application mais ne sont chargés qu'après installation : voir la
  [section 11](#11-market--modules-facultatifs-et-import).

### Ce que les recherches « universelles » trouvent, et ne trouvent pas

Cinq recherches de la 2.0 partent d'une valeur seule (un pseudo, une adresse, un numéro, un
nom). Voici, en clair, ce qu'il faut en attendre.

**Pseudo — `username_sites` (livré).**

- *Ce qu'il fait* : il demande à **151 sites publics** si un compte portant ce pseudo existe.
  Au-delà de 6 comptes trouvés, les réponses positives sont rangées dans **une fiche de
  résultats** (site, lien, catégorie, état, aperçu du profil) ; jusqu'à 6, chaque compte
  devient une fiche de compte reliée au pseudo. La liste complète est dans
  `cosint/modules/username_sites/SITES.md`.
- *Un résultat est une piste, pas une preuve* : « quelqu'un utilise ce nom sur ce site ».
  Pas « c'est la même personne ». Un pseudo court ou courant donne des homonymes.
- *État : Confirmé ou À vérifier* (version 1.1.0) : chaque compte trouvé porte le résultat
  de la deuxième vérification, faite avec un pseudo inventé sur le même site. **Confirmé** :
  le site trouve le pseudo cherché et pas le pseudo inventé. **À vérifier** : la deuxième
  vérification n'a pas pu le confirmer (erreur, blocage, `robots.txt`, ou recherche déjà
  au-delà de 50 secondes) ; ouvrez le lien pour vérifier. Aucun pourcentage n'est affiché : le
  chiffre de confiance (0,35 à 0,70) reste dans les données et ne sert qu'au tri. Côté
  moteur, c'est le champ facultatif `verification` d'un résultat (`confirmed` ou
  `unchecked` ; absent pour les autres modules), décrit dans `cosint/MODULE_SDK.md` §2.3.
- *Aperçu du profil* (version 1.1.0) : quand la page vérifiée **est** la page de profil,
  le module y relève le **nom affiché**, la **présentation** et l'**adresse de la photo**
  (balises `og:title`, `og:description`, `og:image`, leurs équivalents `twitter:`,
  `<title>` et `description`), dans l'en-tête de la page qu'il a **déjà téléchargée** :
  128 Kio au plus, jusqu'au premier `</head>`. **Aucune requête de plus.** Le texte est
  nettoyé (balises, entités, caractères invisibles ou de contrôle retirés ; nom ≤ 80
  caractères, présentation ≤ 300, adresse ≤ 500, `https` ou `http` seulement). Il écarte :
  les valeurs que le site affiche aussi sur la page du pseudo inventé (texte générique,
  logo du site), une valeur qui n'est que le nom ou l'adresse du site, un nom égal au
  pseudo cherché ; « Alex Martin on Site » devient « Alex Martin ». Environ un site sur
  trois vérifie un compte par une adresse d'API et non par la page de profil : ces sites
  ne donnent jamais d'aperçu. Les trois valeurs arrivent comme des résultats
  `profile_display_name`, `profile_bio` et `profile_image_url`, avec le même site et la
  même adresse que le compte, **après** la ligne datée. Elles ont leur propre budget
  (3 par compte, 900 par recherche) : elles ne prennent jamais la place d'un compte dans
  la limite de 500 résultats. Elles ne créent aucune entité : elles remplissent la ligne ou
  la fiche du compte (voir §3). Une image générique de site (avatar par défaut, image
  « invité ») est écartée.
- *Photos de profil* : le module ne télécharge **aucune** photo. C'est l'application qui,
  après la recherche, télécharge les photos trouvées à l'adresse donnée par chaque page de
  profil (n'importe quel serveur, souvent hors du site et de la liste d'hôtes du module),
  depuis votre adresse IP, sauf en mode « 100 % local »
  ou si le réglage **Paramètres › Réseau › Télécharger les photos de profil trouvées** est
  décoché. Voir §3 « Photos de profil ».
- *Une absence ne prouve rien non plus* : un site qui refuse les robots, demande une
  connexion ou n'a pas répondu à temps est compté « sans réponse claire ». L'application
  ne dit pas lesquels : seul leur nombre figure dans la ligne datée.
- *Moins de sites que Sherlock ou Maigret, exprès* : COSINT s'annonce sous son vrai nom,
  respecte `robots.txt`, ne se déguise pas en navigateur, n'envoie ni formulaire ni cookie
  et ne suit pas les redirections. Sur 409 sites candidats testés un par un le 2026-11-22,
  158 ont répondu correctement dans ces conditions ; la relecture finale en a retiré 7, sans
  nouvelle requête, parce que leur adresse ne désigne pas un compte du site (recherche plein
  texte, collection d'une boutique, jeton, communauté, page de don d'un fonds), passe par un
  site tiers de suivi, ou porte un identifiant d'application. Il en reste **151**. Parmi ceux
  qui n'y sont **pas** : Instagram, Facebook, GitLab, YouTube, Snapchat, Pinterest, Reddit,
  Twitch, X. Les add-ons Sherlock et Maigret restent l'outil d'une recherche plus large.
- *Jamais interrogés* : les sites pour adultes, de rencontres, de santé et politiques, ni
  les formulaires d'inscription (« ce nom est-il libre ? »).
- *Vous le lancez vous-même* : il n'est jamais dans « Tous les modules compatibles ». Une
  recherche à la fois. Rien n'est mémorisé entre deux recherches : chacune réinterroge tous
  les sites.
- *Durée* : **environ 10 à 20 secondes**, mesurée deux fois le 2026-11-22 sur une même
  connexion (8 s et 18 s, sur la liste de 158 sites d'alors). Sur une connexion lente ce sera plus long :
  le module s'arrête de lui-même à 54 secondes et dit combien de sites il n'a pas atteints.
  Pendant ce temps vous voyez seulement la recherche « en cours » ; les résultats arrivent
  ensemble à la fin.
- *Ce que ces deux essais ont donné* : 0 résultat sur un nom inventé (aucun faux positif),
  8 comptes sur un mot court et courant. Deux essais ne font pas une statistique.
- *Un essai réel de la recherche de pseudo complète* (2026-12-10, depuis un VPN, sur un
  pseudo court) : 156 sites ou services contactés (les 151 sites de ce module et les cinq
  profils publics GitHub, Keybase, DEV, Bluesky et Mastodon), en 23 secondes environ. De
  140 à 141 des 151 sites ont répondu clairement selon le passage ; une dizaine sont restés
  « sans réponse claire », dont six derrière une protection anti-robot (Cloudflare,
  captcha) qui répond 403 à un client qui ne se déguise pas en navigateur. L'essai a
  trouvé 7 comptes et téléchargé 2 photos de profil.
- *Votre réseau le voit* : une recherche envoie plusieurs centaines de requêtes depuis
  votre adresse IP en moins d'une minute (316 et 324 lors des deux essais). Un employeur ou un fournisseur d'accès peut le remarquer,
  et un site peut bloquer l'adresse un moment.
- *Une ligne datée* résume chaque recherche (en tête de la fenêtre de résultats ; sur la
  fiche de départ, dans un seul champ « Synthèse — Recherche de pseudo multi-sites » mis à
  jour à chaque recherche, quand les comptes ne sont pas rangés dans une fiche de
  résultats), par exemple
  « 2026-11-22 14:02 UTC — 134 sites vérifiés sur 151 · 9 trouvés · 12 sans réponse claire ·
  5 interdits par robots.txt ». Neuf comptes trouvés sur 60 sites atteints ne valent pas neuf
  comptes trouvés sur 151.
- *La liste vieillira* : le projet WhatsMyName, d'où viennent les règles de détection, est
  archivé depuis novembre 2026. Les sites changent ; COSINT retire ceux qui ne répondent
  plus correctement et la liste raccourcira avec le temps.

**Adresse e-mail — `email_footprint` (livré).**

- *Ce qu'il trouve* : ce que le titulaire de l'adresse **a publié lui-même** — un avatar
  Libravatar, un compte GitHub qui affiche publiquement cette adresse — et le **type d'adresse**
  (webmail grand public, domaine d'entreprise ou personnel, service d'alias, adresse de
  fonction comme « contact » ou « support »).
- *Limite connue* : une adresse **saisie** avec ß, ς, ZWJ ou ZWNJ dans son domaine est
  cherchée, par toutes les sources, sous sa forme IDNA 2003 : la recherche peut porter
  sur un autre domaine que celui saisi.
- *Ce qu'il ne trouve pas* : sur quels sites un compte existe, si la boîte existe, si
  l'adresse figure dans une fuite. Pour la plupart des adresses de webmail privées, il
  répondra « rien de publié ».
- *Pourquoi* : la seule façon de demander à cent sites « avez-vous un compte pour cette
  adresse ? » est d'utiliser leurs formulaires d'inscription ou de mot de passe oublié.
  Cela peut alerter la personne. Cette technique reste dans l'add-on **Holehe**, signalé
  comme intrusif ; aucun module natif ne l'utilise.
- *Ce qui quitte votre poste* : l'empreinte SHA-256 de l'adresse vers Libravatar, l'adresse
  en clair vers GitHub, le nom de domaine seul vers
  Google Public DNS. Quatre requêtes au plus. Il fait partie de « Tous les modules
  compatibles ».
- *« Pseudo possible »* : une simple ligne de texte déduite de la partie avant l'arobase,
  jamais une fiche, et rien n'est cherché à partir d'elle.
- *Essais réels* : le 2026-11-22 (adresse synthétique) puis le 2026-12-10 (depuis un VPN,
  sur une adresse réelle), les services ont répondu normalement, sans blocage, et
  n'avaient rien de public pour l'adresse essayée : c'est un vrai résultat, pas un échec.
  Aucun essai n'a encore porté sur une adresse qui a un avatar Libravatar
  ou un profil GitHub affichant son adresse : la lecture d'une réponse positive n'est
  couverte que par des tests.

**Numéro de téléphone — `phone_parse` (livré, hors ligne).**

- *Ce qu'il trouve, sans rien envoyer* : pays, type de ligne, formats, fuseau horaire,
  l'opérateur auquel la tranche de numéros a été **attribuée à l'origine** et, pour la
  France, la catégorie que le régulateur (ARCEP) donne à la tranche — y compris « tranche
  réservée aux systèmes d'appels automatisés ».
- *Ce qu'il ne trouve pas* : à qui est le numéro, l'opérateur actuel après une portabilité,
  les comptes WhatsApp, Telegram ou Signal. Rien de légal et de gratuit ne donne cela.
- *Module facultatif du Market, `phone_complaints_us`* : pour un numéro écrit avec
  l'indicatif `+1`, combien de consommateurs américains ont signalé à la FCC des appels
  **affichant** ce numéro. Les numéros affichés sont souvent usurpés : c'est un indice, pas
  une accusation. Aucun résultat ne veut pas dire « numéro sain ».

**Nom d'une personne — `person_name_search` (Market, à installer).**

- *Ce qu'il trouve* : une liste de **candidats** tirée de huit sources publiques
  (dirigeants de sociétés françaises, auteurs, thèses, fichiers d'autorité de
  bibliothèques, profils Bluesky), rangée dans une **fiche de résultats à part**, dès le
  premier candidat.
- *Ce qu'il ne fait pas* : décider quel candidat est votre personne, écrire quoi que ce
  soit sur la fiche de la personne (la ligne de synthèse datée s'affiche en tête de la
  fenêtre de résultats ; elle n'est écrite sur la fiche que si aucun candidat n'est trouvé), ni renvoyer des
  adresses, dates de naissance, liens familiaux, données de justice ou de sanctions.
- *Un nom n'identifie personne* : chaque ligne est un homonyme tant que vous ne l'avez pas
  vérifiée par un autre élément. Une ligne dit seulement qu'une fiche à ce nom existe à
  la source, jamais que c'est elle. Sortir une ligne sur le tableau est **votre** décision.
- *Plusieurs personnes du même nom dans un même fichier* : chacune a sa ligne. Une ligne se
  termine par la source et le numéro de la fiche, par exemple « Martin, Jean · fichier
  d'autorité (IdRef 00000003X) » : c'est ce numéro, le même que dans le lien, qui distingue
  deux homonymes.
- *Noms courants* : quand une source compte plus de 25 personnes de ce nom, vous obtenez le
  nombre, pas une liste (« 8 830 dirigeants portent ce nom : trop d'homonymes »).
- *Comptes sociaux* : les comptes Bluesky qui affichent exactement ce nom sont listés
  comme candidats ; ceux qui ont demandé à ne pas être trouvés sont écartés. GitHub n'est
  pas interrogé (il ne permet pas de vérifier le nom), et Mastodon ne l'est plus :
  mastodon.social, source de la version 1.0.0, a été retiré en 1.1.0. Le module fait
  désormais 10 requêtes au plus (il en faisait 11).
- *État constaté le 2026-11-22* (deux recherches réelles, un seul essai, environ 11 secondes
  chacune) : huit sources sur les neuf d'alors ont répondu. **IdRef n'a répondu à aucune des
  deux** (« IdRef : erreur réseau » dans la ligne de synthèse) : le moteur reprenait une
  connexion que le serveur venait de fermer. Ce défaut est corrigé depuis dans le moteur,
  mais IdRef **n'a pas été réessayé** sur le réseau réel. **mastodon.social n'a donné aucun
  candidat** bien que le nom lui soit envoyé : c'est la raison de son retrait. Une copie
  1.0.0 déjà installée l'interroge encore jusqu'à sa mise à jour, proposée dans le Market.
  OpenAlex accorde sans clé environ 100 recherches par jour et par adresse IP : derrière un
  VPN partagé, ce quota est souvent épuisé et la source est ignorée.
- *Vous le lancez vous-même*, sur une fiche **Personne**, une recherche à la fois ; jamais
  dans « Tous les modules compatibles » ni dans « Lancer le groupe ». « Une à la fois » vaut pour toute l'application,
  recherche de pseudo multi-sites comprise : lancée dans une seconde fenêtre pendant qu'une
  autre tourne, la recherche attend son tour.
- *Limite connue* : à chaque recherche, theses.fr et IdRef reçoivent deux lectures de leur
  `robots.txt` coup sur coup (celle du moteur, puis celle du module), avant la recherche
  elle-même cinq secondes plus tard. Le délai qu'ils demandent entre deux requêtes n'est
  donc pas tenu entre ces deux lectures.

**Adresse IP, domaine, entreprise — trois modules du Market.** `ip_network_report` (quel
réseau annonce l'adresse, quel service d'hébergement, sortie Tor ou non),
`domain_footprint` (sous-domaines lus dans les certificats, locataire Microsoft 365,
copies archivées de `security.txt`) et `company_registries` (registres de Norvège,
Finlande, Tchéquie et Pologne) ne cherchent aucune donnée de personne. Ils ont été essayés
sur le réseau réel le 2026-12-10 et ont chacun donné un résultat, mais ils restent « À
cocher vous-même » : un pack ne les installe jamais d'office. Détail :
[MARKET.fr.md §6](MARKET.fr.md#6-les-13-modules-du-market).

### Votre adresse IP et votre anonymat

**Votre adresse IP et votre anonymat.** Toute recherche en ligne lancée depuis COSINT part de
votre propre connexion : chaque site ou service interrogé voit votre adresse IP et peut
l'enregistrer, avec la valeur recherchée. COSINT n'anonymise rien (ni proxy, ni Tor, ni VPN
intégré). Pour une enquête sensible ou à risque, activez un VPN ou passez par un autre réseau
**avant** de lancer la recherche ; un VPN masque votre adresse IP, pas la valeur recherchée.
Il faut un VPN qui couvre tout l'ordinateur : une extension de navigateur ne protège pas
COSINT. Avant une recherche en ligne, un rappel peut s'afficher (détail ci-dessous). Les
modules marqués « hors ligne » n'envoient rien. Le mode « 100 % local » bloque toutes les
recherches.

En pratique :

- **Une fenêtre de rappel** (« Avant de lancer : votre adresse IP est visible ») s'ouvre
  avant la première recherche qui quitte votre poste, module ou add-on. Le bouton par défaut
  est **Annuler** ; **Lancer la recherche** démarre. Une fois acceptée, elle ne revient pas
  pendant **12 heures**, quelle que soit la fenêtre de COSINT utilisée. L'add-on Holehe
  n'ouvre pas cette fenêtre : sa propre confirmation porte le rappel.
- **Ne plus afficher cet avertissement** la fait taire pour de bon. Pour la retrouver :
  **Paramètres › Réseau › Avertir avant une recherche en ligne (adresse IP, VPN)**.
- Elle ne s'ouvre **jamais** pour une recherche faite uniquement de modules hors ligne
  (`phone_parse`, `disposable_email`), ni en mode « 100 % local » (la recherche y est
  refusée comme avant).
- Un **module personnel** (créé ou importé) la déclenche toujours, quoi que dise son
  manifeste : COSINT n'a pas lu ce qu'il envoie.
- Refuser n'a aucune conséquence : rien n'est lancé, et le message « Recherche annulée :
  rien n'a été lancé. » le confirme.
- Dans le Market, la fiche des modules et des add-ons qui exposent le plus votre adresse
  porte en permanence la ligne « Part de votre adresse IP : chaque service interrogé peut
  l'enregistrer… », reprise dans l'infobulle du clic droit.
- **Photos de profil** : après une recherche de pseudo (`username_sites`, Maigret), COSINT
  télécharge les photos trouvées, elles aussi **depuis votre adresse IP**, sur les serveurs
  d'images des sites. Tant que le réglage **Paramètres › Réseau › Télécharger les photos de
  profil trouvées** est activé, la fenêtre de rappel le dit dans un paragraphe de plus.
  Décochez-le pour qu'aucune photo ne soit demandée.
- **Connexion directe, pas de proxy** : les recherches des modules et les photos partent
  directement de votre poste, sans passer par le proxy du système. Seul un VPN qui couvre
  tout l'ordinateur cache votre adresse IP ; une extension de navigateur ou un proxy
  système ne le fait pas. Les **add-ons** sont différents : ils héritent des variables
  `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` / `ALL_PROXY`, et un outil Python comme
  Sherlock peut lire le proxy système de Windows. Ne comptez donc pas sur un proxy pour
  cacher votre adresse : le conseil reste un VPN pour tout l'ordinateur.
- **Le nom de l'outil est visible** : les requêtes des modules et le téléchargement des
  photos portent la signature « cosint » (en-tête User-Agent, avec l'adresse du projet).
  Un VPN ne la cache pas. La fenêtre de rappel le dit.

## 2. Lancer une recherche (clic droit)

**Clic droit sur une entité** : la section **Modules ▸** est déjà dépliée. Elle compte au
plus **6 entrées au premier niveau**, quel que soit le nombre de modules installés, dans
cet ordre :

1. **Recherche de pseudo complète**, sur un pseudo ou un alias seulement : un seul
   lancement pour la recherche multi-sites et les profils GitHub, Keybase, DEV, Bluesky et
   Mastodon, 110 s au plus. Le menu annonce le nombre de sites ou services contactés,
   calculé d'après les modules (156 aujourd'hui : les 151 sites et un service par profil
   public) ;
2. **Tous les modules compatibles** ;
3. un sous-menu par **pack** (par exemple *Pseudos et comptes ▸*), avec **Lancer le groupe**
   puis les modules du pack un par un. **Lancer le groupe** ne lance jamais un outil
   externe ni un module qui ne part que sur demande explicite (recherche multi-sites,
   recherche par nom). Un pack qui n'offre qu'un module pour cette entité n'a pas de
   sous-menu : son module est directement au premier niveau ;
4. **Autres modules ▸** : vos modules personnels ;
5. **Outils externes ▸**, en dernier : les add-ons (voir plus bas).

Choisissez un module, un groupe, ou **Tous les modules compatibles**. Les modules portent
le nom de la langue de l'interface. Au clavier, Flèche droite ou Entrée ouvre un sous-menu ;
les flèches, Début et Fin naviguent ; Échap ou Flèche gauche remonte d'un niveau (groupe
ouvert, puis section **Modules ▸**) ; sur **Modules ▸** refermé, Échap ferme le menu.

La valeur recherchée est le **titre** de l'entité. Pour pivoter sur un résultat, une URL de
profil est ramenée à l'identifiant (`https://mastodon.social/@Gargron` →
`Gargron@mastodon.social`) et une URL de site à son domaine. Avec plusieurs entités
sélectionnées, **Lancer les modules sur la sélection** lance les modules compatibles sur
chacune.

**Deux modules ne partent que si vous les choisissez par leur nom** : `username_sites`
(« Recherche de pseudo multi-sites ») et, une fois installé, `person_name_search`
(« Recherche par nom (candidats) »). Ils ne sont **jamais** dans « Tous les modules
compatibles », dans « Lancer le groupe » ni dans le lancement sur une sélection sans choix
de module. Dans le menu, leur ligne indique entre parenthèses le nombre de sites ou de
services contactés et la durée maximale. Une seule de ces recherches tourne à la fois par
tableau : les suivantes attendent leur tour. Lancé sur **plus de 5 fiches** à la fois, un
tel module, ou la recherche de pseudo complète, demande une confirmation qui rappelle le
nombre de sites ou de services contactés pour chaque fiche.

**Ordre des confirmations.** D'abord, s'il y a lieu, celle des « plus de 5 fiches » ; puis
le rappel « adresse IP / VPN » ([section 1](#votre-adresse-ip-et-votre-anonymat)), au plus
une fois toutes les 12 heures. Refuser l'une ou l'autre ne lance rien (« Recherche
annulée : rien n'a été lancé. »).

Le clic droit est la **seule** façon de lancer une recherche : il n'y a pas de formulaire
pour une valeur saisie à la main. Pour chercher une valeur qui n'est pas encore sur le
tableau, créez d'abord l'entité (son titre est la valeur), puis faites un clic droit dessus.

Lancer une recherche demande le droit d'éditer le tableau : en lecture seule, les modules
ne sont pas proposés.

Seuls les modules qui acceptent le type de l'entité sont proposés :

| Type d'entité sur le tableau | Type de cible du module |
| --- | --- |
| Nom d'utilisateur, Alias / pseudo, ID utilisateur | `username` |
| Adresse email | `email` |
| Nom de domaine, Site web, URL | `domain` |
| Numéro de téléphone | `phone` |
| Compte / profil | `social` |
| Image | `image` |
| Événement (titre = nom d'une fuite, ex. `Adobe`) | `breach` |

Le type de cible `meta` n'a pas d'entité correspondante sur le tableau :
`wayback_snapshots` est proposé sur les entités de domaine, de site web et d'URL, et
`--kind meta` reste disponible en ligne de commande. Une fuite créée par
`hibp_breach_catalog` arrive en entité *Événement* : un clic droit dessus relance le module
sur ce nom de fuite.

Les types personnalisés (`custom:…`) et les autres types n'ont pas de module associé.

**Modules du Market.** Certains modules installés depuis le [Market](MARKET.fr.md)
déclarent eux-mêmes les types d'entité qu'ils servent, et ne sont alors proposés **que**
sur ceux-là. C'est ce qui ouvre le clic droit à des entités absentes du tableau
ci-dessus :

| Type d'entité sur le tableau | Type de cible utilisé | Modules du Market concernés |
| --- | --- | --- |
| IP | `domain` | `rdap_ip`, `ipwhois_geo`, `ip_network_report` (aussi sur *Nom de domaine*) |
| Entreprise, Institution, Identifiant unique | `meta` | `fr_company_registry`, `gleif_lei`, `company_registries` |
| Personne | `meta` | `person_name_search` (seul module proposé sur une fiche Personne) |
| Adresse, Ville | `meta` | `fr_address_geocode` |
| Portefeuille | `meta` | `btc_address` |

Les modules livrés ne sont pas proposés sur ces types : `wayback_snapshots`, par
exemple, n'apparaît pas sur une entité *Entreprise*. Un module personnel (créé ou
importé) suit toujours le premier tableau.

Le sous-menu **Outils externes ▸**, en dernier, liste les outils externes (Sherlock,
Maigret, Holehe…) compatibles avec l'entité. Ils se lancent **un par un, d'un clic
explicite** : « Tous les modules compatibles », « Lancer le groupe », « Recherche de pseudo
complète » et « Lancer les modules sur la sélection » ne les incluent **jamais**. Voir la
[section 10](#10-add-ons--outils-osint-externes).

Une pastille indique chaque recherche en cours (cible et modules) ; elle est annulable. Chaque module a
son propre délai maximal (fixé par son manifeste : 15 s par défaut, 60 s au plus), et une recherche
entière s'arrête au bout de 2 minutes.

**Exemple** : créez une entité *Nom d'utilisateur* intitulée `gargron`, puis clic droit →
**Modules ▸ Pseudos et comptes ▸ Mastodon — profil public (mastodon.social)**. Au bout de
quelques secondes, le profil,
l'identifiant et le nom affiché apparaissent, reliés à l'entité. La vue se recadre sur eux
si vous n'avez pas changé de sélection entre-temps ; sinon (par exemple pendant un
lancement sur une sélection de plusieurs entités) un message résume ce qui a été ajouté,
sans déplacer la vue.

## 3. Ce que deviennent les résultats

Chaque résultat (« finding ») a un **champ** (`field`). Le tableau ci-dessous donne le type
d'entité créé pour chaque champ. Il reprend `FINDING_FIELD_TO_ENTITY_TYPE` dans
`src/shared/cosintModules.ts`, qui fait foi.

| Champ du résultat (`field`) | Entité créée |
| --- | --- |
| `handle`, `username` | Nom d'utilisateur (`username`) |
| `profile`, `profile_url` | Compte / profil (`account_profile`) |
| `display_name`, `name`, `full_name` | Personne (`person`) |
| `email` | Adresse email (`email_address`) |
| `phone` | Numéro de téléphone (`phone_number`) |
| `domain` | Nom de domaine (`domain_name`) |
| `url` | URL (`url`) |
| `website` | Site web (`website`) |
| `avatar_url` | **URL** (`url`) : voir plus bas, aucune image n'est chargée |
| `ip_address` | IP (`ip`) |
| `mx_host`, `nameserver` | Nom de domaine (`domain_name`) |
| `mail_provider`, `company` | Entreprise (`company`) |
| `dns_record` | DNS (`dns`) |
| `registrar` | Registrar (`registrar`) |
| `country` | Pays (`country`) |
| `location` | Lieu (`location`) |
| `carrier` | Télécom (`telecom`) |
| `did` | Identifiant unique (`unique_identifier`) |
| `breach_name` | Événement (`event`) |
| `person_candidate` | Registre public (`public_record`) — **toujours** dans une fiche de résultats, voir plus bas |

- **Liens** : de l'entité cliquée vers le profil, puis du profil vers les détails qui
  portent la même adresse.
- **Champs « détail »** : un champ absent du tableau (ex. `followers_count`) ne crée pas
  d'entité. Il devient un champ du profil créé pour la même adresse, avec un libellé tiré
  du nom du champ. C'est le cas, pour `dns_records`, du numéro de série du SOA, de l'état
  DNSSEC et des enregistrements HTTPS, MTA-STS, TLS-RPT et BIMI.
- **Ligne de synthèse** : `username_sites`, `email_footprint`, `person_name_search` et les
  trois modules réseau du Market terminent par un champ `lookup_summary` daté : combien de
  sites ou de sources ont répondu, combien ont été ignorés et pourquoi. Quand les résultats
  du module sont rangés dans une fiche de résultats, elle vit dans la liste et s'affiche en
  tête de la fenêtre de résultats. Sinon, elle est écrite sur la fiche de départ dans **un
  seul** champ par module, « Synthèse — {module} » (libellé traduit), dont la valeur est
  remplacée à chaque recherche. Elle manque si la recherche a été coupée avant la fin
  (l'état « timeout » l'explique alors).
- **Candidats d'une recherche par nom** : un résultat `person_candidate` n'est **jamais**
  posé comme fiche ordinaire ni écrit sur la fiche de la personne. Dès le premier, il va
  dans une fiche de résultats « Recherche par nom (candidats) — N … ». Sortir une ligne sur
  le tableau crée une fiche *Registre public* reliée à la personne par un lien libellé du
  nom du module, qui contient le mot « candidats » : c'est le seul rappel, une fois la
  ligne sortie, qu'il s'agit d'un homonyme possible.
- **Champs ajoutés** à chaque entité créée : *Source* (l'adresse, si elle est en http(s))
  et, quand l'outil a contre-vérifié le résultat, *État* (**Confirmé** ou **À vérifier**),
  plus le tag `module:<slug>`. Aucun champ *Confiance* ni pourcentage n'est affiché : le
  chiffre reste dans les données et ne sert qu'au tri.
- **Fiche de compte** (`account_profile`, recherche directe ou ligne sortie d'une liste,
  même construction) : titre = le **nom affiché** du profil, sinon « Site — @pseudo » ;
  champs, dans cet ordre et seulement s'ils ont une valeur : *Plateforme*, *Pseudo* (sans
  @), *Lien* (l'adresse du profil), *Bio*, *État*. Ni *Source* ni *Confiance*. La fiche
  est reconnue à la relance par son *Lien*, même renommée. Sur le tableau : « @pseudo » sous le titre (sauf s'il y figure déjà), la
  présentation en paragraphe de trois lignes au plus, le lien raccourci, l'état en
  pastille ; sans aperçu (« Reddit — @god »), seuls *Lien* et *État* restent dans la
  grille. Un nom affiché égal au pseudo est écarté.
- **Photos de profil** : après une recherche qui en a trouvé (`username_sites`, Maigret),
  COSINT télécharge les photos depuis votre adresse IP, à l'adresse donnée par chaque page
  de profil, et les range dans le tableau. Une photo carrée devient la **photo de profil**
  de la fiche (128 px), une photo large (rapport supérieur à 1,6) sa **bannière**
  (600 × 200 au plus) ; dans une liste, elles habillent les lignes. Une photo qui échoue
  n'est pas retentée (la fiche garde ses initiales), et une fiche qui existait avant la
  recherche n'en reçoit pas. Ni en mode « 100 % local », ni pour un visiteur, ni avec le
  réglage **Paramètres › Réseau › Télécharger les photos de profil trouvées** décoché. Les
  photos forment leur propre étape d'annulation (Ctrl+Z les retire avant la recherche).
  Garde-fous du téléchargement : [`SECURITY.md`](../SECURITY.md).
- **Formats d'image** : clic droit sur une image d'une fiche › **Afficher comme** *Photo de
  profil*, *Bannière* ou *Image dans la fiche* (une photo de profil et une bannière au plus
  par fiche). Voir le guide, « Trois formats d'image ».
- **Pas de doublon** : si une entité de même type et de même titre existe déjà sur le
  tableau, elle est **reliée**, jamais réécrite. Un résultat identique à l'entité cliquée
  est ignoré. La comparaison tient compte du type : `@` initial ignoré pour un pseudo,
  domaine internationalisé comparé sous sa forme IDNA (`bücher.de` = `xn--bcher-kva.de`),
  numéro comparé chiffre à chiffre. Un numéro saisi au format national
  (`06 12 34 56 78`) est reconnu dans sa forme E.164 (`+33612345678`) renvoyée par
  `phone_parse` : aucune seconde entité, la forme E.164 devient un champ de l'entité
  cliquée.
- **Champs d'un tiers** : pour `rdap_domain`, le site et l'e-mail d'abus du bureau
  d'enregistrement, et pour `dns_records`, les adresses de rapport DMARC (`rua`/`ruf`,
  souvent un prestataire), ne créent **pas** d'entité reliée à la cible : ils deviennent
  des champs « détail » de l'entité cliquée (`MODULE_FIELD_DETAIL_OVERRIDES` dans
  `src/shared/cosintModules.ts`).
- **Placement** : les nouvelles entités sont posées à droite de l'entité cliquée, en grille,
  sans recouvrir le reste. Au plus 60 nouvelles entités par recherche.
- **Synchronisé et annulable** : tout arrive en une seule modification, envoyée aux pairs
  comme n'importe quelle édition. **Un Ctrl+Z** retire l'ensemble. Le **journal des
  recherches** du tableau, réservé aux éditeurs et à l'administrateur, inscrit chaque
  recherche partie de votre poste : Ctrl+Z ne l'efface jamais (voir
  [GUIDE.fr.md](../GUIDE.fr.md)).
- **Résultats regroupés** : quand **une** recherche d'un module ou d'un add-on créerait
  **plus de 6 fiches du même type** (Sherlock : 40 comptes), ces résultats ne sont pas posés
  un par un. Une seule **fiche de résultats**, reliée à l'entité cliquée, en porte la liste :
  « god — 42 comptes » (la valeur cherchée, puis le nombre). La fiche montre jusqu'à
  7 photos de profil trouvées, le nombre de comptes **confirmés** et **à vérifier**, combien
  sont déjà sur le tableau et les 5 catégories de sites les plus fréquentes.
  **Ouvrir les résultats** (bouton de la fiche, double-clic sur son corps, ou panneau
  Détails) affiche la liste dans une **grande fenêtre** :
  - en haut, l'outil, « god — 42 profils trouvés » et la ligne datée de la dernière
    recherche ; une bande **Synthèse** réunit les photos de profil trouvées et les noms
    affichés (un clic sur un nom le met dans la recherche) ;
  - une **recherche** (site, nom, pseudo, présentation), un filtre **État** (Tous /
    Confirmés / À vérifier, proposé quand la liste porte des verdicts), les **catégories**
    de sites (Réseaux sociaux, Programmation, Jeux…), « Masquer les lignes déjà sur le
    tableau », **Trier par** Catégorie, Site ou État, et deux formats au choix, **Cartes**
    ou **Liste** (tableau), mémorisés sur le poste ;
  - chaque carte montre le site, sa catégorie, l'état, la photo (ou des initiales), le nom
    affiché, le @pseudo, la présentation et le lien, avec **Ouvrir le profil** et
    **Copier le lien**. Aucun pourcentage de confiance n'est affiché ;
  - cochez **Sur le tableau** sur une ou plusieurs cartes (**Tout sélectionner** ne coche
    que ce qui est affiché), puis **Sortir la sélection sur le tableau** : chaque ligne
    devient la fiche que la recherche aurait créée (voir « Fiche de compte » plus bas),
    reliée à l'entité de départ par un lien libellé du nom de l'outil. La ligne passe alors
    à **Déjà sur le tableau**, avec un bouton pour retrouver la fiche, et ne peut pas être
    sortie deux fois. Une sélection masquée par un filtre est annoncée avant la sortie.
    Dans la recherche, **Échap** efface d'abord le texte saisi ; un second Échap ferme la
    fenêtre. Au plus 60 fiches par action : la sélection sort **dans l'ordre affiché** et
    les lignes non sorties **restent sélectionnées** — un second clic sort la suite. Une
    ligne sort toujours **en entier** (la fiche et ses détails) : si elle ne tient plus
    dans la limite, elle reste entière dans la liste.
  - Un même profil trouvé par deux outils : sorti d'une liste, il apparaît **Déjà sur le
    tableau** dans l'autre, et aucun second lien identique n'est créé.
  - **Relancer** le même outil sur la même entité **met à jour** cette fiche (lignes nouvelles
    ajoutées, aucune ligne retirée, lignes déjà sorties toujours marquées) ; ensuite tout
    nouveau résultat de ce type y va, même en petit nombre.
  - Peu de résultats, ou un résultat sûr isolé (`github_profile` : profil, nom, avatar,
    site), restent des fiches ordinaires. La décision se prend **par module** et par type
    de fiche créée. Pour `dns_records`, les serveurs de messagerie (MX), les serveurs de
    noms (NS), le serveur maître du SOA et les noms inverses (PTR) sont tous des fiches
    *Nom de domaine* : ils comptent ensemble. Les fiches *DNS* sont plafonnées à 4 par
    module : au-delà, la ligne des autorités de certification (CAA) rejoint le champ texte
    qui regroupe le reste. Pour `github_profile`, le profil lui-même est une fiche
    *Compte / profil* : dès 6 comptes liés, les comptes vont dans une fiche de résultats.
  - La liste est limitée à **500 lignes** ; ce qui manque (limite de la liste, résultats non
    transmis par l'outil, recherche interrompue) est écrit en bas de la liste et signalé sur
    la fiche. Les résultats non transmis sont comptés par module : deux listes d'un même
    module montrent le même nombre. Le plafond de 60 entités par recherche ne concerne que
    les fiches ordinaires.
  - Synchronisée, annulable (**un Ctrl+Z** par recherche et par sortie), conservée dans les
    exports `.trace`. Un **visiteur** consulte la liste et ouvre les liens, sans rien sortir.
  - Limites : les lignes **non sorties** n'apparaissent ni dans l'export CSV, ni dans la
    Chronologie (une fuite listée n'y figure qu'une fois sortie), ni dans les filtres par
    type. La fiche est une entité de type *Autre* : un filtre sur un autre type la masque,
    même si sa liste contient ce type. Un pair resté en **v1.9.x** voit cette fiche sans sa
    liste ; il peut la déplacer ou la renommer sans rien perdre, mais s'il la duplique ou
    exporte le tableau, sa copie n'a pas la liste.
  - En collaboration : si deux personnes sortent **la même ligne** alors que l'une d'elles
    est hors ligne (ou pas encore synchronisée), une seule fiche est gardée à la reconnexion,
    et ce peut être la plus récente : ce qui avait été ajouté entre-temps sur l'autre (titre,
    champs, images) est alors perdu. Connectés, le cas ne se présente pas : la ligne passe
    à **Déjà sur le tableau** chez tout le monde dès qu'elle est sortie.
- **Aucune image distante sur le tableau** : un avatar renvoyé par un module devient une
  entité URL dont le titre est l'adresse. L'afficher contacterait le site depuis le poste
  de chaque pair. Seules les adresses `http://` et `https://` sont conservées. Les photos
  de profil (ci-dessus) sont l'exception annoncée : elles sont téléchargées une fois, par
  le poste qui a lancé la recherche, puis partagées comme fichiers du tableau.

## 4. Les modules dans le Market

Tout ce qui concerne les modules se gère dans le **[Market](MARKET.fr.md)** : bouton
**Market** de la barre d'outils, menu **Outils › Market…**, ou bouton **Market** de
l'écran d'accueil (sans ouvrir de tableau). La fenêtre a trois onglets :

- **Catalogue** : la liste des modules et des add-ons (outils externes, voir la
  [section 10](#10-add-ons--outils-osint-externes)), rangés par pack (Pseudos et comptes,
  Adresses e-mail, Numéros de téléphone…), avec une recherche, des filtres et le bouton
  **Par pack…**, qui ouvre l'assistant « Choisir mes outils de recherche » ;
- **Créer un module** : voir la [section 5](#5-créer-un-module-depuis-lapplication) ;
- **Environnement** : Python, environnement COSINT, moteur, dossier des modules personnels.

Le Catalogue montre les modules trouvés dans deux dossiers :

- **les modules intégrés**, livrés avec l'application (lecture seule), à l'état **Inclus** ;
- **vos modules personnels**, dans le dossier de données de COSINT : `cosint-modules/`, sous
  `%APPDATA%/COSINT` (Windows) ou `~/.config/COSINT` (Linux). Les modules installés depuis
  le Market sont copiés dans ce même dossier. **Ouvrir le dossier des modules**, dans la
  barre du Catalogue, y mène.

C'est aussi dans le Catalogue que l'on installe les modules facultatifs, que l'on importe
un dossier de module et que l'on supprime un module personnel.

Cliquez sur un module pour ouvrir sa fiche : nom, version, types de cible, **domaines
contactés**, palier de confiance et interrupteur **Activé** (un module désactivé n'est plus
proposé au clic droit). Quand un module contacte plus d'hôtes que la fiche n'en liste
(`username_sites` : 50 affichés sur 151), une dernière ligne « + N autres — liste complète
dans le dossier du module (SITES.md ou manifest.yaml) » le dit. Les modules et add-ons qui
exposent le plus votre adresse IP portent en permanence la ligne « Part de votre adresse
IP… » (au-dessus de la notice quand la fiche en affiche une, ce qui est le cas des modules
livrés). Pour un module personnel, la fiche propose aussi **Vérifier**, qui
relance le contrôle automatique, et **Ouvrir le dossier**, qui ouvre le dossier du module.
Un module **refusé** porte le badge *Refusé* : **Vérifier** affiche la liste des problèmes
(code, fichier, ligne). Deux dossiers qui déclarent le même identifiant sont signalés par
le badge *Identifiant en double*. **Actualiser**, dans la barre du Catalogue, relit la liste.

Paliers de confiance :

- `bundled` (*Officiel*) : livré avec COSINT. Ce palier n'est accordé **que** par
  l'emplacement : un module du dossier intégré qui le déclare. Le manifeste seul ne suffit
  pas, et un lien symbolique ou une jonction vers ce dossier ne compte pas.
- `local` (*Local*) : vos modules. Un module utilisateur qui se déclare `bundled` ou `community` est
  ramené à `local`.

Il n'existe pas de palier « offensive » : un manifeste qui le déclare (ou qui porte
`offensive_profile`) est refusé au contrôle (code **L003**).

## 5. Créer un module depuis l'application

**Market** › onglet **Créer un module**, puis renseignez :

| Champ | Exemple | Règle |
| --- | --- | --- |
| Identifiant (slug) | `exemple_site` | minuscules, chiffres, `_` ; commence par une lettre ; 2 à 64 caractères ; `all` interdit |
| Nom | `Exemple — profil public` | 120 caractères max |
| Catégorie | `username` | un type de cible |
| Types de cible acceptés | `username` | au moins un |
| URL modèle | `https://exemple.org/@{target}` | voir ci-dessous |
| Auteur, contact | `Moi`, `https://exemple.org` ou un e-mail | 120 / 200 caractères max |

L'**aperçu** montre l'adresse obtenue avec une valeur d'exemple. Règles de l'**URL modèle** :

- il commence par `https://` et contient `{target}` ;
- `{target}` ne peut **pas** être dans le nom d'hôte : le site contacté est fixé par vous,
  jamais par la valeur recherchée ;
- pas d'identifiants (`user:motdepasse@`), pas d'adresse IP, pas de `localhost`, pas de port.

COSINT génère le module dans un dossier temporaire et le contrôle (lint), puis le met en
place dans `cosint-modules/<slug>/`. La création est refusée si le dossier existe déjà.

Le module généré fait une **vérification d'existence** :

1. Il appelle l'URL modèle (cible encodée).
2. Une réponse **200** sur la même page donne un résultat `profile_url` (confiance 0,7).
3. Une réponse **404** ou **410** ne donne aucun résultat.
4. Une page de protection anti-robot (Cloudflare, captcha) donne l'état `blocked`.
5. Une réponse **429** (trop de requêtes) donne l'état `degraded`.

C'est souvent suffisant pour savoir si un pseudonyme existe sur un site. La création
demande un environnement Python prêt. Le formulaire en cours de saisie est conservé si
vous changez d'onglet ou fermez le Market.

## 6. Modifier le module généré

Le dossier `cosint-modules/<slug>/` contient :

```
<slug>/
├── manifest.yaml          # identité, cibles, domaines autorisés, champs émis
├── module.py              # le code
├── README.md, LEGAL.md
├── fixtures/              # pages d'exemple pour les tests hors ligne
│   ├── hit.html  miss.html  cf_challenge.html
└── tests/test_<slug>.py
```

**Ouvrir le dossier** (sur la fiche du module dans le Market, ou juste après la création)
y mène directement. Après une modification, cliquez sur **Actualiser** dans le Catalogue.

### `module.py`

La classe `Module(BaseModule)` expose une méthode `run(target, ctx)`. C'est un
**générateur** : elle produit (`yield`) des objets `Finding`. Pour extraire davantage
qu'un simple « le profil existe », lisez la page et produisez d'autres champs :

```python
from bs4 import BeautifulSoup   # disponible dans l'environnement géré

# … dans run(), après la vérification du statut 200 :
soup = BeautifulSoup(resp.text, "html.parser")
title = soup.find("h1")
if title and title.get_text(strip=True):
    yield Finding(
        site=SITE, url=url, field="display_name",
        value=title.get_text(strip=True)[:200],
        confidence=0.6, source="", fetched_at=ctx.now(),
        raw_evidence=Finding.evidence_hash(resp.content),
        confidence_breakdown={"h1": 0.6},
        rgpd_basis="donnee publique volontairement publiee",
    )
```

Choisissez le `field` dans le tableau de la [section 3](#3-ce-que-deviennent-les-résultats)
pour obtenir une entité. Tout autre nom devient un champ « détail » du profil.

**Important : déclarez chaque champ émis dans `manifest.yaml`**, sous `pii_classes`. Un
résultat dont le champ n'y figure pas est **écarté** par le moteur. L'application ne le
signale pas ; la ligne de commande compte ces résultats (`pii_dropped`) et le signale sur
la sortie d'erreur.

```yaml
pii_classes:
  - "profile_url"
  - "display_name"
```

### Règles imposées par le contrôle automatique

- Réseau **uniquement** via `ctx.http_session` : pas d'import de `requests`, `httpx`,
  `socket`, `urllib.request`, `http.client`, `socketserver`… sous aucune forme
  (`import urllib.request`, `from urllib import request`, `import urllib` puis
  `urllib.request.…`).
- La liste blanche `scope.domains` s'applique aux requêtes faites par `ctx.http_session` :
  les redirections hors de ce périmètre et les adresses privées ou locales y sont
  refusées. Le contrôle du code est une **analyse statique au mieux**, pas un bac à
  sable : il refuse les contournements connus, il ne prouve pas qu'un module ne peut rien
  faire d'autre (voir la section 8).
- Une réponse HTTP est lue jusqu'à **5 Mio** (taille décompressée) ; au-delà le module
  répond `degraded`. `robots.txt` est lu jusqu'à 512 Kio.
- `rate.per_target_timeout_s` du manifeste est **appliqué** : passé ce budget, le module
  est arrêté en `error` (« timeout (budget du module: N s) »), ses résultats déjà produits
  sont gardés et les autres modules continuent.
- Au plus **1000 résultats par module** sont conservés ; le reste est compté (`truncated`
  dans le rapport) et annoncé dans l'application.
- Pas de nouvelle tentative en boucle, pas de `sleep`, pas de `User-Agent` ni d'en-tête
  d'authentification personnalisés.
- Pas de sous-processus ni d'écriture de fichier hors du dossier de travail temporaire
  (`ctx.workdir`). Des fils d'exécution sont admis par un `ThreadPoolExecutor`, fermé avant
  la fin de `run()` (voir `MODULE_SDK.md` §2.6) ; `multiprocessing` et
  `ProcessPoolExecutor` sont refusés.
- `scope.domains` ne contient que des **noms d'hôte nus en minuscules** : ni joker, ni
  gabarit, ni port, ni chemin, ni adresse IP.
- À partir de **10 hôtes**, le manifeste doit déclarer `opsec_notice: true` et sa notice
  légale doit contenir le mot « VPN » dans chaque langue. Un module qui n'envoie rien peut
  déclarer `offline: true` : toute référence à `ctx.http_session` y est alors refusée.
- `ctx.http_session.get(url, follow_redirects=False)` rend une redirection telle quelle
  sans la suivre ; `max_bytes=N` coupe la lecture du corps à N octets.
- `manifest.yaml` et les fichiers du dossier `data/` font partie de l'empreinte du module,
  au même titre que le code : un fichier de données décide de ce qui est demandé, il est
  contrôlé comme lui.
- Pas d'arrêt du processus (`os._exit`, `os.abort`, `sys.exit`), pas de `getattr` /
  `setattr` / `delattr` avec un nom d'attribut calculé (`hasattr` reste admis), pas
  d'alias d'un module sensible par affectation (`o = os`, `r = urllib.request`).
- Les imports sont résolus **pour tout le fichier**, quelle que soit leur position : une
  fonction placée au-dessus de son `import` est analysée comme les autres.
- Aucun module importé, sensible ou non, ne peut être **pris comme valeur** (liste,
  boucle, argument, corps de classe…), même atteint à travers un autre module
  (`logging.time`) : écrire `module.nom`. Le repli `try: import ujson as json` /
  `except ImportError: import json` reste permis. Cette règle ne s'applique pas aux
  fichiers de `tests/`.
- Un **slug de module livré est réservé** : un module de votre dossier qui reprend le
  slug d'un module embarqué est refusé (code **R002**), quelle que soit sa version ; la
  fiche du module embarqué le signale. Renommez le dossier et le champ `slug`.
- Facultatif : `accepts_target(target) -> bool` dans la classe du module. Si la méthode
  renvoie `False`, le module répond `empty` **sans aucune requête** (cible qui n'est
  manifestement pas de son ressort).
- Une boucle qui fait des requêtes appelle `ctx.check_cancel()`.
- Pas de binaire (`.pyd`, `.so`, `.dll`) ni de bytecode hors de `__pycache__` ; le
  bytecode de `__pycache__` est toléré mais jamais exécuté.
- Une valeur liste ou dictionnaire d'un résultat est écrite en texte JSON ;
  `target.hints` est un dictionnaire neuf pour chaque module ; les réponses HTTP
  (`ScopedResponse`) sont en lecture seule.

Un module qui embarque des **données tierces** déclare leur licence dans `data_license`
(une ligne, 64 caractères au plus ; `license` reste celle du code) et, si elles demandent
une attribution, `data_attribution` (`fr` et `en` obligatoires, 500 caractères au plus par
langue, refusée sans `data_license`). La fiche Market d'un module livré les affiche
(**Licence des données**, **Source des données**) ; celle d'un module personnel ne les
affiche pas. Détail : [`MODULE_SDK.md`](../cosint/MODULE_SDK.md).

Autres refus fréquents (détail : [`MODULE_SDK.md`](../cosint/MODULE_SDK.md) §2.6 bis et
§5.2) :

- le moteur s'importe seulement par `from core.sdk import …` (A014) ;
- entre vos fichiers, des imports relatifs simples : pas de `.pyw`, de `x.py` à côté d'un
  dossier `x/`, de dossier sans `__init__.py` importé comme paquet, ni d'import de
  `tests/`, `fixtures/` ou `cassettes/` (A013) ;
- ne pas réaffecter `__name__` ou `__package__`, ni sortir du dossier par un import
  relatif (A023) ;
- pas d'attribut privé d'un autre objet ; le préfixe `_cosint_` est réservé ; le motif
  `case K(a, b)` est limité (A024) ;
- ne pas modifier `ctx`, un objet ou un module importé, ni `os.environ` (A025) ;
- pas de paquet qui ouvre ses propres connexions, ni `pip`, `inspect`, `gc` ou
  `rlcompleter` (A010) ;
- pas de `.py` dans `__pycache__` (A092), ni d'encodage autre qu'UTF-8 (A093) ;
- pas de chaîne qui ressemble à une donnée personnelle (P001).

Après une modification, cliquez sur **Actualiser** puis **Vérifier** dans la liste : le
contrôle (*lint*) est relancé. En ligne de commande, depuis le dossier `cosint/` du code
source :

```bash
python -m cli.cosint module lint  <dossier-du-module> --format json
python -m cli.cosint module probe <dossier-du-module>        # rejoue les fixtures, hors ligne (module `offline: true` : `miss` seulement)
python -m pytest <dossier-du-module>/tests
```

La référence complète du contrat (exceptions, statuts, manifeste, paliers, linter) se
trouve dans **[`cosint/MODULE_SDK.md`](../cosint/MODULE_SDK.md)**. Le module
`cosint/modules/mastodon_profile/` est un exemple complet qui lit une API JSON.

## 7. Ranger

Bouton **Ranger ▾** de la barre d'outils ou **Ctrl+Maj+L**. Utile juste après une
recherche qui a ajouté beaucoup d'entités.

- **Un clic range toujours en mode « Intelligent »** : chaque groupe d'éléments reliés
  devient un **arbre compact** (l'élément le plus central en haut, ses attributs en
  rangées dessous ou en colonnes de chaque côté ; une **rosace** quand un élément en porte de 20 à
  48 reliés à lui seul et qu'elle tient ; une simple **chaîne** est posée en serpentin).
  Un groupe d'au moins 8 fiches reliées, comme une recherche de pseudo, se dispose **autour
  de sa fiche centrale** quand cette forme lui convient. Les éléments **sans lien** (fichiers, notes, images…) sont
  rangés à côté : un bloc par groupe (personnes, pseudos, alias, identifiants, e-mails,
  téléphones, puis les autres types, puis sources, notes, liens web, code, puis PDF,
  images, bureautique, texte, code, audio, vidéo, autres), dans l'ordre d'ajout.
- **La flèche ▾** propose aussi : **Par liens** (les arbres seuls ; les éléments sans lien
  ne bougent pas et sont contournés), **Par type et famille de fichier**, **Par date de
  mise sur le tableau** (une colonne par jour, semaine ou mois, ou « Auto »), **Par date
  de l'événement** (des colonnes du fait le plus ancien au plus récent, d'après la datation
  de l'événement ; « Sans date » en dernier), **En grille** et **Désencombrer** (écarte
  seulement les éléments qui se chevauchent, sans rien réorganiser). La case **Aperçu avant
  d'appliquer**, réglage de ce poste décoché par défaut, montre le résultat en pointillés,
  avec **Appliquer** et **Annuler** : Entrée applique, Échap annule, et **Ctrl+Z** ferme
  l'aperçu. Les mêmes modes (sans la case) sont dans le clic droit (**Ranger la sélection
  ▸**) et dans le menu **Affichage › Ranger ▸**.
- **Ce qui est rangé** : avec **au moins deux éléments sélectionnés** (hors zones), seule
  la sélection ; juste après une recherche, la fiche de départ est rangée avec ses
  résultats si elle n'a aucun autre lien. Après une deuxième recherche sur la même fiche,
  cliquez d'abord dans le vide pour tout ranger. Sans sélection, tout le tableau visible ; COSINT demande alors avant de déplacer
  les éléments sans lien (sauf en mode Par liens), et ne redemande plus pour les mêmes
  éléments jusqu'à la fermeture du tableau. Les éléments masqués par un filtre ne bougent
  pas.
- **Fiche de résultats** : quand une recherche range ses comptes dans une fiche de
  résultats, cette fiche se place **juste après l'entité de départ**, si les deux sont
  dans le même bloc (bande du mode Intelligent, mode Par type, mode En grille). Sinon
  (départ dans un arbre, ou hors de ce qui est rangé), elle reste dans le groupe des
  entités de type « Autre ».
- **Zones** : elles ne changent jamais de place. Les éléments **d'une zone** (centre dans
  la zone) sont rangés **dans** leur zone, à partir de son coin en haut à gauche. Quand les
  arbres ne tiennent pas, la zone peut **grandir vers la droite ou le bas** (modes
  Intelligent et Par liens, quand on range tout le tableau) ; sinon ils sont posés en
  grille dans la zone ; sinon ils restent en place et un message le signale. Un élément
  hors zone n'entre jamais dans une zone. Les résultats de module évitent aussi les zones
  autres que celle de l'entité de départ.
- Les tracés de lien dessinés à la main repassent en automatique pour les éléments
  déplacés.
- **Un Ctrl+Z** annule tout, agrandissement de zone compris. Le rangement est réservé aux
  éditeurs et sans effet en vue frise et en mode tracé. Détail et limites :
  [GUIDE.fr.md](../GUIDE.fr.md), section « Nouveautés v2.0 ».

## 8. Sécurité : ce qu'il faut savoir

- ⚠️ **Un module est du code qui s'exécute avec vos droits d'utilisateur.** Il n'y a pas de
  bac à sable. Le contrôle automatique repère les erreurs et les pratiques interdites, mais
  un module malveillant peut le contourner. **N'installez que des modules que vous avez lus
  ou écrits.** Tous les modules d'une recherche partagent un seul processus Python, sans
  isolation : un module hostile peut agir sur le moteur ou sur les autres (limites :
  [`MODULE_SDK.md`](../cosint/MODULE_SDK.md) §0 ter).
- **La recherche part de votre poste** : chaque site ou service interrogé voit votre
  adresse IP et la valeur recherchée, et COSINT n'anonymise rien. Pour une enquête
  sensible, activez un VPN qui couvre tout l'ordinateur avant de lancer : voir
  [Votre adresse IP et votre anonymat](#votre-adresse-ip-et-votre-anonymat).
- **Aucun cookie.** Le moteur ne retient et ne renvoie aucun cookie : ni ceux de votre
  navigateur, ni celui qu'un site dépose pendant la recherche. Un défaut constaté lors des
  essais réels du 2026-11-22 (le cookie qu'un site venait de déposer lui était renvoyé sur
  les requêtes suivantes de la même recherche : 39 requêtes sur 316 lors d'une recherche
  de pseudo) a été corrigé le jour même et est couvert par des tests hors ligne.
- **Aucune technique intrusive dans les modules natifs** : ni formulaire d'inscription, de
  connexion ou de mot de passe oublié, ni synchronisation de contacts, ni sonde du serveur
  de messagerie, ni déguisement en navigateur. Ces techniques n'existent que dans certains
  add-ons, signalés comme tels (Holehe).
- **Aucune recherche automatique** : rien ne part sans votre clic, ni à l'ouverture d'un
  tableau, ni quand un pair ajoute une entité. Les pairs reçoivent les résultats, pas la
  recherche.
- **Mode « 100 % local »** : toute recherche est refusée, et aucune photo de profil n'est
  téléchargée.
- **Photos de profil** : téléchargées par le processus principal de l'application, pas par
  le module, seulement aux adresses lues dans le rapport de la recherche, en `https`, vers
  des adresses publiques, avec des tailles et des durées bornées et sans cookie ; décodées
  dans la fenêtre isolée. Détail : [`SECURITY.md`](../SECURITY.md).
- Le moteur tourne dans un **processus séparé**, sans shell, avec un environnement minimal,
  des délais et des plafonds de taille. L'interface ne lui transmet jamais de chemin de
  fichier.
- **Import d'un module (Market)** : le contrôle obligatoire à l'import est le même contrôle
  d'hygiène, pas une garantie. La fenêtre de consentement le rappelle, et la fiche d'un
  module personnel l'affiche en permanence. Voir [MARKET.fr.md §9](MARKET.fr.md#9-sécurité--ce-quil-faut-savoir).

- **Add-ons** : ce sont des outils **tiers**, eux aussi exécutés avec vos droits et sans bac
  à sable, et leurs requêtes ne passent **pas** par les garde-fous réseau du moteur
  (domaines déclarés, `robots.txt`). COSINT garantit les versions et les empreintes
  installées, pas le comportement de l'outil. Voir [ADDONS.fr.md §7](ADDONS.fr.md#7-sécurité--ce-quil-faut-savoir).

Détails : [`SECURITY.md`](../SECURITY.md) et [`DECISIONS.md`](../DECISIONS.md), section
v2.0.0.

## 9. Dépannage

| Symptôme | Cause probable | Que faire |
| --- | --- | --- |
| Python « introuvable » | Python absent ou hors du `PATH` | Installez [Python 3.14](https://www.python.org/downloads/latest/python3.14/) (versions prises en charge : 3.11 à 3.14 ; Windows : cochez *Add python.exe to PATH*), puis **Revérifier** — ou **Choisir Python…**. Pour ce problème et les deux suivants, l'onglet **Environnement** propose **Télécharger Python 3.14 (python.org)**. |
| « Version de Python trop ancienne » | Version < 3.11 | Installez une version de la plage 3.11 à 3.14. |
| « Le Python trouvé est trop récent pour le moteur de modules » | Seul un Python ≥ 3.15 est installé : les dépendances épinglées n'ont pas encore de paquets pour lui | Installez à côté une version 3.11 à 3.14 depuis python.org (elle cohabite avec la vôtre), puis **Revérifier** — ou **Choisir Python…**. |
| « Verrou des dépendances introuvable / invalide » dans le journal de préparation | `cosint/requirements.lock.txt` absent ou modifié | Réinstallez COSINT. La préparation ne se rabat jamais sur une installation non épinglée. |
| Module de votre dossier refusé avec le code **R002** | Il reprend le slug d'un module livré | Renommez son dossier et le champ `slug` de son manifeste, puis **Actualiser**. |
| Module refusé avec le code **R006** | Module trop volumineux (1 Mio par fichier `.py`, 2 Mio de Python, 500 fichiers, 64 Mio lus au contrôle, 20 000 entrées) | Allégez le dossier du module, puis **Actualiser**. |
| Module refusé avec le code **R007** | Contrôle interrompu car trop long (10 s au plus hors modules livrés) ; possible à tort sur un poste très chargé | Simplifiez le code, puis **Actualiser**. |
| Code **R003**, **R004** ou **R005** | Contrôle impossible (R003), synthèse des problèmes non affichés (R004) ou liste des modules réduite (R005) | Depuis `cosint/` du code source : `python -m cli.cosint module lint <dossier>`. |
| « N résultat(s) supplémentaire(s) non affiché(s) (limite par module) » | Le module ou l'add-on a produit plus de résultats que son plafond | Information : les premiers résultats sont sur le tableau. Affinez la cible si le reste compte. |
| « Recherche interrompue avant la fin » | Le moteur s'est arrêté pendant la recherche (module fautif, délai global) | Les résultats déjà obtenus sont gardés ; relancez les modules marqués « interrompu ». |
| Résultat **`error`** « délai du module dépassé (N s) » | Le module a dépassé son propre budget (`rate.per_target_timeout_s`) | Site lent : réessayez. Pour un module à vous, réduisez ses délais de requête ou augmentez le budget du manifeste. |
| Environnement COSINT « à préparer » | Venv géré absent ou incomplet, ou verrou des dépendances changé | **Market › Environnement › Préparer l'environnement Python** ; en cas d'échec, lisez le *Journal de préparation*. Si cela échoue derrière un proxy d'entreprise, vérifiez `HTTP_PROXY` / `HTTPS_PROXY`. En dernier recours, supprimez `python-env/` dans le dossier de données et recommencez. |
| « Mode 100 % local actif » | Les modules contactent des sites publics | Les modules ont besoin d'Internet. Repassez en mode réseau normal dans **Paramètres › Réseau**. |
| « Le moteur de modules (dossier cosint) est absent » | Installation incomplète | Réinstallez COSINT. En développement, vérifiez que le dossier `cosint/` est présent. |
| Module **refusé** dans le Catalogue du Market | Le contrôle automatique a trouvé un problème | Ouvrez sa fiche, cliquez sur **Vérifier** et lisez les problèmes affichés (code, fichier, ligne), corrigez `module.py` ou `manifest.yaml`, puis **Actualiser** et **Vérifier**. |
| « requête refusée (module inconnu, refusé ou valeur invalide) » | Module refusé ou absent de la liste, ou titre vide / trop long | Vérifiez l'état du module et le titre de l'entité (256 caractères max). |
| « trop de recherches en cours » | Plusieurs recherches simultanées | Attendez la fin d'une recherche. |
| « bloqué par le site (captcha demandé / protection anti-robots Cloudflare / accès refusé / compte connecté exigé) » (`blocked`) | Le site a présenté une protection anti-robot ou exige un compte. Quand rien n'est trouvé, seul ce message s'affiche, avec la valeur cherchée : « Aucun résultat » n'est pas dit, car on ne sait pas s'il y avait des résultats, et le décompte « N module(s) sans résultat » ne compte pas ce module. Seule exception : au plus 3 messages de problème s'affichent à la fois, et « Aucun résultat » revient si cette limite coupe le message « bloqué » | Normal : le module ne la contourne pas. Vérifiez à la main dans un navigateur. |
| « bloqué par le site (robots.txt interdit l'accès) » (`blocked` / `robots_disallow`) | Le `robots.txt` du site interdit cette page | Le moteur respecte `robots.txt`. Choisissez une autre source. |
| « résultat partiel » (`degraded`) ; pour un quota (`rate_limit`) : « résultat partiel (trop de requêtes, réessayez plus tard) », ou « bloqué par le site (trop de requêtes…) » s'il n'y a aucun résultat | Trop de requêtes (429) ou erreur temporaire du site | Réessayez plus tard. |
| Résultat **`error` / `timeout`** | La recherche entière a atteint son délai global (moins de 2 minutes) pendant que le module tournait | Site lent ou module bloqué. Réessayez, avec moins de modules à la fois ; sinon, corrigez le module. |
| Résultat **`empty`** | Rien trouvé (404) | Le compte n'existe probablement pas, ou le gabarit d'URL est faux. |
| Un champ ne remonte jamais | Il n'est pas déclaré dans `pii_classes` | Ajoutez-le au manifeste (section 6). |
| Après une mise à jour, l'environnement repasse à *à préparer* et aucun module ne se lance | Le verrou des dépendances a changé | **Market › Environnement › Préparer l'environnement Python** à nouveau. |
| `github_profile` annonce « quota GitHub atteint, rétabli d'ici une heure » ; `avatar_owner_lookup` annonce « trop de requêtes » | Quota anonyme de l'API GitHub épuisé (60 requêtes/heure par IP, partagé) | Attendez la remise à zéro (au plus une heure). |
| `rdap_domain` répond `degraded` (`rdap_registry_not_in_scope`) | Le registre de cette extension n'est pas l'un des 7 hôtes déclarés | Limite connue : consultez le RDAP du registre à la main. |
| `wayback_snapshots` met plus de 10 s | Le serveur CDX de l'Internet Archive est lent pour les sites très archivés | Normal ; patientez. |
| En mode développement (`npm run dev`), vos tableaux ont disparu | Le mode dev charge l'interface depuis `http://localhost` : son stockage local est **séparé** de celui de l'application installée (`file://`) | Vos tableaux ne sont pas perdus. Pour tester avec eux : `npm run build && npm start`. |
| L'application ne démarre pas depuis le terminal d'un éditeur (Electron se comporte comme Node) | La variable `ELECTRON_RUN_AS_NODE` est définie dans certains terminaux intégrés | Lancez depuis un terminal normal, ou supprimez la variable (`Remove-Item Env:ELECTRON_RUN_AS_NODE` en PowerShell, `unset ELECTRON_RUN_AS_NODE` en bash). |
| `npm run dev` : `Error: Electron uninstall` | npm 12 n'a pas lancé le script d'installation d'Electron | `node node_modules/electron/install.js`, ou relancez `npm install` (les scripts sont approuvés dans `package.json`). |

## 10. Add-ons : outils OSINT externes

Les **add-ons** complètent les modules avec **8 outils OSINT open source reconnus**,
installés **à la demande** sur votre poste (jamais livrés dans l'installeur) :

| Add-on | Entités | Risque | Licence | Installation |
| --- | --- | --- | --- | --- |
| Maigret | Nom d'utilisateur | Actif | MIT | pip |
| Sherlock | Nom d'utilisateur | Actif | MIT | pip |
| Holehe | Adresse email | ⚠️ Intrusif | GPL-3.0 | pip |
| subfinder | Domaine, Site web, URL | Passif | MIT | binaire |
| dnstwist | Domaine, Site web, URL | Passif | Apache-2.0 | pip |
| theHarvester | Domaine, Site web, URL | Passif | GPL-2.0 | pip + archive source GitHub épinglée (Python 3.14) |
| ExifTool | Image (octets de l'image du tableau) | Passif (aucun réseau) | Artistic / GPL | binaire |
| Instaloader | Nom d'utilisateur, Compte / profil | Actif | MIT | pip |

Ce qui change par rapport à un module :

- **Installation** : **Market** › fiche de l'add-on › **Installer…**. Chaque add-on a son propre
  venv (versions figées par un verrou avec empreintes, `pip --require-hashes`) ou un binaire
  officiel dont l'empreinte SHA-256 est vérifiée avant extraction. Le Python utilisé est le
  même que celui des modules (**Choisir Python…** s'applique), mais l'environnement
  `python-env/` des modules n'est **pas** nécessaire.
- **Consentement** : demandé par une fenêtre de l'application avant l'installation, et
  redemandé si la version, le risque ou la notice changent. Holehe (intrusif) exige une case
  cochée et une confirmation à chaque lancement (une case la fait taire 12 heures au plus).
- **Lancement** : clic droit › **Modules ▸ › Outils externes ▸**, un add-on à la fois,
  jamais dans « Tous les modules compatibles », « Lancer le groupe » ni « Recherche de
  pseudo complète », ni sur une sélection ; délai maximal de 10 minutes ; refusé en mode
  « 100 % local ».
- **Résultats** : convertis au format des modules (section 3), avec le tag
  `module:addon_<id>`.
- **Pas de commande personnalisée** : la liste est fermée ; pour en ajouter un, proposez une
  pull request (entrée de catalogue, verrou, analyseur, fixtures).

Guide complet (tableau détaillé, notes légales, dépannage, procédure de contribution) :
**[ADDONS.fr.md](ADDONS.fr.md)**.

## 11. Market : modules facultatifs et import

Le **Market** (voir la [section 4](#4-les-modules-dans-le-market) pour ses trois entrées)
liste ensemble les add-ons et les modules dans son onglet **Catalogue**, avec une
recherche et des filtres. Au-delà de ce que décrit la [section 4](#4-les-modules-dans-le-market),
il apporte trois choses :

- **Treize modules facultatifs**, livrés avec l'application dans `cosint/market/` mais
  chargés seulement après installation : `npm_maintainer`, `openpgp_key_lookup`,
  `rdap_ip`, `ipwhois_geo`, `fr_company_registry`, `gleif_lei`, `fr_address_geocode`,
  `btc_address`, `ip_network_report`, `domain_footprint`, `company_registries`,
  `phone_complaints_us`, `person_name_search`. Le Catalogue les range par pack. Installer un
  module le copie dans `cosint-modules/<slug>/` après vérification de ses empreintes :
  ni réseau, ni Python ne sont nécessaires pour l'installer (ils le sont pour le lancer).
  Sept sont « À cocher vous-même » : un pack ne les installe jamais d'office. Le bouton
  **Installer le pack** (aujourd'hui sur *Adresses IP*, *Entreprises et organisations* et
  *Lieux, images et cryptomonnaies*) installe les autres un par un.
- **Importer un module depuis un dossier** : copie plafonnée, contrôle automatique
  obligatoire, puis fenêtre de consentement. ⚠️ C'est du code tiers exécuté avec vos
  droits ; le contrôle n'est pas un bac à sable.
- **Supprimer un module personnel** (bouton **Supprimer le module** de sa fiche).

Les 15 modules livrés y figurent avec l'état **Inclus** et leur interrupteur habituel.
Un module créé dans l'onglet **Créer un module** y apparaît avec l'état **Personnel**.

Guide complet (états, tableau des treize modules et de leurs sources, limites d'import,
dépannage) : **[MARKET.fr.md](MARKET.fr.md)**.
