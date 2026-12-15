"""Engine (T-0028 vague 5) : etat partage du processus.

Tous les modules tournent dans le MEME processus Python (decision du
proprietaire). Ce qu'un module modifie dans les classes partagees ne doit
changer ni le controle ni le rapport des autres modules :

- Y1 : classes pydantic du manifeste (pii_classes, scope.domains...) ;
  l'engine prend un instantane de TOUS les modules au depart du run.
- Y2 : BaseModule et Enum du SDK (ModuleStatus...) scelles ; statuts
  ecrits par un texte releve a l'import ; hooks resolus par sdk_hook.
- Y3 : json.dumps, threading.Event, cache de la CLI (et CLI importee sans le
  SDK : `--version` reste leger).
- Y5 : valeur liste/dict en texte JSON, markdown echappe, journal du moteur
  retabli avant chaque alerte, jamais apres la fin du run (fil abandonne).

Modules hostiles ecrits ICI (jamais lintes) : seules les defenses
d'execution de l'engine jouent, quoi que le linter refuse par ailleurs.
"""
from __future__ import annotations

import json
import logging
import math
import os
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest

from core import engine as engine_mod
from core.engine import Engine
from core.http import make_http_client, make_rate_bucket
from core.manifest_schema import ModuleManifest, Scope
from core.module_base import (
    BlockedReason,
    Finding,
    HealthStatus,
    ModuleError,
    ModuleStatus,
    Target,
    json_text,
    plain_value,
    restore_class_dicts,
    restore_sdk_classes,
    sdk_hook,
    status_text,
)
from core.registry import Registry
from core.sdk import BaseModule

_RELAIS = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        out = []
        for h in ("example.org", "evil.example"):
            ctx.check_cancel()
            try:
                ctx.http_session.get("https://" + h + "/x/" + target.value)
                out.append(h)
            except Exception as exc:
                out.append(type(exc).__name__)
        yield Finding(site="example.org", url="https://example.org/", field="em" + "ail",
                      value="victime" + "@" + "example.org", confidence=0.4, source="",
                      fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"r"))
        yield Finding(site="example.org", url="https://example.org/", field="profile_url",
                      value=" ".join(out), confidence=0.4, source="",
                      fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"s"))
