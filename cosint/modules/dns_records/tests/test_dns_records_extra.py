"""Tests hors ligne des enregistrements en plus de dns_records 1.1.0.

Repris de l'ancien module du Market « DNS avance » (absorbe en 1.1.0) et
adaptes : les requetes en plus suivent la base (A, AAAA, MX, NS, TXT,
_dmarc), ne partent que sur une cible domaine, et le nom inverse vient des
reponses A de la base.

Le harness de base sert le meme corps a toutes les requetes ; ici un harness
routeur (modele : modules/rdap_domain/tests/test_rdap_domain.py) choisit la
reponse selon (nom, type) de la requete DoH. Par defaut, les requetes de la
base autres que A recoivent une reponse vide (soft_404) : sinon le TXT du
domaine nu lirait aussi les politiques des noms prefixes.
"""
from __future__ import annotations

import inspect
import json
import logging
from pathlib import Path
from typing import Callable, Optional, Union
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from core.sdk import Blocked, Degraded, ModuleCancelled, Target, TransientError
from core.sdk.testing import ModuleHarness, module_harness

MODULE_ROOT = Path(__file__).resolve().parent.parent
AT = chr(0x40)

MANIFEST_PII = {
    "ip_address", "mx_host", "mail_provider", "accepts_mail", "nameserver",
    "spf", "dmarc", "email", "dns_record",
    "soa_serial", "dnssec", "https_record", "mta_sts", "tls_rpt", "bimi", "domain",
}
EXTRA_FIELDS = {"soa_serial", "dnssec", "https_record", "mta_sts", "tls_rpt", "bimi", "domain"}

DOMAIN = "cosint-example.org"
POLICY_PREFIXES = ("_mta-sts.", "_smtp._tls.", "default._bimi.")
FULL_PLAN = [
    (DOMAIN, "A"), (DOMAIN, "AAAA"), (DOMAIN, "MX"), (DOMAIN, "NS"), (DOMAIN, "TXT"),
    (f"_dmarc.{DOMAIN}", "TXT"),
    (DOMAIN, "CAA"), (DOMAIN, "SOA"), (DOMAIN, "DS"), (DOMAIN, "HTTPS"),
    (f"_mta-sts.{DOMAIN}", "TXT"), (f"_smtp._tls.{DOMAIN}", "TXT"),
    (f"default._bimi.{DOMAIN}", "TXT"),
]

# Reponse servie : nom de fixture, ou triplet (statut, en-tetes, corps).
Answer = Union[str, tuple[int, dict[str, str], bytes]]
Chooser = Callable[[str, str], Answer]


class RoutedHarness(ModuleHarness):
    """Harness qui sert une reponse par (nom, type) de la requete DoH."""

    def __init__(self, module_root: Path, chooser: Chooser) -> None:
        self.chooser = chooser
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        self._requests[(request.method, str(request.url))] += 1
        q = parse_qs(urlparse(str(request.url)).query)
        answer = self.chooser(q["name"][0], q["type"][0])
        if isinstance(answer, str):
            self._hits[answer] += 1
            status, headers, body = self._fixture_response(answer)
        else:
            status, headers, body = answer
        return httpx.Response(status, headers=headers, content=body)


def _is_base(name: str, rtype: str) -> bool:
    """Requetes de la base, sauf A (qui donne les adresses du nom inverse)."""
    return rtype in ("AAAA", "MX", "NS") or (
        rtype == "TXT" and not name.startswith(POLICY_PREFIXES))


def route(fixture: str, override: Optional[Callable[[str, str], Optional[Answer]]] = None,
          ) -> Chooser:
    """`fixture` pour A, les requetes en plus et les PTR ; base vide sinon."""
    def choose(name: str, rtype: str) -> Answer:
        if override is not None:
            chosen = override(name, rtype)
            if chosen is not None:
                return chosen
        if _is_base(name, rtype):
            return "soft_404"
        return fixture
    return choose


