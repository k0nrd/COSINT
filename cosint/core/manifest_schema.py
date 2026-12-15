"""core/manifest_schema.py — ModuleManifest (pydantic v2 strict).

Phase 1 du pipeline d'admission : parse YAML (SafeLoader) + validation.
Jamais d'I/O ici. Frozen apres validation ; archivable sous
~/.cache/universal-lookup/manifests/<sha>/manifest.yaml.
"""
from __future__ import annotations

import re
from datetime import datetime
from enum import Enum
from typing import Annotated, Any, Literal
from urllib.parse import urlparse

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    HttpUrl,
    StringConstraints,
    field_validator,
    model_validator,
)


# ----------------------------------------------------------------- regexes

SLUG_RE = re.compile(r"^[a-z0-9_]{3,40}$")
SEMVER_PATTERN = (
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-([0-9A-Za-z\-\.]+))?"
    r"(?:\+([0-9A-Za-z\-\.]+))?$"
)
Semver = Annotated[str, StringConstraints(pattern=SEMVER_PATTERN)]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{3,40}$")]

# Nom d'hote nu de scope.domains : labels ASCII minuscules (lettres, chiffres,
# tiret interieur) separes par des points, 253 caracteres au plus. Le client
# HTTP compare l'hote de l'URL, mis en minuscules, a cette liste par egalite
# stricte : une entree avec majuscule, port, accolade, joker ou point final ne
# pourrait de toute facon jamais correspondre.
_HOST_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HOST_RE = re.compile(rf"^(?=.{{1,253}}$){_HOST_LABEL}(?:\.{_HOST_LABEL})*$")
# Dernier label purement numerique ou hexadecimal (`0x…`) : adresse IP ecrite
# en clair ou deguisee (`93.184.216.34`, `1572395042`, `0x5db8d822`, `127.1`).
# Le resolveur systeme l'accepte comme adresse, alors que le client HTTP ne
# reconnait que la forme a quatre nombres : ce n'est pas un nom d'hote.
_NUMERIC_TLD_RE = re.compile(r"(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$")


def is_bare_host(value: object) -> bool:
    """Vrai pour un nom d'hote nu acceptable dans scope.domains."""
    return (isinstance(value, str) and HOST_RE.fullmatch(value) is not None
            and _NUMERIC_TLD_RE.search(value) is None)

# Seuil a partir duquel un manifeste doit declarer opsec_notice (nombre d'hotes
# de scope.domains).
OPSEC_NOTICE_MIN_HOSTS = 10
_VPN_WORD_RE = re.compile(r"\bVPN\b", re.IGNORECASE)

# Plafonds de data_license et de chaque langue de data_attribution (memes
# valeurs que l'index du Market : cli/market_index.py).
DATA_LICENSE_MAX_LENGTH = 64
DATA_ATTRIBUTION_MAX_LENGTH = 500


# ------------------------------------------------------------------- enums

class Kind(str, Enum):
    USERNAME = "username"
    EMAIL = "email"
    BREACH = "breach"
    SOCIAL = "social"
    DOMAIN = "domain"
    PHONE = "phone"
    IMAGE = "image"
    META = "meta"


class PIILevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    # HIGH toujours refuse (_pii_high_gate) : la valeur reste dans l'enum pour
    # que le refus dise pourquoi.
    HIGH = "high"


class GDPRBasis(str, Enum):
    LEGITIMATE_INTEREST = "legitimate_interest"
    CONSENT = "consent"
    NOT_APPLICABLE = "not_applicable"


class AuthMode(str, Enum):
    NONE = "none"
    COOKIE_OPTIONAL = "cookie-optional"
    API_KEY_OPTIONAL = "api-key-optional"
    # REQUIRED toujours refuse (_authenticated_surface_gate) : la valeur reste
    # dans l'enum pour que le refus dise pourquoi.
    REQUIRED = "required"


class Backoff(str, Enum):
    EXPONENTIAL = "exponential"
    LINEAR = "linear"
    FIXED = "fixed"


