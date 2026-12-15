"""Fixtures partagees des tests cosint (moteur, CLI, linter, scaffold)."""
from __future__ import annotations

import copy
import textwrap
from pathlib import Path
from typing import Any, Callable, Optional

import pytest
import yaml

COSINT_ROOT = Path(__file__).resolve().parent.parent

LEGAL_FR = ("Module de test : lecture de donnees publiques uniquement, interet "
            "legitime RGPD, respect de robots.txt et des CGU du site.")
LEGAL_EN = ("Test module: public data only, legitimate interest under GDPR, "
            "respects robots.txt and the site Terms.")


def base_manifest(slug: str) -> dict[str, Any]:
    return {
        "api_version": "1.0.0",
        "slug": slug,
        "kind": "username",
        "version": "0.1.0",
        "name": f"Module {slug}",
        "description": f"module de test {slug}",
        "license": "MIT",
        "author": {"name": "Testeur", "url": "https://example.org/contact"},
        "targets": ["username"],
        "scope": {"domains": ["example.org"]},
        "rate": {"per_domain_rps": 1.0, "burst": 1},
        "legal_notice": {"fr": LEGAL_FR, "en": LEGAL_EN},
        "legal": {
            "tos_url": "https://example.org/terms",
            "robots_checked_at": "2026-01-01T00:00:00Z",
            "data_categories": ["public_profile"],
        },
        "data_sources": ["https://example.org/"],
        "blocked_signals": {"http_status": [403]},
        "probe": {
            "hit": "fixtures/hit.html",
            "miss": "fixtures/miss.html",
            "blocked": "fixtures/cf_challenge.html",
        },
        "pii_classes": ["profile_url"],
    }


def _deep_update(dst: dict, src: dict) -> dict:
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            _deep_update(dst[k], v)
        else:
            dst[k] = v
    return dst


# Corps de modules reutilisables (sans reseau).
OK_MODULE = '''
from core.sdk import BaseModule, Finding


class Module(BaseModule):
    def run(self, target, ctx):
        print("POLLUTION_STDOUT")
        yield Finding(
            site="example.org",
            url="https://example.org/" + target.value,
            field="profile_url",
            value="https://example.org/" + target.value,
            confidence=0.6,
            source="",
            fetched_at=ctx.now(),
            raw_evidence=Finding.evidence_hash(b"x"),
            confidence_breakdown={"test": 0.6},
        )
'''

EMPTY_MODULE = '''
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        return iter(())
'''

BLOCKED_MODULE = '''
from core.sdk import BaseModule, Blocked, BlockedReason


class Module(BaseModule):
    def run(self, target, ctx):
        raise Blocked(BlockedReason.CAPTCHA, "captcha")
'''

ERROR_MODULE = '''
from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        raise ValueError("boum")
'''

SLOW_MODULE = '''
import time

from core.sdk import BaseModule


class Module(BaseModule):
    def run(self, target, ctx):
        time.sleep(30)
        return iter(())
'''


@pytest.fixture
def make_module(tmp_path: Path) -> Callable[..., Path]:
    """Fabrique un dossier module : make_module(slug, body, manifest=..., root=...)."""

    def _make(slug: str, body: str = OK_MODULE, *,
              manifest: Optional[dict] = None, root: Optional[Path] = None,
              files: Optional[dict[str, str | bytes]] = None) -> Path:
        base = root if root is not None else tmp_path / "mods"
        d = base / slug
        d.mkdir(parents=True, exist_ok=True)
        mf = _deep_update(copy.deepcopy(base_manifest(slug)), manifest or {})
        (d / "manifest.yaml").write_text(yaml.safe_dump(mf, allow_unicode=True, sort_keys=False),
                                         encoding="utf-8")
        (d / "module.py").write_text(textwrap.dedent(body), encoding="utf-8")
        (d / "LEGAL.md").write_text("# Legal\n", encoding="utf-8")
        for rel, content in (files or {}).items():
            p = d / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(content, bytes):
                p.write_bytes(content)
            else:
                p.write_text(textwrap.dedent(content), encoding="utf-8")
        return d

    return _make


@pytest.fixture
def mods_dir(tmp_path: Path) -> Path:
    d = tmp_path / "mods"
    d.mkdir(parents=True, exist_ok=True)
    return d


@pytest.fixture
def bodies() -> dict[str, str]:
    """Corps de modules reutilisables, par nom."""
    return {
        "OK": OK_MODULE,
        "EMPTY": EMPTY_MODULE,
        "BLOCKED": BLOCKED_MODULE,
        "ERROR": ERROR_MODULE,
        "SLOW": SLOW_MODULE,
    }
