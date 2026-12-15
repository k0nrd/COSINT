"""Rapport sur un numero de telephone (hors ligne) — module phone_parse.

Deduit d'un numero de telephone, sans aucune requete reseau, ce que l'on
peut dire du NUMERO lui-meme (jamais de son titulaire) :

- bibliotheque `phonenumbers` (portage Python de libphonenumber, Apache-2.0,
  dependance declaree dans le manifeste) : formats E.164, international et
  national, validite et raison d'invalidite, pays, zone, type de ligne,
  fuseau horaire, indicatif partage, portabilite, portee, numeros courts ;
- donnees ARCEP embarquees dans `data/` (Licence Ouverte), pour le plan de
  numerotation francais uniquement : attributaire d'origine de la tranche,
  date d'attribution, territoire, tranche non attribuee, categorie d'usage.

Regles
------
- AUCUN appel reseau : le manifeste declare `offline: true` (regle A070 du
  linter) et scope.domains ne contient qu'un hote substitut exige par le
  schema, jamais contacte.
- Tout enonce sur un operateur parle de « l'attributaire d'origine de la
  tranche », jamais de « l'operateur de ce numero » : ni la bibliotheque ni
  les fichiers ARCEP ne voient la portabilite.
- Les sous-modules lourds (geocoder, carrier, timezone) sont optionnels :
  avec `phonenumberslite`, les champs correspondants sont simplement omis.
- Donnees ARCEP absentes ou illisibles : le module continue avec les seuls
  signaux de la bibliotheque (aucune erreur).
- Une saisie non analysable ne produit aucun Finding.
"""
from __future__ import annotations

import csv
import functools
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Iterator, Optional

from core.sdk import BaseModule, Degraded, Finding, ModuleStatus

try:
    import phonenumbers
    from phonenumbers import NumberParseException, PhoneNumberFormat
except ImportError:  # pragma: no cover - dependance absente
    phonenumbers = None  # type: ignore[assignment]
    NumberParseException = Exception  # type: ignore[assignment,misc]
    PhoneNumberFormat = None  # type: ignore[assignment]

try:
    from phonenumbers import geocoder as _geocoder
except ImportError:  # pragma: no cover - phonenumberslite
    _geocoder = None  # type: ignore[assignment]
try:
    from phonenumbers import carrier as _carrier
except ImportError:  # pragma: no cover - phonenumberslite
    _carrier = None  # type: ignore[assignment]
try:
    from phonenumbers import timezone as _timezone
except ImportError:  # pragma: no cover - phonenumberslite
    _timezone = None  # type: ignore[assignment]
try:
    from phonenumbers import shortnumberinfo as _shortinfo
except ImportError:  # pragma: no cover - bibliotheque absente
    _shortinfo = None  # type: ignore[assignment]

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, Target

SITE = "libphonenumber"
SOURCE_URL = "https://github.com/google/libphonenumber"
ARCEP_SITE = "ARCEP"
ARCEP_BLOCKS_URL = "https://www.data.gouv.fr/datasets/ressources-en-numerotation-telephonique"
ARCEP_URL = "https://www.arcep.fr/"
RGPD_BASIS = "metadonnee technique"
LANG = "fr"
DEFAULT_REGION = "FR"
MAX_INPUT_LEN = 64
# Confiance du format d'un numero "possible" mais non valide (plage non attribuee).
INVALID_NUMBER_CONFIDENCE = 0.40
# Operateur donne par la bibliotheque : attributaire d'origine de la tranche.
CARRIER_CONFIDENCE_PORTABILITY = 0.40
CARRIER_CONFIDENCE_NO_PORTABILITY = 0.60
TIMEZONE_CONFIDENCE_GEOGRAPHIC = 0.85
# Numero non geographique : la liste est celle de tout le pays.
TIMEZONE_CONFIDENCE_NON_GEOGRAPHIC = 0.50
ARCEP_CONFIDENCE = 0.90
RANGE_STATUS_CONFIDENCE = 0.80
USAGE_CATEGORY_CONFIDENCE = 0.85

