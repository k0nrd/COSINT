# cosint v2 — Engine modulaire + SDK universel + modules puissants

> **Du monolithe `fiverr_osint.py` a un framework OSINT modulaire.**
> cosint v2 expose une couche SDK qui permet a n'importe quel contributeur
> de livrer un module de lookup qui sera decouvert et execute par
> l'engine, sans modifier le framework. Un module livre a la base
> (`username_fanout`, 664 sites) et un adaptateur tier OFFENSIVE
> (`fiverr_profile`) demontrent les deux extremes du perimetre.

> **Document historique (etat v0.2).** Il decrit la conception d'origine, pas
> le moteur livre aujourd'hui (cosint 0.4.1). A savoir avant de lire :
>
> - `username_fanout` et `fiverr_profile` n'existent plus dans `modules/`. La
>   recherche d'un pseudo sur de nombreux sites est faite par le module
>   `username_sites` (151 sites : 158 valides un par un le 2026-11-22, 7 retires
>   par la relecture finale ; liste dans
>   `modules/username_sites/SITES.md`), lance uniquement a la demande.
> - **Licence des donnees de sites.** Le jeu de donnees utilise par
>   `username_sites` est sous **Creative Commons Attribution-ShareAlike 4.0
>   (CC BY-SA 4.0)**. Les premieres versions de ce document indiquaient une
>   autre licence : c'etait une erreur. Le fichier est livre sans modification
>   dans `modules/username_sites/data/`, avec le texte de la licence et
>   l'attribution (`NOTICE.md`) ; voir aussi `THIRD_PARTY.md` a la racine du
>   depot. Le code du moteur et des modules reste sous sa propre licence.
> - Le module `email_presence` de la feuille de route (§7) est **abandonne** :
>   il reposait sur les formulaires « mot de passe oublie », technique
>   intrusive que les modules natifs s'interdisent (voir `DECISIONS.md`,
>   section « Modules universels »).
> - Etat reel des modules livres : `README.md` de ce dossier et
>   `docs/MODULES.fr.md`.
> - Le tier OFFENSIVE decrit aux §3.2, §4 et §8, l'option `--include-offensive`
>   et l'extra `cosint[offensive]` **n'existent plus** : un manifeste qui declare
>   ce tier est refuse.

---

## 0. Quickstart

```bash
pip install -e .                                        # installe cosint
cosint module list                                      # liste les modules decouverts
cosint lookup --target johndoe                          # kind auto-detecte = username
cosint lookup --target jane@example.com --format json   # --kind auto -> email
cosint lookup --target johndoe --include-offensive      # active fiverr_profile (prompt)
cosint module new mon_site --kind social \
       --author "Olivia <o@example.org>" --contact https://example.org/abuse
```

---

## 1. Architecture

```
cosint/
├── core/
│   ├── module_base.py      # BaseModule + Context + Finding + exceptions (D01..D27)
│   ├── manifest_schema.py  # pydantic ModuleManifest v2 (strict, extra='forbid')
│   ├── registry.py         # discovery 3-passes + lazy load + trust tiers + OFFENSIVE
│   ├── linter.py           # AST denylist + manifest gates (phase 2 admission)
│   ├── probe.py            # sandbox probe (phase 4 admission)
│   ├── engine.py           # orchestrateur v2 (filtre par kind, filtre offensive)
│   ├── http.py             # ScopedHttpClient + robots + token bucket
│   ├── correlation.py      # merge Findings cross-module, segregation tier offensive
│   └── report_badges.py    # badges rapport
├── cli/
│   ├── cosint.py           # entry point (lookup, module list/new/lint/probe)
│   ├── scaffold.py         # generateur 'cosint module new' (string.Template)
│   └── templates/module_scaffold/  # gabarits .tmpl
├── modules/
│   ├── username_fanout/    # BUNDLED : 664 sites WhatsMyName, PoC puissant
│   ├── fiverr_profile/     # OFFENSIVE : adaptateur sur fiverr_osint.py
│   └── mastodon_profile/   # LOCAL : connecteur de reference de la passe 1
├── data/
│   └── whatsmyname.json    # dataset 664 sites, licence CC BY-SA 4.0 (historique)
├── fiverr_osint.py         # script standalone v4.1 (hors SDK, wrappe en offensive)
├── stealth.py              # offensif, utilise par fiverr_osint
├── tempmail.py             # offensif, utilise par fiverr_osint
├── requirements.txt
├── pyproject.toml
├── config.yaml.example
├── MODULE_SDK.md           # contrat universel de creation (addendum)
├── CONTRIBUTING.md
├── CHANGELOG.md
└── COSINT_V2.md            # ce document
```

