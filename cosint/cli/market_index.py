"""cli/market_index.py — generateur de cosint/market/index.json.

Le « Market » est un catalogue LOCAL livre avec l'application : rien n'est
telecharge. Chaque dossier cosint/market/<slug>/ contient un module optionnel
(manifest.yaml, module.py, LEGAL.md, market.json...) que le moteur ne charge
PAS ; l'application le copie vers le dossier des modules utilisateur quand on
l'installe. index.json decrit ce catalogue pour le processus principal, qui le
lit SANS Python (contrat : src/shared/moduleMarket.ts, MarketIndex).

Forme de index.json :
  {"schema": 1, "modules": [...], "included": [...]}
  - modules  : un par dossier cosint/market/<slug>/ ayant un manifest.yaml,
               tries par slug ; textes pris dans market.json ; liste des
               fichiers installables avec taille et sha256 ; empreinte d'arbre.
  - included : un par module livre de cosint/modules, tries par slug ;
               `domains` garde les 50 premiers hotes, `domainsTotal` en donne
               le nombre reel. `notice` reprend `legal_notice` du manifeste
               (fr, en, pl s'il existe), remis en paragraphes separes par un
               seul saut de ligne. `dataLicense` et `dataAttribution` (une
               ligne par langue) reprennent `data_license` /
               `data_attribution` : licence et attribution des donnees tierces
               embarquees, ecrites SEULEMENT si le manifeste les declare.
  Dans les deux listes, `opsecNotice` et `offline` reprennent les cles
  `opsec_notice` / `offline` du manifeste et ne sont ecrits QUE s'ils sont
  vrais (pas de cle = faux).
Sortie deterministe : json.dumps(ensure_ascii=False, indent=2, sort_keys=True)
+ saut de ligne final, LF seulement.

Fichiers listes (`files`) : tout fichier du dossier du module, hors tests/,
fixtures/ et market.json a la racine, hors dossiers ignores (__pycache__...)
et *.pyc / *.pyo. Un fichier d'un autre type, un lien ou un chemin hors regles
fait ECHOUER la generation (un fichier ecarte en silence manquerait au module
une fois installe). `digest` = sha256 des lignes « <sha256>  <chemin>\n »
dans l'ordre de `files` (tri par chemin).

Ce fichier n'importe aucun module du Market et n'execute aucun code tiers :
il lit du YAML (SafeLoader), du JSON et des octets.

Les constantes ci-dessous DOUBLENT celles de src/shared/moduleMarket.ts et de
src/shared/cosintModules.ts ; tests/moduleMarketIndex.test.ts verifie qu'elles
restent identiques. LIMITS et ENTITY_TYPE_TO_KIND sont ecrits comme du JSON
valide (guillemets doubles, pas de virgule finale) pour que ce test les relise.
"""
from __future__ import annotations

import fnmatch
import hashlib
import json
import os
import re
import stat
from pathlib import Path
from typing import Any, Optional

import yaml

from core.manifest_schema import ModuleManifest

COSINT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MARKET_DIR = COSINT_ROOT / "market"
DEFAULT_BUNDLED_DIR = COSINT_ROOT / "modules"
INDEX_NAME = "index.json"
CATALOG_FILE = "market.json"

# Memes cles et memes valeurs que MARKET_LIMITS (src/shared/moduleMarket.ts).
LIMITS: dict[str, int] = {
    "maxIndexBytes": 524288,
    "maxModules": 200,
    "maxFiles": 64,
    "maxFileBytes": 524288,
    "maxModuleBytes": 2097152,
    "maxDepth": 3,
    "maxEntriesVisited": 500,
    "maxSegmentLength": 64,
    "maxNameLength": 200,
    "maxDescriptionLength": 500,
    "maxNoticeLength": 800,
    "maxDomains": 50,
    "maxTargets": 20,
    "maxAuthorLength": 120,
    "maxImportIssues": 50,
    "maxIncludedNoticeLength": 2400,
    "maxAttributionLength": 500
}

