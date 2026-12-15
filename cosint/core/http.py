"""core/http.py — ScopedHttpClient defensif + RateBucket + robots cache.

Implementation de reference des Protocols core.module_base.ScopedHttpClient et
RateBucket, utilisee par core/engine.py pour construire le Context inject dans
chaque module.

Garde-fous :
- une seule analyse d'URL : httpx.URL, l'analyseur qui envoie. Sa forme
  canonique (scheme et host en minuscules, host IDNA ASCII, port par defaut
  retire, segments "." et ".." litteraux resolus) sert a TOUT : scheme,
  identifiants, host / scope, IP litterale, chemin, robots.txt, requete
  envoyee (le meme objet URL part), et chaque saut de redirection (Location
  resolu par httpx, redirections de robots.txt comprises). `params=` est
  fusionne a l'URL avant le gate : c'est l'URL finale qui est jugee. L'URL
  est d'abord ramenee a une chaine exacte (une sous-classe de str ou de
  httpx.URL ne peut pas montrer une valeur au gate et une autre a l'envoi).
  Une URL qu'httpx refuse, ou qui n'est pas une chaine (bytes, None...), leve
  ScopeViolation, sans requete. Une Location qu'httpx ne sait pas resoudre
  ("https:hote/", "http:x" : httpx la calcule meme sans la suivre) leve
  ScopeViolation "redirection invalide", y compris avec follow_redirects=False
  (la 3xx est alors perdue) ; une Location qu'httpx ne sait pas analyser du
  tout ("http://[::1") reste une NetworkError (RemoteProtocolError d'httpx).
- controle a l'envoi (defense en profondeur) : `_cosint_request_capped`, le
  seul point d'envoi, re-analyse l'URL qui part et repasse le controle de
  scope (scheme, identifiants, host autorise, IP litterale, chemin,
  resolution DNS en cache), meme pour un appel interne qui aurait saute
  `_cosint_gate`. Il ne rejuge NI robots.txt NI le debit (robots.txt est
  lui-meme recupere par lui).
- chemin : une fois normalise, un segment "." ou ".." qui reste apres decodage
  (%2e / %2E / ".%2e", "%2e%2e%2f", barre inverse "\\" ou "%5c", parametre de
  segment "..;x" lu par Tomcat, points Unicode equivalents en NFKC, "%2e" en
  pleine chasse que NFKC puis un decodage lisent ".", double encodage %252e :
  decodage repete au plus _MAX_DECODE_ROUNDS fois, au-dela refus), un
  encodage IIS "%uXXXX" ou une sequence UTF-8 trop longue ("%c0%ae", "%e0%80%ae"
  ; jamais du UTF-8 valide), ou un octet C0 / C1 suivi d'un octet qu'un vieux
  decodeur IIS 4/5 lit "/", "\\" ou "." ("%c0%2f", "%c1%1c", "%c0%2e" ;
  faux positif theorique : un chemin en Latin-1 ou "A grave" (%C0) precede
  ".", "/", "n" ou "o") a l'un des niveaux de decodage leve ScopeViolation
  : le serveur le lirait comme une remontee que robots.txt n'a pas jugee.
  Classe ScopeViolation elle-meme (statut error, comme les autres refus du
  gate ; les modules livres la reconnaissent a son nom exact, une sous-classe
  leur echapperait) et jamais fail-open : rien ne part, pas meme robots.txt.
  Un ".." dans la requete (?x=..) reste une donnee. Les segments litteraux,
  eux, sont resolus par httpx puis juges. Faux positif theorique : un texte
  "%u" + 4 chiffres hexadecimaux encode dans un chemin ("%25u00e9").
- scope allowlist : un host canonique (point final retire) hors
  `allowed_hosts` leve ScopeViolation.
- schemes autorises : http/https uniquement (bloque file:// gopher:// data://).
- identifiants dans l'URL refuses (sans les recopier dans le message).
- IP litteral refuse ; un host dont la resolution DNS donne une IP privee,
  loopback, link-local, reservee ou multicast est refuse (defense SSRF). Le
  nom resolu est celui qui sera contacte (IDNA d'httpx, pas celui du socket).
  Limite connue : la resolution est verifiee avant la connexion httpx (fenetre
  de DNS rebinding residuelle).
- redirections suivies A LA MAIN (max 5) : chaque saut repasse par le gate
  complet (scheme, scope, IP, chemin, robots). `follow_redirects=False`
  (get / head) rend la 3xx telle quelle : aucun saut, donc aucun host de plus
  contacte.
- `max_bytes` (get / head) tronque le corps a min(max_bytes, MAX_RESPONSE_BYTES)
  au lieu de lever ResponseTooLarge : ne peut qu'abaisser le plafond.
- robots.txt : un verrou par origine (jamais de verrou global tenu pendant une
  requete) ; compteurs requests_sent / egress_hosts proteges par un verrou.
- robots.txt respecte par defaut, recupere via ce meme client scope (timeout
  court). Seule une VRAIE reponse du site est mise en cache pour le run et
  partagee par tous les modules : 2xx (regles lues), 4xx (pas de robots.txt,
  tout permis : RFC 9309), 5xx et 3xx sans Location (tout permis, fail-open).
  Fail-open PROPRE AU CLIENT qui recupere, jamais mis dans le cache partage :
  echec reseau de la recuperation (DNS, connexion, delai, protocole, corps
  illisible, trop de redirections), y compris un epuisement LOCAL de
  ressources qu'httpx rend sous la meme forme (EMFILE / ENFILE derriere une
  ConnectError), et robots.txt redirige par le site vers un hote hors des
  hotes de CE client (rien n'y part, pas meme une resolution DNS) : ALLOW
  pour ce client seulement, retenu le TTL du cache, un seul avertissement par
  origine et par client. Une vraie reponse obtenue entre-temps par un autre
  client passe avant ce fail-open. Echec LOCAL au client qui recupere (client
  ferme, meme pendant la recuperation ; RecursionError, MemoryError ; attente
  du pool de connexions ; autre refus de SON scope : Location invalide,
  chemin refuse, IP litterale, adresse privee, scheme) : rien en cache, la
  requete est refusee (RobotsViolation), le client retient l'URL et ne la
  redemande plus (pas de rafale, un seul avertissement). Ainsi l'echec propre
  a un module ne leve robots.txt pour aucun autre module. Une exception
  pendant la comparaison aux regles refuse aussi la requete (jamais ALLOW).
  Un saut de redirection refuse par le gate n'est jamais envoye. Surcharge
  possible via robots_override (tier bundled uniquement, decide cote engine).
  Limite (un seul processus Python pour tous les modules) : un module qui
  epuise les ressources du PROCESSUS (descripteurs, sockets) pendant la
  recuperation de robots.txt par un autre module donne a cet autre le
  fail-open reseau, pour lui seul ; un module qui epuise ses propres
  descripteurs avant sa recuperation se donne ce fail-open a lui-meme.
- robots.txt juge la cible EXACTE envoyee (chemin + requete, sans fragment),
  puis ses lectures par un serveur laxiste (chemin decode, avec ou sans NFKC
  avant chaque decodage, NFKC, "\\" lu "/", parametres ";x" retires, "/"
  repetes fusionnes : nginx, IIS, Tomcat), sur la cible telle quelle ET sur
  la cible dont les parametres ";x" sont retires du chemin BRUT avant tout
  decodage, jusqu'au prochain ";" ou "/" litteral (Tomcat, Jetty, Spring :
  "/;x%2Fa/private" et "/;\\a/private" valent "/private"). Puis, a CHAQUE
  niveau de decodage du chemin : parametres ";x" retires a ce niveau (proxy
  decodeur devant Tomcat : "/%3Bx%5Ca/private" lui arrive "/;x\\a/private"),
  parametres ";x" retires apres un decodage qui garde "%2F" et "%5C"
  encodes (proxy Apache AllowEncodedSlashes NoDecode devant Tomcat :
  "/%3Bx%2Fa/private" lui arrive "/;x%2Fa/private", servi "/private") et
  segments ASP.NET sans cookie retires ("/(S(x))/private",
  "/(X(1)S(x))/private", "/(S(a(b))/private" valent "/private"). Une seule
  lecture interdite suffit a bloquer ; ces jugements ne peuvent qu'ajouter un
  blocage.
  Limites : casse ignoree par certains serveurs (IIS, Express ; robots.txt
  est sensible a la casse selon la RFC 9309), troncature a %00, points ou
  espaces finaux retires par Windows, noms courts 8.3 ("/PRIVAT~1/") et flux
  NTFS ("/private::$INDEX_ALLOCATION/", ":$i30:") lus par IIS contre une
  regle a barre finale ("Disallow: /private/"), vieux decodeur IIS 4/5 aux
  chiffres non hexadecimaux ("%c0%9v") ou sur 3 octets sans octet de
  continuation ("%e0%40%af", "%e0%40%ae"), NFKC PUIS parametres Tomcat (";"
  pleine chasse : "/%EF%BC%9Bx%2Fa/private"), routage applicatif par
  PATH_INFO d'un controleur frontal ("/index.php/private", "/app.php/private",
  "/index.php?/private" servis comme "/private" par Laravel, Symfony,
  CodeIgniter, WordPress) ; regles "$" selon la RFC 9309 (un "?" vide ou un
  "/" final ne correspondent pas) ; un serveur au decodage plus exotique que
  ces lectures.
- Token bucket par host (sync API) : `acquire` refuse (ValueError) un nombre
  de jetons qui n'est pas un nombre fini > 0 (des jetons negatifs
  rempliraient le seau) et un delai qui n'est pas fini et >= 0 ; bool refuse.
- User-Agent unique cosint ; overrides interdits cote module.
- construction reservee au moteur : ScopedHttpClient, RobotsCache,
  PerHostBuckets et TokenBucket levent TypeError sans la cle de construction
  privee de ce module, que seules les fabriques passent (make_http_client,
  make_robots_cache, make_rate_bucket ; PerHostBuckets pour ses TokenBucket,
  ScopedHttpClient pour son RobotsCache par defaut). Le controle est la
  premiere instruction de __init__ : une instance nue (`K.__new__(K)`) ne
  devient pas un client par `super().__init__`. Chaque instance construite
  avec la cle est inscrite (par identite et classe exacte, reference faible)
  ; le chemin d'envoi (_cosint_send, _cosint_gate, _cosint_request_capped),
  RobotsCache.allowed, PerHostBuckets.for_host / acquire et
  TokenBucket.acquire refusent toute autre instance (instance nue,
  `__class__` remplace), et for_host ne rend qu'un TokenBucket inscrit.
  Deriver d'une de ces classes demande la cle (`class X(ScopedHttpClient)`,
  type() a trois arguments, mixin qui avale __init_subclass__ : TypeError) ;
  la metaclasse refuse toute sous-classe. Un client ferme (close) leve
  NetworkError avant robots.txt et le debit.
- noms prives : tout attribut ou methode prive de ScopedHttpClient,
  RobotsCache, TokenBucket, PerHostBuckets et ScopedResponse commence par
  "_cosint_" (prefixe que le lint reserve en entier) : les noms courants
  (_lock, _client, _tokens, _last, _event, _capacity, _rate) restent libres
  pour le code des modules.
- instances SANS __dict__ (__slots__) et figees apres construction : affecter
  ou supprimer un attribut (allowed_hosts, _cosint_client,
  _cosint_respect_robots, _cosint_robots, _cosint_ua, _cosint_rate,
  _cosint_resolver, compteurs, methodes, nouvel attribut) leve
  AttributeError ; getattr(c, "__dict__") et vars(c) echouent, donc
  functools.update_wrapper / wraps (qui ecrit dans `__dict__` sans passer
  par __setattr__) ou `__dict__.update` n'ecrivent rien. Seules get / post /
  head peuvent etre enveloppees sur l'instance (banc de test qui compte ses
  appels) : l'enveloppe va dans un slot prive (_cosint_wrap_get...) que lit
  la propriete get ; le moteur et les gardes appellent _cosint_send, jamais
  self.get / post / head, une enveloppe ne peut donc qu'appeler la vraie
  methode et son gate. Les ecritures internes passent par object.__setattr__
  sur leur slot, sous leur verrou (`_cosint_stats_lock` pour les compteurs du
  client, `_cosint_robots_lock` pour fetch_count, `_cosint_lock` du seau pour
  `_cosint_tokens` / `_cosint_last`). Meme gel, sans exception, pour le
  RobotsCache partage par tous les modules du run (remplacer `allowed` sur
  l'instance leverait robots.txt pour tous), pour PerHostBuckets (`for_host`
  ne se remplace pas) et pour TokenBucket.
- ScopedResponse : classe figee (meme metaclasse : ni `type(r).text = ...`,
  ni `type(r).json = ...`, ni sous-classe sans la cle) et instance immuable
  (slots, `r.text = ...`, `del r.text`, rappel de __init__ refuses) : un
  module ne fabrique plus les donnees qu'un autre module lit dans SA
  reponse. Construction libre (une reponse ne donne aucune capacite) ; copie
  et serialisation passent par le constructeur. Limite : `r.headers` reste
  un httpx.Headers (modifiable, propre a cette reponse) dont la CLASSE,
  partagee par tout le processus, n'est protegee que par le lint.
- classes figees (_FrozenClassMeta) : ScopedHttpClient, RobotsCache,
  PerHostBuckets, TokenBucket et ScopedResponse refusent toute affectation
  ou suppression d'attribut de CLASSE (`type(c).get = f`,
  `del type(c)._cosint_gate`) : du code qui atteint la classe ne detourne
  pas tous les clients du processus. Le gel vaut pour UN niveau : la
  metaclasse elle-meme n'est protegee que par le lint (pose ou suppression
  d'un attribut dunder).
- ni copie ni serialisation : __getstate__, __reduce__, __reduce_ex__,
  __copy__ et __deepcopy__ levent TypeError sur ScopedHttpClient,
  RobotsCache, PerHostBuckets et TokenBucket (object.__getstate__ rendrait
  les slots, et __reduce_ex__ la classe ; copy.copy, deepcopy et pickle
  passent par eux).
  Limites : un seul processus Python fait tourner tous les modules, sans
  isolation ; ce qui suit ne tient qu'au lint, qui n'est pas un bac a sable.
  Python n'empeche pas la LECTURE d'un attribut prive, quel que soit le
  moyen (getattr par chaine, operator.attrgetter / methodcaller,
  functools.update_wrapper(..., assigned=...), pydantic from_attributes,
  string.Formatter) : `_cosint_client` (client httpx sans gate), les objets
  mutables internes (`_cosint_resolved_ok`, `_cosint_robots` partage par le
  run, ses entrees, et son `allowed` qui accepte une fonction de
  recuperation quelconque, `_cosint_robots_unfetched`,
  `_cosint_robots_failopen`, `egress_hosts`, `_cosint_client.headers`,
  `_cosint_by_host` des seaux : le vider rend un burst neuf). Les formes qui
  ecrivent au niveau C sans passer par __setattr__ (`object.__setattr__`,
  `__set__` / `__delete__` du descripteur de slot lu sur la classe,
  `type.__setattr__(cls, ...)`, `object.__getstate__(c)` en lecture), les
  objets fonction des methodes (`__code__`, `__defaults__`,
  `__kwdefaults__`, `__closure__`), les globales de ce module
  (`__globals__`, `sys.modules`, `f_globals` d'une trame ou d'un traceback :
  la cle de construction, le registre des instances et les fabriques y
  sont), les classes non figees des objets remis (httpx.Headers, module
  json...) et l'epuisement des ressources du processus restent atteignables
  par un module hostile : c'est au lint de refuser ces acces. Une
  sous-classe reste creable par une ruse de metaclasse (sous-metaclasse avec
  un mixin qui avale __init_subclass__, puis type.__new__ direct) ; elle
  n'obtient aucune instance inscrite, donc rien ne part.

Pas de retry automatique : la politique de retry vit cote module.
"""
from __future__ import annotations

