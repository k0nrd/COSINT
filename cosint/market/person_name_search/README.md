# person_name_search — Recherche par nom (candidats)

Module optionnel du Market (`kind: meta`, proposé sur les fiches
« personne »). Il cherche un nom de personne dans huit sources d'intérêt
public et rend des **candidats** : des fiches qui portent ce nom.

Un nom n'est pas un identifiant. Rien de ce que rend ce module n'est un fait
sur la personne de la fiche : chaque ligne est un homonyme possible, tant
que vous ne l'avez pas vérifiée par un autre élément (employeur, ville,
pseudo, e-mail).

## Ce qu'il fait

- Dix requêtes GET au plus, sans clé : une recherche par source, plus la
  lecture du `robots.txt` de theses.fr et d'IdRef.
- Quatre requêtes en même temps au plus, 8 secondes chacune.
- Chaque candidat est rendu dès qu'il existe ; une ligne datée de synthèse
  est rendue en dernier.
- Lancement **à la demande seulement** : le module ne fait pas partie de
  « lancer tous les modules », une seule recherche de ce type à la fois
  (réglé côté application, par son identifiant).

## Saisie acceptée

| Accepté | Refusé (aucune requête) |
|---|---|
| 2 à 5 mots de lettres, trait d'union et apostrophe admis à l'intérieur d'un mot | un seul mot |
| 4 à 80 caractères | un chiffre, une arobase, `/`, `_`, parenthèses, guillemets |
| une initiale suivie d'un point (« Jeanne B. Dupont ») : elle n'est pas envoyée, mais un candidat doit avoir un mot qui commence par cette lettre | un point suivi d'une lettre (pseudo, adresse, nom de domaine) |
| « NOM, Prénom » | moins de deux mots d'au moins deux lettres |

Nom de famille : ce qui précède la virgule ; sinon le ou les mots écrits en
capitales (« DUPONT Jeanne ») ; sinon le dernier mot. Un mauvais découpage
trouve moins, jamais plus.

**Recontrôle de chaque réponse** : accents et casse retirés, trait d'union
et apostrophe comptés comme un espace, **chaque mot saisi doit figurer dans
le nom du candidat**. Une fiche qui ne contient qu'un des mots (ou qui ne
les contient que dans une biographie ou un nom d'établissement) est écartée.

## Sources

| Source | Requêtes | Gardé par candidat | Jamais lu |
|---|---|---|---|
| Recherche d'entreprises (État français) | 1 | nom du dirigeant, qualité, nom de la société, lien vers la page publique de la société | date et année de naissance, nationalité ; entrepreneurs individuels et fiches à diffusion partielle écartés |
| OpenAlex (auteurs) | 1 | nom, établissement, pays, nombre de publications | identifiant ORCID |
| theses.fr | 2 (son `robots.txt`, puis la recherche) | rôles, disciplines, établissements | fiches (et thèses) que son `robots.txt` désigne |
| IdRef | 2 (idem) | vedette sans date, précision (métier) | année de naissance ; fiches que son `robots.txt` désigne |
| Library of Congress | 1 | vedette sans date, profession | dates, lieux de naissance et de décès |
| GND (lobid) | 1 | vedette, profession | dates, genre, conjoint, fratrie, enfants, lieux |
| data.bnf.fr | 1 | nom, lien de la fiche | dates (non demandées dans la requête) |
| Bluesky | 1 | nom affiché, identifiant du compte | avatar, biographie ; comptes portant une étiquette système (préfixe « ! », dont `!no-unauthenticated`) |

GitHub n'est pas interrogé : sa recherche ne rend pas le nom, le recontrôle
ne pourrait pas se faire.

mastodon.social, source de la version 1.0.0, a été retiré en 1.1.0 : aucun
candidat lors des deux recherches réelles du 2026-11-22 ; décision du
propriétaire du projet du 2026-12-09.

## Résultats

Un seul champ par candidat, `person_candidate` :

```
Nom — contexte · nature de la source (source numéro)
```

par exemple « Prénom NOM — Présidente, SOCIÉTÉ X · registre des sociétés
(SIREN 900000001) » ou « Nom, Prénom · fichier d'autorité (IdRef 00000003X) ».
Les tirets longs et les points médians sont retirés du nom rendu : un nom
d'écran ne peut pas se fabriquer un faux contexte dans sa propre ligne.
`site` porte le nom de la source, `url` le lien vers la fiche à la source
(page jamais contactée par le module).

**Une ligne unique par fiche.** La parenthèse finale donne la source et le
numéro de la fiche (SIREN, identifiant OpenAlex, numéro theses.fr ou IdRef,
numéro de la Library of Congress, numéro GND, ark de data.bnf.fr) : le même
numéro que dans le lien. Deux homonymes d'un même fichier ont donc deux textes
différents. C'est nécessaire : le tableau range les résultats par leur texte,
et deux fiches au texte identique n'y feraient qu'une seule ligne (les autres
disparaîtraient sans message). La fin de ligne n'est jamais coupée ; seuls le
nom et le contexte sont raccourcis quand la ligne dépasse 300 caractères. Un
profil Bluesky n'a pas de parenthèse : son contexte porte déjà le nom du
compte (un compte de plus de 120 caractères est écarté, sa ligne ne
tiendrait pas entière).

| Cas | Confiance |
|---|---|
| registre ou fichier d'auteurs / d'autorité, la source annonce 5 fiches ou moins | 0,35 |
| profil publié par son titulaire (Bluesky), 5 fiches ou moins | 0,25 |
| la source annonce 6 à 25 fiches | 0,15 |
| la source annonce plus de 25 fiches | aucun candidat : seulement le nombre dans la synthèse |

