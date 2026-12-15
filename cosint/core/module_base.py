"""core/module_base.py — BaseModule + Context + exception hierarchy.

Surface publique re-exportee par core/sdk/__init__.py :

    from core.sdk import (
        BaseModule, Context, ProbeContext, Target, Finding,
        HealthStatus, ModuleStatus,
        BlockedByTarget, BlockedReason, TransientError,
        FatalModuleError, ConfigMissingError, ModuleError,
        Blocked, Degraded,  # alias retro-compat
    )

Implemente :
  - Hierarchie d'exceptions (Blocked/Transient/Fatal/ConfigMissing)
  - Target + Finding frozen avec invariants stricts (D16)
  - Context capability-gated (frozen-by-API, read-only cote module, D23)
  - BaseModule context manager + hooks + SDK_API property read-only (D26)
  - Classes Target, Finding et Context scellees (attribut de CLASSE en lecture
    seule), descripteurs de slots captures a l'import (relecture par l'engine)
    et restauration des classes du SDK par l'engine (restore_sdk_classes).
  - BaseModule et les Enum du SDK (ModuleStatus, BlockedReason, HealthStatus)
    scelles aussi ; membres d'Enum en lecture seule. L'engine et la CLI ne
    lisent jamais `.value` d'un membre : texte releve a l'import, par
    identite (status_text, reason_text). Les hooks de BaseModule appeles par
    l'engine sont ceux releves a l'import (sdk_hook).
  - Ecriture JSON propre (json_text), construite a l'import sur les seules
    fonctions natives : un module qui remplace json.dumps, JSONEncoder ou
    json.encoder ne change ni le rapport ni la valeur d'un Finding.
"""
from __future__ import annotations

import abc
import hashlib
import math
import re
import threading
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import Enum
from json.encoder import encode_basestring as _json_str
from pathlib import Path
from types import MappingProxyType
from typing import (
    Any,
    Callable,
    ClassVar,
    Iterator,
    Mapping,
    Optional,
    Protocol,
)

from core.manifest_schema import SEMVER_PATTERN, SLUG_RE


# Classes du SDK scellees : leur metaclasse (_SdkClassMeta, _SdkModuleMeta,
# _SdkEnumMeta) refuse d'y affecter ou d'y supprimer un attribut de CLASSE
# (`type(f).field = property(...)`, `setattr(Target, "value", ...)`,
# `del Finding.source`, `k.probe = ...` sur BaseModule) des qu'elles figurent
# ici, c'est-a-dire apres leur definition complete. Un module ne detourne plus
# ainsi les Finding, Target, hooks ou statuts des autres modules. Barriere, pas
# bac a sable : `type.__setattr__(cls, ...)` passe outre ; l'engine relit alors
# par les descripteurs, hooks et textes captures plus bas et restaure les
# classes (restore_sdk_classes). Les sous-classes (non scellees) restent
# modifiables.
_SEALED_CLASSES: set[type] = set()


class _SdkEnumMeta(type(Enum)):  # type: ignore[misc]
    """Metaclasse des Enum du SDK (voir _SEALED_CLASSES) : `k.value =
    property(...)`, `k._missing_ = ...` ou `del k.X` levent AttributeError
    une fois la classe scellee."""

    def __setattr__(cls, name: str, value: Any) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        super().__setattr__(name, value)

    def __delattr__(cls, name: str) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        super().__delattr__(name)


def _membre_setattr(self: Any, name: str, value: Any) -> None:
    """Membre d'un Enum du SDK en lecture seule une fois la classe scellee
    (`ModuleStatus.OK._value_ = "blocked"` leve AttributeError). Enum ne
    pose les attributs d'un membre qu'a la creation de la classe."""
    if type(self) in _SEALED_CLASSES:
        raise AttributeError(f"{type(self).__name__} : membre en lecture seule ({name!r})")
    object.__setattr__(self, name, value)


def _membre_delattr(self: Any, name: str) -> None:
    if type(self) in _SEALED_CLASSES:
        raise AttributeError(f"{type(self).__name__} : membre en lecture seule ({name!r})")
    object.__delattr__(self, name)


# ============================================================ exceptions

class BlockedReason(str, Enum, metaclass=_SdkEnumMeta):
    __setattr__ = _membre_setattr
    __delattr__ = _membre_delattr

    CAPTCHA = "captcha"
    CLOUDFLARE = "cloudflare"
    RATE_LIMIT = "rate_limit"
    ROBOTS_DISALLOW = "robots_disallow"
    WALL_403 = "wall_403"
    LOGIN_REQUIRED = "login_required"


class ModuleStatus(str, Enum, metaclass=_SdkEnumMeta):
    __setattr__ = _membre_setattr
    __delattr__ = _membre_delattr

    OK = "ok"
    EMPTY = "empty"
    DEGRADED = "degraded"
    BLOCKED = "blocked"
    ERROR = "error"
    CANCELLED = "cancelled"


class HealthStatus(str, Enum, metaclass=_SdkEnumMeta):
    __setattr__ = _membre_setattr
    __delattr__ = _membre_delattr

    OK = "ok"
    DEGRADED = "degraded"
    BLOCKED = "blocked"
    UNREACHABLE = "unreachable"


_SEALED_CLASSES.update((BlockedReason, ModuleStatus, HealthStatus))