import ipaddress
import json as _json
import logging
import math
import re
import socket
import threading
import time
import unicodedata
import urllib.robotparser as rp
import weakref
from dataclasses import dataclass
from http.cookiejar import CookieJar
from typing import Any, Callable, Mapping, NoReturn, Optional, Union
from urllib.parse import unquote, unquote_to_bytes

import httpx

from core.module_base import (
    BlockedByTarget,
    BlockedReason,
    ModuleError,
    ModuleStatus,
    TransientError,
)

log = logging.getLogger("cosint.http")

MAX_REDIRECTS = 5
ROBOTS_TIMEOUT_S = 5.0
# Taille maximale d'un corps de reponse (octets DECODES : une bombe gzip est
# comptee a sa taille reelle). Au-dela : ResponseTooLarge (statut degraded).
MAX_RESPONSE_BYTES = 5 * 1024 * 1024
# robots.txt : seuls les premiers octets sont lus (pratique courante : 500 Kio).
MAX_ROBOTS_BYTES = 512 * 1024
_REDIRECT_CODES = frozenset({301, 302, 303, 307, 308})
# Seuls verbes et options qu'envoie _cosint_request_capped (ceux du Protocol).
_SEND_METHODS = frozenset({"GET", "POST", "HEAD"})
_SEND_OPTIONS = ("data", "json", "timeout")
# Chemin : nombre de passes de decodage %XX ou un segment "." / ".." est
# cherche (double, triple encodage). Un chemin qui change encore apres ces
# passes est refuse : aucun site reel n'encode un chemin quatre fois.
_MAX_DECODE_ROUNDS = 4
# Separateurs de segment : "/" et "\\" (IIS et serveurs Windows lisent "\\").
_SEGMENT_SEP = re.compile(r"[/\\]")
_SLASH_RUN = re.compile(r"/{2,}")
# Parametre de chemin lu par Tomcat, Jetty et Spring : retire de l'URI BRUTE,
# avant tout decodage, jusqu'au prochain ";" ou "/" litteral.
_RAW_PATH_PARAM = re.compile(r";[^;/]*")
# Segment ASP.NET sans cookie ("/(S(id))", "/(A(id))", "/(X(1)S(id))") :
# ASP.NET (Framework, IIS) le retire du chemin avant de servir la page. Le
# contenu d'une paire s'arrete au premier ")" et peut contenir "(" :
# "/(S(a(b))" en est un.
_COOKIELESS_SEGMENT = re.compile(r"/\((?:[A-Za-z]\([^)/]*\))+\)(?=/|$)")
# Proxy qui decode tout SAUF les separateurs encodes (Apache
# AllowEncodedSlashes NoDecode) : "%2F" et "%5C" lui restent encodes.
_ENCODED_SEPARATOR = re.compile(r"%(?=2[fF]|5[cC])")
# Le meme separateur une fois re-encode par _escape_decoded ("%252F").
_ESCAPED_SEPARATOR = re.compile(r"%25(2[fF]|5[cC])")
# Encodage IIS "%uXXXX" : jamais un encodage %XX valide.
_IIS_PERCENT_U = re.compile(r"%u[0-9a-f]{4}", re.IGNORECASE)
# Sequence UTF-8 trop longue (overlong) : octet de tete -> plage du second
# octet. Jamais du UTF-8 valide ; un decodeur laxiste lit "%c0%ae" comme ".".
_OVERLONG_UTF8 = {
    0xC0: (0x80, 0xBF), 0xC1: (0x80, 0xBF), 0xE0: (0x80, 0x9F),
    0xF0: (0x80, 0x8F), 0xF8: (0x80, 0x87), 0xFC: (0x80, 0x83),
}
# Vieux decodeur IIS 4/5 : apres C0 / C1 (jamais valides en UTF-8), il garde
# les 6 bits de poids faible du second octet SANS verifier que c'est un octet
# de continuation ("%c0%2f" vaut "/", "%c1%1c" vaut "\\", "%c0%2e" vaut ".").
_IIS5_NON_CONTINUATION = frozenset({ord("."), ord("/"), ord("\\")})

