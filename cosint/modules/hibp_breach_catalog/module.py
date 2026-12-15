"""Have I Been Pwned Breach Catalogue — catalogue public des fuites (HIBP v3).

Interroge les deux points d'acces SANS CLE de l'API v3 de Have I Been Pwned :

* ``GET /api/v3/breaches?domain={domaine}`` pour une cible de type domaine
  (toute valeur contenant un point, apres normalisation URL -> host) ;
* ``GET /api/v3/breach/{Name}`` pour un nom de fuite (``^[A-Za-z0-9]{1,64}$``
  apres retrait de la ponctuation ASCII et des espaces : "Ashley Madison" ->
  "AshleyMadison", "Collection #1" -> "Collection1").

Ne renvoie que des metadonnees d'organisation (nom, date, volume, categories
de donnees exposees, description, logo). Aucune recherche par e-mail (401 sans
cle payante, et la reduction e-mail -> domaine serait trompeuse) ; aucune
adresse, aucun mot de passe, aucun identifiant n'est jamais renvoye. Les
fuites marquees ``IsSensitive`` sont ignorees (HIBP les masque lui-meme).

Donnees HIBP sous licence CC BY 4.0 : chaque Finding pointe vers
``https://haveibeenpwned.com/Breach/{Name}`` (credit de la source).
"""
from __future__ import annotations

import html
import json
import re
import string
from html.parser import HTMLParser
from typing import TYPE_CHECKING, Any, Iterator, Optional
from urllib.parse import quote, urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    BlockedReason,
    Degraded,
    Finding,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

API_HOST = "haveibeenpwned.com"
API_BASE = f"https://{API_HOST}/api/v3"
SITE = API_HOST
MAX_BREACHES = 25
DESCRIPTION_MAX = 600

_BREACH_NAME_RE = re.compile(r"^[A-Za-z0-9]{1,64}$")
_STRIP_CHARS = set(string.punctuation + string.whitespace)
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DATETIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$")

_PUBLIC = "donnee publique volontairement publiee"
_TECH = "metadonnee technique"


def _retry_after(raw: object, default: float = 2.0) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return default


# ------------------------------------------------------------ normalisation

def normalise_domain(value: str) -> Optional[str]:
    """URL / host -> host minuscule, sans ``www.``, encode IDNA (spec §0.7)."""
    v = value.strip()
    if not v:
        return None
    try:
        host = urlsplit(v if "://" in v else "http://" + v).hostname
    except ValueError:
        return None
    if not host:
        return None
    host = host.strip().rstrip(".").lower()
    if host.startswith("www."):
        host = host[4:]
    if not host or "." not in host:
        return None
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return None
    if not re.fullmatch(r"[a-z0-9.-]{1,253}", host) or ".." in host:
        return None
    return host


def normalise_breach_name(value: str) -> Optional[str]:
    """Titre/nom de fuite -> Name HIBP (ponctuation ASCII et espaces retires)."""
    name = "".join(ch for ch in value.strip() if ch not in _STRIP_CHARS)
    if not _BREACH_NAME_RE.match(name):
        return None
    return name


def classify_target(value: str) -> tuple[str, str] | None:
    """('domain', host) | ('breach', Name) | None (cible refusee).

    Les e-mails sont refuses : HIBP exige une cle payante pour la recherche
    par adresse, et reduire l'adresse a son domaine serait trompeur.
    """
    v = (value or "").strip()
    if not v or len(v) > 2048:
        return None
    if "@" in v and "://" not in v:
        return None
    if "." in v or "://" in v:
        host = normalise_domain(v)
        return ("domain", host) if host else None
    name = normalise_breach_name(v)
    return ("breach", name) if name else None


# ------------------------------------------------------------- HTML helpers

