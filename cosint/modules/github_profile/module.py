"""GitHub Public User Profile — module par defaut kind `username`.

Interroge l'API REST publique et documentee de GitHub sans authentification
(limite publique : 60 requetes/heure/IP), en deux requetes au plus :

1. ``GET https://api.github.com/users/{login}`` : champs que le titulaire a
   choisi de rendre publics sur son profil ;
2. seulement si le profil existe (200 avec ``login`` texte et ``id`` entier,
   pas un booleen) et si ce 200 n'annonce pas un quota epuise,
   ``GET https://api.github.com/users/{login}/social_accounts`` : comptes
   sociaux que le titulaire a choisi d'afficher sur son profil (liens declares
   par lui, non verifies par GitHub). Aucun de ces liens n'est visite.

Le login du 2e appel est celui de la cible, valide et encode comme pour le
1er : aucune valeur renvoyee par GitHub n'entre dans une adresse. Les
resultats du profil sont emis AVANT le 2e appel : si celui-ci echoue, le
module finit en `degraded` et l'engine garde les resultats du profil.

Regles (cf. MODULE_SDK.md et la spec des modules par defaut)
-----------------------------------------------------------
- Reseau UNIQUEMENT via ctx.http_session (scope : api.github.com).
- GitHub signale la limite de debit primaire par 403 OU 429 avec
  ``X-RateLimit-Remaining: 0`` : ce cas est teste AVANT ctx.is_blocked() et
  leve TransientError("rate_limit", retry_after_s = X-RateLimit-Reset -
  maintenant), aux deux appels. Le texte reste exactement "rate_limit".
- Un 200 du profil avec ``X-RateLimit-Remaining: 0`` : le 2e appel serait
  refuse par GitHub ; il ne part pas, meme TransientError("rate_limit")
  apres les resultats du profil.
- 1er appel : tout autre 403 -> Blocked ; 404 -> aucun finding ; 5xx ->
  TransientError ; JSON invalide -> Degraded ; 200 sans profil -> rien.
- 2e appel : challenge ou autre 403 -> Degraded (pas Blocked : le profil a
  ete trouve) ; 404, liste vide ou reponse qui n'est pas une liste -> rien ;
  5xx -> TransientError ; JSON invalide -> Degraded.
- Aucun retry, sleep ni rotation d'UA cote module.
- Aucune donnee d'authentification n'est lue ni renvoyee.
"""
from __future__ import annotations

import json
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


API_BASE = "https://api.github.com/users/"
SOCIAL_SUFFIX = "/social_accounts"
SITE = "github.com"

# Delais : 10 s pour le profil, 5 s pour les comptes lies, budget de 20 s par
# cible (per_target_timeout_s). Le robots.txt d'api.github.com est lu avant la
# 1re requete d'un lancement (ROBOTS_TIMEOUT_S = 5 s dans core/http.py) : en
# temps normal 5 + 10 + 5 = 20 s, le budget tout juste, comme en 1.0.0
# (5 + 10 = 15 s). Ce n'est pas un plafond : chaque delai borne une etape
# (connexion, attente d'un bloc lu), pas la requete entiere. La borne reelle
# est le budget par cible : au-dela, le moteur abandonne le module (`error`)
# en gardant les resultats du profil deja sortis.
PROFILE_TIMEOUT_S = 10.0
SOCIAL_TIMEOUT_S = 5.0

# Nombre maximal de comptes lies restitues pour une cible (GitHub en affiche
# peu ; la borne protege le tableau d'une reponse anormale).
MAX_ACCOUNTS = 20
MAX_URL_LENGTH = 500

# Valeur que ``cosint module probe`` envoie toujours (MODULE_SDK.md §5.3). Le « _ » est
# interdit dans un login GitHub : run() la laisse passer telle quelle, sinon les sondes
# `hit` et `blocked` n'atteignent jamais la fixture. Hors sonde, GitHub repond 404.
PROBE_SENTINEL = "cosint_probe"
PUBLIC = "donnee publique volontairement publiee"
TECH = "metadonnee technique"