# Resolver : host -> liste d'adresses IP (str). Injectable pour les tests.
Resolver = Callable[[str], list[str]]


class ScopeViolation(ModuleError):
    """Leve quand une requete cible un host hors scope / interdit (statut error)."""
    status = ModuleStatus.ERROR


class RobotsViolation(BlockedByTarget):
    """Leve quand robots.txt interdit le path cible (statut blocked/robots_disallow)."""

    def __init__(self, detail: str = "") -> None:
        super().__init__(BlockedReason.ROBOTS_DISALLOW, detail)


class NetworkError(TransientError):
    """Erreur reseau (DNS, connexion, timeout, TLS) : statut degraded."""


class ResponseTooLarge(NetworkError):
    """Corps de reponse au-dela de MAX_RESPONSE_BYTES : lecture interrompue."""


class _RobotsFailOpen(Exception):
    """Levee par le client qui recupere robots.txt : ALLOW pour CE client
    seulement (echec reseau, redirection du site hors de ses hotes). Le cache
    partage la consomme sans rien retenir ; jamais vue d'un module."""


# ============================================================ resolution IP

def _default_resolver(host: str) -> list[str]:
    infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    return sorted({str(info[4][0]) for info in infos})


def _ip_forbidden(raw: str) -> bool:
    try:
        ip = ipaddress.ip_address(raw.split("%", 1)[0])
    except ValueError:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_reserved or ip.is_multicast or ip.is_unspecified
            or not ip.is_global)


# ============================================================ chemin

def _overlong_utf8(raw: bytes) -> bool:
    """Vrai si `raw` contient le debut d'une sequence UTF-8 trop longue, ou
    un octet C0 / C1 qu'un vieux decodeur IIS 4/5 lirait, avec l'octet
    suivant, comme "/", "\\" ou "." (C0 et C1 ne sont jamais du UTF-8)."""
    for lead, follow in zip(raw, raw[1:]):
        span = _OVERLONG_UTF8.get(lead)
        if span is not None and span[0] <= follow <= span[1]:
            return True
        if lead in (0xC0, 0xC1) and \
                ((lead & 0x1F) << 6 | (follow & 0x3F)) in _IIS5_NON_CONTINUATION:
            return True
    return False


def _form_refusal(form: str) -> Optional[str]:
    """Raison du refus pour une forme du chemin (un niveau de decodage)."""
    if _IIS_PERCENT_U.search(form):
        return "encodage %uXXXX (IIS)"
    if _overlong_utf8(unquote_to_bytes(form)):
        return "sequence UTF-8 trop longue"
    for seg in _SEGMENT_SEP.split(form):
        if seg.partition(";")[0] in (".", ".."):
            return f"segment {seg!r}"
    return None


def _path_refusal(path: str) -> Optional[str]:
    """Raison du refus si le chemin `path` (sans la requete) contient, a l'un
    de ses niveaux de decodage, un segment "." ou "..", un encodage IIS
    "%uXXXX" ou une sequence UTF-8 trop longue ("%c0%ae") ; sinon None.

    Chaque niveau est juge tel quel et sous sa forme NFKC (U+FF0E, U+2025,
    U+FF0F... qu'un serveur a normalisation Unicode lit "." ".." "/"), coupe
    sur "/" et "\\" ; le parametre de segment est retire ("..;x" : Tomcat lit
    ".."). Le niveau suivant decode chacune des deux formes ("%2e" ecrit en
    caracteres pleine chasse U+FF05 U+FF12 U+FF45 : NFKC puis decodage donne
    "."). Decodage repete jusqu'a stabilite, au plus _MAX_DECODE_ROUNDS
    passes ; au-dela, refus.
    """
    levels = [path]
    for _ in range(_MAX_DECODE_ROUNDS):
        # dict : ordre stable (message reproductible), sans doublon.
        following: dict[str, None] = {}
        for level in levels:
            for form in dict.fromkeys((level, unicodedata.normalize("NFKC", level))):
                reason = _form_refusal(form)
                if reason is not None:
                    return reason
                decoded = unquote(form)
                if decoded != form:
                    following[decoded] = None
        if not following:
            return None
        levels = list(following)
    return f"segment encode plus de {_MAX_DECODE_ROUNDS - 1} fois"


def _strip_raw_params(target: str) -> str:
    """Lecture Tomcat / Jetty / Spring : parametres ";x" retires du chemin
    BRUT, avant tout decodage, jusqu'au prochain ";" ou "/" litteral
    ("/;x%2Fa/private" vaut "/private")."""
    path, sep, query = target.partition("?")
    return _RAW_PATH_PARAM.sub("", path) + sep + query


def _server_view(target: str, *, nfkc_each_round: bool = False) -> str:
    """Cible (chemin + requete) telle qu'un serveur laxiste lirait son chemin,
    pour un second jugement robots.txt qui ne peut qu'ajouter un blocage :
    chemin decode jusqu'a stabilite (au plus _MAX_DECODE_ROUNDS passes ; avec
    `nfkc_each_round`, NFKC avant chaque decodage : "%70" en pleine chasse
    vaut "p"), NFKC, "\\" lu "/" (IIS), parametres de segment ";x" retires
    (Tomcat : "/;/x" vaut "/x"), "/" repetes fusionnes (nginx). La requete
    reste telle quelle ;
    "%", "?" et "#" du chemin decode sont re-encodes pour que robotparser
    coupe la cible au meme endroit."""
    path, sep, query = target.partition("?")
    for _ in range(_MAX_DECODE_ROUNDS):
        source = unicodedata.normalize("NFKC", path) if nfkc_each_round else path
        decoded = unquote(source)
        if decoded == path:
            break
        path = decoded
    path = unicodedata.normalize("NFKC", path).replace("\\", "/")
    path = "/".join(seg.partition(";")[0] for seg in path.split("/"))
    path = _SLASH_RUN.sub("/", path)
    return _escape_decoded(path) + sep + query


def _escape_decoded(path: str) -> str:
    """Chemin decode re-encode pour robotparser : "%", "?" et "#" issus du
    decodage ne doivent ni redecoder ni couper la cible ailleurs."""
    return path.replace("%", "%25").replace("?", "%3F").replace("#", "%23")


def _decode_levels(path: str) -> list[str]:
    """Niveaux de decodage du chemin : brut, puis decode jusqu'a stabilite
    (au plus _MAX_DECODE_ROUNDS passes)."""
    levels = [path]
    for _ in range(_MAX_DECODE_ROUNDS):
        decoded = unquote(levels[-1])
        if decoded == levels[-1]:
            break
        levels.append(decoded)
    return levels


def _decode_keep_separators(level: str) -> str:
    """Un decodage %XX qui laisse "%2F" et "%5C" encodes (proxy Apache
    AllowEncodedSlashes NoDecode)."""
    return unquote(_ENCODED_SEPARATOR.sub("%25", level))


def _strip_cookieless(path: str) -> str:
    """Lecture ASP.NET : segments sans cookie "/(S(id))" retires."""
    return _COOKIELESS_SEGMENT.sub("", path) or "/"


