"""`cosint module new` : sortie JSON, echappement des saisies, lint OK."""
from __future__ import annotations

import ast
import json
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from cli.cosint import main
from core.linter import lint_module

COSINT_ROOT = Path(__file__).resolve().parent.parent


def new(capsys, dest: Path, slug: str = "site_test", **opts: str) -> tuple[int, dict]:
    args = {
        "--kind": "username",
        "--targets": "username,social",
        "--name": "Site de test",
        "--author": "Alice",
        "--contact": "https://example.org/abuse",
        "--url-template": "https://example.org/@{target}",
        **{f"--{k.replace('_', '-')}": v for k, v in opts.items()},
    }
    argv = ["module", "new", slug, "--dest", str(dest), "--format", "json", "--no-input"]
    for k, v in args.items():
        argv += [f"{k}={v}"]
    rc = main(argv)
    out = capsys.readouterr().out
    return rc, json.loads(out)


def test_module_genere_passe_le_lint_et_est_declare(capsys, tmp_path) -> None:
    rc, res = new(capsys, tmp_path / "user")
    assert rc == 0 and res["ok"] is True and res["slug"] == "site_test"
    path = Path(res["path"])
    assert path == (tmp_path / "user" / "site_test").resolve()
    for f in ("manifest.yaml", "module.py", "LEGAL.md", "README.md",
              "tests/test_site_test.py", "fixtures/hit.html"):
        assert (path / f).is_file(), f
    assert lint_module(path, scan_secrets=False).ok
    assert main(["module", "list", "--format", "json", "--modules-dir", str(tmp_path / "user")]) == 0
    mods = json.loads(capsys.readouterr().out)["modules"]
    m = mods[0]
    assert (m["slug"], m["state"], m["targets"], m["domains"]) == (
        "site_test", "declared", ["username", "social"], ["example.org"])
    # Aucun dossier temporaire residuel.
    assert [p.name for p in (tmp_path / "user").iterdir()] == ["site_test"]


def test_module_genere_probe_et_tests_hors_ligne(capsys, tmp_path) -> None:
    rc, res = new(capsys, tmp_path / "user")
    assert rc == 0
    assert main(["module", "probe", res["path"], "--format", "json"]) == 0
    probe = json.loads(capsys.readouterr().out)
    assert probe["ok"] is True
    proc = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider",
         str(Path(res["path"]) / "tests")],
        cwd=tmp_path, capture_output=True, text=True, timeout=120,
        env={**__import__("os").environ, "PYTHONPATH": str(COSINT_ROOT),
             "PYTHONDONTWRITEBYTECODE": "1"},
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_saisies_hostiles_echappees(capsys, tmp_path) -> None:
    nasty = 'Nom "quote" \' : #x\n- injected: true\\ {target} $slug ${x} """'
    rc, res = new(capsys, tmp_path / "user", name=nasty, author='Bob """ <bob@example.org>',
                  description="desc: [a] {b}   fin")
    assert rc == 0, res
    path = Path(res["path"])
    mf = yaml.safe_load((path / "manifest.yaml").read_text(encoding="utf-8"))
    assert mf["name"] == nasty.replace("\n", " ").replace("  ", " ")
    assert "injected" not in mf
    assert mf["author"] == {"name": 'Bob """', "email": "bob@example.org"}
    ast.parse((path / "module.py").read_text(encoding="utf-8"))
    assert lint_module(path, scan_secrets=False).ok


@pytest.mark.parametrize(("template", "message"), [
    ("http://example.org/{target}", "https"),
    ("https://example.org/user", "{target}"),
    ("https://{target}.example.org/", "hote"),
    ("https://127.0.0.1/{target}", "IP"),
    ("https://localhost/{target}", "local"),
    ("https://example.org:8443/{target}", "port"),
    ("https://user:pw@example.org/{target}", "identifiants"),
    ("https://example.org/{target}/{autre}", "{target}"),
])
def test_gabarit_url_invalide(capsys, tmp_path, template, message) -> None:
    rc, res = new(capsys, tmp_path / "user", url_template=template)
    assert rc == 1 and res["ok"] is False
    assert message.lower() in res["error"].lower()
    assert not (tmp_path / "user" / "site_test").exists()


def test_refus_si_le_dossier_existe(capsys, tmp_path) -> None:
    assert new(capsys, tmp_path / "user")[0] == 0
    rc, res = new(capsys, tmp_path / "user")
    assert rc == 1 and "existe deja" in res["error"]


def test_slug_invalide(capsys, tmp_path) -> None:
    rc, res = new(capsys, tmp_path / "user", slug="../evil")
    assert rc == 1 and res["ok"] is False
    assert not any((tmp_path / "user").glob("*")) if (tmp_path / "user").exists() else True


def test_sortie_texte_sans_format_json(capsys, tmp_path) -> None:
    rc = main(["module", "new", "site_txt", "--kind", "username", "--author", "A",
               "--contact", "a@example.org", "--url-template", "https://example.org/{target}",
               "--dest", str(tmp_path), "--no-input"])
    assert rc == 0
    assert "Module cree" in capsys.readouterr().out
