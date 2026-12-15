/**
 * Traductions du lot « arrange » (v2.0) : rangement automatique.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 *
 * Contenu (T-0019, lot C du rangement) :
 *  - deux modes neufs : « Par date de l'événement » (`event`) et « Désencombrer » (`declutter`).
 *    `arrange.mode.event` et `arrange.mode.declutter` sont recopiés AU CARACTÈRE PRÈS dans le
 *    menu natif (`src/main/menuText.ts`, `arrangeModes`) : tests/menuTemplate.test.ts et
 *    tests/arrangeMenu.test.ts comparent les deux. Apostrophe typographique ’ partout (React
 *    échapperait l'apostrophe droite et le test du menu chercherait le texte brut) ;
 *  - la tranche (« Une colonne par ») vaut désormais pour les DEUX modes par date : nouveau
 *    libellé `arrange.opt.bucketDates` et nouvelle infobulle d'« Auto » (le mode `event` peut
 *    aussi aller jusqu'à l'année : `arrange.unit.year`) ;
 *  - l'aperçu avant d'appliquer (option par poste du menu ▾, barre Appliquer / Annuler) ;
 *  - les messages des deux modes neufs. Le mode `event` reprend `arrange.doneByAdded*` (le texte
 *    ne parle pas de date d'ajout) avec sa propre note `arrange.undatedNote`.
 *  Polonais : « wydarzenie » comme l'onglet de la Chronologie (`timeline.tabEvents`).
 */
export const fr = {
  'arrange.mode.event': 'Par date de l’événement',
  'arrange.mode.event.hint':
    'Des colonnes de gauche à droite, du fait le plus ancien au plus récent ; les éléments sans date à la fin',
  'arrange.mode.event.title':
    'La Chronologie › « Événements » montre déjà ces dates, sur une frise à part. Ici, c’est le tableau lui-même qui est rangé. Une fourchette ou une durée compte à sa première date.',
  'arrange.mode.declutter': 'Désencombrer',
  'arrange.mode.declutter.hint': 'Écarte seulement les éléments qui se chevauchent, sans rien réorganiser',
  'arrange.opt.bucketDates': 'Une colonne par (modes par date)',
  'arrange.opt.bucket.autoTitleDates':
    'Jour, semaine ou mois selon l’étendue des dates (12 colonnes au plus par unité) ; par date de l’événement, aussi par année',
  'arrange.opt.preview': 'Aperçu avant d’appliquer',
  'arrange.opt.preview.hint': 'Le résultat s’affiche en pointillés ; rien ne bouge avant « Appliquer »',
  'arrange.unit.year': 'par année',
  'arrange.undatedNote': ', la dernière pour {undated} élément(s) sans date',
  'arrange.nothingEventDates':
    'Rien à ranger par date de l’événement : aucun élément visible n’a de date d’événement (section « Datation de l’événement » du panneau de l’élément).',
  'arrange.declutterDone': '{count} élément(s) écarté(s) — {undo} pour annuler',
  'arrange.declutterDoneNoShortcut': '{count} élément(s) écarté(s)',
  'arrange.declutterTidy': 'Rien ne se chevauche : rien à écarter.',
  'arrange.preview.label': 'Aperçu du rangement',
  'arrange.preview.text': 'Aperçu « {mode} » : {count} élément(s) à déplacer{zones}. Rien n’est encore modifié.',
  'arrange.preview.zonesNote': ', {zones} zone(s) à agrandir',
  'arrange.preview.apply': 'Appliquer',
  'arrange.preview.keys': 'Entrée : appliquer · Échap : annuler',
  'arrange.preview.cancelledChanged': 'Aperçu annulé : le tableau a changé pendant l’aperçu.',
  // Relecture transversale : messages exacts avec une sélection, et annulation non liée au document.
  'arrange.nothingEventDatesSelection':
    'Rien à ranger par date de l’événement : aucun élément sélectionné et visible n’a de date d’événement (section « Datation de l’événement » du panneau de l’élément).',
  'arrange.declutterTidySelection': 'Aucun élément sélectionné et visible ne chevauche un autre : rien à écarter.',
  'arrange.preview.cancelled': 'Aperçu annulé.',
  'arrange.preview.cancelledReadOnly': 'Aperçu annulé : vous ne pouvez plus modifier ce tableau.',
  // T-0037 : avec une sélection (au moins 2 éléments), rien ne bouge → « la sélection », pas « le tableau ».
  'arrange.tidySelection': 'La sélection est déjà rangée : rien à déplacer.'
} as const

