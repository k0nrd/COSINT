"""Domain footprint — ce que les autres modules ne rendent pas pour un domaine.

Module du Market, kind `domain`. Cinq verifications, toutes aupres de TIERS
(les serveurs du domaine cherche ne sont jamais contactes) :

1. Cert Spotter : sous-domaines lus dans les certificats TLS publies
   (journaux Certificate Transparency). Une requete, 40 noms au plus.
2. Microsoft : document OpenID public du locataire Microsoft 365 du domaine
   (identifiant du locataire).
3. hstspreload.org : presence dans la liste HSTS integree aux navigateurs.
4. Wayback Machine : derniere copie archivee de ``/.well-known/security.txt``
   (date de capture, liens de contact).
5. Wayback Machine : derniere copie archivee de ``/robots.txt`` (date de
   capture).

Regles
------
- Reseau UNIQUEMENT via ctx.http_session, en GET, sans en-tete ni cookie.
- Une source qui repond 429, un message de quota, un refus robots.txt, une
  redirection hors perimetre ou un corps illisible est IGNOREE et nommee dans
  la ligne de synthese ; elle ne termine jamais la recherche.
- Le quota de Cert Spotter (10 requetes par heure et par adresse IP) n'est
  jamais un blocage du module.
- BlockedByTarget seulement quand TOUTES les sources interrogees sont bloquees.
- Chaque resultat est rendu des qu'il existe ; la synthese est rendue en
  dernier, et jamais pour la valeur de sonde.
- Une copie archivee n'est retenue que si elle est datee, vient bien du
  domaine demande et ressemble au fichier attendu (pas une page HTML).
- Les numeros de telephone d'un security.txt ne sont jamais emis ; une boite
  de contact n'est qu'un detail texte.
"""
from __future__ import annotations

import ipaddress
import json
import re
import time
import zlib
from email.utils import parsedate_to_datetime
from typing import TYPE_CHECKING, Any, Callable, Iterator, Optional
from urllib.parse import quote, urlsplit

from core.sdk import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    BlockedReason,
    Finding,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    TransientError,
)

if TYPE_CHECKING:  # pragma: no cover
    from core.sdk import Context, ProbeContext, Target

# Valeur passee par ``cosint module probe`` : envoyee telle quelle aux
# fixtures hors ligne. Ce n'est pas un domaine : accepts_target la refuse.
PROBE_SENTINEL = "cosint_probe"

SLUG = "domain_footprint"

CT_SITE = "api.certspotter.com"
CT_URL = ("https://api.certspotter.com/v1/issuances"
          "?domain={domain}&include_subdomains=true&expand=dns_names")
MS_SITE = "login.microsoftonline.com"
MS_URL = "https://login.microsoftonline.com/{domain}/.well-known/openid-configuration"
HSTS_SITE = "hstspreload.org"
HSTS_URL = "https://hstspreload.org/api/v2/status?domain={domain}"
WB_SITE = "web.archive.org"
# « 2id_ » : derniere capture, corps d'origine sans habillage de l'archive.
WB_RAW_URL = "https://web.archive.org/web/2id_/https://{domain}{path}"
WB_VIEW_URL = "https://web.archive.org/web/{stamp}/https://{host}{path}"

SECURITY_TXT_PATH = "/.well-known/security.txt"
ROBOTS_TXT_PATH = "/robots.txt"

REQUEST_TIMEOUT_S = 8.0
# Aucune nouvelle source n'est commencee apres ce delai (budget module : 45 s).
RUN_BUDGET_S = 24.0
MAX_TARGET_LEN = 2048
MAX_HOST_LEN = 253
MAX_SUBDOMAINS = 40
MAX_CONTACTS = 5
MAX_CONTACT_LEN = 300
MAX_ARCHIVED_BYTES = 256 * 1024
MAX_VALUE_LEN = 600

CONF_CERT = 0.9
CONF_TENANT = 0.9
CONF_HSTS = 0.9
CONF_ARCHIVED = 0.6
CONF_SUMMARY = 0.5

_TECH = "metadonnee technique"
_PUBLIC = "donnee publique volontairement publiee"

