"""Tests hors ligne de openpgp_key_lookup (harness core.sdk.testing / MockTransport).

Toutes les valeurs sont synthetiques (adresses sur example.org, cle factice).
"""
from __future__ import annotations

import base64
import inspect
import struct
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import httpx
import pytest

from core.linter import lint_module
from core.sdk import Blocked, BlockedReason, Degraded, ModuleCancelled, Target, TransientError
from core.sdk.testing import (
    CLOUDFLARE,
    ModuleHarness,
    expects_blocked_by,
    module_harness,
    run_fixture_probes,
)

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = MODULE_ROOT / "fixtures"

EMAIL = "camille.exemple@example.org"
FPR = "004685007B80F7535E2CBAA5B460988D637B9E1A"
KEY_URL = f"https://keys.openpgp.org/vks/v1/by-fingerprint/{FPR}"
LOOKUP_URL = "https://keys.openpgp.org/vks/v1/by-email/camille.exemple%40example.org"
BEGIN = "-----BEGIN PGP PUBLIC KEY BLOCK-----"
END = "-----END PGP PUBLIC KEY BLOCK-----"


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


class RoutedHarness(ModuleHarness):
    """Harness dont le transport repond via une fonction `route`."""

    def __init__(self, module_root: Path,
                 route: Callable[[httpx.Request], httpx.Response],
                 robots: str | None = None) -> None:
        self._route = route
        self._robots_txt = robots
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        if request.url.path == "/robots.txt":
            if self._robots_txt:
                return httpx.Response(200, text=self._robots_txt)
            return httpx.Response(404, text="")
        self.requests.append(request)
        return self._route(request)


@pytest.fixture
def routed():
    made: list[RoutedHarness] = []

    def factory(route: Callable[[httpx.Request], httpx.Response],
                robots: str | None = None) -> RoutedHarness:
        h = RoutedHarness(MODULE_ROOT, route, robots)
        made.append(h)
        return h

    yield factory
    for h in made:
        h.close()


def _run(h, value: str = EMAIL):
    return list(h.module.run(Target(kind="email", value=value), h.ctx))


def _pairs(findings):
    return [(f.field, f.value) for f in findings]


def _mod():
    """Module charge par le harness (fonctions pures du module)."""
    with module_harness(module_root=MODULE_ROOT) as h:
        mod = inspect.getmodule(type(h.module))
    assert mod is not None
    return mod


def _packet_line(*, version: int = 4, stamp: int = 1614834367, header: bytes = b"\xc6\x33") -> str:
    """Premiere ligne base64 d'un paquet de cle publique factice."""
    raw = header + bytes([version]) + struct.pack(">I", stamp) + b"\x16" + b"\x00" * 40
    return base64.b64encode(raw).decode()[:64]


def _armored(comments: list[str], first_line: str | None = None, *, blank: bool = True) -> str:
    lines = [BEGIN] + [f"Comment: {c}" for c in comments]
    if blank:
        lines.append("")
    lines += [first_line if first_line is not None else _packet_line(), "=AAAA", END, ""]
    return "\n".join(lines)


def _key_response(text: str) -> httpx.Response:
    return httpx.Response(200, content=text.encode(),
                          headers={"content-type": "application/pgp-keys"})


# ------------------------------------------------------------------ hit

def test_lookup_hit_exact_findings(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness)

    assert _pairs(findings) == [
        ("pgp_fingerprint", FPR),
        ("key_url", KEY_URL),
        ("name", "Camille Exemple"),
        ("created_at", "2021-03-04T05:06:07Z"),
    ]
    conf = {f.field: f.confidence for f in findings}
    assert conf == {"pgp_fingerprint": 0.90, "key_url": 0.90, "name": 0.75, "created_at": 0.80}
    for f in findings:
        assert f.site == "keys.openpgp.org"
        assert f.url == KEY_URL
        assert f.field in harness.module.manifest.pii_classes
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) == pytest.approx(f.confidence)
        assert f.rgpd_basis == "donnee publique volontairement publiee"
        assert "@" not in f.value

    assert len(harness.requests) == 1
    req = harness.requests[0]
    assert req.method == "GET"
    assert req.url.raw_path == b"/vks/v1/by-email/camille.exemple%40example.org"
    assert req.url.host == "keys.openpgp.org"
    assert harness.egress_hosts == set(harness.module.manifest.scope.domains)
    assert harness.retry_attempts == 0