def _enum_texts(cls: Any) -> Mapping[int, tuple[Any, str]]:
    """{id(membre): (membre, texte)} : texte = charge str du membre (immuable,
    celle de `str.__str__`), relevee a l'import. Indexee par identite : ni
    `_value_` ni `_name_` (ni le hash d'un membre, qui en depend) n'y jouent."""
    return MappingProxyType({id(m): (m, str.__str__(m)) for m in cls.__members__.values()})


_STATUS_TEXTS = _enum_texts(ModuleStatus)
_REASON_TEXTS = _enum_texts(BlockedReason)
_HEALTH_TEXTS = _enum_texts(HealthStatus)


def _enum_text(table: Mapping[int, tuple[Any, str]], member: Any, default: Any) -> Any:
    entry = table.get(id(member))
    return entry[1] if entry is not None and entry[0] is member else default


def status_text(status: Any, default: Any = "error") -> Any:
    """Texte d'un membre de ModuleStatus ("ok", "blocked"...), releve a
    l'import ; `default` pour tout autre objet. Jamais `.value`, qu'un
    membre reecrit (`_value_`) ou une classe modifiee ferait mentir."""
    return _enum_text(_STATUS_TEXTS, status, default)


def reason_text(reason: Any, default: Any = None) -> Any:
    """Texte d'un membre de BlockedReason, releve a l'import (voir status_text)."""
    return _enum_text(_REASON_TEXTS, reason, default)


def health_text(health: Any, default: Any = None) -> Any:
    """Texte d'un membre de HealthStatus, releve a l'import (voir status_text)."""
    return _enum_text(_HEALTH_TEXTS, health, default)


class ModuleError(Exception):
    status: ModuleStatus = ModuleStatus.ERROR
    exit_code: int = 2

    def to_dict(self) -> dict:
        return {
            "type": type(self).__name__,
            "status": status_text(self.status),
            "message": str(self),
        }


class BlockedByTarget(ModuleError):
    status = ModuleStatus.BLOCKED
    exit_code = 10

    def __init__(self, reason: BlockedReason, detail: str = "") -> None:
        if not isinstance(reason, BlockedReason):
            raise TypeError("reason doit etre un membre de BlockedReason")
        self.reason: BlockedReason = reason
        self.detail: str = detail
        text = reason_text(reason, str.__str__(reason))
        super().__init__(f"{text}: {detail}" if detail else text)

    def to_dict(self) -> dict:
        d = super().to_dict()
        d["reason"] = reason_text(self.reason)
        d["detail"] = self.detail
        return d


class TransientError(ModuleError):
    status = ModuleStatus.DEGRADED
    exit_code = 11

    def __init__(self, message: str, retry_after_s: Optional[float] = None) -> None:
        self.retry_after_s: Optional[float] = retry_after_s
        super().__init__(message)


class FatalModuleError(ModuleError):
    status = ModuleStatus.ERROR
    exit_code = 12


class ModuleCancelled(ModuleError):
    """Annulation demandee par l'engine (timeout ou cancel). Jamais
    KeyboardInterrupt : l'engine doit pouvoir la ranger proprement."""
    status = ModuleStatus.CANCELLED
    exit_code = 14


class ConfigMissingError(ModuleError):
    status = ModuleStatus.ERROR
    exit_code = 13

    def __init__(self, key: str) -> None:
        self.key: str = key
        super().__init__(f"cle de configuration manquante: {key!r}")


# Alias retro-compat (fiverr_osint v4.1 style).
Blocked = BlockedByTarget
Degraded = TransientError


# =============================================================== models

_RGPD_BASES: frozenset[str] = frozenset({
    "donnee publique volontairement publiee",
    "metadonnee technique",
    "corroboration multi-sources",
})

# Source = "<slug>@<version>", construite sur les motifs memes du manifeste
# (core/manifest_schema.py) : toute version admise par le manifeste, pre-version
# et build compris (1.0.0-rc-1, 1.0.0-beta+build.5), est tamponnable. Lue avec
# fullmatch : pas de saut de ligne final (que le manifeste refuse aussi).
_SOURCE_RE = re.compile(
    "^" + SLUG_RE.pattern.removeprefix("^").removesuffix("$")
    + "@" + SEMVER_PATTERN.removeprefix("^")
)
# Regle d'avant la v2.0 (lue avec match) : encore admise A LA CONSTRUCTION d'un
# Finding (`x_mod@01.0.0`, `x_mod@1.0.0-a_b`...), pour ne casser aucun module
# tiers. Sans effet sur le rapport : l'engine tamponne toujours slug@version.
_LEGACY_SOURCE_RE = re.compile(r"^[a-z0-9_]{3,40}@\d+\.\d+\.\d+([-+][\w.]+)?$")


def _source_ok(source: str) -> bool:
    return bool(_SOURCE_RE.fullmatch(source) or _LEGACY_SOURCE_RE.match(source))


# Verdict facultatif d'un resultat (contre-verification du module) :
# "" = pas de verdict (cas de tous les modules sans contre-verification).
# Le rapport n'ecrit la cle `verification` que si elle est non vide.
VERIFICATION_STATES: frozenset[str] = frozenset({"", "confirmed", "doubtful", "unchecked"})


class _SdkClassMeta(type):
    """Metaclasse de Target, Finding et Context (voir _SEALED_CLASSES, plus
    haut) : scellees apres leur decorateur @dataclass."""

    def __setattr__(cls, name: str, value: Any) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        type.__setattr__(cls, name, value)

    def __delattr__(cls, name: str) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        type.__delattr__(cls, name)


def target_hash(kind: str, value: str) -> str:
    """Empreinte d'une cible (Target.hash et correlations)."""
    return hashlib.sha256(f"{kind}:{value.lower()}".encode()).hexdigest()[:16]


