"""Helpers de test pour auteurs de modules cosint (harness HORS LIGNE).

Surface publique :

* ``CLOUDFLARE`` / ``AKAMAI`` / ``DATADOME`` / ``PERIMETERX`` — sentinelles
  pour ``@expects_blocked_by``.
* ``expects_blocked_by(sentinel)`` — decorateur : le test DOIT lever
  ``BlockedByTarget`` (raison cloudflare pour ``CLOUDFLARE``), sinon echec.
* ``blocked_page_mock`` — fixture pytest (si pytest est installe) qui
  retourne des kwargs ``httpx.Response`` de pages de challenge connues.
* ``module_harness(module_root=...)`` — context manager qui charge le module
  depuis son dossier, lui injecte un Context reel dont le ScopedHttpClient
  passe par ``httpx.MockTransport`` : chaque requete (dans le scope) recoit
  la fixture courante (``harness.feed_fixture("hit")``). Aucun acces reseau,
  aucune resolution DNS.
* ``run_fixture_probes(module_root)`` — sondes hit/miss/blocked/soft_404
  utilisees par ``cosint module probe`` (pas besoin de pytest). Un module
  ``offline: true`` ne rejoue que ``miss``.

PII gate : ``harness.run(...)`` rend les Findings BRUTS de ``run()`` (champ
non filtre, ``source`` non tamponne), pour que les tests d'un module voient
exactement ce qu'il produit ; l'engine, lui, ecarte tout champ absent de
``manifest.pii_classes``. Les Findings passes a ``ctx.emit_finding`` (filtres
et tamponnes par emit_finding) arrivent dans ``harness.emitted``. Les sondes
(``run_fixture_probes``) appliquent le gate comme l'engine : seuls les
champs declares comptent.

Le Context du harness est scelle comme celui de l'engine (D23), sauf
``http_session`` et ``_emit_sink``, que des tests de modules remplacent.
Configuration et horloge se donnent a la construction :
``ModuleHarness(root, config={"cle": "v"}, now=lambda: instant)`` (ou
``module_harness(module_root=root, config=..., now=...)``) ; par defaut
config vide et ``datetime.now(timezone.utc)``. Un autre contexte se derive
aussi par ``dataclasses.replace(harness.ctx, config=...)``.
Celui des sondes est scelle sans exception. Comme dans l'engine, pii_classes,
hotes autorises, config_schema et blocked_signals sont figes AVANT le
chargement du module (_ManifestSnapshot de l'engine), qui recoit une copie
profonde du manifeste (``harness.manifest`` reste celui lu sur le disque).
La cible passee a ``run()`` porte des hints en dict ordinaire, comme celle
que l'engine remet a chaque module (copie propre au module).

Fixtures : le fichier est celui declare dans ``manifest.probe`` (hit, miss,
blocked, soft_404) ou ``fixtures/<nom>.*``. Statut/en-tetes par defaut :

    hit 200 · miss 404 · blocked/cf_challenge 403 + en-tetes Cloudflare ·
    soft_404 200 · rate_limit 429 + Retry-After

surchargeables par ``fixtures/<nom>.meta.json`` ({"status": int, "headers": {}}).

``probe.canary_miss: true`` (manifeste) : tant que la fixture courante est
``hit``, une requete dont l'URL ne contient pas la cible passee a
``harness.run(...)`` recoit la fixture ``miss`` (statut, en-tetes et corps).
Sert aux modules qui recontrolent chaque resultat avec un nom tire au hasard.
Sans effet sur les autres fixtures, ni avant le premier ``run``.
"""
from __future__ import annotations

import functools
import json
import shutil
import tempfile
import threading
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import MappingProxyType
from typing import Any, Callable, Iterator, Mapping, Optional
from urllib.parse import unquote, urlparse

import httpx

from core import USER_AGENT
from core.module_base import (
    BlockedByTarget,
    BlockedReason,
    Context,
    Finding,
    Target,
    finding_values,
    pii_name,
    reason_text,
)

try:  # pytest est une dependance de dev : le harness fonctionne sans.
    import pytest  # type: ignore
