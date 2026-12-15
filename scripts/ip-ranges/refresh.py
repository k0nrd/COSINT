#!/usr/bin/env python3
"""Plages d'adresses publiees par les operateurs -> donnees du module ip_network_report.

Outil de MAINTENEUR (depot uniquement, jamais livre). Il transforme les
fichiers officiels de plages d'adresses (AWS, Google, Cloudflare, Fastly,
Oracle, GitHub) en fichiers compacts `cidr,provider,service` et ecrit le
catalogue `catalog.json` (source, date du releve, empreinte de chaque fichier).

Trois usages :

    refresh.py --check
        Hors ligne. Verifie que les fichiers livres correspondent au catalogue
        (empreinte, nombre de lignes, format, limites du Market). Code 0 ou 1.

    refresh.py --from-dir DOSSIER --retrieved AAAA-MM-JJ [--only aws,google]
        Hors ligne. Construit les fichiers a partir de fichiers bruts deja
        telecharges (noms attendus : colonne « raw » de PROVIDERS).

    refresh.py --download [--only aws,google]
        EN LIGNE : une requete GET par fichier officiel (8 au plus), depuis la
        connexion du mainteneur, avec un User-Agent qui nomme le projet. A ne
        lancer qu'au moment d'une publication, apres avoir relu les conditions
        des pages listees dans LEGAL.md.

Un operateur dont un fichier brut manque ou est illisible n'est PAS reconstruit :
ses fichiers et son entree de catalogue restent tels quels. Bibliotheque
standard uniquement.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import ipaddress
import json
import re
import sys
import tempfile
import urllib.request
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
RANGES_DIR = REPO_ROOT / "cosint" / "market" / "ip_network_report" / "data" / "ranges"
CATALOG_NAME = "catalog.json"
CSV_HEADER = "cidr,provider,service"

# Limites du Market (cli/market_index.py LIMITS) : 512 Kio par fichier. Marge
# gardee pour ne pas devoir redecouper a la premiere plage ajoutee en amont.
MAX_FILE_BYTES = 480_000
MARKET_FILE_BYTES = 524_288
MARKET_MODULE_BYTES = 2_097_152
MAX_SERVICE_LEN = 80
USER_AGENT = "cosint-ip-ranges-refresh/1.0 (+https://github.com/k0nrd/COSINT)"
DOWNLOAD_TIMEOUT_S = 30
DOWNLOAD_MAX_BYTES = 16 * 1024 * 1024

Row = tuple[str, str]  # (cidr normalise, service)

_FILE_RE = re.compile(r"^[a-z0-9_]{1,40}\.csv\Z")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")
_SPACES_RE = re.compile(r"\s+")


class RawError(Exception):
    """Fichier brut absent, illisible ou d'une forme inattendue."""


# ------------------------------------------------------------------ outils

def _net(text: object) -> Optional[str]:
    """CIDR normalise (reseau public uniquement), sinon None."""
    if not isinstance(text, str):
        return None
    try:
        net = ipaddress.ip_network(text.strip(), strict=False)
    except ValueError:
        return None
    if not net.network_address.is_global:
        return None
    return str(net)


def _label(*parts: object) -> str:
    """Libelle de service : sans virgule ni saut de ligne, borne."""
    kept = []
    for part in parts:
        if not isinstance(part, str):
            continue
        text = _SPACES_RE.sub(" ", part.replace(",", ";")).strip()
        if text:
            kept.append(text)
    return " · ".join(kept)[:MAX_SERVICE_LEN]


def _json(data: bytes) -> Any:
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise RawError(f"JSON illisible ({exc})") from exc


