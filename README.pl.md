<p align="center">
  <img src="docs/assets/bannerpng.png" alt="COSINT — wspólna tablica śledcza OSINT" width="100%">
</p>

<p align="center">
  <a href="./README.md">English</a> · <a href="./README.fr.md">Français</a> · <b>Polski</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/wersja-2.0.0-06b6d4" alt="Wersja">
  <img src="https://img.shields.io/badge/licencja-MIT-3fbf6a" alt="Licencja">
  <img src="https://img.shields.io/badge/platforma-Windows%20·%20Linux-8b5cf6" alt="Platforma">
  <img src="https://img.shields.io/badge/testy-4682%20zielone-3fbf6a" alt="Testy">
  <img src="https://img.shields.io/badge/telemetria-brak-ef4444" alt="Brak telemetrii">
  <img src="https://img.shields.io/badge/Electron%20·%20React%20·%20Yjs-1f2937" alt="Zbudowano z">
</p>

<p align="center">
  <i>Mapuj jednostki, łącz je, dołączaj źródła i buduj sprawę wizualnie —<br>
  samodzielnie lub w czasie rzeczywistym ze współpracownikami, bez centralnego serwera przechowującego Twoje tablice.</i>
</p>

---

## ✨ Czym jest COSINT?

**COSINT** to desktopowa **tablica śledcza do pracy OSINT**. Umieszczaj jednostki na kanwie
(osoby, konta, numery telefonów, domeny, adresy IP, portfele krypto, pojazdy, wydarzenia,
miejsca…), łącz je, oceniaj i dołączaj źródła, i obserwuj, jak sprawa nabiera kształtu —
**samodzielnie lub wspólnie w czasie rzeczywistym**.

Sedno: **nie ma żadnego zaplecza serwerowego.** Uczestnicy synchronizują się **bezpośrednio**,
z szyfrowaniem od końca do końca, a treść tablic nie przechodzi przez żaden serwer, chyba że
w Ustawieniach zostanie dodany serwer TURN (pozostaje tam zaszyfrowana).

> 🌍 **Trójjęzyczny:** interfejs jest dostępny w językach **francuskim, angielskim i polskim**.
> Wybierz język przy pobieraniu/instalacji (selektor instalatora) lub w dowolnej chwili
> w **Ustawienia → Wygląd**; domyślnie zgodnie z językiem systemu.

<table>
<tr>
<td width="50%" valign="top">

### 🔒 Prywatny z założenia
Bez konta, bez chmury, bez telemetrii. Treść płynie **od uczestnika do uczestnika** przez
WebRTC, **szyfrowana od końca do końca (AES-GCM)**, z kluczem, który nigdy nie opuszcza Twoich komputerów.

</td>
<td width="50%" valign="top">

### 🧭 Stworzony do realnej pracy śledczej
~90 typów jednostek, oceniane źródła (skala Admiralicji), odznaki statusu, bogate połączenia,
dwie osie czasu, eksport CSV/PNG/`.trace`, własne typy jednostek dla każdej tablicy.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🌐 Na Twój sposób
Online w czasie rzeczywistym, **całkowicie offline** lub w trybie **w pełni lokalnym**, który
kontaktuje *tylko* skonfigurowane serwery wewnętrzne (poza sprawdzaniem aktualizacji, które
możesz wyłączyć) — z dowodem na żywo, z czym się łączy.

</td>
<td width="50%" valign="top">

### 🧩 Brak uwięzienia
Wszystko jest przenośnym plikiem `.trace` (JSON) na Twoim dysku. Kopiuj węzły, obrazy i całe
podgrafy do schowka i wklejaj je gdziekolwiek.

</td>
</tr>
</table>

---

## 🚀 Nowości w 2.0

### 🧩 Moduły OSINT

- **Wyszukiwanie prosto z tablicy.** Prawy klik na encji → **Moduły ▸** pokazuje tylko
  moduły, które akceptują jej typ (nazwa użytkownika, e-mail, domena, telefon, profil…).
  Wyniki pojawiają się jako **powiązane encje** wokół niej: profil, identyfikator, nazwa
  wyświetlana, inne adresy. Są synchronizowane u wszystkich uczestników, a **jedno Ctrl+Z**
  usuwa je wszystkie.
- **Menu uporządkowane według pakietów.** W **Moduły ▸** wpisy występują w tej kolejności:
  **Pełne wyszukiwanie pseudonimu** (tylko dla nazwy użytkownika lub aliasu), **Wszystkie
  zgodne moduły**, po jednym podmenu na pakiet (z przyciskiem **Uruchom grupę**; pakiet,
  który ma tylko jeden moduł dla tej encji, pokazuje ten moduł bezpośrednio), **Inne
  moduły** (te, które utworzyłeś lub zaimportowałeś) i na końcu **Narzędzia zewnętrzne**
  (dodatki). **Uruchom grupę** nigdy nie uruchamia narzędzia zewnętrznego ani modułu, który
  trzeba uruchomić samodzielnie (wyszukiwanie w wielu serwisach, wyszukiwanie po nazwisku).
- **Market** (przycisk na pasku narzędzi) wyświetla zainstalowane moduły (kontaktowane
  domeny, poziom zaufania, powód odrzucenia). **Utworzysz tam własny moduł**, w zakładce
  *Utwórz moduł*, z szablonu adresu URL, np. `https://site.tld/@{target}`, bez wychodzenia
  z aplikacji.
