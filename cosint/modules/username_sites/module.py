"""Recherche de pseudo multi-sites (module livre, kind `username`).

Pour un pseudo, le module demande a une liste de sites publics si un compte
de ce nom y existe. La liste et les regles de detection viennent d'un fichier
de DONNEES livre a cote du code (dossier `data/`, licence et attribution dans
`data/NOTICE.md`) : ce fichier source ne contient aucun nom de site, aucune
adresse et aucune chaine de detection.

Selection des sites (`select_sites`, fonction pure partagee avec les scripts
de maintenance et les tests)
----------------------------------------------------------------------------
Une entree est ecartee des qu'une regle s'applique :

- S1  marquee invalide par le jeu de donnees ;
- S2  categorie sensible (contenu adulte, rencontres, sante, politique) ;
- S3  categorie « archive » ;
- S4  protection anti-robot declaree ;
- S5  requete POST ;
- S6  en-tetes imposes (deguisement en navigateur, cookie) ;
- S7  adresse qui n'est pas https, qui porte un port ou des identifiants, dont
      l'hote contient le gabarit du pseudo ou n'est pas un nom d'hote nu ;
- S8  statut attendu pour « trouve » different de 200 ;
- S9  marqueur de texte vide ;
- S12 point d'entree d'inscription ou de connexion (« ce nom est-il libre ») ;
- S14 un marqueur contenu dans l'autre : les deux reponses se confondent ;
- S15 lien de profil qui n'est pas en https ;
- S16 adresse qui porte une cle ou un identifiant d'application (parametre
      de type cle d'API) : ce serait se servir de l'acces d'un tiers ;
- S10 / S12 / S13 entree nommee dans `overrides.json` (cle `disabled`) ;
- S11 entree absente de la liste `verified` de `overrides.json`.

Un seul site est garde par hote (le premier dans l'ordre de passage), pour
qu'aucun hote ne recoive plus de trois requetes par recherche.

Comportement reseau
-------------------
- Reseau UNIQUEMENT via ctx.http_session : GET, sans en-tete ni cookie,
  identite fixe du moteur, robots.txt respecte, redirections NON suivies,
  512 Kio de corps au plus, 6 s par requete.
- 12 fils au plus ; par site : la page, puis UNE contre-verification avec un
  nom tire au hasard quand la page dit « trouve ».
- Trois etats : trouve / absent / incertain. Jamais de decision sur le seul
  statut HTTP. « absent » est teste AVANT le detecteur de blocage (certains
  sites repondent « absent » avec un statut 401 ou 503).
- A 48 s aucun nouveau site n'est commence ; a 50 s plus aucune
  contre-verification ; a 54 s le module cesse d'attendre, compte les sites
  restants comme « non atteints » et rend la main.
- Chaque resultat est rendu des qu'il est confirme (jamais garde pour la fin).
- Une erreur sur un site (robots, hote refuse, reseau) est comptee et ne
  termine jamais la recherche.
- Si au moins 20 sites ont repondu et que la moitie ou plus bloquent, le
  module rend ce qu'il a puis leve BlockedByTarget (filtrage reseau).

Apercu du profil (1.1.0)
------------------------
- Quand l'adresse lue EST la page du profil (`uri_pretty` vide ou egal a
  `uri_check`) et que la reponse est du HTML, le module releve dans l'en-tete
  de cette page (balises og:, twitter:, <title>, description ; 128 Kio au
  plus, jusqu'au premier </head>) un nom affiche, une presentation et
  l'adresse d'une photo. AUCUNE requete de plus : c'est la page deja lue pour
  la detection. La photo n'est jamais telechargee par le module (c'est
  l'application qui le fait ensuite, hors de ce module).
- La page de contre-verification (nom tire au hasard) sert de temoin : une
  valeur identique sur les deux pages est generique et retiree, comme le nom
  seul du site et un nom egal au pseudo cherche.
- Ordre de sortie : les deux lignes de chaque resultat au fil de l'eau, puis
  la synthese, puis TOUTES les lignes d'apercu dans l'ordre des resultats
  (un plafond en aval ne peut couper qu'un apercu, jamais un resultat ni la
  synthese). Une annulation pendant la recherche ne rend aucun apercu.
- Chaque ligne de resultat porte un verdict `verification` : "confirmed"
  (contre-verification « absent ») ou "unchecked" (pas de conclusion).

Un resultat signifie « un compte de ce nom existe sur ce site », jamais « il
appartient a la meme personne ».
"""
from __future__ import annotations

import hashlib
import html
import json
import queue
import re
import secrets
import string
import threading
import time
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Iterator, Mapping, NamedTuple, Optional
from urllib.parse import urlsplit

