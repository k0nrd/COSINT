"""Tests hors ligne de email_footprint.

Le harness core.sdk.testing branche le ScopedHttpClient sur un
httpx.MockTransport : aucune requete reseau, aucune resolution DNS. Un harness
routeur sert une reponse par (hote, chemin). Tous les corps sont inventes ;
aucun n'est la copie d'une reponse reelle. Les seules adresses ecrites ici
sont des adresses example.org ; les autres sont assemblees a l'execution
(aucun decorateur non plus : le caractere arobase est controle par un test).
"""
from __future__ import annotations

import hashlib
import itertools
import json
import re
from pathlib import Path

import httpx
import yaml

from core.sdk import BlockedByTarget, Target
from core.sdk.testing import ModuleHarness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
AT = chr(64)

LIB_HOST = "seccdn.libravatar.org"
GH_HOST = "api.github.com"
DNS_HOST = "dns.google"
SCOPE = {LIB_HOST, GH_HOST, DNS_HOST}

GH_SEARCH = GH_HOST + "/search/users"
DNS_RESOLVE = DNS_HOST + "/resolve"

PERSON = "prenom.nom@example.org"
PLAIN = "cosinttest42@example.org"
LOGIN = "cosint-test-login"

CF_HEADERS = {"server": "cloudflare", "cf-mitigated": "challenge"}
JSON_H = {"content-type": "application/json; charset=utf-8"}
PNG_H = {"content-type": "image/png"}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
BLOCKED = (403, CF_HEADERS, b"<title>Just a moment...</title>")

EXISTING_MODULE_FIELDS = {
    # dns_records, disposable_email, gravatar_profile (champs qui lui sont propres).
    "mx_host", "mail_provider", "accepts_mail", "spf", "dmarc", "nameserver",
    "ip_address", "dns_record", "email", "domain", "disposable", "display_name",
    "company", "job_title", "location", "bio", "website",
    # openpgp_key_lookup (keys.openpgp.org).
    "key_url", "created_at",
}


def addr(local: str, domain: str) -> str:
    return local + AT + domain


def _j(obj) -> bytes:
    return json.dumps(obj).encode("utf-8")


def lib_key(address: str) -> str:
    digest = hashlib.sha256(address.lower().encode("utf-8")).hexdigest()
    return f"{LIB_HOST}/avatar/{digest}"


def gh_user_key(login: str = LOGIN) -> str:
    return f"{GH_HOST}/users/{login}"


def search_body(login: str = LOGIN) -> bytes:
    return _j({"total_count": 1, "incomplete_results": False,
               "items": [{"login": login, "id": 1, "type": "User"}]})


def user_body(email, login: str = LOGIN) -> bytes:
    return _j({"login": login, "id": 1, "type": "User", "email": email, "name": None})


def srv_body(domain: str, data: str) -> bytes:
    name = f"_avatars-sec._tcp.{domain}."
    return _j({"Status": 0, "Question": [{"name": name, "type": 33}],
               "Answer": [{"name": name, "type": 33, "TTL": 300, "data": data}]})


NXDOMAIN = _j({"Status": 3, "Question": [{"name": "_avatars-sec._tcp.example.org.", "type": 33}]})
NO_SEARCH_HIT = _j({"total_count": 0, "incomplete_results": False, "items": []})


class RoutingHarness(ModuleHarness):
    """Harness qui sert une reponse par « hote/chemin » ; inconnu = 404 vide."""

    def __init__(self, module_root: Path, routes: dict, robots: dict | None = None) -> None:
        self.routes = routes
        self.robots = robots or {}
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            body = self.robots.get(request.url.host)
            if body is None:
                return httpx.Response(404, text="")
            return httpx.Response(200, headers={"content-type": "text/plain"}, text=body)
        self.requests.append(request)
        route = self.routes.get(f"{request.url.host}{request.url.path}", (404, {}, b""))
        if isinstance(route, Exception):
            raise route  # panne reseau simulee
        status, headers, body = route
        return httpx.Response(status, headers=headers, content=body)


def quiet_routes(address: str) -> dict:
    """Toutes les sources repondent « rien »."""
    return {
        lib_key(address): (404, {}, b""),
        GH_SEARCH: (200, JSON_H, NO_SEARCH_HIT),
        DNS_RESOLVE: (200, JSON_H, NXDOMAIN),
    }


def run(routes: dict, value: str = PLAIN, clock=None, robots: dict | None = None):
    h = RoutingHarness(MODULE_ROOT, routes, robots)
    try:
        if clock is not None:
            h.module._clock = clock
        return list(h.module.run(Target(kind="email", value=value), h.ctx)), h
    finally:
        h.close()


