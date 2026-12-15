# company_registries — Registres d'entreprises (Norvège, Finlande, Tchéquie, Pologne)

Module optionnel du Market COSINT (`kind: meta`, cible `meta`). Dans
l'application, il est proposé sur les entités « entreprise », « institution »
et « identifiant unique » (`entityTypes` de `market.json`).

## Ce qu'il fait

À partir d'un numéro national ou d'un nom, il retrouve une entreprise dans
les registres publics de quatre pays, sans clé et en lecture seule (GET).

| Registre | Hôte | Par numéro | Par nom |
|---|---|---|---|
| Norvège — Enhetsregisteret | `data.brreg.no` | numéro d'organisation (9 chiffres) | oui |
| Finlande — PRH / YTJ | `avoindata.prh.fi` | Y-tunnus (`1234567-8`) | nom exact seulement |
| Tchéquie — ARES | `ares.gov.cz` | IČO (8 chiffres) | non |
| Pologne — KRS | `api-krs.ms.gov.pl` | numéro KRS (10 chiffres) | non |
| Pologne — liste blanche TVA | `wl-api.mf.gov.pl` | NIP (10 chiffres) | non |

Ce qu'il ajoute : `fr_company_registry` couvre la France et `gleif_lei`
l'index mondial des LEI ; ce module n'interroge ni l'un ni l'autre et ne
réémet aucun de leurs résultats.

## Routage : un numéro, un seul registre

Un numéro doit porter le préfixe de son pays. Sa forme est reconnue avant
toute requête, et seul le registre de ce pays est interrogé. Espaces,
points et tirets sont tolérés ; la casse ne compte pas.

| Saisie | Registre | Contrôle |
|---|---|---|
| `NO…` (9 chiffres), ou `… MVA` | Norvège | commence par 8 ou 9, clé modulo 11 |
| `FI…` : `FI 1234567-8`, ou `FI` + 8 chiffres | Finlande | clé modulo 11 |
| `CZ…`, `IČO …` ou `CZ IČO …` (8 chiffres) | Tchéquie | clé modulo 11 |
| `KRS …` ou `PL KRS …` (1 à 10 chiffres) | Pologne, KRS | aucune clé (numéro complété par des zéros) |
| `PL…`, `NIP …` ou `PL NIP …` (10 chiffres) | Pologne, liste TVA | clé modulo 11 |
| autre texte de 3 à 200 caractères contenant une lettre | Norvège et Finlande | recherche par nom |

Un numéro écrit sans préfixe pays (8, 9 ou 10 chiffres, `1234567-8`,
`999-000-00-14`) n'est envoyé à aucun registre, même quand la clé d'un pays
passe : un SIREN français qui commence par 8 ou 9 passe souvent la clé
norvégienne, et un numéro de client complété par des zéros a la forme d'un
numéro KRS. `No.` et `No:` (abréviation de « numéro ») ne valent pas le
préfixe norvégien : `No. 900000308` n'est envoyé à aucun registre. Le
module affiche ces cinq formes : `NO 900000014`, `FI 0000001-9`,
`CZ IČO 00000019`, `PL KRS 0000000019`, `PL NIP 9990000014`. Elles sont
acceptées telles quelles : un tel numéro se relance en le recopiant. Le
REGON polonais (`PL REGON …`) est affiché lui aussi, mais aucun registre
n'est interrogé par ce numéro : il ne se relance pas.

Refusés sans aucune requête : tout numéro sans préfixe pays, quels que
soient sa longueur et sa clé (SIREN, SIRET, numéro de téléphone, numéro de
compte ou de dossier, avec ou sans séparateurs) ; valeur vide, moins de
3 caractères ; après un préfixe, clé de contrôle fausse, nombre de chiffres
incorrect (sauf un numéro très court, voir « Limites connues »), ou numéro
`NO…` qui ne commence ni par 8 ni par 9 ; texte contenant six chiffres qui
se suivent, même séparés par des espaces, points, deux-points, soulignés,
barres obliques ou inverses, ou tirets, sous toutes leurs formes (pleine
largeur, tirets typographiques et autres tirets Unicode, signe moins), et
même après un libellé (`SIREN 900 000 308`,
`Téléphone portable : 06 12 34 00 00`, `Date de naissance : 04/01/1985`) ;
texte ayant la forme d'un numéro de TVA étranger (`FR…`, `DE…`) ou d'un LEI,
avec ou sans le mot `LEI` devant ; adresse web ou de messagerie, caractère
de contrôle, plus de 200 caractères. Le module étant proposé sur les fiches
« identifiant unique », un texte qui a la forme d'un identifiant n'est
jamais envoyé comme un nom : mot mêlant lettres et au moins trois chiffres
(`AB1234`, `AB-123-CD`), plus de quatre chiffres et plus de chiffres que de
lettres (compte bancaire écrit par groupes), mot de plus de 40 caractères,
nom d'hôte ou identifiant pointé (`exemple.example`, `prenom.nom`), date
(`2024-01-04`, `04.01.2024`). Les chiffres et les séparateurs comptent quelle
que soit leur écriture (pleine largeur, chiffres arabes-indiens ou en
exposant, tirets Unicode…) ; les caractères invisibles ou combinants glissés
entre les chiffres sont ignorés ; le texte envoyé reste celui qui a été
saisi. Conséquence :
une entreprise dont le nom est surtout fait de chiffres, ou dont le nom
contient six chiffres groupés (`Studio 54 2026 AS`), se cherche par son
numéro, écrit avec son préfixe.
`accepts_target` applique la même règle : le moteur n'appelle alors ni
`probe` ni `run`.

