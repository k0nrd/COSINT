"""Tests hors ligne de npm_maintainer (harness core.sdk.testing, MockTransport)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from core.sdk import BlockedByTarget, BlockedReason, Target, TransientError
from core.sdk.testing import CLOUDFLARE, expects_blocked_by, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
SEARCH = "https://registry.npmjs.org/-/v1/search?text=maintainer:{}&size=20"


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
        assert f.site == "npmjs.com"
        assert "password" not in f.field.lower()


# ------------------------------------------------------------------ hit

def test_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "cosint_probe")
    assert _pairs(findings) == [
        ("profile_url", "https://www.npmjs.com/~cosint_probe"),
        ("username", "cosint_probe"),
        ("email", "cosint.probe@example.org"),
        ("package_count", "42"),
        ("package", "probe-lantern"),
        ("package", "@example-scope/probe-kit"),
        ("package", "probe-width"),
        ("repositories", "https://github.com/example-org/probe-lantern, "
                         "https://github.com/cosint-probe/probe-kit"),
    ]
    conf = [(f.field, f.confidence) for f in findings]
    assert conf == [
        ("profile_url", 0.85), ("username", 0.95), ("email", 0.85),
        ("package_count", 0.80), ("package", 0.90), ("package", 0.90),
        ("package", 0.90), ("repositories", 0.70),
    ]
    urls = {f.value: f.url for f in findings if f.field == "package"}
    assert urls == {
        "probe-lantern": "https://www.npmjs.com/package/probe-lantern",
        "@example-scope/probe-kit": "https://www.npmjs.com/package/@example-scope/probe-kit",
        "probe-width": "https://www.npmjs.com/package/probe-width",
    }
    for f in findings:
        if f.field != "package":
            assert f.url == "https://www.npmjs.com/~cosint_probe"
    _assert_contract(harness, findings)
    assert [str(r.url) for r in harness.requests] == [SEARCH.format("cosint_probe")]
    assert harness.egress_hosts == {"registry.npmjs.org"}
    assert harness.retry_attempts == 0


def test_hit_ignores_packages_of_other_maintainers(harness) -> None:
    """La recherche est textuelle : un paquet sans l'identifiant exact est ignore."""
    harness.feed_fixture("hit")
    values = {f.value for f in _run(harness, "cosint_probe")}
    assert "cosint-probe-notes" not in values
    assert "https://github.com/other-person/cosint-probe-notes" not in values
    # Ni co-mainteneur ni publieur tiers ne fuit dans les resultats.
    assert not any("second" in v or "other" in v or "build.bot" in v for v in values)


def test_hit_edge_values(harness) -> None:
    """Casse, entrees mal formees, plafonds (3 e-mails, 5 paquets, 3 depots)."""
    harness.feed_fixture("hit_edge")
    findings = _run(harness, "  @Jane.Doe-99 ")
    assert _pairs(findings) == [
        ("profile_url", "https://www.npmjs.com/~jane.doe-99"),
        ("username", "Jane.Doe-99"),
        ("email", "jane.doe@example.org"),
        ("email", "jd.second@example.org"),
        ("email", "jd.third@example.org"),
        ("package", "Edge-Case-One"),
        ("package", "edge-two"),
        ("package", "edge-three"),
        ("package", "edge-four"),
        ("package", "edge-five"),
        ("repositories", "https://github.com/jane-doe/edge-two, "
                         "https://github.com/jane-doe/edge-three, "
                         "https://github.com/jane-doe/edge-six"),
    ]
    # total booleen : pas un compteur.
    assert not any(f.field == "package_count" for f in findings)
    _assert_contract(harness, findings)
    assert [str(r.url) for r in harness.requests] == [SEARCH.format("jane.doe-99")]


def test_every_possible_field_is_declared(harness) -> None:
    """Union des champs emis sur les fixtures == pii_classes."""
    emitted: set[str] = set()
    for name, user in (("hit", "cosint_probe"), ("hit_edge", "jane.doe-99")):
        harness.feed_fixture(name)
        emitted |= {f.field for f in _run(harness, user)}
    assert emitted == set(harness.module.manifest.pii_classes)


def test_package_count_dropped_when_below_matches(harness) -> None:
    """Un total inferieur au nombre de paquets vus n'est pas un compteur fiable."""
    harness.feed_fixture("hit")
    from core.sdk import Finding
    data = json.loads((MODULE_ROOT / "fixtures" / "hit.json").read_text(encoding="utf-8"))
    data["total"] = 1
    found = list(harness.module._parse(data, "cosint_probe",
                                       Finding.evidence_hash(b"x"), harness.ctx))
    assert not any(f.field == "package_count" for f in found)
    assert ("username", "cosint_probe") in _pairs(found)


