"""Tests hors ligne de ipwhois_geo (harness core.sdk.testing / httpx.MockTransport).

Aucun test ne touche le reseau : chaque requete recoit une fixture locale.
Les fixtures ``hit`` / ``miss`` / ``blocked`` sont celles du gate (meme corps
pour toutes les requetes) ; les autres sont routees par hote avec ``_route``.
"""
from __future__ import annotations

from pathlib import Path
from typing import Callable, Optional
from urllib.parse import parse_qs, urlparse

import pytest

from core.linter import lint_module
from core.sdk import BlockedByTarget, BlockedReason, Degraded, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent

MANIFEST_PII = {
    "ip_address", "country", "country_name", "approx_location", "company", "isp", "asn", "domain",
    "coordinates", "timezone",
}

API_V4 = "https://ipwho.is/8.8.8.8"

HIT_PAIRS = {
    ("country", "US"),
    ("country_name", "United States"),
    ("approx_location", "San Jose, California (approx.)"),
    ("company", "Google LLC"),
    ("asn", "AS15169"),
    ("domain", "google.com"),
    ("coordinates", "37.3394, -121.8950 (approx.)"),
    ("timezone", "America/Los_Angeles"),
}


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str):
    return list(h.module.run(Target(kind="domain", value=value), h.ctx))


def _pairs(findings) -> set[tuple[str, str]]:
    return {(f.field, f.value) for f in findings}


def _urls(h) -> list[str]:
    return [str(r.url) for r in h.requests]


def _route(h, pick: Callable[[str, str], Optional[str]]) -> None:
    """Choisit la fixture par requete : ``pick(hote, type DNS ou '')``."""
    original = h._fixture_response

    def choose(_name: str):
        url = urlparse(str(h.requests[-1].url))
        rtype = (parse_qs(url.query).get("type") or [""])[0]
        name = pick(url.hostname or "", rtype)
        if name is None:
            raise AssertionError(f"requete inattendue: {url.geturl()}")
        return original(name)

    h._fixture_response = choose
    h.feed_fixture("routed")


def _by_host(dns: Optional[str], api: Optional[str]) -> Callable[[str, str], Optional[str]]:
    return lambda host, _rtype: dns if host == "dns.google" else api


# ------------------------------------------------------------ manifeste / gate

def test_manifest_contract(harness) -> None:
    mf = harness.module.manifest
    assert set(mf.pii_classes) == MANIFEST_PII
    assert mf.trust_tier.value == "local"
    assert [t.value for t in mf.targets] == ["domain"]
    assert set(mf.scope.domains) == {"ipwho.is", "dns.google"}
    assert mf.author.email is None and mf.author.url is not None
    raw = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert "@" not in raw


def test_lint_is_clean() -> None:
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert [i.as_dict() for i in report.issues] == []
    assert report.ok


def test_gate_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked"]
    assert all(r["status"] == "PASS" for r in results), results


# ------------------------------------------------------------ hit

def test_hit_ip_literal_single_request(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "8.8.8.8")
    assert _urls(harness) == [API_V4]
    assert _pairs(findings) == HIT_PAIRS  # pas de ip_address : c'est la cible
    conf = {f.field: f.confidence for f in findings}
    assert conf == {
        "country": 0.8, "country_name": 0.8, "approx_location": 0.5, "company": 0.8, "asn": 0.9,
        "domain": 0.7, "coordinates": 0.5, "timezone": 0.7,
    }
    for f in findings:
        assert f.field in harness.module.manifest.pii_classes
        assert f.site == "ipwho.is"
        assert f.url == API_V4
        assert f.rgpd_basis == "metadonnee technique"
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
    assert harness.egress_hosts == {"ipwho.is"}
    assert harness.retry_attempts == 0


def test_hit_hostname_resolves_then_geolocates(harness) -> None:
    _route(harness, _by_host("doh_a", "ipwho_hit"))
    findings = _run(harness, "cosint-probe.example")
    assert _urls(harness) == [
        "https://dns.google/resolve?name=cosint-probe.example&type=A&edns_client_subnet=0.0.0.0/0",
        API_V4,
    ]
    assert _pairs(findings) == HIT_PAIRS | {("ip_address", "8.8.8.8")}
    first = findings[0]
    assert (first.field, first.site, first.confidence) == ("ip_address", "dns.google", 0.95)
    assert first.url == "https://dns.google/resolve?name=cosint-probe.example&type=A&edns_client_subnet=0.0.0.0/0"
    # une seule adresse geolocalisee, meme si le nom en publie plusieurs
    assert [f.field for f in findings].count("ip_address") == 1
    assert harness.egress_hosts == {"dns.google", "ipwho.is"}


