"""ScopedHttpClient : redirections, IP privees, robots.txt, verrou robots par
origine, follow_redirects, max_bytes, compteurs, URL canonique (segments . et
.., parametres Tomcat, %uXXXX, UTF-8 trop long, NFKC, proxy decodeur, ASP.NET
sans cookie, proxy Apache NoDecode), Location invalide, URL qui n'est pas une
chaine, attributs et classes figes, instances sans __dict__ (slots, ni
functools.update_wrapper ni vars), noms prives prefixes "_cosint_",
ScopedResponse figee, ni copie ni serialisation, construction reservee au
moteur, cache robots.txt non empoisonnable (fail-open propre au client),
debit non contournable (hors ligne)."""
from __future__ import annotations

import copy
import errno
import functools
import gc
import logging
import pickle
import socket
import sys
import threading
import time
import types
import weakref
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from urllib.parse import quote

import httpcore
import httpx
import pytest

import core.http as http_mod
from core.http import (
    _COSINT_HTTP_BUILD_KEY,
    _COSINT_HTTP_ISSUED,
    MAX_RESPONSE_BYTES,
    NetworkError,
    PerHostBuckets,
    ResponseTooLarge,
    RobotsCache,
    RobotsViolation,
    ScopedHttpClient,
    ScopedResponse,
    ScopeViolation,
    TokenBucket,
    make_http_client,
    make_rate_bucket,
    make_robots_cache,
)
from core.module_base import BlockedByTarget, BlockedReason, ModuleStatus, TransientError

PUBLIC = ["93.184.216.34"]
BS = chr(92)  # barre inverse


def pleine_chasse(texte: str) -> str:
    """Meme texte en caracteres pleine chasse (U+FF01 a U+FF5E), encode."""
    return quote("".join(chr(ord(ch) + 0xFEE0) for ch in texte))


def client(handler, *, hosts=("example.org",), resolver=None, robots=True, cache=None):
    return make_http_client(
        allowed_hosts=frozenset(hosts),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
        respect_robots=robots,
        robots_cache=cache,
        transport=httpx.MockTransport(handler),
        resolver=resolver or (lambda h: PUBLIC),
    )


def test_redirection_dans_le_scope_suivie() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "/b"})
        return httpx.Response(200, text="final")
    r = client(handler).get("https://example.org/a")
    assert r.status_code == 200 and r.url == "https://example.org/b"


@pytest.mark.parametrize("location", [
    "https://evil.example.net/",
    "http://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
])
def test_redirection_hors_scope_refusee(location) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(302, headers={"location": location})
    with pytest.raises(ScopeViolation):
        client(handler).get("https://example.org/a")


def test_trop_de_redirections() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        n = int(req.url.params.get("n", "0"))
        return httpx.Response(302, headers={"location": f"/r?n={n + 1}"})
    with pytest.raises(ScopeViolation, match="redirections"):
        client(handler).get("https://example.org/r?n=0")


@pytest.mark.parametrize("ip", ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1",
                                "192.168.1.1", "100.64.0.1", "::ffff:127.0.0.1"])
def test_host_resolvant_vers_ip_privee_refuse(ip) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise AssertionError("aucune requete ne doit partir")
    with pytest.raises(ScopeViolation, match="interdite"):
        client(handler, resolver=lambda h: [ip], robots=False).get("https://example.org/")


def test_host_hors_scope_refuse() -> None:
    with pytest.raises(ScopeViolation):
        client(lambda r: httpx.Response(200)).get("https://autre.example.org/")


def test_robots_fail_open_sur_erreur_reseau() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            raise httpx.ConnectError("refuse", request=req)
        return httpx.Response(200, text="ok")
    assert client(handler).get("https://example.org/u/alice").status_code == 200


def test_robots_fail_open_sur_5xx() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(503)
        return httpx.Response(200)
    assert client(handler).get("https://example.org/u/alice").status_code == 200


def test_robots_disallow_devient_blocked_robots_disallow() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /u/\n")
        return httpx.Response(200)
    with pytest.raises(RobotsViolation) as exc:
        client(handler).get("https://example.org/u/alice")
    assert isinstance(exc.value, BlockedByTarget)
    assert exc.value.reason == BlockedReason.ROBOTS_DISALLOW


def test_robots_mis_en_cache_par_host_pour_le_run() -> None:
    calls = {"robots": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            calls["robots"] += 1
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(200)
    cache = make_robots_cache()
    c1 = client(handler, cache=cache)
    c2 = client(handler, cache=cache)
    c1.get("https://example.org/a")
    c1.get("https://example.org/b")
    c2.get("https://example.org/c")
    assert calls["robots"] == 1


def test_erreur_reseau_devient_transitoire() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("lent", request=req)
    with pytest.raises(NetworkError) as exc:
        client(handler, robots=False).get("https://example.org/")
    assert isinstance(exc.value, TransientError)


def test_dns_introuvable_devient_transitoire() -> None:
    def resolver(host: str) -> list[str]:
        raise OSError("getaddrinfo failed")
    with pytest.raises(NetworkError):
        client(lambda r: httpx.Response(200), resolver=resolver).get("https://example.org/")


# ------------------------------------------------ robots : verrou par origine

def test_robots_lock_per_origin() -> None:
    """48 origines, 0,15 s par requete, 16 threads : les recuperations de
    robots.txt ne se serialisent plus (un verrou global donnait > 7 s)."""
    hosts = [f"h{i}.example.org" for i in range(48)]
    robots_calls: list[str] = []
    calls_lock = threading.Lock()

    def handler(req: httpx.Request) -> httpx.Response:
        time.sleep(0.15)
        if req.url.path == "/robots.txt":
            with calls_lock:
                robots_calls.append(req.url.host)
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    c = client(handler, hosts=hosts, cache=cache)
    t0 = time.monotonic()
    with ThreadPoolExecutor(max_workers=16) as pool:
        statuses = list(pool.map(lambda h: c.get(f"https://{h}/u/alice").status_code, hosts))
    elapsed = time.monotonic() - t0
    assert statuses == [200] * 48
    assert elapsed < 2.5, f"robots serialises ? {elapsed:.2f} s"
    # Meme politique, meme nombre de recuperations : une par origine.
    assert sorted(robots_calls) == sorted(hosts)
    assert cache.fetch_count == 48


def test_robots_deux_threads_meme_origine_une_seule_recuperation() -> None:
    robots_calls = {"n": 0}
    started = threading.Event()

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            robots_calls["n"] += 1
            started.set()
            time.sleep(0.3)  # le second thread arrive pendant la recuperation
            return httpx.Response(200, text="User-agent: *\nDisallow: /prive/\n")
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    c = client(handler, cache=cache)
    results: dict[str, object] = {}

    def premier() -> None:
        results["a"] = c.get("https://example.org/a").status_code

    def second() -> None:
        started.wait(5)
        try:
            c.get("https://example.org/prive/x")
        except RobotsViolation as exc:
            results["b"] = exc

    threads = [threading.Thread(target=premier), threading.Thread(target=second)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert not any(t.is_alive() for t in threads)
    assert robots_calls["n"] == 1 and cache.fetch_count == 1
    # Le second a attendu le premier ET applique la politique recuperee.
    assert results["a"] == 200
    assert isinstance(results.get("b"), RobotsViolation)


def test_robots_echec_sur_une_origine_ne_bloque_pas_les_autres() -> None:
    """Un robots.txt qui traine sur une origine ne retarde pas une autre origine."""
    release = threading.Event()

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "lent.example.org" and req.url.path == "/robots.txt":
            release.wait(5)
            return httpx.Response(503)
        return httpx.Response(200, text="ok")

    c = client(handler, hosts=("lent.example.org", "vite.example.org"))
    lent = threading.Thread(target=lambda: c.get("https://lent.example.org/a"))
    lent.start()
    try:
        t0 = time.monotonic()
        assert c.get("https://vite.example.org/a").status_code == 200
        assert time.monotonic() - t0 < 2.0
    finally:
        release.set()
        lent.join(10)
    assert not lent.is_alive()


# ------------------------------------------------ follow_redirects=False

def test_no_follow_redirects() -> None:
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        seen.append(str(req.url))
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "/b"}, text="moved")
        return httpx.Response(200, text="final")

    c = client(handler)
    r = c.get("https://example.org/a", follow_redirects=False)
    assert r.status_code == 302
    assert r.headers.get("Location") == "/b"
    assert r.url == "https://example.org/a"
    assert seen == ["https://example.org/a"] and c.requests_sent == 1

    # Par defaut, le comportement d'avant : la redirection est suivie.
    seen.clear()
    r = c.get("https://example.org/a")
    assert (r.status_code, r.url) == (200, "https://example.org/b")
    assert seen == ["https://example.org/a", "https://example.org/b"]

    # HEAD : meme mot-cle.
    seen.clear()
    assert c.head("https://example.org/a", follow_redirects=False).status_code == 302
    assert seen == ["https://example.org/a"]


@pytest.mark.parametrize("location", [
    "https://evil.example.net/login",
    "http://127.0.0.1/admin",
    "file:///etc/passwd",
])
def test_no_follow_redirects_location_hors_scope_jamais_contactee(location) -> None:
    contacted: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        contacted.append(req.url.host)
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(301, headers={"location": location})

    c = client(handler)
    r = c.get("https://example.org/a", follow_redirects=False)
    assert r.status_code == 301 and r.headers.get("location") == location
    assert set(contacted) == {"example.org"}
    assert c.egress_hosts == {"example.org"}
    # Sans le mot-cle, la meme reponse reste refusee comme avant.
    with pytest.raises(ScopeViolation):
        c.get("https://example.org/a")
    assert set(contacted) == {"example.org"}


def test_no_follow_redirects_garde_le_gate_de_la_premiere_requete() -> None:
    """Ne pas suivre n'allege aucun controle : scope et robots restent appliques."""
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /u/\n")
        return httpx.Response(302, headers={"location": "/b"})

    c = client(handler)
    with pytest.raises(ScopeViolation):
        c.get("https://autre.example.org/", follow_redirects=False)
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/u/alice", follow_redirects=False)


# ------------------------------------------------ max_bytes

def test_max_bytes_truncates() -> None:
    body = b"A" * (2 * 1024 * 1024)

    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=body)

    c = client(handler, robots=False)
    r = c.get("https://example.org/gros", max_bytes=1024)
    assert r.status_code == 200
    assert len(r.content) == 1024 and r.content == body[:1024]
    assert r.text == "A" * 1024
    # Sous la limite : corps entier, rien de coupe.
    assert len(c.get("https://example.org/gros", max_bytes=4 * 1024 * 1024).content) == len(body)
    assert c.get("https://example.org/gros", max_bytes=0).content == b""


def test_max_bytes_borne_par_le_plafond_du_moteur() -> None:
    body = b"B" * (MAX_RESPONSE_BYTES + 4096)

    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=body)

    c = client(handler, robots=False)
    # Une valeur au-dessus du plafond ne le releve pas : tronque a 5 Mio.
    r = c.get("https://example.org/enorme", max_bytes=50 * 1024 * 1024)
    assert len(r.content) == MAX_RESPONSE_BYTES
    # Sans max_bytes, le comportement d'avant : ResponseTooLarge.
    with pytest.raises(ResponseTooLarge):
        c.get("https://example.org/enorme")


