/**
 * Traductions du lot « onboarding » (v2.0) : bouton Market de l'accueil, assistant des outils de
 * recherche (premier lancement, L9), fenêtre « Nouveautés 2.0 », carte de l'accueil.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier. T-0017 : fichier GELÉ après le socle,
 *    une clé de plus passe par le chef d'orchestre.
 *  Exception : les clés `onboarding.*` créées par T-0017 n'ont jamais été publiées. Après la
 *  relecture adverse, leurs textes faux ont été corrigés SUR PLACE plutôt que doublés d'une clé
 *  neuve (aucune clé morte) : `addons.download` (EA-1 : SourceForge pour ExifTool), `done.opsec`
 *  (B5 : 12 h de silence après une acceptation seulement), `whatsNew.line4` (B9 : une fenêtre
 *  s'ouvre sur l'accueil, pas un tableau). `about.licensesHint` a été retirée (MAIN-3 : Electron
 *  et Chromium ne sont pas dans resources), puis `about.licensesHintWhere` et
 *  `about.licensesError` au profit de `about.licensesHintFolder` et `about.licensesShowError`
 *  (10/12 : le fichier est montré dans son dossier, jamais ouvert).
 *
 * Contenu (T-0017, L9) et qui l'emploie :
 *  - `home.market*` : bouton Market de l'accueil (T-0012), à garder tel quel ;
 *  - `onboarding.title`, `.stepOf`, `.stepAnnounce`, `.skip` et les titres d'écran
 *    `onboarding.<écran>.title` : cadre de l'assistant (OnboardingDialog, onboardingUi) ;
 *  - `onboarding.welcome.*`, `onboarding.done.*` : écrans 1 et 5. Fragments de « Moteur Python :
 *    {state} » : `done.pythonReady` (accordé à « Silnik » en polonais), `.pythonTodo`,
 *    `.pythonPreparing` et `.pythonUnchecked` ({tab} = nom de l'onglet Environnement, « Market › »
 *    est dans le texte), `.pythonMissing` (moteur absent : aucun renvoi, l'onglet n'y peut rien).
 *    `done.toolsNotInstalled` : {tab} = nom de l'onglet Catalogue, où sont les add-ons ;
 *  - `onboarding.noSearchNow`, `onboarding.packs.*` : écran 2 (PacksStep). `onboarding.packs.stoppedRetry` :
 *    {reason} = marketErrorMessage(…), qui finit toujours par un point ;
 *  - `onboarding.env.*` : écran 3 (EnvStep) ; `onboarding.addons.*` : écran 4 (AddonsStep) ;
 *  - `onboarding.chooseTools` : bouton « Choisir mes outils de recherche » (Nouveautés, carte,
 *    Paramètres › À propos) ;
 *  - `onboarding.whatsNew.*` : fenêtre « Nouveautés 2.0 ». `onboarding.whatsNew.title` est AUSSI le
 *    libellé du menu natif Aide (MENU_TEXT de src/main/menuText.ts, recopié au caractère près, sans
 *    « … »). Les lignes ne contiennent aucun nombre ; les noms de menu qu'elles citent (Modules,
 *    Ranger, Fichier › Nouvelle fenêtre) sont ceux de l'interface et du menu natif ;
 *  - `onboarding.card.*`, `onboarding.home.*` : carte « Nouveau en 2.0 » et bouton de l'accueil ;
 *  - `onboarding.about.*` : Paramètres › À propos ; `onboarding.market.*` : bouton du Market.
 *  Réutilisées sans copie : `tutorial.later`, `.start`, `.next`, `.finish`, `common.back`,
 *  `common.retry`, `common.none`, `settings.aboutTutorial`, `modules.env.*`, `modules.addons.risk.*`,
 *  `modules.addons.riskHint.*` (sauf intrusif : `onboarding.addons.intrusiveHint`), `packs.*`.
 *  Pluriels (`.one` / `.few` / `.many`) : à passer par `tn()`. Aucune apostrophe droite ni « @ ».
 *  Le mode local se nomme comme la carte des Paramètres : « 100 % local », “100% local”,
 *  „W pełni lokalny” (T-0033). Polonais non relu par un locuteur natif (D22).
 */
