# Changelog — cosint (ex universal-lookup)

Tous les changements notables de l'engine et du SDK sont documentes ici.
Format : [Keep a Changelog]. Versioning : [SemVer].

Les modules n'ont pas de `CHANGELOG.md` propre : leurs changements notables sont consignes ici.

---

## [cosint 0.4.1] — 2026-12-15

Securite du moteur. `cosint --version` dit « cosint 0.4.1 » ; `api_version`
des modules reste `1.0.0`. Les 28 modules livres
(`modules/`, `market/`) passent le nouveau lint. Detail pour les auteurs : `MODULE_SDK.md` §0 ter (limites,
dont la limite de fond : tous les modules tournent dans un seul processus), §0 bis (`module list`),
§2.3, §2.4 ter, §2.4 quater, §2.6 (regle 1), §2.6 bis, §3, §4.3, §5.2 (codes), §5.3 et §12.4.

### Security
- **PII gate applique par l'engine** : un Finding, rendu par `run()` ou
  passe a `ctx.emit_finding`, dont le champ n'est pas dans
  `manifest.pii_classes` est ecarte : il n'atteint plus le rapport, les
  correlations ni le rapport partiel. Il est compte dans la nouvelle cle
  facultative `pii_dropped` du module (absente a 0 ; markdown :
  « ecartes (champ hors pii_classes ou Finding illisible) : N ») et
  signale sur stderr une fois
  par champ. Si rien n'est garde, le module finit `empty`. Seul le nom du
  champ est controle : D09 (valeur) et D13 (sanitizer) restent des cibles.
- **Valeurs figees au controle** : l'engine relit chaque Finding une seule
  fois, par les descripteurs de slots releves a son import, et en fige les
  valeurs (texte, nombres, booleens exacts ; liste, n-uplet ou dict ecrits
  en texte JSON ; tout autre objet converti par `str()` a ce moment-la ;
  date et dictionnaires du Finding recopies). Le rapport JSON,
  le markdown, les correlations et les rapports partiels ne lisent que ces
  valeurs : remplacer ensuite un attribut de la classe `Finding`
  (`type(f).field = property(...)`) ou un objet du Finding n'y change plus
  rien. Les classes `Target`, `Finding` et `Context` sont scellees
  (`AttributeError`), et l'engine restaure les classes du SDK au depart de la
  recherche, de chaque module et avant le rapport (avertissement « classe du
  SDK modifiee en cours de processus, restauree : ... »).
- **Cible propre a chaque module** : chaque module recoit une copie neuve de
  la `Target` (`hints` : dict ordinaire neuf, propre au module) ; un module
  qui reecrit sa cible ne change plus ce qu'interrogent les modules suivants,
  ni la cible du rapport.
- **Manifeste fige** : les valeurs de securite (`pii_classes`,
  `scope.domains` / `offline`, `robots_override` et tier, `config_schema`,
  `blocked_signals`, `rate`, budget, slug, version) de tous les modules
  selectionnes sont relevees au depart de la recherche, avant le chargement
  du premier, et jamais relues ; chaque module recoit une copie profonde du
  manifeste : un setter `manifest`, un `__setattr__` ou une classe pydantic
  du manifeste modifiee (partagee avec le registre) ne peut plus elargir le
  gate ni la liste des hotes, ni pour ce module ni pour un autre.
- **SDK scelle** : `BaseModule` elle-meme (ses sous-classes, les modules,
  restent libres) et les Enum `ModuleStatus`, `BlockedReason`,
  `HealthStatus` sont scellees, leurs membres en lecture seule ; les statuts
  du rapport viennent de textes releves a l'import (jamais `.value`) et les
  hooks de `BaseModule` appeles par l'engine sont ceux releves a l'import :
  un module ne detourne plus `bind()` des autres modules ni le statut de
  leur rapport. L'engine restaure aussi les classes du manifeste et
  `threading.Event` / `Thread` / `Condition`, `queue.Queue` au depart de la
  recherche et autour de chaque module.
- **Rapport et etat partage** : le rapport JSON de la CLI et la sortie de
  `python -m core.probe` sont ecrits par `json_text`, sur des fonctions
  natives relevees a l'import (remplacer `json.dumps`, `JSONEncoder` ou
  `json.encoder` n'y change plus rien) ; l'ecriture atomique de `--out`
  utilise des fonctions relevees ; l'annulation lue par l'engine ne depend
  plus de `threading.Event.is_set` ; les classes du cache de la CLI sont
  scellees ; le markdown ecrit le texte d'un module sur une seule ligne,
  sans accent grave (une erreur de module ne fabrique plus de fausses lignes
  de resultat).
- **Journal du moteur** : sa configuration est relevee au depart de la
  recherche et retablie avant chaque avertissement de securite ; un module
  qui fait taire `logging.getLogger("cosint")` ne masque plus le PII gate
  (« configuration du journal du moteur modifiee en cours de processus,
  retablie », une fois par recherche ; limite : un fil qui le refait taire
  en boucle peut gagner la course entre la restauration et l'ecriture,
  `MODULE_SDK.md` §0 ter). Jamais retablie apres la fin de la recherche.
- **Source** toujours tamponnee `<slug>@<version>` par l'engine (une source
  posee par le module est remplacee) ; un Finding illisible (slot retire) est
  ecarte et compte dans `pii_dropped`.
- **Contexte en lecture seule** : `Context` est scelle apres construction
  (`AttributeError`, module en `error`). Le client HTTP (`allowed_hosts`
  compris), le cache robots.txt et les seaux de debit sont figes ; leurs
  classes aussi ; ces objets refusent copie et serialisation (`TypeError`).
  Ils n'ont plus de `__dict__` (`__slots__`) : `functools.update_wrapper` /
  `wraps` ou `__dict__.update` ne peuvent plus y reecrire User-Agent, hotes,
  resolveur, robots.txt ni debit. Tous leurs noms prives commencent par
  `_cosint_`, prefixe que le lint reserve. `ScopedResponse` est immuable et
  sa classe figee : un module ne reecrit plus le statut, le texte, le
  contenu ni les methodes de la reponse qu'un autre module lit (limite : la
  classe `httpx.Headers` des en-tetes et le module `json` derriere
  `r.json()` restent partages et modifiables ; seul le linter refuse ces
  formes, `MODULE_SDK.md` §0 ter).
- **Client HTTP construit par le moteur seulement** : `ScopedHttpClient`,
  `RobotsCache`, `PerHostBuckets` et `TokenBucket` levent `TypeError` sans
  la cle privee des fabriques (`make_http_client`, `make_robots_cache`,
  `make_rate_bucket`) ; une sous-classe ou une instance nue est refusee, et
  rien ne part d'un client que le moteur n'a pas construit. Un module qui
  atteignait la classe ne fabrique plus un client a son gout (User-Agent,
  hotes, robots.txt).
- **Debit** : `acquire` refuse des jetons qui ne sont pas un nombre fini > 0
  (des jetons negatifs remplissaient le seau) et un delai qui n'est pas un
  nombre fini >= 0 (`ValueError`) ; `for_host` et les compteurs du seau ne se
  remplacent plus.
