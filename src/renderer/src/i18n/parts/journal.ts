/**
 * Traductions du lot « journal » (v2.0) : journal des recherches.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 *
 * Contenu (T-0018, L10 ; écrit en entier par le lot A, lu par les lots B, C et E) :
 *  - `journal.toolbar` (bouton de la barre du haut, éditeurs seulement) et `journal.runsLink`
 *    (lien de l'indicateur des recherches) ;
 *  - panneau : titre, sous-titre « non probant », compteurs, phrase d'information
 *    (`journal.notice.body`, version LOOKUP_LOG_NOTICE_VERSION de lib/lookupLog.ts), filtres,
 *    états, colonnes, purge ; toast de la première recherche inscrite (`journal.notice.toast`,
 *    qui nomme le bouton `journal.toolbar`) ;
 *  - exports du journal : `journal.csv.*` (une clé par colonne, plus oui / non) et
 *    `journal.md.*` ; case du `.trace` : `journal.trace.*` ; export de la liste de résultats
 *    (C16) : `journal.results.*`.
 *  Paramètres : `{count}` (pluriels et `journal.omitted`, `journal.showMore`,
 *  `journal.purgeDone`, `journal.exportCsv`, `journal.exportMd`, `journal.trace.include`) ;
 *  `{shown}` et `{total}` (`journal.shown`) ; `{by}` et `{date}` (`journal.purgedRow`) ; `{date}` (`*.md.generated`) ;
 *  `{seconds}` (`journal.duration`).
 *  Réutiliser telles quelles `common.cancel`, `common.close`, `export.failed`, `export.error`
 *  et, pour la vérification d'une ligne de résultats, `modules.results.status.*`.
 *  Pluriels (`.one` / `.few` / `.many`) : à passer par `tn()`. Aucune apostrophe droite ni
 *  guillemet droit en français et en polonais. Polonais non relu par un locuteur natif (D22).
 */
