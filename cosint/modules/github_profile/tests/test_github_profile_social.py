"""Tests hors ligne du 2e appel de github_profile : comptes sociaux lies.

``GET /users/{login}/social_accounts`` n'est fait que si le profil existe.
Le harness de base sert la meme fixture a toutes les requetes : ici un
routeur par URL (sous-classe de ModuleHarness, comme dans
modules/rdap_domain/tests) sert le profil puis les comptes lies.

Les resultats du profil sortent AVANT le 2e appel : l'engine les garde si ce
2e appel echoue. `_run_partial` itere et attrape l'exception pour le verifier
(`list()` perdrait les resultats deja sortis).
"""
from __future__ import annotations

import logging
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest

from core.sdk import BlockedByTarget, BlockedReason, ModuleCancelled, Target, TransientError
from core.sdk.testing import ModuleHarness, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
API = "https://api.github.com/users/"
LOGIN = "cosint-sample"

# Profil `hit` (torvalds, sans compte X) : 9 resultats, tous sur github.com.
PROFILE_PAIRS = [
    ("profile_url", "https://github.com/torvalds"),
    ("username", "torvalds"),
    ("name", "Linus Torvalds"),
    ("avatar_url", "https://avatars.githubusercontent.com/u/1024025?v=4"),
    ("company", "Linux Foundation"),
    ("location", "Portland, OR"),
    ("created_at", "2011-09-03T15:26:22Z"),
    ("public_repos", "12"),
    ("followers_count", "331305"),
]
N_PROFILE = len(PROFILE_PAIRS)


class RoutingHarness(ModuleHarness):
    """Harness qui sert une fixture par URL (URL exacte -> nom de fixture,
    ou reponse en ligne `(status, en-tetes, corps)`)."""

    def __init__(self, module_root: Path,
                 routes: dict[str, str | tuple[int, dict[str, str], bytes]]) -> None:
        self.routes = routes
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        self._requests[(request.method, str(request.url))] += 1
        route = self.routes.get(str(request.url))
        if route is None:
            return httpx.Response(599, text="no route")
        if isinstance(route, tuple):
            status, headers, body = route
        else:
            self._hits[route] += 1
            status, headers, body = self._fixture_response(route)
        return httpx.Response(status, headers=headers, content=body)


@contextmanager
def _routing(social: str, *, profile: str = "hit", login: str = LOGIN):
    h = RoutingHarness(MODULE_ROOT, {
        API + login: profile,
        API + login + "/social_accounts": social,
    })
    try:
        yield h
    finally:
        h.close()


def _run_partial(h, value: str = LOGIN):
    """(resultats sortis, exception ou None) : garde les resultats d'avant l'erreur."""
    out = []
    try:
        for f in h.module.run(Target(kind="username", value=value), h.ctx):
            out.append(f)
    except Exception as exc:  # noqa: BLE001 - le test inspecte l'exception
        return out, exc
    return out, None


def _pairs(findings):
    return [(f.field, f.value) for f in findings]


def _rows(findings):
    return [(f.field, f.value, f.site, f.confidence) for f in findings]


def _split(h, findings):
    """Verifie le bloc du profil (en tete) et rend les resultats des comptes lies."""
    assert _pairs(findings[:N_PROFILE]) == PROFILE_PAIRS
    assert all(f.site == "github.com" for f in findings[:N_PROFILE])
    social = findings[N_PROFILE:]
    assert all(f.site != "github.com" for f in social)
    _assert_contract(h, findings)
    return social


def _assert_contract(h, findings) -> None:
    pii = set(h.module.manifest.pii_classes)
    for f in findings:
        assert f.field in pii, f"champ {f.field!r} absent de pii_classes"
        assert 0.0 <= f.confidence <= 1.0
        if f.confidence > 0.5:
            assert f.confidence_breakdown
        assert len(f.raw_evidence) == 16
        assert f.url.startswith(("https://", "http://"))


