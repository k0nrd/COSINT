"""core/registry.py — discovery & lazy loading of third-party modules.

Three-pass discovery (entry_points > MODULES_PATH walk > bundled), strict
(slug, version) collision detection, mandatory 4-phase admission gate BEFORE
any import, lazy scoped import at first load_module(), hot-reload under
UNIVERSAL_LOOKUP_DEV=1.

Never calls yaml.load unsafe: manifest.yaml is read by
core.manifest_yaml.load_manifest_file (SafeLoader with bounds: size, aliases,
merge keys). Never imports a candidate's module.py during the walk. sys.path
is scoped to the candidate directory only during the import call (defense
against planted json.py / config.py).

D04 : recompute tree_hash at load_module() and compare to admit record.
D26 : assert instance.SDK_API == manifest.api_version at instantiation.

Cout d'un candidat borne a la decouverte : taille mesuree avant le lint
(R006), temps du controle hors dossier embarque (R007) ; voir
_MAX_PY_FILE_BYTES et _admit_bounded.
"""
from __future__ import annotations

import hashlib
import importlib
import importlib.machinery
import importlib.metadata
import importlib.resources
import importlib.util
import json
import logging
import os
import re
import sys
import threading
import time
import types
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Iterable, Optional

from pydantic import ValidationError

from core.manifest_schema import ModuleManifest
from core.manifest_yaml import load_manifest_file
from core.module_base import BaseModule
from core.linter import NON_PROD_PACKAGES, SOURCE_SUFFIXES, LintIssue, lint_module
from core.probe import AdmissionVerdict, _compute_tree_hash, admit

log = logging.getLogger("universal_lookup.registry")

MODULE_API_VERSION = "1.0.0"
_SUPPORTED_MAJORS: frozenset[int] = frozenset({1})

ENV_MODULES_PATH = "UNIVERSAL_LOOKUP_MODULES_PATH"
ENV_DEV_MODE = "UNIVERSAL_LOOKUP_DEV"
EP_MODULES = "universal_lookup.modules"
EP_MANIFESTS = "universal_lookup.manifests"

_DISABLE_PATH = Path.home() / ".config" / "universal-lookup" / "modules.toml"


# Dossier modules/ embarque avec le paquet (resolu depuis __file__, JAMAIS cwd).
BUNDLED_MODULES_DIR = Path(__file__).resolve().parent.parent / "modules"


def env_modules_path() -> list[Path]:
    """Dossiers declares par UNIVERSAL_LOOKUP_MODULES_PATH (separateur os.pathsep)."""
    raw = os.environ.get(ENV_MODULES_PATH, "")
    return [Path(p).expanduser() for p in raw.split(os.pathsep) if p.strip()]


def _default_modules_path() -> list[Path]:
    return [BUNDLED_MODULES_DIR, *env_modules_path()]


class TrustTier(str, Enum):
    BUNDLED = "bundled"
    COMMUNITY_SIGNED = "community_signed"
    COMMUNITY = "community"
    LOCAL = "local"


_TIER_RANK = {
    TrustTier.LOCAL: 0,
    TrustTier.COMMUNITY: 1,
    TrustTier.COMMUNITY_SIGNED: 2,
    TrustTier.BUNDLED: 3,
}


class LoadState(str, Enum):
    DECLARED = "declared"
    LOADED = "loaded"
    FAILED = "failed"
    DISABLED = "disabled"


class Origin(str, Enum):
    ENTRY_POINT = "entry_point"
    FILESYSTEM = "filesystem"
    BUNDLED = "bundled"


class RegistryError(RuntimeError): pass
class CollisionError(RegistryError): pass
class UnknownModuleError(RegistryError): pass
class ApiVersionError(RegistryError): pass
class ModuleInvalidError(RegistryError): pass


@dataclass
class ModuleRecord:
    slug: str
    version: str
    manifest: ModuleManifest
    source_path: Path
    trust_tier: TrustTier
    origin: Origin
    tree_hash: str = ""
    manifest_mtime: float = 0.0
    entry_point_target: Optional[str] = None
    load_state: LoadState = LoadState.DECLARED
    import_error: Optional[str] = None
    instance: Optional[BaseModule] = field(default=None, repr=False)
    py_file_hashes: dict[str, str] = field(default_factory=dict)
    # Avertissements non bloquants (W010 tier ramene a local, S000...).
    issues: list[Any] = field(default_factory=list)

    @property
    def key(self) -> tuple[str, str]:
        return (self.slug, self.version)

    def display(self) -> str:
        return f"{self.slug}@{self.version} [{self.trust_tier.value}]"


def _api_in_window(declared: str) -> bool:
    try:
        return int(declared.split(".", 1)[0]) in _SUPPORTED_MAJORS
    except (ValueError, AttributeError, IndexError):
        return False


def _is_within(child: Path, parent: Path) -> bool:
    try:
        return child.is_relative_to(parent)
    except (ValueError, TypeError):
        return False


def _is_bundled_location(discovered_path: Path | None, source_path: Path) -> bool:
    """Vrai ssi le module vit REELLEMENT dans BUNDLED_MODULES_DIR.

    Double controle (defense symlink / jonction NTFS) :
      - chemin LEXICAL (absolu, non resolu) tel que decouvert : un lien place
        dans un dossier utilisateur et pointant vers modules/ echoue ici ;
      - chemin RESOLU (resolve()) : un lien place dans modules/ et pointant
        hors du dossier echoue ici.
    BUNDLED_MODULES_DIR est relu a chaque appel (monkeypatchable en test).
    """
    bundled = BUNDLED_MODULES_DIR
    try:
        bundled_resolved = bundled.resolve(strict=True)
        resolved = source_path.resolve(strict=True)
    except (OSError, RuntimeError):
        return False
    if not _is_within(resolved, bundled_resolved):
        return False
    lexical = Path(os.path.abspath(discovered_path if discovered_path is not None
                                   else source_path))
    bundled_lexical = Path(os.path.abspath(bundled))
    norm = lambda p: Path(os.path.normcase(str(p)))  # noqa: E731
    return (_is_within(norm(lexical), norm(bundled_lexical))
            or _is_within(norm(lexical), norm(bundled_resolved)))


def _tier_from_filesystem_root(root: Path) -> TrustTier:
    """Tout dossier du systeme de fichiers part au tier LOCAL (aucune
    verification de signature n'existe : rien ne peut monter plus haut)."""
    return TrustTier.LOCAL


def _sanitize_slug(raw: str) -> str:
    s = "".join(c if (c.isascii() and (c.isalnum() or c == "_")) else "_"
                for c in raw.lower())
    if not s or not s[0].isalpha():
        s = "m_" + s
    return s[:64] if len(s) >= 2 else (s + "_x")


@dataclass
class RefusedModule:
    """Module present sur disque mais refuse au gate (liste avec ses issues)."""
    slug: str
    name: str
    version: str
    kind: str
    targets: list[str]
    tier: str
    source_path: Path
    description: str
    author: str
    domains: list[str]
    issues: list[dict[str, Any]]
    # Licence SPDX declaree (cle `license` du contrat) ; None si illisible.
    license: Optional[str] = None
    # Nombre d'hotes DISTINCTS declares (cle `domains_total`) : `domains` est
    # coupee a _MAX_DOMAINS. None = len(domains).
    domains_total: Optional[int] = None
    # Avertissement OPSEC demande par le manifeste (cle `opsec_notice`, ecrite
    # seulement si vraie). `offline` n'est JAMAIS repris pour un module refuse :
    # c'est une promesse que seul un module admis au controle peut tenir.
    opsec_notice: bool = False


_VALID_KINDS = ("username", "email", "domain", "phone", "social", "breach", "image", "meta")

# Sortie bornee : `module list --format json` est lu par l'application, qui
# tue la CLI au-dela de 8 Mio de stdout (MODULE_LIMITS.maxStdoutBytes) et
# n'affiche alors plus aucun module. Un manifeste a alias YAML (50 domaines de
# 200 Ko) ou un module.py a milliers de lignes interdites ne doit pas suffire.
_MAX_ISSUES = 50          # problemes par entree, synthese R004 comprise
_MAX_ISSUE_TEXT = 500     # message et fichier d'un probleme
_MAX_DOMAINS = 50         # domaines distincts listes par entree (admise ou refusee)
_MAX_HOST = 253           # longueur maximale d'un nom d'hote
_MAX_VERSION = 64         # version affichee (le schema ne borne pas sa longueur)

# Liste ENTIERE bornee. L'application lit au plus 2000 entrees, garde les 500
# premiers slugs (MODULE_LIMITS.maxModules), puis retire les slugs « addon_ » ;
# elle tue la CLI au-dela de 8 Mio de stdout ou de 120 s, et n'affiche alors
# aucun module. Des dossiers hostiles (des centaines de manifestes d'une ligne,
# des entrees refusees de 100 Ko) ne doivent ni masquer les modules embarques
# ni vider la liste : embarques puis admis d'abord, refuses plafonnes, octets
# plafonnes, decouverte arretee apres un budget de temps.
_MAX_LISTED_ENTRIES = 500       # entrees de la liste, synthese comprise
_MAX_REFUSED_ENTRIES = 100      # entrees refusees listees (hors tier bundled)
_FULL_LIST_BYTES = 512 * 1024   # au-dela, une entree est reduite a son identite
_MAX_LIST_BYTES = 896 * 1024    # au-dela, une entree n'est plus listee
_DISCOVERY_BUDGET_S = 20.0      # au-dela, les dossiers non embarques restants
#                                 ne sont plus examines (marge pour le dernier
#                                 module commence, le dossier embarque et la
#                                 sortie avant les 120 s de l'application)
# Slug de l'entree de synthese : 41 caracteres, donc jamais le slug d'un module
# admis (schema : 40 au plus), mais valide pour l'application (64 au plus).
_HIDDEN_SLUG = "autres_dossiers_non_affiches_liste_bornee"