def run_quiet(value: str, **changes):
    address = value.strip().lower()
    routes = quiet_routes(address)
    routes.update(changes)
    return run(routes, value)


def by_field(findings) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for f in findings:
        out.setdefault(f.field, []).append(f.value)
    return out


def summary(findings) -> str:
    assert findings and findings[-1].field == "lookup_summary"
    assert [f.field for f in findings].count("lookup_summary") == 1
    return findings[-1].value


def hosts(h) -> list[str]:
    return [r.url.host for r in h.requests]


def accepts(value) -> bool:
    h = RoutingHarness(MODULE_ROOT, {})
    try:
        return h.module.accepts_target(Target(kind="email", value=value))
    finally:
        h.close()


def manifest() -> dict:
    return yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))


def module_source():
    """Le fichier module.py tel que le registre l'a charge."""
    import inspect
    h = RoutingHarness(MODULE_ROOT, {})
    try:
        return inspect.getmodule(type(h.module))
    finally:
        h.close()


MOD = module_source()
DATA = MOD.load_data()


# -------------------------------------------------------------- Libravatar

def test_libravatar_200_image_gives_avatar_url() -> None:
    findings, h = run_quiet(PLAIN, **{lib_key(PLAIN): (200, PNG_H, PNG)})
    avatars = [f for f in findings if f.field == "avatar_url"]
    assert len(avatars) == 1
    f = avatars[0]
    digest = hashlib.sha256(PLAIN.encode("utf-8")).hexdigest()
    assert f.value == f"https://{LIB_HOST}/avatar/{digest}?d=404"
    assert f.url == f.value and f.site == LIB_HOST
    assert f.confidence == 0.85
    assert f.rgpd_basis == "donnee publique volontairement publiee"
    assert "1 réponse" in summary(findings)
    # Seule l'empreinte part vers Libravatar : jamais l'adresse.
    lib = [r for r in h.requests if r.url.host == LIB_HOST]
    assert len(lib) == 1 and "cosinttest42" not in str(lib[0].url)
    assert lib[0].url.params["d"] == "404"


def test_libravatar_digest_ignores_case_and_spaces() -> None:
    findings, _ = run({lib_key(PLAIN): (200, PNG_H, PNG)},
                      value="  CosintTest42" + AT + "Example.ORG ")
    assert "avatar_url" in by_field(findings)


def test_libravatar_302_is_not_followed_and_gives_nothing() -> None:
    location = "/gravatarproxy/" + "0" * 8 + "?s=80&default=404"
    findings, h = run_quiet(PLAIN, **{
        lib_key(PLAIN): (302, {"location": location}, b""),
        LIB_HOST + "/gravatarproxy/" + "0" * 8: (200, PNG_H, PNG),
    })
    assert "avatar_url" not in by_field(findings)
    assert hosts(h).count(LIB_HOST) == 1
    assert not any("gravatar" in str(r.url) for r in h.requests)
    # Un 302 est une reponse normale (« pas chez Libravatar »), pas une source ignoree.
    assert "ignorée" not in summary(findings)


def test_libravatar_404_gives_nothing() -> None:
    findings, h = run_quiet(PLAIN)
    assert "avatar_url" not in by_field(findings)
    assert hosts(h).count(LIB_HOST) == 1
    assert "0 réponse" in summary(findings)


def test_libravatar_200_that_is_not_an_image_is_unreadable() -> None:
    findings, _ = run_quiet(PLAIN, **{
        lib_key(PLAIN): (200, {"content-type": "text/html"}, b"<html>erreur</html>")})
    assert "avatar_url" not in by_field(findings)
    assert "réponse illisible Libravatar" in summary(findings)


# ------------------------------------------------------------------ GitHub

def test_github_search_hit_with_matching_email_gives_two_findings() -> None:
    findings, h = run_quiet(PLAIN, **{
        GH_SEARCH: (200, JSON_H, search_body()),
        gh_user_key(): (200, JSON_H, user_body("CosintTest42" + AT + "example.org")),
    })
    gh = [f for f in findings if f.site == "github.com"]
    assert [(f.field, f.value) for f in gh] == [
        ("profile_url", f"https://github.com/{LOGIN}"),
        ("username", LOGIN),
    ]
    assert all(f.url == f"https://github.com/{LOGIN}" and f.confidence == 0.9 for f in gh)
    sent = [r for r in h.requests if r.url.host == GH_HOST]
    assert [r.url.path for r in sent] == ["/search/users", f"/users/{LOGIN}"]
    assert sent[0].url.params["q"] == PLAIN + " in:email"
    assert sent[0].url.params["per_page"] == "3"
    assert "non confirmé" not in summary(findings)