def test_emitted_fields_equal_pii_classes(harness) -> None:
    harness.feed_fixture("hit")
    assert {f.field for f in _run(harness)} == set(harness.module.manifest.pii_classes)
    assert set(harness.module.manifest.pii_classes) == {
        "pgp_fingerprint", "key_url", "name", "created_at"}


@pytest.mark.parametrize("raw", [
    "camille.exemple@example.org",
    "  Camille.Exemple@Example.ORG \n",
    "mailto:camille.exemple@example.org",
    "MAILTO: CAMILLE.EXEMPLE@EXAMPLE.ORG",
])
def test_normalisation_single_url(harness, raw) -> None:
    harness.feed_fixture("hit")
    assert _run(harness, raw)
    assert [r.url.raw_path for r in harness.requests] == [
        b"/vks/v1/by-email/camille.exemple%40example.org"]


def test_special_characters_are_percent_encoded(routed) -> None:
    h = routed(lambda req: httpx.Response(404, text="No key found"))
    assert _run(h, "a+b/c?d#e&f=g@example.org") == []
    assert h.requests[0].url.raw_path == (
        b"/vks/v1/by-email/a%2Bb%2Fc%3Fd%23e%26f%3Dg%40example.org")
    assert h.requests[0].url.query == b""


# ------------------------------------------------------------------ miss

def test_lookup_miss(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "nobody@example.org") == []
    assert len(harness.requests) == 1
    assert harness.retry_attempts == 0


def test_bad_request_is_a_clean_miss(routed) -> None:
    h = routed(lambda req: httpx.Response(400, text="Invalid address"))
    assert _run(h) == []
    assert len(h.requests) == 1


@pytest.mark.parametrize("raw", [
    "", "   ", "mailto:", "plainaddress", "john.doe", "@example.org", "user@",
    "user@localhost", "a@b@example.org", "user name@example.org", "user@exa mple.org",
    "user@-example.org", "user@example-.org", "user@example..org", ".user@example.org",
    "user.@example.org", "us..er@example.org", "user@example.123", "usér@example.org",
    "user@exämple.org", "<user@example.org>", "user@example.org/path", "user@[::1]",
    "https://example.org/user", "x" * 65 + "@example.org", "u@" + "a" * 250 + ".org",
    "user@example.org\nX-Injected: 1", "cosint_probe@", "cosint probe",
    # Non ASCII qui se replie sur de l'ASCII en minuscules (signe kelvin) :
    # ne doit pas devenir une autre adresse.
    "\u212aamille@example.org", "user@example.or\u212a",
])
def test_invalid_target_no_request(routed, raw) -> None:
    h = routed(lambda req: httpx.Response(599))
    target = Target(kind="email", value=raw)
    assert h.module.accepts_target(target) is False
    assert _run(h, raw) == []
    assert h.requests == []


def test_non_string_value_is_refused() -> None:
    mod = _mod()
    assert mod.normalize_email(None) == ""
    assert mod.normalize_email(42) == ""
    assert mod.lookup_value(None) == ""


@pytest.mark.parametrize("raw", [
    "a@example.org", "first.last+tag@sub.example.org", "o'neil_x@example.co.uk",
    "x" * 64 + "@example.org",
])
def test_valid_target_accepted(harness, raw) -> None:
    assert harness.module.accepts_target(Target(kind="email", value=raw)) is True


# ------------------------------------------------------------------ erreurs

def test_rate_limit_429(harness) -> None:
    harness.feed_fixture("rate_limit")
    with pytest.raises(TransientError) as exc:
        _run(harness)
    assert not isinstance(exc.value, Blocked)
    assert exc.value.retry_after_s == 3.0
    assert harness.fixture_hits("rate_limit") == 1
    assert harness.retry_attempts == 0


