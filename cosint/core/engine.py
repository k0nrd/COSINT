"""core/engine.py — orchestrateur cosint v2.

Charge le registre, filtre les modules par kind et par trust_tier, instancie
via Registry.load_module(), invoque BaseModule.run(target, ctx) en isolant les
pannes (un module Blocked/Degraded/Fatal ne tue pas les autres), collecte les
Findings et delegue la correlation a core/correlation.py.

v0.3 : chaque module tourne dans un thread de travail avec un budget temps
reel (timeout => status "error", error "timeout") ; jusqu'a `max_parallel`
modules en parallele. L'ordre des outcomes suit l'ordre (slug, version).
Le dossier de travail de chaque module est un tempfile.mkdtemp() supprime en
fin de run. Les exceptions reseau / scope / robots sont rangees en statuts
(degraded / error / blocked:robots_disallow) sans traceback sauf verbose.

PII gate : un Finding (rendu par run() ou passe a ctx.emit_finding) dont le
champ n'est pas dans manifest.pii_classes est ecarte, compte
(outcome.pii_dropped) et journalise une fois par champ. Tout Finding garde
porte source = "<slug>@<version>", tamponne ici (celui du module est ignore).
Le meme objet Finding rendu par run() ET passe a ctx.emit_finding ne compte
qu'une fois.

Valeurs figees au controle : chaque Finding garde est releve une seule fois,
par les descripteurs de slots captures a l'import de core.module_base, en
valeurs simples (_FindingRecord). Le rapport JSON, le markdown, les
correlations et les rapports partiels ne lisent que ces valeurs, jamais
l'objet du module : remplacer ensuite un attribut de la classe Finding n'y
change rien. Les classes du SDK sont scellees et restaurees au depart du
run, de chaque module et avant le rapport (restore_sdk_classes).

Cible : chaque module recoit sa propre Target (copie neuve, hints en dict
ordinaire neuf : asdict, deepcopy et json.dumps de la cible marchent, ce que
le module y ecrit ne sort pas de sa copie) ; le rapport et les correlations
utilisent la copie du moteur, jamais remise a un module.

Les valeurs de securite du manifeste (pii_classes, hotes autorises, hors
ligne, robots et tier, config_schema, blocked_signals, debit, budget, slug,
version) de TOUS les modules selectionnes sont relevees AU DEPART du run,
avant le chargement et l'execution du moindre module, en builtins immuables
(_ManifestSnapshot), lues dans le dictionnaire des instances pydantic (jamais
par un attribut de classe qu'un module aurait remplace), puis jamais relues
sur le manifeste. Un module ne peut donc elargir ni ses valeurs ni celles d'un
autre module pour le run en cours.

Etat partage du processus (tous les modules tournent dans le meme processus) :
statuts et raisons de blocage ecrits par leur texte releve a l'import (jamais
`.value`), hooks de BaseModule releves a l'import (sdk_hook), annulation lue
par des drapeaux propres a l'engine ou par la methode threading.Event.is_set
relevee a l'import, configuration du journal du moteur relevee au depart du
run et retablie avant chaque avertissement de securite (jamais apres la fin
du run : le fil d'un module abandonne qui finit plus tard ne restaure rien et
n'alerte plus).
"""
from __future__ import annotations

import logging
import queue
import shutil
import tempfile
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import Any, Callable, Mapping, Optional

import pydantic

from core import USER_AGENT, manifest_schema
from core.http import make_robots_cache

from core.module_base import (
    AuditLog,
    BaseModule,
    BlockedByTarget,
    BlockedReason,
    Context,
    FatalModuleError,
    Finding,
    HealthStatus,
    ModuleError,
    ModuleStatus,
    Target,
    TransientError,
    _SEALED_CLASSES,
    _SdkClassMeta,
    _check_finding_values,
    class_state,
    copy_target,
    finding_values,
    health_text,
    pii_name,
    plain_value,
    reason_text,
    restore_class_dicts,
    restore_sdk_classes,
    sdk_hook,
    status_text,
    target_values,
)
from core.registry import (
    ModuleRecord,
    Registry,
    TrustTier,
    UnknownModuleError,
)

log = logging.getLogger("cosint.engine")

# Releves a l'import, avant tout code de module (meme processus pour tous) :
# membres de statut, classe threading.Event et ses methodes. Un module qui
# remplace `threading.Event.is_set` ou un attribut de ModuleStatus ne change
# ni les decisions ni le rapport de l'engine.
_OK = ModuleStatus.OK
_EMPTY = ModuleStatus.EMPTY
_DEGRADED = ModuleStatus.DEGRADED
_BLOCKED = ModuleStatus.BLOCKED
_ERROR = ModuleStatus.ERROR
_CANCELLED = ModuleStatus.CANCELLED
_EVENT = threading.Event
_EVENT_IS_SET = threading.Event.is_set
_EVENT_SET = threading.Event.set
_EVENT_CLEAR = threading.Event.clear
_LOCK = threading.Lock

# Classes de la bibliotheque standard dont depend la boucle de l'engine (fils
# des modules, attente, jetons d'annulation) : etat d'import, restaure comme
# celui du SDK au depart du run et avant le lancement de chaque module (sinon
# `type(ctx.cancel_token).is_set = ...` dans un module casse Thread.start pour
# tous les suivants). Les autres classes de la bibliotheque standard (logging,
# tempfile, shutil...) restent modifiables : limite documentee.
_STDLIB_STATE = class_state((threading.Event, threading.Thread, threading.Condition,
                             queue.Queue))

# Classes du manifeste (pydantic) et de la fiche du registre, partagees par
# tous les modules : un module qui y remplace un champ, une propriete ou un
# validateur ne change pas l'instantane de l'engine (lu dans le dictionnaire
# des instances, _field), mais casserait la relecture du manifeste par le
# registre au chargement des modules suivants. Etat d'import restaure avec
# celui du SDK. Limite : un dictionnaire interne de pydantic modifie EN PLACE
# (model_fields[...] = ..., decorateurs) n'est pas restaure.
_MANIFEST_STATE = class_state(
    (*(c for c in vars(manifest_schema).values()
       if isinstance(c, type) and c.__module__ == manifest_schema.__name__),
     pydantic.BaseModel, ModuleRecord, TrustTier))


def _event_set(ev: threading.Event) -> None:
    """Leve un jeton d'annulation par la methode relevee a l'import ; jamais
    bloquant pour l'engine."""
    try:
        _EVENT_SET(ev)
    except Exception:
        pass


def _event_is_set(ev: threading.Event) -> bool:
    try:
        return bool(_EVENT_IS_SET(ev))
    except Exception:
        return False


# --------------------------------------------- default blocked detector

