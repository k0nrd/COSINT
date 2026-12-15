"""Tests HORS LIGNE de phone_parse.

Le module n'utilise jamais le reseau : les fixtures `hit.json` / `miss.json`
sont des jeux de reference (saisie -> champs attendus) rejoues ici, et les
fixtures reseau (blocked, rate_limit) servent a prouver qu'aucune requete
n'est emise quel que soit l'etat du transport factice.
"""
from __future__ import annotations

import dataclasses
import hashlib
import json
import re
from pathlib import Path
from types import MappingProxyType

import pytest

from core.sdk import Degraded, ModuleStatus, Target
from core.sdk.testing import module_harness

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"
DATA = MODULE_ROOT / "data"
LOCK = json.loads((DATA / "dataset.lock.json").read_text(encoding="utf-8"))
FILE_DATE = LOCK["sources"][0]["file_date"]

HIT = json.loads((FIXTURES / "hit.json").read_text(encoding="utf-8"))
MISS = json.loads((FIXTURES / "miss.json").read_text(encoding="utf-8"))

# Les 9 champs de la version 1.0.0 : deja presents sur les tableaux des
# utilisateurs, leurs noms ne changent jamais.
OLD_FIELDS = {
    "phone", "international_format", "valid", "country", "country_code",
    "location", "carrier", "line_type", "timezone",
}
LIBRARY_FIELDS = {
    "national_format", "invalid_reason", "shared_calling_code", "portability",
    "number_scope", "short_number",
}
ARCEP_FIELDS = {
    "range_operator", "range_allocated_on", "range_territory", "range_status",
    "usage_category", "data_date",
}
ALL_FIELDS = OLD_FIELDS | LIBRARY_FIELDS | ARCEP_FIELDS

# Saisies couvrant ensemble tous les champs (exemples de la bibliotheque,
# plages sans abonne, numeros courts de service).
COVERAGE_INPUTS = [
    "+33 6 12 34 56 78", "+33 1 62 00 12 34", "+33 1 99 00 12 34",
    "+33 6 39 98 12 34", "+44 7400 123456", "+44 20 7946 0958",
    "+1 650-253-0000", "+1 800 555 0199", "+33 12", "112", "118712",
]


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _as_dict(findings) -> dict[str, str]:
    out: dict[str, str] = {}
    for f in findings:
        assert f.field not in out, f"champ emis deux fois: {f.field}"
        out[f.field] = f.value
    return out


def _with_config(harness, **config):
    ctx = dataclasses.replace(harness.ctx, config=MappingProxyType(config))
    harness.module.setup(ctx)
    return ctx


# ------------------------------------------------------------------ hit

@pytest.mark.parametrize("case", HIT["cases"], ids=lambda c: c["input"])
def test_hit_exact_fields(harness, case) -> None:
    findings = harness.run(case["input"])
    assert _as_dict(findings) == case["expected"]
    for f in findings:
        if f.field in ARCEP_FIELDS:
            assert f.site == "ARCEP"
            assert f.url.startswith(("https://www.data.gouv.fr/datasets/", "https://www.arcep.fr/"))
        else:
            assert f.site == "libphonenumber"
            assert f.url == "https://github.com/google/libphonenumber"
        assert f.rgpd_basis == "metadonnee technique"
        assert 0.0 <= f.confidence <= 1.0
        assert f.confidence_breakdown
        assert f.raw_evidence
    assert harness.requests == []


def test_confidences_match_spec(harness) -> None:
    conf = {f.field: f.confidence for f in harness.run("+33 6 12 34 56 78")}
    assert conf == {
        "phone": 0.99, "international_format": 0.99, "national_format": 0.99,
        "valid": 0.95, "country": 0.95, "country_code": 0.95,
        "range_operator": 0.90, "range_allocated_on": 0.90, "range_territory": 0.90,
        "usage_category": 0.85, "data_date": 0.90, "portability": 0.90,
        "line_type": 0.90, "number_scope": 0.90,
        "timezone": 0.50,   # mobile : non geographique, liste du pays entier
    }
    loc = {f.field: f.confidence for f in harness.run("+1 650-253-0000")}
    assert loc["location"] == 0.60
    assert loc["timezone"] == 0.85
    assert loc["shared_calling_code"] == 0.95
    bad = {f.field: f.confidence for f in harness.run("+44 7700 900123")}
    assert bad["phone"] == bad["international_format"] == bad["national_format"] == 0.40
    assert bad["invalid_reason"] == 0.95
    free = {f.field: f.confidence for f in harness.run("+33 1 99 00 12 34")}
    assert free["range_status"] == 0.80
    assert {f.field: f.confidence for f in harness.run("112")} == {"short_number": 0.90}