def test_rate_limit_without_header_defaults_to_60s(routed) -> None:
    h = routed(lambda req: httpx.Response(429, text="Too Many Requests"))
    with pytest.raises(TransientError) as exc:
        _run(h)
    assert exc.value.retry_after_s == 60.0
    assert len(h.requests) == 1


def test_rate_limit_garbage_header(routed) -> None:
    h = routed(lambda req: httpx.Response(429, headers={"Retry-After": "soon"}))
    with pytest.raises(TransientError) as exc:
        _run(h)
    assert exc.value.retry_after_s == 60.0


@expects_blocked_by(CLOUDFLARE)
def test_blocked(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness)
    finally:
        assert harness.retry_attempts == 0


def test_blocked_403_wall_hides_the_address(routed) -> None:
    h = routed(lambda req: httpx.Response(403, text="Forbidden"))
    with pytest.raises(Blocked) as exc:
        _run(h)
    assert exc.value.reason == BlockedReason.WALL_403
    assert "@" not in str(exc.value) and "%40" not in str(exc.value)


@pytest.mark.parametrize("status", [500, 502, 504])
def test_upstream_5xx_transient(routed, status) -> None:
    h = routed(lambda req: httpx.Response(status, text="upstream error"))
    with pytest.raises(TransientError, match=f"upstream {status}") as exc:
        _run(h)
    assert not isinstance(exc.value, Blocked)
    assert "example.org" not in str(exc.value)
    assert len(h.requests) == 1


def test_unexpected_status_transient(routed) -> None:
    h = routed(lambda req: httpx.Response(418, text="teapot"))
    with pytest.raises(TransientError, match="status inattendu 418"):
        _run(h)
    assert len(h.requests) == 1


@pytest.mark.parametrize("body", [
    "",
    "<html><body>maintenance</body></html>",
    "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nxjMEYEBqvxYJKwYBBAHaRw8B\n",
    "-----BEGIN PGP PUBLIC KEY BLOCK-----\nComment: not a fingerprint\n\nxjME\n",
    "-----BEGIN PGP MESSAGE-----\nComment: " + "AB" * 20 + "\n\nxjME\n",
])
def test_unexpected_200_body_degraded(routed, body) -> None:
    h = routed(lambda req: _key_response(body))
    # Degraded est un alias de TransientError : le message distingue le cas.
    with pytest.raises(Degraded, match="format inattendu"):
        _run(h)
    assert len(h.requests) == 1


def test_out_of_scope_redirect_degraded(routed) -> None:
    h = routed(lambda req: httpx.Response(
        302, headers={"location": "https://elsewhere.example.net/key"}))
    with pytest.raises(Degraded, match="requete refusee: ScopeViolation"):
        _run(h)
    assert h.egress_hosts == {"keys.openpgp.org"}
    assert len(h.requests) == 1


def test_robots_disallow_is_blocked(routed) -> None:
    h = routed(lambda req: httpx.Response(599), robots="User-Agent: *\nDisallow: /vks/\n")
    with pytest.raises(Blocked) as exc:
        _run(h)
    assert exc.value.reason == BlockedReason.ROBOTS_DISALLOW
    assert h.requests == []


def test_cancelled_before_request(routed) -> None:
    h = routed(lambda req: httpx.Response(599))
    h.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(h)
    assert h.requests == []


# ------------------------------------------------------------------ parsing

def test_real_shape_two_octet_length_and_truncated_uid(routed) -> None:
    """Forme de la reponse reelle : longueur sur deux octets, identite tronquee."""
    spaced = "ABCD 0123 ABCD 0123 ABCD  0123 ABCD 0123 ABCD 0123"
    stamp = int(datetime(2014, 12, 15, 9, 54, 2, tzinfo=timezone.utc).timestamp())
    body = _armored(
        [spaced, "Equipe Exemple Projet (cle de signature) <equipe@exempl"],
        _packet_line(stamp=stamp, header=b"\xc6\xc1\x4d"),
    )
    h = routed(lambda req: _key_response(body))
    fpr = "ABCD0123" * 5
    assert _pairs(_run(h, "equipe@exemple-projet.example.org")) == [
        ("pgp_fingerprint", fpr),
        ("key_url", f"https://keys.openpgp.org/vks/v1/by-fingerprint/{fpr}"),
        ("name", "Equipe Exemple Projet"),
        ("created_at", "2014-12-15T09:54:02Z"),
    ]