### Flux d'un `cosint lookup`

```
  cli/cosint.py main()
    -> auto_detect_kind(target.value)
    -> confirm_offensive(auto_yes) si --include-offensive
    -> Registry.discover_modules()
       phase 1 : parse manifest.yaml (SafeLoader + pydantic)
       phase 2 : lint statique AST (denylist)
       phase 3 : signature ed25519 si presente
       phase 4 : probe runtime (fixtures hit/miss/blocked)
    -> Engine.run(target, modules=...)
       pour chaque module eligible (filtre kind + filtre offensive) :
         Registry.load_module()     (lazy import, isolated sys.path)
         Build Context (http_session scope-gated, bucket, cache namespace)
         with module as m:
           m.setup(ctx)
           m.probe(ctx)
           for f in m.run(target, ctx):
             f.stamped(source=slug@version)    -> ModuleOutcome.findings
         capture Blocked / Degraded / Fatal individuellement
    -> correlate_findings(outcomes)
    -> render (markdown | json)
```

---

## 2. SDK : contrat universel de module

Le contrat complet est dans [`MODULE_SDK.md`](./MODULE_SDK.md). Points cles :

- **Un module = un dossier** sous `modules/<slug>/` avec a minima
  `manifest.yaml`, `module.py`, `LEGAL.md`.
- **Manifest valide par pydantic strict** (`ModuleManifest`) :
  - `api_version`, `slug`, `version`, `kind`, `license`, `author`, `targets`,
    `scope`, `rate`, `legal_notice` (fr+en), `data_sources`,
    `captcha_detection`, `robots_policy`, `pii_handling`, `pii_level`,
    `confidence_calibration`, `dependencies`, `python_requires`,
    `blocked_signals`, `probe.fixtures`, `trust_tier`.
- **Pipeline d'admission** (pre-import, strict) :
  1. parse YAML `SafeLoader` + pydantic model_validate
  2. lint AST (denylist `pickle`, `eval`, `exec`, `os.system`, `subprocess.*`,
     `requests`/`httpx`/`socket`/`urllib.request` *pour les tiers defensifs*)
  3. signature ed25519 si declaree (`community_signed`)
  4. probe runtime dans un subprocess sandbox contre fixtures
- **BaseModule context manager** avec hooks `setup()`, `probe()`,
  `run(target, ctx) -> Iterator[Finding]`, `on_blocked()`, `teardown()`,
  `selftest()`.
- **Finding frozen** (D16, D21) : confidence in [0,1], breakdown obligatoire
  si confidence > 0.5, source regex `slug@semver`, fetched_at tz-aware,
  raw_evidence SHA256-16, rgpd_basis dans enum ferme.

### Creer un module en 5 etapes

```bash
# 1. Scaffold
cosint module new mon_site --kind social \
       --author "Olivia <o@example.org>" --contact https://example.org/abuse

# 2. Editer modules/mon_site/manifest.yaml + module.py
#    (templates pre-remplis, TODO marques)

# 3. Lint statique
cosint module lint modules/mon_site/

# 4. Probe runtime (verifie que fixtures passent)
cosint module probe mon_site

# 5. Test end-to-end
cosint lookup --target some_target --modules mon_site
```

---

## 3. Modules livres a la base

### 3.1 `username_fanout` (BUNDLED, defensif)

> Module retire. Remplace par `username_sites` (voir l'encadre en tete de
> document). Le texte ci-dessous est conserve pour l'historique.

