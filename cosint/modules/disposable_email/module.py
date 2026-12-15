"""Disposable Email Domain Check — module par defaut COSINT 2.0 (HORS LIGNE).

Compare le domaine d'un e-mail (ou un domaine / une URL) a la liste publique
CC0 `disposable-email-domains`, embarquee dans `data/` et rafraichie a chaque
version par le mainteneur (jamais a l'execution).

Regles
------
- AUCUN appel reseau : `ctx.http_session` n'est jamais utilise. L'hote de
  `scope.domains` (github.com) n'est qu'un placeholder exige par le schema.
- Lecture seule d'un fichier de donnees voisin (`Path(__file__).parent`).
- Toujours deux Findings pour une cible valide : `domain` puis `disposable`
  ("true" si le domaine ou l'un de ses parents est liste, sinon "false" avec
  une confiance moderee : l'absence de la liste ne prouve rien).
- Cible invalide (vide, IP, label illegal...) : zero Finding.
"""
from __future__ import annotations

import functools
import hashlib
import re
from pathlib import Path
from typing import TYPE_CHECKING, Iterator, Optional
from urllib.parse import urlsplit

from core.sdk import BaseModule, Degraded, Finding, ModuleStatus

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target


LIST_FILE = Path(__file__).resolve().parent / "data" / "disposable_email_blocklist.conf"
LIST_URL = "https://github.com/disposable-email-domains/disposable-email-domains"
SITE = "disposable-email-domains"
MIN_ENTRIES = 1000

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST_RE = re.compile(rf"^(?=.{{1,253}}$)(?:{_LABEL}\.)+{_LABEL}$")


@functools.lru_cache(maxsize=1)
def load_blocklist(path: Path = LIST_FILE) -> tuple[frozenset[str], str]:
    """Charge la liste une seule fois : (ensemble des domaines, sha256[:16]).

    Lignes vides et commentaires (`#`) ignores, tout est mis en minuscules.
    En cas d'erreur de lecture : ensemble vide (probe -> DEGRADED, run ->
    Degraded), jamais d'exception a l'import.
    """
    try:
        raw = path.read_bytes()
    except OSError:
        return frozenset(), ""
    return parse_blocklist(raw)


def parse_blocklist(raw: bytes) -> tuple[frozenset[str], str]:
    """Analyse le contenu brut de la liste : (domaines, sha256[:16])."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return frozenset(), ""
    entries = frozenset(
        line.strip().lower()
        for line in text.splitlines()
        if line.strip() and not line.strip().startswith("#")
    )
    return entries, hashlib.sha256(raw).hexdigest()[:16]


def normalise_domain(value: str) -> Optional[str]:
    """Reduit la cible a un nom d'hote ASCII minuscule (spec §0.7).

    - e-mail -> partie droite apres le dernier arobase, ex. `Exemple.COM` ;
    - domaine / URL -> `urlsplit(...).hostname`, sans `www.` initial ;
    - IDNA (punycode) ; renvoie None si la cible n'est pas un nom d'hote.
    """
    v = (value or "").strip()
    if not v:
        return None
    is_email = "@" in v and "://" not in v
    if is_email:
        host: Optional[str] = v.rsplit("@", 1)[1]
    else:
        try:
            host = urlsplit(v if "://" in v else "http://" + v).hostname
        except ValueError:
            return None
    if not host:
        return None
    host = host.strip().rstrip(".").lower()
    if not is_email and host.startswith("www."):
        host = host[4:]
    try:
        host = host.encode("idna").decode("ascii").lower()
    except UnicodeError:
        return None
    if not _HOST_RE.match(host):
        return None
    if host.rsplit(".", 1)[1].isdigit():  # adresse IPv4, pas un domaine
        return None
    return host


def match_blocklist(domain: str, entries: frozenset[str]) -> Optional[str]:
    """Entree de liste correspondant au domaine ou a un parent (plus specifique
    d'abord : a.b.mailinator.com -> b.mailinator.com -> mailinator.com)."""
    labels = domain.split(".")
    for i in range(len(labels) - 1):
        cand = ".".join(labels[i:])
        if cand in entries:
            return cand
    return None


class Module(BaseModule):
    """Verification hors ligne des domaines d'e-mails jetables."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", offline=True)

    def probe(self, ctx: "Context") -> ModuleStatus:
        entries, _ = load_blocklist()
        return ModuleStatus.OK if len(entries) >= MIN_ENTRIES else ModuleStatus.DEGRADED

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        domain = normalise_domain(target.value)
        if domain is None:
            return
        entries, list_hash = load_blocklist()
        if len(entries) < MIN_ENTRIES:
            raise Degraded(
                f"liste disposable-email-domains indisponible ({len(entries)} entrees)"
            )
        matched = match_blocklist(domain, entries)
        evidence = Finding.evidence_hash(
            f"{domain}|{matched or '-'}|{list_hash}".encode("utf-8")
        )
        now = ctx.now()

        yield Finding(
            site=SITE,
            url=LIST_URL,
            field="domain",
            value=domain,
            confidence=0.99,
            source="",
            fetched_at=now,
            raw_evidence=evidence,
            confidence_breakdown={"normalised_target": 0.99},
            rgpd_basis="metadonnee technique",
        )
        if matched is not None:
            yield Finding(
                site=SITE,
                url=LIST_URL,
                field="disposable",
                value="true",
                confidence=0.95,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"list_match": 0.95},
                rgpd_basis="metadonnee technique",
            )
        else:
            yield Finding(
                site=SITE,
                url=LIST_URL,
                field="disposable",
                value="false",
                confidence=0.60,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"absent_from_list": 0.60},
                rgpd_basis="metadonnee technique",
            )

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
