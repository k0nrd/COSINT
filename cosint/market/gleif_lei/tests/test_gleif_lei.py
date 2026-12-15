"""Tests hors ligne de gleif_lei.

Le harness standard (core.sdk.testing.module_harness) sert la fixture de sonde
courante ; RoutedHarness sous-classe ModuleHarness pour servir une reponse
construite par le test. Tout passe par httpx.MockTransport : ni reseau ni DNS.
Les valeurs (noms, adresses, LEI, numeros de registre, SIREN, IBAN, numeros
de piece ou de telephone) sont synthetiques ; celles qui portent une cle de
controle ont une cle valide, sauf mention contraire dans un commentaire.
"""
from __future__ import annotations

import copy
import inspect
import json
import random
import sys
import unicodedata
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
import pytest

from core.sdk import Blocked, BlockedReason, Degraded, ModuleCancelled, Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    ModuleHarness,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIX = MODULE_ROOT / "fixtures"
# Module voisin dont la garde des noms est recopiee ici (test de derive).
REGISTRIES_ROOT = MODULE_ROOT.parent / "company_registries"

LEI_FR = "529900COSINTTEST0177"
LEI_HU = "529900COSINTTEST0274"
NAME_FR = "FONDS EXEMPLE POUR LA DEMONSTRATION"
NAME_HU = "EXEMPLE MAGYARORSZÁG KORLÁTOLT FELELŐSSÉGŰ TÁRSASÁG"
RECORD = "https://api.gleif.org/api/v1/lei-records/"
SUMMARY_FR = (
    f"{NAME_FR} | LEI {LEI_FR} | registry no. 000000018 (FR) | entity INACTIVE"
    " | LEI status RETIRED | created 2009-06-05"
    " | 1 RUE DE L'EXEMPLE, CHEZ SA EXEMPLE, 75000 PARIS, FR"
)
SUMMARY_HU = (
    f"{NAME_HU} | LEI {LEI_HU} | registry no. 00-00-000001 (HU) | entity ACTIVE"
    " | LEI status ISSUED | created 2014-02-08 | BIC EXMPHUHBXXX"
    " | PÉLDA ÚT 1, 1000 BUDAPEST, HU"
)

Route = Callable[[httpx.Request], httpx.Response]


def _load(name: str) -> Any:
    return json.loads((FIX / name).read_text(encoding="utf-8"))


