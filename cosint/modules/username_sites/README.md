# Recherche de pseudo multi-sites

> *Username search across sites* — slug `username_sites`, version 1.1.0.
> Module **par défaut** (`trust_tier: bundled`) — kind `username`, cible `username`.
> À lancer soi-même : il ne fait pas partie de « lancer tous les modules ».

## 1. Ce qu'il fait

Vous donnez un pseudo ; le module demande à une liste de sites publics (151 dans
la liste validée le 2026-11-22 ; 300 au plus par recherche) si un compte de ce nom existe, et rend les réponses
positives : site, lien du profil, état (confirmé ou à vérifier) et, quand la
page du profil en donne un, un aperçu (nom affiché, présentation, adresse de la
photo).

La validation en ligne du 2026-11-22 avait retenu 158 sites. La revue finale en
a retiré sept, sans nouvelle requête : leur adresse ne désigne pas un compte
(recherche plein texte, collection d'une boutique, jeton, communauté, page de
don d'un fonds), passe par un site tiers de suivi, ou porte un identifiant
d'application. Ils sont nommés dans `data/overrides.json` (`disabled`, avec la
raison et une note).

- **Un résultat est une piste, pas une preuve** : quelqu'un utilise ce nom sur
  ce site. Ce n'est pas forcément la même personne.
- **L'absence de résultat ne prouve rien** : sites qui refusent les robots,
  demandent une connexion, ou n'ont pas répondu à temps. La ligne de synthèse
  dit combien de sites ont réellement répondu.
- Moins de sites que Sherlock ou Maigret, exprès : COSINT s'annonce sous sa
  propre identité, respecte robots.txt, n'envoie ni déguisement ni cookie.
- **Votre adresse IP** est vue par chaque site interrogé, avec le pseudo
  cherché. Pour une enquête sensible, activez un VPN avant de lancer.

## 2. Détection

Pour chaque site, le jeu de données donne deux signatures (statut HTTP **et**
texte) : « trouvé » et « absent ».

| État | Condition |
|---|---|
| trouvé | statut et texte de « trouvé », sans la signature « absent » |
| absent | statut et texte de « absent » |
| bloqué | le détecteur du moteur reconnaît un filtre |
| incertain | tout le reste (corps tronqué, les deux signatures à la fois…) |

« absent » est testé avant « bloqué ». Jamais de décision sur le seul statut.

Quand le texte de « trouvé » d'un site est contenu dans le pseudo cherché, le
site n'est pas interrogé pour ce pseudo (compté « sans réponse claire ») : une
page qui recopie le nom demandé porterait ce texte sans qu'aucun compte existe.

**Contre-vérification** : quand un site dit « trouvé », le module lui demande
un nom tiré au hasard (`zq` + 14 caractères).

| Réponse au nom au hasard | Décision |
|---|---|
| absent | résultat confirmé |
| trouvé | le site dit oui à tout : résultat écarté, site compté « écarté » |
| autre | résultat gardé, « non confirmé », confiance basse |

## 3. Confiance (`confidence_breakdown`)

| Cas | Confiance | Décomposition |
|---|---|---|
| statuts différents, marqueur de 6 caractères ou plus, confirmé | 0,70 | `status_match` 0,25 · `marker_match` 0,25 · `counter_check` 0,20 |
| même statut pour les deux réponses, confirmé | 0,55 | `marker_match` 0,35 · `counter_check` 0,20 |
| marqueur court (moins de 6 caractères), confirmé | 0,45 | `marker_match` 0,25 · `counter_check` 0,20 |
| non confirmé | 0,35 | `marker_match` 0,35 |

La confiance reste dans le rapport (elle sert au tri), mais l'application
n'affiche plus de pourcentage : elle montre l'état « Confirmé » ou « À
vérifier », tiré du verdict `verification` (§ 4).

## 4. Résultats

Deux lignes par compte trouvé, avec la même adresse (le tableau les regroupe),
rendues dès que le site a répondu :

- `profile_url` : lien du profil ; `site` = nom du site ;
- `site_category` : catégorie du site dans le jeu de données.

