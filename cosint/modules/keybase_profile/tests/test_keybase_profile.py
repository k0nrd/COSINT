"""Tests hors ligne de keybase_profile (harness core.sdk.testing / MockTransport)."""
from __future__ import annotations

from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

from core.sdk import Degraded, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str):
    return list(h.module.run(Target(kind="username", value=value), h.ctx))


def _triples(findings):
    return [(f.field, f.value, f.site) for f in findings]


EXPECTED_HIT = [
    ("profile_url", "https://keybase.io/chris", "keybase.io", 0.95),
    ("username", "chris", "keybase.io", 0.95),
    ("full_name", "Chris Coyne", "keybase.io", 0.80),
    ("location", "Maine", "keybase.io", 0.60),
    ("username", "malgorithms", "twitter.com", 0.90),
    ("profile_url", "https://twitter.com/malgorithms", "twitter.com", 0.90),
    ("username", "malgorithms", "github.com", 0.90),
    ("profile_url", "https://github.com/malgorithms", "github.com", 0.90),
    ("username", "malgorithms", "reddit.com", 0.90),
    ("profile_url", "https://reddit.com/user/malgorithms", "reddit.com", 0.90),
    ("username", "malgorithms", "news.ycombinator.com", 0.90),
    ("profile_url", "https://news.ycombinator.com/user?id=malgorithms", "news.ycombinator.com", 0.90),
    ("domain", "chriscoyne.com", "chriscoyne.com", 0.90),
    ("website", "https://chriscoyne.com", "chriscoyne.com", 0.90),
]


def test_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "chris")
    non_bio = [f for f in findings if f.field != "bio"]
    assert [(f.field, f.value, f.site, f.confidence) for f in non_bio] == EXPECTED_HIT
    bio = [f for f in findings if f.field == "bio"]
    assert len(bio) == 1 and bio[0].value.startswith("Previously worked on")
    assert bio[0].confidence == 0.60

    by_key = {(f.field, f.site): f for f in findings}
    assert by_key[("domain", "chriscoyne.com")].url == "https://chriscoyne.com"
    assert by_key[("username", "github.com")].url == "https://github.com/malgorithms"
    assert by_key[("profile_url", "keybase.io")].url == "https://keybase.io/chris"

    pii = set(harness.module.manifest.pii_classes)
    for f in findings:
        assert f.field in pii
        assert f.rgpd_basis == "donnee publique volontairement publiee"
        assert f.confidence_breakdown
        assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
        assert "salt" not in f.value.lower()

    # une seule requete, dans le scope, avec les bons parametres
    assert len(harness.requests) == 1
    req = urlsplit(str(harness.requests[0].url))
    assert req.hostname == "keybase.io"
    assert req.path == "/_/api/1.0/user/lookup.json"
    assert parse_qs(req.query) == {"usernames": ["chris"], "fields": ["basics,profile,proofs_summary"]}
    assert harness.egress_hosts.issubset(set(harness.module.manifest.scope.domains))
    assert harness.retry_attempts == 0


def test_hit_passes_pii_gate(harness) -> None:
    """Chaque finding survit a ctx.emit_finding (aucun champ hors pii_classes)."""
    harness.feed_fixture("hit")
    findings = _run(harness, "chris")
    sink: list = []
    harness.ctx._emit_sink = sink.append
    for f in findings:
        harness.ctx.emit_finding(f)
    assert len(sink) == len(findings) == 15
    assert all(f.source == "keybase_profile@1.0.0" for f in sink)


def test_manifest_pii_classes_exact() -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        assert set(h.module.manifest.pii_classes) == {
            "profile_url", "username", "full_name", "location", "bio", "domain", "website",
        }
        tier = h.module.manifest.trust_tier
        assert str(getattr(tier, "value", tier)) == "bundled"
        assert list(h.module.manifest.scope.domains) == ["keybase.io"]


@pytest.mark.parametrize("fixture", ["miss", "input_error", "soft_404"])
def test_not_found_variants(harness, fixture) -> None:
    harness.feed_fixture(fixture)
    assert _run(harness, "zzqxnotauser9") == []
    assert len(harness.requests) == 1


def test_rate_limit_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "chris")
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_upstream_5xx_transient(harness) -> None:
    harness.feed_fixture("upstream_502")
    with pytest.raises(TransientError):
        _run(harness, "chris")
    assert harness.retry_attempts == 0


@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "chris")
    finally:
        assert harness.retry_attempts == 0


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(Degraded):
        _run(harness, "chris")


def test_edge_proofs(harness) -> None:
    """state != 1, nametag vide, URL non http(s), service_url absent, casse."""
    harness.feed_fixture("edge")
    findings = _run(harness, "alice_1")
    assert _triples(findings) == [
        ("profile_url", "https://keybase.io/alice_1", "keybase.io"),
        ("username", "alice_1", "keybase.io"),
        ("username", "alice-gh", "github.com"),
        ("profile_url", "https://github.com/alice-gh", "github.com"),
        ("website", "https://alice.example", "alice.example"),
        ("domain", "alice.example", "alice.example"),
    ]


@pytest.mark.parametrize("raw,expected", [
    ("chris", "chris"),
    ("  Chris ", "chris"),
    ("@chris", "chris"),
    ("keybase.io/chris", "chris"),
    ("https://keybase.io/Chris/", "chris"),
    ("https://www.keybase.io/chris", "chris"),
    ("ab", "ab"),
    ("a_b_c_0123456789", "a_b_c_0123456789"),
])
def test_normalisation_ok(harness, raw, expected) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, raw) == []
    assert len(harness.requests) == 1
    query = parse_qs(urlsplit(str(harness.requests[0].url)).query)
    assert query["usernames"] == [expected]


@pytest.mark.parametrize("raw", [
    "", "   ", "a", "a" * 17, "chris coyne", "chris-coyne", "chris.c", "chris@x.org",
    "https://evil.example/chris", "https://keybase.io/", "çris", "chris;drop",
])
def test_normalisation_rejects_without_request(harness, raw) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw) == []
    assert harness.requests == []


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert all(r["status"] == "PASS" for r in results), results
