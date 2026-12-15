"""Email footprint — ce que le titulaire d'une adresse e-mail a publie lui-meme.

Module par defaut, kind `email`. Il ne repete AUCUN signal des modules
existants (Gravatar, keys.openpgp.org, MX / SPF / DMARC, liste des domaines
jetables). Dans l'ordre :

A. Analyse hors ligne (aucune requete) : type de fournisseur, adresse de
   fonction, forme canonique (fournisseurs documentes uniquement), service
   d'alias.
G. Hors ligne aussi : la partie locale comme pseudo POSSIBLE (simple ligne de
   detail, jamais une fiche, jamais une recherche lancee).
B. Libravatar : empreinte SHA-256 de l'adresse, redirection NON suivie. Seul
   un 200 avec une image est un resultat (un 302 = Libravatar passe la main a
   Gravatar : ce n'est pas le sien).
E. GitHub : recherche par adresse publique de profil, puis UN appel de
   confirmation ; rien n'est rendu si le profil ne montre pas la meme adresse.
C. dns.google (SRV) : le domaine publie-t-il son propre serveur d'avatars ?
   Ce serveur n'est jamais contacte. La requete part sans « EDNS Client
   Subnet » (DNS_NO_ECS) : les serveurs de noms du domaine cherche ne
   recoivent aucune partie de l'adresse du poste.

Regles
------
- Reseau UNIQUEMENT via ctx.http_session, en GET, sans en-tete ni cookie,
  sans suivre aucune redirection. Quatre requetes au plus par recherche.
- Aucun formulaire d'inscription, de connexion ou de mot de passe oublie,
  aucune sonde SMTP : le module ne sait pas dire si une boite existe.
- Une source qui repond 429, un quota, un refus robots.txt ou un corps
  illisible est IGNOREE et nommee dans la synthese ; elle ne termine jamais
  la recherche. BlockedByTarget seulement si TOUTES les sources interrogees
  sont bloquees, et apres les resultats hors ligne.
- Chaque resultat est rendu des qu'il existe ; la synthese est rendue en
  dernier, et jamais pour la valeur de sonde.
- Le caractere arobase n'est ecrit nulle part dans ce fichier (voir AT).
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Iterator, Optional
from urllib.parse import quote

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
# fixtures hors ligne (ni analyse hors ligne, ni DNS, ni synthese). Ce n'est
# pas une adresse : accepts_target la refuse.
PROBE_SENTINEL = "cosint_probe"

SLUG = "email_footprint"
AT = chr(64)

DATA_DIR = Path(__file__).resolve().parent / "data"
WEBMAIL_FILE = "webmail_domains.txt"
ALIAS_FILE = "alias_domains.txt"
ROLE_FILE = "role_local_parts.txt"
CANONICAL_FILE = "canonical_rules.json"
MAX_DATA_BYTES = 256 * 1024

LIBRAVATAR_SITE = "seccdn.libravatar.org"
LIBRAVATAR_URL = "https://seccdn.libravatar.org/avatar/{digest}?d=404"
GITHUB_SITE = "github.com"
GITHUB_SEARCH_URL = "https://api.github.com/search/users?q={address}+in:email&per_page=3"
GITHUB_USER_URL = "https://api.github.com/users/{login}"
GITHUB_PROFILE_URL = "https://github.com/{login}"
DNS_SITE = "dns.google"
# Google Public DNS transmet par defaut une partie de l'adresse du demandeur
# (EDNS Client Subnet) aux serveurs faisant autorite pour le nom demande : ici
# ceux du domaine de l'adresse cherchee, donc souvent ceux de la personne
# visee. Ce parametre documente de l'API JSON le desactive : ces serveurs ne
# voient que les resolveurs de Google. La valeur (reseau « tout zero ») est
# construite, le code ne portant aucune adresse.
DNS_NO_ECS = "&edns_client_subnet=" + str(ipaddress.ip_network((0, 0)))
DNS_URL = "https://dns.google/resolve?name={name}&type=SRV" + DNS_NO_ECS
SRV_PREFIX = "_avatars-sec._tcp."
DNS_TYPE_SRV = 33

LABEL_LIBRAVATAR = "Libravatar"
LABEL_GITHUB = "GitHub"
LABEL_DNS = "dns.google"

REQUEST_TIMEOUT_S = 5.0
# Aucune nouvelle source (ni l'appel de confirmation) apres ce delai.
RUN_BUDGET_S = 22.0
MAX_REQUESTS = 4
MAX_ADDRESS_LEN = 254
MAX_LOCAL_LEN = 64
MAX_HOST_LEN = 253
MAX_VALUE_LEN = 600
MAX_AVATAR_BYTES = 64 * 1024
MAX_JSON_BYTES = 256 * 1024
USERNAME_MIN = 5
USERNAME_MAX = 30

CONF_LIST = 0.9
CONF_DEFAULT_CLASS = 0.5
CONF_AVATAR = 0.85
CONF_SRV = 0.9
CONF_GITHUB = 0.9
CONF_USERNAME_GUESS = 0.3
CONF_SUMMARY = 0.5

_TECH = "metadonnee technique"
_PUBLIC = "donnee publique volontairement publiee"

CLASS_WEBMAIL = "webmail grand public"
CLASS_ALIAS = "service d’alias ou de relais"
CLASS_EDUCATION = "enseignement"
CLASS_OWN_DOMAIN = "domaine d’entreprise ou personnel"
ALIAS_SENTENCE = "adresse de transfert, pas la boîte de la personne"

_ATEXT = r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+"
_LOCAL_RE = re.compile(r"^" + _ATEXT + r"(?:\." + _ATEXT + r")*$")
_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_SRV_LABEL_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")
# Meme forme que le module username_sites.
_USERNAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
# « prenom.nom » : des mots de lettres separes par un point, un tiret ou un
# tiret bas. C'est un nom, pas un pseudo.
_NAME_SHAPE_RE = re.compile(r"^[a-z]+(?:[._-][a-z]+)+$")
_ROLE_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,39}$")
_GITHUB_LOGIN_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_EDU_SECOND_LEVEL = frozenset({"ac", "edu"})
_CANONICAL_KINDS = frozenset({"ignore_dots", "plus_tag"})


# ------------------------------------------------------------------ donnees

class FootprintData:
    """Listes embarquees (data/), lues une fois par instance du module."""

    def __init__(self, webmail: frozenset[str], alias: dict[str, str],
                 roles: frozenset[str], canonical: dict[str, frozenset[str]]) -> None:
        self.webmail = webmail
        self.alias = alias
        self.roles = roles
        self.canonical = canonical

    def alias_label(self, domain: str) -> str:
        """Nom du service d'alias pour ce domaine ou l'un de ses parents."""
        labels = domain.split(".")
        for i in range(len(labels) - 1):
            label = self.alias.get(".".join(labels[i:]))
            if label:
                return label
        return ""


def _is_domain(text: str) -> bool:
    if not text or len(text) > MAX_HOST_LEN:
        return False
    labels = text.split(".")
    if len(labels) < 2 or any(not _LABEL_RE.match(lab) for lab in labels):
        return False
    return not labels[-1].isdigit()


def _data_lines(path: Path) -> list[str]:
    raw = path.read_bytes()[:MAX_DATA_BYTES].decode("utf-8", errors="replace")
    out: list[str] = []
    for line in raw.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            out.append(line)
    return out


def canonical_rules(doc: object) -> dict[str, frozenset[str]]:
    """domaine -> regles applicables, lues dans canonical_rules.json."""
    canonical: dict[str, frozenset[str]] = {}
    providers = doc.get("providers") if isinstance(doc, dict) else None
    for provider in providers if isinstance(providers, list) else []:
        if not isinstance(provider, dict):
            continue
        kinds: set[str] = set()
        rules = provider.get("rules")
        for rule in rules if isinstance(rules, list) else []:
            if not isinstance(rule, dict):
                continue
            kind = rule.get("kind")
            doc_url = rule.get("doc_url")
            # Une regle sans page de documentation du fournisseur n'existe pas.
            if (kind in _CANONICAL_KINDS and isinstance(doc_url, str)
                    and doc_url.startswith("https://")):
                kinds.add(kind)
        domains = provider.get("domains")
        for domain in domains if isinstance(domains, list) else []:
            if isinstance(domain, str) and _is_domain(domain.lower()) and kinds:
                canonical[domain.lower()] = frozenset(kinds)
    return canonical


def load_data(data_dir: Path = DATA_DIR) -> FootprintData:
    """Lit les quatre fichiers ; une ligne invalide est ignoree, jamais devinee."""
    webmail = frozenset(
        d for d in (line.lower() for line in _data_lines(data_dir / WEBMAIL_FILE))
        if _is_domain(d))
    alias: dict[str, str] = {}
    for line in _data_lines(data_dir / ALIAS_FILE):
        domain, _, label = line.partition(";")
        domain = domain.strip().lower()
        label = _CONTROL_RE.sub("", label).strip()[:60]
        if _is_domain(domain) and label:
            alias[domain] = label
    roles = frozenset(
        r for r in (line.lower() for line in _data_lines(data_dir / ROLE_FILE))
        if _ROLE_RE.match(r))
    try:
        doc = json.loads((data_dir / CANONICAL_FILE).read_bytes()[:MAX_DATA_BYTES])
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        doc = None
    canonical = canonical_rules(doc)
    return FootprintData(webmail, alias, roles, canonical)


# ------------------------------------------------------------ normalisation

def parse_address(value: object) -> Optional[tuple[str, str]]:
    """(partie locale, domaine) en minuscules, ou None si ce n'est pas UNE
    adresse e-mail plausible. Aucune E/S.

    Refuse : pas d'arobase ou plusieurs, espace, plus de 254 caracteres,
    partie locale entre guillemets ou hors ASCII, domaine a un seul label ou
    adresse IP. Le prefixe « mailto: » est retire.
    """
    if not isinstance(value, str):
        return None
    v = value.strip()
    if v[:7].lower() == "mailto:":
        v = v[7:].strip()
    if not v or len(v) > MAX_ADDRESS_LEN or any(c.isspace() for c in v):
        return None
    if v.count(AT) != 1:
        return None
    local, _, domain = v.partition(AT)
    local = local.lower()
    if not 1 <= len(local) <= MAX_LOCAL_LEN or not _LOCAL_RE.match(local):
        return None
    try:
        domain = domain.lower().encode("idna").decode("ascii").lower()
    except (UnicodeError, ValueError):
        return None
    if not _is_domain(domain):
        return None
    return local, domain


def address_digest(address: str) -> str:
    """Empreinte Libravatar : SHA-256 de l'adresse en minuscules."""
    return hashlib.sha256(address.strip().lower().encode("utf-8")).hexdigest()