def _server_views(target: str) -> set[str]:
    """Lectures laxistes de la cible, autres que la cible exacte : decodage
    simple ou NFKC a chaque passe, sur la cible brute et sur la cible dont
    les parametres ";x" ont ete retires AVANT decodage (Tomcat). Puis, a
    CHAQUE niveau de decodage du chemin (un proxy decodeur devant Tomcat lui
    transmet "%3B" deja decode : "/%3Bx%5Ca/private" vaut "/private") : les
    parametres ";x" retires jusqu'au prochain ";" ou "/" de ce niveau, les
    memes apres un decodage qui garde "%2F" et "%5C" encodes (proxy Apache
    NoDecode devant Tomcat : "/%3Bx%2Fa/private" vaut "/private"), et les
    segments ASP.NET sans cookie retires ("/(S(x))/private" vaut "/private").
    La requete reste celle de la cible d'origine."""
    views = {_server_view(t, nfkc_each_round=nfkc)
             for t in (target, _strip_raw_params(target))
             for nfkc in (False, True)}
    path, sep, query = target.partition("?")
    for k, level in enumerate(_decode_levels(path)):
        for cut in (_RAW_PATH_PARAM.sub("", level), _strip_cookieless(level)):
            if cut == level:
                continue
            raw = (cut if k == 0 else _escape_decoded(cut)) + sep + query
            views.add(raw)
            for nfkc in (False, True):
                views.add(_server_view(raw, nfkc_each_round=nfkc))
        # Apache NoDecode : tout est decode sauf "%2F" / "%5C", puis Tomcat
        # retire ";x%2Fa" jusqu'au prochain "/" litteral. Le separateur garde
        # encode le reste dans la lecture (re-encode par _escape_decoded, il
        # est remis a "%2F").
        keep = _decode_keep_separators(level)
        if keep != level and ";" in keep:
            cut = _ESCAPED_SEPARATOR.sub(r"%\1", _escape_decoded(_RAW_PATH_PARAM.sub("", keep)))
            raw = cut + sep + query
            views.add(raw)
            for nfkc in (False, True):
                views.add(_server_view(raw, nfkc_each_round=nfkc))
    views.discard(target)
    return views


# ============================================================ construction

# Cle de construction des objets du moteur (ScopedHttpClient, RobotsCache,
# PerHostBuckets, TokenBucket) : seules les fabriques de ce module la passent
# (make_http_client, make_robots_cache, make_rate_bucket ; PerHostBuckets pour
# ses TokenBucket, ScopedHttpClient pour son RobotsCache par defaut). Du code
# qui atteint une classe (type(ctx.http_session), __self__ d'une methode...)
# ne peut ni l'instancier, ni en deriver : TypeError.
_COSINT_HTTP_BUILD_KEY = object()
# Instances construites AVEC la cle : id -> (reference faible, classe exacte).
# Le chemin d'envoi et les points d'entree robots.txt / debit refusent toute
# autre instance (creee par __new__ sans __init__, ou dont la classe a
# change). Comparaison par identite : jamais __eq__ ni __hash__ de l'objet.
_COSINT_HTTP_ISSUED: dict[int, tuple[weakref.ref, type]] = {}


def _cosint_check_build_key(owner: str, key: object) -> None:
    """Premiere instruction des __init__ du moteur : sans la cle, TypeError,
    avant toute affectation (y compris sur une instance nue issue de
    __new__, puis super().__init__)."""
    if key is not _COSINT_HTTP_BUILD_KEY:
        raise TypeError(
            f"{owner} : construction reservee au moteur (fabriques de core.http)")


def _cosint_mark_issued(obj: Any) -> None:
    """Derniere instruction des __init__ du moteur : l'instance est emise."""
    ident = id(obj)

    def forget(ref: weakref.ref, ident: int = ident) -> None:
        entry = _COSINT_HTTP_ISSUED.get(ident)
        if entry is not None and entry[0] is ref:
            _COSINT_HTTP_ISSUED.pop(ident, None)

    _COSINT_HTTP_ISSUED[ident] = (weakref.ref(obj, forget), type(obj))


def _cosint_require_issued(obj: Any) -> None:
    """TypeError si `obj` n'a pas ete construit par le moteur (avec la cle),
    ou si sa classe a change depuis."""
    entry = _COSINT_HTTP_ISSUED.get(id(obj))
    if entry is None or entry[0]() is not obj or entry[1] is not type(obj):
        raise TypeError(
            f"{type(obj).__name__} : instance non construite par le moteur, refusee")


# ============================================================ objets figes

class _FrozenClassMeta(type):
    """Metaclasse des objets du moteur qui portent la politique reseau : la
    classe est figee des sa creation. Affecter ou supprimer un attribut de
    classe (`type(c).get = ...`, `del type(c)._cosint_gate`) leve
    AttributeError : du code qui atteint la classe ne peut pas detourner tous
    les clients du processus. Deriver d'une de ces classes demande la cle de
    construction (`class X(ScopedHttpClient, _cosint_build_key=...)`, sinon
    TypeError) ; la sous-classe est figee a son tour. La metaclasse elle-meme
    refuse toute sous-classe."""

    def __new__(mcls, name: str, bases: tuple[type, ...], namespace: dict[str, Any],
                /, **kwargs: Any) -> "_FrozenClassMeta":
        key = kwargs.pop("_cosint_build_key", None)
        if any(isinstance(base, _FrozenClassMeta) for base in bases):
            _cosint_check_build_key(f"sous-classe {name!r}", key)
        return super().__new__(mcls, name, bases, namespace, **kwargs)

    def __init__(cls, name: str, bases: tuple[type, ...], namespace: dict[str, Any],
                 /, **kwargs: Any) -> None:
        kwargs.pop("_cosint_build_key", None)
        super().__init__(name, bases, namespace, **kwargs)

    def __init_subclass__(mcls, **kwargs: Any) -> None:
        raise TypeError("metaclasse du moteur : aucune sous-classe")

    def __setattr__(cls, name: str, value: Any) -> None:
        raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")

    def __delattr__(cls, name: str) -> None:
        raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")


def _refuse_copy(self: Any, *args: Any, **kwargs: Any) -> NoReturn:
    """Ni copie ni serialisation : object.__getstate__ rend l'etat (slots), et
    __reduce_ex__ la classe et ce meme etat."""
    raise TypeError(f"{type(self).__name__} : ni copie ni serialisation")


def _frozen_setattr(self: Any, name: str, value: Any) -> None:
    """__setattr__ des objets du moteur figes apres construction : le slot
    `_cosint_frozen`, pose en dernier par __init__ (absent : pas encore fige).
    Leurs ecritures internes passent par object.__setattr__, sous leur
    verrou."""
    if getattr(self, "_cosint_frozen", False):
        raise AttributeError(
            f"{type(self).__name__} : attribut {name!r} en lecture seule apres construction")
    object.__setattr__(self, name, value)


def _frozen_delattr(self: Any, name: str) -> None:
    if getattr(self, "_cosint_frozen", False):
        raise AttributeError(
            f"{type(self).__name__} : attribut {name!r} en lecture seule apres construction")
    object.__delattr__(self, name)


# ============================================================ robots cache

@dataclass
class _RobotsEntry:
    parser: rp.RobotFileParser
    fetched_at: float


def _robots_fetch_failure_is_network(exc: BaseException) -> bool:
    """Echec de recuperation de robots.txt du au reseau : NetworkError du
    moteur (DNS, trop de redirections), erreur de transport httpx (connexion,
    delai, protocole), corps illisible. Ce cas donne un ALLOW (fail-open)
    propre au client qui recupere, jamais partage. L'attente d'une connexion
    libre du pool (PoolTimeout) n'en est pas : le pool est celui du client
    qui recupere, qu'un module peut saturer lui-meme (echec local)."""
    return (isinstance(exc, (NetworkError, httpx.TransportError, httpx.DecodingError))
            and not isinstance(exc, httpx.PoolTimeout))


