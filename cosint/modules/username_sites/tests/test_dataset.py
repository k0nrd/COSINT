"""Tests des donnees livrees de username_sites (hors ligne, aucun reseau).

Ils verifient le fichier de donnees (empreinte, non modifie), la selection
(regles S1 a S15 recalculees ici, independamment de module.py), l'egalite
entre les hotes retenus et `scope.domains`, et les regles de licence : aucune
chaine du jeu de donnees dans le code, aucune adresse de messagerie dans les
fichiers du module.

Aucun nom de site n'est ecrit dans ce fichier : les listes nommees (sites
sensibles, points d'entree d'inscription) sont lues dans `data/overrides.json`.

`test_not_provisional` ECHOUE EXPRES tant que la liste n'a pas passe la
validation en ligne (`"provisional": true`) : c'est la barriere de publication.
"""
from __future__ import annotations

import hashlib
import inspect
import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import yaml

from core.sdk.testing import ModuleHarness

MODULE_ROOT = Path(__file__).resolve().parent.parent
DATA = MODULE_ROOT / "data"
DATASET = DATA / "wmn-data.json"
AT = chr(64)

SENSITIVE_CATEGORIES = {"xx NSFW xx", "dating", "health", "political"}
# Formes generiques d'un point d'entree d'inscription ou de connexion (S12),
# ecrites ici independamment de module.py.
SIGNUP_PATTERNS = [
    r"regist", r"sign[-_]?up", r"sign[-_]?in", r"log[-_]?in", r"/auth/", r"password",
    r"username[-_]available", r"usernames?/validate", r"validate/username",
    r"checkusername", r"username[-_]?check",
]
# Parametres d'adresse qui portent l'identifiant ou la cle d'application d'un
# tiers (S16), ecrits ici independamment de module.py.
KEY_PARAMS = ["api_key", "apikey", "api-key", "key", "client_id", "client_secret",
              "app", "app_id", "app_key", "access_token", "token", "secret"]
# Formes d'une adresse qui ne designe PAS un compte du site (S10, raison
# `not_a_profile` / `third_party` / `sensitive`), ecrites ici independamment de
# module.py et sans aucun nom de site : le pseudo y sert de terme de recherche,
# ou designe une collection, un jeton, une invitation, une communaute, une
# page de don. Un nom au hasard y est « absent » : la contre-verification ne
# peut pas voir ces cas, seule la relecture de la liste le peut.
NOT_A_PROFILE_PATTERNS = [
    r"/search/",                                              # terme de recherche (chemin)
    r"[?&](?:search|q|query|keywords?)=[^&]*\{account\}",     # terme de recherche (parametre)
    r"/(?:collections?|tokens?|invites?)/[^/?]*\{account\}",  # collection, jeton, invitation
    r"communit(?:y|ies)[^/]*\?id=\{account\}",                # communaute designee par son numero
]
# Hote d'une page de don (une cause, pas un compte).
NOT_A_PROFILE_HOSTS = [r"^(?:give|donate|donations?)\."]
BLOCK_BEGIN = ("    # >>> generated from data/wmn-data.json (WhatsMyName, CC BY-SA 4.0)"
               " — do not edit by hand")
BLOCK_END = "    # <<< end of generated block"


def _json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _dataset() -> dict:
    return json.loads(DATASET.read_bytes().decode("utf-8"))


def _manifest() -> dict:
    return yaml.load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"),
                     Loader=yaml.SafeLoader)


def _module() -> Any:
    h = ModuleHarness(MODULE_ROOT)
    try:
        return inspect.getmodule(type(h.module))
    finally:
        h.close()


def _selected() -> list:
    m = _module()
    return m.select_sites(_dataset(), _json(DATA / "overrides.json"))


def _entries() -> dict:
    return {e["name"]: e for e in _dataset()["sites"]}


