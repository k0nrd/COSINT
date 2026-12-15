"""Generateur de cosint/market/index.json (cli/market_index.py) et commande
`cosint market index [--check]`. Tout se passe sur des arbres temporaires ;
aucun reseau."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any, Callable, Optional

import pytest
import yaml
from pydantic import ValidationError

from cli.cosint import main
from cli.market_index import (
    DEFAULT_BUNDLED_DIR, DEFAULT_MARKET_DIR, LIMITS, MarketIndexError, build_index,
    is_allowed_file, is_safe_rel_path, render_index, tree_digest,
)
from core.manifest_schema import ModuleManifest

CATALOG: dict[str, Any] = {
    "name": {"fr": "Module de démonstration", "en": "Demo module"},
    "description": {"fr": "Décrit ce que fait le module.", "en": "Says what the module does."},
    "notice": {"fr": "Source : example.org. Données publiques seulement.",
               "en": "Source: example.org. Public data only."},
    "entityTypes": [],
}
ENTRY_KEYS = {"slug", "version", "kind", "targets", "entityTypes", "name", "description",
              "notice", "author", "license", "domains", "files", "bytes", "digest"}
INCLUDED_KEYS = {"slug", "version", "kind", "targets", "name", "description", "author",
                 "license", "domains", "domainsTotal", "notice"}
# Cles ecrites SEULEMENT quand le manifeste les declare vraies (E9).
FLAG_KEYS = {"opsecNotice", "offline"}
# Cles ecrites SEULEMENT quand un module livre declare des donnees tierces.
DATA_KEYS = {"dataLicense", "dataAttribution"}
ATTRIBUTION = {"fr": "Données : Exemple, licence libre.", "en": "Data: Example, open licence.",
               "pl": "Dane: Przykład, wolna licencja."}
# Modules livres qui embarquent des donnees tierces (THIRD_PARTY.md).
REAL_DATA_LICENSES = {"disposable_email": "CC0-1.0",
                      "phone_parse": "Licence Ouverte 1.0 (Etalab)",
                      "rdap_domain": "MPL-2.0",
                      "username_sites": "CC-BY-SA-4.0"}
# Parmi eux, ceux dont les donnees sont dans le code (pas de dossier data/).
DATA_IN_CODE = {"rdap_domain"}
# Notice conforme a opsec_notice=true : chaque langue nomme le VPN.
NOTICE_VPN = {
    "fr": ("Module de test : lecture de donnees publiques uniquement, interet legitime "
           "RGPD. Votre adresse IP est visible des sites contactes : utilisez un VPN."),
    "en": ("Test module: public data only, legitimate interest under GDPR. The "
           "contacted sites see your IP address: use a VPN."),
}


def _to_lf(folder: Path) -> None:
    """Path.write_text ecrit en CRLF sous Windows : le generateur exige LF."""
    for p in folder.rglob("*"):
        if p.is_file():
            data = p.read_bytes()
            if b"\r\n" in data:
                p.write_bytes(data.replace(b"\r\n", b"\n"))


@pytest.fixture
def market(tmp_path: Path) -> Path:
    d = tmp_path / "market"
    d.mkdir()
    return d


@pytest.fixture
def bundled(tmp_path: Path) -> Path:
    d = tmp_path / "bundled"
    d.mkdir()
    return d


@pytest.fixture
def make_market_module(make_module, market: Path) -> Callable[..., Path]:
    def _make(slug: str = "demo_mod", *, manifest: Optional[dict] = None,
              catalog: Optional[dict] = None, files: Optional[dict] = None,
              folder: Optional[str] = None) -> Path:
        d = make_module(folder or slug, manifest={"slug": slug, **(manifest or {})},
                        root=market, files=files)
        # Une valeur None retire la cle de market.json.
        data = {k: v for k, v in {**CATALOG, **(catalog or {})}.items() if v is not None}
        (d / "market.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        _to_lf(d)
        return d
    return _make


def _errors(market: Path, bundled: Path) -> str:
    with pytest.raises(MarketIndexError) as exc:
        build_index(market, bundled)
    assert exc.value.errors
    return "\n".join(exc.value.errors)


# ------------------------------------------------------------- cas nominal

def test_entree_complete_et_fichiers_listes(make_market_module, make_module, market, bundled) -> None:
    d = make_market_module(
        "demo_mod",
        manifest={"targets": ["username", "domain"]},
        catalog={"entityTypes": ["ip", "username"]},
        files={
            "README.md": "# Demo\n",
            "LICENSE": "MIT\n",
            "data/liste.txt": "a\nb\n",
            "tests/test_demo_mod.py": "def test_x():\n    assert True\n",
            "fixtures/hit.html": "<html></html>\n",
            "__pycache__/module.cpython-312.pyc": b"\x00\x01",
            "vieux.pyc": b"\x00",
        },
    )
    make_module("inclus_mod", root=bundled, manifest={
        "author": {"name": "Testeur", "email": "contact@example.org"},
    })
    index = build_index(market, bundled)
    assert set(index) == {"schema", "modules", "included"} and index["schema"] == 1

    (entry,) = index["modules"]
    assert set(entry) == ENTRY_KEYS
    assert entry["slug"] == "demo_mod" and entry["version"] == "0.1.0"
    assert entry["kind"] == "username" and entry["targets"] == ["username", "domain"]
    assert entry["entityTypes"] == ["ip", "username"]
    assert entry["name"] == CATALOG["name"] and entry["notice"] == CATALOG["notice"]
    assert entry["author"] == "Testeur" and entry["license"] == "MIT"
    assert entry["domains"] == ["example.org"]
    # tests/, fixtures/, market.json, __pycache__ et *.pyc ne sont jamais listes.
    paths = [f["path"] for f in entry["files"]]
    assert paths == ["LEGAL.md", "LICENSE", "README.md", "data/liste.txt",
                     "manifest.yaml", "module.py"]
    assert paths == sorted(paths)
    for f in entry["files"]:
        data = (d / f["path"]).read_bytes()
        assert f["size"] == len(data)
        assert f["sha256"] == hashlib.sha256(data).hexdigest()
    assert entry["bytes"] == sum(f["size"] for f in entry["files"])
    expected = hashlib.sha256(
        "".join(f"{f['sha256']}  {f['path']}\n" for f in entry["files"]).encode("utf-8")
    ).hexdigest()
    assert entry["digest"] == expected == tree_digest(entry["files"])

    (inc,) = index["included"]
    assert set(inc) == INCLUDED_KEYS
    assert inc["slug"] == "inclus_mod" and inc["author"] == "Testeur"
    assert inc["domains"] == ["example.org"] and inc["domainsTotal"] == 1
    # L'adresse de contact d'un module livre n'est jamais recopiee.
    assert "@" not in render_index(index)


def test_sortie_deterministe_et_triee(make_market_module, make_module, market, bundled) -> None:
    for slug in ("zeta_mod", "alpha_mod", "mid_mod"):
        make_market_module(slug)
    for slug in ("yy_inc", "bb_inc"):
        make_module(slug, root=bundled)
    first = render_index(build_index(market, bundled))
    second = render_index(build_index(market, bundled))
    assert first == second
    assert first.endswith("}\n") and "\r" not in first
    data = json.loads(first)
    assert [m["slug"] for m in data["modules"]] == ["alpha_mod", "mid_mod", "zeta_mod"]
    assert [m["slug"] for m in data["included"]] == ["bb_inc", "yy_inc"]
    assert first == json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    # Texte accentue ecrit tel quel (ensure_ascii=False).
    assert "démonstration" in first


def test_dossiers_ignores(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod")
    (market / "sans_manifeste").mkdir()
    (market / "sans_manifeste" / "module.py").write_text("", encoding="utf-8")
    (market / "index.json").write_text("{}\n", encoding="utf-8")
    hidden = make_market_module("cache_mod", folder="_cache_mod")
    assert hidden.name == "_cache_mod"
    assert [m["slug"] for m in build_index(market, bundled)["modules"]] == ["demo_mod"]


def test_pl_optionnel_et_entity_types_absents(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", catalog={
        "name": {"fr": "Nom", "en": "Name", "pl": "Nazwa"}, "entityTypes": None,
    })
    (entry,) = build_index(market, bundled)["modules"]
    assert entry["name"] == {"fr": "Nom", "en": "Name", "pl": "Nazwa"}
    assert "pl" not in entry["description"]
    assert entry["entityTypes"] == []


# ------------------------------------------------------------- regles de refus

def test_refus_dossier_different_du_slug(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", folder="autre_nom")
    assert "autre_nom" in _errors(market, bundled)


def test_refus_slug_hors_regle_du_market(make_market_module, market, bundled) -> None:
    # Le schema du manifeste admet un chiffre en tete ; le Market non.
    make_market_module("9demo")
    assert "hors regle du Market" in _errors(market, bundled)


def test_refus_slug_d_un_module_livre(make_market_module, make_module, market, bundled) -> None:
    make_market_module("demo_mod")
    make_module("demo_mod", root=bundled)
    assert "deja pris par un module livre" in _errors(market, bundled)


def test_refus_trust_tier_non_local(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", manifest={"trust_tier": "community"})
    assert "trust_tier" in _errors(market, bundled)


@pytest.mark.parametrize("author", [
    {"name": "Testeur", "url": "https://example.org/contact", "email": "contact@example.org"},
    {"name": "Testeur", "url": None, "email": "contact@example.org"},
])
def test_refus_author_email(make_market_module, market, bundled, author) -> None:
    make_market_module("demo_mod", manifest={"author": author})
    message = _errors(market, bundled)
    assert "author.email interdit" in message
    # Le message ne recopie pas l'adresse.
    assert "@" not in message


@pytest.mark.parametrize("missing", ["module.py", "LEGAL.md"])
def test_refus_fichier_obligatoire_absent(make_market_module, market, bundled, missing) -> None:
    d = make_market_module("demo_mod")
    (d / missing).unlink()
    assert f"{missing} absent" in _errors(market, bundled)


@pytest.mark.parametrize("required", ["module.py", "LEGAL.md"])
def test_refus_fichier_obligatoire_a_la_mauvaise_casse(make_market_module, market, bundled,
                                                       required) -> None:
    # « Module.py » n'est pas « module.py » sur un systeme sensible a la casse :
    # le module installe ne se chargerait pas.
    d = make_market_module("demo_mod")
    wrong = required[0].swapcase() + required[1:]
    (d / required).rename(d / wrong)
    assert sorted(p.name for p in d.iterdir() if p.name.lower() == required.lower()) == [wrong]
    assert f"{required} absent" in _errors(market, bundled)


@pytest.mark.parametrize("rel", [
    "config.yaml", "data/Config.yaml", "venv/a.py", "build/a.py", "dist/a.txt",
    "demo.egg-info/a.txt", "last_blocked_proxy.html", "last_login.html", "page_auth.html",
])
def test_refus_nom_jamais_livre(make_market_module, market, bundled, rel) -> None:
    # Ecarte par le filtre d'empaquetage (electron-builder.yml) ou par
    # cosint/.gitignore : liste dans l'index, le fichier manquerait a
    # l'application installee et l'installation du module echouerait.
    make_market_module("demo_mod", files={rel: "x\n"})
    message = _errors(market, bundled)
    assert "jamais livre" in message and rel.split("/")[0] in message


def test_nom_jamais_livre_libre_sous_tests_et_fixtures(make_market_module, market,
                                                       bundled) -> None:
    make_market_module("demo_mod", files={"tests/config.yaml": "a: 1\n",
                                          "fixtures/last_login.html": "<p>\n",
                                          "data/configuration.yaml": "a: 1\n"})
    (entry,) = build_index(market, bundled)["modules"]
    assert [f["path"] for f in entry["files"]] == ["LEGAL.md", "data/configuration.yaml",
                                                   "manifest.yaml", "module.py"]


def test_refus_market_json_absent_illisible_ou_cle_inconnue(make_market_module, market,
                                                             bundled) -> None:
    d = make_market_module("demo_mod")
    (d / "market.json").unlink()
    assert "market.json manquant" in _errors(market, bundled)
    (d / "market.json").write_text("{pas du json", encoding="utf-8")
    assert "market.json illisible" in _errors(market, bundled)
    (d / "market.json").write_text(json.dumps({**CATALOG, "entity_types": ["ip"]}),
                                   encoding="utf-8")
    assert "cle inconnue" in _errors(market, bundled)


@pytest.mark.parametrize("catalog, expected", [
    ({"name": {"fr": "Nom"}}, "name.en"),
    ({"name": {"fr": "Nom", "en": "   "}}, "name.en"),
    ({"name": {"fr": "x" * (LIMITS["maxNameLength"] + 1), "en": "Name"}}, "name.fr"),
    ({"name": {"fr": "Nom\nsur deux lignes", "en": "Name"}}, "caractere de controle"),
    # Separateurs de ligne Unicode : refuses comme par parseMarketIndex.
    ({"name": {"fr": "Nom" + chr(0x2028) + "suite", "en": "Name"}}, "caractere de controle"),
    ({"notice": {"fr": "n", "en": "a" + chr(0x2029) + "b"}}, "caractere de controle"),
    ({"name": {"fr": "Nom", "en": "Name", "de": "Name"}}, "langue inconnue"),
    ({"description": {"fr": "x" * (LIMITS["maxDescriptionLength"] + 1), "en": "d"}},
     "description.fr"),
    ({"notice": {"fr": "n", "en": "x" * (LIMITS["maxNoticeLength"] + 1)}}, "notice.en"),
    ({"notice": {"fr": "Ecrire a contact@example.org", "en": "n"}}, "@"),
    ({"entityTypes": ["planete"]}, "type d'entite inconnu"),
    ({"entityTypes": ["custom:x"]}, "type d'entite inconnu"),
    # « ip » correspond au type de cible « domain », absent de targets [username].
    ({"entityTypes": ["ip"]}, "absent de targets"),
    ({"entityTypes": ["username", "username"]}, "en double"),
    ({"entityTypes": "ip"}, "entityTypes"),
])
def test_refus_market_json_hors_contrat(make_market_module, market, bundled, catalog,
                                        expected) -> None:
    make_market_module("demo_mod", catalog=catalog)
    assert expected in _errors(market, bundled)


def test_description_multiligne_admise(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", catalog={"description": {"fr": "Ligne 1\nLigne 2", "en": "d"}})
    assert build_index(market, bundled)["modules"][0]["description"]["fr"] == "Ligne 1\nLigne 2"


def test_refus_trop_de_fichiers(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", files={f"data/f{i:03d}.txt": "x\n"
                                          for i in range(LIMITS["maxFiles"])})
    assert f"maximum {LIMITS['maxFiles']}" in _errors(market, bundled)


def test_refus_fichier_trop_gros(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", files={"data/gros.txt": b"x" * (LIMITS["maxFileBytes"] + 1)})
    assert "data/gros.txt" in _errors(market, bundled)


def test_refus_module_trop_gros(make_market_module, market, bundled) -> None:
    chunk = b"x" * LIMITS["maxFileBytes"]
    count = LIMITS["maxModuleBytes"] // LIMITS["maxFileBytes"] + 1
    make_market_module("demo_mod", files={f"data/g{i}.txt": chunk for i in range(count)})
    assert f"maximum {LIMITS['maxModuleBytes']}" in _errors(market, bundled)


def test_refus_trop_profond(make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", files={"a/b/c/d.txt": "x\n"})
    assert "a/b/c/d.txt" in _errors(market, bundled)


@pytest.mark.parametrize("name", ["outil.exe", "lib.pyd", "run.sh", ".cache.txt", "sans_extension"])
def test_refus_type_ou_nom_de_fichier(make_market_module, market, bundled, name) -> None:
    # Un fichier ecarte en silence manquerait au module installe : on refuse.
    make_market_module("demo_mod", files={name: b"x"})
    assert name in _errors(market, bundled)


def test_refus_crlf(make_market_module, market, bundled) -> None:
    d = make_market_module("demo_mod")
    (d / "README.md").write_bytes(b"# Demo\r\nligne\r\n")
    assert "CRLF" in _errors(market, bundled)
    # Les fixtures ne sont pas listees : leurs octets sont libres.
    (d / "README.md").write_bytes(b"# Demo\n")
    (d / "fixtures").mkdir()
    (d / "fixtures" / "hit.html").write_bytes(b"<html>\r\n</html>\r\n")
    assert len(build_index(market, bundled)["modules"]) == 1


def test_refus_lien_symbolique(make_market_module, market, bundled, tmp_path) -> None:
    d = make_market_module("demo_mod")
    outside = tmp_path / "dehors.txt"
    outside.write_text("secret\n", encoding="utf-8")
    try:
        os.symlink(outside, d / "lien.txt")
    except (OSError, NotImplementedError):
        pytest.skip("creation de lien symbolique impossible sur ce poste")
    assert "lien symbolique" in _errors(market, bundled)


@pytest.mark.parametrize("sans_isjunction", [False, True], ids=["ce-python", "comme-3.11"])
def test_refus_jonction_windows(make_market_module, market, bundled, tmp_path, monkeypatch,
                                sans_isjunction: bool) -> None:
    """Une jonction NTFS se cree sans privilege : c'est le cas reel sous Windows."""
    if os.name != "nt":
        pytest.skip("jonction NTFS : Windows seulement")
    import _winapi
    if sans_isjunction:
        # Python 3.11 (pris en charge) : os.path.isjunction n'existe qu'a partir de 3.12.
        monkeypatch.delattr(os.path, "isjunction", raising=False)
    d = make_market_module("demo_mod")
    outside = tmp_path / "dehors"
    outside.mkdir()
    (outside / "secret.txt").write_text("secret\n", encoding="utf-8")
    _winapi.CreateJunction(str(outside), str(d / "data"))
    assert "data: lien symbolique ou jonction" in _errors(market, bundled)
    # Le dossier du module lui-meme en jonction : refuse aussi, rien n'est liste.
    os.rmdir(d / "data")
    _winapi.CreateJunction(str(d), str(market / "alias_mod"))
    try:
        assert "alias_mod" in _errors(market, bundled)
    finally:
        os.rmdir(market / "alias_mod")


