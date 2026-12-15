"""Registres nationaux d'entreprises — module optionnel du Market (kind meta).

Un numero ou un nom, plusieurs registres publics nationaux, tous sans cle et
en lecture seule (GET uniquement) :

- Norvege   — Enhetsregisteret (data.brreg.no) : numero ou nom ;
- Finlande  — PRH / YTJ (avoindata.prh.fi) : numero, ou nom EXACT ;
- Tchequie  — ARES (ares.gov.cz) : numero (ICO) ;
- Pologne   — KRS (api-krs.ms.gov.pl) : numero KRS ;
- Pologne   — liste blanche TVA (wl-api.mf.gov.pl) : NIP.

Routage : un numero doit porter le prefixe de son pays (« NO » ou « MVA »,
« FI », « CZ » ou « ICO », « KRS », « PL » ou « NIP », et les formes que le
module affiche, comme « CZ ICO … », « PL KRS … », « PL NIP … ») ; sa cle de
controle est verifiee et SEUL le registre de ce pays est interroge. Un numero
ecrit sans prefixe pays (chiffres seuls, avec ou sans separateurs, ou
« 1234567-8 ») ne declenche aucune requete, meme quand la cle d'un pays
passe : un SIREN francais qui commence par 8 ou 9 passe souvent la cle
norvegienne. « No. » et « No: » abregent « numero » : ils ne valent pas
le prefixe « NO ». Un nom libre ne part que vers la Norvege et la Finlande. Une
valeur que le module ne sait pas classer (cle fausse, adresse web ou de
messagerie) ne declenche aucune requete.
Le module etant propose sur les fiches « identifiant unique », un texte qui
a la forme d'un identifiant (compte, plaque, numero de piece, portefeuille,
nom d'hote, date, telephone) n'est jamais envoye comme un nom : voir
``looks_like_identifier``. Six chiffres groupes, meme coupes par des
espaces, points, barres ou tirets (quelle que soit leur ecriture) et meme
apres un libelle (« SIREN 900 000 308 »), ne partent jamais comme nom : une
societe dont le nom en contient se cherche par son numero. Une plaque
(« AB 123 CD ») ou un passeport francais (« 18 AV 12345 ») coupes par des
espaces, meme apres un libelle, non plus.

Ce que le module remonte :

- numero reconnu et retrouve tel quel dans la reponse (confiance 0,9) :
  ``company``, ``registration_number``, ``location``, ``status``,
  ``activity``, ``website`` ;
- nom (homonymes possibles, confiance 0,5 au plus) : UNE ligne
  ``company_match`` par candidat (nom, numero, commune) et rien d'autre. La
  fiche detaillee s'obtient en relancant le module sur le numero, recopie
  avec son prefixe tel qu'il est affiche ;
- ``lookup_summary`` uniquement quand un registre n'a pas pu repondre alors
  qu'un autre a repondu (recherche incomplete).

Jamais lus ni remontes : dates de naissance, dirigeants et representants
(meme masques par le registre), numeros PESEL, comptes bancaires de la liste
blanche TVA, telephones et adresses de messagerie. Pour un entrepreneur
individuel, seul le nom commercial enregistre est remonte, jamais comme une
personne et jamais avec son adresse (souvent un domicile) ; il n'apparait
jamais dans une recherche par nom.

Regles SDK : reseau uniquement via ctx.http_session, ctx.is_blocked() avant
tout parsing (apres le test de quota), aucun retry/sleep cote module.
"""
from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Iterator, Mapping, Optional