# ------------------------------------------------------------------ miss

def test_miss_empty_result(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "no-such-user-xyz") == []
    assert harness.fixture_hits("miss") == 1


def test_soft_404_fuzzy_results_without_exact_match(harness) -> None:
    harness.feed_fixture("soft_404")
    assert _run(harness, "cosint_probe") == []
    assert harness.fixture_hits("soft_404") == 1


def test_hit_fixture_with_another_target_is_a_miss(harness) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, "cosint_prob") == []


def test_unexpected_json_shape_is_a_miss(harness) -> None:
    harness.feed_fixture("odd_shape")
    assert _run(harness, "cosint_probe") == []


# ----------------------------------------------------------- rate limits

def test_429_transient(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness, "cosint_probe")
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.retry_after_s == 30.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


# --------------------------------------------------------------- blocked

@expects_blocked_by(CLOUDFLARE)
def test_blocked_challenge(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "cosint_probe")
    finally:
        assert harness.retry_attempts == 0


def test_plain_403_is_blocked(harness) -> None:
    harness.feed_fixture("forbidden")
    with pytest.raises(BlockedByTarget) as exc:
        _run(harness, "cosint_probe")
    assert exc.value.reason == BlockedReason.WALL_403
    # Le detail ne contient jamais la cible.
    assert "cosint_probe" not in exc.value.detail


# ---------------------------------------------------------------- errors

def test_malformed_json_degraded(harness) -> None:
    harness.feed_fixture("malformed")
    with pytest.raises(TransientError) as exc:
        _run(harness, "cosint_probe")
    assert "json invalide" in str(exc.value)


def test_5xx_transient(harness) -> None:
    harness.feed_fixture("server_error")
    with pytest.raises(TransientError) as exc:
        _run(harness, "cosint_probe")
    assert "502" in str(exc.value)
    assert "cosint_probe" not in str(exc.value)


def test_404_is_a_miss(harness) -> None:
    harness.feed_fixture("not_found")
    assert _run(harness, "cosint_probe") == []
    assert harness.fixture_hits("not_found") == 1
    assert harness.retry_attempts == 0


def test_unexpected_status_is_transient_not_a_miss(harness) -> None:
    """Un statut ni 200 ni 404 ne doit jamais passer pour « aucun resultat »."""
    harness.feed_fixture("teapot")
    with pytest.raises(TransientError) as exc:
        _run(harness, "cosint_probe")
    assert not isinstance(exc.value, BlockedByTarget)
    assert "418" in str(exc.value)
    assert "cosint_probe" not in str(exc.value)


def test_429_without_retry_after_uses_default(harness) -> None:
    harness.feed_fixture("rate_limit_bare")
    with pytest.raises(TransientError) as exc:
        _run(harness, "cosint_probe")
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.retry_after_s == 60.0
    assert harness.retry_attempts == 0


@pytest.mark.parametrize("raw,expected", [
    ("30", 30.0), ("0", 1.0), ("-5", 1.0), ("86400", 3600.0),
    ("inf", 60.0), ("nan", 60.0), ("1e400", 60.0),
    ("Wed, 21 Oct 2026 07:28:00 GMT", 60.0), ("", 60.0), (None, 60.0),
])
def test_retry_after_is_bounded(harness, raw, expected) -> None:
    import inspect
    mod = inspect.getmodule(type(harness.module))
    assert mod._retry_after(raw) == expected


# ------------------------------------------------------------- plafonds

def _big_response(user: str, count: int) -> dict:
    return {
        "objects": [{"package": {
            "name": f"pkg-{i}",
            "maintainers": [{"username": user, "email": f"addr{i}@example.org"}],
            "links": {"repository": f"https://github.com/owner-{i}/repo-{i}"},
        }} for i in range(count)],
        "total": count,
    }


def test_findings_are_capped_on_a_large_response(harness) -> None:
    from collections import Counter
    from core.sdk import Finding
    found = list(harness.module._parse(_big_response("cosint_probe", 250), "cosint_probe",
                                       Finding.evidence_hash(b"x"), harness.ctx))
    assert Counter(f.field for f in found) == {
        "profile_url": 1, "username": 1, "email": 3,
        # Les depots tiennent dans UNE ligne de detail (ils creaient trois
        # entites URL, souvent celles d'une organisation).
        "package_count": 1, "package": 5, "repositories": 1,
    }
    _assert_contract(harness, found)