class _DescriptionParser(HTMLParser):
    """Extrait le texte et les liens http(s) d'une Description HIBP."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if tag.lower() != "a":
            return
        for key, val in attrs:
            if key.lower() == "href" and val:
                href = val.strip()
                if href.lower().startswith(("http://", "https://")) and href not in self.links:
                    self.links.append(href)

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


def parse_description(raw: str) -> tuple[str, list[str]]:
    parser = _DescriptionParser()
    try:
        parser.feed(raw)
        parser.close()
    except Exception:  # HTML casse : on retombe sur un retrait brutal des balises
        text = re.sub(r"<[^>]*>", " ", raw)
        return _clean_text(html.unescape(text)), []
    return _clean_text("".join(parser.parts)), parser.links[:5]


def _clean_text(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > DESCRIPTION_MAX:
        text = text[: DESCRIPTION_MAX - 1].rstrip() + "…"
    return text


# ------------------------------------------------------------------ module

class Module(BaseModule):
    """Connecteur breach/domain sur le catalogue public Have I Been Pwned."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", source=API_HOST)

    def accepts_target(self, target: "Target") -> bool:
        return classify_target(target.value) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        try:
            resp = ctx.http_session.head(f"https://{API_HOST}/", timeout=5.0)
        except BlockedByTarget:
            return ModuleStatus.BLOCKED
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
        parsed = classify_target(target.value)
        if parsed is None:
            ctx.logger.info("hibp_target_refused", kind=target.kind)
            return
        mode, key = parsed
        if mode == "domain":
            url = f"{API_BASE}/breaches"
            params: Optional[dict[str, str]] = {"domain": key}
            display = f"{API_BASE}/breaches?domain={quote(key)}"
        else:
            url = f"{API_BASE}/breach/{quote(key, safe='')}"
            params = None
            display = url

        data, evidence = self._fetch(url, params, display, ctx)
        if data is None:
            return

        if isinstance(data, dict):
            items: list[Any] = [data]
        elif isinstance(data, list):
            items = data
        else:
            return

        emitted = 0
        for item in items:
            if emitted >= MAX_BREACHES:
                break
            ctx.check_cancel()
            if not isinstance(item, dict):
                continue
            findings = list(self._breach_findings(item, evidence, ctx))
            if findings:
                emitted += 1
                yield from findings

    # ----------------------------------------------------------- reseau

    def _fetch(
        self,
        url: str,
        params: Optional[dict[str, str]],
        display: str,
        ctx: "Context",
    ) -> tuple[Any, str]:
        try:
            resp = ctx.http_session.get(url, params=params, timeout=10.0)
        except (TransientError, BlockedByTarget, ModuleCancelled):
            raise
        except ModuleError as exc:  # ScopeViolation (redirection hors scope...)
            raise Degraded(f"tld_not_supported: {type(exc).__name__}") from exc

        # 429 = limite de debit : transitoire (Retry-After ou 2 s).
        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=display)

        if resp.status_code == 403:
            raise Blocked(BlockedReason.WALL_403, detail=display)

        if resp.status_code in (400, 404):
            return None, ""

        if resp.status_code in (502, 503, 504):
            raise TransientError(f"upstream {resp.status_code} on {display}", retry_after_s=2.0)

        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        return data, Finding.evidence_hash(resp.content)

    # ----------------------------------------------------------- parsing

    def _breach_findings(
        self, item: dict[str, Any], evidence: str, ctx: "Context"
    ) -> Iterator[Finding]:
        if item.get("IsSensitive") is True:
            return
        name = item.get("Name")
        if not isinstance(name, str) or not _BREACH_NAME_RE.match(name):
            return

        page = f"https://{API_HOST}/Breach/{quote(name, safe='')}"
        now = ctx.now()

        def mk(field: str, value: str, conf: float, breakdown: dict[str, float],
               basis: str = _PUBLIC) -> Finding:
            return Finding(
                site=SITE,
                url=page,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown=breakdown,
                rgpd_basis=basis,
            )

        title = item.get("Title")
        label = title.strip() if isinstance(title, str) and title.strip() else name
        trusted = item.get("IsVerified") is not False and item.get("IsFabricated") is not True
        if trusted:
            yield mk("breach_name", label[:200], 0.95,
                     {"api_200": 0.5, "name_present": 0.3, "verified": 0.15})
        else:
            yield mk("breach_name", label[:200], 0.70,
                     {"api_200": 0.5, "name_present": 0.2})

        domain = item.get("Domain")
        if isinstance(domain, str) and domain.strip():
            host = normalise_domain(domain)
            if host:
                yield mk("domain", host, 0.95, {"api_200": 0.5, "field_present": 0.45})

        bdate = item.get("BreachDate")
        if isinstance(bdate, str) and _DATE_RE.match(bdate.strip()):
            yield mk("breach_date", bdate.strip(), 0.95,
                     {"api_200": 0.5, "field_present": 0.45}, _TECH)

        adate = item.get("AddedDate")
        if isinstance(adate, str) and _DATETIME_RE.match(adate.strip()):
            yield mk("added_date", adate.strip(), 0.95,
                     {"api_200": 0.5, "field_present": 0.45}, _TECH)

        count = item.get("PwnCount")
        if isinstance(count, int) and not isinstance(count, bool) and count >= 0:
            yield mk("pwn_count", str(count), 0.95,
                     {"api_200": 0.5, "field_present": 0.45}, _TECH)

        classes = item.get("DataClasses")
        if isinstance(classes, list):
            labels = [c.strip() for c in classes if isinstance(c, str) and c.strip()]
            if labels:
                yield mk("data_classes", ", ".join(labels)[:1000], 0.95,
                         {"api_200": 0.5, "field_present": 0.45}, _TECH)

        raw_desc = item.get("Description")
        if isinstance(raw_desc, str) and raw_desc.strip():
            text, links = parse_description(raw_desc)
            if text:
                yield mk("description", text, 0.90, {"api_200": 0.5, "field_present": 0.4})
            for href in links:
                yield mk("url", href[:2048], 0.70, {"api_200": 0.5, "link_in_text": 0.2})

        logo = item.get("LogoPath")
        if isinstance(logo, str) and logo.strip().lower().startswith("https://"):
            # URL emise seulement : l'image n'est jamais telechargee.
            yield mk("avatar_url", logo.strip()[:2048], 0.90,
                     {"api_200": 0.5, "field_present": 0.4})

    # ----------------------------------------------------------- hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("hibp_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
