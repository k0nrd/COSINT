"""core/correlation.py — merge de Findings cross-module.

Regles simples pour la v0.2 :
- On groupe les Findings par (field normalise, value normalisee).
- Chaque groupe devient une Entite agregee avec sa liste de sources + modules.
- Chaque entite declare les trust_tiers de ses sources, pour que l'UI/rapport
  puisse les distinguer.
- Confidence agregee = max des confidences individuelles (plafond 0.99 si
  une seule source, jamais 1.0 par un seul module).
- Normalisation value : lower + strip. URL -> extraction du path handle (dernier
  segment non-vide). Email -> local+domain.
- Valeurs lues : celles figees par l'engine ; un Finding passe directement est
  relu par les descripteurs d'origine (finding_values), la cible aussi
  (target_values), jamais par un attribut de classe qu'un module aurait
  remplace. Champ ou valeur qui n'est pas du texte : non correle (au lieu de
  faire echouer toutes les correlations du run).
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable, Mapping, Optional
from urllib.parse import urlparse

from core.module_base import (
    Finding,
    Target,
    finding_values,
    plain_value,
    target_hash,
    target_values,
)


# Buckets normalises : mappe le field d'un Finding vers une categorie d'entite.
FIELD_BUCKETS: dict[str, str] = {
    "account_url": "account",
    "account": "account",
    "profile": "account",
    "handle": "account",
    "username": "account",
    "account_exists": "account",
    "email": "email",
    "email_address": "email",
    "phone": "phone",
    "phone_number": "phone",
    "name": "person",
    "full_name": "person",
    "display_name": "person",
    "domain": "domain",
    "url": "url",
    "breach": "breach",
    "leaked_in": "breach",
}


def _bucket_for(field: str) -> str:
    return FIELD_BUCKETS.get(field.lower(), field.lower())


def _normalize_value(bucket: str, value: str) -> str:
    v = value.strip().lower()
    if bucket == "account" and v.startswith(("http://", "https://")):
        path = urlparse(v).path.rstrip("/")
        if path:
            return path.split("/")[-1]
    if bucket == "email":
        return v  # garder email en entier
    return v


class _Vue:
    """Valeurs utiles d'un Finding pour la correlation (texte exact)."""
    __slots__ = ("field", "value", "confidence", "source", "url")

    def __init__(self, f: Any) -> None:
        if isinstance(f, Finding):
            v = finding_values(f)
            field, value, conf, source, url = (v["field"], v["value"], v["confidence"],
                                               v["source"], v["url"])
        else:  # valeurs deja figees par l'engine
            field, value, conf, source, url = f.field, f.value, f.confidence, f.source, f.url
        self.field = plain_value(field)
        self.value = plain_value(value)
        conf = plain_value(conf) if isinstance(conf, (int, float)) else 0.0
        self.confidence = conf if type(conf) in (int, float, bool) else 0.0
        self.source = plain_value(source)
        self.url = plain_value(url)


def correlate_findings(
    tagged_findings: Iterable[tuple[str, Any]],
    *,
    target: Target,
    tiers_by_slug: Optional[Mapping[str, str]] = None,
) -> list[dict[str, Any]]:
    """Entree : iterable de (module_slug, Finding ou valeurs figees par
    l'engine). Sortie : liste d'entites.

    `tiers_by_slug` : trust_tier effectif de chaque module (fourni par
    l'engine). A defaut, on tente la trace `slug@version [tier]`, sinon
    "unknown".
    """
    tiers_by_slug = tiers_by_slug or {}
    kind, value, _locale, _hints = target_values(target)
    cible = target_hash(kind, value)
    groups: dict[tuple[str, str], list[tuple[str, _Vue]]] = defaultdict(list)

    for slug, raw in tagged_findings:
        f = _Vue(raw)
        if not (isinstance(f.field, str) and isinstance(f.value, str)):
            continue
        bucket = _bucket_for(f.field)
        norm = _normalize_value(bucket, f.value)
        if not norm:
            continue
        groups[(bucket, norm)].append((slug, f))

    entities: list[dict[str, Any]] = []
    for (bucket, norm), items in sorted(groups.items()):
        confidences = [f.confidence for _, f in items]
        sources = sorted({slug for slug, _ in items})
        trust_tiers: set[str] = set()
        for _slug, f in items:
            # Le trust_tier n'est pas porte par Finding : l'engine le fournit.
            src = f.source if isinstance(f.source, str) else ""
            if _slug in tiers_by_slug:
                trust_tiers.add(str(tiers_by_slug[_slug]))
            elif "[" in src and "]" in src:
                trust_tiers.add(src.split("[", 1)[1].rstrip("]"))
            else:
                trust_tiers.add("unknown")
        # Agregation confiance : max, plafond 0.99 si 1 source unique.
        if len(sources) == 1:
            agg_conf = min(max(confidences), 0.99)
        else:
            # Boost leger pour corroboration : max + 0.05 par source supplementaire,
            # plafonne a 0.99.
            agg_conf = min(max(confidences) + 0.05 * (len(sources) - 1), 0.99)

        urls = sorted({f.url for _, f in items if f.url and isinstance(f.url, str)})
        values = sorted({f.value for _, f in items})

        entities.append({
            "bucket": bucket,
            "normalized_value": norm,
            "representative_value": values[0] if values else norm,
            "sources": sources,
            "trust_tiers": sorted(trust_tiers),
            "aggregate_confidence": round(agg_conf, 3),
            "urls": urls,
            "finding_count": len(items),
            "fields_seen": sorted({f.field for _, f in items}),
            "target_hash": cible,
        })

    # Ordre stable : confidence desc, puis bucket, puis normalized_value.
    entities.sort(key=lambda e: (-e["aggregate_confidence"], e["bucket"], e["normalized_value"]))
    return entities
