"""npm package maintainer — module du Market, kind `username`.

Interroge l'API de recherche publique et documentee du registre npm
``GET https://registry.npmjs.org/-/v1/search?text=maintainer:{user}&size=20``
sans authentification et restitue ce que le mainteneur publie avec ses
paquets : identifiant, adresse e-mail publique, paquets et depots GitHub.

Regles (cf. MODULE_SDK.md)
--------------------------
- Reseau UNIQUEMENT via ctx.http_session (scope : registry.npmjs.org), une
  seule requete par cible, taille de page fixe.
- La recherche npm est textuelle : AUCUN finding n'est emis tant que
  l'identifiant exact (sans tenir compte de la casse) n'apparait pas dans une
  entree ``maintainers`` ou ``publisher`` d'un paquet renvoye.
- Une cible qui n'est pas un identifiant npm plausible (adresse e-mail, phrase,
  URL d'un autre site...) ne declenche aucune requete : resultat vide.
- 429 -> TransientError ; challenge / mur 403 -> Blocked ; 404 -> aucun
  finding ; 5xx -> TransientError ; JSON invalide -> Degraded.
- Aucun retry, sleep ni rotation d'UA cote module.
"""
from __future__ import annotations

import json
import math
import re
from typing import TYPE_CHECKING, Any, Iterator, Optional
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


SEARCH_URL = "https://registry.npmjs.org/-/v1/search"
PAGE_SIZE = 20
SITE = "npmjs.com"
PROFILE_BASE = "https://www.npmjs.com/~"
PACKAGE_BASE = "https://www.npmjs.com/package/"
PUBLIC = "donnee publique volontairement publiee"
TECH = "metadonnee technique"

MAX_EMAILS = 3
MAX_PACKAGES = 5
MAX_REPOSITORIES = 3
MAX_RETRY_AFTER_S = 3600.0

# Identifiant npm : minuscules, chiffres, tiret, point, tiret bas (comptes
# anciens), 1 a 64 caracteres, premier caractere alphanumerique. Les deux
# points et les espaces sont exclus : ils changeraient le sens de la requete.
USER_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
_EMAIL_RE = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,253}\.[^@\s]{1,63}$")
# Nom de paquet npm, avec portee facultative ; les majuscules existent encore
# sur d'anciens paquets.
_PACKAGE_RE = re.compile(r"^(?:@[A-Za-z0-9~][A-Za-z0-9._~-]*/)?[A-Za-z0-9~][A-Za-z0-9._~-]*$")
_REPO_PART_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_NPM_HOSTS = {"npmjs.com", "www.npmjs.com"}
_GITHUB_HOSTS = {"github.com", "www.github.com"}


def normalise_user(raw: object) -> Optional[str]:
    """Reduit la cible a un identifiant npm en minuscules, ou None.

    Accepte ``jdoe``, ``@jdoe``, ``~jdoe``, ``npmjs.com/~jdoe`` et
    ``https://www.npmjs.com/~jdoe``. Tout le reste (adresse e-mail, espaces
    internes, autre hote, page de paquet) -> None.
    """
    if not isinstance(raw, str):
        return None
    value = raw.strip()
    # ASCII uniquement : la mise en minuscules replierait sinon certains
    # caracteres Unicode (signe kelvin...) sur une lettre latine.
    if not value or len(value) > 300 or not value.isascii():
        return None
    lowered = value.lower()
    if "://" in value or lowered.startswith(("npmjs.com/", "www.npmjs.com/")):
        try:
            parts = urlsplit(value if "://" in value else "https://" + value)
            host = (parts.hostname or "").lower()
        except ValueError:
            return None
        if parts.scheme.lower() not in ("http", "https") or host not in _NPM_HOSTS:
            return None
        segments = [s for s in parts.path.split("/") if s]
        if not segments or not segments[0].startswith("~"):
            return None
        value = segments[0]
    if value[:1] in ("@", "~"):
        value = value[1:]
    value = value.lower()
    if not USER_RE.fullmatch(value):
        return None
    return value


def _clean_text(value: Any, limit: int) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())
    if not text or len(text) > limit:
        return None
    return text


def _people(package: dict) -> Iterator[dict]:
    """Entrees ``maintainers`` puis ``publisher`` d'un paquet."""
    maintainers = package.get("maintainers")
    if isinstance(maintainers, list):
        for entry in maintainers:
            if isinstance(entry, dict):
                yield entry
    publisher = package.get("publisher")
    if isinstance(publisher, dict):
        yield publisher


