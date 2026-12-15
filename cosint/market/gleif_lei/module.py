"""Legal Entity Identifier (LEI) — module optionnel du Market COSINT (kind meta).

Interroge l'index mondial public des identifiants d'entite juridique tenu par
la GLEIF, sans cle et en lecture seule, en UNE requete par cible :

- la cible a la forme d'un LEI (vingt caracteres alphanumeriques, cle de
  controle ISO 17442 valide ; points, tirets, deux-points et soulignes
  ignores), precedee du mot ``LEI`` (espaces compris), ou ecrite d'un seul
  bloc avec au moins une lettre, sans etre faite de lettres puis seulement
  de chiffres ni etre un IBAN valide : ``GET /api/v1/lei-records/{lei}`` ;
- sinon, et seulement si la cible a la forme d'un nom, recherche plein texte :
  ``GET /api/v1/lei-records?filter[fulltext]={nom}&page[size]=3`` ;
- sinon, aucune requete. Le module est propose sur les fiches « identifiant
  unique » : un SIREN, un IBAN, un numero de piece ou de telephone, une
  valeur sans lettre ou une forme de LEI a cle fausse ne part pas a la
  GLEIF. Six chiffres groupes, meme coupes par des espaces, points, barres
  ou tirets (quelle que soit leur ecriture) et meme apres un libelle, ne
  partent jamais comme nom. Un LEI ecrit avec des espaces, ou fait de
  lettres puis seulement de chiffres, se saisit avec le mot ``LEI`` devant.
  La garde reste une heuristique : ses limites sont dans le README
  (« Limites »).

Ce que le module remonte, volontairement peu de choses :

- une fiche ``company`` par enregistrement (trois au plus) ;
- une ligne de detail ``lei_record`` par enregistrement, qui se suffit a
  elle-meme (nom, LEI, numero de registre, juridiction, statuts, creation,
  adresse legale) : plusieurs lignes restent lisibles cote a cote ;
- ``location`` et ``country`` uniquement quand le resultat est sans
  ambiguite (un seul enregistrement) ; une recherche par nom qui renvoie
  plusieurs candidats ne cree pas une adresse et un pays par candidat ;
- ``lei_matches`` quand l'index contient plus de candidats que ceux montres.

L'adresse d'un entrepreneur individuel n'est jamais remontee. Les societes
meres (seconde requete) ne sont pas interrogees.

Regles : reseau uniquement via ctx.http_session, ctx.is_blocked() avant tout
parsing, aucun retry/sleep cote module, valeur de cible validee ici (une
valeur non exploitable = aucune requete, aucun resultat).
"""
from __future__ import annotations

import json
import re
import unicodedata
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedReason,
    Degraded,
    Finding,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

SITE = "api.gleif.org"
RECORDS_URL = "https://api.gleif.org/api/v1/lei-records"
# Crochets de filter[fulltext] et page[size] encodes (forme testee en reel).
SEARCH_QUERY = "?filter%5Bfulltext%5D={q}&page%5Bsize%5D={n}"

MAX_RECORDS = 3
REQUEST_TIMEOUT_S = 10.0
MIN_QUERY_LEN = 2
MAX_QUERY_LEN = 200
MAX_NAME_LEN = 200
MAX_ADDRESS_LEN = 300
MAX_DETAIL_LEN = 600
MAX_TOKEN_LEN = 64
MAX_RETRY_AFTER_S = 3600.0
# Au-dela, le total annonce n'est pas credible : il n'est pas affiche.
MAX_TOTAL = 100_000_000

_LEI_RE = re.compile(r"^[A-Z0-9]{18}[0-9]{2}$")
_ISO_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}")
_COUNTRY_RE = re.compile(r"^[A-Z]{2}$")
_CODE_RE = re.compile(r"^[A-Z0-9_\-]{1,40}$")
_BASIS = "donnee publique volontairement publiee"
_SOLE_PROPRIETOR = "SOLE_PROPRIETOR"


