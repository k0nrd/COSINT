"""Tests hors ligne de company_registries.

RoutedHarness sous-classe ModuleHarness : chaque hote recoit la reponse que
le test lui attribue, via httpx.MockTransport (ni reseau ni DNS). Toutes les
fixtures sont synthetiques : structure des vraies reponses, noms, numeros et
adresses inventes (numeros inventes, a cle de controle valide).
"""
from __future__ import annotations

import copy
import inspect
import json
import random
import re
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional, Union

import httpx
import pytest
import yaml

from core.sdk import BlockedByTarget, ModuleCancelled, Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    ModuleHarness,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIX = MODULE_ROOT / "fixtures"

NO_HOST = "data.brreg.no"
FI_HOST = "avoindata.prh.fi"
CZ_HOST = "ares.gov.cz"
KRS_HOST = "api-krs.ms.gov.pl"
NIP_HOST = "wl-api.mf.gov.pl"
ALL_HOSTS = {NO_HOST, FI_HOST, CZ_HOST, KRS_HOST, NIP_HOST}

NO_NUMBER = "900000014"
FI_NUMBER = "0000001-9"
CZ_NUMBER = "00000019"
KRS_NUMBER = "0000000019"
NIP_NUMBER = "9990000014"

# Saisies : un numero ne part que s'il porte le prefixe de son pays (B5). Les
# *_NUMBER restent le numero attendu dans les URL, les parametres et les
# resultats ; seules les valeurs passees a run/parse_query/accepts_target
# utilisent ces formes.
NO_INPUT = "NO" + NO_NUMBER
FI_INPUT = "FI" + FI_NUMBER
CZ_INPUT = "CZ" + CZ_NUMBER
KRS_INPUT = "KRS" + KRS_NUMBER
NIP_INPUT = "PL" + NIP_NUMBER

NO_URL = "https://data.brreg.no/enhetsregisteret/api/enheter/" + NO_NUMBER
FI_URL = "https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=" + FI_NUMBER
CZ_URL = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/" + CZ_NUMBER
KRS_URL = "https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/" + KRS_NUMBER

NUMBER_BREAKDOWN = {"api_200": 0.5, "number_match": 0.4}
BASIS = "donnee publique volontairement publiee"

# Phrases de l'addendum A.2.3 (avis OPSEC), a retrouver telles quelles.
OPSEC_FR = ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
            "pour une enquête sensible, activez un VPN avant de lancer.")
OPSEC_EN = ("Requests leave from your own IP address, which the services contacted can see; "
            "for a sensitive investigation, turn on a VPN first.")
OPSEC_PL = ("Zapytania wychodzą z Twojego adresu IP, widocznego dla odpytywanych usług; "
            "przy wrażliwym dochodzeniu najpierw włącz VPN.")

Answer = Union[httpx.Response, Exception, Callable[[httpx.Request], httpx.Response]]


def _load(name: str) -> Any:
    return json.loads((FIX / name).read_text(encoding="utf-8"))