def test_github_search_sends_a_plus_tag_literally() -> None:
    tagged = "cosinttest42+liste@example.org"
    _, h = run_quiet(tagged)
    sent = [r for r in h.requests if r.url.host == GH_HOST]
    assert sent[0].url.params["q"] == tagged + " in:email"


def test_idn_domain_is_sent_in_punycode() -> None:
    typed = addr("jose", "ex" + chr(0xE4) + "mple.org")
    _, h = run_quiet(typed)
    sent = [r for r in h.requests if r.url.host == GH_HOST]
    assert sent[0].url.params["q"] == addr("jose", "xn--exmple-cua.org") + " in:email"
    dns = [r for r in h.requests if r.url.host == DNS_HOST]
    assert dns[0].url.params["name"] == "_avatars-sec._tcp.xn--exmple-cua.org"


def test_github_never_uses_the_commit_search() -> None:
    _, h = run_quiet(PLAIN, **{
        GH_SEARCH: (200, JSON_H, search_body()),
        gh_user_key(): (200, JSON_H, user_body(PLAIN)),
    })
    for r in h.requests:
        assert "commits" not in str(r.url) and "author-email" not in str(r.url)
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert "search/commits" not in source and "author-email" not in source


def test_github_hidden_email_gives_nothing_and_says_not_confirmed() -> None:
    for shown in (None, "", "autre@example.org", 42):
        findings, h = run_quiet(PLAIN, **{
            GH_SEARCH: (200, JSON_H, search_body()),
            gh_user_key(): (200, JSON_H, user_body(shown)),
        })
        fields = by_field(findings)
        assert "profile_url" not in fields and "username" not in fields, shown
        assert "GitHub : non confirmé, non affiché" in summary(findings)
        assert hosts(h).count(GH_HOST) == 2


def test_github_confirmation_of_another_login_is_refused() -> None:
    findings, _ = run_quiet(PLAIN, **{
        GH_SEARCH: (200, JSON_H, search_body()),
        gh_user_key(): (200, JSON_H, user_body(PLAIN, login="quelquun-dautre")),
    })
    assert "profile_url" not in by_field(findings)
    assert "non confirmé, non affiché" in summary(findings)


def test_github_quota_on_search_is_named_and_run_continues() -> None:
    quota_h = {"x-ratelimit-remaining": "0", "x-ratelimit-resource": "search", **JSON_H}
    for status in (403, 429):
        findings, h = run_quiet(PLAIN, **{
            GH_SEARCH: (status, quota_h, _j({"message": "API rate limit exceeded"})),
            DNS_RESOLVE: (200, JSON_H, srv_body("example.org", "0 0 443 avatars.example.org.")),
        })
        text = summary(findings)
        assert "1 ignorée (quota GitHub)" in text
        assert "3 sources interrogées" in text
        # La recherche continue : la source suivante (DNS) a bien ete interrogee.
        assert by_field(findings)["avatar_server"] == ["avatars.example.org:443"]
        assert hosts(h).count(GH_HOST) == 1


def test_github_secondary_rate_limit_is_a_quota_never_a_block() -> None:
    # Limite secondaire : 403 sans compteur a zero, reconnue a Retry-After ou
    # au message JSON. Meme quand tout le reste est bloque, ce n'est pas
    # « toutes les sources bloquees ».
    message = _j({"message": "You have exceeded a secondary rate limit."})
    for headers, body in (({"retry-after": "60", **JSON_H}, b"{}"), (JSON_H, message)):
        findings, h = run({lib_key(PLAIN): BLOCKED,
                           GH_SEARCH: (403, headers, body), DNS_RESOLVE: BLOCKED})
        text = summary(findings)
        assert "quota GitHub" in text and "bloquée GitHub" not in text
        assert hosts(h).count(GH_HOST) == 1
    # Un 403 sans aucun signe de quota reste un blocage.
    findings, _ = run_quiet(PLAIN, **{GH_SEARCH: (403, JSON_H, _j({"message": "Forbidden"}))})
    assert "bloquée GitHub" in summary(findings)


def test_github_quota_on_confirmation_shows_nothing() -> None:
    quota_h = {"x-ratelimit-remaining": "0", "x-ratelimit-resource": "core", **JSON_H}
    findings, h = run_quiet(PLAIN, **{
        GH_SEARCH: (200, JSON_H, search_body()),
        gh_user_key(): (403, quota_h, _j({"message": "API rate limit exceeded"})),
    })
    assert "profile_url" not in by_field(findings)
    assert "GitHub : non confirmé, non affiché (quota)" in summary(findings)
    assert hosts(h).count(GH_HOST) == 2


