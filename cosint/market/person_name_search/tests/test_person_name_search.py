"""Tests hors ligne de person_name_search.

RoutedHarness sous-classe ModuleHarness : chaque hote recoit la reponse que
le test lui attribue, via httpx.MockTransport (ni reseau ni DNS). Tous les
corps sont inventes : forme des vraies reponses, noms qui n'existent pas
(« Ysmerie Zorvandelle »), numeros et identifiants fabriques. Aucune page
enregistree d'un vrai service, aucune personne reelle.
"""
from __future__ import annotations

import inspect
import json
import re
import threading
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional, Union
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import yaml

from core.sdk import BlockedByTarget, ModuleCancelled, Target
from core.sdk.testing import ModuleHarness, module_harness, run_fixture_probes

MODULE_ROOT = Path(__file__).resolve().parent.parent
FIX = MODULE_ROOT / "fixtures"

COMPANY = "recherche-entreprises.api.gouv.fr"
OPENALEX = "api.openalex.org"
THESES = "theses.fr"
IDREF = "www.idref.fr"
LOC = "id.loc.gov"
GND = "lobid.org"
BNF = "data.bnf.fr"
BLUESKY = "public.api.bsky.app"
ALL_HOSTS = (COMPANY, OPENALEX, THESES, IDREF, LOC, GND, BNF, BLUESKY)
ROBOTS_HOSTS = (THESES, IDREF)

GIVEN = "Ysmérie"
FAMILY = "Zorvandelle"
NAME = f"{GIVEN} {FAMILY}"
BASIS = "donnee publique volontairement publiee"

# Champs relies a un type d'entite : jamais emis (addendum B3.5).
FORBIDDEN_FIELDS = {"full_name", "name", "display_name", "profile_url", "username",
                    "avatar_url", "company", "location", "country"}

# Phrases de l'addendum A.2.3 (avis OPSEC), a retrouver telles quelles.
OPSEC_FR = ("Les requêtes partent de votre adresse IP, visible des services interrogés ; "
            "pour une enquête sensible, activez un VPN avant de lancer.")
OPSEC_EN = ("Requests leave from your own IP address, which the services contacted can see; "
            "for a sensitive investigation, turn on a VPN first.")
OPSEC_PL = ("Zapytania wychodzą z Twojego adresu IP, widocznego dla odpytywanych usług; "
            "przy wrażliwym dochodzeniu najpierw włącz VPN.")

ROBOTS_OK = "User-agent: *\nCrawl-delay: 5\nDisallow: /000000019\nDisallow: /en/00000002X\n"

Answer = Union[httpx.Response, Exception, Callable[[httpx.Request], httpx.Response]]


def _json(payload: Any, status: int = 200, headers: Optional[dict] = None) -> httpx.Response:
    return httpx.Response(
        status, headers={"content-type": "application/json", **(headers or {})},
        content=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
    )


def _blocked() -> httpx.Response:
    return httpx.Response(
        403, headers={"content-type": "text/html", "server": "cloudflare",
                      "cf-mitigated": "challenge"},
        content=(FIX / "blocked.html").read_bytes(),
    )


# ------------------------------------------------- corps inventes par source


def company_body(total: int, rows: Optional[list[dict]] = None) -> dict:
    return {"results": rows or [], "total_results": total, "page": 1, "per_page": 10,
            "total_pages": 1}


def company_row(index: int = 1, *, given: str = GIVEN, family: str = FAMILY,
                form: Optional[str] = "5710", diffusion: Optional[str] = "O",
                role: str = "Présidente") -> dict:
    row: dict[str, Any] = {
        "siren": f"{900000000 + index}",
        "nom_complet": f"ATELIER INVENTE {index}",
        "dirigeants": [{
            "nom": family.upper(), "prenoms": given, "qualite": role,
            "type_dirigeant": "personne physique",
            "annee_de_naissance": "1961", "date_de_naissance": "1961-04",
            "nationalite": "Syldave",
        }],
        "etat_administratif": "A",
    }
    if form is not None:
        row["nature_juridique"] = form
    if diffusion is not None:
        row["statut_diffusion"] = diffusion
    return row


def openalex_body(total: int, names: Optional[list[str]] = None) -> dict:
    return {"meta": {"count": total}, "results": [{
        "id": f"https://openalex.org/A{5000000000 + i}",
        "orcid": "https://orcid.org/0000-0000-0000-0000",
        "display_name": name, "works_count": 12 + i,
        "last_known_institutions": [{"display_name": "Université inventée", "country_code": "FR"}],
    } for i, name in enumerate(names or [])]}


def theses_body(total: int, rows: Optional[list[dict]] = None) -> dict:
    return {"totalHits": total, "took": 3, "personnes": rows or []}


def theses_row(ident: str = "00000001X", *, given: str = GIVEN, family: str = FAMILY,
               theses: Optional[list[str]] = None) -> dict:
    return {"id": ident, "nom": family, "prenom": given,
            "roles": {"Auteur / Autrice": 1, "Directeur / Directrice": 2},
            "theses": theses or ["2001INVT0001"], "disciplines": ["Cartographie imaginaire"],
            "etablissements": ["Université inventée"], "has_idref": True}


def idref_body(total: int, rows: Optional[list[dict]] = None) -> dict:
    return {"responseHeader": {"status": 0}, "response": {
        "numFound": total, "start": 0, "docs": rows or []}}


def idref_row(ident: str = "00000003X", heading: Optional[str] = None, kind: str = "a") -> dict:
    return {"id": f"id{ident}", "ppn_z": ident, "recordtype_z": kind,
            "affcourt_z": heading or f"{FAMILY}, {GIVEN} (1961-.... ; cartographe)"}


def loc_body(headings: Optional[list[str]] = None) -> dict:
    return {"q": "x", "count": 26, "pagesize": 26, "hits": [{
        "aLabel": heading, "suggestLabel": heading,
        "uri": f"http://id.loc.gov/authorities/names/n{2000000000 + i}",
        "more": {"occupations": ["Cartographers"], "birthdates": ["1961-04-02"],
                 "birthplaces": ["Klow (Syldavie)"], "deathdates": []},
    } for i, heading in enumerate(headings or [])]}


def gnd_body(total: int, names: Optional[list[str]] = None) -> dict:
    return {"totalItems": total, "member": [{
        "gndIdentifier": f"10000000{i}-X", "preferredName": name,
        "dateOfBirth": ["1961-04-02"], "placeOfBirth": [{"label": "Klow"}],
        "gender": [{"label": "Weiblich"}], "hasSpouse": [{"label": "Quelquun, Autre"}],
        "hasSibling": [{"label": "Quelquun, Troisieme"}],
        "professionOrOccupation": [{"label": "Kartografin"}],
    } for i, name in enumerate(names or [])]}


def bnf_body(names: Optional[list[str]] = None) -> dict:
    return {"head": {"vars": ["s", "n"]}, "results": {"bindings": [{
        "s": {"type": "uri", "value": f"http://data.bnf.fr/ark:/12148/cb1000000{i:02d}z#about"},
        "n": {"type": "literal", "value": name},
        "b": {"type": "literal", "value": "1961-04-02"},
    } for i, name in enumerate(names or [])]}}


def bsky_actor(handle: str, name: str, *, labels: Optional[list] = None,
               bio: str = "née en 1961, bio inventée") -> dict:
    actor: dict[str, Any] = {"did": "did:plc:inventeinventeinvente", "handle": handle,
                             "displayName": name, "description": bio,
                             "avatar": "https://cdn.invalid/avatar.jpg"}
    if labels is not None:
        actor["labels"] = labels
    return actor


def bsky_body(actors: Optional[list[dict]] = None) -> dict:
    return {"actors": actors or []}


EMPTY: dict[str, dict] = {
    COMPANY: company_body(0), OPENALEX: openalex_body(0), THESES: theses_body(0),
    IDREF: idref_body(0), LOC: loc_body(), GND: gnd_body(0), BNF: bnf_body(),
    BLUESKY: bsky_body(),
}


# ------------------------------------------------------------------ harness


