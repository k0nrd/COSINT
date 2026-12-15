"""Tests hors ligne de build_scope.py et validate_live.py (aucune requête réseau).

Les sites sont inventés (`sNNN.example.org`) et le « réseau » est un
httpx.MockTransport placé SOUS le transport à budget du script : les plafonds
(4 requêtes par hôte, plafond global, une seule exécution par jeu de données)
sont donc ceux du vrai code.

Lancement (depuis la racine du dépôt) :
    python -m pytest scripts/username-sites/test_scripts.py -q
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
from collections import Counter
from pathlib import Path

import httpx
import pytest

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import build_scope  # noqa: E402
import validate_live  # noqa: E402

REAL_MODULE = build_scope.MODULE_DIR
E_MARK = "profil-de-test-ok"
M_MARK = "aucun-compte-ici"
KNOWN = "compte_connu"


def site(i: int, **over):
    entry = {
        "name": f"Site {i:03d}",
        "uri_check": f"https://s{i:03d}.example.org/u/{{account}}",
        "e_code": 200, "e_string": E_MARK, "m_string": M_MARK, "m_code": 404,
        "known": [KNOWN], "cat": "social",
    }
    entry.update(over)
    return entry


def make_module(tmp: Path, sites: list, overrides: dict | None = None) -> Path:
    """Copie du module (code et manifeste réels) avec un jeu de données inventé."""
    root = tmp / "username_sites"
    (root / "data").mkdir(parents=True)
    for name in ("module.py", "manifest.yaml"):
        shutil.copy(REAL_MODULE / name, root / name)
    raw = json.dumps({"license": ["inventé"], "authors": [], "sites": sites}).encode("utf-8")
    (root / "data" / "wmn-data.json").write_bytes(raw)
    sha = hashlib.sha256(raw).hexdigest()
    (root / "data" / "dataset.lock.json").write_text(json.dumps(
        {"sha256": sha, "bytes": len(raw), "sites": len(sites), "retrieved": "2026-11-17"}),
        encoding="utf-8")
    ov = {"provisional": True, "dataset_sha256": sha, "verified_on": None, "priority": [],
          "disabled": {}, "verified": [s["name"] for s in sites]}
    ov.update(overrides or {})
    (root / "data" / "overrides.json").write_text(json.dumps(ov), encoding="utf-8")
    return root


class Net:
    """Faux réseau : compte chaque requête par hôte."""

    def __init__(self) -> None:
        self.per_host: Counter = Counter()
        self.robots: dict = {}
        self.pages: dict = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        self.per_host[host] += 1
        assert request.method == "GET" and "cookie" not in request.headers
        assert request.headers["user-agent"].startswith("cosint/")
        if request.url.path == "/robots.txt":
            answer = self.robots.get(host, (404, ""))
            if isinstance(answer, httpx.Response):
                return answer
            return httpx.Response(answer[0], text=answer[1])
        handler = self.pages.get(host)
        if handler is not None:
            return handler(request)
        if KNOWN in str(request.url):
            return httpx.Response(200, text=E_MARK)
        return httpx.Response(404, text=M_MARK)


def run(root: Path, report: Path, net: Net, *, max_requests: int = 1900, resume: bool = False,
        report_dirs: list | None = None) -> int:
    # report_dirs=[] : le dossier par défaut de la machine n'est jamais lu ici.
    return validate_live.cmd_run(root, report, max_requests, resume,
                                 inner_transport=httpx.MockTransport(net),
                                 resolver=lambda host: ["93.184.216.34"],
                                 report_dirs=[] if report_dirs is None else report_dirs)


def test_verdicts_et_plafond_par_hote(tmp_path):
    sites = [site(i) for i in range(1, 8)]
    root = make_module(tmp_path, sites)
    net = Net()
    net.pages["s002.example.org"] = lambda r: httpx.Response(404, text=M_MARK)      # connu absent
    net.pages["s003.example.org"] = lambda r: httpx.Response(200, text=E_MARK)      # oui à tout
    net.robots["s004.example.org"] = httpx.Response(
        301, headers={"location": "https://s004.example.org/robots.txt/"})          # robots flou
    net.robots["s005.example.org"] = (200, "User-agent: *\nDisallow: /u/\n")        # robots interdit
    net.pages["s006.example.org"] = lambda r: httpx.Response(
        403, headers={"cf-mitigated": "challenge"}, text="filtre")                  # bloqué
    net.pages["s007.example.org"] = lambda r: (
        httpx.Response(200, text=E_MARK) if KNOWN in str(r.url)
        else httpx.Response(200, text="page sans signature"))                       # hasard flou
    report = tmp_path / "out" / "rapport.json"
    assert run(root, report, net) == 0
    data = json.loads(report.read_text(encoding="utf-8"))
    got = {name: (e["verdict"], e.get("reason")) for name, e in data["entries"].items()}
    assert got == {
        "Site 001": ("verified", None),
        "Site 002": ("disabled", "known_not_found"),
        "Site 003": ("disabled", "always_found"),
        "Site 004": ("disabled", "robots_unclear"),
        "Site 005": ("disabled", "robots"),
        "Site 006": ("disabled", "blocked"),
        "Site 007": ("disabled", "random_unclear"),
    }
    assert data["complete"] is True and data["totals"]["verified"] == 1
    assert max(net.per_host.values()) <= validate_live.MAX_PER_HOST
    assert net.per_host["s001.example.org"] == 4          # robots ×2, connu, hasard
    assert net.per_host["s002.example.org"] == 3          # arrêt dès l'échec
    assert net.per_host["s005.example.org"] == 2          # jamais de page si robots interdit
    assert data["requests_total"] == sum(net.per_host.values())
    assert data["per_host_requests"] == dict(sorted(net.per_host.items()))
    assert data["timing_ms"]["samples"] >= 1
    # Le rapport ne garde ni corps de page ni nom de compte.
    assert KNOWN not in report.read_text(encoding="utf-8")


def test_une_seule_execution_par_jeu_de_donnees(tmp_path):
    root = make_module(tmp_path, [site(1)])
    net = Net()
    report = tmp_path / "out" / "rapport.json"
    assert run(root, report, net) == 0
    sent = sum(net.per_host.values())
    with pytest.raises(SystemExit) as exc:
        run(root, report, net)
    assert "REFUS" in str(exc.value)
    with pytest.raises(SystemExit):                       # autre nom, même dossier : refus aussi
        run(root, tmp_path / "out" / "autre.json", net)
    assert sum(net.per_host.values()) == sent             # rien n'est parti
    # --resume sur un rapport complet : aucune requête de plus.
    assert run(root, report, net, resume=True) == 0
    assert sum(net.per_host.values()) == sent


def test_plafond_global_puis_reprise(tmp_path):
    sites = [site(i) for i in range(1, 6)]
    root = make_module(tmp_path, sites)
    net = Net()
    report = tmp_path / "out" / "rapport.json"
    assert run(root, report, net, max_requests=9) == 3    # incomplet
    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["requests_total"] == sum(net.per_host.values()) <= 9
    assert data["complete"] is False and data["totals"]["no_verdict"] >= 3
    assert all(e["verdict"] == "verified" for e in data["entries"].values())
    # La reprise ne relève pas le plafond et ne dépasse jamais 4 par hôte.
    assert run(root, report, net, max_requests=1900, resume=True) == 3
    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["max_requests"] == 9
    assert sum(net.per_host.values()) <= 9
    assert max(net.per_host.values()) <= validate_live.MAX_PER_HOST
    assert len(data["runs"]) == 2 and data["runs"][1]["resume"] is True


def test_reprise_ne_redemande_pas_un_hote_entame(tmp_path):
    root = make_module(tmp_path, [site(1), site(2)])
    net = Net()
    report = tmp_path / "out" / "rapport.json"
    lock = json.loads((root / "data" / "dataset.lock.json").read_text(encoding="utf-8"))
    partial = validate_live.new_report(lock, 1900, "cosint/test")
    partial["per_host_requests"] = {"s001.example.org": 2}
    partial["requests_total"] = 2
    validate_live.save_report(report, partial)
    assert run(root, report, net, resume=True) == 0
    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["entries"]["Site 001"]["reason"] == "error"
    assert data["entries"]["Site 002"]["verdict"] == "verified"
    assert net.per_host["s001.example.org"] == 0
    assert data["per_host_requests"]["s001.example.org"] == 2
    assert data["requests_total"] == 2 + net.per_host["s002.example.org"]


def test_dry_run_n_envoie_rien(tmp_path, capsys):
    root = make_module(tmp_path, [site(1), site(2), site(3, cat="dating")])
    assert validate_live.main(["--dry-run", "--module-dir", str(root)]) == 0
    out = capsys.readouterr().out
    assert "AUCUNE requête envoyée" in out
    assert "hôtes distincts      : 2" in out and "requêtes au plus     : 8" in out


def test_arguments_refuses(tmp_path):
    root = make_module(tmp_path, [site(1)])
    for argv in (["--module-dir", str(root)],                                   # ni rapport ni dry-run
                 ["--report", str(build_scope.REPO / "rapport.json")],          # dans le dépôt
                 ["--dry-run", "--apply"],
                 ["--dry-run", "--max-requests", "1901"]):
        with pytest.raises(SystemExit) as exc:
            validate_live.main(argv)
        assert exc.value.code == 2, argv


def test_apply_ecrit_overrides_puis_build_scope(tmp_path):
    sites = [site(1), site(2), site(3), site(4)]
    root = make_module(tmp_path, sites, {
        "disabled": {"Site 004": {"reason": "sensitive"}},
        "verified": ["Site 001", "Site 002", "Site 003"],
        "priority": ["Site 003", "Site 002"]})
    net = Net()
    net.pages["s002.example.org"] = lambda r: httpx.Response(200, text=E_MARK)
    report = tmp_path / "out" / "rapport.json"
    assert run(root, report, net) == 0
    assert net.per_host["s004.example.org"] == 0          # désactivé à la main : jamais demandé
    before = sum(net.per_host.values())
    assert validate_live.cmd_apply(root, report) == 0
    assert sum(net.per_host.values()) == before           # --apply n'envoie rien
    ov = json.loads((root / "data" / "overrides.json").read_text(encoding="utf-8"))
    assert ov["provisional"] is False and ov["verified_on"]
    assert ov["verified"] == ["Site 003", "Site 001"]     # ordre de passage
    assert ov["disabled"] == {"Site 002": {"reason": "always_found"},
                              "Site 004": {"reason": "sensitive"}}
    assert ov["priority"] == ["Site 003"]                 # Site 002, désactivé, en sort
    # build_scope : écrit, puis --check concorde ; un écart est détecté.
    assert build_scope.main(["--check", "--module-dir", str(root)]) == 1
    assert build_scope.main(["--module-dir", str(root)]) == 0
    assert build_scope.main(["--check", "--module-dir", str(root)]) == 0
    manifest = (root / "manifest.yaml").read_text(encoding="utf-8")
    assert "    - s003.example.org\n    - s001.example.org\n" in manifest
    assert "s002.example.org" not in manifest and "gitlab" not in manifest
    assert f'robots_checked_at: "{ov["verified_on"]}T00:00:00Z"' in manifest
    sites_md = (root / "SITES.md").read_text(encoding="utf-8")
    assert "| 1 | Site 003 | `s003.example.org` | social |" in sites_md
    assert "LISTE PROVISOIRE" not in sites_md and "CC BY-SA" not in manifest.split("domains:")[0]
    ov["verified"] = ["Site 001"]
    (root / "data" / "overrides.json").write_text(json.dumps(ov), encoding="utf-8")
    assert build_scope.main(["--check", "--module-dir", str(root)]) == 1


def test_depot_reel_concorde():
    """Même contrôle que `build_scope.py --check` sur le module livré."""
    assert build_scope.check_lock(REAL_MODULE) == []
    manifest, sites_md, rules, _ov = build_scope.build(REAL_MODULE)
    assert (REAL_MODULE / "manifest.yaml").read_text(encoding="utf-8") == manifest
    assert (REAL_MODULE / "SITES.md").read_text(encoding="utf-8") == sites_md
    assert len({r.host for r in rules}) == len(rules)


# ============================================ seconde relecture : arrêt brutal

def test_rapport_et_journal_ecrits_avant_la_premiere_requete(tmp_path):
    """Un arrêt brutal ne doit jamais laisser des requêtes parties sans trace."""
    root = make_module(tmp_path, [site(1), site(2)])
    report = tmp_path / "out" / "rapport.json"
    journal = validate_live.journal_path(report)
    seen: list = []

    class Watch(Net):
        def __call__(self, request: httpx.Request) -> httpx.Response:
            logged = validate_live.read_journal(journal)
            # Au moment où la requête part : le rapport existe, et le journal
            # compte déjà cette requête.
            seen.append((report.is_file(), logged.get(request.url.host, 0),
                         self.per_host[request.url.host] + 1))
            return super().__call__(request)

    net = Watch()
    assert run(root, report, net) == 0
    assert seen and all(exists for exists, _l, _n in seen)
    assert all(logged >= sent for _e, logged, sent in seen)
    data = json.loads(report.read_text(encoding="utf-8"))
    assert validate_live.read_journal(journal) == data["per_host_requests"] == dict(net.per_host)
    assert sum(validate_live.read_journal(journal).values()) == data["requests_total"]


def test_arret_brutal_puis_reprise_ne_depasse_jamais_quatre_par_hote(tmp_path):
    """Processus tué net : le rapport est resté à son état initial, seul le
    journal sait ce qui est parti. Rien n'est redemandé à ces hôtes."""
    root = make_module(tmp_path, [site(1), site(2), site(3)])
    report = tmp_path / "out" / "rapport.json"
    lock = json.loads((root / "data" / "dataset.lock.json").read_text(encoding="utf-8"))
    validate_live.save_report(report, validate_live.new_report(lock, 1900, "cosint/test"))
    validate_live.journal_path(report).write_text(
        "s001.example.org\n" * 4 + "s002.example.org\n" * 3, encoding="utf-8")
    net = Net()
    # Sans --resume : refus, rien ne part.
    with pytest.raises(SystemExit) as exc:
        run(root, report, net)
    assert "REFUS" in str(exc.value) and sum(net.per_host.values()) == 0
    assert run(root, report, net, resume=True) == 0
    data = json.loads(report.read_text(encoding="utf-8"))
    assert net.per_host["s001.example.org"] == 0 and net.per_host["s002.example.org"] == 0
    assert data["entries"]["Site 001"]["reason"] == "error"
    assert data["entries"]["Site 002"]["reason"] == "error"
    assert data["entries"]["Site 003"]["verdict"] == "verified"
    assert data["per_host_requests"] == {"s001.example.org": 4, "s002.example.org": 3,
                                         "s003.example.org": 4}
    assert data["requests_total"] == 11
    assert max(data["per_host_requests"].values()) <= validate_live.MAX_PER_HOST