_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
# Noms lus dans un certificat : le tiret bas est tolere a l'interieur d'un label.
_CERT_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
_GUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_TENANT_RES = (
    re.compile(r"^https://login\.microsoftonline\.com/(" + _GUID + r")/", re.IGNORECASE),
    re.compile(r"^https://sts\.windows\.net/(" + _GUID + r")/", re.IGNORECASE),
)
_CAPTURE_RE = re.compile(r"^https://web\.archive\.org/web/(\d{14})(?:[a-z]{2}_)?/(https?://.+)$",
                         re.IGNORECASE)
_SECURITY_LINE_RE = re.compile(r"^\s*([A-Za-z][A-Za-z-]{1,30})\s*:\s*(\S.*?)\s*$")
_ROBOTS_LINE_RE = re.compile(
    r"^\s*(?:user-agent|disallow|allow|sitemap|crawl-delay)\s*:", re.IGNORECASE)
_MAILBOX_RE = re.compile(r"^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$")
_CONTROL_RE = re.compile(r"[\x00-\x20\x7f-\x9f<>\"'\\^`{|}]")

# Etats de la liste HSTS qui valent d'etre signales (« unknown » = rien).
_HSTS_STATES = frozenset({
    "preloaded", "pending", "rejected", "removed",
    "pending-removal", "pending-automated-removal",
})

# Codes d'erreur de l'API Cert Spotter (objet JSON {"code": ...}).
_CT_QUOTA_CODES = frozenset({"rate_limited"})
_CT_CODE_RE = re.compile(r"^[a-z0-9_]{1,40}$")


# ------------------------------------------------------------ normalisation

def _is_ip(text: str) -> bool:
    try:
        ipaddress.ip_address(text)
    except ValueError:
        return False
    return True


def parse_domain(value: object) -> str:
    """Nom de domaine ASCII en minuscules, ou "" si la cible n'en est pas un.

    Accepte un nom nu, une URL ou une adresse (reduites a leur hote). Le
    prefixe « www. » est retire. Refuse : adresse IP, nom a un seul label,
    dernier label numerique, caractere interdit, nom trop long.

    L'hote est celui que lit urlsplit, et lui seul : un « @ » place dans le
    chemin, la requete ou le fragment (« exemple.org/@autre.net ») ne designe
    jamais un autre domaine. Une barre oblique inversee est refusee (les
    navigateurs la lisent comme « / », urlsplit non).
    """
    if not isinstance(value, str):
        return ""
    v = value.strip()
    if not v or len(v) > MAX_TARGET_LEN or any(c.isspace() for c in v):
        return ""
    if "\\" in v:
        return ""
    try:
        host = urlsplit(v if "://" in v else "http://" + v).hostname
    except ValueError:
        return ""
    if not host:
        return ""
    host = host.strip().rstrip(".").lower()
    if not host or _is_ip(host):
        return ""
    try:
        host = host.encode("idna").decode("ascii").lower()
    except (UnicodeError, ValueError):
        return ""
    if host.startswith("www."):
        host = host[4:]
    if not host or len(host) > MAX_HOST_LEN:
        return ""
    labels = host.split(".")
    if len(labels) < 2 or any(not _LABEL_RE.match(lab) for lab in labels):
        return ""
    if labels[-1].isdigit():
        return ""
    return host


def _json(resp: Any) -> Any:
    """Corps JSON decode, ou None s'il est illisible."""
    try:
        return json.loads(resp.text)
    except (json.JSONDecodeError, UnicodeDecodeError, TypeError, ValueError,
            RecursionError):
        return None


def _status(resp: Any) -> int:
    try:
        return int(resp.status_code)
    except (TypeError, ValueError):
        return 0


# ------------------------------------------------------------ Cert Spotter

def subdomains_from_issuances(data: object, domain: str) -> tuple[list[str], int]:
    """(noms retenus, nombre de noms au-dela du plafond).

    Seuls les noms situes SOUS le domaine demande sont gardes : un certificat
    partage (hebergeur, CDN) porte aussi les noms d'autres clients. Le domaine
    lui-meme et « www. » ne sont pas des resultats. Tri : certificat le plus
    recent d'abord, puis ordre alphabetique.
    """
    if not isinstance(data, list):
        return [], 0
    suffix = "." + domain
    latest: dict[str, str] = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        names = item.get("dns_names")
        if not isinstance(names, list):
            continue
        raw_date = item.get("not_before")
        date = raw_date if isinstance(raw_date, str) else ""
        for raw in names:
            if not isinstance(raw, str):
                continue
            name = raw.strip().lower().rstrip(".")
            while name.startswith("*."):
                name = name[2:]
            if not name.endswith(suffix) or len(name) > MAX_HOST_LEN:
                continue
            if name == "www" + suffix:
                continue
            if any(not _CERT_LABEL_RE.match(lab) for lab in name.split(".")):
                continue
            if date >= latest.get(name, ""):
                latest[name] = date
    ordered = sorted(latest)
    ordered.sort(key=lambda n: latest[n], reverse=True)
    return ordered[:MAX_SUBDOMAINS], max(0, len(ordered) - MAX_SUBDOMAINS)


