"""Tests hors ligne de phone_complaints_us.

Le harness standard (core.sdk.testing.module_harness) sert la fixture courante
a chaque requete : il couvre les sondes hit/miss/blocked. RoutedHarness
sous-classe ModuleHarness pour repondre avec un statut, des en-tetes ou un
corps choisis par le test — toujours via httpx.MockTransport, sans reseau ni
DNS.

Tous les numeros sont pris dans la plage nord-americaine reservee a la fiction
(555-0100 a 555-0199) ; toutes les reponses sont inventees.
"""
from __future__ import annotations

import inspect
import json
import re
from pathlib import Path
from typing import Callable, Optional

import httpx
import pytest

from core.linter import lint_module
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

NUMBER = "+12025550143"
DIGITS = "2025550143"
SPELLINGS = ("202-555-0143", "2025550143", "(202) 555-0143")

API = "https://opendata.fcc.gov/resource/3xyp-aqkj.json"
PAGE = "https://opendata.fcc.gov/d/3xyp-aqkj"
BASIS = "donnee publique volontairement publiee"
FOUR_KEYS = {"issue", "count", "min_ticket_created", "max_ticket_created"}

# Valeurs placees dans des champs que le module ne doit jamais lire.
SECRET_CITY = "Villeinventee"
SECRET_ZIP = "99999"
SECRET_TEXT = "texte libre du consommateur"

Route = Callable[[httpx.Request], httpx.Response]


