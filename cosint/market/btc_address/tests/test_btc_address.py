"""Tests hors ligne de btc_address.

Le harness standard (core.sdk.testing.module_harness) sert la fixture courante
a chaque requete : il couvre les sondes hit/miss/blocked. RoutedHarness
sous-classe ModuleHarness pour repondre avec un statut, des en-tetes ou un
corps choisis par le test — toujours via httpx.MockTransport, sans reseau ni
DNS.

Les adresses des fixtures sont synthetiques (derivees d'une empreinte sans
cle privee connue). Les adresses segwit `BIP173_*` / `BIP350_*` sont les
vecteurs de test publics des specifications BIP 173 et BIP 350.
"""
from __future__ import annotations

import hashlib
import inspect
import json
from pathlib import Path
from typing import Callable, Optional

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
FIX = MODULE_ROOT / "fixtures"

# Adresses synthetiques des fixtures.
P2PKH = "1EtLP7EEn28m5x9BfuJQLKTHYSqCgwxhdw"
P2SH = "3FaMJeigKvT9B7qcnzxzkwpDgy7vJ2pRr7"
SEGWIT = "bc1qnp8sw8ed87scwgmmnu6wx997uhfxfv86zsf8gk"
TAPROOT = "bc1p6q0mgjexjf9mxvcy5pfgzwckfa8fc0mzk9ztagky58egr6kkey9s4mh0p5"
# Vecteurs publics des BIP.
BIP173_P2WPKH = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"
BIP350_TAPROOT = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"

API = "https://mempool.space/api/address/"
PAGE = "https://mempool.space/address/"

Route = Callable[[httpx.Request], httpx.Response]