def test_refus_manifeste_invalide_sans_recopier_les_valeurs(make_market_module, market,
                                                            bundled) -> None:
    make_market_module("demo_mod", manifest={"license": "Proprietaire-contact@example.org"})
    message = _errors(market, bundled)
    assert "manifest.yaml invalide (license)" in message
    assert "@" not in message


def test_toutes_les_erreurs_sont_rapportees(make_market_module, market, bundled) -> None:
    make_market_module("alpha_mod", catalog={"entityTypes": ["planete"]})
    make_market_module("beta_mod", manifest={"trust_tier": "community"})
    with pytest.raises(MarketIndexError) as exc:
        build_index(market, bundled)
    assert len(exc.value.errors) == 2
    assert exc.value.errors[0].startswith("market/alpha_mod:")
    assert exc.value.errors[1].startswith("market/beta_mod:")


def test_module_livre_invalide_fait_echouer(make_module, market, bundled) -> None:
    d = make_module("inclus_mod", root=bundled)
    (d / "manifest.yaml").write_text("slug: [non ferme\n", encoding="utf-8")
    assert "modules/inclus_mod" in _errors(market, bundled)


# ------------------------------------------------------------- regles de chemin

@pytest.mark.parametrize("rel, ok", [
    ("module.py", True), ("data/liste.txt", True), ("a/b/c.txt", True),
    ("a/b/c/d.txt", False), ("../x.py", False), ("a//b.py", False), ("/abs.py", False),
    ("a\\b.py", False), ("C:/x.py", False), (".cache.txt", False), ("nul.txt", False),
    ("COM1.py", False), ("fin.", False), ("", False), ("x" * 65 + ".py", False),
])
def test_is_safe_rel_path(rel: str, ok: bool) -> None:
    assert is_safe_rel_path(rel) is ok