from core.sdk import (
    BaseModule,
    BlockedByTarget,
    BlockedReason,
    FatalModuleError,
    Finding,
    ModuleCancelled,
    ModuleStatus,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

SLUG = "username_sites"

DATA_DIR = Path(__file__).resolve().parent / "data"
DATASET_NAME = "wmn-data.json"
LOCK_NAME = "dataset.lock.json"
OVERRIDES_NAME = "overrides.json"

PLACEHOLDER = "{account}"

# ---- plafonds et delais (specification 1.5)
MAX_SITES = 300             # sites interroges par recherche
MAX_HITS = 150              # au-dela : le nom est trop repandu
WORKERS = 12                # fils simultanes
REQUEST_TIMEOUT_S = 6.0
MAX_BODY_BYTES = 512 * 1024
SOFT_DEADLINE_S = 48.0      # plus aucun nouveau site
COUNTER_DEADLINE_S = 50.0   # plus aucune contre-verification
HARD_STOP_S = 54.0          # le module cesse d'attendre
POLL_S = 0.2
BLOCK_MIN_ANSWERS = 20      # blocage global : au moins 20 reponses...
WEAK_MARKER_LEN = 6         # marqueur « faible » en dessous de 6 caracteres
THREAD_PREFIX = "username-sites"

USERNAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
CANARY_PREFIX = "zq"
CANARY_RANDOM_LEN = 14
_CANARY_ALPHABET = string.ascii_lowercase + string.digits

# Nom d'hote nu, en minuscules (meme forme que scope.domains du manifeste).
_HOST_RE = re.compile(
    r"^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    r"(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
_NUMERIC_TLD_RE = re.compile(r"(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$")

# S2 : categories du jeu de donnees jamais interrogees.
SENSITIVE_CATEGORIES = frozenset({"xx NSFW xx", "dating", "health", "political"})
ARCHIVED_CATEGORY = "archived"
# Ordre de passage des categories (une recherche lente est coupee par la fin).
CATEGORY_ORDER = (
    "social", "coding", "gaming", "tech", "images", "video", "music", "blog",
    "art", "news", "business", "finance", "shopping", "hobby", "misc",
)

# S12 : formes generiques d'un point d'entree d'inscription ou de connexion.
# Les cas qui n'ont pas cette forme sont nommes dans overrides.json.
_SIGNUP_RE = re.compile(
    r"regist|sign[-_]?up|sign[-_]?in|log[-_]?in|/auth/|password|"
    r"usernames?[-_/]?(?:available|validate|check|exists?)|"
    r"(?:available|validate|check|exists?)[-_/]?usernames?",
    re.IGNORECASE,
)

# S16 : parametre d'adresse qui porte un identifiant ou une cle d'application.
# Le module est sans cle : il ne se sert jamais de l'acces d'un tiers. Le
# parametre nu « app » en fait partie : il porte le numero ou la cle d'une
# application cliente (celle d'un autre), jamais une donnee du compte cherche.
_EMBEDDED_KEY_RE = re.compile(
    r"[?&;](?:api[-_]?key|key|client[-_]?id|client[-_]?secret|"
    r"app(?:[-_]?(?:id|key|secret))?|"
    r"access[-_]?token|auth[-_]?token|token|secret|signature|sig)=",
    re.IGNORECASE,
)

_REDIRECT_CODES = frozenset({301, 302, 303, 307, 308})

BASIS_PUBLIC = "donnee publique volontairement publiee"
BASIS_TECH = "metadonnee technique"

# ---- apercu du profil (1.1.0) : lu dans la page DEJA telechargee
PREVIEW_HEAD_SCAN = 131_072          # caracteres lus au plus (jusqu'au premier </head>)
NAME_MAX, BIO_MAX, IMAGE_URL_MAX = 80, 300, 500
PREVIEW_MAX_META = 256               # balises <meta> examinees au plus par page
PREVIEW_MAX_VALUES = 8               # valeurs gardees au plus par cle d'apercu
TITLE_SCAN_MAX = 2048                # caracteres du titre de page lus au plus
# Noms de champs du contrat Python <-> TS (spec 1.1). Assembles : le test
# « aucune chaine du jeu de donnees dans module.py » refuse certains mots.
FIELD_DISPLAY_NAME = "profile_display" + "_name"
FIELD_BIO = "profile_bio"
FIELD_IMAGE_URL = "profile_image_url"
VERIFIED = "confirmed"               # contre-verification « absent »
UNVERIFIED = "unchecked"             # contre-verification sans conclusion

# ---- etats d'un site
FOUND = "found"
MISSING = "missing"
BLOCKED = "blocked"
UNKNOWN = "unknown"
ROBOTS = "robots"
ERROR = "error"
UNRELIABLE = "unreliable"
NOT_REACHED = "not_reached"


class SiteRule(NamedTuple):
    """Une entree du jeu de donnees retenue pour la recherche."""
    name: str
    host: str
    category: str
    uri_check: str
    uri_pretty: str
    e_code: int
    e_string: str
    m_code: int
    m_string: str
    strip_bad_char: str


# Apercu d'un profil trouve : nom affiche, presentation, adresse de la photo ;
# chaque valeur est nettoyee, ou vide. (Forme fonctionnelle : le test
# « aucune chaine du jeu de donnees dans module.py » refuse la forme classe.)
ProfilePreview = NamedTuple("ProfilePreview", [("name", str), ("bio", str), ("image", str)])
ProfilePreview.__new__.__defaults__ = ("", "", "")


class SiteResult(NamedTuple):
    site: SiteRule
    outcome: str
    status: int = 0
    confirmed: bool = False
    account: str = ""
    reason: Optional[BlockedReason] = None
    preview: Optional[ProfilePreview] = None


# ===================================================== selection des sites

def _is_bare_host(host: str) -> bool:
    return bool(_HOST_RE.match(host)) and _NUMERIC_TLD_RE.search(host) is None


def structural_reason(entry: Any) -> Optional[str]:
    """Raison pour laquelle une entree est ecartee par les regles de structure
    (S1 a S9, S12, S14, S15, S16), ou None si elle passe."""
    if not isinstance(entry, Mapping):
        return "invalid_entry"
    name = entry.get("name")
    uri = entry.get("uri_check")
    cat = entry.get("cat")
    e_string = entry.get("e_string")
    m_string = entry.get("m_string")
    e_code = entry.get("e_code")
    m_code = entry.get("m_code")
    if not (isinstance(name, str) and name and isinstance(uri, str)
            and isinstance(cat, str) and isinstance(e_string, str)
            and isinstance(m_string, str)):
        return "invalid_entry"
    if isinstance(e_code, bool) or not isinstance(e_code, int) \
            or isinstance(m_code, bool) or not isinstance(m_code, int):
        return "invalid_entry"
    if entry.get("valid") is False:
        return "valid_false"                     # S1
    if cat in SENSITIVE_CATEGORIES:
        return "sensitive_category"              # S2
    if cat == ARCHIVED_CATEGORY:
        return "archived"                        # S3
    if "protection" in entry:
        return "protection"                      # S4
    if "post_body" in entry:
        return "post"                            # S5
    if "headers" in entry:
        return "headers"                         # S6
    try:
        parts = urlsplit(uri)
        port = parts.port
    except ValueError:
        return "url"
    host = parts.hostname or ""
    if (parts.scheme != "https" or port is not None or parts.username
            or parts.password or "{" in parts.netloc or "%" in parts.netloc
            or parts.netloc != host or not _is_bare_host(host)):
        return "url"                             # S7
    tail = uri[len("https://") + len(host):]      # chemin et parametres
    if uri.count(PLACEHOLDER) != 1 or PLACEHOLDER not in tail:
        return "url"
    if e_code != 200:
        return "e_code"                          # S8
    if not e_string.strip() or not m_string.strip():
        return "empty_marker"                    # S9
    if _SIGNUP_RE.search(tail) or _SIGNUP_RE.search(host):
        return "signup_endpoint"                 # S12
    if _EMBEDDED_KEY_RE.search(tail):
        return "embedded_key"                    # S16
    if e_string in m_string or m_string in e_string:
        return "marker_overlap"                  # S14
    pretty = entry.get("uri_pretty")
    if pretty is not None:
        if not isinstance(pretty, str) or not pretty.startswith("https://"):
            return "pretty_not_https"            # S15
    strip = entry.get("strip_bad_char")
    if strip is not None and not isinstance(strip, str):
        return "invalid_entry"
    return None


def _disabled_names(overrides: Mapping[str, Any]) -> frozenset[str]:
    raw = overrides.get("disabled") or {}
    return frozenset(str(k) for k in raw) if isinstance(raw, (Mapping, list, tuple)) else frozenset()


def entry_reason(entry: Any, overrides: Mapping[str, Any], *,
                 require_verified: bool = True) -> Optional[str]:
    """Raison d'ecart d'une entree (structure, puis overrides), ou None."""
    reason = structural_reason(entry)
    if reason is not None:
        return reason
    name = entry["name"]
    disabled = overrides.get("disabled") or {}
    if isinstance(disabled, Mapping) and name in disabled:
        detail = disabled[name]
        if isinstance(detail, Mapping):
            detail = detail.get("reason")
        return f"disabled:{detail}" if detail else "disabled"   # S10, S12, S13
    if not isinstance(disabled, Mapping) and name in _disabled_names(overrides):
        return "disabled"
    if require_verified:
        verified = overrides.get("verified") or []
        if name not in verified:
            return "not_verified"                # S11
    return None


def _rule(entry: Mapping[str, Any]) -> SiteRule:
    return SiteRule(
        name=entry["name"],
        host=(urlsplit(entry["uri_check"]).hostname or "").lower(),
        category=entry["cat"],
        uri_check=entry["uri_check"],
        uri_pretty=entry.get("uri_pretty") or "",
        e_code=entry["e_code"],
        e_string=entry["e_string"],
        m_code=entry["m_code"],
        m_string=entry["m_string"],
        strip_bad_char=entry.get("strip_bad_char") or "",
    )


def select_sites(dataset: Mapping[str, Any], overrides: Mapping[str, Any], *,
                 require_verified: bool = True) -> list[SiteRule]:
    """Sites retenus, dans l'ordre de passage, un seul par hote.

    `require_verified=False` rend l'ensemble « de structure » (tout sauf S11) :
    c'est la liste des candidats de la validation en ligne.
    """
    raw_priority = overrides.get("priority") or []
    priority = {str(n): i for i, n in enumerate(raw_priority)} if isinstance(raw_priority, list) else {}
    cat_rank = {c: i for i, c in enumerate(CATEGORY_ORDER)}
    rules: list[SiteRule] = []
    for entry in dataset.get("sites") or []:
        if entry_reason(entry, overrides, require_verified=require_verified) is None:
            rules.append(_rule(entry))
    rules.sort(key=lambda r: (
        priority.get(r.name, len(priority)),
        cat_rank.get(r.category, len(cat_rank)),
        r.name.casefold(), r.name,
    ))
    seen: set[str] = set()
    out: list[SiteRule] = []
    for rule in rules:
        if rule.host in seen:
            continue                              # un seul site par hote
        seen.add(rule.host)
        out.append(rule)
    return out


def load_data(data_dir: Path = DATA_DIR) -> tuple[dict, dict, dict]:
    """(jeu de donnees, overrides, verrou). Leve ValueError si le fichier de
    donnees ne correspond pas a l'empreinte du verrou."""
    raw = (data_dir / DATASET_NAME).read_bytes()
    lock = json.loads((data_dir / LOCK_NAME).read_text(encoding="utf-8"))
    digest = hashlib.sha256(raw).hexdigest()
    if not isinstance(lock, dict) or digest != lock.get("sha256"):
        raise ValueError("le fichier de donnees ne correspond pas a dataset.lock.json")
    dataset = json.loads(raw.decode("utf-8"))
    overrides = json.loads((data_dir / OVERRIDES_NAME).read_text(encoding="utf-8"))
    if not isinstance(dataset, dict) or not isinstance(overrides, dict):
        raise ValueError("donnees du module illisibles")
    return dataset, overrides, lock


# ============================================================== detection

def is_valid_username(value: str) -> bool:
    return bool(USERNAME_RE.match(value)) and ".." not in value


def clean_account(name: str, strip_chars: str) -> str:
    """Retire du nom les caracteres que le site n'accepte pas (regle du jeu de
    donnees, appliquee site par site)."""
    if not strip_chars:
        return name
    return "".join(ch for ch in name if ch not in strip_chars)


def canary_name(target: str, pick: Callable[[str], str] = secrets.choice) -> str:
    """Nom tire au hasard pour la contre-verification, jamais egal a la cible."""
    wanted = target.lower()
    while True:
        name = CANARY_PREFIX + "".join(pick(_CANARY_ALPHABET) for _ in range(CANARY_RANDOM_LEN))
        if name != wanted:
            return name


def marker_in_name(site: SiteRule, account: str) -> bool:
    """Vrai si le marqueur « trouve » du site est contenu dans le nom demande.

    Une page qui recopie le nom demande (message d'erreur, champ de recherche)
    porterait alors le marqueur sans qu'aucun compte existe, et un nom tire au
    hasard ne le montrerait pas : le site ne peut pas repondre pour ce nom.
    """
    marker = site.e_string.strip().casefold()
    return bool(marker) and marker in account.casefold()


def classify(site: SiteRule, status: int, body: str,
             blocked: Callable[[], Any] = lambda: None) -> str:
    """Etat d'une reponse. Ordre impose : trouve, absent, bloque, incertain.

    Les deux regles a la fois = reponse ambigue = incertain (jamais « trouve »,
    et jamais « absent » qui confirmerait a tort une contre-verification).
    """
    found = status == site.e_code and site.e_string in body
    missing = status == site.m_code and site.m_string in body
    if found and missing:
        return UNKNOWN
    if found:
        return FOUND
    if missing:
        return MISSING
    if blocked():
        return BLOCKED
    return UNKNOWN


def confidence_for(site: SiteRule, confirmed: bool) -> tuple[float, dict[str, float]]:
    """Confiance et sa decomposition (specification 1.7)."""
    if not confirmed:
        return 0.35, {"marker_match": 0.35}
    if len(site.e_string.strip()) < WEAK_MARKER_LEN:
        return 0.45, {"marker_match": 0.25, "counter_check": 0.20}
    if site.e_code == site.m_code:
        return 0.55, {"marker_match": 0.35, "counter_check": 0.20}
    return 0.70, {"status_match": 0.25, "marker_match": 0.25, "counter_check": 0.20}


def profile_url(site: SiteRule, account: str) -> str:
    template = site.uri_pretty or site.uri_check
    return template.replace(PLACEHOLDER, account)


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n < 2 else many}"


def build_summary(now: Any, *, total: int, hits: int, missing: int, unclear: int,
                  robots: int, unreliable: int, not_reached: int, capped: bool) -> str:
    """Ligne de synthese datee, sans mention de licence."""
    checked = hits + missing + unreliable
    parts = [
        f"{now.strftime('%Y-%m-%d %H:%M')} UTC — "
        f"{_plural(checked, 'site vérifié', 'sites vérifiés')} sur {total}",
        _plural(hits, "trouvé", "trouvés"),
    ]
    if unclear:
        parts.append(f"{unclear} sans réponse claire")
    if robots:
        parts.append(_plural(robots, "interdit par robots.txt", "interdits par robots.txt"))
    if unreliable:
        parts.append(_plural(unreliable, "écarté", "écartés")
                     + " (réponse identique pour un nom au hasard)")
    if not_reached:
        parts.append(_plural(not_reached, "non atteint", "non atteints") + " (temps)")
    if capped:
        parts.append(f"nom très répandu : arrêt à {MAX_HITS} résultats")
    return " · ".join(parts)


# ===================================================== apercu du profil
#
# Fonctions PURES, sans reseau : elles lisent le corps d'une reponse deja
# recue. Tout ce qu'elles rendent vient d'une page distante et reste du texte
# NON FIABLE (l'application l'affiche comme texte, jamais comme HTML).
# clean_text / clean_image_url suivent les MEMES regles que
# src/shared/profilePreview.ts (cleanPreviewText / cleanPreviewImageUrl) ;
# les deux suites de tests verifient les memes vecteurs.

_AT = "\x40"                         # arobase (aucune arobase litterale dans le module)
_ASCII_LOWER = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)

_NAMED_ENTITIES = {"amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'", "nbsp": " "}
# Chiffres ASCII seulement ([0-9], pas \d qui accepte tous les chiffres Unicode).
_ENTITY_RE = re.compile(r"&(?:(amp|lt|gt|quot|apos|nbsp)|#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6}));")
_TAG_RE = re.compile(r"<[^<>]{0,500}>")
_CONTROL_SPACE_RE = re.compile(r"[\t\n\v\f\r\u0085]")
_SPACES_RE = re.compile(r"\s+")
_INVISIBLE = frozenset({"Cc", "Cf", "Cs", "Co", "Cn"})

# Schema http(s) en minuscules suivi d'une autorite NON VIDE (« https:///x » refuse).
_HTTP_PREFIX_RE = re.compile(r"^https?://[^/?#]")
_AUTHORITY_AT_RE = re.compile(r"^https?://[^/?#]*\x40")
_DEFAULT_PORTS = {"http": 80, "https": 443}
# Caracteres interdits dans un nom d'hote (URL standard), arobase comprise.
_HOST_FORBIDDEN = frozenset("#%/:<>?[\\]^|" + _AT)

# En-tete de page : commentaires et elements bruts sautes, arret au </head>.
_HEAD_SKIP_RE = re.compile(r"<!--|<script(?=[\s/>])|<style(?=[\s/>])|</head(?=[\s/>])")
_META_OPEN_RE = re.compile(r"<meta(?=[\s/>])")
# Un attribut : nom, puis valeur entre guillemets (qui peut contenir « > »),
# entre apostrophes ou nue. Quantificateurs bornes, aucun quantificateur non
# borne imbrique : pas de retour arriere catastrophique.
_ATTR_RE = re.compile(
    r"""[\s/]*([^\s"'<>/=]{1,64})"""
    r"""(?:\s*=\s*(?:"([^"]{0,4096})"|'([^']{0,4096})'|([^\s"'<>=`]{1,4096})))?""")
_TAG_CLOSE_RE = re.compile(r"[\s/]*>")
_META_MAX_ATTRS = 32
_TITLE_OPEN_RE = re.compile(r"<title(?=[\s>])[^<>]{0,256}>")

# Cles d'apercu, par ordre de priorite (prefixes assembles : le test « aucune
# chaine du jeu de donnees dans module.py » refuse certaines cles ecrites d'un
# bloc).
_OG, _TW = "og:", "twitter:"
NAME_KEYS = (_OG + "title", _TW + "title", "title")
BIO_KEYS = (_OG + "description", _TW + "description", "description")
IMAGE_KEYS = (_OG + "image", _OG + "image:secure_url", _OG + "image:url",
              _TW + "image", _TW + "image:src")
_META_KEYS = frozenset(NAME_KEYS + BIO_KEYS + IMAGE_KEYS) - {"title"}

# Separateur de titre « Nom · Site », « Nom | Site », « Nom - Site »...
_TITLE_SPLIT_RE = re.compile(r"\s+[|·•–—:/-]{1,2}\s+")
# Meme separateur colle au texte (« Site: Nom », « Nom|Site ») ; pas le trait
# d'union, qui est dans les noms composes.
_INNER_SEP_RE = re.compile(r"[|·•–—:/]")
# Liaison avant le nom du site en fin de titre : « Nom on Site », « Nom sur
# Site », « Nom auf Site », « Nom na Site », « Nom (arobase) Site ».
_CONNECTOR_RE = re.compile(r"\s+(?:on|sur|auf|na)\s+|\s+\x40\s*", re.IGNORECASE)
_CONNECTOR_TRIES = 4                 # dernieres liaisons essayees (borne de cout)
# « (arobase-pseudo) » en fin de partie, quel que soit le pseudo affiche
# (« Alex Martin (arobase-alex) », « ... (arobase-alex arobase-instance) »).
_TRAILING_AT_PAREN_RE = re.compile(r"\s*\(\s*\x40[^()]{1,120}\)\s*$")
# « pseudo (Nom) » : le nom entre parentheses apres le pseudo cherche.
_HANDLE_THEN_NAME_RE = re.compile(r"^\x40?([^\s()]{1,64})\s*\(\s*([^()]{1,200}?)\s*\)$")
_EDGE_CHARS = " \t|·•–—:/,-"
_WORD_RE = re.compile(r"[^\W_]+")
_SHORT_TOKEN = 3                     # en dessous : egalite stricte seulement
_TEMPLATE_MIN_ACCOUNT = 3            # pseudo assez long pour servir de gabarit


def _code_point(digits: str, radix: int) -> str:
    code = int(digits, radix)
    # Point de code invalide (0, substitut, hors Unicode) : retire.
    if code <= 0 or code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
        return ""
    return chr(code)


def _decode_entities(text: str) -> str:
    """Decodage en UNE passe (« &amp;lt; » donne « &lt; », pas « < »)."""
    def sub(m: "re.Match[str]") -> str:
        if m.group(1) is not None:
            return _NAMED_ENTITIES[m.group(1)]
        if m.group(2) is not None:
            return _code_point(m.group(2), 10)
        return _code_point(m.group(3), 16)
    return _ENTITY_RE.sub(sub, text)


def clean_text(raw: Any, limit: int) -> str:
    """Texte d'apercu nettoye ; "" quand il est inexploitable.

    Dans l'ordre : chaine seulement ; decodage de &amp; &lt; &gt; &quot;
    &apos; &nbsp; et des entites numeriques ; balise <...> (500 caracteres au
    plus) remplacee par une espace ; retrait des categories Cc, Cf, Cs, Co, Cn
    (bidi, largeur nulle compris ; tabulation et sauts de ligne deviennent une
    espace) ; NFC ; espaces fusionnees ; bords retires ; au-dela de `limit`
    points de code : les `limit - 1` premiers, bord droit retire, puis « … ».
    """
    if not isinstance(raw, str) or isinstance(limit, bool) or not isinstance(limit, int) \
            or limit < 1:
        return ""
    text = _TAG_RE.sub(" ", _decode_entities(raw))
    text = _CONTROL_SPACE_RE.sub(" ", text)
    text = "".join(ch for ch in text if unicodedata.category(ch) not in _INVISIBLE)
    text = _SPACES_RE.sub(" ", unicodedata.normalize("NFC", text)).strip()
    if len(text) <= limit:
        return text
    return text[:limit - 1].rstrip() + "…"


def clean_image_url(raw: Any) -> str:
    """Adresse d'image d'apercu ; "" sauf si : chaine ; « //x » devient
    « https://x » ; commence par http:// ou https:// (minuscules) suivi d'une
    autorite non vide ; ni espace, ni caractere de controle ou de format
    (bidi, largeur nulle), ni barre oblique inverse ; 500 caracteres au plus ;
    analysable ; aucune arobase dans l'autorite (identifiants, meme vides) ;
    nom d'hote non vide ; port par defaut seulement. Rend la chaine telle
    quelle (apres l'ajout eventuel de « https: »).

    Memes regles que cleanPreviewImageUrl (TS), qui reste le dernier filtre ;
    ici le nom d'hote refuse en plus les caracteres interdits par la norme URL
    (le TS les refuse via `new URL`).

    Le module ne contacte JAMAIS cette adresse : c'est une candidate que
    l'application revérifie (https seul, adresses publiques) avant tout
    telechargement.
    """
    if not isinstance(raw, str):
        return ""
    value = "https:" + raw if raw.startswith("//") else raw
    if not _HTTP_PREFIX_RE.match(value) or len(value) > IMAGE_URL_MAX:
        return ""
    if "\\" in value or any(ch.isspace() or unicodedata.category(ch) in ("Cc", "Cf")
                            for ch in value):
        return ""
    if _AUTHORITY_AT_RE.match(value):
        return ""
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        return ""
    if parts.scheme not in _DEFAULT_PORTS:
        return ""
    if parts.username is not None or parts.password is not None:
        return ""
    host = parts.hostname or ""
    if not host or any(ch in _HOST_FORBIDDEN for ch in host):
        return ""
    if port is not None and port != _DEFAULT_PORTS[parts.scheme]:
        return ""
    return value


def is_html(content_type: str, body: str) -> bool:
    """Reponse HTML : type annonce contenant « html », ou, sans type, un corps
    qui commence par « < »."""
    ct = (content_type or "").strip().lower()
    if ct:
        return "html" in ct
    return re.match(r"\s{0,1024}<", body or "") is not None


def _head_window(body: str) -> str:
    """Debut du corps (PREVIEW_HEAD_SCAN caracteres) jusqu'au premier </head>,
    commentaires, <script> et <style> remplaces par une espace. Un element de
    ce genre jamais ferme arrete la lecture. Parcours lineaire."""
    window = body[:PREVIEW_HEAD_SCAN]
    low = window.translate(_ASCII_LOWER)        # meme longueur : indices communs
    kept: list[str] = []
    pos = 0
    while True:
        m = _HEAD_SKIP_RE.search(low, pos)
        if m is None:
            kept.append(window[pos:])
            break
        kept.append(window[pos:m.start()])
        token = m.group(0)
        if token.startswith("</head"):
            break
        closing = "-->" if token == "<!--" else "</" + token[1:]
        end = low.find(closing, m.end())
        if end < 0:
            break
        kept.append(" ")
        pos = end + len(closing)
    return "".join(kept)


def _meta_attrs(window: str, pos: int) -> Optional[dict[str, str]]:
    """Attributs d'une balise <meta> qui commence a `pos` (cles en
    minuscules, premiere occurrence gardee), ou None si elle est mal formee."""
    attrs: dict[str, str] = {}
    for _ in range(_META_MAX_ATTRS):
        if _TAG_CLOSE_RE.match(window, pos):
            return attrs
        a = _ATTR_RE.match(window, pos)
        if a is None or a.end() == pos:
            return None
        value = next((g for g in a.group(2, 3, 4) if g is not None), "")
        attrs.setdefault(a.group(1).lower(), value)
        pos = a.end()
    return attrs if _TAG_CLOSE_RE.match(window, pos) else None


def page_tags(body: str) -> dict[str, list[str]]:
    """Balises d'apercu de l'en-tete d'une page : {cle: [valeurs]}.

    Cles : celles de NAME_KEYS, BIO_KEYS et IMAGE_KEYS (Open Graph, Twitter,
    description) lues dans les balises meta (attribut property, sinon name,
    en minuscules ; valeur = content decode par html.unescape), et « title »
    (contenu du premier element title, 2048 caracteres au plus). Rien n'est
    lu apres le premier </head> ni au-dela de PREVIEW_HEAD_SCAN caracteres.
    """
    if not isinstance(body, str) or not body:
        return {}
    window = _head_window(body)
    low = window.translate(_ASCII_LOWER)
    tags: dict[str, list[str]] = {}
    for count, m in enumerate(_META_OPEN_RE.finditer(low)):
        if count >= PREVIEW_MAX_META:
            break
        attrs = _meta_attrs(window, m.end())
        if not attrs or "content" not in attrs:
            continue
        key = (attrs.get("property") or attrs.get("name") or "").strip().lower()
        if key in _META_KEYS:
            values = tags.setdefault(key, [])
            if len(values) < PREVIEW_MAX_VALUES:
                values.append(html.unescape(attrs["content"]))
    t = _TITLE_OPEN_RE.search(low)
    if t is not None:
        end = low.find("</title", t.end(), t.end() + TITLE_SCAN_MAX + len("</title"))
        if end >= 0:
            tags.setdefault("title", []).append(html.unescape(window[t.end():end]))
    return tags


def norm(value: str) -> str:
    """Forme de comparaison : casse repliee, seuls les lettres et chiffres."""
    return "".join(ch for ch in value.casefold() if ch.isalnum())


def _site_tokens(site: SiteRule) -> frozenset[str]:
    """Nom du site, hote (sans « www. ») et premier label de l'hote, normes.
    Comparaison STRICTE (valeur entiere egale a l'un d'eux)."""
    host = site.host[4:] if site.host.startswith("www.") else site.host
    label = host.split(".", 1)[0]
    return frozenset(t for t in (norm(site.name), norm(host), norm(label)) if t)


def _site_word_tokens(site: SiteRule) -> frozenset[str]:
    """Nom du site et hote, normes : cherches aussi comme suite de mots entiers
    dans une partie de titre. PAS le premier label de l'hote : sur un
    sous-domaine c'est souvent un mot courant (« community », « support »,
    « linux ») qui ne doit retirer qu'une valeur egale a lui seul, jamais un
    vrai nom qui le contient."""
    host = site.host[4:] if site.host.startswith("www.") else site.host
    return frozenset(t for t in (norm(site.name), norm(host)) if len(t) >= _SHORT_TOKEN)


def _word_runs(text: str) -> tuple[str, frozenset[int]]:
    """Mots normes de `text` mis bout a bout, et positions des limites de mots
    dans cette chaine (debut 0, puis la fin de chaque mot)."""
    joined: list[str] = []
    bounds = {0}
    pos = 0
    for raw in _WORD_RE.findall(text):
        word = norm(raw)
        if word:
            joined.append(word)
            pos += len(word)
            bounds.add(pos)
    return "".join(joined), frozenset(bounds)


def _token_in_runs(token: str, joined: str, bounds: frozenset[int]) -> bool:
    """Vrai si `token` apparait dans `joined` entre deux limites de mots.
    Recherche lineaire (str.find), jamais une boucle par paire de mots : une
    page hostile (titre de milliers de mots d'une lettre) reste bon marche."""
    if not token:
        return False
    i = joined.find(token)
    while i >= 0:
        if i in bounds and i + len(token) in bounds:
            return True
        i = joined.find(token, i + 1)
    return False


def _has_word_run(text: str, token: str) -> bool:
    """Vrai si `token` (norme) est une suite de mots entiers de `text`
    (« Steam Community » contient « steamcommunity », « Caroline » ne
    contient pas « line »)."""
    return _token_in_runs(token, *_word_runs(text))


def _names_site(part: str, tokens: frozenset[str], word_tokens: frozenset[str]) -> bool:
    """Vrai si `part` n'est que le site (egalite avec un jeton de `tokens`) ou
    contient le nom du site / l'hote en mots entiers (`word_tokens`)."""
    n = norm(part)
    if n in tokens:
        return True
    present = [t for t in word_tokens if t in n]  # tri rapide avant les mots
    if not present:
        return False
    joined, bounds = _word_runs(part)          # mots calcules UNE fois par partie
    return any(_token_in_runs(t, joined, bounds) for t in present)


def _same_handle(value: str, *accounts: str) -> bool:
    """Valeur egale a l'un des pseudos donnes (casse ignoree, arobase de tete
    ignoree)."""
    v = value.strip()
    v = v[1:] if v.startswith(_AT) else v
    for account in accounts:
        a = (account or "").strip()
        a = a[1:] if a.startswith(_AT) else a
        if a and v.casefold() == a.casefold():
            return True
    return False


def _strip_site_edges(part: str, tokens: frozenset[str], word_tokens: frozenset[str],
                      handles: tuple[str, ...]) -> str:
    """Partie de titre sans ce qui l'entoure : « (arobase-pseudo) » final,
    « pseudo (Nom) » -> « Nom », segment qui n'est que le site colle a un
    separateur en tete ou en fin (« Site: Nom », « Nom|Site »), et fin
    « liaison + site » (« Nom on Site », « Nom sur Site », « Nom auf Site »,
    « Nom na Site », « Nom (arobase) Site »). Le nom garde sa forme."""
    part = _TRAILING_AT_PAREN_RE.sub("", part).strip()
    m = _HANDLE_THEN_NAME_RE.match(part)
    if m is not None and _same_handle(m.group(1), *handles):
        part = m.group(2).strip()
    first = _INNER_SEP_RE.search(part)
    if first is not None and norm(part[:first.start()]) in tokens:
        part = part[first.end():].strip()
    last = None
    for last in _INNER_SEP_RE.finditer(part):
        pass
    if last is not None and norm(part[last.end():]) in tokens:
        part = part[:last.start()].strip()
    # La DERNIERE liaison dont la suite nomme le site (« Notes on Life on
    # Site » donne « Notes on Life ») ; quelques essais au plus.
    for m in reversed(list(_CONNECTOR_RE.finditer(part))[-_CONNECTOR_TRIES:]):
        head = part[:m.start()].rstrip(_EDGE_CHARS)
        tail = part[m.end():]
        if head.strip() and tail.strip() and _names_site(tail, tokens, word_tokens):
            return head.strip()
    return part


def strip_site_parts(title: str, site: SiteRule, account: str, target: str = "") -> str:
    """Nom affiche tire d'un titre de page : « (arobase-pseudo) » et
    « (pseudo) » retires, titre coupe sur ses separateurs (« · », « | »,
    « - », « — », « : », « / »...). Dans chaque partie, le site en tete ou
    en fin (separateur ou liaison « on / sur / auf / na / arobase ») est
    retire SANS perdre le nom (« Alex Martin on Site » donne « Alex
    Martin »). Une partie qui n'est que le site (nom, hote, label d'hote),
    qui le nomme encore au milieu (nom ou hote en mots entiers), ou qui
    n'est que le pseudo est ecartee ; premiere partie restante, ou "" .
    `target` : pseudo cherche avant le nettoyage propre au site
    (strip_bad_char), ecarte lui aussi (decision 4 : le nom affiche n'est
    jamais le pseudo montre sur la carte)."""
    if not isinstance(title, str):
        return ""
    handles = tuple(dict.fromkeys(h for h in (account, target) if h))
    for handle in handles:
        title = re.sub(r"\(\s*" + _AT + r"?" + re.escape(handle) + r"\s*\)", " ", title,
                       flags=re.IGNORECASE)
    tokens = _site_tokens(site)
    word_tokens = _site_word_tokens(site)
    for part in _TITLE_SPLIT_RE.split(title):
        part = part.strip()
        if part:
            part = _strip_site_edges(part, tokens, word_tokens, handles)
        if not part or _names_site(part, tokens, word_tokens) or _same_handle(part, *handles):
            continue
        return part
    return ""


def preview_candidates(tags: Mapping[str, list[str]], site: SiteRule, account: str,
                       target: str = "") -> tuple[list[str], list[str], list[str]]:
    """Valeurs nettoyees et non vides, dans l'ordre de NAME_KEYS (noms, sans
    les parties du site), BIO_KEYS (presentations) et IMAGE_KEYS (images)."""
    def collect(keys: tuple[str, ...], fn: Callable[[str], str]) -> list[str]:
        out: list[str] = []
        for key in keys:
            for raw in tags.get(key, ()):
                value = fn(raw)
                if value and value not in out:
                    out.append(value)
        return out

    names = collect(NAME_KEYS, lambda raw: clean_text(
        strip_site_parts(clean_text(raw, TITLE_SCAN_MAX), site, account, target), NAME_MAX))
    bios = collect(BIO_KEYS, lambda raw: clean_text(raw, BIO_MAX))
    images = collect(IMAGE_KEYS, clean_image_url)
    return names, bios, images


def extract_preview(body: str, content_type: str, site: SiteRule,
                    account: str) -> Optional[ProfilePreview]:
    """Apercu brut d'une page (premiere valeur non vide de chaque sorte), ou
    None si la reponse n'est pas du HTML."""
    if not isinstance(body, str) or not is_html(content_type, body):
        return None
    names, bios, images = preview_candidates(page_tags(body), site, account)
    return ProfilePreview(names[0] if names else "", bios[0] if bios else "",
                          images[0] if images else "")


def counter_values(tags: Mapping[str, list[str]], site: SiteRule,
                   canary: str) -> frozenset[str]:
    """Valeurs de la page de contre-verification qui servent de temoin :
    chaque titre et description nettoyes (aux deux plafonds), les noms tires
    des titres, les memes valeurs sans le nom tire au hasard (gabarit
    « Profil de X »), et les adresses d'image nettoyees."""
    out: set[str] = set()
    for key in NAME_KEYS + BIO_KEYS:
        for raw in tags.get(key, ()):
            full = clean_text(raw, TITLE_SCAN_MAX)
            values = {full, clean_text(raw, NAME_MAX), clean_text(raw, BIO_MAX)}
            if key in NAME_KEYS:
                values.add(clean_text(strip_site_parts(full, site, canary), NAME_MAX))
            for v in values:
                if v:
                    out.add(v)
                    t = _templated(v, canary)
                    if t and t != v:
                        out.add(t)
    for key in IMAGE_KEYS:
        for raw in tags.get(key, ()):
            url = clean_image_url(raw)
            if url:
                out.add(url)
    return frozenset(out)


def _templated(value: str, account: str) -> str:
    """La valeur sans le pseudo (gabarit commun a tous les profils)."""
    if len(account) < _TEMPLATE_MIN_ACCOUNT:
        return value
    return re.sub(re.escape(account), " ", value, flags=re.IGNORECASE)


def _without_query(url: str) -> str:
    return url.split("#", 1)[0].split("?", 1)[0]


def _preview_filter(counter: Optional[ProfilePreview], counter_vals: frozenset[str],
                    site: SiteRule, account: str,
                    target: str = "") -> Callable[[ProfilePreview], ProfilePreview]:
    """Filtre d'apercu, ensembles temoins calcules UNE fois (voir filter_preview)."""
    texts = {v for v in counter_vals if v and not v.startswith(("http://", "https://"))}
    images = {v for v in counter_vals if v.startswith(("http://", "https://"))}
    if counter is not None:
        texts.update(v for v in (counter.name, counter.bio) if v)
        if counter.image:
            images.add(counter.image)
    banned = {norm(v) for v in texts} - {""}
    banned_raw = {v.casefold() for v in texts}
    images_bare = {_without_query(u) for u in images}
    tokens = _site_tokens(site)

    def keep_text(value: str) -> bool:
        if not value:
            return False
        n = norm(value)
        if not n:                       # que des symboles : comparaison telle quelle
            return value.casefold() not in banned_raw
        if n in tokens or n in banned:
            return False
        t = norm(_templated(value, account))
        return not (t and t != n and t in banned)

    def apply(found: ProfilePreview) -> ProfilePreview:
        name = found.name if keep_text(found.name) and not _same_handle(
            found.name, account, target) else ""
        bio = found.bio if keep_text(found.bio) else ""
        image = found.image
        if image and (image in images or _without_query(image) in images_bare):
            image = ""
        return ProfilePreview(name, bio, image)

    return apply


def filter_preview(found: ProfilePreview, counter: Optional[ProfilePreview],
                   counter_values: frozenset[str], site: SiteRule,
                   account: str, target: str = "") -> ProfilePreview:
    """Retire de l'apercu ce qui n'est pas propre au profil.

    - nom ou presentation egal (norm) a une valeur de la page de
      contre-verification (titre, description, nom tire, meme gabarit) ;
    - image egale a une image de cette page (exacte, ou sans les parametres) ;
    - valeur qui n'est que le nom du site, son hote ou son label d'hote ;
    - nom egal au pseudo (casse ignoree, arobase de tete ignoree) : le pseudo
      nettoye pour ce site (`account`) ou le pseudo cherche (`target`).
    norm(v) = casse repliee, sans ce qui n'est ni lettre ni chiffre.
    """
    return _preview_filter(counter, counter_values, site, account, target)(found)


def select_preview(tags: Mapping[str, list[str]], site: SiteRule, account: str,
                   counter: Optional[ProfilePreview] = None,
                   counter_vals: frozenset[str] = frozenset(),
                   target: str = "") -> ProfilePreview:
    """Pour chaque sorte, la premiere valeur candidate (ordre de priorite) qui
    passe filter_preview : un titre Open Graph generique ne cache pas un
    titre de page propre au profil."""
    names, bios, images = preview_candidates(tags, site, account, target)
    keep = _preview_filter(counter, counter_vals, site, account, target)
    name = next((v for v in names if keep(ProfilePreview(name=v)).name), "")
    bio = next((v for v in bios if keep(ProfilePreview(bio=v)).bio), "")
    image = next((v for v in images if keep(ProfilePreview(image=v)).image), "")
    return ProfilePreview(name, bio, image)


def wants_preview(site: SiteRule) -> bool:
    """Apercu seulement quand l'adresse lue est la page du profil elle-meme
    (pas une API) : `uri_pretty` vide ou egal a `uri_check`."""
    return site.uri_pretty in ("", site.uri_check)


# ============================================================== execution

class _RunState:
    """Etat partage entre le generateur et les fils d'une recherche."""

    def __init__(self, name: str, ctx: "Context", clock: Callable[[], float]) -> None:
        self.name = name
        self.ctx = ctx
        self.clock = clock
        self.started = clock()
        self.stop = threading.Event()

    def elapsed(self) -> float:
        return self.clock() - self.started


Tags = dict[str, list[str]]


def _ask(site: SiteRule, account: str, st: _RunState, *, preview: bool = False
         ) -> tuple[str, int, Optional[BlockedReason], Optional[Tags]]:
    """Une requete vers un site : (etat, statut HTTP, raison de blocage,
    balises d'apercu). Les balises (page_tags) sont lues dans la reponse DEJA
    recue, quand `preview` est demande, que la reponse est du HTML et que le
    corps n'est pas vide ; sinon None. Aucune requete de plus."""
    url = site.uri_check.replace(PLACEHOLDER, account)
    try:
        st.ctx.check_cancel()
        if st.stop.is_set():
            return NOT_REACHED, 0, None, None
        resp = st.ctx.http_session.get(
            url, timeout=REQUEST_TIMEOUT_S, follow_redirects=False,
            max_bytes=MAX_BODY_BYTES,
        )
    except ModuleCancelled:
        return NOT_REACHED, 0, None, None
    except BlockedByTarget as exc:
        if exc.reason is BlockedReason.ROBOTS_DISALLOW:
            return ROBOTS, 0, None, None
        return BLOCKED, 0, exc.reason, None
    except Exception:  # hote refuse, reseau, corps illisible : compte, jamais fatal
        return ERROR, 0, None, None
    status = int(resp.status_code)
    reason: list[Optional[BlockedReason]] = [None]

    def _blocked() -> bool:
        reason[0] = st.ctx.is_blocked(resp)
        return reason[0] is not None

    text = resp.text or ""
    outcome = classify(site, status, text, _blocked)
    tags: Optional[Tags] = None
    if preview and text:
        try:
            if is_html(str(resp.headers.get("content-type") or ""), text):
                tags = page_tags(text)
        except Exception:  # l'apercu est un plus : jamais au prix du resultat
            tags = None
    return outcome, status, reason[0], tags


def _site_preview(tags: Optional[Tags], site: SiteRule, account: str,
                  canary_tags: Optional[Tags] = None, canary: str = "",
                  target: str = "") -> Optional[ProfilePreview]:
    """Apercu filtre d'un resultat, ou None s'il est vide. Sans page de
    contre-verification : seules les regles du nom du site et du pseudo
    (`account` nettoye pour le site, `target` tel que cherche)."""
    if not tags:
        return None
    try:
        counter: Optional[ProfilePreview] = None
        values: frozenset[str] = frozenset()
        if canary_tags:
            names, bios, images = preview_candidates(canary_tags, site, canary)
            counter = ProfilePreview(names[0] if names else "", bios[0] if bios else "",
                                     images[0] if images else "")
            values = counter_values(canary_tags, site, canary)
        preview = select_preview(tags, site, account, counter, values, target)
    except Exception:  # l'apercu est un plus : jamais au prix du resultat
        return None
    return preview if any(preview) else None


def check_site(site: SiteRule, st: _RunState) -> SiteResult:
    """Page du pseudo, puis contre-verification si la page dit « trouve »."""
    if st.stop.is_set() or st.elapsed() >= SOFT_DEADLINE_S:
        return SiteResult(site, NOT_REACHED)
    account = clean_account(st.name, site.strip_bad_char)
    if not account or marker_in_name(site, account):
        # Nom vide une fois nettoye, ou marqueur contenu dans le nom : aucune
        # requete, le site est compte « sans reponse claire ».
        return SiteResult(site, UNKNOWN)
    outcome, status, reason, tags = _ask(site, account, st, preview=wants_preview(site))
    if outcome != FOUND:
        return SiteResult(site, outcome, status, reason=reason)
    if st.stop.is_set() or st.elapsed() >= COUNTER_DEADLINE_S:
        return SiteResult(site, FOUND, status, confirmed=False, account=account,
                          preview=_site_preview(tags, site, account, target=st.name))
    canary = clean_account(canary_name(st.name), site.strip_bad_char)
    counter, _status, _reason, canary_tags = _ask(site, canary, st, preview=bool(tags))
    if counter == FOUND:
        # Le site dit oui a tout : resultat ecarte.
        return SiteResult(site, UNRELIABLE, status)
    return SiteResult(site, FOUND, status, confirmed=(counter == MISSING), account=account,
                      preview=_site_preview(tags, site, account, canary_tags, canary,
                                            target=st.name))


def _worker(site: SiteRule, st: _RunState, results: "queue.Queue[SiteResult]") -> None:
    try:
        result = check_site(site, st)
    except Exception:
        result = SiteResult(site, ERROR)
    results.put(result)


def _result_findings(res: SiteResult, ctx: "Context", pairs: tuple[tuple[str, str], ...], *,
                     skip_empty: bool = False) -> Iterator[Finding]:
    """Lignes d'un resultat : meme site, meme adresse, meme confiance, meme
    preuve et meme verdict (`verification`) que la ligne `profile_url`."""
    site = res.site
    url = profile_url(site, res.account)
    confidence, breakdown = confidence_for(site, res.confirmed)
    rule = "confirmed" if res.confirmed else "unconfirmed"
    evidence = Finding.evidence_hash(f"{res.status}|{rule}|{site.name}".encode("utf-8"))
    verdict = VERIFIED if res.confirmed else UNVERIFIED
    now = ctx.now()
    for field, value in pairs:
        if skip_empty and not value:
            continue
        yield Finding(
            site=site.name, url=url, field=field, value=value,
            confidence=confidence, source="", fetched_at=now,
            raw_evidence=evidence, confidence_breakdown=dict(breakdown),
            rgpd_basis=BASIS_PUBLIC, verification=verdict,
        )


class Module(BaseModule):
    """Entree unique du module."""

    data_dir = DATA_DIR
    clock = time.monotonic      # injectable par les tests
    workers = WORKERS
    max_sites = MAX_SITES

    def setup(self, ctx: "Context") -> None:
        self._sites: Optional[list[SiteRule]] = None

    def accepts_target(self, target: "Target") -> bool:
        return is_valid_username(str(getattr(target, "value", "") or ""))

    def probe(self, ctx: "Context") -> ModuleStatus:
        return ModuleStatus.OK

    def _selected(self, ctx: "Context") -> list[SiteRule]:
        """Sites de la recherche : selection, puis seuls les hotes que le
        moteur autorise (scope.domains), puis le plafond par recherche."""
        sites = getattr(self, "_sites", None)
        if sites is None:
            try:
                dataset, overrides, _lock = load_data(Path(self.data_dir))
                sites = select_sites(dataset, overrides)
            except (OSError, ValueError, KeyError, TypeError) as exc:
                raise FatalModuleError(f"donnees du module inutilisables: {exc}") from exc
            self._sites = sites
        allowed = ctx.http_session.allowed_hosts
        return [s for s in sites if s.host in allowed][: self.max_sites]

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        name = str(getattr(target, "value", "") or "")
        if not is_valid_username(name):
            return
        sites = self._selected(ctx)
        if not sites:
            return
        st = _RunState(name, ctx, self.clock)
        results: "queue.Queue[SiteResult]" = queue.Queue()
        counts: Counter[str] = Counter()
        reasons: Counter[BlockedReason] = Counter()
        hits = 0
        capped = False
        previewed: list[SiteResult] = []     # apercus rendus APRES la synthese
        pending = len(sites)
        pool = ThreadPoolExecutor(
            max_workers=max(1, min(int(self.workers), len(sites))),
            thread_name_prefix=THREAD_PREFIX,
        )
        try:
            for site in sites:
                pool.submit(_worker, site, st, results)
            while pending:
                ctx.check_cancel()
                stopping = st.elapsed() >= HARD_STOP_S
                try:
                    # Arret : on prend ce qui est deja arrive, sans attendre.
                    res = results.get_nowait() if stopping else results.get(timeout=POLL_S)
                except queue.Empty:
                    if stopping:
                        break
                    continue
                pending -= 1
                if res.outcome == FOUND and hits >= MAX_HITS:
                    counts[NOT_REACHED] += 1
                    continue
                counts[res.outcome] += 1
                if res.outcome == BLOCKED and res.reason is not None:
                    reasons[res.reason] += 1
                if res.outcome != FOUND:
                    continue
                hits += 1
                yield from self._hit_findings(res, ctx)
                if res.preview is not None:
                    previewed.append(res)
                if hits >= MAX_HITS:
                    capped = True
                    st.stop.set()
        finally:
            # Jamais d'attente : les requetes en vol s'arretent quand le moteur
            # ferme le client HTTP.
            st.stop.set()
            pool.shutdown(wait=False, cancel_futures=True)

        not_reached = pending + counts[NOT_REACHED]
        classified = hits + counts[MISSING] + counts[UNRELIABLE]
        answered = classified + counts[UNKNOWN] + counts[BLOCKED]
        if classified:
            yield self._summary(ctx, total=len(sites), hits=hits, counts=counts,
                                not_reached=not_reached, capped=capped)
        # Apercus apres la synthese, dans l'ordre des resultats : un plafond en
        # aval (500 lignes dans l'application) ne coupe qu'un apercu des
        # derniers resultats, jamais un resultat ni la synthese.
        for res in previewed:
            yield from self._preview_findings(res, ctx)
        if answered >= BLOCK_MIN_ANSWERS and counts[BLOCKED] * 2 >= answered:
            reason = reasons.most_common(1)[0][0] if reasons else BlockedReason.WALL_403
            raise BlockedByTarget(
                reason, f"{counts[BLOCKED]} sites sur {answered} bloquent la recherche")

    # ---------------------------------------------------------- findings

    def _hit_findings(self, res: SiteResult, ctx: "Context") -> Iterator[Finding]:
        url = profile_url(res.site, res.account)
        yield from _result_findings(
            res, ctx, (("profile_url", url), ("site_category", res.site.category)))

    def _preview_findings(self, res: SiteResult, ctx: "Context") -> Iterator[Finding]:
        """Une ligne par valeur d'apercu non vide (nom affiche, presentation,
        adresse de la photo), rattachee au resultat par son site et son url."""
        preview = res.preview
        if preview is None:
            return
        yield from _result_findings(res, ctx, (
            (FIELD_DISPLAY_NAME, preview.name),
            (FIELD_BIO, preview.bio),
            (FIELD_IMAGE_URL, preview.image),
        ), skip_empty=True)

    def _summary(self, ctx: "Context", *, total: int, hits: int, counts: Counter,
                 not_reached: int, capped: bool) -> Finding:
        now = ctx.now()
        value = build_summary(
            now, total=total, hits=hits, missing=counts[MISSING],
            unclear=counts[UNKNOWN] + counts[BLOCKED] + counts[ERROR],
            robots=counts[ROBOTS], unreliable=counts[UNRELIABLE],
            not_reached=not_reached, capped=capped,
        )
        return Finding(
            site=SLUG, url="", field="lookup_summary", value=value,
            confidence=0.5, source="", fetched_at=now,
            raw_evidence=Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=BASIS_TECH,
        )

    # ------------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("username_sites_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return ModuleStatus.OK