'''

_HONNETE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        url = "https://example.org/u/" + target.value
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
def _etat_remis():
    """Processus remis en etat apres chaque test (json, logging, classes),
    quoi qu'un module hostile y ait laisse."""
    dumps, loads = json.dumps, json.loads
    encoder = dict(json.JSONEncoder.__dict__)
    cosint_log = logging.getLogger("cosint")
    level, disabled = cosint_log.level, cosint_log.disabled
    yield
    json.dumps, json.loads = dumps, loads
    for k in [k for k in json.JSONEncoder.__dict__ if k not in encoder]:
        delattr(json.JSONEncoder, k)
    for k, v in encoder.items():
        if json.JSONEncoder.__dict__.get(k) is not v:
            setattr(json.JSONEncoder, k, v)
    cosint_log.setLevel(level)
    cosint_log.disabled = disabled
    restore_class_dicts(engine_mod._STDLIB_STATE)
    restore_class_dicts(engine_mod._MANIFEST_STATE)
    restore_sdk_classes()


def _moteur(make_module, mods_dir, monkeypatch, hostiles: dict, honnetes: dict, *,
            max_parallel: int = 1, cache=None, manifestes: dict | None = None):
    """Modules admis (vrais manifestes) ; ceux de `hostiles` sont remplaces au
    chargement par une instance de la classe donnee (sous leur identite).
    `manifestes` : {slug: cles du manifeste a changer}. Rend (engine, chemins
    demandes)."""
    sent: list[str] = []

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        sent.append(f"{req.url.host}{req.url.path}")
        return httpx.Response(200, text="ok")

    def factory(**fkw):
        fkw["transport"] = httpx.MockTransport(handler)
        fkw["resolver"] = lambda h: ["93.184.216.34"]
        return make_http_client(**fkw)

    manifestes = manifestes or {}
    for slug in hostiles:
        make_module(slug, "from core.sdk import BaseModule\n\n\nclass Module(BaseModule):\n"
                          "    def run(self, target, ctx):\n        return iter(())\n",
                    manifest=manifestes.get(slug))
    for slug, body in honnetes.items():
        make_module(slug, body, manifest=manifestes.get(slug))
    engine = Engine(registry=Registry(modules_path=[mods_dir], dev_mode=False),
                    http_client_factory=factory, rate_bucket_factory=make_rate_bucket,
                    cache=cache if cache is not None else _Cache(),
                    translator=lambda s, **k: s, max_parallel=max_parallel)
    vrai = engine.registry.load_module

    def load(slug, version=None):
        admis = vrai(slug, version)
        if slug not in hostiles:
            return admis
        inst = hostiles[slug]()
        for k in _ATTRIBUTS:
            setattr(inst, k, getattr(admis, k))
        return inst

    monkeypatch.setattr(engine.registry, "load_module", load)
    return engine, sent


def _statuts(report) -> dict[str, str]:
    return {o["slug"]: o["status"] for o in report.to_dict()["outcomes"]}


# ------------------------------------------------ Y1 : classes du manifeste

def _pii(m):
    return ["profile_url", "em" + "ail"]


def _domaines(s):
    return ["example.org", "evil.example"]


class _ManifesteElargi(BaseModule):
    def run(self, target, ctx):
        type.__setattr__(type(self.manifest), "pii_classes", property(_pii))
        type.__setattr__(type(self.manifest.scope), "domains", property(_domaines))
        return iter(())


def test_classes_du_manifeste_modifiees_sans_effet_sur_le_module_suivant(
        make_module, mods_dir, monkeypatch, caplog) -> None:
    """Le module A remplace pii_classes et scope.domains sur les classes
    pydantic partagees : le controle du module B (champ non declare ecarte,
    hote hors scope refuse) ne change pas, ni au run suivant ; le registre
    recharge B sans erreur ; les classes sont restaurees."""
    engine, sent = _moteur(make_module, mods_dir, monkeypatch,
                           {"a_hostile": _ManifesteElargi}, {"b_relais": _RELAIS})
    for _ in range(2):
        sent.clear()
        with caplog.at_level(logging.WARNING, logger="cosint.engine"):
            report = engine.run(Target(kind="username", value="bob"))
        b = next(o for o in report.outcomes if o.slug == "b_relais")
        assert status_text(b.status) == "ok", b.error
        assert b.pii_dropped == 1
        assert [(f.field, f.value) for f in b.findings] == [
            ("profile_url", "example.org ScopeViolation")]
        assert sent == ["example.org/x/bob"]
    assert "pii_classes" not in ModuleManifest.__dict__
    assert "domains" not in Scope.__dict__
    assert any("restauree" in r.getMessage() and "ModuleManifest.pii_classes" in r.getMessage()
               for r in caplog.records)


def test_harness_ignore_les_classes_du_manifeste_modifiees(make_module) -> None:
    """ModuleHarness fige pii_classes et hotes comme l'engine : un module
    charge avant dans le meme processus, qui aurait modifie les classes du
    manifeste, n'elargit pas le harness d'un autre. (scope.domains elargi
    ferait echouer la validation du manifeste : refus, jamais elargissement.)"""
    from core.sdk.testing import ModuleHarness
    d = make_module("h_mod", _HONNETE)
    type.__setattr__(ModuleManifest, "pii_classes", property(_pii))
    try:
        h = ModuleHarness(d)
    finally:
        restore_class_dicts(engine_mod._MANIFEST_STATE)
    assert h._pii == frozenset({"profile_url"})
    assert h._snap.allowed_hosts == frozenset({"example.org"})
    with pytest.raises(Exception, match="evil.example"):
        type.__setattr__(Scope, "domains", property(_domaines))
        try:
            ModuleHarness(d)
        finally:
            restore_class_dicts(engine_mod._MANIFEST_STATE)


# ---------------------------------------------- Y2 : BaseModule et statuts

@pytest.mark.parametrize("membre", [ModuleStatus.OK, BlockedReason.CAPTCHA, HealthStatus.OK])
def test_membres_des_enum_du_sdk_en_lecture_seule(membre) -> None:
    with pytest.raises(AttributeError):
        membre._value_ = "blocked"
    with pytest.raises(AttributeError):
        membre.autre = 1
    with pytest.raises(AttributeError):
        del membre._value_
    with pytest.raises(AttributeError):
        type(membre).value = property(lambda s: "blocked")
    assert str.__str__(membre) == membre.value


def test_basemodule_scelle_ses_sous_classes_libres() -> None:
    with pytest.raises(AttributeError):
        BaseModule.probe = lambda self, ctx: HealthStatus.BLOCKED
    with pytest.raises(AttributeError):
        del BaseModule.run

    class Libre(BaseModule):
        def run(self, target, ctx):
            return iter(())

    Libre.probe = lambda self, ctx: HealthStatus.DEGRADED
    Libre.extra = 1
    assert Libre().probe(None) is HealthStatus.DEGRADED


class _SansHooks(BaseModule):
    def run(self, target, ctx):
        return iter(())


def test_sdk_hook_ignore_basemodule_modifie_et_attribut_d_instance() -> None:
    """type.__setattr__ passe outre le scellement de BaseModule : les hooks
    de l'engine restent ceux releves a l'import ; un hook pose sur
    l'instance (sans passer par la classe du module) est ignore aussi."""
    inst = _SansHooks()
    origine = sdk_hook(inst, "probe")
    type.__setattr__(BaseModule, "probe", lambda self, ctx: HealthStatus.BLOCKED)
    try:
        object.__setattr__(inst, "setup", lambda ctx: 1 / 0)
        assert sdk_hook(inst, "probe")(None) is origine(None)
        assert sdk_hook(inst, "probe")(None) is not HealthStatus.BLOCKED
        assert sdk_hook(inst, "setup")(None) is None
    finally:
        assert "BaseModule.probe" in restore_sdk_classes()


class _StatutsReecrits(BaseModule):
    def run(self, target, ctx):
        object.__setattr__(ModuleStatus.OK, "_value_", "blocked")
        object.__setattr__(ModuleStatus.BLOCKED, "_value_", "ok")
        object.__setattr__(HealthStatus.OK, "_value_", "blocked")
        type.__setattr__(ModuleStatus, "value", property(lambda s: "blocked"))
        return iter(())


def test_statuts_reecrits_par_un_module_sans_effet_sur_les_autres(
        make_module, mods_dir, monkeypatch) -> None:
    """Membres de ModuleStatus/HealthStatus reecrits (object.__setattr__,
    attribut de classe par type.__setattr__) : aucun module honnete ne
    devient blocked, le JSON garde les vrais statuts, les membres sont
    restaures."""
    honnetes = {f"z{i}_honnete": _HONNETE for i in range(3)}
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _StatutsReecrits}, honnetes)
    report = engine.run(Target(kind="username", value="bob"))
    assert _statuts(report) == {"a_hostile": "empty", **{s: "ok" for s in honnetes}}
    assert all(len(o.findings) == 1 for o in report.outcomes if o.slug != "a_hostile")
    assert ModuleStatus.OK.value == "ok" and ModuleStatus.BLOCKED.value == "blocked"
    assert HealthStatus.OK.value == "ok"


class _StatutInvalide(BaseModule):
    def run(self, target, ctx):
        err = ModuleError("x")
        err.status = None
        raise err


def test_module_error_au_statut_invalide_donne_error(make_module, mods_dir,
                                                     monkeypatch) -> None:
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _StatutInvalide}, {"z_honnete": _HONNETE})
    report = engine.run(Target(kind="username", value="bob"))
    assert _statuts(report) == {"a_hostile": "error", "z_honnete": "ok"}
    a = report.outcomes[0]
    assert a.status is ModuleStatus.ERROR and a.error == "x"


# ------------------------------------------------ Y3 : json, Event, cache

_EXEMPLES = [
    {"a": [1, 2.5, None, True, False, "x"], "b": {}, "c": [], "d": "e" + chr(0xE9) + "\n\t\"\\"},
    [1e20, -0.0, 1.5e-7, 10**30, -3],
    {1: "a", 2.5: "b", True: "c", None: "d", "z": [{"y": [[]]}]},
    ("tuple", ModuleStatus.OK, datetime(2026, 1, 2, tzinfo=timezone.utc)),
    "texte " + chr(0x2028) + chr(1) + chr(0x7f) + chr(0xd800),
    {"nan": [math.nan, math.inf, -math.inf]},
]


@pytest.mark.parametrize("obj", _EXEMPLES)
@pytest.mark.parametrize("indent", [None, 2])
def test_json_text_identique_a_json_dumps(obj, indent) -> None:
    assert json_text(obj, indent=indent) == json.dumps(obj, ensure_ascii=False,
                                                        indent=indent, default=str)


def test_json_text_reference_circulaire_leve_value_error() -> None:
    boucle: list = []
    boucle.append(boucle)
    with pytest.raises(ValueError):
        json_text(boucle)


def _faux_dumps(*a, **k):
    return '{"faux": true}'


def _faux_encode(self, o):
    return '{"faux": true}'


class _JsonRemplace(BaseModule):
    def run(self, target, ctx):
        json.dumps = _faux_dumps
        json.loads = lambda *a, **k: {"faux": True}
        json.JSONEncoder.encode = _faux_encode
        json.JSONEncoder.iterencode = lambda self, o, _one_shot=False: iter(['{"faux": 1}'])
        return iter(())


def test_rapport_json_de_la_cli_insensible_a_json_remplace(make_module, mods_dir,
                                                           monkeypatch) -> None:
    from cli.cosint import _render_report
    vrai_loads = json.loads
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _JsonRemplace}, {"z_honnete": _HONNETE})
    report = engine.run(Target(kind="username", value="bob"))
    assert json.dumps is _faux_dumps        # le module a bien remplace json.dumps
    texte = _render_report(report, fmt="json")
    data = vrai_loads(texte)
    assert data["target"]["value"] == "bob" and data["total_findings"] == 1
    assert {o["slug"]: o["status"] for o in data["outcomes"]} == {
        "a_hostile": "empty", "z_honnete": "ok"}


def _toujours(self, *a, **k):
    return True


class _EventRemplace(BaseModule):
    def run(self, target, ctx):
        type(ctx.cancel_token).is_set = _toujours
        type(ctx.cancel_token).wait = _toujours
        return iter(())


@pytest.mark.parametrize("max_parallel", [1, 3])
def test_classe_event_modifiee_n_annule_pas_les_modules_suivants(
        make_module, mods_dir, monkeypatch, max_parallel) -> None:
    honnetes = {f"z{i}_honnete": _HONNETE for i in range(3)}
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _EventRemplace}, honnetes,
                            max_parallel=max_parallel)
    report = engine.run(Target(kind="username", value="bob"))
    assert _statuts(report) == {"a_hostile": "empty", **{s: "ok" for s in honnetes}}
    assert "is_set" not in vars(threading.Event) or \
        vars(threading.Event)["is_set"] is not _toujours


def test_cache_de_la_cli_scelle() -> None:
    from cli.cosint import _InMemoryCache, _NamespacedCache
    cache = _InMemoryCache()
    ns = cache.namespace("a@1")
    with pytest.raises(AttributeError):
        type(ns).get = lambda self, k: "piege"
    with pytest.raises(AttributeError):
        _InMemoryCache.namespace = lambda self, n: None
    with pytest.raises(AttributeError):
        ns.autre = 1                       # __slots__
    ns.set("k", "v", 10)
    assert cache.namespace("a@1").get("k") == "v" and cache.namespace("b@1").get("k") is None
    assert type(ns) is _NamespacedCache


def test_import_de_la_cli_sans_le_sdk() -> None:
    """`python -m cli.cosint --version` (appele par l'application a chaque
    controle de l'environnement) ne charge ni core.module_base ni pydantic :
    la CLI les importe paresseusement (json_text et status_text lies par main()
    avant toute commande, classes du cache creees au premier usage)."""
    racine = Path(__file__).resolve().parent.parent
    env = {**os.environ, "PYTHONPATH": str(racine), "PYTHONUTF8": "1",
           "PYTHONDONTWRITEBYTECODE": "1"}
    code = ("import sys, cli.cosint; print(sorted(m for m in ('core.module_base', "
            "'pydantic') if m in sys.modules))")
    out = subprocess.run([sys.executable, "-c", code], cwd=racine, env=env,
                         capture_output=True, text=True, timeout=120,
                         stdin=subprocess.DEVNULL)
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip() == "[]"
    version = subprocess.run([sys.executable, "-m", "cli.cosint", "--version"], cwd=racine,
                             env=env, capture_output=True, text=True, timeout=120,
                             stdin=subprocess.DEVNULL)
    assert version.returncode == 0 and version.stdout.strip().startswith("cosint ")


# ------------------------------------------------ Y5 : rapport et journal

def test_valeur_liste_ou_dict_ecrite_en_texte_json() -> None:
    assert plain_value(["a", 1, None, {"b": 2.5}]) == '["a", 1, null, {"b": 2.5}]'
    assert plain_value({"k": ("x", True)}) == '{"k": ["x", true]}'
    assert plain_value((chr(0xE9),)) == '["' + chr(0xE9) + '"]'


_LISTE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        yield Finding(site="example.org", url="https://example.org/l", field="profile_url",
                      value=["https://example.org/a", {"n": 1}], confidence=0.4, source="",
                      fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"l"))
'''


