# wayback_snapshots — Wayback Machine Capture History

Module par défaut COSINT 2.0 (`kind: meta`, cibles `meta` et `domain`).

## Ce qu'il fait

Pour une page ou un domaine, il retrouve l'historique d'archivage public de la
Wayback Machine (Internet Archive) :

| champ | exemple (github.com) | confiance |
|---|---|---|
| `url` (instantané le plus proche, forcé en https) | `https://web.archive.org/web/20261109120908/https://github.com/` | 0,95 |
| `closest_snapshot` | `2026-11-09T12:09:08Z` | 0,95 |
| `first_seen` | `2008-05-14T21:01:48Z` | 0,95 |
| `url` (première capture) | `https://web.archive.org/web/20080514210148/http://github.com/` | 0,90 |
| `domain` (hôte de la première capture) | `github.com` | 0,90 |
| `capture_years` | `2008, 2009, …, 2026` | 0,90 |
| `last_seen` | `2026-11-09T12:09:08Z` | 0,95 |

Toutes les dates sont en ISO-8601 UTC (`Z`). `site` vaut `web.archive.org`,
base RGPD « metadonnee technique ».

## Source

Trois requêtes séquentielles, sans clé :

1. `https://archive.org/wayback/available?url={t}` — API de disponibilité
   (<https://archive.org/help/wayback_api.php>).
2. `https://web.archive.org/cdx/search/cdx?url={t}&output=json&fl=timestamp,original,statuscode&collapse=timestamp:4&limit=40`
   — une ligne par année ; la première ligne est la première capture.
3. `https://web.archive.org/cdx/search/cdx?url={t}&output=json&fl=timestamp,original,statuscode&limit=-1`
   — dernière capture (<https://archive.org/developers/wayback-cdx-server.html>).

La requête 3 n'est pas envoyée si la frise CDX est vide.

**Écart par rapport à la spécification** : la spec prévoyait une requête
« première capture » (`limit=1`) en plus de la frise annuelle. La première ligne
de la frise (`collapse=timestamp:4`) étant exactement la première capture, les
deux ont été fusionnées : le serveur CDX met 10 à 26 s par requête sur un
domaine très archivé (mesuré le 2026-11-09), et une requête de moins garde le
module dans le budget global de 90 s de l'engine.

## Cible

- URL complète (cible `meta`, ou URL passée comme `domain`) : conservée sans
  schéma ni fragment — `https://www.GitHub.com/torvalds?tab=repos` →
  `github.com/torvalds?tab=repos`.
- Domaine nu : minuscules, sans `www.`, encodé IDNA (`bücher.de` →
  `xn--bcher-kva.de`).
- E-mail : réduit à son domaine.
- Valeur invalide (espaces, caractères interdits, port invalide) : aucune requête.

## Limites

- Le serveur CDX est lent (10 à 26 s par requête pour un domaine populaire) :
  le délai par requête CDX est de 30 s, dans un budget total de 52 s par
  cible (le moteur coupe le module à 60 s) ; au-delà, les requêtes CDX
  restantes sont abandonnées et le résultat est marqué dégradé.
- Seule l'URL exacte est cherchée : jamais `matchType=domain` (expire au-delà
  de 40 s), donc les sous-pages ne sont pas comptées.
- Jamais d'appel à Save Page Now : le module ne déclenche aucun archivage.
- Débit 0,25 requête/s par hôte (≈ 15/min au plus, comme demandé par
  Internet Archive).
- Statuts : 429 → `TransientError` (Retry-After ou 60 s) ; page de challenge →
  `Blocked` ; JSON invalide → `Degraded` ; 5xx ou délai dépassé côté CDX → les
  résultats de l'API de disponibilité sont gardés, puis `Degraded("cdx_unavailable")`.

## Exemple

```sh
python -m cli.cosint lookup --target=github.com --kind domain --modules wayback_snapshots --format json
```

## Tests

```sh
PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider modules/wayback_snapshots/tests
```

Hors ligne (httpx.MockTransport) : fixtures réelles réduites dans `fixtures/`
(`hit.json`, `miss.json`, `soft_404.json`, `blocked.html`, `cdx_years.json`,
`cdx_last.json`, `cdx_empty.json`, `malformed.txt`).

## Contact / retrait

Voir `LEGAL.md`.
