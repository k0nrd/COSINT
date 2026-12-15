/**
 * Traductions du lot « safety » (v2.0) : filet anti-plantage, exports CSV.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 */
export const fr = {
  // Filet anti-plantage (components/common/ErrorBoundary.tsx, components/nodes/NodeGuard.tsx).
  'safety.crash.title': 'COSINT a rencontré un problème',
  'safety.crash.body':
    'L’affichage s’est arrêté à cause d’une erreur. Rechargez la fenêtre pour continuer. Les tableaux enregistrés sur ce poste ne sont pas touchés.',
  'safety.crash.reload': 'Recharger la fenêtre',
  'safety.crash.copy': 'Copier le détail',
  'safety.crash.copied': 'Détail copié',
  'safety.crash.copyFailed': 'Copie impossible',
  'safety.crash.privacy':
    'Le détail contient le message technique et l’emplacement dans le code. Les textes entre guillemets et les chemins de votre dossier personnel sont masqués.',
  'safety.panel.title': 'Ce contenu n’a pas pu s’afficher',
  'safety.panel.body': 'Fermez cette fenêtre puis réessayez. Le reste de l’application continue de fonctionner.',
  'safety.viewer.title': 'Aperçu indisponible',
  'safety.node.unreadable': 'Élément illisible',
  'safety.node.hint': 'Cet élément n’a pas pu s’afficher. Le reste du tableau n’est pas touché.'
} as const

export const en: Record<keyof typeof fr, string> = {
  'safety.crash.title': 'COSINT ran into a problem',
  'safety.crash.body':
    'The display stopped because of an error. Reload the window to continue. Boards saved on this computer are not affected.',
  'safety.crash.reload': 'Reload window',
  'safety.crash.copy': 'Copy details',
  'safety.crash.copied': 'Details copied',
  'safety.crash.copyFailed': 'Could not copy',
  'safety.crash.privacy':
    'The details contain the technical message and the location in the code. Quoted text and paths to your user folder are hidden.',
  'safety.panel.title': 'This content could not be displayed',
  'safety.panel.body': 'Close this window and try again. The rest of the application keeps working.',
  'safety.viewer.title': 'Preview unavailable',
  'safety.node.unreadable': 'Unreadable item',
  'safety.node.hint': 'This item could not be displayed. The rest of the board is not affected.'
}

export const pl: Record<keyof typeof fr, string> = {
  'safety.crash.title': 'COSINT napotkał problem',
  'safety.crash.body':
    'Wyświetlanie zostało przerwane przez błąd. Przeładuj okno, aby kontynuować. Tablice zapisane na tym komputerze pozostają nienaruszone.',
  'safety.crash.reload': 'Przeładuj okno',
  'safety.crash.copy': 'Kopiuj szczegóły',
  'safety.crash.copied': 'Skopiowano szczegóły',
  'safety.crash.copyFailed': 'Nie udało się skopiować',
  'safety.crash.privacy':
    'Szczegóły zawierają komunikat techniczny i miejsce w kodzie. Teksty w cudzysłowach i ścieżki do folderu użytkownika są ukrywane.',
  'safety.panel.title': 'Nie udało się wyświetlić tej zawartości',
  'safety.panel.body': 'Zamknij to okno i spróbuj ponownie. Reszta aplikacji działa dalej.',
  'safety.viewer.title': 'Podgląd niedostępny',
  'safety.node.unreadable': 'Element nieczytelny',
  'safety.node.hint': 'Tego elementu nie udało się wyświetlić. Reszta tablicy pozostaje nienaruszona.'
}