def test_lookalike_username_is_not_an_exact_match(harness) -> None:
    """Un identifiant du registre ecrit avec un caractere non ASCII qui se
    replie sur la cible (signe kelvin) n'est pas la personne recherchee."""
    from core.sdk import Finding
    data = _big_response("Kelvin", 3)
    assert list(harness.module._parse(data, "kelvin", Finding.evidence_hash(b"x"),
                                      harness.ctx)) == []
    # Temoin : la meme reponse avec l'identifiant ASCII est bien un hit.
    control = _big_response("Kelvin", 3)
    found = list(harness.module._parse(control, "kelvin", Finding.evidence_hash(b"x"),
                                       harness.ctx))
    assert ("username", "Kelvin") in _pairs(found)


# ----------------------------------------------------------- normalisation

@pytest.mark.parametrize("raw,expected", [
    ("cosint_probe", "cosint_probe"),
    ("  @cosint_probe ", "cosint_probe"),
    ("~cosint_probe", "cosint_probe"),
    ("Jane.Doe-99", "jane.doe-99"),
    ("https://www.npmjs.com/~cosint_probe", "cosint_probe"),
    ("npmjs.com/~cosint_probe?activeTab=packages", "cosint_probe"),
    ("http://npmjs.com/~Jane.Doe-99/", "jane.doe-99"),
    ("a", "a"),
    ("a" * 64, "a" * 64),
])
def test_normalisation_accepted(harness, raw, expected) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, raw) == []
    assert [str(r.url) for r in harness.requests] == [SEARCH.format(expected)]


@pytest.mark.parametrize("raw", [
    "", "   ", "@", "~", "-leading", ".leading", "_leading", "a" * 65, "two words",
    "user:admin", "user&size=250", "user%20x", "user/../x", "user\nname", "évé",
    "someone@example.org", "@scope/package", "x" * 400,
    "https://www.npmjs.com/package/probe-lantern", "https://www.npmjs.com/",
    "https://github.com/~cosint_probe", "https://registry.npmjs.org/~cosint_probe",
    "ftp://npmjs.com/~cosint_probe", "npmjs.com/cosint_probe",
    # Signe kelvin : replie sur "k" par lower(), donc refuse avant.
    "Kelvin", "https://www.npmjs.com/~Kelvin", "ｊdoe",
])
def test_normalisation_rejected_without_request(harness, raw) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw) == []
    assert harness.requests == []


@pytest.mark.parametrize("value", [None, 42, b"cosint_probe", ["cosint_probe"]])
def test_non_string_value_is_a_clean_miss(harness, value) -> None:
    harness.feed_fixture("hit")
    target = Target(kind="username", value="placeholder")
    object.__setattr__(target, "value", value)
    assert list(harness.module.run(target, harness.ctx)) == []
    assert harness.requests == []


def test_cancel_before_request(harness) -> None:
    from core.sdk import ModuleCancelled
    harness.feed_fixture("hit")
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(harness, "cosint_probe")
    assert harness.requests == []


# ------------------------------------------------------ gate et fichiers

def test_fixture_probes_pass() -> None:
    """Memes sondes que `cosint module probe` : hit, miss, blocked, soft_404."""
    results = run_fixture_probes(MODULE_ROOT)
    assert [r["fixture"] for r in results] == ["hit", "miss", "blocked", "soft_404"]
    assert all(r["status"] == "PASS" for r in results), results


def test_lint_is_clean() -> None:
    from core.linter import lint_module
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert report.issues == []


def test_manifest_author_and_no_at_sign() -> None:
    text = (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")
    assert "@" not in text
    from core.sdk.testing import _load_manifest
    mf = _load_manifest(MODULE_ROOT)
    assert mf.slug == MODULE_ROOT.name == "npm_maintainer"
    assert mf.trust_tier.value == "local"
    assert mf.author.email is None
    assert mf.author.url is not None
    assert mf.scope.domains == ["registry.npmjs.org"]


def test_market_json_shape() -> None:
    data = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert set(data) == {"name", "description", "notice", "entityTypes"}
    assert data["entityTypes"] == []
    for key, limit in (("name", 200), ("description", 500), ("notice", 800)):
        assert {"fr", "en"} <= set(data[key]) <= {"fr", "en", "pl"}
        for text in data[key].values():
            assert isinstance(text, str) and 0 < len(text) <= limit
    assert "@" not in json.dumps(data, ensure_ascii=False)


def test_fixtures_hold_only_synthetic_addresses() -> None:
    import re
    pattern = re.compile(r"[A-Za-z0-9._%+\-]+@([A-Za-z0-9.\-]+\.[A-Za-z]{2,})")
    for path in (MODULE_ROOT / "fixtures").iterdir():
        for domain in pattern.findall(path.read_text(encoding="utf-8")):
            assert domain == "example.org", f"{path.name}: {domain}"