def _json(payload: Any, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(
        status, headers={"content-type": "application/json", **(headers or {})},
        content=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
    )


def _blocked() -> httpx.Response:
    return httpx.Response(
        403, headers={"content-type": "text/html", "server": "cloudflare", "cf-ray": "0-TEST"},
        content=(FIX / "blocked.html").read_bytes(),
    )


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse depend de l'hote demande."""

    def __init__(self, module_root: Path) -> None:
        self.routes: dict[str, Answer] = {}
        # Tous les appels au transport, robots.txt compris (``requests`` ne
        # compte pas robots.txt) : « aucune requete » strict.
        self.calls = 0
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        self.calls += 1
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        answer = self.routes.get(request.url.host)
        assert answer is not None, f"hote non attendu : {request.url.host}"
        if isinstance(answer, Exception):
            raise answer
        if callable(answer):
            return answer(request)
        return answer

    def serve(self, host: str, answer: Any, status: int = 200) -> None:
        if isinstance(answer, (httpx.Response, Exception)) or callable(answer):
            self.routes[host] = answer
        else:
            self.routes[host] = _json(answer, status)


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


def _run(h: ModuleHarness, value: Any) -> list:
    return list(h.module.run(Target(kind="meta", value=value), h.ctx))


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


def _py(h: ModuleHarness):
    """Module Python charge par le harness (fonctions de validation)."""
    return inspect.getmodule(type(h.module))


def _text(findings: list) -> str:
    return " | ".join(f"{f.field}={f.value} {f.url}" for f in findings)


def _check_number_findings(h: ModuleHarness, findings: list, host: str, url: str) -> None:
    assert findings, "aucun resultat"
    for f in findings:
        assert f.site == host
        assert f.url == url
        assert f.confidence == 0.9
        assert dict(f.confidence_breakdown) == NUMBER_BREAKDOWN
        assert f.rgpd_basis == BASIS
        assert f.field in h.module.manifest.pii_classes
    assert h.egress_hosts == {host}
    assert h.retry_attempts == 0


# ------------------------------------------------------------ routage


@pytest.mark.parametrize("value,register,term", [
    (NO_INPUT, "no", NO_NUMBER),
    ("NO 900000014", "no", NO_NUMBER),          # forme affichee par le module
    ("NO 900 000 014 MVA", "no", NO_NUMBER),
    ("no900000014", "no", NO_NUMBER),
    ("900000014MVA", "no", NO_NUMBER),
    (FI_INPUT, "fi", FI_NUMBER),
    ("FI00000019", "fi", FI_NUMBER),
    ("fi 0000001-9", "fi", FI_NUMBER),          # forme affichee : « FI 0000001-9 »
    (CZ_INPUT, "cz", CZ_NUMBER),
    ("CZ IČO 00000019", "cz", CZ_NUMBER),       # forme affichee par le module
    ("CZ ICO 00000019", "cz", CZ_NUMBER),
    ("IČO: 00000019", "cz", CZ_NUMBER),
    (KRS_INPUT, "pl_krs", KRS_NUMBER),
    ("KRS 19", "pl_krs", KRS_NUMBER),
    ("krs: 0000000019", "pl_krs", KRS_NUMBER),
    ("PL KRS 0000000019", "pl_krs", KRS_NUMBER),  # forme affichee par le module
    (NIP_INPUT, "pl_nip", NIP_NUMBER),
    ("PL NIP 9990000014", "pl_nip", NIP_NUMBER),  # forme affichee par le module
    ("PL 999-000-00-14", "pl_nip", NIP_NUMBER),
    ("NIP 999 000 00 14", "pl_nip", NIP_NUMBER),
    ("NIP 999-000-00-14", "pl_nip", NIP_NUMBER),
])
def test_number_forms_are_routed_to_one_register(harness, value, register, term) -> None:
    query = _py(harness).parse_query(value)
    assert query is not None
    assert (query.mode, query.register, query.term) == ("number", register, term)


@pytest.mark.parametrize("value", [
    "Exemple Industries", "  Cosint   Probe  ", "Ab 12", "cosint_probe",
    "Société d'Exemple & Fils",
])
def test_free_text_is_a_name(harness, value) -> None:
    query = _py(harness).parse_query(value)
    assert query is not None
    assert (query.mode, query.register) == ("name", "")
    assert query.term == " ".join(value.split())


@pytest.mark.parametrize("value", [
    "", "   ", "ab", "--", "...", "123", "1234567",
    "900000015",          # nu : refuse sans prefixe (et cle norvegienne fausse)
    "100000008",          # nu : refuse sans prefixe
    "00000018",           # nu : refuse sans prefixe (et cle tcheque fausse)
    "0000001-8",          # nu : refuse sans prefixe (et cle finlandaise fausse)
    "FI00000018",         # prefixe, cle finlandaise fausse
    "FI 0000001-8",       # prefixe, Y-tunnus a cle fausse
    "9990000015",         # nu : refuse sans prefixe (et cle NIP fausse)
    "PL9990000015",       # prefixe, cle NIP fausse
    "NO900000015",        # prefixe, cle norvegienne fausse
    "NO100000008",        # prefixe, cle modulo 11 juste, ne commence ni par 8 ni par 9
    "CZ00000018",         # prefixe, cle tcheque fausse
    "CZ IČO 00000018",    # forme affichee, cle tcheque fausse
    "PL NIP 9990000015",  # forme affichee, cle NIP fausse
    "12345678901",        # 11 chiffres
    "00000001800010",     # 14 chiffres (SIRET) : jamais cherche comme un nom
    "FR66000000018",      # TVA d'un autre pays
    "DE123456789",
    "529900COSINTTEST0177",  # forme d'un LEI
    # Forme de LEI a cle fausse et a deux chiffres, dans toutes les ecritures :
    # seule la regle « forme de LEI », qui lit la sonde, la refuse.
    "EXEMPLECOSINTTESTX27", "EXEM PLEC OSIN TTES TX27",
    "".join(chr(ord(c) + 0xFEE0) for c in "EXEMPLECOSINTTESTX27"),  # pleine largeur
    "EXEMPLECOSINTTESTX" + chr(0x0662) + chr(0x0667),             # arabes-indiens
    "Exemple 123456 AS",  # longue suite de chiffres dans un nom
    "someone@example.org", "https://example.org/x", "a" * 201, "nom\x00cache", "A​B C",
])
def test_unhandled_value_no_request(routed, value) -> None:
    assert _py(routed).parse_query(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert _run(routed, value) == []
    assert routed.requests == []
    assert routed.calls == 0


# Seconde relecture : le module est propose sur les fiches « identifiant
# unique ». Une valeur qui a la forme d'un identifiant (compte, plaque, piece,
# portefeuille, nom d'hote, date, telephone) ne doit partir vers AUCUN
# registre, ni comme numero ni comme « nom ».
@pytest.mark.parametrize("value", [
    "GB29 NWBK 6016 1331 9268 19",   # compte bancaire ecrit par groupes
    "AB1234", "AB-123-CD",           # plaques
    "12AB34567", "A1B2C3D4E5",       # numeros de piece
    "Passeport 12AB345",
    "bc1qexampleexampleexample0000000000000000",  # forme d'un portefeuille
    "x" * 41,                        # un seul mot de plus de 40 caracteres
    "exemple.example", "prenom.nom", "www.exemple.example",
    "2024-01-04", "04.01.2024", "04/01/2024",  # dates (20240104 a une cle ICO valide)
    "0612340000",                    # 10 chiffres, cle NIP valide, commence par 0
    "06 12 34 00 00",
])
def test_identifier_shaped_value_is_never_sent(routed, value) -> None:
    assert _py(routed).parse_query(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert _run(routed, value) == []
    assert routed.requests == []
    assert routed.calls == 0


def test_adversarial_numbers_would_pass_the_check_digit(harness) -> None:
    """Les valeurs refusees ci-dessus ne le sont pas par hasard de cle."""
    py = _py(harness)
    assert py.pl_nip_ok("0612340000")
    assert py.cz_ico_ok("20240104")


# B5 : un numero ecrit sans le prefixe de son pays ne part vers AUCUN
# registre, meme quand la cle de controle d'un pays passe. Un SIREN valide qui
# commence par 9 passe aussi la cle norvegienne ; il ne doit pas partir vers
# la Norvege. Chaque registre repondrait (404) : si une requete partait, le
# test le verrait dans ``requests``, pas dans une erreur de route.
@pytest.mark.parametrize("value", [
    "900000308", "900 000 308", "900.000.308",   # SIREN valide, cle norvegienne valide
    "100000009",                                 # SIREN valide qui commence par 1
    "90000030800016", "900 000 308 00016",       # SIRET
    "FR19900000308",                             # TVA francaise
    "00000019", "12345679", "000 00 019", "20240104",           # cle tcheque valide
    "9990000014", "999-000-00-14", "999 000 00 14", "1234563218",  # cle NIP valide
    "0000000019", "0000012345",                  # forme KRS sans « KRS »
    "0000001-9",                                 # Y-tunnus sans « FI »
    "FR76 3000 6000 0112 3456 7890 189",         # IBAN
    "12AB34567", "Passeport 12AB34567",          # piece d'identite
    "529900COSINTTEST0274",                      # forme d'un LEI
    # « No. », « No: » : abreviation de « numero », pas le prefixe de la
    # Norvege (900000308 passe la cle norvegienne).
    "No. 900000308", "No. 900 000 308", "no. 900.000.308", "No: 900 000 308",
    "No.900000014", "NO. 900 000 014 MVA",
])
def test_number_without_country_prefix_is_never_sent(routed, value) -> None:
    for host in ALL_HOSTS:
        routed.serve(host, {"title": "Not Found"}, status=404)
    assert _run(routed, value) == []
    assert routed.requests == [], [str(r.url) for r in routed.requests]
    assert routed.calls == 0
    assert _py(routed).parse_query(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert routed.calls == 0


def _luhn_ok(digits: str) -> bool:
    """Cle de Luhn (SIREN, SIRET), ecrite ici : le module ne la connait pas."""
    total = 0
    for i, c in enumerate(reversed(digits)):
        d = (ord(c) - 48) * (2 if i % 2 else 1)
        total += d - 9 if d > 9 else d
    return total % 10 == 0


def test_bare_numbers_would_pass_the_check_digit(harness) -> None:
    """Les numeros nus refuses ci-dessus le sont par la regle, pas par hasard de cle."""
    py = _py(harness)
    assert py.no_orgnr_ok("900000308")
    assert _luhn_ok("900000308") and _luhn_ok("100000009") and _luhn_ok("90000030800016")
    assert not _luhn_ok("900000309")  # la cle ecrite ici refuse bien
    assert py.cz_ico_ok("00000019") and py.cz_ico_ok("12345679") and py.cz_ico_ok("20240104")
    assert py.pl_nip_ok("9990000014") and py.pl_nip_ok("1234563218")
    assert py.fi_business_id_ok("0000001", "9")


def test_digits_and_separators_alone_never_give_a_query(routed) -> None:
    """Invariant B5 : chiffres et separateurs seuls ne donnent jamais de requete."""
    py = _py(routed)
    rng = random.Random(20261129)  # graine fixe : meme tirage a chaque fois
    separators = " .-:_"
    keyed = {"no": 0, "fi": 0, "cz": 0, "krs": 0, "nip": 0}
    for _ in range(5000):
        # Surtout 8, 9 et 10 chiffres : les longueurs ou une cle peut passer.
        size = rng.choice((8, 9, 10, 8, 9, 10, rng.randint(1, 20)))
        digits = "".join(rng.choice("0123456789") for _ in range(size))
        if size == 10 and rng.random() < 0.1:
            digits = "000" + digits[3:]           # forme d'un numero KRS
        value = "".join(
            c + (rng.choice(separators) if rng.random() < 0.15 else "") for c in digits)
        if size == 8 and rng.random() < 0.3:
            value = digits[:7] + "-" + digits[7]  # forme d'un Y-tunnus
            keyed["fi"] += py.fi_business_id_ok(digits[:7], digits[7])
        if rng.random() < 0.1:
            value = rng.choice(separators) + value
        keyed["no"] += py.no_orgnr_ok(digits)
        keyed["cz"] += py.cz_ico_ok(digits)
        keyed["krs"] += size == 10 and digits.startswith("000")
        keyed["nip"] += digits[0] != "0" and py.pl_nip_ok(digits)
        assert py.parse_query(value) is None, value
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is False, value
        assert _run(routed, value) == [], value
    # Le tirage contient bien des numeros a cle valide : sinon il ne prouve rien.
    assert min(keyed.values()) >= 10, keyed
    assert routed.requests == []
    assert routed.calls == 0


@pytest.mark.parametrize("value", [
    "1881 Gruppen AS", "24SevenOffice AS", "3M Norge AS", "Studio 54 AS", "H2O Exemple Oy",
    "Exemple-Deux AS", "Exemple & Fils 2026",
    "No. 1 Exemple AS",  # « No. » devant un nom : toujours un nom
])
def test_company_names_with_digits_are_still_names(harness, value) -> None:
    query = _py(harness).parse_query(value)
    assert query is not None and query.mode == "name" and query.term == value


# D-A (decision du proprietaire, 30/11) : six chiffres qui se suivent, meme
# separes par des espaces, points, deux-points, soulignes, barres obliques ou
# inverses, tirets (typographiques et signe moins compris), ne partent jamais
# comme nom, meme apres un libelle. Avant, les lettres du libelle faisaient
# passer le numero pour un nom, cherche en Norvege et en Finlande.
NIR_SAMPLE = "1 85 05 78 006 084 91"   # securite sociale inventee (cle valide)
CARD_SAMPLE = "4970 1012 3456 7893"    # carte inventee (cle de Luhn valide)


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


@pytest.mark.parametrize("value", LABELLED_IDENTIFIERS + SHORT_LABEL_IDENTIFIERS + [
    "LEI YWZUMMMOCNAWFKHWAN33",  # mot « LEI » + forme de LEI a 2 chiffres (CR-4)
])
def test_grouped_digits_are_never_sent_as_a_name(routed, value) -> None:
    # Chaque registre repondrait : une requete partie se voit dans ``requests``.
    routed.serve(NO_HOST, {})
    routed.serve(FI_HOST, {"companies": []})
    for host in (CZ_HOST, KRS_HOST, NIP_HOST):
        routed.serve(host, {"title": "Not Found"}, status=404)
    assert _run(routed, value) == []
    assert routed.requests == [], [str(r.url) for r in routed.requests]
    assert routed.calls == 0
    assert _py(routed).parse_query(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert routed.calls == 0


# Decision du proprietaire (30/11, T-0024) : une plaque francaise (SIV : deux
# lettres, trois chiffres, deux lettres) ou un passeport francais (deux
# chiffres, deux lettres, cinq chiffres) coupes par des espaces ou d'autres
# separateurs ne partent jamais comme nom, meme apres un libelle. Ecrits d'un
# bloc ou avec des tirets, la regle des mots meles les refusait deja.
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
# Voisins qui restent des noms : deux chiffres ou quatre, une lettre exclue
# des plaques (I, O, U), un mot de trois lettres, des chiffres colles a une
# lettre ou a un autre chiffre.
PLATE_AND_PASSPORT_NEAR_MISSES = [
    "Exemple AB 12 CD", "Exemple AB 1234 CD", "Exemple AI 123 CD", "Garage du 123 Exemple",
    "Exemple ABC 123 DE", "Studio AB 123", "Exemple 18 AV 1234", "Exemple 18 AVE 12345",
    "Exemple 8 AV 12345",
]


@pytest.mark.parametrize("value", PLATES_AND_PASSPORTS)
def test_plates_and_passports_are_never_sent_as_a_name(routed, value) -> None:
    routed.serve(NO_HOST, {})
    routed.serve(FI_HOST, {"companies": []})
    for host in (CZ_HOST, KRS_HOST, NIP_HOST):
        routed.serve(host, {"title": "Not Found"}, status=404)
    assert _run(routed, value) == []
    assert routed.requests == [], [str(r.url) for r in routed.requests]
    assert routed.calls == 0
    assert _py(routed).parse_query(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    assert routed.calls == 0


@pytest.mark.parametrize("value", PLATE_AND_PASSPORT_NEAR_MISSES)
def test_plate_and_passport_near_misses_are_still_names(harness, value) -> None:
    query = _py(harness).parse_query(value)
    assert query is not None and (query.mode, query.term) == ("name", value)


def test_plate_and_passport_rules_are_the_ones_decided(harness) -> None:
    """Plaque SIV et passeport francais : la regle lit la sonde, ignore la
    casse et exige des mots entiers. Les lettres I, O et U ne figurent sur
    aucune plaque SIV."""
    py = _py(harness)
    plate, passport, probe = py._PLATE_SIV_RE, py._FR_PASSPORT_RE, py._guard_probe
    assert plate.pattern.isascii() and passport.pattern.isascii()
    for sep in ["", " ", "  ", ".", ":", "_", "/", "\\", "-", " - ", *SEPARATOR_FORMS]:
        # Separateur entre les groupes, ou entre chaque caractere.
        assert plate.search(probe(sep.join(("AB", "123", "CD")))), ascii(sep)
        assert plate.search(probe(sep.join("AB123CD"))), ascii(sep)
        assert passport.search(probe(sep.join(("18", "AV", "12345")))), ascii(sep)
        assert passport.search(probe(sep.join("18AV12345"))), ascii(sep)
    # Un autre signe, a une seule place, suffit a couper la forme.
    for sep in (",", "'", "(", "+", chr(0x00B7)):
        for word, rule in (("AB123CD", plate), ("18AV12345", passport)):
            for i in range(1, len(word)):
                cut = word[:i] + sep + word[i:]
                assert rule.search(probe(cut)) is None, (ascii(cut), rule.pattern)
    for letters in ("AI", "OB", "UB"):
        assert plate.search(probe(f"{letters} 123 CD")) is None, letters
        assert plate.search(probe(f"CD 123 {letters}")) is None, letters
    for value in ("XAB 123 CD", "AB 123 CDX", "AB 1234 CD", "AB 12 CD", "1AB 123 CD",
                  "AB 123 CD1", "A 123 CD"):
        assert plate.search(probe(value)) is None, value
    for value in ("118 AV 12345", "18 AV 123456", "18 AVE 12345", "X18 AV 12345",
                  "18 AV 1234", "8 AV 12345", "18 A 12345"):
        assert passport.search(probe(value)) is None, value
    assert py.looks_like_identifier(probe("Plaque " + _fullwidth("ab 123 cd")))
    assert py.looks_like_identifier(probe("Passeport n° " + _fullwidth("18 av 12345")))


def test_labelled_samples_have_a_valid_key() -> None:
    """Les valeurs inventees ci-dessus qui portent une cle ont une cle valide."""
    nir = NIR_SAMPLE.replace(" ", "")
    assert len(nir) == 15 and 97 - int(nir[:13]) % 97 == int(nir[13:])
    assert _luhn_ok(CARD_SAMPLE.replace(" ", "")) and _luhn_ok("900000308")
    assert (12 + 3 * (900000308 % 97)) % 97 == 19  # TVA FR19900000308
    iban = "FR7630006000011234567890189"
    assert int("".join(str(int(c, 36)) for c in iban[4:] + iban[:4])) % 97 == 1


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
        assert py.parse_query(value) is None, value


# Ces noms partent toujours, en Norvege et en Finlande. « BP » (deux
# caracteres) est sous MIN_NAME_LEN : ce module ne l'a jamais cherche.
@pytest.mark.parametrize("value", [
    "Exemple", "Exemple SA", "cosint_probe", "3M Norge AS", "Studio 54 AS",
    "1881 Gruppen AS", "Exemple & Fils 2026", "Société Exemple & Fils / №1",
    "Leipzig Exemple AG", "Exemple & Fils ２０２６",
    "\N{HYPHEN}".join(("Exemple", "Deux AS")),  # envoye tel quel, tiret compris
])
def test_company_names_still_go_to_norway_and_finland(routed, value) -> None:
    query = _py(routed).parse_query(value)
    assert query is not None and (query.mode, query.term) == ("name", value)
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is True
    routed.serve(NO_HOST, {})
    routed.serve(FI_HOST, {"companies": []})
    assert _run(routed, value) == []
    assert [r.url.host for r in routed.requests] == [NO_HOST, FI_HOST]
    assert routed.requests[0].url.params.get("navn") == value
    assert routed.requests[1].url.params.get("name") == value


def test_grouped_digits_after_a_label_never_give_a_query(routed) -> None:
    """Invariant D-A tire au hasard (graine fixe) : libelle + six chiffres groupes."""
    py = _py(routed)
    rng = random.Random(20261130)
    labels = ("SIREN", "Tél.", "Numéro de compte", "Société Exemple", "Passeport n°",
              "Date de naissance :", "IBAN", "Exemple Industries", "Sécurité sociale :")
    separators = (" ", ".", ":", "_", "/", "\\", "-", " - ", "  ",
                  *SEPARATOR_FORMS, *INVISIBLE_FILLERS)
    for _ in range(3000):
        writing = rng.choice(DIGIT_WRITINGS)
        digits = [writing[rng.randint(0, 9)] for _ in range(rng.randint(6, 14))]
        value = digits[0]
        for digit in digits[1:]:
            value += (rng.choice(separators) if rng.random() < 0.6 else "") + digit
        value = rng.choice(labels) + " " + value
        if rng.random() < 0.3:
            value += " " + rng.choice(("AS", "SA", "Oy", "D"))
        assert py.parse_query(value) is None, value
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is False, value
        assert _run(routed, value) == [], value
    assert routed.requests == []
    assert routed.calls == 0


@pytest.mark.parametrize("value", [None, 12, b"900000014", ["x"]])
def test_non_string_value_no_request(routed, value) -> None:
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False  # type: ignore[arg-type]
    assert _run(routed, value) == []
    assert routed.requests == []
    assert routed.calls == 0


def test_accepts_target_true_for_handled_values(routed) -> None:
    # Les numeros avec leur prefixe, et les formes que le module affiche
    # lui-meme (registration_number) : un resultat se relance tel quel.
    for value in (NO_INPUT, FI_INPUT, CZ_INPUT, KRS_INPUT, NIP_INPUT, "Exemple AS",
                  "NO 900000014", "FI 0000001-9", "CZ IČO 00000019",
                  "PL KRS 0000000019", "PL NIP 9990000014"):
        assert routed.module.accepts_target(Target(kind="meta", value=value)) is True, value
    assert routed.requests == []
    assert routed.calls == 0


def test_check_digits(harness) -> None:
    py = _py(harness)
    assert py.no_orgnr_ok("900000014") and py.no_orgnr_ok("900000022")
    assert not py.no_orgnr_ok("900000013") and not py.no_orgnr_ok("90000001")
    assert py.fi_business_id_ok("0000001", "9") and not py.fi_business_id_ok("0000001", "0")
    assert py.cz_ico_ok("00000019") and py.cz_ico_ok("00000027") and not py.cz_ico_ok("00000020")
    assert py.pl_nip_ok("9990000014") and not py.pl_nip_ok("9990000010")


# ------------------------------------------------------------ Norvege


def test_norway_by_number(routed) -> None:
    routed.serve(NO_HOST, _load("no_unit.json"))
    findings = _run(routed, "NO 900 000 014")
    assert _fields(findings) == [
        ("company", "COSINT PROBE AS"),
        ("registration_number", "NO 900000014"),
        ("location", "Eksempelveien 1, 0001 OSLO, Norge"),
        ("status", "enregistrée"),
        ("activity", "62.010 Programmeringstjenester"),
        ("website", "https://www.cosint-probe.example"),
    ]
    _check_number_findings(routed, findings, NO_HOST, NO_URL)
    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.method == "GET"
    assert req.url.path == "/enhetsregisteret/api/enheter/" + NO_NUMBER
    assert dict(req.url.params) == {}


def test_norway_sole_trader_has_no_address(routed) -> None:
    unit = _load("no_unit.json")
    unit["organisasjonsform"] = {"kode": "ENK", "beskrivelse": "Enkeltpersonforetak"}
    routed.serve(NO_HOST, unit)
    fields = [f.field for f in _run(routed, NO_INPUT)]
    assert "company" in fields and "registration_number" in fields
    assert "location" not in fields


@pytest.mark.parametrize("form", [None, {}, {"kode": None}, {"kode": ""}, {"kode": 12}, "ENK"])
def test_norway_unknown_legal_form_has_no_address(routed, form) -> None:
    # Echec ferme : sans code de forme lisible, la fiche peut etre celle d'une
    # personne physique ; son adresse n'est jamais emise.
    unit = _load("no_unit.json")
    if form is None:
        del unit["organisasjonsform"]
    else:
        unit["organisasjonsform"] = form
    routed.serve(NO_HOST, unit)
    fields = [f.field for f in _run(routed, NO_INPUT)]
    assert "company" in fields and "location" not in fields


@pytest.mark.parametrize("flag,expected", [
    ("konkurs", "en faillite"),
    ("underAvvikling", "en liquidation"),
    ("underTvangsavviklingEllerTvangsopplosning", "en liquidation forcée"),
])
def test_norway_status_flags(routed, flag, expected) -> None:
    unit = _load("no_unit.json")
    unit[flag] = True
    routed.serve(NO_HOST, unit)
    assert ("status", expected) in _fields(_run(routed, NO_INPUT))


def test_norway_phone_never_emitted(routed) -> None:
    unit = _load("no_unit.json")
    unit["telefon"] = "55 55 01 00"
    unit["mobil"] = "55 55 01 01"
    unit["epostadresse"] = "kontakt@example.org"
    routed.serve(NO_HOST, unit)
    findings = _run(routed, NO_INPUT)
    assert routed.requests and findings  # la fiche a bien ete lue
    text = _text(findings)
    assert "55 55" not in text and "example.org" not in text


def test_number_must_match_returned_record(routed) -> None:
    unit = _load("no_unit.json")
    unit["organisasjonsnummer"] = "900000022"
    routed.serve(NO_HOST, unit)
    assert _run(routed, NO_INPUT) == []
    assert routed.requests


@pytest.mark.parametrize("status", [400, 404, 410, 422])
def test_unknown_number_is_a_miss(routed, status) -> None:
    routed.serve(NO_HOST, {"feilmelding": "ukjent"}, status=status)
    assert _run(routed, NO_INPUT) == []
    assert len(routed.requests) == 1


# ----------------------------------------------------------- Finlande


def test_finland_by_number(routed) -> None:
    routed.serve(FI_HOST, _load("fi_companies.json"))
    findings = _run(routed, "FI00000019")
    assert _fields(findings) == [
        ("company", "ESIMERKKI OY"),
        ("registration_number", "FI 0000001-9"),
        ("location", "Esimerkkikatu 6 A, 00100 HELSINKI"),
        ("status", "enregistrée"),
        ("activity", "62010 Computer programming activities"),
        ("website", "https://www.esimerkki.example"),
    ]
    _check_number_findings(routed, findings, FI_HOST, FI_URL)
    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.url.path == "/opendata-ytj-api/v3/companies"
    assert dict(req.url.params) == {"businessId": FI_NUMBER}
    # Ni l'ancien nom, ni l'enseigne annexe, ni le « c/o » d'une personne.
    text = _text(findings)
    assert "VANHA" not in text and "Sivutoiminimi" not in text and "Matti" not in text


def test_finland_sole_trader_and_ended_company(routed) -> None:
    payload = _load("fi_companies.json")
    company = payload["companies"][1]
    company["companyForms"][0]["type"] = "26"
    company["endDate"] = "2026-04-30"
    routed.serve(FI_HOST, payload)
    found = _fields(_run(routed, FI_INPUT))
    assert ("status", "radiée (2026-04-30)") in found
    assert "location" not in [f for f, _ in found]

    payload = _load("fi_companies.json")
    company = payload["companies"][1]
    company["companyForms"][0]["descriptions"] = [
        {"languageCode": "3", "description": "Private trader"}]
    routed.serve(FI_HOST, payload)
    fields = [f.field for f in _run(routed, FI_INPUT)]
    assert "company" in fields and "location" not in fields


@pytest.mark.parametrize("label", [
    "Enskild näringsidkare", "Yksityinen elinkeinonharjoittaja", "Kuolinpesä",
    "Luonnollinen henkilö", "Natural person",
])
def test_finland_person_form_in_any_language_hides_the_address(routed, label) -> None:
    # Le libelle anglais existe et ne dit rien : tous les libelles sont lus.
    payload = _load("fi_companies.json")
    payload["companies"][1]["companyForms"][0]["type"] = "99"
    payload["companies"][1]["companyForms"][0]["descriptions"] = [
        {"languageCode": "3", "description": "Other"},
        {"languageCode": "1", "description": label},
    ]
    routed.serve(FI_HOST, payload)
    fields = [f.field for f in _run(routed, FI_INPUT)]
    assert "company" in fields and "location" not in fields
    routed.serve(NO_HOST, {"page": {"totalElements": 0}})
    assert _run(routed, "esimerkki oy") == []


@pytest.mark.parametrize("forms", [None, [], [{"version": 1}], [{"type": 16}]])
def test_finland_unknown_form_is_treated_as_a_person(routed, forms) -> None:
    payload = _load("fi_companies.json")
    payload["companies"][1]["companyForms"] = forms
    routed.serve(FI_HOST, payload)
    fields = [f.field for f in _run(routed, FI_INPUT)]
    assert "company" in fields and "location" not in fields
    routed.serve(NO_HOST, {"page": {"totalElements": 0}})
    assert _run(routed, "esimerkki oy") == []


def test_finland_situation_codes(routed) -> None:
    payload = _load("fi_companies.json")
    payload["companies"][1]["companySituations"] = [{"type": "KONK"}]
    routed.serve(FI_HOST, payload)
    assert ("status", "en faillite") in _fields(_run(routed, FI_INPUT))


def test_finland_empty_answer_is_a_miss(routed) -> None:
    routed.serve(FI_HOST, {"totalResults": 0, "companies": []})
    assert _run(routed, FI_INPUT) == []
    assert routed.requests


# ----------------------------------------------------------- Tchequie


def test_czechia_by_number(routed) -> None:
    routed.serve(CZ_HOST, _load("cz_subject.json"))
    findings = _run(routed, "CZ00000019")
    assert _fields(findings) == [
        ("company", "PŘÍKLAD a.s."),
        ("registration_number", "CZ IČO 00000019"),
        ("location", "Příkladná 1, Staré Město, 11000 Praha 1"),
        ("status", "enregistrée"),
        ("activity", "NACE 62010"),
    ]
    _check_number_findings(routed, findings, CZ_HOST, CZ_URL)
    assert len(routed.requests) == 1
    assert routed.requests[0].url.path.endswith("/rest/ekonomicke-subjekty/" + CZ_NUMBER)
    assert routed.requests[0].method == "GET"


@pytest.mark.parametrize("form", ["101", "105", "107"])
def test_czechia_natural_person_has_no_address(routed, form) -> None:
    subject = _load("cz_subject.json")
    subject["pravniForma"] = form
    routed.serve(CZ_HOST, subject)
    fields = [f.field for f in _run(routed, CZ_INPUT)]
    assert "company" in fields and "location" not in fields


_ABSENT = object()


@pytest.mark.parametrize("form", [
    _ABSENT,                    # champ absent de la reponse
    None, "", "  ", "abc", "12", "1010", [], {}, True, 12.5,   # illisible
    101, 100, 109,              # meme code, ecrit en nombre
    " 101 ",
    "424", "425", 424,          # personne physique etrangere, son etablissement
])
def test_czechia_unknown_or_natural_form_fails_closed(routed, form) -> None:
    # Echec ferme : une forme juridique absente, illisible ou de personne
    # physique ne laisse jamais sortir l'adresse (souvent un domicile).
    subject = _load("cz_subject.json")
    if form is _ABSENT:
        del subject["pravniForma"]
    else:
        subject["pravniForma"] = form
    routed.serve(CZ_HOST, subject)
    findings = _run(routed, CZ_INPUT)
    fields = [f.field for f in findings]
    assert "company" in fields and "registration_number" in fields
    assert "location" not in fields
    assert "Příkladná" not in " ".join(str(f.value) for f in findings)


@pytest.mark.parametrize("form", ["121", "112", 121, "301", "701"])
def test_czechia_company_form_keeps_its_address(routed, form) -> None:
    subject = _load("cz_subject.json")
    subject["pravniForma"] = form
    routed.serve(CZ_HOST, subject)
    assert ("location", "Příkladná 1, Staré Město, 11000 Praha 1") in _fields(_run(routed, CZ_INPUT))


def test_czechia_ended_subject(routed) -> None:
    subject = _load("cz_subject.json")
    subject["datumZaniku"] = "2020-01-31"
    routed.serve(CZ_HOST, subject)
    assert ("status", "radiée (2020-01-31)") in _fields(_run(routed, CZ_INPUT))


# ------------------------------------------------------------ Pologne


def test_poland_krs_by_number(routed) -> None:
    routed.serve(KRS_HOST, _load("pl_krs.json"))
    findings = _run(routed, "KRS 19")
    url = KRS_URL + "?rejestr=P&format=json"
    assert _fields(findings) == [
        ("company", "PRZYKŁAD SPÓŁKA AKCYJNA"),
        ("registration_number", "PL KRS 0000000019"),
        ("registration_number", "PL NIP 9990000014"),
        ("registration_number", "PL REGON 000000019"),
        ("location", "PRZYKŁADOWA 1/2, 00-001 WARSZAWA, POLSKA"),
        ("status", "inscrite au KRS (2001-04-06)"),
        ("activity", "62.01.Z DZIAŁALNOŚĆ ZWIĄZANA Z OPROGRAMOWANIEM"),
        ("website", "https://www.przyklad.example"),
    ]
    _check_number_findings(routed, findings, KRS_HOST, url)
    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.url.path == "/api/krs/OdpisAktualny/" + KRS_NUMBER
    assert dict(req.url.params) == {"rejestr": "P", "format": "json"}


def test_poland_krs_officers_and_mailbox_never_emitted(routed) -> None:
    payload = _load("pl_krs.json")
    seat = payload["odpis"]["dane"]["dzial1"]["siedzibaIAdres"]
    seat["adresPocztyElektronicznej"] = "biuro@example.org"
    routed.serve(KRS_HOST, payload)
    raw = json.dumps(payload, ensure_ascii=False)
    assert "P**********" in raw and "7**********" in raw and "PREZES" in raw
    findings = _run(routed, KRS_INPUT)
    assert routed.requests and findings  # la fiche a bien ete lue
    text = _text(findings)
    assert "*" not in text and "PREZES" not in text and "SAMOISTNA" not in text
    assert "example.org" not in text and "@" not in text


def test_poland_krs_falls_back_to_the_associations_register(routed) -> None:
    payload = _load("pl_krs.json")

    def route(request: httpx.Request) -> httpx.Response:
        if request.url.params.get("rejestr") == "P":
            return _json({"title": "Not Found"}, 404)
        return _json(payload)

    routed.serve(KRS_HOST, route)
    findings = _run(routed, KRS_INPUT)
    assert ("company", "PRZYKŁAD SPÓŁKA AKCYJNA") in _fields(findings)
    assert findings[0].url == KRS_URL + "?rejestr=S&format=json"
    assert [r.url.params.get("rejestr") for r in routed.requests] == ["P", "S"]
    assert routed.retry_attempts == 0


def test_poland_krs_unknown_in_both_registers(routed) -> None:
    routed.serve(KRS_HOST, {"title": "Not Found"}, status=404)
    assert _run(routed, KRS_INPUT) == []
    assert len(routed.requests) == 2


@pytest.mark.parametrize("key,expected", [
    ("likwidacja", "en liquidation"),
    ("postepowanieUpadlosciowe", "en faillite"),
    ("postepowanieRestrukturyzacyjne", "en restructuration"),
])
def test_poland_krs_section_six(routed, key, expected) -> None:
    payload = _load("pl_krs.json")
    payload["odpis"]["dane"]["dzial6"] = {key: [{"x": 1}]}
    routed.serve(KRS_HOST, payload)
    assert ("status", expected) in _fields(_run(routed, KRS_INPUT))


def test_poland_vat_list_by_nip(routed) -> None:
    routed.serve(NIP_HOST, _load("pl_nip.json"))
    findings = _run(routed, "PL 999-000-00-14")
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    req = routed.requests[0]
    sent_day = req.url.params.get("date")
    # La date envoyee est celle du jour (UTC), jamais une date future.
    assert sent_day in {day, (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")}
    url = f"https://wl-api.mf.gov.pl/api/search/nip/{NIP_NUMBER}?date={sent_day}"
    assert _fields(findings) == [
        ("company", "PRZYKŁAD SPÓŁKA AKCYJNA"),
        ("registration_number", "PL NIP 9990000014"),
        ("registration_number", "PL KRS 0000000019"),
        ("registration_number", "PL REGON 000000019"),
        ("location", "PRZYKŁADOWA 1/2, 00-001 WARSZAWA"),
        ("status", "TVA : active (Czynny)"),
    ]
    _check_number_findings(routed, findings, NIP_HOST, url)
    assert len(routed.requests) == 1
    assert req.url.path == "/api/search/nip/" + NIP_NUMBER
    assert list(req.url.params.keys()) == ["date"]


def test_poland_vat_list_never_emits_accounts_or_people(routed) -> None:
    payload = _load("pl_nip.json")
    payload["result"]["subject"]["pesel"] = "70010100000"
    routed.serve(NIP_HOST, payload)
    findings = _run(routed, NIP_INPUT)
    assert routed.requests and findings  # la fiche a bien ete lue
    text = _text(findings)
    assert "0000000000000000000000000" not in text
    assert "PRZYKLADOWY" not in text and "JAN" not in text and "7001" not in text


def test_poland_vat_list_without_krs_has_no_address(routed) -> None:
    payload = _load("pl_nip.json")
    subject = payload["result"]["subject"]
    subject["krs"] = None
    subject["residenceAddress"] = "DOMOWA 3, 00-002 WARSZAWA"
    routed.serve(NIP_HOST, payload)
    found = _fields(_run(routed, NIP_INPUT))
    assert [f for f, _ in found] == ["company", "registration_number", "registration_number", "status"]
    assert "DOMOWA" not in str(found) and "PRZYKŁADOWA 1" not in str(found)


def test_poland_vat_list_unknown_subject(routed) -> None:
    routed.serve(NIP_HOST, {"result": {"subject": None, "requestId": "x"}})
    assert _run(routed, NIP_INPUT) == []
    assert routed.requests


# ------------------------------------------------------- recherche par nom


def test_name_goes_to_norway_and_finland_only(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, {"totalResults": 0, "companies": []})
    findings = _run(routed, "  Cosint   Probe ")

    # Candidats seulement : une ligne par fiche, aucune entite, aucun detail.
    assert _fields(findings) == [
        ("company_match", "COSINT PROBE AS — NO 900000014 — OSLO"),
        ("company_match", "COSINT PROBE HOLDING AS — NO 900000022 — BERGEN"),
    ]
    assert [f.confidence for f in findings] == [0.35, 0.35]
    assert [f.url for f in findings] == [
        NO_URL, "https://data.brreg.no/enhetsregisteret/api/enheter/900000022"]
    for f in findings:
        assert f.site == NO_HOST and f.rgpd_basis == BASIS
        assert f.field in routed.module.manifest.pii_classes
    # L'entrepreneur individuel et la fiche sans rapport n'apparaissent nulle part.
    text = _text(findings)
    assert "KARI" not in text and "900000030" not in text and "ANNET" not in text

    assert [r.url.host for r in routed.requests] == [NO_HOST, FI_HOST]
    assert dict(routed.requests[0].url.params) == {"navn": "Cosint Probe", "size": "5"}
    assert dict(routed.requests[1].url.params) == {"name": "Cosint Probe"}
    assert routed.egress_hosts == {NO_HOST, FI_HOST}
    assert routed.retry_attempts == 0


def test_name_exact_match_is_half_confidence_at_most(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, {"companies": []})
    findings = _run(routed, "cosint probe holding as")
    assert _fields(findings) == [
        ("company_match", "COSINT PROBE HOLDING AS — NO 900000022 — BERGEN")]
    assert findings[0].confidence == 0.5
    assert sum(findings[0].confidence_breakdown.values()) == pytest.approx(0.5)


def test_name_finland_keeps_exact_names_only(routed) -> None:
    routed.serve(NO_HOST, {"page": {"totalElements": 0}})
    routed.serve(FI_HOST, _load("fi_companies.json"))
    findings = _run(routed, "esimerkki oy")
    assert _fields(findings) == [
        ("company_match", "ESIMERKKI OY — FI 0000001-9 — HELSINKI")]
    assert findings[0].confidence == 0.5
    assert findings[0].url == FI_URL and findings[0].site == FI_HOST
    # Un nom seulement approchant ne donne rien en Finlande.
    assert _run(routed, "esimerkki") == []


def test_name_search_never_lists_a_sole_trader(routed) -> None:
    payload = _load("fi_companies.json")
    for company in payload["companies"]:
        company["companyForms"][0]["type"] = "26"
    routed.serve(FI_HOST, payload)
    units = _load("hit.json")
    for unit in units["_embedded"]["enheter"]:
        unit["organisasjonsform"]["kode"] = "ENK"
    routed.serve(NO_HOST, units)
    assert _run(routed, "esimerkki oy") == []
    assert _run(routed, "cosint probe as") == []


def test_name_candidates_are_capped_per_register(routed) -> None:
    units = _load("hit.json")
    base = units["_embedded"]["enheter"][0]
    numbers = ["900000014", "900000022", "900000030", "800000017", "999999999"]
    rows = []
    for i, number in enumerate(numbers):
        row = copy.deepcopy(base)
        row["organisasjonsnummer"] = number
        row["navn"] = f"COSINT PROBE {i} AS"
        rows.append(row)
    rows.append(copy.deepcopy(rows[0]))  # doublon de numero
    units["_embedded"]["enheter"] = rows
    routed.serve(NO_HOST, units)
    routed.serve(FI_HOST, {"companies": []})
    findings = _run(routed, "cosint probe")
    assert len(findings) == 3
    assert len({f.url for f in findings}) == 3


def test_name_search_emits_no_identity_of_a_candidate(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, _load("fi_companies.json"))
    for value in ("cosint probe", "cosint probe as", "esimerkki oy"):
        fields = {f.field for f in _run(routed, value)}
        assert fields == {"company_match"}, (value, fields)


def test_name_is_percent_encoded(routed) -> None:
    routed.serve(NO_HOST, {})
    routed.serve(FI_HOST, {"companies": []})
    assert _run(routed, "Société Exemple & Fils / №1") == []
    for req in routed.requests:
        assert "&Fils" not in str(req.url) and " " not in str(req.url)
    assert routed.requests[0].url.params.get("navn") == "Société Exemple & Fils / №1"
    assert routed.requests[1].url.params.get("name") == "Société Exemple & Fils / №1"


# --------------------------------------------- registre ecarte, synthese


def test_one_register_in_quota_is_skipped_and_named(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, httpx.Response(429, headers={"Retry-After": "30"}, text="{}"))
    findings = _run(routed, "cosint probe")
    assert [f.field for f in findings] == ["company_match", "company_match", "lookup_summary"]
    summary = findings[-1]
    assert re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — ", summary.value)
    assert "registres interrogés : Norvège" in summary.value
    assert "Finlande (quota)" in summary.value and "recherche incomplète" in summary.value
    assert summary.url == "" and summary.site == "company_registries"
    assert summary.confidence == 0.5
    assert summary.rgpd_basis == "metadonnee technique"
    assert summary.field in routed.module.manifest.pii_classes
    assert len(routed.requests) == 2 and routed.retry_attempts == 0


def test_skipped_register_with_no_candidate_leaves_only_the_summary(routed) -> None:
    routed.serve(NO_HOST, _blocked())
    routed.serve(FI_HOST, {"companies": []})
    findings = _run(routed, "esimerkki oy")
    assert [f.field for f in findings] == ["lookup_summary"]
    assert "Norvège (bloqué)" in findings[0].value
    assert "registres interrogés : Finlande" in findings[0].value


def test_no_summary_when_every_register_answered(routed) -> None:
    routed.serve(NO_HOST, {})
    routed.serve(FI_HOST, {"companies": []})
    assert _run(routed, "esimerkki oy") == []


def test_no_summary_for_the_probe_sentinel(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, httpx.Response(500, text="x" * 600))
    findings = _run(routed, "cosint_probe")
    assert findings and {f.field for f in findings} == {"company_match"}


@pytest.mark.parametrize("answer,label", [
    (httpx.Response(500, text="x" * 600), "erreur 500"),
    (httpx.Response(200, text="<html>pas du json"), "réponse illisible"),
    (httpx.Response(200, text="[1, 2]"), "réponse illisible"),
    (httpx.ReadTimeout("slow"), "erreur réseau"),
    (httpx.Response(403, text="Forbidden"), "bloqué"),
])
def test_failing_register_never_ends_a_name_search(routed, answer, label) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, answer)
    findings = _run(routed, "cosint probe")
    assert [f.field for f in findings] == ["company_match", "company_match", "lookup_summary"]
    assert f"Finlande ({label})" in findings[-1].value


def test_both_registers_in_quota_is_transient(routed) -> None:
    routed.serve(NO_HOST, httpx.Response(429, headers={"Retry-After": "7"}, text="{}"))
    routed.serve(FI_HOST, httpx.Response(429, text="{}"))
    with pytest.raises(TransientError, match="rate_limit") as exc:
        _run(routed, "cosint probe")
    assert exc.value.retry_after_s == 7.0
    assert len(routed.requests) == 2 and routed.retry_attempts == 0


def test_both_registers_blocked_is_blocked(routed) -> None:
    routed.serve(NO_HOST, _blocked())
    routed.serve(FI_HOST, _blocked())
    with pytest.raises(BlockedByTarget) as exc:
        _run(routed, "cosint probe")
    assert NO_HOST in exc.value.detail and FI_HOST in exc.value.detail


def test_one_blocked_one_in_quota_is_transient_not_blocked(routed) -> None:
    routed.serve(NO_HOST, _blocked())
    routed.serve(FI_HOST, httpx.Response(429, text="{}"))
    with pytest.raises(TransientError) as exc:
        _run(routed, "cosint probe")
    assert not isinstance(exc.value, BlockedByTarget)


def test_no_new_register_after_the_deadline(routed) -> None:
    routed.serve(NO_HOST, _load("hit.json"))
    routed.serve(FI_HOST, _load("fi_companies.json"))
    start = datetime(2026, 11, 17, 14, 2, tzinfo=timezone.utc)
    clock = iter([start] + [start + timedelta(seconds=60)] * 20)
    object.__setattr__(routed.ctx, "now", lambda: next(clock))
    findings = _run(routed, "cosint probe")
    assert [r.url.host for r in routed.requests] == [NO_HOST]
    assert findings[-1].field == "lookup_summary"
    assert "Finlande (temps écoulé)" in findings[-1].value
    assert findings[-1].value.startswith("2026-11-17 14:03 UTC — ")


# ------------------------------------------------- erreurs, numero seul


def test_number_rate_limit_is_transient(routed) -> None:
    routed.serve(NIP_HOST, httpx.Response(429, headers={"Retry-After": "7"}, text="{}"))
    with pytest.raises(TransientError, match="rate_limit") as exc:
        _run(routed, NIP_INPUT)
    assert exc.value.retry_after_s == 7.0
    assert len(routed.requests) == 1 and routed.retry_attempts == 0


@pytest.mark.parametrize("header,expected", [
    ("inf", 60.0), ("nan", 60.0), ("-5", 0.0), ("999999", 3600.0), ("12", 12.0),
    ("Wed, 21 Oct 2026 07:28:00 GMT", 60.0),
])
def test_retry_after_is_bounded(routed, header, expected) -> None:
    routed.serve(CZ_HOST, httpx.Response(429, headers={"Retry-After": header}, text="{}"))
    with pytest.raises(TransientError) as exc:
        _run(routed, CZ_INPUT)
    assert exc.value.retry_after_s == expected


@expects_blocked_by(CLOUDFLARE)
def test_blocked_handshake(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, NO_INPUT)
    finally:
        assert harness.retry_attempts == 0
        assert len(harness.requests) == 1


def test_bare_403_is_blocked(routed) -> None:
    routed.serve(CZ_HOST, httpx.Response(403, text="Forbidden"))
    with pytest.raises(BlockedByTarget):
        _run(routed, CZ_INPUT)
    assert len(routed.requests) == 1


@pytest.mark.parametrize("status", [500, 502, 503])
def test_server_error_is_transient(routed, status) -> None:
    routed.serve(KRS_HOST, httpx.Response(status, text="x" * 600))
    with pytest.raises(TransientError):
        _run(routed, KRS_INPUT)
    assert len(routed.requests) == 1


def test_malformed_json_is_transient(routed) -> None:
    routed.serve(NO_HOST, httpx.Response(200, text="{pas du json"))
    with pytest.raises(TransientError, match="illisible"):
        _run(routed, NO_INPUT)


def test_timeout_is_transient(routed) -> None:
    routed.serve(FI_HOST, httpx.ReadTimeout("slow"))
    with pytest.raises(TransientError):
        _run(routed, FI_INPUT)


def test_cancel_before_request(routed) -> None:
    routed.serve(NO_HOST, _load("no_unit.json"))
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed, NO_INPUT)
    assert routed.requests == []


def test_hostile_field_values_are_dropped(routed) -> None:
    unit = _load("no_unit.json")
    unit["navn"] = "COSINT\u0000 \n PROBE" + "X" * 500
    unit["hjemmeside"] = "javascript:alert(1)"
    unit["naeringskode1"] = {"kode": "<script>", "beskrivelse": "x"}
    unit["forretningsadresse"] = "ici"
    unit["konkurs"] = "oui"
    routed.serve(NO_HOST, unit)
    found = dict(_fields(_run(routed, NO_INPUT)))
    assert set(found) == {"company", "registration_number", "status"}
    assert len(found["company"]) == 200 and "\u0000" not in found["company"]
    assert found["status"] == "enregistrée"


@pytest.mark.parametrize("raw,expected", [
    ("www.exemple.example", "https://www.exemple.example"),
    ("HTTP://Exemple.Example/chemin?x=1", "https://exemple.example"),
    ("https://exemple.example", "https://exemple.example"),
    ("exemple", ""), ("javascript:alert(1)", ""), ("exemple.example:8080", ""),
    ("user@exemple.example", ""), ("", ""), (None, ""), ("ex emple.example", ""),
    ("пример.example", ""),
])
def test_website_is_normalised_or_dropped(harness, raw, expected) -> None:
    assert _py(harness)._website(raw) == expected


def test_trailing_newline_in_source_values_is_refused(routed) -> None:
    unit = _load("no_unit.json")
    unit["organisasjonsnummer"] = NO_NUMBER + "\n"
    routed.serve(NO_HOST, unit)
    assert _run(routed, NO_INPUT) == []
    assert [r.url.host for r in routed.requests] == [NO_HOST]

    subject = _load("cz_subject.json")
    subject["datumZaniku"] = "2020-01-31\n"
    subject["czNace2008"] = ["62010\n"]
    subject["czNace"] = []
    routed.serve(CZ_HOST, subject)
    findings = _run(routed, CZ_INPUT)
    assert findings  # la fiche a bien ete lue
    assert "activity" not in [f.field for f in findings]
    assert all("\n" not in f.value and "\n" not in f.url for f in findings)


# -------------------------------------------------- regles transverses


def _every_run(routed) -> list:
    """Tous les resultats que le module sait produire avec ses fixtures."""
    routed.serve(NO_HOST, _load("no_unit.json"))
    routed.serve(FI_HOST, _load("fi_companies.json"))
    routed.serve(CZ_HOST, _load("cz_subject.json"))
    routed.serve(KRS_HOST, _load("pl_krs.json"))
    routed.serve(NIP_HOST, _load("pl_nip.json"))
    out = []
    for value in (NO_INPUT, FI_INPUT, CZ_INPUT, KRS_INPUT, NIP_INPUT):
        out.extend(_run(routed, value))
    routed.serve(NO_HOST, _load("hit.json"))
    out.extend(_run(routed, "cosint probe"))
    out.extend(_run(routed, "esimerkki oy"))
    routed.serve(FI_HOST, httpx.Response(429, text="{}"))
    out.extend(_run(routed, "cosint probe as"))
    return out


def test_confidence_rules_hold_for_every_finding(routed) -> None:
    findings = _every_run(routed)
    assert {f.field for f in findings} == set(routed.module.manifest.pii_classes)
    for f in findings:
        if f.confidence > 0.5:
            # Regle D16 du moteur : ventilation non vide, somme <= 1.
            assert f.confidence_breakdown
            assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
        if f.field == "company_match":
            assert f.confidence <= 0.5
        assert len(f.raw_evidence) == 16
        assert f.url == "" or f.url.startswith("https://")


def test_no_person_field_is_ever_emitted(routed) -> None:
    forbidden = {"full_name", "name", "display_name", "officers", "email", "phone",
                 "birth_date", "bank_account", "username", "profile_url"}
    fields = {f.field for f in _every_run(routed)}
    assert {"company", "registration_number", "company_match"} <= fields  # pas creux
    assert not fields & forbidden
    assert not set(routed.module.manifest.pii_classes) & forbidden


def test_requests_stay_in_scope_and_get_only(routed) -> None:
    _every_run(routed)
    scope = set(routed.module.manifest.scope.domains)
    assert scope == ALL_HOSTS
    assert routed.egress_hosts <= scope
    assert {r.method for r in routed.requests} == {"GET"}
    assert routed.retry_attempts == 0


@pytest.mark.parametrize("value,hosts,most", [
    (NO_INPUT, {NO_HOST}, 1), (FI_INPUT, {FI_HOST}, 1), (CZ_INPUT, {CZ_HOST}, 1),
    (NIP_INPUT, {NIP_HOST}, 1), (KRS_INPUT, {KRS_HOST}, 2),
    ("cosint probe", {NO_HOST, FI_HOST}, 2),
])
def test_a_number_is_sent_to_its_own_register_only(routed, value, hosts, most) -> None:
    for host in ALL_HOSTS:
        routed.serve(host, {"title": "Not Found"}, status=404)
    assert _run(routed, value) == []
    assert routed.egress_hosts == hosts
    assert len(routed.requests) <= most


def test_module_hosts_match_the_manifest(harness) -> None:
    py = _py(harness)
    assert set(py.HOSTS.values()) == set(harness.module.manifest.scope.domains)
    assert set(py.NAME_REGISTERS) == {"no", "fi"}


# ------------------------------------------------- manifeste et Market


def test_manifest_opsec_notice_and_author() -> None:
    raw = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert raw["opsec_notice"] is True
    assert "offline" not in raw
    assert raw["author"] == {"name": "COSINT", "url": "https://github.com/k0nrd/COSINT"}
    assert raw["trust_tier"] == "local" and raw["kind"] == "meta" and raw["targets"] == ["meta"]
    assert raw["scope"]["auth"] == "none" and raw["scope"]["reads_only"] is True
    assert raw["legal"]["robots_policy"] == "strict" and raw["legal"]["robots_exceptions"] == []
    notice = {lang: " ".join(text.split()) for lang, text in raw["legal_notice"].items()}
    assert OPSEC_FR in notice["fr"] and OPSEC_EN in notice["en"]
    for text in notice.values():
        assert re.search(r"\bVPN\b", text)


def test_market_json_limits_and_opsec_sentence() -> None:
    catalog = _load("../market.json")
    assert set(catalog) == {"name", "description", "notice", "entityTypes"}
    assert catalog["entityTypes"] == ["company", "institution", "unique_identifier"]
    for key, limit in (("name", 200), ("description", 500), ("notice", 800)):
        assert set(catalog[key]) == {"fr", "en", "pl"}
        for lang, text in catalog[key].items():
            assert 0 < len(text) <= limit, (key, lang, len(text))
    assert OPSEC_FR.replace("’", "'") in catalog["notice"]["fr"].replace("’", "'")
    assert OPSEC_EN in catalog["notice"]["en"]
    assert OPSEC_PL in catalog["notice"]["pl"]
    raw = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert catalog["name"]["fr"] == raw["name"]
    assert catalog["description"]["fr"] == raw["description"]
    # Le texte francais de l'interface n'emploie que l'apostrophe typographique.
    assert "'" not in catalog["name"]["fr"] + catalog["description"]["fr"] + catalog["notice"]["fr"]


def test_no_mailbox_address_in_shipped_files() -> None:
    for path in MODULE_ROOT.rglob("*"):
        if not path.is_file() or "__pycache__" in path.parts or "tests" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"[\w.+-]+@[\w-]+\.\w", text), path.name
        if path.suffix != ".py":  # un decorateur Python n'est pas une adresse
            assert "@" not in text, path.name


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results
