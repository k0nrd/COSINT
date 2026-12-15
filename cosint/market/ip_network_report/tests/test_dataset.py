"""Donnees livrees et manifeste de ip_network_report. Tout est hors ligne.

L'outil de mainteneur (`scripts/ip-ranges/refresh.py`) a ses propres tests a
cote de lui : `scripts/ip-ranges/test_refresh.py`.
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import re
from pathlib import Path

import httpx
import yaml

from core.sdk import Target, TransientError
from core.sdk.testing import ModuleHarness

MODULE_ROOT = Path(__file__).resolve().parent.parent
RANGES = MODULE_ROOT / "data" / "ranges"

OPSEC_FR = ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
            "pour une enquête sensible, activez un VPN avant de lancer.")
OPSEC_EN = ("Requests leave from your own IP address, which the services contacted can see; "
            "for a sensitive investigation, turn on a VPN first.")
OPSEC_PL = ("Zapytania wychodzą z Twojego adresu IP, widocznego dla odpytywanych usług; "
            "przy wrażliwym dochodzeniu najpierw włącz VPN.")

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")


def _flat(text: str) -> str:
    return " ".join(text.split())


def _manifest() -> dict:
    return yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))


def _catalog() -> dict:
    return json.loads((RANGES / "catalog.json").read_text(encoding="utf-8"))


# ------------------------------------------------------------ manifeste

def test_manifest_identity_and_opsec_notice() -> None:
    m = _manifest()
    assert m["slug"] == "ip_network_report"
    assert m["kind"] == "domain" and m["targets"] == ["domain"]
    assert m["trust_tier"] == "local"
    assert m["author"] == {"name": "COSINT", "url": "https://github.com/k0nrd/COSINT"}
    assert m["opsec_notice"] is True
    assert "offline" not in m
    assert OPSEC_FR in _flat(m["legal_notice"]["fr"])
    assert OPSEC_EN in _flat(m["legal_notice"]["en"])
    assert m["rate"]["per_target_timeout_s"] == 30
    assert m["legal"]["pii_level"] == "low"
    assert m["legal"]["robots_policy"] == "strict" and m["legal"]["robots_exceptions"] == []
    assert m["scope"]["domains"] == ["dns.google", "stat.ripe.net", "check.torproject.org"]
    assert m["scope"]["auth"] == "none" and m["scope"]["reads_only"] is True
    # Rien de ce que rdap_ip / ipwhois_geo donnent deja, ni dns_records sur une
    # fiche domaine (sur une fiche IP, dns_records ne fait aucune requete).
    assert not {"ip_address", "domain", "abuse_contact", "company", "country"} & set(
        m["pii_classes"])


def test_market_json_notice_carries_the_sentence_and_fits() -> None:
    cat = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert set(cat) == {"name", "description", "notice", "entityTypes"}
    assert cat["entityTypes"] == ["ip", "domain_name"]
    for lang, sentence in (("fr", OPSEC_FR), ("en", OPSEC_EN), ("pl", OPSEC_PL)):
        assert sentence in cat["notice"][lang]
        assert len(cat["notice"][lang]) <= 800
        assert len(cat["description"][lang]) <= 500
        assert len(cat["name"][lang]) <= 200
    # Le texte dit ce que le module ajoute aux modules existants.
    assert "RDAP" in cat["notice"]["fr"] and "ipwho.is" in cat["notice"]["fr"]


def test_no_email_address_in_any_module_file() -> None:
    for path in sorted(MODULE_ROOT.rglob("*")):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        assert not _EMAIL_RE.search(text), path
        assert "\r\n" not in text, f"{path}: CRLF"


def test_module_source_holds_no_address_literal() -> None:
    # Regle P001 du linter : ni IPv4 ni longue chaine hexadecimale dans le code.
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert not _IPV4_RE.search(source)
    assert not re.search(r"\b[A-Fa-f0-9]{32,}\b", source)


# ---------------------------------------------------- donnees livrees

def test_catalog_matches_shipped_files() -> None:
    cat = _catalog()
    assert cat["format"] == "cidr,provider,service"
    assert cat["providers"], "aucun operateur livre"
    listed: set[str] = set()
    total = 0
    for entry in cat["providers"]:
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry["retrieved"])
        assert entry["terms_url"].startswith("https://")
        assert isinstance(entry["terms_read"], bool)
        assert all(s["url"].startswith("https://") for s in entry["sources"])
        rows = 0
        for item in entry["files"]:
            assert re.fullmatch(r"[a-z0-9_]{1,40}\.csv", item["name"])
            listed.add(item["name"])
            data = (RANGES / item["name"]).read_bytes()
            total += len(data)
            assert hashlib.sha256(data).hexdigest() == item["sha256"]
            assert len(data) == item["bytes"] <= 524288  # limite du Market par fichier
            assert b"\r" not in data
            lines = data.decode("utf-8").split("\n")
            assert lines[0] == "cidr,provider,service" and lines[-1] == ""
            assert len(lines) - 2 == item["rows"]
            rows += item["rows"]
            for line in lines[1:-1]:
                cidr, provider, _service = line.split(",")
                net = ipaddress.ip_network(cidr)  # strict : CIDR normalise
                assert net.network_address.is_global
                assert provider == entry["provider"]
        assert rows == entry["rows"] > 0
    assert {p.name for p in RANGES.glob("*.csv")} == listed
    assert total <= 1048576  # la moitie de la limite du Market par module


def test_manifest_data_sources_name_exactly_the_shipped_range_files() -> None:
    # Une source de plages annoncee au manifeste doit etre reellement livree,
    # et inversement : pas d'operateur cite sans donnees (AWS tant que son
    # fichier n'est pas livre), pas de donnees sans source citee.
    declared = set(_manifest()["data_sources"])
    shipped = {s["url"] for e in _catalog()["providers"] for s in e["sources"] if s["included"]}
    absent = {s["url"] for e in _catalog()["providers"] for s in e["sources"] if not s["included"]}
    assert shipped <= declared
    assert not absent & declared
    online = {
        "https://www.team-cymru.com/ip-asn-mapping",
        "https://dns.google/",
        "https://developers.google.com/speed/public-dns/docs/doh/json",
        "https://stat.ripe.net/docs/02.data-api/prefix-overview.html",
        "https://check.torproject.org/torbulkexitlist",
    }
    assert declared == shipped | online
    providers = {e["provider"] for e in _catalog()["providers"]}
    assert "Amazon Web Services" not in providers  # sinon : mettre a jour les textes
    cat = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    for text in list(cat["description"].values()) + [_manifest()["description"]]:
        assert "AWS" not in text and "Amazon" not in text


def test_names_use_the_typographic_apostrophe() -> None:
    m = _manifest()
    cat = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    for text in (m["name"], m["description"], m["legal_notice"]["fr"],
                 cat["name"]["fr"], cat["description"]["fr"], cat["notice"]["fr"]):
        assert "'" not in text, text
    assert m["name"] == cat["name"]["fr"]


class _OfflineHarness(ModuleHarness):
    """Toutes les sources en ligne repondent 599 : seules les plages livrees parlent."""

    def _handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404, text="")
        self.requests.append(request)
        return httpx.Response(599, text="hors ligne")


def test_every_shipped_provider_is_found_by_a_real_run() -> None:
    # Une adresse prise dans la premiere plage de chaque operateur livre doit
    # ressortir en `cloud_service`, avec la date de releve du catalogue.
    for entry in _catalog()["providers"]:
        first = (RANGES / entry["files"][0]["name"]).read_text(encoding="utf-8").splitlines()[1]
        net = ipaddress.ip_network(first.split(",")[0])
        addr = net.network_address + (1 if net.num_addresses > 2 else 0)
        h = _OfflineHarness(MODULE_ROOT)
        got = []
        try:
            try:
                for f in h.module.run(Target(kind="domain", value=str(addr)), h.ctx):
                    got.append(f)
            except TransientError:
                pass
        finally:
            h.close()
        values = [f.value for f in got if f.field == "cloud_service"]
        assert any(v.startswith(entry["provider"]) and v.endswith(f"relevé du {entry['retrieved']}")
                   for v in values), (entry["id"], str(addr), values)
        assert all(f.confidence == 0.8 for f in got)
