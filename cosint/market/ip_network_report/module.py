"""Rapport reseau d'une adresse IP — « qui exploite cette adresse » (Market, kind `domain`).

La cible est une adresse IP litterale (IPv4 ou IPv6) ou un nom d'hote (un
domaine, une URL ou une adresse e-mail sont reduits a leur hote).

Etapes, dans l'ordre
--------------------
1. Nom d'hote : resolution par Google Public DNS (type A, puis AAAA). Seule la
   premiere adresse publique est gardee. Une adresse litterale saute l'etape.
2. HORS LIGNE : recherche de l'adresse dans les plages officielles livrees avec
   le module (`data/ranges/*.csv`, decrites par `data/ranges/catalog.json`).
   Resultat `cloud_service`, rendu avant toute requete de l'etape 3.
3. Origine BGP : deux requetes TXT a Google Public DNS sur la zone publique de
   Team Cymru (prefixe annonce + numero d'AS, puis nom de l'AS). Si cette
   source ne repond pas (erreur, quota, blocage), UNE requete de secours a
   RIPEstat (`prefix-overview`).
4. IPv4 seulement : telechargement de la liste des relais de sortie Tor. La
   comparaison est locale : le projet Tor ne recoit jamais l'adresse cherchee.

Regles
------
- Reseau UNIQUEMENT via ctx.http_session, GET seulement, 5 requetes au plus
  (3 pour une adresse IPv4 litterale, 2 pour une IPv6).
- Une adresse non publique (privee, locale, reservee, documentation) ne
  declenche aucune requete : zero finding.
- Une source qui repond 429, un blocage, un refus robots.txt ou un corps
  illisible est IGNOREE ; elle ne termine jamais la recherche a elle seule.
  BlockedByTarget n'est leve que si toutes les sources en ligne interrogees
  sont bloquees ; les resultats deja rendus restent acquis.
- 429 est teste AVANT ctx.is_blocked.
- Chaque finding est rendu des qu'il existe.
- Aucun finding `ip_address` ni `domain` : ils sont deja donnes par rdap_ip
  et ipwhois_geo, et par dns_records sur une fiche domaine (rien sur une
  fiche IP : le nom inverse n'y est demande par aucun module, voir README).
  L'adresse analysee d'un nom d'hote est rendue comme simple detail
  (`analysed_address`).
- Aucune donnee de personne n'est recherchee ; le contact d'abus n'est pas
  demande. Le nom d'un reseau est celui que son titulaire a publie.
- Requetes DNS sans « EDNS Client Subnet » (DNS_NO_ECS) : ni Team Cymru ni les
  serveurs du domaine cherche ne recoivent une partie de l'adresse du poste.
- Un nom sans point ou a suffixe interne (.lan, .local, .onion...) n'est
  envoye a personne.
- Ligne de synthese (`lookup_summary`) seulement quand une source en ligne a
  ete ignoree, jamais pour la cible de sonde.
"""
from __future__ import annotations

import functools
import ipaddress
import json
import re
import time
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Iterator, NamedTuple, Optional, Union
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

SLUG = "ip_network_report"
PROBE_SENTINEL = "cosint_probe"

DNS_SITE = "dns.google"
DNS_RESOLVE = "https://dns.google/resolve"
# Google Public DNS transmet par defaut une partie de l'adresse du demandeur
# (EDNS Client Subnet) aux serveurs faisant autorite : ceux de Team Cymru, mais
# aussi ceux du domaine CHERCHE. Ce parametre documente de l'API JSON le
# desactive : ces serveurs ne voient que les resolveurs de Google. La valeur
# (reseau « tout zero ») est construite, le code ne portant aucune adresse.
DNS_NO_ECS = "&edns_client_subnet=" + str(ipaddress.ip_network((0, 0)))
CYMRU_ORIGIN_V4 = "origin.asn.cymru.com"
CYMRU_ORIGIN_V6 = "origin6.asn.cymru.com"
CYMRU_AS_ZONE = "asn.cymru.com"
RIPESTAT_SITE = "stat.ripe.net"
RIPESTAT_OVERVIEW = "https://stat.ripe.net/data/prefix-overview/data.json"
TOR_SITE = "check.torproject.org"
TOR_EXIT_LIST = "https://check.torproject.org/torbulkexitlist"

