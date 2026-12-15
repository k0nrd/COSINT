"""Tests hors ligne de wayback_snapshots.

Le harness standard (core.sdk.testing.module_harness) sert la meme fixture a
chaque requete : il couvre les sondes hit/miss/blocked/soft_404. Pour le
scenario complet (disponibilite + 2 requetes CDX), RoutedHarness sous-classe
ModuleHarness et choisit la fixture selon l'URL demandee — toujours via
httpx.MockTransport, sans reseau ni DNS.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable, Optional

import httpx
import pytest

from core.sdk import Blocked, Degraded, Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    ModuleHarness,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIX = MODULE_ROOT / "fixtures"

Route = Callable[[httpx.Request], Optional[httpx.Response]]


def _fx(name: str, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(status, headers=headers or {}, content=(FIX / name).read_bytes())


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse depend de l'URL (disponibilite / CDX)."""

    def __init__(self, module_root: Path) -> None:
        self.route: Optional[Route] = None
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        assert self.route is not None, "route non definie"
        resp = self.route(request)
        return resp if resp is not None else httpx.Response(599, text="route absente")


def routes(available: httpx.Response, years: Optional[httpx.Response] = None,
           last: Optional[httpx.Response] = None) -> Route:
    def handler(req: httpx.Request) -> Optional[httpx.Response]:
        if req.url.host == "archive.org" and req.url.path == "/wayback/available":
            return available
        if req.url.host == "web.archive.org" and req.url.path == "/cdx/search/cdx":
            q = req.url.params
            if q.get("collapse") == "timestamp:4":
                return years
            if q.get("limit") == "-1":
                return last
        return None
    return handler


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


def _run(h: ModuleHarness, value: str, kind: str = "domain") -> list:
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


# ------------------------------------------------------------------ hit


def test_full_hit_exact_findings(routed) -> None:
    routed.route = routes(_fx("hit.json"), _fx("cdx_years.json"), _fx("cdx_last.json"))
    findings = _run(routed, "github.com")

    years = ", ".join(str(y) for y in range(2008, 2027))
    assert _fields(findings) == [
        ("url", "https://web.archive.org/web/20261109120908/https://github.com/"),
        ("closest_snapshot", "2026-11-09T12:09:08Z"),
        ("first_seen", "2008-05-14T21:01:48Z"),
        ("url", "https://web.archive.org/web/20080514210148/http://github.com/"),
        ("domain", "github.com"),
        ("capture_years", years),
        ("last_seen", "2026-11-09T12:09:08Z"),
    ]
    conf = {(f.field, f.value): f.confidence for f in findings}
    assert conf[("url", "https://web.archive.org/web/20261109120908/https://github.com/")] == 0.95
    assert conf[("url", "https://web.archive.org/web/20080514210148/http://github.com/")] == 0.90
    assert conf[("domain", "github.com")] == 0.90
    assert conf[("capture_years", years)] == 0.90
    for f in findings:
        assert f.site == "web.archive.org"
        assert f.field in routed.module.manifest.pii_classes
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) <= 1.0
        assert f.rgpd_basis == "metadonnee technique"
        assert f.url.startswith("https://web.archive.org/")

    # 3 requetes exactement, toutes dans le scope, sans retry.
    assert len(routed.requests) == 3
    assert routed.egress_hosts == {"archive.org", "web.archive.org"}
    assert routed.retry_attempts == 0
    for r in routed.requests:
        assert r.url.params.get("url") == "github.com"
        assert "matchType" not in str(r.url)
        assert "/save" not in r.url.path


def test_url_target_keeps_path(routed) -> None:
    routed.route = routes(_fx("hit.json"), _fx("cdx_empty.json"))
    _run(routed, "https://www.GitHub.com/torvalds?tab=repos#x", kind="meta")
    assert routed.requests[0].url.params.get("url") == "github.com/torvalds?tab=repos"
    # Encodage : quote(t, safe='') -> '/' et '?' encodes dans la requete brute.
    assert "url=github.com%2Ftorvalds%3Ftab%3Drepos" in str(routed.requests[0].url)


def test_empty_cdx_skips_last_request(routed) -> None:
    routed.route = routes(_fx("hit.json"), _fx("cdx_empty.json"))
    findings = _run(routed, "github.com")
    assert [f.field for f in findings] == ["url", "closest_snapshot"]
    assert len(routed.requests) == 2


# ----------------------------------------------------------------- miss


def test_miss_no_findings(routed) -> None:
    routed.route = routes(_fx("miss.json"), _fx("cdx_empty.json"))
    assert _run(routed, "zzqqnotexist-cosint-12345.com") == []
    assert routed.ctx.audit_log.findings_emitted == 0


def test_miss_probe_fixture(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "zzqqnotexist-cosint-12345.com") == []


def test_soft_404_available_false(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "example.com") == []


def test_available_404_then_cdx(routed) -> None:
    routed.route = routes(httpx.Response(404, text="not found"),
                          _fx("cdx_years.json"), _fx("cdx_last.json"))
    fields = [f.field for f in _run(routed, "github.com")]
    assert fields == ["first_seen", "url", "domain", "capture_years", "last_seen"]


# ------------------------------------------------------ errors / blocks


def test_rate_limit_429(routed) -> None:
    routed.route = routes(httpx.Response(429, headers={"retry-after": "7"}, text=""))
    with pytest.raises(TransientError) as exc:
        _run(routed, "github.com")
    assert exc.value.retry_after_s == 7.0
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


