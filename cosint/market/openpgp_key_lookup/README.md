# keys.openpgp.org — clé OpenPGP (`openpgp_key_lookup`)

> Module optionnel du Market COSINT — kind `email`, cible `email`, tier `local`.

## Ce qu'il fait

À partir d'une adresse e-mail, le module cherche sur **keys.openpgp.org** une
clé OpenPGP publiée dont cette adresse a été **vérifiée** par le service
(le titulaire a confirmé par courriel). Il renvoie l'empreinte de la clé, un
lien vers la clé publique, le nom déclaré dans la clé et sa date de création.

## Source

Une seule requête par cible :

`GET https://keys.openpgp.org/vks/v1/by-email/{adresse encodée}`

API VKS documentée (<https://keys.openpgp.org/about/api>), sans clé d'accès.
La réponse est une clé publique « armored » (`application/pgp-keys`). Le
module n'utilise aucune bibliothèque OpenPGP :

- l'empreinte est la première ligne `Comment:` écrite par le serveur ;
- les identités sont les lignes `Comment:` suivantes (tronquées par le
  serveur vers 55 caractères) ;
- la date de création est lue dans les douze premiers octets du premier
  paquet (clé publique : octet de version, puis horodatage sur 4 octets).

## Champs renvoyés

| Champ | Origine | Confiance | Sur le tableau |
|---|---|---|---|
| `pgp_fingerprint` | 1re ligne `Comment:` (40 ou 64 hexadécimaux) | 0.90 | détail |
| `key_url` | `https://keys.openpgp.org/vks/v1/by-fingerprint/{empreinte}` | 0.90 | détail (plus d'entité URL : le lien est déjà la source de chaque résultat) |
| `name` | nom avant `(` ou `<` de chaque identité, 5 au plus | 0.75 si l'adresse de l'identité correspond à la cible, sinon 0.60 | entité personne |
| `created_at` | horodatage du paquet de clé, `AAAA-MM-JJTHH:MM:SSZ` | 0.80 | détail |

Une identité réduite à une adresse (sans nom) ne produit pas de `name`.
Aucune adresse e-mail n'est renvoyée.

## Validation de la cible

Le module valide lui-même la valeur reçue : espaces retirés, préfixe
`mailto:` retiré, minuscules, une seule arobase, partie locale ASCII de
64 caractères au plus, domaine fait de labels DNS avec au moins un point,
254 caractères au plus. Toute autre valeur donne un **résultat vide sans
aucune requête** (`accepts_target` renvoie `False`).

Seule exception : la valeur fixe `cosint_probe`, injectée par la sonde hors
ligne `cosint module probe`, est acceptée telle quelle afin que les fixtures
`hit` / `miss` / `blocked` soient rejouées. Saisie à la main comme cible,
elle déclencherait une requête pour une valeur qui n'est pas une adresse ;
la réponse attendue (400 ou 404) est traitée comme « aucun résultat ».

## Comportement

| Réponse | Résultat |
|---|---|
| 200 + bloc de clé avec empreinte | résultats ci-dessus |
| 404 (`No key found for email address …`) | aucun résultat |
| 400 (adresse refusée par le service) | aucun résultat |
| 429 | `TransientError("rate_limit")`, délai lu dans `Retry-After` (60 s par défaut) |
| 403, page de challenge | `Blocked` |
| 5xx | `TransientError` |
| 200 sans bloc de clé ou sans empreinte | `Degraded` |

## Limites

- Seules les adresses **confirmées par leur titulaire** sont trouvables : une
  absence de résultat ne prouve pas l'absence de clé ailleurs.
- Le nom est déclaré par le titulaire de la clé ; le service ne vérifie que
  l'adresse. Le nom peut être tronqué par le serveur.
- Les recherches par adresse sont limitées par le service : débit moteur de
  0,2 requête/s, rafale 1. `probe()` n'envoie aucune requête.
- La date de création n'est lue que pour les clés de version 4, 5 ou 6.
- Le code 400 pour une adresse refusée est traité par prudence ; ce cas n'a
  pas été observé en réel.

## Fixtures et tests

- `fixtures/hit.txt` : bloc **synthétique** construit pour ce module (paquet
  de clé publique et identité fictive sur `example.org`, sans signature : ce
  n'est pas une clé utilisable). Sa forme reprend la réponse réelle relevée
  le 2026-11-09 (en-têtes `Comment:`, lignes base64 de 64 caractères, somme
  de contrôle). Aucune valeur de la réponse réelle n'y figure.
- `fixtures/miss.txt` : texte du 404 réel, avec une adresse fictive.
- `fixtures/blocked.html` : page de challenge synthétique (403).
- `fixtures/rate_limit.txt` : 429 synthétique.

```bash
# depuis la racine du dépôt
python -m pytest cosint/market/openpgp_key_lookup -q
# depuis cosint/
python -m cli.cosint module lint market/openpgp_key_lookup --format json
python -m cli.cosint module probe market/openpgp_key_lookup --format json
```

Aucun test ne touche le réseau.