@pytest.mark.parametrize("rel, ok", [
    ("module.py", True), ("MANIFEST.YAML", True), ("LICENSE", True), ("data/NOTICE", True),
    ("license", False), ("outil.exe", False), (".py", False), ("sans_extension", False),
    ("x.pyc", False),
])
def test_is_allowed_file(rel: str, ok: bool) -> None:
    assert is_allowed_file(rel) is ok


# ------------------------------------------------------------- commande CLI

def _cli(capsys, *argv: str) -> tuple[int, str, str]:
    rc = main(list(argv))
    out, err = capsys.readouterr()
    return rc, out, err


def test_cli_index_ecrit_puis_check(capsys, make_market_module, make_module, market,
                                    bundled) -> None:
    d = make_market_module("demo_mod")
    make_module("inclus_mod", root=bundled)
    dirs = ("--market-dir", str(market), "--bundled-dir", str(bundled))
    target = market / "index.json"

    rc, _, err = _cli(capsys, "market", "index", "--check", *dirs)
    assert rc == 1 and "PAS a jour" in err and not target.exists()

    rc, out, _ = _cli(capsys, "market", "index", *dirs)
    assert rc == 0 and "1 module(s), 1 inclus" in out
    written = target.read_bytes()
    assert written.endswith(b"}\n") and b"\r" not in written
    assert written.decode("utf-8") == render_index(build_index(market, bundled))

    rc, out, _ = _cli(capsys, "market", "index", "--check", *dirs)
    assert rc == 0 and "a jour" in out

    # Un fichier du module change : --check echoue et n'ecrit rien.
    (d / "module.py").write_bytes((d / "module.py").read_bytes() + b"# modifie\n")
    rc, _, err = _cli(capsys, "market", "index", "--check", *dirs)
    assert rc == 1 and "PAS a jour" in err
    assert target.read_bytes() == written

    # Un index reecrit en CRLF (checkout sans la regle eol=lf) n'est pas « a jour ».
    rc, _, _ = _cli(capsys, "market", "index", *dirs)
    assert rc == 0
    target.write_bytes(target.read_bytes().replace(b"\n", b"\r\n"))
    rc, _, _ = _cli(capsys, "market", "index", "--check", *dirs)
    assert rc == 1


