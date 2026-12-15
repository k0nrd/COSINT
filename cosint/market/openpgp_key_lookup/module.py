"""keys.openpgp.org — cle OpenPGP publiee et verifiee pour une adresse e-mail.

Requete unique
--------------
``GET https://keys.openpgp.org/vks/v1/by-email/{adresse encodee}`` — API VKS
documentee, sans cle. Une adresse n'y est trouvable qu'apres confirmation par
son titulaire (courriel de verification) : la donnee est publiee
volontairement. La recherche n'envoie rien au titulaire de la cle.

Reponse : cle publique « armored » (texte). Aucune bibliotheque OpenPGP :
le serveur ecrit l'empreinte et les identites dans des lignes ``Comment:``,
et la date de creation se lit dans les douze premiers octets du premier
paquet (cle publique : version puis horodatage sur quatre octets).

Le module valide lui-meme sa cible : une valeur qui n'est pas une adresse
e-mail bien formee ne declenche AUCUNE requete (resultat vide). Seule
exception documentee : la valeur fixe de la sonde hors ligne du SDK
(``cosint module probe``), acceptee telle quelle pour que les fixtures
hit / miss / blocked soient rejouees.

Regles : reseau UNIQUEMENT via ctx.http_session, ctx.is_blocked() avant tout
parsing, aucun retry/sleep, une seule requete par cible.
"""
from __future__ import annotations

import base64
import binascii
import re
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    Degraded,
    Finding,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import BlockedReason, Context, ProbeContext, Target


HOST = "keys.openpgp.org"
SITE = "keys.openpgp.org"

# Valeur fixe injectee par core.sdk.testing.run_fixture_probes.
PROBE_SENTINEL = "cosint_probe"

MAX_EMAIL_LEN = 254
MAX_LOCAL_LEN = 64
MAX_NAMES = 5
MAX_NAME_LEN = 200
# Lignes d'en-tete lues au plus (le corps base64 n'est jamais parcouru).
MAX_HEADER_LINES = 40

ARMOR_BEGIN = "-----BEGIN PGP PUBLIC KEY BLOCK-----"

_LOCAL_RE = re.compile(r"^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$")
_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_FPR_RE = re.compile(r"^(?:[0-9A-F]{40}|[0-9A-F]{64})$")
_B64_LINE_RE = re.compile(r"^[A-Za-z0-9+/]{16,}={0,2}$")

# Versions de paquet « cle publique » dont l'horodatage suit l'octet de version.
_KEY_VERSIONS = frozenset({4, 5, 6})
# Premiere version publique de PGP : aucune cle n'est anterieure.
_EPOCH_MIN = datetime(1991, 1, 1, tzinfo=timezone.utc)

_PUBLIC = "donnee publique volontairement publiee"


# ---------------------------------------------------------------- cible

def normalize_email(value: Any) -> str:
    """Adresse normalisee (minuscules, ``mailto:`` retire) ou "" si invalide.

    Validation volontairement stricte et locale : une seule arobase, partie
    locale ASCII sans point en bordure ni double point, domaine fait de
    labels DNS avec au moins un point.
    """
    if not isinstance(value, str):
        return ""
    v = value.strip()
    if v.lower().startswith("mailto:"):
        v = v[7:].strip()
    if not v.isascii():
        # Avant la mise en minuscules : certains caracteres non ASCII se
        # replient sur une lettre ASCII et designeraient une autre adresse.
        return ""
    v = v.lower()
    if not v or len(v) > MAX_EMAIL_LEN or v.count("@") != 1:
        return ""
    local, _, domain = v.partition("@")
    if not local or len(local) > MAX_LOCAL_LEN or not _LOCAL_RE.match(local):
        return ""
    if local.startswith(".") or local.endswith(".") or ".." in local:
        return ""
    labels = domain.split(".")
    if len(labels) < 2 or not all(_LABEL_RE.match(lab) for lab in labels):
        return ""
    if labels[-1].isdigit():
        return ""
    return v


