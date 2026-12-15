# Rapport réseau d’une adresse IP (`ip_network_report`)

> Module du Market COSINT — kind `domain`, cibles `domain`. Proposé sur les
> entités `ip` et `domain_name`. Tier `local`, licence MIT.

## 1. Ce que fait le module

Il dit **quel réseau exploite une adresse IP** : opérateur qui l'annonce sur
Internet, préfixe annoncé, service d'hébergement ou de diffusion, relais de
sortie Tor. Il complète deux modules existants sans les répéter :

| Module | Répond à |
|---|---|
| `rdap_ip` | à qui le bloc d'adresses est **attribué** (registre, titulaire, contact d'abus) |
| `ipwhois_geo` | **où** se trouve l'adresse, à peu près, quel fournisseur d'accès, et un numéro d'AS (champ `asn`, d'après la base de ce service) |
| `dns_records` | quel **nom inverse** (PTR) portent les adresses d'un **domaine** (deux au plus) ; rien pour une adresse IP seule |
| `ip_network_report` | qui la **route** (préfixe annoncé, numéro **et nom** de l'AS d'origine d'après la table de routage), quel **service** d'un grand hébergeur, **Tor** ou non |

Recouvrement connu : quand `ipwhois_geo` a aussi tourné sur la même fiche, le
numéro d'AS y figure deux fois (`asn` et le début de `network_operator`). Les
deux viennent de sources différentes ; `network_operator` est le champ demandé
par la spécification (nom de l'AS), il n'est pas retiré.

Déroulement :

1. La cible est classée : adresse IP (IPv4 ou IPv6, nue, entre crochets, avec
   port ou dans une URL) ou nom d'hôte (un domaine, une URL ou une adresse
   e-mail sont réduits à leur hôte). Un nom d'hôte est résolu par `dns.google`
   (type A, puis AAAA) ; seule la **première adresse publique** est gardée.
   Toute autre valeur : aucun résultat, aucune requête. Un nom sans point
   (`nas`) ou à suffixe interne ou spécial (`.lan`, `.local`, `.home`,
   `.corp`, `.internal`, `.intranet`, `.private`, `.localdomain`,
   `.localhost`, `.test`, `.invalid`, `.onion`) est refusé de la même façon :
   il n'est envoyé à aucun résolveur.
   Les requêtes à `dns.google` portent `edns_client_subnet=0.0.0.0/0`
   (paramètre documenté de l'API JSON) : Google ne transmet alors aucune
   partie de votre adresse aux serveurs faisant autorité — ni à Team Cymru,
   ni aux serveurs DNS du domaine cherché.
2. Une adresse non publique (privée, locale, réservée, documentation,
   multicast) n'est jamais envoyée : aucun résultat.
3. **Hors ligne** : l'adresse est cherchée dans les plages officielles livrées
   avec le module (`data/ranges/`). Ce résultat sort avant toute requête.
4. **Origine BGP** : deux requêtes TXT à `dns.google` sur la zone publique de
   Team Cymru (préfixe et numéro d'AS, puis nom de l'AS). Si cette source ne
   répond pas (erreur, quota, blocage), une requête de secours part vers
   RIPEstat. Une adresse que personne n'annonce est une réponse nette : aucun
   résultat, pas de secours.
5. **Tor** (IPv4 seulement) : la liste des relais de sortie est téléchargée et
   comparée sur le poste. Le projet Tor ne reçoit pas l'adresse cherchée.

Requêtes par recherche : 3 pour une adresse IPv4, 2 pour une adresse IPv6
(la requête de secours remplace celle du nom de l'AS), 1 ou 2 de plus pour un
nom d'hôte. **5 au plus.**

## 2. Résultats

Tous sont des **détails** rangés sur la fiche de départ. Le module ne crée
aucune entité.

| Champ | Contenu | Confiance | Détail de la confiance |
|---|---|---|---|
| `cloud_service` | `Opérateur — service · plage · relevé du AAAA-MM-JJ` (un par opérateur, 4 au plus) | 0,8 | `plage_officielle` 0,6 + `adresse_dans_plage` 0,2 |
| `announced_prefix` | préfixe annoncé le plus précis qui contient l'adresse | 0,9 | `reponse_registre` 0,6 + `prefixe_contient_adresse` 0,3 |
| `network_operator` | `AS15169 — NOM` ; les autres AS d'origine du même préfixe à la suite | 0,9 | `reponse_registre` 0,6 + `origine_du_prefixe` 0,3 |
| `tor_exit` | `oui · liste du AAAA-MM-JJ` (uniquement quand l'adresse est dans la liste) | 0,9 | `liste_officielle` 0,6 + `adresse_presente` 0,3 |
| `analysed_address` | adresse retenue quand la cible était un nom d'hôte | 0,9 | `doh_200` 0,5 + `type_match` 0,4 |
| `lookup_summary` | ligne datée, **seulement si une source en ligne a été ignorée** : `2026-11-22 14:02 UTC — 2 sources en ligne interrogées · 1 réponse · ignorée : liste Tor (quota)` | 0,5 | — |

Jamais émis : `ip_address`, `domain`, contact d'abus, pays, ville (déjà donnés
par les modules du tableau ci-dessus, ou hors sujet). `analysed_address` n'est
qu'un texte : il dit de quelle adresse parle le rapport quand la fiche de
départ est un nom de domaine servi par plusieurs adresses.

`tor_exit` et `cloud_service` décrivent une machine partagée par de nombreux
utilisateurs, jamais une personne.

## 3. Absence de résultat et erreurs

| Situation | Résultat |
|---|---|
| Cible inexploitable ou adresse non publique | aucun résultat, aucune requête |
| Nom qui ne se résout pas | aucun résultat |
| Résolution du nom bloquée ou en erreur | bloqué / erreur passagère (rien d'autre n'est possible sans adresse) |
| Adresse dans aucune plage livrée | pas de `cloud_service` — **cela ne prouve rien** : seuls les opérateurs du catalogue sont connus |
| Adresse annoncée par personne | pas de `announced_prefix` ni de `network_operator` |
| Adresse absente de la liste Tor | pas de `tor_exit` |
| Une source en 429, bloquée, refusée par robots.txt, illisible ou hors délai | source **ignorée**, nommée dans `lookup_summary` ; la recherche continue |
| Toutes les sources en ligne bloquées | bloqué (les résultats déjà rendus sont gardés) |
| Aucune source en ligne ne répond, pour d'autres raisons | erreur passagère (idem) |

Ordre des contrôles sur chaque réponse : 429 (quota) **avant** le détecteur de
blocage. Plus aucune requête n'est lancée après 22 s (budget du module : 30 s).

## 4. Données livrées

`data/ranges/catalog.json` décrit chaque opérateur (URL des fichiers
officiels, date du relevé, empreinte et nombre de lignes de chaque fichier) ;
`data/ranges/<opérateur>.csv` contient `cidr,provider,service`. Ces fichiers
sont sous `data/` : ils entrent dans l'empreinte du module calculée par le
moteur (toute modification après l'installation est refusée au chargement).

Relevé livré : **2026-11-17**.

| Opérateur | Plages | Familles | Remarque |
|---|---|---|---|
| Google | 1 294 | IPv4 + IPv6 | `Google Cloud · région` quand la plage est dans le fichier Cloud, sinon « Google » seul |
| Cloudflare | 15 | IPv4 | fichier IPv6 absent du relevé |
| Fastly | 24 | IPv4 + IPv6 | |
| Oracle Cloud | 1 118 | IPv4 | `OCI`, `OSN`, `OBJECT_STORAGE` + région |
| GitHub | 399 | IPv4 + IPv6 | la clé `actions` (plages d'un hébergeur tiers) est écartée |
| Amazon Web Services | — | — | **non livré** : fichier incomplet lors du relevé |

Mise à jour (mainteneur, depuis la racine du dépôt) :

```
python scripts/ip-ranges/refresh.py --check
python scripts/ip-ranges/refresh.py --from-dir <dossier des fichiers bruts> --retrieved AAAA-MM-JJ
python scripts/ip-ranges/refresh.py --download        # EN LIGNE : 8 requêtes GET
```

Puis incrémenter `version` dans `manifest.yaml` et régénérer l'index du
Market. Un fichier de plus de 480 Ko est découpé par famille d'adresses, puis
par tranches (limite du Market : 512 Kio par fichier, 2 Mio par module).

## 5. Limites connues

- Pour un nom d'hôte servi par plusieurs adresses, seule la première adresse
  publique est analysée.
- L'origine BGP vient d'**une** source par recherche (Team Cymru, sinon
  RIPEstat) : les deux ne sont pas recoupées, pour ne pas envoyer l'adresse à
  un service de plus sans nécessité.
- Le nom inverse (PTR) n'est pas demandé. `dns_records` le donne pour les
  adresses d'un domaine (deux au plus), pas pour une adresse IP seule : sur
  une fiche IP, aucun module ne le demande aujourd'hui.
- Non inclus : Spamhaus DROP (une seule récupération par heure autorisée, que
  le cache d'un module ne permet pas de garantir), iCloud Private Relay
  (fichier de plus de 5 Mo), Shodan InternetDB (clause non commerciale),
  listes de blocage compilées (licences mêlées), Azure (pas d'adresse stable).
- La liste Tor ne contient que des adresses IPv4.
- Les valeurs sont en français quelle que soit la langue de l'interface.
- Le nom d'un réseau (`network_operator`) est celui que son titulaire a publié
  dans les registres : pour un AS tenu par un particulier, ce peut être son
  nom.
- **Rien n'a été vérifié sur le réseau réel avec le client du moteur** (voir
  `LEGAL.md`), y compris l'effet du paramètre `edns_client_subnet`.

## 6. Tests et fixtures

```
python -m pytest market/ip_network_report -q
python -m cli.cosint module lint market/ip_network_report --format json
python -m cli.cosint module probe market/ip_network_report
python -m pytest ../scripts/ip-ranges -q        # outil de mainteneur
```

(depuis `cosint/`). Aucun test ne touche le réseau.

Les fixtures sont **inventées** : réponses DNS, RIPEstat et listes Tor écrites
à la main (adresses de résolveurs publics connus, plages de documentation),
plages d'opérateurs fictifs sous `fixtures/ranges*/`. Les tests n'utilisent
pas les plages livrées, sauf `test_dataset.py` qui vérifie qu'elles
correspondent au catalogue et que chaque opérateur livré ressort d'une vraie
exécution.

Particularité des sondes : `module probe` sert **le même corps** à toutes les
requêtes et utilise la cible `cosint_probe`, un nom d'hôte. `hit.json` porte
donc à la fois la réponse de résolution (type A) et les deux enregistrements
TXT de Team Cymru ; la liste Tor, illisible dans ce corps, est ignorée, et
aucune ligne de synthèse n'est écrite pour la cible de sonde.
