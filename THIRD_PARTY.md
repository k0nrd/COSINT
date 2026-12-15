# Third-party software / Logiciels tiers

## English

COSINT's own code is released under the [MIT licence](./LICENSE). **Some data files and the
fonts shipped with it are not**: they stay under the licence of their publisher, listed in
[Third-party data shipped with COSINT](#third-party-data-shipped-with-cosint) and
[Fonts shipped with COSINT](#fonts-shipped-with-cosint) below. The installer also contains
the open-source libraries COSINT is built with (Electron, React, Yjs, @xyflow/react,
pdf.js…). The licences of the bundled npm packages are listed in `licenses-npm.txt`, in the
`resources/` folder of the installed application, next to a copy of this file, COSINT's
`LICENSE` and the font licence (`LICENSE-IBM-Plex.txt`); the list is generated when the
installer is built (`npm run build:licenses`). The Electron and Chromium licences are next
to the executable (`LICENSE.electron.txt`, `LICENSES.chromium.html`). The installer also
contains the `cosint/` Python engine, whose dependencies (httpx, pydantic, pyyaml,
beautifulsoup4, phonenumbers) are **downloaded by pip on your computer** when you click
*Set up the Python environment*.

### Third-party data shipped with COSINT

These files are inside the installer, in the `cosint/` folder. They are data, not code, and
each keeps its own licence.

**WhatsMyName — site detection data (`wmn-data.json`).**
Copyright (C) 2015-2026 Micah Hoffman and the WhatsMyName contributors (listed in the
`authors` key of the file). Licensed under the Creative Commons Attribution-ShareAlike 4.0
International License, https://creativecommons.org/licenses/by-sa/4.0/ .
Source: https://github.com/WebBreacher/WhatsMyName (archived by its authors on 2026-11-09),
file retrieved 2026-11-17, SHA-256
`a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324`. The file is distributed
unmodified. COSINT uses a subset of its entries, chosen by `overrides.json`, which is
published under the same licence. The data is provided without warranty; its authors do not
endorse COSINT.

Where it is: `cosint/modules/username_sites/data/` (the data file, `overrides.json`, the
full licence text `LICENSE-CC-BY-SA-4.0.txt` and `NOTICE.md`). Generated extracts of the
data are published under the same CC BY-SA 4.0 licence: the host list in the `scope.domains`
block of that module's `manifest.yaml`, its copy (first 50 hosts) in
`cosint/market/index.json`, and its `SITES.md`. The Python code of the module
contains no string taken from the data. Earlier project documents described this data as
permissively licensed like the code; that was wrong and has been corrected. The archive
date above is the date of the repository's last known change.

**ARCEP — French numbering plan (`fr_blocks.csv`, `fr_operators.csv`).**
Source: ARCEP (the French electronic communications regulator), datasets "Ressources en
numérotation téléphonique" (`MAJNUM.csv`, file dated 2026-11-06) and "Identifiants de
communications électroniques" (`identifiants_CE.csv`, file dated 2026-11-13), published on
data.gouv.fr, retrieved 2026-11-17. Licence: "Licence Ouverte / Open Licence" (identifier
`fr-lo` on data.gouv.fr: the first version of the licence, known as 1.0, not 2.0).
Changes made by COSINT: only the prefix, holder code, territory and allocation date of each
range are kept, and only the code and name of each holder (no company number, no address).
The name of a holder who is a natural person is not redistributed (one code in the file of
2026-11-06). Where it is: `cosint/modules/phone_parse/data/`, with `NOTICE.md` and
`dataset.lock.json` (hashes, dates). The third file there, `fr_usage_categories.csv`, is
not an ARCEP file: it is COSINT's own summary of the usage categories ARCEP presents on its
website, with the date each was read.

**disposable-email-domains — list of disposable e-mail domains.**
Source: https://github.com/disposable-email-domains/disposable-email-domains , licence
CC0 1.0 (public domain dedication). Where it is: `cosint/modules/disposable_email/data/`,
with the licence text.

**Public Suffix List — extract of public suffixes.**
Source: https://publicsuffix.org/ (https://github.com/publicsuffix/list), licence Mozilla
Public License 2.0, https://www.mozilla.org/MPL/2.0/ . A short extract of the list is copied,
entry by entry and unmodified, into the code of the `rdap_domain` module (`_PUBLIC_SUFFIXES`,
`cosint/modules/rdap_domain/module.py`): it is used to find the registrable domain of a name
(`x.gouv.fr`, `user.github.io`). That extract stays under MPL 2.0; the rest of the file, like
the rest of COSINT, is under the MIT licence. There is no `data/` folder: the licence is
declared by `data_license` in the module's `manifest.yaml`.

**Published IP ranges of Google, Cloudflare, Fastly, Oracle Cloud and GitHub.**
The optional Market module `ip_network_report` ships reformatted copies of the range files
these providers publish (one line per range: range, provider, service; no range is added or
inferred). Source URLs, retrieval date (2026-11-17) and file hashes are in
`cosint/market/ip_network_report/data/ranges/catalog.json`. **The reuse terms of these
pages have not been read** (the catalogue records this for each provider); the status is
stated in that module's `LEGAL.md`.

### Fonts shipped with COSINT

**IBM Plex Sans and IBM Plex Mono.** Copyright 2019 IBM Corp. Licensed under the SIL Open
Font License, Version 1.1. The font files are embedded in the application
(`src/renderer/src/assets/fonts/` in the source); the full licence text is
`LICENSE-IBM-Plex.txt`, in that folder and in the `resources/` folder of the installed
application.

### Data sources that ask for attribution (queried, not shipped)

Some optional modules query open-data services whose licence asks that the source be
named. COSINT ships none of their data; each result shows the name of its source and a link
to the record.

- Norway — Enhetsregisteret (Brønnøysund Register Centre): contains data under the
  Norwegian Licence for Open Government Data (NLOD 2.0). Module `company_registries`.
- Finland — PRH (Finnish Patent and Registration Office), YTJ open data service:
  CC BY 4.0. Module `company_registries`.
- France — Abes (theses.fr, IdRef): Licence Ouverte Etalab 2.0; Bibliothèque nationale de
  France (data.bnf.fr): Licence Ouverte. Germany — GND (Deutsche Nationalbibliothek), served
  by lobid (hbz): CC0. Module `person_name_search`.

The licence and terms read for each source, with the date of reading, are in the `LEGAL.md`
of each module.

### Add-ons are not redistributed

The add-ons offered in the **Market** are **not part of COSINT and are not shipped in
its installer**. COSINT ships only a catalog entry (pinned version, release URL, SHA-256
hashes) and, for Python tools, a hash lock file (`addons/locks/<id>.txt`). When you click
**Install**, the tool is downloaded **onto your computer, at your request**, directly from
its official source (PyPI, the project's GitHub tag/release page, or its official release
page), and installed in
`addons/<id>/` inside COSINT's data folder. Each tool remains under **its own licence**, which
you accept by installing it:

| Add-on | Project | Licence (SPDX) | Source of the download |
| --- | --- | --- | --- |
| Maigret | https://github.com/soxoj/maigret | MIT | PyPI |
| Sherlock | https://github.com/sherlock-project/sherlock | MIT | PyPI (`sherlock-project`) |
| Holehe | https://github.com/megadose/holehe | GPL-3.0-only | PyPI (source archive, hash-pinned, built locally; no wheel exists) |
| subfinder | https://github.com/projectdiscovery/subfinder | MIT | GitHub release binary |
| dnstwist | https://github.com/elceef/dnstwist | Apache-2.0 | PyPI |
| theHarvester | https://github.com/laramies/theHarvester | GPL-2.0-only | GitHub tag source archive (hash-pinned, built locally; its dependency `shodan` is a hash-pinned PyPI source archive). Never the unrelated PyPI package named `theHarvester` |
| ExifTool | https://github.com/exiftool/exiftool | Artistic-1.0-Perl OR GPL-1.0-or-later | Official release archive |
| Instaloader | https://github.com/instaloader/instaloader | MIT | PyPI |

COSINT neither bundles nor modifies these programs: each one is downloaded and installed
unmodified on the user's machine, and every run happens in a process separate from COSINT.
Most tools are started through their own command line (theHarvester through a one-line stub
that only calls its own `main()` function).

**Holehe is run differently, and this is stated here for accuracy.** COSINT does not start
Holehe's stock command line. It starts a short, fixed launcher written by the COSINT
project (MIT, source in `src/shared/addons/entries/holehe.ts`, shipped inside COSINT). That
launcher runs in a separate Python process, inside Holehe's own virtual environment. It
imports Holehe as a library (`from holehe import core`), calls Holehe's functions **in that
same process**, and switches off the self-update of the stock command line (its version
check against PyPI and the `pip install --upgrade` it would start). The launcher contains no code copied from Holehe, and
Holehe's files are not altered on disk. It is nevertheless MIT code written against the
internals of a GPL-3.0 library, and it is combined with Holehe only on the user's machine,
at run time; that combination is never distributed.

COSINT therefore redistributes no GPL-licensed code, and the project's reading is that the
GPL-licensed tools (Holehe, theHarvester, ExifTool's GPL option) do not affect
COSINT's MIT licence. This is the maintainers' understanding, not legal advice. Each
tool's dependencies, pulled from the pinned lock file, are likewise under their own
licences. The exact pinned versions
are in `src/shared/addons/entries/<id>.ts`. Trademarks belong to their owners; listing a
tool does not imply endorsement by its authors.

## Français

Le code de COSINT est publié sous [licence MIT](./LICENSE). **Certains fichiers de données
et les polices livrés avec lui ne le sont pas** : ils restent sous la licence de leur
éditeur, voir [Données tierces livrées avec COSINT](#données-tierces-livrées-avec-cosint) et
[Polices livrées avec COSINT](#polices-livrées-avec-cosint) plus bas. L'installeur contient
aussi les bibliothèques open source qui composent l'application (Electron, React, Yjs,
@xyflow/react, pdf.js…). Les licences des paquets npm livrés sont listées dans
`licenses-npm.txt`, dans le dossier `resources/` de l'application installée, à côté d'une
copie de ce fichier, du `LICENSE` de COSINT et de la licence des polices
(`LICENSE-IBM-Plex.txt`) ; la liste est générée à la construction de l'installeur
(`npm run build:licenses`). Les licences d'Electron et de Chromium sont à côté de
l'exécutable (`LICENSE.electron.txt`, `LICENSES.chromium.html`). L'installeur contient aussi
le moteur Python `cosint/`, dont les dépendances (httpx, pydantic, pyyaml, beautifulsoup4,
phonenumbers) sont **téléchargées par pip sur votre poste** quand vous cliquez sur
*Préparer l'environnement Python*.

### Données tierces livrées avec COSINT

Ces fichiers sont dans l'installeur, dans le dossier `cosint/`. Ce sont des données, pas du
code, et chacun garde sa propre licence.

**WhatsMyName — données de détection de sites (`wmn-data.json`).**
Copyright (C) 2015-2026 Micah Hoffman et les contributeurs de WhatsMyName (listés dans la clé
`authors` du fichier). Sous licence Creative Commons Attribution - Partage dans les Mêmes
Conditions 4.0 International, https://creativecommons.org/licenses/by-sa/4.0/ .
Source : https://github.com/WebBreacher/WhatsMyName (dépôt archivé par ses auteurs le
2026-11-09), fichier relevé le 2026-11-17, SHA-256
`a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324`. Le fichier est distribué
sans modification. COSINT utilise une partie de ses entrées, choisie par `overrides.json`,
fichier publié sous la même licence. Les données sont fournies sans garantie ; leurs auteurs
ne cautionnent pas COSINT.

Emplacement : `cosint/modules/username_sites/data/` (le fichier de données,
`overrides.json`, le texte complet de la licence `LICENSE-CC-BY-SA-4.0.txt` et `NOTICE.md`).
Des extraits générés à partir de ces données sont publiés sous la même licence
CC BY-SA 4.0 : la liste d'hôtes du bloc `scope.domains` du `manifest.yaml` de ce module, sa
copie (les 50 premiers hôtes) dans `cosint/market/index.json`, et son `SITES.md`. Le code
Python du module ne contient aucune chaîne tirée des données.
D'anciens documents du projet présentaient ces données comme placées sous la même licence
permissive que le code : c'était une erreur, corrigée. La date d'archivage ci-dessus est
celle de la dernière modification connue du dépôt.

**ARCEP — plan de numérotation français (`fr_blocks.csv`, `fr_operators.csv`).**
Source : ARCEP (Autorité de régulation des communications électroniques, des postes et de la
distribution de la presse), jeux de données « Ressources en numérotation téléphonique »
(`MAJNUM.csv`, fichier du 2026-11-06) et « Identifiants de communications électroniques »
(`identifiants_CE.csv`, fichier du 2026-11-13), publiés sur data.gouv.fr, relevés le
2026-11-17. Licence : « Licence Ouverte / Open Licence » (identifiant `fr-lo` sur
data.gouv.fr : la première version de la licence, dite 1.0, et non la 2.0). Modifications
apportées par COSINT : seuls sont gardés le préfixe, le code de l'attributaire, le
territoire et la date d'attribution de chaque tranche, ainsi que le code et le nom de chaque
attributaire (ni SIRET, ni adresse). Le nom d'un attributaire qui est une personne physique
n'est pas redistribué (un code dans le fichier du 2026-11-06). Emplacement :
`cosint/modules/phone_parse/data/`, avec `NOTICE.md` et `dataset.lock.json` (empreintes,
dates). Le troisième fichier du dossier, `fr_usage_categories.csv`, n'est pas un fichier de
l'ARCEP : c'est un résumé, rédigé par COSINT, des catégories d'usage présentées sur le site
de l'ARCEP, avec la date de lecture de chacune.

**disposable-email-domains — liste de domaines d'e-mails jetables.**
Source : https://github.com/disposable-email-domains/disposable-email-domains , licence
CC0 1.0 (versement au domaine public). Emplacement :
`cosint/modules/disposable_email/data/`, avec le texte de la licence.

**Public Suffix List — extrait de suffixes publics.**
Source : https://publicsuffix.org/ (https://github.com/publicsuffix/list), licence Mozilla
Public License 2.0, https://www.mozilla.org/MPL/2.0/ . Un court extrait de la liste est
recopié, entrée par entrée et sans modification, dans le code du module `rdap_domain`
(`_PUBLIC_SUFFIXES`, `cosint/modules/rdap_domain/module.py`) : il sert à reconnaître le
domaine enregistrable d'un nom (`x.gouv.fr`, `utilisateur.github.io`). Cet extrait reste sous
MPL 2.0 ; le reste du fichier, comme le reste de COSINT, est sous licence MIT. Il n'y a pas de
dossier `data/` : la licence est déclarée par `data_license` dans le `manifest.yaml` du module.

**Plages d'adresses IP publiées par Google, Cloudflare, Fastly, Oracle Cloud et GitHub.**
Le module facultatif du Market `ip_network_report` livre des copies reformatées des fichiers
de plages que publient ces fournisseurs (une ligne par plage : plage, fournisseur, service ;
aucune plage n'est ajoutée ni déduite). Les adresses des sources, la date du relevé
(2026-11-17) et les empreintes des fichiers sont dans
`cosint/market/ip_network_report/data/ranges/catalog.json`. **Les conditions de
réutilisation de ces pages n'ont pas été lues** (le catalogue le note pour chaque
fournisseur) ; l'état exact est écrit dans le `LEGAL.md` de ce module.

### Polices livrées avec COSINT

**IBM Plex Sans et IBM Plex Mono.** Copyright 2019 IBM Corp. Sous licence SIL Open Font
License, version 1.1. Les fichiers de police sont intégrés à l'application
(`src/renderer/src/assets/fonts/` dans les sources) ; le texte complet de la licence est
`LICENSE-IBM-Plex.txt`, dans ce dossier et dans le dossier `resources/` de l'application
installée.

### Sources de données qui demandent une attribution (interrogées, non livrées)

Certains modules facultatifs interrogent des services de données ouvertes dont la licence
demande de citer la source. COSINT ne livre aucune de leurs données ; chaque résultat
affiche le nom de sa source et un lien vers la fiche.

- Norvège — Enhetsregisteret (Brønnøysundregistrene) : contient des données sous licence
  norvégienne pour les données publiques ouvertes (NLOD 2.0). Module `company_registries`.
- Finlande — PRH (Office finlandais des brevets et de l'enregistrement), service de données
  ouvertes YTJ : CC BY 4.0. Module `company_registries`.
- France — Abes (theses.fr, IdRef) : Licence Ouverte Etalab 2.0 ; Bibliothèque nationale de
  France (data.bnf.fr) : Licence Ouverte. Allemagne — GND (Deutsche Nationalbibliothek),
  servie par lobid (hbz) : CC0. Module `person_name_search`.

La licence et les conditions lues pour chaque source, avec la date de lecture, sont dans le
`LEGAL.md` de chaque module.

### Les add-ons ne sont pas redistribués

Les add-ons proposés dans le **Market** **ne font pas partie de COSINT et ne sont pas
dans son installeur**. COSINT ne livre qu'une entrée de catalogue (version épinglée, URL de
publication, empreintes SHA-256) et, pour les outils Python, un verrou à empreintes
(`addons/locks/<id>.txt`). Quand vous cliquez sur **Installer**, l'outil est téléchargé **sur
votre poste, à votre demande**, directement depuis sa source officielle (PyPI, la page de
tags/publications GitHub ou la page de publication officielle du projet ; voir la colonne
« Source of the download » du tableau ci-dessus : Holehe est construit sur votre poste depuis
son archive source épinglée, theHarvester depuis l'archive épinglée de son étiquette GitHub —
jamais depuis le paquet PyPI homonyme sans rapport), et installé dans `addons/<id>/` du dossier de
données de COSINT. Chaque outil reste soumis à **sa propre licence** (tableau ci-dessus),
que vous acceptez en l'installant.

COSINT n'embarque ni ne modifie ces programmes : chacun est téléchargé et installé tel
quel sur la machine de l'utilisateur, et chaque exécution a lieu dans un processus distinct
de COSINT. La plupart des outils sont lancés par leur propre ligne de commande (theHarvester
par une ligne qui ne fait qu'appeler sa propre fonction `main()`).

**Holehe est lancé autrement, et nous le précisons par exactitude.** COSINT ne lance pas la
ligne de commande d'origine de Holehe. Il lance un court lanceur fixe, écrit par le projet
COSINT (MIT, source dans `src/shared/addons/entries/holehe.ts`, livré dans COSINT). Ce
lanceur s'exécute dans un processus Python séparé, dans l'environnement virtuel propre à
Holehe. Il importe Holehe comme une bibliothèque (`from holehe import core`), appelle ses
fonctions **dans ce même processus** et désactive la mise à jour automatique de la ligne de
commande d'origine (sa vérification de version auprès de PyPI et le `pip install --upgrade`
qu'elle lancerait). Le lanceur ne
contient aucun code copié de Holehe, et les fichiers de Holehe ne sont pas modifiés sur le
disque. Il s'agit néanmoins de code MIT écrit contre les fonctions internes d'une
bibliothèque GPL-3.0, et il n'est combiné à Holehe que sur la machine de l'utilisateur, à
l'exécution ; cette combinaison n'est jamais distribuée.

COSINT ne redistribue donc aucun code sous GPL, et le projet considère que les outils sous
GPL (Holehe, theHarvester, ExifTool dans son option GPL) n'affectent pas la
licence MIT de COSINT. C'est la lecture des mainteneurs, pas un avis juridique. Les
dépendances de chaque outil, issues du verrou, relèvent elles aussi de leurs propres
licences. Les versions exactes sont épinglées dans `src/shared/addons/entries/<id>.ts`. Les
marques appartiennent à leurs titulaires ; la présence d'un outil dans le catalogue
n'implique aucun soutien de ses auteurs.