def test_cli_index_refuse_et_n_ecrit_rien(capsys, make_market_module, market, bundled) -> None:
    make_market_module("demo_mod", manifest={"trust_tier": "community"})
    rc, out, err = _cli(capsys, "market", "index", "--market-dir", str(market),
                        "--bundled-dir", str(bundled))
    assert rc == 1 and out == ""
    assert "market/demo_mod" in err and "REFUSE" in err
    assert not (market / "index.json").exists()


def test_cli_index_dossier_absent(capsys, tmp_path) -> None:
    rc, _, err = _cli(capsys, "market", "index", "--market-dir", str(tmp_path / "absent"))
    assert rc == 1 and "introuvable" in err


# ------------------------------------------------------------- domainsTotal, opsecNotice, offline

def test_module_livre_a_463_hotes_50_listes_et_le_total(make_module, market, bundled) -> None:
    hosts = [f"d{i:03d}.example.org" for i in range(463)]
    make_module("fanout_mod", root=bundled, manifest={
        "trust_tier": "bundled", "scope": {"domains": hosts},
        "opsec_notice": True, "legal_notice": NOTICE_VPN,
    })
    (inc,) = build_index(market, bundled)["included"]
    assert inc["domains"] == hosts[:50] and len(inc["domains"]) == LIMITS["maxDomains"]
    assert inc["domainsTotal"] == 463
    assert set(inc) == INCLUDED_KEYS | {"opsecNotice"} and inc["opsecNotice"] is True