class RobotsPolicy(str, Enum):
    STRICT = "strict"
    ADVISORY = "advisory"


class TrustTier(str, Enum):
    """Tier de confiance assigne au module.

    - BUNDLED         : fourni avec le projet, audite, acces robots_override possible.
    - COMMUNITY_SIGNED: tiers signe par cle connue (publisher trust store).
    - COMMUNITY       : tiers non signe, gates defensifs stricts.
    - LOCAL           : dev local (pas de signature requise).
    """

    BUNDLED = "bundled"
    COMMUNITY_SIGNED = "community_signed"
    COMMUNITY = "community"
    LOCAL = "local"


SPDX_ALLOWED: frozenset[str] = frozenset({
    "MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0",
    "LGPL-3.0-only", "LGPL-3.0-or-later",
    "GPL-3.0-only", "GPL-3.0-or-later",
    "AGPL-3.0-only", "AGPL-3.0-or-later",
    "Unlicense", "CC0-1.0",
})


# ---------------------------------------------------------- sub-objects

class _Strict(BaseModel):
    # cosint v2 : strict=True refuse les enums YAML-parse (strings). On garde
    # extra='forbid' + frozen=True qui donnent les memes garanties de surface
    # sans casser la coercion string->Enum pour les manifests charges via
    # yaml.SafeLoader.
    model_config = ConfigDict(strict=False, extra="forbid", frozen=True)


class Author(_Strict):
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    # v0.3 : email OU url de contact (au moins un des deux).
    email: EmailStr | None = None
    url: HttpUrl | None = None

    @model_validator(mode="after")
    def _contact_present(self) -> "Author":
        if self.email is None and self.url is None:
            raise ValueError("author: email ou url de contact obligatoire")
        return self


class Scope(_Strict):
    # cosint v2 : passage de max_length=32 a 2000 pour autoriser les modules
    # fanout (WhatsMyName-backed = 692 sites) tout en gardant une borne dure.
    domains: Annotated[list[str], Field(min_length=1, max_length=2000)]
    auth: AuthMode = AuthMode.NONE
    reads_only: Literal[True] = True

    @field_validator("domains")
    @classmethod
    def _no_wildcards(cls, v: list[str]) -> list[str]:
        """Chaque entree est un nom d'hote nu, ecrit en minuscules : ni joker,
        ni chemin, ni port, ni gabarit (`{account}.blogspot.com`), ni schema,
        ni adresse IP (meme ecrite comme un entier ou en hexadecimal)."""
        for d in v:
            if not is_bare_host(d):
                raise ValueError(
                    f"scope.domains['{d}']: bare host attendu (nom d'hote nu en "
                    f"minuscules, sans joker, gabarit, port ni chemin)"
                )
        return v


class Rate(_Strict):
    per_domain_rps: Annotated[float, Field(gt=0.0, le=2.0)]
    burst: Annotated[int, Field(ge=1, le=5)]
    backoff_on_429: Backoff = Backoff.EXPONENTIAL
    # D11 : wall-clock budget per-target, enforced engine-side.
    per_target_timeout_s: Annotated[int, Field(ge=1, le=60)] = 15


class BlockedSignals(_Strict):
    http_status: list[int] = Field(default_factory=list)
    body_markers: list[str] = Field(default_factory=list)
    headers_contains: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _at_least_one(self) -> "BlockedSignals":
        if not (self.http_status or self.body_markers or self.headers_contains):
            raise ValueError(
                "blocked_signals: declarer au moins http_status, body_markers "
                "ou headers_contains"
            )
        return self


class ProbeFixtures(_Strict):
    hit: Annotated[str, StringConstraints(min_length=1)]
    miss: Annotated[str, StringConstraints(min_length=1)]
    blocked: Annotated[str, StringConstraints(min_length=1)]
    # D17 : soft_404 obligatoire pour les modules susceptibles de soft-miss.
    soft_404: str | None = None
    # Contre-verification : pendant la sonde `hit`, une requete dont l'URL ne
    # contient pas la cible de la sonde recoit la fixture `miss`. Sans cela, un
    # module qui recontrole chaque resultat avec un nom tire au hasard
    # « trouverait » aussi ce nom et annulerait tous ses resultats.
    canary_miss: bool = False


