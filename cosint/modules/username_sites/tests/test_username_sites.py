"""Tests hors ligne de username_sites (transport factice route par hote).

Tous les sites sont INVENTES (`sNNN.example.org`) et leurs reponses aussi :
aucune entree du jeu de donnees livre n'est copiee ici, aucune page d'un vrai
site. Chaque test ecrit son propre petit jeu de donnees dans le dossier de
travail du contexte (`ctx.workdir`) et le donne au module (`module.data_dir`).

Ni reseau ni DNS : httpx.MockTransport + resolveur factice.
"""
from __future__ import annotations

import hashlib
import inspect
import json
import re
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
import yaml

from core import USER_AGENT
from core.http import make_http_client
from core.sdk import BlockedByTarget, FatalModuleError, ModuleCancelled, Target
from core.sdk.testing import ModuleHarness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
TARGET = "pseudo_cherche"
E_MARK = "profil-de-test-ok"
M_MARK = "aucun-compte-ici"
PUBLIC_IP = "93.184.216.34"
PRIVATE_IP = "10.0.0.5"
SUMMARY_START = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC — ")
BASIS_PUBLIC = "donnee publique volontairement publiee"
BASIS_TECH = "metadonnee technique"

OPSEC_FR = ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
            "pour une enquête sensible, activez un VPN avant de lancer.")
OPSEC_EN = ("Requests leave from your own IP address, which the services contacted can see; "
            "for a sensitive investigation, turn on a VPN first.")

Answer = Callable[[httpx.Request], httpx.Response]


def site(i: int, **over: Any) -> dict:
    """Entree inventee, a la forme du jeu de donnees."""
    entry = {
        "name": f"Site {i:03d}",
        "uri_check": f"https://s{i:03d}.example.org/u/{{account}}",
        "e_code": 200,
        "e_string": E_MARK,
        "m_string": M_MARK,
        "m_code": 404,
        "known": ["quelquun"],
        "cat": "social",
    }
    entry.update(over)
    return entry


def host_of(entry: dict) -> str:
    return entry["uri_check"].split("/")[2]


