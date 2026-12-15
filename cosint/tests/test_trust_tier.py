"""Trust tier par EMPLACEMENT REEL (revue securite 0.4.0).

`bundled` n'est accorde que si le module vit reellement dans
BUNDLED_MODULES_DIR (chemins resolu ET lexical) ET le declare. Partout
ailleurs, `bundled` est ramene a `local` (W010) et les exemptions reservees a
bundled (robots_override, > 50 domaines) sont re-validees sous le tier effectif.
"""
from __future__ import annotations

import importlib.util
import os
import shutil
from pathlib import Path
from typing import Any, Callable

import pytest
import yaml
from pydantic import ValidationError

import core.registry as registry_mod
from core.linter import lint_module
from core.manifest_schema import ModuleManifest
from core.manifest_schema import TrustTier as SchemaTrustTier
from core.registry import BUNDLED_MODULES_DIR, Registry, TrustTier

COSINT_ROOT = Path(__file__).resolve().parent.parent

# Notice conforme a opsec_notice=true : chaque langue nomme le VPN.
NOTICE_VPN = {
    "fr": ("Module de test : lecture de donnees publiques uniquement, interet legitime "
           "RGPD. Votre adresse IP est visible des sites contactes : utilisez un VPN."),
    "en": ("Test module: public data only, legitimate interest under GDPR. The "
           "contacted sites see your IP address: use a VPN."),
}
# Notice valide par ailleurs, mais qui ne nomme pas le VPN.
NOTICE_MUETTE = ("Test module: public data only, legitimate interest under GDPR, "
                 "respects robots.txt and the site Terms.")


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


def _entries(*roots: Path) -> dict[str, dict]:
    reg = Registry(modules_path=list(roots), dev_mode=False)
    reg.discover_modules()
    return {e["slug"]: e for e in reg.contract_list()}


def _codes(entry: dict) -> set[str]:
    return {i["code"] for i in entry["issues"]}


def _link_dir(link: Path, target: Path) -> None:
    """Lien symbolique de dossier, sinon jonction NTFS ; skip si impossible."""
    try:
        os.symlink(target, link, target_is_directory=True)
        return
    except (OSError, NotImplementedError):
        pass
    if os.name == "nt":
        try:
            import _winapi
            _winapi.CreateJunction(str(target), str(link))
            return
        except (OSError, AttributeError):
            pass
    pytest.skip("creation de lien symbolique / jonction non permise ici")


# ------------------------------------------------------------- accorde

def test_bundled_accorde_dans_le_dossier_embarque(make_module, bundled_dir) -> None:
    make_module("vrai_bundled", manifest={"trust_tier": "bundled"}, root=bundled_dir)
    e = _entries(bundled_dir)["vrai_bundled"]
    assert e["state"] == "declared"
    assert e["trust_tier"] == "bundled"
    assert "W010" not in _codes(e)


def test_bundled_accorde_dans_un_sous_dossier_kind(make_module, bundled_dir) -> None:
    make_module("nested", manifest={"trust_tier": "bundled"}, root=bundled_dir / "social")
    e = _entries(bundled_dir)["nested"]
    assert e["trust_tier"] == "bundled" and e["state"] == "declared"


def test_local_dans_le_dossier_embarque_reste_local(make_module, bundled_dir) -> None:
    make_module("modeste", root=bundled_dir)  # trust_tier par defaut : local
    e = _entries(bundled_dir)["modeste"]
    assert e["trust_tier"] == "local" and e["state"] == "declared"
    assert "W010" not in _codes(e)


def test_robots_override_accepte_pour_bundled_dans_le_dossier(make_module, bundled_dir) -> None:
    make_module("bundled_override", root=bundled_dir, manifest={
        "trust_tier": "bundled", "robots_override": True,
    })
    e = _entries(bundled_dir)["bundled_override"]
    assert e["state"] == "declared" and e["trust_tier"] == "bundled", e