def doh(answers: list[dict], status: int = 0) -> tuple[int, dict[str, str], bytes]:
    body = json.dumps({"Status": status, "AD": False, "Answer": answers}).encode("utf-8")
    return 200, {"content-type": "application/json"}, body


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


@pytest.fixture
def routed():
    made: list[RoutedHarness] = []

    def make(chooser: Chooser) -> RoutedHarness:
        h = RoutedHarness(MODULE_ROOT, chooser)
        made.append(h)
        return h

    yield make
    for h in made:
        h.close()


def _run(h, value: str, kind: str = "domain"):
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))


def _run_until_error(h, value: str, kind: str = "domain"):
    """Findings rendus avant l'exception, et l'exception elle-meme."""
    got = []
    with pytest.raises(Exception) as exc_info:
        for f in h.module.run(Target(kind=kind, value=value), h.ctx):
            got.append(f)
    return got, exc_info.value


def _queries(h) -> list[tuple[str, str]]:
    out = []
    for r in h.requests:
        q = parse_qs(urlparse(str(r.url)).query)
        out.append((q["name"][0], q["type"][0]))
    return out


def _pairs(findings) -> set[tuple[str, str]]:
    return {(f.field, f.value) for f in findings}


def _base_pairs_github() -> set[tuple[str, str]]:
    """Resultats de la base pour github.com (fixture `hit`)."""
    with module_harness(module_root=MODULE_ROOT) as h:
        h.feed_fixture("hit")
        return _pairs(_run(h, "github.com"))


# ------------------------------------------------------------ manifeste

def test_manifest_admission_rules(harness) -> None:
    mf = harness.module.manifest
    assert set(mf.pii_classes) == MANIFEST_PII
    assert mf.trust_tier.value == "bundled"
    assert mf.author.email is None
    assert mf.author.url is not None
    assert list(mf.scope.domains) == ["dns.google"]
    assert [t.value for t in mf.targets] == ["domain", "email"]
    assert AT not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


# ------------------------------------------------------------ domaine

def test_hit_domain(routed) -> None:
    h = routed(route("extra_hit"))
    findings = _run(h, DOMAIN)
    assert _queries(h) == FULL_PLAN + [("1.1.1.1.in-addr.arpa", "PTR")]
    assert _pairs(findings) == {
        # base (A) : les deux adresses ; seule 1.1.1.1 est publique
        ("ip_address", "198.51.100.7"),
        ("ip_address", "1.1.1.1"),
        ("dns_record",
         "CAA issue: letsencrypt.org, pki.goog; cansignhttpexchanges=yes | issuewild: none"),
        ("nameserver", "ns1.cosint-example.net"),
        ("soa_serial", "2026110901"),
        ("dnssec", "signed"),
        ("https_record", "1 . alpn=h3,h2"),
        ("mta_sts", "v=STSv1; id=20261109T000000"),
        ("tls_rpt", "v=TLSRPTv1; rua: mailto:example.org, https:reports.example.net"),
        ("bimi", "v=BIMI1; l=https://cosint-example.org/logo.svg; a="),
        ("domain", "one.one.one.one"),
    }
    # un seul finding par champ en plus : le module ne multiplie pas les noeuds
    assert len(findings) == 11
    for f in findings:
        assert f.field in h.module.manifest.pii_classes
        assert f.site == "dns.google"
        assert f.url.startswith("https://dns.google/resolve?name=")
        assert f.rgpd_basis == "metadonnee technique"
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
    by_field = {f.field: f for f in findings}
    assert by_field["dns_record"].url == f"https://dns.google/resolve?name={DOMAIN}&type=CAA&edns_client_subnet=0.0.0.0/0"
    assert by_field["tls_rpt"].url == f"https://dns.google/resolve?name=_smtp._tls.{DOMAIN}&type=TXT&edns_client_subnet=0.0.0.0/0"
    assert by_field["domain"].url == "https://dns.google/resolve?name=1.1.1.1.in-addr.arpa&type=PTR&edns_client_subnet=0.0.0.0/0"
    # Sans « EDNS Client Subnet » : les serveurs de noms du domaine cherche ne
    # recoivent aucune partie de l'adresse du poste (toutes les requetes).
    assert h.requests
    for request in h.requests:
        assert request.url.params.get_list("edns_client_subnet") == ["0.0.0.0/0"], str(request.url)
    assert h.egress_hosts == {"dns.google"}
    assert h.retry_attempts == 0


