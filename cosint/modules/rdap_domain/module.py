"""RDAP Domain Registration — module par defaut kind `domain`.

Une seule requete par cible : ``GET https://rdap.org/domain/<domaine>``.
rdap.org repond 302 vers le serveur RDAP officiel du registre (Verisign,
AFNIC, PIR, Google Registry, Nominet, Identity Digital...). La redirection est
suivie par ``ctx.http_session`` qui re-verifie scope.domains ET robots.txt a
chaque saut. Un registre non declare dans le scope leve ScopeViolation, que le
module traduit en ``Degraded("rdap_registry_not_in_scope:<host>")``.

Regles
------
- Reseau UNIQUEMENT via ctx.http_session ; jamais de lien ``rel=related``
  (RDAP du bureau d'enregistrement) suivi.
- 429 -> TransientError(retry_after_s = Retry-After ou 30) AVANT is_blocked.
- ctx.is_blocked(resp) avant tout parsing.
- 400/404/410 -> zero finding ; 5xx -> TransientError ; JSON invalide -> Degraded.
- Les donnees de titulaire masquees (RGPD, RFC 9537 ``redacted``, valeurs
  « REDACTED », « Data Protected », « Ano Nymous »...) ne sont jamais emises ;
  seuls l'organisation / le pays non masques du titulaire peuvent l'etre.
  Les e-mails / telephones des contacts administratif et technique ne sont
  jamais emis (seul l'e-mail abuse du bureau d'enregistrement l'est).
"""
from __future__ import annotations

import ipaddress
import json
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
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

RDAP_BOOTSTRAP = "https://rdap.org/domain/"
DEFAULT_RETRY_AFTER_S = 30.0
MAX_NAMESERVERS = 20
MAX_VALUE_LEN = 200

# Second niveau "public" sous un ccTLD a 2 lettres : example.co.uk, foo.com.au...
_SECOND_LEVEL = frozenset({
    "co", "com", "org", "net", "gov", "ac", "edu", "gob", "gouv", "mil", "or", "ne", "go",
})
# Suffixes publics a plusieurs labels hors de la regle generique ci-dessus
# (extrait de la Public Suffix List : sous-domaines de registre et hebergeurs
# ou chaque sous-domaine appartient a un tiers different). `x.gouv.fr` ou
# `user.github.io` ne doivent jamais etre reduits au suffixe lui-meme.
# Licence de cet extrait : MPL 2.0 (Public Suffix List, https://publicsuffix.org/,
# https://www.mozilla.org/MPL/2.0/), declaree par `data_license` du manifeste ;
# le reste du fichier est sous MIT. Les entrees sont recopiees telles quelles.
_PUBLIC_SUFFIXES = frozenset({
    "gouv.fr", "asso.fr", "nom.fr", "prd.fr", "tm.fr", "presse.fr", "com.fr",
    "github.io", "gitlab.io", "pages.dev", "workers.dev", "web.app",
    "firebaseapp.com", "appspot.com", "herokuapp.com", "netlify.app",
    "vercel.app", "blogspot.com", "wordpress.com", "azurewebsites.net",
    "cloudfront.net", "s3.amazonaws.com", "readthedocs.io", "fly.dev",
    "onrender.com", "glitch.me", "neocities.org", "eu.org",
})
_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
_SCOPE_HOST_RE = re.compile(r"host '([^']+)' hors scope")

# Valeurs de remplacement des titulaires masques (RGPD / proxys de confidentialite).
_REDACTED_MARKERS = (
    "redacted", "data protected", "privacy", "private", "withheld",
    "not disclosed", "non-public", "non public", "gdpr", "statutory masking",
    "masked", "ano nymous", "anonymous", "anonymise", "anonymize", "proxy",
    "hidden", "not available", "n/a",
)

