# NOTICE — données tierces de ce dossier / third-party data in this folder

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

## Français

**WhatsMyName — données de détection de sites (`wmn-data.json`).**
Copyright (C) 2015-2026 Micah Hoffman et les contributeurs de WhatsMyName (listés dans la clé
`authors` du fichier). Sous licence Creative Commons Attribution - Partage dans les Mêmes
Conditions 4.0 International, https://creativecommons.org/licenses/by-sa/4.0/ .
Source : https://github.com/WebBreacher/WhatsMyName (dépôt archivé par ses auteurs le
2026-11-09), fichier relevé le 2026-11-17, SHA-256 ci-dessus. Le fichier est distribué
sans modification. COSINT utilise une partie de ses entrées, choisie par `overrides.json`,
fichier publié sous la même licence. Les données sont fournies sans garantie ; leurs auteurs
ne cautionnent pas COSINT.

## Fichiers de ce dossier / files in this folder

| Fichier | Origine | Licence |
|---|---|---|
| `wmn-data.json` | WhatsMyName, octet pour octet (non modifié) | CC BY-SA 4.0 |
| `overrides.json` | COSINT : sélection qui nomme des entrées du fichier ci-dessus | CC BY-SA 4.0 |
| `dataset.lock.json` | COSINT : source, commit, empreinte, taille, date du relevé | MIT |
| `LICENSE-CC-BY-SA-4.0.txt` | Creative Commons : texte juridique complet de la licence | — |

Sont aussi des extraits du jeu de données, publiés sous CC BY-SA 4.0 : le bloc
`scope.domains` de `../manifest.yaml` (liste d'hôtes générée), `../SITES.md`, et la copie
d'une partie de ces hôtes dans l'index du Market (`cosint/market/index.json`, entrée
`username_sites`, régénérée par `npm run market:index`).
Le code du module (`../module.py`) est sous licence MIT et ne contient aucune chaîne tirée
du jeu de données.

La date d'archivage du dépôt (2026-11-09) est celle de sa dernière modification connue ;
le commit noté dans `dataset.lock.json` est le dernier commit de données relevé.
