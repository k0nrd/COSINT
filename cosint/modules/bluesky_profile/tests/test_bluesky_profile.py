"""Tests hors ligne de bluesky_profile (harness core.sdk.testing / MockTransport)."""
from __future__ import annotations

from pathlib import Path

import pytest

from core.sdk import Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent

JAY_DID = "did:plc:oky5czdrnfjpqslsw2a5iclo"
JAY_AVATAR = (
    "https://cdn.bsky.app/img/avatar/plain/did:plc:oky5czdrnfjpqslsw2a5iclo/"
    "bafkreihxtnc37g7jqdcgidtkknwuswtjiijcdnc6cx4imc4oq33cnsc5da"
)


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str, kind: str = "social"):
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))


def _emitted(h, findings):
    """Ce que l'engine garde reellement apres le PII gate."""
    kept: list = []
    h.ctx._emit_sink = kept.append
    try:
        for f in findings:
            h.ctx.emit_finding(f)
    finally:
        h.ctx._emit_sink = None
    assert all(k.source == "bluesky_profile@1.0.0" for k in kept)
    return len(kept)


# ------------------------------------------------------------------ hit

def test_hit_exact_fields(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "jay.bsky.team")
    got = {f.field: (f.value, f.confidence) for f in findings}
    assert got == {
        "profile_url": ("https://bsky.app/profile/jay.bsky.team", 0.95),
        "handle": ("jay.bsky.team", 0.95),
        "domain": ("jay.bsky.team", 0.85),
        "display_name": ("Jay \U0001f98b", 0.75),
        "avatar_url": (JAY_AVATAR, 0.90),
        "bio": ("Founder & Chief Innovation Officer @ Bluesky\n\nWorking on @attie.ai\n\n"
                "\U0001f331 \U0001fab4 \U0001f333", 0.60),
        "did": (JAY_DID, 0.99),
        "followers_count": ("594348", 0.90),
        "created_at": ("2022-11-17T06:31:40.296Z", 0.90),
    }
    assert len(findings) == len(got)  # aucun doublon
    for f in findings:
        assert f.site == "bsky.app"
        assert f.url == "https://bsky.app/profile/jay.bsky.team"
        assert f.field in harness.module.manifest.pii_classes
        if f.confidence > 0.5:
            assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) <= 1.0 + 1e-9
    # Requete unique, bon endpoint, acteur normalise, scope respecte.
    assert len(harness.requests) == 1
    req = harness.requests[0]
    assert req.url.path == "/xrpc/app.bsky.actor.getProfile"
    assert req.url.params["actor"] == "jay.bsky.team"
    assert harness.egress_hosts == {"public.api.bsky.app"}
    assert harness.retry_attempts == 0
    # Le PII gate ne jette rien.
    assert _emitted(harness, findings) == len(findings)


def test_rich_profile_urls_website_and_default_domain(harness) -> None:
    harness.feed_fixture("rich_profile")
    findings = _run(harness, "@Alice-Demo", kind="username")
    by_field: dict[str, list[str]] = {}
    for f in findings:
        by_field.setdefault(f.field, []).append(f.value)
    assert by_field["handle"] == ["alice-demo.bsky.social"]
    assert "domain" not in by_field  # handle par defaut .bsky.social
    assert by_field["display_name"] == ["Alice Demo"]
    assert by_field["url"] == ["https://alice.example.org/blog", "https://git.example.net/alice"]
    assert by_field["website"] == ["https://alice.example.org"]
    assert by_field["followers_count"] == ["42"]
    assert harness.requests[0].url.params["actor"] == "alice-demo.bsky.social"
    url_f = [f for f in findings if f.field == "url"][0]
    assert url_f.confidence == 0.50
    web_f = [f for f in findings if f.field == "website"][0]
    assert web_f.confidence == 0.80
    assert _emitted(harness, findings) == len(findings)


