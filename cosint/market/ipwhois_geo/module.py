"""ipwho.is — geolocalisation et hebergeur d'une adresse IP (module du Market).

Donne le pays, la ville approximative et le fournisseur d'acces ou hebergeur
de l'adresse d'un domaine, via le point d'acces gratuit et sans cle de
ipwho.is (``GET https://ipwho.is/<adresse>``).

* cible = adresse IP litterale (v4 ou v6) : une seule requete, vers ipwho.is ;
* cible = nom d'hote ou URL : resolution par Google Public DNS (A puis AAAA),
  puis une requete ipwho.is sur la premiere adresse publique trouvee.

Regles (SDK) : reseau uniquement via ``ctx.http_session`` (scope ipwho.is et
dns.google), ``ctx.check_cancel()`` entre les requetes, ``ctx.is_blocked``
avant tout parsing, JSON invalide -> Degraded. Une adresse non publique
(privee, reservee, de bouclage, de documentation) n'est jamais envoyee au
service : zero requete, zero finding. La geolocalisation par IP est
indicative : la ville est emise avec une confiance basse et le suffixe
``(approx.)``.
"""
from __future__ import annotations

import ipaddress
import json
import re
from typing import TYPE_CHECKING, Iterator, Optional, Union
from urllib.parse import quote, urlsplit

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

IPAddress = Union[ipaddress.IPv4Address, ipaddress.IPv6Address]

SITE = "ipwho.is"
API = "https://ipwho.is/"
DNS_SITE = "dns.google"
RESOLVE = "https://dns.google/resolve"
# Google Public DNS transmet par defaut une partie de l'adresse du demandeur
# (EDNS Client Subnet) aux serveurs faisant autorite pour le nom demande : ici
# ceux du domaine CHERCHE. Ce parametre documente de l'API JSON le desactive :
# ces serveurs ne voient que les resolveurs de Google. La valeur (reseau « tout
# zero ») est construite, le code ne portant aucune adresse.
DNS_NO_ECS = "&edns_client_subnet=" + str(ipaddress.ip_network((0, 0)))

# Types d'enregistrement DNS (RFC 1035 / 3596) : nom -> code.
RRTYPE = {"A": 1, "AAAA": 28}

MAX_VALUE = 500          # longueur maximale d'une cible acceptee
MAX_TEXT = 120           # longueur maximale d'une valeur textuelle emise
CAP_DOMAINS = 1          # findings `domain` par execution (domaine de l'operateur)
BASIS = "metadonnee technique"

_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
_HOST_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_SPACE_RE = re.compile(r"\s+")
# Dernier label purement numerique ou hexadecimal : aucun domaine de premier
# niveau n'a cette forme, c'est une adresse IP mal ecrite (forme courte, zero
# de tete, entier), jamais un nom a resoudre.
_NUMERIC_LABEL_RE = re.compile(r"^(?:[0-9]+|0x[0-9a-f]*)$")


def _retry_after(raw: object, default: float = 60.0) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return default


def _parse_ip(text: str) -> Optional[IPAddress]:
    """Adresse IP litterale (crochets et zone IPv6 toleres), sinon None."""
    v = (text or "").strip()
    if v.startswith("[") and v.endswith("]"):
        v = v[1:-1]
    v = v.split("%", 1)[0]
    if not v:
        return None
    try:
        ip = ipaddress.ip_address(v)
    except ValueError:
        return None
    mapped = getattr(ip, "ipv4_mapped", None)
    return mapped if mapped is not None else ip


def is_public_ip(ip: IPAddress) -> bool:
    """Vrai seulement pour une adresse routable sur l'Internet public."""
    return bool(ip.is_global) and not (
        ip.is_multicast or ip.is_private or ip.is_loopback or ip.is_link_local
        or ip.is_reserved or ip.is_unspecified
    )


def normalise_host(host: str) -> Optional[str]:
    """Nom d'hote ASCII en minuscules (IDNA), ou None s'il est invalide."""
    h = (host or "").strip().rstrip(".").lower()
    if not h:
        return None
    try:
        h = h.encode("idna").decode("ascii").lower()
    except (UnicodeError, ValueError):
        return None
    if len(h) > 253:
        return None
    if not all(_LABEL_RE.match(label) for label in h.split(".")):
        return None
    return h


def parse_target(value: str) -> tuple[Optional[IPAddress], Optional[str]]:
    """Reduit une cible a ``(ip, None)``, ``(None, hote)`` ou ``(None, None)``.

    Accepte une adresse IP litterale, un nom d'hote ou une URL. Tout le reste
    (vide, trop long, espaces, adresse e-mail, nom invalide) donne
    ``(None, None)`` : le module rend alors zero finding sans rien contacter.
    """
    v = (value or "").strip()
    if not v or len(v) > MAX_VALUE or _SPACE_RE.search(v):
        return None, None
    ip = _parse_ip(v)
    if ip is not None:
        return ip, None
    if "://" not in v and "@" in v:
        return None, None  # adresse e-mail : hors perimetre
    try:
        host = urlsplit(v if "://" in v else "http://" + v).hostname
    except ValueError:
        return None, None
    if not host:
        return None, None
    ip = _parse_ip(host)
    if ip is not None:
        return ip, None
    name = normalise_host(host)
    if name is None:
        return None, None
    # IDNA ramene les chiffres de pleine chasse a des chiffres ASCII : le nom
    # normalise peut alors etre une adresse litterale, traitee comme telle
    # (et donc soumise au controle d'adresse publique).
    ip = _parse_ip(name)
    if ip is not None:
        return ip, None
    if _NUMERIC_LABEL_RE.match(name.rsplit(".", 1)[-1]):
        return None, None  # adresse mal formee : jamais envoyee au resolveur
    return None, name


