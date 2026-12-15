"""Annuaire des entreprises (France) — module optionnel du Market (kind meta).

Interroge l'API publique « Recherche d'entreprises » de l'Etat francais
(donnees INSEE Sirene + Registre national des entreprises, Licence Ouverte
2.0), sans cle et en lecture seule :

    GET https://recherche-entreprises.api.gouv.fr/search?q=...&page=1&per_page=N

Une seule requete par cible. La cible est soit un identifiant (SIREN a neuf
chiffres, SIRET a quatorze chiffres, numero de TVA francais), soit un nom
d'entreprise. Toute autre valeur (adresse e-mail, URL, suite de chiffres
d'une autre longueur, cle de controle fausse) ne declenche aucune requete :
le module rend zero resultat.

Le module etant propose sur les fiches « identifiant unique », un texte qui
a la forme d'un identifiant (IBAN, compte, numero de piece, telephone,
plaque, numero d'un registre etranger, LEI, nom d'hote, date, portefeuille)
n'est jamais envoye comme un nom : voir ``looks_like_identifier``, copie de
company_registries. Six chiffres groupes, meme coupes par des espaces,
points, barres ou tirets (quelle que soit leur ecriture) et meme apres un
libelle (« N° SIREN 900 000 308 », un telephone apres « Tel. »), ne partent
jamais comme nom : une societe dont le nom en contient se cherche par son
SIREN. Une plaque (« AB 123 CD ») ou un passeport francais (« 18 AV 12345 »)
coupes par des espaces non plus. Seul le mot « SIREN » ou « SIRET », en
tete, peut preceder le numero : « SIREN 000000018 », forme affichee dans
les lignes de candidats, se relance telle quelle.

Regles propres a cette source :
- une fiche dont ``statut_diffusion`` n'est pas « O » est ignoree ;
- les dates et annees de naissance des dirigeants ne sont jamais lues ;
- une recherche par nom donne des candidats (homonymes possibles), jamais
  une identification : chaque candidat tient dans UNE ligne de texte
  ``company_match`` (nom, SIREN, commune), confiance 0,5 au plus. Aucun
  identifiant, adresse ou dirigeant d'un candidat n'est emis comme s'il
  appartenait a l'entite cherchee : la fiche detaillee s'obtient en
  relancant le module sur le SIREN ;
- la fiche detaillee (SIREN, SIRET, TVA) cree peu d'entites : au plus cinq
  dirigeants en resultats « personne », la liste complete tient dans un
  seul champ texte ``officers`` ;
- entrepreneur individuel : l'adresse du siege est souvent le domicile de la
  personne ; ni adresse ni coordonnees ne sont emises.

Regles SDK : reseau uniquement via ctx.http_session, ctx.is_blocked() avant
tout parsing, aucun retry/sleep cote module.
"""
from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Iterator, Optional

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

SITE = "recherche-entreprises.api.gouv.fr"
SEARCH_URL = "https://recherche-entreprises.api.gouv.fr/search"
# Fiche publique lisible par un humain : sert de lien source, jamais requetee.
PUBLIC_PAGE = "https://annuaire-entreprises.data.gouv.fr/entreprise/{siren}"

REQUEST_TIMEOUT_S = 10.0
MAX_QUERY_LEN = 200
MIN_NAME_LEN = 3
NAME_RESULTS = 3
MAX_OFFICER_ENTITIES = 5
MAX_OFFICERS_LISTED = 20
MAX_VALUE_LEN = 300
MAX_LIST_LEN = 1500
MAX_RETRY_AFTER_S = 3600.0

MODE_IDENTIFIER = "identifier"
MODE_NAME = "name"

_BASIS = "donnee publique volontairement publiee"
_DIGITS_RE = re.compile(r"^[0-9]+\Z")
_SIREN_RE = re.compile(r"^[0-9]{9}\Z")
_SIRET_RE = re.compile(r"^[0-9]{14}\Z")
_VAT_RE = re.compile(r"^FR[0-9A-Z]{2}([0-9]{9})\Z")
_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")
_COORD_RE = re.compile(r"^-?[0-9]{1,3}(\.[0-9]+)?,-?[0-9]{1,3}(\.[0-9]+)?\Z")
_CODE_RE = re.compile(r"^[0-9A-Za-z.]{1,12}\Z")
# « SIREN 000000018 » (forme affichee dans les lignes de candidats),
# « Siret : … » : le mot seul en tete, puis le numero de sa longueur.
_LABELLED_ID_RE = re.compile(r"^(SIREN|SIRET) ?:? ?(.+)\Z", re.IGNORECASE | re.ASCII)
# Separateurs toleres dans un identifiant saisi a la main.
_ID_SEPARATORS_RE = re.compile(r"[\s.  _-]")
_STATUS_LABELS = {"A": "active", "C": "cessée"}
_NATURAL_PERSON = "personne physique"
_LEGAL_PERSON = "personne morale"
# Categorie juridique INSEE « entrepreneur individuel ».
_SOLE_TRADER_LEGAL_FORM = "1000"
# Separateurs retires avant de comparer un nom aux formes d'identifiant
# (memes separateurs que company_registries : blancs, point, deux-points,
# souligne, tiret).
_GUARD_COMPACT_RE = re.compile(r"[\s.:_\-]")
# Forme d'un LEI (ISO 17442) : identifiant d'un autre index, jamais un nom.
_LEI_SHAPE_RE = re.compile(r"^[A-Z0-9]{18}[0-9]{2}\Z")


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


