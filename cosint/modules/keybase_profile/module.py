"""Keybase Public Profile and Proofs — module par defaut COSINT 2.0.

Interroge l'endpoint public documente Keybase ``user/lookup`` :

    GET https://keybase.io/_/api/1.0/user/lookup.json
        ?usernames={u}&fields=basics,profile,proofs_summary

et remonte le profil (nom, lieu, bio) ainsi que les preuves d'identite
signees par le titulaire (comptes X, GitHub, Reddit, Hacker News, domaines
DNS, sites web).

Regles (voir MODULE_SDK.md) :
- reseau uniquement via ctx.http_session (scope keybase.io) ;
- 429 -> TransientError, ctx.is_blocked(resp) avant tout parsing ;
- Keybase repond HTTP 200 meme pour un compte inconnu : ``them == [null]``
  (observe le 2026-11-09) ou ``status.code != 0`` (INPUT_ERROR) => aucun
  finding ;
- seules les preuves a l'etat valide (``state == 1``) sont remontees ;
- aucun secret n'est jamais emis (les champs ``salt``, cles, signatures
  de la reponse sont ignores).
"""
from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote, urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    BlockedReason,
    Degraded,
    Finding,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target


SITE = "keybase.io"
API_URL = "https://keybase.io/_/api/1.0/user/lookup.json"
USERNAME_RE = re.compile(r"^[a-z0-9_]{2,16}$")
DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9-]{1,63}\.)+[a-z0-9-]{2,63}$")
RGPD = "donnee publique volontairement publiee"
PROOF_OK = 1
MAX_TEXT = 500
MAX_PROOFS = 50


def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


def normalize_username(value: str) -> Optional[str]:
    """Reduit la cible a un nom Keybase valide, ou None.

    Accepte ``chris``, ``@Chris``, ``  chris  ``, ``keybase.io/chris`` et
    ``https://keybase.io/chris/`` ; tout le reste (espaces internes, tirets,
    longueur hors 2..16) est refuse sans requete.
    """
    v = (value or "").strip()
    if not v:
        return None
    low = v.lower()
    if "keybase.io/" in low:
        try:
            parts = urlsplit(low if "://" in low else "https://" + low)
            host = (parts.hostname or "").removeprefix("www.")
        except ValueError:  # ex. "http://[x/keybase.io/" : IPv6 invalide
            return None
        if host != SITE:
            return None
        segs = [s for s in parts.path.split("/") if s]
        if not segs:
            return None
        low = segs[0]
    low = low.lstrip("@")
    return low if USERNAME_RE.match(low) else None


def _http_url(raw: Any) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    s = raw.strip()
    try:
        parts = urlsplit(s)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return None
    except ValueError:
        return None
    return s[:MAX_TEXT]


def _host(url: str) -> str:
    try:
        host = (urlsplit(url).hostname or "").lower()
    except ValueError:
        return ""
    return host.removeprefix("www.")


def _text(raw: Any) -> Optional[str]:
    if isinstance(raw, str) and raw.strip():
        return raw.strip()[:MAX_TEXT]
    return None