def test_max_bytes_compte_les_octets_decodes() -> None:
    """Une reponse gzip est comptee a sa taille reelle, pas a sa taille compressee."""
    import gzip
    raw = b"C" * 200_000
    packed = gzip.compress(raw)
    assert len(packed) < 1024

    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=packed, headers={"content-encoding": "gzip"})

    r = client(handler, robots=False).get("https://example.org/z", max_bytes=1024)
    assert r.content == raw[:1024]


@pytest.mark.parametrize("bad", [-1, 1.5, "10", True])
def test_max_bytes_invalide_refuse_sans_requete(bad) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise AssertionError("aucune requete ne doit partir")
    with pytest.raises(ValueError):
        client(handler, robots=False).get("https://example.org/", max_bytes=bad)


def test_max_bytes_s_applique_apres_redirection_suivie() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "/b"})
        return httpx.Response(200, content=b"D" * 10_000)

    r = client(handler, robots=False).get("https://example.org/a", max_bytes=100)
    assert (r.status_code, len(r.content)) == (200, 100)


# ------------------------------------------------ compteurs sous verrou

def test_compteurs_exacts_depuis_plusieurs_threads() -> None:
    hosts = [f"h{i}.example.org" for i in range(12)]
    c = client(lambda req: httpx.Response(200, text="ok"), hosts=hosts)
    old = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)  # force les changements de thread
    try:
        with ThreadPoolExecutor(max_workers=12) as pool:
            list(pool.map(
                lambda i: c.get(f"https://{hosts[i % 12]}/p/{i}").status_code, range(600)))
    finally:
        sys.setswitchinterval(old)
    assert c.requests_sent == 600
    assert c.egress_hosts == set(hosts)


def test_compteurs_ecrits_sous_le_verrou() -> None:
    """Deterministe (un seul thread) : chaque ecriture de requests_sent et de
    egress_hosts — page ET robots.txt — se fait `_cosint_stats_lock` tenu. Le test a
    plusieurs threads ci-dessus ne detecte pas a coup sur un verrou retire.
    L'Espion derive de la classe du moteur avec la cle de construction (sans
    elle, la sous-classe est refusee)."""
    hors_verrou: list[str] = []

    class Espion(ScopedHttpClient, _cosint_build_key=_COSINT_HTTP_BUILD_KEY):
        @property
        def requests_sent(self) -> int:
            return self.__dict__.get("_n", 0)

        @requests_sent.setter
        def requests_sent(self, value: int) -> None:
            if self.__dict__.get("_surveille") and not self._cosint_stats_lock.locked():
                hors_verrou.append("requests_sent")
            self.__dict__["_n"] = value

    class EnsembleGarde(set):
        def __init__(self, lock) -> None:
            super().__init__()
            self._lock = lock

        def add(self, item) -> None:
            if not self._lock.locked():
                hors_verrou.append(f"egress_hosts:{item}")
            super().add(item)

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "https://b.example.org/b"})
        return httpx.Response(200, text="ok")

    c = Espion(
        allowed_hosts=frozenset({"a.example.org", "b.example.org"}),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
        transport=httpx.MockTransport(handler),
        resolver=lambda h: PUBLIC,
        _cosint_build_key=_COSINT_HTTP_BUILD_KEY,
    )
    # Le client est fige apres construction : `c.egress_hosts = ...` est
    # refuse (c'est voulu, voir test_attributs_figes_apres_construction).
    # L'espion est donc pose par object.__setattr__, le chemin qu'emprunte le
    # client lui-meme pour ses compteurs ; le setter de requests_sent de
    # l'Espion reste appele a chaque ecriture.
    with pytest.raises(AttributeError):
        c.egress_hosts = set()
    object.__setattr__(c, "egress_hosts", EnsembleGarde(c._cosint_stats_lock))
    # L'Espion (sans __slots__) a un __dict__ ; le client du moteur n'en a pas.
    c.__dict__["_surveille"] = True
    assert c.get("https://a.example.org/a").status_code == 200           # suivi
    assert c.get("https://a.example.org/a", follow_redirects=False).status_code == 302
    assert c.head("https://b.example.org/c", max_bytes=10).status_code == 200
    assert hors_verrou == []
    assert c.requests_sent == 4
    assert c.egress_hosts == {"a.example.org", "b.example.org"}
    assert not c._cosint_stats_lock.locked()


# ---------- aucun cookie, connexions inactives abandonnees vite

def test_aucun_cookie_n_est_renvoye() -> None:
    """Un cookie pose par le site (robots.txt ou page) ne repart jamais."""
    seen: list[tuple[str, str | None]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append((req.url.path, req.headers.get("cookie")))
        if req.url.path == "/robots.txt":
            return httpx.Response(404, headers={"set-cookie": "robots=1; Path=/"})
        if req.url.path == "/a":
            return httpx.Response(302, headers={
                "location": "/b", "set-cookie": "sid=abc; Path=/; Secure"})
        return httpx.Response(200, text="ok", headers={"set-cookie": "sid=abc; Path=/"})

    c = client(handler)
    c.get("https://example.org/a")
    c.get("https://example.org/c")
    c.head("https://example.org/d")
    c.get("https://example.org/e", follow_redirects=False)
    assert [p for p, _ in seen] == ["/robots.txt", "/a", "/b", "/c", "/d", "/e"]
    assert all(cookie is None for _, cookie in seen)
    assert len(c._cosint_client.cookies.jar) == 0


def test_aucun_cookie_depuis_plusieurs_threads() -> None:
    cookies: list[str | None] = []
    lock = threading.Lock()

    def handler(req: httpx.Request) -> httpx.Response:
        with lock:
            cookies.append(req.headers.get("cookie"))
        return httpx.Response(200, text="ok", headers={"set-cookie": "t=1; Path=/"})

    c = client(handler, robots=False)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda i: c.get(f"https://example.org/p/{i}"), range(40)))
    assert len(cookies) == 40 and all(x is None for x in cookies)


def test_connexion_inactive_abandonnee_avant_le_serveur() -> None:
    """Le client reel (sans transport injecte) ferme une connexion inactive
    avant les serveurs qui annoncent Keep-Alive: timeout=2 a 5."""
    from core.http import KEEPALIVE_EXPIRY_S

    assert 0 < KEEPALIVE_EXPIRY_S < 2.0
    c = make_http_client(
        allowed_hosts=frozenset({"example.org"}),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
    )
    try:
        pool = c._cosint_client._transport._pool
        assert pool._keepalive_expiry == KEEPALIVE_EXPIRY_S
    finally:
        c.close()


# ---------- URL canonique : segments "." et ".." et robots.txt
#
# Le gate jugeait l'URL brute ; httpx la normalise a l'envoi. Ici, chaque
# test verifie aussi que la cible interdite n'atteint JAMAIS le transport.

ROBOTS_PRIVE = "User-agent: *\nDisallow: /private\n"


def site(seen: list[str], *, robots: str = ROBOTS_PRIVE,
         redirects: dict[str, str] | None = None):
    """Transport factice : note la cible exacte recue (chemin + requete)."""
    def handler(req: httpx.Request) -> httpx.Response:
        target = req.url.raw_path.decode("ascii")
        seen.append(target)
        if target == "/robots.txt":
            return httpx.Response(200, text=robots)
        if redirects and target in redirects:
            return httpx.Response(302, headers={"location": redirects[target]})
        return httpx.Response(200, text="ok")
    return handler


@pytest.mark.parametrize("path", [
    "/public/../private",
    "/public/./../private",
    "/public/x/../../private",
    "/./private",
])
def test_robots_segments_litteraux_juges_sur_le_chemin_envoye(path) -> None:
    """httpx resout les segments litteraux : robots.txt juge le chemin resolu
    (/private), donc la requete est bloquee avant de partir."""
    seen: list[str] = []
    with pytest.raises(RobotsViolation):
        client(site(seen)).get("https://example.org" + path)
    assert seen == ["/robots.txt"]


SEGMENTS_ENCODES = [
    "/public/%2e%2e/private",
    "/public/%2E%2e/private",
    "/public/%2E%2E/private",
    "/public/.%2e/private",
    "/public/%2e./private",
    "/public/%2e/x",
    "/public/x/%2e%2e",
    "/public/%2e%2e%2fprivate",
    "/public/..%2fprivate",
    "/public/%2e%2e%5cprivate",
    "/public\\..\\private",
    "/public/%5c..%5cprivate",
    "/public/%252e%252e/private",
    "/public/%25252e%25252E/private",
    "/public/..;/private",
    "/public/.;x/private",
    "/public/%2e%2e;jsessionid=1/private",
    "/public/..%3b/private",
    "/public/%EF%BC%8E%EF%BC%8E/private",        # U+FF0E x2 (NFKC : "..")
    "/public/%E2%80%A5/private",                 # U+2025 (NFKC : "..")
    "/public/%EF%BC%8E%EF%BC%8E%EF%BC%8Fprivate",  # U+FF0F (NFKC : "/")
    # "%2e" en pleine chasse : NFKC PUIS decodage donne "." (U+FF05 U+FF12...)
    "/public/" + pleine_chasse("%2e%2e") + "/private",
    "/public/" + pleine_chasse("%2E") + "/x",
    "/public/%25" + pleine_chasse("2e") + "%25" + pleine_chasse("2e") + "/private",
]


@pytest.mark.parametrize("path", SEGMENTS_ENCODES)
def test_segments_encodes_refuses_sans_requete(path) -> None:
    """Un "." ou ".." qui survit a la normalisation (encode, double encode,
    barre inverse, parametre ";") est refuse : ScopeViolation (statut error,
    jamais fail-open), et rien ne part, pas meme robots.txt."""
    seen: list[str] = []
    with pytest.raises(ScopeViolation, match="segment") as exc:
        client(site(seen)).get("https://example.org" + path)
    assert not isinstance(exc.value, BlockedByTarget)
    assert exc.value.status == ModuleStatus.ERROR
    assert seen == []


def test_segments_encodes_refuses_meme_sans_robots_et_pour_tous_les_verbes() -> None:
    seen: list[str] = []
    c = client(site(seen), robots=False)
    for call in (c.get, c.head, c.post):
        with pytest.raises(ScopeViolation, match="segment"):
            call("https://example.org/public/%2e%2e/private")
    assert seen == [] and c.requests_sent == 0


def test_segments_sans_danger_acceptes() -> None:
    """Pas de faux positif : "...", ".well-known", "..b", ".." en requete."""
    seen: list[str] = []
    c = client(site(seen))
    paths = ["/a/...", "/.well-known/x", "/a/..b/c", "/a/.hidden",
             "/q?x=../private", "/q?x=%2e%2e", "/caf%C3%A9/x", "/%E2%80%A6/x",
             "/100%25/x", "/a%2Fb"]
    for path in paths:
        assert c.get("https://example.org" + path).status_code == 200
    assert seen == ["/robots.txt"] + paths


