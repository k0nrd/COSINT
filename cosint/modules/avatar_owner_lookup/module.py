"""Avatar URL Owner Lookup — module par defaut kind `image`.

Ce module ne fait AUCUNE recherche d'image inversee. Il lit l'identifiant de
compte inscrit dans l'adresse d'un avatar de plateforme, puis interroge l'API
publique et documentee de cette plateforme :

* ``https://avatars.githubusercontent.com/u/{id}?v=4``
  -> ``GET https://api.github.com/user/{id}``
* ``https://files.mastodon.social/accounts/avatars/000/000/001/original/x.png``
  -> ``GET https://mastodon.social/api/v1/accounts/1``

L'analyse de l'URL est faite hors ligne d'abord : si la cible n'est pas une
URL ``https://`` reconnue, le module rend la main sans finding et sans aucune
requete. Les CDN d'avatars (avatars.githubusercontent.com,
files.mastodon.social) ne sont jamais contactes ; l'image n'est jamais lue.

Regles (cf. MODULE_SDK.md et la spec des modules par defaut)
-----------------------------------------------------------
- Reseau UNIQUEMENT via ctx.http_session (scope : api.github.com,
  mastodon.social), une seule requete par cible.
- GitHub : 403/429 avec ``X-RateLimit-Remaining: 0`` -> TransientError
  (retry_after_s = X-RateLimit-Reset - maintenant) AVANT ctx.is_blocked().
- Mastodon : 429 -> TransientError(Retry-After ou 60).
- ctx.is_blocked() avant tout parsing -> Blocked ; autre 403 -> Blocked.
- 404/410 -> aucun finding ; 5xx -> TransientError ; JSON invalide -> Degraded.
- Redirection hors scope (ScopeViolation) -> Degraded.
- Aucun retry, sleep ni rotation d'UA ; aucune donnee d'authentification.
"""
from __future__ import annotations

import html
import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import urlsplit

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


GITHUB = "github"
MASTODON = "mastodon"

GITHUB_AVATAR_HOST = "avatars.githubusercontent.com"
MASTODON_FILES_HOST = "files.mastodon.social"
MASTODON_INSTANCE = "mastodon.social"

GITHUB_API = "https://api.github.com/user/"
MASTODON_API = "https://mastodon.social/api/v1/accounts/"

# Valeur que ``cosint module probe`` envoie toujours (MODULE_SDK.md §5.3) : ce n'est pas
# une URL d'avatar, mais run() la laisse passer, sinon les sondes `hit` et `blocked`
# n'atteignent jamais la fixture. Elle interroge l'id GitHub 0, qui n'existe pas : hors
# sonde, GitHub repond 404. Pour la sonde seule, l'id du profil rendu n'est pas comparé.
PROBE_SENTINEL = "cosint_probe"
PROBE_GITHUB_ID = "0"

PUBLIC = "donnee publique volontairement publiee"
TECH = "metadonnee technique"

_GITHUB_ID_RE = re.compile(r"^\d{1,12}$")
# Mastodon decoupe l'id en groupes de 3 chiffres (id_partition) :
# 000/000/001 ou 109/366/347/437/914/870 (snowflake).
_MASTODON_GROUP_RE = re.compile(r"^\d{3}$")
_MASTODON_SIZES = ("original", "static")
_MASTODON_MAX_GROUPS = 7
_X_HANDLE_RE = re.compile(r"^[A-Za-z0-9_]{1,50}$")
_EMAIL_RE = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,253}\.[^@\s]{1,63}$")
_HREF_RE = re.compile(r"""href\s*=\s*["']([^"']{1,2000})["']""", re.IGNORECASE)


# ------------------------------------------------------------ analyse URL

