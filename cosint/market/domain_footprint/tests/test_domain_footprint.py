"""Tests hors ligne de domain_footprint.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport : aucune requete reseau, aucune resolution DNS. Un harness
routeur sert une reponse par URL (redirection de l'archive incluse). Tous les
corps sont inventes ; aucun n'est la copie d'une page reelle.
"""
from __future__ import annotations

import gzip
import json
import re
from pathlib import Path

import httpx
import pytest

from core.sdk import BlockedByTarget, BlockedReason, Target
from core.sdk.testing import ModuleHarness, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"

D = "example.org"
CT = ("https://api.certspotter.com/v1/issuances"
      "?domain={d}&include_subdomains=true&expand=dns_names")
MS = "https://login.microsoftonline.com/{d}/.well-known/openid-configuration"
HSTS = "https://hstspreload.org/api/v2/status?domain={d}"
WB_RAW = "https://web.archive.org/web/2id_/https://{d}{p}"
WB_DATED = "https://web.archive.org/web/{ts}id_/https://{d}{p}"
WB_VIEW = "https://web.archive.org/web/{ts}/https://{d}{p}"
SEC = "/.well-known/security.txt"
ROB = "/robots.txt"
TS_SEC = "20260930122406"
TS_ROB = "20261012114431"
TENANT = "11111111-2222-4333-8444-555555555555"

CF_HEADERS = {"server": "cloudflare", "cf-mitigated": "challenge"}
JSON_H = {"content-type": "application/json"}
TEXT_H = {"content-type": "text/plain; charset=utf-8"}


