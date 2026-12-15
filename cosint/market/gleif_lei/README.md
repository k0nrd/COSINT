# gleif_lei — Legal Entity Identifier (LEI)

Module optionnel du Market COSINT (`kind: meta`, cible `meta`). Proposé sur les
entités `company`, `institution` et `unique_identifier`.

## Ce qu'il fait

Il cherche une entité juridique dans l'index mondial des LEI publié par la
GLEIF, en **une seule requête** par cible :

- la cible est un LEI (20 caractères alphanumériques, clé de contrôle
  ISO 17442 valide) : lecture directe de l'enregistrement. Sans le mot
  `LEI` devant, le LEI s'écrit d'un seul bloc, collé ou avec des tirets,
  points, deux-points ou soulignés (`529900COSINTTEST0274`,
  `529900-COSINTTEST-0274`), et il n'est lu que s'il contient une lettre,
  n'est pas fait de lettres puis seulement de chiffres et n'est pas un IBAN
  valide. Sinon (LEI écrit avec des espaces, par exemple), il se saisit
  avec le mot `LEI` devant (`LEI 5299 00CO SINT TEST 0274`) : voir
  « Conséquence » plus bas ;
- sinon, si la cible a la forme d'un nom : recherche plein texte sur le nom,
  trois candidats au plus ;
- sinon : aucune requête (voir « Cible »).

## Résultats

Le module remonte volontairement peu d'entités, pour ne pas couvrir le tableau
de nœuds à chaque recherche :

| champ | contenu | quand |
|---|---|---|
| `company` | nom légal | seulement si l'entité est identifiée : LEI exact, ou nom exact et résultat unique |
| `lei_record` | une ligne complète : nom, LEI, numéro de registre et juridiction, statut de l'entité, statut du LEI, date de création, BIC, adresse légale | un par enregistrement |
| `location` | adresse légale | seulement si l'entité est identifiée |
| `country` | code pays ISO de l'adresse légale | seulement si l'entité est identifiée |
| `lei_matches` | `86 (3 shown)` | recherche par nom avec plus de candidats que ceux montrés |

Exemple de ligne `lei_record` (valeurs synthétiques des fixtures) :

```
EXEMPLE MAGYARORSZÁG KORLÁTOLT FELELŐSSÉGŰ TÁRSASÁG | LEI 529900COSINTTEST0274 | registry no. 00-00-000001 (HU) | entity ACTIVE | LEI status ISSUED | created 2014-02-08 | BIC EXMPHUHBXXX | PÉLDA ÚT 1, 1000 BUDAPEST, HU
```

Chaque ligne se suffit à elle-même : sur le tableau, les champs « détail »
d'une recherche sont regroupés sur la fiche de départ, et trois lignes
distinctes y restent lisibles (des champs séparés `lei`, `statut`, `adresse`
répétés trois fois ne diraient plus à quelle société ils se rapportent).

Pour une société française, le numéro de registre est le SIREN : il peut servir
de point de départ au module `fr_company_registry`.

Confiance : 0,95 pour une lecture par LEI ; 0,85 pour un résultat unique dont
le nom légal est exactement le nom cherché ; 0,60 pour les autres candidats
d'une recherche par nom (un candidat n'est pas une identification).

## Écarts par rapport à l'étude préalable

- L'étude prévoyait `location` et `country` pour chaque enregistrement. Ils ne
  sont émis, comme `company`, que pour une entité identifiée (LEI exact, ou
  nom exact et résultat unique). Un simple candidat d'une recherche par nom
  ne laisse qu'une ligne `lei_record` sur la fiche de départ : aucune fiche
  n'est créée et rien n'est rattaché à l'entité cherchée comme s'il lui
  appartenait. Relancez le module sur le LEI voulu pour obtenir l'entité.
- Les détails (`lei`, numéro de registre, juridiction, statuts, date, BIC) sont
  réunis dans le seul champ `lei_record` au lieu de champs séparés.
- Les sociétés mères (`direct-parent`, `ultimate-parent`) demandent une seconde
  requête par enregistrement : elles ne sont pas interrogées.
- L'adresse d'un entrepreneur individuel (catégorie `SOLE_PROPRIETOR`) n'est
  jamais remontée.

## Cible

Valeur refusée sans aucune requête (résultat vide) : moins de 2 ou plus de
200 caractères, aucun chiffre ni lettre, caractère de contrôle, adresse web
(`://`) ou adresse de messagerie.

Le module est proposé sur les fiches « identifiant unique » et part aussi
quand on lance tous les modules compatibles. La recherche plein texte ne part
donc que pour un texte qui a la forme d'un nom. Sont refusés, sans aucune
requête ni comme LEI ni comme nom :

- une valeur sans lettre : SIREN, SIRET, numéro de téléphone ou de sécurité
  sociale, date, `1234` ;
- six chiffres de suite, ou quelques lettres suivies d'un long numéro
  (`FR19900000308`, `CZ00000019`) ;
- six chiffres qui se suivent, même séparés par des espaces, points,
  deux-points, soulignés, barres obliques ou inverses, ou tirets, sous
  toutes leurs formes (pleine largeur, tirets typographiques et autres
  tirets Unicode, signe moins), et même après un libellé :
  `Numéro SIREN 900 000 308`, `Téléphone portable : 06 12 34 00 00`,
  `Date de naissance : 04/01/1985`, `Studio 54 2026 AS` ;
- un mot qui mêle des lettres et au moins trois chiffres (`12AB34567`,
  `AB-123-CD`) ;
- plus de quatre chiffres, et plus de chiffres que de lettres
  (`GB29 NWBK 6016 1331 9268 19`) ;