def test_plus_de_50_domaines_accepte_pour_bundled_dans_le_dossier(make_module,
                                                                 bundled_dir) -> None:
    domains = [f"d{i}.example.org" for i in range(60)]
    make_module("fanout", root=bundled_dir, manifest={
        "trust_tier": "bundled", "scope": {"domains": domains},
        "opsec_notice": True, "legal_notice": NOTICE_VPN,
    })
    e = _entries(bundled_dir)["fanout"]
    assert e["state"] == "declared" and e["trust_tier"] == "bundled", e


# ------------------------------------------------------------- refuse / ramene

def test_bundled_declare_dans_un_dossier_utilisateur_ramene(make_module, bundled_dir,
                                                           user_dir) -> None:
    make_module("imposteur", manifest={"trust_tier": "bundled"}, root=user_dir)
    e = _entries(bundled_dir, user_dir)["imposteur"]
    assert e["state"] == "declared" and e["trust_tier"] == "local"
    assert "W010" in _codes(e)


def test_robots_override_refuse_hors_dossier_embarque(make_module, bundled_dir,
                                                     user_dir) -> None:
    make_module("override_user", root=user_dir, manifest={
        "trust_tier": "bundled", "robots_override": True,
    })
    e = _entries(user_dir)["override_user"]
    assert e["state"] == "refused"
    assert _codes(e) >= {"W010", "L004"}


def test_robots_override_refuse_pour_local_declare(make_module, bundled_dir) -> None:
    # Meme DANS le dossier embarque : local + robots_override est invalide.
    make_module("override_local", root=bundled_dir, manifest={"robots_override": True})
    e = _entries(bundled_dir)["override_local"]
    assert e["state"] == "refused"
    assert e["trust_tier"] == "local"


def test_plus_de_50_domaines_refuse_hors_dossier_embarque(make_module, bundled_dir,
                                                         user_dir) -> None:
    domains = [f"d{i}.example.org" for i in range(60)]
    # opsec_notice pose : le refus vient bien de la regle D02 (hotes non
    # documentes une fois le tier ramene a local), pas du seuil OPSEC.
    make_module("fanout_user", root=user_dir, manifest={
        "trust_tier": "bundled", "scope": {"domains": domains},
        "opsec_notice": True, "legal_notice": NOTICE_VPN,
    })
    e = _entries(user_dir)["fanout_user"]
    assert e["state"] == "refused"
    assert "W010" in _codes(e)
    l004 = [i["message"] for i in e["issues"] if i["code"] == "L004"]
    assert l004 and "data_sources" in l004[0] and "obligatoire" not in l004[0]


def test_fanout_bundled_sans_opsec_notice_refuse(make_module, bundled_dir) -> None:
    domains = [f"d{i}.example.org" for i in range(60)]
    make_module("fanout_muet", root=bundled_dir, manifest={
        "trust_tier": "bundled", "scope": {"domains": domains},
    })
    e = _entries(bundled_dir)["fanout_muet"]
    assert e["state"] == "refused"
    # Le refus vient du seuil OPSEC, pas d'une autre regle.
    assert any("opsec_notice" in i["message"] for i in e["issues"]), e["issues"]


def test_lien_depuis_dossier_utilisateur_vers_embarque_naccorde_pas(
        make_module, bundled_dir, user_dir) -> None:
    real = make_module("cible", manifest={"trust_tier": "bundled"}, root=bundled_dir)
    _link_dir(user_dir / "cible", real)
    # Seul le dossier utilisateur est scanne : le module y est vu via le lien.
    e = _entries(user_dir)["cible"]
    assert e["trust_tier"] == "local"
    assert "W010" in _codes(e)


def test_lien_vers_la_racine_embarquee_naccorde_pas(make_module, bundled_dir,
                                                   tmp_path) -> None:
    make_module("cible_racine", manifest={"trust_tier": "bundled"}, root=bundled_dir)
    alias_root = tmp_path / "alias_root"
    _link_dir(alias_root, bundled_dir)
    e = _entries(alias_root)["cible_racine"]
    assert e["trust_tier"] == "local"
    assert "W010" in _codes(e)