def page(status: int, text: str, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(status, headers={"content-type": "text/html", **(headers or {})},
                          content=text.encode("utf-8"))


def normal(request: httpx.Request) -> httpx.Response:
    """« trouve » pour la cible, « absent » pour tout autre nom."""
    if TARGET in str(request.url):
        return page(200, f"<p>{E_MARK}</p>")
    return page(404, f"<p>{M_MARK}</p>")


def absent(request: httpx.Request) -> httpx.Response:
    return page(404, f"<p>{M_MARK}</p>")


def always_yes(request: httpx.Request) -> httpx.Response:
    return page(200, f"<p>{E_MARK}</p>")


def walled(request: httpx.Request) -> httpx.Response:
    return page(403, "<title>Controle</title>",
                {"server": "cloudflare", "cf-mitigated": "challenge"})


def unclear(request: httpx.Request) -> httpx.Response:
    return page(200, "<p>rien de reconnaissable</p>")


class Routed(ModuleHarness):
    """Harness dont la reponse depend de l'hote, sur un jeu de donnees invente."""

    def __init__(self, sites: list[dict], *, routes: Optional[dict] = None,
                 default: Answer = normal, allowed: Optional[set] = None,
                 overrides: Optional[dict] = None, private: tuple = ()) -> None:
        self.routes: dict[str, Answer] = dict(routes or {})
        self.default = default
        self.robots: dict[str, str] = {}
        self.per_host: Counter[str] = Counter()
        self.private = set(private)
        super().__init__(MODULE_ROOT)
        hosts = {host_of(e) for e in sites}
        self.http.close()
        self.http = make_http_client(
            allowed_hosts=frozenset(hosts if allowed is None else allowed),
            user_agent=USER_AGENT, respect_robots=True,
            transport=httpx.MockTransport(self._handle),
            resolver=lambda h: [PRIVATE_IP if h in self.private else PUBLIC_IP],
        )
        self.ctx.http_session = self.http
        self.module.data_dir = write_data(self.ctx, sites, overrides)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        host = request.url.host
        with self._lock:
            self.per_host[host] += 1
        if request.url.path == "/robots.txt":
            text = self.robots.get(host)
            return httpx.Response(404, text="") if text is None else httpx.Response(200, text=text)
        with self._lock:
            self.requests.append(request)
        assert request.method == "GET"
        assert "cookie" not in request.headers
        assert request.headers["user-agent"] == USER_AGENT
        return self.routes.get(host, self.default)(request)

    def pages(self, host: str) -> list[str]:
        return [str(r.url) for r in self.requests if r.url.host == host]


def write_data(ctx: Any, sites: list[dict], overrides: Optional[dict] = None) -> Path:
    """Jeu de donnees invente, ecrit dans le dossier de travail du contexte."""
    (ctx.workdir / "data").mkdir(parents=True, exist_ok=True)
    raw = json.dumps({"license": ["invente"], "authors": [], "categories": ["social"],
                      "sites": sites}, ensure_ascii=False).encode("utf-8")
    (ctx.workdir / "data" / "wmn-data.json").write_bytes(raw)
    (ctx.workdir / "data" / "dataset.lock.json").write_text(
        json.dumps({"sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
                    "sites": len(sites)}), encoding="utf-8")
    ov = {"provisional": False, "priority": [], "disabled": {},
          "verified": [e["name"] for e in sites]}
    ov.update(overrides or {})
    (ctx.workdir / "data" / "overrides.json").write_text(
        json.dumps(ov, ensure_ascii=False), encoding="utf-8")
    return ctx.workdir / "data"


def pymod(h: ModuleHarness) -> Any:
    return inspect.getmodule(type(h.module))


def run(h: ModuleHarness, value: str = TARGET) -> list:
    return list(h.module.run(Target(kind="username", value=value), h.ctx))


def split(findings: list) -> tuple[list, list, list]:
    return ([f for f in findings if f.field == "profile_url"],
            [f for f in findings if f.field == "site_category"],
            [f for f in findings if f.field == "lookup_summary"])


def workers_alive() -> list:
    return [t for t in threading.enumerate() if t.name.startswith("username-sites")]


def wait_no_worker(limit_s: float = 3.0) -> bool:
    deadline = time.monotonic() + limit_s
    while time.monotonic() < deadline:
        if not workers_alive():
            return True
        time.sleep(0.02)
    return not workers_alive()


# ============================================================ classification

def test_classification_des_quatre_etats():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        rule = m.select_sites({"sites": [site(1)]}, {"verified": ["Site 001"]})[0]
        assert m.classify(rule, 200, f"x {E_MARK} y") == m.FOUND
        assert m.classify(rule, 404, f"x {M_MARK} y") == m.MISSING
        # Jamais de decision sur le seul statut.
        assert m.classify(rule, 200, "autre chose") == m.UNKNOWN
        assert m.classify(rule, 404, "autre chose") == m.UNKNOWN
        assert m.classify(rule, 404, f"{E_MARK}") == m.UNKNOWN
        assert m.classify(rule, 403, "mur", lambda: True) == m.BLOCKED
        # Corps tronque : aucun marqueur => incertain, jamais un faux resultat.
        assert m.classify(rule, 200, "") == m.UNKNOWN
        # Les deux signatures a la fois (meme statut) : ambigu.
        same = m.select_sites({"sites": [site(2, m_code=200)]}, {"verified": ["Site 002"]})[0]
        assert m.classify(same, 200, f"{E_MARK} {M_MARK}") == m.UNKNOWN
    finally:
        h.close()


def test_absent_passe_avant_bloque():
    """C4 : un « absent » en 401, ou en 403 a corps court, n'est pas un blocage."""
    sites = [site(1, m_code=401), site(2, m_code=403), site(3, m_code=503)]
    routes = {
        "s001.example.org": lambda r: page(401, M_MARK),
        "s002.example.org": lambda r: page(403, M_MARK),
        "s003.example.org": lambda r: page(503, M_MARK, {"retry-after": "5"}),
    }
    h = Routed(sites, routes=routes)
    try:
        m = pymod(h)
        for entry, (status, headers) in zip(sites, ((401, {}), (403, {}), (503, {"retry-after": "5"}))):
            rule = m.select_sites({"sites": [entry]}, {"verified": [entry["name"]]})[0]
            resp = page(status, M_MARK, headers)
            assert h.ctx.is_blocked(resp) is not None      # le detecteur seul dirait « bloque »
            assert m.classify(rule, status, M_MARK, lambda: True) == m.MISSING
        found = run(h)
        _p, _c, summary = split(found)
        assert len(found) == 1 and len(summary) == 1
        assert "3 sites vérifiés sur 3" in summary[0].value
        assert "0 trouvé" in summary[0].value
        assert "sans réponse claire" not in summary[0].value
    finally:
        h.close()


# ================================================================= resultats

def test_resultat_confirme_070():
    h = Routed([site(1)])
    try:
        found = run(h)
        profiles, cats, summary = split(found)
        assert len(found) == 3 and len(profiles) == len(cats) == len(summary) == 1
        p, c, s = profiles[0], cats[0], summary[0]
        assert p.url == c.url == p.value == f"https://s001.example.org/u/{TARGET}"
        assert p.site == c.site == "Site 001"
        assert c.value == "social"
        assert p.confidence == c.confidence == 0.70
        assert dict(p.confidence_breakdown) == {
            "status_match": 0.25, "marker_match": 0.25, "counter_check": 0.20}
        assert p.rgpd_basis == c.rgpd_basis == BASIS_PUBLIC
        assert len(p.raw_evidence) == 16 and p.raw_evidence == c.raw_evidence
        # Synthese : rendue en dernier, sur la fiche de depart (url vide).
        assert found[-1] is s
        assert s.url == "" and s.site == "username_sites" and s.confidence == 0.5
        assert s.rgpd_basis == BASIS_TECH
        assert "1 site vérifié sur 1 · 1 trouvé" in s.value
        # Page puis contre-verification : 2 requetes, la seconde avec un autre nom.
        urls = h.pages("s001.example.org")
        assert len(urls) == 2 and TARGET in urls[0] and TARGET not in urls[1]
        assert re.search(r"/u/zq[a-z0-9]{14}$", urls[1])
        allowed = set(h.module.manifest.pii_classes)
        assert {f.field for f in found} <= allowed
    finally:
        h.close()


def test_confiances_055_045_035():
    sites = [
        site(1, m_code=200),                         # memes statuts
        site(2, e_string="ok!"),                     # marqueur court
        site(3),                                     # contre-verification incertaine
    ]

    def same_code(r: httpx.Request) -> httpx.Response:
        return page(200, E_MARK if TARGET in str(r.url) else M_MARK)

    def weak(r: httpx.Request) -> httpx.Response:
        return page(200, "ok!") if TARGET in str(r.url) else page(404, M_MARK)

    def counter_unclear(r: httpx.Request) -> httpx.Response:
        return page(200, E_MARK) if TARGET in str(r.url) else page(500, "panne")

    h = Routed(sites, routes={
        "s001.example.org": same_code, "s002.example.org": weak,
        "s003.example.org": counter_unclear})
    try:
        profiles, _c, _s = split(run(h))
        by_site = {f.site: f for f in profiles}
        assert by_site["Site 001"].confidence == 0.55
        assert dict(by_site["Site 001"].confidence_breakdown) == {
            "marker_match": 0.35, "counter_check": 0.20}
        assert by_site["Site 002"].confidence == 0.45
        assert dict(by_site["Site 002"].confidence_breakdown) == {
            "marker_match": 0.25, "counter_check": 0.20}
        assert by_site["Site 003"].confidence == 0.35
        assert dict(by_site["Site 003"].confidence_breakdown) == {"marker_match": 0.35}
        for f in profiles:      # regle du moteur : au-dessus de 0,5, decomposition non vide
            assert f.confidence <= 0.70
            assert sum(f.confidence_breakdown.values()) <= 1.0
    finally:
        h.close()


def test_site_qui_dit_oui_a_tout_est_ecarte():
    h = Routed([site(1), site(2)], routes={"s001.example.org": always_yes})
    try:
        profiles, _c, summary = split(run(h))
        assert [f.site for f in profiles] == ["Site 002"]
        assert "1 écarté (réponse identique pour un nom au hasard)" in summary[0].value
        assert "2 sites vérifiés sur 2 · 1 trouvé" in summary[0].value
    finally:
        h.close()


def test_lien_de_profil_et_caracteres_retires():
    entry = site(1, uri_pretty="https://www.example.org/membres/{account}", strip_bad_char=".-")
    h = Routed([entry], routes={
        "s001.example.org": lambda r: page(200, E_MARK) if "pseudocherche" in str(r.url)
        else page(404, M_MARK)})
    try:
        profiles, _c, _s = split(run(h, "pseudo.cher-che"))
        assert profiles[0].url == "https://www.example.org/membres/pseudocherche"
        assert h.pages("s001.example.org")[0] == "https://s001.example.org/u/pseudocherche"
        # L'hote du lien de profil n'est jamais contacte.
        assert set(h.per_host) == {"s001.example.org"}
    finally:
        h.close()


def test_redirection_non_suivie():
    entry = site(1, m_code=302, m_string="connexion")
    h = Routed([entry], allowed={"s001.example.org", "ailleurs.example.org"},
               routes={"s001.example.org": lambda r: httpx.Response(
                   302, headers={"location": "https://ailleurs.example.org/connexion"},
                   text="vers la connexion")})
    try:
        found = run(h)
        assert [f.field for f in found] == ["lookup_summary"]
        assert "1 site vérifié sur 1 · 0 trouvé" in found[0].value
        assert h.per_host["ailleurs.example.org"] == 0
        assert len(h.pages("s001.example.org")) == 1
    finally:
        h.close()


# ======================================================= erreurs par site

def test_robots_interdit_est_compte_et_la_recherche_continue():
    h = Routed([site(1), site(2)])
    h.robots["s001.example.org"] = "User-agent: *\nDisallow: /\n"
    try:
        profiles, _c, summary = split(run(h))
        assert [f.site for f in profiles] == ["Site 002"]
        assert "1 interdit par robots.txt" in summary[0].value
        assert h.pages("s001.example.org") == []
    finally:
        h.close()


def test_hote_refuse_ne_termine_pas_la_recherche():
    """ScopeViolation (hote qui resout vers une adresse privee) sur un site."""
    h = Routed([site(1), site(2)], private=("s001.example.org",))
    try:
        profiles, _c, summary = split(run(h))
        assert [f.site for f in profiles] == ["Site 002"]
        assert "1 sans réponse claire" in summary[0].value
        assert h.per_host["s001.example.org"] == 0
    finally:
        h.close()


def test_erreur_reseau_et_corps_illisible_sont_comptes():
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("panne inventee", request=request)

    h = Routed([site(1), site(2), site(3)],
               routes={"s001.example.org": boom, "s002.example.org": unclear})
    try:
        profiles, _c, summary = split(run(h))
        assert [f.site for f in profiles] == ["Site 003"]
        assert "2 sans réponse claire" in summary[0].value
    finally:
        h.close()


def test_hote_hors_liste_jamais_contacte():
    """Un site nomme par les donnees mais absent de scope.domains n'est pas demande."""
    sites = [site(1), site(2)]
    h = Routed(sites, allowed={"s001.example.org"})
    try:
        profiles, _c, summary = split(run(h))
        assert [f.site for f in profiles] == ["Site 001"]
        assert h.per_host["s002.example.org"] == 0
        assert "sur 1 ·" in summary[0].value
    finally:
        h.close()


def test_trois_requetes_au_plus_par_hote():
    sites = [site(i) for i in range(1, 31)]
    # Deux entrees sur le meme hote : une seule est gardee.
    sites.append(site(31, uri_check="https://s001.example.org/autre/{account}"))
    h = Routed(sites)
    try:
        profiles, _c, _s = split(run(h))
        assert len(profiles) == 30
        assert max(h.per_host.values()) <= 3          # robots + page + contre-verification
        assert h.per_host["s001.example.org"] == 3
        assert set(h.per_host) == {f"s{i:03d}.example.org" for i in range(1, 31)}
    finally:
        h.close()


# ================================================================ pseudo

def test_pseudo_invalide_aucune_requete():
    h = Routed([site(1)])
    try:
        for bad in ("a/b", "..", "", "x" * 65, "a..b", "-debut", "nom avec espace",
                    "a?b=c", "a#b", "é", "a%2fb", "a:b"):
            target = Target(kind="username", value=bad)
            assert h.module.accepts_target(target) is False, bad
            assert list(h.module.run(target, h.ctx)) == [], bad
        assert sum(h.per_host.values()) == 0
        for good in ("a", "x" * 64, "Jean.Dupont_42", "a-b", "cosint_probe"):
            assert h.module.accepts_target(Target(kind="username", value=good)) is True, good
    finally:
        h.close()


def test_nom_de_contre_verification_jamais_egal_a_la_cible():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        target = "zq" + "a" * 14
        calls = [0]

        def rigged(alphabet: str) -> str:      # 14 premiers tirages = la cible
            calls[0] += 1
            return "a" if calls[0] <= 14 else "b"

        name = m.canary_name(target.upper(), rigged)
        assert name == "zq" + "b" * 14 and name != target
        for _ in range(50):
            got = m.canary_name(TARGET)
            assert re.fullmatch(r"zq[a-z0-9]{14}", got) and got != TARGET
    finally:
        h.close()


# ======================================================== temps et volume

def test_limite_souple_non_atteints_dans_la_synthese():
    now = [0.0]

    def first(request: httpx.Request) -> httpx.Response:
        now[0] = 49.0                           # le temps passe pendant le 1er site
        return page(404, M_MARK)

    h = Routed([site(1), site(2), site(3)], routes={"s001.example.org": first})
    h.module.workers = 1                        # un site a la fois, dans l'ordre
    h.module.clock = lambda: now[0]
    try:
        found = run(h)
        assert [f.field for f in found] == ["lookup_summary"]
        assert "1 site vérifié sur 3" in found[0].value
        assert "2 non atteints (temps)" in found[0].value
        assert h.per_host["s002.example.org"] == h.per_host["s003.example.org"] == 0
    finally:
        h.close()


def test_pas_de_contre_verification_apres_50_s():
    now = [0.0]

    def first(request: httpx.Request) -> httpx.Response:
        now[0] = 51.0
        return page(200, E_MARK)

    h = Routed([site(1)], routes={"s001.example.org": first})
    h.module.clock = lambda: now[0]
    try:
        profiles, _c, _s = split(run(h))
        assert profiles[0].confidence == 0.35           # garde, « non confirme »
        assert len(h.pages("s001.example.org")) == 1
    finally:
        h.close()


def test_resultat_rendu_avant_la_reponse_du_site_le_plus_lent():
    """C3 : rendu au fil de l'eau."""
    release = threading.Event()
    slow_answered = threading.Event()

    def slow(request: httpx.Request) -> httpx.Response:
        release.wait(5.0)
        slow_answered.set()
        return page(404, M_MARK)

    h = Routed([site(1), site(2)], routes={"s002.example.org": slow})
    try:
        gen = h.module.run(Target(kind="username", value=TARGET), h.ctx)
        first = next(gen)
        assert first.field == "profile_url" and first.site == "Site 001"
        assert not slow_answered.is_set()
        release.set()
        rest = list(gen)
        assert rest[-1].field == "lookup_summary"
        assert "2 sites vérifiés sur 2" in rest[-1].value
    finally:
        release.set()
        h.close()


def test_arret_dur_avec_un_site_qui_ne_repond_jamais():
    """C3 : a 54 s le module n'attend plus ; aucun fil ne survit au client."""
    release = threading.Event()
    now = [0.0]

    def stuck(request: httpx.Request) -> httpx.Response:
        release.wait(2.0)
        return page(404, M_MARK)

    h = Routed([site(1), site(2)], routes={"s002.example.org": stuck})
    h.module.clock = lambda: now[0]
    try:
        gen = h.module.run(Target(kind="username", value=TARGET), h.ctx)
        got = [next(gen), next(gen)]                    # le resultat du site rapide
        assert [f.field for f in got] == ["profile_url", "site_category"]
        now[0] = 55.0
        t0 = time.monotonic()
        rest = list(gen)                                # ne doit pas attendre le site bloque
        assert time.monotonic() - t0 < 1.5
        assert [f.field for f in rest] == ["lookup_summary"]
        assert "1 non atteint (temps)" in rest[0].value
        assert "1 site vérifié sur 2" in rest[0].value
    finally:
        h.http.close()                                  # ce que fait le moteur
        release.set()
        try:
            assert wait_no_worker(3.0), "un fil du module vit encore 3 s apres la fermeture"
        finally:
            h.close()


def test_aucun_fil_ne_reste_apres_une_recherche_normale():
    h = Routed([site(i) for i in range(1, 25)])
    try:
        assert len(split(run(h))[0]) == 24
        assert wait_no_worker(3.0)
    finally:
        h.close()


def test_moitie_des_sites_bloques_leve_blocked():
    sites = [site(i) for i in range(1, 25)]
    routes = {f"s{i:03d}.example.org": walled for i in range(1, 13)}     # 12 sur 24
    h = Routed(sites, routes=routes)
    got: list = []
    try:
        raised = None
        try:
            for f in h.module.run(Target(kind="username", value=TARGET), h.ctx):
                got.append(f)
        except BlockedByTarget as exc:
            raised = exc
        assert raised is not None and raised.reason.value == "cloudflare"
        profiles, _c, summary = split(got)
        assert len(profiles) == 12                       # ce qui a ete trouve est rendu avant
        assert len(summary) == 1 and "12 sans réponse claire" in summary[0].value
    finally:
        h.close()


def test_blocage_d_un_seul_site_ne_leve_rien():
    sites = [site(i) for i in range(1, 25)]
    h = Routed(sites, routes={"s001.example.org": walled})
    try:
        profiles, _c, summary = split(run(h))
        assert len(profiles) == 23 and "1 sans réponse claire" in summary[0].value
    finally:
        h.close()


def test_moins_de_vingt_reponses_ne_leve_rien():
    sites = [site(i) for i in range(1, 11)]
    h = Routed(sites, default=walled)
    try:
        assert run(h) == []
    finally:
        h.close()


def test_plafond_de_150_resultats():
    sites = [site(i) for i in range(1, 171)]
    h = Routed(sites)
    try:
        found = run(h)
        profiles, cats, summary = split(found)
        assert len(profiles) == len(cats) == 150
        assert len(found) == 301                          # sous le plafond de 500 du moteur
        assert "nom très répandu : arrêt à 150 résultats" in summary[0].value
        assert "150 trouvés" in summary[0].value
        assert "non atteint" in summary[0].value
    finally:
        h.close()


def test_plafond_de_sites_par_recherche():
    sites = [site(i) for i in range(1, 21)]
    h = Routed(sites, default=absent)
    h.module.max_sites = 5
    try:
        found = run(h)
        assert "5 sites vérifiés sur 5" in found[0].value
        assert len([hst for hst, n in h.per_host.items() if n]) == 5
        m = pymod(h)
        assert m.MAX_SITES == 300 and m.MAX_HITS == 150 and m.WORKERS == 12
        assert (m.SOFT_DEADLINE_S, m.COUNTER_DEADLINE_S, m.HARD_STOP_S) == (48.0, 50.0, 54.0)
        assert m.REQUEST_TIMEOUT_S == 6.0 and m.MAX_BODY_BYTES == 512 * 1024
    finally:
        h.close()


# ================================================================ synthese

def test_aucun_site_classe_pas_de_synthese():
    h = Routed([site(1), site(2)], default=unclear)
    try:
        assert run(h) == []
    finally:
        h.close()


def test_un_site_classe_zero_resultat_synthese_seule():
    h = Routed([site(1), site(2)], default=unclear,
               routes={"s001.example.org": absent})
    try:
        found = run(h)
        assert [f.field for f in found] == ["lookup_summary"]
        value = found[0].value
        assert SUMMARY_START.match(value)
        assert "1 site vérifié sur 2 · 0 trouvé · 1 sans réponse claire" in value
        low = value.lower()
        for word in ("licence", "license", "cc by", "creative", "whatsmyname"):
            assert word not in low
    finally:
        h.close()


def test_deux_recherches_donnent_deux_syntheses_datees():
    h = Routed([site(1)], default=absent)
    try:
        m = pymod(h)
        from datetime import datetime, timezone
        a = m.build_summary(datetime(2026, 11, 17, 14, 2, tzinfo=timezone.utc), total=300,
                            hits=9, missing=201, unclear=31, robots=12, unreliable=2,
                            not_reached=45, capped=False)
        assert a == ("2026-11-17 14:02 UTC — 212 sites vérifiés sur 300 · 9 trouvés · "
                     "31 sans réponse claire · 12 interdits par robots.txt · "
                     "2 écartés (réponse identique pour un nom au hasard) · "
                     "45 non atteints (temps)")
        b = m.build_summary(datetime(2026, 11, 17, 14, 3, tzinfo=timezone.utc), total=300,
                            hits=9, missing=201, unclear=31, robots=12, unreliable=2,
                            not_reached=45, capped=False)
        assert a != b
    finally:
        h.close()


# ============================================================ divers moteur

def test_annulation():
    h = Routed([site(1), site(2)])
    try:
        h.ctx.cancel_token.set()
        raised = False
        try:
            run(h)
        except ModuleCancelled:
            raised = True
        assert raised
        assert sum(len(h.pages(x)) for x in ("s001.example.org", "s002.example.org")) == 0
        assert wait_no_worker(3.0)
    finally:
        h.close()


def test_donnees_alterees_refusees():
    h = Routed([site(1)])
    try:
        ctx = h.ctx
        raw = (ctx.workdir / "data" / "wmn-data.json").read_bytes()
        (ctx.workdir / "data" / "wmn-data.json").write_bytes(raw + b" ")
        raised = False
        try:
            run(h)
        except FatalModuleError:
            raised = True
        assert raised and sum(h.per_host.values()) == 0
    finally:
        h.close()


def test_regles_de_structure_sur_des_entrees_inventees():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        cases = {
            "valid_false": site(1, valid=False),
            "sensitive_category": site(1, cat="dating"),
            "archived": site(1, cat="archived"),
            "protection": site(1, protection=["captcha"]),
            "post": site(1, post_body="u={account}"),
            "headers": site(1, headers={"accept": "text/html"}),
            "e_code": site(1, e_code=302),
            "empty_marker": site(1, m_string=""),
            "marker_overlap": site(1, e_string="compte", m_string="aucun compte"),
            "pretty_not_https": site(1, uri_pretty="http://s001.example.org/{account}"),
            "signup_endpoint": site(1, uri_check="https://s001.example.org/signup/check?u={account}"),
            "embedded_key": site(1, uri_check="https://s001.example.org/v1/u/{account}?api_key=abc"),
        }
        for reason, entry in cases.items():
            assert m.structural_reason(entry) == reason, reason
        for bad in ("http://s001.example.org/u/{account}",
                    "https://s001.example.org:8443/u/{account}",
                    "https://{account}.example.org/",
                    "https://S001.example.org/u/{account}",
                    "https://s001.example.org/u/",
                    "https://s001.example.org/{account}/{account}",
                    "https://192.0.2.7/u/{account}",
                    "https://nom:secret" + chr(64) + "s001.example.org/u/{account}"):
            assert m.structural_reason(site(1, uri_check=bad)) == "url", bad
        for extra in ("https://s001.example.org/register?name={account}",
                      "https://s001.example.org/api/username_available?u={account}",
                      "https://login.example.org/u/{account}",
                      "https://s001.example.org/password/reset/{account}"):
            assert m.structural_reason(site(1, uri_check=extra)) == "signup_endpoint", extra
        # S16 : jamais l'identifiant ou la cle d'application d'un tiers.
        for keyed in ("https://s001.example.org/v1/u/{account}?client_id=abc",
                      "https://s001.example.org/v1/u?name={account}&API-KEY=abc",
                      "https://s001.example.org/v1/u?name={account}&access_token=abc",
                      "https://s001.example.org/v1/u?key=abc&name={account}",
                      "https://s001.example.org/v1/u?name={account}&token=abc",
                      # Parametre nu « app » : numero ou cle de l'application
                      # cliente d'un tiers (jamais une donnee du compte).
                      "https://s001.example.org/v1/u?name={account}&app=3",
                      "https://s001.example.org/api/get-id?app=3&name={account}",
                      "https://s001.example.org/v1/u?name={account}&APP=abcdef0123",
                      "https://s001.example.org/v1/u?name={account}&app_id=3"):
            assert m.structural_reason(site(1, uri_check=keyed)) == "embedded_key", keyed
        for plain in ("https://s001.example.org/v1/u?name={account}&mapp=3",
                      "https://s001.example.org/v1/u?name={account}&application=web",
                      "https://s001.example.org/app/u?name={account}",
                      "https://s001.example.org/v1/u?monkey={account}",
                      "https://s001.example.org/token/{account}"):
            assert m.structural_reason(site(1, uri_check=plain)) is None, plain
        assert m.structural_reason(site(1)) is None
        # overrides : desactive, non verifie, ordre de passage, un site par hote.
        data = {"sites": [site(3, cat="misc"), site(2), site(1, cat="coding"), site(4),
                          site(5, uri_check="https://s002.example.org/x/{account}")]}
        ov = {"verified": ["Site 001", "Site 002", "Site 003", "Site 005"],
              "disabled": {"Site 003": {"reason": "sensitive"}}, "priority": ["Site 005"]}
        assert [r.name for r in m.select_sites(data, ov)] == ["Site 005", "Site 001"]
        assert [r.name for r in m.select_sites(data, ov, require_verified=False)] == [
            "Site 005", "Site 004", "Site 001"]
        assert m.entry_reason(data["sites"][0], ov) == "disabled:sensitive"
        assert m.entry_reason(data["sites"][3], ov) == "not_verified"
    finally:
        h.close()


# ======================================================= sondes et manifeste

def test_sondes_hit_miss_blocked():
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked"]
    assert all(r["status"] == "PASS" for r in results), results


def test_manifeste():
    raw = yaml.load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"),
                    Loader=yaml.SafeLoader)
    assert raw["slug"] == "username_sites" and raw["kind"] == "username"
    assert raw["targets"] == ["username"] and raw["trust_tier"] == "bundled"
    assert raw["name"] == "Recherche de pseudo multi-sites" and raw["license"] == "MIT"
    assert raw["author"] == {"name": "COSINT", "url": "https://github.com/k0nrd/COSINT"}
    assert raw["scope"]["auth"] == "none" and raw["scope"]["reads_only"] is True
    assert raw["rate"]["per_domain_rps"] == 1.0 and raw["rate"]["burst"] == 2
    assert raw["rate"]["per_target_timeout_s"] == 60
    assert raw["opsec_notice"] is True and "offline" not in raw
    assert raw["robots_override"] is False and raw["legal"]["robots_policy"] == "strict"
    assert raw["legal"]["pii_level"] == "medium"
    assert raw["legal"]["data_categories"] == ["public_profile", "technical_metadata"]
    assert raw["version"] == "1.1.0"
    assert raw["pii_classes"] == ["profile_url", "site_category", "lookup_summary",
                                  "profile_display_name", "profile_bio", "profile_image_url"]
    assert raw["probe"]["canary_miss"] is True
    fr = " ".join(raw["legal_notice"]["fr"].split())
    en = " ".join(raw["legal_notice"]["en"].split())
    assert OPSEC_FR in fr and OPSEC_EN in en
    # Apercu (1.1.0) et photos telechargees ensuite par l'application (D2).
    assert "photos de profil" in fr and "profile photos" in en
    assert "sans requête de plus" in fr and "no extra request" in en
    assert "« 100 % local »" in fr and "“100% local”" in en
    assert "« Télécharger les photos de profil trouvées »" in fr
    assert "“Download the profile photos found”" in en
    for text in (fr, en):
        assert "VPN" in text and "WhatsMyName" in text and "ShareAlike 4.0" in text
    assert set(raw["data_sources"]) == {
        "https://github.com/WebBreacher/WhatsMyName",
        "https://raw.githubusercontent.com/WebBreacher/WhatsMyName/main/wmn-data.json",
        "https://creativecommons.org/licenses/by-sa/4.0/",
    }


