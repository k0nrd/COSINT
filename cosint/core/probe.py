"""core/probe.py — pipeline d'admission (gate) d'un module.

Phases :
  1. manifest (pydantic strict, SafeLoader)          — via core.linter
  2. lint statique de TOUS les fichiers source       — via core.linter
  3. signature : fail-closed (aucune verification ed25519 n'est encore
     implementee ; une signature declaree n'eleve donc JAMAIS le tier)
  4. probe sur fixtures (optionnel, `run_fixtures=True`) : rejoue les
     fixtures declarees dans manifest.probe via le harness hors ligne
     (core.sdk.testing, httpx.MockTransport). Aucune requete reseau.

Ce gate est une barriere d'hygiene, pas un bac a sable : voir core/linter.py.
"""
from __future__ import annotations

import hashlib
import pathlib
import sys
from dataclasses import dataclass, field

from core.linter import LintReport, lint_module


# ----------------------------------------------------- admission verdict

@dataclass
class ProbeOutcome:
    fixture: str
    status: str          # "PASS" | "FAIL"
    detail: str = ""


@dataclass
class AdmissionVerdict:
    module_path: pathlib.Path
    lint: LintReport
    probes: list[ProbeOutcome] = field(default_factory=list)
    # D03 : fail-closed. None = pas de signature declaree ; True = verifiee ;
    # False = declaree mais invalide / non verifiable.
    signature_ok: bool | None = None
    tree_hash: str = ""

    @property
    def admitted(self) -> bool:
        if not self.lint.ok:
            return False
        return all(p.status == "PASS" for p in self.probes)

    def as_dict(self) -> dict:
        return {
            "module": str(self.module_path),
            "admitted": self.admitted,
            "signature_ok": self.signature_ok,
            "tree_hash": self.tree_hash,
            "lint": self.lint.as_dict(),
            "probes": [p.__dict__ for p in self.probes],
        }


def _verify_signature(module_root: pathlib.Path, verdict: AdmissionVerdict) -> None:
    """D03 : fail-closed. Aucune verification cryptographique n'est cablee :
    une signature declaree est donc consideree NON verifiee (False)."""
    mf = verdict.lint.manifest
    if mf is None or not mf.signature:
        verdict.signature_ok = None
        return
    verdict.signature_ok = False
    verdict.lint.add(
        "W020", str(module_root / "manifest.yaml"), 0, 0,
        "signature declaree mais non verifiable (verification non implementee) — ignoree",
    )


def _compute_tree_hash(report: LintReport) -> str:
    """Tree hash = SHA256 sur le dict (rel_path, file_hash) trie (D04).

    Couvre les sources Python, puis manifest.yaml et les fichiers de data/
    (`data_file_hashes`) : ces derniers decident des URL demandees, les changer
    apres l'admission doit faire diverger le hash au chargement. Un separateur
    isole les deux sections (aucune confusion possible entre un chemin de
    source et un chemin de donnees).
    """
    h = hashlib.sha256()
    for rel, fh in sorted(report.py_file_hashes.items()):
        h.update(rel.encode())
        h.update(b":")
        h.update(fh.encode())
        h.update(b"\n")
    h.update(b"\x00data\n")
    for rel, fh in sorted(report.data_file_hashes.items()):
        h.update(rel.encode())
        h.update(b":")
        h.update(fh.encode())
        h.update(b"\n")
    return h.hexdigest()


# ------------------------------------------------------------- admit()

def admit(module_root: pathlib.Path, *, run_fixtures: bool = False,
          scan_secrets: bool = False) -> AdmissionVerdict:
    """Pipeline d'admission. Meme code path que CLI / registry.

    `run_fixtures` : rejoue les fixtures declarees (phase 4) via le harness
    hors ligne. Si le module n'a pas de fixtures, une sonde FAIL
    « no fixtures » est ajoutee (jamais de faux OK). Un module `offline: true`
    ne rejoue que `miss`, sans fichier de fixture exige : `hit` et `blocked`
    dependent d'une reponse HTTP qu'il ne lit jamais.
    """
    module_root = pathlib.Path(module_root).expanduser().resolve()
    verdict = AdmissionVerdict(
        module_path=module_root,
        lint=lint_module(module_root, scan_secrets=scan_secrets),
    )
    if not verdict.lint.ok:
        return verdict

    verdict.tree_hash = _compute_tree_hash(verdict.lint)
    _verify_signature(module_root, verdict)

    if run_fixtures:
        from core.sdk.testing import run_fixture_probes
        for res in run_fixture_probes(module_root):
            verdict.probes.append(ProbeOutcome(res["fixture"], res["status"], res["detail"]))
    return verdict


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: python -I -m core.probe <module-dir>", file=sys.stderr)
        return 64
    # json_text releve a l'import (le module rejoue ses fixtures dans ce
    # processus : un json.dumps remplace par lui ne change pas le verdict).
    from core.module_base import json_text
    v = admit(pathlib.Path(sys.argv[1]), run_fixtures=True)
    print(json_text(v.as_dict(), indent=2))
    return 0 if v.admitted else 1


if __name__ == "__main__":
    raise SystemExit(main())
