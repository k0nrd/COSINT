"""`cosint module probe` d'un module `offline: true` : seule `miss` est rejouee.

Un module hors ligne ne lit aucune reponse HTTP : `hit`, `blocked` et
`soft_404` n'ont pas de sens pour lui, et aucun fichier de fixture n'est exige.
`miss` reste un vrai controle : le module se charge, ne plante pas, ne trouve
rien pour la valeur de sonde et n'envoie rien. Tout est hors ligne.
"""
from __future__ import annotations

import json

import pytest

from cli.cosint import main
from core.sdk.testing import run_fixture_probes

# Envoie une requete alors que le manifeste dit `offline: true`.
EGRESS_MODULE = """
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        ctx.http_session.get("https://example.org/u/" + target.value)
        return iter(())
"""


def _summary(results: list[dict[str, str]]) -> list[tuple[str, str]]:
    return [(r["fixture"], r["status"]) for r in results]


@pytest.mark.parametrize("slug", ["phone_parse", "disposable_email"])
def test_probe_des_modules_hors_ligne_livres(capsys, slug) -> None:
    rc = main(["module", "probe", slug, "--format", "json"])
    data = json.loads(capsys.readouterr().out)
    assert rc == 0, data
    assert data["ok"] is True
    assert _summary(data["probes"]) == [("miss", "PASS")]
    assert "hors ligne" in data["probes"][0]["detail"]


@pytest.mark.parametrize("probe", [{}, {"soft_404": "fixtures/soft.html"}],
                         ids=["sans_soft_404", "soft_404_declaree"])
def test_hors_ligne_sans_aucun_fichier_de_fixture(make_module, bodies, probe) -> None:
    d = make_module("calc_mod", bodies["EMPTY"],
                    manifest={"offline": True, "probe": probe})
    results = run_fixture_probes(d)
    assert _summary(results) == [("miss", "PASS")], results
    assert "no fixtures" not in results[0]["detail"]


def test_hors_ligne_qui_envoie_une_requete_echoue(make_module) -> None:
    d = make_module("bavard_mod", EGRESS_MODULE, manifest={"offline": True})
    results = run_fixture_probes(d)
    assert _summary(results) == [("miss", "FAIL")], results
    assert "ScopeViolation" in results[0]["detail"]


def test_hors_ligne_qui_trouve_toujours_quelque_chose_echoue(make_module, bodies) -> None:
    d = make_module("bavard_mod", bodies["OK"], manifest={"offline": True})
    results = run_fixture_probes(d)
    assert _summary(results) == [("miss", "FAIL")], results
    assert "1 finding(s)" in results[0]["detail"]


def test_hors_ligne_qui_ne_se_charge_pas_echoue(make_module) -> None:
    d = make_module("casse_mod", "raise RuntimeError('boum')\n",
                    manifest={"offline": True})
    results = run_fixture_probes(d)
    assert _summary(results) == [("load", "FAIL")], results
    assert "chargement impossible" in results[0]["detail"]