def _module_files() -> list[Path]:
    out = []
    for p in sorted(MODULE_ROOT.rglob("*")):
        if p.is_file() and "__pycache__" not in p.parts and ".pytest_cache" not in p.parts:
            out.append(p)
    return out


# ============================================================ fichier livre

def test_empreinte_du_verrou():
    raw = DATASET.read_bytes()
    lock = _json(DATA / "dataset.lock.json")
    assert set(lock) >= {"source", "commit", "sha256", "bytes", "sites", "retrieved"}
    assert hashlib.sha256(raw).hexdigest() == lock["sha256"]
    assert len(raw) == lock["bytes"] == 250787
    assert len(_dataset()["sites"]) == lock["sites"] == 691
    assert lock["source"].startswith("https://raw.githubusercontent.com/")
    assert re.fullmatch(r"[0-9a-f]{40}", lock["commit"])
    assert _json(DATA / "overrides.json")["dataset_sha256"] == lock["sha256"]


def test_fichier_de_donnees_non_modifie_et_attribue():
    data = _dataset()
    # Les cles qui portent le copyright et les auteurs sont intactes.
    assert "Attribution-ShareAlike" in " ".join(data["license"])
    assert isinstance(data["authors"], list) and data["authors"]
    notice = (DATA / "NOTICE.md").read_text(encoding="utf-8")
    lock = _json(DATA / "dataset.lock.json")
    for needle in ("WhatsMyName", "Micah Hoffman", "Attribution-ShareAlike 4.0",
                   "https://creativecommons.org/licenses/by-sa/4.0/",
                   "https://github.com/WebBreacher/WhatsMyName", lock["sha256"],
                   "unmodified", "overrides.json"):
        assert needle in notice, needle
    legal = (DATA / "LICENSE-CC-BY-SA-4.0.txt").read_text(encoding="utf-8")
    assert legal.startswith("Attribution-ShareAlike 4.0 International")
    assert "Section 3 -- License Conditions" in legal and len(legal) > 15000
    assert (MODULE_ROOT / "LICENSE").read_text(encoding="utf-8").startswith("MIT License")
    sites_md = (MODULE_ROOT / "SITES.md").read_text(encoding="utf-8")
    assert "Attribution-ShareAlike 4.0" in sites_md and "WhatsMyName" in sites_md


def test_le_fichier_de_donnees_ne_contient_aucune_adresse():
    text = DATASET.read_bytes().decode("utf-8")
    pattern = re.compile(r"[A-Za-z0-9._%+-]+" + AT + r"[A-Za-z0-9-]+\.[A-Za-z]{2,}")
    assert pattern.search(text) is None


# ================================================================ selection

