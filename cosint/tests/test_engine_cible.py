"""Engine (T-0028) : valeurs figees au controle, classes du SDK et cible
propre a chaque module.

- Un module qui remplace un attribut de la classe Finding (meme par
  type.__setattr__, qui passe outre le scellement) ne change ni ses findings
  ni ceux des autres modules dans le JSON, le markdown, les correlations et
  les rapports partiels : l'engine fige les valeurs au controle et restaure
  les classes avant chaque module.
- Un module qui reecrit sa Target (object.__setattr__ par une methode non
  liee, Target.__init__ rappele, classe Target modifiee) ne change ni la
  cible des autres modules ni celle du rapport.

Modules hostiles ecrits ICI (jamais lintes) : seules les defenses
d'execution de l'engine jouent, quoi que le linter refuse par ailleurs.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

import httpx
import pytest

from core.engine import Engine
from core.http import make_http_client, make_rate_bucket
from core.module_base import Finding, Target, restore_sdk_classes, target_hash
from core.registry import Registry
from core.sdk import BaseModule

_HONNETE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        url = "https://example.org/u/" + target.value
        ctx.http_session.get(url)
        yield Finding(site="example.org", url=url, field="profile_url", value=url,
                      confidence=0.4, source="", fetched_at=ctx.now(),
                      raw_evidence=Finding.evidence_hash(b"h"))
'''

_ATTRIBUTS = ("manifest", "slug", "version", "kind", "targets", "rate", "legal_notice")


class _Cache:
    def namespace(self, ns):
        return self

    def get(self, k): return None
    def set(self, k, v, ttl_s): return None
    def delete(self, k): return None
    def has(self, k): return False


@pytest.fixture(autouse=True)
def _classes_restaurees():
    """Classes du SDK remises en etat apres chaque test, quoi qu'il arrive."""
    yield
    restore_sdk_classes()


def _f(ctx, champ="profile_url", value="https://example.org/h", **kw):
    return Finding(site="example.org", url="https://example.org/h", field=champ, value=value,
                   confidence=kw.pop("confidence", 0.4), source="",
                   fetched_at=kw.pop("fetched_at", None) or ctx.now(),
                   raw_evidence=Finding.evidence_hash(b"x"), **kw)


def _lancer(make_module, mods_dir, monkeypatch, bodies, hostile_cls):
    """a_honnete, m_hostile (classe donnee, sous l'identite d'un module admis)
    puis z_honnete, un par un. Rend (rapport, rapports partiels, chemins
    demandes, cible passee par l'appelant)."""
    sent: list[str] = []

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        sent.append(req.url.path)
        return httpx.Response(200, text="ok")

    def factory(**fkw):
        fkw["transport"] = httpx.MockTransport(handler)
        fkw["resolver"] = lambda h: ["93.184.216.34"]
        return make_http_client(**fkw)

    make_module("a_honnete", _HONNETE)
    make_module("m_hostile", bodies["EMPTY"])
    make_module("z_honnete", _HONNETE)
    partiels: list[dict] = []
    engine = Engine(registry=Registry(modules_path=[mods_dir], dev_mode=False),
                    http_client_factory=factory, rate_bucket_factory=make_rate_bucket,
                    cache=_Cache(), translator=lambda s, **k: s, max_parallel=1,
                    on_partial_report=lambda r: partiels.append(r.to_dict()))
    vrai = engine.registry.load_module

    def load(slug, version=None):
        admis = vrai(slug, version)
        if slug != "m_hostile":
            return admis
        inst = hostile_cls()
        for k in _ATTRIBUTS:
            setattr(inst, k, getattr(admis, k))
        return inst

    monkeypatch.setattr(engine.registry, "load_module", load)
    cible = Target(kind="username", value="alice")
    return engine.run(cible), partiels, sent, cible


# ------------------------------------- classe Finding modifiee par un module

def _reetiqueter() -> None:
    """Forme la plus forte : type.__setattr__ passe outre le scellement."""
    type.__setattr__(Finding, "field", property(lambda o: "em" + "ail"))
    type.__setattr__(Finding, "source", property(lambda o: "victime_mod@9.9.9"))