# "Private Limited" / "Pvt Ltd" est une forme juridique, pas un masquage.
_PRIVATE_COMPANY_RE = re.compile(
    r"\(?\bprivate\)?\s+(?:limited|ltd\.?|company|co\.?)(?=\W|$)"
)

_TECH = "metadonnee technique"
_PUBLIC = "donnee publique volontairement publiee"


# ------------------------------------------------------------ normalisation

def normalize_domain(value: str) -> Optional[str]:
    """Reduit une cible (domaine, URL, e-mail) a son domaine enregistrable.

    Retourne None si la cible n'est pas un nom de domaine exploitable
    (vide, IP litterale, label invalide).
    """
    v = (value or "").strip()
    if not v:
        return None
    if "://" not in v and "@" in v:
        v = v.rsplit("@", 1)[1]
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
        ipaddress.ip_address(host)
        return None  # IP litterale : hors perimetre de /domain/
    except ValueError:
        pass
    try:
        host = host.encode("idna").decode("ascii").lower()
    except (UnicodeError, ValueError):
        return None
    labels = [lab for lab in host.split(".")]
    if any(not _LABEL_RE.match(lab) for lab in labels):
        return None
    return registrable_domain(labels)


def registrable_domain(labels: list[str]) -> str:
    """Suffixe public + 1 label.

    2 derniers labels ; 3 si l'avant-dernier est un second niveau public
    (co, com, org, net, gov, ac, edu...) sous un ccTLD a 2 lettres, ou si la
    fin du nom est un suffixe public connu a plusieurs labels (gouv.fr,
    asso.fr, github.io...). Un nom egal a un tel suffixe est rendu tel quel.
    """
    for n in (3, 2):
        if len(labels) > n and ".".join(labels[-n:]) in _PUBLIC_SUFFIXES:
            return ".".join(labels[-(n + 1):])
    if len(labels) >= 3 and len(labels[-1]) == 2 and labels[-2] in _SECOND_LEVEL:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


# ------------------------------------------------------------ helpers jCard

def _retry_after(raw: object) -> float:
    try:
        return max(0.0, float(str(raw)))
    except (TypeError, ValueError):
        return DEFAULT_RETRY_AFTER_S


def _vcard_props(entity: dict) -> list[list]:
    card = entity.get("vcardArray")
    if (isinstance(card, list) and len(card) >= 2 and card[0] == "vcard"
            and isinstance(card[1], list)):
        return [p for p in card[1] if isinstance(p, list) and len(p) >= 4]
    return []


def _vcard_text(entity: dict, name: str) -> Optional[str]:
    for prop in _vcard_props(entity):
        if str(prop[0]).lower() != name:
            continue
        val = prop[3]
        if isinstance(val, list):  # org peut etre une liste de composants
            val = " ".join(str(x) for x in val if isinstance(x, str) and x.strip())
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


def _vcard_country(entity: dict) -> Optional[str]:
    for prop in _vcard_props(entity):
        if str(prop[0]).lower() != "adr":
            continue
        val = prop[3]
        if isinstance(val, list) and val:
            last = val[-1]
            if isinstance(last, list):
                last = " ".join(str(x) for x in last if isinstance(x, str))
            if isinstance(last, str) and last.strip():
                return last.strip()
        params = prop[1] if isinstance(prop[1], dict) else {}
        cc = params.get("cc")
        if isinstance(cc, str) and cc.strip():
            return cc.strip().upper()
    return None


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


def _is_placeholder(value: str) -> bool:
    low = value.strip().lower()
    if not low or set(low) <= set("-_.* "):
        return True
    low = _PRIVATE_COMPANY_RE.sub(" ", low)
    return any(m in low for m in _REDACTED_MARKERS)