@dataclass(frozen=True)
class Query:
    """Cible validee : mode de recherche, terme envoye, SIREN attendu."""

    mode: str
    term: str
    siren: str = ""


def luhn_ok(digits: str) -> bool:
    """Cle de Luhn (un SIREN valide la respecte toujours)."""
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = ord(ch) - 48
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _clean(raw: object, limit: int = MAX_VALUE_LEN) -> str:
    """Chaine sans caractere de controle, espaces reduits, longueur bornee."""
    if not isinstance(raw, str):
        return ""
    text = "".join(" " if unicodedata.category(c).startswith("C") else c for c in raw)
    return " ".join(text.split())[:limit]


def fold_name(raw: str) -> str:
    """Nom compare sans casse, sans accent ni ponctuation."""
    decomposed = unicodedata.normalize("NFKD", raw)
    kept = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^0-9a-z]+", " ", kept.casefold()).split())


def parse_query(value: object) -> Optional[Query]:
    """Valeur brute -> Query, ou None si le module ne sait pas la traiter.

    Identifiant : SIREN ou SIRET en chiffres ASCII (espaces, points, tirets
    et soulignes toleres), ou numero de TVA francais ; cle de Luhn du SIREN
    verifiee. Seul le SIREN part. Le mot « SIREN » ou « SIRET », seul en
    tete (deux-points tolere), peut preceder le numero : c'est la forme que
    le module affiche dans ses lignes de candidats ; le numero doit alors
    avoir la longueur du mot (neuf ou quatorze chiffres).

    Nom : seulement un texte qui en a la forme. Refuse, sans requete : valeur
    sans lettre, six chiffres de suite ou six chiffres groupes (meme coupes
    par des espaces, points, barres ou tirets, meme apres un libelle), forme
    de numero etranger ou de LEI (avec ou sans le mot « LEI » devant), et
    tout ce que looks_like_identifier reconnait (IBAN, piece, telephone,
    plaque, nom d'hote, portefeuille...). Les controles lisent la sonde de
    _guard_probe : chiffres et separateurs de toute ecriture (pleine largeur,
    arabes-indiens, exposants, tirets Unicode...) ramenes a l'ASCII, marques
    combinantes et remplissages invisibles retires ; le texte envoye reste
    celui de l'utilisateur. Une valeur qui contient un caractere de controle
    ou de mise en forme invisible (categorie C : espace sans chasse, trait
    d'union conditionnel...) est refusee entiere.
    """
    if not isinstance(value, str) or len(value) > 4 * MAX_QUERY_LEN:
        return None
    # Categorie C entiere, comme company_registries : un caractere de mise en
    # forme invisible glisse entre les chiffres couperait la suite de six.
    if any(unicodedata.category(c).startswith("C") and not c.isspace() for c in value):
        return None
    text = " ".join(value.split())
    if not text or len(text) > MAX_QUERY_LEN:
        return None
    if "://" in text or "@" in text:
        return None

    # « SIREN 000000018 » : relu tel que le module l'affiche. Un mot suivi
    # d'autre chose qu'un numero (« Siren Exemple ») reste un nom possible.
    labelled = _LABELLED_ID_RE.match(text)
    if labelled is not None:
        number = _ID_SEPARATORS_RE.sub("", labelled.group(2))
        if _DIGITS_RE.match(number):
            size = 9 if labelled.group(1).upper() == "SIREN" else 14
            if len(number) != size or not luhn_ok(number[:9]):
                return None
            return Query(MODE_IDENTIFIER, number[:9], number[:9])

    compact = _ID_SEPARATORS_RE.sub("", text)
    if _DIGITS_RE.match(compact):
        # Uniquement des chiffres : SIREN ou SIRET, rien d'autre.
        if not (_SIREN_RE.match(compact) or _SIRET_RE.match(compact)):
            return None
        siren = compact[:9]
        if not luhn_ok(siren):
            return None
        return Query(MODE_IDENTIFIER, siren, siren)
    vat = _VAT_RE.match(compact.upper())
    if vat is not None and compact.isascii():
        siren = vat.group(1)
        if not luhn_ok(siren):
            return None
        return Query(MODE_IDENTIFIER, siren, siren)

    # Nom libre (B5). Une valeur qui a la forme d'un identifiant (IBAN,
    # passeport, telephone, numero etranger, LEI...) n'est jamais envoyee
    # comme un nom.
    if len(text) < MIN_NAME_LEN or sum(1 for c in text if c.isalnum()) < 2:
        return None
    if not any(c.isalpha() for c in text):
        return None
    # Les controles portent sur la sonde (chiffres 0-9, separateurs ASCII) ;
    # le texte envoye reste celui de l'utilisateur.
    probe = _guard_probe(text)
    bare = _GUARD_COMPACT_RE.sub("", probe).upper()
    # « LEI » suivi d'une forme de LEI : ni un identifiant francais ni un nom.
    if bare.startswith("LEI") and _LEI_SHAPE_RE.match(bare[3:]):
        return None
    if (_LONG_DIGIT_RUN_RE.search(probe) or _FOREIGN_ID_RE.match(bare)
            or _LEI_SHAPE_RE.match(bare) or looks_like_identifier(probe)):
        return None
    return Query(MODE_NAME, text)