## Résultats

Numéro retrouvé tel quel dans la réponse (confiance 0,9, ventilation
`api_200` 0,5 + `number_match` 0,4) :

| champ | exemple (fixture synthétique) | sur le tableau |
|---|---|---|
| `company` | `COSINT PROBE AS` | entité entreprise |
| `registration_number` | `NO 900000014`, `PL KRS 0000000019`, `PL NIP 9990000014` | détail (un par identifiant) |
| `location` | `Eksempelveien 1, 0001 OSLO, Norge` | entité lieu |
| `status` | `enregistrée`, `en faillite`, `en liquidation`, `radiée (2020-01-31)`, `TVA : active (Czynny)` | détail |
| `activity` | `62.010 Programmeringstjenester`, `NACE 62010` | détail |
| `website` | `https://www.cosint-probe.example` | entité site web |

Nom (homonymes possibles) : **une ligne `company_match` par candidat** et
rien d'autre, par exemple `COSINT PROBE AS — NO 900000014 — OSLO`. Trois
candidats au plus par registre. Nom identique (casse, accents et ponctuation
ignorés) : confiance 0,5 ; nom seulement approchant (Norvège) : 0,35. En
Norvège, chaque mot saisi doit figurer dans le nom du candidat ; en Finlande
seul un nom exactement identique est gardé (un mot courant y renvoie des
centaines de fiches). Aucun identifiant, adresse ou site d'un candidat n'est
émis comme s'il appartenait à l'entité cherchée : relancez le module sur le
numéro voulu, recopié avec son préfixe tel qu'il est affiché
(`NO 900000014`), pour la fiche détaillée.

`lookup_summary` : une ligne datée, seulement quand un registre n'a pas pu
répondre alors que l'autre a répondu, par exemple
`2026-11-17 14:02 UTC — registres interrogés : Norvège · sans réponse :
Finlande (quota) · recherche incomplète`. Elle s'écrit sur la fiche de
départ. Aucune ligne quand tout a répondu.

## Jamais lus, jamais émis

- dirigeants, représentants, fondés de pouvoir, associés (même masqués par
  le registre polonais), dates de naissance, numéros PESEL ;
- comptes bancaires de la liste TVA polonaise ;
- téléphones, adresses de messagerie, mention « c/o » d'une adresse ;
- l'adresse d'un entrepreneur individuel : forme `ENK` ou forme absente
  (Norvège), forme `26`, libellé de personne physique ou de succession dans
  l'une des trois langues, ou forme juridique absente (Finlande), formes `100`
  à `109`, `424`, `425`, ou forme absente ou illisible (Tchéquie ; le code est
  lu en texte comme en nombre ; `424` et `425` sont cités de mémoire, non
  relus sur la liste officielle), sujet sans numéro KRS (liste TVA
  polonaise). Dans le doute, pas d'adresse. Seul son nom commercial
  enregistré est émis, comme `company`, jamais comme une personne. Ce nom
  est souvent celui de la personne elle-même (c'est toujours le cas dans la
  liste TVA polonaise) : il apparaît alors sur une fiche « entreprise » ;
- un entrepreneur individuel n'apparaît jamais dans une recherche par nom.

## Erreurs

- Numéro (un seul registre) : 429 → `TransientError` (`Retry-After` borné à
  une heure, 60 s par défaut) ; page de challenge, 401 ou 403 →
  `BlockedByTarget` ; 400, 404, 410, 422 → aucun résultat ; 5xx, délai
  dépassé, JSON illisible → `TransientError`.