# =================================================== seconde relecture (WP E)

def test_marqueur_contenu_dans_le_pseudo_aucune_requete():
    """Une page qui recopie le nom demande porterait le marqueur « trouve »
    sans qu'aucun compte existe : le site n'est pas interroge pour ce nom."""
    echo = site(1, e_string="Profil", m_code=200)

    def echoing(request: httpx.Request) -> httpx.Response:
        # « Aucun resultat pour <nom> » : le nom demande est recopie tel quel.
        return page(200, "<p>Recherche : " + str(request.url).rsplit("/", 1)[-1] + "</p>")

    def other(request: httpx.Request) -> httpx.Response:
        return page(200, E_MARK) if "mon_profil_42" in str(request.url) else page(404, M_MARK)

    h = Routed([echo, site(2)], routes={"s001.example.org": echoing,
                                        "s002.example.org": other})
    try:
        m = pymod(h)
        rule = m.select_sites({"sites": [echo]}, {"verified": ["Site 001"]})[0]
        assert m.marker_in_name(rule, "mon_profil_42") is True       # casse ignoree
        assert m.marker_in_name(rule, "autre_nom") is False
        profiles, _c, summary = split(run(h, "mon_profil_42"))
        assert [f.site for f in profiles] == ["Site 002"]
        assert h.per_host["s001.example.org"] == 0                   # ni robots ni page
        assert "1 sans réponse claire" in summary[0].value
        # Sans cette garde, la meme page aurait ete un faux resultat confirme.
        assert m.classify(rule, 200, "<p>Recherche : mon_Profil_42</p>") == m.FOUND
        assert m.classify(rule, 200, "<p>Recherche : zqabc</p>") != m.FOUND
    finally:
        h.close()