def test_every_emitted_field_declared_in_pii_classes(harness) -> None:
    declared = list(harness.module.manifest.pii_classes)
    assert len(declared) == len(set(declared)) == 21
    assert set(declared) == ALL_FIELDS
    # Les 9 anciens noms restent en tete, dans leur ordre d'origine.
    assert declared[:9] == [
        "phone", "international_format", "valid", "country", "country_code",
        "location", "carrier", "line_type", "timezone",
    ]
    emitted: set[str] = set()
    for value in COVERAGE_INPUTS + [c["input"] for c in HIT["cases"]]:
        emitted |= {f.field for f in harness.run(value)}
    assert emitted == ALL_FIELDS


# ----------------------------------------------------------------- miss

@pytest.mark.parametrize("value", MISS["inputs"])
def test_miss_no_findings(harness, value) -> None:
    assert harness.run(value) == []
    assert harness.ctx.audit_log.findings_emitted == 0


# -------------------------------------------------------- normalisation

@pytest.mark.parametrize("value", [
    "+33612345678",
    "  +33 6 12 34 56 78  ",
    "0033 6 12 34 56 78",
    "0033612345678",
    "tel:+33-6-12-34-56-78",
    "TEL:+33612345678",
    "06 12 34 56 78",          # region par defaut FR
    "06.12.34.56.78",
    "(+33) 6 12 34 56 78",
])
def test_normalisation_variants(harness, value) -> None:
    got = _as_dict(harness.run(value))
    assert got["phone"] == "+33612345678"
    assert got["country_code"] == "FR"
    assert got["line_type"] == "mobile"


def test_default_region_config(harness) -> None:
    ctx = _with_config(harness, default_region="be")
    got = _as_dict(harness.module.run(Target(kind="phone", value="0470 12 34 56"), ctx))
    assert got["phone"] == "+32470123456"
    assert got["country_code"] == "BE"
    # Un numero international ignore la region par defaut.
    got = _as_dict(harness.module.run(Target(kind="phone", value="+44 20 7946 0958"), ctx))
    assert got["country_code"] == "GB"


def test_unknown_default_region_degraded(harness) -> None:
    ctx = _with_config(harness, default_region="XX")
    with pytest.raises(Degraded):
        list(harness.module.run(Target(kind="phone", value="0612345678"), ctx))
    # Une saisie internationale n'a pas besoin de la region.
    got = _as_dict(harness.module.run(Target(kind="phone", value="+33612345678"), ctx))
    assert got["phone"] == "+33612345678"


def test_possible_but_invalid_number(harness) -> None:
    # Plage Ofcom reservee aux fictions : longueur possible, numero non attribue.
    got = _as_dict(harness.run("+44 7700 900123"))
    assert got.pop("invalid_reason").startswith("longueur possible")
    assert got.pop("shared_calling_code").startswith("l'indicatif +44 est partagé par 4 territoires")
    assert got == {
        "phone": "+447700900123",
        "international_format": "+44 7700 900123",
        "national_format": "07700 900123",
        "valid": "false",
    }


def test_non_geographic_number_has_no_country(harness) -> None:
    got = _as_dict(harness.run("+800 1234 5678"))
    assert got["line_type"] == "toll_free"
    assert "country" not in got
    assert "country_code" not in got


def test_overlong_input_ignored(harness) -> None:
    assert harness.run("+33" + "6" * 100) == []


# --------------------------------------------------- hors ligne / reseau

@pytest.mark.parametrize("fixture", ["blocked", "rate_limit", "hit", "miss"])
def test_never_touches_network(harness, fixture) -> None:
    """Quel que soit l'etat du transport (403 Cloudflare, 429...), le module
    ne fait aucune requete : pas de Blocked, pas de TransientError."""
    harness.feed_fixture(fixture)
    got = _as_dict(harness.run("+33 6 12 34 56 78"))
    assert got["phone"] == "+33612345678"
    assert harness.requests == []
    assert harness.egress_hosts == set()
    assert harness.fixture_hits(fixture) == 0


