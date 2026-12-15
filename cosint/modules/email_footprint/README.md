# Empreinte publique d’une adresse e-mail (`email_footprint`)

> Module par défaut COSINT 2.0 — kind `email`, cible `email`, tier `bundled`.
> Nom anglais (spécification) : « E-mail public footprint ».

## Ce qu’il fait

À partir d’une adresse e-mail, le module rend un court rapport de ce que son
titulaire a **publié lui-même**, et uniquement les signaux qu’aucun autre
module ne donne. Il fait partie de « lancer tous les modules » : quelques
secondes, quatre requêtes au plus.

Il ne dit **pas** sur quels sites un compte existe, ni si la boîte existe, ni
si l’adresse figure dans une fuite. Pour la plupart des adresses de webmail
privées, il rendra l’analyse hors ligne et « 0 réponse ».

## Sources (dans cet ordre)

| # | Source | Ce qui part | Résultat |
|---|---|---|---|
| A | Analyse hors ligne | rien | `email_provider_class`, `role_address`, `canonical_address`, `alias_service` |
| G | Partie locale | rien | `possible_username` (détail, jamais une fiche) |
| B | `GET https://seccdn.libravatar.org/avatar/{sha256}?d=404`, redirection **non suivie** | empreinte SHA-256 | `avatar_url` sur un `200 image/*` seulement. `302` (Libravatar passe la main à Gravatar) ou `404` = rien |
| E | `GET https://api.github.com/search/users?q=…+in:email&per_page=3`, puis **un** `GET /users/{login}` | adresse en clair | `profile_url` et `username`, seulement si le second appel relit la même adresse dans `email` |
| C | `GET https://dns.google/resolve?name=_avatars-sec._tcp.<domaine>&type=SRV&edns_client_subnet=0.0.0.0/0` | le domaine. Google interroge à son tour les serveurs de noms de ce domaine (ceux de la personne, pour un domaine personnel) : ils voient la question venir de Google, sans aucune partie de votre adresse IP (`edns_client_subnet=0.0.0.0/0`) | `avatar_server` (hôte:port). Ce serveur n’est jamais contacté |
| — | Synthèse | — | `lookup_summary`, datée, rendue en dernier |

5 s par requête ; aucune source n’est commencée après 22 s ; aucune
redirection n’est suivie ; aucune requête hors de `scope.domains`.

## Champs renvoyés

| Champ | Valeur | Confiance | Détail de la confiance (`confidence_breakdown`) | Base |
|---|---|---|---|---|
| `email_provider_class` | `webmail grand public`, `service d’alias ou de relais`, `enseignement` | 0.90 | `list_match` ou `domain_suffix_rule` | métadonnée technique |
| `email_provider_class` | `domaine d’entreprise ou personnel` (absent des listes : une déduction) | 0.50 | `absent_from_lists` | métadonnée technique |
| `alias_service` | « <service> — adresse de transfert, pas la boîte de la personne » | 0.90 | `list_match` | métadonnée technique |
| `role_address` | la fonction (`contact`, `postmaster`…) | 0.90 | `list_match` | métadonnée technique |
| `canonical_address` | forme canonique, seulement si elle diffère de l’adresse saisie | 0.90 | `documented_provider_rule` | métadonnée technique |
| `possible_username` | partie locale sans `+suffixe` | 0.30 | `derived_from_local_part` | métadonnée technique |
| `avatar_url` | adresse de l’image Libravatar | 0.85 | `http_200_no_redirect` 0.50 + `image_content` 0.35 | donnée publiée |
| `profile_url`, `username` | profil GitHub confirmé | 0.90 | `search_match` 0.30 + `profile_shows_same_address` 0.60 | donnée publiée |
| `avatar_server` | `hôte:port` du serveur d’avatars du domaine | 0.90 | `srv_record` | métadonnée technique |
| `lookup_summary` | « 2026-11-17 14:02 UTC — 3 sources interrogées · 1 réponse · 1 ignorée (quota GitHub) » | 0.50 | — | métadonnée technique |