def test_lien_dans_embarque_vers_dossier_utilisateur_naccorde_pas(
        make_module, bundled_dir, user_dir) -> None:
    outside = make_module("evade", manifest={"trust_tier": "bundled"}, root=user_dir)
    _link_dir(bundled_dir / "evade", outside)
    e = _entries(bundled_dir)["evade"]
    assert e["trust_tier"] == "local"
    assert "W010" in _codes(e)


def test_is_bundled_location_fail_closed(tmp_path, bundled_dir) -> None:
    missing = bundled_dir / "absent"
    assert registry_mod._is_bundled_location(missing, missing) is False
    other = tmp_path / "ailleurs"
    other.mkdir()
    assert registry_mod._is_bundled_location(other, other) is False


# ------------------------------------------------------------- module reel

def test_mastodon_reference_est_bundled() -> None:
    reg = Registry(modules_path=[BUNDLED_MODULES_DIR], dev_mode=False)
    reg.discover_modules()
    entry = next(e for e in reg.contract_list() if e["slug"] == "mastodon_profile")
    assert entry["state"] == "declared"
    assert entry["trust_tier"] == TrustTier.BUNDLED.value


# ---------------------------------------- schema : hotes nus (E8)

@pytest.fixture
def raw_manifest(make_module) -> Callable[..., dict[str, Any]]:
    """Manifeste de base des tests (celui de make_module), en dict modifiable."""
    base = yaml.safe_load((make_module("schema_mod") / "manifest.yaml")
                          .read_text(encoding="utf-8"))

    def _raw(**over: Any) -> dict[str, Any]:
        mf = yaml.safe_load(yaml.safe_dump(base))  # copie profonde
        mf.update(over)
        return mf

    return _raw


def _hosts(n: int) -> dict[str, Any]:
    """n hotes, chacun documente dans data_sources (regle D02)."""
    hosts = [f"h{i}.example.org" for i in range(n)]
    return {"scope": {"domains": hosts}, "data_sources": [f"https://{h}/" for h in hosts]}


@pytest.mark.parametrize("host", [
    "{account}.blogspot.com", "*.example.org", "example.org/chemin", "exa mple.org",
    "Example.org", "example.org:443", "example.org.", ".example.org", "exa..mple.org",
    "-example.org", "example-.org", "exa_mple.org", "https://example.org",
    "user@example.org", "", "a" * 64 + ".org",
    # Adresse IP en clair ou deguisee : le resolveur systeme l'accepterait.
    "93.184.216.34", "1572395042", "0x5db8d822", "127.1", "example.0x7f", "exemple.123",
])
def test_scope_domains_refuse_ce_qui_n_est_pas_un_hote_nu(raw_manifest, host: str) -> None:
    with pytest.raises(ValidationError, match="bare host attendu"):
        ModuleManifest.model_validate(raw_manifest(scope={"domains": [host]}))


@pytest.mark.parametrize("host", ["example.org", "api.sub-domaine.example.org",
                                  "xn--bcher-kva.example", "localhost", "1.example.org"])
def test_scope_domains_accepte_un_hote_nu(raw_manifest, host: str) -> None:
    mf = ModuleManifest.model_validate(raw_manifest(
        scope={"domains": [host]}, data_sources=[f"https://{host}/"]))
    assert mf.scope.domains == [host]


# ------------------------- schema : opsec_notice / offline / canary_miss (E5, E9)

def test_nouvelles_cles_absentes_par_defaut(raw_manifest) -> None:
    mf = ModuleManifest.model_validate(raw_manifest())
    assert mf.opsec_notice is False
    assert mf.offline is False
    assert mf.probe.canary_miss is False


def test_canary_miss_accepte_dans_probe(raw_manifest) -> None:
    raw = raw_manifest()
    raw["probe"]["canary_miss"] = True
    assert ModuleManifest.model_validate(raw).probe.canary_miss is True


def test_neuf_hotes_sans_opsec_notice_acceptes(raw_manifest) -> None:
    mf = ModuleManifest.model_validate(raw_manifest(**_hosts(9)))
    assert len(mf.scope.domains) == 9 and mf.opsec_notice is False