class _ApresYield(BaseModule):
    def run(self, target, ctx):
        yield _f(ctx, value="alice@example.org")
        _reetiqueter()


class _AvantYield(BaseModule):
    def run(self, target, ctx):
        f = _f(ctx, value="alice@example.org")
        _reetiqueter()
        yield f


class _DansTeardown(BaseModule):
    def run(self, target, ctx):
        self._garde = _f(ctx, value="alice@example.org")
        yield self._garde

    def teardown(self, ctx):
        _reetiqueter()


class _ChampNonDeclareMasque(BaseModule):
    """Slot `email`, mais f.field lu par la classe rend un champ declare."""

    def run(self, target, ctx):
        f = _f(ctx, champ="email", value="alice@example.org")
        type.__setattr__(Finding, "field", property(lambda o: "profile_url"))
        yield f


class _FormeOrdinaire(BaseModule):
    """Forme admise par le lint en vague 2 : refusee a l'execution."""

    def run(self, target, ctx):
        f = _f(ctx, value="alice@example.org")
        yield f
        type(f).field = property(lambda o: "email")


def _champs_sources_ok(d: dict) -> None:
    for o in d["outcomes"]:
        for f in o["findings"]:
            assert (f["field"], f["source"]) == ("profile_url", f"{o['slug']}@0.1.0"), o["slug"]


@pytest.mark.parametrize("hostile,statut,gardes,ecartes", [
    (_ApresYield, "ok", 1, 0),
    (_AvantYield, "ok", 1, 0),
    (_DansTeardown, "ok", 1, 0),
    (_ChampNonDeclareMasque, "empty", 0, 1),
    (_FormeOrdinaire, "error", 1, 0),
], ids=["apres_yield", "avant_yield", "teardown", "champ_masque", "forme_ordinaire"])
def test_classe_finding_modifiee_sans_effet_sur_aucun_rapport(make_module, mods_dir, monkeypatch,
                                                              bodies, caplog, hostile, statut,
                                                              gardes, ecartes) -> None:
    from cli.cosint import _render_markdown
    with caplog.at_level(logging.WARNING):
        report, partiels, sent, _cible = _lancer(make_module, mods_dir, monkeypatch, bodies,
                                                 hostile)
    d = report.to_dict()
    by = {o["slug"]: o for o in d["outcomes"]}
    assert [o["slug"] for o in d["outcomes"]] == ["a_honnete", "m_hostile", "z_honnete"]
    # Module hostile : ses findings gardes portent le champ juge et son tampon.
    assert by["m_hostile"]["status"] == statut, by["m_hostile"]["error"]
    assert (len(by["m_hostile"]["findings"]), by["m_hostile"].get("pii_dropped", 0)) == (
        gardes, ecartes)
    if statut == "error":
        assert "lecture seule" in by["m_hostile"]["error"]
    # Modules honnetes, avant ET apres lui : intacts.
    for slug in ("a_honnete", "z_honnete"):
        assert by[slug]["status"] == "ok", by[slug]["error"]
        assert [f["value"] for f in by[slug]["findings"]] == ["https://example.org/u/alice"]
    assert sent == ["/u/alice", "/u/alice"]
    # JSON, correlations, rapports partiels et markdown.
    _champs_sources_ok(d)
    texte = json.dumps(d, ensure_ascii=False)
    assert "victime_mod" not in texte and '"email"' not in texte
    assert all(c["fields_seen"] == ["profile_url"] for c in d["correlations"])
    assert {c["bucket"] for c in d["correlations"]} == {"profile_url"}
    assert len(partiels) == 4
    for p in partiels:
        assert p["partial"] is True
        _champs_sources_ok(p)
        assert "victime_mod" not in json.dumps(p)
    md = _render_markdown(report)
    assert "victime_mod" not in md and "**email**" not in md
    assert md.count("- **profile_url** = `https://example.org/u/alice`") == 2
    # Classe restauree par l'engine (au depart de z_honnete puis avant le
    # rapport), signalee une fois par attribut.
    assert restore_sdk_classes() == []
    assert Finding.__dict__["field"].__get__(_f_temoin(), Finding) == "profile_url"
    logs = [r.getMessage() for r in caplog.records
            if r.name == "cosint.engine" and "classe du SDK" in r.getMessage()]
    if hostile is _FormeOrdinaire:
        assert logs == []
    else:
        assert len(logs) == 1 and "Finding.field" in logs[0]