def test_probe_ok_without_network(harness) -> None:
    assert harness.module.probe(harness.ctx) == ModuleStatus.OK
    assert harness.requests == []


def test_missing_library_degraded(harness, monkeypatch) -> None:
    monkeypatch.setattr(harness.module, "_pn", None)
    assert harness.module.probe(harness.ctx) == ModuleStatus.DEGRADED
    with pytest.raises(Degraded):
        harness.run("+33612345678")


def test_lite_package_skips_geodata(harness, monkeypatch) -> None:
    """phonenumberslite : geocoder/carrier/timezone absents -> champs omis."""
    monkeypatch.setattr(harness.module, "_geo", None)
    monkeypatch.setattr(harness.module, "_car", None)
    monkeypatch.setattr(harness.module, "_tz", None)
    monkeypatch.setattr(harness.module, "_data_dir", MODULE_ROOT / "absent")
    got = _as_dict(harness.run("+33 6 12 34 56 78"))
    assert got == {
        "phone": "+33612345678",
        "international_format": "+33 6 12 34 56 78",
        "national_format": "06 12 34 56 78",
        "valid": "true",
        "country_code": "FR",
        "line_type": "mobile",
        "number_scope": "non géographique",
    }


def test_cancel_checked(harness) -> None:
    harness.ctx.cancel_token.set()
    with pytest.raises(Exception) as exc_info:
        harness.run("+33612345678")
    assert "Cancel" in type(exc_info.value).__name__


# ------------------------------------------------ signaux de la bibliotheque

def test_national_format_and_extension(harness) -> None:
    got = _as_dict(harness.run("+33 1 99 00 12 34 ext. 12"))
    # L'extension reste a part : le numero E.164 ne la contient pas.
    assert got["phone"] == "+33199001234"
    assert got["national_format"] == "01 99 00 12 34 ext. 12"


def test_letters_converted_at_parse_time(harness) -> None:
    got = _as_dict(harness.run("+1 800 FLOWERS"))
    assert got["phone"] == "+18003569377"
    assert got["line_type"] == "toll_free"


def test_invalid_reason_too_short_and_too_long(harness) -> None:
    short = _as_dict(harness.run("+33 12"))
    assert short == {"valid": "false", "invalid_reason": "trop court pour ce pays"}
    long_ = _as_dict(harness.run("+33 1 99 00 12 34 56 78"))
    assert long_ == {"valid": "false", "invalid_reason": "trop long pour ce pays"}
    # Un numero valide n'a jamais de raison d'invalidite.
    assert "invalid_reason" not in _as_dict(harness.run("+33 6 12 34 56 78"))


def test_shared_calling_code(harness) -> None:
    us = _as_dict(harness.run("+1 650-253-0000"))
    assert us["shared_calling_code"].startswith("l'indicatif +1 est partagé par 25 territoires")
    gb = _as_dict(harness.run("+44 20 7946 0958"))
    assert gb["shared_calling_code"].startswith("l'indicatif +44 est partagé par 4 territoires")
    assert "shared_calling_code" not in _as_dict(harness.run("+33 6 12 34 56 78"))


def test_timezone_confidence_non_geographic(harness) -> None:
    free = {f.field: f for f in harness.run("+1 800 555 0199")}
    assert free["timezone"].confidence == 0.50
    assert free["timezone"].confidence_breakdown == {"country_wide_list": 0.50}
    assert free["number_scope"].value == "non géographique"
    geo = {f.field: f for f in harness.run("+44 20 7946 0958")}
    assert geo["timezone"].confidence == 0.85
    assert geo["number_scope"].value.startswith("géographique")


def test_carrier_uk_mobile_with_portability(harness) -> None:
    got = {f.field: f for f in harness.run("+44 7400 123456")}
    assert got["carrier"].value == "Three"
    assert got["carrier"].confidence == 0.40
    assert "attributaire d'origine de la tranche" in got["portability"].value
    assert not ARCEP_FIELDS & set(got)
    # Le lieu ne fait que repeter le pays : il n'est pas emis.
    assert "location" not in got


def test_carrier_without_portability_is_060(harness) -> None:
    got = {f.field: f for f in harness.run("+86 138 0013 8000")}
    assert got["carrier"].confidence == 0.60
    assert "portability" not in got


