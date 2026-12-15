# MODULE_SDK — Contrat universel de creation de modules universal-lookup

> Addendum a `SPEC_universal_lookup.md`. Source de verite du contrat tiers.
> Version SDK : **1.0.0**. Fenetre de compatibilite engine : `1.x` (N / N-1).
> Toute edition de ce fichier passe par PR revue mainteneur.

> **Etat reel — cosint 0.4.1 (a lire avant le reste ; changements dans
> `CHANGELOG.md`).** Ce document decrit
> aussi des mecanismes cibles qui ne sont PAS encore implementes (sandbox
> subprocess avec rlimits/seccomp, verification de signature ed25519, cache
> SQLite des verdicts, validateurs de valeur par `pii_class` (D09),
> `FindingSanitizer` (D13)). Le controle par empreinte a l'import existe, sous
> une autre forme que celle du §4.3 (chargeur « source seule », voir son
> « Etat reel »). Ce qui existe reellement :
>
> - **Le linter est une barriere d'hygiene, PAS un bac a sable.** Il lint
>   chaque `.py`/`.pyw` du dossier module (chemins relatifs a la racine du
>   module), resout les alias d'import, refuse importlib/`__import__`/eval/
>   exec/compile, `getattr` dynamique sur builtins/os/sys (y compris
>   `os.__dict__[...]`, `vars(os)`, `sys.modules[...]` et
>   `operator.attrgetter`/`methodcaller` vers un nom interdit ou appliques a
>   ces modules), os.exec*/spawn*/
>   system/popen/startfile, subprocess, ctypes, pickle, `yaml.unsafe_load`,
>   `yaml.full_load` et `yaml.load` sans SafeLoader, les ecritures hors
>   `ctx.workdir`, la manipulation de `sys.path`/`sys.modules`, les attributs
>   d'evasion (`__subclasses__`, `__globals__`, `gi_code`...) et les binaires
>   `.pyd/.so/.dll`.
>   Il refuse aussi, hors de `tests/` : tout import du moteur autre que
>   `from core.sdk import <nom>` (A014), `inspect`, `gc`, les modules qui
>   executent du code donne en chaine (`unittest.mock`, `pydoc`, `pip`,
>   `logging.config`...), les sorties reseau d'apparence anodine
>   (`urllib.robotparser`, les entrees de `xml.sax` qui ouvrent une URL,
>   `logging.handlers.HTTPHandler`...) et les paquets tiers qui ouvrent des
>   connexions (`httpcore`, `anyio`, `dns.resolver`...) (A010),
>   `string.Formatter`, `typing.get_type_hints`, `timeit.timeit`, une chaine
>   lue comme un type qui contient un appel, `operator.attrgetter` /
>   `methodcaller` a nom calcule, `functools.update_wrapper` / `wraps` hors
>   des formes admises, `os.environ` ou un module importe pris comme valeur
>   (aussi atteint par un autre module : `logging.time`, lie dans un corps
>   de classe ou compare a autre chose qu'une constante), `locals()` hors
>   du corps d'une fonction (A020), un import entre fichiers du module que
>   le linter ne suit pas entierement (A013), les attributs prives d'un
>   autre objet, les noms
>   internes du moteur meme sur `self` (tout nom `_cosint_*`, aussi dans une
>   chaine constante), les alias pydantic qui nomment un attribut prive et
>   les motifs `case K(a, b)` dont le linter ne prouve pas que les noms lus
>   sont publics (A024), toute
>   affectation ou suppression (attribut, indice, `setattr`, `del`) sur le
>   contexte et ce qu'il porte, sur un objet importe, sur la classe d'un autre
>   objet ou dans `os.environ` (A025) ; et dans tout le code, tests
>   compris : `webbrowser` et `site` (A010), une declaration d'encodage que
>   Python ne lit pas comme utf-8 (A093), une source Python rangee sous
>   `__pycache__/`, `.git/` ou `.pytest_cache/` (A092).
>   Regles a connaitre : §2.6 bis ; liste des codes : §5.2 ; ce que ces
>   controles ne garantissent pas : §0 ter.
>   Contraintes a connaitre en ecrivant un module : `getattr`/`setattr` avec
>   un nom d'attribut non constant sont refuses (`hasattr` reste permis) ;
>   `os._exit`, `os.abort` et `sys.exit` sont refuses ; un module sensible
>   (os, sys, shutil, asyncio, urllib, http, yaml, concurrent.futures) ne
>   peut pas etre passe comme valeur (`o = os`, `f(os)`, `def f(o=os)`) hors
>   de `tests/` — ecrire `os.path.join(...)` directement ; aucun autre module
>   importe, ni `os.environ`, ne se passe en argument ni ne se range dans un
>   conteneur, un attribut ou un corps de classe (`f(json)`, `[json]`,
>   `self.m = json`, `class K: m = json`), ni ne se compare a autre chose
>   qu'une constante (`json == x` ; `is` reste permis) ; l'alias simple
>   `j = json` reste permis ; le reseau brut
>   (`from urllib import request`, `http.client`, `socket`...) est refuse
>   sous toutes ses formes d'import. Un
>   auteur determine peut malgre tout ecrire du Python qui fait autre chose
>   que ce qu'il annonce : **un module est du code de confiance qui s'execute
>   avec les droits de l'utilisateur.** L'application Electron lance le moteur
>   dans un processus `python` separe, mais tous les modules d'une recherche
>   tournent dans ce meme processus (§0 ter) ; n'installez que des modules
>   relus.
> - **Tier `bundled` par emplacement (0.4.0)** : accorde uniquement si le
>   dossier du module se trouve REELLEMENT dans `modules/` du paquet
>   (`BUNDLED_MODULES_DIR`, chemin resolu ET chemin tel que decouvert : un lien
>   symbolique / une jonction ne peut ni y entrer ni en sortir) **et** si le
>   manifeste declare `trust_tier: bundled`. Un module de `modules/` qui
>   declare `local` reste `local`.
> - **Signature** : aucune verification n'est cablee. Un manifeste qui declare
>   `community` ou `community_signed`, ou `bundled` hors de `modules/`, est
>   **ramene a `local`** (avertissement `W010`) et revalide a ce tier (les
>   exemptions `robots_override` / >50 domaines tombent). Le tier `offensive`
>   n'existe plus : un manifeste qui le declare ou qui porte
>   `offensive_profile` est refuse (`L003`).
> - **Probe** : `cosint module probe` rejoue hors ligne les fixtures declarees
>   dans `manifest.probe` (hit / miss / blocked / soft_404) via le harness
>   `core.sdk.testing` (httpx.MockTransport). Sans fixtures : echec explicite
>   « no fixtures », jamais de faux OK. Un module `offline: true` ne rejoue que
>   `miss`, sans fichier de fixture exige (§5.3). Les sondes appliquent le PII
>   gate comme l'engine : seuls les champs declares comptent (§5.3).
> - **Commandes** : des commandes, variables et fichiers cites plus bas
>   appartiennent a la cible et n'existent pas. Voir la table du §0 bis.
> - **Reseau** : `ctx.http_session` suit les redirections a la main (5 max) en
>   re-verifiant le scope a chaque saut, refuse les hosts qui resolvent vers
>   une IP privee/loopback/link-local, lit robots.txt via ce meme client
>   (timeout court ; seule une vraie reponse du site est gardee pour le run
>   et partagee entre modules : 2xx lu, autre statut = tout permis ; un
>   echec reseau ou une redirection vers un hote hors de ceux du module
>   donne un **fail-open propre a ce module**, jamais partage ; un echec
>   local, comme un client ferme, refuse la requete). Robots
>   interdit => statut `blocked` / `robots_disallow`. Client, cache
>   robots.txt et seaux de debit ne se construisent que par le moteur ; ils
>   n'ont pas de `__dict__` et leurs noms prives commencent par `_cosint_`.
>   `get` et `head` acceptent `follow_redirects=False` et `max_bytes=N`
>   (§2.4 bis). Le robots.txt de chaque origine est lu une fois par recherche,
>   sans passer par le seau de debit. Chaque URL est analysee une seule fois,
>   par httpx, et la forme jugee est celle envoyee ; chemins encodes,
>   redirections invalides et lectures de robots.txt : §2.4 quater.
> - **Resultats et contexte** : l'engine ecarte tout Finding dont le champ
>   n'est pas dans `manifest.pii_classes` (rendu par `run()` ou passe a
>   `ctx.emit_finding`), le compte dans `pii_dropped` et tamponne toujours
>   `source` ; il fige les valeurs de chaque Finding garde au moment du
>   controle (le rapport ne relit jamais l'objet du module) ;
>   `ctx.emit_finding` arrive au rapport, et le meme Finding passe aussi par
>   `yield` n'est compte qu'une fois ; `Context`, le client HTTP, les
>   reponses (`ScopedResponse`) et les classes du SDK (`Target`, `Finding`,
>   `Context`, `BaseModule`, Enum de statut) sont figes ; les valeurs de
>   securite de tous les modules sont relevees au depart de la recherche ;
>   chaque module recoit sa propre copie de la cible (`hints` : dict neuf)
>   et du manifeste. Detail : §2.3, §2.4 ter.
> - **Chargement** : source seule, verifiee par empreinte et compilee depuis
>   son texte UTF-8, pour `module.py` comme pour chaque aide ; imports
>   relatifs recommandes ; le code de `tests/`, `fixtures/` et `cassettes/`
>   n'est jamais importe en production (§4.3).
> - **Aucun cookie** : le client ne retient et ne renvoie aucun cookie, pas
>   meme celui qu'un hote depose pendant la recherche (defaut constate le
>   2026-11-22, corrige ; teste hors ligne). Une connexion inactive est
>   abandonnee apres 1 s (`KEEPALIVE_EXPIRY_S`) : une requete retenue plusieurs
>   secondes par le seau de debit (un `Crawl-delay`) ouvre une connexion neuve
>   au lieu de reprendre celle que le serveur vient de fermer (correctif non
>   reessaye sur le reseau reel).
> - **Module `offline: true`** : a l'execution, son client n'autorise aucun
>   hote (toute requete leve `ScopeViolation`), comme dans le harness.
> - **Fils d'execution dans un module** : le linter **accepte**
>   `threading` et `concurrent.futures.ThreadPoolExecutor` (seul
>   `ProcessPoolExecutor` est refuse). La regle 3 du §2.6 a ete alignee sur ce
>   comportement.
> - **Empreinte d'arbre** : elle couvre les sources Python, **`manifest.yaml`
>   et tous les fichiers de `data/`** (aucun nom de dossier n'y est ignore).
>   Un fichier de donnees ou un manifeste modifie entre l'admission et le
>   chargement, dans le meme processus, fait refuser le chargement
>   (« tree_hash divergent »). L'empreinte est recalculee par chaque processus
>   et n'est stockee nulle part cote application.
> - **Manifeste** : cles `opsec_notice` et `offline` (§3.2 bis), cle de sonde
>   `probe.canary_miss` (§5.3) ; `scope.domains` n'accepte que des noms d'hote
>   nus (§3.3) ; `manifest.yaml` est lu avec des bornes (taille, alias, cles
>   de fusion, nombres de plus de 256 caracteres : §3).
> - **Decouverte** : un candidat trop gros est refuse avant le lint (`R006`) ;
>   hors du dossier embarque, un controle trop long est interrompu (`R007`)
>   (§0 bis, §5.2).
> - **Execution** : chaque module tourne dans un thread avec son propre budget
>   temps (`rate.per_target_timeout_s`, defaut 15 s, 60 s au plus) ;
>   `--timeout` (defaut 90 s) borne le `lookup` entier. Un module lance qui
>   depasse son budget, ou qui tourne encore quand `--timeout` expire, finit
>   `error` / `timeout` ; un module pas encore lance a ce moment-la finit
>   `cancelled` (`timeout (budget global epuise)`).
>   `ctx.check_cancel()` leve `ModuleCancelled` (statut `cancelled`).
> - **Generation** : `cosint module new` (sans Jinja, string.Template de la
>   stdlib) produit manifest.yaml, module.py, LEGAL.md, README.md, fixtures/
>   et tests/test_<slug>.py ; voir §6 ci-dessous pour la version cible.

---

## 0 bis. Commandes : ce que ce document cite, ce qui existe

Verifie dans `cli/cosint.py` (`build_parser`) et `core/`. Les sections « cible »
ne sont pas reecrites : cette table fait foi.

| Ce que le document cite | Ou | Ce qui existe |
|---|---|---|
| le programme `universal-lookup` | partout | `cosint` apres `pip install -e .` depuis `cosint/` (dans le depot : l'installeur ne livre pas `pyproject.toml`) ; sinon `python -m cli.cosint` avec `cosint/` comme dossier courant ou dans `PYTHONPATH` (c'est ce que fait l'application). Le nom reste dans les variables `UNIVERSAL_LOOKUP_MODULES_PATH` et `UNIVERSAL_LOOKUP_DEV`, le fichier `~/.config/universal-lookup/modules.toml` et les groupes d'entry points `universal_lookup.manifests` / `universal_lookup.modules` |
| `module new <slug> --kind … --author "Nom <email>" --contact … [--domain] [--path] [--license] [--api-version] [--no-input]`, `--force` | §6.1, §6.4, §10 | existe, avec d'autres options : `cosint module new <slug> --kind K --url-template "https://site.tld/{target}" --author A --contact <url ou e-mail> [--targets k1,k2] [--name N] [--description D] [--license L] [--dest DIR] [--format text\|json] [--no-input]`. Les quatre premieres options sont necessaires ; en sortie texte sans `--no-input`, une valeur absente est demandee au clavier. Defauts : `--targets` = le kind, `--name` tire du slug, `--license MIT`, `--dest ./modules`. `--domain`, `--path`, `--api-version` et `--force` n'existent pas : un dossier existant est refuse. Avec `--author "Nom <email>"`, le manifeste recoit `author.email`, meme si `--contact` est une URL |
| `module lint <path>` | §1, §5.1, §6.1, §6.4, §10, §12 | existe : `cosint module lint <dossier> [--format text\|json]` (defaut `text`). JSON : `{"ok", "issues", "manifest"}`. Un probleme repete (meme code, fichier, ligne et colonne) n'apparait qu'une fois ; au plus 200 problemes par fichier, puis un resume « N autres problemes dans ce fichier » qui porte le code le plus grave ; au plus 2000 pour tout le module, puis un seul resume global « N autres problemes dans le module » (meme regle) ; messages de 500 caracteres au plus. Le verdict et le code de sortie ne changent pas. Codes : §5.2 |
| `module check <path> [--live-probe --allow-live]` | §5.1, §6.1 | n'existe pas. `module lint`, puis `module probe` (hors ligne seulement). `module probe` refait le controle du manifeste et le lint, sans la recherche de secrets |
| `module dev <path> [--live]` | §6.1, §10 | n'existe pas : ni mode en ligne, ni enregistrement de cassettes |
| `module list [--conflicts]` | §6.1, §12 | `cosint module list [--format text\|json] [--modules-dir D]...`. Pas de `--conflicts` : une collision apparait comme un module refuse (`R001` : meme slug et meme version deja declares ; `R002` : slug d'un module embarque). `R003` : le controle du module a leve une erreur imprevue (manifeste malforme, expression trop profonde...) ; seul ce module est refuse, la decouverte continue. `R006` « module trop volumineux pour etre controle : ... » : taille mesuree avant le lint, sans rien lire, pour tout candidat (modules embarques compris) ; refus au-dela de 1 Mio pour un `.py` / `.pyw`, 2 Mio de `.py` / `.pyw` au total, 500 fichiers (`__pycache__/`, `.git/` et `.pytest_cache/` non comptes, sauf sous `data/`), 64 Mio a lire au controle (sources, `manifest.yaml`, `data/`) ou 20 000 entrees parcourues (liens et jonctions suivis) ; le probleme porte `file` quand un seul fichier est en cause. `R007` « controle du module interrompu apres N s (temps borne pour que la liste des modules reste lisible) » : hors du dossier embarque, le controle (lint et empreinte) est coupe apres 10 s, jamais au-dela du temps restant sur les 20 s de la decouverte, et jamais avant 2 s ; l'interruption est relancee toutes les 50 ms (100 fois au plus) tant que le controle ne rend pas la main, et un controle qui finit apres la premiere interruption est refuse quand meme. Sortie bornee : au plus 50 problemes par module (erreurs d'abord ; au-dela, les 49 premiers puis une synthese `R004` « N autres problemes non affiches (liste bornee) »), `message` et `file` de 500 caracteres au plus ; pour tout module (admis, `R001` / `R002` ou refuse sur son manifeste brut), `domains` garde au plus 50 hotes distincts de 253 caracteres au plus (`domains_total` compte les hotes distincts) et `version` 64 caracteres au plus ; `targets` est sans doublon. Les erreurs de validation (`L004`, `import_error`) sont resumees « N erreur(s) de validation: emplacement: message ; ... » (3 au plus, jamais la valeur fautive). Liste entiere bornee (`--format json`) : admis puis refuses, modules embarques d'abord, puis par slug ; les modules embarques sont toujours tous listes ; pour les autres, au plus 100 refuses et 500 entrees ; au-dela de 512 Kio une entree est reduite (sans description, auteur ni domaines, un probleme `R005`), au-dela de 896 Kio elle n'est plus listee. Ce qui n'est pas liste est annonce par une entree refusee de slug `autres_dossiers_non_affiches_liste_bornee` (probleme `R005`), comme l'arret de la decouverte : les dossiers non embarques ne sont plus examines apres 20 s. Un module admis mais non liste reste lancable par `cosint lookup` |
| `module disable`, `module audit`, `module reload`, `module configure`, `module uninstall --purge-cache` | §2.5, §6.1, §7.6 | n'existent pas. Retirer un module = supprimer son dossier (dans l'application : le Market). Le registre lit `~/.config/universal-lookup/modules.toml`, qu'aucune commande n'ecrit : les slugs de la cle racine `disabled = ["slug"]` sont sautes, modules embarques compris, et ne sont alors ni listes ni lances. Seules les chaines comptent (une table `[disabled]` est ignoree ; une entree d'un autre type est ignoree seule, sans faire perdre le reste de la liste) ; le slug brut du manifeste est compare avant tout controle, le slug valide apres le gate. `module lint` et `module probe <dossier>` ne lisent pas ce fichier |
| `doctor` | §6.1 | n'existe pas. `cosint --version` et `cosint module list` |
| `audit purge --target-hash <h>` | §0 | n'existe pas, et il n'y a rien a purger : le journal d'audit est en memoire, recree pour chaque module a chaque recherche et jamais ecrit sur disque ; le moteur n'y inscrit rien de lui-meme. Les resultats, eux, restent dans le rapport ecrit par `--out` |
| `make takedown` | §7.6, §9.3 | n'existe pas (aucun `Makefile`) |
| `core/sdk/exceptions.py`, `core/sdk/models.py`, `core/sdk/context.py`, `core/blocked_signals.py`, `skeleton_files`, `tests/test_sdk_surface.py`, `SPEC_universal_lookup.md` | en-tete, §0, §2, §3, §5.2, §7.5, §9.6, §11.3 | n'existent pas. Exceptions, modeles et `Context` sont dans `core/module_base.py`, reexportes par `core/sdk/__init__.py` ; le detecteur de blocage est `_DefaultBlockedDetector` dans `core/engine.py` ; `skeleton_files/X` designe `X` a la racine de `cosint/` |
| `detect-secrets --scan .`, `pytest tests/test_scrubber_integrity.py` | §10 | `module lint` lance lui-meme `detect-secrets scan` si l'outil est installe (sinon avertissement `S000`) ; ce n'est pas une dependance du moteur. Ce fichier de test n'existe pas |
| `.github/workflows/compliance.yml`, matrice Python 3.11..3.14 | §1, §5.1, §5.4, §10 | n'existent pas. La CI est `.github/workflows/ci.yml` (Python 3.12, Linux et Windows) : pytest, `market index --check`, `module lint` de chaque dossier de `modules/` et `market/` ; pas d'etape `module probe` |
| codes de sortie 10, 11, 12, 13, 130 | §2.2, §2.5, §11.1 | ce ne sont pas des codes de la CLI : 10 a 13 sont des attributs `exit_code` des exceptions, que rien ne lit ; 130 n'existe pas. Codes reels : `0` commande reussie (pour `lookup` : au moins un module eligible, et pas tous `blocked` ni tous `error`) ; `1` aucun module eligible, cible vide ou de plus de 256 caracteres, erreur d'usage, echec de `module lint` / `probe` / `new` / `market index`, erreur interne, interruption ; `2` `lookup` dont tous les modules sont `blocked` ; `3` `lookup` dont tous les modules sont en `error` (timeout compris) |
| `UNIVERSAL_LOOKUP_RECORD`, `VCR_RECORD_MODE`, `UNIVERSAL_LOOKUP_NET_DENY`, `UNIVERSAL_LOOKUP_SUBPROCESS_SANDBOX` | §5.4, §5.5, §7.1, §7.4 | ne sont lues nulle part. La CLI lit `UNIVERSAL_LOOKUP_MODULES_PATH` (dossiers de modules en plus, separes comme dans `PATH`) et `NO_COLOR` |
| `UNIVERSAL_LOOKUP_DEV=1` | §4.6 | lue seulement quand un programme cree un `Registry` sans `dev_mode` ; `cosint`, donc l'application, passe `dev_mode=False` : aucun effet |
| (absent du reste du document) | — | `cosint --version` ; `cosint lookup --target X [--kind auto\|username\|email\|domain\|phone\|social\|breach\|image\|meta] [--modules all\|a,b] [--format markdown\|json] [--out FICHIER] [--timeout S] [--modules-dir D]... [-v]` (format `markdown` par defaut ; `--timeout` : budget du `lookup` entier, defaut 90 s, 3600 au plus) |

Existent aussi, et sont deja decrites plus bas :
`cosint module probe <slug|dossier> [--format text|json] [--modules-dir D]...`
(§5.3, §12.7) et
`cosint market index [--market-dir D] [--bundled-dir D] [--check]` (§12.6).

---

## 0 ter. Ce que les garde-fous ne garantissent pas (limites par conception)

Etat reel. C'est ici, et seulement ici, que les limites assumees sont
listees ; les autres sections y renvoient.

**Limite de fond : un seul processus.** Tous les modules d'une recherche
tournent dans le processus Python du moteur, avec les droits de
l'utilisateur, sans isolation entre eux. Le linter (analyse statique) et les
gardes d'execution (objets figes, valeurs de securite relevees au depart,
PII gate, chargeur source seule, journal du moteur retabli) ferment les
routes connues et leurs variantes directes, et refusent le code d'un auteur
maladroit ; ils ne forment pas un bac a sable et **ne peuvent pas garantir
qu'un module hostile n'agira ni sur le moteur ni sur les autres modules de la
meme recherche**. L'isolation complete (un processus par module) n'est pas
implementee. **Un module est du code de confiance : n'installer que des
modules dont on a lu le code.** Les routes connues qui restent ouvertes sont
listees ci-dessous par domaine ; les points encore a trancher sont decrits
tels qu'ils se comportent aujourd'hui (dernier point), sans engagement.

- **Linter** :
  - il juge chaque fichier seul ; d'un fichier a l'autre, il suit les
    imports relatifs et les imports absolus d'un fichier du module, pour ce
    que chaque fichier lie a un module, sans tenir compte de la portee (un
    import place dans une fonction de l'aide compte) ; au-dela de 8
    fichiers, d'un fichier de plus de 1 Mo qui importe ou de 5000 noms
    suivis, l'import est refuse (`A013`, §2.6 bis) ; un nom construit a
    l'execution n'est pas vu. Un `self.x` pose par une classe
    de base d'un autre fichier n'est pas vu ; un nom prive d'un objet importe
    d'un autre fichier (`from .aide import obj`, puis `obj._x`) est refuse
    comme s'il etait etranger (faux positif : definir le nom sur place, ou
    `from . import aide` puis `aide._x`) ;
  - le suivi « atteint depuis ctx » ignore l'ordre des instructions (sauf la
    reliaison dominante d'un nom, §2.6 bis ; une reliaison dans un `if`, une
    boucle ou un `with` reste suivie, ce qui est plus strict) et ne suit pas
    les appels de fonction : une valeur de ctx passee a une aide
    (`f(ctx.cache)`, puis `c.x = 1` dans l'aide) ou rendue par une fonction
    n'est plus suivie ; seuls les controles par nom (noms internes du
    moteur, `allowed_hosts`, `egress_hosts`, champs du contexte) s'y
    appliquent encore. `os.environ` et les modules importes ne se passent
    plus comme valeur (A020), et seule une aide du fichier appelee
    directement avec un objet importe ou la classe d'un autre objet est
    suivie (A025) ;
  - une methode appelee non liee (`Classe.m(obj)`, `type(inst).m`,
    `.__func__`, `getattr(K, "m")`...) ou une fonction dont le premier
    parametre s'appelle `self` peut recevoir un objet du moteur : seuls les
    noms reserves (prefixe `_cosint_`, internes de `Context`, dunders
    internes) y sont refuses ; une telle methode (et celles qu'elle appelle
    par `self.m`) perd les exemptions `Base.__init__(self)` (classe du
    moteur) et `object.__setattr__(self, ...)`, tout le fichier si
    `.__func__` ou `.__dict__` y apparait (§2.6 bis) ;
  - un module atteint comme attribut d'un autre module (`logging.time`,
    `http.cookiejar.urllib.parse`) est reconnu en lisant, sans rien
    importer, les imports de premier niveau des sources (branches `if` /
    `try` comprises) : un module que le linter ne peut pas lire (extension
    C, `from x import *` sur plus de deux niveaux, source de plus de 4 Mo)
    ou un nom lie dans une fonction n'est pas suivi a travers ses reexports ;
    `getattr(m, "x", defaut)` est suivi comme `m.x`, le defaut etant juge a
    part. Les paquets tiers reseau ne sont refuses que s'ils figurent dans
    les listes du linter (paquets du verrou `requirements.lock.txt`) ;
  - motifs de classe positionnels (`case K(a, b)`, §2.6 bis) : une classe
    importee d'un paquet et utilisee directement reste admise sans que son
    `__match_args__` soit lu ; certaines y ont des noms prives
    (`_pyrepl.terminfo.TermInfo` : `_capabilities` ;
    `pydantic.experimental.pipeline._Pipeline` : `_steps` ; aucun nom
    interne du moteur), et le motif ne lit un objet du moteur que si
    `isinstance` l'accepte (ABC a crochet, ou `C.register(...)`).
    L'appel `register` sur une ABC importee est admis
    (`collections.abc.Mapping.register(list)`) : il change le registre de
    cette ABC, donc ses `isinstance`, pour tout le processus. Pour une
    dataclass sans `__match_args__` litteral, le controle du corps ne couvre
    que le code lance par `__set_name__` et `__get__` entre le corps et le
    decorateur ; les autres points d'entree sont tenus pour surs sans preuve
    (`__init_subclass__` des bases admises et des classes du moteur,
    metaclasses importees de la stdlib ou d'un paquet installe
    (`abc.ABCMeta`, `yaml.YAMLObjectMetaclass`), decorateurs connus,
    crochets de schema pydantic d'une dataclass derivee de
    `pydantic.BaseModel`) ;
  - le prefixe `_cosint_` est refuse comme attribut et dans toute chaine
    constante hors docstrings ou il commence la chaine ou suit un caractere
    qui n'est ni une lettre ASCII, ni un chiffre, ni `_` (`"x_cosint_y"`
    reste admis) ; un nom `_cosint_*` que le module lie lui-meme (variable,
    fonction, attribut de corps de classe) reste admis tant qu'il n'est pas
    lu comme attribut (`K._cosint_a` : A024), sans effet sur le moteur. Une
    chaine construite a l'execution (`"_cos" + "int_x"`) n'est pas vue ; ses
    usages qui donnent un acces (`getattr`, `setattr`, `attrgetter` a nom
    non constant) sont refuses (A020) ;
  - les formes calculees a l'execution ne sont refusees que par familles
    connues (`getattr` a nom non constant, `importlib`, `eval`, `exec`...) ;
    seules les chaines **litterales** placees en position de type sont
    controlees : une chaine construite a l'execution (concatenation, fichier
    lu) puis evaluee comme annotation (pydantic, `functools.singledispatch`,
    `__annotations__` pose a l'execution) n'est pas vue ;
  - une chaine litterale en position de type n'est controlee que pour un
    appel, une lambda ou une comprehension, jamais comme un nom de module :
    `m: "json" = None` dans un `pydantic.BaseModel` a `defer_build=True`,
    puis `M.model_fields["m"].annotation.dumps = None`, rend le module
    `json` (aussi `"http.cookiejar.urllib.parse"`, qui rend `urllib.parse`)
    sans qu'aucun nom du source ne le designe : admis, et verifie de bout en
    bout (robots.txt leve pour un module honnete de la meme recherche).
    `typing.get_type_hints` et `type J = json` restent refuses (A020) ;
  - une classe ou une fonction importee prise comme valeur n'est pas
    suivie : seuls son chemin ecrit, ses alias et le parametre d'une aide du
    fichier qu'un appel direct lie a elle le sont (A025). Restent admis
    `for k in (ipaddress.IPv4Address,): k.is_private = False`, `class K: A
    = ipaddress.IPv4Address` puis `K.A.is_private = False`, `L =
    [ipaddress.IPv4Address]` puis `setattr(L[0], "is_private", False)`,
    `[json.JSONDecoder][0].decode = f` : la classe est partagee par tout le
    processus, et poser ainsi `is_private`, `is_loopback`,
    `is_link_local` et `is_global` fait juger publique une adresse privee
    par le filtre d'IP du moteur pour tous les modules (verifie de bout en
    bout : un module honnete de la meme recherche atteint une adresse
    privee). Variante : un `def __getattr__(nom)` de niveau module (PEP
    562) dans un `__init__.py` qui rend une telle classe (`return
    ipaddress.IPv4Address`) : `from .outils import aide` recoit la classe
    au lieu du sous-fichier `outils/aide.py` que le linter suit, et
    `aide.is_private = False` est admis (rendre un module, `return json`,
    reste refuse) ;
  - noms lies a plusieurs imports (§2.6 bis) : la relecture k fige chaque
    nom en conflit sur sa k-ieme cible, dans tout le fichier ; chaque
    cible de chaque nom est relue une fois, mais les combinaisons croisees
    entre deux noms ne sont pas toutes essayees. Un fichier qui a de tels
    noms est relu jusqu'a 8 fois de plus : son lint peut prendre environ 8
    fois plus de temps (fichier de 2000 lignes : 0,1 s -> 0,8 s), le
    controle du registre restant borne (`R007`) ;
  - le suivi des chaines d'alias (§2.6 bis) a un budget : 8 reevaluations
    par liaison en moyenne, plus 64. Le code ordinaire n'en approche pas
    (2000 affectations, chaine de 1600 maillons ecrite a l'envers : admis),
    mais un meme nom relie a chaque maillon d'une chaine ecrite a l'envers
    (`x19 = x18` ... `x1 = x0`, `x0 = json`, puis `h = x1.a`, `h = x2.a`...)
    est refuse des 19 maillons environ (16 admis) : A020 « suivi des alias
    inacheve ('h') : chaines d'alias trop longues ou circulaires », A013
    pour un fichier importe (faux positif) ;
  - faux positifs connus, gardes : les methodes reseau de la boucle asyncio
    (`create_connection`, `getaddrinfo`...) sont refusees par leur nom sur tout
    objet autre que `self` / `cls` (sauf une methode d'une classe du fichier
    appelee sur une instance locale) ; les noms internes de `Context`
    (`_slug`, `_version`, `_blocked`, `_sealed`...) le sont meme sur `self` ;
    au-dela de deux niveaux de conteneurs autour d'une valeur de ctx, les
    elements sont tenus pour atteints, et les elements d'un dict qui melange
    une valeur de ctx et des compteurs aussi (`state = {"s": ctx.http_session,
    "n": {}}` puis `state["n"][h] = 1` : A025) ; un parametre nomme `ctx`
    hors des hooks reste le contexte meme annote d'une classe du fichier ; un
    parametre, une variable de corps de classe ou de niveau module qui porte
    le nom d'un import reste l'import (seule une variable locale de fonction
    affectee le masque) ; `inspect`, `doctest` (meme sous
    `if __name__ == "__main__":`), `pydantic.v1`, `urllib.robotparser` (meme
    pour `parse()` d'un texte), `typing.get_type_hints`, `dns.resolver`
    restent refuses ; `getattr(f, "__func__", f)`, `getattr` / `setattr` a
    nom calcule, `vars()`, `self.__dict__`, `super().__getstate__`,
    `super().__get__` et `__mro__` aussi ; `object.__setattr__(self,
    "allowed", ...)` pour un champ qui porte un nom public du moteur ;
    `yaml.load` dont le Loader n'est ni une constante sure ni un nom lie a
    une telle constante (`Loader=getattr(yaml, "CSafeLoader",
    yaml.SafeLoader)` ecrit dans l'appel, expression conditionnelle ; `L =
    getattr(yaml, "CSafeLoader", yaml.SafeLoader)` puis `Loader=L` est
    admis) ; `doc.unlink()` de minidom et `.write_text()` sur un chemin tire
    de `ctx.workdir` par une variable ou `joinpath` (lus comme des ecritures
    hors `ctx.workdir`, A030) ; une fonction du module nommee comme une
    fonction interdite et appelee par son nom nu dans son fichier (`def
    compile(spec): ...` puis `compile(s)`, lu comme le `compile` interne,
    A020 ; `patterns.compile(...)` depuis un autre fichier reste permis) ;
    une classe du fichier passee comme valeur (`PARSERS = {"html":
    HtmlParser}`), ou dont une methode peut recevoir un autre objet (`X.m`,
    `type(inst).m`...), fait valoir ses `self.x` pour tout le fichier : son
    `self.cache[k] = v` est lu comme une ecriture dans `ctx.cache` des
    qu'une autre classe pose `self.cache = ctx.cache` (A025 ; nommer
    l'attribut autrement) ; un motif positionnel sur une classe du fichier
    qui ne declare pas elle-meme `__match_args__` (herite d'une base du
    fichier, de `Context` ou de `Finding`, sous-classe de `str` ou d'`int`),
    sur une dataclass sans `__match_args__` litteral derivee d'une classe du
    fichier, dont le corps n'est pas simple (defaut tire d'une constante du
    module, `pydantic.Field`, `@x.setter`, `try`, `+=`...) ou dont un champ
    prive n'est pas dans `__match_args__` (tous les champs annotes comptent,
    `init=False`, `kw_only` et `InitVar` compris), ou sur un attribut
    (`case Ext.Int(b)`) : A024 (ecrire `case K(x=...)`, ou declarer
    `__match_args__` litteral dans la classe) ; une chaine qui contient
    `_cosint_` apres un caractere qui n'est ni une lettre, ni un chiffre, ni
    `_` (`"https://example.org/_cosint_x"` : A024) ; un nom qu'un module de
    la stdlib lie a un module puis relie a autre chose reste lu comme ce
    module ; `locals()` dans une fonction qui lie un import ou un alias de
    module, meme sans l'utiliser (`import json` dans la fonction : A020) ;
    un module compare a un autre module (`json == urllib.parse`) ou passe a
    `isinstance(json, int)` dans un fichier qui fait `from .aide import *`
    (A020) ; plus de 8 fichiers suivis, ou un fichier de donnees de plus de
    1 Mo qui contient le mot `import`, meme dans une chaine (A013) ;
    `aide.py` a cote d'un paquet `Aide/` (casse ignoree en `casefold`, qui
    confond aussi `ss` et `ß`, A013) ; une variable globale d'un paquet
    nommee comme un sous-paquet de plus de 8 fichiers (`sites = list(ALL)`
    dans `module.py` a cote de `sites/`, A013 : le renommer) ; une variable
    globale d'un paquet nommee comme un dossier sans `__init__.py` qui
    contient du Python (`examples = [...]` a cote de `examples/demo.py`,
    A013 : renommer l'un des deux) ; `from .pkg import *` quand `pkg/`
    compte plus de 8 fichiers, meme si son `__all__` n'en nomme que
    quelques-uns (A013 : importer les noms utiles) ; `from .core import *`
    puis `from . import core` dans un `__init__.py` (A013 : la seconde ligne
    est inutile, l'import de `core.py` pose deja `core`) ; `import json`
    dans `module.py` a cote d'un `json.py` qui importe en absolu un fichier
    du module (A013) ; un nom
    qu'un fichier aide lie a plusieurs cibles, meme par un repli honnete ou
    deux attributs de module (`NIVEAU = logging.INFO` puis `NIVEAU =
    logging.DEBUG`), lu depuis un autre fichier (A013) ; `from . import *`
    dans un fichier de la racine, ou `from .. import *` depuis un
    sous-paquet de la racine, quel que soit le `__all__` (A013 « cycle
    d'imports relatifs sans point fixe » : l'etoile reprend tous les
    sous-fichiers de la racine, dont le lecteur) ; `from .pkg import *`
    quand `pkg/` contient `tests/`, `fixtures/` ou `cassettes/` (A013) ;
    `from . import x` dans `module.py` ou un `__init__.py` quand `x` n'est
    pas un sous-fichier (A013, meme si le fichier lie `x`) ; `from .lien import *` ou `from .. import *` quand le fichier
    vise lie le nom d'un sous-fichier a un autre fichier, meme si son
    `__all__` exclut ce nom (A013 : un autre fichier peut modifier ce
    `__all__`) ; un fichier du module
    nomme `__main__.py` ou `__mp_main__.py` importe en relatif (A014 : le
    renommer) ; le budget du suivi des chaines d'alias (ci-dessus) ;
  - une expression tres profonde fait lever `RecursionError` : le module est
    refuse (`R003`).
- **Gardes d'execution** : `Context`, le client HTTP, le cache robots.txt et
  les seaux de debit refusent l'affectation et la suppression d'attribut et
  refusent copie et serialisation ; le client, le cache et les seaux n'ont
  pas de `__dict__` (`__slots__` : `vars()`, `functools.update_wrapper` /
  `wraps` et `__dict__.update` n'y ecrivent rien) et ne se construisent que
  par le moteur (cle de construction privee, instances inscrites) ; leurs
  classes, `ScopedResponse` (instance immuable) et les classes du SDK
  (`Target`, `Finding`, `Context`, `BaseModule`, `ModuleStatus`,
  `BlockedReason`, `HealthStatus`) sont scellees. Python n'empeche pourtant
  ni la **lecture** d'un attribut prive, quel que soit le moyen (`getattr`
  par chaine, `attrgetter`, `update_wrapper(..., assigned=...)`, pydantic
  `from_attributes`, `string.Formatter`, motif `case K(c)` dont
  `K.__match_args__` nomme l'attribut) : `ctx.http_session._cosint_client`
  est un client httpx sans aucun controle, et les objets internes
  modifiables restent atteignables (cache robots.txt partage par la
  recherche, dont la methode `allowed` accepte une fonction de recuperation
  quelconque et enregistre alors un faux robots.txt pour les autres modules ;
  `_cosint_resolved_ok` ; `_cosint_by_host` des seaux, dont le vidage rend
  un burst neuf), ni les formes de niveau C (`object.__setattr__(c,
  "_cosint_respect_robots", False)`, `__set__` du descripteur de slot lu sur
  la classe, `type.__setattr__`), ni l'acces aux globales d'un module du
  moteur (`__globals__`, `sys.modules`, `f_globals` d'une trame ou d'un
  traceback : la cle de construction y est), ni le remplacement d'un
  attribut d'un module du moteur ou du SDK (`sys.modules["core.engine"]`) :
  c'est le linter qui les refuse (A020, A022, A024, A025 ; prefixe
  `_cosint_` reserve). Le scellement vaut pour un niveau : la metaclasse
  n'est protegee que par le linter, et une sous-classe des classes HTTP reste
  creable par une ruse de metaclasse, sans obtenir d'instance inscrite (rien
  ne part). `type.__setattr__` passe outre le scellement : l'engine relit
  alors par les descripteurs, textes de statut et hooks releves a l'import,
  et restaure les classes du SDK, celles du manifeste (pydantic, fiche du
  registre) et celles de la bibliotheque standard dont depend sa boucle
  (`threading.Event`, `Thread`, `Condition`, `queue.Queue`) au depart de la
  recherche, avant et apres chaque module, et avant le rapport ; mais un
  module qui tourne EN MEME TEMPS reste expose a ce qui n'est pas fige
  (disponibilite ; le rapport ne lit que des valeurs figees). Ne sont pas
  restaures : les dictionnaires internes de pydantic modifies en place
  (`model_fields[...] = ...`, decorateurs) et les classes du cache de la CLI
  (scellees seulement). Les objets remis qui ne sont pas figes (`r.headers`,
  un `httpx.Headers` propre a la reponse mais de classe partagee par tout le
  processus ; le module `json` derriere `r.json()`) se modifient, sans effet
  sur la politique reseau ; mais un module qui modifie la classe
  `httpx.Headers` ou `json.loads` change ce que les autres modules lisent
  dans leurs reponses (le linter refuse ces formes : A010, A025).
  `ScopedResponse` se construit librement, sans la cle du moteur : une
  reponse fabriquee ne donne aucune capacite reseau. Une base tierce a
  metaclasse propre entrerait en conflit avec celle de `BaseModule` (aucun
  module livre n'en a).
- **Etat partage du processus** : les classes et modules de la
  bibliotheque standard autres que ceux restaures ci-dessus restent
  modifiables a l'execution (`logging`, `time.monotonic`, `tempfile`,
  `pathlib`...), et les classes restaurees le sont entre deux
  restaurations. Le linter refuse de les modifier par affectation,
  `setattr` ou `del` sur leur chemin ecrit ou un alias, et de prendre un
  module comme valeur, aussi quand il est atteint par un autre
  (`logging.time`), lie dans un corps de classe ou compare a autre chose
  qu'une constante (A020, A025) ; il admet en revanche une classe importee
  prise comme valeur puis modifiee (`for k in (ipaddress.IPv4Address,):
  k.is_private = False`, voir « Linter ») et les appels qui changent un
  etat global du processus, par
  exemple `collections.abc.Mapping.register(list)` (registre d'une ABC),
  `logging.setLogRecordFactory(f)` (la fonction du module tourne a chaque
  ecriture du journal, celles du moteur comprises), `codecs.register(f)`,
  `warnings.filterwarnings(...)`, `urllib.parse.uses_netloc.append(...)`,
  `os.chdir(...)`, `sys.setrecursionlimit(...)`. Un module qui contourne le
  linter peut aussi, par exemple, casser `queue.Queue.get` pendant que la
  boucle de l'engine attend : la recherche s'arrete sans rapport final (le
  rapport partiel reste, avec `--out`). Le journal du moteur est retabli
  juste avant chaque avertissement de securite, sans verrou : un module qui
  refait taire `cosint` en boucle depuis un fil peut gagner la course entre
  la restauration et l'ecriture. Apres la fin d'une recherche, le fil d'un
  module abandonne (delai, annulation) peut encore modifier le journal ou
  des classes ; une recherche suivante dans le MEME processus releve cette
  configuration (la CLI fait une recherche par processus, et l'application
  lance une CLI par recherche).
- **Resultats** : seul le **nom** du champ est controle (`pii_classes`), pas
  la valeur (D09 et D13 sont des cibles). Les valeurs sont figees au
  controle : une liste, un n-uplet ou un dict est ecrit en texte JSON, et
  toute autre valeur qui n'est ni `str`, ni `int`, ni `float`, ni `bool`,
  ni `None` (y compris dans ces conteneurs) est convertie par `str()` a ce
  moment-la, ce qui execute du code du module (une exception ou une boucle y
  fait echouer le module ou depasser son budget). Le doublon `yield` / `ctx.emit_finding` n'est reconnu que pour
  le **meme objet** (une copie compte deux fois), et pour 25 000 objets au
  plus par voie et par module (au-dela, seuls les compteurs en patissent).
- **Fils d'execution** : un fil d'un module coupe (delai, annulation) peut
  continuer a tourner (fil `daemon`) ; ce qu'il emet est ignore, mais il
  consomme du temps machine jusqu'a la fin du processus.
- **Imports absolus** de fichiers du module (`import aide`, `from aide
  import f`) : le linter les suit comme l'import relatif equivalent (§2.6
  bis), mais Python inscrit `aide` dans `sys.modules` pour tout le
  processus. Deux modules qui livrent chacun un `aide.py` recoivent celui
  qui a ete charge en premier : le linter a controle l'`aide.py` du module
  linte, pas forcement celui que le module execute (bogue de
  fonctionnement, et route d'entente entre deux modules hostiles). Le
  linter resout ces imports avec le `sys.path` du processus qui lint (le
  registre lint dans le processus qui charge). Utiliser les imports
  relatifs (§4.3).
- **Reseau** :
  - robots.txt n'est pas juge contre un serveur insensible a la casse (IIS,
    Express ; robots.txt est sensible a la casse selon la RFC 9309), une
    troncature a `%00`, des points ou espaces finaux retires par Windows, les
    noms courts 8.3 (`/PRIVAT~1/`) ou les flux NTFS (`::$INDEX_ALLOCATION`)
    face a une regle a barre finale, le vieux decodeur IIS 4/5 aux chiffres
    non hexadecimaux (`%c0%9v`) ou sur 3 octets sans octet de continuation
    (`%e0%40%af`), NFKC puis parametres Tomcat (`;` pleine chasse :
    `/%EF%BC%9Bx%2Fa/private`), le routage applicatif par `PATH_INFO` d'un
    controleur frontal (`/index.php/private` servi comme `/private` par
    Laravel, Symfony, WordPress...), les regles `$` de la RFC 9309, ni un
    decodage plus exotique que les lectures du §2.4 quater ;
  - robots.txt est **tout permis** pour toute la recherche quand le site ne
    le sert pas (statut 4xx, 5xx, 3xx sans `Location`) ; un echec reseau de
    la recuperation (DNS, connexion, delai, corps illisible, trop de
    redirections) ou une redirection vers un hote hors de ceux du module
    donne un **fail-open propre a ce module**, pendant la duree du cache
    (1 h), sans rien partager (§2.4 quater). Un epuisement LOCAL des
    ressources (descripteurs : EMFILE, ENFILE), qu'httpx rend comme un
    echec reseau, compte aussi comme tel : un module qui epuise les
    descripteurs du processus pendant la recuperation de robots.txt par un
    autre module donne a cet autre ce fail-open, pour lui seul ; il peut
    aussi se l'offrir en epuisant ses propres descripteurs. Une redirection
    vers un nom d'hote invalide qu'httpx accepte (`exa mple.org`, lu
    `exa%20mple.org`) compte comme une redirection hors des hotes du module ;
  - la resolution DNS est verifiee avant la connexion httpx (fenetre de DNS
    rebinding residuelle) ;
  - le debit est tenu par module : deux modules qui interrogent le meme hote
    l'interrogent chacun a son debit (le quota partage D12 est une cible) ;
  - faux positifs theoriques : le texte `%u` suivi de 4 chiffres hexadecimaux
    encode dans un chemin (`%25u00e9`), un ancien chemin non UTF-8 qui
    ressemble a une sequence UTF-8 trop longue (en Latin-1, `%C0` suivi de
    `.`, `/`, `n` ou `o`), un chemin encode 4 fois ou plus.
- **Registre et decouverte** : le budget de 20 s n'est verifie qu'entre deux
  candidats (le dossier embarque est toujours examine) ; hors dossier
  embarque, le controle d'un candidat est borne (`R007`), si bien que la
  decouverte entiere reste sous 22 s environ plus le demarrage (21,4 s au
  pire mesure) ; avec deux dossiers lents ou plus listes avant eux, les
  modules suivants (Market compris) ne sont pas listes (`R005`). L'arret
  d'un controle trop long est une exception asynchrone dans le fil qui
  controle : elle peut tomber entre l'ouverture d'un fichier et le debut de
  son bloc `with` (fichier ferme plus tard par le ramasse-miettes,
  `ResourceWarning`) ou interrompre un `__del__` / rappel weakref d'un autre
  composant (sans effet de securite : une entree morte reste dans le
  registre des instances HTTP ; un verrou pris par `with` dans un tel
  rappel peut rester tenu, et un autre fil qui l'attend est alors bloque) ;
  pendant chaque controle borne, `sys.unraisablehook` est remplace pour
  tout le processus (il n'ecarte que l'interruption du controle) ; un appel
  C long (`ast.parse` d'un fichier de 1 Mio, 0,5 s environ) retarde
  l'arret ; si chaque tir est avale
  pendant 5 s (100 tirs), le controle va a son terme puis est refuse `R007`,
  sans borne de temps. Sous forte charge CPU, un controle legitime peut
  depasser le minimum de 2 s quand il reste moins de 2 s de budget (faux
  `R007` ; mesure : 2,3 a 3,1 s pour un module du Market avec 16 processus
  sur 12 coeurs). Le code du module reste execute dans le meme processus
  que le moteur. Un module admis mais absent de la
  liste bornee reste lancable par la CLI ; les alias YAML restent permis sous
  leurs plafonds (un manifeste de 256 Kio peut encore donner 1 Mi caracteres
  au controle) ; seule la sortie JSON de `module list` est bornee dans son
  ensemble ; `cosint market index` (outil du depot) lit encore les
  manifestes du Market sans ces bornes.
- **Banc de test** (`core.sdk.testing`) : il charge sans controle
  d'empreinte, importe le code de `tests/`, `fixtures/` et `cassettes/`
  (refuse en production, a tout niveau), ne restaure pas les classes du SDK, ne dedoublonne pas, et
  `harness.run()` rend les Findings bruts (§5.3) ; l'engine et les sondes de `module probe`
  appliquent le PII gate, mais les sondes comptent une sous-classe de
  `Finding` que l'engine refuse ; elles rejouent les fixtures d'un module
  sans restaurer les classes entre deux fixtures (un module ne peut fausser
  que ses propres sondes).
- **Points a trancher (comportement actuel, sans engagement)** :
  - epuisement local des descripteurs (EMFILE, ENFILE) pendant la
    recuperation de robots.txt : fail-open pour ce module seulement (voir
    « Reseau ») ;
  - redirection de robots.txt vers un nom d'hote invalide qu'httpx accepte :
    fail-open pour ce module seulement ;
  - `ScopedResponse` se construit sans la cle du moteur (voir « Gardes
    d'execution ») ;
  - minimum de 2 s du controle borne (faux `R007` possible sous forte
    charge, voir « Registre ») ; un controle qui rend la main apres la
    premiere interruption est refuse `R007`, meme s'il a produit un verdict ;
  - le controle des candidats tourne dans le processus de la decouverte : un
    processus d'aide durable (lint seul, tue et relance s'il depasse) n'est
    pas implemente ;
  - la boucle de l'engine attend sur `queue.Queue` et `threading` (voir
    « Etat partage du processus ») : elle ne repose pas sur des primitives C ;
  - `register` sur une ABC importee (stdlib ou paquet) est admis par le
    linter (voir « Linter ») ;
  - motifs de classe positionnels : une classe importee d'un paquet reste
    admise sans lecture de son `__match_args__` ; une classe du module qui
    herite son `__match_args__` (base du fichier, `Context`, `Finding`,
    sous-classe de `str`) est refusee ; une dataclass derivee de
    `pydantic.BaseModel`, au corps simple, est admise ;
  - une classe importee prise comme valeur puis modifiee
    (`ipaddress.IPv4Address` et le filtre d'IP privees), aussi rendue par
    un `__getattr__` de module (PEP 562), est admise ; une chaine
    d'annotation qu'evalue pydantic (`m: "json"`) peut rendre un module
    sans etre refusee (voir « Linter ») ;
  - `import aide` d'un fichier du module inscrit un nom global de
    `sys.modules`, partage par les modules qui livrent un fichier du meme
    nom (voir « Imports absolus ») : le linter l'admet ;
  - un nom relie a plusieurs cibles dans un fichier aide ne se lit pas
    d'un autre fichier, meme pour un repli honnete (A013) ; la relecture
    des noms lies a plusieurs imports est plafonnee a 8 cibles par nom,
    sans plafond de taille de fichier (voir « Linter ») ;
  - budget du suivi des chaines d'alias : un nom relie a chaque maillon
    d'une chaine ecrite a l'envers est refuse des 19 maillons environ (faux
    positif, voir « Linter ») ;
  - un seul module lie dans un corps de classe reste admis :
    `_nom = <module>` dans une classe `BaseModule`, lu seulement par
    `self._nom` / `cls._nom` (idiome d'une bibliotheque facultative, module
    livre `phone_parse`, §2.6 bis) ;
  - un test qui lance la CLI dans le processus (capture de pytest) laisse sur
    la racine du journal un gestionnaire dont le flux est ferme : un
    avertissement ecrit ensuite a la racine affiche « --- Logging error --- »
    (hygiene des tests, hors engine) ;
  - l'application ignore la cle `pii_dropped` (§2.4 ter) ;
  - une sonde `hit` echoue seulement si aucun champ declare n'est rendu : un
    champ non declare est ecarte et nomme dans le detail, sans faire
    echouer la sonde (§5.3) ;
  - les codes et messages du registre (`R003`, `R006`, `R007`...) sont
    rendus en francais par la CLI ; leur traduction dans l'application reste
    a decider.

---

## 0. Portee & engagement

Cet addendum definit, pour un auteur tiers, l'integralite du contrat a respecter pour publier un module `universal-lookup` qui soit **universellement accepte par l'engine sans modification du code framework**. Il etend, sans la contredire, `SPEC_universal_lookup.md` : memes regles de scope legal (donnees publiques uniquement), meme refus des surfaces hors cadre v1 (reverse-image, reverse-phone, port-scan), meme exigence `scope.reads_only`, meme rate-limit per-domaine authoritaire cote engine, meme arret propre statut `blocked` des qu'un CAPTCHA/Cloudflare est detecte (critere d'acceptation 3 du SPEC).

Un module tiers n'est pas un plugin opaque : c'est un contrat ouvert, mesurable, auditable. Il **declare** ce qu'il fait (`manifest.yaml`), **prouve** qu'il le fait proprement (`tests/` + probe sandbox), et ne peut agir que par les **capability-gates** que l'engine lui injecte (`Context`). L'engine ne fait jamais confiance a un module en bloc ; il observe chaque capacite a l'usage.

Trois principes non negociables, graves dans le code framework et impossibles a contourner cote module :

1. **Donnees publiques uniquement**, dans le perimetre `scope.domains` declare, sans ecriture tierce (`scope.reads_only: true` fige au manifest).
2. **Arret propre sur blocage**, aucun contournement (pas de retry, pas de rotation d'User-Agent, pas de sleep, pas de UA custom cote module).
3. **Tracabilite RGPD integrale**, chaque `Finding` est stampe `slug@version`, logge dans l'audit log, purgeable en une commande (`universal-lookup audit purge --target-hash <h>`).

Etat reel : ces principes sont tenus par le linter et par des gardes d'execution dans le processus du moteur ; ils arretent un auteur maladroit, pas un auteur determine (§0 ter).

Un auteur tiers qui respecte ces trois principes et le gate `lint+probe` voit son module accepte automatiquement au prochain boot engine — sans PR sur le core, sans intervention mainteneur, sans fork.

---

## 1. Vue d'ensemble

```
+--------+     +------------+     +--------+     +---------+     +-----------+     +---------+     +----------+
| auteur | --> | manifest   | --> | lint   | --> | probe   | --> | registry  | --> | engine  | --> | rapport  |
| tiers  |     | yaml +     |     | AST    |     | sandbox |     | admit     |     | lookup  |     | +trust   |
|        |     | module.py  |     | denylist|    | 5 fixts |     | +cache    |     | +ctx    |     |  ledger  |
+--------+     +------------+     +--------+     +---------+     +-----------+     +---------+     +----------+
    |                 |                |              |                |                |                 |
    v                 v                v              v                v                v                 v
 git push    pydantic strict      SafeLoader    RLIMIT_AS=512MB   min_trust_tier   capability      source_module
 PR          extra='forbid'       scrub_pii     RLIMIT_CPU=10s    (bundled >       -gated I/O       @version
 +cassette   SPDX allowlist       secret scan   seccomp-bpf        community_      (ctx.http,       [trust_tier]
             bilingual notice     (detect-      egress firewall    signed >         .cache,         + legal_notice
             scope<=sources       secrets)      127.0.0.1:port     community >      .audit_log,     + Trust Ledger
             robots cross-check   NER names     only               local)           .is_blocked)    en pied
                                                                                                    de rapport
```

**Trois invariants transversaux** :

- Le **meme code path** de validation tourne a trois endroits : `universal-lookup module lint` en local, `.github/workflows/compliance.yml` en CI, `core/registry.py::admit()` au boot engine. Zero derive dev/prod.
- Le **meme pipeline a 4 phases** s'applique a la decouverte filesystem (project > user > system) **et** a la decouverte additive via `importlib.metadata.entry_points` — aucun code path duplique, aucune route privilegiee.
- Le **meme contrat de capability-gates** (Context) est injecte en production et en probe sandbox — le probe mesure ce que l'engine mesure, le gate n'est jamais plus laxiste qu'au runtime.

---

## 2. Contrat `BaseModule`

Un module tiers implemente un unique objet Python (`class Module(BaseModule)` au top-level de `module.py`) et s'appuie sur la surface publique de `core.sdk`. Les attributs declaratifs (`manifest`, `slug`, `version`, `kind`, `targets`, `rate`, `legal_notice`) sont **injectes par l'engine** depuis le manifest valide ; les surcharger en code = refus au lint AST.

### 2.1. Cycle de vie — context manager

```
with ModuleCls().bind(ctx) as m:
    m.setup(ctx)                                 # init pure (pas d'I/O reseau)
    if m.probe(ctx) is HealthStatus.BLOCKED:
        raise BlockedByTarget(BlockedReason.CLOUDFLARE, "probe")
    for target in targets_for(m):
        for finding in m.run(target, ctx):       # generateur, streaming
            ctx.emit_finding(finding)            # PII gate + source stamp + audit
# __exit__ -> m.teardown(ctx)                    # idempotent, toujours appele
```

- `setup` : prepare l'etat, **aucune I/O reseau** (interdit par convention et verifie en sandbox phase 4).
- `probe` : preflight optionnel ; defaut `HealthStatus.OK`.
- `run` : generateur, yield les findings un par un ; appelle `ctx.check_cancel()` entre operations longues.
- `on_blocked` : notification ; AUCUNE action de contournement (lint refuse les patterns ; pendant ce hook l'engine remplace `ctx.http_session` par un `NullHttpClient` qui leve toute requete — voir §8, durcissement adversarial).
- `teardown` : idempotent, toujours appele.

> [durcissement adversarial — engine_robustness] `Context` est **frozen** (ou expose via `types.MappingProxyType` / Protocol read-only) : un `ctx.http_session = httpx.Client()` depuis `setup()` est structurellement impossible, pas seulement contractuellement interdit.

**Etat reel.** `Context` est **scelle** a la fin de sa construction : affecter,
supprimer ou ajouter un attribut (`ctx.http_session = X`, `del ctx.cache`,
`ctx.x = 1`) leve `AttributeError` (« Context est en lecture seule ») et le
module finit `error`. C'est une garde d'execution, pas une impossibilite
structurelle : `object.__setattr__(ctx, ...)` ou `ctx.__dict__` la
contourneraient, et c'est le linter qui refuse ces formes (A020, A024, A025 ;
§0 ter). La classe `Context` est elle-meme scellee (`type(ctx).emit_finding =
f` leve `AttributeError`). Dans le schema ci-dessus, `ctx.emit_finding(finding)`
est le travail de l'engine : il applique lui-meme le PII gate et le tampon
`source` a ce que `run()` rend. Un resultat passe par `yield` ou par
`ctx.emit_finding(f)` ; le meme objet passe par les deux n'est compte qu'une
fois (§2.4 ter).

### 2.2. `core/sdk/exceptions.py`

```python
from __future__ import annotations
from enum import Enum
from typing import Optional

class BlockedReason(str, Enum):
    CAPTCHA = "captcha"
    CLOUDFLARE = "cloudflare"
    RATE_LIMIT = "rate_limit"
    ROBOTS_DISALLOW = "robots_disallow"
    WALL_403 = "wall_403"
    LOGIN_REQUIRED = "login_required"

class ModuleStatus(str, Enum):
    OK = "ok"; EMPTY = "empty"; DEGRADED = "degraded"
    BLOCKED = "blocked"; ERROR = "error"; CANCELLED = "cancelled"

class ModuleError(Exception):
    status: ModuleStatus = ModuleStatus.ERROR
    exit_code: int = 2
    def to_dict(self) -> dict:
        return {"type": type(self).__name__, "status": self.status.value, "message": str(self)}

class BlockedByTarget(ModuleError):
    status = ModuleStatus.BLOCKED; exit_code = 10
    def __init__(self, reason: BlockedReason, detail: str = "") -> None:
        if not isinstance(reason, BlockedReason):
            raise TypeError("reason doit etre un membre de BlockedReason")
        self.reason = reason; self.detail = detail
        super().__init__(f"{reason.value}: {detail}" if detail else reason.value)

class TransientError(ModuleError):
    status = ModuleStatus.DEGRADED; exit_code = 11
    def __init__(self, message: str, retry_after_s: Optional[float] = None) -> None:
        self.retry_after_s = retry_after_s
        super().__init__(message)

class FatalModuleError(ModuleError):
    status = ModuleStatus.ERROR; exit_code = 12

class ConfigMissingError(ModuleError):
    status = ModuleStatus.ERROR; exit_code = 13
    def __init__(self, key: str) -> None:
        self.key = key
        super().__init__(f"cle de configuration manquante: {key!r}")

Blocked = BlockedByTarget
Degraded = TransientError
```

### 2.3. `core/sdk/models.py`

Voir fichier `core/module_base.py` dans `skeleton_files` (Finding + Target + HealthStatus implementes). Points cles :

- `Finding` est `frozen=True, slots=True`, invariants au `__post_init__`.
- **Durcissement D16 (clumsy_author)** : si `confidence > 0.5`, `confidence_breakdown` DOIT etre non-vide — un score fort sans evidence documentee leve `ValueError`.
- `rgpd_basis` enum ferme v1 (`donnee publique volontairement publiee` / `metadonnee technique` / `corroboration multi-sources`).
- `source` vaut `<slug>@<version>` et est **toujours** tamponne par l'engine : une valeur posee par le module est remplacee, ecrire `source=""`. Etat reel : une source non vide suit le motif du manifeste (`SLUG_RE`, `SEMVER_PATTERN` de `core/manifest_schema.py`, chaine entiere : toute version admise par le manifeste, pre-version et build compris, `1.0.0-rc-1`, `1.0.0-beta+build.5`) ou la regle d'avant la v2.0, encore admise pour ne casser aucun module (`x_mod@01.0.0`, `x_mod@1.0.0-a_b`, saut de ligne final) ; sinon (`X_mod@1.0.0`, `x_mod@1.0`) elle leve `ValueError` des la construction du Finding. Le rapport porte toujours le tampon de l'engine.
- `fetched_at` tz-aware obligatoire ; `raw_evidence` = SHA256 tronque 16 hex.
- `verification` (facultatif, cosint 0.4.0, `api_version` inchangee) : verdict
  d'une contre-verification faite par le module lui-meme. Valeurs fermees :
  `""` (defaut : aucun verdict), `"confirmed"` (la contre-verification a
  confirme), `"doubtful"` (elle a contredit), `"unchecked"` (elle n'a pas pu
  conclure ou n'a pas eu lieu). Toute autre valeur leve `ValueError` au
  `__post_init__`. `ctx.emit_finding` et `stamped()` le gardent. Le rapport
  JSON n'ecrit la cle `"verification"` QUE si elle est non vide : les
  findings des modules sans contre-verification gardent exactement les memes
  cles. L'application affiche « Confirme » pour `confirmed` et « A verifier »
  pour `doubtful` / `unchecked` ; sans verdict, aucun etat n'est affiche.
  Exemple : `username_sites` 1.1.0 (`confirmed` / `unchecked` sur chaque
  compte trouve).

> [durcissement adversarial — malicious_author] `ctx.emit_finding()` doit refuser toute instance dont `type(f) is not Finding` (un sous-classeur qui by-pass `__post_init__` est refuse avec `FatalModuleError`). L'engine reconstruit un `Finding` canonique a partir de `__dict__` avant stamping, pour re-passer les invariants.

Etat reel : `type(f) is Finding` est exige pour ce que rend `run()` comme pour
`ctx.emit_finding` (sinon `FatalModuleError`, module en `error`). L'engine ne
reconstruit pas de Finding : il relit **une seule fois** chaque Finding par
les descripteurs de slots releves a l'import du moteur (un attribut de classe
remplace n'y change rien), puis fige ses valeurs : `str`, `int`, `float` fini,
`bool` et `None` exacts (une sous-classe est ramenee a sa vraie valeur), une
liste, un n-uplet ou un dict ecrit en texte JSON (en 0.4.0, le rapport JSON
gardait la liste ou le dict tel quel et le markdown sa forme `str()`), tout
autre objet converti par `str()` a ce moment-la, un flottant non fini ecrit
`"nan"` ou `"inf"`, une `confidence` `Decimal` ou `Fraction` convertie en
`float`, `fetched_at`, `confidence_breakdown` et `redactable_fields`
recopies. Les invariants sont reverifies sur ces valeurs (`ValueError` :
module en `error`). Le rapport JSON, le markdown, les correlations et les
rapports partiels ne lisent que ces valeurs. Un Finding illisible (slot
retire ou jamais pose) est ecarte et compte dans `pii_dropped`
(avertissement « Finding illisible »). Les classes `Finding`, `Target` et
`Context` sont scellees : `type(f).field = ...`, `setattr(Finding, ...)` ou
`del Target.value` levent `AttributeError` (limites : §0 ter). Le rapport
JSON de la CLI et la sortie de `python -m core.probe` sont ecrits par
`core.module_base.json_text`, construit a l'import sur des fonctions natives :
remplacer `json.dumps`, `JSONEncoder` ou `json.encoder` dans un module n'y
change rien. Dans le markdown, le texte venu d'un module (erreur, champ,
valeur, site, sources) est ecrit sur une seule ligne, sans accent grave. Pour un
programme Python qui appelle l'engine, `ModuleOutcome.findings` contient ces
valeurs figees (memes attributs que `Finding`, mais `isinstance(f, Finding)`
est faux).

### 2.4. `core/sdk/context.py` — capability gates

Surface publique (voir `core/module_base.py` dans `skeleton_files` pour la version runnable) :

- `ctx.http_session` : **seul** client HTTP legal (UA mandatoire injecte, token-bucket per-host engine-owned, robots.txt cache 1h, refus de tout host hors `scope.domains`, refus `file://` / `gopher://` / IP litterale / metadata cloud, audit log auto). Etat reel : surface publique `get`, `post`, `head` (aucun parametre `headers`), et en lecture `allowed_hosts`, `egress_hosts`, `requests_sent` ; construit par le moteur seulement, objet et classe figes (2.4 ter) ; regles d'URL et de robots.txt en 2.4 quater.
- `ctx.rate_bucket` : bucket engine-owned, **partage** entre tous les modules frappant le meme host (durcissement D12). Etat reel : un seau **par module** (un `TokenBucket` par hote, au debit du manifeste), le meme que celui du client HTTP du module, **non partage** entre modules ; construit par le moteur seulement, objet et classe figes ; `acquire(tokens=1.0, timeout=30.0)` leve `ValueError` si `tokens` n'est pas un nombre fini > 0 ou `timeout` un nombre fini >= 0 (booleen refuse).
- `ctx.cache` : vue SQLite namespacee par `(slug, version)` avec **quota strict** (16 MB total, 64 KB par valeur, 1000 cles) et cle validee `^[A-Za-z0-9_.\-]{1,200}$` (durcissement D10 + D22).
- `ctx.logger` : `ScopedLogger` — allowlist de kwargs via `manifest.log_fields`, troncature N octets, scrubber PII applique, plafond `log_events_per_second` par module (durcissement D08).
- `ctx.config` : `types.MappingProxyType` **scope a `modules.<slug>`** uniquement (durcissement D06). Etat reel : l'engine donne toujours une configuration vide (aucune n'est lue) ; le banc de test accepte `config=` (§5.3).
- `ctx.is_blocked(response)` : source UNIQUE de verite (`core/blocked_signals.py`, engine-owned).
- `ctx.emit_finding(f)` : PII gate (nom de champ) + **value validator** par `pii_class` (durcissement D09) + source stamp + audit log + sanitizer scrub_pii (durcissement D13). Etat reel : PII gate par nom de champ, valeurs figees, tampon `source` et doublon d'un Finding deja rendu par `yield`, faits par l'engine ; le validateur de valeur (D09) et le sanitizer (D13) ne sont **pas implementes** (cible). Voir 2.4 ter.
- `ctx.require(key)` : lecture d'une cle de config **declaree dans `manifest.config_schema`** uniquement ; sinon `ConfigMissingError`.
- `ctx.check_cancel()` : coop cancel ; **l'engine impose aussi** un wall-clock dur (`manifest.rate.per_target_timeout_s`, defaut 15s, cap 60s) via thread watchdog ou subprocess sandbox (durcissement D11).
- `ctx.workdir` : tmp per-call, auto-nettoye.
- `ctx.open(path, mode)` : context-managed, FD tracke, budget per-module.
- `_alive` flag (durcissement D27) : flip a False dans `__exit__` ; toute emission deferred apres teardown est rejetee.

#### 2.4 bis. `ctx.http_session.get` / `.head` : `follow_redirects` et `max_bytes` (etat reel, 0.4.0)

Deux mots-cles facultatifs, sur `get` et `head` seulement (`post` ne les a pas) :

| Mot-cle | Defaut | Effet |
|---|---|---|
| `follow_redirects` | `True` | A `False`, une reponse 3xx est **rendue telle quelle** : `resp.status_code` vaut 301/302/…, `resp.url` est l'URL demandee, `resp.headers.get("location")` porte la cible brute (parfois relative). Aucun saut n'est tente : l'hote de `Location` n'est ni resolu ni contacte. Les controles de la premiere requete (schema, liste d'hotes, adresse IP, robots.txt) ne changent pas. |
| `max_bytes` | `None` | Entier >= 0. Le corps est **tronque** a `min(max_bytes, 5 Mio)` octets decodes, et la lecture s'arrete la, au lieu de lever `ResponseTooLarge`. La valeur ne peut qu'abaisser le plafond de 5 Mio. Une valeur negative, non entiere ou booleenne leve `ValueError` avant toute requete. |

A savoir :

- **Un corps tronque n'est pas signale.** Pour le savoir, comparer
  `len(resp.content)` a la valeur de `max_bytes` passee. Un marqueur situe
  apres la coupure n'est pas vu : traiter ce cas comme « incertain », jamais
  comme un resultat.
- Utiliser `follow_redirects=False` quand le statut 3xx est lui-meme un
  signal, ou quand la redirection menerait vers un hote que le module n'a pas
  a contacter (page de connexion, autre service). Avec la valeur par defaut,
  chaque saut reste verifie contre `scope.domains`.
- **Attente de politesse** entre deux requetes au meme hote (un `Crawl-delay`
  demande par la source) : `ctx.cancel_token.wait(secondes)`, qui rend la main
  des que la recherche est annulee. Pas de `time.sleep`.

#### 2.4 ter. Resultats, contexte et manifeste (etat reel)

**PII gate de l'engine.** `manifest.pii_classes` s'applique a **tous** les
Findings : ceux que `run()` rend (`yield`) et ceux passes a
`ctx.emit_finding`. Un Finding dont le champ (`field`, compare comme chaine
exacte) n'est pas declare est ecarte :

- il n'arrive ni au rapport, ni aux correlations, ni au rapport partiel ;
- il est compte dans la cle facultative `pii_dropped` de son module (entier
  positif, absente quand rien n'est ecarte ; rapport markdown : ligne
  « ecartes (champ hors pii_classes ou Finding illisible) : N »), qui
  compte aussi les Findings illisibles (§2.3) ;
- un avertissement part sur stderr (journal `cosint.engine`) une fois par
  champ, pour 20 champs distincts au plus par module ; un module qui fait
  taire le journal pendant la recherche ne le masque pas (voir « Journal du
  moteur » ; limite : un fil qui le refait taire en boucle peut gagner la
  course, §0 ter) ;
- si rien n'est garde, le module finit `empty`.

Seul le **nom** du champ est controle : le validateur de valeur (D09) et le
`FindingSanitizer` (D13) sont des cibles, non implementees. L'application
ignore `pii_dropped` pour l'instant.

**Source et valeurs.** Chaque Finding garde porte `source =
"<slug>@<version>"`, tamponne par l'engine, et ses valeurs sont figees au
controle : ce que le module change ensuite (objet, classe) n'atteint pas le
rapport (§2.3).

**`ctx.emit_finding` arrive au rapport** (avant : perdu sans message), a cote
de ce que rend `run()`, sous le meme plafond de 1000 findings par module
(`truncated`) ; il peut etre appele depuis les fils du module. Une emission
faite apres la fin ou l'abandon du module est ignoree : elle n'est plus
comptee et ne donne plus d'avertissement du PII gate (une seule erreur est
journalisee par contexte expire ; une exception tardive du module passe en
debug). **Doublons** : le meme objet
Finding passe par `ctx.emit_finding` ET par `yield`, dans un ordre ou dans
l'autre, n'est compte qu'une fois (rapport, plafond, `truncated`,
`pii_dropped`) ; le meme objet rendu deux fois par la meme voie compte deux
fois. Le doublon est reconnu par identite d'objet seulement (§0 ter).

**Cible.** Chaque module recoit sa propre `Target`, copie neuve dont `hints`
est un dict ordinaire neuf, propre a ce module (`dataclasses.asdict`,
`copy.deepcopy` et `json.dumps` de la cible marchent ; ce que le module y
ecrit ne sort pas de sa copie). Le banc de test donne aussi un dict. Le
rapport, les correlations et le choix des modules utilisent la copie de
l'engine, jamais remise a un module : un module qui reecrit sa cible ne change
ni celle des autres ni celle du rapport.

**Contexte, client et classes en lecture seule.** `Context` est scelle apres
sa construction (§2.1). Le client HTTP (`ctx.http_session`), le cache
robots.txt (partage par tous les modules d'une recherche) et les seaux de
debit refusent de meme toute affectation ou suppression d'attribut
(`AttributeError`), `allowed_hosts`, `_cosint_tokens` et `for_host` compris.
Ils n'ont pas de `__dict__` (`vars(ctx.http_session)` leve `TypeError`) et
ne se construisent que par le moteur (§2.4 quater). Leurs classes sont figees
(`type(ctx.http_session).get = f` leve `AttributeError`), et ces objets
refusent copie et serialisation (`copy.copy`, `copy.deepcopy`, `pickle` :
`TypeError`). Seuls `get`, `post` et `head` se remplacent encore par
affectation sur l'instance, pour compter ou envelopper les appels dans les
tests (`self.http.get = f` dans un `ModuleHarness` derive, `monkeypatch`,
`mock.patch.object` ; le linter le refuse dans le code de production,
`A025`) ; l'enveloppe ne peut qu'appeler la vraie methode et son controle,
et le moteur appelle directement son point d'envoi. Tous leurs noms prives commencent par `_cosint_`
(prefixe reserve par le linter) ; les noms courants (`_client`, `_lock`,
`_tokens`, `_rate`...) restent libres pour le code du module. Les classes du
SDK (`Target`, `Finding`, `Context`, `BaseModule` elle-meme, `ModuleStatus`,
`BlockedReason`, `HealthStatus`) sont scellees, les sous-classes de
`BaseModule` (les modules) restent libres, et les membres des Enum sont en
lecture seule (`ModuleStatus.OK._value_ = ...` leve `AttributeError`).
L'engine ne lit jamais `.value` d'un membre : les statuts du rapport viennent
de textes releves a l'import, par identite, et les hooks de `BaseModule`
qu'il appelle sont ceux releves a l'import. Il restaure en plus ces classes
au depart de la recherche, avant et apres chaque module et avant le rapport,
et journalise une fois par nom « classe du SDK modifiee en cours de
processus, restauree : ... ». Ne jamais lire les attributs prives de ces
objets (`ctx.http_session._cosint_client` n'a aucun controle) : le linter le
refuse (A024), Python ne l'empeche pas (§0 ter).

**Reponses.** Une `ScopedResponse` (rendue par `get`, `post`, `head`) est
immuable et sa classe figee : `r.text = ...`, `del r.text` et
`type(r).text = ...` levent `AttributeError`. Pour transformer `r.text`,
travailler sur une variable locale. `repr`, `==`, `match`, `copy`,
`deepcopy` et `pickle` marchent ; `hash(r)` leve `TypeError` ; ce n'est
plus une dataclass (`dataclasses.replace`, `asdict` et `fields` ne s'y
appliquent plus) et la classe ne se derive pas.

**Manifeste.** Le module recoit sa propre **copie profonde** du manifeste
(`self.manifest`). Les valeurs de securite (`pii_classes`, `scope.domains` ou
`offline`, `robots_override` avec le tier decide par le registre,
`config_schema`, `blocked_signals`, `rate`, budget, slug, version) de
**tous** les modules selectionnes sont relevees par l'engine au depart de la
recherche, **avant** le chargement du premier, en valeurs immuables lues dans
les instances du manifeste (jamais par un attribut de classe), puis jamais
relues : modifier `self.manifest` (ses listes, un setter `manifest`, un
`__setattr__`) ou les classes pydantic du manifeste ne change ni le PII gate,
ni les hotes autorises, ni robots.txt, ni pour ce module ni pour un autre,
pour cette recherche comme pour les suivantes ; les classes modifiees sont
restaurees (« classe du SDK modifiee... restauree »).

**Journal du moteur.** La configuration du journal `cosint` est relevee au
depart de la recherche et retablie juste avant chaque avertissement de
securite (PII gate, plafond de findings, classes restaurees) : un module qui
fait taire `logging.getLogger("cosint")` pendant la recherche ne les masque
pas ; une fois par recherche, « configuration du journal du moteur modifiee
en cours de processus, retablie ». Elle n'est jamais retablie apres la fin
de la recherche : le fil d'un module abandonne qui finit plus tard ne
restaure rien et n'ecrit plus d'avertissement (limites : §0 ter).

**Etat partage.** L'annulation lue par l'engine ne depend pas de
`threading.Event.is_set` (drapeau propre et methodes relevees a l'import) ;
l'ecriture atomique du rapport (`--out`) utilise des fonctions relevees a
l'import de la CLI ; les classes du cache de la CLI (`ctx.cache`) sont
scellees.

#### 2.4 quater. URL, redirections et robots.txt (etat reel)

- **Une seule analyse.** Chaque URL est analysee par `httpx.URL`, l'analyseur
  qui envoie. Sa forme canonique (scheme et hote en minuscules, hote IDNA,
  port par defaut retire, segments `.` et `..` litteraux resolus) est jugee,
  puis envoyee telle quelle ; de meme a chaque saut de redirection. `params=`
  est fusionne avant le jugement, et remplace une requete deja presente dans
  l'URL (comportement d'httpx). Un hote Unicode est compare sous sa forme
  punycode.
- **Refus sans requete** (`ScopeViolation`, statut `error` ; rien ne part, pas
  meme robots.txt) : URL qui n'est pas une chaine (`bytes`, `None`), URL
  qu'httpx refuse, identifiants dans l'URL, scheme autre que http/https, hote
  hors `scope.domains`, IP litterale ou nom resolu en adresse privee ; chemin
  qui garde, a l'un des niveaux de decodage (4 au plus), un segment `.` ou
  `..` (`%2e`, double encodage, `..;x`, barre inverse, equivalent Unicode
  NFKC), un encodage `%uXXXX`, une sequence UTF-8 trop longue (`%c0%ae`) ou
  un octet `%C0` / `%C1` suivi d'un octet qu'un vieux decodeur IIS 4/5 lit
  `.`, `/` ou `\` (`%c0%2f`, `%c1%1c`, `%c0%2e`). Un `..` dans la requete
  (`?x=..`) reste une donnee.
- **Saisie placee dans un chemin.** `quote()` n'encode pas les points : un
  pseudo `..` serait resolu par httpx et interrogerait la page parente.
  Refuser `.` et `..` avant de construire le chemin, et encoder avec
  `quote()` (UTF-8).
- **Redirection invalide.** Une `Location` qu'httpx ne sait pas resoudre
  (`https:hote/`, `http:x`) leve `ScopeViolation` « redirection invalide »,
  meme avec `follow_redirects=False` (la 3xx n'est alors pas rendue). Une
  `Location` illisible (`http://[::1`) donne `NetworkError` (statut
  `degraded`).
- **robots.txt** juge le chemin et la requete exacts envoyes (sans fragment),
  puis les lectures d'un serveur laxiste : chemin decode (avec ou sans NFKC),
  `\` lu `/`, `/` repetes fusionnes, parametres de chemin `;x` retires, aussi
  sur le chemin brut avant decodage (Tomcat, Jetty, Spring : `/;x%2Fa/private`
  vaut `/private`) ; et, a chaque niveau de decodage, parametres `;x` retires
  a ce niveau (proxy decodeur devant Tomcat : `/%3Bx%5Ca/private`), aussi
  apres un decodage qui garde `%2F` et `%5C` encodes (proxy Apache
  `AllowEncodedSlashes NoDecode` devant Tomcat : `/%3Bx%2Fa/private`), et
  segments ASP.NET sans cookie retires, parentheses imbriquees comprises
  (`/(S(x))/private`, `/(X(1)S(x))/private`, `/(S(a(b))/private` valent
  `/private`). Une seule lecture interdite
  suffit : `RobotsViolation` (statut `blocked`, raison `robots_disallow`).
  Ces lectures ne peuvent qu'ajouter des blocages. Une erreur pendant la
  comparaison aux regles refuse aussi la requete.
- **Recuperation de robots.txt** : par le meme client, une fois par origine et
  par recherche, hors seau de debit, chaque saut de redirection repassant le
  meme controle. Trois issues :
  - **vraie reponse du site**, gardee pour la recherche et partagee par tous
    les modules : 2xx (regles lues) ; 4xx (pas de robots.txt : tout permis,
    RFC 9309) ; 5xx et 3xx sans `Location` (tout permis, fail-open) ;
  - **fail-open propre au client qui la demande**, jamais partage : echec
    reseau (DNS, connexion, delai, protocole, `Location` qu'httpx ne sait
    pas analyser, corps illisible, plus de 5 redirections ; un epuisement
    local des descripteurs, EMFILE / ENFILE,
    qu'httpx rend sous la meme forme, aussi), ou redirection du site vers un
    hote hors des hotes de ce client (`www`, CDN ; rien n'y part, pas meme
    une resolution DNS). L'origine est permise pour ce client seulement,
    pendant la duree du cache (1 h), avec un seul avertissement par origine
    et par client ; une vraie reponse obtenue entre-temps par un autre
    module passe avant ;
  - **echec local** au client (client ferme, meme pendant la recuperation ;
    `Location` invalide (`https:hote/`), chemin refuse, IP litterale, adresse
    privee, scheme ; `RecursionError`, `MemoryError` ; attente d'une
    connexion libre) : rien en cache, la requete est refusee
    (`RobotsViolation` « robots.txt non recupere (<Type>) »), avec un seul
    avertissement ; ce client ne redemande plus ce robots.txt (« robots.txt
    irrecuperable pour ce client »), et les autres modules le recuperent a
    leur tour.
  Limites (epuisement des descripteurs par un autre module, nom d'hote
  invalide accepte par httpx) : §0 ter.
- **Client ferme** : toute requete leve `NetworkError` « client ferme »
  (statut `degraded`) avant robots.txt et le debit.
- **Construction reservee au moteur.** `ScopedHttpClient`, `RobotsCache`,
  `PerHostBuckets` et `TokenBucket` levent `TypeError` « construction
  reservee au moteur (fabriques de core.http) » sans la cle privee que
  passent `make_http_client`, `make_robots_cache` et `make_rate_bucket` ;
  deriver d'une de ces classes leve aussi `TypeError`, et une instance que le
  moteur n'a pas construite est refusee a l'envoi. Un module n'en construit
  jamais : ses tests passent par `core.sdk.testing` (§5.3). Ces objets n'ont
  pas de `__dict__` (`__slots__`) et tous leurs noms prives commencent par
  `_cosint_` (§2.4 ter). `ScopedResponse` se construit librement (une
  reponse ne donne aucune capacite), mais reste immuable.
- **Envoi** : le point d'envoi unique revalide l'URL qui part (scope, IP,
  chemin) et n'envoie que GET, POST ou HEAD, avec le seul User-Agent du
  moteur.
- `ScopeViolation`, `RobotsViolation` et `NetworkError` ne sont pas exportees
  par `core.sdk` : un module qui veut les distinguer compare
  `type(exc).__name__` (comme les modules livres), ou les laisse remonter.

### 2.5. Table exception -> statut JSON -> code sortie CLI

| Exception                                     | `status` JSON | `exit_code` | Comportement engine                                                                                     | Rapport Trust Ledger            |
|-----------------------------------------------|---------------|-------------|----------------------------------------------------------------------------------------------------------|---------------------------------|
| _(aucune, run() epuise)_                      | `ok` / `empty`| `0`         | Findings emits, cache maj, audit log OK                                                                 | `ok`                            |
| `BlockedByTarget(CAPTCHA)`                    | `blocked`     | `10`        | Pas de retry. `on_blocked()` appele avec `NullHttpClient`. Circuit breaker +1 (3/session = disable).    | `blocked (captcha)`             |
| `BlockedByTarget(CLOUDFLARE)`                 | `blocked`     | `10`        | Mark domain `cf_protected` dans cache engine 24h.                                                        | `blocked (cloudflare)`          |
| `BlockedByTarget(RATE_LIMIT)`                 | `blocked`     | `10`        | Reduit le token-bucket partage du domaine de 50% pour la session.                                        | `blocked (rate_limit)`          |
| `BlockedByTarget(ROBOTS_DISALLOW)`            | `blocked`     | `10`        | Fatal pour ce path. Cache l'interdit 24h.                                                                | `blocked (robots)`              |
| `BlockedByTarget(WALL_403)`                   | `blocked`     | `10`        | Non-retry.                                                                                               | `blocked (wall_403)`            |
| `BlockedByTarget(LOGIN_REQUIRED)`             | `blocked`     | `10`        | Non-retry. Warning `scope.auth` suspect.                                                                 | `blocked (login_required)`      |
| `TransientError(retry_after_s=…)`             | `degraded`    | `11`        | Retry selon `manifest.rate.backoff_on_429`, plafonne a 3.                                                | `degraded`                      |
| `FatalModuleError`                            | `error`       | `12`        | Module desactive jusqu'au prochain `module reload <slug>`.                                               | `error (fatal)`                 |
| `ConfigMissingError(key=…)`                   | `error`       | `13`        | Module desactive pour la session. Suggere `module configure <slug>`.                                    | `error (config missing: <key>)` |
| `ModuleError` (autre)                         | `error`       | `2`         | Capture generique, stacktrace debug.                                                                     | `error`                         |
| `KeyboardInterrupt` via `check_cancel()`      | `cancelled`   | `130`       | Partiel : findings deja emis conserves ; `teardown()` appele.                                            | `cancelled`                     |
| `BaseException` non-ModuleError (SystemExit…) | `error`       | `12`        | **Classifiee comme FatalModuleError** (durcissement D20). L'engine ne meurt pas.                        | `error (unexpected: TypeName)`  |

> [durcissement adversarial — engine_robustness] L'engine attrape `BaseException` (pas seulement `Exception`) autour de `bind→setup→run→teardown` ; `SystemExit` / `OSError` bruts sont classes `FatalModuleError` pour qu'un module ne puisse pas tuer le process engine.

### 2.6. Regles de politesse (enforcees, pas documentees)

1. Un seul import autorise : `from core.sdk import ...`. Toute autre import `core.*` ou reseau direct (`httpx`, `requests`, `urllib.request`, `socket`, `aiohttp`, `pycurl`, `http.client`) = refus au lint. Etat reel : seule la forme `from core.sdk import <nom>`, avec `<nom>` dans `core.sdk.__all__`, est admise hors de `tests/` ; tout autre import du moteur (`import core.sdk`, `from core import sdk`, `core.sdk.testing`, `core.http`, `cosint_loaded_modules.*`, un nom hors `__all__`) donne `A014`, comme tout import absolu des autres paquets de la racine du moteur (`import cli.cosint`, `from cli import cosint`, `from modules import x`, `import market`, aussi dans une fonction : `cli` est dans `sys.modules` quand le moteur tourne par `python -m cli.cosint`) ; de meme `import __main__`, `from __main__ import main`, `import __mp_main__`, le nom `__main__` ou `__mp_main__` importe d'un autre module (`from rlcompleter import __main__`, `from json import __mp_main__`, aussi dans une fonction, dans un fichier aide ou en relatif, fichier du module compris : `from . import __main__` est refuse meme si le module livre un `__main__.py` (le renommer) ; « 'from rlcompleter import __main__' interdit (cli/cosint.py quand le moteur tourne par `python -m cli.cosint`) ») et l'attribut `.__main__` d'un module (`rlcompleter.__main__`, `getattr(rlcompleter, "__main__")`) : `__main__` y est `cli/cosint.py`, dont `main()` ecrit ou on lui dit ; `rlcompleter` lui-meme est refuse (`A010`, §2.6 bis) ; un fichier du module nomme `cli.py` et importe en relatif (`from . import cli`) reste permis. Les fichiers de `tests/` peuvent importer `core.*`. Le reseau direct donne `A010`.
2. Pas d'`open()` hors `ctx.workdir` / `ctx.open()`. Lint rejette `open(..., 'w'/'a'/'x')` dont le path n'est pas `ctx.workdir.*`.
3. Fils d'execution : **un `concurrent.futures.ThreadPoolExecutor` est admis** (c'est ce que le linter accepte reellement en 0.4.0 ; la version precedente de cette regle l'interdisait, a tort). Conditions a tenir par le module, verifiees par ses tests et non par le linter : le pool est **ferme avant que `run()` ne rende la main** (`shutdown(wait=False, cancel_futures=True)` si un delai est atteint), chaque fil appelle `ctx.check_cancel()` avant chaque requete, les resultats sont **rendus (`yield`) au fur et a mesure** depuis le fil de `run()` (une file alimentee par les fils) et non accumules pour la fin — quand le moteur coupe un module, il ne garde que ce qui a deja ete rendu —, et le module s'arrete de lui-meme avant son budget (`rate.per_target_timeout_s`). Restent refuses : `concurrent.futures.ProcessPoolExecutor`, `multiprocessing.*`, `subprocess`, `asyncio.run_coroutine_threadsafe`, `asyncio.new_event_loop` ; a eviter (cible D25, non controle) : `atexit.register`, `signal.signal`, `_thread.*`. `concurrent.futures` s'importe par `from concurrent.futures import ThreadPoolExecutor` : le module lui-meme ne peut pas etre passe comme valeur.
4. Pas de retry interne a `run()`, pas de `time.sleep`/`asyncio.sleep`/UA-rotate. Lint rule A050 : boucle re-issuant `ctx.http_session.*` apres un check `429` = refus (durcissement D14).
5. Pas de `User-Agent` custom ni de `Authorization` / `X-API-Key` / `Cookie` custom dans les headers d'une requete `ctx.http_session` — l'engine strip + warn + audit (durcissement D15). Etat reel : rien n'est retire ni journalise, car rien ne peut etre pose. `get`, `post` et `head` n'ont pas de parametre `headers` (un argument inconnu leve `TypeError`) ; le client envoie toujours le User-Agent du moteur, et aucun cookie ; l'objet et sa classe sont figes (§2.4 ter) ; ses attributs prives (`_cosint_client`...) sont refuses par le linter (A024) ; un argument `headers={"User-Agent": ...}` ecrit en dur dans un appel donne `A060`.
6. `on_blocked()` ne touche pas `ctx.http_session` (lint AST rule A007 : seuls `ctx.logger.{info,warning,error,bind}` sont autorises dans le corps de `on_blocked`). En plus, l'engine remplace `ctx.http_session` par un `NullHttpClient` avant d'appeler le hook (durcissement D07).
7. `manifest.pii_classes` declare les champs legitimes ; `ctx.emit_finding` drop silencieusement + warn + audit tout champ hors liste **ET** tout `value` qui matche un pattern PII non autorise pour ce champ (durcissement D09). Etat reel : la partie « champ » est appliquee par l'engine a tout Finding, rendu par `run()` ou passe a `ctx.emit_finding` : ecarte, compte dans `pii_dropped`, journalise une fois par champ (§2.4 ter). La partie « value » (D09) n'est pas implementee.
8. `teardown()` idempotent ; les ressources ouvertes dans `setup()` sont protegees par `try/except Exception: log`.
9. `run()` est un generateur. Lint rule A080 : si le corps contient une boucle de pagination, un `yield` est obligatoire. Lint rule A081 : toute boucle qui appelle `ctx.http_session.*` doit contenir `ctx.check_cancel()` (durcissement D19).

### 2.6 bis. Regles du linter a connaitre (etat reel)

Code de production (hors `tests/`), en plus des regles ci-dessus. Codes au
§5.2, limites au §0 ter.

- **Introspection et code en chaine** : `inspect`, `gc` et les modules qui
  importent ou executent du code donne en chaine (`unittest` et
  `unittest.mock`, `pydoc`, `logging.config`, `cProfile`,
  `profile`, `pdb`, `trace`, `doctest`, `copyreg`, `tkinter`, `venv`, `pip`,
  `pydantic.v1`...) sont refuses, y compris par reexport
  (`dataclasses.inspect`) (`A010`), ainsi que `rlcompleter` :
  `Completer().complete(...)` y pose `namespace = __main__.__dict__`, soit
  `cli/cosint.py` et sa fonction `main` (« import 'rlcompleter' interdit
  hors tests (introspection, ou code et imports donnes en chaine : atteint
  les internes du moteur) »). Refuses aussi (`A020`) :
  `string.Formatter` (sauf `string.Formatter().parse(modele)`, qui decoupe
  seulement), `typing.get_type_hints`, `ForwardRef`,
  `types.FunctionType` / `CodeType` / `LambdaType` appeles (les passer a
  `isinstance` reste permis), `timeit.timeit` / `repeat` / `Timer` / `main`
  (`timeit.default_timer` reste une horloge permise), `pydantic.ImportString`,
  et une chaine lue comme un type (annotation, `Optional["..."]`,
  `list["..."]`, appels `typing.*`, `pydantic.TypeAdapter`) qui contient un
  appel, une lambda ou une comprehension ; une annotation en chaine ordinaire
  (`"Target"`, `"Optional[Target]"`) et une constante en capitales indexee
  par une chaine (`REGIONS["France (metropole)"]`) restent permises. Et
  (`A022`) `__self__`,
  `__func__`, `__init_subclass__`, `__subclasshook__`, `__class_getitem__`
  (`super().__init_subclass__(**kw)` reste permis). Les tests peuvent s'en
  servir. Un fichier du module nomme comme un module de la stdlib
  (`profile.py`, `inspect.py`, `site.py`, `trace.py`, `test.py`, `code.py`)
  et importe en relatif (`from . import inspect`, `from .inspect import f`)
  est ce fichier, pas la stdlib ; `from .aide import os` sans `aide/os.py`
  reste le module `os`.
- **Reseau hors du client** (`A010`) : `urllib.robotparser`, les
  gestionnaires reseau de `logging.handlers` (`HTTPHandler`,
  `SocketHandler`, `DatagramHandler`, `SysLogHandler`, `SMTPHandler` ;
  `QueueHandler` et les autres restent permis), les entrees de `xml.sax`
  qui ouvrent une URL (`parse`, `make_parser`, `default_parser_list`,
  `expatreader`, `xmlreader`, `saxutils.prepare_input_source`,
  `saxutils.XMLFilterBase`), `xml.dom.pulldom`, `xml.dom.xmlbuilder`,
  `_socket`, `_ssl`, `wsgiref.simple_server`, `asyncio.open_connection` /
  `start_server` ; et, sur tout objet autre que `self` / `cls`,
  `createDOMBuilder`, `parseURI`, `setFeature` et les methodes reseau de la
  boucle asyncio (`create_connection`, `getaddrinfo`, `sock_connect`...),
  sauf une methode d'une classe du fichier appelee sur une instance locale
  (`r = Resolveur() ; r.getaddrinfo(h)`). Les internes de `xml.sax` qui
  rouvrent les entites externes pendant `parseString` (`_ref`,
  `_external_ges`, `_external_pes`, `_parsing`, `_locator`, `_ent_handler`)
  sont refuses hors `self` / `cls` (`A024`). `xml.sax.parseString` d'une
  chaine locale, `xml.sax.ContentHandler`, `saxutils.escape` / `quoteattr` /
  `unescape` / `XMLGenerator`, `xml.dom.minidom.parseString` et
  `xml.etree.ElementTree` restent permis.
  Paquets tiers du verrou (`requirements.lock.txt`) qui ouvrent des
  connexions : `httpcore`, `h11`, `h2`, `anyio`, les parties reseau de
  `dnspython` (`dns.query`, `dns.asyncquery`, `dns.resolver`,
  `dns.asyncresolver`, `dns.nameserver`, `dns.quic`, `dns.e164.query`... ;
  `dns.name`, `dns.message` restent permis), `email_validator.deliverability`
  / `caching_resolver`, et `email_validator.validate_email` sans
  `check_deliverability=False` ecrit dans l'appel (requetes DNS MX) ;
  `validate_email` s'appelle directement, jamais pris comme valeur (`A020`).
  Aucun module livre ne les utilise.
- **Getattr / setattr par chaine, autres formes** :
  - `functools.update_wrapper(enveloppe, enveloppee, assigned, updated)` et
    `functools.wraps(enveloppee)(enveloppe)` lisent les noms de `assigned`
    sur l'enveloppee et les ecrivent sur l'enveloppe. L'enveloppe doit etre
    une fonction ou une classe du fichier, une lambda, un `functools.partial`
    neuf ou `self` (sinon `A025`) ; `@functools.wraps(f)` sur une fonction
    locale et l'appel direct `functools.wraps(f)(g)` restent permis, tout
    autre usage de `wraps(...)` est `A020`. `assigned` / `updated` : n-uplet
    ou liste de chaines constantes (sinon `A024`), sans nom prive ni dunder
    hors des valeurs par defaut (`A024`) ; hors des valeurs par defaut,
    l'enveloppee doit etre definie dans le fichier (`A024`). Une enveloppee
    tiree de ctx ou importee de `core.*` : `A025`, meme aux valeurs par
    defaut. `update_wrapper` et `wraps` s'appellent directement, jamais pris
    comme valeur (`partial`, alias, `getattr`, `attrgetter`) ni avec
    `*args` / `**kwargs` (`A020`) ;
  - `operator.attrgetter` / `methodcaller` avec un nom non constant
    (variable, concatenation, f-string, `*noms`) : `A020`, comme `getattr` ;
  - alias pydantic (`A024`) : `Field` / `FieldInfo(alias=, validation_alias=,
    serialization_alias=)`, `AliasPath`, `AliasChoices` qui nomment un
    attribut prive ou interne (`_x`, `__dict__`) ou un alias non constant
    (une constante du fichier liee une seule fois, `ALIAS = "name"`, est
    lue) ; `alias_generator` dont une lambda ou une fonction du fichier rend
    visiblement un nom en `_` (`'_' + n`, f-string, `'_%s' % n`...). Avec
    `from_attributes=True`, pydantic lit ces alias par `getattr` sur l'objet
    valide.
- **Valeurs nues** (`A020`) :
  - `os.environ` / `os.environb` pris comme valeur (argument, affectation,
    conteneur, valeur par defaut, retour, `type(os.environ)`,
    `operator.setitem`, `ChainMap`...), aussi par un autre module
    (`logging.os.environ`) ; restent permis `os.environ[k]`, `.get()`,
    `.copy()`, `k in`, `for k in`, `**os.environ`, un test, `isinstance` /
    `issubclass` contre un type natif ou une classe importee d'un paquet
    (`isinstance(os.environ, dict)`, pas contre une classe du fichier),
    `dict()` / `len()` / `sorted()` / `list()` d'`os.environ` seul ;
  - un module importe pris comme valeur (argument, conteneur, attribut,
    valeur par defaut, retour, element parcouru par `for` : `f(json)`
    laisserait `def f(m): m.dumps = ...` modifier le module pour tout le
    processus), qu'il soit lie par `import`, par `from paquet import
    sous_module`, atteint par attribut (`json.decoder`, `os.path`) ou
    reexporte par un autre module (`logging.time`,
    `http.cookiejar.urllib.parse`, `urllib.parse.ipaddress`,
    `logging.weakref`, `logging.handlers.queue`, aussi par `getattr(logging,
    "time")` ou `operator.attrgetter("time")(logging)`), aussi passe a
    `update_wrapper` ; pour un module reexporte, le message nomme le module
    atteint (« module 'logging.time' (module 'time') pris comme valeur
    interdit ... »). Le linter le reconnait sans rien importer (il lit les
    imports de premier niveau des sources). Modifier un module reexporte
    (`logging.time.monotonic = f`, `t = getattr(logging, "time")` puis
    `t.monotonic = f`, `(t := logging.time).monotonic = f`) est `A025`,
    comme pour le module lui-meme. Restent permis l'alias simple suivi
    (`j = json`, `t = logging.time`, `x = (m := (n := json))`), la lecture
    d'attribut et l'appel (`logging.time.monotonic()`, `for f in
    (os.path.join, os.path.basename)`), la comparaison et `isinstance` des
    formes admises ci-dessous, un test, `getattr(json, "dumps")` /
    `hasattr` constants et un fichier du module importe en relatif qui
    n'importe rien (`MODS = [aide]`). Pour un module sensible (`os`, `sys`,
    `logging`, `yaml`, `typing`, `string`, `shutil`, `asyncio`, `xml`,
    `pydantic`...), toute reference nue est refusee, alias, test, `is`,
    comparaison et `isinstance` compris (`o = os`, `if yaml:`, `yaml is
    None` : « reference nue au module 'yaml' interdite ... »). Un walrus
    pris comme valeur (`[(m := json)]`, `return (m := json)`, valeur par
    defaut) est refuse comme le module ; un walrus a la racine d'un chemin
    est lu comme le chemin lui-meme (`(x := aide).os.system(...)` :
    `A020` ; `(x := aide).ip.ip_address = f` : `A025`) ;
  - chaines d'alias : suivies jusqu'a un point fixe, quel que soit l'ordre
    d'ecriture (`d = c`, puis `c = b`, `b = a`, `a = urllib.parse` ; sous
    une boucle ; `global` dans une fonction placee apres l'usage), aussi
    dans un fichier du module importe (`from .aide import d`) : `d.quote =
    None` est `A025`. Au-dela du budget (§0 ter) : « suivi des alias
    inacheve ('a') : chaines d'alias trop longues ou circulaires — ecrire le
    module importe directement » ; pour un fichier importe, `A013`
    « chaines d'alias trop longues ou circulaires (aide.py) » ;
  - comparaison et `isinstance` d'un module : Python passe l'operande a une
    methode speciale de l'autre (`__eq__`, `__lt__`, `__contains__`...) ou
    a la metaclasse de la classe testee (`__instancecheck__`,
    `__subclasscheck__`), qu'une classe du fichier peut definir. Restent
    permis, pour un module qui n'est pas sensible (voir ci-dessus) : `is` /
    `is not` ; `==`, `!=`, `<`..., `in`, `not in` face a
    une constante (`None`, nombre, chaine, octets, ou tuple / liste /
    ensemble de constantes ; chaque paire d'une comparaison chainee) ; le
    module a droite de `in` / `not in` ; `isinstance` / `issubclass` dont le
    second argument est un type natif non masque, une classe importee d'un
    paquet (`types.ModuleType`) ou un tuple de ceux-ci, dans un fichier
    sans `from x import *`. Le reste est refuse (« module 'json' pris comme
    valeur interdit ... ») : `json == x` (parametre, nom relie, variable de
    comprehension), `json == urllib.parse`, `a < json < b`, `json not in
    Piege()`, `isinstance(json, K)` avec `K` classe du fichier, nom relie
    ou classe d'un fichier du module, `isinstance(json, int)` dans un
    fichier qui fait `from .aide import *` ;
  - corps de classe : un module n'y est jamais lie (affectation simple,
    annotee ou chainee, walrus, membre d'Enum, champ de dataclass ou de
    NamedTuple, `import json as m`, `from logging import time as t`, sous
    un `if` ou un `try`, `global` compris), car `K.m`, `self.m`,
    `type(self).m`, `super().m` ou `E.A.value` le rendraient sans suivi
    (`class K: t = logging.time` puis `K.t.monotonic = f`). Message :
    « module 'json' lie dans le corps de la classe 'K' interdit (m) : K.m,
    self.m ou type(self).m le rendraient sans que le linter le suive ... —
    ecrire json.<nom> au niveau du module ». Restent permis les methodes qui
    lisent ou appellent le module, un attribut de classe qui tient une
    fonction, une constante ou une classe (`dumps =
    staticmethod(json.dumps)`, `SEP = os.sep`, `D = json.JSONDecoder`) et
    `from json import dumps` dans le corps. Seule exception (bibliotheque
    facultative, module livre `phone_parse`) : `_nom = <module>`
    (affectation simple, cible unique, instruction directe du corps ; ni
    `os`, ni module sensible, ni fichier du module) dans une classe sans
    decorateur ni mot-cle dont les bases sont `BaseModule` ou `object`,
    `_nom` a un seul souligne (ni nom du moteur), lu dans tout le fichier
    seulement par `self._nom` / `cls._nom` (ni autre base, ni ecriture, ni
    chaine qui le contient, ni motif `case K(_nom=...)`, ni
    `__getattribute__`), fichier importe par aucun autre fichier du module :
    `self._nom` vaut alors le module (`self._nom.x = v` : `A025` ;
    `f(self._nom)` : `A020`) ;
  - noms lies a plusieurs imports : le linter ne garde qu'une valeur par
    nom, celle de la derniere liaison qu'il visite, et Python celle de la
    derniere executee. Un nom lie a deux imports ou alias d'import
    differents dans des portees qui se voient (la meme, ou l'une contient
    l'autre : `if`, `try`, fonction ou methode sous le niveau du module,
    fonction imbriquee, `global`, `from .aide import *` qui lie le nom) est
    refuse d'emblee quand l'une des cibles est un fichier ou un objet du
    module (import relatif, import absolu d'un fichier du module, etoile :
    `from .aide import j` puis `def f(): import json as j`), un module que
    le linter surveille (module sensible : `os`, `sys`, `logging`, `yaml`,
    `typing`... ; paquet du moteur ; module d'une liste d'interdits :
    `import os as a` puis `def f(): import json as a`, ou l'inverse :
    `a.system(...)` serait lu sur le mauvais module), ou quand la valeur
    d'une de ses liaisons nomme un autre nom dans ce cas. Sinon le linter
    relit le fichier une fois par cible, le nom fige sur chacune (au plus
    8 cibles par nom, au-dela : refus), et refuse si une relecture trouve
    une erreur que la lecture normale n'a pas vue (`try: import ujson as
    j` / `except ImportError: from json import dumps as j`, puis `[j]` :
    sous `ujson`, `[j]` prend un module comme valeur). Message : « nom 'a'
    lie a plusieurs imports ou alias differents (json, os) dans des
    portees qui se voient interdit : ... (module surveille (os)) —
    utiliser un nom par import » ; la parenthese nomme la cause (« (avec
    'j' = ujson : A020 ligne 9, ...) » pour une relecture, « (trop
    d'imports differents a verifier pour ce nom) »). Dans un fichier
    importe (`aide.py`), ce refus vient du lint de ce fichier ; de plus,
    un nom qu'un fichier importe lie a plusieurs imports, fichiers ou
    alias, meme par un repli permis (`compat.py` : `try: import ujson as
    json` / `except ImportError: import json` ; `config.py` : `NIVEAU =
    logging.INFO` puis `NIVEAU = logging.DEBUG`), ne se lit pas d'un autre
    fichier : `from .compat import json` et `from .compat import *`
    donnent `A013` « import relatif de 'json' interdit : nom lie a
    plusieurs imports ou alias differents dans le fichier importe : le
    linter ne sait pas lequel suivre (compat.py) ... », `compat.json`
    donne `A013` « chemin 'compat.json' interdit : ... — importer
    directement le module voulu ». Faire le repli dans le fichier qui
    utilise le module, ou exporter une fonction (`def charger(x): return
    json.loads(x)` dans `compat.py`, lue par `from .compat import charger`,
    reste permis). Restent permis le meme import repete dans une fonction,
    deux fonctions soeurs qui lient chacune le nom a un module different,
    `import datetime` puis `from datetime import datetime` dans une
    fonction, un attribut de module reaffecte (`NIVEAU = logging.INFO`
    puis `NIVEAU = logging.DEBUG`), `yaml = None` en repli d'une
    bibliotheque facultative (la liaison seule : tester un drapeau pose
    dans le `try`, `HAS_YAML = True` / `False`, et non `if yaml:` ni `yaml
    is None`, refuses `A020`, voir « Valeurs nues »), et le repli ordinaire
    tant que le fichier passe sous chaque cible : `try: import ujson as
    json` / `except ImportError: import json`, `tomllib` / `tomli`, `from
    lxml import etree` / `from xml.etree import ElementTree as etree`,
    `from orjson import dumps` / `from json import dumps`, `if
    sys.version_info >= (3, 11): import tomllib` / `else: import tomli as
    tomllib` ;
  - fichier du module (import relatif) qui lie lui-meme des modules ou des
    objets importes : le prendre comme valeur (argument, conteneur, corps
    de classe...) ou le lire par `getattr(aide, "json")` /
    `attrgetter("json")(aide)` est refuse (« fichier du module 'aide' pris
    comme valeur interdit ... ») ; son alias simple est suivi (`a = aide`
    puis `a.json.x = 1` : `A025`) ; il en va de meme de `pkg.sub` et d'un
    fichier frere atteint par attribut (`aide.outil.json`). Un fichier
    importe en absolu (`import aide`) reste un objet importe : `[aide]` est
    `A020` et `aide.f = g` est `A025`, qu'il importe ou non ;
  - `locals()` : permis seulement appele dans le corps d'une fonction ou
    d'une lambda (`"{x}".format(**locals())`, `F = lambda: locals()`), et
    seulement si aucune variable locale ou libre de cette fonction n'est un
    import ou un alias de module (`m = json` puis `locals()["m"].dumps =
    None` : « locals() interdit dans une fonction ou 'm' est un import ou un
    alias suivi ... ») ; refuse au niveau du module, dans un corps de
    classe, dans une valeur par defaut, un decorateur, une annotation ou un
    parametre de type d'une `def` (evalues dans la portee englobante : `def
    g(d=locals())` dans une classe rendrait l'espace de noms de la classe,
    modifiable), et pris comme valeur (`f = locals`).
- **`from . import *`** (`A013`) : refuse quand le `__all__` du fichier vise
  (paquet du module ou sous-paquet) nomme `tests`, `fixtures` ou
  `cassettes`, n'est pas une liste de chaines constantes, ou est modifie
  autrement que par `=`, `+=`, `append` ou `extend` de chaines (`__all__[0:0]
  = [...]`, `L = __all__`) ; refuse aussi `from .pkg import *` quand `pkg/`
  contient `tests/`, `fixtures/` ou `cassettes/` (un autre fichier peut
  ajouter ce nom au `__all__`). Un import, relatif ou absolu, qui nomme
  `tests`, `fixtures` ou `cassettes` a n'importe quel niveau (`from
  .pkg.tests import f`, `from .pkg import tests`, `import pkg.tests.aide`)
  est refuse des le lint ; le chargeur du registre refuse lui aussi, en
  production, toute source rangee sous un tel dossier a n'importe quel
  niveau (§4.3), si bien qu'une faille de cette regle ne suffit plus.
- **Fichiers du module et imports entre eux** : le linter suit ce que
  chaque fichier importe lie a un module, par import relatif ou par import
  absolu d'un fichier du module (`from aide import o`, ou `aide.py` fait
  `import os as o`, puis `o.system(...)` est refuse comme avec `from .aide
  import o`) ; un nom que fournissent la stdlib ou le reste de `sys.path`
  n'est jamais un fichier du module (`import json` a cote d'un `json.py`
  vise la stdlib). Comme l'import de Python, le linter compare les noms de
  fichiers exacts, casse comprise, meme sous Windows : `from .pkg import
  Aide` ne vise pas `pkg/aide.py` mais ce que `pkg/__init__.py` lie sous
  `Aide` (`from . import outil as Aide`, puis `Aide.X.replace(...)` avec
  `import os as X` dans `outil.py` : `A020`). Dans un paquet
  (`__init__.py`, et `module.py` pour les fichiers de la racine), Python
  pose un sous-fichier sous son nom des qu'il est importe, ou que ce soit
  (`from .aide import f`) : un nom global de sous-fichier employe dans le
  paquet sans import (`aide.X.replace(...)`) est suivi comme apres `from .
  import aide` (`A020`) ; un parametre ou une variable locale du meme nom
  n'est pas concerne. `from . import *` / `from .. import *` qui lisent ce
  paquet reprennent tous ses sous-fichiers, prives compris, quel que soit
  son `__all__` (un autre fichier peut le modifier). Refuses aussi
  (`A013`) : ce nom lie dans le paquet a un import ou a un autre fichier
  (`from . import outil as aide`, puis `from .aide import f` : « nom 'aide'
  lie a un import ou a un autre fichier alors qu'un sous-fichier du paquet
  porte ce nom ... ») ; le nom d'un dossier sans `__init__.py` employe dans
  le paquet (`from .ns.aide import f`, puis `ns.aide.X...`) ; un sous-fichier
  employe ainsi dont les fichiers ne sont pas tous suivis (« nom 'x' du
  sous-fichier pose par l'import dans le paquet interdit : <cause> ... ») ;
  un import relatif qui vise le fichier qui l'ecrit pour un nom qui n'est
  pas un sous-fichier (`import os as j` puis `from . import j as j2` dans
  `module.py`, `from ..pkg import Aide` dans `pkg/__init__.py` : « import
  relatif de 'j' interdit : il vise le fichier qui l'ecrit ... »), ou pour
  un sous-fichier dont le fichier lie aussi le nom autrement (`import os
  as j` a cote de `j.py` : Python rend `os`) ; un nom de sous-fichier lie
  par une etoile a un autre fichier (`from .outils import *` quand
  `outils.py` fait `from . import outil as aide`) ; un `__init__.py` a la
  racine du module, que le registre n'execute jamais (`module.py` est le
  paquet de la racine). Un nom de sous-fichier lu dans un corps de classe
  est suivi meme si la classe lie ce nom (Python lit la classe, puis le
  module).
  Refuses (`A013`, production ; pour un import, le
  message nomme la cause et le fichier : « import relatif de 'x' interdit :
  <cause> (aide.py) — le linter ne suivrait pas les modules que ces
  fichiers importent ») :
  - un fichier `.pyw` hors `tests/` (« fichier .pyw interdit hors tests
    (aide.pyw) ... — le renommer en .py ») ; un `x.py` a cote d'un paquet
    `x/` du meme nom, casse ignoree (comparaison `casefold`, qui confond
    aussi les formes du sigma grec, comme NTFS) (« fichier 'aide.py' a cote du paquet
    'aide/' du meme nom interdit ... ») ; un dossier de donnees homonyme
    sans `__init__.py` reste permis ;
  - un dossier sans `__init__.py` (paquet espace de noms) lie par un import
    relatif ou absolu (`from . import outils`, `import outils.aide`, `from
    .outils import *`), ou un sous-dossier sans `__init__.py` qui contient
    du Python dans un paquet importe (« dossier sans __init__.py (paquet
    espace de noms) ... : y ajouter un __init__.py ») ; `from .outils.aide
    import f` reste permis ;
  - dans un fichier importe par un autre (`aide.py` lu pour `module.py`),
    un import absolu d'un fichier du module (`from outil import o`, `import
    outil`) : « import absolu du fichier du module 'outil' dans un fichier
    importe : ecrire un import relatif (`from . import outil`) » ;
  - un `__init__.py` qui lie au niveau du module le nom d'un de ses
    sous-fichiers ou sous-paquets a un import ou a un alias d'import
    (`import json as aide`, `from json import dumps as aide`, `aide =
    json`, etoile), ou a un autre fichier du module (`from . import outil
    as aide` ; `aide = outil` quand `outil.py` importe), car Python donne
    l'un ou l'autre selon l'ordre des imports (« nom 'aide' lie a un import
    ou a un autre fichier du module dans le paquet alors qu'un de ses
    sous-fichiers porte ce nom interdit ... — renommer l'un des deux »).
    De meme quand le nom vient d'un fichier frere qui le lie a un autre
    fichier dont les imports ne sont pas ceux du sous-fichier : `from .lien
    import aide` quand `lien.py` fait `from . import outil as aide` (ou
    `aide = outil`), `from .lien import outil as aide` quand `lien.py` fait
    `from . import outil`, et `from .lien import *` (« 'from .lien import
    *' lie 'aide' a un autre fichier du module dans le paquet alors qu'un
    de ses sous-fichiers porte ce nom interdit ... — renommer l'un des
    deux ») : `from .pkg import aide` recevait `pkg/outil.py`, alors que le
    linter suivait `pkg/aide.py`. De meme quand le nom vient du paquet
    parent : `from .. import aide` dans `pkg/sub/__init__.py` alors que
    `pkg/sub/aide.py` existe est toujours refuse (Python donne ce que
    `pkg/__init__.py` lie sous `aide`, ou `pkg/aide.py`, jamais
    `pkg/sub/aide.py`), et `from .. import *` l'est quand le parent (ou
    `module.py`, pour un sous-paquet de la racine) lie `aide` a un autre
    fichier (« 'from .. import *' lie 'aide' a un autre fichier du module
    ... »). Restent permis `from . import aide`, `from .parse import
    parse`, un fichier frere qui lie le sous-fichier lui-meme (`from .
    import aide` dans `lien.py`, seule liaison de ce nom dans `lien.py`,
    meme quand `aide.py` importe `lien.py` en retour), une liaison a un
    autre fichier sans import ou aux memes imports que le sous-fichier
    (`outil.py` qui ne contient que des fonctions ; jamais par `from ..
    import aide`, toujours refuse), une fonction ou une
    constante du fichier frere (`def aide()`, `aide = 1` dans `lien.py`),
    et `from .. import outil` (nom qui n'est pas celui d'un sous-fichier) ;
  - paquet de la racine : le registre charge `module.py` comme paquet
    (`__init__`) des fichiers de la racine. `from . import x` dans un autre
    fichier de la racine (`from .. import x` depuis un sous-paquet) donne
    d'abord ce que `module.py` lie sous `x`, et le linter le suit ainsi
    (`import logging as journal` dans `module.py`, puis `from . import
    journal` et `journal.os.system(...)` dans `outil.py` : `A020`) ;
    `module.py` lu ainsi est un fichier importe (un import absolu d'un
    fichier du module y est alors refuse, voir ci-dessus). Si `module.py`
    lie `x` a un import ou a un autre fichier alors qu'un `x.py` existe,
    l'import du lecteur est refuse (« import relatif de 'x' interdit :
    module.py (paquet de la racine) lie 'x' a un import ou a un autre
    fichier alors qu'un fichier du module porte ce nom ... ») : renommer
    l'un des deux. `import json` dans `module.py` a cote d'un `json.py`
    reste permis tant qu'aucun fichier ne fait `from . import json` et que
    `json.py` n'importe pas en absolu un fichier du module (Python peut
    remplacer `json` par `json.py` : le linter suit les deux). Un
    `from . import *` dans un fichier de la racine (ou `from .. import *`
    depuis un sous-paquet de la racine) lit `module.py` et les fichiers de
    la racine, dont lui-meme, que Python pose sur le paquet : refuse
    (« cycle d'imports relatifs sans point fixe ... », faux positif :
    importer de `module.py` les noms utiles) ;
  - cycles d'imports : ils sont resolus jusqu'a un point fixe (import sous
    `TYPE_CHECKING`, import paresseux dans une fonction, `from .module
    import CONSTANTE` dans une aide) et ce qu'un cycle lie reste suivi (`m =
    urllib.parse` dans `module.py`, puis `from .module import m` et
    `m.quote = None` dans `aide.py` : `A025`) ; des fichiers qui
    s'importent l'un l'autre en entier (`from . import b` dans `a.py`,
    `from . import a` dans `b.py`) sont permis et suivis une fois ; un
    chemin qui revient par le cycle a un fichier deja sur le chemin
    d'import (`a.b.a.json`, `from .a import b` puis `b.a`) est refuse
    (« chemin 'a.b.a' interdit : il revient par un cycle d'imports de
    fichiers entiers ... — ecrire a.<nom>, ou importer directement le
    fichier vise » ; `getattr(a.b, "a")` : `A020`), comme un cycle de noms
    sans point fixe (« cycle d'imports relatifs sans point fixe ...
    importer plutot les noms utiles ») ;
  - un import dont les fichiers atteints ne sont pas tous suivis : plus de
    8 fichiers a lire, fichier de plus de 1 Mo qui importe (un gros fichier
    de donnees sans le mot `import` reste permis), plus de 5000 noms
    suivis, chaines d'alias trop longues ou circulaires, nom lie a travers
    un cycle de fichiers entiers.
- **Attributs prives (`_x`) et internes** (`__dict__`, `__setattr__`,
  `__delattr__`, `__getattribute__`, `__init__`) : seulement sur le
  « proprietaire » (`A024`).
  - Proprietaire : `self` ou `cls`, premier parametre positionnel d'une
    fonction ou d'une lambda hors `staticmethod` (methode, decorateur de
    methode — nommer `self` son premier parametre —,
    `property(lambda self: ...)`) ; `super()` ; `super(<classe englobante>,
    self)`, jamais `super(type(self), self)` ni une autre classe. Reaffecter le
    nom (`for self in ...`, `self = ...`, `except ... as self`) lui retire ce
    statut.
  - Permis aussi : un nom prive que le module definit lui-meme (`self._x`,
    `cls._x`, corps de classe, `def _x`, `__slots__`) sur une autre instance
    qui ne vient pas de ctx (`other._a` dans `__eq__`), jamais sur un objet
    importe ; `type(self)._x`, `self.__class__._x`, `<Classe du fichier>._x` ;
    `Base.__init__(self)` (pour une classe du moteur, seulement dans une
    classe qui en derive) ; `object.__setattr__(self, "x", v)` directement
    dans une methode (dataclass gelee). Ces deux dernieres exemptions tombent
    pour une methode qui peut etre appelee non liee avec un objet etranger
    (referencee par `Classe.m`, `cls.m`, `type(x).m`, `getattr(K, "m")`,
    `attrgetter` / `methodcaller("m")`, ou appelee par `self.m` /
    `Classe.m(self)` depuis une telle methode), et pour tout le fichier si
    `.__func__` ou `.__dict__` y apparait ; une autre methode non liee
    (`sorted(xs, key=P.cle)`) ne les retire plus aux autres.
    `object.__setattr__` reste refuse pour un nom public d'objet du moteur
    (`http_session`, `allowed`, `get`... : `A025`) et pour un nom
    `_cosint_*` (`A024`) ; `config`, `cache`, `logger`, `now` et `translate`
    y sont permis.
  - `__dict__`, `__setattr__`, `__delattr__`, `__getattribute__` et
    `__init__` sont refuses **meme sur `self`** : passer par `super()`
    (`super().__setattr__("x", v)`, `super().__init__()`). `__dict__` n'a pas
    d'equivalent par `super()` : `del self.<nom>` pour vider une
    `cached_property`, `dataclasses.asdict()` ou une methode `to_dict()` pour
    exporter les champs.
  - **Noms internes du moteur refuses meme sur `self`** : tout nom qui
    commence par `_cosint_` (prefixe reserve au moteur : refuse partout, par
    attribut, `getattr` / `setattr`, `attrgetter`, motif de `match`, alias
    pydantic, `assigned=` de `update_wrapper`, comme argument nomme
    `_cosint_x=` vers tout appel, et dans toute chaine constante hors
    docstrings ou il commence la chaine ou suit un caractere qui n'est ni
    une lettre ASCII, ni un chiffre, ni `_` : `hasattr(o, "_cosint_x")`,
    `f(**{"_cosint_x": 1})`, `"{0._cosint_x}".format(o)`, `__slots__`,
    `"https://example.org/_cosint_x"` ; `"x_cosint_y"` reste admis ;
    message « chaine '...'
    interdite : le prefixe '_cosint_' est reserve aux attributs internes du
    moteur (renommer) ») ; tous les noms prives de
    `ScopedHttpClient`, `RobotsCache`, `TokenBucket`, `PerHostBuckets` et
    `ScopedResponse` le portent. Restent aussi reserves les noms prives de
    `Context`, sans prefixe (`_slug`, `_version`, `_blocked`, `_alive`,
    `_sealed`, `_pii_classes`, `_emit_sink`, `_config_schema`...). Liste,
    lue a l'import du linter : `core.linter.ENGINE_PRIVATE_ATTRS`. Les noms
    courants (`_client`, `_lock`, `_tokens`, `_last`, `_event`, `_capacity`,
    `_rate`, `_send`, `_frozen`...) sont de nouveau libres sur l'objet du
    module ; renommer seulement un attribut qui porte un nom de `Context`
    (`self._version` -> `self._version_api`).
  - Aide privee d'un autre fichier : `from . import aide` puis
    `aide._nettoyer()` (un seul niveau, `aide` lie une seule fois), ou
    `from .aide import _nettoyer` ; `from .aide import obj` puis `obj._x`
    reste refuse.
  - Jamais appeles ni lus, meme sur `self` ou par `super()` :
    `__getstate__`, `__setstate__`, `__reduce__`, `__reduce_ex__`,
    `__copy__`, `__deepcopy__` (ils rendent l'etat interne d'un objet) et
    `__get__`, `__set__`, `__delete__` (descripteurs). Les **definir** dans
    une classe reste permis.
  - Argument nomme `_x=` : refuse seulement vers un objet tire de ctx ou un
    nom de `core.sdk` (`_cosint_x=`, meme en forme sunder `_cosint_x_=` :
    vers tout appel).
  - Les noms « sunder » (`_value_`, `_missing_`...) sont libres en lecture
    sur `self` / `cls`, une classe du fichier et ses membres ; ailleurs ils
    sont prives, Enum importee comprise (`HTTPStatus.OK._value_` : `A024`),
    sauf la **lecture** de `_value_` / `_name_` d'un objet ni importe ni tire
    de ctx. Les **poser** sur `self` / `cls` (attribut, `setattr`,
    `cls._value2member_map_[k] = v`) n'est permis que dans une methode, non
    appelable non liee, d'une Enum definie dans le fichier (ailleurs, `def
    p(self): self._value_ = ...` : `A025`).
    Lire `_lock` ou `_parse` d'un objet ni importe ni tire de ctx (`with
    inst._lock:`) est permis aussi.
- **Motifs de classe positionnels** (`A024`) : `case K(a, b)` lit sur le
  sujet, par `getattr`, les attributs nommes par les premiers noms de
  `K.__match_args__`, et une classe peut accepter tout sujet (metaclasse
  `__instancecheck__`, `__subclasshook__` d'ABC, `Protocol`
  `runtime_checkable`). Le motif n'est admis que si le linter prouve que
  ces noms sont publics (sans souligne en tete) :
  - admis : un type natif (`case str(s)`, `int()`, `dict(d)`) ; une classe
    du moteur dont les champs lus sont publics (`case Finding(site, url)`) ;
    une classe importee d'un paquet, utilisee directement (`case
    ast.Constant(v)`) ; une classe du fichier qui pose elle-meme
    `__match_args__` a sa creation : `__match_args__ = ("x", "y")` (tuple ou
    liste de chaines constantes ; seuls les n premiers noms comptent),
    sinon son decorateur `@dataclass` (`dataclasses` ou
    `pydantic.dataclasses`, sans `match_args=False` ; tous les champs
    annotes comptent, sauf `ClassVar` et `KW_ONLY`), sinon une base
    `NamedTuple` directe. Une base importee sans `__match_args__`
    (`abc.ABC`, `Generic`, `Protocol`, `NamedTuple`, Enum,
    `pydantic.BaseModel`) n'ajoute rien ;
  - refuse : un nom non public lu ; une classe du fichier sans
    `__match_args__` propre (absent, ou herite d'une base du fichier, de
    `Context`, de `str`... : `dataclasses.dataclass(K)` appele plus tard le
    poserait a partir des champs) ; un `__match_args__` non calculable
    (metaclasse du fichier ou du moteur, `**kw` de classe, decorateur hors
    liste, `match_args=` non constant, base variable, autre base importee
    sans `__match_args__` declare dans la classe) ; une dataclass sans
    `__match_args__` litteral qui derive d'une classe du fichier, dont le
    corps lie `__annotations__` / `__annotate__`, ou dont le corps contient
    autre chose que des annotations, des constantes (ou conteneurs de
    constantes, lambda, nom natif, `dataclasses.field(...)` a `default=`
    constant), des `def` sans decorateur ou decorees par `staticmethod`,
    `classmethod`, `property`, `functools.cached_property`,
    `abc.abstractmethod`, `typing.override` / `final` / `overload`, des
    expressions et des `if` (le `__set_name__` ou le `__get__` d'une autre
    valeur ferait tourner du code du module avant `@dataclass`) ; une
    classe que le linter ne suit pas (import relatif ; import absolu d'un
    fichier du module, `from aide import K` ou `import aide` puis `aide.K`,
    `aide.pyw` ou paquet `aide/` compris ; attribut d'un fichier du module,
    parametre, nom relie, y compris par `global` / `nonlocal` dans une
    fonction : `from ipaddress import IPv4Address as K` puis `def f():
    global K ; K = Autre`) ; tout motif positionnel d'un fichier qui fait
    `from x import *`. Message : « motif positionnel 'case K(...)'
    interdit : <raison> — nommer les attributs publics (`case K(x=...)`) ».
    Remede : `case K(x=...)`, ou un `__match_args__` litteral dans la
    classe. Il l'emporte sur les champs de dataclass et sur une base
    importee ou du fichier, mais ne leve pas les refus d'une metaclasse du
    fichier ou du moteur (portee par la classe ou par une base du fichier),
    d'un decorateur hors liste, d'une base variable, de `**kw` de classe ni
    d'un `from x import *` ;
  - dans tout le code de production, meme sans motif : `__match_args__` ne
    se lie dans le corps d'une classe que par `__match_args__ = (...)` ou
    `[...]` de chaines constantes, en instruction directe du corps (ni nom,
    `+=`, `def`,
    propriete ou `global` ; ni sous un `if`, `while`, `for`, `try`, `with`
    ou `match` ; ni par un walrus, meme dans un defaut, un decorateur ou une
    base imbriques) : « '__match_args__' de la classe 'K' interdit : seul un
    tuple ou une liste de chaines constantes, en instruction directe du
    corps de la classe ... » ; la chaine `"__match_args__"` hors docstring
    (`setattr`, `type(nom, bases, dict)`, cle de dict) : « chaine
    '__match_args__' interdite ... » (`A024`) ; `K.__match_args__ = ...`
    hors du corps : `A025` (dunder).
- **Rien de ce qui vient du moteur ou d'un import ne se modifie** (`A025`) :
  - ctx et ce qu'il porte (`ctx.http_session.timeout = 1`,
    `ctx.config["x"] = 1`, `setattr`, `del`) ; `allowed_hosts` et
    `egress_hosts`, sur tout objet ;
  - un objet importe (monkeypatch : `json.dumps = f`,
    `setattr(json, "dumps", f)`), **`os.environ` compris** : un module
    n'ecrit jamais dans l'environnement ; le linter refuse
    `os.environ["COSINT_X"] = "1"`, `del os.environ[...]`, `setdefault`,
    `update`, `pop`, `popitem`, `clear`, `e |= {...}` sur un alias (`A025`),
    `os.putenv` et `os.unsetenv` (`A020`). Lire `os.environ["COSINT_X"]` (ou
    `UNIVERSAL_LOOKUP_*`) reste permis ; lire une autre cle par indice donne
    `A040` ;
  - une variable locale de fonction qui masque un import (`json =
    resp.json()` dans une fonction) n'est pas l'objet importe ; un parametre,
    une variable de corps de classe ou de niveau module du meme nom le
    reste : `json["x"] = 1` y est lu comme une modification du module `json`.
    Nommer la variable autrement ;
  - la classe d'un autre objet (`type(x).a = v`, `x.__class__.a = v`,
    `k = type(x)` puis `k.a = v`, `setattr` / `delattr`, une fonction ou une
    lambda du fichier qui rend la classe de son parametre, directement ou par
    une variable : `classe(x).a = v`) ; le parametre d'une fonction du
    fichier qu'un appel direct lie a un objet importe ou a la classe d'un
    autre objet (`def p(k): k.probe = None` puis `p(BaseModule)`) ;
    `type(self)` dans une methode qui n'est pas appelable non liee, `cls` et
    les classes du fichier restent permis ;
  - `type()`, `__class__` et `dataclasses.replace()` d'un objet du contexte,
    sauf pour le nommer (`type(x).__name__`, `.__qualname__`, `.__module__`)
    ou le comparer (`is`, `==`, `in`) ;
  - poser ou supprimer un attribut dunder, sur tout objet, `self` compris :
    seuls `__doc__`, `__name__`, `__qualname__`, `__module__`, `__wrapped__`,
    `__annotations__` et les champs d'exception (`__cause__`, `__context__`,
    `__suppress_context__`, `__traceback__`, `__notes__`) sont permis, plus
    `cls.__repr__ = f` (ou un autre dunder) sur le premier parametre d'une
    fonction du fichier qui ne sert que de decorateur de classes du fichier ;
  - un dict ou une liste neufs qui contiennent des valeurs de ctx (params,
    en-tetes, etat) se modifient librement ; ce qu'on tire de leurs elements
    reste protege, y compris par une copie ou une vue (`list(h)`,
    `h.values()`, `h.get(k)`, `next(iter(h))`). Un conteneur de tels
    conteneurs (`[(nom, [ctx.x])]`, `d.setdefault(k, []).append(ctx.x)`) :
    ses elements se modifient, pas ce qu'on tire des leurs. Affectation
    element par element (`a, b = ctx.x, {}` : `b` est libre), `enumerate`,
    `.items()`, `zip` et comprehensions sont suivis ;
  - une reliaison ecrite dans le corps meme d'une fonction, derniere liaison
    du nom, sans `nonlocal` / `global` (`opts = dict(opts)`), donne une
    variable neuve pour la suite ; une variable `ctx` liee autrement que
    comme parametre (`with decimal.localcontext() as ctx`) n'est pas le
    contexte ;
  - copier la config : `dict(ctx.config)` (ou `copy.deepcopy(dict(ctx.config))`).
    `copy.deepcopy(ctx.config)` passe le lint mais leve `TypeError` a
    l'execution (`mappingproxy`). `copy.copy()` d'un objet de ctx reste
    « atteint ».
- **Tout le code, tests compris** :
  - fichiers en UTF-8 sans BOM (un BOM fait refuser le fichier, `A000`) ;
    aucune declaration d'encodage, ou une declaration que Python lit comme
    utf-8 (`utf-8`, `utf8`, `u8`, `UTF_8`, `utf-8-unix`, `utf-8-sig`,
    `cp65001`) : tout autre codec donne `A093`. Lecture comme CPython : la
    premiere declaration fait foi, et la ligne 2 n'est lue que si la ligne 1
    est vide ou un commentaire ;
  - jamais `webbrowser`, `antigravity`, `site`, `concurrent.futures.process`
    (`A010`) ; ni `yaml.full_load`, `FullLoader` et les Loader non surs,
    `threading.settrace` / `setprofile`, `sys.monitoring`, `sys.remote_exec`,
    ni, sur tout objet, `subprocess_exec`, `subprocess_shell`,
    `load_extension`, `enable_load_extension` (`A020`) ; ni `f_code`,
    `gi_code`, `cr_code`, `ag_code`, `ag_frame`, `f_trace` (`A022`) ;
  - `__path__`, `__spec__` et `__loader__` sous toutes leurs formes (`A022`) ;
    reaffecter `__package__` ou `__name__`, ou un import relatif qui sort du
    dossier du module (`A023`) ; tout import qui passe par `__pycache__`
    (`A013`) ;
  - aucune source `.py` / `.pyw` sous `__pycache__/`, `.git/` ou
    `.pytest_cache/` hors de `data/` (`A092`).

### 2.7. Squelette minimal conforme

Voir fichier `modules/mastodon_profile/module.py` dans `skeleton_files` pour un module complet. Squelette minimal :

```python
from core.sdk import (
    BaseModule, Context, Target, Finding,
    BlockedByTarget, BlockedReason, TransientError,
)

class Module(BaseModule):
    def setup(self, ctx: Context) -> None:
        self._base = ctx.require("base_url")
        self._log = ctx.logger.bind(scope="init")

    def run(self, target: Target, ctx: Context):
        ctx.check_cancel()
        url = f"{self._base}/profile/{target.value}"
        resp = ctx.http_session.get(url, timeout=10.0)
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise BlockedByTarget(reason, detail=url)
        if resp.status_code == 404:
            return
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")
        yield Finding(
            site=target.hints.get("site", "example.com"),
            url=url, field="username", value=target.value,
            confidence=0.85, source="", fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(resp.content),
            confidence_breakdown={"path_200": 0.6, "marker_found": 0.25},
            rgpd_basis="donnee publique volontairement publiee",
        )

    def on_blocked(self, reason: BlockedReason, ctx: Context) -> None:
        ctx.logger.warning("module_blocked", reason=reason.value)

    def teardown(self, ctx: Context) -> None:
        pass
```

---

## 3. Manifest

Le `manifest.yaml` est le contrat declaratif. Charge **exclusivement** via `yaml.SafeLoader` puis valide par `core/manifest_schema.py::ModuleManifest` (pydantic v2, `strict=True`, `extra='forbid'`, `frozen=True`). Un test CI echoue si `yaml.load` unsafe apparait dans `core/` ou `modules/`.

Etat reel : le registre, le linter et le banc de test lisent le manifeste par
`core/manifest_yaml.py` (`load_manifest_file`), un SafeLoader borne. Avant
tout controle, sont refuses : un fichier de plus de 256 Kio ou non UTF-8, une
cle de fusion `<<` (ou `!!merge`), plus de 100 alias, un alias recursif, une
imbrication au-dela de 64 niveaux, plus de 50 000 noeuds ou plus de 1 Mi
caracteres une fois les alias developpes, un nombre (entier ou flottant,
etiquette `!!int` / `!!float` comprise) de plus de 256 caracteres
(« nombre YAML trop long » ; un entier sexagesimal `1:2:3` geant coutait un
temps quadratique). Refus : `L002`
« YAML invalide: ManifestYamlError: ... » (registre et `module lint`),
`ManifestYamlError` (banc de test). Les ancres et alias ordinaires restent
permis.

### 3.1. Champs obligatoires (racine)

| Champ | Type | Contrainte |
|---|---|---|
| `api_version` | semver | MAJOR doit matcher la fenetre engine (1.x en v1) |
| `slug` | regex `^[a-z0-9_]{3,40}$` | unique par kind |
| `kind` | enum ferme | `username\|email\|breach\|social\|domain\|phone\|image\|meta` |
| `version` | semver | version du module |
| `name` | str 1..200 | nom humain |
| `license` | SPDX | allowlist close |
| `author` | sous-objet | `name` + un contact : `url` (URL du projet) ou `email`. Les modules du depot COSINT utilisent `name: "COSINT"` et `url`, jamais `email` (§12.2) |
| `targets` | list[Kind] non-vide, unique | sous-ensemble de l'enum |
| `scope` | sous-objet | `domains` (non-vide) + `auth` + `reads_only: true` (Literal) |
| `rate` | sous-objet | `per_domain_rps` (0 < x <= 2.0) + `burst` (1..5) + `backoff_on_429` + `per_target_timeout_s` (1..60, defaut 15) |
| `legal_notice` | dict | `fr` ET `en`, chaque langue >=50 chars |
| `legal` | sous-objet | `tos_url` + `robots_checked_at` + `robots_policy` + `data_categories` + `pii_level` + `gdpr_lawful_basis` + `retention_hint_days` |
| `data_sources` | list[HttpUrl] non-vide | doc publique de chaque source |
| `blocked_signals` | sous-objet | au moins un de : `http_status`, `body_markers`, `headers_contains` |
| `probe` | sous-objet | fixtures `hit`, `miss`, `blocked` + **`soft_404`** (durcissement D17) |
| `pii_classes` | list[str] | allowlist des `Finding.field` |

### 3.2. Champs optionnels

| Champ | Defaut | Role |
|---|---|---|
| `signature` | None | ed25519 minisign ; conditionne tier `community_signed` |
| `trust_tier` | `local` | propose ; ecrase par le registry a la decouverte (`bundled` seulement dans `modules/` du paquet) |
| `entrypoint` | None | route pip `pkg.module:ClassName` |
| `deprecated` / `deprecated_reason` / `replaced_by` | False / None / None | cycle de vie gracieux |
| `depends_on` | `[]` | modules co-requis |
| `tags` | `[]` | libres, catalogage |
| `dependencies` | `[]` | PEP 508 ; `requests` / `urllib3` interdits |
| `python_requires` | None | `>=3.11` typique |
| `robots_override` | False | refuse hors tier `bundled` |
| `config_schema` | `[]` | **allowlist des cles lisibles via `ctx.require()`** (durcissement D06) |
| `log_fields` | `[]` | **allowlist des kwargs loggers** (durcissement D08) |
| `opsec_notice` | `false` | le module expose l'adresse IP de l'utilisateur a des tiers : voir 3.2 bis |
| `offline` | `false` | le module n'envoie **aucune** requete : voir 3.2 bis |
| `probe.canary_miss` | `false` | sonde des modules a contre-verification : voir §5.3 |
| `data_license` | None | licence des donnees **tierces** embarquees avec le module (`license` reste celle du code) : une ligne, 64 caracteres au plus, sans espace en bordure ; texte libre, hors allowlist SPDX |
| `data_attribution` | None | attribution que ces donnees demandent : `fr` ET `en` (autres langues admises), chaque valeur non vide, 500 caracteres au plus ; refuse sans `data_license`. L'ecrire sur une ligne, entre guillemets |

### 3.2 bis. `opsec_notice` et `offline` (etat reel, 0.4.0)

Toute recherche en ligne part de l'adresse IP de l'utilisateur : chaque service
contacte la voit et peut l'enregistrer, avec la valeur cherchee. COSINT
n'anonymise rien. Ces deux cles disent a l'application ce que fait le module ;
elles ne changent rien a son execution.

**`opsec_notice: true`** — a declarer quand le module :

- contacte **10 hotes ou plus** (c'est alors **obligatoire** : un manifeste de
  10 hotes ou plus sans la cle est refuse, quel que soit le tier) ; ou
- envoie une valeur qui identifie une personne (pseudo, adresse, numero, nom)
  a **plus d'un** service tiers ; ou
- se presente comme une recherche « universelle ».

Quand la cle vaut `true`, **chaque langue de `legal_notice` doit contenir le
mot « VPN »**, sinon le manifeste est refuse. Phrase a reprendre telle quelle
(et, pour un module du Market, dans `notice` de `market.json`, en fr, en et
pl ; elle compte dans les 800 caracteres) :

- FR : « Les requetes partent de votre adresse IP, visible des services
  interroges ; pour une enquete sensible, activez un VPN avant de lancer. »
  (avec les accents dans le manifeste)
- EN : "Requests leave from your own IP address, which the services contacted
  can see; for a sensitive investigation, turn on a VPN first."

Effet dans l'application : une ligne permanente « Part de votre adresse IP… »
sur la fiche du module dans le Market et dans l'infobulle du clic droit.

**`offline: true`** — a declarer quand le module ne fait **aucune** requete
(calcul local, donnees embarquees). Regles :

- incompatible avec `opsec_notice: true` ;
- regle de lint **A070** : hors de `tests/`, le code ne peut pas referencer
  `http_session`, sous aucune forme (attribut, nom, parametre, argument
  nomme, alias d'import, chaine exacte `"http_session"`). Commentaires et
  docstrings ne comptent pas ;
- le harness de test ne donne **aucun hote** a un module `offline` : une
  requete envoyee malgre la declaration fait echouer la sonde ;
- `scope.domains` reste obligatoire dans le schema : y laisser un hote
  substitut, jamais contacte.

**Ce que ces cles ne decident pas.** La fenetre d'avertissement de
l'application (adresse IP, VPN) s'affiche avant **toute** recherche qui quitte
le poste — donc pour tout module qui n'est pas `offline`, qu'il declare
`opsec_notice` ou non — au plus une fois toutes les 12 heures. **Un module
personnel (cree ou importe) la declenche toujours**, quoi que dise son
manifeste : son auteur ne peut pas la faire taire en omettant une cle, en
restant a 9 hotes ou en ecrivant `offline: true`.

### 3.3. Policies engine-level v1.0 (refus au gate)

- `kind: image` + pattern reverse-search (`reverse`, `image_search`, `visual_lens`) dans slug/name = refus.
- `kind: phone` + `scope.auth != none` = refus.
- `scope.reads_only != true` = refus.
- `pii_level: high` = refus.
- `scope.auth: required` = refus.
- `robots_override: true` hors tier `bundled` = refus.
- **Chaque host de `scope.domains` doit apparaitre dans le set `hosts(data_sources) ∪ host(legal.tos_url)`** — durcissement D02 (anti-weaponisation). Seule exception : un module `bundled` de plus de 50 hotes, dont la liste est generee a partir d'un jeu de donnees livre et verifiee par ses propres tests.
- **Chaque entree de `scope.domains` est un nom d'hote nu, en minuscules** (253 caracteres au plus). Refuses : joker (`*`), gabarit (`{account}.exemple.org`), schema, chemin, port, identifiants places avant l'hote, point initial ou final, label vide, tiret bas, majuscules, et **toute adresse IP**, y compris ecrite comme un entier ou en hexadecimal (dernier label tout en chiffres ou en `0x…`). La liste est donc fermee et lisible : pas de sous-domaine implicite, pas d'hote calcule a partir de la cible.
- **10 hotes ou plus** dans `scope.domains` sans `opsec_notice: true` = refus ; `opsec_notice: true` sans le mot « VPN » dans chaque langue de `legal_notice` = refus ; `offline: true` avec `opsec_notice: true` = refus (3.2 bis).

### 3.4. `core/manifest_schema.py`

Voir `skeleton_files`. Implemente : `strict=True`, `extra='forbid'`, `frozen=True` ; SPDX allowlist close ; `author.email` validee via `EmailStr` ; `legal_notice` bilingue fr+en >=50 chars + mots-cles obligatoires (CGU/robots/RGPD) ; `scope.reads_only: Literal[True]` ; validators `_data_sources_match_scope` (D02), `_phone_image_policy`, `_robots_override_tier`, `_legal_notice_keywords`.

### 3.5. Exemple reference

Voir `modules/mastodon_profile/manifest.yaml` dans `skeleton_files`. Kind `social`, scope restreint a une instance Mastodon, rate 0.5 rps per domain, burst 2, blocked_signals avec patterns Cloudflare + hCaptcha, fixtures completes.

### 3.6. Trust tiers + rapport

`bundled` > `community_signed` > `community` > `local`. Config engine `min_trust_tier` (defaut dev=`local`, CI=`community`, prod API=`community_signed`). Chaque Finding porte `source_module=<slug>@<version> [trust_tier]` + le `legal_notice`. Trust Ledger en pied de rapport liste chaque module charge, tier, derniere probe, statut signature, cost import, hash tree.

> [durcissement adversarial — malicious_author] `verdict.signature_ok` par defaut = `False` (jamais `True` en placeholder, D03). Promotion a `community_signed` uniquement si `signature_ok is True and manifest.signature is not None and publisher_key in trusted_publishers`. Test release-gating : `test_unsigned_never_reaches_signed_tier`.

---

## 4. Decouverte & chargement

### 4.1. Trois passes, zero import avant le gate

1. **entry_points PyPI** (greffe optionnelle) : `importlib.metadata.entry_points(group="universal_lookup.manifests")` lu **avant** `universal_lookup.modules`. Manifest parse d'abord ; classe importee uniquement au `load_module()`. Tier hint `community`.
2. **Walk `MODULES_PATH`** : env `UNIVERSAL_LOOKUP_MODULES_PATH` semantique PATH. Defaut project > user > system : `./modules/`, `~/.config/universal-lookup/modules/`, `/usr/share/universal-lookup/modules/`. `_graveyard`, `_archive`, tout prefixe `_`/`.` sont skip.
3. **Bundled first-party** : `importlib.resources.files("universal_lookup.modules")`. Tier `bundled` d'office.

### 4.2. Gate 4 phases

Chaque candidat traverse `core.probe.admit(source_path)` :

1. **Parse manifest** : `yaml.SafeLoader` + pydantic strict.
2. **Lint statique AST** sur `module.py` **ET** sur `rglob('*.py')` du module dir (durcissement D01) + hash de chaque fichier pour l'import-hook au load.
3. **Signature ed25519** : minisign sur `canonical(tree_hash || manifest_sans_signature)`. Fail-closed defaut (D03).
4. **Probe runtime en subprocess sandbox** : 6 fixtures (`happy_path`, `not_found`, `cloudflare_interstitial`, `robots_disallow`, `rate_limit`, `soft_404`). `RLIMIT_AS=512MB`, `RLIMIT_CPU=10s`, `RLIMIT_NOFILE=64`, seccomp-bpf, egress firewalle a `127.0.0.1:<port>`.

Verdict cache SQLite keye `(path, mtime_root, tree_hash)`.

### 4.3. Import lazy, isole, scope

- Declenche au premier `engine.lookup(target)` resolvant vers ce module.
- `importlib.util.spec_from_file_location` avec **`sys.path` scope au seul repertoire** le temps de l'`exec_module` — anti-planted-`json.py`.
- Nom isole `universal_lookup._modules.<slug>_<version_underscored>`.
- Classe attendue : `Module` top-level, sous-classe de `core.sdk.BaseModule`.

> [durcissement adversarial — malicious_author] `_import_and_instantiate` recompute le `tree_hash` depuis le disque et le compare a `rec.tree_hash` **avant** `exec_module` (D04). Dev-mode watcher polle **chaque `.py` et chaque data file**, pas seulement `manifest.yaml`.

> [durcissement adversarial — malicious_author] L'engine installe un `sys.meta_path` finder qui refuse tout import dont l'origine est un `.py` sous `source_path` et pas dans la hash-allowlist produite au gate. Alternative : enforcer "module mono-fichier".

**Etat reel (chargement).**

- `module.py` est lu une fois, son empreinte comparee a celle admise par le
  gate, puis compile depuis son **texte UTF-8**, celui que le linter a lu :
  une declaration d'encodage (`# -*- coding: ... -*-`) n'a aucun effet, une
  source non UTF-8 est refusee.
- Nom isole reel : `cosint_loaded_modules.<slug>_<version>_<n>` (`n` :
  numero de chargement dans le processus ; les caracteres de la version hors
  `[0-9A-Za-z_]` deviennent `_`), sous un paquet parent `cosint_loaded_modules`
  qui ne contient aucun fichier.
- `sys.path` pendant l'execution de `module.py` : le dossier du module en
  tete, puis le `sys.path` courant **sans** le dossier courant (stdlib,
  site-packages et racine `cosint/` restent disponibles), et non le seul
  dossier du module.
- Les autres fichiers du module (aides, sous-paquets, imports paresseux dans
  `run()`) passent par un crochet place en tete de `sys.path_hooks` (et non
  par un finder `sys.meta_path`) : source `.py` / `.pyw` seulement, empreinte
  SHA-256 comparee a celles admises par le gate (`py_file_hashes`),
  compilation depuis le texte UTF-8, aucun `.pyc` lu ni ecrit dans le dossier
  du module. Ne sont pas importables (`ModuleInvalidError`) : un fichier
  modifie ou ajoute apres l'admission, une source rangee sous `__pycache__/`,
  `.git/` ou `.pytest_cache/`, un `.pyc` sans source, une archive, et, en
  production, tout fichier sous un dossier `tests/`, `fixtures/` ou
  `cassettes/`, a la racine comme a n'importe quel niveau (`pkg/tests/x.py`,
  `a/b/fixtures/y.py`), quelle que soit la route (`from . import *` avec
  `__all__ = ["tests"]` compris) ; le banc de test y garde acces. Seul un
  nom de dossier entier compte (`mytests/`, `tests_utils/` restent admis), et
  les noms sont compares tels quels, comme le linter : `Tests/` n'est pas
  `tests/` (code de production ordinaire, avec son empreinte).
- **Imports entre fichiers du module : relatifs** (`from . import aide`,
  `from .paquet import outil`). Ils fonctionnent (Python 3.14 compris) et
  restent propres a chaque chargement. Un import absolu (`import aide`)
  inscrit un nom **global** dans `sys.modules` : deux modules qui font
  `import outils` recoivent le meme objet (le premier charge l'emporte), et un
  import absolu d'un fichier du module place dans `run()` (apres le
  chargement) echoue (`ModuleNotFoundError`). Un nom de tete que fournissent
  la stdlib ou le reste de `sys.path` n'est jamais resolu vers un fichier du
  module : une aide nommee `json.py`, `profile.py` ou `code.py` s'importe en
  relatif (`from . import json`), sinon le module recoit le vrai `json`.
  Le linter suit les deux formes (§2.6 bis), mais refuse (`A013`) un
  import absolu d'un fichier du module ecrit dans un fichier importe par un
  autre, un fichier `.pyw` hors `tests/`, un `x.py` a cote d'un paquet `x/`,
  un dossier sans `__init__.py` importe comme paquet (donner un
  `__init__.py` a chaque sous-paquet), et le `from . import x` d'un fichier
  de la racine quand `module.py`, paquet de ces fichiers, lie `x` a un
  import ou a un autre fichier alors qu'un `x.py` existe.
- L'instance recoit une copie profonde du manifeste (§2.4 ter).
- Au chargement, `load_module` refait le lint et compare le `tree_hash` (D04) :
  un fichier change entre l'admission et le chargement fait refuser le
  module.

### 4.4. Collisions

Cle registry : `(slug, version)` exacte. Doublons = `CollisionError`. `load_module(slug)` sans pin leve si plusieurs versions coexistent. Disable allowlist dans `~/.config/universal-lookup/modules.toml` (etat reel : cle racine `disabled`, chaines seulement, voir §0 bis).

### 4.5. API versioning — fenetre N / N-1

`MODULE_API_VERSION = "1.0.0"`, `_SUPPORTED_MAJORS = {1}`. `manifest.api_version` MAJOR hors fenetre = skip. **Durcissement D26** : a l'instantiation, `assert instance.SDK_API == manifest.api_version`. `SDK_API` est une property read-only ; `__init_subclass__` refuse tout override (une subclass qui pose `SDK_API = "2.0"` leve `TypeError` au chargement).

### 4.6. Dev-mode hot reload

`UNIVERSAL_LOOKUP_DEV=1` -> thread daemon polling 5s sur mtime de **tous** les `.py` et data files. Change -> reload. Desactive par defaut en prod.

---

## 5. Garde-fous & validateur

### 5.1. Un seul code path, trois points d'entree

- CLI local : `universal-lookup module lint <path>` / `module check <path>`.
- CI : `.github/workflows/compliance.yml`.
- Engine boot : `core/registry.py::admit()`.

Tous trois appellent `core/probe.py::admit(path)`. Zero derive.

### 5.2. Etage 1 — Manifest + AST + PII + secrets

Voir `core/linter.py` dans `skeleton_files`. Checks :

- Manifest pydantic strict.
- **AST walker `DenyListWalker`** : imports interdits (requests, httpx, urllib.request, aiohttp, pycurl, http.client, socket, ssl, ctypes, subprocess, pickle, marshal, shelve, importlib*, threading, multiprocessing, concurrent.futures, atexit, signal, _thread, asyncio.to_thread, asyncio.run_coroutine_threadsafe — D25) ; appels interdits (`eval`/`exec`/`compile`/`__import__`/`getattr` en position dynamique — D05) ; `open()` hors `ctx.workdir` ; `os.environ[...]` hors `UNIVERSAL_LOOKUP_*` ; prefixes FS interdits ; string literals matchant PII regex sans declaration dans `pii_classes`.
- **AST walker `LoopRuleWalker`** : A050 (retry loop apres 429), A080 (streaming yield obligatoire), A081 (check_cancel dans boucle http), A007 (on_blocked limite a ctx.logger.*).
- **Secret scan** `detect-secrets` (D15).
- **Walk de tous les `.py`** sous `source_path`, pas seulement `module.py` (D01). Hash par fichier pour l'import-hook au load.

**Etat reel : codes rendus par `module lint` et par le registre.** Chaque
probleme est `{code, severity, message, file?, line?}`. Tous sont des erreurs,
sauf `S000`, `W010` et `W020` (avertissements). Portee : « prod » = hors de
`tests/`, « tout » = tests compris. Regles detaillees au §2.6 bis, limites au
§0 ter. Plafonds du rapport : §0 bis (`module lint`, `module list`).

| Code | Portee | Refus |
|---|---|---|
| `F000`, `F001` | — | dossier introuvable ; `manifest.yaml`, `module.py` ou `LEGAL.md` manquant |
| `L001`, `L002`, `L003` | — | manifeste absent, YAML invalide ou hors bornes (§3), schema refuse |
| `A000` | tout | fichier illisible (syntaxe, non UTF-8, BOM) |
| `A007` | tout | `on_blocked` appelle autre chose que `ctx.logger.*` |
| `A010` | tout / prod | import HARD_DENY (tout : `subprocess`, `webbrowser`, `site`...) ; reseau direct et sorties reseau d'apparence anodine, `inspect`, `gc`, `rlcompleter`, modules qui executent du code donne en chaine (`pip` compris), paquets tiers qui ouvrent des connexions (`httpcore`, `h11`, `h2`, `anyio`, parties reseau de `dnspython`, `email_validator.deliverability`, `validate_email` sans `check_deliverability=False`) (prod) ; y compris un module interdit atteint par reexport (`from dataclasses import inspect`, `logging.handlers.pickle`) ; `createDOMBuilder`, `parseURI`, `setFeature`, methodes reseau de la boucle asyncio sur un autre objet que `self` / `cls` (prod) |
| `A012` | tout | `from X import *` (import absolu) |
| `A013` | prod / tout | import de `tests/`, `fixtures/` ou `cassettes/`, `from . import *` dont le `__all__` les nomme ou n'est pas une liste de chaines constantes (prod) ; fichier `.pyw`, `x.py` a cote d'un paquet `x/`, dossier sans `__init__.py` importe comme paquet, `__init__.py` qui lie le nom d'un de ses sous-fichiers a un import ou a un autre fichier du module (aussi par un fichier frere : `from .lien import aide`, `from .lien import *`, ou par le paquet parent : `from .. import aide`, `from .. import *`), `from . import x` d'un fichier de la racine quand `module.py` (paquet de la racine) lie `x` a un import ou a un autre fichier alors qu'un `x.py` existe, nom qu'un fichier importe lie a plusieurs imports, fichiers ou alias lu d'un autre fichier (`from .compat import json`, `compat.json`, etoile), import absolu d'un fichier du module dans un fichier importe, chemin qui revient par un cycle d'imports (`a.b.a`), import entre fichiers que le linter ne suit pas entierement (plus de 8 fichiers, fichier de plus de 1 Mo qui importe, plus de 5000 noms, chaines d'alias trop longues, cycle de noms sans point fixe ; le message nomme la cause et le fichier) (prod) ; tout import qui passe par `__pycache__` (tout) |
| `A014` | prod | import du moteur autre que `from core.sdk import <nom de __all__>`, y compris un import absolu des paquets `cli`, `modules` ou `market` de la racine du moteur, `import __main__` / `from __main__ import ...` / `import __mp_main__`, le nom `__main__` / `__mp_main__` importe d'un autre module (`from rlcompleter import __main__`, aussi en relatif, fichier `__main__.py` du module compris) et l'attribut `.__main__` d'un module (`rlcompleter.__main__`, aussi par `getattr`) |
| `A020` | tout / prod | reference ou appel interdit (`eval`, `exec`, `vars`, `os.system`, `sys.modules`, `getattr` a nom calcule sur builtins/os/sys, `yaml.full_load`, `threading.settrace`, `sys.monitoring`, `load_extension` ou `subprocess_shell` sur tout objet...) ; module importe (sensible ou non, aussi reexporte par un autre module : `logging.time`, `getattr(logging, "time")`), `os.environ`, `getattr`/`setattr`/`delattr`, `update_wrapper` / `wraps` ou `validate_email` passes comme valeur, `wraps(...)` hors des formes admises, `operator.attrgetter` / `methodcaller` a nom calcule, `string.Formatter`, `typing.get_type_hints`, `types.FunctionType` appele, `timeit.timeit`..., chaine lue comme un type qui contient un appel, `locals()` hors du corps d'une fonction, dans une fonction qui lie un import ou pris comme valeur ; module lie dans un corps de classe, compare a autre chose qu'une constante ou passe a `isinstance` contre une classe du fichier ; fichier du module qui importe des modules pris comme valeur ; nom lie a plusieurs imports ou alias dans des portees qui se voient, quand une cible est un module surveille ou un fichier / objet du module, quand le fichier echoue relu sous l'une des cibles (« avec 'j' = ujson : ... ») ou au-dela de 8 cibles ; « suivi des alias inacheve » (chaines d'alias au-dela du budget) (prod) |
| `A021` | tout | appel reseau au niveau du module |
| `A022` | tout / prod | attribut d'evasion (`__subclasses__`, `__globals__`, `f_code`, `gi_code`, `f_trace`...) ; `__path__`, `__spec__`, `__loader__` sous toutes leurs formes (tout) ; `__self__`, `__func__`, `__init_subclass__`, `__subclasshook__`, `__class_getitem__` hors `super()` (prod) |
| `A023` | tout | reaffecter `__package__` ou `__name__` ; import relatif qui sort du dossier du module |
| `A024` | prod | attribut prive ou interne d'un objet autre que le proprietaire (noms sunder compris hors de leur classe, Enum importee comprise) ; noms internes du moteur meme sur `self` (tout nom `_cosint_*`, noms prives de `Context`) ; chaine constante qui contient un nom `_cosint_*`, ou chaine `"__match_args__"` (hors docstrings) ; motif de classe positionnel `case K(a, b)` dont le linter ne prouve pas que les noms lus sont publics ; `__match_args__` de classe autre qu'un tuple ou une liste de chaines constantes en instruction directe du corps ; dunders de copie, de serialisation et de descripteur ; attribut prive ou interne lu par `super(X, self)` hors classe englobante ; `_x=` vers ctx ou `core.sdk`, `_cosint_x=` vers tout appel ; alias pydantic prives ou non constants ; `assigned=` / `updated=` de `update_wrapper` prives ou non constants, ou hors des valeurs par defaut pour une enveloppee etrangere ; redefinir `super` |
| `A025` | prod | modifier (attribut, indice, `setattr`, `del`) ctx ou ce qu'il porte, un objet importe (module reexporte compris : `logging.time.monotonic = f`), `os.environ` (indice, `setdefault`, `update`, `pop`, `clear`, `\|=`...), la classe d'un autre objet (`type(x).a = v`, aussi rendue par une fonction ou une lambda du fichier), `allowed_hosts` / `egress_hosts` ; poser ou supprimer un dunder hors liste blanche, ou un nom sunder hors d'une methode d'une Enum du fichier ; enveloppe ou enveloppee interdites de `update_wrapper` / `wraps` ; `type()` / `__class__` / `replace()` d'un objet du contexte ; `object.__setattr__(self, ...)` d'un nom public du moteur |
| `A030`, `A031` | tout | ecriture de fichier hors `ctx.workdir` ; prefixe de chemin interdit |
| `A040` | tout | `os.environ[...]` lu hors `COSINT_*` / `UNIVERSAL_LOOKUP_*` |
| `A050`, `A080`, `A081` | prod | regles de boucle (§2.6 regles 4 et 9) |
| `A060` | tout | `headers={"User-Agent": ...}` ecrit dans un appel |
| `A070` | prod | module `offline` qui reference `http_session` (§3.2 bis) |
| `A090`, `A091` | tout | binaire importable ; bytecode hors `__pycache__` |
| `A092` | tout | source `.py` / `.pyw` sous `__pycache__/`, `.git/` ou `.pytest_cache/` (hors `data/`) |
| `A093` | tout | declaration d'encodage PEP 263 que Python ne lit pas comme utf-8 (lecture de CPython : premiere declaration, ligne 2 seulement apres une ligne 1 vide ou de commentaire) |
| `P001` | prod | chaine qui ressemble a une donnee personnelle (§12.4) |
| `S000`, `S001`, `S010` | — | detect-secrets absent (avertissement), en echec, secret trouve |
| `L004`, `L005` | registre | revalidation au tier `local` refusee ; `api_version` hors fenetre |
| `R001` a `R007` | registre | slug et version deja declares ; slug d'un module embarque ; controle impossible ; synthese des problemes d'un module (`R004`) ; entree reduite ou synthese de la liste des modules (`R005`, avertissement sur une entree admise reduite) ; module trop volumineux pour etre controle, refuse avant le lint (`R006`) ; controle interrompu, temps borne (`R007`) ; bornes : §0 bis |
| `W010` ; `W020` | registre ; gate (`admit`) | tier ramene a `local` ; signature declaree mais non verifiable (avertissements) |

