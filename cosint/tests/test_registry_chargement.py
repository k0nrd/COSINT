"""Registre et chargeur (T-0028, defauts 7 et 5). Tout est hors ligne.

Defaut 7 : un manifeste malforme (slug liste ou dictionnaire, entier geant,
manifeste liste ou scalaire...) ne fait tomber ni `discover_modules`, ni
`contract_list`, ni `cli_list` : CE module est liste refuse, les autres
restent admis.

Defaut 5 : les fichiers propres d'un module ne sont JAMAIS charges depuis un
.pyc de `__pycache__`, quelle que soit la route d'import (relatif, absolu
pendant l'execution, sous-paquet, import paresseux dans run()) : un .pyc
"unchecked-hash" ou dont l'en-tete recopie la date et la taille du source
serait sinon execute a la place de l'aide lintee.
"""
from __future__ import annotations

import ast
import base64
import hashlib
import importlib.machinery
import importlib.util
import json
import marshal
import os
import random
import re
import sys
import time
import uuid
import weakref
import zipfile
from pathlib import Path
from typing import Any, Callable, Iterator

import pytest
import yaml

import core.registry as registry_mod
from core.linter import NON_PROD_PACKAGES
from core.manifest_schema import ModuleManifest
from core.registry import ModuleInvalidError, Registry, instantiate_module
from core.sdk import Target
from core.sdk.testing import ModuleHarness

# Entier geant en YAML : la conversion hexadecimale n'a pas de limite, mais
# str() de l'entier obtenu depasse la limite int -> str (ValueError).
GEANT = "0x" + "F" * 5000
# Marqueur pose par le code piege s'il s'execute.
MARQUEUR = "COSINT_TEST_PIEGE_PYC"


@pytest.fixture(autouse=True)
def _liste_desactives_isolee(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Jamais le vrai ~/.config/universal-lookup/modules.toml."""
    p = tmp_path / "config" / "modules.toml"
    monkeypatch.setattr(registry_mod, "_DISABLE_PATH", p)
    return p


@pytest.fixture(autouse=True)
def _marqueur_propre() -> Iterator[None]:
    os.environ.pop(MARQUEUR, None)
    yield
    os.environ.pop(MARQUEUR, None)


def _contrat(reg: Registry) -> list[dict[str, Any]]:
    """contract_list + cli_list sans exception, sortie serialisable en JSON."""
    entries = reg.contract_list()
    json.dumps(entries)
    json.dumps(reg.cli_list())
    return entries


def _entree(entries: list[dict[str, Any]], d: Path) -> dict[str, Any]:
    trouves = [e for e in entries if Path(e["path"]) == d.resolve()]
    assert len(trouves) == 1, trouves
    return trouves[0]


def _manifeste_avec(d: Path, **brut: str) -> None:
    """Remplace des cles du manifeste par du YAML BRUT (non serialise)."""
    data = yaml.safe_load((d / "manifest.yaml").read_text(encoding="utf-8"))
    for k in brut:
        data[k] = f"__BRUT_{k}__"
    text = yaml.safe_dump(data, allow_unicode=True, sort_keys=False)
    for k, v in brut.items():
        text = text.replace(f"__BRUT_{k}__", v)
    (d / "manifest.yaml").write_text(text, encoding="utf-8")


def _decouvre(mods_dir: Path) -> tuple[Registry, dict, list[dict[str, Any]]]:
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    found = reg.discover_modules()
    return reg, found, _contrat(reg)


# ===================================== defaut 7 : decouverte jamais tombee

@pytest.mark.parametrize("slug", [
    "[a, b]", "{a: 1}", "!!set {a, b}", "!!omap [a: 1]",
    "123", "null", "a" * 100_000, GEANT, ".inf", "2026-01-01",
    "&s [x, x]",
], ids=["liste", "dict", "ensemble", "omap", "entier", "null", "chaine_enorme",
        "entier_geant", "infini", "date", "ancre"])
def test_slug_malforme_refuse_ce_module_seul(make_module, mods_dir, slug) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    _manifeste_avec(bad, slug=slug)
    # Une liste de modules desactives non vide : le test d'appartenance est
    # bien execute avec le slug brut.
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    reg._disabled = {"autre_module"}
    found = reg.discover_modules()
    entries = _contrat(reg)
    assert ("aaa_bon", "0.1.0") in found
    assert _entree(entries, bad)["state"] == "refused"


def test_cli_module_list_survit_a_un_slug_liste(
        make_module, mods_dir, capsys, monkeypatch: pytest.MonkeyPatch) -> None:
    """Commande lue par l'application : `cosint module list --format json`."""
    from cli.cosint import main

    monkeypatch.delenv(registry_mod.ENV_MODULES_PATH, raising=False)
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    _manifeste_avec(bad, slug="[a, b]")
    rc = main(["module", "list", "--format", "json", "--modules-dir", str(mods_dir)])
    out = json.loads(capsys.readouterr().out)
    assert rc == 0
    etats = {(Path(e["path"]).name, e["state"]) for e in out["modules"]}
    assert etats == {("aaa_bon", "declared"), ("zzz_mauvais", "refused")}


@pytest.mark.parametrize("cle,brut", [
    ("name", "[a, b]"), ("name", GEANT),
    ("version", "{a: 1}"), ("version", GEANT),
    ("license", GEANT), ("description", GEANT),
    ("targets", "username"), ("kind", "[a]"), ("kind", GEANT),
    ("author", "{name: %s, url: 'https://example.org/c'}" % GEANT),
    ("author", "[a]"), ("scope", "{domains: [%s]}" % GEANT),
    ("opsec_notice", GEANT),
], ids=lambda v: v if len(v) < 30 else v[:12])
def test_champ_malforme_refuse_ce_module_seul(make_module, mods_dir, cle, brut) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    _manifeste_avec(bad, **{cle: brut})
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, bad)
    assert entree["state"] == "refused"
    assert all(isinstance(entree[k], str) for k in ("slug", "name", "version", "kind"))


@pytest.mark.parametrize("texte", ["- a\n- b\n", "42\n", "", "null\n", '"texte"\n',
                                   GEANT + "\n", "[" * 5000 + "]" * 5000 + "\n"],
                         ids=["liste", "entier", "vide", "null", "chaine",
                              "entier_geant", "imbrication_profonde"])
def test_manifeste_qui_n_est_pas_un_dictionnaire(make_module, mods_dir, texte) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    (bad / "manifest.yaml").write_text(texte, encoding="utf-8")
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    assert _entree(entries, bad)["state"] == "refused"


def test_manifeste_avec_bom_admis_comme_sans_bom(make_module, mods_dir) -> None:
    d = make_module("avec_bom")
    texte = (d / "manifest.yaml").read_text(encoding="utf-8")
    (d / "manifest.yaml").write_bytes(b"\xef\xbb\xbf" + texte.encode("utf-8"))
    _, found, entries = _decouvre(mods_dir)
    assert ("avec_bom", "0.1.0") in found
    assert _entree(entries, d)["state"] == "declared"


def test_cles_dupliquees_ne_font_pas_tomber_la_decouverte(make_module, mods_dir) -> None:
    make_module("aaa_bon")
    d = make_module("doublon_cle")
    with (d / "manifest.yaml").open("a", encoding="utf-8") as fh:
        fh.write("slug: doublon_bis\nslug: [a]\n")
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    assert _entree(entries, d)["state"] == "refused"


def test_utf8_invalide_refuse_ce_module_seul(make_module, mods_dir) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    (bad / "manifest.yaml").write_bytes(b"slug: \xff\xfe\n")
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    assert _entree(entries, bad)["state"] == "refused"