def test_github_never_more_than_two_requests() -> None:
    many = _j({"total_count": 3, "items": [{"login": f"compte-{i}"} for i in range(3)]})
    findings, h = run_quiet(PLAIN, **{GH_SEARCH: (200, JSON_H, many)})
    sent = [r.url.path for r in h.requests if r.url.host == GH_HOST]
    assert sent == ["/search/users", "/users/compte-0"]
    assert "profile_url" not in by_field(findings)


def test_github_invalid_login_is_never_requested() -> None:
    for login in ("../rate_limit", "a/b", "", "x" * 40, 7, None):
        _, h = run_quiet(PLAIN, **{
            GH_SEARCH: (200, JSON_H, _j({"items": [{"login": login}]}))})
        assert hosts(h).count(GH_HOST) == 1, login


# --------------------------------------------------------------------- DNS

def test_srv_record_gives_avatar_server_and_the_server_is_never_contacted() -> None:
    findings, h = run_quiet(PLAIN, **{
        DNS_RESOLVE: (200, JSON_H, srv_body("example.org", "0 0 443 avatars.example.org.")),
    })
    servers = [f for f in findings if f.field == "avatar_server"]
    assert [f.value for f in servers] == ["avatars.example.org:443"]
    assert servers[0].rgpd_basis == "metadonnee technique" and servers[0].confidence == 0.9
    dns = [r for r in h.requests if r.url.host == DNS_HOST]
    assert len(dns) == 1
    assert dns[0].url.params["name"] == "_avatars-sec._tcp.example.org"
    assert dns[0].url.params["type"] == "SRV"
    # Le domaine seul part vers le resolveur : jamais la partie locale.
    assert "cosinttest42" not in str(dns[0].url)
    assert set(hosts(h)) <= SCOPE
    # Sans « EDNS Client Subnet » : les serveurs de noms du domaine cherche
    # (souvent ceux de la personne visee) ne recoivent aucune partie de
    # l'adresse du poste ; ils ne voient que les resolveurs de Google.
    assert dns[0].url.params.get_list("edns_client_subnet") == ["0.0.0.0/0"]
    assert str(dns[0].url).endswith("&type=SRV&edns_client_subnet=0.0.0.0/0")
    # Le resultat cite la meme adresse que celle demandee.
    assert servers[0].url == str(dns[0].url)


def test_srv_null_target_nxdomain_and_garbage_give_nothing() -> None:
    for body in (srv_body("example.org", "0 0 0 ."), NXDOMAIN,
                 srv_body("example.org", "pas un enregistrement"),
                 srv_body("example.org", "0 0 99999 avatars.example.org."),
                 _j({"Status": 0})):
        findings, _ = run_quiet(PLAIN, **{DNS_RESOLVE: (200, JSON_H, body)})
        assert "avatar_server" not in by_field(findings)
        assert "ignorée" not in summary(findings)


def test_dns_server_failure_is_skipped_and_named() -> None:
    findings, _ = run_quiet(PLAIN, **{DNS_RESOLVE: (200, JSON_H, _j({"Status": 2}))})
    assert "réponse DNS en erreur dns.google" in summary(findings)


# -------------------------------------------------------------- hors ligne

def offline(value: str) -> dict[str, list[str]]:
    findings, _ = run_quiet(value)
    fields = by_field(findings)
    fields.pop("lookup_summary")
    return fields


def test_offline_webmail() -> None:
    fields = offline(addr("cosinttest42", "gmail.com"))
    assert fields == {
        "email_provider_class": ["webmail grand public"],
        "possible_username": ["cosinttest42"],
    }


def test_offline_company_domain_is_a_low_confidence_default() -> None:
    findings, _ = run_quiet(PLAIN)
    cls = [f for f in findings if f.field == "email_provider_class"]
    assert [f.value for f in cls] == ["domaine d’entreprise ou personnel"]
    assert cls[0].confidence == 0.5
    assert cls[0].url == "" and cls[0].rgpd_basis == "metadonnee technique"
    assert by_field(findings)["possible_username"] == ["cosinttest42"]


def test_offline_alias_service() -> None:
    for domain, service in (("privaterelay.appleid.com", "Apple"),
                            ("quelquun.anonaddy.com", "addy.io"),
                            ("users.noreply.github.com", "GitHub")):
        fields = offline(addr("abcde12345", domain))
        assert fields["email_provider_class"] == ["service d’alias ou de relais"]
        assert len(fields["alias_service"]) == 1
        value = fields["alias_service"][0]
        assert value.startswith(service)
        assert value.endswith("adresse de transfert, pas la boîte de la personne")
        assert "possible_username" not in fields


