# Release notes — v2.0.0

> Texte prêt à coller dans la GitHub Release (section anglaise d'abord, française
> ensuite, comme les README).

---

## 🇬🇧 English

**COSINT 2.0 brings OSINT modules into the board: right-click an entity, run a lookup,
and the results land on the board as linked entities, synced to every peer and undone
with a single Ctrl+Z. It also adds an Arrange ▾ button that tidies the board in one click,
linked items and unlinked files alike.
Your boards, the `.trace` format and the peer-to-peer protocol are unchanged.**

Before updating: **update every member of each shared board**, and note that there is **no
way back to 1.9.2** (see *Under the hood*).

### 🧩 OSINT modules

- **A Python lookup engine ships with the app.** `cosint` 0.4.1 runs on your own computer,
  in a separate process. It comes with **15 ready-made modules**, listed below. All use
  public, documented sources **with no API key or account**, respect `robots.txt` (one
  documented exception: Gravatar) and **never return passwords or login credentials**.
- **IP address / VPN reminder.** Before the first search that leaves your computer, then
  at most once every 12 hours (all windows together), a dialog reminds you that requests
  leave from your own IP address, that every service contacted can log it with the value
  searched, and that COSINT anonymises nothing: for a sensitive investigation, turn on a
  VPN that covers the whole computer first. Module requests and photo downloads also
  identify themselves as COSINT (User-Agent), which a VPN does not hide. "Don't show this
  warning again" silences it; Settings › Network brings it back. The two offline modules
  (`phone_parse`, `disposable_email`) never show it, and "100% local" mode blocks every
  search. The intrusive Holehe add-on keeps its own confirmation instead (never two
  dialogs in a row), with the same reminder; its "Do not ask again this session" box
  holds for 12 hours at most. An add-on run on its own shows only the sentence about
  photos (when photo download is on).
- **The Market window** (see below) lists the installed modules with their version, target
  types, contacted domains, trust tier and, if refused, the reason.
- **Create a module without leaving the app.** In **Market › Create a module**, give a name,
  the target types and a URL template such as `https://site.tld/@{target}`; COSINT
  generates and checks the module. You can then edit its `module.py` (see
  [`docs/MODULES.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MODULES.fr.md)).
- **Right-click an entity → Modules ▸** offers only the modules that accept that entity's
  type. Results become **linked entities** around the one you clicked: profile, handle,
  display name, other URLs. Entities already on the board are linked instead of
  duplicated. They are synced peer-to-peer like any other edit, and the whole result is
  **one Ctrl+Z**.
- **Lookups only start when you ask.** Nothing runs in the background. **"100 % local"
  mode refuses every lookup.** The board never loads a remote image (only files stored in
  the board are shown), and only `http(s)` addresses are kept. The one exception: the
  **profile photos** found by a username search are downloaded after the search, with
  their own guards and setting (see *Polished results*).
- **Blocked lookups are explained in your language**: too many requests, GitHub quota
  reached (`github_profile`), access denied, captcha, Cloudflare protection, sign-in
  required, robots.txt. A quota reached after some results is shown as a partial result,
  with the reason.
- **Requirements**: Python **3.11 to 3.14** on the computer (3.15 is not supported yet).
  The first time, open **Market › Environment** and click **Set up the Python
  environment**. COSINT then creates its own virtual environment in its data folder and
  installs the five dependencies (httpx, pydantic, pyyaml, beautifulsoup4, phonenumbers).
  This step needs network access. If Python is missing, too old or too recent, the
  *Environment* tab names the supported range and offers **Download Python 3.14
  (python.org)**.

#### The 15 bundled modules

| Module | Target type (board entity) | Source | What it finds | Network | Limits / quota |
| --- | --- | --- | --- | --- | --- |
| `mastodon_profile` | username, social (Username, Account / profile) | mastodon.social public API | Profile URL, handle, display name, avatar, followers, last public activity | Yes | mastodon.social only |
| `github_profile` 1.1.0 | username | GitHub REST API | Profile, name, avatar, public email, company, location, website, X account, bio, creation date, public repos, followers, **linked social accounts** | Yes | **60 requests/hour per IP** without a key, shared with `avatar_owner_lookup` and `email_footprint`; a profile that exists costs 2 requests (about 30 profiles/hour); Enterprise Managed Users accounts (names with `_`) not covered; terms of the linked-accounts call not re-read |
| `keybase_profile` | username | Keybase `user/lookup` API | Profile, full name, location, bio, **proven accounts** (X/Twitter, GitHub, Reddit, Hacker News…), proven domains and websites | Yes | Valid proofs only; never keys, signatures or salt |
| `devto_profile` | username | dev.to Forem v1 API | Profile, name, website, linked GitHub and X accounts, avatar, location, bio, join date | Yes | 0.5 request/s |
| `gravatar_profile` | email (Email address) | Gravatar Profiles API v3 + avatar endpoint | Public profile, display name, avatar, verified accounts, company, job title, location, bio, links | Yes | **Only the SHA-256 hash leaves the computer**, never the address; 100 requests/hour; documented robots.txt exception |
| `disposable_email` | email, domain | Bundled CC0 *disposable-email-domains* list (10,181 domains, 2026-11-09 snapshot) | Whether the domain is a disposable-mail provider (subdomains included) | **No** (offline) | Snapshot refreshed at each release; "false" only means "not on the list" |
| `dns_records` 1.1.0 | domain, email (Domain name, Website, URL, Email address) | Google Public DNS JSON API | IPs, name servers, MX and mail provider (Microsoft 365, Google Workspace…), SPF, DMARC, TXT verification records; on a domain also CAA, SOA, DNSSEC (DS), HTTPS, MTA-STS, TLS-RPT, BIMI and the reverse name of up to 2 addresses | Yes | 13 to 15 requests for a domain that exists (6 if not), 3 per email (only its domain is read); 20 values max per type; gmail.com shows as "Google Workspace"; Google Public DNS terms not re-read |
| `rdap_domain` | domain | RDAP via rdap.org and the registry | Registrar (name, IANA id, website, abuse email), creation/expiry/update dates, statuses, name servers, holder organisation and country when not redacted | Yes | 6 registry hosts only, behind rdap.org (others → `degraded`); never admin/tech contacts or private persons |
| `phone_parse` | phone (Phone number) | `phonenumbers` library (libphonenumber) and, for France, bundled ARCEP numbering data (Licence Ouverte) | E.164 and international format, validity, country, area, original carrier, line type, time zone; for a French number, the operator the range was first allocated to and a usage category (a summary written by COSINT from ARCEP's website, not an ARCEP file) | **No** (offline) | Default region FR for numbers without `+`; original carrier only (porting not detected); no reverse directory |
| `bluesky_profile` | social, username | Bluesky public AppView API | Profile, handle, handle domain, display name, avatar, bio and its links, website, DID, followers, creation date | Yes | A name with `_` is tried with `-` at **half confidence** |
| `hibp_breach_catalog` | domain, breach (Domain name; Event titled with the breach name) | Have I Been Pwned public breach catalogue (keyless v3, CC BY 4.0) | Known breaches of a domain or a named breach: date, size, data categories, description, links | Yes | **No per-email search** (paid key); organisation-level metadata only; sensitive breaches skipped |
| `avatar_owner_lookup` | image (Image whose title is the avatar URL) | GitHub and mastodon.social APIs | The account that owns a GitHub or mastodon.social avatar URL | Yes | **Not a reverse image search**: it reads the account id inside the URL; shares the GitHub quota |
| `wayback_snapshots` | domain, meta (Domain name, Website, URL; `meta` on the command line only) | Wayback Machine availability API and CDX server | Closest, first and last capture (dates and links), years with captures | Yes | Slow (10–26 s per CDX request on big sites); ~15 requests/min max; never triggers an archive |
| `username_sites` | username | WhatsMyName site list (data under CC BY-SA 4.0, see `THIRD_PARTY.md`); 151 sites (158 validated one by one on 2026-11-22, 7 withdrawn by the final review; list re-read on 2026-12-09, still 151) | Sites where an account with this name exists: site, profile link, category, state (*Confirmed* / *To check*) and, when the profile page gives one, a preview (display name, bio, photo address); above 6 accounts they are grouped in one results card | Yes | **Never part of "All compatible modules"**: you start it yourself, one search at a time. Honest identity, `robots.txt` respected, no cookie, no browser disguise; adult, dating, health and political sites are never asked. A hit is a lead, not a proof. Measured twice: 8 s and 18 s |
| `email_footprint` 1.1.0 | email (Email address) | Libravatar, GitHub user search, Google Public DNS, plus an offline analysis | What the owner of the address published: avatar, GitHub profile showing the address, kind of address (webmail, company, alias, role) | Yes | At most 4 requests; no sign-up, login or password-reset probing. Tried on the real network on 2026-12-10: the services answered normally, nothing public for the address tried; no positive answer observed yet |

Full details per module (French): [`docs/MODULES.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MODULES.fr.md).

The four bundled modules that ship third-party data (`username_sites`, `phone_parse`,
`disposable_email`, and `rdap_domain`, which embeds a short extract of the Public Suffix
List under MPL 2.0) declare its licence and attribution; see
[`THIRD_PARTY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/THIRD_PARTY.md).

### 🧰 Add-ons: well-known OSINT tools, installed on demand

- **Eight open-source OSINT tools can now feed the board**, from the same right-click menu
  (**Modules ▸ › External tools**): **Maigret** and **Sherlock** (username), **Holehe**
  (email), **subfinder** and **dnstwist** (domain), **ExifTool** (metadata of an original
  file, through **Analyse a file…**), **Instaloader** (public Instagram profile, anonymous
  only) and **theHarvester** (domain, keyless passive sources only; Python 3.14, built
  locally from its hash-pinned GitHub tag archive). Their output is converted into regular
  linked entities, synced to peers and undone with one Ctrl+Z, like module results.
  **PhoneInfoga is no longer offered** (upstream unmaintained since 02/2024, never tried
  on the real network): there is no external tool for a phone number, `phone_parse`
  stays. A copy already installed stays in the data folder (`addons/phoneinfoga/`):
  delete it by hand.
- **Nothing is bundled.** Each add-on is installed **only when you click Install** (in its
  details in the *Market*), on your computer, from its official source: PyPI into its
  **own isolated virtual environment**, every package pinned by a hash lock (`pip
  --require-hashes`, wheels only — **three named exceptions are built locally from
  source, so their build scripts run with your user rights: Holehe and `shodan` (a
  dependency of theHarvester), which publish no wheel, from their hash-pinned PyPI source
  archives, and theHarvester itself from its hash-pinned GitHub tag archive**; their build
  tools are hash-pinned too, with no build isolation), or an official release binary whose
  **SHA-256 is checked before extraction**. COSINT redistributes none of these tools, including the GPL ones (Holehe,
  theHarvester, and ExifTool under Artistic/GPL).
- **Consent first.** Before installing, an app-level dialog shows what the tool contacts,
  its licence, its risk level (passive / active / **intrusive**) and a legal notice.
  Consent is asked again if the tool's version, risk or notice changes. **Holehe is
  intrusive** (it checks the sign-up and login forms of ~120 sites): it runs with its
  password-recovery checks disabled (`-NP`), needs a ticked "I understand" box and asks for
  confirmation on every run (unless you tick "Do not ask again this session", 12 hours at
  most); masked recovery hints never become entities.
- **Explicit, one at a time.** Add-ons are **never** part of "All compatible modules", of
  selection runs or of anything automatic. One add-on runs at a time, with a timeout of
  10 minutes at most, and can be cancelled. **"100 % local" mode refuses both install and
  run.**
- **Sherlock: counter-checked results.** After each search, Sherlock is run once more on
  the sites that answered "found", with a random username that does not exist. A site that
  also "finds" it is **doubtful** (never a card on its own: it stays in a list); one that
  does not is **Confirmed** (the account may still be someone else's); everything else
  (site unreachable or blocking, step cancelled) is **unchecked**. Doubtful and unchecked
  both show as **To check**, on every row and in the *Status* field of cards; no
  confidence percentage is displayed. Cost: one more request per re-checked site (150 at
  most, 2 minutes at most) and Sherlock's two GitHub requests again. Cancelling that step
  keeps the results, unchecked. Switch it off in **Market** › Sherlock's card ›
  *Counter-check results automatically*. Maigret is not counter-checked.
- **Requirements**: Python 3.11 to 3.14 for pip add-ons (theHarvester: 3.14);
  **Perl** on Linux for ExifTool. Windows x64 and Linux x64 only.
- ⚠️ **An add-on is third-party code that runs with your user rights, with no sandbox**, and
  its network requests do not go through the module engine's guards. COSINT guarantees
  *which* code is installed, not what it does. There is deliberately **no way to add a
  custom command**: new add-ons come through a reviewed pull request (catalog entry, hash
  lock or pinned binary, parser and fixtures). Guide (French):
  [`docs/ADDONS.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/ADDONS.fr.md).

### 🛒 Market: add-ons and modules in one window

- **One place to browse, search and manage.** The new **Market** window opens from a
  board's toolbar (**Market** button), from the **Tools › Market…** menu, or from the
  **Market** button on the home screen (sidebar), without opening a board. It has three
  tabs: **Catalog**, **Create a module** and **Environment** (Python setup). Module
  lookups never start from the Market, only from a right-click on an entity; the only run
  offered there is **Analyse a file…** on ExifTool's card. The Catalog lists add-ons and
  modules together, with a search over name, description, identifier and contacted
  domains, the segments All / Add-ons / Modules, and filters by data type and state. Each
  item has a details view with its contacted domains; add-ons and modules also show their
  legal notice. Below 900 px wide, the search takes a full line and the controls move
  together to the next one.
- **13 optional modules**, shipped with the app but loaded only once installed (the former
  DNS extras and GitHub linked accounts modules now live in `dns_records` and
  `github_profile`):

  | Module | Board entities | Source |
  | --- | --- | --- |
  | `npm_maintainer` | Username, Alias, User ID | npm registry |
  | `openpgp_key_lookup` | Email address | keys.openpgp.org |
  | `rdap_ip` | **IP**, Domain name | RDAP: rdap.org, the five regional Internet registries and Registro.br |
  | `ipwhois_geo` | **IP**, Domain name | ipwho.is |
  | `fr_company_registry` | **Company**, Institution, Unique identifier | French State API recherche-entreprises.api.gouv.fr |
  | `gleif_lei` | **Company**, Institution, Unique identifier | GLEIF global LEI index |
  | `fr_address_geocode` | **Address**, City, Location | French Géoplateforme (IGN), national address base |
  | `btc_address` | **Wallet** | mempool.space block explorer |
  | `ip_network_report` | **IP**, Domain name | Network operator and announced prefix (Team Cymru through Google Public DNS, RIPEstat as fallback), Tor exit list, bundled cloud address ranges |
  | `domain_footprint` | Domain name, Website, URL | Cert Spotter (names in certificates), Wayback Machine, Microsoft 365 OpenID document, HSTS preload list |
  | `company_registries` | **Company**, Institution, Unique identifier | Public registers of Norway, Finland, Czechia and Poland |
  | `phone_complaints_us` 1.0.1 | Phone number | FCC open data: consumer complaints about calls showing a `+1` number (a quota reached shows as "blocked by the site") |
  | `person_name_search` 1.1.0 | **Person** | Eight public sources (French company search, OpenAlex, theses.fr, IdRef, Library of Congress, GND, data.bnf.fr, Bluesky), 10 requests at most; mastodon.social was dropped after it gave no candidate in the real searches of 2026-11-22 |

  All use public, documented sources with no API key. No bundled module accepts IP,
  company, institution, address, city, wallet, unique-identifier or person entities:
  these optional modules do.
  `person_name_search` only lists **candidates** (homonyms until you have checked them)
  in a separate results card; nothing is written on the person's card (the dated line
  that sums up the search heads the results window; only a search with no candidate
  writes it on the card, in a single field that later searches update), and you start it
  yourself. An older installed copy of `person_name_search` or `phone_complaints_us` is
  updated from the Market. On 2026-12-10, from a VPN, `ip_network_report`,
  `domain_footprint` and `company_registries` returned real results (a public IP address,
  a domain, a Norwegian company) and `email_footprint` answered normally: no module
  carries the "Never tried live" badge any more (the mechanism stays in the
  app). The "Add it yourself" status does not change (see *Search tools*).