# Type d'entite du tableau -> type de cible : moduleRunKind() cote TypeScript
# (table de base, identifiants herites, puis types ouverts au Market).
ENTITY_TYPE_TO_KIND: dict[str, str] = {
    "username": "username",
    "alias": "username",
    "user_id": "username",
    "email_address": "email",
    "domain_name": "domain",
    "website": "domain",
    "url": "domain",
    "phone_number": "phone",
    "account_profile": "social",
    "image": "image",
    "event": "breach",
    "domain": "domain",
    "email": "email",
    "phone": "phone",
    "social": "social",
    "ip": "domain",
    "company": "meta",
    "institution": "meta",
    "address": "meta",
    "city": "meta",
    "wallet": "meta",
    "unique_identifier": "meta",
    "location": "meta",
    "person": "meta"
}

KINDS = ("username", "email", "domain", "phone", "social", "breach", "image", "meta")
FILE_EXTENSIONS = (".py", ".yaml", ".yml", ".md", ".txt", ".json", ".html", ".htm", ".xml", ".csv")
BARE_FILES = ("LICENSE", "NOTICE")
SKIPPED_DIRS = ("__pycache__", ".pytest_cache", ".git", ".venv", ".idea", ".vscode")
# Dossiers de la RACINE du module jamais installes (memes exclusions que le
# filtre d'empaquetage electron-builder.yml).
REPO_ONLY_DIRS = ("tests", "fixtures")
REQUIRED_FILES = ("manifest.yaml", "module.py", "LEGAL.md")
# Noms (fichier ou dossier, a toute profondeur) que l'application installee ne
# recoit jamais : ecartes par le filtre `cosint` de electron-builder.yml, ou
# ignores par cosint/.gitignore (build/, dist/), donc absents du depot. Un
# fichier liste dans l'index mais non livre ferait echouer TOUTE installation du
# module (empreinte) alors que les tests du depot passent : la generation
# refuse. Motifs fnmatch, casse ignoree. Les noms caches (« .env », « .cache »)
# et les extensions hors liste (« *.log ») sont deja refuses par ailleurs.
UNSHIPPED_NAMES = ("venv", "build", "dist", "*.egg-info", "config.yaml", "last_blocked*.html", "last_login.html", "page_auth.html")
TEXT_LANGS = ("fr", "en", "pl")
CATALOG_KEYS = ("name", "description", "notice", "entityTypes")

MARKET_SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}\Z")
BUNDLED_SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}\Z")
_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]*\Z")
_WINDOWS_RESERVED_RE = re.compile(r"^(con|prn|aux|nul|com[0-9]|lpt[0-9])\Z", re.I)
_HOST_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\Z")
_CONTROL_RE = re.compile("[\u0000-\u001f\u007f-\u009f\u2028\u2029]")
_CONTROL_EXCEPT_LF_RE = re.compile("[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]")
_MAX_VERSION_LENGTH = 64
_MAX_LICENSE_LENGTH = 64
# _flow : seuls l'espace, la tabulation et le saut de ligne separent les mots.
_BLANK_LINE_RE = re.compile(r"\n[ \t]*\n")
_BREAKS_RE = re.compile(r"[ \t\n]+")