def test_le_module_ne_lit_jamais_les_comptes_d_exemple():
    """Les comptes `known` du jeu de donnees ne servent qu'au script de
    validation : aucune requete du module ne porte l'un d'eux."""
    sites = [site(i, known=[f"compte_exemple_{i}"]) for i in range(1, 6)]
    h = Routed(sites)
    try:
        run(h)
        urls = [str(r.url) for r in h.requests]
        assert urls and not [u for u in urls if "compte_exemple_" in u]
        source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
        assert '"known"' not in source and "'known'" not in source
    finally:
        h.close()


# ===================================================== apercu du profil (1.1.0)
#
# Pages INVENTEES (tests/fixtures/*.html) : noms fictifs, hotes example.org,
# aucune arobase (les pages l'ecrivent « &#64; »).

FIXTURES = Path(__file__).resolve().parent / "fixtures"
AT = chr(64)
PREVIEW_FIELDS = ("profile_display_name", "profile_bio", "profile_image_url")


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def profile_with(body: str, canary: Optional[str] = None, *,
                 canary_status: int = 404) -> Answer:
    """La cible recoit `body` (200) ; tout autre nom recoit `canary` (ou une
    page « absent » sans balise)."""
    def answer(request: httpx.Request) -> httpx.Response:
        if TARGET in str(request.url):
            return page(200, body)
        return page(canary_status, canary if canary is not None else f"<p>{M_MARK}</p>")
    return answer


def head_page(*metas: tuple[str, str], title: Optional[str] = None) -> str:
    """Page « trouve » inventee avec les balises meta (cle, valeur) donnees."""
    tags = "".join(f'<meta property="{k}" content="{v}">' for k, v in metas)
    if title is not None:
        tags += f"<title>{title}</title>"
    return f"<!doctype html><html><head>{tags}</head><body><p>{E_MARK}</p></body></html>"


def previews(findings: list) -> list:
    return [f for f in findings if f.field in PREVIEW_FIELDS]


def preview_of(findings: list, site_name: str = "Site 001") -> dict:
    return {f.field: f.value for f in previews(findings) if f.site == site_name}