class RobotsCache(metaclass=_FrozenClassMeta):
    """Cache robots.txt par origine (scheme://host:port), partage pour un run.

    La recuperation est deleguee a `fetch(url) -> (status, text)` fourni par le
    client scope. Seule une vraie reponse du site est mise en cache : 2xx
    (regles lues), tout autre statut (4xx, 5xx, 3xx sans Location) donne
    ALLOW. Un fail-open (_RobotsFailOpen du client qui recupere, ou echec
    reseau d'une autre fonction de recuperation) donne ALLOW pour CET appel
    seulement, rien en cache : le client retient lui-meme son fail-open.
    Tout autre echec (client ferme, RecursionError, MemoryError, refus du
    scope du client qui recupere autre qu'un hote hors scope) ne met rien en
    cache et refuse CET appel (RobotsViolation) : le client d'un autre module
    recupere robots.txt a son tour. Un jugement impossible (exception pendant
    la comparaison aux regles) refuse aussi la requete.

    Verrouillage : un verrou PAR ORIGINE, tenu pendant la recuperation. Deux
    threads qui demandent la meme origine ne font qu'une recuperation (le
    second attend le premier) ; deux origines differentes ne s'attendent
    jamais. `_cosint_robots_lock` ne protege que les dictionnaires et le
    compteur, il n'est jamais tenu pendant une requete.

    Partage par tous les modules du run : construit par make_robots_cache
    seulement (cle de construction), classe et instance (slots) figees apres
    construction (remplacer `allowed` sur l'instance leverait robots.txt pour
    tous), ni copie ni serialisation.
    """

    __slots__ = ("fetch_count", "_cosint_robots_entries", "_cosint_robots_lock",
                 "_cosint_robots_origin_locks", "_cosint_robots_ttl_s", "_cosint_frozen",
                 "__weakref__")
    __getstate__ = __reduce__ = __reduce_ex__ = __copy__ = __deepcopy__ = _refuse_copy
    __setattr__ = _frozen_setattr
    __delattr__ = _frozen_delattr

    def __init__(self, *, ttl_s: int = 3600, _cosint_build_key: object = None) -> None:
        _cosint_check_build_key("RobotsCache", _cosint_build_key)
        self._cosint_robots_entries: dict[str, _RobotsEntry] = {}
        self._cosint_robots_lock = threading.Lock()
        self._cosint_robots_origin_locks: dict[str, threading.Lock] = {}
        self._cosint_robots_ttl_s = ttl_s
        self.fetch_count = 0
        # Dernier : a partir d'ici, plus aucune affectation (fetch_count passe
        # par object.__setattr__, sous `_cosint_robots_lock`).
        self._cosint_frozen = True
        _cosint_mark_issued(self)

    def allowed(self, user_agent: str, url: Union[httpx.URL, str],
                fetch: Callable[[str], tuple[int, str]]) -> bool:
        """`url` : URL canonique de la requete (httpx.URL). La decision porte
        sur son origine et sur la cible EXACTE envoyee (chemin + requete, sans
        fragment), puis sur ses lectures par un serveur laxiste
        (_server_views, Tomcat compris) : une seule interdite suffit a
        bloquer. Fail-open du client qui recupere : True, rien en cache.
        robots.txt non recupere pour une raison locale : RobotsViolation
        (rien en cache)."""
        _cosint_require_issued(self)
        u = url if isinstance(url, httpx.URL) else httpx.URL(url)
        base = f"{u.scheme}://{u.netloc.decode('ascii')}"
        target = u.raw_path.decode("ascii")
        entry = self._cosint_robots_load(base, fetch)
        if entry is None:
            return True
        try:
            if not entry.parser.can_fetch(user_agent, base + target):
                return False
            return all(entry.parser.can_fetch(user_agent, base + view)
                       for view in _server_views(target))
        except Exception as exc:
            # Jamais fail-open ici : une RecursionError provoquee par le module
            # ne doit pas lui ouvrir une page interdite.
            log.warning("robots : jugement impossible pour %s (%s) — requete refusee",
                        base, type(exc).__name__)
            return False

    def _cosint_robots_load(self, base: str,
                            fetch: Callable[[str], tuple[int, str]]) -> Optional[_RobotsEntry]:
        """Entree partagee de `base`, recuperee au besoin par `fetch`. None :
        fail-open (ALLOW pour CET appel seulement), rien en cache partage."""
        with self._cosint_robots_lock:
            entry = self._cosint_robots_fresh(base)
            if entry is not None:
                return entry
            origin_lock = self._cosint_robots_origin_locks.get(base)
            if origin_lock is None:
                origin_lock = self._cosint_robots_origin_locks[base] = threading.Lock()
        with origin_lock:
            # Un autre thread a pu remplir le cache pendant l'attente du verrou.
            with self._cosint_robots_lock:
                entry = self._cosint_robots_fresh(base)
                if entry is not None:
                    return entry
                object.__setattr__(self, "fetch_count", self.fetch_count + 1)
            robots_url = f"{base}/robots.txt"
            try:
                try:
                    status, text = fetch(robots_url)
                except _RobotsFailOpen:
                    # Le client qui recupere retient son fail-open (et l'a
                    # signale une fois) : rien ici, jamais dans le cache.
                    return None
                except Exception as exc:
                    if not _robots_fetch_failure_is_network(exc):
                        raise
                    # Fonction de recuperation qui n'est pas celle d'un
                    # client : meme regle, ALLOW pour cet appel seulement.
                    log.info("robots fetch echec %s: %s - ALLOW pour cet appel, rien en cache",
                             robots_url, type(exc).__name__)
                    return None
                parser = rp.RobotFileParser()
                parser.set_url(robots_url)
                if 200 <= status < 300:
                    parser.parse(text.splitlines())
                else:
                    # 4xx = pas de robots.txt ; 5xx, 3xx sans Location : ALLOW.
                    parser.parse([])
                    parser.allow_all = True
            except RobotsViolation as exc:
                # Echec local deja signale par le client qui recupere (une fois
                # par origine) : meme refus, sans nouvel avertissement.
                raise RobotsViolation(
                    f"robots.txt non recupere ({type(exc).__name__}) : {robots_url}") from exc
            except Exception as exc:
                # Echec local (client ferme, recursion, memoire, scope du client
                # qui recupere) : rien en cache, CET appel est refuse.
                log.warning("robots fetch interrompu %s: %s — requete refusee, rien en cache",
                            robots_url, type(exc).__name__)
                raise RobotsViolation(
                    f"robots.txt non recupere ({type(exc).__name__}) : {robots_url}") from exc
            entry = _RobotsEntry(parser=parser, fetched_at=time.time())
            with self._cosint_robots_lock:
                self._cosint_robots_entries[base] = entry
            return entry

    def _cosint_robots_fresh(self, base: str) -> Optional[_RobotsEntry]:
        """Entree en cache encore valide (appelant : `_cosint_robots_lock` tenu)."""
        entry = self._cosint_robots_entries.get(base)
        if entry and (time.time() - entry.fetched_at) < self._cosint_robots_ttl_s:
            return entry
        return None


# ============================================================ rate bucket

def _finite_number(value: Any, name: str, *, positive: bool) -> float:
    """`value` en float exact, fini, > 0 (`positive`) ou >= 0 ; sinon
    ValueError. bool refuse. La conversion precede le controle : une
    sous-classe de float ne peut pas montrer une valeur au controle et une
    autre au calcul."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} doit etre un nombre, pas {type(value).__name__}")
    number = float(value)
    if not math.isfinite(number) or number < 0 or (positive and number == 0):
        raise ValueError(f"{name} doit etre un nombre fini {'> 0' if positive else '>= 0'}")
    return number


class TokenBucket(metaclass=_FrozenClassMeta):
    """Token bucket sync: acquire bloquant (threading.Condition).

    Construit par PerHostBuckets seulement (cle de construction). Classe et
    instance (slots) figees, ni copie ni serialisation : remplacer
    `_cosint_tokens` ou `_cosint_capacity` leverait le debit du module. Les
    ecritures internes (`_cosint_tokens`, `_cosint_last`) passent par
    object.__setattr__, sous `_cosint_lock`. `acquire` refuse un nombre de
    jetons qui n'est pas fini et > 0 (des jetons negatifs rempliraient le
    seau) et un delai qui n'est pas fini et >= 0."""

    __slots__ = ("_cosint_rate", "_cosint_capacity", "_cosint_tokens", "_cosint_last",
                 "_cosint_lock", "_cosint_event", "_cosint_frozen", "__weakref__")
    __getstate__ = __reduce__ = __reduce_ex__ = __copy__ = __deepcopy__ = _refuse_copy
    __setattr__ = _frozen_setattr
    __delattr__ = _frozen_delattr

    def __init__(self, *, rate_per_second: float, burst: int,
                 _cosint_build_key: object = None) -> None:
        _cosint_check_build_key("TokenBucket", _cosint_build_key)
        rate = _finite_number(rate_per_second, "rate_per_second", positive=True)
        if _finite_number(burst, "burst", positive=True) < 1:
            raise ValueError("burst doit etre >= 1")
        self._cosint_rate = rate
        self._cosint_capacity = float(burst)
        self._cosint_tokens = float(burst)
        self._cosint_last = time.monotonic()
        self._cosint_lock = threading.Lock()
        self._cosint_event = threading.Condition(self._cosint_lock)
        self._cosint_frozen = True
        _cosint_mark_issued(self)

    @property
    def rate_per_second(self) -> float:
        return self._cosint_rate

    def acquire(self, tokens: float = 1.0, timeout: float = 30.0) -> None:
        _cosint_require_issued(self)
        tokens = _finite_number(tokens, "tokens", positive=True)
        timeout = _finite_number(timeout, "timeout", positive=False)
        deadline = time.monotonic() + timeout
        with self._cosint_event:
            while True:
                self._cosint_refill()
                if self._cosint_tokens >= tokens:
                    object.__setattr__(self, "_cosint_tokens", self._cosint_tokens - tokens)
                    return
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError(
                        f"rate bucket timeout apres {timeout}s "
                        f"(rate={self._cosint_rate}/s, burst={self._cosint_capacity})"
                    )
                needed = (tokens - self._cosint_tokens) / self._cosint_rate
                self._cosint_event.wait(timeout=min(needed, remaining))

    def _cosint_refill(self) -> None:
        """Appelant : `_cosint_lock` tenu."""
        now = time.monotonic()
        delta = now - self._cosint_last
        if delta > 0:
            object.__setattr__(
                self, "_cosint_tokens",
                min(self._cosint_capacity, self._cosint_tokens + delta * self._cosint_rate))
            object.__setattr__(self, "_cosint_last", now)


