"""Tests hors ligne de fr_company_registry.

Le harness standard (core.sdk.testing.module_harness) sert la fixture
courante a chaque requete, via httpx.MockTransport : aucun acces reseau,
aucune resolution DNS. Les fixtures sont synthetiques (structure de la vraie
reponse, identifiants et noms inventes). Les numeros (SIREN, IBAN, numeros
de piece, de telephone ou de securite sociale) sont inventes ; ceux qui
portent une cle de controle ont une cle valide, sauf mention contraire.
"""
from __future__ import annotations

import inspect
import json
import random
import sys
import unicodedata
from pathlib import Path
from typing import Any, Optional

import httpx
import pytest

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
# Module voisin dont la garde des noms est recopiee ici (test de derive).
REGISTRIES_ROOT = MODULE_ROOT.parent / "company_registries"

SIREN = "000000018"
SIRET = "00000001800010"
VAT = "FR66000000018"
PAGE = "https://annuaire-entreprises.data.gouv.fr/entreprise/" + SIREN
OFFICERS = (
    "CAMILLE EXEMPLE (Directeur Général) ; DOMINIQUE ANDRE MODELE (Administrateur) ; "
    "CLAUDE FICTIF (SPECIMEN) (Administrateur) ; MAXIME ESSAI (Administrateur) ; "
    "SACHA GABARIT (Administrateur) ; ALEX PROTOTYPE (Administrateur) ; "
    "CHARLIE ECHANTILLON (Président du conseil d’administration) ; "
    "CABINET FICTIF AUDIT (Commissaire aux comptes titulaire)"
)
COMPANY_FIELDS = [
    ("company", "EXEMPLE INDUSTRIES"),
    ("siren", SIREN),
    ("siret", SIRET),
    ("vat_number", VAT),
    ("status", "active"),
    ("creation_date", "2001-02-03"),
    ("activity_code", "62.01Z"),
    ("legal_form_code", "5710"),
    ("company_category", "PME"),
    ("location", "12 RUE DE L'EXEMPLE 69001 LYON"),
    ("coordinates", "45.7676,4.8345"),
]
PEOPLE = [
    ("full_name", "CAMILLE EXEMPLE"),
    ("full_name", "DOMINIQUE ANDRE MODELE"),
    ("full_name", "CLAUDE FICTIF (SPECIMEN)"),
    ("full_name", "MAXIME ESSAI"),
    ("full_name", "SACHA GABARIT"),
]


class BodyHarness(ModuleHarness):
    """Harness qui sert un corps JSON fabrique par le test.

    ``calls`` compte TOUS les appels au transport, robots.txt compris
    (``requests`` ne liste pas robots.txt) : « aucune requete » strict.
    """

    def __init__(self, module_root: Path) -> None:
        self.response: Optional[httpx.Response] = None
        self.error: Optional[Exception] = None
        self.calls = 0
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        self.calls += 1
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        if self.error is not None:
            raise self.error
        assert self.response is not None, "reponse non definie"
        return self.response

    def serve(self, payload: Any, status: int = 200) -> None:
        self.response = httpx.Response(
            status, headers={"content-type": "application/json"},
            content=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        )


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


@pytest.fixture
def body():
    h = BodyHarness(MODULE_ROOT)
    try:
        yield h
    finally:
        h.close()


def _load(name: str) -> dict:
    return json.loads((FIX / name).read_text(encoding="utf-8"))


def _run(h: ModuleHarness, value: str) -> list:
    return list(h.module.run(Target(kind="meta", value=value), h.ctx))


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


def _py(h: ModuleHarness):
    """Module Python charge par le harness (fonctions de validation)."""
    return inspect.getmodule(type(h.module))


# ------------------------------------------------------------------ hit


def test_lookup_hit_by_siren_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, SIREN)

    assert _fields(findings) == COMPANY_FIELDS + PEOPLE + [("officers", OFFICERS)]
    for f in findings:
        assert f.site == "recherche-entreprises.api.gouv.fr"
        assert f.url == PAGE
        assert f.confidence == 0.9
        assert dict(f.confidence_breakdown) == {"api_200": 0.5, "siren_match": 0.4}
        assert f.field in harness.module.manifest.pii_classes
        assert f.rgpd_basis == "donnee publique volontairement publiee"

    # Une seule requete, dans le scope, sans retry.
    assert len(harness.requests) == 1
    req = harness.requests[0]
    assert req.url.host == "recherche-entreprises.api.gouv.fr"
    assert req.url.path == "/search"
    assert dict(req.url.params) == {"q": SIREN, "page": "1", "per_page": "1"}
    assert harness.egress_hosts == {"recherche-entreprises.api.gouv.fr"}
    assert harness.retry_attempts == 0


@pytest.mark.parametrize("value", [
    SIRET, "000 000 018", "000 000 018 00010", "000.000.018", VAT, "fr 66 000000018",
])
def test_identifier_forms_query_the_siren(harness, value) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, value)
    assert ("siren", SIREN) in _fields(findings)
    assert findings[0].confidence == 0.9
    assert harness.requests[0].url.params.get("q") == SIREN
    assert harness.requests[0].url.params.get("per_page") == "1"


def test_birth_dates_never_emitted(harness) -> None:
    harness.feed_fixture("hit")
    raw = (FIX / "hit.json").read_text(encoding="utf-8")
    assert '"date_de_naissance":"1970-01"' in raw and '"annee_de_naissance":"1976"' in raw
    text = " | ".join(f.value for f in _run(harness, SIREN))
    for year in range(1970, 1977):
        assert str(year) not in text
    assert "naissance" not in text