def rule_of(m: Any, i: int = 1, **over: Any) -> Any:
    entry = site(i, **over)
    return m.select_sites({"sites": [entry]}, {"verified": [entry["name"]]})[0]


def test_apercu_balises_og():
    h = Routed([site(1)], routes={"s001.example.org": profile_with(fixture("profil_og.html"))})
    try:
        found = run(h)
        profiles, _c, summary = split(found)
        extra = previews(found)
        assert len(found) == 6 and len(extra) == 3 and len(summary) == 1
        assert [f.field for f in extra] == list(PREVIEW_FIELDS)
        # Commentaire, <script>, <style> et balise apres </head> ignores.
        assert preview_of(found) == {
            "profile_display_name": "Alex Martin",
            "profile_bio": "Photographe amateur & randonneuse > 2 000 km. Lyon.",
            "profile_image_url": "https://cdn.example.org/avatars/alex-martin.jpg?size=400",
        }
        p = profiles[0]
        assert p.verification == "confirmed"
        for f in extra:
            assert (f.url, f.site, f.confidence, f.verification) == (
                p.url, p.site, p.confidence, p.verification)
            assert dict(f.confidence_breakdown) == dict(p.confidence_breakdown)
            assert f.raw_evidence == p.raw_evidence and f.rgpd_basis == BASIS_PUBLIC
        assert {f.field for f in found} <= set(h.module.manifest.pii_classes)
    finally:
        h.close()


def test_apercu_repli_twitter_puis_title():
    h = Routed([site(1), site(2)], routes={
        "s001.example.org": profile_with(fixture("profil_twitter.html")),
        "s002.example.org": profile_with(fixture("profil_title.html"))})
    try:
        found = run(h)
        # Sans og: les balises twitter: ; adresse sans schema rendue en https.
        assert preview_of(found, "Site 001") == {
            "profile_display_name": "Camille Rousseau",
            "profile_bio": "Illustratrice. Carnets de voyage et aquarelles.",
            "profile_image_url": "https://cdn.example.org/c/camille.png",
        }
        # Ni og: ni twitter: : <title> sans le pseudo ni le nom du site.
        assert preview_of(found, "Site 002") == {
            "profile_display_name": "Alex Martin",
            "profile_bio": "Membre depuis 2019 · 42 parcours publiés",
        }
        m = pymod(h)
        title = "Alex Martin (" + AT + TARGET + ") · Site 001"
        assert m.strip_site_parts(title, rule_of(m), TARGET) == "Alex Martin"
        assert m.strip_site_parts(f"Alex Martin ({TARGET}) | Site 001", rule_of(m), TARGET) \
            == "Alex Martin"
    finally:
        h.close()


def test_apercu_identique_contre_verification_retire():
    h = Routed([site(1)], routes={"s001.example.org": profile_with(
        fixture("profil_generique.html"), fixture("absent_generique.html"))})
    try:
        found = run(h)
        # Description et logo du site (identiques sur la page « absent ») retires,
        # le titre propre au profil garde.
        assert preview_of(found) == {"profile_display_name": "Alex Martin"}
        m = pymod(h)
        raw = m.extract_preview(fixture("profil_generique.html"), "text/html", rule_of(m), TARGET)
        assert raw.bio and raw.image                    # sans page temoin, ils passeraient
    finally:
        h.close()


def test_apercu_filtre_images_et_gabarit():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        rule = rule_of(m)
        canary = "zq" + "k" * 14
        logo = "https://cdn.example.org/marque/logo.png"
        values = m.counter_values({"og:title": ["Profil de " + canary + " · Site 001"],
                                   "og:image": [logo + "?v=1"]}, rule, canary)
        found = m.ProfilePreview(name=TARGET + " : profil public", bio="Profil de " + TARGET,
                                 image=logo)
        kept = m.filter_preview(found, None, values, rule, TARGET)
        assert kept.image == ""                         # meme image sans les parametres
        assert kept.bio == ""                           # meme gabarit, autre pseudo
        assert kept.name == TARGET + " : profil public"
        exact = m.filter_preview(m.ProfilePreview(image=logo + "?v=1"), None, values, rule, TARGET)
        assert exact.image == ""
        other = m.filter_preview(m.ProfilePreview(image="https://cdn.example.org/u/42.png"),
                                 None, values, rule, TARGET)
        assert other.image == "https://cdn.example.org/u/42.png"
        # Le temoin rendu par la page « absent » elle-meme.
        tags = m.page_tags(fixture("absent_generique.html"))
        vals = m.counter_values(tags, rule, canary)
        assert "Le réseau des passionnés de randonnée." in vals
        assert "Page introuvable" in vals and logo + "?v=3" in vals
        # Gabarit « Profil de X » lu sur la page temoin : retire chez la cible.
        witness = m.counter_values({"og:title": ["Profil de " + canary]}, rule, canary)
        assert m.filter_preview(m.ProfilePreview(name="Profil de " + TARGET), None, witness,
                                rule, TARGET).name == ""
    finally:
        h.close()


def test_apercu_nom_du_site_seul_retire():
    routes = {
        # og:title = nom du site ; description = nom du site : rien ne reste.
        "s001.example.org": profile_with(head_page(("og:title", "Site 001"),
                                                   ("og:description", "Site 001"))),
        # og:title = label d'hote, puis hote complet.
        "s002.example.org": profile_with(head_page(("og:title", "S002"),
                                                   ("twitter:title", "s002.example.org"))),
        # og:title generique ecarte : repli sur <title> propre au profil.
        "s003.example.org": profile_with(head_page(("og:title", "Site 003"),
                                                   title="Jeanne Dupuis | Site 003")),
    }
    h = Routed([site(1), site(2), site(3)], routes=routes)
    try:
        found = run(h)
        assert len(split(found)[0]) == 3
        assert preview_of(found, "Site 001") == {}
        assert preview_of(found, "Site 002") == {}
        assert preview_of(found, "Site 003") == {"profile_display_name": "Jeanne Dupuis"}
    finally:
        h.close()


def test_apercu_nom_egal_au_pseudo_retire():
    routes = {
        "s001.example.org": profile_with(head_page(("og:title", "Pseudo_Cherche"))),
        "s002.example.org": profile_with(head_page(("og:title", AT + TARGET))),
        "s003.example.org": profile_with(head_page(("og:title", f"{TARGET} · Site 003"))),
        "s004.example.org": profile_with(head_page(("og:title", f"{TARGET} · Léa Bernard"))),
    }
    h = Routed([site(i) for i in range(1, 5)], routes=routes)
    try:
        found = run(h)
        for name in ("Site 001", "Site 002", "Site 003"):
            assert preview_of(found, name) == {}, name
        assert preview_of(found, "Site 004") == {"profile_display_name": "Léa Bernard"}
        m = pymod(h)
        rule = rule_of(m)
        for same in ("PSEUDO_CHERCHE", AT + TARGET, f"  {TARGET} "):
            assert m.filter_preview(m.ProfilePreview(name=same), None, frozenset(), rule,
                                    TARGET).name == ""
        assert m.filter_preview(m.ProfilePreview(name="pseudo cherche"), None, frozenset(),
                                rule, TARGET).name == "pseudo cherche"
    finally:
        h.close()


def test_apercu_mots_entiers_et_labels_courts():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        line = rule_of(m, 7, name="Line", uri_check="https://line.example.org/u/{account}")
        assert m.strip_site_parts("Caroline Dupont · Line", line, TARGET) == "Caroline Dupont"
        assert m.strip_site_parts("Line : Caroline Dupont", line, TARGET) == "Caroline Dupont"
        short = rule_of(m, 8, name="T", uri_check="https://t.example.org/u/{account}")
        assert m.strip_site_parts("Alex T. · T", short, TARGET) == "Alex T."
        steam = rule_of(m, 9, name="Steam Community",
                        uri_check="https://steamcommunity.example.org/u/{account}")
        assert m.strip_site_parts("Steam Community :: Alex Martin", steam, TARGET) == "Alex Martin"
        assert m.strip_site_parts("Site 001", rule_of(m), TARGET) == ""
    finally:
        h.close()


def test_apercu_page_hostile():
    h = Routed([site(1)], routes={"s001.example.org": profile_with(fixture("profil_piege.html"))})
    try:
        got = preview_of(run(h))
        # Balises injectees retirees, caracteres de direction et de largeur
        # nulle supprimes, tabulation devenue espace ; image relative, data:
        # et javascript: ecartees.
        assert got == {"profile_display_name": "Jules & Cie",
                       "profile_bio": "Bonjour alert(1) texte tabulé."}
        for value in got.values():
            assert "<" not in value and ">" not in value
            assert not re.search(r"[​‪-‮⁦-⁩\t]", value)
    finally:
        h.close()


