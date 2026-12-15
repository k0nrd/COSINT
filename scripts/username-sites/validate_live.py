#!/usr/bin/env python3
"""Validation EN LIGNE des sites candidats du module `username_sites`.

Script de MAINTENEUR, manuel. Il n'est pas livré avec l'application et n'est
jamais appelé par le moteur ni par les tests.

    SANS `--dry-run` NI `--apply`, CE SCRIPT ENVOIE DES REQUÊTES À PLUSIEURS
    CENTAINES DE SITES DEPUIS VOTRE CONNEXION. Il ne se lance qu'avec l'accord
    du propriétaire du projet, UNE fois par jeu de données.

Ce qu'il fait
-------------
Pour chaque site candidat (entrées retenues par les règles de structure et
par `overrides.json`, un seul site par hôte), au plus QUATRE requêtes GET :

  1. la lecture de robots.txt par le client du moteur (faite d'office avant
     la première requête vers un hôte) ;
  2. `https://<hôte>/robots.txt` demandé sans suivre les redirections : il doit
     répondre 200, 404 ou 410 sur cet hôte, sinon `robots_unclear` ;
  3. la page du premier compte d'exemple du jeu de données (`known[0]`) : elle
     doit être classée « trouvé », sinon `known_not_found` (ou `robots`,
     `blocked`, `error`) ;
  4. la page d'un nom tiré au hasard (`zq` + 14 caractères) : elle doit être
     classée « absent », sinon `always_found`, `random_unclear`, `blocked`…

Les requêtes passent par le client HTTP du moteur (`core.http`) : même
User-Agent (il nomme COSINT et son dépôt), robots.txt respecté, redirections
non suivies, aucun cookie, aucun en-tête ajouté, GET uniquement.

Ce que les sites apprennent : votre adresse IP, le User-Agent, et un nom de
compte public tiré du jeu de données. Rien d'une enquête, aucune donnée
d'utilisateur.

Plafonds (durs, comptés au niveau du transport, toutes exécutions confondues
pour un même jeu de données)
----------------------------------------------------------------------------
  - 4 requêtes au plus par hôte ;
  - `--max-requests` requêtes au plus en tout (défaut et maximum : 1900) ;
  - 12 requêtes simultanées, 1 requête par seconde et par hôte, 6 s de délai.

Quand le plafond global est atteint, le script s'arrête et écrit le rapport.

Une seule fois
--------------
Le rapport note l'empreinte du jeu de données et, par hôte, le nombre de
requêtes déjà envoyées. Le script REFUSE de démarrer si un rapport pour la
même empreinte existe déjà dans le dossier du rapport ou dans le dossier par
défaut (`%LOCALAPPDATA%/cosint-validation`), quel que soit son âge, ou si
`overrides.json` dit que ce jeu de données a déjà été validé, sauf avec
`--resume` : seules les entrées sans verdict sont alors demandées, sans jamais
dépasser 4 requêtes par hôte ni le plafond global, exécutions précédentes
comprises.

Le rapport est écrit AVANT la première requête, et chaque requête est notée
dans un journal (`<rapport>.journal`, une ligne par requête, écrite avant
l'envoi) : si le script est tué net (fenêtre fermée, coupure de courant), les
requêtes déjà parties restent comptées et la reprise ne les refait pas. Ne
supprimez ni le rapport ni son journal.

Usage (depuis la racine du dépôt)
---------------------------------
  python scripts/username-sites/validate_live.py --dry-run
      compte les hôtes et les requêtes ; n'envoie RIEN
  python scripts/username-sites/validate_live.py \
      --report "%LOCALAPPDATA%\\cosint-validation\\wmn-validation-AAAAMMJJ.json" --max-requests 1900
      la validation (réseau)
  python scripts/username-sites/validate_live.py --report <fichier> --resume
      reprend un rapport interrompu (réseau)
  python scripts/username-sites/validate_live.py --report <fichier> --apply
      écrit data/overrides.json d'après le rapport (aucune requête) ; lancer
      ensuite build_scope.py, puis RELIRE chaque nom de SITES.md

Le rapport reste HORS du dépôt et n'est jamais commité.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import statistics
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[2]
COSINT_DIR = REPO / "cosint"
MODULE_DIR = COSINT_DIR / "modules" / "username_sites"
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
if str(COSINT_DIR) not in sys.path:
    sys.path.insert(0, str(COSINT_DIR))

import build_scope  # noqa: E402  (même dossier)

REPORT_SCHEMA = 1
MAX_PER_HOST = 4            # requêtes par hôte, toutes exécutions confondues
HARD_MAX_REQUESTS = 1900    # plafond accordé par le propriétaire
WORKERS = 12
PROGRESS_EVERY = 25
SAVE_EVERY = 25

# Raisons d'échec écrites dans overrides.json (`disabled`).
FAIL_REASONS = (
    "robots", "robots_unclear", "blocked", "known_not_found", "always_found",
    "random_unclear", "error", "not_tested",
)
# Raisons de overrides.json qui viennent d'une validation précédente : elles
# sont remplacées par celles du rapport appliqué.
VALIDATION_REASONS = frozenset(FAIL_REASONS)


# ============================================================ candidats

def load_candidates(module_dir: Path = MODULE_DIR) -> tuple[Any, list[Any], dict, dict, dict]:
    """(module chargé, règles candidates, comptes d'exemple par nom, overrides, verrou)."""
    mod = build_scope.load_module(module_dir)
    dataset, overrides, lock = mod.load_data(module_dir / "data")
    # Les échecs d'une validation précédente ne retirent pas un candidat : une
    # nouvelle validation (nouveau jeu de données, nouvel accord) les re-teste.
    base = dict(overrides)
    base["disabled"] = {
        name: detail for name, detail in (overrides.get("disabled") or {}).items()
        if _reason_of(detail) not in VALIDATION_REASONS
    }
    rules = mod.select_sites(dataset, base, require_verified=False)
    known = {e["name"]: list(e.get("known") or [])
             for e in dataset.get("sites") or [] if isinstance(e, dict) and "name" in e}
    return mod, rules, known, overrides, lock


def _reason_of(detail: Any) -> str:
    if isinstance(detail, dict):
        return str(detail.get("reason") or "")
    return str(detail or "")


# ============================================================== rapport

def new_report(lock: dict, max_requests: int, user_agent: str) -> dict:
    return {
        "schema": REPORT_SCHEMA,
        "dataset_sha256": lock.get("sha256"),
        "user_agent": user_agent,
        "max_requests": max_requests,
        "max_per_host": MAX_PER_HOST,
        "runs": [],
        "requests_total": 0,
        "per_host_requests": {},
        "entries": {},
        "totals": {},
        "timing_ms": {},
        "complete": False,
    }


def save_report(path: Path, report: dict) -> None:
    """Écriture atomique (fichier temporaire puis remplacement)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n",
                   encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def read_report(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != REPORT_SCHEMA:
        raise SystemExit(f"rapport illisible ou d'un autre format : {path}")
    return data


def existing_reports(folder: Path, sha: str) -> list[Path]:
    """Rapports du dossier qui portent la même empreinte de jeu de données."""
    found: list[Path] = []
    if not folder.is_dir():
        return found
    for cand in sorted(folder.glob("*.json")):
        try:
            data = json.loads(cand.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and data.get("dataset_sha256") == sha:
            found.append(cand)
    return found


def journal_path(report_path: Path) -> Path:
    return report_path.with_name(report_path.name + ".journal")


def read_journal(path: Path) -> dict[str, int]:
    """Requêtes notées dans le journal, par hôte (fichier absent = aucune)."""
    counts: dict[str, int] = {}
    if not path.is_file():
        return counts
    for line in path.read_text(encoding="utf-8", errors="replace").split("\n"):
        host = line.strip().lower()
        if host:
            counts[host] = counts.get(host, 0) + 1
    return counts


def default_report_dir() -> Optional[Path]:
    """Dossier par défaut des rapports (hors du dépôt), s'il est connu."""
    base = os.environ.get("LOCALAPPDATA")
    return Path(base) / "cosint-validation" if base else None


def summarize(report: dict, total_candidates: int) -> None:
    """Remplit totaux par raison, médiane et 95e centile des temps de réponse."""
    totals: dict[str, int] = {}
    times: list[float] = []
    for entry in report["entries"].values():
        key = "verified" if entry.get("verdict") == "verified" else str(entry.get("reason"))
        totals[key] = totals.get(key, 0) + 1
        for step in ("known", "random"):
            ms = (entry.get(step) or {}).get("ms")
            if isinstance(ms, (int, float)):
                times.append(float(ms))
    totals["no_verdict"] = total_candidates - len(report["entries"])
    report["totals"] = dict(sorted(totals.items()))
    report["candidates"] = total_candidates
    if times:
        times.sort()
        p95 = times[min(len(times) - 1, max(0, int(round(0.95 * len(times) + 0.5)) - 1))]
        report["timing_ms"] = {
            "samples": len(times),
            "median": round(statistics.median(times), 1),
            "p95": round(p95, 1),
        }
    report["complete"] = totals["no_verdict"] == 0


# ============================================== transport à budget (réseau)

class Budget:
    """Compteurs par hôte et global, partagés entre les fils."""

    def __init__(self, per_host: dict[str, int], total: int, max_total: int,
                 journal: Any = None) -> None:
        self.per_host = dict(per_host)
        self.total = int(total)
        self.max_total = int(max_total)
        self.lock = threading.Lock()
        self.global_exhausted = threading.Event()
        # Journal ouvert en ajout : une ligne (l'hôte) par requête, écrite et
        # vidée sur disque AVANT l'envoi. Il survit à un arrêt brutal.
        self.journal = journal

    def take(self, host: str) -> Optional[str]:
        """Réserve une requête ; rend None, ou la raison du refus."""
        with self.lock:
            if self.total >= self.max_total:
                self.global_exhausted.set()
                return "global"
            if self.per_host.get(host, 0) >= MAX_PER_HOST:
                return "host"
            if self.journal is not None:
                # Si la ligne ne peut pas être écrite, la requête ne part pas.
                self.journal.write(host + "\n")
                self.journal.flush()
                try:
                    os.fsync(self.journal.fileno())
                except (OSError, ValueError, AttributeError):
                    pass
            self.per_host[host] = self.per_host.get(host, 0) + 1
            self.total += 1
            return None

    def host_used(self, host: str) -> int:
        with self.lock:
            return self.per_host.get(host, 0)

    def global_left(self) -> int:
        with self.lock:
            return self.max_total - self.total


def make_budget_transport(budget: Budget, inner: Any = None) -> Any:
    """Transport httpx qui compte CHAQUE requête réellement envoyée (y compris
    les lectures de robots.txt du client du moteur) et refuse au-delà des
    plafonds : la limite ne dépend d'aucune autre couche."""
    import httpx

    class BudgetExceeded(httpx.ConnectError):
        pass

    class BudgetTransport(httpx.BaseTransport):
        def __init__(self) -> None:
            # `inner` : transport factice des tests ; sinon le vrai réseau.
            self._inner = inner or httpx.HTTPTransport(trust_env=False, retries=0)

        def handle_request(self, request: "httpx.Request") -> "httpx.Response":
            refused = budget.take((request.url.host or "").lower())
            if refused is not None:
                raise BudgetExceeded(f"plafond de requêtes atteint ({refused})", request=request)
            return self._inner.handle_request(request)

        def close(self) -> None:
            self._inner.close()

    return BudgetTransport()


# ========================================================== un site

def _step(client: Any, mod: Any, rule: Any, account: str, ctx_blocked: Any) -> dict:
    """Une page : état, statut, durée."""
    from core.sdk import BlockedByTarget, BlockedReason

    url = rule.uri_check.replace(mod.PLACEHOLDER, account)
    started = time.monotonic()
    try:
        resp = client.get(url, timeout=mod.REQUEST_TIMEOUT_S, follow_redirects=False,
                          max_bytes=mod.MAX_BODY_BYTES)
    except BlockedByTarget as exc:
        state = mod.ROBOTS if exc.reason is BlockedReason.ROBOTS_DISALLOW else mod.BLOCKED
        return {"state": state, "status": 0, "ms": None}
    except Exception as exc:  # réseau, hôte refusé, plafond
        return {"state": mod.ERROR, "status": 0, "ms": None, "error": type(exc).__name__}
    ms = round((time.monotonic() - started) * 1000.0, 1)
    state = mod.classify(rule, int(resp.status_code), resp.text or "",
                         lambda: ctx_blocked(resp) is not None)
    return {"state": state, "status": int(resp.status_code), "ms": ms}


def validate_site(client: Any, mod: Any, rule: Any, known: list, budget: Budget,
                  detector: Any) -> Optional[dict]:
    """Verdict d'un site, ou None si le plafond global empêche de conclure."""
    from core.sdk import BlockedByTarget

    entry: dict[str, Any] = {"host": rule.host, "verdict": "disabled"}

    def fail(reason: str) -> Optional[dict]:
        # Une erreur survenue alors que le plafond global est atteint peut venir
        # du plafond lui-même : pas de verdict, le site reste à reprendre.
        if reason == "error" and budget.global_exhausted.is_set():
            return None
        entry["reason"] = reason
        return entry

    if budget.global_exhausted.is_set():
        return None
    if budget.global_left() < MAX_PER_HOST:
        budget.global_exhausted.set()       # plus assez de requêtes pour un site entier
        return None
    if budget.host_used(rule.host) > 0:
        # Hôte déjà entamé par une exécution interrompue : on ne le redemande
        # pas, pour ne jamais dépasser 4 requêtes vers lui.
        entry["reason"] = "error"
        entry["note"] = "hôte déjà entamé par une exécution précédente"
        return entry
    account = mod.clean_account(str(known[0]), rule.strip_bad_char) if known else ""
    if not account:
        return fail("error")

    # Requêtes 1 et 2 : robots.txt (lecture du moteur, puis réponse sans redirection).
    robots_url = f"https://{rule.host}/robots.txt"
    try:
        resp = client.get(robots_url, timeout=mod.REQUEST_TIMEOUT_S,
                          follow_redirects=False, max_bytes=64 * 1024)
        entry["robots_status"] = int(resp.status_code)
    except BlockedByTarget:
        return fail("robots_unclear")
    except Exception as exc:
        entry["robots_error"] = type(exc).__name__
        return fail("error")
    if entry["robots_status"] not in (200, 404, 410):
        return fail("robots_unclear")

    # Requête 3 : le compte d'exemple doit être « trouvé ».
    entry["known"] = _step(client, mod, rule, account, detector)
    state = entry["known"]["state"]
    if state != mod.FOUND:
        return fail({mod.ROBOTS: "robots", mod.BLOCKED: "blocked",
                     mod.ERROR: "error"}.get(state, "known_not_found"))

    # Requête 4 : un nom au hasard doit être « absent ».
    canary = mod.clean_account(mod.canary_name(account), rule.strip_bad_char)
    entry["random"] = _step(client, mod, rule, canary, detector)
    state = entry["random"]["state"]
    if state != mod.MISSING:
        return fail({mod.FOUND: "always_found", mod.ROBOTS: "robots",
                     mod.BLOCKED: "blocked", mod.ERROR: "error"}.get(state, "random_unclear"))
    entry["verdict"] = "verified"
    return entry


# ============================================================== commandes

def cmd_dry_run(module_dir: Path, max_requests: int) -> int:
    _mod, rules, known, overrides, lock = load_candidates(module_dir)
    hosts = {r.host for r in rules}
    no_known = [r.name for r in rules if not known.get(r.name)]
    worst = len(hosts) * MAX_PER_HOST
    print("validate_live --dry-run : AUCUNE requête envoyée")
    print(f"  jeu de données       : sha256 {lock.get('sha256')}")
    print(f"  sites candidats      : {len(rules)}")
    print(f"  hôtes distincts      : {len(hosts)}")
    print(f"  sans compte d'exemple: {len(no_known)}")
    print(f"  requêtes par hôte    : {MAX_PER_HOST} au plus")
    print(f"  requêtes au plus     : {worst} ({len(hosts)} hôtes × {MAX_PER_HOST})")
    print(f"  plafond global       : {max_requests}")
    print(f"  simultanées / délai  : {WORKERS} / 6 s ; 1 requête par seconde et par hôte")
    print(f"  liste provisoire     : {bool(overrides.get('provisional'))}")
    if worst > max_requests:
        print(f"  ATTENTION : {worst} > {max_requests} ; le script s'arrêterait au plafond "
              f"et il faudrait un nouvel accord pour finir.")
    return 0


def cmd_run(module_dir: Path, report_path: Path, max_requests: int, resume: bool,
            inner_transport: Any = None, resolver: Any = None,
            report_dirs: Optional[list[Path]] = None) -> int:
    """La validation. `inner_transport` / `resolver` : réservés aux tests hors ligne.

    `report_dirs` : dossiers où chercher, en plus de celui du rapport, une
    validation déjà faite pour ce jeu de données (défaut : le dossier par
    défaut des rapports ; les tests passent une liste vide).
    """
    mod, rules, known, overrides, lock = load_candidates(module_dir)
    sha = str(lock.get("sha256"))
    journal_file = journal_path(report_path)

    from core import USER_AGENT
    from core.engine import _DefaultBlockedDetector
    from core.http import make_http_client, make_rate_bucket
    from core.sdk.testing import _load_manifest

    # Une validation déjà faite se cherche dans le dossier du rapport ET dans le
    # dossier par défaut : changer de dossier ne donne pas une seconde exécution.
    folders = [report_path.parent]
    if report_dirs is None:
        fallback = default_report_dir()
        report_dirs = [fallback] if fallback is not None else []
    for extra in report_dirs:
        if extra.resolve() not in [f.resolve() for f in folders]:
            folders.append(extra)
    found = [p for folder in folders for p in existing_reports(folder, sha)]
    others = [p for p in found if p.resolve() != report_path.resolve()]
    if resume:
        if not report_path.is_file():
            raise SystemExit(f"--resume : rapport introuvable : {report_path}")
        report = read_report(report_path)
        if report.get("dataset_sha256") != sha:
            raise SystemExit("--resume : le rapport porte un autre jeu de données")
        if others:
            raise SystemExit("un autre rapport existe pour ce jeu de données : "
                             + ", ".join(str(p) for p in others))
    else:
        if (overrides.get("provisional") is False
                and overrides.get("dataset_sha256") == sha):
            raise SystemExit(
                "REFUS : overrides.json dit que ce jeu de données a déjà été validé en ligne "
                f"(le {overrides.get('verified_on')}).\n"
                "Une seule exécution par jeu de données a été accordée. Une nouvelle "
                "validation demande un nouvel accord.")
        if report_path.exists() or journal_file.exists() or found:
            names = ", ".join(str(p) for p in (found or [report_path]))
            raise SystemExit(
                "REFUS : une validation existe déjà pour ce jeu de données (" + names + ").\n"
                "Une seule exécution par jeu de données a été accordée. Pour finir une "
                "exécution interrompue : --resume. Une nouvelle validation demande un "
                "nouvel accord.")
        report = new_report(lock, max_requests, USER_AGENT)

    # Le plafond ne peut que baisser d'une exécution à l'autre.
    ceiling = min(max_requests, int(report.get("max_requests") or max_requests), HARD_MAX_REQUESTS)
    report["max_requests"] = ceiling
    # Compteurs de départ : le rapport, corrigé par le journal (qui note chaque
    # requête avant l'envoi et survit à un arrêt brutal). On garde le plus grand.
    per_host = {str(h).lower(): int(n) for h, n in (report.get("per_host_requests") or {}).items()}
    logged = read_journal(journal_file)
    for host, count in logged.items():
        per_host[host] = max(per_host.get(host, 0), count)
    already = max(int(report.get("requests_total") or 0), sum(logged.values()),
                  sum(per_host.values()))
    journal_file.parent.mkdir(parents=True, exist_ok=True)
    journal = journal_file.open("a", encoding="utf-8", newline="\n")
    budget = Budget(per_host, already, ceiling, journal=journal)
    todo = [r for r in rules if r.name not in report["entries"]]
    run_info = {"started": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "resume": bool(resume), "todo": len(todo)}
    report["runs"].append(run_info)
    print(f"validate_live : {len(todo)} site(s) à demander, plafond {ceiling} requêtes "
          f"({budget.total} déjà envoyées), {MAX_PER_HOST} par hôte au plus.")

    manifest = _load_manifest(module_dir)
    detector = _DefaultBlockedDetector(manifest.blocked_signals).classify
    client = make_http_client(
        allowed_hosts=frozenset(r.host for r in rules),
        user_agent=USER_AGENT,
        rate=make_rate_bucket(rate_per_second=1.0, burst=2),
        respect_robots=True,
        timeout_s=mod.REQUEST_TIMEOUT_S,
        transport=make_budget_transport(budget, inner_transport),
        resolver=resolver,
    )
    save_lock = threading.Lock()
    done = 0

    # Le rapport existe sur disque AVANT la première requête : un arrêt brutal
    # ne peut pas laisser des requêtes parties sans trace d'une exécution.
    report["per_host_requests"] = dict(sorted(per_host.items()))
    report["requests_total"] = already
    summarize(report, len(rules))
    save_report(report_path, report)

    def flush() -> None:
        with budget.lock:
            report["per_host_requests"] = dict(sorted(budget.per_host.items()))
            report["requests_total"] = budget.total
        summarize(report, len(rules))
        save_report(report_path, report)

    def job(rule: Any) -> tuple[Any, Optional[dict]]:
        if budget.global_exhausted.is_set():
            return rule, None
        return rule, validate_site(client, mod, rule, known.get(rule.name) or [], budget, detector)

    interrupted = False
    try:
        with ThreadPoolExecutor(max_workers=WORKERS, thread_name_prefix="wmn-validate") as pool:
            futures = [pool.submit(job, rule) for rule in todo]
            try:
                for fut in as_completed(futures):
                    rule, entry = fut.result()
                    with save_lock:
                        if entry is not None:
                            report["entries"][rule.name] = entry
                        done += 1
                        if done % PROGRESS_EVERY == 0 or done == len(todo):
                            verified = sum(1 for e in report["entries"].values()
                                           if e.get("verdict") == "verified")
                            print(f"  {done}/{len(todo)} sites · {verified} vérifiés · "
                                  f"{budget.total} requêtes", flush=True)
                        if done % SAVE_EVERY == 0:
                            flush()
            except KeyboardInterrupt:
                interrupted = True
                budget.max_total = 0        # plus aucune requête ne part
                budget.global_exhausted.set()
                for fut in futures:
                    fut.cancel()
    finally:
        client.close()
        journal.close()
        run_info["finished"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        run_info["interrupted"] = interrupted
        run_info["ceiling_reached"] = budget.global_exhausted.is_set() and not interrupted
        flush()

    print(f"rapport écrit : {report_path}")
    print(f"  requêtes envoyées (toutes exécutions) : {report['requests_total']} / {ceiling}")
    print(f"  totaux : {json.dumps(report['totals'], ensure_ascii=False)}")
    if report.get("timing_ms"):
        t = report["timing_ms"]
        print(f"  temps de réponse : médiane {t['median']} ms · 95e centile {t['p95']} ms "
              f"({t['samples']} mesures)")
    if not report["complete"]:
        print("  INCOMPLET : des sites n'ont pas de verdict (plafond atteint ou interruption). "
              "Reprise possible avec --resume, dans les mêmes plafonds.")
    return 0 if report["complete"] else 3


def cmd_apply(module_dir: Path, report_path: Path) -> int:
    """Écrit overrides.json d'après le rapport. Aucune requête."""
    _mod, rules, _known, overrides, lock = load_candidates(module_dir)
    report = read_report(report_path)
    if report.get("dataset_sha256") != lock.get("sha256"):
        raise SystemExit("--apply : le rapport porte un autre jeu de données")
    entries = report.get("entries") or {}
    verified: list[str] = []
    disabled = {
        name: detail for name, detail in (overrides.get("disabled") or {}).items()
        if _reason_of(detail) not in VALIDATION_REASONS
    }
    not_tested = 0
    for rule in rules:                       # ordre de passage conservé
        entry = entries.get(rule.name)
        if entry is None:
            disabled[rule.name] = {"reason": "not_tested"}
            not_tested += 1
        elif entry.get("verdict") == "verified":
            verified.append(rule.name)
        else:
            reason = str(entry.get("reason") or "error")
            disabled[rule.name] = {"reason": reason if reason in FAIL_REASONS else "error"}
    if not verified:
        raise SystemExit("--apply : aucun site vérifié dans le rapport ; overrides.json inchangé")
    last = (report.get("runs") or [{}])[-1]
    day = str(last.get("finished") or last.get("started") or "")[:10] \
        or datetime.now(timezone.utc).date().isoformat()
    out = dict(overrides)
    out["provisional"] = False
    out["dataset_sha256"] = lock.get("sha256")
    out["verified_on"] = day
    out["disabled"] = dict(sorted(disabled.items(), key=lambda kv: kv[0].casefold()))
    out["verified"] = verified
    # Un nom désactivé ne reste pas dans `priority` (le test du module exige
    # que les deux listes soient disjointes).
    out["priority"] = [name for name in (overrides.get("priority") or [])
                       if name not in disabled]
    path = module_dir / "data" / "overrides.json"
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8", newline="\n")
    print(f"écrit : {path}")
    print(f"  vérifiés : {len(verified)} · désactivés par la validation : "
          f"{len(rules) - len(verified)} (dont {not_tested} non testés)")
    if not_tested:
        print("  ATTENTION : rapport incomplet, les sites non testés sont désactivés.")
    print("Ensuite : python scripts/username-sites/build_scope.py, puis relire CHAQUE nom "
          "de SITES.md (règle S13), puis relancer les tests du module.")
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validation en ligne des sites de username_sites (voir l'en-tête du fichier).")
    parser.add_argument("--dry-run", action="store_true",
                        help="compte hôtes et requêtes ; n'envoie rien")
    parser.add_argument("--report", type=Path,
                        help="fichier de rapport JSON (hors du dépôt)")
    parser.add_argument("--max-requests", type=int, default=HARD_MAX_REQUESTS,
                        help=f"plafond global de requêtes (défaut et maximum : {HARD_MAX_REQUESTS})")
    parser.add_argument("--resume", action="store_true",
                        help="reprend le rapport donné (entrées sans verdict seulement)")
    parser.add_argument("--apply", action="store_true",
                        help="écrit overrides.json d'après le rapport ; aucune requête")
    parser.add_argument("--module-dir", type=Path, default=MODULE_DIR, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    module_dir = args.module_dir.resolve()

    if args.max_requests < 1 or args.max_requests > HARD_MAX_REQUESTS:
        parser.error(f"--max-requests doit être entre 1 et {HARD_MAX_REQUESTS}")
    if sum((args.dry_run, args.apply, args.resume)) > 1:
        parser.error("--dry-run, --apply et --resume s'excluent")
    if args.dry_run:
        return cmd_dry_run(module_dir, args.max_requests)
    if args.report is None:
        parser.error("--report est obligatoire (ou --dry-run pour ne rien envoyer)")
    report_path = Path(os.path.expandvars(str(args.report))).expanduser().resolve()
    try:
        report_path.relative_to(REPO)
    except ValueError:
        pass
    else:
        parser.error("le rapport doit rester HORS du dépôt (il n'est jamais commité)")
    if args.apply:
        return cmd_apply(module_dir, report_path)
    return cmd_run(module_dir, report_path, args.max_requests, args.resume)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    raise SystemExit(main())