- **Identifiers are not sent as names.** `company_registries` sends a number only to the
  register of its country, and only when it carries that country's prefix (`NO`, `FI`,
  `CZ IČO`, `PL KRS`, `PL NIP`); a number without a prefix is sent nowhere. The three
  company modules (`fr_company_registry`, `gleif_lei`, `company_registries`) refuse to send
  as a "company name" what is shaped like an identifier: IBAN, phone or social security
  number, French passport or number plate, six grouped digits. `fr_company_registry` still
  searches a valid SIREN, SIRET or French VAT number (only the SIREN is sent). Cost: a
  company whose name contains six grouped digits cannot be searched by name. The guard is
  a heuristic; its limits are in each module's `README.md`.
- **Installing is a verified local copy.** No download, no Python, no network: the files
  come from the app's own catalog and each one is checked against its SHA-256. It works
  in "100 % local" mode. Running a module still needs the Python environment and
  network access.
- **Clear states**: *Included* (the 15 bundled modules, with their on/off switch),
  *Available*, *Installed*, *Update available*, *Modified locally* (one click on
  **Repair** restores the catalog files) and *Personal*.
- **Import a module from a folder.** The folder is copied with strict caps (64 files,
  2 MiB, text file types only), symbolic links and junctions are refused, the copy must
  pass the module check, and a consent dialog in your language shows who wrote the
  module and which domains it contacts. Personal modules can be **deleted** from the app.
- ⚠️ **An imported module is third-party Python code that runs with your user rights.**
  The check is a hygiene control, not a sandbox. Import only code you have read.
- **Honest note on the sources' terms.** Each Market module has a `LEGAL.md` that links
  the terms of its sources and says whether those pages were re-read when the module was
  written. For nine of the thirteen modules they were not all re-read, and their Market
  notice says so: `btc_address`, `fr_company_registry`, `npm_maintainer`,
  `openpgp_key_lookup`, `rdap_ip`, `ipwhois_geo` (only a saved copy was read),
  `ip_network_report`, `domain_footprint` and `company_registries`. The bundled
  `dns_records` and `github_profile` say the same for the Google Public DNS terms and the
  linked-accounts call. The details are in each `LEGAL.md`.
- Guide (French): [`docs/MARKET.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MARKET.fr.md).

### 🎛️ Search tools: packs, right-click menu, first-run assistant

- **Eight packs.** Modules are grouped by what you search: Usernames and accounts, Email
  addresses, Phone numbers, Domains and websites, IP addresses, Companies and
  organizations, People (sensitive search), Places, images and cryptocurrencies. The
  Market, the right-click menu and the assistant share this list. The first four are
  ticked by default, People never. With the defaults **no Market module is installed**
  and no external tool is ticked.
- **"Add it yourself" modules.** Seven modules are never installed by a pack or by
  **Install the pack**: `npm_maintainer`, `openpgp_key_lookup`, `phone_complaints_us`,
  `domain_footprint`, `ip_network_report`, `company_registries` and `person_name_search`.
  Each keeps its own install button, because its sources' terms were not all re-read or
  the search is sensitive.
- **Right-click an entity › Modules ▸**, in this order: **Full username search** (username
  or alias only: the multi-site search plus the GitHub, Keybase, DEV, Bluesky and Mastodon
  profiles in one run, 110 s at most; over 5 cards it asks first and gives the number of
  sites), **All compatible modules**, one submenu per pack with **Run the group** (never
  an external tool, nor a module you must start alone), **Other modules ▸** (personal
  modules), then **External tools ▸**, the former *Add-ons*. At most 6 first-level
  entries; a pack with one module for that entity is shown flat. A real full search for
  “cosint” (2026-12-10) contacted 156 sites or services in about 23 s: 140 to 141 of the
  151 sites checked, 7 accounts, 2 photos.
- **Market by pack.** The catalog is sorted by pack, then *Other modules*. **Install the
  pack** (today on IP, Companies, Places) installs that pack's Market modules one by one,
  never an "Add it yourself" module or an external tool, and reports the outcome. Bundled
  modules show their legal notice, code licence, data licence and data source ("Offline"
  for the two offline ones). The search finds names in all three languages and former
  names.
- **Translated names.** The 15 bundled modules have a French, English and Polish name
  ("Service — what"), shown in the language of the interface when the lookup starts.
- **First-run assistant, "Choose my search tools".** It opens once, right after you create
  your profile ("Later" closes it), in 5 screens: welcome, packs, Python, external tools,
  summary (3 in "100 % local" mode: no Python, no external tools). No search is sent
  meanwhile. With the default choices nothing is copied from the Market and no setting
  changes; external tools are never ticked and keep their own consent dialog. Reopen it
  from the home screen (**Search tools** button, with a dot until you have chosen),
  **Market › By pack…** or **Settings › About**. On an already configured computer,
  "Default choice" turns off IP, Companies, Places and the active "Add it yourself"
  modules (nothing is uninstalled; the changes are listed first); unticking a pack
  unticks its "Add it yourself" modules.
- **Coming from 1.9?** Nothing opens by itself. A **New in 2.0** card on the home screen
  offers *Choose my search tools*, *What's new in 2.0* and *Hide*. **Help › What's new in
  2.0** (first in the Help menu) is a five-line window; it does nothing for a visitor. The
  tutorial's dot comes back.
- **Settings › About › Third-party licences** shows `THIRD_PARTY.md`, selected in its
  folder even offline (never opened in a program).

### 📜 Search log

- **A log of every search that left your computer**, kept in the board: who, when, the value
  searched, each tool with its version and outcome, the cards added and the duration. Open
  it with the **Search log** button of the top bar (editors and administrator only; a *Log*
  link also sits in the running-searches indicator); a visitor sees neither. It is a
  **working log, for guidance only, not evidence**; an entry holds only codes and numbers,
  never the text of an error. It has filters and **CSV and Markdown exports** of the rows
  shown.
- **Personal data.** The values searched are often personal data, and the log is **copied to
  every member of the board, visitors included**, who cannot see it; a notice says so on
  first opening. **Deleting a card does not remove its searches from the log.** The log is
  **left out of `.trace` exports by default**: the export window offers *Include the search
  log* (unticked, with a warning), because a `.trace` is not encrypted. At 5,000 searches
  or 4 MiB nothing more is written.
- **Purge.** Only the administrator can purge the whole log; the line "Log purged by…"
  stays. Ctrl+Z neither removes a search from the log nor undoes a purge. Each member's
  copy is deleted when they next connect to the board (right away if connected).
  **Purging is not erasing the disk**: the board's local history (the
  computer's IndexedDB) is compacted, but erasure is not guaranteed, and a value deleted
  from a card and purged from the log can stay in the board's storage files, even after
  compaction, until they are rewritten or the board is deleted. Copies already made are untouched (members who never reconnect,
  `.trace`, CSV and Markdown exports, computers still on 1.9). A solo board from before
  1.4, which has no administrator, makes you its administrator when you open it.
- **End-of-batch notification.** When the window is not in front, a batch of searches makes
  it flash and shows one notification with numbers only (no target, board title or module
  name); a click brings the window back. The results window has **Export as CSV** and
  **Export as Markdown** (editors): the whole list, never the image addresses.

### 🗂️ Grouped results

- **Grouped results**: when **one** lookup by a module or add-on would create **more than
  6 cards of the same type** (Sherlock: 40 accounts), those results are not laid out one by
  one. A single **results card**, linked to the entity you clicked, holds the list:
  "god — 42 accounts" (the searched value, then the count). The card shows up to 7 profile
  photos found, how many accounts are **confirmed** and **to check**, how many are already
  on the board and the 5 most frequent site categories. **Open results** (button on the
  card, double-click on its body, or the Details panel) shows the list in a **large
  window**:
  - at the top, the tool, "god — 42 profiles found" and the dated line of the last search;
    a **Summary** band gathers the profile photos and display names found (click a name to
    search for it). A **search field**, a **Status** filter (All / Confirmed / To check),
    site **categories**, "Hide rows already on the board", **Sort by** and two layouts,
    **Cards** or **List**, remembered on this computer. Each card shows the site, its
    category, the status, the photo (or initials), the display name, the @username, the bio
    and the link, with **Open profile** and **Copy link**. No confidence percentage is
    displayed;
  - tick **On the board** on one or more cards (**Select all** only ticks what is shown),
    then **Put the selection on the board**: each row becomes the card the lookup would
    have created (see *Account cards* below), linked to the starting entity by a link
    labelled with the tool's name. The row is then marked **Already on the board**, with a
    button to find the card, and cannot be put out twice. A selection hidden by a filter
    is announced before it is put out. At most 60 cards per action: the selection goes
    out **in the order shown**, the rows left **stay selected** for a second click, and a
    row always goes out **whole** (the card and its details).
  - Running the same tool again on the same entity **updates** that card (new rows added,
    no row removed, rows already put out still marked); after that, any new result of this
    type goes there, even a single one.
  - Few results, or a confident single finding (`github_profile`: profile, name, avatar,
    website), stay ordinary cards. The decision is made **per module** and per type; the
    same profile found by two tools gets no second link.
  - A list holds **500 rows** at most; what is missing (list limit, results not sent by
    the tool, interrupted search) is written at the bottom and flagged on the card (the cap
    of 60 entities per search only applies to ordinary cards). It is synced, undoable
    (**one Ctrl+Z** per search and per put-out) and kept in `.trace` exports; a
    **visitor** reads it and opens the links, without putting anything out.
  - Limits: rows **not put out** appear neither in the CSV export, nor in the Timeline (a
    listed breach only appears there once put out), nor in the type filters. The card is
    an entity of type *Other*. A peer still on **v1.9.x** sees it without its list (it can
    move or rename it, but a duplicate or an export of the board has no list).
  - When collaborating: if two people put **the same row** on the board while one is
    offline, a single card is kept on reconnection, possibly the newer one: what was added
    to the other meanwhile (title, fields, images) is lost. While both are connected the
    row becomes **Already on the board** for everyone at once.

### 🖼️ Polished results: profile previews, photos, image formats

- **A state, not a confidence percentage**: **Confirmed** or **To check**, never a figure
  (stored, only used to sort); tools without a second check show no state.
- **Profile previews.** `username_sites` 1.1.0 reads, **from the profile page it already
  fetched**, the **display name**, **bio** and **photo address** (`og:`, `twitter:`,
  `<title>` and `description` tags, 128 KiB at most): **no extra request**. Generic values
  are dropped (those the site also shows for an invented username, the site name alone, a
  name equal to the username, default avatars). About one site in three checks an account
  through an API address: no preview. Maigret gives a name, a bio and a photo from its own
  report; Sherlock none. Previews have their own budget (3 per account, 900 per search)
  and never take an account's place in the 500-result limit.
- **Account cards.** A card made from an account (directly or from the list) is titled with
  the display name, or "Reddit — @god" without one. Its fields are, in this order,
  *Platform*, *Username*, *Link*, *Bio* and *Status*. On the board, the bio is a short
  paragraph, the link is shortened and the status is a coloured pill; without a preview,
  only *Link* and *Status* stay in the card's grid (the title already says the site and
  the username).
- **Search summary.** A module's dated summary line heads the results window; without a
  results card it is written on the starting card in **one** field per module ("Summary —
  {module}"), updated by each new search.
- **Profile photos.** After the search, COSINT downloads the photos found (username search
  and Maigret) and stores them **in the board**: shared with your collaborators and kept
  in `.trace` exports. Bytes already downloaded **stay** in the board file (no clean-up),
  on your side and your collaborators', even after a removal or an undo; a `.trace` export
  only holds the photos still in use. Each photo comes from the address the profile page
  gives (any server, often outside the site). A square photo becomes the card's **profile
  photo** (128 px), a wide one (ratio above 1.6) its **banner** (600 × 200 at most).
  **Settings › Network › Download the profile photos found** (on by default, shared by all
  windows) turns this off: no photo request at all, cards show initials. Never in "100 %
  local" mode, nor by a visitor; unticking the setting or closing the board stops
  downloads in progress. The IP-address reminder mentions photos while it is on.
- **Three image formats.** Right-click an image on a card (or a thumbnail in the Details
  panel) › **Show as**: **Profile photo** (round, next to the title), **Banner** (strip at
  the top of the card) or **Image in the card** (as before). One profile photo and one
  banner per card at most; "Cover" now means the first image shown in the card. The same
  menu opens, copies, saves or removes the image (a visitor can only open, copy and save).
- **Undo.** The photos are their own undo step: the first Ctrl+Z removes the photos, the
  next one the search. A display-format change is one step too.
- **Keyboard in dialogs.** Standard dialogs keep Tab inside, are announced as modal and
  give focus back when closed (not the image viewer and the IP reminder, for Tab).

### 🪟 One COSINT, several windows

- **File › New window** (**Ctrl+Shift+N**) opens another window, so you can keep
  **several boards open side by side**. Starting COSINT again while it is running does the
  same: it is one more window of the same application, no longer a second copy running on
  the same profile.
- Every window shares the **same profile and data** (boards, settings, shortcuts, modules,
  add-ons, Market): a change made in one shows up in the others.
- **A board is open in one window at a time.** Opening it in a second window tells you so
  and offers to bring that window to the front. "Remove from this computer" is refused
  while the board is open elsewhere.
- A lookup belongs to the window that started it (closing that window cancels it); Python
  setup and add-on installs are shared and run to completion. "100% local" always wins:
  while one window is in that mode, no lookup reaches the Internet from any window.
- Closing a window does not quit COSINT while another one is open; closing the last one
  does. This is **not** a second participant: testing collaboration still takes two
  computers or two user accounts.

### 🪄 Arrange ▾ (Ctrl+Shift+L)

- **Arrange ▾** is a toolbar button. **One click (or Ctrl+Shift+L) always runs Smart
  mode**: each group of linked items becomes a **compact tree**, with the most central
  item at the top; its attributes sit in **columns on both sides** and in rows below,
  whichever keeps links readable. A simple chain is laid out as a zig-zag. An item with
  about 20 to 48 attributes linked only to it is arranged as a **rosette** around itself,
  when it fits. In Smart and By links modes, a group of 8 linked items or more is drawn
  **around its central item** when that suits it: branches all around, items fanned out,
  links rarely behind cards. It takes more room: zoom in to read link labels. Items **without links** (files, notes, images…) are arranged too,
  **alongside** the trees: one block per group, one row per broad family, in the order
  they were added to the board.
- **Group order**: people, usernames, aliases, user IDs, email addresses and phone numbers
  first, then the other entity types; then sources, notes, web links and code; then files:
  PDFs, images (HEIC and TIFF photos included), office documents, text, code, audio, video,
  others. A **results card** goes right after the item its lookup started from, when both
  are in the same block.
- The **▾** arrow offers **six other ways**: **By links** (trees only; unlinked items stay
  put and are walked around), **By type and file family** (one grid block per group, links
  ignored), **By date added to the board** (columns from left to right, oldest to newest;
  one column per day, week or month, or *Auto*: day if 12 different days at most,
  otherwise week if 12 weeks at most, otherwise month; unknown dates last; no label on the
  board, the message gives the unit and the number of columns; outside zones, a band of
  columns over 3:1 gets its sub-columns' height adjusted), **By event date**, **In a grid**
  (a single grid, by family then by order added) and **Declutter**, plus a **Preview
  before applying** option. The seven modes are also in the right-click menu (**Arrange
  selection ▸**) and the View menu (**View › Arrange ▸**).
- **By event date**: columns from the earliest to the latest fact (*Event dating* section
  of the Details panel); undated items go last, in order added. A range or duration sits
  at its first date. Same *One column per* setting as the date added; in *Auto* it can go
  up to the year. Modules only date *Event* entities, so after a search the "Undated"
  column is often the biggest.
- **Declutter** only moves apart items that overlap, without rearranging anything: an item
  that overlaps nothing never moves. The biggest item stays, then the oldest; the newest
  moves the shortest distance onto the grid, at least 30 px from everything. It never asks
  about unlinked items. With 2 or more items selected, only they move and the rest acts as
  obstacles; items hidden by a filter never move but still block; zones never move or grow.
- **Preview before applying** (checkbox in the ▾ menu; per-computer setting, off by
  default): nothing moves; each item to move appears as a dashed outline at its future
  place, and a bar at the bottom of the canvas offers *Apply* and *Cancel*. **Enter**
  applies, **Esc** cancels, **Ctrl+Z** also closes the preview (a second one undoes your
  last edit). Applying writes exactly what was shown, in one Ctrl+Z. The preview cancels
  itself if the board changes meanwhile, if you change a filter, go to the Timeline, draw
  a link or lose edit rights; it never appears in the PNG export.
- **Scope**: with at least two items selected (zones aside), only the selection is
  arranged, without a question; right after a search, so is the item it
  started from, if it has no other link. Otherwise the whole visible board is, and COSINT **asks
  before moving unlinked items** (except in By links mode; once accepted, not again for the
  same items until the board is closed): *Cancel · Linked items only · Arrange all* in
  Smart mode with linked items, *Cancel · Arrange* otherwise. Zones never change place;
  items hidden by a filter never move.
- **Zones**: items of a zone are arranged inside it, from its top-left corner. In Smart
  and By links modes, a zone too small for a group of at least 10 linked items may **grow
  to the right or downwards** (twice its size at most) when you arrange the whole board,
  only if links become clearly easier to read; otherwise the items go into a grid that fits
  the zone, or stay and a message says so. A zone never grows for a selection, when hidden
  by a filter or partly overlapping another zone. An item outside a zone never enters one.
- **One Ctrl+Z** undoes everything: positions, link paths **and the size of grown zones**
  (peers receive it all as one update); hand-drawn link paths of the moved items go back to
  automatic routing. Editors only, not while drawing a link route or in the timeline view.
  Ctrl+Z works right after a click on the button: shortcuts with Ctrl, Cmd or Alt now go
  through the buttons of the toolbar and top bar.

### 🛟 Robustness, safe exports and installation

- **A display error no longer empties the window.** Only what crashed is replaced by a
  message: the whole window (**Reload window**, **Copy details**), a dialog, a viewer, or
  a single board item, shown as *Unreadable item*, which keeps its links. A window whose
  display process dies reloads by itself (once a minute at most). Errors go to a local
  log (`logs/`, kept 30 days) that is sent nowhere; quoted text, paths, e-mail, web and
  IPv4 addresses are masked before writing, on a best-effort basis.
- **CSV exports are safer to open in a spreadsheet.** A cell starting with `=`, `+`, `-`,
  `@`, a tab or a line break gets a leading apostrophe, so that Excel or LibreOffice does
  not run it as a formula; COSINT's import removes it. Only the start of a cell is
  protected (see *Known limits*).
- **Source report**: a title, field or address coming from a website, a file or a peer can
  no longer load an image, create a link, run a query or break the layout when you open
  the file. **Visible change**: addresses in the report are no longer clickable (written
  as code, to copy and paste), and neither is a title that contains a web or e-mail
  address. Hidden text-direction characters (U+202E and its neighbours) are written
  visibly, as `‹U+202E›`.
- **Licences are shipped**: `LICENSE`, `THIRD_PARTY.md`, `LICENSE-IBM-Plex.txt` and
  `licenses-npm.txt` (the JavaScript libraries, including pdf.js, Apache-2.0) in the app's
  `resources` folder; the Electron and Chromium licences stay next to the executable.
- **Uninstall (Windows)**: the question about local data is asked in English, French or
  Polish and lists everything that would be erased; "No" stays the default. Fixed: for an
  "all users" install, "Yes" pointed at `C:\ProgramData\COSINT` instead of your own
  folder.
- **Debian / Ubuntu**: the `.deb` package recommends `python3` and `python3-venv`; if
  `python3-venv` is missing, the setup log ends with the command to run.

### 🌐 Menu, help, tutorial and privacy texts

- **The application menu is translated** (French, English, Polish) and follows the
  language chosen in Settings, in every window, without restarting (system language at
  first launch); so do the file-type names in the open and save dialogs.
- **Help menu**: **What's new in 2.0** (first entry), the modules, Market and add-ons
  guides (in French), **Report a problem…** (the public GitHub issue list: not for security
  problems, see [`SECURITY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/SECURITY.md))
  and *About*.