export const fr = {
  // v2.0 (I22) : le Market s'ouvre aussi depuis l'accueil.
  'home.market': 'Market',
  'home.marketTitle': 'Ouvrir le Market : add-ons et modules',

  // ——— Assistant : cadre commun ———
  'onboarding.title': 'Outils de recherche',
  'onboarding.stepOf': 'Étape {index} sur {total}',
  'onboarding.stepAnnounce': 'Étape {index} sur {total} : {title}',
  'onboarding.chooseTools': 'Choisir mes outils de recherche',
  'onboarding.skip': 'Passer',
  'onboarding.noSearchNow':
    'Aucune recherche ne part maintenant : une recherche ne se lance que lorsque vous la demandez, par clic droit sur une entité.',

  // ——— Écran 1 : accueil ———
  'onboarding.welcome.title': 'Choisissez vos outils de recherche',
  'onboarding.welcome.text':
    'COSINT peut interroger pour vous des sources publiques à partir d’un pseudo, d’une adresse e-mail, d’un numéro de téléphone, d’un domaine… Choisissez les packs utiles à vos enquêtes : tout reste modifiable ensuite dans le Market.',
  'onboarding.welcome.scope':
    'Ce choix ne concerne que ce poste ; les résultats ajoutés à un tableau partagé sont visibles de tous ses participants.',
  'onboarding.welcome.local':
    'Les recherches sont bloquées en mode « 100 % local ». Vous pouvez déjà choisir vos outils : ils serviront quand vous repasserez en mode standard (Paramètres).',

  // ——— Écran 2 : packs ———
  'onboarding.packs.title': 'Que voulez-vous rechercher ?',
  'onboarding.packs.intro':
    'Chaque pack regroupe les modules de recherche d’un type d’élément. Cochez ceux qui vous servent ; vous pourrez tout changer plus tard dans le Market.',
  'onboarding.packs.loading': 'Lecture du catalogue des modules…',
  'onboarding.packs.checkAll': 'Tout cocher',
  'onboarding.packs.defaults': 'Choix par défaut',
  'onboarding.packs.defaultsHint':
    'Revient aux packs conseillés, sans aucun module à cocher vous-même. Rien n’est jamais désinstallé.',
  'onboarding.packs.showHosts': 'Voir ce qu’il contacte',
  'onboarding.packs.optInHint': 'Jamais coché d’office : cochez-le si vous en avez besoin ; il s’ajoute avec son pack.',
  'onboarding.packs.optInLocked': 'Cochez d’abord « {pack} ».',
  'onboarding.packs.summaryTitle': 'Au clic sur « {next} » :',
  'onboarding.packs.toInstall.one': '{count} module à ajouter (copie locale, sans réseau)',
  'onboarding.packs.toInstall.few': '{count} modules à ajouter (copie locale, sans réseau)',
  'onboarding.packs.toInstall.many': '{count} modules à ajouter (copie locale, sans réseau)',
  'onboarding.packs.toEnable.one': '{count} module à réactiver',
  'onboarding.packs.toEnable.few': '{count} modules à réactiver',
  'onboarding.packs.toEnable.many': '{count} modules à réactiver',
  'onboarding.packs.toDisable.one': '{count} module à désactiver (jamais supprimé)',
  'onboarding.packs.toDisable.few': '{count} modules à désactiver (jamais supprimés)',
  'onboarding.packs.toDisable.many': '{count} modules à désactiver (jamais supprimés)',
  'onboarding.packs.noChange': 'Rien ne change : vos modules restent tels quels.',
  'onboarding.packs.applying': 'Application de vos choix…',
  'onboarding.packs.applyError': 'Vos choix n’ont pas été appliqués. {reason}',
  'onboarding.packs.failed.one': '{count} module n’a pas pu être ajouté : il reste disponible dans le Market.',
  'onboarding.packs.failed.few': '{count} modules n’ont pas pu être ajoutés : ils restent disponibles dans le Market.',
  'onboarding.packs.failed.many': '{count} modules n’ont pas pu être ajoutés : ils restent disponibles dans le Market.',
  'onboarding.packs.stoppedRetry': 'Copie interrompue sur « {name} ». {reason} « Suivant » reprend les modules restants.',

  // ——— Écran 3 : moteur Python ———
  'onboarding.env.title': 'Préparer le moteur de recherche',
  'onboarding.env.intro':
    'Les recherches utilisent Python sur votre ordinateur. COSINT crée son propre environnement, sans toucher à votre Python.',
  'onboarding.env.checking': 'Vérification de Python…',
  'onboarding.env.toPrepare.one':
    'L’environnement de recherche est à préparer (ou à remettre à jour) : COSINT télécharge {count} paquet Python vérifié (environ 1 à 3 minutes) ; les serveurs de téléchargement de Python (PyPI) verront votre adresse IP.',
  'onboarding.env.toPrepare.few':
    'L’environnement de recherche est à préparer (ou à remettre à jour) : COSINT télécharge {count} paquets Python vérifiés (environ 1 à 3 minutes) ; les serveurs de téléchargement de Python (PyPI) verront votre adresse IP.',
  'onboarding.env.toPrepare.many':
    'L’environnement de recherche est à préparer (ou à remettre à jour) : COSINT télécharge {count} paquets Python vérifiés (environ 1 à 3 minutes) ; les serveurs de téléchargement de Python (PyPI) verront votre adresse IP.',
  'onboarding.env.linuxTip': 'Linux (Debian, Ubuntu) : {command}',
  'onboarding.env.keepsRunning':
    'Vous pouvez fermer l’assistant : la préparation continue et reste visible dans Market › {tab}.',
  'onboarding.env.later': 'Rien ne presse : vous pourrez aussi préparer le moteur plus tard, dans Market › {tab}.',

  // ——— Écran 4 : outils externes (add-ons) ———
  'onboarding.addons.title': 'Outils externes (facultatif)',
  'onboarding.addons.intro':
    'Ce sont des logiciels libres écrits par d’autres. Ils s’installent depuis Internet et tournent avec vos droits, sans bac à sable. Aucun n’est coché d’office, et chacun vous demandera votre accord avant de s’installer.',
  'onboarding.addons.download':
    'Le téléchargement passe par PyPI, GitHub ou SourceForge selon l’outil ; ces serveurs verront votre adresse IP.',
  'onboarding.addons.loading': 'Lecture de l’état des outils externes…',
  'onboarding.addons.none': 'Aucun outil externe pour les packs choisis.',
  'onboarding.addons.needsPython': 'Exige Python {range}',
  'onboarding.addons.intrusiveHint':
    'Il soumet la valeur recherchée à des formulaires de sites tiers (inscription, connexion) ; ces sites voient la requête depuis votre adresse IP et peuvent la noter, la bloquer ou la signaler. Une confirmation vous est demandée avant de le lancer.',
  'onboarding.addons.install': 'Installer les outils cochés',
  'onboarding.addons.progress': 'Installation de {name} ({index} sur {total})…',
  'onboarding.addons.declined': '{name} : installation refusée, passage à l’outil suivant.',
  'onboarding.addons.pythonRefused':
    '{name} refuse votre Python ({detail}) : il lui faut Python {range}. Installez cette version à côté, puis réessayez depuis le Market.',
  'onboarding.addons.stopped': 'Installation arrêtée : les outils restants n’ont pas été installés.',
  'onboarding.addons.later': 'Vous pourrez aussi les installer plus tard, depuis le Market.',

  // ——— Écran 5 : récapitulatif ———
  'onboarding.done.title': 'C’est prêt',
  'onboarding.done.packs': 'Packs : {list}',
  'onboarding.done.modules': 'Modules ajoutés : {added} · réactivés : {enabled} · désactivés : {disabled}',
  'onboarding.done.python': 'Moteur Python : {state}',
  'onboarding.done.pythonReady': 'prêt',
  'onboarding.done.pythonTodo': 'à préparer (Market › {tab})',
  'onboarding.done.pythonPreparing': 'préparation en cours (suivi dans Market › {tab})',
  'onboarding.done.pythonUnchecked': 'pas encore vérifié (Market › {tab})',
  'onboarding.done.pythonMissing': 'absent de cette installation (dossier cosint)',
  'onboarding.done.tools': 'Outils externes : {list}',
  'onboarding.done.toolsNotInstalled': 'Non installés : {list} (à reprendre dans Market › {tab})',
  'onboarding.done.local':
    'Recherches en ligne bloquées tant que le mode « 100 % local » est actif. Le moteur Python et les outils externes se préparent dans le Market, en mode standard.',
  'onboarding.done.opsec':
    'Avant une recherche en ligne, un rappel vous dit que les sites interrogés voient votre adresse IP (VPN conseillé). Une fois accepté, il ne revient pas pendant 12 heures. Cet assistant ne l’accepte jamais à votre place.',
  'onboarding.done.opsecHidden':
    'Le rappel sur l’adresse IP et le VPN est masqué : vous pouvez le réactiver dans {settings} › {network}. Cet assistant ne l’accepte jamais à votre place.',
  'onboarding.done.tip': 'Pour lancer une recherche : clic droit sur une entité › {modules}.',
  'onboarding.done.openMarket': 'Ouvrir le Market',

  // ——— Nouveautés 2.0 (menu Aide, carte de l'accueil) ———
  'onboarding.whatsNew.title': 'Nouveautés 2.0',
  'onboarding.whatsNew.line1':
    'Modules de recherche : clic droit sur une entité › Modules interroge des sources publiques, et les résultats arrivent reliés sur le tableau.',
  'onboarding.whatsNew.line2':
    'Market : modules, outils externes et environnement Python au même endroit, regroupés par packs.',
  'onboarding.whatsNew.line3': 'Ranger : le tableau se range d’un clic, par liens, par type ou par date.',
  'onboarding.whatsNew.line4':
    'Plusieurs fenêtres : Fichier › Nouvelle fenêtre ouvre une seconde fenêtre, pour travailler sur un autre tableau à côté.',
  'onboarding.whatsNew.line5':
    'Un rappel, que vous pouvez masquer, signale avant les recherches en ligne que les sites interrogés voient votre adresse IP (VPN conseillé). En mode « 100 % local », aucune recherche ne part.',
  'onboarding.whatsNew.tutorialHint': 'Le tutoriel a de nouvelles étapes : Ranger, modules de recherche.',

  // ——— Carte « Nouveau en 2.0 » et bouton de l'accueil ———
  'onboarding.card.title': 'Nouveau en 2.0',
  'onboarding.card.text':
    'Des modules de recherche interrogent des sources publiques depuis le tableau. Choisissez ceux qui vous servent : aucune recherche ne part sans votre clic.',
  'onboarding.card.dismiss': 'Masquer',
  'onboarding.home.tools': 'Outils de recherche',
  'onboarding.home.toolsHint': 'Choisir les modules et les outils externes de ce poste',
  'onboarding.home.toolsPending': 'Outils de recherche pas encore choisis',

  // ——— Paramètres › À propos ———
  'onboarding.about.chooseToolsHint': 'Rouvre l’assistant : packs de modules, environnement Python, outils externes.',
  'onboarding.about.licenses': 'Licences des logiciels tiers',
  'onboarding.about.licensesHintFolder':
    'Montre THIRD_PARTY.md, livré avec COSINT, sélectionné dans son dossier ; ce fichier indique où se trouve chacun des autres fichiers de licence.',
  'onboarding.about.licensesShowError': 'Le fichier des licences n’a pas pu être montré dans son dossier.',

  // ——— Market ———
  'onboarding.market.byPack': 'Par pack…',
  'onboarding.market.byPackHint': 'Choisir les modules par pack, avec l’assistant des outils de recherche'
} as const