# Cout d'UN candidat. Le budget de temps n'agit qu'entre deux candidats, et le
# lint coute de moins d'1 s a 50 s par Mio de Python selon la forme du code :
# un seul module.py de 11 Mio faisait depasser les 120 s de l'application
# (liste vide). Deux bornes :
#   - taille mesuree AVANT le controle (os.scandir, rien n'est lu), pour tout
#     candidat : au-dela, refus R006 sans lint. Modules livres : 43 fichiers,
#     149 Ko de Python et 74 Ko pour un fichier au plus ; le Market plafonne un
#     module a 2 Mio ;
#   - temps du controle, hors dossier embarque : interrompu au-dela (R007).
#     Un import relatif est relu a chaque alias (`from .aide import x`) :
#     quelques Ko de code sous les bornes de taille suffisaient pour des
#     minutes de lint. Modules livres : 0,2 s au plus.
_MAX_PY_FILE_BYTES = 1024 * 1024        # un fichier .py / .pyw
_MAX_PY_TOTAL_BYTES = 2 * 1024 * 1024   # tous les .py / .pyw du module
_MAX_MODULE_FILES = 500                 # fichiers hors __pycache__, .git, .pytest_cache
_MAX_READ_BYTES = 64 * 1024 * 1024      # octets lus par le lint (sources, manifeste, data/)
_MAX_WALK_ENTRIES = 20_000              # entrees parcourues, dossiers ignores compris
_GATE_TIMEOUT_S = 10.0                  # controle d'un candidat hors dossier embarque...
_GATE_MIN_S = 2.0                       # ...jamais au-dela du budget restant, sauf ce
#                                         minimum : la decouverte entiere reste sous
#                                         _DISCOVERY_BUDGET_S + _GATE_MIN_S environ
_GATE_REFIRE_S = 0.05                   # temps depasse : interruption relancee tant que
_GATE_REFIRES = 100                     # le controle ne rend pas la main (5 s au plus)


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit - 3] + "..."


def _listed_domains(domains: Iterable[Any]) -> list[str]:
    """Hotes a lister : chaines distinctes (des alias YAML repetent sinon un
    meme hote des milliers de fois) d'au plus _MAX_HOST caracteres, au plus
    _MAX_DOMAINS. Le total est donne a part (_domains_total)."""
    out: list[str] = []
    seen: set[str] = set()
    for x in domains:
        if isinstance(x, str) and len(x) <= _MAX_HOST and x not in seen:
            seen.add(x)
            out.append(x)
            if len(out) >= _MAX_DOMAINS:
                break
    return out


def _domains_total(domains: Iterable[Any]) -> int:
    """Nombre d'hotes DISTINCTS declares (cle `domains_total`)."""
    return len({x for x in domains if isinstance(x, str)})


def _bound_issue(issue: Any) -> Optional[dict[str, Any]]:
    """Probleme au format du contrat {code, severity, message, file?, line?},
    chaque texte borne. None si ce n'est pas un dictionnaire."""
    if not isinstance(issue, dict):
        return None
    code, message, file = issue.get("code"), issue.get("message"), issue.get("file")
    out: dict[str, Any] = {
        "code": code[:40] if isinstance(code, str) and code else "?",
        "severity": "warning" if issue.get("severity") == "warning" else "error",
        "message": _clip(message, _MAX_ISSUE_TEXT) if isinstance(message, str) else "",
    }
    if isinstance(file, str) and file:
        out["file"] = _clip(file, _MAX_ISSUE_TEXT)
    line = issue.get("line")
    if isinstance(line, int) and not isinstance(line, bool) and 0 < line < 10**9:
        out["line"] = line
    return out


def _issue_severity(issue: Any) -> Any:
    if isinstance(issue, dict):
        return issue.get("severity")
    return getattr(issue, "severity", None)


def _bound_issues(issues: Iterable[Any], to_dict: Any = None) -> list[dict[str, Any]]:
    """Au plus _MAX_ISSUES problemes : les _MAX_ISSUES - 1 premiers (erreurs
    d'abord quand il faut couper), puis une synthese R004 « N autres
    problemes ». `to_dict` convertit un element (par exemple
    LintIssue.to_contract) : il n'est appele que sur ceux gardes.
    Idempotent : une liste deja bornee ressort identique."""
    items = list(issues)
    rest: list[Any] = []
    if len(items) > _MAX_ISSUES:
        items.sort(key=lambda i: _issue_severity(i) == "warning")  # tri stable
        items, rest = items[:_MAX_ISSUES - 1], items[_MAX_ISSUES - 1:]
    out = [b for b in (_bound_issue(to_dict(i) if to_dict is not None else i)
                       for i in items) if b is not None]
    if rest:
        out.append({
            "code": "R004",
            "severity": ("error" if any(_issue_severity(i) != "warning" for i in rest)
                         else "warning"),
            "message": f"{len(rest)} autres problemes non affiches (liste bornee)",
        })
    return out


def _refused_from_raw(raw: Any, source_path: Path, issues: list[dict[str, Any]]) -> RefusedModule:
    """Construit une entree « refused » au mieux depuis un manifeste brut.
    Tout champ repris du brut est borne (longueur, nombre d'elements)."""
    d = raw if isinstance(raw, dict) else {}

    def _s(v: Any, default: str = "", limit: int = 200) -> str:
        if not isinstance(v, (str, int, float)):
            return default
        try:
            text = str(v)
        except (ValueError, OverflowError):
            # Entier geant (`0xFFFF...` en YAML) : str() depasse la limite de
            # conversion int -> str et leverait hors de la decouverte.
            return default
        return text[:limit] if text.strip() else default

    slug = _sanitize_slug(_s(d.get("slug"), source_path.name, 64))
    kind = d.get("kind") if d.get("kind") in _VALID_KINDS else "meta"
    raw_targets = d.get("targets") if isinstance(d.get("targets"), list) else []
    # Sans doublon : au plus les 8 types connus, quelle que soit la liste brute.
    targets = list(dict.fromkeys(
        t for t in raw_targets if isinstance(t, str) and t in _VALID_KINDS))
    author = d.get("author")
    author_name = _s(author.get("name"), "", 120) if isinstance(author, dict) else ""
    scope = d.get("scope")
    raw_domains = (scope.get("domains")
                   if isinstance(scope, dict) and isinstance(scope.get("domains"), list)
                   else [])
    # Au plus 50 domaines distincts d'au plus 253 caracteres : des alias YAML
    # repetent sinon une chaine geante 50 fois. Les autres comptent dans
    # domains_total.
    domains = _listed_domains(raw_domains)
    # Manifeste brut, non admis au gate : il ne decide jamais du tier affiche,
    # toujours « local ».
    return RefusedModule(
        slug=slug, name=_s(d.get("name"), slug), version=_s(d.get("version"), "0.0.0", 40),
        kind=kind, targets=targets or [kind], tier="local", source_path=source_path,
        description=_s(d.get("description"), "", 500), author=author_name,
        domains=domains, issues=_bound_issues(issues),
        license=_s(d.get("license"), "", 64) or None,
        domains_total=_domains_total(raw_domains),
        opsec_notice=d.get("opsec_notice") is True,
    )


def _validation_text(exc: ValidationError) -> str:
    """Resume borne d'une ValidationError : nombre d'erreurs puis les trois
    premieres (emplacement, message), chacune coupee.

    Jamais str(exc) : pydantic y calcule le repr COMPLET de l'entree avant de
    le couper (un manifeste a alias de 1 Mo cite 1000 fois : 2,4 Go)."""
    try:
        total = exc.error_count()
        errs = exc.errors(include_url=False, include_input=False, include_context=False)
    except Exception:
        return type(exc).__name__
    parts = []
    for err in errs[:3]:
        loc = _clip(".".join(_clip(str(p), 60) for p in err.get("loc", ())[:8]), 100)
        msg = _clip(str(err.get("msg", "")), 200)
        parts.append(f"{loc}: {msg}" if loc else msg)
    return f"{total} erreur(s) de validation: " + "; ".join(parts)


def _exc_text(exc: BaseException) -> str:
    """Texte court d'une exception, sans jamais lever (str() peut echouer) et
    sans formater une ValidationError (voir _validation_text)."""
    try:
        if isinstance(exc, ValidationError):
            return f"{type(exc).__name__}: {_validation_text(exc)}"[:500]
        return f"{type(exc).__name__}: {exc}"[:500]
    except Exception:
        return type(exc).__name__


def _gate_error_issue(exc: BaseException) -> dict[str, Any]:
    """R003 : le controle d'un module a leve une exception imprevue ; le
    module est refuse, la decouverte continue."""
    return {"code": "R003", "severity": "error",
            "message": f"controle du module impossible: {_exc_text(exc)}"[:500]}


# ------------------------------------------------ cout d'un candidat borne

def _size_text(n: int) -> str:
    """Taille lisible et jamais arrondie vers le bas (1081344 -> "1056 Kio")."""
    if n < 10 * 1024 * 1024:
        return f"{-(-n // 1024)} Kio"
    return f"{-(-n // (1024 * 1024))} Mio"