- **15 gotowych modułów** (wymienionych tu według identyfikatora; aplikacja pokazuje je pod
  nazwami w Twoim języku), wszystkie korzystają z publicznych, udokumentowanych źródeł
  **bez klucza API**, nigdy nie zwracają haseł ani danych logowania i nie używają żadnego
  formularza rejestracji, logowania ani odzyskiwania hasła:
  - **Nazwa użytkownika**: `mastodon_profile`, `github_profile` (także konta
    społecznościowe powiązane z profilem, tak jak zadeklarował je użytkownik),
    `keybase_profile` (potwierdzone konta), `devto_profile`, `bluesky_profile` (także dla
    Konto / profil), `username_sites` (szuka pseudonimu na 151 publicznych witrynach;
    uruchamiasz go sam);
  - **E-mail**: `gravatar_profile` (wysyłany jest tylko skrót SHA-256), `disposable_email`
    (lista offline), `dns_records` (MX, SPF, DMARC), `email_footprint` (to, co właściciel
    adresu sam opublikował);
  - **Domena**: `dns_records` (A, AAAA, MX, NS, TXT, DMARC, a następnie CAA, SOA, DNSSEC,
    HTTPS, MTA-STS, TLS-RPT, BIMI i nazwa odwrotna najwyżej dwóch adresów),
    `rdap_domain` (rejestrator, daty), `wayback_snapshots`
    (historia archiwizacji), `hibp_breach_catalog` (znane wycieki organizacji, bez
    wyszukiwania po adresie e-mail), `disposable_email`;
  - **Telefon**: `phone_parse` (offline: kraj, typ linii, strefa czasowa oraz, dla Francji,
    pierwotny dysponent zakresu numerów i kategoria użycia według regulatora);
  - **Obraz**: `avatar_owner_lookup` (znajduje konto stojące za adresem awatara GitHub
    lub mastodon.social; to nie jest odwrotne wyszukiwanie obrazem).
- **Co znajdują „uniwersalne” wyszukiwania, a czego nie znajdują:**
  - **Pseudonim** (`username_sites`): witryny, spośród 151, na których istnieje konto o tej
    nazwie. Powyżej 6 kont są zebrane na jednej karcie wyników; w przeciwnym razie każde
    konto dostaje własną kartę. Wynik to trop, nie dowód: „ktoś używa tu tej
    nazwy”, a nie „to ta sama osoba”. Celowo mniej witryn niż w Sherlocku czy Maigret:
    COSINT przedstawia się uczciwie, przestrzega `robots.txt` i nie udaje przeglądarki
    (Instagram, Facebook, Reddit, X… nie są objęte). Witryny dla dorosłych, randkowe,
    zdrowotne i polityczne nigdy nie są odpytywane. Uruchamiasz je sam, jedno wyszukiwanie
    naraz; trwa około 10–20 sekund (zmierzone dwukrotnie). **Moduły ▸ › Pełne wyszukiwanie
    pseudonimu** uruchamia je razem z profilami GitHub, Keybase, DEV, Bluesky i Mastodon
    w jednym przebiegu: do 156 witryn lub usług, najwyżej 110 sekund. W prawdziwym teście
    trwało to około 23 sekund; w dwóch przebiegach 140–141 z 151 witryn dało wyraźną
    odpowiedź, a pozostałe (blokady Cloudflare lub captcha, błędy sieci) jej nie dały.
  - **E-mail** (`email_footprint`): awatar Libravatar, konto GitHub pokazujące ten adres,
    rodzaj adresu. **Nie** mówi, na jakich
    witrynach istnieje konto ani czy skrzynka istnieje: jedyny sposób, by to sprawdzić,
    prowadzi przez formularze rejestracji lub odzyskiwania hasła, co może zaalarmować
    daną osobę. To pozostaje w dodatku Holehe.
  - **Telefon** (`phone_parse`, nic nie jest wysyłane): kraj, typ linii, operator, któremu
    pierwotnie przydzielono zakres, kategoria zakresu we Francji. **Nie** mówi, do kogo
    należy numer, kto jest obecnym operatorem ani czy numer ma konto WhatsApp, Telegram
    lub Signal: nic legalnego i darmowego tego nie podaje.
  - **Imię i nazwisko** (`person_name_search`, do zainstalowania z Marketu): **kandydaci**
    z ośmiu publicznych źródeł, na osobnej liście. Imię i nazwisko nikogo nie
    identyfikuje: każdy wiersz to osoba o tym samym nazwisku, dopóki tego nie sprawdzisz,
    a na karcie osoby nic nie jest zapisywane: datowany wiersz podsumowujący wyszukiwanie
    widać na górze okna wyników (tylko wyszukiwanie bez żadnego kandydata zapisuje go na
    karcie).
- **Twój adres IP i Twoja anonimowość.** Każde wyszukiwanie online uruchomione z COSINT wychodzi
  z Twojego własnego połączenia: każda odpytywana witryna lub usługa widzi Twój adres IP i może
  go zapisać razem z wyszukiwaną wartością. COSINT niczego nie anonimizuje (brak proxy, sieci Tor
  i wbudowanego VPN). W przypadku dochodzenia wrażliwego lub ryzykownego włącz VPN lub skorzystaj
  z innej sieci **przed** uruchomieniem; VPN ukrywa adres IP, a nie wyszukiwaną wartość.
  Musi to być VPN obejmujący cały komputer: rozszerzenie przeglądarki nie chroni COSINT.
  Przypomnienie pojawia się przed wyszukiwaniem, które korzysta z modułu nieoznaczonego jako
  „offline”, z modułu własnego (utworzonego lub zaimportowanego) albo z dodatku łączącego się
  z witrynami (Holehe prosi zamiast tego o własne potwierdzenie). Moduły COSINT oznaczone jako
  „offline” niczego nie wysyłają. Tryb w pełni lokalny blokuje wszystkie wyszukiwania.
  Przypomnienie pojawia się przed pierwszym wyszukiwaniem online, a potem najwyżej raz na
  12 godzin; „Nie pokazuj więcej tego ostrzeżenia” je wyłącza, **Ustawienia › Sieć** je
  przywraca. Żądania modułów i pobieranie zdjęć przedstawiają się jako COSINT (User-Agent):
  VPN ukrywa adres IP, ale nie nazwę narzędzia.
