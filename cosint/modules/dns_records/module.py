"""DNS Records (Google Public DNS JSON) — module par defaut COSINT 2.0.

Lit les enregistrements DNS publics d'un domaine via l'API JSON documentee
de Google Public DNS (``https://dns.google/resolve``), sans cle :

* domaine : la base, A, AAAA, MX, NS, TXT puis ``_dmarc.<d>`` TXT (6
  requetes) ; puis, si la base n'a pas conclu que le domaine n'existe pas,
  les enregistrements en plus : CAA, SOA, DS, HTTPS, les politiques TXT de
  ``_mta-sts.<d>``, ``_smtp._tls.<d>`` et ``default._bimi.<d>``, enfin le nom
  inverse (PTR) de deux adresses publiques au plus, prises des reponses A de
  la base (13 a 15 requetes en tout) ;
* e-mail  : seul le domaine est interroge -- MX, TXT, ``_dmarc`` (3 requetes),
  jamais les enregistrements en plus ;
* valeur e-mail dans une fiche domaine (``x@d``, ``mailto:x@d``) : la base
  seule (6 requetes), comme en 1.0.0, jamais les enregistrements en plus ;
* adresse IP litterale : aucune requete.

Regles (SDK) : reseau uniquement via ``ctx.http_session`` (scope dns.google),
``ctx.check_cancel()`` entre chaque requete, 429 -> TransientError
("rate_limit") tout de suite et sans nouvel essai, ``ctx.is_blocked`` avant
tout parsing ; dans la base, JSON invalide / SERVFAIL -> Degraded. Une
requete en plus qui echoue n'arrete pas la lecture : l'echec est note, la
suite est lue, puis Degraded est leve a la fin (le moteur garde les
resultats deja rendus). Sur une cible domaine, un echec de ``_dmarc``
(rcode compris) est note comme celui d'une requete en plus : la lecture
continue, Degraded a la fin. Exception : un code d'erreur DNS (SERVFAIL...)
sur une politique TXT ou un nom inverse est seulement journalise (zone mal
deleguee, courant), comme dans l'ex-module « DNS avance ».

Aucune boite aux lettres n'est contactee. Les resultats en plus n'en portent
aucune : contact du SOA, ``iodef`` des CAA et partie locale des ``rua`` de
TLS-RPT sont ecartes, toute autre est masquee. Les adresses de rapport DMARC
de la base restent rendues, comme en 1.0.0.
"""
from __future__ import annotations

import ipaddress
import json
import re
from typing import TYPE_CHECKING, Generator, Iterator, Optional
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


SITE = "dns.google"
RESOLVE = "https://dns.google/resolve"
# Google Public DNS transmet par defaut une partie de l'adresse du demandeur
# (EDNS Client Subnet) aux serveurs faisant autorite pour le nom demande : ici
# ceux du domaine CHERCHE. Ce parametre documente de l'API JSON le desactive :
# ces serveurs ne voient que les resolveurs de Google. La valeur (reseau « tout
# zero ») est construite, le code ne portant aucune adresse.
DNS_NO_ECS = "&edns_client_subnet=" + str(ipaddress.ip_network((0, 0)))
CAP_PER_TYPE = 20

# Plafonds des enregistrements en plus (le moteur ne plafonne pas `domain`).
CAP_PTR_ADDRESSES = 2   # adresses du domaine dont on demande le nom inverse
CAP_PTR_NAMES = 3       # findings `domain` par execution
CAP_CAA_VALUES = 6      # autorites listees par etiquette CAA
MAX_NAME_LENGTH = 253
MAX_TARGET_LENGTH = 2048

# Codes de type DNS (RFC 1035, 3596, 4034, 8659, 9460).
RRTYPE = {
    "A": 1, "NS": 2, "CNAME": 5, "SOA": 6, "PTR": 12, "MX": 15, "TXT": 16,
    "AAAA": 28, "DS": 43, "HTTPS": 65, "CAA": 257,
}

# \Z et non $ : $ accepterait un saut de ligne final dans une etiquette.
_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\Z")
_EMAIL_RE = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\Z")
_QUOTED_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')
_MAILTO_RE = re.compile(r"mailto:([^,;\s]+)", re.IGNORECASE)
_SPF_MECH_RE = re.compile(r"(?:^|\s)[+~?-]?(?:include:|redirect=)([^\s]+)", re.IGNORECASE)

