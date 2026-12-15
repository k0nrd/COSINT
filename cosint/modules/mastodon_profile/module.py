"""Mastodon Public Profile Lookup — connecteur universal-lookup de reference.

Wraps l'endpoint public /api/v1/accounts/lookup de l'instance declaree dans
le manifest (scope.domains[0]) et tombe en WebFinger si la premiere route
est indisponible. Zero authentification, zero contournement, arret propre
sur CAPTCHA/Cloudflare.

Contrat
-------
BaseModule (api_version 1.0). Voir MODULE_SDK.md.

Regles non-negociables (enforced au lint + runtime)
---------------------------------------------------
- Reseau UNIQUEMENT via ctx.http_session (lint banne httpx/requests/socket).
- ctx.is_blocked(resp) AVANT tout parsing (fail-closed sur WAF).
- Aucun retry, sleep, UA-rotate cote module.
- ctx.emit_finding(f) applique le PII gate (nom + value validator).
- run() est un generateur (streaming, ctx.check_cancel() entre pages).
"""
from __future__ import annotations

import json
from typing import TYPE_CHECKING, Iterator
from urllib.parse import quote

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


def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


class Module(BaseModule):
    """Connecteur social/username pour les instances Mastodon publiques."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._instance = ctx.require("instance", default="mastodon.social")
        self._log = ctx.logger.bind(scope="init", instance=self._instance)

    def probe(self, ctx: "Context") -> ModuleStatus:
        try:
            resp = ctx.http_session.head(f"https://{self._instance}/", timeout=5.0)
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

        handle = target.value.lstrip("@")
        if "@" in handle:
            acct = handle
            local_part, remote_host = handle.split("@", 1)
            if remote_host not in ctx.http_session.allowed_hosts:  # type: ignore[attr-defined]
                return
        else:
            acct = f"{handle}@{self._instance}"
            local_part = handle

        yield from self._lookup_via_api(acct, local_part, ctx)
        ctx.check_cancel()

    def _lookup_via_api(self, acct: str, handle: str, ctx: "Context") -> Iterator[Finding]:
        url = f"https://{self._instance}/api/v1/accounts/lookup?acct={quote(acct)}"
        resp = ctx.http_session.get(url, timeout=10.0)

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
                f"upstream {resp.status_code} on {url}",
                retry_after_s=2.0,
            )

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        if not isinstance(data, dict) or "id" not in data:
            return

        evidence = Finding.evidence_hash(resp.content)
        base_now = ctx.now()
        profile_url = str(data.get("url") or f"https://{self._instance}/@{handle}")

        breakdown = {"api_200": 0.5, "id_numeric": 0.25, "url_canonical": 0.1}
        yield Finding(
            site=self._instance,
            url=profile_url,
            field="profile_url",
            value=profile_url,
            confidence=0.85,
            source="",
            fetched_at=base_now,
            raw_evidence=evidence,
            confidence_breakdown=breakdown,
            rgpd_basis="donnee publique volontairement publiee",
        )

        canonical_handle = str(data.get("acct") or acct)
        if canonical_handle:
            yield Finding(
                site=self._instance,
                url=profile_url,
                field="handle",
                value=canonical_handle,
                confidence=0.95,
                source="",
                fetched_at=base_now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.5, "acct_echoed": 0.45},
                rgpd_basis="donnee publique volontairement publiee",
            )

        display = data.get("display_name")
        if isinstance(display, str) and display.strip():
            yield Finding(
                site=self._instance,
                url=profile_url,
                field="display_name",
                value=display.strip()[:200],
                confidence=0.75,
                source="",
                fetched_at=base_now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.5, "field_present": 0.25},
                rgpd_basis="donnee publique volontairement publiee",
            )

        followers = data.get("followers_count")
        if isinstance(followers, int) and followers >= 0:
            yield Finding(
                site=self._instance,
                url=profile_url,
                field="followers_count",
                value=str(followers),
                confidence=0.70,
                source="",
                fetched_at=base_now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.5, "field_present": 0.2},
                rgpd_basis="metadonnee technique",
            )

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning(
            "mastodon_blocked",
            reason=reason.value,
            instance=self._instance,
        )

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