- un mot de plus de 40 caractères (clé, adresse de portefeuille) ;
- un nom d'hôte ou un identifiant pointé d'un seul mot (`exemple.example`,
  `prenom.nom`) ;
- 20 caractères en forme de LEI qui ne sont pas lus comme un LEI : clé de
  contrôle fausse (avec ou sans le mot `LEI` devant), ou LEI écrit en
  plusieurs blocs sans le mot `LEI` devant ;
- sans le mot `LEI` devant, une valeur n'est jamais lue comme un LEI, même
  quand la clé LEI passe (une valeur de 20 caractères sur 97 la passe par
  hasard), si elle est écrite en plusieurs blocs (`5299 00CO SINT TEST 0274`,
  `Visa 4970 2051 7619 4358`), faite de lettres puis seulement de chiffres
  (`VISA4970205176194358`), faite de 20 chiffres, ou si c'est un IBAN
  valide.

Les chiffres et ces séparateurs comptent quelle que soit leur écriture
(pleine largeur, chiffres arabes-indiens ou en exposant, tirets Unicode…) ;
les caractères invisibles ou combinants glissés entre les chiffres sont
ignorés. Ces règles valent aussi pour un numéro précédé d'un libellé ; ce
qui passe encore est décrit dans « Limites ». Le texte envoyé reste celui
qui a été saisi.

Conséquence : une société dont le nom est surtout fait de chiffres, dont le
nom contient six chiffres groupés (`Studio 54 2026 AS`), ou dont le nom tient
en un seul mot en forme de nom d'hôte (`exemple.example`), ne se cherche pas
par son nom : cherchez-la par son LEI. Un LEI écrit avec des espaces, fait
seulement de chiffres, fait de lettres puis seulement de chiffres, ou qui est
aussi un IBAN valide, se saisit précédé du mot `LEI`
(`LEI 5299 00CO SINT TEST 0274`, `lei: …`, `L.E.I. …`, `LEI – …`). Ce mot
est un mot entier, en tête de la valeur : `Leila …` ou `Leipzig …` ne le
sont pas. Collé à un LEI qui commence par une lettre, il n'est pas reconnu :
séparez-le par une espace. Ne déclenchent aucune requête : `LEI n° …`,
`Code LEI : …`, `N° LEI …`, `LEI (…)`, et un LEI écrit en caractères pleine
largeur.

## Limites

- La garde des noms est une heuristique. Peuvent encore partir en
  recherche plein texte : un numéro de cinq chiffres groupés au plus
  (`Code client 12 345`), un pseudo avec deux chiffres au plus
  (`jdupont75`), une date écrite en lettres (`né le 4 janvier 1985`), une
  plaque étrangère ou d'un ancien format écrite avec des espaces
  (`B AB 1234`, `123 ABC 75`), un numéro dont les chiffres sont séparés par
  un autre signe (virgule, apostrophe, point médian, séparateurs arabes,
  parenthèses…) et précédé d'un libellé plus long que lui
  (`Numéro de compte client Exemple : 12'345'678`), des chiffres écrits en
  idéogrammes chinois. Peut encore partir en lecture directe : un libellé
  collé au numéro, sans espace, qui fait avec lui 20 caractères et passe la
  clé LEI par hasard, une fois sur 97 (`PASSEPORTNO` suivi d'un numéro de
  pièce) ; séparer le libellé du numéro par une espace évite ce cas. Et
  `Lei` écrit comme un mot (prénom ou nom de famille) vaut le mot `LEI` :
  ce qui le suit, espaces compris, part en lecture directe quand sa clé
  passe, une fois sur 97 quand cette suite fait 20 caractères.
- Une plaque française (`AB 123 CD`) ou un numéro de passeport français
  (`18 AV 12345`), même coupés par des espaces ou d'autres séparateurs et
  même après un libellé, ne partent jamais en recherche plein texte. Coût :
  un nom fait d'un mot de deux lettres, trois chiffres et un mot de deux
  lettres (`LE 104 DE PARIS`, `Exemple NV 100 BV`), ou de deux chiffres,
  deux lettres et cinq chiffres (`Exemple 75 BD 75011`), ne se cherche plus
  par nom : le chercher par son LEI.
- La recherche plein texte de la GLEIF porte sur plusieurs champs et renvoie
  des candidats classés par elle ; le module n'en montre que trois et indique
  le total dans `lei_matches`.
- Toutes les sociétés n'ont pas de LEI (il est surtout exigé pour les
  opérations sur les marchés financiers) : l'absence de résultat ne dit rien
  de l'existence de la société.
- Débit 0,5 requête/s. Statuts : 429 → `TransientError` (Retry-After ou
  60 s) ; page de challenge ou 403 → `Blocked` ; 404 → aucun résultat ;
  5xx → `TransientError` ; JSON invalide → `Degraded`.
- Les formes de réponse « enregistrement unique » (`data` objet) et « 404 »
  des fixtures `hit_single.json` et `not_found.json` suivent le format JSON:API
  de l'API ; aucun échantillon réel de ces deux formes n'a été relevé.

## Tests

Depuis la racine du dépôt :

```sh
python -m pytest cosint/market/gleif_lei -q
```

Depuis `cosint/` :

```sh
python -m cli.cosint module lint market/gleif_lei --format json
python -m cli.cosint module probe market/gleif_lei
```

Hors ligne (httpx.MockTransport). Les fixtures dérivent d'échantillons réels
relevés le 2026-11-09 ; noms, adresses, LEI et numéros de registre y sont
remplacés par des valeurs synthétiques.

## Contact / retrait

Voir `LEGAL.md`.