def test_drapeaux_ecrits_seulement_quand_ils_sont_vrais(make_market_module, make_module,
                                                        market, bundled) -> None:
    make_market_module("muet_mod")
    make_market_module("faux_mod", manifest={"opsec_notice": False, "offline": False})
    make_market_module("opsec_mod", manifest={"opsec_notice": True,
                                               "legal_notice": NOTICE_VPN})
    make_market_module("local_mod", manifest={"offline": True})
    make_module("inc_muet", root=bundled)
    make_module("inc_opsec", root=bundled, manifest={"opsec_notice": True,
                                                      "legal_notice": NOTICE_VPN})
    make_module("inc_local", root=bundled, manifest={"offline": True})
    index = build_index(market, bundled)
    mods = {e["slug"]: e for e in index["modules"]}
    assert set(mods["muet_mod"]) == ENTRY_KEYS
    assert set(mods["faux_mod"]) == ENTRY_KEYS
    assert set(mods["opsec_mod"]) == ENTRY_KEYS | {"opsecNotice"}
    assert mods["opsec_mod"]["opsecNotice"] is True
    assert set(mods["local_mod"]) == ENTRY_KEYS | {"offline"}
    assert mods["local_mod"]["offline"] is True
    inc = {e["slug"]: e for e in index["included"]}
    assert set(inc["inc_muet"]) == INCLUDED_KEYS
    assert set(inc["inc_opsec"]) == INCLUDED_KEYS | {"opsecNotice"}
    assert inc["inc_opsec"]["opsecNotice"] is True
    assert set(inc["inc_local"]) == INCLUDED_KEYS | {"offline"}
    assert inc["inc_local"]["offline"] is True
    text = render_index(index)
    assert text.count('"opsecNotice": true') == 2 and text.count('"offline": true') == 2
    assert '"opsecNotice": false' not in text and '"offline": false' not in text


@pytest.mark.parametrize("key", ["opsecNotice", "offline", "opsec_notice", "domainsTotal",
                                 "dataLicense", "dataAttribution"])
def test_market_json_ne_peut_pas_poser_les_drapeaux(make_market_module, market, bundled,
                                                    key) -> None:
    """Source unique : le manifeste. market.json n'a pas ces cles (CATALOG_KEYS)."""
    make_market_module("demo_mod", catalog={key: True})
    assert "cle inconnue" in _errors(market, bundled)


def test_type_d_entite_person_admis_pour_un_module_meta(make_market_module, market,
                                                        bundled) -> None:
    make_market_module("nom_mod", manifest={"kind": "meta", "targets": ["meta"]},
                       catalog={"entityTypes": ["person"]})
    (entry,) = build_index(market, bundled)["modules"]
    assert entry["entityTypes"] == ["person"] and entry["targets"] == ["meta"]


def test_type_d_entite_person_refuse_sans_cible_meta(make_market_module, market,
                                                     bundled) -> None:
    make_market_module("nom_mod", catalog={"entityTypes": ["person"]})
    assert "absent de targets" in _errors(market, bundled)


# ------------------------------------------------------------- notice d'un module livre

def _included(market: Path, bundled: Path) -> dict[str, Any]:
    (entry,) = build_index(market, bundled)["included"]
    return entry


def test_notice_livree_remise_en_paragraphes(make_module, market, bundled) -> None:
    # Forme d'un bloc YAML « | » : lignes coupees, lignes vides entre paragraphes.
    fr = ("Module de test : lecture de donnees publiques   \n"
          "uniquement, interet legitime RGPD,\n"
          "\trespect de robots.txt.\n"
          "\n"
          " \t\n"
          "\n"
          "Second paragraphe,\n"
          "sur  deux lignes.\n"
          # Une ligne qui ne contient que des blancs separe aussi deux paragraphes.
          " \t\n"
          "Troisieme paragraphe.\n")
    make_module("inclus_mod", root=bundled, manifest={"legal_notice": {"fr": fr}})
    notice = _included(market, bundled)["notice"]
    assert set(notice) == {"fr", "en"}
    assert notice["fr"] == ("Module de test : lecture de donnees publiques uniquement, interet "
                            "legitime RGPD, respect de robots.txt.\n"
                            "Second paragraphe, sur deux lignes.\n"
                            "Troisieme paragraphe.")


