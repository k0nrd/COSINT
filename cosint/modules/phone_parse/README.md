# Rapport sur un numéro de téléphone (hors ligne)

> *Phone number report (offline)* — slug `phone_parse`, version 1.1.0.
> Module **par défaut** (`trust_tier: bundled`) — kind `phone`, cible `phone`.
> Fonctionne **entièrement hors ligne** (`offline: true`).

## 1. Ce qu'il fait

Dit ce que l'on peut savoir du **numéro lui-même**, sans aucune requête
réseau. Il ne dit jamais à qui appartient le numéro.

- Avec la bibliothèque libre libphonenumber de Google (portage Python
  `phonenumbers`) : formats E.164, international et national, validité et
  raison d'invalidité, pays, zone géographique, type de ligne, fuseau horaire,
  indicatif partagé entre plusieurs territoires, portabilité, numéros courts.
- Avec les fichiers de l'ARCEP embarqués dans `data/` (plan de numérotation
  français, outre-mer compris) : l'attributaire d'origine de la tranche, la
  date d'attribution, le territoire, « tranche non attribuée », et la
  catégorie d'usage de la tranche (par exemple : tranche que le régulateur
  réserve aux systèmes automatisés d'appels et de messages).

## 2. Sources

- Bibliothèque `phonenumbers` >= 9.0.43 (Apache-2.0), dépendance déclarée
  dans `manifest.yaml` et dans `cosint/pyproject.toml` / `requirements.txt` :
  <https://github.com/daviddrysdale/python-phonenumbers>
- Métadonnées amont : <https://github.com/google/libphonenumber>
- ARCEP, Licence Ouverte / Open Licence : fichiers `MAJNUM.csv` et
  `identifiants_CE.csv`, réduits et livrés dans `data/`. Dates, empreintes et
  attribution : `data/dataset.lock.json` et `data/NOTICE.md`.
- `scope.domains: [github.com]` n'est qu'un substitut exigé par le schéma ;
  le module n'a aucun accès au client HTTP (règle A070 du linter).

## 3. Champs produits

`rgpd_basis = metadonnee technique` pour tous les champs. Les champs de la
bibliothèque portent `site = libphonenumber` ; ceux de l'ARCEP portent
`site = ARCEP` et l'adresse du jeu de données.

Champs présents depuis la version 1.0.0 (noms inchangés) :

| `Finding.field` | Contenu | Confiance |
|---|---|---|
| `phone` | format E.164 | 0.99 (0.40 si seulement « possible ») |
| `international_format` | format international | 0.99 / 0.40 |
| `valid` | `"true"` / `"false"` | 0.95 |
| `country` | nom du pays (en français) | 0.95 |
| `country_code` | code région ISO (FR, US…) | 0.95 |
| `location` | zone du préfixe ; non émis s'il ne fait que répéter le pays | 0.60 |
| `carrier` | attributaire d'origine de la tranche selon la bibliothèque (mobiles) ; **non émis** pour un numéro du plan français quand l'ARCEP donne l'attributaire | 0.40 si la portabilité existe dans le pays, 0.60 sinon |
| `line_type` | `fixed_line`, `mobile`, `fixed_line_or_mobile`, `toll_free`, `premium_rate`, `shared_cost`, `voip`, `personal_number`, `pager`, `uan`, `voicemail` | 0.90 |
| `timezone` | fuseau(x) IANA, séparés par `, ` | 0.85 numéro géographique, 0.50 sinon (liste du pays entier) |

Champs ajoutés en 1.1.0, bibliothèque :

