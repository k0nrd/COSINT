"""Lecture bornee de manifest.yaml (core/manifest_yaml.py, T-0028 vague 4).

yaml.SafeLoader n'execute rien, mais 1,5 Ko de cles de fusion `<<`
imbriquees le faisaient travailler plus de 240 s, et des alias d'une grande
chaine gonflaient sans limite ce qui sort du manifeste. Le chargeur borne
doit donner le MEME objet que SafeLoader pour tout manifeste ordinaire, et
refuser vite, avec un message court, tout le reste. Tout est hors ligne.
"""
from __future__ import annotations

import time
from pathlib import Path

import pytest
import yaml

import core.manifest_yaml as manifest_yaml
from core.manifest_yaml import ManifestYamlError, load_manifest_file, load_manifest_yaml

COSINT_ROOT = Path(__file__).resolve().parent.parent
MANIFESTES_LIVRES = sorted([*COSINT_ROOT.glob("modules/*/manifest.yaml"),
                            *COSINT_ROOT.glob("market/*/manifest.yaml")])
# Une lecture refusee doit l'etre en bien moins d'une seconde.
RAPIDE_S = 1.0


def _safe(text: str) -> object:
    return yaml.load(text, Loader=yaml.SafeLoader)  # noqa: S506 SafeLoader


def _refus(text: str) -> ManifestYamlError:
    debut = time.perf_counter()
    with pytest.raises(ManifestYamlError) as info:
        load_manifest_yaml(text)
    assert time.perf_counter() - debut < RAPIDE_S
    # Message court, qui ne recopie jamais l'entree.
    assert len(str(info.value)) < 200
    return info.value


def _bombe_de_fusion(niveaux: int, eventail: int) -> str:
    texte = "m0: &m0 {k: v}\n"
    for i in range(1, niveaux + 1):
        cites = ", ".join([f"*m{i - 1}"] * eventail)
        texte += f"m{i}: &m{i} {{<<: [{cites}]}}\n"
    return texte


# ================================== manifestes ordinaires : meme objet

def test_tous_les_manifestes_livres_donnent_le_meme_objet_que_safeloader() -> None:
    assert len(MANIFESTES_LIVRES) >= 28  # 28 depuis les fusions DNS et GitHub (T-0015)
    for chemin in MANIFESTES_LIVRES:
        texte = chemin.read_text(encoding="utf-8")
        attendu = _safe(texte)
        assert load_manifest_yaml(texte) == attendu, chemin
        assert load_manifest_file(chemin) == attendu, chemin


@pytest.mark.parametrize("texte", [
    "a: &n texte\nb: *n\n",
    "liste: &l [1, 2]\nautre: *l\n",
    "a: !!binary aGVsbG8=\nb: 2026-01-01\nc: 0x1F\nd: .inf\ne: null\n",
    "a: {b: {c: [1, {d: e}]}}\n",
    "",
    "- a\n- b\n",
    "﻿slug: avec_bom\n",
], ids=["alias_chaine", "alias_liste", "etiquettes_sures", "imbrique", "vide",
        "liste", "bom"])
def test_documents_ordinaires_identiques_a_safeloader(texte: str) -> None:
    assert load_manifest_yaml(texte) == _safe(texte)


def test_fichier_fins_de_ligne_et_bom_comme_read_text(tmp_path: Path) -> None:
    p = tmp_path / "manifest.yaml"
    p.write_bytes(b"\xef\xbb\xbfslug: crlf\r\nname: \"a\r\n  b\"\rversion: 1.0.0\r\n")
    assert load_manifest_file(p) == _safe(p.read_text(encoding="utf-8"))


def test_erreur_de_syntaxe_reste_une_yaml_error_de_pyyaml() -> None:
    with pytest.raises(yaml.YAMLError) as info:
        load_manifest_yaml("slug: [non ferme\n")
    assert not isinstance(info.value, ManifestYamlError)


def test_erreur_attrapee_par_un_except_yaml_error_existant() -> None:
    assert issubclass(ManifestYamlError, yaml.YAMLError)
    assert issubclass(ManifestYamlError, ValueError)


# ===================================================== refus bornes

def test_bombe_de_cles_de_fusion_refusee_vite() -> None:
    """Niveau 8, eventail 11 : 1,5 Ko, plus de 240 s avec SafeLoader."""
    texte = _bombe_de_fusion(8, 11)
    assert len(texte) < 2000
    assert "fusion" in str(_refus(texte))


@pytest.mark.parametrize("texte", [
    "a: &a {x: 1}\nb: {<<: *a, y: 2}\n",
    "a: {!!merge x: 1}\n",
    "a: &a {x: 1}\nb:\n  <<: [*a]\n",
], ids=["fusion_simple", "etiquette_merge", "fusion_liste"])
def test_toute_cle_de_fusion_refusee(texte: str) -> None:
    _refus(texte)


def test_alias_d_alias_refuse_vite() -> None:
    """« Billion laughs » : 10^9 feuilles une fois developpe."""
    texte = "a: &a [x, x, x, x, x, x, x, x, x, x]\n"
    precedent = "a"
    for i in range(8):
        texte += f"b{i}: &b{i} [" + ", ".join([f"*{precedent}"] * 10) + "]\n"
        precedent = f"b{i}"
    assert "noeuds" in str(_refus(texte))


