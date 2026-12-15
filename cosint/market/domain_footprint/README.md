# Empreinte d'un domaine (`domain_footprint`)

> Module du Market COSINT — kind `domain`, cibles `domain`. Proposé sur les
> entités « nom de domaine ». Tier `local`, licence MIT. `opsec_notice: true`.

## 1. Ce que fait le module

Il ajoute, pour un domaine, **ce que les autres modules ne rendent pas** :

| Déjà donné ailleurs (jamais répété ici) | Ajouté par ce module |
|---|---|
| `dns_records` : enregistrements DNS (dont CAA, SOA, DNSSEC, nom inverse) | sous-domaines lus dans les certificats publiés |
| `rdap_domain` : bureau d'enregistrement, dates | identifiant du locataire Microsoft 365 |
| `wayback_snapshots` : première et dernière capture, activité par année | dernière copie archivée de `security.txt` et de `robots.txt`, datée |
| `dns_records` : « Microsoft 365 » déduit des MX | présence dans la liste HSTS des navigateurs |

La cible est réduite à son hôte (une URL ou une adresse sont acceptées), en
minuscules, sans le préfixe `www.`. Seul l'hôte compte : un « @ » placé dans
le chemin ou la requête d'une URL ne désigne jamais un autre domaine ; une
valeur contenant une barre oblique inversée est refusée. Une adresse IP, un nom à un seul label ou un
nom invalide ne déclenchent **aucune requête**.

**Les serveurs du domaine cherché ne sont jamais contactés.**

## 2. Sources et requêtes

Cinq vérifications, dans cet ordre, **7 requêtes au plus** :

| # | Vérification | Requête |
|---|---|---|
| 1 | Cert Spotter | `GET https://api.certspotter.com/v1/issuances?domain=<d>&include_subdomains=true&expand=dns_names` |
| 2 | Microsoft 365 | `GET https://login.microsoftonline.com/<d>/.well-known/openid-configuration` |
| 3 | HSTS preload | `GET https://hstspreload.org/api/v2/status?domain=<d>` |
| 4 | Wayback security.txt | `GET https://web.archive.org/web/2id_/https://<d>/.well-known/security.txt` (redirige vers la capture datée) |
| 5 | Wayback robots.txt | `GET https://web.archive.org/web/2id_/https://<d>/robots.txt` (idem) |

8 s par requête. Aucune nouvelle vérification n'est commencée après 24 s
(budget du module : 45 s) ; celles qui restent sont nommées « (temps) » dans la
synthèse. Les résultats sont rendus au fur et à mesure.

## 3. Résultats

| Champ | Contenu | Confiance | Sur le tableau |
|---|---|---|---|
| `domain` | sous-domaine lu dans un certificat (40 au plus) | 0,9 | entité nom de domaine (au-delà de 6 : une fiche de résultats) |
| `m365_tenant_id` | GUID du locataire Microsoft 365 | 0,9 | détail |
| `hsts_preload` | `preloaded`, `pending`, `rejected`, `removed`, `pending-removal`… suivi du domaine parent entre parenthèses quand c'est lui qui porte la règle | 0,9 | détail |
| `archived_file` | `security.txt — AAAA-MM-JJ — <lien vers la copie>` | 0,6 | détail |
| `security_contact_url` | lien `https://` d'une ligne « Contact » (5 au plus) | 0,6 | détail |
| `security_contact_mailbox` | boîte d'une ligne « Contact » (5 au plus) | 0,6 | détail (jamais une entité) |
| `lookup_summary` | `2026-11-22 14:02 UTC — 5 vérifications · 3 avec résultat · 12 sous-domaines · ignorées : Cert Spotter (quota)` | 0,5 | détail daté sur la fiche de départ |

Clés du détail de confiance (`confidence_breakdown`), dont la somme vaut la
confiance : `certificate_log` + `name_under_target` ; `openid_document` +
`tenant_guid` ; `preload_api` + `status_field` ; `archived_copy` +
`content_check` ou `contact_line`.

Règles de tri des sous-domaines : seuls les noms **sous le domaine cherché** ;
jamais le domaine lui-même ni `www.` ; le joker `*.` est retiré ; certificat le
plus récent d'abord, puis ordre alphabétique ; au-delà de 40, la synthèse donne
le nombre de noms non affichés.

Une copie archivée n'est gardée que si elle est **datée**, vient bien du domaine
demandé (ou de `www.`), du bon chemin, et **ressemble au fichier attendu** : une
ligne « Contact: » pour security.txt, une ligne `User-agent` / `Disallow` /
`Allow` / `Sitemap` pour robots.txt. Une page HTML archivée à la place du
fichier est écartée.