def _body(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


def _j(obj) -> bytes:
    return json.dumps(obj).encode("utf-8")


class RoutingHarness(ModuleHarness):
    """Harness qui sert une reponse par URL ; URL inconnue = 404 vide."""

    def __init__(self, module_root: Path, routes: dict, robots: dict | None = None) -> None:
        self.routes = routes
        # hote -> corps du robots.txt servi au moteur (absent = 404 = autorise).
        self.robots = robots or {}
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        # robots.txt de l'hote interroge (controle du moteur), pas la copie
        # archivee demandee par le module (chemin /web/2id_/.../robots.txt).
        if request.url.path == "/robots.txt":
            body = self.robots.get(request.url.host)
            if body is None:
                return httpx.Response(404, text="")
            return httpx.Response(200, headers=TEXT_H, text=body)
        self.requests.append(request)
        self._requests[(request.method, str(request.url))] += 1
        route = self.routes.get(str(request.url), (404, {}, b""))
        if isinstance(route, Exception):
            raise route  # panne reseau simulee
        status, headers, body = route
        return httpx.Response(status, headers=headers, content=body)


def _archive_routes(d: str, path: str, ts: str, body: bytes, headers=None) -> dict:
    dated = WB_DATED.format(ts=ts, d=d, p=path)
    return {
        WB_RAW.format(d=d, p=path): (302, {"location": dated}, b""),
        dated: (200, headers or TEXT_H, body),
    }


def _full_routes(d: str = D) -> dict:
    routes = {
        CT.format(d=d): (200, JSON_H, _body("issuances.json")),
        MS.format(d=d): (200, JSON_H, _body("hit.json")),
        HSTS.format(d=d): (200, JSON_H, _j(
            {"name": d, "status": "preloaded", "bulk": False, "preloadedDomain": d})),
    }
    routes.update(_archive_routes(d, SEC, TS_SEC, _body("security.txt")))
    routes.update(_archive_routes(d, ROB, TS_ROB, _body("robots.txt")))
    return routes


def _routed(routes: dict, value: str = D, clock=None, robots: dict | None = None):
    h = RoutingHarness(MODULE_ROOT, routes, robots)
    try:
        if clock is not None:
            h.module._clock = clock
        return list(h.module.run(Target(kind="domain", value=value), h.ctx)), h
    finally:
        h.close()


def _by_field(findings) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


def _summary(findings) -> str:
    assert findings and findings[-1].field == "lookup_summary"
    return findings[-1].value


def _hosts(h) -> set[str]:
    return {r.url.host for r in h.requests}


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


# ------------------------------------------------------------- cas complet

def test_full_run_exact_findings() -> None:
    findings, h = _routed(_full_routes())
    fields = _by_field(findings)
    view_sec = WB_VIEW.format(ts=TS_SEC, d=D, p=SEC)
    view_rob = WB_VIEW.format(ts=TS_ROB, d=D, p=ROB)
    summary = fields.pop("lookup_summary")
    assert fields == {
        # Certificat le plus recent d'abord, puis ordre alphabetique ; jamais
        # le domaine lui-meme, « www. », un nom d'un autre domaine ou invalide.
        "domain": ["dev.example.org", "mail.example.org", "vpn.example.org"],
        "m365_tenant_id": [TENANT],
        "hsts_preload": ["preloaded"],
        "archived_file": [
            f"security.txt — 2026-09-30 — {view_sec}",
            f"robots.txt — 2026-10-12 — {view_rob}",
        ],
        # Lien https seulement, sans doublon ; http:// et tel: sont ecartes.
        "security_contact_url": ["https://example.org/security/report"],
        "security_contact_mailbox": ["security@example.org"],
    }
    assert len(summary) == 1
    assert findings[-1].field == "lookup_summary"  # rendue en dernier

    conf = {f.field: f.confidence for f in findings}
    assert conf["domain"] == 0.9
    assert conf["m365_tenant_id"] == 0.9
    assert conf["hsts_preload"] == 0.9
    assert conf["archived_file"] == 0.6
    assert conf["security_contact_url"] == 0.6
    assert conf["lookup_summary"] == 0.5

    pii = set(h.module.manifest.pii_classes)
    for f in findings:
        assert f.field in pii
        assert len(f.raw_evidence) == 16
        if f.confidence > 0.5:  # regle D16 du moteur
            assert f.confidence_breakdown
            assert abs(sum(f.confidence_breakdown.values()) - f.confidence) < 1e-9
    by = {f.field: f for f in findings}
    assert by["domain"].site == "api.certspotter.com"
    assert by["domain"].url == CT.format(d=D)
    assert by["m365_tenant_id"].url == MS.format(d=D)
    assert by["hsts_preload"].url == HSTS.format(d=D)
    assert by["security_contact_url"].url == view_sec  # meme groupe que le fichier
    assert by["security_contact_mailbox"].url == view_sec
    assert by["lookup_summary"].url == ""
    assert by["lookup_summary"].site == "domain_footprint"
    assert by["lookup_summary"].rgpd_basis == "metadonnee technique"
    assert by["security_contact_url"].rgpd_basis == "donnee publique volontairement publiee"

    # 7 requetes : 3 API + 2 fichiers archives x (adresse generique + capture datee).
    assert [str(r.url) for r in h.requests] == [
        CT.format(d=D),
        MS.format(d=D),
        HSTS.format(d=D),
        WB_RAW.format(d=D, p=SEC),
        WB_DATED.format(ts=TS_SEC, d=D, p=SEC),
        WB_RAW.format(d=D, p=ROB),
        WB_DATED.format(ts=TS_ROB, d=D, p=ROB),
    ]
    assert all(r.method == "GET" for r in h.requests)
    assert h.retry_attempts == 0


def test_summary_is_dated_and_plain() -> None:
    findings, _ = _routed(_full_routes())
    text = _summary(findings)
    assert re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — ", text)
    assert "5 vérifications" in text
    assert "5 avec résultat" in text
    assert "3 sous-domaines" in text
    assert "ignorées" not in text
    low = text.lower()
    assert "licen" not in low and "cc by" not in low and "http" not in low


def test_target_host_is_never_contacted() -> None:
    findings, h = _routed(_full_routes())
    assert findings
    scope = set(h.module.manifest.scope.domains)
    assert _hosts(h) <= scope
    assert h.egress_hosts <= scope
    assert D not in _hosts(h) and ("www." + D) not in _hosts(h)
    assert D not in scope


def test_target_is_normalised() -> None:
    for value in ("https://WWW.Example.ORG:8443/contact?x=1", "Example.org.",
                  "www.example.org"):
        findings, h = _routed(_full_routes(), value)
        assert _by_field(findings)["m365_tenant_id"] == [TENANT]
        assert str(h.requests[0].url) == CT.format(d=D)


# ------------------------------------------------------------ cibles refusees

@pytest.mark.parametrize("value", [
    "", "   ", "localhost", "192.0.2.10", "[2001:db8::1]", "exa mple.org",
    "example.123", "-bad.example.org", "a" * 300 + ".org", "cosint_probe",
    "exa_mple.org", "https://", "example..org",
])
def test_refused_targets_send_nothing(value: str) -> None:
    h = RoutingHarness(MODULE_ROOT, _full_routes())
    try:
        target = Target(kind="domain", value=value)
        assert h.module.accepts_target(target) is False
        if value.strip() != "cosint_probe":  # la sonde, elle, passe par run()
            assert list(h.module.run(target, h.ctx)) == []
            assert h.requests == []
    finally:
        h.close()


@pytest.mark.parametrize("value", [
    "example.org/@example.net",
    "example.org?next=@example.net",
    "example.org#@example.net",
    "https://example.org/x/@example.net",
    "contact@example.org",
    "https://user@example.org/x",
])
def test_at_sign_outside_the_host_never_changes_the_domain(value: str) -> None:
    # Avant correction, « example.org/@example.net » interrogeait example.net :
    # un autre domaine que celui de la fiche partait vers les quatre services.
    findings, h = _routed(_full_routes(), value)
    assert h.requests and str(h.requests[0].url) == CT.format(d=D)
    for r in h.requests:
        assert "example.net" not in str(r.url)
    assert _by_field(findings)["m365_tenant_id"] == [TENANT]


def test_backslash_target_is_refused(harness) -> None:
    for value in ("example.org\\@example.net", "https:\\\\example.org"):
        target = Target(kind="domain", value=value)
        assert harness.module.accepts_target(target) is False
        assert list(harness.module.run(target, harness.ctx)) == []
    assert harness.requests == []


def test_accepts_plain_domains(harness) -> None:
    for value in ("example.org", "sub.example.org", "https://example.org/x",
                  "xn--caf-dma.example.org"):
        assert harness.module.accepts_target(Target(kind="domain", value=value)) is True


# -------------------------------------------------------------- Cert Spotter

def _names(n: int) -> list[dict]:
    return [{"id": str(i), "dns_names": [f"h{i:03d}.example.org"],
             "not_before": "2026-01-01T00:00:00Z"} for i in range(n)]


def test_subdomains_are_capped_at_40() -> None:
    routes = {CT.format(d=D): (200, JSON_H, _j(_names(57)))}
    findings, _ = _routed(routes)
    fields = _by_field(findings)
    assert len(fields["domain"]) == 40
    assert fields["domain"][0] == "h000.example.org"
    assert "40 sous-domaines (17 autres non affichés)" in _summary(findings)


def test_summary_agrees_in_number_with_one_subdomain_or_one_hidden() -> None:
    # T-0039 (D-E1-9) : « 1 autre non affiché », pas « 1 autres non affichés » ; 1 sous-domaine, au singulier.
    one_hidden = _routed({CT.format(d=D): (200, JSON_H, _j(_names(41)))})[0]
    text = _summary(one_hidden)
    assert "40 sous-domaines (1 autre non affiché)" in text
    assert "autres non affichés" not in text
    alone = _routed({CT.format(d=D): (200, JSON_H, _j(_names(1)))})[0]
    text = _summary(alone)
    assert "1 sous-domaine" in text
    assert "1 sous-domaines" not in text


@pytest.mark.parametrize("status,headers,body", [
    (429, {"retry-after": "3600"}, b"{}"),
    (429, {}, b""),
    (400, JSON_H, b'{"code": "rate_limited", "message": "slow down"}'),
    (403, JSON_H, b'{"code": "rate_limited", "message": "slow down"}'),
])
def test_cert_spotter_quota_is_skipped_and_named(status, headers, body) -> None:
    routes = _full_routes()
    routes[CT.format(d=D)] = (status, headers, body)
    findings, h = _routed(routes)  # aucune exception
    fields = _by_field(findings)
    assert "domain" not in fields
    assert fields["m365_tenant_id"] == [TENANT]  # les autres sources continuent
    assert "Cert Spotter (quota)" in _summary(findings)
    assert h.retry_attempts == 0  # jamais de nouvelle tentative sur un quota


def test_cert_spotter_plan_refusal_is_not_a_block() -> None:
    # 403 court : sans la lecture du code d'erreur, le detecteur y verrait un mur.
    routes = {CT.format(d=D): (403, JSON_H, b'{"code": "not_allowed_by_plan"}')}
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]
    text = _summary(findings)
    assert "bloquée" not in text
    # ... mais ce n'est pas « rien trouve » non plus : le refus est nomme.
    assert "Cert Spotter (refus du service : not_allowed_by_plan)" in text