export const en: Record<keyof typeof fr, string> = {
  'arrange.mode.event': 'By event date',
  'arrange.mode.event.hint': 'Columns from left to right, earliest fact to latest; undated items at the end',
  'arrange.mode.event.title':
    'Timeline › “Events” already shows these dates, on a separate timeline. Here the board itself is arranged. A date range or a duration counts at its first date.',
  'arrange.mode.declutter': 'Declutter',
  'arrange.mode.declutter.hint': 'Only moves overlapping items apart, without rearranging anything',
  'arrange.opt.bucketDates': 'One column per (date modes)',
  'arrange.opt.bucket.autoTitleDates':
    'Day, week or month, depending on the date range (at most 12 columns per unit); by event date, also by year',
  'arrange.opt.preview': 'Preview before applying',
  'arrange.opt.preview.hint': 'The result is shown as dashed outlines; nothing moves until “Apply”',
  'arrange.unit.year': 'by year',
  'arrange.undatedNote': ', the last one for {undated} item(s) without a date',
  'arrange.nothingEventDates':
    'Nothing to arrange by event date: no visible item has an event date (“Event dating” section of the item panel).',
  'arrange.declutterDone': '{count} item(s) moved apart — {undo} to undo',
  'arrange.declutterDoneNoShortcut': '{count} item(s) moved apart',
  'arrange.declutterTidy': 'Nothing overlaps: nothing to move apart.',
  'arrange.preview.label': 'Arrangement preview',
  'arrange.preview.text': '“{mode}” preview: {count} item(s) to move{zones}. Nothing has changed yet.',
  'arrange.preview.zonesNote': ', {zones} zone(s) to enlarge',
  'arrange.preview.apply': 'Apply',
  'arrange.preview.keys': 'Enter: apply · Esc: cancel',
  'arrange.preview.cancelledChanged': 'Preview cancelled: the board changed during the preview.',
  'arrange.nothingEventDatesSelection':
    'Nothing to arrange by event date: no visible selected item has an event date (“Event dating” section of the item panel).',
  'arrange.declutterTidySelection': 'No visible selected item overlaps another: nothing to move apart.',
  'arrange.preview.cancelled': 'Preview cancelled.',
  'arrange.preview.cancelledReadOnly': 'Preview cancelled: you can no longer edit this board.',
  'arrange.tidySelection': 'The selection is already tidy: nothing to move.'
}

export const pl: Record<keyof typeof fr, string> = {
  'arrange.mode.event': 'Według daty wydarzenia',
  'arrange.mode.event.hint':
    'Kolumny od lewej do prawej, od najwcześniejszego faktu do najpóźniejszego; elementy bez daty na końcu',
  'arrange.mode.event.title':
    'Oś czasu › „Wydarzenia” pokazuje już te daty, na osobnej osi. Tutaj porządkowana jest sama tablica. Przedział lub okres liczy się według pierwszej daty.',
  'arrange.mode.declutter': 'Rozsuń nakładające się',
  'arrange.mode.declutter.hint': 'Rozsuwa tylko nakładające się elementy, niczego nie przestawiając',
  'arrange.opt.bucketDates': 'Jedna kolumna na (tryby według daty)',
  'arrange.opt.bucket.autoTitleDates':
    'Dzień, tydzień lub miesiąc, zależnie od zakresu dat (najwyżej 12 kolumn na jednostkę); według daty wydarzenia także rok',
  'arrange.opt.preview': 'Podgląd przed zastosowaniem',
  'arrange.opt.preview.hint': 'Wynik pokazuje się jako przerywane obrysy; nic się nie przesuwa przed „Zastosuj”',
  'arrange.unit.year': 'według lat',
  'arrange.undatedNote': '; ostatnia dla elementów bez daty: {undated}',
  'arrange.nothingEventDates':
    'Nic do uporządkowania według daty wydarzenia: żaden widoczny element nie ma daty wydarzenia (sekcja „Datowanie wydarzenia” w panelu elementu).',
  'arrange.declutterDone': 'Rozsunięto elementy: {count} — {undo}, aby cofnąć',
  'arrange.declutterDoneNoShortcut': 'Rozsunięto elementy: {count}',
  'arrange.declutterTidy': 'Nic się nie nakłada: nie ma czego rozsuwać.',
  'arrange.preview.label': 'Podgląd porządkowania',
  'arrange.preview.text': 'Podgląd „{mode}”: elementy do przesunięcia: {count}{zones}. Nic jeszcze nie zmieniono.',
  'arrange.preview.zonesNote': ', strefy do powiększenia: {zones}',
  'arrange.preview.apply': 'Zastosuj',
  'arrange.preview.keys': 'Enter: zastosuj · Esc: anuluj',
  'arrange.preview.cancelledChanged': 'Podgląd anulowany: tablica zmieniła się w trakcie podglądu.',
  'arrange.nothingEventDatesSelection':
    'Nic do uporządkowania według daty wydarzenia: żaden zaznaczony widoczny element nie ma daty wydarzenia (sekcja „Datowanie wydarzenia” w panelu elementu).',
  'arrange.declutterTidySelection': 'Żaden zaznaczony widoczny element nie nakłada się na inny: nie ma czego rozsuwać.',
  'arrange.preview.cancelled': 'Podgląd anulowany.',
  'arrange.preview.cancelledReadOnly': 'Podgląd anulowany: nie możesz już edytować tej tablicy.',
  'arrange.tidySelection': 'Zaznaczenie jest już uporządkowane: nie ma czego przesuwać.'
}