- **Dziennik wyszukiwań.** Każde wyszukiwanie uruchomione z tablicy trafia do dziennika
  roboczego tablicy (przycisk **Dziennik wyszukiwań** na górnym pasku, tylko dla edytorów i
  administratora). Jest orientacyjny i bez mocy dowodowej. Jest kopiowany do **wszystkich**
  członków tablicy, także do gości, którzy go nie widzą; domyślnie jest pomijany w eksporcie
  `.trace`, chyba że zaznaczysz pole, a wyczyścić może go tylko administrator. Szukane
  wartości to często dane osobowe. Czyszczenie nie gwarantuje usunięcia danych z dysku:
  wartość usunięta z tablicy może pozostać w lokalnej historii tablicy do czasu jej
  kompaktowania lub usunięcia tablicy (zob. [`SECURITY.md`](SECURITY.md)).
- **Działa na lokalnym silniku Python** (`cosint` 0.4.1, dołączony do aplikacji). Wymaga
  **Pythona od 3.11 do 3.14** na komputerze (3.15 nie jest jeszcze obsługiwany); raz kliknij
  **Przygotuj środowisko Python** (*Market › Środowisko*), a ponownie, jeśli po aktualizacji
  środowisko ma stan *do przygotowania*.
  Wyszukiwanie rusza tylko na Twoje polecenie i jest blokowane w trybie w pełni lokalnym.
  Tablica nigdy nie wczytuje zdalnych obrazów; zdjęcia profilowe znalezione przez
  wyszukiwanie pseudonimu są pobierane raz, z Twojego adresu IP, a potem zapisywane w tablicy
  (**Ustawienia › Sieć › Pobieraj znalezione zdjęcia profilowe**, aby tego uniknąć; nigdy w
  trybie w pełni lokalnym, zob. [`SECURITY.md`](SECURITY.md)).
- ⚠️ **Moduł to kod działający z Twoimi uprawnieniami użytkownika.** Instaluj tylko moduły,
  które przeczytałeś lub napisałeś. Pełny przewodnik (po francusku):
  [`docs/MODULES.fr.md`](docs/MODULES.fr.md).

### 🧰 Dodatki (zewnętrzne narzędzia OSINT, na żądanie)

- **Osiem znanych narzędzi open source** (dodatków) można uruchomić z tego samego menu
  prawego kliku (**Moduły ▸ › Narzędzia zewnętrzne**), a ich wyniki trafiają na tablicę jako
  powiązane encje: **Maigret**, **Sherlock** (nazwa użytkownika), **Holehe** (e-mail,
  ⚠️ inwazyjne), **subfinder**, **dnstwist**, **theHarvester** (domena), **ExifTool**
  (metadane obrazu, offline) i **Instaloader** (publiczny profil Instagram, nigdy
  z logowaniem).
- **Nie są dołączone do instalatora — instalujesz je tylko na żądanie** (*Market ›
  szczegóły dodatku › Zainstaluj…*): każde narzędzie ma własne, odizolowane środowisko wirtualne
  zablokowane plikiem ze skrótami albo oficjalny plik binarny, którego skrót SHA-256 jest
  sprawdzany przed rozpakowaniem. COSINT nie rozpowszechnia żadnego z nich (kilka jest na
  licencji GPL); zob. [`THIRD_PARTY.md`](THIRD_PARTY.md).
- **Zgoda dla każdego dodatku** w oknie aplikacji (licencja, poziom ryzyka, co jest
  odpytywane, nota prawna). Dodatki działają **pojedynczo, tylko po wyraźnym kliknięciu**,
  nigdy w „Wszystkie zgodne moduły”, w „Uruchom grupę” ani na zaznaczeniu, i są blokowane
  w trybie w pełni lokalnym.
  theHarvester wymaga **Pythona 3.14** (budowany na miejscu z przypiętego archiwum źródeł z
  GitHuba); ExifTool wymaga **Perla** w Linuksie.
- ⚠️ **Dodatek to kod zewnętrzny działający z Twoimi uprawnieniami, bez piaskownicy.** Nie
  można dodać własnego polecenia: nowe dodatki trafiają do katalogu przez sprawdzony pull
  request. Przewodnik (po francusku): [`docs/ADDONS.fr.md`](docs/ADDONS.fr.md).

### 🛒 Market (dodatki i moduły w jednym miejscu)

- **Jedno okno do wszystkiego i jedyne miejsce**: przycisk **Market** na pasku narzędzi
  tablicy albo na ekranie głównym (bez otwartej tablicy), lub menu
  **Narzędzia › Market…**. Trzy zakładki: **Katalog** (moduły i dodatki), **Utwórz
  moduł** oraz **Środowisko** (Python). Wyszukiwanie po
  nazwie, opisie, identyfikatorze lub kontaktowanej domenie; filtry według typu danych i
  stanu. Samo wyszukiwanie zawsze uruchamiasz prawym klikiem na encji.
- **Moduły w pakietach.** Katalog jest podzielony na 8 **pakietów**: Pseudonimy i konta,
  Adresy e-mail, Numery telefonów, Domeny i strony internetowe, Adresy IP, Firmy
  i organizacje, Osoby (wyszukiwanie wrażliwe), Miejsca, obrazy i kryptowaluty. Ta sama
  lista służy menu prawego kliku i asystentowi opisanemu niżej. **Zainstaluj pakiet**
  instaluje po kolei moduły pakietu z Marketu, nigdy modułu oznaczonego **Do dodania
  samodzielnie** ani narzędzia zewnętrznego. Przy ustawieniach domyślnych (cztery
  pierwsze pakiety: pseudonimy, e-mail, telefon, domeny) żaden moduł z Marketu nie jest
  instalowany i żadne narzędzie zewnętrzne nie jest zaznaczone.
