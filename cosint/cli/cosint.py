"""cli/cosint.py — CLI unifiee cosint (v0.4.1).

Contrat d'appel par l'application Electron : voir src/shared/cosintModules.ts.
Invocation : python -m cli.cosint <commande> (cwd quelconque ; le dossier
modules/ embarque est resolu depuis le paquet, jamais depuis cwd).

Commandes :
  cosint --version                         -> "cosint 0.4.1"
  cosint lookup --target X [--kind auto|<kind>] [--modules all|slug1,slug2]
                [--format json|markdown] [--out FICHIER] [--timeout S]
                [--modules-dir D]... [-v]
  cosint module list  [--format json|text] [--modules-dir D]...
  cosint module new   <slug> --kind K --targets k1,k2 --name N --author A
                      --contact C --url-template URL --dest DIR
                      [--format json] [--no-input]
  cosint module lint  <dossier-module> [--format json|text]
  cosint module probe <slug|dossier> [--format json|text] [--modules-dir D]...
  cosint market index [--market-dir D] [--bundled-dir D] [--check]
                                           -> ecrit market/index.json (catalogue
                                              local lu par l'application) ;
                                              --check : code 1 s'il differe

module lint --format json : {"ok", "issues", "manifest"} ; "manifest" =
{"slug","name","version","kind","trust_tier","author","domains"} (author = nom
seul) ou null si le manifeste est illisible.

--modules-dir est repetable ; sans lui : dossier modules/ du paquet.
UNIVERSAL_LOOKUP_MODULES_PATH (separateur os.pathsep) est ajoute dans tous
les cas.

lookup : pendant l'execution des modules, sys.stdout est redirige vers
stderr (les print() des modules ne polluent jamais stdout). Progression sur
stderr : « [cosint] <slug>: <status> ». Avec --out, le rapport JSON
(EngineReport.to_dict) est ecrit atomiquement dans le fichier et stdout
reste vide. Chaque module a un budget temps reel (--timeout, defaut 90 s,
budget global du run) : au-dela, outcome status "error", error "timeout".
Un outcome porte la cle facultative "pii_dropped" (nombre > 0) quand le
controle de l'engine a ecarte des findings (champ hors manifest.pii_classes,
ou Finding illisible). Le JSON et le markdown ne lisent que les valeurs
figees par l'engine au controle. Le JSON est ecrit par core.module_base.
json_text et l'ecriture atomique par des fonctions relevees a l'import de
cette CLI (avant tout module) : un module qui remplace json.dumps,
JSONEncoder, json.encoder, tempfile.mkstemp ou io.open ne change pas le
rapport. Dans le markdown, le texte venu d'un module (erreur, valeurs,
champs) est ecrit sur une ligne, sans accent grave.

Codes de sortie :
  0 : au moins un module a tourne (meme sans resultat), commandes OK
  1 : aucun module eligible, erreur d'usage (argparse), lint/probe en echec,
      generation refusee, erreur interne
  2 : lookup — tous les modules lances sont « blocked »
  3 : lookup — tous les modules lances sont en « error » (timeout inclus)
"""
from __future__ import annotations

import argparse
import io
import logging
import os
import re
import sys
import tempfile
from pathlib import Path
from typing import Any, NoReturn, Optional

from core import __version__

log = logging.getLogger("cosint.cli")

# core.module_base (json_text, status_text, metaclasse du SDK) est importe
# paresseusement, comme les autres dependances : `--version`, appele par
# l'application au demarrage, ne charge ni pydantic ni le schema du manifeste.
# main() lie json_text et status_text ici (_bind_sdk) avant toute commande,
# donc avant le moindre module ; ensuite ils ne sont plus relus sur
# core.module_base.
json_text: Any = None
status_text: Any = None


def _bind_sdk() -> None:
    """Lie json_text et status_text de core.module_base dans cette CLI
    (premier appel seulement)."""
    global json_text, status_text
    if json_text is None or status_text is None:
        from core.module_base import json_text as _jt, status_text as _st
        json_text, status_text = _jt, _st

