"""Tests hors ligne de github_profile (harness core.sdk.testing, MockTransport).

Le harness sert la meme fixture a toutes les requetes : sur un profil trouve,
le 2e appel (/social_accounts) recoit donc l'objet du profil, qui n'est pas
une liste, et ne rend rien. Les comptes lies sont testes avec un routeur par
URL dans test_github_profile_social.py.
"""
from __future__ import annotations

import time
from pathlib import Path

import pytest

from core.sdk import BlockedByTarget, BlockedReason, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
API = "https://api.github.com/users/"


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str):
    return list(h.module.run(Target(kind="username", value=value), h.ctx))


def _pairs(findings):
    return [(f.field, f.value) for f in findings]


def _assert_contract(h, findings) -> None:
    pii = set(h.module.manifest.pii_classes)
    for f in findings:
        assert f.field in pii, f"champ {f.field!r} absent de pii_classes"
        assert 0.0 <= f.confidence <= 1.0
        if f.confidence > 0.5:
            assert f.confidence_breakdown
        assert len(f.raw_evidence) == 16
        assert "password" not in f.field.lower()


# ------------------------------------------------------------------ hit

def test_hit_torvalds_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "torvalds")
    assert _pairs(findings) == [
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
    conf = {f.field: f.confidence for f in findings}
    assert conf == {
        "profile_url": 0.95, "username": 0.95, "name": 0.80, "avatar_url": 0.90,
        "company": 0.65, "location": 0.60, "created_at": 0.90,
        "public_repos": 0.90, "followers_count": 0.90,
    }
    for f in findings:
        assert f.site == "github.com"
        assert f.url == "https://github.com/torvalds"
    _assert_contract(harness, findings)
    # Profil trouve : 2e appel aux comptes lies, avec le login demande.
    assert [str(r.url) for r in harness.requests] == [
        API + "torvalds", API + "torvalds/social_accounts"]
    assert harness.egress_hosts == {"api.github.com"}
    assert harness.retry_attempts == 0


def test_hit_full_profile_with_x_account(harness) -> None:
    harness.feed_fixture("hit_full")
    findings = _run(harness, "benhalpern")
    pairs = _pairs(findings)
    assert ("website", "https://dev.to/ben") in pairs
    assert ("company", "Forem") in pairs
    assert ("location", "New York") in pairs
    assert ("bio", "Founder of dev.to 👩‍💻👨‍💻-> Now open source! Come checkout our main repo "
                   "at forem/forem 🌱") in pairs
    x = [f for f in findings if f.site == "x.com"]
    assert len(x) == 1
    assert (x[0].field, x[0].value, x[0].url, x[0].confidence) == (
        "username", "bendhalpern", "https://x.com/bendhalpern", 0.70)
    assert not any(f.field == "email" for f in findings)  # email null
    _assert_contract(harness, findings)


def test_hit_edge_values(harness) -> None:
    """blog sans schema -> https://, company '@x' -> 'x', vides ignores, bool != int."""
    harness.feed_fixture("hit_edge")
    findings = _run(harness, "Jane-Doe")
    pairs = _pairs(findings)
    assert ("name", "Jane Doe") in pairs
    assert ("website", "https://example.org/blog") in pairs
    assert ("company", "example-org") in pairs
    assert ("email", "jane@example.org") in pairs
    assert ("public_repos", "0") in pairs
    x = [f for f in findings if f.site == "x.com"]
    assert [(f.value, f.url) for f in x] == [("jane_doe", "https://x.com/jane_doe")]
    fields = {f.field for f in findings}
    assert "location" not in fields and "bio" not in fields
    assert "followers_count" not in fields  # true n'est pas un compteur
    _assert_contract(harness, findings)


def _run_with_social(h, value: str, profile: str, social: str):
    """Profil `profile`, puis `social` pour le 2e appel : la fixture est lue au
    moment de la requete, et le 2e appel part apres le dernier finding du profil."""
    h.feed_fixture(profile)
    out = []
    for f in h.module.run(Target(kind="username", value=value), h.ctx):
        out.append(f)
        h.feed_fixture(social)
    return out


def test_every_possible_field_is_declared(harness) -> None:
    """Union des champs emis sur toutes les fixtures (profil et comptes lies) == pii_classes."""
    emitted: set[str] = set()
    for name, login in (("hit", "torvalds"), ("hit_full", "benhalpern"), ("hit_edge", "Jane-Doe")):
        harness.feed_fixture(name)
        emitted |= {f.field for f in _run(harness, login)}
    for social in ("social_hit", "social_hit_edge", "social_hit_hostile", "social_hit_many"):
        findings = _run_with_social(harness, "torvalds", "hit", social)
        _assert_contract(harness, findings)
        emitted |= {f.field for f in findings}
    assert "account_handle" in emitted
    assert emitted == set(harness.module.manifest.pii_classes)


# ------------------------------------------------------------------ miss

def test_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "ghost-user-404") == []
    assert harness.fixture_hits("miss") == 1
    # Pas de profil : pas de 2e appel.
    assert len(harness.requests) == 1


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "phantom") == []
    assert len(harness.requests) == 1