- **Tutorial**: three new steps (Arrange, modules, "A search leaves your computer").
  "Where your data goes" no longer says that your data goes nowhere but the participants'
  computers: the signaling server sees your IP address and room names derived from your
  share code (not your boards; see *Known limits*), and an online search sends the
  searched value to third-party sites, from your IP address.
- **More accurate privacy texts**: the home screen and the profile form say your boards
  stay on this computer *until you share them*; the status bar says "Peer-to-peer ·
  end-to-end encrypted"; content only goes through a server if you enter a TURN server in
  Settings, and stays encrypted there; on a shared board each participant keeps a full
  copy; "About" no longer says that your data stays on your computer.

### 🩹 Fixes

- A zone resized on another computer (or restored with Ctrl+Y) is drawn at its new size at
  once, and the PNG export no longer crops it.
- Light theme: secondary grey text now reaches at least 4.5:1 on every background
  (4.64:1 on the darkest, up from 4.44:1). The dark theme is unchanged.
- **Top bar of the board**: at high zoom (from 110 %) or in a small window, the *Home*
  button was covered by the search field and a click on it opened the search; at 173 % with
  many members, *Export* and *Settings* ran off the screen. The bar now tightens in steps:
  the search field yields first (down to its magnifier), then labels shrink (connection
  state, *Share*). No button is hidden; names and tooltips stay.
- **Receive guard**: the check that refuses, on arrival, edits a peer's role does not allow
  (a visitor writing, a non-admin changing roles or share keys) was **inactive since 1.4**
  (the origin of a received update was misread). It now covers the whole board, **between
  2.0 peers only** (a 1.9.x peer is not covered, and a local copy can always be modified),
  and never judges updates that carry several authors (initial sync, history), so a modified
  client can still get a write through. Each computer reverts **at most 3 times the same
  author**, which rules out revert loops; the price is that a persistent modified client
  gets through at the 4th try, and the 4th write of an editor demoted while their screen
  lagged is accepted. A modified client can also make an editor pass for a visitor in other
  peers' view, so that a legitimate edit, an administrator's included, is reverted (3 times
  at most per author and computer); the guard does not prevent that spoofing.
- **"The selection is already tidy: nothing to move"**: with 2 or more items selected, an
  arrange mode that moves nothing now speaks of the selection, not the board.
- **A blocked module no longer adds "No result"**: when a site blocks a module (too many
  requests, captcha, Cloudflare, robots.txt, 403…) and nothing is found, only "blocked by
  the site (…) for “target”" appears, since we cannot know whether there were results. This
  holds for every module and reason (with more than 3 problem messages, "No result" stays).