# Login GitHub : alphanumerique + tirets, 1 a 39 caracteres, pas de tiret initial.
# Le tiret bas reste refuse : les comptes « Enterprise Managed Users » (suffixe
# `_` + code court de l'entreprise) ne sont pas couverts, aux deux appels.
LOGIN_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
_X_HANDLE_RE = re.compile(r"^[A-Za-z0-9_]{1,50}$")
_EMAIL_RE = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,253}\.[^@\s]{1,63}$")
_GITHUB_HOSTS = {"github.com", "www.github.com"}

# --- comptes sociaux lies (2e appel)
_HANDLE_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$")
_PROVIDER_RE = re.compile(r"^[a-z0-9_-]{1,40}$")
# Etiquette d'hote : lettres/chiffres (IDN compris), tirets et tirets bas
# internes. Tout autre caractere (chevrons, guillemets...) ecarte le lien.
_HOST_LABEL_RE = re.compile(r"^[^\W_](?:[\w-]{0,61}[^\W_])?$")
# Caracteres interdits non encodes dans une adresse (RFC 3986) : un lien qui
# en contient n'a pas ete produit par un formulaire de profil normal.
_URL_FORBIDDEN = frozenset('<>"`{}|^' + chr(92))

# Fournisseurs a hote fixe : l'identifiant n'est extrait que si l'hote du lien
# est bien celui du fournisseur annonce.
_PROVIDER_HOSTS: dict[str, frozenset[str]] = {
    "twitter": frozenset({"twitter.com", "x.com"}),
    "instagram": frozenset({"instagram.com"}),
    "bluesky": frozenset({"bsky.app"}),
    "linkedin": frozenset({"linkedin.com"}),
    "facebook": frozenset({"facebook.com"}),
    "youtube": frozenset({"youtube.com"}),
    "twitch": frozenset({"twitch.tv"}),
    "reddit": frozenset({"reddit.com"}),
    "npm": frozenset({"npmjs.com"}),
}
# Fournisseurs federes : l'hote est celui de l'instance, donc libre.
_FEDERATED = frozenset({"mastodon", "hometown"})
# Premiers segments qui ne sont pas un identifiant de compte.
_NOT_A_HANDLE = frozenset({
    "profile.php", "people", "pages", "groups", "home", "intent", "share",
    "search", "explore", "i", "hashtag", "watch", "channel", "playlist",
})


def normalise_login(raw: object) -> Optional[str]:
    """Reduit la cible a un login GitHub valide, ou None.

    Accepte ``torvalds``, ``@torvalds``, ``github.com/torvalds`` et
    ``https://github.com/torvalds/...``. Tout le reste (espaces internes,
    caracteres hors [A-Za-z0-9-], longueur > 39, autre hote) -> None.
    """
    if not isinstance(raw, str):
        return None
    value = raw.strip()
    if not value:
        return None
    lowered = value.lower()
    if "://" in value or lowered.startswith(("github.com/", "www.github.com/")):
        try:
            parts = urlsplit(value if "://" in value else "https://" + value)
            host = (parts.hostname or "").lower()
        except ValueError:
            return None
        if host not in _GITHUB_HOSTS:
            return None
        segments = [s for s in parts.path.split("/") if s]
        if not segments:
            return None
        value = segments[0]
    if value.startswith("@"):
        value = value[1:]
    if not LOGIN_RE.fullmatch(value):
        return None
    return value


def _clean_text(value: Any, limit: int) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())
    return text[:limit] if text else None


def _website(blog: Any) -> Optional[str]:
    text = _clean_text(blog, 500)
    if text is None or " " in text:
        return None
    if "://" not in text:
        text = "https://" + text
    try:
        parts = urlsplit(text)
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        return None
    return text


def _count(value: Any) -> Optional[str]:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return None
    return str(value)


def _split_account_url(raw: Any) -> Optional[tuple[str, str, list[str]]]:
    """(url nettoyee, hote sans `www.`, segments du chemin) ou None.

    Seuls http/https sont retenus ; un lien avec espace, caractere de
    controle ou de formatage invisible (sens d'ecriture, largeur nulle),
    caractere interdit dans une adresse, informations d'identification ou
    hote mal forme est ecarte : la valeur vient d'un tiers et finit affichee
    sur le tableau.
    """
    if not isinstance(raw, str):
        return None
    url = raw.strip()
    if not url or len(url) > MAX_URL_LENGTH:
        return None
    if any(c.isspace() or not c.isprintable() or c in _URL_FORBIDDEN for c in url):
        return None
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        has_userinfo = parts.username is not None or parts.password is not None
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host or has_userinfo:
        return None
    if host.startswith("www."):
        host = host[4:]
    labels = host.split(".")
    if len(labels) < 2 or not all(_HOST_LABEL_RE.fullmatch(label) for label in labels):
        return None
    return url, host, [s for s in parts.path.split("/") if s]


