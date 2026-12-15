"""Signalements de consommateurs (FCC, numeros +1) — module optionnel du Market.

Compte, dans les donnees ouvertes de la FCC (jeu « CGB - Consumer Complaints
Data », identifiant ``3xyp-aqkj``), les plaintes de consommateurs americains
qui citent un numero, en UNE requete par cible :

    GET https://opendata.fcc.gov/resource/3xyp-aqkj.json
        $select = issue,count(*),min(ticket_created),max(ticket_created)
        $group  = issue
        $where  = le numero, en trois ecritures, dans caller_id_number ou
                  advertiser_business_phone_number

Ce que le module remonte, volontairement peu de choses : ``complaint_count``,
``complaint_period`` et ``complaint_types``. Ce sont trois champs « detail »,
ranges sur la fiche du numero ; AUCUNE nouvelle entite n'est creee.

Regles de prudence :

- seul un numero ecrit AVEC son indicatif (``+1`` ou ``001``) est accepte ; un
  numero a dix chiffres sans indicatif est refuse (ce pourrait etre le numero
  national d'un autre pays, envoye pour rien a un service americain) ;
- seuls des chiffres remis en forme par le module entrent dans la requete ;
- la reponse est agregee par le service : la ville, l'Etat, le code postal du
  consommateur et les champs de texte libre ne sont ni demandes ni lus ;
- aucun signalement = AUCUN resultat (le silence n'est pas « numero sain » :
  une part du jeu ecrit les numeros autrement) ;
- confiance plafonnee a 0,50 : plaintes non verifiees, numeros souvent usurpes ;
- 429 (quota du service, partage par adresse IP) = TransientError("rate_limit") :
  statut "degraded" affiche « bloque, reessayer », jamais "empty" ;
- aucune redirection n'est suivie : une requete par cible, jamais plus.

Reseau uniquement via ctx.http_session, ctx.is_blocked() avant toute lecture
du corps, aucun retry/sleep cote module.
"""
from __future__ import annotations

import json
import re
from datetime import date, timedelta
from typing import TYPE_CHECKING, Iterator, Optional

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

SITE = "opendata.fcc.gov"
API_URL = "https://opendata.fcc.gov/resource/3xyp-aqkj.json"
# Page du jeu de donnees (lien court du portail) : sert de source aux resultats.
DATASET_URL = "https://opendata.fcc.gov/d/3xyp-aqkj"

# Valeur passee par ``cosint module probe`` : envoyee telle quelle (le service
# reel ne connait aucune plainte a ce « numero » et repond une liste vide).
PROBE_SENTINEL = "cosint_probe"

REQUEST_TIMEOUT_S = 15.0
MAX_INPUT_LEN = 40
# La reponse est une courte liste agregee (un objet par motif de plainte).
MAX_BODY_BYTES = 64 * 1024
MAX_ROWS = 200
MAX_COUNT = 10 ** 7
MAX_LABEL_LEN = 80
MAX_TYPES_SHOWN = 5

SELECT = "issue,count(*),min(ticket_created),max(ticket_created)"
GROUP = "issue"
# Les quatre seules cles lues dans chaque ligne de la reponse.
KEY_ISSUE = "issue"
KEY_COUNT = "count"
KEY_MIN = "min_ticket_created"
KEY_MAX = "max_ticket_created"

CONFIDENCE_SEVERAL = 0.50   # 3 signalements ou plus
CONFIDENCE_FEW = 0.30       # 1 ou 2 signalements
SEVERAL_THRESHOLD = 3

_BASIS = "donnee publique volontairement publiee"

# Separateurs toleres entre les chiffres, apres l'indicatif.
_SEPARATORS_RE = re.compile(r"[ \t.()\-]")
# Plan nord-americain : indicatif regional et central commencent par 2 a 9.
_NANP_RE = re.compile(r"[2-9][0-9]{2}[2-9][0-9]{6}")
_DAY_RE = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2})(?:[T ]|$)")
_COUNT_RE = re.compile(r"[0-9]{1,8}")
_SPACES_RE = re.compile(r"\s+")

# Caracteres gardes dans un motif : ceux des libelles de la FCC (categories
# choisies dans une liste), rien qui serve a ecrire une adresse ou du balisage.
_LABEL_DROP_RE = re.compile(r"[^A-Za-z0-9 ()/,&'.\-]")
# Le jeu commence le 31 octobre 2014 (fiche du jeu) : un jour anterieur ou
# posterieur a aujourd'hui n'est pas une date de plainte.
FIRST_DAY = "2014-10-01"

_UNVERIFIED = "(FCC, non vérifiés ; les numéros affichés sont souvent usurpés)"
_UNVERIFIED_ONE = "(FCC, non vérifié ; les numéros affichés sont souvent usurpés)"
_NO_LABEL = "motif non précisé"


# ----------------------------------------------------------- validation