- **Asystent „Wybierz narzędzia wyszukiwania”.** Otwiera się raz, zaraz po utworzeniu
  profilu („Później” go zamyka), w 5 ekranach: powitanie, pakiety, silnik Python, narzędzia
  zewnętrzne, podsumowanie (3 w trybie w pełni lokalnym: bez Pythona i narzędzi
  zewnętrznych). Podczas jego działania nic nie jest wyszukiwane; przy ustawieniach
  domyślnych nic nie jest kopiowane z Marketu i żadne ustawienie się nie zmienia; narzędzia
  zewnętrzne nigdy nie są zaznaczone, a każde ma własne okno zgody. Otworzysz go ponownie
  przyciskiem **Narzędzia wyszukiwania** na ekranie głównym, przyciskiem **Według
  pakietu…** w Markecie lub w **Ustawienia › O programie**. Po aktualizacji z 1.9 nic nie
  otwiera się samo: karta **Nowość w wersji 2.0** na ekranie głównym proponuje asystenta
  i okno nowości, które znajdziesz także w **Pomoc › Nowości w wersji 2.0**.
- **13 opcjonalnych modułów**, dołączonych do aplikacji, ale wczytywanych dopiero po
  zainstalowaniu: `npm_maintainer` (nazwa użytkownika),
  `openpgp_key_lookup` (e-mail), `domain_footprint` (domena:
  subdomeny z certyfikatów, Microsoft 365, zarchiwizowane pliki), `rdap_ip`,
  `ipwhois_geo`, `ip_network_report` (**IP** i nazwa domeny), `fr_company_registry`,
  `gleif_lei`, `company_registries` (**firma**, instytucja, unikalny identyfikator;
  ostatni obejmuje Norwegię, Finlandię, Czechy i Polskę, a numer wymaga tam prefiksu kraju),
  `fr_address_geocode` (**adres**, miasto),
  `btc_address` (**portfel**), `phone_complaints_us` (telefon: skargi konsumentów do FCC
  dla numerów `+1`) oraz `person_name_search` (**osoba**: kandydaci według nazwiska).
  Wszystkie korzystają z publicznych, udokumentowanych źródeł bez klucza
  API. Instalacja to zweryfikowana kopia lokalna (SHA-256 każdego pliku): nic nie jest
  pobierane, Python nie jest potrzebny i działa to także w trybie w pełni lokalnym.
  Uruchomienie modułu nadal wymaga Pythona i sieci. Siedem z nich (`npm_maintainer`,
  `openpgp_key_lookup`, `phone_complaints_us`, `domain_footprint`, `ip_network_report`,
  `company_registries` i `person_name_search`) jest oznaczonych **Do dodania samodzielnie**:
  ich warunki korzystania nie zostały ponownie przeczytane albo wyszukiwanie jest wrażliwe,
  więc żaden pakiet nie instaluje ich za Ciebie: każdy dodajesz sam (własnym przyciskiem
  w Markecie lub własnym polem w asystencie).
- **Stany, które zobaczysz**: *W zestawie* (15 dołączonych modułów, z przełącznikiem),
  *Dostępny*, *Zainstalowany*, *Dostępna aktualizacja*, *Zmodyfikowany lokalnie*
  (**Napraw** przywraca pliki z katalogu) oraz *Własny* (moduły utworzone lub
  zaimportowane przez Ciebie, które możesz usunąć).
- **Import modułu z folderu**: folder jest kopiowany ze ścisłymi limitami, dowiązania
  symboliczne i połączenia katalogów są odrzucane, kopia musi przejść weryfikację
  modułów, a okno zgody w Twoim języku pokazuje dane modułu i domeny, z którymi się
  łączy.
- ⚠️ **Zaimportowany moduł to kod Python innej osoby, działający z Twoimi
  uprawnieniami.** Weryfikacja, którą przechodzi, to kontrola higieny, a nie piaskownica:
  importuj tylko kod, który przeczytałeś. Przewodnik (po francusku):
  [`docs/MARKET.fr.md`](docs/MARKET.fr.md).

### 🪄 Uporządkuj ▾

- Jedno kliknięcie **Uporządkuj** (lub **Ctrl+Shift+L**) porządkuje tablicę w trybie
  **inteligentnym**: połączone elementy stają się zwartymi drzewami albo, gdy jest
  ich co najmniej 8 i taki układ im pasuje, rozkładają się wokół elementu centralnego, a pozostałe (pliki,
  notatki, obrazy…) trafiają obok, według rodzaju i w kolejności dodania do tablicy.
  Strzałka **▾** oferuje w sumie siedem trybów: inteligentny, według połączeń, według typu
  i rodzaju pliku, według daty dodania do tablicy, **według daty wydarzenia**, w siatce
  i **Rozsuń nakładające się**. Dwa tryby według daty używają kolumn (jedna na dzień,
  tydzień lub miesiąc; w trybie Auto tryb według daty wydarzenia może też używać lat).
  **Według daty wydarzenia** układa kolumny od najwcześniejszego faktu do najpóźniejszego,
  według datowania każdego wydarzenia; elementy bez daty trafiają do ostatniej kolumny.
  **Rozsuń nakładające się** rozsuwa tylko elementy, które się
  nakładają, niczego innego nie przestawiając. Gdy zaznaczono co najmniej dwa elementy,
  porządkowane jest tylko zaznaczenie; na całej tablicy COSINT pyta przed przesunięciem
  elementów bez połączeń (nigdy przy rozsuwaniu), a **jedno Ctrl+Z** cofa wszystko.