def test_cert_spotter_api_refusal_is_named_never_silent() -> None:
    # Suffixe public (« co.uk ») : l'API exige un domaine enregistre et repond
    # par une erreur. La synthese ne doit pas laisser croire a une recherche vide.
    routes = _full_routes("co.uk")
    routes[CT.format(d="co.uk")] = (
        400, JSON_H, b'{"code": "invalid_value", "field": "domain", "message": "x"}')
    findings, _ = _routed(routes, "co.uk")
    assert "domain" not in _by_field(findings)
    assert "Cert Spotter (refus du service : invalid_value)" in _summary(findings)
    # Un code farfelu n'est jamais recopie dans la synthese.
    routes[CT.format(d="co.uk")] = (
        400, JSON_H, _j({"code": "<b>https://example.net/x</b> " + "A" * 80}))
    findings, _ = _routed(routes, "co.uk")
    text = _summary(findings)
    assert "Cert Spotter (refus du service : erreur)" in text
    assert "example.net" not in text and "AAAA" not in text


def test_cert_spotter_empty_answer_with_retry_after_is_not_a_quota() -> None:
    # Documentation : une liste vide est rendue avec un en-tete Retry-After.
    routes = {CT.format(d=D): (200, dict(JSON_H, **{"retry-after": "300"}), b"[]")}
    findings, h = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]
    text = _summary(findings)
    assert "quota" not in text and "ignorées" not in text
    assert h.retry_attempts == 0