class MarketIndexError(Exception):
    """Generation refusee : `errors` liste TOUTES les causes trouvees."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = list(errors)


class _Refused(Exception):
    """Un module (ou un fichier) hors regles ; le message nomme la cause."""


# ---------------------------------------------------- validateurs

def _js_length(text: str) -> int:
    """Longueur comptee comme String.length (unites UTF-16), pour que les
    plafonds soient les memes que ceux de parseMarketIndex."""
    return len(text.encode("utf-16-le", errors="surrogatepass")) // 2


def _bounded(value: Any, limit: int, what: str, *, multiline: bool = False) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise _Refused(f"{what}: texte non vide attendu")
    if _js_length(value) > limit:
        raise _Refused(f"{what}: {_js_length(value)} caracteres, maximum {limit}")
    if (_CONTROL_EXCEPT_LF_RE if multiline else _CONTROL_RE).search(value):
        raise _Refused(f"{what}: caractere de controle interdit")
    return value


def _text(raw: Any, limit: int, what: str, *, multiline: bool) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise _Refused(f"{what}: objet {{fr, en[, pl]}} attendu")
    unknown = sorted(str(k) for k in raw if k not in TEXT_LANGS)
    if unknown:
        raise _Refused(f"{what}: langue inconnue {unknown}")
    out = {lang: _bounded(raw.get(lang), limit, f"{what}.{lang}", multiline=multiline)
           for lang in ("fr", "en")}
    if "pl" in raw:
        out["pl"] = _bounded(raw["pl"], limit, f"{what}.pl", multiline=multiline)
    return out


def _domains(values: list[str], what: str) -> list[str]:
    for host in values:
        if not isinstance(host, str) or not _HOST_RE.match(host):
            raise _Refused(f"{what}: nom d'hote invalide {host!r}")
    return list(values)


def is_safe_rel_path(rel: str) -> bool:
    """Meme regle que isSafeModuleRelPath (src/shared/moduleMarket.ts)."""
    if not rel or "\\" in rel or ":" in rel or rel.startswith("/"):
        return False
    segments = rel.split("/")
    if len(segments) > LIMITS["maxDepth"]:
        return False
    for seg in segments:
        if not 1 <= len(seg) <= LIMITS["maxSegmentLength"]:
            return False
        if not _SEGMENT_RE.match(seg) or seg.endswith("."):
            return False
        if _WINDOWS_RESERVED_RE.match(seg.split(".")[0]):
            return False
    return True


def is_allowed_file(rel: str) -> bool:
    """Meme regle que isAllowedModuleFile (src/shared/moduleMarket.ts)."""
    base = rel.rsplit("/", 1)[-1]
    if base in BARE_FILES:
        return True
    dot = base.rfind(".")
    return dot > 0 and base[dot:].lower() in FILE_EXTENSIONS


def _is_link(path: str) -> bool:
    """Lien symbolique ou jonction Windows."""
    if os.path.islink(path):
        return True
    # Jonction : le test de os.path.isjunction, qui n'existe qu'a partir de Python 3.12 (3.11 est
    # pris en charge). st_reparse_tag n'existe que sous Windows.
    try:
        tag = getattr(os.lstat(path), "st_reparse_tag", 0)
    except (OSError, ValueError):
        return False
    return tag != 0 and tag == getattr(stat, "IO_REPARSE_TAG_MOUNT_POINT", None)


def _is_unshipped(name: str) -> bool:
    lowered = name.lower()
    return any(fnmatch.fnmatchcase(lowered, pattern) for pattern in UNSHIPPED_NAMES)


# ---------------------------------------------------- fichiers d'un module

def _walk(root: Path) -> list[str]:
    """Chemins POSIX relatifs des fichiers installables, tries. Leve _Refused
    sur un lien, un type de fichier non admis ou un chemin hors regles."""
    found: list[str] = []
    visited = 0

    def visit(directory: Path, prefix: str) -> None:
        nonlocal visited
        with os.scandir(directory) as it:
            entries = sorted(it, key=lambda e: e.name)
        for entry in entries:
            visited += 1
            if visited > LIMITS["maxEntriesVisited"]:
                raise _Refused(f"plus de {LIMITS['maxEntriesVisited']} entrees dans le dossier")
            rel = f"{prefix}{entry.name}"
            if _is_link(entry.path):
                raise _Refused(f"{rel}: lien symbolique ou jonction interdit")
            if entry.is_dir(follow_symlinks=False):
                if entry.name in SKIPPED_DIRS:
                    continue
                if prefix == "" and entry.name in REPO_ONLY_DIRS:
                    continue
                if _is_unshipped(entry.name):
                    raise _Refused(f"{rel}: dossier jamais livre (empaquetage ou .gitignore)")
                visit(Path(entry.path), f"{rel}/")
                continue
            if not entry.is_file(follow_symlinks=False):
                raise _Refused(f"{rel}: ni fichier ni dossier")
            if entry.name.lower().endswith((".pyc", ".pyo")):
                continue
            if prefix == "" and entry.name == CATALOG_FILE:
                continue
            if _is_unshipped(entry.name):
                raise _Refused(f"{rel}: fichier jamais livre (empaquetage ou .gitignore)")
            if not is_safe_rel_path(rel):
                raise _Refused(f"{rel}: chemin refuse (profondeur {LIMITS['maxDepth']} max, "
                               f"segments [A-Za-z0-9._-], pas de nom reserve)")
            if not is_allowed_file(rel):
                raise _Refused(f"{rel}: type de fichier non admis "
                               f"({', '.join(FILE_EXTENSIONS)}, {', '.join(BARE_FILES)})")
            found.append(rel)

    visit(root, "")
    found.sort()
    return found


def tree_digest(files: list[dict[str, Any]]) -> str:
    """sha256 des lignes « <sha256>  <chemin>\\n », dans l'ordre de `files`."""
    h = hashlib.sha256()
    for f in files:
        h.update(f"{f['sha256']}  {f['path']}\n".encode("utf-8"))
    return h.hexdigest()


