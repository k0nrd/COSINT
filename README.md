<p align="center">
  <img src="docs/assets/bannerpng.png" alt="COSINT — collaborative OSINT investigation board" width="100%">
</p>

<p align="center">
  <b>English</b> · <a href="./README.fr.md">Français</a> · <a href="./README.pl.md">Polski</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-2.0.0-06b6d4" alt="Version">
  <img src="https://img.shields.io/badge/license-MIT-3fbf6a" alt="License">
  <img src="https://img.shields.io/badge/platform-Windows%20·%20Linux-8b5cf6" alt="Platform">
  <img src="https://img.shields.io/badge/tests-4682%20passing-3fbf6a" alt="Tests">
  <img src="https://img.shields.io/badge/telemetry-none-ef4444" alt="No telemetry">
  <img src="https://img.shields.io/badge/Electron%20·%20React%20·%20Yjs-1f2937" alt="Built with">
</p>

<p align="center">
  <i>Map entities, connect them, attach sources, and build a case visually —<br>
  alone or in real time with colleagues, with no central server holding your boards.</i>
</p>

---

## ✨ What is COSINT?

**COSINT** is a desktop **investigation board for OSINT work**. Drop entities on a canvas
(people, accounts, phone numbers, domains, IPs, crypto wallets, vehicles, events, places…),
link them, grade and attach your sources, and watch the case take shape — **solo or
collaboratively in real time**.

The twist: **there is no backend.** Peers sync **directly**, end-to-end encrypted, and
board content goes through no server, unless a TURN relay is added in Settings (it stays
encrypted there).

> 🌍 **Trilingual:** the interface ships in **French, English and Polish**. Pick your
> language at download/install (installer selector) or anytime in **Settings → Appearance**;
> it defaults to your system language.

<table>
<tr>
<td width="50%" valign="top">

### 🔒 Private by architecture
No account, no cloud, no telemetry. Board content flows **peer-to-peer** over WebRTC,
**AES-GCM end-to-end encrypted**, with a key that never leaves your machines.

</td>
<td width="50%" valign="top">

### 🧭 Built for real casework
~90 entity types, graded sources (Admiralty scale), status badges, rich links,
two timelines, CSV/PNG/`.trace` export, custom entity types per board.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🌐 Works your way
Online in real time, **fully offline**, or in a **100 % local** mode that contacts
*only* the internal servers you configure (plus the update check, which you can untick) —
with live proof of what it will reach.

</td>
<td width="50%" valign="top">

### 🧩 No lock-in
Everything is a portable `.trace` (JSON) file on your disk. Copy nodes, images and
whole subgraphs to the clipboard and paste them anywhere.

</td>
</tr>
</table>

---

## 🚀 What's new in 2.0

### 🧩 OSINT modules

- **Run lookups from the board.** Right-click an entity → **Modules ▸** shows only the modules
  that accept its type (username, email, domain, phone, profile…). The results appear as
  **linked entities** around it: profile, handle, display name, other URLs. They are synced to
  every peer, and **one Ctrl+Z** removes them all.
- **A menu that follows the packs.** In **Modules ▸**, the entries come in this order:
  **Full username search** (on a username or alias only), **All compatible modules**, one
  sub-menu per pack (with a **Run the group** button; a pack with a single module for that
  entity shows the module directly), **Other modules** (the ones you created or imported)
  and, last, **External tools** (the add-ons). **Run the group** never runs an external
  tool, nor a module you must start yourself (the multi-site search, the search by name).
- **The Market** (toolbar button) lists the installed modules (contacted domains, trust tier,
  why a module was refused). **Create your own module there**, in the *Create a module* tab,
  from a URL template such as `https://site.tld/@{target}`, without leaving the app.