# -------------------------------------------------------------- Microsoft

def tenant_id_from_openid(data: object) -> str:
    """Identifiant du locataire lu dans le document OpenID, sinon ""."""
    if not isinstance(data, dict):
        return ""
    for key, pattern in (("token_endpoint", _TENANT_RES[0]),
                         ("authorization_endpoint", _TENANT_RES[0]),
                         ("issuer", _TENANT_RES[1])):
        raw = data.get(key)
        if not isinstance(raw, str):
            continue
        m = pattern.match(raw.strip())
        # Un identifiant fait uniquement de zeros n'est pas un locataire.
        if m and m.group(1).strip("0-"):
            return m.group(1).lower()
    return ""


# ------------------------------------------------------------------- HSTS

def hsts_value(data: object, domain: str) -> str:
    """Etat a afficher (« preloaded », « pending »...), ou "" (rien a dire)."""
    if not isinstance(data, dict):
        return ""
    raw = data.get("status")
    state = raw.strip().lower() if isinstance(raw, str) else ""
    if state not in _HSTS_STATES:
        return ""
    parent = data.get("preloadedDomain")
    parent = parse_domain(parent) if isinstance(parent, str) else ""
    # Regle portee par un domaine parent : on le nomme (jamais un autre nom).
    if parent and parent != domain and domain.endswith("." + parent):
        return f"{state} ({parent})"
    return state


# ---------------------------------------------------------------- Wayback

def _archived_text(resp: Any) -> str:
    """Texte de la copie, borne ; un corps encore compresse (gzip) est ouvert."""
    content = resp.content if isinstance(resp.content, (bytes, bytearray)) else b""
    if content[:2] == b"\x1f\x8b":
        try:
            inflater = zlib.decompressobj(wbits=31)
            raw = inflater.decompress(bytes(content), MAX_ARCHIVED_BYTES)
        except zlib.error:
            return ""
        return raw.decode("utf-8", errors="replace")
    text = resp.text if isinstance(resp.text, str) else ""
    return text[:MAX_ARCHIVED_BYTES]


def _looks_like_html(text: str) -> bool:
    head = text[:1024].lower()
    return "<html" in head or "<!doctype" in head or "<head" in head or "<body" in head


def capture_stamp(resp: Any, domain: str, path: str) -> tuple[str, str]:
    """(horodatage AAAAMMJJhhmmss, hote de la capture), ou ("", "").

    L'horodatage vient de l'adresse finale (apres la redirection de l'archive
    vers la capture datee), sinon de l'en-tete Memento-Datetime. Une capture
    d'un autre hote ou d'un autre chemin que ceux demandes est refusee.
    """
    m = _CAPTURE_RE.match(str(resp.url))
    if m:
        try:
            parts = urlsplit(m.group(2))
        except ValueError:
            return "", ""
        host = (parts.hostname or "").lower().rstrip(".")
        if host not in (domain, "www." + domain):
            return "", ""
        if parts.path.lower() != path:
            return "", ""
        return m.group(1), host
    raw = resp.headers.get("memento-datetime") if resp.headers is not None else None
    if isinstance(raw, str) and raw.strip():
        try:
            when = parsedate_to_datetime(raw.strip())
        except (TypeError, ValueError, IndexError):
            return "", ""
        return when.strftime("%Y%m%d%H%M%S"), domain
    return "", ""


def _stamp_date(stamp: str) -> str:
    return f"{stamp[0:4]}-{stamp[4:6]}-{stamp[6:8]}"


def _clean_https_url(raw: str) -> str:
    """Lien https exploitable, ou ""."""
    v = raw.strip()
    if len(v) > MAX_CONTACT_LEN or _CONTROL_RE.search(v):
        return ""
    try:
        parts = urlsplit(v)
    except ValueError:
        return ""
    if parts.scheme.lower() != "https" or not parts.hostname:
        return ""
    if parts.username or parts.password:
        return ""
    return v


