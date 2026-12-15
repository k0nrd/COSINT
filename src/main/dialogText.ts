/**
 * v2.0 (T-0027) — Noms des filtres des dialogues d'ouverture et d'enregistrement de fichier
 * (src/main/ipc.ts), dans les trois langues de l'application.
 *
 * Module PUR (aucun import d'electron), sur le modèle de `setupText.ts` : le processus
 * principal n'a pas accès à l'i18n du renderer. La langue vient de mainLocale() (locale.ts) ;
 * ipc.ts appelle ces fonctions au moment d'ouvrir le dialogue, pas au chargement, pour suivre
 * un changement de langue fait dans les Paramètres.
 *
 * Restent sans traduction, car identiques dans toutes les langues : JSON, Markdown, CSV et le
 * filtre « tous les fichiers » (`*.*`).
 *
 * Le FRANÇAIS reste identique, au caractère près, à l'ancien texte écrit en dur dans ipc.ts
 * (apostrophe droite) : tests/dialogText.test.ts le compare.
 */
import type { WindowLang } from './windowsCore'

/** Un filtre de dialogue de fichier, au format attendu par `dialog.showOpenDialog`. */
export interface FileFilter {
  name: string
  extensions: string[]
}

/** Les trois noms qui dépendent de la langue. */
export interface DialogFilterNames {
  /** Fichier de tableau (`.trace`). */
  board: string
  /** Image enregistrée en PNG. */
  png: string
  /** Profil d'organisation (`.cosint-org`). */
  orgProfile: string
}

export const DIALOG_FILTER_NAMES: Readonly<Record<WindowLang, DialogFilterNames>> = {
  fr: { board: 'Tableau COSINT', png: 'Image PNG', orgProfile: "Profil d'organisation COSINT" },
  en: { board: 'COSINT board', png: 'PNG image', orgProfile: 'COSINT organization profile' },
  pl: { board: 'Tablica COSINT', png: 'Obraz PNG', orgProfile: 'Profil organizacji COSINT' }
}

/** Ouvrir ou enregistrer un tableau : `.trace`, ou un export `.json`. */
export function traceFilters(lang: WindowLang): FileFilter[] {
  return [
    { name: DIALOG_FILTER_NAMES[lang].board, extensions: ['trace'] },
    { name: 'JSON', extensions: ['json'] }
  ]
}

/** Enregistrer une image en PNG. */
export function pngFilters(lang: WindowLang): FileFilter[] {
  return [{ name: DIALOG_FILTER_NAMES[lang].png, extensions: ['png'] }]
}

/** Ouvrir ou enregistrer un profil d'organisation : `.cosint-org`, ou `.json`. */
export function orgProfileFilters(lang: WindowLang): FileFilter[] {
  return [{ name: DIALOG_FILTER_NAMES[lang].orgProfile, extensions: ['cosint-org', 'json'] }]
}
