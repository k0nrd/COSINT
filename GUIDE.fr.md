# COSINT — Tableau collaboratif OSINT en pair-à-pair

COSINT est une application de bureau Windows permettant à des enquêteurs OSINT de
travailler **ensemble, en temps réel, sans aucun serveur central**, sur un tableau de
recherche visuel (nœuds, connexions, images, commentaires) inspiré d'OSINT Tracker,
d'Obsidian Canvas et de Miro.

- Un utilisateur crée un tableau → l'application génère un **code de partage** unique.
- Il transmet ce code à un collègue équipé de COSINT.
- Le collègue entre le code → connexion **directe en P2P (WebRTC)** → les deux voient
  et modifient le même tableau en temps réel.
- Le tableau vit **en local** sur le poste de chaque participant. Aucune donnée n'est
  stockée sur un serveur.

## Fonctionnalités

### Prise en main (v1.8.8)

Un **parcours guidé** est proposé par un bouton *Tutoriel* discret sur l'écran d'accueil
(rejouable ensuite depuis **Paramètres → À propos**). En quelques étapes courtes, il fait
faire l'essentiel — créer un tableau, poser une entité, renseigner sa fiche, relier deux
entités, citer ses sources, lire la frise, chercher, ranger, partager, exporter — et
explique ce qu'est un module, ce qu'envoie une recherche et où passent vos données. Il
**désigne l'interface réelle** pendant que l'utilisateur la manipule : rien n'est simulé,
aucune interaction n'est bloquée, et l'on quitte à tout moment. Les étapes vivent dans
`src/renderer/src/lib/tutorialSteps.ts` ; chacune s'ancre à un élément via un attribut
`data-tut="…"` posé dans le composant correspondant (un test vérifie que toute ancre
déclarée existe bien dans le code de l'interface).

**Depuis la 2.0**, un second parcours aide à **choisir ses outils de recherche** : les
modules et les outils externes de ce poste (voir « Nouveautés v2.0 » plus bas).

- **Assistant « Choisir mes outils de recherche »** : il s'ouvre une seule fois, juste après
  la création du profil. Il compte **5 écrans** : bienvenue, packs de modules, moteur Python,
  outils externes, récapitulatif. En mode « 100 % local », il n'en garde que **3** :
  bienvenue, packs et récapitulatif. **Plus tard** (écrans 1 à 4) le referme sans rien
  annuler. **Aucune recherche ne part pendant l'assistant** : le moteur Python n'est préparé
  et un outil externe n'est installé que si vous le demandez, un outil à la fois, et chacun
  garde sa propre fenêtre de consentement. Fermer l'assistant n'arrête ni la préparation de
  Python ni une installation en cours.
- **Écran des packs** : chaque pack regroupe les modules d'un type d'élément. Quatre sont
  cochés d'office : *Pseudos et comptes*, *Adresses e-mail*, *Numéros de téléphone* et
  *Domaines et sites web*. Avec ces choix par défaut sur un poste neuf, rien n'est copié depuis
  le Market et aucun réglage ne change. « Tout cocher » ajoute les packs sauf *Personnes* et
  n'ajoute aucun module « à cocher vous-même » (voir « Market » plus bas).
  **« Choix par défaut »** revient aux quatre packs conseillés, sans module « à cocher ».
  Sur un poste déjà réglé, il **désactive** les modules des packs *Adresses IP*, *Entreprises
  et organisations* et *Lieux, images et cryptomonnaies*, ainsi que les modules « à cocher »
  actifs. **Rien n'est jamais désinstallé**, et le résumé des changements (modules à ajouter,
  à réactiver, à désactiver) est visible avant « Suivant ». **Décocher un pack décoche aussi
  ses modules « à cocher vous-même ».**
- **Outils externes** (écran 4) : ceux des packs cochés sont proposés, jamais cochés
  d'office. Avec les choix par défaut, sept sont proposés ; ExifTool ne l'est qu'avec le pack
  *Lieux, images et cryptomonnaies*.
- **Mise à jour depuis la 1.x** : rien ne s'ouvre seul. Une carte **« Nouveau en 2.0 »**
  apparaît sur l'accueil, avec trois boutons : *Choisir mes outils de recherche*,
  *Nouveautés 2.0* et *Masquer*.
- **Rouvrir l'assistant** : bouton **« Outils de recherche »** de l'accueil (une pastille y
  reste tant que les outils n'ont jamais été choisis), bouton **« Par pack… »** du Market, ou
  **Paramètres › À propos**.
- **Aide › Nouveautés 2.0** : une fenêtre de cinq lignes, avec les boutons « Revoir le
  tutoriel » et « Choisir mes outils de recherche ». Rien ne s'ouvre pour un visiteur, ni
  tant que les Paramètres ou la présentation du tutoriel sont ouverts.
- **Paramètres › À propos › Licences des logiciels tiers** : montre le fichier
  `THIRD_PARTY.md` livré avec l'application, sélectionné dans son dossier, même hors ligne.
  Il n'est jamais ouvert dans un programme. Ce fichier dit où se trouvent les autres
  licences : la plupart sont à côté de lui, celles d'Electron et de Chromium à côté de
  l'exécutable.

### Types de nœuds

- **Nœuds libres** : note texte (markdown simple), lien URL (ouverture uniquement dans
  le navigateur externe), image (collage Ctrl+V / glisser-déposer), note horodatée,
  groupe/zone. **Images robustes en P2P (v1.4)** : toute image est **recompressée** à
  l'import (WebP, ≤ 1600 px / ≤ 1,5 Mo pour le tableau, ≤ 256 px / ≤ 200 Ko pour les
  avatars ; refus poli au-delà) puis **transférée par morceaux** (« chunks » ≤ 48 Ko,
  adressés par hash) — ce qui empêche une grosse image de faire tomber la connexion
  WebRTC. L'image apparaît **progressivement** chez les pairs (barre de progression), et
  un transfert interrompu/corrompu affiche un état d'erreur « Réessayer » **sans jamais
  casser la session**. Les avatars ne transitent plus jamais par l'awareness (seulement
  leur hash).
- **Fiches entité** : **taxonomie de ~90 types** (v1.2) organisée en 8 catégories
  (Affaires, Cryptomonnaie, Forensique, Générique, Groupe, Internet, Localisation,
  Matériel), choisie via un sélecteur par catégories avec **barre de recherche**. Chaque
  type a une icône, une valeur principale, un champ notes et des champs personnalisés
  illimités. Les 8 fiches riches de la v1.1 (Personne, Entreprise, Domaine, Téléphone,
  Email, Adresse, Compte réseau social, Véhicule) conservent leurs champs détaillés. Une
  note texte peut être convertie en fiche entité. (Les types de catégorisation ne sont
  que des étiquettes de données, sans contenu opérationnel.)
