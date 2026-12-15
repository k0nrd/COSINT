"""Tests hors ligne de dns_records (harness core.sdk.testing / httpx.MockTransport).

Les enregistrements en plus de la 1.1.0 (ex-module du Market « DNS avance ») ont
leurs tests dans test_dns_records_extra.py.
"""
from __future__ import annotations

from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from core.sdk import BlockedByTarget, Degraded, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
AT = chr(0x40)
DMARC_MAILBOX = "dmarc" + AT + "github.com"   # adresse de role publiee dans le DNS

MANIFEST_PII = {
    "ip_address", "mx_host", "mail_provider", "accepts_mail", "nameserver",
    "spf", "dmarc", "email", "dns_record",
    # 1.1.0 : enregistrements en plus
    "soa_serial", "dnssec", "https_record", "mta_sts", "tls_rpt", "bimi", "domain",
}

BASE_TYPES = ["A", "AAAA", "MX", "NS", "TXT"]
EXTRA_TYPES = ["CAA", "SOA", "DS", "HTTPS"]
POLICY_PREFIXES = ["_mta-sts.", "_smtp._tls.", "default._bimi."]


def full_plan(domain: str) -> list[tuple[str, str]]:
    """Base (6) puis enregistrements en plus (7), sans les PTR."""
    return (
        [(domain, t) for t in BASE_TYPES]
        + [(f"_dmarc.{domain}", "TXT")]
        + [(domain, t) for t in EXTRA_TYPES]
        + [(p + domain, "TXT") for p in POLICY_PREFIXES]
    )


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str, kind: str = "domain"):
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))


def _queries(h) -> list[tuple[str, str]]:
    out = []
    for r in h.requests:
        q = parse_qs(urlparse(str(r.url)).query)
        out.append((q["name"][0], q["type"][0]))
    return out


def _pairs(findings) -> set[tuple[str, str]]:
    return {(f.field, f.value) for f in findings}


def test_manifest_pii_classes_cover_fields(harness) -> None:
    assert set(harness.module.manifest.pii_classes) == MANIFEST_PII


def test_manifest_version_timeout_and_notice(harness) -> None:
    mf = harness.module.manifest
    assert mf.version == "1.1.0"
    assert mf.name == "DNS Records (Google Public DNS JSON)"  # inchange (piege previousNames)
    assert mf.rate.per_target_timeout_s == 40
    assert mf.trust_tier.value == "bundled"
    assert mf.author.email is None
    assert "dnssec" in mf.tags
    assert len(mf.description) <= 500
    assert AT not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert set(mf.legal_notice) == {"fr", "en"}
    for lang, text in mf.legal_notice.items():
        flat = " ".join(text.split())
        assert len(flat) <= 2400, lang
        assert "13" in flat and "15" in flat, lang
        assert "rua" in flat and "iodef" in flat, lang
        assert "1.1.0" in flat, lang
    assert "non relues" in mf.legal_notice["fr"]
    assert "not re-read" in " ".join(mf.legal_notice["en"].split())


def test_fixture_probes_all_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results


def test_hit_domain(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "github.com")
    # 6 de base, 7 en plus, puis le nom inverse des deux adresses A publiques.
    assert _queries(harness) == full_plan("github.com") + [
        ("67.119.250.20.in-addr.arpa", "PTR"), ("4.121.82.140.in-addr.arpa", "PTR"),
    ]
    assert len(harness.requests) == 15
    assert _pairs(findings) == {
        ("ip_address", "20.250.119.67"),
        ("ip_address", "140.82.121.4"),
        ("ip_address", "2606:50c0:8000::153"),
        ("accepts_mail", "true"),
        ("mx_host", "github-com.mail.protection.outlook.com"),
        ("mail_provider", "Microsoft 365"),
        ("nameserver", "dns1.p08.nsone.net"),
        ("nameserver", "ns-520.awsdns-01.net"),
        ("spf", "v=spf1 ip4:192.30.252.0/22 include:spf.protection.outlook.com "
                "include:_netblocks.google.com ~all"),
        ("dns_record", "TXT facebook: facebook-domain-verification=39xu4jzl7roi7x0n93ldkxjiaarx50"),
        ("dns_record", "TXT microsoft: MS=ms58704441"),
        ("dns_record", "TXT google: google-site-verification=82Le34Flgtd15ojYhHlGF_6g72muSjamlMVThBOJpks"),
        ("dmarc", f"v=DMARC1; p=quarantine; sp=reject; pct=100; rua=mailto:{DMARC_MAILBOX}; "
                  f"ruf=mailto:{DMARC_MAILBOX}; fo=1"),
        # Le DMARC de la base n'est pas masque (comme en 1.0.0).
        ("email", DMARC_MAILBOX),
    }
    # mail_provider dedoublonne (MX + SPF -> une seule fois Microsoft 365)
    assert [f.field for f in findings].count("mail_provider") == 1
    conf = {f.field: f.confidence for f in findings}
    assert conf == {
        "ip_address": 0.95, "accepts_mail": 0.95, "mx_host": 0.95,
        "mail_provider": 0.85, "nameserver": 0.95, "spf": 0.95,
        "dns_record": 0.90, "dmarc": 0.95, "email": 0.80,
    }
    for f in findings:
        assert f.field in harness.module.manifest.pii_classes
        assert f.site == "dns.google"
        assert f.url.startswith("https://dns.google/resolve?name=")
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
    by_field = {f.field: f for f in findings}
    assert by_field["dmarc"].url == "https://dns.google/resolve?name=_dmarc.github.com&type=TXT&edns_client_subnet=0.0.0.0/0"
    assert by_field["mx_host"].url == "https://dns.google/resolve?name=github.com&type=MX&edns_client_subnet=0.0.0.0/0"
    # Sans « EDNS Client Subnet » : les serveurs de noms du domaine cherche ne
    # recoivent aucune partie de l'adresse du poste (toutes les requetes).
    assert harness.requests
    for request in harness.requests:
        assert request.url.params.get_list("edns_client_subnet") == ["0.0.0.0/0"], str(request.url)
    assert harness.egress_hosts == {"dns.google"}
    assert harness.retry_attempts == 0