export const fr = {
  // ——— Barre du haut et indicateur des recherches ———
  'journal.toolbar': 'Journal des recherches',
  'journal.runsLink': 'Journal',

  // ——— Panneau ———
  'journal.title': 'Journal des recherches',
  'journal.subtitle': 'Journal de travail, indicatif, non probant',
  'journal.count.one': '{count} recherche',
  'journal.count.few': '{count} recherches',
  'journal.count.many': '{count} recherches',
  'journal.shown': 'Affichées : {shown} sur {total}',
  'journal.notice.body':
    'Ce journal inscrit chaque recherche lancée depuis ce tableau : qui, quand, la valeur cherchée et les outils utilisés. Ces valeurs sont souvent des données personnelles. Le journal est copié chez tous les membres du tableau, visiteurs compris, même s’ils ne le voient pas. Supprimer une fiche n’efface pas ses recherches du journal. Il est exclu de l’export .trace par défaut, et seul l’administrateur peut le purger. Les heures sont celles du poste de chaque membre.',
  'journal.notice.ok': 'J’ai compris',
  'journal.notice.toast':
    'Cette recherche est inscrite au journal des recherches du tableau, copié chez tous ses membres. Pour le consulter : bouton « Journal des recherches » de la barre du haut.',
  'journal.search': 'Rechercher dans le journal…',
  // `all` : choix de l'opérateur (des personnes) ; `allStates` : puce « tous les états »
  // (des recherches). Le français dit « Tous » aux deux, le polonais non.
  'journal.filter.all': 'Tous',
  'journal.filter.allStates': 'Tous',
  'journal.filter.operator': 'Opérateur',
  'journal.state.ok': 'Trouvé',
  'journal.state.empty': 'Aucun résultat',
  'journal.state.degraded': 'Partiel',
  'journal.state.blocked': 'Bloqué',
  'journal.state.error': 'Erreur',
  'journal.state.cancelled': 'Annulé',
  'journal.col.date': 'Date',
  'journal.col.operator': 'Opérateur',
  'journal.col.target': 'Cible',
  'journal.col.tools': 'Outils',
  'journal.col.result': 'Résultat',
  'journal.col.duration': 'Durée',
  'journal.tools.one': '{count} outil',
  'journal.tools.few': '{count} outils',
  'journal.tools.many': '{count} outils',
  'journal.found.one': '{count} résultat',
  'journal.found.few': '{count} résultats',
  'journal.found.many': '{count} résultats',
  'journal.added.one': '{count} fiche ajoutée',
  'journal.added.few': '{count} fiches ajoutées',
  'journal.added.many': '{count} fiches ajoutées',
  'journal.duration': '{seconds} s',
  'journal.fromFile': 'Fichier analysé',
  'journal.imported': 'Importée',
  'journal.runError': 'Erreur de la recherche',
  'journal.locate': 'Montrer la fiche',
  'journal.conflict': 'En conflit',
  'journal.conflict.hint':
    'Plusieurs versions différentes de cette entrée existent : l’une d’elles a pu être modifiée par un autre poste.',
  'journal.empty': 'Aucune recherche inscrite pour l’instant.',
  'journal.noMatch': 'Aucune recherche ne correspond aux filtres.',
  'journal.clockNote': 'Les heures sont celles du poste de chaque membre : elles peuvent être décalées.',
  'journal.purgedRow': 'Journal purgé par {by} le {date}',
  'journal.full':
    'Le journal des recherches est plein (5 000 recherches ou 4 Mio) : les nouvelles recherches n’y sont plus inscrites. L’administrateur peut le purger.',
  'journal.omitted': 'Entrées anciennes non affichées : {count}',
  'journal.showMore': 'Afficher la suite ({count})',

  // ——— Pied du panneau : exports et purge ———
  'journal.exportCsv': 'Exporter en CSV ({count})',
  'journal.exportMd': 'Exporter en Markdown ({count})',
  'journal.export.csvDone': 'Journal exporté en CSV.',
  'journal.export.mdDone': 'Journal exporté en Markdown.',
  'journal.purge': 'Purger…',
  'journal.purgeConfirm.title': 'Purger le journal des recherches ?',
  'journal.purgeConfirm.body':
    'Toutes les entrées seront supprimées chez chaque membre dès sa connexion au tableau (tout de suite pour ceux qui y sont connectés), et la ligne « Journal purgé par… » restera visible. Un membre qui ne s’y reconnecte plus (exclu, partage révoqué) garde sa copie. Purger n’efface pas le disque à coup sûr, ni les copies déjà faites : exports CSV ou Markdown, fichiers .trace exportés avec le journal, postes restés en version 1.9. Cette action ne peut pas être annulée.',
  'journal.purgeConfirm.confirm': 'Purger',
  'journal.purgeDone': 'Journal des recherches purgé (entrées supprimées : {count}).',

  // ——— Export CSV et Markdown du journal ———
  'journal.csv.date': 'Date',
  'journal.csv.operator': 'Opérateur',
  'journal.csv.kind': 'Type',
  'journal.csv.target': 'Cible',
  'journal.csv.fromFile': 'Fichier analysé',
  'journal.csv.tool': 'Outil',
  'journal.csv.version': 'Version',
  'journal.csv.state': 'État',
  'journal.csv.reason': 'Raison',
  'journal.csv.found': 'Résultats',
  'journal.csv.added': 'Fiches ajoutées',
  'journal.csv.duration': 'Durée (s)',
  'journal.csv.runError': 'Erreur de la recherche',
  'journal.csv.imported': 'Importée',
  'journal.csv.conflict': 'En conflit',
  'journal.csv.id': 'Identifiant',
  'journal.csv.yes': 'oui',
  'journal.csv.no': 'non',
  'journal.md.title': 'Journal des recherches',
  'journal.md.warning': 'Journal de travail, indicatif, non probant.',
  'journal.md.generated': 'Généré le {date}',

  // ——— Export .trace : case du journal ———
  'journal.trace.title': 'Exporter le tableau',
  'journal.trace.include': 'Inclure le journal des recherches ({count})',
  'journal.trace.warning':
    'Le journal contient les valeurs cherchées, souvent des données personnelles : ne l’incluez que si le destinataire doit le voir.',
  'journal.trace.export': 'Exporter',

  // ——— Export de la liste de résultats (C16) ———
  'journal.results.exportCsv': 'Exporter en CSV',
  'journal.results.exportMd': 'Exporter en Markdown',
  'journal.results.csvDone': 'Liste exportée en CSV.',
  'journal.results.mdDone': 'Liste exportée en Markdown.',
  'journal.results.csv.site': 'Site',
  'journal.results.csv.title': 'Titre',
  'journal.results.csv.url': 'Adresse',
  'journal.results.csv.state': 'État',
  'journal.results.csv.verification': 'Vérification',
  'journal.results.csv.displayName': 'Nom affiché',
  'journal.results.csv.bio': 'Bio',
  'journal.results.csv.eventDate': 'Date de l’événement',
  'journal.results.csv.details': 'Détails',
  'journal.results.csv.onBoard': 'Sur le tableau',
  'journal.results.csv.available': 'Disponible',
  'journal.results.md.title': 'Liste de résultats',
  'journal.results.md.tool': 'Outil',
  'journal.results.md.generated': 'Généré le {date}'
} as const

