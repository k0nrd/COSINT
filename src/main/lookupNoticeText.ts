/**
 * v2.0 (T-0018, lot L10) — texte de la notification du système « recherches terminées »
 * (src/main/windows.ts, canal `window:lookup-done`), dans les trois langues de l'application.
 *
 * Module PUR (aucun import d'electron), sur le modèle de `dialogText.ts` : le processus
 * principal n'a pas accès à l'i18n du renderer. La langue vient de mainLocale() (locale.ts),
 * lue au moment d'afficher la notification pour suivre un changement fait dans les Paramètres.
 *
 * Règle de vie privée : le texte n'est fait QUE de libellés fixes et de nombres. Ni la valeur
 * cherchée, ni le titre du tableau, ni un nom de module : le centre de notifications du
 * système garde un historique. Forme « libellé : n », qui évite les règles de pluriel (le
 * polonais en a trois). Le titre change seulement entre une recherche et plusieurs, sans
 * nombre (forme du pluriel valable pour tout nombre au-delà de 1, polonais compris).
 *
 * Toujours affichés : le nombre de recherches et le nombre de résultats. Les autres compteurs
 * seulement s'ils ne sont pas nuls.
 */
import type { LookupDoneNotice } from '../shared/lookupNotice'
import type { WindowLang } from './windowsCore'

/** Titre et corps de la notification. */
export interface LookupDoneText {
  title: string
  body: string
}

interface LookupNoticeLabels {
  /** Entre le libellé et le nombre : deux-points précédé d'une espace en français, collé au libellé en anglais et en polonais. */
  colon: string
  titleOne: string
  titleMany: string
  runs: string
  findings: string
  ok: string
  empty: string
  degraded: string
  blocked: string
  error: string
  cancelled: string
  failedRuns: string
}

export const LOOKUP_NOTICE_LABELS: Readonly<Record<WindowLang, LookupNoticeLabels>> = {
  fr: {
    colon: ' : ',
    titleOne: 'COSINT : recherche terminée',
    titleMany: 'COSINT : recherches terminées',
    runs: 'Recherches',
    findings: 'Résultats',
    ok: 'Modules réussis',
    empty: 'Modules sans résultat',
    degraded: 'Modules partiels',
    blocked: 'Modules bloqués',
    error: 'Modules en erreur',
    cancelled: 'Modules annulés',
    failedRuns: 'Recherches échouées'
  },
  en: {
    colon: ': ',
    titleOne: 'COSINT: lookup finished',
    titleMany: 'COSINT: lookups finished',
    runs: 'Lookups',
    findings: 'Results',
    ok: 'Successful modules',
    empty: 'Modules without result',
    degraded: 'Partial modules',
    blocked: 'Blocked modules',
    error: 'Failed modules',
    cancelled: 'Cancelled modules',
    failedRuns: 'Failed lookups'
  },
  // Polonais non relu par un locuteur (D22).
  pl: {
    colon: ': ',
    titleOne: 'COSINT: wyszukiwanie zakończone',
    titleMany: 'COSINT: wyszukiwania zakończone',
    runs: 'Wyszukiwania',
    findings: 'Wyniki',
    ok: 'Udane moduły',
    empty: 'Moduły bez wyników',
    degraded: 'Moduły z częściowym wynikiem',
    blocked: 'Zablokowane moduły',
    error: 'Moduły z błędem',
    cancelled: 'Anulowane moduły',
    failedRuns: 'Nieudane wyszukiwania'
  }
}

/** Compteurs affichés seulement s'ils ne sont pas nuls, dans cet ordre. */
const OPTIONAL_COUNTS = ['ok', 'empty', 'degraded', 'blocked', 'error', 'cancelled', 'failedRuns'] as const

/** Séparateur des parties du corps (une seule ligne : rendu sûr sur tous les systèmes). */
const SEPARATOR = ' · '

/** Nombre affiché : entier positif, sinon 0 (le bilan est déjà validé : simple précaution). */
function count(value: number): string {
  return String(Number.isInteger(value) && value > 0 ? value : 0)
}

/** Texte de la notification pour un bilan déjà validé par sanitizeLookupNotice. */
export function lookupDoneText(lang: WindowLang, notice: LookupDoneNotice): LookupDoneText {
  const labels = LOOKUP_NOTICE_LABELS[lang] ?? LOOKUP_NOTICE_LABELS.fr
  const line = (label: string, value: number): string => `${label}${labels.colon}${count(value)}`
  const parts = [line(labels.runs, notice.runs), line(labels.findings, notice.findings)]
  for (const key of OPTIONAL_COUNTS) {
    if (notice[key] > 0) parts.push(line(labels[key], notice[key]))
  }
  return { title: notice.runs === 1 ? labels.titleOne : labels.titleMany, body: parts.join(SEPARATOR) }
}