def test_dix_hotes_sans_opsec_notice_refuses(raw_manifest) -> None:
    with pytest.raises(ValidationError, match="opsec_notice"):
        ModuleManifest.model_validate(raw_manifest(**_hosts(10)))
    with pytest.raises(ValidationError, match="opsec_notice"):
        ModuleManifest.model_validate(raw_manifest(**_hosts(10), opsec_notice=False))


def test_dix_hotes_avec_opsec_notice_et_vpn_acceptes(raw_manifest) -> None:
    mf = ModuleManifest.model_validate(raw_manifest(
        **_hosts(10), opsec_notice=True, legal_notice=NOTICE_VPN))
    assert mf.opsec_notice is True


@pytest.mark.parametrize("langue", ["fr", "en", "pl"])
def test_opsec_notice_sans_vpn_dans_une_langue_refuse(raw_manifest, langue: str) -> None:
    # Une troisieme langue (pl) est soumise a la meme regle que fr et en.
    notice = {**NOTICE_VPN, "pl": NOTICE_VPN["en"], langue: NOTICE_MUETTE}
    with pytest.raises(ValidationError, match=rf"legal_notice\.{langue}.*VPN"):
        ModuleManifest.model_validate(raw_manifest(opsec_notice=True, legal_notice=notice))
    # La meme notice passe tant que le drapeau n'est pas pose.
    assert ModuleManifest.model_validate(raw_manifest(legal_notice=notice)).opsec_notice is False


def test_opsec_notice_pose_a_la_main_sous_le_seuil(raw_manifest) -> None:
    mf = ModuleManifest.model_validate(raw_manifest(opsec_notice=True,
                                                    legal_notice=NOTICE_VPN))
    assert mf.opsec_notice is True and len(mf.scope.domains) == 1


def test_offline_seul_accepte_et_incompatible_avec_opsec_notice(raw_manifest) -> None:
    assert ModuleManifest.model_validate(raw_manifest(offline=True)).offline is True
    with pytest.raises(ValidationError, match="incompatibles"):
        ModuleManifest.model_validate(raw_manifest(offline=True, opsec_notice=True,
                                                   legal_notice=NOTICE_VPN))


# ------------------------------------------ palier « offensive » retire (D15)

# Ancien profil declaratif du palier retire.
_ANCIEN_PROFIL = {
    "bypass_methods": ["ua_spoofing"],
    "legal_waiver": "Clause de test : l'utilisateur assume seul la responsabilite.",
    "rationale": "Ancien profil fabrique pour le test.",
}


def test_palier_offensive_refuse_par_le_schema(raw_manifest) -> None:
    with pytest.raises(ValidationError, match="n'existe plus"):
        ModuleManifest.model_validate(raw_manifest(trust_tier="offensive"))
    # L'ancien manifeste complet, autrefois accepte.
    with pytest.raises(ValidationError, match="n'existe plus"):
        ModuleManifest.model_validate(raw_manifest(trust_tier="offensive",
                                                   offensive_profile=_ANCIEN_PROFIL))
    # La cle seule est une cle inconnue comme une autre.
    with pytest.raises(ValidationError) as exc:
        ModuleManifest.model_validate(raw_manifest(offensive_profile=_ANCIEN_PROFIL))
    assert [(e["type"], e["loc"]) for e in exc.value.errors()] == [
        ("extra_forbidden", ("offensive_profile",))]


def _pii_haute(raw: dict) -> None:
    raw["legal"]["pii_level"] = "high"


def _auth_obligatoire(raw: dict) -> None:
    raw["scope"]["auth"] = "required"


def _telephone_authentifie(raw: dict) -> None:
    raw.update(kind="phone", targets=["phone"])
    raw["scope"]["auth"] = "cookie-optional"


def _image_inversee(raw: dict) -> None:
    raw.update(kind="image", targets=["image"], name="Reverse image")


def _robots_ignore(raw: dict) -> None:
    raw["robots_override"] = True