def test_nettoyage_vecteurs():
    """Vecteurs partages avec tests/profilePreview.test.ts (spec 1.6), puis les
    cas limites du cote TS (src/shared/profilePreview.ts)."""
    h = Routed([site(1)])
    try:
        m = pymod(h)
        t, u = m.clean_text, m.clean_image_url
        # --- spec 1.6, texte (max 80 sauf mention)
        assert t("  Alex&nbsp;Martin  ", 80) == "Alex Martin"
        assert t("<b>Alex</b> &amp; Co", 80) == "Alex & Co"
        assert t("Alex‮Martin", 80) == "AlexMartin"
        assert t("Line1\nLine2\tEnd", 80) == "Line1 Line2 End"
        assert t("&#39;q&#x27;", 80) == "'q'"
        assert t("x" * 100, 80) == "x" * 79 + "…"
        assert t("x" * 400, 300) == "x" * 299 + "…"
        assert t("", 80) == "" and t(None, 80) == "" and t(42, 80) == "" and t(["a"], 80) == ""
        # --- cas limites TS : espaces de controle AVANT le retrait des controles
        assert t("a\vb\fc\rd\u0085e", 80) == "a b c d e"
        assert t("a\x00b\x1fc\x7fd", 80) == "abcd"
        # entites numeriques invalides retirees ; seules 6 entites nommees ; point-virgule exige
        assert t("a&#0;b&#xD800;c&#x110000;d&#99999999;e", 80) == "abcd&#99999999;e"
        assert t("&eacute;t&eacute; &copy;", 80) == "&eacute;t&eacute; &copy;"
        assert t("&amp &lt; &apos;", 80) == "&amp < '"
        assert t("&#٣٩;", 80) == "&#٣٩;"   # chiffres non ASCII : pas une entite
        assert t("&amp;lt;b&amp;gt;", 80) == "&lt;b&gt;"            # une seule passe
        # largeur nulle, isolats bidi, usage prive, etiquette (format)
        assert t("a​b⁦c⁩de\U000e0001f", 80) == "abcdef"
        # balise bornee a 500 caracteres
        assert t("a<" + "b" * 501 + ">c", 2000) == "a<" + "b" * 501 + ">c"
        assert t("a<" + "b" * 499 + ">c", 80) == "a c"
        # NFC, coupe sur points de code puis bord droit retire
        assert t("é", 80) == "é"
        assert t("x" * 78 + " yy", 80) == "x" * 78 + "…"
        assert t("\U0001F600" * 81, 80) == "\U0001F600" * 79 + "…"
        assert t("abc", 0) == "" and t("abc", True) == ""
        # --- spec 1.6, adresses d'image
        assert u("https://cdn.example.org/a.png") == "https://cdn.example.org/a.png"
        assert u("//cdn.example.org/a.png") == "https://cdn.example.org/a.png"
        assert u("/a.png") == ""
        assert u("javascript:alert(1)") == ""
        assert u("https://u:p" + AT + "cdn.example.org/a.png") == ""
        assert u("https://cdn.example.org/a b.png") == ""
        assert u("https://cdn.example.org:8443/a.png") == ""
        assert u("http://cdn.example.org/a.png") == "http://cdn.example.org/a.png"
        long_ok = "https://cdn.example.org/" + "a" * (500 - len("https://cdn.example.org/"))
        assert len(long_ok) == 500 and u(long_ok) == long_ok
        assert u(long_ok + "a") == ""
        # --- cas limites TS
        assert u("HTTPS://cdn.example.org/a.png") == ""             # schema en minuscules seulement
        assert u("Https://cdn.example.org/a.png") == ""
        assert u("https:///a.png") == ""                            # autorite vide
        assert u("https://" + AT + "cdn.example.org/a.png") == ""   # arobase, identifiants vides
        assert u("https://cdn.example.org\\a.png") == ""            # barre oblique inverse
        assert u("https://cdn.example.org/a\\b.png") == ""
        assert u("https://cdn.example.org/a‮.png") == ""       # bidi
        assert u("https://cdn.example.org/a​.png") == ""       # largeur nulle
        assert u("https://cdn.example.org/a\x00.png") == ""
        assert u("https://cdn.example.org/a\tb.png") == ""
        assert u("https://cdn.example.org:443/a.png") == "https://cdn.example.org:443/a.png"
        assert u("http://cdn.example.org:80/a.png") == "http://cdn.example.org:80/a.png"
        assert u("https://cdn.example.org:80/a.png") == ""
        assert u("https://cdn.example.org:99999/a.png") == ""
        assert u("ftp://cdn.example.org/a.png") == ""
        assert u("data:image/png;base64,AAAA") == ""
        assert u(None) == "" and u(42) == "" and u("") == ""
        assert u("https://cdn.example.org/a.png?x=1#y") == "https://cdn.example.org/a.png?x=1#y"
        # Une arobase APRES l'autorite (chemin) n'est pas un identifiant.
        path_at = "https://cdn.example.org/a.png/" + AT + "x"
        assert u(path_at) == path_at
    finally:
        h.close()


def test_apercu_sans_requete_supplementaire():
    h = Routed([site(1)], routes={"s001.example.org": profile_with(
        fixture("profil_og.html"), fixture("absent_generique.html"))})
    try:
        found = run(h)
        assert len(previews(found)) == 3
        assert len(h.pages("s001.example.org")) == 2           # page + contre-verification
        assert h.per_host["s001.example.org"] == 3              # + robots.txt
        assert set(h.per_host) == {"s001.example.org"}          # jamais l'hote de l'image
    finally:
        h.close()


def test_apercu_seulement_page_de_profil():
    api = site(1, uri_pretty="https://www.example.org/membres/{account}")
    same = site(2, uri_pretty="https://s002.example.org/u/{account}")
    body = fixture("profil_og.html")
    h = Routed([api, same], routes={"s001.example.org": profile_with(body),
                                    "s002.example.org": profile_with(body)})
    try:
        found = run(h)
        assert len(split(found)[0]) == 2
        assert preview_of(found, "Site 001") == {}               # adresse lue != page du profil
        assert len(preview_of(found, "Site 002")) == 3           # uri_pretty == uri_check
        m = pymod(h)
        assert m.wants_preview(rule_of(m, 1, uri_pretty=api["uri_pretty"])) is False
        assert m.wants_preview(rule_of(m, 2, uri_pretty=same["uri_pretty"])) is True
        assert m.wants_preview(rule_of(m)) is True
    finally:
        h.close()


def test_apercu_corps_json_ignore():
    body = json.dumps({"login": TARGET, "marqueur": E_MARK,
                       "html": '<meta property="og:title" content="Alex Martin">'})

    def answer(r: httpx.Request) -> httpx.Response:
        if TARGET in str(r.url):
            return httpx.Response(200, headers={"content-type": "application/json"},
                                  content=body.encode("utf-8"))
        return page(404, M_MARK)

    h = Routed([site(1)], routes={"s001.example.org": answer})
    try:
        found = run(h)
        assert len(split(found)[0]) == 1 and previews(found) == []
        m = pymod(h)
        rule = rule_of(m)
        assert m.extract_preview(body, "application/json", rule, TARGET) is None
        assert m.extract_preview(body, "", rule, TARGET) is None        # ne commence pas par <
        html_body = '  <meta property="og:title" content="Alex Martin">'
        assert m.extract_preview(html_body, "", rule, TARGET).name == "Alex Martin"
        assert m.extract_preview(html_body, "application/xhtml+xml", rule, TARGET).name \
            == "Alex Martin"
        assert m.extract_preview(html_body, "text/plain", rule, TARGET) is None
    finally:
        h.close()


def test_balise_apres_head_ignoree():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        og = '<meta property="og:title" content="{}">'
        assert m.page_tags("<html><head><title>T</title></head><body>" + og.format("Apres")
                           + "</body>") == {"title": ["T"]}
        assert m.page_tags("<html><head ></HEAD >" + og.format("Apres")) == {}
        limit = m.PREVIEW_HEAD_SCAN
        assert limit == 131_072
        far = "<html><head>" + "x" * limit + og.format("Trop loin")
        assert m.page_tags(far) == {}
        near = "<html><head>" + "x" * (limit - 200) + og.format("Juste avant")
        assert m.page_tags(near) == {"og:title": ["Juste avant"]}
        # Corps de 512 Kio : seul le debut est lu.
        big = "<html><head>" + og.format("Alex") + "</head><body>" + "y" * (512 * 1024)
        assert m.page_tags(big) == {"og:title": ["Alex"]}
    finally:
        h.close()


def test_page_tags_lecture_des_attributs():
    h = Routed([site(1)])
    try:
        m = pymod(h)
        body = (
            "<html><head>"
            '<meta property="og:title" content="a > b">'               # « > » entre guillemets
            "<meta property='og:description' content='Bio &eacute;crite'>"
            "<meta property=og:image content=https://cdn.example.org/a.png>"
            '<META NAME="Twitter:Title" CONTENT="Haut de casse">'
            '<meta name="description" property="og:image:url" '
            'content="https://cdn.example.org/b.png"/>'
            '<meta name="twitter:image">'                              # sans content
            '<meta property="og:locale" content="fr_FR">'              # cle non suivie
            '<meta property="og:title" content="x" <broken>'           # mal formee
            '<!-- <meta property="og:title" content="commentaire"> -->'
            "<script>'<meta property=\"og:title\" content=\"script\">'</script>"
            '<meta property="og:title" content="deuxieme">'
            "</head></html>"
        )
        assert m.page_tags(body) == {
            "og:title": ["a > b", "deuxieme"],
            "og:description": ["Bio écrite"],
            "og:image": ["https://cdn.example.org/a.png"],
            "twitter:title": ["Haut de casse"],
            "og:image:url": ["https://cdn.example.org/b.png"],
        }
        many = "<head>" + "".join(
            f'<meta property="og:image" content="https://cdn.example.org/{i}.png">'
            for i in range(20))
        assert len(m.page_tags(many)["og:image"]) == m.PREVIEW_MAX_VALUES == 8
        # Script jamais ferme : la lecture s'arrete la.
        assert m.page_tags('<head><script>x<meta property="og:title" content="z">') == {}
        assert m.page_tags("") == {} and m.page_tags(None) == {}
        assert m.is_html("text/html; charset=utf-8", "")
        assert not m.is_html("application/json", "<a>")
    finally:
        h.close()