@dataclass(frozen=True, slots=True)
class Target(metaclass=_SdkClassMeta):
    kind: str
    value: str
    locale: str = "fr"
    hints: Mapping[str, str] = field(default_factory=dict)

    def hash(self) -> str:
        return target_hash(self.kind, self.value)


def _check_finding_values(confidence: Any, verification: Any, breakdown: Any,
                          rgpd_basis: Any, source: Any, fetched_at: Any,
                          raw_evidence: Any) -> None:
    """Invariants d'un Finding (D16), pour Finding.__post_init__ et pour les
    valeurs que l'engine fige au controle. ValueError si l'un n'est pas tenu."""
    if not 0.0 <= confidence <= 1.0:
        raise ValueError(f"confidence hors [0,1]: {confidence!r}")
    if not isinstance(verification, str) or verification not in VERIFICATION_STATES:
        raise ValueError(
            f"verification illegale: {verification!r}. "
            f"Valeurs permises: {sorted(VERIFICATION_STATES)}"
        )
    # D16 : confidence > 0.5 oblige un breakdown non-vide.
    if confidence > 0.5 and not breakdown:
        raise ValueError(
            "confidence > 0.5 exige un confidence_breakdown non-vide"
        )
    if rgpd_basis not in _RGPD_BASES:
        raise ValueError(
            f"rgpd_basis illegale: {rgpd_basis!r}. "
            f"Valeurs permises: {sorted(_RGPD_BASES)}"
        )
    if source and not _source_ok(source):
        raise ValueError(f"source doit matcher 'slug@semver', recu {source!r}")
    if fetched_at.tzinfo is None:
        raise ValueError("fetched_at doit etre tz-aware (UTC)")
    if not raw_evidence or len(raw_evidence) != 16:
        raise ValueError("raw_evidence doit etre un SHA256 tronque 16 hex")
    total = sum(breakdown.values())
    if breakdown and not 0.0 <= total <= 1.0 + 1e-9:
        raise ValueError(
            f"confidence_breakdown: somme hors [0,1] ({total:.4f})"
        )


@dataclass(frozen=True, slots=True)
class Finding(metaclass=_SdkClassMeta):
    site: str
    url: str
    field: str
    value: str
    confidence: float
    source: str
    fetched_at: datetime
    raw_evidence: str
    confidence_breakdown: Mapping[str, float] = field(default_factory=dict)
    rgpd_basis: str = "donnee publique volontairement publiee"
    redactable_fields: tuple[str, ...] = ()
    # Facultatif (cosint 0.4.0, api_version inchangee) : "confirmed" (la
    # contre-verification a confirme), "doubtful" (elle a contredit),
    # "unchecked" (elle n'a pas pu conclure), "" (aucun verdict).
    verification: str = ""

    def __post_init__(self) -> None:
        # Source : regle du manifeste ou regle d'avant la v2.0 (_source_ok).
        _check_finding_values(self.confidence, self.verification,
                              self.confidence_breakdown, self.rgpd_basis, self.source,
                              self.fetched_at, self.raw_evidence)

    @staticmethod
    def evidence_hash(payload: bytes) -> str:
        return hashlib.sha256(payload).hexdigest()[:16]

    def stamped(self, source: str) -> "Finding":
        return replace(self, source=source)

    def redact(self) -> "Finding":
        if self.field in self.redactable_fields:
            return replace(self, value="[redacted]")
        return self


_SEALED_CLASSES.update((Target, Finding))

# Descripteurs des slots de Finding et de Target, captures a la definition des
# classes (avant tout code de module). member_descriptor est un type natif non
# modifiable : relire par eux ignore tout attribut de classe remplace depuis
# (`type.__setattr__(Finding, "field", property(...))`).
_FINDING_SLOTS: Mapping[str, Any] = MappingProxyType(
    {name: Finding.__dict__[name] for name in Finding.__slots__})
_TARGET_SLOTS: Mapping[str, Any] = MappingProxyType(
    {name: Target.__dict__[name] for name in Target.__slots__})


def finding_values(f: Finding) -> dict[str, Any]:
    """Valeurs des slots de `f` (instance de Finding), relues par les
    descripteurs captures a l'import. AttributeError si un slot n'est pas pose
    (Finding incomplet ou modifie apres sa construction), TypeError si `f`
    n'est pas un Finding."""
    return {name: slot.__get__(f, Finding) for name, slot in _FINDING_SLOTS.items()}


def exact_str(value: Any) -> Any:
    """Un str exact pour toute sous-classe de str (sa vraie valeur, celle
    qu'ecrit le rapport) ; toute autre valeur rendue telle quelle."""
    if type(value) is not str and isinstance(value, str):
        return str.__str__(value)
    return value


# ------------------------------------------------------- ecriture JSON propre

# Fonctions natives relevees a l'import, avant tout code de module :
# _json_str est l'encodeur de chaine C de la bibliotheque standard (celui de
# json.dumps(ensure_ascii=False)). Remplacer ensuite json.dumps, JSONEncoder ou
# un attribut de json.encoder ne change rien ici.
_FLOAT_REPR = float.__repr__
_INT_REPR = int.__repr__
_DICT_ITEMS = dict.items
_LIST_ITER = list.__iter__
_TUPLE_ITER = tuple.__iter__
_INF = float("inf")


def _json_float(o: float) -> str:
    if o != o:
        return "NaN"
    if o == _INF:
        return "Infinity"
    if o == -_INF:
        return "-Infinity"
    return _FLOAT_REPR(o)