- **Podgląd przed zastosowaniem** (pole w menu **▾**, ustawienie każdego komputera,
  domyślnie wyłączone): nic się nie przesuwa; każdy element do przesunięcia pojawia się
  jako przerywany obrys w swoim przyszłym miejscu, a pasek u dołu tablicy proponuje
  **Zastosuj** (Enter) lub **Anuluj** (Esc albo Ctrl+Z).

Ponadto: Electron 43.8.7, vite 6.4.6, poprawki CodeQL. Menu aplikacji jest przetłumaczone;
jego menu Pomoc otwiera **Nowości w wersji 2.0** i prowadzi do przewodników (po
francusku); górny pasek tablicy zwęża się stopniowo przy dużym powiększeniu lub w małym
oknie, dzięki czemu **Ekran główny**, **Eksportuj** i **Ustawienia** pozostają dostępne;
teksty o prywatności w aplikacji są dokładniejsze. Format `.trace` pozostaje w wersji 7
(dziennik wyszukiwań jest w nim sekcją opcjonalną), a protokół peer-to-peer bez zmian.
Pełne informacje:
[`docs/RELEASE_NOTES_v2.0.0.md`](docs/RELEASE_NOTES_v2.0.0.md).

## Nowości w 1.9.2

- **🕒 Przeprojektowana oś czasu** — karty na przemian nad i pod osią, tabela zdarzeń pod
  osią czasu, a zakładki, zakres dat i eksporty mieszczą się w jednym nagłówku.
- **📚 Źródła i import CSV** — źródła pokazują tytuł, adres, datę, wiarygodność i liczbę
  powiązanych elementów; import CSV przebiega w ponumerowanych krokach na dwóch panelach.
- **🧩 Dopracowana tablica** — bardziej zwarte karty, stonowane kolory statusów, cieńsze
  połączenia, a pierwszy element nie otwiera się już w powiększeniu 400 %.
- **🐛 Poprawki** — znaczniki statusu w filtrze osi czasu, kadrowanie osi czasu po zmianie
  widoku, akcje osi czasu zasłonięte przez panel szczegółów.
- Tablice, format `.trace` i protokół peer-to-peer pozostają bez zmian.

Pełne informacje: [`docs/RELEASE_NOTES_v1.9.2.md`](docs/RELEASE_NOTES_v1.9.2.md) — samo
przeprojektowanie interfejsu opisano w
[`docs/RELEASE_NOTES_v1.9.1.md`](docs/RELEASE_NOTES_v1.9.1.md).

## Nowości w 1.9.0

- **🖼️ Kopiowanie obrazu, które naprawdę działa w Windows** — Ctrl+C na obrazie umieszcza
  w schowku **sam obraz**, gotowy do wklejenia w dowolnej innej aplikacji. Wcześniej system
  nie potrafił odczytać zapisanego WebP, a schowek był czyszczony, a potem blokowany przez
  programy, które go nasłuchują (historia schowka Windows): teraz COSINT zapisuje go raz
  i sprawdza wynik. Do tego **prawy przycisk › Kopiuj obraz / Zapisz obraz jako**,
  **przeciąganie obrazu poza tablicę** na pulpit lub do innej aplikacji, a ponowne wklejenie
  w COSINT zachowuje tytuł, tagi i rozmiar.
- **🧷 Obrazy w jednostkach** — **galeria do 12 obrazów** na jednostkę, pierwszy jako
  **okładka** na węźle (z odznaką **+N**). Dodawanie z panelu Szczegóły, menu kontekstowego,
  paska narzędzi węzła lub przez **upuszczenie plików obrazów na jednostkę**; podgląd
  pełnoekranowy, wybór okładki, zmiana kolejności, kopiowanie, zapis.
- **📄 Podgląd dokumentów** — PDF pokazuje **pierwszą stronę i liczbę stron** i otwiera się
  w **przeglądarce** (strony, powiększenie); **Word / Excel / PowerPoint** (docx, xlsx, pptx
  — starsze doc, xls, ppt w miarę możliwości), **LibreOffice / OpenOffice** (odt, ods, odp,
  odg) i **RTF** pokazują swoją treść, pliki **Apple iWork** swoją miniaturę; **audio** (mp3,
  wav, ogg, flac, m4a…) ma odtwarzacz z tagami, **wideo** (mp4, webm…) odtwarza się
  w przeglądarce; **kod i skrypty** (.bat, .ps1, .sh, .py…) są podświetlane i **nigdy nie są
  uruchamiane**; plik tekstowy pokazuje fragment; pozostałe pliki czytelną kartę. Renderowane
  lokalnie, nic dodatkowego nie jest synchronizowane.
- **🔗 Pełne ustawienia wstępne połączeń** — preset zapisuje **każde ustawienie połączenia**
  (relacja, w tym dowolna *„Inne”*, etykieta, kolor, grubość, kreski, strzałki, ścieżka,
  status, strony zakotwiczenia). Zarządzanie w Ustawieniach z podglądem na żywo, stosowanie
  lub zapis z paska narzędzi połączenia, stosowanie do wielu połączeń naraz i wybór zaraz po
  połączeniu dwóch jednostek.
- **📎 Poza tym** — import **dowolnego pliku** (przycisk Zapisz, 25 MB na plik), **pasek
  narzędzi w wybranym miejscu** (lewo/prawo/góra/dół), **ikona dla każdej jednostki**,
  **wielowierszowe pola jednostek**.

Pełne informacje: [`docs/RELEASE_NOTES_v1.9.0.md`](docs/RELEASE_NOTES_v1.9.0.md).

<details>
<summary>1.8.9 — automatyczne odnajdywanie serwera w DHCP, samouczek wyjaśniający model</summary>