def _json(payload: Any, status: int = 200) -> httpx.Response:
    return httpx.Response(
        status, headers={"content-type": "application/vnd.api+json"},
        content=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
    )


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse est fournie par le test.

    ``calls`` compte TOUS les appels au transport, robots.txt compris
    (``requests`` ne liste pas robots.txt) : « aucune requete » strict.
    """

    def __init__(self, module_root: Path) -> None:
        self.route: Optional[Route] = None
        self.calls = 0
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        self.calls += 1
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        assert self.route is not None, "route non definie"
        return self.route(request)

    def serve(self, response: httpx.Response) -> None:
        self.route = lambda _req: response


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


@pytest.fixture
def routed():
    h = RoutedHarness(MODULE_ROOT)
    try:
        yield h
    finally:
        h.close()


def _run(h: ModuleHarness, value: str) -> list:
    return list(h.module.run(Target(kind="meta", value=value), h.ctx))


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


def _py(h: ModuleHarness):
    """Module Python charge par le harness (fonctions de validation)."""
    return inspect.getmodule(type(h.module))


def _one_record(index: int = 0) -> dict:
    payload = _load("hit.json")
    payload["data"] = [payload["data"][index]]
    payload["meta"]["pagination"].update({"to": 1, "total": 1})
    return payload


# ------------------------------------------------------- recherche par nom


def test_name_search_lists_candidates_without_extra_nodes(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "  Exemple  ")

    # Deux candidats : UNE ligne de detail autonome chacun, aucune entite.
    assert _fields(findings) == [
        ("lei_record", SUMMARY_FR),
        ("lei_record", SUMMARY_HU),
    ]
    assert [f.url for f in findings] == [RECORD + LEI_FR, RECORD + LEI_HU]
    for f in findings:
        assert f.site == "api.gleif.org"
        assert f.field in harness.module.manifest.pii_classes
        assert f.confidence == 0.6
        assert sum(f.confidence_breakdown.values()) == pytest.approx(0.6)
        assert f.rgpd_basis == "donnee publique volontairement publiee"

    assert len(harness.requests) == 1
    req = harness.requests[0]
    assert req.url.host == "api.gleif.org"
    assert req.url.path == "/api/v1/lei-records"
    assert req.url.params.get("filter[fulltext]") == "Exemple"
    assert req.url.params.get("page[size]") == "3"
    assert harness.egress_hosts == {"api.gleif.org"}
    assert harness.retry_attempts == 0


def test_name_query_is_percent_encoded(routed) -> None:
    routed.serve(_json(_load("miss.json")))
    assert _run(routed, "Société Exemple & Fils / №1") == []
    req = routed.requests[0]
    assert req.url.params.get("filter[fulltext]") == "Société Exemple & Fils / №1"
    assert "&Fils" not in str(req.url) and " " not in str(req.url)
    assert list(req.url.params.keys()) == ["filter[fulltext]", "page[size]"]


def test_unique_exact_name_adds_location_and_country(routed) -> None:
    routed.serve(_json(_one_record(0)))
    findings = _run(routed, NAME_FR.lower())
    assert _fields(findings) == [
        ("company", NAME_FR),
        ("lei_record", SUMMARY_FR),
        ("location", "1 RUE DE L'EXEMPLE, CHEZ SA EXEMPLE, 75000 PARIS, FR"),
        ("country", "FR"),
    ]
    assert {f.confidence for f in findings} == {0.85}
    assert {f.url for f in findings} == {RECORD + LEI_FR}


def test_unique_inexact_name_stays_a_candidate(routed) -> None:
    routed.serve(_json(_one_record(0)))
    findings = _run(routed, "Fonds Exemple")
    # Regression : un seul resultat au nom DIFFERENT rattachait une entreprise,
    # une adresse et un pays a l'entite cherchee.
    assert [f.field for f in findings] == ["lei_record"]
    assert {f.confidence for f in findings} == {0.6}


def test_more_matches_than_shown_is_reported(routed) -> None:
    payload = _load("hit.json")
    payload["meta"]["pagination"]["total"] = 86
    routed.serve(_json(payload))
    findings = _run(routed, "Exemple")
    assert _fields(findings)[-1] == ("lei_matches", "86 (2 shown)")
    assert findings[-1].url.startswith("https://api.gleif.org/api/v1/lei-records?filter")
    assert [f.field for f in findings].count("lei_record") == 2


def test_at_most_three_records_and_no_duplicate_lei(routed) -> None:
    payload = _load("hit.json")
    a, b = payload["data"]
    extra = []
    for i, lei in enumerate(("529900COSINTTEST0371", "529900COSINTTEST0468")):
        rec = copy.deepcopy(b)
        rec["attributes"]["lei"] = lei
        rec["attributes"]["entity"]["legalName"]["name"] = f"EXEMPLE {i}"
        extra.append(rec)
    payload["data"] = [a, copy.deepcopy(a), b, *extra]
    payload["meta"]["pagination"]["total"] = 5
    routed.serve(_json(payload))
    findings = _run(routed, "Exemple")
    assert [v.split(" | ")[0] for f, v in _fields(findings) if f == "lei_record"] == [
        NAME_FR, NAME_HU, "EXEMPLE 0"]
    assert "company" not in {f.field for f in findings}
    assert _fields(findings)[-1] == ("lei_matches", "5 (3 shown)")
    assert "location" not in {f.field for f in findings}


# -------------------------------------------------------- recherche par LEI


LEI_HU_GROUPS = ("5299", "00CO", "SINT", "TEST", "0274")


# Sans le mot « LEI » : un seul bloc, colle ou avec tirets (typographiques et
# signe moins compris), points, deux-points, soulignes (D-B). Avec le mot :
# espaces compris.
@pytest.mark.parametrize("value", [LEI_HU, LEI_HU.lower(), " 529900COSINTTEST0274 ",
                                   "529900-COSINTTEST-0274", "5299.00CO.SINT.TEST.0274",
                                   "5299:00CO:SINT:TEST:0274", "5299_00CO_SINT_TEST_0274",
                                   "\N{NON-BREAKING HYPHEN}".join(LEI_HU_GROUPS),
                                   "\N{HYPHEN}".join(LEI_HU_GROUPS),
                                   "\N{MINUS SIGN}".join(LEI_HU_GROUPS),
                                   "LEI 529900COSINTTEST0274", "LEI529900COSINTTEST0274",
                                   "LEI 5299 00CO SINT TEST 0274",
                                   "lei: 5299 00CO SINT TEST 0274",
                                   "L.E.I. 5299 00CO SINT TEST 0274",
                                   "LEI \N{EN DASH} 529900COSINTTEST0274",
                                   "LEI \N{EM DASH} 5299 00CO SINT TEST 0274"])
def test_lei_lookup_reads_the_record_directly(harness, value) -> None:
    harness.feed_fixture("hit_single")
    findings = _run(harness, value)
    assert _fields(findings) == [
        ("company", NAME_HU),
        ("lei_record", SUMMARY_HU),
        ("location", "PÉLDA ÚT 1, 1000 BUDAPEST, HU"),
        ("country", "HU"),
    ]
    assert {f.confidence for f in findings} == {0.95}
    assert len(harness.requests) == 1
    assert harness.requests[0].url.path == f"/api/v1/lei-records/{LEI_HU}"
    assert harness.requests[0].url.query == b""


def test_lei_lookup_ignores_another_record(routed) -> None:
    routed.serve(_json(_load("hit_single.json")))
    assert _run(routed, LEI_FR) == []


def test_lei_lookup_not_found(harness) -> None:
    harness.feed_fixture("not_found")
    assert _run(harness, LEI_FR) == []
    assert len(harness.requests) == 1


def test_bad_checksum_sends_no_request(routed) -> None:
    # 20 caracteres en forme de LEI, cle fausse : ni un LEI ni un nom. Avant
    # B5, la valeur partait en recherche plein texte.
    routed.serve(_json(_load("miss.json")))
    assert _run(routed, "529900COSINTTEST0275") == []
    assert routed.requests == []
    assert routed.calls == 0


# LEI invente fait de lettres puis seulement de chiffres (cle valide).
LEI_LETTERS_THEN_DIGITS = "COSINTEXEMPLE0000065"


@pytest.mark.parametrize("value, lei", [
    ("LEI 89330100000000000069", "89330100000000000069"),
    ("lei: 8933 0100 0000 0000 0069", "89330100000000000069"),
    ("LEI AT100000000000000047", "AT100000000000000047"),
    ("LEI " + LEI_LETTERS_THEN_DIGITS, LEI_LETTERS_THEN_DIGITS),
    ("LEI COSI NTEX EMPL E000 0065", LEI_LETTERS_THEN_DIGITS),
])
def test_lei_word_makes_any_valid_key_a_lei(routed, value, lei) -> None:
    # Sans le mot « LEI », ces valeurs sont refusees (20 chiffres, IBAN
    # valide, lettres puis seulement des chiffres, espaces) ; avec lui,
    # l'utilisateur a dit ce qu'elles sont.
    assert _py(routed).parse_target(value) == ("lei", lei)
    routed.serve(httpx.Response(404, text=""))
    assert _run(routed, value) == []
    assert len(routed.requests) == 1
    assert routed.requests[0].url.path == f"/api/v1/lei-records/{lei}"
    assert routed.requests[0].url.query == b""


# Le mot « LEI » est un mot entier. Avant, un texte qui commencait par les
# lettres « Lei » (Leila, Leipzig...) etait lu comme le mot, et la suite,
# espaces compris, comme un LEI quand sa cle passait : nom et telephone
# partaient dans le chemin de l'URL (.../lei-records/LAEXEMPLAR0612340085).
LEI_WORD_PREFIX = ["Leila Exemplar 06 12 34 00 85", "Leif Exemplare 06 12 34 00 15"]


@pytest.mark.parametrize("value", LEI_WORD_PREFIX)
def test_word_starting_with_lei_is_not_the_lei_word(routed, value) -> None:
    py = _py(routed)
    compact = py._LEI_SEPARATORS_RE.sub("", value).upper()
    assert compact.startswith("LEI") and py.is_valid_lei(compact[3:])  # la cle passe
    routed.serve(_json(_load("hit_single.json")))
    assert _run(routed, value) == []
    assert routed.calls == 0, f"requete partie : {[str(r.url) for r in routed.requests]}"
    assert py.parse_target(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False


# ------------------------------------- valeurs qui ne sont ni un LEI ni un nom


# Numero de securite sociale invente (cle NIR valide, voir test plus bas).
NIR_SAMPLE = "1 85 05 78 006 084 91"


def _fullwidth(text: str) -> str:
    """Forme pleine largeur des caracteres ASCII (clavier japonais ou chinois)."""
    return "".join(chr(ord(c) + 0xFEE0) if "!" <= c <= "~" else c for c in text)


# Chiffres en exposant, que \d ne reconnait pas (str.isdigit, si).
SUPERSCRIPTS = str.maketrans("0123456789", "".join(
    map(chr, (0x2070, 0x00B9, 0x00B2, 0x00B3, *range(0x2074, 0x207A)))))
# Chiffres : ASCII, pleine largeur, arabes-indiens, exposants.
DIGIT_WRITINGS = ("0123456789", _fullwidth("0123456789"),
                  "".join(chr(0x0660 + d) for d in range(10)),
                  "0123456789".translate(SUPERSCRIPTS))
# Separateurs de D-A ecrits autrement, que la sonde ramene a l'ASCII : tous
# les tirets Unicode (categorie Pd) de ce Python, signe moins et signes
# voisins (barres, deux-points, points), formes pleine largeur et petites
# formes, traits de liaison, espaces insecables.
DASHES = [chr(c) for c in range(sys.maxunicode + 1) if unicodedata.category(chr(c)) == "Pd"]
SEPARATOR_FORMS = [
    *DASHES, *map(chr, (0x2212, 0x2043, 0x2044, 0x2215, 0x2216, 0x2236, 0x3002, 0xFF61,
                        0x2024, 0xFE52, 0xFE55, 0xFE33, 0x203F, 0x00A0, 0x202F, 0x3000)),
    *(_fullwidth(c) for c in ".:_/\\"),
]
# Remplissages invisibles et marque combinante, retires par la sonde.
INVISIBLE_FILLERS = [chr(c) for c in (0x3164, 0xFFA0, 0x2800, 0x034F)]

# B5 : le module est propose sur les fiches « identifiant unique » et part
# aussi avec « tous les modules compatibles ». Une valeur en forme
# d'identifiant ne doit partir a la GLEIF ni comme LEI ni en plein texte.
IDENTIFIER_SHAPED = [
    "900000308", "900 000 308",           # SIREN (cle de Luhn valide)
    "90000030800016",                     # SIRET
    "FR19900000308",                      # TVA francaise
    "00000019", "CZ00000019",             # ICO tcheque (cle valide)
    "9990000014",                         # NIP polonais (cle valide)
    "0000000019",                         # forme d'un numero KRS
    "FR76 3000 6000 0112 3456 7890 189", "FR7630006000011234567890189",
    "GB29 NWBK 6016 1331 9268 19",        # IBAN
    "12AB34567", "Passeport 12AB34567",   # piece d'identite
    NIR_SAMPLE,                           # numero de securite sociale
    "+33 6 12 34 00 00", "06 12 34 00 00",  # telephone
    "AB-123-CD",                          # plaque
    "prenom.nom", "exemple.example",      # identifiant pointe, nom d'hote
    "2024-01-04", "04/01/2024",           # dates
    "bc1qexampleexampleexample0000000000000000",  # forme d'un portefeuille
    "x" * 41,                             # un mot de plus de 40 caracteres
    "1234", "75",                         # chiffres seuls, meme courts
    "529900COSINTTEST0275", "5299 00CO SINT TEST 0275",  # forme LEI, cle fausse
    # Forme de LEI a cle fausse et a deux chiffres : seule la regle « forme
    # de LEI » la refuse (ni six chiffres ni mot mele de trois chiffres).
    "EXEMPLECOSINTTESTX27", "EXEM PLEC OSIN TTES TX27",
    "AT100000000000000047", "AT10 0000 0000 0000 0047",  # IBAN, cle LEI valide
    # IBAN kazakh invente : cle IBAN et cle LEI valides, un seul bloc, pas
    # fait de lettres puis seulement de chiffres. Seule la regle « pas un
    # IBAN valide » (C3) le refuse.
    "KZ03125COSINTX000070",
    "89330100000000000069",               # 20 chiffres (carte SIM), cle LEI valide
    "00000000000000000001",               # 20 chiffres, cle LEI valide
]
# Variantes : separateurs, libelle devant, prefixe pays, chiffres pleine
# largeur, espaces insecables.
IDENTIFIER_VARIANTS = [
    "900.000.308", "999-000-00-14", "0000001-9", "PL9990000014",
    "SIREN 900 000 308", "IBAN : FR76 3000 6000 0112 3456 7890 189",
    "Tél. 06 12 34 00 00", "LEI 529900COSINTTEST0275",
    "９０００００３０８",
    "900 000 308", "SIREN 900 000 308",
    # Chiffres pleine largeur ou arabes-indiens derriere un libelle : la
    # sonde les ramene a 0-9, et \d les reconnait deja. Les chiffres que \d
    # ne reconnait pas (exposants) sont dans LABELLED_IDENTIFIERS.
    "Numéro SIREN ９０００００３０８",
    "Numéro SIREN " + "".join(chr(0x0660 + int(d)) for d in "900000308"),  # arabes-indiens
    # Forme de LEI a cle fausse ecrite dans une autre ecriture : la regle
    # « forme de LEI » lit la sonde, pas le texte saisi.
    _fullwidth("EXEMPLECOSINTTESTX27"),
    "EXEMPLECOSINTTESTX" + chr(0x0662) + chr(0x0667),
    # Mot « LEI » suivi d'une forme de LEI a cle fausse, en groupes ou avec
    # peu de chiffres : ni un LEI ni un nom.
    "LEI 5299 00CO SINT TEST 0275", "LEI: 5299 00CO SINT TEST 0275",
    "LEI EXEMPLECOSINTTESTX27",
]
# D-A (decision du proprietaire, 30/11) : six chiffres qui se suivent, meme
# separes par des espaces, points, deux-points, soulignes, barres obliques ou
# inverses, tirets (typographiques et signe moins compris), ne partent jamais
# comme nom, meme apres un libelle. Avant, les lettres du libelle faisaient
# passer le numero pour un nom, envoye en plein texte a la GLEIF.
CARD_SAMPLE = "4970 1012 3456 7893"  # carte inventee (cle de Luhn valide)
LABELLED_IDENTIFIERS = [
    "SIREN de la société Exemple : 900 000 308",
    "Société Exemple 900 000 308",
    "Numéro SIREN 900 000 308",
    "Sécurité sociale : " + NIR_SAMPLE,
    "Numéro de sécurité sociale " + NIR_SAMPLE,
    "Téléphone portable : 06 12 34 00 00",
    "Numéro de téléphone : +33 6 12 34 00 00",
    "Date de naissance : 04/01/1985",
    "Passeport n° 900 000 308",
    "Exemple Industries 4970 1012 3456 7890",  # forme de carte (cle non controlee)
    "Carte bancaire " + CARD_SAMPLE,
    "Numéro de TVA intracommunautaire FR 19 900 000 308",
    "IBAN du compte courant de la société Exemple : FR76 3000 6000 0112 3456 7890 189",
    "NINO ZP 91 61 68 D",
    "Social Security Number 123-45-6789",
    "RCS Exemple 900 000 308",
    "Numéro de la société 900\u00a0000\u202f308",  # espaces insecables
    "Téléphone de la gérante 06\u201112\u201134\u201100\u201100",  # tirets insecables
    "Téléphone de la gérante 06\u221212\u221234\u221200\u221200",  # signe moins
    "Compte 12\\34\\56",                                # barres obliques inverses
    "Dossier 12/34/56", "Code du dossier 12_34:56",
    "Passeport n° ９０００００３０８",                     # chiffres pleine largeur
    "Exemple Industries " + "".join(chr(0x0660 + int(d)) for d in "900000308"),  # arabes-indiens
    "Studio 54 2026 AS",  # cout accepte : un nom avec six chiffres groupes
    # Les memes separateurs dans d'autres ecritures : pleine largeur (saisie
    # au clavier japonais ou chinois), autres tirets Unicode (Pd), signes
    # voisins. Le libelle a plus de lettres que le numero n'a de chiffres :
    # seule la regle des six chiffres groupes refuse ces valeurs.
    "Téléphone de Jean Exemple " + _fullwidth("06-12-34-00-00"),
    "Date de naissance de la personne " + _fullwidth("04/01/1985"),
    *("SIREN de la société Exemple " + _fullwidth(sep.join(("900", "000", "308")))
      for sep in (".", ":", "_", "/", "\\")),
    *(f"SIREN de la société Exemple 900{chr(c)}000{chr(c)}308" for c in (
        0x058A, 0x05BE, 0x2E17, 0x2E3A, 0x301C, 0x30A0, 0xFE58, 0xFE63,  # tirets (Pd)
        0x2043, 0x2044, 0x2215, 0x2216, 0x2236, 0x3002, 0x2024, 0xFE52, 0xFE55, 0x203F)),
    # Caracteres invisibles ou combinants glisses entre les chiffres.
    *(f"SIREN de la société Exemple 900 {chr(c)} 000 {chr(c)} 308" for c in (0x3164, 0xFFA0)),
    "SIREN de la société Exemple " + chr(0x2800).join(("900", "000", "308")),  # blanc braille
    "SIREN de la société Exemple " + chr(0x034F).join(("900", "000", "308")),  # CGJ
    "SIREN de la société Exemple " + "".join(d + chr(0x0332) for d in "900000308"),
    "SIREN de la société Exemple " + "".join(d + chr(0xFE0F) + chr(0x20E3) for d in "900000308"),
    "Téléphone portable : " + "06 12 34 00 00".translate(SUPERSCRIPTS),  # exposants
]
# Plus de quatre chiffres et plus de chiffres que de lettres : un libelle
# court devant un numero dont les chiffres sont separes par un signe que la
# regle des six chiffres groupes ne connait pas (virgule, point median).
# Seule cette regle-la refuse ces valeurs (test plus bas).
SHORT_LABEL_IDENTIFIERS = [
    "NIR " + NIR_SAMPLE.replace(" ", ","),
    "Tél " + chr(0x00B7).join(("06", "12", "34", "00", "00")),
]
# Decision du proprietaire (30/11, T-0024), dans la garde partagee : plaque
# francaise (SIV) et passeport francais coupes par des separateurs, meme apres
# un libelle. Memes listes que company_registries.
PLATES_AND_PASSPORTS = [
    "AB 123 CD", "ab 123 cd", "Plaque AB 123 CD", "Immatriculation : AB 123 CD",
    "Véhicule de Jean Exemple AB 123 CD", "AB / 123 / CD", "AB - 123 - CD",
    "AB" + chr(0x00A0) + "123" + chr(0x00A0) + "CD", _fullwidth("AB 123 CD"),
    "Plaque AB 123 CD de la voiture de Jean Exemple",
    "Passeport 18 AV 12345", "Passeport n° 18 AV 12345", "passeport 18 av 12345",
    "Passeport de Jean Exemple : 18 AV 12345", "Passeport n° 18 AV 12345 (Jean Exemple)",
    "Passeport " + _fullwidth("18 AV 12345"), "Passeport 18 AV 12345 délivré en 2020",
    # Coupes aussi a l'interieur des groupes.
    "AB 1 2 3 CD", "A B 123 C D", "AB 123 C D", "Passeport 18 AV 123 45",
    "Passeport 18 A V 12345", "Passeport n° 18 AV 12 345",
]
PLATE_AND_PASSPORT_NEAR_MISSES = [
    "Exemple AB 12 CD", "Exemple AB 1234 CD", "Exemple AI 123 CD", "Garage du 123 Exemple",
    "Exemple ABC 123 DE", "Studio AB 123", "Exemple 18 AV 1234", "Exemple 18 AVE 12345",
    "Exemple 8 AV 12345",
]
# D-B (decision du proprietaire, 30/11) : sans le mot « LEI » devant, une
# valeur n'est lue comme LEI que si elle tient en un seul bloc (sans espace)
# et n'est pas faite de lettres puis seulement de chiffres. Chacune de ces
# valeurs passe la cle LEI (test plus bas) : c'est la regle qui la refuse.
LEI_KEY_BY_CHANCE = [
    "Visa 4970 2051 7619 4358", "Card 4970 0909 4531 5140",  # cartes (Luhn valide)
    "INSEE 2 47 08 87 362 164 66",                         # NIR (cle valide)
    "IBAN BE21 6675 7603 8703",                            # IBAN (cle valide)
    "N SIRET 90000030800362",                              # SIRET (Luhn valide)
    "Passeport no 57LT69402",
    "VISA4970205176194358", "Visa-4970-2051-7619-4358",    # lettres puis chiffres
    "\N{HYPHEN}".join(("Visa", "4970", "2051", "7619", "4358")),  # tiret typographique
    LEI_LETTERS_THEN_DIGITS, "COSI NTEX EMPL E000 0065",   # LEI invente, sans « LEI »
    "5299 00CO SINT TEST 0274",                            # LEI_HU avec espaces, sans « LEI »
]


@pytest.mark.parametrize(
    "value", IDENTIFIER_SHAPED + IDENTIFIER_VARIANTS + LABELLED_IDENTIFIERS
    + SHORT_LABEL_IDENTIFIERS + LEI_KEY_BY_CHANCE + PLATES_AND_PASSPORTS)
def test_identifier_shaped_value_is_never_sent(routed, value) -> None:
    routed.serve(_json(_load("hit.json")))
    findings = _run(routed, value)
    # Strict : aucun appel au transport, pas meme robots.txt.
    assert routed.calls == 0, f"requete partie : {[str(r.url) for r in routed.requests]}"
    assert routed.requests == []
    assert findings == []
    assert _py(routed).parse_target(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert routed.calls == 0


def test_refused_values_would_pass_the_lei_check_digit(harness) -> None:
    """Les valeurs refusees ci-dessus ne le sont pas par hasard de cle."""
    py = _py(harness)
    for value in ("AT100000000000000047", "89330100000000000069", "00000000000000000001"):
        assert py.is_valid_lei(value), value
    assert py.looks_like_iban("AT100000000000000047")
    assert py.looks_like_iban("FR7630006000011234567890189")
    assert py.looks_like_iban("GB29NWBK60161331926819")
    assert not py.looks_like_iban(LEI_HU)
    assert not py.is_valid_lei("529900COSINTTEST0275")
    # Forme de LEI a cle fausse : refusee par la forme, pas par la cle.
    assert py._LEI_RE.fullmatch("EXEMPLECOSINTTESTX27")
    assert not py.is_valid_lei("EXEMPLECOSINTTESTX27")
    # Cle LEI valide, un seul bloc : seule la regle C3 (IBAN valide) refuse.
    kz = "KZ03125COSINTX000070"
    assert py.is_valid_lei(kz) and py.looks_like_iban(kz)
    assert not py._LETTERS_THEN_DIGITS_RE.fullmatch(kz)


def test_short_label_values_are_refused_by_the_digit_count(harness) -> None:
    """SHORT_LABEL_IDENTIFIERS : ni six chiffres groupes ni mot mele ; seule
    la regle « plus de quatre chiffres et plus de chiffres que de lettres »
    les refuse."""
    py = _py(harness)
    for value in SHORT_LABEL_IDENTIFIERS:
        probe = py._guard_probe(value)
        assert py._SPACED_DIGIT_RUN_RE.search(probe) is None, value
        assert py._LONG_DIGIT_RUN_RE.search(probe) is None, value
        digits = sum(c.isdigit() for c in probe)
        assert digits > py.MAX_NAME_DIGITS and digits > sum(c.isalpha() for c in probe), value
        assert py.parse_target(value) is None, value


def _luhn_ok(digits: str) -> bool:
    total = 0
    for i, c in enumerate(reversed(digits)):
        n = int(c) * (2 if i % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def test_synthetic_samples_have_a_valid_key() -> None:
    """Les valeurs inventees qui portent une cle ont une cle valide."""
    nir = NIR_SAMPLE.replace(" ", "")
    assert len(nir) == 15 and 97 - int(nir[:13]) % 97 == int(nir[13:])
    assert _luhn_ok("900000308") and _luhn_ok("90000030800016")
    assert (12 + 3 * (900000308 % 97)) % 97 == 19  # TVA FR19900000308
    assert _luhn_ok(CARD_SAMPLE.replace(" ", ""))


def test_one_block_rule_refuses_values_whose_lei_key_passes(harness) -> None:
    """D-B : les valeurs de LEI_KEY_BY_CHANCE passent la cle LEI une fois
    compactees ; c'est la regle du bloc unique qui les refuse, pas la cle."""
    py = _py(harness)
    for value in LEI_KEY_BY_CHANCE:
        compact = py._LEI_SEPARATORS_RE.sub("", value).upper()
        assert py.is_valid_lei(compact), value
        assert py.parse_target(value) is None, value
        # Avec le mot « LEI » devant, la meme valeur est lue directement.
        assert py.parse_target("LEI " + value) == ("lei", compact), value
    for digits in ("4970205176194358", "4970090945315140", "90000030800362"):
        assert _luhn_ok(digits), digits
    insee = "2470887362164" + "66"
    assert 97 - int(insee[:13]) % 97 == int(insee[13:])
    assert py.looks_like_iban("BE21667576038703")