def test_notice_livree_garde_les_espaces_insecables(make_module, market, bundled) -> None:
    nbsp, thin = chr(0xA0), chr(0x202F)
    fr = (f"Module de test{nbsp}: lecture de donnees publiques uniquement{thin};\n"
          f"interet legitime RGPD, {nbsp}respect de robots.txt.\n")
    make_module("inclus_mod", root=bundled, manifest={"legal_notice": {"fr": fr}})
    assert _included(market, bundled)["notice"]["fr"] == (
        f"Module de test{nbsp}: lecture de donnees publiques uniquement{thin}; "
        f"interet legitime RGPD, {nbsp}respect de robots.txt.")


def test_notice_livree_pl_recopie_et_autre_langue_ignoree(make_module, market, bundled) -> None:
    pl = "Moduł testowy: wyłącznie publiczne dane, uzasadniony interes (RGPD), robots.txt."
    de = "Testmodul: nur oeffentliche Daten, berechtigtes Interesse (GDPR), robots.txt."
    make_module("inclus_mod", root=bundled, manifest={"legal_notice": {"pl": pl, "de": de}})
    notice = _included(market, bundled)["notice"]
    assert set(notice) == {"fr", "en", "pl"} and notice["pl"] == pl


def test_notice_livree_a_sa_propre_limite(make_module, market, bundled) -> None:
    limit = LIMITS["maxIncludedNoticeLength"]
    full = "RGPD " + "x" * (limit - 5)
    make_module("inclus_mod", root=bundled, manifest={"legal_notice": {"fr": full}})
    assert _included(market, bundled)["notice"]["fr"] == full
    make_module("inclus_mod", root=bundled, manifest={"legal_notice": {"fr": full + "x"}})
    assert "legal_notice.fr" in _errors(market, bundled)


# ------------------------------------------------------------- donnees tierces embarquees

def _schema_errors(folder: Path) -> list[Any]:
    raw = yaml.safe_load((folder / "manifest.yaml").read_text(encoding="utf-8"))
    with pytest.raises(ValidationError) as exc:
        ModuleManifest.model_validate(raw)
    return exc.value.errors()


def test_donnees_tierces_absentes_par_defaut_dans_le_schema(make_module) -> None:
    folder = make_module("demo_mod")
    raw = yaml.safe_load((folder / "manifest.yaml").read_text(encoding="utf-8"))
    manifest = ModuleManifest.model_validate(raw)
    assert manifest.data_license is None and manifest.data_attribution is None


def test_donnees_tierces_ecrites_seulement_si_declarees(make_module, market, bundled) -> None:
    make_module("inc_donnees", root=bundled, manifest={
        "data_license": "CC-BY-SA-4.0",
        "data_attribution": {**ATTRIBUTION, "de": "Daten: Beispiel."},
    })
    make_module("inc_muet", root=bundled)
    index = build_index(market, bundled)
    entries = {e["slug"]: e for e in index["included"]}
    assert set(entries["inc_donnees"]) == INCLUDED_KEYS | DATA_KEYS
    assert entries["inc_donnees"]["dataLicense"] == "CC-BY-SA-4.0"
    # Langue hors fr / en / pl : admise par le schema, jamais recopiee.
    assert entries["inc_donnees"]["dataAttribution"] == ATTRIBUTION
    # `license` reste la licence du code.
    assert entries["inc_donnees"]["license"] == "MIT"
    assert set(entries["inc_muet"]) == INCLUDED_KEYS
    text = render_index(index)
    assert '"dataLicense": null' not in text and '"dataAttribution": null' not in text


def test_licence_de_donnees_seule_admise(make_module, market, bundled) -> None:
    make_module("inclus_mod", root=bundled, manifest={"data_license": "CC0-1.0"})
    entry = _included(market, bundled)
    assert set(entry) == INCLUDED_KEYS | {"dataLicense"}
    assert entry["dataLicense"] == "CC0-1.0"


def test_donnees_tierces_aux_limites_exactes(make_module, market, bundled) -> None:
    # Licence hors SPDX_ALLOWED admise : cette liste ne vaut que pour le code.
    license_ = "Licence " + "x" * 56
    text = "x" * LIMITS["maxAttributionLength"]
    make_module("inclus_mod", root=bundled, manifest={
        "data_license": license_, "data_attribution": {"fr": text, "en": text}})
    entry = _included(market, bundled)
    assert len(license_) == 64 and entry["dataLicense"] == license_
    assert entry["dataAttribution"] == {"fr": text, "en": text}


def test_attribution_remise_sur_une_ligne(make_module, market, bundled) -> None:
    make_module("inclus_mod", root=bundled, manifest={
        "data_license": "CC0-1.0",
        "data_attribution": {"fr": "Données :\nExemple.\n", "en": "Data:   Example."},
    })
    assert _included(market, bundled)["dataAttribution"] == {
        "fr": "Données : Exemple.", "en": "Data: Example."}
    # Deux paragraphes : une attribution tient sur une seule ligne.
    make_module("inclus_mod", root=bundled, manifest={
        "data_license": "CC0-1.0",
        "data_attribution": {"fr": "Données.\n\nExemple.", "en": "Data: Example."},
    })
    assert "data_attribution.fr: caractere de controle" in _errors(market, bundled)