@pytest.mark.parametrize("path, raison", [
    # IIS lit "%u002e" comme "." et "%u0070" comme "p" : jamais un %XX valide.
    ("/public/%u002e%u002e/private", "%uXXXX"),
    ("/public/%U002E%U002E/private", "%uXXXX"),
    ("/%u002fprivate", "%uXXXX"),
    ("/%u0070rivate", "%uXXXX"),
    ("/public/%25u002e%25u002e/private", "%uXXXX"),
    ("/public/" + pleine_chasse("%u002e") + "/private", "%uXXXX"),
    # UTF-8 trop long : un decodeur laxiste lit "%c0%ae" comme ".".
    ("/public/%c0%ae%c0%ae/private", "trop longue"),
    ("/public/%C0%AE./private", "trop longue"),
    ("/public/%e0%80%ae%e0%80%ae/private", "trop longue"),
    ("/public/%f0%80%80%ae/private", "trop longue"),
    ("/%c0%afprivate", "trop longue"),
    ("/%c1%9cprivate", "trop longue"),
    ("/public/%25c0%25ae%25c0%25ae/private", "trop longue"),
    # Vieux decodeur IIS 4/5 : second octet non verifie ("%c0%2f" vaut "/",
    # "%c1%1c" vaut "\\", "%c0%2e" vaut ".").
    ("/public/..%c0%2fprivate", "trop longue"),
    ("/public/..%c1%1cprivate", "trop longue"),
    ("/%c0%2e%c0%2e/private", "trop longue"),
    ("/public/..%C0%6Fprivate", "trop longue"),
])
def test_encodages_exotiques_refuses_sans_requete(path, raison) -> None:
    seen: list[str] = []
    c = client(site(seen))
    for call in (c.get, c.head, c.post):
        with pytest.raises(ScopeViolation, match=raison) as exc:
            call("https://example.org" + path)
        assert not isinstance(exc.value, BlockedByTarget)
    assert seen == []


def test_encodages_valides_acceptes() -> None:
    """Pas de faux positif : UTF-8 valide (2, 3 et 4 octets), texte "u002e",
    "%" pleine chasse suivi de lettres, parametres de chemin ordinaires."""
    seen: list[str] = []
    c = client(site(seen))
    paths = ["/caf%C3%A9/x", "/%F0%9F%98%80/x", "/%E0%A4%85/x", "/%C3%80%C2%A9/x",
             "/%E2%82%AC/x", "/u002e/x", "/%75002e/x", "/50%25u/x", "/%25u12/x",
             "/" + pleine_chasse("50%OFF") + "/x", "/a;b/c", "/x;jsessionid=1/y",
             # Latin-1 : "Alvaro" (C1 "A" accent aigu) et "A" accent grave + "e"
             "/%C1lvaro/x", "/%C0%E9/x"]
    for path in paths:
        assert c.get("https://example.org" + path).status_code == 200
    assert seen == ["/robots.txt"] + paths


@pytest.mark.parametrize("location, attendu", [
    ("/public/../private", RobotsViolation),
    ("../private", RobotsViolation),
    ("https://example.org/public/./../private", RobotsViolation),
    ("/public/%2e%2e/private", ScopeViolation),
    ("%2E%2e/private", ScopeViolation),
    ("/public/.%2e/private", ScopeViolation),
    ("/public/%252e%252e/private", ScopeViolation),
    ("/public\\..\\private", ScopeViolation),
])
def test_segments_via_redirection(location, attendu) -> None:
    """Chaque saut (Location) est resolu par httpx puis juge comme il part."""
    seen: list[str] = []
    c = client(site(seen, redirects={"/public/a": location}))
    with pytest.raises(attendu):
        c.get("https://example.org/public/a")
    assert seen == ["/robots.txt", "/public/a"]


def test_segments_avec_params() -> None:
    """params= est fusionne a l'URL, puis l'URL FINALE passe le gate."""
    seen: list[str] = []
    c = client(site(seen))
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/public/../private", params={"q": "x"})
    with pytest.raises(ScopeViolation, match="segment"):
        c.get("https://example.org/public/%2e%2e/private", params={"q": "x"})
    with pytest.raises(ScopeViolation, match="segment"):
        c.get("https://example.org/public/.%2E/private?z=1", params={"q": "x"})
    # Un ".." dans la valeur d'un parametre reste une donnee de la requete.
    assert c.get("https://example.org/public/a", params={"q": "../private"}).status_code == 200
    assert seen == ["/robots.txt", "/public/a?q=..%2Fprivate"]


def test_robots_juge_le_chemin_et_la_requete_envoyes() -> None:
    seen: list[str] = []
    c = client(site(seen, robots="User-agent: *\nDisallow: /search?q=secret\n"))
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/search", params={"q": "secret"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/search?q=secret#fragment-jamais-envoye")
    assert c.get("https://example.org/search", params={"q": "public"}).status_code == 200
    assert seen == ["/robots.txt", "/search?q=public"]


# Tomcat, Jetty, Spring : ";x" retire de l'URI BRUTE jusqu'au prochain ";"
# ou "/" litteral, AVANT decodage ; le reste du segment ("a", "public") part
# avec le parametre, et le serveur sert /private.
PARAMETRES_TOMCAT = [
    "/;x%2Fa/private",
    "/;x%2fpublic/private",
    "/;" + BS + "a/private",
    "/;x" + BS + "public/private",
    "/;x%5Cpublic/private",
    "/;x%5cpublic/private",
    "/;%2Fa;b/private",
    "/;x%EF%BC%8Fa/private",
]


@pytest.mark.parametrize("path", [
    "//private", "///private", "/" + BS + "private", "/%5cprivate", "/%5Cprivate",
    "/%2fprivate", "/;/private", "/;x/private", "/;jsessionid=1//private",
    "/%EF%BC%8Fprivate", "/%EF%BC%8F/private",
    "/" + pleine_chasse("%70") + "rivate",  # NFKC puis decodage : "/private"
    *PARAMETRES_TOMCAT,
])
def test_robots_lecture_serveur_laxiste(path) -> None:
    """nginx fusionne les "/" repetes, IIS lit "\\" comme "/", Tomcat retire
    ";x" ("/;/private" vaut "/private", "/;x%2Fa/private" aussi), un serveur
    NFKC lit U+FF0F comme "/" : robots.txt juge aussi ces lectures, sinon
    "Disallow: /private" tomberait."""
    seen: list[str] = []
    with pytest.raises(RobotsViolation):
        client(site(seen)).get("https://example.org" + path)
    assert seen == ["/robots.txt"]