@pytest.mark.parametrize("value", [
    "Exemple", "Exemple SA", "cosint_probe", "3M Norge AS", "Studio 54 AS", "BP",
    "Société Exemple & Fils / №1", "Exemple.example SA", "1881 Gruppen AS",
    "24SevenOffice AS", "H2O Exemple Oy", "Exemple & Fils 2026", "Leica Exemple",
    "Leipzig Exemple AG", "Leif Exemple AS", "Exemple & Fils ２０２６", "M² Exemple",
    "\N{HYPHEN}".join(("Exemple", "Deux AS")),  # envoye tel quel, tiret compris
    *PLATE_AND_PASSPORT_NEAR_MISSES,
])
def test_company_names_are_still_searched(routed, value) -> None:
    assert _py(routed).parse_target(value) == ("name", value)
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is True
    routed.serve(_json(_load("miss.json")))
    assert _run(routed, value) == []
    assert len(routed.requests) == 1
    assert routed.requests[0].url.path == "/api/v1/lei-records"
    assert routed.requests[0].url.params.get("filter[fulltext]") == value


def test_accepts_target_true_for_handled_values(routed) -> None:
    for value in (LEI_HU, "Exemple", "LEI " + LEI_HU, "5299.00CO.SINT.TEST.0274"):
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is True, value
    for value in (None, 12, "", "!!!", "nom@", "900000308"):
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is False, value  # type: ignore[arg-type]
    assert routed.requests == []
    assert routed.calls == 0


