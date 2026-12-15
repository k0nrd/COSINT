"""Recherche par nom (candidats) — module optionnel du Market (kind meta).

Un nom n'est pas un identifiant. Ce module interroge quelques sources
d'interet public et rend, pour chacune, des CANDIDATS : des fiches qui portent
ce nom, homonymes tant que l'enqueteur ne les a pas verifiees autrement.

Sources (GET uniquement, sans cle, une requete de recherche chacune) :

- Recherche d'entreprises (Etat francais) : dirigeants de societes ;
- OpenAlex : fichier d'auteurs de publications ;
- theses.fr : personnes liees a une these ;
- IdRef, Library of Congress, GND (lobid), data.bnf.fr : fichiers d'autorite ;
- Bluesky : profils publies par leurs titulaires.

Ce que le module remonte : UNE ligne ``person_candidate`` par candidat (nom
tel que la source l'ecrit, contexte, nature de la source, puis la source et
le numero de la fiche) et une ligne datee ``lookup_summary``. Rien d'autre :
aucun champ qui creerait une fiche liee a la personne (voir README, « Champs
jamais emis »).

Le texte d'une ligne est UNIQUE par fiche : deux homonymes d'un meme fichier
(« Martin, Jean », deux numeros) donnent deux textes differents. Le tableau
range les resultats par leur texte : deux textes egaux n'y feraient qu'une
seule ligne, et les autres homonymes disparaitraient sans rien dire.

Jamais lus ni remontes : dates et annees de naissance, nationalite, genre,
famille, lieux de naissance ou de deces, photos, biographies, adresses. Un
entrepreneur individuel n'est jamais un candidat. Les demandes d'opposition
des sources sont respectees : compte Bluesky portant une etiquette systeme,
fiche que le robots.txt de theses.fr ou d'IdRef designe.

Regles SDK : reseau uniquement via ctx.http_session, quota teste AVANT
ctx.is_blocked(), aucune nouvelle tentative. Quatre requetes au plus en
meme temps (ThreadPoolExecutor ferme avant la fin de run()), chaque candidat
est rendu des qu'il existe. La seule attente du module est celle du delai
demande par le robots.txt de trois sources (voir ``CRAWL_DELAY_S``).
"""
from __future__ import annotations

import json
import queue
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Callable, Iterator, Mapping, Optional