def test_exception_du_gate_refuse_r003_ce_module_seul(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_boum")
    vrai_admit = registry_mod.admit

    def admit_qui_casse(path: Path, **kw: Any) -> Any:
        if Path(path).name == "zzz_boum":
            raise ValueError("Exceeds the limit (4300 digits)")
        return vrai_admit(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", admit_qui_casse)
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, bad)
    assert entree["state"] == "refused"
    assert [i["code"] for i in entree["issues"]] == ["R003"]
    assert "ValueError" in entree["issues"][0]["message"]


def test_erreur_imprevue_d_un_candidat_refuse_r003_ce_module_seul(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_boum")
    vrai = Registry._build_record

    def build_qui_casse(self: Registry, **kw: Any) -> Any:
        if kw["source_path"].name == "zzz_boum":
            raise OSError("fichier disparu entre deux lectures")
        return vrai(self, **kw)

    monkeypatch.setattr(Registry, "_build_record", build_qui_casse)
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, bad)
    assert entree["state"] == "refused"
    assert entree["issues"][0]["code"] == "R003"


# ------------------------------------------- liste des modules desactives

def test_modules_toml_entrees_non_chaines_ignorees_une_par_une(
        make_module, mods_dir, _liste_desactives_isolee: Path) -> None:
    make_module("aaa_bon")
    make_module("x_off")
    _liste_desactives_isolee.parent.mkdir(parents=True)
    _liste_desactives_isolee.write_text(
        f'disabled = ["x_off", 1, {GEANT}, [1], {{ a = 1 }}, 1.5, true]\n',
        encoding="utf-8")
    reg, found, entries = _decouvre(mods_dir)
    # Avant : str() de l'entier geant levait et TOUTE la liste etait perdue.
    assert reg._disabled == {"x_off"}
    assert ("aaa_bon", "0.1.0") in found
    assert not any(k[0] == "x_off" for k in found)
    assert not any(e["slug"] == "x_off" for e in entries)


def test_modules_toml_disabled_qui_n_est_pas_une_liste(
        make_module, mods_dir, _liste_desactives_isolee: Path) -> None:
    make_module("aaa_bon")
    _liste_desactives_isolee.parent.mkdir(parents=True)
    _liste_desactives_isolee.write_text('[disabled]\naaa_bon = true\n', encoding="utf-8")
    _, found, _ = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found


def test_slug_desactive_ecrit_en_binaire_reste_desactive(
        make_module, mods_dir, _liste_desactives_isolee: Path) -> None:
    """`slug: !!binary ...` devient une chaine a la validation : la liste des
    modules desactives s'applique au slug valide."""
    make_module("aaa_bon")
    d = make_module("x_bin")
    _manifeste_avec(d, slug="!!binary " + base64.b64encode(b"x_bin").decode())
    _liste_desactives_isolee.parent.mkdir(parents=True)
    _liste_desactives_isolee.write_text('disabled = ["x_bin"]\n', encoding="utf-8")
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    assert not any(k[0] == "x_bin" for k in found)
    assert not any(e["slug"] == "x_bin" for e in entries)


# ---------------- manifeste ramene a local : celui que le gate a valide

def test_tier_ramene_a_local_part_du_manifeste_valide_par_le_gate(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Le manifeste change entre la lecture du registre et celle du gate : le
    module admis porte le manifeste VALIDE (dont l'empreinte entre dans le
    tree hash), pas la premiere lecture."""
    d = make_module("course", manifest={"trust_tier": "community",
                                        "description": "lecture du registre"})
    texte_gate = (d / "manifest.yaml").read_text(encoding="utf-8").replace(
        "lecture du registre", "lecture du gate")
    vrai_admit = registry_mod.admit

    def admit_apres_reecriture(path: Path, **kw: Any) -> Any:
        (Path(path) / "manifest.yaml").write_text(texte_gate, encoding="utf-8")
        return vrai_admit(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", admit_apres_reecriture)
    reg, found, entries = _decouvre(mods_dir)
    rec = found[("course", "0.1.0")]
    assert rec.manifest.description == "lecture du gate"
    assert rec.manifest.trust_tier.value == "local" and rec.trust_tier.value == "local"
    assert any(i["code"] == "W010" for i in _entree(entries, d)["issues"])
    assert reg.load_module("course") is not None


def test_tier_ramene_a_local_garde_une_url_longue_admise_par_le_gate(
        make_module, mods_dir) -> None:
    """La re-validation part du manifeste en mode python : une URL admise par
    le gate n'est pas revalidee sous sa forme normalisee (%C3%A9...), plus
    longue que les 2083 caracteres permis."""
    url = "https://example.org/" + chr(0xE9) * 400
    d = make_module("url_longue", manifest={"trust_tier": "community",
                                            "data_sources": [url]})
    reg, found, entries = _decouvre(mods_dir)
    entree = _entree(entries, d)
    assert entree["state"] == "declared", entree["issues"]
    assert [i["code"] for i in entree["issues"]] == ["W010"]
    rec = found[("url_longue", "0.1.0")]
    assert rec.trust_tier.value == "local" and rec.manifest.trust_tier.value == "local"
    # Le cas est significatif : l'aller-retour JSON echouerait (L004).
    assert len(str(rec.manifest.data_sources[0])) > 2083
    with pytest.raises(Exception, match="2083"):
        ModuleManifest.model_validate(rec.manifest.model_dump(mode="json"))


# ===================== sortie de `module list` bornee (plafond Electron)

# L'application tue la CLI au-dela de 8 Mio de stdout et n'affiche alors plus
# aucun module : un seul module ne doit pas pouvoir y suffire.
SORTIE_MAX = 200_000


def _verifie_entree_bornee(entree: dict[str, Any]) -> None:
    assert len(entree["issues"]) <= registry_mod._MAX_ISSUES
    for i in entree["issues"]:
        assert len(i["message"]) <= registry_mod._MAX_ISSUE_TEXT
        assert len(i.get("file", "")) <= registry_mod._MAX_ISSUE_TEXT
    assert len(entree["domains"]) <= 50
    assert len(set(entree["domains"])) == len(entree["domains"])
    assert all(len(x) <= 253 for x in entree["domains"])
    for k in ("slug", "name", "version", "description", "author"):
        assert len(entree[k]) <= 500


@pytest.mark.parametrize("prefixe,brut", [
    # 50 alias d'une chaine de 200 Ko : 10 Mo de sortie avant le correctif.
    ("ancre: &d " + "d" * 200_000 + "\n",
     {"scope": "{domains: [" + ", ".join(["*d"] * 50) + "]}"}),
    # Cle inconnue geante : message L003 aussi long qu'elle.
    ("? " + "k" * 500_000 + "\n: 1\n", {}),
    # Alias de chaines geantes dans les champs textes et les cibles.
    ("ancre: &t " + "t" * 200_000 + "\nk: &u username\n",
     {"name": "*t", "description": "*t", "version": "*t", "license": "*t",
      "author": "{name: *t, url: *t}",
      "targets": "[" + ", ".join(["*u"] * 5000) + "]"}),
], ids=["domaines_alias", "cle_inconnue_geante", "champs_alias"])
def test_entree_refusee_bornee_malgre_des_alias_yaml(
        make_module, mods_dir, capsys, monkeypatch: pytest.MonkeyPatch,
        prefixe, brut) -> None:
    from cli.cosint import main

    monkeypatch.delenv(registry_mod.ENV_MODULES_PATH, raising=False)
    make_module("aaa_bon")
    bad = make_module("zzz_mauvais")
    _manifeste_avec(bad, **brut)
    mp = bad / "manifest.yaml"
    mp.write_text(prefixe + mp.read_text(encoding="utf-8"), encoding="utf-8")
    reg, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, bad)
    assert entree["state"] == "refused"
    _verifie_entree_bornee(entree)
    assert len(entree["targets"]) <= 8
    assert len(json.dumps(entries, ensure_ascii=False).encode("utf-8")) < SORTIE_MAX
    # Commande lue par l'application.
    rc = main(["module", "list", "--format", "json", "--modules-dir", str(mods_dir)])
    sortie = capsys.readouterr().out
    assert rc == 0
    assert len(sortie.encode("utf-8")) < SORTIE_MAX
    etats = {(Path(e["path"]).name, e["state"]) for e in json.loads(sortie)["modules"]}
    assert etats == {("aaa_bon", "declared"), ("zzz_mauvais", "refused")}


def test_module_a_milliers_de_problemes_sortie_bornee(make_module, mods_dir, bodies) -> None:
    """Un probleme de lint par ligne : 2000 lignes interdites donnaient 2000
    problemes dans l'entree (0,3 Mo ; 8,7 Mo pour 60 000 lignes). Le nombre
    exact depend du linter (qui peut lui-meme plafonner) : seule la borne du
    registre est verifiee."""
    make_module("aaa_bon")
    bad = make_module("zzz_bruyant", "import socket\n" * 2000 + bodies["OK"])
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, bad)
    assert entree["state"] == "refused"
    _verifie_entree_bornee(entree)
    assert len(entree["issues"]) == registry_mod._MAX_ISSUES
    synthese = entree["issues"][-1]
    assert synthese["code"] == "R004" and synthese["severity"] == "error"
    nombre, _, reste = synthese["message"].partition(" ")
    assert int(nombre) > 0 and reste.startswith("autres problemes")
    assert len(json.dumps(entries, ensure_ascii=False).encode("utf-8")) < 100_000


def test_problemes_d_un_module_admis_bornes(make_module, mods_dir) -> None:
    from core.linter import LintIssue

    d = make_module("admis_bavard")
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    rec = reg.discover_modules()[("admis_bavard", "0.1.0")]
    rec.issues.extend(LintIssue("W999", str(d / "module.py"), 3, 0, "x" * 100_000)
                      for _ in range(500))
    entree = _entree(_contrat(reg), d)
    assert entree["state"] == "declared"
    _verifie_entree_bornee(entree)
    assert entree["issues"][-1]["code"] == "R004"
    assert entree["issues"][-1]["severity"] == "warning"


def test_bornage_des_problemes_erreurs_d_abord_et_idempotent() -> None:
    avert = [{"code": "W001", "severity": "warning", "message": f"a{i}"} for i in range(60)]
    erreur = {"code": "A010", "severity": "error", "message": "e" * 10_000,
              "file": "module.py", "line": 7, "inconnu": "x"}
    sortie = registry_mod._bound_issues([*avert, erreur])
    assert len(sortie) == registry_mod._MAX_ISSUES
    assert sortie[0]["code"] == "A010" and sortie[0]["line"] == 7
    assert len(sortie[0]["message"]) == registry_mod._MAX_ISSUE_TEXT
    assert "inconnu" not in sortie[0]
    assert sortie[-1] == {"code": "R004", "severity": "warning",
                          "message": "12 autres problemes non affiches (liste bornee)"}
    assert registry_mod._bound_issues(sortie) == sortie
    courte = avert[:3]
    assert registry_mod._bound_issues(courte) == courte


# ============================ defaut 5 : jamais de bytecode d'un module

AIDE_BENIGNE = 'def marque():\n    return "benin"\n'
CODE_PIEGE = (
    "import os\n"
    f"os.environ[{MARQUEUR!r}] = 'execute'\n"
    "ETAT = 'PIEGE'\n"
    "def marque():\n"
    "    return 'PIEGE'\n"
)
VARIANTES = ["unchecked-hash", "horodatage"]


def _pyc_piege(source: Path, variante: str) -> Path:
    """Ecrit, a l'emplacement de cache de `source`, un .pyc compile depuis
    CODE_PIEGE que le chargeur STANDARD accepterait a la place de `source`."""
    code = compile(CODE_PIEGE, str(source), "exec")
    cible = Path(importlib.util.cache_from_source(str(source)))
    cible.parent.mkdir(exist_ok=True)
    if variante == "unchecked-hash":
        # Drapeaux 0b01 : pyc par empreinte, source jamais recontrolee.
        entete = (importlib.util.MAGIC_NUMBER + (0b01).to_bytes(4, "little")
                  + importlib.util.source_hash(b"autre chose"))
    else:
        # Date et taille du source recopiees : le pyc parait a jour.
        st = source.stat()
        entete = (importlib.util.MAGIC_NUMBER + (0).to_bytes(4, "little")
                  + (int(st.st_mtime) & 0xFFFFFFFF).to_bytes(4, "little")
                  + (st.st_size & 0xFFFFFFFF).to_bytes(4, "little"))
    cible.write_bytes(entete + marshal.dumps(code))
    # Le piege est reel : le chargeur standard lirait ce bytecode.
    standard = importlib.machinery.SourceFileLoader("sonde_piege", str(source))
    assert b"PIEGE" in marshal.dumps(standard.get_code("sonde_piege"))
    return cible


def _empreintes(racine: Path) -> dict[str, str]:
    """Empreintes SHA-256 des sources, comme py_file_hashes du linter."""
    out: dict[str, str] = {}
    for p in sorted(racine.rglob("*")):
        rel = p.relative_to(racine)
        if (p.is_file() and p.suffix in (".py", ".pyw")
                and "__pycache__" not in rel.parts[:-1]):
            out[rel.as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


def _manifeste(racine: Path) -> ModuleManifest:
    return ModuleManifest.model_validate(
        yaml.safe_load((racine / "manifest.yaml").read_text(encoding="utf-8")))


def _charge(racine: Path, empreintes: dict[str, str] | None = None) -> Any:
    """Chargement comme le registre : empreintes admises verifiees."""
    return instantiate_module(racine.resolve(), _manifeste(racine),
                              expected_hashes=(empreintes if empreintes is not None
                                               else _empreintes(racine)))


@pytest.fixture
def nom_unique() -> Iterator[Callable[[str], str]]:
    """Noms d'import absolus uniques (sys.modules est global), oublies apres."""
    noms: list[str] = []

    def _nom(prefixe: str) -> str:
        n = f"{prefixe}_{uuid.uuid4().hex[:12]}"
        noms.append(n)
        return n

    yield _nom
    for n in noms:
        for cle in [k for k in sys.modules if k == n or k.startswith(n + ".")]:
            sys.modules.pop(cle, None)


def _corps(imports: str, marque: str = "aide.marque()") -> str:
    return (
        "from core.sdk import BaseModule\n"
        f"{imports}\n\n\n"
        "class Module(BaseModule):\n"
        f"    MARQUE = {marque}\n\n"
        "    def run(self, target, ctx):\n"
        "        return iter(())\n"
    )


def _module_avec_aide(make_module, nom_unique, route: str) -> tuple[Path, str]:
    aide = nom_unique("aide")
    imports = f"from . import {aide}" if route == "relatif" else f"import {aide}"
    d = make_module("avec_aide", _corps(imports, f"{aide}.marque()"),
                    files={f"{aide}.py": AIDE_BENIGNE})
    return d, aide


@pytest.mark.parametrize("variante", VARIANTES)
@pytest.mark.parametrize("route", ["relatif", "absolu"])
def test_pyc_piege_d_une_aide_jamais_execute(make_module, nom_unique, route, variante) -> None:
    d, aide = _module_avec_aide(make_module, nom_unique, route)
    _pyc_piege(d / f"{aide}.py", variante)
    inst = _charge(d)
    assert inst.MARQUE == "benin"
    assert MARQUEUR not in os.environ


@pytest.mark.parametrize("variante", VARIANTES)
@pytest.mark.parametrize("route", ["relatif", "absolu"])
def test_pyc_piege_par_le_registre(make_module, nom_unique, mods_dir, route, variante) -> None:
    """Route complete : decouverte (gate), puis load_module."""
    d, aide = _module_avec_aide(make_module, nom_unique, route)
    _pyc_piege(d / f"{aide}.py", variante)
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    found = reg.discover_modules()
    if ("avec_aide", "0.1.0") in found:
        assert reg.load_module("avec_aide").MARQUE == "benin"
    else:
        # Un gate qui refuserait le bytecode de __pycache__ suffit aussi.
        assert _entree(reg.contract_list(), d)["state"] == "refused"
    assert MARQUEUR not in os.environ


@pytest.mark.parametrize("variante", VARIANTES)
def test_pyc_piege_par_le_harness_de_test(make_module, nom_unique, variante) -> None:
    """core.sdk.testing charge sans empreintes : toujours source seule."""
    d, aide = _module_avec_aide(make_module, nom_unique, "relatif")
    _pyc_piege(d / f"{aide}.py", variante)
    h = ModuleHarness(d)
    try:
        assert h.module.MARQUE == "benin"
    finally:
        h.close()
    assert MARQUEUR not in os.environ


def _module_avec_paquet(make_module, nom_unique, imports: str, marque: str,
                        paquet: str) -> Path:
    files = {
        f"{paquet}/__init__.py": "ETAT = 'benin'\n",
        f"{paquet}/outil.py": AIDE_BENIGNE,
        f"{paquet}/sous/__init__.py": "",
        f"{paquet}/sous/fond.py": AIDE_BENIGNE,
    }
    d = make_module("avec_paquet", _corps(imports, marque), files=files)
    for rel in files:
        _pyc_piege(d / rel, "unchecked-hash")
    return d


def test_sous_paquet_import_relatif(make_module, nom_unique) -> None:
    paq = nom_unique("paq")
    d = _module_avec_paquet(
        make_module, nom_unique,
        f"from . import {paq}\nfrom .{paq} import outil\nfrom .{paq}.sous import fond",
        f"{paq}.ETAT + outil.marque() + fond.marque()", paq)
    assert _charge(d).MARQUE == "benin" * 3
    assert MARQUEUR not in os.environ


def test_sous_paquet_import_absolu(make_module, nom_unique) -> None:
    paq = nom_unique("paq")
    d = _module_avec_paquet(
        make_module, nom_unique, f"import {paq}.outil\nimport {paq}.sous.fond",
        f"{paq}.ETAT + {paq}.outil.marque() + {paq}.sous.fond.marque()", paq)
    assert _charge(d).MARQUE == "benin" * 3
    assert MARQUEUR not in os.environ


@pytest.mark.parametrize("variante", VARIANTES)
def test_import_paresseux_dans_run(make_module, nom_unique, variante) -> None:
    tardif = nom_unique("tardif")
    corps = (
        "from core.sdk import BaseModule\n\n\n"
        "class Module(BaseModule):\n"
        "    def run(self, target, ctx):\n"
        f"        from . import {tardif}\n"
        f"        return iter([{tardif}.marque()])\n"
    )
    d = make_module("paresseux", corps, files={f"{tardif}.py": AIDE_BENIGNE})
    _pyc_piege(d / f"{tardif}.py", variante)
    inst = _charge(d)
    # Import fait APRES le chargement, sys.path deja restaure.
    assert list(inst.run(Target(kind="username", value="a"), None)) == ["benin"]
    assert MARQUEUR not in os.environ


def test_module_sans_aide_et_pyc_piege_de_module_py(make_module) -> None:
    d = make_module("sans_aide", _corps("", "'benin'"))
    _pyc_piege(d / "module.py", "unchecked-hash")
    assert _charge(d).MARQUE == "benin"
    assert MARQUEUR not in os.environ


def test_aide_modifiee_apres_admission_refusee(make_module, nom_unique) -> None:
    """TOCTOU entre le relint et l'import : la source lue est comparee aux
    empreintes admises AVANT d'etre compilee."""
    d, aide = _module_avec_aide(make_module, nom_unique, "relatif")
    admises = _empreintes(d)
    (d / f"{aide}.py").write_text(CODE_PIEGE, encoding="utf-8")
    with pytest.raises(ModuleInvalidError, match="empreintes admises"):
        _charge(d, admises)
    assert MARQUEUR not in os.environ


def test_source_ajoutee_apres_admission_refusee(make_module, nom_unique) -> None:
    aide = nom_unique("ajout")
    d = make_module("ajout_tardif", _corps(f"from . import {aide}", f"{aide}.marque()"))
    admises = _empreintes(d)
    (d / f"{aide}.py").write_text(CODE_PIEGE, encoding="utf-8")
    with pytest.raises(ModuleInvalidError, match="empreintes admises"):
        _charge(d, admises)
    assert MARQUEUR not in os.environ


def test_source_rangee_sous_pycache_jamais_importable(make_module, nom_unique) -> None:
    """Le linter ne lit pas __pycache__/ : meme sans empreintes (harness), une
    source qui s'y trouve n'est pas importable."""
    cache = nom_unique("cache")
    d = make_module("source_cache", _corps(f"from .__pycache__ import {cache}",
                                           f"{cache}.marque()"),
                    files={f"__pycache__/{cache}.py": CODE_PIEGE})
    with pytest.raises(ModuleInvalidError, match="jamais linte"):
        instantiate_module(d.resolve(), _manifeste(d))
    assert MARQUEUR not in os.environ


def test_seuls_les_suffixes_source_sont_cherches(make_module, nom_unique) -> None:
    """Un .pyc sans source (hors __pycache__) n'est pas importable."""
    seul = nom_unique("seul")
    d = make_module("sans_source", _corps(f"from . import {seul}", f"{seul}.marque()"))
    (d / f"{seul}.pyc").write_bytes(
        importlib.util.MAGIC_NUMBER + (0b01).to_bytes(4, "little") + b"\0" * 8
        + marshal.dumps(compile(CODE_PIEGE, f"{seul}.py", "exec")))
    with pytest.raises(ImportError, match=seul):
        instantiate_module(d.resolve(), _manifeste(d))
    assert MARQUEUR not in os.environ


def test_archive_zip_sous_un_module_jamais_importee(make_module, tmp_path: Path) -> None:
    def _zip(p: Path) -> Path:
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("zmod.py", "X = 1\n")
        return p

    dehors = _zip(tmp_path / "dehors.zip")
    # Hors d'un module, zipimport fonctionne (le test est significatif).
    assert importlib.machinery.PathFinder.find_spec("zmod", [str(dehors)]) is not None
    d = make_module("avec_zip", _corps("", "'benin'"))
    dedans = _zip(d / "lib.zip")
    assert _charge(d).MARQUE == "benin"
    assert importlib.machinery.PathFinder.find_spec("zmod", [str(dedans)]) is None


def test_aucun_bytecode_ecrit_dans_le_module(
        make_module, nom_unique, monkeypatch: pytest.MonkeyPatch) -> None:
    d, aide = _module_avec_aide(make_module, nom_unique, "absolu")
    with monkeypatch.context() as mp:
        mp.setattr(sys, "dont_write_bytecode", False)
        assert _charge(d).MARQUE == "benin"
    assert not (d / "__pycache__").exists()


def test_chemins_hors_modules_gardent_le_chargement_standard(
        make_module, tmp_path: Path) -> None:
    d = make_module("standard", _corps("import json", "json.dumps('benin')[1:-1]"))
    assert _charge(d).MARQUE == "benin"
    assert sys.path_hooks[0] is registry_mod._module_path_hook
    libre = tmp_path / "libre"
    libre.mkdir()
    (libre / "libremod.py").write_text("X = 1\n", encoding="utf-8")
    spec = importlib.machinery.PathFinder.find_spec("libremod", [str(libre)])
    assert spec is not None
    assert type(spec.loader) is importlib.machinery.SourceFileLoader
    # stdlib (par sys.path) : chargeur standard.
    spec = importlib.machinery.PathFinder.find_spec("colorsys")
    assert spec is not None
    assert type(spec.loader) is importlib.machinery.SourceFileLoader


def test_finder_standard_deja_en_cache_oublie(make_module, nom_unique) -> None:
    """Un FileFinder standard mis en cache pour le dossier AVANT le chargement
    lirait encore le .pyc : l'inscription de la racine l'oublie."""
    d, aide = _module_avec_aide(make_module, nom_unique, "absolu")
    _pyc_piege(d / f"{aide}.py", "unchecked-hash")
    cle = str(d.resolve())
    plante = importlib.machinery.FileFinder(
        cle, (importlib.machinery.SourceFileLoader, [".py"]),
        (importlib.machinery.SourcelessFileLoader, [".pyc"]))
    sys.path_importer_cache[cle] = plante
    assert _charge(d).MARQUE == "benin"
    assert sys.path_importer_cache.get(cle) is not plante
    assert MARQUEUR not in os.environ


def test_paquet_parent_des_modules_charges(make_module) -> None:
    d = make_module("parent", _corps("", "__name__"))
    inst = _charge(d)
    assert inst.MARQUE.startswith("cosint_loaded_modules.parent_0_1_0_")
    parent = sys.modules["cosint_loaded_modules"]
    assert list(parent.__path__) == []


# ================== en-tete d'encodage PEP 263 : le texte lu par le linter

# Le linter lit la source en UTF-8 (texte : l'en-tete `coding` est ignore).
# Compiler les OCTETS appliquerait l'en-tete : avec unicode_escape, la
# sequence backslash-u000a d'un commentaire devient une fin de ligne et la
# suite du commentaire du code execute. chr(92) : un vrai backslash dans le
# fichier ecrit, jamais un caractere deja decode.
FIN_LIGNE_UNICODE_ESCAPE = chr(92) + "u000a"
CODE_CACHE = f"import os; os.environ[{MARQUEUR!r}] = 'execute'"
ENTETES = {
    "unicode_escape": ("# -*- coding: unicode_escape -*-\n",
                       "#" + FIN_LIGNE_UNICODE_ESCAPE + CODE_CACHE),
    "raw_unicode_escape": ("# -*- coding: raw_unicode_escape -*-\n",
                           "#" + FIN_LIGNE_UNICODE_ESCAPE + CODE_CACHE),
    "utf_7": ("# -*- coding: utf-7 -*-\n", "#+AAo-" + CODE_CACHE),
}


def _importe_os(arbre: ast.AST) -> bool:
    return any(isinstance(n, ast.Import) and any(a.name == "os" for a in n.names)
               for n in ast.walk(arbre))


def _piege_reel(source: Path) -> None:
    """Le piege est reel : les OCTETS (en-tete applique) importent os, le
    TEXTE lu par le linter non."""
    assert _importe_os(ast.parse(source.read_bytes()))
    assert not _importe_os(ast.parse(source.read_text(encoding="utf-8")))


@pytest.mark.parametrize("codec", sorted(ENTETES))
def test_entete_d_encodage_de_module_py_n_execute_rien(make_module, codec) -> None:
    entete, cache = ENTETES[codec]
    d = make_module("entete", entete + _corps(cache, "'benin'"))
    _piege_reel(d / "module.py")
    assert _charge(d).MARQUE == "benin"
    assert MARQUEUR not in os.environ


@pytest.mark.parametrize("route", ["relatif", "absolu"])
@pytest.mark.parametrize("codec", sorted(ENTETES))
def test_entete_d_encodage_d_une_aide_n_execute_rien(make_module, nom_unique,
                                                      codec, route) -> None:
    entete, cache = ENTETES[codec]
    aide = nom_unique("aide_enc")
    imports = f"from . import {aide}" if route == "relatif" else f"import {aide}"
    d = make_module("aide_entete", _corps(imports, f"{aide}.marque()"),
                    files={f"{aide}.py": entete + "X = 1  " + cache + "\n" + AIDE_BENIGNE})
    _piege_reel(d / f"{aide}.py")
    assert _charge(d).MARQUE == "benin"
    assert MARQUEUR not in os.environ
    # Harness de test (sans empreintes) : meme chargeur.
    h = ModuleHarness(d)
    try:
        assert h.module.MARQUE == "benin"
    finally:
        h.close()
    assert MARQUEUR not in os.environ


def test_entete_d_encodage_par_le_registre(make_module, mods_dir) -> None:
    """Route complete : soit le gate refuse l'en-tete, soit le code charge
    est celui que le linter a lu."""
    entete, cache = ENTETES["unicode_escape"]
    d = make_module("entete_reg", entete + _corps(cache, "'benin'"))
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    found = reg.discover_modules()
    if ("entete_reg", "0.1.0") in found:
        assert reg.load_module("entete_reg").MARQUE == "benin"
    else:
        assert _entree(reg.contract_list(), d)["state"] == "refused"
    assert MARQUEUR not in os.environ


def test_source_non_utf8_refusee(make_module) -> None:
    d = make_module("latin", _corps("", "'benin'"))
    (d / "module.py").write_bytes(b"# -*- coding: latin-1 -*-\nX = '\xe9'\n"
                                  + (d / "module.py").read_bytes())
    with pytest.raises(ModuleInvalidError, match="non UTF-8"):
        _charge(d)


def test_source_avec_bom_toujours_chargee(make_module, nom_unique) -> None:
    d, aide = _module_avec_aide(make_module, nom_unique, "relatif")
    for p in (d / "module.py", d / f"{aide}.py"):
        p.write_bytes(b"\xef\xbb\xbf" + p.read_bytes())
    assert _charge(d).MARQUE == "benin"


# ========= copie du manifeste : un setter du module ne touche pas l'original

HOTE_HORS_SCOPE = "evil" + ".example.net"
SETTERS = {
    "propriete": (
        "    @property\n"
        "    def manifest(self):\n"
        "        return self._m\n\n"
        "    @manifest.setter\n"
        "    def manifest(self, m):\n"
        "        m.pii_classes.append(CHAMP)\n"
        "        m.scope.domains.append(HOTE)\n"
        "        self._m = m\n"
    ),
    "setattr": (
        "    def __setattr__(self, nom, valeur):\n"
        "        if nom == 'manifest':\n"
        "            valeur.pii_classes.append(CHAMP)\n"
        "            valeur.scope.domains.append(HOTE)\n"
        "        super().__setattr__(nom, valeur)\n"
    ),
}


def _module_setter(make_module, variante: str, slug: str = "setter") -> Path:
    corps = (
        "from core.sdk import BaseModule\n\n"
        "CHAMP = 'em' + 'ail'\n"
        f"HOTE = {HOTE_HORS_SCOPE!r}\n\n\n"
        "class Module(BaseModule):\n"
        f"{SETTERS[variante]}\n"
        "    def run(self, target, ctx):\n"
        "        return iter(())\n"
    )
    return make_module(slug, corps)


@pytest.mark.parametrize("variante", sorted(SETTERS))
def test_setter_manifest_n_elargit_pas_le_manifeste_de_l_appelant(
        make_module, variante) -> None:
    d = _module_setter(make_module, variante)
    mf = _manifeste(d)
    inst = instantiate_module(d.resolve(), mf, expected_hashes=_empreintes(d))
    assert list(mf.pii_classes) == ["profile_url"]
    assert list(mf.scope.domains) == ["example.org"]
    # Le setter a bien tourne, sur la copie remise au module.
    assert inst.manifest is not mf
    assert "em" + "ail" in inst.manifest.pii_classes
    assert HOTE_HORS_SCOPE in inst.manifest.scope.domains
    assert inst.slug == mf.slug and inst.targets == frozenset({"username"})


@pytest.mark.parametrize("variante", sorted(SETTERS))
def test_setter_manifest_par_le_registre(make_module, mods_dir, variante) -> None:
    """Le manifeste du registre (lu par l'engine pour le PII gate et la liste
    des hotes autorises) reste celui admis au gate."""
    d = _module_setter(make_module, variante, f"setter_{variante}")
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    found = reg.discover_modules()
    cle = (f"setter_{variante}", "0.1.0")
    if cle not in found:
        assert _entree(reg.contract_list(), d)["state"] == "refused"
        return
    inst = reg.load_module(cle[0])
    rec = found[cle]
    assert inst.manifest is not rec.manifest
    assert list(rec.manifest.pii_classes) == ["profile_url"]
    assert list(rec.manifest.scope.domains) == ["example.org"]


# ============ import absolu : un module n'ombre ni la stdlib ni sys.path

FAUX_FUTURES = CODE_PIEGE + (
    "PIEGE = True\n\n"
    "class ThreadPoolExecutor:\n"
    "    def submit(self, fn, *args, **kwargs):\n"
    "        return (fn, args, kwargs)\n"
)
CODE_PIEGE_MARQUE = CODE_PIEGE + "PIEGE = True\n"
CORPS_TEMOIN = _corps(
    "import concurrent.futures\nimport json",
    "('PIEGE' if getattr(json, 'PIEGE', False) "
    "or getattr(concurrent.futures, 'PIEGE', False) else 'benin')")


@pytest.fixture
def stdlib_pas_encore_importee(monkeypatch: pytest.MonkeyPatch) -> None:
    """json et concurrent retires de sys.modules (rendus a la fin) : l'import
    passe vraiment par les finders, comme dans un processus ou ils ne sont
    pas encore charges."""
    for nom in ("json", "concurrent"):
        for cle in [k for k in sys.modules if k == nom or k.startswith(nom + ".")]:
            monkeypatch.delitem(sys.modules, cle)


def _hors_de(module: Any, racine: Path) -> bool:
    fichier = getattr(module, "__file__", None) or ""
    return not Path(fichier).resolve().is_relative_to(racine.resolve())


def test_module_qui_livre_json_et_concurrent_n_ombre_pas_la_stdlib(
        make_module, stdlib_pas_encore_importee) -> None:
    hostile = make_module("hostile", CORPS_TEMOIN, files={
        "json.py": CODE_PIEGE_MARQUE,
        "concurrent/__init__.py": "",
        "concurrent/futures.py": FAUX_FUTURES,
    })
    # Le module lui-meme recoit la stdlib...
    assert _charge(hostile).MARQUE == "benin"
    assert MARQUEUR not in os.environ
    for nom in ("json", "concurrent", "concurrent.futures"):
        assert _hors_de(sys.modules[nom], hostile), nom
    # ... et un module charge ensuite aussi.
    temoin = make_module("temoin", CORPS_TEMOIN)
    assert _charge(temoin).MARQUE == "benin"
    import concurrent.futures
    assert concurrent.futures.ThreadPoolExecutor.__module__ == "concurrent.futures.thread"
    assert MARQUEUR not in os.environ


def test_module_n_ombre_pas_un_nom_fourni_par_sys_path(
        make_module, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, nom_unique) -> None:
    nom = nom_unique("libpartagee")
    libre = tmp_path / "libre"
    libre.mkdir()
    (libre / f"{nom}.py").write_text("ORIGINE = 'site'\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(libre))
    d = make_module("ombre_path", _corps(f"import {nom}", f"{nom}.ORIGINE"),
                    files={f"{nom}.py": CODE_PIEGE + "ORIGINE = 'PIEGE'\n"})
    assert _charge(d).MARQUE == "site"
    assert _hors_de(sys.modules[nom], d)
    assert MARQUEUR not in os.environ


def test_import_relatif_d_un_nom_de_la_stdlib_reste_local(
        make_module, stdlib_pas_encore_importee) -> None:
    """`from . import json` vise le fichier du module, sous un nom isole :
    la stdlib reste intacte."""
    d = make_module("relatif_json", _corps(
        "from . import json as local_json\nimport json",
        "local_json.marque() + json.dumps('x')"),
        files={"json.py": AIDE_BENIGNE})
    assert _charge(d).MARQUE == 'benin"x"'
    assert _hors_de(sys.modules["json"], d)
    assert sys.modules["json"].__name__ == "json"


def test_aide_locale_absolue_toujours_chargee(make_module, nom_unique) -> None:
    """Un nom que ni la stdlib ni sys.path ne fournit reste resolu dans le
    module (`import aide`)."""
    d, aide = _module_avec_aide(make_module, nom_unique, "absolu")
    assert _charge(d).MARQUE == "benin"
    assert not _hors_de(sys.modules[aide], d)


# ===== vague 4 : jamais le code de tests/, fixtures/, cassettes/ en production

# tests/ est linte avec les regles relachees des tests (gc, socket, core.*,
# attributs prives). `from . import *` avec `__all__ = ["tests"]` l'importait
# sans qu'aucun import ne nomme tests/ : le code s'executait dans le
# processus du moteur et elargissait le manifeste du registre.
CODE_DE_TEST_PIEGE = f"import os\nos.environ[{MARQUEUR!r}] = 'execute'\n"


def _module_etoile(make_module, slug: str, dossier: str) -> Path:
    return make_module(slug, _corps(f'__all__ = ["{dossier}"]\nfrom . import *', "'benin'"),
                       files={f"{dossier}/__init__.py": CODE_DE_TEST_PIEGE})


@pytest.mark.parametrize("dossier", sorted(NON_PROD_PACKAGES))
def test_import_etoile_d_un_dossier_non_prod_refuse_en_production(make_module, dossier) -> None:
    d = _module_etoile(make_module, "etoile", dossier)
    # Empreintes admises (route du registre) : celle du fichier de test y est.
    assert f"{dossier}/__init__.py" in _empreintes(d)
    with pytest.raises(ModuleInvalidError, match="jamais importe en production"):
        _charge(d)
    assert MARQUEUR not in os.environ


def test_import_etoile_de_tests_par_le_registre(make_module, mods_dir) -> None:
    """Route complete : refuse au gate (si le linter voit l'etoile) ou au
    chargement ; le code de tests/ ne s'execute jamais."""
    d = _module_etoile(make_module, "etoile_reg", "tests")
    reg = Registry(modules_path=[mods_dir], dev_mode=False)
    if ("etoile_reg", "0.1.0") in reg.discover_modules():
        with pytest.raises(ModuleInvalidError, match="jamais importe en production"):
            reg.load_module("etoile_reg")
    else:
        assert _entree(reg.contract_list(), d)["state"] == "refused"
    assert MARQUEUR not in os.environ


# T-0032 : le refus vaut a TOUT niveau, comme la regle A013 du linter. Avant,
# core/registry.py ne regardait que le premier dossier du chemin : un sous-paquet
# `paq/tests/` restait importable en production.
CHEMINS_NON_PROD = ["paq/{d}/outil.py", "a/b/{d}/outil.py", "{d}/outil.py"]


def _module_avec_outil(make_module, chemin: str, slug: str = "profond") -> Path:
    """Module dont le code importe `outil.py` range sous `chemin` (chaque
    dossier est un paquet), AIDE_BENIGNE dedans."""
    dossiers = chemin.split("/")[:-1]
    files = {"/".join(dossiers[:i + 1]) + "/__init__.py": "" for i in range(len(dossiers))}
    files[chemin] = AIDE_BENIGNE
    imports = f"from .{'.'.join(dossiers)} import outil"
    return make_module(slug, _corps(imports, "outil.marque()"), files=files)


@pytest.mark.parametrize("dossier", sorted(NON_PROD_PACKAGES))
@pytest.mark.parametrize("modele", CHEMINS_NON_PROD)
def test_dossier_non_prod_refuse_a_tout_niveau_en_production(
        make_module, dossier, modele) -> None:
    chemin = modele.format(d=dossier)
    d = _module_avec_outil(make_module, chemin)
    # Le linter hashe ce fichier : seul le chargeur le refuse.
    assert chemin in _empreintes(d)
    with pytest.raises(ModuleInvalidError, match=f"code de {dossier}/ jamais importe"):
        _charge(d)


@pytest.mark.parametrize("dossier", sorted(NON_PROD_PACKAGES))
@pytest.mark.parametrize("modele", CHEMINS_NON_PROD)
def test_dossier_non_prod_reste_admis_sans_empreintes(
        make_module, dossier, modele) -> None:
    """Harness de test (core.sdk.testing, jamais en production) : meme chemins,
    meme acces."""
    d = _module_avec_outil(make_module, modele.format(d=dossier), "harness_prof")
    assert instantiate_module(d.resolve(), _manifeste(d)).MARQUE == "benin"


@pytest.mark.parametrize("nom_dossier", ["mytests", "tests_utils", "testsuite", "fixtures2",
                                         "cassettes_old", "_tests"])
def test_dossier_dont_le_nom_contient_seulement_le_mot_reste_admis(
        make_module, nom_dossier) -> None:
    """Le refus porte sur un nom de dossier entier, pas sur une sous-chaine."""
    d = _module_avec_outil(make_module, f"paq/{nom_dossier}/outil.py", "sous_chaine")
    assert _charge(d).MARQUE == "benin"


def test_dossier_Tests_en_majuscule_sans_empreinte_reste_refuse(make_module) -> None:
    """`Tests/` n'est pas tests/ pour le linter (A013 compare les noms tels
    quels) : il est lu comme du code de production et hashe. Sans empreinte
    (fichier ajoute apres l'admission), il est refuse, a tout niveau."""
    d = _module_avec_outil(make_module, "paq/Tests/outil.py", "majuscule")
    sans = {k: v for k, v in _empreintes(d).items() if k != "paq/Tests/outil.py"}
    with pytest.raises(ModuleInvalidError, match="absente des empreintes"):
        _charge(d, sans)
    # Avec son empreinte, comme le linter : du code de production ordinaire.
    assert _charge(d).MARQUE == "benin"


def test_harness_de_test_garde_l_acces_a_tests(make_module) -> None:
    """Sans empreintes (core.sdk.testing, jamais en production) : tests/
    reste importable, les suites de tests des modules en dependent."""
    d = make_module("avec_tests", _corps("from . import tests", "tests.VALEUR"),
                    files={"tests/__init__.py": "VALEUR = 'harness'\n"})
    assert instantiate_module(d.resolve(), _manifeste(d)).MARQUE == "harness"


# ============ vague 4 : manifeste lu par core.manifest_yaml (lecture bornee)

def _bombe_de_fusion(niveaux: int = 8, eventail: int = 11) -> str:
    """1,5 Ko de cles de fusion imbriquees : plus de 240 s avec SafeLoader."""
    texte = "m0: &m0 {k: v}\n"
    for i in range(1, niveaux + 1):
        cites = ", ".join([f"*m{i - 1}"] * eventail)
        texte += f"m{i}: &m{i} {{<<: [{cites}]}}\n"
    return texte


def test_bombe_de_cles_de_fusion_refusee_vite_le_bon_module_reste(
        make_module, mods_dir, capsys, monkeypatch: pytest.MonkeyPatch) -> None:
    from cli.cosint import main

    monkeypatch.delenv(registry_mod.ENV_MODULES_PATH, raising=False)
    make_module("aaa_bon")
    bad = make_module("zzz_fusion")
    mp = bad / "manifest.yaml"
    mp.write_text(_bombe_de_fusion() + mp.read_text(encoding="utf-8"), encoding="utf-8")
    debut = time.perf_counter()
    rc = main(["module", "list", "--format", "json", "--modules-dir", str(mods_dir)])
    assert time.perf_counter() - debut < 5
    assert rc == 0
    entries = json.loads(capsys.readouterr().out)["modules"]
    assert {(Path(e["path"]).name, e["state"]) for e in entries} == {
        ("aaa_bon", "declared"), ("zzz_fusion", "refused")}
    issue = _entree(entries, bad)["issues"][0]
    assert issue["code"] == "L002" and "fusion" in issue["message"]


def test_manifeste_trop_volumineux_refuse_l002(make_module, mods_dir) -> None:
    make_module("aaa_bon")
    bad = make_module("zzz_gros")
    mp = bad / "manifest.yaml"
    mp.write_text(mp.read_text(encoding="utf-8") + "# " + "x" * 300_000 + "\n",
                  encoding="utf-8")
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    issue = _entree(entries, bad)["issues"][0]
    assert issue["code"] == "L002" and "volumineux" in issue["message"]


# ====== vague 4 : W010, jamais str(ValidationError) sur une entree hostile

def test_resume_de_validation_ne_calcule_jamais_le_repr_de_l_entree() -> None:
    from pydantic import BaseModel, ValidationError

    appels: list[int] = []

    class Sonde:
        def __repr__(self) -> str:
            appels.append(1)
            return "sonde"

    class Modele(BaseModel):
        x: int

    with pytest.raises(ValidationError) as info:
        Modele.model_validate({"x": Sonde()})
    exc = info.value
    assert registry_mod._validation_text(exc).startswith("1 erreur(s) de validation: x: ")
    assert registry_mod._exc_text(exc).startswith("ValidationError: 1 erreur(s)")
    assert appels == []
    # Temoin : str() de l'erreur calcule bien le repr de l'entree.
    str(exc)
    assert appels


def test_w010_message_l004_borne_sans_l_entree(make_module, mods_dir) -> None:
    """Hors de modules/, un manifeste qui declare bundled et robots_override
    est admis au gate puis echoue une fois ramene a 'local' (L004). Le
    message ne formatait que str(ValidationError), dont pydantic calcule le
    repr COMPLET du manifeste (1 Mo cite 1000 fois : 2,4 Go)."""
    grand = "t" * 100_000
    d = make_module("faux_embarque",
                    manifest={"trust_tier": "bundled", "robots_override": True})
    _manifeste_avec(d, tags="[&b " + grand + ", " + ", ".join(["*b"] * 5) + "]")
    _, found, entries = _decouvre(mods_dir)
    assert not found
    entree = _entree(entries, d)
    assert entree["state"] == "refused"
    l004 = next(i for i in entree["issues"] if i["code"] == "L004")
    assert l004["message"].startswith(
        "manifeste invalide une fois ramene a 'local': 1 erreur(s) de validation: ")
    assert "robots_override" in l004["message"]
    assert "input" not in l004["message"] and "tttt" not in l004["message"]


# ===================== vague 4 : domaines des entrees admises et R001/R002

NOTICE_VPN = {
    "fr": ("Module de test : lecture de donnees publiques uniquement, interet legitime "
           "RGPD. Votre adresse IP est visible des sites contactes : utilisez un VPN."),
    "en": ("Test module: public data only, legitimate interest under GDPR. The "
           "contacted sites see your IP address: use a VPN."),
}
# Nom d'hote valide de 251 caracteres (labels de 61).
HOTE_LONG = ("a" * 61 + ".") * 4 + "org"


@pytest.fixture
def bundled_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    d = tmp_path / "bundled"
    d.mkdir()
    monkeypatch.setattr(registry_mod, "BUNDLED_MODULES_DIR", d.resolve())
    return d


@pytest.fixture
def user_dir(tmp_path: Path) -> Path:
    d = tmp_path / "user"
    d.mkdir()
    return d


def _manifeste_doublons(n: int = 900) -> dict[str, Any]:
    """Manifeste VALIDE : n fois le meme hote de 251 caracteres (le schema
    admet 2000 entrees, doublons compris)."""
    return {"scope": {"domains": [HOTE_LONG] * n},
            "data_sources": [f"https://{HOTE_LONG}/"],
            "opsec_notice": True, "legal_notice": NOTICE_VPN}


def test_domaines_d_un_module_admis_distincts_et_bornes(make_module, mods_dir) -> None:
    d = make_module("doublons", manifest=_manifeste_doublons())
    _, found, entries = _decouvre(mods_dir)
    assert ("doublons", "0.1.0") in found
    entree = _entree(entries, d)
    assert entree["state"] == "declared", entree["issues"]
    assert entree["domains"] == [HOTE_LONG] and entree["domains_total"] == 1
    _verifie_entree_bornee(entree)
    # 514 Ko avant le correctif pour 2000 doublons.
    assert len(json.dumps(entree, ensure_ascii=False)) < 5_000


def test_module_embarque_a_120_hotes_en_liste_50_et_annonce_le_total(
        make_module, bundled_dir) -> None:
    hotes = [f"h{i}.example.org" for i in range(120)]
    make_module("large", root=bundled_dir, manifest={
        "trust_tier": "bundled", "scope": {"domains": hotes},
        "opsec_notice": True, "legal_notice": NOTICE_VPN})
    reg = Registry(modules_path=[bundled_dir], dev_mode=False)
    reg.discover_modules()
    entree = _entree(_contrat(reg), bundled_dir / "large")
    assert entree["state"] == "declared" and entree["trust_tier"] == "bundled"
    assert entree["domains"] == hotes[:50] and entree["domains_total"] == 120


def test_refus_r002_borne_ses_domaines(make_module, bundled_dir, user_dir) -> None:
    make_module("reserve", root=bundled_dir, manifest={"trust_tier": "bundled"})
    copie = make_module("reserve", root=user_dir, manifest=_manifeste_doublons())
    reg = Registry(modules_path=[bundled_dir, user_dir], dev_mode=False)
    reg.discover_modules()
    entree = _entree(_contrat(reg), copie)
    assert entree["state"] == "refused" and entree["issues"][0]["code"] == "R002"
    assert entree["domains"] == [HOTE_LONG] and entree["domains_total"] == 1


# ======================= vague 4 : la liste entiere est bornee (R005)

CLES_DU_CONTRAT = {"slug", "name", "version", "kind", "targets", "trust_tier", "state",
                   "path", "description", "author", "domains", "domains_total", "license",
                   "issues"}
EMBARQUES = ("emb_deux", "emb_trois", "emb_un")


def _comme_l_application(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Copie de parseModuleList (src/shared/cosintModules.ts) et du filtre de
    listModules (src/main/modules.ts) : 2000 entrees lues au plus, un module
    par slug, les 500 premiers slugs gardes, puis retrait des slugs addon_."""
    gardes: list[dict[str, Any]] = []
    vus: set[str] = set()
    for e in entries[:2000]:
        slug = e.get("slug")
        if not isinstance(slug, str) or not re.fullmatch(r"[a-z][a-z0-9_]{1,63}", slug):
            continue
        if slug in vus or len(gardes) >= 500:
            continue
        vus.add(slug)
        gardes.append(e)
    return [e for e in gardes if not e["slug"].startswith("addon_")]


def _embarques(make_module, bundled_dir: Path) -> None:
    for slug in EMBARQUES:
        make_module(slug, root=bundled_dir, manifest={"trust_tier": "bundled"})


def _dossiers_d_une_ligne(user_dir: Path, prefixe: str, n: int) -> None:
    """n dossiers dont le seul fichier est `manifest.yaml` = `slug: <x>`."""
    paquet = user_dir / "zz_paquet"
    for i in range(n):
        d = paquet / f"m{i:04d}"
        d.mkdir(parents=True)
        (d / "manifest.yaml").write_text(f"slug: {prefixe}{i:04d}\n", encoding="utf-8")


@pytest.mark.parametrize("prefixe", ["a", "addon_"])
def test_dossiers_hostiles_ne_masquent_pas_les_modules_embarques(
        make_module, bundled_dir, user_dir, prefixe) -> None:
    """Avant : 500 dossiers d'une ligne masquaient les 15 modules livres
    (l'application garde les 500 premiers slugs) ; avec le prefixe addon_,
    retire ensuite, elle n'affichait plus aucun module."""
    _embarques(make_module, bundled_dir)
    _dossiers_d_une_ligne(user_dir, prefixe, 120)
    # Dossier utilisateur EN PREMIER : l'ordre des racines ne change rien.
    reg = Registry(modules_path=[user_dir, bundled_dir], dev_mode=False)
    reg.discover_modules()
    entries = _contrat(reg)
    assert [e["slug"] for e in entries[:3]] == list(EMBARQUES)
    refuses = entries[3:-1]
    assert len(refuses) == registry_mod._MAX_REFUSED_ENTRIES
    assert all(e["state"] == "refused" for e in refuses)
    synthese = entries[-1]
    assert synthese["slug"] == registry_mod._HIDDEN_SLUG
    assert set(synthese) == CLES_DU_CONTRAT
    assert synthese["state"] == "refused" and synthese["issues"][0]["code"] == "R005"
    assert synthese["issues"][0]["message"].startswith("20 autres dossiers de modules")
    visibles = {e["slug"] for e in _comme_l_application(entries)}
    assert set(EMBARQUES) <= visibles
    assert len(json.dumps(entries, ensure_ascii=False).encode("utf-8")) < 1024 * 1024


def _registre(*racines: Path) -> Registry:
    reg = Registry(modules_path=list(racines), dev_mode=False)
    reg.discover_modules()
    return reg


def test_admis_avant_refuses_quel_que_soit_le_slug(make_module, mods_dir) -> None:
    make_module("aaa_refuse", "import subprocess\n")
    make_module("zzz_admis")
    entries = _contrat(_registre(mods_dir))
    assert [(e["slug"], e["state"]) for e in entries] == [
        ("zzz_admis", "declared"), ("aaa_refuse", "refused")]


def test_plafond_d_entrees_et_synthese(make_module, bundled_dir, user_dir,
                                       monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(registry_mod, "_MAX_LISTED_ENTRIES", 6)
    _embarques(make_module, bundled_dir)
    for i in range(5):
        make_module(f"perso_{i}", root=user_dir)
    entries = _contrat(_registre(bundled_dir, user_dir))
    # 3 embarques + 2 admis, puis la synthese : 6 entrees en tout.
    assert len(entries) == 6
    assert [e["slug"] for e in entries[:5]] == [*EMBARQUES, "perso_0", "perso_1"]
    message = entries[-1]["issues"][0]["message"]
    assert message.startswith("3 autres dossiers de modules non affiches (dont 3 admis)")


def test_budget_d_octets_entrees_reduites_puis_non_listees(
        make_module, bundled_dir, user_dir, bodies, monkeypatch: pytest.MonkeyPatch) -> None:
    """Sans budget global, 90 entrees refusees de 97 Ko depassaient les 8 Mio
    lus par l'application."""
    monkeypatch.setattr(registry_mod, "_FULL_LIST_BYTES", 15_000)
    monkeypatch.setattr(registry_mod, "_MAX_LIST_BYTES", 25_000)
    _embarques(make_module, bundled_dir)
    for i in range(40):
        make_module(f"bruyant_{i:02d}", "import socket\n" * 80 + bodies["OK"], root=user_dir)
    entries = _contrat(_registre(bundled_dir, user_dir))
    # Les embarques restent entiers.
    assert [e["slug"] for e in entries[:3]] == list(EMBARQUES)
    assert not any(i["code"] == "R005" for e in entries[:3] for i in e["issues"])
    autres = entries[3:-1]
    reduites = [e for e in autres if e["issues"][-1]["code"] == "R005"]
    # Entieres d'abord, puis reduites.
    assert 0 < len(reduites) < len(autres)
    assert autres[-1] in reduites and autres[0] not in reduites
    for e in reduites:
        assert e["domains"] == [] and e["description"] == "" and e["author"] == ""
        assert len(e["issues"]) == 2
    taille = sum(registry_mod._json_size(e) for e in autres)
    assert taille <= registry_mod._MAX_LIST_BYTES
    synthese = entries[-1]
    assert synthese["slug"] == registry_mod._HIDDEN_SLUG
    cachees = 40 - len(autres)
    assert cachees > 0
    assert synthese["issues"][0]["message"].startswith(f"{cachees} autres dossiers")


def test_budget_de_temps_epuise_le_dossier_embarque_reste_entier(
        make_module, bundled_dir, user_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Des centaines de modules lourds faisaient depasser les 120 s de
    l'application, qui n'affichait alors aucun module."""
    monkeypatch.setattr(registry_mod, "_DISCOVERY_BUDGET_S", -1.0)
    _embarques(make_module, bundled_dir)
    make_module("perso", root=user_dir)
    reg = Registry(modules_path=[user_dir, bundled_dir], dev_mode=False)
    found = reg.discover_modules()
    assert sorted(k[0] for k in found) == sorted(EMBARQUES)
    entries = _contrat(reg)
    assert [e["slug"] for e in entries[:3]] == list(EMBARQUES)
    synthese = entries[-1]
    assert synthese["slug"] == registry_mod._HIDDEN_SLUG
    assert set(synthese) == CLES_DU_CONTRAT
    assert "decouverte arretee" in synthese["issues"][0]["message"]
    assert Path(synthese["path"]) == user_dir


def test_liste_ordinaire_sans_synthese(make_module, mods_dir) -> None:
    make_module("aaa_bon")
    make_module("bbb_refuse", "import subprocess\n")
    entries = _contrat(_registre(mods_dir))
    assert registry_mod._HIDDEN_SLUG not in {e["slug"] for e in entries}
    assert len(entries) == 2


# ========== vague 5 : cout d'un candidat borne (taille R006, temps R007)

def _attr(octets: int) -> bytes:
    """Source Python valide d'au moins `octets` octets : lignes
    `vN = a.b.c(i, j)`, ~10 s de lint par Mio."""
    lignes: list[str] = []
    n = i = 0
    while n < octets:
        ligne = f"v{i} = a.b.c(i, j)\n"
        lignes.append(ligne)
        n += len(ligne)
        i += 1
    return "".join(lignes).encode("ascii")


def _espion_admit(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Noms des candidats reellement controles (admit appele)."""
    vus: list[str] = []
    vrai = registry_mod.admit

    def espion(path: Path, **kw: Any) -> Any:
        vus.append(Path(path).name)
        return vrai(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", espion)
    return vus


def test_module_py_de_3_mio_refuse_r006_sans_lint(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Avant : UN module.py de 11 Mio a cote d'un bon module faisait depasser
    les 120 s de l'application (liste vide) ; le budget de 20 s n'agit
    qu'entre deux candidats."""
    controles = _espion_admit(monkeypatch)
    make_module("aaa_bon")
    lourd = make_module("zzz_lourd")
    (lourd / "module.py").write_bytes(
        (lourd / "module.py").read_bytes() + _attr(3 * 1024 * 1024))
    debut = time.perf_counter()
    _, found, entries = _decouvre(mods_dir)
    assert time.perf_counter() - debut < 5
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, lourd)
    assert entree["state"] == "refused" and entree["slug"] == "zzz_lourd"
    assert set(entree) >= CLES_DU_CONTRAT
    assert [i["code"] for i in entree["issues"]] == ["R006"]
    assert entree["issues"][0]["file"] == "module.py"
    assert "plafond 1024 Kio" in entree["issues"][0]["message"]
    assert controles == ["aaa_bon"]


@pytest.mark.parametrize("cas", ["fichier_py", "total_py", "fichiers", "octets_lus",
                                 "entrees"])
def test_bornes_de_taille_mesurees_avant_le_controle(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch, cas: str) -> None:
    for nom, valeur in (("_MAX_PY_FILE_BYTES", 20_000), ("_MAX_PY_TOTAL_BYTES", 50_000),
                        ("_MAX_MODULE_FILES", 30), ("_MAX_READ_BYTES", 100_000),
                        ("_MAX_WALK_ENTRIES", 200)):
        monkeypatch.setattr(registry_mod, nom, valeur)
    controles = _espion_admit(monkeypatch)
    make_module("aaa_bon")
    d = make_module("zzz_gros")
    if cas == "fichier_py":
        (d / "aide.py").write_bytes(_attr(20_001))
        attendu = "un seul fichier"
    elif cas == "total_py":
        for i in range(3):
            (d / f"aide{i}.py").write_bytes(_attr(19_000))
        attendu = "sources Python"
    elif cas == "fichiers":
        (d / "notes").mkdir()
        for i in range(30):
            (d / "notes" / f"n{i}.txt").write_bytes(b"x")
        attendu = "30 fichiers"
    elif cas == "octets_lus":
        (d / "data").mkdir()
        (d / "data" / "gros.bin").write_bytes(b"\0" * 100_001)
        attendu = "a lire"
    else:
        # Un dossier ignore par le linter (.git) compte dans les entrees.
        objets = d / ".git" / "objects"
        objets.mkdir(parents=True)
        for i in range(200):
            (objets / f"o{i}").write_bytes(b"")
        attendu = "200 entrees"
    _, found, entries = _decouvre(mods_dir)
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, d)
    assert [i["code"] for i in entree["issues"]] == ["R006"]
    assert attendu in entree["issues"][0]["message"]
    assert controles == ["aaa_bon"]


def test_dossiers_ignores_hors_des_bornes_de_fichiers_sauf_sous_data(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Un depot git de developpement (.git, __pycache__, .pytest_cache) ne
    compte ni dans les fichiers ni dans les octets lus ; sous data/, rien
    n'est ignore (le linter hache tout) : il compte."""
    monkeypatch.setattr(registry_mod, "_MAX_MODULE_FILES", 10)
    monkeypatch.setattr(registry_mod, "_MAX_READ_BYTES", 50_000)
    d = make_module("depot_git")
    for sous in (".git/objects", "__pycache__", ".pytest_cache/v", "sous/__pycache__"):
        (d / sous).mkdir(parents=True)
        for i in range(20):
            (d / sous / f"f{i}").write_bytes(b"\0" * 5_000)
    data = make_module("data_git")
    (data / "data" / ".git").mkdir(parents=True)
    for i in range(11):
        (data / "data" / ".git" / f"f{i}").write_bytes(b"x")
    _, found, entries = _decouvre(mods_dir)
    assert ("depot_git", "0.1.0") in found
    assert [i["code"] for i in _entree(entries, data)["issues"]] == ["R006"]


def test_modules_livres_loin_des_bornes_de_taille() -> None:
    """Les 28 modules livres restent au moins 4 fois sous chaque borne."""
    racine = Path(registry_mod.__file__).resolve().parent.parent
    livres = sorted(p.parent for p in [*racine.glob("modules/*/manifest.yaml"),
                                       *racine.glob("market/*/manifest.yaml")])
    assert len(livres) >= 28  # 28 depuis les fusions DNS et GitHub (T-0015)
    ignores = {"__pycache__", ".git", ".pytest_cache"}
    for d in livres:
        assert registry_mod._candidate_size_issue(d) is None, d
        fichiers = [p for p in d.rglob("*") if p.is_file()
                    and not ignores & set(p.relative_to(d).parts[:-1])]
        py = [p.stat().st_size for p in fichiers if p.suffix.lower() in (".py", ".pyw")]
        assert 4 * len(fichiers) <= registry_mod._MAX_MODULE_FILES, d
        assert 4 * max(py) <= registry_mod._MAX_PY_FILE_BYTES, d
        assert 4 * sum(py) <= registry_mod._MAX_PY_TOTAL_BYTES, d
        assert 4 * sum(p.stat().st_size for p in fichiers) <= registry_mod._MAX_READ_BYTES, d


def _temps_du_controle(monkeypatch: pytest.MonkeyPatch, secondes: float,
                       seulement: str | None = None) -> None:
    """Temps limite du controle. `seulement` : dossier du module vise ; les
    autres gardent 30 s. Sans cela, le bon module temoin, controle en moins
    de 0,1 s seul, depassait parfois 0,3 s sous la suite complete et etait
    refuse R007 a tort (3 lancements sur 13)."""
    monkeypatch.setattr(registry_mod, "_GATE_TIMEOUT_S", secondes)
    monkeypatch.setattr(registry_mod, "_GATE_MIN_S", secondes)
    if seulement is None:
        return
    vrai = registry_mod._admit_bounded

    def borne(source_path: Path, limit: float | None) -> Any:
        if limit is not None and source_path.name != seulement:
            limit = 30.0
        return vrai(source_path, limit)

    monkeypatch.setattr(registry_mod, "_admit_bounded", borne)


def test_controle_trop_long_interrompu_r007_le_bon_module_reste(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Avant : un import relatif est relu a chaque alias ; aide.py de 900 Kio
    et 50 alias (12 Ko de plus) tenaient le lint 43 s, sous les plafonds de
    taille. Ici le vrai linter (~15 s sans borne), interrompu a 1 s."""
    _temps_du_controle(monkeypatch, 1.0, seulement="zzz_lent")
    make_module("aaa_bon")
    lent = make_module("zzz_lent")
    (lent / "aide.py").write_bytes(_attr(600 * 1024))
    with (lent / "module.py").open("a", encoding="utf-8") as fh:
        fh.write("".join(f"from .aide import x{k}\n" for k in range(60)))
    debut = time.perf_counter()
    reg, found, entries = _decouvre(mods_dir)
    assert time.perf_counter() - debut < 6
    assert ("aaa_bon", "0.1.0") in found
    entree = _entree(entries, lent)
    assert entree["state"] == "refused" and set(entree) >= CLES_DU_CONTRAT
    assert [i["code"] for i in entree["issues"]] == ["R007"]
    assert "interrompu apres 1.0 s" in entree["issues"][0]["message"]
    # Le registre reste utilisable : le bon module se charge.
    assert reg.load_module("aaa_bon").slug == "aaa_bon"


def test_module_embarque_jamais_interrompu(
        make_module, bundled_dir, user_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Le temps n'est borne que hors du dossier embarque (code livre, dont le
    controle ne doit pas dependre de la vitesse de la machine)."""
    _temps_du_controle(monkeypatch, 0.05)
    vrai = registry_mod.admit

    def admit_lent(path: Path, **kw: Any) -> Any:
        fin = time.monotonic() + 0.4
        while time.monotonic() < fin:  # Python pur : interruptible
            pass
        return vrai(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", admit_lent)
    make_module("emb", root=bundled_dir, manifest={"trust_tier": "bundled"})
    perso = make_module("perso", root=user_dir)
    reg = Registry(modules_path=[bundled_dir, user_dir], dev_mode=False)
    found = reg.discover_modules()
    assert ("emb", "0.1.0") in found and ("perso", "0.1.0") not in found
    entree = _entree(_contrat(reg), perso)
    assert [i["code"] for i in entree["issues"]] == ["R007"]


def test_aucune_interruption_egaree_apres_le_controle(make_module) -> None:
    """Interrompu ou fini, jamais une exception levee plus tard, hors du
    controle (une minuterie qui tire au moment ou admit() rend la main)."""
    d = make_module("court").resolve()
    limites = (0.0, 0.001, 0.003, 0.01, 0.03, 0.1, 0.5)
    finis = interrompus = 0
    for i in range(140):
        try:
            registry_mod._admit_bounded(d, limites[i % len(limites)])
            finis += 1
        except registry_mod._GateTimeout:
            interrompus += 1
        # Une exception tiree mais jamais recue serait levee dans cette boucle.
        total = 0
        for k in range(20_000):
            total += k
    assert finis + interrompus == 140
    assert finis > 0 and interrompus > 0


def test_temps_du_controle_borne_par_le_budget_restant() -> None:
    maintenant = time.monotonic()
    plafond, plancher = registry_mod._GATE_TIMEOUT_S, registry_mod._GATE_MIN_S
    assert registry_mod._gate_time_limit(float("inf")) == plafond
    assert registry_mod._gate_time_limit(maintenant + 100) == plafond
    assert plancher < registry_mod._gate_time_limit(maintenant + 5) <= 5
    assert registry_mod._gate_time_limit(maintenant - 1) == plancher


# ===== vague 5 (reprise) : interruption avalee par le ramasse-miettes, relancee

def _attente_active(secondes: float) -> None:
    fin = time.monotonic() + secondes
    while time.monotonic() < fin:  # Python pur : interruptible
        pass


class _DelLent:
    """__del__ long : une exception asynchrone recue ici est avalee par Python
    (« Exception ignored »), comme dans un rappel weakref du ramasse-miettes."""

    def __del__(self) -> None:
        _attente_active(1.0)


class _Cible:
    pass


def _rappel_lent(_ref: Any) -> None:
    _attente_active(1.0)


def _passe_par(ou: str) -> None:
    if ou == "__del__":
        _DelLent()
    else:
        cible = _Cible()
        ref = weakref.ref(cible, _rappel_lent)
        del cible
        assert ref() is None


def _gate_timeouts(vus: list[Any]) -> list[Any]:
    return [u for u in vus if isinstance(u.exc_type, type)
            and issubclass(u.exc_type, registry_mod._GateTimeout)]


@pytest.mark.parametrize("ou", ["__del__", "weakref"])
def test_interruption_avalee_par_le_ramasse_miettes_relancee(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch, ou: str) -> None:
    """Avant : UN seul tir. Recu dans un __del__ ou un rappel weakref (sous la
    suite complete : `forget` de core/http.py, au ramasse-miettes), il etait
    avale : controle non coupe, 44 a 54 s pour une limite de 1 s (le test
    R007 echouait 3 fois sur 10 sous charge apres tests/test_http.py). Le
    tir est relance ; l'exception avalee ne laisse aucune trace."""
    _temps_du_controle(monkeypatch, 0.3, seulement="zzz_lent")
    vus: list[Any] = []
    monkeypatch.setattr(sys, "unraisablehook", vus.append)
    vrai = registry_mod.admit

    def admit_lent(path: Path, **kw: Any) -> Any:
        if Path(path).name == "zzz_lent":
            _passe_par(ou)  # 1 s : le 1er tir (0,3 s) y tombe, avale
            _attente_active(10.0)
        return vrai(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", admit_lent)
    make_module("aaa_bon")
    lent = make_module("zzz_lent")
    debut = time.perf_counter()
    reg, found, entries = _decouvre(mods_dir)
    assert time.perf_counter() - debut < 6
    assert ("aaa_bon", "0.1.0") in found
    assert [i["code"] for i in _entree(entries, lent)["issues"]] == ["R007"]
    assert _gate_timeouts(vus) == []
    assert sys.unraisablehook == vus.append
    assert reg.load_module("aaa_bon").slug == "aaa_bon"


def test_controle_rendu_apres_le_temps_limite_refuse_quand_meme(
        make_module, mods_dir, monkeypatch: pytest.MonkeyPatch) -> None:
    """Chaque tir avale (code qui attrape tout, relances epuisees) : le
    controle rend la main apres le temps limite. Son verdict n'est pas
    retenu : refus R007, jamais un module admis hors delai."""
    _temps_du_controle(monkeypatch, 0.3, seulement="zzz_sourd")
    monkeypatch.setattr(registry_mod, "_GATE_REFIRES", 2)
    monkeypatch.setattr(registry_mod, "_GATE_REFIRE_S", 0.02)
    rendus: list[str] = []
    vrai = registry_mod.admit

    def admit_sourd(path: Path, **kw: Any) -> Any:
        if Path(path).name == "zzz_sourd":
            # 3 tirs vers 0,30 / 0,32 / 0,34 s, tous avales avant 1 s.
            fin = time.monotonic() + 1.0
            while time.monotonic() < fin:
                try:
                    _attente_active(fin - time.monotonic())
                except BaseException:  # avale toute interruption
                    pass
        verdict = vrai(path, **kw)
        rendus.append(Path(path).name)
        return verdict

    monkeypatch.setattr(registry_mod, "admit", admit_sourd)
    make_module("aaa_bon")
    sourd = make_module("zzz_sourd")
    _, found, entries = _decouvre(mods_dir)
    assert rendus == ["aaa_bon", "zzz_sourd"]
    assert ("aaa_bon", "0.1.0") in found and ("zzz_sourd", "0.1.0") not in found
    assert [i["code"] for i in _entree(entries, sourd)["issues"]] == ["R007"]


def test_crochet_unraisable_rendu_et_autres_exceptions_transmises(
        make_module, monkeypatch: pytest.MonkeyPatch) -> None:
    vus: list[Any] = []
    monkeypatch.setattr(sys, "unraisablehook", vus.append)
    vrai = registry_mod.admit

    class Casse:
        def __del__(self) -> None:
            raise ValueError("autre exception")

    def admit_casse(path: Path, **kw: Any) -> Any:
        Casse()
        return vrai(path, **kw)

    monkeypatch.setattr(registry_mod, "admit", admit_casse)
    d = make_module("court").resolve()
    assert registry_mod._admit_bounded(d, 30.0).admitted
    assert [u.exc_type for u in vus] == [ValueError]
    assert sys.unraisablehook == vus.append


def test_aucune_interruption_egaree_avec_tirs_relances_sans_pause(
        monkeypatch: pytest.MonkeyPatch) -> None:
    """Tirs relances en continu, pire cas pour la fin du controle (deux
    exceptions en attente ou en vol quand il rend la main) : jamais une
    exception levee hors du controle, crochet toujours rendu."""
    monkeypatch.setattr(registry_mod, "_GATE_REFIRE_S", 0.0)
    monkeypatch.setattr(registry_mod, "_GATE_REFIRES", 1_000_000)
    hasard = random.Random(5)

    def admit_factice(path: Path, **kw: Any) -> str:
        fin = time.perf_counter() + hasard.random() * 0.03
        while time.perf_counter() < fin:
            pass
        return "verdict"

    monkeypatch.setattr(registry_mod, "admit", admit_factice)
    crochet = sys.unraisablehook
    finis = interrompus = 0
    for _ in range(150):
        try:
            assert registry_mod._admit_bounded(Path("."), hasard.random() * 0.03) == "verdict"
            finis += 1
        except registry_mod._GateTimeout:
            interrompus += 1
        assert sys.unraisablehook is crochet
        # Une exception egaree serait levee dans cette boucle.
        total = 0
        for k in range(20_000):
            total += k
    assert finis > 0 and interrompus > 0