def test_alias_d_une_grande_chaine_refuse() -> None:
    """Une chaine de 200 Ko citee 6 fois depasse le plafond de caracteres."""
    texte = "a: &a " + "x" * 200_000 + "\nb: [" + ", ".join(["*a"] * 6) + "]\n"
    assert "caracteres" in str(_refus(texte))


def test_trop_d_alias_refuse() -> None:
    n = manifest_yaml.MAX_ALIASES + 1
    _refus("a: &a x\nb: [" + ", ".join(["*a"] * n) + "]\n")


@pytest.mark.parametrize("texte", ["a: &a [1, *a]\n", "a: &a {b: *a}\n"],
                         ids=["liste", "dictionnaire"])
def test_alias_recursif_refuse(texte: str) -> None:
    assert "recursif" in str(_refus(texte))


def test_imbrication_profonde_refusee_sans_recursion_error() -> None:
    _refus("[" * 5000 + "]" * 5000 + "\n")


def test_texte_trop_volumineux_refuse_avant_analyse() -> None:
    _refus("a: " + "x" * (manifest_yaml.MAX_MANIFEST_BYTES + 1))
    # La borne compte les octets UTF-8, pas les caracteres.
    texte = "a: " + chr(0x20AC) * (manifest_yaml.MAX_MANIFEST_BYTES // 3 + 10)
    assert len(texte) < manifest_yaml.MAX_MANIFEST_BYTES
    _refus(texte)


def test_fichier_trop_volumineux_jamais_lu_en_entier(tmp_path: Path) -> None:
    p = tmp_path / "manifest.yaml"
    p.write_bytes(b"a: " + b"x" * (8 * 1024 * 1024))
    debut = time.perf_counter()
    with pytest.raises(ManifestYamlError, match="volumineux"):
        load_manifest_file(p)
    assert time.perf_counter() - debut < RAPIDE_S


def test_fichier_non_utf8_refuse(tmp_path: Path) -> None:
    p = tmp_path / "manifest.yaml"
    p.write_bytes(b"slug: \xff\xfe\n")
    with pytest.raises(ManifestYamlError, match="UTF-8"):
        load_manifest_file(p)


def test_entier_decimal_geant_refuse_en_manifest_yaml_error() -> None:
    _refus("a: " + "1" * 5000 + "\n")


# ------------------------------------------------ nombres trop longs (vague 5)

def test_entier_sexagesimal_geant_refuse_vite() -> None:
    """YAML 1.1 : `1:1:...:1` est un entier en base 60, converti en temps
    QUADRATIQUE (~4 s par lecture a 256 Kio). Refuse avant toute conversion."""
    texte = "version: " + "1:" * 100_000 + "1\n"
    assert len(texte) < manifest_yaml.MAX_MANIFEST_BYTES
    debut = time.perf_counter()
    assert "nombre" in str(_refus(texte))
    assert time.perf_counter() - debut < 0.5


@pytest.mark.parametrize("valeur", [
    "0x" + "F" * 5000, "0b" + "1" * 5000, "0" + "7" * 5000, "1_" * 3000 + "1",
    "1" * 300 + ".5", "1:" * 200 + "1.5", "!!int '" + "1:" * 200 + "1'",
    "!!float '" + "1" * 300 + "'",
], ids=["hexadecimal", "binaire", "octal", "souligne", "flottant", "flottant_base60",
        "etiquette_int", "etiquette_float"])
def test_tout_nombre_trop_long_refuse(valeur: str) -> None:
    for texte in (f"a: {valeur}\n", f"? {valeur}\n: v\n", f"a: [{valeur}]\n"):
        assert "nombre" in str(_refus(texte))


def test_nombre_a_la_borne_admis_comme_safeloader() -> None:
    n = manifest_yaml.MAX_NUMBER_CHARS
    for valeur in ("1" * n, "1:" * ((n - 1) // 2) + "1", "0x" + "F" * (n - 2)):
        assert len(valeur) <= n
        texte = f"a: {valeur}\n"
        assert load_manifest_yaml(texte) == _safe(texte)
    # Une chaine (pas un nombre) n'est pas concernee par cette borne.
    texte = "a: '" + "1" * 10_000 + "'\nb: " + "x1" * 10_000 + "\n"
    assert load_manifest_yaml(texte) == _safe(texte)


def test_texte_attendu() -> None:
    with pytest.raises(ManifestYamlError):
        load_manifest_yaml(b"slug: x")  # type: ignore[arg-type]


def test_bornes_relues_a_chaque_appel(monkeypatch: pytest.MonkeyPatch) -> None:
    texte = "a: &a x\nb: [*a, *a]\n"
    assert load_manifest_yaml(texte) == _safe(texte)
    monkeypatch.setattr(manifest_yaml, "MAX_ALIASES", 1)
    _refus(texte)


def test_message_ne_recopie_jamais_l_entree() -> None:
    secret = "valeur_qui_ne_doit_pas_ressortir_" * 3
    for texte in (f"a: &a {{{secret}: 1}}\nb: {{<<: *a}}\n",
                  f"a: &a [{secret}, *a]\n"):
        assert secret not in str(_refus(texte))