@pytest.mark.parametrize("value, expected", [
    ("112", "numéro court (FR) : numéro d'urgence, gratuit"),
    ("15", "numéro court (FR) : numéro d'urgence, gratuit"),
    ("+33 112", "numéro court (FR) : numéro d'urgence, gratuit"),
    ("33700", "numéro court (FR) : service par SMS, gratuit"),
])
def test_short_number(harness, value, expected) -> None:
    assert _as_dict(harness.run(value)) == {"short_number": expected}


def test_short_number_uses_default_region(harness) -> None:
    ctx = _with_config(harness, default_region="US")
    got = _as_dict(harness.module.run(Target(kind="phone", value="911"), ctx))
    assert got == {"short_number": "numéro court (US) : numéro d'urgence, gratuit"}


# ------------------------------------------------------------ donnees ARCEP

def test_arcep_known_block_gives_holder_and_date(harness) -> None:
    got = _as_dict(harness.run("+33 1 62 00 12 34"))
    assert got["range_operator"] == (
        "bloc 016200 attribué à Manifone le 2021-01-21 : attributaire d'origine "
        "de la tranche (la portabilité n'est pas visible)"
    )
    assert got["range_allocated_on"] == "2021-01-21"
    assert got["range_territory"] == "Métropole"
    assert got["data_date"] == f"fichier ARCEP MAJNUM du {FILE_DATE}"
    assert "range_status" not in got


def test_arcep_number_in_no_block(harness) -> None:
    got = _as_dict(harness.run("+33 1 99 00 12 34"))
    assert got["range_status"] == (
        f"non attribué : aucun bloc du fichier ARCEP du {FILE_DATE} ne contient ce numéro"
    )
    assert FILE_DATE in got["data_date"]
    for field in ("range_operator", "range_allocated_on", "range_territory"):
        assert field not in got


@pytest.mark.parametrize("value", [
    "+44 20 7946 0958", "+1 650-253-0000", "+32 470 12 34 56", "+800 1234 5678",
    "+44 7700 900123",
])
def test_non_french_number_has_no_arcep_field(harness, value) -> None:
    got = _as_dict(harness.run(value))
    assert got and not ARCEP_FIELDS & set(got)


def test_usage_category_verified_multipurpose(harness) -> None:
    for value, prefix in (("+33 1 62 00 12 34", "0162"), ("+33 9 48 00 12 34", "0948")):
        label = _as_dict(harness.run(value))["usage_category"]
        assert "numéro polyvalent vérifié" in label
        assert "systèmes automatisés d'appels et de messages" in label
        assert f"numéros en {prefix}" in label and "lue le 2026-11-17" in label


@pytest.mark.parametrize("value, fragment", [
    ("+33 6 12 34 56 78", "numéro mobile (catégorie ARCEP des numéros en 06"),
    ("+33 7 49 00 12 34", "numéro mobile (catégorie ARCEP des numéros en 074"),
    ("+33 8 01 00 12 34", "service à valeur ajoutée (catégorie ARCEP des numéros en 08"),
    ("+33 1 99 00 12 34", "numéro polyvalent (sans contrainte géographique"),
    ("118712", "renseignements téléphoniques (118 XYZ)"),
    ("3615", "numéro court à quatre chiffres de service à valeur ajoutée"),
])
def test_usage_category_cases(harness, value, fragment) -> None:
    assert fragment in _as_dict(harness.run(value))["usage_category"]


def test_short_number_with_arcep_block(harness) -> None:
    got = _as_dict(harness.run("118712"))
    assert got["short_number"].startswith("numéro court (FR)")
    assert got["range_operator"].startswith("bloc 118712 attribué à Orange le ")
    assert got["range_territory"] == "National"
    # Un numero court sans bloc (urgence) ne dit jamais « non attribue ».
    assert "range_status" not in _as_dict(harness.run("112"))
    # Un code SMS a cinq chiffres ne prend pas la categorie des 3BPQ.
    assert "usage_category" not in _as_dict(harness.run("33700"))


def test_carrier_absent_for_french_number_with_block_holder(harness) -> None:
    got = _as_dict(harness.run("+33 6 12 34 56 78"))
    assert "carrier" not in got
    assert got["range_operator"].startswith("bloc 0612 attribué à ")
    assert "attributaire d'origine de la tranche" in got["range_operator"]