# ----------------------------------------------------------- validation


def _clean(raw: object, limit: int) -> str:
    """Texte sur une ligne : caracteres de controle retires, espaces reduits."""
    if not isinstance(raw, str):
        return ""
    text = "".join(c if c.isprintable() else " " for c in raw)
    return " ".join(text.split())[:limit].strip()


def is_valid_lei(value: str) -> bool:
    """Forme et cle de controle ISO 17442 (modulo 97 de l'ISO 7064)."""
    # fullmatch : "$" accepterait un saut de ligne final.
    if not _LEI_RE.fullmatch(value):
        return False
    digits = "".join(str(int(c, 36)) for c in value)
    return int(digits) % 97 == 1


# ------------------------------------------- garde des noms (copie, B5)
# Copie de company_registries/module.py (expressions, constantes,
# looks_like_identifier et _guard_probe) : aucun import n'est possible entre
# modules du Market (chacun est copie seul chez l'utilisateur). Toute
# modification se fait dans les trois fichiers (company_registries,
# gleif_lei, fr_company_registry) ; un test compare les copies
# (test_identifier_guard_matches_company_registries).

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
# Nom libre : au-dela, la valeur est un identifiant (compte, plaque, cle,
# portefeuille...) et ne part vers aucun registre.
MAX_NAME_TOKEN_LEN = 40
MAX_MIXED_TOKEN_DIGITS = 2
MAX_NAME_DIGITS = 4
_WEB_HOST_RE = re.compile(
    r"^(?=.{4,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\Z"
)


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


# ------------------------------------------------- fin de la copie

# Separateurs ignores dans un LEI saisi a la main (tirets typographiques
# U+2010 a U+2015 et signe moins compris, comme pour la garde des noms).
_LEI_SEPARATORS_RE = re.compile(
    r"[\s.:_\-\N{HYPHEN}-\N{HORIZONTAL BAR}\N{MINUS SIGN}]"
)
# Mot tolere devant : « LEI », « lei: », « L.E.I. ». Un mot entier, que
# ne suit aucune lettre : « Leila », « Leif » ou « Leipzig » ne sont pas ce
# mot, et ce qui les suit n'est pas lu comme un LEI.
_LEI_LABEL = "LEI"
_LEI_WORD_RE = re.compile(r"l\.?e\.?i\.?(?![^\W\d_])", re.IGNORECASE)
_IBAN_RE = re.compile(r"^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}\Z")
# « VISA4970205176194358 » : un libelle colle a un numero. Sans le mot
# « LEI » devant, cette forme n'est pas lue comme un LEI (D-B).
_LETTERS_THEN_DIGITS_RE = re.compile(r"[A-Z]+[0-9]+")


def looks_like_iban(value: str) -> bool:
    """Forme et cle de controle d'un IBAN (ISO 13616, modulo 97)."""
    if not _IBAN_RE.match(value):
        return False
    moved = value[4:] + value[:4]
    return int("".join(str(int(c, 36)) for c in moved)) % 97 == 1