- **15 ready-made modules** (listed here by identifier; the app shows them under names in
  your language), all on public, documented sources with **no API key**, never
  returning passwords or credentials, and never using a sign-up, login or password-reset
  form:
  - **Username**: `mastodon_profile`, `github_profile` (also the social accounts linked on
    the profile, as the user declared them), `keybase_profile` (proven accounts),
    `devto_profile`, `bluesky_profile` (also for Account / profile), `username_sites`
    (looks the username up on 151 public sites; you start it yourself);
  - **Email**: `gravatar_profile` (only a SHA-256 hash is sent), `disposable_email`
    (offline list), `dns_records` (MX, SPF, DMARC), `email_footprint` (what the owner of
    the address published themselves);
  - **Domain**: `dns_records` (A, AAAA, MX, NS, TXT, DMARC, then CAA, SOA, DNSSEC, HTTPS,
    MTA-STS, TLS-RPT, BIMI and the reverse name of up to two addresses),
    `rdap_domain` (registrar, dates), `wayback_snapshots`
    (archive history), `hibp_breach_catalog` (known breaches of an organisation, no
    per-email search), `disposable_email`;
  - **Phone**: `phone_parse` (offline: country, line type, time zone and, for France, the
    original holder of the number range and the regulator's usage category);
  - **Image**: `avatar_owner_lookup` (finds the account behind a GitHub or mastodon.social
    avatar URL; not a reverse image search).
- **What the "universal" searches find, and what they do not:**
  - **Username** (`username_sites`): the sites, out of 151, where an account with that name
    exists. Above 6 accounts they are gathered in one results card; otherwise each account
    gets its own card. A hit is a lead, not proof: "someone uses this
    name here", not "it is the same person". Fewer sites than Sherlock or Maigret, on
    purpose: COSINT identifies itself honestly, obeys `robots.txt` and never poses as a
    browser (Instagram, Facebook, Reddit, X… are not covered). Adult, dating, health and
    political sites are never queried. You start it yourself, one search at a time; allow
    10 to 20 seconds (measured twice). **Modules ▸ › Full username search** runs it
    together with the GitHub, Keybase, DEV, Bluesky and Mastodon profiles in a single
    launch: up to 156 sites or services, 110 seconds at most. In a real test it took about
    23 seconds; over two runs, 140 to 141 of the 151 sites gave a clear answer, and the
    others (Cloudflare or captcha walls, network errors) did not.
  - **Email** (`email_footprint`): a Libravatar avatar, a GitHub account that
    displays the address, the kind of address. It does **not**
    say on which sites an account exists, nor whether the mailbox exists: the only way to
    know is through sign-up or password-reset forms, which can alert the person. That stays
    in the Holehe add-on.
  - **Phone** (`phone_parse`, nothing is sent): country, line type, the operator the range
    was first allocated to, the usage category of the range in France. It does **not** say
    whose number it is, the current operator, or whether it has a WhatsApp, Telegram or
    Signal account: nothing lawful and free gives that.
  - **A person's name** (`person_name_search`, to install from the Market): **candidates**
    from eight public sources, in a separate list. A name identifies no one: every line is
    a namesake until you have checked it, and nothing is written on the person's card: the
    dated line that sums up the search heads the results window (only a search with no
    candidate writes it on the card).
- **Your IP address and your anonymity.** Every online search started from COSINT leaves from
  your own connection: each site or service contacted sees your IP address and can log it,
  together with the value searched. COSINT does not anonymise anything (no proxy, no Tor, no
  built-in VPN). For a sensitive or at-risk investigation, turn on a VPN or use another network
  **before** you start; a VPN hides your IP address, not the searched value. It must be a VPN
  that covers the whole computer: a browser extension does not protect COSINT. A reminder is
  shown before a search that uses a module not marked "offline", a personal module (created or
  imported) or an add-on that contacts sites (Holehe asks for its own confirmation instead).
  COSINT's own modules marked "offline" send nothing. "100% local" mode blocks every search.
  The reminder appears before the first online search, then at most once every 12 hours;
  "Don't show this warning again" silences it, **Settings › Network** brings it back.
  Module requests and photo downloads identify themselves as COSINT (User-Agent): a VPN hides
  your IP address, not the name of the tool.
- **A search log.** Every search run from the board is written to a working log of the board
  (**Search log** button in the top bar, for editors and the administrator only). It is for
  guidance only and is not evidence. It is copied to **every** member of the board, visitors
  included, who cannot see it; it stays out of the `.trace` export unless you tick the box,
  and only the administrator can purge it. The values searched are often personal data.
  Purging does not reliably erase the disk: a value deleted from a board can stay in the
  board's local history until it is compacted or the board is removed (see
  [`SECURITY.md`](SECURITY.md)).
