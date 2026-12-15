"""Bluesky Public Profile — module par defaut COSINT 2.0 (bundled).

Interroge l'AppView publique officielle du reseau Bluesky
(``public.api.bsky.app/xrpc/app.bsky.actor.getProfile``), sans
authentification. Le robots.txt de l'hote autorise explicitement l'acces
(``User-agent: * / Allow: /``).

Contrat
-------
BaseModule (api_version 1.0). Voir MODULE_SDK.md.

- Reseau UNIQUEMENT via ctx.http_session, une seule requete par cible.
- 429 -> TransientError (Retry-After, sinon ratelimit-reset, sinon 60 s).
- ctx.is_blocked(resp) AVANT tout parsing.
- 400 ``InvalidRequest`` (profil introuvable / identifiant refuse) -> zero
  finding ; 404 -> zero finding ; 5xx -> TransientError ; JSON invalide ->
  Degraded.
- v1 : pas de resolution plc.directory (alsoKnownAs / PDS).
"""
from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Iterator, Optional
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
    from core.sdk import Context, ProbeContext, Target


API_HOST = "public.api.bsky.app"
PROFILE_ENDPOINT = f"https://{API_HOST}/xrpc/app.bsky.actor.getProfile"
HEALTH_ENDPOINT = f"https://{API_HOST}/xrpc/_health"
SITE = "bsky.app"
DEFAULT_SUFFIX = ".bsky.social"
INVALID_HANDLE = "handle.invalid"

_HANDLE_RE = re.compile(r"^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$")
_DID_RE = re.compile(r"^did:(plc|web):[a-z0-9._:%-]{1,200}$")
_URL_RE = re.compile(r"https?://\S+")
_URL_TRAILING = ".,;:!?)]}>'\"…"
_MAX_BIO_URLS = 10
_MAX_HANDLE_LEN = 253

_PUBLIC = "donnee publique volontairement publiee"
_TECH = "metadonnee technique"


# ------------------------------------------------------------ normalisation

def normalize_actor(value: str) -> tuple[Optional[str], bool]:
    """Ramene une cible ``social``/``username`` a un acteur AT Protocol.

    Retourne ``(actor, variant)`` ; ``actor`` vaut None si la cible ne peut
    pas etre un handle ou un DID valide. ``variant`` est True quand un nom
    d'utilisateur nu contenant ``_`` (interdit dans un handle Bluesky) a ete
    converti en ``-`` : les findings sont alors emis avec une confiance
    reduite, ce n'est qu'une hypothese.

    Regles (spec 2.9) : retrait du ``@`` initial, minuscules ; sans ``.`` et
    sans prefixe ``did:`` -> suffixe ``.bsky.social`` ; validation par regex.
    Accepte aussi une URL de profil ``https://bsky.app/profile/<acteur>``.
    """
    v = (value or "").strip()
    if not v:
        return None, False
    low = v.lower()
    if "://" in low or low.startswith(("bsky.app/", "www.bsky.app/")):
        try:
            parts = urlsplit(v if "://" in v else "https://" + v)
            host = (parts.hostname or "").lower()
        except ValueError:  # ex. "http://[x" : IPv6 invalide
            return None, False
        segs = [s for s in parts.path.split("/") if s]
        if host not in ("bsky.app", "www.bsky.app") or len(segs) < 2 or segs[0] != "profile":
            return None, False
        v = segs[1]
    a = v.lstrip("@").strip().lower()
    if not a:
        return None, False
    variant = False
    if a.startswith("did:"):
        return (a, False) if _DID_RE.match(a) else (None, False)
    if "." not in a:
        if "_" in a:
            a = a.replace("_", "-")
            variant = True
        a = a + DEFAULT_SUFFIX
    if len(a) > _MAX_HANDLE_LEN or not _HANDLE_RE.match(a):
        return None, False
    return a, variant


def extract_urls(text: str) -> list[str]:
    """URLs ``https?://\\S+`` de la bio, ponctuation finale retiree, dedupliquees."""
    out: list[str] = []
    for m in _URL_RE.finditer(text or ""):
        u = m.group(0).rstrip(_URL_TRAILING)
        if len(u) > len("https://") and u not in out:
            out.append(u)
        if len(out) >= _MAX_BIO_URLS:
            break
    return out


def _retry_after(headers: object, now_ts: float) -> float:
    """Retry-After (secondes) sinon ratelimit-reset (epoch) sinon 60 s."""
    get = getattr(headers, "get", None)
    if get is None:
        return 60.0
    raw = get("Retry-After") or get("retry-after")
    if raw is not None:
        try:
            return max(0.0, float(str(raw)))
        except (TypeError, ValueError):
            pass
    reset = get("ratelimit-reset") or get("RateLimit-Reset")
    if reset is not None:
        try:
            return max(0.0, float(str(reset)) - now_ts)
        except (TypeError, ValueError):
            pass
    return 60.0


