"""core/linter.py — AST deny-list + static checks (phase 2 du gate).

Usage :
    python -I -m core.linter <module-dir>

Exit codes :
    0 admitted (warnings seuls) ; 1 manifest invalid/FS ; 2 AST hit ;
    3 PII leak ; 5 secret detected

IMPORTANT — ce linter est une BARRIERE D'HYGIENE, PAS UN BAC A SABLE.
Il attrape les erreurs et les contournements evidents (imports dangereux,
alias, appels dynamiques), mais un auteur determine peut toujours ecrire du
Python qui fait autre chose que ce qu'il annonce. Un module est du code de
confiance qui s'execute avec les droits de l'utilisateur. L'application
Electron isole deja le moteur dans un processus python separe ; n'installez
que des modules dont vous avez lu le code.

Regles :
- Lint de CHAQUE fichier source (.py/.pyw) du dossier module, chemins
  compares RELATIVEMENT a la racine du module (un dossier parent nomme
  `tests` ne desactive plus rien). Disposition (A013, production,
  reparation 2 de la vague 7) : un fichier `.pyw` (Python l'importe comme
  un .py, le linter ne suit pas les imports qui le visent) ; un fichier
  `x.py` a cote d'un paquet `x/` du meme nom (avec __init__.py, casse
  ignoree : Python importe le paquet, le linter suivrait le fichier). Un
  dossier de donnees homonyme sans __init__.py reste permis.
- Les fichiers sous `tests/` gardent les regles HARD mais peuvent importer
  les librairies reseau (mocks httpx, etc.) ; le code de production n'a pas
  le droit d'importer `tests` / `fixtures`.
- Imports resolus a travers les alias (`import os as o`, `from os import
  system as s`) ; references (pas seulement appels) aux fonctions interdites.
- Reexports : `from X import Y` ou Y est un module sensible (os, sys,
  subprocess, socket, httpx...) vaut `import Y` (memes refus, et le nom local
  designe Y : `from logging import os` puis `os.system` est refuse) ; une
  chaine qui traverse un module importe (`logging.os.system`,
  `logging.handlers.pickle`, `getattr(logging, "os")`,
  `attrgetter("os")(logging)`) est jugee sur son suffixe — seulement quand ce
  suffixe forme un nom interdit (`HTTPError.code` reste permis). Un import
  RELATIF (`from .aide import code`, `from .net import http`) designe un
  fichier du module, linte lui-meme : son nom n'est pas lu comme un module
  sensible, SAUF si ce fichier le lie lui-meme a un import, que le linter
  lit (au plus 8 fichiers, jamais hors du dossier) : `from .aide import os`
  (aide.py fait `import os`) vaut `import os` ; `from . import aide` puis
  `aide.os.system`, `aide.sys.modules` valent `os.system`, `sys.modules`.
  Un fichier du module nomme comme un module de la stdlib (profile.py,
  site.py, inspect.py, trace.py, test.py) importe par `from . import X` ou
  `from .X import y` est ce fichier, pas la stdlib ; `from .aide import os`
  sans aide/os.py reste le module os.
- Moteur (A014, production) : seul `from core.sdk import <nom>` avec <nom>
  dans core.sdk.__all__ (MODULE_SDK.md §2.6 regle 1) ; tout autre import
  `core.*` ou `cosint_loaded_modules.*` est refuse, comme tout import absolu
  des autres paquets de la racine du moteur (ENGINE_ROOT_PACKAGES : `import
  cli.cosint`, `from cli import cosint`, `from modules import x`, `import
  market`, aussi dans une fonction ; `cli` est dans sys.modules quand le
  moteur tourne par `python -m cli.cosint`), et `import __main__` / `from
  __main__ import main` (`__mp_main__` aussi) : __main__ y est cli/cosint.py
  (main() ecrit ou on lui dit). Meme refus pour le NOM importe `from x
  import __main__` (`from rlcompleter import __main__`, et aussi un fichier
  du module nomme __main__.py importe en relatif), et `rlcompleter`
  est refuse (A010 : Completer().complete pose namespace = __main__.__dict__).
  Un fichier du module nomme
  cli.py importe en relatif (`from . import cli`) reste permis. Les tests
  (tests/) gardent core.* (core.sdk.testing...).
- Introspection et code en chaine (A010, production) : `inspect`, `gc`,
  unittest (mock), pydoc, logging.config, cProfile, profile, pstats,
  pdb, bdb, trace, doctest, copyreg, _string, annotationlib, interpreteurs
  (concurrent.interpreters...), tkinter, idlelib, venv, ensurepip, pip,
  test, pydantic.v1, rlcompleter (PROD_DENY_IMPORTS), importes, references pointees ou
  reexport. A020 : string.Formatter (get_field lit `0._client` ;
  `string.Formatter().parse(modele)`, qui decoupe seulement, reste permis),
  typing.get_type_hints, ForwardRef, evaluate_forward_ref, types.CodeType,
  types.FunctionType/LambdaType appeles (les comparer ou les passer a
  isinstance reste permis), timeit.timeit/repeat/Timer/main (execute une
  chaine ; `timeit.default_timer` reste une horloge permise),
  pydantic.ImportString (PROD_DENY_NAMES) ; une chaine lue comme un type
  (annotation, `X = "..."` utilise en annotation, `Optional["..."]`,
  `list["..."]`, appels typing.*, pydantic.TypeAdapter / create_model) qui
  contient un appel, une lambda ou une comprehension (typing, pydantic et
  functools.singledispatch l'evaluent ; une constante importee en
  capitales indexee par une chaine, `REGIONS["France (metropole)"]`, n'est
  pas un type). A022 : __self__, __func__, __init_subclass__,
  __subclasshook__, __class_getitem__, mro (`type(self).mro()` == __mro__).
  Les tests gardent tout cela.
- Getattr / setattr par chaine (production) :
  * functools.update_wrapper(enveloppe, enveloppee, assigned, updated) et
    functools.wraps(enveloppee, ...)(enveloppe) lisent par getattr les noms
    de `assigned` sur l'enveloppee, les ecrivent par setattr sur
    l'enveloppe, puis font enveloppe.__dict__.update(...) sans __setattr__.
    L'enveloppe doit etre une fonction ou une classe du fichier (decorateurs
    de _PLAIN_DECORATORS seulement), une lambda, un functools.partial(...)
    neuf ou self dans une methode non appelable non liee, sinon A025 ;
    `@functools.wraps(f)` sur une def locale et l'appel direct
    `functools.wraps(f)(g)` restent permis, tout autre usage de wraps(...)
    est A020. assigned / updated : tuple ou liste de chaines constantes
    (sinon A024), aucun nom prive ou dunder hors des valeurs par defaut
    (A024) ; hors des valeurs par defaut, l'enveloppee doit aussi etre
    definie dans le fichier (A024). Enveloppee atteinte depuis ctx ou
    importee de core.* : A025 meme aux valeurs par defaut. update_wrapper,
    wraps et email_validator.validate_email s'appellent directement, jamais
    pris comme valeur (partial, alias, getattr, attrgetter : A020), ni avec
    *args / **kwargs (A020).
  * operator.attrgetter / methodcaller avec un nom non constant
    (variable, concatenation, f-string, *noms) : A020, comme getattr.
  * pydantic (A024) : Field / FieldInfo(alias=, validation_alias=,
    serialization_alias=), AliasPath, AliasChoices qui nomment un attribut
    prive ou interne (`_x`, `__dict__`) ou un alias non constant (une
    constante du fichier liee une seule fois, `ALIAS = "name"`, est lue) ;
    alias_generator (ConfigDict, dict model_config, mot-cle de classe,
    AliasGenerator) dont une lambda ou une fonction du fichier rend
    visiblement un nom en `_` (`'_' + n`, f-string, `'_%s' % n`,
    `'_{}'.format(n)`, nom constant). Avec from_attributes=True, pydantic
    lit ces alias par getattr sur l'objet valide (ctx.http_session).
- Reseau hors du client (A010, production) : aussi urllib.robotparser,
  logging.handlers.{HTTP,Socket,Datagram,SysLog,SMTP}Handler,
  xml.dom.pulldom, xml.dom.xmlbuilder, _socket/_ssl, wsgiref.simple_server,
  asyncio.open_connection/start_server (et streams), et sur tout objet
  autre que self/cls : createDOMBuilder/parseURI, setFeature et les
  methodes reseau de la boucle asyncio (create_connection, getaddrinfo,
  sock_connect...), sauf une methode d'une classe du fichier appelee sur
  une instance locale (`r = R() ; r.getaddrinfo(h)`). xml.sax : seules les
  routes qui ouvrent une URL (parse, make_parser, default_parser_list,
  expatreader, xmlreader, saxutils.prepare_input_source, XMLFilterBase) ;
  ses internes qui rouvrent les entites externes pendant parseString
  (`_ref`, `_external_ges`, `_external_pes`, `_parsing`, `_locator`,
  `_ent_handler`) sont refuses hors self/cls (A024). parseString d'une
  chaine locale, ContentHandler, saxutils.escape / quoteattr / unescape /
  XMLGenerator, minidom.parseString et ElementTree restent permis.
  Paquets tiers du verrou (requirements.lock.txt) qui ouvrent des
  connexions : httpcore, h11, h2, anyio, les parties reseau de dnspython
  (dns.query, dns.asyncquery, dns.resolver, dns.asyncresolver,
  dns.nameserver, backends, dns.quic, dns.e164.query ; dns.name,
  dns.message... restent permis), email_validator.deliverability /
  caching_resolver, et email_validator.validate_email sans
  `check_deliverability=False` ecrit dans l'appel (requetes DNS MX).
  Aucun module livre ne les utilise.
- Toujours interdits (tout le code) : webbrowser, antigravity, site,
  concurrent.futures.process, yaml.full_load / FullLoader / Loader non surs
  (`!!python/name:`), threading.settrace/setprofile, sys.monitoring,
  sys.remote_exec ; les attributs subprocess_exec / subprocess_shell /
  enable_load_extension / load_extension sur tout objet ; f_code, gi_code,
  cr_code, ag_code, ag_frame, f_trace (A022).
- Encodage (A093, tout le code) : une declaration PEP 263 qui nomme un autre
  codec que utf-8 est refusee. Le linter lit le texte en UTF-8 ; Python
  appliquerait le codec aux octets (`unicode_escape`, `utf-7` executent du
  code que ast.parse ne voit que comme un commentaire). Lecture comme
  CPython : la premiere declaration fait foi, la ligne 2 n'est lue que si la
  ligne 1 est vide ou un commentaire, et le nom est normalise comme Python
  (`utf-8-unix`, `utf8`, `UTF_8`, `utf_8_sig` sont utf-8).
- Interdits : importlib, __import__, eval/exec/compile, getattr dynamique sur
  builtins/os/sys (y compris os.__dict__[...], vars(os), sys.modules[...],
  operator.attrgetter/methodcaller vers un nom interdit ou appliques a ces
  modules), getattr/setattr/delattr passes comme valeur, os.exec*/spawn*/
  system/popen/startfile, subprocess, ctypes, pickle/marshal,
  yaml.unsafe_load / yaml.load sans SafeLoader, mutations FS hors
  ctx.workdir, manipulation de sys.path/sys.modules, attributs dunder
  d'evasion (__subclasses__, __globals__, ...).
- Chargeur d'import (tout le code, tests compris) : __path__, __spec__,
  __loader__ sous toutes leurs formes (A022) ; reaffecter __package__ /
  __name__, ou un import relatif qui sort du dossier du module (niveau
  superieur a la profondeur du fichier : module.py = 1) (A023) ; tout import
  qui passe par __pycache__ (A013). Production : `from . import *` (ou
  `from .pkg import *`) quand le __all__ du fichier vise nomme tests /
  fixtures (ou n'est pas une liste de chaines constantes) : A013.
- Valeurs nues (A020, production) :
  * os.environ / os.environb pris comme valeur (argument, affectation,
    conteneur, valeur par defaut, retour, type(os.environ),
    operator.setitem, ChainMap...), aussi par une chaine qui traverse un
    module importe (`logging.os.environ`) : refuse comme un module sensible
    nu. Restent permis : os.environ[k], .get(), .copy(), `k in`, `for k
    in`, `**os.environ`, `*os.environ`, un test (if, not), isinstance et
    dict() / len() / sorted() / list() / str()... d'os.environ seul.
  * Module importe pris comme valeur (argument, conteneur, attribut,
    valeur par defaut, retour, element parcouru par for, `*` / `**`) :
    `f(json)` laisserait `def f(m): m.dumps = ...` modifier le module pour
    tout le processus. Vaut pour un module lie par `import`, par `from
    paquet import sous_module`, atteint par attribut (`json.decoder`,
    `os.path`) ou reexporte par un autre module (`logging.time`,
    `http.cookiejar.urllib.parse`, `logging.handlers.queue`, aussi par
    getattr(logging, "time") ou attrgetter("time")(logging)) : le linter le
    reconnait par PathFinder et en lisant les imports de premier niveau des
    sources (ast, fichiers .py), sans rien importer. Poser, supprimer ou
    modifier un attribut d'un tel module (`logging.time.monotonic = f`,
    setattr, `t = getattr(logging, "time")` puis `t.x = v`, `(t :=
    logging.time).x = v`) est refuse comme pour le module lui-meme (A025).
    Restent permis l'alias simple suivi (`j = json`, `t = logging.time`,
    `x = (m := (n := json))`, walrus seul ou dans un test), la lecture
    d'attribut et l'appel (`logging.time.monotonic()`, `for f in
    (os.path.join, os.path.basename)`), un test, getattr / hasattr
    constants, la comparaison et isinstance qui ne transmettent le module
    a aucun code du fichier (ci-dessous). Un walrus pris comme valeur
    (`[(m := json)]`, `return (m := json)`, defaut) est refuse comme le
    module ; un walrus a la racine d'un chemin est deroule (reparation 3 :
    `(x := aide).logging.os.system(...)` est lu `aide.logging.os.system`,
    `(x := a).ip.ip_address = f` est une modification, A025). Un module que le linter ne peut pas lire (extension C, `from x
    import *` sur plus de deux niveaux) n'est pas suivi a travers ses
    reexports.
  * Chaines d'alias (vague 7) : suivies jusqu'a un point fixe, quel que
    soit l'ordre d'ecriture (`d = c` avant `c = b` avant `b = a` avant
    `a = urllib.parse`, sous une boucle, `global` dans une fonction placee
    apres l'usage), dans le fichier lint comme dans un fichier du module
    qu'il importe (`from .aide import d`). Reevaluer une liaison n'efface
    jamais une liaison plus tardive du meme nom (toutes les liaisons du nom
    sont reevaluees ensemble, dans l'ordre de parcours de l'arbre : le
    niveau du module avant le corps des fonctions, qui n'est pas l'ordre
    d'execution ; voir la regle des noms lies a plusieurs imports). Budget : 8
    reevaluations par liaison en moyenne, plus 64 ; au-dela, A020 « suivi
    des alias inacheve ('a') : chaines d'alias trop longues ou
    circulaires » dans le fichier lint, A013 « chaines d'alias trop
    longues ou circulaires (aide.py) » pour un fichier importe. Le code
    ordinaire n'en approche pas (2000 affectations, chaines de 50 maillons
    dans l'ordre et de 1600 a l'envers : admis) ; un meme nom relie a
    chaque maillon d'une chaine ecrite a l'envers (`h = x1.a`, `h =
    x2.a`... sur une vingtaine de maillons) l'atteint.
  * Noms lies a plusieurs imports (A020, reparations 2 et 3 de la vague 7) :
    le suivi ne garde qu'une valeur par nom, celle de la derniere liaison
    visitee, et Python celle de la derniere executee. Un nom lie a deux
    imports ou alias d'import differents dans des portees qui se voient
    (la meme, ou l'une contient l'autre : `if c: import json as a`, try /
    except ImportError, `def f(): import json as a`, `a = json`, `global
    a`, methode, fonction imbriquee, `from .aide import *` qui lie `a`)
    est refuse d'emblee si l'une des cibles est un fichier ou un objet du
    module (`from .aide import j` puis `import json as j`), un module
    surveille (os, sys, logging, subprocess, un paquet du moteur, tout
    module ou nom d'une liste d'interdits : `try: import os as o` /
    `except ImportError: import json as o`), ou si l'une des valeurs nomme
    un autre nom en conflit. Sinon (reparation 3) le fichier est relu une
    fois par cible, chaque nom fige sur l'une des siennes (les autres
    liaisons du nom sont ignorees ; la relecture k prend la k-ieme cible de
    chaque nom) : toute erreur nouvelle refuse, avec les cibles en cause
    (« avec 'j' = ujson : A020 ligne 10, ... ») ; un nom a plus de 8 cibles :
    refuse. Restent ainsi permis les replis (`try: import ujson
    as json` / `except ImportError: import json`, tomllib / tomli selon
    sys.version_info, lxml / xml.etree, deux fonctions de modules : `from
    orjson import dumps` / `from json import dumps`), `import datetime` au
    niveau du module et `from datetime import datetime` dans une fonction,
    un attribut de module reaffecte (`s = ModuleStatus.OK` puis `s =
    ModuleStatus.DEGRADED`, `logging.INFO` / `logging.DEBUG`, hashlib,
    HTTPStatus, drapeaux de re), le meme import repete dans une fonction,
    deux fonctions soeurs. Le message nomme le nom et les imports (« nom
    'a' lie a plusieurs imports ou alias differents (json, os) »). Dans un
    fichier importe (aide.py), ce refus vient du lint d'aide.py lui-meme,
    et un nom qu'aide.py lie a plusieurs imports, fichiers ou alias
    (reparation 3 : deux `global a` dans deux fonctions, `from . import
    outil as s` puis `import os as s`, `s = outil`) n'est pas suivi : le
    lire d'un autre fichier (`from .aide import a`, `aide.a`, etoile) est
    refuse (A013 « nom lie a plusieurs imports ou alias differents dans le
    fichier importe »).
  * Comparaison et isinstance d'un module (vague 7) : Python passe
    l'operande a une methode speciale de l'autre (`__eq__`, `__ne__`,
    `__lt__`..., `__contains__`) ou a la metaclasse de la classe testee
    (`__instancecheck__`, `__subclasscheck__`), qu'une classe du fichier
    peut definir. Restent permis : `is` / `is not` ; `==`, `!=`, `<`...,
    `in`, `not in` face a une constante (None, nombre, chaine, octets, ou
    tuple / liste / ensemble de constantes), chaque paire d'une comparaison
    chainee verifiee ; le module a droite de `in` / `not in` ; isinstance /
    issubclass dont le second argument est fige : type natif non masque,
    classe importee d'un paquet (`types.ModuleType`), ou tuple de ceux-ci,
    dans un fichier sans `from x import *` (qui peut masquer int ou str).
    Refuses (A020, module pris comme valeur) : `json == Piege()`, `json !=
    x`, `a < json < b`, `json not in Piege()`, `m = json` puis `m == x`,
    `isinstance(json, K)`, `isinstance(json, (int, K))`, `issubclass(json,
    K)` quand K est une classe du fichier, un nom relie ou une classe d'un
    fichier du module. Reparation 2 : un autre module en face n'exempte
    plus (`json == urllib.parse` refuse) : le nom d'en face peut etre un
    parametre, une variable de comprehension, un nom relie (`json =
    Piege()`, `global json`), un nom qu'un fichier aide relie (`from .aide
    import json as j`) ou masque par `from .aide import *`. Meme regle pour
    os.environ dans isinstance / issubclass. Le sujet d'un match reste
    refuse.
  * Corps de classe (vague 7) : un tel module n'y est jamais lie
    (affectation simple, annotee ou chainee, walrus, membre d'Enum, champ
    de dataclass ou de NamedTuple, `import x [as m]`, `from p import mod
    [as m]`, sous un if / try compris, `global` compris) : `K.m`, `self.m`,
    `type(self).m`, `super().m`, `E.A.value` le rendraient sans suivi
    (`class K: t = logging.time` puis `K.t.monotonic = f` ; `class K:
    import os` puis `K.os.system(...)`). Les mots-cles de classe, les
    arguments de decorateur, les cibles for / with / match et les defauts
    restaient deja refuses (module pris comme valeur). Restent permis : les
    methodes qui lisent ou appellent le module, un attribut de classe qui
    tient une fonction ou une constante (`dumps = staticmethod(json.dumps)`,
    `SEP = os.sep`, `D = json.JSONDecoder`), `from json import dumps` dans
    le corps. Seule exception (idiome d'une bibliotheque facultative, module
    livre phone_parse : `_pn = phonenumbers`) : `_nom = <module>`
    (affectation simple, cible unique, instruction directe du corps, nom ou
    chemin pointe, ni os ni module sensible ni fichier du module) dans une
    classe sans decorateur ni mot-cle dont les bases sont BaseModule ou
    object, `_nom` prive (un seul souligne, ni nom du moteur), lu dans tout
    le fichier SEULEMENT par `self._nom` / `cls._nom` (proprietaire) : ni
    autre base, ni ecriture, ni chaine qui le contient, ni motif `case
    K(_nom=...)`, ni `__getattribute__`, fichier importe par aucun autre
    fichier du module (import relatif ou absolu). `self._nom` vaut alors le module (`pn = self._pn`
    est un alias suivi ; `self._pn.x = v` A025, `f(self._pn)` A020).
  * Fichier du module (`from . import aide`) qui lie lui-meme des modules
    ou des objets importes : le prendre comme valeur (argument, conteneur,
    corps de classe, sujet de match...) est refuse (A020), son alias simple
    est suivi (`a = aide` puis `a.json.x = v` : A025), `getattr(aide,
    "json")` / `attrgetter("json")(aide)` sont refuses. Un fichier qui
    n'importe rien reste une valeur permise (`MODS = [aide]`). Ce qu'un
    fichier lie a un module est lu comme le suivi des alias, insensible a
    la portee : import, `o = m`, `a = b = m`, `o: T = m`, walrus, getattr
    constant, `global` dans une fonction (`aide.t` est alors ce module).
    Un fichier du module atteint par attribut est suivi de meme
    (`pkg.sub.json`, `aide.outil.json` quand aide.py fait `from . import
    outil`, `from .aide import outil`, `from .pkg import *`) ; un paquet
    porte les imports de tous ses sous-fichiers (`pkg.sub` existe des
    qu'un import, ou qu'il soit, charge pkg/sub.py) ; `pkg.sub` pris comme
    valeur, `getattr(pkg, "sub")` ou `s = pkg.sub` suivent les memes regles
    que `aide`.
    Import absolu d'un fichier du module (vague 7 : `import aide`, `from
    aide import o`, `from outils import aide`, `import outils.aide`) :
    suivi comme l'import relatif equivalent, selon la regle du registre
    (un nom que la stdlib ou le sys.path hors du dossier du module
    fournit n'est jamais un fichier du module : `import json` a cote d'un
    json.py vise la stdlib) ; `from aide import o` puis `o.system(...)`
    est refuse comme `from .aide import o`. Le fichier y est enregistre
    sous un nom GLOBAL de sys.modules (`aide`), partage avec tout module
    qui importe le meme nom : il reste un objet importe, ni modifie
    (`aide.f = g`, `f.x = v` apres `from aide import f` : A025) ni pris
    comme valeur (`[aide]` : A020), comme avant. Dans un fichier IMPORTE
    (aide.py lu pour module.py), un import absolu d'un fichier du module
    (`from outil import o`, `import outil`) n'est pas suivi : l'import qui
    l'atteint est refuse (A013, reparation 2 : « import absolu du fichier
    du module 'outil' dans un fichier importe : ecrire un import relatif »).
    Paquet (A013, reparation 2) : un __init__.py qui lie au niveau du module,
    a un import ou a un alias d'import (`import json as aide`, `from json
    import dumps as aide`, `aide = json`, etoile), le nom d'un de ses
    sous-fichiers ou sous-paquets (aide.py) : Python donne l'un ou l'autre
    selon l'ordre des imports. Reparation 3 : de meme pour une liaison a un
    AUTRE fichier du module (`from . import outil as aide`, `aide =
    outil`), aussi recue d'un fichier frere (`from .lien import aide`,
    `from .lien import outil as aide`, `from .lien import *` quand lien.py
    lie aide a outil.py dont les liaisons ne sont pas celles d'aide.py :
    _shadow_via_file, fin de la vague 7), ou recue du paquet parent
    (`from .. import aide` : toujours refuse, ce n'est jamais le
    sous-fichier ; `from .. import *` quand le parent, ou module.py, lie aide
    a un autre fichier). Restent permis `from . import aide`, un frere qui
    lie le sous-fichier lui-meme (seule liaison de ce nom dans le frere,
    cycle d'imports entre eux compris) ou un fichier sans import, et la
    liaison a un objet du fichier (`from .parse import parse`, def,
    constante). Fin de la vague 7 : les noms de fichiers sont compares
    exacts, comme l'import de Python (_exact_import_path : `Aide` n'est pas
    aide.py, meme sous Windows) ; _check_layout compare en casefold ; dans
    un paquet (__init__.py, module.py), un nom de sous-fichier employe sans
    import est suivi comme `from . import aide` (_bind_package_children :
    Python l'y pose des qu'il est importe), et l'etoile qui lit module.py
    reprend les fichiers de la racine.
    Paquet de la racine (reparation 3) : le registre charge module.py comme
    paquet des fichiers de la racine. `from . import x` dans un autre
    fichier (`from .. import x` depuis un sous-paquet) donne d'abord ce que
    module.py lie sous x : suivi comme `from .module import x` quand x n'est
    pas un fichier ou que module.py lie x (`import logging as journal` dans
    module.py, `from . import journal` puis `journal.os.system(...)` dans
    outil.py : A020) ; si module.py lie x a un import ou a un autre fichier
    alors qu'un fichier x.py existe, cet import est refuse (A013 «
    module.py (paquet de la racine) lie 'x' ... »). `import json` dans
    module.py a cote d'un json.py reste permis tant qu'aucun fichier ne lit
    `from . import json`.
    Dossier sans __init__.py
    (paquet espace de noms) lie par un import relatif ou absolu (`from .
    import outils`, `import outils.aide`, `from .outils import *`), ou
    sous-dossier sans __init__.py qui contient du Python dans un paquet
    importe : A013 (le linter ne suit pas ses sous-fichiers) ; importer
    un fichier de ce dossier par son nom complet reste permis (`from
    .outils.aide import f`).
    Cycles d'imports relatifs (vague 7) : resolus jusqu'a un point fixe
    (import sous TYPE_CHECKING, import paresseux dans une fonction, `from
    .module import CONSTANTE` dans une aide) ; ce qu'un cycle lie reste
    suivi (`m = urllib.parse` dans module.py, `from .module import m`
    puis `m.quote = None` dans aide.py : A025, sous TYPE_CHECKING, faux
    TYPE_CHECKING ou import paresseux compris). Reparation 2 : des fichiers
    qui s'importent l'un l'autre en entier (`from . import b` dans a.py,
    `from . import a` dans b.py) sont permis et suivis une fois (`a.json`,
    `a.b.f`) ; un chemin qui revient par le cycle a un fichier deja sur le
    chemin d'import (`a.b.a.json`, `from .a import b` puis `b.a`, etoile,
    `getattr(a.b, "a")`, ou un nom qu'un fichier lie a travers lui) n'est
    pas developpe : A013 « chemin 'a.b.a' interdit : il revient par un
    cycle d'imports de fichiers entiers » (A020 pour getattr).
    Un import dont les fichiers atteints ne sont pas tous suivis est
    refuse (A013) ; le message nomme la cause et le fichier : plus de 8
    fichiers a lire, fichier de plus de 1 Mo qui importe, plus de 5000
    noms suivis, chaines d'alias trop longues ou circulaires, dossier sans
    __init__.py, import absolu d'un fichier du module dans un fichier
    importe, nom lie a travers un cycle de fichiers entiers, cycle de noms
    sans point fixe (importer plutot les noms utiles).
  * locals() (vague 7) : permis seulement APPELE dans le corps d'une
    fonction ou d'une lambda (`F = lambda: locals()` compris), qui rend
    une copie de ses variables, et seulement si aucune variable locale ou
    libre de cette fonction n'est un import ou un alias suivi (`m = json ;
    locals()["m"].dumps = None`). Refuse ailleurs : module, corps de
    classe, valeur par defaut, decorateur, annotation ou parametre de type
    d'une def (evalues dans la portee englobante : `def g(d=locals())` dans
    une classe rend l'espace de noms de la classe, modifiable), et pris
    comme valeur.
  * Limites connues (non suivies ; constats 3 et 4 de la vague 7, laisses
    a la decision du proprietaire) :
    - une classe ou une fonction importee prise comme valeur : seuls le
      chemin ecrit, ses alias et un parametre lie par un appel du fichier
      sont suivis. Routes admises : `for k in (ipaddress.IPv4Address,):
      k.is_private = False`, `class K: A = ipaddress.IPv4Address` puis
      `K.A.is_private = False`, `L = [ipaddress.IPv4Address]` puis
      `setattr(L[0], "is_private", False)`, `[json.JSONDecoder][0].decode
      = f` : la classe, partagee par tout le processus, change pour tous
      les modules (une adresse privee jugee publique) ; aussi par un `def
      __getattr__(nom)` de module (PEP 562) qui rend une telle classe :
      `from .outils import aide` la recoit avant le sous-fichier
      outils/aide.py que le linter suit ;
    - une annotation en chaine qu'une bibliotheque evalue : `m: "json" =
      None` dans un pydantic.BaseModel a `defer_build=True`, puis
      `M.model_fields["m"].annotation.dumps = None` (aussi
      `"http.cookiejar.urllib.parse"`) rend le module sans qu'aucun nom
      du source ne le designe (typing.get_type_hints, dataclasses.fields()
      et `type J = json` restent refuses) ;
    - un module rendu par un appel de bibliotheque ou tenu par un attribut
      d'objet importe (hors imports de premier niveau des sources) ;
    - l'import absolu d'un fichier du module est juge avec le sys.path du
      processus qui lint (le registre lint dans le processus qui charge).
- Contexte en lecture seule (production), A024 : attribut prive (`_x`) ou
  interne (__dict__, __setattr__, __delattr__, __getattribute__, __init__)
  d'un objet autre que le proprietaire, par attribut, getattr/setattr/
  delattr ou attrgetter constants.
  * Proprietaire : `self`/`cls` premier parametre positionnel d'une fonction
    ou d'une lambda hors staticmethod (methode, decorateur de methode,
    `property(lambda self: ...)`) ; toute autre liaison du nom dans la portee
    (for, affectation, except-as...) lui retire ce statut. super() et
    super(<classe englobante>, self) aussi, jamais super(type(self), self).
  * Permis aussi : un nom prive que le module definit lui-meme (`self._x`,
    `cls._x`, corps de classe, `def _x`, __slots__) sur une autre instance
    non atteinte depuis ctx (`other._a` dans __eq__), jamais sur un objet
    importe (`sys._getframe`) ; `type(self)._x`,
    `self.__class__._x` et `<classe du fichier>._x` comme sur self ;
    `Base.__init__(self)` (base nommee ou pointee, non atteinte ; pour une
    classe du moteur, seulement dans une classe qui en derive) et la lecture
    de `<classe du fichier>.__init__` ; `object.__setattr__(self,
    "<constante>", v)` dans une methode (dataclass gelee), avec les
    controles de setattr(self, ...). Ces deux exemptions tombent pour une
    methode appelable non liee avec un objet etranger : referencee par
    `X.m`, `cls.m`, `type(x).m`, `<expr>.m` (hors super() et instance
    locale `K().m`), getattr / attrgetter / methodcaller("m"), ou appelee
    par `self.m` / `X.m(self)` depuis une telle methode ; pour tout le
    fichier si `.__func__` ou `.__dict__` apparait (une lambda l'est
    toujours). Les noms
    « sunder » (`_value_`, `_member_map_`) sont libres sur self/cls, une
    classe du fichier, ses membres et `obj = X.__new__(cls)` ; prives
    ailleurs (Enum importee comprise), sauf la LECTURE de `_value_` /
    `_name_` d'un objet ni importe ni atteint. Les POSER sur self / cls
    (attribut, setattr, `cls._value2member_map_[k] = v`) n'est permis que
    dans une methode, non appelable non liee, d'une Enum definie dans le
    fichier (A025). `nonlocal self` / `global` puis une affectation dans
    une fonction interne retirent aussi le statut.
  * Permis encore : `<nom>._x` quand `<nom>` vient d'un import relatif (un
    fichier du module, lie une seule fois, un seul niveau : `aide._f()`) ;
    la lecture d'un nom generique (ENGINE_GENERIC_PRIVATE_ATTRS : `_lock`,
    `_parse`) d'un objet ni importe ni atteint (`with inst._lock:`).
  * Une variable locale AFFECTEE qui masque un import (`json = resp.json()`)
    n'est pas l'objet importe. Un PARAMETRE nomme comme un import reste
    juge comme lui (`import json` puis `def f(json): json['x'] = 1` ou
    `def f(types): types.a = 1` : A025, faux positif connu ; renommer le
    parametre).
  * Prefixe reserve (ENGINE_RESERVED_PREFIX = `_cosint_`) : tout attribut
    `_cosint_*` est un interne du moteur, refuse partout, meme sur self,
    par attribut, getattr/setattr, attrgetter, motif de match, alias
    pydantic ou assigned= de update_wrapper ; un argument nomme
    `_cosint_*=` est refuse vers tout appel ; toute chaine constante hors
    docstring qui contient un nom `_cosint_*` aussi (`hasattr(o,
    "_cosint_x")`, `f(**{"_cosint_x": 1})`, `"{0._cosint_x}".format(o)`,
    __slots__, cle de dict de type()). Tous les noms prives de
    ScopedHttpClient, RobotsCache, TokenBucket, PerHostBuckets et
    ScopedResponse le portent : leurs anciens noms courants (`_client`,
    `_lock`, `_tokens`, `_rate`, `_send`, `_event`, `_last`...) sont libres
    sur l'objet du module.
  * Toujours refuses : les internes du moteur (ENGINE_PRIVATE_ATTRS, lus a
    l'import dans ScopedHttpClient, RobotsCache, TokenBucket, PerHostBuckets,
    ScopedResponse et Context, moins ENGINE_GENERIC_PRIVATE_ATTRS ; ceux de
    Context n'ont pas le prefixe : `_slug`, `_version`, `_pii_classes`,
    `_emit_sink`, `_sealed`...) meme sur self ;
    `object.__setattr__(self, ...)` d'un nom public du moteur (sauf les
    champs propres a chaque module : ENGINE_GENERIC_PUBLIC_ATTRS = config,
    cache, logger, now, translate ; `allowed`, `http_session`... restent
    refuses) ; `__dict__`
    meme sur self (message : `del self.<nom>` pour une cached_property,
    dataclasses.asdict() ou to_dict() pour exporter) ; tout acces a __getstate__,
    __setstate__, __reduce__, __reduce_ex__, __copy__, __deepcopy__ (rendent
    le __dict__ vivant) et __get__, __set__, __delete__ (descripteurs), meme
    sur self ou par super() (les DEFINIR dans une classe reste permis) ; un
    argument nomme `_x=` vers un objet atteint depuis ctx ou un nom de
    core.sdk.
  * Motif de classe positionnel (`case K(a, b)` lit getattr(sujet, nom)
    pour les premiers noms de K.__match_args__ ; une metaclasse
    __instancecheck__, un __subclasshook__ d'ABC ou un Protocol
    runtime_checkable font accepter n'importe quel sujet) : admis seulement
    si le linter PROUVE que les noms lus sont publics (sans souligne en
    tete). Admis : type natif non masque (`case str(s)`, `int()`,
    `dict(d)`) ; classe du moteur dont les champs lus sont publics (`case
    Finding(site, url)`, `Context(a, b)`) ; classe importee d'un paquet
    (stdlib, tiers : son __match_args__ est fige par le paquet ; pas d'un
    fichier du module, meme importe en absolu) ; classe
    du fichier qui POSE ELLE-MEME __match_args__ a sa creation (il est
    alors dans son __dict__ : dataclasses.dataclass(K) ou attrs appeles
    plus tard ne le remplacent pas) : `__match_args__ = (...)` ou `[...]`
    de chaines constantes en instruction directe du corps (seuls les n
    premiers noms comptent), sinon champs annotes de son decorateur
    dataclass (dataclasses.dataclass, pydantic.dataclasses.dataclass, sans
    match_args=False ; ClassVar et KW_ONLY exclus), sinon champs d'une
    base NamedTuple directe. Une base importee sans __match_args__
    (abc.ABC, Generic, Protocol, NamedTuple, Enum, pydantic.BaseModel)
    n'ajoute rien.
    Refuses (A024, message : `case K(x=...)`) : nom non public lu ;
    classe du fichier sans __match_args__ propre (absent ou herite d'une
    base : `dataclasses.dataclass(K)` appele hors decorateur, sous toutes
    ses formes, le poserait apres coup a partir des champs) ;
    __match_args__ non calculable (metaclasse du fichier ou du moteur,
    `**kw` de classe, decorateur inconnu, match_args= non constant, base
    variable ou importee qui fournirait son propre __match_args__,
    dataclass derivee d'une classe du fichier : les champs de la base
    peuvent changer avant, par dataclasses.dataclass(B) en place ou
    `B.__annotations__ = ...` ; dataclass dont le corps lie
    __annotations__ ou __annotate__ ; dataclass dont le corps contient
    autre chose que des annotations, des valeurs inertes (constantes,
    conteneurs de constantes, lambda, nom natif, dataclasses.field(...) a
    default= inerte), des def aux decorateurs connus (staticmethod,
    classmethod, property, functools.cached_property, abc.abstractmethod,
    typing.override / final / overload), des expressions et des if, ou un
    walrus : type.__new__ appelle le __set_name__ de chaque valeur du corps
    avant le decorateur, qui lit ensuite chaque valeur par getattr, et ce
    code du module peut poser `K.__annotations__` puis appeler
    dataclasses.dataclass(K)) ; classe que le linter ne suit pas
    (import relatif, import absolu d'un fichier du module : `from aide
    import K`, `import aide` puis `aide.K`, aide.pyw ou paquet aide/
    compris ; attribut d'un fichier du module, parametre, nom relie) ;
    tout motif positionnel d'un fichier qui fait `from x import
    *` (il pourrait masquer un type natif ou une classe).
    Partout en production : toute liaison de `__match_args__` dans le
    corps d'une classe autre que `__match_args__ = (...)` / `[...]` de
    chaines constantes en instruction directe du corps : nom, `+=`, def,
    propriete, `global`, affectation sous un if / while / for / try /
    with / match du corps (la branche peut ne jamais s'executer : la
    valeur reelle serait celle de la dataclass ou des bases), walrus, y
    compris dans un defaut, un decorateur ou une base de def, lambda ou
    classe imbriquee (evalues dans la portee de la classe) ; et toute
    chaine constante `"__match_args__"` hors docstring (setattr, type(nom,
    bases, dict), cle de dict) : A024 ; le poser hors du corps
    (`K.__match_args__ = ...`) : A025 (dunder).
- Contexte en lecture seule (production), A025 : modifier (attribut, indice,
  setattr/delattr) le contexte ou ce qui en est atteint (`ctx`, le parametre
  contexte des hooks, `self._ctx`, leurs alias, les elements de leurs
  conteneurs), un objet importe (monkeypatch, os.environ compris : aussi
  setdefault/update/pop/popitem/clear/__setitem__/__delitem__, putenv,
  unsetenv, `e |= ...`), la classe d'un autre objet (`type(x).a = v`,
  `x.__class__.a`, setattr/delattr, `k = type(x)` puis `k.a = v`, une
  fonction ou une lambda du fichier qui rend la classe de son parametre,
  directement ou par une variable : `classe(x).a = v` ; `type(self)`
  dans une methode non appelable non liee et les classes du fichier
  restent permis ; `def p(self): type(self).a = v` hors classe vise un
  objet quelconque), le parametre d'une fonction ou d'une lambda du
  fichier qu'un appel direct de ce fichier lie a un objet importe ou a la
  classe d'un autre objet (`def p(k): k.probe = None` puis
  `p(BaseModule)`),
  `allowed_hosts` ou un champ du contexte ; poser ou supprimer un attribut
  dunder sur tout objet, self compris (sauf __doc__, __name__, __qualname__,
  __module__, __wrapped__, __annotations__, les champs d'exception
  __cause__ / __context__ / __suppress_context__ / __traceback__ /
  __notes__, `P.__new__.__defaults__` d'un `P = NamedTuple(...)` jamais
  relie, et `cls.__repr__ = f` sur le premier parametre d'une fonction du
  fichier qui ne sert que de decorateur de classes du fichier) ; type() / __class__ /
  dataclasses.replace()
  d'un objet du contexte (sauf `type(x).__name__`, `.__qualname__`,
  `.__module__` et les comparaisons is / == / in).
  * Le suivi « atteint depuis ctx » respecte les portees : un nom affecte
    dans une fonction lui est local, `self.x` appartient a sa classe (et aux
    classes du fichier qui en derivent ou dont elle derive) — sauf si une
    methode peut recevoir un objet d'une autre classe (`X.m`, `cls.m`,
    `type(self).m`, `type(inst).m`, `inst.__class__.m`, `.__func__`,
    getattr/attrgetter("m"), `K.__dict__`, `def f(self)` hors classe, classe
    passee comme valeur, base inconnue `B = Base`) : alors `self.x` vaut pour
    tout le fichier. `cls.x = ...` / `type(self).x = ...` valent `self.x`.
    @staticmethod / @classmethod appelees par la classe, `field(
    default_factory=X)` et `defaultdict(X)` ne changent pas de classe.
    Il ignore l'ordre des instructions (sauf la reliaison dominante : `x =
    ...` ecrit dans le corps meme d'une fonction, derniere liaison de `x`,
    sans nonlocal/global ; les usages places apres elle voient la nouvelle
    valeur : `opts = dict(opts)`) et ne suit pas les appels de fonction.
    `ctx` est le contexte par convention, sauf s'il est lie dans sa portee
    autrement que comme parametre (`with localcontext() as ctx`) ; une
    annotation `RateBucket` designe une classe du fichier si elle en est une.
  * Un conteneur litteral (ou rempli par `x[k] = v`, `.append`, `+=`...)
    qui contient une valeur du contexte est un objet neuf (porteur de niveau
    1) : le modifier lui-meme est permis, pas ce qu'on tire de ses elements
    (`h[0].timeout = 1`), ni de ses copies et vues (`[*h]`, list(h),
    h.copy(), {**h}, h.values(), h.get(k), h.pop(), next(iter(h))). Un
    conteneur de porteurs (`jobs = [(nom, [ctx.x])]`, `d.setdefault(k,
    []).append(ctx.x)`) est de niveau 2 : ses elements sont des porteurs, pas
    des objets atteints. Affectation element par element (`a, b = ctx.x, 0`),
    enumerate / .items() / zip et comprehensions suivis. `match <atteint>:
    case s` lie `s` comme atteint.
  * copy.deepcopy() rend un objet neuf ; copy.copy() reste « atteint ».
- Binaires importables (.pyd/.so/.dll/.dylib) et bytecode hors __pycache__
  refuses ; source Python (.py/.pyw) sous __pycache__/, .git/ ou
  .pytest_cache/ hors data/ refusee (A092 : ni lintee ni hachee, mais
  importable). Le bytecode sous __pycache__ reste tolere.
- Module declare `offline: true` : aucune reference a http_session dans le
  code de production (A070).
- Empreintes : sources Python dans `py_file_hashes` ; manifest.yaml et
  fichiers de data/ dans `data_file_hashes` (les deux entrent dans le tree
  hash, cf. core/probe.py).
- Rapport : dedoublonnage en temps constant, au plus MAX_ISSUES_PER_FILE
  problemes par fichier (puis un resume « N autres problemes » qui garde le
  code le plus grave), au plus MAX_ISSUES_TOTAL pour tout le module (puis un
  seul resume global, meme regle) et des messages d'au plus MAX_MESSAGE_LEN
  caracteres. Le verdict et le code de sortie ne changent pas. Recherche des
  PII lineaire (adresse, JWT : pas de reprise a chaque position).

Deux listes d'imports, quel que soit le manifeste :

    HARD_DENY  : jamais relaxe, meme dans `tests/`.
    SOFT_DENY  : interdit dans le code de production ; tolere seulement sous
                 `tests/` (maquettes reseau).
"""
from __future__ import annotations

import ast
import builtins
import codecs
import dataclasses
import functools
import hashlib
import importlib.machinery
import json
import pathlib
import re
import shutil
import subprocess
import sys
import unicodedata
from dataclasses import dataclass, field
from typing import Callable, Iterable, Iterator

import yaml
from pydantic import ValidationError

from core import sdk as _sdk
from core.manifest_schema import ModuleManifest
from core.manifest_yaml import load_manifest_file


# =============================================================== DENY-LISTS

# ---- HARD_DENY : jamais relaxe, ni par le manifeste ni dans tests/.
HARD_DENY_IMPORTS: frozenset[str] = frozenset({
    # (de)serialisation non sure
    "pickle", "_pickle", "marshal", "shelve", "dill", "cloudpickle",
    # shell / processus
    "subprocess", "_posixsubprocess", "multiprocessing", "pty", "pexpect",
    "asyncio.subprocess",
    # import / execution dynamique ; `site.addsitedir(d)` execute les lignes
    # `import ...` des fichiers .pth de d (ecrits par le module dans workdir)
    "importlib", "imp", "runpy", "code", "codeop", "builtins", "__builtin__",
    "zipimport", "pkgutil", "site",
    # processus : ProcessPoolExecutor ; `webbrowser.get("cmd %s").open(u)`
    # lance une commande quelconque (antigravity ouvre le navigateur)
    "concurrent.futures.process", "_multiprocessing", "webbrowser", "antigravity",
    # FFI brute / API systeme
    "ctypes", "cffi", "_ctypes", "posix", "nt", "_winapi", "msvcrt", "winreg",
    "_winreg", "mmap",
    # hooks process
    "atexit", "signal", "_thread",
})

HARD_DENY_CALLS: frozenset[str] = frozenset({
    "eval", "exec", "compile", "__import__", "globals", "vars", "breakpoint",
    "os.system", "os.popen", "os.startfile", "os.fork", "os.forkpty",
    "os.kill", "os.killpg", "os.open", "os.remove", "os.unlink", "os.rmdir",
    "os.removedirs", "os.rename", "os.renames", "os.replace", "os.chmod",
    "os.chown", "os.symlink", "os.link", "os.truncate", "os.putenv",
    "os.unsetenv", "os.add_dll_directory",
    # arret brutal du processus moteur (tous les modules partagent le processus)
    "os._exit", "os.abort", "sys.exit",
    "shutil.rmtree", "shutil.move", "shutil.copy", "shutil.copy2",
    "shutil.copyfile", "shutil.copytree", "shutil.chown",
    "yaml.unsafe_load", "yaml.unsafe_load_all", "yaml.Loader",
    "yaml.UnsafeLoader", "yaml.CLoader", "yaml.CUnsafeLoader",
    # FullLoader : `!!python/name:core.engine` rend un module deja importe
    # (et `builtins.exec`) a partir d'une chaine.
    "yaml.full_load", "yaml.full_load_all", "yaml.FullLoader", "yaml.CFullLoader",
    "yaml.loader.FullLoader", "yaml.loader.UnsafeLoader", "yaml.loader.Loader",
    "yaml.cyaml.CFullLoader", "yaml.cyaml.CUnsafeLoader", "yaml.cyaml.CLoader",
    "yaml.constructor.FullConstructor", "yaml.constructor.UnsafeConstructor",
    "yaml.constructor.Constructor",
    "asyncio.create_subprocess_exec", "asyncio.create_subprocess_shell",
    "asyncio.run_coroutine_threadsafe", "asyncio.new_event_loop",
    "concurrent.futures.ProcessPoolExecutor",
    "sys.path", "sys.meta_path", "sys.path_hooks", "sys.modules",
    "sys.settrace", "sys.setprofile", "sys.addaudithook",
    # trace des fils du moteur (une fonction de trace peut sauter des lignes
    # de son code : frame.f_lineno), rappels sur ses objets code ; script
    # Python execute dans un processus (3.14).
    "threading.settrace", "threading.setprofile", "threading.settrace_all_threads",
    "threading.setprofile_all_threads", "sys.monitoring", "sys.remote_exec",
    "__builtins__",
})

# Prefixes de noms resolus interdits (os.execv, os.spawnl, os.posix_spawnp...).
HARD_DENY_CALL_PREFIXES: tuple[str, ...] = ("os.exec", "os.spawn", "os.posix_spawn")

# yaml.load / load_all : autorises seulement avec un Loader sur.
_YAML_LOAD = frozenset({"yaml.load", "yaml.load_all"})
_YAML_SAFE_LOADERS = frozenset({"yaml.SafeLoader", "yaml.CSafeLoader", "yaml.BaseLoader",
                                "SafeLoader", "CSafeLoader", "BaseLoader"})

# getattr/setattr/delattr dynamiques sur ces cibles = interdit.
_SENSITIVE_GETATTR_TARGETS = frozenset({
    "builtins", "__builtins__", "os", "sys", "subprocess", "importlib",
    "ctypes", "posix", "nt", "shutil",
})

# functools.update_wrapper(enveloppe, enveloppee, assigned, updated) lit par
# chaine les attributs `assigned` de l'enveloppee (getattr) et les ecrit sur
# l'enveloppe (setattr), puis fait enveloppe.__dict__.update(...) sans passer
# par __setattr__ ; functools.wraps(enveloppee, ...)(enveloppe) l'applique.
_WRAPPER_FUNCS = frozenset({"functools.update_wrapper", "functools.wraps"})
# Valeurs par defaut de assigned / updated (toutes versions de Python) ; un
# sous-ensemble lit et ecrit moins, donc reste permis.
_WRAPPER_DEFAULTS: dict[str, frozenset[str]] = {
    "assigned": frozenset({"__module__", "__name__", "__qualname__", "__doc__",
                           "__annotations__", "__annotate__", "__type_params__"}),
    "updated": frozenset({"__dict__"}),
}
_WRAPPER_DEFAULT_REFS = frozenset({"functools.WRAPPER_ASSIGNMENTS", "functools.WRAPPER_UPDATES"})
# Decorateurs qui rendent la fonction ou la classe decoree (ou un objet neuf) :
# une def ainsi decoree reste « une fonction ou une classe du fichier » comme
# enveloppe de update_wrapper. Un decorateur du module pourrait rendre
# n'importe quel objet (ctx.http_session garde dans une globale).
_PLAIN_DECORATORS = frozenset({
    "functools.wraps", "functools.lru_cache", "functools.cache", "functools.total_ordering",
    "functools.singledispatch", "dataclasses.dataclass", "typing.final", "typing.overload",
    "typing.override", "typing_extensions.final", "typing_extensions.override",
    "abc.abstractmethod", "contextlib.contextmanager", "contextlib.asynccontextmanager",
    "staticmethod", "classmethod", "property",
})
# Motifs de classe positionnels (`case K(a, b)` lit getattr(sujet, nom) pour
# les premiers noms de K.__match_args__) : decorateurs de classe dont le
# linter connait l'effet sur __match_args__. dataclass le genere a partir des
# champs annotes (sauf match_args=False) ; les autres, sans arguments,
# rendent la classe telle quelle.
_DATACLASS_DECORATORS = frozenset({"dataclasses.dataclass", "pydantic.dataclasses.dataclass"})
_MATCH_CLASS_DECORATORS = frozenset({
    "functools.total_ordering", "typing.final", "typing_extensions.final",
    "typing.runtime_checkable", "typing_extensions.runtime_checkable", "enum.unique",
})
# Bases importees sans __match_args__, ou dont Python impose des champs
# publics (NamedTuple refuse un champ `_x`) : une classe du fichier qui en
# derive n'herite d'aucun nom prive. Toute autre base importee doit etre
# masquee par un __match_args__ declare dans la classe.
_MATCH_ARGS_FREE_BASES = frozenset({
    "abc.ABC", "typing.Generic", "typing.Protocol", "typing_extensions.Protocol",
    "typing.NamedTuple", "typing_extensions.NamedTuple",
    "enum.Enum", "enum.IntEnum", "enum.StrEnum", "enum.Flag", "enum.IntFlag",
    "pydantic.BaseModel", "pydantic.main.BaseModel",
})
# Base directe qui pose __match_args__ dans la classe a sa creation (champs
# annotes, publics : NamedTuple refuse un champ `_x`).
_NAMEDTUPLE_CLASS_BASES = frozenset({"typing.NamedTuple", "typing_extensions.NamedTuple"})
# Noms qui, lies dans le corps d'une dataclass, changent ses champs (donc le
# __match_args__ genere) sans annotation visible.
_ANNOTATION_NAMES = frozenset({"__annotations__", "__annotate__"})
# Corps d'une dataclass dont le motif positionnel lit les champs generes :
# decorateurs de methode et fonctions de champ dont le resultat n'execute
# aucun code du module dans __set_name__ / __get__ (code de CPython ou de la
# stdlib ; Field.__set_name__ relaie celui de default=, juge a part).
_BUILTIN_METHOD_DECORATORS = frozenset({"staticmethod", "classmethod", "property"})
_DATACLASS_METHOD_DECORATORS = frozenset({
    "functools.cached_property", "abc.abstractmethod",
    "typing.override", "typing_extensions.override", "typing.final", "typing_extensions.final",
    "typing.overload", "typing_extensions.overload",
})
_FIELD_FUNCS = frozenset({"dataclasses.field"})
# Annotations qui ne font pas un champ de dataclass (ni de __match_args__).
_NOT_FIELD_ANNOTATIONS = frozenset({
    "typing.ClassVar", "typing_extensions.ClassVar", "dataclasses.KW_ONLY",
})
# Noms des builtins (types natifs : __match_args__ fige par CPython).
_BUILTIN_NAMES = frozenset(dir(builtins))
# email_validator.validate_email interroge le DNS (MX) par defaut : permis
# seulement avec check_deliverability=False ecrit dans l'appel.
_EMAIL_VALIDATE = frozenset({
    "email_validator.validate_email", "email_validator.validate_email.validate_email",
})
# Fonctions qu'un module appelle directement, jamais prises comme valeur
# (`partial(functools.update_wrapper, ...)`, `f = validate_email`) : l'appel
# ne serait plus verifie.
_CALL_ONLY_NAMES = _WRAPPER_FUNCS | _EMAIL_VALIDATE
# pydantic : un alias est lu par getattr sur l'objet valide (from_attributes=True,
# `Model.model_validate(ctx.http_session)`) ; AliasPath / AliasChoices aussi.
_PYDANTIC_FIELD_FUNCS = frozenset({"pydantic.Field", "pydantic.fields.Field",
                                   "pydantic.fields.FieldInfo", "pydantic.FieldInfo"})
_PYDANTIC_ALIAS_KWARGS = frozenset({"alias", "validation_alias", "serialization_alias"})
_PYDANTIC_ALIAS_CLASSES = frozenset({
    "pydantic.AliasPath", "pydantic.AliasChoices",
    "pydantic.aliases.AliasPath", "pydantic.aliases.AliasChoices",
})
_PYDANTIC_ALIAS_GENERATORS = frozenset({"pydantic.AliasGenerator", "pydantic.aliases.AliasGenerator"})

# operator.attrgetter / methodcaller : getattr deguise. Noms d'attributs
# (feuilles) assez specifiques pour etre refuses meme quand la cible n'est pas
# connue statiquement (les noms generiques comme "replace"/"open"/"path" ne
# sont refuses que si l'appel est applique directement a un module sensible).
_ATTRGETTER_FUNCS = frozenset({"operator.attrgetter", "operator.methodcaller"})
_DENIED_ATTR_LEAVES = frozenset({
    "system", "popen", "startfile", "fork", "forkpty", "kill", "killpg",
    "putenv", "unsetenv", "add_dll_directory", "rmtree",
    "unsafe_load", "unsafe_load_all", "UnsafeLoader", "CUnsafeLoader",
    "settrace", "setprofile", "addaudithook", "meta_path", "path_hooks",
    "modules", "eval", "exec", "compile", "__import__", "globals", "vars",
    "breakpoint", "__builtins__", "__dict__",
    "full_load", "full_load_all", "FullLoader", "CFullLoader", "remote_exec",
    "settrace_all_threads", "setprofile_all_threads",
    # appeles directement seulement (voir _CALL_ONLY_NAMES)
    "update_wrapper", "wraps", "validate_email",
})
_DENIED_ATTR_LEAF_PREFIXES = ("exec", "spawn", "posix_spawn")
# Noms d'attributs refuses sur TOUT objet (base inconnue), tout le code : la
# boucle asyncio lance une commande (`loop.subprocess_shell`) ; sqlite3
# charge une bibliotheque native (`conn.load_extension`).
_HARD_DENIED_ATTRS = frozenset({
    "subprocess_exec", "subprocess_shell", "enable_load_extension", "load_extension",
})
# Production : noms qui ouvrent une connexion hors du client du moteur, sur
# tout objet autre que self/cls ou une classe du fichier :
# `getDOMImplementation().createDOMBuilder(...).parseURI(url)` passe par
# urllib.request (xml/dom/xmlbuilder.py) ; la boucle asyncio ouvre des sockets
# (`asyncio.get_running_loop().create_connection(...)`, getaddrinfo).
_PROD_NETWORK_ATTRS = frozenset({
    "createDOMBuilder", "parseURI", "DOMBuilder", "DOMEntityResolver",
    "DOMImplementationLS", "resolveEntity",
    "create_connection", "create_datagram_endpoint", "create_server",
    "create_unix_connection", "create_unix_server", "connect_accepted_socket",
    "sock_connect", "sock_sendto", "sock_sendfile", "getaddrinfo", "getnameinfo",
    "start_tls", "connect_read_pipe", "connect_write_pipe",
    # parseur SAX obtenu pendant parseString : entites externes (urlopen)
    "setFeature",
})
# Internes de xml.sax qui menent au parseur pendant parseString et y
# rouvrent les entites externes (`locator._ref._external_ges = 1`, puis une
# entite SYSTEM : urlopen hors du client) : refuses sur tout objet autre que
# self/cls, meme si le module pose le meme nom prive sur ses propres objets.
_SAX_PRIVATE_ATTRS = frozenset({
    "_external_ges", "_external_pes", "_parsing", "_ref", "_locator", "_ent_handler",
})

# Attributs d'evasion classiques (sandbox escape). __path__ / __spec__ /
# __loader__ : le chargeur d'import (etendre __path__ importe du code de
# tests/ ou d'une archive jamais lintee).
EVASION_ATTRS = frozenset({
    "__subclasses__", "__globals__", "__builtins__", "__code__", "__bases__",
    "__base__", "__mro__", "__import__", "__loader__", "__closure__",
    "__path__", "__spec__",
    "f_globals", "f_builtins", "f_locals", "gi_frame", "tb_frame", "cr_frame",
    # objets code (`gen.gi_code.replace(co_code=...)` puis type(lambda: 0)(c, {})
    # execute du bytecode quelconque) et trace d'un cadre
    "f_code", "gi_code", "cr_code", "ag_code", "ag_frame", "f_trace",
})
# Production seulement (A022) : `print.__self__` est le module builtins
# (exec, eval, __import__ par attribut) ; `x.__init_subclass__.__self__` ou
# `__subclasshook__.__self__` la classe d'un objet du moteur ;
# `inst.m.__func__(autre)` appelle une methode sur un objet etranger.
# lint-B : une exception etroite pour `__func__` (decorateurs) se discute ici.
_PROD_EVASION_ATTRS = frozenset({
    "__self__", "__func__", "__init_subclass__", "__subclasshook__",
    "__class_getitem__",
    # type(self).mro() == __mro__ : les classes parentes (BaseModule...)
    "mro",
})
# ... sauf par super() sans argument (`super().__init_subclass__(**kw)`).
_SUPER_OK_EVASION_ATTRS = frozenset({
    "__init_subclass__", "__subclasshook__", "__class_getitem__",
})

# Noms du chargeur d'import : refuses aussi comme nom nu (`__path__.append`,
# `x = __spec__`) et dans un from-import, dans tout le code (tests compris).
_IMPORT_MACHINERY_NAMES = frozenset({"__path__", "__spec__", "__loader__"})
# Noms qui decident de la resolution des imports relatifs
# (`__package__ = "core"` puis `from . import http`) : jamais reaffectes.
_IMPORT_CONTEXT_NAMES = frozenset({"__package__", "__name__"})

# ---- Moteur : seule surface importable par le code de production
# (MODULE_SDK.md §2.6 regle 1) = `from core.sdk import <nom de __all__>`.
# Tout autre import `core.*` donne les internes du moteur ET ce qu'ils
# importent eux-memes (`from core.http import httpx`).
SDK_PUBLIC_NAMES: frozenset[str] = frozenset(_sdk.__all__)
ENGINE_PACKAGES: frozenset[str] = frozenset({"core", "cosint_loaded_modules"})
# Autres paquets de la racine du moteur (cosint/) : jamais importes par un
# module (A014). `cli` est dans sys.modules quand le moteur tourne par
# `python -m cli.cosint` : `import cli.cosint` puis `cli.cosint.main([...])`
# ecrirait hors de ctx.workdir. tests/ est refuse a part (A013). `__main__`
# (et `__mp_main__`) y est cli/cosint.py lui-meme : `import __main__` puis
# `__main__.main([...])` reviendrait au meme.
ENGINE_ROOT_PACKAGES: frozenset[str] = frozenset({"cli", "modules", "market",
                                                  "__main__", "__mp_main__"})

# ---- Contexte en lecture seule (production).
# Attributs internes refuses sur tout objet autre que self / cls / super().
_INTERNAL_DUNDERS = frozenset({
    "__dict__", "__setattr__", "__delattr__", "__getattribute__", "__init__",
})
# Refuses partout, meme sur self et par super() : la copie et la
# serialisation rendent le __dict__ VIVANT d'un objet (object.__getstate__
# depuis Python 3.11, __reduce_ex__(2)[2]...) ; le protocole des descripteurs
# ecrit un champ sans passer par __setattr__ (`Finding.field.__set__(f, x)`).
# Les DEFINIR dans un corps de classe reste permis.
_DENIED_DUNDERS = frozenset({
    "__getstate__", "__setstate__", "__reduce__", "__reduce_ex__",
    "__copy__", "__deepcopy__", "__get__", "__set__", "__delete__",
})
# Seuls attributs dunder qu'un module peut poser ou supprimer (A025), sur
# tout objet : documentation, decorateurs et chainage des exceptions
# (`err.__cause__ = exc`, `exc.__traceback__ = None` : attributs d'une
# instance de BaseException, que le moteur ne lit pas). Tout autre
# (`k.__post_init__ = f`, `type(x).__init__ = f`) modifierait une classe, du
# moteur comprise.
_DUNDER_STORE_OK = frozenset({
    "__doc__", "__name__", "__qualname__", "__module__", "__wrapped__",
    "__annotations__",
    "__cause__", "__context__", "__suppress_context__", "__traceback__", "__notes__",
})
# Seule exception : `P.__new__.__defaults__ = (...)` quand `P` est lie une
# seule fois, par `P = NamedTuple(...)` / `namedtuple(...)` (idiome d'un
# module livre : valeurs par defaut d'un namedtuple fonctionnel).
_NAMEDTUPLE_FACTORIES = frozenset({
    "typing.NamedTuple", "collections.namedtuple", "NamedTuple", "namedtuple",
})
# `type(x).__name__`, `x.__class__.__qualname__` : la classe d'un objet du
# contexte seulement nommee, jamais utilisee pour en fabriquer un autre.
_CLASS_NAME_ATTRS = frozenset({"__name__", "__qualname__", "__module__"})
_TYPE_COMPARE_OPS = (ast.Is, ast.IsNot, ast.Eq, ast.NotEq, ast.In, ast.NotIn)
# API publique des namedtuple, malgre le souligne.
_PUBLIC_UNDERSCORE_ATTRS = frozenset({
    "_replace", "_asdict", "_fields", "_field_defaults", "_make",
})
_OWNER_NAMES = frozenset({"self", "cls"})
# `__dict__` reste refuse (super().__dict__ n'existe pas) : quoi faire a la place.
_DICT_HINT = (" — pour une cached_property, `del self.<nom>` ; pour exporter les "
              "champs, dataclasses.asdict() ou une methode to_dict() explicite")
# Noms « sunder » d'un membre d'Enum que tout code lit (`m._value_`,
# `getattr(m, "_name_")`) : permis en lecture sur un objet qui n'est ni
# importe ni atteint depuis ctx.
_ENUM_MEMBER_SUNDERS = frozenset({"_value_", "_name_"})
# Noms prives jamais reserves, meme si une classe du moteur les reprend un
# jour : ils refuseraient le `self._lock` ou le `self._parse` d'un module
# honnete (1 et 6 modules livres). Un verrou ou une fonction pure d'analyse
# n'ouvrent rien au module (au pire un blocage, que du code de module peut
# deja provoquer). Liste courte a dessein : tout autre nom prive ajoute a
# ScopedHttpClient, RobotsCache, TokenBucket, PerHostBuckets, ScopedResponse
# ou Context est reserve automatiquement ; tests/test_linter.py verifie que
# chaque nom prive de ces classes est reserve OU dans cette liste.
ENGINE_GENERIC_PRIVATE_ATTRS: frozenset[str] = frozenset({"_lock", "_parse"})
# Prefixe reserve : tout attribut qui commence par lui est un interne du
# moteur, refuse partout, meme sur self (et comme argument nomme). Tous les
# noms prives de ScopedHttpClient, RobotsCache, TokenBucket, PerHostBuckets
# et ScopedResponse le portent (vague 5) : les noms courants qu'ils avaient
# avant (`_client`, `_lock`, `_tokens`, `_rate`, `_send`, `_event`...) sont
# de nouveau libres sur l'objet du module, sauf ceux que Context garde.
ENGINE_RESERVED_PREFIX = "_cosint_"
# Chaine constante qui contient un nom reserve (`hasattr(o, "_cosint_x")`,
# `f(**{"_cosint_x": 1})`, `"{0._cosint_client}".format(o)`, __slots__).
_RESERVED_STRING_RE = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(ENGINE_RESERVED_PREFIX))
# Internes reserves meme si la lecture des classes echoue a l'import (un nom
# retire du moteur ne coute ici qu'un faux positif). Les noms `_cosint_*`
# sont de toute facon couverts par ENGINE_RESERVED_PREFIX.
_ENGINE_PRIVATE_FIXED: frozenset[str] = frozenset({
    # ScopedHttpClient (core/http.py)
    "_cosint_WRAPPABLE", "_cosint_canonical_url", "_cosint_check_path",
    "_cosint_check_resolution", "_cosint_check_scope", "_cosint_client",
    "_cosint_fetch_robots", "_cosint_frozen", "_cosint_gate", "_cosint_get",
    "_cosint_head", "_cosint_location_url", "_cosint_off_scope_host", "_cosint_post",
    "_cosint_rate", "_cosint_request_capped", "_cosint_resolve_lock",
    "_cosint_resolved_ok", "_cosint_resolver", "_cosint_respect_robots", "_cosint_robots",
    "_cosint_robots_fail_open", "_cosint_robots_failopen", "_cosint_robots_unfetched",
    "_cosint_send", "_cosint_stats_lock", "_cosint_ua", "_cosint_wrap_get",
    "_cosint_wrap_head", "_cosint_wrap_post",
    # RobotsCache (core/http.py)
    "_cosint_robots_entries", "_cosint_robots_fresh", "_cosint_robots_load",
    "_cosint_robots_lock", "_cosint_robots_origin_locks", "_cosint_robots_ttl_s",
    # TokenBucket, PerHostBuckets (core/http.py) : le debit par hote
    "_cosint_capacity", "_cosint_event", "_cosint_last", "_cosint_lock", "_cosint_refill",
    "_cosint_tokens", "_cosint_burst", "_cosint_by_host",
    # Context (core/module_base.py) : noms sans prefixe, toujours reserves
    "_blocked", "_slug", "_version", "_pii_classes", "_pii_value_validators",
    "_emit_sink", "_alive", "_config_schema", "_on_pii_drop", "_sealed",
    "_WRITABLE_AFTER_INIT", "_gate_sink", "_expired_logged",
})
# ENGINE_PRIVATE_ATTRS est calcule plus bas (apres _is_private).
# Attributs publics jamais ecrits par un module : la liste d'hotes du client,
# meme sur self (meme raison) ; les champs du contexte, sur tout autre objet.
ENGINE_PUBLIC_ATTRS: frozenset[str] = frozenset({"allowed_hosts", "egress_hosts"})
CTX_FIELD_ATTRS: frozenset[str] = frozenset({
    "http_session", "rate_bucket", "audit_log", "cancel_token",
})
# Hooks de BaseModule : position du parametre qui recoit le contexte.
_CTX_HOOK_POSITIONS: dict[str, int] = {
    "bind": 1, "setup": 1, "probe": 1, "teardown": 1, "selftest": 1,
    "run": 2, "on_blocked": 2,
}
# Annotation qui designe le contexte ou un objet qu'il porte.
_CTX_TYPE_NAMES = frozenset({
    "Context", "ProbeContext", "ScopedHttpClient", "RateBucket", "NamespacedCache",
})
# Appels qui rendent l'objet recu (ou sa classe, ou une copie superficielle) :
# le resultat reste « atteint depuis ctx ». copy.deepcopy() n'en est pas : il
# rend un objet neuf (les objets du moteur refusent d'etre copies).
_CTX_PASSTHROUGH_CALLS = frozenset({
    "type", "getattr", "copy.copy", "copy.replace", "dataclasses.replace",
})
_CTX_REPLACE_CALLS = frozenset({"copy.replace", "dataclasses.replace"})
# Designent le contexte quelle que soit la portee (convention du SDK).
_CTX_ANY_NAMES = frozenset({"ctx"})
_CTX_ANY_PATHS = frozenset({"self._ctx"})
# Methodes qui rangent une valeur dans un conteneur : `l.append(ctx.x)` fait
# de `l` un porteur (ses elements sont atteints, lui ne l'est pas).
_CONTAINER_FILLERS = frozenset({
    "append", "appendleft", "insert", "add", "extend", "update", "setdefault",
})
# Copies et vues d'un porteur : encore un porteur (`list(h)`, `h.values()`).
_HOLDER_COPY_CALLS = frozenset({
    "copy.copy", "list", "tuple", "set", "frozenset", "dict", "sorted", "reversed",
    "iter", "enumerate", "zip", "filter", "collections.deque", "collections.OrderedDict",
    "collections.ChainMap", "itertools.chain", "itertools.islice",
})
_HOLDER_VIEW_METHODS = frozenset({"copy", "values", "items", "__iter__", "__reversed__"})
# Element d'un porteur : atteint (`h.get("s")`, `h.pop()`, `next(iter(h))`).
_HOLDER_ITEM_METHODS = frozenset({
    "get", "pop", "popitem", "popleft", "setdefault", "__getitem__",
})
_HOLDER_ITEM_CALLS = frozenset({"next", "min", "max"})

# ---- Introspection : interdite dans tout code de production (inspect.
# getattr_static / getmembers, gc.get_objects / get_referents atteignent les
# internes du moteur sans attribut visible). Toleree sous tests/.
# Meme regle pour les modules qui importent ou executent du code donne en
# CHAINE (invisible pour l'analyse) : `mock.patch("core.engine.pii_field",
# f)`, `logging.config.dictConfig({"()": "importlib.import_module"})`,
# `pydoc.locate("core.engine")`, `timeit.timeit("...")`, `pdb.run("...")`,
# `copyreg._reduce_ex(ctx, 1)`, `concurrent.interpreters` (exec d'une
# chaine), Tcl `exec` (tkinter), pip (ensurepip, venv).
PROD_DENY_IMPORTS: frozenset[str] = frozenset({
    "inspect", "gc",
    "unittest", "pydoc", "logging.config", "cProfile", "profile", "pstats",
    "_lsprof", "pdb", "bdb", "trace", "doctest", "copyreg", "_string", "annotationlib",
    "concurrent.interpreters", "concurrent.futures.interpreter", "_interpreters",
    "_interpqueues", "_interpchannels", "_xxsubinterpreters", "_xxinterpchannels",
    "tkinter", "_tkinter", "turtle", "turtledemo", "idlelib", "ensurepip", "venv",
    "test", "_testcapi", "_testinternalcapi", "_testlimitedcapi", "pydantic.v1",
    # installe et execute du code (et telecharge des paquets)
    "pip",
    # rlcompleter : `from rlcompleter import __main__`, et Completer().complete()
    # pose `namespace = __main__.__dict__` : cli/cosint.py et sa fonction main
    # quand le moteur tourne par `python -m cli.cosint`.
    "rlcompleter",
})
# Production : noms (classes, fonctions) qui evaluent une chaine comme du code
# ou l'importent (`string.Formatter().get_field("0._client", ...)` est un
# getattr par chaine ; get_type_hints / ForwardRef evaluent une annotation ;
# pydantic.ImportString importe un module), ou qui fabriquent du code
# (types.CodeType / FunctionType). A020.
PROD_DENY_NAMES: frozenset[str] = frozenset({
    "string.Formatter",
    "typing.get_type_hints", "typing.ForwardRef", "typing.evaluate_forward_ref",
    "typing_extensions.get_type_hints", "typing_extensions.ForwardRef",
    "typing_extensions.evaluate_forward_ref",
    "types.CodeType", "types.FunctionType", "types.LambdaType",
    "pydantic.ImportString", "pydantic.types.ImportString",
    # timeit execute une chaine (`timeit.timeit("...")`) ; default_timer
    # (time.perf_counter) reste permis comme horloge.
    "timeit.timeit", "timeit.repeat", "timeit.Timer", "timeit.main",
})
# Chaines lues comme des types (annotations, `Optional["X"]`...) : un
# evaluateur les passe a eval() ; sans appel ni lambda elles n'executent rien.
_CODE_NODES = (ast.Call, ast.Lambda, ast.NamedExpr, ast.ListComp, ast.SetComp,
               ast.DictComp, ast.GeneratorExp, ast.Await, ast.Yield, ast.YieldFrom)
_BUILTIN_GENERICS = frozenset({"list", "dict", "set", "frozenset", "tuple", "type"})
_TYPING_MODULES = frozenset({"typing", "typing_extensions"})
# Fabriques de typing dont le 1er argument est un nom ou une valeur, pas un type.
_TYPING_NAMED_FACTORIES = frozenset({
    "TypeVar", "NewType", "NamedTuple", "TypedDict", "ParamSpec", "TypeVarTuple",
    "TypeAliasType", "assert_type",
})

# ---- SOFT_DENY : interdit dans tout code de production, quel que soit le
# manifeste. Tolere seulement sous tests/.
SOFT_DENY_IMPORTS: frozenset[str] = frozenset({
    # HTTP / network direct (un module doit passer par ctx.http_session)
    "requests", "httpx", "aiohttp", "pycurl", "urllib3",
    "http.client", "urllib.request", "urllib.urlopen", "ftplib", "smtplib",
    "telnetlib", "poplib", "imaplib", "xmlrpc", "nntplib",
    "http.server", "socketserver", "wsgiref.simple_server",
    "socket", "ssl", "_socket", "_ssl", "_overlapped", "asyncore", "asynchat", "smtpd",
    "asyncio.streams",
    "asyncio.open_connection", "asyncio.start_server",
    "asyncio.open_unix_connection", "asyncio.start_unix_server",
    # sorties reseau d'apparence anodine (verifiees : urlopen ou socket)
    "urllib.robotparser",   # RobotFileParser.read()
    # gestionnaires de journal reseau (QueueHandler, RotatingFileHandler...
    # restent permis)
    "logging.handlers.HTTPHandler", "logging.handlers.SocketHandler",
    "logging.handlers.DatagramHandler", "logging.handlers.SysLogHandler",
    "logging.handlers.SMTPHandler",
    # xml.sax : seules les entrees qui ouvrent une URL (parse(url),
    # make_parser().setFeature(entites externes), prepare_input_source) ;
    # default_parser_list nomme les modules que make_parser importe.
    # parseString d'une chaine locale, ContentHandler, saxutils.escape /
    # quoteattr / unescape / XMLGenerator restent permis.
    "xml.sax.parse", "xml.sax.make_parser", "xml.sax.default_parser_list",
    "xml.sax.expatreader", "xml.sax.xmlreader", "xml.sax.saxutils.prepare_input_source",
    "xml.sax.saxutils.XMLFilterBase",
    "xml.dom.pulldom",      # es.parser.setFeature(entites externes)
    "xml.dom.xmlbuilder",   # DOMBuilder.parseURI(url)
    # Paquets tiers du verrou (requirements.lock.txt) qui ouvrent des
    # connexions : transport de httpx et ses dependances ; parties reseau de
    # dnspython (les messages, noms et rdata restent permis) ; verification
    # DNS d'email_validator (validate_email : voir _EMAIL_VALIDATE).
    "httpcore", "h11", "h2", "anyio",
    "dns.query", "dns.asyncquery", "dns.resolver", "dns.asyncresolver", "dns.nameserver",
    "dns.asyncbackend", "dns._asyncbackend", "dns._asyncio_backend", "dns._trio_backend",
    "dns._ddr", "dns.quic", "dns.e164.query",
    "email_validator.deliverability", "email_validator.caching_resolver",
    "email_validator.__main__",
    # Anti-bot / stealth frameworks
    "curl_cffi", "tls_client",
    "nodriver", "selenium", "undetected_chromedriver",
    "playwright", "playwright.sync_api", "playwright.async_api",
    "mitmproxy", "scapy",
    # Project-local stealth helpers
    "stealth", "tempmail",
    # Captcha solvers
    "twocaptcha", "anticaptcha", "python3_anticaptcha",
})

# Dossiers de tests : SOFT relaxe (mocks reseau), HARD maintenu.
TEST_DIRS: frozenset[str] = frozenset({"tests"})
# Paquets que le code de production n'a pas le droit d'importer.
NON_PROD_PACKAGES: frozenset[str] = frozenset({"tests", "fixtures", "cassettes"})

FORBIDDEN_FS_PREFIXES: tuple[str, ...] = (
    "/etc", "/root", "/proc/self/environ",
    "~/.ssh", "~/.aws",
    "~/.config/universal-lookup/trusted_publishers.toml",
)

def _sensitive_prefixes() -> frozenset[str]:
    """Modules (et sous-modules) dont au moins un attribut est interdit :
    os, sys, shutil, yaml, asyncio, urllib, http, concurrent.futures..."""
    out: set[str] = set()
    for name in (*HARD_DENY_CALLS, *HARD_DENY_IMPORTS, *SOFT_DENY_IMPORTS,
                 *HARD_DENY_CALL_PREFIXES, *PROD_DENY_IMPORTS, *PROD_DENY_NAMES):
        parts = name.split(".")
        for i in range(1, len(parts)):
            out.add(".".join(parts[:i]))
    return frozenset(out)


# Une reference NUE a l'un de ces modules (`o = os`, `f(os)`, `[os][0]`,
# `def f(o=os)`, `self.o = os`) le rend invisible pour la suite de l'analyse :
# seule la forme `module.attribut` est acceptee dans le code de production.
_BARE_SENSITIVE_MODULES: frozenset[str] = _sensitive_prefixes()

# Noms de modules sensibles qu'un autre module peut reexporter comme simple
# attribut (`from logging import os`, `logging.os.system`, `from core.http
# import httpx`) : un tel nom designe ce module, pas un attribut quelconque.
_REEXPORT_MODULE_NAMES: frozenset[str] = frozenset(
    n.split(".", 1)[0] for n in (*HARD_DENY_IMPORTS, *SOFT_DENY_IMPORTS, *PROD_DENY_IMPORTS)
) | frozenset(n for n in _BARE_SENSITIVE_MODULES if "." not in n)


def _module_like(parts: Iterable[str]) -> bool:
    """Chemin pointe qui ressemble a un chemin de modules (aucun segment en
    CapWords) : `logging.handlers` oui, `urllib.error.HTTPError` non — sinon
    `HTTPError.code` passerait pour le module `code`."""
    return all(p and not p[0].isupper() for p in parts)


def _is_private(attr: str) -> bool:
    """`_x` / `__x` (nom prive), mais ni `__x__` (dunder), ni `_x_` (nom
    « sunder » des Enum : `_value_`, `_missing_`...), ni l'API publique des
    namedtuple (`_replace`, `_asdict`...)."""
    if not attr.startswith("_") or attr in _PUBLIC_UNDERSCORE_ATTRS:
        return False
    if _is_sunder(attr):
        return False
    return not (attr.startswith("__") and attr.endswith("__") and len(attr) > 4)


def _is_sunder(attr: str) -> bool:
    """`_x_` : nom « sunder » des Enum (`_value_`, `_missing_`,
    `_member_map_`...). Libre sur self/cls et les classes du fichier, refuse
    comme un nom prive sur tout autre objet (Enum importee comprise)."""
    return (len(attr) > 2 and attr.startswith("_") and attr.endswith("_")
            and not attr.startswith("__") and not attr.endswith("__"))


def _is_dunder(attr: str) -> bool:
    return len(attr) > 4 and attr.startswith("__") and attr.endswith("__")


def _source_private_names(klass: type,
                          keep: Callable[[str], bool] | None = None) -> set[str]:
    """Noms prives (ou retenus par `keep`) que les methodes de `klass`
    lisent ou posent sur leur premier parametre (`self._x`,
    `object.__setattr__(self, "_x", v)`), lus dans la source : les attributs
    d'instance, que dir() ne voit pas."""
    keep = keep or _is_private
    try:
        path = pathlib.Path(sys.modules[klass.__module__].__file__ or "")
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except Exception:  # source introuvable ou illisible : dir() seul
        return set()
    out: set[str] = set()
    for node in tree.body:
        if not (isinstance(node, ast.ClassDef) and node.name == klass.__name__):
            continue
        for fn in node.body:
            if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            pos = [*fn.args.posonlyargs, *fn.args.args]
            if not pos:
                continue
            first = pos[0].arg
            for n in ast.walk(fn):
                if (isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                        and n.value.id == first and keep(n.attr)):
                    out.add(n.attr)
                elif (isinstance(n, ast.Call) and len(n.args) >= 2
                      and isinstance(n.args[0], ast.Name) and n.args[0].id == first
                      and isinstance(n.args[1], ast.Constant)
                      and isinstance(n.args[1].value, str)
                      and keep(n.args[1].value)):
                    out.add(n.args[1].value)
    return out


def _engine_private_names() -> frozenset[str]:
    """Noms prives (de classe et d'instance) de ScopedHttpClient, RobotsCache,
    TokenBucket, PerHostBuckets, ScopedResponse (core/http.py) et Context :
    dir() de la classe, champs de dataclass et attributs poses par les
    methodes de la classe et de ses bases du moteur."""
    classes: list[type] = [_sdk.Context]
    try:
        from core import http as _http
        classes += [_http.ScopedHttpClient, _http.RobotsCache]
        classes += [getattr(_http, n) for n in ("TokenBucket", "PerHostBuckets",
                                                 "ScopedResponse")
                    if isinstance(getattr(_http, n, None), type)]
    except Exception:  # moteur partiel : la liste fixe couvre le client
        pass
    out: set[str] = set()
    for cls in classes:
        out |= {n for n in dir(cls) if _is_private(n)}
        if dataclasses.is_dataclass(cls):
            out |= {f.name for f in dataclasses.fields(cls) if _is_private(f.name)}
        for klass in cls.__mro__:
            if klass.__module__.split(".", 1)[0] == "core":
                out |= _source_private_names(klass)
    return frozenset(out)


# Internes des objets du moteur qui portent la politique reseau et les gates
# (User-Agent, robots.txt, anti-SSRF, debit, champs PII, puits des
# resultats) : refuses meme sur self, car une methode appelee non liee
# (`Klass.m(ctx.http_session)`) ferait de self un objet du moteur. Lus a
# l'import : un nom prive ajoute a ces classes est reserve sans toucher au
# linter (sauf s'il est dans ENGINE_GENERIC_PRIVATE_ATTRS).
ENGINE_PRIVATE_ATTRS: frozenset[str] = (
    (_ENGINE_PRIVATE_FIXED | _engine_private_names()) - ENGINE_GENERIC_PRIVATE_ATTRS
)


def _engine_public_names() -> frozenset[str]:
    """Noms publics (methodes, champs, attributs d'instance) des objets que
    le moteur confie a un module : contexte, client HTTP, robots, debit."""
    classes: list[type] = [_sdk.Context, _sdk.ProbeContext]
    try:
        from core import http as _http
        classes += [_http.ScopedHttpClient, _http.RobotsCache, _http.TokenBucket,
                    _http.PerHostBuckets]
    except Exception:
        pass

    def public(n: str) -> bool:
        return not n.startswith("_")

    out: set[str] = set(ENGINE_PUBLIC_ATTRS | CTX_FIELD_ATTRS)
    for cls in classes:
        out |= {n for n in dir(cls) if public(n)}
        if dataclasses.is_dataclass(cls):
            out |= {f.name for f in dataclasses.fields(cls) if public(f.name)}
        for klass in cls.__mro__:
            if klass.__module__.split(".", 1)[0] == "core":
                out |= _source_private_names(klass, public)
    return frozenset(out)


# Champs du contexte PROPRES au module : Engine._build_context cree un
# Context par module (sa config, son cache, son logger, son horloge ; le
# traducteur partage n'est que reference). Les remplacer ne change que la vue
# du module sur lui-meme : permis a object.__setattr__ (dataclass gelee avec
# un champ `config`). `allowed` (RobotsCache, partage par tout le run) reste
# refuse.
ENGINE_GENERIC_PUBLIC_ATTRS: frozenset[str] = frozenset({
    "config", "cache", "logger", "now", "translate",
})
# `object.__setattr__(self, nom, v)` passe outre le garde __setattr__ des
# objets du moteur : appelee non liee (`K.m(ctx)`), la methode ecrirait
# `ctx.http_session` ou `requests_sent` sans controle. Ces noms y sont donc
# refuses (en plus des internes du moteur), meme sur self.
ENGINE_OBJECT_PUBLIC_ATTRS: frozenset[str] = (
    _engine_public_names() - ENGINE_GENERIC_PUBLIC_ATTRS
)


def _mentions_ctx_type(annotation: ast.AST | None,
                       local_types: frozenset[str] = frozenset()) -> bool:
    """Annotation qui EST Context, ScopedHttpClient... (`"Context"`,
    `Optional[Context]`, `sdk.Context | None`), pas une annotation qui le cite
    seulement (`Callable[["Context"], None]`). `local_types` : noms nus que le
    fichier lie lui-meme (`class RateBucket:`), qui ne designent pas le moteur."""
    node = annotation
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        try:
            node = ast.parse(node.value, mode="eval").body
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            return False
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return (_mentions_ctx_type(node.left, local_types)
                or _mentions_ctx_type(node.right, local_types))
    if (isinstance(node, ast.Subscript) and isinstance(node.value, (ast.Name, ast.Attribute))
            and (node.value.id if isinstance(node.value, ast.Name)
                 else node.value.attr) == "Optional"):
        return _mentions_ctx_type(node.slice, local_types)
    if isinstance(node, ast.Name):
        return node.id in _CTX_TYPE_NAMES and node.id not in local_types
    if isinstance(node, ast.Attribute):
        return node.attr in _CTX_TYPE_NAMES
    return False

# Chaine de mode d'ouverture ("w", "rb", "a+"...) passee a <objet>.open(...).
_OPEN_MODE_RE = re.compile(r"^[rwaxbt+]{1,4}$")

# PEP 263 : declaration d'encodage sur la ligne 1 ou 2 (regex de la PEP,
# appliquee aux octets comme le fait Python). Seul utf-8 est admis.
_CODING_RE = re.compile(rb"^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)")
_LINE_SPLIT_RE = re.compile(rb"\r\n|\r|\n")
# Ligne 1 sans code (vide, blancs, commentaire) : Python lit alors la ligne 2.
_COMMENT_ONLY_RE = re.compile(rb"^[ \t\f]*(#.*)?$")

ENV_ALLOWLIST_RE = re.compile(r"^(UNIVERSAL_LOOKUP|COSINT)_[A-Z0-9_]+$")
# Methodes qui modifient l'environnement du processus (partage par tous les
# modules) : `os.environ.update(...)`, `e = os.environ; e.setdefault(...)`.
_ENVIRON_MUTATORS = frozenset({
    "setdefault", "update", "pop", "popitem", "clear", "__setitem__", "__delitem__",
    "__ior__", "putenv", "unsetenv",
})
# os.environ pris comme valeur nue : refuse comme un module sensible nu (le
# passer a une aide, operator.setitem, ChainMap, type(os.environ)...).
_ENVIRON_OBJECTS = frozenset({"os.environ", "os.environb"})
# Builtins qui copient ou lisent seulement os.environ passe en argument unique.
_ENVIRON_COPY_BUILTINS = ("dict", "len", "sorted", "list", "set", "frozenset", "tuple",
                          "iter", "str", "repr", "bool", "enumerate")


# Modules poses comme attribut d'un autre sans etre un fichier de son paquet
# (os.path est posixpath / ntpath).
_MODULE_ATTR_ALIASES = frozenset({"os.path"})


@functools.lru_cache(maxsize=2048)
def _module_spec(dotted: str) -> importlib.machinery.ModuleSpec | None:
    """Spec d'un fichier ou d'un paquet que PathFinder trouve le long du
    chemin, comme le ferait l'import, sans rien importer ni executer."""
    parts = dotted.split(".")
    if not all(p.isidentifier() for p in parts):
        return None
    try:
        spec = importlib.machinery.PathFinder.find_spec(parts[0])
        for i in range(1, len(parts)):
            locations = spec.submodule_search_locations if spec is not None else None
            if not locations:
                return None
            spec = importlib.machinery.PathFinder.find_spec(".".join(parts[:i + 1]),
                                                            list(locations))
    except (ImportError, ValueError, OSError):
        return None
    return spec


@functools.lru_cache(maxsize=2048)
def _is_module_path(dotted: str) -> bool:
    """Nom pointe qui designe un module, sans rien importer ni executer : un
    fichier ou un paquet que PathFinder trouve le long du chemin, comme le
    ferait l'import (`json.decoder`, `xml.etree.ElementTree`), ou os.path.
    Un attribut quelconque (`json.dumps`) n'en est pas un."""
    if dotted in _MODULE_ATTR_ALIASES:
        return True
    return _module_spec(dotted) is not None


# Source d'un module installe lue pour ses imports (voir _module_bindings).
_MODULE_SOURCE_MAX_BYTES = 4_000_000


@functools.lru_cache(maxsize=1024)
def _module_bindings(dotted: str, depth: int = 0) -> dict[str, str]:
    """Noms qu'un module de la bibliotheque standard ou d'un paquet installe
    lie, a son niveau, a un AUTRE module : `import time` dans logging donne
    {"time": "time"}, `import urllib.parse` dans http.cookiejar {"urllib":
    "urllib"}, `import threading as _threading` {"_threading": "threading"},
    `from . import x` (fichier du paquet), `from p import *` (au plus deux
    niveaux). Lus dans la source par ast, sans rien importer ni executer ;
    vide pour un module natif (time, math). Les branches if / try comptent
    toutes, les corps de fonctions et de classes non (sur-ensemble prudent)."""
    spec = _module_spec(dotted)
    origin = getattr(spec, "origin", None) if spec is not None else None
    if not origin or not str(origin).endswith(".py"):
        return {}
    path = pathlib.Path(origin)
    try:
        if path.stat().st_size > _MODULE_SOURCE_MAX_BYTES:
            return {}
        tree = ast.parse(path.read_bytes())
    except (OSError, SyntaxError, ValueError, RecursionError, MemoryError):
        return {}
    package = dotted if spec.submodule_search_locations else dotted.rpartition(".")[0]
    out: dict[str, str] = {}
    todo: list[ast.AST] = list(reversed(tree.body))
    while todo:
        n = todo.pop()
        if isinstance(n, ast.Import):
            for a in n.names:
                head = a.name.split(".", 1)[0]
                out[a.asname or head] = a.name if a.asname else head
        elif isinstance(n, ast.ImportFrom):
            base = n.module or ""
            if n.level:
                pkg = package.split(".") if package else []
                if n.level - 1 > len(pkg):
                    continue
                anchor = ".".join(pkg[:len(pkg) - (n.level - 1)])
                base = ".".join(p for p in (anchor, base) if p)
            for a in n.names:
                if not base:
                    continue
                if a.name == "*":
                    if depth < 2:
                        out.update((k, v) for k, v in _module_bindings(base, depth + 1).items()
                                   if not k.startswith("_"))
                elif _is_module_path(f"{base}.{a.name}"):
                    out[a.asname or a.name] = f"{base}.{a.name}"
        elif (isinstance(n, ast.Assign) and len(n.targets) == 1
              and isinstance(n.targets[0], ast.Name)):
            head, _, rest = (_dotted_name(n.value) or "").partition(".")
            if head in out and (not rest or _is_module_path(f"{out[head]}.{rest}")):
                out[n.targets[0].id] = f"{out[head]}.{rest}" if rest else out[head]
        if not isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            todo.extend(reversed([c for c in ast.iter_child_nodes(n)
                                  if isinstance(c, (ast.stmt, ast.excepthandler))]))
    return out


@functools.lru_cache(maxsize=4096)
def _module_target(dotted: str) -> str | None:
    """Module que designe un nom pointe partant d'un module : le module lui-
    meme, un sous-module (`json.decoder`), os.path, ou un module qu'un module
    importe lie a son niveau (`logging.time` = time, `http.cookiejar.urllib.
    parse` = urllib.parse, `logging.handlers.queue` = queue, `from logging
    import time`). Lu par PathFinder et dans les sources (_module_bindings),
    sans rien importer ni executer. None pour un attribut quelconque
    (`json.dumps`, `logging.INFO`, `time.time`)."""
    if dotted in _MODULE_ATTR_ALIASES:
        return dotted
    parts = dotted.split(".")
    if not all(p.isidentifier() for p in parts):
        return None
    cur = parts[0]
    if _module_spec(cur) is None and cur not in sys.builtin_module_names:
        return None
    for p in parts[1:]:
        nxt = f"{cur}.{p}"
        if nxt in _MODULE_ATTR_ALIASES or _module_spec(nxt) is not None:
            cur = nxt
            continue
        bound = _module_bindings(cur).get(p)
        if bound is None:
            return None
        cur = bound
    return cur


def _environ_name(resolved: str | None) -> str | None:
    """`os.environ` / `os.environb` designe par un nom resolu, directement ou
    par une chaine qui traverse un module importe (`logging.os.environ`)."""
    if not resolved or resolved.startswith(("?", ".")):
        return None
    if resolved in _ENVIRON_OBJECTS:
        return resolved
    tail = ".".join(resolved.split(".")[-2:])
    return tail if tail in _ENVIRON_OBJECTS else None

# Recherche LINEAIRE : un `+` avant un separateur, essaye a chaque position
# d'une longue suite de caracteres permis, relisait toute la suite a chaque
# fois (quadratique : 400 Ko de "g." dans un module admis = 150 s). La
# recherche ne demarre qu'au DEBUT d'une suite (lookbehind) : une adresse ou
# un JWT commence apres un caractere qui n'en fait pas partie.
PII_PATTERNS: dict[str, re.Pattern[str]] = {
    "email": re.compile(r"(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}"),
    "phone_fr": re.compile(r"(?:\+33|0)[1-9](?:[\s.\-]?\d{2}){4}"),
    "credit_card": re.compile(r"\b(?:\d[ \-]?){13,19}\b"),
    "iban": re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b"),
    "ipv4": re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
    "jwt": re.compile(
        r"(?<![A-Za-z0-9_\-])eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}"
    ),
    "hex_key": re.compile(r"\b[A-Fa-f0-9]{32,}\b"),
}

# Fichiers sources importables par CPython (Windows : .pyw inclus).
SOURCE_SUFFIXES: frozenset[str] = frozenset({".py", ".pyw"})
# Binaires importables / executables : refuses dans un dossier module.
BINARY_SUFFIXES: frozenset[str] = frozenset({".pyd", ".so", ".dll", ".dylib", ".exe"})
BYTECODE_SUFFIXES: frozenset[str] = frozenset({".pyc", ".pyo"})
# Dossiers dont le contenu n'est ni linte ni hache (hors data/). Une source
# Python qui s'y trouve est refusee (A092) : `__pycache__` est importable
# (`import __pycache__.x`) des que le dossier du module est sur sys.path.
_SKIP_DIRS: frozenset[str] = frozenset({"__pycache__", ".git", ".pytest_cache"})


# ================================================================== REPORT

# Codes non bloquants (severity "warning").
WARNING_CODES: frozenset[str] = frozenset({
    "S000",  # detect-secrets absent
    "W010",  # trust_tier declare ramene a local (registry)
    "W020",  # signature declaree mais non verifiable
})

# Plafonds du rapport : un fichier de 60 000 lignes interdites ne doit ni
# prendre des minutes ni produire des Mo de sortie (la CLI et l'application
# ont un delai et un plafond). Au-dela, un resume par fichier compte le reste
# et garde le code le plus grave : le verdict ne change pas.
MAX_ISSUES_PER_FILE = 200
MAX_MESSAGE_LEN = 500
# Plafond global (tous fichiers) : 300 fichiers de 200 refus donnaient 16 Mo
# de JSON. Au-dela, un seul resume global, qui garde le code le plus grave.
MAX_ISSUES_TOTAL = 2000
# Gravite des codes d'erreur, du plus grave au moins grave (cf. _exit_code).
_CODE_RANK = "LFAPS"


def _gravity(code: str) -> tuple[int, int]:
    """Cle de tri : plus petite = plus grave (erreur avant avertissement)."""
    warning = code in WARNING_CODES or code.startswith("W")
    rank = _CODE_RANK.find(code[:1])
    return (1 if warning else 0, rank if rank >= 0 else len(_CODE_RANK))


@dataclass
class LintIssue:
    code: str
    path: str
    line: int
    col: int
    message: str

    @property
    def severity(self) -> str:
        return "warning" if self.code in WARNING_CODES or self.code.startswith("W") else "error"

    def as_dict(self) -> dict:
        return {
            "code": self.code, "severity": self.severity, "path": self.path,
            "line": self.line, "col": self.col, "message": self.message,
        }

    def to_contract(self, root: pathlib.Path | None = None) -> dict:
        """Forme du contrat Electron : {code, severity, message, file?, line?}."""
        out: dict = {"code": self.code, "severity": self.severity, "message": self.message}
        if self.path:
            rel = self.path
            if root is not None:
                try:
                    rel = pathlib.Path(self.path).resolve().relative_to(root).as_posix()
                except (ValueError, OSError):
                    rel = self.path
            out["file"] = rel
        if self.line:
            out["line"] = int(self.line)
        return out


@dataclass
class LintReport:
    module_path: pathlib.Path
    issues: list[LintIssue] = field(default_factory=list)
    manifest: ModuleManifest | None = None
    py_file_hashes: dict[str, str] = field(default_factory=dict)
    # manifest.yaml et fichiers de data/ : ils decident de ce qui est demande
    # au reseau, donc ils entrent dans le tree hash. Champ SEPARE : le registre
    # lit py_file_hashes comme la liste des sources Python a importer.
    data_file_hashes: dict[str, str] = field(default_factory=dict)
    # Cles deja vues (dedoublonnage), compte par fichier, resume par fichier.
    _seen: set = field(default_factory=set, repr=False, compare=False)
    _per_file: dict = field(default_factory=dict, repr=False, compare=False)
    _overflow: dict = field(default_factory=dict, repr=False, compare=False)
    # Resume global (plafond MAX_ISSUES_TOTAL) et nombre de problemes caches.
    _total_summary: LintIssue | None = field(default=None, repr=False, compare=False)
    _total_hidden: int = field(default=0, repr=False, compare=False)

    @property
    def ok(self) -> bool:
        return all(i.severity == "warning" for i in self.issues)

    @property
    def errors(self) -> list[LintIssue]:
        return [i for i in self.issues if i.severity == "error"]

    def add(self, code: str, path: str, line: int, col: int, msg: str) -> None:
        key = (code, path, line, col)
        if key in self._seen:
            return  # dedoublonnage (chaines d'attributs)
        self._seen.add(key)
        count = self._per_file.get(path, 0) + 1
        self._per_file[path] = count
        if count > MAX_ISSUES_PER_FILE:
            self._summarize(code, path, count - MAX_ISSUES_PER_FILE)
            return
        if len(self.issues) >= MAX_ISSUES_TOTAL:
            self._summarize_total(code)
            return
        if len(msg) > MAX_MESSAGE_LEN:
            msg = msg[:MAX_MESSAGE_LEN - 3] + "..."
        self.issues.append(LintIssue(code, path, line, col, msg))

    def _summarize(self, code: str, path: str, hidden: int) -> None:
        """Resume des problemes au-dela du plafond : un seul par fichier, qui
        porte le code le plus grave des problemes caches."""
        summary = self._overflow.get(path)
        if summary is None:
            if len(self.issues) >= MAX_ISSUES_TOTAL:
                self._summarize_total(code)  # plus de place : resume global
                return
            summary = self._overflow[path] = LintIssue(code, path, 0, 0, "")
            self.issues.append(summary)
        elif _gravity(code) < _gravity(summary.code):
            summary.code = code
        summary.message = (f"{hidden} autres problemes dans ce fichier, non affiches "
                           f"(plafond de {MAX_ISSUES_PER_FILE} par fichier)")

    def _summarize_total(self, code: str) -> None:
        """Resume global au-dela de MAX_ISSUES_TOTAL problemes : un seul pour
        tout le module, qui porte le code le plus grave des problemes caches
        (le verdict et le code de sortie ne changent pas)."""
        self._total_hidden += 1
        summary = self._total_summary
        if summary is None:
            summary = self._total_summary = LintIssue(code, str(self.module_path), 0, 0, "")
            self.issues.append(summary)
        elif _gravity(code) < _gravity(summary.code):
            summary.code = code
        summary.message = (f"{self._total_hidden} autres problemes dans le module, non "
                           f"affiches (plafond de {MAX_ISSUES_TOTAL} au total)")

    def contract_issues(self) -> list[dict]:
        return [i.to_contract(self.module_path) for i in self.issues]

    def as_dict(self) -> dict:
        return {
            "module": str(self.module_path),
            "ok": self.ok,
            "issues": [i.as_dict() for i in self.issues],
            "py_file_hashes": self.py_file_hashes,
            "data_file_hashes": self.data_file_hashes,
            "trust_tier": (
                self.manifest.trust_tier.value if self.manifest else None
            ),
        }


# ========================================================= manifest phase

def _load_manifest(root: pathlib.Path, report: LintReport) -> ModuleManifest | None:
    mf_path = root / "manifest.yaml"
    if not mf_path.is_file():
        report.add("L001", str(mf_path), 0, 0, "manifest.yaml manquant")
        return None
    try:
        # Lecture bornee (alias, fusions `<<`, taille) : ManifestYamlError est
        # une yaml.YAMLError, refusee en L002 comme une erreur de syntaxe.
        raw = load_manifest_file(mf_path)
    except (yaml.YAMLError, UnicodeDecodeError, OSError) as exc:
        report.add("L002", str(mf_path), 0, 0, f"YAML invalide: {exc}")
        return None
    try:
        return ModuleManifest.model_validate(raw, strict=False)
    except ValidationError as exc:
        for err in exc.errors():
            loc = ".".join(str(p) for p in err["loc"])
            report.add("L003", str(mf_path), 0, 0,
                       f"{loc}: {err['msg']}" if loc else str(err["msg"]))
        return None


def _matches(mod: str, names: Iterable[str]) -> bool:
    return any(mod == n or mod.startswith(n + ".") for n in names)


# ========================================================= AST walker

_LOCAL_IMPORT_MAX_FILES = 8          # fichiers lus pour suivre un import relatif
_LOCAL_IMPORT_MAX_BYTES = 1_000_000
_LOCAL_IMPORT_MAX_NAMES = 5_000      # noms suivis par import relatif (cles pointees comprises)


def _local_file(root: pathlib.Path, src: pathlib.Path, level: int,
                mod: str) -> pathlib.Path | None:
    """Fichier du module vise par un import relatif (`from .aide import x`,
    `from . import aide`, `from .net import outils`), jamais hors du dossier
    du module."""
    base = src.parent
    for _ in range(max(level, 1) - 1):
        base = base.parent
    parts = mod.split(".") if mod else []
    path = base.joinpath(*parts) if mod else base
    for cand, as_file in (((path.with_name(path.name + ".py"), True),) if mod else ()) + (
            (path / "__init__.py", False),):
        try:
            if (cand.is_file() and _exact_import_path(base, parts, as_file)
                    and cand.resolve().is_relative_to(root.resolve())):
                return cand
        except (OSError, ValueError):
            continue
    return None


def _same_dir(a: pathlib.Path, b: pathlib.Path) -> bool:
    try:
        return a.resolve() == b.resolve()
    except (OSError, ValueError):
        return False


def _is_root_module(root: pathlib.Path, path: pathlib.Path) -> bool:
    """Vrai pour module.py a la racine du module : core/registry.py le charge
    comme paquet (__init__) des fichiers de la racine."""
    try:
        return path.name == "module.py" and path.parent.resolve() == root.resolve()
    except (OSError, ValueError):
        return False


def _exact_import_path(base: pathlib.Path, parts: list[str], as_file: bool) -> bool:
    """Vrai si chaque element d'un import relatif (`parts`, a partir du
    dossier `base`) figure tel quel dans son dossier, le dernier en `x.py`
    (`as_file`) ou en dossier `x/` : l'import de Python compare les noms
    exacts de la liste du dossier, alors que is_file() ignore la casse sous
    Windows (`from . import Aide` ne charge pas aide.py ; de meme pour une
    lettre grecque sigma majuscule ou minuscule)."""
    folder = base
    for i, part in enumerate(parts):
        want = part + ".py" if (as_file and i == len(parts) - 1) else part
        try:
            if want not in _folder_names(folder):
                return False
        except OSError:
            return False
        folder = folder / part
    return True


_LISTING_CACHE: dict[tuple[str, int], frozenset[str]] = {}


def _folder_names(folder: pathlib.Path) -> frozenset[str]:
    """Noms exacts d'un dossier, en cache par (chemin, date de modification
    du dossier, que change un ajout, une suppression ou un renommage) : un
    dossier de milliers d'entrees n'est pas relu a chaque import."""
    key = (str(folder), folder.stat().st_mtime_ns)
    names = _LISTING_CACHE.get(key)
    if names is None:
        if len(_LISTING_CACHE) > 4096:
            _LISTING_CACHE.clear()
        names = _LISTING_CACHE[key] = frozenset(e.name for e in folder.iterdir())
    return names


def _root_package(root: pathlib.Path, src: pathlib.Path, level: int) -> pathlib.Path | None:
    """module.py quand un import relatif sans nom de module (`from . import
    x` dans un fichier de la racine, `from .. import x` depuis un
    sous-dossier) vise la racine du module : core/registry.py charge
    module.py avec submodule_search_locations=[racine], module.py est donc le
    paquet (__init__) des fichiers de la racine, et `x` y est d'abord ce que
    module.py lie sous ce nom. None sinon."""
    base = src.parent
    for _ in range(max(level, 1) - 1):
        base = base.parent
    try:
        init = root / "module.py"
        if base.resolve() == root.resolve() and init.is_file():
            return init
    except (OSError, ValueError):
        return None
    return None


def _binds_only_file(tree: ast.Module | None, path: pathlib.Path, root: pathlib.Path,
                     name: str, target: pathlib.Path) -> bool:
    """Vrai si le fichier `path` (arbre `tree`) lie `name` seulement par
    `from . import name` (ou `from . import x as name`) au fichier `target`,
    au moins une fois, et nulle part autrement : aucune etoile, affectation,
    def, classe, `global` ni autre import de ce nom, a aucun niveau. Reconnait
    un fichier frere qui lie le sous-fichier lui-meme, sans comparer des
    liaisons qu'un cycle d'imports entre eux represente differemment selon le
    fichier d'ou on les lit."""
    if tree is None:
        return False
    try:
        want = target.resolve()
    except (OSError, ValueError):
        return False
    # Nom exact du sous-fichier : l'import de Python compare les noms tels
    # qu'ecrits sur le disque, is_file() et resolve() ignorent la casse sous
    # Windows (`from . import Aide` n'est pas aide.py).
    exact = target.parent.name if target.name == "__init__.py" else target.stem
    found = False
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for a in node.names:
                if a.name == "*":
                    return False
                if (a.asname or a.name) != name:
                    continue
                if node.level != 1 or node.module or a.name != exact:
                    return False
                got = _local_file(root, path, 1, a.name)
                try:
                    if got is None or got.resolve() != want:
                        return False
                except (OSError, ValueError):
                    return False
                found = True
        elif isinstance(node, ast.Import):
            if any((a.asname or a.name.split(".")[0]) == name for a in node.names):
                return False
        elif isinstance(node, ast.Name):
            if node.id == name and not isinstance(node.ctx, ast.Load):
                return False
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef,
                               ast.ExceptHandler, ast.MatchAs, ast.MatchStar)):
            if node.name == name:
                return False
        elif isinstance(node, ast.MatchMapping):
            if node.rest == name:
                return False
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            if name in node.names:
                return False
    return found


def _rebinds_name(tree: ast.Module, name: str) -> bool:
    """Vrai si l'arbre lie `name` autrement que par `from . import name`
    (sans `as`) : affectation, def, classe, `global`, capture, autre import
    ou etoile, a n'importe quel niveau."""
    for n in ast.walk(tree):
        if isinstance(n, ast.Name) and n.id == name and not isinstance(n.ctx, ast.Load):
            return True
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef,
                          ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) \
                and getattr(n, "name", None) == name:
            return True
        if isinstance(n, ast.MatchMapping) and n.rest == name:
            return True
        if isinstance(n, (ast.Global, ast.Nonlocal)) and name in n.names:
            return True
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            for a in n.names:
                if a.name == "*":
                    return True
                if (a.asname or a.name.split(".", 1)[0]) == name and not (
                        isinstance(n, ast.ImportFrom) and n.level == 1 and not n.module
                        and a.name == name and not a.asname):
                    return True
    return False


def _relatively_imported(root: pathlib.Path, src: pathlib.Path) -> bool:
    """Vrai si un autre fichier de production du module importe `src` par un
    import relatif (`from .module import K`, `from . import module`) ou
    absolu (`import module`, `from module import K`), ou si un fichier ne
    peut pas etre lu pour le savoir. `src` lui-meme est lu par
    son propre lint (`K._x` y est vu)."""
    try:
        target = src.resolve()
    except OSError:
        return True
    for p in _iter_module_files(root):
        parts = _rel_parts(root, p)
        if (p.suffix.lower() not in SOURCE_SUFFIXES or _skipped_dirs(parts)
                or (parts[0] in TEST_DIRS and len(parts) > 1)):
            continue
        try:
            if p.resolve() == target:
                continue
        except OSError:
            return True
        try:
            if p.stat().st_size > _LOCAL_IMPORT_MAX_BYTES:
                return True
            specs = _import_specs(p.read_bytes())
        except (OSError, SyntaxError, ValueError, RecursionError, MemoryError):
            return True
        top = root / "_.py"  # import absolu : resolu depuis la racine du module
        for relative, level, mod in specs:
            found = _local_file(root, p if relative else top, level, mod)
            if found is not None and found.resolve() == target:
                return True
    return False


_IMPORT_SPECS: dict[bytes, tuple[tuple[bool, int, str], ...]] = {}


def _import_specs(data: bytes) -> tuple[tuple[bool, int, str], ...]:
    """(relatif, niveau, module vise) de chaque import d'un source :
    `import outils.aide` -> outils puis outils.aide ; `from .a import b` ->
    .a puis .a.b. Memorise par empreinte du contenu : _relatively_imported
    relit chaque fichier du module pour chaque fichier lint (N^2 analyses
    sinon). Les erreurs d'analyse remontent a l'appelant (fail-closed)."""
    key = hashlib.sha256(data).digest()
    got = _IMPORT_SPECS.get(key)
    if got is not None:
        return got
    specs: list[tuple[bool, int, str]] = []
    for n in ast.walk(ast.parse(data)):
        if isinstance(n, ast.Import):
            specs += [(False, 1, ".".join(a.name.split(".")[:i + 1]))
                      for a in n.names for i in range(a.name.count(".") + 1)]
        elif isinstance(n, ast.ImportFrom):
            relative, level = (True, n.level) if n.level else (False, 1)
            specs += [(relative, level, mod) for mod in (
                n.module or "", *(".".join(x for x in (n.module, a.name) if x)
                                  for a in n.names if a.name != "*"))]
    if len(_IMPORT_SPECS) >= 256:
        _IMPORT_SPECS.clear()
    got = _IMPORT_SPECS[key] = tuple(specs)
    return got


def _alias_value_path(value: ast.AST) -> str | None:
    """Chemin pointe d'une valeur d'alias : `os.path`, `getattr(logging,
    "time")`, `operator.attrgetter("time")(logging)`, walrus deroule."""
    while isinstance(value, ast.NamedExpr):
        value = value.value
    if isinstance(value, ast.Call):
        func, args = value.func, value.args
        if (isinstance(func, ast.Name) and func.id == "getattr" and len(args) in (2, 3)
                and isinstance(args[1], ast.Constant) and isinstance(args[1].value, str)):
            base = _dotted_name(args[0])
            return f"{base}.{args[1].value}" if base else None
        if (isinstance(func, ast.Call) and len(func.args) == 1 and len(args) == 1
                and isinstance(func.args[0], ast.Constant) and isinstance(func.args[0].value, str)
                and (_dotted_name(func.func) or "").endswith("attrgetter")):
            base = _dotted_name(args[0])
            return f"{base}.{func.args[0].value}" if base else None
        return None
    return _dotted_name(value)


def _own_top_name(root: pathlib.Path, head: str) -> bool:
    """Vrai si `head.py`, `head.pyw` ou un dossier `head/` existe a la racine
    du module : un import absolu de `head` peut viser un fichier du module
    (son dossier est en tete de sys.path pendant son execution). Dans le
    doute (erreur de lecture), vrai."""
    if not head:
        return False
    try:
        return any(p.exists() for p in (root / f"{head}.py", root / f"{head}.pyw", root / head))
    except (OSError, ValueError):
        return True


def _provided_outside(name: str, root: pathlib.Path) -> bool:
    """Vrai si le nom de tete `name` est un module de la stdlib, ou si le
    sys.path du linter, sans le repertoire courant ni le dossier du module,
    le fournit : un import absolu de ce nom ne vise alors jamais un fichier
    du module (meme regle que core/registry.py, _provided_outside_modules ;
    dans le doute, vrai comme lui)."""
    if name in sys.stdlib_module_names:
        return True
    try:
        cwd = pathlib.Path.cwd().resolve()
        base = root.resolve()
        others = []
        for p in sys.path:
            if not isinstance(p, str) or p in ("", "."):
                continue
            rp = pathlib.Path(p).resolve()
            if rp != cwd and not rp.is_relative_to(base):
                others.append(p)
        return importlib.machinery.PathFinder.find_spec(name, others) is not None
    except Exception:
        return True


# Cles de `seen` (_import_bindings) pour les cycles d'imports relatifs :
# resultats du tour precedent de _local_bindings, et fichiers lus par une
# arete retour pendant ce tour.
_CYCLE_PREV = ("cycle", "prev")
_CYCLE_USED = ("cycle", "used")
# Valeur d'une cle pointee qui revient, par un cycle d'imports de fichiers
# entiers (`from . import b` dans a.py, `from . import a` dans b.py), a un
# fichier deja sur le chemin d'import (`b.a` vu de a) : ses cles ne sont pas
# developpees (`a.b.a.b...` sans fin) et le walker refuse tout chemin qui la
# traverse (A013). Jamais un nom pointe Python.
_CYCLE_MARK = "\x00cycle"
# Valeur d'un nom qu'un fichier importe lie a plusieurs imports, fichiers ou
# alias differents (`try: import ujson as json / except ImportError: import
# json`) : le suivi n'en garde qu'une, Python peut donner l'autre. Prefixee
# de _CYCLE_MARK : le lire depuis un autre fichier est refuse (A013) par les
# memes controles.
_MULTI_MARK = _CYCLE_MARK + ":plusieurs"
_MULTI_CAUSE = ("nom lie a plusieurs imports ou alias differents dans le fichier importe : "
                "le linter ne sait pas lequel suivre")
# Cibles d'un nom lie a plusieurs imports que _verify_conflicts relit (une
# relecture du fichier par cible) ; au-dela, le conflit est refuse.
_CONFLICT_MAX_RUNS = 8


def _local_bindings(path: pathlib.Path, root: pathlib.Path,
                    truncated: list[tuple[pathlib.Path, str]] | None = None,
                    package: bool | str = False, asts: dict | None = None) -> dict[str, str]:
    """_import_bindings avec les cycles d'imports relatifs resolus jusqu'a un
    point fixe (import sous TYPE_CHECKING du fichier principal, import
    paresseux dans une fonction) : une arete retour (fichier en cours de
    lecture) rend le resultat du tour precedent, et le calcul recommence tant
    qu'un resultat lu ainsi differe du resultat final (au plus
    _LOCAL_IMPORT_MAX_FILES + 2 tours ; chaque tour suit tout le cycle, rien
    n'est perdu). Un fichier lie en entier (`from . import a`) deja sur le
    chemin d'import n'est pas redeveloppe : sa cle porte _CYCLE_MARK, que le
    walker refuse s'il est atteint (`a.b.a`, A013). Sans point fixe, l'import
    est refuse (A013). `asts`
    garde d'un tour (et d'un appel) a l'autre les arbres deja lus, et pour
    chaque fichier ses imports et ses liaisons simples."""
    asts = {} if asts is None else asts
    prev: dict = {}
    found: list[tuple[pathlib.Path, str]] = []
    got: dict[str, str] = {}
    for _ in range(_LOCAL_IMPORT_MAX_FILES + 2):
        seen: dict = dict(asts)
        seen[_CYCLE_PREV] = prev
        seen[_CYCLE_USED] = used = set()
        trunc: list[tuple[pathlib.Path, str]] = []
        got = _import_bindings(path, root, seen, trunc, package)
        asts.update((k, v) for k, v in seen.items() if k[0] in ("ast", "big", "walk"))
        found += [t for t in trunc if t not in found]
        if all(seen.get(k) == prev.get(k, {}) for k in used):
            break
        prev = {k: v for k, v in seen.items() if isinstance(k[0], pathlib.Path) and v is not None}
    else:
        found.append((path, "cycle d'imports relatifs sans point fixe : des fichiers "
                            "s'importent l'un l'autre en entier (`from . import autre` dans "
                            "les deux sens) ; importer plutot les noms utiles (`from .autre "
                            "import f`)"))
    if truncated is not None:
        truncated += found
    return got


def _import_bindings(path: pathlib.Path, root: pathlib.Path,
                     seen: dict | None = None,
                     truncated: list[tuple[pathlib.Path, str]] | None = None,
                     package: bool | str = False) -> dict[str, str]:
    """Noms qu'un fichier du module lie a un module ou a un objet importe :
    `import os` -> {"os": "os"}, `from os import path as p` -> {"p":
    "os.path"}, `o = os`, `a = b = os`, `o: object = os`, `(o := os)`, `o =
    getattr(logging, "time")` -> {"o": ...}. Comme le suivi des alias du
    linter, insensible a la portee : un import ou un alias ecrit dans une
    fonction (`global t ; t = logging.time`) ou une classe compte aussi
    (sur-ensemble prudent : `aide.t` est ce module). Les imports relatifs de
    ce fichier sont suivis (au plus _LOCAL_IMPORT_MAX_FILES fichiers d'au
    plus _LOCAL_IMPORT_MAX_BYTES) ; un fichier laisse de cote par ces plafonds
    est ajoute a `truncated` avec la cause (l'import est alors refuse, A013).
    Un cycle d'imports relatifs est resolu par _local_bindings (point fixe) ;
    appele sans lui, il est ajoute a `truncated`. Un fichier du module que ce
    fichier lie (`from . import outil`) donne des cles pointees
    (`outil.json`) ; avec `package`, un paquet (`__init__.py`) donne aussi
    celles de ses sous-fichiers (`sub.json`), qu'il les importe ou non. `seen`
    garde les resultats deja calcules (un fichier lu une fois)."""
    seen = {} if seen is None else seen
    key = (path, package if path.name == "__init__.py" or _is_root_module(root, path)
           else False)
    if key in seen:
        got = seen[key]
        if got is None:
            # Arete retour d'un cycle d'imports relatifs : resultat du tour
            # precedent (_local_bindings recommence jusqu'au point fixe).
            used = seen.get(_CYCLE_USED)
            if used is not None:
                used.add(key)
                return seen[_CYCLE_PREV].get(key) or {}
            if truncated is not None:
                truncated.append((path, "cycle d'imports relatifs"))
        return got or {}
    counted = {k[0] for k in seen if isinstance(k[0], pathlib.Path)}
    if path not in counted and len(counted) >= _LOCAL_IMPORT_MAX_FILES:
        if truncated is not None:
            truncated.append((path, f"plus de {_LOCAL_IMPORT_MAX_FILES} fichiers a lire"))
        return {}
    seen[key] = None
    tree = _parse_local(path, seen, truncated)
    out: dict[str, str] = {}
    # nom -> cibles de ses imports et alias (plusieurs : _MULTI_MARK, plus bas)
    cands: dict[str, set[str]] = {}
    wkey = ("walk", path)  # imports et liaisons du fichier, lus une fois
    if wkey not in seen:
        walked = list(ast.walk(tree)) if tree is not None else []
        seen[wkey] = ([n for n in walked if isinstance(n, (ast.Import, ast.ImportFrom))],
                      _alias_pairs(walked))
    imports, pairs = seen[wkey]
    for n in imports:
        if not isinstance(n, ast.ImportFrom) or not n.level:
            # `import outil`, `from outil import o` ecrits dans un fichier
            # importe, outil.py a la racine du module : non suivi (A013).
            heads = ([(n.module or "").split(".", 1)[0]] if isinstance(n, ast.ImportFrom)
                     else [a.name.split(".", 1)[0] for a in n.names])
            for head in heads:
                if (truncated is not None and head not in ENGINE_PACKAGES | ENGINE_ROOT_PACKAGES
                        and _own_top_name(root, head) and not _provided_outside(head, root)):
                    truncated.append((path, f"import absolu du fichier du module '{head}' "
                                            f"dans un fichier importe : ecrire un import "
                                            f"relatif (`from . import {head}`)"))
        if isinstance(n, ast.Import):
            for a in n.names:
                head = a.name.split(".", 1)[0]
                out[a.asname or head] = a.name if a.asname else head
                cands.setdefault(a.asname or head, set()).add(out[a.asname or head])
        elif isinstance(n, ast.ImportFrom) and n.level:
            sub = _local_file(root, path, n.level, n.module or "")
            if sub is None and not n.module:
                sub = _root_package(root, path, n.level)  # module.py, paquet de la racine
            files = {a.name: _local_file(root, path, n.level,
                                         ".".join(x for x in (n.module, a.name) if x))
                     for a in n.names if a.name != "*"}
            files = {k: f for k, f in files.items() if f is not None and f != sub}
            _namespace_refusal(root, path, n, truncated)
            # `from . import outil` (outil.py) : le fichier, sauf si le paquet
            # lie lui-meme ce nom (lu alors aussi). Evite un faux cycle
            # paquet -> outil -> paquet.
            need = sub is not None and sub != path and any(
                a.name == "*" or a.name not in files
                or a.name in _local_names(sub, seen, truncated) for a in n.names)
            got = (_import_bindings(sub, root, seen, truncated,
                                    package="*" if any(a.name == "*" for a in n.names)
                                    else False)
                   if need else {})
            for a in n.names:
                bound = a.asname or a.name
                if a.name == "*":
                    out.update(got)
                    for k, v in got.items():
                        if "." not in k:
                            cands.setdefault(k, set()).add(v)
                    continue
                if a.name in got:
                    out[bound] = got[a.name]
                    cands.setdefault(bound, set()).add(got[a.name])
                if a.name in files:  # le fichier lui-meme
                    cands.setdefault(bound, set()).add(f"{_CYCLE_MARK}:{files[a.name]}")
                nested = {k[len(a.name) + 1:]: v for k, v in got.items()
                          if k.startswith(a.name + ".")}
                if a.name in files and files[a.name] in {
                        k[0] for k, v in seen.items()
                        if v is None and isinstance(k[0], pathlib.Path)}:
                    # Fichier deja sur le chemin d'import (cycle de fichiers
                    # entiers) : marque, pas developpe (voir _CYCLE_MARK).
                    out.setdefault(bound, _CYCLE_MARK)
                elif a.name in files:  # un fichier du module : `outil.json`
                    nested.update(_import_bindings(files[a.name], root, seen, truncated,
                                                   package=True))
                if len(out) + len(nested) > _LOCAL_IMPORT_MAX_NAMES:
                    return _bindings_overflow(path, key, out, seen, truncated)
                for k, v in nested.items():
                    out.setdefault(f"{bound}.{k}", v)
        elif isinstance(n, ast.ImportFrom):
            for a in n.names:
                if a.name != "*":
                    out[a.asname or a.name] = DenyListWalker._from_target(
                        n.module or "", 0, a.name)
                    cands.setdefault(a.asname or a.name, set()).add(out[a.asname or a.name])
    if key[1]:
        # Paquet : `pkg.sub` existe des qu'un import, ou qu'il soit, charge
        # pkg/sub.py ; ses imports sont donc ceux de pkg (`pkg.sub.json`).
        # De meme pour module.py, paquet des fichiers de la racine
        # (`from .aide import f` y pose `aide`, que `from . import *` reprend).
        # `from .pkg import *` reprend tous les sous-fichiers, prives compris :
        # le __all__ du paquet ne filtre rien, car un autre fichier peut le
        # modifier (`pkg.__all__.append('aide')`, `case __all__:`).
        for child, name in _package_children(path.parent, truncated):
            if child == path:
                continue
            got = _import_bindings(child, root, seen, truncated, package=True)
            if len(out) + len(got) > _LOCAL_IMPORT_MAX_NAMES:
                return _bindings_overflow(path, key, out, seen, truncated)
            for k, v in got.items():
                out.setdefault(f"{name}.{k}", v)
    heads: dict[str, list[str]] = {}  # tete -> cles pointees (`outil` -> outil.json)
    for k in out:
        if "." in k:
            heads.setdefault(k.split(".", 1)[0], []).append(k)

    def apply(name: str, value: str, grow: bool) -> bool:
        """Lie `name` comme `value` ; vrai si `out` change."""
        moved = False
        target = _own_file_path(out, value)
        old = out.get(name)
        if target and target != old and (grow or not (
                old and target.startswith(old + "."))):  # `a = a.x` : stable
            out[name] = target
            moved = True
        for k in list(heads.get(value.split(".", 1)[0], ())):
            new = f"{name}.{k[len(value) + 1:]}"
            if k.startswith(value + ".") and new not in out:
                out[new] = out[k]
                heads.setdefault(name, []).append(new)
                moved = True
        return moved

    for _ in range(2):  # deux passes completes (comportement historique)
        changed: set[str] = set()
        for name, value in pairs:
            if apply(name, value, True):
                changed.add(name)
            if len(out) > _LOCAL_IMPORT_MAX_NAMES:
                return _bindings_overflow(path, key, out, seen, truncated)
    # Puis jusqu'au point fixe (chaine ecrite dans tout ordre : c = b ; b = a ;
    # a = os) : les liaisons dont la valeur part d'un nom qui vient de changer
    # sont reevaluees avec TOUTES les liaisons de leur nom, dans l'ordre du
    # fichier, comme une passe complete : une liaison reevaluee ne remplace
    # jamais une liaison du meme nom ecrite apres elle (`a = b ; a = os ;
    # b = json` : a reste os). Au-dela du budget, l'import est refuse (A013).
    by_dep: dict[str, list[int]] = {}
    by_target: dict[str, list[int]] = {}
    for i, (name, value) in enumerate(pairs):
        by_target.setdefault(name, []).append(i)
        by_dep.setdefault(value.split(".", 1)[0], []).append(i)
    budget = 8 * len(pairs) + 64
    while changed:
        todo = {i for name in changed for i in by_dep.get(name, ())}
        todo |= {j for i in list(todo) for j in by_target[pairs[i][0]]}
        budget -= len(todo)
        if budget < 0:
            return _bindings_overflow(path, key, out, seen, truncated,
                                      "chaines d'alias trop longues ou circulaires")
        names = {pairs[i][0] for i in todo}
        before = {name: (out.get(name), len(heads.get(name, ()))) for name in names}
        for i in sorted(todo):
            apply(*pairs[i], False)
            if len(out) > _LOCAL_IMPORT_MAX_NAMES:
                return _bindings_overflow(path, key, out, seen, truncated)
        changed = {name for name in names
                   if (out.get(name), len(heads.get(name, ()))) != before[name]}
    # Nom lie a plusieurs cibles differentes (imports, fichiers, alias, a
    # toute profondeur) : le suivi n'en garderait qu'une, Python peut donner
    # l'autre. Marque (_MULTI_MARK) : le lire d'un autre fichier est refuse.
    for name, value in pairs:
        target = _own_file_path(out, value)
        if target:
            cands.setdefault(name, set()).add(target)
        elif value in cands:
            cands.setdefault(name, set()).update(cands[value])  # `s = outil` (fichier)
        elif value.split(".", 1)[0] in heads:
            cands.setdefault(name, set()).add(f"{_CYCLE_MARK}:{value}")
    multi = {k for k, ts in cands.items() if len(ts) > 1}
    grow = bool(multi)
    while grow:  # `b = a` quand `a` est lie a plusieurs cibles : `b` aussi
        grow = False
        for name, value in pairs:
            if name not in multi and value.split(".", 1)[0] in multi:
                multi.add(name)
                grow = True
    if multi:
        for k in [k for k in out if k.split(".", 1)[0] in multi]:
            del out[k]
        out.update(dict.fromkeys(multi, _MULTI_MARK))
    seen[key] = out
    return out


def _alias_pairs(nodes: list[ast.AST]) -> list[tuple[str, str]]:
    """(nom, chemin de la valeur) des liaisons simples d'un fichier, dans
    l'ordre de `nodes` : `a = os`, `a = b = os`, `o: T = m`, `(o := m)`,
    `s = outil`, `o = getattr(logging, "time")`."""
    pairs: list[tuple[str, str]] = []
    for n in nodes:
        if isinstance(n, ast.Assign):
            items = [(t, n.value) for t in n.targets]
        elif isinstance(n, (ast.AnnAssign, ast.NamedExpr)) and n.value is not None:
            items = [(n.target, n.value)]
        else:
            continue
        for t, v in items:
            value = _alias_value_path(v)
            if isinstance(t, ast.Name) and value:
                pairs.append((t.id, value))
    return pairs


def _bindings_overflow(path: pathlib.Path, key: tuple, out: dict[str, str], seen: dict,
                       truncated: list[tuple[pathlib.Path, str]] | None,
                       why: str = "") -> dict[str, str]:
    """Plus de _LOCAL_IMPORT_MAX_NAMES noms suivis (fichiers qui s'importent
    en chaine, `s1 = outil`, `s2 = outil`...) ou chaine d'alias sans point
    fixe : arret, l'import est refuse (A013) ; borne le temps du lint."""
    if truncated is not None:
        truncated.append((path, why or f"plus de {_LOCAL_IMPORT_MAX_NAMES} noms suivis"))
    seen[key] = out
    return out


def _parse_local(path: pathlib.Path, seen: dict,
                 truncated: list[tuple[pathlib.Path, str]] | None) -> ast.Module | None:
    """Arbre d'un fichier du module (lu une fois : cle ("ast", chemin) de
    `seen`, gardee d'un tour a l'autre par _local_bindings) ; None s'il ne
    se lit pas. Un fichier trop gros qui importe (cle ("big", chemin)) est
    ajoute a `truncated` a chaque lecture."""
    key = ("ast", path)
    if key not in seen:
        tree = None
        try:
            if path.stat().st_size > _LOCAL_IMPORT_MAX_BYTES:
                if "import" not in unicodedata.normalize(
                        "NFKC", path.read_text(encoding="utf-8")):
                    # Gros fichier de donnees sans aucun import (`SITES = {...}`) :
                    # il ne lie aucun module (il est lint lui-meme a part).
                    tree = ast.Module(body=[], type_ignores=[])
                else:
                    seen[("big", path)] = True
            else:
                tree = ast.parse(path.read_text(encoding="utf-8"))
        except (OSError, SyntaxError, UnicodeDecodeError, ValueError, RecursionError,
                MemoryError):
            tree = None
        seen[key] = tree
    if ("big", path) in seen and truncated is not None:
        truncated.append((path, f"fichier de plus de {_LOCAL_IMPORT_MAX_BYTES // 1_000_000} "
                                f"Mo qui importe"))
    return seen[key]


_NAMESPACE_CAUSE = ("dossier sans __init__.py (paquet espace de noms), dont le linter ne "
                    "suit pas les sous-fichiers : y ajouter un __init__.py")


def _local_namespace(root: pathlib.Path, src: pathlib.Path, level: int,
                     mod: str) -> pathlib.Path | None:
    """Dossier du module SANS __init__.py (paquet espace de noms) que nomme
    un import relatif (`from . import outils`, `from .outils import *`),
    s'il n'y a pas de fichier `outils.py` : Python l'importe, et
    `outils.aide` y devient un attribut des que outils/aide.py est charge,
    mais le linter ne suit pas ses sous-fichiers. None sinon."""
    if not mod:
        return None
    base = src.parent
    for _ in range(max(level, 1) - 1):
        base = base.parent
    parts = mod.split(".")
    path = base.joinpath(*parts)
    try:
        if (path.is_dir() and _exact_import_path(base, parts, False)
                and not (path / "__init__.py").exists()
                and not (path.with_name(path.name + ".py").exists()
                         and _exact_import_path(base, parts, True))
                and path.resolve().is_relative_to(root.resolve())):
            return path
    except (OSError, ValueError):
        return None
    return None


def _namespace_refusal(root: pathlib.Path, src: pathlib.Path, node: ast.ImportFrom,
                       truncated: list[tuple[pathlib.Path, str]] | None) -> bool:
    """Import relatif qui lie un paquet espace de noms du module (`from .
    import outils`, `from .outils import *`) : ajoute a `truncated` (A013).
    Vrai si c'est le cas."""
    hit = False
    for a in node.names:
        mod = (node.module or "") if a.name == "*" else ".".join(
            x for x in (node.module, a.name) if x)
        ns = _local_namespace(root, src, node.level, mod)
        if ns is not None:
            hit = True
            if truncated is not None:
                truncated.append((ns, _NAMESPACE_CAUSE))
    return hit


def _local_names(path: pathlib.Path, seen: dict,
                 truncated: list[tuple[pathlib.Path, str]] | None) -> set[str] | frozenset[str]:
    """Noms qu'un fichier du module lie lui-meme, a toute profondeur
    (affectation, import, def, class...) ; tout nom (`*`) s'il fait un
    `from x import *` ou ne se lit pas."""
    tree = _parse_local(path, seen, truncated)
    if tree is None:
        return _ALL_NAMES
    names: set[str] = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
            names.add(n.id)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            for a in n.names:
                if a.name == "*":
                    return _ALL_NAMES
                if (isinstance(n, ast.ImportFrom) and n.level and not n.module
                        and a.asname in (None, a.name)):
                    continue  # `from . import outil` : le sous-fichier lui-meme
                names.add(a.asname or a.name.split(".", 1)[0])
        elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(n.name)
        elif isinstance(n, (ast.MatchAs, ast.MatchStar)) and n.name:
            names.add(n.name)
        elif isinstance(n, ast.MatchMapping) and n.rest:
            names.add(n.rest)
        elif isinstance(n, ast.ExceptHandler) and n.name:
            names.add(n.name)
        elif isinstance(n, (ast.Global, ast.Nonlocal)):
            names.update(n.names)
    return names


def _literal_all(tree: ast.Module | None) -> set[str] | frozenset[str] | None:
    """Noms du `__all__` d'un fichier (affectation, `+=`, append / extend de
    chaines) ; None sans __all__ ; tout nom s'il n'est pas litteral, si le
    fichier ne se lit pas, ou si `__all__` y sert autrement (`__all__[0:0] =
    [...]`, `__all__[0] = ...`, `L = __all__`, `del __all__`)."""
    if tree is None:
        return _ALL_NAMES
    found: set[str] | None = None
    seen: set[int] = set()  # noms `__all__` des formes lues ci-dessous
    for n in ast.walk(tree):
        targets = (n.targets if isinstance(n, ast.Assign)
                   else [n.target] if isinstance(n, (ast.AugAssign, ast.AnnAssign)) else [])
        if any(isinstance(t, ast.Name) and t.id == "__all__" for t in targets):
            values = [getattr(n, "value", None)]
            seen.update(id(t) for t in targets if isinstance(t, ast.Name) and t.id == "__all__")
        elif (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
              and isinstance(n.func.value, ast.Name) and n.func.value.id == "__all__"):
            values = list(n.args)
            seen.add(id(n.func.value))
        else:
            continue
        found = set() if found is None else found
        for value in values:
            elts = (value.elts if isinstance(value, (ast.List, ast.Tuple, ast.Set))
                    else [value])
            if not all(isinstance(e, ast.Constant) and isinstance(e.value, str) for e in elts):
                return _ALL_NAMES
            found.update(e.value for e in elts)  # type: ignore[attr-defined]
    if found is not None and any(isinstance(n, ast.Name) and n.id == "__all__"
                                 and id(n) not in seen for n in ast.walk(tree)):
        return _ALL_NAMES  # `__all__[0:0] = ['aide']`, `L = __all__` : non suivi
    return found


class _AllNames(frozenset):
    """Ensemble qui contient tout nom (fichier illisible ou `import *`)."""

    def __contains__(self, item: object) -> bool:
        return True


_ALL_NAMES: frozenset[str] = _AllNames()


def _package_children(folder: pathlib.Path,
                      truncated: list[tuple[pathlib.Path, str]] | None = None,
                      ) -> list[tuple[pathlib.Path, str]]:
    """Sous-fichiers d'un paquet du module (`x.py`, `x/__init__.py`), nom.
    Un sous-dossier sans __init__.py qui contient du Python (paquet espace
    de noms : `pkg.ns.aide` existe des que pkg/ns/aide.py est charge) est
    ajoute a `truncated` (A013) : ses sous-fichiers ne sont pas suivis."""
    out: list[tuple[pathlib.Path, str]] = []
    try:
        children = sorted(folder.iterdir())
    except OSError:
        return out
    for child in children:
        try:
            if (child.is_file() and child.suffix == ".py" and child.name != "__init__.py"
                    and child.stem.isidentifier()):
                out.append((child, child.stem))
            elif (child.is_dir() and child.name.isidentifier()
                  and child.name not in _SKIP_DIRS and child.name not in NON_PROD_PACKAGES):
                if (child / "__init__.py").is_file():
                    out.append((child / "__init__.py", child.name))
                elif truncated is not None and any(
                        p.suffix.lower() in SOURCE_SUFFIXES for p in child.rglob("*.py*")):
                    truncated.append((child, _NAMESPACE_CAUSE))
        except OSError:
            continue
    return out


def _own_file_path(mods: dict[str, str], rest: str) -> str | None:
    """`aide.<rest>` : le plus long prefixe de `rest` que aide.py lie a un
    import (`aide.os.path` -> os.path ; `pkg.sub.json.dumps` -> json.dumps
    quand pkg/sub.py importe json)."""
    parts = rest.split(".")
    for i in range(len(parts), 0, -1):
        target = mods.get(".".join(parts[:i]))
        if target:
            return ".".join((target, *parts[i:]))
    return None


def _strictest(kinds: Iterable[int]) -> int:
    """Niveau de porteur le plus strict : 1 (elements atteints) avant 2."""
    found = set(kinds)
    return 1 if 1 in found else 2 if 2 in found else 0


def _assign_pairs(target: ast.AST, value: ast.AST) -> list[tuple[ast.AST, ast.AST]]:
    """`a, b = x, y` : couples cible / valeur element par element quand les
    deux cotes sont des tuples ou listes litteraux de meme longueur, sans
    etoile ; sinon le couple entier (`a, b = h` lit les elements de h)."""
    if (isinstance(target, (ast.Tuple, ast.List)) and isinstance(value, (ast.Tuple, ast.List))
            and len(target.elts) == len(value.elts)
            and not any(isinstance(e, ast.Starred) for e in (*target.elts, *value.elts))):
        return [p for t, v in zip(target.elts, value.elts) for p in _assign_pairs(t, v)]
    return [(target, value)]


def _dotted_name(node: ast.AST) -> str | None:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    parts.append(node.id)
    return ".".join(reversed(parts))


class _Scope:
    """Portee Python : module, classe, fonction (lambda comprise) ou
    comprehension. Sert a savoir ou un nom est lie (A025 « atteint depuis
    ctx ») et si `self`/`cls` y designe le premier parametre (A024)."""
    __slots__ = ("kind", "parent", "node", "locals", "rebound", "params", "owner",
                 "globals", "nonlocals")

    def __init__(self, kind: str, parent: "_Scope | None", node: ast.AST) -> None:
        self.kind = kind            # "module" | "class" | "function" | "comp"
        self.parent = parent
        self.node = node
        self.locals: set[str] = set()     # noms lies dans cette portee
        self.rebound: set[str] = set()    # lies autrement que comme parametre
        self.params: set[str] = set()     # parametres de la fonction
        self.owner: str | None = None     # 'self'/'cls' premier parametre
        self.globals: set[str] = set()
        self.nonlocals: set[str] = set()


class _ForcedAliases(dict):
    """Alias d'un walker de verification (voir _verify_conflicts) : chaque nom
    force garde la cible imposee, quelle que soit la liaison visitee."""

    def __init__(self, forced: dict[str, str]) -> None:
        super().__init__(forced)
        self._forced = dict(forced)

    def __setitem__(self, key: str, value: str) -> None:
        if key not in self._forced:
            super().__setitem__(key, value)


class DenyListWalker(ast.NodeVisitor):
    def __init__(self, report: LintReport, src_path: pathlib.Path,
                 manifest: ModuleManifest | None, *, is_test: bool = False,
                 depth: int = 1, forced: dict[str, str] | None = None) -> None:
        self.report = report
        self.src = str(src_path)
        self.scope_stack: list[str] = ["module"]
        self.manifest = manifest
        self.current_fn: str | None = None
        self.is_test = is_test
        # Nombre de parties du chemin du fichier sous la racine du module
        # (module.py = 1, helpers/x.py = 2) : niveau maximal d'un import
        # relatif qui reste dans le paquet du module (cf. registry).
        self.depth = depth
        # noeuds qui sont la fonction d'un appel (getattr(...) et non getattr).
        self._call_funcs: set[int] = set()
        # Attributs internes exemptes par leur appel : `Base.__init__(self)`,
        # `object.__setattr__(self, "x", v)` dans une methode.
        self._exempt_attrs: set[int] = set()
        # `type(x)` / `x.__class__` seulement nommes ou compares (A025 permis).
        self._type_ok: set[int] = set()
        # Sujets des `match` englobants (motifs de classe : A024 / A025).
        self._match_subjects: list[ast.AST] = []
        # Portees : noeud -> portee ou il apparait ; def/classe -> sa portee.
        self._module_scope = _Scope("module", None, ast.Module(body=[], type_ignores=[]))
        self._scope_of: dict[int, _Scope] = {}
        self._def_scope: dict[int, _Scope] = {}
        # Noms lies autrement que par `class X:` (type, object, super...), et
        # nombre de liaisons de chaque nom dans le fichier.
        self._non_class_bound: set[str] = set()
        self._bind_count: dict[str, int] = {}
        # (portee, nom) lies par un import ; par un import relatif (fichier
        # du module) ; noms lies a un alias par affectation (`j = json`).
        self._import_bound: set[tuple[int, str]] = set()
        self._relative_bound: set[tuple[int, str]] = set()
        self._local_submodules: set[str] = set()
        # Fichiers du module lies par une etoile (`from .outils import *`
        # quand outils.py fait `from . import outil as aide`).
        self._star_heads: set[str] = set()
        self._alias_assigned: set[str] = set()
        # Noeuds qui lient chaque (portee, nom) ; derniere reliaison
        # dominante d'un nom dans une fonction (voir _flow_tag).
        self._bind_at: dict[tuple[int, str], list] = {}
        self._rebind_at: dict[tuple[int, str], ast.Assign] = {}
        # `P = NamedTuple(...)`, P jamais relie : `P.__new__.__defaults__` permis.
        self._namedtuples: set[str] = set()
        # Classes du fichier (jamais reliees a autre chose), familles par
        # heritage local, noms prives que le module definit lui-meme.
        self._local_classes: set[str] = set()
        self._class_family: dict[int, int] = {}
        self._classes_by_name: dict[str, list[ast.ClassDef]] = {}
        self._per_class_paths = True
        # Methodes appelables non liees avec un objet etranger (voir _exposed).
        self._exposed_methods: set[str] = set()
        self._exposed_all = False
        # functools.wraps(x) : decorateur d'une def (id de l'appel -> la def
        # est une enveloppe permise) ou appel direct wraps(x)(enveloppe).
        self._decorated: dict[int, bool] = {}
        self._wraps_applied: dict[int, ast.Call] = {}
        # Cibles `p = functools.partial(...)` : objet neuf du module.
        self._partial_targets: set[int] = set()
        # Cible Name d'une affectation simple -> valeur (`r = K()`).
        self._assign_value: dict[int, ast.AST] = {}
        # Noeuds ou os.environ est seulement lu (voir _collect_environ_uses).
        self._environ_ok: set[int] = set()
        # Modules lies par `import` ; positions ou un module nu est permis
        # (voir _collect_module_uses).
        self._imported_modules: set[str] = set()
        self._module_ok: set[int] = set()
        # Attributs de classe lies a un module et lus seulement par `self.x` /
        # `cls.x` (voir _collect_class_module_attrs) : nom -> module ; id des
        # affectations admises a ce titre.
        self._class_module_attrs: dict[str, str] = {}
        self._class_module_ok: set[int] = set()
        # Fonctions qui rendent la classe d'un parametre ; parametres lies a
        # un objet importe ou a une classe etrangere (voir _collect_foreign_flows).
        self._class_returning: set[int] = set()  # id des def / lambda
        self._foreign_params: set[tuple[int, str]] = set()
        self._own_private: set[str] = set()
        # `obj = object.__new__(cls)` dans une methode, `for k in Couleur` :
        # instance ou membre d'une classe du module (noms sunder `k._value_`).
        self._new_instances: set[str] = set()
        # Fonctions du module qui ne servent que de decorateurs de classes du
        # fichier (`cls.__repr__ = f` y est permis).
        self._class_decorators: set[str] = set()
        # Noms (cles par portee) lies a la classe d'un autre objet :
        # `k = type(target)`, `k = x.__class__` (voir _foreign_class).
        self._foreign_class_names: set[tuple] = set()
        # A025 : noms et chemins pointes (cles par portee) qui designent le
        # contexte ou un objet atteint depuis lui (ctx, self._ctx, s =
        # ctx.http_session...), et les « porteurs » : conteneurs neufs dont
        # les ELEMENTS sont atteints (`h = [ctx.http_session]`).
        self._ctx_names: set[tuple] = set()
        self._ctx_paths: set[tuple] = set()
        self._holder_names: set[tuple] = set()
        self._holder_paths: set[tuple] = set()
        # Porteurs de niveau 2 : leurs elements sont des porteurs (`jobs =
        # [{"token": ctx.config["t"]}]`), pas des objets atteints.
        self._nholder_names: set[tuple] = set()
        self._nholder_paths: set[tuple] = set()
        # nom local -> nom qualifie (import os as o -> {"o": "os"}). Walker de
        # verification (voir _verify_conflicts) : `forced` fixe l'alias d'un nom.
        self._forced = dict(forced or {})
        self.aliases: dict[str, str] = _ForcedAliases(self._forced) if forced else {}
        # tetes de noms qualifies reellement importees (os, urllib, asyncio...).
        self._module_heads: set[str] = {t.split(".", 1)[0] for t in self._forced.values()}
        # Erreurs emises (code, ligne, colonne) ; noms lies a plusieurs imports
        # dont les usages restent a verifier cible par cible (_verify_conflicts).
        self._emitted: set[tuple[str, int, int]] = set()
        self._deferred_conflicts: dict[str, tuple[list[str], ast.AST]] = {}
        # `from . import aide` : noms que le fichier aide.py lie a un import
        # (`aide.os.system` == `os.system`).
        self._local_mods: dict[str, dict[str, str]] = {}
        self._own_index_cache: dict[str, tuple] = {}  # voir _own_index
        # (noeud, nom) d'un import relatif lie a l'import que fait le fichier
        # vise (`from .aide import os`) : visit_ImportFrom garde cette liaison.
        self._local_bound: set[tuple[int, str]] = set()
        # (noeud, nom) d'un import relatif dont les fichiers atteints n'ont pas
        # tous ete suivis (plafonds, cycle sans point fixe, paquet espace de
        # noms) -> (fichier, cause) : refuse (A013). Liaisons deja calculees
        # par fichier vise, arbres deja lus (voir _local_bindings_of).
        self._local_truncated: dict[tuple[int, str], tuple[pathlib.Path, str]] = {}
        self._local_memo: dict[tuple, tuple[dict[str, str], list]] = {}
        self._local_asts: dict = {}
        # (noeud, nom) d'un import ABSOLU d'un fichier du module -> import
        # relatif equivalent (voir _absolute_own).
        self._own_abs: dict[tuple[int, str], tuple[ast.ImportFrom, ast.alias]] = {}
        # Valeurs d'alias (`aide`, `outils.aide`) de ces imports absolus.
        self._abs_own_names: set[str] = set()
        # `from .aide import *` : noms qu'il lie a un import (id du noeud ->
        # nom -> cible), pour _check_binding_conflicts.
        self._star_targets: dict[int, dict[str, str]] = {}
        # noeuds yaml.load deja valides (Loader sur).
        self._safe_refs: set[int] = set()
        # noeuds qui sont la base d'un acces `.attribut` (os dans os.path).
        self._attr_bases: set[int] = set()
        # Docstrings (texte, jamais un nom) ; lignes deja refusees en A024
        # (une chaine `_cosint_*` deja jugee par getattr... n'y est pas
        # signalee deux fois) ; `from x import *` (noms lies non suivis) ;
        # motifs positionnels deja juges (nom de classe -> raison du refus).
        self._docstrings: set[int] = set()
        self._a024_lines: set[int] = set()
        self._star_import = False
        self._match_memo: dict[str, tuple[str | None, list[tuple[tuple[str, ...], bool]]]] = {}
        # Noms de tete d'import absolu qui designent un fichier ou un dossier
        # a la racine du module (voir _own_top_level).
        self._own_top_cache: dict[str, bool] = {}

    def _emit(self, code: str, node: ast.AST, msg: str) -> None:
        line = getattr(node, "lineno", 0)
        if code == "A024":
            self._a024_lines.add(line)
        self._emitted.add((code, line, getattr(node, "col_offset", 0)))
        self.report.add(code, self.src, line, getattr(node, "col_offset", 0), msg)

    def _dotted(self, node: ast.AST, *, walrus: bool = False) -> str | None:
        """`a.b.c` -> "a.b.c" ; None si la racine n'est pas un nom. `walrus` :
        une racine `(x := a)` sous un attribut vaut sa valeur (`(x := a).b`
        est `a.b`, comme pour Python)."""
        parts: list[str] = []
        cur = node
        while True:
            if isinstance(cur, ast.Attribute):
                parts.append(cur.attr)
                cur = cur.value
            elif walrus and parts and isinstance(cur, ast.NamedExpr):
                cur = cur.value
            else:
                break
        if isinstance(cur, ast.Name):
            parts.append(cur.id)
            return ".".join(reversed(parts))
        return None

    def _resolve(self, node: ast.AST) -> str | None:
        """Nom qualifie a travers les alias d'import.

        Un nom pointe (a.b) dont la tete n'est PAS un import est prefixe de
        '?' : c'est une variable locale (ex: `code.upper()`), jamais un module.
        Une racine walrus est deroulee (`(x := aide).os.system` == `aide.os.system`).
        """
        dotted = self._dotted(node, walrus=True)
        if dotted is None:
            return None
        head, _, rest = dotted.partition(".")
        if rest and head in _OWNER_NAMES and self._class_module_attrs:
            first, _, more = rest.partition(".")
            target = self._class_module_attrs.get(first)
            root = node
            while isinstance(root, ast.Attribute):
                root = root.value
            if target is not None and self._owner_scope(root) is not None:
                # self._pn.parse : attribut de classe lie au module (voir
                # _collect_class_module_attrs), juge comme phonenumbers.parse.
                return f"{target}.{more}" if more else target
        if rest and head in self._local_mods:
            # aide.os.system : `os` importe par aide.py ; pkg.sub.json.dumps :
            # `json` importe par pkg/sub.py.
            target = _own_file_path(self._local_mods[head], rest)
            if target:
                # `a.b.a` (cycle de fichiers entiers) : jamais un module,
                # refuse a part (_check_cycle_path).
                return "?" + dotted if target.startswith(_CYCLE_MARK) else target
        if head in self.aliases:
            head = self.aliases[head]
        elif rest and head not in ("__builtins__",):
            head = "?" + head
        return f"{head}.{rest}" if rest else head

    def _denied_name(self, name: str | None) -> bool:
        if not name or name.startswith(("?", ".")):
            return False
        if name in HARD_DENY_CALLS:
            return True
        if name.startswith(HARD_DENY_CALL_PREFIXES):
            return True
        return _matches(name, HARD_DENY_IMPORTS) and "." in name

    # -------- pre-passe : imports et alias de TOUT le fichier
    def visit_Module(self, node: ast.Module) -> None:
        """Les imports et alias sont collectes avant la visite : un `import os`
        place APRES la fonction qui s'en sert (ou dans une autre fonction) est
        connu des la premiere reference."""
        nodes = list(ast.walk(node))
        for n in nodes:
            if (isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
                    and n.body and isinstance(n.body[0], ast.Expr)
                    and isinstance(n.body[0].value, ast.Constant)
                    and isinstance(n.body[0].value.value, str)):
                self._docstrings.add(id(n.body[0].value))
            if isinstance(n, ast.ImportFrom) and any(a.name == "*" for a in n.names):
                self._star_import = True
            if isinstance(n, ast.Import):
                for alias in n.names:
                    head = alias.name.split(".", 1)[0]
                    if self._absolute_own(n, alias) and (id(n), alias.name) in self._local_bound:
                        continue  # lie ce que le fichier vise importe (voir _absolute_own)
                    self._module_heads.add(head)
                    if alias.asname:
                        self.aliases[alias.asname] = alias.name
                    else:
                        self.aliases[head] = head
            elif isinstance(n, ast.ImportFrom):
                mod = n.module or ""
                for alias in n.names:
                    # Import relatif : un fichier du module, jamais un module
                    # importe (meme nomme `code` ou `http`)... sauf un nom que
                    # ce fichier importe lui-meme (`from .aide import os`,
                    # aide.py fait `import os`) : voir _bind_local_import.
                    if n.level and self._bind_local_import(n, alias):
                        self._local_bound.add((id(n), alias.name))
                        continue
                    if alias.name == "*":
                        continue
                    if (not n.level and self._absolute_own(n, alias)
                            and (id(n), alias.name) in self._local_bound):
                        continue  # `from aide import o`, aide.py fait `import os as o`
                    full = (self._relative_target(n, alias) if n.level
                            else self._from_target(mod, 0, alias.name))
                    if not n.level:
                        self._module_heads.add(full.split(".", 1)[0])
                    self.aliases[alias.asname or alias.name] = full
        self._alias_fixpoint(nodes)  # a = os ; b = a ; c = b... dans tout ordre
        self._build_scopes(node)
        if not self.is_test and self._bind_package_children(nodes):
            self._alias_fixpoint(nodes)  # `b = aide` : aide pose par l'import
        self._collect_own_names(nodes)
        self._collect_wrappers(nodes)
        self._exposed_methods, self._exposed_all = self._exposed(nodes, self._classes_by_name)
        self._collect_environ_uses(nodes)
        self._collect_module_uses(nodes)
        if not self.is_test and self._collect_class_module_attrs(nodes):
            # `pn = self._pn` : alias du module, comme `pn = json`.
            self._alias_fixpoint(nodes)
        if not self.is_test:
            if not self._forced:
                self._check_binding_conflicts(nodes)  # import os as a ; def f(): import json as a
            self._check_package_shadows(nodes)  # pkg/__init__.py : aide = json, pkg/aide.py
            self._collect_ctx_refs(nodes)
            self._check_type_strings(nodes)
            self._collect_foreign_flows(nodes)  # k = type(target) ; p(k) ; classe(o)
        self.generic_visit(node)
        if self._deferred_conflicts:
            self._verify_conflicts(node)  # try: import ujson as json / except: import json

    # -------- annotations en chaine (K2) : du code que l'AST ne voit pas
    def _type_nodes(self, expr: ast.AST | None) -> Iterator[ast.AST]:
        """Noeuds d'une expression de type qu'un evaluateur d'annotations lit
        comme des types : pas les valeurs de Literal[...], ni les metadonnees
        d'Annotated[T, ...], ni les cles d'un dict, ni l'interieur d'un appel
        (le noeud Call lui-meme est rendu)."""
        todo = [expr] if expr is not None else []
        while todo:
            n = todo.pop()
            yield n
            if isinstance(n, ast.Call):
                continue
            if isinstance(n, ast.Subscript):
                name = self._resolve(n.value) or ""
                if name in ("typing.Literal", "typing_extensions.Literal"):
                    continue
                todo.append(n.value)
                if (name in ("typing.Annotated", "typing_extensions.Annotated")
                        and isinstance(n.slice, ast.Tuple) and n.slice.elts):
                    todo.append(n.slice.elts[0])
                else:
                    todo.append(n.slice)
            elif isinstance(n, ast.Dict):
                todo.extend(v for v in n.values if v is not None)
            else:
                todo.extend(ast.iter_child_nodes(n))

    def _string_runs_code(self, text: str, depth: int = 0) -> bool:
        """Vrai si `text`, evalue comme une annotation (typing.get_type_hints,
        pydantic, functools.singledispatch.register, ForwardRef.evaluate),
        executerait du code : un appel (jamais sans parenthese), une lambda,
        une comprehension... Les chaines imbriquees le sont aussi."""
        if depth > 4 or "(" not in text:
            return False
        try:
            body = ast.parse(text.strip(), mode="eval").body
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            return False  # l'evaluateur echouerait de meme
        for n in self._type_nodes(body):
            if isinstance(n, _CODE_NODES):
                return True
            if (isinstance(n, ast.Constant) and isinstance(n.value, str)
                    and self._string_runs_code(n.value, depth + 1)):
                return True
        return False

    def _type_position(self, node: ast.Subscript) -> bool:
        """`X[...]` dont les chaines sont des types : X est un generique de la
        bibliotheque standard (list, dict...), un nom importe en CapWords
        (typing.Optional, List...) ou une classe du fichier."""
        value = node.value
        if isinstance(value, ast.Name) and value.id in _BUILTIN_GENERICS \
                and self._is_builtin(value, value.id):
            return True
        if isinstance(value, ast.Name) and value.id in self._local_classes:
            return True
        imported = self._imported_object(value, shadow=False)
        leaf = (imported or "").rsplit(".", 1)[-1]
        # CapWords seulement : une constante en capitales (`REGIONS["France
        # (metropole)"]`, dict d'une bibliotheque) n'est pas un type.
        return bool(imported) and ((leaf[:1].isupper() and not leaf.isupper())
                                   or imported.split(".", 1)[0] in _TYPING_MODULES)

    def _check_type_strings(self, nodes: list[ast.AST]) -> None:
        """Production : une chaine lue comme un type par un evaluateur
        d'annotations ne contient pas de code (A020). Positions : annotations,
        valeurs des noms utilises dans une annotation (`X = "..."` puis
        `def f(a: X)`), `type X = ...`, arguments de generiques (`list["..."]`,
        `Optional["..."]`, classe du fichier), appels de typing.*
        (TypeVar(bound=...), NamedTuple...), pydantic.TypeAdapter(...) et
        create_model(...)."""
        exprs: list[ast.AST | None] = []
        annotated_names: set[str] = set()
        for n in nodes:
            if isinstance(n, ast.arg):
                exprs.append(n.annotation)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                exprs.append(n.returns)
            elif isinstance(n, ast.AnnAssign):
                exprs.append(n.annotation)
            elif getattr(ast, "TypeAlias", None) is not None and isinstance(n, ast.TypeAlias):
                exprs.append(n.value)
            elif isinstance(n, ast.Subscript) and self._type_position(n):
                exprs.append(n)  # Literal / Annotated : regles de _type_nodes
            elif isinstance(n, ast.Call):
                name = self._resolve(n.func) or ""
                if name.split(".", 1)[0] in _TYPING_MODULES:
                    # cast(T, valeur) : T seul ; TypeVar("T", ...),
                    # NewType("N", T), assert_type(valeur, T) : pas le 1er.
                    leaf = name.rsplit(".", 1)[-1]
                    exprs.extend(n.args[:1] if leaf == "cast"
                                 else n.args[1:] if leaf in _TYPING_NAMED_FACTORIES
                                 else n.args)
                    exprs.extend(k.value for k in n.keywords)
                elif name in ("pydantic.TypeAdapter", "pydantic.type_adapter.TypeAdapter"):
                    exprs.extend(n.args[:1])
                elif name in ("pydantic.create_model", "pydantic.main.create_model"):
                    for k in n.keywords:
                        v = k.value
                        exprs.append(v.elts[0] if isinstance(v, ast.Tuple) and v.elts else v)
        for e in list(exprs):
            for t in self._type_nodes(e):
                if isinstance(t, ast.Name):
                    annotated_names.add(t.id)
        for n in nodes:
            if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name)
                                                 and t.id in annotated_names
                                                 for t in n.targets):
                exprs.append(n.value)
            elif (isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name)
                  and n.target.id in annotated_names):
                exprs.append(n.value)
        seen: set[int] = set()
        for e in exprs:
            for t in self._type_nodes(e):
                if (id(t) in seen or not isinstance(t, ast.Constant)
                        or not isinstance(t.value, str)):
                    continue
                seen.add(id(t))
                if self._string_runs_code(t.value):
                    self._emit("A020", t,
                               f"chaine lue comme un type qui contient du code interdite "
                               f"({t.value[:80]!r}) : typing.get_type_hints, pydantic et "
                               f"functools.singledispatch l'evaluent — ecrire le type sans "
                               f"appel")

    # -------- portees (pre-passe)
    def _build_scopes(self, tree: ast.Module) -> None:
        """Portee de chaque noeud et noms lies dans chaque portee (regles de
        Python : parametres, affectations, for, with, except, import, def,
        class ; global / nonlocal ; := dans une comprehension lie le nom dans
        la portee englobante)."""
        module = _Scope("module", None, tree)
        self._module_scope = module
        scope_of = self._scope_of

        def bind(scope: _Scope, name: str, *, param: bool = False,
                 klass: bool = False, at: ast.AST | None = None) -> None:
            scope.locals.add(name)
            self._bind_count[name] = self._bind_count.get(name, 0) + 1
            if param:
                scope.params.add(name)
            else:
                scope.rebound.add(name)
                self._bind_at.setdefault((id(scope), name), []).append(at)
            if not klass:
                self._non_class_bound.add(name)

        todo: list[tuple[ast.AST, _Scope]] = [(tree, module)]
        while todo:
            node, scope = todo.pop()
            scope_of[id(node)] = scope
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                decorators = getattr(node, "decorator_list", [])
                a = node.args
                params = [*a.posonlyargs, *a.args, *([a.vararg] if a.vararg else []),
                          *a.kwonlyargs, *([a.kwarg] if a.kwarg else [])]
                outer = [*decorators, *a.defaults, *(d for d in a.kw_defaults if d is not None),
                         *(p.annotation for p in params if p.annotation is not None),
                         *getattr(node, "type_params", [])]
                if getattr(node, "returns", None) is not None:
                    outer.append(node.returns)  # type: ignore[union-attr]
                if not isinstance(node, ast.Lambda):
                    bind(scope, node.name, at=node)
                todo.extend((n, scope) for n in outer)
                inner = _Scope("function", scope, node)
                self._def_scope[id(node)] = inner
                for p in params:
                    scope_of[id(p)] = inner
                    bind(inner, p.arg, param=True)
                positional = [*a.posonlyargs, *a.args]
                static = any(self._resolve(d) == "staticmethod" for d in decorators)
                if positional and positional[0].arg in _OWNER_NAMES and not static:
                    inner.owner = positional[0].arg
                body = node.body if isinstance(node.body, list) else [node.body]
                todo.extend((n, inner) for n in body)
            elif isinstance(node, ast.ClassDef):
                bind(scope, node.name, klass=True, at=node)
                todo.extend((n, scope) for n in (*node.bases, *node.keywords,
                                                 *node.decorator_list,
                                                 *getattr(node, "type_params", [])))
                inner = _Scope("class", scope, node)
                self._def_scope[id(node)] = inner
                todo.extend((n, inner) for n in node.body)
            elif isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)):
                inner = _Scope("comp", scope, node)
                self._def_scope[id(node)] = inner
                for i, gen in enumerate(node.generators):
                    scope_of[id(gen)] = inner
                    todo.append((gen.iter, scope if i == 0 else inner))
                    todo.append((gen.target, inner))
                    todo.extend((c, inner) for c in gen.ifs)
                elts = [node.key, node.value] if isinstance(node, ast.DictComp) else [node.elt]
                todo.extend((n, inner) for n in elts)
            elif isinstance(node, ast.NamedExpr):
                target_scope = scope
                while target_scope.kind == "comp" and target_scope.parent is not None:
                    target_scope = target_scope.parent
                bind(target_scope, node.target.id, at=node.target)
                scope_of[id(node.target)] = scope
                todo.append((node.value, scope))
            else:
                if isinstance(node, ast.Global):
                    scope.globals.update(node.names)
                elif isinstance(node, ast.Nonlocal):
                    scope.nonlocals.update(node.names)
                elif isinstance(node, ast.Name) and not isinstance(node.ctx, ast.Load):
                    bind(scope, node.id, at=node)
                elif isinstance(node, (ast.Import, ast.ImportFrom)):
                    for al in node.names:
                        if al.name != "*":
                            bound = al.asname or al.name.split(".", 1)[0]
                            bind(scope, bound, at=node)
                            self._import_bound.add((id(scope), bound))
                            if isinstance(node, ast.ImportFrom) and node.level:
                                self._relative_bound.add((id(scope), bound))
                elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)):
                    if node.name:
                        bind(scope, node.name, at=node)
                elif isinstance(node, ast.MatchMapping) and node.rest:
                    bind(scope, node.rest, at=node)
                todo.extend((c, scope) for c in ast.iter_child_nodes(node))
        # `nonlocal self` / `global x` puis `self = ...` dans une fonction
        # interne relie le nom de la portee qui le porte : `self` n'y est plus
        # le premier parametre (`def g(): nonlocal self; self = ctx.http_session`).
        # Les noeuds de liaison suivent aussi (_import_origin, _local_def...) :
        # `from ipaddress import IPv4Address as K` puis `def f(): global K ;
        # K = Tout` lie K du module a une classe d'un fichier du module.
        for s in {id(s): s for s in scope_of.values()}.values():
            for name in s.rebound & (s.nonlocals | s.globals):
                target: _Scope | None = self._module_scope if name in s.globals else s.parent
                while (target is not None and name not in s.globals
                       and (target.kind == "class" or name not in target.locals)):
                    target = target.parent
                if target is not None and target is not s:
                    target.locals.add(name)
                    target.rebound.add(name)
                    self._bind_at.setdefault((id(target), name), []).extend(
                        self._bind_at.get((id(s), name), []))
                    if (id(s), name) in self._import_bound:
                        self._import_bound.add((id(target), name))
        # Reliaison dominante : `opts = dict(opts)` ecrit comme instruction du
        # corps meme d'une fonction (ni boucle, ni bloc), derniere liaison du
        # nom dans cette fonction (aucune autre apres, ni nonlocal / global
        # nulle part) : tout usage place apres elle voit la nouvelle valeur.
        shared = set().union(*(s.nonlocals | s.globals
                               for s in {id(s): s for s in scope_of.values()}.values()))
        for fn_scope in {id(s): s for s in scope_of.values()}.values():
            fn = fn_scope.node
            if fn_scope.kind != "function" or not isinstance(
                    fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            last: dict[str, ast.Assign] = {}
            for stmt in fn.body:
                if (isinstance(stmt, ast.Assign) and len(stmt.targets) == 1
                        and isinstance(stmt.targets[0], ast.Name)):
                    last[stmt.targets[0].id] = stmt
            for name, stmt in last.items():
                ats = self._bind_at.get((id(fn_scope), name), [])
                if name in shared or any(
                        at is None or (at is not stmt.targets[0] and (
                            getattr(at, "end_lineno", None) or 0,
                            getattr(at, "end_col_offset", None) or 0) > (
                            stmt.lineno, stmt.col_offset))
                        for at in ats):
                    continue
                self._rebind_at[(id(fn_scope), name)] = stmt

    def _flow_tag(self, node: ast.AST) -> int:
        """Identite de la reliaison dominante (voir _build_scopes) qui fixe
        la valeur du nom `node` : sa cible, ou un usage place apres elle ;
        0 sinon (le nom garde la cle de sa portee, sans ordre)."""
        if not isinstance(node, ast.Name):
            return 0
        stmt = self._rebind_at.get((id(self._binding_scope(node)), node.id))
        if stmt is None:
            return 0
        if node is stmt.targets[0] or (node.lineno, node.col_offset) >= (
                stmt.end_lineno or 0, stmt.end_col_offset or 0):
            return id(stmt)
        return 0

    def _lookup(self, scope: _Scope, name: str) -> _Scope | None:
        """Portee qui lie `name` vue depuis `scope` (None : builtin ou nom
        jamais lie). Le corps d'une classe n'est visible que de lui-meme."""
        s: _Scope | None = scope
        first = True
        while s is not None:
            if name in s.globals:
                return self._module_scope
            if (first or s.kind != "class") and name in s.locals \
                    and name not in s.nonlocals:
                return s
            first = False
            s = s.parent
        return None

    def _binding_scope(self, node: ast.AST) -> _Scope:
        name = node.id if isinstance(node, ast.Name) else node.arg  # type: ignore[attr-defined]
        scope = self._scope_of.get(id(node), self._module_scope)
        return self._lookup(scope, name) or self._module_scope

    def _is_builtin(self, node: ast.AST, name: str) -> bool:
        """`node` est le builtin `name` (type, object, super), jamais relie."""
        return (isinstance(node, ast.Name) and node.id == name and name not in self.aliases
                and self._lookup(self._scope_of.get(id(node), self._module_scope),
                                 name) is None)

    def _owner_scope(self, node: ast.AST) -> _Scope | None:
        """Portee de la fonction dont `node` (self / cls) est le premier
        parametre positionnel (hors staticmethod), si aucune autre liaison du
        nom dans cette portee ne lui retire ce statut."""
        if not (isinstance(node, ast.Name) and node.id in _OWNER_NAMES):
            return None
        s = self._binding_scope(node)
        if s.owner == node.id and node.id not in s.rebound:
            return s
        return None

    def _namedtuple_new(self, node: ast.AST) -> bool:
        """`node` est `P.__new__`, `P` lie une seule fois dans le fichier, par
        `P = NamedTuple(...)` ou `P = namedtuple(...)`."""
        return (isinstance(node, ast.Attribute) and node.attr == "__new__"
                and isinstance(node.value, ast.Name)
                and node.value.id in self._namedtuples)

    @staticmethod
    def _method_class(scope: _Scope | None) -> ast.ClassDef | None:
        """Classe dont `scope` (portee de fonction) est une methode."""
        if scope is not None and scope.parent is not None and scope.parent.kind == "class":
            return scope.parent.node  # type: ignore[return-value]
        return None

    def _collect_own_names(self, nodes: list[ast.AST]) -> None:
        """Classes du fichier, leurs familles (heritage local) et les noms
        prives que le module definit lui-meme : `self._x = ...`, `cls._x`,
        setattr(self, "_x", v), corps de classe, `def _x`, __slots__."""
        own: set[str] = set()
        classes: dict[str, list[ast.ClassDef]] = {}

        def from_target(t: ast.AST, value: ast.AST | None) -> None:
            if isinstance(t, ast.Name):
                own.add(t.id)
                if t.id == "__slots__" and value is not None:
                    elts = value.elts if isinstance(value, (ast.Tuple, ast.List, ast.Set)) \
                        else [value]
                    own.update(e.value for e in elts
                               if isinstance(e, ast.Constant) and isinstance(e.value, str))
            elif isinstance(t, (ast.Tuple, ast.List)):
                for e in t.elts:
                    from_target(e, None)

        for n in nodes:
            if (isinstance(n, ast.Assign) and len(n.targets) == 1
                    and isinstance(n.targets[0], ast.Name) and isinstance(n.value, ast.Call)
                    and self._resolve(n.value.func) in _NAMEDTUPLE_FACTORIES
                    and self._bind_count.get(n.targets[0].id) == 1):
                self._namedtuples.add(n.targets[0].id)
            if (isinstance(n, ast.Assign) and len(n.targets) == 1
                    and isinstance(n.targets[0], ast.Name) and isinstance(n.value, ast.Call)
                    and isinstance(n.value.func, ast.Attribute)
                    and n.value.func.attr == "__new__" and n.value.args
                    and self._owner_scope(n.value.args[0]) is not None):
                self._new_instances.add(n.targets[0].id)
            if isinstance(n, ast.ClassDef):
                classes.setdefault(n.name, []).append(n)
                for stmt in n.body:
                    if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        own.add(stmt.name)
                    elif isinstance(stmt, ast.Assign):
                        for t in stmt.targets:
                            from_target(t, stmt.value)
                    elif isinstance(stmt, ast.AnnAssign):
                        from_target(stmt.target, stmt.value)
            elif (isinstance(n, ast.Attribute) and not isinstance(n.ctx, ast.Load)
                  and self._owner_scope(n.value) is not None):
                own.add(n.attr)
            elif (isinstance(n, ast.Call) and len(n.args) >= 2
                  and (self._resolve(n.func) == "setattr"
                       or (isinstance(n.func, ast.Attribute) and n.func.attr == "__setattr__"
                           and self._is_builtin(n.func.value, "object")))
                  and self._owner_scope(n.args[0]) is not None
                  and isinstance(n.args[1], ast.Constant) and isinstance(n.args[1].value, str)):
                own.add(n.args[1].value)
        self._own_private = {x for x in own if _is_private(x) or _is_sunder(x)}
        self._local_classes = set(classes) - self._non_class_bound
        # Fonctions du module qui ne servent QUE de decorateur de classes du
        # fichier (`@auto_repr class P:`), liees une seule fois : leur premier
        # parametre est toujours une classe du module.
        decorators = {n.name for n in nodes
                      if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                      and self._scope_of.get(id(n)) is self._module_scope
                      and self._bind_count.get(n.name) == 1}
        as_class_deco = {id(d): d.id for n in nodes if isinstance(n, ast.ClassDef)
                         for d in n.decorator_list if isinstance(d, ast.Name)}
        self._class_decorators = (decorators & set(as_class_deco.values())) - {
            n.id for n in nodes if isinstance(n, ast.Name) and n.id in decorators
            and id(n) not in as_class_deco}
        for n in nodes:  # `for k in Couleur` / `for m in cls` : membres de la classe
            if (isinstance(n, (ast.For, ast.AsyncFor, ast.comprehension))
                    and isinstance(n.target, ast.Name)
                    and (self._owner_like(n.iter) or self._owner_scope(n.iter) is not None)):
                self._new_instances.add(n.target.id)
        # Familles : une classe et ses parentes / filles du fichier partagent
        # leurs chemins `self.x` (un attribut pose par la mere sert a la fille).
        family = {id(c): id(c) for cs in classes.values() for c in cs}

        def find(k: int) -> int:
            while family[k] != k:
                family[k] = family[family[k]]
                k = family[k]
            return k

        for cs in classes.values():
            for c in cs:
                for b in c.bases:
                    # class M(Base) ou class M(Holder.Base) (classe imbriquee)
                    base_name = (b.id if isinstance(b, ast.Name) else
                                 b.attr if isinstance(b, ast.Attribute)
                                 and self._imported_object(b) is None else None)
                    if base_name in classes:
                        for other in classes[base_name]:
                            family[find(id(c))] = find(id(other))
        self._class_family = {k: find(k) for k in family}
        self._classes_by_name = classes
        self._per_class_paths = self._methods_stay_home(nodes, classes)

    def _exposed(self, nodes: list[ast.AST],
                 classes: dict[str, list[ast.ClassDef]]) -> tuple[set[str], bool]:
        """Methodes des classes du fichier qu'un appel non lie peut recevoir
        avec un objet etranger comme self : `X.m`, `cls.m`, `type(x).m`,
        `x.__class__.m`, `<expr>.m` (tout recepteur autre que super()),
        getattr / attrgetter / methodcaller("m"). `self.m` et `X.m(self, ...)`
        dans une methode n n'exposent m que si n l'est (propagation). Vrai
        pour tout le fichier (second element) : `__dict__`, `.__func__`.
        Remplace, pour l'exemption de object.__setattr__(self, ...) et de
        Base.__init__(self), la condition « aucune methode du fichier
        n'est appelable non liee »."""
        if not classes:
            return set(), False
        methods = {s.name for cs in classes.values() for c in cs for s in c.body
                   if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef))
                   and not any(self._is_builtin(d, "staticmethod")
                               or self._is_builtin(d, "classmethod")
                               for d in s.decorator_list)}
        exposed: set[str] = set()
        edges: dict[str, set[str]] = {}
        # `X.m(self, ...)` : appel explicite sur le proprietaire.
        on_owner = {id(n.func): n.args[0] for n in nodes
                    if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                    and n.args and isinstance(n.args[0], ast.Name)
                    and n.args[0].id == "self" and self._is_owner(n.args[0])}

        def from_method(owner: ast.AST) -> str | None:
            scope = self._owner_scope(owner)
            fn = scope.node if scope is not None else None
            if (self._method_class(scope) is not None
                    and isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))):
                return fn.name
            return None

        for n in nodes:
            if isinstance(n, ast.Attribute) and n.attr in ("__func__", "__dict__"):
                return methods, True
            if isinstance(n, ast.Attribute) and n.attr in methods:
                v = n.value
                if isinstance(v, ast.Call) and self._is_owner(v):
                    continue  # super().m : lie a self (TypeError si etranger)
                if self._local_instance(v):
                    continue  # K().m, k = K() ; k.m : methode liee a l'instance
                owner = (v if isinstance(v, ast.Name) and v.id == "self"
                         and self._is_owner(v) else on_owner.get(id(n)))
                caller = from_method(owner) if owner is not None else None
                if caller is not None:
                    edges.setdefault(caller, set()).add(n.attr)
                else:
                    exposed.add(n.attr)
            elif isinstance(n, ast.Call) and self._resolve(n.func) in (
                    "getattr", "operator.attrgetter", "operator.methodcaller"):
                for a in n.args:
                    if isinstance(a, ast.Constant) and isinstance(a.value, str):
                        exposed |= methods & set(a.value.split("."))
        todo = list(exposed)
        while todo:
            for m in edges.get(todo.pop(), ()):
                if m not in exposed:
                    exposed.add(m)
                    todo.append(m)
        return exposed, False

    def _local_instance(self, node: ast.AST) -> bool:
        """`K(...)`, ou un nom lie une seule fois par `k = K(...)`, K une classe
        du fichier liee une fois, sans __new__ ni mot-cle (metaclass) : une
        instance, dont les methodes sont liees (jamais la classe elle-meme)."""
        if isinstance(node, ast.Name):
            scope = self._lookup(self._scope_of.get(id(node), self._module_scope), node.id)
            if scope is None or node.id in scope.params:
                return False
            ats = self._bind_at.get((id(scope), node.id)) or []
            node = self._assign_value.get(id(ats[0])) if len(ats) == 1 else None
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and self._bind_count.get(node.func.id) == 1):
            return False
        todo, seen = [node.func.id], set()
        while todo:  # la classe et ses parentes du fichier
            name = todo.pop()
            classes = self._classes_by_name.get(name, [])
            if name in seen or (not classes and name == node.func.id):
                continue
            seen.add(name)
            for c in classes:
                if c.keywords or any(isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef))
                                     and s.name == "__new__" for s in c.body):
                    return False
                todo.extend(b.id for b in c.bases if isinstance(b, ast.Name))
        return node.func.id in seen

    def _method_exposed(self, scope: _Scope | None) -> bool:
        """La methode dont `scope` est la portee peut etre appelee non liee
        avec un objet etranger (voir _exposed) ; une lambda l'est toujours."""
        fn = scope.node if scope is not None else None
        return (self._exposed_all or not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))
                or fn.name in self._exposed_methods)

    def _methods_stay_home(self, nodes: list[ast.AST],
                           classes: dict[str, list[ast.ClassDef]]) -> bool:
        """Vrai si aucune methode d'une classe du fichier ne peut recevoir un
        objet d'une autre classe : sinon `X.poke(self)` (methode non liee) ou
        une fonction `def f(self)` greffee lirait le `self.s` d'une autre
        classe. Les chemins `self.x` ne sont alors cles par classe que si
        chaque classe n'est nommee que pour etre derivee, instanciee, testee
        (isinstance, except, raise, annotation) ou lue sur un attribut qui
        n'est pas une de ses methodes, et si toute fonction a `self`/`cls`
        est une methode. Sinon : une seule famille pour tout le fichier.
        Une @staticmethod / @classmethod n'est pas comptee : appelee par la
        classe (`X.parse(...)`, `cls.build(...)`, `type(self).norm(...)`),
        elle ne recoit jamais un objet etranger comme self. Une classe passee
        a `field(default_factory=X)` ou `defaultdict(X)` n'est qu'instanciee."""
        if not classes:
            return True
        methods = {s.name for cs in classes.values() for c in cs for s in c.body
                   if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef))
                   and not any(self._is_builtin(d, "staticmethod")
                               or self._is_builtin(d, "classmethod")
                               for d in s.decorator_list)}
        ok_refs: set[int] = set()

        def allow(expr: ast.AST | None) -> None:
            if expr is not None:
                ok_refs.update(id(x) for x in ast.walk(expr) if isinstance(x, ast.Name))

        for n in nodes:
            if isinstance(n, ast.ClassDef):
                for b in n.bases:
                    allow(b)
                    if not self._known_base(b, classes):
                        return False  # class M(f()) / B = Base : famille inconnue
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                inner = self._def_scope.get(id(n))
                if inner is not None and inner.owner and self._method_class(inner) is None:
                    return False  # def f(self) hors classe : greffable partout
                if not isinstance(n, ast.Lambda):
                    allow(n.returns)
            elif isinstance(n, ast.arg):
                allow(n.annotation)
            elif isinstance(n, ast.AnnAssign):
                allow(n.annotation)
            elif isinstance(n, ast.ExceptHandler):
                allow(n.type)
            elif isinstance(n, ast.Raise):
                allow(n.exc if isinstance(n.exc, ast.Name) else None)
            elif isinstance(n, ast.Call):
                fname = self._resolve(n.func)
                if isinstance(n.func, ast.Name):
                    ok_refs.add(id(n.func))  # X(...) : instanciation
                if fname in ("isinstance", "issubclass", "super"):
                    for a in n.args[1:] if fname != "super" else n.args[:1]:
                        allow(a)
                # field(default_factory=X), defaultdict(X) : X() sans argument.
                if fname in ("dataclasses.field", "pydantic.Field"):
                    for k in n.keywords:
                        if k.arg == "default_factory" and isinstance(k.value, ast.Name):
                            ok_refs.add(id(k.value))
                elif (fname == "collections.defaultdict" and n.args
                      and isinstance(n.args[0], ast.Name)):
                    ok_refs.add(id(n.args[0]))
                if fname in ("getattr", "operator.attrgetter", "operator.methodcaller") and any(
                        isinstance(a, ast.Constant) and isinstance(a.value, str)
                        and methods & set(a.value.split(".")) for a in n.args):
                    return False  # getattr(K, "m") / attrgetter("m") : methode non liee
            elif isinstance(n, ast.Attribute) and n.attr == "__func__":
                return False  # inst.m.__func__ : la fonction de la methode
            elif isinstance(n, ast.Attribute) and n.attr in methods:
                v = n.value
                if ((isinstance(v, ast.Name) and (v.id in classes or v.id == "cls"))
                        or self._owner_like(v)
                        or (isinstance(v, ast.Call) and self._is_builtin(v.func, "type"))
                        or (isinstance(v, ast.Attribute) and v.attr == "__class__")):
                    # X.m / cls.m / type(self).m / type(inst).m / inst.__class__.m
                    return False
            elif (isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
                  and n.attr == "__dict__" and n.value.id in classes):
                return False  # K.__dict__["m"] : methode non liee
            elif isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name):
                ok_refs.add(id(n.value))  # X.CONSTANTE
        return not any(isinstance(n, ast.Name) and n.id in classes
                       and isinstance(n.ctx, ast.Load) and id(n) not in ok_refs
                       for n in nodes)

    def _star_all(self, node: ast.ImportFrom) -> set[str]:
        """Chaines du `__all__` (niveau module) du fichier vise par un import
        relatif `*` ; un __all__ non constant compte comme tests (prudence)."""
        root = self.report.module_path
        pkg = _local_file(root, pathlib.Path(self.src), node.level, node.module or "")
        if pkg is None and not node.module:
            pkg = _root_package(root, pathlib.Path(self.src), node.level)  # module.py
        if pkg is None:
            return set()
        try:
            tree = ast.parse(pkg.read_bytes())
        except (OSError, SyntaxError, ValueError):
            return set()
        if pkg.name == "__init__.py" and not _same_dir(pkg.parent, root) and any(
                (pkg.parent / d).is_dir() or (pkg.parent / (d + ".py")).is_file()
                for d in NON_PROD_PACKAGES):
            # pkg/tests/ : un autre fichier peut ajouter 'tests' au __all__
            # du paquet, et l'etoile importerait pkg.tests en production
            # (core/registry.py refuse aussi ce dossier a tout niveau, en
            # defense en profondeur ; le linter refuse des le gate).
            return set(NON_PROD_PACKAGES)
        if _literal_all(tree) is _ALL_NAMES:
            return set(NON_PROD_PACKAGES)  # `__all__[0:0] = [...]` : non suivi
        found: set[str] = set()
        for n in ast.walk(tree):
            targets = (n.targets if isinstance(n, ast.Assign)
                       else [n.target] if isinstance(n, (ast.AugAssign, ast.AnnAssign)) else [])
            if any(isinstance(t, ast.Name) and t.id == "__all__" for t in targets):
                values = [getattr(n, "value", None)]
            elif (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                  and isinstance(n.func.value, ast.Name) and n.func.value.id == "__all__"):
                values = list(n.args)  # __all__.append("x") / extend([...])
            else:
                continue
            for value in values:
                elts = (value.elts if isinstance(value, (ast.List, ast.Tuple, ast.Set))
                        else [value])
                if not all(isinstance(e, ast.Constant) and isinstance(e.value, str)
                           for e in elts):
                    return set(NON_PROD_PACKAGES)
                found.update(e.value for e in elts)  # type: ignore[attr-defined]
        return found

    def _local_bindings_of(self, path: pathlib.Path, package: bool | str,
                           truncated: list[tuple[pathlib.Path, str]]) -> dict[str, str]:
        """_local_bindings memorise pour ce fichier (le resultat ne depend que
        du fichier vise : un seul calcul quel que soit le nombre de noms
        importes)."""
        key = (path, package)
        if key not in self._local_memo:
            trunc: list[tuple[pathlib.Path, str]] = []
            got = _local_bindings(path, self.report.module_path, trunc, package,
                                  self._local_asts)
            self._local_memo[key] = (got, trunc)
        got, trunc = self._local_memo[key]
        truncated += trunc
        return got

    def _bind_local_import(self, node: ast.ImportFrom, alias: ast.alias,
                           key: tuple[int, str] | None = None) -> bool:
        """Import relatif suivi dans le fichier du module qu'il vise. Vrai si
        le nom est lie ici a l'import que ce fichier fait (`from .aide import
        os` == `import os` ; `from .aide import *` reprend ses imports). Un
        sous-fichier (`from . import aide`) garde ses imports pour _resolve
        (`aide.os.system` == `os.system`) ; le nom reste local (Faux). `key` :
        (noeud, nom) de l'import ecrit, quand `node` est l'import relatif
        equivalent d'un import absolu d'un fichier du module (voir
        _absolute_own)."""
        root = self.report.module_path
        src = pathlib.Path(self.src)
        key = key or (id(node), alias.name)
        pkg = _local_file(root, src, node.level, node.module or "")
        truncated: list[tuple[pathlib.Path, str]] = []
        init = _root_package(root, src, node.level) if pkg is None and not node.module else None
        if init is not None and init != src and (
                alias.name == "*" or _local_file(root, src, node.level, alias.name) is None
                or alias.name in _local_names(init, self._local_asts, truncated)):
            # `from . import x` hors de module.py : x est d'abord ce que
            # module.py (paquet de la racine) lie sous ce nom.
            pkg = init
        mod = (node.module or "") if alias.name == "*" else ".".join(
            x for x in (node.module, alias.name) if x)
        ns = _local_namespace(root, src, node.level, mod)
        if ns is not None:
            truncated.append((ns, _NAMESPACE_CAUSE))
        got = (self._local_bindings_of(pkg, "*" if alias.name == "*" else False, truncated)
               if pkg is not None else {})
        if (pkg is not None and pkg == init and alias.name != "*"
                and _local_file(root, src, node.level, alias.name) is not None
                and (alias.name in got or any(k.startswith(alias.name + ".") for k in got))):
            # module.py lie ce nom a un import ou a un autre fichier, et un
            # fichier du module le porte : Python donne l'un ou l'autre.
            truncated.append((init, f"module.py (paquet de la racine) lie '{alias.name}' a un "
                                    f"import ou a un autre fichier alors qu'un fichier du "
                                    f"module porte ce nom : Python donne l'un ou l'autre selon "
                                    f"l'ordre des imports"))
        if truncated:
            self._local_truncated.setdefault(key, truncated[0])

        def cycle(target: str) -> tuple[pathlib.Path, str]:
            return (pkg or src, _MULTI_CAUSE if target.startswith(_MULTI_MARK) else
                    "nom lie a travers un cycle d'imports de fichiers entiers (a.b.a)")

        if alias.name == "*":
            star = self._star_targets.setdefault(id(node), {})
            for name, target in got.items():
                head, dot, rest = name.partition(".")
                if dot:
                    # pkg/__init__.py lie un fichier du module (`sub.json`) :
                    # `sub` est ce fichier, suivi comme `from . import sub`.
                    self._local_submodules.add(head)
                    self._star_heads.add(head)
                    mods = dict(self._local_mods.get(head, {}))  # copie : peut etre partage
                    mods[rest] = target
                    self._local_mods[head] = mods
                    self.aliases.setdefault(head, "." + head)
                else:
                    if target.startswith(_CYCLE_MARK):
                        self._local_truncated.setdefault(key, cycle(target))
                    self.aliases[name] = star[name] = target
                if not target.startswith(_CYCLE_MARK):
                    self._module_heads.add(target.split(".", 1)[0])
            return True
        if alias.name in got:
            target = got[alias.name]
            if target.startswith(_CYCLE_MARK):
                self._local_truncated.setdefault(key, cycle(target))
                return False
            self.aliases[alias.asname or alias.name] = target
            self._module_heads.add(target.split(".", 1)[0])
            return True
        # `from .aide import outil` quand aide.py fait `from . import outil` :
        # le fichier outil.py, avec ce qu'il importe.
        mods = {k[len(alias.name) + 1:]: v for k, v in got.items()
                if k.startswith(alias.name + ".")}
        sub = _local_file(root, src, node.level,
                          ".".join(p for p in (node.module, alias.name) if p))
        if (sub is not None and sub != pkg) or mods:
            # Un fichier du module (pas un objet qu'il definit) : ses noms
            # prives restent les siens (`aide._normaliser`).
            self._local_submodules.add(alias.asname or alias.name)
            if sub is not None and sub != pkg:
                mods.update(self._local_bindings_of(sub, True, truncated))
            if truncated:
                self._local_truncated.setdefault(key, truncated[0])
            if mods:
                self._local_mods[alias.asname or alias.name] = mods
                self._module_heads.update(t.split(".", 1)[0] for t in mods.values()
                                          if not t.startswith(_CYCLE_MARK))
        return False

    def _known_base(self, base: ast.AST, classes: dict[str, list[ast.ClassDef]]) -> bool:
        """Base de classe dont la famille est connue : classe du fichier
        (`Base`, `Holder.Base`), nom importe (`BaseModule`, `enum.Enum`,
        `Generic[T]`) ou builtin (`object`, `Exception`). Pas une variable
        (`B = Base`) ni un appel (`class M(fabrique())`)."""
        if isinstance(base, ast.Subscript):
            base = base.value
        if isinstance(base, ast.Name):
            return (base.id in classes or base.id in self.aliases
                    or self._is_builtin(base, base.id))
        if isinstance(base, ast.Attribute):
            head: ast.AST = base
            while isinstance(head, ast.Attribute):
                head = head.value
            return (self._imported_object(base) is not None
                    or (isinstance(head, ast.Name) and (head.id in classes
                                                         or head.id in self.aliases)))
        return False

    @staticmethod
    def _from_target(mod: str, level: int, name: str) -> str:
        """Nom qualifie lie par `from mod import name`. Un nom de module
        sensible (os, subprocess, httpx...) designe CE module, quel que soit
        celui qui le reexporte : `from logging import os` == `import os`.
        Import relatif : un marqueur local ('.' en tete, `.aide.code`,
        `.profile`), qui n'egale jamais un module absolu (un fichier du
        module nomme profile.py, site.py ou inspect.py n'est pas la stdlib) ;
        un nom que le fichier vise lie a un import est resolu avant (voir
        _bind_local_import)."""
        if level:
            return "." * level + (f"{mod}." if mod else "") + name
        if name in _REEXPORT_MODULE_NAMES and mod:
            return name
        return f"{mod}.{name}" if mod else name

    def _relative_target(self, node: ast.ImportFrom, alias: ast.alias) -> str:
        """Nom lie par un import relatif que _bind_local_import n'a pas suivi :
        marqueur local (_from_target) pour un fichier du module (`from .
        import profile`, profile.py) ou un nom ordinaire ; le nom nu d'un
        module sensible qu'aucun fichier ne porte (`from .aide import os`,
        sans aide/os.py) reste ce module, par prudence."""
        if (alias.name in _REEXPORT_MODULE_NAMES
                and (alias.asname or alias.name) not in self._local_submodules):
            return alias.name
        return self._from_target(node.module or "", node.level, alias.name)

    # -------- A025 : ce qui est atteint depuis le contexte
    def _name_key(self, node: ast.AST) -> tuple:
        """Cle d'un nom (ast.Name ou parametre ast.arg) : la portee qui le lie."""
        name = node.id if isinstance(node, ast.Name) else node.arg  # type: ignore[attr-defined]
        tag = self._flow_tag(node)
        return (id(self._binding_scope(node)), name, tag) if tag else (
            id(self._binding_scope(node)), name)

    def _path_key(self, node: ast.Attribute) -> tuple | None:
        """Cle d'un chemin pointe `a.b.c` : la portee qui lie `a` ; pour
        `self.x` (proprietaire), la famille de sa classe, ou une famille
        unique pour tout le fichier si une methode peut changer de classe
        (voir _methods_stay_home)."""
        dotted = self._dotted(node)
        if dotted is None:
            return None
        head: ast.AST = node
        while isinstance(head, ast.Attribute):
            head = head.value
        owner = self._owner_scope(head)
        if owner is not None:
            klass = self._method_class(owner)
            if klass is not None and self._per_class_paths:
                return ("c", self._class_family.get(id(klass), id(klass)), dotted)
            return ("c", 0, dotted)
        tag = self._flow_tag(head)
        return ("s", id(self._binding_scope(head)), dotted, tag) if tag else (
            "s", id(self._binding_scope(head)), dotted)

    def _collect_ctx_refs(self, nodes: list[ast.AST]) -> None:
        """Noms et chemins qui designent le contexte ou un objet atteint
        depuis lui, par portee mais sans tenir compte de l'ordre : `ctx`, le
        parametre contexte des hooks, un parametre annote Context /
        ScopedHttpClient..., `self._ctx`, puis tout nom ou attribut affecte
        depuis l'un d'eux (`s = ctx.http_session`, `self.s = s`), et les
        porteurs (`h = [ctx.http_session]`, `d[k] = ctx.config`)."""
        names, paths = self._ctx_names, self._ctx_paths
        # Hooks des seules classes derivees de BaseModule (directement ou par
        # une classe locale) : un `def run(self, job)` d'une autre classe
        # n'a pas de contexte.
        classes = [n for n in nodes if isinstance(n, ast.ClassDef)]
        modules: set[str] = set()
        for _ in range(3):
            for c in classes:
                if any(self._resolve(b) == "core.sdk.BaseModule"
                       or (isinstance(b, ast.Name) and b.id in modules) for b in c.bases):
                    modules.add(c.name)
        for c in classes:
            if c.name not in modules:
                continue
            for fn in c.body:
                if (isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))
                        and fn.name in _CTX_HOOK_POSITIONS):
                    pos = [*fn.args.posonlyargs, *fn.args.args]
                    i = _CTX_HOOK_POSITIONS[fn.name]
                    if len(pos) > i:
                        names.add(self._name_key(pos[i]))
        # Une classe du fichier nommee comme un type du moteur (`class
        # RateBucket`) n'en est pas un, sauf importee de core.*.
        local_types = frozenset(t for t in _CTX_TYPE_NAMES if t in self._bind_count
                                and not self.aliases.get(t, "").startswith("core."))
        for n in nodes:
            if isinstance(n, ast.arg) and _mentions_ctx_type(n.annotation, local_types):
                names.add(self._name_key(n))
            elif (isinstance(n, ast.AnnAssign)
                  and _mentions_ctx_type(n.annotation, local_types)):
                self._ctx_bind(n.target)
        sets = (names, paths, self._holder_names, self._holder_paths,
                self._nholder_names, self._nholder_paths)
        for _ in range(6):  # propagation jusqu'a stabilite (chaines courtes)
            before = tuple(len(s) for s in sets)
            for n in nodes:
                pairs: list[tuple[ast.AST, ast.AST]] = []
                iters: list[tuple[ast.AST, ast.AST]] = []
                if isinstance(n, ast.Assign):
                    # `session, results = ctx.http_session, {}` : element par element.
                    pairs = [p for t in n.targets for p in _assign_pairs(t, n.value)]
                elif isinstance(n, (ast.AnnAssign, ast.NamedExpr)) and n.value is not None:
                    pairs = [(n.target, n.value)]
                elif isinstance(n, (ast.For, ast.AsyncFor, ast.comprehension)):
                    iters = [(n.target, n.iter)]
                elif isinstance(n, ast.withitem) and n.optional_vars is not None:
                    pairs = [(n.optional_vars, n.context_expr)]
                elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                    a = n.args
                    pos = [*a.posonlyargs, *a.args]
                    pairs = list(zip(pos[len(pos) - len(a.defaults):], a.defaults))
                    pairs += [(p, d) for p, d in zip(a.kwonlyargs, a.kw_defaults)
                              if d is not None]
                elif (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                      and n.func.attr in _CONTAINER_FILLERS):
                    # l.append(ctx.x), d.update(ctx.config) : `l`, `d` porteurs.
                    # append / add / insert / setdefault et les mots-cles
                    # rangent la valeur ; extend / update ses elements.
                    spread = n.func.attr in ("extend", "update")
                    kind = _strictest([
                        *(self._contents_kind([(v, False)])
                          for v in (*(k.value for k in n.keywords),
                                    *(() if spread else n.args))),
                        *(self._contents_kind([(v, True)]) for v in (n.args if spread else ())),
                    ])
                    if kind:
                        self._ctx_bind_holder(n.func.value, kind)
                elif isinstance(n, ast.AugAssign):
                    # l += [ctx.http_session] : `l` porteur (comme extend).
                    kind = self._contents_kind([(n.value, True)])
                    if kind:
                        self._ctx_bind_holder(n.target, kind)
                elif isinstance(n, ast.Match) and (self._reached(n.subject)
                                                   or self._holder(n.subject)):
                    # match ctx.http_session: case s: / case K(x=s): s atteint.
                    for case in n.cases:
                        for p in ast.walk(case.pattern):
                            name = getattr(p, "name", None) or getattr(p, "rest", None)
                            if isinstance(name, str):
                                scope = self._scope_of.get(id(p), self._module_scope)
                                bound = self._lookup(scope, name) or self._module_scope
                                self._ctx_names.add((id(bound), name))
                for target, value in pairs:
                    if self._reached(value):
                        self._ctx_bind(target)
                    else:
                        kind = self._holder_kind(value)
                        if kind:
                            self._ctx_bind_holder(target, kind)
                for target, it in iters:
                    for t, source in self._iter_sources(target, it):
                        self._bind_element(t, source)
            if tuple(len(s) for s in sets) == before:
                break

    def _ctx_bind(self, target: ast.AST) -> None:
        """`target` recoit une valeur atteinte depuis ctx."""
        if isinstance(target, (ast.Name, ast.arg)):
            self._ctx_names.add(self._name_key(target))
        elif isinstance(target, (ast.Tuple, ast.List)):
            for elt in target.elts:
                self._ctx_bind(elt)
        elif isinstance(target, ast.Starred):
            self._ctx_bind(target.value)
        elif isinstance(target, ast.Attribute):
            for key in (self._path_key(target), self._class_store_key(target)):
                if key:
                    self._ctx_paths.add(key)
        elif isinstance(target, ast.Subscript):
            # d["s"] = ctx.http_session : `d` porte une valeur du contexte.
            self._ctx_bind_holder(target.value, 1)

    def _class_store_key(self, target: ast.Attribute) -> tuple | None:
        """`cls.s = ...`, `type(self).s = ...`, `Module.s = ...` : un
        attribut de classe, lu ensuite comme `self.s` par les instances."""
        v = target.value
        klasses: list[ast.ClassDef] = []
        if isinstance(v, ast.Name) and v.id in self._local_classes and self._owner_like(v):
            klasses = self._classes_by_name.get(v.id, [])
        else:
            owner = (v if isinstance(v, ast.Name) and v.id == "cls"
                     else v.args[0] if isinstance(v, ast.Call) and self._owner_like(v)
                     else v.value if isinstance(v, ast.Attribute) and self._owner_like(v)
                     else None)
            scope = self._owner_scope(owner) if owner is not None else None
            klass = self._method_class(scope)
            klasses = [klass] if klass is not None else []
        if not klasses:
            return None
        if not self._per_class_paths:
            return ("c", 0, f"self.{target.attr}")
        k = klasses[0]
        return ("c", self._class_family.get(id(k), id(k)), f"self.{target.attr}")

    def _ctx_bind_holder(self, target: ast.AST, kind: int = 1) -> None:
        """`target` recoit un conteneur neuf : porteur de niveau 1 (ses
        elements sont atteints) ou 2 (ses elements sont des porteurs de
        niveau 1, des conteneurs neufs eux aussi)."""
        names, paths = ((self._holder_names, self._holder_paths) if kind == 1
                        else (self._nholder_names, self._nholder_paths))
        if isinstance(target, (ast.Name, ast.arg)):
            names.add(self._name_key(target))
        elif isinstance(target, ast.Attribute):
            for key in (self._path_key(target), self._class_store_key(target)):
                if key:
                    paths.add(key)
        elif isinstance(target, (ast.Tuple, ast.List, ast.Starred)):
            # a, b = [ctx.x, y] : elements du porteur (atteints au niveau 1).
            elts = [target.value] if isinstance(target, ast.Starred) else target.elts
            for elt in elts:
                if kind == 1:
                    self._ctx_bind(elt)
                else:
                    self._ctx_bind_holder(elt, 1)
        elif isinstance(target, ast.Subscript):
            # c[k] = <porteur> : `c` contient des porteurs (niveau 2 ; un
            # niveau plus profond est compte 2, ses elements lus atteints).
            self._ctx_bind_holder(target.value, 2)
        elif (isinstance(target, ast.Call) and isinstance(target.func, ast.Attribute)
              and target.func.attr in _HOLDER_ITEM_METHODS):
            # d.setdefault("k", []).append(ctx.config) : `d` contient un porteur.
            self._ctx_bind_holder(target.func.value, 2)

    def _bind_element(self, target: ast.AST, container: ast.AST) -> None:
        """`target` recoit un element de `container` (for, comprehension)."""
        kind = self._holder_kind(container)
        if kind == 1 or self._reached(container):
            self._ctx_bind(target)
        elif kind == 2:
            self._ctx_bind_holder(target, 1)

    def _iter_sources(self, target: ast.AST, it: ast.AST) -> list[tuple[ast.AST, ast.AST]]:
        """Couples (cible, conteneur dont elle recoit un element) d'une boucle :
        `for i, job in enumerate(jobs)`, `for k, v in d.items()`, `for a, b in
        zip(h1, h2)` lient chaque nom a sa source (l'indice et la cle ne
        portent rien) ; sinon la cible entiere recoit un element de `it`."""
        if (isinstance(target, (ast.Tuple, ast.List)) and isinstance(it, ast.Call)
                and not any(isinstance(e, ast.Starred) for e in (*target.elts, *it.args))):
            elts, func = target.elts, it.func
            if (self._is_builtin(func, "enumerate") and it.args and len(elts) == 2):
                return [(elts[1], it.args[0])]
            if (isinstance(func, ast.Attribute) and func.attr == "items" and not it.args
                    and not it.keywords and len(elts) == 2):
                return [(elts[1], func.value)]
            if self._is_builtin(func, "zip") and len(elts) == len(it.args):
                return list(zip(elts, it.args))
        return [(target, it)]

    def _ctx_by_convention(self, node: ast.Name) -> bool:
        """`ctx` designe le contexte par convention du SDK (parametre, nom
        libre ou global), sauf s'il est lie dans sa portee autrement que comme
        parametre (`with localcontext() as ctx`, `ctx = {...}` dans une
        fonction de rendu) : le suivi ordinaire s'applique alors (atteint si
        la valeur l'est : `ctx = self._ctx`)."""
        scope = self._scope_of.get(id(node), self._module_scope)
        s = self._lookup(scope, node.id)
        if self._flow_tag(node):
            return False  # `ctx = dict(ctx)` puis `ctx["titre"] = ...` : la copie
        return s is None or node.id in s.params or node.id not in s.rebound

    def _reached(self, node: ast.AST | None) -> bool:
        """Vrai si l'expression designe le contexte ou un objet atteint depuis
        lui par attributs, indices, elements d'un porteur de niveau 1,
        type()/getattr()/copie superficielle. Un conteneur litteral n'est pas
        atteint : c'est un objet neuf (voir _holder_kind)."""
        while node is not None:
            if isinstance(node, (ast.NamedExpr, ast.Starred, ast.Await)):
                node = node.value
            elif isinstance(node, ast.Subscript):
                if self._holder_kind(node.value) == 1:
                    return True  # element d'un porteur
                node = node.value  # niveau 2 : l'element est un porteur neuf
            elif isinstance(node, ast.Attribute):
                key = self._path_key(node)
                if key is not None and (key in self._ctx_paths or key[2] in _CTX_ANY_PATHS):
                    return True
                node = node.value
            elif isinstance(node, ast.Name):
                return ((node.id in _CTX_ANY_NAMES and self._ctx_by_convention(node))
                        or self._name_key(node) in self._ctx_names)
            elif isinstance(node, ast.IfExp):
                return self._reached(node.body) or self._reached(node.orelse)
            elif isinstance(node, ast.BoolOp):
                return any(self._reached(v) for v in node.values)
            elif isinstance(node, ast.Call):
                if (isinstance(node.func, ast.Attribute)
                        and node.func.attr in _HOLDER_ITEM_METHODS
                        and self._holder_kind(node.func.value) == 1):
                    return True  # h.get("s"), h.pop()
                name = self._resolve(node.func)
                if (name in _HOLDER_ITEM_CALLS and node.args
                        and self._holder_kind(node.args[0]) == 1):
                    return True  # next(iter(h))
                if name not in _CTX_PASSTHROUGH_CALLS or not node.args:
                    return False
                node = node.args[0]
            else:
                return False
        return False

    def _holder(self, node: ast.AST | None) -> bool:
        """Vrai si l'expression est un porteur (voir _holder_kind)."""
        return self._holder_kind(node) != 0

    def _contents_kind(self, items: Iterable[tuple[ast.AST, bool]]) -> int:
        """Niveau de porteur d'un conteneur neuf d'apres son contenu, couples
        (valeur, etalee) : une valeur atteinte donne 1, un porteur 2 ; une
        valeur etalee (`*h`, `**h`, extend) garde le niveau de ses elements."""
        kinds: list[int] = []
        for value, spread in items:
            if self._reached(value):
                kinds.append(1)
            elif spread:
                kinds.append(self._holder_kind(value))
            elif self._holder_kind(value):
                kinds.append(2)
        return _strictest(kinds)

    def _holder_kind(self, node: ast.AST | None) -> int:
        """Niveau de porteur de l'expression : 0 (aucun) ; 1 (conteneur neuf
        dont des elements sont atteints depuis ctx : `[ctx.http_session]`,
        `{"k": ctx.config["k"]}`, nom ou chemin qui en a recu un, copie
        superficielle, vue) ; 2 (ses elements sont des porteurs de niveau 1 :
        `[{"token": ctx.config["t"]}]` ; modifier `jobs[0]["status"]` est
        permis, pas `jobs[0]["token"]...`)."""
        if isinstance(node, (ast.NamedExpr, ast.Await, ast.Starred)):
            return self._holder_kind(node.value)  # [*h] : copie du porteur
        if isinstance(node, ast.Name):
            key = self._name_key(node)
            return 1 if key in self._holder_names else 2 if key in self._nholder_names else 0
        if isinstance(node, ast.Attribute):
            key = self._path_key(node)
            if key is None:
                return 0
            return 1 if key in self._holder_paths else 2 if key in self._nholder_paths else 0
        if isinstance(node, ast.Subscript):
            return 1 if self._holder_kind(node.value) == 2 else 0
        if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
            return self._contents_kind((e.value, True) if isinstance(e, ast.Starred)
                                       else (e, False) for e in node.elts)
        if isinstance(node, ast.Dict):
            return self._contents_kind((v, k is None) for k, v in zip(node.keys, node.values))
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp)):
            return self._contents_kind([(node.elt, False)])
        if isinstance(node, ast.DictComp):
            return self._contents_kind([(node.value, False)])
        if isinstance(node, ast.IfExp):
            return _strictest([self._holder_kind(node.body), self._holder_kind(node.orelse)])
        if isinstance(node, ast.BoolOp):
            return _strictest([self._holder_kind(v) for v in node.values])
        if isinstance(node, ast.Call):
            # list(h), dict(h), zip(a, h), h.copy(), h.values(), h.items()
            # (`dict(ctx.config)` reste une copie libre : seul un porteur
            # copie reste un porteur.) Element d'un porteur de niveau 2
            # (`h.get(k)`, `next(iter(h))`) : porteur de niveau 1.
            func = node.func
            name = self._resolve(func)
            if name in _HOLDER_COPY_CALLS:
                return _strictest([self._holder_kind(a) for a in node.args])
            if isinstance(func, ast.Attribute) and func.attr in _HOLDER_VIEW_METHODS:
                return self._holder_kind(func.value)
            if isinstance(func, ast.Attribute) and func.attr in _HOLDER_ITEM_METHODS:
                return 1 if self._holder_kind(func.value) == 2 else 0
            if name in _HOLDER_ITEM_CALLS and node.args:
                return 1 if self._holder_kind(node.args[0]) == 2 else 0
        return 0

    def _shadowed(self, node: ast.AST) -> bool:
        """Tete d'un nom pointe (`json`, `types[0]`) liee dans une portee de
        fonction autrement que par un import, un alias de module ou un
        parametre (`json = resp.json()`, `types = [...]`) : une
        variable locale, pas l'objet importe du meme nom (non affectee, elle
        leve UnboundLocalError, sans repli sur le module)."""
        while isinstance(node, ast.Attribute):
            node = node.value
        if not isinstance(node, ast.Name):
            return False
        s = self._lookup(self._scope_of.get(id(node), self._module_scope), node.id)
        # Un parametre reste l'objet importe : `def f(json=json)` le recoit
        # par sa valeur par defaut ; une variable de comprehension aussi
        # (`for json in [json]` y lit l'import de la portee englobante).
        return (s is not None and s.kind == "function"
                and node.id not in s.params
                and (id(s), node.id) not in self._import_bound
                and node.id not in self._alias_assigned)

    def _imported_object(self, node: ast.AST, *, shadow: bool = True) -> str | None:
        """Nom qualifie si `node` designe un objet importe (module, classe ou
        fonction d'un autre module, alias compris), sinon None. Une variable
        locale qui masque un import n'en est pas un (voir _shadowed), sauf
        avec shadow=False. `getattr(<import>, "x")`, `operator.attrgetter("x")
        (<import>)` et `(t := <import>.x)` valent `<import>.x`."""
        while isinstance(node, ast.NamedExpr):
            node = node.value
        if isinstance(node, ast.Call):
            inner = self._getattr_parts(node)
            if inner is None:
                return None
            base = self._imported_object(inner[0])
            return f"{base}.{inner[1]}" if base else None
        if shadow and self._shadowed(node):
            return None
        resolved = self._resolve(node)
        if (resolved and not resolved.startswith(("?", "."))
                and resolved.split(".", 1)[0] in self._module_heads):
            return resolved
        return None

    def _getattr_parts(self, node: ast.Call) -> tuple[ast.AST, str] | None:
        """(objet, nom) d'un `getattr(objet, "nom"[, defaut])` ou d'un
        `operator.attrgetter("nom")(objet)` constants : la valeur est
        `objet.nom`."""
        if (self._is_builtin(node.func, "getattr") and len(node.args) in (2, 3)
                and not node.keywords and isinstance(node.args[1], ast.Constant)
                and isinstance(node.args[1].value, str)):
            return node.args[0], node.args[1].value
        func = node.func
        if (isinstance(func, ast.Call) and len(func.args) == 1 and not func.keywords
                and len(node.args) == 1 and not node.keywords
                and isinstance(func.args[0], ast.Constant) and isinstance(func.args[0].value, str)
                and self._resolve(func.func) == "operator.attrgetter"):
            return node.args[0], func.args[0].value
        return None

    def _check_ctx_mutation(self, node: ast.AST, base: ast.AST, what: Callable[[], str],
                            attr: str | None = None) -> None:
        """Production : ni le contexte (ni ce qu'il porte) ni un objet importe
        ne sont modifies — `ctx.http_session.allowed_hosts = ...`,
        `RobotFileParser.can_fetch = ...` changeraient la politique reseau de
        tout le moteur. Par le nom aussi, quel que soit le chemin suivi
        (fonction d'aide, methode non liee) : `allowed_hosts` partout, les
        champs du contexte sur tout objet autre que self/cls. `what` rend le
        texte du message (calcule seulement en cas de refus)."""
        if self.is_test:
            return
        if attr in ENGINE_PUBLIC_ATTRS or (attr in CTX_FIELD_ATTRS
                                           and not self._is_owner(base)):
            self._emit("A025", node,
                       f"modification de '{what()}' interdite : '{attr}' est un attribut "
                       f"du contexte ou du client HTTP du moteur")
            return
        if self._reached(base):
            self._emit("A025", node,
                       f"modification de '{what()}' interdite : le contexte (ctx) et "
                       f"ce qu'il porte sont en lecture seule")
            return
        imported = self._imported_object(base)
        if imported:
            self._emit("A025", node,
                       f"modification de '{what()}' interdite : un module ne modifie pas "
                       f"un objet qu'il importe ('{imported}')")
            return
        root = base
        while isinstance(root, (ast.Attribute, ast.Subscript)):
            root = root.value
        if (isinstance(root, ast.Name) and root is not base and self._foreign_param(root)
                and not self._class_decorator_param(root)):
            # def p(cls): cls._value2member_map_["ok"] = ... ; p(ModuleStatus)
            self._emit("A025", node,
                       f"modification de '{what()}' interdite : '{root.id}' recoit un objet "
                       f"importe ou la classe d'un autre objet (appel dans ce fichier)")
            return
        if self._foreign_class(base) and (attr is not None or root is base) and not (
                isinstance(base, ast.Name) and self._class_decorator_param(base)):
            self._emit("A025", node,
                       f"modification de '{what()}' interdite : la classe d'un autre objet "
                       f"(type(x), x.__class__) ou un objet importe recu en parametre est "
                       f"partage par tout le processus, objets du moteur compris")

    def _foreign_class(self, node: ast.AST) -> bool:
        """Classe d'un objet qui n'est pas self/cls : `type(x)`,
        `x.__class__`, `getattr(x, "__class__")`, ou un nom lie a l'une
        d'elles (`k = type(target)`). Une classe du fichier ou `type(self)`
        restent modifiables."""
        if isinstance(node, ast.Call):
            if (self._is_builtin(node.func, "type") and len(node.args) == 1
                    and not node.keywords):
                return not self._method_owner(node.args[0])
            if self._class_returning and any(id(d) in self._class_returning
                                             for d in self._callee_defs(node.func)):
                return True  # classe(o), def classe(o): return type(o) ; lambda
            return (self._resolve(node.func) == "getattr" and len(node.args) >= 2
                    and isinstance(node.args[1], ast.Constant)
                    and node.args[1].value == "__class__"
                    and not self._method_owner(node.args[0]))
        if isinstance(node, ast.Attribute) and node.attr == "__class__":
            return not self._method_owner(node.value)
        if isinstance(node, ast.Name):
            return (self._name_key(node) in self._foreign_class_names
                    or self._foreign_param(node))
        return False

    def _method_owner(self, node: ast.AST) -> bool:
        """`node` est self / cls premier parametre d'une vraie methode d'une
        classe du fichier, qui ne peut pas etre appelee non liee (voir
        _exposed) : `type(self)` y est la classe du module. Dans une fonction
        hors classe (`def p(self): type(self).x = v`, `p(self.manifest)`),
        self est un objet quelconque."""
        scope = self._owner_scope(node)
        return (scope is not None and self._method_class(scope) is not None
                and not self._method_exposed(scope))

    def _foreign_param(self, node: ast.Name) -> bool:
        """Parametre d'une fonction (ou lambda) du fichier qu'un appel de ce
        fichier lie a un objet importe ou a la classe d'un autre objet
        (`p(BaseModule)`, `p(type(self.manifest))`), jamais relie."""
        scope = self._binding_scope(node)
        return ((id(scope), node.id) in self._foreign_params
                and node.id not in scope.rebound)

    def _collect_foreign_flows(self, nodes: list[ast.AST]) -> None:
        """Pre-passe : fonctions du fichier qui rendent la classe d'un de
        leurs parametres (`return type(o)`) ; parametres qu'un appel direct
        `f(...)` ou `(lambda ...: ...)(...)` lie a un objet importe ou a une
        classe etrangere ; noms lies a une classe etrangere (`k = type(x)`)."""
        for n in nodes:
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                a = n.args
                params = {p.arg for p in (*a.posonlyargs, *a.args, *a.kwonlyargs)}
                rets = ([n.body] if isinstance(n, ast.Lambda)
                        else [r.value for r in ast.walk(n) if isinstance(r, ast.Return)])
                if any(self._param_class(v, params) for v in rets):
                    self._class_returning.add(id(n))
        for _ in range(3):  # chaines courtes : k = type(x) ; p(k) ; q(cls)
            for n in nodes:
                pairs = ([(t, n.value) for t in n.targets] if isinstance(n, ast.Assign)
                         else [(n.target, n.value)]
                         if isinstance(n, (ast.AnnAssign, ast.NamedExpr))
                         and n.value is not None else [])
                for t, v in pairs:
                    if isinstance(t, ast.Name) and self._foreign_class(v):
                        self._foreign_class_names.add(self._name_key(t))
                if not isinstance(n, ast.Call):
                    continue
                for d in self._callee_defs(n.func):
                    inner = self._def_scope.get(id(d))
                    a = d.args
                    pos = [p.arg for p in (*a.posonlyargs, *a.args)]
                    bound = list(zip(pos, n.args)) + [
                        (k.arg, k.value) for k in n.keywords if k.arg is not None]
                    for pname, value in bound:
                        if isinstance(value, ast.Starred):
                            break
                        if inner is not None and (
                                self._foreign_class(value) or self._imported_object(value)):
                            self._foreign_params.add((id(inner), pname))

    def _param_class(self, value: ast.AST | None, params: set[str]) -> bool:
        """`type(p)`, `p.__class__` ou `getattr(p, "__class__")` pour un
        parametre p, ou un nom local lie une seule fois a l'une d'elles
        (`k = type(o) ; return k`)."""
        for _ in range(4):
            bound = (self._single_value(value)
                     if isinstance(value, ast.Name) and value.id not in params else None)
            if bound is None:
                break
            value = bound
        obj = (value.args[0] if isinstance(value, ast.Call) and value.args and (
            self._is_builtin(value.func, "type") or (
                self._resolve(value.func) == "getattr" and len(value.args) >= 2
                and isinstance(value.args[1], ast.Constant)
                and value.args[1].value == "__class__"))
            else value.value if isinstance(value, ast.Attribute) and value.attr == "__class__"
            else None)
        return isinstance(obj, ast.Name) and obj.id in params

    def _callee_defs(self, func: ast.AST) -> list[ast.AST]:
        """def / lambda du fichier qu'appelle `func` : lambda ecrite sur place,
        ou nom (pas un parametre) lie par def (decorateurs de
        _PLAIN_DECORATORS) ou par `f = lambda ...` ; les autres liaisons du
        nom sont ignorees."""
        if isinstance(func, ast.Lambda):
            return [func]
        if not isinstance(func, ast.Name):
            return []
        scope = self._lookup(self._scope_of.get(id(func), self._module_scope), func.id)
        if scope is None or func.id in scope.params:
            return []
        out: list[ast.AST] = []
        for at in self._bind_at.get((id(scope), func.id)) or []:
            if isinstance(at, (ast.FunctionDef, ast.AsyncFunctionDef)):
                if all(self._plain_decorator(d) for d in at.decorator_list):
                    out.append(at)
            elif isinstance(self._assign_value.get(id(at)), ast.Lambda):
                out.append(self._assign_value[id(at)])
        return out

    def _is_enum_class(self, klass: ast.ClassDef, seen: set[str] | None = None) -> bool:
        """Classe du fichier qui derive (directement ou par une classe du
        fichier) d'une classe du module enum."""
        seen = seen if seen is not None else set()
        for b in klass.bases:
            if (self._resolve(b) or "").split(".", 1)[0] == "enum":
                return True
            if isinstance(b, ast.Name) and b.id not in seen:
                seen.add(b.id)
                if any(self._is_enum_class(c, seen) for c in self._classes_by_name.get(b.id, [])):
                    return True
        return False

    def _check_sunder_store(self, node: ast.AST, base: ast.AST | None, attr: str,
                            how: Callable[[], str]) -> None:
        """Poser un nom « sunder » (`_value_`, `_name_`, `_missing_`,
        `_value2member_map_[...]`) sur self / cls : permis seulement dans une
        methode d'une Enum du fichier (sinon `p(ModuleStatus.OK)` changerait
        un membre d'Enum du moteur)."""
        if self.is_test or not _is_sunder(attr) or base is None:
            return
        if isinstance(base, ast.Call) and self._is_builtin(base.func, "type") and base.args:
            base = base.args[0]
        elif isinstance(base, ast.Attribute) and base.attr == "__class__":
            base = base.value
        scope = self._owner_scope(base)
        if scope is None:
            return  # autre objet : voir _check_private_name
        klass = self._method_class(scope)
        if klass is not None and self._is_enum_class(klass) and not self._method_exposed(scope):
            return
        self._emit("A025", node,
                   f"{how()} interdit : '{attr}' (nom reserve des Enum) se pose seulement "
                   f"dans une methode d'une Enum definie dans ce fichier")

    def _class_decorator_param(self, base: ast.AST | None) -> bool:
        """`base` est le premier parametre (jamais relie) d'une fonction du
        module qui ne sert que de decorateur de classes du fichier : `def
        auto_repr(cls): cls.__repr__ = ...` puis `@auto_repr class P:`."""
        if not isinstance(base, ast.Name):
            return False
        s = self._binding_scope(base)
        fn = s.node
        if not (s.kind == "function" and isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))
                and fn.name in self._class_decorators and base.id not in s.rebound):
            return False
        pos = [*fn.args.posonlyargs, *fn.args.args]
        return bool(pos) and pos[0].arg == base.id

    def _check_dunder_store(self, node: ast.AST, attr: str, how: Callable[[], str],
                            base: ast.AST | None = None) -> None:
        """Production : poser ou supprimer un attribut dunder modifie une
        classe ou un objet (`k.__post_init__ = f` sur une classe du moteur
        recue en parametre, `type(x).__init__ = f`) ; seuls la documentation
        et les attributs des decorateurs sont permis, sur tout objet (self
        compris : une methode appelee non liee recoit une classe du moteur)."""
        if (self.is_test or not _is_dunder(attr) or attr in _DUNDER_STORE_OK
                or attr in _IMPORT_CONTEXT_NAMES):
            return  # __package__ : A023
        if attr == "__defaults__" and base is not None and self._namedtuple_new(base):
            return
        if self._class_decorator_param(base):
            return  # `cls.__repr__ = f` dans `@auto_repr` : une classe du fichier
        self._emit("A025", node,
                   f"{how()} : poser ou supprimer l'attribut '{attr}' interdit (seuls "
                   f"{', '.join(sorted(_DUNDER_STORE_OK))} sont permis)")

    def _bare_sensitive_ref(self, node: ast.AST, resolved: str | None) -> None:
        """Module sensible utilise comme valeur (alias, argument, conteneur,
        valeur par defaut) et non comme base d'un `.attribut`."""
        env = _environ_name(resolved)
        if env is not None:
            # os.environ pris comme valeur (argument, affectation, conteneur,
            # valeur par defaut, type(os.environ), operator.setitem, ChainMap) :
            # un autre code le modifierait sans passer par os.environ[...] =.
            if (self.is_test or id(node) in self._attr_bases or id(node) in self._environ_ok
                    or (resolved or "").split(".", 1)[0] not in self._module_heads
                    or self._shadowed(node)):
                return
            self._emit("A020", node,
                       f"'{env}' pris comme valeur interdit (argument, affectation, "
                       f"conteneur) — lire {env}[...] / {env}.get(...) ou copier "
                       f"dict({env})")
            return
        if (self.is_test or not resolved or id(node) in self._attr_bases
                or resolved not in _BARE_SENSITIVE_MODULES
                or resolved.split(".", 1)[0] not in self._module_heads
                or self._shadowed(node)):
            return
        self._emit("A020", node,
                   f"reference nue au module '{resolved}' interdite (alias, argument, "
                   f"conteneur) — ecrire {resolved}.<nom> directement")

    def _bare_module_ref(self, node: ast.AST, resolved: str | None) -> None:
        """Module importe (`import json`, `import xml.etree.ElementTree as ET`,
        `from xml.etree import ElementTree`, `json.decoder`, `os.path`), ou
        module atteint comme attribut d'un AUTRE module (`logging.time`,
        `http.cookiejar.urllib.parse`, `from logging import time`,
        `getattr(logging, "time")`), pris comme valeur : argument, conteneur,
        iterable d'une boucle, retour, valeur par defaut, etoile (`def f(m):
        m.dumps = ...` puis `f(json)`, `for t in (logging.time,): t.monotonic
        = ...` modifieraient le module de tout le processus). L'alias simple
        (`j = json`, `t = logging.time`) reste suivi ; lecture d'attribut,
        appel, comparaison et test restent permis. Un fichier du module
        (import relatif) n'est pas vise."""
        if (self.is_test or not resolved or resolved in _BARE_SENSITIVE_MODULES
                or id(node) in self._attr_bases or id(node) in self._call_funcs
                or id(node) in self._module_ok or self._shadowed(node)):
            return
        own = self._own_file_module(node)
        if own is not None:
            # `from . import aide` (aide.py importe json) puis `[aide][0].json.x
            # = v` : aide.json n'est plus suivi.
            shown = sorted({v if not v.startswith(_CYCLE_MARK) else "fichier en cycle"
                            for v in self._own_mods(own).values()})[:3]
            self._emit("A020", node,
                       f"fichier du module '{own}' pris comme valeur interdit (argument, "
                       f"conteneur, attribut) : il porte ce qu'il importe "
                       f"({', '.join(shown)}), "
                       f"qu'une fonction pourrait modifier pour tout le processus — "
                       f"ecrire {own}.<nom> directement")
            return
        target: str | None = resolved
        if resolved not in self._imported_modules:
            target = (_module_target(resolved)
                      if self._imported_object(node, shadow=False) is not None else None)
            if target is None:
                return
            if (target != resolved and target in _BARE_SENSITIVE_MODULES
                    and resolved.endswith("." + target)
                    and _module_like(resolved[:-len(target) - 1].split("."))):
                return  # `[logging.os]` : _reexport_ref (meme refus, son message)
        what = f"'{resolved}'" if target == resolved else f"'{resolved}' (module '{target}')"
        self._emit("A020", node,
                   f"module {what} pris comme valeur interdit (argument, conteneur, "
                   f"attribut) : une fonction pourrait le modifier pour tout le processus "
                   f"— ecrire {resolved}.<nom> directement")

    def _own_file_module(self, node: ast.AST) -> str | None:
        """Nom local d'un fichier du module (`from . import aide`, ou son alias
        suivi `a = aide`) qui lie lui-meme des modules ou des objets importes
        (`import json` dans aide.py) : `aide.json` est alors ce module."""
        while isinstance(node, ast.NamedExpr):
            node = node.value
        dotted = self._dotted(node) if isinstance(node, (ast.Name, ast.Attribute)) else None
        if dotted is None:
            return None
        head, _, rest = dotted.partition(".")
        root = node
        while isinstance(root, ast.Attribute):
            root = root.value
        mods = self._local_mods.get(head)
        value = self.aliases.get(head) or ""
        if (mods is None or not (value.startswith(".") or value in self._abs_own_names)
                or self._shadowed(root)):
            return None
        if rest and (rest in mods or rest not in self._own_index(head)[0]):
            return None  # aide.json (suivi comme json), aide.f (pas un fichier)
        return dotted  # aide, ou pkg.sub (un sous-fichier qui importe)

    def _own_index(self, head: str) -> tuple[set[str], dict[str, dict[str, str]]]:
        """Index des cles pointees de _local_mods[head] (`pkg.sub.json`) :
        prefixes (`pkg`, `pkg.sub`) et, par prefixe, ce qu'il lie. Recalcule
        si le dictionnaire change ; borne le temps des recherches."""
        mods = self._local_mods.get(head, {})
        cached = self._own_index_cache.get(head)
        if cached is None or cached[0] is not mods or cached[1] != len(mods):
            sub: dict[str, dict[str, str]] = {}
            for k, v in mods.items():
                parts = k.split(".")
                for i in range(1, len(parts)):
                    sub.setdefault(".".join(parts[:i]), {})[".".join(parts[i:])] = v
            cached = (mods, len(mods), set(sub), sub)
            self._own_index_cache[head] = cached
        return cached[2], cached[3]

    def _own_mods(self, own: str) -> dict[str, str]:
        """Ce que lie le fichier du module `own` (`aide`, `pkg.sub`)."""
        head, _, rest = own.partition(".")
        if not rest:
            return self._local_mods.get(head, {})
        return self._own_index(head)[1].get(rest, {})

    def _check_own_file_getattr(self, node: ast.AST, base: ast.AST, attr: str, how: str) -> None:
        """Production : `getattr(aide, "json")` / `attrgetter("json")(aide)` d'un
        nom que le fichier aide.py lie a un import (ou a un fichier du module
        qui importe : `getattr(pkg, "sub")`) rendrait ce module sans suivi
        (`aide.json` ecrit en clair, lui, est suivi)."""
        own = None if self.is_test else self._own_file_module(base)
        if own is None or how.startswith("hasattr"):
            return
        head, _, rest = own.partition(".")
        full = f"{rest}.{attr}" if rest else attr
        mods = self._local_mods.get(head, {})
        cycle = (_own_file_path(mods, full) or "").startswith(_CYCLE_MARK)
        if cycle or full in mods or full in self._own_index(head)[0]:
            what = ("un fichier deja importe (cycle d'imports de fichiers entiers)" if cycle
                    else f"'{mods[full]}' (import)" if full in mods
                    else f"le fichier du module '{own}.{attr}', qui importe")
            self._emit("A020", node,
                       f"{how} sur le fichier du module '{own}' interdit : '{attr}' y designe "
                       f"{what} — ecrire {own}.{attr}")

    def _value_name(self, node: ast.AST) -> str | None:
        """Nom qualifie d'une valeur : `json`, `logging.time`, `getattr(logging,
        "time")`, walrus deroule (`(m := (n := json))`)."""
        while isinstance(node, ast.NamedExpr):
            node = node.value
        if isinstance(node, ast.Call):
            return self._imported_object(node, shadow=False)
        if isinstance(node, (ast.Name, ast.Attribute)):
            return self._resolve(node)
        return None

    def _module_of(self, node: ast.AST | None) -> str | None:
        """Module que designe la valeur `node` (memes regles que
        _bare_module_ref : module importe, sous-module, module atteint comme
        attribut d'un autre, alias suivi, getattr constant, walrus), ou
        '.<nom>' pour un fichier du module qui importe ; None sinon."""
        if node is None:
            return None
        own = self._own_file_module(node)
        if own is not None:
            return "." + own
        inner = node
        while isinstance(inner, ast.NamedExpr):
            inner = inner.value
        resolved = self._value_name(inner)
        if not resolved or resolved.startswith(("?", ".")) or self._shadowed(inner):
            return None
        if resolved in self._imported_modules:
            return resolved
        if self._imported_object(inner, shadow=False) is None:
            return None
        return _module_target(resolved)

    def _class_scope(self, node: ast.AST) -> ast.ClassDef | None:
        """Classe dont le corps lie les noms ecrits a `node` (une comprehension
        est traversee : un walrus y lie le nom dans la portee englobante)."""
        s = self._scope_of.get(id(node))
        while s is not None and s.kind == "comp":
            s = s.parent
        return s.node if s is not None and s.kind == "class" else None  # type: ignore[return-value]

    def _check_class_binding(self, node: ast.AST, names: list[str], value: ast.AST | None,
                             module: str | None = None, how: str | None = None) -> bool:
        """Production : un module (importe, sous-module, atteint comme attribut
        d'un autre module, alias suivi, fichier du module qui importe) n'est
        jamais lie dans le corps d'une classe (affectation simple, annotee ou
        chainee, walrus, import) : `K.m`, `self.m`, `type(self).m`, `super().m`
        ou `E.A.value` le rendraient sans que le suivi des alias le voie
        (`class K: t = logging.time` puis `K.t.monotonic = f`). Vrai si refuse."""
        if self.is_test or not names or id(node) in self._class_module_ok:
            return False
        klass = self._class_scope(node)
        if klass is None:
            return False
        if module is None:
            module = self._module_of(value)
            if module is None or module in _BARE_SENSITIVE_MODULES or (
                    self._value_name(value) or "") in _BARE_SENSITIVE_MODULES:
                return False  # `o = os`, `o = logging.os` : deja refuses (A020)
        if module.startswith("."):
            what = f"fichier du module '{module[1:]}' (il importe des modules)"
            use = f"{module[1:]}.<nom>"
        else:
            resolved = self._value_name(value) if value is not None else module
            what = (f"module '{module}'" if resolved in (None, module)
                    else f"module '{resolved}' (module '{module}')")
            use = f"{resolved or module}.<nom>"
        name = names[0]
        self._emit("A020", node,
                   f"{what} lie dans le corps de la classe '{klass.name}' interdit "
                   f"({how or name}) : {klass.name}.{name}, self.{name} ou "
                   f"type(self).{name} le rendraient sans que le linter le suive, et une "
                   f"fonction pourrait le modifier pour tout le processus — ecrire {use} "
                   f"au niveau du module")
        return True

    def _collect_class_module_attrs(self, nodes: list[ast.AST]) -> bool:
        """Seule liaison d'un module dans un corps de classe admise (idiome
        d'une bibliotheque facultative, `_pn = phonenumbers` dans phone_parse) :
        `_nom = <module>` (affectation simple, cible unique, instruction directe
        du corps, valeur nom ou chemin pointe), nom prive qui n'est pas un nom
        du moteur, classe sans decorateur ni mot-cle dont les bases sont
        BaseModule ou object, et dans tout le fichier `_nom` n'apparait que
        LU par `self._nom` / `cls._nom` (proprietaire) : ni autre base
        (`K._nom`, `type(self)._nom`, `super()._nom`, `o._nom`), ni ecriture,
        ni chaine qui le contient, ni motif `case K(_nom=...)`, ni
        `__getattribute__` ; le fichier n'est importe par aucun import relatif
        du module. `self._nom` vaut alors le module (alias suivi : le modifier
        ou le passer comme valeur est refuse comme pour le module). Vrai si au
        moins une liaison est admise."""
        found: dict[str, tuple[str, list[ast.Assign]]] = {}
        for klass in nodes:
            if (not isinstance(klass, ast.ClassDef) or klass.decorator_list or klass.keywords
                    or not all(self._resolve(b) == "core.sdk.BaseModule"
                               or self._is_builtin(b, "object") for b in klass.bases)):
                continue
            for stmt in klass.body:
                if not (isinstance(stmt, ast.Assign) and len(stmt.targets) == 1
                        and isinstance(stmt.targets[0], ast.Name)
                        and isinstance(stmt.value, (ast.Name, ast.Attribute))):
                    continue
                name = stmt.targets[0].id
                # `__x` est renomme (`_K__x`) : la recherche par nom le manquerait.
                if (not _is_private(name) or name.startswith("__") or _is_sunder(name)
                        or name.startswith(ENGINE_RESERVED_PREFIX)
                        or name in ENGINE_PRIVATE_ATTRS or name in ("_ctx", "_entered")):
                    continue
                target = self._module_of(stmt.value)
                # Chemin ecrit (`logging.time`, pas `time`) : sa tete est importee
                # par le fichier, `self._t.x = v` est donc vu comme une modification.
                module = self._value_name(stmt.value) or ""
                if (target is None or target.startswith(".") or target in _BARE_SENSITIVE_MODULES
                        or module in _BARE_SENSITIVE_MODULES or module.startswith(("?", "."))):
                    continue
                prev = found.get(name)
                if prev is not None and prev[0] != module:
                    found[name] = ("", [])  # meme nom, deux modules : refuse
                    continue
                found.setdefault(name, (module, []))[1].append(stmt)
        found = {k: v for k, v in found.items() if v[0]}
        if not found:
            return False
        bad: set[str] = set()
        word = re.compile(r"\w+")  # mots d'une chaine (temps lineaire)
        for n in nodes:
            if isinstance(n, ast.Attribute):
                if n.attr == "__getattribute__":
                    bad.update(found)
                elif n.attr in found and not (
                        isinstance(n.ctx, ast.Load) and isinstance(n.value, ast.Name)
                        and n.value.id in _OWNER_NAMES and self._owner_scope(n.value) is not None):
                    bad.add(n.attr)
            elif (isinstance(n, ast.Constant) and isinstance(n.value, str)
                  and id(n) not in self._docstrings):
                if "__getattribute__" in n.value:
                    bad.update(found)
                bad.update(found.keys() & set(word.findall(n.value)))
            elif isinstance(n, ast.MatchClass):
                bad.update(a for a in n.kwd_attrs if a in found)
        if len(bad) < len(found) and _relatively_imported(self.report.module_path,
                                                          pathlib.Path(self.src)):
            bad.update(found)
        for name, (module, stmts) in found.items():
            if name not in bad:
                self._class_module_attrs[name] = module
                self._class_module_ok.update(id(s) for s in stmts)
        return bool(self._class_module_attrs)

    def _collect_module_uses(self, nodes: list[ast.AST]) -> None:
        """Modules lies par `import` et positions ou un module nu est permis :
        alias simple (`j = json`), test, comparaison qui ne le transmet a aucun
        code du fichier (_compare_safe), isinstance / issubclass contre des
        classes a metaclasse figee (_fixed_classinfo)."""
        ok = self._module_ok
        for n in nodes:
            if isinstance(n, ast.Import):  # import a.b.c : a, a.b.c (et a.b)
                for a in n.names:
                    parts = a.name.split(".")
                    self._imported_modules.update(".".join(parts[:i + 1])
                                                  for i in range(len(parts)))
        for n in nodes:
            if isinstance(n, ast.Assign) and all(isinstance(t, ast.Name) for t in n.targets):
                ok.add(id(n.value))
            elif (isinstance(n, (ast.AnnAssign, ast.NamedExpr)) and n.value is not None
                  and isinstance(n.target, ast.Name)):
                ok.add(id(n.value))
            elif isinstance(n, ast.Expr) and isinstance(n.value, ast.NamedExpr):
                ok.add(id(n.value))  # `(m := json)` seul : une liaison, rien n'est transmis
            elif isinstance(n, ast.Compare):
                # `json == x` appelle x.__eq__(json) (reflechi), `json in x`
                # x.__contains__(json), `json < x` x.__gt__(json) : une classe du
                # fichier recevrait le module. Permis : is / is not, une
                # constante en face (`m is None`, `m == "x"`, `m in ("a",)`),
                # ou le module a droite de `in` (seul son type est appele).
                operands = [n.left, *n.comparators]
                for i, c in enumerate(operands):
                    if all(self._compare_safe(op, other, right)
                           for op, other, right in (
                               ((n.ops[i - 1], operands[i - 1], True),) if i else ())
                           + (((n.ops[i], operands[i + 1], False),) if i < len(n.ops) else ())):
                        ok.add(id(c))
            elif isinstance(n, (ast.If, ast.While, ast.IfExp, ast.Assert)):
                ok.add(id(n.test))
            elif isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
                ok.add(id(n.operand))
            elif isinstance(n, ast.Subscript):
                ok.add(id(n.value))  # `json[...]` : jamais transmis (A025 s'il est modifie)
            elif isinstance(n, ast.BoolOp) and isinstance(n.op, ast.And):
                ok.update(id(v) for v in n.values[:-1])  # `m and m.x` : teste seulement
            elif isinstance(n, ast.Call) and n.args and (
                    self._is_builtin(n.func, "isinstance") or self._is_builtin(n.func, "issubclass")):
                # La metaclasse de la classe testee recoit l'objet
                # (__instancecheck__ / __subclasscheck__) : permis seulement
                # contre des types natifs ou des classes importees d'un paquet.
                if len(n.args) == 2 and self._fixed_classinfo(n.args[1]):
                    ok.add(id(n.args[0]))

    @staticmethod
    def _inert_constant(node: ast.AST) -> bool:
        """Constante, ou tuple / liste / ensemble de constantes."""
        if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
            return all(DenyListWalker._inert_constant(e) for e in node.elts)
        return isinstance(node, ast.Constant)

    def _compare_safe(self, op: ast.cmpop, other: ast.AST, right: bool) -> bool:
        """Un module operande d'une comparaison n'est transmis a aucun code du
        fichier : `is` / `is not`, constante en face, ou module a droite de
        `in` / `not in` (`right` : le module est l'operande de droite de
        `op`). Pas un « autre module » en face : un parametre, une variable
        de comprehension, un nom relie, un nom qu'un fichier du module lie a
        un objet (`from aide import json as j`) ou masque par `from x import
        *` ressemblent a un module pour le linter et recevraient celui-ci
        (`__eq__`)."""
        if isinstance(op, (ast.Is, ast.IsNot)) or self._inert_constant(other):
            return True
        return right and isinstance(op, (ast.In, ast.NotIn))

    def _fixed_classinfo(self, node: ast.AST) -> bool:
        """Second argument d'isinstance / issubclass dont la metaclasse est
        figee : type natif non masque, classe importee d'un paquet (pas d'un
        fichier du module), ou tuple de ceux-ci. Jamais dans un fichier qui
        fait `from x import *` (il peut masquer `int` ou `types`)."""
        if self._star_import:
            return False
        if isinstance(node, ast.Tuple):
            return all(self._fixed_classinfo(e) for e in node.elts)
        if isinstance(node, ast.Name) and node.id in _BUILTIN_NAMES:
            return self._is_builtin(node, node.id)
        return self._import_origin(node) is not None

    def _collect_environ_uses(self, nodes: list[ast.AST]) -> None:
        """Positions ou os.environ est seulement lu : `os.environ[k]` (lecture),
        `k in os.environ`, `for k in os.environ`, `**os.environ`, `*os.environ`,
        test d'un if / while / not, argument de dict(), len(), sorted()..."""
        ok = self._environ_ok
        for n in nodes:
            if isinstance(n, ast.Subscript):
                # lecture ; `os.environ[k] = v` / del : A025 (_check_ctx_mutation)
                ok.add(id(n.value))
            elif isinstance(n, ast.Call) and n.args and (
                    self._is_builtin(n.func, "isinstance") or self._is_builtin(n.func, "issubclass")):
                # Une metaclasse du fichier recevrait os.environ (__instancecheck__) :
                # meme regle que pour un module (_fixed_classinfo).
                if len(n.args) == 2 and self._fixed_classinfo(n.args[1]):
                    ok.add(id(n.args[0]))
            elif isinstance(n, ast.Compare):
                ok.update(id(c) for op, c in zip(n.ops, n.comparators)
                          if isinstance(op, (ast.In, ast.NotIn)))
            elif isinstance(n, (ast.For, ast.AsyncFor, ast.comprehension)):
                ok.add(id(n.iter))
            elif isinstance(n, ast.Dict):
                ok.update(id(v) for k, v in zip(n.keys, n.values) if k is None)
            elif isinstance(n, ast.keyword) and n.arg is None:
                ok.add(id(n.value))
            elif isinstance(n, ast.Starred):
                ok.add(id(n.value))
            elif isinstance(n, (ast.If, ast.While, ast.IfExp, ast.Assert)):
                ok.add(id(n.test))
            elif isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
                ok.add(id(n.operand))
            elif isinstance(n, ast.Call) and len(n.args) == 1 and not n.keywords and any(
                    self._is_builtin(n.func, b) for b in _ENVIRON_COPY_BUILTINS):
                ok.add(id(n.args[0]))

    # -------- scopes
    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._check_bind(node, node.name)
        self._check_param_names(node)
        self.scope_stack.append("func")
        prev = self.current_fn
        self.current_fn = node.name
        self.generic_visit(node)
        self.current_fn = prev
        self.scope_stack.pop()

    visit_AsyncFunctionDef = visit_FunctionDef  # type: ignore[assignment]

    def visit_Lambda(self, node: ast.Lambda) -> None:
        self._check_param_names(node)
        self.generic_visit(node)

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        self._check_bind(node, node.name)
        if not self.is_test:
            for k in node.keywords:  # class M(BaseModel, alias_generator=...)
                if k.arg == "alias_generator":
                    self._check_alias_generator(k.value)
            if self._body_match_args(node) is None:
                # __match_args__ = (N,), def __match_args__ (propriete de
                # metaclasse), +=, `if False:`, walrus... : noms lus par
                # `case K(a, b)` invisibles.
                self._emit("A024", node,
                           f"'__match_args__' de la classe '{node.name}' interdit : seul un "
                           f"tuple ou une liste de chaines constantes, en instruction directe "
                           f"du corps de la classe (ni sous un if / try / for..., ni par un "
                           f"walrus), est permis (noms lus par les motifs `case K(a, b)`)")
        self.scope_stack.append("class")
        self.generic_visit(node)
        self.scope_stack.pop()

    # -------- self / cls : proprietaires, exemptes de la regle A024
    def _check_bind(self, node: ast.AST, name: str | None) -> None:
        """Production : `super` n'est jamais relie (super() est le seul acces
        permis a __setattr__ / __init__... du parent). `self` / `cls` peuvent
        l'etre : ils perdent alors leur statut de proprietaire dans la portee
        (voir _owner_scope), sans refus."""
        if not self.is_test and name == "super":
            self._emit("A024", node, "redefinir 'super' interdit")

    def _check_param_names(self, node: ast.AST) -> None:
        a = node.args  # type: ignore[attr-defined]
        for p in (*a.posonlyargs, *a.args, a.vararg, *a.kwonlyargs, a.kwarg):
            if p is not None:
                self._check_bind(p, p.arg)

    def visit_ExceptHandler(self, node: ast.ExceptHandler) -> None:
        self._check_bind(node, node.name)
        self.generic_visit(node)

    def visit_MatchAs(self, node: ast.MatchAs) -> None:
        self._check_bind(node, node.name)
        self.generic_visit(node)

    def visit_MatchStar(self, node: ast.MatchStar) -> None:
        self._check_bind(node, node.name)
        self.generic_visit(node)

    def visit_MatchMapping(self, node: ast.MatchMapping) -> None:
        self._check_bind(node, node.rest)
        self.generic_visit(node)

    def visit_Match(self, node: ast.Match) -> None:
        self._match_subjects.append(node.subject)
        self.generic_visit(node)
        self._match_subjects.pop()

    def visit_MatchClass(self, node: ast.MatchClass) -> None:
        """`case object(_client=c)` lit l'attribut comme getattr(sujet,
        "_client") ; `case object(__class__=K)` comme `sujet.__class__` ; un
        motif positionnel (`case K(a, b)`) lit getattr(sujet, nom) pour les
        premiers noms de K.__match_args__ : voir _positional_match_refusal."""
        subject = self._match_subjects[-1] if self._match_subjects else None
        for attr in node.kwd_attrs:
            how = f"motif 'case {ast.unparse(node.cls)}({attr}=...)'"
            if self._evasion_attr(attr):
                self._emit("A022", node, f"{how} interdit")
            self._check_attr_name(node, attr, how)
            self._check_private_name(node, subject, attr, how)
            if (attr == "__class__" and not self.is_test and subject is not None
                    and self._reached(subject)):
                self._emit("A025", node,
                           f"{how} interdit : la classe d'un objet du contexte permet "
                           f"d'en fabriquer un autre")
        if node.patterns and not self.is_test:
            why = self._positional_match_refusal(node.cls, len(node.patterns))
            if why is not None:
                cls = ast.unparse(node.cls)
                self._emit("A024", node,
                           f"motif positionnel 'case {cls}(...)' interdit : {why} — nommer "
                           f"les attributs publics (`case {cls}(x=...)`)")
        self.generic_visit(node)

    @staticmethod
    def _public_field(name: object) -> bool:
        """Nom d'attribut public : ni prive, ni dunder, ni sunder, ni prefixe
        reserve (aucun souligne en tete)."""
        return isinstance(name, str) and name.isidentifier() and not name.startswith("_")

    def _positional_match_refusal(self, cls_node: ast.AST, n: int) -> str | None:
        """Production : un motif positionnel `case K(p1, ..., pn)` n'est admis
        que si le linter PROUVE que les n premiers noms de K.__match_args__
        (lus par getattr sur le sujet) sont publics. Raison du refus, ou None.
        - type natif non masque (str(s), int(), dict(d)...) : fige par CPython ;
        - classe du moteur (core.sdk) : ses vrais __match_args__ ;
        - classe importee d'un paquet (stdlib, tiers) : fige par ce paquet
          (poser un attribut d'un objet importe est deja refuse, A025) ;
        - classe du fichier : __match_args__ calcule (_class_match_args) et
          PROPRE (pose par la classe a sa creation) : un __match_args__
          absent ou herite peut etre pose apres coup par
          dataclasses.dataclass(K) appele hors decorateur (alias, map,
          dans run...), que le linter ne suit pas ; un __match_args__ deja
          dans K.__dict__ n'est jamais remplace par dataclass ;
        - tout le reste (import relatif, attribut d'un fichier du module,
          parametre, appel, indice...) : refuse, comme tout motif positionnel
          d'un fichier qui fait `from x import *` (noms lies non suivis)."""
        if self._star_import:
            return "un `from x import *` du fichier peut remplacer la classe"
        if (isinstance(cls_node, ast.Name) and cls_node.id in _BUILTIN_NAMES
                and self._is_builtin(cls_node, cls_node.id)):
            return None
        origin = self._import_origin(cls_node)
        if origin is not None:
            if origin.split(".", 1)[0] not in ENGINE_PACKAGES:
                return None
            klass = getattr(_sdk, origin.rsplit(".", 1)[-1], None)
            fields = getattr(klass, "__match_args__", None) if klass is not None else None
            if isinstance(fields, tuple) and all(self._public_field(f) for f in fields[:n]):
                return None  # champs publics seulement (`case Finding(site, url)`)
            return "classe du moteur (lit ses champs internes)"
        if not (isinstance(cls_node, ast.Name) and cls_node.id in self._local_classes):
            return ("classe que le linter ne suit pas (ni classe du fichier, ni classe "
                    "importee d'un paquet, ni type natif ; `from aide import K` vise un "
                    "fichier du module, pas un paquet)")
        name = cls_node.id
        if name not in self._match_memo:
            cands: list[tuple[tuple[str, ...], bool]] = []
            refusal: str | None = None
            for klass in self._classes_by_name.get(name, []):
                got, why, own = self._class_match_args(klass, set())
                if got is None:
                    refusal = f"__match_args__ de '{name}' non calculable ({why})"
                    break
                if not own:
                    refusal = (f"'{name}' ne declare pas lui-meme __match_args__ (absent ou "
                               f"herite : un appel comme dataclasses.dataclass({name}) peut le "
                               f"poser apres coup ; le declarer dans la classe)")
                    break
                cands += got
            self._match_memo[name] = (refusal, cands)
        refusal, cands = self._match_memo[name]
        if refusal is not None:
            return refusal
        for names, exact in cands:
            for f in (names[:n] if exact else names):
                if not self._public_field(f):
                    return (f"lit l'attribut '{f}' (nom non public) par le __match_args__ "
                            f"de '{name}'")
        return None

    def _import_origin(self, node: ast.AST) -> str | None:
        """Nom qualifie de `node` (nom ou attribut pointe) quand sa tete n'est
        liee, dans sa portee, QUE par des imports absolus (`from typing import
        Protocol`, `import abc` puis `abc.ABC`) ; None sinon (classe du
        fichier, variable, import relatif, nom relie)."""
        root = node
        while isinstance(root, ast.Attribute):
            root = root.value
        if not isinstance(root, ast.Name):
            return None
        scope = self._lookup(self._scope_of.get(id(root), self._module_scope), root.id)
        ats = self._bind_at.get((id(scope), root.id)) if scope is not None else None
        if not ats or not all(isinstance(a, ast.Import)
                              or (isinstance(a, ast.ImportFrom) and not a.level)
                              for a in ats):
            return None
        for a in ats:
            # `from aide import K`, `import aide`, `from outils.aide import K` :
            # le dossier du module est en tete de sys.path pendant son
            # execution, l'import absolu peut viser un fichier du module (rien
            # n'y est fige par un paquet).
            heads = ([a.module or ""] if isinstance(a, ast.ImportFrom)
                     else [x.name for x in a.names
                           if (x.asname or x.name.split(".", 1)[0]) == root.id])
            if any(self._own_top_level(h.split(".", 1)[0]) for h in heads):
                return None
        resolved = self._resolve(node)
        if not resolved or resolved.startswith(("?", ".")):
            return None
        return resolved

    def _own_top_level(self, head: str) -> bool:
        """Vrai si un import absolu de `head` peut viser un fichier du module :
        `head.py`, `head.pyw` ou un dossier `head/` (paquet, avec ou sans
        __init__.py) a la racine du module, en tete de sys.path pendant son
        execution (cf. core/registry.py). Dans le doute (erreur de lecture),
        vrai."""
        cache = self._own_top_cache
        if head not in cache:
            cache[head] = _own_top_name(self.report.module_path, head)
        return cache[head]

    def _absolute_own(self, node: ast.Import | ast.ImportFrom, alias: ast.alias) -> bool:
        """Production : import ABSOLU d'un fichier du module (`import aide`,
        `import outils.aide as a`, `from aide import x`, `from outils.aide
        import x`). Pendant l'execution du module son dossier est en tete de
        sys.path : la tete y est resolue si ni la stdlib ni le reste de
        sys.path ne la fournit (meme regle que core/registry.py,
        _ModuleRootFinder). Ce que lie le fichier vise est alors suivi comme
        pour l'import relatif equivalent (niveau = profondeur du fichier :
        `from .aide import x`) : `from aide import o` quand aide.py fait
        `import os as o` vaut `import os`, `aide.json` vaut json. Le nom reste
        sinon un objet importe (alias `aide`, `aide.f`, pose par l'appelant) :
        le fichier est enregistre sous un nom GLOBAL de sys.modules, partage
        avec tout module qui importe le meme nom, donc ni modifiable (A025)
        ni pris comme valeur (A020). Vrai si c'est un fichier du module."""
        if self.is_test:
            return False
        name = (node.module or "") if isinstance(node, ast.ImportFrom) else alias.name
        head = name.split(".", 1)[0]
        if (not head or head in ENGINE_PACKAGES | ENGINE_ROOT_PACKAGES
                or not self._own_top_level(head)
                or _provided_outside(head, self.report.module_path)):
            return False
        if isinstance(node, ast.ImportFrom):
            shim_alias = alias
            module: str | None = node.module
        elif alias.asname:  # import outils.aide as a == from .outils import aide as a
            parts = alias.name.split(".")
            shim_alias = ast.alias(name=parts[-1], asname=alias.asname)
            module = ".".join(parts[:-1]) or None
        else:  # import outils.aide : lie `outils` (paquet : ses sous-fichiers suivis)
            shim_alias = ast.alias(name=head, asname=None)
            module = None
        shim = ast.ImportFrom(module=module, names=[shim_alias], level=self.depth)
        ast.copy_location(shim, node)
        key = (id(node), alias.name)
        self._own_abs[key] = (shim, shim_alias)
        if self._bind_local_import(shim, shim_alias, key):
            self._local_bound.add(key)
        else:
            # Valeur de l'alias que pose l'appelant (comme un import ordinaire) :
            # _own_file_module la reconnait comme un fichier du module.
            self._abs_own_names.add(
                self._from_target(node.module or "", 0, alias.name)
                if isinstance(node, ast.ImportFrom) else alias.name if alias.asname else head)
        return True

    def _body_match_args(self, klass: ast.ClassDef) -> list[tuple[str, ...]] | None:
        """Valeurs de `__match_args__` posees par une instruction DIRECTE du
        corps de la classe (`__match_args__ = (...)` / `[...]` de chaines
        constantes) : [] si absent ; None si le nom est lie autrement dans la
        portee de la classe (def, nom, +=, import, motif, walrus...) ou par
        une affectation sous un if / while / for / try / with / match du
        corps : la branche peut ne jamais s'executer, la valeur reelle serait
        alors celle de la dataclass ou des bases."""
        found: list[tuple[str, ...]] = []
        for s in klass.body:
            target = (s.targets[0] if isinstance(s, ast.Assign) and len(s.targets) == 1
                      else s.target if isinstance(s, ast.AnnAssign) and s.value is not None
                      else None)
            if isinstance(target, ast.Name) and target.id == "__match_args__":
                value = s.value  # type: ignore[union-attr]
                if not (isinstance(value, (ast.Tuple, ast.List)) and all(
                        isinstance(e, ast.Constant) and isinstance(e.value, str)
                        for e in value.elts)):
                    return None
                found.append(tuple(e.value for e in value.elts))  # type: ignore[attr-defined]
                continue
            if self._class_scope_binds([s], frozenset({"__match_args__"})):
                return None
        return found

    @staticmethod
    def _class_scope_nodes(stmts: list[ast.stmt]) -> Iterator[ast.AST]:
        """Noeuds des instructions `stmts` (corps de classe) evalues dans la
        portee de la classe. Le corps d'une def, d'une lambda ou d'une classe
        imbriquee est une autre portee ; leurs defauts, decorateurs, bases et
        arguments de classe sont evalues dans la classe (`def f(self, d=(n :=
        ...))`)."""
        todo: list[ast.AST] = list(stmts)
        while todo:
            s = todo.pop()
            yield s
            if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                todo.extend(s.decorator_list)
                if isinstance(s, ast.ClassDef):
                    todo.extend(s.bases)
                    todo.extend(k.value for k in s.keywords)
                else:
                    todo.append(s.args)
            elif isinstance(s, ast.Lambda):
                todo.append(s.args)
            elif isinstance(s, ast.arguments):
                todo.extend(d for d in (*s.defaults, *s.kw_defaults) if d is not None)
            else:
                todo.extend(ast.iter_child_nodes(s))

    @classmethod
    def _class_scope_binds(cls, stmts: list[ast.stmt], names: frozenset[str]) -> bool:
        """Une des instructions `stmts` (corps de classe) lie un nom de `names`
        dans la portee de la classe (_class_scope_nodes) : affectation
        (walrus, for, with, del, import, except, motif...), `global` /
        `nonlocal`, def ou class de ce nom."""
        for s in cls._class_scope_nodes(stmts):
            if ((isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
                 and s.name in names)
                    or (isinstance(s, ast.Name) and s.id in names
                        and not isinstance(s.ctx, ast.Load))
                    or (isinstance(s, (ast.Global, ast.Nonlocal)) and names & set(s.names))
                    or (isinstance(s, ast.alias)
                        and (s.asname or s.name).split(".", 1)[0] in names)
                    or (isinstance(s, (ast.MatchAs, ast.MatchStar, ast.ExceptHandler))
                        and s.name in names)
                    or (isinstance(s, ast.MatchMapping) and s.rest in names)):
                return True
        return False

    def _inert_value(self, node: ast.AST) -> bool:
        """Valeur du corps d'une classe dont le type n'a ni __set_name__ ni
        __get__ ecrits par le module : constante, conteneur de valeurs
        inertes, lambda, nom natif non masque, dataclasses.field(...) sans
        argument positionnel ni `**`, dont default= est inerte
        (Field.__set_name__ ne relaie que celui de default)."""
        if isinstance(node, (ast.Constant, ast.Lambda)):
            return True
        if isinstance(node, ast.UnaryOp):
            return isinstance(node.operand, ast.Constant)
        if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
            return all(self._inert_value(e) for e in node.elts)
        if isinstance(node, ast.Dict):
            return (all(k is not None and self._inert_value(k) for k in node.keys)
                    and all(self._inert_value(v) for v in node.values))
        if isinstance(node, ast.Name):
            return node.id in _BUILTIN_NAMES and self._is_builtin(node, node.id)
        if isinstance(node, ast.Call) and self._import_origin(node.func) in _FIELD_FUNCS:
            if node.args or any(k.arg is None for k in node.keywords):
                return False
            default = next((k.value for k in node.keywords if k.arg == "default"), None)
            return default is None or self._inert_value(default)
        return False

    def _dataclass_body_refusal(self, klass: ast.ClassDef) -> str | None:
        """Classe du motif dont __match_args__ est genere par son decorateur
        dataclass. Entre le corps et le decorateur, type.__new__ appelle le
        __set_name__ de chaque valeur du corps, puis le decorateur lit chaque
        valeur par getattr (__get__) : du code du module, qui peut poser
        `K.__annotations__ = {...}` puis appeler dataclasses.dataclass(K)
        (champs invisibles, __match_args__ pose avant le decorateur). Admis :
        annotations, valeurs inertes (_inert_value), def aux decorateurs de
        _DATACLASS_METHOD_DECORATORS, expressions, pass et if ; jamais de
        walrus. Raison du refus, ou None."""
        if any(isinstance(n, ast.NamedExpr) for n in self._class_scope_nodes(klass.body)):
            return "walrus dans le corps de la dataclass"
        todo: list[ast.stmt] = list(klass.body)
        while todo:
            s = todo.pop()
            if isinstance(s, ast.If):
                todo.extend((*s.body, *s.orelse))
                continue
            if (isinstance(s, (ast.Pass, ast.Expr))
                    or (isinstance(s, ast.AnnAssign)
                        and (s.value is None or self._inert_value(s.value)))
                    or (isinstance(s, ast.Assign) and self._inert_value(s.value))
                    or (isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)) and all(
                        (isinstance(d, ast.Name) and d.id in _BUILTIN_METHOD_DECORATORS
                         and self._is_builtin(d, d.id))
                        or self._import_origin(d) in _DATACLASS_METHOD_DECORATORS
                        for d in s.decorator_list))):
                continue
            return (f"valeur ou decorateur du corps de la dataclass, ligne {s.lineno} : son "
                    f"__set_name__ ou son __get__ peut changer les champs")
        return None

    def _dataclass_fields(self, klass: ast.ClassDef) -> tuple[str, ...]:
        """Noms annotes du corps (hors fonctions et classes imbriquees) : les
        champs qu'une dataclass met dans __match_args__, sauf ClassVar et
        KW_ONLY importes (une annotation en chaine reste un champ : prudence)."""
        out: list[str] = []
        todo: list[ast.AST] = list(klass.body)
        while todo:
            s = todo.pop()
            if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            if isinstance(s, ast.AnnAssign) and isinstance(s.target, ast.Name):
                ann = s.annotation.value if isinstance(s.annotation, ast.Subscript) \
                    else s.annotation
                if self._import_origin(ann) not in _NOT_FIELD_ANNOTATIONS:
                    out.append(s.target.id)
                continue
            todo.extend(c for c in ast.iter_child_nodes(s) if isinstance(c, ast.stmt))
        return tuple(out)

    def _class_match_args(self, klass: ast.ClassDef, seen: set[int], top: bool = True
                          ) -> tuple[list[tuple[tuple[str, ...], bool]] | None, str, bool]:
        """__match_args__ d'une classe du fichier, calcule sans rien executer :
        liste de (noms, exact), raison d'un refus, et `propre` : la classe
        pose elle-meme __match_args__ a sa creation (litteral direct du
        corps, decorateur dataclass, base NamedTuple directe). exact :
        `__match_args__ = (...)` litteral du corps (seuls les n premiers sont
        lus) ; sinon tous les noms comptent (champs de dataclass ou de
        NamedTuple). Sinon herite des bases du fichier (recursion, top=False :
        sert a valider metaclasses, decorateurs et bases) ; une base importee
        d'un paquet a des __match_args__ figes (ceux d'une classe du moteur
        sont lus). None (et la raison) si le calcul est impossible :
        metaclasse ou base que le linter ne suit pas, decorateur inconnu,
        match_args= non constant ; pour la classe du motif (top), dataclass
        derivee d'une classe du fichier, dont le corps lie __annotations__ /
        __annotate__, ou dont le corps n'est pas inerte
        (_dataclass_body_refusal) : champs invisibles."""
        if id(klass) in seen:
            return [], "", False
        seen.add(id(klass))
        for k in klass.keywords:
            if k.arg is None or (k.arg == "metaclass" and (
                    self._import_origin(k.value) or "").split(".", 1)[0] in ("", *ENGINE_PACKAGES)):
                return None, f"metaclasse '{ast.unparse(k.value)}'", False
        generated = False
        for d in klass.decorator_list:
            func = d.func if isinstance(d, ast.Call) else d
            origin = self._import_origin(func) or ""
            if origin in _DATACLASS_DECORATORS:
                kws = d.keywords if isinstance(d, ast.Call) else []
                flag = next((k.value for k in kws if k.arg == "match_args"), None)
                if (isinstance(d, ast.Call) and d.args) or any(k.arg is None for k in kws) or (
                        flag is not None and not isinstance(flag, ast.Constant)):
                    return None, f"decorateur '{ast.unparse(d)}'", False
                generated = generated or flag is None or bool(flag.value)  # type: ignore[attr-defined]
            elif isinstance(d, ast.Call) or origin not in _MATCH_CLASS_DECORATORS:
                return None, f"decorateur '{ast.unparse(d)}'", False
        body = self._body_match_args(klass)
        if body is None:
            return None, ("__match_args__ non litteral, ou lie hors d'une instruction directe "
                          "du corps"), False
        fields = generated and not body  # __match_args__ genere par dataclass
        if top and fields:
            if self._class_scope_binds(klass.body, _ANNOTATION_NAMES):
                return None, "champs de dataclass poses par __annotations__ / __annotate__", False
            why = self._dataclass_body_refusal(klass)
            if why is not None:
                return None, why, False
        out: list[tuple[tuple[str, ...], bool]] = [(names, True) for names in body]
        own = bool(body) or generated
        if fields:
            out.append((self._dataclass_fields(klass), False))
        for b in klass.bases:
            base = b.value if isinstance(b, ast.Subscript) else b
            if isinstance(base, ast.Name) and base.id in self._local_classes:
                if top and fields:
                    # dataclasses.dataclass(B) en place, B.__annotations__ = ...
                    # avant la creation de la classe : champs de B invisibles.
                    return None, (f"dataclass derivee de la classe du fichier "
                                  f"'{ast.unparse(b)}' (ses champs peuvent changer avant)"), False
                for c in self._classes_by_name.get(base.id, []):
                    sub, why, _ = self._class_match_args(c, seen, top=False)
                    if sub is None:
                        return None, why, False
                    if not body:
                        out += [(names, exact and not generated) for names, exact in sub]
                continue
            if (isinstance(base, ast.Name) and base.id in _BUILTIN_NAMES
                    and self._is_builtin(base, base.id)):
                continue  # object, Exception, dict... : natif
            origin = self._import_origin(base)
            if origin is None:
                return None, f"base '{ast.unparse(b)}'", False
            if body:
                continue  # __match_args__ du corps : les bases ne comptent pas
            if origin in _NAMEDTUPLE_CLASS_BASES:
                out.append((self._dataclass_fields(klass), False))
                own = True  # pose par NamedTuple dans la classe, champs publics
            elif origin.split(".", 1)[0] in ENGINE_PACKAGES:
                klass_sdk = getattr(_sdk, origin.rsplit(".", 1)[-1], None)
                if not isinstance(klass_sdk, type):
                    return None, f"base du moteur '{ast.unparse(b)}'", False
                names = getattr(klass_sdk, "__match_args__", ())
                out.append((tuple(str(f) for f in names), not generated))
            elif origin not in _MATCH_ARGS_FREE_BASES:
                # Classe d'un paquet : son __match_args__ (ou ses champs de
                # dataclass, repris par @dataclass) n'est pas lu par le
                # linter ; il peut nommer des attributs prives.
                return None, (f"herite de la classe importee '{ast.unparse(b)}' "
                              f"(declarer __match_args__ dans la classe)"), False
        return out, "", own

    def _is_owner(self, node: ast.AST) -> bool:
        """L'objet du module lui-meme : `self` / `cls` premier parametre de
        la fonction (portee), super() sans argument, ou super(<classe
        englobante>, self) — jamais super(type(self), self) ni une autre
        classe (isinstance(self, type(self)) est toujours vrai)."""
        if isinstance(node, ast.Name):
            return self._owner_scope(node) is not None
        if (isinstance(node, ast.Call) and self._is_builtin(node.func, "super")
                and not node.keywords):
            if not node.args:
                return True
            if len(node.args) == 2 and isinstance(node.args[0], ast.Name):
                klass = self._method_class(self._owner_scope(node.args[1]))
                return (klass is not None and node.args[0].id == klass.name
                        and node.args[0].id in self._local_classes)
        return False

    def _owner_like(self, node: ast.AST) -> bool:
        """La classe du module : `type(self)`, `self.__class__`, ou une classe
        definie dans le fichier (nom jamais relie, non atteint depuis ctx)."""
        if isinstance(node, ast.Call):
            return (self._is_builtin(node.func, "type") and len(node.args) == 1
                    and not node.keywords and isinstance(node.args[0], ast.Name)
                    and self._is_owner(node.args[0]))
        if isinstance(node, ast.Attribute):
            return (node.attr == "__class__" and isinstance(node.value, ast.Name)
                    and self._is_owner(node.value))
        return (isinstance(node, ast.Name) and node.id in self._local_classes
                and not self._reached(node))

    def _check_private_name(self, node: ast.AST, base: ast.AST | None,
                            attr: str, how: str | None) -> None:
        """Production : attribut prive (`_client`, `_respect_robots`, `_slug`)
        ou interne (`__dict__`, `__setattr__`, `__init__`...) d'un objet qui
        n'est pas le proprietaire (self / cls / super()) ; attributs de copie
        et de descripteur (`__getstate__`, `__set__`...) partout."""
        if self.is_test or not (_is_private(attr) or _is_sunder(attr)
                                or attr in _INTERNAL_DUNDERS or attr in _DENIED_DUNDERS):
            return

        def where() -> str:
            return how if how is not None else f"'{ast.unparse(node)}'"

        if attr in _DENIED_DUNDERS:
            self._emit("A024", node,
                       f"{where()} : '{attr}' interdit, meme sur self et par super() (copie, "
                       f"serialisation ou descripteur : lit ou ecrit l'etat interne d'un "
                       f"objet, moteur compris) — le DEFINIR reste permis ; ecrire l'etat "
                       f"explicitement (dict des champs) ou appeler self.fget(obj) / "
                       f"self.fset(obj, v)")
            return
        if attr.startswith(ENGINE_RESERVED_PREFIX):
            self._emit("A024", node,
                       f"{where()} : le prefixe '{ENGINE_RESERVED_PREFIX}' est reserve aux "
                       f"attributs internes du moteur, interdit meme sur self (renommer "
                       f"l'attribut du module)")
            return
        if attr in ENGINE_PRIVATE_ATTRS:
            self._emit("A024", node,
                       f"{where()} : '{attr}' est un attribut interne du moteur, interdit "
                       f"meme sur self (renommer l'attribut du module ; noms reserves : "
                       f"core.linter.ENGINE_PRIVATE_ATTRS)")
            return
        owner = base is not None and self._is_owner(base)
        if owner or (base is not None and self._owner_like(base)):
            if attr not in _INTERNAL_DUNDERS or (owner and isinstance(base, ast.Call)):
                return  # prive du module ; super() verifie le type de self
            if (attr == "__init__" and isinstance(base, ast.Name) and not owner
                    and isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Load)):
                return  # lecture de <classe du fichier>.__init__
            hint = (_DICT_HINT if attr == "__dict__"
                    else " — seul super() est permis")
            self._emit("A024", node,
                       f"{where()} : '{attr}' interdit meme sur self (une methode appelee "
                       f"non liee recoit un autre objet){hint}")
            return
        if attr in _SAX_PRIVATE_ATTRS:
            self._emit("A024", node,
                       f"{where()} : '{attr}' interdit sur un autre objet que self/cls (interne "
                       f"de xml.sax : rouvre les entites externes, donc une URL, pendant "
                       f"parseString)")
            return
        imported = base is not None and self._imported_object(base) is not None
        loaded = (isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Load)) or (
            how is not None and how.startswith("getattr("))
        free = base is not None and not imported and not self._reached(base)
        if free and isinstance(base, ast.Name) and _is_private(attr) and (
                (id(self._binding_scope(base)), base.id) in self._relative_bound
                and base.id in self._local_submodules
                and self._bind_count.get(base.id) == 1):
            # `from . import aide` (un fichier du module) puis
            # `aide._normaliser(...)` : nom prive du module lui-meme, un seul
            # niveau (`aide._x._y` reste refuse).
            return
        if free and loaded and (attr in ENGINE_GENERIC_PRIVATE_ATTRS
                                or attr in _ENUM_MEMBER_SUNDERS):
            # `with inst._lock:` dans un decorateur ; `getattr(m, "_value_")`
            # d'un membre d'Enum : lecture d'un nom sans danger.
            return
        if _is_sunder(attr) and not imported and (
                (isinstance(base, ast.Attribute) and self._owner_like(base.value))
                or (isinstance(base, ast.Name) and base.id in self._new_instances
                    and not self._reached(base))):
            # Couleur.ROUGE._value_ (membre d'une Enum du fichier) ;
            # `obj = int.__new__(cls, v) ; obj._value_ = v` (motif Enum) ;
            # `[k._value_ for k in Couleur]`.
            return
        # Un nom prive que le module pose aussi sur self (`self._getframe`)
        # reste refuse sur un objet importe (`sys._getframe`).
        if (attr not in _INTERNAL_DUNDERS and attr in self._own_private and not imported
                and not (base is not None and self._reached(base))):
            return  # nom prive du module, sur une autre instance (other._a)
        hint = (" — dans une classe, utiliser super().__setattr__(...)"
                if attr in ("__setattr__", "__delattr__")
                else _DICT_HINT if attr == "__dict__" else "")
        self._emit("A024", node,
                   f"{where()} : acces a l'attribut interne '{attr}' d'un autre objet que "
                   f"self/cls interdit (contexte et objets du moteur compris){hint}")

    # -------- alias par affectation simple (o = os ; r = urllib.request)
    def _alias_fixpoint(self, nodes: list[ast.AST]) -> None:
        """Pre-passe des alias (`a = os`, `o: T = m`, walrus, getattr constant,
        `a, b = x, y`) jusqu'a un point fixe : une chaine de toute longueur,
        ecrite dans tout ordre (`d = c` avant `c = b` avant `b = a`, liaisons
        `global` dans des fonctions placees apres leur usage) est suivie
        jusqu'au module. Deux passes completes (comportement historique), puis
        seules les liaisons dont la valeur nomme un alias qui vient de changer
        sont reevaluees (avec les autres liaisons du meme nom, dans l'ordre).
        Un alias qui ne ferait que s'allonger (`a = a.x` : json, json.x,
        json.x.x...) garde sa valeur : il designe deja un objet importe.
        Au-dela de 8 reevaluations par liaison en moyenne, refus (A020) : le
        suivi ne serait pas fini."""
        pairs: list[tuple[ast.Name, ast.AST]] = []

        def flat(t: ast.AST, v: ast.AST) -> None:
            if isinstance(t, (ast.Tuple, ast.List)) and isinstance(v, (ast.Tuple, ast.List)):
                if len(t.elts) == len(v.elts):
                    for a, b in zip(t.elts, v.elts):
                        flat(a, b)
                return
            if isinstance(t, ast.Name):
                pairs.append((t, v))

        for n in nodes:
            if isinstance(n, ast.Assign):
                for t in n.targets:
                    flat(t, n.value)
            elif isinstance(n, (ast.AnnAssign, ast.NamedExpr)) and n.value is not None:
                flat(n.target, n.value)
        if not pairs:
            return

        def state(name: str) -> tuple:
            return self.aliases.get(name), self._local_mods.get(name)

        for t, v in pairs:
            self._alias_target(t, v)
        first = {t.id: state(t.id) for t, _ in pairs}
        for t, v in pairs:
            self._alias_target(t, v)
        changed = {name for name, st in first.items() if state(name) != st}
        if not changed:
            return
        by_dep: dict[str, list[int]] = {}
        by_target: dict[str, list[int]] = {}
        for i, (t, v) in enumerate(pairs):
            by_target.setdefault(t.id, []).append(i)
            for d in {x.id for x in ast.walk(v) if isinstance(x, ast.Name)}:
                by_dep.setdefault(d, []).append(i)
        budget = 8 * len(pairs) + 64
        while changed:
            todo = {i for name in changed for i in by_dep.get(name, ())}
            todo |= {j for i in list(todo) for j in by_target[pairs[i][0].id]}
            budget -= len(todo)
            if budget < 0:
                t = pairs[min(todo)][0]
                self._emit("A020", t,
                           f"suivi des alias inacheve ('{t.id}') : chaines d'alias trop "
                           f"longues ou circulaires — ecrire le module importe directement "
                           f"(`json.dumps`, pas une suite de `a = b`)")
                return
            names = {pairs[i][0].id for i in todo}
            before = {name: state(name) for name in names}
            for i in sorted(todo):
                self._alias_target(*pairs[i])
            changed = set()
            for name in names:
                old, new = before[name], state(name)
                if new == old:
                    continue
                if (old[0] and new[0] and old[1] == new[1]
                        and new[0].startswith(old[0] + ".")):
                    self.aliases[name] = old[0]  # ne fait que s'allonger : stable
                    continue
                changed.add(name)

    def _alias_target(self, target: ast.AST, value: ast.AST) -> None:
        """`nom = <module ou attribut de module importe>` : le nom local devient
        un alias du nom qualifie, comme un `import ... as`. Volontairement
        insensible au flot et a la portee (prudent : un alias reste un alias)."""
        if isinstance(target, (ast.Tuple, ast.List)) and isinstance(value, (ast.Tuple, ast.List)):
            if len(target.elts) == len(value.elts):
                for t, v in zip(target.elts, value.elts):
                    self._alias_target(t, v)
            return
        if not isinstance(target, ast.Name):
            return
        while isinstance(value, ast.NamedExpr):  # x = (m := (n := json))
            value = value.value
        resolved = self._alias_value(value)
        if resolved is None:
            return
        self.aliases[target.id] = resolved
        self._alias_assigned.add(target.id)
        own = self._own_file_module(value)
        if own is not None:
            # a = aide (fichier du module qui importe) : `a.json` == `aide.json` ;
            # s = pkg.sub : `s.json` == `pkg.sub.json`.
            self._local_mods[target.id] = self._own_mods(own)

    def _alias_value(self, value: ast.AST) -> str | None:
        """Nom qualifie que `nom = value` lie comme alias, sans rien modifier :
        fichier du module qui importe (`a = aide` -> `.aide`), getattr
        constant (`t = getattr(logging, "time")`, attrgetter), module ou
        attribut d'un module importe ; None sinon."""
        while isinstance(value, ast.NamedExpr):
            value = value.value
        own = self._own_file_module(value)
        if own is not None:
            head, _, rest = own.partition(".")
            return self.aliases[head] + (f".{rest}" if rest else "")
        if isinstance(value, ast.Call):
            return (self._imported_object(value)
                    if self._getattr_parts(value) is not None else None) or None
        if not isinstance(value, (ast.Name, ast.Attribute)):
            return None
        resolved = self._resolve(value)
        if (not resolved or resolved.startswith("?")
                or resolved.split(".", 1)[0] not in self._module_heads):
            return None
        return resolved

    def _check_self_import(self, node: ast.ImportFrom, mod: str) -> None:
        """Production : un import relatif qui vise le fichier qui l'ecrit
        (`from . import j as j2` dans module.py ou un __init__.py, `from
        ..pkg import Aide` dans pkg/__init__.py) relit ce que ce fichier lie,
        ce que le linter ne suit pas (`import os as j`, puis
        `j2.replace(...)`). Seul un sous-fichier au nom exact reste permis
        (`from . import aide` a cote de aide.py)."""
        root = self.report.module_path
        src = pathlib.Path(self.src)
        own = _local_file(root, src, node.level, mod)
        if own is None and not mod:
            own = _root_package(root, src, node.level)
        try:
            if own is None or own.resolve() != src.resolve():
                return
        except (OSError, ValueError):
            return
        tree = _parse_local(src, self._local_asts, None)
        for a in node.names:
            if a.name == "*" or _local_file(
                    root, src, node.level, ".".join(x for x in (mod, a.name) if x)) is None:
                self._emit("A013", node,
                           f"import relatif de '{a.name}' interdit : il vise le fichier qui "
                           f"l'ecrit ({src.name}), dont le linter ne suit pas les noms — "
                           f"employer le nom directement")
                return
            if tree is None or _rebinds_name(tree, a.name):
                # `import os as j` puis `from . import j as j2` a cote de j.py :
                # Python rend la liaison deja posee, pas le sous-fichier.
                self._emit("A013", node,
                           f"import relatif de '{a.name}' interdit : il vise le fichier qui "
                           f"l'ecrit ({src.name}), qui lie aussi '{a.name}' autrement : Python "
                           f"donne cette liaison, pas le sous-fichier — renommer l'un des deux")
                return

    def _bind_package_children(self, nodes: list[ast.AST]) -> bool:
        """Production, paquet (`__init__.py`, ou module.py, paquet des
        fichiers de la racine) : Python pose un sous-fichier dans l'espace de
        noms du paquet des qu'il est importe, ou que ce soit (`from .aide
        import f` ici, `from .pkg.aide import f` dans un autre fichier). Un
        nom de sous-fichier employe dans le paquet (`aide.X.replace(...)`
        sans import de `aide`) designe donc ce sous-fichier : il est suivi
        comme apres `from . import aide`, meme si le fichier lie aussi ce nom
        a une valeur ou a un import (sur-ensemble prudent) ; lie a un autre
        fichier du module, il est refuse (A013), comme un sous-fichier dont
        les fichiers ne sont pas tous suivis ou un dossier sans __init__.py.
        Seuls comptent les noms globaux (pas un parametre ou une variable
        locale). Vrai si un nom a ete ajoute."""
        src = pathlib.Path(self.src)
        root = self.report.module_path
        if not (src.name == "__init__.py" or _is_root_module(root, src)):
            return False
        used: dict[str, ast.Name] = {}
        for n in nodes:
            # Seul le nom global du paquet est pose : un parametre ou une
            # variable locale d'une fonction n'est pas ce sous-fichier. Un
            # corps de classe lit ses noms par LOAD_NAME (la classe, puis le
            # module) : il ne masque pas le nom global.
            if isinstance(n, ast.Name) and n.id not in used:
                scope = self._lookup(self._scope_of.get(id(n), self._module_scope), n.id)
                if scope is None or scope is self._module_scope or scope.kind == "class":
                    used[n.id] = n

        def rel_of(path: pathlib.Path) -> str:
            try:
                return path.resolve().relative_to(root.resolve()).as_posix()
            except (OSError, ValueError):
                return path.name

        added = False
        spaces: list[tuple[pathlib.Path, str]] = []
        children = _package_children(src.parent, spaces)
        for folder, cause in spaces:
            if folder.name in used:
                # `from .ns.aide import f` pose `ns` : ses sous-fichiers ne
                # sont pas suivis.
                self._emit("A013", used[folder.name],
                           f"nom '{folder.name}' du dossier pose par l'import dans le paquet "
                           f"interdit : {cause} ({rel_of(folder)})")
        for child, name in children:
            if child == src or name not in used:
                continue
            if name in self._local_mods:
                bound = self.aliases.get(name)
                # `import aide` (meme fichier, importe en absolu) : memes noms.
                # Lie par une etoile : compare a ce que lie le sous-fichier.
                if (isinstance(bound, str) and bound.lstrip(".") != name) or (
                        name in self._star_heads
                        and self._local_mods[name] != self._local_bindings_of(child, True, [])):
                    # `from . import outil as aide`, puis `from .aide import f`
                    # (ici ou ailleurs) : Python remplace `aide` par aide.py.
                    self._emit("A013", used[name],
                               f"nom '{name}' lie a un import ou a un autre fichier alors "
                               f"qu'un sous-fichier du paquet porte ce nom : Python le "
                               f"remplace par ce sous-fichier des qu'il est importe "
                               f"({rel_of(child)}) — renommer l'un des deux")
                continue
            truncated: list[tuple[pathlib.Path, str]] = []
            mods = self._local_bindings_of(child, True, truncated)
            if truncated:
                path, cause = truncated[0]
                self._emit("A013", used[name],
                           f"nom '{name}' du sous-fichier pose par l'import dans le paquet "
                           f"interdit : {cause} ({rel_of(path)}) — le linter ne suivrait pas "
                           f"les modules que ces fichiers importent")
            self._local_submodules.add(name)
            if mods:
                self._local_mods[name] = mods
                self._module_heads.update(t.split(".", 1)[0] for t in mods.values()
                                          if not t.startswith(_CYCLE_MARK))
            if name not in self.aliases and name not in self._module_scope.locals:
                self.aliases[name] = "." + name
            added = True
        return added

    def _check_package_shadows(self, nodes: list[ast.AST]) -> None:
        """Production (A013), paquet (`__init__.py`) : nom lie au niveau du
        module a un import ou a un alias d'import (`import json as aide`,
        `aide = json`, `from json import dumps as aide`) alors qu'un
        sous-fichier ou sous-paquet porte ce nom (aide.py). Python donne l'un
        ou l'autre selon l'ordre des imports (`import pkg.aide` pose le
        sous-fichier sur le paquet, `from .pkg import aide` garde la liaison
        si elle existe deja) ; le linter suivrait la liaison du paquet. Une
        liaison a un objet du fichier (`from .parse import parse`, def,
        constante) laisse suivre le sous-fichier (sur-ensemble) : permise,
        comme `from . import aide` (le sous-fichier lui-meme). Une liaison a
        un AUTRE fichier du module (`from . import outil as aide`, `aide =
        outil`) masque aussi le sous-fichier : refusee, comme `from .. import
        aide` (le paquet parent, jamais ce sous-fichier) et la liaison recue
        d'un frere ou du parent (_shadow_via_file). module.py (paquet des
        fichiers de la racine) est juge au fichier qui lit le nom (voir
        _bind_local_import) : `import json` avec un json.py a cote reste permis."""
        src = pathlib.Path(self.src)
        root = self.report.module_path
        if src.name != "__init__.py":
            return
        children = {name for _, name in _package_children(src.parent)}
        module = self._module_scope
        bound: dict[str, list[ast.AST]] = {
            name: list(self._bind_at.get((id(module), name), []))
            for name in children & module.locals}
        for n in nodes:  # `from .outils import *` qui lie `aide` a un import
            for name in children & set(self._star_targets.get(id(n), {})):
                bound.setdefault(name, []).append(n)
            if (isinstance(n, ast.ImportFrom) and n.level and (n.module or n.level > 1)
                    and any(a.name == "*" for a in n.names)):
                # `from .lien import *` ou lien.py lie `aide` a un AUTRE fichier
                # (`from . import outil as aide`) : _star_targets ne garde que
                # les noms lies a un import, le fichier part dans _local_mods.
                # `from .. import *` : ce que lie le paquet parent (ou module.py).
                for name in sorted(children):
                    if self._shadow_via_file(root, src, n, None, name):
                        self._emit("A013", n,
                                   f"'from {'.' * n.level}{n.module or ''} import *' lie "
                                   f"'{name}' a un autre "
                                   f"fichier du module dans le paquet alors qu'un de ses "
                                   f"sous-fichiers porte ce nom interdit : Python donne "
                                   f"l'un ou l'autre selon l'ordre des imports, le linter "
                                   f"suivrait le sous-fichier — renommer l'un des deux")
                        break

        def imported(at: ast.AST | None, name: str) -> bool:
            if isinstance(at, ast.Import):
                return True
            if isinstance(at, ast.ImportFrom):
                if name in self._star_targets.get(id(at), {}):
                    return True
                names = [a for a in at.names if (a.asname or a.name) == name]
                if not at.level and not any((id(at), a.name) in self._own_abs for a in names):
                    return True  # import absolu d'un paquet
                # fichier du module (relatif ou absolu) : s'il lie un import...
                if any((id(at), a.name) in self._local_bound for a in names):
                    return True
                for a in names:  # ... ou un AUTRE fichier (`from . import outil as aide`)
                    imp, al = self._own_abs.get((id(at), a.name), (at, a))
                    if imp.level > 1 and not imp.module:
                        # `from .. import aide` : ce que le paquet parent (ou
                        # module.py) lie sous ce nom, ou son propre aide.py,
                        # jamais le sous-fichier de ce paquet.
                        return True
                    if (imp.module or al.name != name) and _local_file(
                            root, src, imp.level,
                            ".".join(x for x in (imp.module, al.name) if x)) is not None:
                        return True
                    if imp.module and self._shadow_via_file(root, src, imp, al.name, name):
                        return True  # `from .lien import aide` : lien.py lie aide a outil.py
                return False
            if isinstance(at, ast.Name):
                value = self._assign_value.get(id(at))
                found = self._alias_value(value) if value is not None else "?"
                if found is not None and not found.startswith("."):
                    return True
                own = self._own_file_module(value) if value is not None else None
                return own is not None and own != name  # `aide = outil` (autre fichier)
            return False

        for name in sorted(bound):
            for at in bound[name]:
                if not imported(at, name):
                    continue
                self._emit("A013", at,
                           f"nom '{name}' lie a un import ou a un autre fichier du module dans "
                           f"le paquet alors qu'un de ses sous-fichiers porte ce nom "
                           f"interdit : Python donne l'un ou "
                           f"l'autre selon l'ordre des imports, le linter suivrait la liaison "
                           f"du paquet — renommer l'un des deux")
                break

    def _shadow_via_file(self, root: pathlib.Path, src: pathlib.Path, imp: ast.ImportFrom,
                         attr: str | None, name: str) -> bool:
        """Paquet (`__init__.py`) : vrai si `from .F import attr` (attr None :
        `from .F import *`) lie `name`, nom d'un sous-fichier, a un fichier du
        module dont les liaisons ne sont pas celles de ce sous-fichier
        (`lien.py` : `from . import outil as aide`, `aide = outil`). Le
        lecteur (`from .pkg import aide`) suivrait le sous-fichier aide.py,
        Python donne la liaison du paquet (outil.py). F qui lie le sous-fichier
        lui-meme (`from . import aide`, seule liaison de ce nom dans F), un
        fichier aux memes liaisons ou sans aucune : permis. `from .. import *`
        (module vide, niveau 2 ou plus) : F est le paquet parent, ou module.py
        a la racine."""
        f = _local_file(root, src, imp.level, imp.module or "")
        if f is None and not imp.module:
            f = _root_package(root, src, imp.level)
        if f is None or f == src:
            return False
        # Le __all__ de F n'est pas pris en compte : un autre fichier peut le
        # modifier (`lien.__all__.append('aide')`) ; refus prudent.
        tree = _parse_local(f, self._local_asts, None)
        truncated: list[tuple[pathlib.Path, str]] = []
        got = self._local_bindings_of(f, "*" if attr is None else False, truncated)
        pre = (attr or name) + "."
        via = {k[len(pre):]: v for k, v in got.items() if k.startswith(pre)}
        if not via:
            return False
        sub = _local_file(root, src, 1, name)
        if sub is not None and _binds_only_file(tree, f, root, attr or name, sub):
            return False
        own = self._local_bindings_of(sub, True, truncated) if sub is not None else {}
        return any(own.get(k) != v for k, v in via.items())

    def _check_binding_conflicts(self, nodes: list[ast.AST]) -> None:
        """Production (A020) : un nom lie a deux imports ou alias d'import
        differents dans des portees qui se voient (la meme, ou l'une contient
        l'autre) : `import os as a` puis `if c: import json as a`, try /
        except, `def f(): import json as a` (ou `a = json`, `global a`) sous
        un `import os as a` du module, methode, fonction imbriquee, `from
        .aide import *`. Le suivi des alias ne garde qu'une valeur par nom,
        celle de la derniere liaison VISITEE ; Python donne celle de la
        derniere EXECUTEE : `a.system(...)` dans run() serait lu
        `json.system`. Deux fonctions soeurs qui lient chacune le nom
        localement ne se voient pas : permis. Refus immediat si une cible est
        un fichier ou un objet du module (import relatif, absolu d'un fichier
        du module, etoile), un module surveille (_watched_module : os, sys,
        logging...) ou si une valeur nomme un autre nom en conflit ; sinon
        (idiome de repli `try: import ujson as json / except ImportError:
        import json`, `import datetime` puis `from datetime import datetime`
        dans une fonction, `level = logging.INFO` puis `logging.DEBUG`), les
        usages du nom sont verifies sous chaque cible (_verify_conflicts)."""
        found: dict[str, dict[int, tuple[_Scope, set[str], ast.AST]]] = {}
        values: dict[str, list[ast.AST]] = {}  # valeurs des liaisons par affectation
        own: set[str] = set()  # noms lies a un fichier ou objet du module, ou par etoile

        def add(node: ast.AST, at: ast.AST, name: str, target: str | None) -> None:
            if not target:
                return
            scope = self._scope_of.get(id(at), self._module_scope)
            while scope.kind == "comp" and scope.parent is not None:
                scope = scope.parent  # walrus : portee englobante
            if name in scope.globals:
                scope = self._module_scope
            elif name in scope.nonlocals and scope.parent is not None:
                scope = self._lookup(scope.parent, name) or self._module_scope
            found.setdefault(name, {}).setdefault(id(scope), (scope, set(), node))[1].add(target)

        def flat(t: ast.AST, v: ast.AST, node: ast.AST) -> None:
            if isinstance(t, (ast.Tuple, ast.List)) and isinstance(v, (ast.Tuple, ast.List)):
                if len(t.elts) == len(v.elts):
                    for a, b in zip(t.elts, v.elts):
                        flat(a, b, node)
            elif isinstance(t, ast.Name):
                values.setdefault(t.id, []).append(v)
                add(node, t, t.id, self._alias_value(v))

        for n in nodes:
            if isinstance(n, ast.Import):
                for a in n.names:
                    head = a.name.split(".", 1)[0]
                    if (id(n), a.name) in self._own_abs:
                        own.add(a.asname or head)  # `import aide` : fichier du module
                    add(n, n, a.asname or head, a.name if a.asname else head)
            elif isinstance(n, ast.ImportFrom):
                for a in n.names:
                    if a.name == "*":
                        for name, target in self._star_targets.get(id(n), {}).items():
                            own.add(name)
                            add(n, n, name, target)
                    else:
                        if n.level or (id(n), a.name) in self._own_abs:
                            own.add(a.asname or a.name)
                        add(n, n, a.asname or a.name,
                            self._relative_target(n, a) if n.level
                            else self._from_target(n.module or "", 0, a.name))
            elif isinstance(n, ast.Assign):
                for t in n.targets:
                    flat(t, n.value, n)
            elif isinstance(n, (ast.AnnAssign, ast.NamedExpr)) and n.value is not None:
                flat(n.target, n.value, n)
        conflicts: dict[str, tuple[set[str], set[str], ast.AST]] = {}
        for name, scopes in found.items():
            every = {t for _, targets, _ in scopes.values() for t in targets}
            if len(every) < 2:
                continue
            for scope, targets, node in scopes.values():
                seen = set(targets)
                s = scope.parent
                while s is not None and len(seen) < 2:
                    seen |= scopes[id(s)][1] if id(s) in scopes else set()
                    s = s.parent
                if len(seen) > 1:
                    conflicts[name] = (every, seen, node)
                    break
        for name, (every, seen, node) in sorted(conflicts.items()):
            if name in own or name in self._local_mods or name in self._local_submodules or any(
                    t.startswith((".", _CYCLE_MARK)) for t in every):
                why = "un fichier ou un objet du module (import relatif ou etoile) en est une cible"
            elif any(self._watched_module(t) for t in every):
                why = f"module surveille ({', '.join(sorted(t for t in every if self._watched_module(t))[:2])})"
            elif any(isinstance(x, ast.Name) and x.id != name and x.id in conflicts
                     for v in values.get(name, ()) for x in ast.walk(v)):
                why = "une valeur nomme un autre nom lie a plusieurs imports"
            else:
                self._deferred_conflicts[name] = (sorted(every), node)
                continue
            self._conflict_refusal(name, seen, node, why)

    def _conflict_refusal(self, name: str, targets: Iterable[str], node: ast.AST,
                          why: str) -> None:
        shown = sorted(t if not t.startswith(_CYCLE_MARK) else "fichier en cycle"
                       for t in set(targets))
        self._emit("A020", node,
                   f"nom '{name}' lie a plusieurs imports ou alias differents "
                   f"({', '.join(shown[:3])}) dans des portees qui se voient interdit : "
                   f"le linter ne suit qu'une valeur par nom et ne sait pas laquelle vaut "
                   f"a l'execution ({why}) — utiliser un nom par import")

    def _watched_module(self, target: str) -> bool:
        """Cible d'alias qui est un module que le linter surveille : sensible
        (un de ses attributs ou sa reference nue est refuse : os, sys,
        logging, yaml...), refuse a l'import, ou du moteur."""
        mod = target if target in self._imported_modules else _module_target(target)
        if mod is None:
            return False
        return (mod in _BARE_SENSITIVE_MODULES
                or mod.split(".", 1)[0] in ENGINE_PACKAGES | ENGINE_ROOT_PACKAGES
                or any(_matches(mod, names) for names in (
                    HARD_DENY_IMPORTS, SOFT_DENY_IMPORTS, PROD_DENY_IMPORTS, PROD_DENY_NAMES)))

    def _verify_conflicts(self, tree: ast.Module) -> None:
        """Noms lies a plusieurs imports que _check_binding_conflicts n'a pas
        refuses : le fichier est relu avec l'alias de chaque nom force sur une
        de ses cibles partout (walker de verification, rapport jetable) ; la
        relecture k prend la k-ieme cible de chaque nom, si bien que chaque
        cible de chaque nom est relue (autant de relectures que de cibles du
        nom qui en a le plus : un module qui cumule les replis ne coute pas
        plus). Ces noms ne se nomment pas l'un l'autre (sinon refus immediat).
        Toute erreur que la lecture normale n'a pas vue -> A020 : Python peut
        donner ces cibles la ou le suivi en voyait d'autres. Rien a faire si
        le fichier est deja refuse ; un nom a plus de _CONFLICT_MAX_RUNS
        cibles : refus."""
        def error(code: str) -> bool:
            return not (code in WARNING_CODES or code.startswith("W"))

        if any(error(code) for code, _, _ in self._emitted):
            return
        names = sorted(self._deferred_conflicts)
        for name in names:
            targets, node = self._deferred_conflicts[name]
            if len(targets) > _CONFLICT_MAX_RUNS:
                self._conflict_refusal(name, targets, node,
                                       "trop d'imports differents a verifier pour ce nom")
                return
        runs = max((len(self._deferred_conflicts[n][0]) for n in names), default=0)
        for k in range(runs):
            forced = {n: self._deferred_conflicts[n][0][k % len(self._deferred_conflicts[n][0])]
                      for n in names}
            scratch = LintReport(module_path=self.report.module_path)
            walker = DenyListWalker(scratch, pathlib.Path(self.src), self.manifest,
                                    is_test=self.is_test, depth=self.depth, forced=forced)
            walker._local_memo = self._local_memo  # ne dependent que des fichiers
            walker._local_asts = self._local_asts
            walker.visit(tree)
            new = [i for i in scratch.issues if error(i.code)
                   and (i.code, i.line, i.col) not in self._emitted]
            if new:
                targets, node = self._deferred_conflicts[names[0]]
                shown = ", ".join(f"'{n}' = {t}" for n, t in forced.items())
                self._conflict_refusal(
                    names[0], targets, node,
                    f"avec {shown} : {new[0].code} ligne {new[0].line}, {new[0].message[:160]}")
                return

    def visit_Assign(self, node: ast.Assign) -> None:
        for target in node.targets:
            self._alias_target(target, node.value)
        self._check_class_binding(node, [t.id for t in node.targets if isinstance(t, ast.Name)],
                                  node.value)
        self.generic_visit(node)

    def visit_AnnAssign(self, node: ast.AnnAssign) -> None:
        if node.value is not None:
            self._alias_target(node.target, node.value)
            if isinstance(node.target, ast.Name):
                self._check_class_binding(node, [node.target.id], node.value)
        self.generic_visit(node)

    def visit_NamedExpr(self, node: ast.NamedExpr) -> None:
        self._alias_target(node.target, node.value)
        if not self._check_class_binding(node, [node.target.id], node.value) and not (
                id(node) in self._module_ok or id(node) in self._attr_bases
                or id(node) in self._call_funcs):
            # `[(m := json)]`, `f((m := logging.time))`, `return (m := json)` : le
            # walrus rend le module comme valeur (la cible seule est suivie).
            self._bare_module_ref(node, self._value_name(node))
        self.generic_visit(node)

    def visit_AugAssign(self, node: ast.AugAssign) -> None:
        # `e = os.environ ; e |= {...}` modifie l'environnement en place.
        if (not self.is_test and isinstance(node.target, ast.Name)
                and self.aliases.get(node.target.id) in ("os.environ", "os.environb")):
            self._emit("A025", node,
                       f"affectation augmentee de '{node.target.id}' interdite : un module "
                       f"ne modifie pas l'environnement du processus (os.environ)")
        self.generic_visit(node)

    def _soft_denied_ref(self, node: ast.AST, resolved: str | None) -> None:
        """Reference pointee a un module reseau brut (urllib.request.urlopen
        apres `import urllib`, http.client..., alias compris) : meme regle que
        l'import correspondant."""
        if (not resolved or "." not in resolved or resolved.startswith(("?", "."))
                or self.is_test):
            return
        if _matches(resolved, PROD_DENY_NAMES):
            # `from string import Formatter`, `typing.get_type_hints(f)`.
            self._emit("A020", node,
                       f"reference a '{resolved}' interdite (evalue ou importe du code "
                       f"donne en chaine)")
            return
        if _matches(resolved, PROD_DENY_IMPORTS):
            # `import logging` puis `logging.config.dictConfig(...)`.
            self._emit("A010", node,
                       f"reference a '{resolved}' interdite hors tests (introspection, ou "
                       f"code et imports donnes en chaine)")
            return
        if not _matches(resolved, SOFT_DENY_IMPORTS):
            return
        self._emit("A010", node,
                   f"SOFT_DENY reference a '{resolved}' interdite "
                   f"(utiliser ctx.http_session)")

    # -------- imports
    def _check_import(self, node: ast.AST, mod: str) -> None:
        if not mod:
            return
        # a tout niveau (`import pkg.tests.aide`) ; core/registry.py refuse
        # aussi ces dossiers a tout niveau au chargement (defense en profondeur).
        if not self.is_test and set(mod.split(".")) & NON_PROD_PACKAGES:
            self._emit("A013", node,
                       f"import de '{mod}' interdit hors tests (code de test/fixtures)")
            return
        if _matches(mod, HARD_DENY_IMPORTS):
            self._emit("A010", node, f"HARD_DENY import '{mod}' interdit")
            return
        if self._denied_name(mod):
            self._emit("A020", node, f"import de '{mod}' interdit")
            return
        if _matches(mod, PROD_DENY_IMPORTS):
            if not self.is_test:
                self._emit("A010", node,
                           f"import '{mod}' interdit hors tests (introspection, ou code et "
                           f"imports donnes en chaine : atteint les internes du moteur)")
            return
        if _matches(mod, PROD_DENY_NAMES):
            if not self.is_test:
                self._emit("A020", node,
                           f"import de '{mod}' interdit hors tests (evalue ou importe du "
                           f"code donne en chaine)")
            return
        if _matches(mod, SOFT_DENY_IMPORTS):
            if self.is_test:
                return  # mocks reseau autorises dans tests/
            self._emit(
                "A010", node,
                f"SOFT_DENY import '{mod}' interdit (utiliser ctx.http_session)"
            )

    def _check_engine_import(self, node: ast.AST, mod: str,
                             names: list[ast.alias] | None = None) -> None:
        """Production : du moteur, seul `from core.sdk import <nom public>`
        (MODULE_SDK.md §2.6 regle 1). `from core.http import httpx`, `from
        core.linter import subprocess`, `import core.sdk`, `import
        cli.cosint`, `from modules import x`... sont refuses."""
        head = mod.split(".", 1)[0]
        if self.is_test or head not in ENGINE_PACKAGES | ENGINE_ROOT_PACKAGES:
            return
        if names is not None and mod == "core.sdk":
            bad = [a.name for a in names
                   if a.name != "*" and a.name not in SDK_PUBLIC_NAMES]
            if not bad:
                return
            what = f"from core.sdk import {', '.join(bad)}"
        elif names is not None:
            what = f"from {mod} import {', '.join(a.name for a in names)}"
        else:
            what = f"import {mod}"
        self._emit("A014", node,
                   f"'{what}' interdit : un module n'importe du moteur que "
                   f"'from core.sdk import <nom public>'")

    def _check_import_path(self, node: ast.AST, dotted: str) -> None:
        """`import __pycache__.x` : code jamais linte (bytecode compris)."""
        if "__pycache__" in dotted.split("."):
            self._emit("A013", node, f"import depuis __pycache__ interdit ('{dotted}')")

    def _truncated_message(self, kind: str, name: str, key: tuple[int, str]) -> str:
        """Message A013 d'un import dont les fichiers atteints ne sont pas
        tous suivis : la cause et le fichier en cause."""
        path, cause = self._local_truncated[key]
        try:
            rel = path.resolve().relative_to(self.report.module_path.resolve()).as_posix()
        except (OSError, ValueError):
            rel = path.name
        return (f"import {kind} de '{name}' interdit : {cause} ({rel}) — le linter ne "
                f"suivrait pas les modules que ces fichiers importent")

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            self._check_import_path(node, alias.name)
            self._check_engine_import(node, alias.name)
            self._check_import(node, alias.name)
            self._module_heads.add(alias.name.split(".", 1)[0])
            bound = alias.asname or alias.name.split(".", 1)[0]
            own = (id(node), alias.name) in self._own_abs
            if own and (id(node), alias.name) in self._local_truncated:
                # Fichier du module importe en absolu (`import aide`) : ce qu'il
                # lie est suivi comme pour `from . import aide` (_absolute_own).
                self._emit("A013", node, self._truncated_message(
                    "absolu", alias.name, (id(node), alias.name)))
            if (id(node), alias.name) in self._local_bound:
                pass  # `import outils.aide as a`, outils lie aide a un import
            elif alias.asname:
                self.aliases[alias.asname] = alias.name
            else:
                head = alias.name.split(".", 1)[0]
                self.aliases[head] = head
            self._check_bind(node, bound)
            # `class K: import os` puis `K.os.system(...)` : jamais suivi.
            self._check_class_binding(
                node, [bound], None,
                module=("." + bound if own and bound in self._local_mods
                        else alias.name if alias.asname else alias.name.split(".", 1)[0]),
                how=f"import {alias.name}" + (f" as {alias.asname}" if alias.asname else ""))

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        mod = node.module or ""
        self._check_import_path(node, mod)
        if node.level:
            if node.level > self.depth:
                # module.py est la racine du paquet du module : `from .. import x`
                # sortirait vers le paquet des modules charges, ou ailleurs.
                self._emit("A023", node,
                           f"import relatif de niveau {node.level} interdit : il sort "
                           f"du dossier du module")
            if not self.is_test:
                # import relatif : refuse vers tests/fixtures, a tout niveau
                # (`from .pkg.tests import f` : core/registry.py le refuse
                # aussi a tout niveau au chargement, en defense en profondeur).
                names = {a.name for a in node.names}
                if set(mod.split(".") if mod else ()) & NON_PROD_PACKAGES \
                        or names & NON_PROD_PACKAGES:
                    self._emit("A013", node, "import relatif vers tests/fixtures interdit")
                elif "*" in names and self._star_all(node) & NON_PROD_PACKAGES:
                    # `from . import *` : le __all__ du paquet nomme tests/fixtures.
                    self._emit("A013", node,
                               "import relatif * dont le __all__ nomme tests/fixtures "
                               "(ou d'un paquet qui contient tests/fixtures) interdit")
                self._check_self_import(node, mod)
        else:
            self._check_engine_import(node, mod, node.names)
            self._check_import(node, mod)
        for alias in node.names:
            shim = self._own_abs.get((id(node), alias.name))
            if not self.is_test and (id(node), alias.name) in self._local_truncated:
                self._emit("A013", node, self._truncated_message(
                    "absolu" if shim else "relatif", alias.name, (id(node), alias.name)))
            if alias.name == "*":
                if not node.level and mod:
                    self._emit("A012", node, f"'from {mod} import *' interdit (alias opaques)")
                continue
            self._check_import_path(node, alias.name)
            if not self.is_test and alias.name in ("__main__", "__mp_main__"):
                # `from rlcompleter import __main__` (ou de tout module qui
                # l'importe) : le __main__ du processus, cli/cosint.py.
                self._emit("A014", node,
                           f"'from {'.' * node.level}{mod} import {alias.name}' interdit "
                           f"(cli/cosint.py quand le moteur tourne par `python -m cli.cosint`)")
            if alias.name in _IMPORT_MACHINERY_NAMES:
                self._emit("A022", node, f"import de '{alias.name}' interdit (chargeur d'import)")
            # Import absolu d'un fichier du module (`from aide import f`) : un
            # objet importe, sous un nom global (voir _absolute_own).
            full = (self._relative_target(node, alias) if node.level
                    else self._from_target(mod, 0, alias.name))
            if not node.level:
                # `from urllib import request` == `import urllib.request` :
                # le nom complet passe par les memes listes que l'import pointe.
                self._check_import(node, f"{mod}.{alias.name}")
                if not full.startswith("."):
                    self._module_heads.add(full.split(".", 1)[0])
            if (not node.level and mod and alias.name in _REEXPORT_MODULE_NAMES
                    and not full.startswith(".")):
                # `from logging import os`, `from core.http import httpx` :
                # meme regle que `import os`. Un import relatif (`from .aide
                # import code`) designe un fichier du module, linte lui-meme.
                self._check_import(node, full)
                self._module_heads.add(full.split(".", 1)[0])
            self._check_bind(node, alias.asname or alias.name)
            if (id(node), alias.name) not in self._local_bound:
                self.aliases[alias.asname or alias.name] = full
            if self.is_test or self._class_scope(node) is None:
                continue
            bound = alias.asname or alias.name
            target = self.aliases.get(bound) or full
            if (node.level or shim) and (id(node), alias.name) not in self._local_bound:
                module = "." + bound if bound in self._local_mods else None
            elif target.startswith("."):
                module = None
            else:
                module = (target if target in self._imported_modules
                          else _module_target(target))
            if module is not None:
                # `class K: from logging import time as t` puis `K.t.monotonic = f`.
                self._check_class_binding(
                    node, [bound], None, module=module,
                    how=f"from {'.' * node.level}{mod} import {alias.name}"
                        + (f" as {alias.asname}" if alias.asname else ""))

    def _reexport_ref(self, node: ast.AST, resolved: str | None, *,
                      as_value: bool) -> None:
        """Module sensible atteint comme ATTRIBUT d'un module importe qui le
        reexporte (`logging.os.system`, `o = logging.os`, `getattr(logging,
        "os")`, `logging.handlers.pickle`) : memes regles que l'acces direct.
        Un suffixe pointe n'est refuse que s'il forme un nom interdit
        (`HTTPError.code` reste permis) ; un module pris comme valeur
        seulement derriere un chemin de modules (`logging.handlers`)."""
        if not resolved or resolved.startswith("?") or "." not in resolved:
            return
        parts = resolved.split(".")
        if parts[0] not in self._module_heads:
            return
        for i in range(1, len(parts)):
            if parts[i] not in _REEXPORT_MODULE_NAMES:
                continue
            suffix = ".".join(parts[i:])
            if self._denied_name(suffix):
                self._emit("A020", node,
                           f"reference a '{resolved}' interdite ('{suffix}' par reexport)")
                return
            if i < len(parts) - 1:
                if not self.is_test and _matches(suffix, SOFT_DENY_IMPORTS):
                    self._emit("A010", node,
                               f"SOFT_DENY reference a '{resolved}' interdite ('{suffix}' "
                               f"par reexport, utiliser ctx.http_session)")
                    return
                if not self.is_test and _matches(suffix, PROD_DENY_IMPORTS):
                    self._emit("A010", node,
                               f"reference a '{resolved}' interdite ('{suffix}' par "
                               f"reexport : introspection)")
                    return
                continue
            if not as_value or not _module_like(parts[:i]):
                return
            if not self.is_test and _matches(suffix, PROD_DENY_IMPORTS):
                self._emit("A010", node,
                           f"module '{suffix}' atteint par reexport ('{resolved}') interdit "
                           f"(introspection)")
            elif _matches(suffix, HARD_DENY_IMPORTS):
                self._emit("A010", node,
                           f"HARD_DENY module '{suffix}' atteint par reexport "
                           f"('{resolved}') interdit")
            elif not self.is_test and _matches(suffix, SOFT_DENY_IMPORTS):
                self._emit("A010", node,
                           f"SOFT_DENY module '{suffix}' atteint par reexport "
                           f"('{resolved}') interdit (utiliser ctx.http_session)")
            elif not self.is_test and suffix in _BARE_SENSITIVE_MODULES:
                self._emit("A020", node,
                           f"reference nue au module '{suffix}' par reexport "
                           f"('{resolved}') interdite — ecrire {suffix}.<nom> apres "
                           f"un import direct")
            return

    # -------- references (noms et attributs)
    def visit_Name(self, node: ast.Name) -> None:
        if node.id in _IMPORT_MACHINERY_NAMES:
            self._emit("A022", node, f"nom '{node.id}' interdit (chargeur d'import)")
        elif node.id in _IMPORT_CONTEXT_NAMES and not isinstance(node.ctx, ast.Load):
            self._emit("A023", node,
                       f"affectation de '{node.id}' interdite (resolution des imports)")
        if not isinstance(node.ctx, ast.Load):
            self._check_bind(node, node.id)
        elif id(node) not in self._safe_refs:
            if node.id == "locals" and not self.is_test and self._is_builtin(node, "locals"):
                why = self._locals_refusal(node)
                if why is not None:
                    self._emit("A020", node, why)
            self._check_call_only(node, self._resolve(node))
            resolved = self.aliases.get(node.id, node.id)
            if self._denied_name(resolved) or resolved in _YAML_LOAD:
                self._emit("A020", node, f"reference a '{resolved}' interdite")
            elif node.id in self.aliases:
                self._soft_denied_ref(node, resolved)
                self._bare_sensitive_ref(node, resolved)
                self._bare_module_ref(node, resolved)
                self._reexport_ref(node, resolved,
                                   as_value=id(node) not in self._attr_bases)
            elif (node.id in ("getattr", "setattr", "delattr") and not self.is_test
                  and id(node) not in self._call_funcs):
                # `g = getattr` puis `g(logging, "os")` : invisible ensuite.
                self._emit("A020", node,
                           f"{node.id} utilise comme valeur interdit (appeler "
                           f"{node.id}(...) directement)")
        self.generic_visit(node)

    def _locals_refusal(self, node: ast.Name) -> str | None:
        """Production : message de refus de `locals` (builtin), ou None si
        permis. Permis seulement APPELE dans le corps d'une fonction ou d'une
        lambda (comprehensions traversees) : il rend alors une copie de ses
        variables. Ailleurs (module, corps de classe, valeur par defaut,
        decorateur, annotation d'une def : evalues dans la portee englobante)
        il rend l'espace de noms de la classe ou du module, modifiable
        (`locals()["__match_" + "args__"] = ...`). Refuse aussi quand une
        variable locale ou libre de la fonction est un import ou un alias
        suivi (`m = json ; locals()["m"].dumps = None`)."""
        if id(node) not in self._call_funcs:
            return ("locals pris comme valeur interdit : il rend l'espace de noms de la "
                    "fonction, de la classe ou du module")
        s = self._scope_of.get(id(node), self._module_scope)
        while s.kind == "comp" and s.parent is not None:
            s = s.parent
        if s.kind != "function":
            return ("locals() interdit hors du corps d'une fonction ou d'une lambda (module, "
                    "corps de classe, valeur par defaut, decorateur, annotation) : il rend "
                    "l'espace de noms de la classe ou du module, modifiable")
        names: set[str] = set()
        cur: _Scope | None = s
        while cur is not None:  # variables locales et libres (fonctions englobantes)
            if cur.kind == "function":
                names |= cur.locals
            cur = cur.parent
        held = sorted(n for n in names if n in self.aliases)
        if held:
            return (f"locals() interdit dans une fonction ou '{held[0]}' est un import ou un "
                    f"alias suivi ('{self.aliases[held[0]]}') : locals()['{held[0]}'] le "
                    f"rendrait sans que le linter le suive")
        return None

    def _sensitive_target(self, node: ast.AST) -> str | None:
        target = self._resolve(node)
        if target and target.split(".", 1)[0] in _SENSITIVE_GETATTR_TARGETS:
            return target
        return None

    def _evasion_attr(self, attr: str, base: ast.AST | None = None) -> bool:
        """Attribut d'evasion (A022) : tout le code, plus __self__, __func__...
        en production. `super().__init_subclass__(**kw)` (et
        __class_getitem__, __subclasshook__) reste permis : c'est la chaine
        des classes du module elle-meme."""
        if attr in EVASION_ATTRS:
            return True
        if self.is_test or attr not in _PROD_EVASION_ATTRS:
            return False
        return not (attr in _SUPER_OK_EVASION_ATTRS and isinstance(base, ast.Call)
                    and self._is_owner(base))

    def _check_attr_name(self, node: ast.AST, attr: str, how: str | None) -> None:
        """Nom d'attribut refuse quelle que soit sa base (base inconnue :
        `loop.subprocess_shell`, `conn.load_extension`, `impl.createDOMBuilder`),
        par attribut, getattr/attrgetter constants ou motif de classe."""
        def where() -> str:
            return how if how is not None else f"'{ast.unparse(node)}'"

        if attr in _HARD_DENIED_ATTRS:
            self._emit("A020", node,
                       f"{where()} : '{attr}' interdit (lance une commande ou charge du code "
                       f"natif hors du moteur)")
        elif (not self.is_test and attr in _PROD_NETWORK_ATTRS
              and not (isinstance(node, ast.Attribute)
                       and (self._is_owner(node.value) or self._owner_like(node.value)
                            or self._local_instance_with(node.value, attr)))):
            # self.create_connection() : methode du module, pas la boucle asyncio.
            self._emit("A010", node,
                       f"{where()} : '{attr}' interdit (ouvre une connexion hors de "
                       f"ctx.http_session)")
        elif not self.is_test and attr in ("__main__", "__mp_main__"):
            # `rlcompleter.__main__` : le module importe __main__, cli/cosint.py.
            self._emit("A014", node,
                       f"{where()} : '{attr}' interdit (cli/cosint.py quand le moteur tourne "
                       f"par `python -m cli.cosint`)")

    def _check_cycle_path(self, node: ast.Attribute) -> None:
        """Production (A013) : chemin d'un fichier du module qui revient, par
        un cycle d'imports de fichiers entiers, a un fichier deja sur le
        chemin d'import (`a.b.a`, ou un nom que b.py lie a travers lui) : le
        linter ne developpe pas ses cles (_CYCLE_MARK). Signale au noeud dont
        le chemin est exactement la cle marquee (le plus interieur)."""
        dotted = self._dotted(node, walrus=True)
        head, _, rest = (dotted or "").partition(".")
        value = self._local_mods.get(head, {}).get(rest) if rest else None
        if not value or not value.startswith(_CYCLE_MARK):
            return
        root: ast.AST = node
        while isinstance(root, ast.Attribute):
            root = root.value
        if self._shadowed(root):
            return
        if value.startswith(_MULTI_MARK):
            self._emit("A013", node,
                       f"chemin '{dotted}' interdit : '{rest}' est lie a plusieurs imports ou "
                       f"alias differents dans ce fichier du module, le linter ne sait pas "
                       f"lequel suivre — importer directement le module voulu")
            return
        self._emit("A013", node,
                   f"chemin '{dotted}' interdit : il revient par un cycle d'imports de "
                   f"fichiers entiers a un fichier deja importe, que le linter ne suit pas "
                   f"une seconde fois — ecrire {head}.<nom>, ou importer directement le "
                   f"fichier vise")

    def visit_Attribute(self, node: ast.Attribute) -> None:
        self._attr_bases.add(id(node.value))
        self._check_attr_name(node, node.attr, None)
        if not self.is_test:
            self._check_cycle_path(node)
        if isinstance(node.ctx, ast.Load):
            self._check_call_only(node, self._resolve(node))
        if self._evasion_attr(node.attr, node.value):
            self._emit("A022", node, f"acces a l'attribut '{node.attr}' interdit")
        elif node.attr == "__dict__":
            # os.__dict__["system"], sys.__dict__[...] : getattr deguise.
            target = self._sensitive_target(node.value)
            if target:
                self._emit("A020", node, f"acces a '{target}.__dict__' interdit")
        if node.attr in _CLASS_NAME_ATTRS and isinstance(node.ctx, ast.Load):
            self._type_ok.add(id(node.value))  # type(x).__name__ : seulement nomme
        if node.attr == "__package__" and not isinstance(node.ctx, ast.Load):
            self._emit("A023", node,
                       "affectation de '__package__' interdite (resolution des imports)")
        if id(node) not in self._exempt_attrs:
            self._check_private_name(node, node.value, node.attr, None)
        if not isinstance(node.ctx, ast.Load):
            if node.attr == "__class__":
                if not self.is_test:
                    self._emit("A025", node, f"changer la classe d'un objet interdit "
                                             f"('{ast.unparse(node)}')")
            else:
                self._check_dunder_store(node, node.attr, lambda: f"'{ast.unparse(node)}'",
                                         node.value)
                self._check_sunder_store(node, node.value, node.attr,
                                         lambda: f"'{ast.unparse(node)}'")
            self._check_ctx_mutation(node, node.value, lambda: ast.unparse(node), node.attr)
        elif (node.attr == "__class__" and not self.is_test and id(node) not in self._type_ok
              and self._reached(node.value)):
            self._emit("A025", node,
                       f"'{ast.unparse(node)}' interdit : la classe d'un objet du contexte "
                       f"permet d'en fabriquer un autre")
        if id(node) not in self._safe_refs:
            resolved = self._resolve(node)
            if self._denied_name(resolved) or resolved in _YAML_LOAD:
                self._emit("A020", node, f"reference a '{resolved}' interdite")
            else:
                self._soft_denied_ref(node, resolved)
                if isinstance(node.ctx, ast.Load):
                    self._bare_sensitive_ref(node, resolved)
                    self._bare_module_ref(node, resolved)
                self._reexport_ref(node, resolved,
                                   as_value=isinstance(node.ctx, ast.Load)
                                   and id(node) not in self._attr_bases)
            parts = (resolved or "").split(".")
            if (not self.is_test and len(parts) >= 3
                    and _environ_name(".".join(parts[:-1])) is not None
                    and (len(parts) == 3 or parts[0] in self._module_heads)
                    and parts[-1] in _ENVIRON_MUTATORS):
                self._emit("A025", node,
                           f"'{ast.unparse(node)}' interdit : un module ne modifie pas "
                           f"l'environnement du processus (os.environ)")
        self.generic_visit(node)

    # -------- calls
    def _under_workdir(self, node: ast.AST) -> bool:
        """ctx.workdir..., ctx.workdir / "x" / "y" ..."""
        while isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            node = node.left
        dotted = self._dotted(node) or ""
        return dotted == "ctx.workdir" or dotted.startswith("ctx.workdir.")

    def _yaml_loader_safe(self, node: ast.Call) -> bool:
        loader: ast.AST | None = None
        if len(node.args) >= 2:
            loader = node.args[1]
        for kw in node.keywords:
            if kw.arg == "Loader":
                loader = kw.value
        if loader is None:
            return False
        name = self._resolve(loader)
        return bool(name) and name in _YAML_SAFE_LOADERS

    def visit_Call(self, node: ast.Call) -> None:
        self._call_funcs.add(id(node.func))
        name = self._resolve(node.func)
        if name in _YAML_LOAD and self._yaml_loader_safe(node):
            self._safe_refs.add(id(node.func))
        if len(node.args) == 2 and (self._is_builtin(node.func, "isinstance")
                                    or self._is_builtin(node.func, "issubclass")):
            self._mark_type_check(node.args[1])
        if (isinstance(node.func, ast.Attribute) and node.func.attr == "parse"
                and isinstance(node.func.value, ast.Call) and not node.func.value.args
                and not node.func.value.keywords
                and self._resolve(node.func.value.func) == "string.Formatter"):
            # string.Formatter().parse(modele) : decoupe le modele sans rien
            # lire (get_field / format restent refuses).
            self._safe_refs.add(id(node.func.value.func))
        if self._explicit_base_init(node):
            # Base.__init__(self, ...), json.JSONEncoder.__init__(self, ...) :
            # appel explicite d'une classe parente (jamais
            # ctx.http_session.__init__(self, ...) ni type(self).__init__).
            self._exempt_attrs.add(id(node.func))
        if self._object_setattr_on_self(node):
            # object.__setattr__(self, "x", v) dans une methode (dataclass
            # gelee) : memes controles que setattr(self, "x", v).
            self._exempt_attrs.add(id(node.func))
            attr = node.args[1].value  # type: ignore[attr-defined]
            how = f"object.__setattr__(self, '{attr}', ...)"
            if attr in EVASION_ATTRS:
                self._emit("A022", node, f"{how} interdit")
            elif attr in _IMPORT_CONTEXT_NAMES:
                self._emit("A023", node, f"{how} interdit (resolution des imports)")
            elif attr in ENGINE_OBJECT_PUBLIC_ATTRS and not self.is_test:
                self._emit("A025", node,
                           f"{how} interdit : '{attr}' est un attribut d'un objet du moteur "
                           f"(contexte, client HTTP) et object.__setattr__ passe outre sa "
                           f"protection si la methode est appelee non liee — renommer le "
                           f"champ")
            self._check_private_name(node, node.args[0], attr, how)
            self._check_dunder_store(node, attr, lambda: how)
            self._check_sunder_store(node, node.args[0], attr, lambda: how)
            self._check_ctx_mutation(node, node.args[0], lambda: how, attr)
        # getattr / setattr dynamiques sur cibles sensibles.
        if name in ("getattr", "setattr", "delattr", "hasattr") and node.args:
            target = self._resolve(node.args[0])
            if (isinstance(node.args[0], ast.Name) and target == node.args[0].id
                    and target not in self.aliases and target != "__builtins__"):
                # Variable jamais liee a un import (parametre `nt` d'un
                # namedtuple) : pas le module du meme nom.
                target = "?" + target
            if target and target.split(".", 1)[0] in _SENSITIVE_GETATTR_TARGETS:
                self._emit("A020", node,
                           f"{name}() dynamique sur '{target}' interdit")
            elif len(node.args) >= 2 and isinstance(node.args[1], ast.Constant) \
                    and isinstance(node.args[1].value, str):
                attr = node.args[1].value
                # getattr(typing, "Self", None) : le module n'est pas pris
                # comme valeur, l'attribut est juge comme `typing.Self`.
                self._attr_bases.add(id(node.args[0]))
                self._check_own_file_getattr(node, node.args[0], attr, f"{name}(..., '{attr}')")
                self._check_attr_name(node, attr, f"{name}(..., '{attr}')")
                if self._evasion_attr(attr):
                    self._emit("A022", node, f"{name}(..., '{attr}') interdit")
                elif target and self._denied_name(f"{target}.{attr}"):
                    self._emit("A020", node, f"{name}() vers '{target}.{attr}' interdit")
                elif (target and f"{target}.{attr}" in _CALL_ONLY_NAMES and name != "hasattr"
                      and not self.is_test):
                    self._emit("A020", node, f"{name}() vers '{target}.{attr}' interdit "
                                             f"(appel direct seulement)")
                elif attr in _IMPORT_CONTEXT_NAMES and name in ("setattr", "delattr"):
                    self._emit("A023", node,
                               f"{name}(..., '{attr}') interdit (resolution des imports)")
                else:
                    if name == "getattr" and target:
                        # getattr(logging, "os") == logging.os ; un module rendu
                        # (getattr(logging, "time")) pris comme valeur : A020.
                        self._reexport_ref(node, f"{target}.{attr}", as_value=True)
                        self._soft_denied_ref(node, f"{target}.{attr}")
                        self._bare_module_ref(node, f"{target}.{attr}")
                    if name != "hasattr":
                        self._check_private_name(node, node.args[0], attr,
                                                 f"{name}(..., '{attr}')")
                    if name in ("setattr", "delattr"):
                        self._check_dunder_store(node, attr,
                                                 lambda: f"{name}(..., '{attr}')",
                                                 node.args[0])
                        self._check_sunder_store(node, node.args[0], attr,
                                                 lambda: f"{name}(..., '{attr}')")
            elif len(node.args) >= 2 and name != "hasattr":
                # Nom d'attribut calcule ("__sub" + "classes__", variable, f-string) :
                # invisible pour l'analyse statique, donc refuse.
                self._emit("A020", node,
                           f"{name}() avec un nom d'attribut non constant interdit")
            if name in ("setattr", "delattr"):
                const = node.args[1] if len(node.args) >= 2 else None
                self._check_ctx_mutation(
                    node, node.args[0], lambda: f"{name}({ast.unparse(node.args[0])}, ...)",
                    const.value if isinstance(const, ast.Constant)
                    and isinstance(const.value, str) else None)
        # operator.attrgetter("system") / methodcaller("system", ...) : getattr deguise.
        if name in _ATTRGETTER_FUNCS:
            self._check_attrgetter(node, name)
        if not self.is_test:
            if isinstance(node.func, ast.Call) and self._resolve(node.func.func) == "functools.wraps":
                self._wraps_applied[id(node.func)] = node  # wraps(x)(enveloppe)
            if name in _WRAPPER_FUNCS:
                self._check_wrapper(node, name)
            elif name in _EMAIL_VALIDATE and not any(
                    k.arg == "check_deliverability" and isinstance(k.value, ast.Constant)
                    and k.value.value is False for k in node.keywords):
                self._emit("A010", node,
                           f"{name}() sans check_deliverability=False interdit (requetes DNS "
                           f"hors de ctx.http_session)")
            self._check_pydantic(node, name)
        # attrgetter("x")(os) / methodcaller("x")(sys) : application directe a
        # une cible sensible, meme avec un nom generique ou dynamique.
        if isinstance(node.func, ast.Call) and node.args:
            inner = self._resolve(node.func.func)
            if inner in _ATTRGETTER_FUNCS:
                target = self._sensitive_target(node.args[0])
                if target:
                    self._emit("A020", node,
                               f"{inner}(...)({target}) dynamique interdit")
                else:
                    # attrgetter("os")(logging) == logging.os
                    base = self._resolve(node.args[0])
                    names = node.func.args[:1] if inner == "operator.methodcaller" \
                        else node.func.args
                    for arg in names:
                        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                            self._check_own_file_getattr(node, node.args[0],
                                                         arg.value.split(".", 1)[0],
                                                         f"{inner}('{arg.value}')(...)")
                        if base and isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                            self._reexport_ref(node, f"{base}.{arg.value}", as_value=True)
                            self._soft_denied_ref(node, f"{base}.{arg.value}")
                            if len(names) == 1 and inner == "operator.attrgetter":
                                self._bare_module_ref(node, f"{base}.{arg.value}")
        if not self.is_test:
            self._check_ctx_call(node, name)
        # Reseau au module scope : banni toujours.
        if self.scope_stack == ["module"] and name and (
            _matches(name, HARD_DENY_IMPORTS) or _matches(name, SOFT_DENY_IMPORTS)
        ):
            self._emit("A021", node,
                       f"network call '{name}' at module scope — move into run()")
        # D07 : seul ctx.logger.* dans on_blocked
        if self.current_fn == "on_blocked" and name and name.startswith("ctx."):
            allowed = ("ctx.logger.info", "ctx.logger.warning",
                       "ctx.logger.error", "ctx.logger.bind",
                       "ctx.check_cancel")
            if not any(name == a or name.startswith(a + ".") for a in allowed):
                self._emit("A007", node,
                           f"on_blocked ne peut appeler que ctx.logger.* (vu '{name}')")
        # open() avec mode w/a/x doit pointer ctx.workdir.*
        if name in ("open", "io.open", "codecs.open"):
            mode = ""
            if len(node.args) >= 2:
                # mode calcule (open(p, m())) : traite comme une ecriture.
                mode = (str(node.args[1].value)
                        if isinstance(node.args[1], ast.Constant) else "w?")
            for kw in node.keywords:
                if kw.arg == "mode":
                    mode = str(kw.value.value) if isinstance(kw.value, ast.Constant) else "w?"
            if any(c in mode for c in ("w", "a", "x", "+", "?")):
                if not (node.args and self._under_workdir(node.args[0])):
                    self._emit("A030", node,
                               "open() en ecriture hors ctx.workdir — utiliser ctx.workdir")
        # <chemin>.open("w") (pathlib) : meme regle que open() en ecriture.
        elif isinstance(node.func, ast.Attribute) and node.func.attr == "open":
            pmode = ""
            for cand in node.args[:2]:
                if (isinstance(cand, ast.Constant) and isinstance(cand.value, str)
                        and _OPEN_MODE_RE.match(cand.value)):
                    pmode = cand.value
                    break
            for kw in node.keywords:
                if kw.arg == "mode":
                    pmode = str(kw.value.value) if isinstance(kw.value, ast.Constant) else "w?"
            if any(c in pmode for c in ("w", "a", "x", "+", "?")):
                if not self._under_workdir(node.func.value):
                    self._emit("A030", node,
                               ".open() en ecriture hors ctx.workdir interdit")
        # Ecritures pathlib hors ctx.workdir (y compris au chargement du module).
        if isinstance(node.func, ast.Attribute) and node.func.attr in (
            "write_text", "write_bytes", "unlink", "rmdir", "symlink_to",
            "hardlink_to", "chmod", "rename", "touch",
        ):
            if not self._under_workdir(node.func.value):
                self._emit("A030", node,
                           f".{node.func.attr}() hors ctx.workdir interdit")
        # Aucun module ne pose son propre User-Agent.
        if isinstance(node.func, ast.Attribute):
            for kw in node.keywords:
                if kw.arg == "headers" and isinstance(kw.value, ast.Dict):
                    for k in kw.value.keys:
                        if isinstance(k, ast.Constant) and isinstance(k.value, str):
                            if k.value.lower() == "user-agent":
                                self._emit(
                                    "A060", node,
                                    "User-Agent personnalise interdit (le moteur "
                                    "impose le sien)"
                                )
        self.generic_visit(node)

    def _check_ctx_call(self, node: ast.Call, name: str | None) -> None:
        """Production : type(ctx.http_session)(...) fabrique un client sans
        la politique du moteur ; dataclasses.replace(ctx, ...) une copie
        modifiee du contexte ; Context(..., _slug=...) un contexte forge.
        `type(x).__name__` et `type(x) is Y` restent permis."""
        if (name == "type" and len(node.args) == 1 and id(node) not in self._type_ok
                and self._reached(node.args[0])):
            self._emit("A025", node,
                       f"'{ast.unparse(node)}' interdit : la classe d'un objet du "
                       f"contexte permet d'en fabriquer un autre")
        elif name in _CTX_REPLACE_CALLS and node.args and self._reached(node.args[0]):
            self._emit("A025", node,
                       f"{name}() d'un objet du contexte interdit (copie modifiee)")
        private_kw = [kw.arg for kw in node.keywords if kw.arg and _is_private(kw.arg)]
        reserved_kw = [kw.arg for kw in node.keywords
                       if kw.arg and kw.arg.startswith(ENGINE_RESERVED_PREFIX)]
        if reserved_kw:
            # `_cosint_build_key=` : argument interne du moteur, vers tout appel.
            self._emit("A024", node,
                       f"argument nomme '{reserved_kw[0]}=' interdit : le prefixe "
                       f"'{ENGINE_RESERVED_PREFIX}' est reserve au moteur")
            return
        # Seulement vers le moteur : un objet atteint depuis ctx ou un nom de
        # core.sdk (`phonenumbers.parse(v, None, _check_region=False)` reste
        # permis : c'est l'API publique de la bibliotheque).
        if private_kw and ((name is not None and name.split(".", 1)[0] in ENGINE_PACKAGES)
                           or self._reached(node.func)):
            self._emit("A024", node,
                       f"argument nomme interne '{private_kw[0]}=' interdit dans un appel "
                       f"vers le moteur")

    def _explicit_base_init(self, node: ast.Call) -> bool:
        """`Base.__init__(self, ...)` / `pkg.Base.__init__(self, ...)` : base
        nommee ou pointee, ni proprietaire ni atteinte depuis ctx, et le
        premier argument est le proprietaire."""
        func = node.func
        if not (isinstance(func, ast.Attribute) and func.attr == "__init__" and node.args
                and self._is_owner(node.args[0]) and isinstance(node.args[0], ast.Name)):
            return False
        head: ast.AST = func.value
        while isinstance(head, ast.Attribute):
            head = head.value
        if not (isinstance(head, ast.Name) and not self._is_owner(head)
                and not self._reached(func.value)):
            return False
        # Target.__init__(self, ...) : reinitialiserait un objet du moteur
        # (la Target partagee) passe comme self. Permis seulement dans une
        # methode d'une classe qui en derive, si cette methode ne peut pas
        # etre appelee non liee (sinon `K.m(target)` : voir _exposed).
        base = self._resolve(func.value) or ""
        if base.split(".", 1)[0] in ENGINE_PACKAGES:
            scope = self._owner_scope(node.args[0])
            klass = self._method_class(scope)
            return (klass is not None and not self._method_exposed(scope)
                    and any(self._resolve(b) == base for b in klass.bases))
        return True

    def _object_setattr_on_self(self, node: ast.Call) -> bool:
        """`object.__setattr__(self, "<constante>", v)` directement dans une
        methode d'une classe du fichier (idiome des dataclasses gelees), si
        cette methode ne peut pas etre appelee non liee sur un objet etranger
        (`K.poser(target, ...)` : voir _exposed)."""
        func = node.func
        if not (isinstance(func, ast.Attribute) and func.attr == "__setattr__"
                and self._is_builtin(func.value, "object")
                and len(node.args) == 3 and not node.keywords
                and isinstance(node.args[1], ast.Constant)
                and isinstance(node.args[1].value, str)):
            return False
        owner = self._owner_scope(node.args[0])
        return (self._method_class(owner) is not None
                and self._scope_of.get(id(node)) is owner
                and not self._method_exposed(owner))

    def visit_Compare(self, node: ast.Compare) -> None:
        # `type(x) is Y`, `type(x) in (A, B)` : la classe seulement comparee.
        if all(isinstance(op, _TYPE_COMPARE_OPS) for op in node.ops):
            for operand in (node.left, *node.comparators):
                self._type_ok.add(id(operand))
                self._mark_type_check(operand)
        self.generic_visit(node)

    def _mark_type_check(self, node: ast.AST) -> None:
        """types.FunctionType / LambdaType seulement compares ou passes a
        isinstance / issubclass (`isinstance(h, types.FunctionType)`) : la
        classe n'est pas appelee (pas de fonction fabriquee)."""
        for n in (node.elts if isinstance(node, (ast.Tuple, ast.List, ast.Set)) else [node]):
            if self._resolve(n) in ("types.FunctionType", "types.LambdaType"):
                self._safe_refs.add(id(n))

    def _check_attrgetter(self, node: ast.Call, name: str) -> None:
        # methodcaller(name, *args) : seul le 1er argument est un nom ;
        # attrgetter(*names) : tous les arguments sont des noms (pointes ok).
        args = node.args[:1] if name == "operator.methodcaller" else node.args
        if not self.is_test and any(
                not (isinstance(a, ast.Constant) and isinstance(a.value, str)) for a in args):
            # Nom calcule (`attrgetter("_" + "client")`, variable, *noms) :
            # comme getattr(x, <non constant>), invisible pour l'analyse.
            self._emit("A020", node,
                       f"{name}() avec un nom d'attribut non constant interdit")
            return
        for arg in args:
            if not (isinstance(arg, ast.Constant) and isinstance(arg.value, str)):
                continue
            for part in arg.value.split("."):
                if self._evasion_attr(part):
                    self._emit("A022", node, f"{name}('{arg.value}') interdit")
                    return
                if part in _HARD_DENIED_ATTRS or (not self.is_test
                                                  and part in _PROD_NETWORK_ATTRS):
                    self._check_attr_name(node, part, f"{name}('{arg.value}')")
                    return
                if (part in _DENIED_ATTR_LEAVES
                        or part.startswith(_DENIED_ATTR_LEAF_PREFIXES)):
                    self._emit("A020", node,
                               f"{name}('{arg.value}') vers un nom interdit")
                    return
                if not self.is_test and (_is_private(part) or _is_sunder(part)
                                         or part in _INTERNAL_DUNDERS
                                         or part in _DENIED_DUNDERS):
                    # attrgetter("http_session._client") : cible inconnue, donc
                    # refuse comme getattr(<autre objet>, "_client").
                    self._check_private_name(node, None, part, f"{name}('{arg.value}')")
                    return

    # -------- functools.update_wrapper / functools.wraps
    def _collect_wrappers(self, nodes: list[ast.AST]) -> None:
        """Pre-passe : `@functools.wraps(x)` place sur une def ou une classe
        (enveloppe permise si les decorateurs places SOUS lui rendent la def
        elle-meme) ; cibles `p = functools.partial(...)`."""
        for n in nodes:
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                decs = n.decorator_list
                for i, d in enumerate(decs):
                    if isinstance(d, ast.Call) and self._resolve(d.func) == "functools.wraps":
                        self._decorated[id(d)] = all(self._plain_decorator(x)
                                                     for x in decs[i + 1:])
            elif (isinstance(n, ast.Assign) and len(n.targets) == 1
                  and isinstance(n.targets[0], ast.Name)):
                self._assign_value[id(n.targets[0])] = n.value
                if (isinstance(n.value, ast.Call)
                        and self._resolve(n.value.func) == "functools.partial"):
                    self._partial_targets.add(id(n.targets[0]))
            elif (isinstance(n, ast.AnnAssign) and n.value is not None
                  and isinstance(n.target, ast.Name)):
                self._assign_value[id(n.target)] = n.value  # `PREFIXE: str = "_"`

    def _local_instance_with(self, node: ast.AST, method: str) -> bool:
        """`node` est un nom lie une seule fois, par `r = K(...)`, K une classe
        du fichier (liee une fois) qui definit la methode `method`
        (`r.getaddrinfo(h)` d'un resolveur du module, pas socket)."""
        if not isinstance(node, ast.Name):
            return False
        scope = self._lookup(self._scope_of.get(id(node), self._module_scope), node.id)
        if scope is None or node.id in scope.params:
            return False
        ats = self._bind_at.get((id(scope), node.id)) or []
        value = self._assign_value.get(id(ats[0])) if len(ats) == 1 else None
        if not (isinstance(value, ast.Call) and isinstance(value.func, ast.Name)
                and self._bind_count.get(value.func.id) == 1):
            return False
        return any(isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)) and s.name == method
                   for c in self._classes_by_name.get(value.func.id, []) for s in c.body)

    def _plain_decorator(self, dec: ast.AST) -> bool:
        target = dec.func if isinstance(dec, ast.Call) else dec
        return self._resolve(target) in _PLAIN_DECORATORS

    def _local_def(self, node: ast.AST) -> bool:
        """`node` est un nom lie seulement par def / class (decorateurs de
        _PLAIN_DECORATORS) ou par `p = functools.partial(...)` dans ce
        fichier : un objet neuf du module, jamais un parametre."""
        if not isinstance(node, ast.Name):
            return False
        scope = self._lookup(self._scope_of.get(id(node), self._module_scope), node.id)
        if scope is None or node.id in scope.params:
            return False
        ats = self._bind_at.get((id(scope), node.id)) or []
        return bool(ats) and all(
            (isinstance(a, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
             and all(self._plain_decorator(d) for d in a.decorator_list))
            or id(a) in self._partial_targets for a in ats)

    def _wrapper_ok(self, node: ast.AST) -> bool:
        """Enveloppe permise de update_wrapper : fonction ou classe du fichier,
        lambda, functools.partial(...) neuf, ou self dans une methode d'une
        classe du fichier qui ne peut pas etre appelee non liee (voir _exposed)."""
        if isinstance(node, ast.Lambda) or self._local_def(node):
            return True
        if isinstance(node, ast.Call):
            return self._resolve(node.func) == "functools.partial"
        scope = self._owner_scope(node)
        return (scope is not None and self._method_class(scope) is not None
                and self._scope_of.get(id(node)) is scope
                and not self._method_exposed(scope))

    def _check_wrapper(self, node: ast.Call, name: str) -> None:
        """functools.update_wrapper(enveloppe, enveloppee, assigned, updated)
        et functools.wraps(enveloppee, assigned, updated)(enveloppe) : getattr
        de `assigned` sur l'enveloppee, setattr sur l'enveloppe, puis
        enveloppe.__dict__.update(enveloppee.__dict__) sans __setattr__."""
        if (any(isinstance(a, ast.Starred) for a in node.args)
                or any(k.arg is None for k in node.keywords)):
            self._emit("A020", node, f"{name}() avec *args ou **kwargs interdit")
            return
        names = (("wrapper", "wrapped", "assigned", "updated")
                 if name == "functools.update_wrapper" else ("wrapped", "assigned", "updated"))
        args: dict[str, ast.AST] = dict(zip(names, node.args))
        args.update({k.arg: k.value for k in node.keywords if k.arg})
        if name == "functools.wraps":
            applied = self._wraps_applied.get(id(node))
            if id(node) in self._decorated:
                wrapper_ok = self._decorated[id(node)]
            elif (applied is not None and len(applied.args) == 1 and not applied.keywords
                  and not isinstance(applied.args[0], ast.Starred)):
                wrapper_ok = self._wrapper_ok(applied.args[0])
            else:
                self._emit("A020", node,
                           "functools.wraps(...) hors de `@functools.wraps(f)` sur une def ou "
                           "de l'appel direct `functools.wraps(f)(g)` interdit")
                return
        else:
            wrapper = args.get("wrapper")
            wrapper_ok = wrapper is not None and self._wrapper_ok(wrapper)
        if not wrapper_ok:
            self._emit("A025", node,
                       f"{name}() interdit : l'enveloppe doit etre une fonction ou une classe "
                       f"definie dans ce fichier (setattr et __dict__.update passeraient outre "
                       f"la protection d'un autre objet : contexte, objet du moteur, "
                       f"parametre)")
            return
        extra = False
        for key, defaults in _WRAPPER_DEFAULTS.items():
            value = args.get(key)
            if value is None or self._resolve(value) in _WRAPPER_DEFAULT_REFS:
                continue
            if not (isinstance(value, (ast.Tuple, ast.List)) and all(
                    isinstance(e, ast.Constant) and isinstance(e.value, str)
                    for e in value.elts)):
                self._emit("A024", node,
                           f"{name}({key}=<non constant>) interdit : noms d'attributs lus "
                           f"et ecrits par chaine, invisibles pour l'analyse")
                return
            for e in value.elts:
                if e.value in defaults:  # type: ignore[attr-defined]
                    continue
                extra = True
                if e.value.startswith("_"):  # type: ignore[attr-defined]
                    self._emit("A024", node,
                               f"{name}({key}=('{e.value}', ...)) interdit : nom prive ou "  # type: ignore[attr-defined]
                               f"interne lu par getattr et ecrit par setattr")
                    return
        wrapped = args.get("wrapped")
        if wrapped is None:
            return
        imported = self._imported_object(wrapped)
        if self._reached(wrapped) or (imported or "").split(".", 1)[0] in ENGINE_PACKAGES:
            self._emit("A025", node,
                       f"{name}() sur un objet du contexte ou du moteur interdit "
                       f"(updated=('__dict__',) copie ses attributs internes)")
        elif extra and not (isinstance(wrapped, ast.Lambda) or self._local_def(wrapped)):
            self._emit("A024", node,
                       f"{name}() avec assigned/updated hors des valeurs par defaut interdit "
                       f"sur un objet qui n'est pas defini dans ce fichier (getattr par "
                       f"chaine)")

    def _check_call_only(self, node: ast.AST, resolved: str | None) -> None:
        """functools.update_wrapper / wraps, email_validator.validate_email :
        seulement appeles directement (l'appel est verifie), jamais pris comme
        valeur (`partial(functools.update_wrapper, ...)`, `f = wraps`)."""
        if (resolved in _CALL_ONLY_NAMES and not self.is_test
                and id(node) not in self._call_funcs):
            self._emit("A020", node,
                       f"reference a '{resolved}' hors d'un appel direct interdite")

    # -------- pydantic : alias lus par getattr (from_attributes)
    def _check_pydantic(self, node: ast.Call, name: str | None) -> None:
        for k in node.keywords:
            if k.arg == "alias_generator":
                self._check_alias_generator(k.value)
        if name in _PYDANTIC_FIELD_FUNCS:
            for k in node.keywords:
                if k.arg in _PYDANTIC_ALIAS_KWARGS:
                    self._check_alias_value(node, k.value, f"{name}({k.arg}=...)")
        elif name in _PYDANTIC_ALIAS_CLASSES:
            for a in node.args:
                self._check_alias_value(node, a, f"{name}(...)")
        elif name in _PYDANTIC_ALIAS_GENERATORS:
            for v in (*node.args, *(k.value for k in node.keywords)):
                self._check_alias_generator(v)

    def _check_alias_value(self, node: ast.AST, value: ast.AST, how: str) -> None:
        """Alias pydantic : chaine (ou entier d'AliasPath) constante qui ne
        nomme pas un attribut prive ou interne ; AliasPath / AliasChoices.
        Un nom lie une seule fois (`ALIAS = 'name'`) vaut sa valeur."""
        for _ in range(4):
            bound = self._single_value(value)
            if bound is None:
                break
            value = bound
        if isinstance(value, ast.Constant) and (value.value is None
                                                or isinstance(value.value, int)):
            return
        if isinstance(value, ast.Call) and self._resolve(value.func) in _PYDANTIC_ALIAS_CLASSES:
            return
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            if not value.value.startswith("_"):
                return
            self._emit("A024", node,
                       f"{how} : alias '{value.value}' interdit (nom prive ou interne : "
                       f"pydantic le lit par getattr sur l'objet valide, from_attributes)")
            return
        self._emit("A024", node,
                   f"{how} : alias non constant interdit (pydantic le lit par getattr sur "
                   f"l'objet valide, from_attributes)")

    def _check_alias_generator(self, value: ast.AST) -> None:
        """alias_generator d'un modele pydantic : refuse s'il rend, de facon
        visible, un nom prive ou interne (lambda ou fonction du fichier dont
        un `return` commence par '_')."""
        if isinstance(value, ast.Lambda):
            returns: list[ast.AST] = [value.body]
        elif self._local_def(value):
            scope = self._lookup(self._scope_of.get(id(value), self._module_scope),
                                 value.id)  # type: ignore[attr-defined]
            defs = self._bind_at.get((id(scope), value.id), [])  # type: ignore[attr-defined]
            returns = [r.value for d in defs if isinstance(d, (ast.FunctionDef,
                                                                ast.AsyncFunctionDef))
                       for r in ast.walk(d) if isinstance(r, ast.Return) and r.value]
        else:
            return
        for r in returns:
            if self._starts_private(r):
                self._emit("A024", r,
                           f"alias_generator qui rend un nom prive ou interne interdit "
                           f"({ast.unparse(r)[:60]} : pydantic le lit par getattr, "
                           f"from_attributes)")
                return

    def _starts_private(self, expr: ast.AST) -> bool:
        """Chaine qui commence visiblement par '_' : constante, f-string,
        concatenation (`'_' + n`), `'_%s' % n`, `'_{}'.format(n)`,
        `''.join(['_', n])`, ou nom lie une seule fois a une telle valeur
        (`PREFIXE = '_'`, `r = '_' + n ; return r`)."""
        for _ in range(12):
            if isinstance(expr, ast.BinOp) and isinstance(expr.op, (ast.Add, ast.Mod)):
                expr = expr.left
            elif isinstance(expr, ast.JoinedStr) and expr.values:
                expr = expr.values[0]
            elif isinstance(expr, ast.FormattedValue):
                expr = expr.value
            elif (isinstance(expr, ast.Call) and isinstance(expr.func, ast.Attribute)
                  and expr.func.attr == "format"):
                expr = expr.func.value
            elif (isinstance(expr, ast.Call) and isinstance(expr.func, ast.Attribute)
                  and expr.func.attr == "join" and isinstance(expr.func.value, ast.Constant)
                  and expr.func.value.value == "" and expr.args
                  and isinstance(expr.args[0], (ast.List, ast.Tuple)) and expr.args[0].elts):
                expr = expr.args[0].elts[0]
            else:
                bound = self._single_value(expr)
                if bound is None:
                    break
                expr = bound
        return (isinstance(expr, ast.Constant) and isinstance(expr.value, str)
                and expr.value.startswith("_"))

    def _single_value(self, node: ast.AST) -> ast.AST | None:
        """Valeur de `nom = <expr>` (ou `nom: T = <expr>`) quand ce nom, qui
        n'est pas un parametre, n'est lie qu'une fois dans sa portee."""
        if not isinstance(node, ast.Name):
            return None
        scope = self._lookup(self._scope_of.get(id(node), self._module_scope), node.id)
        if scope is None or node.id in scope.params:
            return None
        ats = self._bind_at.get((id(scope), node.id)) or []
        return self._assign_value.get(id(ats[0])) if len(ats) == 1 else None

    def visit_Dict(self, node: ast.Dict) -> None:
        # model_config = {"alias_generator": ...} (ConfigDict en dict).
        if not self.is_test:
            for k, v in zip(node.keys, node.values):
                if isinstance(k, ast.Constant) and k.value == "alias_generator":
                    self._check_alias_generator(v)
        self.generic_visit(node)

    # -------- os.environ[...]
    def visit_Subscript(self, node: ast.Subscript) -> None:
        if not isinstance(node.ctx, ast.Load):
            # ctx.config["x"] = ..., os.environ["X"] = ... (production).
            self._check_ctx_mutation(node, node.value,
                                     lambda: ast.unparse(node.value) + "[...]")
            if isinstance(node.value, ast.Attribute):
                # cls._value2member_map_["ok"] = ... hors d'une Enum du fichier.
                self._check_sunder_store(node, node.value.value, node.value.attr,
                                         lambda: ast.unparse(node.value) + "[...]")
        if isinstance(node.value, ast.Attribute):
            dotted = self._resolve(node.value)
            if dotted == "os.environ":
                key_node = node.slice
                if isinstance(key_node, ast.Constant) and isinstance(key_node.value, str):
                    if not ENV_ALLOWLIST_RE.match(key_node.value):
                        self._emit("A040", node,
                                   f"os.environ[{key_node.value!r}] hors allowlist "
                                   f"UNIVERSAL_LOOKUP_* / COSINT_*")
        self.generic_visit(node)

    # -------- FS prefix
    def visit_Constant(self, node: ast.Constant) -> None:
        if not isinstance(node.value, str):
            return
        s = node.value
        for pref in FORBIDDEN_FS_PREFIXES:
            if s.startswith(pref):
                self._emit("A031", node, f"forbidden FS prefix '{pref}'")
        if self.is_test or id(node) in self._docstrings:
            return
        if s == "__match_args__":
            # setattr(K, "__match_args__", ...), type(nom, bases, {...}),
            # cle de dict : noms lus par `case K(a, b)` hors du corps de classe.
            self._emit("A024", node,
                       "chaine '__match_args__' interdite : __match_args__ se declare "
                       "seulement dans le corps d'une classe (tuple de chaines constantes)")
        elif (ENGINE_RESERVED_PREFIX in s and node.lineno not in self._a024_lines
              and _RESERVED_STRING_RE.search(s)):
            # hasattr(o, "_cosint_x"), f(**{"_cosint_x": 1}), __slots__,
            # type("K", (), {"_cosint_x": 1}), "{0._cosint_client}".format(o).
            self._emit("A024", node,
                       f"chaine {s[:60]!r} interdite : le prefixe '{ENGINE_RESERVED_PREFIX}' "
                       f"est reserve aux attributs internes du moteur (renommer)")


# =================================== loop-level AST rules A050/A080/A081

class LoopRuleWalker(ast.NodeVisitor):
    """A050 : loop re-issuing ctx.http_session.* after a 429 check = reject.
    A080 : run/lookup must contain a `yield` if body has a pagination loop.
    A081 : any loop calling ctx.http_session.* must contain ctx.check_cancel().
    """
    def __init__(self, report: LintReport, src_path: pathlib.Path) -> None:
        self.report = report
        self.src = str(src_path)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        if node.name in ("run", "lookup"):
            self._check_streaming(node)
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef  # type: ignore[assignment]

    def _check_streaming(self, fn: ast.FunctionDef) -> None:
        has_yield = any(isinstance(n, (ast.Yield, ast.YieldFrom))
                        for n in ast.walk(fn))
        pagination_loop = False
        for loop in ast.walk(fn):
            if not isinstance(loop, (ast.For, ast.While)):
                continue
            src = ast.unparse(loop)
            if "ctx.http_session" not in src and "ctx.http" not in src:
                continue
            pagination_loop = True
            if "ctx.check_cancel" not in src:
                self.report.add(
                    "A081", self.src, loop.lineno, loop.col_offset,
                    "boucle appelant ctx.http* sans ctx.check_cancel()",
                )
            has_429_check = "429" in src and "status_code" in src
            re_issues = src.count("ctx.http_session") + src.count("ctx.http.")
            if has_429_check and re_issues >= 2:
                self.report.add(
                    "A050", self.src, loop.lineno, loop.col_offset,
                    "retry loop detecte apres check 429 — interdit (voir SDK §2.6)",
                )
        if pagination_loop and not has_yield:
            self.report.add(
                "A080", self.src, fn.lineno, fn.col_offset,
                f"{fn.name}() avec pagination http mais sans yield — "
                "run/lookup DOIT etre un generateur (streaming)",
            )


# ============================== A070 : module declare hors ligne (offline)

# Noms qui donnent acces au client HTTP du contexte.
_OFFLINE_DENIED_NAMES: frozenset[str] = frozenset({"http_session"})


_IDENT_SPLIT_RE = re.compile(r"[^A-Za-z0-9_]+")


def _docstring_ids(tree: ast.Module) -> set[int]:
    """Noeuds Constant qui sont la docstring d'un module, d'une classe ou
    d'une fonction (texte pour le lecteur, jamais un nom d'attribut)."""
    out: set[int] = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef,
                                 ast.AsyncFunctionDef)):
            continue
        body = node.body
        if (body and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)):
            out.add(id(body[0].value))
    return out


def _fold_str(node: ast.AST) -> str | None:
    """Chaine connue statiquement : constante, ou `+` entre chaines connues."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _fold_str(node.left), _fold_str(node.right)
        if left is not None and right is not None:
            return left + right
    return None


def _names_denied(text: str) -> bool:
    """Vrai si un des identifiants contenus dans `text` est interdit
    (`"http_session"`, mais aussi `"http_session.get"` pour attrgetter)."""
    return any(tok in _OFFLINE_DENIED_NAMES for tok in _IDENT_SPLIT_RE.split(text))


def _lint_offline(tree: ast.Module, src_path: pathlib.Path, report: LintReport) -> None:
    """A070 : le code d'un module `offline: true` ne reference jamais
    http_session — ni attribut (`ctx.http_session`, `self.http_session`), ni
    nom nu (variable, parametre, import), ni chaine qui contient ce nom
    (getattr(ctx, "http_session"), attrgetter("http_session.get"), morceau de
    f-string), ni concatenation de constantes qui le produit
    ("http_" + "session"). Les docstrings ne comptent pas ; un nom d'attribut
    calcule passe a getattr est deja refuse par A020."""
    docstrings = _docstring_ids(tree)
    for node in ast.walk(tree):
        seen: str | None = None
        if isinstance(node, ast.BinOp):
            folded = _fold_str(node)
            if folded is not None and _names_denied(folded):
                seen = "http_session"
        elif isinstance(node, ast.Attribute) and node.attr in _OFFLINE_DENIED_NAMES:
            seen = node.attr
        elif isinstance(node, ast.Name) and node.id in _OFFLINE_DENIED_NAMES:
            seen = node.id
        elif isinstance(node, ast.arg) and node.arg in _OFFLINE_DENIED_NAMES:
            seen = node.arg
        elif isinstance(node, ast.keyword) and node.arg in _OFFLINE_DENIED_NAMES:
            seen = node.arg
        elif isinstance(node, ast.alias) and (
                node.name.rsplit(".", 1)[-1] in _OFFLINE_DENIED_NAMES
                or node.asname in _OFFLINE_DENIED_NAMES):
            seen = node.asname or node.name
        elif (isinstance(node, ast.Constant) and isinstance(node.value, str)
              and id(node) not in docstrings and _names_denied(node.value)):
            seen = "http_session"
        if seen is not None:
            report.add(
                "A070", str(src_path),
                getattr(node, "lineno", 0), getattr(node, "col_offset", 0),
                f"module declare offline: reference a '{seen}' interdite "
                f"(un module hors ligne n'envoie aucune requete)",
            )


# ===================================================== AST + PII helpers

def _python_codec(declared: str) -> str | None:
    """Codec que CPython applique pour une declaration PEP 263 : normalisation
    du tokenizer (get_normal_name : 12 premiers caracteres, `_` -> `-`,
    `utf-8-*` -> utf-8, `latin-1-*` -> iso-8859-1), puis codecs.lookup.
    None si Python refuserait le fichier (codec inconnu)."""
    buf = declared[:12].lower().replace("_", "-")
    if buf == "utf-8" or buf.startswith("utf-8-"):
        name = "utf-8"
    elif buf in ("latin-1", "iso-8859-1", "iso-latin-1") or buf.startswith(
            ("latin-1-", "iso-8859-1-", "iso-latin-1-")):
        name = "iso-8859-1"
    else:
        name = declared
    try:
        return codecs.lookup(name).name
    except LookupError:
        return None


def _check_coding(src_path: pathlib.Path, report: LintReport) -> None:
    """A093 : declaration PEP 263 (ligne 1 ou 2) d'un autre codec que utf-8.
    Le linter analyse le texte decode en UTF-8, mais Python appliquerait la
    declaration aux octets : avec `unicode_escape` ou `utf-7`, un commentaire
    pour ast.parse devient du code execute. Memes regles que CPython : lignes
    coupees en \\r\\n, \\r, \\n (pas \\f) ; la premiere declaration fait foi ;
    la ligne 2 n'est lue que si la ligne 1 est vide ou un commentaire ;
    `utf-8-unix`, `utf8`, `UTF_8` valent utf-8 (get_normal_name)."""
    try:
        raw = src_path.read_bytes()
    except OSError:
        return  # A000 suivra
    if raw.startswith(b"\xef\xbb\xbf"):
        raw = raw[3:]
    for lineno, line in enumerate(_LINE_SPLIT_RE.split(raw, maxsplit=2)[:2], start=1):
        m = _CODING_RE.match(line)
        if m is None:
            if not _COMMENT_ONLY_RE.match(line):
                return  # ligne 1 de code : Python ne lit pas la ligne 2
            continue
        declared = m.group(1).decode("ascii", "replace")
        if _python_codec(declared) != "utf-8":
            report.add("A093", str(src_path), lineno, 0,
                       f"declaration d'encodage '{declared}' interdite : seul utf-8 est "
                       f"admis (Python decoderait le fichier autrement que le linter)")
        return


def _lint_ast(src_path: pathlib.Path, report: LintReport,
              manifest: ModuleManifest | None, *, is_test: bool,
              depth: int = 1) -> ast.Module | None:
    _check_coding(src_path, report)
    try:
        tree = ast.parse(src_path.read_text(encoding="utf-8"),
                         filename=str(src_path))
    except (SyntaxError, UnicodeDecodeError, ValueError) as exc:
        line = getattr(exc, "lineno", 0) or 0
        report.add("A000", str(src_path), line, 0, f"fichier illisible: {exc}")
        return None
    DenyListWalker(report, src_path, manifest, is_test=is_test, depth=depth).visit(tree)
    if not is_test:
        LoopRuleWalker(report, src_path).visit(tree)
    return tree


def _lint_pii(tree: ast.Module, src_path: pathlib.Path,
              mf: ModuleManifest, report: LintReport) -> None:
    declared = set(mf.pii_classes or [])
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            for cls, pat in PII_PATTERNS.items():
                if pat.search(node.value) and cls not in declared:
                    report.add("P001", str(src_path),
                               node.lineno, node.col_offset,
                               f"string matche PII class '{cls}' hors pii_classes")


# ======================= D15 : detect-secrets (best effort)

def _lint_secrets(root: pathlib.Path, report: LintReport) -> None:
    exe = shutil.which("detect-secrets")
    if exe is None:
        report.add("S000", str(root), 0, 0,
                   "detect-secrets non disponible — scan de secrets ignore")
        return
    try:
        proc = subprocess.run(  # noqa: S603 — binaire de dev, sans shell
            [exe, "scan", "--exclude-files", r"tests/cassettes/.*", str(root)],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired):
        report.add("S000", str(root), 0, 0,
                   "detect-secrets n'a pas pu s'executer — scan de secrets ignore")
        return
    if proc.returncode != 0:
        report.add("S001", str(root), 0, 0, f"detect-secrets failed: {proc.stderr[:200]}")
        return
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return
    if data.get("results"):
        for path, hits in data["results"].items():
            for h in hits:
                report.add(
                    "S010", path, h.get("line_number", 0), 0,
                    f"secret potentiel: {h.get('type')} "
                    f"(hash={h.get('hashed_secret','')[:12]}...)",
                )


# ============== D01 : walk tous les fichiers, hash chaque source

def _rel_parts(root: pathlib.Path, p: pathlib.Path) -> tuple[str, ...]:
    return p.relative_to(root).parts


def _iter_module_files(root: pathlib.Path) -> Iterable[pathlib.Path]:
    """Tous les fichiers du module ; parties de chemin RELATIVES a la racine.
    Les dossiers ignores (_SKIP_DIRS) sont tries par lint_module."""
    for p in sorted(root.rglob("*")):
        try:
            if not p.is_file():
                continue
        except OSError:
            continue
        yield p


def _skipped_dirs(parts: tuple[str, ...]) -> set[str]:
    """Dossiers ignores (__pycache__, .git, .pytest_cache) sur le chemin du
    fichier. Rien n'est ignore sous data/ : tout fichier de donnees livre
    entre dans le tree hash, meme range dans un dossier nomme `.git`."""
    if _in_data_dir(parts):
        return set()
    return set(parts[:-1]) & _SKIP_DIRS


def _in_data_dir(parts: tuple[str, ...]) -> bool:
    """Fichier situe sous le dossier data/ du module (a toute profondeur)."""
    return len(parts) > 1 and parts[0].lower() == "data"


def _check_layout(root: pathlib.Path, p: pathlib.Path, rel: str, report: LintReport,
                  cache: dict[pathlib.Path, dict[str, pathlib.Path]]) -> None:
    """Production (A013) : sources que Python importe autrement que le linter
    ne les suit (_local_file). Un `.pyw` (source pour l'import de Windows,
    jamais suivi par un import relatif ou absolu du linter : `from .aide
    import o` avec aide.pyw) ; un `x.py` a cote d'un paquet `x/` (avec
    __init__.py) : Python importe le paquet, le linter suivait le fichier.
    Casse ignoree (casefold, pas lower : un sigma final reste un sigma), par
    prudence : sous Windows avec PYTHONCASEOK, `Aide/` sert `import aide`,
    et NTFS confond les noms de meme casefold."""
    if p.suffix.lower() == ".pyw":
        report.add("A013", str(p), 0, 0,
                   f"fichier .pyw interdit hors tests ({rel}) : Python l'importe comme un "
                   f".py mais le linter ne suit pas les imports qui le visent — le renommer "
                   f"en .py")
        return
    if p.stem.lower() == "__init__" and _same_dir(p.parent, root):
        report.add("A013", str(p), 0, 0,
                   f"fichier __init__.py a la racine du module interdit ({rel}) : le registre "
                   f"charge module.py comme paquet de la racine et n'execute jamais ce "
                   f"fichier, alors que le linter suivrait ses liaisons — le supprimer")
        return
    if p.stem.lower() == "__init__":
        return
    folder = p.parent
    if folder not in cache:
        found: dict[str, pathlib.Path] = {}
        try:
            for c in folder.iterdir():
                if c.is_dir() and any((c / f).is_file() for f in ("__init__.py", "__init__.pyw")):
                    found[c.name.casefold()] = c
        except OSError:
            pass
        cache[folder] = found
    pkg = cache[folder].get(p.stem.casefold())
    if pkg is not None:
        try:
            where = pkg.relative_to(root).as_posix()
        except ValueError:
            where = pkg.name
        report.add("A013", str(p), 0, 0,
                   f"fichier '{rel}' a cote du paquet '{where}/' du meme nom interdit : Python "
                   f"importe le paquet, le linter suivrait le fichier — renommer l'un des deux")


def _hash_file(p: pathlib.Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# ================================================== entry points

def lint_module(root: pathlib.Path, *, scan_secrets: bool = True) -> LintReport:
    root = pathlib.Path(root).expanduser().resolve()
    report = LintReport(module_path=root)
    _LISTING_CACHE.clear()  # cache des dossiers : le temps d'un lint

    if not root.is_dir():
        report.add("F000", str(root), 0, 0, "dossier module introuvable")
        return report

    for required in ("manifest.yaml", "module.py", "LEGAL.md"):
        if not (root / required).is_file():
            report.add("F001", str(root / required), 0, 0,
                       f"fichier obligatoire manquant: {required}")

    mf = _load_manifest(root, report)
    report.manifest = mf

    # D01 : lint CHAQUE source sous root ; binaires et bytecode refuses.
    layout_cache: dict[pathlib.Path, dict[str, pathlib.Path]] = {}
    for p in _iter_module_files(root):
        parts = _rel_parts(root, p)
        rel = "/".join(parts)
        suffix = p.suffix.lower()
        skipped = _skipped_dirs(parts)
        if skipped and suffix in SOURCE_SUFFIXES:
            # Ni lintee ni hachee, mais importable (`import __pycache__.x`).
            report.add("A092", str(p), 0, 0,
                       f"source Python dans un dossier ignore ({', '.join(sorted(skipped))}) "
                       f"interdite: {rel}")
            continue
        if skipped - {"__pycache__"}:
            continue  # .git / .pytest_cache : rien d'autre n'y est lu
        in_pycache = "__pycache__" in parts[:-1]
        if suffix in BINARY_SUFFIXES or any(s in p.name.lower() for s in (".pyd", ".so.")):
            report.add("A090", str(p), 0, 0,
                       f"binaire importable interdit dans un module: {rel}")
            continue
        if suffix in BYTECODE_SUFFIXES:
            if not in_pycache:
                report.add("A091", str(p), 0, 0,
                           f"bytecode hors __pycache__ interdit: {rel}")
            continue
        # Sous data/, un dossier nomme __pycache__ ne cache rien : ses fichiers
        # sont des donnees (ou des sources) comme les autres.
        if in_pycache and not _in_data_dir(parts):
            continue
        if suffix not in SOURCE_SUFFIXES:
            # Le manifeste et les donnees livrees (data/**) entrent dans le
            # tree hash sans etre des sources a importer.
            if rel.lower() == "manifest.yaml" or _in_data_dir(parts):
                report.data_file_hashes[rel] = _hash_file(p)
            continue
        is_test = parts[0] in TEST_DIRS and len(parts) > 1
        if not is_test:
            _check_layout(root, p, rel, report, layout_cache)
        report.py_file_hashes[rel] = _hash_file(p)
        tree = _lint_ast(p, report, mf, is_test=is_test, depth=len(parts))
        if tree is not None and mf is not None and not is_test:
            _lint_pii(tree, p, mf, report)
            if mf.offline:
                _lint_offline(tree, p, report)

    # D15 : detect-secrets (optionnel, couteux : desactive a la decouverte).
    if scan_secrets:
        _lint_secrets(root, report)

    return report


def _exit_code(report: LintReport) -> int:
    codes = {i.code[0] for i in report.errors}
    if "L" in codes or "F" in codes:
        return 1
    if "A" in codes:
        return 2
    if "P" in codes:
        return 3
    if "S" in codes:
        return 5
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = argv if argv is not None else sys.argv[1:]
    if not argv:
        print("usage: python -I -m core.linter <module-dir>", file=sys.stderr)
        return 64
    report = lint_module(pathlib.Path(argv[0]))
    print(json.dumps(report.as_dict(), indent=2, ensure_ascii=False))
    return _exit_code(report)


if __name__ == "__main__":
    raise SystemExit(main())
