"""Tests hors ligne de rdap_ip.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport : aucune requete reseau, aucune resolution DNS. Les
redirections rdap.org -> registre et l'etape dns.google sont simulees par un
harness routeur (sous-classe de ModuleHarness) qui sert une reponse par URL.
"""
from __future__ import annotations

import json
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

DNS = "https://dns.google/resolve?name={name}&type={rtype}&edns_client_subnet=0.0.0.0/0"
JSON_HEADERS = {"content-type": "application/rdap+json"}


def _fields(findings):
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


def _run(h, value: str):
    return list(h.module.run(Target(kind="domain", value=value), h.ctx))


def _body(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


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


def _routed(routes: dict, value: str):
    h = RoutingHarness(MODULE_ROOT, routes)
    try:
        return _run(h, value), h
    finally:
        h.close()


def _registry_routes(ip: str, registry_url: str, fixture: str) -> dict:
    return {
        f"https://rdap.org/ip/{ip}": (302, {"location": registry_url}, b""),
        registry_url: (200, JSON_HEADERS, _body(fixture)),
    }


# ----------------------------------------------------------------- hit

def test_hit_arin_literal_ip_exact_fields(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "8.8.8.8")
    assert _fields(findings) == {
        "network_name": ["GOGL"],
        "network_handle": ["NET-8-8-8-0-2"],
        "network_range": ["8.8.8.0/24"],
        "company": ["Google LLC"],
        "registered_at": ["2023-12-28T17:24:33-05:00"],
        "updated_at": ["2023-12-28T17:24:56-05:00"],
        "rir": ["ARIN"],
        "abuse_contact": ["abuse@example.org"],  # entite abuse imbriquee, vCard group
    }
    conf = {f.field: f.confidence for f in findings}
    assert conf["network_name"] == 0.95
    assert conf["company"] == 0.85
    assert conf["updated_at"] == 0.90
    for f in findings:
        assert f.field in harness.module.manifest.pii_classes
        assert f.site == "rdap.org"  # pas de redirection dans le harness simple
        assert f.url == "https://rdap.org/ip/8.8.8.8"
        assert f.confidence_breakdown
        assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
    # Adresse litterale : une seule requete, aucune resolution DNS.
    assert [str(r.url) for r in harness.requests] == ["https://rdap.org/ip/8.8.8.8"]
    assert harness.egress_hosts.issubset(set(harness.module.manifest.scope.domains))
    assert harness.retry_attempts == 0


def test_hostname_is_resolved_then_redirected_to_ripe() -> None:
    registry = "https://rdap.db.ripe.net/ip/193.0.6.139"
    routes = _registry_routes("193.0.6.139", registry, "ripe.json")
    routes[DNS.format(name="www.example.org", rtype="A")] = (200, {}, _body("dns_a.json"))
    findings, h = _routed(routes, "https://www.Example.ORG:8443/contact?x=1")
    assert _fields(findings) == {
        # Premiere adresse PUBLIQUE de la reponse (le CNAME et l'adresse privee sont ignores).
        "ip_address": ["193.0.6.139"],
        "network_name": ["RIPE-NCC"],
        "network_handle": ["193.0.0.0 - 193.0.7.255"],
        "network_range": ["193.0.0.0/21"],
        "company": ["Reseaux IP Europeens Network Coordination Centre (RIPE NCC)"],
        "country": ["NL"],
        "registered_at": ["2003-03-17T12:15:57Z"],
        "updated_at": ["2026-03-19T09:08:35Z"],
        "rir": ["RIPE NCC"],
        "abuse_contact": ["abuse@example.org"],
    }
    by_field = {f.field: f for f in findings}
    assert by_field["ip_address"].site == "dns.google"
    assert by_field["ip_address"].url == DNS.format(name="www.example.org", rtype="A")
    assert by_field["network_name"].site == "rdap.db.ripe.net"
    assert by_field["network_name"].url == registry
    assert by_field["country"].confidence == 0.80
    assert [str(r.url) for r in h.requests] == [
        DNS.format(name="www.example.org", rtype="A"),
        "https://rdap.org/ip/193.0.6.139",
        registry,
    ]
    # Aucune personne physique (vCards « individual » de la fixture) n'est emise.
    values = " ".join(f.value for f in findings).lower()
    for leak in ("personne synthetique", "syn1-test", "noc@", "person", "+00"):
        assert leak not in values


def test_apnic_group_abuse_mailbox_and_country() -> None:
    registry = "https://rdap.apnic.net/ip/1.1.1.1"
    findings, _ = _routed(_registry_routes("1.1.1.1", registry, "apnic.json"), "1.1.1.1")
    got = _fields(findings)
    assert "ip_address" not in got  # la cible etait deja une adresse
    assert got["network_name"] == ["APNIC-LABS"]
    assert got["network_range"] == ["1.1.1.0/24"]
    assert got["company"] == ["APNIC Research and Development"]
    assert got["country"] == ["AU"]
    assert got["rir"] == ["APNIC"]
    assert got["abuse_contact"] == ["abuse@example.org"]


def test_lacnic_individual_abuse_contact_is_never_emitted() -> None:
    registry = "https://rdap.lacnic.net/rdap/ip/200.3.14.10"
    findings, _ = _routed(_registry_routes("200.3.14.10", registry, "lacnic.json"), "200.3.14.10")
    got = _fields(findings)
    assert got["company"] == ["LACNIC - Latin American and Caribbean IP address"]
    assert got["country"] == ["UY"]  # repli : adresse de l'organisation titulaire
    assert got["network_range"] == ["200.3.12.0/22"]
    assert got["rir"] == ["LACNIC"]
    # Le seul contact abuse est une vCard « individual » : rien n'est emis.
    assert "abuse_contact" not in got
    conf = {f.field: f.confidence for f in findings}
    assert conf["country"] == 0.60
    values = " ".join(f.value for f in findings).lower()
    for leak in ("person12", "personne synthetique", "representant"):
        assert leak not in values


def test_afrinic_without_abuse_role() -> None:
    registry = "https://rdap.afrinic.net/rdap/ip/196.216.2.6"
    findings, _ = _routed(_registry_routes("196.216.2.6", registry, "afrinic.json"), "196.216.2.6")
    got = _fields(findings)
    assert got["company"] == ["African Network Information Center - (AfriNIC) Ltd"]
    assert got["country"] == ["ZA"]
    assert got["network_range"] == ["196.216.2.0/23"]
    assert got["rir"] == ["AFRINIC"]
    assert "abuse_contact" not in got
    assert "person" not in " ".join(f.value for f in findings).lower()


def test_ipv6_literal_and_lowercase_country() -> None:
    ip = "2001:67c:2e8:22::c100:68b"
    registry = f"https://rdap.db.ripe.net/ip/{ip}"
    for value in (ip, f"[{ip}]", f"https://[{ip}]:8443/x"):
        findings, h = _routed(_registry_routes(ip, registry, "ipv6.json"), value)
        got = _fields(findings)
        assert got["network_range"] == ["2001:67c:2e8::/48"], value
        assert got["company"] == ["Exemple Reseaux SAS"]
        assert got["country"] == ["NL"]
        assert "abuse_contact" not in got  # contact abuse « individual »
        assert str(h.requests[0].url) == f"https://rdap.org/ip/{ip}"


def test_hostname_without_a_record_falls_back_to_aaaa() -> None:
    ip = "2001:67c:2e8:22::c100:68b"
    registry = f"https://rdap.db.ripe.net/ip/{ip}"
    routes = _registry_routes(ip, registry, "ipv6.json")
    routes[DNS.format(name="v6.example.org", rtype="A")] = (200, {}, _body("dns_no_a.json"))
    routes[DNS.format(name="v6.example.org", rtype="AAAA")] = (200, {}, _body("dns_aaaa.json"))
    findings, h = _routed(routes, "admin@v6.example.org")
    got = _fields(findings)
    assert got["ip_address"] == [ip]
    assert got["network_name"] == ["RIPE-NCC-NET"]
    assert len(h.requests) == 4


def test_cross_registry_redirect_stays_in_scope() -> None:
    # Un registre interroge pour une autre region repond 301 vers le bon.
    ripe = "https://rdap.db.ripe.net/ip/8.8.8.8"
    arin = "https://rdap.arin.net/registry/ip/8.8.8.8"
    findings, h = _routed({
        "https://rdap.org/ip/8.8.8.8": (302, {"location": ripe}, b""),
        ripe: (301, {"location": arin}, b""),
        arin: (200, JSON_HEADERS, _body("hit.json")),
    }, "8.8.8.8")
    assert _fields(findings)["company"] == ["Google LLC"]
    assert {f.site for f in findings} == {"rdap.arin.net"}
    assert h.egress_hosts == {"rdap.org", "rdap.db.ripe.net", "rdap.arin.net"}


# ------------------------------------------------------- miss / soft 404

def test_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "8.8.8.8") == []
    assert harness.ctx.audit_log.findings_emitted == 0
    assert len(harness.requests) == 1


