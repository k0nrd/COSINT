#!/usr/bin/env python3
"""Mise à jour des données ARCEP embarquées par le module `phone_parse`.

Script de MAINTENEUR, exécuté à la préparation d'une version ; il n'est pas
livré avec l'application et n'est jamais appelé par le moteur.

AUCUN TÉLÉCHARGEMENT AUTOMATIQUE. Les deux fichiers source sont servis depuis
`extranet.arcep.fr/uploads/`, chemin que le robots.txt de l'éditeur interdit
aux robots. Le mainteneur les télécharge donc À LA MAIN, dans son navigateur,
depuis les pages data.gouv.fr des jeux de données, puis donne leurs chemins :

  - MAJNUM.csv          https://www.data.gouv.fr/datasets/ressources-en-numerotation-telephonique
  - identifiants_CE.csv https://www.data.gouv.fr/datasets/identifiants-de-communications-electroniques

Usage
-----
  python scripts/phone-data/refresh.py --majnum MAJNUM.csv --operators identifiants_CE.csv \
      --majnum-date 2026-11-06 --operators-date 2026-11-13 [--retrieved 2026-11-17]
  python scripts/phone-data/refresh.py --check

`--majnum-date` / `--operators-date` : date de mise à jour de chaque fichier,
lue sur la page du jeu de données. `--retrieved` : jour du téléchargement
(défaut : aujourd'hui). `--check` : vérifie que les empreintes du verrou
correspondent aux fichiers livrés (code de sortie 0 si tout concorde).

Fichiers écrits dans `cosint/modules/phone_parse/data/` (UTF-8, fins de ligne LF) :

  fr_blocks.csv       prefix;operator_code;territory;date
  fr_operators.csv    code;name   (ni SIRET, ni adresse, ni ville du registre ;
                      pas de nom pour une personne physique : WITHHELD_HOLDER_CODES)
  dataset.lock.json   sources, dates, SHA-256, licence
  NOTICE.md           attribution exigée par la Licence Ouverte

`fr_usage_categories.csv` est tenu à la main (règles lues sur la page de
l'ARCEP) : le script ne le réécrit pas, il en consigne seulement l'empreinte.

Bibliothèque standard uniquement ; aucun accès réseau.
"""
from __future__ import annotations

import argparse
import csv
import datetime as _dt
import hashlib
import io
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO_ROOT / "cosint" / "modules" / "phone_parse" / "data"

BLOCKS_FILE = "fr_blocks.csv"
OPERATORS_FILE = "fr_operators.csv"
CATEGORIES_FILE = "fr_usage_categories.csv"
LOCK_FILE = "dataset.lock.json"
NOTICE_FILE = "NOTICE.md"
# Fichiers dont l'empreinte figure dans le verrou (ordre stable).
HASHED_FILES = (BLOCKS_FILE, OPERATORS_FILE, CATEGORIES_FILE)

BLOCKS_HEADER = "prefix;operator_code;territory;date"
OPERATORS_HEADER = "code;name"
CATEGORIES_HEADER = "prefix;label_fr;label_en;decision;read_on"

# Licence lue le 2026-11-22 sur les fiches data.gouv.fr des deux jeux de
# données (champ `license` = `fr-lo`) et dans la liste des licences du site :
# `fr-lo` y est intitulée « Licence Ouverte / Open Licence » (première version,
# dite 1.0) ; la version 2.0 y porte un autre identifiant (`lov2`).
LICENCE = {
    "id": "fr-lo",
    "title": "Licence Ouverte / Open Licence",
    "version": "1.0",
    "url": "https://www.etalab.gouv.fr/wp-content/uploads/2014/05/Licence_Ouverte.pdf",
    "read_on": "2026-11-22",
}
PUBLISHER = (
    "Autorité de régulation des communications électroniques, des postes et "
    "de la distribution de la presse (ARCEP)"
)
MAJNUM_SOURCE = {
    "name": "MAJNUM.csv",
    "dataset": "Ressources en numérotation téléphonique",
    "dataset_page": "https://www.data.gouv.fr/datasets/ressources-en-numerotation-telephonique",
    "resource_url": "https://extranet.arcep.fr/uploads/MAJNUM.csv",
}
OPERATORS_SOURCE = {
    "name": "identifiants_CE.csv",
    "dataset": "Identifiants de communications électroniques",
    "dataset_page": "https://www.data.gouv.fr/datasets/identifiants-de-communications-electroniques",
    "resource_url": "https://extranet.arcep.fr/uploads/identifiants_CE.csv",
}

