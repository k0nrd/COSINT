"""Correctifs de la revue 3 (moteur Python) : slug embarque reserve, detecteur
de blocage lu depuis le manifeste, budget temps par module, validation de la
cible avant la sonde, compteur de troncature, plafond de taille HTTP, rapport
partiel, defauts des modules embarques. Tout est hors ligne."""
from __future__ import annotations

import gzip
import inspect
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

import core.http as http_mod
import core.registry as registry_mod
from core.engine import INTERRUPTED_ERROR, Engine, _DefaultBlockedDetector
from core.http import (
    ResponseTooLarge,
    RobotsViolation,
    make_http_client,
    make_rate_bucket,
)
from core.module_base import BlockedReason, ModuleStatus, Target, TransientError
from core.registry import Registry
from core.sdk.testing import ModuleHarness, module_harness

COSINT_ROOT = Path(__file__).resolve().parent.parent
MODULES = COSINT_ROOT / "modules"
PUBLIC = ["93.184.216.34"]


class _Cache:
    def namespace(self, ns):
        return self

    def get(self, k): return None
    def set(self, k, v, ttl_s): return None
    def delete(self, k): return None
    def has(self, k): return False


def _engine(roots: list[Path], handler=None, **kw) -> Engine:
    def factory(**fkw):
        if handler is not None:
            fkw["transport"] = httpx.MockTransport(handler)
            fkw["resolver"] = lambda h: PUBLIC
        return make_http_client(**fkw)
    return Engine(
        registry=Registry(modules_path=roots, dev_mode=False),
        http_client_factory=factory,
        rate_bucket_factory=make_rate_bucket,
        cache=_Cache(),
        translator=lambda s, **k: s,
        **kw,
    )


@pytest.fixture
def bundled_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    d = tmp_path / "bundled"
    d.mkdir()
    monkeypatch.setattr(registry_mod, "BUNDLED_MODULES_DIR", d.resolve())
    return d


@pytest.fixture
def user_dir(tmp_path: Path) -> Path:
    d = tmp_path / "user"
    d.mkdir()
    return d


# ============================================= 1. slug embarque reserve (R002)

@pytest.mark.parametrize("user_version", ["0.0.1", "1.0.0", "9.9.9"])
@pytest.mark.parametrize("user_first", [True, False])
def test_slug_embarque_reserve_quelle_que_soit_la_version(
        make_module, bodies, bundled_dir, user_dir, user_version, user_first) -> None:
    make_module("meme_slug", bodies["OK"], root=bundled_dir,
                manifest={"trust_tier": "bundled", "version": "1.0.0"})
    make_module("meme_slug", bodies["ERROR"], root=user_dir,
                manifest={"version": user_version})
    roots = [user_dir, bundled_dir] if user_first else [bundled_dir, user_dir]

    reg = Registry(modules_path=roots, dev_mode=False)
    records = [r for r in reg.discover_modules().values() if r.slug == "meme_slug"]
    assert [(r.trust_tier.value, r.version) for r in records] == [("bundled", "1.0.0")]

    entries = [e for e in reg.contract_list() if e["slug"] == "meme_slug"]
    declared = [e for e in entries if e["state"] == "declared"]
    refused = [e for e in entries if e["state"] == "refused"]
    assert len(declared) == 1 and declared[0]["trust_tier"] == "bundled"
    assert len(refused) == 1 and refused[0]["version"] == user_version
    issue = refused[0]["issues"][0]
    assert issue["code"] == "R002" and issue["severity"] == "error"
    assert "meme_slug" in issue["message"] and "embarque" in issue["message"]

    # Le lookup n'execute qu'UN module sous ce slug : l'embarque.
    report = _engine(roots).run(Target(kind="username", value="a"))
    outs = [o for o in report.outcomes if o.slug == "meme_slug"]
    assert [(o.trust_tier, o.status.value) for o in outs] == [("bundled", "ok")]


def test_deux_versions_locales_du_meme_slug_une_seule_execution(
        make_module, bodies, tmp_path) -> None:
    a, b = tmp_path / "a", tmp_path / "b"
    make_module("doublon", bodies["ERROR"], root=a, manifest={"version": "0.1.0"})
    make_module("doublon", bodies["OK"], root=b, manifest={"version": "0.10.0"})
    report = _engine([a, b]).run(Target(kind="username", value="a"))
    assert [(o.slug, o.version, o.status.value) for o in report.outcomes] == [
        ("doublon", "0.10.0", "ok")]