def _social_url(login: str = LOGIN) -> str:
    return API + login + "/social_accounts"


# --------------------------------------------------------- profil + comptes lies

def test_profile_then_linked_accounts_exact() -> None:
    with _routing("social_hit") as h:
        findings, exc = _run_partial(h)
        assert exc is None
        social = _split(h, findings)
        assert _rows(social) == [
            ("profile_url", "https://twitter.com/cosint_sample", "twitter.com", 0.85),
            ("account_handle", "cosint_sample", "twitter.com", 0.75),
            ("profile_url", "https://mastodon.example.org/@cosint_sample", "mastodon.example.org", 0.85),
            ("account_handle", "cosint_sample", "mastodon.example.org", 0.75),
            ("profile_url", "https://bsky.app/profile/cosint-sample.example.org", "bsky.app", 0.85),
            ("account_handle", "cosint-sample.example.org", "bsky.app", 0.75),
            ("profile_url", "https://instagram.com/cosint_sample", "instagram.com", 0.85),
            ("account_handle", "cosint_sample", "instagram.com", 0.75),
        ]
        # Chaque resultat pointe vers le compte lie, pas vers GitHub.
        assert social[1].url == "https://twitter.com/cosint_sample"
        assert social[3].url == "https://mastodon.example.org/@cosint_sample"
        assert [str(r.url) for r in h.requests] == [API + LOGIN, _social_url()]
        assert h.egress_hosts == {"api.github.com"}
        assert h.retry_attempts == 0


def test_second_call_timeout_is_5_seconds() -> None:
    with _routing("social_hit") as h:
        _run_partial(h)
        timeouts = [r.extensions.get("timeout", {}).get("read") for r in h.requests]
        assert timeouts == [10.0, 5.0]


def test_social_edge_values() -> None:
    """Formes par fournisseur, liens libres, doublon et entrees invalides."""
    with _routing("social_hit_edge") as h:
        findings, exc = _run_partial(h)
        assert exc is None
        social = _split(h, findings)
        assert _rows(social) == [
            ("profile_url", "https://www.linkedin.com/in/cosint-sample-1a2b", "linkedin.com", 0.85),
            ("account_handle", "cosint-sample-1a2b", "linkedin.com", 0.75),
            ("profile_url", "https://www.youtube.com/@CosintSample", "youtube.com", 0.85),
            ("account_handle", "CosintSample", "youtube.com", 0.75),
            ("profile_url", "https://www.reddit.com/user/cosint_sample/", "reddit.com", 0.85),
            ("account_handle", "cosint_sample", "reddit.com", 0.75),
            ("profile_url", "https://www.npmjs.com/~cosint-sample", "npmjs.com", 0.85),
            ("account_handle", "cosint-sample", "npmjs.com", 0.75),
            ("profile_url", "https://twitch.tv/cosint_sample", "twitch.tv", 0.85),
            ("account_handle", "cosint_sample", "twitch.tv", 0.75),
            ("profile_url", "https://social.example.org/users/cosint_sample", "social.example.org", 0.85),
            ("account_handle", "cosint_sample", "social.example.org", 0.75),
            ("profile_url", "https://x.com/@cosint_x", "x.com", 0.85),
            ("account_handle", "cosint_x", "x.com", 0.75),
            # Lien libre : le lien seul.
            ("profile_url", "https://blog.example.org/about", "blog.example.org", 0.60),
            # Forme sans identifiant lisible : le lien seul.
            ("profile_url", "https://www.facebook.com/profile.php?id=100000000000001", "facebook.com", 0.60),
            ("profile_url", "https://www.linkedin.com/in/cosint-s%C3%A9mple", "linkedin.com", 0.60),
            # Fournisseur annonce sur un autre hote : pas d'identifiant invente.
            ("profile_url", "https://photos.example.org/cosint_sample", "photos.example.org", 0.60),
            ("profile_url", "https://twitter.com/cosint_sample/status/1", "twitter.com", 0.60),
            # Fournisseur illisible ou absent : traite comme lien libre.
            ("profile_url", "https://example.org/cosint_sample", "example.org", 0.60),
            ("profile_url", "https://example.net/u/cosint_sample", "example.net", 0.60),
        ]
        values = {f.value for f in social}
        assert not any(v.startswith(("javascript:", "ftp:")) for v in values)
        assert not any("secret" in v or " " in v or "localhost" in v for v in values)