def _size_issue(message: str, file: Optional[str] = None) -> dict[str, Any]:
    """R006 : candidat trop gros pour etre controle (refuse sans lint)."""
    issue: dict[str, Any] = {
        "code": "R006", "severity": "error",
        "message": _clip(f"module trop volumineux pour etre controle : {message}",
                         _MAX_ISSUE_TEXT),
    }
    if file:
        issue["file"] = _clip(file, 200)
    return issue


def _candidate_size_issue(root: Path) -> Optional[dict[str, Any]]:
    """Probleme R006 si le candidat depasse une borne de taille, None sinon.

    Mesure AVANT le controle, sans rien lire (os.scandir et tailles), arretee
    a la premiere borne depassee : au plus _MAX_WALK_ENTRIES entrees. Compte
    comme le linter lit : un dossier qu'il ignore (__pycache__, .git,
    .pytest_cache, sauf sous data/) ne compte que dans les entrees ; les
    octets lus sont ceux des sources (.py, .pyw), du manifeste et de data/.
    Liens et jonctions de dossier sont suivis : jamais moins que le linter."""
    entries = files = read_bytes = py_bytes = 0
    stack: list[tuple[str, tuple[str, ...], bool]] = [(str(root), (), False)]
    while stack:
        path, parts, ignored = stack.pop()
        try:
            listing = os.scandir(path)
        except OSError:
            continue
        with listing:
            for entry in listing:
                entries += 1
                if entries > _MAX_WALK_ENTRIES:
                    return _size_issue(
                        f"plus de {_MAX_WALK_ENTRIES} entrees dans son dossier")
                rel = (*parts, entry.name)
                in_data = len(rel) > 1 and rel[0].lower() == "data"
                try:
                    is_dir = entry.is_dir()
                except OSError:
                    continue
                if is_dir:
                    stack.append((entry.path, rel, ignored or (
                        entry.name in _UNLINTED_DIRS and not in_data)))
                    continue
                if ignored:
                    continue
                try:
                    if not entry.is_file():
                        continue
                    size = entry.stat().st_size
                except OSError:
                    continue
                files += 1
                if files > _MAX_MODULE_FILES:
                    return _size_issue(f"plus de {_MAX_MODULE_FILES} fichiers")
                is_py = Path(entry.name).suffix.lower() in SOURCE_SUFFIXES
                if is_py:
                    if size > _MAX_PY_FILE_BYTES:
                        return _size_issue(
                            f"{_size_text(size)} de Python dans un seul fichier "
                            f"(plafond {_size_text(_MAX_PY_FILE_BYTES)})", "/".join(rel))
                    py_bytes += size
                    if py_bytes > _MAX_PY_TOTAL_BYTES:
                        return _size_issue(
                            f"plus de {_size_text(_MAX_PY_TOTAL_BYTES)} de sources Python "
                            f"(.py, .pyw)")
                if (is_py or in_data
                        or (len(rel) == 1 and entry.name.lower() == "manifest.yaml")):
                    read_bytes += size
                    if read_bytes > _MAX_READ_BYTES:
                        return _size_issue(
                            f"plus de {_size_text(_MAX_READ_BYTES)} a lire au controle "
                            f"(sources, manifeste, data/)")
    return None


class _GateTimeout(BaseException):
    """Controle d'un candidat interrompu, temps epuise (R007). BaseException,
    comme KeyboardInterrupt : aucun `except Exception` ne l'avale."""


_async_exc: list[Any] = []  # [(ctypes, PyThreadState_SetAsyncExc) ou None]


def _async_exc_api() -> Any:
    """(ctypes, PyThreadState_SetAsyncExc) de CPython, resolu une fois dans le
    fil appelant ; None (autre interpreteur, ctypes absent) : le controle
    n'est alors pas interrompu, seules les bornes de taille s'appliquent."""
    if not _async_exc:
        try:
            import ctypes
            _async_exc.append((ctypes, ctypes.pythonapi.PyThreadState_SetAsyncExc))
        except Exception:
            _async_exc.append(None)
    return _async_exc[0]


def _set_async_exc(api: Any, ident: int, exc: Optional[type[BaseException]]) -> None:
    """Leve `exc` dans le fil `ident` a sa prochaine instruction Python ; None
    efface une exception levee ainsi et pas encore recue."""
    ctypes_mod, set_exc = api
    try:
        set_exc(ctypes_mod.c_ulong(ident),
                ctypes_mod.py_object(exc) if exc is not None else None)
    except Exception:
        pass


def _gate_time_limit(deadline: float) -> float:
    """Temps du controle d'un candidat hors dossier embarque : _GATE_TIMEOUT_S,
    jamais au-dela du budget restant de la decouverte, sauf _GATE_MIN_S."""
    return max(_GATE_MIN_S, min(_GATE_TIMEOUT_S, deadline - time.monotonic()))


def _unraisable_filter(previous: Any, swallowed: list[bool]) -> Any:
    """sys.unraisablehook pendant un controle borne : une _GateTimeout recue
    dans un __del__ ou un rappel weakref y est avalee par Python ; le tir
    suivant interrompt le controle. Rien sur stderr pour elle (comptee dans
    `swallowed`, journalisee apres le controle) ; toute autre exception passe
    au crochet precedent."""
    def hook(unraisable: Any) -> None:
        exc_type = getattr(unraisable, "exc_type", None)
        if isinstance(exc_type, type) and issubclass(exc_type, _GateTimeout):
            swallowed.append(True)
            return
        previous(unraisable)
    return hook


def _join_watcher(watcher: threading.Thread) -> None:
    """Attend la fin du guetteur ; rien a attendre s'il n'a pas demarre."""
    try:
        watcher.join()
    except RuntimeError:
        pass


def _admit_bounded(source_path: Path, limit: Optional[float]) -> AdmissionVerdict:
    """admit(source_path), interrompu par _GateTimeout au-dela de `limit`
    secondes (None : sans limite).

    Le lint est du Python pur, sans verrou ni cache partage : un fil guetteur
    leve _GateTimeout dans le fil appelant, qui la recoit a sa prochaine
    instruction Python (un appel C long, ast.parse d'un fichier, la retarde
    d'autant : borne par _MAX_PY_FILE_BYTES).

    Une exception recue dans un __del__ ou un rappel weakref (ramasse-miettes)
    est avalee par Python : le guetteur la relance toutes les _GATE_REFIRE_S,
    _GATE_REFIRES fois au plus, tant que le controle ne rend pas la main. Et
    un controle qui rend la main apres le temps limite est refuse quand meme
    (_GateTimeout) : jamais de verdict d'un controle hors delai.

    Jamais d'exception egaree apres coup. Le guetteur ne tire que tant que
    `stop` est tenu, et son dernier geste efface l'exception tiree et pas
    encore recue. stop.release() est le premier appel du bloc finally :
    aucune instruction avant lui ne peut recevoir l'exception. Apres lui, le
    guetteur tire au plus une fois encore : deux exceptions au plus (celle en
    attente, celle en vol), absorbees par les trois attentes imbriquees ;
    une fois le guetteur fini, plus rien ne peut etre leve."""
    api = _async_exc_api() if limit is not None else None
    if api is None or limit is None:
        return admit(source_path)
    wait_s = max(0.0, limit)
    ident = threading.get_ident()
    stop = threading.Lock()
    stop.acquire()
    fired: list[bool] = []
    swallowed: list[bool] = []

    def _watch() -> None:
        try:
            if stop.acquire(timeout=wait_s):
                return
            fired.append(True)
            for _ in range(1 + _GATE_REFIRES):
                _set_async_exc(api, ident, _GateTimeout)
                if stop.acquire(timeout=_GATE_REFIRE_S):
                    return
        finally:
            _set_async_exc(api, ident, None)

    watcher = threading.Thread(target=_watch, name="cosint-controle-borne", daemon=True)
    previous_hook = sys.unraisablehook
    hook = _unraisable_filter(previous_hook, swallowed)
    sys.unraisablehook = hook
    try:
        try:
            watcher.start()
        except RuntimeError:
            pass  # aucun fil disponible : controle sans limite de temps
        verdict = admit(source_path)
    finally:
        try:
            stop.release()
            _join_watcher(watcher)
        except _GateTimeout:
            try:
                _join_watcher(watcher)
            except _GateTimeout:
                _join_watcher(watcher)
        if sys.unraisablehook is hook:
            sys.unraisablehook = previous_hook
        if swallowed:
            log.debug("controle de %s : %d interruption(s) avalee(s) (__del__, rappel "
                      "weakref)", source_path.name, len(swallowed))
    if fired:
        raise _GateTimeout
    return verdict


# ----------------------------------------------- liste entiere bornee

def _json_size(entry: dict[str, Any]) -> int:
    """Octets de l'entree telle que `module list --format json` l'ecrit."""
    return len(json.dumps(entry, ensure_ascii=False).encode("utf-8", "surrogatepass"))


def _list_rank(entry: dict[str, Any]) -> tuple[Any, ...]:
    """Ordre de la liste : admis puis refuses ; dans chaque groupe le tier
    bundled d'abord, puis slug. L'application garde les 500 premiers slugs
    lus : des dossiers hostiles ne passent jamais devant les modules
    embarques (son choix entre deux modules de meme slug ne depend pas de
    l'ordre)."""
    return (entry["state"] != "declared", entry["trust_tier"] != "bundled",
            entry["slug"], entry["state"], entry["path"])