_COUNTRY_CODE_RE = re.compile(r"^[A-Z]{2}\Z")


def _text(raw: object, limit: int = MAX_TEXT) -> str:
    """Chaine nettoyee (espaces reduits, longueur bornee) ou ''.

    Les caracteres non imprimables (controle, inversion du sens d'ecriture,
    largeur nulle) envoyes par le service sont retires.
    """
    if not isinstance(raw, str):
        return ""
    flat = _SPACE_RE.sub(" ", raw)
    return "".join(ch for ch in flat if ch.isprintable()).strip()[:limit]


def _operator_domain(raw: object) -> Optional[str]:
    """Domaine de l'operateur, seulement s'il a la forme d'un nom public."""
    host = normalise_host(raw) if isinstance(raw, str) else None
    if host is None or "." not in host:
        return None
    if not all(_HOST_LABEL_RE.match(label) for label in host.split(".")):
        return None
    if _parse_ip(host) is not None or host.rsplit(".", 1)[1].isdigit():
        return None
    return host


def _coordinates(lat: object, lon: object) -> Optional[str]:
    pair: list[float] = []
    for n in (lat, lon):
        if isinstance(n, bool) or not isinstance(n, (int, float)):
            return None
        pair.append(float(n))
    if not (-90.0 <= pair[0] <= 90.0 and -180.0 <= pair[1] <= 180.0):
        return None
    return f"{pair[0]:.4f}, {pair[1]:.4f}"