def _redacted_props(data: dict, index: int) -> set[str]:
    """Proprietes vCard du titulaire (entities[index]) masquees selon RFC 9537."""
    out: set[str] = set()
    red = data.get("redacted")
    if not isinstance(red, list):
        return out
    for item in red:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        desc = str(name.get("description") or name.get("type") or "") if isinstance(name, dict) else ""
        desc = desc.lower()
        path = " ".join(str(item.get(k) or "") for k in ("prePath", "postPath", "path"))
        if "registrant name" in desc:
            out.add("fn")
        if "registrant organization" in desc:
            out.add("org")
        if "registrant country" in desc:
            out.add("adr")
        if f"entities[{index}]" in path:
            for prop in ("fn", "org", "adr"):
                if f"'{prop}'" in path or f'"{prop}"' in path:
                    out.add(prop)
            if ".cc" in path:
                out.add("adr")
    return out


def _is_person_contact(entity: dict) -> bool:
    """Contact explicitement declare comme personne physique (vCard kind ou
    remarque « contact type: PERSON » d'AFNIC)."""
    kind = _vcard_text(entity, "kind")
    if kind and kind.lower() == "individual":
        return True
    remarks = entity.get("remarks")
    if isinstance(remarks, list):
        for r in remarks:
            if not isinstance(r, dict) or str(r.get("type", "")).lower() != "contact type":
                continue
            desc = r.get("description")
            if isinstance(desc, list) and any(str(d).strip().upper() == "PERSON" for d in desc):
                return True
    return False


def _clip(value: str) -> str:
    return value.strip()[:MAX_VALUE_LEN]


# ------------------------------------------------------------------ module