def test_slug_libre_non_embarque_reste_accepte(make_module, bundled_dir, user_dir) -> None:
    make_module("embarque", root=bundled_dir, manifest={"trust_tier": "bundled"})
    make_module("perso", root=user_dir)
    reg = Registry(modules_path=[bundled_dir, user_dir], dev_mode=False)
    assert sorted(r.slug for r in reg.discover_modules().values()) == ["embarque", "perso"]
    assert all(e["state"] == "declared" for e in reg.contract_list())


# ============================================= 7. detecteur de blocage

def _resp(status: int, text: str = "", **headers: str) -> SimpleNamespace:
    return SimpleNamespace(status_code=status, text=text,
                           headers={k.replace("_", "-"): v for k, v in headers.items()})


def test_retry_after_seul_sur_200_n_est_pas_un_blocage() -> None:
    d = _DefaultBlockedDetector()
    assert d.classify(_resp(200, "ok " * 300, retry_after="5")) is None
    assert d.classify(_resp(503, "x" * 600, retry_after="5")) == BlockedReason.RATE_LIMIT
    assert d.classify(_resp(429, "x" * 600)) == BlockedReason.RATE_LIMIT


def test_texte_cloudflare_dans_un_200_n_est_pas_un_blocage() -> None:
    d = _DefaultBlockedDetector()
    bio = "Bio: just a moment, I work at Cloudflare. " + "x" * 600
    assert d.classify(_resp(200, bio)) is None
    assert d.classify(_resp(403, bio)) == BlockedReason.CLOUDFLARE
    assert d.classify(_resp(503, bio)) == BlockedReason.CLOUDFLARE


def test_signaux_du_manifeste_honores_sur_statut_declare() -> None:
    signals = SimpleNamespace(http_status=[503], body_markers=["Acces Suspendu"],
                              headers_contains={"X-Wall": "Deny"})
    d = _DefaultBlockedDetector(signals)
    long = "x" * 600
    # marqueur de corps declare + statut declare
    assert d.classify(_resp(503, long + " acces suspendu")) == BlockedReason.WALL_403
    # en-tete declare + statut declare
    assert d.classify(_resp(503, long, x_wall="DENY-all")) == BlockedReason.WALL_403
    # memes signaux sur un statut non declare : pas un blocage
    assert d.classify(_resp(200, long + " acces suspendu", x_wall="deny")) is None
    assert d.classify(_resp(404, long + " acces suspendu")) is None
    # statut declare sans aucun signal : pas un blocage
    assert d.classify(_resp(503, long)) is None
    # sans manifeste, ces signaux ne sont pas connus
    assert _DefaultBlockedDetector().classify(_resp(503, long + " acces suspendu")) is None


def test_marqueur_captcha_du_manifeste() -> None:
    d = _DefaultBlockedDetector(SimpleNamespace(
        http_status=[403], body_markers=["captcha"], headers_contains={}))
    assert d.classify(_resp(403, "x" * 600 + " please solve the CAPTCHA")) == BlockedReason.CAPTCHA


def test_harness_lit_les_signaux_du_manifeste_du_module() -> None:
    with module_harness(module_root=MODULES / "mastodon_profile") as h:
        r = _resp(503, "x" * 600 + " <div>captcha</div>")
        assert h.ctx.is_blocked(r) == BlockedReason.CAPTCHA
        assert h.ctx.is_blocked(_resp(200, "x" * 600 + " captcha")) is None


# ============================================= 7. budget temps par module

def test_budget_temps_par_module_impose(make_module, mods_dir, bodies) -> None:
    make_module("lent_mod", bodies["SLOW"], manifest={"rate": {"per_target_timeout_s": 1}})
    make_module("ok_mod", bodies["OK"])
    t0 = time.monotonic()
    report = _engine([mods_dir], global_timeout_s=25.0).run(Target(kind="username", value="a"))
    elapsed = time.monotonic() - t0
    by = {o.slug: o for o in report.outcomes}
    assert by["lent_mod"].status.value == "error"
    assert by["lent_mod"].error == "timeout (budget du module: 1 s)"
    assert by["ok_mod"].status.value == "ok"
    assert elapsed < 15.0  # le budget global (25 s) n'a pas ete attendu