def _json_key(k: Any) -> str:
    """Cle d'objet JSON, convertie comme json.dumps (str, float, bool, None,
    int ; TypeError pour le reste)."""
    if isinstance(k, str):
        return str.__str__(k)
    if isinstance(k, float):
        return _json_float(float.__float__(k))
    if k is True:
        return "true"
    if k is False:
        return "false"
    if k is None:
        return "null"
    if isinstance(k, int):
        return _INT_REPR(k)
    raise TypeError(f"keys must be str, int, float, bool or None, not {type(k).__name__}")


def _json_parts(o: Any, out: list[str], indent: Optional[str], sep: str,
                level: int, markers: set[int]) -> None:
    if isinstance(o, str):
        out.append(_json_str(str.__str__(o)))
        return
    if o is None:
        out.append("null")
        return
    if o is True:
        out.append("true")
        return
    if o is False:
        out.append("false")
        return
    if isinstance(o, int):
        out.append(_INT_REPR(o))
        return
    if isinstance(o, float):
        out.append(_json_float(float.__float__(o)))
        return
    if isinstance(o, (list, tuple, dict)):
        if id(o) in markers:
            raise ValueError("Circular reference detected")
        markers.add(id(o))
        if isinstance(o, dict):
            items: Any = list(_DICT_ITEMS(o))
            opening, closing = "{", "}"
        else:
            items = list(_LIST_ITER(o) if isinstance(o, list) else _TUPLE_ITER(o))
            opening, closing = "[", "]"
        if not items:
            out.append(opening + closing)
        else:
            out.append(opening)
            if indent is not None:
                level += 1
                newline = "\n" + indent * level
                out.append(newline)
                item_sep = sep + newline
            else:
                item_sep = sep
            for i, item in enumerate(items):
                if i:
                    out.append(item_sep)
                if opening == "{":
                    out.append(_json_str(_json_key(item[0])))
                    out.append(": ")
                    item = item[1]
                _json_parts(item, out, indent, sep, level, markers)
            if indent is not None:
                out.append("\n" + indent * (level - 1))
            out.append(closing)
        markers.discard(id(o))
        return
    # Comme json.dumps(default=str) : tout autre objet est ecrit par str().
    _json_parts(exact_str(str(o)), out, indent, sep, level, markers)


def json_text(obj: Any, *, indent: Optional[int] = None) -> str:
    """Texte JSON de `obj`, identique a json.dumps(obj, ensure_ascii=False,
    indent=indent, default=str) pour des valeurs simples (dict, list, tuple,
    str, int, float, bool, None), mais ecrit par ce module seul : sous-classes
    lues par leur vraie valeur (dict.items, list.__iter__...), aucune fonction
    de json ni de json.encoder rappelee apres l'import."""
    out: list[str] = []
    _json_parts(obj, out, None if indent is None else " " * indent,
                ", " if indent is None else ",", 0, set())
    return "".join(out)


def plain_value(value: Any) -> Any:
    """Valeur figee pour un rapport : str, int, float fini, bool ou None
    EXACTS. Une sous-classe est ramenee a sa vraie valeur ; une liste, un
    tuple ou un dict est ecrit en texte JSON (json_text) ; tout autre objet
    (et un flottant non fini, que JSON ne sait pas lire) est converti par
    str() ICI, jamais au moment d'ecrire le rapport."""
    kind = type(value)
    if value is None or kind is bool or kind is int:
        return value
    if kind is float:
        return value if math.isfinite(value) else str(value)
    if isinstance(value, str):
        return str.__str__(value)
    if isinstance(value, int):
        return int.__int__(value)
    if isinstance(value, float):
        return plain_value(float.__float__(value))
    if isinstance(value, (list, tuple, dict)):
        try:
            return json_text(value)
        except (TypeError, ValueError, RecursionError):
            pass  # cle non JSON, reference circulaire... : str() ci-dessous
    return exact_str(str(value))


def target_values(t: Target) -> tuple[Any, Any, Any, Mapping[str, Any]]:
    """(kind, value, locale, hints) de `t`, relus par les descripteurs captures
    a l'import ; str exacts et hints recopies (MappingProxyType neuf)."""
    hints = _TARGET_SLOTS["hints"].__get__(t, Target)
    return (exact_str(_TARGET_SLOTS["kind"].__get__(t, Target)),
            exact_str(_TARGET_SLOTS["value"].__get__(t, Target)),
            exact_str(_TARGET_SLOTS["locale"].__get__(t, Target)),
            MappingProxyType({exact_str(k): exact_str(v)
                              for k, v in dict(hints or {}).items()}))


def copy_target(t: Target) -> Target:
    """Target NEUVE aux memes valeurs que `t`, construite par les descripteurs
    captures : chaque module recoit la sienne, si bien qu'il ne peut pas
    reecrire celle des autres ni celle du rapport (object.__setattr__,
    Target.__init__ appele sur sa cible...). hints : dict ordinaire NEUF,
    propre a cette copie (dataclasses.asdict, copy.deepcopy et json.dumps de
    la cible marchent ; ce que le module y ecrit ne sort pas de sa copie)."""
    values = dict(zip(("kind", "value", "locale", "hints"), target_values(t)))
    values["hints"] = dict(values["hints"])
    fresh = object.__new__(Target)
    for name, slot in _TARGET_SLOTS.items():
        slot.__set__(fresh, values[name])
    return fresh


