"""RDAP IP — titulaire d'un bloc d'adresses (module du Market, kind `domain`).

La cible est soit une adresse IP litterale (IPv4 ou IPv6), soit un nom d'hote
(un domaine, une URL ou une adresse e-mail sont reduits a leur hote).

1. Nom d'hote : resolution par Google Public DNS (``dns.google/resolve``,
   type A puis AAAA si aucun A). Seule la premiere adresse publique est gardee.
   Une adresse litterale saute cette etape.
2. ``GET https://rdap.org/ip/<adresse>`` : rdap.org repond 302 vers le registre
   Internet regional competent (ARIN, RIPE NCC, APNIC, LACNIC, AFRINIC). La
   redirection est suivie par ``ctx.http_session`` qui re-verifie scope.domains
   ET robots.txt a chaque saut.

Regles
------
- Reseau UNIQUEMENT via ctx.http_session ; aucun lien RDAP n'est suivi.
- Une adresse non publique (privee, locale, reservee, documentation...) ne
  declenche aucune requete RDAP : zero finding.
- Un bloc special de l'IANA renvoye en HTTP 200 (nom en SPECIAL- ou IANA-)
  est un faux positif : zero finding.
- 429 -> TransientError(retry_after_s = Retry-After ou 30) AVANT is_blocked.
- ctx.is_blocked(resp) avant tout parsing.
- 400/404/410 -> zero finding ; 5xx -> TransientError ; JSON invalide -> Degraded.
- Aucune donnee de personne physique n'est emise : les vCards de type
  « individual » sont ignorees, tout comme les noms, telephones et adresses
  postales des contacts. Seule la boite de role « abuse » (vCard org ou group)
  est emise, comme simple detail.
- Aucun finding `domain` n'est emis (rien a plafonner) ; l'adresse resolue est
  l'unique finding `ip_address`.
"""
from __future__ import annotations

import ipaddress
import json
import math
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional, Union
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

RDAP_BOOTSTRAP = "https://rdap.org/ip/"
DNS_SITE = "dns.google"
DNS_RESOLVE = "https://dns.google/resolve"
# Google Public DNS transmet par defaut une partie de l'adresse du demandeur
# (EDNS Client Subnet) aux serveurs faisant autorite pour le nom demande : ici
# ceux du domaine CHERCHE. Ce parametre documente de l'API JSON le desactive :
# ces serveurs ne voient que les resolveurs de Google. La valeur (reseau « tout
# zero ») est construite, le code ne portant aucune adresse.
DNS_NO_ECS = "&edns_client_subnet=" + str(ipaddress.ip_network((0, 0)))
DEFAULT_RETRY_AFTER_S = 30.0
MAX_RETRY_AFTER_S = 3600.0
MAX_VALUE_LEN = 200
MAX_HOST_LEN = 253
MAX_CIDRS = 4

RRTYPE = {"A": 1, "AAAA": 28}

_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
_SCOPE_HOST_RE = re.compile(r"host '([^']+)' hors scope")
_COUNTRY_RE = re.compile(r"^[A-Za-z]{2}$")
_SPACES_RE = re.compile(r"\s+")

# Blocs speciaux de l'IANA : jamais un titulaire reel.
_SPECIAL_NAME_PREFIXES = ("SPECIAL-", "IANA-")

# Service WHOIS annonce par le registre (port43) -> nom du registre.
_RIR_BY_WHOIS = {
    "whois.arin.net": "ARIN",
    "whois.ripe.net": "RIPE NCC",
    "whois.apnic.net": "APNIC",
    "whois.lacnic.net": "LACNIC",
    "whois.afrinic.net": "AFRINIC",
}

_ROLE_KINDS = frozenset({"org", "group"})

_TECH = "metadonnee technique"
_PUBLIC = "donnee publique volontairement publiee"

IPAddress = Union[ipaddress.IPv4Address, ipaddress.IPv6Address]


# ------------------------------------------------------------ normalisation

def _as_ip(text: str) -> Optional[IPAddress]:
    try:
        addr = ipaddress.ip_address(text)
    except ValueError:
        return None
    if getattr(addr, "scope_id", None):
        # Identifiant de zone (suffixe apres « % ») : texte libre, jamais
        # routable. Refuse pour ne rien glisser dans l'URL ni dans un finding.
        return None
    mapped = getattr(addr, "ipv4_mapped", None)
    return mapped if mapped is not None else addr