except ImportError:  # pragma: no cover
    pytest = None  # type: ignore

# --------------------------------------------------------------- sentinelles

CLOUDFLARE = "cloudflare"
AKAMAI = "akamai"
DATADOME = "datadome"
PERIMETERX = "perimeterx"

# IP publique documentaire renvoyee par le resolver factice (jamais contactee).
_FAKE_PUBLIC_IP = "93.184.216.34"

FIXTURE_DEFAULTS: dict[str, tuple[int, dict[str, str]]] = {
    "hit": (200, {}),
    "miss": (404, {}),
    "blocked": (403, {"server": "cloudflare", "cf-mitigated": "challenge"}),
    "cf_challenge": (403, {"server": "cloudflare", "cf-mitigated": "challenge"}),
    "soft_404": (200, {}),
    "rate_limit": (429, {"retry-after": "3"}),
}

_CONTENT_TYPES = {
    ".json": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
}


# ------------------------------------------------------------- decorators

def expects_blocked_by(sentinel: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Le test decore doit lever BlockedByTarget (raison coherente)."""
    def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        @functools.wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> None:
            try:
                fn(*args, **kwargs)
            except BlockedByTarget as exc:
                if sentinel == CLOUDFLARE and exc.reason != BlockedReason.CLOUDFLARE:
                    raise AssertionError(
                        f"blocage attendu par {sentinel}, recu {reason_text(exc.reason)}"
                    ) from exc
                return
            raise AssertionError(f"BlockedByTarget attendu (sentinelle {sentinel})")
        return wrapper
    return decorator


def _blocked_page(name: str) -> dict[str, Any]:
    if name == "cloudflare_interstitial":
        return {
            "status_code": 403,
            "html": "<title>Just a moment...</title>",
            "headers": {"cf-mitigated": "challenge", "server": "cloudflare"},
        }
    if name == "akamai_bot_manager":
        return {
            "status_code": 429,
            "html": "<h1>Reference #18.abc</h1>",
            "headers": {"server": "AkamaiGHost"},
        }
    return {"status_code": 403, "html": ""}


if pytest is not None:
    @pytest.fixture
    def blocked_page_mock() -> Callable[[str], dict[str, Any]]:
        """Factory produisant un kwargs dict pour ``httpx.Response(**page)``."""
        return _blocked_page
else:  # pragma: no cover
    def blocked_page_mock() -> Callable[[str], dict[str, Any]]:  # type: ignore[misc]
        return _blocked_page


# ------------------------------------------------------------ harness API

def _load_manifest(module_root: Path) -> Any:
    from core.manifest_schema import ModuleManifest
    from core.manifest_yaml import load_manifest_file
    # Lecture bornee (alias, fusions, taille) : voir core/manifest_yaml.py.
    raw = load_manifest_file(module_root / "manifest.yaml")
    return ModuleManifest.model_validate(raw)


def fixture_path(module_root: Path, manifest: Any, name: str) -> Optional[Path]:
    """Fichier de fixture pour `name` (manifest.probe puis fixtures/<name>.*)."""
    declared = None
    probe = getattr(manifest, "probe", None)
    if probe is not None:
        key = "blocked" if name == "cf_challenge" else name
        declared = getattr(probe, key, None)
    if declared:
        p = (module_root / declared).resolve()
        try:
            p.relative_to(module_root.resolve())
        except ValueError:
            return None  # jamais hors du dossier module
        if p.is_file():
            return p
    fx = module_root / "fixtures"
    if fx.is_dir():
        for cand in sorted(fx.glob(f"{name}.*")):
            if cand.is_file() and not cand.name.endswith(".meta.json"):
                return cand
    return None


class _InMemoryAudit:
    findings_emitted = 0
    retry_count = 0
    sleep_calls = 0
    ua_rotations = 0
    rate_violations = 0
    egress_hosts: frozenset[str] = frozenset()
    bytes_written_outside_workdir = 0

    def record(self, **_: Any) -> None:
        return None


class _NullCache:
    def get(self, k: str) -> None: return None
    def set(self, k: str, v: bytes, ttl_s: int) -> None: return None
    def delete(self, k: str) -> None: return None
    def has(self, k: str) -> bool: return False


class _HarnessContext(Context):
    """Context des tests de modules : scelle comme celui de l'engine, sauf
    les deux attributs que des tests remplacent (client HTTP route par hote,
    sink pour verifier ctx.emit_finding)."""
    _WRITABLE_AFTER_INIT = frozenset({"http_session", "_emit_sink"})


class ModuleHarness:
    """Module charge + Context hors ligne (httpx.MockTransport).

    `sealed=True` : Context scelle sans exception, comme dans l'engine
    (utilise par les sondes de `cosint module probe`).
    `config` : configuration du module (ctx.config, ctx.require), vide par
    defaut. `now` : horloge du contexte (ctx.now), UTC courante par defaut."""

    def __init__(self, module_root: Path, *, sealed: bool = False,
                 config: Optional[Mapping[str, Any]] = None,
                 now: Optional[Callable[[], datetime]] = None) -> None:
        from core.engine import BoundLogger, _field, _ManifestSnapshot
        from core.http import make_http_client
        from core.registry import instantiate_module
        import logging

        self.module_root = Path(module_root).resolve()
        self.manifest = _load_manifest(self.module_root)
        mf = self.manifest
        # Valeurs de securite figees AVANT le chargement du module, qui recoit
        # en plus une copie profonde : un setter `manifest` (ou __setattr__) du
        # module ne peut elargir ni pii_classes ni scope.domains du harness.
        # Relevees comme dans l'engine (_ManifestSnapshot : dictionnaire des
        # instances pydantic, builtins immuables) : un module charge avant
        # dans le meme processus, qui aurait modifie les classes du manifeste,
        # n'y change rien.
        snap = _ManifestSnapshot.of_manifest(mf)
        self._snap = snap
        self._pii: frozenset[str] = snap.pii_classes
        # Module declare `offline: true` : aucun hote autorise dans le harness.
        # Une requete envoyee malgre la declaration leve ScopeViolation et fait
        # echouer la sonde, meme si le linter (A070) n'a rien vu.
        allowed = snap.allowed_hosts
        config_schema = snap.config_schema
        blocked = snap.blocked
        self.module = instantiate_module(self.module_root, mf.model_copy(deep=True))
        self._lock = threading.Lock()
        self._current: Optional[str] = None
        # Cible du dernier run() (minuscules) et option probe.canary_miss.
        self._target_value: str = ""
        self._canary_miss = _field(_field(mf, "probe"), "canary_miss") is True
        self._hits: Counter[str] = Counter()
        self._requests: Counter[tuple[str, str]] = Counter()
        self.requests: list[httpx.Request] = []
        # Findings passes a ctx.emit_finding (deja filtres et tamponnes).
        self.emitted: list[Finding] = []
        self.rate_violations = 0
        self.workdir = Path(tempfile.mkdtemp(prefix=f"cosint-test-{snap.slug}-"))
        self.http = make_http_client(
            allowed_hosts=allowed,
            user_agent=USER_AGENT,
            respect_robots=True,
            transport=httpx.MockTransport(self._handle),
            resolver=lambda host: [_FAKE_PUBLIC_IP],
        )
        self.ctx = (Context if sealed else _HarnessContext)(
            http_session=self.http,
            rate_bucket=_NoRate(),
            cache=_NullCache(),
            logger=BoundLogger(logging.getLogger(f"cosint.test.{snap.slug}")),
            translate=lambda s, **_: s,
            config=MappingProxyType(dict(config or {})),
            cancel_token=threading.Event(),
            audit_log=_InMemoryAudit(),
            workdir=self.workdir,
            now=now if now is not None else (lambda: datetime.now(timezone.utc)),
            _slug=snap.slug,
            _version=snap.version,
            _pii_classes=self._pii,
            _pii_value_validators=MappingProxyType({}),
            _emit_sink=self.emitted.append,
            _alive=True,
            _config_schema=config_schema,
            _blocked=blocked,
        )
        self.module.bind(self.ctx)
        try:
            self.module.setup(self.ctx)
        except BaseException:
            # setup() refuse (ex. Context scelle des sondes) : rien ne reste ouvert.
            self.http.close()
            shutil.rmtree(self.workdir, ignore_errors=True)
            raise

    # ---- transport factice
    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
            name = self._current
            # probe.canary_miss : pendant le rejeu de `hit`, une requete dont
            # l'URL ne contient pas la cible recoit la fixture `miss` (sinon un
            # module qui recontrole avec un nom au hasard le « trouverait »).
            if (name == "hit" and self._canary_miss and self._target_value
                    and self._target_value not in unquote(str(request.url)).lower()):
                name = "miss"
            if name is not None:
                self._hits[name] += 1
        if name is None:
            return httpx.Response(599, text="aucune fixture chargee (feed_fixture)")
        status, headers, body = self._fixture_response(name)
        return httpx.Response(status, headers=headers, content=body)

    def _fixture_response(self, name: str) -> tuple[int, dict[str, str], bytes]:
        status, headers = FIXTURE_DEFAULTS.get(name, (200, {}))
        headers = dict(headers)
        path = fixture_path(self.module_root, self.manifest, name)
        body = b""
        if path is not None:
            body = path.read_bytes()
            ctype = _CONTENT_TYPES.get(path.suffix.lower())
            if ctype:
                headers.setdefault("content-type", ctype)
        meta = self.module_root / "fixtures" / f"{name}.meta.json"
        if meta.is_file():
            data = json.loads(meta.read_text(encoding="utf-8"))
            status = int(data.get("status", status))
            headers.update({str(k).lower(): str(v) for k, v in (data.get("headers") or {}).items()})
        return status, headers, body

    # ---- API tests
    def feed_fixture(self, name: str) -> None:
        with self._lock:
            self._current = name

    def fixture_hits(self, name: str) -> int:
        return self._hits[name]

    @property
    def egress_hosts(self) -> set[str]:
        return {(urlparse(str(r.url)).hostname or "").lower() for r in self.requests}

    @property
    def retry_attempts(self) -> int:
        return sum(c - 1 for c in self._requests.values() if c > 1)

    def run(self, value: str, kind: Optional[str] = None) -> list[Finding]:
        """Findings BRUTS de run() : ni PII gate ni tampon de source (voir
        l'en-tete du module ; l'engine, lui, applique les deux)."""
        # Premier kind du manifeste, par sa charge str (jamais `.value`).
        k = kind or str.__str__(self.manifest.targets[0])
        with self._lock:
            self._target_value = str(value).strip().lower()
        return list(self.module.run(Target(kind=k, value=value), self.ctx) or [])

    def close(self) -> None:
        try:
            self.module.teardown(self.ctx)
        except Exception:
            pass
        self.http.close()
        shutil.rmtree(self.workdir, ignore_errors=True)


class _NoRate:
    rate_per_second = 1000.0

    def acquire(self, tokens: float = 1.0, timeout: float = 30.0) -> None:
        return None


# Retro-compat : ancien nom expose.
HarnessState = ModuleHarness


@contextmanager
def module_harness(*, module_root: Path, config: Optional[Mapping[str, Any]] = None,
                   now: Optional[Callable[[], datetime]] = None) -> Iterator[ModuleHarness]:
    h = ModuleHarness(module_root, config=config, now=now)
    try:
        yield h
    finally:
        h.close()


# ------------------------------------------------------- sondes fixtures

_PROBE_EXPECT = {
    "hit": "au moins un Finding",
    "miss": "zero Finding, sans exception",
    "blocked": "BlockedByTarget",
    "soft_404": "zero Finding (faux positif HTTP 200)",
}


def _replay_fixture(module_root: Path, name: str) -> dict[str, str]:
    """Charge le module, lui rejoue la fixture `name` et rend l'entree de sonde.

    Si le module ne se charge pas, l'entree rendue a pour fixture "load".
    PII gate comme dans l'engine : seuls comptent les Findings dont le champ
    est declare dans manifest.pii_classes (les autres sont signales).
    """
    try:
        h = ModuleHarness(module_root, sealed=True)
    except Exception as exc:
        return {"fixture": "load", "status": "FAIL",
                "detail": f"chargement impossible: {type(exc).__name__}: {exc}"}
    try:
        h.feed_fixture(name)
        try:
            raw = h.run("cosint_probe")
            pii = h._pii                 # fige avant le chargement du module
            # Comme l'engine : champ relu par le descripteur d'origine, Finding
            # illisible (slot retire) ecarte.
            dropped: list[str] = []
            found: list[Any] = []
            for f in raw:
                if isinstance(f, Finding):
                    try:
                        champ = finding_values(f)["field"]
                    except AttributeError:
                        dropped.append("<illisible>")
                        continue
                else:
                    champ = f.field
                if pii_name(champ, pii) is None:
                    dropped.append(repr(champ)[:80])
                else:
                    found.append(f)
            found += h.emitted
            if name == "hit":
                ok = len(found) > 0
            elif name == "blocked":
                ok = False
            else:
                ok = len(found) == 0
            detail = f"{len(found)} finding(s)"
            if dropped:
                detail += (f", {len(dropped)} ecarte(s) (champ hors pii_classes ou "
                           f"Finding illisible : {', '.join(sorted(set(dropped)))})")
        except BlockedByTarget as exc:
            ok = name == "blocked"
            detail = f"blocked: {reason_text(exc.reason, '?')}"
        except Exception as exc:
            ok = False
            detail = f"{type(exc).__name__}: {exc}"[:300]
        return {
            "fixture": name, "status": "PASS" if ok else "FAIL",
            "detail": f"attendu {_PROBE_EXPECT[name]} — obtenu {detail}",
        }
    finally:
        h.close()


def run_fixture_probes(module_root: Path) -> list[dict[str, str]]:
    """Rejoue hit/miss/blocked(/soft_404) hors ligne.

    Retourne [{fixture, status: PASS|FAIL, detail}]. Si une fixture
    obligatoire (hit, miss, blocked) manque : une seule entree
    {fixture: "fixtures", status: "FAIL", detail: "no fixtures ..."}.

    Module `offline: true` : seule `miss` est rejouee (une entree), et aucun
    fichier de fixture n'est exige.
    """
    from core.engine import _field
    module_root = Path(module_root).resolve()
    try:
        manifest = _load_manifest(module_root)
    except Exception as exc:
        return [{"fixture": "manifest", "status": "FAIL", "detail": f"manifeste invalide: {exc}"}]
    # Lu dans l'instance (comme l'engine), jamais par un attribut de classe.
    if _field(manifest, "offline") is True:
        # hit, blocked et soft_404 dependent d'une reponse HTTP que ce module ne
        # lit jamais. `miss` reste un vrai controle : le module se charge, ne
        # plante pas, ne trouve rien pour la valeur de sonde et n'envoie rien
        # (aucun hote autorise dans le harness : une requete leve ScopeViolation).
        result = _replay_fixture(module_root, "miss")
        if result["fixture"] == "miss":
            result["detail"] += " ; module hors ligne : hit et blocked non rejouees"
        return [result]
    names = ["hit", "miss", "blocked"]
    if getattr(manifest.probe, "soft_404", None):
        names.append("soft_404")
    missing = [n for n in names if fixture_path(module_root, manifest, n) is None]
    if missing:
        return [{"fixture": "fixtures", "status": "FAIL",
                 "detail": f"no fixtures: fichiers manquants pour {', '.join(missing)}"}]
    results: list[dict[str, str]] = []
    for name in names:
        result = _replay_fixture(module_root, name)
        if result["fixture"] == "load":
            return [result]
        results.append(result)
    return results


__all__ = [
    "AKAMAI",
    "CLOUDFLARE",
    "DATADOME",
    "FIXTURE_DEFAULTS",
    "HarnessState",
    "ModuleHarness",
    "PERIMETERX",
    "blocked_page_mock",
    "expects_blocked_by",
    "fixture_path",
    "module_harness",
    "run_fixture_probes",
]