RANGES_DIR = Path(__file__).resolve().parent / "data" / "ranges"
CATALOG_NAME = "catalog.json"
CSV_HEADER = "cidr,provider,service"

REQUEST_TIMEOUT_S = 8.0
MIN_TIMEOUT_S = 2.0
# Budget du module : 30 s (manifeste). Plus aucune requete n'est lancee apres
# 22 s, et le delai de la derniere est raccourci pour finir avant 27 s.
SOFT_DEADLINE_S = 22.0
HARD_BUDGET_S = 27.0
DEFAULT_RETRY_AFTER_S = 30.0

MAX_VALUE_LEN = 200
MAX_HOST_LEN = 253
MAX_NAME_LEN = 120
MAX_ORIGIN_ASNS = 4
MAX_RANGE_FINDINGS = 4
MAX_RANGE_FILE_BYTES = 524_288
MAX_RANGE_ROWS = 200_000
TOR_MAX_BYTES = 524_288
TOR_MIN_ENTRIES = 20

CONF_REGISTRY = 0.9
CONF_RANGE = 0.8
CONF_SUMMARY = 0.5

RRTYPE = {"A": 1, "AAAA": 28, "TXT": 16}

_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
_FILE_RE = re.compile(r"^[a-z0-9_]{1,40}\.csv\Z")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")
_ASN_RE = re.compile(r"^\d{1,10}\Z")
_SPACES_RE = re.compile(r"\s+")

# Suffixes qui ne designent jamais un nom du DNS public (reseau interne, usage
# special, service Tor) : un tel nom n'est envoye a aucun resolveur.
_PRIVATE_SUFFIXES = frozenset({
    "local", "localhost", "localdomain", "internal", "intranet", "lan", "home",
    "corp", "private", "test", "invalid", "onion",
})

_TECH = "metadonnee technique"

# Etats d'une source en ligne.
OK = "ok"            # reponse exploitable
EMPTY = "empty"      # reponse nette : rien (adresse non annoncee)
QUOTA = "quota"
BLOCKED = "blocked"
ROBOTS = "robots"
ERROR = "error"
TIME = "time"        # non lancee : budget de temps atteint
_ANSWERED = frozenset({OK, EMPTY})
_SKIP_LABELS = {
    QUOTA: "quota",
    BLOCKED: "bloquée",
    ROBOTS: "robots.txt",
    ERROR: "erreur",
    TIME: "temps",
}

IPAddress = Union[ipaddress.IPv4Address, ipaddress.IPv6Address]
IPNetwork = Union[ipaddress.IPv4Network, ipaddress.IPv6Network]


# ------------------------------------------------------------ normalisation

def _as_ip(text: str) -> Optional[IPAddress]:
    try:
        addr = ipaddress.ip_address(text)
    except ValueError:
        return None
    if getattr(addr, "scope_id", None):
        # Identifiant de zone (suffixe apres « % ») : texte libre, jamais
        # routable. Refuse pour ne rien glisser dans une URL ni un finding.
        return None
    mapped = getattr(addr, "ipv4_mapped", None)
    return mapped if mapped is not None else addr


def parse_target(value: str) -> Optional[tuple[str, Any]]:
    """Classe la cible : ("ip", adresse) ou ("host", nom ASCII), sinon None.

    Accepte une adresse nue, entre crochets, avec port ou dans une URL ; un
    nom d'hote, une URL ou une adresse e-mail (reduite a son domaine). Un nom
    dont le dernier label est numerique (adresse mal formee) est refuse, comme
    un nom sans point ou a suffixe interne (.lan, .local, .onion...).
    """
    v = (value or "").strip()
    if not v or len(v) > 2048:
        return None
    addr = _as_ip(v)
    if addr is not None:
        return ("ip", addr)
    if "://" not in v:
        if "@" in v:
            v = v.rsplit("@", 1)[1]
        if v.count(":") >= 2 and not v.startswith("["):
            # Adresse IPv6 nue mal formee ou avec identifiant de zone : sans ce
            # refus, son premier groupe serait pris pour un nom d'hote.
            return None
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
    if host != PROBE_SENTINEL and (len(labels) < 2 or labels[-1] in _PRIVATE_SUFFIXES):
        # Nom de machine interne (« nas », « srv.lan ») ou service .onion : le
        # DNS public n'en sait rien, et l'envoyer a un tiers le divulguerait.
        return None
    return ("host", host)