- **Holehe "blocked" threshold**: with no account found and at least 90 % of its sites
  answering "too many requests", Holehe now says "blocked by the site"; below that nothing
  changes. Measured on 2026-12-10: 78 of 117 sites limited (67 %) in normal operation, a
  margin of about 23 points. An offline computer also reads "blocked (too many requests)".
  With some accounts found, "partial result" now says how many sites were limited ("78
  sites out of 117 limited").
- **Search log wording**: *Result* counts the **lines found by the tools** (before sorting
  and merging), which can differ from the cards added (e.g. 13 lines, 3 cards); the target
  type is the starting card's (IP, Company…).
- **Market, first opening**: while the Python modules load (a few seconds), it says "Loading
  modules…" and shows "…" instead of a misleading "Modules 0".
- `domain_footprint` 1.0.2: "1 other not shown", "1 subdomain".

### 🔒 Security

- **Electron 43.8.7** (includes the eMudhra certificate distrust), **vite 6.4.6**, and
  updated **undici** and **fast-uri**.
- **Remaining, and honestly stated**: `npm audit` still reports **6 moderate** advisories
  through `minimatch` inside `electron-builder`: build tooling only, nothing ships in the
  app, and the proposed fix would downgrade electron-builder.
- The local Python engine is a new trust boundary: see the *Security* section of the
  README and [`SECURITY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/SECURITY.md). **A module is code that runs with your user
  rights**: only install modules you have read or written.
- **Module engine guards.** The engine itself drops a result whose field is not declared
  in the module's `pii_classes` (it checks the field name, not the value), checks
  `robots.txt` against a normalised reading of the path, builds the HTTP client itself and
  loads module code from its source only; each module's size and checking time are
  bounded. This is **not a sandbox**: all the modules of a lookup share one Python
  process.
- **Profile photo download, guarded.** The main process downloads only the photo addresses
  found in the report **it parsed itself** for that search and window (single use, 10
  minutes), the first 80 (confirmed accounts first): a peer that writes an address into a
  list cannot make it download anything. `https` only, no credentials; **public addresses
  only**, checked on every DNS answer, each redirect (3 at most) and the connected socket;
  5 seconds and 512 KiB per photo, 4 at once; no SVG, the bytes must really be PNG, JPEG,
  WebP, GIF or AVIF (4,096 px and 16.7 Mpx at most); honest User-Agent, no cookie, no
  referrer. Only bytes leave the main process: the **sandboxed** window decodes, crops and
  re-encodes them (96 KiB at most) and never loads the photo address itself; the
  Content-Security-Policy is unchanged. **Never in "100 % local" mode.**
- **Direct connection.** Photos, like module lookups, connect **directly** from your
  computer: only a VPN that covers the whole computer hides your IP address; a browser
  extension or a system proxy does not. Add-ons inherit the `HTTP(S)_PROXY` variables, and
  Python tools such as Sherlock may read the Windows system proxy.

### 🔧 Under the hood

- The `.trace` format stays at **v7** and the protocol is unchanged. **Update every
  member of each shared board.** The version is only checked on an access request, by the
  member who answers: a member already admitted and still on 1.9.2 keeps getting in.
- **No way back to 1.9.2.** Going back is not supported: the settings change version, and
  1.9.2 does not show results lists and resets image formats. Export your important
  boards as `.trace` before updating.
- **One application per data folder**: if a COSINT 2.0 already runs on the same data
  folder, `npm run dev` hands over to it and exits. To run the development build next to
  it, or two copies to test collaboration on one computer, set
  `COSINT_USER_DATA=<absolute folder>` (ignored by the installed app).

### 🧪 How to test 2.0

1. `npm install`, then `npm run dev`. Install **Python 3.11 to 3.14** if needed.
2. Open **Market › Environment** and click **Set up the Python environment** (network
   required, so not in "100 % local" mode). Wait until the status shows *ready*.
3. **One scenario per data type**: create the entity, set its **title** to the value,
   right-click → **Modules ▸**. Each result is linked to the entity, and Ctrl+Z removes it
   in one step. Values checked live on 2026-11-09:
   - **Username**: `gargron` → mastodon_profile; `torvalds` → github_profile (Linus
     Torvalds); `chris` → keybase_profile (Chris Coyne, with proofs on X/Twitter, GitHub,
     Reddit, Hacker News); `ben` → devto_profile (Ben Halpern).
   - **Account / profile** `jay.bsky.team` → bluesky_profile (Jay 🦋, DID
     `did:plc:oky5czdrnfjpqslsw2a5iclo`, created 2022-11-17).
   - **Email address**: one with a public Gravatar profile (yours, for instance) →
     gravatar_profile (`test@example.com` gives nothing); any address at `gmail.com` →
     dns_records (5 Google MX hosts, SPF, DMARC; only gmail.com is queried).
   - **Domain name**: `github.com` → dns_records, rdap_domain, wayback_snapshots (IP, MX
     Microsoft 365, 8 name servers; registrar MarkMonitor Inc., created 2007-10-09; first
     capture 2008-05-14); `example.fr` → rdap_domain (registrar FRENCH CONNEXION, nothing
     about the holder); `adobe.com` → hibp_breach_catalog (Adobe breach, 2013-10-04,
     152,445,165 accounts); `gmail.com` → disposable_email (`disposable = false`).
   - **Event** `Adobe` → hibp_breach_catalog (the same Adobe breach, looked up by name).
   - **Phone number**: `+1 650-253-0000` → phone_parse (United States, Mountain View, CA,
     America/Los_Angeles, no network); `+33 1 23 45 67 89` → phone_parse (France, fixed
     line, Europe/Paris).
   - **Image**: `https://avatars.githubusercontent.com/u/1024025?v=4` →
     avatar_owner_lookup (GitHub account `torvalds`).

   The `meta` type has no board entity: test it on the command line, e.g.
   `cd cosint && python -m cli.cosint lookup --target=https://github.com/ --kind meta --modules wayback_snapshots --format json --out wayback.json`.
4. **External tools**: in the **Market**, *Add-ons* segment, install **Sherlock** (accept
   the consent dialog), then right-click a *Username* entity titled `torvalds` → **Modules
   ▸ › External tools › Sherlock**: profile URLs appear as linked *Account / profile*
   entities. Install **ExifTool**, then **Modules ▸ › External tools › ExifTool — analyse a
   file…** with an original camera photo (JPEG with EXIF): make, model and dates appear as
   fields of that entity (an image already on the board was re-encoded on import, which
   strips its metadata). In "100 % local" mode, check that install and run are refused.
5. **Market**: install `rdap_ip`, create an *IP* entity titled with a public IP address,
   then right-click → **Modules ▸**: the holding organisation and the country appear,
   linked to the entity. Edit a file in `cosint-modules/rdap_ip/`: the card turns
   *Modified locally*, and **Repair** restores it. Create a module in **Market › Create a
   module**, copy its folder elsewhere, change its `slug`, then **Import a module from a
   folder…**: the consent dialog appears and the module is listed as *Personal*; delete
   it. In "100 % local" mode, installing a Market module still works and running it is
   refused.
6. Select files and notes without links and press **Ctrl+Shift+L**; then try each mode of
   the **▾** menu, with and without *Preview before applying*.
7. Tests: `npm test`, then `cd cosint && python -m pytest` (venv with
   `pip install -e ".[dev]"`); each module also has offline tests in
   `cosint/modules/<slug>/tests`. Installer: `npm run build:win` (or `build:linux`).

#### Troubleshooting

- **The status says *needs setup* after an update**: COSINT's Python environment
  remembers which lock file installed it. When an update changes the dependencies, click
  **Set up the Python environment** again (*Market › Environment*); no module can run
  until then.
- **`github_profile` says *GitHub quota reached*, or `avatar_owner_lookup` *too many
  requests***: the anonymous GitHub quota (60 requests/hour per IP, shared by
  `github_profile`, `avatar_owner_lookup` and `email_footprint`) is used up. Wait for the
  reset.
- **An add-on won't install**: check the Python version (3.11 to 3.14, chosen in *Market ›
  Environment › Choose Python…*; theHarvester needs 3.14), Perl on Linux for ExifTool, and
  the network mode. A *hash mismatch* means the downloaded file is not the pinned one: do
  not work around it. **Instaloader** 401/429 errors are Instagram rate limits on
  anonymous access: wait. Full table:
  [`docs/ADDONS.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/ADDONS.fr.md#10-dépannage).

#### Known limits

- The installer and the updates are **not code-signed** (Windows SmartScreen may warn).
- The Polish texts have not been proofread by a native speaker.
- Module lookups and photo downloads **use no proxy**: behind a mandatory proxy, no online
  module succeeds (add-ons are different, see *Security*).
- **Market**: the catalog is the one shipped with the app; there is no online index, so
  a module update arrives with a COSINT update. An imported module of kind `meta` is not
  offered on company, address or wallet entities (only catalog modules declare entity
  types). Every module lookup starts from the right-click menu of an entity: there is no form to run a
  module on a typed value. Module operations show no progress log. A personal folder that reuses the
  identifier of a bundled module cannot be deleted from the Market: remove it by hand.
- **Share code strength.** The share code has 60 bits of entropy, and the room names the
  signaling server sees are derived from it with a fast key derivation (HKDF-SHA-256,
  public salt). The operator of a signaling server can therefore, in theory, recover a
  share code by exhaustive search, at a high cost (years on one GPU) but within reach of a
  well-funded attacker. With the code they can see the members' IP addresses from the
  waiting room and, on a board with "Open" access, be admitted. Mitigations: use "On
  approval" or "Private (locked)" access, self-host the signaling server (`server/`),
  regenerate the code if it may have leaked, and do not treat it as a long-term secret.
- **Search log**: a search cut short by closing the board leaves no entry and no
  notification. A board from before 1.4 that stayed shared has no administrator, so nobody
  can purge its log. Under 900 px wide, the log hides the Operator and Duration columns
  and can cut off the time in the Date column.
- **`username_sites`** counts the sites without a clear answer (11 of 151 in the real run:
  « sans réponse claire ») but does not name them; some sit behind Cloudflare or a captcha
  and answer 403 to an honest client.
- **Search tools**: "Install the pack" has no *Stop* button. The 500-result cap covers the
  whole full username search: in the worst case the end of the multi-site list is cut
  (counted and announced). Results card headers are not translated at display time.
  Bundled module notices exist in French and English (Polish shows English). In the
  Market, Holehe's risk hint still mentions password recovery, although it runs with
  `-NP`.
- **Profile previews and photos** (one real run so far, 2026-12-10: 7 accounts, 2 photos):
  which of the 151 sites really expose preview tags is not measured; a photo that fails
  is not retried; if you **undo the search then redo it before the photos arrive**, the
  photos are skipped, and if photos land after you undid another action, its redo is lost;
  the preview filters can be wrong in rare cases ("Line Renaud" on a site called "Line"
  loses its name); AVIF decoding memory is bounded by Chromium only; pasting a results
  card into another board beyond the clipboard size limit leaves its row photos behind.
- **Results lists and cards**: a module's dated summary line is written **in French** in
  every language, and field names created by modules (“Created at”…) stay in English. A peer still on v1.9.2 sees results cards without their list and resets
  image formats when it edits a gallery. An account card whose *Link* was changed or
  deleted is not recognised on a rerun (a new card is created).
- **Arrange ▾**: an item with dozens of attributes stays hard to read; in By date, By type
  and In a grid modes links cross the columns and blocks (use Smart to read links); a
  narrow zone that cannot grow gives a grid; avoid arranging a zone others are editing.
  After a second search on the same item, click an empty spot before arranging, or only the
  new results move. Adding an item can redraw its whole group.
  **Declutter** moves only the lower card of a results grid whose rows overlap, toward the
  nearest free spot (it does not push the grid), within 4,096 px.
- **CSV**: Excel with French regional settings splits on `;`, so in a comma- or
  tab-separated export, what follows a `;` inside a value can be read as a formula (export
  with the `;` separator).

---

## 🇫🇷 Français

**COSINT 2.0 fait entrer les modules OSINT dans le tableau : clic droit sur une entité,
une recherche, et les résultats arrivent sur le tableau sous forme d'entités liées,
synchronisées chez tous les pairs et annulables d'un seul Ctrl+Z. Un bouton Ranger ▾
range aussi le tableau en un clic, éléments reliés comme fichiers sans lien. Vos tableaux,
le format `.trace` et le protocole pair-à-pair ne changent pas.**

Avant de mettre à jour : **mettez à jour tous les membres de chaque tableau partagé**, et
sachez qu'il n'y a **pas de retour arrière vers la 1.9.2** (voir *Sous le capot*).

### 🧩 Modules OSINT

- **Un moteur de recherche Python est livré avec l'application.** `cosint` 0.4.1 tourne
  sur votre propre poste, dans un processus séparé. Il est fourni avec **15 modules prêts à
  l'emploi**, listés plus bas. Tous utilisent des sources publiques et documentées, **sans
  clé d'API ni compte**, respectent `robots.txt` (une exception documentée : Gravatar) et
  **ne renvoient jamais de mot de passe ni d'identifiant de connexion**.
- **Rappel adresse IP / VPN.** Avant la première recherche qui quitte votre poste, puis au
  plus une fois toutes les 12 heures (toutes fenêtres confondues), une fenêtre rappelle
  que les requêtes partent de votre propre adresse IP, que chaque service interrogé peut
  l'enregistrer avec la valeur recherchée, et que COSINT n'anonymise rien : pour une
  enquête sensible, activez d'abord un VPN qui couvre tout l'ordinateur. Les requêtes des
  modules et le téléchargement des photos s'annoncent aussi sous la signature « cosint »
  (User-Agent), que le VPN ne cache pas. « Ne plus afficher cet avertissement » la fait
  taire ; Paramètres › Réseau la rétablit. Les deux modules hors ligne (`phone_parse`,
  `disposable_email`) ne l'affichent jamais, et le mode « 100 % local » bloque toutes les
  recherches. L'add-on intrusif Holehe garde à la place sa propre confirmation (jamais
  deux fenêtres de suite), avec le même rappel ; sa case « Ne plus demander pendant cette
  session » vaut 12 heures au plus. Un add-on lancé seul n'affiche que la phrase sur les
  photos (si leur téléchargement est activé).
- **La fenêtre Market** (voir plus bas) liste les modules installés avec leur version, leurs
  types de cible, leurs domaines contactés, leur palier de confiance et, le cas échéant,
  la raison du refus.
- **Créer un module sans quitter l'application.** Dans **Market › Créer un module**, donnez
  un nom, les types de cible et une URL modèle comme `https://site.tld/@{target}` ; COSINT
  génère le module et le contrôle. Vous pouvez ensuite modifier son `module.py` (voir
  [`docs/MODULES.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MODULES.fr.md)).
- **Clic droit sur une entité → Modules ▸** ne propose que les modules qui acceptent le
  type de cette entité. Les résultats deviennent des **entités liées** autour de celle que
  vous avez cliquée : profil, identifiant, nom affiché, autres adresses. Une entité déjà
  présente sur le tableau est reliée au lieu d'être dupliquée. Elles sont synchronisées en
  pair-à-pair comme toute autre modification, et l'ensemble du résultat s'annule en **un
  Ctrl+Z**.
- **Une recherche ne part que sur votre demande.** Rien ne tourne en arrière-plan. **Le
  mode « 100 % local » refuse toute recherche.** Le tableau ne charge jamais d'image
  distante (seuls des fichiers rangés dans le tableau s'affichent) et seules les adresses
  `http(s)` sont conservées. Une seule exception : les **photos de profil** trouvées par
  une recherche de pseudo sont téléchargées après la recherche, avec leurs propres
  protections et leur réglage (voir *Résultats soignés*).
- **Les blocages sont expliqués dans votre langue** : trop de requêtes, quota GitHub
  atteint (`github_profile`), accès refusé, captcha demandé, protection anti-robots
  Cloudflare, compte connecté exigé, robots.txt. Un quota atteint après des résultats
  affiche un résultat partiel, avec la raison.
- **Prérequis** : Python **3.11 à 3.14** sur le poste (3.15 pas encore pris en charge). La
  première fois, ouvrez **Market › Environnement** et cliquez sur **Préparer
  l'environnement Python**. COSINT crée alors son propre environnement virtuel dans son
  dossier de données et y installe les cinq dépendances (httpx, pydantic, pyyaml,
  beautifulsoup4, phonenumbers). Cette étape a besoin du réseau. Quand Python est
  introuvable, trop ancien ou trop récent, l'onglet *Environnement* nomme la plage acceptée
  et propose **Télécharger Python 3.14 (python.org)**.

#### Les 15 modules livrés

| Module | Type de cible (entité du tableau) | Source | Ce qu'il trouve | Réseau | Limites / quota |
| --- | --- | --- | --- | --- | --- |
| `mastodon_profile` | username, social (Nom d'utilisateur, Compte / profil) | API publique de mastodon.social | URL du profil, handle, nom affiché, avatar, abonnés, dernière activité publique | Oui | mastodon.social seulement |
| `github_profile` 1.1.0 | username | API REST GitHub | Profil, nom, avatar, e-mail public, entreprise, localisation, site, compte X, bio, date de création, dépôts publics, abonnés, **comptes sociaux liés** | Oui | **60 requêtes/heure par IP** sans clé, partagées avec `avatar_owner_lookup` et `email_footprint` ; un profil existant coûte 2 requêtes (environ 30 profils/heure) ; comptes « Enterprise Managed Users » (noms avec `_`) non couverts ; conditions de l'appel des comptes liés non relues |
| `keybase_profile` | username | API Keybase `user/lookup` | Profil, nom complet, localisation, bio, **comptes prouvés** (X/Twitter, GitHub, Reddit, Hacker News…), domaines et sites prouvés | Oui | Preuves valides seulement ; jamais de clé, signature ni `salt` |
| `devto_profile` | username | API Forem v1 de dev.to | Profil, nom, site, comptes GitHub et X liés, avatar, localisation, bio, date d'inscription | Oui | 0,5 requête/s |
| `gravatar_profile` | email (Adresse email) | API Gravatar Profiles v3 + avatar | Profil public, nom affiché, avatar, comptes vérifiés, entreprise, poste, localisation, bio, liens | Oui | **Seule l'empreinte SHA-256 quitte le poste**, jamais l'adresse ; 100 requêtes/heure ; exception robots.txt documentée |
| `disposable_email` | email, domain | Liste CC0 *disposable-email-domains* embarquée (10 181 domaines, instantané du 2026-11-09) | Domaine jetable ou non (sous-domaines compris) | **Non** (hors ligne) | Instantané rafraîchi à chaque version ; « false » = absent de la liste |
| `dns_records` 1.1.0 | domain, email (Nom de domaine, Site web, URL, Adresse email) | API JSON de Google Public DNS | IP, serveurs de noms, MX et fournisseur de messagerie (Microsoft 365, Google Workspace…), SPF, DMARC, TXT de vérification ; sur un domaine aussi CAA, SOA, DNSSEC (DS), HTTPS, MTA-STS, TLS-RPT, BIMI et le nom inverse de 2 adresses au plus | Oui | 13 à 15 requêtes pour un domaine qui existe (6 sinon), 3 par e-mail (seul son domaine est lu) ; 20 valeurs max par type ; gmail.com apparaît comme « Google Workspace » ; conditions de Google Public DNS non relues |
| `rdap_domain` | domain | RDAP via rdap.org puis le registre | Bureau d'enregistrement (nom, n° IANA, site, e-mail d'abus), dates de création/expiration/mise à jour, statuts, serveurs de noms, organisation et pays du titulaire s'ils ne sont pas masqués | Oui | 6 hôtes de registre seulement, derrière rdap.org (sinon `degraded`) ; jamais de contact admin/tech ni de personne physique |
| `phone_parse` | phone (Numéro de téléphone) | Bibliothèque `phonenumbers` (libphonenumber) et, pour la France, données de numérotation de l'ARCEP embarquées (Licence Ouverte) | Format E.164 et international, validité, pays, zone, opérateur d'origine, type de ligne, fuseau horaire ; pour un numéro français, l'attributaire d'origine de la tranche et une catégorie d'usage (résumé rédigé par COSINT d'après le site de l'ARCEP, pas un fichier de l'ARCEP) | **Non** (hors ligne) | Région FR par défaut sans `+` ; opérateur d'origine seulement (portabilité non vue) ; aucun annuaire inversé |
| `bluesky_profile` | social, username | API publique (AppView) de Bluesky | Profil, handle, domaine du handle, nom affiché, avatar, bio et ses liens, site, DID, abonnés, date de création | Oui | Un nom avec `_` est essayé avec `-`, à **confiance divisée par deux** |
| `hibp_breach_catalog` | domain, breach (Nom de domaine ; Événement intitulé du nom de la fuite) | Catalogue public des fuites Have I Been Pwned (v3 sans clé, CC BY 4.0) | Fuites connues d'un domaine ou d'une fuite nommée : date, taille, catégories de données, description, liens | Oui | **Pas de recherche par e-mail** (clé payante) ; métadonnées d'organisation seulement ; fuites sensibles ignorées |
| `avatar_owner_lookup` | image (Image dont le titre est l'URL de l'avatar) | API GitHub et API de mastodon.social | Le compte propriétaire d'une URL d'avatar GitHub ou mastodon.social | Oui | **Pas de recherche d'image inversée** : lit l'identifiant inscrit dans l'URL ; partage le quota GitHub |
| `wayback_snapshots` | domain, meta (Nom de domaine, Site web, URL ; `meta` en ligne de commande seulement) | API de disponibilité et serveur CDX de la Wayback Machine | Capture la plus proche, première et dernière capture (dates et liens), années de captures | Oui | Lent (10 à 26 s par requête CDX pour un grand site) ; ~15 requêtes/min max ; ne déclenche jamais d'archivage |
| `username_sites` | username | Liste de sites WhatsMyName (données sous CC BY-SA 4.0, voir `THIRD_PARTY.md`) ; 151 sites (158 validés un par un le 2026-11-22, 7 retirés par la relecture finale ; liste relue le 2026-12-09, toujours 151) | Les sites où un compte de ce nom existe : site, lien du profil, catégorie, état (*Confirmé* / *À vérifier*) et, quand la page de profil en donne un, un aperçu (nom affiché, présentation, adresse de la photo) ; au-delà de 6 comptes, réunis dans une fiche de résultats | Oui | **Jamais dans « Tous les modules compatibles »** : à lancer soi-même, une recherche à la fois. Identité réelle, `robots.txt` respecté, aucun cookie, aucun déguisement en navigateur ; les sites pour adultes, de rencontre, de santé et politiques ne sont jamais interrogés. Un résultat est une piste, pas une preuve. Mesuré deux fois : 8 s et 18 s |
| `email_footprint` 1.1.0 | email (Adresse email) | Libravatar, recherche d'utilisateurs GitHub, Google Public DNS, plus une analyse hors ligne | Ce que le titulaire de l'adresse a publié : avatar, profil GitHub affichant l'adresse, nature de l'adresse (webmail, entreprise, alias, fonction) | Oui | 4 requêtes au plus ; aucun formulaire d'inscription, de connexion ou de mot de passe oublié. Essayé sur le réseau réel le 2026-12-10 : les services ont répondu normalement, rien de public pour l'adresse essayée ; aucune réponse positive observée pour l'instant |

Détails par module : [`docs/MODULES.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MODULES.fr.md).

Les quatre modules livrés qui embarquent des données tierces (`username_sites`,
`phone_parse`, `disposable_email`, et `rdap_domain`, qui contient un court extrait de la
Public Suffix List sous MPL 2.0) déclarent leur licence et leur attribution ; voir
[`THIRD_PARTY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/THIRD_PARTY.md).

### 🧰 Add-ons : des outils OSINT reconnus, installés à la demande

- **Huit outils OSINT open source alimentent désormais le tableau**, depuis le même clic
  droit (**Modules ▸ › Outils externes**) : **Maigret** et **Sherlock** (pseudonyme),
  **Holehe** (e-mail), **subfinder** et **dnstwist** (domaine), **ExifTool** (métadonnées
  d'un fichier original, par **Analyser un fichier…**), **Instaloader** (profil Instagram
  public, en anonyme uniquement) et **theHarvester** (domaine, sources passives sans clé
  uniquement ; Python 3.14, construit sur votre poste depuis l'archive épinglée de son
  étiquette GitHub). Leur sortie devient des entités liées ordinaires, synchronisées chez
  les pairs et annulables d'un Ctrl+Z, comme les résultats de module. **PhoneInfoga n'est
  plus proposé** (amont non maintenu depuis 02/2024, jamais essayé sur le réseau réel) :
  aucun outil externe pour un numéro de téléphone, `phone_parse` reste. Une copie déjà
  installée reste dans le dossier de données (`addons/phoneinfoga/`) : supprimez-la à la
  main.
- **Rien n'est embarqué.** Chaque add-on n'est installé **que si vous cliquez sur
  Installer** (sur sa fiche, dans le *Market*), sur votre poste, depuis sa source
  officielle : PyPI dans **son propre environnement virtuel isolé**, chaque paquet étant
  figé par un verrou à empreintes (`pip --require-hashes`, roues uniquement — **trois
  exceptions nominatives sont construites sur votre poste depuis leur code source, et
  leurs scripts de construction s'exécutent donc avec vos droits : Holehe et `shodan`
  (dépendance de theHarvester), qui ne publient aucune roue, depuis leur archive source
  PyPI épinglée, et theHarvester lui-même depuis l'archive épinglée de son étiquette
  GitHub** ; leurs outils de construction sont eux aussi épinglés, sans isolation de
  construction), ou un binaire officiel dont l'**empreinte SHA-256 est vérifiée avant
  extraction**.
  COSINT ne redistribue aucun de ces outils, y compris ceux sous GPL (Holehe,
  theHarvester, et ExifTool en Artistic/GPL).
- **Consentement d'abord.** Avant l'installation, une fenêtre de l'application indique ce
  que l'outil contacte, sa licence, son niveau de risque (passif / actif / **intrusif**)
  et une notice légale. Le consentement est redemandé si la version, le risque ou la notice
  changent. **Holehe est intrusif** (il interroge les formulaires d'inscription et de
  connexion d'environ 120 sites) : il tourne sans les vérifications par récupération de mot
  de passe (`-NP`), exige une case « J'ai compris » cochée et une confirmation à chaque
  lancement (sauf case « Ne plus demander pendant cette session » cochée, 12 heures au
  plus) ; les indices de récupération masqués ne deviennent jamais des entités.
- **Explicite, un à la fois.** Les add-ons ne font **jamais** partie de « Tous les modules
  compatibles », des lancements sur une sélection ni de quoi que ce soit d'automatique. Un
  seul add-on tourne à la fois, avec un délai de 10 minutes au plus, et il est annulable.
  **Le mode « 100 % local » refuse l'installation comme l'exécution.**
- **Sherlock : résultats contre-vérifiés.** Après chaque recherche, Sherlock est relancé sur
  les sites qui ont répondu « trouvé », avec un pseudonyme aléatoire qui n'existe pas. Un
  site qui « trouve » aussi ce pseudonyme est **douteux** (jamais une fiche de lui-même :
  il reste dans une liste) ; un site qui ne le trouve pas est **Confirmé** (le compte peut
  être celui d'un homonyme) ; tout le reste (site injoignable ou qui bloque, étape
  annulée) est **non vérifié**. Douteux et non vérifié s'affichent tous deux **À vérifier**,
  sur chaque ligne et dans le champ *État* des fiches ; aucun pourcentage de confiance n'est
  affiché. Coût : une requête de plus par site revérifié (150 au plus, 2 minutes au plus)
  et les deux requêtes de Sherlock vers GitHub une seconde fois. Annuler cette étape garde
  les résultats, non vérifiés. Pour la désactiver : **Market** › fiche de Sherlock ›
  *Contre-vérifier automatiquement les résultats*. Maigret n'est pas contre-vérifié.
- **Prérequis** : Python 3.11 à 3.14 pour les add-ons pip (theHarvester : 3.14) ;
  **Perl** sous Linux pour ExifTool. Windows x64 et Linux x64 uniquement.
- ⚠️ **Un add-on est du code tiers qui s'exécute avec vos droits, sans bac à sable**, et ses
  requêtes ne passent pas par les garde-fous réseau du moteur de modules. COSINT garantit
  *quel* code est installé, pas ce qu'il fait. Il n'existe volontairement **aucun moyen
  d'ajouter une commande personnalisée** : un nouvel add-on arrive par une pull request
  relue (entrée de catalogue, verrou à empreintes ou binaire épinglé, analyseur et
  fixtures). Guide : [`docs/ADDONS.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/ADDONS.fr.md).

### 🛒 Market : add-ons et modules dans une seule fenêtre

- **Un seul endroit pour parcourir, chercher et gérer.** La nouvelle fenêtre **Market**
  s'ouvre depuis la barre d'outils d'un tableau (bouton **Market**), le menu
  **Outils › Market…** ou le bouton **Market** de l'écran d'accueil (barre latérale), sans
  ouvrir de tableau. Elle a trois onglets : **Catalogue**, **Créer un module** et
  **Environnement** (préparation de Python). Une recherche de module ne part jamais du
  Market, seulement d'un clic droit sur une entité ; le seul lancement proposé là est
  **Analyser un fichier…**, sur la fiche d'ExifTool. Le Catalogue liste ensemble les
  add-ons et les modules, avec une recherche sur le nom, la description, l'identifiant et
  les domaines contactés, les segments Tout / Add-ons / Modules, et des filtres par type
  de donnée et par état. Chaque élément a une fiche de détails avec ses domaines
  contactés ; les add-ons et les modules y montrent aussi leur notice légale. Sous 900 px
  de large, la recherche prend toute une ligne et les commandes passent ensemble sur la
  suivante.
- **13 modules facultatifs**, livrés avec l'application mais chargés seulement une fois
  installés (les anciens modules « DNS avancé » et « comptes sociaux GitHub » vivent
  désormais dans `dns_records` et `github_profile`) :

  | Module | Entités du tableau | Source |
  | --- | --- | --- |
  | `npm_maintainer` | Nom d'utilisateur, Alias / pseudo, ID utilisateur | Registre npm |
  | `openpgp_key_lookup` | Adresse email | keys.openpgp.org |
  | `rdap_ip` | **IP**, Nom de domaine | RDAP : rdap.org, les cinq registres Internet régionaux et Registro.br |
  | `ipwhois_geo` | **IP**, Nom de domaine | ipwho.is |
  | `fr_company_registry` | **Entreprise**, Institution, Identifiant unique | API de l'État recherche-entreprises.api.gouv.fr |
  | `gleif_lei` | **Entreprise**, Institution, Identifiant unique | Index mondial des LEI de la GLEIF |
  | `fr_address_geocode` | **Adresse**, Ville, Lieu | Géoplateforme de l'IGN, Base Adresse Nationale |
  | `btc_address` | **Portefeuille** | Explorateur de blocs mempool.space |
  | `ip_network_report` | **IP**, Nom de domaine | Opérateur du réseau et préfixe annoncé (Team Cymru via Google Public DNS, RIPEstat en secours), liste des sorties Tor, plages d'adresses de fournisseurs cloud embarquées |
  | `domain_footprint` | Nom de domaine, Site web, URL | Cert Spotter (noms dans les certificats), Wayback Machine, document OpenID de Microsoft 365, liste HSTS preload |
  | `company_registries` | **Entreprise**, Institution, Identifiant unique | Registres publics de Norvège, Finlande, Tchéquie et Pologne |
  | `phone_complaints_us` 1.0.1 | Numéro de téléphone | Données ouvertes de la FCC : signalements de consommateurs sur des appels affichant un numéro `+1` (un quota atteint s'affiche « bloqué par le site ») |
  | `person_name_search` 1.1.0 | **Personne** | Huit sources publiques (recherche d'entreprises de l'État français, OpenAlex, theses.fr, IdRef, Library of Congress, GND, data.bnf.fr, Bluesky), 10 requêtes au plus ; mastodon.social a été retiré : il n'avait donné aucun candidat lors des recherches réelles du 2026-11-22 |

  Tous utilisent des sources publiques et documentées, sans clé d'API. Aucun module livré
  n'accepte les entités IP, Entreprise, Institution, Adresse, Ville, Portefeuille,
  Identifiant unique ni Personne : ces modules facultatifs, si.
  `person_name_search` ne liste que des **candidats**
  (des homonymes tant que vous ne les avez pas vérifiés), dans une fiche de résultats à
  part ; rien n'est écrit sur la fiche de la personne (la ligne datée qui résume la
  recherche s'affiche en tête de la fenêtre de résultats ; seule une recherche sans aucun
  candidat l'écrit sur la fiche, dans un seul champ que les recherches suivantes mettent à
  jour), et c'est vous qui le lancez. Une ancienne copie installée de `person_name_search`
  ou de `phone_complaints_us` se met à jour depuis le Market. Le 2026-12-10, depuis un VPN,
  `ip_network_report`, `domain_footprint` et `company_registries` ont donné des résultats
  réels (une adresse IP publique, un domaine, une entreprise norvégienne) et
  `email_footprint` a répondu normalement : plus aucun module ne porte le badge « Jamais
  essayé en réel » (le mécanisme reste dans l'application). Le statut « À cocher
  vous-même » ne change pas (voir *Outils de recherche*).
- **Un identifiant ne part pas comme un nom.** `company_registries` n'envoie un numéro
  qu'au registre de son pays, et seulement s'il porte le préfixe de ce pays (`NO`, `FI`,
  `CZ IČO`, `PL KRS`, `PL NIP`) ; un numéro sans préfixe n'est envoyé nulle part. Les trois
  modules d'entreprises (`fr_company_registry`, `gleif_lei`, `company_registries`)
  refusent d'envoyer comme « nom d'entreprise » ce qui a la forme d'un identifiant : IBAN,
  téléphone ou sécurité sociale, passeport ou plaque française, six chiffres groupés.
  `fr_company_registry` cherche toujours un SIREN, un SIRET ou un numéro de TVA français
  valide (seul le SIREN est envoyé). Coût : une entreprise dont le nom contient six chiffres
  groupés ne se cherche pas par nom. La garde reste une heuristique : ses limites sont
  dans le `README.md` de chaque module.
- **Installer est une copie locale vérifiée.** Ni téléchargement, ni Python, ni réseau :
  les fichiers viennent du catalogue de l'application et chacun est comparé à son
  SHA-256. Cela fonctionne en mode « 100 % local ». Lancer un module demande toujours
  l'environnement Python et le réseau.
- **Des états clairs** : *Inclus* (les 15 modules livrés, avec leur interrupteur),
  *Disponible*, *Installé*, *Mise à jour disponible*, *Modifié localement* (un clic sur
  **Réparer** remet les fichiers du catalogue) et *Personnel*.
- **Importer un module depuis un dossier.** Le dossier est copié avec des plafonds
  stricts (64 fichiers, 2 Mio, types de fichier texte uniquement), les liens symboliques
  et les jonctions sont refusés, la copie doit passer le contrôle des modules, et une
  fenêtre de consentement dans votre langue indique qui a écrit le module et quels
  domaines il contacte. Les modules personnels peuvent être **supprimés** depuis
  l'application.
- ⚠️ **Un module importé est du code Python tiers qui s'exécute avec vos droits.** Le
  contrôle est une vérification d'hygiène, pas un bac à sable. N'importez que du code que
  vous avez lu.
- **Note franche sur les conditions des sources.** Chaque module du Market a un
  `LEGAL.md` qui donne le lien vers les conditions de ses sources et dit si ces pages ont
  été relues à l'écriture du module. Pour neuf des treize modules, elles n'ont pas toutes
  été relues, et leur notice du Market le dit : `btc_address`, `fr_company_registry`,
  `npm_maintainer`, `openpgp_key_lookup`, `rdap_ip`, `ipwhois_geo` (seule une copie
  enregistrée a été lue), `ip_network_report`, `domain_footprint` et
  `company_registries`. Les modules livrés `dns_records` et `github_profile` le disent
  aussi pour les conditions de Google Public DNS et l'appel des comptes liés. Le détail
  est dans chaque `LEGAL.md`.
- Guide : [`docs/MARKET.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/MARKET.fr.md).

### 🎛️ Outils de recherche : packs, clic droit, assistant du premier lancement

- **Huit packs.** Les modules sont rangés selon ce que vous cherchez : Pseudos et comptes,
  Adresses e-mail, Numéros de téléphone, Domaines et sites web, Adresses IP, Entreprises et
  organisations, Personnes (recherche sensible), Lieux, images et cryptomonnaies. Le
  Market, le clic droit et l'assistant partagent cette liste. Les quatre premiers sont
  cochés d'office, Personnes jamais. Avec les choix par défaut, **aucun module du Market
  n'est installé** et aucun outil externe n'est coché.
- **Modules « À cocher vous-même ».** Sept modules ne sont jamais installés par un pack ni
  par **Installer le pack** : `npm_maintainer`, `openpgp_key_lookup`,
  `phone_complaints_us`, `domain_footprint`, `ip_network_report`, `company_registries` et
  `person_name_search`. Chacun garde son propre bouton d'installation, parce que les
  conditions de ses sources n'ont pas toutes été relues ou que la recherche est sensible.
- **Clic droit sur une entité › Modules ▸**, dans cet ordre : **Recherche de pseudo
  complète** (pseudo ou alias seulement : la recherche multi-sites plus les profils GitHub,
  Keybase, DEV, Bluesky et Mastodon en un seul lancement, 110 s au plus ; au-delà de
  5 fiches, une confirmation annonce d'abord le nombre de sites), **Tous les modules
  compatibles**, un sous-menu par pack avec **Lancer le groupe** (jamais un outil externe
  ni un module à lancer seul), **Autres modules ▸** (modules personnels), puis **Outils
  externes ▸**, l'ancien *Add-ons*. Au plus 6 entrées au premier niveau ; un pack qui n'offre
  qu'un module pour l'entité est affiché à plat. Une vraie recherche complète sur « cosint »
  (2026-12-10) a contacté 156 sites ou services en 23 s environ : 140 à 141 des 151 sites
  vérifiés, 7 comptes, 2 photos.
- **Market par pack.** Le catalogue est rangé par pack, puis « Autres modules ».
  **Installer le pack** (aujourd'hui sur IP, Entreprises et Lieux) installe un à un les
  modules du Market de ce pack, jamais un module « À cocher vous-même » ni un outil
  externe, et donne le bilan. Les modules livrés montrent leur notice légale, la licence
  du code, celle des données et leur source (« Hors ligne » pour les deux modules hors
  ligne). La recherche trouve les noms dans les trois langues et les anciens noms.
- **Noms traduits.** Les 15 modules livrés ont un nom en français, anglais et polonais
  (« Service — quoi »), affiché dans la langue de l'interface au lancement de la recherche.
- **Assistant « Choisir mes outils de recherche ».** Il s'ouvre une fois, juste après la
  création du profil (« Plus tard » le referme), en 5 écrans : bienvenue, packs, Python,
  outils externes, récapitulatif (3 en mode « 100 % local » : ni Python ni outils
  externes). Aucune recherche ne part pendant ce temps. Avec les choix par défaut, rien
  n'est copié depuis le Market et aucun réglage ne change ; les outils externes ne sont
  jamais cochés et gardent leur propre consentement. Rouvrez-le depuis l'accueil (bouton
  **Outils de recherche**, avec une pastille tant que vous n'avez pas choisi), **Market ›
  Par pack…** ou **Paramètres › À propos**. Sur un poste déjà réglé, « Choix par défaut »
  désactive IP, Entreprises, Lieux et les modules « À cocher vous-même » actifs (rien n'est
  désinstallé ; les changements sont listés d'abord) ; décocher un pack décoche ses modules
  « À cocher vous-même ».
- **Vous venez de la 1.9 ?** Rien ne s'ouvre seul. Une carte **Nouveau en 2.0** sur
  l'accueil propose *Choisir mes outils*, *Nouveautés 2.0* et *Masquer*. **Aide ›
  Nouveautés 2.0** (en tête du menu Aide) ouvre une fenêtre de cinq lignes ; elle ne fait
  rien pour un visiteur. La pastille du tutoriel revient.
- **Paramètres › À propos › Licences des logiciels tiers** montre `THIRD_PARTY.md`,
  sélectionné dans son dossier même hors ligne (jamais ouvert dans un programme).

### 📜 Journal des recherches

- **Un journal de chaque recherche qui a quitté votre poste**, conservé dans le tableau :
  qui, quand, la valeur cherchée, chaque outil avec sa version et son résultat, les fiches
  ajoutées et la durée. Bouton **Journal des recherches** de la barre du haut (éditeurs et
  administrateur seulement ; un lien *Journal* figure aussi dans l'indicateur des
  recherches en cours) ; un visiteur ne voit ni l'un ni l'autre. C'est un **journal de
  travail, indicatif, non probant** ; une entrée ne contient que des codes et des nombres,
  jamais le texte d'une erreur. Il a des filtres et des **exports CSV et Markdown** des
  lignes affichées.
- **Données personnelles.** Les valeurs cherchées sont souvent des données personnelles, et
  le journal est **copié chez tous les membres du tableau, visiteurs compris**, qui ne le
  voient pas ; un avis le dit à la première ouverture. **Supprimer une fiche n'efface pas
  ses recherches du journal.** Le journal est **exclu des exports `.trace` par défaut** : la
  fenêtre d'export propose *Inclure le journal des recherches* (décochée, avec un
  avertissement), car un `.trace` n'est pas chiffré. À 5 000 recherches ou 4 Mio, plus rien
  n'est inscrit.
- **Purge.** Seul l'administrateur peut purger tout le journal ; la ligne « Journal purgé
  par… » reste. Ctrl+Z n'efface jamais une recherche du journal et ne défait pas une
  purge. La copie de chaque membre est supprimée à sa prochaine connexion au
  tableau (tout de suite s'il est connecté). **Purger n'est pas effacer le disque** :
  l'historique local du tableau (l'IndexedDB du poste) est compacté, sans garantie
  d'effacement, et une valeur supprimée d'une fiche puis purgée du journal peut rester dans
  les fichiers de stockage du tableau, même après la compaction, jusqu'à leur réécriture ou
  la suppression du tableau. Les copies déjà faites
  ne sont pas touchées (membres qui ne se reconnectent plus, exports `.trace`, CSV et
  Markdown, postes restés en 1.9). Un tableau solo d'avant la 1.4, sans administrateur,
  fait de vous son administrateur à l'ouverture.
- **Notification de fin de lot.** Quand la fenêtre n'est pas au premier plan, un lot de
  recherches la fait clignoter et affiche une notification avec des nombres seulement
  (ni cible, ni titre de tableau, ni nom de module) ; un clic ramène la fenêtre. La
  fenêtre des résultats a **Exporter en CSV** et **Exporter en Markdown** (éditeurs) :
  toute la liste, jamais l'adresse des images.

### 🗂️ Résultats regroupés

- **Résultats regroupés** : quand **une** recherche d'un module ou d'un add-on créerait
  **plus de 6 fiches du même type** (Sherlock : 40 comptes), ces résultats ne sont pas posés
  un par un. Une seule **fiche de résultats**, reliée à l'entité cliquée, en porte la liste :
  « god — 42 comptes » (la valeur cherchée, puis le nombre). La fiche montre jusqu'à
  7 photos de profil trouvées, le nombre de comptes **confirmés** et **à vérifier**, combien
  sont déjà sur le tableau et les 5 catégories de sites les plus fréquentes.
  **Ouvrir les résultats** (bouton de la fiche, double-clic sur son corps, ou panneau
  Détails) affiche la liste dans une **grande fenêtre** :
  - en haut, l'outil, « god — 42 profils trouvés » et la ligne datée de la dernière
    recherche ; une bande **Synthèse** réunit les photos de profil et les noms affichés
    trouvés (un clic sur un nom le met dans la recherche). Une **recherche**, un filtre
    **État** (Tous / Confirmés / À vérifier), les **catégories** de sites, « Masquer les
    lignes déjà sur le tableau », **Trier par** et deux formats, **Cartes** ou **Liste**,
    mémorisés sur le poste. Chaque carte montre le site, sa catégorie, l'état, la photo
    (ou des initiales), le nom affiché, le @pseudo, la présentation et le lien, avec
    **Ouvrir le profil** et **Copier le lien**. Aucun pourcentage de confiance n'est
    affiché ;
  - cochez **Sur le tableau** sur une ou plusieurs cartes (**Tout sélectionner** ne coche
    que ce qui est affiché), puis **Sortir la sélection sur le tableau** : chaque ligne
    devient la fiche que la recherche aurait créée (voir « Fiche de compte » plus bas),
    reliée à l'entité de départ par un lien libellé du nom de l'outil. La ligne passe alors
    à **Déjà sur le tableau**, avec un bouton pour retrouver la fiche, et ne peut pas être
    sortie deux fois. Une sélection masquée par un filtre est annoncée avant la sortie. Au
    plus 60 fiches par action : la sélection sort **dans l'ordre affiché**, les lignes
    restantes **restent sélectionnées** pour un second clic, et une ligne sort toujours
    **en entier** (la fiche et ses détails).
  - **Relancer** le même outil sur la même entité **met à jour** cette fiche (lignes nouvelles
    ajoutées, aucune ligne retirée, lignes déjà sorties toujours marquées) ; ensuite tout
    nouveau résultat de ce type y va, même en petit nombre.
  - Peu de résultats, ou un résultat sûr isolé (`github_profile` : profil, nom, avatar,
    site), restent des fiches ordinaires. La décision se prend **par module** et par type ;
    le même profil trouvé par deux outils n'a pas de second lien.
  - La liste est limitée à **500 lignes** ; ce qui manque (limite de la liste, résultats non
    transmis par l'outil, recherche interrompue) est écrit en bas et signalé sur la fiche
    (le plafond de 60 entités par recherche ne concerne que les fiches ordinaires). Elle
    est synchronisée, annulable (**un Ctrl+Z** par recherche et par sortie) et conservée
    dans les exports `.trace` ; un **visiteur** la consulte et ouvre les liens, sans rien
    sortir.
  - Limites : les lignes **non sorties** n'apparaissent ni dans l'export CSV, ni dans la
    Chronologie (une fuite listée n'y figure qu'une fois sortie), ni dans les filtres par
    type. La fiche est une entité de type *Autre*. Un pair resté en **v1.9.x** la voit sans
    sa liste (il peut la déplacer ou la renommer, mais un doublon ou un export du tableau
    n'a pas la liste).
  - En collaboration : si deux personnes sortent **la même ligne** alors que l'une est hors
    ligne, une seule fiche est gardée à la reconnexion, peut-être la plus récente : ce qui
    avait été ajouté entre-temps sur l'autre (titre, champs, images) est perdu. Connectés,
    la ligne passe à **Déjà sur le tableau** chez tout le monde dès qu'elle est sortie.

### 🖼️ Résultats soignés : aperçu des profils, photos, formats d'image

- **Un état, pas un pourcentage de confiance** : **Confirmé** ou **À vérifier**, jamais un
  chiffre (enregistré, il ne sert qu'au tri) ; un outil sans deuxième vérification n'affiche
  pas d'état.
- **Aperçu des profils.** `username_sites` 1.1.0 relève, **dans la page de profil qu'il a
  déjà téléchargée**, le **nom affiché**, la **présentation** et l'**adresse de la photo**
  (balises `og:`, `twitter:`, `<title>` et `description`, 128 Kio au plus) : **aucune
  requête de plus**. Les valeurs génériques sont écartées (celles que le site affiche aussi
  pour un pseudo inventé, le seul nom du site, un nom égal au pseudo, les avatars par
  défaut). Environ un site sur trois vérifie un compte par une adresse d'API : pas
  d'aperçu. Maigret donne un nom, une présentation et une photo tirés de son propre
  rapport ; Sherlock n'en donne pas. Les aperçus ont leur propre budget (3 par compte, 900
  par recherche) et ne prennent jamais la place d'un compte dans la limite de 500
  résultats.
- **Fiche de compte.** Une fiche créée à partir d'un compte (directement ou depuis la liste)
  porte le nom affiché comme titre, ou « Reddit — @god » sans lui. Ses champs sont, dans cet
  ordre, *Plateforme*, *Pseudo*, *Lien*, *Bio* et *État*. Sur le tableau, la présentation
  forme un court paragraphe, le lien est raccourci et l'état est une pastille de couleur ;
  sans aperçu, seuls *Lien* et *État* restent dans la grille de la fiche (le titre dit
  déjà le site et le pseudo).
- **Synthèse de la recherche.** La ligne datée d'un module s'affiche en tête de la fenêtre
  de résultats ; sans fiche de résultats, elle est écrite sur la fiche de départ dans **un
  seul** champ par module (« Synthèse — {module} »), mis à jour à chaque recherche.
- **Photos de profil.** Après la recherche, COSINT télécharge les photos trouvées (recherche
  de pseudo et Maigret) et les range **dans le tableau** : elles sont partagées avec vos
  collaborateurs et conservées dans les exports `.trace`. Les octets déjà téléchargés
  **restent** dans le fichier du tableau (aucun nettoyage), chez vous comme chez vos
  collaborateurs, même après un retrait ou une annulation ; un export `.trace` ne contient
  que les photos encore utilisées. Chaque photo est téléchargée à l'adresse donnée par la
  page de profil (n'importe quel serveur, souvent hors du site). Une photo carrée devient
  la **photo de profil** de la fiche (128 px), une photo large (plus de 1,6 fois plus large
  que haute) sa **bannière** (600 × 200 au plus). **Paramètres › Réseau › Télécharger les
  photos de profil trouvées** (activé par défaut, commun à toutes les fenêtres) les coupe :
  aucune requête de photo, les fiches montrent des initiales. Jamais en mode « 100 %
  local », ni pour un visiteur ; décocher le réglage ou fermer le tableau arrête les
  téléchargements en cours. Le rappel « adresse IP » parle des photos tant qu'il est
  activé.
- **Trois formats d'image.** Clic droit sur une image d'une fiche (ou sur une vignette du
  panneau Détails) › **Afficher comme** : **Photo de profil** (ronde, à côté du titre),
  **Bannière** (bandeau en haut de la fiche) ou **Image dans la fiche** (comme avant). Une
  photo de profil et une bannière au plus par fiche ; « Couverture » désigne désormais la
  première image affichée dans la fiche. Le même menu ouvre, copie, enregistre ou retire
  l'image (un visiteur peut seulement l'ouvrir, la copier et l'enregistrer).
- **Annuler.** Les photos forment une étape à part : le premier Ctrl+Z retire les photos, le
  suivant la recherche. Un changement de format est aussi une étape.
- **Clavier dans les fenêtres.** Les dialogues ordinaires gardent Tab à l'intérieur, sont
  annoncés comme modaux et rendent le focus à la fermeture (pas la visionneuse d'images ni
  le rappel sur l'adresse IP, pour Tab).

### 🪟 Une seule application, plusieurs fenêtres

- **Fichier › Nouvelle fenêtre** (**Ctrl+Maj+N**) ouvre une autre fenêtre, pour garder
  **plusieurs tableaux ouverts côte à côte**. Relancer COSINT alors qu'il est déjà ouvert
  fait la même chose : c'est une fenêtre de plus de la même application, et non plus une
  seconde copie qui tournait sur le même profil.
- Toutes les fenêtres partagent **le même profil et les mêmes données** (tableaux,
  réglages, raccourcis, modules, add-ons, Market) : un changement fait dans l'une apparaît
  dans les autres.
- **Un tableau s'ouvre dans une seule fenêtre à la fois.** L'ouvrir dans une seconde
  l'indique et propose d'afficher la fenêtre où il se trouve. « Supprimer de ce poste » est
  refusé tant que le tableau est ouvert ailleurs.
- Une recherche appartient à la fenêtre qui l'a lancée (fermer cette fenêtre l'annule) ;
  la préparation de Python et l'installation d'un add-on, communes, vont à leur terme. Le
  mode « 100 % local » l'emporte toujours : tant qu'une fenêtre est dans ce mode, aucune
  recherche ne contacte Internet, dans aucune fenêtre.
- Fermer une fenêtre ne quitte pas COSINT tant qu'il en reste une ; fermer la dernière le
  quitte. Ce n'est **pas** un second participant : essayer la collaboration demande
  toujours deux postes ou deux comptes.

### 🪄 Ranger ▾ (Ctrl+Maj+L)

- **Ranger ▾** est un bouton de la barre d'outils. **Un clic (ou Ctrl+Maj+L) lance
  toujours le mode Intelligent** : chaque groupe d'éléments reliés devient un **arbre
  compact**, l'élément le plus central en haut ; ses attributs se placent en **colonnes de
  chaque côté** et en rangées dessous, selon ce qui garde les liens lisibles. Une simple
  chaîne est posée en serpentin. Un élément qui porte de 20 à 48 attributs environ, reliés
  à lui seul, est rangé en **rosace** autour de lui, quand elle tient. En modes Intelligent
  et Par liens, un groupe d'au moins 8 éléments reliés se dispose **autour de son
  élément central** quand cela lui va : branches tout autour, éléments en éventail, liens
  rarement cachés par une fiche. Il prend plus de place : zoomez pour lire les étiquettes. Les éléments **sans lien** (fichiers, notes, images…) sont rangés **à côté** des arbres : un bloc par groupe,
  une rangée par grande famille, dans l'ordre d'ajout au tableau.
- **Ordre des groupes** : personnes, pseudos, alias, identifiants, e-mails et téléphones
  d'abord, puis les autres types d'entité ; puis sources, notes, liens web et code ; puis
  les fichiers : PDF, images (HEIC et TIFF compris), bureautique, texte, code, audio,
  vidéo, autres. Une **fiche de résultats** se place juste après l'élément d'où part sa
  recherche, quand les deux sont dans le même bloc.
- La flèche **▾** propose **six autres façons** : **Par liens** (les arbres seuls ; les
  éléments sans lien ne bougent pas et sont contournés), **Par type et famille de
  fichier** (un bloc en grille par groupe, sans tenir compte des liens), **Par date de mise
  sur le tableau** (des colonnes de gauche à droite, des plus anciens aux plus récents ;
  une colonne par jour, semaine ou mois, ou *Auto* : le jour s'il y a 12 jours différents
  au plus, sinon la semaine si 12 semaines au plus, sinon le mois ; dates inconnues en
  dernier ; aucune étiquette sur le tableau, le message donne l'unité et le nombre de
  colonnes ; hors zone, une bande de colonnes de plus de 3 fois sa hauteur voit celle de
  ses sous-colonnes ajustée), **Par date de l'événement**, **En grille** (une seule
  grille, par famille puis par ordre d'ajout) et **Désencombrer**, plus l'option **Aperçu
  avant d'appliquer**. Les sept modes sont aussi dans le clic droit (**Ranger la
  sélection ▸**) et dans le menu Affichage (**Affichage › Ranger ▸**).
- **Par date de l'événement** : des colonnes du fait le plus ancien au plus récent (section
  *Datation de l'événement* du panneau Détails) ; les éléments sans date en dernier, par
  ordre d'ajout. Une fourchette ou une durée est rangée à sa première date. Même réglage
  « Une colonne par » que la date d'ajout ; en *Auto*, il peut aller jusqu'à l'année. Les
  modules ne datent que les entités *Événement* : après une recherche, la colonne « Sans
  date » est souvent la plus grosse.
- **Désencombrer** écarte seulement les éléments qui se chevauchent, sans rien réorganiser :
  un élément qui ne chevauche rien ne bouge jamais. Le plus gros élément reste, puis le
  plus ancien ; le plus récent se déplace au plus court, sur la grille, à 30 px au moins de
  tout. Jamais de question sur les éléments sans lien. Avec 2 éléments sélectionnés ou
  plus, seuls ceux-là bougent et le reste sert d'obstacle ; les éléments masqués par un
  filtre ne bougent pas mais bloquent ; les zones ne bougent ni ne grandissent.
- **Aperçu avant d'appliquer** (case du menu ▾ ; réglage propre au poste, décoché par
  défaut) : rien ne bouge ; chaque élément à déplacer apparaît en pointillés à sa future
  place, et une barre en bas du canevas propose *Appliquer* et *Annuler*. **Entrée**
  applique, **Échap** annule, **Ctrl+Z** ferme aussi l'aperçu (un second défait votre
  dernière modification). Appliquer écrit exactement ce qui était montré, en un seul
  Ctrl+Z. L'aperçu s'annule seul si le tableau change entre-temps, si vous changez un
  filtre, passez à la Chronologie, tracez un lien ou perdez le droit d'édition ; il
  n'apparaît jamais dans l'export PNG.
- **Portée** : avec au moins deux éléments sélectionnés (hors zones), seule la sélection
  est rangée, sans question ; juste après une recherche, sa fiche de départ l'est
  aussi si elle n'a aucun autre lien. Sinon, tout le tableau visible, et COSINT **demande avant de
  déplacer les éléments sans lien** (sauf en mode Par liens ; une fois accepté, pas de
  nouvelle question pour les mêmes éléments jusqu'à la fermeture du tableau) : *Annuler ·
  Éléments reliés seulement · Ranger tout* en mode Intelligent avec des éléments reliés,
  *Annuler · Ranger* sinon. Les zones ne changent jamais de place ; les éléments masqués
  par un filtre ne bougent pas.
- **Zones** : les éléments d'une zone sont rangés dedans, à partir de son coin en haut à
  gauche. En modes Intelligent et Par liens, une zone trop petite pour un groupe d'au moins
  10 éléments reliés peut **grandir vers la droite ou le bas** (au plus le double) quand on
  range tout le tableau, seulement si les liens deviennent nettement plus lisibles ; sinon
  les éléments sont mis en grille ajustée à la zone, ou restent en place et un message le
  dit. Une zone ne grandit jamais pour une sélection, ni quand elle est masquée par un
  filtre ou à cheval sur une autre. Un élément hors zone n'entre jamais dans une zone.
- **Un Ctrl+Z** annule tout : positions, tracés des liens **et taille des zones agrandies**
  (les autres postes reçoivent le tout en une seule mise à jour) ; les tracés dessinés à la
  main des liens déplacés repassent en routage automatique. Réservé aux éditeurs, sans
  effet pendant le tracé d'un lien et sur la frise. Ctrl+Z marche juste après un clic sur
  le bouton : les raccourcis avec Ctrl, Cmd ou Alt passent désormais à travers les boutons
  de la barre d'outils et de la barre du haut.

### 🛟 Robustesse, exports sûrs et installation

- **Une erreur d'affichage ne vide plus la fenêtre.** Seul ce qui a planté est remplacé
  par un message : toute la fenêtre (**Recharger la fenêtre**, **Copier le détail**), une
  fenêtre de dialogue, une visionneuse, ou un seul élément du tableau, affiché *Élément
  illisible*, qui garde ses liens. Une fenêtre dont l'affichage s'est arrêté se recharge
  seule (une fois par minute au plus). Les erreurs vont dans un journal local du dossier de
  données (`logs/`, entrées gardées 30 jours), envoyé nulle part ; les textes entre
  guillemets, les chemins, les adresses e-mail, web et IPv4 y sont masqués avant écriture,
  au mieux.
- **Exports CSV plus sûrs à ouvrir dans un tableur.** Une cellule qui commence par `=`,
  `+`, `-`, `@`, une tabulation ou un retour à la ligne reçoit une apostrophe devant, pour
  qu'Excel ou LibreOffice ne l'exécute pas comme une formule ; l'import COSINT la retire.
  Seul le début de la cellule est protégé (voir *Limites connues*).
- **Rapport des sources** : un titre, un champ ou une adresse venu d'un site, d'un fichier
  ou d'un pair ne peut plus charger d'image, créer de lien, exécuter une requête ni casser
  la mise en page quand on ouvre le fichier. **Changement visible** : les adresses du
  rapport ne sont plus cliquables (écrites comme du code, à copier-coller), de même qu'un
  titre qui contient une adresse web ou e-mail. Les caractères de direction cachés
  (U+202E et ses voisins) sont écrits sous une forme visible, `‹U+202E›`.
- **Licences livrées** : `LICENSE`, `THIRD_PARTY.md`, `LICENSE-IBM-Plex.txt` et
  `licenses-npm.txt` (les bibliothèques JavaScript, dont pdf.js sous Apache-2.0) dans le
  dossier `resources` de l'application ; les licences d'Electron et de Chromium restent à
  côté de l'exécutable.
- **Désinstallation (Windows)** : la question sur les données locales est posée en
  français, anglais ou polonais et dit tout ce qui sera effacé ; « Non » reste le choix par
  défaut. Corrigé : pour une installation « pour tous les utilisateurs », « Oui » visait
  `C:\ProgramData\COSINT` au lieu de votre dossier.
- **Debian / Ubuntu** : le paquet `.deb` recommande `python3` et `python3-venv` ; si
  `python3-venv` manque, le journal de préparation se termine par la commande à lancer.

### 🌐 Menu, aide, tutoriel et textes de confidentialité

- **Le menu de l'application est traduit** (français, anglais, polonais) et suit la langue
  choisie dans les Paramètres, dans toutes les fenêtres, sans redémarrer (langue du système
  au premier lancement) ; les noms de types de fichier des fenêtres d'ouverture et
  d'enregistrement aussi.
- **Menu Aide** : **Nouveautés 2.0** (première entrée), les guides des modules, du Market et
  des add-ons (en français), **Signaler un problème…** (la liste publique des tickets
  GitHub : pas pour une faille, voir [`SECURITY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/SECURITY.md))
  et « À propos ».
- **Tutoriel** : trois nouvelles étapes (Ranger, les modules, « Une recherche sort du
  poste »). « Où passent vos données » ne dit plus que vos données ne vont nulle part
  ailleurs que chez les participants : le serveur de signalisation voit votre adresse IP et
  des noms de salle dérivés de votre code de partage (pas vos tableaux ; voir *Limites
  connues*), et une recherche en ligne envoie la valeur recherchée à des sites tiers,
  depuis votre adresse IP.
- **Textes de confidentialité plus exacts** : l'accueil et la création du profil disent que
  vos tableaux restent sur ce poste *tant que vous ne les partagez pas* ; la barre d'état
  dit « Pair-à-pair · chiffré de bout en bout » ; le contenu ne passe par un serveur que si
  vous saisissez un serveur TURN dans les Paramètres, et y reste chiffré ; sur un tableau
  partagé, chaque participant garde une copie complète ; « À propos » ne dit plus que vos
  données restent sur votre poste.

### 🩹 Corrections

- Une zone redimensionnée sur un autre poste (ou rétablie par Ctrl+Y) s'affiche tout de
  suite à sa nouvelle taille, et l'export PNG ne la rogne plus.
- Thème clair : le texte gris secondaire atteint maintenant au moins 4,5:1 sur tous les
  fonds (4,64:1 sur le plus foncé, contre 4,44:1). Le thème sombre est inchangé.
- **Barre du haut du tableau** : à fort zoom (dès 110 %) ou en fenêtre réduite, le bouton
  *Accueil* était recouvert par le champ de recherche et un clic dessus ouvrait la
  recherche ; à 173 % avec beaucoup de membres, *Exporter* et *Paramètres* sortaient de
  l'écran. La barre se resserre maintenant par paliers : le champ de recherche cède
  d'abord (jusqu'à sa loupe), puis des libellés se réduisent (état de connexion,
  *Partage*). Aucun bouton n'est caché ; les noms et les infobulles restent.
- **Garde de réception** : le contrôle qui refuse, à l'arrivée, les modifications que le
  rôle d'un pair n'autorise pas (un visiteur qui écrit, un non-administrateur qui change
  les rôles ou les clés de partage) était **inactif depuis la 1.4** (l'origine d'une mise
  à jour reçue était mal lue). Il couvre maintenant tout le tableau, **entre postes 2.0
  seulement** (un poste 1.9.x n'est pas couvert, et une copie locale peut toujours être
  modifiée), et ne juge jamais une mise à jour à plusieurs auteurs (synchro initiale,
  historique) : un client modifié peut donc encore faire passer une écriture. Chaque poste
  révoque **au plus 3 fois le même auteur**, ce qui exclut les boucles de révocations ; le
  prix : un client modifié obstiné passe au 4e essai, et la 4e écriture d'un éditeur
  rétrogradé dont l'écran est en retard est acceptée. Un client modifié peut aussi faire
  passer un éditeur pour un visiteur chez les autres postes, et faire annuler une
  modification légitime, celle d'un administrateur comprise (3 fois au plus par auteur et
  par poste) ; la garde n'empêche pas cette usurpation.
- **« La sélection est déjà rangée : rien à déplacer »** : avec au moins 2 éléments
  sélectionnés, un mode de rangement qui ne déplace rien parle de la sélection, plus du
  tableau.
- **Un module bloqué n'ajoute plus « Aucun résultat »** : quand un site bloque un module
  (trop de requêtes, captcha, Cloudflare, robots.txt, 403…) et que rien n'est trouvé,
  seul « bloqué par le site (…) pour « cible » » s'affiche, car on ne sait pas s'il y
  avait des résultats. Cela vaut pour tous les modules et toutes les raisons (au-delà de
  3 messages de problème, « Aucun résultat » reste affiché).
- **Seuil « bloqué » de Holehe** : sans aucun compte trouvé et avec au moins 90 % des sites
  qui répondent « trop de requêtes », Holehe dit maintenant « bloqué par le site » ;
  en dessous, rien ne change. Mesuré le 2026-12-10 : 78 sites limités sur 117 (67 %) en
  fonctionnement normal, soit environ 23 points de marge. Un poste hors ligne affiche aussi
  « bloqué (trop de requêtes) ». Avec quelques comptes trouvés, « résultat partiel » dit
  maintenant combien de sites étaient limités (« 78 sites sur 117 limités »).
- **Libellés du journal** : *Résultat* compte les **lignes trouvées par les outils** (avant
  tri et fusion), pouvant différer des fiches ajoutées (ex. 13 lignes, 3 fiches) ; le type
  de la cible est celui de la fiche de départ (IP, Entreprise…).
- **Market, première ouverture** : pendant la lecture des modules Python (quelques
  secondes), il dit « Chargement des modules… » et affiche « … » au lieu d'un « Modules 0 »
  trompeur.
- `domain_footprint` 1.0.2 : « 1 autre non affiché », « 1 sous-domaine ».

### 🔒 Sécurité

- **Electron 43.8.7** (inclut le retrait de confiance des certificats eMudhra),
  **vite 6.4.6**, **undici** et **fast-uri** à jour.
- **Reste connu, dit franchement** : `npm audit` signale encore **6 alertes modérées** via
  `minimatch` dans `electron-builder` : de l'outillage de build uniquement, rien n'est
  livré dans l'application, et le correctif proposé rétrograderait electron-builder.
- Le moteur Python local est une nouvelle frontière de confiance : voir la section
  *Sécurité* du README et [`SECURITY.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/SECURITY.md). **Un module est du code qui
  s'exécute avec vos droits d'utilisateur** : n'installez que des modules que vous avez lus
  ou écrits.
- **Garde-fous du moteur de modules.** Le moteur écarte lui-même un résultat dont le champ
  n'est pas déclaré dans les `pii_classes` du module (il contrôle le nom du champ, pas la
  valeur), juge `robots.txt` sur une lecture normalisée du chemin, construit lui-même le
  client HTTP et ne charge le code des modules que depuis ses sources ; la taille de chaque
  module et le temps de son contrôle sont bornés. Ce n'est **pas un bac à sable** : les
  modules d'une recherche partagent un seul processus Python.
- **Téléchargement des photos de profil, sous protection.** Le processus principal ne
  télécharge que les adresses de photo trouvées dans le rapport **qu'il a lu lui-même**
  pour cette recherche et cette fenêtre (une seule fois, pendant 10 minutes), les 80
  premières (comptes confirmés d'abord) : un pair qui écrit une adresse dans une liste ne
  peut rien faire télécharger. `https` seulement, sans identifiants ; **adresses publiques
  seulement**, vérifiées sur chaque réponse DNS, à chaque redirection (3 au plus) et sur la
  connexion établie ; 5 secondes et 512 Kio par photo, 4 à la fois ; pas de SVG, le contenu
  doit être réellement PNG, JPEG, WebP, GIF ou AVIF (4 096 px et 16,7 mégapixels au plus) ;
  User-Agent honnête, ni cookie ni référent. Seuls des octets sortent du processus
  principal : la fenêtre, **isolée** (bac à sable), les décode, les recadre et les réencode
  (96 Kio au plus), et ne charge jamais elle-même l'adresse de la photo ; la politique de
  sécurité du contenu (CSP) ne change pas. **Jamais en mode « 100 % local ».**
- **Connexion directe.** Les photos, comme les recherches des modules, partent
  **directement** de votre poste : seul un VPN qui couvre tout l'ordinateur cache votre
  adresse IP ; une extension de navigateur ou un proxy système ne le fait pas. Les
  add-ons héritent des variables `HTTP(S)_PROXY`, et un outil Python comme Sherlock peut
  lire le proxy système de Windows.

### 🔧 Sous le capot

- Le format `.trace` reste en **v7** et le protocole est inchangé. **Mettez à jour tous
  les membres de chaque tableau partagé.** La version n'est contrôlée qu'à une demande
  d'accès, par le membre qui répond : un membre déjà admis et resté en 1.9.2 continue
  d'entrer.
- **Pas de retour arrière vers la 1.9.2.** Le retour n'est pas pris en charge : les
  réglages changent de version, et la 1.9.2 n'affiche pas les listes de résultats et
  réinitialise les formats d'image. Exportez vos tableaux importants en `.trace` avant la
  mise à jour.
- **Une seule application par dossier de données** : si un COSINT 2.0 tourne déjà sur le
  même dossier de données, `npm run dev` lui passe la main et s'arrête. Pour lancer le
  développement à côté, ou deux copies pour essayer la collaboration sur un seul poste,
  définissez `COSINT_USER_DATA=<dossier absolu>` (ignorée par l'application installée).

### 🧪 Tester la 2.0

1. `npm install`, puis `npm run dev`. Installez **Python 3.11 à 3.14** si besoin.
2. Ouvrez **Market › Environnement** et cliquez sur **Préparer l'environnement Python**
   (réseau nécessaire, donc pas en mode « 100 % local »). Attendez que l'état indique
   *prêt*.
3. **Un scénario par type de donnée** : créez l'entité, donnez-lui la valeur comme
   **titre**, clic droit → **Modules ▸**. Chaque résultat est relié à l'entité, et Ctrl+Z
   le retire en une fois. Valeurs vérifiées en direct le 2026-11-09 :
   - **Nom d'utilisateur** : `gargron` → mastodon_profile ; `torvalds` → github_profile
     (Linus Torvalds) ; `chris` → keybase_profile (Chris Coyne, avec des preuves sur
     X/Twitter, GitHub, Reddit, Hacker News) ; `ben` → devto_profile (Ben Halpern).
   - **Compte / profil** `jay.bsky.team` → bluesky_profile (Jay 🦋, DID
     `did:plc:oky5czdrnfjpqslsw2a5iclo`, créé le 2022-11-17).
   - **Adresse email** : une adresse qui a un profil Gravatar public (la vôtre, par
     exemple) → gravatar_profile (`test@example.com` ne donne rien) ; n'importe quelle
     adresse en `gmail.com` → dns_records (5 serveurs MX Google, SPF, DMARC ; seul gmail.com
     est interrogé).
   - **Nom de domaine** : `github.com` → dns_records, rdap_domain, wayback_snapshots (IP,
     MX Microsoft 365, 8 serveurs de noms ; MarkMonitor Inc., créé le 2007-10-09 ; première
     capture le 2008-05-14) ; `example.fr` → rdap_domain (bureau d'enregistrement FRENCH
     CONNEXION, rien sur le titulaire) ; `adobe.com` → hibp_breach_catalog (fuite Adobe,
     2013-10-04, 152 445 165 comptes) ; `gmail.com` → disposable_email
     (`disposable = false`).
   - **Événement** `Adobe` → hibp_breach_catalog (la même fuite Adobe, cherchée par son nom).
   - **Numéro de téléphone** : `+1 650-253-0000` → phone_parse (Etats-Unis, Mountain View,
     CA, America/Los_Angeles, sans réseau) ; `+33 1 23 45 67 89` → phone_parse (France,
     ligne fixe, Europe/Paris).
   - **Image** : `https://avatars.githubusercontent.com/u/1024025?v=4` →
     avatar_owner_lookup (compte GitHub `torvalds`).

   Le type `meta` n'a pas d'entité sur le tableau : testez-le en ligne de commande, par
   exemple
   `cd cosint && python -m cli.cosint lookup --target=https://github.com/ --kind meta --modules wayback_snapshots --format json --out wayback.json`.
4. **Outils externes** : dans le **Market**, segment *Add-ons*, installez **Sherlock**
   (acceptez la fenêtre de consentement), puis clic droit sur une entité *Nom
   d'utilisateur* intitulée `torvalds` → **Modules ▸ › Outils externes › Sherlock** : les
   URL de profil arrivent en entités *Compte / profil* reliées. Installez **ExifTool**,
   puis **Modules ▸ › Outils externes › ExifTool — analyser un fichier…** avec une photo
   d'appareil originale (JPEG avec EXIF) : marque, modèle et dates deviennent des champs de
   cette entité (une image déjà sur le tableau a été réencodée à l'import, ce qui retire
   ses métadonnées). En mode « 100 % local », vérifiez que l'installation et l'exécution
   sont refusées.
5. **Market** : installez `rdap_ip`, créez une entité *IP* intitulée d'une adresse IP
   publique, puis clic droit → **Modules ▸** : l'organisation titulaire et le pays arrivent
   sur le tableau, reliés à l'entité. Modifiez un fichier dans `cosint-modules/rdap_ip/` :
   la carte passe à *Modifié localement*, et **Réparer** la rétablit. Créez un module dans
   **Market › Créer un module**, copiez son dossier ailleurs, changez son `slug`, puis
   **Importer un module depuis un dossier…** : la fenêtre de consentement s'affiche et le
   module est listé comme *Personnel* ; supprimez-le. En mode « 100 % local », installer
   un module du Market fonctionne encore et le lancer est refusé.
6. Sélectionnez des fichiers et des notes sans lien et appuyez sur **Ctrl+Maj+L** ;
   essayez ensuite chaque mode du menu **▾**, avec et sans *Aperçu avant d'appliquer*.
7. Tests : `npm test`, puis `cd cosint && python -m pytest` (venv avec
   `pip install -e ".[dev]"`) ; chaque module a aussi ses tests hors ligne dans
   `cosint/modules/<slug>/tests`. Installeur : `npm run build:win` (ou `build:linux`).

#### Dépannage

- **L'état repasse à *à préparer* après une mise à jour** : l'environnement Python de
  COSINT retient le verrou qui l'a installé. Quand une mise à jour change les dépendances,
  recliquez sur **Préparer l'environnement Python** (*Market › Environnement*) ; aucun
  module ne peut être lancé avant.
- **`github_profile` dit *quota GitHub atteint*, ou `avatar_owner_lookup` *trop de
  requêtes*** : le quota anonyme de GitHub (60 requêtes/heure par IP, partagé par
  `github_profile`, `avatar_owner_lookup` et `email_footprint`) est épuisé. Attendez la
  remise à zéro.
- **Un add-on ne s'installe pas** : vérifiez la version de Python (3.11 à 3.14, choisie dans
  *Market › Environnement › Choisir Python…* ; theHarvester exige 3.14), Perl sous Linux
  pour ExifTool, et le mode réseau. Une *empreinte non conforme* signifie que le fichier
  téléchargé n'est pas celui épinglé : ne contournez pas ce contrôle. Les erreurs
  **Instaloader** 401/429 sont des limitations de débit d'Instagram sur l'accès anonyme :
  patientez. Tableau complet :
  [`docs/ADDONS.fr.md`](https://github.com/k0nrd/COSINT/blob/v2.0.0/docs/ADDONS.fr.md#10-dépannage).

#### Limites connues

- L'installeur et les mises à jour **ne sont pas signés** (Windows SmartScreen peut
  avertir).
- Les textes polonais n'ont pas été relus par une personne dont c'est la langue.
- Les recherches des modules et les téléchargements de photos **ne passent par aucun
  proxy** : derrière un proxy obligatoire, aucun module en ligne n'aboutit (les add-ons
  sont différents, voir *Sécurité*).