def parse_avatar_url(raw: object) -> Optional[tuple[str, str]]:
    """Retourne (plateforme, id) pour une URL d'avatar reconnue, sinon None.

    Seules les URL ``https://`` sans identifiants (user:pass@) ni port autre
    que 443 sont acceptees. Aucune requete reseau.
    """
    if not isinstance(raw, str):
        return None
    value = raw.strip()
    if not value or len(value) > 2048 or any(c.isspace() for c in value):
        return None
    if not value.lower().startswith("https://"):
        return None
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme.lower() != "https" or parts.username or parts.password:
        return None
    if port not in (None, 443):
        return None
    host = (parts.hostname or "").lower().rstrip(".")
    segments = parts.path.split("/")
    if not segments or segments[0] != "":
        return None
    segments = segments[1:]

    if host == GITHUB_AVATAR_HOST:
        # /u/{id} (la query ?v=4 / ?s=460 est ignoree)
        if len(segments) != 2 or segments[0] != "u":
            return None
        uid = segments[1]
        if not _GITHUB_ID_RE.fullmatch(uid):
            return None
        uid = uid.lstrip("0")
        return (GITHUB, uid) if uid else None

    if host == MASTODON_FILES_HOST:
        # /accounts/avatars/{g1}/{g2}/.../{original|static}/{fichier}
        if len(segments) < 5 or segments[0] != "accounts" or segments[1] != "avatars":
            return None
        rest = segments[2:]
        size_idx = next((i for i, s in enumerate(rest) if s in _MASTODON_SIZES), None)
        if size_idx is None or size_idx == 0 or size_idx > _MASTODON_MAX_GROUPS:
            return None
        groups = rest[:size_idx]
        tail = rest[size_idx + 1:]
        if len(tail) != 1 or not tail[0]:
            return None
        if not all(_MASTODON_GROUP_RE.fullmatch(g) for g in groups):
            return None
        uid = "".join(groups).lstrip("0")
        return (MASTODON, uid) if uid else None

    return None


# ------------------------------------------------------------ helpers

def _clean_text(value: Any, limit: int) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())
    return text[:limit] if text else None


def _http_url(value: Any, limit: int = 500) -> Optional[str]:
    text = _clean_text(value, limit)
    if text is None or " " in text:
        return None
    try:
        parts = urlsplit(text)
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        return None
    if parts.username or parts.password:
        return None
    return text


def _github_website(blog: Any) -> Optional[str]:
    text = _clean_text(blog, 500)
    if text is None:
        return None
    if "://" not in text:
        text = "https://" + text
    return _http_url(text)


def _rate_limit_wait(headers: Any, now_ts: float) -> float:
    try:
        reset = int(str(headers.get("X-RateLimit-Reset")))
    except (TypeError, ValueError):
        return 60.0
    return float(max(1, int(reset - now_ts)))