export const en: Record<keyof typeof fr, string> = {
  'home.market': 'Market',
  'home.marketTitle': 'Open the Market: add-ons and modules',

  'onboarding.title': 'Search tools',
  'onboarding.stepOf': 'Step {index} of {total}',
  'onboarding.stepAnnounce': 'Step {index} of {total}: {title}',
  'onboarding.chooseTools': 'Choose my search tools',
  'onboarding.skip': 'Skip',
  'onboarding.noSearchNow': 'No search runs now: a search only starts when you ask for it, by right-clicking an entity.',

  'onboarding.welcome.title': 'Choose your search tools',
  'onboarding.welcome.text':
    'COSINT can query public sources for you from a username, an email address, a phone number, a domain… Choose the packs your investigations need: you can change everything later in the Market.',
  'onboarding.welcome.scope':
    'This choice only applies to this computer; results added to a shared board are visible to all its participants.',
  'onboarding.welcome.local':
    'Searches are blocked in “100% local” mode. You can already choose your tools: they will work once you switch back to standard mode (Settings).',

  'onboarding.packs.title': 'What do you want to search for?',
  'onboarding.packs.intro':
    'Each pack groups the search modules for one kind of item. Check the ones you need; you can change everything later in the Market.',
  'onboarding.packs.loading': 'Reading the module catalogue…',
  'onboarding.packs.checkAll': 'Check all',
  'onboarding.packs.defaults': 'Default choice',
  'onboarding.packs.defaultsHint':
    'Goes back to the recommended packs, with no module you add yourself. Nothing is ever uninstalled.',
  'onboarding.packs.showHosts': 'See what it contacts',
  'onboarding.packs.optInHint': 'Never checked for you: check it if you need it; it is added with its pack.',
  'onboarding.packs.optInLocked': 'Check “{pack}” first.',
  'onboarding.packs.summaryTitle': 'When you click “{next}”:',
  'onboarding.packs.toInstall.one': '{count} module to add (local copy, no network)',
  'onboarding.packs.toInstall.few': '{count} modules to add (local copy, no network)',
  'onboarding.packs.toInstall.many': '{count} modules to add (local copy, no network)',
  'onboarding.packs.toEnable.one': '{count} module to turn back on',
  'onboarding.packs.toEnable.few': '{count} modules to turn back on',
  'onboarding.packs.toEnable.many': '{count} modules to turn back on',
  'onboarding.packs.toDisable.one': '{count} module to turn off (never deleted)',
  'onboarding.packs.toDisable.few': '{count} modules to turn off (never deleted)',
  'onboarding.packs.toDisable.many': '{count} modules to turn off (never deleted)',
  'onboarding.packs.noChange': 'Nothing changes: your modules stay as they are.',
  'onboarding.packs.applying': 'Applying your choices…',
  'onboarding.packs.applyError': 'Your choices were not applied. {reason}',
  'onboarding.packs.failed.one': '{count} module could not be added: it is still available in the Market.',
  'onboarding.packs.failed.few': '{count} modules could not be added: they are still available in the Market.',
  'onboarding.packs.failed.many': '{count} modules could not be added: they are still available in the Market.',
  'onboarding.packs.stoppedRetry': 'Copy stopped at “{name}”. {reason} “Next” picks up the remaining modules.',

  'onboarding.env.title': 'Prepare the search engine',
  'onboarding.env.intro':
    'Searches use Python on your computer. COSINT creates its own environment and leaves your Python untouched.',
  'onboarding.env.checking': 'Checking Python…',
  'onboarding.env.toPrepare.one':
    'The search environment needs to be prepared (or updated): COSINT downloads {count} verified Python package (about 1 to 3 minutes); Python’s download servers (PyPI) will see your IP address.',
  'onboarding.env.toPrepare.few':
    'The search environment needs to be prepared (or updated): COSINT downloads {count} verified Python packages (about 1 to 3 minutes); Python’s download servers (PyPI) will see your IP address.',
  'onboarding.env.toPrepare.many':
    'The search environment needs to be prepared (or updated): COSINT downloads {count} verified Python packages (about 1 to 3 minutes); Python’s download servers (PyPI) will see your IP address.',
  'onboarding.env.linuxTip': 'Linux (Debian, Ubuntu): {command}',
  'onboarding.env.keepsRunning': 'You can close the assistant: the preparation goes on and stays visible in Market › {tab}.',
  'onboarding.env.later': 'No rush: you can also prepare the engine later, in Market › {tab}.',

  'onboarding.addons.title': 'External tools (optional)',
  'onboarding.addons.intro':
    'These are free software written by others. They are installed from the Internet and run with your rights, without a sandbox. None is checked for you, and each one asks for your consent before it installs.',
  'onboarding.addons.download':
    'The download goes through PyPI, GitHub or SourceForge depending on the tool; these servers will see your IP address.',
  'onboarding.addons.loading': 'Reading the state of the external tools…',
  'onboarding.addons.none': 'No external tool for the chosen packs.',
  'onboarding.addons.needsPython': 'Needs Python {range}',
  'onboarding.addons.intrusiveHint':
    'It submits the searched value to third-party site forms (sign-up, login); these sites see the request from your IP address and may log, block or report it. You are asked to confirm before it runs.',
  'onboarding.addons.install': 'Install the checked tools',
  'onboarding.addons.progress': 'Installing {name} ({index} of {total})…',
  'onboarding.addons.declined': '{name}: installation declined, moving on to the next tool.',
  'onboarding.addons.pythonRefused':
    '{name} refuses your Python ({detail}): it needs Python {range}. Install that version alongside, then try again from the Market.',
  'onboarding.addons.stopped': 'Installation stopped: the remaining tools were not installed.',
  'onboarding.addons.later': 'You can also install them later, from the Market.',

  'onboarding.done.title': 'All set',
  'onboarding.done.packs': 'Packs: {list}',
  'onboarding.done.modules': 'Modules added: {added} · turned back on: {enabled} · turned off: {disabled}',
  'onboarding.done.python': 'Python engine: {state}',
  'onboarding.done.pythonReady': 'ready',
  'onboarding.done.pythonTodo': 'to prepare (Market › {tab})',
  'onboarding.done.pythonPreparing': 'being prepared (progress in Market › {tab})',
  'onboarding.done.pythonUnchecked': 'not checked yet (Market › {tab})',
  'onboarding.done.pythonMissing': 'missing from this installation (cosint folder)',
  'onboarding.done.tools': 'External tools: {list}',
  'onboarding.done.toolsNotInstalled': 'Not installed: {list} (to retry from Market › {tab})',
  'onboarding.done.local':
    'Online searches stay blocked while “100% local” mode is on. The Python engine and external tools are prepared from the Market, in standard mode.',
  'onboarding.done.opsec':
    'Before an online search, a reminder tells you that the sites queried see your IP address (VPN advised). Once accepted, it does not come back for 12 hours. This assistant never accepts it for you.',
  'onboarding.done.opsecHidden':
    'The IP address and VPN reminder is hidden: you can turn it back on in {settings} › {network}. This assistant never accepts it for you.',
  'onboarding.done.tip': 'To run a search: right-click an entity › {modules}.',
  'onboarding.done.openMarket': 'Open the Market',

  'onboarding.whatsNew.title': 'What’s new in 2.0',
  'onboarding.whatsNew.line1':
    'Search modules: right-click an entity › Modules queries public sources, and the results land linked on the board.',
  'onboarding.whatsNew.line2': 'Market: modules, external tools and the Python environment in one place, grouped in packs.',
  'onboarding.whatsNew.line3': 'Arrange: tidy the board in one click, by links, by type or by date.',
  'onboarding.whatsNew.line4':
    'Several windows: File › New window opens a second window, to work on another board alongside.',
  'onboarding.whatsNew.line5':
    'A reminder, which you can hide, warns before online searches that the sites queried see your IP address (VPN advised). In “100% local” mode, no search goes out.',
  'onboarding.whatsNew.tutorialHint': 'The tutorial has new steps: Arrange, search modules.',

  'onboarding.card.title': 'New in 2.0',
  'onboarding.card.text':
    'Search modules query public sources from the board. Choose the ones you need: no search goes out without your click.',
  'onboarding.card.dismiss': 'Hide',
  'onboarding.home.tools': 'Search tools',
  'onboarding.home.toolsHint': 'Choose this computer’s modules and external tools',
  'onboarding.home.toolsPending': 'Search tools not chosen yet',

  'onboarding.about.chooseToolsHint': 'Reopens the assistant: module packs, Python environment, external tools.',
  'onboarding.about.licenses': 'Third-party licences',
  'onboarding.about.licensesHintFolder':
    'Shows THIRD_PARTY.md, shipped with COSINT, selected in its folder; this file says where each of the other licence files is.',
  'onboarding.about.licensesShowError': 'The licence file could not be shown in its folder.',

  'onboarding.market.byPack': 'By pack…',
  'onboarding.market.byPackHint': 'Choose modules by pack, with the search tools assistant'
}