def test_no_value_without_a_letter_is_ever_sent(routed) -> None:
    """Invariant tire au hasard (graine fixe) : sans lettre, rien ne part."""
    py = _py(routed)
    rng = random.Random(20261129)
    alphabet = ("0123456789" * 3 + " .-:_/+()#,'"
                + "  ‑–—０５９")
    key_ok = 0
    routed.serve(_json(_load("hit.json")))
    for i in range(5000):
        if i % 4 == 0:
            # 20 chiffres : un sur 97 passe la cle LEI (carte SIM, compte).
            value = "".join(rng.choice("0123456789") for _ in range(20))
            key_ok += py.is_valid_lei(value)
        else:
            value = "".join(rng.choice(alphabet) for _ in range(rng.randint(1, 40)))
        assert not any(c.isalpha() for c in value)
        assert py.parse_target(value) is None, value
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is False, value
        assert _run(routed, value) == [], value
    assert key_ok > 0  # l'echantillon contient bien des cles LEI valides
    assert routed.calls == 0


def test_grouped_digits_after_a_label_are_never_sent(routed) -> None:
    """Invariant D-A tire au hasard (graine fixe) : libelle + six chiffres groupes."""
    py = _py(routed)
    rng = random.Random(20261130)
    labels = ("SIREN", "Tél.", "Numéro de compte", "Société Exemple", "Passeport n°",
              "Date de naissance :", "IBAN", "Exemple Industries", "Sécurité sociale :")
    separators = (" ", ".", ":", "_", "/", "\\", "-", " - ", "  ",
                  *SEPARATOR_FORMS, *INVISIBLE_FILLERS)
    routed.serve(_json(_load("hit.json")))
    for _ in range(3000):
        writing = rng.choice(DIGIT_WRITINGS)
        digits = [writing[rng.randint(0, 9)] for _ in range(rng.randint(6, 14))]
        value = digits[0]
        for digit in digits[1:]:
            value += (rng.choice(separators) if rng.random() < 0.6 else "") + digit
        value = rng.choice(labels) + " " + value
        if rng.random() < 0.3:
            value += " " + rng.choice(("AS", "SA", "Oy", "D"))
        assert py.parse_target(value) is None, value
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is False, value
        assert _run(routed, value) == [], value
    assert routed.calls == 0