def test_hit_url_target_uses_its_host(harness) -> None:
    _route(harness, _by_host("doh_a", "ipwho_hit"))
    findings = _run(harness, "https://Sub.Cosint-Probe.Example:8443/path?q=1")
    assert _urls(harness)[0] == "https://dns.google/resolve?name=sub.cosint-probe.example&type=A&edns_client_subnet=0.0.0.0/0"
    assert ("country", "US") in _pairs(findings)


def test_hit_url_with_ip_host_skips_dns(harness) -> None:
    harness.feed_fixture("ipwho_hit")
    findings = _run(harness, "http://8.8.8.8:8080/admin")
    assert _urls(harness) == [API_V4]
    assert _pairs(findings) == HIT_PAIRS


@pytest.mark.parametrize("value", ["2001:4860:4860::8888", "[2001:4860:4860::8888]"])
def test_hit_ipv6_literal(harness, value: str) -> None:
    harness.feed_fixture("ipwho_hit_v6")
    findings = _run(harness, value)
    assert _urls(harness) == ["https://ipwho.is/2001:4860:4860::8888"]
    assert ("company", "Google LLC") in _pairs(findings)


def test_hit_falls_back_to_aaaa(harness) -> None:
    def pick(host: str, rtype: str) -> Optional[str]:
        if host == "dns.google":
            return "doh_empty" if rtype == "A" else "doh_aaaa"
        return "ipwho_hit_v6"

    _route(harness, pick)
    findings = _run(harness, "cosint-probe.example")
    assert [urlparse(u).hostname for u in _urls(harness)] == ["dns.google", "dns.google", "ipwho.is"]
    assert ("ip_address", "2001:4860:4860::8888") in _pairs(findings)


def test_distinct_org_and_isp(harness) -> None:
    harness.feed_fixture("ipwho_distinct")
    pairs = _pairs(_run(harness, "8.8.8.8"))
    assert ("company", "Example Hosting SAS") in pairs
    assert ("isp", "Example Carrier Inc.") in pairs
    assert ("asn", "AS64500") in pairs
    assert ("domain", "hosting.example.org") in pairs
    assert ("approx_location", "Singapore (approx.)") in pairs  # ville == region : une fois


def test_sparse_record_keeps_only_valid_fields(harness) -> None:
    harness.feed_fixture("ipwho_sparse")
    assert _pairs(_run(harness, "8.8.8.8")) == {
        ("country", "United States"),
        ("company", "Example Carrier Inc."),  # repli sur isp, sans doublon `isp`
    }


# ------------------------------------------------------------ miss

def test_miss_service_refuses_address(harness) -> None:
    harness.feed_fixture("ipwho_miss")
    assert _run(harness, "8.8.8.8") == []
    assert len(harness.requests) == 1


def test_miss_gate_fixture_with_hostname(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "cosint_probe") == []
    assert [urlparse(u).hostname for u in _urls(harness)] == ["dns.google", "ipwho.is"]


def test_miss_nxdomain_stops_after_one_query(harness) -> None:
    _route(harness, _by_host("doh_nxdomain", None))
    assert _run(harness, "nxdomain-cosint-test.example") == []
    assert len(harness.requests) == 1


def test_miss_no_address_records(harness) -> None:
    _route(harness, _by_host("doh_empty", None))
    assert _run(harness, "cosint-probe.example") == []
    assert len(harness.requests) == 2  # A puis AAAA, jamais ipwho.is


def test_miss_hostname_with_only_private_addresses(harness) -> None:
    _route(harness, _by_host("doh_private", None))
    assert _run(harness, "intranet.example") == []
    assert harness.egress_hosts == {"dns.google"}