Écart assumé avec la spécification : le type « domaine d’entreprise ou
personnel » est rendu à 0.50 et non 0.90, parce qu’il vient de l’**absence**
du domaine dans les listes, pas d’une correspondance.

## Règles

- **Pseudo possible** : seulement si la partie locale n’est ni une fonction,
  ni sur un domaine d’alias, fait 5 à 30 caractères et a la forme d’un pseudo.
  Jamais pour « prénom.nom » hors webmail.
- **Domaine avec ß, ς, ZWJ ou ZWNJ** (limite connue) : l’adresse est cherchée,
  par toutes les sources, sous sa forme IDNA 2003 ; la recherche peut donc
  porter sur un autre domaine que celui saisi.
- **GitHub** : quota par adresse IP (10 recherches par minute, 60 appels par
  heure partagés avec `github_profile`, qui lit aussi les comptes sociaux
  liés quand le profil existe, et avec `avatar_owner_lookup`). Un `403` /
  `429` avec `X-RateLimit-Remaining: 0`,
  avec un en-tête `Retry-After` ou un message JSON « rate limit » (limite
  secondaire) est un quota, lu avant le détecteur de blocage : la source est ignorée, la
  recherche continue. Sans confirmation : « non confirmé, non affiché ».
- Une source en `429`, en quota, refusée par `robots.txt` ou illisible est
  ignorée et nommée dans la synthèse. `BlockedByTarget` seulement si toutes
  les sources interrogées sont bloquées, après les résultats hors ligne.
- Une chaîne qui n’est pas une adresse (pas d’arobase, plusieurs, espace,
  plus de 254 caractères) est refusée par `accepts_target` : zéro requête.

## Données embarquées (`data/`, écrites par COSINT, MIT)

| Fichier | Contenu |
|---|---|
| `webmail_domains.txt` | grands fournisseurs de boîtes grand public (correspondance exacte) |
| `alias_domains.txt` | `domaine;service` des services d’alias ou de relais (domaine et sous-domaines) |
| `role_local_parts.txt` | parties locales de fonction |
| `canonical_rules.json` | règles de forme canonique ; chacune porte l’adresse de la documentation du fournisseur (`doc_url`), sans quoi elle n’est pas appliquée. v1 : Gmail (`gmail.com`) |

Ces fichiers entrent dans l’empreinte du module (`data/**`).

## Limite connue de cette version

Aucun résultat positif de Libravatar ou GitHub n’a été observé sur le réseau
réel. Deux essais réels ont eu lieu :

- le 2026-11-22, avec une adresse synthétique en `example.org` : les services
  ont répondu « rien » ;
- le 2026-12-10, avec la propre adresse d’un mainteneur, écrite nulle part dans
  ce dépôt : les sources (dont Libravatar, GitHub et Google Public DNS) ont été
  jointes et leurs réponses lues, sans blocage, quota ni erreur ; rien de public
  n’a été trouvé pour cette adresse.

La règle « un résultat réel par source vu par un mainteneur » n’est donc pas
remplie ; le détail est dans `LEGAL.md`. Les réponses positives ne sont
couvertes que par des corps inventés dans les tests.

## Sonde (`cosint module probe`)

La valeur `cosint_probe` est envoyée telle quelle : pas d’analyse hors ligne,
pas de requête DNS, pas de synthèse.

- `fixtures/hit.json` (+ `hit.meta.json` : `200`, `image/png`) → la source B
  rend `avatar_url`.
- `fixtures/miss.json` (`404`) → zéro résultat.
- `fixtures/blocked.html` (`403` + en-têtes de défi) → toutes les sources
  bloquées → `BlockedByTarget`.

Tous les corps sont inventés ; aucune fixture n’est la copie d’une page réelle.

## Tests

    python -m pytest modules/email_footprint -q
    python -m cli.cosint module lint modules/email_footprint --format json
    python -m cli.cosint module probe modules/email_footprint