def normalize_number(value: object) -> str:
    """Dix chiffres nationaux d'un numero ecrit avec l'indicatif +1, ou "".

    Accepte ``+1`` ou ``001`` suivi de dix chiffres, avec espaces, points,
    tirets et parentheses entre les chiffres. Refuse tout le reste : autre
    indicatif, numero sans indicatif, extension, lettres, indicatif regional
    ou central commencant par 0 ou 1.
    """
    if not isinstance(value, str) or len(value) > MAX_INPUT_LEN:
        return ""
    text = value.strip()
    if not text.isascii():
        return ""
    if text.startswith("+1"):
        rest = text[2:]
    elif text.startswith("001"):
        rest = text[3:]
    else:
        return ""
    digits = _SEPARATORS_RE.sub("", rest)
    if not _NANP_RE.fullmatch(digits):
        return ""
    return digits


def spellings(digits: str) -> tuple[str, str, str]:
    """Les trois ecritures cherchees dans le jeu de donnees."""
    area, exchange, line = digits[:3], digits[3:6], digits[6:]
    return (f"{area}-{exchange}-{line}", digits, f"({area}) {exchange}-{line}")


def build_where(values: tuple[str, ...]) -> str:
    """Clause ``$where`` : les valeurs dans l'une des deux colonnes de numero.

    ``values`` ne contient que des ecritures produites par ``spellings`` (ou la
    sentinelle de sonde, constante) : jamais de texte saisi par l'utilisateur.
    """
    listed = ",".join(f"'{v}'" for v in values)
    return (f"caller_id_number in ({listed}) "
            f"OR advertiser_business_phone_number in ({listed})")


def query_values(value: object) -> tuple[str, ...]:
    """Valeurs envoyees au service : trois ecritures, la sentinelle, ou ()."""
    if isinstance(value, str) and value.strip() == PROBE_SENTINEL:
        return (PROBE_SENTINEL,)
    digits = normalize_number(value)
    return spellings(digits) if digits else ()


# -------------------------------------------------------------- lecture


def _count(raw: object) -> Optional[int]:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        number = raw
    elif isinstance(raw, str) and _COUNT_RE.fullmatch(raw.strip()):
        number = int(raw.strip())
    else:
        return None
    return number if 1 <= number <= MAX_COUNT else None


def _day(raw: object, last_day: Optional[str] = None) -> Optional[str]:
    """Jour ``AAAA-MM-JJ`` d'un horodatage du service, ou None.

    Un jour hors de la vie du jeu (avant ``FIRST_DAY``, apres ``last_day``)
    est ignore : il ne doit pas finir dans une phrase affichee comme un fait.
    """
    if not isinstance(raw, str):
        return None
    match = _DAY_RE.match(raw.strip())
    if match is None:
        return None
    day = match.group(1)
    try:
        date.fromisoformat(day)
    except ValueError:
        return None
    if day < FIRST_DAY or (last_day is not None and day > last_day):
        return None
    return day


def _label(raw: object) -> str:
    if not isinstance(raw, str):
        return _NO_LABEL
    # Un motif est une categorie, pas un texte libre : une valeur qui porte
    # une adresse (web ou e-mail) n'en est pas une et n'est pas recopiee.
    if "@" in raw or "//" in raw:
        return _NO_LABEL
    text = "".join(ch if ch.isprintable() or ch.isspace() else " " for ch in raw)
    text = _LABEL_DROP_RE.sub("", _SPACES_RE.sub(" ", text))
    text = _SPACES_RE.sub(" ", text).strip()
    return text[:MAX_LABEL_LEN] if text else _NO_LABEL


class Summary:
    """Total, periode et repartition par motif (rien d'autre n'est garde)."""

    __slots__ = ("total", "first", "last", "types")

    def __init__(self, total: int, first: Optional[str], last: Optional[str],
                 types: list[tuple[str, int]]) -> None:
        self.total = total
        self.first = first
        self.last = last
        self.types = types


def parse_rows(payload: object, last_day: Optional[str] = None) -> Optional[Summary]:
    """Reponse agregee -> Summary ; None si aucun signalement.

    Leve ValueError quand la reponse n'a pas la forme attendue. Seules les
    cles ``issue``, ``count``, ``min_ticket_created`` et ``max_ticket_created``
    de chaque ligne sont lues. ``last_day`` (``AAAA-MM-JJ``) est le dernier
    jour plausible d'une plainte.
    """
    if not isinstance(payload, list):
        raise ValueError("liste attendue")
    if not payload:
        return None
    if len(payload) > MAX_ROWS:
        raise ValueError("trop de lignes")
    by_label: dict[str, int] = {}
    days: list[str] = []
    for row in payload:
        if not isinstance(row, dict):
            raise ValueError("ligne inattendue")
        number = _count(row.get(KEY_COUNT))
        if number is None:
            raise ValueError("compteur inattendu")
        label = _label(row.get(KEY_ISSUE))
        by_label[label] = by_label.get(label, 0) + number
        for key in (KEY_MIN, KEY_MAX):
            day = _day(row.get(key), last_day)
            if day is not None:
                days.append(day)
    total = sum(by_label.values())
    if total > MAX_COUNT:
        raise ValueError("total invraisemblable")
    types = sorted(by_label.items(), key=lambda item: (-item[1], item[0]))
    return Summary(total, min(days) if days else None,
                   max(days) if days else None, types)


