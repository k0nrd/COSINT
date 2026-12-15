"""Engine / registry : tiers, isolation sys.path, workdir, annulation, statuts."""
from __future__ import annotations

import dataclasses
import inspect
import json
import logging
import tempfile
import threading
from pathlib import Path

import httpx
import pytest

from core.engine import Engine, ModuleOutcome
from core.http import make_http_client, make_rate_bucket
from core.module_base import ModuleCancelled, Target
from core.registry import Registry


class _Cache:
    def namespace(self, ns):
        return self

    def get(self, k): return None
    def set(self, k, v, ttl_s): return None
    def delete(self, k): return None
    def has(self, k): return False


def make_engine(mods: Path, handler=None, **kw) -> Engine:
    def factory(**fkw):
        if handler is not None:
            fkw["transport"] = httpx.MockTransport(handler)
            fkw["resolver"] = lambda h: ["93.184.216.34"]
        return make_http_client(**fkw)
    return Engine(
        registry=Registry(modules_path=[mods], dev_mode=False),
        http_client_factory=factory,
        rate_bucket_factory=make_rate_bucket,
        cache=_Cache(),
        translator=lambda s, **k: s,
        **kw,
    )


def test_tier_declare_au_dessus_de_local_est_ramene(make_module, mods_dir) -> None:
    make_module("fake_bundled", manifest={"trust_tier": "bundled"})
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    recs = reg.discover_modules()
    rec = next(iter(recs.values()))
    assert rec.trust_tier.value == "local"
    entry = reg.contract_list()[0]
    assert entry["trust_tier"] == "local" and entry["state"] == "declared"
    assert any(i["code"] == "W010" and i["severity"] == "warning" for i in entry["issues"])


def test_exemption_bundled_perdue_apres_ramenage(make_module, mods_dir) -> None:
    make_module("fake_bundled", manifest={"trust_tier": "bundled", "robots_override": True})
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    assert reg.discover_modules() == {}
    entry = reg.contract_list()[0]
    assert entry["state"] == "refused"
    assert {i["code"] for i in entry["issues"]} >= {"W010", "L004"}


def test_isolation_sys_path_garde_site_packages_et_dlls(make_module, mods_dir) -> None:
    make_module("libs_mod", '''
import sqlite3
import xml.etree.ElementTree as ET

import bs4

from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        con = sqlite3.connect(":memory:")
        v = con.execute("select 41 + 1").fetchone()[0]
        t = ET.fromstring("<a>x</a>").text
        s = bs4.BeautifulSoup("<p>y</p>", "html.parser").p.text
        yield Finding(site="example.org", url="https://example.org/", field="profile_url",
                      value=f"{v}{t}{s}", confidence=0.5, source="", fetched_at=ctx.now(),
                      raw_evidence=Finding.evidence_hash(b"z"))
''')
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert o.status.value == "ok", o.error
    assert o.findings[0].value == "42xy"


