"""Tests hors ligne de ip_network_report.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport : aucune requete reseau, aucune resolution DNS. Un harness
routeur sert une reponse par URL. Les plages livrees ne sont pas utilisees ici
(elles changent a chaque publication) : chaque test pointe le module vers un
dossier de plages inventees sous fixtures/.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import httpx
import pytest

from core.sdk import BlockedByTarget, Target, TransientError
from core.sdk.testing import ModuleHarness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"

IP4 = "8.8.8.8"
IP6 = "2001:4860:4860::8888"
NO_ECS = "edns_client_subnet=0.0.0.0/0"
DNS = "https://dns.google/resolve?name={name}&type={rtype}&" + NO_ECS
ORIGIN4 = DNS.format(name="8.8.8.8.origin.asn.cymru.com", rtype="TXT")
ASNAME = DNS.format(name="AS15169.asn.cymru.com", rtype="TXT")
RIPE = "https://stat.ripe.net/data/prefix-overview/data.json?resource={ip}&sourceapp=cosint"
TOR = "https://check.torproject.org/torbulkexitlist"

RANGES = FIXTURES / "ranges"            # Alpha Cloud + Beta CDN (inventes)
NO_RANGES = FIXTURES / "ranges_absent"  # dossier inexistant : aucune plage


def _body(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


def _tor_list(*extra: str) -> bytes:
    lines = [f"198.51.100.{i}" for i in range(1, 41)] + list(extra)
    return ("\n".join(lines) + "\n").encode("ascii")


class RoutingHarness(ModuleHarness):
    """Harness qui sert une reponse par URL ; URL inconnue = 599."""

    def __init__(self, routes: dict, ranges_dir: Path) -> None:
        self.routes = routes
        super().__init__(MODULE_ROOT)
        self.module.ranges_dir = ranges_dir

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        self._requests[(request.method, str(request.url))] += 1
        route = self.routes.get(str(request.url), (599, {}, b"no route"))
        if callable(route):
            route = route()
        status, headers, body = route
        return httpx.Response(status, headers=headers, content=body)

    @property
    def urls(self) -> list[str]:
        return [str(r.url) for r in self.requests]


def _routed(routes: dict, value: str, ranges_dir: Path, clock=None):
    h = RoutingHarness(routes, ranges_dir)
    if clock is not None:
        h.module.clock = clock
    try:
        return list(h.module.run(Target(kind="domain", value=value), h.ctx)), h
    finally:
        h.close()


def _fields(findings):
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


def _ok_routes() -> dict:
    return {
        ORIGIN4: (200, {}, _body("origin_v4.json")),
        ASNAME: (200, {}, _body("asname.json")),
        TOR: (200, {}, _tor_list()),
    }


def _check_invariants(findings, h) -> None:
    allowed = set(h.module.manifest.pii_classes)
    for f in findings:
        assert f.field in allowed
        assert f.field not in ("ip_address", "domain", "abuse_contact")
        assert f.rgpd_basis == "metadonnee technique"
        if f.confidence > 0.5:
            assert f.confidence_breakdown
            assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
        assert len(f.value) <= 200
    assert h.egress_hosts.issubset(set(h.module.manifest.scope.domains))
    _check_no_client_subnet(h)
    assert len(h.requests) <= 5
    assert h.retry_attempts == 0


def _check_no_client_subnet(h) -> None:
    """Toute requete a dns.google desactive EDNS Client Subnet : ni Team Cymru
    ni les serveurs du domaine cherche ne recoivent une partie de l'adresse du
    poste. Les autres hotes ne recoivent pas ce parametre."""
    for request in h.requests:
        if request.url.host == "dns.google":
            assert request.url.params.get_list("edns_client_subnet") == ["0.0.0.0/0"]
        else:
            assert "edns_client_subnet" not in request.url.params


# ------------------------------------------------------------ cas nominal

def test_literal_ipv4_exact_fields_and_requests() -> None:
    findings, h = _routed(_ok_routes(), IP4, RANGES)
    assert _fields(findings) == {
        "cloud_service": ["Alpha Cloud — compute · eu-west · 8.8.8.0/24 · relevé du 2026-11-17"],
        "announced_prefix": ["8.8.8.0/24"],
        "network_operator": ["AS15169 — GOOGLE, US"],
    }
    by = {f.field: f for f in findings}
    assert by["cloud_service"].confidence == 0.8
    assert by["cloud_service"].url == "https://ranges.example.org/alpha.json"
    assert by["cloud_service"].site == "Alpha Cloud"
    assert by["announced_prefix"].confidence == 0.9
    assert by["announced_prefix"].url == ORIGIN4
    assert by["network_operator"].url == ASNAME
    assert by["network_operator"].site == "dns.google"
    # Adresse litterale : aucune resolution, RIPEstat jamais interroge.
    assert h.urls == [ORIGIN4, ASNAME, TOR]
    _check_invariants(findings, h)


def test_range_finding_is_yielded_before_any_request() -> None:
    h = RoutingHarness(_ok_routes(), RANGES)
    try:
        gen = h.module.run(Target(kind="domain", value=IP4), h.ctx)
        first = next(gen)
        assert first.field == "cloud_service"
        assert h.requests == []
        gen.close()
    finally:
        h.close()


def test_hostname_resolved_first_public_address_as_detail() -> None:
    routes = _ok_routes()
    a_url = DNS.format(name="www.example.org", rtype="A")
    routes[a_url] = (200, {}, _body("dns_a.json"))
    findings, h = _routed(routes, "https://www.Example.ORG:8443/contact?x=1", RANGES)
    fields = _fields(findings)
    # Premiere adresse PUBLIQUE (le CNAME et l'adresse privee sont ignores).
    assert fields["analysed_address"] == [IP4]
    assert findings[0].field == "analysed_address"
    assert findings[0].url == a_url
    assert fields["announced_prefix"] == ["8.8.8.0/24"]
    assert h.urls == [a_url, ORIGIN4, ASNAME, TOR]
    _check_invariants(findings, h)


def test_hostname_falls_back_to_aaaa_and_ipv6_skips_tor() -> None:
    a_url = DNS.format(name="v6.example.org", rtype="A")
    aaaa_url = DNS.format(name="v6.example.org", rtype="AAAA")
    nibbles = "8.8.8.8.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.6.8.4.0.6.8.4.1.0.0.2"
    origin6 = DNS.format(name=f"{nibbles}.origin6.asn.cymru.com", rtype="TXT")
    routes = {
        a_url: (200, {}, _body("dns_no_a.json")),
        aaaa_url: (200, {}, _body("dns_aaaa.json")),
        origin6: (200, {}, _body("origin_v6.json")),
        ASNAME: (200, {}, _body("asname.json")),
    }
    findings, h = _routed(routes, "v6.example.org", RANGES)
    assert _fields(findings) == {
        "analysed_address": [IP6],
        "cloud_service": ["Alpha Cloud — ipv6 · 2001:4860::/32 · relevé du 2026-11-17"],
        "announced_prefix": ["2001:4860::/32"],
        "network_operator": ["AS15169 — GOOGLE, US"],
    }
    # La liste Tor ne contient que des adresses IPv4 : pas de telechargement.
    assert h.urls == [a_url, aaaa_url, origin6, ASNAME]
    _check_invariants(findings, h)


def test_as_name_failure_keeps_operator_number() -> None:
    routes = _ok_routes()
    routes[ASNAME] = (500, {}, b"")
    findings, h = _routed(routes, IP4, NO_RANGES)
    fields = _fields(findings)
    assert fields["network_operator"] == ["AS15169"]
    assert "lookup_summary" not in fields
    by = {f.field: f for f in findings}
    assert by["network_operator"].url == ORIGIN4


# ----------------------------------------------------- secours RIPEstat

@pytest.mark.parametrize("primary", [
    (429, {"retry-after": "5"}, b""),
    (500, {}, b""),
    (200, {}, b"<html>pas du json</html>"),
])
def test_cymru_failure_uses_ripestat_fallback(primary) -> None:
    ripe = RIPE.format(ip=IP4)
    routes = {
        ORIGIN4: primary,
        ripe: (200, {}, _body("ripestat_overview.json")),
        TOR: (200, {}, _tor_list()),
    }
    findings, h = _routed(routes, IP4, NO_RANGES)
    assert _fields(findings) == {
        "announced_prefix": ["8.8.8.0/24"],
        "network_operator": ["AS15169 — GOOGLE - Google LLC"],
    }
    assert all(f.site == "stat.ripe.net" and f.url == ripe for f in findings)
    assert h.urls == [ORIGIN4, ripe, TOR]
    _check_invariants(findings, h)


def test_unannounced_address_is_a_clear_answer_without_fallback() -> None:
    routes = _ok_routes()
    routes[ORIGIN4] = (200, {}, _body("origin_nxdomain.json"))
    findings, h = _routed(routes, IP4, NO_RANGES)
    assert findings == []
    assert h.urls == [ORIGIN4, TOR]


def test_ripestat_unannounced_gives_nothing() -> None:
    ripe = RIPE.format(ip=IP4)
    routes = {
        ORIGIN4: (500, {}, b""),
        ripe: (200, {}, _body("ripestat_unannounced.json")),
        TOR: (200, {}, _tor_list()),
    }
    findings, h = _routed(routes, IP4, NO_RANGES)
    assert findings == []
    assert h.urls == [ORIGIN4, ripe, TOR]


def test_origin_record_that_does_not_contain_the_address_is_ignored() -> None:
    body = json.dumps({"Status": 0, "Answer": [
        {"type": 16, "data": "64500 | 9.9.9.0/24 | US | arin | 2020-01-01"},
        {"type": 16, "data": "64501 64502 | 8.8.0.0/16 | US | arin | 2020-01-01"},
        {"type": 16, "data": "pas | un | enregistrement"},
    ]}).encode()
    routes = {ORIGIN4: (200, {}, body), TOR: (200, {}, _tor_list()),
              DNS.format(name="AS64501.asn.cymru.com", rtype="TXT"): (404, {}, b"")}
    findings, _h = _routed(routes, IP4, NO_RANGES)
    assert _fields(findings) == {
        "announced_prefix": ["8.8.0.0/16"],
        "network_operator": ["AS64501 · autres origines : AS64502"],
    }


# ---------------------------------------------------------------- Tor

def test_tor_exit_listed_with_list_date() -> None:
    routes = _ok_routes()
    routes[TOR] = (200, {"last-modified": "Tue, 17 Nov 2026 01:00:00 GMT"}, _tor_list(IP4))
    findings, h = _routed(routes, IP4, NO_RANGES)
    by = {f.field: f for f in findings}
    assert by["tor_exit"].value == "oui · liste du 2026-11-17"
    assert by["tor_exit"].confidence == 0.9
    assert by["tor_exit"].url == TOR
    # Le projet Tor ne recoit jamais l'adresse cherchee.
    tor_requests = [u for u in h.urls if "torproject" in u]
    assert tor_requests == [TOR]
    _check_invariants(findings, h)


def test_tor_date_falls_back_to_download_day() -> None:
    routes = _ok_routes()
    routes[TOR] = (200, {"last-modified": "n'importe quoi"}, _tor_list(IP4))
    findings, _h = _routed(routes, IP4, NO_RANGES)
    value = {f.field: f.value for f in findings}["tor_exit"]
    assert re.fullmatch(r"oui · liste du \d{4}-\d{2}-\d{2}", value)


def test_tor_unreadable_body_is_not_read_as_absent() -> None:
    routes = _ok_routes()
    routes[TOR] = (200, {}, b"<html>maintenance</html>")
    findings, _h = _routed(routes, IP4, NO_RANGES)
    fields = _fields(findings)
    assert "tor_exit" not in fields
    assert "liste Tor (erreur)" in fields["lookup_summary"][0]


# ------------------------------------------- sources ignorees, synthese

def test_one_source_in_429_run_ok_and_named_in_dated_summary() -> None:
    routes = _ok_routes()
    routes[TOR] = (429, {"retry-after": "60"}, b"")
    findings, h = _routed(routes, IP4, RANGES)
    fields = _fields(findings)
    assert fields["announced_prefix"] == ["8.8.8.0/24"]
    summary = [f for f in findings if f.field == "lookup_summary"]
    assert len(summary) == 1 and findings[-1] is summary[0]
    s = summary[0]
    assert re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — ", s.value)
    assert s.value.endswith("2 sources en ligne interrogées · 1 réponse · ignorée : liste Tor (quota)")
    assert s.url == "" and s.site == "ip_network_report" and s.confidence == 0.5
    assert "licen" not in s.value.lower() and "MIT" not in s.value
    _check_invariants(findings, h)


def test_no_summary_when_every_source_answered() -> None:
    findings, _h = _routed(_ok_routes(), IP4, RANGES)
    assert "lookup_summary" not in _fields(findings)


def test_all_sources_blocked_raises_after_range_finding() -> None:
    challenge = (403, {"server": "cloudflare", "cf-mitigated": "challenge"}, _body("blocked.html"))
    routes = {ORIGIN4: challenge, RIPE.format(ip=IP4): challenge, TOR: challenge}
    h = RoutingHarness(routes, RANGES)
    got = []
    try:
        with pytest.raises(BlockedByTarget):
            for f in h.module.run(Target(kind="domain", value=IP4), h.ctx):
                got.append(f)
        assert [f.field for f in got] == ["cloud_service"]
        assert h.urls == [ORIGIN4, RIPE.format(ip=IP4), TOR]
    finally:
        h.close()


def test_all_sources_failing_raises_transient_not_blocked() -> None:
    h = RoutingHarness({}, RANGES)  # tout repond 599
    got = []
    try:
        with pytest.raises(TransientError) as info:
            for f in h.module.run(Target(kind="domain", value=IP4), h.ctx):
                got.append(f)
        assert not isinstance(info.value, BlockedByTarget)
        assert [f.field for f in got] == ["cloud_service"]
    finally:
        h.close()


def test_one_blocked_one_answered_is_not_a_block() -> None:
    challenge = (403, {"server": "cloudflare", "cf-mitigated": "challenge"}, _body("blocked.html"))
    routes = {ORIGIN4: challenge, RIPE.format(ip=IP4): challenge, TOR: (200, {}, _tor_list())}
    findings, _h = _routed(routes, IP4, NO_RANGES)
    assert _fields(findings).keys() == {"lookup_summary"}
    assert "origine BGP (bloquée)" in findings[0].value


def test_hostname_resolution_blocked_raises() -> None:
    a_url = DNS.format(name="www.example.org", rtype="A")
    routes = {a_url: (403, {"server": "cloudflare", "cf-mitigated": "challenge"},
                      _body("blocked.html"))}
    h = RoutingHarness(routes, RANGES)
    try:
        with pytest.raises(BlockedByTarget):
            list(h.module.run(Target(kind="domain", value="www.example.org"), h.ctx))
        assert h.urls == [a_url]
    finally:
        h.close()


# ------------------------------------------------------ budget de temps

def test_no_request_is_started_after_the_soft_deadline() -> None:
    now = [0.0]

    def slow_origin():
        now[0] = 25.0  # la premiere requete a consomme le budget
        return (200, {}, _body("origin_v4.json"))

    routes = _ok_routes()
    routes[ORIGIN4] = slow_origin
    findings, h = _routed(routes, IP4, NO_RANGES, clock=lambda: now[0])
    fields = _fields(findings)
    assert h.urls == [ORIGIN4]
    assert fields["announced_prefix"] == ["8.8.8.0/24"]
    assert fields["network_operator"] == ["AS15169"]
    assert "liste Tor (temps)" in fields["lookup_summary"][0]


def test_request_timeout_shrinks_near_the_budget() -> None:
    h = RoutingHarness({}, NO_RANGES)
    try:
        now = [0.0]
        h.module.clock = lambda: now[0]
        h.module._started = 0.0
        assert h.module._timeout() == 8.0
        now[0] = 21.0
        assert h.module._timeout() == 6.0
        now[0] = 22.0
        assert h.module._timeout() is None
    finally:
        h.close()


# ------------------------------------------------ cibles sans requete

@pytest.mark.parametrize("value", [
    "10.0.0.7", "127.0.0.1", "192.168.1.10", "169.254.1.1", "::1", "fe80::1", "fc00::1",
    "224.0.0.1", "192.0.2.10", "2001:db8::1", "0.0.0.0",
])
def test_non_public_address_sends_nothing(value) -> None:
    findings, h = _routed(_ok_routes(), value, RANGES)
    assert findings == []
    assert h.requests == []


@pytest.mark.parametrize("value", ["", "   ", "a b", "http://", "exa mple.org", "1.2.3", "999.1.1.1",
                                   "fe80::1%eth0", "x" * 3000,
                                   # Noms internes ou a usage special : jamais
                                   # envoyes a un resolveur public.
                                   "nas", "localhost", "http://intranet/", "srv.lan",
                                   "imprimante.local", "db.corp", "wiki.internal",
                                   "abcdefghijklmnop.onion", "https://x.onion/page",
                                   "hote.test", "Poste.HOME."])
def test_unusable_target_is_refused_without_request(value) -> None:
    h = RoutingHarness(_ok_routes(), RANGES)
    try:
        target = Target(kind="domain", value=value)
        assert h.module.accepts_target(target) is False
        assert list(h.module.run(target, h.ctx)) == []
        assert h.requests == []
    finally:
        h.close()


@pytest.mark.parametrize("value", [IP4, f"[{IP6}]:443", "www.example.org", "cosint_probe",
                                   "https://www.example.org/x"])
def test_usable_target_is_accepted(value) -> None:
    h = RoutingHarness({}, NO_RANGES)
    try:
        assert h.module.accepts_target(Target(kind="domain", value=value)) is True
    finally:
        h.close()


def test_every_dns_request_disables_client_subnet() -> None:
    # Nom d'hote : resolution A + AAAA, origine, nom de l'AS -> 4 requetes DNS,
    # toutes sans EDNS Client Subnet (les serveurs du domaine cherche ne
    # doivent rien apprendre de l'adresse de l'enqueteur).
    a_url = DNS.format(name="v6.example.org", rtype="A")
    aaaa_url = DNS.format(name="v6.example.org", rtype="AAAA")
    nibbles = "8.8.8.8.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.6.8.4.0.6.8.4.1.0.0.2"
    origin6 = DNS.format(name=f"{nibbles}.origin6.asn.cymru.com", rtype="TXT")
    routes = {
        a_url: (200, {}, _body("dns_no_a.json")),
        aaaa_url: (200, {}, _body("dns_aaaa.json")),
        origin6: (200, {}, _body("origin_v6.json")),
        ASNAME: (200, {}, _body("asname.json")),
    }
    _findings, h = _routed(routes, "v6.example.org", NO_RANGES)
    dns = [r for r in h.requests if r.url.host == "dns.google"]
    assert len(dns) == 4
    assert all(str(r.url).endswith("&edns_client_subnet=0.0.0.0/0") for r in dns)
    _check_no_client_subnet(h)
    # Secours RIPEstat et liste Tor : parametre absent, adresse seule.
    ripe = RIPE.format(ip=IP4)
    routes = {ORIGIN4: (500, {}, b""), ripe: (200, {}, _body("ripestat_overview.json")),
              TOR: (200, {}, _tor_list())}
    _findings, h = _routed(routes, IP4, NO_RANGES)
    assert h.urls == [ORIGIN4, ripe, TOR]
    _check_no_client_subnet(h)


def test_nxdomain_host_gives_nothing() -> None:
    a_url = DNS.format(name="absent.example.org", rtype="A")
    findings, h = _routed({a_url: (200, {}, _body("dns_nxdomain.json"))},
                          "absent.example.org", RANGES)
    assert findings == []
    assert h.urls == [a_url]


# ------------------------------------------------------ plages livrees

@pytest.mark.parametrize("value, expected", [
    # Plage la plus precise ; a egalite, celle qui nomme un service ; la ligne
    # d'un autre operateur glissee dans le fichier (8.8.8.0/25) est ignoree.
    (IP4, ["Alpha Cloud — compute · eu-west · 8.8.8.0/24 · relevé du 2026-11-17"]),
    ("8.8.200.1", ["Alpha Cloud · 8.8.0.0/16 · relevé du 2026-11-17"]),
    ("9.9.9.9", ["Beta CDN · 9.9.9.0/24 · relevé du 2026-10-01"]),
    ("1.0.0.1", None),
])
def test_range_matching_rules(value, expected) -> None:
    h = RoutingHarness({}, RANGES)  # toutes les sources en ligne en echec
    got = []
    try:
        with pytest.raises(TransientError):
            for f in h.module.run(Target(kind="domain", value=value), h.ctx):
                got.append(f)
    finally:
        h.close()
    assert _fields(got).get("cloud_service") == expected


@pytest.mark.parametrize("folder", ["ranges_broken", "ranges_odd/inner", "ranges_absent"])
def test_missing_or_broken_range_data_never_breaks_a_run(folder) -> None:
    # Catalogue illisible ; noms de fichier refuses (« ../ », majuscules, non
    # texte), fichier absent, date de releve absente ou invalide ; dossier absent.
    findings, _h = _routed(_ok_routes(), IP4, FIXTURES / folder)
    assert _fields(findings) == {
        "announced_prefix": ["8.8.8.0/24"],
        "network_operator": ["AS15169 — GOOGLE, US"],
    }


def test_at_most_four_range_findings() -> None:
    findings, _h = _routed(_ok_routes(), IP4, FIXTURES / "ranges_six")
    assert _fields(findings)["cloud_service"] == [
        f"Operateur {i} · 8.8.8.0/24 · relevé du 2026-11-17" for i in range(4)]


# ------------------------------------------------------------- sondes

def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked"]
    assert all(r["status"] == "PASS" for r in results), results


def test_probe_sentinel_never_gets_a_summary() -> None:
    # Meme corps pour toutes les requetes : la liste Tor est donc illisible.
    # Pour la cible de sonde, aucune ligne de synthese n'est ecrite.
    h = ModuleHarness(MODULE_ROOT)
    try:
        h.module.ranges_dir = NO_RANGES
        h.feed_fixture("hit")
        findings = h.run("cosint_probe")
        assert _fields(findings) == {
            "analysed_address": [IP4],
            "announced_prefix": ["8.8.8.0/24"],
            "network_operator": ["AS15169 — GOOGLE, US"],
        }
        h.feed_fixture("miss")
        assert h.run("cosint_probe") == []
    finally:
        h.close()


# ------------------------------------------- robots.txt et liste d'hotes

class RobotsHarness(RoutingHarness):
    """Comme RoutingHarness, mais check.torproject.org interdit tout par robots.txt."""

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt" and request.url.host == "check.torproject.org":
            return httpx.Response(200, text="User-agent: *\nDisallow: /\n")
        return super()._handle(request)


def test_robots_refusal_skips_the_source_and_sends_nothing_to_it() -> None:
    h = RobotsHarness(_ok_routes(), NO_RANGES)
    try:
        findings = list(h.module.run(Target(kind="domain", value=IP4), h.ctx))
        assert h.urls == [ORIGIN4, ASNAME]
    finally:
        h.close()
    fields = _fields(findings)
    assert fields["announced_prefix"] == ["8.8.8.0/24"]
    assert "liste Tor (robots.txt)" in fields["lookup_summary"][0]


def test_redirect_to_a_host_outside_the_list_is_never_followed() -> None:
    routes = _ok_routes()
    routes[TOR] = (302, {"location": "https://mirror.example.org/torbulkexitlist"}, b"")
    routes["https://mirror.example.org/torbulkexitlist"] = (200, {}, _tor_list(IP4))
    findings, h = _routed(routes, IP4, NO_RANGES)
    fields = _fields(findings)
    assert "tor_exit" not in fields
    assert "liste Tor (erreur)" in fields["lookup_summary"][0]
    assert all("example.org" not in u for u in h.urls)
    assert h.egress_hosts == {"dns.google", "check.torproject.org"}


def test_truncated_tor_list_ignores_its_cut_last_line() -> None:
    # Corps coupe au plafond : la derniere ligne (« 8.8.8.8 » ici, qui pourrait
    # etre le debut d'une autre adresse) n'est pas lue.
    head = b"".join(b"198.51.100.%d\n" % (i % 250 + 1) for i in range(40000))
    body = (head[:524288 - 7] + b"8.8.8.8")
    assert len(body) == 524288
    routes = _ok_routes()
    routes[TOR] = (200, {}, body)
    findings, _h = _routed(routes, IP4, NO_RANGES)
    assert "tor_exit" not in _fields(findings)
    assert "lookup_summary" not in _fields(findings)