def _merge(pairs: Iterable[tuple[Optional[str], str]]) -> list[Row]:
    """Une ligne par CIDR ; les services d'un meme CIDR sont reunis."""
    by_cidr: dict[str, list[str]] = {}
    for cidr, service in pairs:
        if cidr is None:
            continue
        seen = by_cidr.setdefault(cidr, [])
        if service and service not in seen:
            seen.append(service)
    rows: list[Row] = []
    for cidr, services in by_cidr.items():
        rows.append((cidr, " / ".join(sorted(services))[:MAX_SERVICE_LEN]))
    rows.sort(key=lambda r: _sort_key(r[0]))
    return rows


def _sort_key(cidr: str) -> tuple[int, int, int]:
    net = ipaddress.ip_network(cidr)
    return (net.version, int(net.network_address), net.prefixlen)


# ------------------------------------------------- analyseurs par operateur

def parse_aws(raw: dict[str, bytes]) -> list[Row]:
    data = _json(raw["aws.json"])
    if not isinstance(data, dict):
        raise RawError("objet JSON attendu")
    grouped: dict[tuple[str, str], list[str]] = {}
    for key, field in (("prefixes", "ip_prefix"), ("ipv6_prefixes", "ipv6_prefix")):
        items = data.get(key)
        if not isinstance(items, list):
            raise RawError(f"cle {key!r} absente")
        for item in items:
            if not isinstance(item, dict):
                continue
            cidr = _net(item.get(field))
            if cidr is None:
                continue
            region = item.get("region") if isinstance(item.get("region"), str) else ""
            service = item.get("service") if isinstance(item.get("service"), str) else ""
            grouped.setdefault((cidr, region), []).append(service)
    pairs: list[tuple[Optional[str], str]] = []
    for (cidr, region), services in grouped.items():
        # « AMAZON » couvre toutes les plages : ne le garder que s'il est seul.
        specific = sorted({s for s in services if s and s != "AMAZON"})
        pairs.append((cidr, _label("/".join(specific) or "AMAZON", region)))
    return _merge(pairs)


def parse_google(raw: dict[str, bytes]) -> list[Row]:
    cloud = _json(raw["gcp_cloud.json"])
    goog = _json(raw["google_goog.json"])
    pairs: list[tuple[Optional[str], str]] = []
    for data, default in ((cloud, "Google Cloud"), (goog, "")):
        items = data.get("prefixes") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise RawError("cle 'prefixes' absente")
        for item in items:
            if not isinstance(item, dict):
                continue
            cidr = _net(item.get("ipv4Prefix") or item.get("ipv6Prefix"))
            if default:
                service = item.get("service") if isinstance(item.get("service"), str) else default
                pairs.append((cidr, _label(service, item.get("scope"))))
            else:
                pairs.append((cidr, ""))
    return _merge(pairs)


def parse_cloudflare(raw: dict[str, bytes]) -> list[Row]:
    pairs: list[tuple[Optional[str], str]] = []
    for name in ("cloudflare_v4.txt", "cloudflare_v6.txt"):
        if name not in raw:
            continue
        try:
            text = raw[name].decode("utf-8")
        except UnicodeDecodeError as exc:
            raise RawError(f"{name}: texte illisible") from exc
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        nets = [_net(ln) for ln in lines]
        if not lines or any(n is None for n in nets):
            raise RawError(f"{name}: une ligne n'est pas un CIDR public")
        pairs.extend((n, "") for n in nets)
    return _merge(pairs)


def parse_fastly(raw: dict[str, bytes]) -> list[Row]:
    data = _json(raw["fastly.json"])
    if not isinstance(data, dict) or not isinstance(data.get("addresses"), list):
        raise RawError("cle 'addresses' absente")
    items = list(data["addresses"]) + list(data.get("ipv6_addresses") or [])
    return _merge((_net(item), "") for item in items)