def parse_target(value: object) -> Optional[tuple[str, str]]:
    """Cible -> ("lei", LEI) ou ("name", texte), None si non exploitable.

    Refuse : valeur vide ou trop courte, trop longue, sans lettre ni chiffre,
    caractere de controle, adresse web ou adresse de messagerie.

    LEI : cle ISO 17442 valide ; points, tirets, deux-points et soulignes
    ignores. Avec le mot « LEI » devant, tout LEI a cle valide est lu, espaces
    compris (« LEI 5299 00CO SINT TEST 0274 ») ; un mot entier, pas le debut
    de « Leila » ou de « Leipzig ». Sans ce mot, la valeur doit
    tenir en un seul bloc, sans espace, avoir une lettre, ne pas etre faite
    de lettres puis seulement de chiffres (libelle colle a un numero :
    « VISA4970… ») et ne pas etre un IBAN valide : une valeur de 20
    caracteres sur 97 passe la cle par hasard (carte SIM, compte, libelle
    suivi d'un numero).

    Nom : seulement un texte qui en a la forme. Refuse, sans requete : valeur
    sans lettre, six chiffres de suite ou six chiffres groupes (meme coupes
    par des espaces, points, barres ou tirets, meme apres un libelle),
    quelques lettres puis des chiffres, vingt caracteres en forme de LEI non
    lus comme LEI (cle fausse, ou plusieurs blocs sans le mot « LEI »), et
    tout ce que looks_like_identifier reconnait (compte, piece, plaque,
    telephone, nom d'hote, portefeuille...). Les controles lisent la sonde
    de _guard_probe : chiffres et separateurs de toute ecriture (pleine
    largeur, arabes-indiens, exposants, tirets Unicode...) ramenes a
    l'ASCII, marques combinantes et remplissages invisibles retires.
    """
    if not isinstance(value, str) or len(value) > 4 * MAX_QUERY_LEN:
        return None
    if any(not c.isprintable() and not c.isspace() for c in value):
        return None
    text = " ".join(value.split())
    if not MIN_QUERY_LEN <= len(text) <= MAX_QUERY_LEN:
        return None
    if "://" in text or "@" in text:
        return None
    if not any(c.isalnum() for c in text):
        return None
    compact = _LEI_SEPARATORS_RE.sub("", text).upper()
    # « LEI 5299… » : le mot tape devant vaut demande explicite (C2). Le mot
    # entier seulement : « Leila Exemplar 06 12… » n'est pas « LEI » suivi
    # d'un LEI, meme quand la suite passe la cle.
    if (_LEI_WORD_RE.match(text) and compact.startswith(_LEI_LABEL)
            and is_valid_lei(compact[len(_LEI_LABEL):])):
        return "lei", compact[len(_LEI_LABEL):]
    # Sans ce mot : cle valide, au moins une lettre, et pas un IBAN valide.
    # Un nombre de 20 chiffres sur 97 et un IBAN de 20 caracteres sur 97
    # passent la cle ISO 17442 (C3). Et un seul bloc, sans espace, qui n'est
    # pas fait de lettres puis seulement de chiffres (D-B) : un libelle suivi
    # d'un numero (« Visa 4970 2051 7619 4358 ») la passe aussi une fois
    # sur 97.
    if (len(text.split()) == 1 and is_valid_lei(compact)
            and any(c.isalpha() for c in compact)
            and not _LETTERS_THEN_DIGITS_RE.fullmatch(compact)
            and not looks_like_iban(compact)):
        return "lei", compact
    # Recherche plein texte : seulement ce qui a la forme d'un nom (B5).
    if not any(c.isalpha() for c in text):
        return None
    # Les controles portent sur la sonde (chiffres 0-9, separateurs ASCII) ;
    # le texte envoye reste celui de l'utilisateur.
    probe = _guard_probe(text)
    probe_compact = _LEI_SEPARATORS_RE.sub("", probe).upper()
    # « LEI » suivi d'une forme de LEI a cle fausse : ni un LEI ni un nom.
    if (probe_compact.startswith(_LEI_LABEL)
            and _LEI_RE.fullmatch(probe_compact[len(_LEI_LABEL):])):
        return None
    if (_LONG_DIGIT_RUN_RE.search(probe) or _FOREIGN_ID_RE.match(probe_compact)
            or _LEI_RE.fullmatch(probe_compact) or looks_like_identifier(probe)):
        return None
    return "name", text


def _retry_after(raw: object) -> float:
    try:
        wait = float(str(raw))
    except (TypeError, ValueError):
        return 60.0
    if wait != wait:  # NaN
        return 60.0
    return min(MAX_RETRY_AFTER_S, max(0.0, wait))


# -------------------------------------------------------------- lecture


def _dict(raw: object) -> dict:
    return raw if isinstance(raw, dict) else {}


def _code(raw: object) -> str:
    """Code ferme de l'index (statut, juridiction...) ou chaine vide."""
    return raw if isinstance(raw, str) and _CODE_RE.fullmatch(raw) else ""