export const pl: Record<keyof typeof fr, string> = {
  'home.market': 'Market',
  'home.marketTitle': 'Otwórz Market: dodatki i moduły',

  'onboarding.title': 'Narzędzia wyszukiwania',
  'onboarding.stepOf': 'Krok {index} z {total}',
  'onboarding.stepAnnounce': 'Krok {index} z {total}: {title}',
  'onboarding.chooseTools': 'Wybierz narzędzia wyszukiwania',
  'onboarding.skip': 'Pomiń',
  'onboarding.noSearchNow':
    'Teraz nie rusza żadne wyszukiwanie: wyszukiwanie uruchamia się tylko na Twoje żądanie, po kliknięciu encji prawym przyciskiem.',

  'onboarding.welcome.title': 'Wybierz swoje narzędzia wyszukiwania',
  'onboarding.welcome.text':
    'COSINT może za Ciebie odpytywać publiczne źródła na podstawie pseudonimu, adresu e-mail, numeru telefonu, domeny… Wybierz pakiety przydatne w Twoich dochodzeniach: wszystko zmienisz później w Markecie.',
  'onboarding.welcome.scope':
    'Ten wybór dotyczy tylko tego komputera; wyniki dodane do udostępnionej tablicy widzą wszyscy jej uczestnicy.',
  'onboarding.welcome.local':
    'W trybie „W pełni lokalny” wyszukiwania są zablokowane. Możesz już wybrać narzędzia: zadziałają po powrocie do trybu standardowego (Ustawienia).',

  'onboarding.packs.title': 'Czego chcesz szukać?',
  'onboarding.packs.intro':
    'Każdy pakiet grupuje moduły wyszukiwania dla jednego rodzaju elementu. Zaznacz te, których potrzebujesz; wszystko zmienisz później w Markecie.',
  'onboarding.packs.loading': 'Odczyt katalogu modułów…',
  'onboarding.packs.checkAll': 'Zaznacz wszystkie',
  'onboarding.packs.defaults': 'Wybór domyślny',
  'onboarding.packs.defaultsHint':
    'Przywraca zalecane pakiety, bez modułów do dodania samodzielnie. Nic nigdy nie jest odinstalowywane.',
  'onboarding.packs.showHosts': 'Pokaż, z czym się łączy',
  'onboarding.packs.optInHint':
    'Nigdy nie jest zaznaczany automatycznie: zaznacz go, jeśli go potrzebujesz; zostanie dodany razem ze swoim pakietem.',
  'onboarding.packs.optInLocked': 'Najpierw zaznacz „{pack}”.',
  'onboarding.packs.summaryTitle': 'Po kliknięciu „{next}”:',
  'onboarding.packs.toInstall.one': '{count} moduł do dodania (kopia lokalna, bez sieci)',
  'onboarding.packs.toInstall.few': '{count} moduły do dodania (kopia lokalna, bez sieci)',
  'onboarding.packs.toInstall.many': '{count} modułów do dodania (kopia lokalna, bez sieci)',
  'onboarding.packs.toEnable.one': '{count} moduł do ponownego włączenia',
  'onboarding.packs.toEnable.few': '{count} moduły do ponownego włączenia',
  'onboarding.packs.toEnable.many': '{count} modułów do ponownego włączenia',
  'onboarding.packs.toDisable.one': '{count} moduł do wyłączenia (nigdy nie jest usuwany)',
  'onboarding.packs.toDisable.few': '{count} moduły do wyłączenia (nigdy nie są usuwane)',
  'onboarding.packs.toDisable.many': '{count} modułów do wyłączenia (nigdy nie są usuwane)',
  'onboarding.packs.noChange': 'Nic się nie zmienia: moduły zostają bez zmian.',
  'onboarding.packs.applying': 'Zapisywanie wyborów…',
  'onboarding.packs.applyError': 'Twoje wybory nie zostały zastosowane. {reason}',
  'onboarding.packs.failed.one': 'Nie udało się dodać {count} modułu: nadal jest dostępny w Markecie.',
  'onboarding.packs.failed.few': 'Nie udało się dodać {count} modułów: nadal są dostępne w Markecie.',
  'onboarding.packs.failed.many': 'Nie udało się dodać {count} modułów: nadal są dostępne w Markecie.',
  'onboarding.packs.stoppedRetry': 'Kopiowanie przerwane na „{name}”. {reason} „Dalej” wznawia pozostałe moduły.',

  'onboarding.env.title': 'Przygotuj silnik wyszukiwania',
  'onboarding.env.intro':
    'Wyszukiwania używają Pythona na Twoim komputerze. COSINT tworzy własne środowisko i nie zmienia Twojego Pythona.',
  'onboarding.env.checking': 'Sprawdzanie Pythona…',
  'onboarding.env.toPrepare.one':
    'Środowisko wyszukiwania trzeba przygotować (lub zaktualizować): COSINT pobiera {count} zweryfikowany pakiet Pythona (około 1–3 minut); serwery pobierania Pythona (PyPI) zobaczą Twój adres IP.',
  'onboarding.env.toPrepare.few':
    'Środowisko wyszukiwania trzeba przygotować (lub zaktualizować): COSINT pobiera {count} zweryfikowane pakiety Pythona (około 1–3 minut); serwery pobierania Pythona (PyPI) zobaczą Twój adres IP.',
  'onboarding.env.toPrepare.many':
    'Środowisko wyszukiwania trzeba przygotować (lub zaktualizować): COSINT pobiera {count} zweryfikowanych pakietów Pythona (około 1–3 minut); serwery pobierania Pythona (PyPI) zobaczą Twój adres IP.',
  'onboarding.env.linuxTip': 'Linux (Debian, Ubuntu): {command}',
  'onboarding.env.keepsRunning':
    'Możesz zamknąć asystenta: przygotowanie trwa dalej i pozostaje widoczne w Market › {tab}.',
  'onboarding.env.later': 'Bez pośpiechu: silnik możesz też przygotować później, w Market › {tab}.',

  'onboarding.addons.title': 'Narzędzia zewnętrzne (opcjonalne)',
  'onboarding.addons.intro':
    'To wolne oprogramowanie napisane przez innych. Instaluje się z internetu i działa z Twoimi uprawnieniami, bez piaskownicy. Żadne nie jest zaznaczone automatycznie, a każde poprosi o Twoją zgodę przed instalacją.',
  'onboarding.addons.download':
    'Pobieranie odbywa się przez PyPI, GitHub lub SourceForge, zależnie od narzędzia; te serwery zobaczą Twój adres IP.',
  'onboarding.addons.loading': 'Odczyt stanu narzędzi zewnętrznych…',
  'onboarding.addons.none': 'Brak narzędzi zewnętrznych dla wybranych pakietów.',
  'onboarding.addons.needsPython': 'Wymaga Pythona {range}',
  'onboarding.addons.intrusiveHint':
    'Przesyła szukaną wartość do formularzy zewnętrznych serwisów (rejestracja, logowanie); serwisy widzą to zapytanie z Twojego adresu IP i mogą je rejestrować, blokować lub zgłaszać. Przed uruchomieniem zostaniesz poproszony o potwierdzenie.',
  'onboarding.addons.install': 'Zainstaluj zaznaczone narzędzia',
  'onboarding.addons.progress': 'Instalowanie {name} ({index} z {total})…',
  'onboarding.addons.declined': '{name}: instalacja odrzucona, przejście do następnego narzędzia.',
  'onboarding.addons.pythonRefused':
    '{name} nie akceptuje Twojego Pythona ({detail}): wymaga Pythona {range}. Zainstaluj tę wersję obok, a potem spróbuj ponownie z Marketu.',
  'onboarding.addons.stopped': 'Instalacja przerwana: pozostałe narzędzia nie zostały zainstalowane.',
  'onboarding.addons.later': 'Możesz je też zainstalować później, z Marketu.',

  'onboarding.done.title': 'Gotowe',
  'onboarding.done.packs': 'Pakiety: {list}',
  'onboarding.done.modules': 'Dodane moduły: {added} · ponownie włączone: {enabled} · wyłączone: {disabled}',
  'onboarding.done.python': 'Silnik Pythona: {state}',
  'onboarding.done.pythonReady': 'gotowy',
  'onboarding.done.pythonTodo': 'do przygotowania (Market › {tab})',
  'onboarding.done.pythonPreparing': 'trwa przygotowanie (postęp w Market › {tab})',
  'onboarding.done.pythonUnchecked': 'jeszcze niesprawdzony (Market › {tab})',
  'onboarding.done.pythonMissing': 'brak w tej instalacji (folder cosint)',
  'onboarding.done.tools': 'Narzędzia zewnętrzne: {list}',
  'onboarding.done.toolsNotInstalled': 'Niezainstalowane: {list} (do ponowienia w Market › {tab})',
  'onboarding.done.local':
    'Wyszukiwania online są zablokowane, dopóki włączony jest tryb „W pełni lokalny”. Silnik Pythona i narzędzia zewnętrzne przygotujesz w Markecie, w trybie standardowym.',
  'onboarding.done.opsec':
    'Przed wyszukiwaniem online przypomnienie mówi Ci, że odpytywane serwisy widzą Twój adres IP (zalecany VPN). Po zaakceptowaniu nie wraca przez 12 godzin. Ten asystent nigdy nie akceptuje go za Ciebie.',
  'onboarding.done.opsecHidden':
    'Przypomnienie o adresie IP i VPN jest ukryte: możesz je ponownie włączyć w {settings} › {network}. Ten asystent nigdy nie akceptuje go za Ciebie.',
  'onboarding.done.tip': 'Aby uruchomić wyszukiwanie: kliknij encję prawym przyciskiem › {modules}.',
  'onboarding.done.openMarket': 'Otwórz Market',

  'onboarding.whatsNew.title': 'Nowości w wersji 2.0',
  'onboarding.whatsNew.line1':
    'Moduły wyszukiwania: prawy przycisk na encji › Moduły odpytuje publiczne źródła, a wyniki trafiają na tablicę jako powiązane elementy.',
  'onboarding.whatsNew.line2':
    'Market: moduły, narzędzia zewnętrzne i środowisko Pythona w jednym miejscu, pogrupowane w pakiety.',
  'onboarding.whatsNew.line3': 'Uporządkuj: tablica porządkuje się jednym kliknięciem, według powiązań, typu lub daty.',
  'onboarding.whatsNew.line4': 'Wiele okien: Plik › Nowe okno otwiera drugie okno, by pracować obok na innej tablicy.',
  'onboarding.whatsNew.line5':
    'Przypomnienie, które można ukryć, ostrzega przed wyszukiwaniami online, że odpytywane serwisy widzą Twój adres IP (zalecany VPN). W trybie „W pełni lokalny” żadne wyszukiwanie nie wychodzi.',
  'onboarding.whatsNew.tutorialHint': 'Samouczek ma nowe kroki: Uporządkuj, moduły wyszukiwania.',

  'onboarding.card.title': 'Nowość w wersji 2.0',
  'onboarding.card.text':
    'Moduły wyszukiwania odpytują publiczne źródła z poziomu tablicy. Wybierz te, których potrzebujesz: żadne wyszukiwanie nie rusza bez Twojego kliknięcia.',
  'onboarding.card.dismiss': 'Ukryj',
  'onboarding.home.tools': 'Narzędzia wyszukiwania',
  'onboarding.home.toolsHint': 'Wybierz moduły i narzędzia zewnętrzne tego komputera',
  'onboarding.home.toolsPending': 'Narzędzia wyszukiwania jeszcze niewybrane',

  'onboarding.about.chooseToolsHint':
    'Ponownie otwiera asystenta: pakiety modułów, środowisko Pythona, narzędzia zewnętrzne.',
  'onboarding.about.licenses': 'Licencje oprogramowania zewnętrznego',
  'onboarding.about.licensesHintFolder':
    'Pokazuje plik THIRD_PARTY.md dostarczany z COSINT, zaznaczony w jego folderze; ten plik wskazuje, gdzie leżą pozostałe pliki licencji.',
  'onboarding.about.licensesShowError': 'Nie udało się pokazać pliku licencji w jego folderze.',

  'onboarding.market.byPack': 'Według pakietu…',
  'onboarding.market.byPackHint': 'Wybierz moduły według pakietu, z asystentem narzędzi wyszukiwania'
}