**Valeur** : fan-out sur **664 sites publics** issus de la base WhatsMyName
(licence CC BY-SA 4.0). Fonction comparable a celle de Sherlock / Maigret,
avec garde-fous engine integres (robots.txt strict, rate per-host,
scope allowlist, badges).

- `kind: username`
- `rate: 1.0 req/s per domain, burst 3`
- Detection via `e_code` + `e_string` du JSON WhatsMyName
- Calibration confidence : 0.92 (strong) / 0.65 (code seul) / 0.75 (string seul)
- Arret global si >=50% des sites repondent CAPTCHA/Cloudflare (symptome
  blocage reseau global)
- Un Finding par site positif, `field=account_url`

### 3.2 `fiverr_profile` (OFFENSIVE, adaptateur)

**Valeur** : extraction detaillee d'un profil Fiverr via l'adaptateur sur
`fiverr_osint.py` (deja present dans le repo). Utilise JA3 TLS spoofing,
headless browser, creation auto-account via tempmail. **Jamais execute
par defaut** — seulement avec `--include-offensive` + prompt interactif
confirme.

- `kind: social, trust_tier: offensive`
- `offensive_profile.bypass_methods: ja3_spoofing, headless_browser, auto_account, ua_spoofing, cookie_rotation`
- Mapping status `fiverr_osint` :
  - `ok` -> Finding `account_url` (0.95) + aux Findings
  - `private_or_deactivated` -> `account_private` (0.40)
  - `blocked` -> `raise BlockedByTarget(CLOUDFLARE)`
- `setup()` leve `ConfigMissingError` sans `offensive_consent_token`
- Badge visible dans tous les rapports : `[offensive / bypass: ...]`

### 3.3 `mastodon_profile` (LOCAL, connecteur de reference)

Connecteur simple issu de la passe 1 du SDK, montre le pattern minimal.

---

## 4. Tier OFFENSIVE : perimetre et garde-fous

### Pourquoi un tier offensive dans un framework defensif ?

Parce que `fiverr_osint.py` existe deja dans le repo avec un use-case reel
(script standalone v4.1 pour un besoin specifique) et que son retrait pur
casse l'historique. Le tier OFFENSIVE est le compromis maintenable :
l'adaptateur rend le script utilisable depuis le SDK mais **isole par
construction** du reste.

### Gates obligatoires

| Garde-fou | Implementation | D-rule |
|---|---|---|
| Opt-in explicite | CLI `--include-offensive` + prompt [y/N] + token | D04 |
| Consent token | `ctx.config["offensive_consent_token"]` require() sinon ConfigMissingError | D06 |
| Filtre engine | `Engine(allow_offensive=False)` par defaut, skip + log | D19 |
| Badge visible | `source=slug@version [offensive]`, propage dans Finding + Entity | D21 |
| Cache isole | `cache.namespace(slug@version)`, pas de collision cross-tier | D14 |
| No cross-merge | `correlation.has_offensive_source: true` sur entites melees | D14 |
| No gate inheritance | Modules defensifs n'ont jamais acces a `offensive_http` | D23 |

### Limites toujours en vigueur (meme en offensive)

Le linter garde ses interdictions dures meme pour `trust_tier=offensive` :

- `pickle.loads`, `eval`, `exec`, `compile`, `__import__`, `ctypes.*`
- `os.system`, `subprocess.*` (sauf declaration explicite dans
  `manifest.dependencies` avec justification texte)
- `open()` en write-mode hors `ctx.workdir`
- Acces a `/etc`, `/root`, `~/.ssh`, variables env non-whitelistees

Un module qui tenterait un vrai "0day exploit" ou une attaque active serait
**refuse au lint**, offensive ou pas.

---

## 5. Comment utiliser

### Lookup simple (defensive)

```bash
cosint lookup --target johndoe
# -> kind auto-detecte = username
# -> execute username_fanout, 664 sites interrogees en parallele (16 threads)
# -> rapport markdown vers stdout
```

### Lookup avec filtrage modules

```bash
cosint lookup --target jane@example.com \
       --modules gravatar_profile,email_footprint \
       --format json --out report.json
```

