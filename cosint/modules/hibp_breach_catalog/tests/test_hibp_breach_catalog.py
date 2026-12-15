"""Tests hors ligne pour hibp_breach_catalog.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport qui sert les fixtures de `fixtures/` (reponses reelles
de l'API HIBP v3 relevees le 2026-11-09, reduites). Aucun acces reseau.
"""
from __future__ import annotations

import inspect
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

from core.sdk import BlockedByTarget, BlockedReason, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent


def _load_module_source():
    """Module source tel que charge par le registry (helpers de normalisation)."""
    with module_harness(module_root=MODULE_ROOT) as h:
        return inspect.getmodule(type(h.module))


SRC = _load_module_source()


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(harness, value: str, kind: str = "breach"):
    return list(harness.module.run(Target(kind=kind, value=value), harness.ctx))


def _fields(findings):
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


ADOBE_DESCRIPTION_START = (
    "In October 2013, 153 million Adobe accounts were breached with each containing "
    "an internal ID, username, email, encrypted password and a password hint in plain text."
)


# ------------------------------------------------------------------ hit

def test_breach_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "Adobe")
    fields = _fields(findings)

    assert fields == {
        "breach_name": ["Adobe"],
        "domain": ["adobe.com"],
        "breach_date": ["2013-10-04"],
        "added_date": ["2013-12-04T00:00:00Z"],
        "pwn_count": ["152445165"],
        "data_classes": ["Email addresses, Password hints, Passwords, Usernames"],
        "description": [fields["description"][0]],
        "url": ["http://www.troyhunt.com/2013/11/adobe-credentials-and-serious.html"],
        "avatar_url": ["https://logos.haveibeenpwned.com/Adobe.png"],
    }
    desc = fields["description"][0]
    assert desc.startswith(ADOBE_DESCRIPTION_START)
    assert "<" not in desc and ">" not in desc
    assert len(desc) <= 600

    conf = {f.field: f.confidence for f in findings}
    assert conf == {
        "breach_name": 0.95, "domain": 0.95, "breach_date": 0.95, "added_date": 0.95,
        "pwn_count": 0.95, "data_classes": 0.95, "description": 0.90, "url": 0.70,
        "avatar_url": 0.90,
    }
    for f in findings:
        assert f.site == "haveibeenpwned.com"
        assert f.url == "https://haveibeenpwned.com/Breach/Adobe"
        assert f.field in harness.module.manifest.pii_classes
        assert 0.0 <= f.confidence <= 1.0
        if f.confidence > 0.5:
            assert f.confidence_breakdown

    # Une seule requete, sur l'endpoint /breach/{Name}, dans le scope.
    assert len(harness.requests) == 1
    assert urlsplit(str(harness.requests[0].url)).path == "/api/v3/breach/Adobe"
    assert harness.egress_hosts == {"haveibeenpwned.com"}
    assert harness.retry_attempts == 0
    assert harness.rate_violations == 0


def test_every_emitted_field_declared_and_survives_pii_gate(harness) -> None:
    sunk: list = []
    object.__setattr__(harness.ctx, "_emit_sink", sunk.append)
    harness.feed_fixture("domain_list")
    findings = _run(harness, "adobe.com", "domain")
    declared = set(harness.module.manifest.pii_classes)
    assert {f.field for f in findings} <= declared
    assert declared == {
        "breach_name", "domain", "breach_date", "added_date", "pwn_count",
        "data_classes", "description", "url", "avatar_url",
    }
    for f in findings:
        harness.ctx.emit_finding(f)
    assert len(sunk) == len(findings)


def test_domain_hit_skips_sensitive_and_downgrades_unverified(harness) -> None:
    harness.feed_fixture("domain_list")
    findings = _run(harness, "https://www.Adobe.com/fr/products?x=1", "domain")

    req = harness.requests[0]
    parts = urlsplit(str(req.url))
    assert parts.path == "/api/v3/breaches"
    assert parse_qs(parts.query) == {"domain": ["adobe.com"]}

    names = [f.value for f in findings if f.field == "breach_name"]
    assert names == ["Adobe", "Example Forum"]  # AshleyMadison (IsSensitive) ignoree
    assert all("AshleyMadison" not in f.url for f in findings)

    forum = [f for f in findings if f.url == "https://haveibeenpwned.com/Breach/ExampleForum"]
    by_field = {f.field: f for f in forum if f.field != "url"}
    assert by_field["breach_name"].confidence == 0.70
    assert by_field["domain"].value == "example-forum.test"
    assert by_field["description"].value == (
        "Unverified & fabricated sample. See report and bad."
    )
    links = [f.value for f in forum if f.field == "url"]
    assert links == ["https://example.org/report"]  # javascript: ignore


