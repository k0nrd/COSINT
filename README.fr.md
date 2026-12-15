<p align="center">
  <img src="docs/assets/bannerpng.png" alt="COSINT — tableau d'enquête OSINT collaboratif" width="100%">
</p>

<p align="center">
  <a href="./README.md">English</a> · <b>Français</b> · <a href="./README.pl.md">Polski</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-2.0.0-06b6d4" alt="Version">
  <img src="https://img.shields.io/badge/licence-MIT-3fbf6a" alt="Licence">
  <img src="https://img.shields.io/badge/plateforme-Windows%20·%20Linux-8b5cf6" alt="Plateforme">
  <img src="https://img.shields.io/badge/tests-4682%20au%20vert-3fbf6a" alt="Tests">
  <img src="https://img.shields.io/badge/télémétrie-aucune-ef4444" alt="Aucune télémétrie">
  <img src="https://img.shields.io/badge/Electron%20·%20React%20·%20Yjs-1f2937" alt="Construit avec">
</p>

<p align="center">
  <i>Cartographiez des entités, reliez-les, rattachez vos sources et construisez un dossier —<br>
  seul ou à plusieurs en temps réel, sans aucun serveur central qui garde vos tableaux.</i>
</p>

---

## ✨ C'est quoi COSINT ?

**COSINT** est un **tableau d'enquête OSINT de bureau**. Posez des entités sur un canevas
(personnes, comptes, numéros, domaines, IP, wallets crypto, véhicules, événements, lieux…),
reliez-les, notez et rattachez vos sources, et regardez le dossier prendre forme — **seul ou
à plusieurs en temps réel**.

La particularité : **il n'y a pas de back-end.** Les pairs se synchronisent **en direct**,
chiffrés de bout en bout, et le contenu des tableaux ne passe par aucun serveur, sauf si un
relais TURN est ajouté dans les Paramètres (il y reste chiffré).

> 🌍 **Trilingue :** l'interface est disponible en **français, anglais et polonais**.
> Choisissez la langue au téléchargement/à l'installation (sélecteur de l'installeur) ou à
> tout moment dans **Paramètres → Apparence** ; par défaut, celle du système.

<table>
<tr>
<td width="50%" valign="top">

### 🔒 Confidentiel par conception
Aucun compte, aucun cloud, aucune télémétrie. Le contenu circule **de pair à pair** via
WebRTC, **chiffré de bout en bout (AES-GCM)**, avec une clé qui ne quitte jamais vos postes.

</td>
<td width="50%" valign="top">

### 🧭 Pensé pour l'enquête réelle
~90 types d'entités, sources graduées (échelle de l'Amirauté), badges de statut, liens
riches, deux frises, export CSV/PNG/`.trace`, types d'entité personnalisés par tableau.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🌐 À votre façon
En ligne en temps réel, **totalement hors ligne**, ou en mode **100 % local** qui ne
contacte *que* les serveurs internes configurés (hors vérification de mise à jour, que vous
pouvez décocher) — avec la preuve en direct de ce qu'il joint.

</td>
<td width="50%" valign="top">

### 🧩 Aucun verrouillage
Tout est un fichier `.trace` (JSON) portable sur votre disque. Copiez nœuds, images et
sous-graphes entiers dans le presse-papiers et collez-les où vous voulez.

</td>
</tr>
</table>

---

## 🚀 Nouveautés de la 2.0

### 🧩 Modules OSINT

- **Lancez des recherches depuis le tableau.** Clic droit sur une entité → **Modules ▸** ne
  propose que les modules qui acceptent son type (nom d'utilisateur, e-mail, domaine,
  téléphone, profil…). Les résultats arrivent en **entités liées** autour d'elle : profil,
  identifiant, nom affiché, autres adresses. Ils sont synchronisés chez tous les pairs, et
  **un Ctrl+Z** les retire tous.
- **Un menu rangé par packs.** Dans **Modules ▸**, les entrées se suivent dans cet ordre :
  **Recherche de pseudo complète** (sur un pseudo ou un alias seulement), **Tous les modules
  compatibles**, un sous-menu par pack (avec un bouton **Lancer le groupe** ; un pack qui
  n'a qu'un module pour cette entité montre le module directement), **Autres modules**
  (ceux que vous avez créés ou importés) et, en dernier, **Outils externes** (les add-ons).
  **Lancer le groupe** ne lance jamais un outil externe, ni un module qu'il faut démarrer
  soi-même (la recherche multi-sites, la recherche par nom).