### Lookup avec tier offensive

```bash
cosint lookup --target johndoe --include-offensive
# WARNING: --include-offensive active le tier OFFENSIVE.
# Modules concernes : fiverr_profile
# Methodes de bypass declarees : ja3_spoofing, headless_browser, auto_account
# Vous assumez la conformite legale. Continuer ? [y/N] y
# -> execute username_fanout + fiverr_profile
# -> rapport avec section [OFFENSIVE / bypass: ...] visible
```

### Management modules

```bash
cosint module list              # tous les modules decouverts, tier, state
cosint module lint modules/mon_site/
cosint module probe username_fanout
cosint module new mon_module --kind username --author "..." --contact "..."
```

---

## 6. Compatibilite & versionnement

- `MODULE_API_VERSION = "1.0.0"` (semver major decoupled du framework version).
- Un manifest avec `api_version` de major different est **refuse a la
  decouverte** (log non-fatal). Fenetre support = `N` et `N-1`.
- Les bumps major du SDK sont annuels max. Les bumps minor/patch sont
  retro-compatibles.
- Les modules peuvent coexister en versions multiples :
  `cosint lookup --modules username_fanout@0.2.0`.

---

## 7. Roadmap

### v0.2 — ETAT ACTUEL (ce document)

- Engine orchestrator sync
- SDK avec tier OFFENSIVE
- `username_fanout` (664 sites) + `fiverr_profile` (adaptateur offensive)
- CLI unifiee `cosint lookup`, `cosint module ...`

### v0.3 (prochaine passe)

- ~~`email_presence` : 30 sites majeurs interroges par leur formulaire
  « mot de passe oublie »~~ — **abandonne**. Interroger un formulaire
  d'inscription, de connexion ou de reinitialisation est une technique
  intrusive (elle peut alerter la personne) : elle contredit la regle des
  modules natifs. Elle reste reservee a l'add-on Holehe, signale comme
  intrusif. Le module livre `email_footprint` ne lit que ce que le titulaire
  de l'adresse a publie lui-meme.
- `breach_hibp` : HIBP k-anonymity (SHA-1 partiel, zero email quitte la
  machine) + API v3 optionnelle
- `domain_recon` : crt.sh + python-whois + dnspython + favicon murmur3
- Cache SQLite persistant (remplace le in-memory v0.2)

### v0.4

- ~~`person_search` : nom+prenom cross-ref via Google Dorks + GitHub commits
  author + LinkedIn public preview~~ — **abandonne** sous cette forme (pages
  de resultats de moteurs de recherche, auteurs de commits et reseau a
  connexion : rien de cela n'est admis dans un module natif). La recherche par
  nom existe comme module facultatif du Market, `person_name_search` : huit
  sources publiques, des candidats seulement, jamais une identification.
- Auto-correlation cross-kind : "pseudo trouve sur 4 sites + email leak HIBP
  -> entite fusionnee"
- Rendu HTML mono-fichier

### v1.0

- API FastAPI locale (`cosint serve`)
- Signed modules via minisign (community_signed tier)
- Test coverage >= 80%
- Documentation utilisateur complete

---

## 8. Perimetre ethique

cosint v2 **par defaut** est un outil defensif :

- Donnees publiques uniquement (base RGPD `legitimate_interest`)
- robots.txt respecte, rate limits stricts, User-Agent identifiant
- Zero contournement de CAPTCHA/Cloudflare dans les modules defensifs
- Zero collecte de PII au-dela du minimum pour prouver une presence

Le tier OFFENSIVE existe comme **option assumee par l'utilisateur**, jamais
par defaut. L'engine peut etre compile sans acces au tier offensive via :

```bash
pip install cosint                      # defensif seul
pip install cosint[offensive]           # ajoute curl_cffi + nodriver
```

---

## 9. Contribuer

Voir [`CONTRIBUTING.md`](./CONTRIBUTING.md). Checklist legale + technique
pre-PR, process de retrait d'un module en 1 commit.

Contact : maintainers@example.org (a remplacer par l'adresse reelle du
mainteneur en production).
