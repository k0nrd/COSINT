# Add-ons OSINT — outils externes installés à la demande (COSINT 2.0)

Les **add-ons** permettent de lancer, depuis une entité du tableau, des **outils OSINT
open source reconnus** (Sherlock, Maigret, Holehe, subfinder…) et d'obtenir leurs résultats
sous forme d'**entités reliées**, exactement comme avec les [modules](MODULES.fr.md).

Ce guide couvre :

1. [Add-on ou module : quelle différence ?](#1-add-on-ou-module--quelle-différence-)
2. [Les 8 add-ons du catalogue](#2-les-8-add-ons-du-catalogue)
3. [Installer, mettre à jour, désinstaller](#3-installer-mettre-à-jour-désinstaller)
4. [Consentement et avertissement « intrusif »](#4-consentement-et-avertissement--intrusif-)
5. [Lancer un add-on (clic droit)](#5-lancer-un-add-on-clic-droit)
6. [Ce que deviennent les résultats](#6-ce-que-deviennent-les-résultats)
7. [Sécurité : ce qu'il faut savoir](#7-sécurité--ce-quil-faut-savoir)
8. [Pourquoi pas de commande personnalisée ?](#8-pourquoi-pas-de-commande-personnalisée-)
9. [Proposer un nouvel add-on](#9-proposer-un-nouvel-add-on)
10. [Dépannage](#10-dépannage)

---

## 1. Add-on ou module : quelle différence ?

| | Module (`cosint/`) | Add-on |
| --- | --- | --- |
| Qui l'écrit | COSINT (15 modules livrés) ou vous (onglet *Créer un module* du Market) | Un projet open source tiers (Sherlock, Maigret…) |
| Livré dans l'installeur | Oui (modules intégrés) | **Non** : téléchargé **à la demande**, sur votre poste, quand vous cliquez sur *Installer* |
| Où il tourne | Moteur Python `cosint` dans l'environnement géré `python-env/` | Son **propre** environnement isolé : un venv Python ou un binaire officiel vérifié, dans `addons/<id>/` |
| Réseau | Limité aux domaines déclarés par le module (`scope.domains`), `robots.txt` respecté, adresses privées refusées | **Celui de l'outil** : COSINT ne filtre pas les requêtes de l'outil. Le catalogue choisit des options sûres (sources passives, pas de connexion, pas de mot de passe) |
| Résultat | Rapport du moteur | Sortie de l'outil (CSV, JSON…) **convertie par un analyseur TypeScript** en résultats au même format que les modules |
| Lancement | Clic droit : un module, « Lancer le groupe » d'un pack, « Recherche de pseudo complète » (sur un pseudo), « Tous les modules compatibles », ou une sélection de plusieurs entités. Deux modules (recherche de pseudo multi-sites, recherche par nom) ne partent que si vous les choisissez : « Tous les modules compatibles » et « Lancer le groupe » ne les lancent pas | **Un clic explicite sur cet add-on uniquement**, jamais dans « Tous les modules compatibles », « Lancer le groupe » ou « Recherche de pseudo complète », ni sur une sélection |
| Ajouter le sien | Oui, depuis l'application | **Non** : liste fermée, compilée dans l'application (voir [§8](#8-pourquoi-pas-de-commande-personnalisée-)) |

En résumé : un module est un petit script encadré par le moteur COSINT ; un add-on est un
**outil complet d'un tiers**, que COSINT installe proprement, lance avec des options figées
et dont il relit la sortie.

**Dans le Market.** Les add-ons se gèrent dans le **Market** (bouton **Market** de la
barre d'outils ou de l'écran d'accueil, ou menu **Outils › Market…**), onglet **Catalogue**, à côté des modules,
avec une recherche et des filtres. C'est le seul endroit. Les add-ons y gardent leurs
propres règles : fenêtre de consentement, installation et blocage en mode
« 100 % local ». Le Market ajoute pour les modules treize modules facultatifs et l'import
d'un dossier ; un module importé est bien un **module**, pas un add-on, et la liste des
add-ons reste fermée ([§8](#8-pourquoi-pas-de-commande-personnalisée-)). Guide :
[MARKET.fr.md](MARKET.fr.md).

Le Catalogue range les modules et les add-ons par **pack** (« Pseudos et comptes »,
« Adresses e-mail »…) : chaque pack réunit ses modules et ses outils externes, et une
fiche n'y apparaît qu'une fois. Le bouton **Par pack…** de la barre du Catalogue ouvre
l'assistant « Choisir mes outils de recherche », qui propose les outils externes des packs
cochés. Aucun n'est coché d'office : chacun garde sa fenêtre de consentement, et ils
s'installent un à la fois. Avec les packs cochés d'office (« Pseudos et comptes »,
« Adresses e-mail », « Numéros de téléphone », « Domaines et sites web »), l'assistant en
propose 7 sur 8 ; ExifTool n'est proposé qu'avec le pack « Lieux, images et
cryptomonnaies ».

## 2. Les 8 add-ons du catalogue

La liste est **statique** : elle est définie dans `src/shared/addons/entries/<id>.ts` et
compilée dans l'application. La **version exacte** de chaque outil y est **épinglée** (avec
l'empreinte de son verrou pip ou de son binaire) et s'affiche sur la fiche de l'add-on dans le **Market** ;
elle n'est volontairement pas recopiée ici pour ne pas diverger.

| Add-on | Entités compatibles | Ce qu'il fait | Ce qu'il contacte | Licence | Risque | Installation |
| --- | --- | --- | --- | --- | --- | --- |
| **Maigret** | Nom d'utilisateur, Alias / pseudo, ID utilisateur | Cherche le pseudonyme sur les sites les plus fréquentés et extrait ce que les profils publient (nom, lieu, liens…) | ≈ 500 sites publics, directement depuis votre IP | MIT | Actif | pip (venv) |
| **Sherlock** | Nom d'utilisateur, Alias / pseudo, ID utilisateur | Vérifie l'existence d'un compte portant ce pseudonyme | ≈ 400 sites publics, directement depuis votre IP ; liste de sites **locale** (`--local`), jamais téléchargée au lancement | MIT | Actif | pip (venv) |
| **Holehe** | Adresse email | Indique sur quels sites un compte semble exister pour cette adresse | ≈ 120 sites, via leurs **formulaires d'inscription / connexion** | GPL-3.0 | ⚠️ **Intrusif** | pip (venv) |
| **subfinder** | Nom de domaine, Site web, URL | Liste les sous-domaines connus | Sources passives publiques **sans clé** (journaux Certificate Transparency, archives DNS…) ; le domaine visé n'est pas contacté | MIT | Passif | Binaire Go officiel |
| **dnstwist** | Nom de domaine, Site web, URL | Génère les domaines sosies (fautes de frappe, homoglyphes) et repère ceux qui sont enregistrés | Serveurs DNS uniquement ; ni le domaine visé ni les sosies ne sont contactés | Apache-2.0 | Passif | pip (venv) |
| **theHarvester** | Nom de domaine, Site web, URL | Recense e-mails, hôtes et sous-domaines publics | Sources passives publiques **sans clé** uniquement (crt.sh, HackerTarget…) | GPL-2.0 | Passif | Archive source GitHub épinglée (absent de PyPI), construite sur votre poste ; **Python 3.14** |
| **ExifTool** | Image (l'image **stockée** sur le tableau) ou **fichier original** (« Analyser un fichier… ») | Lit les métadonnées : appareil, dates, GPS, logiciel, auteur… | **Rien** : analyse locale d'une copie temporaire | Artistic / GPL (Perl) | Passif | Binaire officiel (Linux : lancé par `perl`) |
| **Instaloader** | Nom d'utilisateur, Compte / profil | Métadonnées d'un profil Instagram **public** (nom, biographie, lien externe, compteurs) | Instagram, **en anonyme** : jamais de connexion, de session ni de cookie ; aucune photo ni publication téléchargée | MIT | Actif | pip (venv) |

**Niveaux de risque** (pastille de couleur sur chaque carte) :

- **Passif** : interroge des sources publiques ou intermédiaires (DNS, journaux de
  certificats…), ou rien du tout ; la cible n'est pas contactée directement.
- **Actif** : contacte directement des sites tiers avec la valeur recherchée, depuis votre
  adresse IP. Ces sites peuvent journaliser la requête.
- **Intrusif** : utilise des mécanismes de compte (formulaires d'inscription ou de
  connexion). Le site peut le remarquer, le journaliser, voire le signaler. Consentement
  renforcé et confirmation à chaque lancement (voir [§4](#4-consentement-et-avertissement--intrusif-)).

**Notes légales par outil** — le texte complet s'affiche sur la carte avant toute installation :

- **Holehe** est lancé avec `-NP` : **aucun** module de récupération de mot de passe (qui
  enverrait un e-mail à la personne visée). Les indices de récupération renvoyés
  (`ex****@gmail.com`, `+33 6** ** ** 12`) sont **masqués** et ne deviennent **jamais**
  des entités : ils restent des champs « détail ». Selon votre cadre légal et votre mandat,
  soumettre l'adresse d'un tiers à des formulaires d'inscription peut être interdit.
- **Instaloader** : les conditions d'utilisation d'Instagram restreignent la collecte
  automatisée ; vérifiez votre cadre. Aucune option de connexion (`--login`,
  `--sessionfile`, cookies) n'est jamais passée, et l'outil ne voit aucune de vos sessions.
- **Sherlock / Maigret** : taux de faux positifs non négligeable (Sherlock surtout :
  confiance 50 % tant qu'un résultat n'est pas contre-vérifié). Sherlock est
  **contre-vérifié automatiquement** (voir §6) ; Maigret ne l'est pas. Dans tous les cas,
  vérifiez chaque profil à la main avant de vous en servir.
- **subfinder / theHarvester** : **aucune clé d'API** n'est utilisée, seules les sources
  gratuites et sans compte sont interrogées. Les services interrogés voient le domaine
  recherché. Pour theHarvester, COSINT écrit avant chaque exécution une configuration
  **fixe sans clé ni proxy** (`api-keys.yaml`, `proxies.yaml`) dans son dossier personnel :
  une configuration système éventuelle (`/etc/theHarvester` sous Linux,
  `C:\etc\theHarvester` sous Windows) est **ignorée**.
- **ExifTool** ne fait aucune requête. Une image recompressée (capture d'écran, image
  téléchargée depuis un réseau social) n'a souvent plus de métadonnées : un résultat vide
  est alors normal. C'est aussi le cas de **toute image du tableau**, réencodée à l'import :
  pour les métadonnées réelles, utilisez **Analyser un fichier…** (§5) sur le fichier
  original.

**Licences et redistribution.** COSINT (MIT) **ne redistribue aucun de ces outils** : ils ne
sont pas dans l'installeur. Ils sont téléchargés **sur votre poste**, à votre demande, depuis
leur source officielle (PyPI pour les outils Python, page de publication officielle pour les
binaires). C'est notamment le cas des outils sous **GPL** (Holehe, theHarvester,
ExifTool en double licence Artistic/GPL) : la licence MIT de COSINT n'en est pas affectée.
Chaque outil reste soumis à sa propre licence ; voir aussi [`THIRD_PARTY.md`](../THIRD_PARTY.md).

## 3. Installer, mettre à jour, désinstaller

Ouvrez le **Market** (bouton **Market** de la barre d'outils ou de l'écran d'accueil, ou
menu **Outils › Market…**) ; dans l'onglet **Catalogue**, le segment **Add-ons** ne montre
que les add-ons.
Une carte par add-on ; cliquez dessus pour ouvrir sa fiche : nom, version épinglée, licence,
risque, entités compatibles, ce qu'il contacte, taille approximative, lien vers le dépôt, et
la **notice complète**. Tous les boutons décrits ci-dessous sont sur cette fiche.

### Installer

1. Cliquez sur **Installer…**.
2. COSINT affiche une **fenêtre de consentement** de l'application (voir [§4](#4-consentement-et-avertissement--intrusif-)).
3. L'installation se déroule avec un **journal en direct** ; **Annuler** l'interrompt à tout
   moment.

Ce que fait COSINT, selon le type d'installation :

- **Outil Python (pip)** — Maigret, Sherlock, Holehe, dnstwist, Instaloader, theHarvester :
  1. il relit le **verrou** livré avec l'application (`resources/addons/locks/<id>.txt`) et
     vérifie que son empreinte SHA-256 est celle inscrite dans le catalogue ;
  2. il crée un **venv neuf, propre à l'add-on**, avec votre Python système (le même que
     celui des modules ; **Choisir Python…** dans l'onglet *Environnement* du Market s'applique aussi).
     Sous Debian / Ubuntu, le paquet `python3-venv` doit être installé
     (`sudo apt install python3-venv`) ;
  3. il installe avec `pip --require-hashes --no-deps --only-binary=:all:` : chaque paquet
     doit correspondre **exactement** à une empreinte du verrou, aucune dépendance n'est
     résolue en ligne, et aucun script d'installation (`setup.py`) des paquets du verrou
     n'est exécuté — **sauf pour les trois constructions depuis le code source ci-dessous
     (Holehe, `shodan`, theHarvester), dont les scripts de construction s'exécutent avec vos
     droits** ;
     - **exception : Holehe**. Holehe n'est publié que sous forme de code source (aucune
       roue). Ce **seul** paquet est construit sur votre poste depuis son archive source,
       elle aussi épinglée par empreinte (`--no-binary=holehe`) ; son outil de construction
       (setuptools) est lui-même épinglé dans le verrou et installé d'abord, puis la
       construction se fait sans isolation (`--no-build-isolation`) : rien n'est téléchargé
       hors du verrou. Holehe est ensuite lancé par un **lanceur fixe** de COSINT qui
       désactive sa mise à jour automatique (aucune requête vers PyPI à l'exécution) ;
     - **exception : theHarvester**. theHarvester n'est **pas publié sur PyPI** (le paquet
       PyPI homonyme est sans rapport et n'est jamais installé). COSINT télécharge, **avant
       tout le reste**, l'archive de l'étiquette GitHub épinglée (https, taille plafonnée,
       page HTML refusée) et vérifie son **empreinte SHA-256** : si elle diffère, rien n'est
       installé. Sa dépendance `shodan`, publiée seulement en code source, suit la même
       exception que Holehe (`--no-binary=shodan`). Après le verrou, l'archive est installée
       avec `pip --require-hashes --no-deps --no-index --no-build-isolation` (pip revérifie
       l'empreinte ; aucun index n'est consulté ; son outil de construction, flit-core, vient
       du verrou) ;
  4. il vérifie que la version installée est bien celle du catalogue.
- **Binaire officiel** — subfinder, ExifTool :
  1. il télécharge l'archive depuis une **URL de publication épinglée** (https uniquement,
     taille plafonnée) ;
  2. il vérifie son **empreinte SHA-256** contre celle du catalogue **avant** toute
     extraction ;
  3. il extrait l'archive en mémoire avec des contrôles stricts (pas de chemin `..` ou
     absolu, pas de lien symbolique, pas de fichier spécial, tailles plafonnées) ;
  4. il lance un court test hors ligne (ex. `-version`) quand le catalogue en prévoit un.

Tout se fait dans un dossier de préparation, qui n'est **mis en place qu'à la toute fin** :
une installation interrompue ou ratée ne laisse rien de cassé.

L'installation **télécharge** des fichiers : elle est **refusée en mode « 100 % local »**, et
passer en mode « 100 % local » interrompt une installation en cours.

### Où sont les fichiers

Dans le dossier de données de COSINT (`%APPDATA%/COSINT` sous Windows, `~/.config/COSINT`
sous Linux) :

```
addons/
├── consents.json          # consentements donnés (gérés par l'application)
└── <id>/
    ├── venv/  ou  bin/    # l'outil (venv Python ou binaire)
    ├── home/              # « dossier personnel » isolé de l'outil
    └── addon.json         # version installée, empreinte, date
```

### États d'une carte

| État | Signification | Bouton |
| --- | --- | --- |
| Non installé | Rien sur le poste | **Installer…** |
| Installé | Prêt ; la taille occupée est affichée | **Désinstaller** |
| Mise à jour requise | Une nouvelle version de COSINT épingle une autre version de l'outil ou un autre verrou | **Mettre à jour** (même procédure, l'ancienne version reste en place jusqu'au bout) |
| Installation endommagée | Fichiers manquants, `addon.json` illisible, ou interpréteur du venv disparu (Python système mis à jour ou désinstallé) | **Réparer** (réinstallation complète) |

Un add-on peut aussi être signalé **indisponible** (entrée non finalisée ; aucun add-on de cette version),
**non pris en charge sur ce système** (seuls Windows x64 et Linux x64 sont prévus) ou
**bloqué par le mode « 100 % local »**.

### Désinstaller

**Désinstaller** demande confirmation, puis supprime tout le dossier `addons/<id>/` (outil,
dossier personnel isolé, état) et **retire le consentement** : une réinstallation le
redemandera. La désinstallation est refusée pendant qu'une exécution de cet add-on est en
cours. Sous Windows, désinstaller COSINT en répondant « Oui » à « Supprimer également les
données locales » efface aussi tous les add-ons (ils sont dans `%APPDATA%\COSINT`).

## 4. Consentement et avertissement « intrusif »

- Le consentement est demandé par **une fenêtre de l'application elle-même** (processus
  principal), pas par la page : un contenu piégé dans un tableau ne peut ni le simuler ni le
  contourner. Le bouton par défaut est **Annuler**.
- La fenêtre reprend le nom, le dépôt, la licence, le niveau de risque, ce qui est contacté
  et la notice complète.
- Le consentement est enregistré dans `addons/consents.json`, lié à une **empreinte** de
  l'identifiant, de la version, du niveau de risque et de la notice. Si une mise à jour de
  COSINT change l'un d'eux, **le consentement est redemandé**.
- **Add-on intrusif (Holehe)** : avertissement renforcé, et la case
  « J'ai compris… » doit être **cochée** pour que le consentement soit accepté. Ensuite,
  **chaque lancement** affiche une confirmation rappelant l'adresse visée ; la case
  « Ne plus demander pendant cette session » vaut **12 heures au plus**, et jamais au-delà
  de la fermeture de COSINT. Cette confirmation est le seul rappel « adresse IP / VPN »
  d'Holehe (la fenêtre de rappel des autres recherches ne lui est pas montrée, pour ne pas
  en afficher deux de suite) : elle dit donc aussi qu'il faut un VPN qui couvre tout
  l'ordinateur et qu'un VPN masque l'adresse IP, pas la valeur recherchée.
- Vous pouvez retirer un consentement à tout moment (désinstaller le retire aussi).
- Pour tout add-on qui envoie des requêtes (tous sauf ExifTool), la fenêtre se termine par
  le rappel « Part de votre adresse IP… » ([§7](#7-sécurité--ce-quil-faut-savoir)). Ce
  rappel ne fait pas partie de la notice : l'ajouter n'a annulé aucun consentement déjà
  donné.

## 5. Lancer un add-on (clic droit)

**Clic droit sur une entité › Modules ▸** : le sous-menu **Outils externes ▸**, en dernier
au premier niveau, liste les add-ons du catalogue qui acceptent ce type d'entité, avec leur
niveau de risque et leur état. Un add-on prêt (installé, à jour, consenti) se lance d'un
clic ; pour un autre, le clic ouvre sa fiche dans le Market. Un add-on intrusif porte une
icône d'avertissement.

- La valeur recherchée est le **titre** de l'entité, contrôlée avant lancement : pseudonyme
  sans caractères spéciaux, adresse e-mail valide, nom de domaine nu (`exemple.fr`, sans
  `https://` ni chemin), identifiant Instagram (`@nom` ou `https://instagram.com/nom/`
  sont acceptés). Une valeur refusée donne « cible invalide ».
- **ExifTool** travaille sur l'**image elle-même** : l'application transmet les octets de
  l'image stockée sur le tableau (50 Mo au plus) ; le format est reconnu par son contenu
  (JPEG, PNG, GIF, WebP, TIFF, BMP, HEIC, AVIF). Le titre de l'entité n'est pas utilisé
  comme chemin. **Attention** : une image importée sur le tableau est **réencodée**
  (redimensionnée, WebP) et perd ses métadonnées ; si l'analyse ne trouve rien, un message
  le rappelle et oriente vers **Analyser un fichier…** ci-dessous.
- **Pseudo : add-on ou module ?** Le module livré `username_sites` cherche un pseudo sur
  151 sites en s'annonçant sous le nom de COSINT et en respectant `robots.txt`. Sherlock et
  Maigret couvrent bien plus de sites (dont ceux que le module laisse de côté), avec leurs
  propres méthodes et sans ces garde-fous : c'est l'outil d'une recherche plus large, à
  utiliser en connaissance de cause.
- **Un clic = un add-on = une cible.** Les add-ons ne sont **jamais** lancés par « Tous les
  modules compatibles », ni par « Lancer les modules sur la sélection », ni automatiquement.
- **Un seul add-on à la fois** sur le poste : chacun fait déjà des centaines de requêtes.
  Un second lancement est refusé (« occupé ») jusqu'à la fin du premier.
- Une pastille suit l'exécution (avec le journal de l'outil) ; elle est **annulable**. Chaque
  add-on a un délai maximal fixé dans le catalogue, **10 minutes au plus** (Maigret et
  subfinder sont les plus longs).
- Comme pour les modules, lancer un add-on demande le droit d'éditer le tableau, et c'est
  **refusé en mode « 100 % local »** ; passer dans ce mode arrête l'exécution en cours.

### ExifTool : « Analyser un fichier… » (fichier original)

Pour lire les **vraies** métadonnées (GPS, appareil, auteur d'un document…), analysez le
fichier **original**, sans l'importer :

- **Où** : bouton **Analyser un fichier…** sur la fiche ExifTool du **Market** (un tableau
  doit être ouvert en édition ; le Market se ferme et la fenêtre de choix s'ouvre), ou
  **clic droit sur une entité › Modules ▸ › Outils externes ▸ › ExifTool — analyser
  un fichier…**. ExifTool doit être installé et consenti (sinon le clic droit ouvre sa
  fiche dans le Market).
- **Le choix du fichier se fait dans une fenêtre système** ouverte par le processus
  principal : l'interface n'envoie que « ExifTool », jamais un chemin, et ne reçoit en
  retour que le **nom** du fichier (sans dossier). Formats : photos (JPEG, PNG, HEIC,
  TIFF, WebP, GIF, BMP, AVIF, RAW courants : DNG, CR2/CR3, NEF, ARW…, PSD, SVG), PDF,
  documents Office et OpenDocument (doc/docx, xls/xlsx, ppt/pptx, odt…), RTF, EPUB,
  vidéos et sons (MP4, MOV, M4V, 3GP, AVI, MKV, WMV, MP3, M4A, WAV, FLAC, OGG) ;
  **200 Mo au plus**.
- **Le fichier n'est jamais ajouté au tableau** : il pourrait contenir des coordonnées GPS
  qui seraient alors synchronisées chez tous les pairs. Seuls les **résultats** y sont
  écrits — sur l'entité visée (clic droit), sinon sur l'entité **seule sélectionnée**, sinon
  sur une nouvelle entité **Fichier** (*Forensique*) titrée du nom du fichier, créée au
  centre de la vue **après** le choix (annuler la fenêtre ne crée rien).
- **Copie temporaire** : le processus principal ouvre le fichier une fois, vérifie qu'il
  s'agit d'un fichier ordinaire de taille autorisée, puis le **copie** dans le dossier de
  travail de l'exécution sous un nom fixe (`input.<ext>`) ; c'est cette copie, passée après
  `--`, qu'ExifTool lit. Pourquoi une copie plutôt que le chemin d'origine : un nom
  commençant par `-`, un chemin très long ou non ASCII (mal géré par le Perl embarqué sous
  Windows) ne peuvent rien perturber ; le plafond de taille est réappliqué pendant la
  lecture (un fichier remplacé entre le choix et l'analyse ne passe pas) ; le dossier de
  l'utilisateur n'apparaît jamais dans la sortie ; l'original n'est ni ouvert en écriture
  ni modifié. La copie est supprimée dès la fin d'ExifTool (et balayée au démarrage suivant
  en cas de plantage).
- Mêmes règles que les autres exécutions : un add-on à la fois, refus en mode « 100 %
  local » (avant même d'ouvrir la fenêtre), annulable depuis la pastille.

## 6. Ce que deviennent les résultats

La sortie de l'outil est lue par un **analyseur TypeScript** propre à chaque add-on, qui la
convertit au format des modules. La suite est **identique** aux modules (voir
[MODULES.fr.md §3](MODULES.fr.md#3-ce-que-deviennent-les-résultats)) : entités reliées,
pas de doublon, au plus 60 nouvelles entités par recherche, un seul Ctrl+Z, synchronisation
chez les pairs, aucune image distante chargée par le tableau, seules les adresses `http(s)`
conservées. Seule exception : les photos de profil que donne Maigret, téléchargées après la
recherche comme celles des modules (voir [MODULES.fr.md §3](MODULES.fr.md#3-ce-que-deviennent-les-résultats)).

- **Beaucoup de résultats = une seule fiche.** Quand un outil trouve **plus de 6 résultats
  du même type** (Sherlock ou Maigret : des dizaines de comptes sur autant de sites),
  ils ne sont pas posés un par un : une **fiche de résultats**
  (« Sherlock — 42 comptes »), reliée à l'entité de départ, en porte la liste. **Ouvrir la
  liste** permet de chercher, trier, ouvrir les liens, puis **Sortir sur le tableau** les
  seules lignes qui vous intéressent — chacune devient alors la fiche qu'elle aurait été,
  avec ses détails (pour Maigret : nom, pseudo, lieu…). Relancer l'outil met la liste à
  jour sans rien retirer. Détail et limites :
  [MODULES.fr.md §3](MODULES.fr.md#3-ce-que-deviennent-les-résultats).
- Le tag des entités créées est `module:addon_<id>` (ex. `module:addon_sherlock`).
- **Sherlock / Maigret** : un *Compte / profil* par site trouvé ; Maigret ajoute ce que le
  profil publie (nom complet, pseudonyme, lieu, liens).
- **Sherlock — contre-vérification des résultats.** Sherlock dit « trouvé » sur des sites
  dont la détection est cassée (page d'erreur, page de blocage). Après chaque recherche,
  COSINT fait donc une seconde étape, visible dans l'indicateur d'exécution
  (« vérification des résultats… ») :
  - **Sherlock lui-même est relancé** (même outil installé, même consentement, mêmes
    règles de mode réseau, même exécution — COSINT n'envoie aucune requête de son côté),
    restreint par `--site` aux seuls sites qui ont répondu « trouvé », sur un **pseudonyme
    qui ne peut pas exister** (12 lettres tirées au hasard, jamais affiché ni enregistré) ;
  - un site qui « trouve » aussi ce pseudonyme impossible répond « trouvé » à n'importe
    quoi : son résultat devient **douteux** ;
  - un site qui trouve le vrai pseudonyme et pas l'impossible : **Confirmé** (le compte
    peut encore appartenir à un homonyme) ;
  - un site injoignable, bloqué ou en erreur au second passage (403, 429, erreur 5xx,
    pare-feu — même s'il répond « trouvé » sur cette page d'erreur), qui refuse la forme du
    pseudonyme, ou absent du second rapport : **non vérifié** ;
  - signal gratuit, sans requête de plus : un « trouvé » dont la réponse du premier
    passage était une **page « introuvable »** (404, 410…) est Douteux d'office et n'est
    pas revérifié. Si le premier passage a été **bloqué** (401, 403, 429, erreur 5xx…),
    le « trouvé » ne prouve rien, ni dans un sens ni dans l'autre : il reste Non vérifié,
    sans seconde requête vers un site qui vient de refuser la première.
  **Coût** : une requête de plus par site revérifié (au plus 150), plus les deux requêtes
  que Sherlock refait vers GitHub à chaque lancement (`api.github.com` : vérification de sa
  version ; `raw.githubusercontent.com` : liste des sites que ses auteurs savent en faux
  positif, retirés de la recherche) ; la seconde étape dure au plus 2 minutes. Retirer le
  consentement pendant la recherche annule la seconde étape. **Les résultats douteux ne deviennent jamais des fiches** : ils restent
  dans une fiche de résultats (même s'il n'y en a qu'un ou deux), d'où vous pouvez les
  sortir vous-même après les avoir jugés. Le verdict figure sur chaque ligne et, une fois
  la ligne sortie, dans le champ *État* de la fiche ; douteux et non vérifié s'affichent
  tous deux **À vérifier**, sans aucun pourcentage. **Annuler** pendant cette
  étape n'interrompt qu'elle : les résultats de la recherche sont livrés « non vérifiés »
  (de même si elle échoue ou dépasse son délai). Relancer l'outil rafraîchit les verdicts,
  sur les lignes comme sur les fiches que Sherlock a déjà créées (champ *État* ; une fiche
  que vous avez créée vous-même n'est jamais modifiée) ;
  une relance qui n'a rien pu vérifier garde le verdict déjà établi. Pour la désactiver :
  fiche de Sherlock dans le Market → décocher *Contre-vérifier automatiquement les
  résultats* (réglage local, actif par défaut). Limite à connaître : « Confirmé » prouve
  que le site distingue ce pseudonyme d'un pseudonyme inexistant, pas que le compte est
  celui de la personne recherchée. **Maigret** n'est pas contre-vérifié : son rapport ne
  liste que les comptes « trouvés » (un site en erreur et un site « introuvable » y sont
  indiscernables) et l'option de restriction par site n'a pas été vérifiée sur la version
  épinglée ; ses résultats n'affichent pas d'état.
- **Holehe** : chaque site où un compte semble exister devient un champ « détail »
  (`registered_on`) de l'entité e-mail (jamais une entité par site) ; les indices de
  récupération deviennent les champs `recovery_email_hint` et `recovery_phone_hint` (jamais
  des entités e-mail ou téléphone), un nom masqué le champ `name_hint`. **Exception** : quand
  un site renvoie un nom **en clair** (ex. Gravatar), ce nom devient une entité *Personne* et
  l'URL de profil publique une entité *Compte / profil*, liées à l'adresse.
  - **Sites qui limitent le débit** : beaucoup de sites répondent « trop de requêtes » (ou
    une réponse inattendue, un captcha, un module Holehe périmé : l'outil ne distingue pas)
    même quand tout fonctionne. Mesure réelle du 2026-12-10 : 78 sites sur 117, soit environ
    deux tiers. Le résultat est donc dit **« bloqué »** seulement quand **au moins 90 %** des
    sites ont limité le débit **et** qu'aucun compte n'a été trouvé : le message est alors
    « Holehe : bloqué par le site (trop de requêtes, réessayez plus tard) », sans « Aucun
    résultat ». Sans aucun compte trouvé, entre la moitié (exclue) et 90 % de sites limités,
    le résultat est « partiel » et « Aucun résultat » s'affiche ; sous la moitié,
    « Aucun résultat » seul. Dès qu'un compte est trouvé, le résultat n'est jamais
    « bloqué » : il est « partiel » quand plus de la moitié des sites ont limité le débit, et
    le message dit combien : « Holehe : résultat partiel (78 sites sur 117 limités) ».
  - **Limite connue** : un poste hors ligne (réseau coupé) donne aussi « bloqué (trop de
    requêtes) », car Holehe range une requête qui échoue parmi les sites limités. Vérifiez
    la connexion avant de conclure à un blocage.
- **subfinder / theHarvester / dnstwist** : sous-domaines et domaines sosies en *Nom de
  domaine*, adresses IP en *IP*, e-mails publics en *Adresse email* (theHarvester).
- **ExifTool** : coordonnées GPS en *Lieu* quand elles existent (avec la ville la plus
  proche, base hors ligne d'ExifTool) ; auteur déclaré en *Personne* ; marque, modèle,
  numéro de série, dates, logiciel, copyright… en champs « détail » de l'entité image (ou
  de l'entité *Fichier* / visée pour « Analyser un fichier… »).
- **Instaloader** : le profil Instagram, le nom affiché, le lien externe ; biographie et
  compteurs en champs « détail ».
- Une sortie illisible ou absente donne un résultat en **erreur** (« sortie invalide ») ; un
  outil qui s'arrête avec un code d'erreur mais a produit des résultats donne `degraded`.

## 7. Sécurité : ce qu'il faut savoir

- ⚠️ **Un add-on est du code tiers qui s'exécute avec vos droits d'utilisateur. Il n'y a
  pas de bac à sable.** COSINT garantit **quel** code est installé (versions et empreintes
  épinglées, vérifiées avant usage), pas ce que ce code fait. N'installez que les add-ons
  dont vous avez besoin.
- **Votre adresse IP et votre anonymat.** Toute recherche en ligne lancée depuis COSINT part de
  votre propre connexion : chaque site ou service interrogé voit votre adresse IP et peut
  l'enregistrer, avec la valeur recherchée. COSINT n'anonymise rien (ni proxy, ni Tor, ni VPN
  intégré). Pour une enquête sensible ou à risque, activez un VPN ou passez par un autre réseau
  **avant** de lancer la recherche ; un VPN masque votre adresse IP, pas la valeur recherchée.
  Il faut un VPN qui couvre tout l'ordinateur : une extension de navigateur ne protège pas
  COSINT, ni l'outil qu'il lance. Avant une recherche en ligne, un rappel peut s'afficher
  (détail ci-dessous). Les modules marqués « hors ligne » n'envoient rien. Le mode
  « 100 % local » bloque toutes les recherches.
- **Ce rappel et les add-ons.** Sept add-ons sur huit envoient des requêtes depuis votre
  adresse IP : Sherlock, Maigret, Instaloader, Holehe, subfinder, theHarvester et dnstwist
  (même « passifs », les trois derniers interrogent des services tiers). **ExifTool** est
  le seul qui n'envoie rien. Pour ces sept add-ons :
  - la fenêtre de consentement à l'installation se termine par la ligne « Part de votre
    adresse IP : chaque service interrogé peut l'enregistrer. Enquête sensible ou à
    risque : activez un VPN avant de lancer. COSINT n'anonymise rien. », reprise sur leur
    fiche du Market ;
  - au lancement, la même fenêtre de rappel que pour les modules s'ouvre (« Avant de
    lancer : votre adresse IP est visible »), au plus une fois toutes les 12 heures ; une
    recherche Sherlock ou Maigret suivie de sa contre-vérification ne la montre qu'une
    fois ;
  - **Holehe** fait exception : il garde sa propre confirmation à chaque lancement, à
    laquelle cette ligne est ajoutée ; la fenêtre de rappel commune ne s'ouvre pas en plus,
    pour ne jamais enchaîner deux fenêtres.
  « Ne plus afficher cet avertissement » se rétablit dans **Paramètres › Réseau**.
- **Le réseau est celui de l'outil.** Les garde-fous réseau des modules (domaines déclarés,
  `robots.txt`, refus des adresses privées) **ne s'appliquent pas** : l'outil fait ses
  propres requêtes, depuis votre adresse IP. La colonne « Ce qu'il contacte » et la notice
  disent ce qui est attendu ; le catalogue fixe des options prudentes (sources passives,
  pas de connexion, pas de récupération de mot de passe, liste de sites locale).
- **La signature est celle de l'outil.** Un add-on s'annonce avec le User-Agent de son
  propre outil, pas « cosint ». Exception : les photos de profil trouvées par Maigret sont
  téléchargées par COSINT, avec la signature COSINT, si ce téléchargement est activé.
- **Dossier personnel isolé** : chaque outil voit `addons/<id>/home` comme dossier
  personnel (`HOME`, `APPDATA`, `XDG_*`…) et un environnement réduit au minimum. Il ne lit
  donc ni vos clés d'API ni vos sessions ou cookies par défaut. Ce n'est **pas** un bac à
  sable : rien n'empêche un outil malveillant d'aller lire ailleurs.
- **theHarvester : dossier personnel neuf à chaque exécution.** theHarvester garde
  normalement dans son dossier personnel un historique de toutes les recherches et de tous
  les résultats (`stash.sqlite` : domaines, hôtes, IP, e-mails), jamais purgé. COSINT lui
  donne donc un dossier personnel **temporaire**, créé dans le dossier de travail de
  l'exécution et **supprimé avec lui** à la fin : rien ne reste sur le disque en dehors du
  tableau. Un dossier `addons/theharvester/home` laissé par une version antérieure est
  supprimé à l'exécution suivante. L'archive source téléchargée à l'installation est
  elle aussi supprimée dès que pip l'a installée.
- **Aucun chemin ni commande ne vient de l'interface** : l'interface envoie seulement
  « tel add-on, telle valeur » (ou les octets d'une image ; pour « Analyser un
  fichier… », l'id seul — le fichier est choisi dans une fenêtre système du processus
  principal). Le processus principal construit
  lui-même la ligne de commande à partir d'un **gabarit figé** du catalogue, sans shell, la
  valeur recherchée en argument séparé (après `--` quand l'outil le permet), dans un dossier
  temporaire neuf supprimé à la fin. Seuls les fichiers de sortie attendus sont lus, avec
  plafonds de taille.
- **Rien d'automatique** : ni à l'ouverture d'un tableau, ni quand un pair ajoute une entité.
  Les pairs reçoivent les résultats, pas la recherche, et ne peuvent rien installer chez vous.

Modèle de menace complet : [`SECURITY.md`](../SECURITY.md) ; décisions :
[`DECISIONS.md`](../DECISIONS.md), section v2.0.0 §6.

## 8. Pourquoi pas de commande personnalisée ?

COSINT ne permet **pas** d'ajouter « n'importe quel outil » ou une ligne de commande de son
choix, et c'est voulu :

1. **Ce serait une porte ouverte à l'exécution de code.** Aujourd'hui, un contenu piégé
   (tableau importé, pair malveillant, faille dans l'interface) peut au pire demander un
   add-on **connu**. Un formulaire « ajouter une commande » lui permettrait de faire lancer
   **n'importe quel programme**.
2. **Rien ne serait vérifié** : pas d'empreinte, pas de version épinglée, pas d'options
   contrôlées, pas d'analyseur pour transformer la sortie en résultats fiables.
3. **Il existe déjà deux façons d'étendre COSINT** : écrire un **module** (onglet *Créer un
   module* du Market, voir [MODULES.fr.md](MODULES.fr.md)), ou **proposer un add-on** au catalogue
   (section suivante), qui sera relu avant d'être livré à tous.

## 9. Proposer un nouvel add-on

Par une **pull request** sur le dépôt. Critères d'admission :

- outil **open source**, licence sur la liste admise (`ADDON_LICENSES` dans
  `src/shared/addonCatalog.ts`), maintenu de préférence ;
- utilisable **sans clé, sans compte, sans connexion** ; aucune option qui envoie quelque
  chose à la personne visée ou qui contourne une protection ;
- installable soit depuis **PyPI avec des roues** (wheels) pour Windows x64 et Linux x64,
  soit depuis un **binaire officiel** publié pour ces deux plateformes ;
- sortie exploitable par une machine (CSV, JSON, JSON Lines…).

La PR contient :

1. **L'entrée du catalogue** `src/shared/addons/entries/<id>.ts` (identifiant court en
   minuscules, `slug = addon_<id>`), ajoutée à `ADDON_CATALOG`, avec : version épinglée,
   dépôt, licence SPDX, niveau de risque, entités acceptées, gabarit `argv` (marqueurs
   `{target}`, `{outDir}`, `{inputFile}` **en éléments entiers** uniquement, `--` avant
   `{target}` si l'outil le permet), fichiers de sortie attendus avec plafonds, délai
   (≤ 600 s), `maxFindings`, et `contacts` + `notice` **en français, anglais et polonais**.
   Chaque option doit avoir été vérifiée sur la version épinglée.
2. **Pour un outil pip** : `addons/locks/<id>.in` (`<distribution>==<version>`) et le
   **verrou avec empreintes** `addons/locks/<id>.txt`, généré avec `uv pip compile
   --universal --generate-hashes` ; puis `lockSha256` calculé par
   `node addons/lock-sha256.mjs addons/locks/<id>.txt`. Procédure détaillée :
   [`addons/locks/README.md`](../addons/locks/README.md) (pour mettre à jour un verrou
   existant, il faut `--upgrade` : sans cette option, `uv` garde les versions déjà écrites).
   Prouvez l'installation avec
   `--require-hashes --no-deps --only-binary=:all:` sur Python 3.14 (et idéalement
   3.11–3.13). Si un paquet n'a réellement aucune roue, déclarez une exception
   **nominative** `sdist: { packages: ['<paquet>'], buildRequires: ['setuptools'] }` (backend
   de construction ajouté au verrou avec son empreinte, `python.maxExclusive` borné aux
   versions essayées) et expliquez-la dans `notes` ; le reste du verrou reste en roues seules.
3. **Pour un binaire** : URL de publication épinglée et **SHA-256 du fichier téléchargé**
   pour `win32-x64` et `linux-x64`, format d'archive, chemin exact de l'exécutable dans
   l'archive, plafonds de taille, et si possible une commande de test hors ligne
   (`smokeArgv`).
4. **L'analyseur** `src/shared/addons/parsers/<id>.ts`, enregistré dans
   `src/shared/addonParsers.ts` : fonction pure, qui **ne lève jamais**, n'utilise que les
   noms de champs de `FINDING_FIELD_TO_ENTITY_TYPE` pour créer des entités (sinon des noms
   de détail explicites), ne transforme jamais une donnée masquée en entité, et utilise les
   aides de `src/shared/addons/parseUtil.ts`.
5. **Les fixtures et les tests** : une vraie sortie de l'outil, tronquée et anonymisée,
   dans `tests/fixtures/addons/<id>/`, et `tests/addons/<id>.test.ts` avec des cas
   hostiles (URL `javascript:`, clé `__proto__`, ligne de 100 Ko, BOM/CRLF, fichier vide ou
   corrompu, `maxFindings` respecté).
6. **Les traductions éventuelles** : toute clé neuve va dans
   `src/renderer/src/i18n/parts/<lot>.ts` (exports `fr`, `en`, `pl`, mêmes clés), pas dans
   `fr.ts`, `en.ts` ou `pl.ts` ; et une ligne dans ce guide.

Avant d'ouvrir la PR :

```powershell
npx vitest run tests/addonCatalog.test.ts tests/addons/<id>.test.ts
npm run typecheck
```

## 10. Dépannage

| Message ou symptôme | Cause probable | Que faire |
| --- | --- | --- |
| « Mode 100 % local actif » | L'installation et l'exécution demandent le réseau | **Paramètres › Réseau** : repassez en mode normal. |
| « Python introuvable » / « trop ancien » / « trop récent » | Pas de Python système, ou version hors des bornes de l'add-on (add-ons Python : 3.11 à 3.14 ; theHarvester : 3.14). La ligne de détail donne la version trouvée et la plage acceptée (« Python 3.15.0 ≠ 3.11 – 3.14 ») | Installez Python depuis python.org (Windows : cochez *Add python.exe to PATH*), ou indiquez-le avec **Market › Environnement › Choisir Python…**, puis réessayez. |
| **Debian / Ubuntu** : « Python ne peut pas créer d'environnement virtuel » (`venv-missing`) | Le paquet `python3-venv` (module `ensurepip`) n'est pas installé : c'est un **prérequis** des add-ons Python sur ces distributions | `sudo apt install python3-venv` (ou le paquet versionné indiqué dans le détail, par exemple `python3.12-venv`), puis **Installer…** à nouveau. |
| Add-on marqué **Installation endommagée** après une mise à jour de Python, ou erreur « réinstallez cet add-on » au lancement | Le venv de l'add-on pointe vers un Python système qui a été mis à jour ou retiré | **Market** › fiche de l'add-on › **Réparer** (réinstallation complète avec le Python actuel). |
| theHarvester : « Python trop ancien » | theHarvester exige **Python 3.14** (construit depuis la source sur votre poste) | Installez Python 3.14 depuis python.org et choisissez-le avec **Market › Environnement › Choisir Python…**. |
| theHarvester : « empreinte non conforme » à l'installation | L'archive téléchargée depuis GitHub n'est pas celle épinglée (archive régénérée, proxy, blocage) | Ne contournez pas ce contrôle ; réessayez plus tard ou signalez-le. |
| « Aucune roue compatible » (`no-wheel`) | Votre version de Python est trop récente ou trop ancienne pour les paquets épinglés | Utilisez une version de Python prise en charge (3.11 à 3.14) ; signalez-le si le problème persiste avec 3.14. |
| « Empreinte du verrou invalide » (`lock-mismatch`, `lock-missing`) | Installation de COSINT modifiée ou incomplète | Réinstallez COSINT. |
| « Empreinte non conforme » (`hash-mismatch`) | Le fichier téléchargé n'est pas celui attendu (proxy qui réécrit, miroir corrompu, ou tentative de substitution) | Réessayez sur un autre réseau. **Ne contournez pas** ce contrôle ; signalez-le si cela persiste. |
| « Téléchargement impossible » / « trop volumineux » | Réseau, proxy d'entreprise, ou URL de publication retirée | Outils Python (pip) : vérifiez les variables `HTTP_PROXY` / `HTTPS_PROXY`. Outils binaires et archive de theHarvester : proxy du système. Réessayez plus tard. |
| « Archive refusée » (`unsafe-archive`) | L'archive contient un chemin, un lien ou une taille non admis | Ne pas contourner ; signalez-le. |
| « Chemin trop long » (`long-path`, Windows) | Un paquet dépasse 260 caractères de chemin | Activez les chemins longs de Windows (`LongPathsEnabled`), puis réessayez. |
| « Test après installation échoué » (`smoke-failed`) | Le binaire ne démarre pas sur ce poste | Antivirus qui bloque l'exécutable, ou dépendance système manquante (voir ExifTool ci-dessous). |
| **ExifTool sous Linux** : échec du test ou de l'exécution | La version Linux d'ExifTool est un script **Perl** | Installez Perl (`sudo apt install perl`, déjà présent sur la plupart des distributions), puis **Installer…** à nouveau (s'il était déjà installé : **Désinstaller**, puis **Installer…**). |
| ExifTool : « image non prise en charge » / « trop volumineuse » | Format non reconnu par son contenu, ou plus de 50 Mo | Convertissez en JPEG/PNG, ou réduisez l'image. |
| ExifTool ne trouve presque rien | Image recompressée (capture, réseau social) ou **image du tableau** (réencodée à l'import) : métadonnées retirées | Utilisez **Analyser un fichier…** sur le fichier original ; pour une capture ou une image de réseau social, c'est normal. |
| « Analyser un fichier… » : « type de fichier non pris en charge » / « trop volumineux » / « illisible » | Extension hors liste, plus de 200 Mo, dossier, fichier vide ou verrouillé | Choisissez un format de la liste (§5), réduisez le fichier, ou fermez le logiciel qui le verrouille. |
| **Instaloader** : erreur « 401 », « 429 », « Please wait a few minutes », ou « login required » | Instagram **limite le débit** des consultations anonymes par adresse IP, ou exige une connexion pour ce profil | Attendez (souvent plusieurs dizaines de minutes) et ne relancez pas en boucle. COSINT ne se connecte **jamais** : un profil privé ou réservé aux membres connectés reste inaccessible. |
| Holehe : beaucoup de sites « limités », ou « bloqué par le site (trop de requêtes…) » | Les sites ont limité le débit (rate limit). Environ deux tiers des sites le font même en fonctionnement normal ; « bloqué » n'est dit que si au moins 90 % des sites l'ont fait et qu'aucun compte n'a été trouvé. Un poste hors ligne donne aussi « bloqué » | Vérifiez que le poste est en ligne, puis réessayez plus tard. Ne relancez pas en boucle. |
| « Cible invalide » | Le titre de l'entité n'a pas le format attendu par l'add-on | Corrigez le titre : domaine nu, adresse e-mail valide, pseudonyme sans espace ni caractères spéciaux. |
| « Un add-on est déjà en cours » (`busy`) | Un seul add-on à la fois | Attendez la fin de l'exécution, ou annulez-la. |
| « Consentement requis » / « refusé » | Consentement absent, retiré, ou à redonner après une mise à jour | Relancez et acceptez la fenêtre de consentement (case à cocher pour Holehe). |
| « non installé » / « Mise à jour requise » au clic droit | L'add-on n'est pas (ou plus) à jour | Le clic ouvre la fiche de l'add-on dans le **Market** : **Installer…** / **Mettre à jour**. |
| Résultat en **erreur / délai dépassé** | L'outil a dépassé son délai (10 min au plus) | Réessayez ; Maigret et subfinder sont naturellement longs. |
| Résultat **sortie invalide** (`bad-output`) | L'outil n'a pas produit le fichier attendu (souvent : erreur réseau ou blocage) | Lisez le journal de l'exécution ; réessayez. |
| Antivirus qui bloque ou met en quarantaine | Certains antivirus signalent les outils OSINT | Vérifiez le fichier dans `addons/<id>/` ; à vous de décider d'autoriser l'outil. |
