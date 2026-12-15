"""Tests hors ligne de gravatar_profile (harness core.sdk.testing / MockTransport)."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import httpx
import pytest

from core.sdk import Blocked, BlockedReason, Degraded, Target, TransientError
from core.sdk.testing import CLOUDFLARE, ModuleHarness, expects_blocked_by, module_harness

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"

BEAU = "beau@automattic.com"
BEAU_HASH = "27205e5c51cb03f862138b22bcb5dc20f94a342e744ff6df1b8dc8af3c865109"


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


class RoutedHarness(ModuleHarness):
    """Harness dont le transport repond selon (host, path) via `routes`."""

    def __init__(self, module_root: Path,
                 route: Callable[[httpx.Request], httpx.Response],
                 robots: dict[str, str] | None = None) -> None:
        self._route = route
        self._robots_txt = robots or {}
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        if request.url.path == "/robots.txt":
            body = self._robots_txt.get(request.url.host)
            return httpx.Response(200, text=body) if body else httpx.Response(404, text="")
        self.requests.append(request)
        return self._route(request)


@pytest.fixture
def routed():
    made: list[RoutedHarness] = []

    def factory(route: Callable[[httpx.Request], httpx.Response],
                robots: dict[str, str] | None = None) -> RoutedHarness:
        h = RoutedHarness(MODULE_ROOT, route, robots)
        made.append(h)
        return h

    yield factory
    for h in made:
        h.close()


def _run(h, value: str = BEAU):
    return list(h.module.run(Target(kind="email", value=value), h.ctx))


def _pairs(findings):
    return [(f.field, f.value) for f in findings]


# ------------------------------------------------------------------ hit

def test_lookup_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness)

    assert _pairs(findings) == [
        ("profile_url", "https://gravatar.com/beau"),
        ("display_name", "Beau Lebens"),
        ("avatar_url", f"https://0.gravatar.com/avatar/{BEAU_HASH}"),
        ("profile_url", "https://x.com/beaulebens"),
        ("username", "beaulebens"),
        ("profile_url", "https://www.linkedin.com/in/beaulebens"),
        ("profile_url", "https://github.com/beaulebens"),
        ("username", "beaulebens"),
        ("profile_url", "https://instagram.com/beaulebens"),
        ("username", "beaulebens"),
        ("company", "Automattic"),
        ("job_title", "Lead, WooCommerce"),
        ("location", "Golden, CO"),
        ("bio", "Lead of WooCommerce, at Automattic. Previously Jetpack, "
                "WordPress.com and more. I've been building the web for over 20 years."),
    ]
    conf = {(f.field, f.value): f.confidence for f in findings}
    assert conf[("profile_url", "https://gravatar.com/beau")] == 0.90
    assert conf[("display_name", "Beau Lebens")] == 0.75
    assert conf[("profile_url", "https://x.com/beaulebens")] == 0.85
    assert conf[("company", "Automattic")] == 0.65
    assert conf[("job_title", "Lead, WooCommerce")] == 0.60

    sites = {f.value: f.site for f in findings if f.field == "profile_url"}
    assert sites == {
        "https://gravatar.com/beau": "gravatar.com",
        "https://x.com/beaulebens": "x.com",
        "https://www.linkedin.com/in/beaulebens": "linkedin.com",
        "https://github.com/beaulebens": "github.com",
        "https://instagram.com/beaulebens": "instagram.com",
    }
    for f in findings:
        assert f.url == "https://gravatar.com/beau"
        assert f.field in harness.module.manifest.pii_classes
        assert 0.0 <= f.confidence <= 1.0
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
        assert f.rgpd_basis == "donnee publique volontairement publiee"

    # Une seule requete (profil trouve => pas de repli avatar), hash seul envoye.
    assert len(harness.requests) == 1
    req = harness.requests[0]
    assert str(req.url) == f"https://api.gravatar.com/v3/profiles/{BEAU_HASH}"
    assert "automattic" not in str(req.url).lower()
    assert harness.egress_hosts.issubset(set(harness.module.manifest.scope.domains))
    assert harness.retry_attempts == 0


def test_emitted_fields_all_in_pii_classes(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness)
    pii = set(harness.module.manifest.pii_classes)
    assert {f.field for f in findings} <= pii
    assert pii == {"profile_url", "display_name", "avatar_url", "username", "company",
                   "job_title", "location", "bio", "website"}


# ------------------------------------------------------------------ miss / soft 404

def test_lookup_miss(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "test@example.com") == []
    # 404 profil -> repli avatar (404 aussi) : deux requetes, aucun finding.
    hosts = [r.url.host for r in harness.requests]
    assert hosts == ["api.gravatar.com", "gravatar.com"]
    assert harness.retry_attempts == 0


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    # 200 {"error":...} puis repli avatar 200 application/json (pas une image).
    assert _run(harness) == []


# ------------------------------------------------------------------ erreurs

def test_rate_limit_429(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness)
    assert exc.value.retry_after_s is not None
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_reset_header(routed) -> None:
    now = int(datetime.now(timezone.utc).timestamp())

    def route(req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            403, json={"error": "rate limited"},
            headers={"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": str(now + 600)},
        )

    h = routed(route)
    with pytest.raises(TransientError) as exc:
        _run(h)
    assert not isinstance(exc.value, Blocked)
    assert 590 <= exc.value.retry_after_s <= 601
    assert len(h.requests) == 1


@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness)
    finally:
        assert harness.retry_attempts == 0


def test_blocked_403_wall(routed) -> None:
    h = routed(lambda req: httpx.Response(403, text="Forbidden"))
    with pytest.raises(Blocked) as exc:
        _run(h)
    assert exc.value.reason == BlockedReason.WALL_403


def test_malformed_json_degraded(routed) -> None:
    h = routed(lambda req: httpx.Response(
        200, content=b"{not json", headers={"content-type": "application/json"}))
    with pytest.raises(Degraded):
        _run(h)


def test_upstream_503_transient(routed) -> None:
    # 503 est aussi un blocked_signal : le module ne doit pas reessayer.
    h = routed(lambda req: httpx.Response(504, text="gateway timeout"))
    with pytest.raises(TransientError):
        _run(h)
    assert len(h.requests) == 1


# ------------------------------------------------------------------ repli avatar

def _profile_404_then(avatar: httpx.Response) -> Callable[[httpx.Request], httpx.Response]:
    def route(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api.gravatar.com":
            return httpx.Response(404, json={"error": "Profile not found"})
        assert req.url.host == "gravatar.com"
        assert req.url.path == f"/avatar/{BEAU_HASH}"
        assert req.url.params.get("d") == "404"
        return avatar
    return route


def test_avatar_fallback_hit(routed) -> None:
    h = routed(_profile_404_then(httpx.Response(
        200, content=b"\x89PNG\r\n\x1a\n", headers={"content-type": "image/png"})))
    findings = _run(h)
    assert _pairs(findings) == [("avatar_url", f"https://gravatar.com/avatar/{BEAU_HASH}")]
    assert findings[0].confidence == 0.80
    assert findings[0].site == "gravatar.com"


def test_avatar_fallback_miss(routed) -> None:
    h = routed(_profile_404_then(httpx.Response(
        404, text="404 Not Found", headers={"content-type": "text/html; charset=utf-8"})))
    assert _run(h) == []


def test_robots_disallow_falls_back_to_avatar(routed) -> None:
    """Branche defensive, atteignable seulement sous le harness SDK
    (respect_robots=True) : en production le module est bundled (override) et
    une copie non bundled est refusee par le registre (L004), pas degradee.
    /v3/ refuse par robots => repli avatar seulement, aucune requete API."""
    h = routed(
        lambda req: httpx.Response(200, content=b"GIF89a", headers={"content-type": "image/gif"}),
        robots={
            "api.gravatar.com": "User-Agent: *\nDisallow: /v3/\nAllow: /v3/openapi\n",
            "gravatar.com": "User-Agent: *\nDisallow: /*.json\nDisallow: /v3/\n",
        },
    )
    findings = _run(h)
    assert _pairs(findings) == [("avatar_url", f"https://gravatar.com/avatar/{BEAU_HASH}")]
    assert [r.url.host for r in h.requests] == ["gravatar.com"]


# ------------------------------------------------------------------ parsing

def test_hidden_accounts_links_and_usernames(routed) -> None:
    payload = {
        "hash": BEAU_HASH,
        "profile_url": "https://gravatar.com/someone",
        "display_name": "  Some One  ",
        "verified_accounts": [
            {"service_type": "github", "url": "https://github.com/hidden", "is_hidden": True},
            {"service_type": "mastodon", "url": "https://mastodon.social/@alice", "is_hidden": False},
            {"service_type": "tiktok", "url": "https://www.tiktok.com/@alice.tt/", "is_hidden": False},
            {"service_type": "twitter", "url": "javascript:alert(1)", "is_hidden": False},
            {"service_type": "github", "url": "https://github.com/nohidden"},
        ],
        "links": [
            {"label": "Blog", "url": "https://blog.example.org/"},
            {"label": "bad", "url": "ftp://x"},
        ],
        "company": "",
        "location": None,
    }
    h = routed(lambda req: httpx.Response(200, json=payload))
    assert _pairs(_run(h)) == [
        ("profile_url", "https://gravatar.com/someone"),
        ("display_name", "Some One"),
        ("profile_url", "https://mastodon.social/@alice"),
        ("username", "alice"),
        ("profile_url", "https://www.tiktok.com/@alice.tt/"),
        ("username", "alice.tt"),
        ("website", "https://blog.example.org/"),
    ]


def test_never_emits_email_or_secret(harness) -> None:
    harness.feed_fixture("hit")
    for f in _run(harness):
        assert "@automattic.com" not in f.value
        assert "password" not in f.field


# ------------------------------------------------------------------ normalisation

@pytest.mark.parametrize("raw", [
    "beau@automattic.com",
    "  Beau@Automattic.COM \n",
    "mailto:beau@automattic.com",
    "MAILTO: BEAU@AUTOMATTIC.COM",
    BEAU_HASH,
    BEAU_HASH.upper(),
])
def test_normalisation_hash(routed, raw) -> None:
    seen: list[str] = []

    def route(req: httpx.Request) -> httpx.Response:
        seen.append(str(req.url))
        return httpx.Response(200, json=json.loads((FIXTURES / "hit.json").read_text("utf-8")))

    h = routed(route)
    assert _run(h, raw)
    assert seen == [f"https://api.gravatar.com/v3/profiles/{BEAU_HASH}"]


def test_hash_matches_spec() -> None:
    expected = hashlib.sha256(BEAU.strip().lower().encode()).hexdigest()
    assert expected == BEAU_HASH


@pytest.mark.parametrize("raw", ["", "   ", "mailto:"])
def test_empty_target_no_request(routed, raw) -> None:
    h = routed(lambda req: httpx.Response(599))
    assert _run(h, raw) == []
    assert h.requests == []


def test_cancel_between_requests(routed) -> None:
    from core.sdk import ModuleCancelled
    holder: dict = {}

    def route(req: httpx.Request) -> httpx.Response:
        holder["h"].ctx.cancel_token.set()  # annulation pendant la 1re requete
        return httpx.Response(404, json={"error": "Profile not found"})

    h = routed(route)
    holder["h"] = h
    with pytest.raises(ModuleCancelled):
        _run(h)
    assert [r.url.host for r in h.requests] == ["api.gravatar.com"]