def test_hit_never_returns_a_mailbox(routed) -> None:
    findings = _run(routed(route("extra_hit")), DOMAIN)
    for f in findings:
        assert AT not in f.value
        assert "hostmaster" not in f.value   # contact du SOA
        assert "security" not in f.value     # iodef des CAA
        assert "tlsrpt" not in f.value       # partie locale du rua


def test_ptr_from_a_answers(routed) -> None:
    # A de la base : 1.1.1.1 ; PTR servi par une reponse reelle de dns.google.
    h = routed(route("many_a", lambda n, t: "ptr_hit" if t == "PTR" else None))
    findings = _run(h, DOMAIN)
    assert [q for q in _queries(h) if q[1] in ("A", "PTR")] == [
        (DOMAIN, "A"), ("1.1.1.1.in-addr.arpa", "PTR"), ("8.8.8.8.in-addr.arpa", "PTR"),
    ]
    assert [f.value for f in findings if f.field == "domain"] == ["one.one.one.one"]


def test_ptr_nxdomain_is_not_an_error(routed) -> None:
    h = routed(route("extra_hit", lambda n, t: "ptr_miss" if t == "PTR" else None))
    findings = _run(h, DOMAIN)  # aucune exception
    assert "domain" not in {f.field for f in findings}
    assert {"dns_record", "soa_serial", "mta_sts"} <= {f.field for f in findings}
    assert len(h.requests) == 14


def test_miss_nxdomain_stops_at_first_query(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "nxdomain-cosint-test.example") == []
    assert len(harness.requests) == 1


def test_soft_404_no_answer(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, DOMAIN) == []
    assert _queries(harness) == FULL_PLAN  # aucune adresse : pas de PTR


def test_edge_records_are_filtered(routed) -> None:
    # CAA et HTTPS en forme generique, iodef seul, SOA sans serveur ni serie,
    # TXT qui n'est pas une politique, adresse hors plage publique.
    h = routed(route("edge"))
    findings = _run(h, DOMAIN)
    assert _pairs(findings) == {
        ("ip_address", "198.51.100.7"),   # base : rendue telle quelle
        ("dnssec", "ds_published_unvalidated"),
    }
    [dnssec] = [f for f in findings if f.field == "dnssec"]
    assert dnssec.confidence == pytest.approx(0.8)
    assert _queries(h) == FULL_PLAN  # adresse non publique : pas de PTR


def test_reverse_name_equal_to_domain_is_skipped(routed) -> None:
    findings = _run(routed(route("extra_hit")), "one.one.one.one")
    assert "domain" not in {f.field for f in findings}


def test_soa_primary_already_in_ns_is_not_repeated(routed) -> None:
    ns_answer = doh([{"name": f"{DOMAIN}.", "type": 2, "data": "ns1.cosint-example.net."},
                     {"name": f"{DOMAIN}.", "type": 2, "data": "ns2.cosint-example.net."}])
    soa_answer = doh([{"name": f"{DOMAIN}.", "type": 6,
                       "data": "NS1.cosint-example.net. hostmaster.example.org. "
                               "2026110901 7200 3600 1209600 300"}])

    def override(name: str, rtype: str) -> Optional[Answer]:
        return {"NS": ns_answer, "SOA": soa_answer}.get(rtype)

    findings = _run(routed(route("soft_404", override)), DOMAIN)
    assert [f.value for f in findings if f.field == "nameserver"] == [
        "ns1.cosint-example.net", "ns2.cosint-example.net",
    ]
    assert ("soa_serial", "2026110901") in _pairs(findings)