def test_single_a_query(harness) -> None:
    # Le nom inverse part des reponses A de la base : pas de 2e requete A.
    harness.feed_fixture("hit")
    _run(harness, "github.com")
    assert [q for q in _queries(harness) if q[1] == "A"] == [("github.com", "A")]
    assert [q for q in _queries(harness) if q[1] == "PTR"] == [
        ("67.119.250.20.in-addr.arpa", "PTR"), ("4.121.82.140.in-addr.arpa", "PTR"),
    ]


def test_hit_email_only_three_queries(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "Someone" + AT + "GitHub.com", kind="email")
    assert _queries(harness) == [
        ("github.com", "MX"), ("github.com", "TXT"), ("_dmarc.github.com", "TXT"),
    ]
    fields = {f.field for f in findings}
    assert "ip_address" not in fields and "nameserver" not in fields
    assert ("accepts_mail", "true") in _pairs(findings)
    # l'adresse cible n'est jamais renvoyee
    assert all("someone" not in f.value.lower() for f in findings)


@pytest.mark.parametrize("fixture", ["hit", "extra_hit", "soft_404"])
def test_email_never_gets_the_extra_records(harness, fixture: str) -> None:
    harness.feed_fixture(fixture)
    findings = _run(harness, "someone" + AT + "example.org", kind="email")
    assert {t for _n, t in _queries(harness)} <= {"MX", "TXT"}
    assert len(harness.requests) == 3
    extra_fields = {"soa_serial", "dnssec", "https_record", "mta_sts", "tls_rpt", "bimi", "domain"}
    assert not extra_fields & {f.field for f in findings}


@pytest.mark.parametrize(
    "value",
    [
        "140.82.121.4",
        "1.1.1.1",
        "2606:4700:4700::1111",          # en 1.0.0, partait vers dns.google sous le nom « 2606 »
        "[2606:4700:4700::1111]",
        "2001:4860:4860::8888%eth0",
        "fe80::1",
        "::ffff:1.1.1.1",
        "https://1.1.1.1:8443/path",
        "http://[2606:4700:4700::1111]/",
    ],
)
def test_ip_literal_no_request(harness, value: str) -> None:
    # Une adresse IP seule n'est pas un domaine : ni la base ni le nom inverse.
    harness.feed_fixture("extra_hit")
    assert _run(harness, value) == []
    assert harness.requests == []


def test_miss_nxdomain_domain(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "nxdomain-cosint-test-xyz.com") == []
    assert len(harness.requests) == 1  # arret des le premier NXDOMAIN, pas d'extras


def test_miss_nxdomain_email(harness) -> None:
    harness.feed_fixture("miss")
    findings = _run(harness, "a" + AT + "nxdomain-cosint-test-xyz.com", kind="email")
    assert _pairs(findings) == {("accepts_mail", "false")}
    assert len(harness.requests) == 1


def test_soft_404_no_answer(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "github.com") == []
    # 6 de base + 7 en plus ; aucune adresse, donc aucun PTR.
    assert _queries(harness) == full_plan("github.com")
    assert len(harness.requests) == 13