def parse_oracle(raw: dict[str, bytes]) -> list[Row]:
    data = _json(raw["oracle.json"])
    regions = data.get("regions") if isinstance(data, dict) else None
    if not isinstance(regions, list):
        raise RawError("cle 'regions' absente")
    pairs: list[tuple[Optional[str], str]] = []
    for region in regions:
        if not isinstance(region, dict) or not isinstance(region.get("cidrs"), list):
            continue
        for item in region["cidrs"]:
            if not isinstance(item, dict):
                continue
            tags = item.get("tags") if isinstance(item.get("tags"), list) else []
            names = "/".join(sorted({t for t in tags if isinstance(t, str) and t}))
            pairs.append((_net(item.get("cidr")), _label(names, region.get("region"))))
    return _merge(pairs)


# Cles de api.github.com/meta qui portent des plages. « actions » est ecartee :
# ce sont des plages entieres d'un hebergeur tiers d'ou peuvent partir les
# executeurs, pas des adresses propres a GitHub. Les ranger sous « GitHub »
# attribuerait a tort des milliers de reseaux.
GITHUB_KEYS = ("hooks", "web", "api", "git", "github_enterprise_importer", "packages",
               "pages", "importer", "actions_macos", "codespaces", "copilot",
               "shared_ingress")


def parse_github(raw: dict[str, bytes]) -> list[Row]:
    data = _json(raw["github_meta.json"])
    if not isinstance(data, dict) or not isinstance(data.get("web"), list):
        raise RawError("cle 'web' absente")
    pairs: list[tuple[Optional[str], str]] = []
    for key in GITHUB_KEYS:
        items = data.get(key)
        if not isinstance(items, list):
            continue
        pairs.extend((_net(item), key) for item in items)
    return _merge(pairs)


# id, nom affiche, fichiers bruts (nom local, URL officielle, obligatoire),
# page des conditions, conditions lues ou non (rapport de recherche du
# 2026-11-17), analyseur.
PROVIDERS: tuple[dict[str, Any], ...] = (
    {
        "id": "aws", "provider": "Amazon Web Services",
        "sources": (("aws.json", "https://ip-ranges.amazonaws.com/ip-ranges.json", True),),
        "terms_url": "https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html",
        "terms_read": True, "parse": parse_aws,
    },
    {
        "id": "google", "provider": "Google",
        "sources": (("gcp_cloud.json", "https://www.gstatic.com/ipranges/cloud.json", True),
                    ("google_goog.json", "https://www.gstatic.com/ipranges/goog.json", True)),
        "terms_url": "https://support.google.com/a/answer/10026322",
        "terms_read": False, "parse": parse_google,
    },
    {
        "id": "cloudflare", "provider": "Cloudflare",
        "sources": (("cloudflare_v4.txt", "https://www.cloudflare.com/ips-v4", True),
                    ("cloudflare_v6.txt", "https://www.cloudflare.com/ips-v6", False)),
        "terms_url": "https://www.cloudflare.com/ips/",
        "terms_read": False, "parse": parse_cloudflare,
    },
    {
        "id": "fastly", "provider": "Fastly",
        "sources": (("fastly.json", "https://api.fastly.com/public-ip-list", True),),
        "terms_url": "https://www.fastly.com/documentation/reference/api/utils/public-ip-list/",
        "terms_read": False, "parse": parse_fastly,
    },
    {
        "id": "oracle", "provider": "Oracle Cloud",
        "sources": (("oracle.json",
                     "https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json", True),),
        "terms_url": "https://docs.oracle.com/en-us/iaas/Content/General/Concepts/addressranges.htm",
        "terms_read": False, "parse": parse_oracle,
    },
    {
        "id": "github", "provider": "GitHub",
        "sources": (("github_meta.json", "https://api.github.com/meta", True),),
        "terms_url": "https://docs.github.com/en/rest/meta/meta",
        "terms_read": False, "parse": parse_github,
    },
)


# ----------------------------------------------------------------- ecriture

def _csv_bytes(provider: str, rows: list[Row]) -> bytes:
    lines = [CSV_HEADER]
    lines.extend(f"{cidr},{provider},{service}" for cidr, service in rows)
    return ("\n".join(lines) + "\n").encode("utf-8")