def _reduced_entry(entry: dict[str, Any]) -> dict[str, Any]:
    """Entree reduite a son identite (budget d'octets epuise) : le module
    reste liste, et utilisable s'il est admis, sans description, auteur,
    domaines ni detail des problemes."""
    out = dict(entry)
    out["name"] = _clip(entry["name"], 120)
    out["description"] = ""
    out["author"] = ""
    out["domains"] = []
    first = []
    for issue in entry["issues"][:1]:
        kept = dict(issue, message=_clip(issue["message"], 200))
        if "file" in kept:
            kept["file"] = _clip(kept["file"], 200)
        first.append(kept)
    out["issues"] = [*first, {
        "code": "R005",
        "severity": "warning" if entry["state"] == "declared" else "error",
        "message": "entree reduite : liste des modules bornee, details non affiches",
    }]
    return out


def _summary_entry(hidden: list[dict[str, Any]], cut_roots: list[Path]) -> dict[str, Any]:
    """Entree de synthese (refusee, code R005) : nombre d'entrees non listees
    et dossiers dont la decouverte a ete arretee."""
    parts = []
    if hidden:
        admitted = sum(1 for e in hidden if e["state"] == "declared")
        parts.append(
            f"{len(hidden)} autres dossiers de modules non affiches"
            + (f" (dont {admitted} admis)" if admitted else "")
            + f" : liste bornee a {_MAX_REFUSED_ENTRIES} modules refuses et "
              f"{_MAX_LIST_BYTES // 1024} Kio")
    if cut_roots:
        parts.append(
            f"decouverte arretee apres {_DISCOVERY_BUDGET_S:.0f} s : dossiers "
            f"suivants de {_clip(str(cut_roots[0]), 200)} non examines")
    name = (f"{len(hidden)} autres dossiers non affiches" if hidden
            else "dossiers de modules non examines")
    path = hidden[0]["path"] if hidden else str(cut_roots[0])
    return {
        "slug": _HIDDEN_SLUG,
        "name": name,
        "version": "0.0.0",
        "kind": "meta",
        "targets": ["meta"],
        "trust_tier": "local",
        "state": "refused",
        "path": path,
        "description": "Synthese du moteur : la liste des modules est bornee.",
        "author": "",
        "domains": [],
        "domains_total": 0,
        "license": None,
        "issues": [{"code": "R005", "severity": "error",
                    "message": _clip(" ; ".join(parts), _MAX_ISSUE_TEXT)}],
    }


def _bounded_list(entries: list[dict[str, Any]],
                  cut_roots: list[Path]) -> list[dict[str, Any]]:
    """Liste du contrat bornee dans son ensemble.

    Entrees triees par _list_rank. Le tier bundled (modules embarques, en
    nombre fini et sous notre controle) est toujours liste en entier. Les
    autres : au plus _MAX_REFUSED_ENTRIES refuses et _MAX_LISTED_ENTRIES
    entrees en tout ; listees en entier tant que la sortie reste sous
    _FULL_LIST_BYTES, puis reduites a leur identite, puis plus listees du
    tout au-dela de _MAX_LIST_BYTES. Ce qui n'est pas liste est annonce par
    une entree de synthese, comme l'arret de la decouverte."""
    entries.sort(key=_list_rank)
    out: list[dict[str, Any]] = []
    hidden: list[dict[str, Any]] = []
    total = 0
    refused_listed = 0
    for entry in entries:
        if entry["trust_tier"] != "bundled":
            refused = entry["state"] != "declared"
            if ((refused and refused_listed >= _MAX_REFUSED_ENTRIES)
                    or len(out) >= _MAX_LISTED_ENTRIES - 1):
                hidden.append(entry)
                continue
            size = _json_size(entry)
            if total + size > _FULL_LIST_BYTES:
                entry = _reduced_entry(entry)
                size = _json_size(entry)
            if total + size > _MAX_LIST_BYTES:
                hidden.append(entry)
                continue
            if refused:
                refused_listed += 1
        else:
            size = _json_size(entry)
        out.append(entry)
        total += size
    if hidden or cut_roots:
        log.warning("registry: %d entrees non listees (liste bornee), decouverte "
                    "arretee dans %d dossier(s) de modules", len(hidden), len(cut_roots))
        out.append(_summary_entry(hidden, cut_roots))
    return out


# -------------------------------------------------------------- Registry

