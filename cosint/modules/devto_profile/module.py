"""DEV Community Profile — module par defaut COSINT 2.0.

Lit le profil public d'un membre de DEV Community (dev.to) via l'endpoint
documente de l'API Forem v1 ``GET /api/users/by_username?url=<username>``,
sans cle ni authentification.

Regles (enforced au lint + runtime, voir MODULE_SDK.md)
------------------------------------------------------
- Reseau UNIQUEMENT via ctx.http_session (scope : dev.to).
- 429 -> TransientError(retry_after) ; ctx.is_blocked(resp) AVANT parsing.
- 404 / corps sans profil -> zero finding ; JSON invalide -> Degraded.
- Aucun retry, sleep, rotation d'UA cote module.
- Aucune donnee d'authentification n'est lue ni emise.
"""
from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote, urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedReason,
    Degraded,
    Finding,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from datetime import datetime

    from core.sdk import Context, ProbeContext, Target


SITE = "dev.to"
API_URL = "https://dev.to/api/users/by_username?url={username}"
PUBLIC_BASIS = "donnee publique volontairement publiee"

# Identifiant DEV Community (spec : ^[A-Za-z0-9_]{1,30}$).
_USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{1,30}$")
# Comptes lies : GitHub (alnum + tirets, 39 max) et X (alnum + _, 15 max).
_GITHUB_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
_X_RE = re.compile(r"^[A-Za-z0-9_]{1,15}$")

_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}
_JOINED_RE = re.compile(r"^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$")


def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


def normalize_username(value: str) -> Optional[str]:
    """Reduit la cible a un identifiant dev.to, ou None si invalide.

    Accepte ``ben``, ``@ben``, `` ben `` et une URL de profil
    ``https://dev.to/ben`` (ou ``dev.to/ben``). Tout autre host -> None.
    """
    v = (value or "").strip()
    if not v:
        return None
    if "/" in v:
        try:
            parts = urlsplit(v if "://" in v else "https://" + v)
            host = (parts.hostname or "").lower()
        except ValueError:  # ex. "http://[x" : IPv6 invalide
            return None
        if host.startswith("www."):
            host = host[4:]
        if host != SITE:
            return None
        segments = [s for s in parts.path.split("/") if s]
        if not segments:
            return None
        v = segments[0]
    v = v.lstrip("@")
    if not _USERNAME_RE.match(v):
        return None
    return v


def parse_joined_at(raw: str) -> str:
    """'Dec 27, 2015' -> '2015-12-27' (sans dependre de la locale).

    Valeur brute conservee si le format change cote dev.to.
    """
    m = _JOINED_RE.match(raw.strip())
    if m:
        month = _MONTHS.get(m.group(1).lower())
        day = int(m.group(2))
        if month and 1 <= day <= 31:
            return f"{int(m.group(3)):04d}-{month:02d}-{day:02d}"
    return raw.strip()


def _text(data: dict[str, Any], key: str, limit: int = 500) -> Optional[str]:
    raw = data.get(key)
    if isinstance(raw, str) and raw.strip():
        return raw.strip()[:limit]
    return None


def _http_url(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    try:
        parts = urlsplit(raw)
        if parts.scheme in ("http", "https") and parts.hostname:
            return raw
    except ValueError:
        pass
    return None


class Module(BaseModule):
    """Connecteur username -> profil public DEV Community."""

    MANIFEST = "manifest.yaml"

    # Exposes pour les tests (le linter interdit importlib dans tests/).
    normalize_username = staticmethod(normalize_username)
    parse_joined_at = staticmethod(parse_joined_at)

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        return normalize_username(target.value) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        try:
            resp = ctx.http_session.head(f"https://{SITE}/", timeout=5.0)
        except Blocked:
            raise
        except ModuleError:
            # Racine injoignable ou redirigee hors scope : l'API peut repondre.
            return ModuleStatus.DEGRADED
        if ctx.is_blocked(resp):
            return ModuleStatus.BLOCKED
        if resp.status_code >= 500:
            return ModuleStatus.DEGRADED
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        username = normalize_username(target.value)
        if username is None:
            return
        yield from self._lookup(username, ctx)
        ctx.check_cancel()

    def _lookup(self, username: str, ctx: "Context") -> Iterator[Finding]:
        url = API_URL.format(username=quote(username, safe=""))
        try:
            resp = ctx.http_session.get(url, timeout=10.0)
        except (TransientError, Blocked):
            raise
        except ModuleError as exc:
            # Redirection vers un host hors scope (ScopeViolation) : on
            # degrade proprement au lieu de suivre.
            if type(exc).__name__ == "ScopeViolation":
                raise Degraded("tld_not_supported") from exc
            raise

        # 429 = limite de debit : erreur transitoire (pas un blocage WAF).
        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)

        if resp.status_code == 404:
            return

        if resp.status_code in (502, 503, 504):
            raise TransientError(
                f"upstream {resp.status_code} on {url}", retry_after_s=2.0
            )

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        # Soft-404 : 200 sans profil exploitable.
        if not isinstance(data, dict) or "id" not in data:
            return
        canonical = data.get("username")
        if not isinstance(canonical, str) or not _USERNAME_RE.match(canonical):
            return

        yield from self._findings(data, canonical, resp.content, ctx.now())

    def _findings(
        self, data: dict[str, Any], canonical: str, body: bytes, now: "datetime"
    ) -> Iterator[Finding]:
        evidence = Finding.evidence_hash(body)
        profile_url = f"https://{SITE}/{canonical}"

        def mk(field: str, value: str, conf: float, breakdown: dict[str, float],
               site: str = SITE, url: str = profile_url) -> Finding:
            return Finding(
                site=site,
                url=url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown=breakdown,
                rgpd_basis=PUBLIC_BASIS,
            )

        yield mk("profile_url", profile_url, 0.95,
                 {"api_200": 0.5, "id_present": 0.25, "username_echoed": 0.2})
        yield mk("username", canonical, 0.95,
                 {"api_200": 0.5, "id_present": 0.25, "username_echoed": 0.2})

        name = _text(data, "name", 200)
        if name:
            yield mk("name", name, 0.80, {"api_200": 0.5, "field_present": 0.3})

        website = _http_url(_text(data, "website_url", 500))
        if website:
            yield mk("website", website, 0.80, {"api_200": 0.5, "field_present": 0.3})

        github = _text(data, "github_username", 64)
        if github and _GITHUB_RE.match(github):
            yield mk("username", github, 0.75,
                     {"api_200": 0.5, "linked_account": 0.25},
                     site="github.com", url=f"https://github.com/{github}")

        twitter = _text(data, "twitter_username", 64)
        if twitter:
            twitter = twitter.lstrip("@")
        if twitter and _X_RE.match(twitter):
            yield mk("username", twitter, 0.75,
                     {"api_200": 0.5, "linked_account": 0.25},
                     site="x.com", url=f"https://x.com/{twitter}")

        avatar = _http_url(_text(data, "profile_image", 2000))
        if avatar:
            yield mk("avatar_url", avatar, 0.85, {"api_200": 0.5, "field_present": 0.35})

        location = _text(data, "location", 200)
        if location:
            yield mk("location", location, 0.60, {"api_200": 0.4, "field_present": 0.2})

        bio = _text(data, "summary", 500)
        if bio:
            yield mk("bio", bio, 0.60, {"api_200": 0.4, "field_present": 0.2})

        joined = _text(data, "joined_at", 64)
        if joined:
            yield mk("created_at", parse_joined_at(joined), 0.90,
                     {"api_200": 0.5, "field_present": 0.4})

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("devto_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