def _retry_after(raw: object) -> float:
    """Delai annonce par le service, borne ; 60 s si absent ou illisible."""
    try:
        delay = float(str(raw))
    except (TypeError, ValueError):
        return 60.0
    if not math.isfinite(delay):
        return 60.0
    return min(max(0.0, delay), MAX_RETRY_AFTER_S)


def _diffusible(record: Any) -> bool:
    """Fiche exploitable : objet, diffusion « O », SIREN bien forme."""
    return (
        isinstance(record, dict)
        and record.get("statut_diffusion") == "O"
        and isinstance(record.get("siren"), str)
        and _SIREN_RE.match(record["siren"]) is not None
    )


def _names(record: dict) -> set[str]:
    out = set()
    for key in ("nom_complet", "nom_raison_sociale", "sigle"):
        folded = fold_name(_clean(record.get(key)))
        if folded:
            out.add(folded)
    return out


def _sole_trader(record: dict) -> bool:
    """Entrepreneur individuel : le siege est souvent le domicile de la personne."""
    extra = record.get("complements")
    if isinstance(extra, dict) and extra.get("est_entrepreneur_individuel") is True:
        return True
    return record.get("nature_juridique") == _SOLE_TRADER_LEGAL_FORM


def _officer_label(officer: Any) -> tuple[str, str, bool]:
    """(nom affiche, qualite, personne physique ?) — jamais de date de naissance."""
    if not isinstance(officer, dict):
        return "", "", False
    kind = officer.get("type_dirigeant")
    role = _clean(officer.get("qualite"), 120)
    if kind == _NATURAL_PERSON:
        name = _clean(f"{_clean(officer.get('prenoms'))} {_clean(officer.get('nom'))}", 160)
        return name, role, True
    if kind == _LEGAL_PERSON:
        return _clean(officer.get("denomination"), 160), role, False
    return "", "", False