def lookup_value(value: Any) -> str:
    """Valeur envoyee au service : adresse valide, sentinelle de sonde, ou ""."""
    if isinstance(value, str) and value.strip() == PROBE_SENTINEL:
        return PROBE_SENTINEL
    return normalize_email(value)


# -------------------------------------------------------------- parsing

def parse_armored_key(text: str) -> Optional[dict[str, Any]]:
    """Empreinte, identites et date de creation d'un bloc « armored ».

    Retourne None si le texte n'est pas un bloc de cle publique portant une
    empreinte en premiere ligne ``Comment:``.
    """
    lines = text.lstrip("﻿ \t\r\n").splitlines()
    if not lines or lines[0].strip() != ARMOR_BEGIN:
        return None

    comments: list[str] = []
    first_data = ""
    in_headers = True
    for raw in lines[1:MAX_HEADER_LINES]:
        line = raw.strip()
        if in_headers:
            if not line:
                in_headers = False
                continue
            key, sep, val = line.partition(":")
            if sep and key.strip().lower() == "comment":
                comments.append(val.strip())
                continue
            if sep:
                continue  # autre en-tete (Version:, Hash:...) : ignore
            in_headers = False  # pas de ligne vide : le corps commence ici
        if line:
            first_data = line
            break

    if not comments:
        return None
    fingerprint = "".join(comments[0].split()).upper()
    if not _FPR_RE.match(fingerprint):
        return None

    return {
        "fingerprint": fingerprint,
        "user_ids": [c for c in comments[1:] if c],
        "created_at": _creation_date(first_data),
    }