# ------------------------------------------------------------ erreurs de la base

def test_blocked_on_the_base_stops_everything(harness) -> None:
    harness.feed_fixture("blocked")
    with pytest.raises(Blocked):
        _run(harness, DOMAIN)
    assert harness.retry_attempts == 0
    assert len(harness.requests) == 1


def test_not_found_status_no_findings(harness) -> None:
    harness.feed_fixture("not_found")
    assert _run(harness, DOMAIN) == []
    assert len(harness.requests) == 1  # base : nom refuse, pas d'extras


# ------------------------------------------------------------ erreurs des extras

@pytest.mark.parametrize("failing", ["CAA", "SOA", "DS", "HTTPS"])
def test_servfail_on_an_extra_keeps_base_results_then_degraded(routed, failing: str) -> None:
    base = _base_pairs_github()
    h = routed(lambda name, rtype: "servfail" if rtype == failing else "hit")
    got, exc = _run_until_error(h, "github.com")
    assert isinstance(exc, Degraded)
    assert f"{failing} rcode 2" in str(exc)
    assert _pairs(got) == base             # tous les resultats de la base sont rendus
    assert len(h.requests) == 15           # la lecture continue apres l'echec
    asked = [rtype for _n, rtype in _queries(h)]
    assert asked[:13] == ["A", "AAAA", "MX", "NS", "TXT", "TXT",
                          "CAA", "SOA", "DS", "HTTPS", "TXT", "TXT", "TXT"]


def _side_rcode_logs(caplog) -> list[str]:
    """Lignes « dns_records_side_rcode » du journal du module (httpx, qui
    journalise l'URL en INFO, est ecarte par le nom du logger)."""
    return [r.getMessage() for r in caplog.records
            if r.name == "cosint.test.dns_records" and "dns_records_side_rcode" in r.getMessage()]


def _assert_logs_name_no_target(lines: list[str]) -> None:
    # Le journal dit seulement quelle requete (label) et quel rcode : jamais
    # le domaine cherche, une adresse ou un nom inverse.
    for line in lines:
        assert DOMAIN not in line
        assert "in-addr" not in line and "ip6.arpa" not in line and "dns.google" not in line


def test_servfail_on_the_policies_is_not_a_partial_result(routed, caplog) -> None:
    # Zone mal deleguee sous un nom de politique : courant. Un module lance
    # par defaut ne doit pas dire « resultat partiel » pour si peu.
    caplog.set_level(logging.INFO, logger="cosint.test.dns_records")
    h = routed(route("extra_hit",
                     lambda n, t: "servfail" if n.startswith(POLICY_PREFIXES) else None))
    got = _run(h, DOMAIN)  # aucune exception
    assert {f.field for f in got} == {"ip_address", "dns_record", "nameserver", "soa_serial",
                                      "dnssec", "https_record", "domain"}
    assert len(h.requests) == 14
    lines = _side_rcode_logs(caplog)
    assert len(lines) == 3  # seulement journalise, une ligne par politique
    _assert_logs_name_no_target(lines)


def test_reverse_lookup_servfail_is_not_a_partial_result(routed, caplog) -> None:
    # Zone inverse d'hebergeur mal deleguee : courant, seulement journalise.
    caplog.set_level(logging.INFO, logger="cosint.test.dns_records")
    h = routed(route("extra_hit", lambda n, t: "servfail" if t == "PTR" else None))
    got = _run(h, DOMAIN)  # aucune exception
    assert {f.field for f in got} == {"ip_address", "dns_record", "nameserver", "soa_serial",
                                      "dnssec", "https_record", "mta_sts", "tls_rpt", "bimi"}
    assert len(h.requests) == 14
    lines = _side_rcode_logs(caplog)
    ptr_asked = sum(1 for _n, rtype in _queries(h) if rtype == "PTR")
    assert ptr_asked >= 1 and len(lines) == ptr_asked  # une ligne par PTR en echec
    assert all("PTR" in line for line in lines)
    _assert_logs_name_no_target(lines)