def count_sentence(summary: Summary) -> str:
    """Phrase du resultat principal : toujours « affichant », jamais « de »."""
    if summary.total == 1:
        head = "1 signalement d’un consommateur américain d’un appel affichant ce numéro"
    else:
        head = (f"{summary.total} signalements de consommateurs américains "
                "d’appels affichant ce numéro")
    if summary.first and summary.last:
        if summary.first == summary.last:
            head += f" le {summary.first}"
        else:
            head += f" entre {summary.first} et {summary.last}"
    return f"{head} {_UNVERIFIED_ONE if summary.total == 1 else _UNVERIFIED}"


def types_value(summary: Summary) -> str:
    shown = summary.types[:MAX_TYPES_SHOWN]
    parts = [f"{label} ({number})" for label, number in shown]
    rest = sum(number for _label_, number in summary.types[MAX_TYPES_SHOWN:])
    if rest:
        parts.append(f"autres motifs ({rest})")
    return " ; ".join(parts)


# --------------------------------------------------------------- module


class Module(BaseModule):
    """Signalements de consommateurs americains citant un numero +1."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete de sante : chaque requete sert la recherche elle-meme.
        return ModuleStatus.OK

    def accepts_target(self, target: "Target") -> bool:
        """Refus hors ligne de tout ce qui n'est pas un numero ecrit en +1."""
        return bool(normalize_number(getattr(target, "value", None)))

    # ------------------------------------------------------------ HTTP

    def _fetch(self, values: tuple[str, ...],
               ctx: "Context") -> Optional[tuple[object, str]]:
        """Une requete : (json, empreinte), ou None quand il n'y a rien a lire."""
        resp = ctx.http_session.get(
            API_URL,
            params={"$select": SELECT, "$group": GROUP, "$where": build_where(values)},
            timeout=REQUEST_TIMEOUT_S,
            # Une requete par cible : une redirection n'est jamais suivie (le
            # numero ne repart pas vers une autre adresse du portail).
            follow_redirects=False,
            max_bytes=MAX_BODY_BYTES,
        )
        status = resp.status_code

        if status == 429:
            # Quota du service (sans jeton, partage par adresse IP) : signale
            # "rate_limit", texte exact que l'application traduit en « bloque
            # par le site (trop de requetes, reessayez plus tard) » ; jamais
            # un resultat vide (statut "empty"). Le corps n'est pas lu. Le
            # module ne reessaie jamais.
            ctx.logger.warning("phone_complaints_us_rate_limited", status=status)
            raise TransientError("rate_limit")
        reason = ctx.is_blocked(resp)
        if reason is not None:
            if reason == BlockedReason.RATE_LIMIT:
                # Service indisponible avec Retry-After (503…) : ce n'est pas
                # le quota. Signale comme degrade, jamais comme « rien trouve ».
                raise TransientError(f"service indisponible ({status})")
            raise Blocked(reason, detail=SITE)
        if status == 404:
            return None
        if status == 401:
            raise Blocked(BlockedReason.LOGIN_REQUIRED, detail=SITE)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=SITE)
        if status >= 500:
            raise TransientError(f"upstream {status}", retry_after_s=2.0)
        if status != 200:
            # 400 et 3xx compris : la requete est construite par le module, un
            # refus ou un renvoi du service signale un changement de son cote.
            raise TransientError(f"status inattendu {status}")
        try:
            return json.loads(resp.text), Finding.evidence_hash(resp.content)
        except (ValueError, RecursionError) as exc:
            raise Degraded(f"json invalide: {type(exc).__name__}") from exc

    # ------------------------------------------------------------- run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        values = query_values(target.value)
        if not values:
            return

        got = self._fetch(values, ctx)
        if got is None:
            return
        payload, evidence = got
        now = ctx.now()
        # Un jour de marge : les horodatages du service sont en UTC.
        last_day = (now.date() + timedelta(days=1)).isoformat()
        try:
            summary = parse_rows(payload, last_day)
        except ValueError as exc:
            raise Degraded(f"reponse inattendue du service: {exc}") from exc
        if summary is None:
            return  # aucun signalement : aucun resultat (pas un « numero sain »)

        confidence = (CONFIDENCE_SEVERAL if summary.total >= SEVERAL_THRESHOLD
                      else CONFIDENCE_FEW)

        def finding(field: str, value: str) -> Finding:
            return Finding(
                site=SITE, url=DATASET_URL, field=field, value=value,
                confidence=confidence, source="", fetched_at=now,
                raw_evidence=evidence, rgpd_basis=_BASIS,
            )

        yield finding("complaint_count", count_sentence(summary))
        if summary.first and summary.last:
            yield finding("complaint_period", f"{summary.first} / {summary.last}")
        yield finding("complaint_types", types_value(summary))

    # ---------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("phone_complaints_us_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