def test_journal_seul_sans_rapport_refuse_une_nouvelle_execution(tmp_path):
    root = make_module(tmp_path, [site(1)])
    report = tmp_path / "out" / "rapport.json"
    report.parent.mkdir(parents=True)
    validate_live.journal_path(report).write_text("s001.example.org\n", encoding="utf-8")
    net = Net()
    with pytest.raises(SystemExit) as exc:
        run(root, report, net)
    assert "REFUS" in str(exc.value) and sum(net.per_host.values()) == 0


def test_plafond_global_compte_le_journal(tmp_path):
    """Le plafond global compte les requêtes du journal, pas seulement du rapport."""
    root = make_module(tmp_path, [site(i) for i in range(1, 4)])
    report = tmp_path / "out" / "rapport.json"
    lock = json.loads((root / "data" / "dataset.lock.json").read_text(encoding="utf-8"))
    validate_live.save_report(report, validate_live.new_report(lock, 8, "cosint/test"))
    validate_live.journal_path(report).write_text("s001.example.org\n" * 4, encoding="utf-8")
    net = Net()
    assert run(root, report, net, resume=True) == 3          # 4 + 4 = 8 : un seul site de plus
    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["requests_total"] <= 8 and sum(net.per_host.values()) <= 4
    assert max(net.per_host.values()) <= validate_live.MAX_PER_HOST