- **Le Market** (bouton de la barre d'outils) liste les modules installés (domaines
  contactés, palier de confiance, raison d'un refus). **Créez-y vos propres modules**, dans
  l'onglet *Créer un module*, à partir d'une URL modèle comme `https://site.tld/@{target}`,
  sans quitter l'application.
- **15 modules prêts à l'emploi** (cités ici par leur identifiant ; l'application les
  affiche sous un nom dans votre langue), tous sur des sources publiques et documentées,
  **sans clé d'API**, qui ne renvoient jamais de mot de passe ni d'identifiant de connexion
  et n'utilisent aucun formulaire d'inscription, de connexion ou de mot de passe oublié :
  - **Nom d'utilisateur** : `mastodon_profile`, `github_profile` (aussi les comptes
    sociaux liés sur le profil, tels que la personne les a déclarés), `keybase_profile`
    (comptes prouvés), `devto_profile`, `bluesky_profile` (aussi pour Compte / profil),
    `username_sites` (recherche du pseudo sur 151 sites publics, à lancer vous-même) ;
  - **E-mail** : `gravatar_profile` (seule une empreinte SHA-256 est envoyée),
    `disposable_email` (liste hors ligne), `dns_records` (MX, SPF, DMARC),
    `email_footprint` (ce que le titulaire de l'adresse a publié lui-même) ;
  - **Domaine** : `dns_records` (A, AAAA, MX, NS, TXT, DMARC, puis CAA, SOA, DNSSEC,
    HTTPS, MTA-STS, TLS-RPT, BIMI et le nom inverse de deux adresses au plus),
    `rdap_domain` (bureau d'enregistrement, dates),
    `wayback_snapshots` (historique d'archivage), `hibp_breach_catalog` (fuites connues
    d'une organisation, pas de recherche par e-mail), `disposable_email` ;
  - **Téléphone** : `phone_parse` (hors ligne : pays, type de ligne, fuseau et, pour la
    France, attributaire d'origine de la tranche et catégorie d'usage de l'ARCEP) ;
  - **Image** : `avatar_owner_lookup` (retrouve le compte derrière une URL d'avatar GitHub
    ou mastodon.social ; pas de recherche d'image inversée).
- **Ce que les recherches « universelles » trouvent, et ne trouvent pas :**
  - **Pseudo** (`username_sites`) : les sites, parmi 151, où un compte de ce nom existe.
    Au-delà de 6 comptes, ils sont réunis dans une fiche de résultats ; sinon, une fiche
    par compte. C'est une piste, pas une preuve : « quelqu'un
    utilise ce nom ici », pas « c'est la même personne ». Moins de sites que Sherlock ou
    Maigret, exprès : COSINT s'annonce sous son vrai nom, respecte `robots.txt` et ne se
    déguise pas en navigateur (Instagram, Facebook, Reddit, X… n'y sont pas). Jamais de
    site pour adultes, de rencontres, de santé ou politique. Vous le lancez vous-même, une
    recherche à la fois ; comptez 10 à 20 secondes (mesuré deux fois). **Modules ▸ ›
    Recherche de pseudo complète** la lance avec les profils GitHub, Keybase, DEV, Bluesky
    et Mastodon en un seul lancement : jusqu'à 156 sites ou services, 110 secondes au plus.
    Lors d'un essai réel, elle a pris environ 23 secondes ; sur deux essais, 140 à 141 des
    151 sites ont donné une réponse claire, et les autres (murs Cloudflare ou captcha,
    erreurs réseau) n'en ont pas donné.
  - **E-mail** (`email_footprint`) : un avatar Libravatar, un compte GitHub qui affiche
    l'adresse, le type d'adresse. Il ne dit
    **pas** sur quels sites un compte existe, ni si la boîte existe : le seul moyen de le
    savoir passe par les formulaires d'inscription ou de mot de passe oublié, ce qui peut
    alerter la personne. Cela reste dans l'add-on Holehe.
  - **Téléphone** (`phone_parse`, rien n'est envoyé) : pays, type de ligne, opérateur
    auquel la tranche a été attribuée à l'origine, catégorie de la tranche en France. Il
    ne dit **pas** à qui est le numéro, ni l'opérateur actuel, ni s'il a un compte
    WhatsApp, Telegram ou Signal : rien de légal et de gratuit ne le donne.
  - **Nom d'une personne** (`person_name_search`, à installer depuis le Market) : des
    **candidats** tirés de huit sources publiques, dans une liste à part. Un nom
    n'identifie personne : chaque ligne est un homonyme tant que vous ne l'avez pas
    vérifiée, et rien n'est écrit sur la fiche de la personne : la ligne datée qui résume
    la recherche s'affiche en tête de la fenêtre de résultats (seule une recherche sans aucun
    candidat l'écrit sur la fiche).
- **Votre adresse IP et votre anonymat.** Toute recherche en ligne lancée depuis COSINT part de
  votre propre connexion : chaque site ou service interrogé voit votre adresse IP et peut
  l'enregistrer, avec la valeur recherchée. COSINT n'anonymise rien (ni proxy, ni Tor, ni VPN
  intégré). Pour une enquête sensible ou à risque, activez un VPN ou passez par un autre réseau
  **avant** de lancer la recherche ; un VPN masque votre adresse IP, pas la valeur recherchée.
  Il faut un VPN qui couvre tout l'ordinateur : une extension de navigateur ne protège pas
  COSINT. Un rappel s'affiche avant une recherche qui utilise un module non marqué « hors
  ligne », un module personnel (créé ou importé) ou un add-on qui contacte des sites (Holehe
  demande sa propre confirmation à la place). Les modules de COSINT marqués « hors
  ligne » n'envoient rien. Le mode « 100 % local » bloque toutes les recherches. Ce rappel
  s'affiche avant la première recherche en ligne, puis au plus une fois toutes les
  12 heures ; « Ne plus afficher cet avertissement » le fait taire, **Paramètres › Réseau** le
  rétablit.
  Les requêtes des modules et le téléchargement des photos s'annoncent sous le nom de COSINT
  (User-Agent) : un VPN cache l'adresse IP, pas le nom de l'outil.
- **Un journal des recherches.** Chaque recherche lancée depuis le tableau est inscrite dans
  un journal de travail du tableau (bouton **Journal des recherches** de la barre du haut,
  réservé aux éditeurs et à l'administrateur). Il est indicatif et non probant. Il est
  copié chez **tous** les membres du tableau, visiteurs compris, qui ne le voient pas ; il
  reste hors de l'export `.trace` sauf si vous cochez la case, et seul l'administrateur
  peut le purger. Les valeurs cherchées sont souvent des données personnelles. Purger
  n'efface pas à coup sûr le disque : une valeur supprimée d'un tableau peut rester dans
  l'historique local du tableau jusqu'à sa compaction ou la suppression du tableau (voir
  [`SECURITY.md`](SECURITY.md)).
- **Un moteur Python local** (`cosint` 0.4.1, livré avec l'application) fait le travail. Il
  faut **Python 3.11 à 3.14** sur le poste (3.15 n'est pas encore pris en charge) ; cliquez
  une fois sur **Préparer l'environnement Python** (*Market › Environnement*), puis à nouveau
  si l'environnement est marqué *à préparer* après une mise à jour.
  Une recherche ne part que sur votre demande et elle est refusée en mode
  « 100 % local ». Le tableau ne charge jamais d'image distante ; les photos de profil
  trouvées par une recherche de pseudo sont téléchargées une fois, depuis votre adresse IP,
  puis rangées dans le tableau (**Paramètres › Réseau › Télécharger les photos de profil
  trouvées** pour l'éviter ; jamais en mode « 100 % local », voir [`SECURITY.md`](SECURITY.md)).
- ⚠️ **Un module est du code qui s'exécute avec vos droits d'utilisateur.** N'installez que
  des modules que vous avez lus ou écrits. Guide complet :
  [`docs/MODULES.fr.md`](docs/MODULES.fr.md).

### 🧰 Add-ons (outils OSINT externes, à la demande)

- **Huit outils open source reconnus** (les add-ons) se lancent depuis le même clic droit
  (**Modules ▸ › Outils externes**) et posent leurs résultats sur le tableau en entités
  liées : **Maigret**, **Sherlock** (pseudonyme), **Holehe** (e-mail, ⚠️ intrusif),
  **subfinder**, **dnstwist**, **theHarvester** (domaine), **ExifTool** (métadonnées
  d'image, hors ligne) et **Instaloader** (profil Instagram public, jamais connecté).
- **Non embarqués, installés seulement à votre demande** (*Market › fiche de l'add-on ›
  Installer…*) : chaque outil a son propre environnement virtuel isolé, figé par un verrou à
  empreintes, ou un binaire officiel dont l'empreinte SHA-256 est vérifiée avant
  extraction. COSINT n'en redistribue aucun (plusieurs sont sous GPL) ; voir
  [`THIRD_PARTY.md`](THIRD_PARTY.md).
- **Consentement par add-on** dans une fenêtre de l'application (licence, risque, ce qui est
  contacté, notice légale). Les add-ons tournent **un à la fois, uniquement sur un clic
  explicite**, jamais dans « Tous les modules compatibles », dans « Lancer le groupe » ni sur
  une sélection, et sont refusés en mode « 100 % local ». theHarvester exige **Python 3.14** (construit sur place depuis
  l'archive figée de ses sources GitHub) ; ExifTool exige **Perl** sous Linux.
- ⚠️ **Un add-on est du code tiers qui s'exécute avec vos droits, sans bac à sable.** Aucune
  commande personnalisée n'est possible : un nouvel add-on arrive par une pull request
  relue. Guide : [`docs/ADDONS.fr.md`](docs/ADDONS.fr.md).

### 🛒 Market (add-ons et modules au même endroit)

- **Une seule fenêtre pour tout, et un seul endroit** : bouton **Market** de la barre
  d'outils d'un tableau ou de l'écran d'accueil (sans tableau ouvert), ou menu
  **Outils › Market…**. Trois onglets : **Catalogue** (modules et
  add-ons), **Créer un module** et **Environnement** (Python). Recherche par nom,
  description, identifiant ou domaine contacté ; filtres par type de donnée et par état.
  Les recherches, elles, se lancent toujours par clic droit sur une entité.
- **Des modules rangés en packs.** Le catalogue est classé en 8 **packs** : Pseudos et
  comptes, Adresses e-mail, Numéros de téléphone, Domaines et sites web, Adresses IP,
  Entreprises et organisations, Personnes (recherche sensible), Lieux, images et
  cryptomonnaies. La même liste sert au clic droit et à l'assistant ci-dessous.
  **Installer le pack** installe un à un les modules du Market du pack, jamais un module
  marqué **À cocher vous-même** ni un outil externe. Avec les choix par défaut (les quatre
  premiers packs : pseudos, e-mail, téléphone, domaines), aucun module du Market n'est
  installé et aucun outil externe n'est coché.
- **Un assistant, « Choisir mes outils de recherche ».** Il s'ouvre une fois, juste après
  la création du profil (« Plus tard » le referme), en 5 écrans : bienvenue, packs, moteur
  Python, outils externes, récapitulatif (3 en mode « 100 % local » : ni Python ni outils
  externes). Aucune recherche ne part pendant qu'il s'exécute ; avec les choix par défaut,
  rien n'est copié depuis le Market et aucun réglage ne change ; les outils externes ne sont
  jamais cochés d'office, et chacun garde sa propre fenêtre de consentement. Rouvrez-le par
  le bouton **Outils de recherche** de l'écran d'accueil, par le bouton **Par pack…** du
  Market ou par **Paramètres › À propos**. Quand vous venez de la 1.9, rien ne s'ouvre
  seul : une carte **Nouveau en 2.0** sur l'écran d'accueil propose l'assistant et la
  fenêtre des nouveautés, que l'on trouve aussi dans **Aide › Nouveautés 2.0**.
- **13 modules facultatifs**, livrés avec l'application mais chargés seulement une fois
  installés : `npm_maintainer` (nom d'utilisateur),
  `openpgp_key_lookup` (e-mail), `domain_footprint` (domaine :
  sous-domaines des certificats, Microsoft 365, fichiers archivés), `rdap_ip`,
  `ipwhois_geo`, `ip_network_report` (**IP** et nom de domaine), `fr_company_registry`,
  `gleif_lei`, `company_registries` (**entreprise**, institution, identifiant unique ;
  le dernier couvre la Norvège, la Finlande, la Tchéquie et la Pologne, et un numéro y
  demande le préfixe du pays), `fr_address_geocode` (**adresse**, ville),
  `btc_address` (**portefeuille**), `phone_complaints_us` (téléphone : signalements à la
  FCC pour les numéros `+1`) et `person_name_search` (**personne** : candidats par nom).
  Tous utilisent des sources publiques et documentées,
  sans clé d'API. En installer un est une copie locale vérifiée (SHA-256 par fichier) :
  aucun téléchargement, pas besoin de Python, et cela fonctionne en mode « 100 % local ».
  Le lancer demande toujours Python et le réseau. Sept d'entre eux (`npm_maintainer`,
  `openpgp_key_lookup`, `phone_complaints_us`, `domain_footprint`, `ip_network_report`,
  `company_registries` et `person_name_search`) sont marqués **À cocher vous-même** : leurs
  conditions d'utilisation n'ont pas été relues, ou la recherche est sensible ; aucun pack
  ne les installe à votre place, vous ajoutez chacun vous-même (son propre bouton dans le
  Market, ou sa propre case dans l'assistant).
- **Les états affichés** : *Inclus* (les 15 modules livrés, avec leur interrupteur),
  *Disponible*, *Installé*, *Mise à jour disponible*, *Modifié localement* (**Réparer**
  remet les fichiers du catalogue) et *Personnel* (modules créés ou importés par vous,
  que vous pouvez supprimer).
- **Importer un module depuis un dossier** : le dossier est copié avec des plafonds
  stricts, les liens symboliques et les jonctions sont refusés, la copie doit passer le
  contrôle des modules, et une fenêtre de consentement dans votre langue affiche
  l'identité du module et les domaines qu'il contacte.
- ⚠️ **Un module importé est du code Python tiers qui s'exécute avec vos droits.** Le
  contrôle qu'il passe est une vérification d'hygiène, pas un bac à sable : n'importez
  que du code que vous avez lu. Guide : [`docs/MARKET.fr.md`](docs/MARKET.fr.md).

### 🪄 Ranger ▾

- Un clic sur **Ranger** (ou **Ctrl+Maj+L**) range le tableau en mode **Intelligent** :
  les éléments reliés en arbres compacts, ou autour de leur élément central quand ils sont
  au moins 8 et que cela leur va, et les autres (fichiers, notes, images…) à côté,
  par famille et dans l'ordre où ils ont été mis sur le tableau. La flèche **▾** propose
  sept modes en tout : Intelligent, par liens, par type et famille de fichier, par date de
  mise sur le tableau, **par date de l'événement**, en grille et **Désencombrer**. Les deux
  modes par date rangent en colonnes (une par jour, semaine ou mois ; en Auto, le mode par
  date de l'événement peut aussi aller à l'année). **Par date de l'événement** classe les
  colonnes du fait le plus ancien au plus récent, d'après la datation de chaque événement ;
  les éléments sans date vont dans une dernière colonne.
  **Désencombrer** écarte seulement les éléments qui se chevauchent, sans rien réorganiser.
  Avec au moins deux éléments sélectionnés, seule la sélection est rangée ; sur tout le
  tableau, COSINT demande avant de déplacer les éléments sans lien (jamais pour
  Désencombrer), et **un Ctrl+Z** annule tout.
- **Aperçu avant d'appliquer** (case du menu **▾**, réglage de chaque poste, décochée par
  défaut) : rien ne bouge ; chaque élément à déplacer apparaît en pointillés à sa future
  place, et une barre en bas du tableau propose **Appliquer** (Entrée) ou **Annuler**
  (Échap, ou Ctrl+Z).

Et aussi : Electron 43.8.7, vite 6.4.6, corrections CodeQL. Le menu de l'application est
traduit ; son menu Aide ouvre **Nouveautés 2.0** et mène aux guides ; la barre du haut du
tableau se resserre par paliers à fort zoom ou en petite fenêtre, si bien que **Accueil**,
**Exporter** et **Paramètres** restent accessibles ; les textes de confidentialité de
l'application sont plus exacts. Le format `.trace` reste en version 7 (le journal des
recherches y est une section facultative) et le protocole pair-à-pair est inchangé.
Notes complètes : [`docs/RELEASE_NOTES_v2.0.0.md`](docs/RELEASE_NOTES_v2.0.0.md).

## Nouveautés de la 1.9.2

- **🕒 Chronologie refondue** — les cartes alternent au-dessus et au-dessous de l'axe, un
  tableau des événements s'affiche sous la frise, et onglets, période et exports tiennent
  dans un seul en-tête.
- **📚 Sources et import CSV** — les sources affichent titre, adresse, date, fiabilité et
  nombre d'éléments rattachés ; l'import CSV suit des étapes numérotées sur deux volets.
- **🧩 Tableau affiné** — fiches plus compactes, couleurs de statut adoucies, liens plus
  fins, et un premier élément qui ne s'ouvre plus à 400 % de zoom.
- **🐛 Correctifs** — pastilles de statut dans le filtre de la chronologie, cadrage de la
  frise après un changement de vue, actions de la chronologie masquées par le panneau de
  détails.
- Les tableaux, le format `.trace` et le protocole pair-à-pair sont inchangés.

Notes complètes : [`docs/RELEASE_NOTES_v1.9.2.md`](docs/RELEASE_NOTES_v1.9.2.md) — la refonte
de l'interface elle-même est décrite dans
[`docs/RELEASE_NOTES_v1.9.1.md`](docs/RELEASE_NOTES_v1.9.1.md).

## Nouveautés de la 1.9.0

- **🖼️ Une copie d'image qui marche vraiment sous Windows** — Ctrl+C sur une image pose
  **l'image elle-même** dans le presse-papiers, pour n'importe quelle autre application.
  Avant, le WebP stocké n'était pas lisible par le système et le presse-papiers était vidé
  puis verrouillé par les programmes qui le surveillent (historique du presse-papiers de
  Windows) : COSINT l'écrit maintenant une seule fois et vérifie. En plus : **clic droit ›
  Copier l'image / Enregistrer l'image sous**, **glisser une image hors du tableau** vers le
  bureau ou une autre application, et un recollage dans COSINT qui garde titre, étiquettes
  et taille.
- **🧷 Des images dans les entités** — une **galerie de 12 images au plus** par entité, la
  première servant de **couverture** sur le nœud (badge **+N**). Ajout depuis le panneau
  Détails, le clic droit, la barre d'outils du nœud ou en **déposant des images sur
  l'entité** ; visionneuse, choix de la couverture, réordonnancement, copie, enregistrement.
- **📄 Aperçu des documents** — un PDF montre sa **première page et son nombre de pages** et
  s'ouvre dans une **visionneuse** (pages, zoom) ; **Word / Excel / PowerPoint** (docx, xlsx,
  pptx — anciens doc, xls, ppt au mieux), **LibreOffice / OpenOffice** (odt, ods, odp, odg)
  et **RTF** montrent leur contenu, les fichiers **Apple iWork** leur miniature ; l'**audio**
  (mp3, wav, ogg, flac, m4a…) a un lecteur avec ses tags, la **vidéo** (mp4, webm…) se lit
  dans la visionneuse ; le **code et les scripts** (.bat, .ps1, .sh, .py…) sont colorés et
  **jamais exécutés** ; un fichier texte affiche un extrait ; les autres fichiers une carte
  propre. Calculé localement, rien de plus n'est synchronisé.
- **🔗 Préréglages de lien complets** — un préréglage reprend **chaque réglage d'un lien**
  (relation, y compris le texte libre *« Autre »*, libellé, couleur, épaisseur, tirets,
  flèches, tracé, statut, côtés d'ancrage). Gestion dans les Paramètres avec aperçu en
  direct, application ou enregistrement depuis la barre d'outils du lien, application à
  plusieurs liens d'un coup, et choix juste après avoir relié deux entités.
- **📎 Et aussi** — import de **n'importe quel fichier** (bouton Enregistrer, 25 Mo par
  fichier), une **barre d'outils que l'on place soi-même** (gauche/droite/haut/bas), une
  **icône par entité**, des **champs d'entité multi-lignes**.

Notes complètes : [`docs/RELEASE_NOTES_v1.9.0.md`](docs/RELEASE_NOTES_v1.9.0.md).

<details>
<summary>1.8.9 — découverte automatique du serveur en DHCP, tutoriel qui explique le modèle</summary>

- **📡 Votre serveur en DHCP, retrouvé tout seul** — un serveur auto-hébergé dont l'adresse
  changeait dans la nuit, c'était refaire un profil et le réimporter sur chaque poste, tous
  les matins. Désormais chaque poste vérifie l'adresse enregistrée au démarrage et, si elle
  ne répond plus, **retrouve le serveur seul sur le réseau local**. Il le reconnaît à une
  **empreinte dérivée de votre jeton d'accès** : impossible de tomber sur un autre serveur
  que le vôtre, et **votre jeton n'est jamais transmis avant que ce serveur soit identifié**.
  Seul le port configuré est sondé, seulement sur vos sous-réseaux privés. Nécessite un
  serveur en 1.8.9.
- **🎓 Le tutoriel explique aussi le fonctionnement** — quatre étapes de plus que la simple
  mécanique : qualifier ce que l'on sait (à vérifier / confirmé / écarté), qui peut faire
  quoi (rôles et limite de participants), où passent réellement vos données (pair-à-pair,
  chiffré de bout en bout, ce qu'un serveur voit et ne voit pas), et le travail hors ligne
  avec le `.trace` comme sauvegarde.

Notes complètes : [`docs/RELEASE_NOTES_v1.8.9.md`](docs/RELEASE_NOTES_v1.8.9.md).

</details>

<details>
<summary>1.8.8 — tutoriel guidé, paramètres en onglets, nouvelle icône</summary>

- **🎓 Un tutoriel guidé, dès l'écran d'accueil** — un bouton *Tutoriel* discret fait
  découvrir l'essentiel en **désignant la vraie interface** pendant que vous la manipulez.
- **🗂️ Des paramètres enfin rangés** — la page unique à rallonge devient **cinq onglets**
  (Profil, Apparence, Raccourcis, Réseau, À propos).
- **🖼️ Nouvelle icône** — un logo repensé, de l'installeur à l'écran d'accueil.
- **🔄 Mises à jour maintenues en mode 100 % local**, avec une case à décocher pour un
  réseau réellement isolé.
- **📘 Un vrai guide de déploiement, dans les trois langues** — [`docs/DEPLOY_LOCAL.fr.md`](docs/DEPLOY_LOCAL.fr.md).
- **✍️ Fait par k0nrd** — l'écran d'accueil dit désormais qui l'a écrit, à un clic des sources.

Notes complètes : [`docs/RELEASE_NOTES_v1.8.8.md`](docs/RELEASE_NOTES_v1.8.8.md).

</details>

---

## ⚡ Fonctionnalités

**Canevas d'enquête**
- ~90 types d'entités en taxonomie (personne, société, pseudo, e-mail, téléphone, domaine,
  IP, wallet crypto, véhicule, **événement**, lieu…) avec gabarits de champs.
- **Modules dédiés (1.8.1)** — catalogues cherchables pour banques, cryptos, marques,
  opérateurs, pays, réseaux de carte, algorithmes de hachage ; toujours une valeur libre *« Autre »*.
- **Types d'entité personnalisés par tableau** — définissez les vôtres (nom, icône, couleur,
  gabarit) ; synchronisés avec tous les pairs et inclus dans l'export `.trace`.
- **Datation d'événement** — une date/heure exacte, une fourchette *au plus tôt → au plus tard*,
  ou une durée précise *de → à*.
- Notes (markdown), notes horodatées, images, blocs de code colorés, cartes de lien,
  zones de regroupement.
- **Images dans les entités (1.9)** — une galerie par entité avec couverture sur le nœud,
  une visionneuse, copier / enregistrer / glisser l'image vers toute autre application.
- **Fichiers avec aperçu (1.9)** — import de n'importe quel fichier ; un PDF montre sa
  première page et s'ouvre dans une visionneuse paginée avec zoom ; documents bureautiques
  (Word, Excel, PowerPoint, LibreOffice, RTF), audio avec lecteur, vidéo, code coloré (jamais
  exécuté) et extraits de texte — calculé localement, lecteurs bornés.
- Sources graduées sur l'**échelle de l'Amirauté** (fiabilité A–F / crédibilité 1–6),
  rattachables à tout élément, avec un rapport de sources en Markdown.
- Badges de statut, tags, couleurs libres, recherche plein texte insensible aux accents,
  filtres, légende, mini-carte, et **deux frises que l'on parcourt** — quand les éléments
  ont été *ajoutés*, et quand les événements se sont *déroulés*.
- Import CSV (détection intelligente des colonnes), export CSV (par colonne), export PNG du
  tableau entier, `.trace` JSON portable.

**Des liens que vous maîtrisez**
- Types de relation, libellés libres, flèches, couleur/épaisseur/style, courbe/droit/coudé.
- Mode **« Dessiner le tracé »** : choisissez le côté de sortie sur A, cliquez les points,
  choisissez le côté d'entrée sur B — aperçu en direct, une seule annulation, tracé
  automatique par défaut.
- **Préréglages de lien (1.9)** — enregistrez n'importe quelle combinaison de réglages sous
  un nom, appliquez-la à un ou plusieurs liens, ou choisissez-la juste après avoir relié
  deux entités.

**Collaboration temps réel (P2P)**
- Partage par **code de 12 caractères** (60 bits d'entropie). Les arrivants passent par un
  **salon d'attente** et sont admis par un membre en ligne (ouvert / approbation / privé).
- Rôles (admin / éditeur / visiteur), limite de participants (2–10), révocation & rotation du code.
- Présence : curseurs, sélections, avatars, disponibilité.

---

## 🛡️ Modèle de sécurité

| Quoi | Par où | Un tiers voit le contenu ? |
|---|---|---|
| Contenu du tableau (entités, liens, images, fichiers…) | **Direct pair ↔ pair** (WebRTC, AES-GCM E2E) | Jamais (par un relais TURN ajouté dans les Paramètres, il reste chiffré) |
| Mise en relation (handshake chiffré) | Serveur de signalisation (public par défaut, auto-hébergeable) | Aucun contenu (identifiant de salon dérivé du code de partage, voir la limite ci-dessous ; blobs chiffrés), mais il voit votre IP et quelles adresses partagent un salon |
| Découverte de l'IP publique | STUN (Google/Cloudflare/Twilio par défaut, remplaçables) | Aucune donnée de tableau ; il voit votre IP |
| Relais des données (TURN) | **Aucun par défaut** ; seulement un serveur TURN saisi dans les Paramètres | Trafic chiffré seulement |
| Vérification de mise à jour | GitHub Releases (optionnelle, une case — seul service public joignable en mode local) | — |
| Recherche par module OSINT (2.0, seulement quand vous la lancez) | **De votre poste vers les sites déclarés par le module** — refusée en mode 100 % local | Le site investigué voit votre IP et la valeur recherchée |
| Installation / exécution d'un add-on (2.0, seulement quand vous la lancez) | Installation : PyPI ou la page de publication officielle de l'outil. Exécution : **là où va l'outil tiers** (indiqué sur sa carte) — refusée en mode 100 % local | Les sites contactés voient votre IP et la valeur recherchée |

La connexion est directe : chaque participant voit l'IP des autres, et tout détenteur du code
peut voir celle des membres dès le salon d'attente. La vérification de mise à jour est active
par défaut.

- Code de partage → identifiant de salon + clé sont dérivés **localement** (HKDF-SHA-256,
  contextes séparés) ; le code lui-même n'est jamais transmis.
- **Limite du code de partage.** Il a 60 bits d'entropie, et les noms de salle que voit le
  serveur de signalisation en sont dérivés par une fonction rapide (HKDF-SHA-256, sel
  public). Celui qui exploite un serveur de signalisation pourrait donc, en théorie,
  retrouver un code par recherche exhaustive : très coûteuse, mais à la portée d'un
  attaquant bien financé. Avec le code, il voit les adresses IP des membres dès le salon
  d'attente et, sur un tableau en accès « Ouvert », peut être admis par un membre en ligne.
  Préférez l'accès « Sur approbation » ou « Privé (verrouillé) », auto-hébergez le serveur
  de signalisation, régénérez le code s'il a pu fuiter et ne le traitez pas comme un secret
  durable. Détails : [`SECURITY.md`](SECURITY.md).
- Les tableaux sont chiffrés par un **secret de session aléatoire** *non dérivable du code*,
  scellé à chaque membre approuvé (ECDH P-256 → AES-GCM).
- Détails complets : [GUIDE.fr.md](./GUIDE.fr.md) · [DECISIONS.md](./DECISIONS.md).

### Mode 100 % local (réseaux fermés)

**Paramètres → Réseau** ne contacte **que** les adresses internes saisies — votre serveur de
signalisation, STUN/TURN internes optionnels. Adresse vide ou invalide → les tableaux
partagés restent **hors ligne**, *sans aucun repli silencieux* vers les serveurs publics. Un
récapitulatif en direct *« Ce que l'application contactera »*, calculé par la même fonction
que celle qui ouvre les vraies connexions, le prouve.

Depuis la **1.8.8**, la vérification de mise à jour reste **active** en mode local pour
qu'un poste ne s'enlise pas sur une version ancienne — GitHub Releases est alors le *seul*
service public contacté, aucune donnée de tableau n'y transite, et **décocher une case**
restaure une configuration entièrement close.

---

## 📥 Téléchargement & installation

Récupérez la dernière version dans **[Releases](../../releases)** :

| Fichier | Usage |
|---|---|
| `COSINT-Setup-x.y.z.exe` | Installeur Windows (menu Démarrer, désinstalleur, auto-update) |
| `COSINT-Portable-x.y.z.exe` | Windows portable — aucune installation |
| `COSINT-x.y.z-x86_64.AppImage` | Linux portable |
| `COSINT-x.y.z-amd64.deb` | Paquet Debian/Ubuntu |

### Lancer ce que vous avez téléchargé

**Windows**
- **Installeur** — lancez `COSINT-Setup-x.y.z.exe`, **choisissez votre langue** (français /
  anglais / polonais), choisissez un dossier, puis démarrez COSINT depuis le menu Démarrer
  (ou le raccourci bureau). Les mises à jour s'installent ensuite toutes seules.
- **Portable** — double-cliquez simplement `COSINT-Portable-x.y.z.exe` ; rien n'est installé.
- Pas encore signé : SmartScreen peut afficher *« Windows a protégé votre PC »* →
  **Informations complémentaires** → **Exécuter quand même** (au premier lancement).

**Linux**
- **AppImage** (portable, sans installation) — rendez-le exécutable, puis lancez-le :
  ```bash
  chmod +x COSINT-x.y.z-x86_64.AppImage
  ./COSINT-x.y.z-x86_64.AppImage
  ```
  En cas d'erreur `libfuse.so.2`, installez FUSE (`sudo apt install libfuse2`) ou lancez-le
  avec `--appimage-extract-and-run`.
- **Debian/Ubuntu** — installez avec apt (il tire les dépendances), puis lancez depuis le
  menu Applications ou la commande `cosint` :
  ```bash
  sudo apt install ./COSINT-x.y.z-amd64.deb
  cosint
  ```
  Pour désinstaller plus tard : `sudo apt remove cosint`. apt installe aussi les paquets
  recommandés `python3` et `python3-venv`, utiles seulement aux modules OSINT et aux add-ons.

**Plusieurs fenêtres** — relancer COSINT alors qu'il est déjà ouvert ouvre **une autre
fenêtre** de la même application (même profil, mêmes tableaux), pour garder plusieurs
tableaux côte à côte. **Fichier › Nouvelle fenêtre** (Ctrl+Maj+N) fait de même. Un tableau
est ouvert dans une seule fenêtre à la fois ; COSINT se ferme avec sa dernière fenêtre.

Vos données (tableaux, profil) vivent dans `%APPDATA%/COSINT` sous Windows et
`~/.config/COSINT` sous Linux — elles survivent aux mises à jour comme aux réinstallations.
Sous Windows, la désinstallation demande s'il faut aussi les supprimer (par défaut : non).

## 🖧 Auto-héberger la signalisation

Le seul serveur dont vous pouvez avoir besoin est un relais WebSocket d'environ 200 lignes
([`server/`](./server/README.md)) qui présente les pairs entre eux — il ne peut pas lire vos
tableaux.
Node 18+ :

```bash
cd server
npm install
PORT=4444 npm start        # → ws://votre-machine:4444
```

**Déploiement sur un réseau fermé ?** Suivez le guide complet, pas à pas :
[`docs/DEPLOY_LOCAL.fr.md`](docs/DEPLOY_LOCAL.fr.md) — service systemd, jeton
d'accès, règles de pare-feu **y compris IPv6**, marque d'organisation, vérification de bout
en bout, provisionnement des postes en un clic (`.cosint-org`), dépannage et exploitation
courante. Testé sur Ubuntu 24.04. Également en
[anglais](docs/DEPLOY_LOCAL.md) et en [polonais](docs/DEPLOY_LOCAL.pl.md).

## 🛠️ Compiler depuis les sources

Prérequis : Node.js ≥ 22.12, npm.

```bash
npm install
npm run dev          # développement (rechargement à chaud)
npm run typecheck    # vérifications TypeScript
npm test             # tests unitaires + intégration P2P (vitest)
npm run build:win    # installeur + portable Windows → release/
npm run build:linux  # AppImage + .deb → release/
```

Avec npm 12, les scripts d'installation d'`electron`, `esbuild` et `electron-winstaller` sont
approuvés dans `package.json` (`allowScripts`). Si `npm run dev` s'arrête sur
**`Error: Electron uninstall`**, le binaire d'Electron n'a jamais été téléchargé : lancez
`node node_modules/electron/install.js`, ou relancez `npm install`.

Les modules OSINT (facultatifs) demandent **Python 3.11 à 3.14**. Tests du moteur :
`cd cosint && python -m venv .venv && .venv/bin/pip install -e ".[dev]" && .venv/bin/python -m pytest`
(sous Windows : `.venv\Scripts\...`).

## 🧱 Pile technique

[Electron](https://www.electronjs.org/) · [React](https://react.dev/) ·
[React Flow](https://reactflow.dev/) · [Yjs](https://yjs.dev/) (CRDT) ·
[y-webrtc](https://github.com/yjs/y-webrtc) · y-indexeddb · Zustand · Vite · Vitest ·
Python 3.11 à 3.14 pour le moteur de modules OSINT ([`cosint/`](./cosint/README.md) : httpx, pydantic, phonenumbers, pytest)

## 🤝 Contribuer

Issues et PR bienvenues — l'interface est livrée en **français, anglais et polonais**
(`src/renderer/src/i18n/`) ; **une relecture des chaînes anglaises/polonaises** et de
**nouveaux dictionnaires de langue**, des traductions de la documentation et des retours
d'enquêtes réelles sont les bienvenus. Les décisions d'architecture sont consignées dans
[DECISIONS.md](./DECISIONS.md).

## 📄 Licence

[MIT](./LICENSE), sauf les données tierces listées dans [`THIRD_PARTY.md`](THIRD_PARTY.md) :
la liste de sites du module `username_sites` est sous licence Creative Commons
Attribution - Partage dans les Mêmes Conditions 4.0 (CC BY-SA 4.0), le plan de
numérotation français du module `phone_parse` sous Licence Ouverte (ARCEP), et le court
extrait de la Public Suffix List du module `rdap_domain` sous Mozilla Public License 2.0.