class Registry:
    def __init__(self, *, min_trust_tier: TrustTier = TrustTier.LOCAL,
                 dev_mode: bool | None = None,
                 modules_path: list[Path] | None = None) -> None:
        self._records: dict[tuple[str, str], ModuleRecord] = {}
        self._refused: list[RefusedModule] = []
        self._lock = threading.RLock()
        self._min_trust_tier = min_trust_tier
        self._modules_path_override = (
            [Path(p).expanduser() for p in modules_path] if modules_path is not None else None
        )
        self._disabled: set[str] = self._read_disable_allowlist()
        self._dev_mode = (
            dev_mode if dev_mode is not None else
            os.environ.get(ENV_DEV_MODE, "").strip() not in ("", "0", "false", "False")
        )
        self._watch_thread: Optional[threading.Thread] = None
        self._watch_stop = threading.Event()
        # Budget de temps de la decouverte en cours, et dossiers de modules
        # dont l'examen a ete arrete faute de temps (voir _scan_modules_path).
        self._deadline = float("inf")
        self._cut_roots: list[Path] = []

    # ----- discovery

    def discover_modules(self) -> dict[tuple[str, str], ModuleRecord]:
        with self._lock:
            found: dict[tuple[str, str], ModuleRecord] = {}
            self._refused = []
            self._cut_roots = []
            self._deadline = time.monotonic() + _DISCOVERY_BUDGET_S
            scanned: list[ModuleRecord] = [
                *self._scan_entry_points(),
                *self._scan_modules_path(),
                *self._scan_bundled(),
            ]
            # Un slug embarque est reserve : un module d'un autre tier qui le
            # reprend (quelle que soit sa version, quel que soit l'ordre des
            # dossiers) est refuse R002 — il ne peut ni masquer le module
            # embarque dans la liste ni s'executer sous son nom.
            bundled_by_slug: dict[str, ModuleRecord] = {}
            for rec in scanned:
                if rec.trust_tier == TrustTier.BUNDLED:
                    bundled_by_slug.setdefault(rec.slug, rec)
            for rec in scanned:
                owner = bundled_by_slug.get(rec.slug)
                if (owner is not None and rec.trust_tier != TrustTier.BUNDLED
                        and owner.source_path != rec.source_path):
                    self._refuse_record(rec, "R002", (
                        f"slug reserve: '{rec.slug}' est le slug d'un module embarque "
                        f"({owner.slug}@{owner.version}) — renommer ce module"
                    ))
                    continue
                self._admit(found, rec)
            self._records = found
            if self._dev_mode and self._watch_thread is None:
                self._start_watcher()
            log.info("registry: %d modules admis, %d refuses (dev=%s)",
                     len(self._records), len(self._refused), self._dev_mode)
            return dict(self._records)

    @property
    def refused(self) -> list[RefusedModule]:
        with self._lock:
            return list(self._refused)

    def modules_roots(self) -> list[Path]:
        if self._modules_path_override is not None:
            roots = list(self._modules_path_override)
        else:
            roots = _default_modules_path()
        out: list[Path] = []
        seen: set[str] = set()
        for r in roots:
            try:
                key = os.path.normcase(str(r.resolve()))
            except OSError:
                key = os.path.normcase(str(r))
            if key not in seen:
                seen.add(key)
                out.append(r)
        return out

    def _scan_entry_points(self) -> Iterable[ModuleRecord]:
        try:
            manifest_eps = list(importlib.metadata.entry_points(group=EP_MANIFESTS))
            class_eps = {ep.name: ep for ep in
                         importlib.metadata.entry_points(group=EP_MODULES)}
        except Exception as exc:
            log.warning("entry_points scan failed: %s", exc)
            return []
        out: list[ModuleRecord] = []
        for ep in manifest_eps:
            try:
                pkg, sep, res = ep.value.partition(":")
                if not sep or not res:
                    log.warning("entry_point %r malforme: %r", ep.name, ep.value)
                    continue
                manifest_res = importlib.resources.files(pkg).joinpath(res)
                with importlib.resources.as_file(manifest_res) as mpath:
                    mpath = Path(mpath)
                    if not mpath.is_file():
                        continue
                    rec = self._build_record(
                        manifest_path=mpath, source_path=mpath.parent,
                        origin=Origin.ENTRY_POINT,
                        tier_hint=TrustTier.LOCAL,
                        entry_point_target=(
                            class_eps[ep.name].value if ep.name in class_eps else None
                        ),
                    )
                if rec is not None:
                    out.append(rec)
            except Exception as exc:
                log.error("entry_point %r refuse: %s", ep.name, _exc_text(exc))
        return out

    def _scan_modules_path(self) -> Iterable[ModuleRecord]:
        out: list[ModuleRecord] = []
        for root in self.modules_roots():
            if not root.is_dir():
                continue
            tier_hint = _tier_from_filesystem_root(root)
            # Le dossier embarque est toujours examine en entier ; un autre
            # dossier ne l'est plus une fois le budget de temps epuise (des
            # centaines de modules lourds feraient sinon depasser les 120 s
            # de l'application, qui n'afficherait plus aucun module).
            bundled_root = _is_bundled_location(root, root)
            for candidate in self._iter_module_dirs(root):
                if not bundled_root and time.monotonic() > self._deadline:
                    log.warning("decouverte arretee (budget de %.0f s epuise) : "
                                "dossiers suivants de %s non examines",
                                _DISCOVERY_BUDGET_S, _clip(str(root), _MAX_ISSUE_TEXT))
                    self._cut_roots.append(root)
                    break
                mp = candidate / "manifest.yaml"
                if not mp.is_file():
                    continue
                # Filet : une erreur imprevue sur UN candidat (manifeste
                # malforme, fichier disparu entre deux lectures...) refuse ce
                # module seul, jamais toute la decouverte.
                source = candidate
                try:
                    source = candidate.resolve()
                    rec = self._build_record(
                        manifest_path=mp, source_path=source,
                        origin=Origin.FILESYSTEM, tier_hint=tier_hint,
                        discovered_path=candidate,
                    )
                except Exception as exc:
                    log.error("module %s refuse (erreur imprevue): %s", candidate.name,
                              _exc_text(exc))
                    self._refuse(None, source, [_gate_error_issue(exc)])
                    continue
                if rec is not None:
                    out.append(rec)
        return out

    @staticmethod
    def _iter_module_dirs(root: Path) -> Iterable[Path]:
        try:
            children = sorted(root.iterdir())
        except OSError as exc:
            log.warning("cannot read %s: %s", root, exc)
            return
        for child in children:
            if (not child.is_dir() or child.name.startswith("_")
                    or child.name.startswith(".")):
                continue
            if (child / "manifest.yaml").is_file():
                yield child
                continue
            try:
                for grand in sorted(child.iterdir()):
                    if (grand.is_dir() and not grand.name.startswith("_")
                            and not grand.name.startswith(".")
                            and (grand / "manifest.yaml").is_file()):
                        yield grand
            except OSError:
                continue

    def _scan_bundled(self) -> Iterable[ModuleRecord]:
        try:
            root_res = importlib.resources.files("universal_lookup.modules")
        except (ModuleNotFoundError, ImportError, TypeError):
            return []
        out: list[ModuleRecord] = []
        try:
            kinds = list(root_res.iterdir())
        except (OSError, NotImplementedError) as exc:
            log.warning("bundled scan failed: %s", exc)
            return []
        for kind_res in kinds:
            if not kind_res.is_dir():
                continue
            for slug_res in kind_res.iterdir():
                if not slug_res.is_dir():
                    continue
                manifest_res = slug_res.joinpath("manifest.yaml")
                try:
                    with importlib.resources.as_file(manifest_res) as mpath:
                        mpath = Path(mpath)
                        if not mpath.is_file():
                            continue
                        rec = self._build_record(
                            manifest_path=mpath, source_path=mpath.parent,
                            origin=Origin.BUNDLED, tier_hint=TrustTier.LOCAL,
                        )
                    if rec is not None:
                        out.append(rec)
                except Exception as exc:
                    log.error("bundled %s refuse: %s", slug_res, _exc_text(exc))
        return out

    def _refuse(self, raw: Any, source_path: Path, issues: list[dict[str, Any]]) -> None:
        self._refused.append(_refused_from_raw(raw, source_path, issues))

    def _build_record(self, *, manifest_path: Path, source_path: Path,
                      origin: Origin, tier_hint: TrustTier,
                      entry_point_target: str | None = None,
                      discovered_path: Path | None = None) -> ModuleRecord | None:
        mf_file = "manifest.yaml"
        try:
            # SafeLoader borne (taille, alias, cles de fusion `<<`) : un
            # manifeste de 1,5 Ko a cles de fusion imbriquees coutait sinon
            # plus de 240 s. Refuse ici, il n'atteint jamais le gate.
            raw = load_manifest_file(manifest_path)
        except Exception as exc:
            log.warning("manifest %s illisible: %s", manifest_path, _exc_text(exc))
            self._refuse(None, source_path, [{
                "code": "L002", "severity": "error", "file": mf_file,
                "message": f"YAML invalide: {_exc_text(exc)}"[:500],
            }])
            return None
        # Manifeste BRUT, pas encore valide : le slug peut etre une liste, un
        # dictionnaire (non hachables : `in set` leverait TypeError et ferait
        # tomber toute la decouverte), un entier... Seule une chaine est
        # comparee a la liste des modules desactives ; tout le reste passe le
        # gate et y est refuse.
        raw_slug = raw.get("slug") if isinstance(raw, dict) else None
        if isinstance(raw_slug, str) and raw_slug in self._disabled:
            log.info("module %s skippe (disable allowlist)", raw_slug)
            return None
        # Taille mesuree AVANT le controle : un candidat trop gros est refuse
        # R006 sans etre linte (voir _MAX_PY_FILE_BYTES).
        size_issue = _candidate_size_issue(source_path)
        if size_issue is not None:
            log.warning("module %s refuse avant controle: %s", source_path.name,
                        size_issue["message"])
            self._refuse(raw, source_path, [size_issue])
            return None
        # Gate complet AVANT tout import : manifest + lint de tous les fichiers.
        # Une exception du gate refuse CE module (R003), pas la decouverte.
        # Hors dossier embarque, un controle trop long est interrompu (R007).
        limit = (None if _is_bundled_location(discovered_path, source_path)
                 else _gate_time_limit(self._deadline))
        try:
            verdict = _admit_bounded(source_path, limit)
        except _GateTimeout:
            log.warning("module %s : controle interrompu apres %.1f s",
                        source_path.name, limit or 0.0)
            self._refuse(raw, source_path, [{
                "code": "R007", "severity": "error",
                "message": f"controle du module interrompu apres {limit or 0.0:.1f} s "
                           f"(temps borne pour que la liste des modules reste lisible)",
            }])
            return None
        except Exception as exc:
            log.error("module %s : gate en erreur: %s", source_path.name, _exc_text(exc))
            self._refuse(raw, source_path, [_gate_error_issue(exc)])
            return None
        manifest = verdict.lint.manifest
        if not verdict.admitted or manifest is None:
            log.warning("module %s refuse au gate: %s", source_path.name,
                        [i.message[:_MAX_ISSUE_TEXT] for i in verdict.lint.errors[:3]])
            # Bornee AVANT conversion : to_contract resout un chemin par
            # probleme, et un module.py peut en porter des dizaines de milliers.
            lint_root = verdict.lint.module_path
            self._refuse(raw, source_path, _bound_issues(
                verdict.lint.issues, lambda i: i.to_contract(lint_root)))
            return None
        # Le slug VALIDE peut differer du brut (`slug: !!binary ...` devient une
        # chaine a la validation) : la liste des modules desactives s'applique
        # aussi a lui.
        if manifest.slug in self._disabled:
            log.info("module %s skippe (disable allowlist)", manifest.slug)
            return None
        if not _api_in_window(manifest.api_version):
            self._refuse(raw, source_path, [{
                "code": "L005", "severity": "error", "file": mf_file,
                "message": f"api_version={manifest.api_version} hors fenetre "
                           f"{sorted(_SUPPORTED_MAJORS)}",
            }])
            return None

        warnings = [i for i in verdict.lint.issues if i.severity == "warning"]
        # Trust tier : AUCUN manifeste ne peut se promouvoir au-dessus de LOCAL
        # sans preuve. Deux preuves seulement :
        #   - BUNDLED : le module vit REELLEMENT dans BUNDLED_MODULES_DIR (chemin
        #     resolu ET lexical, cf. _is_bundled_location) ET declare 'bundled' ;
        #   - signature verifiee (aucune verification n'existe encore).
        # Un module de modules/ qui declare 'local' reste 'local'.
        declared = manifest.trust_tier.value
        tier = tier_hint
        if declared != TrustTier.LOCAL.value:
            if (declared == TrustTier.BUNDLED.value
                    and _is_bundled_location(discovered_path, source_path)):
                tier = TrustTier.BUNDLED
            elif (verdict.signature_ok is True
                  and declared != TrustTier.BUNDLED.value):
                tier = TrustTier(declared)
            else:
                tier = TrustTier.LOCAL
                reason = ("hors du dossier modules/ embarque"
                          if declared == TrustTier.BUNDLED.value
                          else "sans signature verifiee")
                warnings.append(LintIssue(
                    "W010", str(manifest_path), 0, 0,
                    f"trust_tier '{declared}' declare {reason} — "
                    f"ramene a 'local'",
                ))
                # Re-validation sous le tier effectif : les exemptions reservees
                # a bundled (robots_override, >50 domaines) tombent. Partir du
                # manifeste VALIDE par le gate (celui dont l'empreinte entre
                # dans le tree hash), jamais de `raw` : lu une premiere fois
                # plus haut, il peut differer si le fichier change entre les
                # deux lectures. Mode python, pas "json" : les URL restent des
                # objets deja valides ; serialisees, elles seraient revalidees
                # sous leur forme normalisee (%C3%A9...), plus longue, et une
                # URL admise par le gate pourrait depasser 2083 caracteres.
                try:
                    clamped = manifest.model_dump()
                    clamped["trust_tier"] = TrustTier.LOCAL.value
                    manifest = ModuleManifest.model_validate(clamped)
                except Exception as exc:
                    # Jamais `{exc}` : voir _validation_text.
                    detail = (_validation_text(exc) if isinstance(exc, ValidationError)
                              else type(exc).__name__)
                    self._refuse(raw, source_path, _bound_issues(
                        [*warnings,
                         {"code": "L004", "severity": "error", "file": mf_file,
                          "message": f"manifeste invalide une fois ramene a 'local': {detail}"}],
                        lambda i: i if isinstance(i, dict) else i.to_contract(source_path)))
                    return None
        if _TIER_RANK[tier] < _TIER_RANK[self._min_trust_tier]:
            log.info("module %s@%s tier=%s < min=%s — skip",
                     manifest.slug, manifest.version,
                     tier.value, self._min_trust_tier.value)
            return None
        return ModuleRecord(
            slug=manifest.slug, version=manifest.version,
            manifest=manifest, source_path=source_path,
            trust_tier=tier, origin=origin,
            tree_hash=verdict.tree_hash,
            manifest_mtime=manifest_path.stat().st_mtime,
            entry_point_target=entry_point_target,
            py_file_hashes=dict(verdict.lint.py_file_hashes),
            issues=warnings,
        )

    def _admit(self, found: dict[tuple[str, str], ModuleRecord],
               rec: ModuleRecord) -> None:
        """Collision (slug, version) : le premier gagne, le second est liste
        refuse (plus de crash global)."""
        if rec.key in found:
            prior = found[rec.key]
            if prior.source_path == rec.source_path:
                return
            self._refuse_record(rec, "R001", (
                f"collision: {rec.slug}@{rec.version} deja declare par "
                f"{prior.source_path}"
            ))
            return
        found[rec.key] = rec

    def _refuse_record(self, rec: ModuleRecord, code: str, message: str) -> None:
        """Module admis au gate mais refuse par le registre (R001, R002)."""
        self._refused.append(RefusedModule(
            slug=rec.slug, name=rec.manifest.name,
            version=_clip(rec.version, _MAX_VERSION),
            kind=rec.manifest.kind.value,
            targets=list(dict.fromkeys(t.value for t in rec.manifest.targets)),
            tier=rec.trust_tier.value, source_path=rec.source_path,
            description=rec.manifest.description,
            author=rec.manifest.author.name,
            # Bornes de _refused_from_raw : un manifeste VALIDE admet 2000
            # alias d'un meme hote de 253 caracteres (514 Ko d'entree).
            domains=_listed_domains(rec.manifest.scope.domains),
            issues=_bound_issues([{"code": code, "severity": "error", "message": message}]),
            license=rec.manifest.license,
            domains_total=_domains_total(rec.manifest.scope.domains),
            opsec_notice=rec.manifest.opsec_notice is True,
        ))

    # ----- loading

    def load_module(self, name: str, version: str | None = None) -> BaseModule:
        with self._lock:
            rec = self._resolve(name, version)
            if rec.load_state == LoadState.LOADED and rec.instance is not None:
                return rec.instance
            try:
                instance = self._import_and_instantiate(rec)
            except Exception as exc:
                rec.load_state = LoadState.FAILED
                rec.import_error = _exc_text(exc)
                log.warning("load %s echoue: %s", rec.display(), rec.import_error)
                raise
            rec.instance = instance
            rec.load_state = LoadState.LOADED
            log.info("loaded %s depuis %s", rec.display(), rec.source_path)
            return instance

    def _resolve(self, name: str, version: str | None) -> ModuleRecord:
        candidates = [r for (s, _), r in self._records.items() if s == name]
        if not candidates:
            raise UnknownModuleError(f"module {name!r} absent du registry")
        if version is not None:
            exact = [r for r in candidates if r.version == version]
            if not exact:
                avail = ", ".join(sorted(r.version for r in candidates))
                raise UnknownModuleError(
                    f"module {name}@{version} introuvable (dispo: {avail})"
                )
            return exact[0]
        if len(candidates) > 1:
            avail = ", ".join(sorted(r.version for r in candidates))
            raise CollisionError(
                f"module {name!r} a plusieurs versions ({avail}) ; "
                f"pin explicite requis: load_module({name!r}, version='<x.y.z>')"
            )
        return candidates[0]

    def _import_and_instantiate(self, rec: ModuleRecord) -> BaseModule:
        # D04 : relint + recalcul du tree_hash avant execution. Mismatch = refus.
        fresh_report = lint_module(rec.source_path, scan_secrets=False)
        if not fresh_report.ok:
            raise ModuleInvalidError(
                f"{rec.display()}: lint refuse a load_module(): "
                f"{[i.message for i in fresh_report.errors[:3]]}"
            )
        fresh_hash = _compute_tree_hash(fresh_report)
        if fresh_hash != rec.tree_hash:
            raise ModuleInvalidError(
                f"{rec.display()}: tree_hash divergent "
                f"(admit={rec.tree_hash[:12]}... load={fresh_hash[:12]}...) "
                f"— TOCTOU detecte, re-admission requise"
            )
        return instantiate_module(rec.source_path, rec.manifest,
                                  expected_hashes=rec.py_file_hashes)

    # ----- CLI surface

    def contract_list(self) -> list[dict[str, Any]]:
        """Modules declares ET refuses, au format du contrat Electron
        (RawModuleInfo, voir src/shared/cosintModules.ts).

        `domains_total` : nombre d'hotes DISTINCTS declares, toujours present
        (la liste `domains` est coupee a _MAX_DOMAINS, ici ou par
        l'application).
        `opsec_notice` et `offline` : ecrits SEULEMENT quand ils sont vrais
        (`offline` jamais pour un module refuse).

        Liste bornee dans son ensemble (voir _bounded_list) : embarques, puis
        admis, puis refuses ; au plus _MAX_REFUSED_ENTRIES refuses et
        _MAX_LIST_BYTES octets ; une entree de synthese (slug _HIDDEN_SLUG,
        code R005) annonce ce qui n'est pas liste."""
        with self._lock:
            out: list[dict[str, Any]] = []
            for r in self._records.values():
                mf = r.manifest
                entry: dict[str, Any] = {
                    "slug": r.slug,
                    "name": mf.name,
                    "version": _clip(r.version, _MAX_VERSION),
                    "kind": mf.kind.value,
                    # Sans doublon (liste non bornee par le schema).
                    "targets": list(dict.fromkeys(t.value for t in mf.targets)),
                    "trust_tier": r.trust_tier.value,
                    "state": "declared",
                    "path": str(r.source_path),
                    "description": mf.description,
                    "author": mf.author.name,
                    # Un manifeste VALIDE admet 2000 alias d'un meme hote de
                    # 253 caracteres : sans borne, 514 Ko pour une entree.
                    "domains": _listed_domains(mf.scope.domains),
                    "domains_total": _domains_total(mf.scope.domains),
                    "license": mf.license,
                    "issues": _bound_issues(
                        r.issues, lambda i, root=r.source_path: (
                            i if isinstance(i, dict) else i.to_contract(root))),
                }
                if mf.opsec_notice is True:
                    entry["opsec_notice"] = True
                if mf.offline is True:
                    entry["offline"] = True
                out.append(entry)
            for x in self._refused:
                entry = {
                    "slug": x.slug,
                    "name": x.name,
                    "version": x.version,
                    "kind": x.kind,
                    "targets": list(x.targets),
                    "trust_tier": x.tier,
                    "state": "refused",
                    "path": str(x.source_path),
                    "description": x.description,
                    "author": x.author,
                    "domains": list(x.domains),
                    "domains_total": max(len(x.domains), x.domains_total or 0),
                    "license": x.license,
                    "issues": _bound_issues(x.issues),
                }
                if x.opsec_notice:
                    entry["opsec_notice"] = True
                out.append(entry)
            return _bounded_list(out, self._cut_roots)

    def cli_list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {
                    "slug": r.slug, "version": r.version,
                    "kind": r.manifest.kind.value,
                    "trust_tier": r.trust_tier.value,
                    "origin": r.origin.value,
                    "source_path": str(r.source_path),
                    "load_state": r.load_state.value,
                    "import_error": r.import_error,
                    "api_version": r.manifest.api_version,
                }
                for r in sorted(self._records.values(),
                                key=lambda r: (r.slug, r.version))
            ]

    def cli_info(self, slug: str) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {
                    "slug": r.slug, "version": r.version,
                    "trust_tier": r.trust_tier.value,
                    "origin": r.origin.value,
                    "source_path": str(r.source_path),
                    "load_state": r.load_state.value,
                    "import_error": r.import_error,
                    "tree_hash": r.tree_hash,
                    "manifest": r.manifest.model_dump(mode="json"),
                }
                for r in self._records.values() if r.slug == slug
            ]

    def cli_versions(self, slug: str) -> list[str]:
        with self._lock:
            return sorted(r.version for r in self._records.values() if r.slug == slug)

    def cli_enable(self, slug: str) -> None:
        with self._lock:
            self._disabled.discard(slug)
            self._write_disable_allowlist()

    def cli_disable(self, slug: str) -> None:
        with self._lock:
            self._disabled.add(slug)
            self._write_disable_allowlist()
            for key in [k for k in self._records if k[0] == slug]:
                popped = self._records.pop(key)
                popped.load_state = LoadState.DISABLED
                popped.instance = None

    # ----- disable allowlist

    @staticmethod
    def _read_disable_allowlist() -> set[str]:
        if not _DISABLE_PATH.is_file():
            return set()
        try:
            import tomllib
            with _DISABLE_PATH.open("rb") as fh:
                data = tomllib.load(fh)
            disabled = data.get("disabled", [])
            # Seules les chaines comptent : une entree d'un autre type (entier,
            # table, liste) est ignoree seule. Avant, str() d'un entier geant
            # levait et TOUTE la liste etait perdue (modules desactives
            # reactives sans le dire).
            return ({x for x in disabled if isinstance(x, str)}
                    if isinstance(disabled, list) else set())
        except Exception as exc:
            log.warning("cannot read %s: %s", _DISABLE_PATH, exc)
            return set()

    def _write_disable_allowlist(self) -> None:
        _DISABLE_PATH.parent.mkdir(parents=True, exist_ok=True)
        lines = ["# universal-lookup — disable allowlist", "disabled = ["]
        for slug in sorted(self._disabled):
            esc = slug.replace("\\", "\\\\").replace('"', '\\"')
            lines.append(f'  "{esc}",')
        lines.append("]")
        _DISABLE_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # ----- dev-mode hot reload (D04)

    def _start_watcher(self) -> None:
        def _loop() -> None:
            while not self._watch_stop.wait(timeout=5.0):
                try:
                    self._poll_mtimes()
                except Exception as exc:
                    log.warning("watcher tick failed: %s", _exc_text(exc))
        self._watch_thread = threading.Thread(
            target=_loop, name="ul-registry-watcher", daemon=True
        )
        self._watch_thread.start()

    def _poll_mtimes(self) -> None:
        with self._lock:
            dirty = False
            for rec in list(self._records.values()):
                # D04 : polling sur tous les .py du module, pas juste le manifest.
                watch = [rec.source_path / "manifest.yaml"]
                for rel in rec.py_file_hashes:
                    watch.append(rec.source_path / rel)
                changed = False
                for f in watch:
                    try:
                        mtime = f.stat().st_mtime
                    except OSError:
                        log.info("fichier disparu %s pour %s — drop", f, rec.display())
                        self._records.pop(rec.key, None)
                        dirty = True
                        changed = True
                        break
                    if f.name == "manifest.yaml" and mtime > rec.manifest_mtime:
                        changed = True
                if changed and rec.key in self._records:
                    log.info("mtime change pour %s — reload", rec.display())
                    self._records.pop(rec.key, None)
                    dirty = True
            if dirty:
                self.discover_modules()

    def shutdown(self) -> None:
        self._watch_stop.set()
        if self._watch_thread is not None:
            self._watch_thread.join(timeout=2.0)
            self._watch_thread = None