export const en: Record<keyof typeof fr, string> = {
  'journal.toolbar': 'Search log',
  'journal.runsLink': 'Log',

  'journal.title': 'Search log',
  'journal.subtitle': 'Working log, for guidance only, not evidence',
  'journal.count.one': '{count} search',
  'journal.count.few': '{count} searches',
  'journal.count.many': '{count} searches',
  'journal.shown': 'Shown: {shown} of {total}',
  'journal.notice.body':
    'This log records every search run from this board: who, when, the value searched and the tools used. These values are often personal data. The log is copied to every member of the board, visitors included, even though they cannot see it. Deleting a card does not remove its searches from the log. It is left out of the .trace export by default, and only the administrator can purge it. Times come from each member’s computer.',
  'journal.notice.ok': 'Got it',
  'journal.notice.toast':
    'This search is recorded in the board’s search log, copied to all its members. To view it: the “Search log” button in the top bar.',
  'journal.search': 'Search the log…',
  'journal.filter.all': 'All',
  'journal.filter.allStates': 'All',
  'journal.filter.operator': 'Operator',
  'journal.state.ok': 'Found',
  'journal.state.empty': 'No results',
  'journal.state.degraded': 'Partial',
  'journal.state.blocked': 'Blocked',
  'journal.state.error': 'Error',
  'journal.state.cancelled': 'Cancelled',
  'journal.col.date': 'Date',
  'journal.col.operator': 'Operator',
  'journal.col.target': 'Target',
  'journal.col.tools': 'Tools',
  'journal.col.result': 'Result',
  'journal.col.duration': 'Duration',
  'journal.tools.one': '{count} tool',
  'journal.tools.few': '{count} tools',
  'journal.tools.many': '{count} tools',
  'journal.found.one': '{count} result',
  'journal.found.few': '{count} results',
  'journal.found.many': '{count} results',
  'journal.added.one': '{count} card added',
  'journal.added.few': '{count} cards added',
  'journal.added.many': '{count} cards added',
  'journal.duration': '{seconds} s',
  'journal.fromFile': 'Analysed file',
  'journal.imported': 'Imported',
  'journal.runError': 'Search error',
  'journal.locate': 'Show the card',
  'journal.conflict': 'Conflicting',
  'journal.conflict.hint':
    'Several different versions of this entry exist: one of them may have been changed by another computer.',
  'journal.empty': 'No search recorded yet.',
  'journal.noMatch': 'No search matches the filters.',
  'journal.clockNote': 'Times come from each member’s computer: they may be out of step.',
  'journal.purgedRow': 'Log purged by {by} on {date}',
  'journal.full':
    'The search log is full (5,000 searches or 4 MiB): new searches are no longer recorded. The administrator can purge it.',
  'journal.omitted': 'Older entries not shown: {count}',
  'journal.showMore': 'Show more ({count})',

  'journal.exportCsv': 'Export as CSV ({count})',
  'journal.exportMd': 'Export as Markdown ({count})',
  'journal.export.csvDone': 'Log exported as CSV.',
  'journal.export.mdDone': 'Log exported as Markdown.',
  'journal.purge': 'Purge…',
  'journal.purgeConfirm.title': 'Purge the search log?',
  'journal.purgeConfirm.body':
    'Every entry will be deleted for each member as soon as they connect to the board (right away for those already connected), and the line “Log purged by…” will stay visible. A member who never reconnects (excluded, sharing revoked) keeps their copy. Purging does not reliably erase the disk, nor the copies already made: CSV or Markdown exports, .trace files exported with the log, computers still on version 1.9. This cannot be undone.',
  'journal.purgeConfirm.confirm': 'Purge',
  'journal.purgeDone': 'Search log purged (entries deleted: {count}).',

  'journal.csv.date': 'Date',
  'journal.csv.operator': 'Operator',
  'journal.csv.kind': 'Type',
  'journal.csv.target': 'Target',
  'journal.csv.fromFile': 'Analysed file',
  'journal.csv.tool': 'Tool',
  'journal.csv.version': 'Version',
  'journal.csv.state': 'State',
  'journal.csv.reason': 'Reason',
  'journal.csv.found': 'Results',
  'journal.csv.added': 'Cards added',
  'journal.csv.duration': 'Duration (s)',
  'journal.csv.runError': 'Search error',
  'journal.csv.imported': 'Imported',
  'journal.csv.conflict': 'Conflicting',
  'journal.csv.id': 'Identifier',
  'journal.csv.yes': 'yes',
  'journal.csv.no': 'no',
  'journal.md.title': 'Search log',
  'journal.md.warning': 'Working log, for guidance only, not evidence.',
  'journal.md.generated': 'Generated on {date}',

  'journal.trace.title': 'Export the board',
  'journal.trace.include': 'Include the search log ({count})',
  'journal.trace.warning':
    'The log contains the values searched, often personal data: include it only if the recipient needs to see it.',
  'journal.trace.export': 'Export',

  'journal.results.exportCsv': 'Export as CSV',
  'journal.results.exportMd': 'Export as Markdown',
  'journal.results.csvDone': 'List exported as CSV.',
  'journal.results.mdDone': 'List exported as Markdown.',
  'journal.results.csv.site': 'Site',
  'journal.results.csv.title': 'Title',
  'journal.results.csv.url': 'Address',
  'journal.results.csv.state': 'State',
  'journal.results.csv.verification': 'Verification',
  'journal.results.csv.displayName': 'Display name',
  'journal.results.csv.bio': 'Bio',
  'journal.results.csv.eventDate': 'Event date',
  'journal.results.csv.details': 'Details',
  'journal.results.csv.onBoard': 'On the board',
  'journal.results.csv.available': 'Available',
  'journal.results.md.title': 'Result list',
  'journal.results.md.tool': 'Tool',
  'journal.results.md.generated': 'Generated on {date}'
}