# Noms qui partent toujours, dans les deux modules (« BP » n'est pas cherche
# par company_registries, sous sa longueur minimale, mais la garde y repond
# pareil).
GUARD_NAMES = [
    "Exemple", "Exemple SA", "cosint_probe", "3M Norge AS", "Studio 54 AS",
    "1881 Gruppen AS", "Exemple & Fils 2026", "BP", "Société Exemple & Fils / №1",
]
# Noms et identifiants des deux tableaux du brief T-0007, et les cas limites
# de chaque regle : la garde repond pareil dans les deux modules.
GUARD_SAMPLES = [
    # noms
    *GUARD_NAMES,
    "Exemple.example SA", "24SevenOffice AS", "H2O Exemple Oy", "Exemple-Deux AS",
    "Ab 12", NAME_FR, NAME_HU, "No. 1 Exemple AS", "Exemple & Fils ２０２６",
    # limites acceptees : cinq chiffres groupes, pseudo, date en lettres, plaque
    "Code client 12 345", "jdupont75", "né le 4 janvier 1985", "B AB 1234",
    # identifiants : valeurs a libelle de D-A (dont « Studio 54 2026 AS »)
    *LABELLED_IDENTIFIERS, *SHORT_LABEL_IDENTIFIERS, *LEI_WORD_PREFIX,
    "900000308", "900 000 308", "900.000.308", "90000030800016", "900 000 308 00016",
    "FR19900000308", "00000019", "CZ00000019", "CZ IČO 00000019", "9990000014",
    "999-000-00-14", "PL NIP 9990000014", "0000000019", "PL KRS 0000000019",
    "0000001-9", "NO 900 000 014 MVA",
    "FR76 3000 6000 0112 3456 7890 189", "FR7630006000011234567890189",
    "GB29 NWBK 6016 1331 9268 19", "12AB34567", "Passeport 12AB34567", "A1B2C3D4E5",
    NIR_SAMPLE, "+33 6 12 34 00 00", "06 12 34 00 00", "AB-123-CD",
    "AB1234", "prenom.nom", "exemple.example", "www.exemple.example", "2024-01-04",
    "04/01/2024", "bc1qexampleexampleexample0000000000000000", "x" * 41, "x" * 40,
    "1234", "75", LEI_HU, "529900COSINTTEST0275", "5299 00CO SINT TEST 0275",
    "AT100000000000000047", "AT10 0000 0000 0000 0047", "89330100000000000069",
    *PLATES_AND_PASSPORTS, *PLATE_AND_PASSPORT_NEAR_MISSES,
]


