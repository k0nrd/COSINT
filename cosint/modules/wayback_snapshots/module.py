"""Wayback Machine Capture History — module par defaut COSINT 2.0 (kind meta).

Lit uniquement les metadonnees d'archivage publiques de la Wayback Machine
(Internet Archive), sans cle et en lecture seule :

1. ``GET https://archive.org/wayback/available?url={t}`` — instantane le
   plus proche (API de disponibilite).
2. ``GET https://web.archive.org/cdx/search/cdx?url={t}&output=json
   &fl=timestamp,original,statuscode&collapse=timestamp:4&limit=40`` — une
   ligne par annee : la premiere ligne est la toute premiere capture
   (premiere vue) et la liste des annees donne l'activite.
3. ``GET https://web.archive.org/cdx/search/cdx?url={t}&output=json
   &fl=timestamp,original,statuscode&limit=-1`` — derniere capture.

Ecart assume par rapport a la spec initiale (4 requetes) : la requete
« premiere capture » (limit=1) est fusionnee avec la frise annuelle
(collapse=timestamp:4), dont la premiere ligne est identique. Le serveur CDX
repond en 10 a 26 s par requete pour un domaine tres archive : une requete
de moins garde le module sous le budget global de l'engine.

Jamais de ``matchType=domain`` (expire au-dela de 40 s) ni de Save Page Now.

Regles : reseau uniquement via ctx.http_session, ctx.is_blocked() avant tout
parsing, aucun retry/sleep cote module, ctx.check_cancel() entre requetes.
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote, urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedReason,
    Degraded,
    Finding,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

SITE = "web.archive.org"
AVAILABLE_URL = "https://archive.org/wayback/available?url={t}"
CDX_URL = (
    "https://web.archive.org/cdx/search/cdx?url={t}&output=json"
    "&fl=timestamp,original,statuscode"
)
YEARS_QUERY = "&collapse=timestamp:4&limit=40"
LAST_QUERY = "&limit=-1"

# Le serveur CDX met souvent 10 a 26 s a repondre (mesure 2026-11-09).
AVAILABLE_TIMEOUT_S = 15.0
CDX_TIMEOUT_S = 30.0
# Budget total du run : sous manifest.rate.per_target_timeout_s (60 s, impose
# par le moteur), marge comprise pour l'attente du limiteur de debit.
RUN_BUDGET_S = 52.0
MIN_REQUEST_S = 3.0

MAX_TARGET_LEN = 2048
_HOST_RE = re.compile(r"^[a-z0-9_]([a-z0-9_.-]{0,251}[a-z0-9_])?$")
_TS_RE = re.compile(r"^\d{14}$")
_BASIS_TECH = "metadonnee technique"


def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


def _normalise_host(raw: str) -> Optional[str]:
    host = raw.strip().strip(".").lower()
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return None
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return None
    if not _HOST_RE.match(host):
        return None
    return host


def normalise_target(value: str) -> Optional[str]:
    """Cible -> valeur du parametre ``url=`` (sans schema), ou None si invalide.

    - URL complete (``scheme://`` ou chemin apres l'hote) : hote normalise
      (minuscules, sans ``www.``, IDNA) + chemin + requete, sans fragment.
    - e-mail : domaine apres le dernier ``@``.
    - sinon : hote nu.
    """
    v = (value or "").strip()
    if not v or len(v) > MAX_TARGET_LEN or any(c.isspace() for c in v):
        return None
    if "://" not in v and "@" in v and "/" not in v:
        v = v.rsplit("@", 1)[1]
    try:
        parts = urlsplit(v if "://" in v else "http://" + v)
        hostname = parts.hostname
        _ = parts.port  # leve ValueError sur un port invalide (« javascript:alert(1) »)
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not hostname:
        return None
    host = _normalise_host(hostname)
    if host is None:
        return None
    path = parts.path or ""
    if path in ("", "/") and not parts.query:
        return host
    out = host + (path or "/")
    if parts.query:
        out += "?" + parts.query
    return out


def ts_to_iso(ts: object) -> Optional[str]:
    """``YYYYMMDDhhmmss`` -> ``YYYY-MM-DDThh:mm:ssZ`` (None si invalide)."""
    s = str(ts or "")
    if not _TS_RE.match(s):
        return None
    try:
        dt = datetime.strptime(s, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _force_https(url: str) -> str:
    if url.startswith("http://"):
        return "https://" + url[len("http://"):]
    return url


def _original_host(original: str) -> Optional[str]:
    try:
        host = urlsplit(original if "://" in original else "http://" + original).hostname
    except ValueError:
        return None
    return _normalise_host(host) if host else None


def _cdx_rows(data: Any) -> list[list[str]]:
    """Lignes CDX sans l'en-tete ; toute autre forme JSON = aucune ligne."""
    if not isinstance(data, list) or not data:
        return []
    rows = [r for r in data if isinstance(r, list) and r and isinstance(r[0], str)]
    if rows and rows[0] and rows[0][0] == "timestamp":
        rows = rows[1:]
    return [r for r in rows if _TS_RE.match(r[0])]


class _CdxUnavailable(Exception):
    """5xx, timeout ou statut inattendu du serveur CDX (non fatal)."""


def _cdx_timeout(deadline: float) -> float:
    """Delai de la prochaine requete CDX, borne par le budget restant."""
    left = deadline - time.monotonic()
    if left < MIN_REQUEST_S:
        raise _CdxUnavailable("budget temps du module epuise")
    return min(CDX_TIMEOUT_S, left)


class Module(BaseModule):
    """Historique d'archivage Wayback Machine d'une page ou d'un domaine."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : l'Internet Archive demande un debit tres
        # bas, chaque requete est reservee a la recherche elle-meme.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _get_json(self, url: str, ctx: "Context", *, timeout: float, cdx: bool) -> Any:
        """GET + classification. Retourne (json, empreinte), ou None sur 404.

        Leve TransientError (429 / 5xx sur l'API de disponibilite), Blocked,
        Degraded (JSON invalide) ou _CdxUnavailable (5xx / timeout CDX).
        """
        try:
            resp = ctx.http_session.get(url, timeout=timeout)
        except TransientError as exc:
            if cdx:
                raise _CdxUnavailable(str(exc)) from exc
            raise

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT and resp.status_code < 500:
                raise TransientError(
                    "rate_limit",
                    retry_after_s=_retry_after(resp.headers.get("Retry-After")),
                )
            if reason != BlockedReason.RATE_LIMIT:
                raise Blocked(reason, detail=url)

        if resp.status_code == 404:
            return None

        if resp.status_code != 200:
            if cdx:
                raise _CdxUnavailable(f"status {resp.status_code}")
            if resp.status_code >= 500:
                raise TransientError(
                    f"upstream {resp.status_code} on {url}",
                    retry_after_s=_retry_after(resp.headers.get("Retry-After")),
                )
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            return json.loads(resp.text), Finding.evidence_hash(resp.content)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        t = normalise_target(target.value)
        if t is None:
            return
        q = quote(t, safe="")
        deadline = time.monotonic() + RUN_BUDGET_S

        cdx_problem: Optional[str] = None

        # 1. API de disponibilite (instantane le plus proche).
        got = self._get_json(AVAILABLE_URL.format(t=q), ctx,
                             timeout=AVAILABLE_TIMEOUT_S, cdx=False)
        if got is not None:
            data, evidence = got
            yield from self._closest_findings(data, evidence, ctx)

        # 2. Frise annuelle CDX : premiere capture + annees d'activite.
        ctx.check_cancel()
        years_rows: list[list[str]] = []
        years_evidence = ""
        try:
            got = self._get_json(CDX_URL.format(t=q) + YEARS_QUERY, ctx,
                                 timeout=_cdx_timeout(deadline), cdx=True)
            if got is not None:
                years_rows = _cdx_rows(got[0])
                years_evidence = got[1]
        except _CdxUnavailable as exc:
            cdx_problem = str(exc)

        if years_rows:
            yield from self._first_findings(years_rows, years_evidence, t, ctx)

        # 3. Derniere capture (inutile si la frise est vide ou CDX en panne).
        if years_rows and cdx_problem is None:
            ctx.check_cancel()
            try:
                got = self._get_json(CDX_URL.format(t=q) + LAST_QUERY, ctx,
                                     timeout=_cdx_timeout(deadline), cdx=True)
                if got is not None:
                    last_rows = _cdx_rows(got[0])
                    if last_rows:
                        yield from self._last_findings(last_rows[-1], got[1], ctx)
            except _CdxUnavailable as exc:
                cdx_problem = str(exc)

        if cdx_problem is not None:
            self._log.warning("wayback_cdx_unavailable", detail=cdx_problem[:200])
            raise Degraded("cdx_unavailable")

    # --------------------------------------------------------- findings

    def _closest_findings(self, data: Any, evidence: str, ctx: "Context") -> Iterator[Finding]:
        if not isinstance(data, dict):
            return
        snaps = data.get("archived_snapshots")
        closest = snaps.get("closest") if isinstance(snaps, dict) else None
        if not isinstance(closest, dict) or closest.get("available") is not True:
            return
        raw_url = closest.get("url")
        iso = ts_to_iso(closest.get("timestamp"))
        if not isinstance(raw_url, str) or not raw_url.startswith(
            ("http://web.archive.org/web/", "https://web.archive.org/web/")
        ) or iso is None:
            return
        snap_url = _force_https(raw_url)[:MAX_TARGET_LEN]
        now = ctx.now()
        breakdown = {"api_200": 0.5, "available_true": 0.3, "timestamp_valid": 0.15}
        yield Finding(
            site=SITE, url=snap_url, field="url", value=snap_url,
            confidence=0.95, source="", fetched_at=now, raw_evidence=evidence,
            confidence_breakdown=breakdown, rgpd_basis=_BASIS_TECH,
        )
        yield Finding(
            site=SITE, url=snap_url, field="closest_snapshot", value=iso,
            confidence=0.95, source="", fetched_at=now, raw_evidence=evidence,
            confidence_breakdown=breakdown, rgpd_basis=_BASIS_TECH,
        )

    def _first_findings(self, rows: list[list[str]], evidence: str, t: str,
                        ctx: "Context") -> Iterator[Finding]:
        first = rows[0]
        ts = first[0]
        iso = ts_to_iso(ts)
        original = first[1] if len(first) > 1 and isinstance(first[1], str) else ""
        now = ctx.now()
        first_url = (
            f"https://web.archive.org/web/{ts}/{original}"[:MAX_TARGET_LEN]
            if original else f"https://web.archive.org/web/{ts}/{t}"
        )
        if iso is not None:
            yield Finding(
                site=SITE, url=first_url, field="first_seen", value=iso,
                confidence=0.95, source="", fetched_at=now, raw_evidence=evidence,
                confidence_breakdown={"cdx_200": 0.5, "first_row": 0.3, "timestamp_valid": 0.15},
                rgpd_basis=_BASIS_TECH,
            )
        if original:
            yield Finding(
                site=SITE, url=first_url, field="url", value=first_url,
                confidence=0.90, source="", fetched_at=now, raw_evidence=evidence,
                confidence_breakdown={"cdx_200": 0.5, "first_row": 0.3, "original_present": 0.1},
                rgpd_basis=_BASIS_TECH,
            )
            host = _original_host(original)
            if host:
                yield Finding(
                    site=SITE, url=first_url, field="domain", value=host,
                    confidence=0.90, source="", fetched_at=now, raw_evidence=evidence,
                    confidence_breakdown={"cdx_200": 0.5, "host_parsed": 0.4},
                    rgpd_basis=_BASIS_TECH,
                )
        years = sorted({r[0][:4] for r in rows})
        if years:
            yield Finding(
                site=SITE, url=f"https://web.archive.org/web/*/{t}"[:MAX_TARGET_LEN],
                field="capture_years", value=", ".join(years),
                confidence=0.90, source="", fetched_at=now, raw_evidence=evidence,
                confidence_breakdown={"cdx_200": 0.5, "collapse_year": 0.4},
                rgpd_basis=_BASIS_TECH,
            )

    def _last_findings(self, row: list[str], evidence: str, ctx: "Context") -> Iterator[Finding]:
        iso = ts_to_iso(row[0])
        if iso is None:
            return
        original = row[1] if len(row) > 1 and isinstance(row[1], str) else ""
        last_url = f"https://web.archive.org/web/{row[0]}/{original}"[:MAX_TARGET_LEN]
        yield Finding(
            site=SITE, url=last_url, field="last_seen", value=iso,
            confidence=0.95, source="", fetched_at=ctx.now(), raw_evidence=evidence,
            confidence_breakdown={"cdx_200": 0.5, "last_row": 0.3, "timestamp_valid": 0.15},
            rgpd_basis=_BASIS_TECH,
        )

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("wayback_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