def test_multiple_user_ids(routed) -> None:
    body = _armored([
        "abcd0123" * 5,
        "Camille Exemple <camille.exemple@example.org>",
        "Camille Exemple (travail) <camille@travail.example.org>",
        "C. Exemple <c.exemple@example.net>",
        "<sans.nom@example.org>",
        "seule.adresse@example.org",
        "\"Dana Test\" <dana@example.org>",
    ])
    h = routed(lambda req: _key_response(body))
    findings = _run(h)
    names = [(f.value, f.confidence) for f in findings if f.field == "name"]
    assert names == [("Camille Exemple", 0.75), ("C. Exemple", 0.60), ("Dana Test", 0.60)]
    assert findings[0].value == "ABCD0123" * 5
    for f in findings:
        assert "@" not in f.value


def test_complete_address_must_equal_target(routed) -> None:
    """Chevron fermant present : egalite stricte, pas un simple prefixe."""
    body = _armored(["AB" * 20, "Ann Test <ann@example.org>"])
    h = routed(lambda req: _key_response(body))
    names = [(f.value, f.confidence) for f in _run(h, "ann@example.organic.example.org")
             if f.field == "name"]
    assert names == [("Ann Test", 0.60)]


def test_truncated_address_matches_by_prefix_only(routed) -> None:
    body = _armored(["AB" * 20, "Ann Test <ann@exam", "Bob Test <bob@exam"])
    h = routed(lambda req: _key_response(body))
    names = [(f.value, f.confidence) for f in _run(h, "ann@example.org") if f.field == "name"]
    assert names == [("Ann Test", 0.75), ("Bob Test", 0.60)]


def test_control_characters_removed_from_name(routed) -> None:
    body = _armored(["AB" * 20, "Ann\x07Test\x1b[31m <ann@example.org>"])
    h = routed(lambda req: _key_response(body))
    names = [f.value for f in _run(h, "ann@example.org") if f.field == "name"]
    assert names == ["Ann Test [31m"]
    assert all(ch.isprintable() for ch in names[0])


def test_finding_count_is_capped(routed) -> None:
    body = _armored(["AB" * 20] + [f"Personne {i} <p{i}@example.org>" for i in range(30)])
    h = routed(lambda req: _key_response(body))
    findings = _run(h)
    assert len(findings) == 8  # empreinte, lien, cinq noms, date
    assert all(len(f.value) <= 200 for f in findings)


def test_user_id_cap(routed) -> None:
    body = _armored(["AB" * 20] + [f"Personne {i} <p{i}@example.org>" for i in range(12)])
    h = routed(lambda req: _key_response(body))
    assert sum(1 for f in _run(h) if f.field == "name") == 5


def test_fingerprint_only_key(routed) -> None:
    body = _armored(["AB" * 20])
    h = routed(lambda req: _key_response(body))
    assert [f.field for f in _run(h)] == ["pgp_fingerprint", "key_url", "created_at"]


def test_long_fingerprint_and_crlf(routed) -> None:
    body = _armored(["cd" * 32, "Camille Exemple <camille.exemple@example.org>"],
                    _packet_line(version=6)).replace("\n", "\r\n")
    h = routed(lambda req: _key_response(body))
    findings = _run(h)
    assert findings[0].value == "CD" * 32
    assert [f.field for f in findings] == ["pgp_fingerprint", "key_url", "name", "created_at"]


