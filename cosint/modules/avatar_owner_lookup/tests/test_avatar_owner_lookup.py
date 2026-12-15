"""Tests hors ligne de avatar_owner_lookup (harness core.sdk.testing, MockTransport)."""
from __future__ import annotations

import ast
from pathlib import Path

import pytest

from core.sdk import BlockedByTarget, BlockedReason, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent

GH_AVATAR = "https://avatars.githubusercontent.com/u/1024025?v=4"
MASTO_AVATAR = ("https://files.mastodon.social/accounts/avatars/000/000/001/"
                "original/6b2384b33799a0dd.png")


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(h, value: str):
    return list(h.module.run(Target(kind="image", value=value), h.ctx))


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
        assert "password" not in f.value.lower()


# ------------------------------------------------------------- GitHub hit

def test_github_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, GH_AVATAR)
    assert _pairs(findings) == [
        ("profile_url", "https://github.com/torvalds"),
        ("username", "torvalds"),
        ("name", "Linus Torvalds"),
        ("avatar_url", "https://avatars.githubusercontent.com/u/1024025?v=4"),
        ("company", "Linux Foundation"),
        ("location", "Portland, OR"),
        ("created_at", "2011-09-03T15:26:22Z"),
    ]
    conf = {f.field: f.confidence for f in findings}
    assert conf == {
        "profile_url": 0.90, "username": 0.95, "name": 0.80, "avatar_url": 0.90,
        "company": 0.65, "location": 0.60, "created_at": 0.90,
    }
    for f in findings:
        assert f.site == "github.com"
        assert f.url == GH_AVATAR
    _assert_contract(harness, findings)
    assert [str(r.url) for r in harness.requests] == ["https://api.github.com/user/1024025"]
    assert harness.egress_hosts == {"api.github.com"}
    assert harness.retry_attempts == 0


def test_github_hit_full_profile(harness) -> None:
    harness.feed_fixture("hit_full")
    findings = _run(harness, "https://avatars.githubusercontent.com/u/4242?s=460&v=4")
    assert _pairs(findings) == [
        ("profile_url", "https://github.com/octo-example"),
        ("username", "octo-example"),
        ("name", "Octo Example"),
        ("avatar_url", "https://avatars.githubusercontent.com/u/4242?v=4"),
        ("website", "https://example.org"),
        ("email", "octo@example.org"),
        ("username", "octo_x"),
        ("company", "example-org"),
        ("location", "Paris"),
        ("created_at", "2012-01-01T00:00:00Z"),
    ]
    x = [f for f in findings if f.site == "x.com"]
    assert len(x) == 1 and x[0].confidence == 0.70
    # bio / public_repos / followers ne sont PAS dans pii_classes -> jamais emis.
    assert not {"bio", "public_repos", "followers_count"} & {f.field for f in findings}
    _assert_contract(harness, findings)


def test_github_id_mismatch_is_soft_404(harness) -> None:
    harness.feed_fixture("hit")  # id 1024025
    assert _run(harness, "https://avatars.githubusercontent.com/u/999?v=4") == []
    assert len(harness.requests) == 1


def test_github_leading_zeros_stripped(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "https://avatars.githubusercontent.com/u/0001024025")
    assert findings
    assert str(harness.requests[0].url) == "https://api.github.com/user/1024025"


# ----------------------------------------------------------- Mastodon hit

def test_mastodon_hit_exact_findings(harness) -> None:
    harness.feed_fixture("mastodon_hit")
    findings = _run(harness, MASTO_AVATAR)
    assert _pairs(findings) == [
        ("profile_url", "https://mastodon.social/@Gargron"),
        ("username", "Gargron"),
        ("display_name", "Eugen Rochko"),
        ("avatar_url", MASTO_AVATAR),
        ("website", "https://github.com/Gargron"),
        ("website", "https://eugenrochko.com"),
        ("website", "https://www.etsy.com/shop/ERPhotographyPrints"),
        ("created_at", "2016-03-16T00:00:00.000Z"),
    ]
    conf = [(f.field, f.value, f.confidence) for f in findings if f.field == "website"]
    assert [c for _, _, c in conf] == [0.85, 0.85, 0.60]  # verified, verified, non verifie
    by_field = {f.field: f.confidence for f in findings if f.field != "website"}
    assert by_field == {"profile_url": 0.90, "username": 0.90, "display_name": 0.75,
                        "avatar_url": 0.90, "created_at": 0.90}
    for f in findings:
        assert f.site == "mastodon.social"
        assert f.url == MASTO_AVATAR
    _assert_contract(harness, findings)
    assert [str(r.url) for r in harness.requests] == ["https://mastodon.social/api/v1/accounts/1"]
    assert harness.egress_hosts == {"mastodon.social"}