class _DefaultBlockedDetector:
    """Classifier par defaut lu depuis manifest.blocked_signals + heuristiques.

    Les auteurs de modules peuvent fournir un detecteur specialise via la
    factory engine (self.blocked_detector_factory) ; en attendant, celui-ci
    couvre les signatures les plus courantes : Cloudflare interstitial,
    rate-limit 429, login-wall 401, forbidden-wall 403 sans contenu.

    Un signal de corps ou d'en-tete ne compte JAMAIS seul : il faut aussi un
    statut de blocage (un 200 dont la bio contient "Just a moment" et
    "cloudflare", ou qui porte Retry-After, n'est pas un blocage).
    `signals` = manifest.blocked_signals (optionnel) : marqueurs de corps et
    en-tetes declares par le module, pris en compte uniquement sur un statut
    liste dans son http_status.
    """
    _RETRY_AFTER_STATUSES = frozenset({429, 503})
    _CHALLENGE_STATUSES = frozenset({403, 503})
    _CF_MARKERS = ("just a moment", "cf-chl", "challenge-platform", "cloudflare")

    def __init__(self, signals: Any = None) -> None:
        statuses: set[int] = set()
        for s in (getattr(signals, "http_status", None) or ()):
            try:
                statuses.add(int(s))
            except (TypeError, ValueError):
                continue
        # Manifeste sans http_status : ses marqueurs valent sur les statuts de
        # blocage usuels (jamais sur un 200).
        self._statuses = frozenset(statuses) or frozenset({401, 403, 429, 503})
        self._markers = tuple(
            m for m in (str(x).strip().lower()
                        for x in (getattr(signals, "body_markers", None) or ()))
            if m
        )
        raw_headers = getattr(signals, "headers_contains", None) or {}
        self._headers = {
            str(k).strip().lower(): str(v).strip().lower()
            for k, v in dict(raw_headers).items() if str(k).strip() and str(v).strip()
        }

    def _manifest_signal(self, status: int, headers: dict[str, str],
                         body: str) -> Optional[BlockedReason]:
        """Marqueur de corps / en-tete declare par le manifeste, sur un statut
        declare par le manifeste."""
        if status not in self._statuses:
            return None
        marker = next((m for m in self._markers if m in body), None)
        header = next((v for k, v in self._headers.items()
                       if v in headers.get(k, "").lower()), None)
        if marker is None and header is None:
            return None
        if status == 429:
            return BlockedReason.RATE_LIMIT
        if status == 401:
            return BlockedReason.LOGIN_REQUIRED
        if marker is not None and "captcha" in marker:
            return BlockedReason.CAPTCHA
        hit = f"{marker or ''} {header or ''}"
        if any(m in hit for m in self._CF_MARKERS):
            return BlockedReason.CLOUDFLARE
        return BlockedReason.WALL_403

    def classify(self, response: Any) -> Optional[BlockedReason]:
        try:
            status = int(getattr(response, "status_code", 0))
        except Exception:
            status = 0
        headers = {}
        try:
            headers = {str(k).lower(): str(v) for k, v in (response.headers or {}).items()}
        except Exception:
            pass
        body = ""
        try:
            raw = getattr(response, "text", None) or getattr(response, "html", "") or ""
            body = str(raw).lower()[:4096]
        except Exception:
            body = ""

        if status == 429 or ("retry-after" in headers
                             and status in self._RETRY_AFTER_STATUSES):
            return BlockedReason.RATE_LIMIT
        if "cf-mitigated" in headers:
            return BlockedReason.CLOUDFLARE
        if status in self._CHALLENGE_STATUSES:
            if headers.get("server", "").lower().startswith("cloudflare") \
                    and ("just a moment" in body or "challenge-platform" in body):
                return BlockedReason.CLOUDFLARE
            if "just a moment" in body and "cloudflare" in body:
                return BlockedReason.CLOUDFLARE
        declared = self._manifest_signal(status, headers, body)
        if declared is not None:
            return declared
        if status == 401:
            return BlockedReason.LOGIN_REQUIRED
        if status == 403 and len(body) < 512:
            return BlockedReason.WALL_403
        return None


# -------------------------------------------------- bound logger (shim)