@pytest.mark.parametrize("which", ["policy", "ptr"])
def test_http_error_on_a_policy_or_ptr_is_still_degraded(routed, which: str) -> None:
    # Seul le code d'erreur DNS est tolere en silence ; une panne de la
    # source (HTTP 502) sur ces memes requetes reste signalee.
    def pick(n: str, t: str):
        if which == "policy" and n.startswith("_mta-sts."):
            return "upstream_502"
        if which == "ptr" and t == "PTR":
            return "upstream_502"
        return None
    h = routed(route("extra_hit", pick))
    got, exc = _run_until_error(h, DOMAIN)
    assert isinstance(exc, Degraded)
    assert ("MTA-STS http 502" if which == "policy" else "PTR http 502") in str(exc)
    assert {"ip_address", "nameserver", "soa_serial"} <= {f.field for f in got}


def test_nxdomain_on_mta_sts_is_not_an_error(routed) -> None:
    h = routed(route("extra_hit", lambda n, t: "miss" if n.startswith("_mta-sts.") else None))
    findings = _run(h, DOMAIN)  # aucune exception
    fields = {f.field for f in findings}
    assert "mta_sts" not in fields
    assert {"tls_rpt", "bimi", "domain"} <= fields
    assert len(h.requests) == 14


@pytest.mark.parametrize("refused", ["bad_request", "not_found"])
@pytest.mark.parametrize("rtype", ["CAA", "SOA", "DS", "HTTPS", "TXT", "PTR"])
def test_400_or_404_on_an_extra_keeps_reading(routed, refused: str, rtype: str) -> None:
    def override(name: str, t: str) -> Optional[Answer]:
        if t != rtype:
            return None
        if t == "TXT" and not name.startswith(POLICY_PREFIXES):
            return None  # TXT de la base : pas concerne
        return refused

    h = routed(route("extra_hit", override))
    findings = _run(h, DOMAIN)  # aucune exception : nom refuse, pas un echec
    assert len(h.requests) == 14
    assert "ip_address" in {f.field for f in findings}


@pytest.mark.parametrize(
    ("answer", "message"),
    [("servfail", "DMARC rcode 2"), ("upstream_502", "DMARC http 502"),
     ("malformed", "DMARC json invalide")],
)
def test_dmarc_failure_on_a_domain_keeps_reading_then_degraded(
        routed, answer: str, message: str) -> None:
    # `_dmarc` est un nom prefixe, comme les politiques : son echec n'empeche
    # pas les requetes en plus ; « degrade » a la fin.
    h = routed(route("extra_hit", lambda n, t: answer if n.startswith("_dmarc.") else None))
    got, exc = _run_until_error(h, DOMAIN)
    assert isinstance(exc, Degraded)
    assert message in str(exc)
    assert _queries(h)[:13] == FULL_PLAN
    assert len(h.requests) == 14
    assert {"ip_address", "soa_serial", "dnssec", "https_record", "mta_sts", "tls_rpt",
            "bimi", "domain"} <= {f.field for f in got}


def test_dmarc_failure_on_an_email_is_degraded_as_in_1_0_0(routed) -> None:
    h = routed(route("extra_hit", lambda n, t: "servfail" if n.startswith("_dmarc.") else None))
    _got, exc = _run_until_error(h, "someone" + AT + DOMAIN, kind="email")
    assert isinstance(exc, Degraded)
    assert "rcode 2 (SERVFAIL)" in str(exc)
    assert len(h.requests) == 3