def is_education_domain(domain: str) -> bool:
    """« .edu », ou second niveau « ac » / « edu » sous un code pays."""
    labels = domain.split(".")
    if labels[-1] == "edu":
        return True
    return len(labels) >= 3 and len(labels[-1]) == 2 and labels[-2] in _EDU_SECOND_LEVEL


def classify_domain(domain: str, data: FootprintData) -> tuple[str, float, dict[str, float]]:
    """(type de fournisseur, confiance, detail de la confiance)."""
    if data.alias_label(domain):
        return CLASS_ALIAS, CONF_LIST, {"list_match": CONF_LIST}
    if domain in data.webmail:
        return CLASS_WEBMAIL, CONF_LIST, {"list_match": CONF_LIST}
    if is_education_domain(domain):
        return CLASS_EDUCATION, CONF_LIST, {"domain_suffix_rule": CONF_LIST}
    # Absent des listes : une deduction par defaut, pas un constat.
    return CLASS_OWN_DOMAIN, CONF_DEFAULT_CLASS, {"absent_from_lists": CONF_DEFAULT_CLASS}


def canonical_address(local: str, domain: str, data: FootprintData) -> str:
    """Forme canonique si elle DIFFERE de l'adresse, sinon ""."""
    kinds = data.canonical.get(domain)
    if not kinds:
        return ""
    new_local = local
    if "plus_tag" in kinds:
        new_local = new_local.split("+", 1)[0]
    if "ignore_dots" in kinds:
        new_local = new_local.replace(".", "")
    if not new_local or new_local == local:
        return ""
    return new_local + AT + domain