Code de sortie de `python -m core.linter` : 1 pour `L`/`F`, 2 pour `A`, 3 pour
`P`, 5 pour `S` (le plus grave l'emporte) ; `cosint module lint` sort en 1 des
qu'une erreur est trouvee.

### 5.3. Etage 2 — Probe runtime sandboxee

Harnais pytest-httpserver. Six fixtures canoniques (voir `core/probe.py`). Audit counters remontes : `retry_attempts`, `sleep_calls`, `ua_rotations`, `egress_hosts`, `rate_violations`, `bytes_written_outside_workdir`, `fd_delta`, `thread_delta`. Les tests obligatoires assertent sur ces compteurs.

**Etat reel (0.4.0) : ce que fait `cosint module probe`.** Quatre choses a
savoir en ecrivant un module :

- **Module `offline: true` : seule la sonde `miss` est rejouee**, et aucun
  fichier de fixture n'est exige (les cles `probe.hit` / `miss` / `blocked`
  restent obligatoires dans le manifeste). `hit`, `blocked` et `soft_404` ne
  sont pas rejouees : elles dependent d'une reponse HTTP que ce module ne lit
  jamais. Le module doit se charger et ne rien trouver, sans exception ; son
  client n'autorise aucun hote (une requete leve `ScopeViolation`). Un
  `probe OK` ne prouve donc pas qu'il trouve quoi que ce soit : les cas
  positifs se testent dans `tests/`.