def test_overseas_numbers_use_the_french_plan(harness) -> None:
    reunion = _as_dict(harness.run("+262 692 12 34 56"))
    assert reunion["range_operator"].startswith("bloc 069212 attribué à ")
    assert reunion["range_territory"] == "La Réunion"
    spm = _as_dict(harness.run("+508 41 12 34"))
    assert spm["range_operator"].startswith("bloc 050841 attribué à ")


def test_operator_wording_never_says_operator_of_this_number(harness) -> None:
    for value in COVERAGE_INPUTS:
        for f in harness.run(value):
            assert "opérateur de ce numéro" not in f.value
            if f.field == "range_operator":
                assert "attributaire d'origine de la tranche" in f.value


@pytest.mark.parametrize("folder", [MODULE_ROOT / "absent", FIXTURES])
def test_without_data_files_library_signals_only(harness, monkeypatch, folder) -> None:
    """Donnees ARCEP absentes (dossier inexistant, ou dossier sans les
    fichiers attendus) : pas d'erreur, pas de champ ARCEP, et l'operateur de
    la bibliotheque revient (comme en 1.0.0)."""
    monkeypatch.setattr(harness.module, "_data_dir", folder)
    got = {f.field: f for f in harness.run("+33 6 12 34 56 78")}
    assert not ARCEP_FIELDS & set(got)
    assert got["carrier"].value == "SFR" and got["carrier"].confidence == 0.40
    assert _as_dict(harness.run("118712")) == {"short_number": "numéro court (FR) : surtaxé"}


# ------------------------------------------------------- fichiers embarques

@pytest.mark.parametrize("name", sorted(LOCK["files"]))
def test_lock_hash_matches_data_file(name) -> None:
    data = (DATA / name).read_bytes()
    assert hashlib.sha256(data).hexdigest() == LOCK["files"][name]["sha256"]
    assert len(data) == LOCK["files"][name]["bytes"]
    assert b"\r" not in data


def test_lock_lists_every_csv_and_the_licence() -> None:
    assert sorted(LOCK["files"]) == sorted(p.name for p in DATA.glob("*.csv"))
    assert LOCK["licence"]["id"] == "fr-lo"
    assert LOCK["licence"]["title"] == "Licence Ouverte / Open Licence"
    for source in LOCK["sources"]:
        assert source["dataset_page"].startswith("https://www.data.gouv.fr/datasets/")
        assert len(source["source_sha256"]) == 64
    notice = (DATA / "NOTICE.md").read_text(encoding="utf-8")
    assert f"Source : ARCEP, fichier du {FILE_DATE}, Licence Ouverte" in notice


def test_operators_file_has_exactly_two_columns() -> None:
    lines = (DATA / "fr_operators.csv").read_text(encoding="utf-8").splitlines()
    assert lines[0] == "code;name"
    assert len(lines) > 100
    assert all(line.count(";") == 1 for line in lines)


def test_data_files_shape() -> None:
    blocks = (DATA / "fr_blocks.csv").read_text(encoding="utf-8").splitlines()
    assert blocks[0] == "prefix;operator_code;territory;date"
    assert all(line.count(";") == 3 for line in blocks)
    codes = {line.split(";")[1] for line in blocks[1:]}
    known = {line.split(";")[0] for line in
             (DATA / "fr_operators.csv").read_text(encoding="utf-8").splitlines()[1:]}
    # Seuls les codes dont le nom n'est volontairement pas repris manquent.
    assert codes - known == set(LOCK["withheld_holder_codes"])
    categories = (DATA / "fr_usage_categories.csv").read_text(encoding="utf-8").splitlines()
    assert categories[0] == "prefix;label_fr;label_en;decision;read_on"
    assert all(line.count(";") == 4 for line in categories)