def _is_public(addr: IPAddress) -> bool:
    """Adresse routable sur Internet (ni privee, ni locale, ni reservee)."""
    return bool(addr.is_global) and not addr.is_multicast


def _clean(value: object, limit: int = MAX_VALUE_LEN) -> str:
    if not isinstance(value, str):
        return ""
    return _SPACES_RE.sub(" ", value).strip()[:limit]


def _network(text: object) -> Optional[IPNetwork]:
    if not isinstance(text, str):
        return None
    try:
        return ipaddress.ip_network(text.strip(), strict=False)
    except ValueError:
        return None


def origin_query_name(addr: IPAddress) -> str:
    """Nom DNS de la zone d'origine Team Cymru pour cette adresse."""
    if addr.version == 4:
        return ".".join(reversed(str(addr).split("."))) + "." + CYMRU_ORIGIN_V4
    nibbles = addr.exploded.replace(":", "")
    return ".".join(reversed(nibbles)) + "." + CYMRU_ORIGIN_V6


# --------------------------------------------------------- plages livrees

class RangeMatch(NamedTuple):
    provider: str
    service: str
    cidr: str
    retrieved: str
    url: str
    evidence: str


class _Provider(NamedTuple):
    provider: str
    retrieved: str
    url: str
    nets: tuple[tuple[IPNetwork, str, str], ...]  # (reseau, service, empreinte)


