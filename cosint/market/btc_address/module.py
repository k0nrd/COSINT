"""Adresse Bitcoin — module optionnel du Market COSINT (kind meta).

Resume l'activite publique d'une adresse Bitcoin a partir de l'explorateur
de blocs mempool.space, sans cle et en lecture seule, en UNE requete par
cible : ``GET /api/address/{adresse}``.

Ce que le module remonte, volontairement peu de choses :

- ``balance_btc``, ``received_btc``, ``spent_btc`` et ``tx_count`` (activite
  confirmee) ;
- ``unconfirmed_tx_count`` uniquement quand des transactions attendent encore
  leur confirmation.

Ce sont tous des champs « detail » : ils se rangent sur la fiche de depart
(le portefeuille) et ne creent AUCUNE nouvelle entite sur le tableau. Le lien
vers l'explorateur est porte par l'attribut ``url`` de chaque resultat, pas
par un champ a part.

Une adresse valide mais jamais utilisee repond 200 avec tous les compteurs a
zero : c'est un resultat vide, pas une fiche a zero.

Regles : reseau uniquement via ctx.http_session, ctx.is_blocked() avant tout
parsing, aucun retry/sleep cote module, valeur de cible validee ici (forme ET
somme de controle ; une valeur non exploitable = aucune requete, aucun
resultat).
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional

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

SITE = "mempool.space"
API_URL = "https://mempool.space/api/address/"
EXPLORER_URL = "https://mempool.space/address/"

# Valeur passee par ``cosint module probe`` : envoyee telle quelle (le service
# reel la refuse, 400), l'adresse est alors lue dans la reponse.
PROBE_SENTINEL = "cosint_probe"

REQUEST_TIMEOUT_S = 10.0
MAX_INPUT_LEN = 400
SATS_PER_BTC = 100_000_000
# Bornes de vraisemblance : au-dela, la reponse n'est pas celle attendue.
MAX_SATS = 10 ** 18
MAX_COUNT = 10 ** 12

_URI_PREFIX = "bitcoin:"
_BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_BASE58_RE = re.compile(r"^[13][1-9A-HJ-NP-Za-km-z]{25,34}$")
_BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
_BECH32_RE = re.compile(r"^bc1[02-9ac-hj-np-z]{11,71}$")
_BECH32_HRP = "bc"
_BECH32_CONST = 1
_BECH32M_CONST = 0x2BC830A3
_BECH32_GEN = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
# Octets de version des adresses historiques du reseau principal (P2PKH, P2SH).
_BASE58_VERSIONS = (0x00, 0x05)

_BASIS = "metadonnee technique"
_CONFIDENCE = 0.95
_BREAKDOWN = {"api_200": 0.4, "address_echo": 0.3, "stats_valid": 0.25}


# ----------------------------------------------------------- validation


def _base58check_ok(addr: str) -> bool:
    """Adresse historique : 25 octets, version connue, somme de controle."""
    num = 0
    for char in addr:
        num = num * 58 + _BASE58_ALPHABET.index(char)
    try:
        raw = num.to_bytes(25, "big")
    except OverflowError:
        return False
    # Les « 1 » de tete codent des octets nuls : la longueur doit rester 25.
    zeros = len(addr) - len(addr.lstrip("1"))
    if len(raw) - len(raw.lstrip(b"\x00")) != zeros:
        return False
    if raw[0] not in _BASE58_VERSIONS:
        return False
    check = hashlib.sha256(hashlib.sha256(raw[:21]).digest()).digest()[:4]
    return raw[21:] == check


def _bech32_polymod(values: list[int]) -> int:
    chk = 1
    for value in values:
        top = chk >> 25
        chk = ((chk & 0x1FFFFFF) << 5) ^ value
        for i, gen in enumerate(_BECH32_GEN):
            if (top >> i) & 1:
                chk ^= gen
    return chk


def _bech32_ok(addr: str) -> bool:
    """Adresse segwit (BIP 173 / BIP 350) : somme de controle et programme."""
    data = [_BECH32_CHARSET.index(c) for c in addr[len(_BECH32_HRP) + 1:]]
    hrp = [ord(c) >> 5 for c in _BECH32_HRP] + [0] + [ord(c) & 31 for c in _BECH32_HRP]
    version = data[0]
    if version > 16:
        return False
    expected = _BECH32_CONST if version == 0 else _BECH32M_CONST
    if _bech32_polymod(hrp + data) != expected:
        return False
    # Programme temoin : groupes de 5 bits -> octets, sans reliquat non nul.
    acc = 0
    bits = 0
    size = 0
    for value in data[1:-6]:
        acc = (acc << 5) | value
        bits += 5
        while bits >= 8:
            bits -= 8
            size += 1
        acc &= (1 << bits) - 1
    if bits >= 5 or acc:
        return False
    if version == 0:
        return size in (20, 32)
    return 2 <= size <= 40


def normalize_address(value: object) -> str:
    """Adresse Bitcoin du reseau principal, validee, ou chaine vide.

    Accepte les espaces autour, le prefixe d'URI ``bitcoin:`` et ses
    parametres, et une adresse segwit ecrite tout en majuscules. Refuse tout
    le reste : autre type, casse melangee, somme de controle fausse, adresse
    de test, adresse d'une autre chaine.
    """
    if not isinstance(value, str) or len(value) > MAX_INPUT_LEN:
        return ""
    text = value.strip()
    if text[:len(_URI_PREFIX)].lower() == _URI_PREFIX:
        text = text[len(_URI_PREFIX):].split("?", 1)[0].strip()
    if not text.isascii():
        return ""
    if text[:3].lower() == _BECH32_HRP + "1":
        if text != text.lower() and text != text.upper():
            return ""
        text = text.lower()
        if _BECH32_RE.fullmatch(text) and _bech32_ok(text):
            return text
        return ""
    if _BASE58_RE.fullmatch(text) and _base58check_ok(text):
        return text
    return ""


def lookup_value(value: object) -> str:
    """Valeur envoyee au service : adresse valide, sentinelle de sonde, ou ""."""
    if isinstance(value, str) and value.strip() == PROBE_SENTINEL:
        return PROBE_SENTINEL
    return normalize_address(value)


def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


# -------------------------------------------------------------- lecture


def _counter(stats: dict, key: str, limit: int) -> Optional[int]:
    raw = stats.get(key)
    if isinstance(raw, bool) or not isinstance(raw, int) or not 0 <= raw <= limit:
        return None
    return raw


def format_btc(sats: int) -> str:
    """Satoshis -> BTC en arithmetique entiere (aucun arrondi flottant)."""
    whole, frac = divmod(sats, SATS_PER_BTC)
    return f"{whole}.{frac:08d}"


class _Summary:
    """Vue validee de la reponse ``/api/address`` (None si inexploitable)."""

    __slots__ = ("address", "received", "spent", "tx_count", "pending")

    def __init__(self, address: str, received: int, spent: int,
                 tx_count: int, pending: int) -> None:
        self.address = address
        self.received = received
        self.spent = spent
        self.tx_count = tx_count
        self.pending = pending


def parse_summary(payload: object) -> Optional[_Summary]:
    if not isinstance(payload, dict):
        return None
    address = normalize_address(payload.get("address"))
    chain = payload.get("chain_stats")
    if not address or not isinstance(chain, dict):
        return None
    received = _counter(chain, "funded_txo_sum", MAX_SATS)
    spent = _counter(chain, "spent_txo_sum", MAX_SATS)
    tx_count = _counter(chain, "tx_count", MAX_COUNT)
    if received is None or spent is None or tx_count is None or spent > received:
        return None
    # mempool_stats est facultatif : absent ou illisible = rien en attente.
    mempool = payload.get("mempool_stats")
    pending = _counter(mempool, "tx_count", MAX_COUNT) if isinstance(mempool, dict) else None
    return _Summary(address, received, spent, tx_count, pending or 0)


# --------------------------------------------------------------- module


class Module(BaseModule):
    """Resume de l'activite publique d'une adresse Bitcoin."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque requete sert la recherche elle-meme.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _get_json(self, url: str, ctx: "Context") -> Optional[tuple[Any, str]]:
        """GET + classification : (json, empreinte), ou None sur 400/404."""
        resp = ctx.http_session.get(url, timeout=REQUEST_TIMEOUT_S)
        status = resp.status_code

        if status == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )
        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT:
                raise TransientError(
                    "rate_limit",
                    retry_after_s=_retry_after(resp.headers.get("Retry-After")),
                )
            raise Blocked(reason, detail=SITE)
        if status in (400, 404):
            # 400 « Invalid Bitcoin address » : adresse refusee par le service.
            return None
        if status == 401:
            raise Blocked(BlockedReason.LOGIN_REQUIRED, detail=SITE)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=SITE)
        if status >= 500:
            raise TransientError(f"upstream {status}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status}")
        try:
            return json.loads(resp.text), Finding.evidence_hash(resp.content)
        except (ValueError, RecursionError) as exc:
            # ValueError couvre JSONDecodeError et UnicodeDecodeError ;
            # RecursionError : imbrication demesuree envoyee par le service.
            raise Degraded(f"json invalide: {type(exc).__name__}") from exc

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        wanted = lookup_value(target.value)
        if not wanted:
            return

        got = self._get_json(API_URL + wanted, ctx)
        if got is None:
            return
        payload, evidence = got
        summary = parse_summary(payload)
        if summary is None:
            raise Degraded("reponse inattendue du service")
        # La reponse doit porter l'adresse demandee (sauf sonde hors ligne).
        if wanted != PROBE_SENTINEL and summary.address != wanted:
            raise Degraded("adresse differente de celle demandee")
        if summary.tx_count == 0 and summary.pending == 0:
            return  # adresse valide mais jamais utilisee

        now = ctx.now()
        page = EXPLORER_URL + summary.address

        def finding(field: str, value: str) -> Finding:
            return Finding(
                site=SITE, url=page, field=field, value=value,
                confidence=_CONFIDENCE, source="", fetched_at=now,
                raw_evidence=evidence, confidence_breakdown=_BREAKDOWN,
                rgpd_basis=_BASIS,
            )

        yield finding("balance_btc", format_btc(summary.received - summary.spent))
        yield finding("received_btc", format_btc(summary.received))
        yield finding("spent_btc", format_btc(summary.spent))
        yield finding("tx_count", str(summary.tx_count))
        if summary.pending:
            yield finding("unconfirmed_tx_count", str(summary.pending))

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("btc_address_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