def _clean_mailbox(raw: str) -> str:
    """Boite de contact (« mailto: » ou adresse nue), ou ""."""
    v = raw.strip()
    if v.lower().startswith("mailto:"):
        v = v[7:]
    v = v.split("?", 1)[0].strip().lower()
    if len(v) > MAX_CONTACT_LEN or not _MAILBOX_RE.match(v) or ".." in v:
        return ""
    return v


def parse_security_txt(text: str) -> Optional[tuple[list[str], list[str]]]:
    """(liens de contact, boites de contact), ou None si ce n'est pas un
    security.txt (page HTML, aucune ligne « Contact: »)."""
    if not text or _looks_like_html(text):
        return None
    urls: list[str] = []
    boxes: list[str] = []
    seen_contact = False
    for line in text.splitlines()[:400]:
        if line.lstrip().startswith("#"):
            continue
        m = _SECURITY_LINE_RE.match(line)
        if not m or m.group(1).lower() != "contact":
            continue
        seen_contact = True
        value = m.group(2)
        low = value.lower()
        if low.startswith("tel:"):
            continue  # numero de telephone : jamais emis
        if low.startswith("https://"):
            url = _clean_https_url(value)
            if url and url not in urls and len(urls) < MAX_CONTACTS:
                urls.append(url)
            continue
        if low.startswith("mailto:") or ("@" in value and "://" not in value):
            box = _clean_mailbox(value)
            if box and box not in boxes and len(boxes) < MAX_CONTACTS:
                boxes.append(box)
    if not seen_contact:
        return None
    return urls, boxes


def looks_like_robots_txt(text: str) -> bool:
    if not text or _looks_like_html(text):
        return False
    return any(_ROBOTS_LINE_RE.match(line) for line in text.splitlines()[:400])


# ------------------------------------------------------------------ module

class _Skip(Exception):
    """Source ignoree : `reason` est le mot affiche dans la synthese."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


class _Run:
    """Compteurs d'une recherche (jamais partages entre deux recherches)."""

    def __init__(self) -> None:
        self.asked = 0
        self.answered = 0
        self.subdomains = 0
        self.more_subdomains = 0
        self.skipped: list[tuple[str, str]] = []
        self.blocked: list[BlockedReason] = []


