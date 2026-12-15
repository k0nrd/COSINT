"""Tests obligatoires pour MastodonProfileModule.

Trois tests mandates par le SDK + deux tests additionnels issus des
durcissements adversariaux (soft_404, rate_limit_respected). Tous tournent
HORS LIGNE : le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport qui sert les fixtures de `fixtures/`.
"""
from __future__ import annotations

from pathlib import Path

import pytest

from core.sdk import Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    expects_blocked_by,
    module_harness,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def test_lookup_hit(harness) -> None:
    """Fixture hit.json (200 + payload Mastodon valide) -> 4 Findings."""
    harness.feed_fixture("hit")
    findings = list(
        harness.module.run(
            Target(kind="username", value="gargron"),
            harness.ctx,
        )
    )

    assert {f.field for f in findings} == {
        "profile_url", "handle", "display_name", "followers_count",
    }
    for f in findings:
        assert 0.0 <= f.confidence <= 1.0
        assert f.field in harness.module.manifest.pii_classes
        if f.confidence > 0.5:
            assert f.confidence_breakdown, "confidence>0.5 sans breakdown"

    assert harness.egress_hosts
    assert harness.egress_hosts.issubset(
        set(harness.module.manifest.scope.domains)
    )
    assert harness.rate_violations == 0
    assert harness.retry_attempts == 0


def test_lookup_miss(harness) -> None:
    """Fixture miss (404) -> liste vide, aucune exception."""
    harness.feed_fixture("miss")
    findings = list(
        harness.module.run(
            Target(kind="username", value="ghost_user_404"),
            harness.ctx,
        )
    )
    assert findings == []
    assert harness.rate_violations == 0
    assert harness.ctx.audit_log.findings_emitted == 0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_handshake(harness) -> None:
    """Fixture cf_challenge.html (403 + en-tetes Cloudflare) -> Blocked, aucun retry."""
    harness.feed_fixture("blocked")
    try:
        list(
            harness.module.run(
                Target(kind="username", value="gargron"),
                harness.ctx,
            )
        )
    finally:
        assert harness.retry_attempts == 0


def test_soft_404(harness) -> None:
    """D17 : 200 + body sans 'id' -> zero finding."""
    harness.feed_fixture("soft_404")
    findings = list(
        harness.module.run(
            Target(kind="username", value="phantom_200"),
            harness.ctx,
        )
    )
    assert findings == []


def test_rate_limit_respected(harness) -> None:
    """D14 : 429 Retry-After -> TransientError, une seule requete, aucun retry."""
    harness.feed_fixture("rate_limit")

    with pytest.raises(TransientError) as exc_info:
        list(
            harness.module.run(
                Target(kind="username", value="burst_user"),
                harness.ctx,
            )
        )

    assert exc_info.value.retry_after_s is not None
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0
    assert harness.rate_violations == 0