# ----------------------------------------------------------- rate limits

def test_429_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, "burst")
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.retry_after_s == 30.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0
    assert len(harness.requests) == 1


def test_403_ratelimit_remaining_zero_is_transient(harness) -> None:
    harness.feed_fixture("rate_limit_403")
    with pytest.raises(TransientError) as exc:
        _run(harness, "torvalds")
    assert str(exc.value) == "rate_limit"
    expected = 4102444800 - time.time()
    assert exc.value.retry_after_s == pytest.approx(expected, abs=5)
    assert harness.retry_attempts == 0
    assert len(harness.requests) == 1


def test_403_secondary_limit_on_profile_is_transient(harness) -> None:
    """Limite secondaire GitHub au 1er appel : 403 + Retry-After, pas un blocage."""
    harness.feed_fixture("rate_limit_secondary")
    with pytest.raises(TransientError) as exc:
        _run(harness, "torvalds")
    assert not isinstance(exc.value, BlockedByTarget)
    assert str(exc.value) == "rate_limit"
    assert exc.value.retry_after_s == 45.0
    assert len(harness.requests) == 1


# --------------------------------------------------------------- blocked

@expects_blocked_by(CLOUDFLARE)
def test_blocked_challenge(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "torvalds")
    finally:
        assert harness.retry_attempts == 0
        assert len(harness.requests) == 1


def test_plain_403_is_blocked(harness) -> None:
    harness.feed_fixture("forbidden")
    with pytest.raises(BlockedByTarget) as exc:
        _run(harness, "torvalds")
    assert exc.value.reason == BlockedReason.WALL_403
    assert len(harness.requests) == 1


# ---------------------------------------------------------------- errors

def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc:
        _run(harness, "torvalds")
    assert "json invalide" in str(exc.value)
    assert len(harness.requests) == 1


def test_5xx_transient(harness) -> None:
    harness.feed_fixture("server_error")
    with pytest.raises(TransientError) as exc:
        _run(harness, "torvalds")
    assert "502" in str(exc.value)
    assert len(harness.requests) == 1


# ----------------------------------------------------------- normalisation

@pytest.mark.parametrize("raw,expected_path", [
    ("torvalds", "/users/torvalds"),
    ("  @torvalds ", "/users/torvalds"),
    ("https://github.com/torvalds", "/users/torvalds"),
    ("github.com/torvalds/linux", "/users/torvalds"),
    ("https://www.github.com/Jane-Doe?tab=repositories", "/users/Jane-Doe"),
    ("a", "/users/a"),
    ("a" * 39, "/users/" + "a" * 39),
])
def test_normalisation_accepted(harness, raw, expected_path) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, raw) == []
    assert [r.url.path for r in harness.requests] == [expected_path]


@pytest.mark.parametrize("raw", [
    "", "   ", "@", "-leadinghyphen", "under_score", "a" * 40, "two words",
    "torvalds/../admin", "torvalds%2F..", "tor.valds", "torv\nalds",
    "https://gitlab.com/torvalds", "https://github.com/", "évé", "tor valds",
    # Comptes « Enterprise Managed Users » (suffixe `_` + code) : non couverts.
    "managed_corp", "jane-doe_acme",
    # Seule la valeur exacte de la sonde passe : pas ses variantes.
    "cosint_probe_2", "COSINT_PROBE", "cosint_probe/x", "@cosint_probe",
])
def test_normalisation_rejected_without_request(harness, raw) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw) == []
    assert harness.requests == []


def test_cancel_before_request(harness) -> None:
    from core.sdk import ModuleCancelled
    harness.feed_fixture("hit")
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(harness, "torvalds")
    assert harness.requests == []


# ------------------------------------------------------- sonde (cosint module probe)

def test_fixture_probes_all_pass() -> None:
    # La sonde du moteur envoie toujours « cosint_probe » (MODULE_SDK.md §5.3) : le
    # « _ » est refuse dans un vrai login, mais run() doit laisser passer cette valeur.
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert all(r["status"] == "PASS" for r in results), results


def test_probe_value_is_requested_as_is(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "  cosint_probe  ") == []
    assert [str(r.url) for r in harness.requests] == ["https://api.github.com/users/cosint_probe"]