# Etiquettes CAA qui decrivent une politique d'emission. `iodef` est un
# contact (souvent une boite aux lettres) : il n'est jamais emis.
_CAA_POLICY_TAGS = ("issue", "issuewild", "issuemail", "issuevmc")
_CAA_RE = re.compile(r"^(\d{1,3})\s+([A-Za-z0-9]{1,15})\s+(.*)$")
_HTTPS_ECH_RE = re.compile(r"\s*\b(?:ech|ipv4hint|ipv6hint)=\S+")
# Tout jeton contenant une arobase (boite aux lettres publiee dans un
# parametre CAA, une politique TXT...) est masque avant emission d'un
# resultat en plus.
_MAILBOX_RE = re.compile(r"""[^\s;,="'<>]*@[^\s;,"'<>]*""")
MASK = "[masked]"
_SPACES_RE = re.compile(r"\s+")

# Politiques TXT publiees sous un nom prefixe : (prefixe, libelle, champ,
# debut attendu de la valeur).
_POLICIES: tuple[tuple[str, str, str, str], ...] = (
    ("_mta-sts.", "MTA-STS", "mta_sts", "v=stsv1"),
    ("_smtp._tls.", "TLS-RPT", "tls_rpt", "v=tlsrptv1"),
    ("default._bimi.", "BIMI", "bimi", "v=bimi1"),
)
_POLICY_BY_LABEL = {label: (field, start) for _prefix, label, field, start in _POLICIES}

# Fournisseurs reconnus a partir des hotes MX (suffixe).
_MX_PROVIDERS: tuple[tuple[str, str], ...] = (
    (".mail.protection.outlook.com", "Microsoft 365"),
    (".google.com", "Google Workspace"),
    (".googlemail.com", "Google Workspace"),
    (".mx.cloudflare.net", "Cloudflare Email Routing"),
    (".protonmail.ch", "Proton"),
    (".ovh.net", "OVH"),
    (".icloud.com", "iCloud"),
)

# Fournisseurs reconnus a partir des include:/redirect= SPF (hote exact).
_SPF_PROVIDERS: dict[str, str] = {
    "spf.protection.outlook.com": "Microsoft 365",
    "_spf.google.com": "Google Workspace",
    "_spf.mx.cloudflare.net": "Cloudflare Email Routing",
    "_spf.protonmail.ch": "Proton",
    "mx.ovh.com": "OVH",
    "zoho.com": "Zoho",
    "zoho.eu": "Zoho",
    "zohomail.com": "Zoho",
    "icloud.com": "iCloud",
}

# Prefixes TXT -> service (cas ou la cle ne contient pas le nom du service).
_TXT_SERVICE_ALIASES = {"ms": "microsoft"}


def _retry_after(raw: object, default: float = 60.0) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return default


def _is_address(text: str) -> bool:
    try:
        ipaddress.ip_address(text.strip().strip("[]"))
    except ValueError:
        return False
    return True


def _public_address(text: str) -> Optional[str]:
    """Forme canonique d'une adresse IP publique, sinon None.

    « Publique » = ``is_global`` de la bibliotheque standard : les plages
    privees, reservees, de documentation ou de bouclage sont refusees sans
    qu'aucune plage ne soit ecrite ici.
    """
    try:
        addr = ipaddress.ip_address(text.strip().strip("[]"))
    except ValueError:
        return None
    # Une adresse v4 encapsulee en v6 est jugee (et interrogee) comme la v4.
    mapped = getattr(addr, "ipv4_mapped", None)
    if mapped is not None:
        addr = mapped
    if not addr.is_global:
        return None
    # Identifiant de zone (« %eth0 ») : le nom PTR construit serait malforme.
    if getattr(addr, "scope_id", None):
        return None
    return str(addr)