@pytest.mark.parametrize("manifest, expected", [
    ({"data_attribution": ATTRIBUTION}, "data_attribution sans data_license"),
    ({"data_license": "CC0-1.0", "data_attribution": {"fr": "Données.", "pl": "Dane."}},
     "data_attribution doit contenir 'fr' ET 'en'"),
    ({"data_license": "CC0-1.0", "data_attribution": {"fr": "Données.", "en": "   "}},
     "data_attribution.en"),
    ({"data_license": "CC0-1.0",
      "data_attribution": {"fr": "x" * (LIMITS["maxAttributionLength"] + 1), "en": "Data."}},
     "data_attribution.fr"),
    ({"data_license": ""}, "data_license"),
    ({"data_license": "   "}, "data_license"),
    ({"data_license": " CC0-1.0"}, "data_license"),
    ({"data_license": "x" * 65}, "data_license"),
    ({"data_license": "Licence\nOuverte"}, "data_license"),
    ({"data_license": "Licence" + chr(0x2028) + "Ouverte"}, "data_license"),
])
def test_refus_donnees_tierces_hors_contrat(make_module, market, bundled, manifest,
                                            expected) -> None:
    folder = make_module("inclus_mod", root=bundled, manifest=manifest)
    errors = _schema_errors(folder)
    # « value_error » : refuse par la regle du champ, pas comme cle inconnue.
    assert [e["type"] for e in errors] == ["value_error"]
    assert expected in errors[0]["msg"]
    assert "modules/inclus_mod: manifest.yaml invalide" in _errors(market, bundled)


def test_refus_adresse_dans_l_attribution_sans_la_recopier(make_module, market, bundled) -> None:
    at = chr(64)  # aucune adresse ecrite en clair dans ce nouveau test
    make_module("inclus_mod", root=bundled, manifest={
        "data_license": "CC0-1.0",
        "data_attribution": {"fr": f"Écrire à contact{at}example.org", "en": "Data."},
    })
    message = _errors(market, bundled)
    assert f"modules/inclus_mod: caractere « {at} » interdit" in message
    assert "contact" not in message and "example.org" not in message


def test_module_du_market_n_a_pas_de_donnees_tierces_dans_l_index(make_market_module, market,
                                                                  bundled) -> None:
    """Modules livres seulement : un module du Market les declare sans effet ici."""
    make_market_module("demo_mod", manifest={"data_license": "CC0-1.0",
                                             "data_attribution": ATTRIBUTION})
    (entry,) = build_index(market, bundled)["modules"]
    assert set(entry) == ENTRY_KEYS and entry["notice"] == CATALOG["notice"]


# ------------------------------------------------------------- arbre reel

def test_modules_livres_reels_donnent_une_section_included_propre(tmp_path) -> None:
    """Les 13 modules livres (cosint/modules) passent le generateur, et aucune
    adresse de leurs manifestes n'arrive dans le catalogue."""
    empty = tmp_path / "vide"
    empty.mkdir()
    index = build_index(empty)
    folders = sorted(p.name for p in DEFAULT_BUNDLED_DIR.iterdir()
                     if (p / "manifest.yaml").is_file())
    assert [e["slug"] for e in index["included"]] == folders
    assert len(folders) >= 13
    assert index["modules"] == []
    assert "@" not in render_index(index)
    for e in index["included"]:
        assert INCLUDED_KEYS <= set(e) <= INCLUDED_KEYS | FLAG_KEYS | DATA_KEYS, e["slug"]
        assert e["domainsTotal"] >= len(e["domains"]), e["slug"]
        assert len(e["domains"]) <= LIMITS["maxDomains"], e["slug"]
        assert not (e.get("opsecNotice") and e.get("offline")), e["slug"]
        # Les blocs « | » des manifestes sont remis en paragraphes.
        assert {"fr", "en"} <= set(e["notice"]), e["slug"]
        for text in e["notice"].values():
            assert text == text.strip() and "  " not in text and "\r" not in text, e["slug"]
            assert "\n\n" not in text, e["slug"]


def test_donnees_tierces_des_modules_livres_reels(tmp_path) -> None:
    empty = tmp_path / "vide"
    empty.mkdir()
    entries = {e["slug"]: e for e in build_index(empty)["included"]}
    assert {s: e["dataLicense"] for s, e in entries.items()
            if "dataLicense" in e} == REAL_DATA_LICENSES
    assert {s for s, e in entries.items() if "dataAttribution" in e} == set(REAL_DATA_LICENSES)
    for slug in REAL_DATA_LICENSES:
        assert set(entries[slug]["dataAttribution"]) == {"fr", "en", "pl"}, slug
    # CC BY-SA 4.0 : auteurs, jeu de donnees, licence et source dans chaque langue.
    for text in entries["username_sites"]["dataAttribution"].values():
        for needed in ("WhatsMyName", "Micah Hoffman",
                       "https://creativecommons.org/licenses/by-sa/4.0/",
                       "https://github.com/WebBreacher/WhatsMyName"):
            assert needed in text
    # MPL 2.0 : nom de la liste, licence et source dans chaque langue.
    for text in entries["rdap_domain"]["dataAttribution"].values():
        for needed in ("Public Suffix List", "MPL 2.0", "https://publicsuffix.org/",
                       "https://www.mozilla.org/MPL/2.0/", "module.py"):
            assert needed in text
    for text in entries["disposable_email"]["dataAttribution"].values():
        for needed in ("disposable-email-domains", "CC0 1.0",
                       "https://github.com/disposable-email-domains/disposable-email-domains"):
            assert needed in text
    # Chaque fichier ARCEP embarque est cite avec sa date, prise dans le verrou :
    # les tranches viennent du premier, les noms d'attributaires du second. Une
    # mise a jour de l'un ou de l'autre doit changer l'attribution.
    lock = json.loads((DEFAULT_BUNDLED_DIR / "phone_parse" / "data" / "dataset.lock.json")
                      .read_text(encoding="utf-8"))
    assert len(lock["sources"]) >= 2
    attribution = entries["phone_parse"]["dataAttribution"]
    assert f"fichier du {lock['sources'][0]['file_date']}" in attribution["fr"]
    for text in attribution.values():
        assert "ARCEP" in text
        for source in lock["sources"]:
            assert source["name"] in text and source["file_date"] in text, source["name"]