# Attributaires dont le NOM n'est pas repris : dans le registre, leur
# dénomination est le nom d'une personne physique (entreprise individuelle).
# Seul le code reste dans `fr_blocks.csv` ; le module écrit alors
# « l'attributaire de code X (nom non repris) ». Le nom lui-même ne doit
# figurer nulle part dans le dépôt, pas même ici.
# À CHAQUE mise à jour, relire la liste des nouveaux noms affichée par le
# script et ajouter ici le code de tout attributaire qui est une personne.
WITHHELD_HOLDER_CODES = frozenset({"DOTC"})

MAJNUM_COLUMNS = 6          # EZABPQM;Tranche_Debut;Tranche_Fin;Mnémo;Territoire;Date_Attribution
OPERATORS_MIN_COLUMNS = 2   # IDENTITE_OPERATEUR;CODE_OPERATEUR;...
_DATE_FR = re.compile(r"^(\d{2})/(\d{2})/(\d{4})$")
_DATE_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CODE = re.compile(r"^[0-9A-Za-z]{1,12}$")
_SPACES = re.compile(r"\s+")


class RefreshError(Exception):
    """Fichier source inattendu : rien n'est écrit."""


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def decode_source(raw: bytes) -> str:
    """Les fichiers ARCEP sont en cp1252 ; UTF-8 est accepté s'il est strict."""
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("cp1252")


def clean_cell(value: str) -> str:
    """Une cellule sûre pour un CSV `;` sur une ligne. L'arobase est remplacée :
    aucun fichier livré ne doit pouvoir ressembler à une adresse e-mail."""
    text = _SPACES.sub(" ", value.replace(";", ",")).strip()
    return text.replace("@", "(at)")


def iso_date(value: str, where: str) -> str:
    m = _DATE_FR.match(value.strip())
    if not m:
        raise RefreshError(f"{where}: date inattendue {value!r}")
    day, month, year = m.groups()
    _dt.date(int(year), int(month), int(day))  # lève ValueError si impossible
    return f"{year}-{month}-{day}"


def read_rows(raw: bytes, where: str) -> list[list[str]]:
    rows = list(csv.reader(io.StringIO(decode_source(raw)), delimiter=";"))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if len(rows) < 2:
        raise RefreshError(f"{where}: fichier vide")
    return rows


def build_blocks(raw: bytes) -> list[tuple[str, str, str, str]]:
    rows = read_rows(raw, "MAJNUM")
    header = [c.strip() for c in rows[0]]
    if len(header) != MAJNUM_COLUMNS or header[0] != "EZABPQM":
        raise RefreshError(f"MAJNUM: en-tête inattendu {header!r}")
    blocks: dict[str, tuple[str, str, str, str]] = {}
    for n, row in enumerate(rows[1:], start=2):
        if len(row) != MAJNUM_COLUMNS:
            raise RefreshError(f"MAJNUM ligne {n}: {len(row)} colonnes")
        prefix, _start, _end, code, territory, date = (c.strip() for c in row)
        if not prefix.isdigit() or not 2 <= len(prefix) <= 10:
            raise RefreshError(f"MAJNUM ligne {n}: préfixe inattendu {prefix!r}")
        if not _CODE.match(code):
            raise RefreshError(f"MAJNUM ligne {n}: code opérateur inattendu {code!r}")
        if prefix in blocks:
            raise RefreshError(f"MAJNUM ligne {n}: préfixe en double {prefix!r}")
        blocks[prefix] = (prefix, code, clean_cell(territory), iso_date(date, f"MAJNUM ligne {n}"))
    return [blocks[p] for p in sorted(blocks)]