def test_rate_limit_without_429_is_a_quota_never_a_block() -> None:
    # 503 + Retry-After : le detecteur du moteur y lit une limite de debit.
    busy = (503, {"retry-after": "60"}, b"")
    routes = {
        CT.format(d=D): busy,
        MS.format(d=D): busy,
        HSTS.format(d=D): busy,
        WB_RAW.format(d=D, p=SEC): busy,
        WB_RAW.format(d=D, p=ROB): busy,
    }
    findings, _ = _routed(routes)  # aucune exception : jamais BlockedByTarget
    assert [f.field for f in findings] == ["lookup_summary"]
    text = _summary(findings)
    assert text.count("(quota)") == 5 and "bloquée" not in text
    # Quota chez Cert Spotter + mur partout ailleurs : toujours pas un blocage.
    routes = _all_blocked()
    routes[CT.format(d=D)] = busy
    findings, _ = _routed(routes)
    assert "Cert Spotter (quota)" in _summary(findings)


def test_cert_spotter_empty_list_and_garbage() -> None:
    findings, _ = _routed({CT.format(d=D): (200, JSON_H, b"[]")})
    assert [f.field for f in findings] == ["lookup_summary"]
    assert "ignorées" not in _summary(findings)
    findings, _ = _routed({CT.format(d=D): (200, JSON_H, b"<html>oops")})
    assert "Cert Spotter (réponse illisible)" in _summary(findings)
    findings, _ = _routed({CT.format(d=D): (200, JSON_H, b'{"dns_names": ["a.example.org"]}')})
    assert "domain" not in _by_field(findings)