- **Sources** (v1.1) : titre, URL, type, et note de fiabilité sur l'**échelle Amirauté**
  simplifiée (fiabilité A–F, crédibilité 1–6). Relier un élément à une source crée un
  lien automatique « source de » en pointillé. Un panneau « Sources » liste toutes les
  sources (tri, compteur d'éléments rattachés) et un export **Rapport des sources**
  (Markdown) est disponible. Dans ce rapport, les valeurs du tableau ne créent ni image ni
  lien : les adresses sont écrites comme du code (à copier-coller) et les caractères de
  direction cachés apparaissent sous la forme `‹U+202E›`.
- **Bloc de code (v1.6)** : nouvelle catégorie **« Code »** dans le sélecteur de
  création (aussi accessible au double-clic et dans la barre d'outils). Éditeur sur
  place avec **coloration syntaxique** (Prism.js — léger, hors-ligne), **numéros de
  ligne**, police monospace et **indentation préservée** (Tab = 2 espaces). Menu de
  langage **cherchable** (≥ 20 langages : JavaScript/TypeScript, JSX/TSX, Python, HTML,
  CSS, JSON, SQL, Bash, PHP, Java, C, C++, C#, Go, Rust, YAML, Markdown, texte brut),
  bouton **Copier le code**, bouton **plein écran** pour éditer un long extrait, titre
  optionnel (ex. nom de fichier). Thème sombre/clair cohérent avec l'app. Contenu,
  langage et titre **synchronisés en P2P**, inclus dans les exports JSON/PNG et dans la
  **recherche plein texte** (Ctrl+F). Le bloc se relie comme n'importe quel nœud.

### Collaboration & édition

- **Connexions** (§1) : au survol d'un nœud, des poignées apparaissent sur ses 4 côtés ;
  tirer d'une poignée vers un autre nœud crée le lien (relâcher dans le vide annule). Le
  lien sélectionné ouvre une **barre contextuelle** réglant en un geste : type de
  relation prédéfini (« associé à », « travaille pour », « transaction vers »…), label,
  style (plein / tirets / pointillés), extrémités (aucune / simple / double flèche),
  épaisseur (fin / normal / épais), tracé (courbe / droite / coudé) et couleur (palette
  rapide + sélecteur complet). Clic droit sur un lien → menu (modifier / inverser /
  supprimer / **tracé automatique**) ; Suppr supprime. Sélectionner un nœud met en avant
  ses liens et voisins directs et estompe le reste. Une **légende** repliable rappelle
  les styles et couleurs utilisés.
- **Routage manuel des liens (v1.6)** : on maîtrise par où passe chaque fil. Sur un lien
  sélectionné, des **poignées** apparaissent sur la courbe : **glisser** un point de
  passage pour déformer le tracé (torsion de la courbe), **clic droit** dessus pour le
  supprimer. On **ajoute** un point de passage par **double-clic** sur le lien (à
  l'endroit voulu) ou en tirant depuis le milieu d'un segment ; le fil suit l'ordre des
  points, de la source vers la cible. On choisit le **côté d'ancrage** de chaque
  extrémité (Auto / Haut / Bas / Gauche / Droite) dans le panneau Détails, ou en tirant
  l'extrémité sur une autre poignée du nœud. Le routage fonctionne avec les tracés
  **courbe** et **coudé**. Un bouton/menu **« Tracé automatique »** efface points et
  ancrages. Les points de passage sont en coordonnées **absolues** (ils restent en place
  quand un nœud relié est déplacé — le tracé ne « saute » pas) ; tout le routage est
  **synchronisé en P2P** et inclus dans les exports JSON/PNG.
- **Mode « Dessiner le tracé » (v1.7.1)** : le logiciel n'impose plus le côté par lequel
  un lien entre/sort des entités. Bouton ✏ sur la barre du lien (ou clic droit →
  *Dessiner le tracé*) : **1)** cliquer une **pastille** du nœud source pour choisir le
  côté de **départ** (haut/bas/gauche/droite — ou le nœud lui-même pour « auto »), **2)**
  cliquer sur le fond pour poser les **points du trajet** (clic droit = retirer le
  dernier, aperçu en pointillé animé), puis cliquer une pastille du nœud **cible** pour
  le côté d'**arrivée** (Entrée = arrivée auto, Échap = tout annuler — rien n'est écrit).
  Le tout s'applique en **une seule étape d'annulation** (Ctrl+Z restaure l'ancien
  tracé). Les côtés Départ/Arrivée sont aussi réglables directement dans la **barre du
  lien** (deux sélecteurs), sans passer par le panneau Détails.
- **Ergonomie zoom (v1.6)** : poignées de redimensionnement, de connexion, points de
  passage et badges de statut gardent une **taille écran à peu près constante quel que
  soit le zoom** (compensation par l'inverse du zoom, bornée), avec une zone de clic
  élargie — ils restent confortablement cliquables même très dézoomé.
- **Zones de texte auto-grandissantes (v1.6)** : partout où l'on saisit du texte
  multiligne (notes, descriptions, champs longs, commentaires, code), la zone s'agrandit
  en hauteur pour afficher tout le contenu pendant la saisie, jusqu'à une limite au-delà
  de laquelle un scroll apparaît.
- **Couleurs libres** (v1.1) : sélecteur complet (12 couleurs prédéfinies + historique
  + saisie hexadécimale) pour nœuds, liens, zones et profil. Filtres par tag, couleur
  exacte, **catégorie et type d'entité** (v1.2), recherche plein texte (Ctrl+F, indexe
  aussi les champs d'entité et les commentaires), mini-carte. Les tags restent des
  libellés neutres (sans couleur).
- Curseurs et sélections des collègues en direct, liste des connectés avec **avatars**
  (initiales / emoji / image), **rôle** et **statut** (disponible / occupé / absent),
  undo/redo **par utilisateur** (Ctrl+Z / Ctrl+Y).
- **Gestionnaire de raccourcis clavier (v1.6)** : une section **« Raccourcis clavier »**
  dans les Paramètres liste toutes les actions raccourciables, groupées par catégorie
  (Édition, Navigation, Création, Vue). Pour chacune : le raccourci actuel, un bouton
  pour le **réassigner** (on presse la nouvelle combinaison, capturée en direct), le
  **réinitialiser** ou le **supprimer**. **Détection de conflits** (prévient et propose
  de réassigner), possibilité d'**ajouter** un raccourci à une action qui n'en a pas,
  **import/export** d'un jeu de raccourcis (JSON), bouton **« Tout réinitialiser »** et
  filtre de recherche. Toute l'application lit ses raccourcis depuis cette
  configuration (centralisée, stockée localement par utilisateur).
- **Cycle de vie du partage (v1.4)** : un tableau **naît solo** (aucun code, aucune
  connexion réseau). Le menu *Partage* permet de **générer un code** (choix du mode
  d'accès), puis de **révoquer** (les participants sont déconnectés et conservent leur
  copie locale) ou **régénérer** un code (rotation du secret : les anciens détenteurs ne
  peuvent plus revenir) — voir la section dédiée.
- **Rôles et permissions (v1.4)** : **Admin** (créateur : règle l'accès, la limite, les
  rôles, exclut, transfère l'admin), **Éditeur** (par défaut : édite le contenu),
  **Visiteur** (lecture seule, UI d'édition masquée). Limite de participants **réglable de
  2 à 10** (défaut 5). Les rôles sont attachés à l'identité stable (pas au pseudo) et
  **appliqués aussi à la réception** (un client officiel refuse d'intégrer une
  modification d'un pair non autorisé).
- **Contrôle de compatibilité (v1.4)** : la version n'est comparée qu'à une **demande
  d'accès**, par le membre qui y répond. Quel que soit le mode d'accès, il refuse un
  demandeur dont la version est **plus ancienne que la sienne** (message « Version trop
  ancienne pour rejoindre ce tableau »), afin qu'un client ne comprenant pas les nouveaux
  formats (images en chunks, rôles, cycle de partage) ne dégrade pas le tableau. Un
  participant déjà admis qui rouvre le tableau n'est pas contrôlé, et un membre resté dans
  une ancienne version peut admettre un autre poste ancien : après une mise à jour,
  mettez à jour **tous** les participants.
- **Liens cliquables dans les entités (v1.4)** : les champs site web, profils sociaux,
  URL, archive, backlink, page/contenu (et tout champ ressemblant à une URL) sont des
  liens ouvrant le navigateur externe (icône de plateforme, clic droit → « Copier le
  lien ») ; un identifiant `@pseudo` construit automatiquement l'URL de la plateforme
  choisie. Email/téléphone : copie au clic.
- **Personnalisation visuelle des entités (v1.4)** : barre contextuelle à la sélection —
  bordure (style / épaisseur / couleur), fond (couleur + opacité + option transparente),
  taille du texte, réinitialisation, et **pipette de style** (copier/appliquer). Styles
  synchronisés en P2P et inclus aux exports JSON/PNG.
- **Ergonomie des entités (v1.4)** : suppression au clavier (**Suppr** / **Retour
  arrière**) et au clic droit (confirmation à partir de 3 éléments, annulable Ctrl+Z),
  retour à la ligne automatique, **champs à valeurs multiples** illimitées (bouton +/×).
  Par défaut, **tous les détails renseignés s'affichent** sur le nœud (qui **grandit en
  hauteur** pour tout montrer) ; l'**œil** permet d'en masquer et les champs affichés
  sont **réordonnables par glisser-déposer**. Tri du sélecteur d'entités (catégorie /
  alphabétique) avec sections **Récents** et **Favoris** épinglables.
- **Badges de statut (v1.5)** : un badge par élément (entité, nœud libre **et** lien) —
  *Confirmé* (vert), *Problème* (orange), *Faux positif* (noir), *Question* (bleu), *Stop*
  (rouge), *En attente* (sablier), ou *Aucun*. Pastille en coin de l'élément, réglable
  depuis la barre contextuelle ou le clic droit → *Statut*. **Filtre par badge** (avec
  compteur par statut) dans la barre de filtres ; statut inclus aux exports JSON/PNG/rapport.
- **Plateformes de comptes étendues (v1.5)** : le sélecteur de plateforme d'un profil
  couvre désormais ~38 plateformes (réseaux sociaux **et** comptes/fournisseurs : Google,
  Proton, Free, Orange, PayPal, Steam, Spotify…) avec construction automatique de l'URL et
  icône. Option **« Autre / personnalisé »** (nom + gabarit d'URL `{id}` + icône) mémorisée
  localement pour réutilisation. Sélecteur **cherchable** et groupé.
- **Zones améliorées (v1.5)** : nom de zone éditable (double-clic) et, en maintenant
  **Ctrl** pendant le déplacement d'une zone, tous les nœuds posés dessus se déplacent avec
  elle (déplacement groupé par recouvrement géométrique).
- **Mini-carte utile (v1.5)** : la mini-carte (bas-droite) affiche les nœuds **et** les
  liens à leurs couleurs, le cadre de la vue courante, et permet de cliquer/glisser pour se
  déplacer sur le tableau.
- **Diagnostic enrichi (v1.5)** : bouton **« Rafraîchir l'affichage »** (re-synchronise vue
  et document sans quitter l'app) et **journal de synchronisation** dans le panneau de
  diagnostic.
- **Contrôle d'accès** (v1.1) : chaque tableau partagé est *ouvert*, *sur approbation*
  (défaut) ou *privé* — voir la section dédiée ci-dessous.
- Traçabilité : chaque élément porte auteur + horodatages de création/modification ;
  fil de commentaires par nœud.
- Autosave continu en local (IndexedDB), export/import `.trace` (JSON complet, images
  incluses), export PNG haute résolution du canvas, export Markdown des sources.
- **Interface d'outil d'analyste** (v1.1) : thème sombre dense par défaut (thème clair
  disponible), design centralisé sur des *design tokens*, interface en français, anglais ou
  polonais (choix dans les Paramètres).

### Nouveautés v1.7

- **Import / export CSV** — voir la section dédiée ci-dessous.
- **Copier-coller natif du canvas (Ctrl+C / Ctrl+X / Ctrl+V)** : copiez/coupez une
  sélection (entités, nœuds, liens internes, zones, blocs de code, badges et styles inclus)
  et collez-la — à la position de la souris, avec un léger décalage par défaut. Fonctionne
  **entre tableaux différents** de l'application. Coller un **texte** externe crée la bonne
  brique (e-mail → entité « adresse e-mail », téléphone → entité « téléphone », URL → nœud
  lien, sinon note) ; coller une **image** crée un nœud image (pipeline de chunks v1.4).
  Quand le focus est dans un champ en cours d'édition, Ctrl+C/X/V agit sur le **texte**, pas
  sur les nœuds. Un import ou un collage s'annule d'un seul **Ctrl+Z**.
- **Recherche Ctrl+F fiabilisée** : insensible aux **accents** et à la casse par défaut,
  avec options *sensible à la casse*, *mot entier* et *filtre par catégorie d'entité*. Elle
  trouve aussi les **liens** (libellé et type de relation) ; résultats surlignés sur le
  canvas, navigation Entrée / Maj+Entrée avec compteur `3/12` et **centrage automatique** de
  la vue (y compris sur un lien).
- **Chronologie (frise)** : voir la section dédiée ci-dessous.

### Nouveautés v1.8

- **Entité « Événement » + datation** : un nouveau type d'entité **Événement** (icône
  calendrier). Dans le panneau **Détails**, le bloc **Datation de l'événement** permet de
  saisir soit une **date exacte** (avec l'heure si utile), soit une **fourchette** *au plus
  tôt → au plus tard* quand le moment précis est inconnu (fréquent en OSINT). La case
  « préciser l'heure » distingue une datation au jour près d'une datation horaire. Ces
  champs restent disponibles sur **n'importe quelle entité**, pas seulement « Événement ».
- **Types d'entité personnalisés (par tableau)** : dans le sélecteur d'entités, section
  **Personnalisés (ce tableau)** → **Nouveau type** : donnez un **nom**, une **icône**, une
  **couleur** et des **champs par défaut**. Le type est **synchronisé** avec tous les
  participants et **enregistré dans l'export `.trace`** — chaque affaire a donc ses propres
  types, en plus de la taxonomie intégrée. Supprimer un type **conserve** les entités
  existantes (affichées comme « type personnalisé supprimé »).
- **Frise des événements** : la Chronologie a désormais **deux onglets** (voir la section
  dédiée ci-dessous).
- **Export CSV à la carte** : choix des colonnes à l'export (voir la section Export CSV).

> **Compatibilité.** Le format de fichier `.trace` passe en **version 6**. Les fichiers plus
> anciens (v1 à v5) s'ouvrent normalement. En collaboration, tous les participants doivent
> être en **1.8.0 ou plus récent** pour rejoindre un tableau 1.8 (les versions antérieures
> ne comprennent pas les nouveaux champs).

### Nouveautés v1.9

- **Copier une image vers une autre application** : sélectionnez un nœud image (ou une
  image d'entité) puis **Ctrl+C**, ou **clic droit › Copier l'image** ; collez-la dans
  n'importe quel logiciel (dessin, traitement de texte, messagerie). **Clic droit ›
  Enregistrer l'image sous…** l'écrit en PNG sur le disque, et on peut aussi **glisser
  l'image hors du tableau** vers le bureau ou une autre fenêtre. Le message affiché reflète
  le résultat réel : COSINT écrit l'image **une seule fois** puis **relit le
  presse-papiers** pour vérifier (sous Windows, l'historique du presse-papiers Win+V peut le
  verrouiller un instant — COSINT réessaie). Recollée dans COSINT, l'image redevient le même
  nœud (titre, étiquettes, taille).
- **Ajouter des images à une entité** : panneau **Détails › Images › Ajouter des
  images…** (ou déposer des images dans la zone, ou cliquer la zone puis Ctrl+V), clic
  droit sur l'entité, bouton de la barre d'outils du nœud, ou simplement **déposer des
  fichiers image sur l'entité** dans le tableau. Jusqu'à **12 images** ; la première est la
  **couverture** affichée sur le nœud (badge **+N** s'il y en a d'autres). Un clic ouvre la
  **visionneuse** (← →, *Définir comme couverture*, copier, enregistrer) ; le panneau
  Détails permet de réordonner et de retirer.
- **Aperçu d'un document** : importez un fichier (glisser-déposer, trombone de la barre
  d'outils ou menu d'ajout, 25 Mo max). Un **PDF** affiche sa première page et son nombre
  de pages, un **fichier texte** un extrait ; **double-cliquez** le nœud pour ouvrir la
  visionneuse (← → pour les pages, + / − pour le zoom, Échap pour fermer). Sont aussi
  prévisualisés :
  - **Word, Excel, PowerPoint** (`.docx`, `.xlsx`, `.pptx`) : texte, tableaux, feuilles et
    diapositives ; les anciens `.doc`, `.xls`, `.ppt` sont lus au mieux (texte seul,
    signalé « approximatif ») ;
  - **LibreOffice / OpenOffice** (`.odt`, `.ods`, `.odp`, `.odg`) et **RTF** ; les fichiers
    **Apple iWork** (Pages, Numbers, Keynote) montrent leur miniature intégrée ;
  - **audio** (`.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a`…) : lecteur avec durée et tags
    (titre, artiste, album, pochette) ; **vidéo** (`.mp4`, `.webm`…) lue dans la
    visionneuse ;
  - **code et scripts** (`.bat`, `.ps1`, `.sh`, `.py`…) : affichés avec coloration
    syntaxique, **jamais exécutés** — un script reçu d'un pair ne peut rien lancer.

  Les autres fichiers ont une carte avec un bouton **Enregistrer**. L'aperçu est calculé
  sur votre poste : rien de plus n'est synchronisé. Un document trop gros ou malformé
  affiche simplement un aperçu tronqué ou la carte par défaut.
- **Préréglages de lien** : **Paramètres › Préréglages de lien › Nouveau préréglage** —
  nommez-le, cochez les réglages à reprendre (relation, y compris « Autre » en texte libre,
  libellé, couleur, épaisseur, style de trait, flèches, tracé, statut, côtés d'ancrage) et
  vérifiez l'aperçu. Plus rapide : réglez un lien à la main puis, dans sa barre d'outils,
  **Préréglage › Enregistrer comme préréglage…**. Pour **appliquer** : barre d'outils du lien
  › Préréglage, ou clic droit sur plusieurs liens sélectionnés ; juste après avoir relié deux
  entités, un choix propose « Automatique » et vos préréglages (↑ ↓ puis Entrée, Échap =
  automatique). Les préréglages sont propres au poste ; le style appliqué est visible de tous.

> **Compatibilité.** Le format `.trace` reste en **version 7** : un tableau 1.9 s'ouvre en
> 1.8.9, qui ignore simplement les galeries d'images. Un pair resté en 1.8.9 sur un tableau
> 1.9 (déjà membre, ou admis par un membre lui aussi ancien) voit les nœuds fichier comme des
> notes vides : mettez tous les postes à jour.

### Nouveautés v2.0 — Modules OSINT et rangement automatique

- **Préparer les modules (une fois par poste)** : installez **Python 3.11 à 3.14** (3.15
  n'est pas encore pris en charge ;
  [Python 3.14](https://www.python.org/downloads/latest/python3.14/)), puis ouvrez le
  **Market** (bouton de la barre d'outils, bouton **Market** de l'écran d'accueil, ou menu
  **Outils › Market…**) › onglet **Environnement** et cliquez sur **Préparer
  l'environnement Python**. Si Python manque ou ne convient pas, cet onglet propose de le
  télécharger. COSINT crée son propre environnement virtuel dans son dossier de données et
  y installe ses dépendances. Il faut le réseau pour cette étape, donc pas le mode
  « 100 % local ». L'état passe à *prêt* quand c'est fini. L'environnement retient le
  verrou (la liste figée des dépendances) qui l'a installé : quand une mise à jour de
  COSINT le change, l'état repasse à *à préparer*. **Recliquez** alors sur ce bouton (en
  général, seul ce qui a changé est téléchargé) ; tant que l'environnement n'est pas prêt,
  aucun module ne peut être lancé. L'assistant « Choisir mes outils de recherche » (voir
  « Prise en main ») propose la même préparation à son écran 3, sauf en mode « 100 % local ».
- **15 modules livrés**, sans clé d'API, sur des sources publiques et documentées, et sans
  jamais passer par un formulaire d'inscription, de connexion ou de mot de passe oublié :
  - *Nom d'utilisateur* : `mastodon_profile`, `github_profile`, `keybase_profile`,
    `devto_profile`, `bluesky_profile` (aussi sur *Compte / profil*), `username_sites`
    (« Recherche de pseudo multi-sites », voir ci-dessous) ;
  - *Adresse email* : `gravatar_profile` (seule l'empreinte SHA-256 de l'adresse est
    envoyée), `disposable_email` (liste hors ligne), `dns_records`, `email_footprint`
    (« Empreinte publique d'une adresse e-mail », voir ci-dessous) ;
  - *Nom de domaine*, *Site web*, *URL* : `dns_records`, `rdap_domain`,
    `wayback_snapshots`, `hibp_breach_catalog` (fuites connues de l'organisation, jamais
    par e-mail ; aussi sur une entité *Événement* nommée d'après une fuite),
    `disposable_email` ;
  - *Numéro de téléphone* : `phone_parse` (hors ligne ; pour la France, il ajoute
    l'attributaire d'origine de la tranche et sa catégorie d'usage, d'après l'ARCEP) ;
  - *Image* (titre = URL d'un avatar GitHub ou mastodon.social) : `avatar_owner_lookup`
    (lit l'identifiant du compte dans l'URL ; ce n'est pas une recherche d'image inversée).

  Deux de ces modules ont absorbé un ancien module du Market :
  - `dns_records` lit aussi, sur un **nom de domaine** qui existe, les enregistrements CAA,
    SOA, DNSSEC (DS), HTTPS, MTA-STS, TLS-RPT et BIMI, et le nom inverse de deux adresses au
    plus : **13 à 15 requêtes** au lieu de 6, en 40 secondes au plus. Une adresse e-mail
    n'envoie toujours que 3 requêtes sur son domaine, jamais les requêtes en plus ;
  - `github_profile` lit aussi, quand le profil existe, ses **comptes sociaux liés**. Cela
    coûte 2 requêtes sur les 60 que GitHub accepte par heure sans clé, soit **environ 30
    profils par heure** (ce quota est partagé avec `avatar_owner_lookup` et
    `email_footprint`). Les comptes « Enterprise Managed Users » (nom avec `_`) ne sont pas
    couverts.

  `dns_extra_records` et `github_social_accounts` ne sont donc plus au Market. Une copie déjà
  installée reste sur votre poste comme module personnel : elle fait double emploi, supprimez-la
  depuis le Market.

  Tableau complet (source, résultats, réseau, quotas) :
  **[docs/MODULES.fr.md](docs/MODULES.fr.md#les-15-modules-livrés)**.
- **Recherches à partir d'une seule valeur : ce qu'elles trouvent, ce qu'elles ne trouvent
  pas.**
  - **Un pseudo** (`username_sites`) : COSINT demande à **151 sites publics** si un compte
    de ce nom existe. Au-delà de 6 comptes trouvés, ils sont réunis dans une fiche de
    résultats (site, lien, catégorie, état et, quand la page le permet, un aperçu du
    profil) ; sinon, une fiche par compte. *Un résultat est une
    piste, pas une preuve* : quelqu'un utilise ce nom sur
    ce site, ce n'est pas forcément la même personne. *Une absence ne prouve rien* : un
    site qui refuse les robots ou n'a pas répondu est compté « sans réponse claire » dans
    la ligne datée qui résume la recherche. Il y a moins de sites que dans Sherlock
    ou Maigret, exprès : COSINT s'annonce sous son vrai nom, respecte `robots.txt` et ne
    se déguise pas en navigateur ; Instagram, Facebook, Reddit ou X n'y sont pas. Les
    sites pour adultes, de rencontres, de santé et politiques ne sont jamais interrogés.
    **Vous le lancez vous-même** (clic droit › Modules ▸ › *Pseudos et comptes* ▸ ›
    *Recherche de pseudo multi-sites*) : il n'est jamais dans « Tous les modules
    compatibles », une seule recherche tourne à la fois, et une confirmation est demandée
    au-delà de 5 fiches.
    Sur un pseudo ou un alias, **Recherche de pseudo complète** (en tête du même menu) y
    ajoute les profils GitHub, Keybase, DEV, Bluesky et Mastodon en un seul lancement
    (110 secondes au plus). Le nombre de sites ou services est calculé (156 aujourd'hui) et
    la confirmation le rappelle. Le plafond de 500 résultats vaut pour toute la recherche :
    s'il est atteint, ce qui manque est compté et annoncé, jamais perdu en silence.
    La recherche multi-sites seule prend 10 à 20 secondes (mesuré deux fois ; 54 secondes
    au plus). Une recherche envoie plusieurs centaines de requêtes depuis votre adresse IP :
    votre réseau peut le remarquer. Lors d'essais réels de la recherche complète (10/12/2026,
    depuis un VPN, sur un pseudo courant, deux passages), 156 sites ou services ont été
    contactés en 23 secondes environ (passage fait dans l'application) : selon le passage,
    140 à 141 des 151 sites ont répondu clairement ; 7 comptes ont été trouvés et 2 photos
    de profil. Les autres sont comptés « sans réponse claire » (6 sont protégés par Cloudflare
    ou un captcha) ; l'application n'en nomme aucun, seul leur nombre est donné.
  - **Une adresse e-mail** (`email_footprint`) : ce que son titulaire a **publié
    lui-même** — avatar Libravatar, compte GitHub qui affiche l'adresse — et le type
    d'adresse (webmail, domaine propre, alias, adresse de fonction). Il ne dit **pas**
    sur quels sites un compte existe, ni si la boîte existe, ni si elle a fuité ; pour
    beaucoup d'adresses privées il répond « rien de publié ». La seule façon d'interroger
    cent sites sur une adresse passe par
    leurs formulaires d'inscription ou de mot de passe oublié, ce qui peut alerter la
    personne : cela reste dans l'add-on Holehe, signalé comme intrusif.
  - **Un numéro de téléphone** (`phone_parse`, **rien n'est envoyé**) : pays, type de
    ligne, formats, opérateur auquel la tranche a été attribuée à l'origine et, en France,
    catégorie donnée par le régulateur (par exemple « tranche réservée aux systèmes
    d'appels automatisés »). Il ne dit **pas** à qui est le numéro, ni l'opérateur actuel
    après une portabilité, ni s'il existe un compte WhatsApp, Telegram ou Signal : rien
    de légal et de gratuit ne le donne.
  - **Le nom d'une personne** (`person_name_search`, module du Market à installer) : une
    liste de **candidats** tirée de huit sources publiques, dans une fiche de résultats à
    part. Voir le Market plus bas.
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
  - **Exporter la liste** (éditeurs seulement) : en pied de fenêtre, **Exporter en CSV** et
    **Exporter en Markdown** écrivent **toute la liste**, quels que soient les filtres, avec
    l'état de chaque ligne (« Sur le tableau » ou « Disponible »). L'adresse des photos
    n'est jamais écrite. Le CSV neutralise les formules ; le Markdown écrit les adresses
    comme du code, sans image ni lien cliquable.
  - **Relancer** le même outil sur la même entité **met à jour** cette fiche (lignes nouvelles
    ajoutées, aucune ligne retirée, lignes déjà sorties toujours marquées) ; ensuite tout
    nouveau résultat de ce type y va, même en petit nombre.
  - Au plus 6 résultats d'un même module et d'un même type, ou un résultat sûr isolé
    (`github_profile` : profil, nom, avatar, site), restent des fiches ordinaires. La
    décision se prend **par module** et par type.
  - La liste est limitée à **500 lignes** ; ce qui manque (limite de la liste, résultats non
    transmis par l'outil, recherche interrompue) est écrit en bas de la liste et signalé sur
    la fiche. Le plafond de 60 entités par recherche ne concerne que les fiches ordinaires.
  - Synchronisée, annulable (**un Ctrl+Z** par recherche et par sortie), conservée dans les
    exports `.trace`. Un **visiteur** consulte la liste et ouvre les liens, sans rien sortir.
  - Limites : les lignes **non sorties** n'apparaissent ni dans l'export CSV du tableau, ni dans la
    Chronologie (une fuite listée n'y figure qu'une fois sortie), ni dans les filtres par
    type. La fiche est une entité de type *Autre*. Un pair resté en **v1.9.x** voit cette
    fiche sans sa liste ; il peut la déplacer ou la renommer sans rien perdre, mais s'il la
    duplique ou exporte le tableau, sa copie n'a pas la liste.
  - En collaboration : si deux personnes sortent **la même ligne** alors que l'une d'elles
    est hors ligne (ou pas encore synchronisée), une seule fiche est gardée à la reconnexion,
    et ce peut être la plus récente : ce qui avait été ajouté entre-temps sur l'autre (titre,
    champs, images) est alors perdu. Connectés, le cas ne se présente pas : la ligne passe
    à **Déjà sur le tableau** chez tout le monde dès qu'elle est sortie.
- **Aperçu des profils** : `username_sites` relève, **dans la page de profil qu'il a déjà
  téléchargée** pour savoir si le compte existe, le **nom affiché**, la **présentation** et
  l'**adresse de la photo** du profil (balises `og:`, `twitter:`, `<title>` et
  `description` de l'en-tête de la page). Il n'envoie **aucune requête de plus**. Il écarte
  ce qui ne décrit pas la personne : les valeurs que le site affiche aussi pour un pseudo
  inventé (page de contre-vérification), le seul nom du site, un nom égal au pseudo.
  Environ un site sur trois vérifie un compte par une adresse d'API et non par la page de
  profil : ces sites ne donnent pas d'aperçu, la carte le dit (« Le site ne donne pas
  d'aperçu du profil. »). Maigret donne aussi un nom, une présentation et une photo, tirés
  de son propre rapport ; Sherlock n'en donne pas.
- **Fiche de compte** : une fiche créée à partir d'un compte, directement ou en la sortant
  de la liste, porte le **nom affiché** comme titre, ou « Reddit — @god » sans lui. Ses
  champs sont, dans cet ordre, *Plateforme*, *Pseudo*, *Lien*, *Bio* et *État* (seulement
  quand l'outil a contre-vérifié le compte) ; ni *Source* ni *Confiance*. Sur le tableau,
  la ligne « @pseudo » apparaît sous le titre (sauf s'il le contient déjà), la
  présentation forme un paragraphe de trois lignes au plus, le lien est raccourci et l'état
  est une pastille de couleur. Une fiche de compte sans photo montre son icône dans un
  rond en pointillés. Sans aperçu, la fiche « Reddit — @god » ne montre que *Lien* et
  *État* : *Plateforme* et *Pseudo* redisent le titre, ils restent dans le panneau
  Détails.
- **Synthèse de la recherche** : la ligne datée d'un module (« 2026-11-22 14:02 UTC —
  134 sites vérifiés sur 151 · 9 trouvés… ») s'affiche en tête de la fenêtre de résultats.
  Quand les résultats ne sont pas rangés dans une fiche de résultats (6 comptes ou moins,
  ou aucun), elle est écrite sur la fiche de départ dans **un seul** champ « Synthèse —
  {module} », mis à jour à chaque recherche.
- **Photos de profil** : après la recherche, COSINT télécharge les photos trouvées
  (recherche de pseudo et Maigret) et les range **dans le tableau** : elles sont partagées
  avec vos collaborateurs et gardées dans les exports `.trace`. Une photo carrée devient
  la **photo de profil** de la fiche, une photo large sa **bannière** ; la fenêtre de
  résultats et la fiche de résultats les montrent aussi. Les images génériques d'un site
  (avatar par défaut, image « invité ») ne sont ni demandées ni montrées.
  - **Retirer une photo** : celle d'une fiche se retire par le menu de l'image (« Retirer
    l'image ») ; celles des lignes d'une liste n'ont pas de commande de retrait et partent
    avec la fiche de résultats. Les octets déjà téléchargés **restent** dans le fichier du
    tableau (aucun nettoyage), chez vous comme chez vos collaborateurs, même après un
    retrait ou une annulation ; un export `.trace` ne contient que les photos encore
    utilisées.
  - **Repartir sans les photos.** COSINT ne nettoie pas les fichiers d'un tableau. Pour
    obtenir un tableau qui ne les contient plus :
    1. supprimez les fiches de résultats qui les portent, et retirez l'image des fiches qui
       ont reçu une photo (menu de l'image › « Retirer l'image »), copies comprises ;
    2. exportez le tableau en `.trace` : seuls les fichiers encore utilisés y sont écrits.
       Faites-le sur un poste où toutes les images et tous les fichiers à garder
       s'affichent : un contenu pas encore reçu manquerait dans le fichier ;
    3. sur **chaque poste** qui a ce tableau, faites « Supprimer de ce poste » sur l'accueil
       (fermez-le d'abord dans les autres fenêtres) ;
    4. importez le `.trace` : c'est un nouveau tableau, local, dont vous êtes l'admin ;
    5. partagez-le au besoin : nouveau code, rôles à redonner.

    Limites : un seul poste qui garde l'ancienne copie, ou un ancien export `.trace`, garde
    les photos. COSINT ne garantit pas l'effacement physique sur le disque.
  - Elles sont téléchargées **depuis votre adresse IP**, à l'adresse donnée par chaque
    page de profil (n'importe quel serveur, souvent hors du site). Pour l'éviter :
    **Paramètres › Réseau › Télécharger les photos de profil
    trouvées** (activé par défaut, commun à toutes les fenêtres). Décoché, aucune photo
    n'est demandée et les fiches montrent des initiales ; le décocher pendant un
    téléchargement l'arrête.
  - Jamais en mode « 100 % local », jamais pour un visiteur. Fermer le tableau arrête les
    téléchargements en cours.
  - Protections : seulement les adresses lues par COSINT dans le rapport de **cette**
    recherche (un pair ne peut rien faire télécharger), `https` seulement, adresses
    publiques seulement, 5 secondes et 512 Kio par photo, 80 photos par recherche, aucun
    cookie. Les octets sont décodés et réencodés dans la fenêtre, isolée, avant d'être
    rangés. Détail : [SECURITY.md](SECURITY.md).
  - Une photo qui échoue n'est pas retentée : la fiche garde ses initiales.
- **Trois formats d'image** : clic droit sur une image d'une fiche (ou sur une vignette du
  panneau Détails) › **Afficher comme** :
  - **Photo de profil** : ronde, à la place de l'icône à côté du titre ;
  - **Bannière** : bandeau en haut de la fiche ;
  - **Image dans la fiche** : comme avant.

  Une photo de profil et une bannière au plus par fiche : en choisir une autre remet la
  précédente dans la fiche. « Couverture » désigne la première image affichée dans la
  fiche. Le même menu propose **Ouvrir l'image**, **Copier l'image**, **Enregistrer l'image
  sous…** et **Retirer l'image** ; un visiteur n'a que les trois premiers. Au clavier :
  Maj+F10 ou la touche Menu quand l'image a le focus (touche Tab). Un pair resté en v1.9.2 remet les
  images en « Image dans la fiche » s'il modifie la galerie.
- **Annuler** : les photos forment une étape à part. Le premier Ctrl+Z retire les photos,
  le suivant la recherche. Un changement de format d'image est aussi une étape. Les photos
  peuvent arriver jusqu'à une centaine de secondes après la recherche : si vous modifiez
  quelque chose entre-temps, le Ctrl+Z suivant retire d'abord les photos, pas votre
  modification. Si vous annulez la recherche puis la rétablissez avant l'arrivée des
  photos, les photos sont abandonnées.
- **Clavier dans les fenêtres** : toutes les fenêtres de dialogue gardent la touche Tab à
  l'intérieur et rendent le focus au bouton qui les a ouvertes quand elles se ferment. La
  visionneuse d'images fait de même.
- **Lancer une recherche** : **clic droit sur une entité › Modules ▸** puis choisissez un
  module. C'est la façon de lancer une recherche ; depuis le Market, seul **Analyser un
  fichier…** (ExifTool, sans réseau) lance un outil.
  Seuls les modules qui acceptent le type de l'entité sont proposés :
  - *Nom d'utilisateur*, *Alias / pseudo*, *ID utilisateur* → modules « username » ;
  - *Adresse email* → « email » ;
  - *Nom de domaine*, *Site web*, *URL* → « domain » ;
  - *Numéro de téléphone* → « phone » ;
  - *Compte / profil* → « social » ;
  - *Image* → « image » ;
  - *Événement* (titre = nom d'une fuite, ex. `Adobe`) → « breach ».

  Le menu **Modules ▸** compte six entrées au plus au premier niveau, dans cet ordre :
  - **Recherche de pseudo complète** (sur un pseudo ou un alias seulement) ;
  - **Tous les modules compatibles** (jamais un module à demande explicite) ;
  - un sous-menu **par pack** (*Pseudos et comptes*, *Adresses e-mail*…), avec **Lancer le
    groupe** puis les modules un par un. « Lancer le groupe » ne lance jamais un outil
    externe ni un module à demande explicite (recherche multi-sites, recherche par nom). Un
    pack qui n'offre qu'un seul module pour cette entité est aplati : son module apparaît
    directement ;
  - **Autres modules ▸** : les modules personnels, ou hors des packs ;
  - **Outils externes ▸** (les add-ons).

  Au clavier : Flèche droite ou Entrée ouvre un sous-menu, les flèches, Début et Fin
  naviguent, Échap ou Flèche gauche remonte d'un niveau. Le nom d'un module suit la langue de
  l'interface (français, anglais ou polonais), sauf pour un module personnel.

  La valeur recherchée est le **titre** de l'entité. Les résultats arrivent en **entités
  reliées** autour d'elle (profil, identifiant, nom affiché, autres adresses), avec un champ
  *Source* (un champ *Lien* sur une fiche de compte) et, quand l'outil a contre-vérifié le
  résultat, un champ *État* (*Confirmé* ou *À vérifier* ; aucun pourcentage de confiance).
  Une entité déjà présente sur le tableau est reliée, pas dupliquée. Tout est synchronisé
  chez les pairs, et **un Ctrl+Z** retire l'ensemble.

  **Messages de fin de recherche.** Quand un site **bloque** un module (trop de requêtes,
  captcha, protection Cloudflare, accès refusé, `robots.txt`, compte exigé) et que rien n'est
  trouvé, seul le message « *module* : bloqué par le site (*raison*) pour « *valeur* » »
  s'affiche, sans « Aucun résultat » : on ne sait pas s'il y avait des résultats. Un module qui
  répond « vide » sans blocage dit toujours « Aucun résultat pour … ». Au-delà de trois
  messages de problème, « Aucun résultat » peut rester affiché.

  **Holehe** : quand au moins **90 %** des sites répondent « trop de requêtes » et qu'aucun
  compte n'est trouvé, le résultat est « bloqué par le site (trop de requêtes…) », sans
  « Aucun résultat ». En fonctionnement normal, environ deux tiers des sites sont déjà
  « limités » (mesuré le 10/12/2026 : 78 sur 117, soit 66,7 %, sans simple erreur) : le seuil
  est loin. Limite : un poste hors ligne donne aussi « bloqué (trop de requêtes) ». Avec au
  moins un compte trouvé, le résultat n'est jamais « bloqué ».
- **Journal des recherches** : chaque recherche lancée depuis le tableau (module, add-on ou
  « Analyser un fichier… ») y est inscrite : qui, quand, la valeur cherchée et les outils
  utilisés. C'est un journal de travail, **indicatif, non probant** : les heures sont celles du
  poste de chaque membre.
  - **Où le trouver** : bouton **« Journal des recherches »** (icône de parchemin) de la
    **barre du haut**, dans les deux vues (tableau et Chronologie), et lien « Journal » de
    l'indicateur des recherches en cours. Éditeurs et admin seulement : un visiteur n'a ni le
    bouton, ni le lien, ni le panneau, ni la case du `.trace` (voir plus bas).
  - **Le panneau** : une ligne par recherche, la plus récente en premier, 200 à la fois
    (« Afficher la suite »). Elle montre la date, l'opérateur, la valeur cherchée et le type
    de sa fiche de départ (IP, Entreprise… ; les anciennes entrées gardent le genre du
    module), les outils (dépliables : nom, version, état, raison, « N lignes trouvées »), le
    résultat (Trouvé, Aucun résultat, Partiel, Bloqué, Erreur ou Annulé) avec le nombre de
    **lignes trouvées par les outils**, les fiches ajoutées et la durée. Ce nombre compte les
    lignes avant tri et fusion : il peut différer des fiches ajoutées que donne le message de
    fin de recherche (exemple : 13 lignes trouvées, 3 fiches ajoutées).
    Marques : « Fichier analysé », « Importée » et « En conflit » (plusieurs versions
    différentes de la même entrée). **Montrer la fiche** ramène à la fiche de départ si elle
    existe encore. Dans une fenêtre de moins de 900 px, les colonnes Opérateur et Durée sont
    masquées et l'heure de la date peut être coupée.
  - **Filtres** : une recherche libre (valeur, opérateur, type, outil, version), des puces
    d'état et, s'il y a plusieurs opérateurs, un choix d'opérateur.
  - **Exports** : **Exporter en CSV** et **Exporter en Markdown** écrivent les lignes
    affichées (filtres appliqués ; leur nombre est sur le bouton), sous le nom
    `journal-AAAA-MM-JJ.csv` ou `.md`, sans valeur cherchée ni titre de tableau dans le nom.
    CSV : une ligne par recherche et par outil, date ISO en UTC. Markdown : des listes, jamais
    de tableau, adresses écrites comme du code. Ces fichiers contiennent les valeurs cherchées.
  - **Export `.trace`** : pour un éditeur ou l'admin dont le journal n'est pas vide, une fenêtre
    propose **« Inclure le journal des recherches (N) »**, **décochée** par défaut, avec un
    avertissement : le journal contient les valeurs cherchées, souvent des données
    personnelles. Le `.trace` n'est pas chiffré.
    Pour un visiteur ou un journal vide, l'export est direct, sans journal. À l'import d'un
    `.trace` avec journal, les entrées sont reprises, marquées « Importée » (dans la limite
    du plafond : les plus récentes sont gardées).
  - **Qui le voit** : le journal est copié chez **tous les membres** du tableau, **visiteurs
    compris**, qui ne le voient pas : la phrase d'information du panneau ne les atteint donc
    pas. Cette phrase s'affiche en bandeau à la première ouverture du panneau (une fois par
    poste, « J'ai compris »), et en toast à la première recherche inscrite de chaque
    lancement tant que le bandeau n'a pas été validé.
  - **Purge** : l'**admin** seul peut purger **tout** le journal (« Purger… » ; confirmation
    dans la même fenêtre, focus sur Annuler, Échap annule). La ligne « Journal purgé par … le
    … » reste. La suppression atteint chaque membre **dès sa connexion au tableau** (tout de
    suite pour ceux qui sont connectés) ; un membre qui ne se reconnecte plus (exclu, partage
    révoqué) garde sa copie, comme les postes restés en 1.9 et les fichiers déjà exportés
    (CSV, Markdown, `.trace` avec journal).
  - **Vie privée** : les valeurs cherchées sont souvent des données personnelles.
    Supprimer une fiche n'efface pas ses recherches du journal. Supprimer une fiche puis
    purger le journal n'efface pas non plus la valeur de l'historique local du tableau (la
    base IndexedDB de chaque poste) : elle peut rester dans les fichiers de stockage du
    tableau, même après la compaction de cette base, jusqu'à leur réécriture par le moteur
    de stockage ou la suppression du tableau du poste. COSINT ne garantit pas l'effacement
    physique sur le disque.
  - **Ctrl+Z** n'efface jamais une recherche du journal et ne défait pas une purge. Le journal
    est plein à 5 000 recherches ou 4 Mio : plus rien n'y est inscrit (un message, une fois par
    tableau ouvert) et rien n'est jamais coupé automatiquement. Une recherche refusée au
    lancement, annulée en file, un dialogue de fichier fermé, ou une recherche coupée par la
    fermeture du tableau n'y figurent pas.
  - **Notification de fin de lot** : quand la fenêtre n'est pas au premier plan à la fin d'un
    lot de recherches, elle clignote et le système affiche **une** notification, faite de
    simples nombres (recherches, résultats, modules par état, recherches échouées) : ni
    valeur cherchée, ni titre de tableau, ni nom de module. Un clic ramène la fenêtre. Rien
    n'est affiché si vous avez tout annulé.
  - **Tableau solo sans administrateur** (d'avant la 1.4) : son utilisateur en devient admin à
    l'ouverture, sans message, et peut donc purger son journal. **Limite** : un tableau d'avant
    la 1.4 resté partagé n'a pas d'administrateur, donc personne ne peut y purger le journal.
- **Votre adresse IP et votre anonymat.** Toute recherche en ligne lancée depuis COSINT part de
  votre propre connexion : chaque site ou service interrogé voit votre adresse IP et peut
  l'enregistrer, avec la valeur recherchée. COSINT n'anonymise rien (ni proxy, ni Tor, ni VPN
  intégré). Pour une enquête sensible ou à risque, activez un VPN ou passez par un autre réseau
  **avant** de lancer la recherche ; un VPN masque votre adresse IP, pas la valeur recherchée.
  Il faut un VPN qui couvre tout l'ordinateur : une extension de navigateur ne protège pas
  COSINT. Avant une recherche en ligne, un rappel peut s'afficher (détail ci-dessous). Les
  modules marqués « hors ligne » n'envoient rien. Le mode « 100 % local » bloque toutes les recherches. Les requêtes
  des modules et le téléchargement des photos s'annoncent sous la signature « cosint »
  (en-tête User-Agent) : un VPN cache votre adresse, pas le nom de l'outil. Un add-on envoie
  la signature de son propre outil.
  - Le rappel est une fenêtre « Avant de lancer : votre adresse IP est visible ». Elle
    s'ouvre avant la première recherche qui quitte votre poste (module ou add-on), puis au
    plus **une fois toutes les 12 heures**, pour toutes les fenêtres de COSINT. Le bouton
    par défaut est **Annuler** ; refuser ne lance rien. L'add-on Holehe n'ouvre pas cette
    fenêtre : sa propre confirmation porte le rappel.
  - **Ne plus afficher cet avertissement** la fait taire. Pour la rétablir : **Paramètres ›
    Réseau › Avertir avant une recherche en ligne (adresse IP, VPN)**.
  - Elle ne s'ouvre pas pour une recherche faite uniquement de modules hors ligne
    (`phone_parse`, `disposable_email`), ni en mode « 100 % local ». Un module personnel
    (créé ou importé) la déclenche toujours.
  - La recherche ne part que sur votre clic, jamais en arrière-plan. Un avatar renvoyé par
    un module devient une entité URL : le tableau ne charge aucune image distante. Seule
    exception : les **photos de profil** d'une recherche de pseudo, que COSINT télécharge
    après la recherche, elles aussi depuis votre adresse IP (voir « Photos de profil »
    plus bas). Tant que le réglage des photos est activé, la fenêtre de rappel le dit dans
    un paragraphe de plus.
  - **Connexion directe** : les recherches des modules et les photos partent directement
    de votre poste. Seul un VPN qui couvre tout l'ordinateur cache votre adresse IP ; une
    extension de navigateur ou un proxy système ne le fait pas. Les add-ons, eux, héritent
    des variables `HTTP(S)_PROXY`, et un outil Python comme Sherlock peut lire le proxy
    système de Windows : ne comptez pas sur un proxy pour cacher votre adresse.
- **Créer un module** : **Market › Créer un module**. Renseignez un identifiant, un
  nom, les types de cible et une URL modèle comme `https://site.tld/@{target}`. COSINT
  génère le module dans votre dossier de modules et le contrôle. Pour aller plus loin
  (lire la page, extraire d'autres champs), voir **[docs/MODULES.fr.md](docs/MODULES.fr.md)**.
- ⚠️ **Un module est du code qui s'exécute avec vos droits.** Le contrôle automatique
  (« lint ») repère les erreurs courantes, mais ce n'est pas un bac à sable. Tous les
  modules d'une recherche partagent un seul processus : un module n'est pas isolé des
  autres. N'ajoutez que des modules que vous avez lus ou écrits.
- **Add-ons : outils OSINT externes, installés à la demande.** **Market** › onglet
  **Catalogue**, segment **Add-ons**. Huit outils open source reconnus, **jamais livrés dans l'installeur** :
  ils sont téléchargés sur votre poste, depuis leur source officielle, seulement quand vous
  cliquez sur **Installer…**. Dans les menus et les packs, ce sont les **outils externes**
  ([liste détaillée](docs/ADDONS.fr.md#2-les-8-add-ons-du-catalogue)).
  - *Nom d'utilisateur* : **Maigret**, **Sherlock** (actifs : ils interrogent directement
    des centaines de sites) ; **Instaloader** (aussi sur *Compte / profil* : profil
    Instagram public, en anonyme, jamais de connexion) ;
  - *Adresse email* : **Holehe** (⚠️ **intrusif** : il interroge les formulaires
    d'inscription et de connexion d'environ 120 sites ; lancé sans récupération de mot de
    passe) ;
  - *Nom de domaine*, *Site web*, *URL* : **subfinder**, **dnstwist**, **theHarvester**
    (passifs, sans clé d'API ; theHarvester exige **Python 3.14**) ;
  - *Image* : **ExifTool** (sans réseau ; **Perl** requis sous Linux). Une image importée sur
    le tableau est réencodée et a perdu ses métadonnées : pour les lire, utilisez
    **Analyser un fichier…** sur le fichier original.

  Chaque outil Python a son **propre environnement virtuel**, figé par un verrou à
  empreintes livré avec COSINT ; chaque binaire est vérifié par son **empreinte SHA-256
  avant extraction**. Une **fenêtre de consentement** de l'application (licence, risque, ce
  qui est contacté, notice légale) précède toute installation ; Holehe exige en plus une case
  cochée et une confirmation à chaque lancement (sa case « Ne plus demander pendant cette
  session » la fait taire 12 heures au plus). On lance un add-on par **clic droit ›
  Modules ▸ › Outils externes**, **un seul à la fois** (10 minutes au plus, annulable) ; il
  n'est **jamais** inclus dans « Tous les modules compatibles », dans « Lancer le groupe »
  ni dans un lancement sur la sélection, et tout est refusé en mode « 100 % local ». Les résultats arrivent comme ceux
  d'un module (tag `module:addon_<id>`).
- **Sherlock : contre-vérification des résultats.** Sherlock annonce « trouvé » sur des
  sites qui répondent la même chose à n'importe quel pseudonyme. Après chaque recherche,
  COSINT relance donc Sherlock une fois, sur les seuls sites qui ont répondu « trouvé »,
  avec un pseudonyme tiré au hasard qui n'existe pas (l'indicateur affiche « vérification
  des résultats… »). Chaque résultat reçoit alors un verdict :
  - **Confirmé** : le site trouve le pseudonyme recherché et pas le pseudonyme inventé.
    Cela ne dit pas que le compte est celui de la bonne personne ;
  - **douteux** : le site « trouve » aussi le pseudonyme inventé, ou avait répondu par une
    page « introuvable » (404). Un résultat douteux ne devient jamais une fiche de
    lui-même : il reste dans une fiche de résultats, d'où vous pouvez le sortir ;
  - **non vérifié** : le contrôle n'a rien pu dire (site injoignable ou qui bloque, étape
    annulée, contre-vérification désactivée).

  Douteux et non vérifié s'affichent tous deux **À vérifier** ; aucun pourcentage de
  confiance n'est affiché. L'état figure sur chaque ligne de la liste et dans le champ
  *État* des fiches. Relancer Sherlock met à jour les lignes et les fiches qu'il avait créées. Un
  outil sans contre-vérification (Maigret) n'affiche pas d'état.
  **Ce que cela envoie en plus** : une requête par site revérifié (150 au plus, 2 minutes
  au plus) et, une seconde fois, les deux requêtes que Sherlock fait vers GitHub à chaque
  lancement (sa version, sa liste de sites connus pour leurs faux positifs). **Annuler**
  pendant cette étape garde les résultats, non vérifiés. **Pour la désactiver** :
  **Market** › fiche de Sherlock › décocher *Contre-vérifier automatiquement les
  résultats*. Maigret n'est pas contre-vérifié. Détail :
  [docs/ADDONS.fr.md](docs/ADDONS.fr.md), §6.
- **Licences des add-ons.** Holehe et theHarvester sont sous **GPL**, ExifTool
  sous Artistic/GPL : COSINT **ne les redistribue pas**, c'est votre poste qui les télécharge
  à votre demande, et la licence MIT de COSINT n'en est pas affectée. Voir
  [THIRD_PARTY.md](THIRD_PARTY.md).
- ⚠️ **Un add-on est du code tiers qui s'exécute avec vos droits, sans bac à sable**, et ses
  requêtes ne passent pas par les garde-fous réseau des modules. Il n'est pas possible
  d'ajouter une commande personnalisée : un nouvel add-on se propose par pull request
  (entrée de catalogue, verrou ou binaire épinglé, analyseur, fixtures). Guide complet et
  dépannage : **[docs/ADDONS.fr.md](docs/ADDONS.fr.md)**.
- **Market : add-ons et modules au même endroit, et le seul.** Bouton **Market** de la
  barre d'outils ou menu **Outils › Market…** ; à l'accueil, bouton **Market** en bas de la
  barre latérale (sous « Outils de recherche » et au-dessus de « Paramètres »), sans ouvrir
  de tableau (le raccourci « Ouvrir le Market », lui, ne vaut que dans un tableau).
  Il a trois onglets : **Catalogue** (modules et
  add-ons), **Créer un module** et **Environnement** (Python). Dans le Catalogue, on
  cherche par nom (dans les trois langues, ou sous un ancien nom), description,
  identifiant ou domaine contacté, on filtre par type de donnée et par état, et chaque
  fiche montre les domaines contactés ; celle d'un add-on, d'un module du Market ou d'un
  module livré montre aussi la notice légale (en anglais quand l'interface est en polonais).
  Les modules livrés qui apportent des données tierces (`username_sites`, `phone_parse`,
  `rdap_domain`, `disposable_email`) montrent en plus la licence du code, la licence des
  données et la source des données ; `phone_parse` et `disposable_email` affichent
  « Hors ligne » à la place de leurs domaines. La fiche porte aussi les actions :
  interrupteur **Activé** d'un module, **Vérifier** et
  **Ouvrir le dossier** pour un module personnel, installation et **Analyser un fichier…**
  (ExifTool) pour un add-on. **Actualiser** et **Ouvrir le dossier des modules** sont dans
  la barre du Catalogue, avec **Par pack…**, qui ouvre l'assistant « Choisir mes outils de
  recherche ».
  - **Packs.** Le Catalogue range les modules **par pack**, puis « Autres modules » :
    *Pseudos et comptes*, *Adresses e-mail*, *Numéros de téléphone*, *Domaines et sites web*,
    *Adresses IP*, *Entreprises et organisations*, *Personnes (recherche sensible)* et
    *Lieux, images et cryptomonnaies*. Une fiche n'apparaît qu'une fois ; « Packs : … » dans
    ses détails liste tous ses packs. Le bouton **Installer le pack (n)** (aujourd'hui sur
    *Adresses IP*, *Entreprises et organisations* et *Lieux, images et cryptomonnaies*)
    copie un à un les modules du Market de ce pack qui sont encore disponibles. Il ne prend
    jamais un module « à cocher vous-même » ni un outil externe. Un module refusé seul
    n'arrête pas les suivants (un refus général arrête le pack), et un message donne le
    bilan.
  - **« À cocher vous-même »** : sept modules du Market portent cette mention,
    `npm_maintainer`, `openpgp_key_lookup`, `phone_complaints_us`, `domain_footprint`,
    `ip_network_report`, `company_registries` et `person_name_search`, parce que leurs
    conditions d'utilisation n'ont pas été relues ou que la recherche est sensible. Un pack
    ne les installe jamais d'office : ni « Installer le pack », ni « Tout cocher », ni les
    choix par défaut. Installez-les depuis leur fiche ; l'assistant ne les copie que si leur
    case **et** celle de leur pack sont cochées.
  - **13 modules facultatifs**
    ([tableau détaillé](docs/MARKET.fr.md#6-les-13-modules-du-market)), livrés avec
    l'application mais chargés seulement après installation :
    - *Nom d'utilisateur*, *Alias / pseudo*, *ID utilisateur* : `npm_maintainer` ;
    - *Adresse email* : `openpgp_key_lookup` ;
    - *Nom de domaine*, *Site web*, *URL* : `domain_footprint`
      (sous-domaines lus dans les certificats, locataire Microsoft 365, copies archivées
      de `security.txt` ; les serveurs du domaine ne sont jamais contactés) ;
    - *IP* et *Nom de domaine* : `rdap_ip`, `ipwhois_geo`, `ip_network_report` (quel
      réseau annonce l'adresse, quel hébergeur, sortie Tor ou non) ;
    - *Entreprise*, *Institution*, *Identifiant unique* : `fr_company_registry`,
      `gleif_lei`, `company_registries` (Norvège, Finlande, Tchéquie, Pologne ; un numéro
      doit porter le préfixe de son pays, par exemple `NO 900000014`) ;
    - *Adresse*, *Ville* : `fr_address_geocode` ;
    - *Portefeuille* : `btc_address` ;
    - *Numéro de téléphone* : `phone_complaints_us` — pour un numéro écrit avec `+1`,
      combien de consommateurs américains ont signalé à la FCC des appels **affichant**
      ce numéro. Les numéros affichés sont souvent usurpés : un indice, pas une
      accusation ;
    - *Personne* : `person_name_search` — des **candidats** portant ce nom, tirés de huit
      sources publiques (dirigeants de sociétés françaises, auteurs, thèses, fichiers
      d'autorité de bibliothèques, profils Bluesky). Un nom n'identifie personne : chaque ligne est un homonyme
      tant que vous ne l'avez pas vérifiée. Rien n'est écrit sur la fiche de la personne
      (la ligne datée qui résume la recherche s'affiche en tête de la fenêtre de
      résultats ; seule une recherche sans aucun candidat l'écrit sur la fiche), et le module ne renvoie ni adresse,
      ni date de naissance, ni famille, ni données de justice. Chaque ligne se termine
      par la source et le numéro de la fiche : deux homonymes d'un même fichier restent
      deux lignes. Au-delà de 25 homonymes dans une source, vous obtenez le nombre, pas la
      liste. Vous le lancez vous-même, une recherche à la fois.
  - **Installer** un module du Market est une copie locale vérifiée par empreintes : pas
    de téléchargement, pas besoin de Python, possible en mode « 100 % local ». Le
    **lancer** demande Python et le réseau, comme tout module.
  - **États** : *Inclus* (les 15 modules livrés), *Disponible*, *Installé*, *Mise à jour
    disponible*, *Modifié localement* (bouton **Réparer**), *Personnel* (module créé ou
    importé, supprimable).
  - **Importer un module depuis un dossier…** : copie plafonnée (64 fichiers, 2 Mio),
    liens refusés, contrôle automatique obligatoire (environnement Python prêt), puis
    fenêtre de consentement. ⚠️ C'est du code tiers exécuté avec vos droits, et le
    contrôle n'est pas un bac à sable : n'importez que du code que vous avez lu.
  - Une mise à jour, une désinstallation ou un import est refusé pendant qu'une recherche
    tourne. Un visiteur n’a pas accès au Market : il ne voit que le tableau et la chronologie.

  Guide complet et dépannage : **[docs/MARKET.fr.md](docs/MARKET.fr.md)**.
- **Rangement automatique : le bouton « Ranger ▾ »** de la barre d'outils. Raccourci
  **Ctrl+Maj+L** (modifiable dans **Paramètres ›
  Raccourcis**). Réservé aux éditeurs. Dans la barre verticale (position par défaut), le
  bouton montre l'icône et la flèche ▾ ; le mot « Ranger » s'affiche quand la barre est en
  haut ou en bas et que la place le permet.
  - **Un clic range toujours en mode « Intelligent ».** Chaque groupe d'éléments reliés
    devient un **arbre compact**, avec l'élément le plus central en haut. Ses attributs se
    placent en rangées dessous ou en **colonnes de chaque côté**, selon ce qui garde les
    liens les plus lisibles. Une simple chaîne est posée en serpentin. Un élément qui porte
    de 20 à 48 attributs reliés à lui seul est rangé en **rosace** autour de lui, quand elle
    tient. Quand un arbre serait trop large pour l'écran, ses enfants passent sur plusieurs
    rangées. Un groupe plus fourni (une recherche de pseudo, par exemple) se dispose **autour
    de sa fiche centrale** (voir « Forme en étoile » plus bas). Les éléments **sans lien** (fichiers, notes, images…) sont rangés **à côté**
    des arbres, à droite ou dessous : un bloc par groupe, une rangée par grande famille,
    et, dans chaque bloc, l'ordre où les éléments ont été mis sur le tableau.
  - **Forme en étoile** (Intelligent et Par liens, hors zone) : un groupe d'au moins 8 fiches
    reliées, avec peu de liens en plus de ceux de l'arbre, se dispose autour de sa fiche la
    plus reliée. Les branches partent tout autour, leurs fiches filles en éventail : les
    liens passent rarement derrière les fiches et leurs étiquettes restent visibles. COSINT
    ne la prend que si elle convient au groupe ; sinon il garde l'arbre ou la rosace. Deux
    formes peuvent donc se côtoyer sur un tableau. Elle prend plus de place : après « Tout
    afficher », il faut souvent zoomer pour lire les étiquettes.
  - **Ordre des groupes** : personnes, pseudos, alias, identifiants, e-mails et téléphones
    d'abord, puis les autres types d'entité ; puis sources, notes, liens web et code ;
    enfin les fichiers : PDF, images (photos HEIC ou TIFF comprises), bureautique, texte,
    code, audio, vidéo, autres. Une **fiche de résultats** se range juste après l'élément
    d'où part sa recherche, quand les deux sont dans le même bloc.
  - **La flèche ▾** propose six autres façons de ranger, puis une option :
    - **Par liens** : les arbres seuls. Les éléments sans lien ne bougent pas, et les
      arbres les contournent ;
    - **Par type et famille de fichier** : un bloc en grille par groupe, dans l'ordre
      ci-dessus. Les liens ne comptent pas pour la position ;
    - **Par date de mise sur le tableau** : des colonnes de gauche à droite, des plus
      anciens aux plus récents ;
    - **Par date de l'événement** : des colonnes de gauche à droite, du fait le plus ancien
      au plus récent, d'après la section « Datation de l'événement » du panneau Détails. Une
      fourchette ou une durée est rangée à sa **première** date. Les éléments sans date vont
      dans la dernière colonne, par ordre d'ajout. Les modules ne datent que les entités
      *Événement* : après une recherche, la colonne « Sans date » est souvent la plus grosse ;
    - **En grille** : une seule grille, par famille puis par ordre d'ajout ;
    - **Désencombrer** (après un trait) : écarte **seulement** les éléments qui se
      chevauchent, sans rien réorganiser ; un élément qui ne chevauche rien ne bouge jamais.
      Deux bords qui se touchent ne comptent pas. Les très grands éléments (une grande image)
      restent en place, puis le plus ancien ; le plus récent est déplacé, au plus court, sur
      la grille, à 30 px au moins de tout le reste. COSINT ne pose jamais la question sur les
      éléments sans lien, et un seul Ctrl+Z annule tout. Avec au moins 2 éléments
      sélectionnés, seule la sélection bouge et le reste sert d'obstacle. Un élément masqué
      par un filtre ne bouge pas mais reste un obstacle : un élément visible posé sur lui est
      écarté. Les zones ne bougent ni ne grandissent : un membre reste dans sa zone, un
      élément hors zone n'y entre pas, et dans une zone pleine l'élément reste en place (le
      message habituel des zones le dit). Il écrit « N élément(s) écarté(s) — Ctrl+Z pour
      annuler », ou « Rien ne se chevauche : rien à écarter. » ;
    - **Aperçu avant d'appliquer** : une case, sous un second trait (voir plus bas).
  - **Mode date** : sous « Une colonne par (modes par date) », choisissez **Auto**, **jour**,
    **semaine** ou **mois**. Le réglage vaut pour « Par date de mise sur le tableau » et pour
    « Par date de l'événement ». Choisir ne ferme pas le menu et ne range rien. Auto prend le
    jour s'il y a 12 jours différents au plus, sinon la semaine (12 au plus), sinon le mois ;
    pour « Par date de l'événement », Auto peut aller jusqu'à l'année (jour, semaine, mois,
    puis année, 12 colonnes au plus par palier). Une colonne trop haute se replie en
    sous-colonnes ; au-delà de 12 colonnes, on passe à la ligne.
    Hors zone, quand la bande de colonnes devient très allongée (plus de 3 fois), la hauteur
    des sous-colonnes est recalculée pour mieux tenir à l'écran. Les éléments sans date
    (d'ajout, ou d'événement) vont dans la dernière colonne. Aucune étiquette n'est
    posée sur le tableau : le message dit l'unité et le nombre de colonnes, avec la note
    « , la dernière pour N élément(s) sans date » s'il y en a. Les jours sont
    ceux de l'heure locale du poste qui range ; la semaine commence le lundi. Une date de
    module à minuit UTC peut donc tomber la veille selon le fuseau, comme sur la frise. Ce
    choix est gardé sur ce poste seulement, et vaut aussi pour le clic droit et le menu
    Affichage. Les dates avant 1970 sont acceptées. Si aucun élément n'a de date d'événement,
    le message le dit (« Rien à ranger par date de l'événement… ») et rien ne bouge.
  - **Dates d'ajout** : un élément collé (Ctrl+V) ou importé d'un CSV a pour date d'ajout
    l'**heure du collage ou de l'import**. Un tableau rebâti ainsi paraît donc « tout
    ajouté aujourd'hui ». La Chronologie › « Ajouts » montre déjà cet ordre, mais sur une
    frise à part ; ici, c'est le tableau lui-même qui est rangé, avec ses liens et ses
    fiches.
  - **Ce qui est rangé** : avec **au moins deux éléments sélectionnés** (hors zones),
    seule la sélection est rangée, sans question. Sinon, tout le tableau visible. Les
    zones ne changent jamais de place (une zone trop petite peut grandir, voir « Zones »).
    Les éléments masqués par un filtre ne bougent pas : ils sont contournés. Hors zone, le
    rangement ne part pas ailleurs : le haut du plus grand arbre (le centre d'une rosace, ou
    le premier élément du premier bloc) garde sa place, sauf s'il recouvre un autre
    élément.
  - **Juste après une recherche**, ses résultats sont sélectionnés : « Ranger » (bouton,
    Ctrl+Maj+L ou menu Affichage, tous les modes) les range **avec la fiche de départ**. Celle-ci
    n'est pas sélectionnée pour autant : Suppr, glisser et le clic droit ne la touchent pas.
    Il faut que la sélection n'ait pas changé depuis la recherche et que la fiche de départ
    n'ait aucun lien, même masqué, vers autre chose. Dans une zone ou masquée par un filtre,
    elle ne bouge pas. Le clic droit « Ranger la sélection » range toujours la sélection
    seule.
  - **Astuce, après une deuxième recherche sur la même fiche** : cliquez dans le vide, puis
    sur « Ranger », pour ranger tout le tableau. Sinon, seuls les nouveaux résultats sont
    rangés. S'il y a des éléments sans lien, COSINT demande d'abord s'il faut les déplacer
    aussi.
  - **Confirmation** : sur tout le tableau (sauf en mode Par liens et avec Désencombrer),
    COSINT demande avant de déplacer des éléments sans lien, et rien ne bouge avant votre
    réponse. En mode Intelligent, s'il y a des éléments reliés : **Annuler**, **Éléments
    reliés seulement** ou **Ranger tout**. Sinon : **Annuler** ou **Ranger**. Après « Ranger
    tout » ou « Ranger », la question ne revient plus pour ces mêmes éléments **jusqu'à la
    fermeture du tableau** ; elle revient dès qu'un autre élément sans lien bougerait (un
    fichier ajouté, par exemple).
  - **Zones** : les éléments d'une zone (centre dans la zone) sont rangés **dans** leur
    zone, à partir de son coin en haut à gauche, sans sortir de son cadre. La première
    fois, ils se regroupent donc dans ce coin. Si les arbres ne tiennent pas, la zone peut
    grandir (point suivant). Sinon, les éléments sont mis en grille dans la zone (en
    Intelligent et Par liens, la grille essaie de garder voisins les éléments reliés ; une
    très grande fiche peut y prendre plusieurs cases) ; si aucune grille ne tient, ils
    restent en place et un message le dit. Un élément hors zone n'entre jamais dans une
    zone.
  - **Zone trop petite : elle peut grandir** (Intelligent et Par liens, quand on range tout
    le tableau), vers la droite, vers le bas ou les deux ; son coin en haut à gauche ne
    bouge pas. Il faut qu'elle contienne un groupe relié d'au moins 10 éléments et que les
    liens deviennent nettement plus lisibles (au moins 25 % de mieux, d'après l'estimation
    de COSINT). Elle atteint au plus 2 fois sa largeur ou sa hauteur et 2,25 fois sa
    surface, et reste à 60 px au moins des zones voisines et des éléments hors zone ; une
    sous-zone reste à 22 px du bord de sa zone. Pas d'agrandissement pour « Ranger la
    sélection », en Par type, Par date, En grille ou Désencombrer, pour une zone masquée par
    un filtre ou à cheval sur une autre, ni quand le calcul serait trop long ou qu'un
    contrôle échoue : le rangement reste alors dans la zone d'origine.
  - **Un Ctrl+Z** annule tout le rangement : positions, tracés des liens et taille des zones
    agrandies (les autres postes reçoivent le tout en une seule mise à jour). Les tracés
    dessinés à la main des liens déplacés repassent en automatique. La vue se recadre sur
    les éléments rangés, pas sur toute la zone agrandie. Un deuxième clic ne déplace ni
    n'agrandit en principe plus rien (« Le tableau est déjà rangé », ou « La sélection est
    déjà rangée » quand on a rangé une sélection de 2 éléments ou plus) ; une fiche jamais
    affichée avant le premier rangement peut encore bouger un peu, une fois sa vraie taille
    connue.
  - **Aperçu avant d'appliquer** : case en bas du menu ▾, décochée par défaut. Elle se règle
    **par poste** (jamais dans le tableau) et vaut pour tout lancement : bouton, Ctrl+Maj+L,
    menu ▾, clic droit et menu Affichage. La cocher ne ferme pas le menu. Avec l'aperçu,
    **rien ne bouge** : chaque élément à déplacer apparaît en pointillés à sa future place
    (une zone à agrandir, à sa future taille), la vue se cadre sur le résultat, et une barre
    en bas du tableau dit « Aperçu « mode » : N élément(s) à déplacer. Rien n'est encore
    modifié. » avec **Appliquer** et **Annuler**. **Entrée** applique, **Échap** annule (pas
    pendant une saisie, ni quand un menu ou une fenêtre est ouvert) et **Ctrl+Z**, ou la
    flèche « Annuler » du haut, **ferme l'aperçu** comme le bouton Annuler (la vue d'avant
    revient, sans message) ; un deuxième Ctrl+Z défait alors la dernière vraie modification.
    Appliquer écrit exactement ce qui était montré, en une fois : un seul Ctrl+Z. Relancer un
    rangement pendant un aperçu le remplace, et la question sur les éléments sans lien est
    posée **avant** l'aperçu. Les pointillés n'apparaissent jamais dans l'export PNG.
  - **Annulation automatique de l'aperçu** : l'aperçu se ferme tout seul, avec un message. Si
    un élément ou un lien est ajouté, déplacé, modifié ou supprimé (par vous ou un collègue)
    ou si le partage est reconfiguré : « Aperçu annulé : le tableau a changé pendant
    l'aperçu. ». Si un filtre change, si vous passez à la Chronologie ou si vous tracez un
    lien : « Aperçu annulé. ». Si vous perdez le droit d'édition : « Aperçu annulé : vous ne
    pouvez plus modifier ce tableau. ».
  - **Autres accès** : clic droit sur une sélection › **Ranger la sélection ▸** (les sept
    modes, avec un trait avant Désencombrer, sans l'option d'aperçu) et menu **Affichage ›
    Ranger ▸** (masqué pour un visiteur et sans tableau ouvert). Le rangement est
    indisponible pendant le tracé d'un lien et sur la frise.
  - Limites :
    - en mode Par liens ou sur une sélection, un grand arbre entouré d'éléments épars peut
      être posé loin de sa place, pour ne rien recouvrir ;
    - au-delà d'une vingtaine d'attributs, un élément reste difficile à lire hors rosace ;
      au-delà d'une cinquantaine, aucune forme ne l'est vraiment ;
    - en Par date, Par type et En grille, les liens traversent les colonnes : pour lire les
      liens, utilisez Intelligent ;
    - Désencombrer n'écarte que ce qui se chevauche et ne pousse rien en chaîne : dans une
      grille de résultats dont les rangées se recouvrent, la fiche du dessous ne pousse pas
      la grille, elle part vers le trou libre le plus proche, parfois loin. Sa recherche
      d'une place s'arrête à 4 096 px (au-delà, un élément hors zone est posé sous sa
      colonne) ;
    - une zone étroite qui ne peut pas grandir donne une grille : l'agrandir à la main
      aide ;
    - en Par liens, après plusieurs ajouts dans une zone déjà agrandie, le rangement peut
      retomber en grille et être moins bon ;
    - avec la forme en étoile, ajouter une fiche puis ranger à nouveau redessine souvent tout
      le groupe ; quelques groupes sont dessinés plus étalés que nécessaire, et une fiche
      reliée à trois autres laisse souvent un croisement ;
    - la forme en étoile n'est pas utilisée dans les zones, ni quand les groupes qui s'y
      prêtent dépassent ensemble 240 fiches ;
    - les colonnes de côté et la rosace ne sont essayées que pour les groupes de 150
      éléments au plus, dans la limite de 240 éléments reliés par rangement ; au-delà,
      l'arbre en rangées est gardé, et « Ranger la sélection » peut alors donner un autre
      résultat que « Ranger tout » ;
    - en Par liens, le recadrage peut laisser hors de l'écran les éléments sans lien d'une
      zone agrandie (ils sont toujours dedans) ;
    - à plusieurs : si un collègue pose une fiche dans la place libre à droite ou en bas
      d'une zone, ou déplace la zone, pendant qu'on la range (ou hors ligne), la zone
      agrandie peut ensuite la recouvrir ou recouvrir une voisine. Le Ctrl+Z de l'auteur
      rend la taille. Évitez de ranger pendant que d'autres modifient la même zone.
- **Plusieurs fenêtres, une seule application** : **Fichier → Nouvelle fenêtre**
  (**Ctrl+Maj+N**) ouvre une autre fenêtre de COSINT, pour garder **plusieurs tableaux
  ouverts côte à côte**. Relancer COSINT alors qu'il est déjà ouvert (menu Démarrer,
  raccourci, double-clic) fait la même chose : c'est une fenêtre de plus de la même
  application, pas une seconde copie.
  - Toutes les fenêtres partagent **le même profil et les mêmes données** : liste des
    tableaux, réglages, raccourcis, modules, add-ons et Market. Ce que vous changez dans
    une fenêtre (un tableau créé, le thème, le mode « 100 % local », un add-on installé)
    apparaît dans les autres.
  - **Un tableau s'ouvre dans une seule fenêtre à la fois.** Si vous l'ouvrez dans une
    seconde, COSINT l'indique et propose **Afficher cette fenêtre** pour y aller. Il en va
    de même si vous saisissez dans « Rejoindre » le code d'un tableau déjà ouvert dans une
    autre fenêtre. De la même façon, « Supprimer de ce poste » est refusé tant que le
    tableau est ouvert ailleurs.
  - Une recherche de module ou d'add-on appartient à la fenêtre qui l'a lancée : fermer
    cette fenêtre l'annule, les autres continuent. La préparation de Python et
    l'installation d'un add-on, communes à l'application, vont à leur terme.
  - Le mode **« 100 % local »** l'emporte toujours : tant qu'une fenêtre est dans ce mode,
    aucune recherche ne contacte Internet, dans aucune fenêtre.
  - Fermer une fenêtre ne quitte pas COSINT tant qu'il en reste une ; fermer la dernière
    le quitte. « Redémarrer pour installer » (mise à jour) ferme toutes les fenêtres.
  - Ce n'est **pas** un second participant : pour essayer la collaboration, il faut
    toujours deux postes ou deux comptes (voir « Tester la connexion à deux clients »).
- **Menu traduit et menu Aide** : le menu de l'application suit la langue des Paramètres
  dans toutes les fenêtres. **Aide** s'ouvre sur « Nouveautés 2.0 » (voir « Prise en
  main »), puis donne les guides des modules, du Market et des add-ons (en français),
  « Signaler un problème… » (liste publique des tickets : pas pour une faille, voir
  [SECURITY.md](SECURITY.md)) et « À propos ».

> **Compatibilité.** Le format `.trace` reste en **version 7** : la 2.0 n'y ajoute que des
> champs facultatifs, que la 1.9.2 ignore (une fiche de résultats y apparaît sans sa
> liste). Mettez tout de même tous les postes d'une équipe en 2.0 : la version n'est
> contrôlée qu'à une demande d'accès (voir « Contrôle de compatibilité »).

## Import / export CSV (v1.7)

### Import

Ouvrez un CSV par le menu **Fichier → Importer un CSV…** (`Ctrl+Shift+I`), par le menu
**Export/Import** de la barre supérieure, ou en **glissant-déposant** un fichier `.csv` sur
le canvas. L'application détecte le **séparateur** (`,` `;` tabulation), l'**encodage**
(UTF-8 avec/sans BOM, UTF-16 LE/BE) et la présence d'une **ligne d'en-tête**, puis propose
deux modes :

- **Automatique** : chaque ligne devient une entité, chaque colonne un champ. Le **type
  d'entité** est deviné par heuristiques sur le nom des colonnes et leur contenu :

  | Colonne (nom ou contenu) | Type d'entité | Type de champ |
  |---|---|---|
  | email, mail, courriel, `@` dans la valeur | `email_address` | email |
  | tel, téléphone, mobile, portable, suite de chiffres | `phone_number` | téléphone |
  | domaine, hostname | `domain_name` | url |
  | url, site, web, lien, `http`/`www.` dans la valeur | `website` | url |
  | ip, adresse ip | `ip` | texte |
  | adresse, rue, ville, pays | `address` | texte |
  | société, entreprise, organisation, org | `company` | texte |
  | pseudo, username, login, alias | `username` | texte |
  | nom, prénom, name, personne, contact | `person` | texte |
  | date, événement, créé | — | date |
  | *(indéterminé)* | `generic_other` | texte |

  Si des colonnes **source** et **cible** existent, chaque ligne crée plutôt un **lien**
  entre deux entités (mode « liste de liens », relation depuis une colonne « relation »).
  Disposition automatique **lisible** (grille aérée par défaut, ou graphe force-directed
  léger pour un réseau de liens) et recentrage de la vue sur le résultat.

- **Assisté** : assistant en 5 étapes — *Format* (séparateur / en-tête / encodage), *Type
  d'entité* (un type unique, une colonne portant le type, ou détection auto par ligne),
  *Colonnes* (mapper chaque colonne vers champ / titre / type / ignorer, avec son type de
  champ), *Liens* (aucun, colonnes source→cible + relation, ou liaison par valeur clé
  partagée), *Disposition* (grille / graphe) et **destination** (ajouter au tableau courant
  ou nouveau tableau).

L'import est **non destructif** (ajout au tableau courant sans écraser l'existant, ou
nouveau tableau au choix) et **annulable par Ctrl+Z**. Au-delà de **2000 lignes**, une
confirmation est demandée avant génération.

### Export

Menu **Export/Import** de la barre supérieure (ou **Fichier → Exporter en CSV…**) :

- **Entités** : une ligne par entité ; colonnes `type`, `titre`, puis une colonne par
  libellé de champ présent (les **valeurs multiples** d'un même champ sont sérialisées dans
  une cellule, séparées par `;`). Encodage **UTF-8 avec BOM** (compatible Excel).
- **Liens** (fichier `*_liens.csv`) : colonnes `source`, `cible`, `relation`, `label`
  (source/cible = titre des nœuds).

Réimporter l'export des **entités** reconstruit un schéma cohérent (aller-retour testé) :
la colonne `type` fixe le type d'entité, `titre` le nom, les autres colonnes redeviennent
des champs.

**Choix des colonnes (v1.8).** À l'export (entités comme liens), une fenêtre liste toutes
les colonnes disponibles — **standard** (type, titre, statut, tags, **datation d'événement**
en ISO 8601, traçabilité) et **champs des entités** (une par libellé présent) — chacune
**cochée par défaut**. Décochez ce que vous ne voulez pas exporter, choisissez le
**séparateur** (`,` `;` tabulation), puis **Exporter**. L'ordre des colonnes du fichier suit
l'ordre standard (les colonnes `type` + `titre` en tête restent ré-importables).

**Formules neutralisées (v2.0).** Une cellule qui commence par `=`, `+`, `-`, `@`, une
tabulation ou un retour à la ligne reçoit une apostrophe, pour qu'un tableur ne l'exécute
pas. Le tableur l'affiche (`'+33 6…`) : c'est voulu. L'import COSINT la retire. Un CSV d'un
autre logiciel dont une cellule vaut vraiment `'-texte` perd cette apostrophe à l'import.

**Limite connue** : seul le début de la cellule est protégé. Un Excel réglé en français
découpe sur « ; » : une valeur qui contient « ;= » au milieu, exportée avec le séparateur
« , » ou la tabulation, peut alors redevenir une formule.

## Chronologie / frise (v1.7)

Le bouton **Chronologie** de la barre d'outils (icône calendrier) bascule entre la vue
**Canvas** et une **frise chronologique** des découvertes. La frise des ajouts place chaque
nœud à sa **date de création** sur le tableau ; la date du *fait* observé (bloc « Datation
de l'événement » du panneau Détails), distincte de la date de saisie, se lit dans l'onglet
**Événements** (voir « Deux frises » ci-dessous). La frise est **horizontale, défilable et
zoomable** (échelle adaptative heure / jour / mois / année) ; chaque point porte l'icône du
type, le titre et l'auteur ; le survol donne le détail, le **clic** ramène au canvas et
centre l'élément. **Filtres** par catégorie, auteur, badge de statut et plage de dates.
**Export PNG** et **CSV** (élément, date, type, auteur). La frise se met à jour en **temps
réel** avec la collaboration P2P.

**Deux frises (v1.8).** La Chronologie propose désormais deux onglets : **Ajouts** (quand
les éléments ont été *ajoutés* au tableau) et **Événements** (quand les faits se sont
*déroulés*, d'après la datation d'événement — voir « Nouveautés v1.8 »). Un événement à
**date exacte** est un point ; un événement à **fourchette** devient une **barre** couvrant
sa durée d'incertitude. L'onglet Événements se **trie** par date de début, date précise,
nom ou type d'événement, en vue **Frise** (barres/points) ou **Liste** (tableau trié).

## Installation (développement)

Prérequis : **Node.js ≥ 22.12** et npm.

```bash
npm install
npm run dev        # lance l'application en mode développement (HMR)
npm test           # tests : codes de partage, handshake d'accès, sérialisation,
                   #         migration v1→v1.1, modèle des entités
npm run typecheck  # vérification TypeScript stricte
```

**npm 12** bloque les scripts d'installation non approuvés. Ceux d'`electron`, `esbuild` et
`electron-winstaller` sont approuvés dans `package.json` (`allowScripts`). Si
`npm run dev` affiche `Error: Electron uninstall`, le binaire d'Electron n'a pas été
téléchargé : lancez `node node_modules/electron/install.js` (ou relancez `npm install`).

**Moteur de modules (facultatif)** : Python 3.11 à 3.14. La plage vient de
`src/shared/pythonSupport.ts` ; relevez-la (`ENGINE_PYTHON_MAX_EXCLUSIVE`) avec le verrou
`cosint/requirements.lock.txt`, les textes et le lien de l'interface suivent. En
développement, l'application cherche d'abord un interpréteur configuré s'il y en a un, puis
son environnement géré (`userData/python-env`), puis `cosint/.venv` en développement,
puis le Python du système. Tests du moteur :

```bash
cd cosint
python -m venv .venv
.venv/Scripts/pip install -e ".[dev]"     # Linux : .venv/bin/pip
.venv/Scripts/python -m pytest            # Linux : .venv/bin/python
.venv/Scripts/python -m cli.cosint module lint modules/mastodon_profile --format json
.venv/Scripts/python -m cli.cosint module list --format json   # 15 modules, palier bundled
.venv/Scripts/python -m cli.cosint module lint market/rdap_ip --format json   # un module du Market
.venv/Scripts/python -m cli.cosint market index --check        # index du Market à jour ?
```

Après avoir modifié un module de `cosint/market/`, régénérez l'index du Market
(`cosint/market/index.json`) : `npm run market:index` depuis la racine, ou
`python -m cli.cosint market index` depuis `cosint/`. Voir `cosint/MODULE_SDK.md` §12.

**Mode développement et données** : `npm run dev` charge l'interface depuis
`http://localhost`, dont le stockage local (tableaux) est **séparé** de celui de
l'application installée (`file://`). Vos tableaux ne sont pas perdus : pour tester avec
eux, lancez `npm run build && npm start`.

**Une seule application par dossier de données (v2.0)** : si un COSINT 2.0 est déjà ouvert
avec le même dossier de données, `npm run dev` lui demande une nouvelle fenêtre, affiche
une ligne d'explication et s'arrête — la fenêtre de développement n'apparaît pas. Sous
Windows, c'est le cas par défaut (`cosint` en développement et `COSINT` installé désignent
le même dossier `%APPDATA%`). Pour lancer le développement **à côté**, ou deux copies
indépendantes pour essayer la collaboration sur un seul poste, donnez un autre dossier
(variable ignorée par l'application installée, sauf pendant un test de démarrage,
`COSINT_SMOKE=1`) :

```powershell
$env:COSINT_USER_DATA = "C:\chemin\absolu\cosint-dev"; npm run dev      # PowerShell
```

```bash
COSINT_USER_DATA=/chemin/absolu/cosint-dev npm run dev                    # bash
```

**`ELECTRON_RUN_AS_NODE`** : certains terminaux intégrés d'éditeurs définissent cette
variable, et Electron démarre alors comme un simple Node (la fenêtre ne s'ouvre pas).
Lancez depuis un terminal ordinaire, ou supprimez-la (`Remove-Item Env:ELECTRON_RUN_AS_NODE`
sous PowerShell, `unset ELECTRON_RUN_AS_NODE` sous bash).

## Build du .exe Windows

```bash
npm run build:win
```

Produit dans `release/` :
- `COSINT-Setup-<version>.exe` — installeur NSIS (par utilisateur, dossier au choix) ;
- `COSINT-Portable-<version>.exe` — version portable sans installation.

Le build cible Windows 10/11 64 bits. Il peut être lancé depuis Windows ou depuis
Linux/WSL (electron-builder télécharge les outils nécessaires au premier build).
L'icône est générée par `npm run build:icon` (script sans dépendance).

`build:win`, `build:linux` et `release` lancent aussi `npm run build:licenses`, qui écrit
`build/licenses-npm.txt` (fichier généré, ignoré par git). Un paquet de développement
importé par `src/` doit être ajouté à `scripts/collect-licenses.config.json`.

**Contrôler un paquet construit** (depuis le code actuel) :

- `node scripts/check-packaged.mjs release/win-unpacked/resources [--repo <racine>]` (ou
  `linux-unpacked`) vérifie le contenu et les empreintes, sans rien lancer. Codes de
  sortie : 0 conforme, 1 écarts listés, 2 mauvais appel.
- `node scripts/smoke-packaged.mjs release/win-unpacked [--timeout <s>] [-- <arguments>]`
  démarre l'application sur un profil temporaire, sans résolution de noms. Codes de sortie :
  0 succès, 1 échec avec sa raison (dont un preload non chargé ou un profil temporaire resté
  vide), 2 mauvais appel. Les journaux d'erreurs du profil sont recopiés.

### Signature de code Windows (supprimer l'avertissement SmartScreen)

L'avertissement **« Windows a protégé votre ordinateur » (SmartScreen)** au
téléchargement de l'exécutable vient de l'**absence de signature de code** — pas d'un
problème de l'application. On ne peut pas le supprimer par le code ; il faut **signer**
le binaire avec un certificat de signature de code. Tout est prêt côté build ; il ne
reste qu'à fournir un certificat.

**Quel certificat acheter ?**

| Type | Effet sur SmartScreen | Prix indicatif | Remarque |
|---|---|---|---|
| **OV** (Organization Validation) | L'avertissement **disparaît progressivement** à mesure que la réputation se construit (téléchargements) | ~150–250 €/an | Suffisant pour la plupart des cas |
| **EV** (Extended Validation) | L'avertissement **disparaît immédiatement** (réputation SmartScreen d'emblée) | ~250–500 €/an | Livré sur **jeton matériel** (HSM/USB) |

Autorités reconnues : **Certum** (option « Open Source » à bas coût), **Sectigo**,
**SSL.com**, **DigiCert**, **GlobalSign**. Depuis juin 2023, les certificats OV/EV sont
livrés sur support matériel ou via un service de signature cloud (KSP/HSM).

**Builder une version signée** — la configuration (`electron-builder.yml`) est pilotée
par **variables d'environnement**, aucun secret n'est stocké dans le dépôt :

- **Certificat OV (fichier `.pfx`)** :

  ```bash
  export CSC_LINK=/chemin/vers/certificat.pfx   # ou une chaîne base64 du .pfx
  export CSC_KEY_PASSWORD='mot-de-passe-du-pfx'
  npm run build:win                             # electron-builder détecte et signe
  ```

- **Certificat EV (jeton matériel / magasin Windows)** — depuis Windows, le certificat
  étant dans le magasin :

  ```powershell
  npm run build:icon; npm run build:licenses; npm run build
  npx electron-builder --win --x64 --config.win.signtoolOptions.certificateSubjectName="Nom Légal Exact"
  ```

L'algorithme de hachage (`sha256`) et l'**horodatage RFC-3161**
(`timestamp.sectigo.com`, pour que la signature reste valide après expiration du
certificat) sont déjà configurés. Une fois l'app signée, repassez
`win.verifyUpdateCodeSignature` à `true` dans `electron-builder.yml` pour que les mises
à jour automatiques vérifient aussi la signature.

Sans ces variables, `npm run build:win` produit un exécutable **non signé mais
parfaitement fonctionnel** (il affichera juste l'avertissement SmartScreen).

**En attendant le certificat**, les métadonnées de l'exécutable sont complètes (nom du
produit *COSINT*, éditeur, version, description, copyright, icône) — un binaire bien
renseigné réduit les frictions. L'application n'a aucun comportement assimilable à un
logiciel malveillant : elle **n'écrit que dans les dossiers utilisateur standard**
(`%APPDATA%/COSINT`, le dossier temporaire, le cache des mises à jour et les fichiers que
**vous** choisissez via les dialogues « Enregistrer sous »), ne lance un **processus
externe** que pour les modules (Python), les add-ons et
l'installation d'une mise à jour (les liens s'ouvrent dans votre navigateur par défaut), et
bloque toute navigation, permission ou téléchargement non sollicités.

### Installation pour les utilisateurs finaux (avertissement SmartScreen)

Si vous téléchargez COSINT et que Windows affiche **« Windows a protégé votre
ordinateur »** :

1. Cliquez sur **« Informations complémentaires »**.
2. Cliquez sur le bouton **« Exécuter quand même »** qui apparaît.
3. L'installation se poursuit normalement.

Cet avertissement est **normal pour une application récente non encore signée** : il ne
signale pas un virus, mais l'absence (pour l'instant) d'un certificat de signature de
code payant. **Les versions signées ne l'afficheront plus.** Vérifiez toujours que vous
téléchargez COSINT depuis la source officielle.

### Installation, désinstallation et mise à jour

- **Installation** : l'installeur NSIS crée une entrée dans « Applications » de Windows
  (Paramètres / Panneau de configuration), les raccourcis Bureau + menu Démarrer, et un
  désinstallateur.
- **Mise à jour par remplacement** : installer une nouvelle version **par-dessus**
  l'ancienne fonctionne sans désinstallation manuelle (l'`appId` `com.cosint.app` est
  stable, donc Windows reconnaît la même application). Vos tableaux et votre profil sont
  conservés.
- **Désinstallation (Windows)** : le désinstallateur demande, en français, anglais ou
  polonais, s'il faut aussi effacer `%APPDATA%\COSINT` : tableaux, profil et paramètres,
  modules personnels (`cosint-modules`), environnement Python (`python-env`), add-ons
  (`addons`) et journaux d'erreurs (`logs`). **« Non » est le choix par défaut** (aussi en
  mode silencieux) : une désinstallation accidentelle ne fait pas perdre les enquêtes. La
  question n'est jamais posée pendant une mise à jour.
- **Linux** : le `.deb` recommande `python3` et `python3-venv` (apt les installe par
  défaut) ; ils ne servent qu'aux modules et aux add-ons. Avec l'AppImage, installez-les
  vous-même.

### Publier une mise à jour (mises à jour automatiques)

COSINT vérifie silencieusement les mises à jour au démarrage via **GitHub Releases**
([electron-updater](https://www.electron.build/auto-update)) : une nouvelle version →
notification « Mise à jour disponible » → téléchargement en arrière-plan → bannière
« Redémarrer pour installer ». Rien à héberger.

**Publication automatisée (recommandée).** Le dépôt contient une chaîne GitHub Actions
(`.github/workflows/`) :

- `ci.yml` — push sur `main`, pull request ou lancement à la main : typecheck, tests, build
  et empaquetage sous Windows **et** Linux, contrôle puis test de démarrage du paquet, tests
  du moteur en Python 3.11 et 3.14. La seule recherche réelle (mastodon.social) ne part que
  sur un lancement à la main. Les installeurs produits se téléchargent pendant 7 jours
  depuis l'onglet *Actions* (pour essayer une PR sans rien construire chez soi).
- `release.yml` — à chaque tag `vX.Y.Z` : tests du moteur, construction des deux
  plates-formes avec les mêmes contrôles du paquet, puis *release* GitHub **en brouillon**
  avec les 7 fichiers ci-dessous.
- `codeql.yml` et `dependabot.yml` — analyse de sécurité du code et PR hebdomadaires de
  mise à jour des dépendances (à préférer à `npm audit fix --force`, qui saute des versions
  majeures sans rien vérifier).

Pour publier ainsi : incrémentez `version` dans `package.json`, ajoutez
`docs/RELEASE_NOTES_vX.Y.Z.md` (facultatif : il sert de texte à la release), poussez sur
`main`, puis :

```bash
git tag vX.Y.Z && git push origin vX.Y.Z
```

Quand le workflow est vert, relisez le brouillon dans *Releases* et publiez-le. Pour signer
les exécutables Windows, ajoutez les secrets `CSC_LINK` (base64 du `.pfx`) et
`CSC_KEY_PASSWORD` au dépôt ; sans eux, le build reste non signé.

Pour publier une version à la main (sans GitHub Actions) :

1. Dans `electron-builder.yml`, renseignez `publish.owner` (votre compte GitHub) et
   `publish.repo` (le dépôt).
2. Exportez un jeton GitHub avec le droit `repo` : `export GH_TOKEN=ghp_...`
3. Incrémentez la version dans `package.json` (ex. `1.9.0`).
4. Publiez **Windows et Linux en une seule commande** (à lancer sous Linux ou WSL, où
   electron-builder sait produire les deux) :

   ```bash
   npm run release      # icône + licences + build + electron-builder --win --linux --x64 --publish always
   ```

   Cela crée une *release* GitHub (en brouillon par défaut). Vérifiez qu'elle contient bien
   les **7 fichiers** attendus, sinon une partie des clients ne verra pas la mise à jour :

   | Fichier | Rôle |
   |---|---|
   | `COSINT-Setup-<version>.exe` | installeur Windows |
   | `COSINT-Setup-<version>.exe.blockmap` | téléchargement différentiel des mises à jour Windows |
   | `COSINT-Portable-<version>.exe` | version portable Windows (sans installation, sans mise à jour auto) |
   | `COSINT-<version>-x86_64.AppImage` | Linux, un seul fichier exécutable |
   | `COSINT-<version>-amd64.deb` | Linux Debian/Ubuntu (apt/dpkg) |
   | `latest.yml` | ce qu'electron-updater lit sous **Windows** |
   | `latest-linux.yml` | ce qu'electron-updater lit sous **Linux** (AppImage) |

   Si vous construisez les deux plates-formes séparément (`npm run build:win` puis
   `npm run build:linux`), téléversez ces 7 fichiers à la main dans la même release — sans
   `latest.yml` les postes Windows ne voient rien, sans `latest-linux.yml` les postes Linux
   non plus. Publiez la release : les clients existants la détectent au prochain démarrage.

Les données locales (tableaux, profil) vivent dans `%APPDATA%/COSINT`, **hors** du
dossier programme : elles **survivent à toute mise à jour**.

## Fonctionnement du P2P

- **CRDT** : le tableau est un document [Yjs](https://yjs.dev). Chaque modification est
  fusionnée sans conflit, quel que soit l'ordre d'arrivée — y compris après un travail
  hors ligne prolongé.
- **Transport** : [y-webrtc](https://github.com/yjs/y-webrtc). Les participants d'un
  même tableau se connectent directement entre eux en WebRTC (maillage complet, limite
  **réglable de 2 à 10 participants**, défaut 5).
- **Signalisation** : pour se *trouver*, les pairs passent par un serveur de
  signalisation WebSocket. Il ne voit que des identifiants de room (des valeurs dérivées du
  code de partage ; voir « Codes de partage et sécurité » pour la limite de cette
  dérivation) et des messages de négociation **chiffrés en AES-GCM** (avec une clé
  dérivée du code pour le salon d'attente, avec le secret de session pour le salon du
  document). Aucune donnée du tableau n'y transite. Il voit aussi votre
  adresse IP, et quelles adresses sont dans la même salle (donc qui travaille avec qui).
  Les serveurs publics par défaut ne sont pas exploités par COSINT. Pour héberger ce
  serveur sur un réseau fermé, suivre le guide pas à pas
  [`docs/DEPLOY_LOCAL.fr.md`](./docs/DEPLOY_LOCAL.fr.md) (service systemd, jeton
  d'accès, pare-feu **IPv6 compris**, provisionnement des postes, dépannage).
- **STUN** : pour découvrir leur adresse publique, les pairs interrogent des serveurs
  STUN (Google, Cloudflare, Twilio). Le STUN ne voit aucune donnée du tableau, mais il
  voit votre adresse IP.
- **Hors ligne** : sans réseau (ou sans pair en ligne), on travaille seul ; tout est
  enregistré localement et la synchronisation reprend automatiquement au retour d'un
  pair (comportement natif de Yjs).

### Qui voit quoi (vie privée)

- La connexion entre postes est directe : chaque participant voit l'adresse IP des autres.
  Toute personne qui a le code de partage peut voir celle des membres dès le salon
  d'attente, avant d'être admise.
- Le serveur de signalisation et les serveurs STUN voient votre adresse IP (voir ci-dessus).
- Avec un serveur TURN saisi dans les Paramètres, le contenu, toujours chiffré, peut passer
  par ce relais.
- La vérification des mises à jour (activée par défaut) contacte GitHub au démarrage. Il
  n'y a aucune télémétrie, mais l'application n'est pas muette sur le réseau.
- Une recherche en ligne interroge des sites tiers depuis votre adresse IP (voir « Votre
  adresse IP et votre anonymat »). Les recherches des modules et les photos ignorent tout
  proxy.
- Le **journal des recherches** (qui a cherché quoi, avec quels outils) est copié chez tous
  les membres du tableau, visiteurs compris, même s'ils ne le voient pas (voir « Journal
  des recherches »).

### État de connexion et diagnostic (v1.3)

L'indicateur d'état, dans la **barre du haut**, affiche en permanence l'une de ces
situations — et il est **cliquable** pour ouvrir le **panneau de diagnostic** :

- **Connexion au réseau…** — la signalisation est en cours d'établissement ;
- **En ligne — en attente de participants** — la signalisation répond, mais personne
  d'autre n'est encore sur ce tableau ;
- **Connecté — N participant(s)** — au moins un pair est joignable en direct ;
- **Réseau inaccessible — mode local** — aucun serveur de signalisation ne répond ;
  vous travaillez en local, la synchro reprendra dès que le réseau reviendra.

À fort zoom ou dans une fenêtre étroite, la barre du haut se resserre par paliers : le champ
de recherche se réduit d'abord à sa loupe, puis le libellé de l'état de connexion est
raccourci, puis « Partage » est réduit à son icône, puis l'état de connexion est réduit à
son point de couleur (un clic ouvre toujours le diagnostic). Aucun bouton n'est caché ;
les infobulles et les noms accessibles restent.

Le **panneau de diagnostic** (clic sur l'indicateur) montre en temps réel : l'état de
chaque serveur de signalisation (connecté / échec + nombre de tentatives), les pairs
découverts et l'état de chaque connexion WebRTC (en négociation / connectée / échouée),
la dernière erreur détaillée, et un bouton **Retester la connexion**. Si des pairs sont
découverts mais qu'aucune connexion directe n'aboutit, le panneau signale explicitement
un **réseau restrictif** (voir « Limites connues » plus bas).

### Serveurs de signalisation par défaut (⚠ important)

Les serveurs de signalisation publics historiques de y-webrtc
(`signaling.yjs.dev`, les serveurs Heroku, `y-webrtc-eu.fly.dev`) sont **hors service**
— nous l'avons vérifié empiriquement le **2026-07-05** (voir `DECISIONS.md` n°68 pour le
tableau de résultats). C'était **la cause** des échecs de connexion. Par défaut, COSINT
utilise désormais :

| Usage | Destination par défaut | État au 2026-07-05 |
|---|---|---|
| Signalisation | `wss://y-webrtc.fly.dev` | ✅ répond (~500 ms) |
| Signalisation (secours) | `wss://y-webrtc-eu.fly.dev` | ⚠ muet, conservé au cas où |
| STUN | `stun.l.google.com:19302`, `stun.cloudflare.com:3478`, `global.stun.twilio.com:3478` | ✅ |
| Données du tableau | **directement entre pairs (WebRTC chiffré)** | jamais via un serveur, sauf si vous saisissez un serveur TURN (le contenu y reste chiffré) |

Ces serveurs sont un service communautaire **sans garantie**. **Pour un usage
professionnel ou fiable, hébergez le vôtre** — c'est l'affaire de 5 minutes et c'est
sans risque pour la confidentialité (la signalisation ne voit passer aucune donnée du
tableau) : voir [`server/README.md`](./server/README.md). Renseignez ensuite son adresse
(une ou plusieurs, séparées par des virgules) dans **Paramètres → Réseau &
confidentialité** — elle remplace alors les serveurs publics.

### Mode « 100 % local » (v1.7.1) — déploiement en réseau fermé

Pour les organisations (administration, entreprise…) qui exigent que **rien ne sorte du
réseau interne**, **Paramètres → Réseau & confidentialité** propose deux modes :

- **Standard (Internet)** — comportement historique : serveurs publics par défaut,
  remplaçables par des adresses personnalisées. Une case à cocher contrôle la
  vérification de mise à jour (GitHub Releases) au démarrage.
- **100 % local (auto-hébergé)** — **aucun service public n'est contacté pour la mise en
  relation** :
  - la signalisation utilise **uniquement** la ou les adresses internes saisies
    (le serveur du dossier [`server/`](./server/README.md), `ws://` sur un LAN de
    confiance ou `wss://` derrière un reverse-proxy TLS interne) ;
  - les STUN publics sont **retirés** ; le champ « Serveurs STUN/TURN » accepte, une
    entrée par ligne, `stun:hôte:port` ou `turn:hôte:port utilisateur motdepasse`
    (ex. un [coturn](https://github.com/coturn/coturn) interne pour des postes sur des
    sous-réseaux différents). Vide = aucun : sur un même sous-réseau, les adresses
    locales suffisent à la connexion directe ;
  - la **vérification de mise à jour reste active par défaut** : GitHub est alors le seul
    service public contacté. Sur un réseau isolé, décochez « Garder les mises à jour
    activées » (le processus principal n'émet la requête que sur autorisation explicite du
    renderer) ;
  - **jamais de repli silencieux** : si l'adresse interne est vide ou invalide, les
    tableaux partagés restent **hors ligne** (message explicite) — l'application ne
    retombe pas sur les serveurs publics.

Le panneau affiche en permanence un récapitulatif **« Ce que l'application
contactera »** (signalisation, STUN/TURN, mises à jour, contenu des tableaux) calculé
par **la même fonction** (`effectiveNetworkConfig`) que celle qui ouvre les connexions :
ce qui est affiché est exactement ce que le logiciel fait. Avec un serveur TURN saisi, la
ligne « Contenu des tableaux » le dit : en direct quand c'est possible, sinon par ce
serveur, chiffré dans les deux cas. Le verdict final indique
« Aucun service public ne sera contacté » dès que la configuration le garantit. Le
panneau de **diagnostic** (pilule d'état) rappelle aussi le mode réseau actif. Les
réglages sont **locaux à chaque poste** : chaque participant saisit la même adresse
interne (ou distribuez un build préconfiguré, voir la note ci-dessous).

> Note parc : pour figer ces valeurs **par construction** (aucun réglage utilisateur),
> modifiez les défauts (`store/settings.ts`, `sync/network.ts`) et recompilez — voir le
> guide de déploiement en réseau fermé. Le mode 100 % local de l'interface (mises à jour
> décochées) offre la même garantie sans recompilation.

Note OPSEC : les favicons des nœuds « Lien » ne sont **jamais** téléchargés (une icône
générique est affichée) afin de ne pas contacter les domaines investigués depuis votre
poste.

## Tester la connexion à deux clients

Pour valider la collaboration en direct (critère d'acceptation §1.8) :

**Automatiquement** — un test d'intégration exerce tout le chemin (création, demande
d'accès par code, approbation, transmission chiffrée du secret, synchro bidirectionnelle
en moins de 2 s, refus d'un mauvais secret) sur deux clients y-webrtc réellement
indépendants :

```bash
npm test    # inclut tests/p2p.integration.test.ts
```

**Manuellement, sur deux vraies machines** (ou deux comptes Windows distincts) — depuis
la v2.0, relancer COSINT sur le même compte n'ouvre plus un second client mais une autre
fenêtre de la même application (même profil), qui ne peut pas servir à ce test :

1. Assurez-vous que les deux postes utilisent le **même serveur de signalisation** (le
   défaut, ou le même serveur personnalisé dans Paramètres → Réseau).
2. Sur le **PC A** : *Créer un tableau*. L'indicateur passe à « En ligne — en attente de
   participants » (s'il reste « Réseau inaccessible », ouvrez le diagnostic : le serveur
   de signalisation est injoignable). Notez le code de partage (menu *Partage* →
   *Copier le code*).
3. Sur le **PC B** : *Rejoindre avec un code* → saisir le code. B affiche « Réseau
   joignable — recherche d'un membre… » puis « Membre en ligne trouvé — demande
   envoyée ».
4. Sur A : une **pop-up d'approbation** apparaît → *Accepter*.
5. B rejoint le tableau. L'indicateur des deux côtés passe à « Connecté — 2 participant(s) ».
6. Sur A : créez un nœud (double-clic sur le fond) → il apparaît **sur B en moins de
   2 secondes**, et inversement. Les curseurs de chacun sont visibles chez l'autre.

Si l'étape 5 échoue alors que la signalisation est OK des deux côtés (indicateur
« En ligne » mais jamais « Connecté »), c'est un **réseau restrictif** : voir ci-dessous.

## Codes de partage et sécurité

- Format `XXXX-XXXX-XXXX` (12 caractères, alphabet sans 0/O/1/I), généré par
  `crypto.getRandomValues` (60 bits d'entropie).
- Le code est dérivé (HKDF-SHA-256) en valeurs indépendantes : les deux **noms de salle**
  que voit la signalisation (celui du document et celui du salon d'attente) et les
  **clés de chiffrement** (jamais transmises). Sans le code, impossible de rejoindre le
  tableau ni de déchiffrer les échanges (sous réserve de la limite ci-dessous).
- **Limite : la force du code.** Le code a 60 bits d'entropie et les noms de salle que voit
  le serveur de signalisation en sont dérivés par une dérivation rapide (HKDF-SHA-256, sel
  public) : elle ne se défait pas, mais on peut essayer tous les codes. L'exploitant d'un
  serveur de signalisation pourrait donc, en théorie, retrouver un code (coût élevé, des
  années sur un GPU selon une estimation non mesurée, mais à la portée d'un attaquant bien
  financé), voir les adresses IP des membres dès le salon d'attente et, sur un tableau en
  accès « Ouvert », être admis. Parades : accès « Sur approbation » ou « Privé
  (verrouillé) », serveur de signalisation auto-hébergé, nouveau code en cas de fuite, et ne
  pas traiter un code comme un secret durable. Sur un ancien tableau (créé avant le salon
  d'attente) dont le code n'a jamais été régénéré, le mode d'accès ne protège pas :
  régénérez le code. Détail : [SECURITY.md](SECURITY.md),
  « Force du code de partage ».
- **Le code ouvre la porte du tableau** : transmettez-le par un canal sûr (messagerie
  chiffrée, de vive voix). En mode *ouvert*, toute personne disposant du code et de
  l'application est admise et peut lire et modifier le tableau ; dans les autres modes,
  voir « Contrôle d'accès ».
- Mesures applicatives : liens ouverts uniquement dans le navigateur externe,
  `contextIsolation` + sandbox Electron, CSP stricte, markdown intégralement échappé
  (aucune injection HTML possible).

## Contrôle d'accès (v1.1)

Chaque tableau a un **mode d'accès**, réglable par l'**admin** dans le menu
« Partage » et signalé en permanence par une icône (cadenas) dans la barre du haut :

- **Ouvert** : toute personne disposant du code est admise (par un membre en ligne).
- **Sur approbation** (défaut des nouveaux tableaux) : chaque demande doit être approuvée
  par un membre connecté.
- **Privé (verrouillé)** : personne ne peut rejoindre, même avec le code ; les membres
  déjà présents continuent de collaborer.

### Mécanisme (à deux salons)

Le salon où vit le document est chiffré par un **secret de session aléatoire**, généré à
la création du tableau, **non dérivable du code**, et conservé uniquement sur le poste
des membres (jamais en clair sur le réseau, jamais dans le document synchronisé).

Quand quelqu'un entre un code sans être déjà membre :

1. il ne rejoint qu'un **salon d'attente** (« lobby »), dérivé du code — donc joignable
   par tout détenteur du code, mais qui **ne contient aucune donnée du document** ;
2. il y publie sa demande (pseudo, avatar) et une **clé publique éphémère** (ECDH P-256) ;
3. un **membre en ligne** applique la politique du tableau : *ouvert* → acceptation
   automatique ; *sur approbation* → une pop-up demande à un membre d'accepter ou
   refuser ; *privé* → refus automatique ;
4. en cas d'acceptation, le membre transmet le secret de session **chiffré à la clé
   éphémère du demandeur** (ECDH → AES-GCM) — illisible pour les autres occupants du
   lobby ;
5. le demandeur déchiffre le secret et rejoint alors le salon du document.

Conséquences (assumées et documentées) :

- **un membre doit être en ligne** pour admettre un nouveau venu, même en mode ouvert
  (le code seul ne déchiffre jamais le tableau — c'est une amélioration OPSEC par
  rapport à la v1) ; sans membre en ligne, le demandeur voit « Aucun membre en ligne
  pour approuver, réessayez plus tard » ;
- on ne peut pas **« dé-partager » un secret** : quiconque a déjà obtenu le secret garde
  l'accès ; passer en *privé*/*sur approbation* ne bloque que les personnes qui ne l'ont
  jamais reçu ;
- la politique est appliquée par les membres (le premier qui répond décide).

Les tableaux créés avec la **v1** (sans secret de session) restent accessibles par la
clé dérivée du code, en mode *ouvert* (compatibilité ascendante).

## Cycle de vie du partage (clarifié en v1.5)

Un tableau **naît solo** : à la création, **aucun code n'est généré et aucune connexion
réseau n'est ouverte** (l'indicateur affiche « Tableau privé (solo) »). Le partage se
pilote depuis le menu *Partage*, qui distingue clairement **DEUX actions** :

- **Générer un code de partage** (tableau solo) : choisit le mode d'accès (défaut : sur
  approbation), crée le code + le secret de session, et ouvre la connexion P2P. **Générer
  un code sur un tableau solo n'efface rien et ne déconnecte personne.**
- **Générer un nouveau code (garder les participants)** — *rotation transparente
  (v1.5)* : invalide l'ancien code pour les **nouveaux** venus, mais **garde les
  participants déjà connectés**. Ceux-ci **migrent automatiquement** vers le nouveau
  code/secret, **sans coupure ni retour au mode solo** (le nouveau secret leur est poussé
  de façon chiffrée via leur canal existant). Seuls les détenteurs de l'**ancien** code
  qui n'étaient **pas** connectés au moment de la rotation perdent l'accès.
- **Révoquer le partage (déconnecter tout le monde)** : coupe volontairement le partage —
  **tous** les participants sont déconnectés et repassent en solo (message clair : « Le
  partage de ce tableau a été révoqué ») ; chacun **conserve sa copie locale**.

> **Important (correctif v1.5)** : le message « Ce tableau est privé (solo)… » n'apparaît
> QUE pour un tableau réellement jamais partagé ou remis en solo par son admin — **plus
> jamais comme effet de bord d'une régénération de code**. On peut donc inviter quelqu'un
> **à tout moment** sans casser la session des autres : le code reste valable dans le temps
> tant qu'il n'est pas explicitement régénéré ou révoqué.

### Ce que voit un nouvel arrivant (v1.5)

Quand une personne rejoint un tableau **déjà rempli**, elle voit d'abord un écran
**« Synchronisation du tableau… »** (avec une progression) tant que l'**intégralité de
l'état courant** (nœuds, liens, zones, entités, commentaires, images) n'est pas reçue —
puis le tableau complet s'affiche. Elle ne voit **jamais** un canvas vide par erreur. Les
images (transférées par morceaux) apparaissent progressivement. Si le premier échange
d'état tarde, la connexion est **relancée automatiquement** (backoff). Techniquement, les
gros messages d'état initial sont **fragmentés** au niveau du transport WebRTC pour ne plus
jamais être perdus silencieusement (voir DECISIONS.md n°125).

### Limites de participants

La limite (réglable **de 2 à 10**, menu *Partage*) est **réellement bloquante** : une fois
atteinte, une nouvelle demande est refusée avec un message clair (« Tableau complet
(N/N) — impossible de rejoindre pour le moment »), vérifié **à l'approbation ET à la
connexion effective** (pour éviter que deux arrivées simultanées ne dépassent la limite).

Les tableaux existants (créés avant la v1.4) **gardent leur code** et bénéficient de tout
le cycle de vie ci-dessus.

## Rôles et permissions (v1.4)

Les rôles vivent dans le document et se gèrent depuis le panneau **Participants** du menu
*Partage*. Ils sont attachés à l'**identité stable** de chaque installation (`userId`),
pas au pseudo.

- **Admin** (le créateur du tableau) : change le mode d'accès et la limite de
  participants, approuve/refuse les demandes, change le rôle des autres, **exclut** un
  participant, révoque/régénère le code, **transfère** le rôle d'admin. Un seul admin en
  v1.4.
- **Éditeur** (par défaut à l'arrivée) : crée/modifie/supprime nœuds, liens,
  commentaires ; ne touche pas aux réglages de partage.
- **Visiteur** : lecture seule (navigation, zoom, recherche, lecture des fiches et
  commentaires) ; l'UI d'édition est **masquée**.

Le changement de rôle est **immédiat** (l'interface bascule, avec une notification
« Votre rôle est maintenant : … »). **Exclusion** : le participant exclu est déconnecté ;
pour l'empêcher de revenir avec un client modifié, **combinez l'exclusion avec la
régénération du code** (la boîte de dialogue le rappelle).

**Limite honnête du modèle sans serveur** : les permissions sont appliquées par les
clients. Les clients officiels les respectent strictement et **refusent d'intégrer les
modifications émises par un pair dont le rôle ne les autorise pas** (validation à la
**réception**, pas seulement à l'émission : un client identifie l'auteur d'une
modification par son identifiant Yjs, non falsifiable par un client officiel). Mais en
pair-à-pair **sans serveur**, un client **modifié** par un utilisateur très avancé reste
une **limite théorique** du modèle. La régénération du code (rotation du secret) est le
recours pour exclure durablement une identité. Cette garde ne vaut qu'**entre postes en
2.0**, et pour qu'aucune boucle de révocations ne soit possible, chaque poste ne révoque au
plus que **3 fois** les écritures d'un même auteur : un client modifié obstiné finit donc
par passer. Détail : [SECURITY.md](SECURITY.md).

Précision technique : le filtre de réception révoque les **ajouts et modifications** non
autorisés (l'auteur est identifié par son clientID Yjs). Une **suppression** pure
n'avance pas l'horloge de son auteur et l'encodage Yjs ne porte pas l'identité du
supprimeur : la suppression émise par un client **visiteur modifié** n'est donc pas
révocable automatiquement (l'UI officielle l'interdit déjà). Recours : Ctrl+Z (tout
éditeur/admin restaure), exclusion + régénération du code.

## En cas d'erreur d'affichage

Quand c'est possible, seul ce qui a planté est remplacé par un message.

- Toute la fenêtre : **Recharger la fenêtre** ou **Copier le détail**. Les tableaux
  enregistrés ne sont pas touchés. Le détail copié est déjà masqué (voir « Journal des
  erreurs »).
- Un élément du tableau : il affiche *Élément illisible*, garde ses liens et reste
  déplaçable et supprimable.
- Si le processus d'affichage disparaît, la fenêtre se recharge seule (une fois par minute
  au plus) et repart de l'accueil.

## Limites connues

- **Disponibilité** : le tableau n'existe que sur les postes des participants. Pour le
  récupérer, il faut qu'au moins un détenteur d'une copie soit en ligne en même temps
  que vous. (Chacun peut aussi exporter/importer un fichier `.trace`.)
- **Réseaux restrictifs (TURN)** : sur un **NAT symétrique** ou derrière un **pare-feu
  d'entreprise**, le P2P direct WebRTC peut être impossible même si la signalisation
  répond. COSINT ne configure **aucun relais TURN par défaut** (aucun TURN public n'est à
  la fois gratuit, fiable et sans inscription ; en embarquer un donnerait une fausse
  impression de robustesse). Dans ce cas, le panneau de diagnostic l'affiche clairement
  (« des pairs sont découverts mais aucune connexion WebRTC n'aboutit ») **au lieu
  d'échouer en silence**. Solutions : se placer sur un réseau moins restrictif, ou faire
  transiter par un serveur TURN — saisissez-le dans **Paramètres → Réseau**, champ
  « Serveurs STUN/TURN » (`turn:hôte:port utilisateur motdepasse` ; la liste saisie
  remplace les STUN par défaut). Par exemple un compte gratuit
  [Metered / Open Relay](https://www.metered.ca/tools/openrelay/) (~20 Go/mois) ou
  [Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/).
- **Limite de participants (2–10)** appliquée « au mieux » : en P2P pur, aucun serveur ne
  peut la faire respecter ; un client modifié pourrait l'ignorer.
- **Rôles et contrôle d'accès best-effort** : les modes d'accès et les rôles sont
  appliqués par les clients (émission ET réception). Un membre exécutant un client
  modifié pourrait divulguer le secret ou ignorer son rôle ; le modèle protège contre un
  simple détenteur du code et contre les clients officiels, pas contre un membre déjà
  admis et malveillant. Recours : exclure + **régénérer le code** (rotation du secret).
- **Synchro d'un tableau déjà chargé d'images** : le découpage en morceaux corrige le cas
  où l'image est ajoutée **pendant** que les pairs sont connectés (le bug bloquant et le
  critère d'acceptation). Pour un pair qui **rejoint** un tableau contenant déjà des
  images, y-webrtc regroupe encore l'état initial en un seul message ; la compression
  borne fortement la taille et, en pratique, la négociation WebRTC de Chromium (Electron)
  supporte des messages bien au-delà de 256 Ko. Voir `DECISIONS.md` n°98.
- **Édition concurrente d'une même fiche entité** : les champs d'une fiche fusionnent au
  niveau du tableau de champs (dernier écrivain gagne si deux personnes éditent la même
  fiche exactement au même moment). Les fiches différentes fusionnent sans conflit.
- La suppression d'un tableau ne supprime que **votre copie locale** ; les copies des
  collègues subsistent.
- Les serveurs de signalisation publics sont un service communautaire sans garantie de
  disponibilité (configurez le vôtre pour un usage professionnel).
- **Force du code de partage** : 60 bits d'entropie, dérivation rapide des noms de salle.
  Un exploitant de serveur de signalisation très motivé pourrait, en théorie, retrouver un
  code par recherche exhaustive (voir « Codes de partage et sécurité » et
  [SECURITY.md](SECURITY.md)).
- **Aperçu des profils et photos (v2.0)** : aucune recherche réelle n'a servi à les régler
  (pages inventées seulement) ; la part des sites qui donnent un aperçu et celle des
  photos qui sont en fait des logos de site restent à mesurer : un seul essai réel a eu lieu
  (10/12/2026, depuis un VPN), qui a trouvé 7 comptes et 2 photos de profil. Une photo qui échoue n'est
  pas retentée, et une fiche de compte qui existait avant la recherche n'en reçoit pas.
  Annuler puis rétablir une recherche avant l'arrivée des photos les abandonne. La ligne
  datée d'un module (« 2026-11-22 14:02 UTC — … ») reste en français dans toutes les
  langues. Les photos retirées restent dans le fichier du tableau (aucun nettoyage ; voir
  « Repartir sans les photos »). Une fiche de compte dont le *Lien* a été changé ou
  supprimé n'est plus reconnue à la relance. Un pair resté en v1.9.2 remet les formats d'image en « Image dans
  la fiche » quand il modifie une galerie. Liste complète : notes de version 2.0.0,
  « Limites connues ».

## Données locales

- Tableaux : IndexedDB (`cosint-<boardId>`, identifiant de stockage local découplé du
  code depuis la v1.4), profil et registre des tableaux récents : `localStorage` — le
  tout dans le profil utilisateur Electron (`%APPDATA%/COSINT` sous Windows).
- « Supprimer de ce poste » sur l'accueil efface la copie locale (IndexedDB + registre).
  Supprimer une fiche, ou purger le journal des recherches, n'efface pas pour autant la
  valeur de l'historique local du tableau : elle peut y rester, même après la compaction de
  la base, jusqu'à la réécriture des fichiers par le moteur de stockage ou la suppression du
  tableau (voir « Journal des recherches »).
- Modules OSINT (v2.0), dans le même dossier de données : `cosint-modules/` (modules que
  vous avez créés), `python-env/` (environnement Python géré, supprimable : il est recréé
  par « Préparer l'environnement Python »), `cosint-modules.json` (réglages).
- Market (v2.0), dans le même dossier de données : les modules installés ou importés vont
  aussi dans `cosint-modules/<slug>/` ; `cosint-market.json` garde la trace de ce que le
  Market a installé (version, empreinte, date) ; `cosint-modules-staging/` est une zone
  d'attente, vide en dehors d'une opération.
- Add-ons (v2.0), dans le même dossier de données : `addons/<id>/` (venv ou binaire de
  l'outil, dossier personnel isolé `home/`, état `addon.json`) et `addons/consents.json`
  (consentements). « Désinstaller », sur la fiche de l'add-on dans le **Market**, supprime le dossier de
  l'add-on et retire son consentement.
- **Journal des erreurs (v2.0)**, dans le même dossier de données :
  `logs/renderer-errors.log` (puis `renderer-errors.1.log` après rotation).

Le journal des erreurs reste sur le poste : il n'est envoyé nulle part. C'est une ligne JSON
par erreur : date, version, processus, nature, endroit, message, pile. Sont masqués les
textes entre guillemets, le dossier de l'utilisateur (`<user>`), l'installation (`<app>`),
les autres chemins absolus (`<path>`), les e-mails (`<email>`), les URL non locales
(`<url>`), les hôtes des erreurs réseau (`<host>`) et les adresses IPv4 (`<ip>`, sauf
127.x). Limites : un texte du tableau sans guillemets n'est pas reconnu, et après `<user>`
la suite d'un chemin sans guillemets reste lisible. Environ 2 000 caractères par entrée,
1 Mo par fichier (2 Mo au plus), 30 jours (purge au démarrage), 30 entrées par minute et par
fenêtre (120 au total) et 30 pour le processus principal. Pour le supprimer : fermez COSINT
puis effacez `logs/` ; il n'est recréé qu'à la prochaine erreur.

## Structure du code

```
src/main/       Processus principal Electron (fenêtre, sécurité, IPC, menu,
                mises à jour auto electron-updater)
src/preload/    Pont contextBridge minimal (dialogues fichiers, liens externes,
                presse-papiers, mises à jour)
src/shared/     Modules partagés main/renderer (validation d'URL externe)
src/renderer/   Application React
  src/types.ts        Modèle de données
  src/i18n/           Dictionnaires français, anglais et polonais ; textes neufs dans
                      parts/<lot>.ts
  src/lib/            Codes de partage (crypto), sérialisation .trace, markdown sûr,
                      compression d'images, export PNG
  src/sync/           Couche Yjs : document, mutations, awareness, hooks React,
                      réseau (network.ts : STUN, états de connexion, diagnostic)
  src/store/          État local (profil, paramètres, registre, toasts)
  src/flow/           BoardView (liaison React Flow ↔ Yjs), menu d'ajout
  src/components/     Nœuds, connexions, écrans, panneaux (dont diagnostic)
server/         Mini-serveur de signalisation auto-hébergeable (guide déploiement)
tests/          Tests unitaires + intégration P2P deux clients (vitest)
scripts/        Icône, licences npm, contrôle et test de démarrage du paquet, données des
                modules
```

### Ajouter un texte ou une langue

Un **texte neuf** va dans `src/renderer/src/i18n/parts/<lot>.ts`, dans `fr`, `en` et `pl`
(jamais directement dans `fr.ts`, `en.ts`, `pl.ts`). Pour changer un texte existant, créez
une clé neuve et branchez le code dessus. Un nouveau lot s'ajoute dans `parts/index.ts`. Le
typecheck refuse une clé oubliée ou en double ; `tests/i18nParts.test.ts` refuse aussi un
texte vide, un paramètre perdu ou une accolade mal écrite (`{{count}}`, `{ count }`).

Une **nouvelle langue** : `src/renderer/src/i18n/<code>.ts` avec les mêmes clés que `fr.ts`,
à déclarer dans `i18n/index.ts` (`Locale`, `LOCALES`, `LOCALE_LABELS`, `DICTIONARIES`,
`LOCALE_TAG`), dans chaque lot et dans `parts/index.ts`. Le processus principal a ses
propres textes (`src/main/menuText.ts`, `dialogText.ts`, `setupText.ts`) et sa liste de
langues (`locale.ts`).

Voir aussi [`DECISIONS.md`](./DECISIONS.md) pour les décisions prises en cours de
développement.
