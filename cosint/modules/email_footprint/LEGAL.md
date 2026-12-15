# Périmètre légal — email_footprint

## FR

Ce module montre ce que le titulaire d’une adresse e-mail a **publié
lui-même**, en lecture seule et sans clé. Il n’existe aucun moyen propre de
demander à beaucoup de sites « y a-t-il un compte pour cette adresse » : la
seule méthode passe par leurs formulaires d’inscription, de connexion ou de
mot de passe oublié. Ce module ne le fait pas ; cela reste le rôle de
l’add-on Holehe, signalé comme intrusif.

### Ce que « trouvé » et « rien trouvé » veulent dire

- **Trouvé** : le titulaire a publié cet élément (un avatar Libravatar, un
  profil GitHub qui affiche cette adresse).
- **Rien trouvé** : rien de publié sur ces services. Cela ne dit **pas** que
  l’adresse est inutilisée, invalide ou sans compte.
- Le module **ne sait pas dire si la boîte existe**.

### Ce qui quitte le poste

| Destination | Reçoit |
|---|---|
| `seccdn.libravatar.org` | l’empreinte SHA-256 de l’adresse (une empreinte d’adresse connue reste reconnaissable par le service) |
| `api.github.com` | l’adresse en clair, puis le nom du premier compte renvoyé |
| `dns.google` | le nom de domaine seul |
| les serveurs de noms du domaine de l’adresse | la question DNS (`_avatars-sec._tcp.<domaine>`), **relayée par les résolveurs de Google** : ils voient Google, pas votre adresse IP (requête faite avec `edns_client_subnet=0.0.0.0/0`, voir plus bas) |
| la personne cherchée | rien : ni courrier, ni notification, ni requête directe vers son serveur |

**Serveurs de noms du domaine.** Pour répondre, Google Public DNS interroge
les serveurs de noms du domaine de l’adresse ; pour un domaine personnel, ce
sont ceux de la personne cherchée ou de son hébergeur. Ces serveurs voient
donc passer une question sur `_avatars-sec._tcp.<domaine>`, venue de Google.
Par défaut Google leur transmettrait aussi une partie de votre adresse IP
(« EDNS Client Subnet ») ; le module ajoute à sa requête le paramètre
documenté `edns_client_subnet=0.0.0.0/0`, qui le désactive. Non vérifié sur
le réseau réel : l’effet du paramètre est celui que décrit la documentation
de Google.

Les requêtes partent de votre adresse IP, visible des services interrogés ;
pour une enquête sensible, activez un VPN avant de lancer. Un VPN masque
l’adresse IP, pas l’adresse cherchée. GitHub compte ses quotas par adresse
IP : derrière un VPN partagé ils sont souvent épuisés ; la source est alors
ignorée et la synthèse le dit.

### Sources, et date de lecture de leurs conditions

