/**
 * Onglet « Environnement » du Market : état de Python et de l'environnement géré par
 * COSINT, préparation (venv + dépendances, journal en direct), choix manuel de
 * l'interpréteur, explication claire de chaque problème (Python absent, mode 100 %
 * local…). Après chaque action, la liste du Market est relue (son état « Python prêt »
 * conditionne l'import et les indications des fiches).
 *
 * v2.0 (T-0017, L9) : le contenu vit dans EnvSetupPanel.tsx, partagé avec l'écran 3 de
 * l'assistant des outils de recherche. Cet onglet en est la variante 'market' (par défaut),
 * au rendu inchangé ; le nom exporté reste celui qu'importe MarketDialog.
 */
import { EnvSetupPanel } from './EnvSetupPanel'

export function ModulesEnvTab(): JSX.Element {
  return <EnvSetupPanel />
}