def _provider(raw: Any) -> str:
    """Nom de fournisseur normalise ; `generic` si absent ou inattendu."""
    if isinstance(raw, str):
        value = raw.strip().lower()
        if _PROVIDER_RE.fullmatch(value):
            return value
    return "generic"


def extract_handle(provider: str, host: str, segments: list[str]) -> Optional[str]:
    """Identifiant du compte lu dans le chemin du lien, ou None.

    None des que la forme du lien n'est pas celle attendue pour le
    fournisseur : mieux vaut un lien seul qu'un identifiant invente.
    """
    candidate: Optional[str] = None
    if provider in _FEDERATED:
        if len(segments) == 1 and segments[0].startswith("@"):
            candidate = segments[0][1:]
        elif len(segments) == 2 and segments[0] == "users":
            candidate = segments[1]
    elif host not in _PROVIDER_HOSTS.get(provider, frozenset()):
        return None
    elif provider in ("twitter", "instagram", "twitch", "facebook"):
        if len(segments) == 1:
            candidate = segments[0].removeprefix("@")
    elif provider == "bluesky":
        if len(segments) == 2 and segments[0] == "profile":
            candidate = segments[1]
    elif provider == "linkedin":
        if len(segments) == 2 and segments[0] == "in":
            candidate = segments[1]
    elif provider == "reddit":
        if len(segments) == 2 and segments[0] in ("user", "u"):
            candidate = segments[1]
    elif provider == "youtube":
        if len(segments) == 1 and segments[0].startswith("@"):
            candidate = segments[0][1:]
        elif len(segments) == 2 and segments[0] in ("user", "c"):
            candidate = segments[1]
    elif provider == "npm":
        if len(segments) == 1 and segments[0].startswith("~"):
            candidate = segments[0][1:]
    if candidate is None or candidate.lower() in _NOT_A_HANDLE:
        return None
    if not _HANDLE_RE.fullmatch(candidate):
        return None
    return candidate


def _rate_limit_wait(headers: Any, now_ts: float) -> float:
    try:
        reset = int(str(headers.get("X-RateLimit-Reset")))
    except (TypeError, ValueError):
        return 60.0
    return float(max(1, int(reset - now_ts)))


def _retry_after(raw: object) -> float:
    try:
        return max(1.0, float(str(raw)))
    except (TypeError, ValueError):
        return 60.0


def _raise_if_rate_limited(status: int, headers: Any, ctx: "Context") -> None:
    """403/429 de limite de debit GitHub -> TransientError("rate_limit").

    Le texte reste exactement "rate_limit" : l'interface le reconnait. Teste
    AVANT ctx.is_blocked(), aux deux appels.
    """
    if status not in (403, 429):
        return
    if str(headers.get("X-RateLimit-Remaining", "")).strip() == "0":
        raise TransientError(
            "rate_limit",
            retry_after_s=_rate_limit_wait(headers, ctx.now().timestamp()),
        )
    # Limite secondaire documentee par GitHub : Retry-After present.
    if status == 429 or headers.get("Retry-After") is not None:
        raise TransientError(
            "rate_limit",
            retry_after_s=_retry_after(headers.get("Retry-After")),
        )