def _address(addr: dict, country: str) -> str:
    """Adresse sur une ligne ; vide si l'index ne donne ni voie ni ville."""
    lines = addr.get("addressLines")
    parts = [_clean(x, 120) for x in lines[:4]] if isinstance(lines, list) else []
    town = " ".join(p for p in (_clean(addr.get("postalCode"), 20),
                                _clean(addr.get("city"), 80)) if p)
    parts = [p for p in (*parts, town) if p]
    if not parts:
        return ""
    if country:
        parts.append(country)
    return ", ".join(parts)[:MAX_ADDRESS_LEN]


class _Record:
    """Vue validee d'un enregistrement ``lei-records`` (None-safe)."""

    __slots__ = ("lei", "name", "address", "country", "summary")

    def __init__(self, lei: str, name: str, address: str, country: str,
                 summary: str) -> None:
        self.lei = lei
        self.name = name
        self.address = address
        self.country = country
        self.summary = summary


def _parse_record(raw: object) -> Optional[_Record]:
    attrs = _dict(_dict(raw).get("attributes"))
    lei = attrs.get("lei")
    if not isinstance(lei, str) or not _LEI_RE.fullmatch(lei):
        return None
    entity = _dict(attrs.get("entity"))
    name = _clean(_dict(entity.get("legalName")).get("name"), MAX_NAME_LEN)
    if not name:
        return None

    legal = _dict(entity.get("legalAddress"))
    # Entrepreneur individuel : le nom publie est celui d'une personne et
    # l'adresse peut etre un domicile. L'adresse n'est pas remontee.
    private = entity.get("category") == _SOLE_PROPRIETOR
    raw_country = legal.get("country")
    country = raw_country if isinstance(raw_country, str) and _COUNTRY_RE.fullmatch(raw_country) else ""
    address = "" if private else _address(legal, country)

    parts = [name, f"LEI {lei}"]
    reg_no = _clean(entity.get("registeredAs"), MAX_TOKEN_LEN)
    jurisdiction = _code(entity.get("jurisdiction"))
    if reg_no:
        parts.append(f"registry no. {reg_no}" + (f" ({jurisdiction})" if jurisdiction else ""))
    elif jurisdiction:
        parts.append(f"jurisdiction {jurisdiction}")
    status = _code(entity.get("status"))
    if status:
        parts.append(f"entity {status}")
    lei_status = _code(_dict(attrs.get("registration")).get("status"))
    if lei_status:
        parts.append(f"LEI status {lei_status}")
    created = entity.get("creationDate")
    if isinstance(created, str) and _ISO_DATE_RE.match(created):
        parts.append(f"created {created[:10]}")
    bics = attrs.get("bic")
    if isinstance(bics, list):
        codes = [c for c in (_code(b) for b in bics[:3]) if c]
        if codes:
            parts.append("BIC " + ", ".join(codes))
    if address:
        parts.append(address)
    elif country:
        parts.append(country)
    return _Record(lei, name, address, country, " | ".join(parts)[:MAX_DETAIL_LEN])


def _records(payload: object, wanted_lei: Optional[str]) -> list[_Record]:
    """Enregistrements valides, sans doublon de LEI, MAX_RECORDS au plus."""
    data = _dict(payload).get("data")
    rows = data if isinstance(data, list) else [data] if isinstance(data, dict) else []
    out: list[_Record] = []
    seen: set[str] = set()
    for raw in rows[:20]:
        rec = _parse_record(raw)
        if rec is None or rec.lei in seen:
            continue
        if wanted_lei is not None and rec.lei != wanted_lei:
            continue
        seen.add(rec.lei)
        out.append(rec)
        if len(out) >= MAX_RECORDS:
            break
    return out


def _total(payload: object) -> int:
    pagination = _dict(_dict(_dict(payload).get("meta")).get("pagination"))
    total = pagination.get("total")
    if not isinstance(total, int) or isinstance(total, bool):
        return 0
    return total if 0 < total <= MAX_TOTAL else 0