def normalise_domain(value: str, *, strict: bool = True) -> Optional[str]:
    """Reduit une cible (domaine, URL ou e-mail) a un nom d'hote ASCII.

    Spec §0.7 : ``urlsplit(v if '://' in v else 'http://'+v).hostname``,
    retrait d'un ``www.`` initial, minuscules, encodage IDNA. Un e-mail est
    reduit a son domaine. Renvoie None si le nom est invalide ou si c'est une
    adresse IP litterale (aucune requete). ``strict`` (cible domaine : gardes
    reprises de l'ex-module « DNS avance ») refuse en plus une valeur de plus
    de 2048 caracteres et un nom dont la derniere etiquette est numerique ;
    une cible e-mail (``strict=False``) garde la normalisation de la 1.0.0.
    """
    v = (value or "").strip()
    if not v or (strict and len(v) > MAX_TARGET_LENGTH):
        return None
    if "@" in v and "://" not in v:
        v = v.rsplit("@", 1)[1]
    if _is_address(v):
        return None  # une IP litterale n'est pas un domaine
    try:
        host = urlsplit(v if "://" in v else "http://" + v).hostname
    except ValueError:
        return None
    if not host:
        return None
    host = host.strip().rstrip(".").lower()
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return None
    try:
        host = host.encode("idna").decode("ascii").lower()
    except UnicodeError:
        return None
    if len(host) > MAX_NAME_LENGTH:
        return None
    labels = host.split(".")
    if not all(_LABEL_RE.match(label) for label in labels):
        return None
    # Derniere etiquette numerique (decimale ou 0x...) : adresse abregee
    # (« 127.1 ») ou texte libre, jamais un nom DNS public. Aucune requete.
    last = labels[-1]
    if strict and (last.isdigit() or (last.startswith("0x") and len(last) > 2)):
        return None
    try:  # une IP litterale n'est pas un domaine
        ipaddress.ip_address(host)
    except ValueError:
        return host
    return None


def _txt_text(data: str) -> str:
    """Retire les guillemets d'un TXT (et concatene les segments)."""
    data = data.strip()
    if data.startswith('"'):
        parts = _QUOTED_RE.findall(data)
        if parts:
            return "".join(p.replace('\\"', '"') for p in parts)
    return data


def _host(data: str) -> str:
    return data.strip().rstrip(".").lower()


def _valid_host(host: str) -> bool:
    return (
        bool(host)
        and len(host) <= MAX_NAME_LENGTH
        and all(_LABEL_RE.match(label) for label in host.split("."))
    )


def _mx_provider(host: str) -> Optional[str]:
    h = "." + host
    for suffix, name in _MX_PROVIDERS:
        if h.endswith(suffix):
            return name
    if "zoho" in host.split("."):
        return "Zoho"
    return None


def _spf_providers(spf: str) -> list[str]:
    out: list[str] = []
    for inc in _SPF_MECH_RE.findall(spf):
        name = _SPF_PROVIDERS.get(inc.strip().rstrip(".").lower())
        if name and name not in out:
            out.append(name)
    return out


def _txt_service(text: str) -> str:
    key = text.split("=", 1)[0].strip().lower() if "=" in text else ""
    if not key or " " in key:
        return "other"
    if key in _TXT_SERVICE_ALIASES:
        return _TXT_SERVICE_ALIASES[key]
    if "verification" in key or "verify" in key:
        return re.split(r"[-_.]", key, maxsplit=1)[0] or "other"
    return "other"


def _report_destination(uri: str) -> Optional[str]:
    """Reduit une destination de rapport a ``schema:domaine`` (jamais la
    partie locale d'une adresse, jamais le chemin d'une URL)."""
    uri = uri.strip()
    low = uri.lower()
    if low.startswith("mailto:"):
        domain = _host(uri[7:].split("!", 1)[0].rsplit("@", 1)[-1])
        return f"mailto:{domain}" if _valid_host(domain) else None
    if low.startswith("https://"):
        try:
            host = urlsplit(uri).hostname
        except ValueError:
            return None
        host = _host(host or "")
        return f"https:{host}" if _valid_host(host) else None
    return None


