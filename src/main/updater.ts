/**
 * Mises à jour automatiques via GitHub Releases (v1.3, §5).
 *
 * §réseau v1.7.1 : la vérification n'est PLUS lancée inconditionnellement au
 * démarrage. Le renderer transmet la politique issue des Paramètres via
 * `update:set-check` : case cochée → vérification puis téléchargement en arrière-plan ;
 * case décochée → l'appel arrive avec `false` et AUCUNE requête vers GitHub n'est émise
 * (en « 100 % local », la case est cochée par défaut depuis la v1.8.8). Sans appel du tout
 * (renderer pas encore chargé), rien n'est émis non plus — sûr par défaut. Pendant un
 * test de démarrage (COSINT_SMOKE=1), aucune requête ne part, quels que soient les
 * réglages (`shouldCheckForUpdates`, windowsCore.ts).
 *
 * Le renderer est notifié via `update:status` (« disponible » → notification
 * discrète ; « téléchargée » → bouton « Redémarrer pour installer »). Toute
 * erreur (pas de réseau, aucune release, dépôt non configuré) est silencieuse.
 *
 * Publication : `electron-builder --publish` avec le bloc `publish` de
 * electron-builder.yml (voir README, section « Publier une mise à jour »).
 * Les données locales (IndexedDB, localStorage) vivent dans %APPDATA%/COSINT
 * et survivent aux mises à jour comme aux réinstallations.
 */
import { app, BrowserWindow, ipcMain } from 'electron'
import { autoUpdater } from 'electron-updater'
import { blockRelaunchOnQuit } from './windows'
import { shouldCheckForUpdates } from './windowsCore'

/** Statut relayé au renderer — miroir du type `UpdateStatus` du preload. */
type UpdateStatusPayload =
  | { state: 'available'; version: string }
  | { state: 'downloaded'; version: string }

/**
 * Dernier statut connu (v2.0, plusieurs fenêtres) : une fenêtre ouverte APRÈS l'annonce
 * le demande à son abonnement (`update:get-status`) — sans cela, elle ignorerait qu'une
 * mise à jour est disponible ou prête.
 */
let lastStatus: UpdateStatusPayload | null = null

/** L'état des mises à jour concerne l'application : toutes les fenêtres le reçoivent. */
function broadcast(status: UpdateStatusPayload): void {
  lastStatus = status
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('update:status', status)
    } catch {
      // fenêtre fermée entre-temps
    }
  }
}

export function setupAutoUpdater(): void {
  // Canaux toujours enregistrés (le renderer peut les appeler sans condition) ;
  // en dev, ils ne font rien.
  // Ferme TOUTES les fenêtres (clic explicite sur « Redémarrer pour installer ») : les
  // tableaux sont enregistrés en continu, rien n'est à sauvegarder avant.
  ipcMain.handle('update:install', () => {
    if (!app.isPackaged) return
    blockRelaunchOnQuit()
    autoUpdater.quitAndInstall()
  })

  ipcMain.handle('update:get-status', (): UpdateStatusPayload | null => lastStatus)

  // §réseau v1.7.1 : la vérification GitHub n'a lieu qu'à la demande explicite
  // du renderer (`enabled === true`, une seule fois par session). En « 100 % local », il
  // envoie `localUpdateCheck` (coché par défaut ; décoché : aucun contact). Chaque fenêtre
  // transmet la même politique (réglages synchronisés entre fenêtres).
  let checkStarted = false
  ipcMain.handle('update:set-check', (_event, enabled: unknown) => {
    if (!shouldCheckForUpdates({ env: process.env, isPackaged: app.isPackaged, enabled, alreadyStarted: checkStarted })) return
    checkStarted = true
    void autoUpdater.checkForUpdates().catch(() => undefined)
  })

  if (!app.isPackaged) return

  autoUpdater.autoDownload = true
  // Si l'utilisateur quitte sans cliquer « Redémarrer », la mise à jour
  // téléchargée s'installe au prochain lancement.
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('update-available', (info) => {
    broadcast({ state: 'available', version: info.version })
  })
  autoUpdater.on('update-downloaded', (info) => {
    // L'installeur tournera à la fermeture : aucun redémarrage automatique par-dessus.
    blockRelaunchOnQuit()
    broadcast({ state: 'downloaded', version: info.version })
  })
  autoUpdater.on('error', () => {
    /* Silencieux : hors ligne, dépôt non configuré ou aucune release. */
  })
}