def pii_name(name: Any, allowed: frozenset[str]) -> Optional[str]:
    """`name` en str exact s'il figure dans `allowed`, sinon None.

    Une sous-classe de str est ramenee a sa vraie valeur (celle qu'ecrit le
    rapport), si bien qu'un __eq__ ou un __hash__ trompeur ne fait pas passer
    un champ non declare."""
    if not issubclass(type(name), str):
        return None
    name = str.__str__(name)
    return name if name in allowed else None


def pii_field(f: Finding, allowed: frozenset[str]) -> Optional[str]:
    """PII gate (nom de champ) : le champ de `f` s'il figure dans `allowed`
    (manifest.pii_classes), sinon None. Le champ d'un Finding est relu par le
    descripteur capture a l'import (jamais par un attribut de classe remplace).
    """
    if isinstance(f, Finding):
        return pii_name(_FINDING_SLOTS["field"].__get__(f, Finding), allowed)
    return pii_name(f.field, allowed)


# ============================================================== Protocols

class ScopedResponse(Protocol):
    status_code: int
    text: str
    content: bytes
    headers: Mapping[str, str]
    url: str

    def raise_for_status(self) -> None: ...


class ScopedHttpClient(Protocol):
    allowed_hosts: frozenset[str]

    # follow_redirects=False : la 3xx est rendue telle quelle, sans aucun saut.
    # max_bytes : corps tronque a min(max_bytes, plafond du moteur), sans erreur.
    def get(self, url: str, *, params: Optional[Mapping[str, str]] = None,
            timeout: float = 10.0, follow_redirects: bool = True,
            max_bytes: Optional[int] = None) -> ScopedResponse: ...
    def post(self, url: str, *, data: Any = None, json: Any = None,
             timeout: float = 10.0) -> ScopedResponse: ...
    def head(self, url: str, *, timeout: float = 5.0, follow_redirects: bool = True,
             max_bytes: Optional[int] = None) -> ScopedResponse: ...


class RateBucket(Protocol):
    def acquire(self, tokens: float = 1.0, timeout: float = 30.0) -> None: ...
    @property
    def rate_per_second(self) -> float: ...


class NamespacedCache(Protocol):
    def get(self, key: str) -> Optional[bytes]: ...
    def set(self, key: str, value: bytes, ttl_s: int) -> None: ...
    def delete(self, key: str) -> None: ...
    def has(self, key: str) -> bool: ...


class AuditLog(Protocol):
    findings_emitted: int
    retry_count: int
    sleep_calls: int
    ua_rotations: int
    rate_violations: int
    egress_hosts: frozenset[str]
    bytes_written_outside_workdir: int

    def record(self, *, target_hash: str, slug: str, outcome: str,
               blocked_reason: Optional[BlockedReason] = None,
               findings_count: int = 0) -> None: ...


class Translator(Protocol):
    def __call__(self, text: str, lang: str = "fr") -> str: ...


class BlockedSignalDetector(Protocol):
    def classify(self, response: ScopedResponse) -> Optional[BlockedReason]: ...


_SENTINEL: Any = object()

# threading.Event et sa methode is_set, releves a l'import (Context.check_cancel
# et engine) : une classe de la bibliotheque standard reste modifiable par un
# module, pas ces references.
_EVENT = threading.Event
_EVENT_IS_SET = threading.Event.is_set


# ================================================================ Context