class Module(BaseModule):
    """Connecteur username -> profil public GitHub et comptes sociaux lies."""

    MANIFEST = "manifest.yaml"

    def setup(self, ctx: "Context") -> None:
        self._log = ctx.logger.bind(scope="init", module="github_profile")

    def probe(self, ctx: "Context") -> ModuleStatus:
        # Pas de requete : la limite publique (60/h) est reservee aux lookups.
        return ModuleStatus.OK

    def run(self, target: "Target", ctx: "Context") -> Iterator[Finding]:
        ctx.check_cancel()
        if isinstance(target.value, str) and target.value.strip() == PROBE_SENTINEL:
            login: Optional[str] = PROBE_SENTINEL
        else:
            login = normalise_login(target.value)
        if login is None:
            return
        url = API_BASE + quote(login, safe="")
        resp = ctx.http_session.get(url, timeout=PROFILE_TIMEOUT_S)
        ctx.check_cancel()

        status = resp.status_code

        # 1. Limite de debit GitHub (403 ou 429) AVANT la detection de blocage.
        _raise_if_rate_limited(status, resp.headers, ctx)

        # 2. WAF / challenge / mur 403.
        reason = ctx.is_blocked(resp)
        if reason is not None:
            raise Blocked(reason, detail=url)
        if status == 403:
            raise Blocked(BlockedReason.WALL_403, detail=url)

        if status == 404:
            return
        if 500 <= status <= 599:
            raise TransientError(f"upstream {status} on {url}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status}")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            raise Degraded(f"json invalide: {exc}") from exc

        # Soft-404 : 200 sans profil exploitable. Un booleen n'est pas un id
        # (bool est une sous-classe de int) : il commanderait une 2e requete.
        uid = data.get("id") if isinstance(data, dict) else None
        if not isinstance(data, dict) or not isinstance(data.get("login"), str) \
                or isinstance(uid, bool) or not isinstance(uid, int):
            return

        # Resultats du profil emis AVANT le 2e appel : l'engine les garde si
        # celui-ci echoue (quota, blocage, 5xx, JSON invalide, delai).
        yield from self._parse(data, Finding.evidence_hash(resp.content), ctx)

        # 3. Comptes sociaux lies : seulement quand le profil existe. Adresse
        # du 1er appel (login de la cible, valide et encode), jamais data["login"].
        ctx.check_cancel()
        # Quota epuise par le 1er appel : GitHub refuserait le 2e, il ne part
        # pas (aucune requete pendant la limite). Texte exact "rate_limit".
        if str(resp.headers.get("X-RateLimit-Remaining", "")).strip() == "0":
            raise TransientError(
                "rate_limit",
                retry_after_s=_rate_limit_wait(resp.headers, ctx.now().timestamp()),
            )
        yield from self._social(url + SOCIAL_SUFFIX, ctx)

    def _social(self, url: str, ctx: "Context") -> Iterator[Finding]:
        """2e appel : comptes sociaux que le titulaire affiche sur son profil."""
        resp = ctx.http_session.get(url, timeout=SOCIAL_TIMEOUT_S)
        ctx.check_cancel()

        status = resp.status_code

        # 1. Quota : meme regle qu'au 1er appel, texte exact "rate_limit"
        # (l'interface affiche alors un resultat partiel, quota GitHub atteint).
        _raise_if_rate_limited(status, resp.headers, ctx)

        # 2. Challenge ou autre 403 : Degraded, pas Blocked. Le profil a ete
        # trouve : « bloque par le site » serait faux pour l'utilisateur.
        reason = ctx.is_blocked(resp)
        if reason is None and status == 403:
            reason = BlockedReason.WALL_403
        if reason is not None:
            ctx.logger.warning("github_blocked", reason=reason.value, step="social_accounts")
            raise Degraded(f"social_accounts: blocked ({reason.value})")

        if status == 404:
            return
        if 500 <= status <= 599:
            raise TransientError(f"upstream {status} on {url}", retry_after_s=2.0)
        if status != 200:
            raise TransientError(f"status inattendu {status} (social_accounts)")

        try:
            data = json.loads(resp.text)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
            raise Degraded(f"json invalide (social_accounts): {exc}") from exc

        # Compte sans lien (liste vide) ou 200 d'une autre forme : rien a dire.
        if not isinstance(data, list) or not data:
            return

        yield from self._parse_social(data, Finding.evidence_hash(resp.content), ctx)

    # ------------------------------------------------------------ parsing

    def _parse(self, data: dict, evidence: str, ctx: "Context") -> Iterator[Finding]:
        now = ctx.now()
        login = str(data["login"])
        profile_url = data.get("html_url")
        if not (isinstance(profile_url, str) and profile_url.startswith("https://github.com/")):
            profile_url = f"https://github.com/{quote(login, safe='')}"

        def mk(field: str, value: str, conf: float, signal: str,
               *, site: str = SITE, url: str = profile_url,
               basis: str = PUBLIC) -> Finding:
            return Finding(
                site=site,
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

        yield mk("profile_url", profile_url, 0.95, "login_and_id_present")
        yield mk("username", login, 0.95, "login_echoed")

        name = _clean_text(data.get("name"), 200)
        if name:
            yield mk("name", name, 0.80, "field_present")

        avatar = data.get("avatar_url")
        if isinstance(avatar, str) and avatar.startswith("https://"):
            yield mk("avatar_url", avatar, 0.90, "field_present")

        website = _website(data.get("blog"))
        if website:
            yield mk("website", website, 0.80, "field_present")

        email = _clean_text(data.get("email"), 320)
        if email and _EMAIL_RE.fullmatch(email):
            yield mk("email", email, 0.85, "public_profile_email")

        twitter = _clean_text(data.get("twitter_username"), 60)
        if twitter:
            twitter = twitter.lstrip("@")
            if _X_HANDLE_RE.fullmatch(twitter):
                yield mk("username", twitter, 0.70, "linked_account",
                         site="x.com", url=f"https://x.com/{twitter}")

        company = _clean_text(data.get("company"), 200)
        if company:
            company = company.lstrip("@").strip()
            if company:
                yield mk("company", company, 0.65, "field_present")

        location = _clean_text(data.get("location"), 200)
        if location:
            yield mk("location", location, 0.60, "field_present")

        bio = _clean_text(data.get("bio"), 500)
        if bio:
            yield mk("bio", bio, 0.60, "field_present")

        created = data.get("created_at")
        if isinstance(created, str) and created.strip():
            yield mk("created_at", created.strip()[:40], 0.90, "field_present", basis=TECH)

        repos = _count(data.get("public_repos"))
        if repos is not None:
            yield mk("public_repos", repos, 0.90, "field_present", basis=TECH)

        followers = _count(data.get("followers"))
        if followers is not None:
            yield mk("followers_count", followers, 0.90, "field_present", basis=TECH)

    def _parse_social(self, data: list, evidence: str, ctx: "Context") -> Iterator[Finding]:
        """Comptes lies : `site` = hote du lien (sans `www.`), `url` = le lien."""
        now = ctx.now()

        def mk(field: str, value: str, conf: float, signal: str,
               *, site: str, url: str) -> Finding:
            return Finding(
                site=site,
                url=url,
                field=field,
                value=value,
                confidence=conf,
                source="",
                fetched_at=now,
                raw_evidence=evidence,
                confidence_breakdown={"api_200": 0.5, signal: round(conf - 0.5, 2)},
                rgpd_basis=PUBLIC,
            )

        seen: set[str] = set()
        kept = 0
        for entry in data:
            if kept >= MAX_ACCOUNTS:
                break
            if not isinstance(entry, dict):
                continue
            split = _split_account_url(entry.get("url"))
            if split is None:
                continue
            account_url, host, segments = split
            if account_url in seen:
                continue
            seen.add(account_url)
            kept += 1

            provider = _provider(entry.get("provider"))
            handle = extract_handle(provider, host, segments)
            if handle is not None:
                yield mk("profile_url", account_url, 0.85, "linked_account",
                         site=host, url=account_url)
                # Champ detail (`account_handle`) range sur la fiche du compte :
                # un noeud « identifiant » de plus par compte doublait le nombre
                # de fiches creees sans rien apprendre de plus.
                yield mk("account_handle", handle, 0.75, "handle_in_url",
                         site=host, url=account_url)
            else:
                # Lien libre ou forme inconnue : le lien seul, confiance moindre.
                yield mk("profile_url", account_url, 0.60, "linked_url",
                         site=host, url=account_url)

    def on_blocked(self, reason: "BlockedReason", ctx: "Context") -> None:
        ctx.logger.warning("github_blocked", reason=reason.value)

    def teardown(self, ctx: "Context") -> None:
        return None

    def selftest(self, ctx: "ProbeContext") -> ModuleStatus:
        return super().selftest(ctx)
