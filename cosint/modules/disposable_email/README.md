# Disposable Email Domain Check (`disposable_email`)

> Module par défaut COSINT 2.0 — kind `email`, cibles `email` et `domain`,
> **entièrement hors ligne**, tier `bundled`.

## 1. Ce que fait le module

Indique si le domaine d'un e-mail appartient à un service d'adresses jetables
connu (Mailinator, 10minutemail, etc.), en le comparant à une liste publique
CC0 embarquée dans `data/`. Aucune requête réseau n'est émise.

1. La cible est réduite à un nom d'hôte :
   - e-mail `x@Exemple.COM` → partie droite `exemple.com` ;
   - domaine ou URL (`https://www.exemple.com/page`) → `urlsplit().hostname`,
     sans `www.` initial ;
   - minuscules, point final retiré, encodage IDNA (`bücher.de` →
     `xn--bcher-kva.de`).
   Une cible qui n'est pas un nom d'hôte (vide, IP, `localhost`, label
   invalide) ne produit **aucun** Finding.
2. Le domaine puis chacun de ses parents sont cherchés dans la liste
   (`a.b.mailinator.com` → `b.mailinator.com` → `mailinator.com`).
3. Findings émis :

| `field` | valeur | confiance | remarque |
|---|---|---|---|
| `domain` | domaine normalisé | 0.99 | toujours émis pour une cible valide |
| `disposable` | `"true"` | 0.95 | domaine ou parent présent dans la liste |
| `disposable` | `"false"` | 0.60 | absent de la liste : cela ne prouve rien |

`site` = `disposable-email-domains`, `url` = URL du dépôt source,
`rgpd_basis` = `metadonnee technique`. La partie locale de l'adresse n'est
jamais émise.

## 2. Source des données

| | |
|---|---|
| Dépôt | <https://github.com/disposable-email-domains/disposable-email-domains> |
| Fichier | <https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf> |
| Licence | CC0 1.0 (copie : `data/LICENSE.txt`) |
| Instantané | 2026-11-09T16:34:40Z |
| Taille | 10 181 lignes, 147 548 octets |
| SHA-256 `disposable_email_blocklist.conf` | `8a303e28fe2704fc20e73bd320cb9f47e8b3658adc0ebb046260d5acf59c27c2` |
| SHA-256 `LICENSE.txt` | `71e4e05374bd16288e638ede168482f8642204fdb90aede848c9fcdf44730026` |

Rafraîchissement (mainteneur, au moment d'une publication, jamais à
l'exécution) :

```sh
cd cosint/modules/disposable_email/data
curl -fsSL -o disposable_email_blocklist.conf \
  https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf
sha256sum disposable_email_blocklist.conf   # reporter la valeur ci-dessus
```

Le test `test_bundled_list_integrity` échoue si le SHA-256 ci-dessus ne
correspond plus au fichier embarqué. Attention aux conversions CRLF de Git
sous Windows : le fichier doit rester en fins de ligne LF.

## 3. Limites

- La liste ne couvre que les services connus ; de nouveaux domaines jetables
  apparaissent en permanence. `disposable=false` = « absent de la liste ».
- Aucun contrôle de l'existence de la boîte ni des MX (voir `dns_records`).
- La liste est figée à la version installée.
- `probe()` renvoie `OK` si la liste charge au moins 1 000 entrées, sinon
  `DEGRADED` ; `run()` lève alors `Degraded` au lieu de répondre « false ».
- **Sondes fixtures (`cosint module probe`)** : le module étant hors ligne,
  seule la sonde `miss` est rejouée, avec la cible fixe `cosint_probe`. Ce
  n'est pas un nom d'hôte : aucun résultat, aucune erreur, aucune requête.
  `hit` et `blocked` dépendent d'une réponse HTTP que le module ne lit jamais :
  elles ne sont pas rejouées. Les fixtures `hit.json` / `miss.json` décrivent
  les cas attendus rejoués par `tests/test_disposable_email.py`. `blocked.html`
  (challenge Cloudflare) sert à vérifier qu'aucune requête n'est émise.

## 4. Exemple

```sh
python -m cli.cosint lookup --target='<pseudo>@mailinator.com' --kind email \
  --modules disposable_email --format json
```

Remplacez `<pseudo>` par la partie locale de l'adresse à vérifier : seul le domaine
(`mailinator.com`) est examiné. Findings : `domain=mailinator.com` (0.99),
`disposable=true` (0.95).
Avec `--target=gmail.com --kind domain` : `domain=gmail.com`,
`disposable=false` (0.60).

## 5. Tests

```sh
python -m pytest -q -p no:cacheprovider modules/disposable_email/tests
```

Contact : COSINT (https://github.com/k0nrd/COSINT).