- **📡 Twój serwer w DHCP, odnajdywany automatycznie** — własny serwer sygnalizacyjny, którego
  adres zmieniał się w nocy, oznaczał odtwarzanie profilu i import na każdym stanowisku,
  każdego ranka. Teraz każde stanowisko sprawdza zapisany adres przy uruchomieniu i, gdy ten
  przestaje odpowiadać, **samo odnajduje serwer w sieci lokalnej**. Rozpoznaje go po
  **odcisku wyprowadzonym z Twojego tokenu dostępu**: nie da się trafić na inny serwer niż
  Twój, a **token nigdy nie jest wysyłany, zanim ten serwer nie zostanie zidentyfikowany**.
  Sondowany jest tylko skonfigurowany port i wyłącznie Twoje podsieci prywatne. Wymaga
  serwera w wersji 1.8.9.
- **🎓 Samouczek tłumaczy też zasadę działania** — cztery dodatkowe kroki poza samą mechaniką:
  określanie, co wiemy (do sprawdzenia / potwierdzone / odrzucone), kto co może (role i limit
  uczestników), gdzie naprawdę trafiają Twoje dane (peer-to-peer, szyfrowanie end-to-end, co
  serwer widzi, a czego nie) oraz praca offline z plikiem `.trace` jako kopią zapasową.

Pełne informacje: [`docs/RELEASE_NOTES_v1.8.9.md`](docs/RELEASE_NOTES_v1.8.9.md).

</details>

<details>
<summary>1.8.8 — samouczek prowadzony, ustawienia w zakładkach, nowa ikona</summary>

- **🎓 Samouczek prowadzony, prosto z ekranu głównego** — dyskretny przycisk *Samouczek*
  wprowadza w podstawy, **wskazując prawdziwy interfejs** podczas pracy.
- **🗂️ Ustawienia wreszcie uporządkowane** — **pięć zakładek** (Profil, Wygląd, Skróty, Sieć,
  O programie).
- **🖼️ Nowa ikona aplikacji** — odświeżone logo: instalator, pasek zadań, okno i ekran główny.
- **🔄 Aktualizacje pozostają włączone w trybie w pełni lokalnym**, z jednym polem wyboru do
  ich wyłączenia w sieci naprawdę odizolowanej.
- **📘 Prawdziwy przewodnik wdrożeniowy, we wszystkich trzech językach** —
  [`docs/DEPLOY_LOCAL.pl.md`](docs/DEPLOY_LOCAL.pl.md).
- **✍️ Autor: k0nrd** — ekran główny mówi teraz, kto to napisał, o jedno kliknięcie od źródeł.

Pełne informacje: [`docs/RELEASE_NOTES_v1.8.8.md`](docs/RELEASE_NOTES_v1.8.8.md).

</details>

---

## ⚡ Funkcje

**Kanwa śledcza**
- ~90 typów jednostek w taksonomii (osoba, firma, nazwa użytkownika, e-mail, telefon, domena,
  IP, portfel krypto, pojazd, **wydarzenie**, lokalizacja…) z szablonami pól dla każdego typu.
- **Dedykowane moduły (1.8.1)** — przeszukiwalne katalogi banków, kryptowalut, marek,
  operatorów, krajów, sieci kart, algorytmów haszujących; zawsze dostępna dowolna wartość *„Inne”*.
- **Własne typy jednostek dla każdej tablicy** — zdefiniuj własne (nazwa, ikona, kolor,
  szablon pól); synchronizowane z każdym uczestnikiem i zapisywane w eksporcie `.trace`.
- **Datowanie wydarzeń** — dokładna data/godzina, przedział niepewności *najwcześniej → najpóźniej*
  lub dokładny czas trwania *od → do*.
- Notatki (markdown), notatki z datą, obrazy, bloki kodu z podświetleniem składni, karty
  linków, strefy grupujące.
- **Obrazy w jednostkach (1.9)** — galeria dla każdej jednostki z okładką na węźle,
  podgląd pełnoekranowy, kopiowanie / zapis / przeciąganie obrazu do innej aplikacji.
- **Pliki z podglądem (1.9)** — import dowolnego pliku; PDF pokazuje pierwszą stronę
  i otwiera się w przeglądarce ze stronami i powiększeniem; dokumenty biurowe (Word, Excel,
  PowerPoint, LibreOffice, RTF), audio z odtwarzaczem, wideo, podświetlony kod (nigdy nie
  uruchamiany) i fragmenty tekstu — renderowane lokalnie, z ograniczonymi parserami.
- Źródła oceniane w **skali Admiralicji** (wiarygodność A–F / wiarygodność informacji 1–6),
  do dołączenia do dowolnego elementu, z raportem źródeł w Markdown.
- Odznaki statusu, tagi, dowolne kolory, wyszukiwanie pełnotekstowe niewrażliwe na akcenty,
  filtry, legenda, minimapa oraz **dwie przeglądalne osie czasu** — kiedy elementy zostały
  *dodane* i kiedy wydarzenia *miały miejsce*.
- Import CSV (inteligentne wykrywanie kolumn), eksport CSV (kolumnami), eksport PNG całej
  tablicy, przenośny `.trace` JSON.

**Połączenia w pełni pod kontrolą**
- Typy relacji, dowolne etykiety, strzałki kierunku, kolor/grubość/styl, krzywa/prosta/kątowa.
- Tryb **„Narysuj własną ścieżkę”**: wybierz dokładną stronę wyjścia na A, kliknij punkty
  pośrednie, wybierz stronę wejścia na B — podgląd na żywo, jedno cofnięcie, trasowanie
  automatyczne jako domyślne.
- **Ustawienia wstępne połączeń (1.9)** — zapisz dowolny zestaw ustawień pod nazwą, zastosuj
  go do jednego lub wielu połączeń albo wybierz zaraz po połączeniu dwóch jednostek.

**Współpraca w czasie rzeczywistym (P2P)**
- Udostępnianie **12-znakowym kodem** (60 bitów entropii). Nowi uczestnicy czekają w
  **poczekalni** i są wpuszczani przez członka online (otwarty / za zgodą / prywatny).