@pytest.mark.parametrize("value", [
    "10.0.0.1", "172.16.5.4", "192.168.1.10", "127.0.0.1", "169.254.1.1",
    "192.0.2.1", "198.51.100.7", "100.64.0.1", "224.0.0.1", "240.0.0.1",
    "0.0.0.0", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1",
    "2001:db8::1", "ff02::1", "::ffff:10.0.0.1", "http://192.168.0.1/",
])
def test_non_public_address_is_never_sent(harness, value: str) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []


@pytest.mark.parametrize("value", [
    "", "   ", "two words", "someone@example.org", "x" * 600, "http://",
    "bad!host.example", "-leading.example", "a..b.example", "exa mple.org",
])
def test_unusable_value_is_a_clean_miss(harness, value: str) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []


@pytest.mark.parametrize("value,expected", [
    ("8.8.8.8", True), ("cosint-probe.example", True), ("https://example.org/x", True),
    ("cosint_probe", True), ("10.0.0.1", False), ("192.0.2.1", False), ("::1", False),
    ("", False), ("someone@example.org", False), ("two words", False),
])
def test_accepts_target_refuses_offline(harness, value: str, expected: bool) -> None:
    assert harness.module.accepts_target(Target(kind="domain", value=value)) is expected


# ------------------------------------------------------------ blocages / erreurs

@expects_blocked_by(CLOUDFLARE)
def test_blocked_on_service(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "8.8.8.8")
    finally:
        assert harness.retry_attempts == 0
        assert len(harness.requests) == 1


@expects_blocked_by(CLOUDFLARE)
def test_blocked_on_resolver(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "cosint-probe.example")
    finally:
        assert harness.egress_hosts == {"dns.google"}


def test_daily_quota_is_blocked_rate_limit(harness) -> None:
    harness.feed_fixture("ipwho_quota")
    with pytest.raises(BlockedByTarget) as exc_info:
        _run(harness, "8.8.8.8")
    assert exc_info.value.reason == BlockedReason.RATE_LIMIT
    assert harness.fixture_hits("ipwho_quota") == 1  # aucun nouvel essai


def test_quota_message_with_status_200(harness) -> None:
    harness.feed_fixture("ipwho_soft_quota")
    with pytest.raises(BlockedByTarget) as exc_info:
        _run(harness, "8.8.8.8")
    assert exc_info.value.reason == BlockedReason.RATE_LIMIT


def test_resolver_rate_limit_is_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "cosint-probe.example")
    assert not isinstance(exc_info.value, BlockedByTarget)
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1


@pytest.mark.parametrize("value", ["8.8.8.8", "cosint-probe.example"])
def test_upstream_502_transient(harness, value: str) -> None:
    harness.feed_fixture("upstream_502")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, value)
    assert not isinstance(exc_info.value, BlockedByTarget)


@pytest.mark.parametrize("value", ["8.8.8.8", "cosint-probe.example"])
def test_malformed_body_degraded(harness, value: str) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(Degraded):
        _run(harness, value)


def test_servfail_degraded(harness) -> None:
    _route(harness, _by_host("doh_servfail", None))
    with pytest.raises(Degraded):
        _run(harness, "dnssec-failed.example")


def test_answer_about_another_address_is_discarded(harness) -> None:
    # Sans adresse dans le chemin, le service decrit l'appelant : une reponse
    # qui ne porte pas sur l'adresse demandee ne doit produire aucun finding.
    harness.feed_fixture("ipwho_other_ip")
    with pytest.raises(Degraded):
        _run(harness, "8.8.8.8")


def test_cancelled_run_makes_no_request(harness) -> None:
    harness.ctx.cancel_token.set()
    harness.feed_fixture("hit")
    with pytest.raises(BaseException) as exc_info:
        _run(harness, "8.8.8.8")
    assert type(exc_info.value).__name__ in {"ModuleCancelled", "KeyboardInterrupt"}
    assert harness.requests == []


# ------------------------------------------------------------ seconde relecture

@pytest.mark.parametrize("value", [
    "127.1", "192.168.1", "010.0.0.1", "0x7f000001", "2130706433", "8.8.8.08",
    "1.2.3", "host.123", "http://192.168.1/admin", "12345",
])
def test_malformed_address_is_never_resolved(harness, value: str) -> None:
    # Une adresse mal ecrite (forme courte, zero de tete, entier) n'est pas un
    # nom d'hote : rien ne part, ni vers le resolveur ni vers le service.
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []
    assert harness.module.accepts_target(Target(kind="domain", value=value)) is False


