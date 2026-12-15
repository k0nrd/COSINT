"""Adresse (Base Adresse Nationale) — module du Market COSINT (kind meta).

Verifie et normalise une adresse postale francaise aupres du service de
geocodage de la Geoplateforme (IGN), sans cle et en lecture seule :

    GET https://data.geopf.fr/geocodage/search?q={adresse}&limit=1

Une seule requete par cible. Le premier resultat est garde seulement si son
score de correspondance atteint MIN_SCORE ; sinon aucun resultat (une adresse
mal reconnue ne doit pas passer pour une adresse verifiee).

La cible est un texte libre (adresse ou nom de commune). Le moteur ne valide
pas la valeur d'une cible ``meta`` : le module le fait lui-meme et ne lance
aucune requete sur une valeur qu'il ne sait pas traiter (URL, e-mail, texte
trop court ou trop long, caracteres de controle).

Regles : reseau uniquement via ctx.http_session, ctx.is_blocked() avant tout
parsing, aucun retry/sleep cote module.
"""
from __future__ import annotations

import json
import math
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote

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

SITE = "data.geopf.fr"
SEARCH_URL = "https://data.geopf.fr/geocodage/search"
REQUEST_TIMEOUT_S = 10.0

# Bornes du parametre q imposees par le service (3 a 200 caracteres, premier
# caractere alphanumerique).
MIN_QUERY_LEN = 3
MAX_QUERY_LEN = 200
# En dessous de ce score, le premier resultat n'est pas l'adresse demandee.
MIN_SCORE = 0.5
MAX_VALUE_LEN = 300
DEFAULT_RETRY_AFTER_S = 5.0

_SPACES_RE = re.compile(r"\s+")
_BASIS = "metadonnee technique"

# Champ de la reponse -> champ de resultat (texte court, recopie tel quel).
_DETAIL_FIELDS: tuple[tuple[str, str], ...] = (
    ("postcode", "postcode"),
    ("city", "city"),
    ("district", "district"),
    ("citycode", "insee_code"),
    ("context", "context"),
    ("type", "address_type"),
    ("banId", "ban_id"),
)


def _retry_after(raw: object) -> float:
    try:
        value = float(str(raw))
    except (TypeError, ValueError):
        return DEFAULT_RETRY_AFTER_S
    if not math.isfinite(value):
        return DEFAULT_RETRY_AFTER_S
    return max(0.0, value)


def normalise_query(value: object) -> Optional[str]:
    """Cible -> valeur du parametre ``q``, ou None si elle n'est pas traitable.

    Espaces replies, longueur entre MIN_QUERY_LEN et MAX_QUERY_LEN, premier
    caractere alphanumerique, au moins MIN_QUERY_LEN lettres ou chiffres.
    Une URL ou une adresse e-mail n'est pas une adresse postale : refusee.
    """
    if not isinstance(value, str):
        return None
    q = _SPACES_RE.sub(" ", value).strip()
    if not MIN_QUERY_LEN <= len(q) <= MAX_QUERY_LEN:
        return None
    if any(not c.isprintable() for c in q):
        return None
    if "://" in q or "@" in q:
        return None
    if not q[0].isalnum():
        return None
    if sum(1 for c in q if c.isalnum()) < MIN_QUERY_LEN:
        return None
    return q


def _number(raw: object) -> Optional[float]:
    """Nombre fini (jamais un booleen), ou None."""
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return None
    value = float(raw)
    return value if math.isfinite(value) else None


def _text(raw: object) -> Optional[str]:
    """Texte court sur une ligne, ou None."""
    if not isinstance(raw, str):
        return None
    out = _SPACES_RE.sub(" ", raw).strip()
    if not out or any(not c.isprintable() for c in out):
        return None
    return out[:MAX_VALUE_LEN]


def _coordinates(feature: dict) -> Optional[str]:
    """``latitude, longitude`` (WGS 84) depuis geometry.coordinates [lon, lat]."""
    geometry = feature.get("geometry")
    coords = geometry.get("coordinates") if isinstance(geometry, dict) else None
    if not isinstance(coords, list) or len(coords) < 2:
        return None
    lon, lat = _number(coords[0]), _number(coords[1])
    if lon is None or lat is None:
        return None
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        return None
    return f"{lat:.6f}, {lon:.6f}"


class Module(BaseModule):
    """Adresse francaise normalisee par la Base Adresse Nationale."""

    MANIFEST = "manifest.yaml"

    normalise_query = staticmethod(normalise_query)

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque requete sert la recherche elle-meme.
        return ModuleStatus.OK

    # ------------------------------------------------------------ HTTP

    def _search(self, q: str, url: str, ctx: "Context") -> tuple[Any, str]:
        """GET + classification. Retourne (json, empreinte).

        Leve TransientError (429, 5xx, statut inattendu), Blocked (challenge,
        401, tout 403) ou Degraded
        (JSON invalide). Un 400 (requete refusee par le service) donne
        (None, "") : aucun resultat.
        """
        resp = ctx.http_session.get(
            SEARCH_URL, params={"q": q, "limit": "1"}, timeout=REQUEST_TIMEOUT_S,
        )

        # 429 = limite de debit : transitoire (Retry-After ou 5 s).
        if resp.status_code == 429:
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
            raise Blocked(reason, detail=url)

        # Un 403 que le detecteur n'a pas classe (page longue, sans marqueur)
        # reste un refus du service : ne pas le presenter comme transitoire.
        if resp.status_code == 403:
            raise Blocked(BlockedReason.WALL_403, detail=url)
        if resp.status_code == 400:
            return None, ""
        if resp.status_code >= 500:
            raise TransientError(
                f"upstream {resp.status_code} on {SEARCH_URL}",
                retry_after_s=DEFAULT_RETRY_AFTER_S,
            )
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        if not isinstance(data, dict) or not isinstance(data.get("features"), list):
            raise Degraded("reponse inattendue: pas une FeatureCollection")
        return data, Finding.evidence_hash(resp.content)

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        q = normalise_query(target.value)
        if q is None:
            return
        url = f"{SEARCH_URL}?q={quote(q, safe='')}&limit=1"

        data, evidence = self._search(q, url, ctx)
        if data is None:
            return
        features = data["features"]
        feature = features[0] if features else None
        if not isinstance(feature, dict):
            return
        props = feature.get("properties")
        if not isinstance(props, dict):
            return
        label = _text(props.get("label"))
        score = _number(props.get("score"))
        if label is None or score is None or score < MIN_SCORE:
            return
        score = min(score, 1.0)

        now = ctx.now()
        # Confiance derivee du score du service : 0,68 au seuil, 0,95 a 1.
        score_part = round(0.55 * score, 4)
        breakdown = {"api_200": 0.4, "ban_score": score_part}
        confidence = round(0.4 + score_part, 4)

        def finding(field: str, value: str) -> Finding:
            return Finding(
                site=SITE, url=url, field=field, value=value,
                confidence=confidence, source="", fetched_at=now,
                raw_evidence=evidence, confidence_breakdown=breakdown,
                rgpd_basis=_BASIS,
            )

        # Champ « detail » et non `location` : ce dernier creerait une entite
        # « lieu » qui double l'adresse sur laquelle le module est lance. Tout
        # se range sur la fiche de depart.
        yield finding("normalized_address", label)
        for key, field in _DETAIL_FIELDS:
            value = _text(props.get(key))
            if value is not None:
                yield finding(field, value)
        coords = _coordinates(feature)
        if coords is not None:
            yield finding("coordinates", coords)
        yield finding("match_score", f"{score:.2f}")

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("fr_address_geocode_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