class RoutedHarness(ModuleHarness):
    """Harness dont la reponse depend de l'hote demande.

    ``robots`` : texte rendu pour /robots.txt (au moteur comme au module) ;
    sans entree, 404. ``module_gets`` compte les requetes envoyees par le
    module lui-meme (sans la lecture de robots.txt faite par le moteur).
    """

    def __init__(self, module_root: Path) -> None:
        self.routes: dict[str, Answer] = {}
        self.robots: dict[str, Any] = {}
        self.unexpected: list[str] = []
        self.module_gets: Counter[str] = Counter()
        self.module_urls: list[str] = []
        self.search_requests: list[httpx.Request] = []
        super().__init__(module_root)
        real_get = self.http.get

        def counting_get(url: str, **kwargs: Any) -> Any:
            with self._lock:
                self.module_gets[urlparse(url).hostname or ""] += 1
                self.module_urls.append(url)
            assert kwargs.get("follow_redirects") is False, "redirections suivies"
            return real_get(url, **kwargs)

        self.http.get = counting_get  # type: ignore[method-assign]
        # Tests rapides : pas d'attente reelle du Crawl-delay.
        self.pauses: list[float] = []
        self.module._pause = lambda ctx, seconds: self.pauses.append(seconds)

    def _handle(self, request: httpx.Request) -> httpx.Response:  # type: ignore[override]
        host = request.url.host
        if request.url.path == "/robots.txt":
            answer = self.robots.get(host)
            if answer is None:
                return httpx.Response(404, text="")
            if callable(answer):
                return answer(request)
            if isinstance(answer, httpx.Response):
                return answer
            return httpx.Response(200, headers={"content-type": "text/plain"}, text=answer)
        with self._lock:
            self.requests.append(request)
            self.search_requests.append(request)
            self._requests[(request.method, str(request.url))] += 1
        answer = self.routes.get(host)
        if answer is None:
            with self._lock:
                self.unexpected.append(host)
            return httpx.Response(599, text="hote non attendu")
        if isinstance(answer, Exception):
            raise answer
        if callable(answer):
            return answer(request)
        return answer

    def serve(self, host: str, answer: Any, status: int = 200) -> None:
        if isinstance(answer, (httpx.Response, Exception)) or callable(answer):
            self.routes[host] = answer
        else:
            self.routes[host] = _json(answer, status)

    def serve_all_empty(self) -> None:
        for host, body in EMPTY.items():
            self.serve(host, body)
        for host in ROBOTS_HOSTS:
            self.robots[host] = ROBOTS_OK

    def searched(self, host: str) -> list[httpx.Request]:
        return [r for r in self.search_requests if r.url.host == host]


@pytest.fixture
def harness():
    with module_harness(module_root=MODULE_ROOT) as h:
        yield h


@pytest.fixture
def routed():
    h = RoutedHarness(MODULE_ROOT)
    h.serve_all_empty()
    try:
        yield h
        assert h.unexpected == [], h.unexpected
    finally:
        h.close()


def _run(h: ModuleHarness, value: Any = NAME) -> list:
    return list(h.module.run(Target(kind="meta", value=value), h.ctx))


def _py(h: ModuleHarness):
    """Module Python charge par le harness (fonctions pures)."""
    return inspect.getmodule(type(h.module))


def _candidates(findings: list) -> list:
    return [f for f in findings if f.field == "person_candidate"]


def _summary(findings: list) -> str:
    lines = [f for f in findings if f.field == "lookup_summary"]
    assert len(lines) == 1, [f.field for f in findings]
    assert findings[-1] is lines[0], "la synthese doit etre rendue en dernier"
    return lines[0].value


def _text(findings: list) -> str:
    return "\n".join(f"{f.site}|{f.url}|{f.value}" for f in findings)


# ---------------------------------------------------------- regles de saisie


@pytest.mark.parametrize("value", [
    "Zorvandelle",                       # un seul mot
    "Ysmérie Zorvandelle2",              # chiffre
    "Ysmérie 2 Zorvandelle",
    "ysmerie@zorvandelle",               # adresse
    "ysmerie zorvandelle@example.org",
    "ysmerie/zorvandelle nom",           # chemin
    "ysmerie.zorvandelle",               # pseudo pointe
    "ysmerie zorvandelle.example",       # nom de domaine
    "Y. Z.",                             # deux initiales : aucun mot complet
    "Y Zorvandelle",                     # une initiale + un mot : un seul mot complet
    "a b c",
    "Yz",                                # moins de 4 caracteres
    "un deux trois quatre cinq six",     # plus de 5 mots
    "Ysmérie " + "Z" * 80,               # plus de 80 caracteres
    "Ysmérie_Zorvandelle nom",           # tiret bas
    "Ysmérie Zorvandelle, ",
    "Zorvandelle, Ysmérie, Autre",       # deux virgules
    "Ysmérie -Zorvandelle",              # trait d'union en tete de mot
    "Ysmérie (Zorvandelle)",
    "Ysmérie \"Zorvandelle\"",
    "Ysmérie\x00 Zorvandelle",
    "", "   ", None, 42, ["Ysmérie", "Zorvandelle"],
    "cosint_probe",                      # la sentinelle n'est jamais une cible admise
])
def test_refused_values_send_nothing(routed, value) -> None:
    assert _py(routed).parse_name(value) is None
    assert routed.module.accepts_target(Target(kind="meta", value=value)) is False
    if value == "cosint_probe":
        return  # run() l'accepte : c'est la sonde hors ligne
    assert _run(routed, value) == []
    assert routed.requests == [] and routed.module_urls == []


@pytest.mark.parametrize("value, family, given", [
    ("Ysmérie Zorvandelle", "Zorvandelle", "Ysmérie"),
    ("ZORVANDELLE Ysmérie", "Zorvandelle", "Ysmérie"),         # capitales = nom
    ("Ysmérie ZORVANDELLE", "Zorvandelle", "Ysmérie"),
    ("YSMERIE ZORVANDELLE", "Zorvandelle", "Ysmerie"),          # tout en capitales : dernier mot
    ("Zorvandelle, Ysmérie", "Zorvandelle", "Ysmérie"),         # virgule = nom d'abord
    ("Ysmérie Anne Zorvandelle", "Zorvandelle", "Ysmérie Anne"),
    ("Ysmérie DE ZORVANDELLE", "De Zorvandelle", "Ysmérie"),
    ("Ysmérie-Anne O’Zorvandelle", "O'Zorvandelle", "Ysmérie-Anne"),
    ("  Ysmérie   Zorvandelle  ", "Zorvandelle", "Ysmérie"),
    ("Ysmérie B. Zorvandelle", "Zorvandelle", "Ysmérie"),        # initiale : non envoyee
])
def test_family_name_split(harness, value, family, given) -> None:
    query = _py(harness).parse_name(value)
    assert query is not None
    assert (query.family, query.given) == (family, given)
    assert harness.module.accepts_target(Target(kind="meta", value=value)) is True


def test_every_typed_word_must_be_in_the_candidate_name(harness) -> None:
    parse = _py(harness).parse_name
    query = parse("Ysmérie Zorvandelle")
    assert query.matches("ZORVANDELLE Ysmerie")              # casse, accents, ordre
    assert query.matches("Zorvandelle, Ysmérie-Anne")        # trait d'union = espace
    assert not query.matches("Ysmérie Autrenom")
    assert not query.matches("Zorvandelle")
    assert not query.matches("Ysmériette Zorvandelle")       # mot entier, pas un debut
    assert not query.matches(None) and not query.matches(12)
    hyphen = parse("Ysmérie Zor-Vandelle")
    assert hyphen.matches("Ysmérie Zor Vandelle") and not hyphen.matches("Ysmérie Zor")
    initial = parse("Ysmérie B. Zorvandelle")
    assert initial.matches("Ysmérie Bertille Zorvandelle")
    assert not initial.matches("Ysmérie Zorvandelle")        # aucun mot ne commence par B


def test_strip_dates_never_keeps_a_year(harness) -> None:
    strip = _py(harness).strip_dates
    assert strip("Zorvandelle, Ysmérie (1961-.... ; cartographe)") == (
        "Zorvandelle, Ysmérie", "cartographe")
    assert strip("Zorvandelle, Ysmérie, 1961-2020") == ("Zorvandelle, Ysmérie", "")
    assert strip("Zorvandelle, Ysmérie, 1961-") == ("Zorvandelle, Ysmérie", "")
    assert strip("Zorvandelle, Ysmérie (19..-....)") == ("Zorvandelle, Ysmérie", "")
    assert strip("Zorvandelle, Ysmérie 1961") == ("Zorvandelle", "")
    assert strip(None) == ("", "") and strip(1961) == ("", "")
    for heading in ("Z, Y (née en 1961)", "Z, Y, b. 1961", "Z (1961), Y", "Z1961, Y"):
        name, extra = strip(heading)
        assert not re.search(r"[0-9]", name + extra), heading