class Module(BaseModule):
    """Fiche d'une entreprise francaise par SIREN, SIRET, TVA ou nom."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        # Hors ligne : une cible que parse_query refuse ne lance ni sonde ni run.
        return parse_query(getattr(target, "value", None)) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque appel est reserve a la recherche.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _search(self, query: Query, ctx: "Context") -> Optional[tuple[Any, str]]:
        """Une requete. Retourne (json, empreinte) ou None (rien a lire).

        Leve TransientError (429, 5xx, statut inattendu, JSON invalide) ou
        BlockedByTarget (page de challenge, mur 403).
        """
        per_page = "1" if query.mode == MODE_IDENTIFIER else str(NAME_RESULTS)
        resp = ctx.http_session.get(
            SEARCH_URL,
            params={"q": query.term, "page": "1", "per_page": per_page},
            timeout=REQUEST_TIMEOUT_S,
        )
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
            raise BlockedByTarget(reason, detail=SITE)
        if status in (400, 404):
            # 400 : terme refuse par le service (trop court, illisible).
            return None
        if status >= 500:
            raise TransientError(
                f"upstream {status}",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )
        if status != 200:
            raise TransientError(f"status inattendu {status}")
        try:
            return json.loads(resp.text), Finding.evidence_hash(resp.content)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise TransientError(f"json invalide: {exc}") from exc

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        query = parse_query(target.value)
        if query is None:
            return
        got = self._search(query, ctx)
        if got is None:
            return
        data, evidence = got
        results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(results, list):
            raise TransientError("format de reponse inattendu")

        records = [r for r in results if _diffusible(r)][:NAME_RESULTS]
        wanted = fold_name(query.term)
        if query.mode == MODE_IDENTIFIER:
            records = [r for r in records if r["siren"] == query.siren]
        else:
            # La fiche dont le nom est exactement celui cherche passe en tete,
            # meme si le service l'a classee apres une fiche approchante.
            records.sort(key=lambda r: wanted not in _names(r))
        if not records:
            return

        now = ctx.now()
        if query.mode == MODE_NAME:
            # Candidats seulement : une ligne autonome par fiche, rien d'autre.
            for record in records:
                line = self._candidate_line(record)
                if not line:
                    continue
                exact = wanted in _names(record)
                yield Finding(
                    site=SITE, url=PUBLIC_PAGE.format(siren=record["siren"]),
                    field="company_match", value=line,
                    confidence=0.5 if exact else 0.35, source="", fetched_at=now,
                    raw_evidence=evidence,
                    confidence_breakdown=(
                        {"api_200": 0.3, "name_exact": 0.2} if exact
                        else {"api_200": 0.3, "name_partial": 0.05}
                    ),
                    rgpd_basis=_BASIS,
                )
            return

        primary = records[0]
        url = PUBLIC_PAGE.format(siren=primary["siren"])
        breakdown = {"api_200": 0.5, "siren_match": 0.4}

        def finding(field: str, value: str) -> Finding:
            return Finding(
                site=SITE, url=url, field=field, value=value,
                confidence=0.9, source="", fetched_at=now,
                raw_evidence=evidence, confidence_breakdown=breakdown,
                rgpd_basis=_BASIS,
            )

        for field, value in self._company_fields(primary):
            yield finding(field, value)
        for field, value in self._officer_fields(primary):
            yield finding(field, value)

    # --------------------------------------------------------- findings

    def _company_fields(self, record: dict) -> Iterator[tuple[str, str]]:
        name = _clean(record.get("nom_complet")) or _clean(record.get("nom_raison_sociale"))
        if name:
            yield "company", name
        yield "siren", record["siren"]

        seat = record.get("siege")
        # Etablissement siege non diffusible : ni SIRET, ni adresse, ni coordonnees.
        if not isinstance(seat, dict) or seat.get("statut_diffusion_etablissement") != "O":
            seat = {}
        siret = seat.get("siret")
        if isinstance(siret, str) and _SIRET_RE.match(siret) and siret.startswith(record["siren"]):
            yield "siret", siret

        vat = record.get("tva")
        if isinstance(vat, list) and vat and isinstance(vat[0], str):
            m = _VAT_RE.match(vat[0])
            if m is not None and m.group(1) == record["siren"]:
                yield "vat_number", vat[0]

        status = record.get("etat_administratif")
        if isinstance(status, str) and status in _STATUS_LABELS:
            yield "status", _STATUS_LABELS[status]
        created = record.get("date_creation")
        if isinstance(created, str) and _DATE_RE.match(created):
            yield "creation_date", created
        for field, key in (("activity_code", "activite_principale"),
                           ("legal_form_code", "nature_juridique"),
                           ("company_category", "categorie_entreprise")):
            code = record.get(key)
            if isinstance(code, str) and _CODE_RE.match(code):
                yield field, code

        if _sole_trader(record):
            # Domicile probable d'une personne physique : ni adresse ni coordonnees.
            return
        address = _clean(seat.get("adresse"))
        if address:
            yield "location", address
        coords = seat.get("coordonnees")
        if isinstance(coords, str) and _COORD_RE.match(coords):
            yield "coordinates", coords

    def _officer_fields(self, record: dict) -> Iterator[tuple[str, str]]:
        officers = record.get("dirigeants")
        if not isinstance(officers, list):
            return
        listed: list[str] = []
        people: list[str] = []
        total = 0
        for officer in officers:
            name, role, natural = _officer_label(officer)
            if not name:
                continue
            total += 1
            if natural and name not in people:
                people.append(name)
            if len(listed) < MAX_OFFICERS_LISTED:
                listed.append(f"{name} ({role})" if role else name)
        for name in people[:MAX_OFFICER_ENTITIES]:
            yield "full_name", name
        if listed:
            text = " ; ".join(listed)
            if total > len(listed):
                text += f" ; +{total - len(listed)}"
            yield "officers", text[:MAX_LIST_LEN]

    def _candidate_line(self, record: dict) -> str:
        """« NOM — SIREN n — COMMUNE » : tout ce qu'un candidat laisse sur la fiche."""
        name = _clean(record.get("nom_complet"), 120) or _clean(record.get("nom_raison_sociale"), 120)
        if not name:
            return ""
        seat = record.get("siege")
        city = ""
        if isinstance(seat, dict) and seat.get("statut_diffusion_etablissement") == "O":
            city = _clean(seat.get("libelle_commune"), 60)
        label = f"{name} — SIREN {record['siren']}"
        return (f"{label} — {city}" if city else label)[:MAX_VALUE_LEN]

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("fr_company_registry_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