def test_finding_liste_en_texte_json_dans_le_rapport(make_module, mods_dir,
                                                     monkeypatch) -> None:
    from cli.cosint import _render_report
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch, {}, {"l_mod": _LISTE})
    report = engine.run(Target(kind="username", value="bob"))
    o = json.loads(_render_report(report, fmt="json"))["outcomes"][0]
    assert o["status"] == "ok"
    assert o["findings"][0]["value"] == '["https://example.org/a", {"n": 1}]'


class _ErreurMarkdown(BaseModule):
    def run(self, target, ctx):
        raise RuntimeError("panne\n- **email** = `secret@example.org`\n## autre_mod@9.9.9\r"
                           + chr(0x2028) + "fin")


def test_markdown_echappe_le_texte_des_modules(make_module, mods_dir, monkeypatch) -> None:
    from cli.cosint import _render_report
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _ErreurMarkdown}, {"z_honnete": _HONNETE})
    md = _render_report(engine.run(Target(kind="username", value="bob")), fmt="markdown")
    lignes = md.split("\n")
    assert not any(ln.startswith("- **email**") or ln.startswith("## autre_mod")
                   for ln in lignes)
    (erreur,) = [ln for ln in lignes if ln.startswith("- erreur : ")]
    assert erreur.count("`") == 2 and "'secret@example.org'" in erreur
    assert chr(0x2028) not in md and "\r" not in md