def possible_username(local: str, domain: str, data: FootprintData) -> str:
    """Partie locale utilisable comme pseudo POSSIBLE, sinon "".

    Jamais pour une adresse de fonction, un service d'alias, ni pour la forme
    « prenom.nom » hors webmail (deviner un nom depuis une adresse est ce que
    la minimisation interdit).
    """
    base = local.split("+", 1)[0]
    if not USERNAME_MIN <= len(base) <= USERNAME_MAX:
        return ""
    if base in data.roles or data.alias_label(domain):
        return ""
    if not _USERNAME_RE.match(base) or ".." in base:
        return ""
    if domain not in data.webmail and _NAME_SHAPE_RE.match(base):
        return ""
    return base


# --------------------------------------------------------- lecture reponses

def _status(resp: Any) -> int:
    try:
        return int(resp.status_code)
    except (TypeError, ValueError):
        return 0


def _header(resp: Any, name: str) -> str:
    try:
        raw = resp.headers.get(name)
    except (AttributeError, TypeError):
        return ""
    return raw.strip() if isinstance(raw, str) else ""


def _json(resp: Any) -> Any:
    """Corps JSON decode, ou None s'il est illisible."""
    try:
        return json.loads(resp.text)
    except (json.JSONDecodeError, UnicodeDecodeError, TypeError, ValueError,
            RecursionError):
        return None