class LegalBlock(_Strict):
    tos_url: HttpUrl
    robots_checked_at: datetime
    robots_policy: RobotsPolicy = RobotsPolicy.STRICT
    robots_exceptions: list[str] = Field(default_factory=list)
    data_categories: Annotated[list[str], Field(min_length=1)]
    pii_level: PIILevel = PIILevel.LOW
    gdpr_lawful_basis: GDPRBasis = GDPRBasis.LEGITIMATE_INTEREST
    retention_hint_days: Annotated[int, Field(ge=1, le=365)] = 30


# ------------------------------------------------------------------ root

class ModuleManifest(_Strict):
    """Source de verite du contrat tiers. Gele apres validation."""

    # identite
    api_version: Semver
    slug: Slug
    kind: Kind
    version: Semver
    name: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    # v0.3 : description courte affichee par l'application (optionnelle).
    description: Annotated[str, StringConstraints(max_length=500)] = ""
    license: str
    author: Author

    # surface
    targets: Annotated[list[Kind], Field(min_length=1)]
    scope: Scope
    rate: Rate

    # legal
    legal_notice: dict[str, str]
    legal: LegalBlock
    data_sources: Annotated[list[HttpUrl], Field(min_length=1, max_length=32)]

    # defense
    blocked_signals: BlockedSignals
    probe: ProbeFixtures

    # PII gate
    pii_classes: Annotated[list[str], Field(max_length=32)] = Field(default_factory=list)

    # D06 + D08 : allowlists cote capability gates
    config_schema: Annotated[list[str], Field(max_length=32)] = Field(default_factory=list)
    log_fields: Annotated[list[str], Field(max_length=16)] = Field(default_factory=list)

    # registry-managed / optional
    trust_tier: TrustTier = TrustTier.LOCAL
    signature: str | None = None
    entrypoint: str | None = None
    deprecated: bool = False
    deprecated_reason: str | None = None
    replaced_by: str | None = None
    depends_on: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    dependencies: Annotated[list[str], Field(max_length=32)] = Field(default_factory=list)
    python_requires: str | None = None
    robots_override: bool = False

    # Avertissement OPSEC (adresse IP visible / VPN) : obligatoire a partir de
    # OPSEC_NOTICE_MIN_HOSTS hotes ; s'il est pose, chaque langue de
    # legal_notice doit nommer le VPN.
    opsec_notice: bool = False
    # Module qui n'envoie aucune requete : le linter refuse toute reference a
    # http_session dans son code. Incompatible avec opsec_notice.
    offline: bool = False

    # Donnees TIERCES embarquees avec le module (dossier data/) : leur licence
    # et l'attribution qu'elle demande, recopiees dans l'index du Market pour
    # les modules livres. `license` (plus haut) reste la licence du CODE.
    data_license: str | None = None
    data_attribution: dict[str, str] | None = None

    # runtime: async (ctx.http) ou sync (asyncio.to_thread cote engine)
    runtime: Literal["async", "sync"] = "async"

    # ------------------- validators

    @field_validator("trust_tier", mode="before")
    @classmethod
    def _tier_retire(cls, v: Any) -> Any:
        """Tier retire : message en francais a la place de l'erreur d'enum de
        pydantic (affichee telle quelle dans les problemes d'un module refuse).
        La cle de son ancien profil est refusee par extra='forbid'."""
        if v == "offensive":
            raise ValueError(
                "trust_tier 'offensive' n'existe plus : ce moteur n'execute "
                "aucun module de contournement"
            )
        return v

    @field_validator("license")
    @classmethod
    def _spdx_allowed(cls, v: str) -> str:
        if v not in SPDX_ALLOWED:
            raise ValueError(
                f"license {v!r} hors allowlist SPDX v1 ({sorted(SPDX_ALLOWED)})"
            )
        return v

    @field_validator("api_version")
    @classmethod
    def _api_window(cls, v: str) -> str:
        if not v.startswith("1."):
            raise ValueError(f"api_version {v!r} hors fenetre supportee 1.x")
        return v

    @field_validator("targets")
    @classmethod
    def _targets_unique(cls, v: list[Kind]) -> list[Kind]:
        if len(set(v)) != len(v):
            raise ValueError("targets: doublons interdits")
        return v

    @field_validator("legal_notice")
    @classmethod
    def _bilingual(cls, v: dict[str, str]) -> dict[str, str]:
        if {"fr", "en"} - set(v):
            raise ValueError("legal_notice doit contenir 'fr' ET 'en'")
        for lang, text in v.items():
            if not isinstance(text, str) or len(text.strip()) < 50:
                raise ValueError(
                    f"legal_notice.{lang}: minimum 50 chars non-vides"
                )
        return v

    @field_validator("data_license")
    @classmethod
    def _data_license_line(cls, v: str | None) -> str | None:
        """Nom ou identifiant libre, PAS controle contre SPDX_ALLOWED : cette
        liste dit quelles licences de code un module peut porter, et une
        licence de donnees n'a pas toujours d'identifiant SPDX."""
        if v is not None and (not v or v != v.strip() or len(v.splitlines()) > 1
                              or len(v) > DATA_LICENSE_MAX_LENGTH):
            raise ValueError(
                f"data_license: une ligne non vide, sans espace en bordure, "
                f"{DATA_LICENSE_MAX_LENGTH} caracteres au plus"
            )
        return v

    @field_validator("data_attribution")
    @classmethod
    def _attribution_bilingual(cls, v: dict[str, str] | None) -> dict[str, str] | None:
        if v is None:
            return v
        if {"fr", "en"} - set(v):
            raise ValueError("data_attribution doit contenir 'fr' ET 'en'")
        for lang, text in v.items():
            if not text.strip() or len(text) > DATA_ATTRIBUTION_MAX_LENGTH:
                raise ValueError(
                    f"data_attribution.{lang}: texte non vide de "
                    f"{DATA_ATTRIBUTION_MAX_LENGTH} caracteres au plus"
                )
        return v

    @field_validator("dependencies")
    @classmethod
    def _no_banned_deps(cls, v: list[str]) -> list[str]:
        banned = {"requests", "urllib3"}
        for spec in v:
            name = re.split(r"[\s<>=!~;\[]", spec, maxsplit=1)[0].lower()
            if name in banned:
                raise ValueError(
                    f"dependencies: {name!r} interdit (utiliser ctx.http_session)"
                )
        return v

    # ----------------- model validators (D02, D23 policy)

    @model_validator(mode="after")
    def _data_sources_match_scope(self) -> "ModuleManifest":
        """D02 : chaque host de scope.domains doit etre couvert par
        data_sources OU legal.tos_url. Defense anti weaponisation.

        cosint v2 : exemption pour les modules fanout bundled (ex:
        username_fanout sur 664 sites via WhatsMyName). L'audit par-host est
        reporte sur le dataset source (ici WhatsMyName, CC BY-SA 4.0, lui-meme
        audite upstream). Seul le tier bundled beneficie de cette exemption, et elle
        n'est active qu'au-dela de 50 domaines (seuil arbitraire : les
        modules a petit scope restent soumis a la regle stricte).
        """
        if (self.trust_tier == TrustTier.BUNDLED
                and len(self.scope.domains) > 50):
            return self
        sources = {urlparse(str(u)).hostname for u in self.data_sources}
        sources.add(urlparse(str(self.legal.tos_url)).hostname)
        for d in self.scope.domains:
            if d not in sources:
                raise ValueError(
                    f"scope.domains['{d}'] n'est documente ni dans data_sources "
                    f"ni dans legal.tos_url. Chaque host du scope doit avoir "
                    f"une source publique associee."
                )
        return self

    @model_validator(mode="after")
    def _phone_image_policy(self) -> "ModuleManifest":
        if Kind.PHONE in self.targets and self.scope.auth != AuthMode.NONE:
            raise ValueError("phone + scope.auth != none refuse")
        if Kind.IMAGE in self.targets:
            banned_tokens = ("reverse", "image_search", "visual_lens")
            hay = f"{self.slug} {self.name}".lower()
            if any(t in hay for t in banned_tokens):
                raise ValueError("image + pattern reverse-search refuse")
        return self

    @model_validator(mode="after")
    def _robots_override_tier(self) -> "ModuleManifest":
        """robots_override reserve a bundled. Les autres tiers doivent
        respecter robots.txt sans exception."""
        if self.robots_override and self.trust_tier != TrustTier.BUNDLED:
            raise ValueError(
                "robots_override=true autorise uniquement pour trust_tier='bundled'"
            )
        return self

    @model_validator(mode="after")
    def _legal_notice_keywords(self) -> "ModuleManifest":
        """D18-apparente : la notice doit nommer explicitement CGU/robots/RGPD
        ou equivalent. Empeche les notices creuses."""
        required_any = ("CGU", "Terms", "robots.txt", "RGPD", "GDPR",
                        "public", "legitimate interest", "interet legitime")
        for lang, text in self.legal_notice.items():
            if not any(kw.lower() in text.lower() for kw in required_any):
                raise ValueError(
                    f"legal_notice.{lang}: doit mentionner au moins un de "
                    f"{required_any}"
                )
        return self

    @model_validator(mode="after")
    def _opsec_and_offline(self) -> "ModuleManifest":
        """Avertissement OPSEC et declaration hors ligne.

        (a) OPSEC_NOTICE_MIN_HOSTS hotes ou plus => opsec_notice obligatoire ;
        (b) opsec_notice => chaque langue de legal_notice contient « VPN » ;
        (c) offline et opsec_notice ne vont pas ensemble.
        La regle sur le code (aucune reference a http_session) est dans
        core/linter.py (A070).
        """
        if self.offline and self.opsec_notice:
            raise ValueError(
                "offline=true et opsec_notice=true sont incompatibles : un "
                "module hors ligne n'envoie rien"
            )
        n_hosts = len(self.scope.domains)
        if n_hosts >= OPSEC_NOTICE_MIN_HOSTS and not self.opsec_notice:
            raise ValueError(
                f"opsec_notice: true obligatoire a partir de "
                f"{OPSEC_NOTICE_MIN_HOSTS} hotes dans scope.domains ({n_hosts} declares)"
            )
        if self.opsec_notice:
            for lang, text in self.legal_notice.items():
                if not _VPN_WORD_RE.search(text):
                    raise ValueError(
                        f"legal_notice.{lang}: doit contenir le mot « VPN » "
                        f"quand opsec_notice=true"
                    )
        return self

    @model_validator(mode="after")
    def _attribution_needs_license(self) -> "ModuleManifest":
        if self.data_attribution is not None and self.data_license is None:
            raise ValueError(
                "data_attribution sans data_license : declarer aussi la "
                "licence des donnees"
            )
        return self

    @model_validator(mode="after")
    def _pii_high_gate(self) -> "ModuleManifest":
        """PIILevel.HIGH est toujours refuse."""
        if self.legal.pii_level == PIILevel.HIGH:
            raise ValueError("legal.pii_level='high' refuse")
        return self

    @model_validator(mode="after")
    def _authenticated_surface_gate(self) -> "ModuleManifest":
        """scope.auth='required' est toujours refuse : aucune surface
        authentifiee."""
        if self.scope.auth == AuthMode.REQUIRED:
            raise ValueError("scope.auth='required' refuse")
        return self

    # -------- helpers --------

    @property
    def source_tag(self) -> str:
        return f"{self.slug}@{self.version} [{self.trust_tier.value}]"