def test_identifier_guard_matches_company_registries(harness) -> None:
    """La garde recopiee de company_registries est restee identique."""
    if not (REGISTRIES_ROOT / "module.py").is_file():
        pytest.skip("company_registries absent de cet arbre")
    ours = _py(harness)
    with module_harness(module_root=REGISTRIES_ROOT) as other:
        theirs = _py(other)
        for mine, ref in ((ours._LONG_DIGIT_RUN_RE, theirs._LONG_DIGIT_RUN_RE),
                          (ours._FOREIGN_ID_RE, theirs._FOREIGN_ID_RE),
                          (ours._SPACED_DIGIT_RUN_RE, theirs._SPACED_DIGIT_RUN_RE),
                          (ours._PLATE_SIV_RE, theirs._PLATE_SIV_RE),
                          (ours._FR_PASSPORT_RE, theirs._FR_PASSPORT_RE),
                          (ours._WEB_HOST_RE, theirs._WEB_HOST_RE)):
            assert (mine.pattern, mine.flags) == (ref.pattern, ref.flags)
        assert ours.MAX_NAME_TOKEN_LEN == theirs.MAX_NAME_TOKEN_LEN
        assert ours.MAX_MIXED_TOKEN_DIGITS == theirs.MAX_MIXED_TOKEN_DIGITS
        assert ours.MAX_NAME_DIGITS == theirs.MAX_NAME_DIGITS
        assert ours._GUARD_SEPARATORS == theirs._GUARD_SEPARATORS
        assert ours._GUARD_FILLERS == theirs._GUARD_FILLERS
        for mine_fn, ref_fn in ((ours.looks_like_identifier, theirs.looks_like_identifier),
                                (ours._guard_probe, theirs._guard_probe)):
            assert inspect.getsource(mine_fn) == inspect.getsource(ref_fn), mine_fn.__name__
        answers = {}
        for value in GUARD_SAMPLES:
            probe = ours._guard_probe(value)
            assert probe == theirs._guard_probe(value), value
            # La garde telle que les deux modules l'appliquent : sur la sonde.
            answers[value] = ours.looks_like_identifier(probe)
            assert answers[value] == theirs.looks_like_identifier(probe), value
            assert ours.looks_like_identifier(value) == theirs.looks_like_identifier(value), value
    assert len(GUARD_SAMPLES) >= 40
    assert set(answers.values()) == {True, False}
    for value in GUARD_NAMES:
        assert answers[value] is False, value
    for value in LABELLED_IDENTIFIERS + SHORT_LABEL_IDENTIFIERS + LEI_WORD_PREFIX:
        assert answers[value] is True, value
    for value in PLATES_AND_PASSPORTS:
        assert answers[value] is True, ascii(value)
    for value in PLATE_AND_PASSPORT_NEAR_MISSES:
        assert answers[value] is False, value


