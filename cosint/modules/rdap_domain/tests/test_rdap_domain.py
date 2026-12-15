"""Tests hors ligne de rdap_domain.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport : aucune requete reseau, aucune resolution DNS. Les
redirections rdap.org -> registre sont simulees par un harness routeur
(sous-classe de ModuleHarness) pour verifier le suivi scope + robots.
"""
from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from core.sdk import Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    ModuleHarness,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"


def _fields(findings):
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


def _run(h, value: str):
    return list(h.module.run(Target(kind="domain", value=value), h.ctx))


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


class RoutingHarness(ModuleHarness):
    """Harness qui sert une reponse par URL (redirections incluses)."""

    def __init__(self, module_root: Path, routes: dict) -> None:
        self.routes = routes
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        self._requests[(request.method, str(request.url))] += 1
        status, headers, body = self.routes.get(str(request.url), (599, {}, b"no route"))
        return httpx.Response(status, headers=headers, content=body)


def _routing(routes: dict) -> RoutingHarness:
    return RoutingHarness(MODULE_ROOT, routes)


# ----------------------------------------------------------------- hit

def test_hit_github_exact_fields(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "github.com")
    got = _fields(findings)
    assert got == {
        "domain": ["github.com"],
        "registrar": ["MarkMonitor Inc."],
        "registrar_iana_id": ["292"],
        "website": ["http://www.markmonitor.com"],
        "email": ["abusecomplaints@markmonitor.com"],
        "registered_at": ["2007-10-09T18:20:50Z"],
        "expires_at": ["2028-10-09T18:20:50Z"],
        "updated_at": ["2026-09-07T09:22:52Z"],
        "domain_status": [
            "client delete prohibited, client transfer prohibited, client update prohibited"
        ],
        "nameserver": [
            "dns1.p08.nsone.net", "dns2.p08.nsone.net", "dns3.p08.nsone.net",
            "dns4.p08.nsone.net", "ns-1283.awsdns-32.org", "ns-1707.awsdns-21.co.uk",
            "ns-421.awsdns-52.com", "ns-520.awsdns-01.net",
        ],
    }
    conf = {f.field: f.confidence for f in findings}
    assert conf["domain"] == 0.99
    assert conf["registrar"] == 0.95
    assert conf["website"] == 0.80
    assert conf["email"] == 0.85
    assert conf["updated_at"] == 0.90
    for f in findings:
        assert f.field in harness.module.manifest.pii_classes
        assert f.url == "https://rdap.verisign.com/com/v1/domain/github.com"  # links[rel=self]
        assert f.site == "rdap.org"  # pas de redirection dans le harness simple
        assert f.confidence_breakdown
        assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
    # Une seule requete, vers rdap.org, jamais vers rdap.markmonitor.com (rel=related).
    assert [str(r.url) for r in harness.requests] == ["https://rdap.org/domain/github.com"]
    assert harness.egress_hosts.issubset(set(harness.module.manifest.scope.domains))
    assert harness.retry_attempts == 0


def test_hit_fr_redacted_registrant_and_no_personal_contacts() -> None:
    body = (FIXTURES / "hit_fr.json").read_bytes()
    h = _routing({
        "https://rdap.org/domain/example.fr": (
            302, {"location": "https://rdap.nic.fr/domain/example.fr"}, b""),
        "https://rdap.nic.fr/domain/example.fr": (
            200, {"content-type": "application/rdap+json"}, body),
    })
    try:
        findings = _run(h, "https://www.Example.FR/contact?x=1")
    finally:
        h.close()
    got = _fields(findings)
    assert got == {
        "domain": ["example.fr"],
        "registrar": ["FRENCH CONNEXION"],
        "registrar_iana_id": ["601"],
        "website": ["http://www.domaine.fr"],  # pas de lien text/html : repli vCard url
        "registered_at": ["2006-06-02T08:02:10Z"],
        "expires_at": ["2027-06-02T08:02:10Z"],
        "updated_at": ["2026-05-08T01:04:48.415717Z"],
        "domain_status": ["active"],
        "nameserver": ["dns2.french-connexion.com", "dns40.domaine.fr"],
    }
    # Titulaire « Ano Nymous » masque + contact administratif : rien n'est emis.
    values = " ".join(f.value for f in findings).lower()
    for leak in ("ano nymous", "jean exemple", "exemple sarl", "admin-contact@", "tel:"):
        assert leak not in values
    assert {f.site for f in findings} == {"rdap.nic.fr"}
    assert {f.url for f in findings} == {"https://rdap.nic.fr/domain/example.fr"}
    assert [str(r.url) for r in h.requests] == [
        "https://rdap.org/domain/example.fr",
        "https://rdap.nic.fr/domain/example.fr",
    ]