## 4. Absence de résultat et erreurs

| Situation | Résultat |
|---|---|
| Cible inexploitable | aucun résultat, aucune requête |
| Cert Spotter : 429 ou code `rate_limited` | source ignorée, « Cert Spotter (quota) » dans la synthèse ; **jamais** un blocage du module |
| Toute source : 503 avec en-tête `Retry-After` (limite de débit) | source ignorée, « (quota) » dans la synthèse ; ne compte jamais comme un blocage |
| Cert Spotter : autre erreur JSON de l'API (ex. `not_allowed_by_plan`, `invalid_value` pour un suffixe public comme `co.uk`) | source ignorée et nommée : « Cert Spotter (refus du service : `<code>`) ». Jamais présenté comme « rien trouvé » |
| Microsoft : 400 `invalid_tenant` | rien (le domaine n'a pas de locataire) |
| HSTS : état `unknown` | rien |
| Wayback : 404, copie non datée, autre site, page HTML | rien |
| Une source bloquée, en erreur, refusée par robots.txt ou redirigée hors périmètre | source ignorée et nommée ; les autres continuent |
| **Toutes** les sources interrogées bloquées | bloqué (`BlockedByTarget`) |
| Rien nulle part | une seule ligne : la synthèse |

## 5. Limites connues

- **Cert Spotter, sans compte** : usage personnel ou d'évaluation, **10
  recherches par heure et par adresse IP publique** (quota partagé derrière une
  sortie de VPN). Voir `LEGAL.md`.
- **Une seule page de certificats** est lue : Cert Spotter rend un nombre limité
  d'émissions par réponse, **les plus anciennes d'abord**. Pour un domaine qui a
  beaucoup de certificats, les sous-domaines récents peuvent manquer.
- Un sous-domaine lu dans un certificat **a existé** ; il peut ne plus répondre.
  Un certificat à joker (`*.exemple.org`) ne révèle aucun nom.
- Un domaine à cloud national (Chine, gouvernement des États-Unis) peut être
  redirigé par Microsoft vers un hôte hors périmètre : la source est alors
  ignorée (« hors périmètre »).
- L'état HSTS porte sur le nom demandé tel quel ; la liste concerne en pratique
  le domaine enregistrable.
- Les copies archivées sont **datées** : ce n'est pas le fichier actuel du site.
- Seule la **dernière** capture est demandée : si c'est une page d'erreur ou
  une page HTML, rien n'est rendu, même quand une capture plus ancienne
  contenait le fichier.
- Cert Spotter exige un domaine enregistré : pour un suffixe public
  (`co.uk`, `github.io`…), il répond par une erreur, nommée dans la synthèse.
- Le module n'utilise pas de liste des suffixes publics : `www.` est le seul
  préfixe retiré.
- Les libellés des champs sur le tableau sont construits à partir du nom du
  champ, en anglais, comme pour les autres modules.

## 6. Non vérifié

- **Rien n'a été envoyé sur le réseau par ce module** : aucune réponse réelle
  n'a été vue à travers le client du moteur, avec son identité.
- Le décodage gzip des copies brutes de la Wayback Machine à travers le client
  du moteur : traité des deux façons hors ligne (en-tête `Content-Encoding`
  présent, ou corps encore compressé ouvert par le module, borné à 256 Kio).
- Le statut HTTP exact d'un dépassement de quota chez Cert Spotter (la
  documentation donne le code `rate_limited`, pas le statut) : 429 et tout 4xx
  portant ce code sont traités comme un quota.
- L'en-tête `Memento-Datetime` (secours quand l'adresse finale ne porte pas la
  date) est écrit de mémoire.
- Les conditions d'Internet Archive et les conditions de service de SSLMate.

## 7. Tests et fixtures

```
python -m pytest market/domain_footprint -q
python -m cli.cosint module lint market/domain_footprint --format json
python -m cli.cosint module probe market/domain_footprint
```

(depuis `cosint/`). Aucun test ne touche le réseau.

Toutes les fixtures sont **inventées** (`example.org`, GUID factice, numéro de
la tranche réservée à la fiction) ; aucune n'est la copie d'une page réelle.

Particularité des sondes : `module probe` sert **le même corps** à toutes les
requêtes d'un passage et passe la valeur `cosint_probe`, que `run()` laisse
passer telle quelle (`accepts_target`, lui, la refuse : ce n'est pas un
domaine). `hit.json` porte donc à la fois les clés d'un document OpenID et
celles d'une réponse HSTS ; la synthèse n'est jamais rendue pour cette valeur,
ce qui laisse `miss` et `soft_404` à zéro résultat.
