/**
 * v2.0 (T-0009, constat I5) — Langue des textes natifs du processus principal : menu de
 * l'application, dialogue « À propos », journal de préparation de Python.
 *
 * Module PUR (aucun import d'electron) : menu.ts et modules.ts l'importent tous les deux
 * sans boucle d'imports, et les tests le chargent sous Node sans rien simuler.
 *
 * Au démarrage, la langue est déduite de celle du système (même règle que detectLocale()
 * du renderer, store/settings.ts) ; une fraction de seconde plus tard, chaque fenêtre envoie
 * la langue choisie dans les Paramètres par le canal `app:set-locale` (menu.ts).
 */
import type { WindowLang } from './windowsCore'

let current: WindowLang = 'fr'

/** Langue des textes natifs du processus principal (menu, journal de préparation). */
export function mainLocale(): WindowLang {
  return current
}

/**
 * Change la langue. N'accepte que 'fr', 'en' et 'pl' : une valeur abîmée ou inconnue ne
 * change RIEN (ne pas passer par windowLang(), qui ramènerait toute valeur inconnue au
 * français et ferait basculer le menu).
 */
export function setMainLocale(raw: unknown): 'changed' | 'same' | 'invalid' {
  if (raw !== 'fr' && raw !== 'en' && raw !== 'pl') return 'invalid'
  if (raw === current) return 'same'
  current = raw
  return 'changed'
}

/** Langue de départ, déduite de la langue du système ('en-US' → 'en', 'pl' → 'pl', sinon 'fr'). */
export function localeFromSystem(tag: unknown): WindowLang {
  const head = typeof tag === 'string' ? tag.slice(0, 2).toLowerCase() : ''
  return head === 'en' ? 'en' : head === 'pl' ? 'pl' : 'fr'
}
