/**
 * Traductions du lot « packs » (v2.0) : packs de modules, noms des modules.
 *
 * Règles (détail dans `./index.ts`) :
 *  - ce fichier n'ajoute que des clés NEUVES, dans les trois langues à la fois ;
 *  - pour changer un texte existant, créer une clé neuve ici et y brancher le code : reprendre
 *    une clé de `fr.ts` casse le typecheck (TS2783), reprendre celle d'un autre lot aussi (TS2344) ;
 *  - seule la session qui tient ce lot modifie ce fichier.
 *
 * Contenu (T-0016, L7 ; table des packs dans src/shared/modulePacks.ts) :
 *  - `packs.name.<id>` et `packs.desc.<id>` : nom et phrase de chacun des 8 packs (PACK_IDS),
 *    repris par le Market, le clic droit et l'assistant du premier lancement (L9) ;
 *  - `packs.menu.*` : clic droit (« Recherche de pseudo complète », « Lancer le groupe »,
 *    « Outils externes ») ; `packs.addons.ready` remplace `modules.addons.ready`, qui cite
 *    encore « Modules ▸ Add-ons » ;
 *  - `packs.market.*` : sections et bouton « Installer le pack », « à cocher vous-même »,
 *    licences du code et des données ; `packs.badge.*` : « Jamais essayé en réel » (D12) ;
 *  - `packs.network.*`, `packs.moduleCount.*`, `packs.included.*`, `packs.toAdd.*` : niveau
 *    réseau et comptes d'un pack (packNetwork ; niveau 'few' → `packs.network.someSites`, 'many'
 *    → `packs.network.manySites`, null → rien à afficher ; hôtes : `modules.addons.contacts`).
 *  Les noms des MODULES ne sont pas ici : table de données src/shared/moduleNames.ts.
 *  Pluriels (`.one` / `.few` / `.many`) : à passer par `tn()`. Aucune apostrophe droite ni « @ »
 *  dans les textes (tests/modulePacks.test.ts). Polonais non relu par un locuteur natif (D22).
 */