class PerHostBuckets(metaclass=_FrozenClassMeta):
    """Facade qui tient un bucket par host (meme rate pour tous).

    Expose aux modules (ctx.rate_bucket) : construit par make_rate_bucket
    seulement (cle de construction), classe et instance (slots) figees
    (`for_host` ne se remplace pas sur l'instance), ni copie ni
    serialisation (__getstate__ rendrait l'etat, donc les buckets du client
    HTTP du module). Son etat ne change que par le dictionnaire
    `_cosint_by_host`, sous `_cosint_lock` ; `for_host` ne rend qu'un
    TokenBucket construit par lui."""

    __slots__ = ("_cosint_rate", "_cosint_burst", "_cosint_by_host", "_cosint_lock",
                 "_cosint_frozen", "__weakref__")
    __getstate__ = __reduce__ = __reduce_ex__ = __copy__ = __deepcopy__ = _refuse_copy
    __setattr__ = _frozen_setattr
    __delattr__ = _frozen_delattr

    def __init__(self, *, rate_per_second: float, burst: int,
                 _cosint_build_key: object = None) -> None:
        _cosint_check_build_key("PerHostBuckets", _cosint_build_key)
        self._cosint_rate = rate_per_second
        self._cosint_burst = burst
        self._cosint_by_host: dict[str, TokenBucket] = {}
        self._cosint_lock = threading.Lock()
        self._cosint_frozen = True
        _cosint_mark_issued(self)

    @property
    def rate_per_second(self) -> float:
        return self._cosint_rate

    def for_host(self, host: str) -> TokenBucket:
        _cosint_require_issued(self)
        with self._cosint_lock:
            bucket = self._cosint_by_host.get(host)
            if bucket is None:
                bucket = TokenBucket(rate_per_second=self._cosint_rate, burst=self._cosint_burst,
                                     _cosint_build_key=_COSINT_HTTP_BUILD_KEY)
                self._cosint_by_host[host] = bucket
        _cosint_require_issued(bucket)
        return bucket

    def acquire(self, tokens: float = 1.0, timeout: float = 30.0) -> None:
        """RateBucket Protocol — acquisition globale (fallback sans host)."""
        self.for_host("*").acquire(tokens=tokens, timeout=timeout)


# =========================================================== scoped client

class ScopedResponse(metaclass=_FrozenClassMeta):
    """Reponse rendue aux modules (Protocol core.module_base.ScopedResponse).

    Classe figee (_FrozenClassMeta) : `type(r).text = property(...)` ou
    `type(r).json = ...` levent AttributeError, sinon un module fabriquerait
    les donnees que TOUS les modules lances apres lui lisent dans leur
    reponse. Instance immuable (slots, sans __dict__) : affecter, supprimer
    un champ ou rappeler __init__ leve AttributeError. Construction libre (une
    reponse ne donne aucune capacite) ; copie et serialisation recreent une
    reponse par le constructeur."""

    __slots__ = ("status_code", "text", "content", "headers", "url", "_cosint_frozen")
    __match_args__ = ("status_code", "text", "content", "headers", "url")
    __setattr__ = _frozen_setattr
    __delattr__ = _frozen_delattr
    # Comme la dataclass d'avant (eq sans frozen) : pas de hachage.
    __hash__ = None  # type: ignore[assignment]

    def __init__(self, status_code: int, text: str, content: bytes,
                 headers: Mapping[str, str], url: str) -> None:
        self.status_code = status_code
        self.text = text
        self.content = content
        self.headers = headers
        self.url = url
        # Dernier : plus aucune affectation, meme par un second __init__.
        self._cosint_frozen = True

    def __repr__(self) -> str:
        return (f"{type(self).__qualname__}(status_code={self.status_code!r}, "
                f"text={self.text!r}, content={self.content!r}, "
                f"headers={self.headers!r}, url={self.url!r})")

    def __eq__(self, other: object) -> bool:
        if other.__class__ is not self.__class__:
            return NotImplemented
        return ((self.status_code, self.text, self.content, self.headers, self.url)
                == (other.status_code, other.text, other.content,  # type: ignore[attr-defined]
                    other.headers, other.url))  # type: ignore[attr-defined]

    def __reduce__(self) -> tuple[Any, tuple[Any, ...]]:
        # copy, deepcopy et pickle recreent la reponse par le constructeur :
        # jamais d'ecriture dans une instance existante.
        return (type(self), (self.status_code, self.text, self.content,
                             self.headers, self.url))

    def raise_for_status(self) -> None:
        if 400 <= self.status_code < 600:
            raise httpx.HTTPStatusError(
                f"HTTP {self.status_code}", request=None, response=None  # type: ignore[arg-type]
            )

    def json(self) -> Any:
        return _json.loads(self.text)


# Duree de vie d'une connexion inactive, en secondes. Volontairement plus
# courte que le delai de fermeture des serveurs rencontres (2 a 5 s).
KEEPALIVE_EXPIRY_S = 1.0


class _NoCookieJar(CookieJar):
    """Bocal a cookies qui ne retient rien : le moteur n'envoie aucun cookie."""

    def extract_cookies(self, response: Any, request: Any) -> None:
        return None

    def set_cookie(self, cookie: Any) -> None:
        return None

    def set_cookie_if_ok(self, cookie: Any, request: Any) -> None:
        return None