def test_at_most_five_person_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, SIREN)
    assert [f.value for f in findings if f.field == "full_name"] == [v for _, v in PEOPLE]
    # Les autres dirigeants restent lisibles dans le champ texte unique.
    officers = [f.value for f in findings if f.field == "officers"]
    assert len(officers) == 1
    assert "ALEX PROTOTYPE" in officers[0] and "CABINET FICTIF AUDIT" in officers[0]


def test_name_exact_match_is_a_candidate(harness) -> None:
    harness.feed_fixture("hit_name")
    findings = _run(harness, "  exemple   Industries ")

    # Une recherche par nom ne rend QUE des lignes de candidats : aucun
    # identifiant, adresse ou dirigeant n'est pose sur l'entite cherchee.
    assert _fields(findings) == [
        ("company_match", "EXEMPLE INDUSTRIES — SIREN 000000018 — LYON"),
        ("company_match", "EXEMPLE INDUSTRIES SERVICES — SIREN 000000034 — BORDEAUX"),
    ]
    assert [f.confidence for f in findings] == [0.5, 0.35]
    assert [f.url for f in findings] == [
        PAGE, "https://annuaire-entreprises.data.gouv.fr/entreprise/000000034",
    ]
    assert dict(harness.requests[0].url.params) == {
        "q": "exemple Industries", "page": "1", "per_page": "3",
    }
    # La fiche non diffusible n'apparait nulle part.
    text = " | ".join(f.value for f in findings)
    assert "000000042" not in text and "MASQUE" not in text and "NON-DIFFUSIBLE" not in text


def test_name_partial_match_emits_no_person(harness) -> None:
    harness.feed_fixture("hit_name")
    findings = _run(harness, "Exemple")
    assert {f.field for f in findings} == {"company_match"}
    assert len(findings) == 2
    assert {f.confidence for f in findings} == {0.35}


def test_name_search_never_emits_a_candidate_s_identity(harness) -> None:
    # Regression : le SIREN, le SIRET, la TVA, l'adresse et les dirigeants de la
    # premiere fiche trouvee etaient ecrits sur l'entite cherchee.
    harness.feed_fixture("hit_name")
    for value in ("Exemple", "exemple industries", "exemple industries services"):
        fields = {f.field for f in _run(harness, value)}
        assert fields == {"company_match"}, (value, fields)