export const fr = {
  // ——— Les 8 packs (ordre de PACK_IDS) ———
  'packs.name.pseudo': 'Pseudos et comptes',
  'packs.name.email': 'Adresses e-mail',
  'packs.name.phone': 'Numéros de téléphone',
  'packs.name.domain': 'Domaines et sites web',
  'packs.name.ip': 'Adresses IP',
  'packs.name.company': 'Entreprises et organisations',
  'packs.name.person': 'Personnes (recherche sensible)',
  'packs.name.places': 'Lieux, images et cryptomonnaies',
  'packs.desc.pseudo':
    'Comptes publics liés à un pseudo : de nombreux sites publics, plus GitHub, Keybase, DEV, Bluesky et Mastodon.',
  'packs.desc.email': 'Profils publics, avatar et domaine d’une adresse e-mail.',
  'packs.desc.phone': 'Pays, opérateur d’origine et type de ligne d’un numéro de téléphone.',
  'packs.desc.domain': 'Enregistrements DNS, enregistrement du domaine, archives du Web et fuites de données connues.',
  'packs.desc.ip': 'Titulaire, réseau et localisation approximative d’une adresse IP.',
  'packs.desc.company':
    'Registres officiels d’entreprises : France et identifiant LEI mondial ; Norvège, Finlande, Tchéquie et Pologne par un module à cocher vous-même.',
  'packs.desc.person':
    'Candidats homonymes pour le nom d’une personne, jamais une identification. Lancé seulement à votre demande.',
  'packs.desc.places': 'Adresses en France, adresses Bitcoin et métadonnées des images.',

  // ——— Clic droit « Modules ▸ » ———
  'packs.menu.fullPseudo': 'Recherche de pseudo complète',
  'packs.menu.fullPseudoHint':
    'La recherche multi-sites et les profils publics installés, en une seule recherche : jusqu’à {sites} sites ou services, {seconds} s au plus. Une seule recherche de ce genre à la fois.',
  'packs.menu.fullPseudoConfirm':
    'La recherche de pseudo complète va être lancée sur {count} fiches : jusqu’à {sites} sites ou services contactés pour chacune, une recherche à la fois. Continuer ?',
  'packs.menu.fullPseudoMissing': 'Non compris (absent, désactivé ou incompatible) : {names}',
  'packs.menu.runGroup': 'Lancer le groupe',
  'packs.menu.runGroupHint':
    'Lance ensemble les modules de ce groupe, sauf ceux qui se lancent un par un. Jamais les outils externes.',
  'packs.menu.externalTools': 'Outils externes',
  'packs.addons.ready': 'Prêt : clic droit sur une entité compatible → {modules} ▸ {tools}.',

  // ——— Market ———
  'packs.market.installPack': 'Installer le pack',
  'packs.market.installPackHint':
    'Installe un à un les modules du Market de ce pack, sauf ceux marqués « {optin} ». Les outils externes s’installent depuis leur fiche.',
  'packs.market.installProgress': 'Installation {index} sur {total} : {name}…',
  'packs.market.installDone.one': '« {pack} » : {count} module installé.',
  'packs.market.installDone.few': '« {pack} » : {count} modules installés.',
  'packs.market.installDone.many': '« {pack} » : {count} modules installés.',
  'packs.market.installNothing': '« {pack} » : rien à installer, ses modules sont déjà là.',
  'packs.market.installStopped': '« {pack} » : installation arrêtée sur « {name} ». {reason}',
  'packs.market.installFailed': '« {name} » non installé. {reason}',
  'packs.market.installInterrupted.one': '« {pack} » : installation interrompue, {count} module non installé.',
  'packs.market.installInterrupted.few': '« {pack} » : installation interrompue, {count} modules non installés.',
  'packs.market.installInterrupted.many': '« {pack} » : installation interrompue, {count} modules non installés.',
  'packs.market.optIn': 'À cocher vous-même',
  'packs.market.optInHint':
    'Un pack ne l’installe jamais d’office : ajoutez-le vous-même depuis sa fiche si vous en avez besoin.',
  'packs.market.codeLicense': 'Licence du code',
  'packs.market.dataLicense': 'Licence des données',
  'packs.market.dataSource': 'Source des données',
  'packs.market.packsFact': 'Packs',
  'packs.market.other': 'Autres modules',
  'packs.market.noticeEnglish': '(texte en anglais)',
  'packs.badge.neverTried': 'Jamais essayé en réel',
  'packs.badge.neverTriedHint':
    'Ce module n’a pas encore été essayé sur les vrais services qu’il interroge : ses résultats peuvent être incomplets ou faux. Vérifiez-les avant de vous y fier.',

  // ——— Niveau réseau et comptes d’un pack (Market, assistant L9) ———
  'packs.network.offline': 'Hors ligne : ne contacte aucun site ni service',
  'packs.network.someSites.one': 'Peu de sites : {count} site ou service',
  'packs.network.someSites.few': 'Peu de sites : {count} sites ou services',
  'packs.network.someSites.many': 'Peu de sites : {count} sites ou services',
  'packs.network.manySites.one': 'Beaucoup de sites : {count} site ou service',
  'packs.network.manySites.few': 'Beaucoup de sites : {count} sites ou services',
  'packs.network.manySites.many': 'Beaucoup de sites : {count} sites ou services',
  'packs.network.moreHosts.one': '+ {count} autre',
  'packs.network.moreHosts.few': '+ {count} autres',
  'packs.network.moreHosts.many': '+ {count} autres',
  'packs.moduleCount.one': '{count} module',
  'packs.moduleCount.few': '{count} modules',
  'packs.moduleCount.many': '{count} modules',
  'packs.included.one': '{count} module inclus',
  'packs.included.few': '{count} modules inclus',
  'packs.included.many': '{count} modules inclus',
  'packs.toAdd.one': '{count} module à ajouter depuis le Market',
  'packs.toAdd.few': '{count} modules à ajouter depuis le Market',
  'packs.toAdd.many': '{count} modules à ajouter depuis le Market'
} as const