# --------------------------------------------------------------- module


class Module(BaseModule):
    """Recherche d'une entite juridique dans l'index mondial des LEI."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        # Valeur refusee hors ligne : le moteur n'appelle ni probe ni run.
        return parse_target(getattr(target, "value", None)) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque requete sert la recherche elle-meme.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _get_json(self, url: str, ctx: "Context") -> Optional[tuple[Any, str]]:
        """GET + classification : (json, empreinte), ou None sur 404."""
        resp = ctx.http_session.get(url, timeout=REQUEST_TIMEOUT_S)
        status = resp.status_code

        if status == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )
        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT:
                raise TransientError(
                    "rate_limit",
                    retry_after_s=_retry_after(resp.headers.get("Retry-After")),
                )
            raise Blocked(reason, detail=SITE)
        if status == 404:
            return None
        if status == 401:
            raise Blocked(BlockedReason.LOGIN_REQUIRED, detail=SITE)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=SITE)
        if status >= 500:
            raise TransientError(f"upstream {status}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status}")
        try:
            return json.loads(resp.text), Finding.evidence_hash(resp.content)
        except (ValueError, RecursionError) as exc:
            # ValueError couvre JSONDecodeError, UnicodeDecodeError et un entier
            # demesure ; RecursionError un document trop imbrique.
            raise Degraded(f"json invalide: {type(exc).__name__}") from exc

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        parsed = parse_target(target.value)
        if parsed is None:
            return
        mode, query = parsed
        by_lei = mode == "lei"
        if by_lei:
            url = f"{RECORDS_URL}/{query}"
        else:
            url = RECORDS_URL + SEARCH_QUERY.format(q=quote(query, safe=""), n=MAX_RECORDS)

        got = self._get_json(url, ctx)
        if got is None:
            return
        payload, evidence = got
        records = _records(payload, query if by_lei else None)
        if not records:
            return

        now = ctx.now()
        unique = len(records) == 1
        for rec in records:
            exact_name = (not by_lei) and rec.name.casefold() == query.casefold()
            if by_lei:
                confidence = 0.95
                breakdown = {"api_200": 0.4, "record_valid": 0.2, "lei_exact": 0.35}
            elif unique and exact_name:
                confidence = 0.85
                breakdown = {"api_200": 0.4, "record_valid": 0.2, "name_exact_unique": 0.25}
            else:
                # Recherche plein texte : un candidat, pas une identification.
                confidence = 0.6
                breakdown = {"api_200": 0.4, "record_valid": 0.2}
            record_url = f"{RECORDS_URL}/{rec.lei}"

            def finding(field: str, value: str) -> Finding:
                return Finding(
                    site=SITE, url=record_url, field=field, value=value,
                    confidence=confidence, source="", fetched_at=now,
                    raw_evidence=evidence, confidence_breakdown=breakdown,
                    rgpd_basis=_BASIS,
                )

            # Identifie (LEI exact, ou nom exact et seul resultat) : l'entite, son
            # adresse et son pays. Simple candidat d'une recherche plein texte :
            # UNE ligne autonome (nom, LEI, immatriculation) et rien d'autre, pour
            # ne rattacher ni entreprise, ni adresse, ni pays a l'entite cherchee.
            identified = by_lei or (unique and exact_name)
            if identified:
                yield finding("company", rec.name)
            yield finding("lei_record", rec.summary)
            if identified:
                if rec.address:
                    yield finding("location", rec.address)
                if rec.country:
                    yield finding("country", rec.country)

        total = _total(payload)
        if not by_lei and total > len(records):
            yield Finding(
                site=SITE, url=url, field="lei_matches",
                value=f"{total} ({len(records)} shown)",
                confidence=0.9, source="", fetched_at=now, raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.4, "pagination_total": 0.5},
                rgpd_basis="metadonnee technique",
            )

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("gleif_lei_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
