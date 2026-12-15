# RDAP — titulaire d'une adresse IP (`rdap_ip`)

> Module du Market COSINT — kind `domain`, cibles `domain`. Proposé sur les
> entités `ip` et `domain_name`. Tier `local`, licence MIT.

## 1. Ce que fait le module

Il indique **à qui est attribué le bloc d'adresses** d'une IP : réseau,
organisation titulaire, pays, registre, dates et boîte de signalement d'abus.

1. La cible est classée :
   - **adresse IP** (IPv4 ou IPv6, nue, entre crochets, avec port ou dans une
     URL) : utilisée telle quelle ;
   - **nom d'hôte** (un domaine, une URL ou une adresse e-mail sont réduits à
     leur hôte, encodage IDNA) : résolu par `dns.google` (type A, puis AAAA
     s'il n'y a aucun A). Seule la **première adresse publique** est retenue ;
   - toute autre valeur (vide, nom invalide, adresse mal formée) : aucun
     résultat, aucune requête.
2. Une adresse non publique (privée, locale, réservée, documentation,
   multicast) n'est jamais envoyée : aucun résultat.
3. **Une requête RDAP** : `GET https://rdap.org/ip/<adresse>`. rdap.org répond
   302 vers le registre compétent ; un registre interrogé pour une autre région
   répond 301 vers le bon. Le client du moteur suit ces redirections en
   re-vérifiant le périmètre et robots.txt à chaque saut.

## 2. Sources

- Service d'amorçage : <https://rdap.org/> (<https://about.rdap.org/>).
- Registres déclarés dans `scope.domains` : `rdap.arin.net`,
  `rdap.db.ripe.net`, `rdap.apnic.net`, `rdap.lacnic.net`, `rdap.afrinic.net`, et
  `rdap.registro.br` (registre national brésilien, vers lequel LACNIC
  redirige les adresses du Brésil). Un autre registre national qui aurait son
  propre serveur RDAP n'est pas couvert : le module répond alors « dégradé »
  (`rdap_registry_not_in_scope:<hôte>`), l'adresse résolue restant émise.
- Résolution des noms : `dns.google` (API JSON de Google Public DNS).

Un registre qui redirigerait vers un hôte non déclaré produit l'erreur
`rdap_registry_not_in_scope:<hôte>` (résultat « dégradé »), jamais une requête
hors périmètre.

## 3. Résultats

| Champ | Contenu | Sur le tableau |
|---|---|---|
| `ip_address` | adresse résolue (uniquement si la cible était un nom d'hôte) | entité IP |
| `company` | organisation titulaire (vCard `org`, rôle `registrant`) | entité société |
| `country` | pays du réseau, sinon de l'organisation titulaire | entité pays |
| `network_name` | nom du réseau | détail |
| `network_handle` | identifiant du réseau chez le registre | détail |
| `network_range` | plage en notation CIDR (4 au plus), sinon début - fin | détail |
| `registered_at`, `updated_at` | dates d'enregistrement et de dernière modification | détail |
| `rir` | registre compétent (ARIN, RIPE NCC, APNIC, LACNIC, AFRINIC) | détail |
| `abuse_contact` | boîte de rôle « abuse » (vCard `org` ou `group`) | détail |

Une recherche crée donc **trois entités au plus** ; tout le reste est rangé
en détails sur l'entité de départ. Le module n'émet aucun résultat `domain`.

Jamais émis : les vCards de type `individual`, les téléphones et adresses
postales, les contacts administratifs et techniques. Voir `LEGAL.md`.

## 4. Absence de résultat et erreurs

| Situation | Résultat |
|---|---|
| Cible inexploitable ou adresse non publique | aucun résultat, aucune requête |
| Nom qui ne se résout pas (NXDOMAIN, aucune adresse publique) | aucun résultat |
| RDAP 400 / 404 / 410 | aucun résultat |
| RDAP 200 avec un bloc spécial de l'IANA (nom en `SPECIAL-` ou `IANA-`) ou sans objet réseau | aucun résultat |
| 429 | erreur passagère, attente `Retry-After` (30 s par défaut) |
| Page de défi (403 / 503 avec marqueurs) | bloqué |
| 5xx, JSON invalide, réponse DNS en erreur | erreur passagère / dégradé |

## 5. Limites connues

- Pour un nom d'hôte servi par plusieurs adresses, seul le bloc de la première
  adresse publique est interrogé.
- ARIN et LACNIC ne publient pas de champ `country` : le pays vient alors de
  l'adresse de l'organisation titulaire quand elle porte un code à deux
  lettres (LACNIC), sinon il est absent (ARIN).
- Débit de 0,2 requête/s par hôte : quand il faut une seconde requête DNS
  (AAAA), la recherche attend environ 5 s.

## 6. Tests et fixtures

```
python -m pytest market/rdap_ip -q
python -m cli.cosint module lint market/rdap_ip --format json
python -m cli.cosint module probe market/rdap_ip
```

(depuis `cosint/`). Aucun test ne touche le réseau.

Les fixtures dérivent de réponses réelles des cinq registres ; chaque valeur
personnelle (nom de personne physique, e-mail, téléphone, adresse d'un contact,
identifiant de contact) y est remplacée par une valeur synthétique, les
adresses e-mail étant toutes sous `example.org`. `ipv6.json` et les fichiers
`dns_*.json` sont entièrement synthétiques.

Particularité des sondes : `module probe` sert **le même corps** à toutes les
requêtes d'un passage et utilise la cible `cosint_probe`, un nom d'hôte. Les
fixtures `hit.json` et `soft_404.json` portent donc, en plus de l'objet RDAP,
les clés `Status` / `Answer` d'une réponse DNS, pour que l'étape de résolution
aboutisse. Les tests du dossier `tests/` utilisent, eux, des réponses DNS et
RDAP distinctes servies par URL.
