# Market — add-ons et modules au même endroit (COSINT 2.0)

Le **Market** est la fenêtre de COSINT où l'on gère tout ce qui touche aux
[add-ons](ADDONS.fr.md) et aux [modules](MODULES.fr.md) : c'est le **seul endroit** pour
cela. Son onglet **Catalogue** les réunit dans une seule liste : on y cherche un outil, on
lit ce qu'il fait et ce qu'il contacte, puis on l'installe, on le met à jour ou on le
retire. Deux autres onglets servent à **créer un module** et à **préparer l'environnement
Python**. Le Market ajoute **13 modules facultatifs** aux 15 modules livrés, range le tout
**par pack** (Pseudos et comptes, Adresses e-mail, Numéros de téléphone…), et permet
d'**importer un module depuis un dossier**.

Les recherches, elles, ne se lancent pas depuis le Market : elles partent toujours du
**clic droit sur une entité** du tableau.

Ce guide couvre :

1. [Ce que le Market est, et ce qu'il n'est pas](#1-ce-que-le-market-est-et-ce-quil-nest-pas)
2. [Ouvrir le Market](#2-ouvrir-le-market)
3. [Chercher et filtrer](#3-chercher-et-filtrer)
4. [Les états d'une carte](#4-les-états-dune-carte)
5. [Installer, mettre à jour, réparer, désinstaller](#5-installer-mettre-à-jour-réparer-désinstaller)
6. [Les 13 modules du Market](#6-les-13-modules-du-market)
7. [Importer un module depuis un dossier](#7-importer-un-module-depuis-un-dossier)
8. [Python, mode « 100 % local », rôle visiteur](#8-python-mode--100--local--rôle-visiteur)
9. [Sécurité : ce qu'il faut savoir](#9-sécurité--ce-quil-faut-savoir)
10. [Où sont les fichiers](#10-où-sont-les-fichiers)
11. [Dépannage](#11-dépannage)

---

## 1. Ce que le Market est, et ce qu'il n'est pas

- **Tout le catalogue est déjà dans l'application.** Les modules du Market sont livrés
  avec COSINT, dans son dossier d'installation, mais le moteur ne les charge pas tant que
  vous ne les avez pas installés. « Installer » un module le **copie** dans votre dossier
  de modules : rien n'est téléchargé.
- **Ce n'est pas une boutique en ligne.** Il n'y a ni compte, ni paiement, ni serveur :
  le Market ne contacte aucun site pour afficher sa liste ou pour installer un module.
  Une nouvelle version d'un module arrive avec une nouvelle version de COSINT.
- **Les add-ons gardent leur fonctionnement.** Leurs cartes apparaissent dans le Market,
  mais l'installation reste celle décrite dans [ADDONS.fr.md](ADDONS.fr.md) : c'est votre
  poste qui télécharge l'outil, après une fenêtre de consentement.
- **Tout se gère au même endroit.** Le Market réunit
  la liste des modules et des add-ons (onglet **Catalogue**), la création d'un module
  (onglet **Créer un module**) et la préparation de Python (onglet **Environnement**).
- **On n'y lance pas de recherche.** Une recherche se lance uniquement par clic droit
  sur une entité du tableau.

## 2. Ouvrir le Market

Trois entrées mènent à la même fenêtre :

- le bouton **Market** de la barre d'outils d'un tableau ;
- le menu **Outils › Market…** ;
- le bouton **Market** de l'écran d'accueil (en bas de la barre latérale, entre
  « Outils de recherche » et « Paramètres »), sans ouvrir de tableau.

Une action « Ouvrir le Market » existe dans **Paramètres › Raccourcis** : elle n'a pas de
touche par défaut, et le raccourci que vous lui donnez ne fonctionne que lorsqu'un tableau
est ouvert.

À la première ouverture après le démarrage, la lecture des modules demande quelques
secondes (premier lancement de Python) : le Market affiche alors « Chargement des
modules… » et « … » à la place des compteurs « Tout » et « Modules ». Les add-ons, lus sans
Python, gardent leur nombre.

Le bouton **Par pack…**, dans la barre du Catalogue, ouvre l'assistant « Choisir mes outils
de recherche » et referme le Market. L'assistant se rouvre aussi par le bouton **Outils de
recherche** de l'écran d'accueil et par **Paramètres › À propos**. Il s'ouvre de lui-même
une seule fois, juste après la création d'un profil (**Plus tard** le referme). Il compte
cinq écrans (bienvenue, packs, Python, outils externes, récapitulatif), trois seulement en
mode « 100 % local » (bienvenue, packs, récapitulatif). Son écran Python montre le même
panneau que l'onglet **Environnement**. Aucune recherche ne part pendant l'assistant, et
une copie de module reste possible en mode « 100 % local » : elle ne touche pas au réseau.
Décocher un pack décoche aussi ses modules « À cocher vous-même ». **Choix par défaut**
revient aux packs conseillés : sur un poste déjà réglé, il désactive les modules des packs
*Adresses IP*, *Entreprises et organisations* et *Lieux, images et cryptomonnaies* et les
modules « À cocher vous-même » actifs. Rien n'est
jamais désinstallé, et le résumé des changements s'affiche avant **Suivant**. Les packs sont
décrits à la [section 3](#3-chercher-et-filtrer).

COSINT ouvre aussi le Market de lui-même, au bon endroit, quand vous en avez besoin :

- clic droit › **Configurer les modules…**, ou un module lancé alors que Python n'est
  pas prêt : le Market s'ouvre sur l'onglet **Environnement** ;
- clic droit sur un add-on qui n'est pas installé, pas à jour, ou dont l'avis reste à
  accepter : le Market s'ouvre sur la **fiche de cet add-on**.

### Les trois onglets

| Onglet | Ce qu'on y fait |
| --- | --- |
| **Catalogue** | Parcourir, installer, mettre à jour, réparer et retirer les add-ons et les modules ; activer ou désactiver un module ; vérifier un module personnel ; importer un module. C'est l'onglet affiché à l'ouverture, décrit dans les sections 3 à 7 |
| **Créer un module** | Générer un module à partir d'un gabarit d'URL ([MODULES.fr.md §5](MODULES.fr.md#5-créer-un-module-depuis-lapplication)). Le formulaire en cours de saisie est conservé si vous changez d'onglet ou fermez le Market |
| **Environnement** | Préparer l'environnement Python, choisir l'interpréteur, revérifier, lire le journal de préparation, ouvrir le dossier des modules ([MODULES.fr.md §1](MODULES.fr.md#1-prérequis-et-préparation)) |

**Échap** ferme la fiche ouverte, puis le Market.

## 3. Chercher et filtrer

- **Recherche** : le champ en haut cherche dans le nom, la description, l'identifiant
  (*slug*) et les domaines contactés. Le nom d'un module se cherche dans les trois langues
  de l'interface (français, anglais, polonais) et sous ses anciens noms : un nom anglais
  tapé dans une interface en français retrouve le module. Taper `dns.google` montre donc
  tout ce qui interroge ce service.
- **Segments** : **Tout**, **Add-ons**, **Modules**.
- **Filtres** : par **type de donnée** (nom d'utilisateur, e-mail, domaine…) et par
  **état** (disponible, installé, mise à jour disponible, inclus, personnel…).
  **Effacer les filtres** remet tout à zéro.
- **Tri** : pertinence, nom ou état.
- **Packs** : le Catalogue range les fiches en 8 packs, dans cet ordre : *Pseudos et
  comptes*, *Adresses e-mail*, *Numéros de téléphone*, *Domaines et sites web*, *Adresses
  IP*, *Entreprises et organisations*, *Personnes (recherche sensible)* et *Lieux, images et
  cryptomonnaies*, puis « Autres modules » (vos modules personnels). Chaque pack réunit ses
  modules, livrés ou du Market, et ses outils externes. Une fiche n'apparaît qu'une fois,
  dans son pack d'origine, et la ligne **Packs** de ses détails les cite tous (`dns_records`,
  rangé dans *Domaines et sites web*, sert aussi le pack *Adresses e-mail*). Les mêmes
  packs servent au clic droit et à l'assistant. Dans l'assistant, *Pseudos et comptes*,
  *Adresses e-mail*, *Numéros de téléphone* et *Domaines et sites web* sont cochés
  d'office ; *Adresses IP*, *Entreprises et organisations* et *Lieux, images et
  cryptomonnaies* ne le sont pas, et *Personnes (recherche sensible)* ne l'est jamais. Avec
  ces choix par défaut, aucun module du Market n'est installé et aucun outil externe n'est
  coché.
- **Actualiser** relit la liste des modules et des add-ons (à faire après avoir modifié
  un module à la main). **Ouvrir le dossier des modules** ouvre votre dossier de modules
  personnels dans l'explorateur de fichiers.
- **Barre étroite** : sous 900 px de large (zoom ou petite fenêtre), la recherche prend
  toute une ligne et les autres commandes passent ensemble sur la ligne suivante ;
  au-delà, la barre tient sur une seule ligne.

Si l'environnement Python n'est pas prêt, un bandeau le signale en haut du Catalogue ;
son bouton **Configurer l'environnement** mène à l'onglet **Environnement**.

Cliquer sur une carte ouvre ses **détails** : description, version, auteur, licence,
**domaines contactés**, types d'entité concernés (*S'applique à*) et **notice légale**
(la source, ses conditions d'utilisation, les données personnelles qui peuvent revenir).
Lisez cette notice avant d'installer. Deux lignes peuvent s'y ajouter : « + N autres —
liste complète dans le dossier du module » quand le module contacte plus d'hôtes que la
fiche n'en liste (le module inclus `username_sites` : 151 sites), et la ligne permanente
« Part de votre adresse IP… » ([section 9](#9-sécurité--ce-quil-faut-savoir)).

La notice est montrée pour les add-ons, les modules du Market et les 15 modules
**inclus** ; un module personnel n'en a pas. Celle d'un module inclus existe en français et
en anglais : en polonais, elle s'affiche en anglais, avec la mention « (texte en
anglais) ». Quand un module inclus livre des données d'un tiers, sa fiche affiche **Licence
du code** et **Licence des données**, puis, sous **Source des données**, l'attribution à
reproduire : `username_sites` (code MIT, liste de sites CC BY-SA 4.0, source WhatsMyName),
`phone_parse` (Licence Ouverte, fichiers de l'ARCEP), `rdap_domain` (MPL-2.0, Public
Suffix List) et `disposable_email` (CC0). Sinon, la ligne **Licence** est celle du code.
Un module inclus qui ne contacte aucun site (`phone_parse`, `disposable_email`) montre la
ligne « Hors ligne : aucune requête ne quitte votre poste, votre adresse IP n'est vue par
personne. » à la place des domaines contactés. Les licences des logiciels tiers sont
aussi dans [`THIRD_PARTY.md`](../THIRD_PARTY.md).

## 4. Les états d'une carte

Pour un **module** :

| État affiché | Ce que cela veut dire | Action principale |
| --- | --- | --- |
| **Inclus** | L'un des 15 modules livrés avec COSINT. Toujours présent, non supprimable | Interrupteur **Activé** |
| **Disponible** | Module du Market, pas encore installé sur ce poste | **Installer…** |
| **Installé** | Module du Market copié dans votre dossier de modules, identique au catalogue | **Désinstaller** |
| **Mise à jour disponible** | Le catalogue de votre version de COSINT contient une version plus récente que celle installée | **Mettre à jour** |
| **Modifié localement** | Les fichiers installés ne sont plus ceux du catalogue (fichier changé, ajouté ou supprimé) | **Réparer** |
| **Personnel** | Module que vous avez créé dans l'application ou importé depuis un dossier | **Supprimer le module** |

La fiche de tout module présent sur le poste (inclus, installé ou personnel) porte aussi
l'interrupteur **Activé** : un module désactivé reste installé mais n'est plus proposé
au clic droit.

La fiche d'un module **personnel** (créé ou importé) propose en plus :

- **Vérifier** : relance le contrôle automatique (*lint*) et affiche le résultat ; s'il y
  a des problèmes, la liste **Problèmes détectés** donne pour chacun son code, son
  message, le fichier et la ligne ;
- **Ouvrir le dossier** : ouvre le dossier du module, pour modifier `module.py`.

Un module que le moteur **refuse** porte le badge **Refusé** : son interrupteur est
grisé, et **Vérifier** dit pourquoi. Deux dossiers qui déclarent le même identifiant
portent le badge **Identifiant en double** : renommez ou supprimez l'un des deux.

Deux autres badges concernent les modules du catalogue :

- **À cocher vous-même** : 7 modules du Market (`npm_maintainer`, `openpgp_key_lookup`,
  `phone_complaints_us`, `domain_footprint`, `ip_network_report`, `company_registries`,
  `person_name_search`), tant qu'ils ne sont pas installés. Ce statut tient aux conditions
  d'utilisation de leur source, qui n'ont pas toutes été relues, ou à une recherche
  sensible. Un pack ne les installe jamais d'office : **Installer le pack** ne les prend
  pas, et l'assistant ne les installe que si vous cochez leur propre case en plus de celle
  de leur pack. Chacun garde son bouton **Installer…**.
- **Jamais essayé en réel** : ce badge, qui prévient qu'un module n'a été testé que sur des
  réponses enregistrées, existe pour un futur module, inclus ou du Market, qui n'aurait pas
  été essayé en réel. Depuis les essais réels du 2026-12-10, aucun module ne le porte.

Deux autres cas particuliers d'un module **personnel** :

- *« Un module personnel utilise l'identifiant d'un module du Market »* : le module du
  Market du même nom n'est plus proposé. Supprimez le module personnel pour pouvoir
  installer la version du Market.
- *« Ce module n'est pas dans un dossier à son nom »* : le module a été rangé à la main
  dans un sous-dossier ou dans un dossier portant un autre nom. Le Market ne le supprime
  pas, pour ne pas effacer un dossier qui contient autre chose : retirez-le vous-même
  depuis le dossier des modules (bouton **Ouvrir le dossier des modules** du Catalogue).

Pour un **add-on**, les états et les boutons sont ceux de
[ADDONS.fr.md §3](ADDONS.fr.md#états-dune-carte). Sa fiche porte toutes ses actions :
installer (avec le journal en direct), mettre à jour, réparer, désinstaller et, pour
ExifTool, **Analyser un fichier…** (un tableau doit être ouvert en édition).

## 5. Installer, mettre à jour, réparer, désinstaller

### Installer

**Installer…** copie le module depuis le catalogue livré vers
`cosint-modules/<slug>/`, dans le dossier de données de COSINT. Chaque fichier est
comparé à son empreinte SHA-256 inscrite dans le catalogue ; à la moindre différence,
rien n'est installé (« Fichiers altérés pendant l'opération »).

L'installation ne demande **ni Python, ni réseau, ni confirmation** : ce sont des
fichiers que COSINT a déjà apportés sur votre poste. Le module passe à l'état
**Installé** et, une fois l'environnement Python prêt, apparaît dans le clic droit des
entités concernées.

### Installer un pack

Le titre d'un pack porte le bouton **Installer le pack (n)** quand ce pack a des modules
du Market encore disponibles : aujourd'hui *Adresses IP*, *Entreprises et organisations* et
*Lieux, images et cryptomonnaies*, deux modules chacun. Le bouton installe ces modules
**un par un**, comme **Installer…** le ferait. Il ne prend jamais un module « À cocher
vous-même » ni un outil externe : ceux-là s'installent depuis leur fiche.

- Pendant l'installation, la ligne « Installation 1 sur 2 : … » donne l'avancement, et les
  autres opérations du Market sont bloquées.
- Un module qui ne s'installe pas (par exemple un module personnel du même identifiant)
  n'arrête pas les suivants. Un refus qui toucherait tous les suivants (une opération en
  cours, un dossier verrouillé…) arrête le pack.
- Fermer le Market n'arrête pas l'installation, comme pour une installation seule ; un
  message donne le bilan à la fin et dit si l'installation a été interrompue. Seule la
  perte du droit d'éditer l'arrête, après le module en cours. Il n'y a pas de bouton
  **Arrêter**, et la ligne d'avancement n'est plus affichée si vous rouvrez le Market en
  cours de route.
- Un module que vous avez désactivé n'est pas réactivé.

### Mettre à jour

**Mettre à jour** remplace le dossier installé par la version du catalogue. L'ancienne
version reste en place jusqu'à ce que la nouvelle soit copiée et vérifiée ; si le
remplacement échoue, l'ancienne est remise.

### Réparer

Un module **modifié localement** fonctionne peut-être encore, mais ce n'est plus celui
du catalogue. **Réparer** demande confirmation (vos modifications seront perdues), puis
réinstalle la version du catalogue. Si vous voulez garder vos changements, copiez
d'abord le dossier ailleurs, changez son identifiant et importez-le comme module
personnel ([section 7](#7-importer-un-module-depuis-un-dossier)).

### Désinstaller, supprimer

**Désinstaller** (module du Market) et **Supprimer le module** (module personnel)
demandent confirmation dans une fenêtre du système, puis effacent le dossier du module.
Un module du Market désinstallé reste **disponible** dans le Market. Un module personnel
supprimé est **perdu** : gardez-en une copie si vous y tenez.

Les 15 modules **inclus** ne se suppriment pas : désactivez-les avec leur interrupteur.

### Une opération à la fois

- Pendant une opération, la carte affiche « Opération en cours… » et les autres actions
  de module sont grisées.
- Mise à jour, réparation, désinstallation, suppression et import sont **refusés
  pendant qu'une recherche tourne** (module ou add-on) : « Une recherche ou une autre
  opération est en cours : réessayez ensuite. » Attendez la fin de la recherche, ou
  annulez-la.
- À l'inverse, une recherche lancée pendant une opération du Market est refusée, pour ne
  pas lancer un module dont le dossier est en train d'être remplacé.

## 6. Les 13 modules du Market

Tous sont de palier `local`, sous licence MIT pour leur code, **sans clé d'API ni
compte**, et n'interrogent que des sources publiques et documentées. Aucun n'utilise un
formulaire d'inscription, de connexion ou de mot de passe oublié. Chacun a son `README.md`
et son `LEGAL.md` dans `cosint/market/<slug>/`.

| Module | Sur quelles entités (clic droit) | Source contactée | Ce qu'il trouve |
| --- | --- | --- | --- |
| `npm_maintainer` — npm, mainteneur de paquets | Nom d'utilisateur, Alias / pseudo, ID utilisateur | Registre npm (`registry.npmjs.org`) | Paquets publiés par cet identifiant, adresse e-mail publique du mainteneur, dépôts GitHub associés |
| `openpgp_key_lookup` — clé OpenPGP | Adresse email | `keys.openpgp.org` | Clé OpenPGP publiée et confirmée pour cette adresse : empreinte, nom déclaré, date, lien vers la clé |
| `rdap_ip` — titulaire d'une adresse IP | IP, Nom de domaine | RDAP : `rdap.org`, les cinq registres Internet régionaux (ARIN, RIPE NCC, APNIC, LACNIC, AFRINIC) et le registre brésilien Registro.br ; `dns.google` pour un nom de domaine | Réseau, organisation titulaire, pays, dates, boîte « abuse » du bloc d'adresses |
| `ipwhois_geo` — géolocalisation d'une IP | IP, Nom de domaine | `ipwho.is` ; `dns.google` pour un nom de domaine | Pays, ville et coordonnées approximatives, fuseau horaire, opérateur du réseau (nom, numéro d'AS) |
| `fr_company_registry` — Annuaire des entreprises (France) | Entreprise, Institution, Identifiant unique | API publique de l'État `recherche-entreprises.api.gouv.fr` (données INSEE Sirene et Registre national des entreprises) | Entreprise retrouvée par nom, SIREN, SIRET ou numéro de TVA français : siège, activité, dirigeants |
| `gleif_lei` — identifiant d'entité juridique | Entreprise, Institution, Identifiant unique | Index mondial des LEI de la GLEIF (`api.gleif.org`) | LEI, nom légal, adresse légale, numéro de registre national, statuts |
| `fr_address_geocode` — adresse (Base Adresse Nationale) | Adresse, Ville, Lieu | Géoplateforme de l'IGN (`data.geopf.fr`) | Adresse française normalisée, code postal, commune, code INSEE, coordonnées |
| `btc_address` — adresse Bitcoin | Portefeuille | Explorateur de blocs `mempool.space` | Solde, total reçu, total dépensé, nombre de transactions — ajoutés en lignes de détail sur la carte du portefeuille, sans créer d'entité |
| `ip_network_report` — rapport réseau d'une adresse IP | IP, Nom de domaine | Google Public DNS (`dns.google`, zone publique de Team Cymru) ; RIPEstat (`stat.ripe.net`) en secours seulement ; liste des relais de sortie du projet Tor ; plages officielles de Google, Cloudflare, Fastly, Oracle Cloud et GitHub **livrées avec le module** | Quel réseau annonce l'adresse (préfixe, numéro et nom de l'AS), à quel service d'un grand hébergeur elle appartient, relais de sortie Tor ou non — en lignes de détail sur la carte de départ, sans créer d'entité |
| `domain_footprint` — empreinte d'un domaine | Nom de domaine, Site web, URL | Cert Spotter (`api.certspotter.com`), Microsoft (`login.microsoftonline.com`), `hstspreload.org`, Wayback Machine (`web.archive.org`) | Sous-domaines lus dans les certificats publiés (40 au plus), identifiant du locataire Microsoft 365, présence dans la liste HSTS des navigateurs, dernière copie archivée de `security.txt` et de `robots.txt` avec sa date |
| `company_registries` — registres d'entreprises (Norvège, Finlande, Tchéquie, Pologne) | Entreprise, Institution, Identifiant unique | Registres publics : `data.brreg.no`, `avoindata.prh.fi`, `ares.gov.cz`, `api-krs.ms.gov.pl`, `wl-api.mf.gov.pl` | Entreprise retrouvée par son numéro national **avec le préfixe du pays** : nom officiel, numéro, adresse, statut, activité, site. Par nom (Norvège et Finlande seulement) : des candidats |
| `phone_complaints_us` — signalements de consommateurs (FCC, numéros +1) | Numéro de téléphone | Données ouvertes de la FCC (`opendata.fcc.gov`) | Pour un numéro écrit avec l'indicatif `+1` : nombre de signalements de consommateurs américains d'appels **affichant** ce numéro, période, motifs — trois lignes de détail sur la carte du numéro |
| `person_name_search` — recherche par nom (candidats) | Personne | Huit sources publiques : recherche d'entreprises de l'État français, OpenAlex, theses.fr, IdRef, Library of Congress, GND (lobid), data.bnf.fr, Bluesky | Des **candidats** portant ce nom (dirigeant de société, auteur, thèse, notice d'autorité, profil public), dans une fiche de résultats à part. Jamais une identification |

À savoir :

- **Nouveaux types d'entité servis.** Les modules livrés ne s'appliquent pas aux entités
  *IP*, *Entreprise*, *Institution*, *Adresse*, *Ville*, *Lieu*, *Portefeuille* et
  *Identifiant unique*, ni à l'entité *Personne*. Neuf modules du Market le font. Ils ne
  sont proposés **que** sur les types listés dans la colonne ci-dessus : `rdap_ip`,
  `ipwhois_geo` et `ip_network_report`, par exemple, ne s'affichent pas sur une entité
  *Site web* ou *URL*.
- **Ce que les cinq derniers modules du tableau ajoutent, sans répéter les autres.**
  `ip_network_report` complète `rdap_ip` (à qui le bloc est attribué) et `ipwhois_geo`
  (où se trouve l'adresse) : il dit qui **route** l'adresse et quel service l'héberge ; le
  service vient de plages livrées avec le module et vaut **à la date du relevé affichée**
  dans chaque résultat. `domain_footprint` ne redonne ni les enregistrements DNS, ni le
  bureau d'enregistrement, ni l'historique d'archivage : seulement ce que `dns_records`,
  `rdap_domain` et `wayback_snapshots` ne rendent pas. `company_registries` ajoute quatre
  pays à `fr_company_registry` et `gleif_lei`, qu'il n'interroge pas.
- **`domain_footprint` ne contacte jamais les serveurs du domaine cherché.** Un sous-domaine
  lu dans un certificat a existé ; il peut ne plus répondre. Les fichiers archivés sont des
  **copies datées**, pas le fichier actuel. Cert Spotter limite l'usage sans compte à
  **10 recherches par heure et par adresse IP**, pour un usage personnel ou d'évaluation :
  au-delà, cette source est ignorée et la ligne de synthèse le dit.
- **`ip_network_report`** n'envoie jamais une adresse privée ou réservée, ni un nom
  interne (`.lan`, `.local`…) ; la liste Tor est téléchargée puis comparée sur votre poste
  (le projet Tor ne reçoit pas l'adresse cherchée) ; ses requêtes DNS sont faites sans
  transmettre votre sous-réseau aux serveurs faisant autorité.
- **`company_registries`** : un numéro n'est envoyé **qu'au registre de son pays**, et
  seulement s'il porte le préfixe de ce pays (`NO`, `FI`, `CZ` ou `IČO`, `KRS`, `PL` ou
  `NIP` ; pour la Norvège, `MVA` après le numéro convient aussi) ; un numéro sans préfixe
  n'est envoyé nulle part. Le préfixe écrit désigne le pays interrogé : un numéro venu
  d'ailleurs, précédé de ce préfixe, y part si la clé de contrôle passe (`KRS` n'a pas de
  clé : 1 à 10 chiffres précédés de `KRS` partent toujours). Un nom part vers la Norvège et
  la Finlande et ne donne que des candidats.
  Jamais lus :
  dirigeants, dates de naissance, numéro PESEL, comptes bancaires de la liste TVA
  polonaise. Pour un entrepreneur individuel, le nom commercial seul (souvent le nom de la
  personne), jamais l'adresse. La liste TVA polonaise est limitée à 100 recherches par
  jour.
- **`phone_complaints_us`** n'accepte qu'un numéro écrit avec son indicatif (`+1` ou `001`) :
  un numéro à dix chiffres sans indicatif est refusé, pour ne pas envoyer le numéro d'un
  autre pays à un service américain. Une seule requête par recherche, aucune redirection
  suivie. La FCC ne vérifie pas les faits allégués ; un signalement dit que des appelants
  ont **affiché** ce numéro, pas que son titulaire a appelé (les numéros affichés sont
  souvent usurpés). Aucun résultat ne veut **pas** dire « numéro sain ». La confiance ne
  dépasse jamais 50 %. Depuis la version 1.0.1, un quota atteint (429) s'affiche « bloqué
  par le site (trop de requêtes, réessayez plus tard) » et non comme une absence de
  plainte ; une copie installée plus ancienne se met à jour depuis le Market.
- **`person_name_search` : des pistes, pas des preuves.** Un nom n'identifie personne.
  Chaque ligne est un homonyme tant que vous ne l'avez pas vérifiée par un autre élément ;
  le résultat dit qu'une fiche à ce nom existe à la source, jamais que c'est la
  personne de votre fiche. Rien n'est écrit sur la fiche de la personne : la ligne de
  synthèse datée s'affiche en tête de la fenêtre de résultats, et seule une recherche sans
  aucun candidat l'écrit sur la fiche. Au-delà de 25 homonymes dans une source, vous obtenez le nombre, pas
  une liste. Jamais lus : adresses, dates de naissance, famille, opinions, santé, justice,
  sanctions ; les entrepreneurs individuels sont écartés. Les comptes Bluesky qui ont
  demandé à ne pas être trouvés sont écartés, et les fiches que theses.fr et IdRef
  désignent dans leur `robots.txt` aussi. Le nom est envoyé à huit services (10 requêtes
  au plus). mastodon.social, source de la version 1.0.0, a été retiré en 1.1.0 : il n'avait
  donné aucun candidat lors des deux recherches réelles du 2026-11-22 (un seul essai). Une
  copie 1.0.0 déjà installée l'interroge encore tant qu'elle n'est pas mise à jour
  (**Mettre à jour**, dans le Market). **Vous le lancez vous-même**, une recherche à la
  fois : il n'est jamais dans « Tous les modules compatibles » ni dans « Lancer le groupe »,
  et une confirmation est demandée au-delà de 5 fiches. Attribuer à quelqu'un l'activité
  d'un homonyme peut lui nuire.
- **Lancement par clic droit.** Comme tous les modules, ceux du Market se lancent
  depuis le clic droit d'une entité du tableau (**Modules ▸**), et de nulle part ailleurs.
- **La valeur cherchée est le titre de l'entité**, et elle est **envoyée à la source**
  de la colonne 3 : ce service voit votre adresse IP et ce que vous cherchez.
- **Un identifiant ne part pas comme un nom** (`fr_company_registry`, `gleif_lei`,
  `company_registries`). Six chiffres groupés, une plaque ou un passeport français (même
  coupés par des espaces), ainsi que ce qui a la forme d'un compte ou d'un nom d'hôte, ne
  déclenchent aucune recherche par nom. Ce que cela coûte : ne se cherchent pas par nom un
  nom avec six chiffres groupés (`Studio 54 2026 SARL`), un nom qui ressemble à une plaque
  ou à un passeport (`LE 104 DE PARIS`, `TV 123 AS`, `Exemple 75 BD 75011`) ni un nom d'un
  seul mot avec un point (`E.Leclerc` : écrire `E. Leclerc`) ; cherchez par numéro ou par
  LEI. La garde reste une heuristique : des valeurs passent encore (cinq chiffres groupés au
  plus, plaque étrangère ou ancienne…), voir les « Limites » du `README.md` de chaque
  module. Et `fr_company_registry` traite comme SIREN ou SIRET toute suite de 9 ou
  14 chiffres dont la clé est juste, quelle que soit son origine.
- **Une recherche par nom donne des candidats, pas une identification.**
  `fr_company_registry`, `gleif_lei` et `company_registries` renvoient les entreprises
  dont le nom ressemble à celui saisi : chaque candidat est **une ligne de texte** sur la
  carte de départ (nom, numéro ou LEI, commune), aucune carte n'est créée et rien n'est
  écrit comme s'il appartenait à l'entité cherchée. Exception : quand `gleif_lei` ne trouve
  qu'un résultat et que son nom légal est exactement le nom saisi (casse ignorée), il le
  tient pour identifié et ajoute aussi l'entreprise, son adresse et son pays. Pour la fiche complète, relancez le
  module sur une entité *Identifiant unique* portant le numéro **tel qu'il est affiché** :
  `SIREN 000000018` (ou les neuf chiffres seuls ; `N° SIREN …` n'est pas lu), `LEI …` (un
  LEI écrit avec des espaces demande le mot `LEI` devant : `LEI 5299 00CO SINT TEST 0274`),
  et pour `company_registries` le numéro avec son préfixe (`NO 900000014`). Le REGON
  polonais est affiché mais ne se relance pas.
- **Peu de cartes par recherche.** Les modules du Market rangent l'essentiel en lignes
  de détail sur la carte de départ (ou sur la carte du compte trouvé) et ne créent une
  carte que pour ce qui mérite d'être relancé : `fr_address_geocode` et `btc_address`
  n'en créent aucune ; `openpgp_key_lookup` ne crée que les noms déclarés dans la clé ;
  `npm_maintainer` liste les dépôts sur une seule ligne ; `ipwhois_geo`
  donne le pays sous son code ISO (la même carte que `rdap_ip`) et la ville
  approximative en ligne de détail.
- **Données personnelles.** `fr_company_registry` peut renvoyer le nom et la fonction de
  dirigeants ; il ne lit jamais les dates de naissance, ignore les fiches à diffusion
  restreinte et ne renvoie jamais l'adresse d'un entrepreneur individuel (souvent son
  domicile). `rdap_ip` ne renvoie ni nom, ni e-mail, ni téléphone, ni adresse d'une
  personne physique. `ipwhois_geo` donne une position **indicative** : elle ne désigne
  ni une personne ni un domicile. Une adresse Bitcoin peut être rattachée à une
  personne : son solde devient alors une donnée personnelle.
- **Adresses privées.** `rdap_ip`, `ipwhois_geo` et `ip_network_report` n'envoient jamais
  une adresse IP privée ou réservée.
- **Conditions d'utilisation des sources.** Chaque `LEGAL.md` donne le lien vers les
  conditions de la source et dit **franchement** si la page a été relue au moment
  d'écrire le module. Pour cinq des huit premiers modules, elle ne l'a pas été (mention
  « conditions non relues ») : `btc_address`, `fr_company_registry`, `npm_maintainer`,
  `openpgp_key_lookup` et `rdap_ip` ; pour `ipwhois_geo`, seule une copie enregistrée de
  la page a été relue. La notice affichée dans le Market le rappelle pour ces six
  modules ; le détail est dans le `LEGAL.md`. Pour les cinq derniers : `ip_network_report`
  (conditions des sources non toutes relues, et celles des pages de plages d'adresses non
  lues), `domain_footprint` (Internet Archive et hstspreload.org non relues),
  `company_registries` (conditions tchèques et polonaises du KRS non relues) le disent dans
  leur notice ; pour `phone_complaints_us` et `person_name_search`, les pages citées dans
  le `LEGAL.md` ont été lues le 2026-11-22, avec la liste de ce qui reste à lire. Si vous
  utilisez un module dans un cadre professionnel, lisez vous-même les conditions de sa
  source.
- **Données livrées avec un module.** `ip_network_report` embarque des copies reformatées
  des plages d'adresses publiées par cinq fournisseurs (dossier `data/ranges/`, relevé du
  2026-11-17). Elles vieillissent : chaque résultat affiche la date du relevé. Voir
  [`THIRD_PARTY.md`](../THIRD_PARTY.md).
- **Ce qui a été essayé sur le réseau réel.** Les cinq derniers modules du tableau ont été
  écrits et testés avec des réponses simulées. Le 2026-11-22, deux ont en plus été essayés
  une fois à travers le moteur : `phone_complaints_us` (une requête, un résultat obtenu sur
  un numéro de la tranche réservée à la fiction) et `person_name_search` (deux recherches
  d'environ 11 secondes : huit sources sur les neuf d'alors ont répondu ; **IdRef n'a
  répondu à aucune des deux**, à cause d'un défaut du moteur corrigé depuis mais non
  réessayé sur le réseau réel, et **mastodon.social n'a donné aucun candidat**, source
  retirée depuis). Le 2026-12-10, depuis un VPN, `ip_network_report`, `domain_footprint` et
  `company_registries` ont été lancés dans l'application et ont chacun donné un résultat
  réel : pour deux adresses de résolveurs DNS publics et une adresse de site web, le réseau
  qui l'annonce (numéro et nom d'AS, préfixe) et, pour deux d'entre elles, la plage
  officielle publiée par le fournisseur ; pour un grand domaine, ses sous-domaines, son
  locataire Microsoft 365, sa présence dans la liste HSTS et une copie archivée de
  `security.txt` ; pour un grand groupe norvégien, trois entreprises du registre norvégien
  (la Finlande, la Tchéquie et la Pologne, interrogées aussi, n'ont rien donné, ce qui était
  attendu). Ces trois modules ne portent donc plus de badge « Jamais essayé en réel ». Une
  source peut malgré tout répondre autrement que prévu ; le module l'ignore alors et le dit
  dans sa ligne de synthèse.
- **Aucun cookie.** Le moteur ne retient et ne renvoie aucun cookie, pas même celui qu'un
  service dépose pendant la recherche (défaut constaté le 2026-11-22, corrigé le jour même).
  Détail : [MODULES.fr.md §8](MODULES.fr.md#8-sécurité--ce-quil-faut-savoir).
- **OpenAlex** (une des sources de `person_name_search`) accorde sans clé environ
  100 recherches par jour et par adresse IP ; derrière un VPN partagé, ce quota est
  souvent déjà épuisé et la source est ignorée.

## 7. Importer un module depuis un dossier

**Importer un module depuis un dossier…** ajoute à vos modules personnels un dossier
de module écrit par vous ou par quelqu'un d'autre.

⚠️ **Un module importé est du code Python écrit par un tiers. Il s'exécutera avec vos
droits d'utilisateur. N'importez que du code que vous avez lu.**

Déroulement :

1. L'environnement Python doit être **prêt** (onglet **Environnement** du Market) : la
   vérification du module en a besoin. Sinon le bouton est grisé.
2. Vous choisissez le dossier dans une **fenêtre du système**. Il doit contenir un
   fichier `manifest.yaml` à sa racine, et ne pas se trouver dans les dossiers de
   COSINT.
3. COSINT **copie** le dossier dans une zone d'attente, avec des limites strictes (voir
   ci-dessous). Votre dossier d'origine n'est jamais modifié.
4. La copie passe le **contrôle automatique** (*lint*), le même que celui du bouton
   **Vérifier**. S'il échoue, l'import est refusé et la liste des problèmes s'affiche (code,
   fichier, ligne).
5. Une **fenêtre de consentement**, dans la langue de l'interface, affiche le nom,
   l'identifiant, la version et l'auteur du module, ainsi que les **domaines qu'il
   contacte**. Elle rappelle que le contrôle qui vient de réussir est une vérification
   d'hygiène, **pas un bac à sable**. Le bouton par défaut est *Annuler*.
6. Si vous acceptez, la copie est mise en place dans `cosint-modules/<slug>/`, sous le
   nom de son identifiant quel que soit le nom du dossier d'origine. Le module apparaît
   avec l'état **Personnel**.
7. Le moteur relit alors la liste. S'il refuse le module malgré le contrôle (par exemple
   une version déjà présente), l'import est annulé et les raisons s'affichent.

Limites de la copie :

| Limite | Valeur |
| --- | --- |
| Nombre de fichiers | 64 au plus |
| Taille d'un fichier | 512 Kio au plus |
| Taille totale | 2 Mio au plus |
| Profondeur | 3 niveaux de dossiers au plus |
| Types de fichier admis | `.py`, `.yaml`, `.yml`, `.md`, `.txt`, `.json`, `.html`, `.htm`, `.xml`, `.csv`, et les fichiers `LICENSE` et `NOTICE` |
| Ignorés (non copiés) | `__pycache__`, `.pytest_cache`, `.git`, `.venv`, `.idea`, `.vscode`, fichiers `.pyc` / `.pyo` |
| Refusés | tout autre type de fichier ; tout fichier ou dossier **caché** (nom commençant par un point, par exemple `.gitignore` ou `.env`), hormis les dossiers ignorés ci-dessus ; tout **lien symbolique** ou **jonction** ; deux noms qui ne diffèrent que par la casse |

Règles sur l'identifiant (`slug` du manifeste) :

- il commence par une lettre minuscule et compte 3 à 40 caractères parmi les
  minuscules, les chiffres et `_` ;
- il ne peut pas être celui d'un module **inclus**, d'un module **du Market**, ni d'un
  module déjà présent dans votre dossier ;
- un manifeste qui déclare le palier `offensive` (il n'existe pas) échoue au contrôle
  (code **L003**).

Un module importé de type `meta` n'est **pas** proposé au clic droit sur les entités
*Entreprise*, *Adresse*, *Portefeuille* ou *Personne* : seuls les modules du catalogue
déclarent ces types d'entité. Il reste utilisable en ligne de commande.

Avant chaque recherche qui le lance, un module importé ou créé déclenche le rappel
« adresse IP / VPN » ([section 9](#9-sécurité--ce-quil-faut-savoir)), quoi que dise son
manifeste : COSINT n'a pas lu ce qu'il envoie. Si ce rappel a été accepté il y a moins de
12 heures, ou désactivé dans les paramètres, il ne se rouvre pas.

## 8. Python, mode « 100 % local », rôle visiteur

| Situation | Ce qui marche | Ce qui est bloqué |
| --- | --- | --- |
| **Environnement Python non prêt** | Parcourir le Market ; installer, mettre à jour, désinstaller, supprimer | **Importer** (la vérification est obligatoire) ; lancer un module. Les modules personnels sont listés sans détails |
| **Mode « 100 % local »** | Toutes les opérations sur les modules, import compris : aucune ne touche au réseau | **Lancer** un module ; installer ou lancer un add-on |
| **Rôle visiteur** sur un tableau | Rien : le visiteur ne voit que le tableau et la chronologie | Le Market entier : son bouton est masqué, et le menu comme le raccourci restent sans effet tant que ce tableau est ouvert |

Depuis l'écran d'accueil, sans tableau ouvert, toutes les actions sont disponibles,
sauf **Analyser un fichier…** (ExifTool), qui écrit son résultat sur un tableau.

## 9. Sécurité : ce qu'il faut savoir

- ⚠️ **Un module, qu'il vienne du Market ou d'un import, est du code qui s'exécute avec
  vos droits d'utilisateur, sans bac à sable.** Les modules d'une recherche partagent un
  seul processus : aucun n'est isolé des autres.
- **Modules du Market** : COSINT garantit que les fichiers installés sont ceux du
  catalogue livré avec votre version (empreintes SHA-256), et vous signale toute
  modification ultérieure (état *Modifié localement*).
- **Modules importés** : COSINT ne garantit **pas** ce que fait le code. Ce qu'il fait :
  copie plafonnée, liens refusés, contrôle d'hygiène obligatoire, consentement explicite,
  second calcul d'empreinte juste avant la mise en place (ce qui est admis est ce qui a
  été contrôlé), puis nouveau contrôle par le moteur à chaque chargement. Le contrôle
  repère les erreurs et les pratiques interdites connues ; un module écrit pour le
  tromper peut y parvenir.
- **L'interface ne transmet jamais de chemin de fichier** : le dossier à importer est
  choisi dans une fenêtre ouverte par le processus principal.
- **Votre adresse IP et votre anonymat.** Toute recherche en ligne lancée depuis COSINT part
  de votre propre connexion : chaque site ou service interrogé voit votre adresse IP et peut
  l'enregistrer, avec la valeur recherchée. COSINT n'anonymise rien (ni proxy, ni Tor, ni
  VPN intégré). Pour une enquête sensible ou à risque, activez un VPN ou passez par un autre
  réseau **avant** de lancer la recherche ; un VPN masque votre adresse IP, pas la valeur
  recherchée. Il faut un VPN qui couvre tout l'ordinateur : une extension de navigateur ne
  protège pas COSINT. Avant une recherche en ligne, un rappel peut s'afficher (détail
  ci-dessous). Les modules marqués « hors ligne » n'envoient rien. Le mode « 100 % local »
  bloque toutes les recherches. Les requêtes des modules et le téléchargement des photos
  portent la signature « cosint » (en-tête User-Agent) : un VPN ne la cache pas.
- **Où ce rappel apparaît.** Une fenêtre s'ouvre avant la première recherche en ligne, puis
  au plus une fois toutes les 12 heures (réglage : **Paramètres › Réseau › Avertir avant
  une recherche en ligne** ; l'add-on Holehe a sa propre confirmation à la place). Dans le
  Market, la fiche des modules et add-ons concernés porte
  en permanence la ligne « Part de votre adresse IP : chaque service interrogé peut
  l'enregistrer… » au-dessus de la notice quand la fiche en affiche une (celle d'un module
  inclus en a une aussi). Un module **personnel** qui
  déclare un hôte la porte toujours. Les domaines contactés sont affichés sur la fiche avant l'installation ;
  quand il y en a plus que la fiche n'en liste, une ligne « + N autres » le dit. Détail :
  [MODULES.fr.md](MODULES.fr.md#votre-adresse-ip-et-votre-anonymat).

Détails : [`SECURITY.md`](../SECURITY.md) et [MODULES.fr.md §8](MODULES.fr.md#8-sécurité--ce-quil-faut-savoir).

## 10. Où sont les fichiers

Catalogue, livré avec l'application (lecture seule) :

```
cosint/market/
├── index.json             # liste du Market, générée : fichiers, tailles, empreintes
└── <slug>/                # un dossier par module du Market
```

`index.json` porte aussi, pour les 15 modules inclus, leur notice légale et, pour ceux qui
embarquent des données tierces, la licence et l'attribution de ces données. La fiche du
module les affiche ([section 3](#3-chercher-et-filtrer)).

Dans le dossier de données de COSINT (`%APPDATA%/COSINT` sous Windows,
`~/.config/COSINT` sous Linux) :

```
cosint-modules/
└── <slug>/                # modules installés depuis le Market, créés ou importés
cosint-market.json         # ce qui a été installé ou importé par le Market (version, empreinte, date)
cosint-modules-staging/    # zone d'attente des opérations ; vide en temps normal
                           # (market.lock pendant une opération : une seule instance à la fois)
```

Les modules installés depuis le Market sont copiés sans leurs dossiers `tests/` et
`fixtures/`. Un module importé garde son dossier `tests/`.

## 11. Dépannage

| Message | Cause | Que faire |
| --- | --- | --- |
| « Catalogue du Market illisible : réinstallez l'application. » | `cosint/market/index.json` est absent ou abîmé. Les cartes d'add-ons restent affichées | **Réessayer** ; si le message revient, réinstallez COSINT. |
| « Une recherche ou une autre opération est en cours : réessayez ensuite. » | Une recherche (module ou add-on) tourne, ou une autre opération du Market n'est pas finie | Attendez la fin ou annulez la recherche, puis recommencez. |
| « Un module porte déjà cet identifiant. » | À l'installation : un dossier personnel du même nom existe. À l'import : l'identifiant est déjà pris, dans le Market ou dans votre dossier | Supprimez ou renommez le module personnel (dossier **et** champ `slug` du manifeste). |
| « Cet identifiant est celui d'un module inclus. » | L'identifiant d'un des 15 modules livrés est réservé | Changez le `slug` du module à importer. Un dossier de votre dossier de modules qui reprend un tel identifiant se retire à la main. |
| « Identifiant de module invalide. » | Le `slug` ne suit pas la règle (lettre minuscule en tête, 3 à 40 caractères, minuscules, chiffres, `_`) | Corrigez le `slug` dans `manifest.yaml`. |
| « Fichiers altérés pendant l'opération : rien n'a été installé. » | Un fichier du catalogue ne correspond pas à son empreinte, ou le dossier importé a changé entre le contrôle et la mise en place | Catalogue : réinstallez COSINT. Import : fermez ce qui écrit dans le dossier, puis recommencez. |
| « Dossier verrouillé par un autre programme : fermez-le puis réessayez. » | Un éditeur, un terminal ou l'antivirus tient un fichier du module (fréquent sous Windows) | Fermez l'éditeur ou le terminal ouvert dans ce dossier, puis recommencez. Rien n'a été changé. |
| « Lien symbolique ou jonction rencontré : opération refusée. » | Le dossier à importer, ou l'un des dossiers de modules de COSINT, contient ou est un lien | Remplacez le lien par de vrais fichiers. |
| « Le dossier contient un type de fichier non autorisé. » | Fichier hors de la liste de la [section 7](#7-importer-un-module-depuis-un-dossier) (image, archive, binaire…) | Retirez-le du dossier à importer. |
| « Le dossier contient trop de fichiers » / « dépasse la taille autorisée » / « trop de niveaux de sous-dossiers » | Limites de la section 7 dépassées | Allégez le dossier : un module tient en quelques fichiers. |
| « Dossier invalide : manifest.yaml absent, ou dossier situé dans ceux de l'application. » | Mauvais dossier choisi, ou dossier situé dans `cosint-modules/` ou dans l'installation de COSINT | Choisissez le dossier qui contient directement `manifest.yaml`, placé ailleurs. |
| « La vérification a refusé ce module. » | Le contrôle automatique ou le moteur a refusé le module | Lisez les problèmes listés (code, fichier, ligne) et corrigez ; voir [MODULES.fr.md §6](MODULES.fr.md#6-modifier-le-module-généré). |
| « Environnement Python non prêt. » | L'import a besoin de Python pour vérifier le module | **Market › Environnement › Préparer l'environnement Python**. |
| Un module installé n'apparaît pas au clic droit | Environnement Python non prêt, mode « 100 % local », module désactivé, ou type d'entité non concerné | Vérifiez l'état dans **Market › Environnement**, puis la colonne « Sur quelles entités » de la [section 6](#6-les-13-modules-du-market). |