def test_spaced_digit_run_rule_is_the_one_decided(harness) -> None:
    """D-A : six chiffres, separes au plus par les separateurs decides, sous
    toutes leurs formes. La regle lit la sonde de _guard_probe."""
    py = _py(harness)
    rule, probe = py._SPACED_DIGIT_RUN_RE, py._guard_probe
    assert rule.pattern.isascii()
    assert len(DASHES) >= 25  # tous les tirets Unicode de ce Python
    for sep in [" ", "\t", ".", ":", "_", "/", "\\", "-", *SEPARATOR_FORMS]:
        assert rule.search(probe(sep.join("123456"))), ascii(sep)
        assert rule.search(probe(sep.join("12345"))) is None, ascii(sep)
    # Remplissages invisibles et marques combinantes : retires de la sonde.
    for mark in [*INVISIBLE_FILLERS, chr(0x0332), chr(0xFE0F) + chr(0x20E3)]:
        assert rule.search(probe(mark.join("123456") + mark)), ascii(mark)
    for writing in DIGIT_WRITINGS:
        assert probe(writing) == "0123456789", ascii(writing)
    # Une lettre, une virgule, une apostrophe ou un point median coupe la
    # suite : D-A ne retient pas ces separateurs.
    for sep in (",", "'", "+", "(", "a", chr(0x2016), chr(0x00B7), chr(0x066C)):
        assert rule.search(probe(sep.join("123456"))) is None, ascii(sep)


# ------------------------------------------------------- donnees a proteger


def test_sole_proprietor_address_is_never_returned(routed) -> None:
    payload = _one_record(0)
    payload["data"][0]["attributes"]["entity"]["category"] = "SOLE_PROPRIETOR"
    routed.serve(_json(payload))
    findings = _run(routed, LEI_FR)
    assert [f.field for f in findings] == ["company", "lei_record", "country"]
    for f in findings:
        assert "RUE" not in f.value and "PARIS" not in f.value and "75000" not in f.value
    assert findings[1].value.endswith("| created 2009-06-05 | FR")


def test_hostile_values_are_cleaned_or_dropped(routed) -> None:
    payload = _one_record(1)
    attrs = payload["data"][0]["attributes"]
    entity = attrs["entity"]
    entity["legalName"]["name"] = "  EXEMPLE\r\n\tSA\x00  "
    entity["registeredAs"] = {"x": 1}
    entity["jurisdiction"] = "<script>"
    entity["status"] = None
    entity["creationDate"] = "hier"
    entity["legalAddress"] = {"addressLines": "pas une liste", "city": 7, "country": "hongrie"}
    attrs["registration"] = "x"
    attrs["bic"] = ["bad bic", 3]
    routed.serve(_json(payload))
    findings = _run(routed, "Exemple")
    assert _fields(findings) == [
        ("lei_record", f"EXEMPLE SA | LEI {LEI_HU}"),
    ]


def test_trailing_newline_never_reaches_a_value_or_a_url(routed) -> None:
    # "$" d'une expression reguliere accepte un saut de ligne final.
    payload = _one_record(1)
    attrs = payload["data"][0]["attributes"]
    attrs["entity"]["jurisdiction"] = "HU\n"
    attrs["entity"]["status"] = "ACTIVE\n"
    attrs["entity"]["legalAddress"]["country"] = "HU\n"
    attrs["registration"]["status"] = "ISSUED\n"
    attrs["bic"] = ["EXMPHUHBXXX\n"]
    routed.serve(_json(payload))
    findings = _run(routed, LEI_HU)
    assert _fields(findings) == [
        ("company", NAME_HU),
        ("lei_record", f"{NAME_HU} | LEI {LEI_HU} | registry no. 00-00-000001"
                       " | created 2014-02-08 | PÉLDA ÚT 1, 1000 BUDAPEST"),
        ("location", "PÉLDA ÚT 1, 1000 BUDAPEST"),
    ]

    payload = _one_record(1)
    payload["data"][0]["attributes"]["lei"] = LEI_HU + "\n"
    routed.serve(_json(payload))
    assert _run(routed, "Exemple") == []
    routed.serve(_json({"data": payload["data"][0]}))
    assert _run(routed, LEI_HU) == []


@pytest.mark.parametrize("total", [10 ** 9, 10 ** 400, -4, True, 2.5])
def test_implausible_total_is_not_reported(routed, total) -> None:
    payload = _load("hit.json")
    payload["meta"]["pagination"]["total"] = total
    routed.serve(_json(payload))
    findings = _run(routed, "Exemple")
    assert [f.field for f in findings] == ["lei_record"] * 2


@pytest.mark.parametrize("data", [
    "texte", 42, None, [], [None, "x", 3, {}],
    [{"attributes": {"lei": "trop-court", "entity": {"legalName": {"name": "X SA"}}}}],
    [{"attributes": {"lei": LEI_FR, "entity": {"legalName": {"name": "   "}}}}],
    [{"attributes": {"lei": LEI_FR, "entity": "x"}}],
    {"attributes": []},
])
def test_unusable_payloads_are_a_clean_miss(routed, data) -> None:
    routed.serve(_json({"meta": {"pagination": {"total": "beaucoup"}}, "data": data}))
    assert _run(routed, "Exemple") == []


