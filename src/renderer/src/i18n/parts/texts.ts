/**
 * Traductions du lot « texts » (v2.0) : textes, menu natif, tutoriel, messages.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 *
 * Contenu (T-0009) :
 *  - tutoriel : `tutorial.privacy.text2` et `tutorial.modules.text2` remplacent les anciens textes
 *    (l'ancien texte « vie privée » promettait que rien ne sortait des postes : faux depuis les
 *    modules) ; nouvelle étape « Une recherche sort du poste » (`tutorial.lookupPrivacy.*`).
 *    `tutorial.privacy.text2` dit aussi que le serveur de signalisation (nommé comme dans les
 *    Paramètres et le diagnostic de chaque langue) voit l'adresse IP, et `lookupPrivacy` demande
 *    un VPN qui couvre tout l'ordinateur, mots repris de `modules.opsec.body3` (les modules
 *    ignorent tout proxy, les photos aussi : un VPN de navigateur ne protège rien).
 *    Chaque texte d'étape tient en 320 caractères (fiche de 340 px). Le chemin de menu cité
 *    (« Outils → Market… ») est celui du menu natif traduit (src/main/menuText.ts), et les deux
 *    badges sont ceux de `modules.results.state.confirmed` / `toCheck` (tests/textsL8.test.ts) ;
 *  - rappel IP/VPN : `modules.opsec.userAgent`, la signature « cosint » des requêtes des modules
 *    (cosint/core/__init__.py) et des photos de profil (photoUserAgent, src/main/profilePhotos.ts) ;
 *    jamais une phrase sur les add-ons, qui envoient le User-Agent de leur propre outil (le
 *    dialogue ne l'affiche que si un module est lancé). Add-on lancé seul, photos activées :
 *    `modules.opsec.userAgentPhotos`, limitée aux photos que COSINT télécharge ensuite ;
 *  - raisons de blocage du moteur (BlockedReason, cosint/core/module_base.py), insérées dans
 *    `modules.outcome.blocked` : courtes, sans majuscule ni point final ;
 *  - `modules.outcome.partialReason` : quota (`rate_limit`) rangé en « degraded » par le moteur,
 *    qui GARDE les résultats obtenus avant (cosint/core/engine.py) : avec des résultats, le
 *    message dit « résultat partiel » et donne la raison ; sans résultat, `modules.outcome.blocked`.
 *  - `modules.outcome.blockedFor` (T-0037) : le même message « bloqué… », avec la cible. Employé quand
 *    `describeOutcomes` reçoit la cible du lancement (`useModuleRuns`) ; sans cible, l'ancien texte.
 *
 * Contenu (T-0025) : cinq textes qui promettaient plus que le code ne tient (même famille que B6).
 *  - `profile.privacyNote2` (accueil et création du profil) remplace « tout reste sur ce poste » :
 *    un tableau partagé vit aussi sur les postes des autres participants. Même logique que
 *    `board.emptyLead` : les tableaux restent sur le poste tant qu'on ne les partage pas ;
 *  - `footer.local2` (barre d'état du tableau) remplace « aucune donnée sur serveur » : le serveur
 *    de signalisation voit l'adresse IP, et un serveur TURN saisi dans les Paramètres relaie le
 *    contenu (chiffré). Le texte neuf ne dit que ce qui reste vrai : pair-à-pair, chiffré ;
 *  - `tutorial.introSteps` remplace « une dizaine d'étapes » (le parcours en compte 19) : sans
 *    nombre, puisque la ligne « Étape 1 / N » juste dessous donne le vrai total (et qu'un nombre
 *    écrit en dur se périmerait à la prochaine étape ; le polonais décline selon le nombre) ;
 *  - `tutorial.share.text2` remplace « jamais par un serveur » : faux dès qu'un serveur TURN est
 *    saisi dans les Paramètres (`parseIceServers`, store/settings.ts) ; le contenu y passe, chiffré ;
 *  - `tutorial.storage.text2` remplace « personne d'autre ne l'a » : sur un tableau partagé, chaque
 *    participant garde une copie complète (y-indexeddb, sync/BoardDoc.ts, `openBoard`).
 *  Les textes d'étape tiennent en 320 caractères (fiche de 340 px).
 *  2e passe (même défaut, textes voisins) :
 *  - `settings.networkHint2` (Paramètres → Réseau) remplace « ne passe jamais par un serveur » ;
 *  - `settings.recapContentDirect` / `settings.recapContentRelay` remplacent la phrase unique du
 *    récapitulatif « Contenu des tableaux » : le récapitulatif est calculé sur la configuration
 *    effective, donc il dit « aucun serveur » seulement sans serveur TURN dans la liste ICE ;
 *  - `settings.aboutTagline2` (« À propos ») remplace « aucune donnée sur serveur », avec les mots du
 *    détail de la fenêtre « À propos » de T-0009 ; « aucun serveur central » reste dit plus bas,
 *    par `settings.about`, d'où l'absence de répétition ;
 *  - `profile.subtitle2` (création du profil) remplace « tout reste sur ce poste », que
 *    `profile.privacyNote2` dit déjà, plus exactement, au bas du même formulaire.
 *
 * Contenu (T-0031) : huit textes de l'application qui disaient autre chose que le code. Le
 * COMPORTEMENT ne change pas : en « 100 % local », la vérification des mises à jour reste active
 * par défaut avec une case à décocher (`localUpdateCheck`, store/settings.ts ; DECISIONS.md §2).
 *  - `settings.modeLocalDesc2` (Paramètres → Réseau, carte « 100 % local ») remplace « la
 *    vérification de mise à jour est coupée » : elle est active, et la case la décoche ;
 *  - `settings.recapVerdictCleanStd` : verdict du récapitulatif en mode STANDARD quand tout est
 *    saisi par l'utilisateur et les mises à jour décochées. « Aucun service public ne sera
 *    contacté » y était faux : les recherches des modules et les photos de profil restent
 *    possibles. En mode local, ils sont bloqués : `settings.recapVerdictClean` y reste exact ;
 *  - `settings.orgProfileHint2` : « Importer un profil » remplit le formulaire (brouillon), rien
 *    ne s'applique avant « Enregistrer » (importOrgProfile, SettingsDialog.tsx) ;
 *  - `timeline.tabAddedHint2` : l'onglet « Ajouts » n'utilise que la date d'ajout (`createdAt`,
 *    lib/timeline.ts, toTimelineItems), jamais une date d'événement ;
 *  - `modules.problem.env-missing2` : « Préparer l'environnement Python » remet les paquets aux
 *    versions du verrou et recrée un environnement inutilisable (runSetup, src/main/modules.ts) ;
 *    ce n'est pas « seulement les dépendances manquantes » ;
 *  - `modules.problem.python-too-new2` : noms de boutons exacts (`modules.env.recheck`,
 *    `modules.env.pick`) en anglais (« Check again ») et en polonais (« Wybierz Pythona… ») ;
 *  - `modules.addons.intro2` : le bouton s'appelle « Tous les modules compatibles »
 *    (`modules.menu.all`) ;
 *  - `modules.opsec.body4b` : en polonais, le mode s'appelle « W pełni lokalny »
 *    (`settings.modeLocal`). Le français et l'anglais ne changent pas.
 *  Les anciennes clés sont retirées de `fr.ts`, `en.ts` et `pl.ts` : plus rien ne les emploie.
 *
 * Contenu (T-0033) : suite de T-0031, sans changer le comportement.
 *  - six textes polonais nommaient le mode « 100% lokalny » / « 100% lokalnie » au lieu du nom réel
 *    de la carte, « W pełni lokalny » (`settings.modeLocal`) : `modules.problem.network-disabled2`,
 *    `modules.addons.problem.network-disabled2`, `modules.addons.installError.network-disabled2`,
 *    `modules.addons.runError.network-disabled2`, `modules.market.hint.localMode2` et
 *    `settings.profilePhotosDesc2`. Le français et l'anglais sont recopiés tels quels (déjà justes) :
 *    une clé neuve existe dans les trois langues. Les quatre premières sont des clés construites
 *    par le code (`modules.problem.${problem}`, `modules.addons.${...}.${code}`) : `envProblemMessage`
 *    (moduleUi.ts) et `addonProblemKey` / `installErrorMessage` / `addonRunErrorMessage`
 *    (addons/addonUi.ts) y envoient « network-disabled » vers la clé « …2 » ;
 *  - `diag.modeLocal2` (panneau Diagnostic) : en mode « 100 % local », seule la vérification des mises
 *    à jour (GitHub) contacte un service public, active tant que la case « Garder les mises à jour
 *    activées » (`settings.autoUpdateLocalLabel`) n'est pas décochée (`localUpdateCheck`).
 *
 * Contenu (T-0040) : `tutorial.privacy.text3` remplace `tutorial.privacy.text2` au tutoriel, qui
 *  affirmait que le serveur de signalisation ne voit « ni tableaux ni code de partage ». Il voit
 *  des noms de salle dérivés du code, qu'on peut en théorie retrouver en essayant tous les codes
 *  (SECURITY.md, « Force du code de partage »). L'ancienne clé reste, sans emploi.
 */
