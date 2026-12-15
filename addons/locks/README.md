# Verrous pip des add-ons

Ce dossier contient un fichier par add-on installé avec pip : `<id>.txt`.
Chaque fichier fige toutes les dépendances de l'outil, avec leurs empreintes sha256.
Il est livré avec l'application (`electron-builder.yml`, `extraResources` → `resources/addons/locks`).
COSINT l'utilise pour installer l'outil sur la machine de l'utilisateur, dans un venv isolé (`%APPDATA%/COSINT/addons/<id>/venv`).
**Aucun outil n'est embarqué dans l'installeur.**

## Comment COSINT installe un add-on

À l'installation, le processus principal (`src/main/addons.ts`) :

1. lit `<id>.txt` une seule fois ;
2. vérifie que son empreinte est égale à `lockSha256` (`src/shared/addons/entries/<id>.ts`). Sinon, il refuse avec `lock-mismatch` ;
3. contrôle le contenu avec `checkLockText`. Seules des lignes `nom==version [; marqueur]` sont admises, avec au moins un `--hash=sha256:…` chacune. Toute option pip (`-e`, `-r`, `--index-url`, `--find-links`…), toute URL et tout chemin sont refusés ;
4. copie ces octets vérifiés dans le dossier de préparation ;
5. lance :
   ```
   <venv>/python -I -m pip install --disable-pip-version-check --no-input --progress-bar off --no-cache-dir --require-hashes --no-deps --only-binary=:all: -r <copie>
   ```
   `--only-binary=:all:` est **toujours** présent. Deux exceptions, toujours nominatives :
   - paquet PyPI **sans roue** : une entrée qui déclare `sdist: { packages, buildRequires }` (Holehe : `packages: ['holehe']`, `buildRequires: ['setuptools']`). COSINT installe alors d'abord les `buildRequires`, extraits du même verrou vérifié (roues seulement, empreintes exigées), puis le verrou avec en plus `--no-binary=<packages> --no-build-isolation` : seuls ces paquets sont construits depuis leur archive source épinglée, et pip ne télécharge aucun backend de construction hors du verrou ;
   - outil **absent de PyPI** (theHarvester) : l'entrée déclare `source: { url, sha256, maxBytes, buildRequires }`. L'archive (hôte GitHub uniquement) est téléchargée et son sha256 vérifié **avant** la création du venv ; l'outil ne doit **pas** figurer dans le verrou, mais son backend (`buildRequires`, ex. `flit-core`) doit y être. Après le verrou, COSINT écrit `<distribution> @ file:///…/<id>-<version>.tar.gz --hash=sha256:…` et lance `pip install --require-hashes --no-deps --no-index --no-build-isolation -r <ce fichier>`. Le verrou de theHarvester contient aussi `shodan==1.31.0` (sdist PyPI seulement, `sdist.packages: ['shodan']`). Changer l'archive change l'empreinte d'état (`outdated`) ;
6. vérifie que `importlib.metadata.version('<distribution>')` est égal à `version` du catalogue.

## Générer ou mettre à jour un verrou