- **Market** : le catalogue est celui livré avec l'application ; il n'y a pas d'index en
  ligne, une mise à jour de module arrive donc avec une mise à jour de COSINT. Un module
  importé de type `meta` n'est pas proposé sur les entités Entreprise, Adresse ou
  Portefeuille (seuls les modules du catalogue déclarent des types d'entité). Toute
  recherche d'un module part du clic droit sur une entité : il n'y a pas de formulaire pour lancer
  un module sur une valeur saisie à la main. Les opérations sur les modules n'affichent pas de journal de
  progression. Un dossier personnel qui reprend l'identifiant d'un module livré ne peut
  pas être supprimé depuis le Market : retirez-le à la main.
- **Force du code de partage.** Le code de partage a 60 bits d'entropie et les noms de salle
  que voit le serveur de signalisation en sont dérivés par une dérivation rapide
  (HKDF-SHA-256, sel public). L'exploitant d'un serveur de signalisation peut donc, en
  théorie, retrouver un code par recherche exhaustive, à un coût élevé (des années sur un
  GPU) mais à la portée d'un attaquant bien financé. Avec le code, il voit les adresses IP
  des membres dès le salon d'attente et, sur un tableau en accès « Ouvert », peut être
  admis. Parades : accès « Sur approbation » ou « Privé (verrouillé) », serveur de
  signalisation auto-hébergé (`server/`), régénérer le code en cas de fuite, ne pas le
  traiter comme un secret durable.
- **Journal des recherches** : une recherche coupée par la fermeture du tableau ne laisse ni
  entrée ni notification. Un tableau d'avant la 1.4 resté partagé n'a pas d'administrateur :
  personne ne peut y purger le journal. Sous 900 px de large, le journal masque les colonnes
  Opérateur et Durée et peut couper l'heure de la colonne Date.
- **`username_sites`** compte les sites « sans réponse claire » (11 sur 151 lors de la vraie
  recherche) sans les nommer ; certains sont derrière Cloudflare ou un captcha et
  répondent 403 à un client honnête.
- **Outils de recherche** : « Installer le pack » n'a pas de bouton *Arrêter*. Le plafond de
  500 résultats vaut pour toute la recherche de pseudo complète : au pire, la fin de la
  liste multi-sites est coupée (comptée et annoncée). L'en-tête des fiches de résultats
  n'est pas traduit à l'affichage. Les notices des modules livrés existent en français et
  en anglais (le polonais affiche l'anglais). Dans le Market, l'aide sur le risque de
  Holehe parle encore de récupération de mot de passe, alors qu'il tourne avec `-NP`.
- **Aperçu des profils et photos** (une seule vraie recherche pour l'instant, le 2026-12-10 :
  7 comptes, 2 photos) : on ne sait pas combien des 151 sites donnent vraiment des balises
  d'aperçu ; une photo qui échoue n'est pas retentée ; si vous **annulez la recherche puis
  la rétablissez avant l'arrivée des photos**, les photos sont abandonnées, et si elles
  arrivent après que vous avez annulé une autre action, son rétablissement est perdu ; les
  filtres d'aperçu peuvent se tromper dans de rares cas (« Line Renaud » sur un site nommé
  « Line » perd son nom) ; la mémoire du décodage AVIF n'est bornée que par Chromium ;
  coller une fiche de résultats dans un autre tableau au-delà de la taille permise par le
  presse-papiers laisse ses photos de lignes derrière.
- **Listes de résultats et fiches** : la ligne datée d'un module est écrite **en français**
  dans toutes les langues, et les noms de champs créés par les modules (« Created at »…)
  restent en anglais. Un pair resté en v1.9.2 voit les fiches de résultats sans leur
  liste et remet les formats d'image à *Image dans la fiche* quand il modifie une galerie.
  Une fiche de compte dont le *Lien* a été changé ou supprimé n'est plus reconnue à la
  relance (une nouvelle fiche est créée).
- **Ranger ▾** : un élément qui porte des dizaines d'attributs reste difficile à lire ; en
  modes Par date, Par type et En grille, les liens traversent les colonnes et les blocs
  (utilisez Intelligent pour lire les liens) ; une zone étroite qui ne peut pas grandir
  donne une grille ; évitez de ranger une zone que d'autres modifient. Après une deuxième
  recherche sur la même fiche, cliquez dans le vide avant de ranger, sinon seuls les
  nouveaux résultats bougent. Un élément ajouté peut faire redessiner tout son groupe. **Désencombrer** ne
  déplace que la fiche du dessous d'une grille de résultats dont les rangées se
  recouvrent, vers le trou libre le plus proche (il ne pousse pas la grille), dans un
  rayon de 4 096 px.
- **CSV** : un Excel réglé en français découpe sur « ; » : dans un export séparé par des
  virgules ou des tabulations, ce qui suit un « ; » au milieu d'une valeur peut être lu
  comme une formule (exportez avec le séparateur « ; »).