class Module(BaseModule):
    """Connecteur username -> profil et preuves Keybase."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        return normalize_username(target.value) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Keybase est en maintenance depuis 2020 : tout echec => DEGRADED.
        try:
            resp = ctx.http_session.head(f"https://{SITE}/", timeout=5.0)
        except BlockedByTarget:
            return ModuleStatus.BLOCKED
        except ModuleError:
            return ModuleStatus.DEGRADED
        except Exception:  # noqa: BLE001 - fail-soft explicite (spec 2.2)
            return ModuleStatus.DEGRADED
        if ctx.is_blocked(resp):
            return ModuleStatus.BLOCKED
        if resp.status_code >= 400:
            return ModuleStatus.DEGRADED
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        username = normalize_username(target.value)
        if username is None:
            return
        data, evidence = self._fetch(username, ctx)
        ctx.check_cancel()
        if data is None:
            return
        yield from self._parse(data, evidence, ctx)

    # ------------------------------------------------------------ requete

    def _fetch(self, username: str, ctx: "Context") -> tuple[Optional[dict], str]:
        url = f"{API_URL}?usernames={quote(username)}&fields=basics,profile,proofs_summary"
        try:
            resp = ctx.http_session.get(url, timeout=10.0)
        except (TransientError, BlockedByTarget):
            raise
        except ModuleError as exc:
            # ScopeViolation / RobotsViolation (redirection hors keybase.io...)
            raise Degraded(f"requete refusee: {type(exc).__name__}") from exc

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)

        if resp.status_code == 404:
            return None, ""
        if resp.status_code >= 500:
            raise TransientError(f"upstream {resp.status_code} sur {SITE}", retry_after_s=2.0)
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        if not isinstance(data, dict):
            raise Degraded("json inattendu: objet attendu")
        return data, Finding.evidence_hash(resp.content)

    # ------------------------------------------------------------ parsing

    def _parse(self, data: dict, evidence: str, ctx: "Context") -> Iterator[Finding]:
        status = data.get("status")
        if not isinstance(status, dict) or status.get("code") != 0:
            return  # INPUT_ERROR (code 100) & co : compte inconnu
        them = data.get("them")
        if not isinstance(them, list) or not them or not isinstance(them[0], dict):
            return  # [] ou [null] : compte inconnu
        user = them[0]
        basics = user.get("basics") if isinstance(user.get("basics"), dict) else {}
        uname = _text(basics.get("username"))
        if uname is None:
            return
        uname = uname.lower()
        if not USERNAME_RE.match(uname):
            return

        now = ctx.now()
        profile_url = f"https://{SITE}/{uname}"

        def mk(field: str, value: str, conf: float, breakdown: dict[str, float],
               site: str = SITE, url: str = profile_url) -> Finding:
            return Finding(
                site=site, url=url, field=field, value=value,
                confidence=conf, source="", fetched_at=now,
                raw_evidence=evidence, confidence_breakdown=breakdown,
                rgpd_basis=RGPD,
            )

        yield mk("profile_url", profile_url, 0.95, {"api_200": 0.5, "status_ok": 0.25, "username_echoed": 0.2})
        yield mk("username", uname, 0.95, {"api_200": 0.5, "status_ok": 0.25, "username_echoed": 0.2})

        profile = user.get("profile") if isinstance(user.get("profile"), dict) else {}
        for key, field, conf in (("full_name", "full_name", 0.80),
                                 ("location", "location", 0.60),
                                 ("bio", "bio", 0.60)):
            val = _text(profile.get(key))
            if val is not None:
                yield mk(field, val, conf, {"api_200": 0.5, "field_present": round(conf - 0.5, 2)})

        summary = user.get("proofs_summary") if isinstance(user.get("proofs_summary"), dict) else {}
        proofs = summary.get("all") if isinstance(summary.get("all"), list) else []
        proof_bd = {"api_200": 0.4, "signed_proof": 0.4, "state_ok": 0.1}
        for proof in proofs[:MAX_PROOFS]:
            if not isinstance(proof, dict) or proof.get("state") != PROOF_OK:
                continue
            ptype = proof.get("proof_type")
            nametag = _text(proof.get("nametag"))
            if not isinstance(ptype, str) or nametag is None:
                continue
            service_url = _http_url(proof.get("service_url"))
            if ptype == "dns":
                domain = nametag.lower().rstrip(".")
                if not DOMAIN_RE.match(domain):
                    continue
                yield mk("domain", domain, 0.90, proof_bd, site=domain, url=f"https://{domain}")
            elif ptype == "generic_web_site":
                site_url = service_url or _http_url(f"https://{nametag.lower()}")
                if site_url is None:
                    continue
                yield mk("website", site_url, 0.90, proof_bd, site=_host(site_url), url=site_url)
            else:
                if service_url is None:
                    continue  # impossible d'attribuer le compte a un service
                host = _host(service_url)
                yield mk("username", nametag, 0.90, proof_bd, site=host, url=service_url)
                yield mk("profile_url", service_url, 0.90, proof_bd, site=host, url=service_url)

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("keybase_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