@functools.lru_cache(maxsize=4)
def load_ranges(root: Path = RANGES_DIR) -> tuple[_Provider, ...]:
    """Plages livrees, lues une fois. Tolerant : un catalogue ou un fichier
    absent, trop gros ou mal forme est ignore (le module reste utilisable)."""
    try:
        catalog = json.loads((root / CATALOG_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ()
    entries = catalog.get("providers") if isinstance(catalog, dict) else None
    if not isinstance(entries, list):
        return ()
    out: list[_Provider] = []
    budget = MAX_RANGE_ROWS
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        provider = _clean(entry.get("provider"), 60)
        retrieved = _clean(entry.get("retrieved"), 10)
        if not provider or not _DATE_RE.match(retrieved):
            continue
        url = ""
        sources = entry.get("sources")
        if isinstance(sources, list):
            for src in sources:
                candidate = src.get("url") if isinstance(src, dict) else None
                if isinstance(candidate, str) and candidate.startswith("https://"):
                    url = candidate[:MAX_VALUE_LEN]
                    break
        nets: list[tuple[IPNetwork, str, str]] = []
        files = entry.get("files")
        for item in files if isinstance(files, list) else []:
            name = item.get("name") if isinstance(item, dict) else None
            if not isinstance(name, str) or not _FILE_RE.match(name):
                continue
            try:
                data = (root / name).read_bytes()
            except OSError:
                continue
            if len(data) > MAX_RANGE_FILE_BYTES:
                continue
            try:
                lines = data.decode("utf-8").splitlines()
            except UnicodeDecodeError:
                continue
            if not lines or lines[0] != CSV_HEADER:
                continue
            evidence = Finding.evidence_hash(data)
            for line in lines[1:]:
                if budget <= 0:
                    break
                parts = line.split(",")
                if len(parts) != 3 or parts[1] != provider:
                    continue
                net = _network(parts[0])
                if net is None:
                    continue
                budget -= 1
                nets.append((net, _clean(parts[2], 80), evidence))
        if nets:
            out.append(_Provider(provider, retrieved, url, tuple(nets)))
    return tuple(out)


def match_ranges(addr: IPAddress, providers: tuple[_Provider, ...]) -> list[RangeMatch]:
    """Plage la plus precise de chaque operateur qui contient l'adresse."""
    found: list[RangeMatch] = []
    for prov in providers:
        best: Optional[tuple[IPNetwork, str, str]] = None
        for net, service, evidence in prov.nets:
            if net.version != addr.version or addr not in net:
                continue
            if (best is None or net.prefixlen > best[0].prefixlen
                    or (net.prefixlen == best[0].prefixlen and service and not best[1])):
                best = (net, service, evidence)
        if best is not None:
            found.append(RangeMatch(prov.provider, best[1], str(best[0]),
                                    prov.retrieved, prov.url, best[2]))
        if len(found) >= MAX_RANGE_FINDINGS:
            break
    return found


# ------------------------------------------------- lecture des reponses

def _doh(resp: Any) -> Optional[dict]:
    """Corps JSON d'une reponse de dns.google (objet avec Status entier)."""
    try:
        data = json.loads(resp.text)
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    status = data.get("Status")
    if not isinstance(status, int) or isinstance(status, bool):
        return None
    return data


def _txt_records(data: dict) -> list[list[str]]:
    """Enregistrements TXT d'une reponse DoH, decoupes sur « | »."""
    answers = data.get("Answer")
    out: list[list[str]] = []
    if not isinstance(answers, list):
        return out
    for rec in answers[:16]:
        if not isinstance(rec, dict) or rec.get("type") != RRTYPE["TXT"]:
            continue
        raw = rec.get("data")
        if not isinstance(raw, str) or len(raw) > 512:
            continue
        out.append([part.strip() for part in raw.replace('"', "").split("|")])
    return out


def parse_origin(data: dict, addr: IPAddress) -> Optional[tuple[str, list[str]]]:
    """(prefixe annonce, numeros d'AS) : l'enregistrement le plus precis dont
    le prefixe contient bien l'adresse. None si aucun n'est exploitable."""
    best: Optional[tuple[IPNetwork, list[str]]] = None
    for fields in _txt_records(data):
        if len(fields) < 2:
            continue
        asns = [a for a in fields[0].split() if _ASN_RE.match(a)][:MAX_ORIGIN_ASNS]
        net = _network(fields[1])
        if not asns or net is None or net.version != addr.version or addr not in net:
            continue
        if best is None or net.prefixlen > best[0].prefixlen:
            best = (net, asns)
        elif net.prefixlen == best[0].prefixlen:
            for asn in asns:  # meme prefixe annonce par plusieurs AS
                if asn not in best[1] and len(best[1]) < MAX_ORIGIN_ASNS:
                    best[1].append(asn)
    if best is None:
        return None
    return str(best[0]), best[1]


def parse_as_name(data: dict, asn: str) -> str:
    """Nom de l'AS : dernier champ de l'enregistrement qui commence par ce numero."""
    for fields in _txt_records(data):
        # « AS | pays | registre | date | nom » ; un enregistrement d'origine
        # (2e champ = prefixe) commence par le meme numero : il est ecarte.
        if len(fields) >= 5 and fields[0] == asn and "/" not in fields[1]:
            return _clean(fields[-1], MAX_NAME_LEN)
    return ""


def parse_tor_list(content: bytes, truncated: bool) -> Optional[frozenset[str]]:
    """Adresses IPv4 de la liste. None = corps illisible (pas une liste)."""
    try:
        lines = content.decode("ascii").splitlines()
    except UnicodeDecodeError:
        return None
    if truncated and lines:
        lines = lines[:-1]  # derniere ligne peut-etre coupee
    exits: set[str] = set()
    other = 0
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            exits.add(str(ipaddress.IPv4Address(line)))
        except ValueError:
            other += 1  # ligne d'un autre format (toleree si elle reste rare)
    if len(exits) < TOR_MIN_ENTRIES or other * 10 > len(exits):
        return None
    return frozenset(exits)


def _retry_after(raw: object) -> float:
    try:
        delay = float(str(raw))
    except (TypeError, ValueError):
        return DEFAULT_RETRY_AFTER_S
    if not 0.0 <= delay <= 3600.0:
        return DEFAULT_RETRY_AFTER_S
    return delay


# ------------------------------------------------------------------ module

class Module(BaseModule):
    """Operateur reseau, prefixe annonce, service d'hebergement et sortie Tor."""

    MANIFEST = "manifest.yaml"

    # Horloge monotone et dossier des plages, remplacables dans les tests.
    clock = staticmethod(time.monotonic)
    ranges_dir = RANGES_DIR

    def accepts_target(self, target: "Target") -> bool:
        return parse_target(target.value) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de sonde reseau : chaque requete consommerait le jeton de debit
        # de la vraie recherche.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        parsed = parse_target(target.value)
        if parsed is None:
            return
        kind, subject = parsed
        self._started = self.clock()
        self._first_block: Optional[BlockedReason] = None
        sentinel = (target.value or "").strip().lower() == PROBE_SENTINEL

        if kind == "host":
            found = self._resolve(subject, ctx)
            if found is None:
                return
            addr, resolved = found
        else:
            addr, resolved = subject, None
        if not _is_public(addr):
            return
        if resolved is not None:
            yield resolved

        # -- hors ligne : plages officielles livrees avec le module
        for match in match_ranges(addr, load_ranges(self.ranges_dir)):
            yield self._range_finding(match, ctx)

        # -- origine BGP : Team Cymru (par dns.google), RIPEstat en secours
        states: dict[str, str] = {}
        routing: list[Finding] = []
        state = self._cymru(addr, ctx, routing)
        if state not in _ANSWERED:
            fallback = self._ripestat(addr, ctx, routing)
            if fallback in _ANSWERED or state == TIME:
                state = fallback
        states["origine BGP"] = state
        yield from routing

        # -- sortie Tor : la liste publiee ne contient que des adresses IPv4
        if addr.version == 4:
            tor: list[Finding] = []
            states["liste Tor"] = self._tor(addr, ctx, tor)
            yield from tor

        failed = {name: st for name, st in states.items() if st not in _ANSWERED}
        if not failed:
            return
        if len(failed) == len(states):
            if all(st in (BLOCKED, ROBOTS) for st in failed.values()):
                raise Blocked(self._first_block or BlockedReason.ROBOTS_DISALLOW,
                              detail="toutes les sources en ligne sont bloquees")
            detail = ", ".join(f"{name}: {st}" for name, st in failed.items())
            raise TransientError(f"aucune source en ligne n'a repondu ({detail})",
                                 retry_after_s=DEFAULT_RETRY_AFTER_S)
        if not sentinel:
            yield self._summary(states, ctx)

    # ---------------------------------------------------------------- http

    def _timeout(self) -> Optional[float]:
        """Delai de la prochaine requete, None si le budget est atteint."""
        elapsed = self.clock() - self._started
        if elapsed >= SOFT_DEADLINE_S:
            return None
        return max(MIN_TIMEOUT_S, min(REQUEST_TIMEOUT_S, HARD_BUDGET_S - elapsed))

    def _get(self, url: str, ctx: "Context",
             max_bytes: Optional[int] = None) -> tuple[str, Any]:
        """(etat, reponse). Ne leve que sur annulation : une source en echec
        est ignoree par l'appelant, jamais fatale."""
        ctx.check_cancel()
        timeout = self._timeout()
        if timeout is None:
            return TIME, None
        try:
            if max_bytes is None:
                resp = ctx.http_session.get(url, timeout=timeout)
            else:
                resp = ctx.http_session.get(url, timeout=timeout, max_bytes=max_bytes)
        except ModuleCancelled:
            raise
        except BlockedByTarget as exc:
            if exc.reason is BlockedReason.ROBOTS_DISALLOW:
                return ROBOTS, None
            self._note_block(exc.reason)
            return BLOCKED, None
        except ModuleError:
            # Erreur reseau, delai, corps trop gros, saut hors perimetre.
            return ERROR, None
        if resp.status_code == 429:
            return QUOTA, None
        reason = ctx.is_blocked(resp)
        if reason is not None:
            self._note_block(reason)
            return BLOCKED, None
        return OK, resp

    def _note_block(self, reason: BlockedReason) -> None:
        if self._first_block is None:
            self._first_block = reason

    def _resolve(self, host: str, ctx: "Context") -> Optional[tuple[IPAddress, Finding]]:
        """Premiere adresse publique du nom (A, puis AAAA). None = non resolu.
        Sans adresse rien d'autre n'est possible : ici un blocage ou une
        erreur termine la recherche."""
        for rtype in ("A", "AAAA"):
            ctx.check_cancel()
            timeout = self._timeout()
            if timeout is None:
                raise TransientError("budget de temps atteint pendant la resolution")
            url = f"{DNS_RESOLVE}?name={quote(host, safe='._-')}&type={rtype}{DNS_NO_ECS}"
            resp = ctx.http_session.get(url, timeout=timeout)
            if resp.status_code == 429:
                raise TransientError(
                    "rate_limit", retry_after_s=_retry_after(resp.headers.get("Retry-After")))
            reason = ctx.is_blocked(resp)
            if reason is not None:
                raise Blocked(reason, detail=url)
            if resp.status_code in (400, 404, 410):
                return None
            if resp.status_code != 200:
                raise TransientError(f"status inattendu {resp.status_code} sur {DNS_SITE}",
                                     retry_after_s=5.0)
            data = _doh(resp)
            if data is None:
                raise Degraded("reponse DoH illisible")
            if data["Status"] == 3:  # NXDOMAIN
                return None
            if data["Status"] != 0:
                raise Degraded(f"dns rcode {data['Status']}")
            answers = data.get("Answer")
            for rec in answers if isinstance(answers, list) else []:
                if not isinstance(rec, dict) or rec.get("type") != RRTYPE[rtype]:
                    continue
                raw = rec.get("data")
                addr = _as_ip(raw.strip()) if isinstance(raw, str) else None
                if addr is None or not _is_public(addr):
                    continue
                finding = self._finding(
                    ctx, DNS_SITE, url, "analysed_address", str(addr), CONF_REGISTRY,
                    {"doh_200": 0.5, "type_match": 0.4}, resp.content)
                return addr, finding
        return None

    # ------------------------------------------------------------- sources

    def _cymru(self, addr: IPAddress, ctx: "Context", out: list[Finding]) -> str:
        url = f"{DNS_RESOLVE}?name={origin_query_name(addr)}&type=TXT{DNS_NO_ECS}"
        state, resp = self._get(url, ctx)
        if state != OK:
            return state
        if resp.status_code != 200:
            return ERROR
        data = _doh(resp)
        if data is None:
            return ERROR
        if data["Status"] == 3:
            return EMPTY  # aucune annonce connue pour cette adresse
        if data["Status"] != 0:
            return ERROR
        origin = parse_origin(data, addr)
        if origin is None:
            return EMPTY if not _txt_records(data) else ERROR
        prefix, asns = origin
        out.append(self._finding(
            ctx, DNS_SITE, url, "announced_prefix", prefix, CONF_REGISTRY,
            {"reponse_registre": 0.6, "prefixe_contient_adresse": 0.3}, resp.content))

        # Nom du premier AS d'origine : une seule requete de plus.
        name, name_url, evidence = "", url, resp.content
        as_url = f"{DNS_RESOLVE}?name=AS{asns[0]}.{CYMRU_AS_ZONE}&type=TXT{DNS_NO_ECS}"
        as_state, as_resp = self._get(as_url, ctx)
        if as_state == OK and as_resp.status_code == 200:
            as_data = _doh(as_resp)
            if as_data is not None and as_data["Status"] == 0:
                name = parse_as_name(as_data, asns[0])
                if name:
                    name_url, evidence = as_url, as_resp.content
        out.append(self._finding(
            ctx, DNS_SITE, name_url, "network_operator", _operator(asns, name),
            CONF_REGISTRY, {"reponse_registre": 0.6, "origine_du_prefixe": 0.3}, evidence))
        return OK

    def _ripestat(self, addr: IPAddress, ctx: "Context", out: list[Finding]) -> str:
        url = f"{RIPESTAT_OVERVIEW}?resource={quote(str(addr), safe=':.')}&sourceapp=cosint"
        state, resp = self._get(url, ctx)
        if state != OK:
            return state
        if resp.status_code != 200:
            return ERROR
        try:
            body = json.loads(resp.text)
        except (ValueError, UnicodeDecodeError):
            return ERROR
        data = body.get("data") if isinstance(body, dict) else None
        if not isinstance(data, dict) or not isinstance(data.get("announced"), bool):
            return ERROR
        if not data["announced"]:
            return EMPTY
        net = _network(data.get("resource"))
        if net is None or net.version != addr.version or addr not in net:
            return ERROR
        asns: list[str] = []
        name = ""
        items = data.get("asns")
        for item in items if isinstance(items, list) else []:
            number = item.get("asn") if isinstance(item, dict) else None
            if (isinstance(number, int) and not isinstance(number, bool)
                    and 0 < number < 2 ** 32 and len(asns) < MAX_ORIGIN_ASNS):
                if not asns:
                    name = _clean(item.get("holder"), MAX_NAME_LEN)
                asns.append(str(number))
        if not asns:
            return ERROR
        breakdown = {"reponse_registre": 0.6, "prefixe_contient_adresse": 0.3}
        out.append(self._finding(ctx, RIPESTAT_SITE, url, "announced_prefix", str(net),
                                 CONF_REGISTRY, breakdown, resp.content))
        out.append(self._finding(
            ctx, RIPESTAT_SITE, url, "network_operator", _operator(asns, name),
            CONF_REGISTRY, {"reponse_registre": 0.6, "origine_du_prefixe": 0.3},
            resp.content))
        return OK

    def _tor(self, addr: IPAddress, ctx: "Context", out: list[Finding]) -> str:
        state, resp = self._get(TOR_EXIT_LIST, ctx, max_bytes=TOR_MAX_BYTES)
        if state != OK:
            return state
        if resp.status_code != 200:
            return ERROR
        content = resp.content
        exits = parse_tor_list(content, truncated=len(content) >= TOR_MAX_BYTES)
        if exits is None:
            return ERROR
        if str(addr) in exits:
            day = self._list_date(resp, ctx)
            out.append(self._finding(
                ctx, TOR_SITE, TOR_EXIT_LIST, "tor_exit", f"oui · liste du {day}",
                CONF_REGISTRY, {"liste_officielle": 0.6, "adresse_presente": 0.3}, content))
        return OK

    @staticmethod
    def _list_date(resp: Any, ctx: "Context") -> str:
        """Date de la liste : en-tete Last-Modified, sinon date du telechargement."""
        raw = resp.headers.get("Last-Modified")
        if isinstance(raw, str) and raw:
            try:
                return parsedate_to_datetime(raw).date().isoformat()
            except (TypeError, ValueError, IndexError):
                pass
        return ctx.now().date().isoformat()

    # ------------------------------------------------------------ findings

    @staticmethod
    def _finding(ctx: "Context", site: str, url: str, field: str, value: str,
                 confidence: float, breakdown: dict[str, float],
                 evidence: bytes) -> Finding:
        return Finding(
            site=site,
            url=url,
            field=field,
            value=value[:MAX_VALUE_LEN],
            confidence=confidence,
            source="",
            fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(evidence),
            confidence_breakdown=breakdown,
            rgpd_basis=_TECH,
        )

    @staticmethod
    def _range_finding(match: RangeMatch, ctx: "Context") -> Finding:
        label = match.provider
        if match.service:
            label += f" — {match.service}"
        value = f"{label} · {match.cidr} · relevé du {match.retrieved}"
        return Finding(
            site=match.provider,
            url=match.url,
            field="cloud_service",
            value=value[:MAX_VALUE_LEN],
            confidence=CONF_RANGE,
            source="",
            fetched_at=ctx.now(),
            raw_evidence=match.evidence,
            confidence_breakdown={"plage_officielle": 0.6, "adresse_dans_plage": 0.2},
            rgpd_basis=_TECH,
        )

    @staticmethod
    def _summary(states: dict[str, str], ctx: "Context") -> Finding:
        now = ctx.now()
        answered = sum(1 for st in states.values() if st in _ANSWERED)
        skipped = [f"{name} ({_SKIP_LABELS.get(st, st)})"
                   for name, st in states.items() if st not in _ANSWERED]
        plural = "s" if len(states) > 1 else ""
        value = (f"{now.strftime('%Y-%m-%d %H:%M')} UTC — {len(states)} source{plural} "
                 f"en ligne interrogée{plural} · {answered} réponse"
                 f"{'s' if answered > 1 else ''} · ignorée"
                 f"{'s' if len(skipped) > 1 else ''} : {', '.join(skipped)}")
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
        ctx.logger.warning("ip_network_report_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)


def _operator(asns: list[str], name: str) -> str:
    """« AS64500 — NOM » ; les autres AS d'origine du meme prefixe a la suite."""
    value = f"AS{asns[0]}"
    if name:
        value += f" — {name}"
    if len(asns) > 1:
        value += " · autres origines : " + ", ".join(f"AS{a}" for a in asns[1:])
    return value
