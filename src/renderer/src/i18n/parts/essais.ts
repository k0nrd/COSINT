/**
 * Traductions du lot « essais » (v2.0) : défauts trouvés aux essais réels (T-0021, notes E1) et
 * corrigés par T-0039.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 *
 * Contenu (T-0039) :
 *  - D-E1-2 : le journal et le toast de fin comptaient deux choses sous le même mot « résultats »
 *    (le toast : ce qui arrive sur le tableau ; le journal : les lignes brutes rendues par les
 *    outils). Le journal dit désormais « lignes trouvées par les outils » : `journal.lines.*` pour la
 *    recherche entière, `journal.toolLines.*` pour un outil seul, `journal.csv.lines` pour la colonne
 *    du CSV. `journal.found.*` reste : la liste de résultats d'une fiche l'emploie à bon droit
 *    (ce sont des lignes posées sur le tableau) ;
 *  - D-E1-7 : `modules.outcome.partialLimited.*`, « résultat partiel » d'un add-on (Holehe) avec le
 *    nombre de sites restés sans réponse (« trop de requêtes »), tiré du diagnostic « rate-limited N/M »
 *    de l'analyseur. `{count}` = sites limités, `{checked}` = sites interrogés.
 *  Pluriels (`.one` / `.few` / `.many`) : à passer par `tn()`. Aucune apostrophe droite ni
 *  guillemet droit en français et en polonais. Polonais non relu par un locuteur natif (D22).
 */
export const fr = {
  // ——— D-E1-2 : journal des recherches ———
  'journal.lines.one': '{count} ligne trouvée par les outils',
  'journal.lines.few': '{count} lignes trouvées par les outils',
  'journal.lines.many': '{count} lignes trouvées par les outils',
  'journal.toolLines.one': '{count} ligne trouvée',
  'journal.toolLines.few': '{count} lignes trouvées',
  'journal.toolLines.many': '{count} lignes trouvées',
  'journal.csv.lines': 'Lignes trouvées',

  // ——— D-E1-7 : résultat partiel d'un add-on, avec le nombre de sites limités ———
  'modules.outcome.partialLimited.one': '{name} : résultat partiel ({count} site sur {checked} limité)',
  'modules.outcome.partialLimited.few': '{name} : résultat partiel ({count} sites sur {checked} limités)',
  'modules.outcome.partialLimited.many': '{name} : résultat partiel ({count} sites sur {checked} limités)'
} as const

export const en: Record<keyof typeof fr, string> = {
  'journal.lines.one': '{count} line found by the tools',
  'journal.lines.few': '{count} lines found by the tools',
  'journal.lines.many': '{count} lines found by the tools',
  'journal.toolLines.one': '{count} line found',
  'journal.toolLines.few': '{count} lines found',
  'journal.toolLines.many': '{count} lines found',
  'journal.csv.lines': 'Lines found',

  'modules.outcome.partialLimited.one': '{name}: partial result ({count} of {checked} sites limited)',
  'modules.outcome.partialLimited.few': '{name}: partial result ({count} of {checked} sites limited)',
  'modules.outcome.partialLimited.many': '{name}: partial result ({count} of {checked} sites limited)'
}

export const pl: Record<keyof typeof fr, string> = {
  'journal.lines.one': '{count} wiersz znaleziony przez narzędzia',
  'journal.lines.few': '{count} wiersze znalezione przez narzędzia',
  'journal.lines.many': '{count} wierszy znalezionych przez narzędzia',
  'journal.toolLines.one': '{count} znaleziony wiersz',
  'journal.toolLines.few': '{count} znalezione wiersze',
  'journal.toolLines.many': '{count} znalezionych wierszy',
  'journal.csv.lines': 'Znalezione wiersze',

  'modules.outcome.partialLimited.one': '{name}: wynik częściowy ({count} serwis z {checked} ograniczony)',
  'modules.outcome.partialLimited.few': '{name}: wynik częściowy ({count} serwisy z {checked} ograniczone)',
  'modules.outcome.partialLimited.many': '{name}: wynik częściowy ({count} serwisów z {checked} ograniczonych)'
}