def build_operators(raw: bytes, wanted: set[str]) -> list[tuple[str, str]]:
    """Ne garde que `code;name`, et seulement pour les codes cités par un bloc."""
    rows = read_rows(raw, "identifiants_CE")
    header = [c.strip() for c in rows[0]]
    if len(header) < OPERATORS_MIN_COLUMNS or header[:2] != ["IDENTITE_OPERATEUR", "CODE_OPERATEUR"]:
        raise RefreshError(f"identifiants_CE: en-tête inattendu {header!r}")
    names: dict[str, str] = {}
    for n, row in enumerate(rows[1:], start=2):
        if len(row) < OPERATORS_MIN_COLUMNS:
            raise RefreshError(f"identifiants_CE ligne {n}: {len(row)} colonnes")
        name, code = clean_cell(row[0]), row[1].strip()
        if code in WITHHELD_HOLDER_CODES:
            continue
        if code in wanted and name and code not in names:
            names[code] = name
    return [(code, names[code]) for code in sorted(names)]


def render_csv(header: str, rows: list[tuple[str, ...]]) -> bytes:
    lines = [header] + [";".join(r) for r in rows]
    return ("\n".join(lines) + "\n").encode("utf-8")


def render_notice(lock: dict) -> bytes:
    maj, ops = lock["sources"]
    withheld = ", ".join(lock.get("withheld_holder_codes") or []) or "aucun / none"
    text = f"""# Données ARCEP embarquées — phone_parse

## Français

Source : ARCEP, fichier du {maj['file_date']}, Licence Ouverte.

- **Producteur** : {PUBLISHER}.
- **Jeux de données** (data.gouv.fr) :
  - « {maj['dataset']} », fichier `{maj['name']}` mis à jour le {maj['file_date']} :
    <{maj['dataset_page']}>
  - « {ops['dataset']} », fichier `{ops['name']}` mis à jour le {ops['file_date']} :
    <{ops['dataset_page']}>
- **Fichiers récupérés le** {lock['retrieved_on']} (téléchargement manuel).
- **Licence** : « {LICENCE['title']} » (identifiant `{LICENCE['id']}` sur data.gouv.fr,
  première version de la licence, dite {LICENCE['version']} ; lue le {LICENCE['read_on']}) :
  <{LICENCE['url']}>

Modifications apportées par COSINT : `fr_blocks.csv` ne garde que le préfixe,
le code de l'attributaire, le territoire et la date d'attribution (date au
format AAAA-MM-JJ) ; `fr_operators.csv` ne garde que le code et le nom des
attributaires cités par un bloc (ni SIRET, ni adresse, ni ville du registre),
et le caractère arobase d'un nom est écrit « (at) ». Le nom d'un attributaire
qui est une personne physique n'est pas repris : seul son code reste dans
`fr_blocks.csv` (codes concernés : {withheld}).

`fr_usage_categories.csv` n'est pas un fichier de l'ARCEP : c'est un résumé,
rédigé par COSINT, des catégories d'usage par préfixe présentées sur le site
de l'ARCEP à la date indiquée dans la colonne `read_on`. Les libellés sont une
reformulation, à l'exception de l'expression « numéros polyvalents vérifiés ».

Ces données décrivent des TRANCHES de numéros, jamais une personne. L'opérateur
indiqué est l'attributaire d'origine de la tranche : la portabilité n'y figure pas.

## English

Source: ARCEP, file dated {maj['file_date']}, Licence Ouverte (Open Licence).

- **Producer**: ARCEP, the French electronic communications regulator.
- **Datasets** (data.gouv.fr): "{maj['dataset']}" (`{maj['name']}`, updated
  {maj['file_date']}) and "{ops['dataset']}" (`{ops['name']}`, updated {ops['file_date']}).
- **Retrieved on** {lock['retrieved_on']} (manual download).
- **Licence**: "{LICENCE['title']}" (identifier `{LICENCE['id']}` on data.gouv.fr, the
  first version of the licence, known as {LICENCE['version']}; read on {LICENCE['read_on']}).

Changes made by COSINT: `fr_blocks.csv` keeps the prefix, holder code, territory
and allocation date only (ISO dates); `fr_operators.csv` keeps the code and name
of the holders named by a block only (no company number, no address), and an at
sign in a name is written "(at)". The name of a holder who is a natural person
is left out: only the code stays in `fr_blocks.csv` (codes: {withheld}). `fr_usage_categories.csv` is not an ARCEP
file: it is COSINT's summary of the usage categories shown on ARCEP's website
on the date given in its `read_on` column; labels are paraphrased.

These data describe number RANGES, never a person. The operator named is the
original holder of the range: number porting is not visible in them.
"""
    return text.encode("utf-8")