from core.sdk import (
    BaseModule,
    BlockedByTarget,
    BlockedReason,
    Finding,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

SLUG = "company_registries"

# Valeur passee par ``cosint module probe`` : traitee comme un nom, sans ligne
# de synthese (la sonde « miss » exige zero resultat).
PROBE_SENTINEL = "cosint_probe"

REG_NO = "no"
REG_FI = "fi"
REG_CZ = "cz"
REG_PL_KRS = "pl_krs"
REG_PL_NIP = "pl_nip"

MODE_NUMBER = "number"
MODE_NAME = "name"

# Registres qui savent chercher par nom (spec : Norvege et Finlande seulement).
NAME_REGISTERS = (REG_NO, REG_FI)

HOSTS: Mapping[str, str] = {
    REG_NO: "data.brreg.no",
    REG_FI: "avoindata.prh.fi",
    REG_CZ: "ares.gov.cz",
    REG_PL_KRS: "api-krs.ms.gov.pl",
    REG_PL_NIP: "wl-api.mf.gov.pl",
}
# Libelles de la ligne de synthese (texte francais, comme les autres modules).
LABELS: Mapping[str, str] = {
    REG_NO: "Norvège",
    REG_FI: "Finlande",
    REG_CZ: "Tchéquie",
    REG_PL_KRS: "Pologne (KRS)",
    REG_PL_NIP: "Pologne (TVA)",
}

NO_UNIT_URL = "https://data.brreg.no/enhetsregisteret/api/enheter"
FI_COMPANIES_URL = "https://avoindata.prh.fi/opendata-ytj-api/v3/companies"
CZ_SUBJECT_URL = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty"
PL_KRS_URL = "https://api-krs.ms.gov.pl/api/krs/OdpisAktualny"
PL_NIP_URL = "https://wl-api.mf.gov.pl/api/search/nip"

REQUEST_TIMEOUT_S = 8.0
# Aucun nouveau registre n'est interroge au-dela (budget du module : 30 s).
SOURCE_DEADLINE_S = 18.0
MAX_QUERY_LEN = 200
MIN_NAME_LEN = 3
NAME_CANDIDATES = 3
NO_NAME_PAGE_SIZE = "5"
MAX_ROWS_READ = 200
MAX_VALUE_LEN = 300
MAX_RETRY_AFTER_S = 3600.0

_BASIS = "donnee publique volontairement publiee"
_BASIS_TECH = "metadonnee technique"

_DIGITS_RE = re.compile(r"^[0-9]+\Z")
_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")
_PL_DATE_RE = re.compile(r"^([0-9]{2})\.([0-9]{2})\.([0-9]{4})\Z")
_CODE_RE = re.compile(r"^[0-9A-Za-z.]{1,12}\Z")
_FI_ID_RE = re.compile(r"^([0-9]{7})-([0-9])\Z")
# Saisie : chaque numero porte le prefixe de son pays (B5). « FI » est
# obligatoire devant un Y-tunnus : « 1234567-8 » seul est un numero sans
# prefixe pays, refuse. Les formes affichees par le module (« CZ IČO … »,
# « PL KRS … », « PL NIP … ») sont relues telles quelles.
_FI_TYPED_RE = re.compile(r"^FI([0-9]{7})-([0-9])\Z")
_FI_VAT_RE = re.compile(r"^FI([0-9]{7})([0-9])\Z")
_NO_PREFIXED_RE = re.compile(r"^NO([0-9]{9})(?:MVA)?\Z")
_NO_MVA_RE = re.compile(r"^([0-9]{9})MVA\Z")
_CZ_PREFIXED_RE = re.compile(r"^(?:CZ(?:ICO|IČO)?|ICO|IČO)([0-9]{8})\Z")
_PL_NIP_PREFIXED_RE = re.compile(r"^(?:PL(?:NIP)?|NIP)([0-9]{10})\Z")
_PL_KRS_PREFIXED_RE = re.compile(r"^(?:PL)?KRS([0-9]{1,10})\Z")
# Separateurs toleres dans un numero saisi a la main.
_ID_SEPARATORS_RE = re.compile(r"[\s.:_]")
# « No. 900000308 », « No: … » : abreviation de « numero », pas le prefixe de
# la Norvege. Un point ou deux-points juste apres « NO » : aucun registre (B5).
_NUMBER_ABBREV_RE = re.compile(r"^no\s*[.:]", re.IGNORECASE)
# Garde des noms (expressions et constantes ci-dessous, looks_like_identifier,
# _guard_probe) : copiee telle quelle dans gleif_lei et fr_company_registry,
# faute d'import possible entre modules du Market. Toute modification se fait
# dans les trois fichiers ; un test de chacun des deux autres modules compare
# sa copie a celle-ci (test_identifier_guard_matches_company_registries).
# Six chiffres de suite, ou quelques lettres puis des chiffres : identifiant
# d'un autre registre (SIREN, TVA etrangere...), jamais envoye comme un nom.
_LONG_DIGIT_RUN_RE = re.compile(r"[0-9]{6}")
_FOREIGN_ID_RE = re.compile(r"^[A-Z]{0,4}[0-9]{6,}[0-9A-Z]{0,6}\Z")
# Six chiffres groupes (« 900 000 308 », « 04/01/1985 », « 06-12-34 ») : les
# memes, separes par des espaces, points, deux-points, soulignes, barres
# obliques ou inverses, ou tirets. La regle lit la sonde (_guard_probe), ou
# chacun de ces separateurs a deja sa forme ASCII.
_SPACED_DIGIT_RUN_RE = re.compile(r"\d(?:[\s.:_/\\\-]*\d){5}")
# Sonde : tout tiret Unicode (categorie Pd : U+2010 a U+2015, tirets pleine
# largeur ou d'autres ecritures) devient « - », tout trait de liaison (Pc)
# « _ » ; ces autres signes valent aussi un separateur de la regle.
_GUARD_SEPARATORS = {
    0x2212: "-",   # signe moins
    0x2043: "-",   # puce trait d'union
    0x2044: "/",   # barre de fraction
    0x2215: "/",   # barre oblique de division
    0x2216: "\\",  # moins ensembliste (barre inverse)
    0x2236: ":",   # rapport (deux-points)
    0x3002: ".",   # point ideographique
}
# Remplissages invisibles (hangul, braille) : retires de la sonde, comme les
# marques combinantes.
_GUARD_FILLERS = frozenset({0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800})
# « AB 123 CD » : plaque francaise (SIV : deux lettres, trois chiffres, deux
# lettres ; jamais I, O ni U), d'un bloc ou coupee, entre les groupes ou dans
# un groupe, par les separateurs de la regle des six chiffres, meme apres un
# libelle. Mots entiers, casse ignoree.
_PLATE_SIV_RE = re.compile(
    r"(?<![^\W_])[A-HJ-NP-TV-Z][\s.:_/\\\-]*[A-HJ-NP-TV-Z]"
    r"(?:[\s.:_/\\\-]*[0-9]){3}"
    r"[\s.:_/\\\-]*[A-HJ-NP-TV-Z][\s.:_/\\\-]*[A-HJ-NP-TV-Z](?![^\W_])",
    re.IGNORECASE,
)
# « 18 AV 12345 » : passeport francais (deux chiffres, deux lettres, cinq
# chiffres), d'un bloc ou coupe de la meme facon, meme apres un libelle.
_FR_PASSPORT_RE = re.compile(
    r"(?<![^\W_])[0-9][\s.:_/\\\-]*[0-9]"
    r"(?:[\s.:_/\\\-]*[A-Z]){2}"
    r"(?:[\s.:_/\\\-]*[0-9]){5}(?![^\W_])",
    re.IGNORECASE,
)
_LEI_SHAPE_RE = re.compile(r"^[A-Z0-9]{18}[0-9]{2}\Z")
# Date ecrite en chiffres (2024-01-15, 15.01.2024) : jamais lue comme un numero.
_DATE_SHAPE_RE = re.compile(
    r"^(?:(?:19|20)[0-9]{2}[-./ ][0-9]{1,2}[-./ ][0-9]{1,2}"
    r"|[0-9]{1,2}[-./ ][0-9]{1,2}[-./ ](?:19|20)[0-9]{2})\Z"
)
# Nom libre : au-dela, la valeur est un identifiant (compte, plaque, cle,
# portefeuille...) et ne part vers aucun registre.
MAX_NAME_TOKEN_LEN = 40
MAX_MIXED_TOKEN_DIGITS = 2
MAX_NAME_DIGITS = 4
_WEB_HOST_RE = re.compile(
    r"^(?=.{4,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\Z"
)

_NO_WEIGHTS = (3, 2, 7, 6, 5, 4, 3, 2)
_FI_WEIGHTS = (7, 9, 10, 5, 8, 4, 2)
_CZ_WEIGHTS = (8, 7, 6, 5, 4, 3, 2)
_NIP_WEIGHTS = (6, 5, 7, 2, 3, 4, 5, 6, 7)

# Formes juridiques « entrepreneur individuel » (personne physique).
_NO_SOLE_TRADER = "ENK"
_FI_SOLE_TRADER = "26"
# Tchequie : code de forme juridique a trois chiffres. 100 a 109 : personnes
# physiques qui exercent une activite. 424 et 425 : personne physique
# etrangere et son etablissement — codes cites de memoire, NON relus sur la
# liste officielle des formes juridiques (aucune requete pour cette revue) :
# les ecarter est le choix prudent, au pire une adresse d'entreprise manque.
_CZ_FORM_RE = re.compile(r"^[0-9]{3}\Z")
_CZ_NATURAL_PREFIX = "10"
_CZ_NATURAL_FORMS = frozenset({"424", "425"})
# Libelles de forme designant une personne physique ou sa succession.
_FI_SOLE_TRADER_WORDS = (
    "private trader", "elinkeinonharjoittaja", "näringsidkare",
    "natural person", "luonnollinen henkilö", "fysisk person",
    "estate of a deceased", "death estate", "kuolinpesä", "dödsbo",
)
_FI_SITUATIONS = {
    "KONK": "en faillite",
    "SELTILA": "en liquidation",
    "SANE": "en restructuration",
}
_PL_VAT_STATUS = {
    "Czynny": "TVA : active (Czynny)",
    "Zwolniony": "TVA : exonérée (Zwolniony)",
    "Niezarejestrowany": "TVA : non enregistrée (Niezarejestrowany)",
}
_PL_SECTION6 = (
    ("upadlosc", "en faillite"),
    ("likwidac", "en liquidation"),
    ("restrukturyz", "en restructuration"),
)


# ----------------------------------------------------------- cles de controle


def _weighted(digits: str, weights: tuple[int, ...]) -> int:
    return sum((ord(c) - 48) * w for c, w in zip(digits, weights))


def no_orgnr_ok(digits: str) -> bool:
    """Numero d'organisation norvegien : 9 chiffres, debut 8 ou 9, modulo 11."""
    if len(digits) != 9 or digits[0] not in "89":
        return False
    check = (11 - _weighted(digits, _NO_WEIGHTS) % 11) % 11
    return check != 10 and check == ord(digits[8]) - 48


def fi_business_id_ok(body: str, check: str) -> bool:
    """Y-tunnus finlandais : 7 chiffres + cle modulo 11."""
    rest = _weighted(body, _FI_WEIGHTS) % 11
    if rest == 1:
        return False
    return (0 if rest == 0 else 11 - rest) == ord(check) - 48


def cz_ico_ok(digits: str) -> bool:
    """ICO tcheque : 8 chiffres, cle modulo 11."""
    if len(digits) != 8:
        return False
    return (11 - _weighted(digits, _CZ_WEIGHTS) % 11) % 10 == ord(digits[7]) - 48


def pl_nip_ok(digits: str) -> bool:
    """NIP polonais : 10 chiffres, cle modulo 11 (10 = numero impossible)."""
    if len(digits) != 10:
        return False
    return _weighted(digits, _NIP_WEIGHTS) % 11 == ord(digits[9]) - 48


# ----------------------------------------------------------------- validation


@dataclass(frozen=True)
class Query:
    """Cible validee : mode, registre vise (numero) et terme envoye."""

    mode: str
    register: str
    term: str


def _clean(raw: object, limit: int = MAX_VALUE_LEN) -> str:
    """Chaine sans caractere de controle, espaces reduits, longueur bornee."""
    if not isinstance(raw, str):
        return ""
    text = "".join(" " if unicodedata.category(c).startswith("C") else c for c in raw)
    return " ".join(text.split())[:limit].strip()


def fold_name(raw: str) -> str:
    """Nom compare sans casse, sans accent ni ponctuation."""
    decomposed = unicodedata.normalize("NFKD", raw)
    kept = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join("".join(c if c.isalnum() else " " for c in kept.casefold()).split())


def looks_like_identifier(text: str) -> bool:
    """Vrai si un texte libre a la forme d'un identifiant, pas d'un nom.

    Le module est propose sur les fiches « identifiant unique » : un compte
    bancaire, une plaque, un numero de piece, une adresse de portefeuille ou
    un nom d'hote ne doit jamais partir comme « nom » vers un registre ou un
    index.
    """
    tokens = text.split()
    if any(len(tok) > MAX_NAME_TOKEN_LEN for tok in tokens):
        return True
    # « Securite sociale : 1 85 05 78 006 084 36 » : six chiffres groupes,
    # meme apres un libelle.
    if _SPACED_DIGIT_RUN_RE.search(text):
        return True
    # « Plaque AB 123 CD », « Passeport n° 18 AV 12345 » : plaque ou passeport
    # francais coupe par des espaces (decision du proprietaire, 30/11).
    if _PLATE_SIV_RE.search(text) or _FR_PASSPORT_RE.search(text):
        return True
    digits = sum(c.isdigit() for c in text)
    letters = sum(c.isalpha() for c in text)
    # « GB29 NWBK 6016 1331 9268 19 » : surtout des chiffres.
    if digits > MAX_NAME_DIGITS and digits > letters:
        return True
    for tok in tokens:
        tok_digits = sum(c.isdigit() for c in tok)
        # « AB1234 », « AB-123-CD », « 12AB34567 » : lettres et chiffres meles.
        if tok_digits > MAX_MIXED_TOKEN_DIGITS and any(c.isalpha() for c in tok):
            return True
    # « exemple.example », « prenom.nom » : nom d'hote ou identifiant pointe.
    if len(tokens) == 1 and _WEB_HOST_RE.match(text.lower()):
        return True
    return False


def _guard_probe(text: str) -> str:
    """Texte que la garde des noms controle ; le texte envoye ne change pas.

    Chaque caractere prend sa forme de compatibilite quand elle tient en un
    caractere (NFKC : pleine largeur, exposants...). Les marques combinantes
    et les remplissages invisibles sont retires ; les tirets et les autres
    separateurs prennent leur forme ASCII ; les chiffres de toute ecriture
    (arabes-indiens...) deviennent 0-9. Sans cela, un numero ecrit autrement
    contournerait la garde.
    """
    out: list[str] = []
    for c in text:
        folded = unicodedata.normalize("NFKC", c)
        if len(folded) == 1:
            c = folded
        cat = unicodedata.category(c)
        if cat in ("Mn", "Me") or ord(c) in _GUARD_FILLERS:
            continue
        if cat == "Pd":
            c = "-"
        elif cat == "Pc":
            c = "_"
        elif c.isdigit():
            c = str(unicodedata.digit(c, c))
        out.append(_GUARD_SEPARATORS.get(ord(c), c))
    return "".join(out)


def _number_query(compact: str) -> Optional[Query]:
    """Numero reconnu -> Query ; "" si ce n'est pas un numero ; None si refuse."""
    bare = compact.replace("-", "")
    m = _FI_TYPED_RE.match(compact) or _FI_VAT_RE.match(bare)
    if m is not None:
        if not fi_business_id_ok(m.group(1), m.group(2)):
            return None
        return Query(MODE_NUMBER, REG_FI, f"{m.group(1)}-{m.group(2)}")

    m = _NO_PREFIXED_RE.match(bare) or _NO_MVA_RE.match(bare)
    if m is not None:
        return Query(MODE_NUMBER, REG_NO, m.group(1)) if no_orgnr_ok(m.group(1)) else None
    m = _CZ_PREFIXED_RE.match(bare)
    if m is not None:
        return Query(MODE_NUMBER, REG_CZ, m.group(1)) if cz_ico_ok(m.group(1)) else None
    m = _PL_NIP_PREFIXED_RE.match(bare)
    if m is not None:
        return Query(MODE_NUMBER, REG_PL_NIP, m.group(1)) if pl_nip_ok(m.group(1)) else None
    m = _PL_KRS_PREFIXED_RE.match(bare)
    if m is not None:
        return Query(MODE_NUMBER, REG_PL_KRS, m.group(1).zfill(10))

    if not _DIGITS_RE.match(bare):
        return Query("", "", "")  # pas un numero : au tour du nom
    # Chiffres seuls : jamais envoyes, meme quand une cle etrangere passe (B5).
    # Un SIREN, un telephone ou un numero de compte ne doit pas partir vers
    # un registre que l'utilisateur n'a pas nomme.
    return None


def parse_query(value: object) -> Optional[Query]:
    """Valeur brute -> Query, ou None si le module ne sait pas la traiter.

    Numero : seulement avec le prefixe de son pays (``_number_query``).

    Nom : seulement un texte qui en a la forme. Refuse, sans requete : valeur
    sans lettre, six chiffres de suite ou six chiffres groupes (meme coupes
    par des espaces, points, barres ou tirets, meme apres un libelle), forme
    de TVA etrangere ou de LEI (avec ou sans le mot « LEI » devant), et tout
    ce que looks_like_identifier reconnait. Les controles lisent la sonde de
    _guard_probe : chiffres et separateurs de toute ecriture (pleine largeur,
    arabes-indiens, exposants, tirets Unicode...) ramenes a l'ASCII, marques
    combinantes et remplissages invisibles retires ; le texte envoye reste
    celui de l'utilisateur.
    """
    if not isinstance(value, str) or len(value) > 4 * MAX_QUERY_LEN:
        return None
    if any(unicodedata.category(c).startswith("C") and not c.isspace() for c in value):
        return None
    text = " ".join(value.split())
    if not text or len(text) > MAX_QUERY_LEN:
        return None
    if "://" in text or "@" in text:
        return None
    if _DATE_SHAPE_RE.match(text):
        return None

    compact = _ID_SEPARATORS_RE.sub("", text).upper()
    numbered = _number_query(compact)
    if numbered is None:
        return None
    if numbered.mode == MODE_NUMBER:
        if numbered.register == REG_NO and _NUMBER_ABBREV_RE.match(text):
            return None  # « No. » / « No: » = « numero » : pays non nomme
        return numbered

    # Nom libre. Une valeur qui ressemble a l'identifiant d'un autre registre
    # (longue suite de chiffres, LEI) n'est jamais envoyee comme un nom.
    if len(text) < MIN_NAME_LEN or not any(c.isalpha() for c in text):
        return None
    # Les controles portent sur la sonde (chiffres 0-9, separateurs ASCII) ;
    # le texte envoye reste celui de l'utilisateur.
    probe = _guard_probe(text)
    bare = _ID_SEPARATORS_RE.sub("", probe).upper().replace("-", "")
    # « LEI » suivi d'une forme de LEI : ni un numero ni un nom.
    if bare.startswith("LEI") and _LEI_SHAPE_RE.match(bare[3:]):
        return None
    if (_LONG_DIGIT_RUN_RE.search(probe) or _FOREIGN_ID_RE.match(bare)
            or _LEI_SHAPE_RE.match(bare) or looks_like_identifier(probe)):
        return None
    if len(fold_name(text).replace(" ", "")) < 2:
        return None
    return Query(MODE_NAME, "", text)


def _retry_after(raw: object) -> float:
    """Delai annonce par le service, borne ; 60 s si absent ou illisible."""
    try:
        delay = float(str(raw))
    except (TypeError, ValueError):
        return 60.0
    if not math.isfinite(delay):
        return 60.0
    return min(max(0.0, delay), MAX_RETRY_AFTER_S)


# -------------------------------------------------------------------- lecture


def _dict(raw: object) -> dict:
    return raw if isinstance(raw, dict) else {}


def _list(raw: object) -> list:
    return raw[:MAX_ROWS_READ] if isinstance(raw, list) else []


def _iso_date(raw: object) -> str:
    return raw if isinstance(raw, str) and _DATE_RE.match(raw) else ""


def _website(raw: object) -> str:
    """Adresse de site -> « https://hote » en minuscules, ou chaine vide."""
    text = _clean(raw, 260).lower()
    for prefix in ("https://", "http://"):
        if text.startswith(prefix):
            text = text[len(prefix):]
    host = text.split("/", 1)[0].split("?", 1)[0]
    if not host.isascii() or not _WEB_HOST_RE.match(host):
        return ""
    return "https://" + host


@dataclass(frozen=True)
class Record:
    """Fiche lue dans un registre, deja nettoyee."""

    register: str
    number: str            # numero tel que le registre l'ecrit
    name: str
    url: str               # adresse publique de la fiche (jamais requetee ici)
    identifiers: tuple[str, ...] = ()
    address: str = ""
    city: str = ""
    status: str = ""
    activity: str = ""
    website: str = ""
    sole_trader: bool = False


def _no_address(raw: object) -> tuple[str, str]:
    addr = _dict(raw)
    lines = [_clean(x, 120) for x in _list(addr.get("adresse"))[:3]]
    city = _clean(addr.get("poststed"), 80)
    town = " ".join(p for p in (_clean(addr.get("postnummer"), 12), city) if p)
    parts = [p for p in (*lines, town) if p]
    if not parts:
        return "", city
    country = _clean(addr.get("land"), 60)
    if country:
        parts.append(country)
    return ", ".join(parts)[:MAX_VALUE_LEN], city


def _no_record(raw: object) -> Optional[Record]:
    unit = _dict(raw)
    number = unit.get("organisasjonsnummer")
    if not isinstance(number, str) or not no_orgnr_ok(number):
        return None
    name = _clean(unit.get("navn"), 200)
    if not name:
        return None
    # Echec ferme : sans code de forme lisible, la fiche peut etre celle d'une
    # personne physique ; elle est traitee comme un entrepreneur individuel.
    form_code = _dict(unit.get("organisasjonsform")).get("kode")
    sole = (not isinstance(form_code, str) or not form_code.strip()
            or form_code.strip() == _NO_SOLE_TRADER)
    address, city = _no_address(unit.get("forretningsadresse"))
    if unit.get("konkurs") is True:
        status = "en faillite"
    elif unit.get("underTvangsavviklingEllerTvangsopplosning") is True:
        status = "en liquidation forcée"
    elif unit.get("underAvvikling") is True:
        status = "en liquidation"
    elif _iso_date(unit.get("slettedato")):
        status = f"radiée ({unit['slettedato']})"
    else:
        status = "enregistrée"
    trade = _dict(unit.get("naeringskode1"))
    code = trade.get("kode")
    activity = ""
    if isinstance(code, str) and _CODE_RE.match(code):
        label = _clean(trade.get("beskrivelse"), 160)
        activity = f"{code} {label}".strip()
    return Record(
        register=REG_NO, number=number, name=name,
        url=f"{NO_UNIT_URL}/{number}",
        identifiers=(f"NO {number}",),
        address="" if sole else address, city="" if sole else city,
        status=status, activity=activity,
        website=_website(unit.get("hjemmeside")), sole_trader=sole,
    )


def _fi_description(raw: object) -> str:
    """Libelle d'une liste ``descriptions`` : anglais, sinon finnois, sinon le premier."""
    rows = [_dict(d) for d in _list(raw)]
    for lang in ("3", "1"):
        for row in rows:
            if row.get("languageCode") == lang:
                text = _clean(row.get("description"), 160)
                if text:
                    return text
    return _clean(rows[0].get("description"), 160) if rows else ""


def _fi_current(rows: list) -> Optional[dict]:
    """Entree en vigueur d'une liste datee (sans date de fin, sinon version 1)."""
    dicts = [r for r in rows if isinstance(r, dict)]
    for row in dicts:
        if not row.get("endDate"):
            return row
    for row in dicts:
        if row.get("version") == 1:
            return row
    return dicts[0] if dicts else None


def _fi_address(raw: object) -> tuple[str, str]:
    rows = [r for r in _list(raw) if isinstance(r, dict)]
    # Type 1 : adresse de visite ; a defaut l'adresse postale. Le champ « co »
    # (chez une personne) n'est jamais lu.
    rows.sort(key=lambda r: r.get("type") != 1)
    for row in rows:
        street = " ".join(p for p in (_clean(row.get("street"), 120),
                                      _clean(row.get("buildingNumber"), 12),
                                      _clean(row.get("entrance"), 8)) if p)
        offices = [_dict(o) for o in _list(row.get("postOffices"))]
        offices.sort(key=lambda o: o.get("languageCode") != "1")
        city = _clean(offices[0].get("city"), 80) if offices else ""
        town = " ".join(p for p in (_clean(row.get("postCode"), 12), city) if p)
        parts = [p for p in (street, town) if p]
        if parts:
            return ", ".join(parts)[:MAX_VALUE_LEN], city
    return "", ""


def _fi_record(raw: object) -> Optional[Record]:
    company = _dict(raw)
    number = _dict(company.get("businessId")).get("value")
    if not isinstance(number, str):
        return None
    m = _FI_ID_RE.match(number)
    if m is None or not fi_business_id_ok(m.group(1), m.group(2)):
        return None
    # Type "1" : raison sociale (les autres types sont des enseignes annexes).
    names = [n for n in _list(company.get("names")) if _dict(n).get("type") == "1"]
    current = _fi_current(names)
    name = _clean(current.get("name"), 200) if current else ""
    if not name:
        return None

    form = _fi_current(_list(company.get("companyForms"))) or {}
    # Tous les libelles de la forme (finnois, suedois, anglais) sont compares.
    form_labels = " | ".join(
        _clean(_dict(d).get("description"), 160) for d in _list(form.get("descriptions"))
    ).casefold()
    # Sans forme juridique connue, la fiche peut etre celle d'une personne
    # physique : elle est traitee comme un entrepreneur individuel (ni
    # adresse, ni candidat d'une recherche par nom).
    sole = (not isinstance(form.get("type"), str) or not form.get("type")
            or form.get("type") == _FI_SOLE_TRADER
            or any(word in form_labels for word in _FI_SOLE_TRADER_WORDS))

    ended = _iso_date(company.get("endDate"))
    situations = [_dict(s).get("type") for s in _list(company.get("companySituations"))]
    known = [_FI_SITUATIONS[s] for s in situations if isinstance(s, str) and s in _FI_SITUATIONS]
    if ended:
        status = f"radiée ({ended})"
    elif known:
        status = known[0]
    else:
        status = "enregistrée"

    line = _dict(company.get("mainBusinessLine"))
    code = line.get("type")
    activity = ""
    if isinstance(code, str) and _CODE_RE.match(code):
        activity = f"{code} {_fi_description(line.get('descriptions'))}".strip()
    address, city = _fi_address(company.get("addresses"))
    return Record(
        register=REG_FI, number=number, name=name,
        url=f"{FI_COMPANIES_URL}?businessId={number}",
        identifiers=(f"FI {number}",),
        address="" if sole else address, city="" if sole else city,
        status=status, activity=activity,
        website=_website(_dict(company.get("website")).get("url")), sole_trader=sole,
    )


def _cz_natural_person(form: object) -> bool:
    """Forme juridique tcheque -> vrai si la fiche est (ou peut etre) celle
    d'une personne physique : son adresse, souvent un domicile, n'est alors
    jamais emise.

    Echec ferme, comme pour la Finlande : une forme absente, vide ou illisible
    est traitee comme une personne physique. Le code est accepte en texte
    (« 101 ») comme en nombre (101).
    """
    if isinstance(form, bool):
        return True
    if isinstance(form, int):
        form = str(form)
    if not isinstance(form, str):
        return True
    code = form.strip()
    if not _CZ_FORM_RE.match(code):
        return True
    return code.startswith(_CZ_NATURAL_PREFIX) or code in _CZ_NATURAL_FORMS


def _cz_record(raw: object) -> Optional[Record]:
    subject = _dict(raw)
    number = subject.get("ico")
    if not isinstance(number, str) or not cz_ico_ok(number):
        return None
    name = _clean(subject.get("obchodniJmeno"), 200)
    if not name:
        return None
    sole = _cz_natural_person(subject.get("pravniForma"))
    seat = _dict(subject.get("sidlo"))
    address = _clean(seat.get("textovaAdresa"))
    city = _clean(seat.get("nazevObce"), 80)

    ended = _iso_date(subject.get("datumZaniku"))
    primary = subject.get("primarniZdroj")
    state = ""
    if isinstance(primary, str) and primary.isalnum() and len(primary) <= 12:
        state = _dict(subject.get("seznamRegistraci")).get(
            "stavZdroje" + primary[:1].upper() + primary[1:])
    if ended:
        status = f"radiée ({ended})"
    elif state == "AKTIVNI":
        status = "enregistrée"
    elif state == "ZANIKLY":
        status = "radiée"
    else:
        status = ""

    activity = ""
    for key in ("czNace2008", "czNace"):
        codes = _list(subject.get(key))
        if codes and isinstance(codes[0], str) and _CODE_RE.match(codes[0]):
            activity = f"NACE {codes[0]}"
            break
    return Record(
        register=REG_CZ, number=number, name=name,
        url=f"{CZ_SUBJECT_URL}/{number}",
        identifiers=(f"CZ IČO {number}",),
        address="" if sole else address, city="" if sole else city,
        status=status, activity=activity, sole_trader=sole,
    )


def _pl_date(raw: object) -> str:
    m = _PL_DATE_RE.match(raw) if isinstance(raw, str) else None
    return f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else ""


def _pl_krs_record(raw: object, register_code: str) -> Optional[Record]:
    extract = _dict(_dict(raw).get("odpis"))
    header = _dict(extract.get("naglowekA"))
    number = header.get("numerKRS")
    if not isinstance(number, str) or not _DIGITS_RE.match(number) or len(number) != 10:
        return None
    data = _dict(extract.get("dane"))
    part1 = _dict(data.get("dzial1"))
    entity = _dict(part1.get("danePodmiotu"))
    name = _clean(entity.get("nazwa"), 200)
    if not name:
        return None

    identifiers = [f"PL KRS {number}"]
    ids = _dict(entity.get("identyfikatory"))
    nip = ids.get("nip")
    if isinstance(nip, str) and pl_nip_ok(nip):
        identifiers.append(f"PL NIP {nip}")
    regon = ids.get("regon")
    if isinstance(regon, str) and _DIGITS_RE.match(regon) and len(regon) in (9, 14):
        identifiers.append(f"PL REGON {regon[:9]}")

    seat = _dict(part1.get("siedzibaIAdres"))
    addr = _dict(seat.get("adres"))
    house = _clean(addr.get("nrDomu"), 12)
    flat = _clean(addr.get("nrLokalu"), 12)
    street = " ".join(p for p in (_clean(addr.get("ulica"), 120),
                                  f"{house}/{flat}" if house and flat else house) if p)
    city = _clean(addr.get("miejscowosc"), 80)
    town = " ".join(p for p in (_clean(addr.get("kodPocztowy"), 12), city) if p)
    parts = [p for p in (street, town) if p]
    address = ""
    if parts:
        country = _clean(addr.get("kraj"), 60)
        address = ", ".join([*parts, country] if country else parts)[:MAX_VALUE_LEN]

    # Dzial 6 : liquidation, faillite, restructuration (noms de cles non
    # verifies sur une fiche reelle : recherche par fragment, voir README).
    status = ""
    for key, value in _dict(data.get("dzial6")).items():
        if not isinstance(key, str) or not value:
            continue
        folded = key.casefold()
        status = next((label for frag, label in _PL_SECTION6 if frag in folded), status)
        if status:
            break
    if not status:
        since = _pl_date(header.get("dataRejestracjiWKRS"))
        status = f"inscrite au KRS ({since})" if since else "inscrite au KRS"

    activity = ""
    main = _list(_dict(_dict(data.get("dzial3")).get("przedmiotDzialalnosci"))
                 .get("przedmiotPrzewazajacejDzialalnosci"))
    if main:
        first = _dict(main[0])
        code = ".".join(c for c in (first.get("kodDzial"), first.get("kodKlasa"),
                                    first.get("kodPodklasa"))
                        if isinstance(c, str) and c.isalnum() and len(c) <= 3)
        activity = f"{code} {_clean(first.get('opis'), 160)}".strip()
    # dzial2 (organes, personnes) et l'adresse de messagerie ne sont jamais lus.
    return Record(
        register=REG_PL_KRS, number=number, name=name,
        url=f"{PL_KRS_URL}/{number}?rejestr={register_code}&format=json",
        identifiers=tuple(identifiers), address=address, city=city,
        status=status, activity=activity,
        website=_website(seat.get("adresStronyInternetowej")),
    )


def _pl_nip_record(raw: object, url: str) -> Optional[Record]:
    subject = _dict(_dict(_dict(raw).get("result")).get("subject"))
    number = subject.get("nip")
    if not isinstance(number, str) or not pl_nip_ok(number):
        return None
    name = _clean(subject.get("name"), 200)
    if not name:
        return None
    identifiers = [f"PL NIP {number}"]
    krs = subject.get("krs")
    # Sans numero KRS, le sujet peut etre un entrepreneur individuel : son
    # adresse n'est pas remontee.
    registered = isinstance(krs, str) and _DIGITS_RE.match(krs) is not None and len(krs) == 10
    if registered:
        identifiers.append(f"PL KRS {krs}")
    regon = subject.get("regon")
    if isinstance(regon, str) and _DIGITS_RE.match(regon) and len(regon) in (9, 14):
        identifiers.append(f"PL REGON {regon[:9]}")
    address = ""
    if registered:
        address = _clean(subject.get("workingAddress")) or _clean(subject.get("residenceAddress"))
    vat = subject.get("statusVat")
    # pesel, accountNumbers, representatives, authorizedClerks et partners ne
    # sont jamais lus.
    return Record(
        register=REG_PL_NIP, number=number, name=name, url=url,
        identifiers=tuple(identifiers), address=address,
        status=_PL_VAT_STATUS.get(vat, "") if isinstance(vat, str) else "",
        sole_trader=not registered,
    )


# --------------------------------------------------------------------- module


class _SourceSkipped(Exception):
    """Un registre n'a pas pu repondre : il est ecarte, la recherche continue."""

    def __init__(self, label: str, *, blocked: Optional[BlockedReason] = None,
                 retry_after_s: Optional[float] = None) -> None:
        super().__init__(label)
        self.label = label
        self.blocked = blocked
        self.retry_after_s = retry_after_s


class Module(BaseModule):
    """Une entreprise par numero ou par nom dans plusieurs registres nationaux."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SLUG)

    def accepts_target(self, target: "Target") -> bool:
        return parse_query(getattr(target, "value", None)) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque appel est reserve a la recherche.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _get(self, register: str, url: str, params: Optional[dict[str, str]],
             ctx: "Context") -> Optional[tuple[dict, str]]:
        """Une requete GET. (objet JSON, empreinte), ou None (fiche inconnue).

        Leve _SourceSkipped : quota, blocage, erreur du service, reponse
        illisible. Le quota est teste AVANT le detecteur de blocage.
        """
        ctx.check_cancel()
        try:
            resp = ctx.http_session.get(url, params=params, timeout=REQUEST_TIMEOUT_S)
        except BlockedByTarget as exc:  # robots.txt du registre
            raise _SourceSkipped("refus (robots.txt)", blocked=exc.reason) from exc
        except TransientError as exc:   # reseau, delai, reponse trop grosse
            raise _SourceSkipped("erreur réseau", retry_after_s=exc.retry_after_s) from exc
        status = resp.status_code
        if status == 429:
            raise _SourceSkipped(
                "quota", retry_after_s=_retry_after(resp.headers.get("Retry-After")))
        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT:
                raise _SourceSkipped(
                    "quota", retry_after_s=_retry_after(resp.headers.get("Retry-After")))
            raise _SourceSkipped("bloqué", blocked=reason)
        if status in (400, 404, 410, 422):
            # Numero inconnu, radie (410) ou refuse par le service.
            return None
        if status == 401:
            raise _SourceSkipped("bloqué", blocked=BlockedReason.LOGIN_REQUIRED)
        if status == 403:
            raise _SourceSkipped("bloqué", blocked=BlockedReason.WALL_403)
        if status != 200:
            raise _SourceSkipped(f"erreur {status}", retry_after_s=2.0 if status >= 500 else None)
        try:
            payload = json.loads(resp.text)
        except (ValueError, RecursionError) as exc:
            raise _SourceSkipped("réponse illisible") from exc
        if not isinstance(payload, dict):
            raise _SourceSkipped("réponse illisible")
        return payload, Finding.evidence_hash(resp.content)

    # -------------------------------------------------------- registres

    def _by_number(self, query: Query, ctx: "Context") -> tuple[list[Record], str]:
        """Fiche du registre vise, seulement si elle porte le numero demande."""
        register, number = query.register, query.term
        record: Optional[Record] = None
        evidence = ""
        if register == REG_NO:
            got = self._get(register, f"{NO_UNIT_URL}/{number}", None, ctx)
            if got is not None:
                record, evidence = _no_record(got[0]), got[1]
        elif register == REG_FI:
            got = self._get(register, FI_COMPANIES_URL, {"businessId": number}, ctx)
            if got is not None:
                evidence = got[1]
                rows = (_fi_record(r) for r in _list(got[0].get("companies")))
                record = next((r for r in rows if r is not None and r.number == number), None)
        elif register == REG_CZ:
            got = self._get(register, f"{CZ_SUBJECT_URL}/{number}", None, ctx)
            if got is not None:
                record, evidence = _cz_record(got[0]), got[1]
        elif register == REG_PL_KRS:
            # Registre des entrepreneurs (P), puis celui des associations (S).
            for code in ("P", "S"):
                got = self._get(register, f"{PL_KRS_URL}/{number}",
                                {"rejestr": code, "format": "json"}, ctx)
                if got is not None:
                    record, evidence = _pl_krs_record(got[0], code), got[1]
                    break
        elif register == REG_PL_NIP:
            day = ctx.now().strftime("%Y-%m-%d")
            url = f"{PL_NIP_URL}/{number}"
            got = self._get(register, url, {"date": day}, ctx)
            if got is not None:
                record, evidence = _pl_nip_record(got[0], f"{url}?date={day}"), got[1]
        if record is None or record.number != number:
            return [], evidence
        return [record], evidence

    def _by_name(self, register: str, name: str, ctx: "Context") -> tuple[list[Record], str]:
        """Candidats d'un registre pour un nom : jamais un entrepreneur individuel."""
        wanted = fold_name(name)
        words = set(wanted.split())
        if register == REG_NO:
            got = self._get(register, NO_UNIT_URL, {"navn": name, "size": NO_NAME_PAGE_SIZE}, ctx)
            if got is None:
                return [], ""
            rows = [_no_record(r) for r in _list(_dict(got[0].get("_embedded")).get("enheter"))]
            # Chaque mot saisi doit figurer dans le nom du candidat.
            kept = [r for r in rows if r is not None and not r.sole_trader
                    and words <= set(fold_name(r.name).split())]
        else:
            got = self._get(register, FI_COMPANIES_URL, {"name": name}, ctx)
            if got is None:
                return [], ""
            rows = [_fi_record(r) for r in _list(got[0].get("companies"))]
            # Finlande : nom EXACT seulement (un mot courant renvoie des centaines de fiches).
            kept = [r for r in rows if r is not None and not r.sole_trader
                    and fold_name(r.name) == wanted]
        seen: set[str] = set()
        unique = [r for r in kept if not (r.number in seen or seen.add(r.number))]
        unique.sort(key=lambda r: fold_name(r.name) != wanted)
        return unique[:NAME_CANDIDATES], got[1]

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        query = parse_query(target.value)
        if query is None:
            return
        by_number = query.mode == MODE_NUMBER
        plan = (query.register,) if by_number else NAME_REGISTERS
        started = ctx.now()
        answered: list[str] = []
        skipped: list[tuple[str, _SourceSkipped]] = []

        for register in plan:
            ctx.check_cancel()
            if answered or skipped:
                if (ctx.now() - started).total_seconds() > SOURCE_DEADLINE_S:
                    skipped.append((register, _SourceSkipped("temps écoulé")))
                    continue
            try:
                if by_number:
                    records, evidence = self._by_number(query, ctx)
                else:
                    records, evidence = self._by_name(register, query.term, ctx)
            except _SourceSkipped as exc:
                ctx.logger.warning("company_registries_source_skipped", status=exc.label)
                skipped.append((register, exc))
                continue
            answered.append(register)
            now = ctx.now()
            for record in records:
                if by_number:
                    yield from self._record_findings(record, evidence, now)
                else:
                    yield self._candidate_finding(record, query.term, evidence, now)

        if not answered:
            # Aucun registre n'a repondu : blocage si tous sont bloques,
            # sinon erreur passagere (quota, reseau).
            reasons = [exc.blocked for _, exc in skipped]
            if reasons and all(r is not None for r in reasons):
                raise BlockedByTarget(
                    reasons[0], detail=", ".join(HOSTS[reg] for reg, _ in skipped))
            first = next(exc for _, exc in skipped if exc.blocked is None)
            raise TransientError(
                "rate_limit" if first.label == "quota" else first.label,
                retry_after_s=first.retry_after_s,
            )
        if skipped and target.value.strip() != PROBE_SENTINEL:
            yield self._summary(answered, skipped, ctx)

    # --------------------------------------------------------- findings

    def _record_findings(self, record: Record, evidence: str, now: Any) -> Iterator[Finding]:
        breakdown = {"api_200": 0.5, "number_match": 0.4}

        def finding(field: str, value: str) -> Finding:
            return Finding(
                site=HOSTS[record.register], url=record.url, field=field, value=value,
                confidence=0.9, source="", fetched_at=now, raw_evidence=evidence,
                confidence_breakdown=breakdown, rgpd_basis=_BASIS,
            )

        yield finding("company", record.name)
        for identifier in record.identifiers:
            yield finding("registration_number", identifier)
        if record.address and not record.sole_trader:
            yield finding("location", record.address)
        if record.status:
            yield finding("status", record.status)
        if record.activity:
            yield finding("activity", record.activity[:MAX_VALUE_LEN])
        if record.website:
            yield finding("website", record.website)

    def _candidate_finding(self, record: Record, name: str, evidence: str, now: Any) -> Finding:
        """« NOM — NO 900000014 — VILLE » : tout ce qu'un candidat laisse sur la fiche."""
        line = f"{record.name[:120]} — {record.identifiers[0]}"
        if record.city:
            line += f" — {record.city}"
        exact = fold_name(record.name) == fold_name(name)
        return Finding(
            site=HOSTS[record.register], url=record.url, field="company_match",
            value=line[:MAX_VALUE_LEN], confidence=0.5 if exact else 0.35,
            source="", fetched_at=now, raw_evidence=evidence,
            confidence_breakdown=(
                {"api_200": 0.3, "name_exact": 0.2} if exact
                else {"api_200": 0.3, "name_partial": 0.05}
            ),
            rgpd_basis=_BASIS,
        )

    def _summary(self, answered: list[str], skipped: list[tuple[str, _SourceSkipped]],
                 ctx: "Context") -> Finding:
        now = ctx.now()
        asked = ", ".join(LABELS[r] for r in answered)
        missing = ", ".join(f"{LABELS[r]} ({exc.label})" for r, exc in skipped)
        value = (f"{now.strftime('%Y-%m-%d %H:%M')} UTC — registres interrogés : {asked}"
                 f" · sans réponse : {missing} · recherche incomplète")
        return Finding(
            site=SLUG, url="", field="lookup_summary", value=value[:MAX_VALUE_LEN],
            confidence=0.5, source="", fetched_at=now,
            raw_evidence=Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=_BASIS_TECH,
        )

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("company_registries_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
