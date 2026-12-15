# Périmètre légal / Legal scope — domain_footprint

## Français

Ce module interroge **quatre services tiers**, en lecture seule (GET), sans clé,
sans cookie et sans en-tête particulier, avec l'identité fixe du moteur COSINT.
**Les serveurs du domaine cherché ne sont jamais contactés** : leur hôte ne
figure pas dans `scope.domains`, et le client du moteur refuse tout hôte absent
de cette liste, y compris sur une redirection.

### Sources et conditions

| Source | Hôte | Ce qui est demandé | Conditions |
|---|---|---|---|
| Cert Spotter (SSLMate) | `api.certspotter.com` | certificats TLS publiés pour le domaine et ses sous-domaines | <https://sslmate.com/ct_search_api/> et <https://sslmate.com/help/reference/ct_search_api_v1> — **lues le 2026-11-22** |
| Microsoft Entra ID | `login.microsoftonline.com` | document OpenID public du locataire du domaine | <https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc> — lue par l'étude du 2026-11-17, non relue ici |
| Liste HSTS des navigateurs | `hstspreload.org` | état du domaine dans la liste | <https://hstspreload.org/> — page lue le 2026-11-22 : **elle ne publie aucune condition d'utilisation** ni règle sur l'API |
| Wayback Machine (Internet Archive) | `web.archive.org` | dernière copie archivée de `/.well-known/security.txt` et de `/robots.txt` | <https://archive.org/about/terms.php> — **non lues** (deux tentatives, le 2026-11-17 et le 2026-11-22 : la page ne rend aucun texte à l'outil de lecture) |

Ce que les pages lues disent, mot pour mot :

- **Cert Spotter, sans compte** : « You can make a limited number of "List
  Issuances for a Domain" queries per hour without an account », « for personal
  or evaluation purposes ». Offre gratuite : « 100 single-hostname queries /
  hour », « 10 full-domain queries / hour ». « Note: rate limits and timeouts
  may be reduced during periods of high load. » L'usage en production demande
  une clé d'API.
  **Conséquence** : ce module envoie une requête « domaine entier » par
  recherche, donc **10 recherches par heure et par adresse IP publique** (toutes
  les personnes derrière la même adresse, par exemple une sortie de VPN
  partagée, se partagent ce quota). Un usage professionnel régulier sort du
  cadre « personnel ou évaluation » : il demande un compte SSLMate, que ce
  module ne sait pas utiliser (aucune clé n'est lue).
- **Microsoft** (cité par l'étude du 2026-11-17) : « Every app registration in
  Microsoft Entra ID is provided a publicly accessible endpoint that serves its
  OpenID configuration document » ; « The value can be the domain name of the
  Microsoft Entra tenant or the tenant ID in GUID format ». Le module lit ce
  seul document. Il n'utilise **pas** `getuserrealm.srf` (aide à la connexion
  non documentée, qui attend un identifiant de connexion) et n'envoie aucun nom
  d'utilisateur.

**À faire avant publication** : lire les conditions d'Internet Archive ; lire
les conditions de service de SSLMate (lien « Terms of Service » en pied de page,
non ouvert) ; vérifier sur le réseau, avec l'identité du moteur, une réponse
réelle de chacune des quatre sources (rien n'a été envoyé par ce module pendant
son écriture).

### robots.txt

Politique stricte, sans exception, re-vérifiée par le moteur à chaque saut de
redirection. Relevé de l'étude du 2026-11-17 (non refait ici, et fait avec une
identité générique) : `/robots.txt` répond 404 sur `api.certspotter.com`,
`web.archive.org` et `login.microsoftonline.com` (accès autorisé) ;
`hstspreload.org` autorise.

### Base juridique et usage

- **Base RGPD** : intérêt légitime (article 6.1.f) sur des données techniques
  publiques : journaux de transparence des certificats, document OpenID public,
  liste publique des navigateurs, copies publiques de fichiers que le site a
  lui-même publiés.
- **Usage** : une recherche à la demande, par domaine. Jamais de collecte en
  masse.
- **Débit** : 0,5 requête/s par hôte, rafale 2. Au plus **7 requêtes** par
  recherche : 1 à Cert Spotter, 1 à Microsoft, 1 à hstspreload.org, 4 à la
  Wayback Machine (deux fichiers, chacun demandé à l'adresse « dernière
  capture », qui redirige vers la capture datée). S'y ajoute la lecture de
  robots.txt par le moteur, une fois par hôte.

### Ce que les services apprennent

Le **nom du domaine cherché** part vers les quatre services, depuis **votre
adresse IP**, avec l'identité du moteur COSINT. COSINT n'anonymise rien. Pour
une enquête sensible, activez un VPN qui couvre tout l'ordinateur avant de
lancer ; un VPN masque l'adresse IP, pas le nom cherché.

### Données renvoyées