def test_offline_role_address_has_no_possible_username() -> None:
    for local in ("postmaster", "contact", "no-reply", "support+ticket42"):
        fields = offline(addr(local, "example.org"))
        assert fields["role_address"] == [local.split("+")[0]]
        assert "possible_username" not in fields


def test_offline_canonical_address_only_for_documented_providers() -> None:
    fields = offline(addr("co.sint.test+lettre", "gmail.com"))
    assert fields["canonical_address"] == [addr("cosinttest", "gmail.com")]
    # Deja canonique : rien a dire.
    assert "canonical_address" not in offline(addr("cosinttest", "gmail.com"))
    # Fournisseur sans regle documentee : jamais devine.
    assert "canonical_address" not in offline("co.sint.test+lettre@example.org")
    assert "canonical_address" not in offline(addr("co.sint.test+lettre", "outlook.com"))


def test_offline_education_domains() -> None:
    for domain in ("univ.example.edu", "dept.example.ac.uk", "example.edu.au"):
        assert MOD.classify_domain(domain, DATA)[0] == "enseignement"
    for domain in ("example.org", "education.example.org", "ac.example.org"):
        assert MOD.classify_domain(domain, DATA)[0] != "enseignement"


def test_first_last_on_a_non_webmail_domain_yields_no_possible_username() -> None:
    for value in (PERSON, "prenom-nom@example.org", "prenom_nom@example.org",
                  "jean.de.la.fontaine@example.org", "prenom.nom+liste@example.org"):
        assert "possible_username" not in offline(value), value
    # Sur un webmail, la meme forme reste un pseudo possible (regle de la specification).
    assert offline(addr("prenom.nom", "gmail.com"))["possible_username"] == ["prenom.nom"]


def test_possible_username_bounds_and_shape() -> None:
    assert "possible_username" not in offline("abcd@example.org")          # 4 caracteres
    assert "possible_username" not in offline("a" * 31 + "@example.org")   # 31 caracteres
    assert "possible_username" not in offline("drole!nom@example.org")     # hors forme
    assert offline("cosinttest42+tri@example.org")["possible_username"] == ["cosinttest42"]
    findings, _ = run_quiet(PLAIN)
    guess = [f for f in findings if f.field == "possible_username"][0]
    assert guess.confidence == 0.3
    assert dict(guess.confidence_breakdown) == {"derived_from_local_part": 0.3}
    # Simple detail : aucune fiche « pseudo », aucune requete pour ce pseudo.
    assert "username" not in by_field(findings)


# ------------------------------------------------------------------ cibles

def test_accepts_target_rules_and_zero_request() -> None:
    refused = [
        "", "   ", "pas-une-adresse", "example.org", "cosint_probe",
        "a" + AT + "b" + AT + "example.org",
        "prenom nom@example.org", "prenom.nom" + AT + "exam ple.org",
        "x" * 243 + "@example.org",                 # 255 caracteres
        "a" * 65 + "@example.org",                  # partie locale trop longue
        "@example.org", "prenom.nom" + AT, ".prenom@example.org",
        "prenom..nom@example.org", "prenom.@example.org",
        "prenom.nom" + AT + "localhost", "prenom.nom" + AT + "192.0.2.10",
        "prenom.nom" + AT + "[192.0.2.10]", '"prenom nom"@example.org',
        "prenom.nom@example.org/chemin", "prenom.nom" + AT + "-example.org",
    ]
    for value in refused:
        assert accepts(value) is False, value
        findings, h = run({}, value=value)
        if value.strip() != "cosint_probe":
            assert findings == [] and h.requests == [], value
    assert len("x" * 243 + "@example.org") == 255
    for value in (PERSON, "  Prenom.Nom@Example.ORG ", "mailto:prenom.nom@example.org",
                  "x" * 64 + AT + "example.org", "a+b@example.org"):
        assert accepts(value) is True, value
    assert accepts(None) is False and accepts(42) is False


# --------------------------------------------------- pannes, blocages, temps

def test_every_source_failing_never_raises_and_summary_lists_them() -> None:
    findings, h = run({
        lib_key(PLAIN): (500, {}, b""),
        GH_SEARCH: (502, JSON_H, b"{}"),
        DNS_RESOLVE: (500, {}, b""),
    })
    text = summary(findings)
    assert "3 sources interrogées · 0 réponse · 3 ignorées" in text
    for part in ("réponse 500 Libravatar", "réponse 502 GitHub",
                 "réponse 500 dns.google"):
        assert part in text
    assert len(h.requests) == 3