export const pl: Record<keyof typeof fr, string> = {
  'journal.toolbar': 'Dziennik wyszukiwań',
  'journal.runsLink': 'Dziennik',

  'journal.title': 'Dziennik wyszukiwań',
  'journal.subtitle': 'Dziennik roboczy, orientacyjny, bez mocy dowodowej',
  'journal.count.one': '{count} wyszukiwanie',
  'journal.count.few': '{count} wyszukiwania',
  'journal.count.many': '{count} wyszukiwań',
  'journal.shown': 'Wyświetlone: {shown} z {total}',
  'journal.notice.body':
    'Ten dziennik zapisuje każde wyszukiwanie uruchomione z tej tablicy: kto, kiedy, szukaną wartość i użyte narzędzia. Te wartości to często dane osobowe. Dziennik jest kopiowany do wszystkich członków tablicy, także do gości, choć go nie widzą. Usunięcie karty nie usuwa jej wyszukiwań z dziennika. Domyślnie dziennik jest pomijany w eksporcie .trace i tylko administrator może go wyczyścić. Godziny pochodzą z komputera każdego członka.',
  'journal.notice.ok': 'Rozumiem',
  'journal.notice.toast':
    'To wyszukiwanie zapisano w dzienniku wyszukiwań tablicy, kopiowanym do wszystkich jej członków. Aby go przejrzeć: przycisk „Dziennik wyszukiwań” na górnym pasku.',
  'journal.search': 'Szukaj w dzienniku…',
  'journal.filter.all': 'Wszyscy',
  'journal.filter.allStates': 'Wszystkie',
  'journal.filter.operator': 'Operator',
  'journal.state.ok': 'Znaleziono',
  'journal.state.empty': 'Brak wyników',
  'journal.state.degraded': 'Częściowe',
  'journal.state.blocked': 'Zablokowane',
  'journal.state.error': 'Błąd',
  'journal.state.cancelled': 'Anulowane',
  'journal.col.date': 'Data',
  'journal.col.operator': 'Operator',
  'journal.col.target': 'Cel',
  'journal.col.tools': 'Narzędzia',
  'journal.col.result': 'Wynik',
  'journal.col.duration': 'Czas trwania',
  'journal.tools.one': '{count} narzędzie',
  'journal.tools.few': '{count} narzędzia',
  'journal.tools.many': '{count} narzędzi',
  'journal.found.one': '{count} wynik',
  'journal.found.few': '{count} wyniki',
  'journal.found.many': '{count} wyników',
  'journal.added.one': '{count} dodana karta',
  'journal.added.few': '{count} dodane karty',
  'journal.added.many': '{count} dodanych kart',
  'journal.duration': '{seconds} s',
  'journal.fromFile': 'Przeanalizowany plik',
  'journal.imported': 'Zaimportowane',
  'journal.runError': 'Błąd wyszukiwania',
  'journal.locate': 'Pokaż kartę',
  'journal.conflict': 'W konflikcie',
  'journal.conflict.hint':
    'Istnieje kilka różnych wersji tego wpisu: jedna z nich mogła zostać zmieniona na innym komputerze.',
  'journal.empty': 'Nie zapisano jeszcze żadnego wyszukiwania.',
  'journal.noMatch': 'Żadne wyszukiwanie nie pasuje do filtrów.',
  'journal.clockNote': 'Godziny pochodzą z komputera każdego członka: mogą się różnić.',
  'journal.purgedRow': 'Dziennik wyczyszczony przez {by}, {date}',
  'journal.full':
    'Dziennik wyszukiwań jest pełny (5 000 wyszukiwań lub 4 MiB): nowe wyszukiwania nie są już zapisywane. Administrator może go wyczyścić.',
  'journal.omitted': 'Niewyświetlone starsze wpisy: {count}',
  'journal.showMore': 'Pokaż więcej ({count})',

  'journal.exportCsv': 'Eksportuj do CSV ({count})',
  'journal.exportMd': 'Eksportuj do Markdown ({count})',
  'journal.export.csvDone': 'Dziennik wyeksportowano do CSV.',
  'journal.export.mdDone': 'Dziennik wyeksportowano do Markdown.',
  'journal.purge': 'Wyczyść…',
  'journal.purgeConfirm.title': 'Wyczyścić dziennik wyszukiwań?',
  'journal.purgeConfirm.body':
    'Wszystkie wpisy zostaną usunięte u każdego członka, gdy tylko połączy się z tablicą (od razu u tych, którzy są już połączeni), a wiersz „Dziennik wyczyszczony przez…” pozostanie widoczny. Członek, który nie połączy się ponownie (wykluczony, cofnięte udostępnianie), zachowa swoją kopię. Czyszczenie nie gwarantuje usunięcia danych z dysku ani już zrobionych kopii: eksportów CSV lub Markdown, plików .trace wyeksportowanych z dziennikiem, komputerów nadal w wersji 1.9. Tej operacji nie można cofnąć.',
  'journal.purgeConfirm.confirm': 'Wyczyść',
  'journal.purgeDone': 'Dziennik wyszukiwań wyczyszczony (usunięte wpisy: {count}).',

  'journal.csv.date': 'Data',
  'journal.csv.operator': 'Operator',
  'journal.csv.kind': 'Typ',
  'journal.csv.target': 'Cel',
  'journal.csv.fromFile': 'Przeanalizowany plik',
  'journal.csv.tool': 'Narzędzie',
  'journal.csv.version': 'Wersja',
  'journal.csv.state': 'Stan',
  'journal.csv.reason': 'Przyczyna',
  'journal.csv.found': 'Wyniki',
  'journal.csv.added': 'Dodane karty',
  'journal.csv.duration': 'Czas trwania (s)',
  'journal.csv.runError': 'Błąd wyszukiwania',
  'journal.csv.imported': 'Zaimportowane',
  'journal.csv.conflict': 'W konflikcie',
  'journal.csv.id': 'Identyfikator',
  'journal.csv.yes': 'tak',
  'journal.csv.no': 'nie',
  'journal.md.title': 'Dziennik wyszukiwań',
  'journal.md.warning': 'Dziennik roboczy, orientacyjny, bez mocy dowodowej.',
  'journal.md.generated': 'Wygenerowano {date}',

  'journal.trace.title': 'Eksportuj tablicę',
  'journal.trace.include': 'Dołącz dziennik wyszukiwań ({count})',
  'journal.trace.warning':
    'Dziennik zawiera szukane wartości, często dane osobowe: dołącz go tylko wtedy, gdy odbiorca musi go zobaczyć.',
  'journal.trace.export': 'Eksportuj',

  'journal.results.exportCsv': 'Eksportuj do CSV',
  'journal.results.exportMd': 'Eksportuj do Markdown',
  'journal.results.csvDone': 'Listę wyeksportowano do CSV.',
  'journal.results.mdDone': 'Listę wyeksportowano do Markdown.',
  'journal.results.csv.site': 'Serwis',
  'journal.results.csv.title': 'Tytuł',
  'journal.results.csv.url': 'Adres',
  'journal.results.csv.state': 'Stan',
  'journal.results.csv.verification': 'Weryfikacja',
  'journal.results.csv.displayName': 'Wyświetlana nazwa',
  'journal.results.csv.bio': 'Bio',
  'journal.results.csv.eventDate': 'Data zdarzenia',
  'journal.results.csv.details': 'Szczegóły',
  'journal.results.csv.onBoard': 'Na tablicy',
  'journal.results.csv.available': 'Dostępne',
  'journal.results.md.title': 'Lista wyników',
  'journal.results.md.tool': 'Narzędzie',
  'journal.results.md.generated': 'Wygenerowano {date}'
}