def parse_srv(data: object) -> str:
    """« hote:port » du premier enregistrement SRV exploitable, ou ""."""
    if not isinstance(data, dict):
        return ""
    answers = data.get("Answer")
    if not isinstance(answers, list):
        return ""
    found: list[tuple[int, str]] = []
    for answer in answers:
        if not isinstance(answer, dict) or answer.get("type") != DNS_TYPE_SRV:
            continue
        raw = answer.get("data")
        parts = raw.split() if isinstance(raw, str) else []
        if len(parts) != 4 or not all(p.isdigit() for p in parts[:3]):
            continue
        priority, port = int(parts[0]), int(parts[2])
        host = parts[3].rstrip(".").lower()
        if not 1 <= port <= 65535 or len(host) > MAX_HOST_LEN:
            continue
        labels = host.split(".")
        # Cible « . » : le domaine declare qu'il n'offre PAS ce service.
        if len(labels) < 2 or any(not _SRV_LABEL_RE.match(lab) for lab in labels):
            continue
        found.append((priority, f"{host}:{port}"))
    if not found:
        return ""
    found.sort()
    return found[0][1]


# ------------------------------------------------------------------ module

class _Skip(Exception):
    """Source ignoree : `reason` est le mot affiche dans la synthese."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


class _Run:
    """Compteurs d'une recherche (jamais partages entre deux recherches)."""

    def __init__(self, started: float) -> None:
        self.started = started
        self.asked = 0
        self.answered = 0
        self.requests = 0
        self.skipped: list[tuple[str, str]] = []
        self.notes: list[str] = []
        self.blocked: list[BlockedReason] = []


