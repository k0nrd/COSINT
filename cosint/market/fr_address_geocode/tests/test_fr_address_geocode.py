"""Tests hors ligne de fr_address_geocode.

Le harness standard (core.sdk.testing.module_harness) sert la fixture courante
a chaque requete : il couvre les sondes hit/miss/blocked. RoutedHarness
sous-classe ModuleHarness pour repondre avec un statut, des en-tetes ou un
corps choisis par le test — toujours via httpx.MockTransport, sans reseau ni
DNS. Les fixtures sont synthetiques (rue fictive, identifiants factices).
"""
from __future__ import annotations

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

HIT_QUERY = "12 rue de l’Exemple 75008 Paris"
HIT_LABEL = "12 Rue de l’Exemple 75008 Paris"
HIT_URL = (
    "https://data.geopf.fr/geocodage/search"
    "?q=12%20rue%20de%20l%E2%80%99Exemple%2075008%20Paris&limit=1"
)

Route = Callable[[httpx.Request], httpx.Response]


def _fx(name: str, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(status, headers=headers or {}, content=(FIX / name).read_bytes())


def _json(payload: object, status: int = 200) -> httpx.Response:
    return httpx.Response(status, json=payload)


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


def _run(h: ModuleHarness, value: str, kind: str = "meta") -> list:
    return list(h.module.run(Target(kind=kind, value=value), h.ctx))


def _fields(findings: list) -> list[tuple[str, str]]:
    return [(f.field, f.value) for f in findings]


def _feature(**props: object) -> dict:
    base = {"label": "1 Rue Test 75001 Paris", "score": 0.9}
    base.update(props)
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature",
         "geometry": {"type": "Point", "coordinates": [2.3, 48.8]},
         "properties": base},
    ]}


# ------------------------------------------------------------------ hit


def test_hit_exact_findings(routed) -> None:
    routed.answer(_fx("hit.json"))
    findings = _run(routed, HIT_QUERY)

    assert _fields(findings) == [
        ("normalized_address", HIT_LABEL),
        ("postcode", "75008"),
        ("city", "Paris"),
        ("district", "Paris 8e Arrondissement"),
        ("insee_code", "75108"),
        ("context", "75, Paris, Île-de-France"),
        ("address_type", "housenumber"),
        ("ban_id", "00000000-0000-4000-8000-000000000012"),
        ("coordinates", "48.870630, 2.316931"),
        ("match_score", "0.98"),
    ]
    for f in findings:
        assert f.site == "data.geopf.fr"
        assert f.url == HIT_URL
        assert f.field in routed.module.manifest.pii_classes
        assert f.confidence == pytest.approx(0.9369, abs=1e-4)
        assert f.confidence_breakdown
        assert sum(f.confidence_breakdown.values()) <= 1.0
        assert f.rgpd_basis == "metadonnee technique"

    # Une seule requete, dans le scope, sans retry, avec les bons parametres.
    assert len(routed.requests) == 1
    req = routed.requests[0]
    assert req.method == "GET"
    assert req.url.host == "data.geopf.fr"
    assert req.url.path == "/geocodage/search"
    assert dict(req.url.params) == {"q": HIT_QUERY, "limit": "1"}
    assert routed.egress_hosts == {"data.geopf.fr"}
    assert routed.retry_attempts == 0


def test_hit_probe_fixture(harness) -> None:
    harness.feed_fixture("hit")
    findings = _run(harness, "cosint_probe")
    assert findings[0].field == "normalized_address"
    assert findings[0].value == HIT_LABEL


def test_no_field_becomes_an_entity(routed) -> None:
    # Champs que le tableau transforme en entites (FINDING_FIELD_TO_ENTITY_TYPE,
    # src/shared/cosintModules.ts) : le module n'en emet AUCUN. L'adresse
    # normalisee sous `location` creait une seconde fiche pour la meme adresse.
    entity_fields = {
        "handle", "username", "profile", "profile_url", "display_name", "name",
        "full_name", "email", "phone", "domain", "url", "website", "avatar_url",
        "ip_address", "mx_host", "nameserver", "mail_provider", "dns_record",
        "registrar", "company", "country", "location", "carrier", "did",
        "breach_name",
    }
    declared = set(routed.module.manifest.pii_classes)
    assert declared & entity_fields == set()
    routed.answer(_fx("hit.json"))
    emitted = [f.field for f in _run(routed, HIT_QUERY)]
    assert [f for f in emitted if f in entity_fields] == []
    assert emitted[0] == "normalized_address"