def test_top_level_not_an_object_is_a_clean_miss(routed) -> None:
    routed.serve(_json(["pas", "un", "objet"]))
    assert _run(routed, "Exemple") == []


# ------------------------------------------------------------------ miss


def test_miss_probe_fixture(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "zzcosintnomatch") == []
    assert len(harness.requests) == 1
    assert harness.ctx.audit_log.findings_emitted == 0


@pytest.mark.parametrize("value", [
    "", "   ", "a", "x" * 201, "y" * 5000, "!!!", "---", "https://example.org/societe",
    "contact@example.org", "abc\x00def", "nom\x1b[31m", "​",
])
def test_unusable_target_sends_no_request(routed, value) -> None:
    routed.serve(_json(_load("hit.json")))
    assert _run(routed, value) == []
    assert routed.requests == []
    assert routed.calls == 0


def test_non_string_target_sends_no_request(routed) -> None:
    routed.serve(_json(_load("hit.json")))
    assert list(routed.module.run(Target(kind="meta", value=None), routed.ctx)) == []  # type: ignore[arg-type]
    assert routed.requests == []


# ------------------------------------------------------ erreurs / blocages


def test_rate_limit_429(routed) -> None:
    routed.serve(httpx.Response(429, headers={"retry-after": "7"}, text=""))
    with pytest.raises(TransientError) as exc:
        _run(routed, "Exemple")
    assert exc.value.retry_after_s == 7.0
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


def test_rate_limit_429_default_retry_after(routed) -> None:
    routed.serve(httpx.Response(429, text="Too Many Requests"))
    with pytest.raises(TransientError) as exc:
        _run(routed, "Exemple")
    assert exc.value.retry_after_s == 60.0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "Exemple")
    finally:
        assert len(harness.requests) == 1
        assert harness.retry_attempts == 0


def test_plain_403_is_blocked(routed) -> None:
    routed.serve(httpx.Response(403, text="Forbidden " * 100))
    with pytest.raises(Blocked) as exc:
        _run(routed, "Exemple")
    assert exc.value.reason == BlockedReason.WALL_403
    assert "Exemple" not in str(exc.value)


def test_401_is_blocked(routed) -> None:
    routed.serve(httpx.Response(401, text="Unauthorized " * 100))
    with pytest.raises(Blocked) as exc:
        _run(routed, "Exemple")
    assert exc.value.reason == BlockedReason.LOGIN_REQUIRED


@pytest.mark.parametrize("status", [500, 502, 503, 504])
def test_server_error_is_transient(routed, status) -> None:
    routed.serve(httpx.Response(status, text="Bad gateway"))
    with pytest.raises(TransientError):
        _run(routed, "Exemple")
    assert len(routed.requests) == 1


def test_unexpected_status_is_transient(routed) -> None:
    routed.serve(httpx.Response(400, text="Bad Request"))
    with pytest.raises(TransientError):
        _run(routed, "Exemple")


def test_malformed_json_is_degraded(routed) -> None:
    routed.serve(httpx.Response(200, text='{"data": [{"attributes": '))
    with pytest.raises(Degraded):
        _run(routed, "Exemple")


@pytest.mark.parametrize("body", [
    '{"data": [], "meta": {"pagination": {"total": ' + "9" * 5000 + "}}}",
    "[" * 100000,
])
def test_json_that_cannot_be_loaded_is_degraded(routed, body) -> None:
    # Entier demesure (ValueError simple) et imbrication extreme
    # (RecursionError) : ni l'un ni l'autre n'est un JSONDecodeError.
    routed.serve(httpx.Response(200, text=body))
    with pytest.raises(Degraded) as exc:
        _run(routed, "Exemple")
    assert len(str(exc.value)) < 200


@pytest.mark.parametrize("header, expected", [
    ("inf", 3600.0), ("1e12", 3600.0), ("nan", 60.0), ("-5", 0.0), ("bientot", 60.0),
])
def test_retry_after_is_bounded(routed, header, expected) -> None:
    routed.serve(httpx.Response(429, headers={"retry-after": header}, text=""))
    with pytest.raises(TransientError) as exc:
        _run(routed, "Exemple")
    assert exc.value.retry_after_s == expected


def test_timeout_is_an_error_without_retry(routed) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)
    routed.route = handler
    with pytest.raises(TransientError):
        _run(routed, "Exemple")
    assert len(routed.requests) == 1


def test_cancel_before_request(routed) -> None:
    routed.serve(_json(_load("hit.json")))
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed, "Exemple")
    assert routed.requests == []


# -------------------------------------------------- manifeste et catalogue


def test_manifest_gate_rules(harness) -> None:
    mf = harness.manifest
    assert mf.slug == "gleif_lei" and mf.kind.value == "meta"
    assert [t.value for t in mf.targets] == ["meta"]
    assert mf.trust_tier.value == "local"
    assert mf.author.name == "COSINT" and mf.author.email is None
    assert str(mf.author.url).startswith("https://github.com/")
    assert list(mf.scope.domains) == ["api.gleif.org"]
    assert set(mf.pii_classes) == {"company", "location", "country", "lei_record", "lei_matches"}
    assert mf.rate.per_domain_rps <= 2 and mf.rate.per_target_timeout_s <= 60
    assert "@" not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


def test_market_json() -> None:
    raw = (MODULE_ROOT / "market.json").read_text(encoding="utf-8")
    data = json.loads(raw)
    assert set(data) == {"name", "description", "notice", "entityTypes"}
    assert data["entityTypes"] == ["company", "institution", "unique_identifier"]
    for key, limit in (("name", 200), ("description", 500), ("notice", 800)):
        assert {"fr", "en"} <= set(data[key]) <= {"fr", "en", "pl"}
        for text in data[key].values():
            assert isinstance(text, str) and 0 < len(text) <= limit
    # Rien de promis que le module ne fait pas (societes meres non lues).
    assert "parent" not in raw.lower() and "mère" not in raw.lower()
    assert "@" not in raw


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_synthetic_json() -> None:
    for name in ("hit.json", "hit_single.json", "miss.json", "not_found.json"):
        raw = (FIX / name).read_text(encoding="utf-8")
        json.loads(raw)
        assert "@" not in raw
        assert "\r" not in raw