def test_mastodon_snowflake_and_static(harness) -> None:
    harness.feed_fixture("mastodon_miss")
    url = ("https://files.mastodon.social/accounts/avatars/109/366/347/437/914/870/"
           "static/abc.png")
    assert _run(harness, url) == []
    assert str(harness.requests[0].url) == \
        "https://mastodon.social/api/v1/accounts/109366347437914870"


def test_mastodon_id_mismatch_is_soft_404(harness) -> None:
    harness.feed_fixture("mastodon_hit")  # id "1"
    url = "https://files.mastodon.social/accounts/avatars/000/000/002/original/x.png"
    assert _run(harness, url) == []


# ------------------------------------------------------------------ miss

def test_github_miss_404(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, GH_AVATAR) == []
    assert len(harness.requests) == 1


def test_mastodon_miss_404(harness) -> None:
    harness.feed_fixture("mastodon_miss")
    assert _run(harness, MASTO_AVATAR) == []


def test_soft_404(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, GH_AVATAR) == []
    assert _run(harness, MASTO_AVATAR) == []


# ------------------------------------------------- statuts / erreurs

def test_rate_limit_429_mastodon(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, MASTO_AVATAR)
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.retry_after_s == 3.0
    assert len(harness.requests) == 1  # aucun retry interne


def test_rate_limit_429_github(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, GH_AVATAR)
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.retry_after_s == 3.0
    assert harness.retry_attempts == 0


def test_github_rate_limit_403_header(harness) -> None:
    harness.feed_fixture("rate_limit_403")
    with pytest.raises(TransientError) as exc:
        _run(harness, GH_AVATAR)
    assert not isinstance(exc.value, BlockedByTarget)
    assert str(exc.value) == "rate_limit"
    assert exc.value.retry_after_s is not None and exc.value.retry_after_s >= 1


def test_plain_403_is_blocked(harness) -> None:
    harness.feed_fixture("forbidden")
    with pytest.raises(BlockedByTarget):
        _run(harness, GH_AVATAR)


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare_github() -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        h.feed_fixture("blocked")
        _run(h, GH_AVATAR)


@expects_blocked_by(CLOUDFLARE)
def test_blocked_cloudflare_mastodon() -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        h.feed_fixture("blocked")
        _run(h, MASTO_AVATAR)


def test_server_error_transient(harness) -> None:
    harness.feed_fixture("server_error")
    with pytest.raises(TransientError) as exc:
        _run(harness, MASTO_AVATAR)
    assert not isinstance(exc.value, BlockedByTarget)


def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc:  # Degraded == TransientError
        _run(harness, GH_AVATAR)
    assert "json invalide" in str(exc.value)


# ----------------------------------------------------- normalisation

@pytest.mark.parametrize("value", [
    "",
    "   ",
    "torvalds",
    "http://avatars.githubusercontent.com/u/1024025",           # pas https
    "avatars.githubusercontent.com/u/1024025",                  # sans schema
    "https://avatars.githubusercontent.com/u/abc",
    "https://avatars.githubusercontent.com/u/1234567890123",     # > 12 chiffres
    "https://avatars.githubusercontent.com/u/0",
    "https://avatars.githubusercontent.com/u/1024025/extra",
    "https://avatars.githubusercontent.com/torvalds",
    "https://user:pw@avatars.githubusercontent.com/u/1024025",
    "https://avatars.githubusercontent.com:8443/u/1024025",
    "https://evil.example/u/1024025",
    "https://avatars.githubusercontent.com.evil.example/u/1024025",
    "https://github.com/torvalds.png",
    "https://files.mastodon.social/accounts/avatars/original/x.png",
    "https://files.mastodon.social/accounts/avatars/000/000/001/original/",
    "https://files.mastodon.social/accounts/avatars/000/000/001/small/x.png",
    "https://files.mastodon.social/accounts/avatars/0a0/000/001/original/x.png",
    "https://files.mastodon.social/accounts/avatars/000/000/000/original/x.png",
    "https://files.mastodon.social/accounts/headers/000/000/001/original/x.png",
    "https://files.mastodon.social/cache/accounts/avatars/000/000/001/original/x.png",
    "https://cdn.other.instance/accounts/avatars/000/000/001/original/x.png",
    "https://avatars.githubusercontent.com/u/10 24025",
])
def test_rejected_targets_make_no_request(harness, value) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, value) == []
    assert harness.requests == []