PARTIAL_THEN_SLOW_MODULE = '''
import time

from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        yield Finding(
            site="example.org", url="https://example.org/x", field="profile_url",
            value="https://example.org/x", confidence=0.6, source="",
            fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"x"),
            confidence_breakdown={"test": 0.6},
        )
        time.sleep(30)
'''


def test_budget_par_module_conserve_les_findings_deja_produits(make_module, mods_dir) -> None:
    make_module("demi_mod", PARTIAL_THEN_SLOW_MODULE,
                manifest={"rate": {"per_target_timeout_s": 1}})
    seen: list[dict] = []
    report = _engine([mods_dir], global_timeout_s=25.0,
                     on_partial_report=lambda r: seen.append(r.to_dict())
                     ).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert (o.status.value, o.error) == ("error", "timeout (budget du module: 1 s)")
    assert [f.source for f in o.findings] == ["demi_mod@0.1.0"]
    # l'abandon du module est aussi visible dans le rapport partiel
    assert seen[-1]["outcomes"][0]["error"] == "timeout (budget du module: 1 s)"
    assert seen[-1]["outcomes"][0]["findings_count"] == 1


def test_wayback_tient_dans_son_budget() -> None:
    with module_harness(module_root=MODULES / "wayback_snapshots") as h:
        mod = sys.modules[type(h.module).__module__]
        budget = h.module.manifest.rate.per_target_timeout_s
        assert mod.RUN_BUDGET_S < budget
        assert mod.AVAILABLE_TIMEOUT_S + mod.CDX_TIMEOUT_S <= mod.RUN_BUDGET_S
        # budget epuise : plus aucune requete CDX, signalee comme indisponible
        with pytest.raises(mod._CdxUnavailable):
            mod._cdx_timeout(time.monotonic() + mod.MIN_REQUEST_S / 2)
        left = mod._cdx_timeout(time.monotonic() + 10.0)
        assert 0 < left <= 10.0
        assert mod._cdx_timeout(time.monotonic() + 500.0) == mod.CDX_TIMEOUT_S


# ============================================= 8. cible validee avant la sonde

PROBING_MODULE = '''
from core.sdk import BaseModule, Finding, ModuleStatus


class Module(BaseModule):
    def accepts_target(self, target):
        %s

    def probe(self, ctx):
        ctx.http_session.head("https://example.org/")
        return ModuleStatus.OK

    def run(self, target, ctx):
        yield Finding(
            site="example.org", url="https://example.org/x", field="profile_url",
            value="https://example.org/x", confidence=0.6, source="",
            fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"x"),
            confidence_breakdown={"test": 0.6},
        )
'''


def _count_handler(calls: list[str]):
    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        return httpx.Response(404 if req.url.path == "/robots.txt" else 200)
    return handler


def test_cible_refusee_hors_ligne_aucune_requete(make_module, mods_dir) -> None:
    make_module("tri_mod", PROBING_MODULE % 'return target.value != "refuse"')
    calls: list[str] = []
    o = _engine([mods_dir], _count_handler(calls)).run(
        Target(kind="username", value="refuse")).outcomes[0]
    assert (o.status.value, o.error, o.findings) == ("empty", None, [])
    assert calls == []  # ni sonde ni run

    calls.clear()
    o = _engine([mods_dir], _count_handler(calls)).run(
        Target(kind="username", value="alice")).outcomes[0]
    assert o.status.value == "ok" and len(o.findings) == 1
    assert "/" in calls  # cible acceptee : la sonde a bien lieu


def test_accepts_target_en_erreur_suit_le_chemin_normal(make_module, mods_dir) -> None:
    make_module("casse_mod", PROBING_MODULE % 'raise RuntimeError("boum")')
    calls: list[str] = []
    o = _engine([mods_dir], _count_handler(calls)).run(
        Target(kind="username", value="alice")).outcomes[0]
    assert o.status.value == "ok" and "/" in calls


@pytest.mark.parametrize("slug, kind, bad, good", [
    ("bluesky_profile", "social", "http://[x", "jay.bsky.team"),
    ("devto_profile", "username", "http://[x", "ben"),
    ("gravatar_profile", "email", "   ", "a@example.org"),
    ("keybase_profile", "username", "http://[x/keybase.io/", "chris"),
    ("hibp_breach_catalog", "domain", "http://[x", "adobe.com"),
])
def test_modules_embarques_refusent_la_cible_sans_requete(slug, kind, bad, good) -> None:
    with module_harness(module_root=MODULES / slug) as h:
        assert h.module.accepts_target(Target(kind=kind, value=bad)) is False
        assert h.module.accepts_target(Target(kind=kind, value=good)) is True
        # 10 : plus de ValueError "Invalid IPv6 URL" -> aucun finding, aucune requete
        assert h.run(bad, kind) == []
        assert h.requests == []