export const en: Record<keyof typeof fr, string> = {
  'packs.name.pseudo': 'Usernames and accounts',
  'packs.name.email': 'Email addresses',
  'packs.name.phone': 'Phone numbers',
  'packs.name.domain': 'Domains and websites',
  'packs.name.ip': 'IP addresses',
  'packs.name.company': 'Companies and organizations',
  'packs.name.person': 'People (sensitive search)',
  'packs.name.places': 'Places, images and cryptocurrencies',
  'packs.desc.pseudo': 'Public accounts linked to a username: many public sites, plus GitHub, Keybase, DEV, Bluesky and Mastodon.',
  'packs.desc.email': 'Public profiles, avatar and domain of an email address.',
  'packs.desc.phone': 'Country, original carrier and line type of a phone number.',
  'packs.desc.domain': 'DNS records, domain registration, web archives and known data breaches.',
  'packs.desc.ip': 'Holder, network and approximate location of an IP address.',
  'packs.desc.company':
    'Official company registers: France and global LEI; Norway, Finland, Czechia and Poland through a module you add yourself.',
  'packs.desc.person': 'Namesake candidates for a person’s name, never an identification. Runs only when you ask.',
  'packs.desc.places': 'Addresses in France, Bitcoin addresses and image metadata.',

  'packs.menu.fullPseudo': 'Full username search',
  'packs.menu.fullPseudoHint':
    'The multi-site search and the installed public-profile modules, in a single search: up to {sites} sites or services, {seconds} s at most. Only one search of this kind at a time.',
  'packs.menu.fullPseudoConfirm':
    'The full username search is about to run on {count} cards: up to {sites} sites or services contacted for each, one search at a time. Continue?',
  'packs.menu.fullPseudoMissing': 'Not included (missing, disabled or incompatible): {names}',
  'packs.menu.runGroup': 'Run the group',
  'packs.menu.runGroupHint': 'Runs this group’s modules together, except those that run one at a time. Never the external tools.',
  'packs.menu.externalTools': 'External tools',
  'packs.addons.ready': 'Ready: right-click a compatible entity → {modules} ▸ {tools}.',

  'packs.market.installPack': 'Install the pack',
  'packs.market.installPackHint':
    'Installs this pack’s Market modules one by one, except those marked “{optin}”. External tools are installed from their own page.',
  'packs.market.installProgress': 'Installing {index} of {total}: {name}…',
  'packs.market.installDone.one': '“{pack}”: {count} module installed.',
  'packs.market.installDone.few': '“{pack}”: {count} modules installed.',
  'packs.market.installDone.many': '“{pack}”: {count} modules installed.',
  'packs.market.installNothing': '“{pack}”: nothing to install, its modules are already here.',
  'packs.market.installStopped': '“{pack}”: installation stopped at “{name}”. {reason}',
  'packs.market.installFailed': '“{name}” not installed. {reason}',
  'packs.market.installInterrupted.one': '“{pack}”: installation interrupted, {count} module not installed.',
  'packs.market.installInterrupted.few': '“{pack}”: installation interrupted, {count} modules not installed.',
  'packs.market.installInterrupted.many': '“{pack}”: installation interrupted, {count} modules not installed.',
  'packs.market.optIn': 'Add it yourself',
  'packs.market.optInHint': 'A pack never installs it for you: add it yourself from its page if you need it.',
  'packs.market.codeLicense': 'Code licence',
  'packs.market.dataLicense': 'Data licence',
  'packs.market.dataSource': 'Data source',
  'packs.market.packsFact': 'Packs',
  'packs.market.other': 'Other modules',
  'packs.market.noticeEnglish': '(text in English)',
  'packs.badge.neverTried': 'Never tried live',
  'packs.badge.neverTriedHint':
    'This module has not yet been tried against the real services it queries: its results may be incomplete or wrong. Check them before relying on them.',

  'packs.network.offline': 'Offline: contacts no site or service',
  'packs.network.someSites.one': 'Few sites: {count} site or service',
  'packs.network.someSites.few': 'Few sites: {count} sites or services',
  'packs.network.someSites.many': 'Few sites: {count} sites or services',
  'packs.network.manySites.one': 'Many sites: {count} site or service',
  'packs.network.manySites.few': 'Many sites: {count} sites or services',
  'packs.network.manySites.many': 'Many sites: {count} sites or services',
  'packs.network.moreHosts.one': '+ {count} more',
  'packs.network.moreHosts.few': '+ {count} more',
  'packs.network.moreHosts.many': '+ {count} more',
  'packs.moduleCount.one': '{count} module',
  'packs.moduleCount.few': '{count} modules',
  'packs.moduleCount.many': '{count} modules',
  'packs.included.one': '{count} module included',
  'packs.included.few': '{count} modules included',
  'packs.included.many': '{count} modules included',
  'packs.toAdd.one': '{count} module to add from the Market',
  'packs.toAdd.few': '{count} modules to add from the Market',
  'packs.toAdd.many': '{count} modules to add from the Market'
}