def test_rapport_d_un_autre_dossier_refuse_aussi(tmp_path):
    root = make_module(tmp_path, [site(1)])
    net = Net()
    first = tmp_path / "defaut" / "rapport.json"
    assert run(root, first, net) == 0
    sent = sum(net.per_host.values())
    with pytest.raises(SystemExit) as exc:                # autre dossier, même jeu de données
        run(root, tmp_path / "ailleurs" / "rapport.json", net, report_dirs=[first.parent])
    assert "REFUS" in str(exc.value) and sum(net.per_host.values()) == sent
    assert not (tmp_path / "ailleurs" / "rapport.json").exists()


def test_jeu_deja_valide_refuse_une_nouvelle_execution(tmp_path):
    """Après --apply (provisional = false), une validation complète ne repart
    pas, même si le rapport a été déplacé ou supprimé."""
    root = make_module(tmp_path, [site(1), site(2)])
    net = Net()
    report = tmp_path / "out" / "rapport.json"
    assert run(root, report, net) == 0
    assert validate_live.cmd_apply(root, report) == 0
    sent = sum(net.per_host.values())
    with pytest.raises(SystemExit) as exc:
        run(root, tmp_path / "neuf" / "rapport.json", net)
    assert "déjà été validé" in str(exc.value)
    assert sum(net.per_host.values()) == sent


def test_dossier_par_defaut_des_rapports(monkeypatch, tmp_path):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    assert validate_live.default_report_dir() == tmp_path / "cosint-validation"
    monkeypatch.delenv("LOCALAPPDATA")
    assert validate_live.default_report_dir() is None
