# phone_complaints_us — Signalements de consommateurs (FCC, numéros +1)

Module optionnel du Market COSINT (`kind: phone`, cible `phone`). Proposé sur
les fiches « numéro de téléphone » ; `market.json` ne déclare aucun
`entityTypes` (le type est dans la table de base).

## Ce qu'il fait

Pour un numéro nord-américain écrit avec son indicatif, il compte les plaintes
de consommateurs américains qui citent ce numéro dans le jeu de données
ouvertes « CGB - Consumer Complaints Data » de la FCC, en **une seule requête**
par cible :

```
GET https://opendata.fcc.gov/resource/3xyp-aqkj.json
    $select = issue,count(*),min(ticket_created),max(ticket_created)
    $group  = issue
    $where  = caller_id_number in (<3 écritures>)
              OR advertiser_business_phone_number in (<3 écritures>)
```

Les trois écritures cherchées : `ddd-ddd-dddd`, `dddddddddd`, `(ddd) ddd-dddd`.
Seuls des chiffres remis en forme par le module entrent dans la requête.

Ce n'est pas un annuaire : rien ici ne dit à qui appartient le numéro.

## Résultats

Le module ne crée **aucune nouvelle entité** : ses trois champs sont des champs
« détail », rangés sur la fiche du numéro de départ. Ils portent le même `url`
(la page du jeu de données, `https://opendata.fcc.gov/d/3xyp-aqkj`).

| champ | contenu | quand |
|---|---|---|
| `complaint_count` | phrase (au singulier pour une seule plainte) : « N signalements de consommateurs américains d’appels affichant ce numéro entre A et B (FCC, non vérifiés ; les numéros affichés sont souvent usurpés) » | dès 1 plainte |
| `complaint_period` | `AAAA-MM-JJ / AAAA-MM-JJ` (première et dernière plainte) | si le service donne les dates |
| `complaint_types` | motifs et nombres, par ordre décroissant, cinq au plus puis « autres motifs (n) » | dès 1 plainte |

- **Confiance** : 0,50 à partir de 3 plaintes, 0,30 pour 1 ou 2. Jamais plus :
  plaintes non vérifiées, numéros affichés souvent usurpés. Pas de
  `confidence_breakdown` (il n'est exigé qu'au-dessus de 0,5).
- **Base** (`rgpd_basis`) : `donnee publique volontairement publiee` (données
  ouvertes publiées par la FCC ; le moteur n'a pas de valeur plus proche).
- **Aucune plainte = aucun résultat.** Le silence ne veut pas dire « numéro
  sain » : une partie du jeu écrit les numéros autrement.
- Pas de ligne de synthèse : la phrase de `complaint_count` en tient lieu.

## Cible

Acceptée : `+1` ou `001` suivi de dix chiffres, l'indicatif régional et le
central commençant chacun par 2 à 9. Espaces, points, tirets et parenthèses
sont tolérés entre les chiffres (`+1 (202) 555-0143`).

Refusé sans aucune requête (`accepts_target` faux, résultat vide) :

- un numéro à dix chiffres **sans indicatif** : ce pourrait être le numéro
  national d'un autre pays, envoyé pour rien à un service américain ;
- `1` sans `+` ni `00`, tout autre indicatif (un numéro français par exemple) ;
- extension, lettres, caractères non ASCII, plus ou moins de dix chiffres,
  indicatif régional ou central commençant par 0 ou 1.

Le plan `+1` couvre aussi le Canada et des territoires des Caraïbes : leurs
numéros sont acceptés, mais le jeu ne contient que des plaintes déposées
auprès de la FCC.

## Champs jamais lus

La requête demande une réponse déjà agrégée. La ville, l'État, le code postal,
la position du consommateur et les champs de texte libre ne sont ni demandés
ni lus ; un test vérifie que seules les quatre clés `issue`, `count`,
`min_ticket_created`, `max_ticket_created` de chaque ligne sont consultées.

## Limites

- Numéros `+1` uniquement ; trois écritures seulement.
- Aucune redirection n'est suivie (`follow_redirects=False`) : une requête
  par cible, jamais plus.
- Une date antérieure à octobre 2014 (début du jeu) ou postérieure à
  aujourd'hui est ignorée.
- Débit 1 requête/s, rafale 1, 15 s par requête, 20 s par cible ; corps limité
  à 64 Kio, 200 lignes.
- Statuts : 429 → `TransientError("rate_limit")` (quota du service, partagé
  par adresse IP quand il n'y a pas de jeton ; le module ne réessaie pas),
  affiché « bloqué par le site (trop de requêtes, réessayez plus tard) » et
  non plus comme une simple absence de plainte ; page de challenge, 401 ou
  403 → `Blocked` ; 404 → aucun résultat ; 5xx (503 avec `Retry-After`
  compris), 3xx, 400 et autres statuts → `TransientError` ; réponse non JSON ou de forme inattendue → `Degraded`.
- La valeur `cosint_probe` (sonde hors ligne du moteur) est acceptée par
  `run()` et transmise telle quelle ; le service réel ne lui connaît aucune
  plainte. `accepts_target` la refuse.
- Les libellés de motifs sont ceux de la FCC, en anglais, réduits aux
  lettres, chiffres, espaces et `()/,&'.-`, coupés à 80 caractères ; un
  libellé qui porte une adresse (`@`, `//`) devient « motif non précisé ».

## Tests

Depuis `cosint/` :

```sh
python -m pytest market/phone_complaints_us -q
python -m cli.cosint module lint market/phone_complaints_us --format json
python -m cli.cosint module probe market/phone_complaints_us
```

Hors ligne (httpx.MockTransport). Toutes les réponses sont inventées ; les
numéros viennent de la plage nord-américaine réservée à la fiction
(`555-0100` à `555-0199`).

## Avant diffusion

- Envoyer une requête réelle par le client du moteur (contrôle F2) : la forme
  de la réponse avec `$group=issue` n'a pas été relevée.
- Les règles de quota Socrata sans jeton ont été lues le 2026-11-22 (voir
  `LEGAL.md`) ; elles ne donnent aucun chiffre.

## Contact / retrait

Voir `LEGAL.md`.