def test_hostile_links_are_dropped() -> None:
    """Le lien vient d'un tiers : caracteres invisibles, de controle ou
    interdits dans une adresse, et hotes mal formes, ne sortent jamais."""
    with _routing("social_hit_hostile") as h:
        findings, exc = _run_partial(h)
        assert exc is None
        social = _split(h, findings)
        assert _rows(social) == [
            # `@@` n'est pas une forme de profil : le lien seul, pas d'identifiant.
            ("profile_url", "https://x.com/@@cosint_x", "x.com", 0.60),
            # Hote internationalise : accepte.
            ("profile_url", "https://bücher.example.org/cosint", "bücher.example.org", 0.60),
            # 501 caracteres : ecarte ; 500 : garde.
            ("profile_url", "https://example.org/" + "b" * 480, "example.org", 0.60),
            ("profile_url", "https://twitter.com/cosint_sample", "twitter.com", 0.85),
            ("account_handle", "cosint_sample", "twitter.com", 0.75),
        ]
        assert all(len(f.value) <= 500 for f in social)
        for f in findings:
            for text in (f.value, f.site, f.url):
                assert text.isprintable()
                assert not set(text) & set('<>"`{}|^' + chr(92))


def test_linked_accounts_are_capped_at_20() -> None:
    with _routing("social_hit_many") as h:
        findings, exc = _run_partial(h)
        assert exc is None
        social = _split(h, findings)
        assert len(social) == 20
        assert social[0].value == "https://site01.example.org/cosint"
        assert social[-1].value == "https://site20.example.org/cosint"


@pytest.mark.parametrize("social", ["social_empty", "social_not_a_list", "miss"])
def test_no_linked_account_gives_profile_only(social) -> None:
    """200 `[]`, 200 qui n'est pas une liste, ou 404 au 2e appel : profil seul."""
    with _routing(social) as h:
        findings, exc = _run_partial(h)
        assert exc is None
        assert _pairs(findings) == PROFILE_PAIRS
        assert len(h.requests) == 2
        assert h.fixture_hits(social) == 1


def test_one_entity_per_linked_account() -> None:
    # Regression : chaque compte lie creait deux fiches (profil + identifiant).
    # Seul `profile_url` devient une entite ; l'identifiant est un detail. Le
    # compte X du profil (`twitter_username`) reste un `username` sur x.com :
    # on ne regarde que les resultats hors github.com venus du 2e appel.
    with _routing("social_hit") as h:
        findings, _ = _run_partial(h)
        fields = [f.field for f in findings if f.site != "github.com"]
        assert "username" not in fields
        assert fields.count("profile_url") >= 1
        assert set(fields) <= {"profile_url", "account_handle"}


# -------------------------------------------------- 2e appel en echec : profil garde

@pytest.mark.parametrize("social,retry", [
    ("rate_limit", 30.0),
    ("rate_limit_secondary", 45.0),
    ("rate_limit_403", None),
])
def test_quota_on_second_call_keeps_profile(social, retry) -> None:
    with _routing(social) as h:
        findings, exc = _run_partial(h)
        assert _pairs(findings) == PROFILE_PAIRS
        assert isinstance(exc, TransientError)
        assert not isinstance(exc, BlockedByTarget)
        # Texte exact attendu par l'interface (resultat partiel, quota GitHub).
        assert str(exc) == "rate_limit"
        if retry is None:
            assert exc.retry_after_s == pytest.approx(4102444800 - time.time(), abs=5)
        else:
            assert exc.retry_after_s == retry
        assert len(h.requests) == 2
        assert h.retry_attempts == 0