def test_null_mx(harness) -> None:
    harness.feed_fixture("nullmx")
    findings = _run(harness, "x" + AT + "example.com", kind="email")
    assert _pairs(findings) == {("accepts_mail", "false")}


def test_google_quoted_spf_redirect(harness) -> None:
    harness.feed_fixture("google_mx")
    findings = _run(harness, "test" + AT + "gmail.com", kind="email")
    pairs = _pairs(findings)
    assert ("mx_host", "gmail-smtp-in.l.google.com") in pairs
    assert ("mail_provider", "Google Workspace") in pairs
    assert ("spf", "v=spf1 redirect=_spf.google.com") in pairs  # guillemets retires


def test_cap_twenty_per_type(harness) -> None:
    harness.feed_fixture("many")
    findings = _run(harness, "big.example")
    assert len([f for f in findings if f.field == "ip_address"]) == 20
    # adresses de documentation : aucune n'est publique, aucun PTR
    assert not [q for q in _queries(harness) if q[1] == "PTR"]


@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "github.com")
    finally:
        assert harness.retry_attempts == 0
        assert len(harness.requests) == 1


def test_rate_limit_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc_info:
        _run(harness, "github.com")
    assert not isinstance(exc_info.value, BlockedByTarget)
    assert str(exc_info.value) == "rate_limit"
    assert exc_info.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1


def test_upstream_502_transient(harness) -> None:
    harness.feed_fixture("upstream_502")
    with pytest.raises(TransientError):
        _run(harness, "github.com")
    assert len(harness.requests) == 1


def test_servfail_degraded(harness) -> None:
    harness.feed_fixture("servfail")
    with pytest.raises(Degraded):
        _run(harness, "dnssec-failed.org")
    assert len(harness.requests) == 1  # erreur de la base : pas d'extras


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(Degraded):
        _run(harness, "github.com")


def test_bad_request_no_findings(harness) -> None:
    harness.feed_fixture("bad_request")
    assert _run(harness, "github.com") == []
    assert len(harness.requests) == 1  # nom refuse par la base : pas d'extras


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("https://WWW.GitHub.com/login?x=1", "github.com"),
        ("github.com.", "github.com"),
        ("http://user" + AT + "github.com:8080/", "github.com"),
        ("bücher.de", "xn--bcher-kva.de"),
    ],
)
def test_normalisation_domain(harness, value: str, expected: str) -> None:
    harness.feed_fixture("soft_404")
    _run(harness, value)
    names = {n for n, _ in _queries(harness)}
    assert names == {expected, f"_dmarc.{expected}"} | {p + expected for p in POLICY_PREFIXES}


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("Test" + AT + "Gmail.COM", "gmail.com"),
        ("a" + AT + "b" + AT + "www.example.org", "example.org"),
    ],
)
def test_normalisation_email(harness, value: str, expected: str) -> None:
    harness.feed_fixture("soft_404")
    _run(harness, value, kind="email")
    names = {n for n, _ in _queries(harness)}
    assert names == {expected, f"_dmarc.{expected}"}


@pytest.mark.parametrize(
    ("value", "kind"),
    [
        ("", "domain"),
        ("exa mple.com", "domain"),
        ("140.82.121.4", "domain"),
        ("bad..name", "domain"),
        ("no-at-sign.com", "email"),
        ("-lead.example", "domain"),
        ("127.1", "domain"),
        ("example.123", "domain"),
        ("x" * 3000, "domain"),
        ("x" + AT + "127.1", "domain"),
    ],
)
def test_invalid_targets_no_request(harness, value: str, kind: str) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value, kind=kind) == []
    assert harness.requests == []


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("x" + AT + "127.1", "127.1"),
        ("user" + AT + "example.123", "example.123"),
        ("a" * 3000 + AT + "example.org", "example.org"),
    ],
)
def test_email_keeps_the_1_0_0_normalisation(harness, value: str, expected: str) -> None:
    # Les gardes reprises de l'ex-module (derniere etiquette numerique, 2048
    # caracteres) ne valent que pour une cible domaine : un e-mail part comme
    # en 1.0.0.
    harness.feed_fixture("soft_404")
    _run(harness, value, kind="email")
    assert _queries(harness) == [
        (expected, "MX"), (expected, "TXT"), (f"_dmarc.{expected}", "TXT"),
    ]


def test_cancel_between_requests(harness) -> None:
    from core.sdk import ModuleCancelled

    harness.feed_fixture("soft_404")
    gen = harness.module.run(Target(kind="domain", value="github.com"), harness.ctx)
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        list(gen)
    assert harness.requests == []