class Module(BaseModule):
    """Sous-domaines, locataire Microsoft 365, HSTS et fichiers archives d'un domaine."""

    MANIFEST = "manifest.yaml"

    # Horloge remplacable par les tests (delai de depart des sources).
    _clock: Callable[[], float] = staticmethod(time.monotonic)

    def accepts_target(self, target: "Target") -> bool:
        return bool(parse_domain(getattr(target, "value", "")))

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de sonde reseau : chaque requete compterait dans le quota horaire
        # de Cert Spotter ou dans le debit de la vraie recherche.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        raw = target.value if isinstance(target.value, str) else ""
        is_probe = raw.strip() == PROBE_SENTINEL
        domain = PROBE_SENTINEL if is_probe else parse_domain(raw)
        if not domain:
            return

        state = _Run()
        started = self._clock()
        sources: tuple[tuple[str, Callable[[str, "Context", _Run], list[Finding]]], ...] = (
            ("Cert Spotter", self._cert_spotter),
            ("Microsoft 365", self._m365_tenant),
            ("HSTS preload", self._hsts_preload),
            ("Wayback security.txt", self._archived_security_txt),
            ("Wayback robots.txt", self._archived_robots_txt),
        )
        for label, source in sources:
            ctx.check_cancel()
            if self._clock() - started > RUN_BUDGET_S:
                state.skipped.append((label, "temps"))
                continue
            state.asked += 1
            found: list[Finding] = []
            try:
                found = source(domain, ctx, state)
            except ModuleCancelled:
                raise
            except _Skip as exc:
                state.skipped.append((label, exc.reason))
            except BlockedByTarget as exc:
                if exc.reason == BlockedReason.ROBOTS_DISALLOW:
                    state.skipped.append((label, "robots.txt"))
                else:
                    state.blocked.append(exc.reason)
                    state.skipped.append((label, "bloquée"))
            except TransientError:
                state.skipped.append((label, "erreur réseau"))
            except ModuleError as exc:
                # Redirection vers un hote hors perimetre (ScopeViolation) ;
                # toute autre erreur du moteur est nommee comme telle.
                out_of_scope = type(exc).__name__ == "ScopeViolation"
                state.skipped.append((label, "hors périmètre" if out_of_scope else "erreur"))
            if found:
                state.answered += 1
                yield from found

        if state.asked and len(state.blocked) == state.asked:
            raise Blocked(state.blocked[0], detail=f"{state.asked} sources bloquees")
        if not is_probe and state.asked:
            yield self._summary(state, ctx)

    # ---------------------------------------------------------------- http

    def _get(self, url: str, ctx: "Context", *, max_bytes: Optional[int] = None) -> Any:
        ctx.check_cancel()
        if max_bytes is None:
            return ctx.http_session.get(url, timeout=REQUEST_TIMEOUT_S)
        return ctx.http_session.get(url, timeout=REQUEST_TIMEOUT_S, max_bytes=max_bytes)

    def _common_status(self, resp: Any, url: str, ctx: "Context") -> bool:
        """Controles communs. True = reponse 200 a lire, False = rien a dire."""
        status = _status(resp)
        if status == 429:
            raise _Skip("quota")
        reason = ctx.is_blocked(resp)
        if reason == BlockedReason.RATE_LIMIT:
            # Limite de debit annoncee autrement que par un 429 (503 +
            # Retry-After) : un quota, jamais un blocage du module.
            raise _Skip("quota")
        if reason is not None:
            raise Blocked(reason, detail=url)
        if status in (400, 404, 410):
            return False
        if status != 200:
            raise _Skip(f"réponse {status}")
        return True

    def _finding(self, ctx: "Context", resp: Any, *, site: str, url: str, field: str,
                 value: str, confidence: float, breakdown: dict[str, float],
                 basis: str = _TECH) -> Finding:
        return Finding(
            site=site,
            url=url,
            field=field,
            value=value[:MAX_VALUE_LEN],
            confidence=confidence,
            source="",
            fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(bytes(resp.content or b"")),
            confidence_breakdown=breakdown,
            rgpd_basis=basis,
        )

    # ------------------------------------------------------------- sources

    def _cert_spotter(self, domain: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = CT_URL.format(domain=quote(domain, safe=".-"))
        resp = self._get(url, ctx)
        status = _status(resp)
        if status == 429:
            raise _Skip("quota")
        if 400 <= status < 500:
            # Une erreur JSON de l'API elle-meme est une reponse, pas un mur :
            # lue AVANT le detecteur de blocage (un 403 court passerait pour un mur).
            err = _json(resp)
            code = err.get("code") if isinstance(err, dict) else None
            if isinstance(code, str) and code:
                if code in _CT_QUOTA_CODES:
                    raise _Skip("quota")
                # Refus de l'API (« not_allowed_by_plan », « invalid_value » pour
                # un suffixe public...) : la source n'a PAS repondu sur ce nom.
                # Nommee dans la synthese, jamais presentee comme « rien trouve ».
                shown = code if _CT_CODE_RE.match(code) else "erreur"
                raise _Skip(f"refus du service : {shown}")
        if not self._common_status(resp, url, ctx):
            return []
        data = _json(resp)
        if not isinstance(data, list):
            raise _Skip("réponse illisible")
        names, more = subdomains_from_issuances(data, domain)
        state.subdomains = len(names)
        state.more_subdomains = more
        return [
            self._finding(
                ctx, resp, site=CT_SITE, url=url, field="domain", value=name,
                confidence=CONF_CERT,
                breakdown={"certificate_log": 0.5, "name_under_target": 0.4},
            )
            for name in names
        ]

    def _m365_tenant(self, domain: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = MS_URL.format(domain=quote(domain, safe=".-"))
        resp = self._get(url, ctx)
        if not self._common_status(resp, url, ctx):
            return []  # 400 « invalid_tenant » : aucun locataire pour ce domaine
        data = _json(resp)
        if data is None:
            raise _Skip("réponse illisible")
        tenant = tenant_id_from_openid(data)
        if not tenant:
            return []
        return [self._finding(
            ctx, resp, site=MS_SITE, url=url, field="m365_tenant_id", value=tenant,
            confidence=CONF_TENANT,
            breakdown={"openid_document": 0.5, "tenant_guid": 0.4},
        )]

    def _hsts_preload(self, domain: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = HSTS_URL.format(domain=quote(domain, safe=".-"))
        resp = self._get(url, ctx)
        if not self._common_status(resp, url, ctx):
            return []
        data = _json(resp)
        if data is None:
            raise _Skip("réponse illisible")
        value = hsts_value(data, domain)
        if not value:
            return []
        return [self._finding(
            ctx, resp, site=HSTS_SITE, url=url, field="hsts_preload", value=value,
            confidence=CONF_HSTS,
            breakdown={"preload_api": 0.5, "status_field": 0.4},
        )]

    def _archived(self, domain: str, path: str, ctx: "Context") -> Optional[tuple[Any, str, str]]:
        """(reponse, horodatage, adresse lisible de la capture), ou None."""
        url = WB_RAW_URL.format(domain=quote(domain, safe=".-"), path=path)
        resp = self._get(url, ctx, max_bytes=MAX_ARCHIVED_BYTES)
        if not self._common_status(resp, url, ctx):
            return None
        stamp, host = capture_stamp(resp, domain, path)
        if not stamp:
            return None  # copie non datee ou d'un autre site : rien d'affirmable
        view = WB_VIEW_URL.format(stamp=stamp, host=host, path=path)
        return resp, stamp, view

    def _archived_finding(self, ctx: "Context", resp: Any, view: str, stamp: str,
                          name: str) -> Finding:
        return self._finding(
            ctx, resp, site=WB_SITE, url=view, field="archived_file",
            value=f"{name} — {_stamp_date(stamp)} — {view}",
            confidence=CONF_ARCHIVED,
            breakdown={"archived_copy": 0.4, "content_check": 0.2},
        )

    def _archived_security_txt(self, domain: str, ctx: "Context",
                               state: _Run) -> list[Finding]:
        got = self._archived(domain, SECURITY_TXT_PATH, ctx)
        if got is None:
            return []
        resp, stamp, view = got
        parsed = parse_security_txt(_archived_text(resp))
        if parsed is None:
            return []
        urls, boxes = parsed
        out = [self._archived_finding(ctx, resp, view, stamp, "security.txt")]
        for contact in urls:
            out.append(self._finding(
                ctx, resp, site=WB_SITE, url=view, field="security_contact_url",
                value=contact, confidence=CONF_ARCHIVED, basis=_PUBLIC,
                breakdown={"archived_copy": 0.4, "contact_line": 0.2},
            ))
        for box in boxes:
            out.append(self._finding(
                ctx, resp, site=WB_SITE, url=view, field="security_contact_mailbox",
                value=box, confidence=CONF_ARCHIVED, basis=_PUBLIC,
                breakdown={"archived_copy": 0.4, "contact_line": 0.2},
            ))
        return out

    def _archived_robots_txt(self, domain: str, ctx: "Context",
                             state: _Run) -> list[Finding]:
        got = self._archived(domain, ROBOTS_TXT_PATH, ctx)
        if got is None:
            return []
        resp, stamp, view = got
        if not looks_like_robots_txt(_archived_text(resp)):
            return []
        return [self._archived_finding(ctx, resp, view, stamp, "robots.txt")]

    # ------------------------------------------------------------ synthese

    def _summary(self, state: _Run, ctx: "Context") -> Finding:
        now = ctx.now()
        # Français : 0 et 1 au singulier (« 1 sous-domaine », « 1 autre non affiché »).
        parts = [
            f"{state.asked} vérification" + ("" if state.asked < 2 else "s"),
            f"{state.answered} avec résultat",
        ]
        if state.subdomains:
            text = f"{state.subdomains} sous-domaine" + ("" if state.subdomains < 2 else "s")
            if state.more_subdomains:
                if state.more_subdomains < 2:
                    text += f" ({state.more_subdomains} autre non affiché)"
                else:
                    text += f" ({state.more_subdomains} autres non affichés)"
            parts.append(text)
        if state.skipped:
            parts.append("ignorées : " + ", ".join(
                f"{label} ({reason})" for label, reason in state.skipped))
        value = now.strftime("%Y-%m-%d %H:%M UTC") + " — " + " · ".join(parts)
        return Finding(
            site=SLUG,
            url="",
            field="lookup_summary",
            value=value[:MAX_VALUE_LEN],
            confidence=CONF_SUMMARY,
            source="",
            fetched_at=now,
            raw_evidence=Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=_TECH,
        )

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("domain_footprint_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