def test_municipality_hit(routed) -> None:
    routed.answer(_fx("municipality.json"))
    findings = _run(routed, "Nantes")
    assert _fields(findings) == [
        ("normalized_address", "Nantes"),
        ("postcode", "44000"),
        ("city", "Nantes"),
        ("insee_code", "44109"),
        ("context", "44, Loire-Atlantique, Pays de la Loire"),
        ("address_type", "municipality"),
        ("ban_id", "00000000-0000-4000-8000-000000044109"),
        ("coordinates", "47.218371, -1.553621"),
        ("match_score", "0.96"),
    ]


def test_query_is_normalised_before_sending(routed) -> None:
    routed.answer(_fx("miss.json"))
    _run(routed, "  12   rue\tde la Paix \n 75002  Paris ")
    assert routed.requests[0].url.params.get("q") == "12 rue de la Paix 75002 Paris"


def test_confidence_follows_score(routed) -> None:
    routed.answer(_json(_feature(score=0.5)))
    low = _run(routed, "1 rue test")
    assert low[0].confidence == pytest.approx(0.675)
    routed.answer(_json(_feature(score=1.7)))
    capped = _run(routed, "1 rue test")
    assert capped[0].confidence == pytest.approx(0.95)
    assert capped[-1].value == "1.00"


# ----------------------------------------------------------------- miss


def test_miss_no_findings(routed) -> None:
    routed.answer(_fx("miss.json"))
    assert _run(routed, "zzqxjkvwpq7731") == []
    assert len(routed.requests) == 1
    assert routed.ctx.audit_log.findings_emitted == 0


def test_miss_probe_fixture(harness) -> None:
    harness.feed_fixture("miss")
    assert _run(harness, "cosint_probe") == []


def test_low_score_is_a_miss(routed) -> None:
    routed.answer(_fx("low_score.json"))
    assert _run(routed, "exemple") == []


@pytest.mark.parametrize("score", [0.49, 0.4999, 0.0, -1.0])
def test_score_just_under_threshold_is_a_miss(routed, score) -> None:
    routed.answer(_json(_feature(score=score)))
    assert _run(routed, "1 rue test") == []


def test_only_first_feature_is_read_and_findings_are_capped(routed) -> None:
    # Meme si le service renvoyait plusieurs resultats, un seul est lu : au
    # plus dix resultats par cible, un seul champ `normalized_address`.
    payload = json.loads((FIX / "hit.json").read_text(encoding="utf-8"))
    first = payload["features"][0]
    for i in range(50):
        other = json.loads(json.dumps(first))
        other["properties"]["label"] = f"{i} Rue Autre 75001 Paris"
        payload["features"].append(other)
    routed.answer(_json(payload))
    findings = _run(routed, HIT_QUERY)
    assert len(findings) == 10
    assert len({f.field for f in findings}) == 10
    assert [f.value for f in findings if f.field == "normalized_address"] == [HIT_LABEL]
    assert {f.field for f in findings} <= set(routed.module.manifest.pii_classes)


def test_low_first_feature_hides_better_second_one(routed) -> None:
    # Le premier resultat est celui du service ; s'il est sous le seuil, le
    # module ne va pas chercher plus loin.
    payload = _feature(score=0.2)
    payload["features"].append(_feature(score=0.99)["features"][0])
    routed.answer(_json(payload))
    assert _run(routed, "1 rue test") == []


def test_bad_request_is_a_miss(routed) -> None:
    routed.answer(httpx.Response(
        400, json={"code": 400, "message": "q must contain between 3 and 200 chars"},
    ))
    assert _run(routed, "abc") == []


@pytest.mark.parametrize("payload", [
    {"type": "FeatureCollection", "features": [None]},
    {"type": "FeatureCollection", "features": ["x"]},
    {"type": "FeatureCollection", "features": [{"type": "Feature"}]},
    {"type": "FeatureCollection", "features": [{"properties": []}]},
    {"type": "FeatureCollection", "features": [{"properties": {"score": 0.9}}]},
    {"type": "FeatureCollection", "features": [{"properties": {"label": "", "score": 0.9}}]},
    {"type": "FeatureCollection", "features": [{"properties": {"label": 12, "score": 0.9}}]},
    {"type": "FeatureCollection", "features": [{"properties": {"label": "A"}}]},
    {"type": "FeatureCollection", "features": [{"properties": {"label": "A", "score": "0.9"}}]},
    {"type": "FeatureCollection", "features": [{"properties": {"label": "A", "score": True}}]},
])
def test_unusable_first_feature_is_a_miss(routed, payload) -> None:
    routed.answer(_json(payload))
    assert _run(routed, "1 rue test") == []