def _fx(name: str, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(status, headers=headers or {}, content=(FIX / name).read_bytes())


def _json(payload: object, status: int = 200) -> httpx.Response:
    return httpx.Response(status, json=payload)


def _row(issue: object = "Unwanted Calls", count: object = "1",
         first: object = "2019-02-11T14:05:09.000Z",
         last: object = "2019-02-11T14:05:09.000Z", **extra: object) -> dict:
    row = {"issue": issue, "count": count,
           "min_ticket_created": first, "max_ticket_created": last}
    row.update(extra)
    return row


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse (robots.txt compris) est fournie par le test."""

    def __init__(self, module_root: Path) -> None:
        self.route: Optional[Route] = None
        self.robots: httpx.Response = httpx.Response(404, text="")
        self.robots_requests = 0
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        if request.url.path == "/robots.txt":
            self.robots_requests += 1
            return self.robots
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        assert self.route is not None, "route non definie"
        return self.route(request)

    def answer(self, response: httpx.Response) -> None:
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


@pytest.fixture
def mod(harness):
    """Module Python charge par le harness (fonctions pures)."""
    return inspect.getmodule(type(harness.module))


def _run(h: ModuleHarness, value: object, kind: str = "phone") -> list:
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))  # type: ignore[arg-type]


def _by_field(findings: list) -> dict[str, str]:
    return {f.field: f.value for f in findings}


# ------------------------------------------------------------------ hit


def test_hit_exact_findings(routed) -> None:
    routed.answer(_json([
        _row("Unwanted Calls", "4", "2019-02-11T14:05:09.000Z", "2023-06-30T18:42:51.000Z"),
        _row("Robocalls", "1", "2018-12-05T15:01:19.000Z", "2018-12-05T15:01:19.000Z"),
    ]))
    findings = _run(routed, NUMBER)

    assert [(f.field, f.value) for f in findings] == [
        ("complaint_count",
         "5 signalements de consommateurs américains d’appels affichant ce numéro "
         "entre 2018-12-05 et 2023-06-30 "
         "(FCC, non vérifiés ; les numéros affichés sont souvent usurpés)"),
        ("complaint_period", "2018-12-05 / 2023-06-30"),
        ("complaint_types", "Unwanted Calls (4) ; Robocalls (1)"),
    ]
    for f in findings:
        assert f.site == "opendata.fcc.gov"
        assert f.url == PAGE            # meme lien : aucun pivot, aucune fiche creee
        assert f.field in routed.module.manifest.pii_classes
        assert f.confidence == pytest.approx(0.50)
        assert f.rgpd_basis == BASIS
        assert len(f.raw_evidence) == 16
    assert routed.retry_attempts == 0
    assert routed.egress_hosts == {"opendata.fcc.gov"}


def test_exactly_one_request_with_the_three_spellings(routed) -> None:
    routed.answer(_json([_row(count="3")]))
    _run(routed, NUMBER)

    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.method == "GET"
    assert str(req.url).split("?", 1)[0] == API
    params = req.url.params
    assert set(params.keys()) == {"$select", "$group", "$where"}
    assert params["$select"] == "issue,count(*),min(ticket_created),max(ticket_created)"
    assert params["$group"] == "issue"
    listed = "'202-555-0143','2025550143','(202) 555-0143'"
    assert params["$where"] == (
        f"caller_id_number in ({listed}) "
        f"OR advertiser_business_phone_number in ({listed})"
    )
    # Ni cookie, ni en-tete d'authentification, ni jeton d'application.
    for header in ("cookie", "authorization", "x-app-token"):
        assert header not in req.headers


@pytest.mark.parametrize("count,confidence", [
    ("1", 0.30), ("2", 0.30), ("3", 0.50), ("5", 0.50), ("4821", 0.50),
])
def test_confidence_follows_the_count_and_never_exceeds_half(routed, count, confidence) -> None:
    routed.answer(_json([_row(count=count)]))
    findings = _run(routed, NUMBER)
    assert findings
    for f in findings:
        assert f.confidence == pytest.approx(confidence)
        assert f.confidence <= 0.5
        assert f.rgpd_basis == BASIS


def test_one_complaint_is_written_in_the_singular(routed) -> None:
    routed.answer(_json([_row(count="1")]))
    values = _by_field(_run(routed, NUMBER))
    assert values["complaint_count"] == (
        "1 signalement d’un consommateur américain d’un appel affichant ce numéro "
        "le 2019-02-11 (FCC, non vérifié ; les numéros affichés sont souvent usurpés)"
    )
    assert values["complaint_period"] == "2019-02-11 / 2019-02-11"


def test_count_as_integer_and_split_over_two_rows(routed) -> None:
    routed.answer(_json([_row("Unwanted Calls", 1), _row("Telemarketing", 1,
                                                        "2020-01-02T00:00:00.000Z",
                                                        "2020-01-02T00:00:00.000Z")]))
    findings = _run(routed, NUMBER)
    assert _by_field(findings)["complaint_count"].startswith("2 signalements ")
    assert all(f.confidence == pytest.approx(0.30) for f in findings)


def test_wording_says_displayed_never_called_by(routed) -> None:
    routed.answer(_json([_row(count="12")]))
    sentence = _by_field(_run(routed, NUMBER))["complaint_count"]
    assert "affichant ce numéro" in sentence
    assert "non vérifiés" in sentence and "usurpés" in sentence
    assert "'" not in sentence          # apostrophe typographique uniquement


def test_missing_dates_drop_the_period_only(routed) -> None:
    routed.answer(_json([_row(count="3", first=None, last="pas une date")]))
    findings = _run(routed, NUMBER)
    assert [f.field for f in findings] == ["complaint_count", "complaint_types"]
    assert _by_field(findings)["complaint_count"] == (
        "3 signalements de consommateurs américains d’appels affichant ce numéro "
        "(FCC, non vérifiés ; les numéros affichés sont souvent usurpés)"
    )


def test_types_are_sorted_capped_and_cleaned(routed) -> None:
    rows = [_row(f"Motif {i}", str(i)) for i in range(1, 8)]
    rows.append(_row(None, "2"))
    rows.append(_row("  Motif\x00  avec\n espaces " + "x" * 200, "9"))
    routed.answer(_json(rows))
    types = _by_field(_run(routed, NUMBER))["complaint_types"]
    parts = types.split(" ; ")
    assert len(parts) == 6
    assert parts[0].startswith("Motif avec espaces x") and parts[0].endswith(" (9)")
    assert len(parts[0]) <= 80 + len(" (9)")
    assert parts[1:5] == ["Motif 7 (7)", "Motif 6 (6)", "Motif 5 (5)", "Motif 4 (4)"]
    # 3 + 2 + 1 et le motif absent (2) regroupes.
    assert parts[5] == "autres motifs (8)"
    assert "\x00" not in types and "\n" not in types


def test_same_label_twice_is_added_up(routed) -> None:
    routed.answer(_json([_row("Unwanted Calls", "2"), _row("Unwanted Calls", "3")]))
    assert _by_field(_run(routed, NUMBER))["complaint_types"] == "Unwanted Calls (5)"


def test_no_finding_field_is_a_pivot(routed) -> None:
    routed.answer(_json([_row(count="3")]))
    fields = {f.field for f in _run(routed, NUMBER)}
    assert fields == {"complaint_count", "complaint_period", "complaint_types"}
    assert fields == set(routed.module.manifest.pii_classes)


# ------------------------------------------------- champs jamais lus


def test_other_row_fields_never_reach_a_finding(routed) -> None:
    routed.answer(_json([_row(
        count="3", city=SECRET_CITY, state="ZZ", zip=SECRET_ZIP,
        caller_id_number="202-555-0143", type_of_call_or_messge=SECRET_TEXT,
        location_1={"human_address": SECRET_TEXT},
        type_of_property_goods_or_services=SECRET_TEXT,
    )]))
    findings = _run(routed, NUMBER)
    assert len(findings) == 3
    for f in findings:
        for secret in (SECRET_CITY, SECRET_ZIP, SECRET_TEXT, "ZZ"):
            assert secret not in f.value
            assert secret not in f.url


class _Recorder(dict):
    """dict qui note chaque cle lue."""

    def __init__(self, *args: object, **kwargs: object) -> None:
        super().__init__(*args, **kwargs)
        self.read: set[object] = set()

    def get(self, key, default=None):  # type: ignore[override]
        self.read.add(key)
        return super().get(key, default)

    def __getitem__(self, key):  # type: ignore[override]
        self.read.add(key)
        return super().__getitem__(key)

    def _forbidden(self, *args: object, **kwargs: object):
        raise AssertionError("parcours de toute la ligne interdit")

    items = values = keys = __iter__ = _forbidden  # type: ignore[assignment]


def test_only_the_four_selected_keys_are_read(mod) -> None:
    row = _Recorder(_row(count="3", city=SECRET_CITY, state="ZZ", zip=SECRET_ZIP))
    summary = mod.parse_rows([row])
    assert summary.total == 3
    assert row.read == FOUR_KEYS


def test_source_names_no_consumer_field() -> None:
    # Tout le fichier, commentaires et docstrings compris.
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert "caller_id_number" in source          # le controle lit bien le bon fichier
    for name in ("city", "state", "zip", "location_1", "type_of_call", "issue_type",
                 "method", "date_created", "issue_time", "type_of_property"):
        assert not re.search(rf"\b{name}", source), name


@pytest.mark.parametrize("first,last", [
    ("0001-01-01T00:00:00.000Z", "2019-02-11T14:05:09.000Z"),   # avant le debut du jeu
    ("2019-02-11T14:05:09.000Z", "9999-12-31T00:00:00.000Z"),   # dans le futur
    ("2014-09-30T23:59:59.000Z", "2019-02-11T14:05:09.000Z"),
])
def test_implausible_dates_never_reach_a_finding(routed, first, last) -> None:
    routed.answer(_json([_row(count="3", first=first, last=last)]))
    values = _by_field(_run(routed, NUMBER))
    assert values["complaint_period"] == "2019-02-11 / 2019-02-11"
    assert " le 2019-02-11 " in values["complaint_count"]
    for value in values.values():
        assert "0001" not in value and "9999" not in value and "2014-09" not in value


def test_only_implausible_dates_drop_the_period(routed) -> None:
    routed.answer(_json([_row(count="3", first="1970-01-01T00:00:00.000Z",
                              last="2999-01-01T00:00:00.000Z")]))
    assert [f.field for f in _run(routed, NUMBER)] == ["complaint_count", "complaint_types"]


@pytest.mark.parametrize("issue", [
    "quelquun@example.org",
    "voir https://example.org/page",
    "//example.org",
])
def test_label_carrying_an_address_is_not_copied(routed, issue) -> None:
    routed.answer(_json([_row(issue, "3")]))
    types = _by_field(_run(routed, NUMBER))["complaint_types"]
    assert types == "motif non précisé (3)"


def test_label_keeps_category_characters_only(routed) -> None:
    routed.answer(_json([
        _row("Number Portability (keeping your number if you change providers)", "2"),
        _row("Open Internet/Net Neutrality", "1"),
        _row("<b>Unwanted</b> \u202eCalls; \"x\" {y} [z] = 1 | 2 \\ 3", "4"),
    ]))
    types = _by_field(_run(routed, NUMBER))["complaint_types"]
    assert types == (
        "bUnwanted/b Calls x y z 1 2 3 (4) ; "
        "Number Portability (keeping your number if you change providers) (2) ; "
        "Open Internet/Net Neutrality (1)"
    )
    for ch in "<>\"{}[]=|\\\u202e":
        assert ch not in types


# ----------------------------------------------------------------- miss


def test_empty_list_gives_no_finding(routed) -> None:
    routed.answer(_json([]))
    assert _run(routed, NUMBER) == []
    assert len(routed.requests) == 1


def test_not_found_gives_no_finding(routed) -> None:
    routed.answer(httpx.Response(404, json={"error": True}))
    assert _run(routed, NUMBER) == []


@pytest.mark.parametrize("headers", [{}, {"retry-after": "30"}])
def test_rate_limit_429_is_reported_never_as_nothing_found(routed, headers) -> None:
    # Quota atteint : l'application affiche « bloque par le site (trop de
    # requetes, reessayez plus tard) » pour le texte exact "rate_limit".
    routed.answer(httpx.Response(429, headers=headers, json={"error": True}))
    with pytest.raises(TransientError) as err:
        _run(routed, NUMBER)
    assert str(err.value) == "rate_limit"
    assert not isinstance(err.value, Blocked)
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


def test_rate_limit_fixture_default_is_reported(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as err:
        _run(harness, NUMBER)
    assert str(err.value) == "rate_limit"
    assert not isinstance(err.value, Blocked)
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_429_with_a_result_like_body_gives_no_finding(routed) -> None:
    # Le corps d'un 429 n'est jamais lu, meme s'il a la forme d'un resultat.
    routed.answer(_fx("hit.json", status=429))
    findings: list = []
    with pytest.raises(TransientError) as err:
        for finding in routed.module.run(Target(kind="phone", value=NUMBER), routed.ctx):
            findings.append(finding)
    assert str(err.value) == "rate_limit"
    assert not isinstance(err.value, Blocked)
    assert findings == []
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


@pytest.mark.parametrize("headers", [{}, {"retry-after": "5"}])
def test_503_is_reported_as_degraded_never_as_nothing_found(routed, headers) -> None:
    # Un service indisponible n'est ni « rien trouve » ni le quota (429).
    routed.answer(httpx.Response(503, headers=headers, text="busy"))
    with pytest.raises(TransientError) as err:
        _run(routed, NUMBER)
    assert not isinstance(err.value, Blocked)
    assert str(err.value) != "rate_limit"
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


# ---------------------------------------------------- cibles acceptees


ACCEPTED = [
    ("+12025550143", DIGITS),
    ("+1 202 555 0143", DIGITS),
    ("+1 (202) 555-0143", DIGITS),
    ("+1-202-555-0143", DIGITS),
    ("+1.202.555.0143", DIGITS),
    ("  +12025550143  ", DIGITS),
    ("0012025550143", DIGITS),
    ("001 202 555 0143", DIGITS),
    ("+1 613 555 0123", "6135550123"),      # meme plan de numerotation (Canada)
]

REFUSED = [
    "",
    "   ",
    "2025550143",                  # dix chiffres sans indicatif
    "202-555-0143",
    "(202) 555-0143",
    "12025550143",                 # indicatif sans + ni 00
    "1 202 555 0143",
    "+33199001234",                # numero francais (plage de fiction)
    "+33 1 99 00 12 34",
    "0033199001234",
    "0199001234",
    "+442079460123",
    "+11025550143",                # indicatif regional commencant par 1
    "+10025550143",                # indicatif regional commencant par 0
    "+12021550143",                # central commencant par 1
    "+12020550143",                # central commencant par 0
    "+1202555014",                 # neuf chiffres
    "+120255501431",               # onze chiffres
    "+1 202 555 0143 ext 5",
    "+1 202 555 0143;ext=5",
    "+1 202 555 01A3",
    "+1 202 555 0143'",
    "+1 202 555 0143' OR '1'='1",
    "+1202555\n0143",
    "+1 202 555 0143",       # espace insecable
    "+1 202 555 0143",       # espace fine insecable
    "+1２０２５５５０１４３",   # chiffres pleine chasse
    "+1٢٠٢٥٥٥٠١٤٣",   # chiffres arabes-indiens
    "++12025550143",
    "+ 12025550143",
    "tel:+12025550143",
    "0112025550143",
    "utilisateur@example.org",
    "cosint_probe",
    "+1" + " " * 60 + "2025550143",
]


@pytest.mark.parametrize("value,digits", ACCEPTED)
def test_accepted_spellings(routed, mod, value, digits) -> None:
    assert mod.normalize_number(value) == digits
    assert routed.module.accepts_target(Target(kind="phone", value=value)) is True


@pytest.mark.parametrize("value,digits", ACCEPTED)
def test_only_formatted_digits_enter_the_query(routed, mod, value, digits) -> None:
    routed.answer(_json([]))
    _run(routed, value)
    assert len(routed.requests) == 1
    where = routed.requests[0].url.params["$where"]
    quoted = re.findall(r"'([^']*)'", where)
    assert quoted == list(mod.spellings(digits)) * 2
    assert where.count("'") == 12
    for item in quoted:
        assert re.fullmatch(r"[0-9() \-]+", item)


@pytest.mark.parametrize("value", REFUSED)
def test_refused_spellings(routed, mod, value) -> None:
    assert mod.normalize_number(value) == ""
    assert routed.module.accepts_target(Target(kind="phone", value=value)) is False


@pytest.mark.parametrize(
    "value", [v for v in REFUSED if v != "cosint_probe"] + [None, 12025550143, 1.5, b"+1", ["a"]])
def test_refused_target_sends_no_request(routed, value) -> None:
    routed.answer(_json([_row(count="9")]))
    assert _run(routed, value) == []
    assert routed.requests == []
    assert routed.robots_requests == 0


def test_accepts_target_tolerates_a_non_string_value(routed) -> None:
    for value in (None, 12025550143, b"+12025550143"):
        target = Target(kind="phone", value=value)  # type: ignore[arg-type]
        assert routed.module.accepts_target(target) is False


def test_accepts_target_does_no_io(routed) -> None:
    assert routed.module.accepts_target(Target(kind="phone", value=NUMBER)) is True
    assert routed.requests == [] and routed.robots_requests == 0


# --------------------------------------------------------------- sondes


def test_hit_probe_fixture(harness) -> None:
    # La sonde passe « cosint_probe » : run() l'accepte et l'envoie telle quelle.
    harness.feed_fixture("hit")
    findings = _run(harness, "cosint_probe")
    assert [f.field for f in findings] == [
        "complaint_count", "complaint_period", "complaint_types"]
    assert len(harness.requests) == 1
    where = harness.requests[0].url.params["$where"]
    assert where == ("caller_id_number in ('cosint_probe') "
                     "OR advertiser_business_phone_number in ('cosint_probe')")


def test_miss_probe_fixture(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "cosint_probe") == []
    assert len(harness.requests) == 1


@expects_blocked_by(CLOUDFLARE)
def test_blocked_probe_fixture(harness) -> None:
    harness.feed_fixture("blocked")
    _run(harness, "cosint_probe")


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_probe_sentinel_is_not_an_accepted_target(routed) -> None:
    assert routed.module.accepts_target(Target(kind="phone", value="cosint_probe")) is False


# ------------------------------------------------------------- erreurs


def test_forbidden_wall_is_blocked(routed) -> None:
    routed.answer(httpx.Response(403, text="Forbidden"))
    with pytest.raises(Blocked) as err:
        _run(routed, NUMBER)
    assert err.value.reason in (BlockedReason.WALL_403, BlockedReason.CLOUDFLARE)
    assert len(routed.requests) == 1


def test_unauthorized_is_blocked(routed) -> None:
    routed.answer(httpx.Response(401, text="login"))
    with pytest.raises(Blocked) as err:
        _run(routed, NUMBER)
    assert err.value.reason == BlockedReason.LOGIN_REQUIRED


@pytest.mark.parametrize("status", [500, 502, 504])
def test_upstream_5xx_transient(routed, status) -> None:
    routed.answer(httpx.Response(status, text="oops"))
    with pytest.raises(TransientError):
        _run(routed, NUMBER)
    assert len(routed.requests) == 1


def test_query_refused_by_the_service_is_transient(routed) -> None:
    routed.answer(httpx.Response(400, json={"error": True, "message": "query"}))
    with pytest.raises(TransientError):
        _run(routed, NUMBER)


@pytest.mark.parametrize("body", [
    b"<html>portal</html>",
    b"",
    b'{"error": true}',
    b'"texte"',
    b'[["Unwanted Calls", 3]]',
    b'[{"issue": "Unwanted Calls"}]',
    b'[{"issue": "Unwanted Calls", "count": "0"}]',
    b'[{"issue": "Unwanted Calls", "count": "-3"}]',
    b'[{"issue": "Unwanted Calls", "count": "3.5"}]',
    b'[{"issue": "Unwanted Calls", "count": true}]',
    b'[{"issue": "Unwanted Calls", "count": "999999999"}]',
    b'[{"issue": "Unwanted Calls", "count": "3"}, "x"]',
    b"[" * 5000,
])
def test_unexpected_body_is_degraded_never_a_finding(routed, body) -> None:
    routed.answer(httpx.Response(200, content=body,
                                 headers={"content-type": "application/json"}))
    with pytest.raises(Degraded):
        _run(routed, NUMBER)


def test_too_many_rows_is_degraded(routed) -> None:
    routed.answer(_json([_row(f"Motif {i}", "1") for i in range(201)]))
    with pytest.raises(Degraded):
        _run(routed, NUMBER)


def test_200_page_with_challenge_words_is_not_a_block(routed) -> None:
    routed.answer(_json([_row("Just a moment captcha", "3")]))
    assert len(_run(routed, NUMBER)) == 3


def test_cancel_before_any_request(routed) -> None:
    routed.answer(_json([_row(count="3")]))
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed, NUMBER)
    assert routed.requests == []


# ---------------------------------------------------------------- robots


def test_robots_with_crawl_delay_allows_the_resource_path(routed) -> None:
    # Regles inventees, de meme forme que celles du portail (releve du 2026-11-17).
    routed.robots = httpx.Response(200, text=(
        "User-agent: *\nCrawl-delay: 1\n\n"
        "Disallow: /browse?*&q=\nDisallow: /login\nDisallow: /api/odata/\n"))
    routed.answer(_json([_row(count="3")]))
    assert len(_run(routed, NUMBER)) == 3
    assert routed.robots_requests == 1


def test_robots_disallow_is_respected(routed) -> None:
    routed.robots = httpx.Response(200, text="User-agent: *\nDisallow: /resource/\n")
    routed.answer(_json([_row(count="3")]))
    with pytest.raises(Blocked) as err:
        _run(routed, NUMBER)
    assert err.value.reason == BlockedReason.ROBOTS_DISALLOW
    assert routed.requests == []


def test_real_shape_robots_rules_allow_the_resource_path(routed) -> None:
    # Regles a jokers de meme forme que celles du portail (releve du 2026-11-17).
    routed.robots = httpx.Response(200, text=(
        "User-agent: *\nCrawl-delay: 1\n\n"
        "Disallow: /browse?*&q=\nDisallow: /*/browse?*&q=\n"
        "Disallow: */alt$\nDisallow: */alt?\nDisallow: */edit$\n"
        "Disallow: /*/*/*/widget_preview\nDisallow: /OData.svc/\n"
        "Disallow: /api/odata/\nDisallow: /login\nDisallow: /tiles/\n"
        "Disallow: /views/INLINE/rows.json?*method=clustered2*\n"
        "Disallow: /api/collocate*\n"))
    routed.answer(_json([_row(count="3")]))
    assert len(_run(routed, NUMBER)) == 3
    assert routed.robots_requests == 1
    assert len(routed.requests) == 1


@pytest.mark.parametrize("status", [301, 302, 303, 307, 308])
@pytest.mark.parametrize("location", [
    "https://example.org/x",                                  # hors liste
    "https://opendata.fcc.gov/resource/autre.json",           # meme hote
    "/resource/3xyp-aqkj.json",                               # boucle
])
def test_no_redirect_is_ever_followed(routed, status, location) -> None:
    # Une requete par cible : le numero ne repart vers aucune autre adresse.
    routed.answer(httpx.Response(status, headers={"location": location}))
    with pytest.raises(TransientError) as err:
        _run(routed, NUMBER)
    assert not isinstance(err.value, Blocked)
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0
    assert routed.egress_hosts == {"opendata.fcc.gov"}


# ------------------------------------------------------------- manifeste


def test_manifest_matches_the_specification(routed) -> None:
    m = routed.module.manifest
    assert m.slug == "phone_complaints_us"
    assert str(m.version) == "1.0.1"    # 429 signale "rate_limit" depuis 1.0.1
    assert m.kind.value == "phone"
    assert [t.value for t in m.targets] == ["phone"]
    assert m.trust_tier.value == "local"
    assert list(m.scope.domains) == ["opendata.fcc.gov"]
    assert m.rate.per_domain_rps == pytest.approx(1.0)
    assert m.rate.burst == 1
    assert m.rate.per_target_timeout_s == 20
    assert m.opsec_notice is True
    assert m.offline is False
    assert m.legal.pii_level.value == "low"
    assert list(m.legal.robots_exceptions) == []
    assert m.author.name == "COSINT"
    assert str(m.author.url).rstrip("/") == "https://github.com/k0nrd/COSINT"
    assert list(m.config_schema) == []
    assert list(m.dependencies) == []


def test_notices_say_what_the_specification_requires() -> None:
    import yaml
    manifest = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    catalog = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert "email" not in manifest["author"]
    assert set(catalog) == {"name", "description", "notice"}     # pas d'entityTypes
    assert catalog["name"]["fr"] == "Signalements de consommateurs (FCC, numéros +1)"
    assert catalog["name"]["en"] == "Consumer complaints (FCC, +1 numbers)"

    texts = {f"manifest.{k}": " ".join(v.split()) for k, v in manifest["legal_notice"].items()}
    texts.update({f"market.{k}": v for k, v in catalog["notice"].items()})
    assert set(texts) == {"manifest.fr", "manifest.en", "market.fr", "market.en", "market.pl"}
    for key, text in texts.items():
        assert re.search(r"\bVPN\b", text), key
        assert "FCC" in text and "+1" in text, key
        if key.startswith("market."):
            assert len(text) <= 800, (key, len(text))
    for key in ("manifest.fr", "market.fr"):
        text = texts[key].replace("’", "'")
        assert "domaine public" in text
        assert "ne vérifie pas les faits allégués" in text
        assert "ont affiché ce numéro, pas que son titulaire a appelé" in text
        assert "service de données du gouvernement américain" in text
        assert ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
                "pour une enquête sensible, activez un VPN avant de lancer.") in text
    for key in ("manifest.en", "market.en"):
        text = texts[key]
        assert "public domain" in text
        assert "does not verify the facts alleged" in text
        assert "displayed this number, not that its holder made the calls" in text
        assert "U.S. government data service" in text
        assert ("Requests leave from your own IP address, which the services contacted can "
                "see; for a sensitive investigation, turn on a VPN first.") in text
    assert ("Zapytania wychodzą z Twojego adresu IP, widocznego dla odpytywanych usług; "
            "przy wrażliwym dochodzeniu najpierw włącz VPN.") in texts["market.pl"]
    for needle in ("domena publiczna", "FCC nie weryfikuje faktów",
                   "wyświetlali ten numer, a nie że dzwonił jego posiadacz",
                   "usługi danych rządu USA"):
        assert needle in texts["market.pl"], needle
    # La description compte des signalements, pas des personnes (un meme
    # consommateur peut deposer plusieurs plaintes).
    assert "combien de signalements" in catalog["description"]["fr"]
    assert "how many complaints" in catalog["description"]["en"]
    assert "ile skarg" in catalog["description"]["pl"]
    # Texte d'interface en francais : apostrophe typographique.
    for field in ("name", "description", "notice"):
        assert "'" not in catalog[field]["fr"], field


def test_no_address_and_no_real_number_in_any_file() -> None:
    fiction = re.compile(r"555[-. ]?01[0-9]{2}")
    phone_like = re.compile(r"\(?\b[2-9][0-9]{2}\)?[-. ][2-9][0-9]{2}[-. ][0-9]{4}\b")
    for path in MODULE_ROOT.rglob("*"):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", text):
            assert match.group(0).endswith("@example.org"), (path.name, match.group(0))
        for match in phone_like.finditer(text):
            assert fiction.search(match.group(0)), (path.name, match.group(0))


def test_fixtures_are_invented_and_valid() -> None:
    hit = json.loads((FIX / "hit.json").read_text(encoding="utf-8"))
    assert isinstance(hit, list) and len(hit) == 1
    assert set(hit[0]) == FOUR_KEYS
    assert json.loads((FIX / "miss.json").read_text(encoding="utf-8")) == []


def test_lint_clean() -> None:
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert report.issues == []