# ------------------------------------------------------------------ blocage

def _all_blocked() -> dict:
    wall = (403, CF_HEADERS, _body("blocked.html"))
    return {
        CT.format(d=D): wall,
        MS.format(d=D): wall,
        HSTS.format(d=D): wall,
        WB_RAW.format(d=D, p=SEC): wall,
        WB_RAW.format(d=D, p=ROB): wall,
    }


def test_all_sources_blocked_raises() -> None:
    h = RoutingHarness(MODULE_ROOT, _all_blocked())
    try:
        with pytest.raises(BlockedByTarget) as info:
            list(h.module.run(Target(kind="domain", value=D), h.ctx))
        assert info.value.reason == BlockedReason.CLOUDFLARE
        assert len(h.requests) == 5
    finally:
        h.close()


def test_quota_plus_blocks_is_not_a_module_block() -> None:
    routes = _all_blocked()
    routes[CT.format(d=D)] = (429, {}, b"")
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]
    text = _summary(findings)
    assert "Cert Spotter (quota)" in text and "Microsoft 365 (bloquée)" in text


def test_one_blocked_source_keeps_the_others() -> None:
    routes = _full_routes()
    routes[HSTS.format(d=D)] = (403, CF_HEADERS, _body("blocked.html"))
    findings, _ = _routed(routes)
    fields = _by_field(findings)
    assert "hsts_preload" not in fields
    assert len(fields["domain"]) == 3 and len(fields["archived_file"]) == 2
    assert "HSTS preload (bloquée)" in _summary(findings)


def test_server_errors_do_not_end_the_run() -> None:
    routes = _full_routes()
    routes[CT.format(d=D)] = (500, {}, b"boom")
    routes[MS.format(d=D)] = (502, {}, b"")
    findings, _ = _routed(routes)
    fields = _by_field(findings)
    assert fields["hsts_preload"] == ["preloaded"]
    text = _summary(findings)
    assert "Cert Spotter (réponse 500)" in text and "Microsoft 365 (réponse 502)" in text


def test_robots_refusal_is_skipped_and_named() -> None:
    deny = "User-agent: *\nDisallow: /\n"
    findings, h = _routed(_full_routes(), robots={"web.archive.org": deny})
    fields = _by_field(findings)
    assert "archived_file" not in fields and "security_contact_url" not in fields
    assert fields["hsts_preload"] == ["preloaded"]
    text = _summary(findings)
    assert "Wayback security.txt (robots.txt)" in text
    assert "Wayback robots.txt (robots.txt)" in text
    assert "web.archive.org" not in _hosts(h)  # aucune requete envoyee malgre le refus


def test_robots_refusal_everywhere_is_not_a_block() -> None:
    deny = "User-agent: *\nDisallow: /\n"
    hosts = ("api.certspotter.com", "login.microsoftonline.com", "hstspreload.org",
             "web.archive.org")
    findings, h = _routed(_full_routes(), robots={host: deny for host in hosts})
    assert [f.field for f in findings] == ["lookup_summary"]
    assert _summary(findings).count("(robots.txt)") == 5
    assert h.requests == []


def test_network_failure_is_skipped_and_named() -> None:
    routes = _full_routes()
    routes[CT.format(d=D)] = httpx.ConnectError("boom")
    routes[HSTS.format(d=D)] = httpx.ReadTimeout("slow")
    findings, _ = _routed(routes)
    fields = _by_field(findings)
    assert "domain" not in fields and "hsts_preload" not in fields
    assert fields["m365_tenant_id"] == [TENANT] and len(fields["archived_file"]) == 2
    text = _summary(findings)
    assert "Cert Spotter (erreur réseau)" in text and "HSTS preload (erreur réseau)" in text


# ---------------------------------------------------------------- Microsoft

def test_m365_unknown_tenant_gives_nothing() -> None:
    body = _j({"error": "invalid_tenant", "error_description": "Tenant not found."})
    findings, _ = _routed({MS.format(d=D): (400, JSON_H, body)})
    assert [f.field for f in findings] == ["lookup_summary"]
    assert "ignorées" not in _summary(findings)