def test_robots_listing_parser(harness) -> None:
    parse = _py(harness).parse_robots_listing
    listing = parse("User-agent: *\nCrawl-delay: 5\nDisallow: /000000019\n"
                    "Disallow: /en/00000002X\nDisallow: /2001INVT0001.bib # retrait\n"
                    "Disallow:\nSitemap: https://theses.fr/sitemap.xml\n")
    assert listing is not None and listing.everything is False
    assert listing.lists("000000019") and listing.lists("00000002X")
    assert listing.lists("00000002x") and listing.lists("2001INVT0001")
    assert not listing.lists("000000027")
    assert parse("User-agent: *\nDisallow: /\n").everything is True
    assert parse("User-agent: *\nDisallow: /*\n").everything is True
    assert parse("User-agent: *\n").lists("000000019") is False
    # Regle par prefixe (sens du robots.txt) : /0000 couvre /000000019.
    assert parse("User-agent: x\nDisallow: /0000\n").lists("000000019")
    for unreadable in ("", "   ", None, 12, "<!DOCTYPE html><html>User-agent: *</html>",
                       "Disallow: /000000019\n", "page introuvable"):
        assert parse(unreadable) is None


# ------------------------------------------------------- une source a la fois


def test_openalex_candidate_shape(routed) -> None:
    routed.serve(OPENALEX, openalex_body(1, [NAME]))
    findings = _run(routed)
    (cand,) = _candidates(findings)
    assert cand.site == "OpenAlex"
    assert cand.url == "https://openalex.org/A5000000000"
    assert cand.value == (f"{NAME} — Université inventée (FR), 12 publications"
                          " · fichier d’auteurs (OpenAlex A5000000000)")
    assert cand.confidence == 0.35 and not cand.confidence_breakdown
    assert cand.rgpd_basis == BASIS
    assert "orcid" not in cand.value.lower() and "0000-0000" not in _text(findings)
    summary = _summary(findings)
    assert re.match(r"^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2} UTC — candidats, "
                    r"homonymes possibles : 8 sources interrogées · 1 candidat$", summary)
    assert findings[-1].url == "" and findings[-1].confidence == 0.5
    assert findings[-1].rgpd_basis == "metadonnee technique"
    assert findings[-1].site == "person_name_search"


def test_candidate_missing_a_typed_word_is_dropped(routed) -> None:
    routed.serve(OPENALEX, openalex_body(3, [
        f"{GIVEN} Autrenom", f"Autre {FAMILY}", f"Institut {FAMILY}", NAME]))
    findings = _run(routed)
    assert [c.value.split(" — ")[0] for c in _candidates(findings)] == [NAME]


def test_company_officer_and_what_is_never_read(routed) -> None:
    routed.serve(COMPANY, company_body(1, [company_row(1)]))
    findings = _run(routed)
    (cand,) = _candidates(findings)
    assert cand.site == "Annuaire des entreprises"
    assert cand.url == "https://annuaire-entreprises.data.gouv.fr/entreprise/900000001"
    assert cand.value == (f"{GIVEN} {FAMILY.upper()} — Présidente, ATELIER INVENTE 1"
                          " · registre des sociétés (SIREN 900000001)")
    assert cand.confidence == 0.35
    text = _text(findings)
    assert "1961" not in text and "Syldave" not in text
    (request,) = routed.searched(COMPANY)
    params = parse_qs(request.url.query.decode())
    assert params["nom_personne"] == [FAMILY] and params["prenoms_personne"] == [GIVEN]
    assert params["type_personne"] == ["dirigeant"]
    assert "q" not in params


@pytest.mark.parametrize("row", [
    company_row(1, form="1000"),            # entrepreneur individuel
    company_row(1, form="1100"),
    company_row(1, form=None),              # forme inconnue : traitee de meme
    company_row(1, form=""),
    company_row(1, diffusion="P"),          # diffusion partielle demandee
    company_row(1, given="Autre"),          # le dirigeant ne porte pas le nom
])
def test_sole_trader_and_non_matching_officer_are_dropped(routed, row) -> None:
    routed.serve(COMPANY, company_body(1, [row]))
    findings = _run(routed)
    assert _candidates(findings) == []
    assert "0 candidat" in _summary(findings)


def test_company_legal_person_officer_is_not_a_candidate(routed) -> None:
    row = company_row(1)
    row["dirigeants"][0]["type_dirigeant"] = "personne morale"
    routed.serve(COMPANY, company_body(1, [row]))
    assert _candidates(_run(routed)) == []


def test_theses_candidate_and_robots_listed_records(routed) -> None:
    routed.robots[THESES] = ("User-agent: *\nCrawl-delay: 5\nDisallow: /000000019\n"
                             "Disallow: /1999INVT0009\nDisallow: /s424242\n")
    routed.serve(THESES, theses_body(4, [
        theses_row("000000019"),                                  # fiche designee
        theses_row("000000027", theses=["1999INVT0009"]),         # these designee
        theses_row("000000035", theses=["s424242"]),              # these en preparation designee
        theses_row("00000001X"),
    ]))
    findings = _run(routed)
    (cand,) = _candidates(findings)
    assert cand.url == "https://theses.fr/00000001X" and cand.site == "theses.fr"
    assert cand.value == (f"{NAME} — Auteur / Autrice, Directeur / Directrice ; "
                          "Cartographie imaginaire ; Université inventée · fichier des thèses"
                          " (theses.fr 00000001X)")
    for hidden in ("000000019", "000000027", "000000035"):
        assert hidden not in _text(findings)
    (request,) = routed.searched(THESES)
    assert parse_qs(request.url.query.decode())["q"] == [
        f"nom:({FAMILY}) AND prenom:({GIVEN})"]


def test_idref_candidate_without_dates_and_robots_listed_record(routed) -> None:
    routed.robots[IDREF] = "User-agent: *\nDisallow: /000000019\nDisallow: /en/00000002X\n"
    routed.serve(IDREF, idref_body(4, [
        idref_row("000000019"), idref_row("00000002X"),
        idref_row("000000043", kind="b"),                         # collectivite
        idref_row("00000003X"),
    ]))
    findings = _run(routed)
    (cand,) = _candidates(findings)
    assert cand.url == "https://www.idref.fr/00000003X" and cand.site == "IdRef"
    assert cand.value == (f"{FAMILY}, {GIVEN} — cartographe · fichier d’autorité"
                          " (IdRef 00000003X)")
    assert "1961" not in _text(findings)
    (request,) = routed.searched(IDREF)
    assert parse_qs(request.url.query.decode())["q"] == [f"persname_t:({GIVEN} AND {FAMILY})"]


@pytest.mark.parametrize("host", ROBOTS_HOSTS)
@pytest.mark.parametrize("robots", [
    None,                                                        # 404
    httpx.Response(500, text="erreur"),
    httpx.Response(200, text=""),
    httpx.Response(200, text="<!DOCTYPE html><html><body>User-agent: *</body></html>"),
    httpx.Response(200, text="Disallow: /000000019\n"),          # aucun agent : pas un robots.txt
    httpx.Response(302, headers={"location": "https://example.org/robots.txt"}),
])
def test_unreadable_robots_text_means_no_candidate_and_no_search(routed, host, robots) -> None:
    if robots is None:
        routed.robots.pop(host)
    elif robots.status_code == 302:
        # Le moteur lit lui aussi ce fichier : il recoit un texte valide, seul
        # le module voit la redirection.
        calls = {"n": 0}

        def flaky(request: httpx.Request) -> httpx.Response:
            calls["n"] += 1
            return robots if calls["n"] > 1 else httpx.Response(200, text=ROBOTS_OK)

        routed.robots[host] = flaky
    else:
        routed.robots[host] = robots
    routed.serve(THESES, theses_body(1, [theses_row()]))
    routed.serve(IDREF, idref_body(1, [idref_row()]))
    findings = _run(routed)
    assert routed.searched(host) == [], "aucune recherche sans robots.txt lisible"
    assert routed.module_gets[host] == 1
    urls = {c.url for c in _candidates(findings)}
    assert not any(urlparse(u).hostname == host for u in urls)
    assert len(urls) == 1
    summary = _summary(findings)
    label = "theses.fr" if host == THESES else "IdRef"
    assert f"{label} : robots.txt illisible" in summary
    assert "7 sources interrogées" in summary


