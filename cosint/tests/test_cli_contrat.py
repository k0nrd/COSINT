"""Contrat CLI JSON consomme par l'application Electron (src/shared/cosintModules.ts)."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from cli.cosint import main

COSINT_ROOT = Path(__file__).resolve().parent.parent
MODULE_KEYS = {"slug", "name", "version", "kind", "targets", "trust_tier", "state",
               "path", "description", "author", "domains", "domains_total", "license",
               "issues"}
# Cles ecrites SEULEMENT quand elles sont vraies (E9) : absentes sinon.
OPTIONAL_MODULE_KEYS = {"opsec_notice", "offline"}
# Notice conforme a opsec_notice=true : chaque langue nomme le VPN.
NOTICE_VPN = {
    "fr": ("Module de test : lecture de donnees publiques uniquement, interet legitime "
           "RGPD. Votre adresse IP est visible des sites contactes : utilisez un VPN."),
    "en": ("Test module: public data only, legitimate interest under GDPR. The "
           "contacted sites see your IP address: use a VPN."),
}
# Module qui n'envoie rien : aucune reference a la session HTTP (regle du linter
# pour offline=true).
OFFLINE_MODULE = """
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        return iter(())
"""
LINT_MANIFEST_KEYS = {"slug", "name", "version", "kind", "trust_tier", "author", "domains"}


def run_cli(capsys, *argv: str) -> tuple[int, str, str]:
    rc = main(list(argv))
    out, err = capsys.readouterr()
    return rc, out, err


def _env() -> dict[str, str]:
    env = dict(os.environ)
    env.update({"PYTHONPATH": str(COSINT_ROOT), "PYTHONUTF8": "1",
                "PYTHONIOENCODING": "utf-8", "NO_COLOR": "1",
                "PYTHONDONTWRITEBYTECODE": "1"})
    env.pop("UNIVERSAL_LOOKUP_MODULES_PATH", None)
    return env


# ------------------------------------------------------------- version / usage

def test_version_affiche_cosint_0_4_1(capsys) -> None:
    with pytest.raises(SystemExit) as exc:
        main(["--version"])
    assert exc.value.code == 0
    assert capsys.readouterr().out.strip() == "cosint 0.4.1"


def test_erreur_usage_sort_en_code_1(capsys) -> None:
    with pytest.raises(SystemExit) as exc:
        main(["lookup"])  # --target manquant
    assert exc.value.code == 1
    with pytest.raises(SystemExit) as exc:
        main(["lookup", "--target", "x", "--timeout", "abc"])
    assert exc.value.code == 1


# ------------------------------------------------------------- module list

def test_list_json_forme_du_contrat(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    (mods_dir / "pas_un_module").mkdir()  # sans manifest : ignore
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json",
                         "--modules-dir", str(mods_dir))
    assert rc == 0
    data = json.loads(out)
    assert data["cosint_version"] == "0.4.1"
    assert [m["slug"] for m in data["modules"]] == ["ok_mod"]
    m = data["modules"][0]
    assert set(m) == MODULE_KEYS
    assert m["state"] == "declared"
    assert m["trust_tier"] == "local"
    assert Path(m["path"]).is_absolute()
    assert m["domains"] == ["example.org"]
    assert m["domains_total"] == 1
    assert m["author"] == "Testeur"
    assert m["license"] == "MIT"


def _list(capsys, mods_dir) -> dict[str, dict]:
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json",
                         "--modules-dir", str(mods_dir))
    assert rc == 0
    return {m["slug"]: m for m in json.loads(out)["modules"]}


def test_list_domains_total_egale_le_nombre_d_hotes_declares(capsys, make_module,
                                                             mods_dir) -> None:
    hosts = ["example.org", "a.example.org", "b.example.org"]
    make_module("trois_mod", manifest={
        "scope": {"domains": hosts},
        "data_sources": [f"https://{h}/" for h in hosts],
    })
    m = _list(capsys, mods_dir)["trois_mod"]
    assert m["state"] == "declared", m["issues"]
    assert m["domains"] == hosts
    assert m["domains_total"] == len(hosts) == 3
    assert type(m["domains_total"]) is int


def test_list_opsec_notice_et_offline_seulement_si_vrais(capsys, make_module,
                                                         mods_dir) -> None:
    make_module("muet_mod")
    make_module("faux_mod", manifest={"opsec_notice": False, "offline": False})
    make_module("opsec_mod", manifest={"opsec_notice": True, "legal_notice": NOTICE_VPN})
    make_module("local_mod", OFFLINE_MODULE, manifest={"offline": True})
    mods = _list(capsys, mods_dir)
    for slug in ("muet_mod", "faux_mod", "opsec_mod", "local_mod"):
        assert mods[slug]["state"] == "declared", (slug, mods[slug]["issues"])
    assert set(mods["muet_mod"]) == MODULE_KEYS
    assert set(mods["faux_mod"]) == MODULE_KEYS
    assert set(mods["opsec_mod"]) == MODULE_KEYS | {"opsec_notice"}
    assert mods["opsec_mod"]["opsec_notice"] is True
    assert set(mods["local_mod"]) == MODULE_KEYS | {"offline"}
    assert mods["local_mod"]["offline"] is True


def test_list_module_refuse_total_et_opsec_au_mieux_jamais_offline(capsys, make_module,
                                                                    mods_dir) -> None:
    # Refuse au controle du code : le manifeste brut dit offline, la liste ne le
    # repete pas (seul un module admis peut tenir cette promesse).
    make_module("bad_off", "import subprocess\n", manifest={"offline": True})
    make_module("bad_ops", "import subprocess\n",
                manifest={"opsec_notice": True, "legal_notice": NOTICE_VPN})
    # Manifeste invalide : 60 hotes, la liste en garde 50 et annonce le total.
    hosts = [f"d{i}.example.org" for i in range(60)]
    make_module("bad_big", manifest={"scope": {"domains": hosts}, "opsec_notice": True})
    mods = _list(capsys, mods_dir)
    for slug in ("bad_off", "bad_ops", "bad_big"):
        assert mods[slug]["state"] == "refused", slug
    assert set(mods["bad_off"]) == MODULE_KEYS
    assert mods["bad_off"]["domains_total"] == 1
    assert set(mods["bad_ops"]) == MODULE_KEYS | {"opsec_notice"}
    assert mods["bad_ops"]["opsec_notice"] is True
    assert len(mods["bad_big"]["domains"]) == 50
    assert mods["bad_big"]["domains_total"] == 60
    assert mods["bad_big"]["opsec_notice"] is True
    assert "offline" not in mods["bad_big"]


def test_list_modules_livres_reels_portent_les_cles_du_contrat(capsys) -> None:
    """Arbre reel : `domains` liste au plus _MAX_DOMAINS hotes (T-0028 R9), le
    total reste dans domains_total ; aucun module ne porte a la fois
    opsec_notice et offline."""
    from core.registry import _MAX_DOMAINS
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json")
    assert rc == 0
    mods = json.loads(out)["modules"]
    assert len(mods) >= 13
    for m in mods:
        assert MODULE_KEYS <= set(m) <= MODULE_KEYS | OPTIONAL_MODULE_KEYS, m["slug"]
        assert len(m["domains"]) == min(m["domains_total"], _MAX_DOMAINS), m["slug"]
        assert not (m.get("opsec_notice") and m.get("offline")), m["slug"]
        for key in OPTIONAL_MODULE_KEYS & set(m):
            assert m[key] is True, (m["slug"], key)


def test_list_modules_refuses_listes_avec_issues(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    make_module("bad_mod", "import subprocess\n")
    bad_yaml = mods_dir / "yaml_casse"
    bad_yaml.mkdir()
    (bad_yaml / "manifest.yaml").write_text("slug: [non ferme\n", encoding="utf-8")
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json",
                         "--modules-dir", str(mods_dir))
    assert rc == 0
    mods = {m["slug"]: m for m in json.loads(out)["modules"]}
    assert mods["ok_mod"]["state"] == "declared"
    bad = mods["bad_mod"]
    assert bad["state"] == "refused"
    assert set(bad) == MODULE_KEYS
    codes = {(i["code"], i["severity"], i.get("file")) for i in bad["issues"]}
    assert ("A010", "error", "module.py") in codes
    # Licence d'un module refuse : relue au mieux depuis le manifeste brut.
    assert bad["license"] == "MIT"
    assert mods["yaml_casse"]["state"] == "refused"
    assert mods["yaml_casse"]["issues"][0]["code"] == "L002"
    assert set(mods["yaml_casse"]) == MODULE_KEYS
    assert mods["yaml_casse"]["license"] is None


def test_list_plusieurs_modules_dir(capsys, make_module, tmp_path) -> None:
    make_module("mod_a", root=tmp_path / "d1")
    make_module("mod_b", root=tmp_path / "d2")
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json",
                         "--modules-dir", str(tmp_path / "d1"),
                         "--modules-dir", str(tmp_path / "d2"))
    assert rc == 0
    assert sorted(m["slug"] for m in json.loads(out)["modules"]) == ["mod_a", "mod_b"]


def test_list_collision_ne_plante_pas(capsys, make_module, tmp_path) -> None:
    make_module("dup_mod", root=tmp_path / "d1")
    make_module("dup_mod", root=tmp_path / "d2")
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json",
                         "--modules-dir", str(tmp_path / "d1"),
                         "--modules-dir", str(tmp_path / "d2"))
    assert rc == 0
    states = sorted(m["state"] for m in json.loads(out)["modules"])
    assert states == ["declared", "refused"]


def test_list_independant_du_cwd(tmp_path) -> None:
    """cwd quelconque + PYTHONPATH : le dossier modules/ du paquet est trouve."""
    proc = subprocess.run(
        [sys.executable, "-m", "cli.cosint", "module", "list", "--format", "json"],
        cwd=tmp_path, env=_env(), capture_output=True, text=True,
        encoding="utf-8", timeout=120, stdin=subprocess.DEVNULL,
    )
    assert proc.returncode == 0, proc.stderr
    slugs = {m["slug"]: m for m in json.loads(proc.stdout)["modules"]}
    assert slugs["mastodon_profile"]["state"] == "declared"
    assert Path(slugs["mastodon_profile"]["path"]) == COSINT_ROOT / "modules" / "mastodon_profile"


def test_list_honore_universal_lookup_modules_path(capsys, make_module, tmp_path,
                                                    monkeypatch) -> None:
    make_module("env_mod", root=tmp_path / "envdir")
    monkeypatch.setenv("UNIVERSAL_LOOKUP_MODULES_PATH", str(tmp_path / "envdir"))
    rc, out, _ = run_cli(capsys, "module", "list", "--format", "json")
    assert rc == 0
    slugs = {m["slug"] for m in json.loads(out)["modules"]}
    assert {"env_mod", "mastodon_profile"} <= slugs


# ------------------------------------------------------------- lookup

def test_lookup_out_ecrit_le_rapport_et_stdout_reste_vide(capsys, make_module,
                                                          mods_dir, tmp_path) -> None:
    make_module("ok_mod")
    out_file = tmp_path / "rapport.json"
    rc, out, err = run_cli(capsys, "lookup", "--target=alice", "--kind", "username",
                           "--modules", "ok_mod", "--format", "json",
                           "--out", str(out_file), "--modules-dir", str(mods_dir))
    assert rc == 0
    assert out == ""
    assert "[cosint] ok_mod: ok" in err
    assert "POLLUTION_STDOUT" in err  # print() du module redirige vers stderr
    report = json.loads(out_file.read_text(encoding="utf-8"))
    assert report["target"] == {"kind": "username", "value": "alice", "locale": "fr"}
    assert report["total_findings"] == 1
    o = report["outcomes"][0]
    assert {"slug", "version", "status", "duration_s", "error", "blocked_reason",
            "findings"} <= set(o)
    assert o["status"] == "ok"
    f = o["findings"][0]
    assert f["source"] == "ok_mod@0.1.0"
    assert f["field"] == "profile_url"
    assert report["correlations"][0]["trust_tiers"] == ["local"]
    assert not list(tmp_path.glob(".rapport.json.*"))  # pas de fichier temporaire residuel


def test_lookup_stdout_json_non_pollue(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    rc, out, _ = run_cli(capsys, "lookup", "--target", "bob", "--kind", "username",
                         "--format", "json", "--modules-dir", str(mods_dir))
    assert rc == 0
    assert json.loads(out)["total_findings"] == 1


def test_lookup_stdout_non_pollue_en_sous_processus(make_module, mods_dir, tmp_path) -> None:
    make_module("ok_mod")
    proc = subprocess.run(
        [sys.executable, "-m", "cli.cosint", "lookup", "--target=héllo✓", "--kind",
         "username", "--format", "json", "--modules-dir", str(mods_dir)],
        cwd=tmp_path, env=_env(), capture_output=True, timeout=120,
        stdin=subprocess.DEVNULL,
    )
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    data = json.loads(proc.stdout.decode("utf-8"))
    assert data["target"]["value"] == "héllo✓"
    assert b"POLLUTION_STDOUT" in proc.stderr


@pytest.mark.parametrize(
    ("specs", "attendu"),
    [
        ({"ok_mod": "OK", "err_mod": "ERROR"}, 0),
        ({"vide_mod": "EMPTY"}, 0),
        ({"blk_mod": "BLOCKED"}, 2),
        ({"err_mod": "ERROR"}, 3),
    ],
)
def test_lookup_codes_de_sortie(capsys, make_module, mods_dir, bodies, specs, attendu) -> None:
    for slug, body in specs.items():
        make_module(slug, bodies[body])
    rc, out, _ = run_cli(capsys, "lookup", "--target", "x", "--kind", "username",
                         "--format", "json", "--modules-dir", str(mods_dir))
    assert rc == attendu
    assert len(json.loads(out)["outcomes"]) == len(specs)


def test_lookup_aucun_module_eligible_code_1(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    rc, _, err = run_cli(capsys, "lookup", "--target", "x@y.org", "--kind", "email",
                         "--format", "json", "--modules-dir", str(mods_dir))
    assert rc == 1
    assert "aucun module eligible" in err


def test_lookup_timeout_par_module(capsys, make_module, mods_dir, bodies) -> None:
    make_module("lent_mod", bodies["SLOW"])
    t0 = time.monotonic()
    rc, out, err = run_cli(capsys, "lookup", "--target", "x", "--kind", "username",
                           "--format", "json", "--timeout", "1",
                           "--modules-dir", str(mods_dir))
    assert time.monotonic() - t0 < 10
    assert rc == 3
    o = json.loads(out)["outcomes"][0]
    assert (o["status"], o["error"]) == ("error", "timeout")
    assert "[cosint] lent_mod: error" in err


# ------------------------------------------------------------- palier retire

# Ancien manifeste du palier « offensive », retire (D15) : il doit etre refuse.
_ANCIEN_PROFIL = {
    "bypass_methods": ["ua_spoofing"],
    "legal_waiver": "Test : l'operateur assume la conformite legale de cet usage.",
    "rationale": "module de test du palier retire",
}


@pytest.mark.parametrize("drapeau", ["--include-offensive", "-y"])
def test_option_include_offensive_n_existe_plus(capsys, mods_dir, monkeypatch,
                                                drapeau: str) -> None:
    # --modules-dir vide : meme si l'option etait acceptee, aucun module livre
    # ne tournerait (aucune requete reelle depuis ce test).
    monkeypatch.delenv("UNIVERSAL_LOOKUP_MODULES_PATH", raising=False)
    with pytest.raises(SystemExit) as exc:
        main(["lookup", "--target", "x", "--kind", "username",
              "--modules-dir", str(mods_dir), drapeau])
    assert exc.value.code == 1
    assert f"unrecognized arguments: {drapeau}" in capsys.readouterr().err


@pytest.mark.parametrize("extra", [
    {"trust_tier": "offensive"},
    {"trust_tier": "offensive", "offensive_profile": _ANCIEN_PROFIL},
], ids=["palier_seul", "palier_et_profil"])
def test_manifeste_offensive_est_refuse(capsys, make_module, mods_dir, extra) -> None:
    d = make_module("off_mod", manifest=extra)
    m = _list(capsys, mods_dir)["off_mod"]
    assert (m["state"], m["trust_tier"]) == ("refused", "local")
    l003 = [i["message"] for i in m["issues"] if i["code"] == "L003"]
    assert any("n'existe plus" in msg for msg in l003), m["issues"]

    rc, _, err = run_cli(capsys, "lookup", "--target", "x", "--kind", "username",
                         "--format", "json", "--modules-dir", str(mods_dir))
    assert rc == 1 and "aucun module eligible" in err

    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 1 and data["ok"] is False
    assert data["manifest"] is None


def test_rapport_sans_cles_du_palier_retire(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    rc, out, _ = run_cli(capsys, "lookup", "--target", "x", "--kind", "username",
                         "--format", "json", "--modules-dir", str(mods_dir))
    assert rc == 0
    report = json.loads(out)
    assert "bypass_methods" not in report["outcomes"][0]
    assert "has_offensive_source" not in report["correlations"][0]

    rc, out, _ = run_cli(capsys, "lookup", "--target", "x", "--kind", "username",
                         "--format", "markdown", "--modules-dir", str(mods_dir))
    assert rc == 0
    assert "## ok_mod@0.1.0" in out and "## Entites correlees" in out
    assert "offensive" not in out.lower() and "bypass" not in out.lower()


# ------------------------------------------------------------- lint / probe

def test_lint_json_s000_ne_change_pas_ok(capsys, make_module) -> None:
    d = make_module("ok_mod")
    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 0 and data["ok"] is True
    assert all(i["severity"] == "warning" for i in data["issues"])


def test_lint_json_module_refuse(capsys, make_module) -> None:
    d = make_module("bad_mod", "import subprocess\n")
    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 1 and data["ok"] is False
    issue = next(i for i in data["issues"] if i["code"] == "A010")
    assert issue == {"code": "A010", "severity": "error", "file": "module.py", "line": 1,
                     "message": issue["message"]}


def test_lint_json_porte_l_identite_du_manifeste(capsys, make_module) -> None:
    """Cle "manifest" lue par l'application a l'import d'un dossier
    (parseLintIdentity) : sept cles, auteur = nom seul."""
    d = make_module("ok_mod", manifest={
        "author": {"name": "Testeur", "url": "https://example.org/contact",
                   "email": "contact@example.org"},
    })
    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 0 and set(data) == {"ok", "issues", "manifest"}
    assert set(data["manifest"]) == LINT_MANIFEST_KEYS
    assert data["manifest"] == {
        "slug": "ok_mod", "name": "Module ok_mod", "version": "0.1.0",
        "kind": "username", "trust_tier": "local", "author": "Testeur",
        "domains": ["example.org"],
    }
    # L'adresse de contact n'est jamais recopiee dans la sortie.
    assert "example.org/contact" not in out and "@" not in json.dumps(data["manifest"])


def test_lint_json_identite_presente_meme_si_le_code_est_refuse(capsys, make_module) -> None:
    d = make_module("bad_mod", "import subprocess\n")
    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 1 and data["ok"] is False
    assert data["manifest"]["slug"] == "bad_mod"


def test_lint_json_identite_nulle_si_manifeste_illisible(capsys, tmp_path) -> None:
    d = tmp_path / "casse"
    d.mkdir()
    (d / "manifest.yaml").write_text("slug: [non ferme\n", encoding="utf-8")
    (d / "module.py").write_text("", encoding="utf-8")
    (d / "LEGAL.md").write_text("# Legal\n", encoding="utf-8")
    rc, out, _ = run_cli(capsys, "module", "lint", str(d), "--format", "json")
    data = json.loads(out)
    assert rc == 1 and data["ok"] is False
    assert "manifest" in data and data["manifest"] is None


def test_lint_texte_ne_plante_plus(capsys, make_module) -> None:
    d = make_module("ok_mod")
    rc, out, _ = run_cli(capsys, "module", "lint", str(d))
    assert rc == 0 and "lint OK" in out


def test_probe_sans_fixtures_est_un_echec_honnete(capsys, make_module, mods_dir) -> None:
    make_module("ok_mod")
    rc, out, _ = run_cli(capsys, "module", "probe", "ok_mod", "--format", "json",
                         "--modules-dir", str(mods_dir))
    data = json.loads(out)
    assert rc == 1 and data["ok"] is False
    assert "no fixtures" in data["probes"][0]["detail"]


def test_probe_mastodon_rejoue_les_fixtures(capsys) -> None:
    rc, out, _ = run_cli(capsys, "module", "probe", "mastodon_profile", "--format", "json")
    data = json.loads(out)
    assert rc == 0 and data["ok"] is True
    assert [p["fixture"] for p in data["probes"]] == ["hit", "miss", "blocked", "soft_404"]
    assert all(p["status"] == "PASS" for p in data["probes"])


def test_probe_module_inconnu(capsys, mods_dir) -> None:
    rc, out, _ = run_cli(capsys, "module", "probe", "absent", "--format", "json",
                         "--modules-dir", str(mods_dir))
    assert rc == 1 and json.loads(out)["ok"] is False