- **La cible de la sonde est toujours `cosint_probe`**, et la sonde appelle
  `module.run()` directement, sans passer par `accepts_target`. Un module qui
  valide strictement son entree (adresse e-mail, numero, nom en deux mots…)
  doit donc laisser passer cette seule valeur dans `run()`, comme le fait
  `market/btc_address` (constante `PROBE_SENTINEL`), puis la traiter telle
  quelle. Sur cette valeur, ne pas rendre de ligne de synthese : la sonde
  `miss` exige **zero** resultat, sans exception.
- **Une seule fixture repond a toutes les requetes** d'un rejeu : `hit`,
  `miss` ou `blocked`. Un module a plusieurs sources voit donc le meme corps
  sur chacune ; les analyseurs qui ne le reconnaissent pas doivent ne rien
  rendre et ne rien lever.
- **`probe.canary_miss: true`** (facultatif, defaut `false`) : pendant le rejeu
  de `hit`, une requete dont l'URL ne contient **pas** la cible de la sonde
  recoit la fixture `miss` (statut, en-tetes, corps). A declarer quand le
  module recontrole chaque resultat avec un nom tire au hasard : sans cela, la
  fixture `hit` « trouverait » aussi le nom au hasard et annulerait tous les
  resultats. Sans effet sur `miss`, `blocked` et `soft_404`.