def test_soft_404_iana_special_block(harness) -> None:
    # HTTP 200 avec le bloc special de l'IANA : aucun titulaire reel.
    harness.feed_fixture("soft_404")
    assert _run(harness, "8.8.8.8") == []
    assert len(harness.requests) == 1


def test_soft_404_not_a_network_object() -> None:
    for body in (b'{"objectClassName": "entity", "handle": "X"}', b"[]",
                 b'{"objectClassName": "ip network"}'):
        findings, _ = _routed({"https://rdap.org/ip/8.8.8.8": (200, JSON_HEADERS, body)}, "8.8.8.8")
        assert findings == [], body


def test_hostname_that_does_not_resolve_is_a_clean_miss() -> None:
    for fixture, name in (("dns_nxdomain.json", "absent.example.org"),
                          ("dns_private.json", "intranet.example.org")):
        routes = {DNS.format(name=name, rtype="A"): (200, {}, _body(fixture))}
        if fixture == "dns_private.json":
            # Adresse privee ignoree, puis aucun AAAA.
            routes[DNS.format(name=name, rtype="AAAA")] = (200, {}, _body("dns_no_a.json"))
        findings, h = _routed(routes, name)
        assert findings == [], fixture
        assert h.egress_hosts == {"dns.google"}  # RDAP jamais interroge