export const fr = {
  // Tutoriel (lib/tutorialSteps.ts).
  'tutorial.privacy.text2':
    'Vos tableaux circulent de pair à pair, chiffrés de bout en bout : le serveur de signalisation voit votre adresse IP, mais ni tableaux ni code de partage. Une recherche en ligne, elle, envoie la valeur recherchée à des sites tiers, depuis votre adresse IP. Cette pastille indique l’état réel de la connexion.',
  'tutorial.privacy.text3':
    'Vos tableaux vont de pair à pair, chiffrés de bout en bout. Le serveur de signalisation voit votre IP et des noms de salle dérivés du code de partage (retrouvable en théorie), pas vos tableaux. Une recherche en ligne envoie la valeur cherchée à des sites tiers, depuis votre IP. Cette pastille montre la connexion.',
  'tutorial.modules.text2':
    'Le Market (ce bouton, ou Outils → Market…) réunit modules et add-ons, et prépare l’environnement Python des modules (Python doit être installé). Puis, clic droit sur une entité : les modules compatibles s’affichent et leurs résultats arrivent reliés sur le tableau, parfois marqués « Confirmé » ou « À vérifier ».',
  'tutorial.lookupPrivacy.title': 'Une recherche sort du poste',
  'tutorial.lookupPrivacy.text':
    'Une recherche en ligne interroge des sites tiers : ils voient votre adresse IP et la valeur recherchée, et les modules se présentent sous le nom COSINT. Enquête sensible : activez d’abord un VPN qui couvre tout l’ordinateur ; il masque votre IP, pas le reste. Le mode « 100 % local » (Paramètres) bloque ces recherches.',

  // Rappel IP/VPN (components/modules/OpsecNoticeDialog.tsx), entre body2 et body3.
  'modules.opsec.userAgent':
    'Les modules de COSINT ne se font pas passer pour un navigateur : chaque requête porte la signature « cosint » (en-tête User-Agent, avec l’adresse du projet), et le téléchargement des photos aussi. Un site interrogé peut donc savoir quel outil l’a consulté, même derrière un VPN.',
  // Add-on lancé seul, photos de profil activées : COSINT télécharge lui-même les photos trouvées
  // (src/main/addons.ts, rememberRunPhotos), avec sa signature (photoUserAgent).
  'modules.opsec.userAgentPhotos':
    'Les photos de profil trouvées sont téléchargées par COSINT, avec la signature « cosint » (en-tête User-Agent) : le site qui les fournit peut savoir quel outil l’a contacté, même derrière un VPN.',

  // Raisons de blocage (components/modules/moduleUi.ts, blockedReasonLabel), insérées dans
  // « {name} : bloqué par le site ({reason}) » : elles ne répètent pas « le site ».
  'modules.blocked.rate_limit': 'trop de requêtes, réessayez plus tard',
  'modules.blocked.github_quota': 'quota GitHub atteint, rétabli d’ici une heure',
  'modules.blocked.wall_403': 'accès refusé',
  'modules.blocked.captcha': 'captcha demandé',
  'modules.blocked.cloudflare': 'protection anti-robots Cloudflare',
  'modules.blocked.login_required': 'compte connecté exigé',

  // Quota « degraded » qui a gardé des résultats (components/modules/moduleUi.ts, describeOutcomes).
  'modules.outcome.partialReason': '{name} : résultat partiel ({reason})',
  // T-0037 : « bloqué… » redit la cible (le toast « Aucun résultat pour « cible » », qui la nommait,
  // n'est plus affiché à côté d'un blocage). `modules.outcome.blocked` reste pour un appel sans cible.
  'modules.outcome.blockedFor': '{name} : bloqué par le site ({reason}) pour « {target} »',

  // « Tout reste sur ce poste » (T-0025). Accueil (components/home/HomeScreen.tsx) et création du
  // profil (components/home/ProfileSetup.tsx) ; barre d'état (components/board/BoardFooter.tsx) ;
  // fenêtre d'entrée du tutoriel (components/tutorial/TutorialIntro.tsx) ; étapes « share » et
  // « storage » (lib/tutorialSteps.ts).
  'profile.privacyNote2':
    'Aucun compte, aucun serveur central : vos tableaux restent sur ce poste tant que vous ne les partagez pas.',
  'footer.local2': 'Pair-à-pair · chiffré de bout en bout',
  'tutorial.introSteps': 'Des étapes courtes, à votre rythme.',
  'tutorial.share.text2':
    'Le partage produit un code de 12 caractères. Vos collègues le saisissent, patientent en salle d’attente, et vous les admettez. Le contenu circule de poste à poste, chiffré de bout en bout. Il ne passe par un serveur que si vous saisissez un serveur TURN dans les Paramètres, et y reste chiffré.',
  'tutorial.storage.text2':
    'Tout est enregistré sur votre poste au fil de l’eau. Sans réseau, vous continuez à travailler : la synchronisation reprend d’elle-même au retour d’un collègue. Sur un tableau partagé, chaque participant garde une copie complète. Exportez un .trace de temps en temps : c’est votre sauvegarde.',

  // Quatre textes voisins, même défaut (T-0025, 2e passe) : Paramètres → Réseau
  // (components/home/SettingsDialog.tsx), son récapitulatif, l'onglet « À propos », et la création
  // du profil (components/home/ProfileSetup.tsx).
  'settings.networkHint2':
    'Qui met vos postes en relation, et ce que l’application a le droit de contacter. Le contenu des tableaux circule de poste à poste, chiffré de bout en bout ; seul un serveur TURN saisi plus bas pourrait le relayer, toujours chiffré.',
  // Récapitulatif « Contenu des tableaux » : l'une ou l'autre phrase, selon qu'un serveur TURN
  // (`turn:` ou `turns:`) figure dans la liste ICE effective.
  'settings.recapContentDirect':
    'Toujours en direct entre postes, chiffré de bout en bout — ne transite par AUCUN serveur.',
  'settings.recapContentRelay':
    'En direct entre postes quand c’est possible, sinon via le serveur TURN saisi ci-dessus ; chiffré de bout en bout dans les deux cas.',
  'settings.aboutTagline2':
    'Tableau collaboratif OSINT en pair-à-pair — vos tableaux restent sur les postes des participants.',
  'profile.subtitle2':
    'Choisissez un pseudo et une couleur. Ils identifient vos contributions auprès de vos collègues quand vous partagez un tableau. Aucun compte n’est créé.',

  // Huit textes qui disaient autre chose que le code (T-0031). Paramètres → Réseau
  // (components/home/SettingsDialog.tsx) : carte « 100 % local », verdict du récapitulatif,
  // aide du profil d'organisation.
  'settings.modeLocalDesc2':
    'Aucun service public n’est contacté, sauf la vérification des mises à jour (GitHub), active par défaut : décochez « Garder les mises à jour activées » plus bas pour un réseau réellement isolé. L’application n’utilise QUE les serveurs internes saisis ci-dessous. Sans adresse valide, les tableaux partagés restent hors ligne — jamais de repli silencieux vers les serveurs publics. Pour les réseaux fermés (organisation, administration…) : voir le dossier server/ pour héberger la signalisation en interne.',
  'settings.recapVerdictCleanStd':
    'Aucun serveur public de mise en relation ni de mise à jour ne sera contacté : toutes les adresses ci-dessus sont les vôtres. Les recherches en ligne des modules, et les photos de profil qu’elles trouvent, contactent en revanche des sites tiers.',
  'settings.orgProfileHint2':
    'Un fichier .cosint-org fourni par votre organisation préremplit d’un coup le mode 100 % local, l’adresse du serveur interne et le jeton d’accès. « Importer un profil » charge le fichier dans ce formulaire : rien n’est appliqué avant « Enregistrer ». « Exporter » enregistre votre configuration actuelle pour la distribuer à vos collègues. Le logo et le titre s’affichent ensuite automatiquement, servis par le serveur.',

  // Chronologie, onglet « Ajouts » (components/board/TimelinePanel.tsx).
  'timeline.tabAddedHint2':
    'Quand chaque élément a été ajouté au tableau (sa date d’ajout, pas celle des faits).',

  // Modules (components/modules/moduleUi.ts, envProblemMessage ; market/MarketDialog.tsx ;
  // OpsecNoticeDialog.tsx).
  'modules.problem.env-missing2':
    'L’environnement Python de COSINT n’est pas préparé, ou ses dépendances ne correspondent plus à cette version de COSINT : cliquez sur « Préparer l’environnement Python ». Les dépendances sont remises aux versions exactes attendues (téléchargées si besoin), et l’environnement est recréé s’il est inutilisable.',
  'modules.problem.python-too-new2':
    'Le Python trouvé est trop récent pour le moteur de modules : versions prises en charge {range}. Installez-en une depuis python.org (elle peut cohabiter avec la vôtre), puis cliquez sur Revérifier — ou indiquez son emplacement avec « Choisir Python… ».',
  'modules.addons.intro2':
    'Outils OSINT libres reconnus, installés à la demande sur ce poste (jamais fournis avec COSINT), chacun dans son propre dossier et vérifié par empreinte. Ils ne sont pas isolés : ils s’exécutent avec vos droits et contactent directement les services indiqués. Un add-on ne se lance que d’un clic explicite sur lui, jamais avec « Tous les modules compatibles ».',
  'modules.opsec.body4b': 'Le mode « 100 % local » (Paramètres) bloque toutes ces recherches.',

  // Nom du mode « 100 % local » dans six textes polonais (T-0033) : le français est celui d'avant.
  // Clés construites par le code : moduleUi.ts (envProblemMessage), addons/addonUi.ts.
  'modules.problem.network-disabled2':
    'Mode 100 % local actif : les modules contactent des sites publics, ils sont donc désactivés. Repassez en mode standard dans les Paramètres pour les utiliser.',
  'modules.addons.problem.network-disabled2':
    'Mode réseau « 100 % local » : installation et exécution des add-ons sont refusées.',
  'modules.addons.installError.network-disabled2': 'mode réseau « 100 % local » : installation refusée.',
  'modules.addons.runError.network-disabled2': 'mode réseau « 100 % local » : add-on refusé.',
  'modules.market.hint.localMode2':
    'Mode 100 % local : l’installation reste possible, mais le module ne peut pas être lancé tant que le réseau est coupé.',
  'settings.profilePhotosDesc2':
    'Chaque photo est téléchargée à l’adresse donnée par la page de profil (n’importe quel serveur, souvent hors du site), depuis votre adresse IP. Le mode « 100 % local » ne les télécharge jamais.',
  // Panneau Diagnostic (components/board/DiagnosticsPanel.tsx).
  'diag.modeLocal2':
    'Mode réseau : 100 % local — seuls les serveurs internes saisis dans les Paramètres sont contactés, hormis la vérification des mises à jour (GitHub), active tant que vous ne la décochez pas dans les Paramètres.',
  // T-0035 : remplace `diag.signalingHint` (« identifiants dérivés (non réversibles) » : faux d’une
  // recherche exhaustive sur les 60 bits du code de partage ; limite écrite dans SECURITY.md).
  'diag.signalingHint2':
    'Ces serveurs ne servent qu’à mettre les pairs en relation. Ils ne voient passer que des noms de salle dérivés du code de partage (qu’un attaquant très motivé qui voit le serveur pourrait, en théorie, retrouver par recherche exhaustive) et des messages chiffrés — jamais le contenu du tableau.'
} as const