DATA_DIR = Path(__file__).resolve().parent / "data"
BLOCKS_FILE = "fr_blocks.csv"
OPERATORS_FILE = "fr_operators.csv"
CATEGORIES_FILE = "fr_usage_categories.csv"
LOCK_FILE = "dataset.lock.json"

# Regions (codes libphonenumber) relevant du plan de numerotation gere par
# l'ARCEP : metropole et territoires presents dans le fichier MAJNUM.
FR_PLAN_REGIONS = frozenset({"FR", "GP", "MQ", "GF", "RE", "YT", "BL", "MF", "PM"})
# Saint-Pierre-et-Miquelon : 6 chiffres sous +508, ecrits 0508 XX XX XX dans le plan.
_PM_NATIONAL_PREFIX = "0508"
_PM_NSN_LEN = 6
# Longueur maximale d'un numero court du plan francais (118 XYZ).
_FR_SHORT_MAX_LEN = 6
# Tranches de longueur etendue du plan francais (14 chiffres, zero compris) :
# la bibliotheque les juge « trop longues », l'ARCEP y attribue des blocs.
_FR_EXTENDED_PREFIXES = ("0700", "0901")
_FR_EXTENDED_NATIONAL_LEN = 14
# `valid = false` de la bibliotheque contredit par le plan francais.
CONTRADICTED_VALIDITY_CONFIDENCE = 0.40
REASON_FR_EXTENDED = (
    "trop long selon la bibliothèque ; le plan français prévoit toutefois des numéros "
    "à 14 chiffres dans cette tranche (voir usage_category)"
)

LINE_TYPES: dict[int, str] = {
    0: "fixed_line",
    1: "mobile",
    2: "fixed_line_or_mobile",
    3: "toll_free",
    4: "premium_rate",
    5: "shared_cost",
    6: "voip",
    7: "personal_number",
    8: "pager",
    9: "uan",
    10: "voicemail",
}

# Raisons lisibles d'un numero refuse (phonenumbers.ValidationResult).
REASON_NO_RANGE = "longueur possible, mais le numéro n'appartient à aucune plage connue du plan de numérotation"
REASON_LOCAL_ONLY = "numéro local seulement : l'indicatif de zone manque"
REASON_COUNTRY_CODE = "indicatif de pays inconnu"
REASON_TOO_SHORT = "trop court pour ce pays"
REASON_LENGTH = "longueur ne correspondant à aucun type de numéro de ce pays"
REASON_TOO_LONG = "trop long pour ce pays"
_UNKNOWN_REASON = "numéro impossible selon le plan de numérotation"

# phonenumbers.ShortNumberCost -> libelle.
SHORT_COSTS: dict[int, str] = {
    0: "gratuit",
    1: "tarif normal",
    2: "surtaxé",
}

_TEL_PREFIX = re.compile(r"^tel:", re.IGNORECASE)
_UNKNOWN_TZ = "Etc/Unknown"
# ZZ = inconnu ; 001 = entite non geographique (+800, +808, +870...).
_NON_COUNTRY_REGIONS = frozenset({"ZZ", "001"})


def normalize_input(value: str) -> str:
    """Nettoie la saisie : espaces, prefixe `tel:` (RFC 3966), `00` -> `+`."""
    raw = (value or "").strip()
    raw = _TEL_PREFIX.sub("", raw).strip()
    if raw.startswith("00"):
        raw = "+" + raw[2:]
    return raw


# ------------------------------------------------------------ donnees ARCEP