def summarise_tls_rpt(text: str) -> str:
    """``v=TLSRPTv1`` + domaines destinataires des rapports, sans adresse."""
    dests: list[str] = []
    for tag in text.split(";"):
        key, _, val = tag.strip().partition("=")
        if key.strip().lower() != "rua":
            continue
        for uri in val.split(","):
            dest = _report_destination(uri)
            if dest and dest not in dests:
                dests.append(dest)
    if not dests:
        return "v=TLSRPTv1"
    return "v=TLSRPTv1; rua: " + ", ".join(dests[:CAP_CAA_VALUES])


def summarise_caa(datas: list[str]) -> Optional[str]:
    """Regroupe les CAA en une ligne : ``CAA issue: a, b | issuewild: none``."""
    by_tag: dict[str, list[str]] = {}
    for data in datas:
        m = _CAA_RE.match(data.strip())
        if not m:
            continue  # forme generique (RFC 3597) ou inattendue : ignoree
        tag = m.group(2).lower()
        if tag not in _CAA_POLICY_TAGS:
            continue
        val = _SPACES_RE.sub(" ", _txt_text(m.group(3))).strip()
        # Une valeur vide ou reduite a « ; » interdit toute emission.
        # Masquage avant la coupe : une coupe ne doit pas isoler une partie locale.
        val = "none" if val in ("", ";") else _MAILBOX_RE.sub(MASK, val)[:80]
        bucket = by_tag.setdefault(tag, [])
        if val not in bucket:
            bucket.append(val)
    parts = [
        f"{tag}: {', '.join(by_tag[tag][:CAP_CAA_VALUES])}"
        for tag in _CAA_POLICY_TAGS
        if by_tag.get(tag)
    ]
    if not parts:
        return None
    return ("CAA " + " | ".join(parts))[:300]


