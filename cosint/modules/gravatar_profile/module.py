"""Gravatar Public Profile — profil public associe a une adresse e-mail.

L'adresse est normalisee (espaces retires, minuscules) puis hachee en
SHA-256 LOCALEMENT : seule l'empreinte quitte la machine.

Requetes
--------
1. ``GET https://api.gravatar.com/v3/profiles/{h}`` — API REST documentee,
   sans cle (100 requetes/heure). robots.txt de api.gravatar.com interdit
   ``/v3/`` pour l'indexation : exception documentee dans le manifeste
   (``robots_override``, tier bundled uniquement).
2. Repli strict ``GET https://gravatar.com/avatar/{h}?d=404&s=80`` quand le
   profil n'est pas public (404) : ``200 image/*`` => ``avatar_url``.

Hors du tier bundled (copie hors de ``modules/``), le registre ramene le
module a ``local`` et le REFUSE (L004 : robots_override reserve au tier
bundled) : il ne s'execute jamais avec robots.txt applique.

Regles : reseau UNIQUEMENT via ctx.http_session, ctx.is_blocked() avant
tout parsing, aucun retry/sleep, ctx.check_cancel() entre les requetes.
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    BlockedReason,
    Degraded,
    Finding,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target


API_HOST = "api.gravatar.com"
AVATAR_HOST = "gravatar.com"
SITE = "gravatar.com"

_HEX64 = re.compile(r"^[0-9a-f]{64}$")

# Services dont le dernier segment de l'URL verifiee est un identifiant.
_USERNAME_SERVICES = frozenset(
    {"twitter", "github", "instagram", "mastodon", "tiktok", "twitch"}
)

_PUBLIC = "donnee publique volontairement publiee"


def normalize_email(value: str) -> str:
    """Normalisation documentee : strip + minuscules (+ prefixe mailto: retire)."""
    v = (value or "").strip()
    if v.lower().startswith("mailto:"):
        v = v[7:].strip()
    return v.lower()


def gravatar_hash(value: str) -> str:
    """Empreinte Gravatar : sha256(email.strip().lower()).

    Une empreinte SHA-256 deja calculee (64 hex) est acceptee telle quelle.
    """
    v = normalize_email(value)
    if _HEX64.match(v):
        return v
    return hashlib.sha256(v.encode("utf-8")).hexdigest()


def _retry_after(resp: Any, now_ts: float) -> float:
    """Delai avant nouvel essai : X-RateLimit-Reset (epoch) puis Retry-After, sinon 60 s."""
    headers = resp.headers or {}
    reset = headers.get("X-RateLimit-Reset")
    if reset is not None:
        try:
            return max(1.0, float(str(reset)) - now_ts)
        except (TypeError, ValueError):
            pass
    raw = headers.get("Retry-After")
    if raw is not None:
        try:
            return max(0.0, float(str(raw)))
        except (TypeError, ValueError):
            pass
    return 60.0


def _host_of(url: str) -> str:
    try:
        host = (urlsplit(url).hostname or "").lower()
    except ValueError:
        return ""
    return host[4:] if host.startswith("www.") else host


def _is_http_url(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        parts = urlsplit(value.strip())
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def _last_segment(url: str) -> str:
    try:
        path = urlsplit(url).path
    except ValueError:
        return ""
    segs = [s for s in path.split("/") if s]
    if not segs:
        return ""
    return segs[-1].lstrip("@").strip()


def _text(value: Any, limit: int = 500) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


class Module(BaseModule):
    """Connecteur email -> profil Gravatar public (par empreinte SHA-256)."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        return bool(normalize_email(target.value))

    def probe(self, ctx: "Context") -> ModuleStatus:
        try:
            resp = ctx.http_session.head(f"https://{AVATAR_HOST}/", timeout=5.0)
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

    # ------------------------------------------------------------ run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        if not normalize_email(target.value):
            return
        h = gravatar_hash(target.value)

        try:
            found, fallback = yield from self._profile(h, ctx)
        except BlockedByTarget as exc:
            # Defensif : en production le module est bundled (robots_override)
            # et une copie non bundled est refusee par le registre (L004).
            # Cette branche ne sert que sous un contexte qui applique
            # robots.txt malgre tout (harness SDK, respect_robots=True) :
            # repli strict sur l'avatar, autorise par robots.txt.
            if exc.reason != BlockedReason.ROBOTS_DISALLOW:
                raise
            found, fallback = False, True
        if found or not fallback:
            return

        ctx.check_cancel()
        yield from self._avatar(h, ctx)

    # ------------------------------------------------------------ profil v3

    def _profile(self, h: str, ctx: "Context"):  # -> Generator[Finding, None, tuple[bool, bool]]
        url = f"https://{API_HOST}/v3/profiles/{h}"
        resp = self._get(url, ctx)

        if resp.status_code == 429 or (
            resp.status_code != 200
            and str(resp.headers.get("X-RateLimit-Remaining", "")).strip() == "0"
        ):
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp, ctx.now().timestamp()),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)

        if resp.status_code == 404:
            return False, True  # profil non public : repli avatar

        if resp.status_code in (502, 503, 504):
            raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        # Soft-404 : 200 sans profil exploitable.
        if not isinstance(data, dict) or "error" in data or not _is_http_url(data.get("profile_url")):
            return False, True

        evidence = Finding.evidence_hash(resp.content)
        now = ctx.now()
        profile_url = str(data["profile_url"]).strip()
        hash_match = str(data.get("hash") or "").lower() == h

        def mk(field: str, value: str, conf: float, breakdown: dict[str, float],
               site: str = SITE) -> Finding:
            return Finding(
                site=site,
                url=profile_url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown=breakdown,
                rgpd_basis=_PUBLIC,
            )

        base = {"api_200": 0.5}
        if hash_match:
            base["hash_echoed"] = 0.1

        def bd(total: float) -> dict[str, float]:
            out = dict(base)
            rest = round(total - sum(out.values()), 4)
            if rest > 0:
                out["field_present"] = rest
            return out

        yield mk("profile_url", profile_url, 0.90, bd(0.90))

        display = _text(data.get("display_name"), 200)
        if display:
            yield mk("display_name", display, 0.75, bd(0.75))

        avatar = data.get("avatar_url")
        if _is_http_url(avatar):
            yield mk("avatar_url", str(avatar).strip(), 0.90, bd(0.90))

        accounts = data.get("verified_accounts")
        if isinstance(accounts, list):
            seen: set[str] = set()
            for acc in accounts[:50]:
                if not isinstance(acc, dict) or acc.get("is_hidden") is not False:
                    continue
                acc_url = acc.get("url")
                if not _is_http_url(acc_url):
                    continue
                acc_url = str(acc_url).strip()
                if acc_url in seen:
                    continue
                seen.add(acc_url)
                host = _host_of(acc_url) or SITE
                yield mk("profile_url", acc_url, 0.85,
                         {"api_200": 0.5, "verified_by_gravatar": 0.35}, site=host)
                service = str(acc.get("service_type") or "").lower()
                if service in _USERNAME_SERVICES:
                    user = _last_segment(acc_url)
                    if user:
                        yield mk("username", user[:200], 0.75,
                                 {"api_200": 0.5, "verified_by_gravatar": 0.25}, site=host)

        company = _text(data.get("company"), 200)
        if company:
            yield mk("company", company, 0.65, bd(0.65))

        job = _text(data.get("job_title"), 200)
        if job:
            yield mk("job_title", job, 0.60, bd(0.60))

        location = _text(data.get("location"), 200)
        if location:
            yield mk("location", location, 0.60, bd(0.60))

        bio = _text(data.get("description"), 1000)
        if bio:
            yield mk("bio", bio, 0.60, bd(0.60))

        links = data.get("links")
        if isinstance(links, list):
            for link in links[:50]:
                if isinstance(link, dict) and _is_http_url(link.get("url")):
                    yield mk("website", str(link["url"]).strip(), 0.70, bd(0.70))

        return True, False

    # ------------------------------------------------------------ repli avatar

    def _avatar(self, h: str, ctx: "Context") -> Iterator[Finding]:
        url = f"https://{AVATAR_HOST}/avatar/{h}?d=404&s=80"
        resp = self._get(url, ctx)

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp, ctx.now().timestamp()),
            )
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if resp.status_code == 404:
            return
        if resp.status_code in (502, 503, 504):
            raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)
        if resp.status_code != 200:
            return
        ctype = str(resp.headers.get("content-type", "")).lower()
        if not ctype.startswith("image/"):
            return  # 200 non image = faux positif

        avatar_url = f"https://{AVATAR_HOST}/avatar/{h}"
        yield Finding(
            site=SITE,
            url=avatar_url,
            field="avatar_url",
            value=avatar_url,
            confidence=0.80,
            source="",
            fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(resp.content or avatar_url.encode()),
            confidence_breakdown={"avatar_200": 0.5, "image_content_type": 0.3},
            rgpd_basis=_PUBLIC,
        )

    # ------------------------------------------------------------ http

    @staticmethod
    def _get(url: str, ctx: "Context") -> Any:
        try:
            return ctx.http_session.get(url, timeout=10.0)
        except (TransientError, BlockedByTarget, ModuleCancelled):
            raise
        except ModuleError as exc:
            # ScopeViolation (redirection hors scope) : jamais suivie.
            raise Degraded(f"tld_not_supported: {exc}") from exc

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("gravatar_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