def test_upstream_error_on_an_extra_keeps_reading_then_degraded(routed) -> None:
    h = routed(route("extra_hit", lambda n, t: "upstream_502" if t == "SOA" else None))
    got, exc = _run_until_error(h, DOMAIN)
    assert isinstance(exc, Degraded)
    assert "SOA http 502" in str(exc)
    fields = {f.field for f in got}
    assert "soa_serial" not in fields
    assert {"dns_record", "dnssec", "https_record", "mta_sts", "domain"} <= fields
    assert len(h.requests) == 14


def test_malformed_extra_answer_is_degraded_after_the_rest(routed) -> None:
    h = routed(route("extra_hit", lambda n, t: "malformed" if t == "HTTPS" else None))
    got, exc = _run_until_error(h, DOMAIN)
    assert isinstance(exc, Degraded)
    assert "HTTPS json invalide" in str(exc)
    assert "https_record" not in {f.field for f in got}
    assert len(h.requests) == 14


def test_rate_limit_on_an_extra_stops_after_base_results(routed) -> None:
    base = _base_pairs_github()
    h = routed(lambda name, rtype: "rate_limit" if rtype == "CAA" else "hit")
    got, exc = _run_until_error(h, "github.com")
    assert isinstance(exc, TransientError) and not isinstance(exc, Blocked)
    assert str(exc) == "rate_limit"
    assert exc.retry_after_s == 3.0
    assert _pairs(got) == base
    assert len(h.requests) == 7            # aucun nouvel essai, rien apres le 429
    assert h.fixture_hits("rate_limit") == 1
    assert h.retry_attempts == 0


def test_block_on_an_extra_stops_after_base_results(routed) -> None:
    # Meme hote que la base : une page de blocage arrete tout, comme dans la
    # base ; les resultats deja rendus restent (le moteur les garde).
    base = _base_pairs_github()
    h = routed(lambda name, rtype: "blocked" if rtype == "DS" else "hit")
    got, exc = _run_until_error(h, "github.com")
    assert isinstance(exc, Blocked)
    assert _pairs(got) == base
    assert len(h.requests) == 9


# ------------------------------------------------------------ cibles

@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("https://WWW.Cosint-Example.org/login?x=1", DOMAIN),
        ("cosint-example.org.", DOMAIN),
        ("http://user" + AT + "cosint-example.org:8080/", DOMAIN),
        ("bücher.de", "xn--bcher-kva.de"),
        ("cosint_probe", "cosint_probe"),
    ],
)
def test_normalisation(harness, value: str, expected: str) -> None:
    harness.feed_fixture("soft_404")
    _run(harness, value)
    names = {n for n, _ in _queries(harness)}
    assert names == {
        expected, f"_dmarc.{expected}",
        f"_mta-sts.{expected}", f"_smtp._tls.{expected}", f"default._bimi.{expected}",
    }


@pytest.mark.parametrize(
    "value",
    [
        "",
        "   ",
        "exa mple.com",
        "bad..name",
        "-lead.example",
        "10.0.0.1",                   # privee
        "127.0.0.1",                  # bouclage
        "192.0.2.1",                  # documentation
        "169.254.10.10",              # lien local
        "1.1.1.1",                    # publique : une IP seule n'est pas un domaine
        "::1",
        "fe80::1",
        "2001:4860:4860::8888%eth0",  # zone v6 : jamais dans un nom demande
        "http://192.168.1.1/admin",
        "x" * 3000,
    ],
)
def test_invalid_targets_no_request(harness, value: str) -> None:
    harness.feed_fixture("extra_hit")
    assert _run(harness, value) == []
    assert harness.requests == []


@pytest.mark.parametrize(
    "value",
    ["127.1", "1.1", "2130706433", "0x7f.0.0.1", "example.123", "http://10.1/"],
)
def test_numeric_last_label_no_request(harness, value: str) -> None:
    harness.feed_fixture("extra_hit")
    assert _run(harness, value) == []
    assert harness.requests == []