- `domain` : sous-domaines lus dans les certificats, 40 au plus. Seuls les noms
  **sous le domaine cherché** sont gardés (un certificat partagé porte aussi
  les noms d'autres clients de l'hébergeur : ils sont écartés).
- `m365_tenant_id` : identifiant (GUID) du locataire Microsoft 365.
- `hsts_preload` : état dans la liste HSTS (rien quand l'état est « unknown »).
- `archived_file` : nom du fichier, date de capture, lien vers la copie.
- `security_contact_url` : liens `https://` des lignes « Contact » du
  security.txt archivé (5 au plus).
- `security_contact_mailbox` : boîte des lignes « Contact » (5 au plus), en
  simple ligne de texte : jamais une entité « adresse e-mail » sur le tableau.
- `lookup_summary` : une ligne datée (sources interrogées, ignorées et pourquoi).

**Jamais renvoyé** : les numéros de téléphone d'un security.txt (`tel:`), les
liens non `https://`, le contenu du robots.txt, l'émetteur ou les empreintes
des certificats, tout nom de personne.

**Risque résiduel** : la boîte de contact d'un security.txt est en principe une
boîte de rôle, publiée par le site pour être contactée ; sur un site personnel
ce peut être l'adresse d'une personne. Elle vient d'une copie **datée** : le
site a pu la retirer depuis.

### Procédure de retrait

Un service peut demander à être retiré : supprimer son hôte de `scope.domains`
(et de `data_sources`) dans `manifest.yaml`, incrémenter la version, puis
régénérer l'index du Market. Le module continue avec les sources restantes.

## English

This module queries **four third-party services**, read-only (GET), with no
key, no cookie and no custom header, under the fixed identity of the COSINT
engine. **The servers of the searched domain are never contacted**: their host
is not in `scope.domains`, and the engine client refuses any host outside that
list, including on a redirect.

- **Sources**: Cert Spotter by SSLMate (`api.certspotter.com`, certificates
  published for the domain and its subdomains); Microsoft Entra ID
  (`login.microsoftonline.com`, the public OpenID configuration document of
  the domain's tenant); the browser HSTS preload list (`hstspreload.org`); the
  Wayback Machine (`web.archive.org`, last archived copy of
  `/.well-known/security.txt` and `/robots.txt`).
- **Terms read on 2026-11-22**: Cert Spotter. Without an account: "You can make
  a limited number of "List Issuances for a Domain" queries per hour without an
  account", "for personal or evaluation purposes"; free plan: "10 full-domain
  queries / hour". Production use requires an API key. This module sends one
  full-domain query per lookup, hence **10 lookups per hour per public IP
  address**, shared by everyone behind that address. Regular professional use
  falls outside "personal or evaluation" and needs an SSLMate account, which
  this module cannot use (it reads no key).
- **Terms not read**: the Internet Archive terms
  (<https://archive.org/about/terms.php>: the page returned no text on two
  attempts); the SSLMate Terms of Service page. The `hstspreload.org` page was
  read and publishes no terms of use. The Microsoft documentation was read by
  the study of 2026-11-17 and not re-read here. **Read them before publishing.**
- **Microsoft**: only the documented OpenID document is read. The undocumented
  sign-in helper `getuserrealm.srf` is not used and no user name is ever sent.
- **robots.txt**: strict policy, no exception, re-checked by the engine on every
  redirect hop. Figures of the 2026-11-17 study, taken with a generic identity
  and not repeated here: 404 (access allowed) on the Cert Spotter, Wayback and
  Microsoft hosts; allowed on `hstspreload.org`.
- **Legal basis**: legitimate interest (GDPR art. 6.1.f) on public technical
  data. One lookup on demand, never bulk harvesting.
- **Rate**: 0.5 request/s per host, burst 2; at most **7 requests** per lookup
  (1 + 1 + 1 + 4 to the Wayback Machine), plus the engine's own robots.txt
  fetch, once per host.
- **What the services learn**: the searched domain name, your IP address and
  the COSINT engine identity. COSINT does not anonymise anything; for a
  sensitive investigation, turn on a whole-computer VPN first.
- **Data returned**: subdomains under the searched domain (40 at most), the
  Microsoft 365 tenant GUID, the HSTS preload state, the name, capture date and
  link of each archived file, the `https://` contact links and the contact
  mailboxes of the archived security.txt (5 each at most, the mailbox as a
  plain text line), and one dated summary line.
- **Never returned**: phone numbers from a security.txt, non-https links, the
  content of robots.txt, certificate issuers or fingerprints, any person's
  name.
- **Residual risk**: a security.txt contact mailbox is normally a role mailbox
  published to be contacted; on a personal site it can be a person's address.
  It comes from a dated copy and may have been removed since.
- **Takedown**: remove the host from `scope.domains` and `data_sources` in
  `manifest.yaml`, bump the version, regenerate the Market index.