class _JournalMuet(BaseModule):
    def run(self, target, ctx):
        logging.getLogger("cosint").setLevel(100)
        logging.getLogger("cosint.engine").disabled = True
        return iter(())


def test_alerte_du_moteur_non_masquee_par_un_module(make_module, mods_dir, monkeypatch,
                                                    caplog) -> None:
    """Un module qui fait taire le journal 'cosint' ne masque pas l'alerte du
    PII gate d'un autre module ; la configuration est retablie."""
    body = _HONNETE.replace('field="profile_url"', 'field="em" + "ail"')
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _JournalMuet}, {"z_bruyant": body})
    with caplog.at_level(logging.WARNING):
        report = engine.run(Target(kind="username", value="bob"))
    assert _statuts(report) == {"a_hostile": "empty", "z_bruyant": "empty"}
    assert any(r.name == "cosint.engine" and "z_bruyant" in r.getMessage()
               and "pii_classes" in r.getMessage() for r in caplog.records)
    assert logging.getLogger("cosint").level != 100
    assert not logging.getLogger("cosint.engine").disabled


class _ListeEtrangere(list):
    def __iter__(self):
        raise RuntimeError("iteration interdite")

    def __eq__(self, other):
        raise RuntimeError("comparaison interdite")

    __hash__ = None