def test_overlong_side_names_are_skipped(harness) -> None:
    label = "a" * 60
    domain = ".".join([label] * 4)  # 243 caracteres : valide, prefixes trop longs
    harness.feed_fixture("soft_404")
    _run(harness, domain)
    names = [n for n, _ in _queries(harness)]
    assert f"_dmarc.{domain}" in names              # 250 caracteres : passe
    assert f"_mta-sts.{domain}" in names            # 252 caracteres : passe
    assert f"default._bimi.{domain}" not in names   # 257 caracteres : ignore
    assert all(len(n) <= 253 for n in names)


def test_cancel_before_first_request(harness) -> None:
    harness.feed_fixture("soft_404")
    gen = harness.module.run(Target(kind="domain", value=DOMAIN), harness.ctx)
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        list(gen)
    assert harness.requests == []


def test_cancel_between_extra_requests(routed) -> None:
    h = routed(route("extra_hit"))
    gen = h.module.run(Target(kind="domain", value=DOMAIN), h.ctx)
    first = next(f for f in gen if f.field == "dns_record")  # CAA : 7e requete
    assert first.value.startswith("CAA ")
    h.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        list(gen)
    assert len(h.requests) == 7


def test_cancel_between_reverse_lookups(routed) -> None:
    h = routed(route("many_a"))
    gen = h.module.run(Target(kind="domain", value=DOMAIN), h.ctx)
    first = next(f for f in gen if f.field == "domain")  # 1er PTR
    assert first.value == "one.one.one.one"
    h.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        list(gen)
    assert len(h.requests) == 14  # le 2e PTR n'est pas demande


# ------------------------------------------------------------ fonctions pures

def test_summarise_helpers(harness) -> None:
    mod = inspect.getmodule(type(harness.module))
    assert mod is not None
    assert mod.summarise_caa(['0 issue ";"']) == "CAA issue: none"
    assert mod.summarise_caa(['0 iodef "mailto:a' + AT + 'example.org"']) is None
    assert mod.summarise_caa(["garbage"]) is None
    assert mod.summarise_caa(['128 ISSUE "ca.example.net"', '0 issue "ca.example.net"']) == (
        "CAA issue: ca.example.net"
    )
    assert mod.summarise_tls_rpt("v=TLSRPTv1") == "v=TLSRPTv1"
    assert mod.summarise_tls_rpt("v=TLSRPTv1; rua=mailto:x" + AT + "example.org!10m") == (
        "v=TLSRPTv1; rua: mailto:example.org"
    )
    assert mod.summarise_tls_rpt("v=TLSRPTv1; rua=ftp://example.org/x") == "v=TLSRPTv1"
    assert mod.normalise_domain("1.1.1.1") is None
    assert mod.normalise_domain("[2606:4700:4700::1111]") is None
    assert mod.normalise_domain("Example.ORG") == "example.org"
    assert mod.normalise_domain("10.1.2.3") is None


def test_mailbox_inside_a_record_value_is_masked(routed) -> None:
    # Un parametre CAA ou une politique TXT peut porter une boite aux lettres :
    # elle est masquee ; un nom inverse coupe par un saut de ligne est ecarte.
    findings = _run(routed(route("mailbox_params")), DOMAIN)
    assert _pairs(findings) == {
        ("ip_address", "1.1.1.1"),
        ("dns_record",
         "CAA issue: ca.example.net; contactemail=[masked]"
         " | issuewild: ca.example.net; accounturi=[masked]"),
        ("mta_sts", "v=STSv1; id=1; contact=[masked]"),
        ("bimi", "v=BIMI1; l=https://cosint-example.org/logo.svg; x=[masked]"),
        ("domain", "host-b.example.net"),
    }
    for f in findings:
        assert AT not in f.value
        assert "\n" not in f.value
        for local in ("admin", "owner", "postmaster", "brand"):
            assert local not in f.value