def test_mixed_failures_are_not_a_block() -> None:
    findings, _ = run({
        lib_key(PLAIN): BLOCKED,
        GH_SEARCH: httpx.ConnectError("panne simulee"),
        DNS_RESOLVE: (429, {"retry-after": "30"}, b""),
    })
    text = summary(findings)
    assert "bloquée Libravatar" in text and "quota dns.google" in text
    assert "erreur réseau GitHub" in text
    assert "email_provider_class" in by_field(findings)
    findings, _ = run({
        lib_key(PLAIN): (429, {"retry-after": "30"}, b""),
        DNS_RESOLVE: (200, JSON_H, b"pas du json"),
    })
    text = summary(findings)
    assert "quota Libravatar" in text and "réponse illisible dns.google" in text


def test_rate_limited_everywhere_is_a_quota_not_a_block() -> None:
    limited = (429, {"retry-after": "60"}, b"")
    findings, _ = run({lib_key(PLAIN): limited,
                       GH_SEARCH: limited, DNS_RESOLVE: limited})
    assert "3 ignorées" in summary(findings)


def test_all_sources_blocked_raises_after_offline_findings() -> None:
    h = RoutingHarness(MODULE_ROOT, {
        lib_key(PLAIN): BLOCKED, GH_SEARCH: BLOCKED, DNS_RESOLVE: BLOCKED})
    got = []
    raised = None
    try:
        try:
            for f in h.module.run(Target(kind="email", value=PLAIN), h.ctx):
                got.append(f)
        except BlockedByTarget as exc:
            raised = exc
    finally:
        h.close()
    assert raised is not None
    assert PLAIN not in str(raised) and "cosinttest42" not in str(raised)
    fields = [f.field for f in got]
    assert "email_provider_class" in fields and "possible_username" in fields
    assert "lookup_summary" not in fields
    assert len(h.requests) == 3


def test_robots_refusal_skips_one_source_only() -> None:
    routes = quiet_routes(PLAIN)
    routes[lib_key(PLAIN)] = (200, PNG_H, PNG)
    routes[GH_SEARCH] = (200, JSON_H, search_body())
    routes[gh_user_key()] = (200, JSON_H, user_body(PLAIN))
    findings, h = run(routes, robots={LIB_HOST: "User-agent: *\nDisallow: /\n"})
    assert LIB_HOST not in hosts(h)
    assert "avatar_url" not in by_field(findings)
    assert "profile_url" in by_field(findings)
    assert "robots.txt Libravatar" in summary(findings)


def test_no_new_source_after_the_time_budget() -> None:
    # Depart 0 s ; Libravatar et GitHub a 0 s ; ensuite l'horloge dit 100 s.
    ticks = itertools.chain([0.0, 0.0, 0.0], itertools.repeat(100.0))
    findings, h = run(quiet_routes(PLAIN), clock=lambda: next(ticks))
    assert hosts(h) == [LIB_HOST, GH_HOST]
    text = summary(findings)
    assert "2 sources interrogées" in text
    assert "temps dns.google" in text and "temps GitHub" not in text


def test_no_confirmation_call_after_the_time_budget() -> None:
    # Depart, B, E a 0 s ; l'appel de confirmation serait lance a 100 s.
    ticks = itertools.chain([0.0, 0.0, 0.0], itertools.repeat(100.0))
    routes = quiet_routes(PLAIN)
    routes[GH_SEARCH] = (200, JSON_H, search_body())
    routes[gh_user_key()] = (200, JSON_H, user_body(PLAIN))
    findings, h = run(routes, clock=lambda: next(ticks))
    assert hosts(h).count(GH_HOST) == 1
    assert "profile_url" not in by_field(findings)
    assert "non confirmé, non affiché (temps)" in summary(findings)


def test_cancel_stops_before_any_request() -> None:
    from core.sdk import ModuleCancelled
    h = RoutingHarness(MODULE_ROOT, quiet_routes(PLAIN))
    try:
        h.ctx.cancel_token.set()
        try:
            list(h.module.run(Target(kind="email", value=PLAIN), h.ctx))
            cancelled = False
        except ModuleCancelled:
            cancelled = True
    finally:
        h.close()
    assert cancelled and h.requests == []


# ---------------------------------------------------- perimetre et plafonds

def full_routes() -> dict:
    return {
        lib_key(PLAIN): (200, PNG_H, PNG),
        GH_SEARCH: (200, JSON_H, search_body()),
        gh_user_key(): (200, JSON_H, user_body(PLAIN)),
        DNS_RESOLVE: (200, JSON_H, srv_body("example.org", "0 0 443 avatars.example.org.")),
    }


