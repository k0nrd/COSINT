"""cli/scaffold.py — generation d'un module (`cosint module new`).

Genere un module « verification d'existence de profil » conforme au SDK :
manifest.yaml, module.py, LEGAL.md, README.md, fixtures/ et
tests/test_<slug>.py (hors ligne). Le module genere passe `module lint` et
apparait `declared` dans `module list`.

Securite du rendu : aucun moteur de template externe (string.Template de la
stdlib). Toute chaine saisie par l'utilisateur est nettoyee (caracteres de
controle retires) puis inseree via json.dumps — une chaine JSON est un
litteral valide a la fois en YAML et en Python — jamais par concatenation
brute. Le rendu se fait dans un dossier temporaire du dossier cible, est
verifie (manifeste + lint), puis renomme atomiquement en DEST/<slug>.

Usage autonome (equivalent a `cosint module new`) :
    python -m cli.scaffold <slug> --kind social --url-template "https://site.tld/{target}" \
        --author "Alice" --contact https://site.tld/abuse --dest ./modules --no-input
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import re
import shutil
import string
import sys
import tempfile
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import urlparse

SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}$")
EMAIL_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$")
AUTHOR_RE = re.compile(r"^(?P<name>.+?)\s*<(?P<email>[^<>\s]+@[^<>\s]+)>$")
HOST_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)"
                     r"(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")

VALID_KINDS = ("username", "email", "breach", "social",
               "domain", "phone", "image", "meta")
SPDX_ALLOWED = (
    "MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC",
    "MPL-2.0", "LGPL-3.0-only", "LGPL-3.0-or-later",
    "GPL-3.0-only", "GPL-3.0-or-later", "AGPL-3.0-only",
    "AGPL-3.0-or-later", "Unlicense", "CC0-1.0",
)

TEMPLATES_DIR = Path(__file__).resolve().parent / "templates" / "module_scaffold"

# (template, chemin genere)
TREE: tuple[tuple[str, str], ...] = (
    ("manifest.yaml.tmpl", "manifest.yaml"),
    ("module.py.tmpl", "module.py"),
    ("LEGAL.md.tmpl", "LEGAL.md"),
    ("README.md.tmpl", "README.md"),
    ("test_module.py.tmpl", "tests/test_{slug}.py"),
    ("hit.html.tmpl", "fixtures/hit.html"),
    ("miss.html.tmpl", "fixtures/miss.html"),
    ("cf_challenge.html.tmpl", "fixtures/cf_challenge.html"),
)


class ScaffoldError(ValueError):
    """Entree invalide ou generation impossible (message utilisateur)."""


@dataclass
class ScaffoldSpec:
    slug: str
    kind: str
    url_template: str
    author: str
    contact: str
    name: str = ""
    targets: list[str] = field(default_factory=list)
    description: str = ""
    license: str = "MIT"


# ------------------------------------------------- nettoyage / validation

def clean_text(value: object, *, limit: int) -> str:
    """Retire caracteres de controle, separateurs de ligne et surrogates."""
    s = str(value or "")
    s = "".join(
        " " if unicodedata.category(c) in ("Zl", "Zp") or c in "\r\n\t"
        else c
        for c in s
        if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co", "Cn") or c in "\r\n\t"
    )
    s = re.sub(r"\s+", " ", s).strip()
    return s[:limit]


def _md(value: str) -> str:
    """Echappement Markdown minimal (texte libre dans README / LEGAL)."""
    return re.sub(r"([\\`*_\[\]<>#|!])", r"\\\1", value)


def parse_url_template(raw: str) -> tuple[str, str]:
    """Valide le gabarit et retourne (gabarit, host)."""
    tpl = clean_text(raw, limit=500).replace(" ", "")
    if not tpl:
        raise ScaffoldError("--url-template requis")
    if not tpl.lower().startswith("https://"):
        raise ScaffoldError("le gabarit d'URL doit commencer par https://")
    if "{target}" not in tpl:
        raise ScaffoldError("le gabarit d'URL doit contenir {target}")
    probe = tpl.replace("{target}", "cosint")
    if "{" in probe or "}" in probe:
        raise ScaffoldError("seul le marqueur {target} est autorise entre accolades")
    parsed = urlparse(tpl)
    if "{target}" in parsed.netloc:
        raise ScaffoldError("{target} ne peut pas faire partie du nom d'hote")
    if parsed.username or parsed.password or "@" in parsed.netloc:
        raise ScaffoldError("identifiants interdits dans le gabarit d'URL")
    if ":" in parsed.netloc:
        raise ScaffoldError("port explicite interdit dans le gabarit d'URL")
    if parsed.fragment:
        raise ScaffoldError("fragment (#...) interdit dans le gabarit d'URL")
    host = (parsed.hostname or "").lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise ScaffoldError(f"nom d'hote invalide: {exc}") from exc
    if not HOST_RE.match(host) or host in ("localhost",) or host.endswith(".localhost"):
        raise ScaffoldError(f"nom d'hote invalide ou local: {host!r}")
    if re.fullmatch(r"[0-9.]+", host):
        raise ScaffoldError("adresse IP interdite : utiliser un nom de domaine")
    return f"https://{host}{tpl[len('https://') + len(parsed.netloc):]}", host


def validate_spec(spec: ScaffoldSpec) -> ScaffoldSpec:
    slug = clean_text(spec.slug, limit=64)
    if not SLUG_RE.match(slug):
        raise ScaffoldError(
            "slug invalide : 3 a 40 caracteres, minuscules/chiffres/_, commence par une lettre"
        )
    kind = clean_text(spec.kind, limit=16)
    if kind not in VALID_KINDS:
        raise ScaffoldError(f"--kind invalide (attendu: {', '.join(VALID_KINDS)})")
    targets: list[str] = []
    for t in spec.targets or [kind]:
        t = clean_text(t, limit=16)
        if not t:
            continue
        if t not in VALID_KINDS:
            raise ScaffoldError(f"--targets: type inconnu {t!r}")
        if t not in targets:
            targets.append(t)
    if not targets:
        targets = [kind]
    url_template, _host = parse_url_template(spec.url_template)
    author = clean_text(spec.author, limit=200)
    if not author:
        raise ScaffoldError("--author requis")
    contact = clean_text(spec.contact, limit=300).replace(" ", "")
    if not contact:
        raise ScaffoldError("--contact requis (URL https ou email)")
    if not (EMAIL_RE.match(contact) or re.match(r"^https?://[^\s]+$", contact)):
        raise ScaffoldError("--contact doit etre une URL http(s) ou une adresse email")
    name = clean_text(spec.name, limit=200) or " ".join(p.capitalize() for p in slug.split("_"))
    lic = clean_text(spec.license, limit=40) or "MIT"
    if lic not in SPDX_ALLOWED:
        raise ScaffoldError(f"--license hors liste SPDX ({', '.join(SPDX_ALLOWED)})")
    return ScaffoldSpec(
        slug=slug, kind=kind, targets=targets, url_template=url_template,
        author=author, contact=contact, name=name,
        description=clean_text(spec.description, limit=500), license=lic,
    )


# ------------------------------------------------- rendu

def _j(value: str) -> str:
    """Litteral JSON : valide en YAML (double-quoted) ET en Python."""
    return json.dumps(value, ensure_ascii=False)


def render_files(spec: ScaffoldSpec, *, today: Optional[str] = None) -> dict[str, str]:
    """Rend tous les fichiers du module (chemin relatif -> contenu)."""
    spec = validate_spec(spec)
    url_template, host = parse_url_template(spec.url_template)
    today = today or _dt.datetime.now(_dt.timezone.utc).date().isoformat()

    author_name, author_email = spec.author, None
    m = AUTHOR_RE.match(spec.author)
    if m:
        author_name, author_email = clean_text(m.group("name"), limit=120), m.group("email")
    author_name = author_name[:120] or "Auteur"
    if EMAIL_RE.match(spec.contact):
        contact_key, contact_val = "email", spec.contact
    elif author_email:
        contact_key, contact_val = "email", author_email
    else:
        contact_key, contact_val = "url", spec.contact

    description = spec.description or f"Verifie l'existence d'un profil public sur {host}."
    site_url = f"https://{host}/"
    legal_fr = (
        f"Ce module verifie uniquement l'existence d'une page de profil publique sur {host}. "
        f"Base legale : interet legitime (RGPD art. 6.1.f) sur des donnees publiees "
        f"volontairement. Respect de robots.txt et des CGU du site, aucun contournement. "
        f"Contact de retrait : {spec.contact}"
    )
    legal_en = (
        f"This module only checks whether a public profile page exists on {host}. "
        f"Legal basis: legitimate interest (GDPR art. 6.1.f) on voluntarily published "
        f"public data. Respects robots.txt and the site Terms, no bypass. "
        f"Takedown contact: {spec.contact}"
    )
    values = {
        "slug": spec.slug,
        "kind": spec.kind,
        "license": spec.license,
        "today": today,
        "domain": host,
        "name_json": _j(spec.name),
        "description_json": _j(description),
        "author_name_json": _j(author_name),
        "author_contact_key": contact_key,
        "author_contact_json": _j(contact_val),
        "targets_yaml": "\n".join(f"  - {_j(t)}" for t in spec.targets),
        "domain_json": _j(host),
        "site_url_json": _j(site_url),
        "legal_fr_json": _j(legal_fr),
        "legal_en_json": _j(legal_en),
        "url_template_py": _j(url_template),
        "domain_py": _j(host),
        "name_md": _md(spec.name),
        "author_md": _md(author_name),
        "contact_md": _md(spec.contact),
    }
    out: dict[str, str] = {}
    for tmpl_name, rel in TREE:
        src = (TEMPLATES_DIR / tmpl_name).read_text(encoding="utf-8")
        try:
            out[rel.format(slug=spec.slug)] = string.Template(src).substitute(values)
        except (KeyError, ValueError) as exc:
            raise ScaffoldError(f"gabarit {tmpl_name} invalide: {exc}") from exc
    return out


def create_module(spec: ScaffoldSpec, dest: Path) -> Path:
    """Genere DEST/<slug> atomiquement. Refuse si le dossier existe deja."""
    from core.linter import lint_module

    spec = validate_spec(spec)
    files = render_files(spec)
    dest = Path(dest).expanduser().resolve()
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ScaffoldError(f"dossier cible inaccessible: {exc}") from exc
    final = dest / spec.slug
    if final.exists():
        raise ScaffoldError(f"le dossier existe deja: {final}")
    tmp = Path(tempfile.mkdtemp(prefix=f".{spec.slug}-", dir=dest))
    try:
        for rel, content in files.items():
            p = tmp / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(content, encoding="utf-8", newline="\n")
        report = lint_module(tmp, scan_secrets=False)
        if not report.ok:
            msgs = "; ".join(f"{i.code} {i.message}" for i in report.errors[:3])
            raise ScaffoldError(f"le module genere ne passe pas le lint: {msgs}")
        if final.exists():
            raise ScaffoldError(f"le dossier existe deja: {final}")
        os.rename(tmp, final)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return final


# ------------------------------------------------- saisie interactive

def _ask(label: str, validator: Callable[[str], bool]) -> str:
    """Invite sur stderr, reponse sur stdin (jamais d'ecriture sur stdout)."""
    for _ in range(3):
        print(f"{label} : ", end="", file=sys.stderr, flush=True)
        line = sys.stdin.readline()
        if not line:
            break
        val = line.strip()
        if validator(val):
            return val
        print("  valeur invalide, recommencer.", file=sys.stderr)
    raise ScaffoldError(f"valeur manquante: {label}")


def fill_interactively(spec: ScaffoldSpec) -> ScaffoldSpec:
    if not spec.kind:
        spec.kind = _ask(f"Type ({'/'.join(VALID_KINDS)})", lambda v: v in VALID_KINDS)
    if not spec.url_template:
        spec.url_template = _ask("Gabarit d'URL (https://site.tld/{target})",
                                 lambda v: v.startswith("https://") and "{target}" in v)
    if not spec.author:
        spec.author = _ask("Auteur", bool)
    if not spec.contact:
        spec.contact = _ask("Contact (URL ou email)", bool)
    return spec


# ------------------------------------------------- CLI autonome

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m cli.scaffold",
                                 description="Genere un module cosint.")
    ap.add_argument("slug")
    ap.add_argument("--kind", default="")
    ap.add_argument("--targets", default="")
    ap.add_argument("--name", default="")
    ap.add_argument("--author", default="")
    ap.add_argument("--contact", default="")
    ap.add_argument("--url-template", default="")
    ap.add_argument("--description", default="")
    ap.add_argument("--license", default="MIT")
    ap.add_argument("--dest", default="modules")
    ap.add_argument("--no-input", action="store_true")
    args = ap.parse_args(argv)
    spec = ScaffoldSpec(
        slug=args.slug, kind=args.kind,
        targets=[t for t in args.targets.split(",") if t.strip()],
        name=args.name, author=args.author, contact=args.contact,
        url_template=args.url_template, description=args.description,
        license=args.license,
    )
    try:
        if not args.no_input:
            spec = fill_interactively(spec)
        path = create_module(spec, Path(args.dest))
    except ScaffoldError as exc:
        print(f"erreur: {exc}", file=sys.stderr)
        return 1
    print(str(path))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