def test_sole_trader_address_is_never_emitted(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["complements"]["est_entrepreneur_individuel"] = True
    body.serve(payload)
    fields = [f.field for f in _run(body, SIREN)]
    assert "location" not in fields and "coordinates" not in fields
    assert "siren" in fields and "siret" in fields

    payload = _load("hit.json")
    payload["results"][0]["nature_juridique"] = "1000"
    body.serve(payload)
    fields = [f.field for f in _run(body, SIREN)]
    assert "location" not in fields and "coordinates" not in fields


def test_accents_and_punctuation_ignored_for_exact_match(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["nom_complet"] = "SOCIÉTÉ D'EXEMPLE (SDE)"
    payload["results"][0]["sigle"] = "SDE"
    body.serve(payload)
    assert {f.confidence for f in _run(body, "societe d exemple sde")} == {0.5}
    assert {f.confidence for f in _run(body, "sde")} == {0.5}


def test_exact_name_ranked_second_becomes_the_detailed_record(harness) -> None:
    # Le service classe « EXEMPLE INDUSTRIES » avant la fiche cherchee : c'est
    # pourtant la fiche au nom exact qui doit etre detaillee.
    harness.feed_fixture("hit_name")
    findings = _run(harness, "exemple industries services")
    assert _fields(findings) == [
        ("company_match", "EXEMPLE INDUSTRIES SERVICES — SIREN 000000034 — BORDEAUX"),
        ("company_match", "EXEMPLE INDUSTRIES — SIREN 000000018 — LYON"),
    ]
    assert [f.confidence for f in findings] == [0.5, 0.35]
    assert findings[0].url == "https://annuaire-entreprises.data.gouv.fr/entreprise/000000034"


def test_trailing_newline_in_source_values_is_refused(body) -> None:
    # « $ » accepterait un saut de ligne final : il finirait dans la valeur.
    payload = _load("hit.json")
    rec = payload["results"][0]
    rec["siege"]["siret"] = SIRET + "\n"
    rec["tva"] = [VAT + "\n"]
    rec["date_creation"] = "2001-02-03\n"
    rec["nature_juridique"] = "5710\n"
    rec["siege"]["coordonnees"] = "45.7676,4.8345\n"
    body.serve(payload)
    findings = _run(body, SIREN)
    assert not {f.field for f in findings} & {
        "siret", "vat_number", "creation_date", "legal_form_code", "coordinates",
    }
    assert all("\n" not in f.value and "\n" not in f.url for f in findings)

    payload = _load("hit.json")
    payload["results"][0]["siren"] = SIREN + "\n"
    body.serve(payload)
    assert _run(body, "exemple industries") == []


# ----------------------------------------------------------------- miss


def test_lookup_miss(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "zzqq entreprise introuvable") == []
    assert len(harness.requests) == 1


def test_soft_404_empty_results_is_a_miss(body) -> None:
    body.serve({"results": [], "total_results": 0, "page": 1, "per_page": 1, "total_pages": 0})
    assert _run(body, SIREN) == []


def test_bad_request_is_a_miss(harness) -> None:
    harness.feed_fixture("bad_request")
    assert _run(harness, "abc") == []
    assert harness.retry_attempts == 0


def test_http_404_is_a_miss(body) -> None:
    body.serve({"erreur": "introuvable"}, status=404)
    assert _run(body, SIREN) == []


def test_non_diffusible_record_skipped(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["statut_diffusion"] = "P"
    body.serve(payload)
    assert _run(body, SIREN) == []
    del payload["results"][0]["statut_diffusion"]
    body.serve(payload)
    assert _run(body, SIREN) == []


def test_non_diffusible_seat_hides_address(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["siege"]["statut_diffusion_etablissement"] = "P"
    body.serve(payload)
    fields = {f.field for f in _run(body, SIREN)}
    assert "company" in fields and "siren" in fields
    assert not fields & {"siret", "location", "coordinates"}


def test_identifier_must_match_returned_siren(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["siren"] = "000000026"
    body.serve(payload)
    assert _run(body, SIREN) == []


@pytest.mark.parametrize("value", [
    "", "   ", "ab", "--", "123", "12345678", "0000000180", "000000019", "00000001900010",
    "FR66000000019", "someone@example.org", "https://example.org/x", "a" * 201, "nom\x00cache",
])
def test_unhandled_value_no_request(harness, value) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []


def test_non_string_value_no_request(harness) -> None:
    harness.feed_fixture("hit")
    assert list(harness.module.run(Target(kind="meta", value=None), harness.ctx)) == []  # type: ignore[arg-type]
    assert harness.requests == []


# ---------------------------------- valeurs en forme d'identifiant (B5)


# T-0024 (meme famille que le constat B5) : le module est propose sur les
# fiches « identifiant unique » et part avec « tous les modules compatibles ».
# Avant, un IBAN, un numero de passeport ou de telephone, une plaque ou le
# numero d'un registre etranger partait comme « nom » vers l'API de l'Etat.
# Seuls un SIREN, un SIRET ou un numero de TVA francais a cle valide partent
# (comme SIREN) ; un nom ne part que s'il en a la forme (garde des noms
# copiee de company_registries).

# Numero de securite sociale invente (cle NIR valide, voir test plus bas).
NIR_SAMPLE = "1 85 05 78 006 084 91"
CARD_SAMPLE = "4970 1012 3456 7893"  # carte inventee (cle de Luhn valide)


def _fullwidth(text: str) -> str:
    """Forme pleine largeur des caracteres ASCII (clavier japonais ou chinois)."""
    return "".join(chr(ord(c) + 0xFEE0) if "!" <= c <= "~" else c for c in text)


def _luhn_ok(digits: str) -> bool:
    """Cle de Luhn, recalculee ici sans le module."""
    total = 0
    for i, c in enumerate(reversed(digits)):
        n = int(c) * (2 if i % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


# Chiffres en exposant, que \d ne reconnait pas (str.isdigit, si).
SUPERSCRIPTS = str.maketrans("0123456789", "".join(
    map(chr, (0x2070, 0x00B9, 0x00B2, 0x00B3, *range(0x2074, 0x207A)))))
# Chiffres : ASCII, pleine largeur, arabes-indiens, exposants.
DIGIT_WRITINGS = ("0123456789", _fullwidth("0123456789"),
                  "".join(chr(0x0660 + d) for d in range(10)),
                  "0123456789".translate(SUPERSCRIPTS))
# Separateurs ecrits autrement, que la sonde ramene a l'ASCII : tous les
# tirets Unicode (categorie Pd) de ce Python, signe moins et signes voisins
# (barres, deux-points, points), formes pleine largeur et petites formes,
# traits de liaison, espaces insecables.
DASHES = [chr(c) for c in range(sys.maxunicode + 1) if unicodedata.category(chr(c)) == "Pd"]
SEPARATOR_FORMS = [
    *DASHES, *map(chr, (0x2212, 0x2043, 0x2044, 0x2215, 0x2216, 0x2236, 0x3002, 0xFF61,
                        0x2024, 0xFE52, 0xFE55, 0xFE33, 0x203F, 0x00A0, 0x202F, 0x3000)),
    *(_fullwidth(c) for c in ".:_/\\"),
]
# Remplissages invisibles et marque combinante, retires par la sonde.
INVISIBLE_FILLERS = [chr(c) for c in (0x3164, 0xFFA0, 0x2800, 0x034F)]
# Caracteres de mise en forme invisibles (categorie Cf) : espace sans chasse,
# antiliant, liant, gluon de mots, BOM, trait d'union conditionnel. Glisses
# entre les chiffres, ils coupaient la suite de six chiffres : comme dans
# company_registries, une valeur qui en contient est refusee entiere.
FORMAT_CHARS = [chr(c) for c in (0x200B, 0x200C, 0x200D, 0x2060, 0xFEFF, 0x00AD)]

# Ni un SIREN, ni un SIRET, ni une TVA francaise, ni un nom : aucune requete.
IDENTIFIER_SHAPED = [
    "FR76 3000 6000 0112 3456 7890 189", "FR7630006000011234567890189",
    "GB29 NWBK 6016 1331 9268 19",        # IBAN
    "IBAN : FR76 3000 6000 0112 3456 7890 189",
    "12AB34567", "Passeport 12AB34567",   # piece d'identite
    "Passeport n° 12AB34567", "C01X00T47",
    NIR_SAMPLE,                           # numero de securite sociale
    "+33 6 12 34 00 00", "+33612340000", "06 12 34 00 00",  # telephone
    "Tél. 06 12 34 00 00", "0033 6 12 34 00 00",
    "00000019", "CZ00000019", "CZ IČO 00000019",  # ICO tcheque (cle valide)
    "9990000014", "PL9990000014", "PL NIP 9990000014",  # NIP polonais (cle valide)
    "0000000019", "PL KRS 0000000019",    # numero KRS
    "0000001-9", "FI 0000001-9",          # Y-tunnus finlandais
    "NO 900 000 014 MVA",                 # numero norvegien
    "AB-123-CD", "AB1234",                # plaque
    "prenom.nom", "exemple.example", "www.exemple.example",  # nom d'hote
    "2024-01-04", "04/01/2024", "4/1/85", "12/34",  # dates, chiffres sans lettre
    "bc1qexampleexampleexample0000000000000000",  # forme d'un portefeuille
    "x" * 41,                             # un mot de plus de 40 caracteres
    "1234", "75",                         # chiffres seuls, meme courts
    "529900COSINTTEST0274", "529900COSINTTEST0275",  # LEI (cle valide, puis fausse)
    # Forme de LEI a deux chiffres : seule la regle « forme de LEI » la refuse,
    # une fois retires les blancs, points, deux-points, soulignes et tirets.
    "EXEMPLECOSINTTESTX27", "LEI EXEMPLECOSINTTESTX27",
    "EXEM-PLEC-OSIN-TTES-TX27", "EXEM:PLEC:OSIN:TTES:TX27", "EXEM.PLEC.OSIN.TTES.TX27",
    "EXEM_PLEC_OSIN_TTES_TX27", "LEI: EXEMPLECOSINTTESTX27", "LEI-EXEMPLECOSINTTESTX27",
    _fullwidth("900000308"),              # SIREN en chiffres pleine largeur
    "Numéro SIREN " + "".join(chr(0x0660 + int(d)) for d in "900000308"),  # arabes-indiens
]
# Six chiffres qui se suivent, meme separes par des espaces, points,
# deux-points, soulignes, barres obliques ou inverses, tirets (de toute
# ecriture), ne partent jamais comme nom, meme apres un libelle (decision
# du proprietaire du 30/11 pour company_registries, reprise ici).
LABELLED_IDENTIFIERS = [
    "SIREN de la société Exemple : 900 000 308",
    "Société Exemple 900 000 308",
    "Numéro SIREN 900 000 308", "N° SIREN 900 000 308", "RCS Exemple 900 000 308",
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
    "Numéro de la société 900" + chr(0x00A0) + "000" + chr(0x202F) + "308",  # insecables
    "Téléphone de la gérante " + chr(0x2011).join(("06", "12", "34", "00", "00")),
    "Téléphone de la gérante " + chr(0x2212).join(("06", "12", "34", "00", "00")),
    "Compte 12\\34\\56", "Dossier 12/34/56", "Code du dossier 12_34:56",
    "Passeport n° " + _fullwidth("900000308"),
    "Exemple Industries " + "".join(chr(0x0660 + int(d)) for d in "900000308"),
    "Studio 54 2026 SARL",  # cout accepte : un nom avec six chiffres groupes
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
# Caracteres de mise en forme invisibles entre les chiffres.
FORMAT_CHAR_IDENTIFIERS = [
    "SIREN de la société Exemple " + mark.join(("900", "000", "308")) for mark in FORMAT_CHARS
] + ["Téléphone de Jean Exemple " + chr(0x200B).join(("06", "12", "34", "00", "00"))]
# Noms d'entreprise qui partent toujours, tels que saisis.
COMPANY_NAMES = [
    "Exemple", "Exemple SA", "cosint_probe", "3M France", "Studio 54", "abc", "SDE",
    "Société Exemple & Fils / №1", "Exemple.example SA", "1001 Nuits Exemple",
    "Exemple & Fils 2026", "Exemple & Fils " + _fullwidth("2026"), "M² Exemple",
    "Hôtel 1880 Exemple", "L'Exemple (SAS)", "Exemple Île-de-France",
    chr(0x2010).join(("Exemple", "Deux SARL")),  # envoye tel quel, tiret compris
    "Siren Exemple", "SIRET Conseil",  # le mot seul, sans numero : un nom
    *PLATE_AND_PASSPORT_NEAR_MISSES,
]


@pytest.mark.parametrize(
    "value", IDENTIFIER_SHAPED + LABELLED_IDENTIFIERS + SHORT_LABEL_IDENTIFIERS
    + FORMAT_CHAR_IDENTIFIERS + PLATES_AND_PASSPORTS)
def test_identifier_shaped_value_is_never_sent(body, value) -> None:
    body.serve(_load("hit_name.json"))
    findings = _run(body, value)
    # Strict : aucun appel au transport, pas meme robots.txt.
    assert body.calls == 0, f"requete partie : {[str(r.url) for r in body.requests]}"
    assert body.requests == []
    assert findings == []
    assert _py(body).parse_query(value) is None
    assert body.module.accepts_target(Target(kind="meta", value=value)) is False
    assert body.calls == 0


@pytest.mark.parametrize("value", COMPANY_NAMES)
def test_company_names_are_still_searched(body, value) -> None:
    py = _py(body)
    assert py.parse_query(value) == py.Query("name", value)
    assert body.module.accepts_target(Target(kind="meta", value=value)) is True
    body.serve(_load("miss.json"))
    assert _run(body, value) == []
    assert len(body.requests) == 1
    assert body.requests[0].url.path == "/search"
    assert dict(body.requests[0].url.params) == {"q": value, "page": "1", "per_page": "3"}


@pytest.mark.parametrize("value", [
    SIREN, SIRET, VAT, "000 000 018", "000.000.018", "fr 66 000000018",
    "000" + chr(0x00A0) + "000" + chr(0x202F) + "018", "000 000 018 00010",
])
def test_french_identifiers_are_still_read(body, value) -> None:
    py = _py(body)
    assert py.parse_query(value) == py.Query("identifier", SIREN, SIREN)
    assert body.module.accepts_target(Target(kind="meta", value=value)) is True
    body.serve(_load("hit.json"))
    assert ("siren", SIREN) in _fields(_run(body, value))
    assert dict(body.requests[0].url.params) == {"q": SIREN, "page": "1", "per_page": "1"}


# Decision du proprietaire (30/11, T-0024) : la forme que le module affiche
# dans ses lignes de candidats (« … — SIREN 000000018 — … ») se relance telle
# quelle. Le mot « SIREN » (ou « SIRET »), seul en tete, peut preceder le
# numero ; deux-points et espaces toleres ; la longueur doit etre la sienne.
@pytest.mark.parametrize("value", [
    "SIREN " + SIREN, "siren " + SIREN, "Siren : 000 000 018", "SIREN:000000018",
    "SIREN" + SIREN, "SIREN 000.000.018", "SIRET " + SIRET, "Siret : 000 000 018 00010",
])
def test_labelled_siren_and_siret_are_read(body, value) -> None:
    py = _py(body)
    assert py.parse_query(value) == py.Query("identifier", SIREN, SIREN)
    assert body.module.accepts_target(Target(kind="meta", value=value)) is True
    body.serve(_load("hit.json"))
    assert ("siren", SIREN) in _fields(_run(body, value))
    assert dict(body.requests[0].url.params) == {"q": SIREN, "page": "1", "per_page": "1"}


def test_candidate_line_siren_is_read_back(harness) -> None:
    """Le SIREN recopie depuis une ligne de candidat repart comme identifiant."""
    harness.feed_fixture("hit_name")
    line = next(f.value for f in _run(harness, "exemple industries")
                if f.field == "company_match")
    copied = line.split(" — ")[1]
    assert copied == "SIREN " + SIREN
    py = _py(harness)
    assert py.parse_query(copied) == py.Query("identifier", SIREN, SIREN)


@pytest.mark.parametrize("value", [
    "SIREN 000000019",           # cle de Luhn fausse
    "SIREN " + SIRET,            # quatorze chiffres derriere « SIREN »
    "SIRET " + SIREN,            # neuf chiffres derriere « SIRET »
    "SIREN 0000000180",          # dix chiffres
    "SIREN 12345", "SIRET 1234",  # trop court : ni un numero ni un nom
    "SIREN/000000018", "SIREN # 000000018", "SIREN° 000000018",  # autre signe apres le mot
    "SIREN n° 000000018", "N° SIREN 000000018", "Numéro SIREN 000000018",  # autre libelle
    "SIREN de la société 000000018", "SIREN " + _fullwidth(SIREN),
    "SIREN 000000018 Exemple", "SIREN 000000018 / 000000026",
])
def test_other_labelled_forms_are_never_sent(body, value) -> None:
    body.serve(_load("hit.json"))
    assert _run(body, value) == []
    assert body.calls == 0, value
    assert _py(body).parse_query(value) is None
    assert body.module.accepts_target(Target(kind="meta", value=value)) is False


def test_labelled_numbers_are_only_sent_with_their_own_length(body) -> None:
    """Invariant tire au hasard (graine fixe) : « SIREN » ou « SIRET » suivi
    de chiffres ne part que si la longueur est celle du mot (9 ou 14), en
    chiffres ASCII, avec une cle SIREN valide ; seul le SIREN part."""
    py = _py(body)
    rng = random.Random(20261201)
    labels = ("SIREN", "siren", "Siren :", "SIRET", "Siret:", "SIRET ", "SIREN  : ")
    separators = ("", "", "", " ", ".", "-", "_", chr(0x00A0), "/", chr(0x2011))
    body.serve(_load("miss.json"))
    sent = 0
    for _ in range(3000):
        label = rng.choice(labels)
        size = rng.choice((9, 14, 9, 14, rng.randint(6, 16)))
        writing = rng.choice(("0123456789",) * 3 + (_fullwidth("0123456789"),))
        digits = "".join(writing[rng.randint(0, 9)] for _ in range(size))
        value = label + " " + "".join(
            d + (rng.choice(separators) if rng.random() < 0.2 else "") for d in digits).rstrip()
        query = py.parse_query(value)
        before = body.calls
        assert _run(body, value) == [], value
        ascii_digits = "".join(c for c in digits if c in "0123456789")
        wanted = 9 if label.strip(" :").upper() == "SIREN" else 14
        ok = (ascii_digits == digits and len(digits) == wanted and _luhn_ok(digits[:9])
              and all(c in "0123456789 ._-" or c.isspace() for c in value[len(label):]))
        if not ok:
            assert query is None, ascii(value)
            assert body.calls == before, ascii(value)
            continue
        assert query == py.Query("identifier", digits[:9], digits[:9]), ascii(value)
        assert body.requests[-1].url.params.get("q") == digits[:9]
        sent += 1
    assert sent > 20  # le tirage contient bien des numeros a cle valide


def test_single_dotted_word_is_taken_for_a_host_name(harness) -> None:
    """Cout de la garde : un nom d'un seul mot avec un point ressemble a un
    nom d'hote. Ecrit avec une espace, il part."""
    py = _py(harness)
    for value in ("E.Leclerc", "Exemple.fr", "exemple.example"):
        assert py.parse_query(value) is None, value
    for value in ("E. Leclerc", "Exemple fr", "Exemple.example SA"):
        assert py.parse_query(value) == py.Query("name", value), value


@pytest.mark.parametrize("value", [
    "Code client 12 345", "jdupont75", "né le 4 janvier 1985", "B AB 1234",
    "CNI X4RTBPFW4",
    "Numéro de compte client Exemple : 12'345'678",
    "Téléphone de la gérante " + "".join(map(chr, (0x3007, 0x516D, 0x4E00, 0x4E8C, 0x4E09, 0x56DB))),
])
def test_known_limits_still_leave_as_names(body, value) -> None:
    """Limites ecrites dans le README et LEGAL.md : la garde reste une
    heuristique. Si l'une de ces valeurs cesse de partir, mettre a jour les
    deux textes."""
    py = _py(body)
    assert py.parse_query(value) == py.Query("name", value)
    body.serve(_load("miss.json"))
    assert _run(body, value) == []
    assert body.requests[0].url.params.get("q") == value


def test_accepts_target_matches_parse_query(body) -> None:
    for value in (SIREN, SIRET, VAT, "Exemple", "3M France", "abc"):
        assert body.module.accepts_target(Target(kind="meta", value=value)) is True, value
    for value in (None, 12, "", "!!!", "ab", "nom@exemple.example", "12/34",
                  "+33 6 12 34 00 00", "000000019", "nom" + chr(0x200B) + "cache"):
        assert body.module.accepts_target(Target(kind="meta", value=value)) is False, value  # type: ignore[arg-type]
    assert body.requests == []
    assert body.calls == 0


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


def test_format_characters_are_refused_before_the_guard(harness) -> None:
    """FORMAT_CHAR_IDENTIFIERS : la garde des noms seule les laisserait partir
    (le caractere invisible coupe la suite de chiffres) ; c'est le refus des
    caracteres de categorie C qui les arrete."""
    py = _py(harness)
    for value in FORMAT_CHAR_IDENTIFIERS:
        assert py.looks_like_identifier(py._guard_probe(value)) is False, ascii(value)
        assert py.parse_query(value) is None, ascii(value)


def test_synthetic_samples_have_a_valid_key() -> None:
    """Les valeurs inventees qui portent une cle ont une cle valide."""
    nir = NIR_SAMPLE.replace(" ", "")
    assert len(nir) == 15 and 97 - int(nir[:13]) % 97 == int(nir[13:])
    assert _luhn_ok("900000308") and _luhn_ok("90000030800016")
    assert (12 + 3 * (900000308 % 97)) % 97 == 19  # TVA FR19900000308
    assert _luhn_ok(CARD_SAMPLE.replace(" ", ""))
    assert _luhn_ok(SIREN) and _luhn_ok(SIRET)


def test_value_without_a_letter_is_only_ever_sent_as_a_siren(body) -> None:
    """Invariant tire au hasard (graine fixe) : sans lettre, rien ne part
    comme nom. Seuls neuf ou quatorze chiffres ASCII (separateurs toleres)
    dont la cle SIREN passe partent, et seulement leur SIREN."""
    py = _py(body)
    rng = random.Random(20261130)
    alphabet = ("0123456789" * 3 + " .-:_/+()#,'" + chr(0x00A0) + chr(0x2011)
                + chr(0x2013) + chr(0x2014) + _fullwidth("059"))
    body.serve(_load("miss.json"))
    sent = 0
    for i in range(5000):
        if i % 4 == 0:
            # Neuf ou quatorze chiffres : un sur dix passe la cle SIREN.
            value = "".join(rng.choice("0123456789") for _ in range(rng.choice((9, 14))))
        else:
            value = "".join(rng.choice(alphabet) for _ in range(rng.randint(1, 40)))
        assert not any(c.isalpha() for c in value)
        query = py.parse_query(value)
        before = body.calls
        assert _run(body, value) == [], value
        if query is None:
            assert body.calls == before, value
            assert body.module.accepts_target(Target(kind="meta", value=value)) is False, value
            continue
        digits = "".join(c for c in value if c in "0123456789")
        assert all(c in "0123456789._-" or c.isspace() for c in value), value
        assert len(digits) in (9, 14) and _luhn_ok(digits[:9]), value
        assert query == py.Query("identifier", digits[:9], digits[:9]), value
        assert body.requests[-1].url.params.get("q") == digits[:9]
        sent += 1
    assert sent > 0  # l'echantillon contient bien des SIREN a cle valide


def test_grouped_digits_after_a_label_are_never_sent(body) -> None:
    """Invariant tire au hasard (graine fixe) : libelle + six chiffres groupes."""
    py = _py(body)
    rng = random.Random(20261130)
    # « SIREN » seul en tete est lu comme identifiant (test plus haut) : ici
    # « N° SIREN », qui ne l'est pas.
    labels = ("N° SIREN", "Tél.", "Numéro de compte", "Société Exemple", "Passeport n°",
              "Date de naissance :", "IBAN", "Exemple Industries", "Sécurité sociale :",
              "N° TVA")
    separators = (" ", ".", ":", "_", "/", "\\", "-", " - ", "  ",
                  *SEPARATOR_FORMS, *INVISIBLE_FILLERS)
    body.serve(_load("hit_name.json"))
    for _ in range(3000):
        writing = rng.choice(DIGIT_WRITINGS)
        digits = [writing[rng.randint(0, 9)] for _ in range(rng.randint(6, 14))]
        value = digits[0]
        for digit in digits[1:]:
            value += (rng.choice(separators) if rng.random() < 0.6 else "") + digit
        value = rng.choice(labels) + " " + value
        if rng.random() < 0.3:
            value += " " + rng.choice(("SA", "SAS", "SARL", "EI"))
        assert py.parse_query(value) is None, value
        assert body.module.accepts_target(Target(kind="meta", value=value)) is False, value
        assert _run(body, value) == [], value
    assert body.calls == 0


# Noms qui partent toujours, dans les deux modules.
GUARD_NAMES = [
    "Exemple", "Exemple SA", "cosint_probe", "3M France", "Studio 54",
    "Exemple & Fils 2026", "Société Exemple & Fils / №1", "1001 Nuits Exemple",
]
# Noms, identifiants et cas limites de chaque regle : la garde repond pareil
# dans les deux modules.
GUARD_SAMPLES = [
    *GUARD_NAMES, *COMPANY_NAMES,
    # limites acceptees : cinq chiffres groupes, pseudo, date en lettres, plaque
    "Code client 12 345", "jdupont75", "né le 4 janvier 1985", "B AB 1234",
    *IDENTIFIER_SHAPED, *LABELLED_IDENTIFIERS, *SHORT_LABEL_IDENTIFIERS,
    *FORMAT_CHAR_IDENTIFIERS, *PLATES_AND_PASSPORTS, SIREN, SIRET, VAT, "900 000 308",
    "x" * 40,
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
                          (ours._LEI_SHAPE_RE, theirs._LEI_SHAPE_RE),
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
            assert probe == theirs._guard_probe(value), ascii(value)
            # La garde telle que les deux modules l'appliquent : sur la sonde.
            answers[value] = ours.looks_like_identifier(probe)
            assert answers[value] == theirs.looks_like_identifier(probe), ascii(value)
            assert ours.looks_like_identifier(value) == theirs.looks_like_identifier(value), ascii(value)
    assert len(GUARD_SAMPLES) >= 40
    assert set(answers.values()) == {True, False}
    for value in GUARD_NAMES:
        assert answers[value] is False, value
    for value in LABELLED_IDENTIFIERS + SHORT_LABEL_IDENTIFIERS + PLATES_AND_PASSPORTS:
        assert answers[value] is True, ascii(value)
    for value in PLATE_AND_PASSPORT_NEAR_MISSES:
        assert answers[value] is False, value


def test_spaced_digit_run_rule_is_the_one_decided(harness) -> None:
    """Six chiffres, separes au plus par les separateurs decides, sous toutes
    leurs formes. La regle lit la sonde de _guard_probe."""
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
    # suite : la regle ne retient pas ces separateurs.
    for sep in (",", "'", "+", "(", "a", chr(0x2016), chr(0x00B7), chr(0x066C)):
        assert rule.search(probe(sep.join("123456"))) is None, ascii(sep)


# ------------------------------------------------------ errors / blocks


def test_rate_limit_respected(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, SIREN)
    assert exc.value.retry_after_s == 7.0
    assert len(harness.requests) == 1
    assert harness.retry_attempts == 0


def test_rate_limit_default_retry_after(body) -> None:
    body.serve({"erreur": "trop de requetes"}, status=429)
    with pytest.raises(TransientError) as exc:
        _run(body, SIREN)
    assert exc.value.retry_after_s == 60.0


@pytest.mark.parametrize("header,expected", [
    ("inf", 60.0), ("nan", 60.0), ("1e999", 60.0), ("-5", 0.0), ("999999", 3600.0),
    ("Wed, 21 Oct 2026 07:28:00 GMT", 60.0), ("12", 12.0),
])
def test_retry_after_is_bounded(body, header, expected) -> None:
    body.response = httpx.Response(429, headers={"Retry-After": header}, text="{}")
    with pytest.raises(TransientError) as exc:
        _run(body, SIREN)
    assert exc.value.retry_after_s == expected


@expects_blocked_by(CLOUDFLARE)
def test_blocked_handshake(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, SIREN)
    finally:
        assert harness.retry_attempts == 0
        assert len(harness.requests) == 1


def test_blocked_is_blocked_type(harness) -> None:
    harness.feed_fixture("blocked")
    with pytest.raises(BlockedByTarget):
        _run(harness, "exemple industries")


def test_bare_403_is_blocked(body) -> None:
    body.response = httpx.Response(403, text="Forbidden")
    with pytest.raises(BlockedByTarget):
        _run(body, SIREN)


def test_malformed_json_is_transient(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError, match="json invalide"):
        _run(harness, SIREN)


@pytest.mark.parametrize("payload", [[], {"results": None}, {"erreur": "x"}, "texte"])
def test_unexpected_shape_is_transient(body, payload) -> None:
    body.serve(payload)
    with pytest.raises(TransientError, match="format"):
        _run(body, SIREN)


@pytest.mark.parametrize("status", [500, 502, 503])
def test_server_error_is_transient(body, status) -> None:
    body.response = httpx.Response(status, text="x" * 600)
    with pytest.raises(TransientError):
        _run(body, SIREN)
    assert len(body.requests) == 1


def test_timeout_is_transient(body) -> None:
    body.error = httpx.ReadTimeout("slow")
    with pytest.raises(TransientError):
        _run(body, SIREN)


def test_cancel_before_request(harness) -> None:
    harness.feed_fixture("hit")
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(harness, SIREN)
    assert harness.requests == []


def test_hostile_field_values_are_dropped(body) -> None:
    payload = _load("hit.json")
    rec = payload["results"][0]
    rec["nom_complet"] = "EXEMPLE\u0000 \n INDUSTRIES" + "X" * 500
    rec["date_creation"] = "hier"
    rec["activite_principale"] = {"code": 1}
    rec["nature_juridique"] = "<script>"
    rec["etat_administratif"] = "Z"
    rec["tva"] = ["FR66000000026"]
    rec["siege"]["siret"] = "00000002600013"
    rec["siege"]["coordonnees"] = "ici"
    rec["dirigeants"] = ["x", {"type_dirigeant": "autre", "nom": "N"}, None,
                         {"type_dirigeant": "personne physique", "nom": None, "prenoms": 3}]
    body.serve(payload)
    found = dict(_fields(_run(body, SIREN)))
    assert set(found) == {"company", "siren", "company_category", "location"}
    assert len(found["company"]) == 300 and "\u0000" not in found["company"]
    assert found["company"].startswith("EXEMPLE INDUSTRIESX")


def test_officer_list_is_capped(body) -> None:
    payload = _load("hit.json")
    payload["results"][0]["dirigeants"] = [
        {"type_dirigeant": "personne physique", "nom": f"NOM{i}", "prenoms": "PRENOM",
         "qualite": "Administrateur", "date_de_naissance": "1990-01"}
        for i in range(30)
    ]
    body.serve(payload)
    findings = _run(body, SIREN)
    assert len([f for f in findings if f.field == "full_name"]) == 5
    officers = next(f.value for f in findings if f.field == "officers")
    assert officers.count("PRENOM NOM") == 20 and officers.endswith(" ; +10")
    assert "1990" not in officers


# ----------------------------------------------------------- validation


def test_parse_query_modes(harness) -> None:
    py = _py(harness)
    assert py.parse_query(SIREN) == py.Query("identifier", SIREN, SIREN)
    assert py.parse_query(SIRET) == py.Query("identifier", SIREN, SIREN)
    assert py.parse_query(VAT.lower()) == py.Query("identifier", SIREN, SIREN)
    assert py.parse_query("Exemple  SA") == py.Query("name", "Exemple SA")
    assert py.parse_query("3M France") == py.Query("name", "3M France")
    assert py.parse_query(None) is None
    assert py.parse_query(12) is None


def test_luhn(harness) -> None:
    py = _py(harness)
    assert py.luhn_ok(SIREN) and py.luhn_ok("000000026")
    assert not py.luhn_ok("000000019")


def test_fold_name(harness) -> None:
    assert _py(harness).fold_name("  Société d'Exemple (S.D.E.) ") == "societe d exemple s d e"


# ----------------------------------------------------- manifest / probes


def test_manifest_contract() -> None:
    h = ModuleHarness(MODULE_ROOT)
    try:
        mf = h.manifest
    finally:
        h.close()
    assert mf.slug == "fr_company_registry"
    assert mf.trust_tier.value == "local"
    assert [t.value for t in mf.targets] == ["meta"]
    assert mf.scope.domains == ["recherche-entreprises.api.gouv.fr"]
    assert mf.author.email is None and mf.author.url is not None
    assert set(mf.pii_classes) == {
        "company", "siren", "siret", "vat_number", "status", "creation_date",
        "activity_code", "legal_form_code", "company_category", "location",
        "coordinates", "full_name", "officers", "company_match",
    }
    assert "@" not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


def test_market_json() -> None:
    data = _load("../market.json")
    assert set(data) == {"name", "description", "notice", "entityTypes"}
    assert data["entityTypes"] == ["company", "institution", "unique_identifier"]
    for key in ("name", "description", "notice"):
        assert {"fr", "en"} <= set(data[key])
        assert all(isinstance(v, str) and v.strip() for v in data[key].values())
    assert all(len(v) <= 200 for v in data["name"].values())
    assert all(len(v) <= 500 for v in data["description"].values())
    assert all(len(v) <= 800 for v in data["notice"].values())


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_synthetic_json() -> None:
    for name in ("hit.json", "hit_name.json", "miss.json", "bad_request.json", "rate_limit.json"):
        _load(name)
    for name in ("hit.json", "hit_name.json"):
        for rec in _load(name)["results"]:
            assert rec["siren"].startswith("0000000")
            assert rec["siege"]["siret"].startswith(rec["siren"])