class Module(BaseModule):
    """Connecteur domain/email : enregistrements DNS publics via dns.google."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", site=SITE)
        self._now = ctx.now

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Aucune requete : chaque lookup coute deja 3 a 15 appels sur un
        # budget de 1 req/s ; les erreurs reelles remontent depuis run().
        return ModuleStatus.OK

    # ------------------------------------------------------------ run

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        self._now = ctx.now
        kind = str(getattr(target.kind, "value", target.kind))
        raw = target.value or ""
        if kind == "email" and "@" not in raw:
            return
        is_email = kind == "email"
        domain = normalise_domain(raw, strict=not is_email)
        if domain is None:
            return
        # Valeur e-mail dans une fiche domaine (« x@d », « mailto:x@d ») :
        # la base seule, comme en 1.0.0 (l'ex-module « DNS avance » refusait
        # ces valeurs). Rien en plus sur un e-mail.
        email_value = "@" in raw and "://" not in raw
        failed: list[str] = []
        base = yield from self._base(domain, is_email, ctx, None if is_email else failed)
        # Enregistrements en plus : seulement sur une cible domaine, et
        # seulement si la base n'a pas conclu que le domaine n'existe pas.
        if base is not None and not is_email and not email_value:
            nameservers, addresses = base
            yield from self._extras(domain, nameservers, addresses, failed, ctx)
        if failed:
            # Les resultats deja rendus sont gardes par le moteur ; l'issue
            # « degrade » dit que la lecture est incomplete.
            raise Degraded("dns " + ", ".join(failed) + f" on {domain}")
        ctx.check_cancel()

    def _base(self, domain: str, is_email: bool, ctx: "Context",
              failed: Optional[list[str]] = None,
              ) -> Generator[Finding, None, Optional[tuple[list[str], list[str]]]]:
        """Lecture de la 1.0.0 : 6 requetes (domaine) ou 3 (e-mail).

        Rend None si le domaine n'existe pas (NXDOMAIN) ou si le resolveur
        refuse le nom (HTTP 400/404) ; sinon les serveurs NS lus et les
        adresses publiques des reponses A (pour le nom inverse).

        `failed` (cible domaine) : un echec de ``_dmarc`` (rcode, HTTP 5xx ou
        inattendu, reponse illisible) y est note et la lecture continue,
        comme pour une requete en plus. Sans `failed` (e-mail), il leve tout
        de suite, comme en 1.0.0. Les autres requetes de la base levent
        toujours.
        """
        plan: list[tuple[str, str]] = (
            [(domain, "MX"), (domain, "TXT")]
            if is_email
            else [(domain, "A"), (domain, "AAAA"), (domain, "MX"), (domain, "NS"), (domain, "TXT")]
        )
        plan.append((f"_dmarc.{domain}", "TXT"))

        providers: set[str] = set()
        nameservers: list[str] = []
        addresses: list[str] = []
        first = True
        for name, rtype in plan:
            if len(name) > MAX_NAME_LENGTH:
                continue  # `_dmarc.` d'un nom tres long : refuse par tout resolveur
            if not first:
                ctx.check_cancel()
            first = False
            is_dmarc = name.startswith("_dmarc.")
            url = self._url(name, rtype)
            result = self._query(url, ctx, failed=failed if is_dmarc else None, label="DMARC")
            if result is None:
                if is_dmarc:
                    continue
                return None
            status, answers, _validated, evidence = result
            if status == 3:
                if is_dmarc:
                    continue  # pas de DMARC : courant, pas une erreur
                if is_email:
                    yield self._finding(url, "accepts_mail", "false", 0.95, evidence,
                                        {"doh_200": 0.5, "nxdomain": 0.45})
                return None
            records = [a for a in answers if a.get("type") == RRTYPE[rtype]
                       and isinstance(a.get("data"), str)]
            if is_dmarc:
                yield from self._dmarc(url, records, evidence)
            elif rtype in ("A", "AAAA"):
                yield from self._ips(url, records, evidence)
                if rtype == "A":
                    for rec in records:
                        addr = _public_address(rec["data"])
                        if addr and addr not in addresses:
                            addresses.append(addr)
            elif rtype == "MX":
                yield from self._mx(url, records, evidence, providers)
            elif rtype == "NS":
                yield from self._ns(url, records, evidence, nameservers)
            elif rtype == "TXT":
                yield from self._txt(url, records, evidence, providers)
        return nameservers, addresses

    def _extras(self, domain: str, nameservers: list[str], addresses: list[str],
                failed: list[str], ctx: "Context") -> Iterator[Finding]:
        """Enregistrements en plus (1.1.0, ex-module du Market « DNS avance »).

        Une requete qui echoue (SERVFAIL ou autre rcode sur CAA, SOA, DS ou
        HTTPS ; HTTP 5xx ou inattendu, reponse illisible sur toutes) n'arrete
        pas la lecture : l'echec est note dans `failed`, la suite est lue, puis
        run() leve Degraded a la fin. Un rcode d'erreur sur une politique TXT
        ou un PTR est seulement journalise (voir _query). NXDOMAIN ou reponse vide (politique non publiee, pas de nom
        inverse) : rien a lire, pas une erreur. HTTP 400/404 : nom refuse par
        le resolveur, sans resultat, comme dans la base. 429 et page de
        blocage : levees tout de suite, comme dans la base (meme hote : la
        suite serait refusee aussi).
        """
        plan: list[tuple[str, str, str]] = [
            (domain, "CAA", "CAA"),
            (domain, "SOA", "SOA"),
            (domain, "DS", "DS"),
            (domain, "HTTPS", "HTTPS"),
        ] + [(prefix + domain, "TXT", label) for prefix, label, _f, _p in _POLICIES]
        for name, rtype, label in plan:
            if len(name) > MAX_NAME_LENGTH:
                continue
            ctx.check_cancel()
            url = self._url(name, rtype)
            result = self._query(url, ctx, failed=failed, label=label,
                                 quiet_rcode=rtype == "TXT")
            if result is None:
                continue
            status, answers, validated, evidence = result
            if status == 3:
                continue  # nom absent : courant pour une politique, pas une erreur
            datas = [a["data"] for a in answers
                     if a.get("type") == RRTYPE[rtype] and isinstance(a.get("data"), str)]
            if not datas:
                continue
            if rtype == "CAA":
                yield from self._caa(url, datas, evidence)
            elif rtype == "SOA":
                yield from self._soa(url, datas, evidence, nameservers)
            elif rtype == "DS":
                yield self._extra_finding(
                    url, "dnssec",
                    "signed" if validated else "ds_published_unvalidated",
                    0.95 if validated else 0.8, evidence,
                    {"doh_200": 0.5, "ds_present": 0.3,
                     **({"ad_flag": 0.15} if validated else {})})
            elif rtype == "HTTPS":
                yield from self._https(url, datas, evidence)
            else:
                yield from self._policy(url, label, datas, evidence)
        if addresses:
            yield from self._reverse(addresses[:CAP_PTR_ADDRESSES], domain, failed, ctx)

    def _reverse(self, addresses: list[str], domain: str, failed: list[str],
                 ctx: "Context") -> Iterator[Finding]:
        """PTR de chaque adresse -> findings `domain` (plafonnes, dedoublonnes,
        jamais le domaine cherche lui-meme)."""
        seen: list[str] = []
        for addr in addresses:
            if len(seen) >= CAP_PTR_NAMES:
                break
            ctx.check_cancel()
            pointer = ipaddress.ip_address(addr).reverse_pointer
            url = self._url(pointer, "PTR")
            result = self._query(url, ctx, failed=failed, label="PTR", quiet_rcode=True)
            if result is None:
                continue
            _status, answers, _validated, evidence = result
            for rec in answers:
                if rec.get("type") != RRTYPE["PTR"] or not isinstance(rec.get("data"), str):
                    continue
                host = _host(rec["data"])
                if not _valid_host(host) or host == domain or host in seen:
                    continue
                if len(seen) >= CAP_PTR_NAMES:
                    break
                seen.append(host)
                yield self._extra_finding(url, "domain", host, 0.9, evidence,
                                          {"doh_200": 0.5, "ptr_record": 0.4})

    # ------------------------------------------------------------ http

    @staticmethod
    def _url(name: str, rtype: str) -> str:
        return f"{RESOLVE}?name={quote(name, safe='._-')}&type={rtype}{DNS_NO_ECS}"

    def _query(self, url: str, ctx: "Context", *, failed: Optional[list[str]] = None,
               label: str = "", quiet_rcode: bool = False,
               ) -> Optional[tuple[int, list[dict], bool, str]]:
        """Une requete DoH -> (Status, reponses, drapeau AD, empreinte).

        `failed` (requetes en plus) : une erreur de la source y est notee sous
        `label` et la requete rend None au lieu de lever. 429 et blocage
        levent toujours.

        `quiet_rcode` (politiques TXT et noms inverses) : un code d'erreur DNS
        (SERVFAIL...) n'est pas note, seulement journalise : il vient le plus
        souvent d'une zone mal deleguee (zone inverse d'un hebergeur, sous-nom
        de politique) et non d'une panne. Un module lance par defaut ne
        signale donc pas « resultat partiel » pour si peu (regle de l'ex-module
        « DNS avance »). Les erreurs HTTP et les reponses illisibles restent
        notees.
        """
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
            return None  # nom refuse par le resolveur / route absente
        if resp.status_code != 200:
            if failed is not None:
                failed.append(f"{label} http {resp.status_code}")
                return None
            if resp.status_code >= 500:
                raise TransientError(f"upstream {resp.status_code} on {url}", retry_after_s=2.0)
            raise TransientError(f"status inattendu {resp.status_code}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            if failed is not None:
                failed.append(f"{label} json invalide")
                return None
            raise Degraded(f"json invalide: {exc}") from exc
        if not isinstance(data, dict) or not isinstance(data.get("Status"), int):
            if failed is not None:
                failed.append(f"{label} reponse sans Status")
                return None
            raise Degraded("reponse DoH sans champ Status")
        status = data["Status"]
        if status not in (0, 3) and quiet_rcode:
            ctx.logger.info("dns_records_side_rcode", label=label, rcode=status)
            return None
        if status not in (0, 3):
            if failed is not None:
                failed.append(f"{label} rcode {status}")
                return None
            raise Degraded(f"dns rcode {status} ({'SERVFAIL' if status == 2 else 'erreur'}) on {url}")
        answers = data.get("Answer") or []
        if not isinstance(answers, list):
            answers = []
        answers = [a for a in answers if isinstance(a, dict)]
        return status, answers, data.get("AD") is True, Finding.evidence_hash(resp.content)

    # ------------------------------------------------------------ parsers

    def _finding(self, url: str, field: str, value: str, conf: float, evidence: str,
                 breakdown: dict[str, float],
                 basis: str = "metadonnee technique") -> Finding:
        return Finding(
            site=SITE,
            url=url,
            field=field,
            value=value,
            confidence=conf,
            source="",
            fetched_at=self._now(),
            raw_evidence=evidence,
            confidence_breakdown=breakdown,
            rgpd_basis=basis,
        )

    def _extra_finding(self, url: str, field: str, value: str, conf: float, evidence: str,
                       breakdown: dict[str, float]) -> Finding:
        # Point de passage des resultats en plus : une ligne, sans boite aux
        # lettres. Le DMARC de la base n'y passe pas (adresses de rapport
        # rendues, comme en 1.0.0).
        value = _SPACES_RE.sub(" ", _MAILBOX_RE.sub(MASK, value)).strip()
        return self._finding(url, field, value, conf, evidence, breakdown)

    def _ips(self, url: str, records: list[dict], ev: str) -> Iterator[Finding]:
        seen: set[str] = set()
        for rec in records:
            if len(seen) >= CAP_PER_TYPE:
                break
            try:
                ip = str(ipaddress.ip_address(rec["data"].strip()))
            except ValueError:
                continue
            if ip in seen:
                continue
            seen.add(ip)
            yield self._finding(url, "ip_address", ip, 0.95, ev,
                                {"doh_200": 0.5, "type_match": 0.45})

    def _mx(self, url: str, records: list[dict], ev: str,
            providers: set[str]) -> Iterator[Finding]:
        ranked: list[tuple[int, str]] = []
        null_mx = False
        for rec in records:
            parts = rec["data"].split()
            host = _host(parts[-1]) if parts else ""
            if not host:  # "0 ." -> null MX (RFC 7505)
                null_mx = True
                continue
            try:
                prio = int(parts[0]) if len(parts) > 1 else 0
            except ValueError:
                prio = 65535
            ranked.append((prio, host))
        hosts: list[str] = []
        for _, host in sorted(ranked):  # ordre de preference MX
            if host not in hosts:
                hosts.append(host)
        if null_mx and not hosts:
            yield self._finding(url, "accepts_mail", "false", 0.95, ev,
                                {"doh_200": 0.5, "null_mx": 0.45})
            return
        if not hosts:
            return
        yield self._finding(url, "accepts_mail", "true", 0.95, ev,
                            {"doh_200": 0.5, "mx_present": 0.45})
        for host in hosts[:CAP_PER_TYPE]:
            yield self._finding(url, "mx_host", host, 0.95, ev,
                                {"doh_200": 0.5, "type_match": 0.45})
        for host in hosts:
            name = _mx_provider(host)
            if name and name not in providers:
                providers.add(name)
                yield self._finding(url, "mail_provider", name, 0.85, ev,
                                    {"doh_200": 0.5, "mx_pattern": 0.35})

    def _ns(self, url: str, records: list[dict], ev: str,
            nameservers: list[str]) -> Iterator[Finding]:
        seen: list[str] = []
        for rec in records:
            host = _host(rec["data"])
            if host and host not in seen:
                seen.append(host)
        # Tous les NS lus, pour ne pas rendre une 2e fois le serveur du SOA.
        nameservers.extend(h for h in seen if h not in nameservers)
        for host in seen[:CAP_PER_TYPE]:
            yield self._finding(url, "nameserver", host, 0.95, ev,
                                {"doh_200": 0.5, "type_match": 0.45})

    def _txt(self, url: str, records: list[dict], ev: str,
             providers: set[str]) -> Iterator[Finding]:
        spf_seen: list[str] = []
        other: list[str] = []
        for rec in records:
            text = _txt_text(rec["data"])
            if not text:
                continue
            low = text.lower()
            if low.startswith("v=spf1"):
                if text not in spf_seen:
                    spf_seen.append(text)
            elif low.startswith("v=dmarc1"):
                continue  # ne vaut qu'au nom _dmarc
            else:
                value = f"TXT {_txt_service(text)}: {text[:80]}"
                if value not in other:
                    other.append(value)
        for spf in spf_seen[:CAP_PER_TYPE]:
            yield self._finding(url, "spf", spf[:1000], 0.95, ev,
                                {"doh_200": 0.5, "spf_prefix": 0.45})
            for name in _spf_providers(spf):
                if name not in providers:
                    providers.add(name)
                    yield self._finding(url, "mail_provider", name, 0.85, ev,
                                        {"doh_200": 0.5, "spf_include": 0.35})
        for value in other[:CAP_PER_TYPE]:
            yield self._finding(url, "dns_record", value, 0.90, ev,
                                {"doh_200": 0.5, "txt_present": 0.4})

    def _dmarc(self, url: str, records: list[dict], ev: str) -> Iterator[Finding]:
        policies: list[str] = []
        for rec in records:
            text = _txt_text(rec["data"])
            if text.lower().startswith("v=dmarc1") and text not in policies:
                policies.append(text)
        emails: list[str] = []
        for text in policies[:CAP_PER_TYPE]:
            yield self._finding(url, "dmarc", text[:1000], 0.95, ev,
                                {"doh_200": 0.5, "dmarc_prefix": 0.45})
            for tag in text.split(";"):
                k, _, v = tag.strip().partition("=")
                if k.strip().lower() not in ("rua", "ruf"):
                    continue
                for addr in _MAILTO_RE.findall(v):
                    addr = addr.split("!", 1)[0].strip().lower()
                    if _EMAIL_RE.match(addr) and addr not in emails:
                        emails.append(addr)
        for addr in emails[:CAP_PER_TYPE]:
            yield self._finding(url, "email", addr, 0.80, ev,
                                {"doh_200": 0.5, "dmarc_mailto": 0.3},
                                basis="donnee publique volontairement publiee")

    def _caa(self, url: str, datas: list[str], ev: str) -> Iterator[Finding]:
        summary = summarise_caa(datas)
        if summary:
            yield self._extra_finding(url, "dns_record", summary, 0.95, ev,
                                      {"doh_200": 0.5, "type_match": 0.45})

    def _soa(self, url: str, datas: list[str], ev: str,
             nameservers: list[str]) -> Iterator[Finding]:
        # « mname rname serial refresh retry expire minimum » : rname est la
        # boite du responsable de zone, elle n'est jamais emise.
        parts = datas[0].split()
        if len(parts) < 3:
            return
        primary = _host(parts[0])
        # Serveur maitre deja rendu par la requete NS : pas de doublon.
        if _valid_host(primary) and primary not in nameservers:
            yield self._extra_finding(url, "nameserver", primary, 0.95, ev,
                                      {"doh_200": 0.5, "soa_mname": 0.45})
        if parts[2].isdigit() and len(parts[2]) <= 10:
            yield self._extra_finding(url, "soa_serial", parts[2], 0.95, ev,
                                      {"doh_200": 0.5, "soa_serial": 0.45})

    def _https(self, url: str, datas: list[str], ev: str) -> Iterator[Finding]:
        for data in datas:
            text = data.strip()
            if not text or text.startswith("\\#"):
                continue  # forme generique (RFC 3597) : illisible telle quelle
            # ech (cle de chiffrement, longue) et les indications d'adresse
            # (ipv4hint / ipv6hint : deja donnees par A/AAAA) sont retires.
            text = _SPACES_RE.sub(" ", _HTTPS_ECH_RE.sub("", text)).strip()
            if text:
                yield self._extra_finding(url, "https_record", text[:160], 0.9, ev,
                                          {"doh_200": 0.5, "type_match": 0.4})
                return  # un seul : l'enregistrement de plus haute priorite suffit

    def _policy(self, url: str, label: str, datas: list[str], ev: str) -> Iterator[Finding]:
        field, start = _POLICY_BY_LABEL[label]
        for data in datas:
            text = _txt_text(data)
            if not text.lower().startswith(start):
                continue
            value = summarise_tls_rpt(text) if field == "tls_rpt" else _MAILBOX_RE.sub(MASK, text)[:300]
            yield self._extra_finding(url, field, value, 0.95, ev,
                                      {"doh_200": 0.5, "policy_prefix": 0.45})
            return  # une politique par nom

    # ------------------------------------------------------------ hooks

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("dns_records_blocked", reason=reason.value, site=SITE)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