def _fx(name: str, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(status, headers=headers or {}, content=(FIX / name).read_bytes())


def _json(payload: object, status: int = 200) -> httpx.Response:
    return httpx.Response(status, json=payload)


def _stats(address: str = P2PKH, *, funded: object = 5000, spent: object = 1000,
           txs: object = 2, pending: object = 0) -> dict:
    return {
        "address": address,
        "chain_stats": {"funded_txo_count": 2, "funded_txo_sum": funded,
                        "spent_txo_count": 1, "spent_txo_sum": spent, "tx_count": txs},
        "mempool_stats": {"funded_txo_count": 0, "funded_txo_sum": 0,
                          "spent_txo_count": 0, "spent_txo_sum": 0, "tx_count": pending},
    }


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse est fournie par le test."""

    def __init__(self, module_root: Path) -> None:
        self.route: Optional[Route] = None
        super().__init__(module_root)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        with self._lock:
            self.requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        assert self.route is not None, "route non definie"
        return self.route(request)

    def answer(self, response: httpx.Response) -> None:
        self.route = lambda _req: response


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


@pytest.fixture
def routed():
    h = RoutedHarness(MODULE_ROOT)
    try:
        yield h
    finally:
        h.close()


@pytest.fixture
def mod(harness):
    """Module Python charge par le harness (fonctions de validation)."""
    return inspect.getmodule(type(harness.module))


def _run(h: ModuleHarness, value: object, kind: str = "meta") -> list:
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))  # type: ignore[arg-type]


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


# ------------------------------------------------------------------ hit


def test_hit_exact_findings(routed) -> None:
    routed.answer(_fx("hit.json"))
    findings = _run(routed, P2PKH)

    assert _fields(findings) == [
        ("balance_btc", "2.37654322"),
        ("received_btc", "12.50000000"),
        ("spent_btc", "10.12345678"),
        ("tx_count", "51"),
    ]
    for f in findings:
        assert f.site == "mempool.space"
        assert f.url == PAGE + P2PKH
        assert f.field in routed.module.manifest.pii_classes
        assert f.confidence == pytest.approx(0.95)
        assert sum(f.confidence_breakdown.values()) == pytest.approx(0.95)
        assert f.rgpd_basis == "metadonnee technique"
        assert len(f.raw_evidence) == 16

    # Une seule requete, dans le scope, sans retry.
    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.method == "GET"
    assert str(req.url) == API + P2PKH
    assert routed.egress_hosts == {"mempool.space"}
    assert routed.retry_attempts == 0


def test_hit_probe_fixture(harness) -> None:
    # La sonde passe « cosint_probe » : l'adresse est lue dans la reponse.
    harness.feed_fixture("hit")
    findings = _run(harness, "cosint_probe")
    assert findings[0].field == "balance_btc"
    assert findings[0].url == PAGE + P2PKH
    assert str(harness.requests[0].url) == API + "cosint_probe"


def test_no_finding_becomes_an_entity(routed) -> None:
    # Champs que le tableau transforme en entites (FINDING_FIELD_TO_ENTITY_TYPE,
    # src/shared/cosintModules.ts) : le module n'en emet aucun. Tout se range
    # sur la fiche du portefeuille, aucun noeud n'est cree.
    entity_fields = {
        "handle", "username", "profile", "profile_url", "display_name", "name",
        "full_name", "email", "phone", "domain", "url", "website", "avatar_url",
        "ip_address", "mx_host", "nameserver", "mail_provider", "dns_record",
        "registrar", "company", "country", "location", "carrier", "did",
        "breach_name",
    }
    assert not set(routed.module.manifest.pii_classes) & entity_fields
    routed.answer(_fx("hit_pending.json"))
    findings = _run(routed, SEGWIT)
    assert not {f.field for f in findings} & entity_fields
    assert len(findings) <= 5
    assert len({f.url for f in findings}) == 1


def test_pending_transactions_add_one_line(routed) -> None:
    routed.answer(_fx("hit_pending.json"))
    assert _fields(_run(routed, SEGWIT)) == [
        ("balance_btc", "0.00150000"),
        ("received_btc", "0.00150000"),
        ("spent_btc", "0.00000000"),
        ("tx_count", "3"),
        ("unconfirmed_tx_count", "2"),
    ]


def test_only_unconfirmed_activity_is_a_hit(routed) -> None:
    routed.answer(_json(_stats(funded=0, spent=0, txs=0, pending=1)))
    assert _fields(_run(routed, P2PKH)) == [
        ("balance_btc", "0.00000000"),
        ("received_btc", "0.00000000"),
        ("spent_btc", "0.00000000"),
        ("tx_count", "0"),
        ("unconfirmed_tx_count", "1"),
    ]


def test_missing_mempool_stats_is_tolerated(routed) -> None:
    payload = _stats()
    del payload["mempool_stats"]
    routed.answer(_json(payload))
    assert [f.field for f in _run(routed, P2PKH)] == [
        "balance_btc", "received_btc", "spent_btc", "tx_count",
    ]


def test_large_amounts_have_no_float_rounding(routed) -> None:
    routed.answer(_json(_stats(funded=2_099_999_997_690_000, spent=1, txs=9)))
    values = dict(_fields(_run(routed, P2PKH)))
    assert values["received_btc"] == "20999999.97690000"
    assert values["balance_btc"] == "20999999.97689999"
    assert values["spent_btc"] == "0.00000001"


@pytest.mark.parametrize("value,sent", [
    (f"  {P2PKH}\n", P2PKH),
    (f"bitcoin:{P2PKH}", P2PKH),
    (f"BITCOIN:{P2PKH}?amount=0.1&label=x", P2PKH),
    # Blanc entre l'adresse et les parametres : levait ValueError avant correction.
    (f"bitcoin:{P2PKH}\n?amount=1", P2PKH),
    (f"bitcoin:{SEGWIT} ?label=x", SEGWIT),
    (f"bitcoin: {P2PKH}", P2PKH),
    (SEGWIT.upper(), SEGWIT),
    (P2SH, P2SH),
    (TAPROOT, TAPROOT),
])
def test_value_is_normalised_before_sending(routed, value, sent) -> None:
    routed.answer(_json(_stats(sent)))
    findings = _run(routed, value)
    assert str(routed.requests[0].url) == API + sent
    assert findings[0].url == PAGE + sent


# ----------------------------------------------------------------- miss


def test_miss_probe_fixture(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "cosint_probe") == []
    assert harness.ctx.audit_log.findings_emitted == 0


def test_service_refusal_400_is_a_miss(routed) -> None:
    routed.answer(_fx("miss.txt", status=400))
    assert _run(routed, P2PKH) == []
    assert len(routed.requests) == 1


def test_not_found_is_a_miss(routed) -> None:
    routed.answer(httpx.Response(404, text="Not Found"))
    assert _run(routed, P2PKH) == []


def test_unused_address_is_a_miss(routed) -> None:
    # 200 avec tous les compteurs a zero : adresse valide, jamais utilisee.
    routed.answer(_fx("unused.json"))
    assert _run(routed, P2PKH) == []
    assert len(routed.requests) == 1


# ----------------------------------------------------------- validation


@pytest.mark.parametrize("value", [P2PKH, P2SH, SEGWIT, TAPROOT, BIP173_P2WPKH, BIP350_TAPROOT])
def test_normalize_accepts(mod, value) -> None:
    assert mod.normalize_address(value) == value


def test_encoding_matches_reference_derivation(mod) -> None:
    # Recalcul independant de la somme de controle base58check.
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    raw = b"\x00" + hashlib.sha256(b"cosint synthetic fixture address").digest()[:20]
    raw += hashlib.sha256(hashlib.sha256(raw).digest()).digest()[:4]
    num = int.from_bytes(raw, "big")
    out = ""
    while num:
        num, rem = divmod(num, 58)
        out = alphabet[rem] + out
    assert "1" + out == P2PKH
    assert mod.normalize_address(P2PKH) == P2PKH


INVALID = [
    "", " ", "cosint", "Jean Exemple", "exemple.org", "https://mempool.space/address/x",
    "utilisateur@example.org",
    P2PKH[:-1] + ("x" if P2PKH[-1] != "x" else "y"),      # somme de controle fausse
    P2PKH[:-1],                                            # tronquee
    P2PKH + "1",                                           # trop longue
    "1" + P2PKH,                                           # octet nul en trop
    P2PKH.replace("E", "0", 1),                            # caractere hors base58
    SEGWIT[:-1] + ("q" if SEGWIT[-1] != "q" else "p"),    # somme bech32 fausse
    SEGWIT[:20].upper() + SEGWIT[20:],                     # casse melangee
    "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",          # reseau de test
    "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh",          # v0 en bech32m (BIP 350)
    "BC1SW50QA3JX3S",                                      # v16 en bech32 (BIP 350)
    "bc1zw508d6qejxtdg4y5r3zarvaryvg6kdaj",                # v2 en bech32 (BIP 350)
    "bc1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4",  # caractere invalide
    "bc1" + "q" * 80,
    "0x52908400098527886E0F7030069857D2E4169EE7",          # autre chaine
    "bitcoin:",
    "x" * 500,
    P2PKH + "\x00",
    P2PKH + "\n" + P2PKH,                                  # saut de ligne interne
    f"bitcoin:{P2PKH}\nx?amount=1",
    f"bitcoin:{SEGWIT}\nq",
    "bitcoin://" + P2PKH,
    P2PKH + "?amount=1",                                   # parametres sans prefixe d'URI
    P2PKH + "/../../v1/fees",                              # aucun chemin injecte
    "１EtLP7EEn28m5x9BfuJQLKTHYSqCgwxhdw",                  # chiffre pleine largeur
]


@pytest.mark.parametrize("value", INVALID)
def test_normalize_rejects(mod, value) -> None:
    assert mod.normalize_address(value) == ""


@pytest.mark.parametrize("value", INVALID + [None, 12, 1.5, b"x", ["a"], {"a": 1}])
def test_invalid_target_sends_no_request(routed, value) -> None:
    routed.answer(_fx("hit.json"))
    assert _run(routed, value) == []
    assert routed.requests == []


@pytest.mark.parametrize("sats,expected", [
    (0, "0.00000000"), (1, "0.00000001"), (100_000_000, "1.00000000"),
    (123_456_789_012, "1234.56789012"),
])
def test_format_btc(mod, sats, expected) -> None:
    assert mod.format_btc(sats) == expected


# ------------------------------------------------------ erreurs / blocage


def test_rate_limit_429_retry_after(routed) -> None:
    routed.answer(_fx("rate_limit.txt", status=429, headers={"Retry-After": "7"}))
    with pytest.raises(TransientError) as exc:
        _run(routed, P2PKH)
    assert exc.value.retry_after_s == 7.0
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


@pytest.mark.parametrize("header", [None, "soon"])
def test_rate_limit_429_default_retry_after(routed, header) -> None:
    headers = {} if header is None else {"Retry-After": header}
    routed.answer(_fx("rate_limit.txt", status=429, headers=headers))
    with pytest.raises(TransientError) as exc:
        _run(routed, P2PKH)
    assert exc.value.retry_after_s == 60.0


@expects_blocked_by(CLOUDFLARE)
def test_blocked_probe_fixture(harness) -> None:
    harness.feed_fixture("blocked")
    try:
        _run(harness, "cosint_probe")
    finally:
        assert harness.retry_attempts == 0


def test_forbidden_wall_is_blocked(routed) -> None:
    routed.answer(httpx.Response(403, text="Forbidden"))
    with pytest.raises(Blocked) as exc:
        _run(routed, P2PKH)
    assert exc.value.reason == BlockedReason.WALL_403
    assert len(routed.requests) == 1


def test_unauthorized_is_blocked(routed) -> None:
    routed.answer(httpx.Response(401, text="Unauthorized"))
    with pytest.raises(Blocked) as exc:
        _run(routed, P2PKH)
    assert exc.value.reason == BlockedReason.LOGIN_REQUIRED


@pytest.mark.parametrize("status", [500, 502, 504])
def test_upstream_5xx_transient(routed, status) -> None:
    routed.answer(httpx.Response(status, text="Bad gateway"))
    with pytest.raises(TransientError):
        _run(routed, P2PKH)
    assert len(routed.requests) == 1


def test_unexpected_status_transient(routed) -> None:
    routed.answer(httpx.Response(418, text="teapot"))
    with pytest.raises(TransientError, match="418"):
        _run(routed, P2PKH)


def test_html_shell_instead_of_json_is_degraded(routed) -> None:
    # Le site sert sa page d'application (200, HTML) sur un chemin inconnu.
    routed.answer(_fx("malformed.txt"))
    with pytest.raises(Degraded):
        _run(routed, P2PKH)


def test_deeply_nested_json_is_degraded(routed) -> None:
    # Imbrication demesuree : RecursionError du decodeur, jamais propagee.
    routed.answer(httpx.Response(200, content=b"[" * 200_000))
    with pytest.raises(Degraded):
        _run(routed, P2PKH)


def test_service_unavailable_503_is_not_a_miss(routed) -> None:
    routed.answer(httpx.Response(503, text="Service Unavailable"))
    with pytest.raises((TransientError, Blocked)):
        _run(routed, P2PKH)
    assert len(routed.requests) == 1


@pytest.mark.parametrize("payload", [
    [], "x", 3, None, {},
    {"address": P2PKH},
    {"address": P2PKH, "chain_stats": []},
    {"address": "pas une adresse", "chain_stats": {"funded_txo_sum": 1, "spent_txo_sum": 0, "tx_count": 1}},
    _stats(funded="5000"),
    _stats(funded=-1),
    _stats(funded=True, spent=False),
    _stats(txs=1.5),
    _stats(txs=None),
    _stats(funded=10, spent=11),          # depense superieure au recu
    _stats(funded=10 ** 19, spent=0),     # hors bornes
])
def test_unexpected_json_shape_degraded(routed, payload) -> None:
    routed.answer(_json(payload))
    with pytest.raises(Degraded):
        _run(routed, P2PKH)


def test_answer_for_another_address_is_degraded(routed) -> None:
    routed.answer(_json(_stats(P2SH)))
    with pytest.raises(Degraded):
        _run(routed, P2PKH)


def test_timeout_is_transient(routed) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)
    routed.route = handler
    with pytest.raises(TransientError):
        _run(routed, P2PKH)


def test_cancel_before_request(routed) -> None:
    routed.answer(_fx("hit.json"))
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed, P2PKH)
    assert routed.requests == []


# ----------------------------------------------------- manifest / gate


def test_manifest_contract(harness) -> None:
    mf = harness.manifest
    assert mf.slug == "btc_address"
    assert mf.kind.value == "meta"
    assert [t.value for t in mf.targets] == ["meta"]
    assert mf.trust_tier.value == "local"
    assert mf.scope.domains == ["mempool.space"]
    assert mf.author.name == "COSINT"
    assert mf.author.email is None
    assert str(mf.author.url).startswith("https://github.com/")
    assert mf.rate.per_domain_rps <= 0.5
    assert set(mf.pii_classes) == {
        "balance_btc", "received_btc", "spent_btc", "tx_count", "unconfirmed_tx_count",
    }
    assert "@" not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


def test_market_json() -> None:
    data = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert set(data) == {"name", "description", "notice", "entityTypes"}
    assert data["entityTypes"] == ["wallet"]
    for key in ("name", "description", "notice"):
        assert {"fr", "en"} <= set(data[key])
        assert all(isinstance(v, str) and v.strip() for v in data[key].values())
    assert all(len(v) <= 200 for v in data["name"].values())
    assert all(len(v) <= 500 for v in data["description"].values())
    assert all(len(v) <= 800 for v in data["notice"].values())


def test_no_address_sign_in_shipped_files() -> None:
    for name in ("manifest.yaml", "market.json", "module.py", "LEGAL.md", "README.md"):
        assert "@" not in (MODULE_ROOT / name).read_text(encoding="utf-8"), name


def test_lint_clean() -> None:
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert report.issues == []


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_synthetic_and_valid() -> None:
    for name in ("hit.json", "hit_pending.json", "unused.json", "miss.meta.json"):
        json.loads((FIX / name).read_text(encoding="utf-8"))
    # L'adresse de l'echantillon reel n'est reprise nulle part.
    for path in FIX.iterdir():
        assert "1A1zP1" not in path.read_text(encoding="utf-8"), path.name