- **robots.txt ne se contourne plus par le chemin** : une seule analyse
  d'URL (httpx), jugee puis envoyee telle quelle, a chaque saut aussi ;
  segments `.` / `..` encodes (`%2e`, double encodage, `..;x`, barre
  inverse, NFKC), `%uXXXX`, UTF-8 trop long et formes du vieux decodeur IIS
  4/5 (`%c0%2f`, `%c1%1c`, `%c0%2e`) refuses (`ScopeViolation`, rien n'est
  envoye) ; robots.txt juge aussi les lectures d'un serveur laxiste
  (parametres `;x` a la Tomcat/Jetty/Spring, aussi derriere un proxy
  decodeur : `/%3Bx%5Ca/private`, ou derriere un proxy qui garde `%2F`
  encode, Apache `AllowEncodedSlashes NoDecode` : `/%3Bx%2Fa/private` ;
  segments ASP.NET sans cookie, parentheses imbriquees comprises :
  `/(S(x))/private`, `/(S(a(b))/private` ; NFKC, `\`, `//`). Le point
  d'envoi revalide le scope et n'envoie que GET, POST ou HEAD.
- **robots.txt ne s'empoisonne plus pour toute la recherche** : seule une
  vraie reponse du site est gardee et partagee entre modules (2xx lu ; 4xx,
  5xx, 3xx sans `Location` : tout permis). Un echec reseau de la
  recuperation (y compris un epuisement local des descripteurs, EMFILE /
  ENFILE, qu'httpx rend sous la meme forme) ou une redirection vers un hote
  hors de ceux du module donne un « tout permis » pour ce module seulement,
  pendant la duree du cache, jamais partage : l'echec de sa propre
  recuperation ne leve plus robots.txt pour les autres modules (limite : un
  module qui epuise les descripteurs du processus pendant la recuperation
  d'un autre module donne a cet autre ce « tout permis », `MODULE_SDK.md`
  §0 ter). Un echec local au client (client ferme,
  `Location` invalide, chemin refuse, recursion, memoire) ne met rien en
  cache et refuse la requete (`RobotsViolation`). Une erreur pendant la
  comparaison aux regles refuse la requete. Un client ferme refuse toute
  requete (`NetworkError`) avant robots.txt.
- **Chargeur « source seule »** : `module.py` et chaque fichier importe par
  le module (aide, sous-paquet, import paresseux) sont compiles depuis leur
  source, verifiee par empreinte, jamais depuis un `.pyc` (un bytecode pose
  dans `__pycache__` n'est jamais execute) ; un fichier modifie ou ajoute
  apres l'admission est refuse a l'import. Compilation depuis le texte UTF-8 :
  un en-tete `coding: unicode_escape` ou `utf-7` ne fait plus executer du
  code que le linter lisait comme un commentaire. Un module ne remplace plus
  un module de la stdlib (`json`, `concurrent.futures`...) ni un paquet
  installe pour les autres modules.
- **Lint, code de production** : nouveaux codes `A014` (import du moteur
  autre que `from core.sdk import <nom de __all__>`), `A024` (attribut prive
  d'un autre objet, noms internes du moteur meme sur `self`, dunders de copie,
  de serialisation et de descripteur, `super(X, self)`), `A025` (affecter ou
  supprimer dans le contexte, un objet importe, `os.environ` y compris par
  `setdefault` / `update` / `pop` / `|=`, la classe d'un autre objet,
  `allowed_hosts` ; poser un dunder hors liste blanche) ; `A010` etendu a
  `inspect`, `gc`, aux modules qui executent du code donne en chaine
  (`unittest.mock`, `pydoc`, `logging.config`, `pdb`, `trace`,
  `copyreg`, `tkinter`, `pip`, `pydantic.v1`...), aux sorties reseau
  d'apparence anodine (`urllib.robotparser`, gestionnaires reseau de
  `logging.handlers`, entrees de `xml.sax` qui ouvrent une URL,
  `xml.dom.xmlbuilder`, `_socket`, `_ssl`, methodes reseau de la boucle
  asyncio...), aux paquets tiers du verrou qui ouvrent des connexions
  (`httpcore`, `h11`, `h2`, `anyio`, parties reseau de `dnspython`,
  verification DNS d'`email_validator`) et aux modules interdits atteints
  par reexport (`from dataclasses import inspect`, `logging.handlers.pickle`) ;
  `A020` etendu a `string.Formatter`, `typing.get_type_hints`, `ForwardRef`,
  `types.FunctionType` appele, `timeit.timeit`, `pydantic.ImportString` et
  aux chaines lues comme un type qui contiennent un appel ; `A022` etendu a
  `__self__`, `__func__`, `__init_subclass__`, `__subclasshook__`,
  `__class_getitem__` ; `A024` etendu aux noms « sunder » d'un objet
  etranger. Les imports relatifs sont suivis dans les fichiers du module
  (`from .aide import os` vaut `import os`).
- **Lint, objets du moteur et formes indirectes** (production) : prefixe
  `_cosint_` reserve au moteur, refuse partout, meme sur `self`, par
  `getattr`, `attrgetter`, motif de `match`, alias pydantic, `assigned=` de
  `update_wrapper` et argument nomme (`A024`) ; `functools.update_wrapper` /
  `wraps` modelises (enveloppe et enveloppee, `assigned` / `updated` :
  `A020`, `A024`, `A025`) ; `operator.attrgetter` / `methodcaller` a nom
  calcule (`A020`) ; alias pydantic qui nomment un attribut prive ou
  interne, y compris par `alias_generator` (`A024`) ; `os.environ` et tout
  module importe pris comme valeur (argument, conteneur, attribut, valeur
  par defaut : `f(json)`, `type(os.environ)`, `operator.setitem(os.environ,
  ...)`, `A020`) ; classe d'un autre objet rendue par une fonction ou une
  lambda du fichier, parametre d'une aide lie a un objet importe, et nom
  sunder pose hors d'une methode d'une Enum du fichier (`A025`) ;
  `from . import *` dont le `__all__` nomme `tests` / `fixtures` (`A013`).
- **Lint, motifs de classe et modules atteints par un autre module**
  (production) : un motif positionnel `case K(a, b)` lit sur le sujet les
  attributs nommes par `K.__match_args__`, et une classe du module peut
  accepter tout sujet (metaclasse `__instancecheck__`, `__subclasshook__`
  d'ABC, `Protocol` `runtime_checkable`) : sur `ctx.http_session`, un tel
  motif rendrait le client httpx interne, sans controle d'hote, de
  robots.txt, d'IP privee ni de debit. Le motif n'est admis que si le
  linter prouve que les noms lus sont publics : type natif, classe du
  moteur a champs publics (`Finding(site, url)`), classe importee d'un
  paquet, classe du module qui declare elle-meme `__match_args__` (tuple
  litteral du corps, `@dataclass` au corps simple, base `NamedTuple`) ;
  sinon `A024` (« motif positionnel 'case K(...)' interdit : ... »).
  `__match_args__` ne se declare qu'en tuple ou liste de chaines
  constantes, en instruction directe du corps de la classe ; la chaine
  `"__match_args__"` et toute chaine constante ou `_cosint_` commence la
  chaine ou suit un caractere autre qu'une lettre, un chiffre ou `_` sont
  refusees hors docstrings (`A024`) ; `locals()` hors
  d'une fonction ou pris comme valeur aussi (`A020`). Un module de la stdlib
  atteint comme attribut d'un autre module (`logging.time`,
  `http.cookiejar.urllib.parse`, `urllib.parse.ipaddress`,
  `logging.weakref`, `logging.handlers.queue`), y compris par `getattr`,
  `operator.attrgetter`, un alias ou un walrus, est traite comme le module
  lui-meme : le prendre comme valeur (`for u in
  (http.cookiejar.urllib.parse,): u.quote = ...`) donne `A020`, le modifier
  `A025`. Modifier ainsi `urllib.parse.quote`, `ipaddress.ip_address`,
  `weakref.ref`, `queue.Empty` ou `time.monotonic` leverait robots.txt ou le
  filtre d'IP privees pour tous les modules, livrerait le client d'un autre
  module, ferait planter la recherche ou fausserait ses delais. Le linter
  lit les imports des sources sans rien importer.
- **Lint, modules caches au suivi** (production) : un module ne se lie plus
  dans un corps de classe (`class K: t = logging.time` puis
  `K.t.monotonic = f`, `class K: import os` puis `K.os.system(...)`,
  membre d'Enum, champ de dataclass : `A020` « module 'json' lie dans le
  corps de la classe 'K' interdit ... — ecrire json.<nom> au niveau du
  module » ; seule exception, `_nom = <module>` dans une classe
  `BaseModule`, lu seulement par `self._nom`, idiome du module livre
  `phone_parse`). Les chaines d'alias sont suivies jusqu'a un point fixe,
  dans tout ordre d'ecriture et dans les fichiers importes (au-dela d'un
  budget : `A020` « suivi des alias inacheve ... », `A013` pour un fichier
  importe). Un module n'est plus transmis a du code du fichier par une
  comparaison ou par `isinstance` (`json == x`, `json == urllib.parse`,
  `isinstance(json, K)` avec `K` classe du fichier, `isinstance` dans un
  fichier qui fait `from .aide import *` : `A020` ; `is`, la comparaison a
  une constante et `isinstance` contre un type natif ou une classe d'un
  paquet restent permis, sauf pour un module sensible comme `os`,
  `logging` ou `yaml`, dont toute reference nue est refusee). Refuses
  aussi (`A020`) : un walrus pris comme
  valeur (`[(m := json)]`), un fichier du module qui importe des modules
  pris comme valeur (`[aide]`) ou lu par `getattr(aide, "json")`,
  `locals()` ailleurs qu'appele dans une fonction ou une lambda dont aucune
  variable n'est un import ou un alias de module, et un nom lie a plusieurs
  imports quand l'une des cibles est un module surveille par le linter ou
  un fichier du module, ou quand le fichier echoue relu sous l'une des
  cibles, 8 au plus (`import os as a` puis `def f(): import json as a` :
  « nom 'a' lie a plusieurs imports ou alias differents ... » ; le repli
  ordinaire, `try: import ujson as json` / `except ImportError: import
  json`, reste permis tant que le fichier passe sous chaque cible).
  Une classe d'un paquet reliee par `global` / `nonlocal` dans une fonction
  n'est plus admise dans un motif `case K(a)` (`A024`). Sans ces refus, un
  module pouvait, sans nom interdit visible, modifier `urllib.parse`,
  `time.monotonic` ou le comportement d'`ipaddress` : robots.txt leve,
  delais faux ou adresse privee atteinte pour les autres modules de la
  recherche (verifie de bout en bout).
- **Lint, fichiers du module** (production) : ce que lie un fichier du
  module importe en absolu (`import aide`, `from aide import o`) est suivi
  comme pour l'import relatif, et un motif `case K(a)` sur une de ses
  classes est refuse (`A024`). Refuses (`A013`) : un fichier `.pyw`, un
  `x.py` a cote d'un paquet `x/` (Python importe le paquet, le linter
  suivait le fichier), un dossier sans `__init__.py` importe comme paquet,
  un `__init__.py` qui lie le nom d'un de ses sous-fichiers a un import ou
  a un autre fichier du module (`from . import outil as aide`), aussi par
  un fichier frere (`from .lien import aide`, `from .lien import *`, quand
  `lien.py` lie `aide` a `outil.py` dont les imports ne sont pas ceux
  d'`aide.py` : `from .pkg import aide` recevait `outil.py`, le linter
  suivait `aide.py`) ou par le paquet parent (`from .. import aide` dans
  `pkg/sub/__init__.py` a cote de `pkg/sub/aide.py`, `from .. import *`
  quand le parent ou `module.py` lie `aide` a un autre fichier), un
  import absolu d'un fichier du module ecrit dans un fichier importe, un
  chemin qui revient par un cycle d'imports (« chemin 'a.b.a' interdit
  ... »), et un import dont les fichiers ne sont pas tous suivis (plus de 8
  fichiers, fichier de plus de 1 Mo qui importe, plus de 5000 noms,
  chaines d'alias trop longues, cycle de noms sans point fixe ; le message
  nomme la cause et le fichier). Les cycles d'imports ordinaires (import
  sous `TYPE_CHECKING`, import paresseux, fichiers qui s'importent l'un
  l'autre en entier) restent permis, et ce qu'ils lient reste suivi.
  Le registre chargeant `module.py` comme paquet des fichiers de la
  racine, `from . import x` dans un fichier frere est suivi comme ce que
  `module.py` lie sous `x` (`A013` si `module.py` lie `x` a un import ou a
  un autre fichier alors qu'un `x.py` existe). Un nom qu'un fichier
  importe lie a plusieurs imports, fichiers ou alias ne se lit plus d'un
  autre fichier (`A013`). Un walrus a la racine d'un chemin est deroule
  (`(x := aide).os.system(...)` : `A020`). Comme l'import de Python, le
  linter compare les noms de fichiers exacts, casse comprise : sous
  Windows, `from .pkg import Aide` suivait `pkg/aide.py` alors que Python
  donnait ce que le paquet lie sous `Aide` ; un paquet dont le nom ne
  differe d'un fichier voisin que par la forme d'un sigma grec est refuse
  comme `Aide/` a cote de `aide.py`. Dans un paquet
  (`__init__.py`, `module.py` pour la racine), le nom qu'un import pose
  seul (`from .aide import f`, puis `aide.X.replace(...)` sans import de
  `aide`) est suivi (`A020`), aussi a travers `from . import *` et
  `from .. import *`, qui reprennent tous les sous-fichiers du paquet
  quel que soit son `__all__` (un autre fichier pouvait l'etendre :
  `pkg.__all__.append('aide')`). Refuses (`A013`) : ce nom lie dans le
  paquet a un import ou a un autre fichier (`from . import outil as
  aide`, que `from .aide import f` remplace), le nom d'un dossier sans
  `__init__.py` employe dans le paquet, un import relatif qui vise le
  fichier qui l'ecrit (`import os as j` puis `from . import j as j2` dans
  `module.py` : le linter ne suivait pas `j2`), un import relatif qui
  nomme `tests`, `fixtures` ou `cassettes` a n'importe quel niveau
  (`from .pkg.tests import f` chargeait `pkg/tests/` en production), et
  `from .pkg import *` quand `pkg/` contient un tel dossier ; de meme un
  import absolu (`import pkg.tests.aide`), un import de soi-meme d'un
  sous-fichier dont le nom est deja lie autrement, un nom de sous-fichier
  lie par une etoile a un autre fichier, et un `__init__.py` a la racine
  du module (le registre ne l'execute jamais, le linter suivait ses
  liaisons). Un corps de classe qui lie un nom de sous-fichier ne cache
  plus la lecture du nom global. Un
  `__all__` modifie autrement que par `=`, `+=`, `append` ou `extend` de
  chaines (`__all__[0:0] = [...]`) compte pour tous les noms. La liste
  des dossiers est gardee en cache pendant le lint.
  `A014` couvre aussi les paquets `cli`, `modules` et `market` de la
  racine du moteur (`import cli.cosint`, aussi dans `run()` :
  `cli.cosint.main([...])` ecrivait des fichiers hors de `ctx.workdir`),
  ainsi que `__main__` et `__mp_main__` (`import __main__`,
  `rlcompleter.__main__`, et le nom importe d'un autre module : `from
  rlcompleter import __main__ as m` puis `m.main([...])` lancait la CLI
  du moteur ; `__main__` est `cli/cosint.py` sous `python -m
  cli.cosint`). `rlcompleter` est refuse (`A010` :
  `Completer().complete(...)` pose `namespace = __main__.__dict__`).
- **Lint, tout le code (tests compris)** : `A022` etendu a `__path__`,
  `__spec__`, `__loader__`, `f_code`, `gi_code`, `f_trace`... ; nouveaux
  `A023` (`__package__` / `__name__` reaffectes, import relatif qui sort du
  module), `A092` (source sous `__pycache__/`, `.git/`, `.pytest_cache/`),
  `A093` (declaration d'encodage que Python ne lit pas comme utf-8) ; `A013`
  etendu aux imports par `__pycache__` ; refuses aussi `webbrowser`, `site`,
  `concurrent.futures.process` (`A010`), `yaml.full_load` et les Loader non
  surs, `threading.settrace`, `sys.monitoring`, `sys.remote_exec`,
  `load_extension` et `subprocess_shell` sur tout objet (`A020`).
- **Chargeur** : en production, le code de `tests/`, `fixtures/` et
  `cassettes/` d'un module n'est jamais importe (`from . import *` avec
  `__all__ = ["tests"]` l'executait), a la racine comme a tout niveau
  (`pkg/tests/x.py` : le chargeur ne regardait que le premier dossier). C'est
  la meme regle que `A013` du linter, tenue une seconde fois par le registre ;
  les noms de dossier entiers seuls comptent (`mytests/` reste admis) et le
  banc de test garde l'acces.
- **Registre** : un manifeste malforme (slug liste ou dictionnaire) ou une
  erreur imprevue du controle ne vide plus la liste des modules : seul ce
  module est refuse (nouveau code `R003`). `manifest.yaml` est lu avec des
  bornes (256 Kio, UTF-8, pas de cle de fusion `<<`, 100 alias, pas d'alias
  recursif, profondeur 64, 50 000 noeuds, 1 Mi caracteres developpes ;
  sinon `L002`) : un manifeste de 1,5 Ko ne bloque plus `module list`
  pendant 4 minutes. `module list` est borne : 50 problemes par module avec
  une synthese `R004`, textes de 500 caracteres, 50 domaines distincts de
  253 caracteres pour toute entree, version de 64 caracteres ; liste entiere
  bornee (modules embarques toujours listes, admis d'abord, 100 refuses et
  500 entrees au plus, 896 Kio, synthese `R005`) ; decouverte arretee apres
  20 s hors dossier embarque. Les erreurs de validation (`L004`,
  `import_error`) sont resumees, sans la valeur fautive (un manifeste a
  alias ne fait plus allouer des Go). Des dossiers hostiles ne masquent
  plus les modules embarques (`modules/`, toujours listes) et ne font plus
  depasser a la sortie les plafonds lus par l'application (8 Mio, 120 s) ;
  derriere deux dossiers lents ou plus, les modules suivants, Market
  compris, peuvent ne pas etre listes (`R005`, `MODULE_SDK.md` §0 ter).
  Cout d'un candidat borne : taille mesuree avant le lint, sans rien lire
  (1 Mio par `.py` / `.pyw`, 2 Mio de
  Python au total, 500 fichiers, 64 Mio lus, 20 000 entrees ; sinon `R006`
  « module trop volumineux pour etre controle : ... ») ; hors dossier
  embarque, controle interrompu apres 10 s, jamais au-dela du budget restant
  ni avant 2 s, l'interruption etant relancee toutes les 50 ms tant que le
  controle ne rend pas la main (`R007` « controle du module interrompu apres
  N s ... » ; un controle qui finit apres l'interruption est refuse quand
  meme). Un seul `module.py` de 11 Mio vidait la liste des modules (121 s
  contre les 120 s de l'application ; 1,4 s desormais), quelques Ko
  d'imports relatifs faisaient durer le lint des minutes, et une
  interruption avalee par le ramasse-miettes (`__del__`, rappel weakref)
  laissait le controle aller a son terme. Un nombre YAML de plus de 256
  caracteres est refuse (`L002` « nombre YAML trop long ») : un entier
  sexagesimal geant coutait environ 8 s par candidat.
- **Lint, sortie** : au plus 2000 problemes par module, puis un resume
  global ; recherche des donnees personnelles (`P001`) en temps lineaire
  (une chaine de 400 Ko faisait durer `module list` 150 s).

### Changed
- `ctx.emit_finding` arrive au rapport (avant : perdu sans message), sous le
  meme plafond de 1000 findings par module ; appelable depuis les fils du
  module ; ignore apres la fin du module, sans compte ni avertissement
  (une seule erreur journalisee par contexte expire). Le meme
  objet Finding passe par `ctx.emit_finding` et par `yield` n'est compte
  qu'une fois (reconnu par identite d'objet).
- `Finding.source` accepte toute version admise par le manifeste (pre-version
  et build : `1.0.0-rc-1`, `1.0.0-beta+build.5`) et, comme avant la v2.0,
  la regle d'origine (`x_mod@01.0.0`, `x_mod@1.0.0-a_b`, saut de ligne
  final) ; une autre source non vide leve `ValueError`.
- `ModuleOutcome.findings` contient les valeurs figees par l'engine (memes
  attributs que `Finding`, mais pas des `Finding`) ; `report.target` est une
  copie de la cible. Doc corrigee : le seau de debit est propre a chaque
  module (la doc le disait partage entre modules), et `ctx.config` reste
  vide dans l'engine.
- HTTP : une URL qui n'est pas une chaine, une URL qu'httpx refuse ou une
  `Location` qu'il ne sait pas resoudre levent `ScopeViolation` (avant :
  exception httpx brute ou `TypeError`) ; avec `follow_redirects=False`, une
  telle `Location` fait perdre la 3xx. Un hote Unicode est compare sous sa
  forme punycode (accepte si elle est declaree). Les identifiants d'une URL
  ne sont jamais recopies dans les messages d'erreur.
- Imports relatifs entre fichiers d'un module : ils fonctionnent (Python 3.14
  compris) et sont recommandes. Un import absolu d'un nom que fournissent la
  stdlib ou `sys.path` donne le vrai module, plus jamais le fichier du
  module.
- `modules.toml` : seules les chaines de `disabled` comptent (une autre
  entree est ignoree seule, sans perdre le reste de la liste) ; la liste vaut
  aussi pour le slug valide.
- Lint : un probleme repete n'est affiche qu'une fois ; au plus 200 problemes
  par fichier, puis un resume qui garde le code le plus grave ; messages de
  500 caracteres au plus. Verdict et code de sortie inchanges.
- Lint, faux positifs de 0.4.0 retires : un fichier du module nomme `code`
  ou `signal`, importe en relatif (`from . import code` puis `code.f()`),
  et `Loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)` puis
  `yaml.load(texte, Loader=Loader)`. Les nouvelles regles laissent passer
  ces formes, admises en 0.4.0 : attribut prive d'une autre instance de sa
  propre classe, decorateur de methode dont le premier parametre est `self`,
  `object.__setattr__(self, ...)` d'une dataclass gelee, dict de parametres
  ou d'en-tetes qui contient une valeur de ctx, `type(x).__name__`,
  `copy.deepcopy`, imports relatifs nommes `http`,
  `json.JSONEncoder.__init__(self)`, noms « sunder » d'une Enum du fichier,
  argument `_x=` vers une bibliotheque, `from . import aide` et
  `aide._f()`, variable locale de fonction qui porte le nom d'un import,
  reliaison `opts = dict(opts)`, `with decimal.localcontext() as ctx`,
  champs d'exception (`__cause__`, `__traceback__`...), `cls.__repr__ = f`
  dans un decorateur de classe du fichier, n-uplet melant ctx et donnees,
  methode `_canonical_url` du module, lecture de `inst._lock`, declarations
  d'encodage que Python lit comme utf-8 (`u8`, `utf-8-sig`, `cp65001`) ou
  qu'il ne lit pas (ligne 2 apres une ligne de code), noms prives
  courants sur l'objet du module (`self._client`, `_send`, `_frozen`,
  `_tokens`, `_last`, `_lock`, `_event`, `_capacity`), fichiers du module
  nommes comme un module de la stdlib et importes en relatif
  (`inspect.py`, `profile.py`, `site.py`, `test.py`, `trace.py`), methode
  `getaddrinfo` d'une classe du fichier,
  `object.__setattr__(self, ...)` d'une dataclass gelee qui a aussi une
  methode passee en cle de tri (exemption retiree seulement a la methode
  appelable non liee), `isinstance(x, types.FunctionType)`, constante en
  capitales indexee par une chaine (`REGIONS["France (metropole)"]`),
  `string.Formatter().parse`, `timeit.default_timer`,
  `xml.sax.saxutils.escape`, `xml.sax.parseString` d'une chaine locale.
- Lint : au plus 2000 problemes pour tout le module, puis un resume global ;
  message `self.__dict__` qui donne les remplacements.
- `module list` : modules admis d'abord, embarques en tete, puis par slug ;
  `domains_total` compte les hotes distincts ; erreurs de validation
  resumees (« N erreur(s) de validation: ... », 3 au plus).
- `core.sdk.testing` : `harness.run()` rend les Findings bruts ; ceux de
  `ctx.emit_finding` vont dans `harness.emitted` ; le `Context` du banc est
  scelle sauf `http_session` et `_emit_sink` (`ModuleHarness(...,
  sealed=True)` : scelle comme l'engine). `ModuleHarness(...,
  config=..., now=...)` et `module_harness(config=..., now=...)` donnent
  configuration et horloge ; `dataclasses.replace(harness.ctx, ...)`
  fonctionne. Le manifeste y est lu avec les memes bornes que le registre.
  Les sondes de `module probe` ne comptent que les champs declares et
  nomment les champs ecartes ; libelles : « champ hors pii_classes ou
  Finding illisible ». La cible du banc porte des `hints` en dict ordinaire,
  comme l'engine ; `harness.http.get` / `post` / `head` restent
  remplacables par affectation.
- Resultats : une valeur liste, n-uplet ou dict d'un Finding est ecrite en
  texte JSON (`'[1, {"a": 2}]'`) dans le rapport JSON comme dans le
  markdown ; en 0.4.0, le rapport JSON la gardait telle quelle (tableau ou
  objet JSON) et le markdown l'ecrivait sous sa forme `str()`.
- HTTP : `ScopedResponse` n'est plus une dataclass (`dataclasses.replace`,
  `asdict` et `fields` levent `TypeError` ; `hash` le levait deja ; `==`,
  `copy.deepcopy`, `pickle` fonctionnent toujours) ; `vars()` des objets du
  client leve `TypeError`. Une redirection de robots.txt hors des hotes du
  module donne un « tout permis » pour ce module seulement (en 0.4.0 : « tout
  permis » mis en cache pour tous les modules de la recherche). Un echec
  local de recuperation n'est signale qu'une fois par client.
  `RobotsCache.fetch_count` compte
  aussi les appels court-circuites (fail-open retenu, memo) : ce n'est plus
  un nombre de requetes reseau.

### A savoir pour les auteurs de modules
- Refuse desormais, et admis avant : tout nom `_cosint_*` et les noms
  prives de `Context` (`self._slug`, `self._version`, `self._blocked`... :
  renommer) ; `self.__dict__`, `self.__setattr__`,
  `self.__init__` (passer par `super()`) ; `from .aide import obj` puis
  `obj._x` ; monkeypatch d'un module importe ; `os.environ[...] = ...`,
  `os.environ.setdefault` / `update` / `pop` ; `os.environ` ou un module
  importe passe comme valeur (`f(json)`, `[os.path]`) ; `type(x).a = v` sur
  la classe d'un autre objet, aussi par une aide du fichier ; nom sunder
  pose hors d'une methode d'une Enum du fichier ; `import inspect`, `gc`,
  `unittest.mock`, `pydoc`, `pip`, `logging.config`, `urllib.robotparser`,
  `httpcore`, `anyio`, `dns.resolver`, entrees de `xml.sax` qui ouvrent une
  URL ; `timeit.timeit`, `string.Formatter`, `typing.get_type_hints`,
  annotation en chaine qui contient un appel ; `update_wrapper` / `wraps`
  hors des formes admises, `attrgetter` a nom calcule, alias pydantic
  prives ; `__self__`, `__func__` ; `HTTPStatus.OK._value_` (sunder d'une
  Enum importee) ; `webbrowser` et `site`, tests compris ; tout import
  `core.*` autre que `from core.sdk import ...` ; `from . import *` dont le
  `__all__` nomme `tests` ; declaration d'encodage que Python ne lit pas
  comme utf-8.
- Refuse aussi desormais, et admis en 0.4.0 : un motif `case K(a, b)` sur
  une classe du module qui ne declare pas elle-meme un `__match_args__`
  public (heritage d'une base du module, de `Context` ou de `Finding`,
  sous-classe de `str`), sur une dataclass derivee d'une classe du module
  ou dont le corps n'est pas simple (defaut tire d'une constante du
  module, `@x.setter`, `try`...), ou sur une classe importee en relatif
  (ecrire `case K(x=...)`, ou declarer `__match_args__ = ("x", ...)` dans la
  classe) ; un `__match_args__` calcule ou place sous un `if` ; toute chaine
  constante (hors docstrings) ou `_cosint_` commence la chaine ou suit un
  caractere autre qu'une lettre, un chiffre ou `_`, meme dans une URL
  (`"x_cosint_y"` reste admis) ; `locals()` au
  niveau du module ou d'une classe ; un module atteint par un autre et pris
  comme valeur (`[logging.time]`, `for m in (http.cookiejar.urllib.parse,)`).
  Aucun module livre n'est touche.
- Refuse aussi desormais, et admis en 0.4.0 (aucun module livre n'est
  touche) : un module lie dans un corps de classe (`class K: m = json`,
  `import json as m` ou membre d'Enum `A = json` : ecrire `json.<nom>` au
  niveau du module ; un attribut de classe qui tient une fonction ou une
  constante, `dumps = staticmethod(json.dumps)`, `SEP = os.sep`, reste
  permis) ; un module compare a autre chose qu'une constante (`json == x`,
  `json == urllib.parse` ; ecrire `json is x`) ou passe a `isinstance` /
  `issubclass` contre une classe du fichier, ou dans un fichier qui fait
  `from .aide import *` ; `locals()` dans une fonction qui lie un import ou
  un alias de module (meme sans l'utiliser), dans une valeur par defaut,
  un decorateur ou une annotation ; un nom lie a deux imports dont l'un
  peut cacher un module surveille (`import os as a` puis `if c: import
  json as a` : un nom par import), sous l'un desquels le fichier echoue
  relu (`try: import ujson as j` / `except ImportError: from json import
  dumps as j`, puis `[j]`), ou a plus de 8 imports differents ; `[(m :=
  json)]` ; un fichier du module
  qui importe des modules pris comme valeur (`[aide]`) ou lu par
  `getattr(aide, "json")` ; un fichier `.pyw` hors `tests/` (le renommer
  en `.py`), un `aide.py` a cote d'un paquet `aide/` (casse ignoree), un
  dossier sans `__init__.py` importe comme paquet (lui en donner un), un
  `__init__.py` qui lie le nom d'un de ses sous-fichiers a un import ou a
  un autre fichier du module, aussi recu d'un fichier frere (`from .lien
  import aide`, `from .lien import *`, quand `lien.py` lie `aide` a
  `outil.py` dont les imports ne sont pas ceux d'`aide.py` ; un frere qui
  lie le sous-fichier lui-meme reste permis, meme si le sous-fichier
  l'importe en retour) ou du paquet parent (`from .. import aide` a cote
  d'un `aide.py`, `from .. import *` quand le parent lie `aide` a un autre
  fichier) ;
  `import __main__`, `from __main__ import ...`, `rlcompleter.__main__`,
  tout nom `__main__` / `__mp_main__` importe (`from rlcompleter import
  __main__`, aussi `from . import __main__`, meme vers un `__main__.py`
  du module : le renommer), `import rlcompleter` ;
  `from . import x` dans un fichier frere
  quand `module.py` lie `x` a un import ou a un autre fichier alors qu'un
  `x.py` existe ; `from . import *` dans un fichier de la racine, et
  `from .. import *` dans un sous-paquet de la racine (importer de
  `module.py` les noms utiles) ; un paquet `x/` a cote d'un `x.py` dont
  le nom ne differe que par la casse, sigma grec compris ;
  un nom de sous-fichier employe sans import dans un paquet
  (`aide.X.replace(...)` apres `from .aide import f`), juge comme apres
  `from . import aide` ; une variable globale d'un paquet nommee comme
  un sous-paquet de plus de 8 fichiers (la renommer) ; `from .pkg import
  *` quand `pkg/` contient `tests/` ; `from . import x` dans `module.py`
  ou un `__init__.py` quand `x` n'est pas un sous-fichier (employer `x`
  directement) ; `from .pkg import *` quand `pkg/` compte plus de 8
  fichiers (importer les noms utiles) ; une variable globale nommee comme
  un dossier sans `__init__.py` qui contient du Python ; un `__init__.py`
  a la racine du module (le supprimer : `module.py` en tient lieu) ;
  un nom qu'un fichier aide lie a plusieurs imports (`compat.py` qui fait
  un repli) lu depuis un autre fichier (faire le repli dans le fichier qui
  utilise le module) ; un nom lie a un fichier du module et a un import
  (`from .aide import j` puis `import json as j` dans une fonction) ; un
  import absolu d'un fichier du module dans un autre fichier du module
  importe (ecrire `from . import outil`) ; `from aide import K` (fichier du
  module) puis `case K(a)` ; un chemin qui revient par un cycle d'imports
  (`a.b.a.x` : ecrire `a.x`) ; un import entre fichiers qui atteint plus
  de 8 fichiers, un fichier de plus de 1 Mo qui contient le mot `import`
  (meme dans une chaine) ou plus de 5000 noms ; `import cli`, `modules` ou
  `market` ; un meme nom relie a chaque maillon d'une longue chaine
  d'alias ecrite a l'envers (19 maillons environ). Le repli d'une
  bibliotheque facultative reste permis (`try: import ujson as json` /
  `except ImportError: import json`, `if sys.version_info >= (3, 11):
  import tomllib` / `else: import tomli as tomllib`, `yaml = None` : la
  liaison seule, tester un drapeau pose dans le `try` et non `if yaml:` ni
  `yaml is None`, refuses `A020`).
- Restent libres, comme en 0.4.0 : `self._client`, `self._rate`,
  `self._tokens`, `self._last`, `self._lock`, `self._event`,
  `self._capacity` (les noms du moteur portent desormais le prefixe
  `_cosint_`) ; `timeit.default_timer` ; `xml.sax.saxutils.escape`,
  `xml.sax.parseString` ; un fichier du module nomme comme un module de la
  stdlib, importe en relatif (en 0.4.0, `from . import code` ou `signal`
  etait refuse).
- `ScopedHttpClient(...)`, `RobotsCache()`, `TokenBucket(...)` levent
  `TypeError` : utiliser `core.sdk.testing` pour les tests. `ScopedResponse`
  est immuable. `target.hints` (cible recue par `run()`) est un dict neuf,
  propre au module.
- Limites assumees (le lint reste une barriere d'hygiene, le moteur n'est
  pas un bac a sable ; tous les modules d'une recherche tournent dans le
  meme processus Python, sans isolation) : `MODULE_SDK.md` §0 ter. Restent
  admis, entre autres : une classe importee prise comme valeur puis
  modifiee (`for k in (ipaddress.IPv4Address,): k.is_private = False`,
  aussi rendue par un `__getattr__` de module), qui fausse le filtre d'IP
  privees pour tous les modules ; une annotation en chaine evaluee par
  pydantic (`m: "json"`) qui rend un module ; `import aide` d'un fichier du
  module, nom global de `sys.modules` partage par les modules qui livrent
  un `aide.py`.

### Modules livres et Market (L3a : donnees D12, fusions D8 b, 2026-12-09)
- **Deux fusions** : 15 modules livres et 13 au Market (28 en tout, contre
  30). Les dossiers `market/dns_extra_records` et
  `market/github_social_accounts` sont supprimes ; leurs tests et fixtures
  sont passes dans le module livre, leur notice dans son `legal_notice`
  (fr, en), leurs tables dans son `LEGAL.md`. Les seuils `>= 30` des tests
  du moteur passent a `>= 28`.
- **`dns_records` 1.1.0** (absorbe `dns_extra_records` 1.0.1) : sur une
  cible domaine, apres la base de la 1.0.0 (A, AAAA, MX, NS, TXT, `_dmarc`),
  CAA, SOA, DS, HTTPS, les politiques TXT `_mta-sts`, `_smtp._tls` et
  `default._bimi`, puis le nom inverse (PTR) de 2 adresses A publiques au
  plus, sans 2e requete A : 13 a 15 requetes, `per_target_timeout_s` 20 ->
  40. Rien de plus sur un e-mail (3 requetes) ni sur une valeur e-mail
  saisie dans une fiche domaine (6) ; une IP litterale ne donne toujours
  aucune requete (le PTR d'une IP seule de l'ancien module disparait :
  aucun module ne le fait plus). Echec d'une requete en plus (ou de
  `_dmarc` sur un domaine) : la lecture continue, puis `Degraded`, resultats
  gardes ; un code d'erreur DNS sur une politique ou un PTR (zone mal
  deleguee) est seulement journalise ; 429 -> `rate_limit` et page de
  blocage -> `Blocked` tout de suite. Boites aux lettres masquees sur les
  seuls resultats en plus (contact du SOA, `iodef`, partie locale des `rua`
  TLS-RPT jamais rendus) ; les adresses de rapport DMARC restent rendues.
  Pas de doublon SOA/NS. 7 champs : `soa_serial`, `dnssec`, `https_record`,
  `mta_sts`, `tls_rpt`, `bimi`, `domain`. Normalisation : une IPv6 nue
  (`2606:4700:4700::1111` partait sous le nom `2606`) et, pour un domaine, une
  derniere etiquette numerique ou une valeur de plus de 2048 caracteres ne
  donnent plus de requete. Conditions de Google Public DNS : non relues.
- **`github_profile` 1.1.0** (absorbe `github_social_accounts` 1.0.1) : si le
  profil existe (200 avec `login` et `id` entier), un 2e appel
  `/users/{login}/social_accounts` (delai 5 s ; `per_target_timeout_s`
  15 -> 20) ; jamais si le profil annonce `X-RateLimit-Remaining: 0`. Les
  resultats du profil sortent avant ; erreur du 2e appel -> `degraded`,
  profil garde (quota -> `rate_limit` ; WAF ou 403 -> `Degraded`, pas
  `Blocked`). Champ `account_handle`, tag `social`. Un profil existant
  coute 2 requetes sur les 60 par heure (environ 30 profils par heure). Le
  `_` reste refuse : les comptes EMU, admis par l'ancien module, ne sont plus
  couverts. Un `id` booleen n'est plus pris pour un profil. Conditions de
  l'appel `social_accounts` : non relues.
- **`email_footprint` 1.0.1** : regle Mailvelope stricte. Une cle
  (empreinte, date, nom) n'est retenue que si une identite **verifiee** de
  la cle est egale a l'adresse cherchee (casse, espaces, `mailto:` et forme
  IDNA 2003 du domaine ignores ; ni les points ni la +etiquette). Avant, une
  identite verifiee d'une autre adresse suffisait (faux positif). Une
  identite dont le domaine change en IDNA 2003 (ss allemand, sigma final,
  ZWJ, ZWNJ...) n'est jamais retenue, au prix d'un faux negatif possible.
- **`email_footprint` 1.1.0** : la source Mailvelope est retiree (decision du
  2026-12-13 ; la regle stricte de la 1.0.1 part avec elle). Plus de recherche
  de cle OpenPGP, donc plus de champs `pgp_fingerprint`, `key_created` ni
  `name`. 3 hotes et 4 requetes au plus par recherche (au lieu de 4 et 5) :
  l'adresse en clair ne part plus que vers GitHub.
- **`person_name_search` 1.1.0** (Market) : mastodon.social retire (aucun
  candidat lors des deux recherches reelles du 2026-11-22) : 8 sources, 10
  requetes au plus. Une copie 1.0.0 installee interroge mastodon.social
  jusqu'a sa mise a jour, proposee par le Market. Espace manquant corrige
  dans la notice du Market.
- **`phone_complaints_us` 1.0.1** (Market) : un 429 de opendata.fcc.gov
  leve `TransientError("rate_limit")` (affiche « bloque par le site, trop
  de requetes, reessayez plus tard ») au lieu d'un resultat vide pris pour
  « aucune plainte » ; toujours aucun nouvel essai.
- **`ip_network_report` 1.0.1** et **`domain_footprint` 1.0.1** (Market) :
  textes seulement (mention du module DNS absorbe).
- **`domain_footprint` 1.0.2** (Market) : accord au pluriel de la ligne de
  synthese (« 40 sous-domaines (1 autre non affiche) » ; avant, « 1 autres non
  affiches », releve aux essais reels du 2026-12-10). Aucun changement de
  resultat ni de requete.
- **`username_sites`** : DonationPay reste ecarte (relecture de `SITES.md`
  faite par le proprietaire le 2026-12-09) ; la liste reste a 151 sites.

## [cosint 0.4.0] — 2026-11-09

Modules par defaut + tier bundled par emplacement.

### Correctifs de revue (avant publication)
- Registre : un slug embarque est reserve — tout module d'un autre tier qui le
  reprend est refuse `R002`, quelle que soit sa version ; un lookup n'execute
  jamais deux modules du meme slug.
- Linter : `from urllib import request`, `http.client`, `socketserver`,
  `asyncio.open_connection`, alias par affectation (`o = os`), `getattr` a nom
  calcule, `os._exit` / `sys.exit`, `<chemin>.open("w")` hors `ctx.workdir` ;
  imports collectes avant la visite (un `import os` place apres son usage ne
  masque plus rien) ; un module sensible (os, sys, shutil, asyncio, urllib,
  http, yaml, concurrent.futures) passe comme valeur — argument, conteneur,
  valeur par defaut, `self.o = os` — est refuse hors `tests/` : seule la forme
  `module.attribut` est acceptee.
- Moteur : `manifest.blocked_signals` honore (sur un statut declare
  uniquement) ; `Retry-After` et le texte Cloudflare ne comptent plus sur un
  200 ; `rate.per_target_timeout_s` impose par module (erreur
  `timeout (budget du module: N s)`) ; hook optionnel
  `BaseModule.accepts_target(target)` appele avant `probe` ; compteur
  `truncated` par module ; rapport partiel (`"partial": true`) reecrit dans
  `--out` apres chaque module.
- HTTP : corps de reponse plafonne a 5 Mio decodes (`ResponseTooLarge`,
  statut degraded) ; robots.txt lu sur 512 Kio au plus.
- Modules : `urlsplit` protege (bluesky, devto, keybase) ; rdap_domain connait
  les suffixes publics a plusieurs labels (gouv.fr, github.io...) et ne prend
  plus « Private Limited » pour un masquage ; phone_parse abaisse a 0.40 la
  confiance d'un numero seulement « possible » ; wayback_snapshots tient dans
  un budget de 60 s.

### Modules universels (2026-11-22, sans changement de version)

Moteur et schema :
- SDK : `Finding.verification`, facultatif (`""` par defaut ; sinon
  `confirmed`, `doubtful` ou `unchecked`, toute autre valeur leve
  `ValueError`). Garde par `ctx.emit_finding` et `stamped()`. Le rapport
  n'ecrit la cle `verification` que si elle est non vide : les autres modules
  gardent les memes cles. `api_version` reste `1.0.0` (champ facultatif).
  Premier utilisateur : `username_sites` 1.1.0.
- HTTP : `ctx.http_session.get` / `.head` acceptent `follow_redirects=False`
  (une reponse 3xx est rendue telle quelle, aucun saut n'est tente) et
  `max_bytes=N` (corps tronque a `min(N, 5 Mio)` au lieu de lever
  `ResponseTooLarge` ; valeur invalide : `ValueError` avant toute requete ;
  aucun indicateur de troncature). `post` ne change pas.
- HTTP : le cache robots.txt prend un verrou **par origine** au lieu d'un
  verrou global tenu pendant la lecture (meme politique, meme nombre de
  lectures) ; compteurs `requests_sent` / `egress_hosts` proteges par un
  verrou (modules a plusieurs fils).
- Manifeste : `opsec_notice` (obligatoire a partir de 10 hotes dans
  `scope.domains` ; chaque langue de `legal_notice` doit alors contenir le mot
  « VPN ») et `offline` (module qui n'envoie rien ; incompatible avec
  `opsec_notice` et avec le tier `offensive`). Regle de lint **A070** : le
  code d'un module `offline: true` ne peut pas referencer `http_session`.
- Manifeste : `scope.domains` n'accepte plus que des noms d'hote nus en
  minuscules (ni gabarit `{account}.exemple`, ni joker, ni port, ni chemin, ni
  adresse IP sous aucune ecriture).
- Sonde : `probe.canary_miss: true` — pendant le rejeu de `hit`, une requete
  dont l'URL ne contient pas la cible recoit la fixture `miss` (modules qui
  recontrolent chaque resultat avec un nom tire au hasard).
- Empreinte d'arbre : `manifest.yaml` et tous les fichiers de `data/` y
  entrent (`LintReport.data_file_hashes`) ; un fichier de donnees modifie
  apres l'admission fait refuser le chargement.
- Contrat `module list` : `domains_total` (nombre reel d'hotes, la liste
  `domains` restant tronquee), `opsec_notice` et `offline` (presents seulement
  quand ils valent vrai). Index du Market : `domainsTotal`, `opsecNotice`,
  `offline`. Type d'entite `person` accepte dans `entityTypes` (kind `meta`).

Modules livres (`modules/`, 15 au total) :
- **Nouveau `username_sites` 1.0.0** — recherche d'un pseudo sur des sites
  publics. Donnees de detection : WhatsMyName, sous licence
  **CC BY-SA 4.0**, livrees sans modification avec leur attribution
  (`data/NOTICE.md`). 158 sites retenus apres une validation en ligne du
  2026-11-22 (409 candidats, 1 311 requetes, 4 au plus par hote), 151 apres la
  relecture finale (voir plus bas). Jamais de
  site pour adultes, de rencontres, de sante ou politique ; aucun point
  d'entree d'inscription ; robots.txt respecte ; redirections non suivies.
  Contre-verification de chaque resultat avec un nom tire au hasard ;
  confiance plafonnee a 0,70. Lance uniquement a la demande, une recherche a
  la fois.
- **`username_sites` 1.1.0** — apercu du profil lu dans la page DEJA
  telechargee (aucune requete de plus), seulement quand l'adresse lue est la
  page du profil et que la reponse est du HTML : nouveaux champs
  `profile_display_name` (80), `profile_bio` (300), `profile_image_url`
  (http(s) absolue, 500), tires des balises Open Graph / Twitter /
  `description` / `<title>` de l'en-tete (128 Kio au plus, jusqu'au premier
  `</head>`), nettoyes, sans le nom du site ni le pseudo ; une valeur
  identique sur la page de contre-verification est retiree. Ordre de sortie :
  resultats au fil de l'eau, synthese, puis tous les apercus (un plafond en
  aval ne coupe qu'un apercu). Chaque resultat porte `verification`
  (`confirmed` / `unchecked`). La notice dit que l'application telecharge
  ensuite les photos trouvees depuis l'adresse IP de l'utilisateur (sauf
  « 100 % local » ou reglage decoche).
- **Nouveau `email_footprint` 1.0.0** — ce que le titulaire d'une adresse a
  publie lui-meme : avatar Libravatar, cle OpenPGP du serveur Mailvelope,
  profil GitHub affichant l'adresse (confirme par un second appel), type
  d'adresse (hors ligne). 4 hotes, 5 requetes au plus. Aucun formulaire
  d'inscription, de connexion ou de mot de passe oublie, aucune sonde SMTP.
- **`phone_parse` 1.1.0** — reste hors ligne (`offline: true`). Ajoute le
  plan de numerotation francais (donnees ARCEP embarquees, Licence Ouverte
  1.0 : attributaire d'origine de la tranche, date, territoire, categorie
  d'usage) et de nouveaux champs de libphonenumber. Les 9 champs existants
  gardent leur nom.
- `disposable_email` : `offline: true`.

Modules du Market (`market/`, 15 au total), tous `opsec_notice: true` :
- `ip_network_report` (origine BGP, plages officielles de cinq fournisseurs
  livrees dans `data/ranges/`, sortie Tor), `domain_footprint` (sous-domaines
  des certificats, locataire Microsoft 365, liste HSTS, copies archivees de
  security.txt et robots.txt), `company_registries` (Norvege, Finlande,
  Tchequie, Pologne), `phone_complaints_us` (signalements FCC, numeros +1),
  `person_name_search` (neuf sources publiques, des candidats seulement).

Mesures et defauts constates sur le reseau reel (2026-11-22) :
- `username_sites` : deux recherches par la ligne de commande, 8 s et 18 s
  pour les 158 sites de la liste d'alors (316 et 324 requetes), rien de coupe ; 0 resultat sur un nom
  invente, 8 sur un mot courant.
- `person_name_search` : deux recherches d'environ 11 s ; huit sources sur
  neuf repondent. `email_footprint` : aucun resultat positif observe (adresse
  synthetique seulement). `phone_complaints_us` : un resultat observe.
  `ip_network_report`, `domain_footprint`, `company_registries` : jamais
  lances sur le reseau reel.
- **Defaut corrige, `core/http.py`** : le client renvoyait a un hote, pendant
  la meme recherche, le cookie que cet hote venait de deposer (39 requetes sur
  316 lors d'une recherche `username_sites`). Il ne retient plus aucun cookie
  (`_NoCookieJar`, tests hors ligne).
- **Defaut corrige, `core/http.py`** : une requete retenue 5 s par le seau de
  debit reprenait une connexion fermee par le serveur ; `www.idref.fr` echouait
  ainsi a chaque recherche par nom (« erreur reseau »). Une connexion inactive
  est abandonnee apres 1 s (`KEEPALIVE_EXPIRY_S`). Non reessaye sur le reseau
  reel.
- `core/engine.py` : un module `offline: true` recoit un client sans aucun
  hote autorise (toute requete leve `ScopeViolation`).
- `scripts/username-sites/validate_live.py --apply` retire de `priority` les
  noms qu'il desactive.
- Le robots.txt de `api.github.com`, lu par le moteur, consomme une unite du
  quota anonyme de 60 appels par heure a chaque recherche `email_footprint`.

Relecture finale (2026-11-22, aucune requete envoyee) :
- `username_sites` : sept entrees retirees de la liste (151 sites). Leur
  adresse ne designe pas un compte du site (recherche plein texte,
  collection d'une boutique, jeton, communaute designee par son numero, page
  de don d'un fonds), passe par un site tiers de suivi, ou porte un
  identifiant d'application. La regle de structure S16 ecarte desormais
  aussi le parametre nu `app=`. La contre-verification ne peut pas voir ces
  cas (un nom au hasard y est « absent ») : un test les refuse par leur forme.
- `email_footprint` : la requete DNS (SRV) part avec
  `edns_client_subnet=0.0.0.0/0` : les serveurs de noms du domaine cherche,
  souvent ceux de la personne visee, ne recoivent plus aucune partie de
  l'adresse IP du poste. Meme parametre, pour la meme raison, dans les quatre
  modules plus anciens qui interrogent `dns.google` : `dns_records`,
  `dns_extra_records`, `ipwhois_geo`, `rdap_ip` (`ip_network_report` l'avait
  deja). L'adresse (`url`) de leurs resultats DNS porte donc ce parametre.
- `person_name_search` : chaque ligne de candidat se termine par la source et
  le numero de la fiche (« ... · fichier d’autorite (IdRef 00000003X) »). Sans
  cela, plusieurs homonymes d'un meme fichier avaient le meme texte et
  l'application n'en gardait qu'une ligne, sans message. Un compte Bluesky de
  plus de 120 caracteres est ecarte.
- `company_registries` : une forme juridique tcheque absente, illisible ou
  ecrite en nombre ne laisse plus sortir l'adresse (echec ferme) ; codes 424
  et 425 traites comme des personnes physiques (cites de memoire, non relus
  sur la liste officielle). Meme regle pour une fiche norvegienne sans code
  de forme.
- Non corrige : `person_name_search` envoie encore deux requetes coup sur
  coup a theses.fr et a IdRef (le robots.txt lu par le moteur, puis celui lu
  par le module), malgre leur `Crawl-delay: 5`. Il faudrait que le moteur
  donne au module le texte qu'il a deja lu : changement d'interface, non fait.

Corrections de documentation :
- La licence du jeu de donnees de sites etait indiquee de facon erronee dans
  `COSINT_V2.md`, dans ce fichier (entree 0.2) et dans un commentaire de
  `core/manifest_schema.py` : c'est CC BY-SA 4.0.
- Le module `email_presence` de l'ancienne feuille de route est abandonne
  (technique intrusive).

### Market (modules facultatifs, sans changement de version)
- Nouvel arbre `market/<slug>/`, livre avec l'application mais **jamais lu par
  l'engine** (ni decouverte ni paquet Python). Dix modules de tier `local`
  a l'origine (quinze avec les « modules universels » ci-dessus),
  sans cle ni compte : `npm_maintainer`, `github_social_accounts`,
  `openpgp_key_lookup`, `rdap_ip`, `dns_extra_records`, `ipwhois_geo`,
  `fr_company_registry`, `gleif_lei`, `fr_address_geocode`, `btc_address`.
  L'application les copie dans le dossier de modules utilisateur a
  l'installation ; ils sont alors decouverts comme tout module `local`.
- Chaque module du Market porte un `market.json` (nom, description, notice,
  `entityTypes`) et un bloc `author` sans adresse e-mail (nom + URL du projet).
- CLI : `python -m cli.cosint market index [--market-dir DIR] [--check]` genere
  `market/index.json` (fichiers, tailles, SHA-256, empreinte d'arbre par
  module, section `included` pour les modules de `modules/`) ; `--check` sort
  en code 1 si le fichier sur disque differe.
- CLI : la sortie JSON de `module lint` gagne un objet `manifest` (`slug`,
  `name`, `version`, `kind`, `trust_tier`, `author`, `domains` ; `null` si le
  manifeste est illisible). Les cles `ok` et `issues` ne changent pas.
- Contrat `module list` : chaque entree gagne `license`.
- pytest : `market` ajoute a `testpaths`. CI : `market index --check` et lint
  de chaque dossier de `market/`.
- Regles de publication : `MODULE_SDK.md` §12.

### Added
- Dependance runtime `phonenumbers>=9.0.43,<10` (Apache-2.0, pur Python) pour
  les modules telephone par defaut (pyproject + requirements.txt).
- Linter : `os.__dict__[...]` / `sys.__dict__` (et toute cible sensible via
  alias), `vars(os)`, `sys.modules[...]`, `operator.attrgetter` /
  `operator.methodcaller` avec un nom interdit (system, popen, exec*, spawn*,
  modules, `__globals__`...) ou appliques directement a os/sys/builtins sont
  signales (A020/A022). Usages legitimes (`attrgetter("name")`,
  `methodcaller("replace", ...)`, `obj.__dict__`) non signales.
- `tests/test_trust_tier.py` : tier accorde/ramene selon l'emplacement reel,
  liens symboliques / jonctions dans les deux sens, exemptions bundled.

### Changed
- **Securite — trust tier par emplacement reel** : `bundled` n'est accorde que
  si le module vit dans `modules/` du paquet (`BUNDLED_MODULES_DIR`), verifie
  sur le chemin RESOLU et sur le chemin LEXICAL decouvert (un lien depuis un
  dossier utilisateur vers `modules/`, ou depuis `modules/` vers l'exterieur,
  n'accorde rien), **et** si le manifeste le declare. Un module de `modules/`
  declarant `local` reste `local`. Ailleurs, `bundled` est ramene a `local`
  (W010) et revalide sous le tier effectif (`robots_override`, >50 domaines
  refuses). Une signature ne peut jamais accorder `bundled`.
- `mastodon_profile` declare `trust_tier: bundled` (liste `bundled` +
  `declared`).
- Version 0.4.0 : `cosint --version` -> « cosint 0.4.0 » ;
  User-Agent `cosint/0.4.0 (+https://github.com/k0nrd/COSINT)`.

## [cosint 0.3.0] — 2026-11-09

Moteur pilotable par l'application COSINT (contrat `src/shared/cosintModules.ts`),
corrections de l'audit de la 0.2.1.

### Added
- **CLI** : `--version` (« cosint 0.3.0 ») ; `--modules-dir` repetable sur
  `lookup`, `module list`, `module probe` (defaut : `modules/` du paquet resolu
  depuis `__file__`, plus jamais cwd ; `UNIVERSAL_LOOKUP_MODULES_PATH` ajoute) ;
  `module list --format json` (modules `declared` ET `refused` avec leurs
  issues) ; `module lint --format json` ; `module new … --format json --no-input`.
- **lookup** : `--timeout` (budget global, defaut 90 s) avec timeout reel par
  module (thread de travail ; au-dela : `status: error`, `error: timeout`) ;
  progression `[cosint] <slug>: <status>` sur stderr ; `--out` atomique.
- **`core.sdk.testing`** : harness hors ligne reel (httpx.MockTransport) +
  `run_fixture_probes()` ; `module probe` rejoue hit/miss/blocked/soft_404.
- **`module new`** : genere un verificateur d'existence de profil complet
  (manifest, module, LEGAL, README, fixtures, tests hors ligne) qui passe le
  lint et apparait `declared`. Rendu `string.Template` + `json.dumps` pour toute
  saisie, dossier temporaire puis renommage atomique.
- `core.__version__`, `ModuleCancelled`, `ScopedResponse.json()`,
  `manifest.description`, `author.url` (alternative a `author.email`).
- `tests/` : contrat CLI, linter, http, engine, scaffold (hors ligne).

### Changed
- `module lint` ne plante plus (`severity`) ; S000 (detect-secrets absent) est
  un avertissement et ne change ni `ok` ni le code de sortie.
- Codes de sortie : 0 execute, 1 aucun module eligible / usage (argparse
  inclus), 2 tous bloques, 3 tous en erreur.
- stdout/stderr forces en UTF-8 ; `print()` des modules rediriges vers stderr.
- jinja2 et rich retires ; dependances inutilisees (aiolimiter, dnspython)
  retirees ; packaging via `packages.find` + package-data (gabarits, fixtures).
- User-Agent : `cosint/0.3.0 (+https://github.com/k0nrd/COSINT)`.
- mastodon_profile : 429 traite avant le detecteur de blocage (TransientError),
  fixtures ajoutees, tests reellement executes (5 passent).

### Security
- Tier : un manifeste ne peut plus se declarer `bundled`/`community*` sans
  signature verifiee -> ramene a `local` + `W010`, revalide sous ce tier.
- `offensive` : liste avec son tier, jamais lance sans `--include-offensive`
  ET `-y` (plus aucun prompt sur stdout).
- HTTP : redirections suivies a la main (5 max) avec re-verification du scope
  a chaque saut ; refus des hosts resolvant vers IP privee/loopback/link-local ;
  robots.txt via le client scope, timeout court, cache par host pour le run,
  fail-open si injoignable ; refus robots => `blocked/robots_disallow`.
- Linter : chemins relatifs a la racine du module, lint de tous les
  `.py/.pyw` (tests/ inclus, regles HARD), alias d'import resolus, references
  et appels dynamiques (importlib, `__import__`, getattr sur builtins/os/sys,
  eval/exec/compile, os.exec*/spawn*/system/popen/startfile, subprocess,
  ctypes, yaml non sur, sys.path, attributs d'evasion), binaires `.pyd/.so/.dll`
  et bytecode hors `__pycache__` refuses. **Barriere d'hygiene, pas un bac a
  sable** (documente dans README et MODULE_SDK).
- Chargement : `module.py` lu une fois, hash verifie puis compile (pas de
  .pyc piege) ; `sys.path` isole sans cwd mais avec site-packages/DLLs
  (bs4, sqlite3, xml fonctionnent).
- Workdir par module via `tempfile.mkdtemp`, supprime en fin de run.
- ScopeViolation / reseau / robots ranges en statuts sans traceback (sauf -v) ;
  `ctx.check_cancel()` leve `ModuleCancelled` (plus `KeyboardInterrupt`).
- Correlation : `trust_tiers` reels (plus toujours `unknown`).

---

## [cosint 0.2.1] — 2026-11-09

### Added
- **`core/sdk/`** : package surface publique (`__init__.py` + `testing.py`).
  Re-exporte `BaseModule`, `Blocked`, `BlockedReason`, `Context`, `Degraded`,
  `Finding`, `ModuleStatus`, `ProbeContext`, `Target`, `TransientError`,
  plus les Protocols (`ScopedHttpClient`, `NamespacedCache`, …).
  `core.sdk.testing` expose `CLOUDFLARE`/`AKAMAI`/`DATADOME`/`PERIMETERX`,
  `blocked_page_mock` fixture, `expects_blocked_by` marker, et le harness
  stub `module_harness` (runtime complet en passe suivante).
- **`core/engine.py`** : `BoundLogger` shim structlog-style sur `logging.Logger`
  stdlib (`.bind(**kv)`, `.info(event, **kv)`). Les modules consomment
  `ctx.logger.bind(...)` sans dependance externe.
- **`core/engine.py`** : `_DefaultBlockedDetector` couvrant Cloudflare
  interstitial, 429 + Retry-After, 401/403 wall, par defaut quand aucun
  detecteur specialise n'est injecte.

### Fixed
- **`core/engine.py#_run_single`** : appelle `instance.bind(ctx)` + `mod.setup(ctx)`
  avant `with instance as mod` (fix `BaseModule.__enter__ sans bind(ctx)
  prealable`). La probe accepte aussi `ModuleStatus.OK|DEGRADED` en plus
  de `HealthStatus`.
- **`core/registry.py#load_module`** : `sys.path` isole concatene maintenant
  `[source_path, *sysconfig(stdlib, platstdlib)]`. L'ancien `[source_path]`
  seul cassait `import concurrent.futures`, `json`, etc. (stdlib pur-Python
  introuvable). Les sous-modules de username_fanout chargent de nouveau.
- **`core/linter.py#_iter_module_py_files`** : skip `tests/` et `fixtures/`
  en plus de `__pycache__` et `cassettes/`. Les mocks `httpx`/`respx` dans
  les tests ne refusent plus les modules defensifs au gate.

### Verified
- `pytest -q` : 8 passed, 5 skipped (mastodon harness-dependent en attente).
- `cosint module list` : 3 modules decouverts, `mastodon_profile` promu de
  `refuse au gate` a `declared`.
- `cosint lookup --target gargron --modules mastodon_profile` : 4 Findings
  reels (handle, profile_url, display_name, followers_count), correlations
  par bucket, aucune erreur.

---

## [cosint 0.2.0] — 2026-11-05

### Added
- **`core/engine.py`** : orchestrateur sync. Enumere modules via Registry,
  filtre par kind + trust_tier, invoque `BaseModule.run(target, ctx)`,
  isole les pannes (Blocked/Degraded/Fatal ne tuent pas les autres),
  stamp automatiquement `source=slug@version` sur chaque Finding.
- **`core/http.py`** : implementation de reference du Protocol ScopedHttpClient
  (httpx.Client sync + robots.txt cache + token bucket per-host + scope
  allowlist refusant tout host hors `manifest.scope.domains`).
- **`core/correlation.py`** : merge de Findings cross-module. Groupage par
  bucket (`account_url` -> `account`), confidence agregee avec boost
  corroboration, segregation visible du tier OFFENSIVE
  (`has_offensive_source: true`).
- **`cli/cosint.py`** : CLI unifiee. Commandes `cosint lookup`,
  `cosint module list/new/lint/probe`. Auto-detection de kind (email, URL,
  phone, username). Flag `--include-offensive` avec prompt interactif
  obligatoire (`[y/N]`, bypass via `-y`).
- **`modules/username_fanout/`** (BUNDLED) : fan-out defensif sur 664 sites
  publics issus de la base WhatsMyName (licence CC BY-SA 4.0 ; mention
  corrigee, l'entree d'origine en indiquait une autre). Calibration confidence 0.65 /
  0.75 / 0.92 selon force du marker. Arret global si >=50% des sites
  repondent CAPTCHA/Cloudflare.
- **`modules/fiverr_profile/`** (OFFENSIVE) : adaptateur sur `fiverr_osint.py`
  existant. Jamais actif par defaut. `offensive_profile.bypass_methods`
  declare : ja3_spoofing, headless_browser, auto_account, ua_spoofing,
  cookie_rotation. `setup()` leve `ConfigMissingError` sans consent token.

### Changed
- **`core/manifest_schema.py`** :
  - `Scope.domains` max_length 32 -> 2000 (fanout modules).
  - `_Strict.model_config` : `strict=False` (le YAML charge via SafeLoader
    produit des strings, pas des instances d'Enum ; `extra='forbid' +
    frozen=True` conservent les garanties cles).
  - Validator `_data_sources_match_scope` : exemption pour les modules
    BUNDLED avec > 50 domaines (dataset upstream audite).
- **`core/registry.py`** :
  - `TrustTier` enum : ajout de `OFFENSIVE` (rank -1, filtre par defaut).
  - `_build_record` : `manifest.trust_tier` override le tier derive du
    filesystem pour OFFENSIVE et BUNDLED.
- **`core/linter.py`** :
  - `HARD_DENY_IMPORTS` : retrait de `threading`, `importlib.util`,
    `concurrent.futures` (usage legitime pour fanout/lazy-import).
    `multiprocessing`, `atexit`, `signal`, `_thread`, `pickle`, `subprocess`
    restent interdits.
  - `HARD_DENY_CALLS` : retrait de `ThreadPoolExecutor`, `threading.Thread`,
    `threading.Timer`. `ProcessPoolExecutor` reste interdit.
  - `model_validate(raw, strict=True)` -> `strict=False`.

### Added (deps)
- `pydantic>=2.5`, `pyyaml>=6.0`, `aiolimiter>=1.1`, `dnspython>=2.4`
- `pytest-asyncio`, `pytest-httpserver`, `vcrpy`
- `pyproject.toml` (entry_point `cosint = "cli.cosint:main"`)
- `config.yaml.example`, `.gitignore`

### Rationale
Le monolithe `fiverr_osint.py` devient un script standalone adapte en module
OFFENSIVE. L'engine cosint v2 peut dorenavant orchestrer plusieurs modules
par lookup et merger les resultats. Les auteurs tiers publient des modules
via `modules/<kind>/<slug>/` avec un `manifest.yaml` valide par pydantic +
une ou plusieurs methodes de `BaseModule` implementees. 100% defensif par
defaut, OFFENSIVE accessible via opt-in explicite + consentement user.

---

## [MODULE_API_VERSION 1.0.0] — 2026-11-05

### Added
- **Contrat `BaseModule`** stable : hooks `setup`, `probe`, `run`,
  `on_blocked`, `teardown`, `selftest`, `source_tag`. Context manager
  obligatoire. Attributs declaratifs injectes par le registry.
- **`core.sdk` surface publique** : `BaseModule`, `Context`, `ProbeContext`,
  `Target`, `Finding`, `HealthStatus`, `ModuleStatus`, `BlockedByTarget`,
  `BlockedReason`, `TransientError`, `FatalModuleError`, `ConfigMissingError`,
  `ModuleError`, alias `Blocked`/`Degraded`.
- **Pipeline d'admission 4 phases** (`core.probe.admit`).
- **Manifest pydantic v2 strict** (`core/manifest_schema.py`).
- **Linter AST** (`core/linter.py`) : deny-list etendue, rules A050/A080/A081/A007,
  PII regex P001, secret scan S010.
- **Harnais de probes** (`core/probe.py`) : 6 fixtures canoniques dont
  `soft_404` (D17).
- **Registry 3 passes** (`core/registry.py`) : entry_points + walk +
  bundled. Collision stricte. Lazy scoped import. Tree_hash re-verifie
  au load (D04). Dev-mode watcher mtime sur tous les `.py`.
- **Scaffolder CLI** (`cli/scaffold.py` + `templates/module_scaffold/`).
- **CONTRIBUTING.md** racine : checklist legale 5 bullets + technique 9
  bullets + takedown + 9 criteres non negociables.
- **Durcissements adversariaux D01..D27** integres (voir MODULE_SDK.md §8).

### Changed
- `SPEC_universal_lookup.md` §6 roadmap — ajout **v0.1.5 "SDK release"**.
- `SPEC_universal_lookup.md` §7 criteres — ajout **critere 7** :
  "tout module tiers passant lint+probe est auto-accepte par l'engine
  sans modification du code framework".

### Security
- Fail-closed sur verification ed25519 (D03).
- `sys.addaudithook` cote engine (D05).
- `BaseException` catch autour du lifecycle (D20).
- `Context` frozen-by-API (D23).
- `NamespacedCache` : cle regex + composite PK + quota per-module (D10 + D22).
- `ScopedLogger` : allowlist kwargs + scrubber + plafond RPS (D08).
- `ctx.config` : `MappingProxyType` scope `modules.<slug>` (D06).
- `on_blocked()` : `NullHttpClient` injecte (D07).
- Wall-clock dur par target + watchdog (D11).
- `detect-secrets` phase 2 + headers blocklist (D15).

[Keep a Changelog]: https://keepachangelog.com/fr/1.1.0/
[SemVer]: https://semver.org/lang/fr/