def _github_repository(links: Any) -> Optional[str]:
    """``links.repository`` ramene a ``https://github.com/<proprietaire>/<depot>``."""
    if not isinstance(links, dict):
        return None
    text = _clean_text(links.get("repository"), 300)
    if text is None or " " in text:
        return None
    if text.startswith("git+"):
        text = text[4:]
    try:
        parts = urlsplit(text)
        host = (parts.hostname or "").lower()
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https", "git", "ssh") or host not in _GITHUB_HOSTS:
        return None
    segments = [s for s in parts.path.split("/") if s]
    if len(segments) < 2:
        return None
    owner, repo = segments[0], segments[1]
    if repo.endswith(".git"):
        repo = repo[:-4]
    if not _REPO_PART_RE.fullmatch(owner) or not _REPO_PART_RE.fullmatch(repo):
        return None
    if owner.startswith(".") or repo.startswith("."):
        return None
    return f"https://github.com/{owner}/{repo}"


def _retry_after(raw: object) -> float:
    try:
        delay = float(str(raw))
    except (TypeError, ValueError):
        return 60.0
    if not math.isfinite(delay):
        return 60.0
    return min(MAX_RETRY_AFTER_S, max(1.0, delay))


def _append_unique(items: list[str], value: str, limit: int) -> None:
    if len(items) < limit and value.lower() not in {i.lower() for i in items}:
        items.append(value)


class Module(BaseModule):
    """Connecteur username -> mainteneur de paquets npm."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", module="npm_maintainer")

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de requete : le registre n'est sollicite que pour un lookup.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        user = normalise_user(target.value)
        if user is None:
            return
        url = f"{SEARCH_URL}?text=maintainer:{quote(user, safe='')}&size={PAGE_SIZE}"
        resp = ctx.http_session.get(url, timeout=10.0)
        ctx.check_cancel()

        status = resp.status_code

        # 1. Limite de debit : jamais de nouvel essai cote module.
        if status == 429:
            raise TransientError(
                "rate_limit",
                retry_after_s=_retry_after(resp.headers.get("Retry-After")),
            )

        # 2. WAF / challenge / mur 403.
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=SEARCH_URL)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=SEARCH_URL)

        if status == 404:
            return
        if 500 <= status <= 599:
            raise TransientError(f"upstream {status} on {SEARCH_URL}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        if not isinstance(data, dict) or not isinstance(data.get("objects"), list):
            return

        yield from self._parse(data, user, Finding.evidence_hash(resp.content), ctx)

    # ------------------------------------------------------------ parsing

    def _parse(self, data: dict, user: str, evidence: str,
               ctx: "Context") -> Iterator[Finding]:
        spelled: Optional[str] = None       # identifiant tel que le registre l'ecrit
        emails: list[str] = []
        packages: list[str] = []
        repositories: list[str] = []
        matched = 0

        for obj in data["objects"]:
            package = obj.get("package") if isinstance(obj, dict) else None
            if not isinstance(package, dict):
                continue
            mine = False
            for person in _people(package):
                name = person.get("username")
                if (not isinstance(name, str) or not name.isascii()
                        or name.strip().lower() != user):
                    continue
                mine = True
                if spelled is None:
                    spelled = name.strip()
                email = _clean_text(person.get("email"), 254)
                if email and _EMAIL_RE.fullmatch(email):
                    _append_unique(emails, email, MAX_EMAILS)
            if not mine:
                continue  # resultat de la recherche textuelle sans lien exact
            matched += 1
            pkg_name = _clean_text(package.get("name"), 214)
            if pkg_name and _PACKAGE_RE.fullmatch(pkg_name):
                _append_unique(packages, pkg_name, MAX_PACKAGES)
            repo = _github_repository(package.get("links"))
            if repo:
                _append_unique(repositories, repo, MAX_REPOSITORIES)

        if spelled is None or not USER_RE.fullmatch(spelled.lower()):
            return

        now = ctx.now()
        profile_url = PROFILE_BASE + quote(user, safe="")

        def mk(field: str, value: str, conf: float, signal: str,
               *, url: str = profile_url, basis: str = PUBLIC) -> Finding:
            return Finding(
                site=SITE,
                url=url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.5, signal: round(conf - 0.5, 2)},
                rgpd_basis=basis,
            )

        yield mk("profile_url", profile_url, 0.85, "exact_maintainer_match")
        yield mk("username", spelled, 0.95, "exact_maintainer_match")
        for email in emails:
            yield mk("email", email, 0.85, "maintainer_public_email")

        total = data.get("total")
        if isinstance(total, int) and not isinstance(total, bool) and total >= matched:
            yield mk("package_count", str(total), 0.80, "search_total", basis=TECH)

        for pkg_name in packages:
            yield mk("package", pkg_name, 0.90, "maintainer_of_package",
                     url=PACKAGE_BASE + quote(pkg_name, safe="@/"))
        if repositories:
            # UNE ligne de detail, pas une entite par depot : un depot appartient
            # souvent a une organisation, pas au mainteneur.
            yield mk("repositories", ", ".join(repositories), 0.70, "package_repository_link")

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("npm_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