def test_bad_optional_values_are_skipped(routed) -> None:
    payload = _feature(postcode=75001, city="", context=None, type=["x"],
                       citycode="75101", banId="a\x00b", district="  8e\n arr. ")
    payload["features"][0]["geometry"] = {"type": "Point", "coordinates": [999, 48.8]}
    routed.answer(_json(payload))
    assert _fields(_run(routed, "1 rue test")) == [
        ("normalized_address", "1 Rue Test 75001 Paris"),
        ("district", "8e arr."),
        ("insee_code", "75101"),
        ("match_score", "0.90"),
    ]


@pytest.mark.parametrize("geometry", [
    None, "x", {}, {"coordinates": None}, {"coordinates": [2.3]},
    {"coordinates": ["2.3", "48.8"]}, {"coordinates": [True, False]},
    {"coordinates": [2.3, 91.0]}, {"coordinates": [-181.0, 48.8]},
])
def test_invalid_geometry_gives_no_coordinates(routed, geometry) -> None:
    payload = _feature()
    payload["features"][0]["geometry"] = geometry
    routed.answer(_json(payload))
    assert "coordinates" not in [f.field for f in _run(routed, "1 rue test")]


def test_long_label_is_capped(routed) -> None:
    routed.answer(_json(_feature(label="A" * 5000)))
    assert len(_run(routed, "1 rue test")[0].value) == 300


# ------------------------------------------------------ input validation


@pytest.mark.parametrize("value,expected", [
    ("12 rue de la Paix 75002 Paris", "12 rue de la Paix 75002 Paris"),
    ("  Nantes  ", "Nantes"),
    ("8  bd\tdu\nPort", "8 bd du Port"),
    ("Île-de-Bréhat", "Île-de-Bréhat"),
    ("cosint_probe", "cosint_probe"),
    ("abc", "abc"),
    ("a" * 200, "a" * 200),
])
def test_normalise_query_accepts(harness, value, expected) -> None:
    assert harness.module.normalise_query(value) == expected


@pytest.mark.parametrize("value", [
    "", "   ", "ab", "a" * 201, "-- rue", "'; DROP", "a..", "1 -",
    "https://example.org/12 rue", "contact@example.org", "rue\x00de la paix",
    "rue\x1bde la paix", None, 75008, ["12 rue"],
])
def test_normalise_query_rejects(harness, value) -> None:
    assert harness.module.normalise_query(value) is None


@pytest.mark.parametrize("value", [
    "", "ab", "x" * 500, "https://example.org/", "someone@example.org", "!!!",
])
def test_invalid_target_sends_no_request(routed, value) -> None:
    routed.answer(_fx("hit.json"))
    assert _run(routed, value) == []
    assert routed.requests == []


# ------------------------------------------------------ errors / blocks


def test_rate_limit_429_retry_after(routed) -> None:
    routed.answer(_fx("rate_limit.json", status=429, headers={"retry-after": "5"}))
    with pytest.raises(TransientError) as exc:
        _run(routed, "1 rue test")
    assert exc.value.retry_after_s == 5.0
    assert len(routed.requests) == 1
    assert routed.retry_attempts == 0


@pytest.mark.parametrize("header", [None, "soon", "nan", "inf"])
def test_rate_limit_429_default_retry_after(routed, header) -> None:
    headers = {} if header is None else {"retry-after": header}
    routed.answer(_fx("rate_limit.json", status=429, headers=headers))
    with pytest.raises(TransientError) as exc:
        _run(routed, "1 rue test")
    assert exc.value.retry_after_s == 5.0


def test_503_with_retry_after_is_transient(routed) -> None:
    routed.answer(httpx.Response(503, headers={"retry-after": "12"}, text="busy"))
    with pytest.raises(TransientError) as exc:
        _run(routed, "1 rue test")
    assert exc.value.retry_after_s == 12.0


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
        _run(routed, "1 rue test")
    assert exc.value.reason == BlockedReason.WALL_403
    assert len(routed.requests) == 1


def test_long_403_page_is_blocked_not_transient(routed) -> None:
    # Page 403 longue et sans marqueur : le detecteur du moteur ne la classe
    # pas (corps >= 512 caracteres) ; le module doit quand meme lever Blocked.
    routed.answer(httpx.Response(403, text="<html><body>" + "Acces refuse. " * 80 + "</body></html>"))
    with pytest.raises(Blocked) as exc:
        _run(routed, "1 rue test")
    assert exc.value.reason == BlockedReason.WALL_403
    assert len(routed.requests) == 1