@dataclass(frozen=True)
class ArcepData:
    """Donnees ARCEP embarquees (lecture seule, chargees une fois)."""

    blocks: dict[str, tuple[str, str, str]]       # prefixe -> (code, territoire, date)
    operators: dict[str, str]                     # code -> nom
    categories: dict[str, tuple[str, str]]        # prefixe -> (libelle fr, date de lecture)
    file_date: str                                # date du fichier MAJNUM
    block_lengths: tuple[int, ...]                # longueurs de prefixe, decroissantes
    category_lengths: tuple[int, ...]

    def block_for(self, national: str) -> Optional[tuple[str, str, str, str]]:
        """Bloc au plus long prefixe : (prefixe, code, territoire, date)."""
        for n in self.block_lengths:
            hit = self.blocks.get(national[:n]) if len(national) >= n else None
            if hit is not None:
                return (national[:n],) + hit
        return None

    def short_block_for(self, digits: str) -> Optional[tuple[str, str, str, str]]:
        """Numero court : le bloc EST le numero (correspondance exacte)."""
        hit = self.blocks.get(digits)
        return (digits,) + hit if hit is not None else None

    def category_for(self, national: str) -> Optional[tuple[str, str, str]]:
        """Categorie d'usage au plus long prefixe : (prefixe, libelle, lu le)."""
        for n in self.category_lengths:
            hit = self.categories.get(national[:n]) if len(national) >= n else None
            if hit is not None:
                return (national[:n],) + hit
        return None

    def operator_name(self, code: str) -> str:
        # Code sans nom livre : nom absent du registre, ou attributaire dont
        # le nom n'est volontairement pas repris (personne physique).
        return self.operators.get(code) or f"l'attributaire de code {code} (nom non repris)"


def _read_rows(path: Path, columns: int) -> list[list[str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle, delimiter=";", quoting=csv.QUOTE_NONE))
    return [r for r in rows[1:] if len(r) == columns]


@functools.lru_cache(maxsize=4)
def load_arcep_data(data_dir: Path = DATA_DIR) -> Optional[ArcepData]:
    """Charge les fichiers de `data/`. Renvoie None s'ils manquent ou sont
    illisibles : le module se limite alors aux signaux de la bibliotheque."""
    try:
        lock = json.loads((data_dir / LOCK_FILE).read_text(encoding="utf-8"))
        file_date = str(lock["sources"][0]["file_date"])
        blocks = {r[0]: (r[1], r[2], r[3]) for r in _read_rows(data_dir / BLOCKS_FILE, 4)}
        operators = {r[0]: r[1] for r in _read_rows(data_dir / OPERATORS_FILE, 2)}
        categories = {r[0]: (r[1], r[4]) for r in _read_rows(data_dir / CATEGORIES_FILE, 5)}
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None
    if not blocks or not file_date:
        return None
    return ArcepData(
        blocks=blocks,
        operators=operators,
        categories=categories,
        file_date=file_date,
        block_lengths=tuple(sorted({len(p) for p in blocks}, reverse=True)),
        category_lengths=tuple(sorted({len(p) for p in categories}, reverse=True)),
    )


def fr_national_form(region: str, nsn: str) -> str:
    """Ecriture nationale a dix chiffres utilisee par les prefixes ARCEP."""
    if region == "PM" and len(nsn) == _PM_NSN_LEN:
        return _PM_NATIONAL_PREFIX + nsn
    return "0" + nsn