def test_full_run_order_scope_and_request_ceiling() -> None:
    findings, h = run(full_routes())
    assert [f.field for f in findings] == [
        "email_provider_class", "possible_username",
        "avatar_url",
        "profile_url", "username",
        "avatar_server",
        "lookup_summary",
    ]
    # Ordre des sources : B, E (deux appels), C. Quatre requetes, pas une de plus.
    assert hosts(h) == [LIB_HOST, GH_HOST, GH_HOST, DNS_HOST]
    assert set(hosts(h)) <= SCOPE == set(manifest()["scope"]["domains"])
    assert all(r.method == "GET" for r in h.requests)
    for r in h.requests:
        assert "cookie" not in r.headers and "authorization" not in r.headers
        assert r.headers["user-agent"].lower().startswith("cosint/")
    text = summary(findings)
    assert re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — ", text)
    assert "3 sources interrogées · 3 réponses" in text and "ignorée" not in text
    last = findings[-1]
    assert last.url == "" and last.site == "email_footprint" and last.confidence == 0.5
    assert last.rgpd_basis == "metadonnee technique"


def test_summary_wording_for_a_quiet_address() -> None:
    findings, h = run_quiet(PLAIN)
    assert re.search(r" — 3 sources interrogées · 0 réponse$", summary(findings))
    assert len(h.requests) == 3


def test_redirects_are_never_followed_on_any_source() -> None:
    away = {"location": "https://example.org/ailleurs"}
    findings, h = run({lib_key(PLAIN): (302, away, b""),
                       GH_SEARCH: (302, away, b""), DNS_RESOLVE: (307, away, b"")})
    assert set(hosts(h)) <= SCOPE and len(h.requests) == 3
    text = summary(findings)
    assert "réponse 302 GitHub" in text and "réponse 307 dns.google" in text


def test_every_finding_obeys_the_engine_rules() -> None:
    declared = set(manifest()["pii_classes"])
    emitted: set[str] = set()
    cases = [
        (full_routes(), PLAIN),
        (quiet_routes(addr("co.sint.test+x", "gmail.com")), addr("co.sint.test+x", "gmail.com")),
        (quiet_routes(addr("contact", "duck.com")), addr("contact", "duck.com")),
    ]
    for routes, value in cases:
        findings, _ = run(routes, value=value)
        for f in findings:
            emitted.add(f.field)
            assert f.field in declared, f.field
            assert f.field not in EXISTING_MODULE_FIELDS, f.field
            assert "gravatar" not in f.value.lower() and "gravatar" not in f.url.lower()
            total = sum(f.confidence_breakdown.values())
            if f.confidence > 0.5:
                assert f.confidence_breakdown, f.field
            if f.confidence_breakdown:
                assert abs(total - f.confidence) < 1e-9 and total <= 1.0, f.field
            assert len(f.value) <= 600
    # Chaque champ declare est reellement produit par au moins un cas.
    assert emitted == declared
    assert len(declared) <= 32


# ------------------------------------------------------------------- sonde

def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [(r["fixture"], r["status"]) for r in results] == [
        ("hit", "PASS"), ("miss", "PASS"), ("blocked", "PASS")]


def test_probe_sentinel_skips_offline_analysis_dns_and_summary() -> None:
    h = ModuleHarness(MODULE_ROOT)
    try:
        h.feed_fixture("hit")
        found = h.run("cosint_probe")
        asked = {r.url.host for r in h.requests}
    finally:
        h.close()
    assert [f.field for f in found] == ["avatar_url"]
    assert DNS_HOST not in asked and asked <= SCOPE
    assert len(h.requests) <= 2
    h = ModuleHarness(MODULE_ROOT)
    try:
        h.feed_fixture("miss")
        assert h.run("cosint_probe") == []
    finally:
        h.close()


# -------------------------------------------------------- fichiers du module