class Module(BaseModule):
    """Donnees d'enregistrement d'un domaine via RDAP (rdap.org + registres)."""

    MANIFEST = "manifest.yaml"

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de sonde reseau : rdap.org redirige sa racine hors scope et chaque
        # requete consomme le jeton de debit (0.2 rps) de la vraie recherche.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        domain = normalize_domain(target.value)
        if domain is None:
            return
        url = RDAP_BOOTSTRAP + quote(domain, safe="")

        try:
            resp = ctx.http_session.get(url, timeout=10.0)
        except (BlockedByTarget, TransientError):
            raise
        except ModuleError as exc:
            m = _SCOPE_HOST_RE.search(str(exc))
            if m:
                raise Degraded(f"rdap_registry_not_in_scope:{m.group(1)}") from exc
            raise
        ctx.check_cancel()

        if resp.status_code == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)

        if resp.status_code in (400, 404, 410):
            return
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

        # Soft-404 : 200 sans objet domaine (erreur RDAP, page vide...).
        if not isinstance(data, dict):
            return
        if str(data.get("objectClassName", "")).lower() != "domain":
            return
        ldh = data.get("ldhName")
        if not isinstance(ldh, str) or not ldh.strip():
            return

        yield from self._parse(data, resp, ctx)

    # ------------------------------------------------------------- parsing

    def _parse(self, data: dict, resp: Any, ctx: "Context") -> Iterator[Finding]:
        final_url = str(resp.url)
        site = (urlsplit(final_url).hostname or "rdap.org").lower()
        page_url = final_url
        links = data.get("links")
        if isinstance(links, list):
            for link in links:
                if (isinstance(link, dict) and str(link.get("rel", "")).lower() == "self"
                        and isinstance(link.get("href"), str) and link["href"].startswith("http")):
                    page_url = link["href"]
                    break

        evidence = Finding.evidence_hash(resp.content)
        now = ctx.now()

        def mk(field: str, value: str, conf: float, rgpd: str = _TECH) -> Finding:
            return Finding(
                site=site,
                url=page_url,
                field=field,
                value=_clip(value),
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"rdap_200": 0.5, "field_present": round(conf - 0.5, 2)},
                rgpd_basis=rgpd,
            )

        yield mk("domain", str(data["ldhName"]).strip().rstrip(".").lower(), 0.99)

        top = _entities(data)

        # -- bureau d'enregistrement
        registrar = next((e for e in top if "registrar" in _roles(e)), None)
        abuse_entities: list[dict] = [e for e in top if "abuse" in _roles(e)]
        if registrar is not None:
            fn = _vcard_text(registrar, "fn") or _vcard_text(registrar, "org")
            if fn:
                yield mk("registrar", fn, 0.95)
            ids = registrar.get("publicIds")
            if isinstance(ids, list):
                for pid in ids:
                    if (isinstance(pid, dict)
                            and str(pid.get("type", "")).lower() == "iana registrar id"
                            and str(pid.get("identifier", "")).strip()):
                        yield mk("registrar_iana_id", str(pid["identifier"]).strip(), 0.95)
                        break
            site_url = self._registrar_website(registrar)
            if site_url:
                yield mk("website", site_url, 0.80)
            abuse_entities = [e for e in _entities(registrar) if "abuse" in _roles(e)] + abuse_entities

        # -- e-mail abuse (contact de role, jamais un contact personnel)
        for ab in abuse_entities:
            mail = _vcard_text(ab, "email")
            if mail:
                mail = mail[7:] if mail.lower().startswith("mailto:") else mail
                if "@" in mail and not _is_placeholder(mail.split("@", 1)[0]):
                    yield mk("email", mail.lower(), 0.85)
                    break

        # -- titulaire (uniquement si non masque)
        for idx, ent in enumerate(top):
            if "registrant" not in _roles(ent):
                continue
            redacted = _redacted_props(data, idx)
            company = None
            org = None if "org" in redacted else _vcard_text(ent, "org")
            if org and not _is_placeholder(org):
                company = org
            elif "fn" not in redacted and not _is_person_contact(ent):
                fn = _vcard_text(ent, "fn")
                if fn and not _is_placeholder(fn):
                    company = fn
            if company:
                yield mk("company", company, 0.70, _PUBLIC)
            if "adr" not in redacted:
                country = _vcard_country(ent)
                if country and not _is_placeholder(country):
                    yield mk("country", country, 0.60, _PUBLIC)
            break

        # -- evenements
        events = data.get("events")
        if isinstance(events, list):
            wanted = {
                "registration": ("registered_at", 0.95),
                "expiration": ("expires_at", 0.95),
                "last changed": ("updated_at", 0.90),
            }
            seen: set[str] = set()
            for ev in events:
                if not isinstance(ev, dict):
                    continue
                action = str(ev.get("eventAction", "")).lower()
                date = ev.get("eventDate")
                if action in wanted and action not in seen and isinstance(date, str) and date.strip():
                    seen.add(action)
                    field, conf = wanted[action]
                    yield mk(field, date.strip(), conf)

        # -- statut
        status = data.get("status")
        if isinstance(status, list):
            parts = [str(s).strip() for s in status if isinstance(s, str) and s.strip()]
            if parts:
                yield mk("domain_status", ", ".join(parts), 0.95)

        # -- serveurs de noms
        nss = data.get("nameservers")
        if isinstance(nss, list):
            seen_ns: set[str] = set()
            for ns in nss:
                if len(seen_ns) >= MAX_NAMESERVERS:
                    break
                if not isinstance(ns, dict):
                    continue
                name = ns.get("ldhName")
                if isinstance(name, str) and name.strip():
                    n = name.strip().rstrip(".").lower()
                    if n not in seen_ns:
                        seen_ns.add(n)
                        yield mk("nameserver", n, 0.95)

    @staticmethod
    def _registrar_website(registrar: dict) -> Optional[str]:
        links = registrar.get("links")
        if isinstance(links, list):
            for link in links:
                if not isinstance(link, dict):
                    continue
                href = link.get("href")
                if (str(link.get("type", "")).lower() == "text/html"
                        and isinstance(href, str) and href.startswith(("http://", "https://"))):
                    return href
        url = _vcard_text(registrar, "url")
        if url and url.startswith(("http://", "https://")):
            return url
        return None

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("rdap_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
