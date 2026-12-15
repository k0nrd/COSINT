"""Tests hors ligne de devto_profile (harness core.sdk.testing / MockTransport)."""
from __future__ import annotations

from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

from core.sdk import Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent

AVATAR = (
    "https://media2.dev.to/dynamic/image/width=320,height=320,fit=cover,"
    "gravity=auto,format=auto/https%3A%2F%2Fdev-to-uploads.s3.us-east-2."
    "amazonaws.com%2Fuploads%2Fuser%2Fprofile_image%2F1%2F"
    "babb96d0-9cd2-49bc-a412-2dc4caf94c2a.png"
)


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str):
    return list(h.module.run(Target(kind="username", value=value), h.ctx))


def test_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "ben")

    got = {(f.site, f.url, f.field, f.value, f.confidence) for f in findings}
    assert got == {
        ("dev.to", "https://dev.to/ben", "profile_url", "https://dev.to/ben", 0.95),
        ("dev.to", "https://dev.to/ben", "username", "ben", 0.95),
        ("dev.to", "https://dev.to/ben", "name", "Ben Halpern", 0.80),
        ("dev.to", "https://dev.to/ben", "website", "http://benhalpern.com", 0.80),
        ("github.com", "https://github.com/benhalpern", "username", "benhalpern", 0.75),
        ("x.com", "https://x.com/bendhalpern", "username", "bendhalpern", 0.75),
        ("dev.to", "https://dev.to/ben", "avatar_url", AVATAR, 0.85),
        ("dev.to", "https://dev.to/ben", "location", "NY", 0.60),
        ("dev.to", "https://dev.to/ben", "bio",
         "A Canadian software developer who thinks he’s funny.", 0.60),
        ("dev.to", "https://dev.to/ben", "created_at", "2015-12-27", 0.90),
    }
    assert len(findings) == 10
    pii = set(harness.module.manifest.pii_classes)
    for f in findings:
        assert f.field in pii
        assert f.rgpd_basis == "donnee publique volontairement publiee"
        assert f.confidence_breakdown
        assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
        assert "password" not in f.field

    # Une seule requete, vers l'endpoint documente, dans le scope.
    assert len(harness.requests) == 1
    req = harness.requests[0].url
    assert req.host == "dev.to"
    assert req.path == "/api/users/by_username"
    assert parse_qs(urlsplit(str(req)).query) == {"url": ["ben"]}
    assert harness.egress_hosts.issubset(set(harness.module.manifest.scope.domains))
    assert harness.retry_attempts == 0


def test_all_emitted_fields_declared_in_pii_classes(harness) -> None:
    """Le PII gate jette en silence : chaque champ emis DOIT etre declare."""
    harness.feed_fixture("hit")
    emitted = {f.field for f in _run(harness, "ben")}
    assert emitted == {
        "profile_url", "username", "name", "website", "avatar_url",
        "location", "bio", "created_at",
    }
    assert emitted <= set(harness.module.manifest.pii_classes)
    assert set(harness.module.manifest.pii_classes) <= emitted


def test_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "ghost_user_404") == []
    assert harness.ctx.audit_log.findings_emitted == 0


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "phantom_200") == []


def test_rate_limit_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "ben")
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "ben")
    finally:
        assert harness.retry_attempts == 0


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError, match="json invalide"):
        _run(harness, "ben")


def test_upstream_502_transient(harness) -> None:
    harness.feed_fixture("upstream_error")
    with pytest.raises(TransientError, match="upstream 502"):
        _run(harness, "ben")


def test_sparse_profile_only_core_fields(harness) -> None:
    """Champs vides/null ignores, avatar non-http rejete, date brute conservee."""
    harness.feed_fixture("sparse")
    findings = _run(harness, "sparse_user")
    got = {(f.site, f.field, f.value) for f in findings}
    assert got == {
        ("dev.to", "profile_url", "https://dev.to/Sparse_User"),
        ("dev.to", "username", "Sparse_User"),
        ("dev.to", "created_at", "not a date"),
    }


@pytest.mark.parametrize(
    "value",
    ["", "   ", "a b", "bad-name", "x" * 31, "ben/../admin", "https://github.com/ben",
     "https://dev.to/", "user@example.com", "ben?x=1"],
)
def test_invalid_targets_make_no_request(harness, value: str) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("ben", "ben"),
        ("  ben  ", "ben"),
        ("@ben", "ben"),
        ("Ben_H", "Ben_H"),
        ("https://dev.to/ben", "ben"),
        ("https://www.dev.to/ben/", "ben"),
        ("dev.to/ben", "ben"),
        ("HTTPS://DEV.TO/ben?utm=1", "ben"),
        ("https://dev.to/@ben", "ben"),
        ("x" * 30, "x" * 30),
        ("https://evil.example/ben", None),
        ("bad-name", None),
        ("", None),
    ],
)
def test_normalize_username(harness, raw: str, expected) -> None:
    assert harness.module.normalize_username(raw) == expected


def test_url_target_queries_canonical_username(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "https://dev.to/ben")
    assert findings
    assert parse_qs(urlsplit(str(harness.requests[0].url)).query) == {"url": ["ben"]}


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Dec 27, 2015", "2015-12-27"),
        ("Jan 3, 2020", "2020-01-03"),
        ("Sept 9, 2021", "2021-09-09"),
        ("2015-12-27T00:00:00Z", "2015-12-27T00:00:00Z"),
    ],
)
def test_parse_joined_at(harness, raw: str, expected: str) -> None:
    assert harness.module.parse_joined_at(raw) == expected


def test_fixture_probes_all_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert all(r["status"] == "PASS" for r in results), results