- **Powered by a local Python engine** (`cosint` 0.4.1, bundled). It needs **Python 3.11 to
  3.14** on the computer (3.15 is not supported yet); click **Set up the Python environment**
  once (*Market › Environment*), and again if the environment shows *needs setup* after an
  update.
  Lookups only start when you ask and are refused in "100 % local" mode. The board never
  loads a remote image; the profile
  photos found by a username search are downloaded once, from your IP address, then stored
  in the board (**Settings › Network › Download the profile photos found** turns this off;
  never in "100 % local" mode, see [`SECURITY.md`](SECURITY.md)).
- ⚠️ **A module is code that runs with your user rights.** Only install modules you have read
  or written. Full guide (French): [`docs/MODULES.fr.md`](docs/MODULES.fr.md).

### 🧰 Add-ons (external OSINT tools, on demand)

- **Eight well-known open-source tools** (the add-ons) can run from the same right-click menu
  (**Modules ▸ › External tools**) and put their results on the board as linked entities:
  **Maigret**, **Sherlock** (username), **Holehe** (email, ⚠️ intrusive), **subfinder**,
  **dnstwist**, **theHarvester** (domain), **ExifTool** (image metadata, offline) and
  **Instaloader** (public Instagram profile, never logged in).
- **Not bundled, installed only when you ask** (*Market › the add-on's details › Install…*): each tool
  gets its own isolated virtual environment pinned by a hash lock, or an official binary
  whose SHA-256 is checked before extraction. COSINT redistributes none of them (several are
  GPL); see [`THIRD_PARTY.md`](THIRD_PARTY.md).
- **Consent per add-on** in an app dialog (licence, risk, what it contacts, legal notice).
  Add-ons run **one at a time, only on an explicit click**, never in "All compatible modules",
  in "Run the group" or selection runs, and are refused in "100 % local" mode. theHarvester needs **Python
  3.14** (built locally from its pinned GitHub source archive); ExifTool needs **Perl** on Linux.
- ⚠️ **An add-on is third-party code running with your user rights, with no sandbox.** There
  is no way to add a custom command: new add-ons come through a reviewed pull request. Guide
  (French): [`docs/ADDONS.fr.md`](docs/ADDONS.fr.md).

### 🛒 Market (add-ons and modules in one place)

- **One window for everything, and the only place**: the **Market** button on a board's
  toolbar or on the home screen (no board needed), or the **Tools › Market…** menu. Three
  tabs: **Catalog** (modules and add-ons), **Create a module**
  and **Environment** (Python). Search by name,
  description, identifier or contacted domain; filter by data type and state. Lookups
  themselves always start from a right-click on an entity.
- **Modules in packs.** The catalog is sorted in 8 **packs**: Usernames and accounts, Email
  addresses, Phone numbers, Domains and websites, IP addresses, Companies and
  organizations, People (sensitive search), Places, images and cryptocurrencies. The same
  list serves the right-click menu and the assistant below. **Install the pack** installs
  the pack's Market modules one by one, never a module marked **Add it yourself** and never
  an external tool. With the default choices (the first four packs: usernames, email,
  phone, domains), no Market module is installed and no external tool is ticked.
- **An assistant, "Choose my search tools".** It opens once, right after you create your
  profile ("Later" closes it), in 5 screens: welcome, packs, Python engine, external tools,
  summary (3 in "100 % local" mode: no Python or external tools there). Nothing is searched
  while it runs; with the default choices nothing is copied from the Market and no setting
  changes; external tools are never ticked, and each keeps its own consent dialog. Reopen
  it from the **Search tools** button on the home screen, from the Market's **By pack…**
  button or from **Settings › About**. When you update from 1.9, nothing opens by itself: a
  **New in 2.0** card on the home screen offers the assistant and the news window, which
  is also in **Help › What's new in 2.0**.
- **13 optional modules**, shipped with the app but loaded only once you install them:
  `npm_maintainer` (username), `openpgp_key_lookup` (email),
  `domain_footprint` (domain: subdomains from certificates,
  Microsoft 365, archived files), `rdap_ip`, `ipwhois_geo`, `ip_network_report` (**IP** and
  domain name), `fr_company_registry`, `gleif_lei`, `company_registries` (**company**,
  institution, unique identifier; the last one covers Norway, Finland, Czechia and Poland,
  and a number there needs its country prefix), `fr_address_geocode`
  (**address**, city), `btc_address` (**wallet**), `phone_complaints_us` (phone: FCC
  consumer complaints for `+1` numbers) and `person_name_search` (**person**: candidates
  by name). All use public,
  documented sources with no API key. Installing one is a verified local copy (SHA-256
  per file): no download, no Python needed, and it works in "100 % local" mode. Running
  one still needs Python and network access. Seven of them (`npm_maintainer`,
  `openpgp_key_lookup`, `phone_complaints_us`, `domain_footprint`, `ip_network_report`,
  `company_registries` and `person_name_search`) are marked **Add it yourself**: their terms
  of use have not been re-read, or the search is sensitive, so no pack installs them for
  you: you add each one yourself (its own button in the Market, or its own box in the
  assistant).
- **States you will see**: *Included* (the 15 bundled modules, with their on/off switch),
  *Available*, *Installed*, *Update available*, *Modified locally* (**Repair** restores
  the catalog files) and *Personal* (modules you created or imported, which you can
  delete).
- **Import a module from a folder**: the folder is copied with strict caps, symbolic links
  and junctions are refused, the copy must pass the module check, and a consent dialog in
  your language shows the module's identity and the domains it contacts.
- ⚠️ **An imported module is third-party Python code that runs with your user rights.**
  The check it passes is a hygiene control, not a sandbox: import only code you have
  read. Guide (French): [`docs/MARKET.fr.md`](docs/MARKET.fr.md).

### 🪄 Arrange ▾

- One click on **Arrange** (or **Ctrl+Shift+L**) tidies the board in **Smart** mode:
  linked items become compact trees, or spread around their central item when there are at
  least 8 of them and it suits the group, and the rest (files, notes, images…) sit alongside,
  by family and in the order they were added to the board. The **▾** arrow offers seven
  modes in all: Smart, by links, by type and file family, by date added to the board,
  **by event date**, in a grid and **Declutter**. The two date modes use columns (one per
  day, week or month; in Auto, by event date can also use years). **By event date** orders
  the columns from the earliest fact to the latest, from each event's dating; items without
  a date go in a last column.
  **Declutter** only moves apart the items that overlap and rearranges nothing else. With
  two or more items selected, only the selection is arranged; on the whole board, COSINT
  asks before moving unlinked items (never for Declutter), and **one Ctrl+Z** undoes
  everything.
- **Preview before applying** (a checkbox in the **▾** menu, set per computer, off by
  default): nothing moves; each item to move appears as a dashed outline at its future
  place, and a bar at the bottom of the board offers **Apply** (Enter) or **Cancel** (Esc,
  or Ctrl+Z).

Also: Electron 43.8.7, vite 6.4.6 and CodeQL fixes. The application menu is now translated
and its Help menu opens **What's new in 2.0** and links to the guides (in French); the
board's top bar narrows step by step at high zoom or in a small window, so **Home**,
**Export** and **Settings** stay reachable; privacy texts in the app are more
accurate. The `.trace` format stays at version 7 (the search log is an optional section) and
the peer-to-peer protocol is unchanged. Full notes:
[`docs/RELEASE_NOTES_v2.0.0.md`](docs/RELEASE_NOTES_v2.0.0.md).

## What was new in 1.9.2

- **🕒 Timeline redesigned** — cards alternate above and below the axis, a table of the
  events sits under the timeline, and tabs, date range and exports share a single header.
- **📚 Sources and CSV import** — sources show title, address, date, reliability and
  number of attached elements; the CSV import follows numbered steps on two panes.
- **🧩 Finer board** — more compact cards, softer status colours, thinner links, and a
  first element that no longer opens at 400 % zoom.
- **🐛 Fixes** — status badges in the timeline filter, timeline framing after a view
  change, timeline actions hidden behind the details panel.
- Boards, the `.trace` format and the peer-to-peer protocol are unchanged.

Full notes: [`docs/RELEASE_NOTES_v1.9.2.md`](docs/RELEASE_NOTES_v1.9.2.md) — the interface
redesign itself is described in [`docs/RELEASE_NOTES_v1.9.1.md`](docs/RELEASE_NOTES_v1.9.1.md).

## What was new in 1.9.0

- **🖼️ Image copy that really works on Windows** — Ctrl+C on an image puts the **actual
  picture** on the clipboard for any other app. It used to fail because the stored WebP
  could not be read by the system and the clipboard was cleared, then locked by clipboard
  listeners (Windows clipboard history): COSINT now writes it once and verifies. Plus
  **right-click › Copy image / Save image as**, **drag an image out** to the desktop or
  another app, and pasting back into COSINT keeps title, tags and size.
- **🧷 Images inside entities** — a **gallery of up to 12 images** per entity, the first as
  the **cover** on the node (with a **+N** badge). Add them from the Details panel, the
  right-click menu, the node toolbar or by **dropping image files onto the entity**; browse
  them in a lightbox, set the cover, reorder, copy, save.
- **📄 Document preview** — a PDF shows its **first page and page count** and opens in a
  **viewer** (pages, zoom); **Word / Excel / PowerPoint** (docx, xlsx, pptx — legacy doc,
  xls, ppt best-effort), **LibreOffice / OpenOffice** (odt, ods, odp, odg) and **RTF** show
  their content, **Apple iWork** files their thumbnail; **audio** (mp3, wav, ogg, flac,
  m4a…) gets a player with its tags, **video** (mp4, webm…) plays in the viewer; **code and
  scripts** (.bat, .ps1, .sh, .py…) are highlighted and **never executed**; text files show
  an excerpt; other files a clean card. Rendered locally, nothing extra synced.
- **🔗 Complete link presets** — a preset captures **every link setting** (relation incl.
  free *"Other"*, label, colour, thickness, dashes, arrows, path, status, anchor sides).
  Manage them in Settings with a live preview, apply or save them from the link toolbar,
  apply to several links at once, and pick one right after connecting two entities.
- **📎 Also** — import **any file** (Save button, 25 MB per file), a **toolbar you place
  yourself** (left/right/top/bottom), **per-entity icons**, **multi-line entity fields**.

Full notes: [`docs/RELEASE_NOTES_v1.9.0.md`](docs/RELEASE_NOTES_v1.9.0.md).

<details>
<summary>1.8.9 — automatic DHCP-server discovery, a tutorial that explains the model</summary>

- **📡 Your DHCP server, found automatically** — a self-hosted signaling server whose address
  changed overnight used to mean rebuilding and re-importing a profile on every workstation,
  every morning. Now each station checks the saved address at startup and, if it no longer
  answers, **finds the server again on the local network by itself**. It matches a
  **fingerprint derived from your access token**, so it can only ever land on *your* server —
  and **your token is never sent before that server is identified**. Only the configured port
  is probed, only on your private subnets. Requires a server on 1.8.9.
- **🎓 The tutorial now explains how it works** — four extra steps beyond the mechanics:
  qualifying what you know (to check / confirmed / ruled out), who can do what (roles and
  participant limits), where your data actually goes (peer-to-peer, end-to-end encrypted,
  what a server can and cannot see), and working offline with `.trace` as your backup.

Full notes: [`docs/RELEASE_NOTES_v1.8.9.md`](docs/RELEASE_NOTES_v1.8.9.md).

</details>

<details>
<summary>1.8.8 — guided tutorial, tabbed settings, new icon</summary>

- **🎓 A guided tutorial, right on the home screen** — a discreet *Tutorial* button walks
  newcomers through the essentials, **highlighting the real interface** while you use it.
- **🗂️ Settings, finally sorted** — one endless scrolling page became **five tabs**
  (Profile, Appearance, Shortcuts, Network, About).
- **🖼️ New app icon** — a fresh logo across the installer, taskbar, window and home screen.
- **🔄 Updates stay on in 100 % local mode**, with one checkbox to turn them off for
  genuinely air-gapped networks.
- **📘 A real deployment guide, in all three languages** — [`docs/DEPLOY_LOCAL.md`](docs/DEPLOY_LOCAL.md).
- **✍️ Made by k0nrd** — the home screen now says who wrote it, one click from the source.

Full notes: [`docs/RELEASE_NOTES_v1.8.8.md`](docs/RELEASE_NOTES_v1.8.8.md).

</details>

---

## ⚡ Features

**Investigation canvas**
- ~90 entity types in a taxonomy (person, company, username, email, phone, domain, IP,
  crypto wallet, vehicle, **event**, location…) with per-type field templates.
- **Dedicated modules (1.8.1)** — searchable catalogs for banks, cryptos, brands,
  operators, countries, card networks, hash algorithms; always a free *"Other"* value.
- **Custom entity types per board** — define your own (name, icon, color, field template);
  synced to every peer and saved in the `.trace` export.
- **Event dating** — an exact date/time, an *earliest → latest* uncertainty window, or a
  precise *from → to* duration.
- Notes (markdown), timestamped notes, images, syntax-highlighted code blocks, link
  cards, group zones.
- **Images inside entities (1.9)** — a gallery per entity with a cover on the node, a
  lightbox, copy / save / drag the picture to any other app.
- **Files with preview (1.9)** — import any file; PDFs show their first page and open in a
  paged, zoomable viewer; office documents (Word, Excel, PowerPoint, LibreOffice, RTF), audio
  with a player, video, highlighted code (never executed) and text excerpts — rendered
  locally, with bounded parsers.
- Sources graded on the **Admiralty scale** (reliability A–F / credibility 1–6), attachable
  to any element, with a Markdown source report.
- Status badges, tags, free colors, accent-insensitive full-text search, filters, legend,
  minimap, and **two explorable timelines** — when items were *added*, and when events
  *happened*.
- CSV import (smart column detection), CSV export (per-column), whole-board PNG,
  portable `.trace` JSON.

**Links you fully control**
- Relation types, free labels, direction arrows, color/width/dash, curve/straight/step.
- **Draw-your-own-path** mode: pick the exact exit side on A, click the waypoints, pick
  the entry side on B — live preview, one undo step, automatic routing as the default.
- **Link presets (1.9)** — save any combination of link settings under a name, apply it to
  one or many links, or pick it right after connecting two entities.

**Real-time collaboration (P2P)**
- Share with a **12-character code** (60 bits of entropy). New participants wait in a
  **lobby** and are admitted by an online member (open / approval / private).
- Roles (admin / editor / visitor), participant limit (2–10), code revocation & rotation.
- Presence: cursors, selections, avatars, availability.

---

## 🛡️ Privacy & security model

| What | Where it goes | Third party sees content? |
|---|---|---|
| Board content (entities, links, images, files…) | **Directly peer ↔ peer** (WebRTC, AES-GCM E2E) | Never (through a TURN relay added in Settings, it stays encrypted) |
| Peer-discovery handshake (encrypted) | Signaling server (public by default, self-hostable) | No content (room ID derived from the share code, see the limit below; encrypted blobs), but it sees your IP address and which addresses share a room |
| Public-IP discovery | STUN (Google/Cloudflare/Twilio by default, replaceable) | No board data; it sees your IP address |
| Data relay (TURN) | **None by default**; only a TURN server entered in Settings | Encrypted traffic only |
| Update check | GitHub Releases (optional, one checkbox — the only public service reachable in local mode) | — |
| OSINT module lookup (2.0, only when you start one) | **From your computer to the sites the module declares** — refused in 100 % local mode | The investigated site sees your IP and the searched value |
| Add-on install / run (2.0, only when you start one) | Install: PyPI or the tool's official release page. Run: **wherever the third-party tool goes** (listed on its card) — refused in 100 % local mode | The contacted sites see your IP and the searched value |

Participants connect directly, so each sees the others' IP address, and anyone holding the
share code can see members' addresses from the waiting room. The update check is on by
default.

- Share code → room ID and encryption key are derived **locally** (HKDF-SHA-256, separate
  contexts); the code itself is never transmitted.
- **Limit of the share code.** It has 60 bits of entropy, and the room names a signaling
  server sees are derived from it with a fast function (HKDF-SHA-256, public salt). Whoever
  runs a signaling server could therefore, in theory, recover a code by exhaustive search:
  very costly, but within reach of a well-funded attacker. With the code they see members'
  IP addresses from the waiting room and, on a board in *Open* access, can be admitted by a
  member who is online. Prefer *On approval* or *Private (locked)* access, self-host the
  signaling server, regenerate the code if it may have leaked, and do not treat a share code
  as a long-term secret. Details: [`SECURITY.md`](SECURITY.md).
- Boards are encrypted with a **random session secret** *not derivable from the code*,
  sealed to each approved member (ECDH P-256 → AES-GCM).
- Full details (French): [GUIDE.fr.md](./GUIDE.fr.md) · [DECISIONS.md](./DECISIONS.md).

### 100 % local mode (closed networks)

**Settings → Network** contacts **only** the internal addresses you enter — your signaling
server, optional internal STUN/TURN. Empty or invalid → shared boards stay **offline**, with
*no silent fallback* to public servers. A live *"What the app will contact"* recap, computed
by the same function that opens the real connections, proves it.

Since **1.8.8**, update checking stays **on** in local mode so stations don't quietly rot on
an old version — GitHub Releases is then the *only* public service contacted, no board data
passes through it, and **unticking one checkbox** restores a fully sealed configuration.

---

## 📥 Download & install

Grab the latest build from **[Releases](../../releases)**:

| File | Use case |
|---|---|
| `COSINT-Setup-x.y.z.exe` | Windows installer (Start menu, uninstaller, auto-update) |
| `COSINT-Portable-x.y.z.exe` | Windows portable — no install |
| `COSINT-x.y.z-x86_64.AppImage` | Linux portable |
| `COSINT-x.y.z-amd64.deb` | Debian/Ubuntu package |

### Launching what you downloaded

**Windows**
- **Installer** — run `COSINT-Setup-x.y.z.exe`, **pick your language** (French / English /
  Polish), choose a folder, then start COSINT from the Start menu (or its desktop shortcut).
  Later updates install themselves.
- **Portable** — just double-click `COSINT-Portable-x.y.z.exe`; nothing gets installed.
- Not code-signed yet, so SmartScreen may warn *"Windows protected your PC"* →
  **More info** → **Run anyway** (first launch only).

**Linux**
- **AppImage** (portable, no install) — make it executable, then run it:
  ```bash
  chmod +x COSINT-x.y.z-x86_64.AppImage
  ./COSINT-x.y.z-x86_64.AppImage
  ```
  On a `libfuse.so.2` error, install FUSE (`sudo apt install libfuse2`) or run it with
  `--appimage-extract-and-run`.
- **Debian/Ubuntu** — install with apt (it pulls any dependency), then launch from your
  applications menu or the `cosint` command:
  ```bash
  sudo apt install ./COSINT-x.y.z-amd64.deb
  cosint
  ```
  Remove it later with `sudo apt remove cosint`. apt also installs the recommended
  `python3` and `python3-venv`, used only by the OSINT modules and add-ons.

**Several windows** — starting COSINT again while it is already running opens **another
window** of the same application (same profile, same boards), so you can keep several
boards side by side. **File › New window** (Ctrl+Shift+N) does the same. A board
is open in one window at a time; COSINT quits when the last window is closed.

Your data (boards, profile) lives in `%APPDATA%/COSINT` on Windows and `~/.config/COSINT`
on Linux — it survives updates and reinstalls. On Windows, uninstalling asks whether to
delete it too (default: keep).

## 🖧 Self-hosting the signaling server

The only server you may ever need is a ~200-line WebSocket relay
([`server/`](./server/README.md)) that introduces peers — it can't read your boards. Node 18+:

```bash
cd server
npm install
PORT=4444 npm start        # → ws://your-host:4444
```

**Deploying to a closed network?** Follow the full step-by-step guide:
[`docs/DEPLOY_LOCAL.md`](docs/DEPLOY_LOCAL.md) — systemd service, access token, firewall
rules **including IPv6**, organization branding, end-to-end verification, one-click
workstation provisioning (`.cosint-org`), troubleshooting and day-to-day operation. Tested
on Ubuntu 24.04. Also available in
[French](docs/DEPLOY_LOCAL.fr.md) and [Polish](docs/DEPLOY_LOCAL.pl.md).

## 🛠️ Build from source

Requirements: Node.js ≥ 22.12, npm.

```bash
npm install
npm run dev          # development (hot reload)
npm run typecheck    # TypeScript checks
npm test             # unit + P2P integration tests (vitest)
npm run build:win    # Windows installer + portable → release/
npm run build:linux  # AppImage + .deb → release/
```

With npm 12, the install scripts of `electron`, `esbuild` and `electron-winstaller` are
approved in `package.json` (`allowScripts`). If `npm run dev` stops on
**`Error: Electron uninstall`**, the Electron binary was never downloaded: run
`node node_modules/electron/install.js`, or `npm install` again.

OSINT modules (optional) need **Python 3.11 to 3.14**. Engine tests:
`cd cosint && python -m venv .venv && .venv/bin/pip install -e ".[dev]" && .venv/bin/python -m pytest`
(on Windows: `.venv\Scripts\...`).

## 🧱 Tech stack

[Electron](https://www.electronjs.org/) · [React](https://react.dev/) ·
[React Flow](https://reactflow.dev/) · [Yjs](https://yjs.dev/) (CRDT) ·
[y-webrtc](https://github.com/yjs/y-webrtc) · y-indexeddb · Zustand · Vite · Vitest ·
Python 3.11–3.14 for the OSINT module engine ([`cosint/`](./cosint/README.md): httpx, pydantic, phonenumbers, pytest)

## 🤝 Contributing

Issues and PRs are welcome — the UI ships in **French, English and Polish**
(`src/renderer/src/i18n/`); **proofreading of the English/Polish strings** and **new language
dictionaries**, documentation translations, and field reports from real investigations are all
appreciated. Architectural decisions are logged in [DECISIONS.md](./DECISIONS.md).

## 📄 License

[MIT](./LICENSE), except the third-party data listed in [`THIRD_PARTY.md`](THIRD_PARTY.md):
the site list of the `username_sites` module is licensed under Creative Commons
Attribution-ShareAlike 4.0 (CC BY-SA 4.0), the French numbering plan of the
`phone_parse` module under the Licence Ouverte / Open Licence (ARCEP), and the short
extract of the Public Suffix List inside the `rdap_domain` module under the Mozilla Public
License 2.0.