class BoundLogger(metaclass=_SdkClassMeta):
    """Wrapper structlog-style sur un logging.Logger stdlib.

    Les modules appellent ``ctx.logger.bind(scope="init", ...)`` ; stdlib
    ne fournit pas ``bind``. On empile les cles-valeurs et on les flush en
    extras + suffixe lisible sur chaque message. Classe scellee (remise a
    tous les modules par ctx.logger).
    """
    __slots__ = ("_inner", "_bound")

    def __init__(self, inner: logging.Logger, bound: dict[str, Any] | None = None) -> None:
        self._inner = inner
        self._bound = dict(bound) if bound else {}

    def bind(self, **kv: Any) -> "BoundLogger":
        merged = dict(self._bound)
        merged.update(kv)
        return BoundLogger(self._inner, merged)

    def _render(self, event: str, kv: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        merged = dict(self._bound)
        merged.update(kv)
        if not merged:
            return event, {}
        trailer = " ".join(f"{k}={v!r}" for k, v in merged.items())
        return f"{event} {trailer}", merged

    def debug(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.debug(msg, extra={"bound": extra})

    def info(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.info(msg, extra={"bound": extra})

    def warning(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.warning(msg, extra={"bound": extra})

    warn = warning

    def error(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.error(msg, extra={"bound": extra})

    def exception(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.exception(msg, extra={"bound": extra})

    def critical(self, event: str, **kv: Any) -> None:
        msg, extra = self._render(event, kv)
        self._inner.critical(msg, extra={"bound": extra})


_SEALED_CLASSES.add(BoundLogger)


# ------------------------------------------------------------- data types

@dataclass(frozen=True, slots=True)
class _FindingRecord(metaclass=_SdkClassMeta):
    """Finding garde par l'engine : valeurs relevees AU CONTROLE par les
    descripteurs d'origine, puis figees (str, nombres et booleens exacts, date
    recopiee en datetime exact, breakdown et redactable_fields recopies).
    Memes noms d'attributs que Finding. Le rapport JSON, le markdown, les
    correlations et les rapports partiels ne lisent que ces valeurs, jamais
    l'objet du module (dont la classe a pu etre modifiee depuis). Classe
    scellee, jamais remise a un module."""

    site: Any
    url: Any
    field: Any
    value: Any
    confidence: Any
    source: Any
    fetched_at: datetime
    raw_evidence: Any
    confidence_breakdown: Mapping[Any, Any]
    rgpd_basis: Any
    redactable_fields: tuple[Any, ...]
    verification: Any


_SEALED_CLASSES.add(_FindingRecord)


def _plain_number(value: Any) -> Any:
    """Confiance (ou poids du breakdown) en nombre exact ; un objet numerique
    tiers (Decimal, Fraction...) est converti par float() au controle."""
    if type(value) in (int, float, bool):
        return value
    if isinstance(value, (int, float)):
        return plain_value(value)
    return float(value)


def _record(values: Mapping[str, Any], *, field: Any, source: Any,
            check: bool = True) -> _FindingRecord:
    """Fige les valeurs d'un Finding (relues par finding_values). `check` :
    invariants de Finding reverifies sur les valeurs figees (ValueError)."""
    # Date recopiee en datetime exact a decalage fixe : rien du module (sous-
    # classe de datetime, tzinfo) n'est rappele a l'ecriture du rapport.
    fetched = datetime.fromisoformat(datetime.isoformat(values["fetched_at"]))
    breakdown = MappingProxyType({
        plain_value(k): _plain_number(v)
        for k, v in dict(values["confidence_breakdown"]).items()
    })
    rec = _FindingRecord(
        site=plain_value(values["site"]),
        url=plain_value(values["url"]),
        field=field,
        value=plain_value(values["value"]),
        confidence=_plain_number(values["confidence"]),
        source=source,
        fetched_at=fetched,
        raw_evidence=plain_value(values["raw_evidence"]),
        confidence_breakdown=breakdown,
        rgpd_basis=plain_value(values["rgpd_basis"]),
        redactable_fields=tuple(plain_value(x) for x in values["redactable_fields"]),
        verification=plain_value(values["verification"]),
    )
    if check:
        _check_finding_values(rec.confidence, rec.verification, rec.confidence_breakdown,
                              rec.rgpd_basis, "", rec.fetched_at, rec.raw_evidence)
    return rec


@dataclass
class ModuleOutcome:
    """Resultat d'un run de module.

    `findings` : valeurs figees par l'engine (_FindingRecord, memes attributs
    que Finding), seulement des champs declares dans manifest.pii_classes,
    tous tamponnes source = "<slug>@<version>"."""

    slug: str
    version: str
    trust_tier: str
    status: ModuleStatus
    findings: list[Any] = field(default_factory=list)
    duration_s: float = 0.0
    error: Optional[str] = None
    blocked_reason: Optional[str] = None
    # Findings produits par le module mais NON conserves (plafond par module).
    truncated: int = 0
    # Findings ecartes par le controle : champ hors manifest.pii_classes, ou
    # Finding illisible (slot retire ou jamais pose apres sa construction).
    pii_dropped: int = 0


@dataclass
class EngineReport:
    # Cible du moteur (copie faite par Engine.run, jamais remise a un module).
    target: Target
    run_id: str
    started_at: datetime
    finished_at: datetime
    outcomes: list[ModuleOutcome]
    correlations: list[dict[str, Any]] = field(default_factory=list)
    # True = instantane ecrit PENDANT le run (les modules non termines y
    # figurent en erreur "interrompu") ; le rapport final ne porte pas la cle.
    partial: bool = False

    @property
    def total_findings(self) -> int:
        return sum(len(o.findings) for o in self.outcomes)

    def to_dict(self) -> dict[str, Any]:
        out = self._to_dict()
        if self.partial:
            out["partial"] = True
        return out

    def _to_dict(self) -> dict[str, Any]:
        # Cible relue par les descripteurs d'origine (classe Target ignoree).
        kind, value, locale, _hints = target_values(self.target)
        return {
            "target": {"kind": kind, "value": value, "locale": locale},
            "run_id": self.run_id,
            "started_at": self.started_at.isoformat(),
            "finished_at": self.finished_at.isoformat(),
            "duration_s": (self.finished_at - self.started_at).total_seconds(),
            "total_findings": self.total_findings,
            "outcomes": [_outcome_to_dict(o) for o in self.outcomes],
            "correlations": self.correlations,
        }


def _outcome_to_dict(o: ModuleOutcome) -> dict[str, Any]:
    out: dict[str, Any] = {
        "slug": o.slug,
        "version": o.version,
        "trust_tier": o.trust_tier,
        # Texte releve a l'import (jamais .value d'un membre partage).
        "status": status_text(o.status),
        "duration_s": round(o.duration_s, 3),
        "error": o.error,
        "blocked_reason": o.blocked_reason,
        "findings_count": len(o.findings),
        "truncated": o.truncated,
        "findings": [_finding_to_dict(f) for f in o.findings],
    }
    # Cle facultative, ecrite seulement si le PII gate a ecarte quelque chose :
    # le rapport des modules qui declarent leurs champs garde les memes cles
    # (l'application lit les cles une a une et ignore les autres).
    if o.pii_dropped:
        out["pii_dropped"] = o.pii_dropped
    return out


def _finding_to_dict(f: Any) -> dict[str, Any]:
    """Finding du rapport. `f` : valeurs figees par l'engine ; un Finding brut
    (harness, tests) est relu par les descripteurs d'origine, tel quel."""
    if type(f) is not _FindingRecord:
        values = finding_values(f)
        f = _record(values, field=plain_value(values["field"]),
                    source=plain_value(values["source"]), check=False)
    out: dict[str, Any] = {
        "site": f.site,
        "url": f.url,
        "field": f.field,
        "value": f.value,
        "confidence": f.confidence,
        "source": f.source,
        "fetched_at": f.fetched_at.isoformat(),
        "raw_evidence": f.raw_evidence,
        "confidence_breakdown": dict(f.confidence_breakdown),
        "rgpd_basis": f.rgpd_basis,
        "redactable_fields": list(f.redactable_fields),
    }
    # Verdict facultatif : cle ecrite seulement quand il existe, pour que le
    # rapport des modules sans contre-verification garde les memes cles.
    if f.verification:
        out["verification"] = f.verification
    return out


# ---------------------------------------------------------- audit minimal

@dataclass
class _InMemoryAuditLog(metaclass=_SdkClassMeta):
    """Implementation minimale du Protocol AuditLog (classe scellee, une
    instance par module)."""
    findings_emitted: int = 0
    retry_count: int = 0
    sleep_calls: int = 0
    ua_rotations: int = 0
    rate_violations: int = 0
    egress_hosts: frozenset[str] = frozenset()
    bytes_written_outside_workdir: int = 0
    _records: list[dict] = field(default_factory=list)

    def record(self, *, target_hash: str, slug: str, outcome: str,
               blocked_reason: Optional[BlockedReason] = None,
               findings_count: int = 0) -> None:
        # Borne : un module qui appelle emit_finding sans fin ne fait pas
        # grossir la memoire (ses findings sont deja plafonnes).
        if len(self._records) >= MAX_TRUNCATED_COUNTED:
            return
        self._records.append({
            "target_hash": target_hash, "slug": slug, "outcome": outcome,
            "blocked_reason": (None if blocked_reason is None
                               else reason_text(blocked_reason, "wall_403")),
            "findings_count": findings_count,
        })


_SEALED_CLASSES.add(_InMemoryAuditLog)


def _accepts_target(mod: Any, target: Target) -> bool:
    """Hook optionnel ``accepts_target`` (celui du module, ou celui de
    BaseModule releve a l'import) ; toute erreur => chemin normal."""
    try:
        check = sdk_hook(mod, "accepts_target")
    except AttributeError:
        return True
    try:
        return check(target) is not False
    except Exception:
        return True


def _probe_text(hc: Any) -> Any:
    """Verdict de probe() : texte releve a l'import pour un membre de
    ModuleStatus ou HealthStatus (jamais `.value`, qu'un membre reecrit ferait
    mentir) ; pour tout autre objet du module, son `.value` (ou lui-meme), str
    exact s'il est du texte."""
    if hc is None:
        return None
    text = status_text(hc, None)
    if text is None:
        text = health_text(hc, None)
    if text is not None:
        return text
    hv = getattr(hc, "value", hc)
    return str.__str__(hv) if isinstance(hv, str) else hv


def _record_rank(rec: ModuleRecord) -> tuple[int, tuple[int, ...], str]:
    """Ordre de preference entre deux enregistrements du meme slug."""
    nums: list[int] = []
    for part in rec.version.split("+", 1)[0].split("-", 1)[0].split("."):
        nums.append(int(part) if part.isdigit() else 0)
    return (1 if rec.trust_tier == TrustTier.BUNDLED else 0, tuple(nums), rec.version)


def _field(model: Any, name: str) -> Any:
    """Champ d'un modele pydantic du manifeste, lu dans le dictionnaire de
    l'INSTANCE et jamais par l'acces d'attribut : un module qui remplace un
    attribut de la CLASSE (ModuleManifest, Scope, Rate... partagees avec le
    registre : `type(self.manifest).pii_classes = property(...)`, validateurs,
    champs) n'y change rien. KeyError si le champ manque."""
    return object.__getattribute__(model, "__dict__")[name]


def _texts(values: Any) -> tuple[str, ...]:
    """Liste du manifeste en tuple de str exacts (charge str de chaque
    element : un membre d'Enum reecrit, `_value_`, n'y joue pas)."""
    items = list.__iter__(values) if isinstance(values, list) else iter(values)
    return tuple(str.__str__(v) for v in items)


@dataclass(frozen=True, slots=True)
class _ManifestSnapshot(metaclass=_SdkClassMeta):
    """Valeurs de securite d'un module admis, en builtins immuables (str,
    frozenset, tuple, int, float, bool).

    Engine.run les releve pour TOUS les modules selectionnes au depart du run,
    avant le chargement et l'execution du moindre module, puis ne relit plus
    jamais le manifeste : ni le code d'un module pendant son chargement
    (setter `manifest`, __setattr__), ni un module lance avant lui (classes
    pydantic du manifeste modifiees, partagees avec le registre) ne changent
    pii_classes, hotes autorises, robots, config_schema, signaux de blocage,
    debit, budget, slug, version ou tier d'un module pour le run en cours.
    Classe scellee, jamais remise a un module."""

    slug: str
    version: str
    trust_tier: str
    kind: str
    targets: frozenset[str]
    pii_classes: frozenset[str]
    allowed_hosts: frozenset[str]
    respect_robots: bool
    config_schema: frozenset[str]
    blocked_statuses: tuple[int, ...]
    blocked_markers: tuple[str, ...]
    blocked_headers: tuple[tuple[str, str], ...]
    per_domain_rps: float
    burst: int
    timeout_s: float

    @property
    def blocked(self) -> _DefaultBlockedDetector:
        """Detecteur de blocage NEUF, construit sur les valeurs relevees."""
        return _DefaultBlockedDetector(SimpleNamespace(
            http_status=self.blocked_statuses, body_markers=self.blocked_markers,
            headers_contains=dict(self.blocked_headers)))

    @classmethod
    def of(cls, rec: ModuleRecord) -> "_ManifestSnapshot":
        """Valeurs de l'enregistrement `rec` (tier lu sur l'enregistrement du
        registre, jamais sur le manifeste)."""
        return cls.of_manifest(rec.manifest, slug=rec.slug, version=rec.version,
                               trust_tier=rec.trust_tier)

    @classmethod
    def of_manifest(cls, mf: Any, *, slug: Any = None, version: Any = None,
                    trust_tier: Any = "local") -> "_ManifestSnapshot":
        """Valeurs du manifeste `mf` (harness, sondes : tier local)."""
        scope = _field(mf, "scope")
        rate = _field(mf, "rate")
        signals = _field(mf, "blocked_signals")
        tier = str.__str__(trust_tier)
        statuses: list[int] = []
        for s in (_field(signals, "http_status") if signals is not None else ()):
            if isinstance(s, int) and not isinstance(s, bool):
                statuses.append(int.__int__(s))
        headers = (dict.items(_field(signals, "headers_contains"))
                   if signals is not None else ())
        try:
            timeout_s = max(1.0, float(_field(rate, "per_target_timeout_s")))
        except (KeyError, TypeError, ValueError):
            timeout_s = 15.0
        return cls(
            slug=str.__str__(_field(mf, "slug") if slug is None else slug),
            version=str.__str__(_field(mf, "version") if version is None else version),
            trust_tier=tier,
            kind=str.__str__(_field(mf, "kind")),
            targets=frozenset(_texts(_field(mf, "targets"))),
            pii_classes=frozenset(_texts(_field(mf, "pii_classes"))),
            # Module declare `offline: true` : aucun hote autorise. Le linter
            # (A070) refuse deja tout usage de http_session ; ici la promesse
            # « n'envoie rien » tient aussi a l'execution (ScopeViolation).
            allowed_hosts=(frozenset() if _field(mf, "offline") is True
                           else frozenset(_texts(_field(scope, "domains")))),
            respect_robots=not (_field(mf, "robots_override") is True
                                and tier == str.__str__(TrustTier.BUNDLED)),
            config_schema=frozenset(_texts(_field(mf, "config_schema"))),
            blocked_statuses=tuple(statuses),
            blocked_markers=(_texts(_field(signals, "body_markers"))
                             if signals is not None else ()),
            blocked_headers=tuple((str.__str__(k), str.__str__(v)) for k, v in headers),
            per_domain_rps=float(_field(rate, "per_domain_rps")),
            burst=int(_field(rate, "burst")),
            timeout_s=timeout_s,
        )


_SEALED_CLASSES.add(_ManifestSnapshot)


# ------------------------------------------------- journal du moteur (T-0028)

_LOGGER_TYPES = (logging.Logger, logging.RootLogger)


def _journal_chain() -> list[Any]:
    """Logger 'cosint.engine' puis ses parents jusqu'a la racine. Arret au
    premier parent qui n'est pas un Logger de la bibliotheque standard (objet
    pose par un module : ni son `parent` ni ses attributs ne sont lus)."""
    chain: list[Any] = []
    lg: Any = log
    while type(lg) in _LOGGER_TYPES and len(chain) < 16:
        chain.append(lg)
        lg = lg.parent
    return chain


def _items(seq: Any) -> tuple[Any, ...]:
    """Contenu d'une liste du journal (handlers, filtres) ; vide si un module
    l'a remplacee par autre chose qu'une liste (son __iter__ n'est pas appele)."""
    return tuple(seq) if type(seq) is list else ()


def _same_items(seq: Any, ref: tuple[Any, ...]) -> bool:
    """Meme liste que `ref`, comparee par identite : aucun __eq__ d'un objet
    pose par un module n'est appele (ni dans le fil de l'engine, ni ailleurs)."""
    return (type(seq) is list and len(seq) == len(ref)
            and all(a is b for a, b in zip(seq, ref)))


def _same_plain(value: Any, ref: Any) -> bool:
    """Niveau ou drapeau egal a `ref`, compare seulement entre int/bool exacts."""
    return value is ref or (type(value) is type(ref) and type(ref) in (int, bool)
                            and value == ref)


def _journal_state() -> tuple[Any, ...]:
    """Configuration qui decide si un avertissement du moteur est ecrit :
    niveau, disabled, propagate, parent, handlers et filtres de chaque logger de
    la chaine, niveau et filtres de leurs handlers, logging.disable()."""
    loggers: dict[int, tuple[Any, ...]] = {}
    handlers: dict[int, tuple[Any, ...]] = {}
    for lg in _journal_chain():
        loggers[id(lg)] = (lg, lg.level, lg.disabled, lg.propagate, lg.parent,
                           _items(lg.handlers), _items(lg.filters), vars(lg).get("manager"))
        for h in _items(lg.handlers):
            handlers[id(h)] = (h, h.level, _items(h.filters))
    return (loggers, handlers, log.manager, log.manager.disable)


def _journal_restore(ref: tuple[Any, ...]) -> bool:
    """Retablit la configuration relevee par _journal_state (un logger de la
    chaine apparu depuis, `logging.getLogger("cosint")` par un module, est
    remis au neutre). True si quelque chose avait change. Limite : les classes
    de logging elles-memes (Logger, Handler) restent modifiables par un
    module, comme toute la bibliotheque standard du processus."""
    loggers, handlers, manager, disable = ref
    changed = False
    seen: set[int] = set()
    # Chaine courante (un logger apparu depuis y est remis au neutre), puis
    # les loggers releves qu'elle n'atteint plus (parent remplace).
    todo = [*_journal_chain(), *(entry[0] for entry in loggers.values())]
    for lg in todo:
        if id(lg) in seen:
            continue
        seen.add(id(lg))
        entry = loggers.get(id(lg))
        if entry is not None and entry[0] is lg:
            _lg, level, disabled, propagate, parent, hs, fs, own_manager = entry
        else:
            level, disabled, propagate, parent = 0, False, True, lg.parent  # 0 : NOTSET
            hs, fs, own_manager = (), (), manager
        # Manager du logger (attribut d'instance pose par logging.getLogger).
        if vars(lg).get("manager") is not own_manager:
            if own_manager is None:
                vars(lg).pop("manager", None)
            else:
                vars(lg)["manager"] = own_manager
            changed = True
        # Comparaisons par identite ou entre int/bool exacts : jamais un
        # __eq__ d'un objet pose par un module (qui pourrait bloquer le fil).
        if not (_same_plain(lg.level, level) and _same_plain(lg.disabled, disabled)
                and _same_plain(lg.propagate, propagate)) or lg.parent is not parent:
            lg.level, lg.disabled, lg.propagate, lg.parent = level, disabled, propagate, parent
            changed = True
        if not _same_items(lg.handlers, hs):
            if type(lg.handlers) is list:
                lg.handlers[:] = list(hs)
            else:
                lg.handlers = list(hs)
            changed = True
        if not _same_items(lg.filters, fs):
            if type(lg.filters) is list:
                lg.filters[:] = list(fs)
            else:
                lg.filters = list(fs)
            changed = True
    for h, level, fs in handlers.values():
        if not _same_plain(h.level, level):
            h.level = level
            changed = True
        if not _same_items(h.filters, fs):
            if type(h.filters) is list:
                h.filters[:] = list(fs)
            else:
                h.filters = list(fs)
            changed = True
    if not _same_plain(manager.disable, disable):
        manager.disable = disable
        changed = True
    if changed:
        for lg in _journal_chain():
            cache = vars(lg).get("_cache")
            if type(cache) is dict:
                cache.clear()
        try:
            manager._clear_cache()
        except Exception:
            pass
    return changed


# ---------------------------------------------------------------- engine

ProgressCallback = Callable[[str, str], None]

# Plafond defensif de Findings conserves par module.
MAX_FINDINGS_PER_MODULE = 1000
# Au-dela du plafond, les findings sont seulement COMPTES (outcome.truncated),
# et ce comptage est lui-meme borne (un generateur infini ne bloque pas).
# Meme borne pour les findings ecartes par le PII gate (outcome.pii_dropped).
MAX_TRUNCATED_COUNTED = 10_000
# Champs distincts journalises par module quand le PII gate ecarte un
# finding (un warning par champ, pas par finding).
MAX_PII_DROP_WARNINGS = 20
# Findings dont l'engine retient l'identite, par voie (run() / emit_finding),
# pour ne compter qu'une fois un meme objet recu par les deux voies. Au-dela,
# un doublon n'est plus reconnu (seuls les compteurs en patiraient).
MAX_DEDUP_TRACKED = 25_000
# Noms de classes du SDK restaurees journalises par run (une fois par nom).
MAX_RESTORE_WARNINGS = 20
# Erreur des modules non termines dans un rapport partiel.
INTERRUPTED_ERROR = "interrompu: le moteur s'est arrete avant la fin de ce module"

PartialReportCallback = Callable[["EngineReport"], None]


class Engine:
    """Orchestrateur cosint v2.

    Chaque module tourne dans un thread de travail (daemon) avec un budget
    temps reel : au-dela, l'outcome est marque status="error", error="timeout",
    le jeton d'annulation du module est leve et l'engine continue. Le run ne
    peut donc jamais bloquer au-dela de `global_timeout_s` (+ ~0.5 s).

    Usage :
        engine = Engine(registry=Registry(), http_client_factory=..., ...)
        report = engine.run(target, modules=["mastodon_profile"])
    """

    def __init__(
        self,
        *,
        registry: Registry,
        http_client_factory: Any,
        rate_bucket_factory: Any,
        cache: Any,
        translator: Any,
        global_timeout_s: float = 90.0,
        max_parallel: int = 4,
        on_progress: Optional[ProgressCallback] = None,
        verbose: bool = False,
        on_partial_report: Optional[PartialReportCallback] = None,
    ) -> None:
        self.registry = registry
        self.http_client_factory = http_client_factory
        self.rate_bucket_factory = rate_bucket_factory
        self.cache = cache
        self.translator = translator
        self.global_timeout_s = max(0.1, float(global_timeout_s))
        self.max_parallel = max(1, int(max_parallel))
        self.on_progress = on_progress
        self.verbose = verbose
        # Appele (thread de l'engine) au depart puis a chaque module termine,
        # avec un rapport partiel : un arret brutal du processus par un module
        # ne fait plus perdre les resultats deja obtenus.
        self.on_partial_report = on_partial_report
        # Jeton remis aux modules sans jeton propre ; les decisions de l'engine
        # lisent son drapeau `_cancelled` (aucun etat partage avec les modules).
        self._cancel = _EVENT()
        self._cancelled = False
        self._module_cancels: list[threading.Event] = []
        self._robots_cache = make_robots_cache()
        # Classes du SDK restaurees deja journalisees (une fois par nom et par run).
        self._restore_lock = _LOCK()
        self._restored_logged: set[str] = set()
        # Configuration du journal du moteur relevee au depart du run (None hors
        # run) et retablie avant chaque avertissement de securite.
        self._journal_ref: Optional[tuple[Any, ...]] = None
        self._journal_logged = False

    # ---------- public API

    def run(
        self,
        target: Target,
        *,
        modules: Optional[list[str]] = None,
        kind_filter: Optional[str] = None,
    ) -> EngineReport:
        """Lance le fan-out sur `target` et retourne un rapport unifie."""
        try:
            return self._run(target, modules=modules, kind_filter=kind_filter)
        finally:
            # Run termine (ou interrompu par une exception) : la configuration
            # du journal relevee pour lui n'est plus retablie par personne. Un
            # fil de module abandonne qui finit plus tard (delai depasse) ne
            # remet donc pas sur le journal un handler retire depuis par
            # l'appelant (flux ferme : « --- Logging error --- »).
            self._journal_ref = None

    def _run(self, target: Target, *, modules: Optional[list[str]],
             kind_filter: Optional[str]) -> EngineReport:
        run_id = uuid.uuid4().hex[:12]
        started_at = datetime.now(timezone.utc)
        _EVENT_CLEAR(self._cancel)
        self._cancelled = False
        self._robots_cache = make_robots_cache()  # cache robots par host, pour ce run
        with self._restore_lock:
            self._restored_logged = set()
            self._journal_logged = False
        # Configuration du journal relevee AVANT tout module de ce run.
        self._journal_ref = _journal_state()
        self._restore_sdk()
        # Cible du moteur : copie neuve lue par les descripteurs d'origine,
        # jamais remise a un module (chacun recoit la sienne, _run_single). Le
        # rapport, les rapports partiels et les correlations ne lisent qu'elle.
        target = copy_target(target)

        records = self._select_records(target, modules=modules, kind_filter=kind_filter)
        # Valeurs de securite de TOUS les modules selectionnes, relevees ici,
        # avant le chargement du premier : jamais relues sur un manifeste.
        snaps = [_ManifestSnapshot.of(rec) for rec in records]

        def snapshot(results: list[Optional[ModuleOutcome]]) -> None:
            if self.on_partial_report is None:
                return
            outs = [
                r if r is not None else ModuleOutcome(
                    slug=snap.slug, version=snap.version,
                    trust_tier=snap.trust_tier,
                    status=_ERROR, error=INTERRUPTED_ERROR,
                )
                for snap, r in zip(snaps, results)
            ]
            try:
                self.on_partial_report(EngineReport(
                    target=target, run_id=run_id, started_at=started_at,
                    finished_at=datetime.now(timezone.utc), outcomes=outs,
                    partial=True,
                ))
            except Exception as exc:
                log.debug("rapport partiel ignore: %s", exc)

        outcomes = self._run_all(records, target, on_change=snapshot, snaps=snaps)
        # Classes du SDK remises en etat pour l'appelant (le rapport, lui, ne
        # lit que des valeurs figees).
        self._restore_sdk()

        correlations: list[dict[str, Any]] = []
        try:
            from core.correlation import correlate_findings
            all_findings = [(o.slug, f) for o in outcomes for f in o.findings]
            correlations = correlate_findings(
                all_findings, target=target,
                tiers_by_slug={o.slug: o.trust_tier for o in outcomes},
            )
        except Exception as exc:
            self._alert("correlation ignoree: %s", exc)

        return EngineReport(
            target=target,
            run_id=run_id,
            started_at=started_at,
            finished_at=datetime.now(timezone.utc),
            outcomes=outcomes,
            correlations=correlations,
        )

    def cancel(self) -> None:
        self._cancelled = True
        _event_set(self._cancel)
        for ev in list(self._module_cancels):
            _event_set(ev)

    def _alert(self, msg: str, *args: Any) -> None:
        """Avertissement de securite du moteur : configuration du journal
        retablie juste avant (un module qui a fait taire le journal 'cosint'
        pendant le run ne le masque pas)."""
        self._restore_journal()
        log.warning(msg, *args)

    def _restore_journal(self) -> None:
        ref = self._journal_ref
        if ref is None:
            return
        try:
            changed = _journal_restore(ref)
        except Exception as exc:  # jamais bloquant pour le run
            log.debug("configuration du journal non retablie: %s", exc)
            return
        if changed:
            with self._restore_lock:
                first = not self._journal_logged
                self._journal_logged = True
            if first:
                log.warning("configuration du journal du moteur modifiee en cours de "
                            "processus, retablie")

    def _restore_sdk(self) -> None:
        """Restaure les classes du SDK (restore_sdk_classes), celles de la
        bibliotheque standard dont depend la boucle (_STDLIB_STATE), celles du
        manifeste et de la fiche du registre (_MANIFEST_STATE) et la
        configuration du journal du moteur ; journalise une fois par nom et par
        run ce qu'un module y avait change."""
        self._restore_journal()
        try:
            names = (restore_class_dicts(_STDLIB_STATE) + restore_class_dicts(_MANIFEST_STATE)
                     + restore_sdk_classes())
        except Exception as exc:  # jamais bloquant pour le run
            log.debug("restauration des classes du SDK impossible: %s", exc)
            return
        if not names:
            return
        with self._restore_lock:
            new = [n for n in dict.fromkeys(names) if n not in self._restored_logged]
            new = new[:max(0, MAX_RESTORE_WARNINGS - len(self._restored_logged))]
            self._restored_logged.update(new)
        if new:
            self._alert("classe du SDK modifiee en cours de processus, restauree : %s",
                        ", ".join(new))

    # ---------- selection

    def _select_records(
        self,
        target: Target,
        *,
        modules: Optional[list[str]] = None,
        kind_filter: Optional[str] = None,
    ) -> list[ModuleRecord]:
        target_kind = target_values(target)[0]
        all_records = self.registry.discover_modules()
        wanted = set(modules) if modules else None
        selected: list[ModuleRecord] = []
        # Un seul enregistrement par slug : jamais deux modules sous le meme
        # nom dans un rapport. Priorite au module embarque, sinon a la version
        # la plus haute.
        by_slug: dict[str, ModuleRecord] = {}
        for rec in all_records.values():
            cur = by_slug.get(rec.slug)
            if cur is None or _record_rank(rec) > _record_rank(cur):
                by_slug[rec.slug] = rec
        for rec in sorted(by_slug.values(), key=lambda r: (r.slug, r.version)):
            if wanted is not None and rec.slug not in wanted:
                continue
            # kind et targets lus dans les instances du manifeste (charge str,
            # jamais `.value` ni un attribut de classe remplace).
            if kind_filter and str.__str__(_field(rec.manifest, "kind")) != kind_filter:
                continue
            if target_kind not in _texts(_field(rec.manifest, "targets")):
                continue
            selected.append(rec)
        return selected

    # ---------- execution (threads + budget temps)

    def _progress(self, slug: str, status: str) -> None:
        if self.on_progress is None:
            return
        try:
            self.on_progress(slug, status)
        except Exception:
            pass

    def _abandon(self, snap: _ManifestSnapshot, box: dict[str, Any], ev: threading.Event,
                 t0: float, status: ModuleStatus, error: str) -> ModuleOutcome:
        """Module hors budget ou annule : jeton leve, requetes en vol coupees,
        findings deja produits conserves."""
        _event_set(ev)
        http = box.get("http")
        if http is not None:
            try:
                http.close()  # coupe les requetes en vol du thread abandonne
            except Exception:
                pass
        # Verrou du module (absent s'il n'a pas encore demarre) : la liste est
        # figee ici, plus rien n'y entre ensuite (box["closed"]).
        with box.get("lock") or _LOCK():
            box["closed"] = True
            box["abandoned"] = True
            findings = list(box.get("findings") or [])
            truncated = int(box.get("truncated") or 0)
            dropped = int(box.get("pii_dropped") or 0)
        return ModuleOutcome(
            slug=snap.slug, version=snap.version,
            trust_tier=snap.trust_tier,
            status=status,
            findings=findings,
            duration_s=time.monotonic() - t0,
            error=error,
            truncated=truncated,
            pii_dropped=dropped,
        )

    def _run_all(self, records: list[ModuleRecord], target: Target,
                 on_change: Optional[Callable[[list[Optional[ModuleOutcome]]], None]] = None,
                 snaps: Optional[list[_ManifestSnapshot]] = None,
                 ) -> list[ModuleOutcome]:
        n = len(records)
        results: list[Optional[ModuleOutcome]] = [None] * n
        # Valeurs de securite relevees par Engine.run avant tout module (sinon
        # ici, toujours avant le premier chargement).
        if snaps is None:
            snaps = [_ManifestSnapshot.of(rec) for rec in records]
        # Budget temps reel PAR module : manifest.rate.per_target_timeout_s.
        limits: list[float] = [snap.timeout_s for snap in snaps]

        def changed() -> None:
            if on_change is not None:
                on_change(results)

        if n:
            changed()
        boxes: list[dict[str, Any]] = [{} for _ in range(n)]
        done_q: "queue.Queue[int]" = queue.Queue()
        pending = deque(range(n))
        running: dict[int, tuple[threading.Thread, threading.Event, float]] = {}
        deadline = time.monotonic() + self.global_timeout_s
        self._module_cancels = []

        while pending or running:
            while (pending and len(running) < self.max_parallel
                   and time.monotonic() < deadline and not self._cancelled):
                idx = pending.popleft()
                rec = records[idx]
                # Classes remises en etat AVANT Thread.start (le fil du module
                # en depend) ; refait au depart du module dans son fil.
                self._restore_sdk()
                ev = _EVENT()
                self._module_cancels.append(ev)
                th = threading.Thread(
                    target=self._worker,
                    args=(idx, rec, target, ev, boxes[idx], done_q, snaps[idx]),
                    name=f"cosint-module-{snaps[idx].slug}", daemon=True,
                )
                running[idx] = (th, ev, time.monotonic())
                self._progress(snaps[idx].slug, "running")
                th.start()
            if not running:
                break
            now = time.monotonic()
            remaining = deadline - now
            if remaining <= 0 or self._cancelled:
                break
            wait = min([remaining, 0.5,
                        *(t0 + limits[i] - now for i, (_t, _e, t0) in running.items())])
            idx: Optional[int]
            try:
                idx = done_q.get(timeout=max(wait, 0.01))
            except queue.Empty:
                idx = None
            if idx is not None and idx in running:
                running.pop(idx)
                results[idx] = boxes[idx].get("outcome")
                if results[idx] is not None:
                    self._progress(snaps[idx].slug, status_text(results[idx].status))
                changed()
            # Budget par module depasse : le module est abandonne, les autres
            # continuent (son creneau est libere).
            now = time.monotonic()
            for i in [i for i, (_t, _e, t0) in running.items() if now - t0 >= limits[i]]:
                _th, ev, t0 = running.pop(i)
                out = boxes[i].get("outcome")
                if out is None:
                    out = self._abandon(
                        snaps[i], boxes[i], ev, t0, _ERROR,
                        f"timeout (budget du module: {limits[i]:g} s)",
                    )
                results[i] = out
                self._progress(snaps[i].slug, status_text(out.status))
                changed()

        cancelled = self._cancelled
        for idx, (_th, ev, t0) in running.items():
            out = boxes[idx].get("outcome")
            if out is None:
                out = self._abandon(
                    snaps[idx], boxes[idx], ev, t0,
                    _CANCELLED if cancelled else _ERROR,
                    "cancelled" if cancelled else "timeout",
                )
            results[idx] = out
            self._progress(snaps[idx].slug, status_text(out.status))
        for idx in pending:
            snap = snaps[idx]
            results[idx] = ModuleOutcome(
                slug=snap.slug, version=snap.version,
                trust_tier=snap.trust_tier,
                status=_CANCELLED,
                error="cancelled" if cancelled else "timeout (budget global epuise)",
            )
            self._progress(snap.slug, status_text(_CANCELLED))
        return [r for r in results if r is not None]

    def _worker(self, idx: int, rec: ModuleRecord, target: Target,
                cancel_ev: threading.Event, box: dict[str, Any],
                done_q: "queue.Queue[int]",
                snap: Optional[_ManifestSnapshot] = None) -> None:
        try:
            box["outcome"] = self._run_single(rec, target, cancel_ev=cancel_ev, box=box,
                                              snap=snap)
        except BaseException as exc:  # le thread ne doit jamais mourir en silence
            snap = snap or _ManifestSnapshot.of(rec)
            box["outcome"] = ModuleOutcome(
                slug=snap.slug, version=snap.version,
                trust_tier=snap.trust_tier,
                status=_ERROR,
                error=f"{type(exc).__name__}: {exc}"[:500],
            )
        finally:
            # Queue/Condition remises en etat avant de prevenir la boucle (un
            # module qui les a modifiees ne la fait pas attendre son delai).
            # Module abandonne (delai, annulation) : la boucle ne l'attend
            # plus et le run peut etre fini ; ce fil ne restaure rien et
            # n'alerte plus (rien ecrit sous la configuration d'un autre run).
            if not box.get("abandoned"):
                try:
                    self._restore_sdk()
                except Exception:
                    pass
            try:
                done_q.put(idx)
            except Exception:  # Queue modifiee par un module : la boucle
                pass           # relit l'outcome au plus tard a son delai

    # ---------- single module run

    def _run_single(self, rec: ModuleRecord, target: Target, *,
                    cancel_ev: Optional[threading.Event] = None,
                    box: Optional[dict[str, Any]] = None,
                    snap: Optional[_ManifestSnapshot] = None) -> ModuleOutcome:
        box = box if box is not None else {}
        cancel_ev = cancel_ev or _EVENT()

        t0 = time.monotonic()
        # Classes du SDK remises en etat avant ce module (un module lance avant
        # lui a pu en remplacer un attribut par type.__setattr__).
        self._restore_sdk()
        # Cible propre a ce module (copie neuve) : ce qu'il y reecrit ne touche
        # ni les autres modules ni la cible du rapport.
        target = copy_target(target)
        # Instantane de securite pris par Engine.run avant tout module ; a
        # defaut (appel direct), ici, toujours AVANT load_module : le code du
        # module (setter `manifest`, __setattr__) recoit le manifeste pendant
        # le chargement.
        snap = snap if snap is not None else _ManifestSnapshot.of(rec)
        try:
            instance = self.registry.load_module(snap.slug, snap.version)
        except Exception as exc:
            return ModuleOutcome(
                slug=snap.slug, version=snap.version,
                trust_tier=snap.trust_tier,
                status=_ERROR,
                duration_s=time.monotonic() - t0,
                error=f"load error: {type(exc).__name__}: {exc}"[:500],
            )

        findings: list[_FindingRecord] = []
        lock = _LOCK()
        box["findings"] = findings
        box["lock"] = lock
        source = f"{snap.slug}@{snap.version}"
        slug = snap.slug
        pii = snap.pii_classes
        warned: set[str] = set()
        # Identite des Findings deja recus, par voie (garde les objets vivants :
        # un id n'est pas reutilise tant qu'il figure ici).
        seen: dict[str, dict[int, Any]] = {"run": {}, "emit": {}}
        status = _OK
        err: Optional[str] = None
        blocked_reason: Optional[str] = None
        # Client HTTP et dossier de travail, gardes par l'engine (jamais relus
        # sur le contexte, dont la classe a pu etre modifiee).
        parts: dict[str, Any] = {}

        def drop(name: Any, altered: bool = False) -> bool:
            """Finding au champ hors manifest.pii_classes (ou illisible,
            `altered`) : ecarte, compte et journalise une fois par champ. Rien
            apres la fin ou l'abandon du module. True = cesser de lire run()."""
            label = (str.__str__(name)[:80] if issubclass(type(name), str)
                     else f"<{type(name).__name__}>")
            key = ("altere:" if altered else "") + label
            with lock:
                if box.get("closed"):
                    return True
                dropped = min(int(box.get("pii_dropped") or 0) + 1, MAX_TRUNCATED_COUNTED)
                box["pii_dropped"] = dropped
                warn = key not in warned and len(warned) < MAX_PII_DROP_WARNINGS
                if warn:
                    warned.add(key)
            if warn and altered:
                self._alert("module %s: finding ecarte, Finding illisible (slot retire ou "
                            "jamais pose apres sa construction)", slug)
            elif warn:
                self._alert("module %s: finding ecarte, champ %r absent de "
                            "manifest.pii_classes", slug, label)
            return dropped >= MAX_TRUNCATED_COUNTED

        def collect(f: Any, route: str = "run") -> bool:
            """PII gate, valeurs figees, tampon source, doublons et plafond par
            module, pour run() comme pour ctx.emit_finding (appelable depuis les
            threads du module). True = cesser de lire run()."""
            if type(f) is not Finding:
                origine = "run() a produit" if route == "run" else "emit_finding a recu"
                raise FatalModuleError(
                    f"{origine} un objet non-Finding: {type(f).__name__}"
                )
            with lock:
                if box.get("closed"):
                    return True
                # Meme objet deja recu par l'autre voie (emit_finding puis yield,
                # ou l'inverse) : ignore, avant tout compteur et tout plafond.
                if id(f) in seen["emit" if route == "run" else "run"]:
                    return False
                mine = seen[route]
                if len(mine) < MAX_DEDUP_TRACKED:
                    mine[id(f)] = f
            # Valeurs relues UNE fois, par les descripteurs captures a l'import :
            # le controle et le rapport portent sur les memes valeurs.
            try:
                values = finding_values(f)
            except AttributeError:
                return drop(None, altered=True)
            name = pii_name(values["field"], pii)
            if name is None:
                return drop(values["field"])
            with lock:
                full = len(findings) >= MAX_FINDINGS_PER_MODULE
            # Hors verrou : peut rappeler du code du module (str(), tzinfo...).
            kept = None if full else _record(values, field=name, source=source)
            with lock:
                if box.get("closed"):
                    return True
                if kept is not None and len(findings) < MAX_FINDINGS_PER_MODULE:
                    findings.append(kept)
                    return False
                cut = int(box.get("truncated") or 0)
                box["truncated"] = min(cut + 1, MAX_TRUNCATED_COUNTED)
            if cut == 0:
                self._alert("module %s: plafond de %d findings atteint",
                            slug, MAX_FINDINGS_PER_MODULE)
            return cut + 1 >= MAX_TRUNCATED_COUNTED

        def sink(f: Any) -> None:
            collect(f, "emit")

        try:
            ctx = self._build_context(rec, target, cancel_ev,
                                      emit_sink=sink, on_pii_drop=drop, snap=snap,
                                      gate_sink=sink, parts=parts)
            box["http"] = parts["http"]
            # Hooks resolus par sdk_hook : ceux de la classe du module, sinon
            # ceux de BaseModule releves a l'import (jamais un attribut que
            # le module, ou un autre, aurait pose sur BaseModule depuis).
            sdk_hook(instance, "bind")(ctx)
            # Equivalent de `with instance as mod:` (meme resolution).
            mod = sdk_hook(instance, "__enter__")()
            leave = sdk_hook(instance, "__exit__")
            try:
                sdk_hook(mod, "setup")(ctx)
                # Cible refusee hors ligne par le module : ni sonde ni run,
                # aucune requete (resultat empty).
                accepted = _accepts_target(mod, target)
                hv = _probe_text(sdk_hook(mod, "probe")(ctx) if accepted else None)
                if hv == "blocked":
                    status = _BLOCKED
                    err = "probe=blocked"
                elif hv not in ("ok", "degraded", None):
                    raise TransientError(f"probe={hv}")
                if status is not _BLOCKED:
                    for f in (sdk_hook(mod, "run")(target, ctx) if accepted else None) or []:
                        if collect(f, "run") or _event_is_set(cancel_ev):
                            break
            except BaseException as inner:
                if not leave(type(inner), inner, inner.__traceback__):
                    raise
            else:
                leave(None, None, None)
        except BlockedByTarget as b:
            status = _BLOCKED
            err = str(b)[:500]
            blocked_reason = reason_text(b.reason, "wall_403")
        except TransientError as t:
            status = _DEGRADED
            err = str(t)[:500]
        except FatalModuleError as fatal:
            status = _ERROR
            err = f"fatal: {fatal}"[:500]
        except ModuleError as me:
            # Statut du module accepte seulement s'il est un membre de
            # ModuleStatus (un statut None, une chaine ou un autre Enum : error).
            status = me.status if status_text(me.status, None) is not None else _ERROR
            err = str(me)[:500]
        except Exception as exc:
            status = _ERROR
            err = f"{type(exc).__name__}: {exc}"[:500]
            # Module deja abandonne (delai, annulation) : son rapport est rendu,
            # plus aucun avertissement a son sujet.
            if box.get("closed"):
                log.debug("module %s a leve une exception non geree: %r", slug, err,
                          exc_info=self.verbose)
            else:
                self._restore_journal()
                log.warning("module %s a leve une exception non geree: %r", slug, err,
                            exc_info=self.verbose)
        finally:
            # Liste figee des la sortie du module (teardown compris) : un thread
            # du module qui emettrait encore n'y ajoute plus rien, sans log.
            with lock:
                box["closed"] = True
            http = parts.get("http")
            if http is not None:
                try:
                    http.close()
                except Exception:
                    pass
            if parts.get("workdir") is not None:
                shutil.rmtree(parts["workdir"], ignore_errors=True)
            with lock:
                seen["run"].clear()
                seen["emit"].clear()

        with lock:
            kept = list(findings)
            truncated = int(box.get("truncated") or 0)
            dropped = int(box.get("pii_dropped") or 0)
        # Rien de garde (aucun resultat, ou tous ecartes par le PII gate) : empty.
        if status is _OK and not kept:
            status = _EMPTY
        return ModuleOutcome(
            slug=snap.slug, version=snap.version,
            trust_tier=snap.trust_tier,
            status=status, findings=kept,
            duration_s=time.monotonic() - t0,
            error=err, blocked_reason=blocked_reason,
            truncated=truncated,
            pii_dropped=dropped,
        )

    # ---------- context

    def _build_context(self, rec: ModuleRecord, target: Target,
                       cancel_ev: Optional[threading.Event] = None, *,
                       emit_sink: Optional[Callable[[Finding], None]] = None,
                       on_pii_drop: Optional[Callable[[Any], Any]] = None,
                       snap: Optional[_ManifestSnapshot] = None,
                       gate_sink: Optional[Callable[[Any], None]] = None,
                       parts: Optional[dict[str, Any]] = None) -> Context:
        # `snap` : instantane pris par Engine.run avant tout module (sinon
        # ici, pour un appel direct sans module charge).
        # `parts` : recoit le client HTTP ("http") et le dossier de travail
        # ("workdir") des leur creation, pour que l'engine les ferme sans les
        # relire sur le contexte.
        parts = parts if parts is not None else {}
        snap = snap if snap is not None else _ManifestSnapshot.of(rec)
        bucket = self.rate_bucket_factory(
            rate_per_second=snap.per_domain_rps,
            burst=snap.burst,
        )
        http = self.http_client_factory(
            allowed_hosts=snap.allowed_hosts,
            user_agent=USER_AGENT,
            rate=bucket,
            respect_robots=snap.respect_robots,
            robots_cache=self._robots_cache,
        )
        parts["http"] = http
        # Namespaced cache par (slug, version) (D14).
        cache = self.cache.namespace(f"{snap.slug}@{snap.version}")
        audit = _InMemoryAuditLog()
        workdir = Path(tempfile.mkdtemp(prefix=f"cosint-{snap.slug}-"))
        parts["workdir"] = workdir

        config_map = MappingProxyType({})

        return Context(
            http_session=http,
            rate_bucket=bucket,
            cache=cache,
            logger=BoundLogger(logging.getLogger(f"cosint.module.{snap.slug}")),
            translate=self.translator,
            config=config_map,
            cancel_token=cancel_ev or self._cancel,
            audit_log=audit,
            workdir=workdir,
            now=lambda: datetime.now(timezone.utc),
            _slug=snap.slug,
            _version=snap.version,
            _pii_classes=snap.pii_classes,
            _pii_value_validators=MappingProxyType({}),
            _emit_sink=emit_sink,
            _alive=True,
            _config_schema=snap.config_schema,
            _blocked=snap.blocked,
            _on_pii_drop=on_pii_drop,
            _gate_sink=gate_sink,
        )