class ScopedHttpClient(metaclass=_FrozenClassMeta):
    """Client HTTP capability-gated conforme au Protocol core.module_base.

    - allowed_hosts : set ferme, en lecture seule. Toute requete hors du set
      leve ScopeViolation.
    - URL : analysee une seule fois par httpx.URL ; cette forme canonique est
      jugee ET envoyee (voir l'en-tete du module).
    - robots : respecte par defaut (sauf respect_robots=False decide par l'engine).
    - rate : acquiert un token du bucket per-host avant chaque appel.
    - UA : injecte automatiquement. Overrides interdits.
    - transport / resolver : injectables (tests hors ligne).
    - construit par make_http_client seulement (cle de construction) : la
      classe atteinte par un module ne s'instancie pas, ne se derive pas, et
      une instance nue (__new__) est refusee a l'envoi.
    - instance sans __dict__ (slots), figee apres construction : toute
      affectation ou suppression d'attribut leve AttributeError, sauf
      l'enveloppe de get / post / head (slot prive). La classe elle-meme est
      figee (_FrozenClassMeta) ; ni copie ni serialisation.
    - ferme (close) : toute requete leve NetworkError("client ferme") avant
      robots.txt et le debit.
    """

    __slots__ = (
        "allowed_hosts", "egress_hosts", "requests_sent",
        "_cosint_ua", "_cosint_rate", "_cosint_respect_robots", "_cosint_robots",
        "_cosint_resolver", "_cosint_resolved_ok", "_cosint_resolve_lock",
        "_cosint_robots_unfetched", "_cosint_robots_failopen", "_cosint_stats_lock",
        "_cosint_client", "_cosint_frozen",
        "_cosint_wrap_get", "_cosint_wrap_post", "_cosint_wrap_head",
        "__weakref__",
    )
    # object.__getstate__ rendrait l'etat (_cosint_client sans gate,
    # _cosint_respect_robots...) et __reduce_ex__ la classe : refuses.
    __getstate__ = __reduce__ = __reduce_ex__ = __copy__ = __deepcopy__ = _refuse_copy
    # Seuls noms qu'on peut remplacer sur l'instance apres construction : les
    # methodes publiques de requete (un banc de test les enveloppe pour
    # compter ses appels). L'enveloppe va dans le slot `_cosint_wrap_<nom>`,
    # que lit la propriete du meme nom. Le moteur et les gardes appellent
    # _cosint_send, jamais self.get / post / head : une enveloppe n'atteint
    # que la vraie methode.
    _cosint_WRAPPABLE = frozenset({"get", "post", "head"})

    def __setattr__(self, name: str, value: Any) -> None:
        if name in self._cosint_WRAPPABLE:
            object.__setattr__(self, "_cosint_wrap_" + name, value)
            return
        if getattr(self, "_cosint_frozen", False):
            raise AttributeError(
                f"ScopedHttpClient : attribut {name!r} en lecture seule apres construction")
        object.__setattr__(self, name, value)

    def __delattr__(self, name: str) -> None:
        if name in self._cosint_WRAPPABLE:
            object.__delattr__(self, "_cosint_wrap_" + name)
            return
        if getattr(self, "_cosint_frozen", False):
            raise AttributeError(
                f"ScopedHttpClient : attribut {name!r} en lecture seule apres construction")
        object.__delattr__(self, name)

    def __init__(
        self,
        *,
        allowed_hosts: frozenset[str],
        user_agent: str,
        rate: Optional[PerHostBuckets] = None,
        respect_robots: bool = True,
        timeout_s: float = 10.0,
        robots_cache: Optional[RobotsCache] = None,
        transport: Optional[httpx.BaseTransport] = None,
        resolver: Optional[Resolver] = None,
        _cosint_build_key: object = None,
    ) -> None:
        _cosint_check_build_key("ScopedHttpClient", _cosint_build_key)
        self.allowed_hosts: frozenset[str] = frozenset(h.lower() for h in allowed_hosts)
        self._cosint_ua = user_agent
        self._cosint_rate = rate
        self._cosint_respect_robots = respect_robots
        self._cosint_robots = ((robots_cache or RobotsCache(_cosint_build_key=_cosint_build_key))
                               if respect_robots else None)
        self._cosint_resolver: Resolver = resolver or _default_resolver
        self._cosint_resolved_ok: set[str] = set()
        self._cosint_resolve_lock = threading.Lock()
        # URL de robots.txt que CE client n'a pas pu recuperer pour une raison
        # locale (client ferme, recursion, Location invalide) : refusees sans
        # nouvelle requete (sous `_cosint_stats_lock`).
        self._cosint_robots_unfetched: set[str] = set()
        # Fail-open propre a CE client : URL de robots.txt -> instant de
        # l'echec reseau ou de la redirection hors de ses hotes. ALLOW sans
        # nouvelle requete pendant le TTL du cache robots, jamais partage
        # (sous `_cosint_stats_lock`).
        self._cosint_robots_failopen: dict[str, float] = {}
        # Compteurs mis a jour depuis plusieurs threads (modules a pool de
        # threads) : toute ecriture passe par `_cosint_stats_lock`. Apres
        # construction, requests_sent est reecrit par object.__setattr__ (le
        # garde refuse l'affectation ordinaire).
        self._cosint_stats_lock = threading.Lock()
        self.egress_hosts: set[str] = set()
        self.requests_sent = 0
        kwargs: dict[str, Any] = {}
        if transport is not None:
            kwargs["transport"] = transport
        self._cosint_client = httpx.Client(
            timeout=timeout_s,
            follow_redirects=False,
            headers={"User-Agent": user_agent, "Accept": "*/*"},
            trust_env=False,
            # Aucun cookie : le bocal refuse tout, donc rien n'est jamais
            # renvoye a un site (pas meme le cookie qu'il vient de poser).
            cookies=_NoCookieJar(),
            # Une connexion inactive est abandonnee vite : une requete qui a
            # attendu le seau de debit en ouvre une neuve au lieu de reprendre
            # celle que le serveur vient de fermer (Keep-Alive: timeout=5).
            limits=httpx.Limits(
                max_connections=100,
                max_keepalive_connections=20,
                keepalive_expiry=KEEPALIVE_EXPIRY_S,
            ),
            **kwargs,
        )
        # Dernier : a partir d'ici, plus aucune affectation (voir __setattr__).
        self._cosint_frozen = True
        _cosint_mark_issued(self)

    def close(self) -> None:
        try:
            self._cosint_client.close()
        except Exception:
            pass

    # ---------- Protocol methods
    #
    # get / post / head sont des proprietes : la vraie methode
    # (_cosint_get...), ou l'enveloppe posee sur l'instance par un banc de
    # test (c.get = f ; del c.get la retire).
    #
    # `follow_redirects=False` : une 3xx est rendue telle quelle (statut et
    # en-tete Location lisibles par le module), aucun saut n'est tente.
    # `max_bytes` : corps TRONQUE a min(max_bytes, MAX_RESPONSE_BYTES) octets
    # decodes au lieu de lever ResponseTooLarge ; la lecture s'arrete la.

    @property
    def get(self) -> Callable[..., ScopedResponse]:
        try:
            return self._cosint_wrap_get
        except AttributeError:
            return self._cosint_get

    @property
    def post(self) -> Callable[..., ScopedResponse]:
        try:
            return self._cosint_wrap_post
        except AttributeError:
            return self._cosint_post

    @property
    def head(self) -> Callable[..., ScopedResponse]:
        try:
            return self._cosint_wrap_head
        except AttributeError:
            return self._cosint_head

    def _cosint_get(self, url: str, *, params: Optional[Mapping[str, str]] = None,
                    timeout: float = 10.0, follow_redirects: bool = True,
                    max_bytes: Optional[int] = None) -> ScopedResponse:
        return self._cosint_send("GET", url, follow_redirects=follow_redirects,
                                 max_bytes=max_bytes, params=params, timeout=timeout)

    def _cosint_post(self, url: str, *, data: Any = None, json: Any = None,
                     timeout: float = 10.0) -> ScopedResponse:
        return self._cosint_send("POST", url, data=data, json=json, timeout=timeout)

    def _cosint_head(self, url: str, *, timeout: float = 5.0, follow_redirects: bool = True,
                     max_bytes: Optional[int] = None) -> ScopedResponse:
        return self._cosint_send("HEAD", url, follow_redirects=follow_redirects,
                                 max_bytes=max_bytes, timeout=timeout)

    # ---------- URL canonique

    @staticmethod
    def _cosint_canonical_url(url: Any,
                              params: Optional[Mapping[str, str]] = None) -> httpx.URL:
        """Seule analyse d'une URL : httpx.URL, l'analyseur qui envoie.

        L'URL est d'abord ramenee a une chaine exacte, puis analysee : l'objet
        rendu est un httpx.URL neuf, qu'une sous-classe de str ou de httpx.URL
        ne peut plus faire changer entre le jugement et l'envoi. Autre chose
        qu'une chaine (bytes, None, int...) leve ScopeViolation. `params` (non
        vide) remplace la requete, comme avant ; jamais passe vide (httpx
        effacerait la requete de l'URL)."""
        if isinstance(url, httpx.URL):
            url = httpx.URL.__str__(url)
        if not isinstance(url, str):
            raise ScopeViolation(
                f"URL invalide refusee: {type(url).__name__!r} au lieu d'une chaine")
        try:
            text = str.__str__(url)
            return httpx.URL(text, params=params) if params else httpx.URL(text)
        except (httpx.InvalidURL, ValueError, TypeError) as exc:
            raise ScopeViolation(f"URL invalide refusee: {exc}") from exc

    @staticmethod
    def _cosint_location_url(base: httpx.URL, location: str) -> httpx.URL:
        """Cible d'une redirection, resolue puis analysee par httpx."""
        try:
            return base.join(location)
        except (httpx.InvalidURL, ValueError, TypeError) as exc:
            raise ScopeViolation(f"redirection invalide refusee: {exc}") from exc

    # ---------- gates

    def _cosint_check_scope(self, url: httpx.URL) -> str:
        host = url.raw_host.decode("ascii").lower().rstrip(".")
        if url.userinfo:
            # Avant tout message qui recopierait l'URL et ses identifiants.
            raise ScopeViolation(f"identifiants dans l'URL refuses (host {host!r})")
        if url.scheme not in ("http", "https"):
            raise ScopeViolation(f"scheme refuse: {url.scheme!r} ({url})")
        if not host:
            raise ScopeViolation(f"host vide dans {url}")
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass  # pas une IP = ok
        else:
            raise ScopeViolation(f"IP litterale refusee: {host}")
        if host not in self.allowed_hosts:
            raise ScopeViolation(
                f"host {host!r} hors scope.domains ({sorted(self.allowed_hosts)[:5]})"
            )
        self._cosint_check_path(url)
        self._cosint_check_resolution(host)
        return host

    def _cosint_off_scope_host(self, url: httpx.URL) -> Optional[str]:
        """Nom d'hote de `url` s'il est valide (http / https, sans
        identifiants, pas une IP) mais hors des hotes de CE client ; sinon
        None (l'URL passe alors le controle de scope complet)."""
        host = url.raw_host.decode("ascii").lower().rstrip(".")
        if url.userinfo or url.scheme not in ("http", "https") or not host:
            return None
        try:
            ipaddress.ip_address(host)
        except ValueError:
            return None if host in self.allowed_hosts else host
        return None

    def _cosint_check_path(self, url: httpx.URL) -> None:
        """Refuse un segment "." ou ".." que la normalisation d'httpx a laisse
        (encode, barre inverse, parametre ";"), un encodage "%uXXXX" ou une
        sequence UTF-8 trop longue : ScopeViolation, rien ne part."""
        reason = _path_refusal(url.raw_path.decode("ascii").partition("?")[0])
        if reason is not None:
            raise ScopeViolation(f"chemin refuse, {reason} apres decodage ({url})")

    def _cosint_check_resolution(self, host: str) -> None:
        with self._cosint_resolve_lock:
            if host in self._cosint_resolved_ok:
                return
        try:
            addrs = self._cosint_resolver(host)
        except (OSError, UnicodeError) as exc:
            raise NetworkError(f"resolution DNS impossible pour {host!r}: {exc}") from exc
        if not addrs:
            raise NetworkError(f"resolution DNS vide pour {host!r}")
        bad = [a for a in addrs if _ip_forbidden(a)]
        if bad:
            raise ScopeViolation(
                f"host {host!r} resout vers une adresse interdite (privee/locale): {bad[0]}"
            )
        with self._cosint_resolve_lock:
            self._cosint_resolved_ok.add(host)

    def _cosint_gate(self, url: httpx.URL) -> str:
        _cosint_require_issued(self)
        if self._cosint_client.is_closed:
            # Avant robots.txt : un client ferme ne recupere rien (son echec
            # ne doit pas passer pour celui du site).
            raise NetworkError(f"client ferme : requete refusee ({url})")
        host = self._cosint_check_scope(url)
        if self._cosint_respect_robots and self._cosint_robots is not None:
            # Meme objet URL que celui envoye : chemin + requete exacts.
            if not self._cosint_robots.allowed(self._cosint_ua, url, self._cosint_fetch_robots):
                raise RobotsViolation(f"robots.txt interdit {url}")
        return host

    def _cosint_request_capped(self, method: str, url: Any, *, cap: int,
                               truncate: bool = False,
                               **kwargs: Any) -> tuple[httpx.Response, bytes, str]:
        """Requete en flux, corps borne a `cap` octets decodes.

        Defense en profondeur : l'URL qui part est re-analysee et repasse le
        controle de scope (scheme, identifiants, host autorise, IP litterale,
        chemin, resolution DNS deja en cache), meme pour un appel qui aurait
        saute _cosint_gate ; seuls GET / POST / HEAD et les options data /
        json / timeout passent (pas d'en-tete, donc pas d'autre User-Agent).
        httpx calcule la cible de toute Location, meme non suivie : s'il ne
        sait pas la resoudre ("https:hote/"), ScopeViolation au lieu d'une
        exception httpx brute.

        Au-dela du plafond : corps tronque si `truncate`, sinon ResponseTooLarge.
        Le corps n'est jamais tenu en memoire au-dela de `cap` (+ un bloc).
        Retourne (reponse fermee : statut / en-tetes / url, contenu, texte).
        """
        _cosint_require_issued(self)
        method = str.__str__(method) if isinstance(method, str) else ""
        options = {name: kwargs.pop(name) for name in _SEND_OPTIONS if name in kwargs}
        if method not in _SEND_METHODS or kwargs:
            raise ScopeViolation(
                f"envoi refuse : methode {method!r} ou option non prevue")
        url = self._cosint_canonical_url(url)
        self._cosint_check_scope(url)
        # Construite hors du try : une erreur de data / json reste la sienne.
        request = self._cosint_client.build_request(method, url, **options)
        try:
            r = self._cosint_client.send(request, stream=True)
        except (httpx.InvalidURL, ValueError) as exc:
            raise ScopeViolation(f"redirection invalide refusee: {exc}") from exc
        try:
            if not truncate:
                try:
                    declared = int(r.headers.get("content-length") or 0)
                except ValueError:
                    declared = 0
                if declared > cap and method != "HEAD":
                    raise ResponseTooLarge(
                        f"reponse trop volumineuse sur {url} "
                        f"({declared} octets annonces, plafond {cap})"
                    )
            chunks: list[bytes] = []
            size = 0
            for chunk in r.iter_bytes():
                size += len(chunk)
                if size > cap:
                    if not truncate:
                        raise ResponseTooLarge(
                            f"reponse trop volumineuse sur {url} (plafond {cap} octets)"
                        )
                    chunks.append(chunk[: len(chunk) - (size - cap)])
                    break
                chunks.append(chunk)
            content = b"".join(chunks)
            try:
                text = content.decode(r.encoding or "utf-8", errors="replace")
            except (LookupError, TypeError):
                text = content.decode("utf-8", errors="replace")
            return r, content, text
        finally:
            r.close()

    def _cosint_robots_fail_open(self, robots_url: str, reason: str) -> None:
        """Fail-open propre a CE client pour `robots_url` (ALLOW pendant le
        TTL du cache robots, jamais partage) ; un seul avertissement par
        origine et par client, au moment de l'echec."""
        with self._cosint_stats_lock:
            self._cosint_robots_failopen[robots_url] = time.time()
        log.warning("robots.txt %s non recupere (%s) : ALLOW pour ce client seulement, "
                    "rien en cache partage", robots_url, reason)

    def _cosint_fetch_robots(self, robots_url: str) -> tuple[int, str]:
        """Recupere robots.txt via le transport scope : chaque saut est
        analyse par httpx et repasse le gate (scheme, scope, IP, chemin) ;
        rien n'est envoye a un saut refuse.

        Fail-open propre a CE client (_RobotsFailOpen, retenu le TTL du cache
        robots, un seul avertissement) : echec reseau, ou redirection du site
        vers un hote hors des hotes de ce client (rien n'y part, pas meme une
        resolution DNS). Un echec local (Location invalide, autre refus de
        scope, client ferme, recursion...) remonte, et l'URL est retenue : ce
        client ne la redemande plus (RobotsViolation sans requete). Un echec
        reseau survenu alors que le client est ferme (module abandonne par
        l'engine pendant la recuperation) compte comme local."""
        with self._cosint_stats_lock:
            if robots_url in self._cosint_robots_unfetched:
                raise RobotsViolation(f"robots.txt irrecuperable pour ce client : {robots_url}")
            since = self._cosint_robots_failopen.get(robots_url)
        robots = self._cosint_robots
        ttl = robots._cosint_robots_ttl_s if robots is not None else 0
        if since is not None and time.time() - since < ttl:
            raise _RobotsFailOpen(robots_url)
        try:
            url = self._cosint_canonical_url(robots_url)
            for hop in range(MAX_REDIRECTS + 1):
                outside = self._cosint_off_scope_host(url) if hop else None
                if outside is not None:
                    raise _RobotsFailOpen(f"redirige vers {outside!r}, hors des hotes du client")
                host = self._cosint_check_scope(url)
                r, _content, text = self._cosint_request_capped(
                    "GET", url, cap=MAX_ROBOTS_BYTES, truncate=True,
                    timeout=ROBOTS_TIMEOUT_S,
                )
                with self._cosint_stats_lock:
                    self.egress_hosts.add(host)
                if r.status_code in _REDIRECT_CODES and r.headers.get("location"):
                    url = self._cosint_location_url(url, r.headers["location"])
                    continue
                return r.status_code, text
            raise NetworkError("robots.txt : trop de redirections")
        except _RobotsFailOpen as exc:
            self._cosint_robots_fail_open(robots_url, str(exc))
            raise
        except Exception as exc:
            network = _robots_fetch_failure_is_network(exc)
            if network and not self._cosint_client.is_closed:
                self._cosint_robots_fail_open(robots_url, type(exc).__name__)
                raise _RobotsFailOpen(robots_url) from exc
            with self._cosint_stats_lock:
                self._cosint_robots_unfetched.add(robots_url)
            if network:
                log.warning("robots fetch interrompu %s: client ferme - requete refusee, "
                            "rien en cache", robots_url)
                raise RobotsViolation(
                    f"client ferme pendant la recuperation de {robots_url}") from exc
            raise

    # ---------- send

    def _cosint_send(self, method: str, url: str, *, follow_redirects: bool = True,
                     max_bytes: Optional[int] = None, **kwargs: Any) -> ScopedResponse:
        _cosint_require_issued(self)
        if max_bytes is None:
            cap, truncate = MAX_RESPONSE_BYTES, False
        else:
            if isinstance(max_bytes, bool) or not isinstance(max_bytes, int) or max_bytes < 0:
                raise ValueError("max_bytes doit etre un entier >= 0 ou None")
            # Ne peut qu'abaisser le plafond du moteur, jamais le relever.
            cap, truncate = min(max_bytes, MAX_RESPONSE_BYTES), True
        # Une seule analyse ; c'est cet objet (params fusionnes) qui est juge
        # puis envoye, et chaque Location est resolue a partir de lui.
        current = self._cosint_canonical_url(url, kwargs.pop("params", None))
        for hop in range(MAX_REDIRECTS + 1):
            host = self._cosint_gate(current)
            if self._cosint_rate is not None:
                try:
                    self._cosint_rate.for_host(host).acquire(tokens=1.0, timeout=30.0)
                except TimeoutError as exc:
                    raise TransientError(f"rate bucket: {exc}") from exc
            try:
                r, content, text = self._cosint_request_capped(
                    method, current, cap=cap, truncate=truncate,
                    **{k: v for k, v in kwargs.items() if v is not None},
                )
            except httpx.TimeoutException as exc:
                raise NetworkError(f"timeout reseau sur {current}") from exc
            except httpx.RequestError as exc:
                raise NetworkError(f"erreur reseau sur {current}: {type(exc).__name__}") from exc
            with self._cosint_stats_lock:
                # Client fige : le compteur passe par object.__setattr__
                # (un setter de sous-classe reste appele).
                object.__setattr__(self, "requests_sent", self.requests_sent + 1)
                self.egress_hosts.add(host)
            location = r.headers.get("location")
            if follow_redirects and r.status_code in _REDIRECT_CODES and location:
                if hop >= MAX_REDIRECTS:
                    raise ScopeViolation(f"trop de redirections (> {MAX_REDIRECTS}) depuis {url}")
                current = self._cosint_location_url(current, location)
                if r.status_code == 303 or (r.status_code in (301, 302) and method == "POST"):
                    method = "GET"
                    kwargs.pop("data", None)
                    kwargs.pop("json", None)
                continue
            return ScopedResponse(
                status_code=r.status_code,
                text=text,
                content=content,
                headers=r.headers,  # httpx.Headers : .get() insensible a la casse
                url=str(r.url),
            )
        raise ScopeViolation(f"trop de redirections (> {MAX_REDIRECTS}) depuis {url}")