def parse_target(value: str) -> Optional[tuple[str, Any]]:
    """Classe la cible : ("ip", adresse) ou ("host", nom ASCII), sinon None.

    Accepte une adresse nue, entre crochets, avec port ou dans une URL ; un
    nom d'hote, une URL ou une adresse e-mail (reduite a son domaine). Un nom
    dont le dernier label est numerique (adresse mal formee) est refuse.
    """
    v = (value or "").strip()
    if not v or len(v) > 2048:
        return None
    addr = _as_ip(v)
    if addr is not None:
        return ("ip", addr)
    if "://" not in v and "@" in v:
        v = v.rsplit("@", 1)[1]
    try:
        host = urlsplit(v if "://" in v else "http://" + v).hostname
    except ValueError:
        return None
    if not host:
        return None
    host = host.strip().rstrip(".").lower()
    if not host:
        return None
    addr = _as_ip(host)
    if addr is not None:
        return ("ip", addr)
    try:
        host = host.encode("idna").decode("ascii").lower()
    except (UnicodeError, ValueError):
        return None
    if len(host) > MAX_HOST_LEN:
        return None
    labels = host.split(".")
    if any(not _LABEL_RE.match(lab) for lab in labels):
        return None
    if labels[-1].isdigit():
        return None
    return ("host", host)


def _is_public(addr: IPAddress) -> bool:
    """Adresse routable sur Internet (ni privee, ni locale, ni reservee)."""
    return bool(addr.is_global) and not addr.is_multicast


# ------------------------------------------------------------ helpers jCard

def _retry_after(raw: object) -> float:
    try:
        delay = float(str(raw))
    except (TypeError, ValueError):
        return DEFAULT_RETRY_AFTER_S
    if not math.isfinite(delay):  # « inf » / « nan » : valeur du serveur ignoree
        return DEFAULT_RETRY_AFTER_S
    return min(max(0.0, delay), MAX_RETRY_AFTER_S)


def _clean(value: object) -> str:
    if not isinstance(value, str):
        return ""
    return _SPACES_RE.sub(" ", value).strip()[:MAX_VALUE_LEN]


def _vcard_props(entity: dict) -> list[list]:
    card = entity.get("vcardArray")
    if (isinstance(card, list) and len(card) >= 2 and card[0] == "vcard"
            and isinstance(card[1], list)):
        return [p for p in card[1] if isinstance(p, list) and len(p) >= 4]
    return []


def _vcard_text(entity: dict, name: str) -> str:
    for prop in _vcard_props(entity):
        if str(prop[0]).lower() != name:
            continue
        val = prop[3]
        if isinstance(val, list):  # org peut etre une liste de composants
            val = " ".join(str(x) for x in val if isinstance(x, str) and x.strip())
        text = _clean(val)
        if text:
            return text
    return ""


def _vcard_kind(entity: dict) -> str:
    return _vcard_text(entity, "kind").lower()


def _vcard_country(entity: dict) -> str:
    """Code pays a 2 lettres de l'adresse d'une vCard, sinon chaine vide."""
    for prop in _vcard_props(entity):
        if str(prop[0]).lower() != "adr":
            continue
        params = prop[1] if isinstance(prop[1], dict) else {}
        cc = params.get("cc")
        if isinstance(cc, str) and _COUNTRY_RE.match(cc.strip()):
            return cc.strip().upper()
        val = prop[3]
        if isinstance(val, list) and val:
            last = val[-1]
            if isinstance(last, str) and _COUNTRY_RE.match(last.strip()):
                return last.strip().upper()
    return ""


def _roles(entity: dict) -> set[str]:
    roles = entity.get("roles")
    if not isinstance(roles, list):
        return set()
    return {str(r).lower() for r in roles}


def _entities(node: dict) -> list[dict]:
    ents = node.get("entities")
    if not isinstance(ents, list):
        return []
    return [e for e in ents if isinstance(e, dict)]


def _all_entities(data: dict) -> list[dict]:
    """Entites du reseau puis leurs sous-entites directes (ARIN imbrique le
    contact abuse sous l'organisation titulaire)."""
    top = _entities(data)
    out = list(top)
    for ent in top:
        out.extend(_entities(ent))
    return out