def test_unusable_targets_send_nothing(harness) -> None:
    harness.feed_fixture("hit")
    bad = (
        "", "   ", "bad host.com", "-bad-.com", "http://", "x" * 3000,
        "999.1.1.1", "1.2.3", "8.8.8.8.8",          # adresses mal formees
        "10.1.2.3", "192.168.1.20", "127.0.0.1",    # privees / locales
        "169.254.10.10", "192.0.2.10", "0.0.0.1",   # lien local, documentation, reserve
        "224.0.0.251", "255.255.255.255",           # multicast, diffusion
        "::1", "fe80::1", "fd00::1", "2001:db8::1", "::ffff:10.0.0.1",
        # Identifiant de zone : texte libre, jamais envoye a rdap.org.
        "2001:4860:4860::8888%eth0", "[2001:4860:4860::8888%25eth0]",
        "http://[2001:4860:4860::8888%eth0]/", "::ffff:8.8.8.8%x",
        "http://192.168.0.1:8080/admin",
    )
    for value in bad:
        assert _run(harness, value) == [], value
    assert harness.requests == []


# ----------------------------------------------------------- erreurs

@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "8.8.8.8")
    finally:
        assert harness.retry_attempts == 0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_on_dns_step(harness) -> None:
    harness.feed_fixture("blocked")
    _run(harness, "example.org")


def test_rate_limit_429(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, "8.8.8.8")
    assert exc.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_429_default_retry_after() -> None:
    h = RoutingHarness(MODULE_ROOT, {"https://rdap.org/ip/8.8.8.8": (429, {}, b"")})
    try:
        with pytest.raises(TransientError) as exc:
            _run(h, "8.8.8.8")
    finally:
        h.close()
    assert exc.value.retry_after_s == 30.0


@pytest.mark.parametrize("raw, expected", [
    ("inf", 30.0), ("nan", 30.0), ("1e400", 30.0),   # non finis : valeur par defaut
    ("Wed, 21 Oct 2026 07:28:00 GMT", 30.0),         # date HTTP : non geree
    ("-5", 0.0), ("7", 7.0), ("999999", 3600.0),     # borne a une heure
])
def test_rate_limit_429_retry_after_is_bounded(raw: str, expected: float) -> None:
    h = RoutingHarness(MODULE_ROOT, {
        "https://rdap.org/ip/8.8.8.8": (429, {"retry-after": raw}, b""),
    })
    try:
        with pytest.raises(TransientError) as exc:
            _run(h, "8.8.8.8")
    finally:
        h.close()
    assert exc.value.retry_after_s == expected


def test_unexpected_status_is_transient_not_a_miss() -> None:
    # Un 204 ou un 418 n'est ni un resultat ni une absence : erreur passagere.
    for status in (204, 418):
        h = RoutingHarness(MODULE_ROOT, {"https://rdap.org/ip/8.8.8.8": (status, {}, b"")})
        try:
            with pytest.raises(TransientError) as exc:
                _run(h, "8.8.8.8")
        finally:
            h.close()
        assert f"status inattendu {status}" in str(exc.value)