# ------------------------------------------------------------- chargement

def _isolated_sys_path(module_dir: Path) -> list[str]:
    """sys.path pendant l'import d'un module : son dossier en tete, puis le
    sys.path courant SANS le repertoire courant ('' / cwd) — stdlib, DLLs
    (Windows), site-packages et racine cosint restent disponibles (bs4,
    sqlite3, xml.etree fonctionnent)."""
    cwd = os.path.normcase(os.path.abspath(os.getcwd()))
    kept: list[str] = []
    for p in sys.path:
        if p in ("", "."):
            continue
        try:
            if os.path.normcase(os.path.abspath(p)) == cwd:
                continue
        except (OSError, ValueError):
            continue
        kept.append(p)
    return [str(module_dir), *kept]


# Fichiers propres d'un module : source verifiee, JAMAIS de bytecode.
#
# Un module admis importe ses propres fichiers par plusieurs routes : import
# relatif (`from . import aide`, `from .paquet import outil`), import absolu
# pendant son execution (`import aide` : son dossier est en tete de sys.path),
# sous-paquets, import paresseux plus tard dans run(). Le chargeur standard de
# Python lirait alors `__pycache__/aide.cpython-3XX.pyc` s'il existe : un .pyc
# "unchecked-hash", ou dont l'en-tete recopie la date et la taille du
# source, serait execute a la place de l'aide.py linte.
#
# Un crochet place en TETE de sys.path_hooks prend tout chemin situe sous la
# racine d'un module charge et y installe un FileFinder qui :
#   - ne cherche que les suffixes source (.py, .pyw) : ni .pyc, ni extension
#     (.pyd/.so), ni archive (un chemin qui n'est pas un dossier ne trouve
#     rien : jamais zipimport) ;
#   - lit chaque source une fois, compare son SHA-256 aux empreintes admises
#     par le gate (py_file_hashes) puis la compile : un fichier modifie ou
#     ajoute apres l'admission est refuse (TOCTOU entre relint et import) ;
#   - ne lit ni n'ecrit aucun .pyc ;
#   - refuse les sources rangees sous __pycache__, .git ou .pytest_cache,
#     que le linter ne lit pas ;
#   - en production (empreintes fournies), refuse aussi toute source rangee
#     sous un dossier tests/, fixtures/ ou cassettes/ (NON_PROD_PACKAGES du
#     linter), a la racine ou a n'importe quelle profondeur (`pkg/tests/x.py`),
#     quelle que soit la route.
# Les autres chemins (stdlib, site-packages, core) gardent le chargement
# standard : le crochet leve ImportError et Python passe au suivant.