class Module(BaseModule):
    """Rapport hors ligne sur un numero de telephone (kind phone)."""

    MANIFEST = "manifest.yaml"

    # References aux bibliotheques (None si absentes) : attributs de classe
    # pour que les tests puissent simuler phonenumberslite / l'absence.
    _pn = phonenumbers
    _geo = _geocoder
    _car = _carrier
    _tz = _timezone
    _short = _shortinfo
    # Dossier des donnees embarquees (remplacable dans les tests).
    _data_dir = DATA_DIR

    def setup(self, ctx: "Context") -> None:
        region = ctx.require("default_region", default=DEFAULT_REGION)
        self._default_region = str(region or DEFAULT_REGION).strip().upper()

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune sonde reseau : seule la presence de la bibliotheque compte.
        return ModuleStatus.OK if self._pn is not None else ModuleStatus.DEGRADED

    def _region(self) -> str:
        region = self._default_region
        supported = getattr(self._pn, "SUPPORTED_REGIONS", None)
        if supported is not None and region not in supported:
            raise Degraded(f"default_region inconnue: {region!r}")
        return region

    def _arcep(self) -> Optional[ArcepData]:
        return load_arcep_data(self._data_dir)

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        if self._pn is None:
            raise Degraded("bibliotheque phonenumbers absente")
        pn = self._pn

        raw = normalize_input(target.value)
        if not raw or len(raw) > MAX_INPUT_LEN:
            return
        international = raw.startswith("+")
        region = None if international else self._region()

        # Les lettres (« 0 800 FLOWERS ») et l'extension (« poste 12 ») sont
        # traitees par la bibliotheque des l'analyse.
        try:
            num = pn.parse(raw, region)
        except NumberParseException:
            return

        nsn = pn.national_significant_number(num)
        now = ctx.now()

        def maker(evidence_key: str):
            evidence = Finding.evidence_hash(evidence_key.encode("utf-8"))

            def mk(field: str, value: str, confidence: float, signal: str,
                   site: str = SITE, url: str = SOURCE_URL) -> Finding:
                return Finding(
                    site=site,
                    url=url,
                    field=field,
                    value=value,
                    confidence=confidence,
                    source="",
                    fetched_at=now,
                    raw_evidence=evidence,
                    confidence_breakdown={signal: confidence},
                    rgpd_basis=RGPD_BASIS,
                )
            return mk

        if not pn.is_possible_number(num):
            mk = maker(f"+{num.country_code}{nsn}")
            short_region = region or pn.region_code_for_country_code(num.country_code)
            short = list(self._short_number(num, nsn, short_region, mk))
            if short:
                yield from short
            else:
                extended = self._fr_extended_findings(num, nsn, mk)
                if extended:
                    # Numero a 14 chiffres (M2M, polyvalent etendu) : la
                    # bibliotheque le refuse, le plan francais le prevoit.
                    yield mk("valid", "false", CONTRADICTED_VALIDITY_CONFIDENCE,
                             "library_length_check_contradicted")
                    yield mk("invalid_reason", REASON_FR_EXTENDED, 0.95, "possible_length_check")
                    yield from extended
                else:
                    # Numero impossible (trop court, trop long...) : on dit pourquoi.
                    yield mk("valid", "false", 0.95, "numbering_plan_validation")
                    yield mk("invalid_reason", self._invalid_reason(num), 0.95, "possible_length_check")
            ctx.check_cancel()
            return

        e164 = pn.format_number(num, PhoneNumberFormat.E164)
        mk = maker(e164)

        # Numero seulement "possible" (longueur plausible, plage non attribuee) :
        # le format reste calculable mais ne prouve rien -> confiance basse.
        valid = bool(pn.is_valid_number(num))
        fmt_conf = 0.99 if valid else INVALID_NUMBER_CONFIDENCE
        yield mk("phone", e164, fmt_conf,
                 "e164_format" if valid else "possible_length_only")
        yield mk(
            "international_format",
            pn.format_number(num, PhoneNumberFormat.INTERNATIONAL),
            fmt_conf,
            "international_format" if valid else "possible_length_only",
        )
        yield mk(
            "national_format",
            pn.format_number(num, PhoneNumberFormat.NATIONAL),
            fmt_conf,
            "national_format" if valid else "possible_length_only",
        )
        yield mk(
            "valid",
            "true" if valid else "false",
            0.95,
            "numbering_plan_validation",
        )
        if not valid:
            yield mk("invalid_reason", self._invalid_reason(num), 0.95, "numbering_plan_validation")

        region_code = pn.region_code_for_number(num)
        if region_code and region_code not in _NON_COUNTRY_REGIONS:
            country_name = ""
            if self._geo is not None:
                country_name = self._geo.country_name_for_number(num, LANG) or ""
            if country_name:
                yield mk("country", country_name, 0.95, "country_calling_code")
            yield mk("country_code", region_code, 0.95, "country_calling_code")
        else:
            country_name = ""

        sharing = [r for r in pn.region_codes_for_country_code(num.country_code)
                   if r not in _NON_COUNTRY_REGIONS]
        if len(sharing) > 1:
            how = (" ; le pays est déduit des premiers chiffres du numéro, pas de l'indicatif"
                   if region_code else " ; le pays ne peut pas être déduit de l'indicatif seul")
            yield mk("shared_calling_code",
                     f"l'indicatif +{num.country_code} est partagé par {len(sharing)} territoires{how}",
                     0.95, "country_calling_code")

        geographic = bool(valid and pn.is_number_geographical(num))

        if self._geo is not None:
            location = self._geo.description_for_number(num, LANG) or ""
            # Non emis quand il ne fait que repeter le pays.
            if location and location != country_name:
                yield mk("location", location, 0.60, "geographic_prefix")

        # Plan francais : ce que dit l'ARCEP de la tranche.
        arcep = self._arcep() if (region_code or self._fr_plan_fallback(num)) in FR_PLAN_REGIONS else None
        block_found = False
        arcep_findings: list[Finding] = []
        if arcep is not None:
            fr_region = region_code or self._fr_plan_fallback(num) or "FR"
            national = fr_national_form(fr_region, nsn)
            for finding, is_block in self._arcep_findings(arcep, national, mk, short=False):
                block_found = block_found or is_block
                arcep_findings.append(finding)

        portable = bool(region_code and pn.is_mobile_number_portable_region(region_code))
        carrier_emitted = False
        # Pour la France, une seule reponse : celle de l'ARCEP quand elle existe.
        if self._car is not None and not block_found:
            carrier_name = self._car.name_for_number(num, LANG) or ""
            if carrier_name:
                # Attributaire d'origine de la tranche : la portabilite n'est pas vue.
                yield mk(
                    "carrier", carrier_name,
                    CARRIER_CONFIDENCE_PORTABILITY if portable else CARRIER_CONFIDENCE_NO_PORTABILITY,
                    "original_range_allocation",
                )
                carrier_emitted = True

        yield from arcep_findings

        if valid and portable and (carrier_emitted or block_found):
            yield mk(
                "portability",
                "la portabilité des numéros existe dans ce pays : l'opérateur indiqué est "
                "l'attributaire d'origine de la tranche, pas forcément l'opérateur actuel",
                0.90, "portability_region",
            )

        line_type = LINE_TYPES.get(int(pn.number_type(num)))
        if line_type:
            yield mk("line_type", line_type, 0.90, "numbering_plan_type")

        if valid:
            scope = "géographique" if geographic else "non géographique"
            if geographic:
                area_len = pn.length_of_geographical_area_code(num)
                if area_len:
                    scope += f" (indicatif de zone sur {area_len} chiffre{'s' if area_len > 1 else ''})"
            if not pn.can_be_internationally_dialled(num):
                scope += " ; ne peut être composé que depuis son pays"
            yield mk("number_scope", scope, 0.90, "numbering_plan_type")

        if self._tz is not None:
            zones = [z for z in self._tz.time_zones_for_number(num) if z and z != _UNKNOWN_TZ]
            if zones:
                yield mk(
                    "timezone", ", ".join(zones),
                    TIMEZONE_CONFIDENCE_GEOGRAPHIC if geographic else TIMEZONE_CONFIDENCE_NON_GEOGRAPHIC,
                    "geographic_prefix" if geographic else "country_wide_list",
                )

        ctx.check_cancel()

    # ------------------------------------------------------------ helpers

    def _invalid_reason(self, num) -> str:
        """Pourquoi la bibliotheque refuse le numero (longueur, plage)."""
        result = self._pn.is_possible_number_with_reason(num)
        codes = self._pn.ValidationResult
        # Les valeurs numeriques ne suivent pas l'ordre de declaration :
        # la table est construite a partir des noms.
        table = {
            codes.IS_POSSIBLE: REASON_NO_RANGE,
            codes.IS_POSSIBLE_LOCAL_ONLY: REASON_LOCAL_ONLY,
            codes.INVALID_COUNTRY_CODE: REASON_COUNTRY_CODE,
            codes.TOO_SHORT: REASON_TOO_SHORT,
            codes.INVALID_LENGTH: REASON_LENGTH,
            codes.TOO_LONG: REASON_TOO_LONG,
        }
        return table.get(result, _UNKNOWN_REASON)

    def _fr_plan_fallback(self, num) -> Optional[str]:
        """Region d'un numero « possible mais non valide » : la bibliotheque
        ne la donne pas ; l'indicatif (+33, +262, +590...) suffit pour savoir
        que le numero releve du plan francais."""
        main = self._pn.region_code_for_country_code(num.country_code)
        return main if main in FR_PLAN_REGIONS else None

    def _fr_extended_findings(self, num, nsn: str, mk) -> list[Finding]:
        """Champs ARCEP d'un numero francais de longueur etendue (14 chiffres),
        que la bibliotheque declare trop long. Liste vide dans tout autre cas."""
        if self._fr_plan_fallback(num) != "FR":
            return []
        national = "0" + nsn
        if len(national) != _FR_EXTENDED_NATIONAL_LEN or not national.startswith(_FR_EXTENDED_PREFIXES):
            return []
        arcep = self._arcep()
        if arcep is None:
            return []
        return [finding for finding, _ in self._arcep_findings(arcep, national, mk, short=False)]

    def _arcep_findings(self, arcep: ArcepData, national: str, mk, *, short: bool):
        """Produit (Finding, est_un_bloc) pour un numero du plan francais."""
        block = arcep.short_block_for(national) if short else arcep.block_for(national)
        emitted = False
        if block is not None:
            prefix, code, territory, date = block
            name = arcep.operator_name(code)
            yield mk(
                "range_operator",
                f"bloc {prefix} attribué à {name} le {date} : attributaire d'origine de la "
                "tranche (la portabilité n'est pas visible)",
                ARCEP_CONFIDENCE, "arcep_block_allocation", ARCEP_SITE, ARCEP_BLOCKS_URL,
            ), True
            yield mk("range_allocated_on", date, ARCEP_CONFIDENCE,
                     "arcep_block_allocation", ARCEP_SITE, ARCEP_BLOCKS_URL), True
            if territory:
                yield mk("range_territory", territory, ARCEP_CONFIDENCE,
                         "arcep_block_allocation", ARCEP_SITE, ARCEP_BLOCKS_URL), True
            emitted = True
        elif not short:
            yield mk(
                "range_status",
                f"non attribué : aucun bloc du fichier ARCEP du {arcep.file_date} ne contient ce numéro",
                RANGE_STATUS_CONFIDENCE, "arcep_no_block", ARCEP_SITE, ARCEP_BLOCKS_URL,
            ), False
            emitted = True
        category = arcep.category_for(national)
        if category is not None and short:
            # Categories de numeros courts : 10XY et 3BPQ (4 chiffres), 118 XYZ (6).
            expected_len = 4 if len(category[0]) == 2 else _FR_SHORT_MAX_LEN
            if len(national) != expected_len:
                category = None
        if category is not None:
            prefix, label, read_on = category
            yield mk(
                "usage_category",
                f"{label} (catégorie ARCEP des numéros en {prefix}, lue le {read_on})",
                USAGE_CATEGORY_CONFIDENCE, "arcep_usage_category", ARCEP_SITE, ARCEP_URL,
            ), False
        if emitted:
            yield mk("data_date", f"fichier ARCEP MAJNUM du {arcep.file_date}",
                     ARCEP_CONFIDENCE, "arcep_file_date", ARCEP_SITE, ARCEP_BLOCKS_URL), False

    def _short_number(self, num, nsn: str, region: Optional[str], mk) -> Iterator[Finding]:
        """Numero court (urgence, service, renseignements) dans une region."""
        if not region or region in _NON_COUNTRY_REGIONS or num.country_code != \
                self._pn.country_code_for_region(region):
            return
        info = self._short
        known = bool(info is not None and info.is_valid_short_number_for_region(num, region))
        arcep = None
        block = None
        if region in FR_PLAN_REGIONS and len(nsn) <= _FR_SHORT_MAX_LEN and not nsn.startswith("0"):
            arcep = self._arcep()
            block = arcep.short_block_for(nsn) if arcep is not None else None
        if not known and block is None:
            return

        parts: list[str] = []
        if known:
            if info.is_emergency_number(nsn, region):
                parts.append("numéro d'urgence")
            if info.is_sms_service_for_region(num, region):
                parts.append("service par SMS")
            if info.is_carrier_specific_for_region(num, region):
                parts.append("propre à un opérateur")
            cost = SHORT_COSTS.get(int(info.expected_cost_for_region(num, region)))
            if cost:
                parts.append(cost)
        detail = f" : {', '.join(parts)}" if parts else ""
        yield mk("short_number", f"numéro court ({region}){detail}", 0.90, "short_number_plan")
        if arcep is not None:
            for finding, _ in self._arcep_findings(arcep, nsn, mk, short=True):
                yield finding

    def teardown(self, ctx: "Context") -> None:
        return None