def test_apercu_rapide():
    """Pur calcul sur 128 Kio au plus : borne large, pas de test fragile."""
    h = Routed([site(1)])
    try:
        m = pymod(h)
        rule = rule_of(m)
        size = 512 * 1024
        names = "Nom " * 1000

        def fill(prefix: str, chunk: str) -> str:
            return prefix + chunk * (size // len(chunk) + 1)

        bodies = [
            fixture("profil_og.html") + "z" * size,
            fill("<html><head>", '<meta property="og:title" content="' + "a" * 60),
            fill("<html><head>", "<meta "),
            fill("<html><head><!--", '<meta property="og:title" content="x">'),
            fill("<html><head><title>", "t"),
            fill("<html><head>", "<" * 1000 + " "),
            fill("<html><head>", "<meta a=b c=\"d\" e='f' "),
            fill("<html><head>", f'<meta property="og:title" content="{names}">'),
            fill("<html><head>", "&#x202e;&amp;"),
        ]
        for body in bodies:
            assert len(body) >= size - 64, body[:40]
            t0 = time.perf_counter()
            m.extract_preview(body, "text/html", rule, TARGET)
            tags = m.page_tags(body)
            m._site_preview(tags, rule, TARGET, tags, "zq" + "a" * 14)
            assert time.perf_counter() - t0 < 0.5, body[:40]
    finally:
        h.close()


def test_ordre_resultats_synthese_puis_apercus():
    body = fixture("profil_og.html")
    h = Routed([site(i) for i in (1, 2, 3)],
               routes={f"s00{i}.example.org": profile_with(body) for i in (1, 2, 3)})
    try:
        found = run(h)
        fields = [f.field for f in found]
        cut = fields.index("lookup_summary")
        assert fields.count("lookup_summary") == 1
        assert cut == 6 and set(fields[:cut]) == {"profile_url", "site_category"}
        assert len(fields[cut + 1:]) == 9 and set(fields[cut + 1:]) == set(PREVIEW_FIELDS)
        hit_order = [f.site for f in found[:cut] if f.field == "profile_url"]
        assert [f.site for f in found[cut + 1:]] == [s for s in hit_order for _ in range(3)]
    finally:
        h.close()


def test_plafond_150_les_apercus_ne_coupent_jamais_un_resultat():
    """F4 : 150 resultats x 5 lignes + synthese = 751 lignes ; les 301
    premieres sont exactement les resultats et la synthese (le plafond de 500
    de l'application ne coupe que des apercus)."""
    sites = [site(i) for i in range(1, 171)]
    body = fixture("profil_og.html")
    h = Routed(sites, default=profile_with(body))
    try:
        found = run(h)
        assert len(found) == 751
        head, tail = found[:301], found[301:]
        assert [f.field for f in head].count("profile_url") == 150
        assert [f.field for f in head].count("site_category") == 150
        assert head[-1].field == "lookup_summary"
        assert len(tail) == 450 and {f.field for f in tail} == set(PREVIEW_FIELDS)
    finally:
        h.close()


def test_verification_confirme_ou_a_verifier():
    from core.engine import _finding_to_dict

    def counter_500(r: httpx.Request) -> httpx.Response:
        return page(200, E_MARK) if TARGET in str(r.url) else page(500, "panne")

    h = Routed([site(1), site(2)], routes={"s002.example.org": counter_500})
    try:
        found = run(h)
        profiles, cats, summary = split(found)
        verdicts = {(f.site, f.field): f.verification for f in profiles + cats}
        assert verdicts == {("Site 001", "profile_url"): "confirmed",
                            ("Site 001", "site_category"): "confirmed",
                            ("Site 002", "profile_url"): "unchecked",
                            ("Site 002", "site_category"): "unchecked"}
        assert summary[0].verification == ""
        assert "verification" not in _finding_to_dict(summary[0])
        assert _finding_to_dict(profiles[0])["verification"] in ("confirmed", "unchecked")
    finally:
        h.close()


def test_apercu_sans_contre_verification():
    """Contre-verification sautee (apres 50 s) : apercu rendu quand meme,
    filtre par les seules regles du nom du site et du pseudo."""
    now = [0.0]
    body = head_page(("og:title", "Site 001"),
                     ("og:description", "Le réseau des passionnés de randonnée."),
                     title="Alex Martin · Site 001")

    def first(request: httpx.Request) -> httpx.Response:
        now[0] = 51.0
        return page(200, body)

    h = Routed([site(1)], routes={"s001.example.org": first})
    h.module.clock = lambda: now[0]
    try:
        found = run(h)
        assert len(h.pages("s001.example.org")) == 1
        assert preview_of(found) == {
            "profile_display_name": "Alex Martin",
            "profile_bio": "Le réseau des passionnés de randonnée.",
        }
        assert {f.verification for f in found if f.field != "lookup_summary"} == {"unchecked"}
    finally:
        h.close()


def test_apercu_jamais_au_prix_du_resultat(monkeypatch):
    """Une erreur dans la lecture de l'apercu ne fait jamais perdre le resultat."""
    h = Routed([site(1), site(2)], routes={
        "s001.example.org": profile_with(fixture("profil_og.html")),
        "s002.example.org": profile_with(fixture("profil_og.html"))})
    try:
        m = pymod(h)

        def boom(*_a: Any, **_k: Any) -> Any:
            raise RuntimeError("panne inventee")

        monkeypatch.setattr(m, "page_tags", boom)
        found = run(h)
        assert len(split(found)[0]) == 2 and previews(found) == []
        monkeypatch.undo()
        monkeypatch.setattr(m, "select_preview", boom)
        found = run(h)
        assert len(split(found)[0]) == 2 and previews(found) == []
    finally:
        h.close()


# ------------------------------------------------- seconde relecture (P1)

def test_apercu_meme_trafic_avec_ou_sans_lecture(monkeypatch):
    """Preuve « aucune requete de plus » : les memes sites, avec et sans la
    lecture de l'apercu, envoient exactement les memes requetes (memes
    adresses, memes hotes, meme nombre) ; l'hote des images n'est jamais
    contacte."""
    sites = [site(i) for i in (1, 2, 3)]
    routes = {
        "s001.example.org": profile_with(fixture("profil_og.html"), fixture("absent_generique.html")),
        "s002.example.org": profile_with(fixture("profil_twitter.html")),
        "s003.example.org": profile_with(fixture("profil_title.html"), canary_status=500),
    }

    def traffic(extract: bool) -> tuple[list, Counter, list]:
        h = Routed(sites, routes=routes)
        try:
            if not extract:
                monkeypatch.setattr(pymod(h), "page_tags", lambda body: {})
            found = run(h)
            sent = sorted((r.method, str(r.url).replace(TARGET, "<cible>"))
                          for r in h.requests if TARGET in str(r.url))
            canaries = sorted(r.url.host for r in h.requests if TARGET not in str(r.url))
            return sent + [("canaries", c) for c in canaries], Counter(h.per_host), found
        finally:
            monkeypatch.undo()
            h.close()

    with_sent, with_hosts, with_found = traffic(True)
    without_sent, without_hosts, without_found = traffic(False)
    assert len(previews(with_found)) >= 6 and previews(without_found) == []
    assert with_sent == without_sent
    assert with_hosts == without_hosts
    assert set(with_hosts) == {host_of(e) for e in sites}           # jamais cdn.example.org
    assert sum(with_hosts.values()) == 3 * 3                         # page + temoin + robots
    # Meme resultats, memes verdicts : l'apercu n'ajoute que ses propres lignes.
    # (Tri : l'ordre des resultats suit l'ordre d'arrivee des fils.)
    strip = sorted((f.site, f.field, f.value, f.verification) for f in with_found
                   if f.field not in PREVIEW_FIELDS and f.field != "lookup_summary")
    assert len(strip) == 6
    assert strip == sorted((f.site, f.field, f.value, f.verification) for f in without_found
                           if f.field != "lookup_summary")


def test_apercu_titre_hostile_reste_lineaire():
    """Page hostile : un titre de milliers de mots d'une lettre. La regle « le
    site en mots entiers » ne depend plus de la longueur du nom du site (avant :
    une boucle par mot de depart et par lettre du nom, puis les mots normes a
    nouveau pour chaque nom du site : 0,3 a 0,9 s par page mesures)."""
    h = Routed([site(1)])
    try:
        m = pymod(h)
        # 2 000 mots de deux lettres ; les noms cherches SONT dans le texte
        # norme mais jamais entre deux limites de mots (ils commencent au
        # milieu d'un mot) : le tri rapide ne les ecarte pas.
        part = " ".join(["ab", "cd", "ef", "gh", "ij"] * 400)
        joined = "abcdefghij" * 400

        def cost(word_tokens: frozenset) -> float:
            best = float("inf")
            for _ in range(5):
                t0 = time.perf_counter()
                for _ in range(5):
                    assert m._names_site(part, frozenset(), word_tokens) is False
                best = min(best, time.perf_counter() - t0)
            return best

        short = cost(frozenset({joined[1:4]}))
        long_names = cost(frozenset({joined[1:61], joined[3:64], joined[5:67]}))
        assert long_names < 3 * short, (long_names, short)
        # Meme sens qu'avant : suite de mots entiers seulement.
        assert m._has_word_run("Steam Community", "steamcommunity")
        assert m._has_word_run("a b c d", "bcd") and not m._has_word_run("ab cd", "bc")
        assert not m._has_word_run("Caroline", "line") and not m._has_word_run("", "line")
    finally:
        h.close()


def test_apercu_nom_egal_au_pseudo_cherche_avant_nettoyage():
    """Decision 4 avec strip_bad_char : le site retire « . » du pseudo
    (adresse en « alexmartin »), mais la carte montre le pseudo cherche
    « alex.martin » ; un nom affiche egal a l'un OU l'autre est retire."""
    target = "alex.martin"

    def answer(body: str) -> Answer:
        def handle(r: httpx.Request) -> httpx.Response:
            if "alexmartin" in str(r.url):
                return page(200, body)
            return page(404, f"<p>{M_MARK}</p>")
        return handle

    routes = {
        "s001.example.org": answer(head_page(("og:title", "Alex.Martin"))),
        "s002.example.org": answer(head_page(("og:title", AT + "alexmartin"))),
        "s003.example.org": answer(head_page(("og:title", f"{target} · Alex Martin"))),
        "s004.example.org": answer(head_page(title=f"Alex Martin ({AT}{target}) · Site 004")),
    }
    h = Routed([site(i, strip_bad_char=".") for i in range(1, 5)], routes=routes)
    try:
        found = run(h, target)
        assert len(split(found)[0]) == 4
        assert {f.url for f in split(found)[0]} == {
            f"https://s00{i}.example.org/u/alexmartin" for i in range(1, 5)}
        assert preview_of(found, "Site 001") == {}
        assert preview_of(found, "Site 002") == {}
        assert preview_of(found, "Site 003") == {"profile_display_name": "Alex Martin"}
        assert preview_of(found, "Site 004") == {"profile_display_name": "Alex Martin"}
        m = pymod(h)
        rule = rule_of(m, 1, strip_bad_char=".")
        assert m.filter_preview(m.ProfilePreview(name="ALEX.MARTIN"), None, frozenset(), rule,
                                "alexmartin", target).name == ""
        # Sans le pseudo cherche, seul le pseudo nettoye compte (comportement d'avant).
        assert m.filter_preview(m.ProfilePreview(name="alex.martin"), None, frozenset(), rule,
                                "alexmartin").name == "alex.martin"
    finally:
        h.close()


def test_apercu_vrais_noms_gardes():
    """Les filtres ne retirent pas un vrai nom : nom qui contient le nom du site
    dans un mot, ecritures non latines, droite-a-gauche, emoji."""
    h = Routed([site(1)])
    try:
        m = pymod(h)
        steam = rule_of(m, 9, name="Steam", uri_check="https://steam.example.org/u/{account}")
        keep = m._preview_filter(None, frozenset(), steam, TARGET, TARGET)
        for title, name in (
            ("Steamboat Willie | Steam", "Steamboat Willie"),
            ("Александр Пушкин · Steam", "Александр Пушкин"),
            ("李小龙 - Steam", "李小龙"),
            ("محمد علي | Steam", "محمد علي"),
            ("‫שרה כהן‬ — Steam", "שרה כהן"),
            ("🦊 Renarde · Steam", "🦊 Renarde"),
            ("🦊 | Steam", "🦊"),
            ("Pseudo Cherche · Steam", "Pseudo Cherche"),
        ):
            got = m.preview_candidates({"og:title": [title]}, steam, TARGET, TARGET)[0]
            assert got == [name], title
            assert keep(m.ProfilePreview(name=name)).name == name, title
        # Le seul nom du site, ou un emoji seul egal au temoin, restent retires.
        assert m.preview_candidates({"og:title": ["Steam"]}, steam, TARGET)[0] == []
        witness = m._preview_filter(None, frozenset({"🦊"}), steam, TARGET)
        assert witness(m.ProfilePreview(name="🦊")).name == ""
    finally:
        h.close()


def test_apercu_nom_garde_quand_le_titre_nomme_le_site():
    """Le site en fin ou en tete de titre (separateur ou liaison « on / sur /
    auf / na / arobase ») est retire sans perdre le nom ; un « (arobase-pseudo) »
    final aussi, quel que soit le pseudo affiche. Reste ecarte : une valeur qui
    n'est QUE le site, ou qui le nomme au milieu d'une phrase."""
    h = Routed([site(1), site(2), site(3)], routes={
        "s001.example.org": profile_with(head_page(("og:title", "Alex Martin on Site 001"))),
        "s002.example.org": profile_with(head_page(
            ("og:title", "Camille Rousseau (" + AT + "camille) · Site 002"))),
        "s003.example.org": profile_with(head_page(("og:title", "Site 003"))),
    })
    try:
        found = run(h)
        assert preview_of(found, "Site 001") == {"profile_display_name": "Alex Martin"}
        assert preview_of(found, "Site 002") == {"profile_display_name": "Camille Rousseau"}
        assert preview_of(found, "Site 003") == {}
        m = pymod(h)
        pix = rule_of(m, 9, name="Pixelia", uri_check="https://pixelia.example.org/u/{account}")
        for title, name in (
            ("Alex Martin on Pixelia", "Alex Martin"),
            ("Alex Martin sur Pixelia", "Alex Martin"),
            ("Alex Martin auf Pixelia", "Alex Martin"),
            ("Alex Martin na Pixelia", "Alex Martin"),
            ("Alex Martin " + AT + " Pixelia", "Alex Martin"),
            ("Alex Martin (" + AT + "alex) · Pixelia", "Alex Martin"),
            ("Alex Martin (" + AT + "alex" + AT + "social.example.org) - Pixelia", "Alex Martin"),
            ("Alex Martin | Pixelia", "Alex Martin"),
            ("Alex Martin - Pixelia", "Alex Martin"),
            ("Pixelia: Alex Martin", "Alex Martin"),
            ("Alex Martin|Pixelia", "Alex Martin"),
            (TARGET + " (Alex Martin) · Pixelia", "Alex Martin"),
            ("Alex Martin on Pixelia Community", "Alex Martin"),
            ("Notes on Life on Pixelia", "Notes on Life"),
            ("Anna Na · Pixelia", "Anna Na"),
        ):
            assert m.strip_site_parts(title, pix, TARGET) == name, title
            assert m.preview_candidates({"og:title": [title]}, pix, TARGET)[0] == [name], title
        for title in ("Pixelia", "pixelia.example.org", "PIXELIA · Pixelia", "on Pixelia",
                      "Join Pixelia today", "Pixelia on Pixelia", TARGET + " on Pixelia",
                      AT + TARGET + " · Pixelia"):
            assert m.strip_site_parts(title, pix, TARGET) == "", title
    finally:
        h.close()


def test_apercu_label_d_hote_generique_egalite_seulement():
    """Premier label d'un sous-domaine (« linux », « community », « support ») :
    il ne retire qu'une valeur egale a lui seul, jamais un vrai nom qui le
    contient. Le nom du site et l'hote gardent la regle des mots entiers."""
    h = Routed([site(1)])
    try:
        m = pymod(h)
        for label, real in (("linux", "Léa Linux"), ("community", "Jean Community"),
                            ("support", "Ana Support")):
            rule = rule_of(m, 9, name="Trailbook",
                           uri_check=f"https://{label}.trailbook.example.org/u/{{account}}")
            assert m.strip_site_parts(f"{real} | Trailbook", rule, TARGET) == real
            assert m.strip_site_parts(real, rule, TARGET) == real
            assert m.filter_preview(m.ProfilePreview(name=real, bio=real), None, frozenset(),
                                    rule, TARGET) == m.ProfilePreview(name=real, bio=real)
            # Le label seul, le nom du site, l'hote : retires.
            for generic in (label.capitalize(), f"{label.upper()} · Trailbook",
                            "Trailbook Community Hub", f"{label}.trailbook.example.org"):
                assert m.strip_site_parts(generic, rule, TARGET) == "", generic
            assert m.filter_preview(m.ProfilePreview(name=label, bio=label.upper()), None,
                                    frozenset(), rule, TARGET) == m.ProfilePreview()
    finally:
        h.close()