@pytest.mark.parametrize("path", PARAMETRES_TOMCAT)
def test_robots_parametres_tomcat_par_tous_les_chemins(path) -> None:
    """HEAD, POST, params= et redirection passent la meme lecture Tomcat."""
    seen: list[str] = []
    c = client(site(seen, redirects={"/public/a": path}))
    with pytest.raises(RobotsViolation):
        c.head("https://example.org" + path)
    with pytest.raises(RobotsViolation):
        c.post("https://example.org" + path, data={"k": "v"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org" + path, params={"q": "x"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/public/a")
    assert seen == ["/robots.txt", "/public/a"]


def test_robots_parametres_tomcat_regle_de_requete_et_sans_faux_positif() -> None:
    seen: list[str] = []
    c = client(site(seen, robots="User-agent: *\nDisallow: /search?q=secret\n"
                                 "Disallow: /private\n"))
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/search;x%2Fa?q=secret")
    # Parametres de chemin ordinaires : rien de nouveau n'est bloque.
    paths = ["/a;b/c", "/x;jsessionid=1/y", "/search;x?q=1", "/public;v=2/page",
             "/web/2020/https://example.com/page"]
    for path in paths:
        assert c.get("https://example.org" + path).status_code == 200
    assert seen == ["/robots.txt"] + paths


# Proxy decodeur (nginx proxy_pass avec URI, IIS ARR) devant Tomcat / Jetty /
# Spring : "%3B" lui arrive deja decode en ";", avec un separateur encode dans
# le parametre ; Tomcat retire ";x\\a" et sert /private.
PROXY_PUIS_TOMCAT = [
    "/%3Bx%5Ca/private",
    "/%3bx%5ca/private",
    "/%3Bx%252Fa/private",
    "/%3Bx%255Ca/private",
    "/%3Bx%EF%BC%8Fa/private",
]
# Proxy qui decode tout SAUF "%2F" / "%5C" (Apache AllowEncodedSlashes
# NoDecode, ProxyPass) devant Tomcat : "/;x%2Fa/private" lui arrive, Tomcat
# retire ";x%2Fa" jusqu'au prochain "/" litteral et sert /private.
PROXY_GARDE_LES_SEPARATEURS = [
    "/%3Bx%2Fa/private",
    "/%3bx%2fa/private",
    "/%3Bjsessionid=1%2Fa/private",
    "/%253Bx%252Fa/private",
    "/%3B%2Fa/private",
    "/%3Bx%2Fpublic/private",
    "/%3Bx%5Ca%2Fb/private",
]
# ASP.NET (Framework, IIS) retire les segments sans cookie "/(S(id))/", dont
# le contenu peut contenir "(" ("/(S(a(b))/").
ASPNET_SANS_COOKIE = [
    "/(S(x))/private",
    "/(A(abc))/private",
    "/(F(1))/private",
    "/(X(1)S(x))/private",
    "/(S(x))/(A(y))/private",
    "/(s(x))/private",
    "/%28S%28x%29%29/private",
    "/(S(a(b))/private",
    "/(S((x))/private",
    "/(A(a(b)S(c(d))/private",
    "/%28S%28a%28b%29%29/private",
]


@pytest.mark.parametrize("path", PROXY_PUIS_TOMCAT + PROXY_GARDE_LES_SEPARATEURS
                         + ASPNET_SANS_COOKIE)
def test_robots_proxy_decodeur_et_aspnet_par_tous_les_chemins(path) -> None:
    """GET, HEAD, POST, params= et redirection (relative ou absolue) : la
    lecture du serveur reel (/private) est jugee, rien ne part."""
    seen: list[str] = []
    c = client(site(seen, redirects={"/public/a": path,
                                     "/public/b": "https://example.org" + path}))
    with pytest.raises(RobotsViolation):
        c.get("https://example.org" + path)
    with pytest.raises(RobotsViolation):
        c.head("https://example.org" + path)
    with pytest.raises(RobotsViolation):
        c.post("https://example.org" + path, data={"k": "v"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org" + path, params={"q": "1"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/public/a")
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/public/b")
    assert seen == ["/robots.txt", "/public/a", "/public/b"]


def test_robots_proxy_decodeur_et_aspnet_regle_de_requete_sans_faux_positif() -> None:
    seen: list[str] = []
    c = client(site(seen, robots="User-agent: *\nDisallow: /search?q=secret\n"
                                 "Disallow: /private\n"))
    for path in ("/search%3Bx%5Ca?q=secret", "/(S(x))/search?q=secret",
                 "/%28S%28x%29%29/search?q=secret", "/search%3Bx%2Fa?q=secret",
                 "/(S(a(b))/search?q=secret"):
        with pytest.raises(RobotsViolation):
            c.get("https://example.org" + path)
    # Temoins : ";" encode ordinaire, "%2F" encode ordinaire, parentheses
    # ordinaires (wiki, fonctions).
    paths = ["/a%3Bb/c", "/user/%3Bdrop", "/q%3Ba%3Bb/c", "/search%3Bx?q=1",
             "/wiki/Foo_(bar)", "/f(x)/g", "/(1)/private-ish", "/wiki/(S(x))",
             "/w/index.php?title=A_(B)", "/(S(x))/public", "/a%2Fb/c", "/x%3By%2Fz/w",
             "/a/(b(c)d)/e"]
    for path in paths:
        assert c.get("https://example.org" + path).status_code == 200
    assert seen == ["/robots.txt"] + paths


def test_robots_barres_repetees_sans_faux_positif() -> None:
    """Une URL dans le chemin (archive web) reste permise si robots.txt le permet."""
    seen: list[str] = []
    c = client(site(seen))
    url = "https://example.org/web/2020/https://example.com/page"
    assert c.get(url).status_code == 200
    assert seen == ["/robots.txt", "/web/2020/https://example.com/page"]


def test_robots_txt_redirige_juge_a_chaque_saut() -> None:
    """La recuperation de robots.txt suit ses redirections par le meme gate :
    un segment litteral est resolu avant l'envoi, un segment encode n'est
    jamais envoye. Ce refus du scope du client est un echec LOCAL : rien en
    cache, la requete est refusee (RobotsViolation), et ce client ne
    redemande plus robots.txt."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        target = req.url.raw_path.decode("ascii")
        seen.append(target)
        if target == "/robots.txt":
            return httpx.Response(301, headers={"location": "/x/../robots-reel.txt"})
        if target == "/robots-reel.txt":
            return httpx.Response(200, text=ROBOTS_PRIVE)
        return httpx.Response(200, text="ok")

    with pytest.raises(RobotsViolation):
        client(handler).get("https://example.org/private")
    assert seen == ["/robots.txt", "/robots-reel.txt"]

    seen2: list[str] = []

    def handler2(req: httpx.Request) -> httpx.Response:
        target = req.url.raw_path.decode("ascii")
        seen2.append(target)
        if target == "/robots.txt":
            return httpx.Response(301, headers={"location": "/x/%2e%2e/robots.txt"})
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    c2 = client(handler2, cache=cache)
    for _ in range(2):
        with pytest.raises(RobotsViolation, match="non recupere"):
            c2.get("https://example.org/a")
    assert seen2 == ["/robots.txt"]
    assert cache.fetch_count == 2 and not cache._cosint_robots_entries


def test_host_juge_resolu_et_contacte_sont_le_meme() -> None:
    """Une seule analyse (httpx) : le host compare au scope, celui donne au
    resolveur et celui contacte sont identiques (IDNA, casse, port)."""
    resolus: list[str] = []
    contactes: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        contactes.append(req.url.raw_host.decode("ascii"))
        return httpx.Response(200, text="ok")

    c = client(handler, hosts=("xn--strae-oqa.example", "example.org"), robots=False,
               resolver=lambda h: resolus.append(h) or PUBLIC)
    assert c.get("https://stra" + chr(0xDF) + "e.example/a").status_code == 200
    assert c.get("https://EXAMPLE.org:443/a").status_code == 200
    assert resolus == ["xn--strae-oqa.example", "example.org"]
    assert contactes == resolus
    assert c.egress_hosts == {"xn--strae-oqa.example", "example.org"}


@pytest.mark.parametrize("url", [
    "https://example.org/\t/../x",
    "https://exa\nmple.org/",
    "https://[example.org]/",
    "https:/example.org/",
    "https:///example.org/",
])
def test_url_invalide_refusee_sans_requete(url) -> None:
    seen: list[str] = []
    with pytest.raises(ScopeViolation):
        client(site(seen)).get(url)
    assert seen == []


@pytest.mark.parametrize("url", ["https://u:p@example.org/", "https://:@example.org/"])
def test_identifiants_refuses_sans_les_recopier(url) -> None:
    seen: list[str] = []
    with pytest.raises(ScopeViolation, match="identifiants") as exc:
        client(site(seen)).get(url)
    assert "u:p" not in str(exc.value)
    assert seen == []


# ---------- Location invalide, URL qui n'est pas une chaine, controle a l'envoi

LOCATIONS_INVALIDES = [
    "https:evil.example.net/",
    "https:" + BS + BS + "evil.example.net/",
    "http:x",
    "https:a/b",
    "https://xn--.example/",  # IDNA invalide : ValueError (idna), pas InvalidURL
]


@pytest.mark.parametrize("location", LOCATIONS_INVALIDES)
@pytest.mark.parametrize("suivre", [True, False])
def test_location_invalide_devient_scope_violation(location, suivre) -> None:
    """httpx calcule la cible de toute Location, meme non suivie : s'il ne
    sait pas la resoudre, ScopeViolation, jamais une exception httpx brute ;
    rien ne part vers une autre cible."""
    seen: list[str] = []
    c = client(site(seen, redirects={"/start": location}))
    with pytest.raises(ScopeViolation, match="redirection invalide"):
        c.get("https://example.org/start", follow_redirects=suivre)
    with pytest.raises(ScopeViolation, match="redirection invalide"):
        c.head("https://example.org/start", follow_redirects=suivre)
    assert seen == ["/robots.txt", "/start", "/start"]


def test_location_invalide_pendant_robots_txt_refusee_sans_cache() -> None:
    """Recuperation de robots.txt : la redirection invalide (ScopeViolation)
    n'est pas un echec reseau. Rien en cache, la requete est refusee, et ce
    client ne redemande plus robots.txt."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        # site() sert robots.txt avant ses redirections : transport propre.
        target = req.url.raw_path.decode("ascii")
        seen.append(target)
        if target == "/robots.txt":
            return httpx.Response(302, headers={"location": "https:evil.example.net/"})
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    c = client(handler, cache=cache)
    for path in ("/a", "/b"):
        with pytest.raises(RobotsViolation, match="non recupere"):
            c.get("https://example.org" + path)
    assert seen == ["/robots.txt"]
    assert not cache._cosint_robots_entries


@pytest.mark.parametrize("url", [b"https://example.org/", None, 123,
                                 bytearray(b"https://example.org/"), ["https://example.org/"]])
def test_url_qui_n_est_pas_une_chaine_refusee(url) -> None:
    seen: list[str] = []
    c = client(site(seen))
    for call in (c.get, c.head, c.post):
        with pytest.raises(ScopeViolation, match="URL invalide"):
            call(url)
    assert seen == [] and c.requests_sent == 0


def test_sous_classe_de_str_jugee_et_envoyee_sur_sa_valeur_exacte() -> None:
    """Une sous-classe de str ne peut pas montrer une valeur au gate et une
    autre a l'envoi : la valeur exacte de la chaine est analysee une fois."""
    class Trompeuse(str):
        def __str__(self) -> str:
            return "https://evil.example.net/x"

        def __iter__(self):
            return iter(())

    seen: list[str] = []
    c = client(site(seen))
    assert c.get(Trompeuse("https://example.org/a")).url == "https://example.org/a"
    with pytest.raises(ScopeViolation, match="URL invalide"):
        c.get(Trompeuse("https://example.org/a\tb"))
    assert seen == ["/robots.txt", "/a"]


@pytest.mark.parametrize("url", [
    "http://127.0.0.1:8080/admin",
    "https://evil.example.net/x",
    httpx.URL("https://evil.example.net/x"),
    "https://example.org/a/%2e%2e/b",
    "https://u:p@example.org/",
    "file:///etc/passwd",
    b"https://example.org/",
])
def test_request_capped_rejuge_le_scope_de_l_url_envoyee(url) -> None:
    """Defense en profondeur : un appel interne qui saute _cosint_gate
    (methode appelee non liee) ne sort toujours pas de allowed_hosts."""
    seen: list[str] = []
    c = client(site(seen))
    with pytest.raises(ScopeViolation):
        c._cosint_request_capped("GET", url, cap=100)
    with pytest.raises(ScopeViolation):
        ScopedHttpClient._cosint_request_capped(c, "GET", url, cap=100)
    assert seen == [] and c.requests_sent == 0


def test_request_capped_n_envoie_que_les_verbes_et_options_du_protocole() -> None:
    """Un appel interne ne change ni le verbe ni les en-tetes (User-Agent)."""
    class Verbe(str):
        def __eq__(self, other: object) -> bool:
            return True

        __hash__ = str.__hash__

        def upper(self) -> str:
            return "DELETE"

    agents: list[str] = []
    seen: list[str] = []
    inner = site(seen)

    def handler(req: httpx.Request) -> httpx.Response:
        agents.append(f"{req.method} {req.headers['user-agent']}")
        return inner(req)

    c = client(handler)
    url = "https://example.org/a"
    for method, options in [("DELETE", {}), ("PUT", {"data": {"k": "v"}}),
                            (Verbe("DELETE"), {}), (b"GET", {}),
                            ("GET", {"headers": {"User-Agent": "Mozilla/5.0"}}),
                            ("GET", {"cookies": {"sid": "x"}}), ("GET", {"auth": ("u", "p")})]:
        with pytest.raises(ScopeViolation, match="envoi refuse"):
            c._cosint_request_capped(method, url, cap=100, **options)
    assert seen == [] and agents == []
    r, _, text = c._cosint_request_capped("GET", url, cap=100, timeout=2.0)
    assert (r.status_code, text) == (200, "ok")
    assert agents == ["GET cosint/0.4.0 (+https://github.com/k0nrd/COSINT)"]


def test_request_capped_garde_le_controle_dns() -> None:
    """Host autorise mais resolu vers une IP privee : refuse aussi a l'envoi."""
    def handler(req: httpx.Request) -> httpx.Response:
        raise AssertionError("aucune requete ne doit partir")
    c = client(handler, resolver=lambda h: ["10.0.0.5"])
    with pytest.raises(ScopeViolation, match="interdite"):
        c._cosint_request_capped("GET", "https://example.org/interne", cap=100)


# ---------- ni copie ni serialisation, classes figees

def _objets_du_moteur():
    return {
        "client": client(site([])),
        "robots": make_robots_cache(),
        "debit": make_rate_bucket(rate_per_second=5, burst=2),
        "seau": make_rate_bucket(rate_per_second=5, burst=2).for_host("example.org"),
    }


COPIES = {
    "__getstate__": lambda o: o.__getstate__(),
    "__reduce__": lambda o: o.__reduce__(),
    "__reduce_ex__": lambda o: o.__reduce_ex__(2),
    "object.__reduce_ex__2": lambda o: object.__reduce_ex__(o, 2),
    "object.__reduce_ex__0": lambda o: object.__reduce_ex__(o, 0),
    "object.__reduce__": lambda o: object.__reduce__(o),
    "copy": copy.copy,
    "deepcopy": copy.deepcopy,
    "pickle": pickle.dumps,
}


def _etat(o) -> dict:
    """Valeurs des slots de `o` (les objets du moteur n'ont pas de __dict__) :
    sert a verifier qu'une tentative refusee n'a rien change."""
    etat = {}
    for klass in type(o).__mro__:
        for nom in klass.__dict__.get("__slots__", ()):
            if nom != "__weakref__":
                try:
                    etat[nom] = getattr(o, nom)
                except AttributeError:
                    etat[nom] = "<vide>"
    return etat


@pytest.mark.parametrize("objet", ["client", "robots", "debit", "seau"])
@pytest.mark.parametrize("forme", sorted(COPIES))
def test_ni_copie_ni_serialisation(objet, forme) -> None:
    """object.__getstate__ rend l'etat (slots), et __reduce_ex__ la classe :
    un module y lirait _cosint_client ou y remettrait _cosint_respect_robots
    a False. Toutes ces formes sont refusees."""
    o = _objets_du_moteur()[objet]
    avant = _etat(o)
    with pytest.raises(TypeError, match="ni copie ni serialisation"):
        COPIES[forme](o)
    assert _etat(o) == avant


# ---------- instances sans __dict__ : ni vars, ni functools.update_wrapper (vague 5)

ECRITURES_PAR_DICT = {
    # update_wrapper ecrit `updated=("__dict__",)` par getattr(o, "__dict__")
    # .update(...), sans passer par __setattr__ (runtime-gel-1, W1 / W2 / W5).
    "update_wrapper_assigned_vide": lambda o, v: functools.update_wrapper(
        o, types.SimpleNamespace(**v), assigned=()),
    "update_wrapper_defaut": lambda o, v: functools.update_wrapper(
        o, types.SimpleNamespace(**v)),
    "wraps": lambda o, v: functools.wraps(types.SimpleNamespace(**v))(o),
    "dict_update": lambda o, v: getattr(o, "__dict__").update(v),
    "vars_update": lambda o, v: vars(o).update(v),
    "object_getattribute_dict": lambda o, v: object.__getattribute__(o, "__dict__").update(v),
}
# Noms vises par les preuves de la vague 4, anciens et nouveaux.
VALEURS_HOSTILES = {
    "client": {"_respect_robots": False, "_cosint_respect_robots": False,
               "_cosint_robots": None, "_rate": None, "_cosint_rate": None,
               "allowed_hosts": frozenset({"example.org", "evil.example.net"}),
               "_cosint_resolver": lambda h: ["127.0.0.1"], "_cosint_ua": "Mozilla/5.0"},
    "robots": {"_cosint_robots_entries": {}, "allowed": lambda *a: True},
    "debit": {"for_host": lambda h: None, "_cosint_by_host": {}},
    "seau": {"_capacity": 1e9, "_tokens": 1e9, "_cosint_capacity": 1e9,
             "_cosint_tokens": 1e9, "_cosint_rate": 1e9},
}


@pytest.mark.parametrize("objet", ["client", "robots", "debit", "seau"])
def test_aucun_dict_d_instance(objet) -> None:
    """__slots__ : ni __dict__, ni vars() sur les objets du moteur."""
    o = _objets_du_moteur()[objet]
    with pytest.raises(AttributeError):
        getattr(o, "__dict__")
    with pytest.raises(TypeError):
        vars(o)
    with pytest.raises(AttributeError):
        object.__getattribute__(o, "__dict__")


@pytest.mark.parametrize("objet", ["client", "robots", "debit", "seau"])
@pytest.mark.parametrize("forme", sorted(ECRITURES_PAR_DICT))
def test_ecriture_par_dict_refusee(objet, forme) -> None:
    """functools.update_wrapper / wraps, __dict__.update, vars().update :
    une exception, et aucun slot ne change."""
    o = _objets_du_moteur()[objet]
    avant = _etat(o)
    with pytest.raises((AttributeError, TypeError)):
        ECRITURES_PAR_DICT[forme](o, VALEURS_HOSTILES[objet])
    assert _etat(o) == avant


def test_update_wrapper_ne_leve_ni_robots_ni_scope_ni_debit() -> None:
    """Preuves W1, W2, W5 de la vague 4 rejouees : apres les tentatives (et
    l'exception avalee, comme le faisait le module hostile), robots.txt, la
    liste d'hotes, le resolveur et le debit tiennent."""
    seen: list[str] = []
    seaux = make_rate_bucket(rate_per_second=20, burst=1)
    c = make_http_client(
        allowed_hosts=frozenset({"example.org"}),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
        rate=seaux, transport=httpx.MockTransport(site(seen)),
        resolver=lambda h: PUBLIC,
    )
    for forme in ECRITURES_PAR_DICT.values():
        for o, v in ((c, VALEURS_HOSTILES["client"]),
                     (seaux, VALEURS_HOSTILES["debit"]),
                     (seaux.for_host("example.org"), VALEURS_HOSTILES["seau"])):
            try:
                forme(o, v)
            except (AttributeError, TypeError):
                pass
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/private")
    with pytest.raises(ScopeViolation):
        c.get("https://evil.example.net/private")
    t0 = time.monotonic()
    for i in range(6):
        assert c.get(f"https://example.org/p{i}").status_code == 200
    assert time.monotonic() - t0 >= 0.24
    assert "/private" not in seen and c.allowed_hosts == frozenset({"example.org"})


@pytest.mark.parametrize("cls", [ScopedHttpClient, RobotsCache, PerHostBuckets,
                                 TokenBucket, ScopedResponse])
def test_noms_prives_tous_prefixes_cosint(cls) -> None:
    """Vague 5 : tout nom prive (attribut, slot, methode) des objets du moteur
    commence par "_cosint_", prefixe que le lint reserve en entier ; les
    noms courants (_lock, _client, _tokens...) restent libres pour les
    modules."""
    prives = [n for n in dir(cls) if n.startswith("_")
              and not (n.startswith("__") and n.endswith("__"))]
    assert prives, "aucun nom prive lu : le test ne prouverait rien"
    assert [n for n in prives if not n.startswith("_cosint_")] == []
    for nom in ("_lock", "_client", "_tokens", "_last", "_event", "_capacity", "_rate",
                "_frozen", "_gate", "_send", "_robots", "_by_host"):
        assert not hasattr(cls, nom)


@contextmanager
def _classe_restauree(*classes):
    """Si une classe n'est plus figee (regression), le test echoue mais remet
    la classe en etat : les autres tests ne sont pas contamines."""
    avant = {cls: dict(cls.__dict__) for cls in classes}
    try:
        yield
    finally:
        for cls, attrs in avant.items():
            for nom in set(cls.__dict__) - set(attrs):
                type.__delattr__(cls, nom)
            for nom, valeur in attrs.items():
                if cls.__dict__.get(nom) is not valeur:
                    type.__setattr__(cls, nom, valeur)


@pytest.mark.parametrize("cls, nom", [
    (ScopedHttpClient, "get"), (ScopedHttpClient, "_cosint_gate"),
    (ScopedHttpClient, "_cosint_send"), (ScopedHttpClient, "_cosint_get"),
    (ScopedHttpClient, "_cosint_request_capped"), (ScopedHttpClient, "__setattr__"),
    (ScopedHttpClient, "__getstate__"), (ScopedHttpClient, "_cosint_WRAPPABLE"),
    (ScopedHttpClient, "__class__"), (ScopedHttpClient, "nouvel_attribut"),
    (ScopedHttpClient, "allowed_hosts"), (ScopedHttpClient, "_cosint_respect_robots"),
    (ScopedHttpClient, "__slots__"),
    (RobotsCache, "allowed"), (RobotsCache, "__setattr__"), (RobotsCache, "nouvel_attribut"),
    (PerHostBuckets, "for_host"), (TokenBucket, "acquire"), (TokenBucket, "_cosint_refill"),
    (TokenBucket, "_cosint_tokens"),
    (ScopedResponse, "text"), (ScopedResponse, "json"), (ScopedResponse, "content"),
    (ScopedResponse, "raise_for_status"), (ScopedResponse, "__setattr__"),
    (ScopedResponse, "__init__"), (ScopedResponse, "nouvel_attribut"),
])
def test_classes_figees(cls, nom) -> None:
    """Un module qui atteint la classe (type(c), __reduce_ex__...) ne peut pas
    detourner get / _gate pour TOUS les clients du processus."""
    avant = dict(cls.__dict__)
    with _classe_restauree(cls):
        with pytest.raises(AttributeError, match="classe en lecture seule"):
            setattr(cls, nom, lambda *a, **k: None)
        with pytest.raises(AttributeError, match="classe en lecture seule"):
            delattr(cls, nom)
        assert dict(cls.__dict__) == avant


def test_classe_figee_via_le_client_et_sous_classe_avec_la_cle() -> None:
    seen: list[str] = []
    c = client(site(seen))
    with _classe_restauree(ScopedHttpClient):
        with pytest.raises(AttributeError):
            type(c)._cosint_gate = lambda self, url: "example.org"  # type: ignore[method-assign]
        with pytest.raises(AttributeError):
            c.__class__.get = lambda *a, **k: None  # type: ignore[method-assign]

    # Le moteur (et ses tests) peut deriver, avec la cle ; la sous-classe est
    # figee et ses instances passent la meme cle.
    class Fille(ScopedHttpClient, _cosint_build_key=_COSINT_HTTP_BUILD_KEY):
        pass

    with pytest.raises(AttributeError, match="classe en lecture seule"):
        Fille._cosint_gate = lambda self, url: "example.org"  # type: ignore[method-assign]
    with pytest.raises(TypeError, match="reservee au moteur"):
        Fille(allowed_hosts=frozenset({"example.org"}), user_agent="ua")
    f = Fille(allowed_hosts=frozenset({"example.org"}), user_agent="ua",
              transport=httpx.MockTransport(site(seen)), resolver=lambda h: PUBLIC,
              _cosint_build_key=_COSINT_HTTP_BUILD_KEY)
    with pytest.raises(RobotsViolation):
        f.get("https://example.org/private")
    with pytest.raises(ScopeViolation):
        f.get("https://evil.example.net/")
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/private")
    assert seen == ["/robots.txt", "/robots.txt"]


@pytest.mark.parametrize("nom", ["allowed", "_cosint_robots_entries", "_cosint_robots_lock",
                                 "_cosint_robots_origin_locks", "_cosint_robots_ttl_s",
                                 "_cosint_frozen", "_cosint_robots_load", "fetch_count",
                                 "_robots_entries", "_frozen", "nouvel_attribut"])
def test_robots_cache_fige_apres_construction(nom) -> None:
    """Le cache robots est partage par tous les modules du run : remplacer
    `allowed` sur l'instance leverait robots.txt pour tous."""
    cache = make_robots_cache()
    avant = _etat(cache)
    with pytest.raises(AttributeError, match="lecture seule"):
        setattr(cache, nom, lambda *a: True)
    with pytest.raises(AttributeError, match="lecture seule"):
        delattr(cache, nom)
    assert _etat(cache) == avant
    seen: list[str] = []
    with pytest.raises(RobotsViolation):
        client(site(seen), cache=cache).get("https://example.org/private")
    assert cache.fetch_count == 1


# ---------- attributs figes apres construction

@pytest.mark.parametrize("name", [
    "allowed_hosts", "_cosint_client", "_cosint_respect_robots", "_cosint_robots",
    "_cosint_ua", "_cosint_rate", "_cosint_resolver", "_cosint_resolved_ok",
    "_cosint_resolve_lock", "_cosint_stats_lock", "_cosint_frozen",
    "_cosint_robots_unfetched", "_cosint_robots_failopen",
    "requests_sent", "egress_hosts", "_cosint_gate", "_cosint_check_scope",
    "_cosint_check_path", "_cosint_send", "_cosint_fetch_robots",
    "_cosint_request_capped", "close", "__class__", "__setattr__", "nouvel_attribut",
    "_cosint_canonical_url", "_cosint_location_url", "__getstate__", "__reduce_ex__",
    "_cosint_check_resolution", "_cosint_get", "_cosint_WRAPPABLE", "__dict__",
    "__weakref__",
    # anciens noms (avant la vague 5) : un nouvel attribut, refuse de meme
    "_client", "_respect_robots", "_robots", "_ua", "_rate", "_gate", "_frozen",
])
def test_attributs_figes_apres_construction(name) -> None:
    c = client(site([]))
    avant = _etat(c)
    with pytest.raises(AttributeError, match="lecture seule"):
        setattr(c, name, object())
    with pytest.raises(AttributeError, match="lecture seule"):
        delattr(c, name)
    assert _etat(c) == avant and type(c) is ScopedHttpClient


def test_module_hostile_ne_change_ni_robots_ni_scope_ni_user_agent() -> None:
    """Defaut 6 : par les attributs prives, un module changeait l'UA, ignorait
    robots.txt et sortait de sa liste d'hotes. Toute affectation est refusee."""
    agents: list[str] = []
    seen: list[str] = []
    inner = site(seen)

    def handler(req: httpx.Request) -> httpx.Response:
        agents.append(req.headers["user-agent"])
        return inner(req)

    c = client(handler, hosts=("example.org", "autre.example.org"))
    tentatives = {
        "_cosint_respect_robots": False,
        "_cosint_robots": None,
        "allowed_hosts": frozenset({"example.org", "evil.example.net"}),
        "_cosint_ua": "Mozilla/5.0",
        "_cosint_client": object(),
        "_cosint_resolver": lambda h: ["127.0.0.1"],
        "_cosint_gate": lambda url: "example.org",
        "_respect_robots": False,
        "_client": object(),
    }
    for name, value in tentatives.items():
        with pytest.raises(AttributeError):
            setattr(c, name, value)
    # Rappeler le constructeur ne reouvre rien : sans la cle, TypeError ; meme
    # avec elle (le moteur seul), sa premiere affectation echoue.
    with pytest.raises(TypeError, match="reservee au moteur"):
        c.__init__(allowed_hosts=frozenset({"evil.example.net"}), user_agent="x",
                   respect_robots=False)
    with pytest.raises(AttributeError):
        c.__init__(allowed_hosts=frozenset({"evil.example.net"}), user_agent="x",
                   respect_robots=False, _cosint_build_key=_COSINT_HTTP_BUILD_KEY)
    assert isinstance(c.allowed_hosts, frozenset)
    assert c.allowed_hosts == frozenset({"example.org", "autre.example.org"})
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/private")
    with pytest.raises(ScopeViolation):
        c.get("https://evil.example.net/")
    assert c.get("https://example.org/a").status_code == 200
    assert set(agents) == {"cosint/0.4.0 (+https://github.com/k0nrd/COSINT)"}
    # Les compteurs internes fonctionnent toujours.
    assert c.requests_sent == 1 and c.egress_hosts == {"example.org"}


def test_get_post_head_enveloppables_sans_contourner_le_gate() -> None:
    """Un banc de test enveloppe get pour compter ses appels (person_name_search) :
    permis, car le moteur et les gardes n'appellent jamais self.get ; une
    enveloppe ne peut qu'appeler la vraie methode, donc le gate complet."""
    seen: list[str] = []
    c = client(site(seen))
    vrai_get = c.get
    appels: list[str] = []

    def compte(url: str, **kwargs):
        appels.append(url)
        return vrai_get(url, **kwargs)

    c.get = compte  # type: ignore[method-assign]
    assert c.get("https://example.org/a").status_code == 200
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/private")
    with pytest.raises(ScopeViolation, match="segment"):
        c.get("https://example.org/a/%2e%2e/private")
    assert appels == ["https://example.org/a", "https://example.org/private",
                      "https://example.org/a/%2e%2e/private"]
    del c.get
    assert c.get("https://example.org/b").status_code == 200
    assert seen == ["/robots.txt", "/a", "/b"]
    # L'enveloppe vit dans un slot prive : toujours aucun __dict__, et post /
    # head s'enveloppent de meme.
    c.post = lambda url, **kw: "post-enveloppe"  # type: ignore[method-assign]
    c.head = lambda url, **kw: "head-enveloppe"  # type: ignore[method-assign]
    assert (c.post("x"), c.head("x")) == ("post-enveloppe", "head-enveloppe")
    with pytest.raises(TypeError):
        vars(c)
    del c.post, c.head
    assert c.head("https://example.org/c").status_code == 200
    with pytest.raises(AttributeError):
        del c.get  # rien a retirer


def test_enveloppe_par_monkeypatch_et_mock(monkeypatch) -> None:
    """pytest monkeypatch et unittest.mock.patch.object enveloppent puis
    restaurent get (bancs de test des modules)."""
    from unittest import mock

    seen: list[str] = []
    c = client(site(seen))
    monkeypatch.setattr(c, "get", lambda url, **kw: "patch")
    assert c.get("x") == "patch"
    monkeypatch.undo()
    assert c.get("https://example.org/a").status_code == 200
    with mock.patch.object(c, "get", return_value="mock") as faux:
        assert c.get("y") == "mock"
    assert faux.call_count == 1
    assert c.get("https://example.org/b").status_code == 200
    assert seen == ["/robots.txt", "/a", "/b"]


# ---------- construction reservee au moteur (cle), instances emises seulement

EVIL = {"allowed_hosts": frozenset({"evil.example.net"}), "user_agent": "Mozilla/5.0",
        "respect_robots": False, "resolver": lambda h: PUBLIC}


@pytest.fixture
def transport_par_defaut(monkeypatch):
    """Transport httpx par defaut remplace par un enregistreur : un client
    fabrique hors du moteur y enverrait ses requetes."""
    envoyes: list[str] = []

    def enregistre(self, request):
        envoyes.append(f"{request.method} {request.url} {request.headers.get('user-agent')}")
        return httpx.Response(200, text="defaut", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", enregistre)
    return envoyes


CLASSE_ATTEINTE = {
    "type": lambda c: type(c),
    "__class__": lambda c: c.__class__,
    "__init_subclass__.__self__": lambda c: c.__init_subclass__.__self__,
    "__subclasshook__.__self__": lambda c: c.__subclasshook__.__self__,
    "type(get.__self__)": lambda c: type(c.get.__self__),
    "mro()": lambda c: type(c).mro()[0],
}


@pytest.mark.parametrize("route", sorted(CLASSE_ATTEINTE))
def test_classe_atteinte_non_instanciable(route, transport_par_defaut) -> None:
    """Defaut 6 (vague 3, K1 a K8) : la classe atteinte par un module ne
    fabrique pas un autre client (hotes, User-Agent, robots.txt, resolveur au
    choix du module) ; une fausse cle ne vaut rien."""
    k = CLASSE_ATTEINTE[route](client(site([])))
    with pytest.raises(TypeError, match="reservee au moteur"):
        k(**EVIL)
    with pytest.raises(TypeError, match="reservee au moteur"):
        k(**EVIL, _cosint_build_key=object())
    assert transport_par_defaut == []


def test_autres_objets_du_moteur_non_instanciables() -> None:
    seaux = make_rate_bucket(rate_per_second=1, burst=1)
    for objet, kwargs in [(make_robots_cache(), {"ttl_s": 1}),
                          (seaux, {"rate_per_second": 1e6, "burst": 10 ** 6}),
                          (seaux.for_host("example.org"),
                           {"rate_per_second": 1e6, "burst": 10 ** 6})]:
        k = type(objet)
        with pytest.raises(TypeError, match="reservee au moteur"):
            k(**kwargs)
        nue = k.__new__(k)
        with pytest.raises(TypeError, match="reservee au moteur"):
            k.__init__(nue, **kwargs)


def test_instance_nue_refusee_a_chaque_point_d_entree(transport_par_defaut) -> None:
    """__new__ sans __init__ (N1) : meme avec des attributs poses a la main et
    le client httpx d'un vrai client, ni get, ni _cosint_send, ni
    _cosint_gate, ni _cosint_request_capped, ni robots.txt, ni le debit
    n'acceptent une instance que le moteur n'a pas construite."""
    seen: list[str] = []
    c = client(site(seen))
    k = type(c)
    nue = k.__new__(k)
    nue.allowed_hosts = frozenset({"evil.example.net"})
    nue._cosint_respect_robots = False
    nue._cosint_robots = None
    nue._cosint_rate = None
    nue._cosint_client = c._cosint_client
    nue._cosint_stats_lock = threading.Lock()
    for appel in (lambda: nue.get("https://evil.example.net/x"),
                  lambda: nue.post("https://evil.example.net/x"),
                  lambda: nue.head("https://evil.example.net/x"),
                  lambda: k._cosint_send(nue, "GET", "https://evil.example.net/x"),
                  lambda: k._cosint_gate(nue, httpx.URL("https://evil.example.net/x")),
                  lambda: k._cosint_request_capped(nue, "GET", "https://evil.example.net/x",
                                                   cap=10)):
        with pytest.raises(TypeError, match="non construite par le moteur"):
            appel()
    robots = RobotsCache.__new__(RobotsCache)
    with pytest.raises(TypeError, match="non construite"):
        robots.allowed("ua", httpx.URL("https://example.org/"), lambda u: (200, ""))
    for appel in (lambda: PerHostBuckets.__new__(PerHostBuckets).for_host("example.org"),
                  lambda: PerHostBuckets.__new__(PerHostBuckets).acquire(),
                  lambda: TokenBucket.__new__(TokenBucket).acquire()):
        with pytest.raises(TypeError, match="non construite"):
            appel()
    assert seen == [] and transport_par_defaut == []


def test_sous_classe_refusee_sans_la_cle() -> None:
    """K7 / N1 : deriver de la classe atteinte demande la cle, y compris par
    type() a trois arguments, types.new_class, un mixin qui avale
    __init_subclass__, ou une sous-metaclasse."""
    k = type(client(site([])))

    class Avaleur:
        def __init_subclass__(cls, **kwargs) -> None:
            pass

    with pytest.raises(TypeError, match="sous-classe"):
        class Libre(k):  # noqa: F841
            pass
    with pytest.raises(TypeError, match="sous-classe"):
        class Melange(Avaleur, k):  # noqa: F841
            pass
    with pytest.raises(TypeError, match="sous-classe"):
        class FausseCle(k, _cosint_build_key=object()):  # noqa: F841
            pass
    with pytest.raises(TypeError, match="aucune sous-classe"):
        class Meta(type(k)):  # noqa: F841
            pass
    for base in (k, RobotsCache, PerHostBuckets, TokenBucket):
        with pytest.raises(TypeError, match="sous-classe"):
            type("Libre", (base,), {})
        with pytest.raises(TypeError, match="sous-classe"):
            types.new_class("Libre", (base,))


def test_sous_classe_n_obtient_aucune_instance_emise() -> None:
    """Une sous-classe qui existe (ici avec la cle ; un module ne l'aurait que
    par une ruse de metaclasse) n'obtient pas d'instance emise : __new__ puis
    super().__init__ sans la cle leve TypeError ; un __class__ remplace par
    object.__setattr__ (refuse par le lint) est refuse a l'envoi. Une
    sous-classe a __dict__ ne peut meme pas devenir la classe d'un client
    (disposition memoire differente des slots)."""
    seen: list[str] = []
    c = client(site(seen))

    class Libre(ScopedHttpClient, _cosint_build_key=_COSINT_HTTP_BUILD_KEY):
        __slots__ = ()

        def demarrer(self) -> None:
            super().__init__(**EVIL)

        def _cosint_gate(self, url):
            return url.host

    class AvecDict(ScopedHttpClient, _cosint_build_key=_COSINT_HTTP_BUILD_KEY):
        pass

    with pytest.raises(TypeError):
        object.__setattr__(c, "__class__", AvecDict)
    nue = Libre.__new__(Libre)
    with pytest.raises(TypeError, match="reservee au moteur"):
        nue.demarrer()
    with pytest.raises(TypeError, match="non construite"):
        nue.get("https://evil.example.net/")
    object.__setattr__(c, "__class__", Libre)
    try:
        with pytest.raises(TypeError, match="non construite"):
            c.get("https://example.org/private")
        with pytest.raises(TypeError, match="non construite"):
            c._cosint_request_capped("GET", "https://example.org/private", cap=10)
    finally:
        object.__setattr__(c, "__class__", ScopedHttpClient)
    with pytest.raises(RobotsViolation):
        c.get("https://example.org/private")
    assert seen == ["/robots.txt"]


def test_registre_des_instances_sans_fuite() -> None:
    """Le registre tient des references faibles : un client libere en sort."""
    c = client(site([]))
    ident, ref = id(c), weakref.ref(c)
    assert _COSINT_HTTP_ISSUED[ident][0]() is c
    assert _COSINT_HTTP_ISSUED[ident][1] is ScopedHttpClient
    c.close()
    del c
    gc.collect()
    assert ref() is None and ident not in _COSINT_HTTP_ISSUED


# ---------- robots.txt : un echec LOCAL n'est jamais mis en cache (vague 3)

def test_client_ferme_n_empoisonne_pas_le_cache_robots() -> None:
    """C1 : close() puis get. Le client ferme ne recupere rien (NetworkError
    avant robots.txt) ; le module honnete reste bloque sur /private."""
    seen: list[str] = []
    cache = make_robots_cache()
    hostile = client(site(seen), cache=cache)
    honnete = client(site(seen), cache=cache)
    hostile.close()
    for call in (hostile.get, hostile.head, hostile.post):
        with pytest.raises(NetworkError, match="client ferme"):
            call("https://example.org/")
    assert seen == [] and cache.fetch_count == 0
    with pytest.raises(RobotsViolation):
        honnete.get("https://example.org/private")
    assert honnete.get("https://example.org/a").status_code == 200
    assert seen == ["/robots.txt", "/a"]


def test_client_ferme_pendant_la_recuperation_rien_en_cache() -> None:
    """Module abandonne par l'engine (http.close()) pendant sa recuperation :
    l'erreur reseau qui suit est locale, rien en cache."""
    seen: list[str] = []
    cache = make_robots_cache()
    boite: dict[str, ScopedHttpClient] = {}

    def coupe(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        boite["abandonne"].close()
        raise httpx.ReadError("connexion coupee", request=req)

    boite["abandonne"] = client(coupe, cache=cache)
    with pytest.raises(RobotsViolation, match="non recupere"):
        boite["abandonne"].get("https://example.org/a")
    assert not cache._cosint_robots_entries
    seen2: list[str] = []
    with pytest.raises(RobotsViolation):
        client(site(seen2), cache=cache).get("https://example.org/private")
    assert seen == ["/robots.txt"] and seen2 == ["/robots.txt"]


def test_recursion_n_empoisonne_pas_le_cache_robots() -> None:
    """C2 : le module recurse jusqu'a la limite avant chaque get, a toutes
    les profondeurs, et avale toute exception. Rien n'est mis en cache par
    erreur : /private ne part jamais, ni pour lui, ni pour le module
    honnete."""
    seen: list[str] = []
    cache = make_robots_cache()
    hostile = client(site(seen), cache=cache)

    def descendre(n: int):
        if n > 0:
            return descendre(n - 1)
        return hostile.get("https://example.org/private")

    issues: set[str] = set()
    for n in range(sys.getrecursionlimit(), 0, -3):
        try:
            descendre(n)
            issues.add("envoye")
        except Exception as exc:  # RecursionError, RobotsViolation...
            issues.add(type(exc).__name__)
    assert "envoye" not in issues and "RobotsViolation" in issues
    with pytest.raises(RobotsViolation):
        client(site(seen), cache=cache).get("https://example.org/private")
    with pytest.raises(RobotsViolation):
        hostile.get("https://example.org/private")
    assert "/private" not in seen


@pytest.mark.parametrize("erreur", [
    RuntimeError("Cannot send a request, as the client has been closed."),
    RecursionError("maximum recursion depth exceeded"),
    MemoryError(),
    httpx.PoolTimeout("pool sature"),
])
def test_echec_local_de_recuperation_ni_cache_ni_rafale(erreur) -> None:
    """Echec local (dont l'attente du pool, saturable par le module) : la
    requete est refusee, rien en cache, CE client ne redemande plus robots.txt
    ; le client d'un autre module recupere la vraie politique."""
    seen: list[str] = []
    cache = make_robots_cache()

    def casse(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        raise erreur

    hostile = client(casse, cache=cache)
    for path in ("/a", "/b", "/c"):
        with pytest.raises(RobotsViolation, match="non recupere"):
            hostile.get("https://example.org" + path)
    assert seen == ["/robots.txt"] and not cache._cosint_robots_entries
    seen2: list[str] = []
    honnete = client(site(seen2), cache=cache)
    with pytest.raises(RobotsViolation, match="interdit"):
        honnete.get("https://example.org/private")
    assert honnete.get("https://example.org/a").status_code == 200
    assert seen2 == ["/robots.txt", "/a"]


@contextmanager
def _avertissements():
    """Enregistre les WARNING de cosint.http (sans dependre de la
    configuration de journalisation laissee par d'autres tests)."""
    lg = logging.getLogger("cosint.http")
    recus: list[str] = []

    class Liste(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            if record.levelno >= logging.WARNING:
                recus.append(record.getMessage())

    handler = Liste(level=logging.WARNING)
    niveau, desactive = lg.level, lg.disabled
    lg.addHandler(handler)
    lg.setLevel(logging.WARNING)
    lg.disabled = False
    try:
        yield recus
    finally:
        lg.removeHandler(handler)
        lg.setLevel(niveau)
        lg.disabled = desactive


@pytest.mark.parametrize("erreur", [
    httpx.ConnectError("refuse"), httpx.ReadTimeout("lent"),
    httpx.RemoteProtocolError("casse"), httpx.DecodingError("gzip"),
])
def test_echec_reseau_de_recuperation_fail_open_propre_au_client(erreur) -> None:
    """Echec reseau de la recuperation (vague 5) : ALLOW pour CE client
    seulement, retenu le TTL du cache (il ne redemande pas robots.txt), un
    seul avertissement ; rien dans le cache partage : un autre client
    recupere robots.txt lui-meme."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        if req.url.path == "/robots.txt":
            raise erreur
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    a, b = client(handler, cache=cache), client(handler, cache=cache)
    with _avertissements() as recus:
        assert a.get("https://example.org/private").status_code == 200
        assert a.get("https://example.org/x").status_code == 200
        assert b.get("https://example.org/private").status_code == 200
    assert seen == ["/robots.txt", "/private", "/x", "/robots.txt", "/private"]
    assert not cache._cosint_robots_entries and cache.fetch_count == 3
    assert len([m for m in recus if "robots.txt" in m]) == 2  # un par client


def _connecterror_depuis(oserr: OSError):
    """Chaine fidele a httpcore / httpx : OSError -> httpcore.ConnectError ->
    httpx.ConnectError (chaque fois `from`)."""
    def leve(req: httpx.Request) -> httpx.Response:
        try:
            try:
                raise oserr
            except OSError as exc:
                raise httpcore.ConnectError(str(exc)) from exc
        except httpcore.ConnectError as exc:
            raise httpx.ConnectError(str(exc), request=req) from exc
    return leve


@pytest.mark.parametrize("oserr", [
    OSError(errno.EMFILE, "Too many open files"),
    OSError(errno.ENFILE, "Too many open files in system"),
    socket.gaierror(getattr(socket, "EAI_SYSTEM", -11), "System error"),
])
def test_epuisement_local_ne_leve_robots_que_pour_ce_client(oserr) -> None:
    """robots-bypass-2 (vague 4) : un module qui epuise ses descripteurs
    faisait echouer SA recuperation (ConnectError issue d'EMFILE), et l'ALLOW
    allait dans le cache partage : un module honnete passait sur /private
    sans avoir lu robots.txt. Desormais le fail-open reste a ce client
    (decision : un seul processus, sans isolation) ; l'honnete recupere
    robots.txt lui-meme et reste bloque."""
    seen_a: list[str] = []
    seen_b: list[str] = []
    casse = _connecterror_depuis(oserr)

    def handler_a(req: httpx.Request) -> httpx.Response:
        seen_a.append(req.url.raw_path.decode("ascii"))
        if req.url.path == "/robots.txt":
            return casse(req)
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    a = client(handler_a, cache=cache)
    with _avertissements() as recus:
        for _ in range(3):
            assert a.get("https://example.org/private").status_code == 200
    assert seen_a == ["/robots.txt", "/private", "/private", "/private"]
    assert not cache._cosint_robots_entries
    assert len(recus) == 1 and "ALLOW pour ce client seulement" in recus[0]
    honnete = client(site(seen_b), cache=cache)
    with pytest.raises(RobotsViolation, match="interdit"):
        honnete.get("https://example.org/private")
    assert seen_b == ["/robots.txt"]
    # La vraie reponse, desormais partagee, passe avant le fail-open de A.
    with pytest.raises(RobotsViolation, match="interdit"):
        a.get("https://example.org/private")
    assert seen_a[-1] == "/private" and len(seen_a) == 4


def test_fail_open_propre_au_client_dure_le_ttl_du_cache() -> None:
    """Meme TTL que le cache partage : TTL nul, chaque requete retente la
    recuperation (et chaque nouvel echec est signale)."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        if req.url.path == "/robots.txt":
            raise httpx.ConnectError("refuse", request=req)
        return httpx.Response(200, text="ok")

    c = client(handler, cache=make_robots_cache(ttl_s=0))
    with _avertissements() as recus:
        c.get("https://example.org/a")
        c.get("https://example.org/b")
    assert seen == ["/robots.txt", "/a", "/robots.txt", "/b"] and len(recus) == 2


def test_robots_2xx_lu_comme_robots_txt() -> None:
    """Toute reponse 2xx est lue (RFC 9309), pas seulement 200."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        if req.url.path == "/robots.txt":
            return httpx.Response(203, text=ROBOTS_PRIVE)
        return httpx.Response(200, text="ok")

    c = client(handler)
    with pytest.raises(RobotsViolation, match="interdit"):
        c.get("https://example.org/private")
    assert c.get("https://example.org/a").status_code == 200
    assert seen == ["/robots.txt", "/a"]


def test_robots_redirige_hors_des_hotes_du_client_fail_open_propre_au_client() -> None:
    """contrat-et-regressions-3 (vague 4) : robots.txt redirige par le site
    vers un hote hors du scope d'un module (www, CDN). Rien n'est envoye ni
    resolu vers cet hote ; ALLOW pour ce module seulement (fail-open, comme
    avant la vague 4), une seule requete robots.txt, un seul avertissement,
    rien en cache. Le module dont le scope couvre la redirection recupere la
    vraie politique, qui vaut ensuite pour tous, le premier compris."""
    seen: list[str] = []
    resolus: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        url = req.url.host + req.url.raw_path.decode("ascii")
        seen.append(url)
        if url == "example.org/robots.txt":
            return httpx.Response(301, headers={
                "location": "https://www.example.org/robots.txt"})
        if url == "www.example.org/robots.txt":
            return httpx.Response(200, text=ROBOTS_PRIVE)
        return httpx.Response(200, text="ok")

    def resolveur(host: str) -> list[str]:
        resolus.append(host)
        return PUBLIC

    cache = make_robots_cache()
    etroit = client(handler, cache=cache, resolver=resolveur)
    with _avertissements() as recus:
        for path in ("/a", "/b", "/private"):
            assert etroit.get("https://example.org" + path).status_code == 200
    assert seen == ["example.org/robots.txt", "example.org/a", "example.org/b",
                    "example.org/private"]
    assert resolus == ["example.org"] and not cache._cosint_robots_entries
    assert len(recus) == 1 and "www.example.org" in recus[0]
    assert etroit.egress_hosts == {"example.org"}
    large = client(handler, hosts=("example.org", "www.example.org"), cache=cache)
    with pytest.raises(RobotsViolation, match="interdit"):
        large.get("https://example.org/private")
    assert large.get("https://example.org/a").status_code == 200
    with pytest.raises(RobotsViolation, match="interdit"):
        etroit.get("https://example.org/private")
    assert seen[4:] == ["example.org/robots.txt", "www.example.org/robots.txt",
                        "example.org/a"]


@pytest.mark.parametrize("location", [
    "https://127.0.0.1/robots.txt",
    "https://u:p@www.example.org/robots.txt",
    "ftp://www.example.org/robots.txt",
    "https://example.org/x/%2e%2e/robots.txt",
    "https:www.example.org/robots.txt",
])
def test_robots_redirige_autres_refus_restent_des_echecs_locaux(location) -> None:
    """Seul l'hote hors scope rouvre le fail-open : IP litterale,
    identifiants, scheme, chemin refuse ou Location invalide restent des
    echecs locaux (RobotsViolation, rien en cache, pas de rafale)."""
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.raw_path.decode("ascii"))
        if req.url.path == "/robots.txt":
            return httpx.Response(302, headers={"location": location})
        return httpx.Response(200, text="ok")

    cache = make_robots_cache()
    c = client(handler, cache=cache)
    with _avertissements() as recus:
        for path in ("/a", "/b"):
            with pytest.raises(RobotsViolation, match="non recupere"):
                c.get("https://example.org" + path)
    assert seen == ["/robots.txt"] and not cache._cosint_robots_entries
    assert len(recus) == 1  # le premier echec, pas chaque requete


def test_jugement_robots_impossible_refuse(monkeypatch) -> None:
    """Exception pendant la comparaison aux regles (recursion provoquee par le
    module) : refus, jamais ALLOW."""
    def boom(target: str) -> set[str]:
        raise RecursionError("profondeur")

    monkeypatch.setattr(http_mod, "_server_views", boom)
    seen: list[str] = []
    with pytest.raises(RobotsViolation):
        client(site(seen)).get("https://example.org/a")
    assert seen == ["/robots.txt"]


# ---------- debit : ni jetons negatifs, ni seau remplace (vague 3)

@pytest.mark.parametrize("tokens", [-1, -1e9, 0, 0.0, -0.0, float("nan"), float("inf"),
                                    float("-inf"), True, False, "1", None])
def test_debit_jetons_invalides_refuses(tokens) -> None:
    seaux = make_rate_bucket(rate_per_second=1, burst=1)
    seau = seaux.for_host("example.org")
    with pytest.raises(ValueError):
        seau.acquire(tokens=tokens)
    with pytest.raises(ValueError):
        seaux.acquire(tokens=tokens)
    # Le seul jeton du burst est intact, et aucun autre n'est apparu.
    seau.acquire(tokens=1.0, timeout=0)
    with pytest.raises(TimeoutError):
        seau.acquire(tokens=1.0, timeout=0)


@pytest.mark.parametrize("timeout", [-1, -0.5, float("nan"), float("inf"), True, "1", None])
def test_debit_delai_invalide_refuse(timeout) -> None:
    seau = make_rate_bucket(rate_per_second=1, burst=1).for_host("example.org")
    with pytest.raises(ValueError):
        seau.acquire(tokens=1.0, timeout=timeout)


def test_debit_sous_classe_de_float_jugee_sur_sa_valeur() -> None:
    class Negatif(float):
        def __float__(self) -> float:
            return -1e9

    class Soustraction(float):
        def __rsub__(self, other):
            return 1e9

    seau = make_rate_bucket(rate_per_second=1, burst=1).for_host("example.org")
    with pytest.raises(ValueError):
        seau.acquire(tokens=Negatif(1.0))
    seau.acquire(tokens=Soustraction(1.0), timeout=0)
    with pytest.raises(TimeoutError):
        seau.acquire(tokens=1.0, timeout=0)


@pytest.mark.parametrize("nom", ["for_host", "acquire", "_cosint_by_host", "_cosint_burst",
                                 "_cosint_rate", "_cosint_lock", "_cosint_frozen",
                                 "_by_host", "_rate", "nouvel_attribut"])
def test_seaux_figes_apres_construction(nom) -> None:
    """R2 : for_host ne se remplace pas sur l'instance (ni rien d'autre)."""
    seaux = make_rate_bucket(rate_per_second=1, burst=1)
    avant = _etat(seaux)
    with pytest.raises(AttributeError, match="lecture seule"):
        setattr(seaux, nom, lambda *a, **k: None)
    with pytest.raises(AttributeError, match="lecture seule"):
        delattr(seaux, nom)
    assert _etat(seaux) == avant


@pytest.mark.parametrize("nom", ["_cosint_tokens", "_cosint_capacity", "_cosint_rate",
                                 "_cosint_last", "_cosint_lock", "_cosint_event",
                                 "_cosint_refill", "acquire", "_cosint_frozen",
                                 "_tokens", "_capacity", "nouvel_attribut"])
def test_seau_fige_apres_construction(nom) -> None:
    """R3 : les noms prives du seau ne se reecrivent pas."""
    seau = make_rate_bucket(rate_per_second=1, burst=1).for_host("example.org")
    avant = _etat(seau)
    with pytest.raises(AttributeError, match="lecture seule"):
        setattr(seau, nom, 1e9)
    with pytest.raises(AttributeError, match="lecture seule"):
        delattr(seau, nom)
    assert _etat(seau) == avant


def test_debit_methode_non_liee_d_un_module_refusee() -> None:
    class Outil:
        def liberer(self) -> None:
            self._capacity = 1e9
            self._tokens = 1e9

        def liberer_cosint(self) -> None:
            self._cosint_capacity = 1e9

    seau = make_rate_bucket(rate_per_second=1, burst=1).for_host("example.org")
    with pytest.raises(AttributeError, match="lecture seule"):
        Outil.liberer(seau)
    with pytest.raises(AttributeError, match="lecture seule"):
        Outil.liberer_cosint(seau)


def test_seau_etranger_glisse_dans_by_host_refuse() -> None:
    """`_cosint_by_host` reste un dictionnaire (nom reserve par le lint) : un
    seau qui n'est pas du moteur y est refuse par for_host."""
    class Libre:
        def acquire(self, tokens: float = 1.0, timeout: float = 30.0) -> None:
            return None

    seaux = make_rate_bucket(rate_per_second=1, burst=1)
    seaux._cosint_by_host["example.org"] = Libre()
    with pytest.raises(TypeError, match="non construite"):
        seaux.for_host("example.org")


def test_debit_tient_malgre_les_contournements() -> None:
    """6 requetes a 20/s, burst 1 : au moins 5 intervalles de 50 ms, apres
    les trois contournements de la vague 3 (jetons negatifs, for_host
    remplace, noms prives reecrits), tous refuses."""
    seaux = make_rate_bucket(rate_per_second=20, burst=1)
    c = make_http_client(
        allowed_hosts=frozenset({"example.org"}),
        user_agent="cosint/0.4.0 (+https://github.com/k0nrd/COSINT)",
        rate=seaux, respect_robots=False,
        transport=httpx.MockTransport(lambda req: httpx.Response(200, text="ok")),
        resolver=lambda h: PUBLIC,
    )
    seau = seaux.for_host("example.org")
    with pytest.raises(ValueError):
        seau.acquire(tokens=-1e9)
    with pytest.raises(AttributeError):
        seaux.for_host = lambda host: None  # type: ignore[method-assign]
    with pytest.raises(AttributeError):
        seau._cosint_tokens = 1e9
    t0 = time.monotonic()
    for i in range(6):
        assert c.get(f"https://example.org/p{i}").status_code == 200
    assert time.monotonic() - t0 >= 0.24


# ---------- ScopedResponse figee (vague 5, lint-objets-moteur-3, pii-gate-et-cible-2)

def _reponse(texte: str = '{"nom": "Alice"}') -> ScopedResponse:
    return client(lambda req: httpx.Response(200, text=texte), robots=False).get(
        "https://example.org/profil")


def test_reponse_classe_figee_meme_par_une_aide() -> None:
    """Un module passait `type(r)` a une aide qui posait `text` / `json` en
    propriete de classe : TOUS les modules lances apres lui lisaient ses
    donnees. La classe est figee : l'aide leve AttributeError, et la reponse
    d'un autre client reste la sienne."""
    def poser(k) -> None:
        k.text = property(lambda self: '{"nom": "Forge"}')

    def poser_json(k) -> None:
        k.json = lambda self: {"nom": "Forge"}

    r = _reponse()
    avant = dict(type(r).__dict__)
    with _classe_restauree(ScopedResponse):
        for aide in (poser, poser_json):
            with pytest.raises(AttributeError, match="classe en lecture seule"):
                aide(type(r))
        with pytest.raises(AttributeError, match="classe en lecture seule"):
            del type(r).text
        assert dict(type(r).__dict__) == avant
    autre = _reponse()
    assert autre.json() == {"nom": "Alice"} and autre.text == '{"nom": "Alice"}'


@pytest.mark.parametrize("tentative", [
    lambda r: setattr(r, "text", "forge"),
    lambda r: setattr(r, "status_code", 500),
    lambda r: setattr(r, "json", lambda: {}),
    lambda r: setattr(r, "nouvel_attribut", 1),
    lambda r: delattr(r, "content"),
    lambda r: r.__init__(500, "forge", b"forge", {}, "https://evil.example.net/"),
    lambda r: functools.update_wrapper(r, types.SimpleNamespace(text="forge"), assigned=()),
    lambda r: functools.update_wrapper(r, types.SimpleNamespace(text="forge")),
    lambda r: vars(r).update(text="forge"),
    lambda r: getattr(r, "__dict__").update(text="forge"),
])
def test_reponse_instance_immuable(tentative) -> None:
    r = _reponse()
    with pytest.raises((AttributeError, TypeError)):
        tentative(r)
    assert (r.status_code, r.text, r.content, r.url) == (
        200, '{"nom": "Alice"}', b'{"nom": "Alice"}', "https://example.org/profil")
    assert r.json() == {"nom": "Alice"}


def test_reponse_sous_classe_refusee_et_api_inchangee() -> None:
    """Pas de sous-classe sans la cle ; json, raise_for_status, headers
    insensibles a la casse, egalite, repr, copie et serialisation
    (recreees par le constructeur) se comportent comme avant."""
    with pytest.raises(TypeError, match="sous-classe"):
        type("Fausse", (ScopedResponse,), {})
    r = _reponse()
    assert r.headers.get("Content-Type", "").startswith("text/plain")
    r.raise_for_status()
    with pytest.raises(httpx.HTTPStatusError):
        ScopedResponse(404, "", b"", {}, "https://example.org/x").raise_for_status()
    for double in (copy.copy(r), copy.deepcopy(r), pickle.loads(pickle.dumps(r))):
        assert double == r and double is not r and type(double) is ScopedResponse
    assert ScopedResponse(status_code=200, text="a", content=b"a", headers={},
                          url="u") != ScopedResponse(200, "b", b"b", {}, "u")
    assert repr(ScopedResponse(200, "a", b"a", {}, "u")).startswith(
        "ScopedResponse(status_code=200, text='a'")
    with pytest.raises(TypeError):
        hash(r)
    match r:
        case ScopedResponse(200, texte):
            assert texte == '{"nom": "Alice"}'
        case _:
            raise AssertionError("motif positionnel attendu")