def _network_range(data: dict) -> str:
    cidrs = data.get("cidr0_cidrs")
    parts: list[str] = []
    if isinstance(cidrs, list):
        for item in cidrs:
            if not isinstance(item, dict):
                continue
            prefix = item.get("v4prefix") or item.get("v6prefix")
            length = item.get("length")
            if (isinstance(prefix, str) and isinstance(length, int)
                    and not isinstance(length, bool)):
                try:
                    net = ipaddress.ip_network(f"{prefix.strip()}/{length}", strict=False)
                except ValueError:
                    continue
                if str(net) not in parts:
                    parts.append(str(net))
            if len(parts) >= MAX_CIDRS:
                break
    if parts:
        return ", ".join(parts)
    start, end = _as_ip(_clean(data.get("startAddress"))), _as_ip(_clean(data.get("endAddress")))
    if start is not None and end is not None:
        return f"{start} - {end}"
    return ""


def _abuse_mailbox(entity: dict) -> str:
    """Boite de role d'une entite abuse de type org / group, sinon chaine vide."""
    if "abuse" not in _roles(entity) or _vcard_kind(entity) not in _ROLE_KINDS:
        return ""
    mail = _vcard_text(entity, "email").lower()
    if mail.startswith("mailto:"):
        mail = mail[7:]
    local, sep, domain = mail.partition("@")
    if not sep or not local or "." not in domain or " " in mail:
        return ""
    return mail


# ------------------------------------------------------------------ module