@pytest.mark.parametrize("first_line", [
    "!!!! pas du base64 !!!!",
    "QUJD",                                              # trop court
    base64.b64encode(b"\x00" * 48).decode(),             # bit de paquet absent
    base64.b64encode(b"\xcd\x33" + b"\x04" * 46).decode(),  # paquet identite, pas cle
    _packet_line(version=3),                             # version non geree
    _packet_line(stamp=0),                               # avant 1991
    _packet_line(stamp=4102444800),                      # dans le futur (2100)
    _packet_line(header=b"\xc6\xe1"),                    # longueur partielle
])
def test_unreadable_creation_date_is_skipped(routed, first_line) -> None:
    body = _armored(["AB" * 20, "Camille Exemple <camille.exemple@example.org>"], first_line)
    h = routed(lambda req: _key_response(body))
    assert [f.field for f in _run(h)] == ["pgp_fingerprint", "key_url", "name"]


@pytest.mark.parametrize("header", [b"\x99\x00\x33", b"\x98\x33", b"\xc6\xff\x00\x00\x00\x33"])
def test_creation_date_other_packet_headers(routed, header) -> None:
    body = _armored(["AB" * 20], _packet_line(header=header))
    h = routed(lambda req: _key_response(body))
    assert _pairs(_run(h))[-1] == ("created_at", "2021-03-04T05:06:07Z")


def test_headers_without_blank_line(routed) -> None:
    body = _armored(["AB" * 20, "Camille Exemple <camille.exemple@example.org>"], blank=False)
    h = routed(lambda req: _key_response(body))
    assert [f.field for f in _run(h)] == ["pgp_fingerprint", "key_url", "name", "created_at"]


def test_split_user_id() -> None:
    split = _mod().split_user_id
    assert split("Camille Exemple (demo) <camille@example.org>") == (
        "Camille Exemple", "camille@example.org", True)
    assert split("Camille Exemple <camille@exa") == ("Camille Exemple", "camille@exa", False)
    assert split("  Camille   Exemple  ") == ("Camille Exemple", "", False)
    assert split("<Camille@Example.org>") == ("", "camille@example.org", True)
    assert split("camille@example.org") == ("", "camille@example.org", False)
    assert split("") == ("", "", False)


# ------------------------------------------------------------------ sonde / gate

def test_probe_sends_no_request(harness) -> None:
    assert harness.module.probe(harness.ctx).value == "ok"
    assert harness.requests == []


def test_fixture_probes_all_pass() -> None:
    res = {r["fixture"]: r["status"] for r in run_fixture_probes(MODULE_ROOT)}
    assert res == {"hit": "PASS", "miss": "PASS", "blocked": "PASS"}


def test_probe_sentinel_sends_no_address(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "cosint_probe") == []
    assert [r.url.raw_path for r in harness.requests] == [b"/vks/v1/by-email/cosint_probe"]


def test_lint_ok() -> None:
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert [i.as_dict() for i in report.errors] == []
    assert report.ok


def test_manifest_gate_rules(harness) -> None:
    mf = harness.module.manifest
    assert mf.slug == "openpgp_key_lookup" == MODULE_ROOT.name
    assert mf.trust_tier.value == "local"
    assert mf.author.name == "COSINT"
    assert mf.author.email is None and mf.author.url is not None
    assert [k.value for k in mf.targets] == ["email"]
    assert mf.scope.domains == ["keys.openpgp.org"]
    assert mf.robots_override is False
    assert "@" not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


def test_fixtures_hold_only_synthetic_addresses() -> None:
    import re
    pat = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
    for path in FIXTURES.iterdir():
        raw = path.read_bytes()
        texts = [raw.decode("utf-8")]
        if path.name == "hit.txt":
            b64 = "".join(l for l in texts[0].splitlines()
                          if l and not l.startswith(("-", "Comment", "=")))
            texts.append(base64.b64decode(b64).decode("latin-1"))
        for text in texts:
            for addr in pat.findall(text):
                assert addr.endswith("@example.org"), (path.name, addr)


def test_key_link_is_a_detail_not_a_url_entity(harness) -> None:
    # Regression : le lien de la cle, deja source de chaque resultat, creait en
    # plus une entite URL sur le tableau.
    harness.feed_fixture("hit")
    fields = [f.field for f in _run(harness)]
    assert "key_url" in fields
    assert "url" not in fields