def test_dns_answer_with_unusable_data_is_a_clean_miss() -> None:
    # Reponse DoH dont le champ data n'est pas une adresse nue : rien n'est
    # emis et rdap.org n'est jamais interroge.
    name = "odd.example.org"
    for rtype, code, datas in (
        ("A", 1, ["not-an-address", 12, None, "8.8.8.8 extra"]),
        ("AAAA", 28, ["2001:4860:4860::8888%<b>zone</b>"]),
    ):
        answer = [{"name": name + ".", "type": code, "TTL": 60, "data": d} for d in datas]
        routes = {
            DNS.format(name=name, rtype="A"): (200, {}, _body("dns_no_a.json")),
            DNS.format(name=name, rtype="AAAA"): (200, {}, _body("dns_no_a.json")),
        }
        routes[DNS.format(name=name, rtype=rtype)] = (
            200, {}, json.dumps({"Status": 0, "Answer": answer}).encode())
        findings, h = _routed(routes, name)
        assert findings == [], rtype
        assert h.egress_hosts == {"dns.google"}


def test_upstream_503_transient(harness) -> None:
    harness.feed_fixture("upstream_503")
    with pytest.raises(TransientError):
        _run(harness, "8.8.8.8")


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc:  # Degraded est un alias de TransientError
        _run(harness, "8.8.8.8")
    assert "json invalide" in str(exc.value)


def test_dns_servfail_and_missing_status_degraded() -> None:
    url = DNS.format(name="broken.example.org", rtype="A")
    for body, expected in ((_body("dns_servfail.json"), "dns rcode 2"),
                           (b'{"Answer": []}', "sans champ Status")):
        h = RoutingHarness(MODULE_ROOT, {url: (200, {}, body)})
        try:
            with pytest.raises(TransientError) as exc:
                _run(h, "broken.example.org")
        finally:
            h.close()
        assert expected in str(exc.value)


def test_brazilian_registry_is_in_scope() -> None:
    # LACNIC redirige les adresses du Bresil vers le registre national : ce
    # saut etait refuse (hors perimetre) et toute IP bresilienne restait vide.
    lacnic = "https://rdap.lacnic.net/rdap/ip/200.160.2.3"
    national = "https://rdap.registro.br/ip/200.160.2.3"
    findings, h = _routed({
        "https://rdap.org/ip/200.160.2.3": (302, {"location": lacnic}, b""),
        lacnic: (307, {"location": national}, b""),
        national: (200, JSON_HEADERS, _body("lacnic.json")),
    }, "200.160.2.3")
    assert "network_name" in _fields(findings)
    assert {f.site for f in findings} == {"rdap.registro.br"}
    assert h.egress_hosts == {"rdap.org", "rdap.lacnic.net", "rdap.registro.br"}


def test_resolved_address_survives_a_registry_out_of_scope() -> None:
    # L'adresse resolue etait rendue APRES la reponse RDAP : un registre hors
    # perimetre la faisait disparaitre avec le reste.
    h = RoutingHarness(MODULE_ROOT, {
        DNS.format(name="www.example.org", rtype="A"): (200, {}, _body("dns_a.json")),
        "https://rdap.org/ip/193.0.6.139": (
            302, {"location": "https://rdap.registry.example/ip/193.0.6.139"}, b""),
    })
    got = []
    try:
        with pytest.raises(TransientError) as exc:
            for f in h.module.run(Target(kind="domain", value="www.example.org"), h.ctx):
                got.append((f.field, f.value))
    finally:
        h.close()
    assert str(exc.value) == "rdap_registry_not_in_scope:rdap.registry.example"
    assert got == [("ip_address", "193.0.6.139")]


def test_registry_out_of_scope_degraded() -> None:
    h = RoutingHarness(MODULE_ROOT, {
        "https://rdap.org/ip/8.8.8.8": (
            302, {"location": "https://rdap.registry.example/ip/8.8.8.8"}, b""),
    })
    try:
        with pytest.raises(TransientError) as exc:
            _run(h, "8.8.8.8")
    finally:
        h.close()
    assert str(exc.value) == "rdap_registry_not_in_scope:rdap.registry.example"
    assert h.egress_hosts == {"rdap.org"}


# ---------------------------------------------------- normalisation