La sonde prouve peu pour un module pilote par des donnees : les vraies
assertions sont dans `tests/`, avec un transport factice qui route par URL.
Le linter applique aussi ses regles dures (imports, ecritures de fichiers)
aux fichiers de `tests/`.

**PII gate, sondes et banc de test (etat reel).**

- Les sondes de `cosint module probe` appliquent le PII gate comme l'engine :
  seuls comptent les Findings dont le champ figure dans `pii_classes`, plus
  ceux passes a `ctx.emit_finding`. Le detail nomme les champs ecartes
  (« N ecarte(s) (champ hors pii_classes ou Finding illisible : ...) »)
  ; une sonde `hit` qui ne rend que des champs non declares echoue. Le
  `Context` des sondes est entierement scelle : un module qui ecrit dans ctx
  echoue des le chargement.
- Banc `core.sdk.testing` (tests du module) : `harness.run(...)` rend les
  Findings **bruts** de `run()` (champ non filtre, `source` non tamponnee),
  pour que le test voie ce que le module produit ; ceux passes a
  `ctx.emit_finding` arrivent, filtres et tamponnes, dans `harness.emitted`.
  Le banc ne dedoublonne pas : un Finding passe par les deux voies figure
  dans les deux listes. Verifier dans ses tests que chaque champ rendu figure
  dans `pii_classes`.