def test_rate_limit_429_default_retry_after(routed) -> None:
    routed.route = routes(_fx("hit.json"), httpx.Response(429, text=""))
    with pytest.raises(TransientError) as exc:
        _run(routed, "github.com")
    assert exc.value.retry_after_s == 60.0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "github.com")
    finally:
        assert harness.retry_attempts == 0


def test_blocked_is_blocked_type(harness) -> None:
    harness.feed_fixture("blocked")
    with pytest.raises(Blocked):
        _run(harness, "github.com")


def test_malformed_json_available_degraded(routed) -> None:
    routed.route = routes(_fx("malformed.txt"))
    with pytest.raises(Degraded):
        _run(routed, "github.com")


def test_malformed_json_cdx_degraded_after_available(routed) -> None:
    routed.route = routes(_fx("hit.json"), _fx("malformed.txt"))
    out: list = []
    with pytest.raises(Degraded):
        for f in routed.module.run(Target(kind="domain", value="github.com"), routed.ctx):
            out.append(f)
    assert [f.field for f in out] == ["url", "closest_snapshot"]


@pytest.mark.parametrize("status", [502, 503, 504])
def test_cdx_5xx_emits_available_then_degraded(routed, status) -> None:
    routed.route = routes(_fx("hit.json"), httpx.Response(status, text="Bad gateway"))
    out: list = []
    with pytest.raises(Degraded) as exc:
        for f in routed.module.run(Target(kind="domain", value="github.com"), routed.ctx):
            out.append(f)
    assert "cdx_unavailable" in str(exc.value)
    assert [f.field for f in out] == ["url", "closest_snapshot"]


def test_cdx_last_5xx_keeps_first_findings(routed) -> None:
    routed.route = routes(_fx("hit.json"), _fx("cdx_years.json"),
                          httpx.Response(504, text="timeout"))
    out: list = []
    with pytest.raises(Degraded, match="cdx_unavailable"):
        for f in routed.module.run(Target(kind="domain", value="github.com"), routed.ctx):
            out.append(f)
    assert "first_seen" in {f.field for f in out}
    assert "last_seen" not in {f.field for f in out}


def test_cdx_timeout_degraded(routed) -> None:
    def handler(req: httpx.Request) -> Optional[httpx.Response]:
        if req.url.host == "web.archive.org":
            raise httpx.ReadTimeout("slow", request=req)
        return _fx("hit.json")
    routed.route = handler
    out: list = []
    with pytest.raises(Degraded, match="cdx_unavailable"):
        for f in routed.module.run(Target(kind="domain", value="github.com"), routed.ctx):
            out.append(f)
    assert len(out) == 2


def test_available_5xx_transient(routed) -> None:
    routed.route = routes(httpx.Response(502, text="bad gateway"))
    with pytest.raises(TransientError):
        _run(routed, "github.com")


def test_cancel_between_requests(routed) -> None:
    from core.sdk import ModuleCancelled
    routed.route = routes(_fx("hit.json"), _fx("cdx_years.json"), _fx("cdx_last.json"))
    gen = routed.module.run(Target(kind="domain", value="github.com"), routed.ctx)
    next(gen)
    next(gen)
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        next(gen)
    assert len(routed.requests) == 1


# -------------------------------------------------------- normalisation


@pytest.mark.parametrize("value,expected", [
    ("github.com", "github.com"),
    ("GitHub.COM", "github.com"),
    ("www.github.com", "github.com"),
    ("https://www.github.com/", "github.com"),
    ("http://github.com", "github.com"),
    ("https://github.com:443/", "github.com"),
    ("github.com/torvalds", "github.com/torvalds"),
    ("https://github.com/torvalds#frag", "github.com/torvalds"),
    ("user@Example.org", "example.org"),
    ("bücher.de", "xn--bcher-kva.de"),
    ("github.com.", "github.com"),
])
def test_normalise_target(value, expected) -> None:
    from modules.wayback_snapshots.module import normalise_target
    assert normalise_target(value) == expected


@pytest.mark.parametrize("value", [
    "", "   ", "not a domain", "ftp://github.com/x", "https://", "a" * 3000,
    "javascript:alert(1)", "exa$mple.com",
])
def test_normalise_rejects(value) -> None:
    from modules.wayback_snapshots.module import normalise_target
    assert normalise_target(value) is None


def test_invalid_target_no_request(routed) -> None:
    routed.route = routes(_fx("hit.json"))
    assert _run(routed, "not a domain") == []
    assert routed.requests == []


@pytest.mark.parametrize("ts,iso", [
    ("20080514210148", "2008-05-14T21:01:48Z"),
    ("20261109120908", "2026-11-09T12:09:08Z"),
    ("2008", None), ("20081399000000", None), ("", None), (None, None),
])
def test_ts_to_iso(ts, iso) -> None:
    from modules.wayback_snapshots.module import ts_to_iso
    assert ts_to_iso(ts) == iso


# ----------------------------------------------------- manifest / probes


def test_every_emitted_field_declared() -> None:
    manifest = ModuleHarness(MODULE_ROOT)
    try:
        declared = set(manifest.manifest.pii_classes)
    finally:
        manifest.close()
    assert declared == {"url", "closest_snapshot", "first_seen", "last_seen",
                        "domain", "capture_years"}
    assert manifest.manifest.trust_tier.value == "bundled"


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_valid_json() -> None:
    for name in ("hit.json", "miss.json", "soft_404.json", "cdx_years.json",
                 "cdx_last.json", "cdx_empty.json"):
        json.loads((FIX / name).read_text(encoding="utf-8"))