def test_robots_text_forbidding_everything_sends_no_search(routed) -> None:
    # Le moteur refuse lui-meme la requete : source nommee, recherche poursuivie.
    routed.robots[THESES] = "User-agent: *\nDisallow: /\n"
    routed.serve(THESES, theses_body(1, [theses_row()]))
    findings = _run(routed)
    assert routed.searched(THESES) == []
    assert _candidates(findings) == []
    assert "theses.fr : " in _summary(findings)


def test_loc_gnd_bnf_headings_lose_their_dates(routed) -> None:
    routed.serve(LOC, loc_body([f"{FAMILY}, {GIVEN}, 1961-", f"{FAMILY}, Autre, 1950-"]))
    routed.serve(GND, gnd_body(1, [f"{FAMILY}, {GIVEN}"]))
    routed.serve(BNF, bnf_body([f"{GIVEN} {FAMILY}"]))
    findings = _run(routed)
    by_site = {c.site: c for c in _candidates(findings)}
    assert set(by_site) == {"Library of Congress", "GND (lobid)", "data.bnf.fr"}
    assert by_site["Library of Congress"].value == (
        f"{FAMILY}, {GIVEN} — Cartographers · fichier d’autorité"
        " (Library of Congress n2000000000)")
    assert by_site["Library of Congress"].url == (
        "https://id.loc.gov/authorities/names/n2000000000")
    assert by_site["GND (lobid)"].value == (
        f"{FAMILY}, {GIVEN} — Kartografin · fichier d’autorité (GND 100000000-X)")
    assert by_site["GND (lobid)"].url == "https://lobid.org/gnd/100000000-X"
    assert by_site["data.bnf.fr"].value == (
        f"{GIVEN} {FAMILY} · fichier d’autorité (data.bnf.fr cb100000000z)")
    assert by_site["data.bnf.fr"].url == "https://data.bnf.fr/ark:/12148/cb100000000z"
    text = _text(findings)
    for leaked in ("1961", "Klow", "Weiblich", "Quelquun", "1950"):
        assert leaked not in text, leaked
    (bnf,) = routed.searched(BNF)
    sparql = parse_qs(bnf.url.query.decode())["query"][0]
    assert f'foaf:familyName "{FAMILY}"' in sparql and f'foaf:givenName "{GIVEN}"' in sparql
    assert "birth" not in sparql.lower() and "?b" not in sparql
    (loc,) = routed.searched(LOC)
    assert parse_qs(loc.url.query.decode())["q"] == [f"{FAMILY}, {GIVEN}"]
    (gnd,) = routed.searched(GND)
    assert parse_qs(gnd.url.query.decode())["q"] == [f'preferredName:"{FAMILY}, {GIVEN}"']


def test_bluesky_label_bio_only_and_display_name_rules(routed) -> None:
    routed.serve(BLUESKY, bsky_body([
        bsky_actor("cache.example.org", NAME,
                   labels=[{"src": "did:plc:x", "val": "!no-unauthenticated"}]),
        bsky_actor("masque.example.org", NAME, labels=[{"val": "!hide"}]),
        bsky_actor("illisible.example.org", NAME, labels="!no-unauthenticated"),
        bsky_actor("etrange.example.org", NAME, labels=[{"val": 12}]),
        bsky_actor("bio.example.org", "Atelier de cartes", bio=f"par {NAME}"),
        bsky_actor("prenom.example.org", f"{GIVEN} Autrenom"),
        bsky_actor("Pas Un Handle", NAME),
        bsky_actor("ysmerie.example.org", f"{NAME} 1961", labels=[]),
        bsky_actor("autre.example.org", NAME, labels=[{"val": "bot-declare"}]),
    ]))
    findings = _run(routed)
    cands = _candidates(findings)
    assert [c.url for c in cands] == ["https://bsky.app/profile/ysmerie.example.org",
                                      "https://bsky.app/profile/autre.example.org"] or \
        [c.url for c in cands] == ["https://bsky.app/profile/autre.example.org",
                                   "https://bsky.app/profile/ysmerie.example.org"]
    by_url = {c.url: c for c in cands}
    first = by_url["https://bsky.app/profile/ysmerie.example.org"]
    assert first.value == (f"{NAME} — Bluesky : ysmerie.example.org"
                           " · profil publié par son titulaire")
    assert first.site == "Bluesky" and first.confidence == 0.25
    text = _text(findings)
    for hidden in ("cache.example", "masque.example", "illisible.example", "etrange.example",
                   "bio.example", "prenom.example", "1961", "bio inventée", "avatar"):
        assert hidden not in text, hidden


# ------------------------------------------------------- homonymes, plafonds


def test_more_than_25_matches_gives_only_the_number(routed) -> None:
    routed.serve(COMPANY, company_body(8830, [company_row(i) for i in range(1, 6)]))
    routed.serve(OPENALEX, openalex_body(26, [NAME] * 5))
    routed.serve(IDREF, idref_body(25, [idref_row()]))
    findings = _run(routed)
    cands = _candidates(findings)
    assert [c.site for c in cands] == ["IdRef"]
    assert cands[0].confidence == 0.15
    summary = _summary(findings)
    assert ("2 écartées (trop d’homonymes : Annuaire des entreprises 8 830, OpenAlex 26)"
            in summary) or ("2 écartées (trop d’homonymes : OpenAlex 26, "
                            "Annuaire des entreprises 8 830)" in summary)
    assert "ATELIER" not in _text(findings)


def test_sources_without_a_total_count_what_they_return(routed) -> None:
    routed.serve(LOC, loc_body([f"{FAMILY}, {GIVEN}"] * 26))
    routed.serve(BNF, bnf_body([NAME] * 26))
    routed.serve(BLUESKY, bsky_body(
        [bsky_actor(f"compte{i}.example.org", NAME) for i in range(26)]
        + [bsky_actor(f"bruit{i}.example.org", "Sans rapport") for i in range(10)]))
    findings = _run(routed)
    assert _candidates(findings) == []
    summary = _summary(findings)
    assert "3 écartées (trop d’homonymes" in summary
    for part in ("Library of Congress 26", "data.bnf.fr 26", "Bluesky 26"):
        assert part in summary


def test_six_matches_give_five_candidates_at_low_confidence(routed) -> None:
    routed.serve(OPENALEX, openalex_body(6, [NAME] * 6))
    findings = _run(routed)
    cands = _candidates(findings)
    assert len(cands) == 5 and {c.confidence for c in cands} == {0.15}
    assert len({c.url for c in cands}) == 5
    assert "5 candidats" in _summary(findings)


@pytest.mark.parametrize("total, expected", [(1, 0.35), (5, 0.35), (6, 0.15), (25, 0.15)])
def test_confidence_follows_the_count_reported_by_the_source(routed, total, expected) -> None:
    routed.serve(GND, gnd_body(total, [f"{FAMILY}, {GIVEN}"]))
    (cand,) = _candidates(_run(routed))
    assert cand.confidence == expected


def test_profile_confidence_tiers(routed) -> None:
    routed.serve(BLUESKY, bsky_body([bsky_actor(f"compte{i}.example.org", NAME) for i in range(6)]))
    cands = _candidates(_run(routed))
    assert len(cands) == 5 and {c.confidence for c in cands} == {0.15}


def _serve_five_everywhere(h: RoutedHarness) -> None:
    h.serve(COMPANY, company_body(5, [company_row(i) for i in range(1, 6)]))
    h.serve(OPENALEX, openalex_body(5, [NAME] * 5))
    h.serve(THESES, theses_body(5, [theses_row(f"1000000{i}X") for i in range(5)]))
    h.serve(IDREF, idref_body(5, [idref_row(f"2000000{i}X") for i in range(5)]))
    h.serve(LOC, loc_body([f"{FAMILY}, {GIVEN}"] * 5))
    h.serve(GND, gnd_body(5, [f"{FAMILY}, {GIVEN}"] * 5))
    h.serve(BNF, bnf_body([NAME] * 5))
    h.serve(BLUESKY, bsky_body([bsky_actor(f"compte{i}.example.org", NAME) for i in range(5)]))


def test_per_source_and_per_run_ceilings(routed) -> None:
    _serve_five_everywhere(routed)
    findings = _run(routed)
    cands = _candidates(findings)
    assert len(cands) == 30                                  # 8 x 5 = 40, plafond 30
    assert max(Counter(c.site for c in cands).values()) == 5
    assert len({c.url for c in cands}) == 30                 # une ligne par candidat
    summary = _summary(findings)
    assert "30 candidats" in summary and "10 candidats non affichés (plafond de 30)" in summary
    assert all(c.confidence <= 0.35 for c in cands)


