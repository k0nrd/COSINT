# fr_company_registry — Annuaire des entreprises (France)

Module optionnel du Market COSINT (`kind: meta`, cible `meta`). Dans
l'application, il est proposé sur les entités « entreprise », « institution »
et « identifiant unique » (`entityTypes` de `market.json`).

## Ce qu'il fait

À partir d'un SIREN, d'un SIRET, d'un numéro de TVA français ou d'un nom, il
retrouve la fiche de l'entreprise dans l'API publique « Recherche
d'entreprises » de l'État (INSEE Sirene + Registre national des entreprises).

| champ | exemple (fixture synthétique) | sur le tableau |
|---|---|---|
| `company` | `EXEMPLE INDUSTRIES` | entité entreprise (réutilise l'entité de départ si c'est le même nom) |
| `location` | `12 RUE DE L'EXEMPLE 69001 LYON` | entité lieu |
| `full_name` (5 au plus) | `CAMILLE EXEMPLE` | entité personne |
| `siren`, `siret`, `vat_number` | `000000018` | détail |
| `status` | `active` ou `cessée` | détail |
| `creation_date` | `2001-02-03` | détail |
| `activity_code` (NAF), `legal_form_code`, `company_category` | `62.01Z`, `5710`, `PME` | détail |
| `coordinates` | `45.7676,4.8345` | détail |
| `officers` | `CAMILLE EXEMPLE (Directeur Général) ; …` | détail (une seule ligne pour tous les dirigeants) |
| `company_match` | `EXEMPLE INDUSTRIES SERVICES — SIREN 000000034 — BORDEAUX` | détail (recherche par nom : une ligne par candidat, rien d'autre) |

Le nombre d'entités créées est volontairement faible. Une recherche par nom
n'en crée aucune : chaque candidat est une ligne de texte sur la fiche de
départ. Une recherche par identifiant crée une entreprise, un lieu et cinq
personnes au plus ; tout le reste est du texte sur la fiche. Pour un
entrepreneur individuel, ni `location` ni `coordinates` ne sont émis (le
siège est souvent le domicile de la personne).

## Cible et validation

Le moteur ne valide pas la valeur : le module le fait lui-même, et ne lance
aucune requête sur une valeur qu'il ne sait pas traiter.

- Neuf chiffres (SIREN) ou quatorze chiffres (SIRET), espaces, points et
  tirets tolérés : la clé de Luhn du SIREN est vérifiée, puis la recherche se
  fait sur le SIREN. Le résultat n'est gardé que si son SIREN est celui
  demandé (confiance 0,9).
- Le mot `SIREN` ou `SIRET`, seul en tête, peut précéder le numéro
  (`SIREN 000000018`, `Siret : 000 000 018 00010`) : c'est la forme que le
  module affiche dans ses lignes de candidats, qui se relance telle quelle.
  Le numéro doit avoir la longueur du mot (neuf chiffres après `SIREN`,
  quatorze après `SIRET`) ; sinon, aucune requête. Un autre libellé
  (`N° SIREN …`, `Numéro SIREN …`) n'est pas lu.
- `FR` + deux caractères + neuf chiffres (TVA) : même traitement.
- Autre texte de 3 à 200 caractères qui a la forme d'un nom (au moins une
  lettre, voir le point suivant) : recherche par nom, trois candidats au
  plus, chacun dans une ligne `company_match` (nom, SIREN, commune), le nom
  exact en premier. Nom identique (casse, accents et ponctuation ignorés) :
  confiance 0,5 ; nom seulement approchant : 0,35. Aucun identifiant, adresse
  ou dirigeant d'un candidat n'est émis : relancez le module sur le SIREN
  voulu (`SIREN 000000018` ou les neuf chiffres seuls) pour obtenir la
  fiche détaillée.
- Le module étant proposé sur les fiches « identifiant unique », un texte
  qui a la forme d'un identifiant n'est **jamais envoyé comme nom** : IBAN
  ou numéro de compte, numéro de passeport ou de pièce, numéro de téléphone
  ou de sécurité sociale, carte bancaire, plaque, numéro d'un registre
  étranger (`CZ 00000019`, `PL NIP …`), LEI, nom d'hôte (`exemple.example`),
  date en chiffres, adresse de portefeuille, mot de plus de 40 caractères.
  Six chiffres qui se suivent, même séparés par des espaces, points,
  deux-points, soulignés, barres ou tirets, quelle que soit leur écriture
  (pleine largeur, arabes-indiens, exposants, tirets Unicode), et même
  précédés d'un libellé (`N° SIREN 900 000 308`, `Passeport n° …`), ne
  partent jamais comme nom. Une plaque française (`AB 123 CD`) ou un numéro
  de passeport français (`18 AV 12345`), même coupés par des espaces ou
  d'autres séparateurs et même après un libellé, non plus. Cette garde est
  la copie de celle de `company_registries` (et de `gleif_lei`) ; un test
  vérifie que les copies restent identiques.