def test_every_possible_field_declared(harness) -> None:
    emitted = set()
    for fx in ("hit", "rich_profile"):
        harness.feed_fixture(fx)
        emitted |= {f.field for f in _run(harness, "jay.bsky.team")}
    expected = {"profile_url", "handle", "domain", "display_name", "avatar_url", "bio",
                "url", "website", "did", "followers_count", "created_at"}
    assert emitted == expected
    assert set(harness.module.manifest.pii_classes) == expected


def test_handle_invalid_uses_did_url(harness) -> None:
    harness.feed_fixture("handle_invalid")
    findings = _run(harness, "did:plc:abcdefghijklmnopqrstuvwx")
    fields = {f.field for f in findings}
    assert "handle" not in fields and "domain" not in fields
    assert {f.url for f in findings} == {"https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx"}
    assert harness.requests[0].url.params["actor"] == "did:plc:abcdefghijklmnopqrstuvwx"


# --------------------------------------------------------- miss / soft-404

def test_miss_400_invalid_request(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "zzqqnotexist123") == []
    assert harness.requests[0].url.params["actor"] == "zzqqnotexist123.bsky.social"
    assert harness.ctx.audit_log.findings_emitted == 0


def test_bad_identifier_400_is_miss(harness) -> None:
    harness.feed_fixture("bad_identifier")
    assert _run(harness, "weird.handle") == []


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "phantom") == []


# ------------------------------------------------------------ errors

@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "jay.bsky.team")
    finally:
        assert harness.retry_attempts == 0


def test_rate_limit_retry_after(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "jay.bsky.team")
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_ratelimit_reset(harness) -> None:
    harness.feed_fixture("rate_limit_reset")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "jay.bsky.team")
    assert exc_info.value.retry_after_s is not None and exc_info.value.retry_after_s > 0


def test_upstream_502_transient(harness) -> None:
    harness.feed_fixture("upstream_502")
    with pytest.raises(TransientError):
        _run(harness, "jay.bsky.team")


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError, match="json invalide"):  # Degraded == TransientError
        _run(harness, "jay.bsky.team")


# ------------------------------------------------------- normalisation

@pytest.mark.parametrize("raw, actor", [
    ("jay.bsky.team", "jay.bsky.team"),
    ("@Jay.Bsky.Team", "jay.bsky.team"),
    ("  @jay.bsky.team ", "jay.bsky.team"),
    ("alice", "alice.bsky.social"),
    ("@ALICE", "alice.bsky.social"),
    ("did:plc:oky5czdrnfjpqslsw2a5iclo", "did:plc:oky5czdrnfjpqslsw2a5iclo"),
    ("DID:PLC:OKY5CZDRNFJPQSLSW2A5ICLO", "did:plc:oky5czdrnfjpqslsw2a5iclo"),
    ("did:web:example.com", "did:web:example.com"),
    ("https://bsky.app/profile/jay.bsky.team", "jay.bsky.team"),
    ("bsky.app/profile/did:plc:oky5czdrnfjpqslsw2a5iclo/post/3abc",
     "did:plc:oky5czdrnfjpqslsw2a5iclo"),
])
def test_normalize_valid(raw: str, actor: str) -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        h.feed_fixture("miss")
        _run(h, raw)
        assert h.requests[0].url.params["actor"] == actor


@pytest.mark.parametrize("raw", [
    "", "   ", "@", "bad handle", "x@mastodon.social", "-alice", "alice.",
    "alice.b", "did:key:z6Mk", "did:plc:", "https://example.com/profile/jay",
    "https://bsky.app/search?q=jay", "a" * 300, "alice!.bsky.social",
])
def test_normalize_invalid_no_request(harness, raw: str) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw) == []
    assert harness.requests == []


def test_underscore_username_is_low_confidence_guess(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "john_doe", kind="username")
    assert harness.requests[0].url.params["actor"] == "john-doe.bsky.social"
    assert findings
    for f in findings:
        assert f.confidence <= 0.5
        assert "underscore_to_hyphen_guess" in f.confidence_breakdown


def test_fixture_probes_all_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results