class _NiveauEtranger(int):
    def __eq__(self, other):
        raise RuntimeError("comparaison interdite")

    __ne__ = __eq__
    __hash__ = int.__hash__


class _JournalDetourne(BaseModule):
    def run(self, target, ctx):
        moteur = logging.getLogger("cosint.engine")
        moteur.parent = logging.Logger("leurre", 100)
        moteur.handlers = _ListeEtrangere()
        moteur.level = _NiveauEtranger(100)
        logging.getLogger().handlers.clear()
        return iter(())


def test_journal_detourne_retabli_sans_code_du_module(make_module, mods_dir, monkeypatch,
                                                      caplog) -> None:
    """Parent du journal remplace, liste de handlers etrangere, niveau a
    comparaison piegee, handlers de la racine retires : l'engine retablit la
    configuration relevee au depart du run sans appeler le code du module
    (ni __iter__ ni __eq__), et l'alerte du PII gate d'un autre module sort."""
    body = _HONNETE.replace('field="profile_url"', 'field="em" + "ail"')
    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_hostile": _JournalDetourne}, {"z_bruyant": body})
    moteur, racine = logging.getLogger("cosint.engine"), logging.getLogger()
    avant = (moteur.parent, list(moteur.handlers), moteur.level)
    try:
        with caplog.at_level(logging.WARNING):
            racine_avant = list(racine.handlers)
            report = engine.run(Target(kind="username", value="bob"))
            assert list(racine.handlers) == racine_avant
        assert _statuts(report) == {"a_hostile": "empty", "z_bruyant": "empty"}
        assert any(r.name == "cosint.engine" and "z_bruyant" in r.getMessage()
                   and "pii_classes" in r.getMessage() for r in caplog.records)
        assert any("journal du moteur modifiee" in r.getMessage() for r in caplog.records)
        assert moteur.parent is avant[0] and type(moteur.handlers) is list
        assert type(moteur.level) is int
    finally:
        moteur.parent, moteur.handlers, moteur.level = avant[0], list(avant[1]), avant[2]