@pytest.mark.parametrize("social,reason", [
    # Challenge Cloudflare : vu par ctx.is_blocked(), pas par le seul 403.
    ("blocked", BlockedReason.CLOUDFLARE.value),
    ("forbidden", BlockedReason.WALL_403.value),
])
def test_block_on_second_call_is_degraded_not_blocked(social, reason, caplog) -> None:
    """Challenge ou 403 au 2e appel : le profil a ete trouve, donc pas Blocked."""
    caplog.set_level(logging.WARNING)
    with _routing(social) as h:
        findings, exc = _run_partial(h)
        assert _pairs(findings) == PROFILE_PAIRS
        assert isinstance(exc, TransientError)
        assert not isinstance(exc, BlockedByTarget)
        assert str(exc) == f"social_accounts: blocked ({reason})"
        assert len(h.requests) == 2
        assert h.retry_attempts == 0
    warnings = [r.getMessage() for r in caplog.records if "github_blocked" in r.getMessage()]
    assert warnings and all("social_accounts" in m for m in warnings)


def test_5xx_on_second_call_keeps_profile() -> None:
    with _routing("server_error") as h:
        findings, exc = _run_partial(h)
        assert _pairs(findings) == PROFILE_PAIRS
        assert isinstance(exc, TransientError)
        assert not isinstance(exc, BlockedByTarget)
        assert "upstream 502" in str(exc)
        assert "/social_accounts" in str(exc)
        assert exc.retry_after_s == 2.0
        assert h.retry_attempts == 0


def test_malformed_json_on_second_call_keeps_profile() -> None:
    with _routing("social_malformed") as h:
        findings, exc = _run_partial(h)
        assert _pairs(findings) == PROFILE_PAIRS
        assert isinstance(exc, TransientError)
        assert not isinstance(exc, BlockedByTarget)
        assert "json invalide" in str(exc)
        assert "social_accounts" in str(exc)


# ---------------------------------------------- pas de 2e appel sans profil

@pytest.mark.parametrize("profile", [
    "miss", "soft_404", "rate_limit", "rate_limit_403", "rate_limit_secondary",
    "blocked", "forbidden", "malformed", "server_error",
    # Une liste au 1er appel n'est pas un profil.
    "social_hit",
])
def test_no_second_call_without_profile(profile) -> None:
    with _routing("social_hit", profile=profile) as h:
        findings, _ = _run_partial(h)
        assert findings == []
        assert [str(r.url) for r in h.requests] == [API + LOGIN]
        assert h.fixture_hits("social_hit") == (1 if profile == "social_hit" else 0)


@pytest.mark.parametrize("body", [
    # bool est une sous-classe de int : un booleen n'est pas un id.
    b'{"login":"torvalds","id":true}',
    b'{"login":"torvalds","id":false}',
    b'{"login":"torvalds","id":"1024025"}',
    b'{"login":1024025,"id":1024025}',
])
def test_no_second_call_without_valid_login_and_id(body) -> None:
    with _routing("social_hit") as h:
        h.routes[API + LOGIN] = (200, {"content-type": "application/json"}, body)
        findings, exc = _run_partial(h)
        assert exc is None
        assert findings == []
        assert [str(r.url) for r in h.requests] == [API + LOGIN]
        assert h.fixture_hits("social_hit") == 0