| `Finding.field` | Contenu | Confiance |
|---|---|---|
| `national_format` | écriture nationale (celle que l'on tape et que l'on cherche) | 0.99 / 0.40 |
| `invalid_reason` | pourquoi le numéro n'est pas valide : trop court, trop long, longueur d'aucun type, plage inconnue | 0.95 |
| `shared_calling_code` | l'indicatif est partagé par N territoires (`+1` : 25, `+44` : 4) | 0.95 |
| `portability` | rappel : la portabilité existe, l'opérateur indiqué est l'attributaire d'origine de la tranche | 0.90 |
| `number_scope` | géographique (avec la longueur de l'indicatif de zone) ou non géographique ; « ne peut être composé que depuis son pays » le cas échéant | 0.90 |
| `short_number` | numéro court : urgence, service par SMS, coût (gratuit, tarif normal, surtaxé) | 0.90 |

Champs ajoutés en 1.1.0, ARCEP (plan français seulement) :

| `Finding.field` | Contenu | Confiance |
|---|---|---|
| `range_operator` | « bloc P attribué à X le D : attributaire d'origine de la tranche » ; X est « l'attributaire de code C (nom non repris) » quand l'attributaire est une personne physique | 0.90 |
| `range_allocated_on` | date d'attribution du bloc (AAAA-MM-JJ) | 0.90 |
| `range_territory` | territoire du bloc (Métropole, La Réunion, National…) | 0.90 |
| `range_status` | « non attribué » : aucun bloc du fichier ne contient le numéro (date du fichier dans la valeur) | 0.80 |
| `usage_category` | catégorie d'usage de la tranche, avec la date de lecture | 0.85 |
| `data_date` | « fichier ARCEP MAJNUM du AAAA-MM-JJ » | 0.90 |

Les 21 champs figurent dans `pii_classes` (sinon le moteur les écarterait).

## 4. Saisie et normalisation

- Espaces de bord retirés, préfixe `tel:` (RFC 3966) retiré, `00` initial
  remplacé par `+`. Séparateurs usuels acceptés par la bibliothèque.
- Lettres (`+1 800 FLOWERS`) converties en chiffres ; extension (`ext. 12`)
  gardée à part : elle apparaît dans les formats, pas dans le numéro E.164.
- Un numéro sans `+` est interprété dans la région `default_region`
  (configuration, défaut `FR`). Une région inconnue lève `Degraded`.
- Numéro court (`112`, `118 712`, `3615`) : reconnu dans la région par défaut
  (ou dans celle de l'indicatif s'il est écrit avec `+`).
- Numéro analysable mais impossible (`+33 12`) : `valid = false` et
  `invalid_reason`, rien d'autre.
- Numéro français à 14 chiffres des tranches `0700` (M2M) et `0901` : la
  bibliothèque le juge trop long, le plan français le prévoit. Le module
  émet `valid = false` à 0.40 seulement, `invalid_reason` qui le dit, et les
  champs ARCEP du bloc.
- Saisie non analysable ou de plus de 64 caractères : aucun résultat.

## 5. Limites

- **Portabilité invisible** : `range_operator` et `carrier` nomment
  l'attributaire d'origine de la tranche, jamais « l'opérateur de ce numéro ».
  Ni la bibliothèque ni l'ARCEP ne voient le portage.
- Les données ARCEP sont celles du fichier livré (date dans `data_date`) :
  « non attribué » vaut à cette date. Elles ne couvrent que le plan français.
- `usage_category` : les libellés résument la page de l'ARCEP lue à la date
  indiquée ; ils la reformulent (seule l'expression « numéros polyvalents
  vérifiés » en est reprise). Les textes des décisions n'ont pas été lus.
- Pas de champ « numéro réservé à la fiction » : les textes des régulateurs
  n'ont pas été lus, la règle n'est donc pas codée.
- `number_scope`, `portability` (portabilité mobile par pays) et le coût d'un
  numéro court sont ceux que donne la bibliothèque.
- Les numéros non géographiques mondiaux (`+800`, `+870`…) n'ont ni `country`
  ni `country_code`.
- Si `data/` manque ou est illisible, le module se limite aux signaux de la
  bibliothèque, sans erreur. Avec `phonenumberslite`, `country`, `location`,
  `carrier` et `timezone` sont omis.
- `cosint module probe phone_parse` : le module étant hors ligne, seule la
  sonde `miss` est rejouée, avec la cible `cosint_probe` (aucun résultat,
  aucune erreur, aucune requête). `hit` et `blocked` dépendent d'une réponse
  HTTP que le module ne lit jamais : elles ne sont pas rejouées. Les fixtures
  `hit.json` / `miss.json` servent de jeu de référence aux tests du module.

## 6. Exemple

```bash
cosint lookup --target="+33 1 62 00 12 34" --kind phone --modules phone_parse --format json
```

| champ | valeur |
|---|---|
| phone | +33162001234 |
| national_format | 01 62 00 12 34 |
| valid | true |
| country_code | FR |
| range_operator | bloc 016200 attribué à Manifone le 2021-01-21 : attributaire d'origine de la tranche (la portabilité n'est pas visible) |
| usage_category | « numéro polyvalent vérifié » : tranche utilisable comme numéro appelant par les systèmes automatisés d'appels et de messages (catégorie ARCEP des numéros en 0162, lue le 2026-11-17) |
| data_date | fichier ARCEP MAJNUM du 2026-11-06 |
| line_type | fixed_line |

## 7. Mettre à jour les données ARCEP (mainteneur)

Aucun téléchargement automatique : les fichiers sont servis depuis un chemin
que le robots.txt de l'éditeur interdit aux robots. Le mainteneur télécharge
`MAJNUM.csv` et `identifiants_CE.csv` à la main depuis les pages data.gouv.fr
des deux jeux de données, puis, depuis la racine du dépôt :

```bash
python scripts/phone-data/refresh.py --majnum MAJNUM.csv --operators identifiants_CE.csv \
    --majnum-date AAAA-MM-JJ --operators-date AAAA-MM-JJ
python scripts/phone-data/refresh.py --check
```

Le script affiche les attributaires nouveaux depuis le fichier précédent : les
relire, et ajouter à `WITHHELD_HOLDER_CODES` (dans le script) le code de tout
attributaire qui est une personne physique ; son nom n'est alors pas livré.

`fr_usage_categories.csv` est tenu à la main. Après une mise à jour, régénérer
`fixtures/hit.json` si un bloc cité par les tests a changé.

## 8. Tests

```bash
PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider modules/phone_parse/tests
```

Hors ligne : jeu de référence `fixtures/hit.json`, saisies sans résultat
`fixtures/miss.json`, normalisation, région par défaut, numéros courts,
recherche au plus long préfixe, catégories d'usage, empreintes du verrou,
absence totale de requête même avec des fixtures 403/429 chargées,
bibliothèque absente ou version « lite », données absentes.

## 9. Contact

Mainteneur : COSINT (https://github.com/k0nrd/COSINT).