# Releves a l'import de la CLI, avant tout code de module (meme processus) :
# l'ecriture du rapport n'appelle que ces references.
_MKSTEMP = tempfile.mkstemp
_OPEN = io.open
_FSYNC = os.fsync
_REPLACE = os.replace
_UNLINK = os.unlink

KINDS = ("username", "email", "domain", "phone", "social", "breach", "image", "meta")


# ---------------------------------------------------- utilitaires

def _force_utf8() -> None:
    """stdout/stderr en UTF-8 quel que soit le code page Windows."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
        except (AttributeError, ValueError, OSError):
            pass


def _tty() -> bool:
    try:
        return sys.stderr.isatty() and os.environ.get("NO_COLOR") in (None, "")
    except (AttributeError, ValueError):
        return False


def _red(s: str) -> str: return f"\033[31m{s}\033[0m" if _tty() else s
def _yellow(s: str) -> str: return f"\033[33m{s}\033[0m" if _tty() else s
def _green(s: str) -> str: return f"\033[32m{s}\033[0m" if _tty() else s


def _err(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def _setup_logging(verbose: bool) -> None:
    logging.basicConfig(
        level=logging.INFO if verbose else logging.WARNING,
        stream=sys.stderr,
        format="%(levelname)s %(name)s: %(message)s",
        force=True,
    )


def _modules_dirs(args: argparse.Namespace) -> list[Path]:
    from core.registry import BUNDLED_MODULES_DIR, env_modules_path
    given = [Path(d).expanduser() for d in (getattr(args, "modules_dir", None) or [])]
    return [*(given or [BUNDLED_MODULES_DIR]), *env_modules_path()]


def _atomic_write(path: Path, text: str) -> None:
    path = path.expanduser()
    parent = path.resolve().parent
    parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = _MKSTEMP(prefix=f".{path.name}.", suffix=".tmp", dir=parent)
    try:
        with _OPEN(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            _FSYNC(fh.fileno())
        _REPLACE(tmp, path)
    except BaseException:
        try:
            _UNLINK(tmp)
        except OSError:
            pass
        raise


def _dump(obj: Any) -> str:
    """Meme texte que json.dumps(obj, ensure_ascii=False, indent=2,
    default=str), ecrit par json_text (aucune fonction de json rappelee)."""
    _bind_sdk()
    return json_text(obj, indent=2)


def _json_line(obj: Any) -> str:
    """Meme texte que json.dumps(obj, ensure_ascii=False)."""
    _bind_sdk()
    return json_text(obj)


# Coupures de ligne et caracteres de controle : remplaces par une espace dans
# le markdown (aucune fausse ligne, section ou finding injecte par un module).
_MD_BREAKS = frozenset(map(chr, [*range(0x20), 0x7F, *range(0x80, 0xA0), 0x2028, 0x2029]))


def _md(text: Any) -> str:
    """Texte venu d'un module, sur une seule ligne et sans accent grave (il
    ne ferme plus le bloc de code ou il est ecrit)."""
    return "".join(" " if ch in _MD_BREAKS else ("'" if ch == "`" else ch)
                   for ch in str(text))


# ---------------------------------------------------- auto-kind detection

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_URL_RE = re.compile(r"^https?://", re.I)
_DOMAIN_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)"
                        r"(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$", re.I)
_PHONE_RE = re.compile(r"^\+?[0-9][0-9 .\-]{5,}[0-9]$")


def auto_detect_kind(value: str) -> str:
    v = value.strip()
    if _EMAIL_RE.match(v):
        return "email"
    if _URL_RE.match(v):
        return "domain"
    if _PHONE_RE.match(v):
        return "phone"
    if _DOMAIN_RE.match(v):
        return "domain"
    return "username"


# ---------------------------------------------------- engine bootstrap

_CACHE_CLASSES: Optional[tuple[type, type]] = None


def _cache_classes() -> tuple[type, type]:
    """(_InMemoryCache, _NamespacedCache), creees au premier usage avec la
    metaclasse du SDK (import paresseux de core.module_base, voir plus haut)
    puis scellees comme les classes du SDK : remises a tous les modules par
    ctx.cache, elles ne se modifient pas par `type(ctx.cache).get = ...` (un
    module ne lit ni ne reecrit ainsi le cache d'un autre)."""
    global _CACHE_CLASSES
    if _CACHE_CLASSES is not None:
        return _CACHE_CLASSES
    from core.module_base import _SEALED_CLASSES, _SdkClassMeta

    class _NamespacedCache(metaclass=_SdkClassMeta):
        """Cache d'un module (ctx.cache)."""
        __slots__ = ("_s",)

        def __init__(self, store: dict) -> None: self._s = store
        def get(self, k): return self._s.get(k)
        def set(self, k, v, ttl_s): self._s[k] = v
        def delete(self, k): self._s.pop(k, None)
        def has(self, k): return k in self._s
        def namespace(self, ns): return self

    class _InMemoryCache(metaclass=_SdkClassMeta):
        """Cache minimal avec namespace par module (pas de persistance)."""
        def __init__(self) -> None: self._s: dict[str, dict] = {}
        def namespace(self, ns: str) -> "_NamespacedCache":
            self._s.setdefault(ns, {})
            return _NamespacedCache(self._s[ns])

    _SEALED_CLASSES.update((_InMemoryCache, _NamespacedCache))
    _CACHE_CLASSES = (_InMemoryCache, _NamespacedCache)
    return _CACHE_CLASSES


def __getattr__(name: str) -> Any:
    """`from cli.cosint import _InMemoryCache` (ou _NamespacedCache)."""
    if name in ("_InMemoryCache", "_NamespacedCache"):
        return _cache_classes()[name == "_NamespacedCache"]
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def _translator(s: str, **k: Any) -> str:
    return s


def _http_factory(**kw: Any) -> Any:
    from core.http import make_http_client
    return make_http_client(**kw)


# ---------------------------------------------------- lookup command

def cmd_lookup(args: argparse.Namespace) -> int:
    _setup_logging(args.verbose)
    from core.engine import Engine
    from core.http import make_rate_bucket
    from core.module_base import Target
    from core.registry import Registry
    _bind_sdk()

    target_value = args.target.strip()
    if not target_value:
        _err("cosint: erreur: --target vide")
        return 1
    if len(target_value) > 256:
        _err("cosint: erreur: --target trop long (256 caracteres max)")
        return 1
    kind = args.kind if args.kind != "auto" else auto_detect_kind(target_value)
    target = Target(kind=kind, value=target_value)

    _err(f"[cosint] lookup kind={kind} modules={args.modules}")

    modules_list = None
    if args.modules and args.modules.strip() != "all":
        modules_list = [m.strip() for m in args.modules.split(",") if m.strip()]

    reg = Registry(modules_path=_modules_dirs(args), dev_mode=False)

    def progress(slug: str, status: str) -> None:
        _err(f"[cosint] {slug}: {status}")

    def partial_report(report: Any) -> None:
        # Rapport partiel ("partial": true) reecrit a chaque module termine :
        # si un module tue le processus, les resultats deja obtenus restent
        # lisibles. Le rapport final le remplace (meme ecriture atomique).
        _atomic_write(Path(args.out), _render_report(report, fmt="json"))

    engine = Engine(
        registry=reg,
        http_client_factory=_http_factory,
        rate_bucket_factory=make_rate_bucket,
        cache=_cache_classes()[0](),
        translator=_translator,
        global_timeout_s=args.timeout,
        on_progress=progress,
        verbose=args.verbose,
        on_partial_report=partial_report if (args.out and args.format == "json") else None,
    )

    # Les print() des modules partent sur stderr : stdout reste propre.
    real_stdout = sys.stdout
    sys.stdout = sys.stderr
    try:
        report = engine.run(target, modules=modules_list)
        out = _render_report(report, fmt=args.format)
        if args.out:
            _atomic_write(Path(args.out), out)
            _err(f"[cosint] rapport ecrit: {args.out}")
        else:
            real_stdout.write(out + "\n")
            real_stdout.flush()
    finally:
        sys.stdout = real_stdout

    # Texte releve a l'import (jamais .value d'un membre partage).
    statuses = [status_text(o.status) for o in report.outcomes]
    if modules_list:
        known = {o.slug for o in report.outcomes}
        missing = [m for m in modules_list if m not in known]
        if missing:
            _err(f"[cosint] non eligibles ou inconnus: {', '.join(missing)}")
    if not statuses:
        _err(_yellow("[cosint] aucun module eligible"))
        return 1
    if all(s == "blocked" for s in statuses):
        return 2
    if all(s == "error" for s in statuses):
        return 3
    return 0


# ---------------------------------------------------- module commands

def cmd_module_list(args: argparse.Namespace) -> int:
    _setup_logging(False)
    from core.registry import Registry
    reg = Registry(modules_path=_modules_dirs(args), dev_mode=False)
    reg.discover_modules()
    entries = reg.contract_list()
    if args.format == "json":
        print(_json_line({"cosint_version": __version__, "modules": entries}))
        return 0
    if not entries:
        print("(aucun module decouvert)")
        return 0
    print(f"{'kind':<10} {'slug':<30} {'version':<10} {'tier':<12} state")
    print("-" * 78)
    for e in entries:
        print(f"{e['kind']:<10} {e['slug']:<30} {e['version']:<10} "
              f"{e['trust_tier']:<12} {e['state']}")
        for i in e["issues"]:
            print(f"    [{i['severity']}] {i['code']} {i['message']}")
    return 0


def _new_result(args: argparse.Namespace, ok: bool, **kw: Any) -> int:
    if args.format == "json":
        print(_json_line({"ok": ok, **kw}))
    elif ok:
        print(f"Module cree : {kw.get('path')}")
        print("Etapes suivantes : relire LEGAL.md, ajuster les fixtures, "
              f"puis `cosint module lint {kw.get('path')}`.")
    else:
        _err(f"cosint: erreur: {kw.get('error')}")
    return 0 if ok else 1


def cmd_module_new(args: argparse.Namespace) -> int:
    from cli.scaffold import ScaffoldError, ScaffoldSpec, create_module, fill_interactively
    spec = ScaffoldSpec(
        slug=args.slug or "",
        kind=args.kind or "",
        targets=[t for t in (args.targets or "").split(",") if t.strip()],
        name=args.name or "",
        author=args.author or "",
        contact=args.contact or "",
        url_template=args.url_template or "",
        description=args.description or "",
        license=args.license or "MIT",
    )
    try:
        if not args.no_input and args.format != "json":
            spec = fill_interactively(spec)
        dest = Path(args.dest).expanduser() if args.dest else Path.cwd() / "modules"
        path = create_module(spec, dest)
    except ScaffoldError as exc:
        return _new_result(args, False, error=str(exc))
    except OSError as exc:
        return _new_result(args, False, error=f"ecriture impossible: {exc}")
    return _new_result(args, True, slug=path.name, path=str(path))


def cmd_module_lint(args: argparse.Namespace) -> int:
    from core.linter import lint_module
    report = lint_module(Path(args.path), scan_secrets=True)
    if args.format == "json":
        # "manifest" : identite lue par l'application a l'import d'un dossier
        # (parseLintIdentity, src/shared/cosintModules.ts). author = nom seul,
        # jamais l'adresse de contact ; null si le manifeste est illisible.
        mf = report.manifest
        identity = None if mf is None else {
            "slug": mf.slug,
            "name": mf.name,
            "version": mf.version,
            "kind": mf.kind.value,
            "trust_tier": mf.trust_tier.value,
            "author": mf.author.name,
            "domains": list(mf.scope.domains),
        }
        print(_json_line({"ok": report.ok, "issues": report.contract_issues(),
                          "manifest": identity}))
    else:
        for issue in report.issues:
            colour = _red if issue.severity == "error" else _yellow
            loc = f" ({issue.path}:{issue.line})" if issue.line else ""
            print(colour(f"[{issue.severity}] {issue.code} {issue.message}{loc}"))
        print(_green("lint OK") if report.ok else _red("lint ECHEC"))
    return 0 if report.ok else 1


def cmd_module_probe(args: argparse.Namespace) -> int:
    _setup_logging(False)
    from core.probe import admit
    from core.registry import Registry

    name = args.name
    as_path = Path(name).expanduser()
    payload: dict[str, Any]
    if (as_path / "manifest.yaml").is_file():
        root = as_path.resolve()
        verdict = admit(root, run_fixtures=True)
        payload = {
            "slug": verdict.lint.manifest.slug if verdict.lint.manifest else root.name,
            "path": str(root),
            "issues": verdict.lint.contract_issues(),
            "probes": [p.__dict__ for p in verdict.probes],
        }
        ok = verdict.lint.ok and bool(verdict.probes) and verdict.admitted
    else:
        reg = Registry(modules_path=_modules_dirs(args), dev_mode=False)
        records = reg.discover_modules()
        rec = next((r for r in records.values() if r.slug == name), None)
        refused = next((x for x in reg.refused if x.slug == name), None)
        if rec is None:
            payload = {"slug": name, "path": str(refused.source_path) if refused else None,
                       "issues": refused.issues if refused else [],
                       "probes": [], "error": "module refuse au gate" if refused
                       else "module introuvable"}
            ok = False
        else:
            verdict = admit(rec.source_path, run_fixtures=True)
            payload = {
                "slug": rec.slug, "path": str(rec.source_path),
                "issues": verdict.lint.contract_issues(),
                "probes": [p.__dict__ for p in verdict.probes],
            }
            ok = verdict.lint.ok and bool(verdict.probes) and verdict.admitted
    payload = {"ok": ok, **payload}
    if args.format == "json":
        print(_json_line(payload))
    else:
        if payload.get("error"):
            _err(_red(f"{name}: {payload['error']}"))
        for i in payload.get("issues") or []:
            print(f"[{i.get('severity')}] {i.get('code')} {i.get('message')}")
        for p in payload["probes"]:
            colour = _green if p["status"] == "PASS" else _red
            print(colour(f"{p['status']:<4} {p['fixture']:<10} {p['detail']}"))
        print(_green("probe OK") if ok else _red("probe ECHEC"))
    return 0 if ok else 1


# ---------------------------------------------------- market commands

def cmd_market_index(args: argparse.Namespace) -> int:
    from cli.market_index import (
        DEFAULT_BUNDLED_DIR, DEFAULT_MARKET_DIR, MarketIndexError, build_index,
        index_path, is_up_to_date, render_index,
    )
    market_dir = Path(args.market_dir).expanduser() if args.market_dir else DEFAULT_MARKET_DIR
    bundled_dir = Path(args.bundled_dir).expanduser() if args.bundled_dir else DEFAULT_BUNDLED_DIR
    if not market_dir.is_dir():
        _err(f"cosint: erreur: dossier du Market introuvable: {market_dir}")
        return 1
    try:
        index = build_index(market_dir, bundled_dir)
        text = render_index(index)
    except MarketIndexError as exc:
        for line in exc.errors:
            _err(_red(f"[market] {line}"))
        _err(_red(f"index du Market REFUSE ({len(exc.errors)} erreur(s))"))
        return 1
    target = index_path(market_dir)
    summary = f"{len(index['modules'])} module(s), {len(index['included'])} inclus"
    if args.check:
        if is_up_to_date(market_dir, text):
            print(f"index a jour: {target} ({summary})")
            return 0
        _err(_red(f"index PAS a jour: {target} — relancer "
                  f"`python -m cli.cosint market index` depuis cosint/"))
        return 1
    _atomic_write(target, text)
    print(f"index ecrit: {target} ({summary})")
    return 0


# ---------------------------------------------------- rendering

def _render_report(report: Any, *, fmt: str) -> str:
    if fmt == "json":
        return _dump(report.to_dict())
    return _render_markdown(report)


def _render_markdown(report: Any) -> str:
    """Rapport lisible. Findings : valeurs figees par l'engine ; cible relue
    par les descripteurs d'origine (jamais par un attribut de classe qu'un
    module aurait remplace). Tout texte venu d'un module (erreur, champ,
    valeur, site...) passe par _md : une seule ligne, sans accent grave."""
    from core.engine import _finding_to_dict
    from core.module_base import target_values
    _bind_sdk()
    kind, value, _locale, _hints = target_values(report.target)
    lines: list[str] = []
    lines.append(f"# Rapport cosint — `{_md(value)}` (kind={_md(kind)})")
    lines.append("")
    lines.append(f"- **Run ID** : `{report.run_id}`")
    lines.append(f"- **Debut** : {report.started_at.isoformat()}")
    lines.append(f"- **Fin** : {report.finished_at.isoformat()}")
    duration = (report.finished_at - report.started_at).total_seconds()
    lines.append(f"- **Duree** : {duration:.2f}s")
    lines.append(f"- **Modules executes** : {len(report.outcomes)}")
    lines.append(f"- **Findings totaux** : {report.total_findings}")
    lines.append("")
    for o in report.outcomes:
        lines.append(f"## {_md(o.slug)}@{_md(o.version)}")
        lines.append(f"- status : `{status_text(o.status)}`  duree : {o.duration_s:.2f}s  "
                     f"findings : {len(o.findings)}")
        if o.error:
            lines.append(f"- erreur : `{_md(o.error)}`")
        if o.blocked_reason:
            lines.append(f"- blocked_reason : `{_md(o.blocked_reason)}`")
        if getattr(o, "pii_dropped", 0):
            lines.append("- ecartes (champ hors pii_classes ou Finding illisible) : "
                         f"{o.pii_dropped}")
        lines.append("")
        for f in o.findings:
            d = _finding_to_dict(f)
            lines.append(f"- **{_md(d['field'])}** = `{_md(d['value'])}` "
                         f"(confidence={d['confidence']:.2f}, site={_md(d['site'])})")
        lines.append("")
    if report.correlations:
        lines.append("## Entites correlees")
        lines.append("")
        for ent in report.correlations:
            lines.append(f"### {_md(ent['bucket'])} : `{_md(ent['representative_value'])}`")
            lines.append(f"- confidence agregee : {ent['aggregate_confidence']}")
            lines.append(f"- sources : {_md(', '.join(ent['sources']))}")
            lines.append(f"- trust_tiers : {_md(', '.join(ent['trust_tiers']))}")
            lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------- argparse

class _Parser(argparse.ArgumentParser):
    """Erreur d'usage => code 1 (et non 2, reserve a « tout bloque »)."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: erreur: {message}\n")


def _timeout(raw: str) -> float:
    try:
        v = float(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("nombre de secondes attendu") from exc
    if not 0 < v <= 3600:
        raise argparse.ArgumentTypeError("doit etre dans ]0, 3600]")
    return v


def _add_modules_dir(p: argparse.ArgumentParser) -> None:
    p.add_argument("--modules-dir", action="append", default=[], metavar="DOSSIER",
                   help="Dossier de modules (repetable). Defaut : modules/ du paquet.")


def build_parser() -> argparse.ArgumentParser:
    p = _Parser(
        prog="cosint",
        description="cosint — moteur de modules OSINT (sources publiques, lecture seule).",
    )
    p.add_argument("--version", action="version", version=f"cosint {__version__}")
    sub = p.add_subparsers(dest="command", required=True, parser_class=_Parser)

    pl = sub.add_parser("lookup", help="Lance une recherche sur une cible.")
    pl.add_argument("--target", required=True)
    pl.add_argument("--kind", default="auto", choices=["auto", *KINDS])
    pl.add_argument("--modules", default="all")
    pl.add_argument("--format", default="markdown", choices=["markdown", "json"])
    pl.add_argument("--out", default=None, help="Fichier de sortie (ecriture atomique).")
    pl.add_argument("--timeout", type=_timeout, default=90.0,
                    help="Budget temps global en secondes (defaut 90).")
    _add_modules_dir(pl)
    pl.add_argument("-v", "--verbose", action="store_true", default=False)
    pl.set_defaults(func=cmd_lookup)

    pm = sub.add_parser("module", help="Gestion des modules.")
    msub = pm.add_subparsers(dest="mcommand", required=True, parser_class=_Parser)

    pml = msub.add_parser("list", help="Lister les modules (admis et refuses).")
    pml.add_argument("--format", default="text", choices=["text", "json"])
    _add_modules_dir(pml)
    pml.set_defaults(func=cmd_module_list)

    pmn = msub.add_parser("new", help="Generer un nouveau module.")
    pmn.add_argument("slug")
    pmn.add_argument("--kind", choices=list(KINDS), default=None)
    pmn.add_argument("--targets", default="")
    pmn.add_argument("--name", default="")
    pmn.add_argument("--author", default="")
    pmn.add_argument("--contact", default="")
    pmn.add_argument("--url-template", default="")
    pmn.add_argument("--description", default="")
    pmn.add_argument("--license", default="MIT")
    pmn.add_argument("--dest", default=None, help="Dossier parent (defaut ./modules).")
    pmn.add_argument("--format", default="text", choices=["text", "json"])
    pmn.add_argument("--no-input", action="store_true", default=False)
    pmn.set_defaults(func=cmd_module_new)

    pli = msub.add_parser("lint", help="Lint statique d'un dossier module.")
    pli.add_argument("path")
    pli.add_argument("--format", default="text", choices=["text", "json"])
    pli.set_defaults(func=cmd_module_lint)

    pp = msub.add_parser("probe", help="Rejoue les fixtures d'un module (hors ligne).")
    pp.add_argument("name", help="slug ou dossier du module")
    pp.add_argument("--format", default="text", choices=["text", "json"])
    _add_modules_dir(pp)
    pp.set_defaults(func=cmd_module_probe)

    pk = sub.add_parser("market", help="Catalogue local des modules optionnels (market/).")
    ksub = pk.add_subparsers(dest="kcommand", required=True, parser_class=_Parser)
    pki = ksub.add_parser("index", help="Generer ou verifier market/index.json.")
    pki.add_argument("--market-dir", default=None, metavar="DOSSIER",
                     help="Dossier du Market (defaut : market/ du paquet).")
    pki.add_argument("--bundled-dir", default=None, metavar="DOSSIER",
                     help="Dossier des modules livres (defaut : modules/ du paquet).")
    pki.add_argument("--check", action="store_true", default=False,
                     help="Ne rien ecrire ; code 1 si index.json differe.")
    pki.set_defaults(func=cmd_market_index)

    return p


def main(argv: Optional[list[str]] = None) -> int:
    _force_utf8()
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        _bind_sdk()  # avant la commande, donc avant tout module (voir plus haut)
        return int(args.func(args))
    except KeyboardInterrupt:
        _err("cosint: interrompu")
        return 1
    except Exception as exc:  # jamais de traceback brut cote Electron
        _err(f"cosint: erreur interne: {type(exc).__name__}: {exc}")
        if getattr(args, "verbose", False):
            import traceback
            traceback.print_exc()
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
