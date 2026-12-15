/**
 * v2.0 (T-0017, L9) — Paramètres › À propos › « Licences des logiciels tiers ».
 *
 * MONTRE le `THIRD_PARTY.md` LIVRÉ avec l'application, sélectionné dans son dossier
 * (`shell.showItemInFolder`, gestionnaire de fichiers du système) ; il n'est jamais ouvert dans
 * un programme (choix du propriétaire, 10/12/2026 : sous Windows, un `.md` sans programme associé
 * ouvrait le sélecteur « Comment voulez-vous ouvrir ce fichier ? »). C'est la version installée,
 * elle se lit hors ligne (aucun lien GitHub, qui répondrait 404 jusqu'à la sortie), et il dit où
 * se trouve chacun des autres fichiers de licence : la plupart à côté de lui, donc visibles dans
 * le même dossier (`licenses-npm.txt`, `LICENSE-IBM-Plex.txt`, `LICENSE`), ceux d'Electron et de
 * Chromium à côté de l'exécutable (electron-builder.yml).
 *  - paquet : `resources/THIRD_PARTY.md` (electron-builder.yml, extraResources : `from:
 *    THIRD_PARTY.md`, `to: THIRD_PARTY.md` ; nom vérifié par scripts/check-packaged.mjs) ;
 *  - développement : `THIRD_PARTY.md` à la racine du dépôt (`app.getAppPath()`), même règle
 *    que `resolveCosintRoot` (cosintCli.ts).
 * `showItemInFolder` ne dit pas si une fenêtre s'est ouverte (Electron ne rend rien) : le canal
 * rend true dès que le fichier existe et que l'appel n'a pas levé.
 *
 * Sécurité : le canal `app:open-licenses` ne lit AUCUN argument. Le renderer ne choisit ni le
 * fichier ni le dossier : rien de ce qu'il envoie n'entre dans un chemin.
 *
 * Fichier à part (et non dans ipc.ts ou menu.ts) : ipc.ts est partagé avec une autre tâche, et
 * la liste des canaux de `buildMenu` est fixée par tests/menuMain.test.ts. Enregistré par
 * index.ts, après `setupIpc()`.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, shell } from 'electron'

/** Canal IPC, sans argument (preload : `openLicenses()`). */
export const LICENSES_CHANNEL = 'app:open-licenses'

/** Nom du fichier livré à la racine de `resources/` (electron-builder.yml, `to:`). */
export const LICENSES_FILE_NAME = 'THIRD_PARTY.md'

/** Chemin du `THIRD_PARTY.md` livré : `resources/` une fois empaqueté, racine du dépôt en développement. */
export function licensesFile(opts: { isPackaged: boolean; resourcesPath: string; appPath: string }): string {
  return join(opts.isPackaged ? opts.resourcesPath : opts.appPath, LICENSES_FILE_NAME)
}

/** Vrai pour un fichier ordinaire lisible (ni absent, ni dossier). */
function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Montre le fichier des licences, sélectionné dans son dossier (jamais ouvert dans un programme).
 * Rend false si le fichier manque ou si le système refuse (jamais d'exception).
 */
export async function openLicenses(): Promise<boolean> {
  try {
    const file = licensesFile({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    if (!isRegularFile(file)) return false
    shell.showItemInFolder(file)
    return true
  } catch {
    return false
  }
}

/** Garde de module : le canal n'est enregistré qu'une fois. */
let registered = false

/** Enregistre le canal `app:open-licenses` (appelé une fois par index.ts). */
export function registerLicensesIpc(): void {
  if (registered) return
  registered = true
  // Aucun paramètre : ni l'événement ni un éventuel argument du renderer ne sont lus.
  ipcMain.handle(LICENSES_CHANNEL, (): Promise<boolean> => openLicenses())
}