- Nom (deux registres) : un registre en quota, bloqué, en erreur ou illisible
  est **écarté et nommé dans la ligne de synthèse** ; la recherche continue.
  `BlockedByTarget` seulement si les deux sont bloqués ; `TransientError` si
  aucun n'a répondu pour une autre raison. Le quota est testé avant le
  détecteur de blocage.
- Aucune nouvelle tentative ni attente côté module. Deux requêtes au plus par
  recherche, 8 s chacune ; aucun nouveau registre n'est interrogé après 18 s.

## Limites connues

- **Jamais exécuté sur le réseau réel.** Les lectures sont écrites d'après
  des réponses réelles relevées le 2026-11-17 par l'étude préalable (une par
  registre), puis testées hors ligne sur des fixtures inventées.
- Non vérifié sur une réponse réelle : le champ `website` de l'API
  finlandaise, les codes de situation finlandais (`KONK`, `SELTILA`, `SANE`),
  le code de forme `26` (entrepreneur individuel finlandais), les noms de
  clés du `dzial6` du KRS (liquidation, faillite : recherche par fragment de
  nom de clé), la réponse 410 de la Norvège pour une unité radiée, le
  registre `S` du KRS, la réponse de la liste TVA une fois la limite
  quotidienne atteinte.
- Statut `enregistrée` : déduit de l'absence de signe contraire (date de fin,
  faillite, liquidation), pas d'un champ « active » du registre.
- Un préfixe suivi d'une espace et d'un numéro très court (quatre chiffres
  au plus, cinq après `CZ IČO`, `CZ ICO` ou `PL NIP` : `NO 1234`,
  `PL NIP 12345`) a
  la forme d'un nom : il part en recherche par nom vers la Norvège et la
  Finlande. Ce n'est le numéro valide d'aucun registre.
- La garde des noms est une heuristique. Peuvent encore partir en recherche
  par nom, vers la Norvège et la Finlande : un numéro de cinq chiffres
  groupés au plus (`Code client 12 345`), un pseudo avec deux chiffres au
  plus (`jdupont75`), une date écrite en lettres (`né le 4 janvier 1985`),
  une plaque étrangère ou d'un ancien format écrite avec des espaces
  (`B AB 1234`, `123 ABC 75`), un numéro dont les chiffres sont séparés
  par un autre signe (virgule, apostrophe, point médian, séparateurs arabes,
  parenthèses…) et précédé d'un libellé plus long que lui
  (`Numéro de compte client Exemple : 12'345'678`), des chiffres écrits en
  idéogrammes chinois.
- Une plaque française (`AB 123 CD`) ou un numéro de passeport français
  (`18 AV 12345`), même coupés par des espaces ou d'autres séparateurs et
  même après un libellé, ne partent jamais comme nom. Coût : un nom fait
  d'un mot de deux lettres, trois chiffres et un mot de deux lettres
  (`LE 104 DE PARIS`, `TV 123 AS`), ou de deux chiffres, deux lettres et
  cinq chiffres (`Exemple 75 BD 75011`), ne se cherche plus par nom.
- `No` sans point ni deux-points (`No 900 000 308`, `no 900000308`) vaut le
  préfixe norvégien : le numéro part vers la Norvège quand la clé
  norvégienne passe, ce qui arrive à un SIREN qui commence par 8 ou 9.
  Écrivez `N°`, `No.` ou `No:` pour « numéro ».
- La liste TVA polonaise n'accepte que 100 recherches par jour.
- Les libellés (statut, synthèse) sont en français quelle que soit la langue
  de l'interface, comme pour les autres modules.
- Les conditions d'utilisation d'ARES et du KRS n'ont pas pu être lues : voir
  `LEGAL.md`.

## Exemple

```sh
python -m cli.cosint module lint market/company_registries --format json
python -m cli.cosint module probe market/company_registries --format json
```

## Tests

```sh
python -m pytest market/company_registries -q
```

Hors ligne (`httpx.MockTransport`, une réponse par hôte). Fixtures
synthétiques : `hit.json` (recherche par nom norvégienne, sert à la sonde),
`no_unit.json`, `fi_companies.json`, `cz_subject.json`, `pl_krs.json`,
`pl_nip.json`, `miss.json`, `blocked.html`, `rate_limit.json`. Les numéros
sont inventés (clé de contrôle valide) ; les noms, adresses
et sites (`.example`) sont inventés. `blocked.html` et `rate_limit.json`
sont écrites à la main : aucun blocage n'a été observé sur ces services.

## Cadre légal

Voir `LEGAL.md`.