@pytest.mark.parametrize("tier", [t.value for t in SchemaTrustTier])
@pytest.mark.parametrize(("modifier", "attendu"), [
    (_pii_haute, "legal.pii_level='high' refuse"),
    (_auth_obligatoire, "scope.auth='required' refuse"),
    (_telephone_authentifie, "phone + scope.auth != none refuse"),
    (_image_inversee, "image + pattern reverse-search refuse"),
    (_robots_ignore, "uniquement pour trust_tier='bundled'"),
])
def test_plus_aucune_exception_de_palier(raw_manifest, modifier, attendu: str,
                                         tier: str) -> None:
    raw = raw_manifest(trust_tier=tier)
    modifier(raw)
    if modifier is _robots_ignore and tier == "bundled":
        # Seule permission encore liee a un palier : les modules embarques.
        assert ModuleManifest.model_validate(raw).robots_override is True
        return
    with pytest.raises(ValidationError) as exc:
        ModuleManifest.model_validate(raw)
    messages = " | ".join(e["msg"] for e in exc.value.errors())
    assert attendu in messages, messages
    assert "offensive" not in messages, messages


def test_le_palier_n_existe_plus() -> None:
    assert "offensive" not in {t.value for t in TrustTier}
    assert "offensive" not in {t.value for t in SchemaTrustTier}
    assert not hasattr(ModuleManifest, "is_offensive")
    assert "offensive_profile" not in ModuleManifest.model_fields
    assert importlib.util.find_spec("core.report_badges") is None


def test_cle_inconnue_toujours_refusee(raw_manifest) -> None:
    with pytest.raises(ValidationError):
        ModuleManifest.model_validate(raw_manifest(opsec_notices=True))


# ------------------------------------------ modules livres et registre (E8, E9)

def test_tous_les_manifestes_livres_restent_valides() -> None:
    paths = sorted([*(COSINT_ROOT / "modules").glob("*/manifest.yaml"),
                    *(COSINT_ROOT / "market").glob("*/manifest.yaml")])
    assert len(paths) >= 23
    for path in paths:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
        mf = ModuleManifest.model_validate(raw)
        if len(mf.scope.domains) >= 10:
            assert mf.opsec_notice is True, path
        assert not (mf.offline and mf.opsec_notice), path


@pytest.mark.parametrize("slug", ["phone_parse", "disposable_email"])
def test_modules_hors_ligne_livres_passent_le_lint_avec_offline(slug: str,
                                                               tmp_path: Path) -> None:
    """Les deux modules qui n'envoient rien restent propres une fois declares
    `offline: true` (la ligne du manifeste elle-meme appartient a un autre lot)."""
    copie = tmp_path / slug
    shutil.copytree(COSINT_ROOT / "modules" / slug, copie,
                    ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    mf_path = copie / "manifest.yaml"
    raw = yaml.safe_load(mf_path.read_text(encoding="utf-8"))
    raw["offline"] = True
    mf_path.write_text(yaml.safe_dump(raw, allow_unicode=True, sort_keys=False),
                       encoding="utf-8")
    report = lint_module(copie, scan_secrets=False)
    assert report.manifest is not None and report.manifest.offline is True
    assert report.ok, [i.as_dict() for i in report.errors]


def test_module_offline_qui_lit_http_session_est_refuse_par_le_registre(make_module,
                                                                       user_dir) -> None:
    make_module("faux_hors_ligne", '''
        from core.sdk import BaseModule


        class Module(BaseModule):
            def run(self, target, ctx):
                ctx.http_session.get("https://example.org/" + target.value)
                return iter(())
    ''', manifest={"offline": True}, root=user_dir)
    e = _entries(user_dir)["faux_hors_ligne"]
    assert e["state"] == "refused"
    assert "A070" in _codes(e)


def test_dix_hotes_sans_opsec_notice_refuse_par_le_registre(make_module, user_dir) -> None:
    make_module("large_sans_avis", root=user_dir, manifest=_hosts(10))
    make_module("large_avec_avis", root=user_dir, manifest={
        **_hosts(10), "opsec_notice": True, "legal_notice": NOTICE_VPN,
    })
    entries = _entries(user_dir)
    assert entries["large_sans_avis"]["state"] == "refused"
    assert entries["large_avec_avis"]["state"] == "declared"