from core.sdk import (
    BaseModule,
    BlockedByTarget,
    BlockedReason,
    Finding,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

SLUG = "person_name_search"

# Valeur passee par ``cosint module probe`` : acceptee par run() comme un nom
# d'un seul mot, sans ligne de synthese (la sonde « miss » exige zero resultat)
# et sans attente finale. accepts_target() la refuse : le moteur ne l'envoie
# donc jamais sur le reseau.
PROBE_SENTINEL = "cosint_probe"

# ------------------------------------------------------------------ sources

SRC_COMPANY = "company"
SRC_OPENALEX = "openalex"
SRC_THESES = "theses"
SRC_IDREF = "idref"
SRC_LOC = "loc"
SRC_GND = "gnd"
SRC_BNF = "bnf"
SRC_BLUESKY = "bluesky"

HOSTS: Mapping[str, str] = {
    SRC_COMPANY: "recherche-entreprises.api.gouv.fr",
    SRC_OPENALEX: "api.openalex.org",
    SRC_THESES: "theses.fr",
    SRC_IDREF: "www.idref.fr",
    SRC_LOC: "id.loc.gov",
    SRC_GND: "lobid.org",
    SRC_BNF: "data.bnf.fr",
    SRC_BLUESKY: "public.api.bsky.app",
}
# Nom de la source : champ ``site`` du resultat et ligne de synthese.
LABELS: Mapping[str, str] = {
    SRC_COMPANY: "Annuaire des entreprises",
    SRC_OPENALEX: "OpenAlex",
    SRC_THESES: "theses.fr",
    SRC_IDREF: "IdRef",
    SRC_LOC: "Library of Congress",
    SRC_GND: "GND (lobid)",
    SRC_BNF: "data.bnf.fr",
    SRC_BLUESKY: "Bluesky",
}
KIND_REGISTER = "registre des sociétés"
KIND_AUTHORS = "fichier d’auteurs"
KIND_THESES = "fichier des thèses"
KIND_AUTHORITY = "fichier d’autorité"
KIND_PROFILE = "profil publié par son titulaire"
# Nom court de la source devant le numero de la fiche, en fin de ligne :
# « ... · fichier d’autorité (IdRef 00000003X) ». Un libelle par source : avec
# le numero, il rend la ligne unique meme quand le nom et le contexte sont
# identiques. Les profils n'en ont pas : leur contexte porte deja le compte.
REF_LABELS: Mapping[str, str] = {
    SRC_COMPANY: "SIREN",
    SRC_OPENALEX: "OpenAlex",
    SRC_THESES: "theses.fr",
    SRC_IDREF: "IdRef",
    SRC_LOC: "Library of Congress",
    SRC_GND: "GND",
    SRC_BNF: "data.bnf.fr",
}
# Sources dont la fiche est publiee par la personne elle-meme (confiance 0,25).
PROFILE_SOURCES = frozenset({SRC_BLUESKY})
# Ordre de lancement : les sources a deux requetes d'abord (elles attendent
# 5 s entre les deux).
ORDER = (SRC_THESES, SRC_IDREF, SRC_COMPANY, SRC_OPENALEX, SRC_LOC, SRC_GND,
         SRC_BNF, SRC_BLUESKY)

COMPANY_URL = "https://recherche-entreprises.api.gouv.fr/search"
COMPANY_PAGE = "https://annuaire-entreprises.data.gouv.fr/entreprise/{siren}"
OPENALEX_URL = "https://api.openalex.org/authors"
THESES_ROBOTS_URL = "https://theses.fr/robots.txt"
THESES_URL = "https://theses.fr/api/v1/personnes/recherche/"
THESES_PAGE = "https://theses.fr/{ident}"
IDREF_ROBOTS_URL = "https://www.idref.fr/robots.txt"
IDREF_URL = "https://www.idref.fr/Sru/Solr"
IDREF_PAGE = "https://www.idref.fr/{ident}"
LOC_URL = "https://id.loc.gov/authorities/names/suggest2"
LOC_PAGE = "https://id.loc.gov/authorities/names/{ident}"
GND_URL = "https://lobid.org/gnd/search"
GND_PAGE = "https://lobid.org/gnd/{ident}"
BNF_URL = "https://data.bnf.fr/sparql"
BNF_PAGE = "https://data.bnf.fr/ark:/12148/{ident}"
BLUESKY_URL = "https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors"
BLUESKY_PAGE = "https://bsky.app/profile/{handle}"

# ------------------------------------------------------------------ limites

MAX_WORKERS = 4
REQUEST_TIMEOUT_S = 8.0
# Aucune nouvelle requete au-dela ; arret de l'attente au-dela (budget : 45 s).
SOFT_DEADLINE_S = 36.0
HARD_STOP_S = 41.0
# L'attente finale (Crawl-delay) ne pousse jamais la recherche au-dela.
FINAL_LIMIT_S = 44.0
POLL_S = 0.2
# Delai demande par le robots.txt de la source entre deux requetes. Le module
# ne rend pas la main avant qu'il soit ecoule depuis sa derniere requete :
# deux recherches lancees a la suite le respectent donc aussi.
CRAWL_DELAY_S: Mapping[str, float] = {
    "theses.fr": 5.0,
    "www.idref.fr": 5.0,
    "id.loc.gov": 3.0,
}

MAX_PER_SOURCE = 5
MAX_PER_RUN = 30
# Au-dela, la source ne donne aucun candidat : seulement son nombre.
TOO_MANY = 25
# Au-dela, la confiance tombe a 0,15.
FEW_MATCHES = 5
CONF_RECORD = 0.35
CONF_PROFILE = 0.25
CONF_MANY = 0.15

MIN_NAME_LEN = 4
MAX_NAME_LEN = 80
MIN_WORDS = 2
MAX_WORDS = 5
MAX_ROWS_READ = 60
MAX_VALUE_LEN = 300
MAX_SUMMARY_LEN = 900
# Compte Bluesky : au-dela, la ligne (nom + compte) ne tiendrait plus entiere
# dans MAX_VALUE_LEN et deux comptes pourraient se confondre : compte ecarte.
MAX_HANDLE_LEN = 120
BODY_CAP = 1024 * 1024
ROBOTS_CAP = 512 * 1024
# Lignes demandees aux sources qui annoncent leur total.
PAGE_ROWS = "10"
# Sources sans total : une ligne de plus que le plafond suffit a le constater.
PROBE_ROWS = str(TOO_MANY + 1)
# Reseau social (Bluesky) : la recherche est floue, le decompte se fait sur
# les noms qui correspondent vraiment.
PROFILE_ROWS = "40"

_BASIS = "donnee publique volontairement publiee"
_BASIS_TECH = "metadonnee technique"

_NNBSP = " "
_APOSTROPHES = "’ʼ‘`´"
_HYPHENS = "‐‑"
# Un mot : lettres, avec trait d'union ou apostrophe a l'interieur.
_WORD_RE = re.compile(r"^[^\W\d_]+(?:['\-][^\W\d_]+)*\Z")
# Un point suivi d'une lettre : pseudo, adresse ou nom de domaine.
_DOT_LETTER_RE = re.compile(r"\.[^\W\d_]")
_DIGITS_RUN_RE = re.compile(r"[0-9]+")
_PAREN_RE = re.compile(r"\(([^()]*)\)")
_DATED_PAREN_RE = re.compile(r"\([^()]*[0-9][^()]*\)")
# Separateurs de la ligne rendue (« Nom — contexte · nature ») : retires des
# noms, pour qu'un nom d'ecran ne puisse pas se fabriquer un faux contexte.
_LINE_SEPARATORS = str.maketrans({"—": " ", "–": " ", "―": " ", "·": " ", "•": " "})

_SIREN_RE = re.compile(r"^[0-9]{9}\Z")
_OPENALEX_ID_RE = re.compile(r"^https://openalex\.org/(A[0-9]{1,14})\Z")
_ABES_ID_RE = re.compile(r"^[0-9]{8}[0-9X]\Z")
_LOC_URI_RE = re.compile(r"^https?://id\.loc\.gov/authorities/names/(n[a-z]{0,2}[0-9]{4,12})\Z")
_GND_ID_RE = re.compile(r"^[0-9][0-9X\-]{1,11}\Z")
_BNF_URI_RE = re.compile(r"^https?://data\.bnf\.fr/ark:/12148/(cb[0-9a-z]{6,14})(?:#about)?\Z")
_BSKY_HANDLE_RE = re.compile(
    r"^(?=.{4,253}\Z)(?:[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\Z")
_COUNTRY_RE = re.compile(r"^[A-Z]{2}\Z")


# --------------------------------------------------------------------- nom


def _clean(raw: object, limit: int = 200) -> str:
    """Chaine sans caractere de controle, espaces reduits, longueur bornee."""
    if not isinstance(raw, str):
        return ""
    text = "".join(" " if unicodedata.category(c).startswith("C") else c for c in raw)
    return " ".join(text.split())[:limit].strip()


def fold(raw: str) -> str:
    """Texte compare sans casse ni accent ; trait d'union et apostrophe = espace."""
    decomposed = unicodedata.normalize("NFKD", raw)
    kept = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join("".join(c if c.isalnum() else " " for c in kept.casefold()).split())


def _natural(word: str) -> str:
    """« DUPONT » -> « Dupont » (les autres ecritures sont gardees telles quelles)."""
    if len(word) > 1 and word.isupper():
        return "".join(p.capitalize() if p.isalpha() else p
                       for p in re.split(r"(['\-])", word))
    return word


@dataclass(frozen=True)
class NameQuery:
    """Nom valide : mots envoyes, decoupage, mots exiges chez un candidat."""

    family: str
    given: str
    full: str
    tokens: frozenset[str]
    initials: tuple[str, ...] = ()
    probe: bool = False

    def matches(self, name: object) -> bool:
        """Vrai si CHAQUE mot saisi figure dans le nom du candidat."""
        if not isinstance(name, str):
            return False
        have = set(fold(name).split())
        if not self.tokens <= have:
            return False
        return all(any(tok.startswith(i) for tok in have) for i in self.initials)

    def exact(self, name: str) -> bool:
        return set(fold(name).split()) == set(self.tokens)


def _probe_query() -> NameQuery:
    return NameQuery(family=PROBE_SENTINEL, given="", full=PROBE_SENTINEL,
                     tokens=frozenset(fold(PROBE_SENTINEL).split()), probe=True)


def parse_name(value: object) -> Optional[NameQuery]:
    """Valeur brute -> NameQuery, ou None si ce n'est pas un nom de personne.

    Accepte : 2 a 5 mots de lettres (trait d'union, apostrophe), 4 a 80
    caracteres ; une initiale suivie d'un point ; « NOM, Prenom ». Refuse :
    un seul mot, un chiffre, « @ », « / », un point suivi d'une lettre.
    Nom de famille : avant la virgule, sinon le ou les mots en capitales,
    sinon le dernier mot. Un mauvais decoupage trouve moins, jamais plus.
    """
    if not isinstance(value, str) or len(value) > 4 * MAX_NAME_LEN:
        return None
    if any(unicodedata.category(c).startswith("C") and not c.isspace() for c in value):
        return None
    text = unicodedata.normalize("NFC", " ".join(value.split()))
    for ch in _APOSTROPHES:
        text = text.replace(ch, "'")
    for ch in _HYPHENS:
        text = text.replace(ch, "-")
    if not MIN_NAME_LEN <= len(text) <= MAX_NAME_LEN:
        return None
    if any(c.isdigit() for c in text) or "@" in text or "/" in text:
        return None
    if _DOT_LETTER_RE.search(text):
        return None

    raw_words = text.split(" ")
    if not MIN_WORDS <= len(raw_words) <= MAX_WORDS:
        return None
    words: list[str] = []
    comma_at = -1
    for index, raw in enumerate(raw_words):
        word = raw
        if word.endswith(","):
            # « NOM, Prenom » : une seule virgule, jamais sur le dernier mot.
            if comma_at >= 0 or index == len(raw_words) - 1:
                return None
            comma_at = index
            word = word[:-1]
        if word.endswith("."):
            word = word[:-1]
        if not _WORD_RE.match(word):
            return None
        words.append(word)

    full_words = [w for w in words if len(fold(w).replace(" ", "")) >= 2]
    if len(full_words) < MIN_WORDS:
        return None

    if comma_at >= 0:
        family_idx = set(range(comma_at + 1))
    else:
        caps = {i for i, w in enumerate(words) if len(w) > 1 and w.isupper()}
        family_idx = caps if caps and len(caps) < len(words) else {len(words) - 1}
    long_idx = [i for i, w in enumerate(words) if w in full_words]
    family = " ".join(_natural(words[i]) for i in long_idx if i in family_idx)
    given = " ".join(_natural(words[i]) for i in long_idx if i not in family_idx)
    if not family:
        # Le nom de famille n'etait qu'une initiale : decoupage par defaut.
        family, given = _natural(full_words[-1]), " ".join(
            _natural(w) for w in full_words[:-1])

    tokens: set[str] = set()
    initials: list[str] = []
    for word in words:
        folded = fold(word)
        if len(folded.replace(" ", "")) >= 2:
            tokens.update(folded.split())
        elif folded:
            initials.append(folded)
    if comma_at >= 0:
        full = f"{given} {family}".strip()
    else:
        full = " ".join(_natural(w) for w in full_words)
    return NameQuery(family=family, given=given, full=full,
                     tokens=frozenset(tokens), initials=tuple(initials))


def strip_dates(heading: object) -> tuple[str, str]:
    """Vedette d'autorite -> (nom sans date, precision sans date).

    « Dupont, Jeanne (1950-.... ; physicienne) » -> (« Dupont, Jeanne »,
    « physicienne ») ; « Dupont, Jeanne, 1950- » -> (« Dupont, Jeanne », « »).
    Toute partie qui contient un chiffre est ecartee : ni annee de naissance,
    ni annee de deces ne sort du module.
    """
    text = _clean(heading, 240)
    extras: list[str] = []
    for inner in _PAREN_RE.findall(text):
        for part in inner.split(";"):
            part = part.strip(" ,.-")
            if part and not any(c.isdigit() for c in part):
                extras.append(part)
    text = _PAREN_RE.sub(" ", text)
    kept = [p.strip() for p in text.split(",")]
    kept = [p for p in kept if p and not any(c.isdigit() for c in p)]
    name = _DIGITS_RUN_RE.sub(" ", ", ".join(kept)).replace("(", " ").replace(")", " ")
    name = name.translate(_LINE_SEPARATORS)
    return " ".join(name.split()).strip(" ,;-"), ", ".join(extras[:2])


def _name_only(raw: object) -> str:
    """Nom affiche : jamais de chiffre (une annee glissee dans un nom d'ecran)."""
    text = _DATED_PAREN_RE.sub(" ", _clean(raw, 120))
    text = _DIGITS_RUN_RE.sub(" ", text).replace("()", " ").translate(_LINE_SEPARATORS)
    return " ".join(text.split()).strip(" ,;-.")


def _thousands(number: int) -> str:
    return f"{number:,}".replace(",", _NNBSP)


# -------------------------------------------------------------- robots.txt


@dataclass(frozen=True)
class RobotsListing:
    """Fiches que le robots.txt d'une source designe une a une."""

    everything: bool
    tokens: frozenset[str]
    prefixes: tuple[str, ...]

    def lists(self, ident: str) -> bool:
        """Vrai si la fiche ``/<ident>`` (ou ``/en/<ident>``...) est designee."""
        if self.everything:
            return True
        upper = ident.upper()
        if upper in self.tokens:
            return True
        path = "/" + upper
        return any(path.startswith(p) for p in self.prefixes)


def parse_robots_listing(text: object) -> Optional[RobotsListing]:
    """Texte d'un robots.txt -> fiches designees ; None s'il est illisible.

    Toutes les lignes ``Disallow`` comptent, quel que soit l'agent vise : le
    module cherche les demandes de retrait, pas ses propres droits d'acces
    (ceux-la sont appliques par le moteur).
    """
    if not isinstance(text, str) or not text.strip():
        return None
    head = text[:512].lower()
    if "<html" in head or "<!doctype" in head:
        return None
    seen_agent = False
    everything = False
    tokens: set[str] = set()
    prefixes: list[str] = []
    for raw_line in text.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, _, rest = line.partition(":")
        key = key.strip().lower()
        rest = rest.strip()
        if key == "user-agent":
            seen_agent = True
        elif key == "disallow" and rest:
            path = rest.split("?", 1)[0].replace("*", "").replace("$", "")
            if path in ("", "/"):
                everything = True
                continue
            prefixes.append(path.upper())
            segments = [s for s in path.split("/") if s]
            if segments:
                tokens.add(segments[-1].split(".", 1)[0].upper())
    if not seen_agent:
        return None
    return RobotsListing(everything=everything, tokens=frozenset(tokens),
                         prefixes=tuple(prefixes))


# ----------------------------------------------------------------- lecture


def _dict(raw: object) -> dict:
    return raw if isinstance(raw, dict) else {}


def _list(raw: object) -> list:
    return raw[:MAX_ROWS_READ] if isinstance(raw, list) else []


def _count(raw: object) -> int:
    """Total annonce par une source (jamais negatif, jamais un booleen)."""
    if isinstance(raw, bool) or not isinstance(raw, int):
        return 0
    return max(0, raw)


@dataclass(frozen=True)
class Candidate:
    """Une fiche qui porte le nom cherche, deja nettoyee.

    ``ref`` : numero de la fiche a la source, deja valide par le lecteur
    (SIREN, identifiant OpenAlex, PPN, numero LC, numero GND, ark). Vide pour
    un profil : son ``context`` porte deja le nom du compte.
    """

    name: str
    context: str
    url: str
    ref: str = ""


@dataclass
class _Outcome:
    """Ce qu'une source a rendu (ou pourquoi elle n'a rien rendu)."""

    source: str
    total: int = 0
    candidates: list[Candidate] = field(default_factory=list)
    evidence: str = ""
    skipped: str = ""                      # motif, vide si la source a repondu
    blocked: Optional[BlockedReason] = None
    asked: bool = True                     # une recherche a ete envoyee
    unreached: bool = False                # budget de temps epuise
    cancelled: bool = False


class _Skip(Exception):
    """Une source est ecartee : elle est nommee dans la synthese, la recherche continue."""

    def __init__(self, label: str, *, blocked: Optional[BlockedReason] = None,
                 asked: bool = True, unreached: bool = False) -> None:
        super().__init__(label)
        self.label = label
        self.blocked = blocked
        self.asked = asked
        self.unreached = unreached


def company_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """Dirigeants de societes. Jamais lus : naissance, nationalite."""
    out: list[Candidate] = []
    for raw in _list(payload.get("results")):
        company = _dict(raw)
        siren = company.get("siren")
        if not isinstance(siren, str) or not _SIREN_RE.match(siren):
            continue
        # Categorie juridique 1xxx (ou absente) : entrepreneur individuel,
        # l'« entreprise » est la personne. Jamais un candidat.
        form = company.get("nature_juridique")
        if not isinstance(form, str) or not form.strip() or form.strip().startswith("1"):
            continue
        # Diffusion partielle demandee au registre : fiche ecartee.
        if company.get("statut_diffusion") not in (None, "O"):
            continue
        company_name = _clean(company.get("nom_complet"), 120)
        if not company_name:
            continue
        for officer_raw in _list(company.get("dirigeants")):
            officer = _dict(officer_raw)
            if officer.get("type_dirigeant") not in (None, "personne physique"):
                continue
            name = _name_only(f"{_clean(officer.get('prenoms'), 80)} "
                              f"{_clean(officer.get('nom'), 80)}")
            if not name or not query.matches(name):
                continue
            role = _clean(officer.get("qualite"), 80)
            context = f"{role}, {company_name}" if role else company_name
            out.append(Candidate(name, context, COMPANY_PAGE.format(siren=siren), siren))
            break
    return _count(payload.get("total_results")), out


def openalex_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """Auteurs de publications : nom, etablissement, pays, nombre de travaux."""
    out: list[Candidate] = []
    for raw in _list(payload.get("results")):
        author = _dict(raw)
        ident = author.get("id")
        match = _OPENALEX_ID_RE.match(ident) if isinstance(ident, str) else None
        name = _name_only(author.get("display_name"))
        if match is None or not name or not query.matches(name):
            continue
        parts: list[str] = []
        institutions = _list(author.get("last_known_institutions"))
        if institutions:
            first = _dict(institutions[0])
            label = _clean(first.get("display_name"), 120)
            country = first.get("country_code")
            if label and isinstance(country, str) and _COUNTRY_RE.match(country):
                label = f"{label} ({country})"
            if label:
                parts.append(label)
        works = author.get("works_count")
        if isinstance(works, int) and not isinstance(works, bool) and works > 0:
            parts.append(f"{_thousands(works)} publication" + ("s" if works > 1 else ""))
        out.append(Candidate(name, ", ".join(parts), ident, match.group(1)))
    return _count(_dict(payload.get("meta")).get("count")), out


def theses_candidates(payload: dict, query: NameQuery,
                      listing: RobotsListing) -> tuple[int, list[Candidate]]:
    """Personnes liees a une these : roles, disciplines, etablissements."""
    out: list[Candidate] = []
    for raw in _list(payload.get("personnes")):
        person = _dict(raw)
        ident = person.get("id")
        if not isinstance(ident, str) or not _ABES_ID_RE.match(ident):
            continue
        # Fiche, ou these de la personne, designee par le robots.txt : ecartee.
        if listing.lists(ident):
            continue
        theses = person.get("theses")
        if isinstance(theses, list) and any(
                isinstance(t, str) and listing.lists(t.strip()) for t in theses):
            continue
        name = _name_only(f"{_clean(person.get('prenom'), 80)} {_clean(person.get('nom'), 80)}")
        if not name or not query.matches(name):
            continue
        roles = [_clean(r, 60) for r in list(_dict(person.get("roles")))[:3]]
        fields_ = [_clean(d, 80) for d in _list(person.get("disciplines"))[:2]]
        places = [_clean(e, 100) for e in _list(person.get("etablissements"))[:2]]
        parts = [", ".join(p for p in group if p) for group in (roles, fields_, places)]
        out.append(Candidate(name, " ; ".join(p for p in parts if p),
                             THESES_PAGE.format(ident=ident), ident))
    return _count(payload.get("totalHits")), out


def idref_candidates(payload: dict, query: NameQuery,
                     listing: RobotsListing) -> tuple[int, list[Candidate]]:
    """Fichier d'autorite IdRef : vedette sans date."""
    response = _dict(payload.get("response"))
    out: list[Candidate] = []
    for raw in _list(response.get("docs")):
        doc = _dict(raw)
        ident = doc.get("ppn_z")
        if not isinstance(ident, str) or not _ABES_ID_RE.match(ident):
            continue
        if listing.lists(ident):
            continue
        kind = doc.get("recordtype_z")
        if isinstance(kind, str) and kind != "a":   # « a » : personne physique
            continue
        name, extra = strip_dates(doc.get("affcourt_z"))
        if not name or not query.matches(name):
            continue
        out.append(Candidate(name, extra, IDREF_PAGE.format(ident=ident), ident))
    return _count(response.get("numFound")), out


def loc_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """Library of Congress : vedette sans date, profession."""
    hits = _list(payload.get("hits"))
    out: list[Candidate] = []
    for raw in hits:
        hit = _dict(raw)
        uri = hit.get("uri")
        match = _LOC_URI_RE.match(uri) if isinstance(uri, str) else None
        name, _extra = strip_dates(hit.get("aLabel"))
        if match is None or not name or not query.matches(name):
            continue
        jobs = [_clean(o, 60) for o in _list(_dict(hit.get("more")).get("occupations"))[:2]]
        jobs = [j for j in jobs if j and not any(c.isdigit() for c in j)]
        out.append(Candidate(name, ", ".join(jobs), LOC_PAGE.format(ident=match.group(1)),
                             match.group(1)))
    # Le sens du champ « count » de la reponse n'est pas etabli (total, ou
    # rappel du nombre demande) : on compte les lignes rendues.
    return len(hits), out


def gnd_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """GND (lobid) : vedette, profession. Jamais lus : dates, genre, famille, lieux."""
    out: list[Candidate] = []
    for raw in _list(payload.get("member")):
        record = _dict(raw)
        ident = record.get("gndIdentifier")
        if not isinstance(ident, str) or not _GND_ID_RE.match(ident):
            continue
        name, _extra = strip_dates(record.get("preferredName"))
        if not name or not query.matches(name):
            continue
        jobs = [_clean(_dict(j).get("label"), 60)
                for j in _list(record.get("professionOrOccupation"))[:2]]
        jobs = [j for j in jobs if j and not any(c.isdigit() for c in j)]
        out.append(Candidate(name, ", ".join(jobs), GND_PAGE.format(ident=ident), ident))
    return _count(payload.get("totalItems")), out


def bnf_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """data.bnf.fr : nom et lien de la fiche d'auteur (aucune date demandee)."""
    rows = _list(_dict(payload.get("results")).get("bindings"))
    out: list[Candidate] = []
    seen: set[str] = set()
    for raw in rows:
        row = _dict(raw)
        uri = _dict(row.get("s")).get("value")
        match = _BNF_URI_RE.match(uri) if isinstance(uri, str) else None
        name = _name_only(_dict(row.get("n")).get("value"))
        if match is None or match.group(1) in seen or not name or not query.matches(name):
            continue
        seen.add(match.group(1))
        out.append(Candidate(name, "", BNF_PAGE.format(ident=match.group(1)), match.group(1)))
    return len(rows), out


def bluesky_candidates(payload: dict, query: NameQuery) -> tuple[int, list[Candidate]]:
    """Comptes Bluesky dont le NOM AFFICHE porte chaque mot saisi.

    Jamais lus : avatar, biographie. Ecartes : les comptes portant une
    etiquette systeme (prefixe « ! »), dont celle qui demande de ne pas les
    montrer aux visiteurs non connectes.
    """
    out: list[Candidate] = []
    for raw in _list(payload.get("actors")):
        actor = _dict(raw)
        labels = actor.get("labels")
        if labels is not None and not isinstance(labels, list):
            continue
        if any(not isinstance(lab, dict) or not isinstance(lab.get("val"), str)
               or lab["val"].startswith("!") for lab in (labels or [])):
            continue
        handle = actor.get("handle")
        if (not isinstance(handle, str) or len(handle) > MAX_HANDLE_LEN
                or not _BSKY_HANDLE_RE.match(handle.lower())):
            continue
        name = _name_only(actor.get("displayName"))
        if not name or not query.matches(name):
            continue
        handle = handle.lower()
        out.append(Candidate(name, f"Bluesky : {handle}", BLUESKY_PAGE.format(handle=handle)))
    # Recherche floue : seuls les noms qui correspondent sont comptes.
    return len(out), out


def _lucene_and(words: str) -> str:
    return " AND ".join(words.split())


def _sparql(query: NameQuery) -> str:
    """Requete SPARQL : seuls des mots deja valides (lettres, « - », « ' ») y entrent."""
    given = f' ; foaf:givenName "{query.given}"' if query.given else ""
    return ("PREFIX foaf: <http://xmlns.com/foaf/0.1/> "
            "SELECT DISTINCT ?s ?n WHERE { ?s a foaf:Person ; foaf:name ?n ; "
            f'foaf:familyName "{query.family}"{given} . }} LIMIT {PROBE_ROWS}')


# ------------------------------------------------------------------ module


class Module(BaseModule):
    """Candidats pour un nom de personne dans huit sources d'interet public."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SLUG)
        # Horloge et attente : remplacables par les tests.
        self._clock: Callable[[], float] = time.monotonic
        self._pause: Callable[["Context", float], None] = _pause
        self._lock = threading.Lock()
        self._last_request: dict[str, float] = {}
        # Sources auxquelles la recherche (donc le nom) a ete envoyee.
        self._searched: set[str] = set()

    def accepts_target(self, target: "Target") -> bool:
        return parse_name(getattr(target, "value", None)) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque appel est reserve a la recherche.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _mark(self, host: str) -> None:
        with self._lock:
            self._last_request[host] = self._clock()

    def _request(self, source: str, url: str, params: Optional[dict[str, str]],
                 ctx: "Context", started: float, cap: int) -> Any:
        """Une requete GET, redirections non suivies. Leve _Skip si elle echoue."""
        ctx.check_cancel()
        if self._clock() - started > SOFT_DEADLINE_S:
            raise _Skip("temps écoulé", asked=False, unreached=True)
        host = HOSTS[source]
        self._mark(host)
        if params is not None:
            with self._lock:
                self._searched.add(source)
        try:
            resp = ctx.http_session.get(url, params=params, timeout=REQUEST_TIMEOUT_S,
                                        follow_redirects=False, max_bytes=cap)
        except BlockedByTarget as exc:      # robots.txt de la source
            raise _Skip("refus (robots.txt)", blocked=exc.reason) from exc
        except TransientError as exc:       # reseau, delai
            raise _Skip("erreur réseau") from exc
        except ModuleCancelled:
            raise
        except ModuleError as exc:
            raise _Skip("requête refusée par le moteur") from exc
        finally:
            self._mark(host)
        return resp

    def _json(self, source: str, url: str, params: dict[str, str],
              ctx: "Context", started: float) -> tuple[dict, str]:
        """Reponse JSON d'une recherche. Le quota est teste AVANT le blocage."""
        resp = self._request(source, url, params, ctx, started, BODY_CAP)
        status = resp.status_code
        if status == 429:
            raise _Skip("quota")
        if status == 401:
            # Recherche publique fermee par le service : rien n'est tente.
            raise _Skip("bloqué (connexion demandée)", blocked=BlockedReason.LOGIN_REQUIRED)
        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT:
                raise _Skip("quota")
            raise _Skip("bloqué", blocked=reason)
        if status == 403:
            raise _Skip("bloqué", blocked=BlockedReason.WALL_403)
        if 300 <= status < 400:
            raise _Skip("redirection non suivie")
        if status != 200:
            raise _Skip(f"erreur {status}")
        if len(resp.content) >= BODY_CAP:
            raise _Skip("réponse trop longue")
        try:
            payload = json.loads(resp.text)
        except (ValueError, RecursionError) as exc:
            raise _Skip("réponse illisible") from exc
        if not isinstance(payload, dict):
            raise _Skip("réponse illisible")
        return payload, Finding.evidence_hash(resp.content)

    def _robots_listing(self, source: str, url: str, ctx: "Context",
                        started: float) -> RobotsListing:
        """robots.txt lu par le module : sans lui, la source ne donne rien."""
        try:
            resp = self._request(source, url, None, ctx, started, ROBOTS_CAP)
        except _Skip as exc:
            if exc.unreached:
                raise
            raise _Skip("robots.txt illisible", blocked=exc.blocked, asked=False) from exc
        listing = None
        if resp.status_code == 200 and len(resp.content) < ROBOTS_CAP:
            listing = parse_robots_listing(resp.text)
        if listing is None:
            raise _Skip("robots.txt illisible", asked=False)
        if listing.everything:
            raise _Skip("refus (robots.txt)", asked=False)
        return listing

    # --------------------------------------------------------- sources

    def _fetch(self, source: str, query: NameQuery, ctx: "Context",
               started: float) -> tuple[int, list[Candidate], str]:
        if source == SRC_COMPANY:
            params = {"nom_personne": query.family, "type_personne": "dirigeant",
                      "per_page": PAGE_ROWS, "page": "1", "minimal": "true",
                      "include": "dirigeants"}
            if query.given:
                params["prenoms_personne"] = query.given
            payload, evidence = self._json(source, COMPANY_URL, params, ctx, started)
            total, found = company_candidates(payload, query)
        elif source == SRC_OPENALEX:
            payload, evidence = self._json(source, OPENALEX_URL, {
                "search": query.full, "per-page": PAGE_ROWS,
                "select": "id,display_name,works_count,last_known_institutions",
            }, ctx, started)
            total, found = openalex_candidates(payload, query)
        elif source == SRC_THESES:
            listing = self._robots_listing(source, THESES_ROBOTS_URL, ctx, started)
            term = f"nom:({_lucene_and(query.family)})"
            if query.given:
                term += f" AND prenom:({_lucene_and(query.given)})"
            payload, evidence = self._json(source, THESES_URL, {
                "q": term, "debut": "0", "nombre": PAGE_ROWS}, ctx, started)
            total, found = theses_candidates(payload, query, listing)
        elif source == SRC_IDREF:
            listing = self._robots_listing(source, IDREF_ROBOTS_URL, ctx, started)
            payload, evidence = self._json(source, IDREF_URL, {
                "q": f"persname_t:({_lucene_and(query.full)})", "wt": "json",
                "rows": PAGE_ROWS, "fl": "id,ppn_z,affcourt_z,recordtype_z",
            }, ctx, started)
            total, found = idref_candidates(payload, query, listing)
        elif source == SRC_LOC:
            term = f"{query.family}, {query.given}" if query.given else query.family
            payload, evidence = self._json(source, LOC_URL, {
                "q": term, "rdftype": "PersonalName", "count": PROBE_ROWS}, ctx, started)
            total, found = loc_candidates(payload, query)
        elif source == SRC_GND:
            term = f"{query.family}, {query.given}" if query.given else query.family
            payload, evidence = self._json(source, GND_URL, {
                "q": f'preferredName:"{term}"', "filter": "type:DifferentiatedPerson",
                "format": "json", "size": "5"}, ctx, started)
            total, found = gnd_candidates(payload, query)
        elif source == SRC_BNF:
            payload, evidence = self._json(source, BNF_URL, {
                "query": _sparql(query), "format": "application/json"}, ctx, started)
            total, found = bnf_candidates(payload, query)
        else:  # SRC_BLUESKY
            payload, evidence = self._json(source, BLUESKY_URL, {
                "q": query.full, "limit": PROFILE_ROWS}, ctx, started)
            total, found = bluesky_candidates(payload, query)

        seen: set[str] = set()
        unique = [c for c in found if not (c.url in seen or seen.add(c.url))]
        # Les noms identiques a la saisie d'abord (tri stable).
        unique.sort(key=lambda c: not query.exact(c.name))
        return max(total, len(unique)), unique, evidence

    def _work(self, source: str, query: NameQuery, ctx: "Context", started: float,
              results: "queue.Queue[_Outcome]") -> None:
        """Corps d'un fil : interroge UNE source, ne leve jamais."""
        outcome = _Outcome(source=source)
        try:
            outcome.total, outcome.candidates, outcome.evidence = self._fetch(
                source, query, ctx, started)
        except _Skip as exc:
            outcome.skipped = exc.label
            outcome.blocked = exc.blocked
            outcome.asked = exc.asked
            outcome.unreached = exc.unreached
        except ModuleCancelled:
            outcome.cancelled = True
            outcome.skipped = "annulée"
            outcome.asked = False
        except Exception as exc:  # noqa: BLE001 — une source ne termine jamais la recherche
            outcome.skipped = "erreur interne"
            ctx.logger.warning("person_name_search_source_error", status=type(exc).__name__)
        results.put(outcome)

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        value = getattr(target, "value", None)
        probe = isinstance(value, str) and value.strip() == PROBE_SENTINEL
        query = _probe_query() if probe else parse_name(value)
        if query is None:
            return
        started = self._clock()
        with self._lock:
            self._last_request.clear()
            self._searched.clear()
        results: "queue.Queue[_Outcome]" = queue.Queue()
        outcomes: list[_Outcome] = []
        emitted = 0
        capped = 0

        pool = ThreadPoolExecutor(max_workers=MAX_WORKERS, thread_name_prefix="cosint-name")
        try:
            for source in ORDER:
                pool.submit(self._work, source, query, ctx, started, results)
            while len(outcomes) < len(ORDER):
                ctx.check_cancel()
                if self._clock() - started >= HARD_STOP_S:
                    break
                try:
                    outcome = results.get(timeout=POLL_S)
                except queue.Empty:
                    continue
                outcomes.append(outcome)
                if outcome.skipped:
                    ctx.logger.warning("person_name_search_source_skipped",
                                       status=outcome.skipped)
                    continue
                if outcome.total > TOO_MANY:
                    outcome.candidates = []
                    continue
                now = ctx.now()
                kept: list[Candidate] = []
                for candidate in outcome.candidates[:MAX_PER_SOURCE]:
                    if emitted >= MAX_PER_RUN:
                        capped += 1
                        continue
                    emitted += 1
                    kept.append(candidate)
                    # Rendu des qu'il existe : une coupure ne le perd pas.
                    yield self._candidate_finding(outcome, candidate, now)
                outcome.candidates = kept
        finally:
            # Jamais d'attente des fils encore en vol : le moteur ferme le
            # client HTTP, ce qui termine leurs requetes.
            pool.shutdown(wait=False, cancel_futures=True)

        done = {o.source for o in outcomes}
        with self._lock:
            searched = set(self._searched)
        for source in ORDER:
            if source not in done:
                # Requete partie mais restee sans reponse : le nom a bien ete
                # envoye, la source compte parmi les sources interrogees (et
                # la recherche n'est alors jamais dite « bloquee »).
                outcomes.append(_Outcome(source=source, skipped="temps écoulé",
                                         asked=source in searched, unreached=True))

        answered = [o for o in outcomes if not o.skipped]
        asked = [o for o in outcomes if o.asked]
        if not answered and asked and all(o.blocked is not None for o in asked):
            # Toutes les sources interrogees sont bloquees. Le delai demande
            # par les sources contactees est attendu ici aussi (pas la sonde).
            if not query.probe:
                self._crawl_delay(ctx, started)
            raise BlockedByTarget(
                asked[0].blocked, detail=", ".join(HOSTS[o.source] for o in asked))
        if query.probe:
            return
        yield self._summary(outcomes, emitted, capped, ctx)
        self._crawl_delay(ctx, started)

    def _crawl_delay(self, ctx: "Context", started: float) -> None:
        """Attend le delai demande par le robots.txt des sources contactees."""
        now = self._clock()
        with self._lock:
            last = dict(self._last_request)
        wait = max((last[host] + delay - now for host, delay in CRAWL_DELAY_S.items()
                    if host in last), default=0.0)
        wait = min(wait, FINAL_LIMIT_S - (now - started))
        if wait > 0:
            self._pause(ctx, wait)
            ctx.check_cancel()

    # --------------------------------------------------------- findings

    def _candidate_finding(self, outcome: _Outcome, candidate: Candidate, now: Any) -> Finding:
        """« Nom — contexte · nature de la source (source numero) ».

        Tout ce qu'un candidat laisse. La fin de ligne (nature, source, numero
        de la fiche) n'est jamais coupee : c'est elle qui distingue deux
        homonymes ; seuls le nom et le contexte sont raccourcis au besoin.
        """
        source = outcome.source
        if source == SRC_COMPANY:
            kind = KIND_REGISTER
        elif source == SRC_OPENALEX:
            kind = KIND_AUTHORS
        elif source == SRC_THESES:
            kind = KIND_THESES
        elif source in PROFILE_SOURCES:
            kind = KIND_PROFILE
        else:
            kind = KIND_AUTHORITY
        if outcome.total > FEW_MATCHES:
            confidence = CONF_MANY
        elif source in PROFILE_SOURCES:
            confidence = CONF_PROFILE
        else:
            confidence = CONF_RECORD
        line = candidate.name
        if candidate.context:
            line += f" — {candidate.context}"
        tail = f" · {kind}"
        if candidate.ref:
            tail += f" ({REF_LABELS[source]} {candidate.ref})"
        value = line[:MAX_VALUE_LEN - len(tail)].rstrip() + tail
        return Finding(
            site=LABELS[source], url=candidate.url, field="person_candidate",
            value=value, confidence=confidence, source="", fetched_at=now,
            raw_evidence=outcome.evidence or Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=_BASIS,
        )

    def _summary(self, outcomes: list[_Outcome], emitted: int, capped: int,
                 ctx: "Context") -> Finding:
        """Ligne datee : la seule chose ecrite sur la fiche de la personne."""
        now = ctx.now()
        asked = [o for o in outcomes if o.asked]
        too_many = [o for o in outcomes if not o.skipped and o.total > TOO_MANY]
        silent = [o for o in outcomes if o.skipped and not o.unreached]
        unreached = [o for o in outcomes if o.unreached]
        parts = [
            f"{now.strftime('%Y-%m-%d %H:%M')} UTC — candidats, homonymes possibles : "
            f"{len(asked)} source" + ("s" if len(asked) > 1 else "")
            + (" interrogées" if len(asked) > 1 else " interrogée"),
            f"{emitted} candidat" + ("s" if emitted > 1 else ""),
        ]
        if too_many:
            detail = ", ".join(f"{LABELS[o.source]} {_thousands(o.total)}" for o in too_many)
            parts.append(f"{len(too_many)} écartée" + ("s" if len(too_many) > 1 else "")
                         + f" (trop d’homonymes : {detail})")
        if silent:
            detail = ", ".join(f"{LABELS[o.source]} : {o.skipped}" for o in silent)
            parts.append(f"{len(silent)} sans réponse ({detail})")
        if unreached:
            # « requête envoyée » : le nom est parti, la reponse n'est pas venue.
            detail = ", ".join(
                LABELS[o.source] + (" : requête envoyée, sans réponse" if o.asked else "")
                for o in unreached)
            parts.append(f"{len(unreached)} non atteinte" + ("s" if len(unreached) > 1 else "")
                         + f" (temps : {detail})")
        if capped:
            parts.append(f"{capped} candidat" + ("s" if capped > 1 else "")
                         + " non affiché" + ("s" if capped > 1 else "")
                         + f" (plafond de {MAX_PER_RUN})")
        value = " · ".join(parts)[:MAX_SUMMARY_LEN]
        return Finding(
            site=SLUG, url="", field="lookup_summary", value=value,
            confidence=0.5, source="", fetched_at=now,
            raw_evidence=Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=_BASIS_TECH,
        )

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("person_name_search_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)


def _pause(ctx: "Context", seconds: float) -> None:
    """Attente interruptible par l'annulation (delai demande par une source)."""
    ctx.cancel_token.wait(seconds)