def test_m365_document_without_guid_gives_nothing() -> None:
    for doc in ({"token_endpoint": "https://login.microsoftonline.com/common/oauth2/token"},
                {"token_endpoint": "https://evil.example.org/" + TENANT + "/oauth2/token"},
                {"token_endpoint": "https://login.microsoftonline.com/"
                                   "00000000-0000-0000-0000-000000000000/oauth2/token"},
                {"token_endpoint": 7}, ["x"]):
        findings, _ = _routed({MS.format(d=D): (200, JSON_H, _j(doc))})
        assert "m365_tenant_id" not in _by_field(findings)


def test_m365_issuer_fallback() -> None:
    doc = {"issuer": f"https://sts.windows.net/{TENANT.upper()}/"}
    findings, _ = _routed({MS.format(d=D): (200, JSON_H, _j(doc))})
    assert _by_field(findings)["m365_tenant_id"] == [TENANT]


def test_off_list_redirect_is_never_followed() -> None:
    routes = _full_routes()
    routes[MS.format(d=D)] = (
        302, {"location": "https://login.partner.example.net/x/openid-configuration"}, b"")
    findings, h = _routed(routes)
    assert "m365_tenant_id" not in _by_field(findings)
    assert "Microsoft 365 (hors périmètre)" in _summary(findings)
    assert "login.partner.example.net" not in _hosts(h)
    assert _by_field(findings)["hsts_preload"] == ["preloaded"]  # la suite continue


# --------------------------------------------------------------------- HSTS

@pytest.mark.parametrize("doc,expected", [
    ({"status": "unknown", "preloadedDomain": ""}, None),
    ({"status": "PENDING"}, "pending"),
    ({"status": "pending-removal"}, "pending-removal"),
    ({"status": "something-new"}, None),
    ({"status": 3}, None),
    ({"status": "preloaded", "preloadedDomain": "other.example.net"}, "preloaded"),
])
def test_hsts_states(doc, expected) -> None:
    findings, _ = _routed({HSTS.format(d=D): (200, JSON_H, _j(doc))})
    assert _by_field(findings).get("hsts_preload") == ([expected] if expected else None)


def test_hsts_parent_domain_is_named() -> None:
    d = "shop.example.org"
    doc = {"status": "preloaded", "preloadedDomain": "example.org"}
    findings, _ = _routed({HSTS.format(d=d): (200, JSON_H, _j(doc))}, d)
    assert _by_field(findings)["hsts_preload"] == ["preloaded (example.org)"]


# ------------------------------------------------------------------ Wayback

def test_archive_404_gives_nothing() -> None:
    routes = {WB_RAW.format(d=D, p=SEC): (404, {"content-type": "text/html"},
                                           b"<html><body>Not archived</body></html>")}
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]


def test_archived_html_page_is_not_a_security_txt() -> None:
    html = b"<!DOCTYPE html><html><body>Contact: https://example.org/x</body></html>"
    routes = _archive_routes(D, SEC, TS_SEC, html)
    routes.update(_archive_routes(D, ROB, TS_ROB, b"<html>User-agent: *</html>"))
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]


def test_archived_text_without_expected_lines_is_dropped() -> None:
    routes = _archive_routes(D, SEC, TS_SEC, b"Expires: 2027-01-01T00:00:00Z\n")
    routes.update(_archive_routes(D, ROB, TS_ROB, b"hello world\n"))
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]


def test_capture_of_another_host_or_path_is_dropped() -> None:
    other = WB_DATED.format(ts=TS_SEC, d="example.net", p=SEC)
    wrong_path = WB_DATED.format(ts=TS_ROB, d=D, p="/index.html")
    routes = {
        WB_RAW.format(d=D, p=SEC): (302, {"location": other}, b""),
        other: (200, TEXT_H, _body("security.txt")),
        WB_RAW.format(d=D, p=ROB): (302, {"location": wrong_path}, b""),
        wrong_path: (200, TEXT_H, _body("robots.txt")),
    }
    findings, _ = _routed(routes)
    assert [f.field for f in findings] == ["lookup_summary"]