def test_withheld_holder_name_is_never_shipped_nor_emitted(harness) -> None:
    """Attributaire personne physique : son nom n'est ni livre ni affiche ;
    le bloc reste connu par son code."""
    withheld = LOCK["withheld_holder_codes"]
    assert withheld, "le fichier source du verrou contient au moins un tel attributaire"
    operators = (DATA / "fr_operators.csv").read_text(encoding="utf-8").splitlines()[1:]
    assert not {line.split(";")[0] for line in operators} & set(withheld)
    blocks = [line.split(";") for line in
              (DATA / "fr_blocks.csv").read_text(encoding="utf-8").splitlines()[1:]]
    names = {line.split(";", 1)[1] for line in operators}
    for code in withheld:
        prefix = next(b[0] for b in blocks if b[1] == code)
        national = prefix.ljust(10, "0")
        got = _as_dict(harness.run("+33" + national[1:]))
        assert got["range_operator"].startswith(
            f"bloc {prefix} attribué à l'attributaire de code {code} (nom non repris) le ")
        assert "attributaire d'origine de la tranche" in got["range_operator"]
        assert "carrier" not in got
        assert not any(name in got["range_operator"] for name in names)


def test_french_extended_length_number_is_not_declared_impossible(harness) -> None:
    """0700 a 14 chiffres (M2M) : la bibliotheque dit « trop long », le plan
    francais attribue des blocs. Le module ne l'affirme pas faux a 0.95."""
    got = {f.field: f for f in harness.run("+33 7 00 00 01 23 45 67")}
    assert got["valid"].value == "false" and got["valid"].confidence == 0.40
    assert "14 chiffres" in got["invalid_reason"].value
    assert got["range_operator"].value.startswith("bloc 0700000 attribué à ")
    assert "14 chiffres" in got["usage_category"].value
    assert "phone" not in got and "carrier" not in got
    # Meme longueur hors des tranches etendues : toujours « trop long ».
    other = {f.field: f for f in harness.run("+33 6 12 34 56 78 12 34")}
    assert other["valid"].confidence == 0.95
    assert other["invalid_reason"].value == "trop long pour ce pays"
    assert not ARCEP_FIELDS & set(other)
    # Tranche etendue mais 13 chiffres au lieu de 14 : pas de champ ARCEP.
    assert not ARCEP_FIELDS & {f.field for f in harness.run("+33 7 00 00 01 23 45 6")}


def test_confidence_above_half_always_has_a_breakdown(harness) -> None:
    for value in COVERAGE_INPUTS + ["+33 7 00 00 01 23 45 67", "3615", "+262 692 12 34 56"]:
        for f in harness.run(value):
            if f.confidence > 0.5:
                assert f.confidence_breakdown, (value, f.field)
                assert sum(f.confidence_breakdown.values()) <= 1.0


def test_no_python_file_contains_an_email_address() -> None:
    # Les fichiers Python gardent leurs decorateurs ; aucune adresse pour autant.
    script = MODULE_ROOT.parents[2] / "scripts" / "phone-data" / "refresh.py"
    files = [p for p in MODULE_ROOT.rglob("*.py") if "__pycache__" not in p.parts]
    if script.is_file():  # le dossier scripts/ n'est pas livre avec l'application
        files.append(script)
    assert len(files) >= 2
    pattern = re.compile(r"[A-Za-z0-9._%+-]\x40[A-Za-z0-9-]+\.[A-Za-z]{2,}")
    for path in files:
        assert not pattern.search(path.read_text(encoding="utf-8")), path.name


def test_no_shipped_file_contains_an_at_sign() -> None:
    # Donnees, fixtures, manifeste et documents ; le code Python est exclu
    # (ses decorateurs s'ecrivent avec ce caractere).
    files = [p for p in MODULE_ROOT.rglob("*")
             if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".py"]
    assert len(files) >= 12
    for path in files:
        assert b"\x40" not in path.read_bytes(), path.name


# ----------------------------------------------------- hors ligne (suite)

def test_manifest_declares_offline(harness) -> None:
    manifest = harness.module.manifest
    assert manifest.offline is True
    assert manifest.opsec_notice is False
    assert manifest.version == "1.1.0"
    notice = dict(manifest.legal_notice)
    for text in notice.values():
        assert "VPN" not in text
    assert "Hors ligne : aucune requête ne quitte votre poste" in notice["fr"]
    assert "Offline: no request leaves your computer" in notice["en"]


@pytest.mark.parametrize("value", COVERAGE_INPUTS)
def test_no_request_for_any_kind_of_number(harness, value) -> None:
    """Transport en echec (403) charge : la moindre requete se verrait."""
    harness.feed_fixture("blocked")
    assert harness.run(value)
    assert harness.requests == []
    assert harness.egress_hosts == set()