def split_files(pid: str, provider: str, rows: list[Row],
                max_bytes: int = MAX_FILE_BYTES) -> list[tuple[str, list[Row], bytes]]:
    """Decoupe en fichiers sous la limite : un seul si possible, sinon par
    famille d'adresses, sinon par tranches numerotees."""
    whole = _csv_bytes(provider, rows)
    if len(whole) <= max_bytes:
        return [(f"{pid}.csv", rows, whole)]
    out: list[tuple[str, list[Row], bytes]] = []
    for tag, version in (("v4", 4), ("v6", 6)):
        part = [r for r in rows if ipaddress.ip_network(r[0]).version == version]
        if not part:
            continue
        data = _csv_bytes(provider, part)
        if len(data) <= max_bytes:
            out.append((f"{pid}_{tag}.csv", part, data))
            continue
        chunks = -(-len(data) // max_bytes) + 1
        size = -(-len(part) // chunks)
        for index in range(0, len(part), size):
            piece = part[index:index + size]
            out.append((f"{pid}_{tag}_{index // size + 1}.csv", piece,
                        _csv_bytes(provider, piece)))
    for name, _rows, data in out:
        if len(data) > max_bytes:
            raise RawError(f"{name}: {len(data)} octets apres decoupage")
    return out


def build_provider(spec: dict[str, Any], raw: dict[str, bytes], retrieved: str) -> tuple[
        dict[str, Any], list[tuple[str, bytes]]]:
    """Entree de catalogue + fichiers (nom, contenu) d'un operateur."""
    for name, _url, required in spec["sources"]:
        if required and name not in raw:
            raise RawError(f"fichier brut manquant : {name}")
    rows = spec["parse"](raw)
    if not rows:
        raise RawError("aucune plage publique lue")
    files = split_files(spec["id"], spec["provider"], rows)
    families = sorted({f"ipv{ipaddress.ip_network(r[0]).version}" for r in rows})
    entry = {
        "id": spec["id"],
        "provider": spec["provider"],
        "retrieved": retrieved,
        "sources": [{"url": url, "included": name in raw} for name, url, _req in spec["sources"]],
        "terms_url": spec["terms_url"],
        "terms_read": bool(spec["terms_read"]),
        "families": families,
        "rows": len(rows),
        "files": [{"name": name, "rows": len(part), "bytes": len(data),
                   "sha256": hashlib.sha256(data).hexdigest()}
                  for name, part, data in files],
    }
    return entry, [(name, data) for name, _part, data in files]


def load_catalog(ranges_dir: Path) -> dict[str, Any]:
    path = ranges_dir / CATALOG_NAME
    if not path.is_file():
        return {"schema": 1, "format": CSV_HEADER, "providers": []}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("providers"), list):
        raise RawError(f"{path}: catalogue illisible")
    return data


def write_catalog(ranges_dir: Path, entries: list[dict[str, Any]]) -> None:
    order = {spec["id"]: i for i, spec in enumerate(PROVIDERS)}
    entries = sorted(entries, key=lambda e: order.get(e.get("id"), len(order)))
    data = {
        "schema": 1,
        "format": CSV_HEADER,
        "generated_by": "scripts/ip-ranges/refresh.py",
        "providers": entries,
    }
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    (ranges_dir / CATALOG_NAME).write_bytes(text.encode("utf-8"))


def refresh(ranges_dir: Path, raw_dir: Path, retrieved: str,
            only: Optional[set[str]] = None,
            log: Callable[[str], None] = print) -> int:
    """Reconstruit les operateurs dont les fichiers bruts sont presents.
    Retourne le nombre d'operateurs reconstruits."""
    if not _DATE_RE.match(retrieved):
        raise RawError("--retrieved attend une date AAAA-MM-JJ")
    _dt.date.fromisoformat(retrieved)
    ranges_dir.mkdir(parents=True, exist_ok=True)
    catalog = load_catalog(ranges_dir)
    entries = {e["id"]: e for e in catalog["providers"] if isinstance(e, dict) and "id" in e}
    built = 0
    for spec in PROVIDERS:
        pid = spec["id"]
        if only is not None and pid not in only:
            continue
        raw: dict[str, bytes] = {}
        for name, _url, _required in spec["sources"]:
            path = raw_dir / name
            if path.is_file():
                raw[name] = path.read_bytes()
        try:
            entry, files = build_provider(spec, raw, retrieved)
        except RawError as exc:
            log(f"[ignore] {pid}: {exc} — fichiers et catalogue inchanges")
            continue
        old = entries.get(pid, {})
        for item in old.get("files", []) if isinstance(old, dict) else []:
            name = item.get("name") if isinstance(item, dict) else None
            if isinstance(name, str) and _FILE_RE.match(name):
                (ranges_dir / name).unlink(missing_ok=True)
        for name, data in files:
            (ranges_dir / name).write_bytes(data)
        entries[pid] = entry
        built += 1
        log(f"[ok] {pid}: {entry['rows']} plages, {len(files)} fichier(s), "
            f"{sum(len(d) for _n, d in files)} octets, familles {'+'.join(entry['families'])}")
    write_catalog(ranges_dir, list(entries.values()))
    return built


# -------------------------------------------------------------- verification

def check(ranges_dir: Path, log: Callable[[str], None] = print) -> list[str]:
    """Liste des ecarts entre le catalogue et les fichiers livres (vide = bon)."""
    errors: list[str] = []
    try:
        catalog = load_catalog(ranges_dir)
    except (RawError, ValueError, OSError) as exc:
        return [f"catalogue illisible: {exc}"]
    listed: set[str] = set()
    known = {spec["id"]: spec for spec in PROVIDERS}
    total = 0
    for entry in catalog["providers"]:
        pid = entry.get("id") if isinstance(entry, dict) else None
        if pid not in known:
            errors.append(f"operateur inconnu dans le catalogue: {pid!r}")
            continue
        if entry.get("provider") != known[pid]["provider"]:
            errors.append(f"{pid}: nom d'operateur different de PROVIDERS")
        if not _DATE_RE.match(str(entry.get("retrieved", ""))):
            errors.append(f"{pid}: date de releve absente ou invalide")
        rows_total = 0
        for item in entry.get("files", []):
            name = item.get("name", "")
            if not _FILE_RE.match(name):
                errors.append(f"{pid}: nom de fichier refuse {name!r}")
                continue
            listed.add(name)
            path = ranges_dir / name
            if not path.is_file():
                errors.append(f"{name}: fichier absent")
                continue
            data = path.read_bytes()
            total += len(data)
            if hashlib.sha256(data).hexdigest() != item.get("sha256"):
                errors.append(f"{name}: empreinte differente du catalogue")
            if len(data) > MARKET_FILE_BYTES:
                errors.append(f"{name}: {len(data)} octets, maximum {MARKET_FILE_BYTES}")
            if b"\r" in data:
                errors.append(f"{name}: fins de ligne CRLF")
            lines = data.decode("utf-8").split("\n")
            if lines[0] != CSV_HEADER or lines[-1] != "":
                errors.append(f"{name}: en-tete ou fin de fichier inattendue")
            body = lines[1:-1]
            rows_total += len(body)
            if len(body) != item.get("rows"):
                errors.append(f"{name}: {len(body)} lignes, {item.get('rows')} au catalogue")
            for number, line in enumerate(body, start=2):
                parts = line.split(",")
                if (len(parts) != 3 or parts[1] != entry.get("provider")
                        or _net(parts[0]) != parts[0]):
                    errors.append(f"{name}:{number}: ligne invalide")
                    break
        if rows_total != entry.get("rows"):
            errors.append(f"{pid}: total de lignes different du catalogue")
    for path in sorted(ranges_dir.glob("*.csv")):
        if path.name not in listed:
            errors.append(f"{path.name}: fichier non liste au catalogue")
    if total > MARKET_MODULE_BYTES // 2:
        errors.append(f"donnees: {total} octets, plus de la moitie de la limite du module")
    log(f"{len(catalog['providers'])} operateur(s), {len(listed)} fichier(s), {total} octets")
    return errors


# ------------------------------------------------------------ telechargement

def download(raw_dir: Path, only: Optional[set[str]],
             log: Callable[[str], None] = print) -> None:
    """Une requete GET par fichier officiel. Jamais appele par les tests."""
    for spec in PROVIDERS:
        if only is not None and spec["id"] not in only:
            continue
        for name, url, _required in spec["sources"]:
            if not url.startswith("https://"):
                raise RawError(f"URL refusee: {url}")
            request = urllib.request.Request(  # noqa: S310 — https verifie ci-dessus
                url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
            try:
                with urllib.request.urlopen(request, timeout=DOWNLOAD_TIMEOUT_S) as resp:  # noqa: S310
                    data = resp.read(DOWNLOAD_MAX_BYTES + 1)
            except OSError as exc:
                log(f"[echec] {url}: {exc}")
                continue
            if len(data) > DOWNLOAD_MAX_BYTES:
                log(f"[echec] {url}: plus de {DOWNLOAD_MAX_BYTES} octets")
                continue
            (raw_dir / name).write_bytes(data)
            log(f"[telecharge] {url}: {len(data)} octets")


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true",
                      help="hors ligne : fichiers livres == catalogue")
    mode.add_argument("--from-dir", type=Path, metavar="DOSSIER",
                      help="hors ligne : construit depuis des fichiers bruts deja telecharges")
    mode.add_argument("--download", action="store_true",
                      help="EN LIGNE : telecharge les fichiers officiels puis construit")
    parser.add_argument("--retrieved", metavar="AAAA-MM-JJ",
                        help="date du releve des fichiers bruts (obligatoire avec --from-dir)")
    parser.add_argument("--only", metavar="IDS",
                        help="operateurs a reconstruire, separes par des virgules")
    parser.add_argument("--ranges-dir", type=Path, default=RANGES_DIR,
                        help="dossier de sortie (defaut : donnees du module)")
    args = parser.parse_args(argv)

    only: Optional[set[str]] = None
    if args.only:
        only = {part.strip() for part in args.only.split(",") if part.strip()}
        unknown = only - {spec["id"] for spec in PROVIDERS}
        if unknown:
            parser.error(f"operateur inconnu: {', '.join(sorted(unknown))}")

    if args.check:
        errors = check(args.ranges_dir)
        for line in errors:
            print(f"ERREUR {line}")
        print("ok" if not errors else f"{len(errors)} ecart(s)")
        return 0 if not errors else 1

    try:
        if args.from_dir is not None:
            if not args.retrieved:
                parser.error("--from-dir exige --retrieved AAAA-MM-JJ")
            if not args.from_dir.is_dir():
                parser.error(f"dossier introuvable: {args.from_dir}")
            built = refresh(args.ranges_dir, args.from_dir, args.retrieved, only)
        else:
            today = _dt.datetime.now(_dt.timezone.utc).date().isoformat()
            with tempfile.TemporaryDirectory(prefix="cosint-ip-ranges-") as tmp:
                download(Path(tmp), only)
                built = refresh(args.ranges_dir, Path(tmp), args.retrieved or today, only)
    except (RawError, ValueError) as exc:
        print(f"ERREUR {exc}")
        return 1
    print(f"{built} operateur(s) reconstruit(s)")
    errors = check(args.ranges_dir)
    for line in errors:
        print(f"ERREUR {line}")
    return 0 if built and not errors else 1


if __name__ == "__main__":
    sys.exit(main())