export const en: Record<keyof typeof fr, string> = {
  'tutorial.privacy.text2':
    'Your boards travel peer to peer, end-to-end encrypted: the signalling server sees your IP address, but neither your boards nor your share code. An online search, however, sends the searched value to third-party sites, from your IP address. This pill shows the real connection state.',
  'tutorial.privacy.text3':
    'Your boards travel peer to peer, end-to-end encrypted. The signalling server sees your IP address and room names derived from the share code (recoverable in theory), not board content. An online search sends the searched value to third-party sites, from your IP address. This pill shows the connection state.',
  'tutorial.modules.text2':
    'The Market (this button, or Tools → Market…) brings together modules and add-ons, and sets up the modules’ Python environment (Python must be installed). Then right-click an entity: compatible modules are shown and their results land on the board, already linked, sometimes marked “Confirmed” or “To check”.',
  'tutorial.lookupPrivacy.title': 'A search leaves your computer',
  'tutorial.lookupPrivacy.text':
    'An online search queries third-party sites: they see your IP address and the searched value, and modules identify themselves as COSINT. Sensitive investigation: first turn on a VPN that covers the whole computer; it hides your IP address, not the rest. “100% local” mode (Settings) blocks these searches.',

  'modules.opsec.userAgent':
    'COSINT modules do not pretend to be a web browser: every request carries the “cosint” signature (User-Agent header, with the project address), and so do profile photo downloads. A site that is queried can therefore tell which tool contacted it, even behind a VPN.',
  'modules.opsec.userAgentPhotos':
    'The profile photos found are downloaded by COSINT, with the “cosint” signature (User-Agent header): the site that serves them can tell which tool contacted it, even behind a VPN.',

  'modules.blocked.rate_limit': 'too many requests, try again later',
  'modules.blocked.github_quota': 'GitHub quota reached, resets within an hour',
  'modules.blocked.wall_403': 'access denied',
  'modules.blocked.captcha': 'captcha required',
  'modules.blocked.cloudflare': 'Cloudflare anti-bot protection',
  'modules.blocked.login_required': 'sign-in required',

  'modules.outcome.partialReason': '{name}: partial result ({reason})',
  'modules.outcome.blockedFor': '{name}: blocked by the site ({reason}) for “{target}”',

  'profile.privacyNote2':
    'No account, no central server: your boards stay on this computer until you share them.',
  'footer.local2': 'Peer-to-peer · end-to-end encrypted',
  'tutorial.introSteps': 'Short steps, at your own pace.',
  'tutorial.share.text2':
    'Sharing produces a 12-character code. Colleagues enter it, wait in the lobby, and you admit them. Content flows from computer to computer, end-to-end encrypted. It only goes through a server if you enter a TURN server in Settings, and stays encrypted there.',
  'tutorial.storage.text2':
    'Everything is saved on your machine as you go. With no network you keep working: syncing resumes on its own when a colleague comes back. On a shared board, each participant keeps a full copy. Export a .trace now and then: it is your backup.',

  'settings.networkHint2':
    'Who introduces your computers to each other, and what the app is allowed to contact. Board content flows from computer to computer, end-to-end encrypted; only a TURN server entered below could relay it, still encrypted.',
  'settings.recapContentDirect':
    'Always direct between computers, end-to-end encrypted — passes through NO server.',
  'settings.recapContentRelay':
    'Direct between computers when possible, otherwise through the TURN server entered above; end-to-end encrypted either way.',
  'settings.aboutTagline2':
    'Peer-to-peer collaborative OSINT board — your boards stay on the participants’ computers.',
  'profile.subtitle2':
    'Choose a nickname and a colour. They identify your contributions to your colleagues when you share a board. No account is created.',

  'settings.modeLocalDesc2':
    'NO public service is contacted, except the update check (GitHub), which stays on by default: untick “Keep updates enabled” below for a truly isolated network. The app uses ONLY the internal servers entered below. Without a valid address, shared boards stay offline — never a silent fallback to public servers. For closed networks (organisation, public administration…): see the server/ folder to host signalling internally.',
  'settings.recapVerdictCleanStd':
    'No public matchmaking or update server will be contacted: every address above is your own. Online module searches, and the profile photos they find, still contact third-party sites.',
  'settings.orgProfileHint2':
    'A .cosint-org file supplied by your organization pre-fills 100% local mode, the internal server address and the access token in one go. “Import a profile” loads the file into this form: nothing is applied until you click “Save”. “Export” saves your current configuration to distribute to colleagues. The logo and title then appear automatically, served by the server.',

  'timeline.tabAddedHint2':
    'When each element was added to the board (the date it was added, not the date of the facts).',

  'modules.problem.env-missing2':
    'The COSINT Python environment is not set up, or its dependencies no longer match this version of COSINT: click “Set up the Python environment”. The dependencies are set to the exact versions expected (downloaded if needed), and the environment is rebuilt if it is unusable.',
  'modules.problem.python-too-new2':
    'The Python version found is too recent for the module engine: supported versions {range}. Install one from python.org (it can sit beside yours), then click Check again — or point to it with “Choose Python…”.',
  'modules.addons.intro2':
    'Well-known open-source OSINT tools, installed on demand on this computer (never shipped with COSINT), each in its own folder and verified by hash. They are not sandboxed: they run with your rights and contact the listed services directly. An add-on only runs when you click it explicitly, never with “All compatible modules”.',
  'modules.opsec.body4b': '“100% local” mode (Settings) blocks all of these searches.',

  'modules.problem.network-disabled2':
    '100% local mode is on: modules contact public websites, so they are disabled. Switch back to standard mode in Settings to use them.',
  'modules.addons.problem.network-disabled2':
    '“100% local” network mode: installing and running add-ons is refused.',
  'modules.addons.installError.network-disabled2': '“100% local” network mode: installation refused.',
  'modules.addons.runError.network-disabled2': '“100% local” network mode: add-on refused.',
  'modules.market.hint.localMode2':
    '100% local mode: installing still works, but the module cannot run while the network is off.',
  'settings.profilePhotosDesc2':
    'Each photo is downloaded from the address given by the profile page (any server, often outside the site), from your IP address. “100% local” mode never downloads them.',
  'diag.modeLocal2':
    'Network mode: 100% local — only the internal servers entered in Settings are contacted, apart from the update check (GitHub), which stays on unless you untick it in Settings.',
  'diag.signalingHint2':
    'These servers only match peers together. They only see room names derived from the share code (which a very determined attacker who can see the server could, in theory, recover by exhaustive search) and encrypted messages — never the board content.'
}