@pytest.mark.parametrize("value", [
    "\uff11\uff10.0.0.1", "\uff11\uff19\uff12.168.1.10", "http://\uff11\uff12\uff17.0.0.1/",
])
def test_fullwidth_private_address_is_never_sent(harness, value: str) -> None:
    # IDNA ramene les chiffres de pleine chasse a une adresse litterale privee.
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []
    assert harness.module.accepts_target(Target(kind="domain", value=value)) is False


def test_fullwidth_public_address_skips_dns(harness) -> None:
    harness.feed_fixture("ipwho_hit")
    findings = _run(harness, "8\uff0e8\uff0e8\uff0e8")
    assert _urls(harness) == [API_V4]
    assert _pairs(findings) == HIT_PAIRS


def test_numeric_label_inside_hostname_is_still_resolved(harness) -> None:
    _route(harness, _by_host("doh_a", "ipwho_hit"))
    findings = _run(harness, "123.cosint-probe.example")
    assert _urls(harness)[0] == "https://dns.google/resolve?name=123.cosint-probe.example&type=A&edns_client_subnet=0.0.0.0/0"
    assert ("ip_address", "8.8.8.8") in _pairs(findings)


def test_miss_service_404(harness) -> None:
    harness.feed_fixture("not_found")
    assert _run(harness, "8.8.8.8") == []
    assert _urls(harness) == [API_V4]


def test_miss_resolver_404_stops_before_service(harness) -> None:
    harness.feed_fixture("not_found")
    assert _run(harness, "cosint-probe.example") == []
    assert len(harness.requests) == 1
    assert harness.egress_hosts == {"dns.google"}


@pytest.mark.parametrize("value", ["8.8.8.8", "cosint-probe.example"])
def test_unexpected_status_is_transient(harness, value: str) -> None:
    harness.feed_fixture("unexpected_418")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, value)
    assert not isinstance(exc_info.value, BlockedByTarget)
    assert len(harness.requests) == 1


@pytest.mark.parametrize("value", ["8.8.8.8", "cosint-probe.example"])
def test_json_without_status_marker_is_degraded(harness, value: str) -> None:
    # JSON valide mais sans `success` (ipwho.is) ni `Status` (DNS) : la
    # reponse n'est pas exploitee, meme si elle porte des champs plausibles.
    harness.feed_fixture("no_marker")
    with pytest.raises(Degraded):
        _run(harness, value)
    assert len(harness.requests) == 1


def test_non_printable_characters_are_removed(harness) -> None:
    harness.feed_fixture("ipwho_control_chars")
    findings = _run(harness, "8.8.8.8")
    pairs = _pairs(findings)
    assert ("country", "US") in pairs
    assert ("approx_location", "San Jose[31m, California (approx.)") in pairs
    assert ("company", "Example Hosting SAS") in pairs
    assert "isp" not in {f.field for f in findings}  # identique a org une fois nettoye
    for f in findings:
        assert f.value.isprintable(), f


def test_findings_are_bounded(harness) -> None:
    # Au plus un finding par champ, un seul `domain`, valeurs bornees.
    _route(harness, _by_host("doh_a", "ipwho_distinct"))
    findings = _run(harness, "cosint-probe.example")
    fields = [f.field for f in findings]
    assert sorted(fields) == sorted(MANIFEST_PII)  # les neuf champs, une fois chacun
    assert fields.count("domain") == 1
    assert all(0 < len(f.value) <= 135 for f in findings)


def test_country_is_the_iso_code_and_no_place_entity(harness) -> None:
    # Regression : le nom anglais du pays creait un second noeud « pays » a
    # cote du code emis par rdap_ip pour la meme adresse, et la ville
    # approximative devenait une entite « lieu ».
    harness.feed_fixture("hit")
    findings = _run(harness, "8.8.8.8")
    fields = [f.field for f in findings]
    assert [f.value for f in findings if f.field == "country"] == ["US"]
    assert "location" not in fields
    assert fields.count("approx_location") == 1
