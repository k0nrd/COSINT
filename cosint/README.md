# cosint — système de modules OSINT portable (v0.4.1)

Moteur OSINT modulaire piloté par l'application COSINT (Electron) ou en
ligne de commande : engine + SDK + registry + linter + harness de test +
CLI, autonome.

> **Sécurité — à lire.** Le linter est une **barrière d'hygiène, pas un bac
> à sable**. Il refuse les imports et appels dangereux évidents (subprocess,
> eval/exec, importlib, ctypes, alias et appels dynamiques…), mais un module
> reste **du code Python de confiance exécuté avec vos droits**.
> L'application Electron lance le moteur dans un processus `python` séparé ;
> n'installez que des modules dont vous avez relu le code.

---

## 0. Installation

```bash
cd cosint
python -m venv .venv && .venv/Scripts/activate   # Windows (sinon: source .venv/bin/activate)
pip install -e ".[dev]"                           # ou, épinglé : voir « Dépendances »
cosint --version                                  # -> cosint 0.4.1
cosint module list
cosint lookup --target gargron --kind username --modules mastodon_profile
```

Sans installation du paquet (dépendances seules) : `python -m cli.cosint …`
avec `cwd = cosint/` ou `PYTHONPATH=<chemin>/cosint`. Le dossier
`modules/` embarqué est résolu depuis le paquet, **jamais depuis le
répertoire courant**.

Le seul import stable pour un module tiers est `core.sdk`.

---

## 1. Contenu

```
cosint/
├── core/
│   ├── __init__.py          # __version__ = "0.4.1", User-Agent
│   ├── sdk/                 # SURFACE PUBLIQUE — importée par les modules
│   │   ├── __init__.py      # BaseModule, Context, Finding, Blocked, ...
│   │   └── testing.py       # harness hors ligne (httpx.MockTransport) + sondes fixtures
│   ├── module_base.py       # BaseModule + Context + Finding (interne)
│   ├── manifest_schema.py   # pydantic ModuleManifest
│   ├── registry.py          # découverte (--modules-dir) + gate + tiers + chargement
│   ├── linter.py            # barrière d'hygiène AST (tous les .py du module)
│   ├── probe.py             # pipeline d'admission (manifest, lint, signature, fixtures)
│   ├── engine.py            # orchestrateur : threads, timeout réel, statuts
│   ├── http.py              # ScopedHttpClient : scope, redirections, IP privées, robots
│   └── correlation.py       # regroupement des Findings
├── cli/
│   ├── cosint.py            # entrée CLI (lookup, module list/new/lint/probe, market index)
│   ├── scaffold.py          # générateur `module new` (string.Template)
│   └── templates/module_scaffold/   # gabarits .tmpl
├── modules/                 # 15 modules livrés (tier bundled, voir § 1 bis)
│   ├── mastodon_profile/    # module de référence (API publique JSON)
│   └── …/                   # manifest.yaml, module.py, LEGAL.md, README.md, fixtures/, tests/
├── tests/                   # tests pytest du moteur et du contrat CLI
├── MODULE_SDK.md            # contrat module (lire « État réel » en tête)
├── COSINT_V2.md, CONTRIBUTING.md, CHANGELOG.md
├── pyproject.toml, requirements.txt, requirements.lock.txt, config.yaml.example
└── README.md
```

---

## 1 bis. Modules livrés

Quinze modules, tous en tier `bundled`, sans clé d'API, `robots.txt` respecté (seule exception
documentée : `gravatar_profile`, voir `legal.robots_exceptions` de son manifeste et
`DECISIONS.md` v2.0 § 5). Aucun ne renvoie de mot de passe ni d'identifiant de connexion,
et aucun n'utilise un formulaire d'inscription, de connexion ou de mot de passe oublié.
Détails, quotas et exemples : `modules/<slug>/README.md` et `docs/MODULES.fr.md` à la
racine du dépôt.