class Module(BaseModule):
    """Connecteur domain : pays, ville approximative et operateur d'une IP."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)
        self._now = ctx.now

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete : le quota gratuit est compte par jour et par adresse
        # cliente ; les erreurs reelles remontent depuis run().
        return ModuleStatus.OK

    def accepts_target(self, target: "Target") -> bool:
        """Refus hors ligne : valeur inexploitable ou adresse non publique."""
        ip, host = parse_target(target.value or "")
        if ip is not None:
            return is_public_ip(ip)
        return host is not None

    # ------------------------------------------------------------ run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        self._now = ctx.now
        ip, host = parse_target(target.value or "")
        resolved: Optional[Finding] = None
        if ip is None:
            if host is None:
                return
            found = self._resolve(host, ctx)
            if found is None:
                return
            ip, resolved = found
            ctx.check_cancel()
        if not is_public_ip(ip):
            return  # adresse non publique : jamais envoyee au service
        record = self._geolocate(ip, ctx)
        if record is None:
            return
        data, url, evidence = record
        if resolved is not None:
            yield resolved
        yield from self._findings(data, url, evidence)
        ctx.check_cancel()

    # ------------------------------------------------------------ dns

    def _resolve(self, host: str, ctx: "Context") -> Optional[tuple[IPAddress, Finding]]:
        """Premiere adresse publique du nom (A puis AAAA), avec son finding."""
        first = True
        for rtype in ("A", "AAAA"):
            if not first:
                ctx.check_cancel()
            first = False
            url = f"{RESOLVE}?name={quote(host, safe='._-')}&type={rtype}{DNS_NO_ECS}"
            result = self._doh(url, ctx)
            if result is None:
                return None  # nom refuse par le resolveur ou inexistant
            answers, evidence = result
            for rec in answers:
                if rec.get("type") != RRTYPE[rtype] or not isinstance(rec.get("data"), str):
                    continue
                ip = _parse_ip(rec["data"])
                if ip is None or not is_public_ip(ip):
                    continue
                finding = self._finding(
                    DNS_SITE, url, "ip_address", str(ip), 0.95, evidence,
                    {"doh_200": 0.5, "type_match": 0.45},
                )
                return ip, finding
        return None

    def _doh(self, url: str, ctx: "Context") -> Optional[tuple[list[dict], str]]:
        resp = ctx.http_session.get(url, timeout=10.0)

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if resp.status_code in (400, 404):
            return None
        if resp.status_code >= 500:
            raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        if not isinstance(data, dict) or not isinstance(data.get("Status"), int):
            raise Degraded("reponse DoH sans champ Status")
        status = data["Status"]
        if status == 3:
            return None  # NXDOMAIN
        if status != 0:
            raise Degraded(f"dns rcode {status} on {url}")
        answers = data.get("Answer") or []
        if not isinstance(answers, list):
            answers = []
        return [a for a in answers if isinstance(a, dict)], Finding.evidence_hash(resp.content)

    # ------------------------------------------------------------ ipwho.is

    def _geolocate(self, ip: IPAddress, ctx: "Context") -> Optional[tuple[dict, str, str]]:
        url = API + quote(str(ip), safe=":.")
        resp = ctx.http_session.get(url, timeout=10.0)

        if resp.status_code == 429:
            # Quota gratuit journalier atteint : reessayer ne sert a rien.
            raise Blocked(BlockedReason.RATE_LIMIT, detail="quota ipwho.is atteint")
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if resp.status_code in (400, 404, 414):
            return None
        if resp.status_code >= 500:
            raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)
        if resp.status_code != 200:
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc
        if not isinstance(data, dict) or not isinstance(data.get("success"), bool):
            raise Degraded("reponse ipwho.is sans champ success")
        if not data["success"]:
            message = _text(data.get("message")).lower()
            if "limit" in message:
                raise Blocked(BlockedReason.RATE_LIMIT, detail="quota ipwho.is atteint")
            return None  # adresse reservee ou refusee par le service
        # Sans adresse dans le chemin, le service decrit l'appelant : une
        # reponse qui ne porte pas sur l'adresse demandee est ecartee.
        answered = _parse_ip(data["ip"]) if isinstance(data.get("ip"), str) else None
        if answered != ip:
            raise Degraded("reponse ipwho.is pour une autre adresse")
        return data, url, Finding.evidence_hash(resp.content)

    # ------------------------------------------------------------ parsers

    def _finding(self, site: str, url: str, field: str, value: str, conf: float,
                 evidence: str, breakdown: dict[str, float]) -> Finding:
        return Finding(
            site=site,
            url=url,
            field=field,
            value=value,
            confidence=conf,
            source="",
            fetched_at=self._now(),
            raw_evidence=evidence,
            confidence_breakdown=breakdown,
            rgpd_basis=BASIS,
        )

    def _findings(self, data: dict, url: str, ev: str) -> Iterator[Finding]:
        # Pays : le code ISO a deux lettres, meme forme que rdap_ip et
        # rdap_domain (un seul noeud « pays » sur le tableau pour un meme pays,
        # dedoublonnage par titre). Le nom en clair devient un champ detail.
        # Sans code exploitable, le nom reste le pays, comme avant.
        country = _text(data.get("country"))
        raw_code = data.get("country_code")
        code = raw_code if isinstance(raw_code, str) and _COUNTRY_CODE_RE.match(raw_code) else ""
        if code:
            yield self._finding(SITE, url, "country", code, 0.8, ev,
                                {"api_200": 0.5, "geo_country": 0.3})
            if country:
                yield self._finding(SITE, url, "country_name", country, 0.8, ev,
                                    {"api_200": 0.5, "geo_country": 0.3})
        elif country:
            yield self._finding(SITE, url, "country", country, 0.8, ev,
                                {"api_200": 0.5, "geo_country": 0.3})

        city = _text(data.get("city"))
        region = _text(data.get("region"))
        place = ", ".join(p for p in (city, region if region != city else "") if p)
        if place:
            # Geolocalisation indicative : confiance basse, libelle explicite.
            # Champ detail (`approx_location`) et non `location` : une ville
            # approximative n'a pas a devenir une entite « lieu » du tableau.
            yield self._finding(SITE, url, "approx_location", f"{place} (approx.)", 0.5, ev,
                                {"api_200": 0.3, "geo_city": 0.2})

        conn = data.get("connection")
        if not isinstance(conn, dict):
            conn = {}
        org = _text(conn.get("org"))
        isp = _text(conn.get("isp"))
        holder = org or isp
        if holder:
            yield self._finding(SITE, url, "company", holder, 0.8, ev,
                                {"api_200": 0.5, "network_holder": 0.3})
        if org and isp and isp.lower() != org.lower():
            yield self._finding(SITE, url, "isp", isp, 0.8, ev,
                                {"api_200": 0.5, "network_holder": 0.3})

        asn = conn.get("asn")
        if isinstance(asn, int) and not isinstance(asn, bool) and asn > 0:
            yield self._finding(SITE, url, "asn", f"AS{asn}", 0.9, ev,
                                {"api_200": 0.5, "routing_data": 0.4})

        domain = _operator_domain(conn.get("domain"))
        for name in ([domain] if domain is not None else [])[:CAP_DOMAINS]:
            yield self._finding(SITE, url, "domain", name, 0.7, ev,
                                {"api_200": 0.5, "operator_domain": 0.2})

        coords = _coordinates(data.get("latitude"), data.get("longitude"))
        if coords is not None:
            yield self._finding(SITE, url, "coordinates", f"{coords} (approx.)", 0.5, ev,
                                {"api_200": 0.3, "geo_city": 0.2})

        tz = data.get("timezone")
        zone = _text(tz.get("id")) if isinstance(tz, dict) else ""
        if zone:
            yield self._finding(SITE, url, "timezone", zone, 0.7, ev,
                                {"api_200": 0.5, "geo_country": 0.2})

    # ------------------------------------------------------------ hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("ipwhois_geo_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