_GH = "https://api.github.com/user/"
_MA = "https://mastodon.social/api/v1/accounts/"


@pytest.mark.parametrize("value,expected", [
    (GH_AVATAR, _GH + "1024025"),
    ("  https://avatars.githubusercontent.com/u/1024025  ", _GH + "1024025"),
    ("HTTPS://AVATARS.GITHUBUSERCONTENT.COM/u/1024025", _GH + "1024025"),
    ("https://avatars.githubusercontent.com./u/42?s=40", _GH + "42"),
    ("https://avatars.githubusercontent.com:443/u/42", _GH + "42"),
    (MASTO_AVATAR, _MA + "1"),
    ("https://files.mastodon.social/accounts/avatars/109/366/347/437/914/870/original/a.jpg",
     _MA + "109366347437914870"),
])
def test_accepted_targets_map_to_api_url(harness, value, expected) -> None:
    harness.feed_fixture("miss")  # 404 -> aucun finding, on verifie la requete
    assert _run(harness, value) == []
    assert [str(r.url) for r in harness.requests] == [expected]


# ------------------------------------------------------- contrat manifest

def test_manifest_contract() -> None:
    with module_harness(module_root=MODULE_ROOT) as h:
        m = h.manifest
        assert m.slug == "avatar_owner_lookup"
        assert m.trust_tier.value == "bundled"
        assert [t.value for t in m.targets] == ["image"]
        assert sorted(m.scope.domains) == ["api.github.com", "mastodon.social"]
        assert m.robots_override is False
        assert set(m.pii_classes) == {
            "profile_url", "username", "name", "display_name", "avatar_url",
            "website", "email", "company", "location", "created_at",
        }
        for word in ("reverse", "image_search", "visual_lens"):
            assert word not in m.slug and word not in m.name.lower()


def test_every_emitted_field_literal_is_declared() -> None:
    """Tous les noms de champ passes a mk(...) figurent dans pii_classes."""
    with module_harness(module_root=MODULE_ROOT) as h:
        pii = set(h.manifest.pii_classes)
    tree = ast.parse((MODULE_ROOT / "module.py").read_text(encoding="utf-8"))
    fields = {
        node.args[0].value
        for node in ast.walk(tree)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        and node.func.id == "mk" and node.args and isinstance(node.args[0], ast.Constant)
    }
    assert fields and fields <= pii, fields - pii


def test_probe_returns_ok_without_network(harness) -> None:
    assert harness.module.probe(harness.ctx).value == "ok"
    assert harness.requests == []


def test_fixture_probes_all_pass() -> None:
    # La sonde du moteur envoie toujours « cosint_probe » (MODULE_SDK.md §5.3), qui n'est
    # pas une URL d'avatar : run() doit laisser passer cette valeur.
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked", "soft_404"}
    assert all(r["status"] == "PASS" for r in results), results


def test_probe_value_asks_github_for_an_id_that_does_not_exist(harness) -> None:
    # Dans un vrai lancement, « cosint_probe » interroge l'id 0 : GitHub ne le connait pas.
    harness.feed_fixture("miss")
    assert _run(harness, "  cosint_probe  ") == []
    assert [str(r.url) for r in harness.requests] == ["https://api.github.com/user/0"]


def test_probe_value_accepts_the_profile_of_the_fixture(harness) -> None:
    # Pour la sonde seule, l'id du profil rendu n'est pas comparé a celui de la cible.
    harness.feed_fixture("hit")
    fields = [f.field for f in _run(harness, "cosint_probe")]
    assert "username" in fields and "profile_url" in fields


@pytest.mark.parametrize("raw", ["cosint_probe_2", "COSINT_PROBE", "cosint_probe/x"])
def test_only_the_exact_probe_value_is_let_through(harness, raw) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw) == []
    assert harness.requests == []


def test_real_avatar_id_still_has_to_match_the_profile(harness) -> None:
    # Hors sonde, un profil d'un autre id que celui de l'URL reste ecarte.
    harness.feed_fixture("hit")  # torvalds = 1024025
    assert _run(harness, "https://avatars.githubusercontent.com/u/42?v=4") == []