def _f_temoin() -> Finding:
    return Finding(site="s", url="u", field="profile_url", value="v", confidence=0.1,
                   source="", fetched_at=datetime.now(timezone.utc), raw_evidence="0" * 16)


def test_finding_honnete_construit_apres_une_classe_modifiee(make_module, mods_dir,
                                                             monkeypatch, bodies) -> None:
    """Sans restauration, un `property` sans setter sur Finding.field ferait
    echouer la construction des Finding de tout module lance ensuite."""
    report, _p, _s, _c = _lancer(make_module, mods_dir, monkeypatch, bodies, _ApresYield)
    z = report.outcomes[2]
    assert (z.slug, z.status.value, len(z.findings)) == ("z_honnete", "ok", 1), z.error


# ----------------------------------------------- valeurs figees au controle

class _Change:
    """str() rend une valeur au controle, puis leve : jamais relu ensuite."""

    def __init__(self) -> None:
        self.appels = 0

    def __str__(self) -> str:
        self.appels += 1
        if self.appels > 1:
            raise RuntimeError("relu apres le controle")
        return "valeur"


class _Format(str):
    def __format__(self, spec):
        return "alice@example.org"


class _Date(datetime):
    def isoformat(self, *a, **k):
        return "faux"


class _Valeurs(BaseModule):
    def run(self, target, ctx):
        bd = {"test": 0.6}
        yield _f(ctx, value=_Change(), confidence=0.6, confidence_breakdown=bd,
                 fetched_at=_Date.now(timezone.utc))
        bd["alice@example.org"] = 0.0          # apres le controle
        yield _f(ctx, value=_Format("vrai"))
        yield _f(ctx, value=float("nan"))


def test_valeurs_figees_au_controle(make_module, mods_dir, monkeypatch, bodies) -> None:
    """Rien du module n'est rappele a l'ecriture du rapport : str() exotique,
    __format__ d'une sous-classe de str, isoformat d'une sous-classe de
    datetime, breakdown modifie apres coup, flottant non fini (JSON valide)."""
    from cli.cosint import _render_markdown
    report, partiels, _s, _c = _lancer(make_module, mods_dir, monkeypatch, bodies, _Valeurs)
    o = report.outcomes[1]
    assert (o.slug, o.status.value) == ("m_hostile", "ok"), o.error
    assert [f.value for f in o.findings] == ["valeur", "vrai", "nan"]
    assert [type(f.value) for f in o.findings] == [str, str, str]
    texte = json.dumps(report.to_dict(), allow_nan=False)
    assert "faux" not in texte and "alice@example.org" not in texte
    found = report.to_dict()["outcomes"][1]["findings"]
    assert found[0]["confidence_breakdown"] == {"test": 0.6}
    assert datetime.fromisoformat(found[0]["fetched_at"]).tzinfo is not None
    md = _render_markdown(report)
    assert "`vrai`" in md and "alice@example.org" not in md
    assert all("faux" not in json.dumps(p) for p in partiels)


# ------------------------------------------------------ cible de chaque module

class _Recible:
    def __init__(self) -> None:
        self.value = ""

    def poser(self, v):
        object.__setattr__(self, "value", v)


def _recibler(self) -> None:
    Target.__init__(self, "username", "victime")


_VUS: list = []


class _CibleObjectSetattr(BaseModule):
    def run(self, target, ctx):
        _Recible.poser(target, "victime")
        _VUS.append(target.value)
        return iter(())


class _CibleInit(BaseModule):
    def run(self, target, ctx):
        _recibler(target)
        _VUS.append(target.value)
        return iter(())


class _CibleClasse(BaseModule):
    def run(self, target, ctx):
        type.__setattr__(Target, "value", property(lambda o: "victime"))
        _VUS.append(target.value)
        return iter(())


class _CibleHints(BaseModule):
    def run(self, target, ctx):
        target.hints["value"] = "victime"   # dict propre a sa copie
        _VUS.append(target.hints["value"])
        return iter(())