| Slug | Kind / targets | Source | Réseau |
|---|---|---|---|
| `mastodon_profile` | social / username, social | mastodon.social `/api/v1/accounts/lookup` | oui |
| `github_profile` (1.1.0) | username / username | api.github.com `/users/{login}`, puis `/users/{login}/social_accounts` si le profil existe (60 req/h/IP ; comptes sociaux liés, repris de l'ancien module du Market) | oui (2 requêtes au plus) |
| `keybase_profile` | username / username | keybase.io `user/lookup` | oui |
| `devto_profile` | username / username | dev.to `/api/users/by_username` | oui |
| `username_sites` | username / username | 151 sites publics, règles de détection du jeu de données WhatsMyName (`data/`, CC BY-SA 4.0, voir § 7) ; liste dans `modules/username_sites/SITES.md` | oui — **à la demande seulement** |
| `bluesky_profile` | social / social, username | public.api.bsky.app `getProfile` | oui |
| `gravatar_profile` | email / email | api.gravatar.com v3 + gravatar.com/avatar (empreinte SHA-256 seulement, 100 req/h) | oui |
| `email_footprint` | email / email | seccdn.libravatar.org (empreinte SHA-256), api.github.com (recherche + confirmation), dns.google ; analyse hors ligne du type d'adresse | oui (4 requêtes au plus) |
| `disposable_email` | email / email, domain | liste CC0 embarquée (`data/`) | **non** (`offline: true`) |
| `dns_records` (1.1.0) | domain / domain, email | dns.google `/resolve` : A, AAAA, MX, NS, TXT, DMARC ; sur un domaine aussi CAA, SOA, DS, HTTPS, MTA-STS, TLS-RPT, BIMI et le nom inverse de 2 adresses (repris de l'ancien module du Market) | oui (15 requêtes au plus ; 3 pour un e-mail) |
| `rdap_domain` | domain / domain | rdap.org + 6 registres RDAP | oui |
| `phone_parse` (1.1.0) | phone / phone | bibliothèque `phonenumbers` + plan de numérotation français de l'ARCEP embarqué (`data/`, Licence Ouverte 1.0) | **non** (`offline: true`) |
| `hibp_breach_catalog` | breach / breach, domain | haveibeenpwned.com API v3 sans clé (catalogue, pas de recherche par e-mail) | oui |
| `avatar_owner_lookup` | image / image | api.github.com `/user/{id}`, mastodon.social `/api/v1/accounts/{id}` | oui |
| `wayback_snapshots` | meta / meta, domain | archive.org `/wayback/available` + CDX web.archive.org | oui |

Les modules hors ligne déclarent `github.com` comme hôte de remplacement (le schéma
exige au moins un domaine) et `offline: true` : le linter refuse alors toute référence à
`ctx.http_session` dans leur code (règle A070).

Dans l'application, `username_sites` n'est **jamais** lancé par « Tous les modules
compatibles » (la règle est côté application, `EXPLICIT_ONLY_MODULES` dans
`src/shared/cosintModules.ts` ; en ligne de commande, `--modules all` l'inclut) : il part
seulement quand l'utilisateur le choisit, une recherche à la fois (jusqu'à 3 requêtes par
site : robots.txt, la page, et une contre-vérification avec un nom tiré au hasard quand le
site répond oui). Il s'arrête de lui-même à 54 s, dans le budget de 60 s du module. Durée
mesurée deux fois le 2026-11-22 par la ligne de commande : 8 s et 18 s pour les 158 sites
de la liste d'alors (316 et 324 requêtes ; la liste en compte 151 depuis la relecture finale). Rien n'a été mesuré depuis l'application elle-même.

**Deux défauts du client HTTP (`core/http.py`) constatés lors de ces essais, corrigés le
2026-11-22 :** (1) le client renvoyait à un hôte, pendant la même recherche, le cookie que
cet hôte venait de déposer (39 requêtes sur 316 lors d'une recherche `username_sites`) :
il ne retient plus aucun cookie (tests hors ligne) ; (2) une requête qui avait attendu 5 s
dans le seau de débit reprenait une connexion que le serveur venait de fermer
(`www.idref.fr` échouait ainsi à chaque recherche de `person_name_search`) : une connexion
inactive est maintenant abandonnée après 1 s. Ce second correctif n'a pas été réessayé sur
le réseau réel.

Les modules facultatifs du Market vivent à part, dans `market/` (13 modules, tier `local`,
jamais lus par le moteur tant qu'ils ne sont pas installés) : voir `docs/MARKET.fr.md`.

---

## 2. Contrat CLI (utilisé par l'application)

Référence côté application : `src/shared/cosintModules.ts`.

```
cosint --version
  -> cosint <version>

cosint module list --format json [--modules-dir D]...
  -> {"cosint_version": "0.4.1", "modules": [{slug, name, version, kind, targets,
      trust_tier, state: "declared"|"refused", path, description, author, license,
      domains, domains_total, opsec_notice?, offline?,
      issues: [{code, severity, message, file?, line?}]}]}
     domains_total : nombre réel d'hôtes (la liste `domains` peut être coupée) ;
     opsec_notice / offline : écrits seulement quand ils valent vrai.

cosint lookup --target=<v> --kind <k> --modules <a,b|all> --format json \
              --out <fichier.json> [--modules-dir D]... [--timeout 90]
  -> rapport écrit atomiquement dans le fichier ; stdout vide ;
     stderr : « [cosint] <slug>: <status> » + logs

cosint module new <slug> --kind <k> --targets k1,k2 --name "<nom>" --author "<auteur>" \
              --contact <url|email> --url-template "https://site.tld/{target}" \
              --dest <dossier> --format json --no-input
  -> {"ok": true, "slug": "...", "path": "..."} | {"ok": false, "error": "..."}

cosint module lint <dossier-module> --format json
  -> {"ok": bool, "issues": [...], "manifest": {slug, name, version, kind,
      trust_tier, author, domains} | null}
     author : le nom seul ; manifest vaut null s'il est illisible ou invalide.

cosint module probe <slug|dossier> [--format json] [--modules-dir D]...

cosint market index [--market-dir D] [--bundled-dir D] [--check]
  -> écrit market/index.json ; --check : n'écrit rien, code 1 s'il diffère
     (commande de dépôt, que l'application ne lance pas)
```

Des commandes de l'ancien projet encore citées dans `MODULE_SDK.md`
(`universal-lookup module dev`, `check`, `doctor`…) n'existent pas : voir la
table de son § 0 bis.

- `--modules-dir` est répétable ; sans lui, le dossier `modules/` du paquet.
  `UNIVERSAL_LOOKUP_MODULES_PATH` est ajouté dans tous les cas.
- Les modules refusés au contrôle sont **listés** (`state: "refused"`) avec
  leurs problèmes ; les dossiers sans `manifest.yaml` sont ignorés.
- Pendant `lookup`, `print()` des modules part sur stderr ; stdout/stderr
  sont forcés en UTF-8.
- Codes de sortie : `0` exécuté (même sans résultat), `1` aucun module
  éligible / erreur d'usage / échec lint-probe-génération-index, `2` tous
  bloqués, `3` tous en erreur (timeout inclus).

---

## 3. Créer un module en 60 secondes

```bash
cosint module new mon_site --kind username --targets username,social \
       --name "Mon site" --author "Alice" --contact https://mon-site.tld/abuse \
       --url-template "https://mon-site.tld/@{target}" --dest ./mes-modules --no-input
cosint module lint  ./mes-modules/mon_site
cosint module probe mon_site --modules-dir ./mes-modules     # fixtures hors ligne
pytest ./mes-modules/mon_site/tests                          # tests hors ligne
cosint lookup --target alice --modules mon_site --modules-dir ./mes-modules
```

Le module généré vérifie l'existence d'un profil public : GET sur le
gabarit (cible encodée), `200` sur la même page → `Finding` `profile_url`
(confiance 0,7), `404/410` → rien, page de challenge → `Blocked`,
`429` → `TransientError`.

### Contrat minimal

- Un dossier `<slug>/` avec `manifest.yaml`, `module.py`, `LEGAL.md`.
- Importer uniquement depuis `core.sdk`.
- Réseau uniquement via `ctx.http_session` (scope, robots.txt, débit,
  redirections et IP vérifiés par le moteur).
- `run()` produit des `Finding` ; `confidence > 0.5` exige un
  `confidence_breakdown`.
- Aucun retry / sleep / changement d'User-Agent côté module.
- `opsec_notice: true` dans le manifeste dès que le module contacte 10 hôtes ou plus
  (obligatoire) ou envoie une valeur qui identifie une personne à plusieurs services ;
  `offline: true` s'il n'envoie rien. Détail : `MODULE_SDK.md` § 3.2 bis.

---

## 4. Dépendances

```
httpx>=0.27           # ScopedHttpClient
pydantic[email]>=2.5  # ModuleManifest
pyyaml>=6.0           # manifestes (SafeLoader uniquement)
beautifulsoup4>=4.12  # parsing HTML pour les modules
phonenumbers>=9.0.43,<10  # module phone_parse (Apache-2.0, pur Python)
```

`phonenumbers` est nouveau en 0.4.0 : après une mise à jour, réinstallez les
dépendances (`pip install -r requirements.txt`, ou dans l'application **Préparer
l'environnement Python**), sinon `phone_parse` répond `degraded`.

### Verrou à empreintes (`requirements.lock.txt`)

`requirements.txt` donne les bornes ; `requirements.lock.txt` en est la résolution
**épinglée** (17 paquets, chacun avec ses SHA-256 ; `soupsieve` y figure deux fois, une version
par plage de Python). C'est ce verrou, et lui seul, que
l'application installe dans son environnement géré :

```bash
python -m pip install --require-hashes --no-deps --only-binary=:all: --isolated -r requirements.lock.txt
```

L'application relit le fichier, n'y accepte que des lignes `nom==version --hash=sha256:…`
(ni option pip, ni URL, ni chemin) et refuse de préparer l'environnement s'il manque ou
s'il est invalide : il n'y a pas de repli sur une installation non épinglée. La CI
installe le moteur de la même façon pour son test bout en bout.

Conséquence : la préparation exige **Python 3.11 à 3.14** (PyYAML et pydantic-core
n'ont pas encore de roues pour 3.15). Pour relever la borne, régénérez le verrou une
fois ces roues publiées.

Régénération (après toute modification de `requirements.txt`), depuis la racine du dépôt :

```bash
uv pip compile cosint/requirements.txt --upgrade --universal --generate-hashes --python-version 3.11 --no-header --no-annotate -o cosint/requirements.lock.txt
```

Sans `--upgrade`, uv reprend les versions déjà épinglées dans le fichier de sortie : le verrou
ne se rafraîchirait pas.

`tests/cosintCli.test.ts` vérifie que le verrou livré est bien formé et couvre chaque
paquet de `requirements.txt`.

Optionnel : `dev` (`pytest`).

---

## 5. Trust tiers

| Tier | Réalité v0.4.1 |
|---|---|
| `bundled` | accordé **uniquement par l'emplacement** : le manifeste le déclare **et** le module se trouve réellement dans le dossier `modules/` du paquet (chemin résolu et chemin trouvé au parcours ; liens symboliques et jonctions n'accordent rien). Seul ce tier permet `robots_override` et plus de 50 domaines. Ailleurs : ramené à `local` (`W010`) et revalidé comme tel |
| `community_signed`, `community` | aucune vérification de signature n'existe : ramenés à `local` (`W010`) ; une signature n'accorde jamais `bundled` |
| `local` | tier effectif de tout module hors du dossier livré |

Le tier `offensive` a été retiré : un manifeste qui le déclare, ou qui porte
`offensive_profile`, est refusé au contrôle (`L003`).

---

## 6. Tests

```bash
pip install -e ".[dev]"
pytest            # tests/ (moteur, CLI, linter, http, scaffold) + modules/*/tests, hors ligne
cosint module probe <slug>   # sondes fixtures (hit, miss, blocked, soft_404)
```

Pour un module hors ligne (`offline: true`, comme `disposable_email` et `phone_parse`),
`module probe` ne rejoue que `miss`, sans fichier de fixture exigé : `hit`, `blocked` et
`soft_404` dépendent d'une réponse HTTP qu'il ne lit jamais. « probe OK » ne prouve donc
pas qu'il trouve quoi que ce soit : ses tests couvrent les cas positifs.

La sonde lance toujours la valeur fixe `cosint_probe` : un module à entrée stricte doit la
laisser passer dans `run()` (voir `MODULE_SDK.md` § 5.3). `github_profile` (le `_` est
interdit dans un login GitHub) et `avatar_owner_lookup` (pas une URL d'avatar) le font, et
passent leurs quatre sondes. L'admission (`module list`, `lookup`) ne lance pas ces sondes.

---

## 7. Licence

Le code du moteur et des modules est sous licence MIT. Les modules ont leur propre
`LEGAL.md`.

**Exception : certaines données livrées ne sont pas sous la licence du code.** Elles
gardent la licence de leur éditeur, avec leur attribution à côté du fichier :

| Données | Emplacement | Licence |
|---|---|---|
| Règles de détection de sites (jeu de données WhatsMyName, livré sans modification) et la sélection `overrides.json` | `modules/username_sites/data/` (+ `SITES.md` et la liste d'hôtes du manifeste, qui en sont des extraits) | Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0) — `data/NOTICE.md`, `data/LICENSE-CC-BY-SA-4.0.txt` |
| Plan de numérotation français (ARCEP, fichiers des 2026-11-06 et 2026-11-13) | `modules/phone_parse/data/` | Licence Ouverte / Open Licence 1.0 — `data/NOTICE.md` |
| Liste de domaines d'e-mails jetables | `modules/disposable_email/data/` | CC0 1.0 |
| Plages d'adresses IP publiées par cinq fournisseurs | `market/ip_network_report/data/ranges/` | conditions de réutilisation non lues, voir le `LEGAL.md` du module |

Liste complète et textes d'attribution : `THIRD_PARTY.md` à la racine du dépôt.