Chaque ligne d'un compte trouvé porte le verdict `verification` (clé du
rapport, version 0.4.0 du moteur) : `confirmed` quand le nom tiré au hasard
est « absent » (« Confirmé » dans l'application), `unchecked` quand la
contre-vérification n'a pas pu conclure ou n'a pas eu lieu (« À vérifier »).
La ligne de synthèse n'a pas de verdict.

Puis **une** ligne `lookup_summary` par recherche, datée, seulement si au
moins un site a donné une réponse nette. Exemple :

`2026-11-17 14:02 UTC — 212 sites vérifiés sur 300 · 9 trouvés · 31 sans réponse claire · 12 interdits par robots.txt · 2 écartés (réponse identique pour un nom au hasard) · 88 non atteints (temps)`

Puis, **après** la synthèse et dans l'ordre des comptes trouvés, les lignes
d'aperçu (version 1.1.0), avec le même `site`, la même adresse, la même
confiance et le même verdict que le compte :

- `profile_display_name` : nom affiché (80 caractères au plus) ;
- `profile_bio` : présentation (300 caractères au plus) ;
- `profile_image_url` : adresse http(s) absolue de la photo (500 caractères au
  plus).

Ordre de sortie : comptes au fil de l'eau, synthèse, puis aperçus. L'application
garde au plus 500 lignes par recherche : ce plafond ne peut couper que des
aperçus des derniers comptes, jamais un compte ni la synthèse.

Au-delà de 150 comptes trouvés, la recherche s'arrête et la synthèse dit que
le nom est trop répandu.

### Aperçu du profil : ce qui est relevé

- **Aucune requête de plus** : l'aperçu est lu dans la page déjà téléchargée
  pour la détection, seulement quand cette adresse **est** la page du profil
  (`uri_pretty` absent ou égal à `uri_check`) et que la réponse est du HTML.
  Les sites interrogés par une API (environ un tiers) n'ont pas d'aperçu.
- **Où** : dans l'en-tête public de la page (128 Kio au plus, jusqu'au premier
  `</head>`) : balises Open Graph (titre, description, image), Twitter (mêmes
  trois), `description` et `<title>`. Les commentaires, scripts et styles sont
  ignorés, comme tout ce qui suit `</head>`.
- **Nettoyage** : entités décodées, balises retirées, caractères de contrôle
  et de direction (bidi, largeur nulle) supprimés, espaces fusionnées, texte
  coupé à la longueur maximale. Le titre est débarrassé du nom du site et du
  pseudo entre parenthèses, sans perdre le nom : « Alex Martin (pseudo) ·
  Site », « Alex Martin on Site » (aussi « sur », « auf », « na », arobase),
  « Site: Alex Martin » et « pseudo (Alex Martin) · Site » donnent tous
  « Alex Martin ». Le premier label d'un sous-domaine (« community »,
  « support »…) ne retire qu'une valeur égale à lui seul, jamais un nom qui
  le contient. Une image relative ou `data:` est écartée ; une adresse
  sans schéma (`//hôte/…`) devient `https://`.
- **Valeurs génériques retirées** : la page de contre-vérification (nom tiré
  au hasard) sert de témoin ; un titre, une description ou une image identique
  sur les deux pages est celle du site, pas du compte. Sont aussi retirés un
  nom qui n'est que le nom du site ou son hôte, et un nom égal au pseudo
  cherché (tel que saisi, ou tel que le site l'écrit après avoir retiré les
  caractères qu'il refuse). Sans page témoin (contre-vérification sautée), seules ces deux
  dernières règles s'appliquent.
- **Photos** : le module ne télécharge **aucune** image ; il rend seulement
  l'adresse lue dans la page. C'est l'**application** qui télécharge ensuite
  les photos, à l'adresse donnée par chaque page de profil (n'importe quel
  serveur, souvent hors du site et hors de la liste `scope.domains` du
  module), **depuis votre adresse IP**, sauf en mode « 100 % local » ou si le
  réglage « Télécharger les photos de profil trouvées » (Paramètres, Réseau)
  est décoché. Les images génériques d'un site (avatar par défaut, « invité »)
  ne sont pas téléchargées. Les photos sont rangées dans le fichier du tableau
  et partagées avec les collaborateurs de la session. La photo d'une fiche se
  retire par le menu de l'image (« Retirer l'image ») ; celles des lignes
  d'une liste n'ont pas de commande de retrait et partent avec la fiche de
  résultats. Dans tous les cas, les octets déjà téléchargés **restent** dans le
  fichier du tableau (aucun nettoyage), chez vous comme chez les
  collaborateurs, même après une annulation ; un export `.trace` ne contient
  que les photos encore utilisées.