| Source | Requête | Conditions / robots.txt | Lu le |
|---|---|---|---|
| Libravatar | `GET /avatar/{sha256}?d=404`, redirection non suivie | page de l’API (<https://wiki.libravatar.org/api/>) : pas de conditions ni de limite indiquées ; `robots.txt` absent (404) | 2026-11-17 |
| GitHub | `GET /search/users?q=…+in:email&per_page=3`, puis un `GET /users/{login}` | documentation de la recherche d’utilisateurs et Acceptable Use Policies ; 10 recherches par minute et 60 appels par heure, par adresse IP | 2026-11-17 |
| Google Public DNS | `GET /resolve?name=_avatars-sec._tcp.<domaine>&type=SRV&edns_client_subnet=0.0.0.0/0` | déjà utilisé par `dns_records` ; conditions de Google Public DNS non relues (aucune date de lecture notée, voir `dns_records/LEGAL.md`) | non relues (robots.txt de `dns.google` vérifié le 2026-11-09) |

### Règles de données personnelles

- **Base légale** : intérêt légitime (RGPD art. 6.1.f). Niveau PII : moyen
  (le module relie une adresse à une identité publiée).
- **GitHub** : aucun résultat sans le second appel, qui doit relire la même
  adresse dans le champ public `email` du profil. Sinon la synthèse dit
  « non confirmé, non affiché ». La recherche par adresse d’auteur de commit
  n’est **pas** faite (refusée, voir `DECISIONS.md` 56) : une adresse de
  commit est une métadonnée que l’on laisse échapper sans le vouloir.
- **Pseudo possible** : simple ligne de détail tirée de la partie locale,
  confiance 0,30 ; jamais une fiche, aucune recherche lancée. Non produit pour
  une adresse de fonction, un service d’alias, ni pour la forme
  « prénom.nom » hors webmail.
- **Serveur d’avatars du domaine** (SRV) : signalé, jamais contacté (son nom
  vient de la cible).
- Les résultats que donnent déjà `gravatar_profile`, `openpgp_key_lookup`,
  `dns_records` et `disposable_email` ne sont jamais répétés.

### Jamais fait

Formulaire d’inscription, de connexion ou de mot de passe oublié ; indices de
récupération masqués ; synchronisation de contacts ; sonde SMTP `RCPT TO` ou
API de « vérification » ; recherche de clé chez un fournisseur de messagerie
(test d’existence de compte) ; WKD sur le domaine de l’adresse ; recherche
par adresse dans une base de fuites.

### Source retirée

Le serveur de clés Mailvelope n’est plus interrogé depuis la version 1.1.0
(décision du propriétaire, 2026-12-13) : plus aucune recherche de clé OpenPGP,
et plus aucun champ `pgp_fingerprint`, `key_created` ou `name`.

### Limite connue de cette version (non vérifié à ce jour)

- **Aucun résultat positif n’a jamais été observé sur le réseau réel** pour
  Libravatar et GitHub. Deux essais réels ont eu lieu : le 2026-11-22 avec une
  adresse synthétique en `example.org` (les services ont répondu « rien »,
  comme attendu, et le module a rendu ses deux lignes hors ligne), puis le
  2026-12-10 avec la propre adresse d’un mainteneur (les sources ont été jointes
  et leurs réponses lues, sans blocage ni erreur ; rien de public pour cette
  adresse). La règle du projet (« un résultat réel par source vu par un
  mainteneur ») **n’est donc pas remplie**. Le module est livré avec cette
  réserve : la forme d’une réponse positive (avatar Libravatar en
  `200 image/*`, profil GitHub confirmé) n’est connue que par la documentation
  des services et par des réponses inventées dans les tests. Si un service
  répond autrement, le module ne rend rien pour cette source ; il ne peut pas
  rendre un faux résultat sans la confirmation prévue (adresse relue sur le
  profil GitHub).
- À faire par un mainteneur : un essai avec sa **propre** adresse, saisie à
  l’invite et écrite nulle part, si elle porte un avatar Libravatar ou un profil
  GitHub qui l’affiche (sinon aucun « trouvé » n’est vu).
- Les listes de `data/` (webmail, alias, fonctions) ont été écrites par
  COSINT sans vérification domaine par domaine.

## EN

This module shows what the owner of an e-mail address **published
themselves**, read-only and keyless. There is no clean way to ask many sites
"is there an account for this address": the only method uses their sign-up,
login or password-reset forms. This module does not do it; that stays in the
Holehe add-on, flagged intrusive.

- **Found** means the owner published it (a Libravatar avatar, a GitHub
  profile displaying this address).
- **Nothing found** means nothing was published on these services. It does
  **not** mean the address is unused, invalid or without accounts. The module
  cannot tell whether the mailbox exists.
- What leaves the computer: the SHA-256 hash of the address to Libravatar;
  the clear address to GitHub; the domain name only to Google Public DNS. The person searched receives nothing
  directly. To answer, Google asks the name servers of the address's domain
  (on a personal domain, the searched person's own or their host's): they see
  a question about `_avatars-sec._tcp.<domain>` coming from Google, not your
  IP address, because the query carries the documented parameter
  `edns_client_subnet=0.0.0.0/0` (effect as documented by Google, not checked
  on the real network).
- Requests leave from your own IP address, which the services contacted can
  see; for a sensitive investigation, turn on a VPN first. A VPN hides the IP
  address, not the searched address.
- A GitHub account is returned only when a second call reads the same address
  in the profile's public `email` field. Commit-author search is not performed.
- Removed in version 1.1.0: the Mailvelope key server (owner's decision,
  2026-12-13). No OpenPGP key lookup any more.
- The "possible username" is a low-confidence detail line derived from the
  local part; no card, no automatic search.
- Legal basis: legitimate interest (GDPR art. 6.1.f). PII level: medium.

### Known limit of this version

**No positive result has ever been observed on the real network** for
Libravatar or GitHub. There were two real runs: on 2026-11-22 with a synthetic
`example.org` address (the services answered "nothing", as expected), then on
2026-12-10 with a maintainer's **own** address (the sources were reached and
their answers read, with no block or error; nothing public for that address).
The project rule "one real hit per source seen by a maintainer" is therefore
**not met**. The module ships with that reservation: the shape of a positive
answer is known only from each service's documentation and from invented bodies
in the tests. If a service answers differently, the module returns nothing for
that source. Still to do by a maintainer: one run with their **own** address,
typed at a prompt and written nowhere, if it has a Libravatar avatar or a
GitHub profile displaying it (otherwise no hit is seen).