@dataclass
class Context(metaclass=_SdkClassMeta):
    """Capability-gated handle injecte par l'engine. Jamais construit par
    un module. Les attributs sont **read-only cote module** (D23) : le
    contexte est scelle a la fin de son __init__ (__post_init__), puis toute
    affectation ou suppression d'attribut leve AttributeError
    (`ctx.http_session = X`, `del ctx.cache`, `ctx.nouveau = 1`). La classe
    elle-meme est scellee (`type(ctx).emit_finding = ...` leve AttributeError).

    Barriere d'hygiene, pas un bac a sable : `object.__setattr__(ctx, ...)`
    reste possible (l'engine s'en sert pour `_alive`, voir BaseModule.__exit__).
    """

    # Attributs qu'une sous-classe autorise a remplacer apres construction
    # (harness de test uniquement, core/sdk/testing.py). Vide ici.
    _WRITABLE_AFTER_INIT: ClassVar[frozenset[str]] = frozenset()

    http_session: ScopedHttpClient
    rate_bucket: RateBucket
    cache: NamespacedCache
    logger: Any
    translate: Translator
    config: Mapping[str, Any]        # MappingProxyType(full_config['modules'][slug]) (D06)
    cancel_token: threading.Event
    audit_log: AuditLog
    workdir: Path
    now: Callable[[], datetime]

    # Internals — jamais touches par un module.
    _blocked: BlockedSignalDetector = field(repr=False)
    _slug: str = field(repr=False)
    _version: str = field(repr=False)
    _pii_classes: frozenset[str] = field(default_factory=frozenset, repr=False)
    _pii_value_validators: Mapping[str, Callable[[str], bool]] = field(
        default_factory=dict, repr=False,
    )
    _emit_sink: Optional[Callable[[Finding], None]] = field(default=None, repr=False)
    _alive: bool = field(default=True, repr=False)  # D27 — generation flag
    _config_schema: frozenset[str] = field(default_factory=frozenset, repr=False)
    # Appele (au lieu du warning par appel) quand emit_finding ecarte un champ
    # hors pii_classes : l'engine compte et journalise une fois par champ.
    _on_pii_drop: Optional[Callable[[Any], None]] = field(default=None, repr=False)
    # Engine : recoit le Finding D'ORIGINE passe a emit_finding. Le controle
    # complet (type, PII gate, tampon de source, plafond, doublon d'un Finding
    # deja rendu par run()) est alors fait par l'engine, sur ses propres
    # valeurs figees ; _emit_sink n'est plus appele par emit_finding.
    _gate_sink: Optional[Callable[[Any], None]] = field(default=None, repr=False)
    # Un seul log d'erreur par contexte pour les emit_finding apres teardown.
    _expired_logged: bool = field(default=False, repr=False)

    # ---------- scellement (D23) ----------

    def __post_init__(self) -> None:
        object.__setattr__(self, "_sealed", True)

    def __setattr__(self, name: str, value: Any) -> None:
        if self.__dict__.get("_sealed") and name not in type(self)._WRITABLE_AFTER_INIT:
            raise AttributeError(
                f"Context est en lecture seule : '{name}' ne peut pas etre modifie (D23)"
            )
        object.__setattr__(self, name, value)

    def __delattr__(self, name: str) -> None:
        if self.__dict__.get("_sealed") and name not in type(self)._WRITABLE_AFTER_INIT:
            raise AttributeError(
                f"Context est en lecture seule : '{name}' ne peut pas etre supprime (D23)"
            )
        object.__delattr__(self, name)

    # ---------- API module-facing ----------

    def require(self, key: str, default: Any = _SENTINEL) -> Any:
        """Lit une cle de config DECLAREE dans manifest.config_schema (D06).
        Toute cle hors schema = ConfigMissingError (impossible de lire les
        secrets d'un autre module)."""
        if self._config_schema and key not in self._config_schema:
            raise ConfigMissingError(
                f"{key!r} n'est pas declaree dans manifest.config_schema"
            )
        if key in self.config:
            return self.config[key]
        if default is not _SENTINEL:
            return default
        raise ConfigMissingError(key)

    def is_blocked(self, response: ScopedResponse) -> Optional[BlockedReason]:
        """Source UNIQUE de verite pour la detection WAF/CAPTCHA."""
        return self._blocked.classify(response)

    def emit_finding(self, f: Finding) -> None:
        """Remonte un Finding hors de run() (thread du module, callback...).

        Un meme Finding passe une seule fois : `yield f` OU
        `ctx.emit_finding(f)`. S'il passe par les deux (le meme objet), l'engine
        ne le compte qu'une fois (rapport, plafonds).

        Controles appliques, dans l'ordre :
          0. _alive (D27) : refuse (une seule erreur journalisee) si ctx est
             expire apres teardown.
          Dans l'engine (_gate_sink), tout le reste est fait par l'engine sur
          le Finding d'origine, comme pour un Finding rendu par run() : type
          exact, PII gate, valeurs figees, tampon de source, plafond, doublon.
          Hors engine (harness de test) :
          1. type(f) is Finding (D21) : refuse les sous-classes.
          2. PII field gate : field doit etre dans manifest.pii_classes
             (pii_field) ; sinon ecarte, compte par _on_pii_drop s'il existe.
          3. Validateur de valeur, seulement s'il est fourni au contexte
             (_pii_value_validators, vide aujourd'hui : D09 est une cible,
             pas encore implementee).
          4. Tampon de source : Finding neuf portant source = 'slug@version',
             passe a _emit_sink, puis audit_log.
        Aucun nettoyage de la valeur (D13, FindingSanitizer) n'est applique :
        c'est une cible, pas encore implementee.
        """
        if not self._alive:
            if not self._expired_logged:
                object.__setattr__(self, "_expired_logged", True)
                self.logger.error("emit_finding_on_expired_ctx", slug=self._slug)
            return
        gate = self._gate_sink
        if gate is not None:
            gate(f)
            return
        if type(f) is not Finding:
            raise FatalModuleError(
                f"emit_finding refuse une sous-classe de Finding: {type(f).__name__}"
            )
        values = finding_values(f)
        name = pii_name(values["field"], self._pii_classes)
        if name is None:
            if self._on_pii_drop is not None:
                self._on_pii_drop(values["field"])
            else:
                self.logger.warning(
                    "pii_gate_drop_field",
                    field=values["field"],
                    allowed=sorted(self._pii_classes),
                    slug=self._slug,
                )
            self.audit_log.record(
                target_hash="", slug=self._slug, outcome="pii_drop_field",
                findings_count=0,
            )
            return
        validator = self._pii_value_validators.get(name)
        if validator is not None and not validator(values["value"]):
            self.logger.warning(
                "pii_gate_drop_value",
                field=name, slug=self._slug,
            )
            self.audit_log.record(
                target_hash="", slug=self._slug, outcome="pii_drop_value",
                findings_count=0,
            )
            return
        # Finding neuf (D21) : __post_init__ revalide les invariants, valeurs
        # relues par les descripteurs captures, source tamponnee.
        stamped = Finding(**{**values, "field": name,
                             "source": f"{self._slug}@{self._version}"})
        if self._emit_sink is not None:
            self._emit_sink(stamped)
        self.audit_log.record(
            target_hash="", slug=self._slug, outcome="ok",
            findings_count=1,
        )

    def check_cancel(self) -> None:
        """A appeler entre operations longues dans run(). Jeton de l'engine
        (threading.Event) lu par la methode relevee a l'import : un module qui
        remplace `threading.Event.is_set` n'annule pas les autres."""
        token = self.cancel_token
        if _EVENT_IS_SET(token) if type(token) is _EVENT else token.is_set():
            raise ModuleCancelled("annulation demandee par l'engine")

    @contextmanager
    def temp_subdir(self, name: str) -> Iterator[Path]:
        import shutil
        p = self.workdir / name
        p.mkdir(parents=True, exist_ok=False)
        try:
            yield p
        finally:
            shutil.rmtree(p, ignore_errors=True)