## 5. Limites de temps et de débit

| Paramètre | Valeur |
|---|---|
| Sites par recherche | 300 au plus (la liste validée en compte 151) |
| Requêtes par hôte | 3 au plus (robots.txt, page, contre-vérification) |
| Simultanées | 12 |
| Délai par requête | 6 s ; corps lu : 512 Kio au plus ; redirections non suivies |
| Plus aucun nouveau site | 48 s |
| Plus aucune contre-vérification | 50 s |
| Arrêt du module | 54 s (les sites restants sont comptés « non atteints ») |

Pseudo accepté : `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, sans `..`. Sinon : aucune
requête, résultat vide.

Ces limites viennent de simulations hors ligne. Mesuré deux fois sur le réseau
réel le 2026-11-22, par la ligne de commande, sur la liste de 158 sites d'alors
(151 aujourd'hui) : 8 s et 18 s, rien de coupé. Une seule connexion, deux
recherches : ce n'est pas une garantie.

## 6. Données et licence

| Fichier | Rôle | Licence |
|---|---|---|
| `module.py` | code ; ne contient aucun nom de site ni chaîne de détection | MIT |
| `data/wmn-data.json` | jeu de données WhatsMyName, **non modifié** | CC BY-SA 4.0 |
| `data/overrides.json` | sélection COSINT : `disabled`, `verified`, `priority` | CC BY-SA 4.0 |
| `data/dataset.lock.json` | source, commit, SHA-256, taille, date | MIT |
| `data/NOTICE.md`, `data/LICENSE-CC-BY-SA-4.0.txt` | attribution et texte de la licence | — |
| `SITES.md` | liste générée des sites contactables | CC BY-SA 4.0 |

Le dépôt WhatsMyName est archivé : la liste ne sera plus corrigée en amont et
vieillira. COSINT tient sa propre liste d'entrées désactivées et la re-teste
avant chaque version.

Les entrées dont l'adresse porte une clé ou un identifiant d'application
(`api_key=`, `client_id=`, `app=`…) sont écartées par une règle de structure : le
module est sans clé et ne se sert jamais de l'accès d'un tiers.

Raisons possibles dans `disabled` : `native_module` (hôte déjà servi par un
module COSINT), `wayback`, `third_party` (site miroir ou site tiers de suivi),
`not_a_profile` (l'adresse ne désigne pas un compte : recherche, collection,
jeton, communauté), `signup_endpoint`, `sensitive`, `embedded_key` (entrée
aussi écartée par la règle de structure) ; puis, écrites par la validation en ligne :
`robots`, `robots_unclear`, `blocked`, `known_not_found`, `always_found`,
`random_unclear`, `error`, `not_tested`.

## 7. Maintenance (scripts du dépôt, non livrés)

    python scripts/username-sites/build_scope.py              régénère scope.domains et SITES.md
    python scripts/username-sites/build_scope.py --check      vérifie (code 0 si tout concorde)
    python scripts/username-sites/validate_live.py --dry-run  compte hôtes et requêtes, n'envoie rien

`validate_live.py` (sans `--dry-run`) envoie des requêtes à tous les sites
candidats depuis la connexion du mainteneur : à ne lancer qu'avec l'accord du
propriétaire du projet, une seule fois par jeu de données. Voir son en-tête.
Il écrit son rapport avant la première requête et note chaque requête dans un
journal à côté du rapport (`<rapport>.journal`) : ne supprimez ni l'un ni
l'autre, ce sont eux qui garantissent « 4 requêtes au plus par hôte » après
une interruption.

**Tant que `data/overrides.json` porte `"provisional": true`, la liste n'est
pas validée et le module ne doit pas être publié.**

## 8. Tests

    python -m pytest modules/username_sites -q
    python -m cli.cosint module lint modules/username_sites --format json
    python -m cli.cosint module probe modules/username_sites

Les tests utilisent des sites **inventés** (`*.example.org`) et un transport
factice : aucune requête réseau, aucune page copiée d'un vrai site. Les pages
d'aperçu de `tests/fixtures/` sont inventées elles aussi (noms fictifs, hôtes
`*.example.org`).
