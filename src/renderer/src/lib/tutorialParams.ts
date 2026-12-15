/**
 * v2.0 — paramètres des textes du parcours guidé. Un texte du tutoriel n'écrit plus
 * aucun raccourci en dur : `{shortcut}` (Ranger, mode Intelligent) et `{undo}` sont
 * remplis avec le raccourci EFFECTIF du poste (réassignable dans les préférences), ou
 * une tournure de repli quand l'action n'a plus de raccourci.
 */
import { t } from '@/i18n'
import { formatBinding } from '@/lib/shortcuts'
import { effectiveBinding, type BindingOverride } from '@/store/shortcuts'

/** { shortcut, undo } pour t(step.textKey, …) ; binding null → 'arrange.noShortcut' / 'arrange.undoFallback'. */
export function tutorialTextParams(overrides: Record<string, BindingOverride>): { shortcut: string; undo: string } {
  const arrange = effectiveBinding('autoArrange', overrides)
  const undo = effectiveBinding('undo', overrides)
  return {
    shortcut: arrange ? formatBinding(arrange) : t('arrange.noShortcut'),
    undo: undo ? formatBinding(undo) : t('arrange.undoFallback')
  }
}