def test_only_two_fields_and_never_a_mapped_one(routed) -> None:
    _serve_five_everywhere(routed)
    findings = _run(routed)
    fields = {f.field for f in findings}
    assert fields == {"person_candidate", "lookup_summary"}
    assert not fields & FORBIDDEN_FIELDS
    declared = set(routed.module.manifest.pii_classes)
    assert fields <= declared and not declared & FORBIDDEN_FIELDS
    for f in findings:
        assert f.confidence <= 0.5 and not f.confidence_breakdown      # regle K6
        assert f.rgpd_basis in (BASIS, "metadonnee technique")
        assert len(f.raw_evidence) == 16 and len(f.value) <= 900
        if f.field == "person_candidate":
            assert f.url.startswith("https://") and len(f.value) <= 300
            assert f.site in set(_py(routed).LABELS.values())
            assert not re.search(r"\b(1[89][0-9]{2}|20[0-9]{2})\b", f.value), f.value


def test_birth_year_never_appears_in_any_value(routed) -> None:
    routed.serve(COMPANY, company_body(1, [company_row(1)]))
    routed.serve(IDREF, idref_body(3, [
        idref_row("30000001X", f"{FAMILY}, {GIVEN} (1961-....)"),
        idref_row("30000002X", f"{FAMILY}, {GIVEN}, 1961-2020"),
        idref_row("30000003X", f"{FAMILY}, {GIVEN} (née en 1961 ; 1961-.... ; cartographe)"),
    ]))
    routed.serve(LOC, loc_body([f"{FAMILY}, {GIVEN}, 1961-", f"{FAMILY}, {GIVEN} (1961- )"]))
    routed.serve(GND, gnd_body(1, [f"{FAMILY}, {GIVEN}, 1961-"]))
    routed.serve(BNF, bnf_body([f"{GIVEN} {FAMILY} (1961-....)"]))
    routed.serve(BLUESKY, bsky_body([bsky_actor("ysmerie.example.org", f"{NAME} 1961")]))
    findings = _run(routed)
    assert len(_candidates(findings)) == 9
    for f in findings:
        if f.field == "person_candidate":
            # Le texte rendu ne garde aucune annee venue d'un nom.
            head = f.value.split(" — ")[0]
            assert "1961" not in head and "2020" not in head, f.value
    values = _text(findings)
    assert "1961" not in values and "2020" not in values


def test_homonyms_give_one_distinct_line_per_record(routed) -> None:
    """Revue finale : le tableau range les candidats par leur TEXTE. Deux fiches
    differentes au texte identique n'y faisaient qu'une ligne, et les autres
    homonymes disparaissaient sans message (7 candidats annonces, 2 lignes).
    Chaque fiche a donc un texte unique : la source et son numero le terminent."""
    heading = f"{FAMILY}, {GIVEN}"
    # Trois fiches data.bnf.fr au meme nom (aucun contexte), deux fiches IdRef
    # que seules leurs dates distinguaient, une fiche GND et une fiche de la
    # Library of Congress ecrites comme celles d'IdRef.
    routed.serve(BNF, bnf_body([NAME, NAME, NAME]))
    routed.serve(IDREF, idref_body(2, [
        idref_row("30000001X", f"{heading} (1950-....)"),
        idref_row("30000002X", f"{heading} (1921-2003)"),
    ]))
    routed.serve(GND, gnd_body(1, [heading]))
    routed.serve(LOC, loc_body([heading]))
    findings = _run(routed)
    cands = _candidates(findings)
    assert len(cands) == 7
    assert len({c.url for c in cands}) == 7
    # Le coeur du correctif : autant de textes differents que de fiches.
    assert len({c.value for c in cands}) == 7, sorted(c.value for c in cands)
    by_url = {c.url: c.value for c in cands}
    assert by_url["https://www.idref.fr/30000001X"] == (
        f"{heading} · fichier d’autorité (IdRef 30000001X)")
    assert by_url["https://www.idref.fr/30000002X"] == (
        f"{heading} · fichier d’autorité (IdRef 30000002X)")
    assert by_url["https://data.bnf.fr/ark:/12148/cb100000000z"] == (
        f"{NAME} · fichier d’autorité (data.bnf.fr cb100000000z)")
    assert by_url["https://data.bnf.fr/ark:/12148/cb100000001z"] == (
        f"{NAME} · fichier d’autorité (data.bnf.fr cb100000001z)")
    # D'une source a l'autre aussi : meme vedette, trois sources, trois textes.
    same_heading = [v for v in by_url.values() if v.startswith(f"{heading} ")]
    assert len(same_heading) == 4 and len(set(same_heading)) == 4
    # Le nombre annonce sur la fiche de la personne est celui des lignes.
    assert "7 candidats" in _summary(findings)
    # Les dates qui distinguaient les deux fiches IdRef ne sortent toujours pas.
    text = _text(findings)
    for year in ("1950", "1921", "2003"):
        assert year not in text


def test_every_source_gives_a_unique_line_per_record(routed) -> None:
    # Cinq fiches au meme nom dans chacune des huit sources : trente lignes
    # rendues (plafond), trente textes differents.
    _serve_five_everywhere(routed)
    cands = _candidates(_run(routed))
    assert len(cands) == 30
    assert len({c.value for c in cands}) == 30, Counter(c.value for c in cands).most_common(3)
    py = _py(routed)
    refs = dict(py.REF_LABELS)
    assert len(set(refs.values())) == len(refs) == 7          # un libelle par source
    assert not set(refs) & set(py.PROFILE_SOURCES)
    for cand in cands:
        if cand.site == "Bluesky":
            # Profil : le contexte porte le compte, pas de numero en fin de ligne.
            assert cand.value.endswith(" · profil publié par son titulaire"), cand.value
            assert cand.url.rsplit("/", 1)[-1].lstrip("@") in cand.value
        else:
            # Registre ou fichier : « (source numero) » termine la ligne, et le
            # numero est celui du lien de la fiche.
            match = re.search(r" \(([^()]+) ([^() ]+)\)$", cand.value)
            assert match is not None, cand.value
            assert match.group(1) in refs.values()
            assert cand.url.endswith(match.group(2)), (cand.url, cand.value)


def test_long_names_and_contexts_never_cut_the_record_number(routed) -> None:
    # Nom et contexte demesures : la ligne est raccourcie, jamais sa fin.
    long_company = "SOCIETE " + "TRES LONGUE " * 30
    rows = []
    for index in (1, 2):
        row = company_row(index, role="Présidente du conseil " + "x" * 70)
        row["nom_complet"] = long_company
        rows.append(row)
    routed.serve(COMPANY, company_body(2, rows))
    # Deux noms de compte valides (etiquettes de 63 caracteres au plus) : l'un
    # de 194 caracteres, ecarte ; l'autre de 113, garde et rendu entier.
    long_handle = ".".join(["a" * 60] * 3 + ["example", "org"])
    kept_handle = ".".join(["b" * 50, "c" * 50, "example", "org"])
    assert len(long_handle) == 194 and len(kept_handle) == 113
    assert _py(routed).MAX_HANDLE_LEN == 120
    routed.serve(BLUESKY, bsky_body([
        bsky_actor(long_handle, NAME),
        bsky_actor(kept_handle, NAME),
    ]))
    cands = _candidates(_run(routed))
    by_site: dict[str, list] = {}
    for cand in cands:
        by_site.setdefault(cand.site, []).append(cand.value)
    company = by_site["Annuaire des entreprises"]
    assert len(company) == 2 and len(set(company)) == 2
    assert company[0].endswith(" · registre des sociétés (SIREN 900000001)") \
        or company[0].endswith(" · registre des sociétés (SIREN 900000002)")
    assert all(len(v) <= 300 for v in company)
    (bluesky,) = by_site["Bluesky"]
    assert kept_handle in bluesky and long_handle not in _text(cands)
    assert bluesky.endswith(" · profil publié par son titulaire") and len(bluesky) <= 300


# ---------------------------------------------- requetes, erreurs, synthese


def test_request_budget_and_hosts(routed) -> None:
    _serve_five_everywhere(routed)
    _run(routed)
    declared = set(routed.module.manifest.scope.domains)
    assert set(routed.module_gets) == declared == set(ALL_HOSTS)
    assert sum(routed.module_gets.values()) == 10
    assert routed.http.requests_sent == 10
    for host in ALL_HOSTS:
        assert routed.module_gets[host] == (2 if host in ROBOTS_HOSTS else 1)
    assert "api.github.com" not in routed.module_gets
    assert routed.egress_hosts <= declared
    assert routed.retry_attempts == 0
    assert all(r.method == "GET" for r in routed.requests)
    for request in routed.requests:
        assert "cookie" not in request.headers
        assert request.headers["user-agent"].startswith("cosint/")
    assert set(_py(routed).HOSTS.values()) == declared
    assert set(_py(routed).CRAWL_DELAY_S) <= declared