def test_output_capped_at_25_breaches(harness) -> None:
    harness.feed_fixture("many")
    findings = _run(harness, "bulk.test", "domain")
    names = [f.value for f in findings if f.field == "breach_name"]
    assert len(names) == 25
    assert names[0] == "Bulk 00" and names[-1] == "Bulk 24"


def test_never_emits_credentials(harness) -> None:
    harness.feed_fixture("domain_list")
    findings = _run(harness, "adobe.com", "domain")
    for f in findings:
        assert "@" not in f.value or f.field in ("description",)
        assert f.field not in {"email", "password", "username", "hash"}


# ----------------------------------------------------------------- miss

def test_breach_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "NoSuchBreachXyz") == []
    assert harness.ctx.audit_log.findings_emitted == 0


def test_domain_miss_empty_list(harness) -> None:
    harness.feed_fixture("empty_list")
    assert _run(harness, "example.com", "domain") == []


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "Phantom") == []


# --------------------------------------------------------- errors / blocks

def test_rate_limit_retry_after_header(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "Adobe")
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_default_two_seconds(harness) -> None:
    harness.feed_fixture("rate_limit_noheader")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "Adobe")
    assert not isinstance(exc_info.value, BlockedByTarget)
    assert exc_info.value.retry_after_s == 2.0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "Adobe")
    finally:
        assert harness.retry_attempts == 0


def test_plain_403_is_blocked(harness) -> None:
    harness.feed_fixture("forbidden")
    with pytest.raises(BlockedByTarget) as exc_info:
        _run(harness, "Adobe")
    assert exc_info.value.reason == BlockedReason.WALL_403


def test_401_is_blocked_login_required(harness) -> None:
    harness.feed_fixture("unauthorized")
    with pytest.raises(BlockedByTarget) as exc_info:
        _run(harness, "Adobe")
    assert exc_info.value.reason == BlockedReason.LOGIN_REQUIRED


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "Adobe")
    assert not isinstance(exc_info.value, BlockedByTarget)
    assert "json invalide" in str(exc_info.value)


def test_upstream_503_transient(harness) -> None:
    harness.feed_fixture("maintenance")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "Adobe")
    assert not isinstance(exc_info.value, BlockedByTarget)


# --------------------------------------------------------- normalisation

@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("adobe.com", ("domain", "adobe.com")),
        ("  ADOBE.COM  ", ("domain", "adobe.com")),
        ("www.adobe.com", ("domain", "adobe.com")),
        ("https://www.adobe.com/fr/", ("domain", "adobe.com")),
        ("http://adobe.com:8080/path?q=1#x", ("domain", "adobe.com")),
        ("adobe.com.", ("domain", "adobe.com")),
        ("bücher.de", ("domain", "xn--bcher-kva.de")),
        ("Adobe", ("breach", "Adobe")),
        ("Ashley Madison", ("breach", "AshleyMadison")),
        ("Collection #1", ("breach", "Collection1")),
        ("cosint_probe", ("breach", "cosintprobe")),
        ("alice@adobe.com", None),        # pas de recherche par e-mail
        ("", None),
        ("   ", None),
        ("!!!", None),
        ("Café", None),                   # non-ASCII : pas un Name HIBP
        ("A" * 65, None),
        ("https://", None),
    ],
)
def test_classify_target(raw, expected) -> None:
    assert SRC.classify_target(raw) == expected


def test_email_target_makes_no_request(harness) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, "alice@adobe.com", "domain") == []
    assert harness.requests == []


def test_breach_name_with_spaces_hits_name_endpoint(harness) -> None:
    harness.feed_fixture("hit")
    _run(harness, "Ashley Madison")
    assert urlsplit(str(harness.requests[0].url)).path == "/api/v3/breach/AshleyMadison"


def test_description_trimmed_to_600() -> None:
    text, links = SRC.parse_description("<p>" + "word " * 400 + "</p>")
    assert len(text) == 600
    assert text.endswith("…")
    assert links == []


# ------------------------------------------------------------- probes

def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results