- Role (administrator / edytor / gość), limit uczestników (2–10), cofanie i rotacja kodu.
- Obecność: kursory, zaznaczenia, awatary, dostępność.

---

## 🛡️ Model bezpieczeństwa

| Co | Którędy | Czy strona trzecia widzi treść? |
|---|---|---|
| Treść tablicy (jednostki, połączenia, obrazy, pliki…) | **Bezpośrednio uczestnik ↔ uczestnik** (WebRTC, AES-GCM E2E) | Nigdy (przez serwer TURN dodany w Ustawieniach przechodzi zaszyfrowana) |
| Nawiązanie połączenia (zaszyfrowany handshake) | Serwer sygnalizacyjny (domyślnie publiczny, można hostować własny) | Bez treści (identyfikator pokoju wyprowadzony z kodu udostępniania, zob. limit poniżej; zaszyfrowane bloby), ale serwer widzi Twój adres IP i które adresy są w tym samym pokoju |
| Wykrycie publicznego IP | STUN (domyślnie Google/Cloudflare/Twilio, do zastąpienia) | Żadnych danych tablic; widzi Twój adres IP |
| Przekazywanie danych (TURN) | **Domyślnie brak**; tylko serwer TURN wpisany w Ustawieniach | Tylko ruch zaszyfrowany |
| Sprawdzanie aktualizacji | GitHub Releases (opcjonalne, jedno pole — jedyna usługa publiczna osiągalna w trybie lokalnym) | — |
| Wyszukiwanie modułem OSINT (2.0, tylko gdy je uruchomisz) | **Z Twojego komputera do stron zadeklarowanych przez moduł** — blokowane w trybie w pełni lokalnym | Badana strona widzi Twój adres IP i szukaną wartość |
| Instalacja / uruchomienie dodatku (2.0, tylko gdy je uruchomisz) | Instalacja: PyPI lub oficjalna strona wydań narzędzia. Uruchomienie: **tam, dokąd łączy się narzędzie zewnętrzne** (podane na jego karcie) — blokowane w trybie w pełni lokalnym | Odpytywane strony widzą Twój adres IP i szukaną wartość |

Połączenie jest bezpośrednie: uczestnicy widzą nawzajem swoje adresy IP, a posiadacz kodu może
zobaczyć adresy członków już z poczekalni. Sprawdzanie aktualizacji jest domyślnie włączone.

- Kod udostępniania → identyfikator pokoju i klucz szyfrowania są wyprowadzane **lokalnie**
  (HKDF-SHA-256, osobne konteksty); sam kod nigdy nie jest przesyłany.
- **Limit kodu udostępniania.** Kod ma 60 bitów entropii, a nazwy pokojów widziane przez
  serwer sygnalizacyjny są z niego wyprowadzane szybką funkcją (HKDF-SHA-256, jawna sól).
  Kto prowadzi serwer sygnalizacyjny, mógłby więc w teorii odzyskać kod przeszukaniem
  wyczerpującym: bardzo kosztownym, ale w zasięgu dobrze finansowanego atakującego. Z kodem
  zobaczy adresy IP członków już z poczekalni, a na tablicy z dostępem „Otwarty” może zostać
  wpuszczony przez członka online. Wybieraj dostęp „Za zgodą” lub „Prywatny (zablokowany)”,
  hostuj własny serwer sygnalizacyjny, wygeneruj kod ponownie, jeśli mógł wyciec, i nie
  traktuj kodu udostępniania jak długotrwałego sekretu. Szczegóły:
  [`SECURITY.md`](SECURITY.md).
- Tablice są szyfrowane **losowym sekretem sesji** *niewyprowadzalnym z kodu*, zapieczętowanym
  dla każdego zatwierdzonego członka (ECDH P-256 → AES-GCM).
- Pełne szczegóły (po francusku): [GUIDE.fr.md](./GUIDE.fr.md) · [DECISIONS.md](./DECISIONS.md).

### Tryb w pełni lokalny (sieci zamknięte)

**Ustawienia → Sieć** kontaktuje **tylko** wprowadzone adresy wewnętrzne — Twój serwer
sygnalizacyjny, opcjonalne wewnętrzne STUN/TURN. Puste lub nieprawidłowe → udostępnione
tablice pozostają **offline**, *bez cichego przełączenia* na serwery publiczne. Podsumowanie
na żywo *„Z czym aplikacja się połączy”*, obliczane tą samą funkcją, która otwiera prawdziwe
połączenia, to potwierdza.

Od **1.8.8** sprawdzanie aktualizacji pozostaje **włączone** w trybie lokalnym, aby
stanowisko nie utknęło po cichu na starej wersji — GitHub Releases jest wtedy *jedyną*
kontaktowaną usługą publiczną, żadne dane tablic przez nią nie przechodzą, a **odznaczenie
jednego pola** przywraca całkowicie zamkniętą konfigurację.

---

## 📥 Pobieranie i instalacja

Pobierz najnowszą wersję z **[Releases](../../releases)**:

| Plik | Zastosowanie |
|---|---|
| `COSINT-Setup-x.y.z.exe` | Instalator Windows (menu Start, deinstalator, auto-aktualizacja) |
| `COSINT-Portable-x.y.z.exe` | Windows portable — bez instalacji |
| `COSINT-x.y.z-x86_64.AppImage` | Linux portable |
| `COSINT-x.y.z-amd64.deb` | Pakiet Debian/Ubuntu |

### Uruchamianie pobranego pliku

**Windows**
- **Instalator** — uruchom `COSINT-Setup-x.y.z.exe`, **wybierz język** (francuski / angielski /
  polski), wybierz folder, a następnie uruchom COSINT z menu Start (lub skrótu na pulpicie).
  Kolejne aktualizacje instalują się same.