def test_notices_livrees_se_lisent_dans_l_application(tmp_path) -> None:
    """La notice s'affiche dans l'application, qui ne montre pas les README : elle
    ne renvoie ni au README ni a un « takedown », et le francais garde ses accents."""
    empty = tmp_path / "vide"
    empty.mkdir()
    entries = {e["slug"]: e for e in build_index(empty)["included"]}
    for slug, e in entries.items():
        for lang, text in e["notice"].items():
            assert "readme" not in text.lower(), (slug, lang)
            assert "takedown" not in text.lower(), (slug, lang)
    assert "intérêt légitime" in entries["mastodon_profile"]["notice"]["fr"]
    # phone_parse : la categorie d'usage est un resume de COSINT, pas un fichier ARCEP.
    for lang, word in (("fr", "résumé rédigé par COSINT"), ("en", "summary written by COSINT")):
        assert word in entries["phone_parse"]["notice"][lang], lang


def test_tout_dossier_de_donnees_tierces_declare_leur_licence() -> None:
    """Regle de non-oubli : data/NOTICE.md ou data/LICENSE* => data_license."""
    third_party = []
    for folder in sorted(DEFAULT_BUNDLED_DIR.iterdir()):
        data = folder / "data"
        if not (folder / "manifest.yaml").is_file():
            continue
        if (data / "NOTICE.md").is_file() or any(data.glob("LICENSE*")):
            third_party.append(folder.name)
            raw = yaml.safe_load((folder / "manifest.yaml").read_text(encoding="utf-8"))
            assert raw.get("data_license"), folder.name
    assert set(REAL_DATA_LICENSES) - DATA_IN_CODE <= set(third_party)
    # Une donnee recopiee dans le code n'a pas de dossier data/ : sa licence n'est
    # declaree que par le manifeste, et le fichier qui la porte la nomme.
    assert DATA_IN_CODE.isdisjoint(third_party)
    for slug in DATA_IN_CODE:
        raw = yaml.safe_load((DEFAULT_BUNDLED_DIR / slug / "manifest.yaml")
                             .read_text(encoding="utf-8"))
        code = (DEFAULT_BUNDLED_DIR / slug / "module.py").read_text(encoding="utf-8")
        assert raw["data_license"] == REAL_DATA_LICENSES[slug]
        assert "MPL 2.0" in code and "publicsuffix.org" in code, slug


def test_index_livre_decrit_les_modules_livres() -> None:
    """La section `included` de l'index du depot correspond aux manifestes de
    cosint/modules (vrai avec le premier index vide comme avec l'index final)."""
    committed = json.loads((DEFAULT_MARKET_DIR / "index.json").read_text(encoding="utf-8"))
    assert committed["schema"] == 1
    empty_market = DEFAULT_MARKET_DIR / "_absent_"
    assert committed["included"] == build_index(empty_market)["included"]


# ------------------------------------------------------------- drapeaux de l'index livre

def _committed_entries() -> list[tuple[Path, dict[str, Any]]]:
    committed = json.loads((DEFAULT_MARKET_DIR / "index.json").read_text(encoding="utf-8"))
    return ([(DEFAULT_MARKET_DIR / e["slug"], e) for e in committed["modules"]]
            + [(DEFAULT_BUNDLED_DIR / e["slug"], e) for e in committed["included"]])


def test_offline_de_l_index_livre_est_tenu_par_le_linter() -> None:
    """Le generateur recopie `offline` du manifeste sans controler le code : la
    promesse « n'envoie rien » de l'index livre doit donc etre verifiee ici.
    Chaque entree `offline` passe le linter (qui refuse toute reference a
    http_session pour un module hors ligne) et son code ne nomme pas la session."""
    import ast

    from core.linter import lint_module

    offline =[(folder, e) for folder, e in _committed_entries() if e.get("offline") is True]
    assert {"phone_parse", "disposable_email"} <= {e["slug"] for _, e in offline}
    for folder, entry in offline:
        report = lint_module(folder, scan_secrets=False)
        assert report.ok, (entry["slug"], [i.message for i in report.errors[:3]])
        assert "opsecNotice" not in entry, entry["slug"]
        # Arbre syntaxique, pas le texte : un commentaire peut nommer la session.
        for source in folder.glob("*.py"):
            tree = ast.parse(source.read_text(encoding="utf-8"))
            used = [n for n in ast.walk(tree)
                    if (isinstance(n, ast.Attribute) and n.attr == "http_session")
                    or (isinstance(n, ast.Name) and n.id == "http_session")]
            assert not used, source


def test_drapeaux_de_l_index_livre_suivent_le_tableau_de_la_specification() -> None:
    """Addendum A.3 (« Who sets it ») : les recherches larges ou qui envoient un
    identifiant de personne portent `opsecNotice` ; seuls phone_parse et
    disposable_email sont `offline`. Verifie pour les modules presents."""
    flagged = {"username_sites", "email_footprint", "phone_complaints_us",
               "person_name_search", "ip_network_report", "domain_footprint",
               "company_registries"}
    entries = {e["slug"]: e for _, e in _committed_entries()}
    assert flagged & set(entries), "aucun module signale dans l'index"
    for slug in sorted(flagged & set(entries)):
        assert entries[slug].get("opsecNotice") is True, slug
    assert {s for s, e in entries.items() if e.get("offline") is True} == {
        "phone_parse", "disposable_email"}
    # Regle (a) de E9 vue depuis l'index : 10 hotes ou plus => avertissement.
    for slug, e in entries.items():
        if e.get("domainsTotal", len(e["domains"])) >= 10:
            assert e.get("opsecNotice") is True, slug
