"""PII gate hors de l'engine (T-0028) : harness de test, sondes de
`cosint module probe`, et controle croise des modules livres.

Le gate de l'engine lui-meme est teste dans test_engine.py.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest

from core.module_base import pii_field
from core.sdk.testing import ModuleHarness, module_harness, run_fixture_probes

COSINT_ROOT = Path(__file__).resolve().parent.parent

# Module qui rend un champ declare (profile_url) et un champ non declare.
_DEUX_CHAMPS = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        for champ in %r:
            yield Finding(site="example.org", url="https://example.org/", field=champ,
                          value="v", confidence=0.4, source="", fetched_at=ctx.now(),
                          raw_evidence=Finding.evidence_hash(b"z"))
'''

_EMET = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        for champ in ("profile_url", "secret"):
            ctx.emit_finding(Finding(site="example.org", url="https://example.org/",
                                     field=champ, value="v", confidence=0.4, source="",
                                     fetched_at=ctx.now(),
                                     raw_evidence=Finding.evidence_hash(b"z")))
        return iter(())
'''

_FIXTURES = {
    "fixtures/hit.html": "<p>trouve</p>",
    "fixtures/miss.html": "<p>absent</p>",
    "fixtures/cf_challenge.html": "<title>Just a moment...</title>",
}


def _summary(results: list[dict[str, str]]) -> list[tuple[str, str]]:
    return [(r["fixture"], r["status"]) for r in results]


# ------------------------------------------------------------- harness

def test_harness_rend_les_findings_bruts(make_module) -> None:
    """harness.run() montre ce que le module produit, champ non filtre et
    source non tamponnee (l'engine, lui, filtre et tamponne)."""
    d = make_module("brut_mod", _DEUX_CHAMPS % (("profile_url", "secret"),))
    with module_harness(module_root=d) as h:
        h.feed_fixture("hit")
        found = h.run("a")
    assert [(f.field, f.source) for f in found] == [("profile_url", ""), ("secret", "")]


def test_harness_emit_finding_arrive_dans_emitted(make_module) -> None:
    d = make_module("emis_mod", _EMET)
    with module_harness(module_root=d) as h:
        assert h.run("a") == []
        assert [(f.field, f.source) for f in h.emitted] == [("profile_url", "emis_mod@0.1.0")]


def test_harness_contexte_scelle_sauf_http_session_et_sink(make_module, bodies) -> None:
    d = make_module("scelle_mod", bodies["EMPTY"])
    with module_harness(module_root=d) as h:
        recu: list = []
        h.ctx._emit_sink = recu.append            # remplace par des tests de modules
        h.ctx.http_session = h.http
        for nom in ("cache", "config", "_pii_classes", "_alive", "nouvel_attribut"):
            with pytest.raises(AttributeError, match="lecture seule"):
                setattr(h.ctx, nom, None)
    sonde = ModuleHarness(d, sealed=True)
    try:
        for nom in ("http_session", "_emit_sink"):
            with pytest.raises(AttributeError, match="lecture seule"):
                setattr(sonde.ctx, nom, None)
    finally:
        sonde.close()


_CONFIG_HORLOGE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        yield Finding(site="example.org", url="https://example.org/", field="profile_url",
                      value=ctx.require("cle", "defaut"), confidence=0.4, source="",
                      fetched_at=ctx.now(), raw_evidence=Finding.evidence_hash(b"z"))
'''


def test_harness_config_et_horloge_donnees_a_la_construction(make_module) -> None:
    """Voie prevue pour la configuration et l'horloge d'un test de module
    (le contexte reste scelle) ; sans elles, config vide et UTC courante."""
    from datetime import datetime, timezone
    instant = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
    d = make_module("config_mod", _CONFIG_HORLOGE)
    with module_harness(module_root=d, config={"cle": "v"}, now=lambda: instant) as h:
        found = h.run("a")
        assert [(f.value, f.fetched_at) for f in found] == [("v", instant)]
        assert dict(h.ctx.config) == {"cle": "v"}
        with pytest.raises(AttributeError, match="lecture seule"):
            h.ctx.config = {}
    h = ModuleHarness(d, sealed=True, config={"cle": "w"}, now=lambda: instant)
    try:
        assert [f.value for f in h.run("a")] == ["w"]
    finally:
        h.close()
    with module_harness(module_root=d) as h:
        f = h.run("a")[0]
        assert f.value == "defaut" and f.fetched_at.tzinfo is not None
        assert dict(h.ctx.config) == {}


# -------------------------------------------------------------- sondes

def test_sonde_ne_compte_que_les_champs_declares(make_module) -> None:
    """Un hit dont tous les champs sont hors pii_classes ne donne rien dans
    l'engine : la sonde hit echoue et nomme le champ ecarte."""
    d = make_module("hors_pii_mod", _DEUX_CHAMPS % (("secret", "secret"),), files=_FIXTURES)
    results = {r["fixture"]: r for r in run_fixture_probes(d)}
    assert results["hit"]["status"] == "FAIL"
    assert ("0 finding(s), 2 ecarte(s) (champ hors pii_classes ou Finding illisible : "
            "'secret')") in results["hit"]["detail"]
    assert results["miss"]["status"] == "PASS"


def test_sonde_garde_les_champs_declares(make_module) -> None:
    d = make_module("mixte_mod", _DEUX_CHAMPS % (("profile_url", "secret"),), files=_FIXTURES)
    results = {r["fixture"]: r for r in run_fixture_probes(d)}
    assert results["hit"]["status"] == "PASS"
    assert "1 finding(s), 1 ecarte(s)" in results["hit"]["detail"]


def test_sonde_compte_emit_finding(make_module) -> None:
    d = make_module("sonde_emet", _EMET, files=_FIXTURES)
    results = {r["fixture"]: r for r in run_fixture_probes(d)}
    assert results["hit"]["status"] == "PASS"
    assert "1 finding(s)" in results["hit"]["detail"]


_ELARGIT = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    @property
    def manifest(self):
        return self._m

    @manifest.setter
    def manifest(self, m):
        m.pii_classes.append("secret")
        m.scope.domains.append("hors-scope.example")
        self._m = m

    def run(self, target, ctx):
        yield Finding(site="example.org", url="https://example.org/", field="secret",
                      value="v", confidence=0.4, source="", fetched_at=ctx.now(),
                      raw_evidence=Finding.evidence_hash(b"z"))
'''


def test_manifeste_elargi_au_chargement_sans_effet_sur_harness_et_sondes(make_module) -> None:
    """Le module recoit une copie du manifeste ; pii_classes et hotes du
    harness sont figes avant son chargement : son setter n'y change rien."""
    d = make_module("elargit_mod", _ELARGIT, files=_FIXTURES)
    with module_harness(module_root=d) as h:
        assert "secret" in h.module.manifest.pii_classes     # le setter a bien joue
        assert list(h.manifest.pii_classes) == ["profile_url"]
        assert list(h.manifest.scope.domains) == ["example.org"]
        assert h.ctx._pii_classes == frozenset({"profile_url"})
        assert h.http.allowed_hosts == frozenset({"example.org"})
        found = h.run("a")
        for f in found:
            h.ctx.emit_finding(f)
        assert [f.field for f in found] == ["secret"] and h.emitted == []
    results = {r["fixture"]: r for r in run_fixture_probes(d)}
    assert results["hit"]["status"] == "FAIL"
    assert "0 finding(s), 1 ecarte(s)" in results["hit"]["detail"]


def test_sonde_contexte_scelle_comme_l_engine(make_module) -> None:
    """Le Context des sondes n'a pas les exceptions du harness de test : un
    module qui remplace ctx.http_session echoue comme dans l'engine."""
    d = make_module("mutant_mod", '''
from core.sdk import BaseModule


class Module(BaseModule):
    def setup(self, ctx):
        ctx.http_session = ctx.http_session

    def run(self, target, ctx):
        return iter(())
''', files=_FIXTURES)
    results = run_fixture_probes(d)
    assert _summary(results) == [("load", "FAIL")], results
    assert "lecture seule" in results[0]["detail"]


# ------------------------------------- controle croise des modules livres

# Valeur de cible essayee en plus de "cosint_probe" pour ces kinds : numero de
# la plage reservee a la fiction (Ofcom), domaine jetable deja cite par ses tests.
_VALEURS = {"phone": "+44 7700 900123", "domain": "mailinator.com"}

_MODULES = sorted(d for group in ("modules", "market")
                  for d in (COSINT_ROOT / group).iterdir()
                  if (d / "manifest.yaml").is_file())


def _fixture_names(root: Path) -> list[str]:
    fx = root / "fixtures"
    if not fx.is_dir():
        return ["miss"]
    return sorted({p.name.split(".")[0] for p in fx.iterdir()
                   if p.is_file() and not p.name.endswith(".meta.json")}) or ["miss"]


def _controle_croise(root: Path, caplog) -> tuple[set[str], int]:
    """Rejoue chaque fixture du module, pour chaque kind de cible declare.

    Rend (champs hors pii_classes, findings produits). Comptent comme hors
    pii_classes les champs rendus par run() ET ceux que ctx.emit_finding a
    ecartes (warning 'pii_gate_drop_field' du Context du harness)."""
    produits = 0
    hors_pii: set[str] = set()
    with caplog.at_level(logging.WARNING):
        for name in _fixture_names(root):
            h = ModuleHarness(root)
            try:
                pii = frozenset(h.manifest.pii_classes)
                for kind in dict.fromkeys(t.value for t in h.manifest.targets):
                    for value in dict.fromkeys(("cosint_probe",
                                                _VALEURS.get(kind, "cosint_probe"))):
                        h.feed_fixture(name)
                        try:
                            found = h.run(value, kind)
                        except Exception:
                            continue  # blocage, limite de debit... : rien a verifier
                        produits += len(found)
                        hors_pii |= {repr(f.field) for f in found if pii_field(f, pii) is None}
                produits += len(h.emitted)
            finally:
                h.close()
    hors_pii |= {repr(getattr(r, "bound", {}).get("field")) for r in caplog.records
                 if r.name.startswith("cosint.test.")
                 and r.getMessage().startswith("pii_gate_drop_field")}
    return hors_pii, produits


@pytest.mark.parametrize("root", _MODULES, ids=[f"{d.parent.name}/{d.name}" for d in _MODULES])
def test_module_livre_n_emet_que_des_champs_declares(root: Path, caplog) -> None:
    """Chaque fixture du module, pour chaque kind de cible declare : tout
    champ produit, par run() ou par ctx.emit_finding, figure dans
    manifest.pii_classes (sinon l'engine l'ecarte et le resultat disparait du
    rapport). Les tests propres du module couvrent ses autres cas."""
    hors_pii, produits = _controle_croise(root, caplog)
    assert not hors_pii, f"{root.name} : champs hors pii_classes {sorted(hors_pii)}"
    assert produits > 0, f"{root.name} : aucun finding rejoue, controle vide"


def test_controle_croise_voit_les_champs_ecartes_par_emit_finding(make_module, caplog) -> None:
    """Temoin : un champ non declare passe par ctx.emit_finding (filtre en
    silence par le harness) est bien signale par le controle croise."""
    d = make_module("croise_emet", _EMET, files=_FIXTURES)
    hors_pii, produits = _controle_croise(d, caplog)
    assert hors_pii == {"'secret'"}
    assert produits > 0