export const pl: Record<keyof typeof fr, string> = {
  'packs.name.pseudo': 'Pseudonimy i konta',
  'packs.name.email': 'Adresy e-mail',
  'packs.name.phone': 'Numery telefonów',
  'packs.name.domain': 'Domeny i strony internetowe',
  'packs.name.ip': 'Adresy IP',
  'packs.name.company': 'Firmy i organizacje',
  'packs.name.person': 'Osoby (wyszukiwanie wrażliwe)',
  'packs.name.places': 'Miejsca, obrazy i kryptowaluty',
  'packs.desc.pseudo':
    'Publiczne konta powiązane z pseudonimem: wiele publicznych serwisów oraz GitHub, Keybase, DEV, Bluesky i Mastodon.',
  'packs.desc.email': 'Publiczne profile, awatar i domena adresu e-mail.',
  'packs.desc.phone': 'Kraj, pierwotny operator i rodzaj linii numeru telefonu.',
  'packs.desc.domain': 'Rekordy DNS, rejestracja domeny, archiwa internetu i znane wycieki danych.',
  'packs.desc.ip': 'Właściciel, sieć i przybliżona lokalizacja adresu IP.',
  'packs.desc.company':
    'Oficjalne rejestry przedsiębiorstw: Francja i globalny identyfikator LEI; Norwegia, Finlandia, Czechy i Polska przez moduł do dodania samodzielnie.',
  'packs.desc.person':
    'Kandydaci o tym samym imieniu i nazwisku, nigdy identyfikacja. Uruchamiane tylko na Twoje żądanie.',
  'packs.desc.places': 'Adresy we Francji, adresy Bitcoin i metadane obrazów.',

  'packs.menu.fullPseudo': 'Pełne wyszukiwanie pseudonimu',
  'packs.menu.fullPseudoHint':
    'Wyszukiwanie w wielu serwisach i zainstalowane moduły profili publicznych w jednym wyszukiwaniu: do {sites} witryn lub usług, najwyżej {seconds} s. Tylko jedno takie wyszukiwanie naraz.',
  'packs.menu.fullPseudoConfirm':
    'Pełne wyszukiwanie pseudonimu zostanie uruchomione dla {count} kart: do {sites} odpytywanych witryn lub usług dla każdej, po jednym wyszukiwaniu naraz. Kontynuować?',
  'packs.menu.fullPseudoMissing': 'Pominięte (brak, wyłączone lub niezgodne): {names}',
  'packs.menu.runGroup': 'Uruchom grupę',
  'packs.menu.runGroupHint':
    'Uruchamia razem moduły tej grupy, z wyjątkiem uruchamianych pojedynczo. Nigdy narzędzi zewnętrznych.',
  'packs.menu.externalTools': 'Narzędzia zewnętrzne',
  'packs.addons.ready': 'Gotowe: kliknij prawym przyciskiem zgodną encję → {modules} ▸ {tools}.',

  'packs.market.installPack': 'Zainstaluj pakiet',
  'packs.market.installPackHint':
    'Instaluje po kolei moduły z Marketu z tego pakietu, z wyjątkiem oznaczonych „{optin}”. Narzędzia zewnętrzne instaluje się z ich karty.',
  'packs.market.installProgress': 'Instalowanie {index} z {total}: {name}…',
  'packs.market.installDone.one': '„{pack}”: zainstalowano {count} moduł.',
  'packs.market.installDone.few': '„{pack}”: zainstalowano {count} moduły.',
  'packs.market.installDone.many': '„{pack}”: zainstalowano {count} modułów.',
  'packs.market.installNothing': '„{pack}”: nic do zainstalowania, jego moduły już są.',
  'packs.market.installStopped': '„{pack}”: instalacja przerwana na „{name}”. {reason}',
  'packs.market.installFailed': 'Nie zainstalowano „{name}”. {reason}',
  'packs.market.installInterrupted.one': '„{pack}”: instalacja przerwana, niezainstalowane moduły: {count}.',
  'packs.market.installInterrupted.few': '„{pack}”: instalacja przerwana, niezainstalowane moduły: {count}.',
  'packs.market.installInterrupted.many': '„{pack}”: instalacja przerwana, niezainstalowane moduły: {count}.',
  'packs.market.optIn': 'Do dodania samodzielnie',
  'packs.market.optInHint':
    'Pakiet nigdy nie instaluje go automatycznie: dodaj go samodzielnie z jego karty, jeśli go potrzebujesz.',
  'packs.market.codeLicense': 'Licencja kodu',
  'packs.market.dataLicense': 'Licencja danych',
  'packs.market.dataSource': 'Źródło danych',
  'packs.market.packsFact': 'Pakiety',
  'packs.market.other': 'Inne moduły',
  'packs.market.noticeEnglish': '(tekst po angielsku)',
  'packs.badge.neverTried': 'Nie testowano na żywo',
  'packs.badge.neverTriedHint':
    'Ten moduł nie był jeszcze testowany z prawdziwymi usługami, z którymi się łączy: wyniki mogą być niepełne lub błędne. Sprawdź je, zanim zaczniesz na nich polegać.',

  'packs.network.offline': 'Offline: nie łączy się z żadną witryną ani usługą',
  'packs.network.someSites.one': 'Niewiele witryn: {count} witryna lub usługa',
  'packs.network.someSites.few': 'Niewiele witryn: {count} witryny lub usługi',
  'packs.network.someSites.many': 'Niewiele witryn: {count} witryn lub usług',
  'packs.network.manySites.one': 'Wiele witryn: {count} witryna lub usługa',
  'packs.network.manySites.few': 'Wiele witryn: {count} witryny lub usługi',
  'packs.network.manySites.many': 'Wiele witryn: {count} witryn lub usług',
  'packs.network.moreHosts.one': '+ {count} więcej',
  'packs.network.moreHosts.few': '+ {count} więcej',
  'packs.network.moreHosts.many': '+ {count} więcej',
  'packs.moduleCount.one': '{count} moduł',
  'packs.moduleCount.few': '{count} moduły',
  'packs.moduleCount.many': '{count} modułów',
  'packs.included.one': '{count} moduł w zestawie',
  'packs.included.few': '{count} moduły w zestawie',
  'packs.included.many': '{count} modułów w zestawie',
  'packs.toAdd.one': '{count} moduł do dodania z Marketu',
  'packs.toAdd.few': '{count} moduły do dodania z Marketu',
  'packs.toAdd.many': '{count} modułów do dodania z Marketu'
}