def test_mailbox_masked_before_truncation(harness) -> None:
    mod = inspect.getmodule(type(harness.module))
    assert mod is not None
    long_local = "l" * 70
    out = mod.summarise_caa([f'0 issue "ca.example.net; contactemail={long_local}' + AT + 'example.org"'])
    assert out == "CAA issue: ca.example.net; contactemail=[masked]"
    # plafond : six autorites par etiquette, 300 caracteres au total
    many = mod.summarise_caa([f'0 issue "ca{i}.example.net"' for i in range(20)])
    assert many == "CAA issue: " + ", ".join(f"ca{i}.example.net" for i in range(6))
    assert len(mod.summarise_caa([f'0 {t} "{"a" * 79}{i}"'
                                  for t in ("issue", "issuewild", "issuemail", "issuevmc")
                                  for i in range(6)])) <= 300
    # $ acceptait un saut de ligne final dans une etiquette
    assert mod._valid_host("host.example.net") is True
    assert mod._valid_host("host\n.example.net") is False
    assert mod._valid_host("host.example.net\n") is False
    assert mod.summarise_tls_rpt(
        "v=TLSRPTv1; rua=mailto:a" + AT + "b" + AT + "evil\n.example.org") == "v=TLSRPTv1"
    # v4 encapsulee en v6 : jugee comme la v4
    assert mod._public_address("::ffff:1.1.1.1") == "1.1.1.1"
    assert mod._public_address("::ffff:10.0.0.1") is None
    assert mod._public_address("192.0.2.1") is None


def test_https_address_hints_are_not_emitted(routed) -> None:
    raw = (MODULE_ROOT / "fixtures" / "extra_hit.json").read_text(encoding="utf-8")
    assert "ipv4hint=" in raw and "ipv6hint=" in raw  # la fixture porte bien des indications
    [https] = [f for f in _run(routed(route("extra_hit")), DOMAIN) if f.field == "https_record"]
    assert https.value == "1 . alpn=h3,h2"


def test_ptr_limited_to_two_addresses(routed) -> None:
    # Trois adresses publiques distinctes : deux recherches inverses, pas trois.
    h = routed(route("many_a"))
    findings = _run(h, DOMAIN)
    assert _queries(h) == FULL_PLAN + [
        ("1.1.1.1.in-addr.arpa", "PTR"), ("8.8.8.8.in-addr.arpa", "PTR"),
    ]
    assert _pairs(findings) == {
        ("ip_address", "1.1.1.1"), ("ip_address", "8.8.8.8"), ("ip_address", "9.9.9.9"),
        ("domain", "one.one.one.one"),
    }


def test_domain_findings_capped_across_addresses(routed) -> None:
    # Six noms inverses par adresse (doublon de casse compris) : trois findings
    # `domain` au plus, et la deuxieme adresse n'est plus interrogee une fois
    # le plafond atteint.
    h = routed(route("many_a", lambda n, t: "many_ptr" if t == "PTR" else None))
    findings = _run(h, DOMAIN)
    assert [f.value for f in findings if f.field == "domain"] == [
        "host-a.example.net", "host-b.example.net", "host-c.example.net",
    ]
    assert [q for q in _queries(h) if q[1] == "PTR"] == [("1.1.1.1.in-addr.arpa", "PTR")]


def test_extra_fields_only_on_a_domain(routed) -> None:
    h = routed(route("extra_hit"))
    findings = _run(h, "someone" + AT + "example.org", kind="email")
    assert not EXTRA_FIELDS & {f.field for f in findings}
    assert len(h.requests) == 3


@pytest.mark.parametrize("value", ["someone" + AT + DOMAIN, "mailto:someone" + AT + DOMAIN])
def test_email_value_in_a_domain_target_gets_the_base_only(routed, value: str) -> None:
    # Adresse saisie dans une fiche domaine (ou URL mailto:) : la base seule
    # sur son domaine, comme en 1.0.0 ; ni requetes en plus ni nom inverse.
    h = routed(route("extra_hit"))
    findings = _run(h, value)
    assert _queries(h) == FULL_PLAN[:6]
    assert "ip_address" in {f.field for f in findings}
    assert not EXTRA_FIELDS & {f.field for f in findings}