@dataclass
class ProbeContext(Context):
    """Variant injecte en phase 4 du validator (subprocess sandbox).
    http_session replay sur fixtures/, egress firewalled a 127.0.0.1:port."""
    fake_captcha: bool = False
    fake_rate_limit: bool = False
    fixtures_dir: Optional[Path] = None


# ============================================================ BaseModule

class _SdkModuleMeta(abc.ABCMeta):
    """Metaclasse de BaseModule : BaseModule ELLE-MEME scellee (voir
    _SEALED_CLASSES), ses sous-classes (les modules) restent libres. Seule
    une base tierce a metaclasse propre (non derivee de celle-ci) entrerait en
    conflit ; aucun module livre n'en a."""

    def __setattr__(cls, name: str, value: Any) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        type.__setattr__(cls, name, value)

    def __delattr__(cls, name: str) -> None:
        if cls in _SEALED_CLASSES:
            raise AttributeError(f"{cls.__name__} : classe en lecture seule ({name!r})")
        type.__delattr__(cls, name)


class BaseModule(AbstractContextManager, abc.ABC, metaclass=_SdkModuleMeta):
    """Contrat SDK universal-lookup api_version 1.0."""

    # D26 : read-only property, enforced par __init_subclass__.
    _SDK_API: ClassVar[str] = "1.0"

    manifest: Any         # ModuleManifest (populated par registry)
    slug: str
    version: str
    kind: str
    targets: frozenset[str]
    rate: Any             # Rate dataclass
    legal_notice: Mapping[str, str]

    _ctx: Optional[Context] = None
    _entered: bool = False

    def __init_subclass__(cls, **kwargs) -> None:
        """Interdit l'override de SDK_API par une subclass (D26)."""
        super().__init_subclass__(**kwargs)
        if "SDK_API" in cls.__dict__:
            raise TypeError(
                f"{cls.__name__} tente d'overrider SDK_API — interdit "
                f"(voir MODULE_SDK.md §4.5 et §9)."
            )

    @property
    def SDK_API(self) -> str:  # noqa: N802 — matched by spec
        return type(self)._SDK_API

    def bind(self, ctx: Context) -> "BaseModule":
        self._ctx = ctx
        return self

    def setup(self, ctx: Context) -> None:
        return None

    def accepts_target(self, target: Target) -> bool:
        """Validation HORS LIGNE de la cible, appelee avant ``probe``.

        Retourner False quand la cible ne peut pas concerner ce module (format
        invalide) : le moteur n'appelle alors ni ``probe`` ni ``run`` et le
        resultat est ``empty``, sans aucune requete. Ne doit faire aucune E/S.
        """
        return True

    def probe(self, ctx: Context) -> ModuleStatus:
        return ModuleStatus.OK

    @abc.abstractmethod
    def run(self, target: Target, ctx: Context) -> Iterator[Finding]:
        raise NotImplementedError

    def on_blocked(self, reason: BlockedReason, ctx: Context) -> None:
        return None

    def teardown(self, ctx: Context) -> None:
        return None

    def selftest(self, ctx: ProbeContext) -> ModuleStatus:
        """Implementation defaut : le harnais engine fait tourner run() contre
        chaque fixture et derive le status final. Les subclasses peuvent
        overrider mais c'est rarement necessaire."""
        return ModuleStatus.OK

    def __enter__(self) -> "BaseModule":
        if self._ctx is None:
            raise RuntimeError("BaseModule.__enter__ sans bind(ctx) prealable")
        self._entered = True
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        ctx = self._ctx
        try:
            if ctx is not None:
                # Hook du module, ou celui de BaseModule releve a l'import.
                sdk_hook(self, "teardown")(ctx)
        except Exception as cleanup_exc:
            if ctx is not None:
                ctx.logger.error(
                    "teardown_failed",
                    slug=self.slug,
                    error=repr(cleanup_exc),
                )
        finally:
            if ctx is not None:
                # D27 : flip _alive=False pour refuser tout emit deferred.
                object.__setattr__(ctx, "_alive", False)
            self._entered = False
        return False

    def source_tag(self) -> str:
        return f"{self.slug}@{self.version}"

    def __repr__(self) -> str:
        return f"<{type(self).__name__} {self.source_tag()} kind={self.kind}>"


# ============================================= classes du SDK : etat d'origine

_SEALED_CLASSES.update((Context, ProbeContext, BaseModule))

# Attributs de classe d'origine des classes du SDK qu'un module tient en main
# (et de leurs metaclasses, atteintes par type(type(f))), releves a l'import,
# avant tout code de module.
_SDK_CLASS_STATE: Mapping[type, Mapping[str, Any]] = MappingProxyType({
    cls: MappingProxyType(dict(cls.__dict__))
    for cls in (_SdkClassMeta, _SdkModuleMeta, _SdkEnumMeta, Target, Finding, Context,
                ProbeContext, BaseModule, BlockedReason, ModuleStatus, HealthStatus)
})
_MISSING: Any = object()