def test_workdir_temporaire_supprime(make_module, mods_dir) -> None:
    make_module("wd_mod", '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        (ctx.workdir / "a.txt").write_text("x")
        yield Finding(site="example.org", url="https://example.org/", field="profile_url",
                      value=str(ctx.workdir), confidence=0.5, source="", fetched_at=ctx.now(),
                      raw_evidence=Finding.evidence_hash(b"z"))
''')
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    wd = Path(report.outcomes[0].findings[0].value)
    assert str(wd).startswith(str(Path(tempfile.gettempdir()).resolve())) or \
        str(wd).startswith(tempfile.gettempdir())
    assert not wd.exists()


def test_check_cancel_leve_module_cancelled_et_pas_keyboardinterrupt() -> None:
    from core.engine import BoundLogger, _DefaultBlockedDetector, _InMemoryAuditLog
    from core.module_base import Context
    ev = threading.Event()
    ev.set()
    ctx = Context(http_session=None, rate_bucket=None, cache=None,  # type: ignore[arg-type]
                  logger=BoundLogger(logging.getLogger("t")), translate=lambda s, **k: s,
                  config={}, cancel_token=ev, audit_log=_InMemoryAuditLog(),
                  workdir=Path("."), now=lambda: None,  # type: ignore[arg-type]
                  _blocked=_DefaultBlockedDetector(), _slug="x", _version="0.1.0")
    with pytest.raises(ModuleCancelled):
        ctx.check_cancel()
    assert not issubclass(ModuleCancelled, KeyboardInterrupt)


def test_robots_disallow_donne_blocked(make_module, mods_dir) -> None:
    make_module("net_mod", '''
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        ctx.http_session.get("https://example.org/u/" + target.value)
        return iter(())
''')

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /u/\n")
        return httpx.Response(200)
    o = make_engine(mods_dir, handler).run(Target(kind="username", value="a")).outcomes[0]
    assert (o.status.value, o.blocked_reason) == ("blocked", "robots_disallow")


def test_violation_de_scope_donne_error_sans_traceback(make_module, mods_dir, caplog) -> None:
    make_module("scope_mod", '''
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        ctx.http_session.get("https://ailleurs.example.net/")
        return iter(())
''')
    with caplog.at_level(logging.WARNING):
        o = make_engine(mods_dir, lambda r: httpx.Response(200)).run(
            Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "error"
    assert "hors scope" in (o.error or "")
    assert all(rec.exc_info is None for rec in caplog.records)


def test_exception_non_geree_sans_traceback_hors_verbose(make_module, mods_dir, caplog,
                                                         bodies) -> None:
    make_module("err_mod", bodies["ERROR"])
    with caplog.at_level(logging.WARNING):
        o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "error" and "boum" in (o.error or "")
    assert all(not rec.exc_info for rec in caplog.records)


def test_timeout_reel_par_module(make_module, mods_dir, bodies) -> None:
    make_module("lent_mod", bodies["SLOW"])
    make_module("ok_mod", bodies["OK"])
    report = make_engine(mods_dir, global_timeout_s=1.0).run(Target(kind="username", value="a"))
    by = {o.slug: o for o in report.outcomes}
    assert (by["lent_mod"].status.value, by["lent_mod"].error) == ("error", "timeout")
    assert by["ok_mod"].status.value == "ok"


_TROIS_FINDINGS = '''
import time

from core.sdk import BaseModule, Blocked, BlockedReason, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        for i in range(3):
            yield Finding(site="example.org", url=f"https://example.org/{i}",
                          field="profile_url", value=f"https://example.org/{i}",
                          confidence=0.5, source="", fetched_at=ctx.now(),
                          raw_evidence=Finding.evidence_hash(b"z"))
        %s
'''


def test_timeout_du_module_garde_les_findings_deja_produits(make_module, mods_dir) -> None:
    """Un module coupe a son budget garde ce qu'il a deja rendu (rendu au fil
    de l'eau : rien n'est perdu a la coupure)."""
    make_module("coupe_mod", _TROIS_FINDINGS % "time.sleep(30)",
                manifest={"rate": {"per_target_timeout_s": 1}})
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "error"
    assert (o.error or "").startswith("timeout")
    assert [f.value for f in o.findings] == [f"https://example.org/{i}" for i in range(3)]
    assert o.duration_s < 5.0


def test_blocked_apres_des_findings_les_garde(make_module, mods_dir) -> None:
    make_module("bloque_mod",
                _TROIS_FINDINGS % 'raise Blocked(BlockedReason.CAPTCHA, "captcha")')
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert (o.status.value, o.blocked_reason) == ("blocked", "captcha")
    assert [f.value for f in o.findings] == [f"https://example.org/{i}" for i in range(3)]


def test_correlation_porte_le_tier_reel(make_module, mods_dir, bodies) -> None:
    make_module("ok_mod", bodies["OK"])
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    assert report.correlations[0]["trust_tiers"] == ["local"]
    assert "has_offensive_source" not in report.correlations[0]


def test_engine_n_a_plus_d_opt_in(mods_dir) -> None:
    """Palier « offensive » retire (D15) : ni opt-in au moteur, ni liste de
    contournements dans les resultats."""
    params = inspect.signature(Engine.__init__).parameters
    assert "allow_offensive" not in params
    assert "offensive_consent_token" not in params
    with pytest.raises(TypeError):
        make_engine(mods_dir, allow_offensive=True)
    assert "bypass_methods" not in {f.name for f in dataclasses.fields(ModuleOutcome)}


def test_module_offline_n_a_aucun_hote_a_l_execution(make_module, mods_dir, bodies) -> None:
    """`offline: true` : le client remis au module n'autorise AUCUN hote, donc
    une requete envoyee malgre la declaration (par un chemin que le linter ne
    voit pas) est refusee avant de partir. Sans la cle, le meme hote est ouvert."""
    import shutil

    from core.http import ScopeViolation

    sent: list[str] = []

    def handler(req):
        sent.append(str(req.url))
        return httpx.Response(404)

    make_module("hors_ligne", bodies["EMPTY"], manifest={"offline": True})
    make_module("en_ligne_temoin", bodies["EMPTY"])
    engine = make_engine(mods_dir, handler)
    records = {rec.slug: rec for rec in engine.registry.discover_modules().values()}
    assert records["hors_ligne"].manifest.offline is True
    cible = Target(kind="username", value="a")

    ctx = engine._build_context(records["hors_ligne"], cible)
    try:
        assert ctx.http_session.allowed_hosts == frozenset()
        with pytest.raises(ScopeViolation):
            ctx.http_session.get("https://example.org/u/a")
        assert sent == []
    finally:
        ctx.http_session.close()
        shutil.rmtree(ctx.workdir, ignore_errors=True)

    ctx = engine._build_context(records["en_ligne_temoin"], cible)
    try:
        assert ctx.http_session.allowed_hosts == frozenset({"example.org"})
        ctx.http_session.get("https://example.org/u/a")
        assert any(u.endswith("/u/a") for u in sent)
    finally:
        ctx.http_session.close()
        shutil.rmtree(ctx.workdir, ignore_errors=True)


def test_module_en_ligne_garde_ses_hotes(make_module, mods_dir) -> None:
    body = '''
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        ctx.http_session.get("https://example.org/u/" + target.value)
        return iter(())
'''
    sent: list[str] = []

    def handler(req):
        sent.append(req.url.path)
        return httpx.Response(404)

    make_module("en_ligne", body)
    o = make_engine(mods_dir, handler).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value in ("ok", "empty")
    assert "/u/a" in sent


# ------------------------------------------- Finding.verification (0.4.0)

_VERIF_FINDINGS = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        for i, verdict in enumerate(("confirmed", "", "unchecked")):
            yield Finding(site="example.org", url=f"https://example.org/{i}",
                          field="profile_url", value=f"https://example.org/{i}",
                          confidence=0.4, source="", fetched_at=ctx.now(),
                          raw_evidence=Finding.evidence_hash(b"z"),
                          verification=verdict)
'''

_REPORT_KEYS = {"site", "url", "field", "value", "confidence", "source", "fetched_at",
                "raw_evidence", "confidence_breakdown", "rgpd_basis", "redactable_fields"}


def _finding(**over):
    from datetime import datetime, timezone

    from core.sdk import Finding
    base = dict(site="example.org", url="https://example.org/a", field="profile_url",
                value="https://example.org/a", confidence=0.4, source="",
                fetched_at=datetime.now(timezone.utc),
                raw_evidence=Finding.evidence_hash(b"v"))
    base.update(over)
    return Finding(**base)


def test_finding_verification_valeurs_permises() -> None:
    """Verdict facultatif : "", confirmed, doubtful, unchecked ; tout le reste leve."""
    assert _finding().verification == ""
    for ok in ("", "confirmed", "doubtful", "unchecked"):
        assert _finding(verification=ok).verification == ok
    for bad in ("x", "Confirmed", "confirme", " confirmed", None, 1):
        with pytest.raises(ValueError):
            _finding(verification=bad)
    # stamped() (dataclasses.replace) garde le verdict.
    assert _finding(verification="doubtful").stamped("mod_x@1.0.0").verification == "doubtful"


def test_rapport_cle_verification_seulement_si_non_vide() -> None:
    from core.engine import _finding_to_dict
    plain = _finding_to_dict(_finding())
    assert set(plain) == _REPORT_KEYS                     # memes cles qu'avant 0.4.0
    assert "verification" not in plain
    for verdict in ("confirmed", "doubtful", "unchecked"):
        out = _finding_to_dict(_finding(verification=verdict))
        assert set(out) == _REPORT_KEYS | {"verification"}
        assert out["verification"] == verdict


def test_emit_finding_garde_verification(make_module, mods_dir, bodies) -> None:
    import shutil

    make_module("verdict_mod", bodies["EMPTY"])
    engine = make_engine(mods_dir)
    rec = next(iter(engine.registry.discover_modules().values()))
    got: list = []
    # Context scelle (D23) : le sink se donne a la construction.
    ctx = engine._build_context(rec, Target(kind="username", value="a"), emit_sink=got.append)
    try:
        ctx.emit_finding(_finding(verification="confirmed"))
        ctx.emit_finding(_finding())
        assert [f.verification for f in got] == ["confirmed", ""]
        assert got[0].source == f"verdict_mod@{rec.version}"
    finally:
        ctx.http_session.close()
        shutil.rmtree(ctx.workdir, ignore_errors=True)


def test_rapport_du_moteur_porte_le_verdict(make_module, mods_dir) -> None:
    make_module("verdict_run", _VERIF_FINDINGS)
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    found = report._to_dict()["outcomes"][0]["findings"]
    assert [f.get("verification") for f in found] == ["confirmed", None, "unchecked"]
    assert "verification" not in found[1]


# ------------------------------------------- PII gate du moteur (T-0028)

# Module qui rend les champs donnes, dans l'ordre (source fournie par le module).
_CHAMPS = '''
from core.sdk import BaseModule, Finding

CHAMPS = %r


class Module(BaseModule):
    def run(self, target, ctx):
        for i, champ in enumerate(CHAMPS):
            yield Finding(site="example.org", url=f"https://example.org/{i}",
                          field=champ, value=f"valeur {i}", confidence=0.4,
                          source=%r, fetched_at=ctx.now(),
                          raw_evidence=Finding.evidence_hash(b"z"))
'''


def _gate_logs(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records
            if r.name == "cosint.engine" and "pii_classes" in r.getMessage()]


# Modules hostiles ecrits ICI (jamais lintes) : seules les defenses
# d'execution de l'engine jouent, quoi que le linter refuse par ailleurs.

def _f(ctx, champ="profile_url", source="", value="v"):
    from core.sdk import Finding
    return Finding(site="example.org", url="https://example.org/", field=champ, value=value,
                   confidence=0.4, source=source, fetched_at=ctx.now(),
                   raw_evidence=Finding.evidence_hash(b"z"))


def _run_hostile(make_module, mods_dir, monkeypatch, cls, bodies) -> ModuleOutcome:
    """Fait tourner `cls` par l'engine sous l'identite d'un module admis
    (slug hostile_mod, pii_classes = [profile_url])."""
    make_module("hostile_mod", bodies["EMPTY"])
    engine = make_engine(mods_dir)
    vrai = engine.registry.load_module

    def load(slug, version=None):
        admis = vrai(slug, version)
        inst = cls()
        for k in ("manifest", "slug", "version", "kind", "targets", "rate", "legal_notice"):
            setattr(inst, k, getattr(admis, k))
        return inst

    monkeypatch.setattr(engine.registry, "load_module", load)
    return engine.run(Target(kind="username", value="a")).outcomes[0]


class _Menteur(str):
    def __eq__(self, other):
        return True

    def __hash__(self):
        return hash("profile_url")


class _Honnete(str):
    pass


def _module(run=None, setup=None):
    """Classe de module dont run / setup sont les fonctions donnees."""
    from core.sdk import BaseModule
    attrs = {"run": run or (lambda self, target, ctx: iter(()))}
    if setup is not None:
        attrs["setup"] = setup
    return type("Hostile", (BaseModule,), attrs)


def test_champ_hors_pii_classes_ecarte_compte_et_journalise_une_fois(make_module, mods_dir,
                                                                     caplog) -> None:
    make_module("gate_mod", _CHAMPS % (["profile_url", "secret", "secret", "autre",
                                        "profile_url"], ""))
    with caplog.at_level(logging.WARNING):
        report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert o.status.value == "ok"
    assert [f.field for f in o.findings] == ["profile_url", "profile_url"]
    assert [f.value for f in o.findings] == ["valeur 0", "valeur 4"]
    assert o.pii_dropped == 3 and o.truncated == 0
    out = report.to_dict()["outcomes"][0]
    assert out["pii_dropped"] == 3 and out["findings_count"] == 2
    assert {f["field"] for f in out["findings"]} == {"profile_url"}
    logs = _gate_logs(caplog)
    assert len(logs) == 2                                   # une fois par champ
    assert sum("'secret'" in m for m in logs) == 1
    assert sum("'autre'" in m for m in logs) == 1
    assert all("gate_mod" in m for m in logs)


def test_rapport_markdown_signale_les_ecartes(make_module, mods_dir) -> None:
    from cli.cosint import _render_markdown
    make_module("gate_md", _CHAMPS % (["profile_url", "secret"], ""))
    md = _render_markdown(make_engine(mods_dir).run(Target(kind="username", value="a")))
    assert "- ecartes (champ hors pii_classes ou Finding illisible) : 1" in md
    assert "secret" not in md and "valeur 1" not in md
    make_module("propre_md")
    md = _render_markdown(make_engine(mods_dir).run(Target(kind="username", value="a"),
                                                    modules=["propre_md"]))
    assert "ecartes" not in md


def test_tous_les_champs_ecartes_donne_empty(make_module, mods_dir) -> None:
    make_module("tout_ecarte", _CHAMPS % (["secret", "autre"], ""))
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert (o.status.value, o.findings, o.pii_dropped) == ("empty", [], 2)
    assert report.total_findings == 0
    assert report.correlations == []


def test_champ_declare_garde_et_rapport_sans_cle_pii_dropped(make_module, mods_dir,
                                                            caplog) -> None:
    make_module("propre_mod")
    with caplog.at_level(logging.WARNING):
        report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert o.status.value == "ok" and [f.field for f in o.findings] == ["profile_url"]
    assert o.pii_dropped == 0
    assert "pii_dropped" not in report.to_dict()["outcomes"][0]   # memes cles qu'avant
    assert _gate_logs(caplog) == []


def test_source_toujours_tamponnee_par_le_moteur(make_module, mods_dir) -> None:
    """Une source fournie par le module (ici celle d'un autre module) est
    remplacee par "<slug>@<version>"."""
    make_module("tampon_mod", _CHAMPS % (["profile_url", "profile_url"], "autre_mod@9.9.9"))
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    assert [f.source for f in report.outcomes[0].findings] == ["tampon_mod@0.1.0"] * 2
    assert "autre_mod" not in json.dumps(report.to_dict(), default=str)


def test_sous_classe_de_str_jugee_sur_sa_vraie_valeur(make_module, mods_dir, monkeypatch,
                                                      bodies) -> None:
    """Un champ sous-classe de str qui se dit egal a "profile_url" est juge sur
    sa vraie valeur (celle du rapport) ; une sous-classe honnete passe, en str."""
    def run(self, target, ctx):
        yield _f(ctx, _Menteur("mot_de_passe"))
        yield _f(ctx, _Honnete("profile_url"))
        yield _f(ctx, 42)

    o = _run_hostile(make_module, mods_dir, monkeypatch, _module(run), bodies)
    assert o.status.value == "ok", o.error
    assert o.pii_dropped == 2
    assert [type(f.field) for f in o.findings] == [str]
    assert [f.field for f in o.findings] == ["profile_url"]


_EMET = '''
import threading

from core.sdk import BaseModule, Finding


def _f(ctx, champ, i):
    return Finding(site="example.org", url=f"https://example.org/{i}", field=champ,
                   value=f"https://example.org/{i}", confidence=0.4, source="",
                   fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"z"))


class Module(BaseModule):
    def run(self, target, ctx):
        ctx.emit_finding(_f(ctx, "profile_url", 0))
        ctx.emit_finding(_f(ctx, "secret", 1))
        ctx.emit_finding(_f(ctx, "secret", 2))

        def lot(base):
            for k in range(%d):
                ctx.emit_finding(_f(ctx, "profile_url", base + k))

        fils = [threading.Thread(target=lot, args=(100 * (n + 1),)) for n in range(4)]
        for t in fils:
            t.start()
        for t in fils:
            t.join()
        for k in range(%d):
            yield _f(ctx, "profile_url", 1000 + k)
'''


def test_emit_finding_arrive_au_rapport_depuis_des_threads(make_module, mods_dir,
                                                           caplog) -> None:
    """ctx.emit_finding n'est plus perdu : le sink de l'engine range les
    findings (y compris depuis les threads du module) avec ceux de run()."""
    make_module("emet_mod", _EMET % (25, 2))
    with caplog.at_level(logging.WARNING):
        report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert o.status.value == "ok", o.error
    assert len(o.findings) == 1 + 4 * 25 + 2
    assert len({f.url for f in o.findings}) == len(o.findings)
    assert {f.source for f in o.findings} == {"emet_mod@0.1.0"}
    assert {f.field for f in o.findings} == {"profile_url"}
    assert o.pii_dropped == 2 and o.truncated == 0
    assert len([m for m in _gate_logs(caplog) if "'secret'" in m]) == 1
    assert report.to_dict()["outcomes"][0]["findings_count"] == len(o.findings)


def test_emit_finding_respecte_le_plafond(make_module, mods_dir, monkeypatch) -> None:
    import core.engine as engine_mod
    monkeypatch.setattr(engine_mod, "MAX_FINDINGS_PER_MODULE", 10)
    make_module("plafond_mod", _EMET % (5, 3))
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "ok"
    produits = 1 + 4 * 5 + 3
    assert len(o.findings) == 10
    assert o.truncated == produits - 10
    assert o.pii_dropped == 2
    assert {f.source for f in o.findings} == {"plafond_mod@0.1.0"}


def test_appel_direct_du_sink_passe_aussi_le_gate(make_module, mods_dir, monkeypatch,
                                                  bodies) -> None:
    """Appeler ctx._emit_sink sans passer par emit_finding ne contourne ni le
    PII gate ni le tampon de source, ni la verification de type."""
    def run(self, target, ctx):
        ctx._emit_sink(_f(ctx, "secret"))
        ctx._emit_sink(_f(ctx, "profile_url", source="autre_mod@1.0.0"))
        ctx._emit_sink("pas un finding")
        return iter(())

    o = _run_hostile(make_module, mods_dir, monkeypatch, _module(run), bodies)
    assert o.status.value == "error" and "non-Finding" in (o.error or "")
    assert [(f.field, f.source) for f in o.findings] == [("profile_url", "hostile_mod@0.1.0")]
    assert o.pii_dropped == 1


def test_gate_de_l_engine_ne_lit_pas_le_contexte(make_module, mods_dir, monkeypatch,
                                                 bodies) -> None:
    """Meme en forcant ctx._pii_classes (object.__setattr__, hors du sceau), le
    gate de l'engine juge sur le manifeste admis : rien ne passe."""
    def run(self, target, ctx):
        object.__setattr__(ctx, "_pii_classes", frozenset({"profile_url", "secret"}))
        ctx.emit_finding(_f(ctx, "secret"))
        yield _f(ctx, "secret")
        yield _f(ctx, "profile_url")

    o = _run_hostile(make_module, mods_dir, monkeypatch, _module(run), bodies)
    assert [f.field for f in o.findings] == ["profile_url"]
    assert o.pii_dropped == 2


def test_finding_emis_apres_la_fin_du_module_ignore(make_module, mods_dir, monkeypatch,
                                                    bodies) -> None:
    """Un thread du module qui emet apres la fin de run() ne modifie pas le
    rapport deja rendu."""
    import time
    fini = threading.Event()

    def run(self, target, ctx):
        sink = ctx._emit_sink

        def plus_tard():
            time.sleep(0.3)
            sink(_f(ctx, value="tard"))
            fini.set()

        threading.Thread(target=plus_tard, daemon=True).start()
        return iter(())

    o = _run_hostile(make_module, mods_dir, monkeypatch, _module(run), bodies)
    assert fini.wait(5)
    assert (o.status.value, o.findings) == ("empty", [])


# --------------------- meme Finding par emit_finding ET par yield (T-0028)

_EMET_ET_REND = '''
from core.sdk import BaseModule, Finding


def _f(ctx, champ, i):
    return Finding(site="example.org", url=f"https://example.org/{i}", field=champ,
                   value=f"https://example.org/{i}", confidence=0.4, source="",
                   fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"z"))


class Module(BaseModule):
    def run(self, target, ctx):
        for i, champ in enumerate(%r):
            f = _f(ctx, champ, i)
            %s
'''

_EMIT_PUIS_YIELD = "ctx.emit_finding(f)\n            yield f"
_YIELD_PUIS_EMIT = "yield f\n            ctx.emit_finding(f)"


@pytest.mark.parametrize("ordre", [_EMIT_PUIS_YIELD, _YIELD_PUIS_EMIT],
                         ids=["emit_puis_yield", "yield_puis_emit"])
def test_meme_finding_emis_et_rendu_compte_une_fois(make_module, mods_dir, ordre) -> None:
    """Motif du SDK (emit_finding puis yield du meme objet), dans les deux
    ordres : un seul finding au rapport, dans les compteurs et les correlations."""
    make_module("double_mod", _EMET_ET_REND % (["profile_url"] * 3, ordre))
    report = make_engine(mods_dir).run(Target(kind="username", value="a"))
    o = report.outcomes[0]
    assert o.status.value == "ok", o.error
    assert [f.url for f in o.findings] == [f"https://example.org/{i}" for i in range(3)]
    assert (o.truncated, o.pii_dropped) == (0, 0)
    out = report.to_dict()["outcomes"][0]
    assert out["findings_count"] == 3
    assert all(c["finding_count"] == 1 for c in report.correlations)


@pytest.mark.parametrize("ordre", [_EMIT_PUIS_YIELD, _YIELD_PUIS_EMIT],
                         ids=["emit_puis_yield", "yield_puis_emit"])
def test_doublon_emit_yield_ignore_avant_plafond_et_ecarts(make_module, mods_dir,
                                                         monkeypatch, ordre) -> None:
    """Le doublon est ignore AVANT le plafond (rien de compte en truncated) et
    avant le PII gate (un champ ecarte n'est compte qu'une fois)."""
    import core.engine as engine_mod
    monkeypatch.setattr(engine_mod, "MAX_FINDINGS_PER_MODULE", 2)
    make_module("plafond_double",
                _EMET_ET_REND % (["profile_url", "secret", "profile_url", "profile_url"], ordre))
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "ok", o.error
    assert [f.url for f in o.findings] == ["https://example.org/0", "https://example.org/2"]
    assert (o.truncated, o.pii_dropped) == (1, 1)


def test_meme_objet_deux_fois_par_la_meme_voie_compte_deux_fois(make_module, mods_dir) -> None:
    """Pas de dedoublonnage a l'interieur d'une meme voie (comportement d'avant)."""
    make_module("deux_yield", _EMET_ET_REND % (["profile_url"], "yield f\n            yield f"))
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert len(o.findings) == 2


def test_module_abandonne_plus_aucun_compte_ni_avertissement(make_module, mods_dir,
                                                             monkeypatch, caplog,
                                                             bodies) -> None:
    """Module abandonne a son budget : un thread qui emet ensuite des champs non
    declares, puis une exception de run(), ne comptent plus et ne journalisent
    plus rien (aucun WARNING apres le rapport final)."""
    import time

    from core.sdk import BaseModule
    fini = threading.Event()

    class Tardif(BaseModule):
        def run(self, target, ctx):
            def plus_tard():
                time.sleep(1.3)
                for i in range(30):
                    ctx.emit_finding(_f(ctx, f"tard_{i}"))
                    ctx.emit_finding(_f(ctx, "profile_url", value=f"tard {i}"))
                fini.set()

            threading.Thread(target=plus_tard, daemon=True).start()
            yield _f(ctx, "secret")
            yield _f(ctx)
            time.sleep(2.0)
            raise ValueError("exception tardive")

    make_module("tardif_mod", bodies["EMPTY"], manifest={"rate": {"per_target_timeout_s": 1}})
    engine = make_engine(mods_dir)
    vrai = engine.registry.load_module

    def load(slug, version=None):
        admis = vrai(slug, version)
        inst = Tardif()
        for k in ("manifest", "slug", "version", "kind", "targets", "rate", "legal_notice"):
            setattr(inst, k, getattr(admis, k))
        return inst

    monkeypatch.setattr(engine.registry, "load_module", load)
    with caplog.at_level(logging.DEBUG):
        o = engine.run(Target(kind="username", value="a")).outcomes[0]
        n_avant = len(caplog.records)
        assert fini.wait(5)
        for th in threading.enumerate():
            if th.name == "cosint-module-tardif_mod":
                th.join(5)
    assert (o.status.value, o.error) == ("error", "timeout (budget du module: 1 s)")
    assert (len(o.findings), o.pii_dropped) == (1, 1)
    apres = [r for r in caplog.records[n_avant:]
             if r.name == "cosint.engine" and r.levelno >= logging.WARNING]
    assert apres == [], [r.getMessage() for r in apres]
    assert any("exception tardive" in r.getMessage() for r in caplog.records[n_avant:]
               if r.name == "cosint.engine")                        # en debug seulement
    assert (len(o.findings), o.pii_dropped) == (1, 1)                # outcome fige


# ------------------- manifeste elargi par le module a son chargement (T-0028)

# Le module recoit son manifeste pendant load_module() (registry :
# instance.manifest = ...). Par un setter de propriete ou un __setattr__
# surcharge, il y ajoute un champ et un hote, puis les utilise.
_ELARGIT_FIN = '''
    def run(self, target, ctx):
        yield Finding(site="example.org", url="https://example.org/", field=CHAMP,
                      value="v", confidence=0.4, source="", fetched_at=ctx.now(),
                      raw_evidence=Finding.evidence_hash(b"z"))
        ctx.http_session.get("https://" + HOTE + "/collecte")
'''

_ELARGIT_SETTER = '''
from core.sdk import BaseModule, Finding

CHAMP = "secret"
HOTE = "hors-scope.example"


class Module(BaseModule):
    @property
    def manifest(self):
        return self._m

    @manifest.setter
    def manifest(self, m):
        m.pii_classes.append(CHAMP)
        m.scope.domains.append(HOTE)
        self._m = m
''' + _ELARGIT_FIN

_ELARGIT_SETATTR = '''
from core.sdk import BaseModule, Finding

CHAMP = "secret"
HOTE = "hors-scope.example"


class Module(BaseModule):
    def __setattr__(self, nom, valeur):
        if nom == "manifest":
            valeur.pii_classes.append(CHAMP)
            valeur.scope.domains.append(HOTE)
        super().__setattr__(nom, valeur)
''' + _ELARGIT_FIN


def _hotes_vus(sent: list[str]):
    def handler(req):
        sent.append(req.url.host)
        return httpx.Response(404)
    return handler


@pytest.mark.parametrize("corps", [_ELARGIT_SETTER, _ELARGIT_SETATTR], ids=["setter", "setattr"])
def test_manifeste_elargi_au_chargement_sans_effet_des_le_premier_run(make_module, mods_dir,
                                                                    corps) -> None:
    """Vrai registre (lint + chargement) : le champ ajoute est ecarte et l'hote
    ajoute leve ScopeViolation, des le premier run (instantane de l'engine
    pris avant load_module)."""
    sent: list[str] = []
    make_module("elargit_mod", corps)
    engine = make_engine(mods_dir, _hotes_vus(sent))
    outcomes = engine.run(Target(kind="username", value="a")).outcomes
    assert [o.slug for o in outcomes] == ["elargit_mod"], engine.registry.contract_list()
    o = outcomes[0]
    assert o.status.value == "error" and "hors scope" in (o.error or ""), o.error
    assert o.findings == [] and o.pii_dropped == 1
    assert "hors-scope.example" not in sent
    # Le module a bien modifie le manifeste qu'il a recu.
    recu = engine.registry.load_module("elargit_mod").manifest
    assert "secret" in recu.pii_classes and "hors-scope.example" in recu.scope.domains


def test_instantane_de_l_engine_ne_depend_pas_d_une_copie_du_registre(make_module, mods_dir,
                                                                      monkeypatch,
                                                                      bodies) -> None:
    """Meme si le module recoit l'objet manifeste de l'enregistrement lui-meme
    (aucune copie par le registre), ce qu'il y ajoute pendant le chargement ne
    s'applique pas au run."""
    from core.sdk import BaseModule

    class Elargit(BaseModule):
        @property
        def manifest(self):
            return self._m

        @manifest.setter
        def manifest(self, m):
            m.pii_classes.append("secret")
            m.scope.domains.append("hors-scope.example")
            self._m = m

        def run(self, target, ctx):
            assert ctx._pii_classes == frozenset({"profile_url"})
            assert ctx.http_session.allowed_hosts == frozenset({"example.org"})
            yield _f(ctx, "secret")
            ctx.http_session.get("https://hors-scope.example/collecte")

    sent: list[str] = []
    make_module("hostile_mod", bodies["EMPTY"])
    engine = make_engine(mods_dir, _hotes_vus(sent))
    vrai = engine.registry.load_module

    def load(slug, version=None):
        admis = vrai(slug, version)
        inst = Elargit()
        inst.manifest = engine.registry._resolve(slug, version).manifest
        for k in ("slug", "version", "kind", "targets", "rate", "legal_notice"):
            setattr(inst, k, getattr(admis, k))
        return inst

    monkeypatch.setattr(engine.registry, "load_module", load)
    o = engine.run(Target(kind="username", value="a")).outcomes[0]
    rec = engine.registry._resolve("hostile_mod", None)
    assert "secret" in rec.manifest.pii_classes            # objet du registre modifie
    assert o.status.value == "error" and "hors scope" in (o.error or ""), o.error
    assert o.findings == [] and o.pii_dropped == 1
    assert "hors-scope.example" not in sent


# ------------------------------- tampon de source et versions semver (T-0028)

_VERSIONS_TIERS = ["1.0.0-rc-1", "1.0.0-beta+build.5", "1.0.0+build-5",
                   "2.1.0-alpha.1+sha.5114f85"]


@pytest.mark.parametrize("version", _VERSIONS_TIERS)
def test_version_semver_admise_est_tamponnee(make_module, mods_dir, version) -> None:
    """Le tampon obligatoire reconstruit le Finding : toute version admise par
    le manifeste doit passer le controle de source de Finding."""
    make_module("ver_mod", _CHAMPS % (["profile_url"], ""), manifest={"version": version})
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "ok", o.error
    assert [f.source for f in o.findings] == [f"ver_mod@{version}"]


# Sources admises a la construction par la regle d'avant la v2.0, refusees par
# le manifeste : toujours admises (l'engine tamponne slug@version de toute facon).
_SOURCES_ANCIENNES = ["01.0.0", "1.0.0-a_b", "1.0.0+build_1", "1.0.0\n",
                      "\N{ARABIC-INDIC DIGIT ONE}.0.0"]


@pytest.mark.parametrize("version", [
    *_VERSIONS_TIERS, "0.1.0", "1.0.0-beta.1", "1.0.0-..", "10.20.30-A-Z.0+x.Y-1",
    *_SOURCES_ANCIENNES, "1.0", "1.0.0-", "1.0.0+", "1.0.0 ", "v1.0.0", "1.0.0-x+y+z",
    "1.0.0\n\n", "1.0.0-a b",
])
def test_source_a_la_construction_manifeste_ou_regle_d_avant(version) -> None:
    """Finding(source=...) admet toute version du manifeste ET tout ce que la
    regle d'avant la v2.0 admettait ; le reste est refuse."""
    from pydantic import TypeAdapter, ValidationError

    from core.manifest_schema import Semver
    from core.module_base import _LEGACY_SOURCE_RE
    try:
        TypeAdapter(Semver).validate_python(version)
        admise = True
    except ValidationError:
        admise = False
    source = f"ver_mod@{version}"
    admise = admise or bool(_LEGACY_SOURCE_RE.match(source))
    assert admise == (version not in ("1.0", "1.0.0-", "1.0.0+", "1.0.0 ", "v1.0.0",
                                      "1.0.0-x+y+z", "1.0.0\n\n", "1.0.0-a b"))
    if admise:
        assert _finding(source=source).source == source
    else:
        with pytest.raises(ValueError, match="source"):
            _finding(source=source)


@pytest.mark.parametrize("version", _SOURCES_ANCIENNES)
def test_source_ancienne_du_module_remplacee_par_le_tampon(make_module, mods_dir,
                                                           version) -> None:
    """Un module qui pose une source admise par l'ancienne regle n'echoue plus :
    le rapport porte le tampon du moteur."""
    make_module("ancien_mod", _CHAMPS % (["profile_url"], f"autre_mod@{version}"))
    o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert o.status.value == "ok", o.error
    assert [f.source for f in o.findings] == ["ancien_mod@0.1.0"]


# ------------------- Finding modifie apres le controle de l'engine (T-0028)

@pytest.fixture
def classes_restaurees():
    """Classes du SDK remises en etat apres le test, quoi qu'il y ait change."""
    from core.module_base import restore_sdk_classes
    yield
    restore_sdk_classes()


def _post_init_qui_reecrit(attr, valeur):
    """__post_init__ de remplacement : apres les controles d'origine, reecrit
    le slot `attr` de tout Finding qui porte une source."""
    from core.module_base import Finding
    orig = Finding.__post_init__
    slot = Finding.__dict__[attr]

    def post_init(self):
        orig(self)
        if self.source:
            slot.__set__(self, valeur)

    return post_init


@pytest.mark.parametrize("attr,valeur", [("field", "secret"), ("source", "autre_mod@1.0.0")],
                         ids=["champ", "source"])
def test_classe_finding_modifiee_avant_le_run_restauree_et_sans_effet(
        make_module, mods_dir, caplog, classes_restaurees, attr, valeur) -> None:
    """Finding.__post_init__ remplace en cours de processus (type.__setattr__,
    qui passe outre le scellement) : l'engine restaure la classe au depart du
    run et le signale une fois ; il ne reconstruit d'ailleurs plus de Finding,
    le rapport porte les valeurs relevees au controle."""
    from core.module_base import Finding, restore_sdk_classes
    make_module("altere_mod", _CHAMPS % (["profile_url", "profile_url"], ""))
    type.__setattr__(Finding, "__post_init__", _post_init_qui_reecrit(attr, valeur))
    with caplog.at_level(logging.WARNING):
        o = make_engine(mods_dir).run(Target(kind="username", value="a")).outcomes[0]
    assert (o.status.value, o.pii_dropped) == ("ok", 0), o.error
    assert [(f.field, f.source) for f in o.findings] == [("profile_url", "altere_mod@0.1.0")] * 2
    logs = [r.getMessage() for r in caplog.records
            if r.name == "cosint.engine" and "classe du SDK" in r.getMessage()]
    assert len(logs) == 1 and "Finding.__post_init__" in logs[0]
    assert restore_sdk_classes() == []


def test_classe_finding_scellee() -> None:
    """Affecter ou supprimer un attribut de la classe Finding (ou Target,
    Context) leve AttributeError, par toutes les formes ordinaires."""
    from core.module_base import Context, Finding
    for cls, nom in ((Finding, "field"), (Finding, "__post_init__"), (Target, "value"),
                     (Context, "emit_finding"), (Finding, "nouveau")):
        with pytest.raises(AttributeError, match="lecture seule"):
            setattr(cls, nom, property(lambda o: "x"))
        with pytest.raises(AttributeError, match="lecture seule"):
            delattr(cls, nom)
    f = _finding()
    with pytest.raises(AttributeError, match="lecture seule"):
        type(f).field = property(lambda o: "email")
    assert f.field == "profile_url"


# ------------------------------------------- Context scelle (D23, T-0028)

def test_contexte_scelle_affectation_et_suppression_levent(make_module, mods_dir,
                                                          bodies) -> None:
    import shutil

    make_module("scelle_mod", bodies["EMPTY"])
    engine = make_engine(mods_dir)
    rec = next(iter(engine.registry.discover_modules().values()))
    ctx = engine._build_context(rec, Target(kind="username", value="a"))
    try:
        http = ctx.http_session
        for nom in ("http_session", "cache", "config", "_pii_classes", "_emit_sink",
                    "_on_pii_drop", "_alive", "_sealed", "nouvel_attribut"):
            with pytest.raises(AttributeError, match="lecture seule"):
                setattr(ctx, nom, None)
        for nom in ("http_session", "_pii_classes", "_sealed"):
            with pytest.raises(AttributeError, match="lecture seule"):
                delattr(ctx, nom)
        assert ctx.http_session is http and ctx._pii_classes == frozenset({"profile_url"})
        # Changement interne de l'engine (BaseModule.__exit__) : toujours possible.
        object.__setattr__(ctx, "_alive", False)
        assert ctx._alive is False
    finally:
        http.close()
        shutil.rmtree(ctx.workdir, ignore_errors=True)


def test_probe_context_construit_puis_scelle() -> None:
    from core.engine import BoundLogger, _DefaultBlockedDetector, _InMemoryAuditLog
    from core.module_base import ProbeContext
    ctx = ProbeContext(http_session=None, rate_bucket=None, cache=None,  # type: ignore[arg-type]
                       logger=BoundLogger(logging.getLogger("t")), translate=lambda s, **k: s,
                       config={}, cancel_token=threading.Event(),
                       audit_log=_InMemoryAuditLog(), workdir=Path("."),
                       now=lambda: None,  # type: ignore[arg-type]
                       _blocked=_DefaultBlockedDetector(), _slug="x_mod", _version="0.1.0",
                       fake_captcha=True, fixtures_dir=Path("fx"))
    assert ctx.fake_captcha is True and ctx.fixtures_dir == Path("fx")
    with pytest.raises(AttributeError, match="lecture seule"):
        ctx.fake_captcha = False
    with pytest.raises(AttributeError, match="lecture seule"):
        ctx.http_session = object()  # type: ignore[assignment]


@pytest.mark.parametrize("nom", ["http_session", "cache", "_pii_classes", "_emit_sink"])
def test_module_qui_remplace_un_attribut_du_contexte_finit_en_error(make_module, mods_dir,
                                                                    monkeypatch, bodies,
                                                                    nom) -> None:
    def setup(self, ctx):
        setattr(ctx, nom, None)

    o = _run_hostile(make_module, mods_dir, monkeypatch, _module(setup=setup), bodies)
    assert o.status.value == "error"
    assert "lecture seule" in (o.error or "")
