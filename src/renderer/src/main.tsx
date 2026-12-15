// v2.0 (lot L4) — TOUJOURS le premier import : les imports ES sont évalués dans l'ordre, les
// écouteurs `error` et `unhandledrejection` sont donc posés avant l'évaluation de tout le code
// d'App. Un appel écrit dans le corps de ce fichier ne s'exécuterait qu'après (lib/crashReport.ts).
import './lib/crashHandlersBoot'
import React from 'react'
import ReactDOM from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles/base.css'
import App from './App'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { installCrossWindowSync } from './store/crossWindowInstall'
import { installMainLocaleSync } from './store/mainLocaleSync'

// v2.0 : plusieurs fenêtres partagent réglages et registre des tableaux (localStorage) —
// chaque fenêtre relit ce que les autres enregistrent (store/crossWindow.ts).
installCrossWindowSync()

// v2.0 : le processus principal écrit le menu natif (et le journal de préparation de Python)
// dans la langue de l'interface : il la reçoit ici, puis à chaque changement (store/mainLocaleSync.ts).
installMainLocaleSync()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* Filet de la racine : un plantage affiche un écran de repli (data-crash-scope="root",
        lu par le test de démarrage) au lieu d'une fenêtre blanche. */}
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)
