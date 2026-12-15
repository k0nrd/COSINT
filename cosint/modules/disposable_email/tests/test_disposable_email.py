"""Tests HORS LIGNE de disposable_email.

Le module n'appelle jamais le reseau : les fixtures `hit.json` / `miss.json`
decrivent des cas (cible -> champs attendus) rejoues contre la liste CC0
embarquee, et le harness core.sdk.testing (httpx.MockTransport) sert a
prouver qu'aucune requete n'est emise, meme quand une fixture est chargee
(y compris une page de challenge Cloudflare ou un 429).
"""
from __future__ import annotations

import hashlib
import inspect
import json
from pathlib import Path

import pytest

from core.sdk import Degraded, ModuleStatus, Target
from core.sdk.testing import module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"
DATA = MODULE_ROOT / "data"


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


HIT_CASES = _load("hit.json")["cases"]
MISS = _load("miss.json")


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


def _run(harness, value: str, kind: str):
    return list(harness.module.run(Target(kind=kind, value=value), harness.ctx))


def _by_field(findings):
    return {f.field: f for f in findings}


# ------------------------------------------------------------------ hits

@pytest.mark.parametrize("case", HIT_CASES, ids=[c["target"] for c in HIT_CASES])
def test_hit_cases(harness, case) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, case["target"], case["kind"])
    assert [f.field for f in findings] == ["domain", "disposable"]
    got = _by_field(findings)
    assert got["domain"].value == case["domain"]
    assert got["domain"].confidence == 0.99
    assert got["domain"].site == "disposable-email-domains"
    assert got["disposable"].value == "true"
    assert got["disposable"].confidence == 0.95
    assert got["disposable"].url == (
        "https://github.com/disposable-email-domains/disposable-email-domains"
    )
    assert harness.requests == [], "module hors ligne : aucune requete attendue"


def test_hit_exact_fields(harness) -> None:
    findings = _run(harness, "someone@mailinator.com", "email")
    for f in findings:
        assert f.field in harness.module.manifest.pii_classes
        assert 0.0 <= f.confidence <= 1.0
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
        assert f.rgpd_basis == "metadonnee technique"
        assert len(f.raw_evidence) == 16
        assert f.fetched_at.tzinfo is not None
    # aucune donnee de la partie locale (identite) ne sort du module
    assert all("someone" not in f.value for f in findings)


# ---------------------------------------------------------------- misses

@pytest.mark.parametrize("case", MISS["not_listed"], ids=[c["target"] for c in MISS["not_listed"]])
def test_not_listed_cases(harness, case) -> None:
    harness.feed_fixture("miss")
    got = _by_field(_run(harness, case["target"], case["kind"]))
    assert set(got) == {"domain", "disposable"}
    assert got["domain"].value == case["domain"]
    assert got["disposable"].value == "false"
    assert got["disposable"].confidence == 0.60
    assert harness.requests == []


@pytest.mark.parametrize("value", MISS["invalid"])
@pytest.mark.parametrize("kind", ["email", "domain"])
def test_invalid_targets_yield_nothing(harness, value, kind) -> None:
    assert _run(harness, value, kind) == []
    assert harness.ctx.audit_log.findings_emitted == 0


def test_listed_parent_not_child_of_unrelated(harness) -> None:
    """Un suffixe partiel ne doit pas matcher : 'xmailinator.com' n'est pas liste."""
    entries = (DATA / "disposable_email_blocklist.conf").read_text("utf-8").split()
    assert "xmailinator.com" not in entries
    got = _by_field(_run(harness, "a@xmailinator.com", "email"))
    assert got["disposable"].value == "false"


# ------------------------------------------- offline vs fixtures reseau

@pytest.mark.parametrize("fixture", ["blocked", "rate_limit", "miss"])
def test_network_fixtures_are_ignored(harness, fixture) -> None:
    """Challenge Cloudflare / 429 / 404 servis : aucun effet, aucune requete,
    ni Blocked ni TransientError (le module ne touche pas au reseau)."""
    harness.feed_fixture(fixture)
    got = _by_field(_run(harness, "someone@mailinator.com", "email"))
    assert got["disposable"].value == "true"
    assert harness.requests == []
    assert harness.fixture_hits(fixture) == 0


def test_module_source_never_uses_http_session() -> None:
    src = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert "http_session." not in src
    assert "http_session(" not in src


# ------------------------------------------------------ data et probe

def test_bundled_list_integrity() -> None:
    raw = (DATA / "disposable_email_blocklist.conf").read_bytes()
    readme = (MODULE_ROOT / "README.md").read_text(encoding="utf-8")
    assert hashlib.sha256(raw).hexdigest() in readme, "SHA-256 du README perime"
    assert (DATA / "LICENSE.txt").read_text(encoding="utf-8").startswith("CC0 1.0")


def test_probe_ok_with_bundled_list(harness) -> None:
    assert harness.module.probe(harness.ctx) == ModuleStatus.OK


def _impl(harness):
    """Module Python reellement charge par le harness (pas une copie)."""
    mod = inspect.getmodule(type(harness.module))
    assert mod is not None
    return mod


def test_probe_degraded_and_run_degraded_on_bad_list(harness, monkeypatch, tmp_path) -> None:
    mod = _impl(harness)
    orig_load = mod.load_blocklist.__wrapped__
    short = mod.parse_blocklist(b"# commentaire\nmailinator.com\n\n")
    missing = orig_load(tmp_path / "absent.conf")
    undecodable = mod.parse_blocklist(b"\xff\xfe\x00bad")
    assert missing == (frozenset(), "")
    assert undecodable == (frozenset(), "")
    for result in (short, missing, undecodable):
        monkeypatch.setattr(mod, "load_blocklist", lambda _r=result: _r)
        assert harness.module.probe(harness.ctx) == ModuleStatus.DEGRADED
        with pytest.raises(Degraded):
            _run(harness, "someone@mailinator.com", "email")


def test_loader_ignores_comments_and_blank_lines(harness) -> None:
    mod = _impl(harness)
    entries, digest = mod.parse_blocklist(
        b"# header\n\nMailinator.COM\r\n  spaced.org  \n#x.com\n"
    )
    assert entries == frozenset({"mailinator.com", "spaced.org"})
    assert len(digest) == 16


def test_bundled_list_loads_fully(harness) -> None:
    entries, _ = _impl(harness).load_blocklist()
    assert len(entries) > 10000
    assert "mailinator.com" in entries
    assert "gmail.com" not in entries


def test_cancel_checked(harness) -> None:
    from core.sdk import ModuleCancelled
    harness.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(harness, "someone@mailinator.com", "email")


def test_fixture_probes_documented_limits() -> None:
    """Module `offline: true` : run_fixture_probes ne rejoue que `miss`. La
    cible fixe 'cosint_probe' n'est pas un nom d'hote : aucun Finding. `hit` et
    `blocked` dependent d'une reponse HTTP que le module ne lit jamais : elles
    ne sont pas rejouees (documente au README)."""
    res = {r["fixture"]: r["status"] for r in run_fixture_probes(MODULE_ROOT)}
    assert res == {"miss": "PASS"}