# Paquet parent des modules charges (`cosint_loaded_modules.<slug>_<v>_<n>`).
_LOADED_PACKAGE = "cosint_loaded_modules"
# Dossiers que le linter ne lit pas : aucune source n'y est importable.
_UNLINTED_DIRS: frozenset[str] = frozenset({"__pycache__", ".git", ".pytest_cache"})
# Racine (absolue, normcase) -> empreintes admises ; None = pas de controle
# d'empreinte (harness core.sdk.testing, qui charge sans gate), mais toujours
# source seule. La derniere inscription d'une racine l'emporte.
_module_roots: dict[str, Optional[dict[str, str]]] = {}
_module_roots_lock = threading.Lock()


def _norm_path(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def _module_root_of(path: str) -> Optional[tuple[str, Optional[dict[str, str]]]]:
    """(racine, empreintes) du module charge le plus profond contenant `path`."""
    try:
        norm = _norm_path(path)
    except (TypeError, ValueError, OSError):
        return None
    with _module_roots_lock:
        roots = list(_module_roots.items())
    best: Optional[tuple[str, Optional[dict[str, str]]]] = None
    for root, hashes in roots:
        if norm == root or norm.startswith(root.rstrip(os.sep) + os.sep):
            if best is None or len(root) > len(best[0]):
                best = (root, hashes)
    return best


def _read_module_source(path: str) -> bytes:
    """Octets d'une source d'un module charge, verifies contre les empreintes
    admises. Leve ModuleInvalidError si la source n'est pas importable."""
    found = _module_root_of(path)
    if found is None:
        raise ModuleInvalidError(f"{path}: hors de la racine d'un module charge")
    root, hashes = found
    abs_path = os.path.abspath(path)
    # relpath compare les composants via normcase et garde la casse du fichier
    # (celle des cles de py_file_hashes).
    rel_os = os.path.relpath(abs_path, root)
    rel = rel_os.replace(os.sep, "/")
    if rel_os == os.pardir or rel_os.startswith(os.pardir + os.sep):
        raise ModuleInvalidError(f"{path}: hors de la racine d'un module charge")
    if any(part in _UNLINTED_DIRS
           for part in os.path.normcase(rel_os).split(os.sep)[:-1]):
        raise ModuleInvalidError(
            f"{rel}: source rangee dans un dossier jamais linte, import refuse")
    # Production (empreintes admises) : jamais le code de tests/, fixtures/ ou
    # cassettes/, a la racine comme a tout niveau (`pkg/tests/x.py`), la meme
    # regle que A013 du linter. tests/ de la racine est linte avec les regles
    # relachees des tests (gc, socket, core.*, attributs prives) ; `from .
    # import *` avec `__all__ = ["tests"]` l'importait sans qu'aucun import ne
    # le nomme. Le refus ne depend donc pas du linter : une faille de A013
    # ne suffit plus. Le harness de test (empreintes None) garde l'acces.
    # Les noms sont compares tels quels, comme le linter : `Tests/` n'est pas
    # `tests/` et suit les empreintes (code de production ordinaire, linte
    # comme tel) ; sans empreinte, il est refuse plus bas.
    if hashes is not None:
        interdit = next((p for p in rel.split("/")[:-1] if p in NON_PROD_PACKAGES), None)
        if interdit is not None:
            raise ModuleInvalidError(
                f"{_clip(rel, 200)}: code de {interdit}/ jamais importe en production, "
                f"import refuse")
    with open(abs_path, "rb") as fh:
        data = fh.read()
    if hashes is not None and hashlib.sha256(data).hexdigest() != hashes.get(rel):
        raise ModuleInvalidError(
            f"{rel}: source absente des empreintes admises ou modifiee depuis "
            f"l'admission (TOCTOU), import refuse")
    return data


def _source_text(data: bytes, label: str) -> str:
    """Texte d'une source tel que le linter le lit (UTF-8), a compiler a la
    place des octets.

    compile(octets) applique l'en-tete d'encodage PEP 263 ; compile(texte),
    comme ast.parse(texte) dans le linter, l'ignore. Avec
    `# -*- coding: unicode_escape -*-` (ou utf-7), la ligne
    `#\\u000aimport subprocess` n'est qu'un commentaire pour le linter mais
    devient du code une fois les octets decodes par ce codec : seul le texte
    lu par le linter doit etre execute. Le BOM UTF-8 eventuel est retire
    (sans effet sur le code)."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ModuleInvalidError(f"{label}: source non UTF-8, import refuse") from exc


class _ModuleSourceLoader(importlib.machinery.SourceFileLoader):
    """Chargeur des fichiers d'un module charge : compile la source verifiee,
    ne lit ni n'ecrit jamais de bytecode."""

    def get_code(self, fullname: str) -> Any:
        path = self.get_filename(fullname)
        text = _source_text(_read_module_source(path), path)
        return compile(text, path, "exec", dont_inherit=True)

    def path_stats(self, path: str) -> Any:
        # Ceinture : sans statistiques, SourceLoader n'utilise aucun cache.
        raise OSError("bytecode desactive pour les fichiers d'un module")

    def set_data(self, path: str, data: bytes, *, _mode: int = 0o666) -> None:
        return None


class _NoSourceFinder:
    """Chemin sous une racine de module qui n'est pas un dossier (archive
    .zip, fichier) : rien n'y est importable."""

    def find_spec(self, fullname: str, target: Any = None) -> None:
        return None

    def invalidate_caches(self) -> None:
        return None


def _provided_outside_modules(name: str) -> bool:
    """Vrai si le nom de tete `name` est un module de la stdlib, ou si le reste
    de sys.path (sans les racines de modules charges) le fournit."""
    if name in sys.stdlib_module_names:
        return True
    others = [p for p in sys.path
              if isinstance(p, str) and _module_root_of(p) is None]
    try:
        return importlib.machinery.PathFinder.find_spec(name, others) is not None
    except Exception:
        # Dans le doute, ne pas resoudre le nom dans le module (pas d'ombre).
        return True


class _ModuleRootFinder(importlib.machinery.FileFinder):
    """FileFinder de la RACINE d'un module charge (en tete de sys.path pendant
    l'execution de module.py).

    Un import absolu y enregistre un nom GLOBAL dans sys.modules : un module
    qui livrerait `json.py` ou `concurrent/futures.py` remplacerait, pour tout
    le processus, le vrai module encore non importe (et les modules charges
    ensuite recevraient le sien). Un nom de tete que la stdlib ou le reste de
    sys.path fournit n'est donc jamais resolu ici : find_spec renvoie None et
    Python passe au chemin suivant. Les noms pointes (imports relatifs
    `cosint_loaded_modules.<x>.json`, sous-modules) ne sont pas concernes."""

    def find_spec(self, fullname: str, target: Any = None) -> Any:
        if "." not in fullname and _provided_outside_modules(fullname):
            return None
        return super().find_spec(fullname, target)


def _module_path_hook(path: str) -> Any:
    """Crochet de sys.path_hooks : FileFinder source seule sous une racine de
    module charge ; ImportError ailleurs (le crochet suivant prend le relais)."""
    found = _module_root_of(path)
    if found is None:
        raise ImportError("hors des racines de modules charges")
    if not os.path.isdir(path):
        return _NoSourceFinder()
    details = (_ModuleSourceLoader, list(importlib.machinery.SOURCE_SUFFIXES))
    if _norm_path(path) == found[0]:
        return _ModuleRootFinder(path, details)
    return importlib.machinery.FileFinder(path, details)


def _register_module_root(source_path: Path,
                          hashes: Optional[dict[str, str]]) -> None:
    """Inscrit la racine d'un module avant son execution : crochet en tete de
    sys.path_hooks, finders deja en cache pour ce dossier oublies (un
    FileFinder standard mis en cache plus tot lirait encore les .pyc)."""
    root = _norm_path(str(source_path))
    prefix = root.rstrip(os.sep) + os.sep
    with _module_roots_lock:
        _module_roots[root] = dict(hashes) if hashes is not None else None
        hooks = sys.path_hooks
        if not hooks or hooks[0] is not _module_path_hook:
            while _module_path_hook in hooks:
                hooks.remove(_module_path_hook)
            hooks.insert(0, _module_path_hook)
        for key in list(sys.path_importer_cache):
            if not isinstance(key, str):
                continue
            try:
                norm = _norm_path(key)
            except (TypeError, ValueError, OSError):
                continue
            if norm == root or norm.startswith(prefix):
                sys.path_importer_cache.pop(key, None)
    if _LOADED_PACKAGE not in sys.modules:
        # Sans paquet parent, `from . import aide` echoue (ModuleNotFoundError
        # 'cosint_loaded_modules') APRES avoir execute l'aide : `__import__`
        # renvoie le paquet de tete et doit pouvoir le trouver. __path__ vide :
        # aucun fichier n'est cherche a ce niveau.
        pkg = types.ModuleType(_LOADED_PACKAGE)
        pkg.__spec__ = importlib.machinery.ModuleSpec(_LOADED_PACKAGE, None,
                                                      is_package=True)
        pkg.__path__ = []
        pkg.__package__ = _LOADED_PACKAGE
        sys.modules.setdefault(_LOADED_PACKAGE, pkg)


_load_counter = 0
_load_counter_lock = threading.Lock()


def instantiate_module(source_path: Path, manifest: ModuleManifest, *,
                       expected_hashes: Optional[dict[str, str]] = None) -> BaseModule:
    """Charge module.py (source verifiee, jamais de bytecode) et instancie Module.

    Le source est lu une fois, son hash compare a celui admis par le gate,
    puis compile/execute : pas de fenetre TOCTOU ni de .pyc piege pour
    module.py lui-meme. Les autres fichiers du module, quelle que soit la
    route d'import, passent par _ModuleSourceLoader (meme garantie, controle
    contre `expected_hashes` quand il est fourni).
    """
    global _load_counter
    src = source_path / "module.py"
    if not src.is_file():
        raise ModuleInvalidError(f"{manifest.slug}: module.py manquant a {src}")
    data = src.read_bytes()
    if expected_hashes is not None:
        if hashlib.sha256(data).hexdigest() != expected_hashes.get("module.py"):
            raise ModuleInvalidError(
                f"{manifest.slug}: module.py modifie depuis l'admission (TOCTOU)"
            )
    with _load_counter_lock:
        _load_counter += 1
        n = _load_counter
    version_tag = re.sub(r"[^0-9A-Za-z_]", "_", manifest.version)
    isolated_name = f"{_LOADED_PACKAGE}.{manifest.slug}_{version_tag}_{n}"
    # Racine inscrite AVANT l'execution : tout import de ses fichiers (pendant
    # l'exec ou plus tard dans run()) passe par le chargeur source seule.
    _register_module_root(source_path, expected_hashes)
    spec = importlib.util.spec_from_file_location(
        isolated_name, str(src),
        loader=_ModuleSourceLoader(isolated_name, str(src)),
        submodule_search_locations=[str(source_path)],
    )
    if spec is None:
        raise ModuleInvalidError(f"spec invalide pour {src}")
    py_mod = importlib.util.module_from_spec(spec)
    # Le texte, jamais les octets : voir _source_text (en-tete PEP 263).
    code = compile(_source_text(data, str(src)), str(src), "exec", dont_inherit=True)
    saved_path = sys.path[:]
    try:
        sys.path[:] = _isolated_sys_path(source_path)
        sys.modules[isolated_name] = py_mod
        try:
            exec(code, py_mod.__dict__)  # noqa: S102 — module admis par le gate
        except BaseException:
            sys.modules.pop(isolated_name, None)
            raise
    finally:
        sys.path[:] = saved_path

    cls = getattr(py_mod, "Module", None)
    if cls is None:
        raise ModuleInvalidError(f"{manifest.slug}: classe `Module` top-level manquante")
    if not isinstance(cls, type) or not issubclass(cls, BaseModule):
        raise ModuleInvalidError(
            f"{manifest.slug}: Module doit heriter de core.sdk.BaseModule"
        )
    instance: BaseModule = cls()

    # D26 : SDK_API doit matcher manifest.api_version.
    sdk_api = getattr(instance, "SDK_API", None) or getattr(cls, "_SDK_API", None)
    mf_major = manifest.api_version.split(".", 1)[0]
    sdk_major = (sdk_api or "0.0").split(".", 1)[0]
    if sdk_major != mf_major:
        raise ApiVersionError(
            f"{manifest.slug}: SDK_API={sdk_api} ne matche pas "
            f"manifest.api_version={manifest.api_version}"
        )

    # Injection manifest -> instance (jamais dupliquer en code). Une COPIE
    # profonde, jamais l'objet de l'appelant : les listes d'un manifeste
    # (pii_classes, scope.domains, config_schema...) restent modifiables, et un
    # setter `manifest` (ou un __setattr__) du module les elargirait sinon
    # dans le manifeste du registre, que l'engine lit ensuite pour le PII
    # gate et la liste des hotes autorises.
    # slug, version, kind, targets, legal_notice : valeurs immuables ou
    # copies, lues sur le manifeste de l'appelant (jamais remis au module).
    own = manifest.model_copy(deep=True)
    instance.manifest = own
    instance.slug = manifest.slug
    instance.version = manifest.version
    instance.kind = manifest.kind.value
    instance.targets = frozenset(k.value for k in manifest.targets)
    instance.rate = own.rate
    instance.legal_notice = dict(manifest.legal_notice)
    return instance


# ------------------------------------------------------------- singleton

_default_registry: Optional[Registry] = None
_default_lock = threading.Lock()


def get_default_registry() -> Registry:
    global _default_registry
    with _default_lock:
        if _default_registry is None:
            _default_registry = Registry()
            _default_registry.discover_modules()
        return _default_registry


def discover_modules() -> dict[tuple[str, str], ModuleRecord]:
    return get_default_registry().discover_modules()


def load_module(name: str, version: str | None = None) -> BaseModule:
    return get_default_registry().load_module(name, version)