def test_the_name_is_sent_once_per_host_and_redirects_are_not_followed(routed) -> None:
    routed.serve(OPENALEX, httpx.Response(302, headers={
        "location": "https://api.openalex.org/authors?search=ailleurs"}))
    routed.serve(BLUESKY, httpx.Response(301, headers={
        "location": "https://example.org/hors-liste"}))
    findings = _run(routed)
    assert len(routed.searched(OPENALEX)) == 1 and len(routed.searched(BLUESKY)) == 1
    assert "example.org" not in routed.egress_hosts
    summary = _summary(findings)
    assert "OpenAlex : redirection non suivie" in summary
    assert "Bluesky : redirection non suivie" in summary


def test_openalex_quota_is_skipped_and_named(routed) -> None:
    routed.serve(OPENALEX, _json(
        {"error": "Rate limit exceeded", "reason": "daily_budget"}, 429,
        {"retry-after": "3600", "x-ratelimit-remaining": "0"}))
    routed.serve(GND, gnd_body(1, [f"{FAMILY}, {GIVEN}"]))
    findings = _run(routed)
    assert len(_candidates(findings)) == 1
    summary = _summary(findings)
    assert "1 sans réponse (OpenAlex : quota)" in summary
    assert "8 sources interrogées" in summary
    assert len(routed.searched(OPENALEX)) == 1                  # aucune nouvelle tentative


@pytest.mark.parametrize("answer, label", [
    (httpx.Response(429, text="trop de requetes"), "quota"),
    (httpx.Response(503, headers={"retry-after": "5"}, text="plus tard"), "quota"),
    (httpx.Response(500, text="panne"), "erreur 500"),
    (httpx.Response(404, text="{}"), "erreur 404"),
    (httpx.Response(401, text="{}"), "bloqué (connexion demandée)"),
    (httpx.Response(200, text="pas du JSON"), "réponse illisible"),
    (httpx.Response(200, text="[1, 2]"), "réponse illisible"),
    (httpx.ConnectError("panne reseau"), "erreur réseau"),
    (httpx.ReadTimeout("delai"), "erreur réseau"),
])
def test_one_failing_source_never_ends_the_run(routed, answer, label) -> None:
    routed.serve(BLUESKY, answer)
    routed.serve(OPENALEX, openalex_body(1, [NAME]))
    findings = _run(routed)
    assert len(_candidates(findings)) == 1
    assert f"1 sans réponse (Bluesky : {label})" in _summary(findings)
    assert len(routed.searched(BLUESKY)) == 1


def test_blocked_source_is_named_and_the_others_answer(routed) -> None:
    routed.serve(GND, _blocked())
    routed.serve(OPENALEX, openalex_body(1, [NAME]))
    findings = _run(routed)
    assert len(_candidates(findings)) == 1
    assert "GND (lobid) : bloqué" in _summary(findings)


def test_every_source_failing_differently_gives_a_summary_not_an_exception(routed) -> None:
    for host in ALL_HOSTS:
        routed.serve(host, httpx.Response(500, text="panne"))
    routed.serve(GND, _blocked())
    findings = _run(routed)
    assert _candidates(findings) == []
    summary = _summary(findings)
    assert "0 candidat" in summary and "8 sans réponse" in summary


def test_every_asked_source_blocked_raises_blocked(routed) -> None:
    for host in ALL_HOSTS:
        routed.serve(host, _blocked())
    with pytest.raises(BlockedByTarget) as caught:
        _run(routed)
    assert caught.value.reason.value == "cloudflare"
    for host in ALL_HOSTS:
        assert host in caught.value.detail


def test_malformed_bodies_never_raise(routed) -> None:
    junk: list[Any] = [None, 3, "x", [], {"a": 1}]
    for host in ALL_HOSTS:
        routed.serve(host, {
            "results": junk, "meta": 3, "total_results": True, "personnes": junk,
            "totalHits": "12", "response": {"numFound": -4, "docs": junk}, "hits": junk,
            "member": junk, "totalItems": None, "actors": junk,
        })
    findings = _run(routed)
    assert _candidates(findings) == []
    assert "0 candidat" in _summary(findings)
    for host in ALL_HOSTS:
        routed.serve(host, {"results": {"bindings": junk}})
    assert _candidates(_run(routed)) == []


def test_hostile_identifiers_never_become_links(routed) -> None:
    routed.serve(OPENALEX, {"meta": {"count": 1}, "results": [
        {"id": "https://example.org/A1", "display_name": NAME},
        {"id": "https://openalex.org/A1/../../x", "display_name": NAME},
        {"id": "javascript:alert(1)", "display_name": NAME}]})
    routed.serve(THESES, theses_body(1, [theses_row("../../etc")]))
    routed.serve(IDREF, idref_body(1, [idref_row("12345")]))
    routed.serve(LOC, {"hits": [{"aLabel": f"{FAMILY}, {GIVEN}",
                                 "uri": "http://example.org/authorities/names/n1234"}]})
    routed.serve(GND, {"totalItems": 1, "member": [
        {"gndIdentifier": "../x", "preferredName": f"{FAMILY}, {GIVEN}"}]})
    routed.serve(BNF, {"results": {"bindings": [
        {"s": {"value": "http://example.org/ark:/12148/cb1"}, "n": {"value": NAME}}]}})
    routed.serve(BLUESKY, bsky_body([bsky_actor("example.org/@x?y", NAME)]))
    routed.serve(COMPANY, company_body(1, [dict(company_row(1), siren="12345678A")]))
    assert _candidates(_run(routed)) == []


# ------------------------------------------------------------- temps, fils


def test_crawl_delay_wait_uses_the_injected_clock(routed) -> None:
    clock = {"now": 100.0}
    routed.module._clock = lambda: clock["now"]
    findings = _run(routed)
    _summary(findings)
    # Derniere requete a theses.fr et IdRef a t=100 : 5 s d'attente (id.loc.gov : 3 s).
    assert routed.pauses == [5.0]


def test_crawl_delay_already_elapsed_means_no_wait(routed) -> None:
    clock = {"now": 100.0}
    routed.module._clock = lambda: clock["now"]
    gen = routed.module.run(Target(kind="meta", value=NAME), routed.ctx)
    first = next(gen)                        # la synthese : toutes les sources ont repondu
    assert first.field == "lookup_summary"
    clock["now"] = 104.0                     # 4 s plus tard : il reste 1 s pour theses.fr / IdRef
    assert list(gen) == []
    assert routed.pauses == [pytest.approx(1.0)]


def test_crawl_delay_only_for_hosts_that_were_contacted(routed) -> None:
    clock = {"now": 10.0}
    routed.module._clock = lambda: clock["now"]
    routed.robots.clear()                    # theses.fr et IdRef : une requete (robots), a t=10
    routed.serve(LOC, httpx.ConnectError("panne"))
    _run(routed)
    assert routed.pauses == [5.0]
    assert set(routed.module._last_request) == set(ALL_HOSTS)


def test_real_pause_is_cancellable(harness) -> None:
    py = _py(harness)
    harness.ctx.cancel_token.set()
    started = time.monotonic()
    py._pause(harness.ctx, 30.0)             # rend la main aussitot : jeton leve
    assert time.monotonic() - started < 1.0
    harness.ctx.cancel_token.clear()


def test_no_new_request_after_the_soft_deadline(routed) -> None:
    ticks = {"n": 0}

    def clock() -> float:
        # Premier appel : debut de la recherche ; ensuite, 37 s plus tard.
        ticks["n"] += 1
        return 0.0 if ticks["n"] == 1 else 37.0

    routed.module._clock = clock
    findings = _run(routed)
    assert routed.requests == [] and routed.module_urls == []
    summary = _summary(findings)
    assert "0 source interrogée" in summary and "8 non atteintes (temps : " in summary
    assert routed.pauses == []