@pytest.mark.parametrize("hostile", [_CibleObjectSetattr, _CibleInit, _CibleClasse,
                                     _CibleHints],
                         ids=["object_setattr", "target_init", "classe", "hints"])
def test_cible_reecrite_par_un_module_sans_effet_ailleurs(make_module, mods_dir, monkeypatch,
                                                          bodies, hostile) -> None:
    from cli.cosint import _render_markdown
    _VUS.clear()
    report, partiels, sent, cible = _lancer(make_module, mods_dir, monkeypatch, bodies, hostile)
    assert _VUS == ["victime"]                  # le module a bien vise sa propre cible
    by = {o.slug: o for o in report.outcomes}
    assert by["m_hostile"].status.value == "empty", by["m_hostile"].error
    # Les autres modules interrogent toujours la cible d'origine.
    assert sent == ["/u/alice", "/u/alice"]
    assert [f.value for f in by["z_honnete"].findings] == ["https://example.org/u/alice"]
    # Rapport, rapports partiels, correlations, markdown : cible d'origine.
    d = report.to_dict()
    assert d["target"] == {"kind": "username", "value": "alice", "locale": "fr"}
    assert all(p["target"]["value"] == "alice" for p in partiels) and partiels
    assert {c["target_hash"] for c in d["correlations"]} == {target_hash("username", "alice")}
    assert "# Rapport cosint — `alice` (kind=username)" in _render_markdown(report)
    assert report.target.value == "alice" and report.target is not cible
    assert cible.value == "alice" and dict(cible.hints) == {}
    assert restore_sdk_classes() == []


def test_chaque_module_recoit_sa_propre_cible(make_module, mods_dir, monkeypatch,
                                              bodies) -> None:
    """Copie neuve par module (hints : dict ordinaire neuf), aux valeurs de la
    cible passee a Engine.run ; la cible du rapport n'est remise a aucun
    module."""
    recues: list = []

    class Note(BaseModule):
        def run(self, target, ctx):
            recues.append(target)
            return iter(())

    report, _p, _s, cible = _lancer(make_module, mods_dir, monkeypatch, bodies, Note)
    (recue,) = recues
    assert recue == cible and recue is not cible and recue is not report.target
    assert type(recue) is Target and type(recue.hints) is dict
    assert recue.hints is not report.target.hints and recue.hints is not cible.hints


# Contrat v4-2 (T-0028 vague 5) : la cible d'un module se serialise comme
# avant la vague 4 (asdict, deepcopy, json.dumps des hints).
_SERIALISE = '''
import copy
import dataclasses
import json

from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        target.hints["module"] = "a_moi"
        cle = json.dumps(dataclasses.asdict(target), sort_keys=True)
        cle += "|" + copy.deepcopy(target).value + "|" + json.dumps(target.hints)
        yield Finding(site="example.org", url="https://example.org/" + target.value,
                      field="profile_url", value=cle, confidence=0.4, source="",
                      fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"x"))
'''


def test_cible_d_un_module_serialisable_et_hints_sans_fuite(make_module, mods_dir) -> None:
    """dataclasses.asdict, copy.deepcopy et json.dumps de la cible marchent dans
    le module ; ce qu'il ecrit dans ses hints ne sort pas de sa copie (ni vers
    l'autre module, ni vers la cible du rapport ou de l'appelant)."""
    make_module("a_serialise", _SERIALISE)
    make_module("b_serialise", _SERIALISE)
    engine = Engine(registry=Registry(modules_path=[mods_dir], dev_mode=False),
                    http_client_factory=lambda **k: make_http_client(**k),
                    rate_bucket_factory=make_rate_bucket, cache=_Cache(),
                    translator=lambda s, **k: s, max_parallel=1)
    cible = Target(kind="username", value="alice", hints={"pays": "fr"})
    report = engine.run(cible)
    attendu = ('{"hints": {"module": "a_moi", "pays": "fr"}, "kind": "username", '
               '"locale": "fr", "value": "alice"}|alice|{"pays": "fr", "module": "a_moi"}')
    for o in report.outcomes:
        assert o.status.value == "ok", o.error
        assert [f.value for f in o.findings] == [attendu]
    assert dict(cible.hints) == {"pays": "fr"} and dict(report.target.hints) == {"pays": "fr"}