def _module_files(root: Path) -> tuple[list[dict[str, Any]], int]:
    files: list[dict[str, Any]] = []
    seen: set[str] = set()
    total = 0
    for rel in _walk(root):
        key = rel.lower()
        if key in seen:
            raise _Refused(f"{rel}: deux fichiers ne different que par la casse")
        seen.add(key)
        data = (root / rel).read_bytes()
        if len(data) > LIMITS["maxFileBytes"]:
            raise _Refused(f"{rel}: {len(data)} octets, maximum {LIMITS['maxFileBytes']}")
        # cosint/market/** est « text eol=lf » (.gitattributes) : un fichier en
        # CRLF dans l'arbre de travail serait ramene a LF par Git, et son
        # empreinte ne correspondrait plus a celle de l'index.
        if b"\r\n" in data:
            raise _Refused(f"{rel}: fins de ligne CRLF (LF attendu, sinon l'empreinte "
                           f"differe apres un checkout Git)")
        total += len(data)
        files.append({"path": rel, "size": len(data),
                      "sha256": hashlib.sha256(data).hexdigest()})
    if len(files) > LIMITS["maxFiles"]:
        raise _Refused(f"{len(files)} fichiers, maximum {LIMITS['maxFiles']}")
    if total > LIMITS["maxModuleBytes"]:
        raise _Refused(f"{total} octets au total, maximum {LIMITS['maxModuleBytes']}")
    # Casse EXACTE : « Module.py » est un autre fichier que « module.py » sur un
    # systeme sensible a la casse, ou le moteur ne le chargerait pas.
    listed = {f["path"] for f in files}
    for required in REQUIRED_FILES:
        if required not in listed:
            raise _Refused(f"{required} absent des fichiers du module (casse exacte attendue)")
    return files, total


# ---------------------------------------------------- lecture des manifestes

def _load_manifest(root: Path) -> tuple[dict[str, Any], ModuleManifest]:
    path = root / "manifest.yaml"
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, yaml.YAMLError) as exc:
        raise _Refused(f"manifest.yaml illisible: {type(exc).__name__}") from exc
    if not isinstance(raw, dict):
        raise _Refused("manifest.yaml: objet attendu a la racine")
    try:
        manifest = ModuleManifest.model_validate(raw)
    except Exception as exc:
        # Ni la valeur fautive ni le message complet : seulement les champs
        # (un manifeste invalide peut contenir une adresse).
        fields: list[str] = []
        errors = getattr(exc, "errors", None)
        if callable(errors):
            try:
                fields = sorted({".".join(str(p) for p in e.get("loc", ())) for e in errors()})
            except Exception:
                fields = []
        detail = ", ".join(f for f in fields if f) or type(exc).__name__
        raise _Refused(f"manifest.yaml invalide ({detail}) ; voir `module lint`") from exc
    return raw, manifest


def _entity_types(raw: Any, targets: list[str]) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > LIMITS["maxTargets"]:
        raise _Refused(f"market.json: entityTypes doit etre une liste "
                       f"(maximum {LIMITS['maxTargets']})")
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str) or item not in ENTITY_TYPE_TO_KIND:
            raise _Refused(f"market.json: type d'entite inconnu {item!r}")
        if item in out:
            raise _Refused(f"market.json: type d'entite en double {item!r}")
        kind = ENTITY_TYPE_TO_KIND[item]
        if kind not in targets:
            raise _Refused(f"market.json: le type d'entite {item!r} correspond au type de "
                           f"cible {kind!r}, absent de targets {targets}")
        out.append(item)
    return out