def test_hard_stop_with_a_source_that_never_answers(routed) -> None:
    # Une fiche par source rapide : au septieme candidat, les sept ont repondu.
    routed.serve(COMPANY, company_body(1, [company_row(1)]))
    routed.serve(OPENALEX, openalex_body(1, [NAME]))
    routed.serve(THESES, theses_body(1, [theses_row()]))
    routed.serve(IDREF, idref_body(1, [idref_row()]))
    routed.serve(LOC, loc_body([f"{FAMILY}, {GIVEN}"]))
    routed.serve(GND, gnd_body(1, [f"{FAMILY}, {GIVEN}"]))
    routed.serve(BNF, bnf_body([NAME]))
    release = threading.Event()
    entered = threading.Event()

    def stuck(request: httpx.Request) -> httpx.Response:
        entered.set()
        release.wait(30)
        return _json(bsky_body())

    routed.serve(BLUESKY, stuck)
    clock = {"now": 0.0}
    routed.module._clock = lambda: clock["now"]
    gen = routed.module.run(Target(kind="meta", value=NAME), routed.ctx)
    try:
        started = time.monotonic()
        got = [next(gen) for _ in range(7)]       # rendus AVANT la reponse de la source lente
        assert entered.wait(5) and not release.is_set()
        assert all(f.field == "person_candidate" for f in got)
        clock["now"] = 41.0                       # arret ferme
        rest = list(gen)
        assert time.monotonic() - started < 5.0
        assert [f.field for f in rest] == ["lookup_summary"]
        # Le nom est parti vers Bluesky : la source compte parmi les interrogees.
        assert ("1 non atteinte (temps : Bluesky : requête envoyée, sans réponse)"
                in rest[0].value)
        assert "8 sources interrogées" in rest[0].value
    finally:
        release.set()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and _workers_alive():
        time.sleep(0.05)
    assert not _workers_alive()


def test_hard_stop_with_one_blocked_source_is_not_reported_as_blocked(routed) -> None:
    # Une source bloquee, sept qui ne repondent jamais : ce n'est pas « toutes
    # les sources bloquees ». Pas de BlockedByTarget, une synthese honnete.
    release = threading.Event()
    entered = threading.Event()

    def stuck(request: httpx.Request) -> httpx.Response:
        entered.set()
        release.wait(30)
        return _json({})

    for host in ALL_HOSTS:
        routed.serve(host, stuck)
    routed.robots.clear()                     # theses.fr, IdRef : pas de recherche
    order = _py(routed).ORDER
    assert order[2] == "company"
    routed.serve(COMPANY, _blocked())
    clock = {"now": 0.0}
    routed.module._clock = lambda: clock["now"]

    def advance() -> None:
        # Arret ferme une fois la reponse bloquee lue et une source en vol.
        entered.wait(5)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not routed.searched(COMPANY):
            time.sleep(0.02)
        time.sleep(0.5)
        clock["now"] = 41.0

    timer = threading.Thread(target=advance, name="test-advance")
    timer.start()
    try:
        rest = _run(routed)                   # ne leve pas BlockedByTarget
    finally:
        release.set()
        timer.join(15)
    assert entered.is_set() and routed.searched(COMPANY)
    assert [f.field for f in rest] == ["lookup_summary"]
    summary = rest[0].value
    assert "Annuaire des entreprises : bloqué" in summary
    assert "requête envoyée, sans réponse" in summary and "non atteinte" in summary
    asked = int(re.search(r"([0-9]+) sources? interrogée", summary).group(1))
    assert asked == len({r.url.host for r in routed.search_requests}) >= 2
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and _workers_alive():
        time.sleep(0.05)
    assert not _workers_alive()


def test_every_source_blocked_still_waits_the_crawl_delay(routed) -> None:
    clock = {"now": 50.0}
    routed.module._clock = lambda: clock["now"]
    for host in ALL_HOSTS:
        routed.serve(host, _blocked())
    with pytest.raises(BlockedByTarget):
        _run(routed)
    assert routed.pauses == [5.0]             # theses.fr et IdRef ont ete contactes


def test_probe_blocked_does_not_wait(routed) -> None:
    for host in ALL_HOSTS:
        routed.serve(host, _blocked())
    with pytest.raises(BlockedByTarget):
        _run(routed, "cosint_probe")
    assert routed.pauses == []


def test_a_display_name_cannot_forge_the_context_of_its_line(routed) -> None:
    forged = f"{NAME} — Présidente, BANQUE INVENTEE · registre des sociétés"
    # « – • ― » passent par un nom affiche (_name_only, second compte Bluesky)
    # et par une vedette d'autorite (strip_dates, GND).
    routed.serve(BLUESKY, bsky_body([bsky_actor("ysmerie.example.org", forged),
                                     bsky_actor("tirets.example.org", f"{NAME} – x • y ― z")]))
    routed.serve(GND, gnd_body(1, [f"{FAMILY}, {GIVEN} – x • y ― z"]))
    routed.serve(LOC, loc_body([f"{FAMILY}, {GIVEN} — faux · contexte"]))
    cands = _candidates(_run(routed))
    assert len(cands) == 4
    for cand in cands:
        # Un seul « — » (nom / contexte) et un seul « · » (nature) : ceux du module.
        assert cand.value.count("—") == 1 and cand.value.count("·") == 1, cand.value
        assert not re.search("[–―•]", cand.value)
        # Une seule parenthese au plus, en fin de ligne : celle du module
        # (source et numero de la fiche). Un nom ne peut pas en fabriquer une.
        assert cand.value.count("(") == cand.value.count(")") <= 1, cand.value
    by_url = {c.url: c.value for c in cands}
    assert by_url["https://bsky.app/profile/ysmerie.example.org"] == (
        f"{NAME} Présidente, BANQUE INVENTEE registre des sociétés — "
        "Bluesky : ysmerie.example.org · profil publié par son titulaire")
    assert by_url["https://bsky.app/profile/tirets.example.org"] == (
        f"{NAME} x y z — Bluesky : tirets.example.org · profil publié par son titulaire")


def _workers_alive() -> list[str]:
    return [t.name for t in threading.enumerate() if t.name.startswith("cosint-name")]


def test_no_worker_thread_left_after_a_run(routed) -> None:
    _serve_five_everywhere(routed)
    _run(routed)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and _workers_alive():
        time.sleep(0.05)
    assert _workers_alive() == []


def test_at_most_four_requests_at_a_time(routed) -> None:
    state = {"now": 0, "max": 0}
    lock = threading.Lock()

    def slow(body: dict) -> Callable[[httpx.Request], httpx.Response]:
        def handler(request: httpx.Request) -> httpx.Response:
            with lock:
                state["now"] += 1
                state["max"] = max(state["max"], state["now"])
            time.sleep(0.05)
            with lock:
                state["now"] -= 1
            return _json(body)
        return handler

    for host, body in EMPTY.items():
        routed.serve(host, slow(body))
    _summary(_run(routed))
    assert 1 <= state["max"] <= 4


def test_cancel_before_start_sends_nothing(routed) -> None:
    routed.ctx.cancel_token.set()
    with pytest.raises(ModuleCancelled):
        _run(routed)
    assert routed.requests == []


def test_cancel_during_the_run_stops_it(routed) -> None:
    def cancelling(request: httpx.Request) -> httpx.Response:
        routed.ctx.cancel_token.set()
        return _json(openalex_body(0))

    for host in ALL_HOSTS:
        routed.serve(host, cancelling)
    with pytest.raises(ModuleCancelled):
        _run(routed)
    assert len(routed.requests) <= 4


# ------------------------------------------------------------------- sonde


def test_no_summary_and_no_wait_for_the_probe_sentinel(routed) -> None:
    routed.serve(OPENALEX, json.loads((FIX / "hit.json").read_text(encoding="utf-8")))
    findings = _run(routed, "cosint_probe")
    assert [f.field for f in findings] == ["person_candidate"]
    assert findings[0].value.startswith("Cosint_Probe Exemple — ")
    assert routed.pauses == []


def test_hit_fixture_is_read_by_every_parser_without_error(harness) -> None:
    py = _py(harness)
    body = json.loads((FIX / "hit.json").read_text(encoding="utf-8"))
    query = py._probe_query()
    listing = py.parse_robots_listing(ROBOTS_OK)
    found = {
        "company": py.company_candidates(body, query),
        "openalex": py.openalex_candidates(body, query),
        "theses": py.theses_candidates(body, query, listing),
        "idref": py.idref_candidates(body, query, listing),
        "loc": py.loc_candidates(body, query),
        "gnd": py.gnd_candidates(body, query),
        "bnf": py.bnf_candidates(body, query),
        "bluesky": py.bluesky_candidates(body, query),
    }
    assert [k for k, (_total, rows) in found.items() if rows] == ["openalex"]