- **Portable** — po prostu kliknij dwukrotnie `COSINT-Portable-x.y.z.exe`; nic nie jest instalowane.
- Aplikacja nie jest jeszcze podpisana cyfrowo, więc SmartScreen może ostrzec *„System Windows
  ochronił Twój komputer”* → **Więcej informacji** → **Uruchom mimo to** (tylko przy pierwszym uruchomieniu).

**Linux**
- **AppImage** (przenośny, bez instalacji) — nadaj prawo wykonywania, a następnie uruchom:
  ```bash
  chmod +x COSINT-x.y.z-x86_64.AppImage
  ./COSINT-x.y.z-x86_64.AppImage
  ```
  Przy błędzie `libfuse.so.2` zainstaluj FUSE (`sudo apt install libfuse2`) lub uruchom z
  `--appimage-extract-and-run`.
- **Debian/Ubuntu** — zainstaluj przez apt (pociągnie zależności), a następnie uruchom z menu
  aplikacji lub poleceniem `cosint`:
  ```bash
  sudo apt install ./COSINT-x.y.z-amd64.deb
  cosint
  ```
  Aby usunąć później: `sudo apt remove cosint`. apt instaluje też zalecane pakiety `python3`
  i `python3-venv`, potrzebne tylko modułom OSINT i dodatkom.

**Kilka okien** — ponowne uruchomienie COSINT, gdy jest już otwarty, otwiera **kolejne
okno** tej samej aplikacji (ten sam profil, te same tablice), dzięki czemu można mieć kilka
tablic obok siebie. To samo robi **Plik › Nowe okno** (Ctrl+Shift+N). Jedna
tablica jest otwarta tylko w jednym oknie naraz; COSINT kończy pracę po zamknięciu
ostatniego okna.

Twoje dane (tablice, profil) znajdują się w `%APPDATA%/COSINT` na Windows i `~/.config/COSINT`
na Linux — przetrwają aktualizacje i ponowne instalacje. W Windows deinstalator pyta, czy
usunąć także dane (domyślnie: nie).

## 🖧 Samodzielny hosting serwera sygnalizacyjnego

Jedynym serwerem, jakiego możesz kiedykolwiek potrzebować, jest przekaźnik WebSocket o ok. 200
liniach ([`server/`](./server/README.md)), który przedstawia sobie uczestników — nie może
odczytać Twoich tablic. Node 18+:

```bash
cd server
npm install
PORT=4444 npm start        # → ws://twoj-host:4444
```

**Wdrożenie w sieci zamkniętej?** Skorzystaj z pełnego przewodnika krok po kroku:
[`docs/DEPLOY_LOCAL.pl.md`](docs/DEPLOY_LOCAL.pl.md) — usługa systemd, token dostępu, reguły
zapory **wraz z IPv6**, marka organizacji, weryfikacja end-to-end, konfiguracja stanowisk
jednym kliknięciem (`.cosint-org`), rozwiązywanie problemów i codzienna eksploatacja.
Sprawdzone na Ubuntu 24.04. Dostępne także po
[angielsku](docs/DEPLOY_LOCAL.md) i [francusku](docs/DEPLOY_LOCAL.fr.md).

## 🛠️ Kompilacja ze źródeł

Wymagania: Node.js ≥ 22.12, npm.

```bash
npm install
npm run dev          # tryb deweloperski (hot reload)
npm run typecheck    # kontrole TypeScript
npm test             # testy jednostkowe + integracyjne P2P (vitest)
npm run build:win    # instalator + portable Windows → release/
npm run build:linux  # AppImage + .deb → release/
```

W npm 12 skrypty instalacyjne `electron`, `esbuild` i `electron-winstaller` są zatwierdzone
w `package.json` (`allowScripts`). Jeśli `npm run dev` kończy się błędem
**`Error: Electron uninstall`**, plik binarny Electrona nie został pobrany: uruchom
`node node_modules/electron/install.js` albo ponownie `npm install`.

Moduły OSINT (opcjonalne) wymagają **Pythona od 3.11 do 3.14**. Testy silnika:
`cd cosint && python -m venv .venv && .venv/bin/pip install -e ".[dev]" && .venv/bin/python -m pytest`
(w Windows: `.venv\Scripts\...`).

## 🧱 Stos technologiczny

[Electron](https://www.electronjs.org/) · [React](https://react.dev/) ·
[React Flow](https://reactflow.dev/) · [Yjs](https://yjs.dev/) (CRDT) ·
[y-webrtc](https://github.com/yjs/y-webrtc) · y-indexeddb · Zustand · Vite · Vitest ·
Python 3.11–3.14 dla silnika modułów OSINT ([`cosint/`](./cosint/README.md): httpx, pydantic, phonenumbers, pytest)

## 🤝 Współpraca

Zgłoszenia i PR-y są mile widziane — interfejs jest dostępny w językach **francuskim, angielskim
i polskim** (`src/renderer/src/i18n/`); **korekta ciągów angielskich/polskich** oraz **nowe
słowniki językowe**, tłumaczenia dokumentacji i relacje z prawdziwych śledztw są mile widziane.
Decyzje architektoniczne są odnotowane w [DECISIONS.md](./DECISIONS.md).

## 📄 Licencja

[MIT](./LICENSE), z wyjątkiem danych stron trzecich wymienionych w
[`THIRD_PARTY.md`](THIRD_PARTY.md): lista witryn modułu `username_sites` jest objęta licencją
Creative Commons Uznanie autorstwa – Na tych samych warunkach 4.0 (CC BY-SA 4.0), francuski
plan numeracji modułu `phone_parse` — licencją Licence Ouverte / Open Licence (ARCEP), a krótki
wyciąg z Public Suffix List w module `rdap_domain` — licencją Mozilla Public License 2.0.