class Module(BaseModule):
    """Ce que le titulaire d'une adresse e-mail a publie lui-meme."""

    MANIFEST = "manifest.yaml"

    # Horloge remplacable par les tests (delai de depart des sources).
    _clock: Callable[[], float] = staticmethod(time.monotonic)
    _data: Optional[FootprintData] = None

    def setup(self, ctx: "Context") -> None:
        self._data = load_data()

    def accepts_target(self, target: "Target") -> bool:
        return parse_address(getattr(target, "value", "")) is not None

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de sonde reseau : elle compterait dans les quotas GitHub par IP.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        raw = target.value if isinstance(target.value, str) else ""
        is_probe = raw.strip() == PROBE_SENTINEL
        local = domain = ""
        if is_probe:
            address = PROBE_SENTINEL
        else:
            parsed = parse_address(raw)
            if parsed is None:
                return
            local, domain = parsed
            address = local + AT + domain
            if self._data is None:
                self._data = load_data()
            yield from self._offline(local, domain, self._data, ctx)

        state = _Run(self._clock())
        sources: list[tuple[str, Callable[["Context", _Run], list[Finding]]]] = [
            (LABEL_LIBRAVATAR, lambda c, s: self._libravatar(address, c, s)),
            (LABEL_GITHUB, lambda c, s: self._github(address, c, s)),
        ]
        if not is_probe:
            sources.append((LABEL_DNS, lambda c, s: self._avatar_server(domain, c, s)))

        for label, source in sources:
            ctx.check_cancel()
            if self._late(state):
                state.skipped.append((label, "temps"))
                continue
            state.asked += 1
            found: list[Finding] = []
            try:
                found = source(ctx, state)
            except ModuleCancelled:
                raise
            except _Skip as exc:
                state.skipped.append((label, exc.reason))
            except BlockedByTarget as exc:
                if exc.reason == BlockedReason.ROBOTS_DISALLOW:
                    state.skipped.append((label, "robots.txt"))
                elif exc.reason == BlockedReason.RATE_LIMIT:
                    state.skipped.append((label, "quota"))
                else:
                    state.blocked.append(exc.reason)
                    state.skipped.append((label, "bloquée"))
            except TransientError:
                state.skipped.append((label, "erreur réseau"))
            except ModuleError as exc:
                out_of_scope = type(exc).__name__ == "ScopeViolation"
                state.skipped.append((label, "hors périmètre" if out_of_scope else "erreur"))
            if found:
                state.answered += 1
                yield from found

        if state.asked and len(state.blocked) == state.asked:
            raise Blocked(state.blocked[0], detail=f"{state.asked} sources bloquees")
        if not is_probe:
            yield self._summary(state, ctx)

    # ------------------------------------------------------------ hors ligne

    def _offline(self, local: str, domain: str, data: FootprintData,
                 ctx: "Context") -> Iterator[Finding]:
        """Sources A et G : rien ne quitte la machine."""
        address = local + AT + domain
        evidence = Finding.evidence_hash(address.encode("utf-8"))

        def mk(field: str, value: str, confidence: float,
               breakdown: dict[str, float]) -> Finding:
            return Finding(
                site=SLUG, url="", field=field, value=value[:MAX_VALUE_LEN],
                confidence=confidence, source="", fetched_at=ctx.now(),
                raw_evidence=evidence, confidence_breakdown=breakdown,
                rgpd_basis=_TECH,
            )

        label, confidence, breakdown = classify_domain(domain, data)
        yield mk("email_provider_class", label, confidence, breakdown)
        alias = data.alias_label(domain)
        if alias:
            yield mk("alias_service", f"{alias} — {ALIAS_SENTENCE}", CONF_LIST,
                     {"list_match": CONF_LIST})
        base = local.split("+", 1)[0]
        if base in data.roles:
            yield mk("role_address", base, CONF_LIST, {"list_match": CONF_LIST})
        canonical = canonical_address(local, domain, data)
        if canonical:
            yield mk("canonical_address", canonical, CONF_LIST,
                     {"documented_provider_rule": CONF_LIST})
        guess = possible_username(local, domain, data)
        if guess:
            yield mk("possible_username", guess, CONF_USERNAME_GUESS,
                     {"derived_from_local_part": CONF_USERNAME_GUESS})

    # ----------------------------------------------------------------- http

    def _late(self, state: _Run) -> bool:
        return self._clock() - state.started > RUN_BUDGET_S

    def _get(self, url: str, ctx: "Context", state: _Run, max_bytes: int) -> Any:
        ctx.check_cancel()
        if state.requests >= MAX_REQUESTS:
            raise _Skip("plafond de requêtes")
        state.requests += 1
        return ctx.http_session.get(url, timeout=REQUEST_TIMEOUT_S,
                                    follow_redirects=False, max_bytes=max_bytes)

    def _refusals(self, resp: Any, url: str, ctx: "Context") -> None:
        """Quota ou blocage : communs a toutes les sources."""
        if _status(resp) == 429:
            raise _Skip("quota")
        reason = ctx.is_blocked(resp)
        if reason == BlockedReason.RATE_LIMIT:
            raise _Skip("quota")
        if reason is not None:
            raise Blocked(reason, detail=url.split("?", 1)[0])

    def _finding(self, ctx: "Context", resp: Any, *, site: str, url: str, field: str,
                 value: str, confidence: float, breakdown: dict[str, float],
                 basis: str = _PUBLIC) -> Finding:
        return Finding(
            site=site, url=url, field=field, value=value[:MAX_VALUE_LEN],
            confidence=confidence, source="", fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(bytes(resp.content or b"")),
            confidence_breakdown=breakdown, rgpd_basis=basis,
        )

    # -------------------------------------------------------------- sources

    def _libravatar(self, address: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = LIBRAVATAR_URL.format(digest=address_digest(address))
        resp = self._get(url, ctx, state, MAX_AVATAR_BYTES)
        self._refusals(resp, url, ctx)
        status = _status(resp)
        # 302 : Libravatar renvoie vers Gravatar (deja couvert ailleurs, et ce
        # n'est pas son image). 404 : aucune image. Dans les deux cas, rien.
        if 300 <= status < 400 or status in (404, 410):
            return []
        if status != 200:
            raise _Skip(f"réponse {status}")
        if not _header(resp, "content-type").lower().startswith("image/") or not resp.content:
            raise _Skip("réponse illisible")
        return [self._finding(
            ctx, resp, site=LIBRAVATAR_SITE, url=url, field="avatar_url", value=url,
            confidence=CONF_AVATAR,
            breakdown={"http_200_no_redirect": 0.5, "image_content": 0.35},
        )]

    def _github_quota(self, resp: Any) -> bool:
        # Quota par adresse IP epuise : lu AVANT le detecteur de blocage (un
        # 403 court passerait pour un mur). Trois formes documentees par
        # GitHub : compteur a zero, en-tete Retry-After (limite secondaire),
        # ou message JSON « rate limit ».
        if _status(resp) not in (403, 429):
            return False
        if _header(resp, "x-ratelimit-remaining") == "0" or _header(resp, "retry-after"):
            return True
        data = _json(resp)
        message = data.get("message") if isinstance(data, dict) else None
        return isinstance(message, str) and "rate limit" in message.lower()

    def _github(self, address: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = GITHUB_SEARCH_URL.format(address=quote(address, safe=""))
        resp = self._get(url, ctx, state, MAX_JSON_BYTES)
        if self._github_quota(resp):
            raise _Skip("quota")
        self._refusals(resp, url, ctx)
        if _status(resp) != 200:
            raise _Skip(f"réponse {_status(resp)}")
        data = _json(resp)
        items = data.get("items") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise _Skip("réponse illisible")
        first = items[0] if items else None
        login = first.get("login") if isinstance(first, dict) else None
        if not isinstance(login, str) or not _GITHUB_LOGIN_RE.match(login):
            return []
        confirmed = self._github_confirm(login, address, ctx, state)
        if confirmed is None:
            return []
        resp2, login2 = confirmed
        profile = GITHUB_PROFILE_URL.format(login=login2)
        breakdown = {"search_match": 0.3, "profile_shows_same_address": 0.6}
        return [
            self._finding(ctx, resp2, site=GITHUB_SITE, url=profile, field="profile_url",
                          value=profile, confidence=CONF_GITHUB, breakdown=breakdown),
            self._finding(ctx, resp2, site=GITHUB_SITE, url=profile, field="username",
                          value=login2, confidence=CONF_GITHUB, breakdown=breakdown),
        ]

    def _github_confirm(self, login: str, address: str, ctx: "Context",
                        state: _Run) -> Optional[tuple[Any, str]]:
        """Second appel : le profil montre-t-il la MEME adresse ? Sinon None,
        et la synthese dit « non confirmé, non affiché »."""
        note = "GitHub : non confirmé, non affiché"
        if self._late(state):
            state.notes.append(note + " (temps)")
            return None
        try:
            resp = self._get(GITHUB_USER_URL.format(login=login), ctx, state, MAX_JSON_BYTES)
        except ModuleCancelled:
            raise
        except (_Skip, ModuleError):
            state.notes.append(note)
            return None
        if self._github_quota(resp) or _status(resp) == 429:
            state.notes.append(note + " (quota)")
            return None
        data = _json(resp) if _status(resp) == 200 else None
        shown = data.get("email") if isinstance(data, dict) else None
        login2 = data.get("login") if isinstance(data, dict) else None
        if (not isinstance(shown, str) or shown.strip().lower() != address
                or not isinstance(login2, str) or login2.lower() != login.lower()
                or not _GITHUB_LOGIN_RE.match(login2)):
            state.notes.append(note)
            return None
        return resp, login2

    def _avatar_server(self, domain: str, ctx: "Context", state: _Run) -> list[Finding]:
        url = DNS_URL.format(name=quote(SRV_PREFIX + domain, safe="._-"))
        resp = self._get(url, ctx, state, MAX_JSON_BYTES)
        self._refusals(resp, url, ctx)
        if _status(resp) != 200:
            raise _Skip(f"réponse {_status(resp)}")
        data = _json(resp)
        if not isinstance(data, dict):
            raise _Skip("réponse illisible")
        rcode = data.get("Status")
        if rcode == 3:
            return []  # NXDOMAIN
        if rcode != 0:
            raise _Skip("réponse DNS en erreur")
        server = parse_srv(data)
        if not server:
            return []
        return [self._finding(
            ctx, resp, site=DNS_SITE, url=url, field="avatar_server", value=server,
            confidence=CONF_SRV, breakdown={"srv_record": CONF_SRV}, basis=_TECH,
        )]

    # ------------------------------------------------------------- synthese

    def _summary(self, state: _Run, ctx: "Context") -> Finding:
        now = ctx.now()
        asked, answered, skipped = state.asked, state.answered, len(state.skipped)
        parts = [
            f"{asked} source{'s' if asked > 1 else ''} interrogée{'s' if asked > 1 else ''}",
            f"{answered} réponse{'s' if answered > 1 else ''}",
        ]
        if skipped:
            parts.append(
                f"{skipped} ignorée{'s' if skipped > 1 else ''} ("
                + ", ".join(f"{reason} {label}" for label, reason in state.skipped) + ")")
        parts.extend(state.notes)
        value = now.strftime("%Y-%m-%d %H:%M UTC") + " — " + " · ".join(parts)
        return Finding(
            site=SLUG, url="", field="lookup_summary", value=value[:MAX_VALUE_LEN],
            confidence=CONF_SUMMARY, source="", fetched_at=now,
            raw_evidence=Finding.evidence_hash(value.encode("utf-8")),
            rgpd_basis=_TECH,
        )

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("email_footprint_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