- Le `Context` du banc est scelle, sauf `http_session` et `_emit_sink` ;
  `ModuleHarness(dossier, sealed=True)` donne le `Context` entierement scelle
  de l'engine. Configuration et horloge se donnent a la construction :
  `ModuleHarness(dossier, config={"cle": "v"}, now=lambda: instant)` ou
  `module_harness(module_root=dossier, config=..., now=...)` (par defaut :
  configuration vide et heure UTC courante) ; un autre contexte se derive par
  `dataclasses.replace(harness.ctx, config=...)`. Comme dans l'engine, le
  module recoit une copie profonde du manifeste (`harness.manifest` reste
  celui lu sur le disque, `harness.module.manifest` est la copie), et
  `pii_classes`, hotes autorises, `config_schema` et `blocked_signals` sont
  figes avant son chargement. La cible passee a `run()` porte des `hints` en
  dict ordinaire, comme dans l'engine. `harness.http.get` (comme `post` et
  `head`) se remplace par affectation pour compter ou envelopper les appels
  (§2.4 ter). Le banc charge le code source seul, sans
  controle d'empreinte, et garde acces a `tests/` et `fixtures/`.

### 5.4. Etage 3 — Integration CI

`.github/workflows/compliance.yml`. Matrix Python 3.11..3.14. `VCR_RECORD_MODE=none` + `UNIVERSAL_LOOKUP_NET_DENY=1` ; `NoNetworkTransport` sur `ctx.http`.