class Module(BaseModule):
    """Connecteur social/username pour les profils publics Bluesky."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", host=API_HOST)

    def accepts_target(self, target: "Target") -> bool:
        return normalize_actor(target.value)[0] is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        try:
            resp = ctx.http_session.get(HEALTH_ENDPOINT, timeout=5.0)
        except Blocked:
            raise
        except ModuleError:
            # Racine injoignable ou redirigee hors scope : l'API peut repondre.
            return ModuleStatus.DEGRADED
        if resp.status_code == 429:
            return ModuleStatus.DEGRADED
        if ctx.is_blocked(resp):
            return ModuleStatus.BLOCKED
        if resp.status_code >= 500:
            return ModuleStatus.DEGRADED
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        actor, variant = normalize_actor(target.value)
        if actor is None:
            return
        url = f"{PROFILE_ENDPOINT}?actor={quote(actor, safe=':.')}"
        try:
            resp = ctx.http_session.get(url, timeout=10.0)
        except ModuleError as exc:
            # Redirection hors scope (ScopeViolation, non exportee par le SDK).
            if type(exc).__name__ == "ScopeViolation":
                raise Degraded(f"redirection hors scope: {exc}") from exc
            raise
        ctx.check_cancel()

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers, ctx.now().timestamp()),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)

        if resp.status_code == 400:
            # Profil introuvable ou identifiant refuse par l'API : pas une erreur.
            try:
                err = json.loads(resp.text)
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                raise Degraded(f"400 sans JSON lisible: {exc}") from exc
            if isinstance(err, dict) and err.get("error") == "InvalidRequest":
                return
            raise Degraded(f"400 inattendu: {str(err)[:200]}")

        if resp.status_code == 404:
            return

        if resp.status_code >= 500:
            raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        if not isinstance(data, dict):
            return
        did = data.get("did")
        if not isinstance(did, str) or not _DID_RE.match(did.lower()):
            return  # soft-404 : 200 sans DID exploitable

        yield from self._findings(data, did, variant, resp.content, ctx)

    # ------------------------------------------------------------ parsing

    def _findings(self, data: dict, did: str, variant: bool, raw: bytes,
                  ctx: "Context") -> Iterator[Finding]:
        evidence = Finding.evidence_hash(raw)
        now = ctx.now()
        scale = 0.5 if variant else 1.0

        handle_raw = data.get("handle")
        handle = handle_raw.strip().lower() if isinstance(handle_raw, str) else ""
        has_handle = bool(handle) and handle != INVALID_HANDLE and bool(_HANDLE_RE.match(handle))
        profile_url = f"https://bsky.app/profile/{handle if has_handle else did}"

        def make(field: str, value: str, conf: float, signal: str,
                 basis: str = _PUBLIC) -> Finding:
            base = 0.5 if conf > 0.5 else round(conf * 0.6, 4)
            breakdown = {"api_200": round(base * scale, 4),
                         signal: round((conf - base) * scale, 4)}
            if variant:
                breakdown["underscore_to_hyphen_guess"] = 0.0
            return Finding(
                site=SITE,
                url=profile_url,
                field=field,
                value=value,
                confidence=round(conf * scale, 4),
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown=breakdown,
                rgpd_basis=basis,
            )

        yield make("profile_url", profile_url, 0.95, "did_resolved")

        if has_handle:
            yield make("handle", handle, 0.95, "handle_echoed")
            if not handle.endswith(DEFAULT_SUFFIX):
                # Handle sur domaine personnalise = controle DNS/.well-known prouve.
                yield make("domain", handle, 0.85, "custom_domain_handle")

        display = data.get("displayName")
        if isinstance(display, str) and display.strip():
            yield make("display_name", display.strip()[:200], 0.75, "field_present")

        avatar = data.get("avatar")
        if isinstance(avatar, str) and avatar.startswith("https://"):
            yield make("avatar_url", avatar, 0.90, "field_present")

        bio = data.get("description")
        if isinstance(bio, str) and bio.strip():
            yield make("bio", bio.strip()[:2000], 0.60, "field_present")
            for u in extract_urls(bio):
                yield make("url", u, 0.50, "regex_extracted")

        website = data.get("website")
        if isinstance(website, str) and website.strip():
            yield make("website", website.strip()[:500], 0.80, "field_present")

        yield make("did", did, 0.99, "did_present", basis=_TECH)

        followers = data.get("followersCount")
        if isinstance(followers, int) and not isinstance(followers, bool) and followers >= 0:
            yield make("followers_count", str(followers), 0.90, "field_present", basis=_TECH)

        created = data.get("createdAt")
        if isinstance(created, str) and created.strip():
            yield make("created_at", created.strip(), 0.90, "field_present", basis=_TECH)

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("bluesky_blocked", reason=reason.value, host=API_HOST)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