def test_quota_exhausted_by_profile_skips_second_call() -> None:
    """200 du profil avec `X-RateLimit-Remaining: 0` : GitHub refuserait le
    2e appel ; il ne part pas, le profil est garde, texte exact "rate_limit"."""
    with _routing("social_hit") as h:
        status, headers, body = h._fixture_response("hit")
        headers.update({"x-ratelimit-remaining": "0", "x-ratelimit-reset": "4102444800"})
        h.routes[API + LOGIN] = (status, headers, body)
        findings, exc = _run_partial(h)
        assert status == 200
        assert _pairs(findings) == PROFILE_PAIRS
        assert isinstance(exc, TransientError)
        assert not isinstance(exc, BlockedByTarget)
        assert str(exc) == "rate_limit"
        assert exc.retry_after_s == pytest.approx(4102444800 - time.time(), abs=5)
        assert [str(r.url) for r in h.requests] == [API + LOGIN]
        assert h.fixture_hits("social_hit") == 0


@pytest.mark.parametrize("remaining", ["1", "59", ""])
def test_quota_left_after_profile_allows_second_call(remaining) -> None:
    with _routing("social_hit") as h:
        status, headers, body = h._fixture_response("hit")
        if remaining:
            headers["x-ratelimit-remaining"] = remaining
        h.routes[API + LOGIN] = (status, headers, body)
        findings, exc = _run_partial(h)
        assert exc is None
        assert len(findings) == N_PROFILE + 8
        assert [str(r.url) for r in h.requests] == [API + LOGIN, _social_url()]


def test_cancel_between_the_two_calls() -> None:
    with _routing("social_hit") as h:
        out = []
        with pytest.raises(ModuleCancelled):
            for f in h.module.run(Target(kind="username", value=LOGIN), h.ctx):
                out.append(f)
                h.ctx.cancel_token.set()
        # Tout le profil est sorti, puis l'annulation avant le 2e appel.
        assert _pairs(out) == PROFILE_PAIRS
        assert [str(r.url) for r in h.requests] == [API + LOGIN]


# ---------------------------------------------------- adresse du 2e appel

@pytest.mark.parametrize("raw", [
    "  @Jane-Doe ",
    "https://github.com/Jane-Doe/some-repo",
    "github.com/Jane-Doe",
])
def test_second_call_uses_requested_login_encoded(raw) -> None:
    """Le login du 2e appel est celui de la cible, jamais `login` du profil
    (ici `torvalds` dans la fixture)."""
    with _routing("social_hit", login="Jane-Doe") as h:
        findings, exc = _run_partial(h, raw)
        assert exc is None
        assert [r.url.path for r in h.requests] == [
            "/users/Jane-Doe", "/users/Jane-Doe/social_accounts"]
        assert ("username", "torvalds") in _pairs(findings)


# ----------------------------------------------------------- manifeste, sondes

def test_manifest_version_timeout_and_notice() -> None:
    text = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert "@" not in text
    with module_harness(module_root=MODULE_ROOT) as h:
        mf = h.module.manifest
        assert mf.version == "1.1.0"
        assert mf.trust_tier.value == "bundled"
        assert mf.rate.per_target_timeout_s == 20
        assert mf.author.email is None
        assert mf.author.name == "COSINT"
        assert mf.scope.domains == ["api.github.com"]
        assert "account_handle" in mf.pii_classes
        assert "social" in mf.tags
        assert set(mf.legal_notice) == {"fr", "en"}
        for lang in ("fr", "en"):
            notice = mf.legal_notice[lang]
            assert "/social_accounts" in notice
            assert "avatar_owner_lookup" in notice and "email_footprint" in notice
            assert len(notice) <= 2400
        assert any("social-accounts" in str(u) for u in mf.data_sources)


def test_probe_hit_gives_profile_without_linked_account() -> None:
    """Sonde `hit` : le 2e appel recoit l'objet du profil, pas une liste."""
    with module_harness(module_root=MODULE_ROOT) as h:
        h.feed_fixture("hit")
        findings = h.run("cosint_probe")
        assert findings and all(f.site == "github.com" for f in findings)
        assert [r.url.path for r in h.requests] == [
            "/users/cosint_probe", "/users/cosint_probe/social_accounts"]


def test_fixture_probes_all_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results