def refresh(args: argparse.Namespace) -> int:
    out: Path = args.out
    for label, value in (("--majnum-date", args.majnum_date), ("--operators-date", args.operators_date),
                         ("--retrieved", args.retrieved)):
        if not value or not _DATE_ISO.match(value):
            raise RefreshError(f"{label}: date AAAA-MM-JJ attendue")
        _dt.date.fromisoformat(value)
    categories_path = out / CATEGORIES_FILE
    if not categories_path.is_file():
        raise RefreshError(f"{CATEGORIES_FILE} absent de {out} (fichier tenu à la main)")

    majnum_raw = Path(args.majnum).read_bytes()
    operators_raw = Path(args.operators).read_bytes()
    blocks = build_blocks(majnum_raw)
    codes = {b[1] for b in blocks}
    operators = build_operators(operators_raw, codes)
    withheld = sorted(codes & WITHHELD_HOLDER_CODES)
    missing = sorted(codes - {c for c, _ in operators} - WITHHELD_HOLDER_CODES)
    previous = previous_operator_codes(out / OPERATORS_FILE)
    new_names = [(c, n) for c, n in operators if previous is not None and c not in previous]

    payloads = {
        BLOCKS_FILE: render_csv(BLOCKS_HEADER, blocks),
        OPERATORS_FILE: render_csv(OPERATORS_HEADER, operators),
        CATEGORIES_FILE: categories_path.read_bytes(),
    }
    problems = check_payloads(payloads)
    if problems:
        raise RefreshError("; ".join(problems))

    lock = {
        "schema": 1,
        "publisher": PUBLISHER,
        "licence": LICENCE,
        "retrieved_on": args.retrieved,
        "withheld_holder_codes": withheld,
        "sources": [
            {**MAJNUM_SOURCE, "file_date": args.majnum_date,
             "source_sha256": sha256_hex(majnum_raw), "source_bytes": len(majnum_raw)},
            {**OPERATORS_SOURCE, "file_date": args.operators_date,
             "source_sha256": sha256_hex(operators_raw), "source_bytes": len(operators_raw)},
        ],
        "files": {
            name: {"sha256": sha256_hex(data), "bytes": len(data), "rows": data.count(b"\n") - 1}
            for name, data in payloads.items()
        },
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / BLOCKS_FILE).write_bytes(payloads[BLOCKS_FILE])
    (out / OPERATORS_FILE).write_bytes(payloads[OPERATORS_FILE])
    (out / LOCK_FILE).write_bytes(
        (json.dumps(lock, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    (out / NOTICE_FILE).write_bytes(render_notice(lock))

    print(f"{BLOCKS_FILE}: {len(blocks)} blocs ; {OPERATORS_FILE}: {len(operators)} attributaires")
    if withheld:
        print(f"nom non repris (personne physique) pour le(s) code(s) : {', '.join(withheld)}")
    if missing:
        print(f"attention: {len(missing)} code(s) sans nom dans identifiants_CE: {', '.join(missing[:20])}")
    if new_names:
        print(f"À RELIRE — {len(new_names)} nouvel(s) attributaire(s) ; si l'un est une personne "
              "physique, ajouter son code à WITHHELD_HOLDER_CODES et relancer :")
        for code, name in new_names:
            print(f"  {code};{name}")
    return 0


def previous_operator_codes(path: Path) -> set[str] | None:
    """Codes du fichier d'attributaires déjà livré (None s'il n'existe pas)."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()[1:]
    except OSError:
        return None
    return {line.split(";", 1)[0] for line in lines}


def check_payloads(payloads: dict[str, bytes]) -> list[str]:
    """Règles de forme des fichiers livrés (communes à l'écriture et à --check)."""
    problems: list[str] = []
    expected = {BLOCKS_FILE: BLOCKS_HEADER, OPERATORS_FILE: OPERATORS_HEADER,
                CATEGORIES_FILE: CATEGORIES_HEADER}
    for name, data in payloads.items():
        if b"@" in data:
            problems.append(f"{name}: contient une arobase")
        if b"\r" in data:
            problems.append(f"{name}: fins de ligne CR/CRLF (LF attendu)")
        header = expected.get(name)
        if header is None:
            continue
        lines = data.decode("utf-8").splitlines()
        if not lines or lines[0] != header:
            problems.append(f"{name}: en-tête inattendu")
            continue
        columns = header.count(";") + 1
        for n, line in enumerate(lines[1:], start=2):
            if line.count(";") + 1 != columns:
                problems.append(f"{name} ligne {n}: {line.count(';') + 1} colonnes, {columns} attendues")
                break
    return problems


def block_codes(data: bytes) -> set[str]:
    return {line.split(";")[1] for line in data.decode("utf-8").splitlines()[1:] if line.count(";") == 3}


def check(out: Path) -> int:
    lock_path = out / LOCK_FILE
    if not lock_path.is_file():
        print(f"ECHEC: {lock_path} absent")
        return 1
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    files = lock.get("files") or {}
    problems: list[str] = []
    payloads: dict[str, bytes] = {}
    if sorted(files) != sorted(HASHED_FILES):
        problems.append(f"verrou: fichiers listés {sorted(files)}, attendus {sorted(HASHED_FILES)}")
    for name in HASHED_FILES:
        path = out / name
        if not path.is_file():
            problems.append(f"{name}: absent")
            continue
        data = path.read_bytes()
        payloads[name] = data
        want = (files.get(name) or {}).get("sha256")
        got = sha256_hex(data)
        if want != got:
            problems.append(f"{name}: empreinte {got}, verrou {want}")
    for extra in (LOCK_FILE, NOTICE_FILE):
        path = out / extra
        if path.is_file():
            payloads[extra] = path.read_bytes()
        else:
            problems.append(f"{extra}: absent")
    problems += check_payloads(payloads)
    # Aucun nom livré pour un attributaire dont le nom ne doit pas être repris.
    shipped_codes = {line.split(";", 1)[0]
                     for line in payloads.get(OPERATORS_FILE, b"").decode("utf-8").splitlines()[1:]}
    for code in sorted(shipped_codes & WITHHELD_HOLDER_CODES):
        problems.append(f"{OPERATORS_FILE}: le code {code} ne doit pas avoir de nom livré")
    if sorted(lock.get("withheld_holder_codes") or []) != sorted(
            WITHHELD_HOLDER_CODES & block_codes(payloads.get(BLOCKS_FILE, b""))):
        problems.append("verrou: withheld_holder_codes ne correspond pas à WITHHELD_HOLDER_CODES")
    if problems:
        for p in problems:
            print(f"ECHEC: {p}")
        return 1
    print(f"OK: {len(HASHED_FILES)} fichiers conformes au verrou "
          f"(MAJNUM du {lock['sources'][0]['file_date']}, récupéré le {lock['retrieved_on']})")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Données ARCEP du module phone_parse (sans téléchargement).")
    parser.add_argument("--majnum", help="MAJNUM.csv téléchargé à la main")
    parser.add_argument("--operators", help="identifiants_CE.csv téléchargé à la main")
    parser.add_argument("--majnum-date", help="date du fichier MAJNUM (AAAA-MM-JJ)")
    parser.add_argument("--operators-date", help="date du fichier identifiants_CE (AAAA-MM-JJ)")
    parser.add_argument("--retrieved", default=_dt.date.today().isoformat(),
                        help="jour du téléchargement (défaut : aujourd'hui)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="dossier data/ du module")
    parser.add_argument("--check", action="store_true",
                        help="vérifie les empreintes du verrou, n'écrit rien")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if args.check:
        return check(args.out)
    if not args.majnum or not args.operators:
        parser.error("--majnum et --operators sont requis (ou --check)")
    try:
        return refresh(args)
    except (RefreshError, OSError, ValueError) as exc:
        print(f"ECHEC: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