def _load_catalog(root: Path) -> dict[str, Any]:
    path = root / CATALOG_FILE
    if _is_link(str(path)) or not path.is_file():
        raise _Refused(f"{CATALOG_FILE} manquant")
    try:
        data = path.read_bytes()
        if len(data) > LIMITS["maxFileBytes"]:
            raise _Refused(f"{CATALOG_FILE}: trop volumineux")
        raw = json.loads(data.decode("utf-8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise _Refused(f"{CATALOG_FILE} illisible: {type(exc).__name__}") from exc
    if not isinstance(raw, dict):
        raise _Refused(f"{CATALOG_FILE}: objet attendu a la racine")
    unknown = sorted(str(k) for k in raw if k not in CATALOG_KEYS)
    if unknown:
        raise _Refused(f"{CATALOG_FILE}: cle inconnue {unknown} (attendu: {list(CATALOG_KEYS)})")
    return raw


def _kinds(manifest: ModuleManifest) -> tuple[str, list[str]]:
    targets: list[str] = []
    for t in manifest.targets:
        if t.value not in targets:
            targets.append(t.value)
    if len(targets) > LIMITS["maxTargets"]:
        raise _Refused("trop de types de cible")
    return manifest.kind.value, targets


def _flags(manifest: ModuleManifest) -> dict[str, Any]:
    """Cles `opsecNotice` / `offline` de l'index : presentes seulement si le
    manifeste les declare vraies (source unique : le manifeste, jamais
    market.json)."""
    out: dict[str, Any] = {}
    if manifest.opsec_notice is True:
        out["opsecNotice"] = True
    if manifest.offline is True:
        out["offline"] = True
    return out


def _flow(text: str) -> str:
    """Remet un bloc YAML « | » (coupe vers 75 colonnes) en paragraphes, car
    l'application garde les sauts de ligne a l'affichage : une ou plusieurs
    lignes vides separent deux paragraphes ; dans un paragraphe, sauts de ligne
    et suites d'espaces deviennent un seul espace ; les paragraphes sont reunis
    par un seul saut de ligne. Pas de str.split() sans argument : il avalerait
    aussi les espaces insecables de la typographie francaise."""
    paragraphs = (_BREAKS_RE.sub(" ", p).strip(" ") for p in _BLANK_LINE_RE.split(text))
    return "\n".join(p for p in paragraphs if p)


def _flowed_langs(values: dict[str, str]) -> dict[str, str]:
    """Les langues de l'index presentes dans un texte du manifeste, passees par
    _flow. Les autres sont ignorees : le schema les admet, l'index non."""
    return {lang: _flow(values[lang]) for lang in TEXT_LANGS if lang in values}


def _included_notice(manifest: ModuleManifest) -> dict[str, str]:
    """`notice` d'un module livre : son `legal_notice`."""
    return _text(_flowed_langs(manifest.legal_notice), LIMITS["maxIncludedNoticeLength"],
                 "legal_notice", multiline=True)


def _data_fields(manifest: ModuleManifest) -> dict[str, Any]:
    """Cles `dataLicense` / `dataAttribution` (donnees tierces embarquees) :
    presentes seulement si le manifeste les declare."""
    out: dict[str, Any] = {}
    if manifest.data_license is not None:
        out["dataLicense"] = _bounded(manifest.data_license, _MAX_LICENSE_LENGTH,
                                      "data_license")
    if manifest.data_attribution is not None:
        out["dataAttribution"] = _text(_flowed_langs(manifest.data_attribution),
                                       LIMITS["maxAttributionLength"], "data_attribution",
                                       multiline=False)
    return out


def _market_entry(root: Path, bundled_slugs: set[str]) -> dict[str, Any]:
    raw, manifest = _load_manifest(root)
    slug = manifest.slug
    if slug != root.name:
        raise _Refused(f"le dossier s'appelle {root.name!r} mais le manifeste declare "
                       f"le slug {slug!r}")
    if not MARKET_SLUG_RE.match(slug):
        raise _Refused(f"slug {slug!r} hors regle du Market ([a-z][a-z0-9_], 3 a 40 caracteres)")
    if slug in bundled_slugs:
        raise _Refused(f"slug {slug!r} deja pris par un module livre (cosint/modules)")
    if raw.get("trust_tier", "local") != "local":
        raise _Refused("trust_tier doit etre 'local' (ou absent)")
    author = raw.get("author") if isinstance(raw.get("author"), dict) else {}
    # Jamais d'adresse dans le catalogue : contact par URL seulement.
    if author.get("email") is not None:
        raise _Refused("author.email interdit dans un module du Market : utiliser author.url")
    if manifest.author.url is None:
        raise _Refused("author.url obligatoire")
    kind, targets = _kinds(manifest)
    catalog = _load_catalog(root)
    files, total = _module_files(root)
    if len(manifest.scope.domains) > LIMITS["maxDomains"]:
        raise _Refused(f"{len(manifest.scope.domains)} domaines, maximum {LIMITS['maxDomains']}")
    return {
        "slug": slug,
        "version": _bounded(manifest.version, _MAX_VERSION_LENGTH, "version"),
        "kind": kind,
        "targets": targets,
        "entityTypes": _entity_types(catalog.get("entityTypes"), targets),
        "name": _text(catalog.get("name"), LIMITS["maxNameLength"],
                      "market.json: name", multiline=False),
        "description": _text(catalog.get("description"), LIMITS["maxDescriptionLength"],
                             "market.json: description", multiline=True),
        "notice": _text(catalog.get("notice"), LIMITS["maxNoticeLength"],
                        "market.json: notice", multiline=True),
        "author": _bounded(manifest.author.name, LIMITS["maxAuthorLength"], "author.name"),
        "license": _bounded(manifest.license, _MAX_LICENSE_LENGTH, "license"),
        "domains": _domains(list(manifest.scope.domains), "scope.domains"),
        "files": files,
        "bytes": total,
        "digest": tree_digest(files),
        **_flags(manifest),
    }


def _included_entry(root: Path) -> dict[str, Any]:
    _raw, manifest = _load_manifest(root)
    slug = manifest.slug
    if slug != root.name:
        raise _Refused(f"le dossier s'appelle {root.name!r} mais le manifeste declare "
                       f"le slug {slug!r}")
    if not BUNDLED_SLUG_RE.match(slug):
        raise _Refused(f"slug {slug!r} refuse par l'application ([a-z][a-z0-9_], 2 a 64)")
    kind, targets = _kinds(manifest)
    description = manifest.description
    if description != "":
        description = _bounded(description, LIMITS["maxDescriptionLength"], "description",
                               multiline=True)
    domains = _domains(list(manifest.scope.domains), "scope.domains")
    return {
        "slug": slug,
        "version": _bounded(manifest.version, _MAX_VERSION_LENGTH, "version"),
        "kind": kind,
        "targets": targets,
        "name": _bounded(manifest.name, LIMITS["maxNameLength"], "name"),
        "description": description,
        # author.name seulement : l'adresse eventuelle du manifeste n'est jamais recopiee.
        "author": _bounded(manifest.author.name, LIMITS["maxAuthorLength"], "author.name"),
        "license": _bounded(manifest.license, _MAX_LICENSE_LENGTH, "license"),
        # Affichage seulement : un module livre peut declarer plus de domaines
        # que le plafond du catalogue, on garde les premiers ; `domainsTotal`
        # dit combien il y en a vraiment (l'interface affiche « + N autres »).
        "domains": domains[:LIMITS["maxDomains"]],
        "domainsTotal": len(domains),
        "notice": _included_notice(manifest),
        **_data_fields(manifest),
        **_flags(manifest),
    }


def _module_dirs(parent: Path) -> list[Path]:
    """Sous-dossiers reels ayant un manifest.yaml, tries par nom. Les noms en
    « _ » ou « . » sont ignores, comme le fait le registre du moteur."""
    if not parent.is_dir():
        return []
    out: list[Path] = []
    for child in sorted(parent.iterdir(), key=lambda p: p.name):
        if child.name.startswith(("_", ".")):
            continue
        if _is_link(str(child)):
            if os.path.isfile(os.path.join(str(child), "manifest.yaml")):
                raise _Refused(f"{child.name}: lien symbolique ou jonction interdit")
            continue
        if child.is_dir() and (child / "manifest.yaml").is_file():
            out.append(child)
    return out


def _strings(value: Any) -> Any:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from _strings(v)


# ---------------------------------------------------- API

def build_index(market_dir: Optional[Path] = None,
                bundled_dir: Optional[Path] = None) -> dict[str, Any]:
    """Construit l'index (dict). Leve MarketIndexError avec toutes les causes."""
    market_dir = Path(market_dir) if market_dir is not None else DEFAULT_MARKET_DIR
    bundled_dir = Path(bundled_dir) if bundled_dir is not None else DEFAULT_BUNDLED_DIR
    errors: list[str] = []
    included: list[dict[str, Any]] = []
    modules: list[dict[str, Any]] = []

    def collect(parent: Path, label: str) -> list[Path]:
        try:
            return _module_dirs(parent)
        except _Refused as exc:
            errors.append(f"{label}/{exc}")
        except OSError as exc:
            errors.append(f"{label}: lecture impossible ({type(exc).__name__})")
        return []

    bundled_roots = collect(bundled_dir, "modules")
    for root in bundled_roots:
        try:
            included.append(_included_entry(root))
        except _Refused as exc:
            errors.append(f"modules/{root.name}: {exc}")
        except OSError as exc:
            errors.append(f"modules/{root.name}: lecture impossible ({type(exc).__name__})")
    # Un slug du Market ne doit jamais masquer un module livre : on compare au
    # slug declare ET au nom de dossier (sans tenir compte de la casse).
    bundled_slugs = {e["slug"] for e in included}
    bundled_names = {p.name.lower() for p in bundled_roots}

    for root in collect(market_dir, "market"):
        try:
            if root.name.lower() in bundled_names:
                raise _Refused(f"slug {root.name!r} deja pris par un module livre (cosint/modules)")
            modules.append(_market_entry(root, bundled_slugs))
        except _Refused as exc:
            errors.append(f"market/{root.name}: {exc}")
        except OSError as exc:
            errors.append(f"market/{root.name}: lecture impossible ({type(exc).__name__})")

    for label, entries in (("modules", included), ("market", modules)):
        seen: set[str] = set()
        for e in entries:
            if e["slug"] in seen:
                errors.append(f"{label}/{e['slug']}: slug en double")
            seen.add(e["slug"])
        if len(entries) > LIMITS["maxModules"]:
            errors.append(f"{label}: {len(entries)} modules, maximum {LIMITS['maxModules']}")
    # Aucune adresse dans le catalogue (ni e-mail d'auteur, ni exemple) :
    # tests/moduleMarketIndex.test.ts refuse tout « @ » dans index.json.
    for label, entries in (("modules", included), ("market", modules)):
        for e in entries:
            if any("@" in s for s in _strings(e)):
                errors.append(f"{label}/{e['slug']}: caractere « @ » interdit dans le catalogue "
                              f"(nom, description, notice, attribution, auteur, chemins)")
    if errors:
        raise MarketIndexError(errors)
    modules.sort(key=lambda e: e["slug"])
    included.sort(key=lambda e: e["slug"])
    return {"schema": 1, "modules": modules, "included": included}


def render_index(index: dict[str, Any]) -> str:
    """Texte exact de index.json (deterministe, LF, saut de ligne final)."""
    text = json.dumps(index, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    size = len(text.encode("utf-8"))
    if size > LIMITS["maxIndexBytes"]:
        raise MarketIndexError([f"index.json: {size} octets, maximum {LIMITS['maxIndexBytes']}"])
    return text


def index_path(market_dir: Optional[Path] = None) -> Path:
    return (Path(market_dir) if market_dir is not None else DEFAULT_MARKET_DIR) / INDEX_NAME


def is_up_to_date(market_dir: Optional[Path], text: str) -> bool:
    """Vrai ssi le fichier sur disque a EXACTEMENT les octets attendus."""
    try:
        return index_path(market_dir).read_bytes() == text.encode("utf-8")
    except OSError:
        return False