# Etat d'origine des Enum du SDK : attributs de chaque membre (`_value_`,
# `_name_`...) et contenu des tables de la classe, releves a l'import.
_SDK_ENUM_STATE: tuple[tuple[Any, tuple[tuple[Any, Mapping[str, Any]], ...],
                             tuple[tuple[str, Any], ...]], ...] = tuple(
    (cls,
     tuple((m, MappingProxyType(dict(object.__getattribute__(m, "__dict__"))))
           for m in cls.__members__.values()),
     tuple((name, (dict if type(cls.__dict__[name]) is dict else list)(cls.__dict__[name]))
           for name in ("_member_map_", "_value2member_map_", "_member_names_")
           if type(cls.__dict__.get(name)) in (dict, list)))
    for cls in (BlockedReason, ModuleStatus, HealthStatus)
)

# Hooks d'origine de BaseModule appeles par l'engine (sdk_hook).
_BASE_HOOKS: frozenset[str] = frozenset({
    "bind", "setup", "accepts_target", "probe", "run", "on_blocked", "teardown",
    "__enter__", "__exit__",
})


def sdk_hook(obj: Any, name: str) -> Any:
    """Methode `name` de `obj`, liee, resolue SANS l'etat courant de
    BaseModule : celle de la classe du module (ou d'une de ses bases propres,
    avant BaseModule dans l'ordre de resolution), sinon celle de BaseModule
    relevee a l'import. Un module qui remplace BaseModule.bind (ou probe,
    run...) pendant que d'autres tournent, par un fil d'execution ou par
    `type.__setattr__`, ne detourne donc pas leurs hooks. Un objet qui ne
    derive pas de BaseModule est lu par l'acces d'attribut ordinaire."""
    cls = type(obj)
    if name in _BASE_HOOKS:
        for klass in cls.__mro__:
            if klass is BaseModule:
                return _SDK_CLASS_STATE[BaseModule][name].__get__(obj, cls)
            own = klass.__dict__
            if name in own:
                attr = own[name]
                getter = getattr(type(attr), "__get__", None)
                return attr if getter is None else getter(attr, obj, cls)
    return getattr(obj, name)


def class_state(classes: Any) -> Mapping[type, Mapping[str, Any]]:
    """Etat d'import (copie du dictionnaire) de classes Python ordinaires,
    pour restore_class_dicts."""
    return MappingProxyType({cls: MappingProxyType(dict(cls.__dict__)) for cls in classes})


def restore_class_dicts(states: Mapping[type, Mapping[str, Any]]) -> list[str]:
    """Remet chaque classe dans l'etat releve par class_state : attribut
    remplace restaure, attribut ajoute retire (par type.__setattr__ et
    type.__delattr__, qui passent outre un scellement). Rend les noms
    restaures ("Classe.attribut")."""
    restored: list[str] = []
    for cls, state in states.items():
        current = dict(cls.__dict__)  # copie : un thread peut modifier la classe
        for name in [n for n in current if n not in state]:
            try:
                type.__delattr__(cls, name)
                restored.append(f"{cls.__name__}.{name}")
            except (AttributeError, TypeError):
                pass
        for name, original in state.items():
            if current.get(name, _MISSING) is not original:
                try:
                    type.__setattr__(cls, name, original)
                    restored.append(f"{cls.__name__}.{name}")
                except (AttributeError, TypeError):
                    pass
    return restored


def restore_sdk_classes() -> list[str]:
    """Remet les classes du SDK dans leur etat d'import : tout attribut de
    classe remplace (meme par `type.__setattr__`, qui passe outre le
    scellement) est restaure, tout attribut ajoute est retire ; membres des
    Enum du SDK et tables de leur classe aussi.

    Appele par l'engine au depart du run, au depart de chaque module et avant
    le rapport : un module ne detourne plus les Finding, Target, contextes,
    statuts ou hooks des modules lances APRES lui. Rend les noms restaures
    ("Finding.field"...), vide si rien n'avait change. Un module qui tourne EN
    MEME TEMPS reste expose a ce qui n'est lu ni par valeur figee, ni par
    texte ou hook releve a l'import : l'engine n'est pas un bac a sable."""
    restored = restore_class_dicts(_SDK_CLASS_STATE)
    for cls, members, tables in _SDK_ENUM_STATE:
        for member, attrs in members:
            current = object.__getattribute__(member, "__dict__")
            label = f"{cls.__name__}.{attrs.get('_name_', '?')}"
            for name in [n for n in list(current) if n not in attrs]:
                try:
                    object.__delattr__(member, name)
                    restored.append(f"{label}.{name}")
                except (AttributeError, TypeError):
                    pass
            for name, original in attrs.items():
                if current.get(name, _MISSING) is not original:
                    try:
                        object.__setattr__(member, name, original)
                        restored.append(f"{label}.{name}")
                    except (AttributeError, TypeError):
                        pass
        for name, original in tables:
            table = cls.__dict__.get(name)
            if type(table) is type(original) and not _same_table(table, original):
                table.clear()
                if type(table) is list:
                    table.extend(original)
                else:
                    table.update(original)
                restored.append(f"{cls.__name__}.{name}")
    return restored


def _same_table(table: Any, original: Any) -> bool:
    """Meme contenu, compare par identite (aucun __eq__ d'un objet ajoute par
    un module n'est appele)."""
    if len(table) != len(original):
        return False
    if type(table) is list:
        return all(a is b for a, b in zip(table, original))
    current = list(_DICT_ITEMS(table))
    return all(k1 is k2 and v1 is v2
               for (k1, v1), (k2, v2) in zip(current, _DICT_ITEMS(original)))