def test_chaque_site_retenu_respecte_les_regles():
    entries = _entries()
    overrides = _json(DATA / "overrides.json")
    verified = set(overrides["verified"])
    disabled = set(overrides["disabled"])
    selected = _selected()
    assert selected
    hosts = [r.host for r in selected]
    assert len(set(hosts)) == len(hosts)                         # un site par hote
    assert len({r.name for r in selected}) == len(selected)
    signup = [re.compile(p, re.IGNORECASE) for p in SIGNUP_PATTERNS]
    for rule in selected:
        e = entries[rule.name]
        name = rule.name
        assert e.get("valid") is not False, name                 # S1
        assert e["cat"] not in SENSITIVE_CATEGORIES, name        # S2
        assert e["cat"] != "archived", name                      # S3
        assert "protection" not in e, name                       # S4
        assert "post_body" not in e, name                        # S5
        assert "headers" not in e, name                          # S6
        parts = urlsplit(e["uri_check"])                         # S7
        assert parts.scheme == "https" and parts.port is None, name
        assert parts.username is None and parts.password is None, name
        assert "{" not in parts.netloc and "%" not in parts.netloc, name
        assert parts.netloc == rule.host == parts.hostname, name
        assert re.fullmatch(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?", rule.host) and "." in rule.host, name
        assert not re.search(r"(^|\.)[0-9]+$", rule.host), name
        assert e["uri_check"].count("{account}") == 1, name
        assert "{account}" in (parts.path + "?" + parts.query), name
        assert e["e_code"] == 200, name                          # S8
        assert e["e_string"].strip() and e["m_string"].strip(), name   # S9
        assert name not in disabled, name                        # S10, S12, S13 par nom
        assert name in verified, name                            # S11
        tail = e["uri_check"][len("https://") + len(rule.host):]
        for pat in signup:                                       # S12 par forme
            assert not pat.search(tail) and not pat.search(rule.host), (name, pat.pattern)
        assert e["e_string"] not in e["m_string"], name          # S14
        assert e["m_string"] not in e["e_string"], name
        if "uri_pretty" in e:                                    # S15
            assert e["uri_pretty"].startswith("https://"), name
        for word in KEY_PARAMS:                                  # S16
            assert not re.search(r"[?&]" + word + "=", tail, re.IGNORECASE), (name, word)
        assert isinstance(e["m_code"], int), name


def test_aucune_categorie_sensible_et_listes_nommees():
    overrides = _json(DATA / "overrides.json")
    selected = {r.name for r in _selected()}
    assert not {r.category for r in _selected()} & SENSITIVE_CATEGORIES
    by_reason: dict[str, set] = {}
    for name, detail in overrides["disabled"].items():
        by_reason.setdefault(detail["reason"], set()).add(name)
    # S13 : au moins les cinq sites releves par la relecture ; S12 : au moins neuf.
    assert len(by_reason.get("sensitive", ())) >= 5
    assert len(by_reason.get("signup_endpoint", ())) >= 9
    for reason in ("sensitive", "signup_endpoint", "native_module", "wayback", "third_party",
                   "not_a_profile"):
        assert by_reason.get(reason), reason
        assert not by_reason[reason] & selected, reason


def test_aucun_site_retenu_n_est_une_recherche_une_collection_ou_une_page_de_don():
    """Un resultat dit « un compte de ce nom existe sur ce site » : l'adresse
    interrogee doit donc etre celle d'un compte. Revue finale : sept entrees
    retenues n'en etaient pas (recherche plein texte, collection d'une
    boutique, jeton, communaute, page de don d'un fonds, site tiers de suivi,
    identifiant d'application). Ce test echoue si l'une d'elles revient."""
    entries = _entries()
    shapes = [re.compile(p, re.IGNORECASE) for p in NOT_A_PROFILE_PATTERNS]
    host_shapes = [re.compile(p, re.IGNORECASE) for p in NOT_A_PROFILE_HOSTS]
    selected = _selected()
    for rule in selected:
        uri = entries[rule.name]["uri_check"]
        tail = uri[len("https://") + len(rule.host):]
        for pat in shapes:
            assert not pat.search(tail), (rule.name, pat.pattern)
        for pat in host_shapes:
            assert not pat.search(rule.host), (rule.name, pat.pattern)
        assert not re.search(r"[?&;]app=", tail, re.IGNORECASE), rule.name      # S16
    # Seuil de publication (specification, section 4) : au moins 150 sites
    # valides, sinon le module n'est pas livre.
    assert len(selected) >= 150, len(selected)


def test_les_formes_non_profil_reconnaissent_leurs_cas_et_rien_d_autre():
    """Garde-fou du test precedent, sur des adresses inventees."""
    shapes = [re.compile(p, re.IGNORECASE) for p in NOT_A_PROFILE_PATTERNS]
    hit = ("/search/{account}", "/api/find/search/items?search=%22{account}%22",
           "/find?q={account}", "/collections/{account}", "/token/{account}",
           "/invite/{account}", "/show_community.php?id={account}")
    miss = ("/u/{account}", "/users/{account}/", "/community-forum/user/{account}",
            "/fr/search?keyword=&author={account}",
            "/api/user?handle={account}", "/profile/{account}", "/m/?u={account}")
    for tail in hit:
        assert any(p.search(tail) for p in shapes), tail
    for tail in miss:
        assert not any(p.search(tail) for p in shapes), tail
    hosts = [re.compile(p, re.IGNORECASE) for p in NOT_A_PROFILE_HOSTS]
    assert any(p.search("give.example.org") for p in hosts)
    assert not any(p.search("forgive.example.org") or p.search("www.example.org") for p in hosts)


def test_overrides_ne_nomme_que_des_entrees_existantes():
    entries = _entries()
    overrides = _json(DATA / "overrides.json")
    assert "CC BY-SA 4.0" in overrides["license"]
    for key in ("verified", "priority"):
        names = overrides[key]
        assert isinstance(names, list) and len(set(names)) == len(names), key
        assert not [n for n in names if n not in entries], key
    assert not [n for n in overrides["disabled"] if n not in entries]
    assert not set(overrides["verified"]) & set(overrides["disabled"])
    assert not set(overrides["priority"]) & set(overrides["disabled"])
    for detail in overrides["disabled"].values():
        assert isinstance(detail, dict) and detail.get("reason")


def test_hotes_retenus_egaux_a_scope_domains():
    selected = _selected()
    hosts = [r.host for r in selected]
    manifest = _manifest()
    assert manifest["scope"]["domains"] == hosts                 # memes hotes, meme ordre
    # Le bloc genere est marque comme extrait du jeu de donnees.
    lines = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8").split("\n")
    begin, end = lines.index(BLOCK_BEGIN), lines.index(BLOCK_END)
    assert lines[begin - 1] == "  domains:"
    assert lines[begin + 1:end] == [f"    - {h}" for h in hosts]
    # SITES.md : une ligne par site retenu, dans l'ordre.
    rows = [ln for ln in (MODULE_ROOT / "SITES.md").read_text(encoding="utf-8").split("\n")
            if re.match(r"^\| \d+ \|", ln)]
    assert len(rows) == len(selected)
    for row, rule in zip(rows, selected):
        assert f"| `{rule.host}` |" in row
    # Regle du schema : au-dela de 50 hotes seul un module livre est accepte ;
    # et l'avertissement OPSEC est obligatoire.
    assert len(hosts) > 50 and manifest["trust_tier"] == "bundled"
    assert manifest["opsec_notice"] is True


def test_ordre_de_passage():
    overrides = _json(DATA / "overrides.json")
    selected = _selected()
    names = [r.name for r in selected]
    wanted = [n for n in overrides["priority"] if n in names]
    assert names[:len(wanted)] == wanted                         # les plus connus d'abord
    m = _module()
    rank = {c: i for i, c in enumerate(m.CATEGORY_ORDER)}
    rest = [rank[r.category] for r in selected[len(wanted):]]
    assert rest == sorted(rest)
    assert not {r.category for r in selected} - set(m.CATEGORY_ORDER)


# ================================================================== licence

def test_module_py_ne_contient_aucune_chaine_du_jeu_de_donnees():
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    low = source.lower()
    data = _dataset()
    for e in data["sites"]:
        for key in ("uri_check", "uri_pretty"):
            if key in e:
                host = (urlsplit(e[key].replace("{account}", "x")).hostname or "").lower()
                assert not host or host not in low, (e["name"], host)
        for key in ("e_string", "m_string"):
            marker = e.get(key) or ""
            # Un marqueur fait d'un seul mot courant en minuscules (le mot
            # anglais pour « pseudo », qui est aussi le `kind` du module et
            # une partie de son slug) n'est pas une chaine propre au jeu de
            # donnees : il est exempte. Tout le reste est interdit.
            if len(marker) >= 8 and not re.fullmatch(r"[a-z]+", marker):
                assert marker not in source, (e["name"], key)
        if len(e["name"]) >= 6:
            assert not re.search(r"(?<![A-Za-z0-9_])" + re.escape(e["name"]) + r"(?![A-Za-z0-9_])",
                                 source), e["name"]
    # Regle P001 du linter : pas de constante hexadecimale longue (l'empreinte
    # vit dans dataset.lock.json).
    assert re.search(r"[0-9a-fA-F]{32,}", source) is None


def test_aucune_arobase_dans_les_fichiers_du_module():
    for path in _module_files():
        if path == DATASET:
            continue                     # fichier amont, intact
        text = path.read_bytes().decode("utf-8")
        assert AT not in text, path.relative_to(MODULE_ROOT).as_posix()


def test_fixtures_inventees():
    data = _dataset()
    hosts = set()
    for e in data["sites"]:
        for key in ("uri_check", "uri_pretty"):
            if key in e:
                host = (urlsplit(e[key].replace("{account}", "x")).hostname or "").lower()
                if host:
                    hosts.add(host)
    selected = _selected()
    fixtures = sorted((MODULE_ROOT / "fixtures").iterdir())
    assert {p.name for p in fixtures} == {"hit.json", "miss.html", "blocked.html"}
    for path in fixtures:
        text = path.read_text(encoding="utf-8")
        low = text.lower()
        for host in hosts:
            assert host not in low, (path.name, host)
        assert "http" not in low, path.name
    # miss / blocked : aucun marqueur « absent » d'un site retenu, sinon la
    # sonde classerait un site et rendrait une synthese.
    for name in ("miss.html", "blocked.html"):
        text = (MODULE_ROOT / "fixtures" / name).read_text(encoding="utf-8")
        for rule in selected:
            assert rule.m_string not in text, (name, rule.name)
            assert rule.e_string not in text, (name, rule.name)
    # hit : au moins une signature « trouve » reconnue, hors signature « absent ».
    hit = (MODULE_ROOT / "fixtures" / "hit.json").read_text(encoding="utf-8")
    m = _module()
    assert any(m.classify(rule, 200, hit) == m.FOUND for rule in selected[:m.MAX_SITES])


def test_tests_et_scripts_sans_entree_copiee():
    """Les tests n'utilisent que des hotes inventes (example.org)."""
    for path in sorted((MODULE_ROOT / "tests").glob("*.py")):
        text = path.read_text(encoding="utf-8")
        for host in re.findall(r"https?://([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)", text):
            assert (host.endswith("example.org") or host in {
                "github.com", "raw.githubusercontent.com", "creativecommons.org",
                "192.0.2.7",                      # adresse de documentation (RFC 5737)
            }), (path.name, host)


# ================================================== barriere de publication

def test_not_provisional():
    """Echoue tant que la liste n'a pas passe la validation en ligne (C2)."""
    overrides = _json(DATA / "overrides.json")
    assert overrides.get("provisional") is False, (
        "overrides.json est PROVISOIRE : la liste des sites n'a pas passe la validation "
        "en ligne (scripts/username-sites/validate_live.py). Ne pas publier.")
    assert overrides.get("verified_on")


def test_verified_ne_nomme_que_des_candidats_de_structure():
    """`verified` ne peut pas reintroduire une entree que les regles ecartent ;
    tant que la liste est provisoire, il est exactement l'ensemble de structure."""
    m = _module()
    overrides = _json(DATA / "overrides.json")
    entries = _entries()
    for name in overrides["verified"]:
        assert m.entry_reason(entries[name], overrides, require_verified=False) is None, name
    for name in overrides["priority"]:
        assert m.structural_reason(entries[name]) is None, name
    if overrides.get("provisional"):
        candidates = m.select_sites(_dataset(), overrides, require_verified=False)
        assert [r.name for r in candidates] == [r.name for r in _selected()]
        assert {r.name for r in candidates} <= set(overrides["verified"])