# =========================================================== factory API

def make_http_client(
    *,
    allowed_hosts: frozenset[str],
    user_agent: str,
    rate: Optional[PerHostBuckets] = None,
    respect_robots: bool = True,
    timeout_s: float = 10.0,
    robots_cache: Optional[RobotsCache] = None,
    transport: Optional[httpx.BaseTransport] = None,
    resolver: Optional[Resolver] = None,
) -> ScopedHttpClient:
    return ScopedHttpClient(
        allowed_hosts=allowed_hosts,
        user_agent=user_agent,
        rate=rate,
        respect_robots=respect_robots,
        timeout_s=timeout_s,
        robots_cache=robots_cache,
        transport=transport,
        resolver=resolver,
        _cosint_build_key=_COSINT_HTTP_BUILD_KEY,
    )


def make_rate_bucket(*, rate_per_second: float, burst: int) -> PerHostBuckets:
    return PerHostBuckets(rate_per_second=rate_per_second, burst=burst,
                          _cosint_build_key=_COSINT_HTTP_BUILD_KEY)


def make_robots_cache(*, ttl_s: int = 3600) -> RobotsCache:
    """Cache robots.txt d'un run (seul l'engine en construit un)."""
    return RobotsCache(ttl_s=ttl_s, _cosint_build_key=_COSINT_HTTP_BUILD_KEY)