def _creation_date(first_line: str) -> Optional[datetime]:
    """Horodatage de creation lu dans l'en-tete du premier paquet, ou None."""
    if not _B64_LINE_RE.match(first_line):
        return None
    try:
        head = base64.b64decode(first_line[:16], validate=True)
    except (binascii.Error, ValueError):
        return None
    if len(head) < 12 or not head[0] & 0x80:
        return None
    tag_byte = head[0]
    if tag_byte & 0x40:  # nouveau format : tag sur 6 bits, longueur 1, 2 ou 5 octets
        tag = tag_byte & 0x3F
        first = head[1]
        if first < 192:
            offset = 2
        elif first < 224:
            offset = 3
        elif first == 255:
            offset = 6
        else:
            return None  # longueur partielle : inattendue pour une cle
    else:  # ancien format : tag sur 4 bits, type de longueur sur 2 bits
        tag = (tag_byte >> 2) & 0x0F
        offset = {0: 2, 1: 3, 2: 5}.get(tag_byte & 0x03, 0)
        if not offset:
            return None
    if tag != 6 or head[offset] not in _KEY_VERSIONS:
        return None
    stamp = int.from_bytes(head[offset + 1:offset + 5], "big")
    try:
        created = datetime.fromtimestamp(stamp, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        return None
    if created < _EPOCH_MIN:
        return None
    return created


def split_user_id(user_id: str) -> tuple[str, str, bool]:
    """(nom, adresse, adresse complete) d'une identite ``Nom (commentaire) <adresse``.

    Le serveur tronque la ligne : l'adresse peut etre incomplete et le
    chevron fermant absent ; le troisieme element dit si ce chevron est
    present. Une identite reduite a une adresse n'a pas de nom.
    """
    uid = user_id.strip()
    name, sep, rest = uid.partition("<")
    address = rest.split(">", 1)[0].strip().lower() if sep else ""
    complete = bool(sep) and ">" in rest
    name = name.split("(", 1)[0]
    # Caracteres de controle retires : le nom vient d'un tiers.
    name = "".join(ch if ch.isprintable() else " " for ch in name)
    name = " ".join(name.split()).strip(" \"'")
    if "@" in name:
        # Identite sans chevrons, reduite a une adresse.
        if not address:
            address = name.lower()
        name = ""
    return name[:MAX_NAME_LEN], address, complete


def _address_matches(fragment: str, email: str, complete: bool) -> bool:
    """L'adresse de l'identite est celle de la cible.

    Adresse complete : egalite stricte. Adresse tronquee par le serveur :
    elle doit etre le debut de la cible.
    """
    if not fragment or not email:
        return False
    if complete:
        return fragment == email
    return email.startswith(fragment)


def _retry_after(resp: Any) -> float:
    raw = (resp.headers or {}).get("Retry-After")
    if raw is not None:
        try:
            return min(3600.0, max(0.0, float(str(raw))))
        except (TypeError, ValueError):
            pass
    return 60.0


# ---------------------------------------------------------------- module

class Module(BaseModule):
    """Connecteur email -> cle OpenPGP verifiee (keys.openpgp.org, API VKS)."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def accepts_target(self, target: "Target") -> bool:
        # Valeur non geree : refus hors ligne, ni sonde ni requete.
        return bool(lookup_value(target.value))

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete : le service limite les recherches par adresse.
        return ModuleStatus.OK

    # ------------------------------------------------------------ run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        value = lookup_value(target.value)
        if not value:
            return
        email = "" if value == PROBE_SENTINEL else value

        url = f"https://{HOST}/vks/v1/by-email/{quote(value, safe='')}"
        resp = self._get(url, ctx)

        if resp.status_code == 429:
            raise TransientError("rate_limit", retry_after_s=_retry_after(resp))

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=HOST)

        if resp.status_code in (400, 404):
            return  # aucune cle verifiee (404) ou adresse refusee par le service (400)

        if resp.status_code >= 500:
            raise TransientError(f"upstream {resp.status_code}", retry_after_s=2.0)

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        parsed = parse_armored_key(resp.text or "")
        if parsed is None:
            raise Degraded("format inattendu: bloc de cle publique sans empreinte")

        fingerprint: str = parsed["fingerprint"]
        key_url = f"https://{HOST}/vks/v1/by-fingerprint/{fingerprint}"
        evidence = Finding.evidence_hash(resp.content or (resp.text or "").encode("utf-8"))
        now = ctx.now()

        def mk(field: str, val: str, breakdown: dict[str, float]) -> Finding:
            return Finding(
                site=SITE,
                url=key_url,
                field=field,
                value=val,
                confidence=round(sum(breakdown.values()), 4),
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown=breakdown,
                rgpd_basis=_PUBLIC,
            )

        verified = {"api_200": 0.5, "address_verified_by_service": 0.4}
        yield mk("pgp_fingerprint", fingerprint, dict(verified))
        # Lien de la cle en champ detail (`key_url`), pas en entite URL : il est
        # deja l'adresse source de chaque resultat.
        yield mk("key_url", key_url, dict(verified))

        seen: set[str] = set()
        for user_id in parsed["user_ids"]:
            if len(seen) >= MAX_NAMES:
                break
            name, fragment, complete = split_user_id(user_id)
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            if _address_matches(fragment, email, complete):
                yield mk("name", name, {"api_200": 0.5, "uid_matches_target": 0.25})
            else:
                # Autre identite de la meme cle (ou adresse non comparable).
                yield mk("name", name, {"api_200": 0.5, "uid_on_same_key": 0.1})

        created: Optional[datetime] = parsed["created_at"]
        if created is not None and created <= now + timedelta(days=1):
            yield mk("created_at", created.strftime("%Y-%m-%dT%H:%M:%SZ"),
                     {"api_200": 0.5, "key_packet_timestamp": 0.3})

    # ------------------------------------------------------------ http

    @staticmethod
    def _get(url: str, ctx: "Context") -> Any:
        try:
            return ctx.http_session.get(url, timeout=10.0)
        except (TransientError, BlockedByTarget, ModuleCancelled):
            raise
        except ModuleError as exc:
            # ScopeViolation (redirection hors scope) : jamais suivie.
            raise Degraded(f"requete refusee: {type(exc).__name__}") from exc

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("openpgp_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