@pytest.mark.parametrize("value, expected", [
    ("8.8.8.8", "https://rdap.org/ip/8.8.8.8"),
    ("  8.8.8.8  ", "https://rdap.org/ip/8.8.8.8"),
    ("8.8.8.8:53", "https://rdap.org/ip/8.8.8.8"),
    ("http://8.8.8.8/dns-query", "https://rdap.org/ip/8.8.8.8"),
    ("::ffff:8.8.8.8", "https://rdap.org/ip/8.8.8.8"),
    ("2001:4860:4860:0:0:0:0:8888", "https://rdap.org/ip/2001:4860:4860::8888"),
    ("example.org", DNS.format(name="example.org", rtype="A")),
    ("Example.ORG.", DNS.format(name="example.org", rtype="A")),
    ("www.example.org", DNS.format(name="www.example.org", rtype="A")),
    ("https://sub.example.org/a?b=1", DNS.format(name="sub.example.org", rtype="A")),
    ("alice@mail.example.org", DNS.format(name="mail.example.org", rtype="A")),
    ("café.example", DNS.format(name="xn--caf-dma.example", rtype="A")),
])
def test_normalisation(harness, value: str, expected: str) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, value) == []
    assert [str(r.url) for r in harness.requests] == [expected]


# ------------------------------------------------------------ manifest

def test_every_emitted_field_is_declared(harness) -> None:
    pii = set(harness.module.manifest.pii_classes)
    registry = "https://rdap.db.ripe.net/ip/193.0.6.139"
    routes = _registry_routes("193.0.6.139", registry, "ripe.json")
    routes[DNS.format(name="www.example.org", rtype="A")] = (200, {}, _body("dns_a.json"))
    findings, _ = _routed(routes, "www.example.org")
    assert {f.field for f in findings} == pii
    assert "domain" not in pii  # aucun finding `domain` : rien a plafonner


def test_manifest_market_rules() -> None:
    text = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert "@" not in text
    with module_harness(module_root=MODULE_ROOT) as h:
        mf = h.module.manifest
        assert mf.trust_tier.value == "local"
        assert mf.author.email is None and mf.author.url is not None
        assert set(mf.scope.domains) == {
            "rdap.org", "rdap.arin.net", "rdap.db.ripe.net", "rdap.apnic.net",
            "rdap.lacnic.net", "rdap.afrinic.net", "dns.google",
            "rdap.registro.br",
        }
    market = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert market["entityTypes"] == ["ip", "domain_name"]
    for key in ("name", "description", "notice"):
        assert market[key]["fr"].strip() and market[key]["en"].strip()
    assert all(len(v) <= 800 for v in market["notice"].values())
    assert all(len(v) <= 500 for v in market["description"].values())


def test_fixtures_hold_no_real_contact_data() -> None:
    for path in FIXTURES.iterdir():
        text = path.read_text(encoding="utf-8")
        for token in text.split('"'):
            if "@" in token and "." in token.rsplit("@", 1)[1] and " " not in token:
                assert token.endswith("@example.org"), (path.name, token)


def _vcards(node):
    if isinstance(node, dict):
        card = node.get("vcardArray")
        if isinstance(card, list) and len(card) >= 2 and isinstance(card[1], list):
            yield node, [p for p in card[1] if isinstance(p, list) and len(p) >= 4]
        for value in node.values():
            yield from _vcards(value)
    elif isinstance(node, list):
        for value in node:
            yield from _vcards(value)


def test_fixture_vcards_hold_only_synthetic_persons_and_phones() -> None:
    seen_individual = 0
    for path in sorted(FIXTURES.glob("*.json")):
        if path.name.endswith(".meta.json") or path.name == "malformed.json":
            continue
        for entity, props in _vcards(json.loads(path.read_text(encoding="utf-8"))):
            by_name: dict[str, list] = {}
            for prop in props:
                by_name.setdefault(str(prop[0]).lower(), []).append(prop[3])
            for tel in by_name.get("tel", []):
                assert tel == "+00 000 000 0000", (path.name, tel)
            if "individual" in by_name.get("kind", []):
                seen_individual += 1
                assert all(str(fn).startswith("Personne Synthetique ")
                           for fn in by_name.get("fn", [])), (path.name, by_name.get("fn"))
                assert str(entity.get("handle", "")).endswith("-TEST"), (path.name, entity.get("handle"))
                for adr in by_name.get("adr", []):
                    assert not any(adr), (path.name, adr)
    assert seen_individual >= 10  # les fixtures couvrent bien des vCards « individual »


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results