- Refusés sans requête : valeur vide, moins de 3 caractères, valeur sans
  lettre qui n'est pas un SIREN, un SIRET ou une TVA, suite de chiffres
  d'une autre longueur, clé de Luhn fausse, adresse e-mail, URL, caractère
  de contrôle ou de mise en forme invisible (catégorie Unicode C : espace
  sans chasse, trait d'union conditionnel…), plus de 200 caractères, et
  tout ce qui a la forme d'un identifiant (point précédent). Une valeur
  refusée ne lance ni la sonde ni la recherche (`accepts_target`).

## Limites

- Les dates de naissance des dirigeants ne sont jamais lues. Les fiches à
  diffusion restreinte (`statut_diffusion` différent de `O`) sont ignorées.
- Une recherche par nom donne des candidats : des homonymes existent.
- La recherche par SIRET passe par le SIREN : le SIRET renvoyé est celui du
  siège, pas forcément celui saisi.
- Une suite de chiffres qui n'a ni neuf ni quatorze chiffres n'est jamais
  cherchée comme nom.
- Neuf ou quatorze chiffres dont la clé de Luhn passe (une valeur sur dix)
  sont lus comme un SIREN ou un SIRET et envoyés comme tels, quelle que soit
  leur origine : c'est le rôle du module.
- Un SIREN précédé d'un autre libellé que le mot `SIREN` seul
  (`N° SIREN 900 000 308`) ne part pas : saisir `SIREN 900 000 308` ou les
  chiffres seuls. Une entreprise dont le nom contient six chiffres groupés
  (`Studio 54 2026 SARL`) ne se cherche plus par nom, seulement par son
  SIREN.
- Coût de la règle des plaques et passeports : un nom fait d'un mot de deux
  lettres, trois chiffres et un mot de deux lettres (`LE 104 DE PARIS`), ou
  de deux chiffres, deux lettres et cinq chiffres (`Exemple 75 BD 75011`),
  ne se cherche plus par nom, seulement par son SIREN.
- Un nom d'un seul mot qui contient un point (`E.Leclerc`, `Exemple.fr`)
  est pris pour un nom d'hôte et ne part pas : l'écrire avec une espace
  (`E. Leclerc`, `Exemple fr`).
- La garde des noms reste une heuristique. Peuvent encore partir comme nom :
  cinq chiffres groupés au plus (`Code client 12 345`), un pseudo avec deux
  chiffres au plus (`jdupont75`), une date écrite en lettres, une plaque
  étrangère ou d'un ancien format écrite avec des espaces (`B AB 1234`,
  `123 ABC 75`), un numéro de pièce étranger coupé par des espaces après un
  libellé, un numéro de pièce fait surtout de lettres (deux chiffres au
  plus : `CNI X4RTBPFW4`), un numéro
  dont les chiffres sont séparés par un autre signe (virgule, apostrophe,
  point médian, parenthèses…) et précédé d'un libellé plus long que lui, des
  chiffres en idéogrammes chinois.
- Statuts : 429 → `TransientError` (Retry-After borné à une heure, ou 60 s) ; page de challenge
  ou 403 → `BlockedByTarget` ; 400 ou 404 → aucun résultat ; 5xx, délai
  dépassé, JSON invalide ou forme inattendue → `TransientError`.
- La recherche de personnes (nom d'un dirigeant) n'est pas proposée.

## Exemple

```sh
python -m cli.cosint module lint market/fr_company_registry --format json
python -m cli.cosint module probe market/fr_company_registry --format json
```

## Tests

```sh
python -m pytest market/fr_company_registry -q
```

Hors ligne (`httpx.MockTransport`). Les fixtures reprennent la structure
d'une vraie réponse, avec des identifiants et des noms inventés (SIREN
commençant par `0000000`) : `hit.json` (une fiche), `hit_name.json` (trois
fiches dont une non diffusible), `miss.json`, `blocked.html`,
`bad_request.json`, `rate_limit.json`, `malformed.txt`. `blocked.html`,
`bad_request.json` et `rate_limit.json` sont écrites à la main : aucun cas de
blocage n'a été observé sur le service.

## Cadre légal

Voir `LEGAL.md`.