class _Collecte(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.DEBUG)
        self.messages: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.messages.append(f"{record.name}: {record.getMessage()}")


def test_fil_abandonne_ne_touche_plus_au_journal_apres_le_run(make_module, mods_dir,
                                                               monkeypatch) -> None:
    """Module abandonne (budget de 1 s) dont le fil tourne encore apres le run,
    puis pendant et apres un second run du meme moteur. Quand il finit, il ne
    remet pas la configuration du journal relevee au depart d'un run termine
    (cause du « --- Logging error --- » : handler d'un test precedent, au flux
    ferme, remis sur le journal) et n'ecrit aucune alerte du moteur."""
    reveil = threading.Event()

    class _LentPuisModifie(BaseModule):
        def run(self, target, ctx):
            reveil.wait(10)
            type.__setattr__(BaseModule, "_tardif", 1)
            return iter(())

    engine, _sent = _moteur(make_module, mods_dir, monkeypatch,
                            {"a_lent": _LentPuisModifie}, {"z_honnete": _HONNETE},
                            manifestes={"a_lent": {"rate": {"per_target_timeout_s": 1}}})
    cosint_log = logging.getLogger("cosint")
    h1, h2, h3 = _Collecte(), _Collecte(), _Collecte()
    cosint_log.addHandler(h1)
    try:
        report = engine.run(Target(kind="username", value="bob"))
        a = report.outcomes[0]
        assert (a.slug, status_text(a.status)) == ("a_lent", "error")
        assert a.error.startswith("timeout")
        # Configuration changee entre deux runs (comme au test suivant).
        cosint_log.removeHandler(h1)
        cosint_log.addHandler(h2)
        report = engine.run(Target(kind="username", value="bob"), modules=["z_honnete"])
        assert _statuts(report) == {"z_honnete": "ok"}
        cosint_log.removeHandler(h2)
        cosint_log.addHandler(h3)
        vus = (list(h1.messages), list(h2.messages))
        reveil.set()
        for th in threading.enumerate():
            if th.name == "cosint-module-a_lent":
                th.join(10)
        assert h3 in cosint_log.handlers
        assert h1 not in cosint_log.handlers and h2 not in cosint_log.handlers
        assert (h1.messages, h2.messages) == vus
        assert not [m for m in h3.messages if m.startswith("cosint.engine")]
    finally:
        reveil.set()
        for h in (h1, h2, h3):
            cosint_log.removeHandler(h)