export const pl: Record<keyof typeof fr, string> = {
  'tutorial.privacy.text2':
    'Twoje tablice płyną między komputerami uczestników, szyfrowane end-to-end: serwer sygnalizacyjny widzi Twój adres IP, ale nie widzi ani tablic, ani kodu udostępniania. Natomiast wyszukiwanie online wysyła wyszukiwaną wartość do witryn zewnętrznych z Twojego adresu IP. Ta plakietka pokazuje rzeczywisty stan połączenia.',
  'tutorial.privacy.text3':
    'Tablice płyną między komputerami, szyfrowane end-to-end: serwer sygnalizacyjny widzi Twój adres IP i nazwy pokojów wyprowadzone z kodu udostępniania (w teorii do odzyskania), nie treść tablic. Wyszukiwanie online wysyła szukaną wartość do witryn zewnętrznych z Twojego IP. Plakietka pokazuje stan połączenia.',
  'tutorial.modules.text2':
    'Market (ten przycisk lub Narzędzia → Market…) łączy moduły i dodatki oraz przygotowuje środowisko Pythona modułów (Python musi być zainstalowany). Potem kliknij prawym przyciskiem encję: pojawią się zgodne moduły, a ich wyniki trafią na tablicę już połączone, czasem oznaczone „Potwierdzone” lub „Do sprawdzenia”.',
  'tutorial.lookupPrivacy.title': 'Wyszukiwanie opuszcza Twój komputer',
  'tutorial.lookupPrivacy.text':
    'Wyszukiwanie online odpytuje witryny zewnętrzne: widzą one Twój adres IP i wyszukiwaną wartość, a moduły przedstawiają się jako COSINT. Dochodzenie wrażliwe: najpierw włącz VPN obejmujący cały komputer; ukrywa on adres IP, ale nie resztę. Tryb „W pełni lokalny” (Ustawienia) blokuje te wyszukiwania.',

  'modules.opsec.userAgent':
    'Moduły COSINT nie podszywają się pod przeglądarkę: każde zapytanie nosi podpis „cosint” (nagłówek User-Agent, z adresem projektu), podobnie jak pobieranie zdjęć profilowych. Odpytywana witryna może więc rozpoznać, jakie narzędzie się z nią połączyło, nawet przez VPN.',
  'modules.opsec.userAgentPhotos':
    'Znalezione zdjęcia profilowe pobiera COSINT, z podpisem „cosint” (nagłówek User-Agent): witryna, która je udostępnia, może rozpoznać, jakie narzędzie się z nią połączyło, nawet przez VPN.',

  'modules.blocked.rate_limit': 'zbyt wiele zapytań, spróbuj ponownie później',
  'modules.blocked.github_quota': 'wyczerpany limit GitHub, odnowi się w ciągu godziny',
  'modules.blocked.wall_403': 'odmowa dostępu',
  'modules.blocked.captcha': 'wymagana captcha',
  'modules.blocked.cloudflare': 'ochrona antybotowa Cloudflare',
  'modules.blocked.login_required': 'wymagane zalogowanie',

  'modules.outcome.partialReason': '{name}: wynik częściowy ({reason})',
  'modules.outcome.blockedFor': '{name}: zablokowane przez stronę ({reason}) dla „{target}”',

  'profile.privacyNote2':
    'Bez konta i bez serwera centralnego: Twoje tablice pozostają na tym komputerze, dopóki ich nie udostępnisz.',
  'footer.local2': 'Peer-to-peer · szyfrowanie end-to-end',
  'tutorial.introSteps': 'Krótkie kroki, we własnym tempie.',
  'tutorial.share.text2':
    'Udostępnianie tworzy 12-znakowy kod. Współpracownicy go wpisują, czekają w poczekalni, a Ty ich wpuszczasz. Treść płynie między komputerami, szyfrowana end-to-end. Przez serwer przechodzi tylko wtedy, gdy w Ustawieniach wpiszesz serwer TURN, i tam też pozostaje zaszyfrowana.',
  'tutorial.storage.text2':
    'Wszystko zapisuje się na bieżąco na Twoim komputerze. Bez sieci pracujesz dalej: synchronizacja wznowi się sama, gdy współpracownik wróci. W tablicy udostępnionej każdy uczestnik ma pełną kopię. Od czasu do czasu wyeksportuj plik .trace: to Twoja kopia zapasowa.',

  'settings.networkHint2':
    'Kto łączy Twoje komputery ze sobą i z czym aplikacja może się kontaktować. Zawartość tablic płynie między komputerami, szyfrowana end-to-end; przekazywać ją dalej mógłby tylko wpisany poniżej serwer TURN, nadal w postaci zaszyfrowanej.',
  'settings.recapContentDirect':
    'Zawsze bezpośrednio między komputerami, szyfrowana od końca do końca — nie przechodzi przez ŻADEN serwer.',
  'settings.recapContentRelay':
    'Bezpośrednio między komputerami, gdy to możliwe, w przeciwnym razie przez wpisany powyżej serwer TURN; w obu przypadkach szyfrowana od końca do końca.',
  'settings.aboutTagline2':
    'Wspólna tablica OSINT peer-to-peer — Twoje tablice pozostają na komputerach uczestników.',
  'profile.subtitle2':
    'Wybierz pseudonim i kolor. Identyfikują one Twoje wkłady wobec współpracowników, gdy udostępniasz tablicę. Nie tworzy się żadnego konta.',

  'settings.modeLocalDesc2':
    'ŻADNA usługa publiczna nie jest kontaktowana, z wyjątkiem sprawdzania aktualizacji (GitHub), które domyślnie pozostaje włączone: odznacz poniżej „Zachowaj włączone aktualizacje”, aby sieć była naprawdę odizolowana. Aplikacja używa TYLKO wewnętrznych serwerów wpisanych poniżej. Bez prawidłowego adresu udostępnione tablice pozostają offline — nigdy cichego przełączenia na serwery publiczne. Dla sieci zamkniętych (organizacja, administracja…): zobacz folder server/, aby hostować sygnalizację wewnętrznie.',
  'settings.recapVerdictCleanStd':
    'Żaden publiczny serwer łączenia ani aktualizacji nie zostanie skontaktowany: wszystkie powyższe adresy są Twoje. Wyszukiwania online modułów i znalezione przez nie zdjęcia profilowe nadal łączą się z witrynami zewnętrznymi.',
  'settings.orgProfileHint2':
    'Plik .cosint-org dostarczony przez Twoją organizację wstępnie wypełnia za jednym razem tryb w pełni lokalny, adres serwera wewnętrznego i token dostępu. „Importuj profil” wczytuje plik do tego formularza: nic nie jest stosowane przed kliknięciem „Zapisz”. „Eksportuj” zapisuje bieżącą konfigurację do rozdania współpracownikom. Logo i tytuł pojawiają się następnie automatycznie, serwowane przez serwer.',

  'timeline.tabAddedHint2':
    'Kiedy każdy element został dodany do tablicy (data dodania, a nie data wydarzeń).',

  'modules.problem.env-missing2':
    'Środowisko Python COSINT nie jest przygotowane lub jego zależności nie odpowiadają już tej wersji COSINT: kliknij „Przygotuj środowisko Python”. Zależności są ustawiane na dokładnie oczekiwane wersje (w razie potrzeby pobierane), a środowisko jest odtwarzane, jeśli nie nadaje się do użytku.',
  'modules.problem.python-too-new2':
    'Znaleziona wersja Pythona jest zbyt nowa dla silnika modułów: obsługiwane wersje {range}. Zainstaluj jedną z python.org (może działać obok obecnej), a następnie kliknij Sprawdź ponownie — albo wskaż ją przyciskiem „Wybierz Pythona…”.',
  'modules.addons.intro2':
    'Uznane narzędzia OSINT o otwartym kodzie, instalowane na żądanie na tym komputerze (nigdy nie są dołączane do COSINT), każde we własnym folderze i weryfikowane skrótem. Nie są izolowane: działają z Twoimi uprawnieniami i bezpośrednio łączą się z podanymi usługami. Dodatek uruchamia się tylko po jawnym kliknięciu, nigdy przez „Wszystkie zgodne moduły”.',
  'modules.opsec.body4b': 'Tryb „W pełni lokalny” (Ustawienia) blokuje wszystkie te wyszukiwania.',

  'modules.problem.network-disabled2':
    'Tryb „W pełni lokalny” jest włączony: moduły łączą się z publicznymi stronami, więc są wyłączone. Wróć do trybu standardowego w Ustawieniach, aby ich używać.',
  'modules.addons.problem.network-disabled2':
    'Tryb sieci „W pełni lokalny”: instalacja i uruchamianie dodatków są zablokowane.',
  'modules.addons.installError.network-disabled2': 'tryb sieci „W pełni lokalny”: instalacja odrzucona.',
  'modules.addons.runError.network-disabled2': 'tryb sieci „W pełni lokalny”: dodatek odrzucony.',
  'modules.market.hint.localMode2':
    'Tryb „W pełni lokalny”: instalacja jest nadal możliwa, ale modułu nie można uruchomić, dopóki sieć jest wyłączona.',
  'settings.profilePhotosDesc2':
    'Każde zdjęcie jest pobierane spod adresu podanego przez stronę profilu (z dowolnego serwera, często spoza serwisu), z Twojego adresu IP. Tryb „W pełni lokalny” nigdy ich nie pobiera.',
  'diag.modeLocal2':
    'Tryb sieci: w pełni lokalny — kontaktowane są tylko wewnętrzne serwery wpisane w Ustawieniach, z wyjątkiem sprawdzania aktualizacji (GitHub), które pozostaje włączone, dopóki nie odznaczysz tej opcji w Ustawieniach.',
  'diag.signalingHint2':
    'Serwery te tylko kojarzą uczestników ze sobą. Widzą jedynie nazwy pokojów wyprowadzone z kodu udostępniania (które bardzo zdeterminowany atakujący widzący serwer mógłby w teorii odzyskać przeszukaniem wyczerpującym) oraz zaszyfrowane wiadomości — nigdy treści tablicy.'
}