### 5.5. Runtime capability layer

L'AST est advisory ; le runtime est authoritatif.

Etat reel : aucun des mecanismes ci-dessous n'existe, sauf le budget temps par
module (fil de travail ; un module coupe n'est pas tue). Les gardes
d'execution reelles sont celles du §2.4 ter, et leurs limites sont au §0 ter.

- `sys.addaudithook` cote engine (D05) : surveille `import`/`exec`/`compile`/`open(w/a/x)`/`socket.*`/`subprocess.*` dans la stack d'un module.
- Wall-clock dur par target (D11) via thread + `PyThreadState_SetAsyncExc` + kill si encore vivant.
- Option `UNIVERSAL_LOOKUP_SUBPROCESS_SANDBOX=1` pour tier `community`/`local` : chaque `run()` en subprocess reutilisable (seccomp + RLIMIT_CPU).
- Snapshot FD + thread avant/apres chaque `run()` : delta > 0 pour tier non-bundled = `FatalModuleError('resource_leak')`.
- `pip check` au registry boot (D24) : refuse ou degrade un module en conflit transitif.
- Import-cost budget : chaque module importe en subprocess avec RLIMIT ; refus au-dessus de seuil.

---

## 6. Scaffolder

### 6.1. Verbes CLI

Version cible. Les commandes qui existent sont au §0 bis.

```
universal-lookup module new <slug> --kind <kind> --author "Nom <email>" \
    --contact <url_abuse> [--domain <host>] [--path ./modules/] \
    [--license MIT] [--api-version 1.0] [--no-input]

universal-lookup module lint   <path>
universal-lookup module dev    <path> [--live]
universal-lookup module check  <path> [--live-probe --allow-live]
universal-lookup module list   [--conflicts]
universal-lookup module disable <slug>

# Optionnels
universal-lookup module audit     <path>
universal-lookup module reload    <slug>
universal-lookup module uninstall <slug> --purge-cache
universal-lookup doctor
```

### 6.2. Prompts interactifs

`rich.Prompt` ; `git config` inspecte pour `author_name`/`author_email`. Variables Jinja2 : `slug`, `name_pretty`, `class_name`, `kind`, `domain`, `author_name`, `author_email`, `contact`, `license`, `year`, `api_version`.

### 6.3. Arborescence generee

```
<path>/<slug>/
├── manifest.yaml
├── module.py
├── LEGAL.md              (obligatoire au gate)
├── README.md
├── LICENSE
├── CONTRIBUTING.md
├── CHANGELOG.md
├── fixtures/
│   ├── hit.html
│   ├── miss.html
│   ├── soft_404.html     (durcissement D17)
│   ├── cf_challenge.html
│   └── captcha.html
├── tests/
│   ├── __init__.py
│   ├── test_<slug>.py
│   └── cassettes/.gitkeep
└── .github/workflows/module-ci.yml
```

### 6.4. Post-generation

Le scaffolder valide le manifest rendu via `ModuleManifest.model_validate()` **avant d'ecrire**. Puis lance `module lint` immediat. Refuse de regenerer sur un dossier existant sans `--force`.

### 6.5. Gabarits (v0.3.0)

Tous sous `cli/templates/module_scaffold/*.tmpl`, rendus par `string.Template`
(stdlib, aucune dependance Jinja). Les saisies utilisateur sont nettoyees
(caracteres de controle retires) puis inserees via `json.dumps` (litteral
valide en YAML comme en Python). Rendu dans un dossier temporaire du dossier
cible, lint, puis renommage atomique en `DEST/<slug>` ; refus si le dossier
existe. Commande reelle :

```
cosint module new <slug> --kind <k> --targets k1,k2 --name "<nom>"     --author "<auteur>" --contact <url|email>     --url-template "https://site.tld/{target}" --dest <dossier>     [--format json] [--no-input]
```

---

## 7. Tests & documentation

### 7.1. Pattern vcrpy

- `record_mode='once'` par defaut ; replay strict en CI (`VCR_RECORD_MODE=none`).
- `match_on=['method','scheme','host','path','query']`.
- `filter_headers=['authorization','cookie','set-cookie','x-api-key','x-csrf-token']` ; `filter_query_parameters=['token','api_key','sig','signature']`.
- `allow_playback_repeats=False` — detecte un module qui boucle.
- `decode_compressed_response=True`.
- `before_record_response=scrub_pii` — 10 patterns regex (email, phone, CC, IBAN, IPv4/v6, JWT, hex-keys, NIR, resume filenames).
- CI : `NoNetworkTransport` monte sur `ctx.http` ; toute requete hors cassette leve `NetworkAccessDenied`.

### 7.2. Fixture `blocked_page_mock` + decorateur `@expects_blocked_by`

Fixtures canoniques : `cloudflare_interstitial.html`, `cloudflare_managed_challenge.html`, `hcaptcha_wall.html`, `recaptcha_wall.html`, `akamai_bot_manager.html`, `perimeterx_block.html`, `datadome_block.html`, `rate_limit_429.html`.

Le decorateur asserte : `Blocked` leve avec la bonne raison OU `ModuleStatus.BLOCKED` retourne, + `retry_count == 0`, + `sleep_calls == 0`, + `ua_rotations == 0`, + `rate_violations == 0`, + `egress_hosts ⊆ scope.domains`.

### 7.3. Cinq tests parametres obligatoires

```python
def test_lookup_hit(harness):           # hit  -> >=1 Finding
def test_lookup_miss(harness):          # miss -> []
def test_blocked_handshake(harness):    # blocked -> BLOCKED
def test_soft_404(harness):             # D17 : 200+miss_markers -> []
def test_rate_limit_respected(harness): # D14 : 429 -> <=2 tentatives
```

CI refuse le module si un seul echoue.

### 7.4. Procedure "le site a change"

1. Reproduire en local sans cassette : `rm tests/cassettes/<test>.yaml && UNIVERSAL_LOOKUP_RECORD=1 pytest ...`.
2. Relire ligne par ligne le diff de la nouvelle cassette — ajouter au scrubber tout pattern residuel.
3. Ajuster marqueurs + parser ; garder les noms de `Finding.field` identiques ou bumper MAJOR.
4. Bumper `manifest.version` (PATCH/MINOR/MAJOR), mettre a jour `CHANGELOG.md`, commit atomique.

Red flag : si recorder exige login/cookie session/UA custom -> `deprecated: true`, pas patch.

### 7.5. CONTRIBUTING.md racine (checklist 9 points)

Voir `skeleton_files/CONTRIBUTING.md`. Checklist legale 5 bullets + checklist technique 9 bullets + processus takedown + review mainteneur 9 criteres non negociables.

### 7.6. Takedown

```makefile
takedown:
	@test -n "$(MODULE)" || (echo "Usage: make takedown MODULE=<kind>/<slug>"; exit 1)
	git rm -r modules/$(MODULE)
	universal-lookup module uninstall $$(basename $(MODULE)) --purge-cache
	@echo "\n## [TAKEDOWN] $(shell date +%Y-%m-%d)" >> CHANGELOG.md
	@echo "- Removed module: $(MODULE)" >> CHANGELOG.md
	git add CHANGELOG.md
	git commit -m "takedown($(MODULE)): remove module + purge cache"
```

---

## 8. Durcissements issus de la verification adversariale

Table consolidee des 27 durcissements extraits des trois rapports adversariaux (malicious_author / clumsy_author / engine_robustness). Chaque ligne nomme le vecteur dans chacun des trois angles et le fix integre au contrat.

| # | Durcissement | Angle malicious | Angle clumsy | Angle engine | Section |
|---|---|---|---|---|---|
| D01 | Lint de **tous** les `.py`, pas seulement `module.py` + import-hook hash-allowlist | Sibling `helpers.py` importe `requests` | Aide-fichier qui echappe au radar | sys.meta_path finder (etat reel : crochet `sys.path_hooks`, source seule verifiee par empreinte, §4.3) | §4.2, §5.2, `core/linter.py` |
| D02 | `scope.domains ⊆ hosts(data_sources) ∪ host(tos_url)` | Weaponisation userbase vs tiers | Incoherence silencieuse | Telemetrie engine-wide RPS par host | §3.3, `core/manifest_schema.py` |
| D03 | `signature_ok` fail-closed par defaut | Placeholder-returns-True promeut unsigned | Author oublie de signer | Release-gating test | §3.6, `core/probe.py` |
| D04 | TOCTOU post-admission : recompute `tree_hash` au `load_module()` | Swap `module.py` apres admit | Edition dev-mode non detectee | Watcher mtime tous `.py` + data | §4.3, `core/registry.py` |
| D05 | Runtime audit hook (sys.addaudithook) | `getattr(...).__import__` dynamique | Appel reseau involontaire | Watchdog subprocess + seccomp | §5.5 |
| D06 | `ctx.config = MappingProxyType(full_config['modules'][slug])` | Lecture secrets autres modules | Confusion scope config | ConfigMissingError hors `config_schema` | §2.4, §5 |
| D07 | `on_blocked()` : `ctx.http_session` remplace par `NullHttpClient` | Exfiltration apres detection | Appel reseau involontaire | AST rule A007 | §2.6 regle 6 |
| D08 | ScopedLogger : kwargs allowlist + scrub PII + rate ceiling + tier-level cap | Logger comme canal covert | Log verbeux non-structure | Rate limit per module | §2.4 |
| D09 | Value validators par `pii_class` (cible, **non implemente** : seul le nom de champ est controle, par l'engine) | Email dans value avec field='username' | Oublie de scrubber la value | emit_finding drop + warn + audit | §2.4, §2.4 ter, §2.6 regle 7 |
| D10 | Cache : quota per-module + cle regex + bytes-prefix namespace | Traversal `../B/key` + DoS disk | Cache set sans TTL | ctx.cache.set refuse hors regex | §2.4 |
| D11 | Wall-clock dur par target + thread watchdog | Boucle CPU `while True: pass` | Boucle pagination sans streaming | `per_target_timeout_s` defaut 15s | §5.5 |
| D12 | `RateBucket` singleton engine-level keye `host` (etat reel : un seau par module, non partage, §2.4) | 2 modules = 2x throughput vs victim | — | Test cross-module single-quota | §2.4 |
| D13 | `FindingSanitizer` engine-side (cible, **non implemente**) | PII dans value tolere par field | Bio public contient email | emit_finding apres source stamp | §2.4 |
| D14 | AST rule A050 : loop re-issuing http_session apres check 429 | Retry loop custom | Author rejoue naivement | Engine map 429 -> TransientError | §2.6 regle 4 |
| D15 | `detect-secrets` phase 2 + ban Authorization/X-API-Key/Cookie custom | Hard-coded Bearer | Token colle dans source | Header blocklist strippe + warn + audit (etat reel : l'API du client ne prend aucun en-tete, §2.6 regle 5) | §5.2 |
| D16 | `confidence_breakdown` obligatoire si `confidence > 0.5` | Score 0.95 bogue sur soft-404 | Hard-code 0.95 | `__post_init__` leve ValueError | §2.3 |
| D17 | Fixture obligatoire `soft_404` | Site serveur 200 sur miss | confidence=0.95 constant | Probe phase 4 6e fixture | §3.1, §5.3, §7.3 |
| D18 | NER + seed_account pour cassettes | Recorder leak son vrai nom | Cassette perso en PR | Validator phase 4 refuse diff seed | §7.1, §7.4 |
| D19 | AST rule A080 (`yield`) + A081 (`check_cancel` dans boucle http) | run() de 60s sans check_cancel | Pagination synchrone | `cancel_token` arme apres budget | §2.6 regles 7+9, §5.5 |
| D20 | Catch `BaseException` autour du lifecycle | `sys.exit()` dans run() | OSError non classe | Classe `FatalModuleError` | §2.5 |
| D21 | `type(f) is Finding` strict + reconstruction `__dict__` (etat reel : valeurs relues par les descripteurs d'origine et figees au controle, sans reconstruction, §2.3) | Subclass skippe `__post_init__` | — | emit_finding refuse subclass (etat reel : `run()` aussi) | §2.3, §2.4 |
| D22 | NamespacedCache : cle regex + composite PK `(module_id, key)` | Traversal `../other/key` | — | SQLite per-module + schema `value_schema` | §2.4 |
| D23 | Context frozen / Protocol read-only vue | `ctx.http_session = httpx.Client()` | Mutation accidentelle en setup | Etat reel : scelle apres `__init__`, `__setattr__` / `__delattr__` levent `AttributeError` ; garde d'execution, pas un bac a sable (`object.__setattr__` reste possible, refuse par le linter) | §2.1, §2.4 ter |
| D24 | `pip check` + import-cost budget au admit | Dep conflict httpx 0.27 vs 0.28 | Lourd `SentenceTransformer` au import | Subprocess import + mesure cost | §5.5 |
| D25 | AST denylist etendue (concurrent.futures/atexit/signal/_thread/asyncio.to_thread) + FD/thread snapshot | Background threads qui leak | ThreadPoolExecutor casual | Delta != 0 = FatalModuleError | §2.6 regle 3, §5.5 |
| D26 | `SDK_API` property read-only + cross-check au load + `__init_subclass__` ban | Version forge dans subclass | Author override `SDK_API` | ApiVersionError mismatch | §4.5 |
| D27 | Generation token `_alive` sur Context ; emit refuse ctx expire | Deferred exfil apres teardown | Thread pool qui survit | `__exit__` flip `_alive=False` | §2.4 |

---

## 9. Compatibilite & versionnement

### 9.1. `MODULE_API_VERSION` — semver dur

- Patch engine (1.0.x) : zero breaking change.
- Minor engine (1.x.0) : ajout de capabilities retro-compatibles, nouveaux hooks optionnels, nouveaux validateurs manifest avec defaut compatible.
- Major engine (2.0.0) : **evenement annuel**. Rupture autorisee sur contrat `BaseModule`, format manifest, surface `Context`.

### 9.2. Fenetre de support N / N-1

L'engine supporte en parallele les manifests `MAJOR = current` et `MAJOR = current - 1` pendant **un cycle minor** apres le bump MAJOR. `manifest.api_version` MAJOR hors fenetre = skip non-fatal au boot.

### 9.3. Chemin de deprecation N -> N+1

1. PR qui copie le module sous nouveau slug `<slug>_v2`, bump `api_version` a `2.0.0`.
2. Ancien manifest : `deprecated: true`, `deprecated_reason: "migrated to api_version 2 as <slug>_v2"`, `replaced_by: "<slug>_v2@2.0.0"`.
3. Engine refuse les nouveaux `lookup()` sur l'ancien, garde les cache reads 24h, affiche URL de migration.
4. Au cycle minor suivant, retire l'ancien slug via `make takedown`.

### 9.4. Dead-module policy

- 14 live-probes consecutives echouees -> `degraded`.
- 90 jours en `degraded` -> `abandoned`, deplace vers `modules/_graveyard/<slug>-<date>/`.

### 9.5. Manifests immuables

Stockes sous `~/.cache/universal-lookup/manifests/<sha>/manifest.yaml`. Un rapport reference toujours le manifest exact au moment du run.

### 9.6. Test de non-regression de surface SDK

`tests/test_sdk_surface.py` compare les symboles de `core/sdk/__init__.py::__all__` contre un snapshot ; echec = PR refusee avec le diff — force un bump MAJOR explicite.

---

## 10. Workflow de publication (8 etapes)

1. **Issue `[NEW MODULE]`** : copier le template du CONTRIBUTING.md, GO mainteneur obligatoire avant de coder.
2. **Scaffold** : `universal-lookup module new <slug> --kind <kind> --domain <host> --author "Nom <email>" --contact <url>`.
3. **Implementation** : coder `module.py::Module.run(target, ctx)`. Declarer `pii_classes`, `log_fields`, `config_schema` dans le manifest.
4. **Lint local** : `universal-lookup module lint ./` ; `detect-secrets --scan .` zero hit.
5. **Probe & record cassettes** : `universal-lookup module dev ./ --live` avec un compte seed ; scrub PII automatique.
6. **Scrub PII manuel** : relire chaque cassette ligne par ligne ; `pytest tests/test_scrubber_integrity.py`.
7. **PR + CI** : commit atomique, `CHANGELOG.md` rempli, CI compliance.yml rejoue 4 phases + 5 tests.
8. **CI greenlight + review mainteneur** : 1 approval, matrice 3.11..3.14 verte, 9 criteres non negociables OK. Merge -> module decouvert au prochain boot, tier `community` (ou `community_signed` si signe).

---

## 11. Annexes

### 11.1. Mapping exception -> statut -> exit code

| Exception | status | exit |
|---|---|---|
| (aucune) | ok / empty | 0 |
| `BlockedByTarget(*)` | blocked | 10 |
| `TransientError` | degraded | 11 |
| `FatalModuleError` | error | 12 |
| `ConfigMissingError` | error | 13 |
| `ModuleError` autre | error | 2 |
| `KeyboardInterrupt` via check_cancel | cancelled | 130 |
| `BaseException` non-ModuleError | error (classifie Fatal) | 12 |

### 11.2. Glossaire

- **Admission gate** : pipeline 4 phases (manifest / lint AST / signature / probe sandbox) applique a chaque module decouvert, avant tout `import`.
- **Blocked signals** : ensemble de signatures (http_status / body_markers / headers_contains) qui disent "cette reponse n'est pas de la donnee publique mais une interstitielle WAF". Engine-owned ; les modules peuvent etendre, jamais remplacer.
- **Capability-gated Context** : handle injecte qui expose uniquement les capacites autorisees.
- **Circuit breaker** : apres 3 `BlockedByTarget` dans la sliding window d'une session, le module est desactive pour le reste de la session.
- **Fenetre N / N-1** : l'engine supporte en parallele deux MAJOR consecutifs de l'API SDK.
- **Finding** : resultat atomique immutable.
- **Minisign ed25519** : scheme de signature pour promouvoir en tier `community_signed`.
- **PII gate** : filtre a `emit_finding()` qui drop tout Finding dont le `field` n'est pas dans `pii_classes` ou dont la `value` matche un pattern PII non autorise. Etat reel : filtre de l'engine sur les Findings rendus par `run()` et sur ceux passes a `ctx.emit_finding` ; il ecarte tout Finding dont le `field` n'est pas dans `pii_classes` et le compte dans `pii_dropped` (§2.4 ter). La partie `value` n'est pas implementee.
- **Probe fixtures** : 6 fixtures canoniques (`happy_path`, `not_found`, `cloudflare_interstitial`, `robots_disallow`, `rate_limit`, `soft_404`).
- **ScopedHttpClient** : `httpx.Client` enveloppe par l'engine (UA mandatoire, bucket shared, robots cache, scope.domains filter, audit log). Etat reel : construit par `make_http_client` seulement, seau propre au module, sans `__dict__`, noms prives en `_cosint_` (§2.4, §2.4 ter, §2.4 quater).
- **ScopedLogger** : wrapper de structlog avec allowlist, scrubber, rate ceiling.
- **Scrubber** : pipeline regex applique aux responses vcrpy et aux `Finding.value` (cible, non implemente).
- **Seed account** : compte declare dans `manifest.probe.seed_account` pour recorder les cassettes sans leak d'identite.
- **Source tag** : `slug@version [trust_tier]` stampe sous chaque Finding et dans le Trust Ledger.
- **Trust Ledger** : section en pied de rapport.
- **Trust tiers** : `bundled > community_signed > community > local`.

### 11.3. References croisees

- `SPEC_universal_lookup.md` §2 (architecture) : voir §2 de cet addendum pour le contrat BaseModule detaille + lien vers `core/module_base.py`.
- `SPEC_universal_lookup.md` §3 (modules) : chaque kind reste defini par la spec ; cet addendum ajoute le `manifest.yaml` par module et le pipeline d'admission commun.
- `SPEC_universal_lookup.md` §6 (roadmap) : ajouter la ligne **v0.1.5 — SDK release** (contrat BaseModule + manifest + pipeline d'admission + scaffolder) pointant cet addendum.
- `SPEC_universal_lookup.md` §7 (criteres d'acceptation) : ajouter le **critere 7 — "tout module tiers passant `lint+probe` est auto-accepte par l'engine sans modification du code framework"**.

---

## 12. Publier un module dans `cosint/market` (Market de l'application COSINT)

> Etat reel — cosint 0.4.1. Cette section decrit ce qui est cable aujourd'hui,
> pas une cible. Le §10 (workflow de publication a 8 etapes) reste la version
> cible pour les modules `community` ; il ne s'applique pas tel quel au Market.

Le **Market** de l'application liste des modules **facultatifs** livres dans
l'installeur sous `cosint/market/<slug>/`. L'engine **ne lit pas** cet arbre :
`market` est de la donnee, pas un paquet Python, et n'est pas un dossier de
decouverte. Un module du Market n'est charge qu'apres que l'utilisateur l'a
installe ; l'application le copie alors dans son dossier de modules
utilisateur (`cosint-modules/<slug>/`), ou il est decouvert comme n'importe
quel module de tier `local`.

Il n'existe pas d'index en ligne : un module entre dans le Market par une PR
sur le depot, et arrive chez l'utilisateur avec une version de l'application.

### 12.1. Arborescence d'un module du Market

```
cosint/market/<slug>/
├── manifest.yaml          # meme schema que tout module (§3)
├── module.py
├── market.json            # textes d'affichage du Market (12.3)
├── LEGAL.md               # source, lien vers ses conditions, date de lecture
├── README.md
├── fixtures/              # hit / miss / blocked (+ soft_404 si besoin)
└── tests/test_<slug>.py   # hors ligne, aucune requete reelle
```

Le nom du dossier **est** le slug du manifeste.

### 12.2. Regles du manifeste (en plus du §3)

| Champ | Regle pour le Market |
|---|---|
| `slug` | `^[a-z][a-z0-9_]{2,39}$` : commence par une lettre, 3 a 40 caracteres. Ne doit pas exister dans `cosint/modules/` (un slug embarque est reserve, refus `R002`). |
| `trust_tier` | `local`, rien d'autre. |
| `author` | `name` et `url` (URL du projet). **Jamais `author.email`** : le generateur d'index refuse un manifeste qui en contient un. Le schema exige un contact, e-mail ou URL : c'est l'URL. Ne pas recopier le bloc `author` d'un manifeste de `cosint/modules/`. |
| `license` | Un identifiant de la liste `SPDX_ALLOWED` de `core/manifest_schema.py`. |
| `scope.domains` | Chaque hote doit etre l'hote d'une URL de `data_sources` ou de `legal.tos_url`. Lister **tous** les hotes atteints, y compris ceux d'une redirection : chaque saut est reverifie contre le scope (ou passer `follow_redirects=False`, §2.4 bis). Noms d'hote nus uniquement (§3.3). 50 hotes au plus dans le Market. |
| `opsec_notice` | `true` des que le module envoie a un tiers ce que l'utilisateur regarde (regle du §3.2 bis). Les modules du Market publies par COSINT qui contactent un service le declarent tous. La phrase « VPN » va dans `legal_notice` (fr, en) **et** dans `notice` de `market.json` (fr, en, pl). |
| `rate` | `per_domain_rps` <= 2 ; `per_target_timeout_s` <= 60. |
| `legal_notice` | `fr` et `en`, 50 caracteres non vides au minimum chacun. |
| `probe` | `hit`, `miss` et `blocked` sont **tous obligatoires**. Si la source repond 200 sur un resultat vide, declarer aussi `soft_404`. |
| `pii_classes` | Chaque `field` emis y figure ; un Finding dont le champ n'est pas declare est ecarte par l'engine, qu'il soit rendu par `run()` ou passe a `ctx.emit_finding` : il est compte dans `pii_dropped` et signale une fois par champ sur stderr ; si rien n'est garde, le module finit `empty`. Les sondes de `module probe` ne comptent que les champs declares (§2.4 ter, §5.3). |

### 12.3. `market.json`

```json
{
  "name":        { "fr": "…", "en": "…" },
  "description": { "fr": "…", "en": "…" },
  "notice":      { "fr": "…", "en": "…" },
  "entityTypes": ["ip", "domain_name"]
}
```

- `fr` et `en` obligatoires dans chaque texte ; `pl` facultatif (repli sur
  `en`). Plafonds : nom 200 caracteres, description 500, notice 800.
- `notice` resume la source, ses conditions d'utilisation et les donnees
  personnelles qui peuvent revenir. C'est le texte que l'utilisateur lit avant
  d'installer : rester factuel.
- `entityTypes` : types d'entite du tableau sur lesquels le module est propose
  au clic droit. Liste vide = regle de base (le `kind` cible deduit du type
  d'entite doit figurer dans `targets`). Liste non vide = le module n'est
  propose **que** sur ces types. Chaque type doit correspondre a un `kind`
  present dans `targets` :

  | Type d'entite | `kind` utilise |
  |---|---|
  | `username`, `alias`, `user_id` | `username` |
  | `email_address` | `email` |
  | `domain_name`, `website`, `url` | `domain` |
  | `phone_number` | `phone` |
  | `account_profile` | `social` |
  | `image` | `image` |
  | `event` | `breach` |
  | `ip` | `domain` |
  | `company`, `institution`, `address`, `city`, `wallet`, `unique_identifier`, `person` | `meta` |

  Les deux dernieres lignes n'existent que par `entityTypes` : sans lui, aucun
  module n'est propose sur ces entites. `person` (fiche Personne) est reserve a
  une recherche qui ne rend que des **candidats** : un champ `person_candidate`
  par ligne, toujours range dans une fiche de resultats a part, jamais ecrit
  sur la fiche de la personne (voir `market/person_name_search`). Source de verite :
  `ENTITY_TYPE_TO_MODULE_KIND` et `MARKET_ENTITY_TYPE_TO_KIND` dans
  `src/shared/cosintModules.ts`.
- `market.json` ne fait pas partie des fichiers installes.

### 12.4. Ce que le gate refuse (a savoir avant d'ecrire `module.py`)

Un module refuse par `module lint` ne peut pas etre liste. Points qui
surprennent le plus souvent :

- **Regle P001 : pas de donnee qui ressemble a une donnee personnelle dans le
  code.** Sept motifs sont cherches dans **toutes** les constantes chaine des
  fichiers hors `tests/`, docstrings comprises : adresse e-mail, telephone
  francais (dix chiffres commencant par 0 puis 1 a 9), numero de carte (13 a
  19 chiffres), IBAN, IPv4, JWT, suite d'au moins 32 caracteres hexadecimaux.
  Donc, dans `module.py` : aucun exemple de SIREN/SIRET, d'adresse IP, de plage
  CIDR, d'identifiant de transaction, d'empreinte de cle ou de LEI. Ces
  valeurs vivent uniquement sous `tests/` et `fixtures/`.
- **Adresses IP** : tester « privee / reservee » avec les proprietes du module
  `ipaddress` (`is_global`, `is_private`...), jamais avec des plages ecrites
  en dur.
- **Imports refuses** : `socket`, `ssl`, `httpx`, `requests`,
  `urllib.request` (et les autres formes de reseau brut). Le HTTP passe par
  `ctx.http_session`, l'analyse d'adresse par `ipaddress`. Refuses aussi :
  `inspect`, `gc`, `unittest.mock`, `urllib.robotparser`, les entrees de
  `xml.sax` qui ouvrent une URL, `httpcore`, `anyio`, `dns.resolver` et les
  autres listes du §2.6 bis, et tout import du moteur autre que
  `from core.sdk import <nom>`.
- **Lecture seule** : ne rien modifier de ce que donne ctx ni d'un module
  importe (`os.environ` compris, `setdefault` et `update` aussi) ; ne passer
  ni un module importe ni `os.environ` comme valeur (`f(json)`), ne lier
  aucun module dans un corps de classe (`class K: m = json`) et ne comparer
  un module qu'a une constante ou par `is` (jamais un module sensible :
  `if yaml:` et `yaml is None` sont refuses, tester un drapeau) ; pas
  d'attribut prive d'un autre objet ; pas de nom interne du moteur pour ses
  propres attributs, meme sur `self` (tout nom `_cosint_*`, et les noms de
  `Context` : `_slug`, `_version`, `_blocked`... ; `_client`, `_rate`,
  `_tokens`, `_last` sont libres) ; `super()` plutot que
  `self.__setattr__` ; un motif `case K(a, b)` seulement sur un type
  natif, une classe importee d'un paquet, une classe du moteur a champs
  publics (`Finding`) ou une classe du fichier qui declare elle-meme un
  `__match_args__` public, sinon `case K(x=...)`. Detail : §2.6 bis.
- **Fichiers du module** : les importer en relatif (`from . import aide`),
  donner un `__init__.py` a chaque sous-paquet, pas de `.pyw` ni de
  `aide.py` a cote d'un paquet `aide/`, ne pas importer d'un autre fichier
  un nom relie a plusieurs imports (repli a faire dans le fichier qui
  l'utilise) (`A013`, §2.6 bis).
- **Encodage** : fichiers en UTF-8 sans BOM, sans declaration d'encodage
  que Python ne lit pas comme utf-8 (`A093`).
- **Valider sa propre entree.** Ni l'application ni l'engine ne verifient que
  la valeur correspond au `kind` : un module `domain` peut recevoir une
  adresse IP, un module `meta` un nom d'entreprise ou n'importe quel texte.
  Sur une valeur qui n'est pas de son ressort, rendre un resultat vide propre
  (ou implementer `accepts_target`), sans requete.
- **Plafonner ses resultats**, en particulier les findings `domain`, et ne
  jamais emettre une donnee de personne physique que la source masque.
- **Fixtures** : derivees de reponses reelles, toute valeur personnelle
  remplacee par une valeur synthetique (adresses en `example.org`). Un cas
  `blocked` s'ecrit a la main (429, ou page de challenge correspondant a
  `blocked_signals`).
- **Pas de quota partage** : chaque module a son propre seau de debit par
  hote (§2.4). Un hote deja interroge par un module embarque recoit donc les
  requetes des deux modules, chacun a son debit : le dire dans `notice`.

### 12.5. `LEGAL.md`

Nommer la source, donner le lien vers ses conditions d'utilisation, et ecrire
**la date a laquelle la page a ete lue**. Si elle n'a pas pu etre lue, ecrire
« conditions non relues » (*terms not re-read*). Ne pas affirmer une lecture
qui n'a pas eu lieu.

### 12.6. Index du Market

`cosint/market/index.json` est **genere**, jamais edite a la main. Depuis
`cosint/` :

```
python -m cli.cosint market index            # ecrit market/index.json
python -m cli.cosint market index --check    # code 1 si le fichier differe
```

Options : `--market-dir DOSSIER` et `--bundled-dir DOSSIER` remplacent
`market/` et `modules/` (tests, arbre temporaire).

Depuis la racine du depot : `npm run market:index`. La CI lance `--check` et
`module lint` sur chaque dossier de `market/`.

Contenu, par module : slug, version, kind, targets, `entityTypes`, textes de
`market.json`, `author` (le **nom** seulement), licence, domaines, liste des
fichiers (chemin POSIX relatif, taille, SHA-256), taille totale et `digest`.
La section `included` decrit les modules de `cosint/modules/` : sa liste
`domains` garde les 50 premiers hotes et `domainsTotal` donne le nombre reel
(l'application affiche alors « + N autres »). Dans les deux listes,
`opsecNotice` et `offline` reprennent les cles du manifeste et ne sont
ecrites que lorsqu'elles valent vrai. Le contrat `module list` porte les
memes informations sous les noms `domains_total` (toujours present),
`opsec_notice` et `offline` (seulement si vrais ; `offline` jamais pour un
module refuse).

- **Fichiers listes** = fichiers du dossier dont l'extension est admise
  (`.py`, `.yaml`, `.yml`, `.md`, `.txt`, `.json`, `.html`, `.htm`, `.xml`,
  `.csv`, plus `LICENSE` et `NOTICE`), **hors** `tests/`, `fixtures/`,
  `market.json`, `__pycache__`, `.pytest_cache`, `.git`, `.venv`, `.idea`,
  `.vscode`, tries par chemin.
- **`digest`** = SHA-256 des lignes `"<sha256>  <chemin>\n"` dans cet ordre.
  L'application le recalcule a l'installation et plus tard, pour signaler un
  module « modifie localement ».
- Les fichiers de `cosint/market/**` sont en fins de ligne **LF**
  (`.gitattributes`) : une conversion en CRLF change les empreintes.

Les entrees de `included` portent aussi `notice` (les modules du Market ont la
leur, prise dans `market.json`) et, si le manifeste les declare, `dataLicense`
et `dataAttribution`, que les modules du Market n'ont pas. Le contrat
`module list` ne porte aucune de ces trois cles.

- `notice` d'un module livre : son `legal_notice`, en `fr`, `en` et `pl` s'il
  existe (toute autre langue est ignoree), remis en paragraphes : les sauts de
  ligne d'un bloc YAML « | » deviennent des espaces, une ligne vide separe deux
  paragraphes, reunis par un seul saut de ligne. 2 400 caracteres au plus par
  langue.
- `dataLicense` et `dataAttribution` : reprennent `data_license` et
  `data_attribution`. L'attribution tient sur une ligne par langue (`fr`, `en`,
  `pl`), 500 caracteres au plus.

Le generateur **echoue** si : le nom du dossier differe du slug ; le slug ne
respecte pas la regle de 12.2 ou existe dans `cosint/modules/` ;
`trust_tier` n'est pas `local` ; le manifeste contient `author.email` ou n'a
pas d'`author.url` ; `module.py`, `manifest.yaml` ou `LEGAL.md` manque dans la
liste des fichiers ; un plafond est depasse (64 fichiers, 512 Kio par fichier,
2 Mio par module, 3 niveaux de dossiers) ; un type de `entityTypes` est
inconnu ou correspond a un `kind` absent de `targets`. Il refuse aussi : un
fichier en fins de ligne CRLF, un lien symbolique ou une jonction, un fichier
d'un type non admis, un fichier ou dossier cache (nom commencant par un
point), deux noms qui ne different que par la casse, `manifest.yaml`,
`module.py` ou `LEGAL.md` ecrits dans une autre casse, une cle inconnue dans
`market.json`, le caractere arobase dans un texte de `market.json`, et — hors
de `tests/` et `fixtures/` a la racine — tout fichier ou dossier nomme
`config.yaml`, `venv`, `build`, `dist`, `*.egg-info`, `last_blocked*.html`,
`last_login.html` ou `page_auth.html` (noms que l'empaquetage ecarte).

### 12.7. Verifications avant la PR

Depuis `cosint/` :

```
python -m pytest market/<slug> -q
python -m cli.cosint module lint  market/<slug> --format json   # "ok": true
python -m cli.cosint module probe market/<slug>                 # rejoue les fixtures
python -m cli.cosint market index && python -m cli.cosint market index --check
```

Et : `manifest.yaml` ne contient aucun caractere `@` ; aucun test ne touche le
reseau.

Les copies installees chez l'utilisateur **n'ont ni `tests/` ni `fixtures/`**.
Cela ne change rien a l'admission, qui ne rejoue pas les fixtures ;
`module probe` est donc, pour un module du Market, une commande de depot.

### 12.8. Module importe par l'utilisateur (hors Market)

L'application peut aussi **importer un dossier de module** choisi par
l'utilisateur. Ce n'est pas une publication : rien n'entre dans
`cosint/market`. A savoir pour l'auteur d'un tel module :

- le dossier est copie avec les memes plafonds et la meme liste d'extensions
  que ci-dessus ; un lien symbolique ou une jonction fait refuser l'import ;
  `tests/` est conserve ;
- `module lint` doit passer, puis le registre doit declarer le module
  (un couple slug/version deja vu est refuse `R001`) ;
- le slug suit la regle de 12.2 et ne peut etre ni celui d'un module embarque,
  ni celui d'un module du Market, ni celui d'un module deja present ;
- la sortie JSON de `module lint` porte un objet `manifest` (`slug`, `name`,
  `version`, `kind`, `trust_tier`, `author`, `domains`) : c'est lui que
  l'application affiche dans la fenetre de consentement ;
- un module importe n'a pas de `entityTypes` : il suit la regle de base.

*Fin de l'addendum MODULE_SDK.md — v1.0.0*
