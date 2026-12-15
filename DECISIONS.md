# DECISIONS.md — Décisions prises pendant le développement

Ce fichier consigne toutes les décisions techniques ou produit prises en cours de route,
lorsque la spécification laissait un choix ouvert ou présentait une contradiction.

## Architecture & outillage

1. **electron-vite** comme outil de dev/build (au lieu d'un webpack maison) : intégration
   native Electron + Vite + TypeScript, HMR pour le renderer, sorties séparées
   main/preload/renderer. C'est l'option la plus simple et la plus robuste en 2026.
2. **React Flow (@xyflow/react v12)** retenu, pas tldraw : React Flow couvre tous les
   besoins §6 (nœuds custom, connexions par poignées, multi-sélection, mini-carte,
   zoom/pan, `hidden` sur les nœuds pour les filtres) avec un modèle de données simple
   à mapper sur Yjs. tldraw impose son propre store et sa propre persistance, ce qui
   ferait doublon avec Yjs et compliquerait la synchro.
3. **Pas de `"type": "module"`** dans package.json : electron-vite produit alors du CJS
   pour main/preload, le mode le plus robuste avec Electron + `sandbox: true`.
4. **CSP stricte injectée uniquement au build de production** (plugin Vite
   `transformIndexHtml`). En dev, react-refresh et le client HMR de Vite nécessitent des
   scripts inline incompatibles avec `script-src 'self'`. La CSP de production interdit
   tout script non local, tout iframe, tout formulaire. Défense en profondeur côté main :
   `setWindowOpenHandler` → deny, `will-navigate` bloqué, permissions refusées.
5. **Rendu markdown : mini-moteur maison** (gras, italique, listes, échappement HTML
   systématique) plutôt qu'une dépendance type marked/DOMPurify. Le sous-ensemble requis
   (§3 : gras, italique, listes) est trivial ; un moteur maison de ~60 lignes qui échappe
   TOUT le HTML source élimine par construction le risque d'injection (contexte OSINT).
6. **Pas de récupération de favicon pour les nœuds Lien** (l'icône générique est
   utilisée systématiquement). La spec §3 dit « favicon si récupérable » mais la spec §8
   exige « aucun appel réseau autre que la signalisation WebRTC et le STUN ». Récupérer
   un favicon contacterait le domaine investigué depuis le poste de l'enquêteur — une
   fuite OPSEC inacceptable en contexte OSINT. La sécurité (§8) prime.

## Modèle de données & synchro

7. **Nœuds et connexions stockés en Y.Map imbriquées** (un Y.Map par nœud/edge, champ
   par champ) : permet la fusion CRDT au niveau du champ (deux utilisateurs modifiant
   couleur et position du même nœud ne se marchent pas dessus). Les commentaires sont
   des objets JS figés (immuables une fois créés) dans un Y.Map.
8. **Identifiant local d'un tableau = roomId dérivé du code de partage.** La base
   y-indexeddb s'appelle `cosint-<roomId>`. Le registre des tableaux récents
   (localStorage) stocke `{roomId, shareCode, title, lastOpenedAt}` — le code doit être
   conservé localement pour rester affichable dans le menu « Partage » (exigence §4).
9. **Limite de 5 participants : application « au mieux » (best-effort).** En P2P pur,
   aucun serveur ne peut faire respecter une limite. Implémentation : au moment de
   rejoindre, si l'awareness compte déjà 5 participants, l'app se déconnecte et affiche
   « Tableau complet (5/5) ». Un client malveillant pourrait l'ignorer — documenté dans
   le README comme limite connue.
10. **Undo/redo par utilisateur** : `Y.UndoManager` avec `trackedOrigins` limité à
    l'origine locale (`localOrigin`), donc Ctrl+Z n'annule jamais les modifications d'un
    collègue. `captureTimeout` par défaut (500 ms) pour fusionner les micro-mouvements
    de drag.
11. **Position mise à jour pendant le drag** (throttlée) et non seulement au drop :
    les collègues voient le nœud bouger en direct ; le coût CRDT est acceptable
    (fusion des transactions par captureTimeout côté undo).
12. **Groupe/zone = nœud d'arrière-plan purement visuel** (zIndex négatif, pas de
    parentage React Flow) : déplacer un groupe ne déplace pas les nœuds qu'il recouvre.
    La spec §3 le décrit comme « rectangle coloré en arrière-plan pour regrouper
    visuellement » — le parentage (drag groupé) est noté comme évolution v2.

## Codes de partage & crypto

13. **Alphabet des codes : `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`** (32 symboles, sans
    0/O/1/I ; « l » minuscule est normalisé en « L » majuscule à la saisie). 32 = 2⁵ →
    échantillonnage uniforme direct de `crypto.getRandomValues`, 12 caractères = 60 bits
    d'entropie.
14. **Dérivation : HKDF-SHA-256** (WebCrypto), sel constant `COSINT-v1`,
    `info = "room-id"` → identifiant de room (16 octets, base64url, préfixe `cosint-`),
    `info = "enc-key"` → clé de chiffrement (32 octets, base64url) passée comme
    `password` à y-webrtc. HKDF est préféré à PBKDF2 : le code a déjà 60 bits d'entropie
    aléatoire uniforme, l'étirement de clé n'apporte rien ; HKDF garantit la séparation
    de domaines room/clé. La room ne révèle rien sur la clé (fonctions à sens unique,
    contextes distincts). *Revu depuis : face à une recherche exhaustive sur 60 bits,
    faite par qui voit le nom de salle, un étirement de clé augmenterait le coût de
    l'attaque. La limite est documentée, non corrigée (décision 134 de la section
    v2.0.0, §20).*
15. **Serveurs de signalisation par défaut** : `wss://signaling.yjs.dev` et
    `wss://y-webrtc-eu.fly.dev` (les anciens serveurs Heroku de la doc y-webrtc sont
    morts). Champ « serveur personnalisé » dans les Paramètres (exigence §2).

## Produit / UI

16. **Import `.trace`** : génère toujours un nouveau code de partage (exigence §7) ;
    le tableau importé devient un tableau local indépendant.
17. **Filtres (tags/couleurs)** : les nœuds non concernés sont masqués (`hidden` React
    Flow), ainsi que les connexions dont une extrémité est masquée — comportement
    « afficher seulement » demandé par la spec, plutôt qu'un simple estompage.
18. **Thème sombre par défaut**, thème clair en option dans les Paramètres (§10.6),
    via variables CSS sur `:root[data-theme]`.
19. **Icône applicative générée par script maison** (`scripts/generate-icon.mjs`,
    PNG encodé à la main + conteneur ICO, zéro dépendance) — evite d'embarquer un
    binaire opaque dans le dépôt.
20. **Images : compression automatique** au-delà de 2 Mo via canvas (redimensionnement
    + JPEG qualité décroissante) ; refus au-delà de 8 Mo à la source. Les images
    converties perdent la transparence si conversion JPEG nécessaire (compromis taille).

## Correctifs issus de la revue multi-agents

Une revue automatisée (5 dimensions : sécurité Electron, correction Yjs, conformité
spec, français/UI, correction React) suivie d'une vérification adversariale a produit
24 findings confirmés, tous corrigés :

21. **Sécurité IPC — assainissement des chemins de sauvegarde** : `defaultName` venant
    du renderer (zone non fiable sous sandbox) est désormais réduit côté main à un nom
    de base assaini (`win32.basename` + purge des caractères de chemin), l'extension
    attendue est forcée, et le chemin est ancré dans `Documents`. Empêche un renderer
    compromis de pré-pointer un dialogue « Enregistrer sous » vers un chemin/nom/extension
    arbitraires (ex. un `.bat` dans le dossier Démarrage). Plafond de taille ajouté.
22. **Nœud image — n'affiche qu'une `data:image/`** : une URL http distante injectée par
    un pair n'est plus jamais posée en `src` (aucune requête réseau depuis le poste, §8).
23. **Présence — champs distants assainis** : `readOthersPresence` valide la couleur
    (`#rrggbb`, sinon gris) et borne le pseudo, sans muter l'objet vivant de l'awareness.
24. **Limite de 5 participants — repensée** : l'ancien classement par `Date.now()`
    comparait des horloges de postes différents (un arrivant à l'horloge en retard
    pouvait évincer un membre établi). Nouvelle règle purement locale : un client qui
    ouvre le tableau se retire lui-même s'il constate une sur-occupation pendant sa
    courte fenêtre d'arrivée (8 s) ; un participant établi ne s'auto-évince jamais après
    coup. Le contrôle s'applique aussi à la réouverture depuis les récents (sinon la
    limite était contournable). L'éviction ne supprime pas la copie locale.
25. **Fuite y-webrtc** : `provider.disconnect()` est appelé avant `provider.destroy()`
    (y-webrtc 10.3.0 ne retire le provider du registre global que dans `disconnect()`).
26. **Export PNG complet** : `onlyRenderVisibleElements` est désactivé pendant l'export,
    sinon seul le contenu du viewport courant figurait dans l'image (§7 exige le tableau
    entier). Les décors éphémères (anneaux de sélection distante, surlignages de
    recherche, curseurs) sont retirés de l'image exportée.
27. **Sélections fantômes** : les ids de sélection sont purgés quand un nœud/edge
    disparaît du document (React Flow n'émet pas de désélection pour un élément retiré),
    sans churn d'identité (le set n'est remplacé que si un id a réellement disparu).
28. **Signal de menu périmé** : la ref de séquence est initialisée à la valeur présente
    au montage, pour ne pas rejouer un export non sollicité à l'ouverture du tableau
    suivant.
29. **Recherche plein texte** : elle couvre désormais aussi le fil de commentaires des
    nœuds (le contenu base64 des images reste exclu pour éviter les faux positifs).
30. **Performance collaboration** : `remoteSelection` (et donc la reconstruction des
    nœuds) ne dépend plus que des sélections, pas des curseurs — plus de reconstruction
    de tous les nœuds à chaque mouvement de curseur distant.
31. **UI/français** : format des nombres à la française (virgule décimale), troncature
    des pseudos/tags/libellés longs venant des pairs, indice sur tableau vide, menu
    d'ajout re-cadré près des bords, Échap et erreurs d'export/import correctement
    distingués (annulation silencieuse vs échec signalé par un toast).

## Décisions v1.1 (évolution)

32. **Design tokens centralisés** (`styles/tokens.css`, §1) : source unique des
    couleurs, rayons, ombres, espacements, polices. Les composants ne référencent que
    des `var(--…)` — aucune couleur en dur. Esthétique « outil d'analyste » (fonds
    quasi noirs, bordures 1 px, rayons 2–4 px, ombres minimales). Police UI = Inter avec
    repli système, monospace = JetBrains Mono avec repli — **repli système assumé** :
    la CSP stricte interdit de charger des polices web distantes et embarquer les
    fichiers de police alourdirait le paquet ; `system-ui`/`ui-monospace` donnent un
    rendu proche sans réseau.
33. **Couleurs libres (§5)** : `color` (nœuds, liens) passe d'un énuméré à un **hex
    string**. `colorHex()` accepte les hex ET les 8 anciens noms v1 (migration
    transparente). 12 couleurs prédéfinies + historique local des couleurs récentes
    (par poste). Le filtre par couleur regroupe par hex exact.
34. **Fiches entité — champs en tableau JSON simple** (§3) : les champs d'une fiche
    sont stockés comme un tableau d'objets sur le Y.Map du nœud. Choix assumé : la
    fusion CRDT se fait au niveau du *tableau de champs* (dernier-écrivain-gagne si
    deux personnes éditent la MÊME fiche simultanément) ; chaque champ conserve
    néanmoins son propre auteur + horodatage (exigence de traçabilité §3). Une fusion
    au niveau de chaque champ (Y.Map imbriquée par champ) est notée comme évolution v1.2.
35. **Entité = un `kind` unique + `entityType`** : plutôt que 8 types de nœuds
    distincts, un seul `kind: 'entity'` porte un `entityType` (person, company, …) et
    des champs issus d'un gabarit (`lib/entities.ts`). Le nœud affiche le titre + les
    3 premiers champs non vides ; le reste dans le panneau Détails.
36. **Photo d'entité = champ URL** (pas d'image inline dans les fiches en v1.1) : évite
    un sous-système d'image-dans-champ ; on peut toujours relier un nœud Image. La
    photo est un champ cliquable ouvrant l'URL dans le navigateur externe.
37. **Sources (§4)** : nœud `kind: 'source'` avec fiabilité (A–F) et crédibilité (1–6)
    de l'échelle Amirauté. Relier un élément à une source crée un lien automatique de
    type « source de » en pointillé. Le « Rapport des sources » est un export Markdown
    additionnel (nouveau canal IPC `file:save-report`, assaini comme les autres).
38. **Contrôle d'accès — architecture à deux salons (§6, sécurité)** : le salon de
    *document* est chiffré par un **secret de session aléatoire**, non dérivable du
    code, détenu localement par les membres. Un nouveau demandeur ne rejoint d'abord
    qu'un **salon d'attente** (dérivé du code) sans aucune donnée du document ; il y
    publie sa demande + une clé publique éphémère (ECDH P-256). Un membre en ligne
    applique la politique (ouvert → auto ; approbation → humain ; privé → refus) et,
    en cas d'acceptation, lui transmet le secret **chiffré à sa clé éphémère**
    (ECDH → AES-GCM). Conséquences assumées :
    - même en mode « ouvert », **un membre doit être en ligne** pour admettre un
      nouveau venu (le code seul ne déchiffre jamais le tableau — amélioration OPSEC) ;
    - la politique est appliquée par les **membres** (le demandeur ne lit pas le mode,
      qui vit dans le document) ; « le premier qui répond décide » (dernier-écrivain
      sur le grant) ;
    - **on ne peut pas “dé-partager” un secret** : quiconque a déjà reçu le secret
      garde l'accès ; passer en privé/approbation ne bloque que les parties qui ne
      l'ont jamais reçu. Documenté dans le README.
39. **Limite de participants** conservée mais appliquée sur le **salon de document**
    (membres admis) ; les demandeurs dans le salon d'attente ne comptent pas.
40. **Migration v1 → v1.1** : le format `.trace` passe en **version 2** ; `parseTrace`
    accepte encore la version 1 et la migre (couleurs nommées → hex, `fields: []`,
    `relationType: ''`, `direction: 'none'`, `accessMode: 'open'`). Les anciens tableaux
    locaux (sans secret de session en registre) retombent sur la clé dérivée du code
    (mode ouvert historique). Le profil v1 est complété (avatar/rôle/statut) par une
    migration `zustand/persist` (version 2).
41. **Profil enrichi (§7)** : avatar (initiales/emoji/image locale compressée ≤ 512 px,
    diffusée via Awareness, plafonnée à 300 Ko), rôle libre, statut (disponible/occupé/
    absent). Les champs distants sont **assainis** avant rendu (avatar image =
    data-URL locale uniquement, couleur = hex validé, longueurs bornées).

## Correctifs issus de la revue v1.1

Revue multi-agents (4 dimensions × vérification adversariale, 21 agents) → 17 findings
confirmés (après dédup), tous corrigés :

42. **Handshake — identifiant de demande unique par tentative** : le lobby indexait les
    demandes sur l'`userId` stable du profil, et les « grants » n'étaient jamais
    invalidés → un refus ou un grant scellé à une ancienne clé verrouillait toute
    nouvelle tentative. Correction : `requestId = crypto.randomUUID()` par tentative
    (les anciens grants deviennent orphelins), + **TTL de 15 s** sur les demandes (le
    « TTL naturel » promis), + `clearInterval` du timer de republication dans `cleanup`.
43. **Lobby — surface minimale** : l'awareness du salon d'attente ne diffuse plus que le
    booléen `member` (plus l'identité complète, inutile et exposée à tout détenteur du
    code) ; l'avatar d'une demande **non approuvée** est assaini (mêmes règles que la
    présence) avant tout rendu chez le membre.
44. **Relation « source de » canonique** : `SOURCE_RELATION` vaut désormais `'source'`
    (l'id de RELATION_TYPES), pour qu'un lien créé automatiquement et un lien typé à la
    main via le panneau Détails soient **strictement identiques**. Le compteur de sources
    et le rapport Markdown reconnaissent la source **quelle que soit l'orientation** du
    lien (extrémité de type « source ») et **dédoublonnent** les liens identiques
    (concurrence P2P). `linkToSource` déduplique aussi à la création.
45. **Direction « double »** : `CosintEdge` transmet désormais `markerStart` à `BaseEdge`
    (la seconde flèche s'affiche) ; le libellé d'un lien affiche le type de relation
    traduit quand aucun label libre n'est saisi.
46. **Recherche Ctrl+F** indexe les **champs de fiche** non vides (§3).
47. **Filtres orphelins purgés** : les filtres par tag/couleur dont la valeur disparaît
    du tableau sont retirés (sinon le canvas se vidait sans moyen de désactiver le filtre).
48. **Robustesse CRDT** : `readAllNodes/readAllEdges` et la cascade de suppression
    ignorent les entrées non-`Y.Map`, et `readAllComments` assainit chaque commentaire —
    une écriture malformée d'un pair modifié ne peut plus rendre le tableau inouvrable.
49. **Commit-on-unmount** des éditeurs inline (note, titre d'entité) : un brouillon n'est
    plus perdu si un pair sort le nœud du viewport pendant l'édition
    (`onlyRenderVisibleElements`).
50. **Menu entité de la barre d'outils** : le bouton bascule ferme bien le sélecteur
    (gestion du clic-extérieur remontée au conteneur, comme le menu d'export).
51. **Couleur des tags** : non implémentée en v1.1 (décision assumée) — les tags restent
    des libellés neutres ; le sélecteur de couleur s'applique aux nœuds, liens, zones et
    profil. README corrigé en conséquence.

## Décisions v1.2 (évolution)

52. **Liaison des nœuds — cause du bug (§1)** : en v1.1, `.nd-shell` portait
    `overflow: hidden` alors que les poignées de connexion débordent de 5–6 px hors du
    cadre → elles étaient **rognées** à un liseré de ~3 px, rendant la connexion quasi
    impossible. Correctif : `.nd-shell` passe en `overflow: visible` et le contenu est
    clippé par un wrapper interne `.nd-clip`. Les poignées sont agrandies (11 px, à
    cheval sur le bord), révélées au survol/sélection, et **toutes de type `source`** en
    `ConnectionMode.Loose` (on peut tirer depuis n'importe quel côté et relâcher sur
    n'importe quel côté). Vérifié par tests de cycle de vie des liens + smoke.
53. **Relâcher une connexion dans le vide = annulation** (§1) : React Flow n'émet pas
    `onConnect` sans cible valide, donc aucun lien n'est créé. Option « créer un nœud à
    l'endroit du relâcher » notée comme évolution v1.3 (choix le plus simple retenu).
54. **Barre contextuelle du lien** (§1) : elle apparaît dès qu'un lien est **sélectionné**
    (clic simple ou double-clic) et permet de régler immédiatement type de relation,
    label, style (plein/tirets/pointillés), extrémités (aucune/simple/double), épaisseur
    (fin/normal/épais), tracé (courbe/droite/coudé) et couleur (palette rapide +
    sélecteur complet). Clic droit → menu (modifier/inverser/supprimer). Suppr supprime.
55. **Taxonomie d'entités (§2)** : ~90 types regroupés en 8 catégories
    (`lib/taxonomy.ts`). Choix : `entityType` devient un **id string** de taxonomie (id
    interne anglais) plutôt qu'un énuméré strict ; validité vérifiée au runtime. Les 8
    fiches riches de la v1.1 sont **re-clées** vers les ids de taxonomie
    (`domain`→`domain_name`, `phone`→`phone_number`, `email`→`email_address`,
    `social`→`account_profile`, `vehicle`→`ground_vehicle`) et conservent leur gabarit
    détaillé ; les autres types utilisent la structure par défaut (titre = valeur
    principale + champ notes + champs personnalisés).
56. **Ids uniques malgré les libellés répétés** : « transaction » et « autre »
    apparaissent dans plusieurs catégories ; les ids sont désambiguïsés
    (`transaction`/`crypto_transaction`, `business_other`/`crypto_other`/…).
57. **Résolution d'icônes robuste** : `entityIcons.tsx` résout le nom d'icône PascalCase
    de la taxonomie dynamiquement depuis l'espace de noms lucide, avec repli sur un
    cercle. Un nom d'icône inconnu ou renommé entre versions **ne casse pas le build**.
    Coût : le bundle importe l'ensemble des icônes lucide (~1 Mo de plus) — acceptable
    pour une application de bureau chargée depuis le disque.
58. **Sélecteur d'entité par catégories + recherche** (§2) : modale avec barre de
    recherche filtrant sur le libellé traduit ET l'id interne, catégories en en-têtes.
    Ouvert depuis la barre d'outils (création au centre) ou par double-clic sur le
    canvas (création au point cliqué). Le sous-menu d'entité de l'ancien menu d'ajout est
    remplacé par l'ouverture de ce sélecteur.
59. **Filtres catégorie/type (§2)** : un filtre par catégorie ou par type ne concerne
    que les entités ; lorsqu'il est actif, les nœuds **non-entité** sont masqués (on se
    concentre sur les entités). Les filtres orphelins (valeur disparue) sont purgés.
60. **Migration v1.1 → v1.2** : format `.trace` en **version 3** (versions 1 et 2 encore
    lues). Les connexions gagnent `width` (défaut `normal`) et `pathType` (défaut
    `bezier`) ; les `entityType` v1.1 sont normalisés à la lecture (`yMapToNode`) et à
    l'import. Aucune conversion destructive : un tableau v1.1 s'ouvre tel quel, ses
    entités reclassées gardant leurs champs.
61. **Légende repliable (§3)** : panneau listant les catégories d'entités, les couleurs
    et les styles de liens réellement présents sur le tableau.

## Correctifs issus de la revue v1.2

Revue multi-agents (3 dimensions × vérification adversariale) → 6 findings confirmés,
tous corrigés :

62. **Liens « flottants » (correctif majeur §1)** : les connexions ne stockaient pas
    d'ancre de poignée, donc React Flow les rattachait toujours à la poignée **gauche**
    des deux nœuds → tracé illisible (gauche→gauche) quel que soit le geste. Correctif
    sans changement de schéma : BoardView calcule dynamiquement, pour chaque lien, la
    poignée du **côté tourné vers l'autre nœud** (façon Maltego). Corrige aussi tous les
    liens déjà persistés ; `reverseEdge` reste inchangé.
63. **Anti-pollution de prototype (§2)** : `normalizeEntityType('toString')` remontait la
    chaîne de prototypes et renvoyait une fonction → crash Yjs à l'écriture. Corrigé par
    `hasOwnProperty` + validation du résultat ; couvert par un test.
64. **Rapport des sources cohérent** : le rapport Markdown reconnaît maintenant la source
    quelle que soit l'orientation du lien et dédoublonne, comme le compteur du panneau —
    logique factorisée dans `resolveSourceAttachments` (lib/entities.ts), utilisée par
    les deux.
65. **Recherche d'entité insensible aux accents** : « vehicule » trouve « Véhicule
    terrestre » (normalisation NFD des diacritiques).
66. **Relation personnalisée d'un lien** : sélectionner « Lien personnalisé… » n'écrit
    plus le libellé de menu dans le document ; la saisie est un brouillon local commité
    au blur (plus de transaction Yjs à chaque frappe, plus d'input démonté en cours de
    frappe).
67. **Création sous filtre actif** : un nœud créé alors qu'un filtre le masque déclenche
    un toast « Nœud créé, mais masqué par les filtres actifs » (la création ne semble
    plus avoir échoué).

## Décisions v1.3 (correctifs de connexion P2P — bugs bloquants)

68. **Cause racine du « ça ne se connecte jamais » : serveurs de signalisation
    par défaut morts.** Test empirique effectué le **2026-07-05** (script
    `ws` sur 10 serveurs, 3 passes) :

    | Serveur | Résultat (3 passes) |
    |---|---|
    | `wss://y-webrtc.fly.dev` | **3/3 OK** (~500 ms) |
    | `wss://signaling.yjs.dev` | 0/3 — DNS inexistant (ENOTFOUND) |
    | `wss://y-webrtc-eu.fly.dev` | 0/3 — timeout du handshake (zombie, issue yjs/y-webrtc#73) |
    | `wss://y-webrtc-signaling-eu.herokuapp.com` | 0/3 — 404 « No such app » |
    | `wss://y-webrtc-signaling-us.herokuapp.com` | 0/3 — 404 |
    | `wss://demos.yjs.dev/ws` | 0/3 — 504 |
    | `wss://yjs-signaling.deno.dev` | 0/3 — 404 |
    | 3 autres candidats | 0/3 — DNS inexistant / ECONNRESET |

    Les deux serveurs par défaut de la v1.2 (`signaling.yjs.dev`,
    `y-webrtc-eu.fly.dev`) étaient donc **tous deux hors service** → aucun pair
    ne se découvrait jamais → l'approbation ne trouvait personne et la synchro
    ne démarrait pas. **C'était LA cause des deux symptômes signalés.**

69. **Serveurs de signalisation retenus** : `DEFAULT_SIGNALING_URLS =
    ['wss://y-webrtc.fly.dev', 'wss://y-webrtc-eu.fly.dev']`. Le premier est le
    **seul serveur public y-webrtc vivant** au moment du test ; le second est
    conservé en **secours** (au cas où il serait ravivé) — y-webrtc les
    interroge en parallèle et tolère les serveurs morts. Comme il n'existe **pas
    3 à 5 serveurs publics fiables** (tout l'écosystème y-webrtc public est
    non maintenu depuis fin 2023), la robustesse repose sur l'**auto-hébergement** :
    un mini-serveur (`server/`, ~140 lignes, dépendance unique `ws`, adapté du
    script officiel) est fourni avec un guide de déploiement Render en 5 minutes
    (`server/README.md`). La signalisation ne voit passer aucune donnée de
    tableau (chiffrement de bout en bout AES-GCM), seulement des identifiants
    de room dérivés du code de partage (une dérivation à sens unique, mais un
    code de 60 bits peut être retrouvé par recherche exhaustive : voir la
    décision 134 de la section v2.0.0, §20).
    Serveurs personnalisés **multiples**
    désormais acceptés dans les Paramètres (séparés par des virgules).

70. **STUN explicite (§1.3)** : `peerOpts.config.iceServers` = Google
    (`stun.l.google.com:19302` + `stun1`), Cloudflare
    (`stun.cloudflare.com:3478`), Twilio (`global.stun.twilio.com:3478`) — les
    trois répondent (binding requests testés le 2026-07-05). Configuré
    explicitement plutôt que de dépendre des défauts de simple-peer. Le STUN ne
    voit passer aucune donnée. **Pas de TURN par défaut** (assumé) : aucun
    serveur TURN public n'est gratuit *et* fiable *et* sans inscription ; en
    embarquer un donnerait une fausse impression de robustesse. Sur réseau
    restrictif (NAT symétrique, pare-feu d'entreprise), le P2P direct échoue —
    ce cas est désormais **détecté et affiché** (voir n°72) au lieu d'échouer
    en silence, avec renvoi au README pour configurer un TURN.

71. **Refonte des états de connexion (§1.5)** : l'ancien trio
    connecté/attente/hors-ligne confondait « signalisation en cours »,
    « signalisation OK mais seul » et « signalisation injoignable ». Cinq états
    distincts (`sync/network.ts`) : **Connexion au réseau…** (grâce de 10 s),
    **En ligne — en attente de participants** (signalisation OK, 0 pair),
    **Connecté — N participant(s)**, **Réseau inaccessible — mode local**
    (signalisation morte au-delà de la grâce), **Mode local** (ouverture sans
    connexion). L'indicateur devient une **pilule cliquable** dans la barre du
    haut ouvrant le panneau de diagnostic.

72. **Panneau de diagnostic (§1.4)** : `DiagnosticsPanel` affiche en temps réel
    et en français l'état de chaque serveur de signalisation
    (connecté/connexion/échec + nb de tentatives), les pairs découverts et
    l'état de chaque connexion WebRTC (en négociation/connectée/échouée), la
    dernière erreur détaillée, et un bouton **Retester la connexion**.
    L'indicateur et le panneau lisent la **même** photographie réseau
    (`ConnectionDiagnostics`) : ils ne peuvent pas se contredire. Détection
    « réseau restrictif » : signalisation OK + pairs découverts + aucune
    connexion WebRTC aboutie ⇒ message TURN.

73. **Flux d'approbation robuste (§1.6)** : le message « Aucun membre en ligne »
    ne s'affiche plus quand c'est en réalité le **réseau** qui est injoignable.
    La salle d'attente a désormais une machine d'états (`LobbyClientPhase`) :
    *connexion au réseau* → *recherche d'un membre* (grâce 10 s) → *membre
    présent* / *aucun membre* / *réseau injoignable*, chacun avec son message.
    La demande **reste publiée** (republication toutes les 4 s + reconnexion
    automatique de la signalisation avec backoff via lib0), donc un membre qui
    arrive plus tard voit la demande — plus d'échec immédiat.

74. **Bug de TTL des demandes corrigé (piège d'horloges désynchronisées)** :
    côté membre, la fraîcheur d'une demande était jugée en comparant `at`
    (horloge du **demandeur**) à `Date.now()` (horloge du **membre**). Deux
    postes désynchronisés de >15 s rendaient donc toute demande soit
    immédiatement périmée, soit éternelle. Corrigé comme la limite de
    participants (DECISIONS n°24) : la fraîcheur est mesurée **localement** (on
    note quand chaque valeur `at` distincte est *observée* ; la republication
    du demandeur prouve qu'il est vivant). Aucune comparaison entre horloges de
    postes différents.

75. **Codes de partage (§1.7)** : la dérivation était déjà robuste et
    déterministe (HKDF-SHA-256, contextes séparés room/clé/lobby-room/lobby-key,
    échange de secret X25519-équivalent P-256 ECDH → AES-GCM) et testée. v1.3
    ajoute des **tests d'intégration deux clients** (`p2p.integration.test.ts`)
    exerçant tout le chemin : création → demande → approbation → transmission
    du secret scellé → synchro bidirectionnelle < 2 s → refus d'un mauvais
    secret. La validation de format à la saisie (insensible à la casse, tirets
    optionnels, message d'erreur clair) était déjà présente (`normalizeShareCode`).

76. **§2 Presse-papier** : `navigator.clipboard` échouait sous sandbox Electron
    (contexte non sécurisé / focus). Remplacé par l'**API `clipboard`
    d'Electron côté main** via un canal IPC `app:copy-text` exposé par le
    preload, utilisé pour toutes les copies (code de partage, champs
    email/téléphone). Toast « Copié » au succès.

77. **§4 Liens externes** : normalisation et validation **factorisées** dans un
    module partagé main/renderer (`src/shared/url.ts`, alias `@shared`) :
    préfixe `https://` si le schéma est absent (« google.com » fonctionne),
    n'accepte que http/https (rejet de `file:`, `javascript:`, `data:`…),
    exige un hôte plausible pour les saisies sans schéma. `setWindowOpenHandler`
    et `will-navigate` **redirigent** désormais les http(s) vers le navigateur
    externe (au lieu de seulement refuser) ; les autres schémas sont bloqués.
    Testé (`url.test.ts`, 13 cas).

78. **§3 Pan au Ctrl+clic** : `panActivationKeyCode={['Space', 'Control']}`. Sur
    le **fond** du canvas, Ctrl+glisser déplace la vue (curseur main géré par
    React Flow) ; sur un **nœud**, Ctrl+clic reste la multi-sélection
    (`multiSelectionKeyCode`, distinct). Le lasso simple sur le fond reste
    disponible sans Ctrl.

79. **§5 Installeur & mises à jour** : `oneClick: false` +
    `allowToChangeInstallationDirectory: true` conservés ; l'`appId`
    (`com.cosint.app`) est **inchangé** → GUID NSIS stable → mise à jour
    par-dessus sans désinstallation manuelle, entrée « Applications » de
    Windows. `build/installer.nsh` propose à la désinstallation de **conserver
    (défaut) ou supprimer** les données locales (`%APPDATA%/COSINT`), et ne le
    demande **pas** lors d'une mise à jour (`${isUpdated}`). Mises à jour
    automatiques via **GitHub Releases** (`electron-updater`) : vérification
    silencieuse au démarrage → toast « Mise à jour disponible » → téléchargement
    → bannière « Redémarrer pour installer ». Publication : `npm run release`
    (`electron-builder --publish always`) après avoir renseigné `publish.owner`
    dans `electron-builder.yml`. Version portée à **1.3.0**, affichée dans le
    titre de fenêtre (`page-title-updated` bloqué pour ne pas être écrasé) et
    dans les Paramètres. Les données locales survivent à toute mise à jour
    (elles vivent dans `%APPDATA%/COSINT`, hors du dossier programme).

80. **Test d'intégration : isolation des clients** : y-webrtc maintient un
    registre **global** de rooms par instance de module. Pour simuler deux
    clients réellement indépendants dans un seul processus de test, chaque
    client charge sa propre instance des modules (`vi.resetModules()`), et
    `y-webrtc` est ajouté à `test.server.deps.inline` (sinon le registre serait
    partagé). Le transport est le vrai `BroadcastChannel` de Node (mêmes
    messages chiffrés AES-GCM qu'en production ; seule la découverte WebRTC
    réseau — signalisation → ICE — n'est pas exercée, elle est couverte par la
    procédure manuelle deux PC du README et par la vérification pilotée de
    l'app réelle).

## Correctifs issus de la revue v1.3 (revue multi-agents adversariale)

Revue multi-agents (5 dimensions × vérification adversariale indépendante de
chaque finding, 28 agents) → 18 findings confirmés (2 high, 5 medium, 11 low).
Corrigés :

81. **[HIGH] Contournement de la politique d'accès (§6)** : un membre fraîchement
    admis a d'abord un document VIDE (IndexedDB vide, meta pas encore synchronisé
    par WebRTC). `readMeta` retombant sur `accessMode = 'open'`, son serveur de
    lobby auto-scellait le secret de session à tout demandeur en attente, sans
    décision humaine — contournant « approbation » et « privé » pendant quelques
    secondes. Correctif : `startLobbyServer` reçoit `isPolicyReady()` (vrai quand
    `meta.createdAt > 0`, c.-à-d. politique réellement synchronisée) ; tant que
    c'est faux, il **n'admet ni ne refuse** personne (fail-safe : sans données du
    tableau, on n'a pas l'autorité pour décider). Couvert par un test
    d'intégration dédié (`p2p.integration.test.ts` : mode 'open' + politique non
    prête ⇒ aucun grant ; politique prête ⇒ admission).
82. **[HIGH] Pan au Ctrl+clic inopérant (§3)** : `panActivationKeyCode` avec
    `'Control'` était mort — le filtre d3-zoom de React Flow refuse par principe
    tout `mousedown` portant Ctrl (Ctrl étant réservé au zoom molette). Le pan au
    Ctrl+glisser gauche sur le fond ne faisait donc RIEN (ni pan, ni lasso).
    Correctif : implémentation **manuelle** du pan (BoardView : `onCanvasPointerDown`
    + suivi du pointeur → `reactFlow.setViewport`), déclenchée uniquement sur le
    fond (`.react-flow__pane`, jamais sur un nœud → la multi-sélection Ctrl+clic
    reste intacte), avec curseur « main fermée ». `'Control'` reste dans
    `panActivationKeyCode` uniquement pour désactiver le lasso pendant Ctrl.
    Vérifié en pilotant l'app réelle (le viewport suit le curseur au pixel près).
83. **[MEDIUM] Bouton « Retester la connexion » cassé** : (a) y-webrtc 10.3.0 ne
    vide jamais `provider.signalingConns` dans `disconnect()` et `connect()` y
    re-pousse ; le dédoublonnage par URL gardait la PREMIÈRE occurrence = la
    connexion DÉTRUITE → statut figé « Réseau inaccessible » après un retest, même
    reconnexion réussie. Correctif : garder la DERNIÈRE occurrence (la connexion
    vivante). (b) La fenêtre de grâce (`startedAt`) n'était pas réarmée au retest,
    donc pas de retour visuel « Connexion au réseau… ». Correctif : `retestProvider`
    pose `__cosintRetestAt` sur le provider, lu par `computeDiagnostics`
    (`graceStart = max(startedAt, retestAt)`).
84. **[LOW, déjà corrigé avant revue] Fuite d'écouteurs + faux « unreachable »** :
    `observeDiagnostics` retire désormais ses écouteurs `connect`/`disconnect`
    posés sur les connexions de signalisation PARTAGÉES (registre global y-webrtc)
    au démontage ; et le statut `'waiting'` ne dépend plus de `navigator.onLine`
    (souvent faux sous VPN/adaptateur virtuel Windows) : une signalisation
    connectée prouve la connectivité.
85. **[LOW] Re-rendu périodique inutile** : `startLobbyServer` déduplique
    `onPendingChange` (sérialisation comparée) — plus de re-rendu d'App+BoardView
    toutes les 5 s quand aucune demande ne change.
86. **[LOW] Salle d'attente : « no-member » transitoire après reconnexion** :
    `signalingUpAt` est réinitialisé quand la signalisation retombe, de sorte
    qu'une reconnexion (Wi-Fi rétabli) accorde une nouvelle fenêtre « searching »
    de 10 s au lieu d'afficher « Aucun membre en ligne » avant la redécouverte.
87. **[LOW] Course annulation/réessai du handshake** : `requestJoin` utilise une
    ÉPOQUE (`joinEpochRef`) incrémentée à chaque demande ET à chaque annulation ;
    une demande dont l'époque a changé pendant l'`await requestAccess` (annulée ou
    remplacée) est détruite sans effet, et `onPhase`/`onResult` l'ignorent — plus
    de client fantôme ni d'ouverture de tableau après une annulation.
88. **[LOW] Effets de bord dans les updaters setState** : `openByCode` et
    `handleBack` détruisent le tableau précédent HORS de la fonction de mise à
    jour (via `boardRef`), les updaters redevenant purs (contrat React,
    double-invocation StrictMode).
89. **[LOW] Durcissement du serveur de signalisation** : `server/signaling.js`
    borne désormais la taille des messages (`maxPayload` 64 Kio + contrôle
    applicatif), le nombre de topics par connexion (100) et la longueur d'un nom
    de topic (200) — contre l'épuisement mémoire/l'amplification par un client
    anonyme. Impact d'origine limité (relais optionnel, contenu chiffré E2E).

Findings NON retenus (réfutés à la vérification ou hors périmètre) : 5 candidats
écartés (symptômes impossibles vu le code réel, ex. « clés React dupliquées »
rendues impossibles par le dédoublonnage par URL).

## Décisions v1.4 (évolution)

### §1 — Stabilité des images en P2P (bug bloquant)

90. **Cause racine confirmée du crash « ajouter une image casse la session ».**
    Deux mécanismes distincts :
    - **(a) Avatar dans l'awareness.** L'état d'awareness Yjs est rediffusé en
      continu à tous les pairs. Une data-URL d'avatar (plusieurs centaines de Ko)
      y était placée telle quelle (`PresenceUser.avatar.value`), saturant les
      canaux WebRTC à chaque changement de curseur/présence.
    - **(b) Image de tableau en un bloc.** `map.set('content', '<3 Mo base64>')`
      produit UNE mise à jour Yjs de plusieurs Mo → un message de synchro y-webrtc
      dépassant la taille max d'un message DataChannel WebRTC (~256 Ko) → la
      connexion tombe.

91. **Protocole de chunks (`sync/files.ts`).** Y.Map dédiée `files` sur le
    document, clés plates :
    - `m:<hash>` → métadonnées `{ mime, chunkCount, size, width, height }` ;
    - `c:<hash>:<i>` → chunk `i` (≤ 48 Ko de base64).
    **Le point clé de correction** : les chunks sont écrits en **transactions
    Yjs SÉPARÉES** (origine `FILE_ORIGIN`, distincte de l'undo). Chaque chunk =
    une mise à jour distincte et bornée (≤ 48 Ko) = un message WebRTC bien
    en-dessous de ~256 Ko → la connexion tient. Écriture légèrement étalée
    (lots de 4, `setTimeout(0)`) pour préserver la réactivité et laisser les
    autres éditions s'intercaler. `CHUNK_SIZE = 48 Ko` (marge sous 64 Ko/256 Ko
    après overhead Yjs + chiffrement AES-GCM). Les fonctions de découpage /
    réassemblage / hash sont **pures** (testables sous Node).

92. **Adressage par contenu (hash SHA-256 → base64url tronqué 22 car.).** Sert
    d'identifiant ET de clé de **déduplication** (deux imports de la même image
    réutilisent les chunks) ET de contrôle d'intégrité léger (une divergence de
    taille au réassemblage → état d'erreur). Les nœuds image ne portent plus que
    le hash dans `content` ; les avatars, le hash dans l'awareness.

93. **`files` exemptée du filtrage par rôle (§6).** Le contenu étant adressé par
    hash (auto-vérifiable, immuable), tout pair — y compris un visiteur — peut y
    contribuer un blob sans risque (un blob corrompu produit une image cassée →
    état d'erreur, jamais un crash ni une corruption d'un fichier existant). Cela
    permet aussi à un visiteur de diffuser son avatar. Origine `FILE_ORIGIN`
    reconnue à la réception et laissée passer.

94. **Robustesse (§1.4).** `readFileStatus` retourne `complete | loading |
    missing | error` de façon **synchrone** et sans jamais lever d'exception. Le
    nœud image affiche : image / barre de progression (affichage progressif) /
    « Réessayer ». Un `<img onError>` (base64 corrompu) bascule aussi en erreur.
    `resumeFile` réécrit les chunks manquants depuis une source locale
    (reprise / bouton Réessayer quand le pair possède l'original). Un transfert
    interrompu n'affecte que ce nœud ; le reste du tableau continue.

95. **Compression systématique à l'import (§1.3).** `processImage(blob, profile)`
    redimensionne puis réencode **toujours** (WebP, repli JPEG si non supporté ;
    WebP préserve la transparence). Deux profils avec **limites strictes après
    compression** : tableau ≤ 1600 px / ≤ 1,5 Mo, avatar ≤ 256 px / ≤ 200 Ko ;
    au-delà (même après compression), **refus poli** expliquant la limite (jamais
    d'insertion d'une image qui saturerait la synchro). Limite à la source portée
    à 25 Mo (les photos de téléphone sont compressées ensuite).

96. **Avatars référencés par hash.** L'awareness porte `{ type: 'image', value:
    '<hash>' }` ; l'image vit dans `files` (chunkée). À l'arrivée sur un tableau,
    `BoardView` enregistre l'avatar (data-URL locale du profil) dans `files` et
    remplace la valeur d'awareness par le hash — en attendant, initiales. Les
    pairs résolvent le hash → data-URL via `resolveAvatar` (recalculé à chaque
    changement de `files`, donc l'avatar apparaît dès les chunks reçus). L'avatar
    LOCAL (aperçu de soi) reste la data-URL du profil (jamais de réseau).
    Le salon d'attente (lobby) reste inchangé : c'est un canal transient et les
    avatars y sont désormais bornés à 200 Ko — hors périmètre du bug awareness.

97. **Migration (§1.5).** `migrateInlineImages` convertit à l'ouverture les nœuds
    image dont `content` est encore une data-URL inline (tableaux d'avant la v1.4)
    vers le format en chunks ; idempotent, non bloquant, exécuté aussi après un
    import `.trace`. Le nœud image affiche une data-URL héritée directement tant
    qu'elle n'est pas migrée (rétrocompatibilité). Le `.trace` reste **portable**
    (auto-suffisant) : `exportBoardData` réintègre la data-URL inline des images
    (réassemblée depuis `files`) ; à l'import, la migration les re-chunke.

98. **Limite honnête documentée : synchro INITIALE d'un tableau déjà chargé
    d'images.** Le découpage en chunks + transactions séparées corrige le cas
    **incrémental** (les deux pairs connectés, l'image arrive en direct — c'est LE
    bug signalé et le critère d'acceptation obligatoire §1.6). Pour la synchro
    **initiale** (un pair qui rejoint/reconnecte un tableau contenant déjà des
    images), y-webrtc regroupe encore le diff complet en un seul message
    (`syncStep2`), qui peut dépasser ~256 Ko. Atténuation : la compression borne
    fortement chaque image, et en pratique la négociation SCTP Chromium↔Chromium
    (Electron) autorise des messages bien au-delà de 256 Ko. Une fragmentation au
    niveau transport de y-webrtc n'a pas été implémentée (patch fragile des
    internes de simple-peer, non testable sans banc WebRTC réel, risque de casser
    la connexion existante). Documenté dans le README.

### §5 — Cycle de vie du partage (solo → code → révocation)

99. **Découplage stockage local / code de partage.** En v1.3, l'identifiant de
    stockage IndexedDB ÉTAIT le `roomId` dérivé du code → impossible d'avoir un
    tableau sans code. En v1.4, `BoardHandle.boardId` (clé de stockage `cosint-
    <boardId>`) est **découplé** du `shareCode` (salon P2P dérivé du code). Un
    tableau créé localement a `boardId = local-<uuid>` et `shareCode = null` (solo,
    aucun provider). Générer un code n'ouvre le provider que sur le salon dérivé du
    code, sans changer le stockage. Migration du registre (`zustand/persist`
    version 1) : `roomId` → `boardId` (même valeur, stockage inchangé), les
    tableaux existants gardent leur code.

100. **Reconfiguration du partage sans perte ni course IndexedDB.** Générer /
    révoquer / régénérer **ré-ouvre** le document avec une nouvelle configuration
    (provider ou solo). Pour éviter toute course avec le vidage IndexedDB, l'état
    courant est réinjecté via `Y.encodeStateAsUpdate` + `Y.applyUpdate` (idempotent
    avec le chargement disque, adressage CRDT). Le `boardId` (stockage) ne change
    jamais.

101. **Révocation clock-free.** Un `meta.shareRevocation` (jeton aléatoire) est posé
    à la révocation ; chaque client snapshotte le jeton à sa connexion et se
    déconnecte si le jeton **change** (comparaison par ÉGALITÉ — jamais d'horloge,
    même piège évité qu'aux n°24/74). L'admin pré-fixe son propre snapshot au
    nouveau jeton pour ne pas s'auto-révoquer, laisse ~800 ms de propagation, puis
    repasse en solo. La **régénération** = poser un nouveau jeton (déconnecte tout
    le monde) + rouvrir avec un nouveau code + nouveau secret ; le changement de
    ROOM (dérivée du code) suffit déjà à isoler les anciens détenteurs, le jeton
    assure la déconnexion + le message. Un révoqué/exclu **repasse en solo** (copie
    locale conservée), son entrée de registre passe `shareCode: null`.

### §6 — Limite réglable, rôles et permissions

102. **Rôles dans le document, attachés à l'identité stable.** `meta.adminId`
    (créateur) + une Y.Map `roles` (`userId → 'editor' | 'visitor' | 'excluded'`,
    par clé → fusion concurrente). `effectiveRole` : admin si `adminId`, sinon
    l'attribution explicite, sinon **éditeur par défaut** (défaut à l'arrivée, sans
    écriture). Une valeur « admin » dans `roles` est ignorée (l'admin passe UNIQUEMENT
    par `meta.adminId` → un pair ne peut pas se hisser admin via `roles`). La limite
    de participants (`meta.participantLimit`, 2..10, défaut 5) remplace la constante
    fixe dans `watchParticipantLimit`.

103. **Filtrage à la RÉCEPTION (`sync/roleGuard.ts`).** Défense en profondeur en plus
    du masquage UI : un `Y.UndoManager` suit les transactions DISTANTES (origine =
    provider) ; à chaque transaction distante, on identifie l'auteur par le
    **clientID Yjs** (horloge avancée dans `afterState`) → `userId` via l'awareness →
    rôle, et on **révoque** (`guard.undo()`) toute transaction touchant une cible non
    autorisée pour ce rôle (`permitsWrite`, pure et testée). Fail-safe **permissif**
    (auteur/rôle momentanément inconnu → on n'annule pas). La Y.Map `files` est
    **exemptée** (adressée par contenu, auto-vérifiable — n°93). L'annulation a une
    origine ≠ provider → elle n'est pas re-filtrée et se propage ; un éditeur légitime
    n'est jamais révoqué (donc pas de boucle). Limite documentée : un client MODIFIÉ
    reste une limite théorique (l'auteur d'un struct Yjs n'est infalsifiable que pour
    un client officiel).
    *Corrigé en 2.0 (décision 140 de la section v2.0.0, §22) : l'origine d'une mise à
    jour reçue n'est pas `provider`, c'est l'objet `Room` de y-webrtc. La garde ne
    jugeait donc aucune transaction reçue en production. Le raisonnement « pas de
    boucle » ne valait que pour des postes qui jugent tous de la même façon : voir la
    décision 141 de la section v2.0.0, §22.*

104. **Émission gardée aussi.** `BoardContext` expose `role/canEdit/canManageSharing` ;
    les callbacks d'écriture no-op pour un visiteur, l'UI d'édition est masquée
    proprement (barre d'outils, double-clic, collage, glisser, suppression, poignées
    React Flow `nodesDraggable/nodesConnectable`), et seuls les admins voient les
    contrôles de partage/rôles/limite/exclusion.

### §6bis — Ergonomie des entités

105. **Suppression clavier + clic droit.** `deleteKeyCode` de React Flow désactivé
    (null) ; suppression gérée à la main (Suppr **et** Retour arrière, jamais dans un
    champ texte, gardée par `canEdit`). Confirmation `window.confirm` **uniquement à
    partir de 3 éléments**. Annulable (Ctrl+Z, origine locale). Clic droit sur un
    nœud/une sélection → `SelectionContextMenu` (« Supprimer N élément(s) »).

106. **Débordement des nœuds.** Correctif CSS : `overflow-wrap: anywhere` +
    `-webkit-line-clamp` sur les valeurs d'entité, `overflow-wrap: anywhere` sur le
    markdown → le texte long **revient à la ligne** et est clippé DANS le cadre (le
    `.nd-clip` clippe déjà), le texte complet restant dans le panneau Détails. La
    croissance automatique en hauteur écrivant dans le document n'a PAS été retenue
    (churn P2P + risque de boucle) : les nœuds restent redimensionnables à la main.
    Multi-lignes : Entrée = nouvelle ligne dans les `textarea`, Échap valide.

107. **Champs à valeurs multiples + affichage personnalisable.** Chaque VALEUR est un
    `EntityField` distinct (même libellé/type) ; bouton « + » = champ frère,
    « × » = retrait — valeurs illimitées, toutes visibles dans Détails et
    synchronisées. Nouveau champ optionnel `EntityField.shown` : `visibleNodeFields`
    affiche les champs `shown === true` (ordre du tableau, réordonnable par
    glisser-déposer), ou à défaut les 2 premiers champs non vides. Le premier
    basculement d'un œil **fige** explicitement l'ensemble visible avant d'inverser
    (transition sans disparition). Préférences du sélecteur d'entités (tri
    catégorie/alpha, récents, favoris) stockées **localement** par utilisateur
    (`zustand/persist` version 3).

### §3 — Liens cliquables dans les entités

108. **Nouveau `FieldKind: 'social'`.** La valeur STOCKÉE reste une **URL http(s)
    normale** (portable, rendue comme n'importe quel lien) ; l'UI du champ social
    ajoute un sélecteur de plateforme + un identifiant, et construit l'URL
    (`buildSocialUrl`). `lib/links.ts` : plateformes extensibles (X, Instagram,
    Facebook, LinkedIn, TikTok, Telegram, YouTube, GitHub, Reddit…), détection de la
    plateforme d'après l'hôte (icône), résolution d'URL **réutilisant
    `normalizeExternalUrl` du §4 v1.3** (préfixe https://, http/https uniquement).
    Un `@pseudo` devient l'URL de la plateforme choisie. Clic = ouverture externe ;
    clic droit = « Copier le lien » (IPC presse-papier). Email/téléphone gardent la
    copie au clic. Testé (`links.test.ts`).

### §4 — Personnalisation visuelle des entités

109. **Style stocké en objet JSON `style` sur le nœud** (comme `fields`) : `shape`,
    `borderStyle/Width/Color`, `fillColor/Opacity/transparentFill`, `textSize`.
    Fusion LWW à l'échelle de l'objet style (édition rare, mono-utilisateur en
    général). Rendu par NodeShell via **variables CSS** (`--nd-*`) posées seulement
    pour les propriétés personnalisées (repli sur les défauts du thème). Formes :
    `border-radius` (rectangle/arrondi/capsule/cercle) ou `clip-path` porté par
    `.nd-clip` (losange/hexagone) — jamais sur `.nd-shell`, pour **ne pas rogner les
    poignées** de connexion (§1 v1.2). Pipette de style via un presse-style local
    (BoardView). « Réinitialiser » supprime la clé `style` (retour au défaut du
    type, couleur de catégorie). Styles synchronisés P2P et inclus aux exports
    JSON/PNG (readAllNodes + rendu DOM).

### §2 — Signature de code & SmartScreen

110. **Signature pilotée par variables d'environnement, jamais de secret au dépôt.**
    `electron-builder.yml` : `signingHashAlgorithms: [sha256]`, horodatage RFC-3161
    (`timestamp.sectigo.com`), `publisherName`, `copyright`. Le certificat est fourni
    par `CSC_LINK`/`CSC_KEY_PASSWORD` (OV .pfx, auto-détectés) ou
    `--config.win.certificateSubjectName` (EV, magasin Windows). Sans ces variables,
    `npm run build:win` produit un binaire **non signé mais fonctionnel** (l'exigence
    « build:win doit fonctionner » est préservée). `verifyUpdateCodeSignature: false`
    tant que non signé (auto-update non bloqué ; à repasser à true après signature).
    README : guide d'achat (OV suffit, EV supprime l'avertissement immédiatement ;
    Certum/Sectigo/SSL.com), commandes de build signé, et section « Installation »
    utilisateur (Informations complémentaires → Exécuter quand même). Aucun
    comportement de type malware : écritures cantonnées à `%APPDATA%/COSINT` + fichiers
    choisis via dialogues, aucun processus lancé, navigation/permissions/téléchargements
    bloqués (main/security.ts).

## Correctifs issus de la revue v1.4 (revue multi-agents adversariale)

Revue multi-agents (3 dimensions × vérification adversariale indépendante, 23 agents,
20 findings candidats) → **17 findings confirmés**, corrigés :

111. **[HIGH] Première révocation jamais détectée** : le watcher gardait
    `revocationSnapshotRef !== ''`, ce qui supprimait la transition `'' → jeton`
    (première révocation). Corrigé : détecter TOUTE différence avec le jeton
    snapshotté à la connexion (l'admin pré-fixe son snapshot pour ne pas s'auto-révoquer).
112. **[HIGH] Le filtre de rôle révoquait des transactions MULTI-auteurs** : la synchro
    initiale (`syncStep2`) est une seule transaction contenant l'historique de tous les
    auteurs ; si l'un était aujourd'hui rétrogradé visiteur, `guard.undo()` effaçait TOUT
    le tableau. Corrigé : ne garder QUE les transactions à **un seul auteur** (forme
    d'une édition en direct) ; les transactions multi-auteurs portent du contenu déjà
    validé et ne sont jamais révoquées (un pair ne contrôle que son propre clientID, il
    ne peut pas forger une transaction multi-auteurs).
113. **[HIGH] Menu contextuel de lien + redimensionnement + barre de lien non gardés
    pour un visiteur** : `onEdgeContextMenu`, la barre `EdgeToolbar`, le
    `NodeResizer` et l'écriture de dimensions dans `onNodesChange` contournaient
    `canEdit`. Corrigés (masqués/no-op pour un visiteur), en plus du filtre de réception.
114. **[MEDIUM] `effectiveRole('excluded')` → éditeur** : un participant exclu était
    traité en éditeur par défaut (ses écritures acceptées). Corrigé : « excluded » →
    `visitor` (ses écritures sont révoquées à la réception).
115. **[MEDIUM] Migration d'images inline exécutée par un visiteur** : `migrateInlineImages`
    tournait pour tous ; un visiteur écrivant `content = hash` était révoqué à la
    réception, restaurant la grosse valeur inline d'un coup. Corrigé : la migration ne
    s'exécute pas pour un visiteur.
116. **[MEDIUM] Transfert d'image interrompu → barre de progression éternelle** : aucun
    délai ne faisait passer un `loading` figé en `error`. Corrigé : `ImageNode` bascule
    en erreur après `STALL_MS` (20 s) sans progression ; « Réessayer » réévalue l'état
    (les chunks manquants peuvent arriver si un pair les détenant se reconnecte).
117. **[MEDIUM] Divers §6bis/§3/§4** : pipette de style qui fusionnait au lieu de
    remplacer (→ `applyNodeStyle`) ; `visibleNodeFields` qui « ressuscitait » les champs
    masqués quand on masquait le dernier visible (→ détection explicite sur
    `shown !== undefined`) ; Suppr/Retour arrière supprimant le nœud édité depuis un
    `<select>`/`<button>` du panneau (→ garde élargie) ; `buildSocialUrl` transformant un
    identifiant à points (`john.doe`) en URL morte (→ détection URL par schéma/chemin/hôte
    connu) ; anneau de sélection absent sur losange/hexagone (→ règle dédiée) ; poignée de
    glissement seule « draggable » + nettoyage `onDragEnd` (sélection de texte préservée) ;
    numéros à points pris pour des liens (→ TLD alphabétique).
118. **[LOW] Chunk corrompu irréparable + avatar de lobby** : `registerFile` compare
    désormais le CONTENU (et non la présence) → un chunk corrompu est réécrit
    (`resumeFile` répare) ; le lobby ne diffuse plus la data-URL d'avatar (initiales).

### Limites v1.4 assumées et documentées (non corrigées, honnêtes)

119. **[HIGH — inhérent] Synchro INITIALE d'un tableau déjà chargé d'images.** Voir
    n°98. Non corrigée : la seule vraie correction (fragmentation au niveau transport)
    n'est PAS injectable proprement — y-webrtc 10.3.0 n'accepte pas de classe `Peer`
    personnalisée via `peerOpts`, et patcher les internes de simple-peer (send +
    réassemblage avant le handler 'data' de y-webrtc) est fragile et non testable sans
    banc WebRTC réel (risque de casser la connexion qui MARCHE). Le critère d'acceptation
    obligatoire §1.6 (les deux pairs connectés, ajout en direct) est satisfait ; le cas
    « rejoindre un tableau ayant déjà des images » est borné par la compression et, en
    pratique, la négociation SCTP Chromium↔Chromium tolère de gros messages ; y-webrtc
    avale d'ailleurs l'exception d'envoi (le pair ne casse pas, mais peut ne pas recevoir
    l'état initial). Documenté README.
120. **[HIGH — inhérent CRDT] Suppressions non attribuables au filtre de réception.**
    Le filtre révoque les AJOUTS et MODIFICATIONS non autorisés (auteur identifié par le
    clientID Yjs dont l'horloge avance). Une SUPPRESSION pure n'avance pas l'horloge de
    son auteur et le `deleteSet` Yjs ne porte pas l'identité du supprimeur → une
    suppression émise par un client VISITEUR MODIFIÉ n'est pas révocable. L'UI officielle
    interdit déjà la suppression à un visiteur (Suppr, clic droit, poignées gardés) ;
    recours contre un client modifié : Ctrl+Z (tout éditeur/admin restaure) + exclusion +
    régénération du code. Une solution « tombstone » (suppression douce attribuable)
    a été écartée : elle change toute la sémantique de suppression et fait croître le
    document sans fin. Cohérent avec la « limite théorique du modèle sans serveur ».
121. **[LOW] La Y.Map `files` croît sans GC.** Un nœud image supprimé et chaque avatar
    superséré laissent leurs chunks. L'adressage par contenu BORNE la croissance aux
    images/avatars DISTINCTS réellement utilisés (les réimports sont dédupliqués). Un GC
    automatique n'a pas été implémenté : en P2P live, supprimer un fichier qu'un nœud
    image concurrent (pas encore synchronisé) référence, ou un avatar d'un pair non
    encore vu par l'awareness, casserait l'affichage — le risque dépasse le bénéfice
    (croissance lente). Un « compactage » coordonné est une évolution possible.

## Ajustements produit v1.4 (retours utilisateur)

122. **Formes d'entités supprimées.** Le choix de forme (cercle/losange/hexagone/
    capsule) n'apportait pas de valeur et compliquait le rendu (clip-path, poignées) :
    retiré de l'UI, du modèle (`EntityStyle.shape`) et du CSS. Les entités restent des
    **rectangles arrondis**. Le reste de la personnalisation §4 (bordure, fond, opacité,
    transparent, taille du texte, pipette, réinitialisation) est conservé. Un `shape`
    hérité d'un ancien document est simplement ignoré à la lecture.

123. **Aucune limite d'affichage des détails.** Par défaut, un nœud entité/source
    affiche désormais **TOUS ses champs renseignés** (au lieu des 2 premiers) — mettre
    10 numéros de téléphone les montre tous. Les nœuds entité/source passent en
    **hauteur automatique** (React Flow mesure le contenu ; la hauteur stockée sert de
    minimum, le redimensionnement manuel fixe ce minimum, le contenu peut dépasser). L'œil
    (§6bis) permet toujours de masquer explicitement des champs.

124. **Blocage des versions antérieures à la connexion.** La version applicative est
    injectée au build (`__APP_VERSION__` via Vite `define`). Le demandeur la publie dans
    sa requête de lobby ; le membre approbateur **refuse d'emblée** (motif `outdated`,
    quel que soit le mode d'accès) toute demande dont la version est STRICTEMENT
    antérieure à la sienne (`isOlderVersion`, testé), avec un message dédié « Version trop
    ancienne — mettez à jour ». Enforcement au **point de jointure** (lobby) ; un membre
    déjà admis qui rétrograderait puis reviendrait avec le secret mémorisé est un cas
    limite documenté (l'awareness ne peut pas forcer la déconnexion d'un vieux client qui
    ne coopère pas).

## Décisions v1.5 (évolution — synchronisation fiable + confort d'usage)

### §1 — Bugs de synchronisation qui cassaient le travail en équipe (priorité absolue)

125. **§1a — Fragmentation applicative du transport WebRTC (`sync/peerFraming.ts`).**
    *Cause racine du « nouvel arrivant voit un canvas vide ».* Quand un pair rejoint un
    tableau déjà rempli, y-webrtc lui envoie l'état initial complet (`syncStep2`) en UN
    SEUL message DataChannel. Dès qu'il contient une image (chunks de la Y.Map `files`),
    ce message dépasse la taille maximale d'un message SCTP négocié (~256 Ko côté
    Chromium) : `simple-peer.send()` lève une exception que y-webrtc AVALE silencieusement
    (`try {…} catch {}`) — l'arrivant ne reçoit jamais l'état initial, alors que la
    présence (petits messages) fonctionne. C'était admis noir sur blanc en limite v1.4
    (n°98). **Correctif :** on instrumente chaque `WebrtcConn.peer` (sans forker
    node_modules) — l'ENVOI découpe tout message > 48 Ko en trames bornées
    `[MAGIC, msgId, index, total, …payload]`, la RÉCEPTION les réassemble avant de les
    remettre au handler d'origine de y-webrtc (capturé puis ré-enveloppé). Les petits
    messages passent INCHANGÉS (octet de tête 0xFB impossible pour un vrai message Yjs
    dont le type tient sur 1 octet 0..4) → compatibilité descendante totale. Testé
    (`tests/peerFraming.test.ts` : round-trip d'un message de 300 Ko, trames en désordre,
    passthrough d'un message normal).

126. **§1a — Écran de synchronisation initiale + backoff (`useInitialSync`,
    `SyncOverlay`).** Un nouvel arrivant voit « Synchronisation du tableau… » (avec
    progression : pairs joints, éléments reçus) TANT QUE l'état complet n'est pas reçu —
    jamais un canvas vide. Considéré prêt quand `meta.createdAt > 0` (preuve que l'état
    initial est arrivé ; un membre qui rouvre un tableau en cache local l'a d'emblée) ou
    quand le provider a signalé une synchro complète (`synced`). Si rien n'arrive après
    4/8/16 s, on relance automatiquement signalisation + découverte (backoff, journalisé)
    plutôt que de rester bloqué.

127. **§1a — Correction du faux « partage révoqué » à l'arrivée.** Le veilleur de
    révocation snapshotait `meta.shareRevocation` sur le document ENCORE VIDE d'un
    arrivant (valeur ''), puis la première sync livrait un jeton historique non vide →
    faux positif « révoqué » qui éjectait l'arrivant en solo. **Correctif :** la référence
    de partage n'est ARMÉE qu'une fois l'état initial reçu (`shareBaselineReadyRef`), en
    re-snapshotant à ce moment-là les vrais jetons SANS réagir. Un jeton historique ne
    déclenche donc plus de révocation à tort.

128. **§1b/§1c — Rotation transparente du code vs révocation (`sync/rotation.ts`).**
    *Mécanisme de migration transparente des participants lors de la rotation de code
    (livrable §7.2).* La v1.4 implémentait « régénérer » COMME une révocation (un seul
    champ `shareRevocation`), sans canal pour pousser le nouveau secret : tous les
    participants étaient éjectés en solo. On distingue désormais deux opérations :
    - **Révoquer** (`shareRevocation`, boardOps) = couper le partage : TOUT le monde
      repasse en solo (comportement voulu, bouton « Révoquer le partage (déconnecter tout
      le monde) »).
    - **Faire tourner le code** (rotation, bouton « Générer un nouveau code (garder les
      participants) ») = invalider l'ancien code pour les NOUVEAUX venus tout en gardant
      les participants déjà connectés.

    **Migration transparente :** chaque participant connecté publie une clé publique
    éphémère (`rekey`, ECDH P-256) dans son awareness. À la rotation, l'admin génère un
    nouveau code + secret, SCELLE le couple `{code, secret}` à la clé publique de CHAQUE
    participant connecté (hors exclus) via ECDH→AES-GCM (`sealSecret`) et écrit ces
    enveloppes dans `meta.shareRotation = { token, grants: { userId → SealedSecret } }`.
    Ces enveloppes se propagent sur le salon ACTUEL (ancien, encore chiffré par l'ancien
    secret ; seul le destinataire peut ouvrir la sienne) ; l'admin bascule ensuite vers le
    nouveau salon. Chaque participant détecte le changement de `token`, ouvre son
    enveloppe avec sa clé privée et rejoint le nouveau salon SANS interruption ni retour
    au mode solo (`reconfigureShare`). Un détenteur de l'ANCIEN code NON connecté (donc
    sans enveloppe) reste sur le salon mort → il perd l'accès (c'est le but de la
    rotation). `shareRotation` est ajouté à `SHARING_META_KEYS` (roleGuard) → écriture
    réservée à l'admin. Testé (`tests/p2p.integration.test.ts` : B connecté reçoit et
    déchiffre le nouveau code/secret ; un userId absent n'obtient rien).

129. **§1d — Fiabilisation du rendu (disparitions aléatoires d'éléments).** *Cause
    racine.* `useBoardData` reconstruit tout le tableau à chaque tick Yjs ; les objets
    nœuds React Flow repartaient alors SANS `measured`, ce qui fait réinitialiser à React
    Flow (`adoptUserNodes`) les `handleBounds` et masquer les nœuds auto-hauteur
    (`visibility:hidden`) — faisant DISPARAÎTRE liens (en premier) et nœuds jusqu'au
    redémarrage. **Correctif :** on REPORTE `measured` (lu via `reactFlow.getNode(id)`)
    dans les objets reconstruits → poignées et affichage restent stables, plus aucun
    démontage d'edges. Bouton « Rafraîchir l'affichage » (panneau de diagnostic) qui
    force une re-mesure complète (sans report de `measured` pour un rendu), réparant tout
    désalignement résiduel SANS quitter l'app. Journal de synchronisation (`store/syncLog`)
    affiché dans le diagnostic (arrivées, migrations, fragmentation, rafraîchissements).

130. **§1e — Limite de participants réellement bloquante.** Vérification à DEUX points :
    (1) à l'APPROBATION — le membre approbateur refuse toute demande avec un motif explicite
    « tableau complet » (`reason: 'full'`) quand le nombre de participants du document
    (awareness) atteint la limite, tous modes confondus ; (2) à la CONNEXION effective —
    `watchParticipantLimit` fait se retirer proprement le surnuméraire (déconnexion
    complète, jamais d'état à moitié connecté), couvrant les approbations quasi simultanées
    par plusieurs membres. Message clair « Tableau complet (N/N) — impossible de rejoindre
    pour le moment ». Testé (`tests/p2p.integration.test.ts` : `isFull → refused 'full'`).

### §4 — Zones : déplacement du contenu

131. **Détection d'appartenance à une zone par recouvrement géométrique (livrable §7.2).**
    Un nœud est considéré « sur » une zone si son CENTRE (`x + width/2`, `y + height/2`) est
    dans le rectangle de la zone. Ctrl+glisser sur une zone déplace la zone ET tous ces
    nœuds (capturés à `onNodeDragStart`, décalés du même delta pendant `onNodeDrag`). Sans
    Ctrl, la zone bouge seule. Pas de conflit avec le pan Ctrl+clic (v1.3) : celui-ci ne
    s'active que sur le FOND vide (`react-flow__pane`), jamais sur un nœud/zone. Le nom de
    zone (double-clic pour éditer, Entrée/blur valide) était déjà en place (GroupNode).

### §6 — Espacement des libellés catégorie · type

132. **Catégorie et type séparés partout.** Bug « InternetCompte / profil » : dans
    l'en-tête d'entité, la catégorie et le titre (repli = type) étaient deux `<span>`
    inline sans style, donc collés. Correctif CSS : `.nd-entity-head-text` en colonne,
    `.nd-entity-cat` en petite étiquette au-dessus. Le panneau Détails affiche « Catégorie
    · Type » avec séparateur. Le sélecteur et les filtres montraient déjà catégorie et type
    dans des sections distinctes.

### §3 — Badges de statut (`lib/status.ts`)

133. **Un badge de statut par élément, posable sur nœuds ET liens.** Sept valeurs (Aucun,
    Confirmé, Problème, Faux positif, Question, Stop, En attente) définies dans un fichier
    unique et extensible (couleur + glyphe + libellé i18n). Stocké dans un champ `status`
    du Y.Map du nœud/lien (absent = 'none', jamais écrit → pas de bruit). Pastille en coin
    du nœud (NodeShell) et près du lien (CosintEdge). Réglable depuis les barres
    contextuelles (NodeToolbar, EdgeToolbar) ET le clic droit (SelectionContextMenu pour
    tout type de nœud + multi-sélection, EdgeContextMenu). Filtre par badge + compteur par
    statut dans la barre de filtres. Inclus dans les exports : JSON (sérialisation), PNG
    (la pastille est dans le DOM capturé), rapport de sources (ligne « Statut »). Testé
    (sérialisation aller-retour nœuds + liens, statut inconnu ignoré).

### §5 — Minimap utile (`BoardMiniMap`)

134. **Mini-carte maison (nœuds + liens).** La MiniMap native de React Flow ne dessine que
    les nœuds (pas les liens) et paraissait vide (aggravé par le bug §1d). On la remplace
    par un SVG maison qui affiche nœuds/entités ET liens à leurs couleurs, le cadre de la
    vue courante, et permet de cliquer/glisser pour se déplacer (conversion écran→tableau
    via la CTM SVG, `setCenter`). Masquée à l'export PNG.

### §2 — Plateformes de comptes (`lib/links.ts`)

135. **Catalogue de plateformes étendu + personnalisées.** Liste unique et extensible
    (`PLATFORMS`) passée à un modèle par GABARIT d'URL (`{id}`) : ~38 plateformes (réseaux
    sociaux + comptes/fournisseurs), chacune avec catégorie, icône et hôtes de détection.
    Les fournisseurs sans URL de profil publique (Google, Proton, e-mail…) ont un gabarit
    vide → l'identifiant brut est conservé. Plateformes PERSONNALISÉES (nom, gabarit `{id}`
    optionnel, icône) mémorisées localement (`store/settings.customPlatforms`) et
    réutilisables. Sélecteur cherchable et groupé (`PlatformPicker`) avec ajout inline
    d'une plateforme personnalisée. Testé (construction d'URL, détection, plateforme
    personnalisée avec/sans gabarit).

### Limites v1.5 assumées

136. **Fragmentation entre versions mixtes.** Un pair v1.4 (non patché) qui recevrait une
    trame fragmentée d'un v1.5 ne saurait pas la lire — MAIS un v1.4 ne recevait de toute
    façon jamais un gros message (c'était le bug §1a), donc aucune régression. Le contrôle
    de version au lobby (n°124) écarte déjà les v1.4 des tableaux v1.5.

137. **Migration de rotation et pairs momentanément déconnectés.** Un participant qui se
    déconnecte pile pendant la fenêtre de rotation (~800 ms) peut manquer son enveloppe et
    devoir re-rejoindre avec le nouveau code. Cas limite accepté ; l'enveloppe reste dans
    le document (le pair peut la lire s'il revient assez vite).

## Correctifs issus de la revue v1.5 (revue multi-agents adversariale)

138. **[HIGH] §1d — Le report de `measured` lisait le mauvais nœud.**
    `reactFlow.getNode(id)` renvoie le *userNode* qu'on a nous-mêmes passé (sans
    `measured` en mode contrôlé) : le report était un **no-op** et la disparition
    persistait. Corrigé en lisant `reactFlow.getInternalNode(id)?.measured` (le nœud
    INTERNE porte la mesure réelle mise à jour par React Flow). Le bouton « Rafraîchir
    l'affichage » utilise désormais l'API dédiée `useUpdateNodeInternals` (au lieu d'une
    mutation de ref en phase de rendu, fragile sous React StrictMode).

139. **[HIGH] §1a — Le gate de synchro s'ouvrait sur un canvas vide.** y-webrtc émet un
    `synced: true` **vacueux** quand la DERNIÈRE connexion pair se ferme
    (`room.webrtcConns` vidée) — y compris déclenché par notre PROPRE backoff de retest
    (disconnect/connect) ou par un échec ICE. S'y fier ouvrait le gate (« Synchronisation
    terminée ») sur un tableau distant pourtant rempli. Corrigé : le signal de « prêt »
    repose UNIQUEMENT sur l'arrivée du meta du document (`readMeta(doc).createdAt > 0`,
    toujours écrit par `initBoardMeta`), fiable ; l'événement `synced` n'est plus consulté.

140. **[MEDIUM] §1a — Fragmentation avec backpressure.** L'envoi synchrone de toutes les
    trames d'un état initial > 16 Mio débordait le tampon du DataChannel ; l'exception
    (avalée par y-webrtc) laissait un message partiel jamais complété (retour du bug).
    Corrigé : les trames sont mises en FILE (ordre préservé) et drainées tant que
    `bufferedAmount < 8 Mio` ; un échec de `send()` **ne retire pas** la trame de la file
    (réessai différé) → plus de perte silencieuse. Drainage abandonné si le peer est détruit.

141. **[HIGH] §2 — Réécriture silencieuse d'un champ social vers x.com.** La plateforme
    n'étant pas persistée mais re-déduite de la valeur (`platformForUrl`, limité aux
    plateformes intégrées), une valeur d'une plateforme PERSONNALISÉE ou SANS URL de
    profil retombait sur Twitter au montage, et un simple blur réécrivait le champ en
    `https://x.com/…`. Corrigé sur deux fronts : (1) `customToPlatform` DÉRIVE l'hôte du
    gabarit → les plateformes personnalisées sont détectables depuis une URL stockée
    (`detectPlatform` consulte intégrées + personnalisées) ; (2) un garde `dirty` empêche
    toute réécriture sur un blur PASSIF (aucune saisie utilisateur) — indispensable pour
    les plateformes sans hôte (identifiant brut) dont la plateforme n'est pas récupérable.

142. **[LOW] §5 — Dérive du glisser dans la mini-carte.** Le viewBox dépendait du cadre de
    vue courant : pendant un glisser de navigation, déplacer le cadre étendait les bornes
    → le viewBox changeait → la correspondance curseur→tableau dérivait (« chasse »).
    Corrigé : le cadrage est FIGÉ pour toute la durée du glisser (snapshot au pointerdown).

143. **[LOW] §6 — Exclusion enforced dès la première synchro.** Le veilleur établissait sa
    référence de partage sur la première synchro puis retournait sans contrôler
    l'exclusion (état COURANT, pas un changement de jeton). Un participant exclu ré-admis
    par le lobby (le seal du lobby ne connaît pas le userId) restait donc connecté sur un
    tableau inactif. Corrigé : l'exclusion est vérifiée aussi sur la passe d'établissement
    de la référence.

144. **[MEDIUM, PRÉ-EXISTANT] roleGuard aveugle aux suppressions pures.** La revue a
    reconfirmé la limite déjà documentée (n°120) : une transaction distante composée
    UNIQUEMENT de suppressions n'avance aucune horloge → pas d'auteur détectable → non
    révocable. Inchangé (choix assumé : le « tombstone » alourdit la sémantique et fait
    croître le document ; recours : Ctrl+Z + exclusion + rotation du code).

## Décisions v1.6 (évolution — contrôle des liens, ergonomie, bloc de code)

Version cible **1.6.0**. Cinq chantiers : routage manuel des liens (§1), ergonomie
zoom/poignées (§2), gestionnaire de raccourcis clavier (§3), auto-grandissement des
zones de texte (§4), bloc de code (§5). Format `.trace` : **version 4** (les
versions 1 à 3 restent lues ; les nouveaux champs sont OPTIONNELS → un fichier v3
s'ouvre sans erreur, liens sans routage). Blocage des pairs antérieurs conservé (un
pair < 1.6.0 ne rejoint pas un tableau 1.6 : `sync/lobby.ts` + `lib/version.ts`),
donc pas de souci de rétro-compat P2P intra-session (les nœuds `code` inconnus d'un
1.5 ne se rencontrent jamais).

### §2 — Ergonomie du zoom et des poignées (`flow/ZoomCompensator.tsx`, CSS)

- **Compensation inverse-zoom par variable CSS.** Poignées de connexion, poignées de
  redimensionnement, zones de clic, waypoints et badges de statut vivent DANS la
  couche transformée de React Flow : leur taille écran est multipliée par le zoom, et
  devient minuscule au dézoom. Plutôt qu'abonner CHAQUE nœud au zoom (coûteux : tous
  les nœuds se re-rendraient à chaque cran de zoom — cf. le précédent `CursorsOverlay`
  qui, lui, est un seul overlay), un unique composant `ZoomCompensator` (monté dans
  `<ReactFlow>`) lit le zoom via `useStore` et publie **une** variable CSS
  `--fl-inv-zoom` (inverse du zoom, borné [0,5 ; 6]) sur le conteneur `.fl-canvas-wrap`.
  Elle est HÉRITÉE par les nœuds ET l'overlay des libellés de liens. Le CSS applique la
  compensation avec la propriété CSS **indépendante `scale:`** (et non `transform:`),
  qui se compose avec le `transform: translate(...)` que React Flow utilise déjà pour
  positionner les poignées — donc **sans casser leur placement** (piège vérifié dans le
  CSS de React Flow : `.react-flow__handle-*` occupe `transform`, `.react-flow__resize-control.handle`
  occupe `translate:`, les deux laissent `scale:` libre).
- **Bornes par élément** (`clamp()` en CSS) : poignées [0,8 ; 3], badges [0,85 ; 2,4] —
  « lisible au dézoom sans devenir énorme ». Taille de base des badges légèrement
  augmentée (18 px en coin de nœud, 17 px sur les liens).
- **Zone de clic élargie** : pseudo-élément `.nd-handle::before { inset: -9px }` (suit
  l'échelle de la poignée), on ne vise plus au pixel près.

### §4 — Auto-grandissement des zones de texte (`components/common/AutoTextarea.tsx`)

- **Un composant réutilisable** `AutoTextarea` (textarea contrôlé qui mesure
  `scrollHeight` à chaque frappe et ajuste sa hauteur jusqu'à `maxHeight`, puis scroll)
  généralise l'auto-grandissement — déjà présent au niveau des nœuds entité/source
  (§6bis v1.4) — à tous les champs multilignes restants : champs « texte long » du
  panneau Détails (dont descriptions de sources), composeur de commentaires, éditeur de
  note du canvas, et l'éditeur de code (§5).
- **Notes du canvas rendues auto-hauteur.** Pour honorer « pas de texte masqué », les
  nœuds `text` et `timestamped` rejoignent l'ensemble AUTO_HEIGHT_KINDS
  (`lib/nodeStyle.ts`, partagé NodeShell/BoardView) : ils grandissent pour afficher tout
  leur contenu (la hauteur stockée reste un minimum). Auparavant un contenu trop long
  était rogné. Choix assumé : un contenu très long agrandit le nœud (cohérent avec les
  entités/sources depuis v1.4) ; l'éditeur, lui, plafonne puis scrolle.
- **Titres laissés en champ mono-ligne** (`<input>`) : le texte reste visible pendant la
  frappe (défilement horizontal), aucun masquage vertical à corriger ; les convertir en
  textarea changerait la sémantique d'Entrée. Non retenu.

### §1 — Routage manuel des liens (`lib/edgeRouting.ts`, `edges/CosintEdge.tsx`)

- **Modèle de données** (champs OPTIONNELS sur `BoardEdgeData`, absents = tracé auto) :
  `waypoints: {x,y}[]` en coordonnées **absolues** du tableau (donc stables au
  déplacement d'un nœud — le fil ne « saute » pas), et `sourceAnchor`/`targetAnchor`
  (`t|b|l|r`) pour le côté de départ/arrivée. Persistés dans `sync/model.ts` (lecture
  défensive : waypoints malformés ignorés) et le `.trace` (`sanitizeEdge`). `EdgePatch`
  étendu ; `updateEdge` clone la liste de waypoints ; `resetEdgeRouting` SUPPRIME les
  clés (updateEdge ignore `undefined`, il ne peut pas retirer une clé) ; `reverseEdge`
  **inverse aussi** l'ordre des waypoints et échange les ancres (sinon le routage se
  retrouverait à l'envers/sur la mauvaise extrémité).
- **Waypoints = mécanisme unifié de contrôle.** Le cahier des charges distingue
  « points de contrôle » (torsion de la courbe) et « points de passage ». On les
  **unifie** en un seul primitif : des points par lesquels le fil PASSE, avec des
  poignées déplaçables sur la courbe. En bézier, la courbe est lissée pour passer par
  chaque point (Catmull-Rom → Bézier cubique) : déplacer un point règle donc la torsion
  de la courbe (exigence « contrôle de la torsion »). En coudé, segments orthogonaux
  passant par les points ; en droite, polyligne. Rationale : un seul primitif,
  entièrement synchronisé P2P, sérialisable et testable — plutôt que des poignées de
  contrôle « hors courbe » (control points bézier classiques) difficiles à synchroniser
  et déroutantes. Documenté comme choix produit.
- **Interaction** (dans `CosintEdge`, quand le lien est sélectionné et éditable) : ronds
  pleins = waypoints (glisser pour déplacer, clic droit pour supprimer) ; ronds creux au
  milieu de chaque segment = ajout par glisser ; double-clic sur le lien (via
  `onEdgeDoubleClick` de BoardView) = ajout à la position cliquée (segment le plus
  proche). Le glissement écoute au niveau `window` (les ronds SVG sont recréés à chaque
  écriture Yjs, comme les nœuds pendant un déplacement — la capture de pointeur sur
  l'élément ne survivrait pas). Écriture continue pendant le glissement (même approche
  que `moveNodes`).
- **Ancrage** : réglage DÉTERMINISTE via le panneau Détails (deux sélecteurs
  Départ/Arrivée : Auto/Haut/Bas/Gauche/Droite → `setEdgeAnchor`), doublé du **tirer-
  déposer** de l'extrémité sur une autre poignée du même nœud (`onReconnect` de React
  Flow → fixe l'ancre ; les dépôts vers un autre nœud sont ignorés — la source/cible
  d'un lien reste immuable ; aucun `onReconnectStart/End` de suppression, donc pas de
  suppression accidentelle). L'ancrage est aux **4 côtés** (poignées exposées par le
  nœud) ; le « point précis du bord » n'est pas retenu (discret = robuste). Quand des
  waypoints existent, l'ancre AUTO vise le premier/dernier waypoint (le fil part du bon
  côté).
- **Réinitialiser** (« Tracé automatique ») : bouton dans le panneau Détails ET entrée
  du menu contextuel (clic droit) du lien.
- **Export** : le chemin SVG (waypoints compris) est rendu par `<BaseEdge>` → capturé
  tel quel dans le PNG ; les poignées ne s'affichent que `selected` (donc jamais à
  l'export, `selected` étant forcé à false). Inclus au JSON via la sérialisation.

### §5 — Bloc de code (`lib/prism.ts`, `components/nodes/CodeNode.tsx`)

- **Bibliothèque retenue : Prism.js** (`prismjs` 1.30), et NON Monaco/CodeMirror.
  Justification : Prism est léger (le renderer packagé passe de ~2,3 à ~2,6 Mio — Monaco
  ajouterait plusieurs Mio et des web-workers), empaqueté depuis `node_modules` (donc
  conforme à la **CSP stricte** `script-src 'self'`, aucun accès réseau : les grammaires
  sont importées STATIQUEMENT dans l'ordre de leurs dépendances, pas d'autoloader). La
  « coloration en direct » exigée est obtenue par la technique du **textarea transparent
  superposé à un `<pre>` colorié** aux mêmes métriques (police, interligne, tabulation) :
  on tape dans le textarea (caret visible, texte transparent), le `<pre>` en dessous
  montre les couleurs, le conteneur défile en bloc (pas de synchro de scroll manuelle).
  CodeMirror 6 n'était nécessaire que si cette technique ne suffisait pas — elle suffit.
- **Aucun thème Prism importé** : les couleurs des jetons passent par des variables CSS
  (`code.css`) déclinées pour le thème sombre (défaut) et clair — cohérence avec l'app.
- **Modèle** : nouveau `NodeKind` `'code'` (le `Record<NodeKind,…>` de `nodeTypes`,
  `DEFAULT_SIZES`, `NODE_KINDS` force à tout renseigner). Code dans `content` (donc
  couvert par la recherche plein texte Ctrl+F automatiquement), titre optionnel dans
  `title`, langage dans un nouveau champ optionnel `language` (persisté model + trace).
  ≥ 20 langages (JS/TS/JSX/TSX, Python, HTML, CSS, JSON, SQL, Bash, PHP, Java, C, C++,
  C#, Go, Rust, YAML, Markdown, texte brut). Menu de langage cherchable, bouton
  « Copier » (IPC presse-papier existant `copyText`), bouton plein écran (Modal). Nœud
  redimensionnable, scroll interne au-delà (PAS auto-hauteur React Flow : le code peut
  être volumineux). Numéros de ligne dans une gouttière collée à gauche (visible au
  scroll horizontal), indentation préservée (Tab = 2 espaces).
- **Présentation** : le bloc apparaît comme une nouvelle **catégorie « Code »** dans le
  sélecteur d'entités (à côté de Business, Internet — via une sentinelle
  `CODE_BLOCK_PICK` que BoardView reconnaît pour créer un nœud `code` et non une
  entité), ET comme entrée directe dans le menu double-clic et la barre d'outils.

### §3 — Gestionnaire de raccourcis clavier (`lib/shortcuts.ts`, `store/shortcuts.ts`)

- **Centralisation d'abord.** Un module unique `lib/shortcuts.ts` déclare toutes les
  ACTIONS raccourciables (id stable, catégorie, libellé, combinaison par défaut, `null`
  = sans défaut) et les utilitaires de combinaison. Le répartiteur clavier de BoardView
  (auparavant une cascade de `if` codés en dur) dérive une table `combinaison → action`
  de la configuration et appelle le gestionnaire correspondant. Plus aucun raccourci
  codé en dur dispersé (sauf Échap, cas d'UI non réassignable).
- **Modèle de configuration** : `store/shortcuts.ts` (zustand + persist localStorage,
  « par poste ») ne stocke que les **écarts** au défaut (`overrides`) — clé absente =
  défaut, chaîne = réassignée, `null` = SUPPRIMÉE. Le raccourci EFFECTIF combine défauts
  et overrides. Format d'une combinaison : chaîne normalisée `Mod+Shift+K` (`Mod` = Ctrl
  ou Cmd), ordre des modificateurs fixe pour l'égalité. `Ctrl++` et `Ctrl+=` normalisés
  pareil (zoom). Fonctions pures testées : `bindingFromEvent`, `effectiveBinding`,
  `findConflict`, `bindingToActionMap`, `exportBindings`, `sanitizeImportedBindings`.
- **UI** (`components/home/ShortcutsSettings.tsx`, section des Paramètres) : liste
  groupée par catégorie, filtre de recherche, réassignation par **capture en direct**
  (on presse la combinaison ; l'écoute est en phase de **capture** + `stopPropagation`
  pour que la touche — dont Échap qui annule — ne remonte PAS au gestionnaire Échap de
  la modale), réinitialisation / suppression par action, **détection de conflit**
  (prévient et propose de réassigner en retirant le raccourci à l'autre action),
  import/export JSON (téléchargement Blob / `<input type=file>` — pur renderer, sans IPC,
  compatible CSP) et « Tout réinitialiser aux valeurs par défaut ».
- **Limite assumée** : les accélérateurs du menu natif (processus principal,
  `src/main/menu.ts` : export, import, paramètres) restent codés côté main et ne passent
  pas par ce gestionnaire (ils échappent au keydown du renderer). Documenté ; les
  raccourcis du CANVAS sont, eux, entièrement configurables. La suppression est reliée à
  « Suppr » (Retour arrière n'y est plus mappé par défaut — réassignable).

### Migration & tests

- **Migration** : tous les nouveaux champs (routage de liens, langage de code) sont
  optionnels et lus défensivement → un tableau/fichier v1.5 s'ouvre sans erreur, les
  liens existants reçoivent le tracé par défaut (aucun waypoint). `TRACE_VERSION` = 4,
  `SUPPORTED_VERSIONS` = [1,2,3,4].
- **Tests ajoutés** (34) : `edgeRouting.test.ts` (aller-retour Y.Map + `.trace` des
  waypoints/ancrages, migration v3→v4, construction du tracé, waypoints malformés
  ignorés), `codeNode.test.ts` (langage + contenu round-trip, repli plaintext,
  coloration réelle avec jetons `.token` — y compris PHP), `shortcuts.test.ts`
  (normalisation dont AltGr, effectif défaut/réassigné/supprimé, conflit, table
  inverse, import/export).

## Correctifs issus de la revue v1.6 (revue multi-agents adversariale)

Chaque candidat de la revue a été confirmé par un second agent (falsification) avant
correction. 6 défauts réels corrigés (0 réfuté après vérification).

1. **[HIGH] §5 — Coloration entièrement désactivée par un hook PHP.** `prism-php`
   enregistre un hook GLOBAL « après-tokenisation » qui déréférence
   `Prism.languages['markup-templating']`. Sans l'import préalable de
   `prism-markup-templating`, CHAQUE appel à `Prism.highlight` (tous langages) levait
   une `TypeError` avalée par le `try/catch` de `highlightCode` → tous les blocs
   s'affichaient en texte brut, sans erreur visible. Corrigé : import de
   `prismjs/components/prism-markup-templating` AVANT `prism-php`. (Un test le
   verrouille — la coloration produit désormais des jetons, PHP compris.)
2. **[MEDIUM] §2 — Ancrage des liens décalé par la mise à l'échelle des poignées.** Le
   `scale:` posé sur `.nd-handle` se compose « en dedans » du `transform: translate(...)`
   de React Flow : le décalage `-50%` était multiplié par l'échelle, et surtout React
   Flow mesure la poignée via `getBoundingClientRect` (échelle comprise) mais sa largeur
   via `offsetWidth` (hors échelle) → `handleBounds` faux, ancres des liens décalées de
   ~11·(échelle−1) px (jusqu'à 22 px au dézoom) après remesure (création/agrandissement
   d'un nœud auto-hauteur). Corrigé : agrandissement par `width`/`height` (mesure
   cohérente, centre invariant), survol par anneau (plus de `scale`/`transform`). Idem
   pour les poignées de redimensionnement.
3. **[MEDIUM] §1 — Reconnexion : ancrage figé de la mauvaise extrémité.** `onReconnect`
   écrivait les DEUX ancres alors qu'une seule extrémité est tirée (React Flow reporte
   le handle « auto » courant sur l'extrémité non déplacée). Corrigé : mémorisation de
   l'extrémité tirée via `onReconnectStart`, on ne fixe que celle-là.
4. **[MEDIUM] §3 — Raccourcis déclenchés malgré une modale ouverte.** Le garde du
   répartiteur ne testait que `target.closest('.cm-modal-overlay')` : si le focus
   retombait sur `<body>` (hors de la modale), les raccourcis du canvas s'exécutaient.
   Corrigé : sortie anticipée si `document.querySelector('.cm-modal-overlay')` (comme la
   branche Échap).
5. **[MEDIUM] §3 — AltGr traité comme une vraie touche.** `bindingFromEvent` ne filtrait
   pas `AltGraph` (ni CapsLock/NumLock…) → capture d'une combinaison parasite. Corrigé
   par un ensemble `MODIFIER_KEYS`.
6. **[LOW] §5 — Échap inopérant dans l'éditeur de code plein écran.** L'éditeur passait
   `onEscape` à vide et `stopPropagation` sur Échap empêchait la modale de se fermer.
   Corrigé : `onEscape` ferme et committe (comme le bouton ✕).

---

## v1.7 — Import/export CSV, copier-coller, recherche, chronologie, correctifs

### Format de fichier & migration

1. **`TRACE_VERSION` passe de 4 à 5.** Seul champ nouveau : `eventDate?: number` (date
   d'événement d'un nœud, §4). C'est un champ **optionnel** : aucun script de migration
   n'est nécessaire — un fichier v4 s'ouvre tel quel (`eventDate` reste `undefined`). La
   lecture est défensive dans les **trois** chemins qui recopient le modèle champ par
   champ : `sanitizeNode` (fichiers `.trace`), `yMapToNode` (persistance Yjs/IndexedDB)
   et l'écriture symétrique `nodeToYMap`. Oublier l'un des trois ferait disparaître le
   champ selon la provenance (fichier vs doc local). Les tableaux v1.6 s'ouvrent donc
   sans erreur (migration transparente, comme `status`/`waypoints`/`language`).
2. **Version applicative → 1.7.0** dans `package.json` (source unique, propagée au
   renderer via `__APP_VERSION__` et au main via `app.getVersion()`). Le garde-fou de
   compatibilité P2P (`lobby.ts`) refusera automatiquement les pairs strictement
   antérieurs à 1.7.0.

### §1 — Import/export CSV

3. **Parseur CSV maison (RFC 4180), pas de dépendance.** `lib/csv.ts` : champs entre
   guillemets, guillemet doublé `""` échappé, séparateur/retour à la ligne à l'intérieur
   des guillemets, fins de ligne CRLF/LF. Détection du séparateur par comptage **hors
   guillemets** sur la 1re ligne (`,` `;` tabulation). Détection d'en-tête heuristique :
   première ligne « en-tête » si toutes ses cellules sont non vides et non purement
   numériques (surchargeable en mode assisté). BOM UTF-8 retiré à la lecture, ajouté à
   l'écriture (Excel), sortie en CRLF.
4. **Détection d'encodage côté main (`file:open-csv`).** Le fichier est lu en **buffer**
   puis décodé selon son BOM : UTF-16 LE/BE (BOM `FF FE` / `FE FF`, `swap16` pour le BE)
   ou UTF-8 par défaut. L'encodage détecté est renvoyé au renderer (affiché dans
   l'assistant). Choix : couvrir UTF-8 (avec/sans BOM) et UTF-16 — les cas Excel les plus
   fréquents — sans embarquer de bibliothèque de détection lourde ; les autres encodages
   mono-octet sont lus en UTF-8 au mieux.
5. **Heuristiques de type (colonne → type d'entité + type de champ).** Table
   `HEADER_RULES` (`lib/csvSchema.ts`), match **insensible aux accents/casse** (réutilise
   `fold()` de `lib/search.ts`) et **partiel** sur le nom d'en-tête plié : email/mail →
   `email_address` (champ `email`) ; tel/phone/mobile → `phone_number` (`phone`) ;
   domaine → `domain_name`, url/site/web/lien → `website` (`url`) ; ip → `ip` ;
   adresse/ville/pays → `address` ; société/entreprise/org → `company` ;
   pseudo/username/login/alias → `username` ; nom/prénom/name/personne/contact →
   `person` ; date/événement/créé → champ `date`. **Affinage par le contenu** quand
   l'en-tête est neutre : une valeur avec `@` → email, `http`/`www.` → url, suite de
   chiffres (≥ 7) → téléphone. Type indéterminé → `generic_other` (repli officiel de
   `normalizeEntityType`). Le **type d'une ligne** (mode auto) est choisi par priorité
   `person > company > email_address > phone_number > domain_name > website > ip >
   address > username`, sinon `generic_other` ; le **titre** vient de la colonne « titre »/
   « nom » (ou 1re valeur de champ renseignée).
6. **Deux modes de liaison auto-détectés.** Si des colonnes **source** ET **cible**
   existent → mode « liste de liens » : chaque valeur distincte devient une entité, chaque
   ligne un lien (relation depuis une colonne « relation » / libellé traduit ; défaut
   `associated`). Sinon → mode « liste d'entités » : une entité par ligne, colonnes =
   champs. Option facultative « relier par valeur clé partagée » (même e-mail, même
   entreprise…) : liens en **étoile** depuis la 1re entité du groupe (évite l'explosion
   quadratique). Les champs **multi-valeurs** (cellule `a;b;c`) deviennent plusieurs
   champs frères de même libellé/type (symétrique de l'export).
7. **Disposition automatique.** `layoutGraph` : **grille aérée** par défaut (colonnes ≈
   √n, espacement confortable = taille du nœud + marge) ; **graphe force-directed léger**
   pour l'option « graphe » — algorithme **déterministe** (aucun `Math.random`) partant de
   la grille, ~120 itérations de répulsion entre paires + attraction le long des liens, pas
   borné par itération, puis recadrage au coin haut-gauche de l'origine. Choix : pas de
   dépendance de layout (d3-force) — un force-directed maison de ~40 lignes suffit pour de
   petits/moyens graphes et reste reproductible (testable). L'import « ici » recadre la vue
   sur le résultat (`fitView` sur les nœuds importés) ; l'import « nouveau tableau » profite
   du `fitView` de montage.
8. **Import non destructif + garde-fou.** L'assistant ajoute au tableau courant (recentré)
   **ou** crée un nouveau tableau ; jamais d'écrasement. Un seul **`createGraph`** (une
   transaction Yjs) → **un seul Ctrl+Z** annule tout l'import (au lieu d'un pas par nœud).
   Au-delà de **2000 lignes**, confirmation avant génération.
9. **Export CSV = deux fichiers.** Entités : colonnes `type`, `titre`, puis une colonne
   par libellé de champ présent (valeurs multiples jointes par `;`). Liens : `source`,
   `cible`, `relation`, `label` (source/cible = **titre** des nœuds, relisible et
   ré-importable en « liste de liens »). BOM UTF-8. **Aller-retour testé** : réimporter
   l'export des entités reconstruit type + titre + champs (`type`/`titre` reconnus comme
   colonnes spéciales).

### §2 — Copier-coller natif

10. **Événements presse-papiers du DOM (copy/cut/paste), pas le répartiteur de
    raccourcis.** Raison : (a) ils donnent accès au `clipboardData` (lecture impossible
    autrement — `navigator.clipboard.read` est neutralisé par le refus global de
    permissions, §8) ; (b) quand le focus est dans un champ, le navigateur applique son
    copier-coller de **texte** natif et nos gardes le laissent passer. Ainsi Ctrl+C/X/V
    agit sur le texte en édition et sur les nœuds sinon, sans double insertion.
11. **Format `cosint-clip` + presse-papiers interne.** Une sélection est sérialisée en JSON
    (`nodes` + liens **internes** + data-URL des images référencées, sous budget de 4 Mo)
    avec un **nonce**. On écrit ce JSON dans le presse-papiers **système** (interop, coller
    externe) ET on garde une copie **au niveau module** (variable qui survit au remontage
    de `BoardView` → copier-coller **entre tableaux**, alors qu'un seul document Yjs est
    ouvert à la fois). Au collage, si le nonce du presse-papiers correspond à la copie
    interne, on préfère cette dernière (pleine fidélité, images incluses). Le collage
    régénère tous les ids (nœuds ET champs), décale au **centre sous la souris** (sinon
    léger offset), translate les waypoints, remappe les liens et ré-enregistre les images
    absentes du tableau cible. Écriture en un seul `createGraph` (un Ctrl+Z).
12. **Coller du texte externe.** Détection : e-mail → entité `email_address`, téléphone →
    entité `phone_number` (valeur dans le 1er champ + titre), URL → nœud **lien**, sinon
    **note texte**. Choix : l'auto-détection *est* la proposition de type (mode autonome,
    non bloquant) ; un toast indique le type retenu. Un texte multi-lignes reste une note.

### §3 — Recherche

13. **Insensibilité aux accents ajoutée (`fold`).** `lib/search.ts` : décomposition NFD +
    suppression des diacritiques + minuscules (par défaut). Option « sensible à la casse »
    (accents toujours ignorés) ; option « mot entier » (bornes de mot Unicode via
    lookarounds `\p{L}\p{N}`, repli `\b`). Filtre facultatif par **catégorie d'entité**.
14. **Liens désormais cherchés.** La recherche indexe aussi `label` + type de relation
    **traduit** des liens ; résultats **nœuds ET liens** dans une liste combinée, avec
    surlignage (halo `drop-shadow` sur le tracé) et **centrage** sur le milieu des deux
    extrémités. Les métadonnées de type d'entité et de source (type/fiabilité/crédibilité)
    sont ajoutées au texte indexé. On réutilise l'existant (compteur, navigation
    Entrée/Maj+Entrée, exclusion des nœuds masqués par filtre).

### §4 — Chronologie & date d'événement

15. **Modèle : `eventDate?: number` (epoch ms) sur `BoardNodeData`.** Distinct de
    `createdAt` : en OSINT, il date le **fait** observé, pas la saisie. La frise utilise
    `eventDate ?? createdAt`. Édité dans le panneau Détails (`<input type="date">` +
    effacement) ; l'effacement passe par une op dédiée `setEventDate(..., null, ...)` car
    `updateNode` ne peut pas **supprimer** une clé (il ignore `undefined`).
16. **Frise = overlay au-dessus du canvas, React Flow reste monté.** Choix (cf. bug §1d
    v1.6) : ne pas démonter `<ReactFlow>` en basculant en vue Chronologie, sinon perte des
    mesures réinjectées et disparition des nœuds auto-hauteur au retour. La frise est un
    panneau `position:absolute` (z-index 19, sous la Toolbar en 20 pour garder la bascule).
17. **Placement & échelle.** `lib/timeline.ts` (pur, testé) : dérivation des éléments datés
    triés, **voies (lanes)** greedy pour éviter tout chevauchement horizontal (les éléments
    proches dans le temps s'empilent en colonne = regroupement visuel), et pas d'échelle
    **adaptatif** (heure → jour → mois → année) choisi pour ~110 px entre graduations.
    Zoom `px/jour` ajustable, défilement horizontal. Clic → retour au canvas + `locateNode`.
    Export **PNG** (`html-to-image` sur le DOM de la frise) et **CSV** (élément, date ISO,
    type, auteur). Mise à jour temps réel : la frise dérive de `nodes` (source Yjs).

### §5 — Correctifs

18. **§5a bloc de code déplaçable.** Cause : le `<textarea>` plein cadre prenait le focus
    au simple clic (édition implicite) et toutes les surfaces (barre + corps) étaient
    `nodrag`. Correctif : la barre de titre n'est plus `nodrag` (zone de drag dédiée, les
    contrôles restent `nodrag`) ; hors édition le textarea est neutralisé
    (`pointer-events:none`, `tabIndex -1`, `readOnly`) → le simple clic sélectionne/déplace ;
    l'édition démarre au **double-clic** dans le code (ou bouton « Éditer »), se termine au
    blur/Échap. Curseur adapté (déplacement en aperçu, texte en édition).
19. **§5b label/badge de lien ↔ poignée de tracé.** Cause : sans waypoint, le milieu du
    segment (poignée d'ajout) coïncide avec `labelX/labelY`, et le libellé (couche HTML
    `EdgeLabelRenderer`, `pointer-events:all`) recouvre le cercle SVG. Correctif : libellé
    décalé **au-dessus** de la ligne, badge **en dessous** ; surtout, quand les poignées
    sont visibles (lien sélectionné éditable) on met `pointer-events:none` sur libellé et
    badge → le clic atteint toujours la poignée, quel que soit le zoom (un z-index seul ne
    marche pas entre couches SVG et HTML).
20. **§5c poignées de resize & badge.** Poignées de redimensionnement : bornes de
    compensation zoom resserrées (base 9 px, facteur borné `[0,75 ; 2]` → ~7 à 18 px écran ;
    l'ancien plafond ×3 donnait 30 px envahissants) et **z-index 5** pour passer au-dessus
    du contenu et des badges. Badge de statut déplacé du coin **haut-droit** au coin
    **haut-gauche** et passé **sous** les poignées de resize (z-index 2 < 5) → la poignée du
    coin n'est plus jamais masquée ni « volée ». Le texte des entités est déjà confiné par
    `.nd-clip` (overflow hidden) + padding.

### v1.7 — Corrections issues de la revue adversariale

Une revue multi-agents du diff v1.7 a confirmé plusieurs bugs de correctness, corrigés :

21. **Heuristiques CSV — clés courtes en sous-chaîne.** `matchKeys` faisait `includes()`
    pour toutes les clés : une clé de 2-3 lettres piégeait des en-têtes ordinaires
    (`description`/`code`/`adresse de livraison` → « source » via `de` ; `photo`/`total`
    → « cible » via `to` ; `zip`/`participant` → `ip`), faisant basculer à tort un CSV
    d'entités en mode « liste de liens » et jetant les colonnes de données. Corrigé : les
    clés **courtes (≤ 3)** ne matchent que sur un **mot entier** (jeton) de l'en-tête, les
    longues par sous-chaîne. Testé (non-régression).
22. **CSV — colonne relation volée / label perdu.** En liste de liens `from,to,type`, la
    colonne `type` était classée « type d'entité » (inutilisée en edge-list) → toutes les
    relations devenaient `associated`. Corrigé : en edge-list, une colonne `type`/`relation`
    devient la colonne de **relation**. De plus `labelColumn` n'était jamais affecté (code
    mort) → labels de liens perdus à chaque aller-retour ; corrigé en détectant une colonne
    `label`/`libellé`. Les **lignes entièrement vides** ne créent plus d'entité fantôme.
23. **Recherche — caméra détournée à chaque tick Yjs.** L'effet de centrage dépendait de
    l'objet `currentMatch` (recréé à chaque recalcul du memo, donc à chaque modification du
    tableau) → la vue se re-centrait pendant un drag ou l'édition d'un pair. Corrigé : la
    dépendance est une **clé stable** `type:id` — on ne re-centre que si la cible change.
24. **Presse-papiers — gardes de contexte.** Les handlers copy/cut/paste ignoraient les
    modales et panneaux : Ctrl+X pouvait couper la sélection du canvas depuis le panneau
    Détails ou l'assistant CSV. Corrigé : mêmes gardes que le répartiteur de raccourcis
    (modale ouverte, `.bd-side`/`.et-bar`/`.bd-toolbar`). Images dédupliquées par hash dans
    le fragment. Import CSV « ici » et couper gated par `canEdit` (visiteur en lecture
    seule). `detectPastedText` n'assimile plus une **IPv4** ni une **date ISO** à un
    téléphone.
25. **Dates locales.** L'éditeur de date d'événement affichait la date en UTC mais
    l'écrivait à **minuit local** → décalage d'un jour en fuseau positif (FR) ; l'affichage
    utilise désormais un format **local** cohérent. Idem pour les bornes du filtre de dates
    de la frise. `eventDate` est borné à la plage `Date` valide (±8,64e15 ms) dans les trois
    chemins de lecture (évite une `Date` invalide qui planterait le rendu).
26. **Correctifs §5.** Le bouton « Terminer l'édition » du bloc de code ne sortait jamais
    de l'édition (le blur repassait `editing` à false, puis le clic le rebasculait à true) —
    corrigé par `preventDefault` sur `mousedown` + pilotage explicite. Les poignées de tracé
    de lien filtrent désormais le bouton (clic gauche seul) et écoutent `pointercancel` (plus
    de poignée « collante » ni de fuite d'écouteurs). `decodeCsvBuffer` gère un CSV UTF-16 BE
    de longueur impaire sans lever d'erreur.

## v1.7.1 — Tracé des liens dessiné à la main & mode réseau « 100 % local »

### §1 — Mode « Dessiner le tracé » (`flow/RouteDrawOverlay.tsx`, `BoardView.tsx`, `boardOps.setEdgeRouting`)

- **Problème produit** : le routage v1.6 existait mais en pièces détachées (waypoints au
  double-clic, ancres dans le panneau Détails ou par drag d'extrémité) — peu découvrable,
  et le ressenti restait « le logiciel force le côté par lequel le lien entre/sort ».
  v1.7.1 ajoute un **mode intégré** : *Dessiner le tracé* (barre du lien ✏ + menu
  contextuel) : choisir le côté de **départ** (4 pastilles sur le nœud source, ou le nœud
  = auto), **cliquer** les points du trajet (clic droit = retirer le dernier, aperçu
  pointillé animé qui suit la souris), choisir le côté d'**arrivée** (pastilles du nœud
  cible ; Entrée = auto ; Échap = annulation totale). Les côtés Départ/Arrivée sont aussi
  exposés dans la **barre du lien** (deux sélecteurs Auto/Haut/Bas/Gauche/Droite).
- **Une seule transaction** : le tracé dessiné s'applique par `setEdgeRouting`
  (waypoints + 2 ancres + traçabilité en une transaction Yjs) → **une seule étape
  d'undo** ; `null`/liste vide SUPPRIME les clés (retour à l'auto). Le mode REMPLACE le
  routage manuel antérieur du lien (sémantique « je redessine »).
- **Capture des clics** : le canvas capte pointerdown/contextmenu en phase **capture**
  (`fl-canvas-wrap`) quand le mode est actif — React Flow ne voit ni sélection, ni lasso,
  ni drag ; les éléments du mode portent la classe `fl-route-ui` et gèrent leurs propres
  clics. Molette/zoom et Espace-pan restent actifs (rien n'est bloqué au niveau wheel).
- **Aperçu** : couche `<ViewportPortal>` (repère du tableau) ; le suivi souris vit DANS
  l'overlay (state local) — chaque mousemove ne re-rend que cette petite couche, jamais
  BoardCanvas. Pastilles/points compensés en zoom (`--fl-inv-zoom`, comme les poignées
  v1.6). Rectangles de nœuds lus via `useInternalNode` (mesures réelles, y compris
  auto-hauteur ; suit un nœud déplacé par un pair pendant le dessin).
- **Garde-fous** : lien supprimé par un pair ou rôle rétrogradé en visiteur pendant le
  dessin → sortie propre du mode sans écriture ; `finishRouteDraw` re-vérifie `canEdit`.

### §2 — Mode réseau « 100 % local » (`store/settings.ts`, `sync/network.ts`, `main/updater.ts`, Paramètres)

- **Objectif** : le grand public garde le comportement « ça marche tout seul » (serveurs
  publics par défaut) ; une organisation (administration…) doit pouvoir passer TOUT en
  interne **sans recompiler**, avec une garantie visible. Paramètres → **Réseau &
  confidentialité** : deux cartes, `standard` / `local` (persisté, migration settings
  v4→v5).
- **Contrat du mode local (fail-closed)** : `effectiveNetworkConfig()` est la **source de
  vérité unique** — signalisation = UNIQUEMENT les adresses saisies (vide/invalide →
  listes **vides**, tableaux partagés hors ligne avec toast explicite, **jamais** de
  repli vers les défauts publics — le repli silencieux du champ v1.3 était précisément le
  piège) ; ICE = UNIQUEMENT les STUN/TURN saisis (vide = aucun : sur un même sous-réseau
  les host candidates suffisent) ; `updateCheck = false` toujours.
- **STUN/TURN configurables** : `ICE_SERVERS` n'est plus figé — `buildPeerOpts(ice)` est
  injecté dans les trois providers (document, lobby client, lobby serveur). Saisie une
  entrée/ligne : `stun:hôte[:port]` ou `turn(s):hôte[:port] utilisateur motdepasse`
  (identifiants REQUIS pour turn : Chromium rejette un TURN sans credentials — mieux vaut
  refuser la ligne à la saisie qu'échouer silencieusement à la connexion). Lignes
  invalides bloquées à l'enregistrement avec le détail.
- **Mise à jour** : `updater.ts` ne lance PLUS `checkForUpdates()` au démarrage. Le
  renderer envoie la politique (`update:set-check`) une fois les Paramètres chargés :
  `true` (mode standard, case cochée) → une vérification par session ; `false` ou aucun
  appel → **zéro requête GitHub**. Sûr par défaut, même si le renderer plante avant l'envoi.
- **Garantie affichée = comportement réel** : le récapitulatif « Ce que l'application
  contactera » (signalisation, STUN/TURN, mises à jour, contenu des tableaux + verdict
  « aucun service public ne sera contacté ») est calculé par la MÊME
  `effectiveNetworkConfig` sur les valeurs en cours de saisie ; le panneau de diagnostic
  rappelle le mode actif. Testé : `tests/networkConfig.test.ts` (garantie de non-repli
  sur saisie vide ET invalide, remplacement des défauts en standard, parsing ICE strict).

### §2b — Correctif v1.7.1 : application immédiate des réglages réseau (retour terrain)

- **Bug constaté** : passer en « 100 % local » avec un tableau OUVERT laissait ses
  connexions de signalisation publiques établies (le provider WebRTC n'est configuré
  qu'à l'ouverture) — le diagnostic affichait « mode 100 % local » ET
  `y-webrtc.fly.dev connecté`, contradiction inacceptable pour une garantie de
  confidentialité. Correctif : App observe la configuration effective (clé
  mode+signalisation+ICE) et **rouvre la connexion du tableau courant**
  (`reconfigureShare`, même code/secret, état préservé) dès qu'elle change, avec toast.
- **Défense en profondeur** : le panneau de diagnostic compare désormais les serveurs
  réellement connectés à `effectiveNetworkConfig(settings)` et signale en avertissement
  toute connexion « héritée d'une configuration précédente » (état transitoire pendant
  la reconnexion ; persistant = anomalie à rouvrir).

## v1.8.0 — Entité « Événement », datation en fenêtre, types personnalisés, frise des événements, export CSV à la carte

Version « radicale mais additive » : quatre chantiers, tous rétro-compatibles (champs
optionnels, migrations transparentes). Le format `.trace` passe en **version 6**
(`TRACE_VERSION = 6`, `SUPPORTED_VERSIONS = [1..6]`) pour transporter les types
personnalisés du tableau ; tout fichier v1→v5 se relit et se remonte à 6 à l'ouverture.
La barrière de compatibilité entre pairs (§compat v1.4) bloque comme prévu un client
1.7.x sur un tableau ouvert en 1.8 (il ne comprendrait pas les types perso ni la fenêtre
de datation).

### §1 — Datation d'événement : date exacte OU fenêtre « au plus tôt / au plus tard »

1. **Le FAIT, pas la saisie.** v1.7 avait déjà `eventDate` (l'instant d'un fait observé,
   distinct de `createdAt`, prioritaire sur la frise). v1.8 étend la datation à
   l'INCERTITUDE, courante en OSINT : quand l'instant exact est inconnu, on renseigne une
   FENÊTRE `eventEarliest`/`eventLatest` (« le fait s'est produit quelque part entre ces
   deux bornes »). Les trois champs sont optionnels et indépendants ; `eventHasTime`
   indique si l'heure est significative (sinon jour seul à l'affichage). Ils vivent sur
   `BoardNodeData` — n'importe quel nœud peut en porter — mais visent surtout l'entité
   « Événement ».
2. **Entité « Événement » de premier rang.** Nouveau type de taxonomie `event` (catégorie
   générique, icône `Calendar`, `T('event', 'generic', 'Calendar', true)`). Créé et
   manipulé comme tout autre type ; son éditeur met la datation en avant.
3. **Éditeur dédié (`SidePanel`).** Bloc « Datation de l'événement » : date exacte, OU
   fenêtre (deux bornes), case « préciser l'heure », bouton « effacer ». Saisie/affichage
   en heure LOCALE (correctif v1.7 §25 conservé, `eventDate` borné à la plage `Date`
   valide). Garde-fou : « au plus tôt » doit précéder « au plus tard ». L'effacement passe
   par une op dédiée — `updateNode` ne peut pas SUPPRIMER une clé Yjs (il ignore
   `undefined`).
4. **Migration transparente.** Un fichier ≤ v5 sans ces champs s'ouvre inchangé (champs
   `undefined`), remonté à la v6.

### §2 — Types d'entité personnalisés, par tableau et synchronisés

5. **Chaque affaire ses types.** Au-delà de la taxonomie intégrée, un tableau peut définir
   SES propres types d'entité (`CustomEntityType` : nom, icône Lucide, couleur, gabarit de
   champs par défaut). Stockés dans le document Yjs (`customTypes`) → synchronisés avec
   tous les participants et embarqués dans l'export `.trace` (d'où le format v6).
6. **Id `custom:` réservé.** L'id porte le préfixe `custom:` : jamais de collision avec un
   id de taxonomie, reconnaissable sans consulter le document. Résolution UNIFIÉE
   (`lib/entityTypes.ts`, `resolveType`) : taxonomie et types perso passent par les mêmes
   fonctions (libellé, icône, couleur, gabarit) pour que l'affichage traite un type perso
   comme un type de premier rang.
7. **Type inconnu = repli lisible.** Un `custom:` référencé mais absent de ce tableau
   (copié-collé d'ailleurs, définition pas encore synchronisée, ou type supprimé) retombe
   sur « Type personnalisé (supprimé) » (icône neutre) sans planter. Supprimer un type
   CONSERVE les entités existantes (affichées en repli).
8. **UI.** Section « Personnalisés (ce tableau) » dans le sélecteur d'entités
   (`EntityPicker`) ; dialogue de création/édition (`CustomTypeDialog`) avec recherche
   d'icône et champs par défaut.

### §3 — Frise des ÉVÉNEMENTS (en plus de la frise des AJOUTS)

9. **Deux frises complémentaires (`TimelinePanel`, onglets).**
   - **Ajouts** (existant) : QUAND les éléments ont été ajoutés au tableau.
   - **Événements** (nouveau) : QUAND les faits se sont déroulés (datation §1).
10. **Barres pour les fenêtres.** Un événement à date exacte est un point ; un événement à
    fenêtre (`eventEarliest`→`eventLatest`) est une BARRE couvrant sa durée d'incertitude.
11. **Tri & vue.** L'onglet Événements se trie par **date de début**, **date précise**,
    **nom** ou **type d'événement**, en vue **Frise** (barres/points) ou **Liste**
    (tableau trié : nom, type, début, date précise, fin).
12. **Pureté.** La dérivation (éléments datés, tri, placement) reste dans `lib/timeline.ts`
    (pur, testé) ; la frise reste un overlay au-dessus du canvas (React Flow monté — choix
    v1.6/v1.7 conservé pour ne pas perdre les mesures auto-hauteur).

### §4 — Export CSV : choix des colonnes

13. **Cocher ce qu'on exporte.** Les actions « Exporter les entités / les liens » ouvrent
    désormais un dialogue (`CsvExportDialog`) : une case par colonne — **structurelles**
    (type, titre, statut, tags, datation d'événement en ISO 8601, traçabilité) et
    **champs** (une par libellé présent) — plus le choix du séparateur. Tout est coché par
    défaut (l'export historique exportait tout) ; l'utilisateur DÉ-coche ce qu'il exclut.
14. **Pur, ordre stable, ré-importable.** `lib/csvExport.ts` expose des colonnes
    déclaratives (`entityColumns`/`edgeColumns` → `{ id, header, group, get }`) ; l'export
    conserve l'ORDRE d'origine des colonnes (pas l'ordre de cochage). `type` + `titre` en
    tête reproduisent l'export ré-importable. Les anciennes fonctions « tout exporter »
    (`exportEntitiesCsv`/`exportEdgesCsv`) restent pour la compat et les tests.

### §5 — Finalisation

15. **Tests.** Nouvelle couverture des colonnes CSV (sélection, ordre inversé, datation
    ISO, séparateur `;`). Tests de format `.trace` mis à la **v6** (round-trip, migrations
    v1/v3/v4 remontées à la version courante, rejet d'une version non supportée = 7). Suite
    complète au vert (typecheck + 233 tests).

## v1.8.2 — Frises retravaillées, datation en durée, fenêtre de mise à jour

### §1 — Frise « Ajouts » = date d'AJOUT stricte (`lib/timeline.ts`)

1. **Séparation nette des deux frises.** La frise **Ajouts** plaçait un élément à sa date
   d'ÉVÉNEMENT si elle était renseignée (elle retombait sur `createdAt` sinon) — une
   entité datée du 8 mars mais saisie le 20 juillet apparaissait donc au 8 mars dans les
   DEUX frises. Corrigé : **Ajouts** utilise TOUJOURS `createdAt` (quand l'élément a été
   ajouté au tableau) ; **Événements** garde la datation d'événement résolue. `isEventDate`
   est donc toujours faux dans Ajouts. `toTimelineItems` ne dépend plus de `timelineDate`.
2. **Tests.** `toTimelineItems` vérifie qu'un élément à date d'événement très antérieure
   mais ajouté en dernier figure bien EN FIN de la frise Ajouts (tri par `createdAt`).

### §2 — Datation en DURÉE précise (de/à), en plus de la fenêtre d'incertitude

3. **Deux natures distinctes.** La v1.8 offrait la date exacte OU une **fenêtre
   d'incertitude** (`eventEarliest`/`eventLatest`, « le fait s'est produit quelque part
   entre »). On ajoute la **DURÉE** (`eventFrom`/`eventTo`, « de … à … ») : un fait qui
   S'ÉTEND réellement sur une plage (séjour, campagne). Nouveaux champs optionnels sur
   `BoardNodeData`, persistés (Yjs + `.trace` + CSV `evenement_duree_de/a`).
4. **Éditeur mutuellement exclusif (`SidePanel`).** Une bascule **Instant / Durée** :
   « Instant » = exact + fenêtre au plus tôt/tard ; « Durée » = de/à. Changer de mode
   efface les champs de l'autre nature en UNE op annulable (jamais de donnée mixte).
   `eventTimingOf` donne la priorité à la durée si l'un des deux bouts est présent (robuste
   à une donnée importée mixte). Garde-fou « de doit précéder à ».
5. **Format `.trace` v7.** Ajout de `eventFrom`/`eventTo` (optionnels, bornés à la plage
   Date valide comme les autres dates). Rétro-compatible : un fichier ≤ v6 s'ouvre sans
   ces champs ; un v7 s'ouvre dans une version antérieure en les ignorant. Tests de format
   remontés à la v7 (rejet d'une version non supportée = 8).

### §3 — Refonte visuelle de la frise (barres claires, moins « générique »)

6. **Une durée n'est plus un pointillé qui s'arrête net.** Les plages sont désormais
   dessinées selon leur nature : **durée** = trait plein semi-opaque à **embouts nets**
   (début/fin francs) ; **incertitude** = trait **estompé aux deux extrémités** (masque en
   dégradé — les bornes sont floues). Fini la barre hachurée. Rendu à plat, cohérent avec
   les jetons de thème (pas de dégradés/lueurs superflus).

### §4 — Barre d'outils HORIZONTALE en bas de la frise + ajout DATÉ

7. **La barre verticale de gauche laisse place à une barre horizontale en bas** quand on
   est sur la frise (`TimelinePanel`) ; la barre verticale du canvas n'est rendue qu'en vue
   canvas. La barre du bas regroupe l'ajout d'éléments, le zoom et le recentrage.
8. **Ajout uniquement APRÈS une date.** Cliquer un outil d'ajout ouvre un petit sélecteur
   de date ; **sans date validée, RIEN n'est créé**. La date saisie est la date
   d'ÉVÉNEMENT (l'élément apparaît aussitôt sur la frise Événements). Une entité passe par
   le sélecteur de type existant, puis la date est appliquée (`BoardView.addDatedFromTimeline`
   + `pendingTimingRef`, réutilisant `EntityPicker` — modale au-dessus de la frise).

### §5 — Pan libre + bouton « Recentrer »

9. **Déplacement au-delà des éléments.** Le contenu est encadré d'une **marge de pan**
   (`PAN_PAD`) de part et d'autre : on peut se déplacer à gauche/droite « même s'il n'y a
   plus d'éléments plus loin ». Un bouton **Recentrer** (comme le « recentrer » du canvas)
   réajuste le zoom sur la plage et ramène le défilement au début des éléments.

### §6 — Fenêtre de mise à jour GitHub (`UpdatePopup`)

10. **Annonce visible.** À la publication d'une nouvelle version GitHub, une **petite
    fenêtre** (non bloquante, refermable) indique la version et propose le **lien vers la
    release GitHub** (ouvert dans le navigateur externe via le pont preload). Une fois la
    version téléchargée, elle propose « Redémarrer pour installer » ; la bannière discrète
    subsiste ensuite comme rappel. Remplace l'ancien simple toast « disponible ».

### §7 — Finalisation

11. **Tests & build.** Nouveaux tests de datation (`eventTimingOf` : instant vs fenêtre vs
    durée) et de la frise Ajouts (tri par date d'ajout). Format `.trace` en **v7**. Suite
    complète au vert (typecheck node + web, **244 tests**), build de production OK.

---

## v1.9.0 — Copie d'image, entités enrichies, barre repositionnable, fichiers, liens nommés

> Note : les entrées 1.8.3 → 1.8.9 n'ont pas été consignées ici (le journal avait été
> interrompu après la v1.8.2) ; on reprend directement à la v1.9.0. Les détails 1.8.x
> vivent dans `docs/RELEASE_NOTES_v1.8.*.md`.

### §1 — Copie d'image (Ctrl+C)

1. **Image seule → bitmap uniquement.** Le `§2 v1.8.1` posait DÉJÀ le bitmap sur le
   presse-papiers système, mais **accompagné** du JSON `cosint-clip` en `text/plain` — les
   logiciels qui préfèrent le texte collaient donc le JSON. Correctif : pour une **image
   unique sélectionnée**, on pose **seulement** le bitmap (`copyImage(dataUrl)` sans texte) ;
   toute autre sélection garde le fragment texte pour le collage interne pleine fidélité. La
   copie interne (`internalClip`) reste en mémoire ; le collage d'une image seule recrée un
   nœud image via le chemin « image du presse-papiers ». Helper pur `singleImageDataUrl`
   (testable, sans DOM/ClipboardItem — le renderer est sandboxé, tout passe par l'IPC).
   Cela ne suffisait pas sous Windows : voir §8 (écriture vérifiée, conversion PNG).

### §2 — Images attachées aux entités (galerie)

2. **Galerie ordonnée `images` (≤ 12) au lieu d'une image unique.** Le premier build de
   travail ne portait qu'un `imageHash` peu visible ; la 1.9.0 livre une vraie GALERIE :
   `images: {hash, width?, height?}[]` sur la Y.Map du nœud entité, tableau JSON réécrit en
   entier comme `fields`/`tags`/`eventMarks` (dernier-écrivain-gagne à l'échelle de la
   liste — deux ajouts simultanés par deux pairs : l'un peut l'emporter, choix assumé pour
   rester cohérent avec les autres listes du nœud). La **1re image est la couverture**
   affichée sur le nœud, avec un badge « +N ». Logique PURE dans `lib/entityImages.ts`
   (assainissement, ajout borné/dédupliqué, retirer/déplacer/couverture, inline `.trace`).
   - **Octets vs référence.** Octets compressés (`processImage`, profil dédié 1600 px /
     700 Ko — une galerie complète reste transférable et tient le plus souvent dans le
     budget de copie) puis découpés par `registerFile` (origine FILE) ; seule la LISTE est
     écrite par `addEntityImages`/`editEntityImages` (origine locale → **un pas
     d'annulation**, filtrée par rôle à la réception). Jamais de data-URL dans le nœud, sauf
     transitoirement après import d'un `.trace` (re-découpé par `migrateInlineImages`).
   - **Données non fiables.** Toute valeur distante passe par `readEntityImages` : hash
     base64url ou data-URL `image/*` bornée (8 Mo), dimensions bornées, doublons retirés,
     12 entrées max. Un pair 1.8.9 ignore la clé `images` inconnue sans erreur.
   - **Héritage.** L'`imageHash` (+ dimensions) du build de travail est relu comme 1re image
     (Y.Map, `.trace`, fragment collé) ; la 1re écriture de galerie purge ces clés.
   - **Ajout découvrable.** Panneau Détails (bouton multi-sélection, dépôt, Ctrl+V zone
     focalisée), clic droit sur l'entité, bouton de la barre contextuelle, et **dépôt de
     fichiers image SUR le nœud** (BoardView repère l'entité sous le point de dépôt ; sur
     le fond, on crée toujours des nœuds image). Visionneuse (précédent/suivant, Échap,
     Ctrl+C) partagée par le nœud et le panneau.
   - **Portabilité.** Export `.trace` : chaque hash → data-URL (image incomplète RETIRÉE,
     jamais de référence pendante) ; copie : toutes les images embarquées sous le budget ;
     collage dans un autre tableau : les images sans octets disponibles sont retirées
     (`pruneUnavailableImages`) plutôt qu'une vignette « réception… » éternelle.

### §3 — Barre d'outils repositionnable

3. **Préférence LOCALE.** `toolbarPosition` ('left'|'right'|'top'|'bottom', défaut 'left')
   vit dans `useSettings` (localStorage, `version` 8→9) — jamais dans le doc Yjs. La barre
   émet un `data-position` ; le CSS bascule ancrage + orientation (séparateurs retournés en
   mode horizontal). Aucun impact sur la frise.

### §4 — Formatage du texte des champs

4. **Retours à la ligne préservés.** `.nd-entity-field-value` passe en `white-space:
   pre-wrap` (au lieu de `-webkit-line-clamp: 2`) : plusieurs valeurs sur des lignes
   distinctes s'affichent bien ; le nœud entité étant à hauteur automatique, il grandit.

### §5 — Import de fichiers quelconques

5. **Nouveau type de nœud `file`.** `readFileMeta` accepte désormais tout type MIME (plus
   seulement `image/`) : le stockage en chunks est identique. Le nom du fichier vit dans
   `title`, le type/la taille dans `FileMeta` → **aucun nouveau champ** sur `BoardNodeData`.
   Import par glisser-déposer, trombone de la barre, ou menu d'ajout (dialogue de fichier).
   Bouton **Enregistrer** via une nouvelle IPC `file:save-attachment` (nom assaini par
   `safeDefaultPath`, taille bornée). Limite de 25 Mo par fichier. `migrateInlineImages`
   étendu (image/fichier inline + image d'entité) pour le round-trip `.trace`.
   **Limite de compatibilité 1.8.9 (assumée).** `NODE_KINDS` 1.8.9 ne connaît pas `file` :
   `yMapToNode` y retombe sur `text`, et le `TextNode` 1.8.9 n'affiche que `content`, soit
   le HASH de 64 caractères hexadécimaux (le nom est bien dans `title`, mais 1.8.9 ne le montre
   pas pour une note). Si un utilisateur 1.8.9 ÉDITE ce texte, la référence au fichier est
   perdue pour tous les pairs, et un `.trace` exporté depuis 1.8.9 ne garde que le hash (pas
   les octets). Aucune parade côté 1.9 sans changer le modèle (le hash dans `content` est le
   même contrat que les images) : **un pair 1.9 est nécessaire pour voir, enregistrer ou
   exporter les fichiers** — c'est écrit dans les notes de version.

### §6 — Icône d'entité personnalisable

6. **Override par nœud.** `icon?` sur `BoardNodeData` (entités), prime sur l'icône du type
   (`resolveNodeIcon`, pur). Sélecteur d'icônes extrait de `CustomTypeDialog` vers un
   `IconPicker` partagé (search + grille lucide) réutilisé par les deux. Op dédié
   `setNodeIcon` (car `updateNode` ne sait pas SUPPRIMER une clé → « rétablir l'icône du
   type »).

### §7 — Préréglages de lien COMPLETS (`lib/linkPresets.ts`, `LinkPreset*.tsx`)

7. **Local, réglages optionnels, style résolu répliqué.** `LinkPresetDef` {id, name,
   props} vit dans `useSettings` (localStorage, comme les plateformes personnalisées) :
   ce sont des raccourcis PERSONNELS, jamais dans le doc Yjs. `props` peut capturer
   **chaque** réglage réutilisable d'un lien — type de relation (prédéfini OU texte libre
   « Autre »), libellé, couleur, épaisseur, style de trait, flèches, tracé, statut, côtés
   d'ancrage — et **chaque réglage est optionnel** : absent = « inchangé ». Appliquer un
   préréglage n'écrit QUE ses réglages définis (`resolvePresetPatch` → `applyPatchToEdge`),
   sur les clés Yjs EXISTANTES de l'arête : un pair 1.8.9 voit donc le résultat sans connaître
   le préréglage, et aucune modification du modèle d'arête n'est nécessaire. Les points de
   passage restent de la géométrie propre au lien : jamais dans un préréglage.
   - **Pourquoi pas dans le tableau ?** Un préréglage traduit une habitude de l'analyste,
     pas un fait de l'enquête ; le partager imposerait des conflits de nommage entre pairs.
   - **Données locales non fiables.** `sanitizeLinkPresets` migre le format du premier
     build (label/couleur/épaisseur/style à plat, reconnu à l'absence de `props`), ignore
     les valeurs hors énumération, borne les textes (nom 60, texte 120) et le nombre (50).
   - **Points d'entrée.** Gestionnaire dans les Paramètres avec **aperçu en direct** ;
     barre d'outils du lien (appliquer / « Enregistrer comme préréglage… » depuis le lien
     courant) ; menu contextuel d'une sélection de liens (application à N liens en UNE op
     annulable) ; sélecteur clavier juste après la connexion de deux entités
     (« Automatique » + préréglages, Échap = automatique).

### §8 — Copie d'image fiable sous Windows (`lib/imageClipboard.ts`, `main/imageExport.ts`)

8. **Écriture côté main, déclenchée au `keydown`, vérifiée par relecture.** Retour terrain :
   sous Windows, Ctrl+C sur une image annonçait « copié » mais rien ne se collait ailleurs.
   Deux causes cumulées : (a) voir point 9 ; (b) l'évènement `copy` du DOM écrivait son
   propre contenu pendant que l'IPC écrivait le bitmap — le presse-papiers était **vidé
   puis réécrit**, et entre-temps les programmes qui l'écoutent (historique Win+V,
   synchronisation, bureau à distance) l'ouvraient et le **verrouillaient** un instant :
   la seconde écriture se perdait sans erreur. Décision : Ctrl+C sur une image est
   intercepté au **`keydown`** (phase de capture, `preventDefault`) — aucun évènement
   `copy` n'écrit en parallèle ; le processus principal fait **UNE** écriture puis **relit**
   le presse-papiers (`writeVerified` : empreinte 16×16 comparée avec tolérance) et ne
   réécrit que si le contenu est étranger, avec un nombre de tentatives borné. Le toast
   reflète le résultat RÉEL. Logique pure et testée (`shared/imageData.ts`), effets injectés.
9. **Conversion PNG systématique.** `nativeImage.createFromDataURL` **ne décode pas le WebP**
   (vérifié : image vide, sans erreur) — or le WebP est le format de STOCKAGE de COSINT.
   Toute sortie (copie, « Enregistrer l'image sous… », glisser vers l'extérieur) passe donc
   par une conversion PNG côté renderer (canvas : Chromium décode le WebP), mise en cache
   (3 dernières) pour que le glisser démarre sans attendre. Le main n'accepte que PNG/JPEG
   (type vérifié par signature, dimensions bornées).
10. **Glisser hors du tableau + recollage fidèle.** Le glisser natif (`startDrag`) exige un
    fichier : PNG temporaire au nom assaini (noms réservés Windows refusés), dossier propre
    au processus, nettoyé à la fermeture, dossiers orphelins de plus de 24 h purgés. Au
    recollage dans COSINT, l'empreinte de la dernière image copiée est reconnue : on recrée
    le nœud d'origine (titre, étiquettes, taille) au lieu d'un nœud image nu. Copier
    plusieurs nœuds garde le fragment `cosint-clip` complet (point 1 inchangé).

### §9 — Aperçu des documents (`lib/pdfPreview.ts`, `lib/filePreview.ts`, `FileViewer.tsx`)

11. **pdf.js chargé à la demande, worker sous CSP stricte, aucun cache Yjs.** `pdfjs-dist`
    est importé dynamiquement : le démarrage du tableau n'en paie pas le coût tant
    qu'aucun PDF n'est affiché. Le worker (`pdf.worker.min.mjs`, émis tel quel par Vite)
    est instancié par NOUS en worker de module `'self'` et confié à pdf.js par un port
    explicite — sinon, depuis `file://` (origine opaque), pdf.js le jugerait
    « cross-origin » et l'envelopperait dans un blob : la CSP de production n'a **pas** été
    assouplie. PDF de pairs = données NON FIABLES : `isEvalSupported: false`, pas de XFA,
    ni scripts ni calque d'annotations, aucune ressource externe (cMap, polices), images et
    canvas bornés, délais avec worker tué s'il ne répond plus, une miniature à la fois.
    - **Rien dans le document partagé.** Miniature de 1re page + nombre de pages calculés
      par CHAQUE pair, cache mémoire LRU par hash de contenu. Les ajouter au doc Yjs aurait
      alourdi la synchro pour une donnée entièrement dérivée des octets déjà partagés.
    - **Texte.** Détection par type MIME/extension, décodage UTF-8/UTF-16/Windows-1252,
      contenu binaire refusé, extrait borné sur le nœud (16 Ko, 40 lignes) et plafond de
      1 Mo dans la visionneuse. Autres fichiers : carte type + taille + Enregistrer.
    - **Node ≥ 20 pour construire** (exigence de `pdfjs-dist`) ; le serveur de
      signalisation, lui, reste en Node 18+.

### §9b — Aperçus étendus : bureautique, audio/vidéo, code (`lib/zipReader.ts`, `lib/officeXml.ts`, `lib/officePreview.ts`, `lib/legacyOffice.ts`, `lib/mediaPreview.ts`, `lib/codePreview.ts`, `board/viewer/`, `nodes/preview/`)

12. **Lecteurs ZIP / OOXML / ODF / CFB maison, sans dépendance, à plafonds durs.** Word,
    Excel, PowerPoint (docx/xlsx/pptx), OpenDocument (odt/ods/odp/odg), RTF et anciens
    binaires (doc/xls/ppt, conteneur CFB) sont lus par nos propres parseurs plutôt que par
    une bibliothèque tierce : surface d'attaque réduite, rien qui interprète macros, HTML
    ou scripts, et des bornes que l'on maîtrise. Fichiers de pairs = NON FIABLES :
    - **ZIP** : 2 000 entrées max, 8 Mo par entrée, **20 Mo décompressés au total**
      (anti-bombe de décompression, flux `DecompressionStream('deflate-raw')` arrêté dès
      que le budget est dépassé), méthodes autres que stockée/deflate et entrées
      chiffrées refusées ;
    - **XML** : tokeniseur minimal (400 000 nœuds, 256 attributs, pas de DTD ni d'entités
      externes) ; **bureautique** : 64 Mo lus, 3 000 blocs, 400 000 caractères, 12
      feuilles × 200 lignes × 30 colonnes, 300 diapositives, profondeur 24, **20 s** ;
    - **anciens formats / RTF** : 48 Mo lus, flux CFB ≤ 32 Mo, 4 096 entrées de
      répertoire, chaînes de secteurs contrôlées (boucles détectées), profondeur RTF 256 ;
      rendu **au mieux**, signalé « approximatif » ; au-delà des plafonds : « tronqué ».
    - **Rendu** : éléments React construits à partir du TEXTE extrait uniquement, jamais
      de HTML du document. Miniatures intégrées (OOXML, iWork) ≤ 2 Mo, affichées en
      `blob:` image. `.key` n'est traité comme Keynote que si le contenu est un ZIP : c'est
      aussi l'extension des clés privées PEM, affichées alors comme texte.
13. **CSP : `media-src 'self' blob:` pour l'audio et la vidéo.** Les sons/vidéos importés
    sont lus depuis des URL `blob:` créées localement à partir des octets du magasin de
    fichiers — aucune source réseau n'est autorisée, le reste de la CSP est inchangé.
    Métadonnées (durée, titre, artiste, album, pochette — ID3, Vorbis/FLAC, MP4) lues par
    un analyseur borné (512 trames, pochette ≤ 2 Mo, tags ≤ 300 caractères).
14. **Scripts affichés colorés, JAMAIS exécutés.** `.bat`, `.ps1`, `.sh`, `.py`, `.js`…
    passent par Prism (grammaires importées statiquement, aucun autoloader réseau) qui
    n'entoure que du texte ÉCHAPPÉ ; au-delà de 200 000 caractères, texte seulement
    échappé. Aucun bouton « exécuter » ni ouverture par le système. `.bat`/`.cmd` non
    UTF-8 décodés en page de code console (850) pour garder les accents lisibles.
15. **Correctif CSS : bouton de préréglage dans la barre du lien.** `.lp-et-btn` avait la
    même spécificité que `.et-btn { width: 26px }` et, selon l'ordre de chargement des
    feuilles, perdait : le libellé débordait du bouton carré. Sélecteur passé à
    `.et-btn.lp-et-btn` (largeur automatique, pas de retour à la ligne).

### §10 — Finalisation

16. **Tests & build.** Nouveaux tests : `singleImageDataUrl`, écriture vérifiée
    (`writeVerified`, `classifyReadback`), noms de fichiers sûrs, galerie d'entité
    (`entityImages`), préréglages complets (assainissement, migration, application
    partielle), aperçus (détection, décodage texte, bornes), round-trip icône/image
    d'entité, nœud `file`, stockage de fichiers non-image + migration inline. Format
    `.trace` inchangé (**v7**). Suite complète au vert (typecheck node + web,
    **578 tests**), build de production OK.

## v2.0.0 — Modules OSINT (moteur Python local) & rangement automatique

Deux ajouts : le moteur Python `cosint/` (v0.4.0, avec 13 modules livrés à l'origine, 15 depuis le §11), piloté depuis l'application
(`shared/cosintModules.ts`, `main/cosintCli.ts`, `main/modules.ts`), et le rangement
automatique du tableau (`lib/autoLayout.ts`, `lib/arrange/`, `boardOps.arrangeNodes` ;
§3, refait et complété au §13 : bouton « Ranger ▾ »). S'y ajoutent les
**add-ons** (§6) : des outils OSINT externes installés à la demande et lancés par le
processus principal. Les §14 à §18 couvrent la robustesse, le moteur, le menu et les
textes, les petits écrans, l'installation et la CI. Les §19 et §20 couvrent les
fusions de modules, les packs, le premier lancement, les essais réels et la limite du
partage. Les §21 à §23 couvrent le rangement complété (« Par date de l'événement »,
« Désencombrer », aperçu), le journal des recherches avec la garde de réception, et la
barre du haut. Le §24 couvre le retrait de Mailvelope et le rangement autour de la fiche
centrale. Format `.trace` inchangé (**v7**),
protocole P2P inchangé.

### §1 — Exécuter des modules Python locaux : une nouvelle frontière de confiance

1. **Un module est du code de confiance, pas du code isolé.** Un module `cosint` est un
   fichier Python ordinaire, importé et exécuté avec les **droits de l'utilisateur**. Il
   n'existe ni bac à sable ni vérification de signature. Le linter (`core/linter.py`)
   refuse les imports interdits, les alias, les imports dynamiques, `getattr` sur un module
   sensible et les binaires `.pyd`/`.so`/`.dll`, et impose le réseau via
   `ctx.http_session`. C'est une **barrière d'hygiène**, pas une frontière de sécurité : un
   module malveillant écrit pour le contourner y parviendra. La documentation le dit
   partout (README, `SECURITY.md`, `MODULE_SDK.md`, `docs/MODULES.fr.md`) : on n'installe
   que des modules qu'on a lus ou écrits.
2. **Processus séparé, jamais de shell.** Le main lance `python -m cli.cosint` par
   `spawn` avec un **tableau d'arguments** (`shell: false`, cwd = racine `cosint/`, stdin
   fermé). Les argv sont construits par des fonctions pures et testées (`buildLookupArgv`,
   `buildListArgv`, `buildNewArgv`, `buildLintArgv`). Les valeurs libres passent sous la
   forme `--opt=<valeur>` : une cible qui commence par « - » reste une valeur, jamais une
   option. Caractères de contrôle refusés, longueurs bornées.
3. **Environnement minimal.** Le processus Python ne reçoit qu'une liste blanche de
   variables (`minimalEnv` : chemins système, profil, `PYTHONUTF8`, `PYTHONIOENCODING`,
   `NO_COLOR`, `PYTHONDONTWRITEBYTECODE`). Les variables de proxy sont aussi gardées :
   elles servent à pip (préparation de Python, add-ons) et aux outils des add-ons. Les
   recherches des modules les ignorent (`trust_env=False`, connexion directe), comme le
   téléchargement des photos : là où un proxy est obligatoire, elles n'aboutissent pas.
   Aucune variable propre à Electron, aucun secret de l'application.
4. **Délais et plafonds partout.** Délai par module côté Python (90 s, statut
   `error`/`timeout`). Délai global côté main (`MODULE_LIMITS.runTimeoutMs`, 120 s), avec
   arrêt de l'arbre de processus (`taskkill /T /F` sous Windows). Stdout plafonné à 8 Mo.
   Le rapport est lu depuis le fichier `--out` (écrit de façon atomique), **jamais** depuis
   stdout : les `print()` des modules ne peuvent donc pas injecter de JSON. Le rapport est
   ensuite revalidé (`parseLookupReport`) : 500 résultats au plus, chaînes plafonnées,
   confiance bornée à [0, 1], statut inconnu → `error`. *Revu depuis : le délai d'un module
   est celui de son manifeste (`rate.per_target_timeout_s`, 15 s par défaut, 60 s au plus).
   Les 90 s sont le délai de tout le lancement quand la CLI ne reçoit pas `--timeout` ;
   l'application passe `--timeout 110`.*
5. **Les chemins ne viennent jamais du renderer.** Le renderer envoie un slug, une cible et
   un type. Le main décide seul de l'interpréteur, du dossier `cosint/`, du fichier de
   sortie et des dossiers de modules : les modules livrés (`resources/cosint/modules`) et
   les **modules utilisateur dans `userData/cosint-modules`**. L'environnement virtuel géré
   vit dans `userData/python-env`. Ouvrir ou contrôler un dossier de module vérifie d'abord
   qu'il est bien sous le dossier attendu (`isPathInside`).
6. **Seuls les modules connus sont lancés.** Chaque slug demandé doit figurer dans la liste
   et être admis (`declared`), sinon : `invalid-request`.
   Un palier `bundled`/`community` déclaré par un module utilisateur est ramené à `local`
   (avertissement W010). Le palier `offensive` n'existe plus (décision 116) : un manifeste
   qui le déclare, ou qui porte `offensive_profile`, est refusé au contrôle (L003) et listé
   `refused` / `local`. Le slug `all` est réservé et refusé partout.
7. **Refus en mode « 100 % local ».** Une recherche contacte le site investigué depuis le
   poste de l'enquêteur, ce que ce mode interdit (v1.7.1 §2). Tant que le renderer n'a pas
   déclaré le réseau autorisé, toute recherche est refusée (`network-disabled`). La
   préparation de l'environnement l'est aussi, puisque pip télécharge des paquets. Couper
   le réseau annule les recherches et la préparation en cours. Échec fermé par défaut.
8. **Recherches lancées par l'utilisateur uniquement.** Comme pour les favicons (décision
   n° 6 en tête de ce fichier), l'application ne contacte jamais d'elle-même un domaine
   investigué. Une recherche part seulement sur un clic explicite (clic droit → Modules ▸
   …). Il n'y a ni recherche automatique à la création d'une entité, ni enrichissement en
   tâche de fond, ni relance quand un pair ajoute une entité. Rien n'est sondé au
   démarrage, et `COSINT_SMOKE` ne dépend pas de Python.
9. **Aucune image distante.** Fidèle à la décision n° 22 (le nœud image n'affiche qu'une
   `data:image/`), un `avatar_url` renvoyé par un module devient une entité **URL** dont le
   titre est l'adresse. Aucun nœud image n'est créé et rien n'est téléchargé : afficher
   l'avatar contacterait le site depuis le poste de **chaque pair**.
10. **Seules les URL `http(s)` sont stockées.** Le champ `url` d'un résultat passe par
    `safeHttpUrl` (main) puis `httpUrl` (renderer). `javascript:`, `file:`, `data:` et les
    autres schémas sont vidés ou ignorés, et comptés dans `skipped`.
11. **Côté Python, réseau encadré.** Les redirections sont suivies à la main (5 au plus),
    avec contrôle du périmètre `scope.domains` à chaque saut. Les hôtes qui se résolvent
    vers une IP privée ou locale sont refusés. `robots.txt` est respecté (refus →
    `blocked`/`robots_disallow`) et un module ne réessaie jamais un 429 en boucle. Reste une
    petite fenêtre de *DNS rebinding* entre la vérification de l'IP et la connexion httpx
    (documentée).

### §2 — Résultats de module sur le tableau (`lib/moduleResults.ts`)

12. **Transformation pure, une seule transaction.** `moduleResultsToGraph` calcule un plan
    (nœuds + liens) sans toucher au document. Le renderer l'applique avec `createGraph` en
    une transaction Yjs : le résultat est synchronisé aux pairs comme une édition normale et
    s'annule en **un Ctrl+Z**. Les entités existantes ne sont **jamais réécrites** : un
    résultat qui correspond à une entité déjà présente (titre normalisé, même type) est
    relié, pas dupliqué. Au plus 60 nouveaux nœuds par recherche
    (`MODULE_RESULTS_MAX_NODES`).
13. **Correspondance champ → type d'entité dans le contrat.** La table
    `FINDING_FIELD_TO_ENTITY_TYPE` de `shared/cosintModules.ts` est la seule source de
    vérité. Les champs inconnus deviennent des champs « détail » du profil créé pour la
    même URL, pas des entités.

### §3 — Rangement automatique (`lib/autoLayout.ts`, `lib/arrange/`, `boardOps.arrangeNodes`)

14. **Mise en page pure et déterministe, sans dépendance.** Pas de bibliothèque de layout
    (dagre, elk) : un algorithme maison en arbre par composante connexe. Il est testé
    (20 tests, dont 40 graphes aléatoires) avec des garanties d'écart entre nœuds et de
    marge autour des obstacles. Même entrée → même sortie, quel que soit le pair. Le
    `forceLayout` existant (import CSV) traite les nœuds comme des points et peut les faire
    se chevaucher : insuffisant ici. Seules les positions modifiées sont renvoyées, en
    entiers.
15. **Périmètre** (revu au §13). Candidats = tous les nœuds sauf les zones et les nœuds
    masqués par un filtre. Avec au moins deux candidats sélectionnés, on range la
    sélection, nœuds sans lien compris (sauf en mode Par liens), sans question. Sinon, on
    range tout le tableau visible ; les nœuds sans lien sont rangés aussi (sauf en mode
    Par liens), après confirmation (décision 100). Les zones ne se déplacent jamais ; une
    zone trop petite peut grandir (décision 111). Tout nœud
    hors de la portée, masqué compris, sert d'obstacle. Un nœud est « relié » s'il a un
    lien visible (hors liens masqués, hors boucle) vers un autre nœud de la portée.
    *Avant le §13* : seuls les nœuds reliés étaient rangés ; les nœuds sans lien ne
    bougeaient jamais, et une zone sélectionnée avec une fiche faisait ranger tout le
    tableau.
16. **Une transaction, un Ctrl+Z, tracés remis à zéro.** `arrangeNodes` applique tous les
    déplacements et remet en routage automatique les liens touchant un nœud déplacé, dans
    une seule transaction encadrée par `stopCapturing()`. Les points de passage dessinés à
    la main sont en coordonnées absolues : les garder après un déplacement donnerait des
    tracés absurdes. Les ids inconnus (nœud supprimé par un pair entre-temps) sont ignorés.
    Depuis la décision 111, la même transaction écrit aussi la taille des zones agrandies.
17. **Réservé aux éditeurs**, sans effet en mode tracé de route et en vue frise (message
    « Rangement indisponible… »). Un clic sur **Ranger** et le raccourci `autoArrange`
    (**Ctrl+Maj+L** par défaut, modifiable) lancent **toujours le mode Intelligent**.
    L'infobulle, le message de fin, la confirmation et le tutoriel affichent le raccourci
    **effectif** (`formatBinding(effectiveBinding(…))`), jamais un texte écrit en dur ;
    sans raccourci, un texte de repli (« la flèche Annuler (↶) de la barre du haut »).

### §4 — Outillage

18. **npm 12 `allowScripts`.** npm 12 bloque les scripts d'installation non approuvés :
    Electron n'était alors jamais téléchargé (`Error: Electron uninstall` au
    `npm run dev`). `electron`, `esbuild` et `electron-winstaller` sont approuvés dans
    `package.json`, à version épinglée. En CI, Node 22 fournit npm 10, qui ignore ce champ
    et exécute les scripts comme avant.
19. **Moteur Python livré dans l'installeur** (`extraResources` → `resources/cosint`, sans
    tests, fixtures, `.github`, caches ni venv ; `app.asar` ne prend de `out/` que les
    bundles `main`, `preload` et `renderer`). Python lui-même n'est **pas** embarqué : il
    est détecté sur le poste (**3.11 à 3.14** : le verrou n'installe que des roues, et
    PyYAML 6.0.3 n'en publie pas pour 3.15), puis un venv géré est créé à la demande. La
    plage a une seule source, `src/shared/pythonSupport.ts`. Ce venv n'est « prêt » que
    s'il porte l'empreinte du verrou livré (`python-env/cosint-env.json`) : un verrou
    rafraîchi par une mise à jour atteint ainsi un poste déjà préparé. L'application reste
    entièrement utilisable sans Python ; seuls les modules et les add-ons installés par pip
    en ont besoin.
20. **Alertes restantes.** Six alertes modérées (`minimatch` dans `electron-builder`)
    concernent uniquement l'outillage de build, et leur correctif impose une
    rétrogradation. Elles sont acceptées en attendant un correctif amont.
    `npm audit --omit=dev` (ce qui est livré) reste bloquant en CI. Jobs ajoutés : tests du
    moteur, index du Market à jour, lint de tous les modules (livrés et Market) et scripts
    de mainteneur, avec le verrou, en Python 3.11 et 3.14, sous Linux et Windows ; le
    paquet construit est contrôlé puis lancé une fois (§18). CodeQL analyse aussi le
    Python.

### §5 — Modules livrés par défaut (`cosint` 0.4.0)

21. **Treize modules livrés, choisis sur trois critères.** `mastodon_profile` plus douze
    nouveaux : `github_profile`, `keybase_profile`, `devto_profile`, `bluesky_profile`
    (pseudonymes), `gravatar_profile`, `disposable_email` (e-mail), `dns_records` (domaine
    et e-mail), `rdap_domain`, `wayback_snapshots`, `hibp_breach_catalog` (domaine),
    `phone_parse` (téléphone), `avatar_owner_lookup` (image). Chaque source est
    **publique, documentée par son éditeur et utilisable sans clé ni compte**, son
    `robots.txt` autorise le chemin interrogé (vérifié avec `urllib.robotparser`, le
    parseur du moteur), et elle ne renvoie **aucun secret** : jamais de mot de passe,
    d'identifiant de connexion, de clé ou de signature. `disposable_email` (liste CC0
    embarquée) et `phone_parse` (`phonenumbers`, Apache-2.0) ne font **aucune requête**.
    Chaque module a son `LEGAL.md` (FR/EN), son `README.md`, des fixtures réelles
    tronquées et des tests hors ligne.
22. **Le palier `bundled` s'obtient par l'emplacement, jamais par le manifeste.**
    `core/registry.py` n'accorde `bundled` que si le manifeste le déclare **et** que le
    module se trouve réellement dans le dossier `modules/` livré (`BUNDLED_MODULES_DIR`).
    Le chemin est contrôlé deux fois, résolu et tel que trouvé au parcours : un lien
    symbolique ou une jonction d'un dossier utilisateur vers `modules/` (ou de `modules/`
    vers l'extérieur) n'accorde rien, et un chemin impossible à résoudre vaut « non ».
    Un module qui se déclare `bundled` ailleurs est ramené à `local` (W010) **puis
    revalidé sous ce palier** : `robots_override` et l'exemption au-delà de 50 domaines
    sont alors refusés. Une signature ne peut plus accorder `bundled`. Pourquoi : un
    module utilisateur ne doit pas pouvoir s'octroyer les dérogations réservées au code
    relu et livré avec l'application. Conséquence assumée : si l'application installée
    passe par une jonction, un lecteur `subst` ou un alias pour atteindre ses ressources,
    les modules livrés apparaissent en `local` (W010), et `gravatar_profile` est alors
    refusé (son `robots_override` n'est permis qu'en `bundled`).
23. **Une seule exception à `robots.txt`, explicite et révisable : Gravatar.**
    `api.gravatar.com/robots.txt` contient `Disallow: /v3/` sous le commentaire « Do not
    allow indexing most API endpoints ». Or Gravatar documente l'API Profiles v3 pour un
    usage programmatique sans authentification (« free to use… unauthenticated requests
    are limited to 100 per hour »). La règle vise les robots d'indexation ; le module fait
    une consultation unique, lancée par l'utilisateur. `gravatar_profile` déclare donc
    `robots_override: true` et l'écrit dans `legal.robots_exceptions` de son manifeste
    (« api.gravatar.com /v3/profiles: documented public REST API (docs.gravatar.com),
    robots rule targets indexing »). Garde-fous : **seule l'empreinte SHA-256** de
    l'adresse (minuscules, sans espaces) est envoyée, jamais l'adresse ; débit 0,2
    requête/s et quota documenté de 100 requêtes/heure respecté ; seul un profil rendu
    public par son titulaire est lu ; dérogation permise **uniquement en palier
    `bundled`** (point 22). Le repli `gravatar.com/avatar/{empreinte}?d=404`, autorisé par
    `robots.txt`, reste utilisé quand aucun profil public n'est renvoyé. **Pour revenir
    sur cette décision** : `robots_override: false`, scope `[gravatar.com]`, requête
    d'avatar seule, champ `avatar_url` seul. Aucun autre module n'a de dérogation.
24. **Sources écartées, et pourquoi.**
    - *Interdites par `robots.txt`* (vérifié le 2026-11-09) : lichess, Codeberg, GitLab,
      chess.com, crt.sh, urlscan, XposedOrNot, LeakCheck, Microlink, Common Crawl.
    - *Clé ou compte requis* : la recherche de fuites **par adresse e-mail** de Have I Been
      Pwned (réponse 401 sans clé payante, vérifiée). `hibp_breach_catalog` n'utilise que
      la partie sans clé du catalogue et **refuse toute cible contenant `@`** ; ramener un
      e-mail à son domaine serait trompeur.
    - *Exposition d'identifiants* : aucune source qui renverrait des mots de passe, des
      identifiants de connexion ou le contenu de fuites. `hibp_breach_catalog` ne rend
      que des métadonnées d'organisation (date, volume, catégories de données) ; les
      fuites marquées sensibles sont ignorées. Keybase renvoie un `salt` de compte : il
      n'est jamais lu ni émis.
    - *Impossibles avec le moteur* : le DNS-over-HTTPS de Cloudflare (exige un en-tête
      `accept` que `ScopedHttpClient` ne permet pas ; `dns.google` le remplace) et la
      lecture EXIF partielle (pas d'en-tête `Range`).
    - *Reportées* : `hackernews_user` (données trop minces), `npm_maintainer` (lien
      indirect), `certspotter_subdomains` (10 requêtes/heure et conditions « personal /
      evaluation »), `openpgp_vks` (exige un parseur OpenPGP binaire), `fediverse_profile`
      (mieux servi en élargissant `mastodon_profile`).
25. **Pas de recherche d'image inversée.** Aucune source légale ne la permet sans clé :
    les services existants exigent un compte ou une clé, ou interdisent l'automatisation
    dans leurs conditions. `avatar_owner_lookup` n'en est pas une : il lit l'identifiant
    de compte inscrit dans une URL d'avatar GitHub (`avatars.githubusercontent.com/u/{id}`)
    ou mastodon.social (`files.mastodon.social/accounts/avatars/…`) puis interroge l'API
    publique de la plateforme. Aucune image n'est téléchargée ni comparée ; toute autre
    URL est refusée sans requête. Son nom évite volontairement `reverse` et
    `image_search`.
26. **Limites connues, acceptées pour la 2.0.**
    - `bluesky_profile` essaie un nom contenant `_` avec `-` (un handle Bluesky n'admet
      pas `_`), à confiance divisée par deux et marquée `underscore_to_hyphen_guess`.
    - Côté tableau, `FINDING_FIELD_TO_ENTITY_TYPE` (point 13) gagne les pivots utiles
      (`ip_address`, `mx_host`, `nameserver`, `mail_provider`, `dns_record`, `registrar`,
      `company`, `country`, `location`, `carrier`, `did`, `breach_name` → Événement) et
      `ENTITY_TYPE_TO_MODULE_KIND` gagne `event → breach`. Les attributs (dates, bio,
      SPF/DMARC, statuts, volumes…) restent des champs « détail ». Le type `meta` n'a pas
      d'entité : `wayback_snapshots` est proposé via `domain`.

### §6 — Add-ons : outils OSINT externes installés à la demande (`shared/addonCatalog.ts`, `shared/addons/`, `shared/addonParsers.ts`, `main/addons.ts`, `main/addonsCore.ts`)

Huit outils open source reconnus peuvent alimenter le tableau : Maigret, Sherlock
(pseudonyme), Holehe (e-mail), subfinder, dnstwist, theHarvester (domaine), ExifTool
(image), Instaloader (profil Instagram public). Un neuvième, PhoneInfoga (téléphone),
a été retiré (décision 129). Guide utilisateur : `docs/ADDONS.fr.md`.

27. **Le processus principal lance l'outil, pas un adaptateur Python dans `cosint/`.** Un
    adaptateur aurait exigé `subprocess`, qui est dans la liste `HARD_DENY` du linter
    (jamais assouplie) ; il aurait aussi affiché un faux badge
    « réseau encadré » alors que l'outil fait ses propres requêtes hors de `scope.domains`,
    mélangé les dépendances des outils à celles du moteur (`python-env/`), et imposé les délais
    des modules (décision 4) à des outils qui demandent plusieurs minutes. Le main sait déjà
    lancer un processus sans shell, avec `minimalEnv`, plafonds et arrêt de l'arbre de
    processus (`runCli`). Les exécutions entrent dans la même table `runs` : `modules:cancel`,
    le passage en « 100 % local » et la fermeture de l'application les arrêtent.
28. **Catalogue statique, compilé dans l'application ; aucune commande personnalisée.** Une
    entrée par outil dans `src/shared/addons/entries/<id>.ts` : version épinglée, dépôt,
    licence SPDX (liste admise `ADDON_LICENSES`), risque, entités acceptées, règle de cible,
    gabarit `argv`, fichiers de sortie attendus avec plafonds, délai, `maxFindings`, et
    `contacts` + `notice` en fr/en/pl. L'interface ne transmet qu'un identifiant connu.
    Pourquoi pas de « commande libre » : ce serait une primitive d'exécution de code pour
    quiconque contrôle le renderer (tableau importé, pair, XSS) ; rien n'y serait vérifié
    (ni empreinte, ni options, ni analyseur) ; et la règle « seuls des modules connus sont
    lancés » (§1) tomberait. Pour étendre : écrire un module, ou proposer un add-on par pull
    request (entrée, verrou ou binaire épinglé, analyseur, fixtures, tests). Idée écartée
    pour l'instant : un `catalog.local.json` édité à la main.
29. **Installé à la demande, jamais embarqué.** Aucun outil n'est dans l'installeur ; seuls
    les verrous `addons/locks/<id>.txt` sont livrés (`extraResources` → `resources/addons/
    locks`). L'outil est téléchargé sur le poste de l'utilisateur depuis sa source
    officielle. Conséquence de licence : COSINT (MIT) ne redistribue ni Holehe (GPL-3.0),
    ni theHarvester (GPL-2.0), ni ExifTool (Artistic/GPL) ; voir `THIRD_PARTY.md`.
30. **Outils pip : un venv par add-on, verrou à empreintes.** Le verrou est généré par
    `uv pip compile --universal --generate-hashes` (Python 3.11 de base ; 3.14 pour
    theHarvester) et porte les empreintes de toutes les roues de chaque version épinglée,
    pour Windows et Linux. Avant pip, le main relit le verrou **une seule fois**, vérifie
    son SHA-256 contre `lockSha256` (calculé sur le texte normalisé : BOM retiré, CRLF →
    LF, pour survivre à la conversion de fins de ligne de git ; outil
    `addons/lock-sha256.mjs`), refuse toute ligne autre que `nom==version` + `--hash`
    (pas d'URL, de chemin ni d'option pip), puis installe une **copie de ces octets**
    avec `--require-hashes --no-deps --only-binary=:all: --no-cache-dir`. Aucun script de
    construction (`setup.py`, backend) des paquets installés en roue ne s'exécute. **Trois
    exceptions nominatives sont construites depuis leur source, et leurs scripts de
    construction s'exécutent donc avec les droits de l'utilisateur** : `holehe` et `shodan`
    (dépendance de theHarvester), sans roue sur PyPI (`sdist.packages` → `--no-binary=<nom>
    --no-build-isolation`, backend `setuptools` épinglé dans le verrou et installé d'abord) ;
    et theHarvester lui-même, absent de PyPI, installé depuis l'archive épinglée de son
    étiquette GitHub (`install.source` : SHA-256 vérifié avant la création du venv, puis
    `pip --require-hashes --no-deps --no-index --no-build-isolation`, backend `flit-core`
    du verrou). `SECURITY.md` et `docs/ADDONS.fr.md` le disent. `onlyBinary: false` n'est
    admis que pour une entrée sans aucune roue, avec la raison dans `notes`. Après installation, `importlib.metadata.version()` doit égaler la
    version du catalogue. L'interpréteur de base est le Python système trouvé comme pour les
    modules (`findSystemPython`, réglage « Choisir Python… » d'abord), jamais le venv géré.
31. **Type d'installation `binary` dès la 2.0** (subfinder, ExifTool). URL de
    publication **épinglée** (https), téléchargement plafonné et haché à la volée ; le
    **SHA-256 du fichier téléchargé est vérifié avant toute extraction**. L'archive (zip ou
    tar.gz) est analysée entièrement en mémoire et refusée en cas de chemin `..`, absolu ou
    avec lecteur, `:`, nom réservé Windows, lien symbolique, lien dur ou fichier spécial,
    doublon à la casse près, zip64, chiffrement, CRC faux, ou dépassement des plafonds
    (entrées, taille extraite). Les fichiers sont écrits en `wx` (jamais d'écrasement),
    l'exécutable attendu doit exister, un test hors ligne (`smokeArgv`) peut être exigé.
    Windows x64 et Linux x64 seulement. ExifTool sous Linux est un script lancé par
    `perl` (Perl requis).
32. **Préparation puis bascule.** Toute installation se fait dans
    `addons/<id>.staging-<aléa>/` puis est renommée en `addons/<id>/` à la toute fin ; en
    cas d'échec ou d'annulation, la préparation est supprimée. État : `addon.json`
    (version, empreinte, type, date) → `absent` / `installed` / `outdated` (version ou
    empreinte différente du catalogue) / `broken` (fichier illisible ou outil absent).
33. **Consentement tenu par le main.** Fenêtre native (`dialog.showMessageBox`) avant
    l'installation, bouton par défaut « Annuler » ; enregistré dans
    `userData/addons/consents.json` sous la clé `sha256(id|version|risk|notice.fr)` : changer
    la version, le risque ou la notice dans le catalogue invalide le consentement. Le
    renderer affiche la notice mais ne peut pas forger le consentement. Désinstaller le
    retire.
34. **Add-on intrusif (Holehe).** Case « J'ai compris… » obligatoire pour consentir, puis
    confirmation native **à chaque lancement** (« ne plus demander pendant cette session »
    gardé en mémoire dans le main seulement, et valable 12 heures au plus depuis la v2.0 :
    cette confirmation est le seul rappel « adresse IP / VPN » d'un add-on intrusif).
    Holehe est lancé avec `-NP` : aucun module de
    récupération de mot de passe, qui enverrait un e-mail à la personne visée. Les indices
    de récupération masqués sont émis en champs détail `recovery_email_hint` /
    `recovery_phone_hint`, jamais `email` / `phone`.
35. **Uniquement sur clic explicite, un à la fois.** Les add-ons restent hors de
    `modules:list` : ils ne peuvent donc pas entrer dans « Tous les modules compatibles »,
    « Lancer sur la sélection » ou un lancement automatique. `modules:lookup` n'accepte
    qu'**un** slug `addon_*` et refuse un mélange avec des modules (`invalid-request`) ; les
    slugs Python commençant par `addon_` sont écartés (espace de noms réservé). Au plus
    **une** exécution d'add-on à la fois (dans les 3 exécutions globales), délai par entrée
    **≤ 600 s**.
36. **Réseau fermé par défaut.** Installation et exécution vérifient le mode réseau avant
    et après chaque attente ; le mode « 100 % local » les refuse, et y passer interrompt les
    installations et tue les exécutions en cours.
37. **Aucun chemin venant du renderer ; argv par gabarit.** Le renderer envoie
    `{id, target, kind}` ou, pour ExifTool, `{id, label, bytes}` (≤ 50 Mo). Le main
    construit tout : venv ou binaire sous `userData/addons/<id>/`, dossier temporaire neuf
    (`mkdtemp`) servant de cwd et de `{outDir}`, image écrite sous un nom fixe
    `in/input.<ext>` dont l'extension vient des **octets magiques** (jamais du renderer).
    Les marqueurs `{target}`, `{outDir}`, `{inputFile}` remplacent un argument **entier** ;
    la cible est validée par type (pseudonyme, e-mail, domaine, E.164, identifiant
    Instagram) et passée après `--` quand l'outil l'accepte, sinon une valeur commençant par
    `-` est refusée. Python est lancé avec `-I -X utf8` (`-I` : un `json.py` déposé dans le
    dossier de sortie n'est jamais importé ; `-X utf8` parce que `-I` ignore `PYTHONUTF8`).
38. **Dossier personnel isolé.** `HOME`, `XDG_*` et, sous Windows, `USERPROFILE`,
    `APPDATA`, `LOCALAPPDATA` pointent vers `addons/<id>/home` : l'outil ne lit ni les clés
    d'API ni les sessions ou cookies de l'utilisateur (Instaloader ne se connecte jamais ;
    theHarvester et subfinder n'utilisent que des sources sans clé). Ce n'est **pas** un bac
    à sable : l'outil garde les droits de l'utilisateur, ce que `SECURITY.md` dit.
39. **Sortie = donnée non fiable ; analyseurs TypeScript purs.** Seuls les fichiers attendus
    sont lus (motifs du catalogue, `lstat` + comparaison dev/ino, liens ignorés, plafonds
    par fichier, par motif et 32 Mo au total) ; stdout et stderr sont plafonnés et relayés
    en progression. Un analyseur par outil (`src/shared/addons/parsers/<id>.ts`) produit des
    résultats bruts ; `buildAddonReport` ajoute `source = addon_<id>@<version>` et passe le
    tout par `parseLookupReport`, le même point de contrôle que les modules
    (`moduleResultsToGraph` inchangé). Un analyseur qui lève donne `parser-crashed` ; un
    code de sortie inattendu fait passer `ok` à `degraded`. Testables sans Python, avec
    fixtures réelles et cas hostiles.
40. **Choix par outil.** Sherlock avec `--local` (sinon la liste de sites serait téléchargée
    à chaque exécution, hors de toute empreinte). dnstwist sans option qui contacte les
    domaines trouvés. theHarvester limité à des sources passives sans clé, Python 3.14
    exigé (l'amont demande 3.14 ou plus ; COSINT s'arrête avant 3.15). *PhoneInfoga, d'abord
    gardé malgré un amont non maintenu, signalé par un badge, est retiré (décision 129).*
    Instaloader en anonyme, métadonnées du profil seulement (aucune photo ni
    publication). Exclus : outils exigeant une clé, un compte ou des cookies (GHunt, h8mail
    avec clés, modules à clé de theHarvester).
41. **Limites assumées.** Pas de bac à sable ni de filtrage réseau des outils ; les sites
    contactés voient l'adresse IP de l'utilisateur ; le taux de faux positifs de Sherlock et
    Maigret reste celui de l'amont (confiance plafonnée en conséquence) ; Instagram limite
    fortement l'accès anonyme ; seuls Windows x64 et Linux x64 sont pris en charge.

### §7 — Market : add-ons et modules dans une fenêtre, modules facultatifs, import d'un dossier (`shared/moduleMarket.ts`, `main/moduleMarket.ts`, `main/moduleMarketCore.ts`, `cosint/market/`, `cosint/cli/market_index.py`)

Une fenêtre **Market** liste ensemble les add-ons et les modules (recherche, segments,
filtres, fiche de détails). Elle ajoute dix modules facultatifs (quinze depuis le §11,
treize depuis les fusions : décision 126), quatre opérations sur les
modules (installer, mettre à jour ou réparer, désinstaller ou supprimer, importer un
dossier) et l'exécution de modules sur des types d'entité que la table de base ne couvre
pas. Pas de montée de version : tout entre dans la 2.0.0 non publiée. Guide utilisateur :
`docs/MARKET.fr.md`.

42. **Aucun index en ligne, aucun téléchargement de code de module.** Les modules du
    Market sont livrés dans l'installeur, sous `cosint/market/<slug>/`, un arbre que le
    moteur ne lit pas. Installer copie vers `userData/cosint-modules/<slug>/`. Un
    catalogue distant aurait créé un canal de distribution de code Python à sécuriser
    (signature, révocation, hébergement) ; le livrer avec l'application le place sous la
    même relecture que le reste du dépôt. Contrepartie assumée : une nouvelle version
    d'un module n'arrive qu'avec une version de COSINT.
43. **Un index généré fait foi (`cosint/market/index.json`).** Produit par
    `python -m cli.cosint market index`, vérifié en CI par `--check`. Il liste chaque
    fichier (chemin, taille, SHA-256) et une empreinte d'arbre par module, plus les 15
    modules livrés (section `included`). Le côté JavaScript n'a pas d'analyseur YAML :
    cet index lui permet de lister le Market **sans Python**. `parseMarketIndex` est en
    tout ou rien et applique tous les plafonds. Les textes d'affichage (nom, description,
    notice, types d'entité) vivent dans un `market.json` par module, et non dans un
    fichier central, pour que chaque module reste un dossier autonome. Pour les modules
    livrés, l'index porte aussi leur notice légale et, quand ils embarquent des données
    tierces, `dataLicense` et `dataAttribution` (clés `data_license` / `data_attribution`
    du manifeste). *Revu depuis : le Market affiche, pour les modules livrés, la notice
    légale, la licence du code, la licence des données et leur source (décision 128).*
44. **Installer ne demande ni Python, ni lint, ni fenêtre de confirmation.** Le contenu du
    catalogue est déjà sur le poste et relu. La garantie est l'intégrité : seuls les
    fichiers listés sont copiés, chaque SHA-256 et l'empreinte d'arbre sont vérifiés,
    écriture en création exclusive, renommage final. Un dossier existant sans trace
    d'installation n'est jamais écrasé (`slug-conflict`).
45. **État « modifié localement » plutôt qu'un refus.** L'empreinte du dossier installé est
    comparée à celle de l'index ; tout fichier ajouté, manquant ou changé donne l'état
    *Modifié localement* et l'action **Réparer** (confirmation : les modifications sont
    perdues). L'utilisateur garde le droit de modifier un module sur son poste, mais il le
    voit.
46. **L'import passe par un lint obligatoire, et le lint n'est pas une admission.** Ordre
    retenu : Python prêt, verrou, fenêtre système de choix du dossier, copie plafonnée
    vers une zone d'attente (64 fichiers, 512 Kio par fichier, 2 Mio, 3 niveaux, liste
    d'extensions, liens et jonctions refusés), lint de la copie, contrôles d'identité,
    empreinte, consentement, seconde empreinte, renommage, puis **relecture de la liste
    par le moteur**. Cette dernière étape existe parce que le registre peut encore refuser
    un module qui a passé le lint (palier ramené puis revalidé, couple slug/version déjà
    vu) : sans elle, l'interface annoncerait un succès pour un module listé comme refusé.
    Le linter dit lui-même qu'il est une barrière d'hygiène et non un bac à sable ; la
    décision de l'exiger est maintenue, et ce que l'utilisateur obtient réellement est
    écrit dans `SECURITY.md`.
47. **Consentement système avant d'admettre du code tiers.** Une fenêtre native (processus
    principal, bouton par défaut *Annuler*) montre nom, identifiant, version, auteur et
    domaines contactés, et dit que c'est du code Python tiers exécuté avec les droits de
    l'utilisateur. La fiche d'un module personnel affiche le même avertissement en
    permanence. Les confirmations de suppression, de réparation et de mise à jour sont
    natives elles aussi : pas de composant de confirmation dans la fenêtre du Market, donc
    pas de gestion d'Échap imbriquée. Leurs textes existent en français, anglais et
    polonais, choisis par un argument `lang` validé dans le processus principal, comme
    pour les add-ons.
48. **L'interface n'envoie jamais de chemin.** Cinq canaux IPC (`modules:market-list`,
    `modules:market-install`, `modules:market-update`, `modules:delete`,
    `modules:import-folder`) ne transportent qu'un slug et une langue. Le dossier à
    importer est choisi dans une fenêtre ouverte par le processus principal.
49. **Zone d'attente à côté du dossier des modules, jamais dedans.**
    `userData/cosint-modules-staging/` reçoit les copies en cours et les anciens arbres
    mis de côté par une mise à jour ou une suppression. Placé dans `cosint-modules/`, un
    dossier `<slug>.old` aurait été chargé par le registre, qui n'ignore que les noms
    commençant par `_` ou `.` et parcourt deux niveaux. Avant chaque opération, les deux
    racines sont contrôlées : une racine qui est un lien ou une jonction arrête tout.
50. **Verrou dans les deux sens.** Une seule opération du Market à la fois. Mise à jour,
    suppression et import sont refusés (`busy`) pendant une recherche, une exécution
    courte ou la préparation de l'environnement ; à l'inverse `modules:lookup`,
    `modules:lint` et `modules:create` refusent pendant une opération du Market. Sans ce
    second sens, une recherche qui a passé ses contrôles pouvait démarrer pendant
    l'échange d'un dossier de module. Conséquences assumées : pendant un import, une
    recherche est refusée tant que la fenêtre de consentement est ouverte ; un add-on en
    cours bloque aussi ces opérations, car il partage la table des exécutions.
51. **Types d'entité déclarés par le catalogue (`entityTypes`), table de base
    inchangée.** La table de base n'associe aucun module aux entités IP, Entreprise,
    Institution, Adresse, Ville, Portefeuille et Identifiant unique. Les rattacher
    globalement au type de cible `meta` aurait proposé `wayback_snapshots` (cibles `meta`
    et `domain`) sur une entreprise. Un module du catalogue déclare donc ses types
    d'entité et n'est proposé que sur ceux-là ; `moduleRunKind` donne le type de cible à
    utiliser (IP → `domain`, les autres → `meta`). `entityTypeToModuleKind` ne change
    pas : les add-ons en dépendent. Rien n'est ajouté à `FINDING_FIELD_TO_ENTITY_TYPE`.
52. **Un module personnel importé ne déclare pas de types d'entité (pour l'instant).** Il
    suit la table de base ; un module importé de type `meta` n'est donc pas proposé sur
    une entreprise, une adresse ou un portefeuille. Laissé pour plus tard.
53. **Chaque module du Market valide lui-même sa valeur.** Ni l'interface ni le moteur ne
    vérifient qu'une valeur correspond au type de cible (seules la longueur et
    l'appartenance du type aux cibles du module sont contrôlées). C'est ce qui permet de
    passer une adresse IP sous le type `domain` ou un nom d'entreprise sous `meta`, et
    c'est pourquoi chaque module rend un résultat vide propre sur une valeur qui n'est
    pas de son ressort.
54. **Un élément par slug dans le Market.** Cinq règles produisent la liste : module
    inclus ; module du Market installé ; module du Market disponible ; dossier personnel ;
    module utilisateur rangé ailleurs que dans un dossier à son nom. Un dossier personnel
    qui porte le slug d'un module du catalogue masque ce dernier et affiche un message de
    conflit. Un module rangé dans un sous-dossier est listé mais **non supprimable** :
    supprimer son dossier parent pourrait en emporter d'autres. Un dossier utilisateur
    qui reprend un slug inclus (refusé R002 par le registre) n'apparaît pas comme
    personnel et se retire à la main.
55. **Deux règles de slug, la plus stricte pour le Market et l'import.** Le slug d'un
    module du Market ou importé suit `^[a-z][a-z0-9_]{2,39}$`. La règle existante de
    l'application (2 à 64 caractères) continue de valoir pour lister et supprimer : un
    module personnel au slug plus long ne peut pas être importé, mais reste visible et
    supprimable.
56. **Les dix modules retenus.** `npm_maintainer`, `github_social_accounts`,
    `openpgp_key_lookup`, `rdap_ip`, `dns_extra_records`, `ipwhois_geo`,
    `fr_company_registry`, `gleif_lei`, `fr_address_geocode`, `btc_address`. Critères :
    source publique et documentée, sans clé ni compte, sans clause relevée qui interdise
    cet usage. Écartés pour cette raison : `shodan_internetdb` (clause non commerciale),
    `github_email_search` (pivot de désanonymisation ; précisé au point 70), `dockerhub_profile` et
    `mnemonic_passive_dns` (conditions non confirmées), `certspotter_issuances` et
    `hackertarget_hostsearch` (quota). Aucun candidat sans clé et juridiquement propre
    n'a été trouvé pour les types téléphone, compte social, fuite et image, qui restent
    servis par les modules livrés. `github_social_accounts` est gardé bien qu'il partage
    le quota anonyme GitHub (60 requêtes par heure) avec deux modules livrés ; sa notice
    le dit. *Revu depuis : `github_social_accounts` et `dns_extra_records` sont absorbés
    par `github_profile` et `dns_records` (décision 126) ; le Market compte treize
    modules.*
57. **Règles propres aux modules du Market.** Palier `local` ; bloc `author` avec un nom
    et une URL de projet, **jamais d'adresse e-mail** (le générateur d'index refuse un
    manifeste qui en contient une) ; `fr_company_registry` ne lit jamais les dates de
    naissance et ignore les fiches à diffusion restreinte ; `rdap_ip` n'émet aucune
    donnée de personne physique ; les deux modules IP acceptent une adresse littérale et
    ne résolvent un nom d'hôte que par `dns.google` ; aucune adresse privée ou réservée
    n'est envoyée. Les copies installées n'ont ni `tests/` ni `fixtures/` : l'admission
    ne rejoue pas les fixtures, `module probe` est donc une commande de dépôt pour ces
    modules.
58. **Conditions d'utilisation des sources : dire ce qui a été relu.** Chaque `LEGAL.md`
    donne le lien vers les conditions de sa source et indique si la page a été relue à
    l'écriture du module. Pour sept modules sur dix elle ne l'a pas été, et pour
    `ipwhois_geo` seule une copie enregistrée l'a été ; la notice affichée dans le Market
    le rappelle pour ces huit modules, le détail est dans le `LEGAL.md`. Une relecture de toutes les pages avant
    publication reste à la charge du mainteneur. *Revu depuis : deux de ces dix modules
    sont absorbés par des modules livrés (décision 126). Il reste cinq modules sur huit
    dont la page n'a pas été relue, et six notices avec `ipwhois_geo`.*
59. **Ce que le Market ne fait pas.** Aucun changement à l'installation des add-ons (leurs
    cartes réutilisent l'existant) ; pas de lancement rapide (**Lancer sur…**) pour le
    type `meta` (ce formulaire a ensuite été supprimé : décision 62) ; pas d'événements de progression pour les opérations sur les modules ;
    pas de nouvelle étape dans le parcours guidé ; le menu de l'application reste en
    français (libellé `Market…`). *Revu depuis : le menu est traduit (décision 119) et le
    parcours guidé compte trois étapes de plus qu'en v1.9.2 (rangement, modules, vie privée
    des recherches).*
60. **Limites assumées.** La parité des empreintes dépend d'un contenu en fins de ligne
    LF (règle `eol=lf` sur `cosint/market/**` dans `.gitattributes`). Sous Windows, un
    fichier tenu par un éditeur ou un antivirus peut faire échouer un renommage : nouvel
    essai, puis erreur `locked` et retour à l'état précédent. Windows n'a pas
    d'ouverture « sans suivre les liens » : le refus des liens repose sur un contrôle
    avant chaque lecture et sur la seconde empreinte de l'import. La fenêtre du Market
    n'a pas de piège à focus. L'adresse e-mail présente dans le bloc `author` des 13
    manifestes livrés n'est pas touchée par ce travail (décision du propriétaire avant
    publication). *Revu depuis : la modale générique garde la tabulation, Market compris
    (décision 89), et les manifestes livrés n'ont plus d'adresse e-mail (auteur « COSINT »
    et adresse du dépôt).*
61. **Correctifs de la revue finale du Market.**
    - *Import* : l'empreinte de référence est celle des octets **copiés** (prise avant le
      lint) ; elle est comparée avant la fenêtre de consentement puis avant le renommage.
      Une écriture dans la zone d'attente pendant le lint ou la lecture de la liste est
      donc refusée (`integrity`).
    - *Traces* (`cosint-market.json`) : un fichier présent mais illisible, ou d'un format
      plus récent, n'est jamais réécrit (l'opération échoue en `io` et s'annule) ; un
      fichier corrompu est mis de côté (`cosint-market.json.corrupt-<date>`) avant
      réécriture. À l'installation, la trace est écrite **avant** le renommage : un arrêt
      brutal laisse au pire une trace sans dossier (ignorée), jamais un dossier du
      catalogue sans trace.
    - *Plusieurs instances* : rien n'interdit de lancer l'application deux fois sur le
      même dossier de données (utile pour essayer la collaboration sur un seul poste) ;
      plutôt qu'un verrou d'instance unique, les opérations du Market prennent un
      fichier-verrou (`cosint-modules-staging/market.lock`, pid du détenteur, repris si
      le processus a disparu), et recherche, lint et création le consultent avant de
      lancer Python. Limite : une recherche déjà en cours dans une autre instance n'est
      pas vue par l'instance qui met à jour ou supprime ; sous Windows le renommage échoue
      alors en `locked` avec retour arrière. *Remplacé par la décision 64 : l'application
      prend désormais un verrou d'instance unique ; le fichier-verrou du Market reste en
      place (le processus ignore son propre pid) et ne sert plus qu'entre deux dossiers
      de données distincts, où il est sans objet.*
    - *Peu de cartes par recherche* : une recherche par nom (`fr_company_registry`,
      `gleif_lei`) ne rend que des lignes de candidats sur la carte de départ (sauf
      `gleif_lei` quand son seul résultat porte exactement le nom saisi : il ajoute alors
      aussi l'entreprise) ;
      `fr_address_geocode` n'en crée plus (adresse normalisée en ligne de détail) et
      s'applique aussi aux entités *Lieu* ; `openpgp_key_lookup`, `npm_maintainer`,
      `github_social_accounts` (absorbé depuis par `github_profile` : décision 126) et
      `ipwhois_geo` rangent lien de clé, dépôts, identifiant
      de compte et ville approximative en lignes de détail. `ipwhois_geo` donne le pays
      sous son code ISO, comme `rdap_ip`. `fr_company_registry` ne renvoie jamais
      l'adresse d'un entrepreneur individuel. `rdap_ip` couvre le registre brésilien.
62. **Le Market devient le seul endroit ; le panneau Modules et « Lancer sur… »
    disparaissent.** Décision du propriétaire, prise après la mise en place du Market :
    deux endroits pour la même chose (un panneau latéral de 320 px et une grande fenêtre)
    obligeaient à savoir lequel ouvrir. Les mentions du « panneau Modules » dans les
    décisions précédentes décrivent l'état antérieur.
    - *Trois onglets dans la fenêtre du Market* : **Catalogue** (modules et add-ons, ce
      que le Market montrait déjà), **Créer un module** (le formulaire existant, déplacé ;
      son brouillon reste dans le store et survit au changement d'onglet et à la
      fermeture) et **Environnement** (l'onglet Python existant, déplacé tel quel :
      état, préparation et journal, choix de l'interpréteur, dossier). Le réglage du mode
      réseau n'a jamais été dans cet onglet : il reste dans Paramètres.
    - *Le Catalogue reprend tout ce que le panneau offrait.* Sur la fiche d'un module :
      interrupteur **Activé**, palier de confiance, badge **Refusé**, et pour un module
      personnel **Vérifier** (lint), la liste des problèmes, l'avis d'identifiant en
      double et **Ouvrir le dossier**. Sur la fiche d'un add-on : tout ce que faisait
      l'ancien onglet Add-ons (installation et journal en direct, consentement,
      mise à jour, réparation, désinstallation, erreurs) et **Analyser un fichier…**
      d'ExifTool. Dans la barre : **Actualiser** et **Ouvrir le dossier des modules**.
    - *« Lancer sur… » est supprimé, sans remplacement.* Une recherche ne part plus que
      du clic droit sur une entité, qui n'a pas été modifié. Conséquence assumée : pour
      chercher une valeur absente du tableau, il faut d'abord créer l'entité. C'est aussi
      un point d'entrée de moins vers `modules:lookup`.
    - *Tout ce qui ouvrait le panneau ouvre le Market au bon endroit* : environnement non
      prêt ou « Configurer les modules… » → onglet Environnement ; add-on non installé,
      à mettre à jour ou à consentir → fiche de cet add-on ; le reste → Catalogue.
    - *Une seule entrée de chaque sorte* : un bouton de barre d'outils (Market), une
      entrée de menu (**Outils › Market…**), un raccourci. Le raccourci garde
      l'identifiant enregistré `toggleModules` pour que les combinaisons personnalisées
      survivent ; l'action en double `openMarket`, sans touche par défaut, est retirée
      (une combinaison qui lui aurait été donnée entre-temps est ignorée). *Depuis,
      l'écran d'accueil a aussi son bouton **Market**, dans la barre latérale.*
    - *« Analyser un fichier… » depuis une fenêtre qui s'ouvre aussi sans tableau.* Le
      tableau ouvert publie son action dans le store du Market et la retire en se
      fermant ; elle n'est jamais publiée pour un visiteur. Hors tableau, le bouton est
      grisé avec sa raison. Le clic ferme le Market puis ouvre la fenêtre
      de choix du processus principal, avec les mêmes règles que le clic droit.
    - *Sécurité inchangée.* Aucun nouvel appel IPC (un canal de menu en moins,
      `open-modules`) ; l'interface n'envoie toujours aucun chemin ; le mode « 100 %
      local » et les consentements sont décidés par le processus principal comme avant.
    - *Visiteur.* Il ne voit que le tableau et la chronologie, jamais le Market : pas de
      bouton, et le menu comme le raccourci sont sans effet. S'il devient visiteur pendant
      que le Market est ouvert, la fenêtre se referme (`store/market.ts`). Cela remplace
      les règles « en visiteur » écrites plus haut.
    - *Pas de couche de compatibilité* : `ModulesPanel`, `ModulesListTab`, `AddonsTab`,
      l'état du panneau dans les stores, les styles et 26 clés de traduction sont
      supprimés dans les trois langues.
    - *Non vérifié à l'écran.* La fenêtre a été regardée seule, avec un pont simulé ;
      l'application réelle (menu, bouton, raccourci, clic droit vers le Market, « Analyser
      un fichier… » de bout en bout, parcours guidé) reste à essayer à la main.

### §8 — Résultats regroupés (`lib/resultListModel.ts`, `lib/resultLists.ts`, `components/modules/results/`)

63. **Au-delà de 6 fiches du même type, une recherche pose UNE fiche de résultats.**
    Sherlock ou Maigret rendent des dizaines de comptes ; quarante fiches posées d'un coup
    noient le tableau alors que deux ou trois seulement intéressent l'enquêteur.
    - *Règle* : la décision se prend **par module et par type d'entité**, sur les fiches
      qui seraient réellement créées (valeurs déjà présentes ou répétées non comptées).
      Les types pivots (profil, fuite) sont décidés d'abord ; leurs détails partent alors
      dans leurs lignes. Une paire (entité de départ, module, type) qui a déjà sa fiche de
      résultats y envoie tout nouveau résultat, même en petit nombre.
    - *Stockage* : la fiche est une entité ordinaire de type *Autre* qui porte une clé de
      plus, `results`. Elle n'est reconnue que par cette clé : un pair en v1.9.x voit une
      fiche *Autre* normale et conserve la clé. Format `.trace` inchangé (**v7**) ; un
      tableau sans cette clé (v1.9.2 et avant) s'ouvre comme avant. Bornes lues de façon
      défensive : 500 lignes, 262 144 caractères, 12 champs et 9 détails par ligne.
    - *État dérivé, jamais stocké* : une ligne est « sur le tableau » si la fiche d'id
      dérivé de la ligne existe, ou si une entité de même type et de même titre existe.
      Supprimer la fiche sortie rend la ligne disponible ; aucune marque à tenir à jour.
    - *Sortir une ligne* recrée ce que la recherche aurait créé (mêmes briques que
      `moduleResults.ts`), avec des **ids dérivés de l'id de la ligne** : deux pairs
      connectés qui sortent la même ligne écrivent les mêmes clés, donc une seule fiche.
      Au plus 60 fiches par action. Une ligne sort **en entier** (fiche et détails) ou pas
      du tout : coupée par le plafond entre la fiche et ses détails, elle aurait été « sur
      le tableau » avec des détails devenus inaccessibles.
    - *Relance* : fusion sans retrait (une relance peut être partielle ou plafonnée) ;
      une ligne connue garde son id. Une ligne dont l'entité est déjà sur le tableau ne
      rafraîchit que site, lien et confiance — la recherche n'en connaît plus les détails,
      qui sont sur la fiche réelle ; les effacer aurait appauvri la fiche à la sortie
      suivante. Le budget de caractères vaut aussi pour une mise à jour de ligne. Une
      relance sans nouveauté n'écrit rien (pas de pas d'annulation vide).
    - *Détail commun à plusieurs profils réels* : la ligne garde tous ses parents
      (`from`, puis `parents`, 8 au plus) et la sortie crée un lien par parent encore
      présent, comme le faisait la recherche sans regroupement.
    - *Limite connue, assumée* : les ids dérivés ont un revers. Si deux pairs sortent la
      même ligne alors que l'un est hors ligne, les deux fiches ont la même clé et Yjs
      n'en garde qu'une à la reconnexion — pas forcément la plus ancienne : les retouches
      faites entre-temps sur l'autre sont perdues. L'alternative (ids aléatoires + table
      partagée ligne → fiche, le perdant retirant sa copie si elle est intacte) change le
      format de la liste et a été laissée au choix du propriétaire ; la limite est écrite
      dans le guide.
    - *Écartés* : un nouveau type de nœud (illisible pour v1.9.x, format `.trace` à
      changer) ; une marque « sortie » stockée par ligne (à tenir à jour à chaque
      suppression, annulation ou collage) ; un regroupement décidé sur l'ensemble du
      rapport (un module bavard aurait entraîné les autres).
    - *Non vérifié à l'écran* : la fiche et la fenêtre de liste n'ont pas été essayées
      dans l'application réelle ; la logique (seuil, fusion, sortie, états, plafonds) est
      couverte par des tests purs et des tests sur document Yjs. *Revu depuis : la
      fiche-liste et la fenêtre des résultats ont été essayées dans l'application le
      10/12/2026 (décision 132) : la liste de la recherche de pseudo complète (7 résultats
      regroupés) a été ouverte jusqu'à la fenêtre des résultats, et une fiche-liste de
      domaine (40 domaines) a été posée sur le tableau.*

### §9 — Une application, plusieurs fenêtres (`main/windows.ts`, `main/windowsCore.ts`, `store/crossWindow.ts`, `lib/boardClaim.ts`)

64. **Instance unique : relancer COSINT ouvre une fenêtre de plus, pas un second
    processus.** Demande du propriétaire : avoir plusieurs tableaux ouverts en même temps
    sur le même compte. Jusque-là, un second lancement démarrait un second processus sur
    le même dossier de données : deux copies du registre des tableaux et des réglages qui
    s'écrasaient (défaut reproduit par un test : un tableau créé dans l'une disparaissait
    à la prochaine écriture de l'autre).
    - *Verrou* : `app.requestSingleInstanceLock()` avant toute initialisation ; le
      processus qui ne l'obtient pas ne fait rien et s'arrête, l'instance en cours reçoit
      `second-instance` et ouvre une fenêtre. Les arguments du second lancement sont
      ignorés (aucune association de fichier ni protocole). Pas de verrou en mode
      smoke-test (`COSINT_SMOKE=1`). `COSINT_USER_DATA=<dossier absolu>` donne un dossier
      de données — donc un verrou — distinct : en développement, et dans l'application
      empaquetée **seulement pendant un test de démarrage**, pour que le paquet contrôlé
      n'ouvre jamais le vrai profil.
    - *Une seule fabrique de fenêtres* : mêmes `webPreferences` pour toutes (isolation du
      contexte, bac à sable, pas d'intégration Node) ; `window.open` reste refusé.
      **Fichier → Nouvelle fenêtre** (Ctrl+Maj+N). Les actions de menu vont à la fenêtre
      du clic, sinon à celle qui a le focus, sinon à la dernière active.
    - *Un tableau = une fenêtre.* Refuser plutôt que synchroniser : y-indexeddb ne lit la
      base qu'à l'ouverture, et un tableau solo n'a aucun canal entre fenêtres — deux
      fenêtres auraient affiché des contenus qui divergent en silence ; sur un tableau
      partagé, le même utilisateur aurait compté deux fois (limite de participants, deux
      salles d'attente, deux veilles de rotation). Le processus principal est l'arbitre et
      affiche lui-même le dialogue (« Afficher cette fenêtre »). La réservation est rendue
      au retour à l'accueil, à la fermeture, au rechargement et au plantage de la page.
      « Rejoindre » avec le code d'un tableau déjà connu de ce poste sous un autre
      identifiant rouvre ce tableau (donc passe par la même garde) au lieu d'en créer une
      seconde copie locale. Suppression refusée si le tableau est ouvert ailleurs.
    - *État commun* : les stores persistés (réglages, registre, raccourcis, parcours
      guidé) se relisent sur l'événement `storage` d'une autre fenêtre, avec un filet au
      retour du focus ; modules, add-ons et Market sont relus sur un signal du processus
      principal.
    - *Réseau : échec fermé.* L'autorisation de contacter Internet exige l'accord de
      toutes les fenêtres qui se sont prononcées ; une fenêtre en « 100 % local »
      l'emporte. La voix d'une fenêtre fermée, ou dont la page a planté, ne compte plus.
    - *Recherches* : elles appartiennent à la fenêtre qui les a lancées (fermée → annulées) ;
      préparation de Python et installations d'add-on sont communes et diffusées.
    - *Fermeture* : fermer la dernière fenêtre quitte (cibles Windows et Linux). Un
      lancement reçu pendant l'arrêt (qui peut durer quelques secondes si un outil se
      termine) n'est pas perdu : l'application redémarre une fois arrêtée — sauf si une
      mise à jour téléchargée doit s'installer à la fermeture.
    - *Conséquence assumée* : on ne peut plus essayer la collaboration en lançant deux
      fois l'application sur le même compte (il faut deux postes, deux comptes, ou
      `COSINT_USER_DATA` en développement).
    - *Non vérifié à l'écran* : premier plan réel de la nouvelle fenêtre sous Windows,
      raccourci Ctrl+Maj+N, mise à jour automatique avec plusieurs fenêtres, application
      empaquetée. Un banc en fenêtres cachées a couvert le second lancement, la garde des
      tableaux et le partage du registre.

### §10 — Contre-vérification des résultats et fenêtre de résultats (`shared/addons/counterCheck.ts`, `main/addons.ts`, `lib/resultsView.ts`, `components/modules/results/ResultsDialog.tsx`)

65. **Les « trouvé » de Sherlock sont contre-vérifiés par Sherlock lui-même, sur un
    pseudonyme impossible.** Sherlock dit « trouvé » sur des sites dont la détection est
    cassée ; sans contrôle, beaucoup de lignes sont fausses.
    - *Principe* : après le premier passage, l'outil installé est relancé une fois,
      restreint par `--site=<nom>` aux sites qui ont répondu « trouvé », sur 12 lettres
      tirées au hasard (`node:crypto`). Le site « trouve » aussi ce pseudonyme → **douteux**
      (confiance 0,10) ; il ne le trouve pas → **confirmé** (0,80, pas 1 : un homonyme
      reste possible) ; tout le reste → **non vérifié** (0,50 inchangée). COSINT n'envoie
      aucune requête lui-même.
    - *Une réponse bloquée ne prouve rien*, dans aucun des deux passages : 401, 403, 407,
      408, 425, 429 et 5xx donnent « non vérifié », jamais « douteux » — un compte réel ne
      doit pas être déclassé parce que le site limite le débit. Au second passage, un
      « trouvé » servi sur une page d'erreur (404 compris) est lui aussi « non vérifié » :
      le site n'a pas servi au pseudonyme impossible la page servie au vrai. Seul signal
      gratuit gardé : un « trouvé » du premier passage sur une page « introuvable » (404,
      410…) est douteux d'office, sans requête de plus.
    - *Sécurité inchangée* : même exécution (même `runId`, même verrou « un add-on à la
      fois », même annulation) ; mode réseau **et consentement** revérifiés juste avant le
      second lancement ; les noms de site viennent de la sortie de l'outil, donc liste
      blanche stricte et un élément d'argv par site (`--site=<nom>`), sans interpréteur de
      commandes ; 150 sites et 2 minutes au plus. Annulée, hors délai ou en échec, l'étape
      n'emporte jamais les résultats du premier passage : ils sont livrés « non vérifiés ».
    - *Sur le tableau* : le verdict est porté par la ligne (`status`, absent des anciennes
      listes = non vérifié) et par le champ *Vérification* des fiches. Un résultat douteux
      n'est jamais créé en fiche de lui-même : il reste dans une liste, où l'utilisateur le
      juge. Une relance contre-vérifiée met à jour les lignes **et les fiches déjà créées
      par le même module** (étiquette `module:<slug>`, libellés reconnus dans les trois
      langues, même transaction) ; une relance sans verdict ne touche à rien ; une fiche de
      l'utilisateur n'est jamais modifiée.
    - *Coût annoncé* : une requête de plus par site revérifié, et une seconde fois les deux
      requêtes de Sherlock vers GitHub (version, liste d'exclusions). C'est écrit dans
      l'avis de consentement — dont la modification redemande le consentement une fois,
      règle existante. Désactivable par poste (fiche de l'add-on, actif par défaut).
    - *Écartés* : Maigret (son rapport ne distingue pas « introuvable » d'« erreur », et
      l'option de restriction par site n'a pas pu être vérifiée sur la version épinglée) ;
      des requêtes faites par COSINT lui-même (nouvelle surface réseau, hors consentement
      de l'outil) ; `--ignore-exclusions` pour éviter la requête vers
      raw.githubusercontent.com (davantage de faux positifs).
    - *Non vérifié* : aucune exécution réelle contre des sites ; les taux réels de
      confirmés, douteux et non vérifiés sont inconnus.

66. **La fenêtre de résultats est grande et a deux formats, Liste et Cartes.** Demande du
    propriétaire : la petite liste ne suffisait pas pour juger des dizaines de comptes.
    - *Formats* : presque toute la fenêtre (1500 × 1180 px au plus, marges qui rétrécissent
      sur un petit écran : décision 121), hauteur fixe. Bascule « Liste / Cartes »
      mémorisée par poste (`resultsView`, **Cartes** par défaut).
      Les deux formats partagent le même état et les mêmes fonctions (`lib/resultsView.ts`,
      pure) : recherche, tri, filtre, sélection, sortie, lecture seule du visiteur.
    - *Verdict partout* : pastille icône + texte + couleur (jamais la couleur seule),
      filtre par verdict proposé seulement si la liste en porte, tri par défaut « confirmés
      d'abord, douteux en dernier » — l'ordre de l'outil pour une liste sans verdict.
    - *Sélection* : « tout sélectionner » ne coche que les lignes affichées ; une sélection
      masquée par un filtre est annoncée plutôt que retirée. La sortie suit **l'ordre
      affiché** et, au-delà de 60 fiches, les lignes non sorties restent cochées : avec le
      tri par verdict, l'ordre de l'outil aurait sorti un mélange et laissé des confirmés.
    - *Pas de virtualisation* (aucune dépendance de plus) : 500 lignes au plus ; les cartes
      ont une hauteur fixe et `content-visibility: auto` ; la propriété est sans effet sur
      une ligne de tableau, elle n'y est donc pas posée. Le modèle d'affichage d'une ligne
      inchangée garde son identité d'un rendu à l'autre : une transaction d'un pair ne
      redessine pas les 500 lignes.
    - *Détails d'usage* : Échap efface d'abord la recherche ; la bascule de format garde la
      première ligne visible ; le message d'une vue vide dit si c'est la recherche ou le
      filtre qui écarte tout.
    - *Non vérifié à l'écran* : la fenêtre n'a été montée que sur un banc (Electron réel,
      contexte de tableau simulé), pas dans l'application ; clavier touche par touche,
      lecteur d'écran et contraste des pastilles n'ont pas été contrôlés. *Revu depuis :
      la fenêtre a été ouverte dans l'application lancée le 10/12/2026 (décision 132), sur
      la liste de la recherche de pseudo complète ; son pied a été contrôlé à 1920×1031,
      870×600, 760×480 et 680×430 (rien ne déborde, pas de défilement horizontal). Le
      clavier touche par touche, le lecteur d'écran et le contraste des pastilles restent
      non contrôlés.*

### §11 — Modules « universels » et avertissement adresse IP / VPN (`cosint/modules/username_sites/`, `cosint/modules/email_footprint/`, `cosint/modules/phone_parse/`, cinq modules de `cosint/market/`, `shared/opsecNotice.ts`, `store/opsecNotice.ts`, `components/modules/OpsecNoticeDialog.tsx`, `flow/useModuleRuns.ts`)

Demande du propriétaire : des recherches qui partent d'une seule valeur (pseudo, adresse
e-mail, numéro, nom) et un message de prévention sur l'adresse IP. Pas de montée de
version : tout entre dans la 2.0.0 non publiée. Le moteur compte désormais **15 modules
livrés** et le Market **15 modules facultatifs** (13 depuis les fusions : décision 126).
Guides : [`docs/MODULES.fr.md`](docs/MODULES.fr.md),
[`docs/MARKET.fr.md`](docs/MARKET.fr.md) ; contrat : `cosint/MODULE_SDK.md` ; licences des
données : [`THIRD_PARTY.md`](THIRD_PARTY.md).

67. **Un avertissement « adresse IP / VPN » avant toute recherche qui quitte le poste.**
    Décision du propriétaire : avant **toute** recherche en ligne, et non avant les seules
    recherches larges.
    - *Pourquoi toutes* : l'exposition se mesure par recherche, pas par module. « Tous les
      modules compatibles » sur un pseudo l'envoie à cinq services sans qu'aucun module,
      pris seul, soit une recherche large. Un drapeau par module ne le voit pas.
    - *Quand* : la première fois, puis au plus **une fois toutes les 12 heures**, pour
      toutes les fenêtres ensemble (l'heure de la dernière acceptation est un réglage
      persistant, partagé entre fenêtres). Une fenêtre vue plusieurs fois par jour est
      celle que l'on fait taire pour de bon. « Ne plus afficher » existe : le propriétaire
      a demandé un message de prévention, pas un verrou. La valeur enregistrée est un
      **numéro de version** du texte : si le texte change sur le fond, la fenêtre revient
      pour tout le monde. Rétablissement : Paramètres › Réseau.
    - *Qui la déclenche* : tout module qui n'est pas déclaré `offline`, et **toujours** un
      module personnel (créé ou importé), quoi que dise son manifeste : son auteur ne doit
      pas pouvoir éteindre l'avertissement en omettant une clé, en restant à 9 hôtes ou en
      écrivant `offline: true`. Les add-ons qui envoient des requêtes aussi (sept sur
      huit ; ExifTool n'envoie rien). Holehe garde sa propre confirmation, complétée de la
      même ligne : jamais deux fenêtres à la suite.
    - *Deux clés de manifeste* : `opsec_notice` (obligatoire à partir de 10 hôtes ; la
      notice légale doit alors contenir le mot « VPN » dans chaque langue) et `offline`
      (le contrôle refuse alors toute référence au client HTTP, règle A070). `phone_parse`
      et `disposable_email` sont `offline` : montrer l'avertissement sur un module qui
      n'envoie rien apprendrait à l'ignorer.
    - *Ce que dit le texte, et ce qu'il ne promet pas* : un VPN masque l'adresse IP, pas la
      valeur cherchée ; il faut un VPN qui couvre tout l'ordinateur, car le moteur Python
      est un processus séparé qu'une extension de navigateur ne protège pas.
    - *Dans le rendu, pas dans le processus principal* : c'est un avertissement, pas une
      frontière de sécurité. La frontière reste le mode « 100 % local », appliqué par le
      processus principal. Bouton par défaut et Échap : Annuler.
    - *Écartés* : un bandeau permanent, un message à chaque recherche, une pastille sur les
      résultats (la répétition apprend à cliquer sans lire) ; modifier la notice des
      add-ons (le consentement enregistré dépend de son texte : tous les consentements
      auraient été annulés — la ligne est ajoutée à côté, hors de l'empreinte).
    - *Non vérifié* : la fenêtre n'a pas été vue dans l'application lancée ; les textes
      polonais n'ont pas été relus par une personne dont c'est la langue.

68. **Aucune technique intrusive dans les modules natifs e-mail, téléphone et nom.** Un
    module livré ou du Market n'utilise jamais : un formulaire d'inscription, de connexion
    ou de mot de passe oublié ; la synchronisation de contacts d'une messagerie ; une sonde
    du serveur de messagerie de la cible (`RCPT TO`) ; un déguisement en navigateur, un
    cookie de session ou un contournement de protection ; la lecture de pages de résultats
    d'un moteur de recherche ; un site d'annuaire de personnes. Uniquement des requêtes GET
    sur des points d'accès de lecture documentés, sous l'identité fixe du moteur,
    `robots.txt` respecté, liste d'hôtes fermée.
    - *Conséquence assumée, à dire à l'utilisateur* : il n'existe pas de façon propre de
      demander à cent sites « avez-vous un compte pour cette adresse ? », ni de savoir
      à qui est un numéro, ni quels comptes de messagerie il porte. Les modules le disent
      au lieu de le simuler : `email_footprint` rend ce que le titulaire a publié
      lui-même, `phone_parse` un rapport sur la tranche de numéros, `person_name_search`
      des candidats.
    - *Où restent ces techniques* : dans les add-ons, outils tiers installés à la demande
      et signalés par leur niveau de risque (Holehe : intrusif).
    - *Abandonné pour cette raison* : le module `email_presence` de l'ancienne feuille de
      route du moteur (`cosint/COSINT_V2.md`), qui reposait sur les formulaires « mot de
      passe oublié », et son `person_search` (pages de moteurs de recherche, auteurs de
      commits, réseau à connexion).
    - *Écart constaté puis corrigé* : le client HTTP du moteur **renvoyait les cookies**
      qu'un site déposait pendant une recherche (39 requêtes sur 316 lors d'un essai réel
      du 2026-11-22). `cosint/core/http.py` ne retient plus aucun cookie (tests hors
      ligne) ; la phrase « aucun cookie » des notices est de nouveau exacte.

69. **Recherche de pseudo multi-sites : un module livré, des données sous une autre
    licence, une liste validée site par site.** `username_sites` est livré (et non proposé
    au Market) parce que la liste des hôtes contactables doit être figée à la publication :
    une mise à jour de cette liste par le Market serait une liste d'autorisation modifiée
    à distance, et les plafonds du Market (50 domaines) sont justement ce qui empêche un
    module tiers d'atteindre des centaines d'hôtes. Ils ne sont pas relevés.
    - *Données* : jeu de données WhatsMyName, **sous licence Creative Commons
      Attribution-ShareAlike 4.0** — et non sous la licence du code, comme l'écrivaient à
      tort trois documents du dépôt, corrigés. Le fichier est livré **octet pour octet**,
      épinglé par son empreinte, avec le texte de la licence et l'attribution ; la
      sélection (`overrides.json`), la liste d'hôtes générée du manifeste et `SITES.md`
      sont publiés sous la même licence ; le code du module ne contient aucune chaîne
      tirée des données (vérifié par un test). Lecture attentive de la licence, pas un
      avis juridique. Le dépôt d'origine est archivé : la liste vieillira, et une seconde
      source (Maigret) est envisagée pour plus tard.
    - *Sélection* : jamais les catégories adultes, rencontres, santé, politique, ni les
      sites qui révèlent une orientation ou un bord politique malgré une autre catégorie ;
      jamais un point d'entrée d'inscription (« ce nom est-il libre ? ») ; jamais un site
      qui exige un déguisement en navigateur, un cookie, un formulaire ou une protection à
      contourner.
    - *Validation réelle (accord du propriétaire)* : le 2026-11-22, 409 sites candidats
      interrogés une fois, 1 311 requêtes (plafond convenu : 1 900), 4 au plus par hôte,
      sous l'identité du moteur. **158 sites retenus** (seuil de publication : 150), puis
      **151** après la relecture finale (point 75). Les
      autres sont écartés avec leur raison : 77 interdits par `robots.txt`, 65 dont le
      compte d'exemple n'est pas reconnu, 46 dont la réponse à un nom au hasard n'est pas
      nette, 33 dont le `robots.txt` ne donne pas de réponse définie, 24 bloqués, 6 en
      erreur. La lecture « un par un » des noms de sites pour écarter les sites sensibles
      a d'abord été faite par un agent, pas par une personne. Le propriétaire l'a refaite
      le 2026-12-09 (relecture de `SITES.md`) : DonationPay, déjà écarté depuis le 22/11,
      le reste, et la liste reste à 151 sites (décision 127). La marge au-dessus du seuil
      n'est que d'**un** site : avec deux retraits de plus, la liste passe sous 150 et le
      module ne doit plus être livré ; un test le vérifie.
    - *Détection* : deux signaux (statut **et** texte), jamais le statut seul ;
      contre-vérification de chaque « trouvé » avec un nom tiré au hasard ; un site qui
      dit oui à tout est écarté. Confiance plafonnée à 0,70 : le nombre dit « un compte de
      ce nom existe sur ce site », jamais « c'est la même personne ».
    - *Lancement* : uniquement sur demande explicite, une recherche à la fois pour toute
      l'application (borne tenue par le processus principal, toutes fenêtres confondues),
      confirmation au-delà de 5 fiches. Dans « Tous les modules compatibles », il aurait
      fait passer chaque recherche sur un pseudo de quelques secondes à plusieurs
      centaines de requêtes, et une sélection de 20 fiches à 20 balayages.
    - *Budget* : aucun budget du moteur n'est relevé. Le module cesse de démarrer des
      sites à 48 s et d'attendre à 54 s, et rend ses résultats au fur et à mesure (le
      moteur ne garde que ce qui a déjà été rendu). Mesuré le 2026-11-22 sur deux
      recherches réelles par la ligne de commande : 8 s et 18 s pour les 158 sites d'alors, rien de
      coupé ; 0 résultat sur un nom inventé, 8 sur un mot courant.
    - *Ligne de synthèse* : une ligne datée par recherche sur la fiche de départ, sans
      mention de licence (elle serait recopiée dans chaque tableau et chaque export).
      Neuf comptes sur 60 sites atteints ne valent pas neuf comptes sur 151.
    - *Non vérifié* : rien n'a été lancé depuis l'application elle-même ; le plafond de
      150 résultats et les délais n'ont pas été atteints en conditions réelles ;
      `detect-secrets` n'était pas installé lors du contrôle du module. *Revu depuis :
      une recherche complète a été lancée depuis l'application le 10/12/2026 (décision
      132) ; elle n'a atteint ni le plafond de 150 résultats ni les délais du module.*

70. **E-mail : un module de l'empreinte publiée, et la recherche GitHub par adresse
    précisée.** `email_footprint` (livré, 4 hôtes, 5 requêtes au plus) ne rend que ce
    qu'aucun autre module ne donne : avatar Libravatar (seule l'empreinte de l'adresse
    part, redirection non suivie), clé du serveur Mailvelope (affichée seulement si une
    identité **vérifiée** porte exactement l'adresse cherchée, et le nom n'est repris que
    d'une telle identité : décision 127), profil GitHub, type d'adresse (hors
    ligne). Le « pseudo possible » est une ligne de texte, jamais une fiche : une
    déduction dessinée comme une fiche ressemblerait à un constat.
    - *Précision du point 56* : le module `github_email_search` écarté alors était la
      recherche par **auteur de commit** — elle relie une adresse à un compte que son
      titulaire n'a pas présentés ensemble, une adresse que l'on laisse fuir sans le
      vouloir. Elle reste refusée. Ce que garde `email_footprint` est autre chose : la
      recherche d'un **profil public** qui affiche lui-même cette adresse, et uniquement
      avec un **second appel** qui relit la même adresse sur le profil. Sans cette
      confirmation, rien n'est affiché (« non confirmé, non affiché »).
    - *Écartés* : Gravatar, keys.openpgp.org, MX/SPF/DMARC, liste des jetables (déjà
      donnés par d'autres modules) ; recherche de clé chez les fournisseurs de messagerie
      (c'est un test d'existence de compte) ; services de fuites par adresse (clé, ou
      adresse en clair confiée à un courtier) ; toute sonde SMTP.
    - *Non vérifié* : aucun résultat positif n'a été observé sur le réseau réel (un essai
      du 2026-11-22 a utilisé une adresse synthétique) ; la condition de publication
      « un résultat réel par source vu par un mainteneur » **reste ouverte**. La politique
      de confidentialité de Mailvelope n'a pas été lue. *Revu depuis : un essai réel du
      10/12/2026 (décision 132) a joint les quatre sources sans blocage ni erreur, et n'a
      rien trouvé de public pour l'adresse essayée. Le propriétaire a jugé que « rien de
      public » est un vrai résultat. Un résultat positif reste à voir : une adresse qui a
      un avatar Libravatar ou une clé publiée confirmerait la lecture d'un « trouvé ».*
      *Revu : source Mailvelope retirée le 13/12/2026, voir n°145 ; 3 sources et 4 requêtes
      au plus. Ce point est clos pour Mailvelope, il reste ouvert pour Libravatar et GitHub.*

71. **Téléphone : deux pièces, la principale reste hors ligne.** `phone_parse` 1.1.0 garde
    sa garantie « rien ne quitte le poste » pour tous les pays et gagne le plan de
    numérotation français (données ARCEP embarquées, Licence Ouverte 1.0 ; le nom d'un
    attributaire personne physique n'est pas redistribué). Toute mention d'opérateur dit
    « attributaire d'origine de la tranche », jamais « opérateur de ce numéro » : aucune
    source ne voit la portabilité. Les neuf champs existants gardent leur nom.
    `phone_complaints_us` est un module du Market séparé (un hôte, numéros écrits avec
    `+1` seulement, confiance au plus 0,50) : y mêler un appel réseau aurait fait perdre
    la garantie hors ligne pour tous les numéros.
    - *Écartés* : présence sur WhatsApp, Telegram, Signal et consorts (compte requis,
      synchronisation de contacts, contraire à leurs conditions) ; annuaires inversés
      communautaires ; pages de résultats de moteurs de recherche. Les tranches réservées
      à la fiction ne sont pas signalées : les textes des régulateurs n'ont pas été lus.

72. **Nom d'une personne : des candidats, jamais une identification.**
    `person_name_search` est un module du **Market** (une recherche de personnes doit
    être choisie et sa notice lue), lancé uniquement sur demande explicite.
    - *Un nom n'est pas un identifiant* : chaque source rend des homonymes. Un seul
      résultat par candidat (`person_candidate`), **toujours** dans une fiche de résultats
      à part, dès le premier ; rien n'est écrit sur la fiche de la personne hormis la
      ligne de synthèse. Les champs qui créeraient des fiches reliées à la personne (nom,
      profil, entreprise, lieu…) ne sont jamais émis. Au-delà de 25 homonymes dans une
      source : le nombre, pas la liste. Confiance au plus 0,35 ; elle dit « une fiche à
      ce nom existe à la source ».
    - *Une ligne unique par fiche* : chaque ligne se termine par la source et le numéro de
      la fiche (« … · fichier d'autorité (IdRef 00000003X) »). Le tableau range les lignes
      par leur texte ; sans ce numéro, plusieurs homonymes d'un même fichier avaient le
      même texte et il n'en restait qu'une ligne, sans message (point 75).
    - *Bluesky et Mastodon* (décision du propriétaire) : listés comme candidats, les
      comptes qui ont demandé à ne pas être trouvés étant écartés. GitHub est retiré : sa
      recherche ne rend pas le nom, le filtre d'homonymie ne peut donc pas s'appliquer.
      *Revu depuis : mastodon.social est retiré aussi (décision 127) ; Bluesky reste.*
    - *Jamais lus ni émis* : dates de naissance, nationalité, famille, adresses,
      entrepreneurs individuels ; sanctions, justice, élus (rejetés comme sources).
    - *Risque résiduel accepté* : sortir une ligne sur le tableau crée une fiche reliée à
      la personne. Le nom du module garde le mot « candidats » dans chaque langue, et
      c'est le libellé du lien ; ensuite, la fiche est la décision de l'utilisateur.
    - *Constaté le 2026-11-22* (deux recherches réelles) : huit sources sur neuf
      répondent ; IdRef a échoué les deux fois à cause d'un défaut du client HTTP du moteur
      (connexion réutilisée après l'attente demandée par la source), corrigé depuis mais
      non réessayé sur le réseau réel ;
      mastodon.social n'a rendu aucun candidat alors que le nom lui est envoyé. La
      question, restée ouverte, est tranchée : la source est retirée (décision 127).

73. **Trois modules du Market sans donnée de personne.** `ip_network_report` (origine
    BGP, plages officielles de cinq fournisseurs livrées et datées, sortie Tor comparée
    sur le poste), `domain_footprint` (sous-domaines des certificats, locataire Microsoft
    365, liste HSTS, copies archivées ; les serveurs du domaine ne sont jamais contactés)
    et `company_registries` (Norvège, Finlande, Tchéquie, Pologne ; un numéro ne part
    qu'au registre de son pays, et seulement s'il porte le préfixe de ce pays — `NO` (ou
    `MVA` après le numéro), `FI`, `CZ`/`IČO`, `KRS`, `PL`/`NIP` ; un numéro sans préfixe n'est envoyé nulle
    part : décision 117). Chacun dit dans sa notice ce qu'il ajoute aux modules
    existants et ne réémet aucun de leurs résultats.
    - *Écartés* : crt.sh (son `robots.txt` l'interdit), Shodan InternetDB (clause non
      commerciale), listes de blocage compilées (licences mêlées), fichiers trop gros
      pour être livrés.
    - *Non vérifié* : ces trois modules n'ont **jamais été lancés sur le réseau réel** ;
      les conditions de plusieurs de leurs sources n'ont pas été lues (chaque `LEGAL.md`
      et chaque notice le dit) ; les conditions de réutilisation des pages de plages
      d'adresses non plus. *Revu depuis : les trois ont été lancés sur le réseau réel le
      10/12/2026 et ont donné des résultats (décision 132). Les conditions de plusieurs de
      leurs sources restent non lues : ils gardent le statut « à cocher vous-même »
      (décision 128).*

74. **Changements du moteur, tous des resserrements ou des options à défaut inchangé.**
    Verrou `robots.txt` par origine (au lieu d'un verrou global tenu pendant la lecture) ;
    `follow_redirects=False` et `max_bytes` sur `get` / `head` ; compteurs protégés ;
    `probe.canary_miss` ; `manifest.yaml` et `data/` dans l'empreinte d'arbre ;
    `scope.domains` limité aux noms d'hôte nus ; `domains_total` dans le contrat. Rien
    n'est relâché : ni le budget de 60 s par module, ni les plafonds du Market, ni
    l'identité fixe du moteur, ni le respect de `robots.txt`.
    - *Limite connue, inchangée* : la politique `robots.txt` du moteur reste permissive en
      cas d'échec (fichier injoignable, erreur, redirection hors liste = « pas de
      règles »). C'est pourquoi la validation de `username_sites` n'a gardé que les sites
      dont le `robots.txt` donne une réponse définie sur l'hôte lui-même.
    - *Contrat des modules* : un `ThreadPoolExecutor` est admis dans un module (le
      contrôle l'acceptait déjà ; le texte du contrat disait le contraire et a été
      aligné).

75. **Relecture finale des modules universels (2026-11-22, aucune requête envoyée).**
    Trois relectures contradictoires (légalité et vie privée, rappel « adresse IP / VPN »,
    exactitude) ont donné douze constats ; ce qui en a été retenu :
    - *Homonymes perdus* (grave) : dans la recherche par nom, plusieurs personnes du même
      nom ne faisaient qu'une ligne, les autres disparaissaient sans message. Le module
      rend désormais un texte unique par fiche (source et numéro en fin de ligne) ; côté
      tableau, une ligne qui ne peut pas être rangée parce qu'une autre fiche porte le
      même texte est comptée « ignorée » au lieu d'être perdue en silence.
    - *Une seule recherche « à demande explicite » à la fois* : la borne ne valait que par
      fenêtre (chaque fenêtre a sa propre file). Elle est maintenant tenue par le
      processus principal, pour toute l'application ; la fenêtre qui attend réessaie.
    - *Holehe (intrusif)* n'a pas le rappel de la fenêtre, seulement sa confirmation
      native. Sa case « ne plus demander pendant cette session » ne vaut plus que
      12 heures (règle du propriétaire : au plus une fois toutes les 12 heures), et la
      confirmation dit elle-même qu'il faut un VPN qui couvre tout l'ordinateur et qu'un
      VPN masque l'adresse IP, pas la valeur recherchée.
    - *`email_footprint`* : la question DNS posée à Google partait sans désactiver
      « EDNS Client Subnet » ; les serveurs de noms du domaine cherché (souvent ceux de la
      personne) recevaient une partie de l'adresse IP du poste. Corrigé
      (`edns_client_subnet=0.0.0.0/0`), et dit dans la notice légale du module. Le même
      défaut existait dans quatre modules plus anciens qui passent par `dns.google`
      (`dns_records`, lancé par « Tous les modules compatibles » sur chaque fiche domaine ou e-mail,
      `dns_extra_records`, absorbé depuis par `dns_records` (décision 126), `ipwhois_geo`,
      `rdap_ip`) : corrigé de la même façon.
    - *`username_sites`* : sept entrées retirées de la liste (158 → 151, seuil 150) — une
      recherche plein texte, une collection de boutique, un jeton, une communauté désignée
      par son numéro, la page de don d'un fonds (écartée comme sensible), un site tiers de
      suivi, et une adresse portant un identifiant d'application (la règle S16 couvre
      maintenant le paramètre `app=`). La contre-vérification ne peut pas voir ces cas :
      un test les refuse par la forme de leur adresse.
    - *`company_registries`* : forme juridique tchèque absente ou illisible = personne
      physique, donc pas d'adresse (échec fermé, comme pour la Finlande) ; même règle pour
      la Norvège.
    - *Textes corrigés* : « rien n'est écrit sur la fiche de la personne » (il y a une
      ligne datée de synthèse) et « réunis dans une fiche de résultats » (seulement
      au-delà de 6 comptes).
    - *Laissé ouvert* : `person_name_search` envoie deux requêtes coup sur coup à theses.fr
      et à IdRef malgré leur `Crawl-delay` (il faudrait que le moteur donne au module le
      `robots.txt` qu'il a déjà lu) ; les conditions de réutilisation des cinq fichiers de
      plages d'adresses de `ip_network_report` n'ont pas été lues ; `email_footprint` est
      livré sans qu'un résultat réel ait été vu (*revu depuis : essai réel du 10/12/2026,
      décision 132*) ; la validation du 2026-11-22 a renvoyé
      des cookies aux sites (corrigé depuis, c'est arrivé).
    - *Non vérifié* : rien n'a été lancé dans l'application ni sur le réseau pour cette
      relecture ; les codes tchèques 424 et 425 sont cités de mémoire.

### §12 — Aperçu des profils, photos et formats d'image (`cosint/modules/username_sites/` 1.1.0, `cosint/core/module_base.py`, `shared/profilePreview.ts`, `shared/profilePhotos.ts`, `main/profilePhotos*.ts`, `lib/resultListModel.ts`, `lib/moduleResults.ts`, `lib/resultLists.ts`, `lib/resultsView.ts`, `lib/entityImages.ts`, `lib/entityNodeLayout.ts`, `flow/applyProfilePhotos.ts`, `flow/EntityImageMenu.tsx`, `components/modules/results/`, `components/common/Modal.tsx`)

Demande du propriétaire : des résultats « soignés, pas bâclés » — la fenêtre et la fiche de
résultats des maquettes, la photo et le nom des profils trouvés, plus de pourcentage de
confiance, et trois façons d'afficher une image sur une fiche. Pas de montée de version :
tout entre dans la 2.0.0 non publiée (format `.trace` v7 et liste de résultats `v: 1`
inchangés, champs nouveaux facultatifs). Aucune recherche réelle n'a été lancée pour ce
travail : pages, rapports et images sont inventés.

76. **L'aperçu est lu dans la page déjà téléchargée, jamais par une requête de plus (D1).**
    `username_sites` lisait déjà la page de profil (et celle d'un pseudo inventé, la
    contre-vérification) et jetait le corps. Il relève maintenant, dans l'en-tête (128 Kio
    au plus, jusqu'à `</head>`, commentaires et scripts sautés), les balises `og:`,
    `twitter:`, `<title>` et `description` : nom affiché (80), présentation (300),
    adresse de la photo (500).
    - *Pourquoi pas plus* : une requête de plus par site doublerait le trafic vers 151
      sites depuis l'adresse IP de l'utilisateur ; un test compare la liste exacte des
      requêtes avec et sans lecture de l'aperçu.
    - *Valeurs génériques* : la page du pseudo inventé sert de témoin (une valeur identique
      est celle du site) ; sont aussi écartés le nom du site seul et un nom égal au pseudo
      (aussi tel que le site l'écrit après avoir retiré des caractères) ; « Nom on Site »
      devient « Nom ». Le premier libellé d'hôte (« community », « linux »…) n'écarte
      qu'une valeur égale, jamais un nom qui le contient.
    - *Seulement la page de profil* : un tiers des sites vérifient un compte par une
      adresse d'API (F5) ; ils ne donnent jamais d'aperçu.
    - *Mêmes règles de nettoyage des deux côtés* (Python et `shared/profilePreview.ts`,
      vecteurs communs) ; le TypeScript re-nettoie tout et reste le dernier filtre.

77. **Un verdict par résultat dans le SDK, pas une déduction depuis la confiance (F2).**
    `Finding.verification` (`confirmed` / `doubtful` / `unchecked`, facultatif) est
    validé, écrit dans le rapport seulement quand il n'est pas vide (les autres modules
    gardent exactement leurs clés), et `api_version` reste 1.0.0. `username_sites` met
    `confirmed` ou `unchecked` sur chaque compte trouvé : un compte non confirmé n'est pas
    « contredit », donc pas `doubtful` (décision 1).

78. **Les aperçus passent après la synthèse et ont leur propre budget (F4).** Le module
    émet d'abord les comptes, puis la ligne datée, puis les aperçus. Le rendu ne compte
    plus les aperçus dans la limite de 500 résultats par recherche : 3 au plus par compte
    gardé, 900 par recherche, comptés à part (`previewTruncated`). Un aperçu ne prend donc
    jamais la place d'un compte, et l'avis « résultats non transmis » ne parle que des
    comptes. Limite : le plafond de 1 000 résultats du moteur Python ne distingue pas les
    aperçus (751 au plus pour `username_sites`, donc jamais atteint).

79. **Plus de pourcentage de confiance à l'écran (D7).** La confiance reste dans les
    données et ne sert qu'au tri. Les fiches, la fenêtre et la fiche de résultats
    affichent « Confirmé » ou « À vérifier » (douteux et non vérifié réunis). Un champ
    « État » remplace « Vérification » et « Confiance » sur les fiches créées ; les
    anciennes fiches gardent leurs champs, et leur ancien verdict est reconnu dans toutes
    les langues : une relance ne réécrit le champ que si la pastille change.
    - *Pourquoi* : 45 %, 55 % ou 70 % ne disaient rien de plus que « la deuxième
      vérification a confirmé ou non », et laissaient croire à une mesure.

80. **Une seule fiche de compte pour la recherche directe et la sortie d'une ligne (D6),
    reconnue par son lien (F7).** Titre = nom affiché, sinon « Site — @pseudo » ; champs
    Plateforme, Pseudo, Lien, Bio, État, chacun seulement s'il a une valeur ; ni Source
    ni Confiance.
    - *Identité* : le titre d'une fiche n'est plus son adresse, donc la déduplication
      (type + titre) aurait recréé la fiche à chaque relance. Un second index, par le
      champ « Lien » (ou la « Source » d'une ancienne fiche), sert partout où les entités
      sont indexées ; la première fiche qui réclame une clé la garde (Lien, puis titres,
      puis Source), pour qu'un nom affiché qui imite une adresse ne prenne pas l'identité
      d'un autre profil. Limite : une fiche dont le Lien a été changé ou supprimé n'est
      plus reconnue.
    - *Rendu* : sans aperçu, la grille d'une fiche « Reddit — @god » ne montre que Lien et
      État (maquette, carte 5) ; Plateforme et Pseudo, qui redisent le titre, restent dans
      le panneau Détails.

81. **Les photos sont téléchargées par le processus principal et décodées dans la fenêtre
    isolée (D2, décision 8).** Le processus principal ne télécharge que des **octets**,
    seulement pour les adresses du rapport qu'il a lu lui-même pour cette recherche et
    cette fenêtre, avec toutes les gardes (https, adresses publiques à chaque réponse DNS,
    à la connexion et à chaque redirection, 5 s, 512 Kio, 4 à la fois, 80 par recherche,
    types et dimensions vérifiés sur les octets, identité honnête, aucun cookie). La
    fenêtre, isolée, décode (`createImageBitmap`), recadre et réencode avant de ranger le
    résultat dans le fichier du tableau.
    - *Pourquoi pas `nativeImage` dans le processus principal* : décoder une image tierce
      hors du bac à sable ajoutait une surface d'attaque, et `nativeImage` ne lit ni WebP,
      ni GIF, ni AVIF (F6). Le décodage dans la fenêtre couvre les cinq formats et reste
      dans le bac à sable ; la politique de sécurité du contenu ne change pas.
    - *Même choix des deux côtés* : le processus principal garde jusqu'à 300 adresses
      candidates et télécharge les 80 premières **dans l'ordre demandé** par la fenêtre
      (comptes confirmés d'abord). Deux plafonds indépendants à 80 choisissaient des
      photos différentes quand une relance en avait plus de 80 à chercher (relecture
      finale, L8).
    - *Connexion directe* : client `https` de Node, pas la session Chromium (ni cookie du
      navigateur, ni proxy système) : à travers un proxy, la vérification DNS n'aurait
      plus de sens. Seul un VPN qui couvre tout l'ordinateur cache l'adresse ; les add-ons,
      eux, héritent de `HTTP(S)_PROXY`, et Sherlock peut lire le proxy de Windows.
    - *Images génériques* : une courte liste documentée (avatar par défaut de X/Twitter,
      image « invité » de Pastebin, « noavatar », « blank profile », « placeholder »),
      partagée par le parseur Maigret, le graphe et les candidats du processus principal :
      une telle image n'est ni un aperçu ni un téléchargement (relecture finale, M2).

82. **Un réglage pour couper les photos (décision 9), et l'avertissement IP qui en parle.**
    « Télécharger les photos de profil trouvées » (Paramètres › Réseau), activé par
    défaut, commun aux fenêtres ; décoché, aucune requête de photo, et le décocher pendant
    un téléchargement l'arrête. La ligne `modules.opsec.line`, vérifiée mot pour mot par
    les tests (F11), n'est pas touchée : un paragraphe de plus (`modules.opsec.photos`)
    dit d'où viennent les photos (l'adresse donnée par chaque page de profil, souvent un
    autre serveur que le site) et nomme le réglage.
    - *Écart à la décision 9, confirmé par le responsable* : ce paragraphe n'est affiché
      que si le réglage est activé — décoché, la phrase « COSINT les télécharge » serait
      fausse. Conséquence acceptée : quelqu'un qui accepte l'avertissement réglage décoché,
      puis le coche avant la fin de la recherche, reçoit des photos sans avoir lu ce
      paragraphe.
    - `OPSEC_NOTICE_VERSION` n'a pas été augmenté : la 2.0 n'est pas publiée, personne n'a
      encore accepté l'ancien texte. *Revu depuis : le texte est en version 2 (phrase sur
      le User-Agent) ; le rappel revient chez qui avait coché « Ne plus afficher cet
      avertissement ».*
    - La notice de consentement de l'add-on Maigret n'a pas été modifiée (le consentement
      enregistré dépend de son texte) : c'est l'avertissement IP qui parle des photos.

83. **Les photos sont une étape d'annulation à part.** La spécification prévoyait une
    écriture non annulable (comme `migrateInlineImages`). Avec elle, une relance qui
    mettait à jour une fiche de résultats ne pouvait plus être annulée jusqu'à la liste
    d'avant (Yjs ne restaure pas une valeur réécrite hors de l'historique). Le premier
    Ctrl+Z retire donc les photos, le suivant la recherche. Limites dites : une recherche
    annulée puis rétablie avant l'arrivée des photos n'en reçoit pas ; des photos qui
    arrivent après une autre modification passent avant elle dans l'historique et effacent
    le « rétablir » en attente. Les octets téléchargés ne sont jamais supprimés du fichier
    du tableau (aucun nettoyage, même après un retrait ou une annulation) ; un export
    `.trace` ne garde que les fichiers encore utilisés.

84. **La liste porte les champs d'aperçu, bornés pour tenir dans un seul message (F8).**
    Nom 80, présentation 300, adresse 500 ; l'adresse disparaît dès qu'une photo est
    rangée ; une ligne qui ne tient plus dans le budget de 262 144 caractères perd d'abord
    sa présentation et son adresse, puis son nom, avant d'être comptée « non conservée ».
    Les photos des lignes voyagent dans les exports `.trace` (`resultFiles`, empreinte et
    signature d'image vérifiées à l'import) et dans le presse-papiers après les autres
    images. Une liste écrite avant ce travail se relit à l'identique.

85. **Une seule écoute du magasin de fichiers par fenêtre (F12).** Pour 500 lignes et
    80 photos, un `useFile` par ligne aurait installé 500 observateurs relisant tous les
    fichiers à chaque morceau reçu. `useFileDataUrls` installe un seul observateur et ne
    relit que les fichiers nommés par l'évènement.

86. **La fenêtre et la fiche de résultats suivent les maquettes (D4, D5).** Bande
    « Synthèse » (photos, noms affichés), filtre État, puces de catégories, « Trier par »
    Catégorie / Site / État, Cartes / Liste (jamais « Tableau », qui désigne le tableau
    d'enquête : décision 6), cartes de 300 px au moins, pied « Tout sélectionner » /
    « Sortir la sélection sur le tableau ». La case d'une ligne ne fait que sélectionner :
    la sortie passe toujours par le bouton du pied (décision 5 retenue sous la forme
    « pied seulement ») ; son nom accessible le dit (« Sélectionner pour sortir sur le
    tableau — {site} »). La fiche de résultats du tableau (340 px) montre jusqu'à 7 photos,
    les comptes confirmés et à vérifier et les 5 catégories les plus fréquentes ; sa
    hauteur est calculée d'après sa liste, pour que le placement ne la fasse pas
    chevaucher.
    - *Écarts aux textes de la spécification* : sans ligne de synthèse, le sous-titre dit
      « {n} sur le tableau » (et « {n} lignes » sans graine) ; une liste dont aucun site
      ne donne d'aperçu (Sherlock, liste ancienne) n'affiche pas « Le site ne donne pas
      d'aperçu du profil » sur chaque carte ; une ligne qui n'a qu'une photo (adresse en
      attente ou bannière) compte comme ayant un aperçu ; le tri par défaut d'une liste
      sans catégorie ni verdict est « Site » ; graine supprimée → l'ancien titre de la
      fiche ; les autres champs d'une ligne Maigret restent visibles sur une ligne
      discrète ; le bouton de l'avis de sélection masquée s'appelle « Effacer la
      sélection ».

87. **La synthèse datée ne s'empile plus sur la fiche de départ.** Chaque relance ajoutait
    un champ anglais « Lookup summary » de plus (la valeur datée ne se répète jamais).
    Quand les résultats d'un module vont dans une fiche de résultats, la synthèse vit dans
    la liste (en-tête de la fenêtre) et rien n'est écrit sur la graine — `person_name_search`
    n'écrit donc plus rien sur la fiche de la personne, sauf quand il ne trouve aucun
    candidat. Sinon, un seul champ par module, « Synthèse — {module} » (traduit, reconnu
    dans toutes les langues), est mis à jour. Les anciens champs restent. Limite : la ligne
    elle-même est écrite par le module, en français (décision 7).

88. **Trois formats d'image sur une fiche (D8).** Photo de profil (ronde, à la place de
    l'icône), bannière (bandeau en haut), image dans la fiche (comme avant), choisis par
    « Afficher comme » dans le menu de l'image (nœud ou panneau Détails), une photo de
    profil et une bannière au plus. Le mode est une clé facultative de l'image (`display`),
    jamais écrite pour « dans la fiche ». Un pair resté en v1.9.2 ignore la clé et la perd
    quand il modifie la galerie (F17, dit, pas empêché). La hauteur estimée d'une fiche
    suit les mêmes règles que son rendu ; une fiche posée avant l'arrivée de sa photo
    réserve la place d'une bannière, et « Ranger » estime aussi les fiches jamais
    affichées.

89. **Clavier et contraste.** La modale générique garde la tabulation dans la fenêtre, est
    déclarée modale et rend le focus à l'élément qui l'a ouverte (toutes les fenêtres en
    profitent) ; la visionneuse d'images aussi. Les petits textes ajoutés (pastilles
    d'état, avis d'erreur de transfert) atteignent 4,5:1 dans les deux thèmes grâce à des
    teintes « fortes » du thème clair (`--success-strong`, `--warn-strong`,
    `--danger-strong`), sans changer le thème sombre.

90. **Non vérifié** : aucune page réelle, aucun téléchargement réel, aucun décodage
    Chromium réel (WebP, AVIF, GIF) ; la fenêtre n'a été vue qu'en rendu statique, pas dans
    l'application lancée ; la part des sites qui donnent un aperçu, celle des photos qui
    sont des logos et le bon plafond de photos restent à mesurer ; les textes polonais
    n'ont pas été relus par une personne dont c'est la langue. *Revu depuis : une
    recherche de pseudo complète a été lancée depuis l'application le 10/12/2026
    (décision 132) : de vraies pages ont été lues (156 sites ou services contactés), 2
    photos de profil ont été trouvées, et la fenêtre des résultats a été ouverte dans
    l'application lancée. Le téléchargement et le décodage Chromium d'une photo réelle
    (WebP, AVIF, GIF) n'ont pas été vérifiés ; la part des sites qui donnent un aperçu,
    celle des photos qui sont des logos et le bon plafond de photos restent à mesurer (un
    seul pseudo, qui a peu de comptes). Les textes polonais restent non relus.*

### §13 — Rangement automatique « Ranger ▾ » (`lib/autoLayout.ts`, `lib/arrange/`, `flow/useAutoArrange.ts`, `flow/arrangeRun.ts`, `components/board/ArrangeMenu.tsx`, `components/board/ArrangeConfirmDialog.tsx`, `store/arrangePrefs.ts`, `lib/tutorialParams.ts`, `shared/arrangeModes.ts`, `main/menu.ts`)

Demande du propriétaire : la baguette devient un bouton « Ranger ▾ ». Un clic lance
toujours le mode « Intelligent » : les éléments reliés forment des arbres compacts,
lisibles à l'écran, et les éléments sans lien (fichiers, notes, images) sont enfin rangés
à côté, par famille et dans l'ordre où ils ont été mis sur le tableau. Le menu propose
aussi : par liens, par type et famille de fichier, par date de mise sur le tableau
(colonnes par jour, semaine ou mois), en grille. Un seul Ctrl+Z annule tout. Sur tout le
tableau, une confirmation est demandée avant de déplacer les éléments sans lien. Pas de
montée de version : tout entre dans la 2.0.0 non publiée. Format `.trace` v7, `types.ts`,
`sync/model.ts`, `lib/serialization.ts` et réglages (version 11) inchangés ; aucune
dépendance ajoutée. `sync/boardOps.ts` n'a changé qu'avec la décision 111 (écriture de la
taille des zones agrandies). Guides : [`GUIDE.fr.md`](GUIDE.fr.md)
(« Nouveautés v2.0 ») et [`docs/MODULES.fr.md`](docs/MODULES.fr.md) §7. Le §21 complète
ce menu : deux modes de plus (« Par date de l'événement » et « Désencombrer ») et
l'aperçu avant d'appliquer.

91. **Règle d'arbitrage : les mots du propriétaire priment.** Une option absente de sa
    liste est retirée si elle les contredit ou crée un défaut constaté ; elle est gardée au
    plus simple si elle n'est que le miroir d'un point demandé.
    - *Retirée* : la case « Inclure les éléments sans lien ». Décochée, un clic ne rangeait
      plus les éléments sans lien, contraire à « un clic lance toujours Intelligent… les
      éléments sans lien sont enfin rangés ». La confirmation suffit comme garde-fou.
    - *Retiré* : le réglage « Sens des arbres » (haut → bas ou gauche → droite). Absent de
      la demande, et réglé par poste sur un tableau partagé : deux éditeurs réglés
      différemment retourneraient chacun la disposition de l'autre. Les arbres vont
      toujours de haut en bas.
    - *Gardés* : la tranche jour / semaine / mois (mots du propriétaire), avec « Auto » par
      défaut (petit ajout, question posée) ; le sous-menu natif « Affichage › Ranger ▸ » et
      le clic droit « Ranger la sélection ▸ », miroirs des cinq modes (sept depuis la
      décision 135).
    - *Hors périmètre, rien construit* : « autour d'un élément », par statut, source ou
      auteur, animation, lecture du sens des liens ou du type de relation, zones titrées
      créées par le rangement. *La date de l'événement, « désencombrer » et l'aperçu avant
      d'appliquer figuraient aussi sur cette liste. Le propriétaire les a ajoutés à la 2.0
      le 09/12 (D2 c) : décisions 135 à 139.*

92. **Racine = l'élément le plus central, pas le plus connecté.** Plus petite excentricité
    parmi les 8 éléments de plus fort degré et le centre du plus long chemin (double
    parcours en largeur, voisins visités par rang). *Pourquoi* : sur le tableau d'enquête
    type (84 éléments), chaque pseudo a le degré 10 et la personne le degré 4 ; avec « plus
    fort degré », la personne devenait l'enfant d'un pseudo (boîte de 6 246 × 4 160 px).
    Avec la règle retenue, la personne est en haut.

93. **Arbre compact, choisi par le « zoom d'ajustement ».** Quand un arbre serait trop
    large, les enfants d'un nœud passent sur plusieurs rangées ; les feuilles nombreuses
    restent en gerbe. Le facteur de repli est choisi parmi 8 valeurs
    (`COMPACT_CANDIDATES`) : celle qui fait tenir l'arbre avec le plus grand zoom dans un
    écran de référence de 1 600 × 900 px, avec un rapport largeur / hauteur ≤ 3:1 dès 30
    éléments. Un petit arbre classique qui tient n'est pas replié. Dans une zone, l'écran de
    référence est l'intérieur de la zone, et l'arbre n'est jamais plus large qu'elle. Les
    chaînes (degré ≤ 2 partout) restent en serpentin, bornées par la largeur de la zone.
    Mesures : tableau type de 84 éléments, **5 872 × 2 972 px**, zoom d'ajustement 0,272
    (avant : 17 060 × 1 278 px, zoom 0,11) ; pire rapport 2,97 sur 15 composantes de 30 à
    500 éléments. *Depuis la décision 108, cette règle ne vaut seule que pour les groupes non
    estimés (plus de 150 éléments, ou budget de 240 épuisé) ; pour les autres, voir la
    décision 108. Les mesures ci-dessus datent d'avant.*

94. **Point fixe : une 2ᵉ passe ne déplace rien.** Aucun calcul ne lit les positions
    actuelles, sauf celle de l'élément d'ancrage (racine du 1ᵉʳ arbre, sinon 1ᵉʳ élément
    du 1ᵉʳ bloc). Hors zone, il garde sa place (calée sur la grille de 22 px), sauf s'il
    touche un obstacle. Les blocs suivants se placent par rapport à la position **finale**
    du premier. L'ordre vient de rangs stables (famille, type, date d'ajout, titre, id),
    comparés sans soustraction (`Infinity − Infinity` vaut `NaN`) et sans `localeCompare`
    (qui dépend d'ICU). Mesures : 0 déplacement en 2ᵉ passe sur 240 graphes (tailles
    variées et égales, obstacles, 3 zones), et dans les 5 modes sur 10 tableaux de 120
    éléments avec zones. *Limite* : une fiche jamais affichée est rangée avec une hauteur
    estimée ; une fois mesurée, elle peut encore bouger un peu au 2ᵉ clic.

95. **Barycentre abandonné.** L'ordre des enfants ne suit plus que les rangs stables : les
    gerbes sont triées par type puis par date d'ajout. *Pourquoi* : le barycentre partait
    des positions actuelles, ce qui empêchait le point fixe. *Prix* : un peu plus de
    croisements de liens transverses, 4 740 contre 4 070 sur le banc de 500 éléments
    (+16,5 %, sous le seuil d'alerte de +50 %, vérifié par un test). Dans les formes en
    colonnes (décision 108), les enfants ainsi triés se lisent : colonne de gauche,
    rangées, colonne de droite.

96. **Obstacles entre zones : « déjà rangés ou fixes », et tours.** Le tableau est rangé
    partition par partition (chaque zone, puis le hors-zone). Une partition contourne : les
    obstacles d'entrée, les éléments des autres partitions déjà rangés dans ce tour (à leur
    nouvelle place), ceux qui ne bougent pas (à leur place d'entrée) et ceux des partitions
    retenues. Un membre mobile d'une partition pas encore rangée n'est **pas** un obstacle :
    c'est sa partition, rangée plus tard, qui contournera. On recommence tant que
    l'ensemble des partitions retenues grossit. *Pourquoi* : la version précédente prenait
    pour obstacles des éléments que la même passe déplaçait ensuite (2ᵉ passe ≠ 0 sur 25
    graphes sur 80 à 3 zones).
    - *Écart à la spécification* (contre-exemple trouvé par le constructeur, graine 262 :
      deux zones qui se recoupent sans s'emboîter). Avec la règle « une zone n'est pas un
      obstacle si elle contient le centre d'un membre », une zone changeait de statut entre
      deux passes. Règle retenue : pour la partition d'une zone Z, ne sont pas des obstacles
      Z elle-même et toute zone qui recoupe Z et passe après elle dans l'ordre « plus
      intérieure d'abord ». Même résultat pour des zones emboîtées ou disjointes, et
      indépendant des positions. Balayage : 1 échec sur 600 avant, 0 sur 600 après ; 0 sur
      1 200 dans les autres dispositions.

97. **Dégagement bloc par bloc, en 4 directions, et limite P5.** Un bloc qui touche un
    obstacle (marge 60 px) prend le plus petit décalage parmi bas, droite, haut, gauche
    (égalité dans cet ordre), par un index spatial (seaux de 512 px). *Limite assumée (P5
    atténué, pas résolu)* : un grand arbre au milieu d'éléments épars peut encore sauter
    loin : 1 298 px sur la graine de référence (2 002 px avant), médiane 2 750 px sur 6
    graines. En mode Intelligent sur tout le tableau, les éléments sans lien sont rangés et
    ne gênent plus ; le défaut reste visible en mode Par liens et sur une sélection.
    - *Ajout après revue, régions ordonnées* (`PlaceRegion.ordered`) : en mode Par date,
      Par type et dans la bande du mode Intelligent, une zone sur le chemin pouvait faire
      passer une colonne derrière la précédente ou dans une autre rangée. Dans ces
      régions, seul le 1ᵉʳ bloc se dégage en 4 directions ; les suivants ne se dégagent que
      vers la droite, et jamais avant la fin du bloc précédent de leur rangée. L'ordre de
      lecture est garanti ; le saut de l'ancre (P5) est inchangé ; le point fixe tient. Les
      arbres et la grille unique ne changent pas.

98. **Zones : rangées depuis leur coin intérieur, grille de repli sur les seuls membres
    mobiles, puis maintien.** Les membres d'une zone (centre dans la zone, taille stockée)
    sont rangés à partir du coin intérieur (marge 22 px, titre 44 px), sans dépasser la
    largeur intérieure. L'essai n'est accepté que si chaque membre garde la zone comme
    zone la plus intérieure **et** si chaque membre déplacé reste dans le **cadre** de la
    zone (ajout après revue : un bloc plus large que la zone passait le seul contrôle du
    centre et débordait). Sinon, une grille ajustée à la zone range les seuls membres
    mobiles, les autres servant d'obstacles ; une cellule qui toucherait un obstacle est
    sautée (forme laissée au constructeur : beaucoup moins de zones retenues). Sinon, la
    zone est **retenue** : rien n'y bouge, et le message « laissé(s) en place » compte
    désormais ses membres mobiles (avant : les déplacements refusés). Un élément hors zone
    n'entre jamais dans une zone ; les zones ne changent jamais de place. *Prix* : la
    première fois, les membres se regroupent dans le coin de la zone. C'est nécessaire au
    point fixe et à la grille de repli ; le guide le dit.
    *Complété depuis : d'autres grilles passent avant celle-ci (décision 110), et une zone
    trop petite peut grandir (décision 111).*

99. **Familles et ordre.** Grandes familles, une rangée chacune : entités, sources, notes,
    liens web, code, fichiers et images ; un bloc par groupe. Entités : un groupe par type ;
    d'abord personne, pseudo, alias, identifiant, e-mail, téléphone
    (`ENTITY_TYPE_PRIORITY`), puis l'ordre des catégories et de la taxonomie, puis les types
    personnalisés. *Pourquoi la priorité* : dans l'ordre de la taxonomie (qui suit
    l'identifiant anglais), « personne » aurait été le 9ᵉ type et « pseudo » le 15ᵉ,
    contraire à l'exemple du propriétaire. Fichiers : PDF, images, bureautique, texte, code,
    audio, vidéo, autres, dans une même grande famille (PDF avant images, comme l'indication
    du menu). La famille d'un fichier vient de son type MIME (métadonnées du fichier reçu,
    ou data-URL), sinon de son extension. *Ajout après revue* : quand l'aperçu ne connaît
    pas le format, un type `image/*` ou une extension photo (HEIC, HEIF, TIFF, RAW
    d'appareil…) donne « images », et une extension vidéo ou audio connue (MKV, AVI,
    WMA…) sa famille, au lieu de « autres » ; le rangement suit ainsi l'icône de la carte.
    - **Fiche de résultats collée à son départ** : dans la bande du mode Intelligent, le
      mode Par type et la grille, elle va juste après son élément de départ si les deux
      sont dans le même bloc, et prend son groupe. Sinon (départ dans un arbre, dans une
      autre zone ou hors portée), elle garde son groupe « Autre ». Elle n'est jamais
      perdue ni dupliquée.

100. **Confirmation à deux variantes, et mémoire par tableau.** Demandée seulement sur tout
     le tableau, hors Par liens, et seulement si un élément sans lien bougerait. Variante A
     (Intelligent avec au moins deux éléments reliés) : Annuler · Éléments reliés
     seulement · Ranger tout. Variante B : Annuler · Ranger (« Éléments reliés seulement »
     n'a pas de sens hors Intelligent ou sans élément relié). Rien n'est écrit avant la
     réponse ; la réponse **recalcule** sur l'état courant (un pair a pu bouger des nœuds
     entre-temps), sans redemander, puis écrit une seule fois. « Ranger tout » et
     « Ranger » mémorisent les éléments acceptés, en mémoire seulement, jusqu'à la
     fermeture du tableau ; un autre élément sans lien qui bougerait relance la question.
     *Pourquoi* : sans mémoire, la question revenait au clic suivant pour les mêmes
     éléments (tailles mesurées après le recadrage ≠ tailles estimées) ; une mémoire
     « plus jamais » aurait contredit « une confirmation avant de déplacer les éléments
     sans lien ». Une question ouverte bloque tout nouveau déclenchement (menu natif,
     raccourci, clic).

101. **Un seul Ctrl+Z, sans toucher au format.** Le rangement passe toujours par
     `arrangeNodes` (décision 16) : un rangement = une seule écriture (positions, tracés
     et, depuis la décision 111, taille des zones agrandies), vérifié de bout en bout sur
     un vrai
     document Yjs, confirmation comprise.
     - *Ctrl+Z juste après un clic sur « Ranger »* (défaut trouvé en vérification réelle) :
       le focus restait sur le bouton, et tout bouton gardait les raccourcis ; le
       « Ctrl + Z pour annuler » du message ne faisait donc rien. Désormais un bouton de la
       barre d'outils ou de la barre du haut laisse passer les combinaisons avec Ctrl, Cmd
       ou Alt (`shortcutBlockedByFocus`) ; les champs, les panneaux, les modales et les
       autres boutons gardent leurs touches. Voulu pour toute la barre : le défaut était
       antérieur et commun à tous ses boutons.

102. **Préférence par poste, hors des réglages v11.** La tranche (Auto / jour / semaine /
     mois) est gardée dans `localStorage` (`cosint:arrangePrefs`, `{"v":1,"bucket":…}`),
     lue et écrite sous `try/catch`, jamais dans le tableau partagé, sans synchronisation
     entre fenêtres (chaque fenêtre la lit au démarrage). *Pourquoi* : ne pas monter la
     version des réglages pour un seul choix, et ne pas imposer son choix aux pairs.
     *Complété depuis : le même objet porte le champ `preview` (décision 135).*

103. **Tranches de dates en unités calendaires ; `chooseTickStepDays` non réutilisé.**
     Auto = jour s'il y a au plus 12 jours distincts, sinon semaine (du lundi) si au plus
     12 semaines, sinon mois ; en heure locale. Une colonne « date inconnue » vient en
     dernier ; une colonne trop haute se replie en sous-colonnes de
     max(8, ⌈√ plus grosse tranche⌉) éléments ; 12 colonnes par rangée.
     `chooseTickStepDays` (frise) choisit un pas de graduation en pixels sur une échelle
     continue ; ici, seules les tranches non vides deviennent des colonnes. **Pas
     d'étiquette de colonne** sur le tableau (zones titrées hors périmètre) : le message
     donne l'unité, le nombre de colonnes et la colonne inconnue. *Limite* : deux postes de
     fuseaux différents ne découpent pas les jours pareil (seul le poste qui range
     calcule). Un collage ou un import CSV date l'ajout à l'heure de l'opération : un
     tableau rebâti ainsi paraît « tout ajouté aujourd'hui » (dit dans le guide).
     *Complété depuis : hors zone, quand la bande est plus allongée que 3:1, la hauteur des
     sous-colonnes peut changer (décision 110) ; « Par date de l'événement » reprend ces
     tranches et y ajoute l'année (décision 137).*

104. **Interface : bouton partagé, menu en portail, clavier.** Bouton principal (icône,
     plus le mot « Ranger » en barre horizontale quand la place existe : fenêtre
     ≥ 760 px sans panneau latéral, ≥ 1 100 px avec) et flèche ▾ (30 × 24 px en rail,
     24 × 30 px en barre : 24 px au moins dans chaque sens). Le menu est rendu dans un
     portail sur `document.body`, car le rail défile et la barre horizontale a un
     `transform` ; il reste dans la fenêtre, à 8 px des bords. Clavier : Flèche bas ouvre ;
     ↑ ↓ Début Fin ; Échap rend le focus au bouton qui a ouvert ; Tab ferme et donne le
     focus à la flèche sans bloquer la touche (modèle « menu button »).
     - *Ajouts après revue* : un clic sur une partie non interactive du menu (titre,
       marge) ne fait plus perdre le focus ; le menu se ferme si le focus en sort, et Échap
       le ferme même si le focus est retombé sur la page. Le repère ✦ est aligné sur son
       libellé. L'indication et le raccourci de l'entrée survolée ou focalisée passent à
       5,08:1 en clair (4,44:1 avant) et 6,29:1 en sombre.
     - *Largeur de la barre horizontale* : `board.css` pose la barre en `left: 50%` en
       largeur automatique, donc bornée à la moitié du canevas. Avec la flèche (634 px,
       679 px avec le mot), elle passait sur deux rangées jusqu'à 1 358 px de large
       (1 218 px avant ce travail). Correctif dans `arrangeMenu.css` : `width: max-content`,
       toujours bornée par les `max-width` de `board.css`. Mesuré : une seule rangée de 680
       à 1 920 px.
     - *Question posée au propriétaire (Q1)* : en rail (position par défaut), le mot
       « Ranger » n'apparaît pas (30 px de large) ; il est dans l'infobulle.

105. **Sous-menu natif masqué pour un visiteur.** « Affichage › Ranger ▸ » : les modes
     (cinq alors, sept depuis la décision 135), dans la langue de l'interface comme tout le
     menu (décision 119), sans accélérateur
     (le raccourci réassignable reste
     géré par la fenêtre). Le menu est commun à toutes les fenêtres : chaque fenêtre
     déclare son droit par IPC (`menu:arrange-allowed`, booléen seulement) et le processus
     principal applique celui de la fenêtre active, à chaque déclaration et à chaque prise
     de focus. Défaut : masqué (accueil, visiteur, page rechargée). Le clic d'un mode
     revérifie ce droit. Le séparateur qui suit est masqué avec lui. Vérifié sur le modèle
     du menu (propriété `visible`), pas à l'œil.

106. **Moteur injectable, ancienne API gardée.** `arrangeBoard(input, engine)` est pur (ni
     horloge, ni hasard, ni DOM) ; le moteur géométrique est injectable, ce qui a permis de
     tester les modes et l'interface séparément. `selectArrangeScope` et `arrangeFeedback`
     restent dans `lib/autoLayout.ts` avec leurs tests, mais l'interface ne s'en sert plus :
     la portée vit dans `lib/arrange/scope.ts`, et `countArrangeCandidates` (clic droit) en
     reprend la définition, vérifiée par un test d'accord sur 50 tirages. Performances :
     chaque mode range 2 000 éléments (25 % sans lien, 2 zones) en 8 à 25 ms ; 2 000
     éléments + 3 zones + 200 obstacles en 11,8 ms (cible : moins de 200 ms). Pas de Worker.
     *Mesures d'avant la décision 108 : voir la décision 112 pour les durées observées
     depuis.*

107. **Vérifié, et non vérifié.** Suite complète : 2 546 tests réussis, 8 ignorés
     (114 fichiers ; 2 309 avant ce travail) ; typecheck et build OK. L'application
     construite a été pilotée automatiquement (protocole DevTools, vraies touches et vrais
     clics, profil jetable) : 33/33 constats (bouton, menu, clavier, préférence,
     confirmation, un seul Ctrl+Z, clic droit, menu natif, frise), 24/24 sur la largeur de
     la barre, 16/16 et 6/6 sur les correctifs de focus et de Ctrl+Z. **Non vérifié** : le
     propriétaire n'a pas vu le rendu dans une vraie fenêtre ; l'aspect du menu natif de
     Windows, une fenêtre de visiteur, la variante A dans l'application, le tracé d'un
     lien et la barre horizontale avec le panneau latéral ouvert n'ont pas été vus à
     l'œil ; les textes polonais n'ont pas été relus par une personne dont c'est la
     langue. Reste hors de ce travail : la teinte `--text-mute` du thème clair fait 4,44:1
     sur `--panel-3` ailleurs dans l'application (`tokens.css`). *Corrigé depuis : elle
     passe de `#646a74` à `#616771`, soit au moins 4,5:1 sur tous les fonds (4,64:1 sur
     `--panel-3`).* Questions ouvertes au
     propriétaire : Q1 (mot « Ranger » absent du rail), Q2 (« Auto » par défaut), Q3
     (mémoire de la confirmation jusqu'à la fermeture du tableau), Q4 (case et sens des
     arbres retirés), Q5 (sous-menus natif et clic droit gardés).

*Compléments (décisions 108 à 112) : liens lisibles et zones agrandies*, à la demande du
propriétaire (`lib/treeLinkScore.ts`, `lib/grappe.ts`, `lib/arrange/zoneFit.ts`,
`lib/arrange/zoneGrow.ts`, `flow/nodeMeasure.ts`, `sync/boardOps.ts`). Pas de montée de
version ; format `.trace` v7 inchangé.

108. **La forme d'un arbre est choisie sur la lisibilité de ses liens** (complète 93 et 95).
     Pour un groupe relié de 150 éléments au plus, et 240 éléments en tout par rangement,
     le moteur compare quatre familles à plusieurs compacités : l'arbre classique, deux
     formes avec des enfants en colonnes de chaque côté du parent (« cône » et « plate »)
     et, dès 3 grappes, une forêt de grappes. Il garde les formes dont le zoom d'ajustement
     reste à 85 % au moins de celui de l'arbre classique, puis prend celle dont les liens
     estimés (3 × fiches traversées + 2 × liens couchés + croisements) sont nettement
     meilleurs, aux vraies tailles et à tailles égales. Au-delà de ces bornes, la règle de
     la décision 93 s'applique seule : avec plus de 240 éléments reliés, « Ranger la
     sélection » peut donc donner une autre forme que « Ranger tout ». Les chaînes restent
     en serpentin.

109. **Rosace** (choix du propriétaire). Un groupe estimé dont un élément a de 20 à 48
     voisins sans autre lien est rangé en rosace autour de lui, si elle tient en largeur et
     garde un rapport d'au plus 3:1 (ou compte moins de 30 éléments) ; sinon il garde
     l'arbre. Seule la structure décide, pas le type d'entité.

110. **Replis** (complète 98 et 103).
     - *Dans une zone* (Intelligent et Par liens), quand les arbres ne tiennent pas : en
       Intelligent, un premier repli garde les arbres et réunit les éléments sans lien en
       une seule grille ; ensuite une grille « voisinage » (les éléments reliés restent
       voisins) à cases larges, puis étroites (une très grande fiche prend plusieurs
       cases), puis une grille dans l'ordre des arbres (`lib/arrange/zoneFit.ts`). Sinon la
       grille par rang du moteur, et en dernier la zone est retenue.
     - *Par date, hors zone* : quand la bande est plus allongée que 3:1, la hauteur des
       sous-colonnes est recalculée pour viser un cadre 16:10, seulement si le zoom y gagne
       au moins 25 %.
     - *Par liens* : l'élément d'ancrage peut bouger quand son bloc toucherait un élément
       sans lien resté fixe (accepté).

111. **Une zone trop petite peut grandir** (`lib/arrange/zoneGrow.ts`).
     - *Quand* : en Intelligent et Par liens, sur tout le tableau. Jamais sur une
       sélection, dans les autres modes, ni pour une zone masquée par un filtre ou à cheval
       sur une autre.
     - *Quelle zone* : celle où les arbres ne tiennent pas et qui contient un groupe relié
       d'au moins 10 éléments.
     - *Comment* : vers la droite, le bas ou les deux ; le coin haut gauche ne bouge pas.
       Au plus 2 fois chaque côté et 2,25 fois la surface ; 60 px gardés avec les zones
       disjointes et les éléments non membres ; une sous-zone reste à 22 px du bord droit
       et du bas de sa parente.
     - *Seulement si c'est nettement mieux* : le score des liens doit baisser d'au moins
       25 %.
     - *Garde-fous* : deux passages du moteur (trois si un ensemble est retenu) ; la charge
       est estimée sans chronomètre et rien n'est agrandi au-delà de 180 ms estimées
       (formule dans `ZONE_GROWTH.cost`) ; contrôles C1 (le gain tient sur les positions
       réelles et aucune zone ne retombe en grille), C2 (chaque élément garde sa zone et reste dans le
       cadre intérieur), C3 (le clic suivant n'agrandirait plus) et C4 (point fixe). Sur un
       échec, le premier passage est rendu tel quel.
     - *Une écriture* : positions, tracés et tailles partent dans la même transaction, donc
       un seul Ctrl+Z.
     - *Exemple* : une zone de 4 400 × 5 600 passe à 5 720 × 5 600 en Intelligent et à
       5 720 × 5 974 en Par liens ; score 437 → 165 et 678 → 165, fiches traversées
       83 → 32 et 123 → 32.

112. **Limites acceptées par le propriétaire (05/12), et tests.**
     - Par liens, après plusieurs ajouts dans une zone déjà agrandie, le rangement peut
       retomber en grille et être moins bon que sans agrandissement (+6 à +9 ajouts :
       scores 957 / 984 / 1 195 / 844, contre 457 / 487 / 507 / 887). Une correction
       essayée rendait d'autres tableaux moins bons : non portée.
     - Une zone agrandie 2,15 fois avec un quart vide est acceptée (aucun chevauchement).
     - En Par liens, le recadrage ne montre pas les éléments sans lien restés fixes dans la
       zone agrandie.
     - Étoile de 14 dans une zone : 13 liens couchés au lieu de 8, mais longueur superposée
       −34 % et score 89 → 34.
     - Durées : jusqu'à environ 150 à 190 ms pour un rangement qui agrandit une zone
       chargée ; certaines rosaces et zones étroites approchent 0,3 s. Seuil de 180 gardé,
       lenteurs laissées.
     - Travail à plusieurs : une zone agrandie peut recouvrir une fiche ou une zone voisine
       qu'un pair a posée au même moment ou hors ligne ; le Ctrl+Z de l'auteur du rangement
       rend la taille.
     - Une zone redimensionnée ailleurs (pair, Ctrl+Y) s'affiche à sa nouvelle taille, et
       l'export PNG ne la rogne pas : `flow/nodeMeasure.ts` ne réinjecte pas l'ancienne
       mesure d'une zone.
     - Tests : `arrangeZoneGrowth`, `arrangeZoneGrowthStress`, `nodeMeasure` ; les filets
       du 2ᵉ passage sont éprouvés avec un moteur perturbé. Durée de l'agrandissement :
       borne large de 500 ms par défaut, 200 ms avec `COSINT_PERF=1`. Le test « 2 000
       éléments en moins de 200 ms » peut échouer sous charge et passe lancé seul.

### §14 — Robustesse et exports (`components/common/ErrorBoundary.tsx`, `components/nodes/NodeGuard.tsx`, `main/errorLog.ts`, `main/errorLogCore.ts`, `main/crashReload.ts`, `shared/errorReport.ts`, `lib/csv.ts`, `lib/markdownSafe.ts`, `lib/sourceReport.ts`)

113. **Filet anti-plantage et journal local.** Une erreur d'affichage ne remplace que ce qui
     a planté : toute la fenêtre, le corps d'une fenêtre de dialogue, une visionneuse ou un
     seul élément du tableau (« Élément illisible », ses liens restent). Un processus
     d'affichage disparu est rechargé, une fois par minute au plus. Une erreur du processus
     principal est journalisée et l'application continue, sans la boîte technique
     d'Electron, qui montrait des chemins. Journal sur le poste :
     `<données>/logs/renderer-errors.log` et `renderer-errors.1.log`, 1 Mo chacun, une ligne
     JSON par erreur, 30 jours (purge 10 s après le démarrage), débit limité. Message et
     pile sont masqués avant l'écriture et avant « Copier le détail ». *Limites assumées* :
     un texte du tableau écrit sans guillemets n'est pas reconnu ; après `<user>`, la suite
     d'un chemin sans guillemets reste lisible ; parmi les adresses IP, seules les IPv4 sont
     reconnues.

114. **Formules neutralisées à l'export CSV.** Les valeurs peuvent venir de la personne
     visée. Une cellule, en-têtes compris, qui commence par `=`, `+`, `-`, `@`, une
     tabulation ou un retour à la ligne reçoit une apostrophe ; l'import de COSINT la
     retire. *Limites* : le tableur montre l'apostrophe ; une cellule d'un autre outil qui
     vaut vraiment `'-texte` la perd à l'import ; seul le début de la cellule est protégé.
     Un Excel réglé en français découpe sur « ; » : une valeur qui contient « ;= »,
     exportée avec « , » (le séparateur par défaut) ou la tabulation, n'est pas mise entre
     guillemets et peut y redevenir une formule.

115. **Rapport des sources échappé.** Toute valeur venue d'un site, d'un fichier ou d'un
     autre poste est écrite sans image, lien ni balise actifs ; les adresses sont écrites
     comme du code, donc non cliquables et jamais chargées par le lecteur. Les caractères de
     contrôle de direction sont **rendus visibles** (`‹U+202E›`) plutôt que retirés : rien
     n'est perdu et l'enquêteur voit le piège.

### §15 — Modules et moteur : palier retiré, identifiants, garde-fous (`cosint/core/`, `cosint/market/`)

116. **Palier « offensive » retiré (D15).** Plus aucun palier ne permet de déclarer un module
     de contournement. Le palier, son profil `offensive_profile`, les options
     `--include-offensive` / `-y` et les exceptions qu'il accordait sont supprimés ; un
     manifeste qui le déclare est refusé (L003).

117. **Ce qui a la forme d'un identifiant ne part jamais comme un nom (B5).** Les trois
     modules d'entreprises du Market sont proposés sur les fiches *Identifiant unique* : un
     SIREN, un IBAN ou un téléphone ne doit pas partir comme « nom » vers un tiers.
     - `company_registries` : un numéro doit porter le préfixe de son pays ; des chiffres
       seuls ne déclenchent aucune requête, même quand la clé d'un pays passe (un SIREN qui
       commence par 8 ou 9 passe souvent la clé norvégienne). « No. » et « No: » ne valent
       pas le préfixe `NO`.
     - *Garde des noms* : six chiffres groupés (espaces, points, deux-points, soulignés,
       barres, tirets, toutes les écritures de chiffres), plaque française SIV et passeport
       français même coupés par des espaces, formes d'IBAN, de numéro de pièce et de LEI,
       nom d'hôte.
     - La garde est recopiée dans `company_registries`, `gleif_lei` et
       `fr_company_registry` (un module du Market n'en importe pas un autre) ; un test des
       deux derniers compare leur copie à la première.
     - `gleif_lei` : sans le mot « LEI » devant, un LEI doit être écrit d'un seul bloc.
     - `fr_company_registry` : `SIREN …` / `SIRET …`, la forme affichée, est relu comme un
       identifiant ; seul le SIREN est envoyé.
     - *Coût assumé* : une entreprise dont le nom contient six chiffres groupés ne se
       cherche plus par son nom.
     - Décisions du propriétaire des 29 et 30/11. La garde reste une heuristique : ses
       limites sont écrites dans les `README.md` et `LEGAL.md` des trois modules.

118. **Garde-fous du moteur.** Un résultat dont le champ n'est pas dans `pii_classes` est
     écarté par le moteur et compté (`pii_dropped`, que l'application n'affiche pas). Les
     valeurs rendues et le manifeste sont figés, le SDK est scellé et seul le moteur
     construit un client HTTP. Le chemin est normalisé avant le jugement de `robots.txt`, et
     seule une vraie réponse du site est partagée entre modules : l'échec de sa lecture
     reste « tout permis » (décision 74), pour le seul module qui l'a subi. Les modules sont
     chargés depuis leur source, jamais depuis un `.pyc`. Le contrôle d'un module est borné
     en taille et en temps (`R006`, `R007`), la lecture du YAML aussi, et le linter est plus
     strict. **L'isolation par processus n'est pas implémentée** : ces gardes ne font pas un
     bac à sable, un module reste du code de confiance. Détail : `cosint/CHANGELOG.md` et
     `cosint/MODULE_SDK.md` §0 ter.

### §16 — Menu et textes de vie privée (`main/menu.ts`, `main/menuText.ts`, `main/dialogText.ts`, `i18n/parts/texts.ts`, `shared/opsecNotice.ts`)

119. **Menu traduit et menu Aide.** Le menu natif suit la langue de l'interface (français,
     anglais, polonais) : celle du système au démarrage, puis celle que la fenêtre envoie
     (`app:set-locale`). Les libellés sont recopiés dans `main/menuText.ts`, car le
     processus principal n'importe pas les traductions du renderer ; un test vérifie que
     les libellés communs sont identiques. Les noms de filtres des fenêtres de fichier sont
     traduits de la même façon. Le menu **Aide** ouvre les guides des modules, du Market et
     des add-ons (en français, sur la branche `main` du dépôt public), la page des tickets
     et « À propos ». Il commence par « Nouveautés 2.0 » (décision 130).

120. **Les textes de vie privée disent ce que le code tient.** Plus de promesse « tout reste
     sur ce poste » : un tableau partagé vit aussi chez les autres participants, le serveur
     de signalisation voit l'adresse IP, et une recherche en ligne envoie la valeur cherchée
     à des tiers. Le récapitulatif réseau des Paramètres change quand un serveur TURN est
     saisi. Le rappel « adresse IP / VPN » dit que les requêtes des modules et des photos
     portent la signature « cosint », visible même derrière un VPN (version 2 du texte). Les
     textes remplacés ont des clés neuves dans `i18n/parts/texts.ts`.

### §17 — Petits écrans (`styles/base.css`, `results.css`, `market.css`, `board.css`, `arrangeMenu.css`, `home.css`)

121. **Plancher : la fenêtre minimale, 1024 × 640**, soit environ 680 × 430 px CSS avec un
     zoom de 150 % (Ctrl +) ou la mise à l'échelle de Windows.
     - Les fenêtres de dialogue gardent une marge qui rétrécit avec l'écran (24 à 8 px sur
       les côtés, 36 à 8 px en haut et en bas), ne dépassent pas la hauteur disponible et
       défilent à l'intérieur.
     - La fenêtre des résultats suit sa propre taille (requêtes de conteneur) : ses parties
       se resserrent, et la synthèse se replie quand elle est très basse.
     - Market : sous 760 px de large, la fiche de détails passe sur une colonne ; sous
       700 px de haut, chaque rangée de filtres tient sur une ligne qui défile.
     - Sous 740 px de haut, le rail d'outils vertical se resserre ; le mot « Ranger »
       n'apparaît qu'en barre horizontale quand la place existe (décision 104).
     - Barre du haut du tableau : le champ de recherche cède d'abord, puis des libellés
       disparaissent (décision 143).
     - Accueil : sous 520 px de haut, la barre latérale resserre ses espaces.
     - Les tests `dialogsResponsive` et `resultsResponsive` gardent ces règles.

### §18 — Installation, verrous et CI (`.github/workflows/`, `electron-builder.yml`, `scripts/`, `build/installer.nsh`, `addons/locks/`)

122. **La CI ne lance aucune recherche réelle sur un push ni sur une PR (D25).** La partie
     réseau du test de bout en bout (mastodon.social) ne part que sur un lancement à la main
     (`workflow_dispatch`), et son échec ne casse pas la CI ; la partie hors ligne reste
     bloquante. `release.yml` rejoue les contrôles du moteur en Python 3.12, sans recherche
     réelle.

123. **Le paquet construit est contrôlé, puis lancé une fois**, en CI et avant le brouillon
     de release. `scripts/check-packaged.mjs` vérifie `resources/` (moteur, verrou, index du
     Market et chaque fichier qu'il annonce, verrous des add-ons, licences ; ni tests, ni
     fixtures, ni caches) ; `scripts/smoke-packaged.mjs` lance l'application sur un profil
     temporaire (`COSINT_SMOKE=1`). Pendant ce test, aucune recherche de mise à jour ne
     part, une fenêtre qui plante n'est pas rechargée (un plantage au premier chargement
     passerait pour un succès), le journal n'est pas purgé, et l'écran de repli du filet
     anti-plantage vaut un échec.

124. **Installeur.**
     - Licences à la racine de `resources/` : `LICENSE`, `THIRD_PARTY.md`,
       `LICENSE-IBM-Plex.txt` et `licenses-npm.txt`, généré par `npm run build:licenses`
       (appelé par `build:win`, `build:linux` et `release`). Les paquets de développement
       fondus par Vite sont listés dans `scripts/collect-licenses.config.json`, ce qu'un
       test vérifie. Un paquet sans fichier de licence reçoit la mention de sa licence
       déclarée.
     - Le `.deb` **recommande** `python3` et `python3-venv` sans les exiger. Son mainteneur
       est un contact générique voulu (D24) : le support passe par la page du projet.
     - La désinstallation Windows demande, en français, anglais ou polonais, s'il faut
       effacer les données, en listant ce qui partirait. « Non » est le choix par défaut ;
       la question n'est jamais posée pendant une mise à jour et vise le dossier de
       l'utilisateur, même pour une installation « pour tous ».

125. **Rafraîchir les verrous (I23).** Dependabot ne les surveille pas (npm et GitHub
     Actions seulement) : c'est fait à la main, avec `uv` dans un venv jetable. Il faut
     `--upgrade` (tout) ou `--upgrade-package <nom>` : sans cela, `uv pip compile` garde les
     versions déjà écrites dans le fichier de sortie.
     - *Moteur* : `uv pip compile cosint/requirements.txt --universal --generate-hashes
       --python-version 3.11 --no-header --no-annotate --upgrade -o
       cosint/requirements.lock.txt`, puis remettre l'en-tête du fichier, vérifier par une
       installation réelle (`--require-hashes --no-deps --only-binary=:all:`) et lancer
       `npx vitest run tests/cosintCli.test.ts tests/engineEnv.test.ts`.
     - *Add-ons* : changer la version dans `addons/locks/<id>.in`, puis `version` et
       `requirement` de l'entrée du catalogue ; recompiler (`--python-version 3.14` pour
       theHarvester), lancer `node addons/lock-sha256.mjs addons/locks/<id>.txt`, recopier
       `lockSha256`, puis `npx vitest run tests/addonCatalog.test.ts`. Détail :
       `addons/locks/README.md`.
     - *Chez l'utilisateur* : le moteur repasse « à préparer » (décision 19), l'add-on
       « Mise à jour requise ».

### §19 — Modules : fusions, lectures tranchées, packs et premier lancement (`cosint/modules/dns_records/`, `cosint/modules/github_profile/`, `cosint/modules/email_footprint/`, `cosint/market/person_name_search/`, `shared/modulePacks.ts`, `shared/addonCatalog.ts`, `store/onboarding.ts`, `components/onboarding/`, `main/licenses.ts`)

126. **D8 b — Fusions : DNS et GitHub.** `dns_extra_records` entre dans `dns_records`
     1.1.0, et `github_social_accounts` dans `github_profile` 1.1.0. Le Market compte
     **13 modules** et le moteur en livre **15**. `openpgp_key_lookup` reste au Market. Le
     choix des dix modules (décision 56) et la règle de rangement des comptes liés
     (décision 61) ne sont pas réécrits ici.
     - *Pourquoi* : chaque paire visait les mêmes hôtes (`dns.google`, `api.github.com`)
       au même débit.
     - *DNS* : sur un domaine, `dns_records` lit en plus CAA, SOA, DNSSEC (DS), HTTPS,
       MTA-STS, TLS-RPT, BIMI et le nom inverse de deux adresses au plus. Cela fait
       **13 à 15 requêtes au lieu de 6**, avec un délai de 40 s (20 s avant). Rien ne
       change pour un e-mail (3 requêtes sur son domaine), ni pour une adresse e-mail
       saisie dans une fiche domaine (6). Plus aucun module ne demande le nom inverse
       d'une IP seule : l'ancien module du Market le faisait. Une erreur sur les requêtes
       en plus donne un résultat partiel ; un code d'erreur DNS (SERVFAIL…) sur une
       politique ou un nom inverse est seulement journalisé.
     - *GitHub* : si le profil existe, une 2ᵉ requête lit les comptes sociaux liés. Elle
       coûte 2 requêtes sur les 60 par heure et par adresse IP, soit **environ 30 profils
       par heure**, moins si `avatar_owner_lookup` et `email_footprint` tournent aussi
       (ils partagent ce quota). Les comptes EMU (Enterprise Managed Users, dont
       l'identifiant porte un `_`), que l'ancien module acceptait pour les comptes liés,
       ne sont plus couverts.
     - *Notices* : les conditions de Google Public DNS (ni pour les types de la 1.0.0, ni
       pour ceux ajoutés en 1.1.0) et celles de l'appel GitHub `social_accounts` n'ont
       jamais été relues. Les notices des deux modules livrés, lancés par défaut, le
       disent.

127. **D12 — Lectures tranchées : mastodon.social, `SITES.md`, Mailvelope, FCC.**
     - *mastodon.social est retiré de `person_name_search`* (1.1.0). Il n'avait donné
       aucun candidat lors des deux recherches réelles du 2026-11-22 (décision 72). Le
       module garde 8 sources et fait 10 requêtes au plus. Une copie 1.0.0 déjà installée
       interroge mastodon.social jusqu'à sa mise à jour, que le Market propose.
       `mastodon_profile` et `avatar_owner_lookup` ne changent pas.
     - *`SITES.md`* : le propriétaire a relu la liste le 2026-12-09. DonationPay, déjà
       écarté depuis le 22/11, le reste. La liste reste à **151 sites** (le module n'est
       pas livré sous 150).
     - *Règle Mailvelope stricte* (`email_footprint` 1.0.1) : une clé n'est affichée que
       si une identité **vérifiée** porte exactement l'adresse cherchée. La comparaison
       ignore la casse, les espaces, `mailto:` et la forme IDNA 2003 du domaine ; elle
       n'ignore ni les points ni la +étiquette. Une identité dont le domaine change en
       IDNA 2003 (ß, ς, ZWJ, ZWNJ…) n'est jamais retenue, car IDNA 2008 y voit un autre
       domaine. *Prix assumé* : un faux négatif possible. Les textes ne promettent donc
       pas « jamais de faux positif ». *Limite connue, non corrigée* : une adresse saisie
       avec un de ces caractères dans son domaine est cherchée sous sa forme IDNA 2003
       par toutes les sources (défaut antérieur). *Revu : source retirée, voir n°145 ; la
       limite sur l'adresse saisie demeure.*
     - *FCC* (`phone_complaints_us` 1.0.1) : un quota atteint (429) s'affiche comme un
       blocage (« trop de requêtes, réessayez plus tard »), et non plus comme une absence
       de plainte. La mise à jour passe par le Market.
     - *Badge « Jamais essayé en réel »* : posé sur quatre modules, puis retiré après les
       essais réels du 10/12/2026 (décision 132).

128. **D9 — Packs de modules.** Une seule table, `src/shared/modulePacks.ts`, range les
     modules en **8 packs** : Pseudos et comptes, Adresses e-mail, Numéros de téléphone,
     Domaines et sites web, Adresses IP, Entreprises et organisations, Personnes
     (recherche sensible), Lieux, images et cryptomonnaies. Le Market (sections,
     « Installer le pack »), le clic droit et l'assistant du premier lancement (décision
     130) lisent cette table : les listes sont les mêmes partout.
     - *Cochés d'office* : Pseudos, E-mail, Téléphone et Domaines. Personnes ne l'est
       jamais. **Avec les choix par défaut, aucun module du Market n'est installé** et
       aucun outil externe n'est coché.
     - *« À cocher vous-même »* : sept modules, jamais installés par un pack ni par
       « Installer le pack » : `npm_maintainer`, `openpgp_key_lookup`,
       `phone_complaints_us`, `domain_footprint`, `ip_network_report`,
       `company_registries` et `person_name_search`. Chacun garde son propre bouton.
       D12 a ajouté `ip_network_report` et `company_registries` à la liste de D9 (jamais
       essayés en réel, conditions non lues). Ce statut ne dépend pas du badge : il reste
       après les essais réels du 10/12, car il tient aux conditions d'utilisation non
       relues ou à une recherche sensible (décision 132).
     - *Recherche de pseudo complète (D11)* : sur un **pseudo ou un alias seulement**
       (ni identifiant de plateforme, ni adresse de profil). Un seul lancement de la
       recherche multi-sites et des profils GitHub, Keybase, DEV, Bluesky et Mastodon,
       110 s au plus ; le nombre de sites est calculé (156 sites ou services
       aujourd'hui). Une confirmation est demandée au-delà de 5 fiches.
     - *« Lancer le groupe »* : lance les modules d'un pack, jamais un outil externe ni
       un module à demande explicite (recherche multi-sites, recherche par nom).
     - *Menu du clic droit* : « Tous les modules compatibles », un sous-menu par pack,
       « Autres modules » et « Outils externes » (l'ancien « Add-ons »), 6 entrées au plus
       au premier niveau. Un pack qui n'offre qu'un module pour l'entité est **aplati** :
       écart voulu avec le plan.
     - *Noms et fiches de résultats* : le nom d'un module suit la langue de l'interface au
       lancement (table `shared/moduleNames.ts`, en français, anglais et polonais), et une
       ligne de synthèse existante est reconnue sous un autre nom ou dans une autre
       langue, donc jamais doublée. Correctif `resultLists` : une fiche de résultats n'est
       pas réécrite quand seule la langue a changé.
     - *Market* : les modules livrés montrent leur notice légale (en anglais quand
       l'interface est en polonais), la licence du code, la licence des données et la
       source des données ; `phone_parse` et `disposable_email` montrent « hors ligne » au
       lieu de leurs domaines. « Installer le pack » (aujourd'hui sur IP, Entreprises et
       Lieux) installe un module à la fois, jamais un « à cocher vous-même » ni un outil
       externe.
     - *Limites connues* : le plafond de 500 résultats vaut pour toute la recherche
       complète, pas pour chaque module. Dans le pire cas (beaucoup de preuves Keybase et de
       comptes GitHub), la fin des résultats de `username_sites` est coupée ; elle est
       comptée et annoncée, jamais perdue en silence. « Installer le pack » n'a pas de
       bouton « Arrêter », et sa progression (« 1 sur 2 ») est perdue si le Market est
       rouvert pendant l'installation.
     - Les textes polonais n'ont pas été relus par une personne dont c'est la langue.

129. **D10 — PhoneInfoga retiré.** L'amont n'est plus maintenu (dernière version du
     21/02/2024), l'outil n'a jamais été essayé en réel, et il faisait double emploi avec
     `phone_parse`. Le catalogue compte **8 add-ons**. Aucun outil externe ne vise un
     numéro de téléphone en 2.0 ; `phone_parse` reste, et le pack Téléphone n'a aucun
     outil externe. Une copie déjà installée resterait dans `userData/addons/phoneinfoga/` :
     elle n'a plus de fiche, aucune exécution n'est possible, et elle se supprime à la
     main. Aucun poste connu n'en a. Avec les packs par défaut, 7 add-ons sont proposés ;
     ExifTool seulement avec « Lieux ». Les mentions et les nombres des décisions
     précédentes sont corrigés (« neuf » devient huit, « huit sur neuf » devient « sept
     sur huit » : décision 67).

130. **D17 (a) et D26 (a) — Assistant « Choisir mes outils de recherche ».**
     - *D17 (a)* : l'assistant est dans l'application, pas dans l'installeur. Il s'ouvre
       **une seule fois**, juste après la création du profil, et « Plus tard » le referme.
       C'est une exception voulue : le tutoriel ne s'ouvre jamais seul, mais une nouvelle
       installation n'a encore aucun outil choisi. Après une mise à jour depuis la 1.9,
       rien ne s'ouvre seul : une carte « Nouveau en 2.0 » de l'accueil propose « Choisir
       mes outils de recherche », « Nouveautés 2.0 » et « Masquer ».
     - *Critère* : « profil créé dans cette fenêtre ». Aucune version de l'application
       n'est lue. Le store `cosint:onboarding` (version 1) garde trois champs,
       `seenVersion`, `completedAt` et `firstRunPending`, et rien d'autre : pas de
       `packs`, car l'état réel se relit dans le Market et les réglages. Les réglages
       (version 11) ne changent pas.
     - *Écrans* : 5 (bienvenue, packs, Python, outils externes, récapitulatif) ; en
       « 100 % local », 3 (bienvenue, packs, récapitulatif). Aucune recherche ne part
       pendant l'assistant. Avec les choix par défaut, rien n'est copié depuis le
       Market. Les outils externes ne sont jamais cochés d'office : chacun garde son
       dialogue de consentement et ils s'installent un à un (décision 50). Fermer
       l'assistant (Plus tard, Échap, ✕) n'arrête ni la préparation de Python ni une
       installation en cours. Décocher un pack décoche aussi ses modules « à cocher
       vous-même ». « Choix par défaut », sur un poste déjà réglé, désactive IP,
       Entreprises, Lieux et les modules « à cocher » actifs, sans rien désinstaller.
     - *D26 (a)* : pas de présélection de packs par un profil d'organisation en 2.0.
       Importer un `.cosint-org` met le poste en « 100 % local », qui bloque la
       préparation de Python et les recherches : une présélection installerait des
       outils inutilisables. L'assistant dit qu'en « 100 % local » les recherches sont
       bloquées. Un `.cosint-org` ne lève jamais ce mode. Le store ne touche ni au mode
       réseau, ni au profil d'organisation, ni au rappel « adresse IP / VPN ».
     - *Écarts au plan* : `packs` n'est pas enregistré ; le processus principal est
       touché (menu Aide et canal des licences) ; Python est sondé dès l'écran 2, après
       « Commencer », par la liste du Market que cet écran lit ; pas de « Entrée =
       Suivant » ; le rappel du récapitulatif dit « avant une recherche en ligne », pas
       « avant chaque recherche » (une fois accepté, il ne revient pas pendant 12 heures,
       décision 67) : c'est la phrase du plan qui était fausse.
     - *Où le rouvrir* : bouton « Outils de recherche » de l'accueil (avec une pastille
       tant que les outils n'ont jamais été choisis), bouton « Par pack… » du Market,
       Paramètres › À propos. Un visiteur ne le voit jamais, comme le Market.
     - *Aide › Nouveautés 2.0* : première entrée du menu Aide. Elle ouvre une fenêtre de
       cinq lignes avec « Revoir le tutoriel » et « Choisir mes outils de recherche ».
       Une action de plus passe par `menu:action` (`open-whats-new`). Rien ne s'ouvre
       pour un visiteur, ni tant que les Paramètres ou la présentation du tutoriel sont
       ouverts.
     - *Licences des logiciels tiers* (Paramètres › À propos) : le `THIRD_PARTY.md` livré
       avec l'application est **montré sélectionné dans son dossier**, même hors ligne.
       Il n'est jamais ouvert dans un programme (choix du propriétaire du 10/12 : sous
       Windows, un `.md` sans programme associé ouvrait le sélecteur « Comment voulez-vous
       ouvrir ce fichier ? »). Ce fichier dit où se trouvent les autres licences : la
       plupart sont à côté de lui, celles d'Electron et de Chromium à côté de
       l'exécutable. Canal IPC `app:open-licenses`, sans argument : aucun chemin ne vient
       du renderer (décision 48).

131. **D23 — Version du moteur à la sortie.**
     - À la sortie, le moteur passe à **0.4.1**, daté du jour de la sortie, dans
       `cosint/CHANGELOG.md`, `cosint/pyproject.toml` et `cosint/core/__init__.py`.
       *Fait le 15/12/2026*, en préparant la sortie : le moteur dit 0.4.1. Si la sortie a
       lieu un autre jour, la date du CHANGELOG est à corriger avant le commit public.

### §20 — Essais réels de contrôle, message « bloqué » et limite du partage (`shared/cosintModules.ts`, `shared/addons/parsers/holehe.ts`, `components/modules/moduleUi.ts`, `lib/moduleResults.ts`, `lib/shareCode.ts`)

132. **D13 exécutée — essais réels du 10/12/2026.** Faits sur la version de
     développement, depuis un VPN, avec l'accord du propriétaire, sur un profil d'essai
     (jamais le vrai profil).
     - *Recherche de pseudo complète* sur un pseudo qui a peu de comptes : **156 sites ou
       services contactés** (les 151 de `username_sites` et 5 modules de profils), 23 s
       environ, **140 à 141 sites vérifiés sur 151**, 7 comptes trouvés, 2 photos.
     - *`ip_network_report`, `domain_footprint` et `company_registries`* ont donné des
       résultats réels : réseau et plages d'adresses publiques connues, sous-domaines et
       locataire d'un domaine connu, trois entreprises du registre norvégien (Finlande,
       Tchéquie et Pologne ont répondu sans résultat, comme prévu).
     - *`email_footprint`* sur une adresse d'essai : les quatre sources (Libravatar,
       Mailvelope, GitHub, Google Public DNS) ont répondu normalement, sans blocage, et
       rien de public n'existe pour cette adresse. Le propriétaire a jugé que « rien de
       public » est un vrai résultat.
     - *Holehe* : 78 sites « limités » sur 117 (66,7 %) et 0 simple erreur, en
       fonctionnement normal (décision 133).
     - *Badge « Jamais essayé en réel »* : posé par D12 sur `ip_network_report`,
       `domain_footprint`, `company_registries` et `email_footprint`, il est **retiré** de
       ces quatre modules : `NEVER_TRIED_LIVE_MODULES` (`shared/cosintModules.ts`) est
       vide. Le mécanisme existe encore (badge du Market, infobulle du menu, ligne de
       l'assistant) pour un futur module livré sans essai réel ; aucun module ne le
       porte. Le statut « à cocher vous-même » **ne change pas** (décision 128).
     - *Limite vue* : 10 à 11 sites de `username_sites` restent « sans réponse claire »
       (6 derrière Cloudflare ou un captcha, 3 sans réponse HTTP, 1 page non reconnue
       par les règles). L'application n'en garde que le nombre, pas les noms. Les retirer
       de la liste la ferait passer sous 150 sites : le module ne serait plus livré
       (décision 69).

133. **Un module bloqué ne dit plus « Aucun résultat » ; seuil Holehe à 90 %.**
     - *Message* : quand un site bloque un module (trop de requêtes, captcha, Cloudflare,
       robots, mur 403…) et que rien n'est trouvé, seul le message « bloqué par le site »
       s'affiche. On ne sait pas s'il y avait des résultats : « Aucun résultat » n'est
       plus dit. Cela vaut pour **tous** les modules et **toutes** les raisons, et aussi
       pour le quota du moteur rangé en `degraded` sans résultat. La cible est redite
       dans le message (« <module> : bloqué par le site (<raison>) pour « <cible> » »),
       car « Aucun résultat pour … » la nommait. Le décompte des modules sans résultat ne
       compte plus les modules bloqués. Un module qui répond vide sans blocage dit
       toujours « Aucun résultat pour … ».
     - *Exception* : les messages de problème sont plafonnés à 3. Si le plafond coupe le
       message « bloqué », « Aucun résultat » reste affiché : un lancement n'est jamais
       sans retour.
     - *Limite* : Instaloader rend un statut « erreur » (« rate-limited »). Il n'est pas
       compté « bloqué », mais ce n'est pas un « Aucun résultat » non plus.
     - *Holehe* : quand **au moins 90 %** des sites répondent « trop de requêtes » et
       qu'**aucun compte** n'est trouvé, l'add-on rend le statut « bloqué » (raison
       « trop de requêtes »). Jamais « bloqué » si une ligne du lanceur est illisible, ou
       si le résumé annonce des sites utilisés sans résultat lisible : un compte a pu être
       perdu, le statut reste partiel. Sans compte, entre la moitié (exclue) et 90 % : le
       statut reste partiel, comme avant ; sous la moitié : rien trouvé. Avec au moins un
       compte : partiel si plus de la moitié des sites sont limités ou si une ligne est
       illisible, sinon normal.
     - *Seuil* : fixé par le propriétaire le 10/12 à 90 %, au lieu de « plus de la
       moitié » (demande du 09/12). Raison : en fonctionnement normal, le lanceur range
       déjà environ deux tiers des sites parmi les « limités » (il y range aussi toute
       exception réseau). La capture du 09/11 donnait 76 sites sur 117 ; la mesure réelle
       du 10/12 (une passe, depuis un VPN) donne **78 sur 117 (66,7 %)**, dont **0**
       simple erreur. La marge est d'environ 23 points : à 90 %, une recherche sans
       compte trouvé dans ces conditions n'affiche pas « bloqué ». Avec « plus de la
       moitié », presque toute recherche sans compte l'aurait affiché, souvent à tort.
       Le seuil est la constante `quotaBlocked` de `finish()` (`holehe.ts`).
     - *Limites connues* : le taux en vrai blocage (relances en série) n'a pas été
       mesuré. Un poste hors ligne range toutes ses requêtes dans « limité » et affiche
       donc aussi « bloqué (trop de requêtes) ».

134. **Limite du partage : documentée, non corrigée.** Décision du propriétaire :
     écrire la limite, sans changer le code. Elle est écrite dans `SECURITY.md` (section
     « Force du code de partage »).
     - *Faits* (`lib/shareCode.ts`) : le code `XXXX-XXXX-XXXX` a 12 caractères d'un
       alphabet de 32 symboles, soit **60 bits** d'entropie (décisions 13 et 14, section
       « Codes de partage & crypto »). Le serveur de signalisation reçoit deux noms de
       salle dérivés du code par un HKDF-SHA-256 simple : celui du document (préfixe
       `cosint-`) et celui du salon d'attente (préfixe `cosint-lobby-`). Le sel
       (`COSINT-v1`) et les contextes sont publics, dans le code source. La clé du salon
       d'attente est dérivée du même code ; la clé du document est un secret de session
       aléatoire, remis après l'admission. En accès « Ouvert », un membre en ligne admet
       sans question qui a le code.
     - *Conséquence* : qui voit un nom de salle (l'exploitant d'un serveur de
       signalisation ; les serveurs publics par défaut ne sont pas exploités par COSINT)
       peut essayer tous les codes jusqu'à retrouver ce nom, soit environ 10¹⁸ calculs
       (2⁶⁰). Un HKDF est très rapide : ordre de grandeur, non mesuré, de plusieurs années
       sur un seul GPU et de quelques jours à quelques semaines sur une grappe. S'il y
       arrive, il a le code : il peut rejoindre le salon d'attente, voir les adresses IP
       des membres et, en accès « Ouvert », être admis au tableau.
     - *Textes corrigés* : « non réversibles » est vrai d'une seule dérivation, faux d'une
       recherche exhaustive sur 60 bits. Le texte de l'application (clé
       `diag.signalingHint2`) et la décision 69 de la section v1.3 (serveurs de
       signalisation) ne le disent plus ainsi.
     - *Parades écrites* : accès « Sur approbation » ou « Privé (verrouillé) » plutôt
       qu'« Ouvert » ; serveur de signalisation auto-hébergé (`server/`) ; régénérer le
       code en cas de fuite ; ne pas traiter un code de partage comme un secret durable.
     - *Pistes pour plus tard, sans engagement* : dériver les deux noms de salle par un
       KDF lent (PBKDF2 avec beaucoup d'itérations, natif dans WebCrypto ; scrypt et
       Argon2 demandent une bibliothèque), une fois par ouverture de tableau. Cela change
       les noms de salle : un poste 2.0 et un poste 1.x ne se retrouveraient plus, d'où un
       sel versionné (`COSINT-v2`). Autre piste : allonger le code (16 caractères, 80
       bits), en gardant acceptés les anciens codes de 12 caractères.

### §21 — Rangement complété : « Par date de l'événement », « Désencombrer », aperçu (`lib/arrange/declutter.ts`, `lib/arrange/buckets.ts`, `lib/arrange/modes.ts`, `flow/arrangeRun.ts`, `flow/useAutoArrange.ts`, `components/board/ArrangeMenu.tsx`, `components/board/ArrangePreview.tsx`, `store/arrangePrefs.ts`, `shared/arrangeModes.ts`)

Suite du §13. Pas de montée de version : format `.trace` v7 et réglages (version 11)
inchangés, aucune dépendance ajoutée.

135. **D4 et D6 tranchées : sept modes et un aperçu (D2 c, 09/12).** Le propriétaire a
     retenu « toute la version complète » : « Par date de l'événement » (D6),
     « Désencombrer » et l'aperçu avant d'appliquer (D4) entrent dans la 2.0. La décision
     91 les rangeait hors périmètre ; elle est corrigée.
     - *Menu ▾* : Intelligent, Par liens, Par type et famille de fichier, Par date de mise
       sur le tableau, Par date de l'événement, les tranches « Une colonne par » (Auto,
       jour, semaine, mois), En grille, un trait, Désencombrer, un trait, puis la case
       « Aperçu avant d'appliquer ». Un clic sur « Ranger » lance toujours Intelligent
       (décision 17). Le clic droit et le menu natif donnent les sept modes, avec le trait
       avant Désencombrer et sans l'option. Une seule liste (`shared/arrangeModes.ts`)
       alimente les trois menus.
     - *Aperçu : un réglage par poste.* Champ `preview` de `cosint:arrangePrefs`, décoché
       par défaut, à côté de `bucket` (décision 102) : jamais dans le tableau partagé ni
       dans les réglages. Une valeur écrite avant, sans `preview`, se relit « faux » : la
       version du format reste 1. Chaque écriture relit l'objet stocké et ne change que
       son champ, si bien qu'une fenêtre n'efface pas le choix d'une autre. La case vaut
       pour tout lancement (bouton, Ctrl+Maj+L, menu ▾, clic droit, menu natif) et ne
       ferme pas le menu.

136. **Désencombrer : écarter ce qui se chevauche, sans rien ranger**
     (`lib/arrange/declutter.ts`). Un élément qui ne chevauche rien ne bouge jamais.
     - *Détection au chevauchement strict* (aire non nulle, marge 0) : deux bords qui se
       touchent ne comptent pas.
     - *Pose à 30 px au moins de tout autre élément.* C'est la garantie du moteur de
       rangement (`autoLayout.ts`), et la distance sous laquelle les zones de clic des
       poignées de lien se recouvrent ; les mesures de taille varient aussi. L'écart entre
       0 (détection) et 30 (pose) rend la 2ᵉ passe nulle et ne touche jamais une paire qui
       ne se chevauche pas.
     - *Qui reste, qui bouge* : les gros éléments (aire d'au moins 180 000 px²) restent
       d'abord, puis le plus ancien (ordre d'ajout), puis par position et identifiant : le
       résultat ne dépend pas de l'ordre de l'entrée. Le plus récent est posé sur le point
       libre le plus proche de la grille (22 px ; une grille de moins de 1 px vaut 22),
       dans un rayon de 4 096 px.
     - *Fonction pure, à part.* Elle n'appelle pas le moteur des autres modes : son repli
       « grille ajustée » réorganiserait une zone encombrée et, hors zone, figerait toute
       la partition dès qu'un seul élément changerait de zone.
     - *Portée* : la sélection si elle compte au moins 2 éléments, sinon tout le visible.
       Un élément masqué par un filtre ne bouge jamais, mais reste un obstacle : un
       élément visible posé sur lui est écarté, sinon le chevauchement reviendrait au
       retrait du filtre. Les zones ne bougent ni ne grandissent. Un membre garde sa zone
       (cadre intérieur), un élément hors zone n'y entre pas ; sans place, un membre reste
       où il est.
     - *Aucune question* sur les éléments sans lien : il ne « range » pas. Un seul Ctrl+Z.
     - *Limites assumées* : au-delà de 4 096 px, un élément hors zone est posé sous sa
       colonne. Dans une grille de résultats dont les rangées se recouvrent, la fiche du
       dessous part vers le trou libre le plus proche au lieu de pousser la grille, car on
       ne bouge jamais un élément qui ne chevauche rien (décision 139).

137. **Par date de l'événement : des colonnes par tranche, pas une échelle de temps**
     (`lib/arrange/buckets.ts`, `lib/arrange/modes.ts`).
     - *Même placement que la date d'ajout* (sous-colonnes, 12 colonnes par rangée, ordre
       imposé, même question sur les éléments sans lien) : seul le champ de date change.
       Les colonnes vont de gauche à droite, du fait le plus ancien au plus récent ; la
       colonne « Sans date » vient en dernier, par ordre d'ajout. Une zone n'est jamais
       agrandie.
     - *Date d'une fiche* : le début résolu de sa datation (`eventTimingOf(node).start`).
       Une fourchette ou une durée est donc rangée à sa première date, comme sur la frise.
       Dans une colonne : début, fin, titre, identifiant.
     - *Pourquoi des tranches* : une échelle de temps proportionnelle serait démesurée sur
       des années (même raison que la décision 103). Seules les tranches non vides
       deviennent des colonnes.
     - *Auto* : jour, puis semaine, puis mois, chaque palier étant pris s'il donne 12
       colonnes au plus ; sinon, **année**. L'année n'existe qu'en Auto de ce mode : le
       choix du menu reste jour, semaine ou mois.
     - *Heure locale du poste.* Les dates avant 1970 et les années 0 à 99 sont acceptées.
       Une date de module à minuit UTC peut tomber la veille selon le fuseau, comme sur la
       frise.
     - *Rien de daté* : le message dit qu'il n'y a rien à ranger par date de l'événement
       (avec une sélection : aucun élément sélectionné et visible n'a de date d'événement).

138. **Aperçu avant d'appliquer** (`flow/useAutoArrange.ts`, `flow/arrangeRun.ts`,
     `components/board/ArrangePreview.tsx`).
     - *Rien n'est écrit pendant l'aperçu.* Chaque élément à déplacer apparaît en
       pointillés à sa future place (une zone à agrandir, à sa future taille), la vue se
       cadre sur le résultat, et une barre en bas du canevas porte « Appliquer » et
       « Annuler ». Entrée applique, Échap annule (jamais pendant une saisie, ni quand un
       menu ou une fenêtre est ouvert). « Appliquer » écrit exactement ce qui était montré,
       en une fois : un seul Ctrl+Z. Relancer un rangement remplace l'aperçu. La question
       sur les éléments sans lien est posée **avant** l'aperçu. Les pointillés n'entrent
       jamais dans l'export PNG.
     - *Surveillance par `observeDeep`* sur la map des éléments et celle des liens
       (`watchBoardEdits`), comme `useBoardData`, et **non** par `doc.on('update')` : cet
       événement réagit aussi aux morceaux de fichiers reçus des pairs et à la méta, et
       un pair qui enverrait une image fermerait l'aperçu pour rien.
     - *Fermeture automatique, avec un message selon la raison* (`previewCancelledKey`) :
       un élément ou un lien ajouté, déplacé, modifié ou supprimé (par soi ou par un pair),
       ou un autre document (partage reconfiguré) : « le tableau a changé pendant
       l'aperçu » ; un filtre changé, le passage à la Chronologie ou le tracé d'un lien :
       « Aperçu annulé. » (l'affichage a changé, pas le tableau) ; la perte du droit
       d'édition : « vous ne pouvez plus modifier ce tableau ». La même vérification est
       refaite au clic sur « Appliquer ».

139. **Ctrl+Z ferme l'aperçu ; « La sélection est déjà rangée » ; pas de poussée en
     chaîne** (`flow/arrangeRun.ts`, `i18n/parts/arrange.ts`). Décisions du propriétaire
     du 09/12 (22 h).
     - *Ctrl+Z pendant un aperçu.* Il remplace « Ctrl+Z défait la dernière modification,
       puis l'aperçu s'annule tout seul », qui suivait la spécification. Les fantômes ne
       sont pas une modification du tableau : Ctrl+Z, ou la flèche « Annuler » de la barre
       du haut, **ferme l'aperçu**, comme le bouton « Annuler » de la barre d'aperçu (la vue
       d'avant revient, sans message). Un 2ᵉ Ctrl+Z défait la dernière modification. La
       flèche reste active pendant un aperçu, même si rien n'est à annuler. « Rétablir » ne
       change pas : s'il agit pendant un aperçu, le tableau change et l'aperçu se ferme avec
       « le tableau a changé » (`undoOrClosePreview`, `canUndoOrClosePreview`).
     - *Message avec une sélection* : quand un mode ne déplace rien et que la portée est une
       sélection (au moins 2 éléments visibles), le message est « La sélection est déjà
       rangée : rien à déplacer. » (clé neuve `arrange.tidySelection`). Sans sélection, ou
       avec une seule fiche : « Le tableau est déjà rangé », comme avant. Désencombrer avait
       déjà son propre message.
     - *Pas de « poussée en chaîne » pour Désencombrer* (décision conservée). Question posée
       au propriétaire : faire pousser la grille de résultats dans l'axe du recouvrement ?
       Non : cela ferait bouger des fiches qui ne chevauchent rien. La limite de la décision
       136 est gardée, et n'est pas une fonction à annoncer.

### §22 — Journal des recherches et garde de réception (`lib/lookupLog.ts`, `lib/lookupLogExport.ts`, `sync/model.ts`, `sync/roleGuard.ts`, `components/modules/LookupLogPanel.tsx`, `flow/BoardView.tsx`, `main/windows.ts`, `tests/roleGuardLoops.test.ts`)

Deux sujets liés : la garde de réception, corrigée pour tout le tableau, et le journal des
recherches, qui s'y appuie.

140. **Correctif du n°103 de la v1.4 : la garde de réception ne jugeait rien.** L'origine
     d'une mise à jour reçue est l'objet `Room` de y-webrtc, pas `provider`
     (`readSyncMessage(…, room)`). La garde (`sync/roleGuard.ts`) ne jugeait donc
     **aucune** transaction reçue en production depuis la 1.4, 1.9.2 comprise. Elle est
     corrigée pour **toutes** les racines du tableau (fiches, liens, commentaires, rôles,
     clés de partage, types personnalisés, journal), pas seulement pour le journal ; seule
     la racine `files` (données des images, adressées par leur contenu) n'est pas gardée :
     décision Q1 du propriétaire, 09/12. Sept correctifs vont ensemble, jamais l'un sans
     les autres :
     1. *Origine reconnue.* `isRemoteOrigin(origin, provider)` est vrai pour `provider` ou
        pour la `Room` de ce `provider`. L'annuleur du gardien suit les deux
        (`trackedOrigins`). Jamais `!transaction.local` : le chargement IndexedDB et la
        réinjection de l'état au changement de partage seraient jugés.
     2. *Rôle de l'auteur jugé sur un instantané d'avant la transaction.* Sinon : boucle de
        révocations au transfert d'admin, et auto-promotion d'un membre qui écrit
        `adminId = lui` dans la même transaction.
     3. *Pile du gardien vidée après sa propre révocation.* Sinon la valeur révoquée restait
        dans `Y.encodeStateAsUpdate`, envoyée à chaque arrivant et réécrite sur disque.
     4. *Une clé de partage ou un rôle réécrits à leur valeur d'avant ne sont pas jugés* :
        c'est la forme d'une révocation faite par un autre poste. Sauf si la valeur est un
        type Yjs (un `Y.Text` de même JSON reste jugé).
     5. *Plafond de 3 révocations par auteur et par poste, toutes cibles* (décision 141).
     6. *Un poste visiteur ne juge que les clés de partage et les rôles* (décision 141).
     7. *« Politique inconnue » (garde permissive) seulement si le document n'a jamais eu de
        clé `adminId`.* Effacer `adminId` (une suppression seule, jamais révoquée : n°144 de
        la revue v1.5) puis se déclarer admin ne marche plus chez un poste qui rouvre le
        tableau. Limite : un arrivant au document vide reste permissif jusqu'à la première
        clé `adminId` reçue.
     - *Boucles en sommeil en 1.9.2.* Deux boucles de révocations existaient déjà, en
       sommeil parce que la garde était éteinte : entre postes visiteurs, et entre éditeurs
       aux vues divergentes des rôles. Allumer la garde les aurait réveillées.
       `tests/roleGuardLoops.test.ts` les cherche systématiquement : un réseau qui relaie
       tout comme y-webrtc, l'origine `Room`, 8 jeux de postes, 18 sortes d'écriture, 11
       formes de livraison, 4 ordres de clientID. L'usage légitime (changements de rôle,
       transfert d'admin, édition) est joué sur 72 combinaisons de postes et d'ordres, sans
       aucune révocation.
     - *Elle ne vaut qu'entre postes 2.0*, et seulement si un poste 2.0 a le tableau ouvert :
       une copie locale peut être modifiée, et un poste en 1.9.2 ne juge rien.
     - *Limites du modèle, inchangées.* Les transactions à plusieurs auteurs ne sont jamais
       jugées (synchro initiale, historique : n°112 de la revue v1.4). Un client modifié
       passe donc en un coup, en joignant à son écriture la structure d'un clientID
       fantôme, ou en annonçant un `user.id` usurpé dans l'awareness. y-webrtc applique un
       message d'awareness sans vérifier qui l'envoie : un client modifié peut faire passer
       un éditeur pour un visiteur chez les autres postes (l'usurpation peut durer après son
       départ) et faire annuler partout une modification légitime, admin compris (au plus 3
       fois par auteur et par poste). La garde ne l'empêche pas.

141. **Anti-boucle : au plus 3 révocations par auteur et par poste, gardé avec son prix.**
     Une révocation est elle-même une écriture. Deux postes officiels qui ne jugent pas un
     auteur de la même façon révoquent chacun la révocation de l'autre, sans fin. Leurs vues
     divergent à cause des rôles, de l'admin, d'un auteur inconnu, ou de l'awareness, qui
     associe un clientID à un `user.id` sans contrôle. Chaque poste révoque donc au plus
     **3 fois un même auteur** (clientID), quelle que soit la cible, par installation de la
     garde (`MAX_REVOCATIONS_PER_AUTHOR`). Aucune boucle n'est possible, quelle qu'en soit la
     cause. Mesuré dans les tests : au pire 56 messages avec 3 postes et 126 avec 4 (seuil
     empirique de 3n³, pas une borne démontrée).
     - *Décision du propriétaire* : le plafond est **gardé**, avec son prix.
     - *Prix* : rien ne distingue un poste honnête aux vues divergentes d'un attaquant. Un
       client modifié obstiné passe donc au 4ᵉ essai, et la 4ᵉ écriture d'un éditeur
       rétrogradé dont l'interface est en retard est acceptée. Un glissement de fiche en
       cours au moment d'une rétrogradation garde en général sa dernière position (sans le
       plafond : une boucle). Quand les postes divergent, le plafond les fait converger, et
       l'écriture interdite peut alors l'emporter partout, admin compris.
     - *Poste visiteur* : il ne juge que les clés de partage et les rôles. Sans cela, ses
       révocations de fiches, qui sont des écritures de visiteur, se répondraient entre
       visiteurs (6 080 révocations en 2 s à la relecture du 10/12). Prix : sans éditeur ni
       admin en ligne, la copie d'un visiteur garde une écriture de fiche faite par un client
       modifié, jusqu'à ce qu'un éditeur ou l'admin la reçoive **seule** (mêlée à une synchro
       à plusieurs auteurs, elle n'est jamais jugée).

142. **D14 (a) — Journal des recherches : un journal de travail, indicatif, non probant**
     (choix du 09/12).
     - *Ce qu'il est* : une entrée par recherche qui a quitté le poste, écrite par les
       éditeurs et l'admin seulement. Un visiteur n'a ni bouton, ni lien, ni panneau, ni
       case dans l'export `.trace`. Le panneau dit « indicatif, non probant » : les heures
       sont celles de chaque poste, et la garde de réception ne vaut qu'entre postes 2.0
       (décision 140).
     - *Données personnelles* : les valeurs cherchées sont souvent des données personnelles.
       Elles sont copiées chez **tous** les membres du tableau, visiteurs compris, qui ne
       voient pourtant pas le journal : la phrase d'information (bandeau à la première
       ouverture du panneau, puis toast à la première recherche inscrite tant que le bandeau
       n'est pas validé) ne les atteint pas. Une entrée ne contient que des codes (état par
       outil, raison de blocage, code d'erreur), jamais le texte d'une erreur ni la dernière
       ligne d'un add-on, qui peuvent contenir la cible.
     - *`.trace`* : le journal est **exclu par défaut**. Pour un éditeur ou l'admin dont le
       journal n'est pas vide, une fenêtre propose « Inclure le journal des recherches (N) »,
       décochée, avec un avertissement ; un visiteur, ou un journal vide, exporte
       directement. Le `.trace` n'est pas chiffré : avec la case, il contient les valeurs
       cherchées. Le champ `lookupLog` est facultatif et ignoré par la 1.9.2 : la version du
       format reste 7. À l'import, les entrées sont reprises, marquées « importées », dans la
       limite du plafond (les plus récentes sont gardées).
     - *Notification de fin de lot* (fenêtre pas au premier plan) : des nombres seulement,
       ni cible, ni titre de tableau, ni nom de module. Le texte est fabriqué par le
       processus principal à partir d'entiers vérifiés (`main/windows.ts`).
     - *Exports CSV et Markdown* neutralisés. Les noms de fichier proposés n'ont ni cible ni
       titre de tableau (`journal-AAAA-MM-JJ`), car Windows garde les noms de fichiers en
       historique. Limite connue : la neutralisation CSV ne protège que le début d'une
       cellule.
     - *Racine `Y.Array` `lookupLog`* d'objets JSON figés, jamais modifiés : la seule racine
       `Y.Array` du document. Une suppression d'entrée venue d'un autre poste n'a pas
       d'auteur (aucune horloge n'avance) : la garde la contrôle à part, avant toute sortie,
       et la répare par des copies insérées. Un seul poste restaure d'abord (le plus petit
       clientID éditeur ou admin), les autres après 3 à 5 s, au plus 3 fois par entrée et par
       poste.
     - *Purge par époque*, par l'admin seul : `meta.lookupLogPurge = { epoch, at, by, count }`,
       clé de partage réservée à l'admin. Une suppression n'est légitime que pour une entrée
       d'une époque plus ancienne ; seules les entrées de l'époque courante sont restaurées
       (une entrée d'époque plus grande est forgée : seul l'admin fait monter l'époque). La
       ligne « Journal purgé par … » reste. La suppression atteint chaque membre à sa
       connexion au tableau ; chaque poste 2.0 qui a le tableau ouvert compacte alors sa base
       IndexedDB (au plus une fois toutes les 30 s par tableau).
     - *Purger n'est pas effacer du disque.* Restent : la copie d'un membre qui ne se
       reconnecte plus (exclu, partage révoqué), les `.trace` exportés avec la case, les
       exports CSV et Markdown, les postes restés en 1.9. Supprimer une fiche puis purger le
       journal n'efface pas non plus la valeur de l'historique local du tableau (base
       IndexedDB du poste) : elle peut rester dans les fichiers de stockage du tableau, même
       après la compaction, jusqu'à leur réécriture ou la suppression du tableau. Constaté aux
       essais réels du 10/12 (la valeur était encore dans le fichier LevelDB du profil après
       la suppression de la fiche et la purge).
     - *Plafond* : 5 000 recherches distinctes ou 4 Mio. Au-delà, plus rien n'est inscrit (un
       message, une fois par tableau ouvert), et jamais de coupe automatique : ce serait une
       suppression, que la garde restaure.
     - *Limites connues* :
       - un tableau d'avant la 1.4 resté partagé n'a pas d'administrateur : personne ne peut
         y purger le journal. Un ancien tableau **solo** sans administrateur déclaré reçoit
         son utilisateur comme admin à l'ouverture (sans message, non annulable par Ctrl+Z,
         jamais sur un tableau connecté) : il peut alors purger son journal ;
       - **supprimer** la clé de purge est une suppression seule, sans auteur, jamais
         révoquée (n°144 de la revue v1.5) : l'époque redescend, les entrées d'époque
         ancienne pas encore effacées réapparaissent et la ligne « purgé par » disparaît.
         *Conséquence* (revue du 15/12/2026) : sur un journal déjà purgé une fois, un membre
         au client modifié, même visiteur, qui supprime cette clé peut aussi effacer les
         entrées écrites depuis la purge, dans la même transaction ou dans une suivante.
         `lostLookupLogEntries` lit l'époque **après** la transaction : elle est retombée à 0,
         donc ces entrées ne sont plus « de l'époque courante » et rien n'est restauré.
         Constaté sur le réseau simulé des tests (admin et éditeur gardés : 0 restauration ;
         témoin sans la clé : restauré). *Décision du propriétaire* : documenté dans la 2.0,
         corrigé après. Piste : la garde retient l'époque la plus haute déjà vue, qui ne
         redescend jamais ;
       - une purge forgée dans une transaction à plusieurs auteurs, qui monte l'époque, n'est
         pas révoquée ;
       - une recherche coupée par la fermeture du tableau n'inscrit rien, et son bilan est
         oublié sans notification ;
       - sous 900 px de large, les colonnes Opérateur et Durée du journal sont masquées et
         l'heure de la recherche est coupée par l'ellipse (la date reste lisible). Limite
         connue, non corrigée.
     - *Non vérifié* : la garde (décision 140), le plafond (décision 141), la purge et la
       restauration des entrées n'ont jamais été essayés entre de vrais postes. Les tests
       jouent un réseau simulé qui relaie tout comme y-webrtc, ou y-webrtc sur le
       `BroadcastChannel` d'un banc Node ; la purge n'a été essayée que sur un poste seul
       (essais réels du 10/12/2026, décision 132). Restent à voir : deux postes 2.0 et un
       poste 1.9.2 (changements de rôle en direct, transfert d'admin), trois postes dont un
       client modifié, la découverte WebRTC entre deux PC, l'ouverture d'un tableau solo
       d'avant la 1.4 (qui devient admin) et l'import d'un `.trace` avec journal dans une
       vraie 1.9.2 (le test ne fait que figer le contrat). Les notifications de fin de lot
       n'ont pas été contrôlées en réel : nombre de notifications, clignotement et retour de
       la fenêtre au clic ; installeur NSIS, version portable et Linux. Une recette
       multi-postes est prévue avant la sortie.

### §23 — Barre du haut du tableau (`components/board/board.css`, `components/board/TopBar.tsx`)

143. **La barre du haut se resserre par paliers : le champ de recherche cède d'abord.**
     Défaut antérieur au journal des recherches, trouvé par le contrôle de celui-ci. Dès
     110 % de zoom ou en fenêtre réduite, le bouton « Accueil » était recouvert par le champ
     de recherche, et un clic dessus ouvrait la recherche. À 173 % avec beaucoup de membres,
     « Exporter » et « Paramètres » sortaient de l'écran.
     - *Cause* : `.bd-topbar__left` (`flex: 1 1 0 ; min-width: 0`) tombait à 0 px quand la
       droite (`min-width: max-content`) et le champ de recherche prenaient toute la largeur.
       Son contenu passait sous le champ, qui ne rétrécissait jamais.
     - *Correction* : la gauche a un plancher de 96 px (Accueil, ›, un bout de titre). Le
       champ de recherche, seul élément qui peut rétrécir, descend jusqu'à sa loupe (34 px) ;
       son libellé se masque selon la largeur **du champ** (`@container`, 109 px) et non
       celle de la fenêtre. Puis la droite se resserre selon la largeur de la fenêtre
       (1 024 px divisés par le zoom) : jusqu'à 840 px, écarts de 4 px et libellé de la
       connexion plafonné à 90 px ; jusqu'à 760 px, « Partage » réduit à son icône ; jusqu'à
       680 px, pastille de connexion réduite à son point. Aucun bouton n'est caché : les
       noms accessibles (`aria-label`) et les infobulles restent. Pas de nouveau réglage.
     - *Mesures* : un banc monte le vrai composant avec le vrai CSS. Un balayage continu de
       580 à 1 060 px par pas de 4 px (5 445 mesures : français, anglais et polonais, tableau
       et chronologie, éditeur et visiteur, avec et sans journal, solo, 3 et 8 membres) ne
       trouve aucun défaut. Sur l'application réelle, en solo, de 100 à 173 % : un vrai clic
       au centre d'« Accueil » à 173 % et à 120 % ramène à l'accueil sans ouvrir la
       recherche.
     - *Limites* : à 173 %, le titre du tableau est réduit à environ 44 px (il reste lisible
       à 100 % et dans son champ éditable). Les paliers sont calés sur le pire cas (polonais,
       8 membres, journal) : en solo, la pastille de connexion est plafonnée un peu plus tôt
       que nécessaire. Trois à huit vrais membres n'ont pas été essayés sur l'application
       réelle (partage = connexions réelles) : seul le banc les monte.

### §24 — Mailvelope retiré, rangement autour de la fiche centrale (`cosint/modules/email_footprint/`, `lib/radial.ts`, `lib/autoLayout.ts`, `lib/treeLinkScore.ts`, `lib/arrange/modes.ts`, `flow/arrangeRun.ts`, `flow/useAutoArrange.ts`, `flow/BoardView.tsx`)

La numérotation passe de 143 à 145 : le n°144 est déjà celui de la revue v1.5 (garde de
réception et suppressions seules), cité par `SECURITY.md` et par les tests.

145. **E-mail : la source Mailvelope est retirée (13/12/2026).** `email_footprint` 1.1.0
     n'interroge plus le serveur de clés Mailvelope : plus de recherche de clé OpenPGP, plus
     d'empreinte, de date ni de nom de clé. Il reste 3 sources et 4 requêtes au plus ;
     l'adresse en clair ne part plus que vers GitHub.
     - *Pourquoi* : décision du propriétaire ; la condition du n°70 (« un résultat réel par
       source vu par un mainteneur ») n'allait pas être remplie pour cette source. Elle
       reste ouverte pour Libravatar et GitHub.
     - La règle stricte sur la clé (n°127) devient sans objet ; la limite IDNA 2003 sur
       l'adresse saisie demeure. `openpgp_key_lookup` (keys.openpgp.org) reste au Market.

146. **Rangement autour de la fiche centrale, fiche de départ comprise (15/12/2026).**
     Choix du propriétaire entre trois prototypes : le A, « anneaux et secteurs », réservé
     aux groupes d'au moins 8 fiches.
     - *Quand* : modes Intelligent et Par liens, hors zone, groupe relié de 8 à 150 fiches,
       « presque en arbre » (jusqu'à 4 liens de plus que l'arbre, puis un par groupe de 4
       fiches). Si les groupes qui s'y prêtent dépassent ensemble 240 fiches, aucun ne prend
       cette forme. Les petits groupes, les étoiles simples, les graphes très maillés, les
       groupes trop grands ou trop allongés et le contenu des zones gardent les formes
       existantes : deux formes peuvent cohabiter sur un tableau.
     - *Ce que cela change* (Intelligent, trois tableaux d'essai, avant → après) : fiches
       traversées par un lien 5, 4 et 5 → 0 ; croisements 7, 5 et 15 → 1, 0 et 1 ;
       étiquettes cachées 9, 16 et 11 → 0. Le prix : zoom 0,77, 0,40 et 0,60 → 0,55, 0,34
       et 0,49.
     - *Fiche de départ* : « Ranger » juste après une recherche (barre, raccourci, menu de
       l'application, tous les modes) range aussi la fiche de départ, si la sélection est
       encore exactement celle posée par la recherche (aucune fiche ni aucun lien ajouté ou
       retiré) et si cette fiche n'a aucun lien, même masqué, vers autre chose. Dans une
       zone ou masquée par un filtre, elle ne bouge pas. Elle n'est jamais sélectionnée :
       Suppr, glisser et clic droit ne la touchent pas. « Ranger la sélection » (clic droit)
       vise toujours la sélection seule.
     - *Deuxième recherche sur la même fiche* : la fiche de départ a déjà d'autres liens,
       donc seuls les nouveaux résultats sont rangés (3 et 17 fiches traversées sur deux
       essais ; 0 en cliquant d'abord dans le vide). Gardé pour la 2.0 par décision du
       propriétaire, avec l'astuce dans le guide ; à revoir ensuite.
     - *Limites* : ajouter une fiche puis ranger à nouveau redessine souvent tout le groupe
       (dans 52 % des cas d'essai, la médiane des fiches bouge de plus de 500 px, contre
       22 % avec l'arbre) ; 3 à 6 % des groupes sont nettement plus étalés que nécessaire ;
       une zone voisine d'un grand groupe trouve parfois moins de place pour s'agrandir ;
       une fiche à trois parents laisse souvent un croisement ; le groupe est ancré sur sa
       fiche la plus reliée, pas toujours celle de départ ; jusqu'à 0,35 s sur un tableau de
       230 éléments avec zones.
     - *Contrôles* : 4 000 graphes au hasard et 500 tableaux complets sans chevauchement ni
       exception, deuxième passage sans mouvement. Essai dans l'application avec une fausse
       recherche hors ligne : 17 résultats, aucune fiche traversée, un seul Ctrl+Z.