class Module(BaseModule):
    """Titulaire du bloc d'adresses d'une IP ou d'un hote (rdap.org + registres)."""

    MANIFEST = "manifest.yaml"

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de sonde reseau : rdap.org redirige sa racine hors scope et chaque
        # requete consomme le jeton de debit (0.2 rps) de la vraie recherche.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        parsed = parse_target(target.value)
        if parsed is None:
            return
        kind, subject = parsed

        resolved: Optional[Finding] = None
        if kind == "host":
            found = self._resolve(subject, ctx)
            if found is None:
                return
            addr, resolved = found
            ctx.check_cancel()
        else:
            addr = subject
        if not _is_public(addr):
            return

        url = RDAP_BOOTSTRAP + quote(str(addr), safe=":")
        try:
            resp = self._rdap_get(url, ctx)
            ctx.check_cancel()
            data = self._decode(resp, url, ctx)
        except ModuleError:
            # Registre injoignable (registre national hors perimetre, blocage,
            # delai) : l'adresse resolue reste un resultat, elle est rendue
            # avant que l'erreur ne remonte au moteur.
            if resolved is not None:
                yield resolved
            raise
        if data is None:
            return

        # Soft-404 : 200 sans objet reseau, ou bloc special de l'IANA.
        if str(data.get("objectClassName", "")).lower() != "ip network":
            return
        name = _clean(data.get("name"))
        handle = _clean(data.get("handle"))
        if not name and not handle:
            return
        if name.upper().startswith(_SPECIAL_NAME_PREFIXES):
            return

        if resolved is not None:
            yield resolved
        yield from self._parse(data, name, handle, resp, ctx)

    # ---------------------------------------------------------------- http

    def _rdap_get(self, url: str, ctx: "Context") -> Any:
        """Requete RDAP ; un saut vers un hote hors perimetre devient Degraded."""
        try:
            return ctx.http_session.get(url, timeout=10.0)
        except (BlockedByTarget, TransientError):
            raise
        except ModuleError as exc:
            m = _SCOPE_HOST_RE.search(str(exc))
            if m:
                raise Degraded(f"rdap_registry_not_in_scope:{m.group(1)}") from exc
            raise

    def _decode(self, resp: Any, url: str, ctx: "Context") -> Optional[dict]:
        """Controles communs aux deux services. None = aucun resultat."""
        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if resp.status_code in (400, 404, 410):
            return None
        if resp.status_code >= 500:
            raise TransientError(
                f"upstream {resp.status_code} sur {resp.url}", retry_after_s=5.0,
            )
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")
        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        return data if isinstance(data, dict) else None

    def _resolve(self, host: str, ctx: "Context") -> Optional[tuple[IPAddress, Finding]]:
        """Premiere adresse publique du nom (A, puis AAAA). None = non resolu."""
        first = True
        for rtype in ("A", "AAAA"):
            if not first:
                ctx.check_cancel()
            first = False
            url = f"{DNS_RESOLVE}?name={quote(host, safe='._-')}&type={rtype}{DNS_NO_ECS}"
            resp = ctx.http_session.get(url, timeout=10.0)
            data = self._decode(resp, url, ctx)
            if data is None:
                return None
            status = data.get("Status")
            if not isinstance(status, int) or isinstance(status, bool):
                raise Degraded("reponse DoH sans champ Status")
            if status == 3:  # NXDOMAIN
                return None
            if status != 0:
                raise Degraded(f"dns rcode {status} sur {url}")
            answers = data.get("Answer")
            if not isinstance(answers, list):
                continue
            for rec in answers:
                if not isinstance(rec, dict) or rec.get("type") != RRTYPE[rtype]:
                    continue
                raw = rec.get("data")
                addr = _as_ip(raw.strip()) if isinstance(raw, str) else None
                if addr is None or not _is_public(addr):
                    continue
                finding = Finding(
                    site=DNS_SITE,
                    url=url,
                    field="ip_address",
                    value=str(addr),
                    confidence=0.95,
                    source="",
                    fetched_at=ctx.now(),
                    raw_evidence=Finding.evidence_hash(resp.content),
                    confidence_breakdown={"doh_200": 0.5, "type_match": 0.45},
                    rgpd_basis=_TECH,
                )
                return addr, finding
        return None

    # ------------------------------------------------------------- parsing

    def _parse(self, data: dict, name: str, handle: str, resp: Any,
               ctx: "Context") -> Iterator[Finding]:
        page_url = str(resp.url)
        site = (urlsplit(page_url).hostname or "rdap.org").lower()
        evidence = Finding.evidence_hash(resp.content)
        now = ctx.now()

        def mk(field: str, value: str, conf: float, rgpd: str = _TECH) -> Finding:
            return Finding(
                site=site,
                url=page_url,
                field=field,
                value=value[:MAX_VALUE_LEN],
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"rdap_200": 0.5, "field_present": round(conf - 0.5, 2)},
                rgpd_basis=rgpd,
            )

        if name:
            yield mk("network_name", name, 0.95)
        if handle:
            yield mk("network_handle", handle, 0.95)
        net_range = _network_range(data)
        if net_range:
            yield mk("network_range", net_range, 0.95)

        entities = _all_entities(data)

        # -- organisation titulaire : jamais une personne physique
        holder = next(
            (e for e in entities
             if "registrant" in _roles(e) and _vcard_kind(e) == "org"),
            None,
        )
        if holder is not None:
            company = _vcard_text(holder, "fn") or _vcard_text(holder, "org")
            if company:
                yield mk("company", company, 0.85, _PUBLIC)

        # -- pays : champ du reseau, sinon adresse de l'organisation titulaire
        country = _clean(data.get("country"))
        if _COUNTRY_RE.match(country):
            yield mk("country", country.upper(), 0.80, _PUBLIC)
        elif holder is not None:
            country = _vcard_country(holder)
            if country:
                yield mk("country", country, 0.60, _PUBLIC)

        # -- evenements
        events = data.get("events")
        if isinstance(events, list):
            wanted = {
                "registration": ("registered_at", 0.95),
                "last changed": ("updated_at", 0.90),
            }
            seen: set[str] = set()
            for ev in events:
                if not isinstance(ev, dict):
                    continue
                action = str(ev.get("eventAction", "")).lower()
                date = _clean(ev.get("eventDate"))
                if action in wanted and action not in seen and date:
                    seen.add(action)
                    field, conf = wanted[action]
                    yield mk(field, date, conf)

        # -- registre Internet regional
        whois = _clean(data.get("port43")).lower()
        if whois:
            yield mk("rir", _RIR_BY_WHOIS.get(whois, whois), 0.90)

        # -- boite de role abuse (jamais un contact personnel)
        for ent in entities:
            mailbox = _abuse_mailbox(ent)
            if mailbox:
                yield mk("abuse_contact", mailbox, 0.85, _PUBLIC)
                break

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("rdap_ip_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