def test_registrant_org_country_and_redaction() -> None:
    body = (FIXTURES / "registrant_org.json").read_bytes()
    url = "https://rdap.publicinterestregistry.org/rdap/domain/example-org-rdap.org"
    h = _routing({
        "https://rdap.org/domain/example-org-rdap.org": (302, {"location": url}, b""),
        url: (200, {"content-type": "application/rdap+json"}, body),
    })
    try:
        findings = _run(h, "contact@example-org-rdap.org")
    finally:
        h.close()
    got = _fields(findings)
    assert got["company"] == ["Example Foundation, Inc."]
    assert got["country"] == ["US"]
    assert got["email"] == ["abuse@registrar.example"]
    assert got["website"] == ["https://registrar.example"]
    assert got["nameserver"] == ["ns0.example.net"]  # dedoublonne, point final retire
    assert "updated_at" not in got
    values = " ".join(f.value for f in findings).lower()
    assert "redacted" not in values
    assert "tech@example.invalid" not in values
    conf = {f.field: f.confidence for f in findings}
    assert conf["company"] == 0.70 and conf["country"] == 0.60


# ------------------------------------------------------- miss / soft 404

def test_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "example.io") == []
    assert harness.ctx.audit_log.findings_emitted == 0


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "nothing-here.com") == []


def test_invalid_targets_send_nothing(harness) -> None:
    harness.feed_fixture("hit")
    for bad in ("", "   ", "192.0.2.10", "http://[2001:db8::1]/", "bad host.com", "-bad-.com"):
        assert _run(harness, bad) == [], bad
    assert harness.requests == []


# ----------------------------------------------------------- erreurs

@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "github.com")
    finally:
        assert harness.retry_attempts == 0


def test_rate_limit_429(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, "github.com")
    assert exc.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_429_default_retry_after() -> None:
    h = _routing({"https://rdap.org/domain/github.com": (429, {}, b"")})
    try:
        with pytest.raises(TransientError) as exc:
            _run(h, "github.com")
    finally:
        h.close()
    assert exc.value.retry_after_s == 30.0


def test_upstream_503_transient(harness) -> None:
    harness.feed_fixture("upstream_503")
    with pytest.raises(TransientError):
        _run(harness, "github.com")


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc:  # Degraded est un alias de TransientError
        _run(harness, "github.com")
    assert "json invalide" in str(exc.value)


def test_registry_out_of_scope_degraded() -> None:
    h = _routing({
        "https://rdap.org/domain/example.xyz": (
            302, {"location": "https://rdap.centralnic.com/xyz/domain/example.xyz"}, b""),
    })
    try:
        with pytest.raises(TransientError) as exc:
            _run(h, "example.xyz")
    finally:
        h.close()
    assert str(exc.value) == "rdap_registry_not_in_scope:rdap.centralnic.com"
    assert h.egress_hosts == {"rdap.org"}


# ---------------------------------------------------- normalisation

@pytest.mark.parametrize("value, expected", [
    ("github.com", "github.com"),
    ("GitHub.COM.", "github.com"),
    ("www.github.com", "github.com"),
    ("https://gist.github.com/foo?bar=1", "github.com"),
    ("http://user@www.example.fr:8080/x", "example.fr"),
    ("alice@mail.example.org", "example.org"),
    ("news.bbc.co.uk", "bbc.co.uk"),
    ("shop.example.com.au", "example.com.au"),
    ("a.b.gov.uk", "b.gov.uk"),
    ("example.co.com", "co.com"),  # .com n'est pas un ccTLD a 2 lettres
    ("café.fr", "xn--caf-dma.fr"),
    ("bücher.example.de", "example.de"),
])
def test_normalisation(harness, value: str, expected: str) -> None:
    harness.feed_fixture("miss")
    _run(harness, value)
    assert [str(r.url) for r in harness.requests] == [f"https://rdap.org/domain/{expected}"]


# ------------------------------------------------------------ manifest

def test_every_emitted_field_is_declared(harness) -> None:
    pii = set(harness.module.manifest.pii_classes)
    emitted: set[str] = set()
    harness.feed_fixture("hit")
    emitted |= {f.field for f in _run(harness, "github.com")}
    for name, url in (("hit_fr.json", "https://rdap.nic.fr/domain/example.fr"),
                      ("registrant_org.json",
                       "https://rdap.publicinterestregistry.org/rdap/domain/example-org-rdap.org")):
        h = _routing({
            "https://rdap.org/domain/" + url.rsplit("/", 1)[1]: (302, {"location": url}, b""),
            url: (200, {}, (FIXTURES / name).read_bytes()),
        })
        try:
            emitted |= {f.field for f in _run(h, url.rsplit("/", 1)[1])}
        finally:
            h.close()
    assert emitted == pii
    assert harness.module.manifest.trust_tier.value == "bundled"


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results