def test_fixture_probes_pass() -> None:
    results = run_fixture_probes(MODULE_ROOT)
    assert {r["fixture"] for r in results} == {"hit", "miss", "blocked"}
    assert all(r["status"] == "PASS" for r in results), results


def test_fixtures_are_invented() -> None:
    body = json.loads((FIX / "hit.json").read_text(encoding="utf-8"))
    names = [r["display_name"] for r in body["results"]]
    assert names == ["Cosint_Probe Exemple"]
    assert json.loads((FIX / "miss.json").read_text(encoding="utf-8"))["status"] == 404


# ---------------------------------------------- manifeste, Market, LEGAL.md


def test_manifest_identity_opsec_and_author() -> None:
    raw = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert raw["slug"] == "person_name_search" == MODULE_ROOT.name
    assert raw["opsec_notice"] is True and "offline" not in raw
    assert raw["author"] == {"name": "COSINT", "url": "https://github.com/k0nrd/COSINT"}
    assert raw["trust_tier"] == "local" and raw["kind"] == "meta" and raw["targets"] == ["meta"]
    assert raw["scope"]["auth"] == "none" and raw["scope"]["reads_only"] is True
    assert raw["scope"]["domains"] == list(ALL_HOSTS)
    assert "api.github.com" not in raw["scope"]["domains"]
    assert raw["rate"] == {"per_domain_rps": 0.2, "burst": 1, "backoff_on_429": "exponential",
                           "per_target_timeout_s": 45}
    assert raw["legal"]["pii_level"] == "medium"
    assert raw["legal"]["robots_policy"] == "strict" and raw["legal"]["robots_exceptions"] == []
    assert "robots_override" not in raw
    assert raw["pii_classes"] == ["person_candidate", "lookup_summary"]
    notice = {lang: " ".join(text.split()) for lang, text in raw["legal_notice"].items()}
    assert OPSEC_FR in notice["fr"] and OPSEC_EN in notice["en"]
    for text in notice.values():
        assert re.search(r"\bVPN\b", text)
    # v2.0 : l'interface n'affiche plus de pourcentage ; la notice n'en parle plus.
    assert "pourcentage" not in notice["fr"] and "percentage" not in notice["en"]
    assert "'" not in raw["name"] + raw["description"] + notice["fr"]


def test_market_json_limits_candidates_word_and_opsec_sentence() -> None:
    catalog = json.loads((MODULE_ROOT / "market.json").read_text(encoding="utf-8"))
    assert set(catalog) == {"name", "description", "notice", "entityTypes"}
    assert catalog["entityTypes"] == ["person"]
    for key, limit in (("name", 200), ("description", 500), ("notice", 800)):
        assert set(catalog[key]) == {"fr", "en", "pl"}
        for lang, text in catalog[key].items():
            units = len(text.encode("utf-16-le")) // 2          # longueur vue par l'application
            assert 0 < units <= limit, (key, lang, units)
    # K8 : le mot « candidats » reste dans le nom, dans chaque langue (c'est
    # le libelle du lien cree quand une ligne est sortie en fiche).
    assert "(candidats)" in catalog["name"]["fr"]
    assert "(candidates)" in catalog["name"]["en"]
    assert "(kandydaci)" in catalog["name"]["pl"]
    assert OPSEC_FR in catalog["notice"]["fr"]
    assert OPSEC_EN in catalog["notice"]["en"]
    assert OPSEC_PL in catalog["notice"]["pl"]
    # v2.0 : plus aucun pourcentage dans l'interface, donc plus dans la notice.
    assert "pourcentage" not in catalog["notice"]["fr"]
    assert "percentage" not in catalog["notice"]["en"]
    assert "Procent" not in catalog["notice"]["pl"]
    # v2.0 (décision 87) : les candidats vont dans une fiche de résultats ; la
    # fiche de la personne ne reçoit une ligne datée que si rien n'est trouvé.
    assert "fiche de résultats" in catalog["notice"]["fr"]
    assert "si rien n’est trouvé" in catalog["notice"]["fr"]
    assert "results card" in catalog["notice"]["en"]
    assert "when nothing is found" in catalog["notice"]["en"]
    assert "karty wyników" in catalog["notice"]["pl"]
    assert "gdy nic nie znaleziono" in catalog["notice"]["pl"]
    for text in catalog["notice"].values():
        assert not re.search(r"(Rien n’est ajouté à la fiche de la personne|"
                             r"Nothing is added to the person’s card|"
                             r"Nic nie jest dodawane do karty osoby)\.", text)
    manifest = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    notice = {lang: " ".join(text.split()) for lang, text in manifest["legal_notice"].items()}
    assert "sauf une ligne datée quand aucun candidat n’est trouvé" in notice["fr"]
    assert "except one dated line when no candidate is found" in notice["en"]
    raw = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert catalog["name"]["fr"] == raw["name"]
    assert catalog["description"]["fr"] == raw["description"]
    french = catalog["name"]["fr"] + catalog["description"]["fr"] + catalog["notice"]["fr"]
    assert "'" not in french, "apostrophe typographique attendue"
    assert "@" not in json.dumps(catalog, ensure_ascii=False)


def test_legal_md_dates_the_terms_of_every_source() -> None:
    text = (MODULE_ROOT / "LEGAL.md").read_text(encoding="utf-8")
    rows = [line for line in text.splitlines() if line.startswith("|")]
    for host in ALL_HOSTS:
        dated = [r for r in rows if f"`{host}`" in r
                 and re.search(r"\| (20[0-9]{2}-[0-9]{2}-[0-9]{2}|non lu|not read) \|$", r)]
        assert len(dated) == 2, host                              # une ligne FR, une ligne EN
    read = {host for host in ALL_HOSTS
            if all(re.search(r"\| 20[0-9]{2}-[0-9]{2}-[0-9]{2} \|$", r)
                   for r in rows if f"`{host}`" in r)}
    assert len(read) >= 4, "moins de quatre sources aux conditions lues : module non publiable"
    # Regle du projet : seules les sources aux conditions lues sont dans le perimetre.
    assert read == set(ALL_HOSTS)


def test_no_mailbox_address_in_shipped_files() -> None:
    for path in MODULE_ROOT.rglob("*"):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        hits = [m for m in re.findall(r"[\w.+-]+@[\w-]+\.[\w.-]+", text)
                if not m.endswith("@example.org")]
        assert hits == [], (path.name, hits)
        if "tests" not in path.parts and path.suffix != ".py":
            assert "@" not in text, path.name
        assert "\r" not in text, f"{path.name} : fins de ligne LF attendues"


def test_module_source_holds_no_forbidden_technique() -> None:
    source = (MODULE_ROOT / "module.py").read_text(encoding="utf-8")
    assert ".post(" not in source and "headers=" not in source and "cookie" not in source.lower()
    assert "api.github.com" not in source and "robots_override" not in source
    for field in FORBIDDEN_FIELDS:
        assert f'field="{field}"' not in source
    # Les champs sensibles des reponses ne sont lus nulle part.
    for key in ("date_de_naissance", "annee_de_naissance", "nationalite", "dateOfBirth",
                "placeOfBirth", "hasSpouse", "hasSibling", "hasChild", "gender", "birthdates",
                "birthplaces", "deathdates", "avatar", "description", "note", "orcid"):
        assert f'"{key}"' not in source, key


def test_mastodon_social_is_no_longer_a_source(harness) -> None:
    """D12 (2026-12-09) : mastodon.social retire en 1.1.0 (0 candidat en deux essais reels)."""
    py = _py(harness)
    assert "mastodon.social" not in harness.module.manifest.scope.domains
    assert "mastodon.social" not in py.HOSTS.values()
    assert len(py.ORDER) == len(py.HOSTS) == len(py.LABELS) == 8
    assert set(py.ORDER) == set(py.HOSTS)
    assert py.PROFILE_SOURCES == frozenset({"bluesky"})
    assert not hasattr(py, "mastodon_candidates") and not hasattr(py, "MASTODON_URL")
    assert "mastodon" not in (MODULE_ROOT / "module.py").read_text(encoding="utf-8").lower()
    raw = yaml.safe_load((MODULE_ROOT / "manifest.yaml").read_text(encoding="utf-8"))
    assert all("mastodon" not in url for url in raw["data_sources"])
    assert "mastodon" not in " ".join(raw["legal_notice"].values()).lower()
    assert "mastodon" not in raw["description"].lower()
    catalog = (MODULE_ROOT / "market.json").read_text(encoding="utf-8")
    assert "mastodon" not in catalog.lower()