def shipped_files() -> list[Path]:
    return [p for p in sorted(MODULE_ROOT.rglob("*"))
            if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc"]


def test_no_at_sign_in_any_file_except_example_org_addresses_in_tests() -> None:
    allowed = re.compile(re.escape(AT) + r"example\.org\b", re.IGNORECASE)
    for path in shipped_files():
        text = path.read_text(encoding="utf-8", errors="replace")
        if "tests" in path.relative_to(MODULE_ROOT).parts:
            text = allowed.sub("", text)
        assert AT not in text, path.name


def test_no_long_hex_constant_in_module_source() -> None:
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert not re.search(r"[0-9a-fA-F]{32,}", source)


def test_module_source_uses_no_intrusive_technique() -> None:
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8").lower()
    for word in (".post(", "smtplib", "socket", "rcpt", "password", "signup",
                 "getuserrealm", "headers=", "cookies=", "gravatar.com",
                 "api.gravatar", "vks/v1", "robots_override"):
        assert word not in source, word


def test_data_files_are_well_formed() -> None:
    assert len(DATA.webmail) >= 60
    assert "gmail.com" in DATA.webmail and "example.org" not in DATA.webmail
    assert DATA.alias and not set(DATA.alias) & DATA.webmail
    assert {"postmaster", "abuse", "contact", "noreply"} <= DATA.roles
    for name in ("webmail_domains.txt", "alias_domains.txt", "role_local_parts.txt"):
        lines = [ln.strip() for ln in
                 (MODULE_ROOT / "data" / name).read_text(encoding="utf-8").splitlines()]
        values = [ln for ln in lines if ln and not ln.startswith("#")]
        assert len(values) == len(set(values)), name
        assert all(v == v.lower() or ";" in v for v in values), name
    # Chaque ligne utile est acceptee par le chargeur (aucune ligne ignoree en silence).
    count = lambda n: len([ln for ln in (MODULE_ROOT / "data" / n).read_text(
        encoding="utf-8").splitlines() if ln.strip() and not ln.strip().startswith("#")])
    assert count("webmail_domains.txt") == len(DATA.webmail)
    assert count("alias_domains.txt") == len(DATA.alias)
    assert count("role_local_parts.txt") == len(DATA.roles)


def test_canonical_rules_all_carry_a_provider_documentation_url() -> None:
    doc = json.loads((MODULE_ROOT / "data" / "canonical_rules.json").read_text(encoding="utf-8"))
    assert doc["providers"]
    for provider in doc["providers"]:
        assert provider["domains"] and provider["rules"]
        for rule in provider["rules"]:
            assert rule["kind"] in ("ignore_dots", "plus_tag")
            assert rule["doc_url"].startswith("https://")
    assert "gmail.com" in DATA.canonical


def test_rule_without_documentation_url_is_not_applied() -> None:
    rules = MOD.canonical_rules({"providers": [
        {"provider": "Invente", "domains": ["example.org"],
         "rules": [{"kind": "plus_tag"}, {"kind": "ignore_dots", "doc_url": "ftp://x"},
                   {"kind": "inconnue", "doc_url": "https://example.org/doc"}]},
    ]})
    assert rules == {}
    data = MOD.FootprintData(frozenset(), {}, frozenset(), rules)
    assert MOD.canonical_address("a.b+c", "example.org", data) == ""
    documented = MOD.canonical_rules({"providers": [
        {"domains": ["example.org"],
         "rules": [{"kind": "plus_tag", "doc_url": "https://example.org/doc"}]}]})
    data = MOD.FootprintData(frozenset(), {}, frozenset(), documented)
    assert MOD.canonical_address("a.b+c", "example.org", data) == "a.b" + AT + "example.org"
    for junk in (None, [], {"providers": "x"}, {"providers": [1, {"rules": 3}]}):
        assert MOD.canonical_rules(junk) == {}


def test_manifest_matches_the_specification() -> None:
    m = manifest()
    assert m["slug"] == "email_footprint" and m["trust_tier"] == "bundled"
    assert m["kind"] == "email" and m["targets"] == ["email"]
    # Nom de la specification (B1.1) : un module livre n'a qu'un nom, affiche tel quel.
    assert m["name"] == "Empreinte publique d’une adresse e-mail"
    assert m["license"] == "MIT" and m["scope"]["auth"] == "none"
    assert m["author"] == {"name": "COSINT", "url": "https://github.com/k0nrd/COSINT"}
    assert m["scope"]["domains"] == [LIB_HOST, GH_HOST, DNS_HOST]
    assert m["rate"]["per_domain_rps"] == 0.5 and m["rate"]["burst"] == 2
    assert m["rate"]["per_target_timeout_s"] == 30
    assert m["opsec_notice"] is True and "offline" not in m
    assert m["robots_override"] is False and m["legal"]["robots_exceptions"] == []
    assert m["legal"]["pii_level"] == "medium"
    assert set(m["legal_notice"]) == {"fr", "en"}
    for text in m["legal_notice"].values():
        assert "VPN" in text
    fr = " ".join(m["legal_notice"]["fr"].split())
    assert ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
            "pour une enquête sensible, activez un VPN avant de lancer.") in fr
    en = " ".join(m["legal_notice"]["en"].split())
    assert ("Requests leave from your own IP address, which the services contacted can "
            "see; for a sensitive investigation, turn on a VPN first.") in en
    assert MOD.RUN_BUDGET_S == 22.0 and MOD.REQUEST_TIMEOUT_S == 5.0
    assert MOD.MAX_REQUESTS == 4