def test_503_without_retry_after_is_transient(routed) -> None:
    # 503 figure dans blocked_signals.http_status : sans marqueur de corps il
    # reste une panne passagere, pas un blocage.
    routed.answer(httpx.Response(503, text="Service Unavailable"))
    with pytest.raises(TransientError) as exc:
        _run(routed, "1 rue test")
    assert exc.value.retry_after_s == 5.0
    assert len(routed.requests) == 1


def test_challenge_markup_with_status_200_is_degraded(routed) -> None:
    # Un corps HTML servi en 200 n'est ni un resultat ni un blocage declare.
    routed.answer(_fx("blocked.html", status=200))
    with pytest.raises(Degraded):
        _run(routed, "1 rue test")


def test_unauthorized_is_blocked(routed) -> None:
    routed.answer(httpx.Response(401, json={"message": "Unauthorized"}))
    with pytest.raises(Blocked) as exc:
        _run(routed, "1 rue test")
    assert exc.value.reason == BlockedReason.LOGIN_REQUIRED


@pytest.mark.parametrize("status", [500, 502, 504])
def test_upstream_5xx_transient(routed, status) -> None:
    routed.answer(httpx.Response(status, text="Bad gateway"))
    with pytest.raises(TransientError):
        _run(routed, "1 rue test")
    assert len(routed.requests) == 1


def test_unexpected_status_transient(routed) -> None:
    routed.answer(httpx.Response(404, json={"message": "no Route matched with those values"}))
    with pytest.raises(TransientError, match="404"):
        _run(routed, "1 rue test")


def test_malformed_body_degraded(routed) -> None:
    routed.answer(_fx("malformed.txt"))
    with pytest.raises(Degraded):
        _run(routed, "1 rue test")


@pytest.mark.parametrize("payload", [[], "x", 3, None, {}, {"features": {}}, {"features": None}])
def test_unexpected_json_shape_degraded(routed, payload) -> None:
    routed.answer(_json(payload))
    with pytest.raises(Degraded):
        _run(routed, "1 rue test")


def test_timeout_is_transient(routed) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)
    routed.route = handler
    with pytest.raises(TransientError):
        _run(routed, "1 rue test")


def test_cancel_before_request(routed) -> None:
    routed.answer(_fx("hit.json"))
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed, "1 rue test")
    assert routed.requests == []


# ----------------------------------------------------- manifest / gate


def test_manifest_contract(harness) -> None:
    mf = harness.manifest
    assert mf.slug == "fr_address_geocode"
    assert mf.kind.value == "meta"
    assert [t.value for t in mf.targets] == ["meta"]
    assert mf.trust_tier.value == "local"
    assert mf.scope.domains == ["data.geopf.fr"]
    assert mf.author.name == "COSINT"
    assert mf.author.email is None
    assert str(mf.author.url).startswith("https://github.com/")
    assert mf.rate.per_domain_rps <= 1.0
    assert set(mf.pii_classes) == {
        "normalized_address", "postcode", "city", "district", "insee_code", "context",
        "address_type", "ban_id", "coordinates", "match_score",
    }
    assert "@" not in (MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8")


def test_market_json() -> None:
    data = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert set(data) == {"name", "description", "notice", "entityTypes"}
    assert data["entityTypes"] == ["address", "city", "location"]
    for key in ("name", "description", "notice"):
        assert {"fr", "en"} <= set(data[key])
        assert all(isinstance(v, str) and v.strip() for v in data[key].values())
    assert all(len(v) <= 200 for v in data["name"].values())
    assert all(len(v) <= 500 for v in data["description"].values())
    assert all(len(v) <= 800 for v in data["notice"].values())


def test_no_address_sign_outside_tests() -> None:
    # Aucune adresse e-mail dans les fichiers livres (les tests en citent des
    # synthetiques pour verifier le refus d'une cible e-mail).
    for name in ("manifest.yaml", "market.json", "module.py", "LEGAL.md", "README.md"):
        text = (MODULE_ROOT / name).read_text(encoding="utf-8")
        assert "@" not in text.replace('"@"', "").replace("(`@`)", ""), name


def test_lint_clean() -> None:
    report = lint_module(MODULE_ROOT, scan_secrets=False)
    assert report.ok, [i.as_dict() for i in report.issues]
    assert report.issues == []


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_valid_json() -> None:
    for name in ("hit.json", "miss.json", "miss.meta.json", "low_score.json",
                 "municipality.json", "rate_limit.json"):
        json.loads((FIX / name).read_text(encoding="utf-8"))