class _RedirectingHarness(ModuleHarness):
    """La racine du site redirige hors scope (ScopeViolation dans la sonde)."""

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        return httpx.Response(302, headers={"location": "https://hors-scope.example.net/"})


@pytest.mark.parametrize("slug", [
    "bluesky_profile", "devto_profile", "gravatar_profile",
    "hibp_breach_catalog", "mastodon_profile", "keybase_profile",
])
def test_sonde_redirigee_hors_scope_degradee_pas_d_exception(slug) -> None:
    h = _RedirectingHarness(MODULES / slug)
    try:
        assert h.module.probe(h.ctx) == ModuleStatus.DEGRADED
        assert len(h.requests) == 1
    finally:
        h.close()


# ============================================= 9. troncature et taille HTTP

MANY_MODULE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        for i in range(1007):
            yield Finding(
                site="example.org", url="https://example.org/%d" % i,
                field="profile_url", value="https://example.org/%d" % i,
                confidence=0.6, source="", fetched_at=ctx.now(),
                raw_evidence=Finding.evidence_hash(b"x"),
                confidence_breakdown={"test": 0.6},
            )
'''


def test_compteur_de_troncature_par_module(make_module, mods_dir, bodies) -> None:
    make_module("bavard_mod", MANY_MODULE)
    make_module("ok_mod", bodies["OK"])
    report = _engine([mods_dir]).run(Target(kind="username", value="a"))
    by = {o.slug: o for o in report.outcomes}
    assert len(by["bavard_mod"].findings) == 1000
    assert by["bavard_mod"].truncated == 7
    assert by["ok_mod"].truncated == 0
    as_dict = {o["slug"]: o for o in report.to_dict()["outcomes"]}
    assert as_dict["bavard_mod"]["truncated"] == 7
    assert as_dict["ok_mod"]["truncated"] == 0


def _client(handler, *, robots=True):
    return make_http_client(
        allowed_hosts=frozenset({"example.org"}),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
        respect_robots=robots,
        transport=httpx.MockTransport(handler),
        resolver=lambda h: PUBLIC,
    )


def _chunks(total: int, size: int = 256):
    def gen():
        sent = 0
        while sent < total:
            n = min(size, total - sent)
            sent += n
            yield b"a" * n
    return gen()


def test_reponse_trop_volumineuse_annoncee(monkeypatch) -> None:
    monkeypatch.setattr(http_mod, "MAX_RESPONSE_BYTES", 1000)

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=b"a" * 5000)  # Content-Length: 5000
    with pytest.raises(ResponseTooLarge) as ei:
        _client(handler).get("https://example.org/gros")
    assert isinstance(ei.value, TransientError)  # => statut degraded, pas error
    assert "plafond 1000" in str(ei.value)


def test_reponse_trop_volumineuse_en_flux_sans_content_length(monkeypatch) -> None:
    monkeypatch.setattr(http_mod, "MAX_RESPONSE_BYTES", 1000)
    produced: list[int] = []

    def body():
        for chunk in _chunks(1_000_000):
            produced.append(len(chunk))
            yield chunk

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=body())
    with pytest.raises(ResponseTooLarge):
        _client(handler).get("https://example.org/flux")
    # lecture interrompue des le plafond : le corps n'a pas ete lu en entier
    assert sum(produced) < 20_000


def test_bombe_gzip_comptee_a_sa_taille_decodee(monkeypatch) -> None:
    monkeypatch.setattr(http_mod, "MAX_RESPONSE_BYTES", 1000)
    packed = gzip.compress(b"a" * 200_000)
    assert len(packed) < 1000

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=packed, headers={"content-encoding": "gzip"})
    with pytest.raises(ResponseTooLarge):
        _client(handler).get("https://example.org/bombe")


def test_reponse_sous_le_plafond_intacte(monkeypatch) -> None:
    monkeypatch.setattr(http_mod, "MAX_RESPONSE_BYTES", 1000)

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content="é".encode("utf-8") * 400,
                              headers={"content-type": "text/plain; charset=utf-8",
                                       "x-test": "1"})
    r = _client(handler).get("https://example.org/ok")
    assert r.status_code == 200 and r.text == "é" * 400
    assert r.content == "é".encode("utf-8") * 400 and r.headers["x-test"] == "1"


def test_robots_txt_volumineux_tronque_et_toujours_applique(monkeypatch) -> None:
    monkeypatch.setattr(http_mod, "MAX_ROBOTS_BYTES", 200)
    robots = b"User-agent: *\nDisallow: /prive\n" + b"# bourrage\n" * 5000

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(200, content=robots)
        return httpx.Response(200, text="ok")
    c = _client(handler)
    assert c.get("https://example.org/public").status_code == 200
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/prive/x")


# ============================================= 5. rapport partiel

def test_rapport_partiel_apres_chaque_module(make_module, mods_dir, bodies) -> None:
    make_module("ok_mod", bodies["OK"])
    make_module("lent_mod", bodies["SLOW"])
    seen: list[dict] = []
    report = _engine([mods_dir], global_timeout_s=3.0,
                     on_partial_report=lambda r: seen.append(r.to_dict())
                     ).run(Target(kind="username", value="a"))
    assert seen and all(s["partial"] is True for s in seen)
    # des le depart : tous les modules presents, marques interrompus
    assert {o["slug"]: (o["status"], o["error"]) for o in seen[0]["outcomes"]} == {
        "ok_mod": ("error", INTERRUPTED_ERROR), "lent_mod": ("error", INTERRUPTED_ERROR)}
    # un instantane contient le resultat d'ok_mod alors que lent_mod tourne encore
    mid = [s for s in seen if {o["slug"]: o["status"] for o in s["outcomes"]} == {
        "ok_mod": "ok", "lent_mod": "error"}]
    assert mid and len(mid[0]["outcomes"][[o["slug"] for o in mid[0]["outcomes"]]
                                           .index("ok_mod")]["findings"]) == 1
    # le rapport final n'est pas partiel
    assert report.partial is False and "partial" not in report.to_dict()


def test_callback_partiel_en_erreur_n_interrompt_pas_le_run(make_module, mods_dir) -> None:
    make_module("ok_mod")

    def boom(_report) -> None:
        raise OSError("disque plein")
    report = _engine([mods_dir], on_partial_report=boom).run(
        Target(kind="username", value="a"))
    assert report.outcomes[0].status.value == "ok"


def _env() -> dict[str, str]:
    env = dict(os.environ)
    env.update({"PYTHONPATH": str(COSINT_ROOT), "PYTHONUTF8": "1",
                "PYTHONIOENCODING": "utf-8", "NO_COLOR": "1",
                "PYTHONDONTWRITEBYTECODE": "1"})
    env.pop("UNIVERSAL_LOOKUP_MODULES_PATH", None)
    return env


def test_cli_processus_tue_laisse_un_rapport_partiel_lisible(
        make_module, mods_dir, bodies, tmp_path) -> None:
    """Le processus moteur meurt en plein run (module qui le tue, ou arret
    force) : le fichier --out contient deja les resultats des modules finis.

    Le rapport n'est ouvert qu'une fois, processus mort : sous Windows, le
    lire pendant que le moteur le remplace fait refuser l'ecriture, et
    l'instantane est perdu (echec intermittent constate le 2026-12-15).
    Signe attendu a la place : toutes les places sont prises (modules lents
    et ok_mod, lances par ordre de slug), donc suivant_mod ne demarre qu'une
    fois ok_mod fini ET son instantane ecrit (Engine._run_all : `changed()`
    precede le lancement suivant)."""
    places = inspect.signature(Engine.__init__).parameters["max_parallel"].default
    # Budget maximal (60 s) : aucun module lent ne finit ni n'est abandonne avant l'arret.
    lents = ["lent_mod", *(f"lent{i}_mod" for i in range(2, places))]
    for slug in (*lents, "suivant_mod"):
        make_module(slug, bodies["SLOW"], manifest={"rate": {"per_target_timeout_s": 60}})
    make_module("ok_mod", bodies["OK"])
    out_file = tmp_path / "rapport.json"
    proc = subprocess.Popen(
        [sys.executable, "-m", "cli.cosint", "lookup", "--target=alice", "--kind",
         "username", "--format", "json", "--out", str(out_file),
         "--modules-dir", str(mods_dir)],
        cwd=str(COSINT_ROOT), env=_env(),
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, encoding="utf-8",
    )
    assert proc.stderr is not None
    lignes: list[str] = []
    # Moteur bloque : arrete au bout de 50 s, ce qui ferme stderr et finit la boucle.
    garde = threading.Timer(50.0, proc.kill)
    garde.start()
    try:
        for ligne in proc.stderr:
            lignes.append(ligne.strip())
            if lignes[-1] == "[cosint] suivant_mod: running":
                break
        en_cours = proc.poll() is None
    finally:
        garde.cancel()
        proc.kill()
        proc.wait(timeout=10)
        proc.stderr.close()
    assert en_cours and lignes[-1] == "[cosint] suivant_mod: running", lignes
    assert lignes[-2] == "[cosint] ok_mod: ok", lignes
    # le fichier laisse sur disque est un JSON complet (ecriture atomique)
    report = json.loads(out_file.read_text(encoding="utf-8"))
    assert report["partial"] is True
    by = {o["slug"]: o for o in report["outcomes"]}
    assert len(by["ok_mod"]["findings"]) == 1
    for slug in (*lents, "suivant_mod"):
        assert (by[slug]["status"], by[slug]["error"]) == ("error", INTERRUPTED_ERROR)


def test_cli_rapport_final_non_partiel(capsys, make_module, mods_dir, tmp_path) -> None:
    from cli.cosint import main
    make_module("ok_mod")
    out_file = tmp_path / "rapport.json"
    rc = main(["lookup", "--target=alice", "--kind", "username", "--format", "json",
               "--out", str(out_file), "--modules-dir", str(mods_dir)])
    capsys.readouterr()
    report = json.loads(out_file.read_text(encoding="utf-8"))
    assert rc == 0 and "partial" not in report
    assert report["outcomes"][0]["truncated"] == 0
    assert not list(tmp_path.glob(".rapport.json.*"))


# ============================================= 10. defauts des modules

@pytest.mark.parametrize("value, expected", [
    ("x.gouv.fr", "x.gouv.fr"),
    ("www.impots.gouv.fr", "impots.gouv.fr"),
    ("a.b.asso.fr", "b.asso.fr"),
    ("user.github.io", "user.github.io"),
    ("deep.user.github.io", "user.github.io"),
    ("bucket.s3.amazonaws.com", "bucket.s3.amazonaws.com"),
    ("campus.univ.edu.au", "univ.edu.au"),
    ("gouv.fr", "gouv.fr"),            # le suffixe lui-meme : rendu tel quel
    ("news.bbc.co.uk", "bbc.co.uk"),   # regle existante conservee
    ("gist.github.com", "github.com"),
])
def test_rdap_domaine_enregistrable_sous_suffixe_public(value, expected) -> None:
    with module_harness(module_root=MODULES / "rdap_domain") as h:
        mod = sys.modules[type(h.module).__module__]
        assert mod.normalize_domain(value) == expected


@pytest.mark.parametrize("value, placeholder", [
    ("Acme Software Private Limited", False),
    ("Foo (Private) Ltd", False),
    ("Tata Pvt Ltd", False),
    ("REDACTED FOR PRIVACY", True),
    ("Private Person", True),
    ("Privacy Protect Private Limited", True),
    ("Private", True),
    ("Domains By Proxy, LLC", True),
])
def test_rdap_private_limited_n_est_pas_un_masquage(value, placeholder) -> None:
    with module_harness(module_root=MODULES / "rdap_domain") as h:
        mod = sys.modules[type(h.module).__module__]
        assert mod._is_placeholder(value) is placeholder


def test_phone_numero_possible_mais_invalide_confiance_basse() -> None:
    with module_harness(module_root=MODULES / "phone_parse") as h:
        # Plage Ofcom reservee aux fictions : longueur possible, non attribue.
        bad = {f.field: f for f in h.run("+44 7700 900123")}
        assert bad["valid"].value == "false"
        assert bad["phone"].value == "+447700900123"
        assert bad["phone"].confidence <= 0.5
        assert bad["international_format"].confidence <= 0.5
        assert bad["phone"].confidence_breakdown == {
            "possible_length_only": bad["phone"].confidence}
        good = {f.field: f for f in h.run("+33 1 42 68 53 00")}
        assert good["valid"].value == "true"
        assert good["phone"].confidence == 0.99
        assert good["international_format"].confidence == 0.99
