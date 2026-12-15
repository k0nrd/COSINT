/**
 * v2.0 (lot L4) — module à effet de bord : pose les écouteurs `error` et
 * `unhandledrejection` de la fenêtre (voir `./crashReport.ts`).
 *
 * Il doit rester le PREMIER import de `main.tsx` : les imports ES sont évalués dans l'ordre,
 * les écouteurs sont donc en place avant l'évaluation de tout le code de l'application.
 */
import { installCrashHandlers } from './crashReport'

installCrashHandlers()