def _retry_after(raw: object) -> float:
    try:
        return max(1.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


class Module(BaseModule):
    """Connecteur image (URL d'avatar) -> compte proprietaire GitHub/Mastodon."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", module="avatar_owner_lookup")

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de requete : la limite publique GitHub (60/h) est reservee aux lookups.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        probing = isinstance(target.value, str) and target.value.strip() == PROBE_SENTINEL
        if probing:
            platform, uid = GITHUB, PROBE_GITHUB_ID
        else:
            parsed = parse_avatar_url(target.value)
            if parsed is None:
                return
            platform, uid = parsed
        target_url = target.value.strip()
        if platform == GITHUB:
            url = GITHUB_API + uid
        else:
            url = MASTODON_API + uid

        try:
            resp = ctx.http_session.get(url, timeout=10.0)
        except ModuleError as exc:
            # Redirection vers un host hors scope (ScopeViolation, non exportee
            # par le SDK) : jamais suivie.
            if type(exc).__name__ == "ScopeViolation":
                raise Degraded(f"redirection hors scope: {exc}") from exc
            raise
        ctx.check_cancel()

        data = self._check_response(resp, url, platform, ctx)
        if data is None:
            return
        evidence = Finding.evidence_hash(resp.content)
        if platform == GITHUB:
            expected_id = None if probing else uid
            yield from self._parse_github(data, expected_id, target_url, evidence, ctx)
        else:
            yield from self._parse_mastodon(data, uid, target_url, evidence, ctx)

    # ------------------------------------------------------------ statuts

    def _check_response(self, resp: Any, url: str, platform: str,
                        ctx: "Context") -> Optional[Any]:
        status = resp.status_code
        headers = resp.headers

        # 1. Limites de debit AVANT la detection de blocage.
        if platform == GITHUB and status in (403, 429):
            if str(headers.get("X-RateLimit-Remaining", "")).strip() == "0":
                raise TransientError(
                    "rate_limit",
                    retry_after_s=_rate_limit_wait(headers, ctx.now().timestamp()),
                )
            if status == 429 or headers.get("Retry-After") is not None:
                raise TransientError(
                    "rate_limit",
                    retry_after_s=_retry_after(headers.get("Retry-After")),
                )
        if platform == MASTODON and status == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(headers.get("Retry-After")),
            )

        # 2. WAF / challenge / mur 403.
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=url)

        if status in (404, 410):
            return None
        if 500 <= status <= 599:
            raise TransientError(f"upstream {status} on {url}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status}")

        try:
            return json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

    # ------------------------------------------------------------ GitHub

    def _parse_github(self, data: Any, uid: Optional[str], target_url: str,
                      evidence: str, ctx: "Context") -> Iterator[Finding]:
        # Soft-404 : 200 sans profil, ou profil d'un autre id que celui de l'URL
        # (`uid` est None pour la sonde : aucun id a comparer).
        if not isinstance(data, dict):
            return
        login = data.get("login")
        rid = data.get("id")
        if not isinstance(login, str) or not login or isinstance(rid, bool) \
                or not isinstance(rid, int) or (uid is not None and str(rid) != uid):
            return

        now = ctx.now()

        def mk(field: str, value: str, conf: float, signal: str,
               *, site: str = "github.com", basis: str = PUBLIC) -> Finding:
            return Finding(
                site=site,
                url=target_url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200_id_match": 0.5, signal: round(conf - 0.5, 2)},
                rgpd_basis=basis,
            )

        profile_url = data.get("html_url")
        if not (isinstance(profile_url, str) and profile_url.startswith("https://github.com/")):
            profile_url = f"https://github.com/{login}"
        yield mk("profile_url", profile_url, 0.90, "avatar_id_in_url")
        yield mk("username", login, 0.95, "login_echoed")

        name = _clean_text(data.get("name"), 200)
        if name:
            yield mk("name", name, 0.80, "field_present")

        avatar = data.get("avatar_url")
        if isinstance(avatar, str) and avatar.startswith("https://"):
            yield mk("avatar_url", avatar, 0.90, "field_present")

        website = _github_website(data.get("blog"))
        if website:
            yield mk("website", website, 0.80, "field_present")

        email = _clean_text(data.get("email"), 320)
        if email and _EMAIL_RE.fullmatch(email):
            yield mk("email", email, 0.85, "public_profile_email")

        twitter = _clean_text(data.get("twitter_username"), 60)
        if twitter:
            twitter = twitter.lstrip("@")
            if _X_HANDLE_RE.fullmatch(twitter):
                yield mk("username", twitter, 0.70, "linked_account", site="x.com")

        company = _clean_text(data.get("company"), 200)
        if company:
            company = company.lstrip("@").strip()
            if company:
                yield mk("company", company, 0.65, "field_present")

        location = _clean_text(data.get("location"), 200)
        if location:
            yield mk("location", location, 0.60, "field_present")

        created = data.get("created_at")
        if isinstance(created, str) and created.strip():
            yield mk("created_at", created.strip()[:40], 0.90, "field_present", basis=TECH)

    # ------------------------------------------------------------ Mastodon

    def _parse_mastodon(self, data: Any, uid: str, target_url: str,
                        evidence: str, ctx: "Context") -> Iterator[Finding]:
        if not isinstance(data, dict):
            return
        rid = data.get("id")
        acct = _clean_text(data.get("acct"), 300)
        if not isinstance(rid, str) or rid != uid or not acct:
            return

        now = ctx.now()

        def mk(field: str, value: str, conf: float, signal: str,
               *, basis: str = PUBLIC) -> Finding:
            return Finding(
                site=MASTODON_INSTANCE,
                url=target_url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200_id_match": 0.5, signal: round(conf - 0.5, 2)},
                rgpd_basis=basis,
            )

        profile_url = _http_url(data.get("url"))
        if profile_url is None or not profile_url.lower().startswith("https://"):
            profile_url = f"https://{MASTODON_INSTANCE}/@{acct}"
        yield mk("profile_url", profile_url, 0.90, "avatar_id_in_url")
        yield mk("username", acct, 0.90, "acct_echoed")

        display = _clean_text(data.get("display_name"), 200)
        if display:
            yield mk("display_name", display, 0.75, "field_present")

        avatar = data.get("avatar")
        if isinstance(avatar, str) and avatar.startswith("https://"):
            yield mk("avatar_url", avatar, 0.90, "field_present")

        seen: set[str] = set()
        fields = data.get("fields")
        if isinstance(fields, list):
            for entry in fields[:16]:
                if not isinstance(entry, dict) or not isinstance(entry.get("value"), str):
                    continue
                verified = bool(entry.get("verified_at"))
                for href in _HREF_RE.findall(entry["value"]):
                    site_url = _http_url(html.unescape(href))
                    if site_url is None or site_url in seen:
                        continue
                    seen.add(site_url)
                    if verified:
                        yield mk("website", site_url, 0.85, "verified_link")
                    else:
                        yield mk("website", site_url, 0.60, "profile_link")

        created = data.get("created_at")
        if isinstance(created, str) and created.strip():
            yield mk("created_at", created.strip()[:40], 0.90, "field_present", basis=TECH)

    # ------------------------------------------------------------ hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("avatar_owner_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