Utilisez [uv](https://docs.astral.sh/uv/) (`pip install uv` dans un venv jetable).

1. Écrivez la dépendance de premier niveau dans `addons/locks/<id>.in` (à côté du verrou ; seuls les `.txt` sont livrés dans l'installeur), par exemple `sherlock-project==0.15.0`. Elle doit être identique à `requirement` dans l'entrée du catalogue.
2. Générez le verrou :
   ```
   uv pip compile addons/locks/<id>.in --universal --generate-hashes --python-version 3.11 --no-header --no-annotate -o addons/locks/<id>.txt
   ```
   Le verrou est **universel**. Il couvre Windows et Linux, ainsi que Python 3.11 et plus, y compris 3.14 qui est l'interpréteur de référence du poste de développement. Il porte les empreintes de **toutes** les roues publiées pour chaque version épinglée.
   Pour theHarvester, qui exige Python ≥ 3.14, utilisez `--python-version 3.14`.
   Si le verrou existe déjà, ajoutez `--upgrade` : voir [Rafraîchir les verrous Python](#rafraîchir-les-verrous-python).
3. Vérifiez qu'une roue existe pour chaque paquet, pour cp314 (et idéalement cp311 à cp313), en win_amd64 et en manylinux x86_64. Le plus simple est une installation réelle avec Python 3.14 :
   ```
   py -3.14 -m venv %TEMP%\v && %TEMP%\v\Scripts\python -m pip install --require-hashes --no-deps --only-binary=:all: -r addons/locks/<id>.txt
   ```
   Si un paquet **n'a vraiment aucune roue**, déclarez-le dans `sdist.packages` de l'entrée (jamais tout le verrou), ajoutez son backend de construction au `.in` et au verrou avec son empreinte de roue (ex. `setuptools==84.2.1`, déclaré dans `sdist.buildRequires`), bornez `python.maxExclusive` aux versions essayées et expliquez pourquoi dans `notes`. Vérifiez en deux temps : `pip install --require-hashes --no-deps --only-binary=:all: -r <sous-verrou du backend>` puis `pip install --require-hashes --no-deps --only-binary=:all: --no-binary=<paquet> --no-build-isolation -r addons/locks/<id>.txt`.
4. Calculez l'empreinte et recopiez-la dans `lockSha256` :
   ```
   node addons/lock-sha256.mjs addons/locks/<id>.txt
   ```
   L'empreinte est un sha256 du texte normalisé : le BOM est retiré et les fins de ligne CRLF deviennent LF. Elle reste donc stable si git convertit les fins de ligne.
5. Lancez `npx vitest run tests/addonCatalog.test.ts`. Le test recalcule l'empreinte et revérifie toutes les règles ci-dessus pour chaque entrée qui n'est plus un `stub`.

Toute modification d'un verrou change son empreinte. L'add-on installé passe alors à l'état « Mise à jour requise » (`outdated`).

## Rafraîchir les verrous Python

Cela concerne les verrous des add-ons (ce dossier) et celui du moteur de modules (`cosint/requirements.lock.txt`). Aucun ne se met à jour tout seul : Dependabot ne surveille que npm et GitHub Actions (`.github/dependabot.yml`). Travaillez depuis la racine du dépôt, avec `uv` installé dans un venv jetable. Ces commandes demandent le réseau.

**Sans `--upgrade`, rien n'est mis à jour** : `uv pip compile` garde les versions déjà écrites dans le fichier de sortie. Ajoutez `--upgrade` (toutes les dépendances) ou `--upgrade-package <nom>` (une seule).

### Moteur de modules

1. Recompilez :
   ```
   uv pip compile cosint/requirements.txt --universal --generate-hashes --python-version 3.11 --no-header --no-annotate --upgrade -o cosint/requirements.lock.txt
   ```
2. La commande réécrit le fichier : remettez son en-tête en commentaires.
3. Vérifiez par une installation réelle, dans un venv jetable, avec les options de l'application :
   ```
   python -I -m pip install --isolated --require-hashes --no-deps --only-binary=:all: -r cosint/requirements.lock.txt
   ```
4. Lancez `npx vitest run tests/cosintCli.test.ts`.
5. Si le verrou couvre une nouvelle version de Python, relevez `ENGINE_PYTHON_MAX_EXCLUSIVE` (`src/shared/pythonSupport.ts`). Si le nombre de paquets change, corrigez-le dans [`docs/MODULES.fr.md`](../../docs/MODULES.fr.md) §1 et `cosint/README.md`.

### Add-ons

1. Pour changer la version de l'outil, modifiez `<id>.in`, puis `version` et `requirement` dans `src/shared/addons/entries/<id>.ts` (theHarvester : aussi son archive `source`). Une version écrite avec `==` dans le `.in` ne bouge que si vous la changez là, même avec `--upgrade`.
2. Recompilez avec la commande de l'étape 2 de [Générer ou mettre à jour un verrou](#générer-ou-mettre-à-jour-un-verrou), en ajoutant `--upgrade` (theHarvester : `--python-version 3.14`).
3. Suivez ensuite les étapes 3 à 5 de la même section : vérification des roues, nouvelle empreinte dans `lockSha256`, `npx vitest run tests/addonCatalog.test.ts`.

### Effet chez l'utilisateur

- Moteur : l'environnement géré passe à « à préparer » (l'empreinte du verrou est notée dans `python-env/cosint-env.json`).
- Add-on : l'add-on installé passe à « Mise à jour requise » (`outdated`).
