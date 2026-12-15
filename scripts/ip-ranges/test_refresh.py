"""Tests hors ligne de refresh.py (outil de mainteneur, jamais livre).

A lancer explicitement, depuis `cosint/` :
    python -m pytest ../scripts/ip-ranges -q
(`pyproject.toml` ne collecte que tests/, modules/ et market/). Aucun test
n'appelle `download` : aucune requete reseau.
"""
from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent / "refresh.py"
RANGES = (Path(__file__).resolve().parents[2] / "cosint" / "market" / "ip_network_report"
          / "data" / "ranges")


def _catalog() -> dict:
    return json.loads((RANGES / "catalog.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def refresh_tool():
    spec = importlib.util.spec_from_file_location("ip_ranges_refresh", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    try:
        spec.loader.exec_module(module)
        yield module
    finally:
        sys.modules.pop(spec.name, None)


def test_refresh_check_passes_on_shipped_data(refresh_tool) -> None:
    assert refresh_tool.RANGES_DIR == RANGES
    assert refresh_tool.check(RANGES, log=lambda _line: None) == []


def test_refresh_check_detects_an_edited_file(refresh_tool, tmp_path) -> None:
    for path in RANGES.iterdir():
        (tmp_path / path.name).write_bytes(path.read_bytes())
    name = _catalog()["providers"][0]["files"][0]["name"]
    with (tmp_path / name).open("ab") as fh:
        fh.write(b"9.9.9.0/24,Intrus,\n")
    errors = refresh_tool.check(tmp_path, log=lambda _line: None)
    assert any("empreinte" in e for e in errors)
    (tmp_path / "en_trop.csv").write_bytes(b"cidr,provider,service\n")
    errors = refresh_tool.check(tmp_path, log=lambda _line: None)
    assert any("non liste" in e for e in errors)


def test_refresh_parsers_on_invented_raw_files(refresh_tool, tmp_path) -> None:
    raw = tmp_path / "raw"
    raw.mkdir()
    (raw / "aws.json").write_text(json.dumps({
        "prefixes": [
            {"ip_prefix": "8.8.8.0/24", "region": "eu-west-3", "service": "AMAZON"},
            {"ip_prefix": "8.8.8.0/24", "region": "eu-west-3", "service": "EC2"},
            {"ip_prefix": "8.8.4.0/24", "region": "us-east-1", "service": "AMAZON"},
            {"ip_prefix": "10.0.0.0/8", "region": "prive", "service": "AMAZON"},
            {"ip_prefix": "pas un reseau", "region": "x", "service": "AMAZON"},
        ],
        "ipv6_prefixes": [
            {"ipv6_prefix": "2600:1f00::/40", "region": "eu-west-3", "service": "S3"},
        ],
    }), encoding="utf-8")
    (raw / "github_meta.json").write_text(json.dumps({
        "web": ["9.9.9.0/24"], "api": ["9.9.9.0/24"],
        "actions": ["4.148.0.0/16"],  # plages d'un tiers : jamais rangees sous GitHub
        "ssh_keys": ["pas une plage"], "domains": {"web": ["x.example.org"]},
    }), encoding="utf-8")
    (raw / "cloudflare_v4.txt").write_text("1.0.0.0/24\n1.1.1.0/24\n", encoding="utf-8")
    (raw / "fastly.json").write_text("{tronque", encoding="utf-8")
    out = tmp_path / "out"
    lines: list[str] = []
    built = refresh_tool.refresh(out, raw, "2026-11-20", log=lines.append)
    assert built == 3
    assert any(line.startswith("[ignore] fastly") for line in lines)
    assert any(line.startswith("[ignore] google") for line in lines)
    assert (out / "aws.csv").read_text(encoding="utf-8") == (
        "cidr,provider,service\n"
        "8.8.4.0/24,Amazon Web Services,AMAZON · us-east-1\n"
        "8.8.8.0/24,Amazon Web Services,EC2 · eu-west-3\n"
        "2600:1f00::/40,Amazon Web Services,S3 · eu-west-3\n"
    )
    assert (out / "github.csv").read_text(encoding="utf-8") == (
        "cidr,provider,service\n9.9.9.0/24,GitHub,api / web\n")
    cat = json.loads((out / "catalog.json").read_text(encoding="utf-8"))
    by_id = {e["id"]: e for e in cat["providers"]}
    assert list(by_id) == ["aws", "cloudflare", "github"]
    assert by_id["aws"]["retrieved"] == "2026-11-20"
    assert by_id["aws"]["families"] == ["ipv4", "ipv6"]
    # Fichier v6 de Cloudflare absent : note comme non inclus, IPv4 seulement.
    assert by_id["cloudflare"]["families"] == ["ipv4"]
    assert [s["included"] for s in by_id["cloudflare"]["sources"]] == [True, False]
    assert refresh_tool.check(out, log=lambda _line: None) == []
    # Un fichier brut illisible au tour suivant ne detruit pas les donnees.
    (raw / "aws.json").write_text("{tronque", encoding="utf-8")
    refresh_tool.refresh(out, raw, "2026-11-21", only={"aws"}, log=lines.append)
    again = json.loads((out / "catalog.json").read_text(encoding="utf-8"))
    assert {e["id"]: e["retrieved"] for e in again["providers"]}["aws"] == "2026-11-20"
    assert refresh_tool.check(out, log=lambda _line: None) == []


def test_refresh_splits_a_large_provider_under_the_file_limit(refresh_tool) -> None:
    rows = [(f"{a}.{b}.0.0/16", "service") for a in range(11, 60) for b in range(0, 200)]
    rows += [(f"2600:{i:x}::/32", "service") for i in range(1, 400)]
    files = refresh_tool.split_files("gros", "Operateur", rows, max_bytes=120_000)
    names = [name for name, _rows, _data in files]
    assert len(names) > 2 and all(re.fullmatch(r"gros_v[46](_\d+)?\.csv", n) for n in names)
    assert all(len(data) <= 120_000 for _n, _r, data in files)
    assert sum(len(part) for _n, part, _d in files) == len(rows)
    whole = refresh_tool.split_files("petit", "Operateur", rows[:10])
    assert [name for name, _r, _d in whole] == ["petit.csv"]


def test_network_is_never_touched_by_refresh_or_check(refresh_tool, tmp_path, monkeypatch) -> None:
    def boom(*_a, **_k):
        raise AssertionError("requete reseau pendant un test")

    monkeypatch.setattr(refresh_tool.urllib.request, "urlopen", boom)
    assert refresh_tool.main(["--check"]) == 0
    assert refresh_tool.main(["--from-dir", str(tmp_path), "--retrieved", "2026-11-20",
                              "--ranges-dir", str(tmp_path / "out")]) == 1  # rien a construire


def test_cli_refuses_from_dir_without_date_and_unknown_provider(refresh_tool, tmp_path) -> None:
    with pytest.raises(SystemExit):
        refresh_tool.main(["--from-dir", str(tmp_path)])
    with pytest.raises(SystemExit):
        refresh_tool.main(["--check", "--only", "inconnu"])
    assert refresh_tool.refresh.__doc__
    with pytest.raises(refresh_tool.RawError):
        refresh_tool.refresh(tmp_path / "o", tmp_path, "17/11/2026", log=lambda _l: None)