def test_capture_on_www_host_is_kept() -> None:
    dated = WB_DATED.format(ts=TS_ROB, d="www." + D, p=ROB).replace("https://www", "http://www")
    routes = {
        WB_RAW.format(d=D, p=ROB): (302, {"location": dated}, b""),
        dated: (200, TEXT_H, _body("robots.txt")),
    }
    findings, _ = _routed(routes)
    view = WB_VIEW.format(ts=TS_ROB, d="www." + D, p=ROB)
    assert _by_field(findings)["archived_file"] == [f"robots.txt — 2026-10-12 — {view}"]


def test_undated_copy_is_dropped_and_memento_header_dates_it() -> None:
    raw = WB_RAW.format(d=D, p=ROB)
    findings, _ = _routed({raw: (200, TEXT_H, _body("robots.txt"))})
    assert "archived_file" not in _by_field(findings)
    headers = dict(TEXT_H, **{"memento-datetime": "Mon, 12 Oct 2026 11:44:31 GMT"})
    findings, _ = _routed({raw: (200, headers, _body("robots.txt"))})
    view = WB_VIEW.format(ts=TS_ROB, d=D, p=ROB)
    assert _by_field(findings)["archived_file"] == [f"robots.txt — 2026-10-12 — {view}"]
    headers["memento-datetime"] = "not a date"
    findings, _ = _routed({raw: (200, headers, _body("robots.txt"))})
    assert "archived_file" not in _by_field(findings)


def test_gzip_bodies_are_read_both_ways() -> None:
    packed = gzip.compress(_body("robots.txt"))
    # 1. En-tete Content-Encoding present : le client du moteur decode.
    routes = _archive_routes(D, ROB, TS_ROB, packed,
                             dict(TEXT_H, **{"content-encoding": "gzip"}))
    findings, _ = _routed(routes)
    assert len(_by_field(findings)["archived_file"]) == 1
    # 2. Corps encore compresse, sans en-tete : le module l'ouvre lui-meme.
    findings, _ = _routed(_archive_routes(D, ROB, TS_ROB, packed))
    assert len(_by_field(findings)["archived_file"]) == 1
    # 3. Faux gzip : rien, sans exception.
    findings, _ = _routed(_archive_routes(D, ROB, TS_ROB, b"\x1f\x8b garbage"))
    assert "archived_file" not in _by_field(findings)


def test_gzip_bomb_is_bounded() -> None:
    packed = gzip.compress(b"User-agent: *\n" + b"A" * (8 * 1024 * 1024))
    findings, _ = _routed(_archive_routes(D, ROB, TS_ROB, packed))
    assert len(_by_field(findings)["archived_file"]) == 1  # lu, borne a 256 Kio


def test_security_txt_contacts_are_filtered_and_capped() -> None:
    lines = [f"Contact: https://example.org/c{i}" for i in range(9)]
    lines += [
        "Contact: tel:+1-201-555-0100",
        "Contact: https://user:pw@example.org/x",
        "Contact: https://example.org/a b",
        "Contact: javascript:alert(1)",
        "Contact: MAILTO:SecOps@Example.org",
        "Contact: not-a-mailbox@",
        "# Contact: https://example.org/comment",
    ]
    routes = _archive_routes(D, SEC, TS_SEC, "\n".join(lines).encode())
    findings, _ = _routed(routes)
    fields = _by_field(findings)
    assert fields["security_contact_url"] == [f"https://example.org/c{i}" for i in range(5)]
    assert fields["security_contact_mailbox"] == ["secops@example.org"]
    for f in findings:
        assert "555" not in f.value and "tel:" not in f.value


def test_no_phone_field_exists(harness) -> None:
    assert not [c for c in harness.module.manifest.pii_classes
                if "phone" in c or c in ("email", "name", "url")]


# ------------------------------------------------------------------- budget