Le nombre veut dire « une fiche à ce nom existe à la source », jamais « c'est
la personne de la fiche ». Base déclarée sur chaque ligne : « donnee
publique volontairement publiee ».

Plafonds : 5 candidats par source, 30 par recherche (les suivants sont
comptés dans la synthèse). Pour les sources qui n'annoncent pas de total
(Library of Congress, data.bnf.fr), le module demande 26 lignes : s'il les
reçoit, la source est écartée. Pour Bluesky, dont la recherche est floue,
le décompte porte sur les comptes dont le nom correspond vraiment (40
réponses demandées).

Ligne de synthèse `lookup_summary` (la seule chose écrite sur la fiche de la
personne), par exemple :

```
2026-11-22 14:02 UTC — candidats, homonymes possibles : 8 sources interrogées · 7 candidats · 2 écartées (trop d’homonymes : Annuaire des entreprises 8 830, OpenAlex 618) · 1 sans réponse (GND (lobid) : bloqué)
```

## Champs jamais émis

`full_name`, `name`, `display_name`, `profile_url`, `username`,
`avatar_url`, `company`, `location`, `country` : l'application les relie à
des types de fiches ; ils créeraient des fiches liées à la personne comme si
elles étaient les siennes. Les tests le vérifient, et vérifient que le
contexte d'un candidat n'est jamais rendu dans une ligne séparée (elle
serait écrite sur la fiche de la personne).

## Erreurs

| Situation | Effet |
|---|---|
| 429, message de quota, 503 avec `Retry-After` | source écartée, « quota » dans la synthèse ; aucune nouvelle tentative |
| page de protection, 403, 401 | source écartée, « bloqué » |
| redirection (3xx) | jamais suivie, « redirection non suivie » |
| autre statut, corps illisible, panne réseau | source écartée et nommée |
| `robots.txt` de theses.fr ou d'IdRef illisible | la source ne donne rien, aucune recherche ne lui est envoyée |
| toutes les sources interrogées bloquées | `BlockedByTarget` (statut « bloqué »), après l'attente du `Crawl-delay` |
| une source bloquée, d'autres restées sans réponse à l'arrêt | pas d'erreur : la synthèse les nomme (« requête envoyée, sans réponse ») et les compte parmi les sources interrogées, puisque le nom leur a été envoyé |
| toutes en échec pour des raisons diverses | pas d'erreur : la synthèse les nomme |

Une source en échec ne termine jamais la recherche.

## Temps

- aucune nouvelle requête après 36 s ; arrêt de l'attente à 41 s (les
  sources restantes sont dites « non atteintes ») ; budget du module : 45 s ;
- le module ne rend la main que 5 s après sa dernière requête à theses.fr et
  à IdRef, et 3 s après celle à id.loc.gov (leur `Crawl-delay`), sans jamais
  dépasser 44 s. Une recherche dure donc une dizaine de secondes au moins.

## Limites connues

- **Un seul essai réel** (2026-11-22, version 1.0.0, deux recherches par la
  ligne de commande, environ 11 s chacune) : huit sources sur les neuf
  d'alors ont répondu sous la forme attendue ; IdRef n'a répondu à aucune
  des deux (défaut du client HTTP du moteur, corrigé depuis, **non
  réessayé** sur le réseau réel) ; mastodon.social n'a donné aucun candidat
  (source retirée en 1.1.0). Les formes des réponses viennent de l'étude
  préalable du 2026-11-17 (structures seules, valeurs retirées).
  Un champ renommé donne « aucun candidat », jamais une ligne fausse. Points
  que cet essai n'a pas tous tranchés :
  - Recherche d'entreprises : filtre par personne sans paramètre `q` ;
    prénoms composés ; code de catégorie juridique des entrepreneurs
    individuels (le module écarte tout code commençant par 1 ou absent) ;
  - IdRef : sens de `recordtype_z` (« a » lu comme personne physique) ;
  - Library of Congress : sens du champ `count` (non utilisé) ;
  - data.bnf.fr : la requête compare le nom et le prénom à l'identique
    (casse et accents compris) ;
  - Bluesky : présence de `labels` dans la réponse de recherche ;
  - lobid : sa documentation a répondu par une page de protection contre
    les robots à un outil de lecture ; l'interface peut faire de même.
- Redirections jamais suivies : une source qui déplace son interface ne
  donne plus rien (elle est nommée).
- **`robots.txt` lu deux fois de suite** sur theses.fr et IdRef : par le
  moteur (comme pour tout module), puis par le module, à une centaine de
  millisecondes d'écart, alors que ces deux hôtes demandent cinq secondes
  entre deux requêtes. La recherche elle-même part bien cinq secondes plus
  tard. Supprimer la seconde lecture demanderait que le moteur donne au
  module le texte qu'il a déjà lu : ce n'est pas fait.
- OpenAlex sans clé : petit budget quotidien par adresse IP.
- Pas de désambiguïsation avant la recherche (pays, organisation) : le
  moteur ne passe pas d'option. Chaque ligne porte ce qui distingue les
  homonymes.
- Les libellés de champ et la synthèse sont en français dans toutes les
  langues de l'application (comme les autres modules).

## Exemple

```
python -m cli.cosint lookup --target "Prénom Nom" --kind meta --modules person_name_search --modules-dir market
```

(la valeur est envoyée à huit services depuis votre adresse IP).

## Tests

```
python -m pytest market/person_name_search -q
python -m cli.cosint module lint market/person_name_search --format json
python -m cli.cosint module probe market/person_name_search
```

Hors ligne : transport factice par hôte, corps inventés, noms qui
n'existent pas. Aucune page enregistrée d'un vrai service.

## Cadre légal

Voir `LEGAL.md` : pour chaque source, les conditions lues et la date de
lecture ; les règles de minimisation ; ce qui reste à lire.
