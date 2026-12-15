/**
 * Processus principal Electron.
 * Ordre d'initialisation : dossier de données, filet anti-plantage du processus
 * principal (journal local des erreurs), verrou d'instance unique, puis sécurité (avant
 * toute création de fenêtre), journal des erreurs du renderer, IPC, menu, première
 * fenêtre, et enfin la purge différée du journal (entrées de plus de 30 jours).
 *
 * v2.0 : UNE application, plusieurs fenêtres. Relancer COSINT n'ouvre plus un second
 * processus sur le même profil : l'instance en cours ouvre une autre fenêtre
 * (src/main/windows.ts).
 */
import { app, BrowserWindow } from 'electron'
import { isAbsolute } from 'node:path'
import { setupSecurity } from './security'
import { setupIpc } from './ipc'
// v2.0 (T-0017) : Paramètres › À propos › « Licences » (canal sans argument app:open-licenses).
import { registerLicensesIpc } from './licenses'
import { setupAutoUpdater } from './updater'
import { buildMenu } from './menu'
// §1 v1.9 : glisser une image hors de l'application (fichier PNG temporaire).
import { setupImageExport } from './imageExport'
// v2.0 : modules OSINT Python (aucun sondage au démarrage — Python facultatif).
import { setupCosintModules } from './modules'
import { createWindow, setupWindows } from './windows'
import { devUserDataOverride, startupRole, wantsSingleInstanceLock } from './windowsCore'
// v2.0 (L4) : journal local des erreurs (userData/logs), sans donnée de tableau.
import { installMainProcessGuards, purgeErrorLog, setupErrorLog } from './errorLog'

// Environnements sans GPU utilisable (CI, WSL) : rendu logiciel sur demande.
if (process.env['COSINT_DISABLE_GPU'] === '1') {
  app.disableHardwareAcceleration()
}

// Dossier de données séparé (COSINT_USER_DATA) : en développement, pour lancer `npm run dev`
// à côté d'un COSINT installé ; dans un paquet, accepté seulement pendant le test de démarrage
// (COSINT_SMOKE=1). À faire AVANT le verrou d'instance unique, propre à un dossier de données.
const userDataOverride = devUserDataOverride(process.env, app.isPackaged, isAbsolute)
if (userDataOverride !== null) app.setPath('userData', userDataOverride)

// v2.0 (L4) : erreurs non rattrapées du processus principal → journal local, masqué.
// Posé APRÈS le choix du dossier de données (le journal y est écrit) et avant tout le
// reste. Electron n'affiche alors plus sa boîte d'erreur technique : l'application continue.
installMainProcessGuards()

/**
 * Mode smoke-test (COSINT_SMOKE=1) : vérifie que le renderer monte réellement
 * l'application (et non l'écran de repli du filet anti-plantage), puis quitte. Lancé à
 * la main après un build, et par `scripts/smoke-packaged.mjs` (contrôle du paquet, CI),
 * qui lui donne un profil temporaire.
 */
function runSmokeTest(win: BrowserWindow): void {
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) console.error(`[smoke][console] ${message}`)
  })
  win.webContents.once('did-finish-load', () => {
    // Laisse à React le temps de monter, puis inspecte le DOM.
    setTimeout(() => {
      win.webContents
        .executeJavaScript(
          `(() => { const r = document.getElementById('root'); return !!r && r.children.length > 0 && document.querySelector('[data-crash-scope="root"]') === null })()`
        )
        .then((mounted) => {
          console.log(mounted ? 'SMOKE_OK: renderer monté' : 'SMOKE_FAIL: #root vide')
          app.exit(mounted ? 0 : 1)
        })
        .catch((error) => {
          console.error(`SMOKE_FAIL: ${String(error)}`)
          app.exit(1)
        })
    }, 3000)
  })
}

// Instance unique : si COSINT tourne déjà sur ce dossier de données, il reçoit
// `second-instance` (→ nouvelle fenêtre) et ce processus s'arrête sans rien initialiser.
const wantsLock = wantsSingleInstanceLock(process.env)
const role = startupRole(wantsLock, wantsLock ? app.requestSingleInstanceLock() : false)

if (role === 'handoff') {
  if (!app.isPackaged) {
    console.log(
      'COSINT est déjà ouvert avec ce dossier de données : une nouvelle fenêtre y a été demandée, ' +
        'ce processus s’arrête. Pour lancer le développement à côté, donnez-lui un autre dossier : ' +
        'COSINT_USER_DATA=<dossier absolu>.'
    )
  }
  app.quit()
} else {
  void app.whenReady().then(() => {
    setupSecurity()
    setupErrorLog()
    setupIpc()
    registerLicensesIpc()
    setupImageExport()
    setupCosintModules()
    setupAutoUpdater()
    setupWindows()
    buildMenu()
    const first = createWindow()
    // Le smoke-test n'observe que la première fenêtre.
    if (process.env['COSINT_SMOKE'] === '1') runSmokeTest(first)
    // Purge du journal (entrées de plus de 30 jours), différée pour ne pas ralentir le
    // démarrage ; jamais pendant le smoke-test.
    else setTimeout(purgeErrorLog, 10_000)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  // Quitter dès que la DERNIÈRE fenêtre est fermée (cibles : Windows et Linux ; aucun
  // processus Python ne doit survivre à l'interface). Fermer une fenêtre parmi
  // plusieurs ne quitte pas : les autres continuent.
  app.on('window-all-closed', () => {
    app.quit()
  })
}