def test_late_sources_are_skipped_and_named() -> None:
    ticks = iter([0.0, 1.0, 2.0, 30.0, 31.0, 32.0, 33.0])
    findings, h = _routed(_full_routes(), clock=lambda: next(ticks))
    fields = _by_field(findings)
    assert len(fields["domain"]) == 3 and fields["m365_tenant_id"] == [TENANT]
    assert "hsts_preload" not in fields and "archived_file" not in fields
    text = _summary(findings)
    assert "2 vérifications" in text
    for label in ("HSTS preload (temps)", "Wayback security.txt (temps)",
                  "Wayback robots.txt (temps)"):
        assert label in text
    assert len(h.requests) == 2


def test_cancel_stops_the_run(harness) -> None:
    from core.sdk import ModuleCancelled
    harness.feed_fixture("hit")
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        harness.run(D)
    assert harness.requests == []


# ---------------------------------------------------------- rien nulle part

def test_nothing_anywhere_gives_only_the_summary() -> None:
    findings, h = _routed({})
    assert [f.field for f in findings] == ["lookup_summary"]
    text = _summary(findings)
    assert "5 vérifications" in text and "0 avec résultat" in text
    assert len(h.requests) == 5


def test_streaming_first_findings_before_later_sources() -> None:
    h = RoutingHarness(MODULE_ROOT, _full_routes())
    try:
        gen = h.module.run(Target(kind="domain", value=D), h.ctx)
        first = next(gen)
        assert first.field == "domain"
        assert len(h.requests) == 1  # les autres sources n'ont pas encore ete interrogees
        gen.close()
    finally:
        h.close()


# ------------------------------------------------------------------- sondes

def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert [r for r in results if r["status"] != "PASS"] == []


def test_probe_value_yields_no_summary(harness) -> None:
    harness.feed_fixture("hit")
    found = harness.run("cosint_probe")
    assert found and "lookup_summary" not in {f.field for f in found}
    harness.feed_fixture("miss")
    assert harness.run("cosint_probe") == []


# ------------------------------------------------------------ hygiene fichiers

def test_manifest_declares_the_notice() -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        m = h.module.manifest
        assert m.opsec_notice is True
        assert sorted(m.scope.domains) == [
            "api.certspotter.com", "hstspreload.org",
            "login.microsoftonline.com", "web.archive.org",
        ]
        assert m.author.name == "COSINT"
        assert "VPN" in m.legal_notice["fr"] and "VPN" in m.legal_notice["en"]
        assert m.license == "MIT"
        notice = {lang: " ".join(text.split()) for lang, text in m.legal_notice.items()}
    # Phrase de l'addendum A.2.3, entiere, dans chaque langue.
    sentences = {
        "fr": ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
               "pour une enquête sensible, activez un VPN avant de lancer."),
        "en": ("Requests leave from your own IP address, which the services contacted can "
               "see; for a sensitive investigation, turn on a VPN first."),
        "pl": ("Zapytania wychodzą z Twojego adresu IP, widocznego dla odpytywanych usług; "
               "przy wrażliwym dochodzeniu najpierw włącz VPN."),
    }
    assert sentences["fr"] in notice["fr"] and sentences["en"] in notice["en"]
    catalog = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    for lang, sentence in sentences.items():
        assert sentence in catalog["notice"][lang]
        assert len(catalog["notice"][lang]) <= 800
    assert catalog["entityTypes"] == []
    raw = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert "email:" not in raw and "https://github.com/k0nrd/COSINT" in raw


def test_every_emitted_field_is_declared_and_only_those() -> None:
    findings, h = _routed(_full_routes())
    assert {f.field for f in findings} == set(h.module.manifest.pii_classes)


def test_no_address_outside_example_org() -> None:
    pattern = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
    for path in MODULE_ROOT.rglob("*"):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for found in pattern.findall(text):
            assert found.lower().endswith("@example.org"), (path.name, found)


def test_module_source_has_no_long_hex_constant() -> None:
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert not re.search(r"[0-9a-fA-F]{32,}", source)  # regle P001 du linter
