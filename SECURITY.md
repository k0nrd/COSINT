# Security Policy

## Supported versions

Only the **latest release** of COSINT receives security fixes. Please update to the most recent version (the app updates itself automatically) before reporting an issue.

| Version        | Supported |
| -------------- | --------- |
| Latest release | Yes       |
| Older releases | No        |

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Use GitHub's private vulnerability reporting instead: open the **Security** tab of this repository and click **Report a vulnerability**. The report stays private between you and the maintainer until a fix is published.

The app's **Help › Report a problem…** entry opens the public issue list: do not use it for security problems.

Please include:

- the COSINT version and operating system (Windows / Linux);
- the component involved (desktop app, signaling server, sync, import/export, update, OSINT module engine `cosint/` and its bundled modules, add-on installer/runner, etc.);
- clear steps to reproduce, and the expected vs. observed behaviour;
- the potential impact (e.g. data exposure between peers, code execution, access-token leak);
- a minimal proof of concept if you have one.

**Never attach real investigation data** (boards, files, identities, screenshots of real cases). Use synthetic or placeholder data only.

## What to expect

- An acknowledgement of your report as soon as reasonably possible.
- An assessment and, if confirmed, a fix shipped in a new release.
- Credit in the release notes if you wish, once the fix is available.

This is a project maintained on a best-effort basis; response times may vary.

## Components

| Component | Where it runs | Notes |
| --- | --- | --- |
| Desktop app (Electron main, preload, renderer) | Your computer | Sandboxed renderer, strict CSP in production builds |
| Peer-to-peer sync (Yjs over WebRTC) | Between peers | End-to-end encrypted; no relay server by default (a TURN server you enter in Settings can relay the traffic, still encrypted) |
| Signaling server (`server/`) | Public by default, or self-hosted | Receives room IDs derived from the share code (see "Share code strength" below) and encrypted handshake messages, not board content; sees your IP address and which addresses share a room. The default public servers are not operated by COSINT |
| Updater | Your computer → GitHub Releases | Optional (on by default); installers and updates are not code-signed |
| **OSINT module engine (`cosint/`, Python 3.11 to 3.14)** — since 2.0 | Your computer, separate process | Runs modules that contact the sites they investigate |
| **Add-ons (third-party OSINT CLI tools)** — since 2.0 | Your computer, one separate process per run | Installed on demand from PyPI, from official release binaries or, for theHarvester, from the source archive of a pinned GitHub tag; never bundled |
| **Profile photo download** — since 2.0 | Your computer (main process) → the image addresses given by profile pages (any host) | Only addresses found in the app's own parsed report; https, public addresses, size/time caps; never in "100 % local" |

**Who sees your IP address.** On a shared board: the signaling server; the STUN servers
(by default those of Google, Cloudflare and Twilio; "100 % local" mode uses only the
servers you enter); every connected participant, because the connection is direct; and
anyone who holds the share code, who can see the address of the members that have the
board open, from the waiting room, before being admitted. The update check contacts GitHub
at startup: it is on by default, also in "100 % local" mode, and can be unticked in
Settings. There is no telemetry. Module lookups, profile photos and add-ons are described
below.

## Trust model for OSINT modules (since 2.0)

The Python engine adds a new trust boundary. Please read this before you install a module
or report an issue about one.

- **A module is trusted code.** It is a plain Python file that runs with **your user
  rights**. There is **no sandbox** and **no signature check**. The module linter
  (`cosint module lint`) is a hygiene check against mistakes, **not a security boundary**:
  it can be bypassed on purpose. Only install modules you have read or written yourself.
- **One process.** All modules of a lookup run in the same Python process, without
  isolation from each other. The linter and the engine guards below close many known routes
  and catch mistakes, but they **cannot guarantee that a hostile module will not act on the
  engine or on the other modules** of the same lookup. Known routes remain open (calls that
  change global state, an imported class modified in place, C extensions, strings built at
  run time); some of them can lift `robots.txt` or the private-address refusal for the other
  modules. They are listed in [cosint/MODULE_SDK.md](./cosint/MODULE_SDK.md) §0 ter
  (French).
- **What COSINT does enforce.** The engine runs as a separate process, started without a
  shell and with arguments only. It gets a minimal environment, timeouts and output caps.
  The renderer never supplies a file path. User modules live in the app's data folder.
  There is no `offensive` tier: a module whose manifest declares it is refused. Lookups are
  refused in "100 % local" mode and only start on an explicit user action. The board never
  loads a remote image, and only `http(s)` URLs are stored on the board; the one exception,
  the download of profile photos, is described in its own section below.
- **Engine guards on results and objects.** The engine drops a result whose field is not
  declared in the module's `pii_classes` (it checks the field name, not the value; the
  command-line report counts the dropped ones in `pii_dropped`). It freezes the values of a
  result when it checks them and stamps its source `<slug>@<version>`, gives each module its
  own copy of the target, reads the security values of every selected manifest once at the
  start of the lookup, and seals the SDK classes. Only the engine can build the HTTP client,
  whose classes and responses are frozen.
- **Loading a module.** Module code is compiled from source only: `__pycache__` bytecode is
  never run, a `.py` file hidden in `__pycache__/`, `.git/` or `.pytest_cache/` is refused,
  and the code of the module's `tests/`, `fixtures/` and `cassettes/` folders is not loaded
  in production. A module is refused before linting above 1 MiB per Python file, 2 MiB of
  Python, 500 files, 64 MiB to read or 20,000 folder entries. Outside the bundled folder its
  check is interrupted after 10 s at most. The manifest is read by a bounded YAML reader
  (256 KiB, no merge keys, 100 aliases at most).
- **Network.** A lookup contacts the investigated site **directly from your computer**,
  limited to the domains declared by the module. Redirects are checked hop by hop, and
  private or local IP addresses are refused. A small DNS-rebinding window remains between
  that check and the connection. `robots.txt` is checked against normalised readings of the
  path (`..`, `%2F`, `;` parameters, ASP.NET and Tomcat forms); only a bundled module can
  opt out (today `gravatar_profile`). Only a real answer of a site is cached and shared
  between modules: a network failure, or a redirect of `robots.txt` outside the module's
  hosts, means "allowed" for that module only, for up to one hour. Module requests carry the
  User-Agent `cosint/<engine version> (+https://github.com/k0nrd/COSINT)` and ignore proxy
  settings: a site can tell which tool contacted it, even behind a VPN.
- **Terms of the services contacted by default.** The bundled modules, which are part of
  "All compatible modules", contact two services whose terms of use have not been re-read.
  **Google Public DNS**, read by `dns_records` (and by `email_footprint` for the
  avatar-server lookup): the terms were re-read neither for the record types of version
  1.0.0 nor for those added in 1.1.0. **GitHub's `social_accounts` call**, the second
  request of `github_profile`: GitHub's terms were not re-read for it. The assessment rests
  on the documented public APIs, used without bypassing their limits, with `robots.txt`
  obeyed and a prudent rate. The notice of each module says so
  (`cosint/modules/dns_records/LEGAL.md`, `cosint/modules/github_profile/LEGAL.md`).
- **Engine dependencies are hash-pinned.** "Set up the Python environment" installs the
  engine's dependencies into COSINT's own venv from a lock file shipped with the app
  (`cosint/requirements.lock.txt`, every package pinned with its SHA-256) using
  `pip --require-hashes --no-deps --only-binary=:all: --isolated`: wheels only, so no
  `setup.py` runs, nothing is resolved online, and the machine's pip configuration is
  ignored. The lock is re-read and may contain only `name==version --hash=sha256:…` lines;
  if it is missing or malformed the setup is refused (no unpinned fallback). The lock
  covers Python 3.11 to 3.14, which is therefore the range accepted for the setup. It is
  regenerated with `uv pip compile cosint/requirements.txt --universal --generate-hashes
  --python-version 3.11 --no-header --no-annotate -o cosint/requirements.lock.txt` (add
  `--upgrade` to move the pinned versions; without it they are kept).
- **In scope for reports**: a way to make the app run a module or command the user did not
  choose; a path, argument or environment injection from the renderer or from a peer; a
  module result that escapes the documented limits (remote image, non-http URL, script
  execution); a bypass of "100 % local" mode.
- **Out of scope**: what a module you chose to install does with your user rights (that is
  the documented trust model), and linter bypasses on their own.

### Market modules and folder import (since 2.0)

The Market window adds two ways for module code to reach `userData/cosint-modules/`. They
do not carry the same guarantee.

- **Market modules (13 optional modules in `cosint/market/`).** They ship inside the app,
  next to the engine, but the engine does not load them until you install one. Install
  and update are **local copies with no network and no Python**: only the files listed in
  the generated catalog (`cosint/market/index.json`) are copied, each one is checked
  against its SHA-256 and the whole tree against a digest, and a mismatch installs
  nothing. The app later recomputes that digest and shows the module as *Modified
  locally* if any file was changed, added or removed; **Repair** restores the catalog
  files after a confirmation. What this guarantees is **which** code is installed (the
  code reviewed and shipped with your COSINT version), exactly as for bundled modules. It
  does not make that code sandboxed.
- **Folder import (personal modules).** Importing a folder admits **third-party Python
  code that will run with your user rights**. What COSINT does:
  - the folder is chosen in a **native dialog opened by the main process**; the renderer
    never sends a path, and a folder inside (or containing) the app's own folders is
    refused;
  - the folder is **copied** into a staging area with hard caps (64 files, 512 KiB per
    file, 2 MiB in total, 3 directory levels, a fixed list of text file types). Every
    entry is inspected without following links: a **symbolic link or junction is
    refused**, as are two names that differ only by case. The original folder is never
    modified;
  - the staged copy must pass the **module linter**, and its identifier must not be that
    of a bundled module, of a Market module or of an existing personal module;
  - a **native consent dialog** in the interface language shows the module's name,
    identifier, version, author and contacted domains, and states that this is
    third-party code and that the check is not a sandbox. Cancel is the default button;
  - the staged tree is hashed before the dialog and **again just before it is moved into
    place**, so what is admitted is what was linted; a difference aborts the import;
  - after the move the engine lists the modules again: if its registry refuses the new
    module, the import is rolled back.
- **What import does *not* guarantee.** The linter is the same **hygiene check** as
  everywhere else: it catches mistakes and known forbidden practices, and it can be
  bypassed on purpose. There is **no sandbox, no signature and no review** of an imported
  module. Passing the import says nothing about what the code does. **Import only code
  you have read.** The details view of a personal module shows this warning permanently.
- **Re-check at each load.** Every time the engine lists or runs modules it lints each
  user module again and refuses one that no longer passes. This catches a module edited
  after import; it is the same hygiene check, not a stronger one.
- **Deleting and updating.** Uninstall, delete, update and repair ask for a **native
  confirmation** where data is lost, refuse to act when the module folder, the modules
  folder or the staging folder is a symbolic link or a junction, and never follow a link
  while removing a tree. Old trees are moved to a staging folder outside the modules
  folder, so the engine can never load a half-replaced module. These operations and
  import are refused while a lookup is running, and a lookup is refused while one of
  them is running.
- **No network, no remote catalog.** None of the Market module operations contacts a
  server, so they all stay allowed in "100 % local" mode. Running a module is still
  refused there.
- **In scope for reports**: making the app install, import, update or delete a module
  folder other than the one the user chose and confirmed; a copy or delete that escapes
  `userData/cosint-modules/` (path traversal, link or junction); a mismatch between the
  linted tree and the admitted tree; an import that skips the linter or the consent
  dialog; a renderer or peer that supplies a path.
- **Out of scope**: what an imported module does with your user rights, and linter
  bypasses on their own (same model as above).

## Profile photos (since 2.0)

A username search (the bundled `username_sites` module, or the Maigret add-on) can return
the address of each profile's photo. After the search, **the application itself** (not the
module) downloads those photos and stores them in the board. This is a **new outbound
destination**: the image addresses given by the profile pages, which can be any host
(often a CDN, sometimes a host the profile owner controls). They receive your IP address
and the User-Agent `COSINT/<version> (profile photos; +https://github.com/k0nrd/COSINT)`.

What COSINT enforces:
- **Which addresses.** The main process only downloads photo addresses found in the report
  **it parsed itself** for that search, for the window that started it (single use,
  10 minutes, at most 16 searches remembered). The renderer can only pick among them: at
  most 80, in the order it asks for (confirmed accounts first). A board, a peer or a
  compromised renderer cannot add an address. Known generic site images (default avatar,
  "guest" picture) are never requested.
- **Where.** `https` only, default port, no credentials, no dot-less or `localhost` host.
  **Public addresses only**: every DNS answer is checked (any private, loopback,
  link-local, CGNAT, multicast, documentation or NAT64/6to4-mapped private address refuses
  the whole answer), the socket connects to an address of that checked answer, the
  connected address is checked again before any byte is sent, and each redirect (3 at
  most) goes through the same checks.
- **How much.** 5 seconds per photo (redirects and body included), 512 KiB read at most,
  4 downloads at once for the whole app, 80 per search. `Accept-Encoding: identity`; no
  cookie, no referrer, no authorization header; `Set-Cookie` is ignored. Node `https` is
  used, not the Chromium session: no browser cookie, no system proxy.
- **What.** `image/*` except SVG, then the bytes must really be PNG, JPEG, WebP, GIF or
  AVIF, with dimensions read from the header (at least 48 px, at most 4,096 px and
  16.7 megapixels). Only bytes leave the main process: the **sandboxed** renderer checks
  them again, decodes them (`createImageBitmap`), crops them (128 px square or 600 × 200
  banner at most) and re-encodes PNG or WebP (96 KiB at most); only that output is stored.
  The renderer never loads the photo address itself, and the Content-Security-Policy is
  unchanged (`img-src 'self' data: blob:`).
- **When.** Never in "100 % local" mode (switching to it aborts downloads in progress),
  never for a visitor, never when **Settings › Network › Download the profile photos
  found** is unticked (unticking it cancels downloads in progress), never after the board
  was closed. The IP-address reminder mentions photos while that setting is on.
- **What stays.** Photos are stored in the board's file store, shared with every
  collaborator (also those who join later) and kept in `.trace` exports while they are in
  use. Removing a card's image, undoing the photo step or deleting a results card does
  **not** delete the downloaded bytes from the board's file store (no clean-up); a
  `.trace` export only holds the files still in use. To get rid of them: delete the results
  cards and remove the photos from the cards that received one; export the board as
  `.trace`, on a computer where every image and file to keep is displayed (content not yet
  received would be missing from the export); use **Remove from this computer** on every
  computer that has the board; import the `.trace` (a new local board) and share it again. A computer that keeps the old copy,
  or an older `.trace`, keeps the photos, and COSINT does not guarantee physical erasure
  from the disk.
- **Direct connection.** Like module lookups, photos connect directly: only a VPN that
  covers the whole computer hides your IP address; a browser extension or a system proxy
  does not. Add-ons are different: they inherit `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` /
  `ALL_PROXY`, and Python tools such as Sherlock may read the Windows system proxy.
- **In scope for reports**: making the app download an address that is not in its own
  report for that search, reaching a private or local address, a photo request in
  "100 % local" mode, for a visitor or with the setting off, a remote image loaded by the
  renderer, or a decoded image that escapes the size caps.

## Trust model for add-ons (since 2.0)

Add-ons are well-known open-source OSINT command-line tools (Maigret, Sherlock, Holehe,
subfinder, dnstwist, theHarvester, ExifTool, Instaloader) that COSINT installs
**on demand** and runs from its main process. They are a separate trust boundary from
modules.

- **Third-party code with your user rights, no sandbox.** An installed add-on runs with
  **your user rights**. COSINT does not sandbox it and does not filter its network traffic:
  the module engine's guards (declared domains, `robots.txt`, private-IP refusal) **do not
  apply**. Each add-on's card and consent dialog state what it is expected to contact and
  its risk level (`passive`, `active`, `intrusive`).
- **What COSINT guarantees: *which* code is installed.**
  - **Static catalog** compiled into the app (`src/shared/addons/entries/`). The renderer can
    only name a known add-on id; nothing else can be installed or run.
  - **Pinned hashes.** Python tools are installed into a **dedicated venv per add-on** with
    `pip --require-hashes --no-deps --only-binary=:all:` from a lock file shipped with the
    app (`resources/addons/locks/<id>.txt`); the lock's own SHA-256 is checked against the
    catalog before use, and it may contain only `name==version` lines with hashes (no URL,
    path or pip option). Packages installed this way are **wheels only**: none of their
    build or install scripts (`setup.py`, build backend) runs.
  - **Three named exceptions are built from source, so their build scripts do run, with
    your user rights.** Each one is declared by name in the catalog entry. The source
    archive is hash-pinned like everything else, but a pinned hash says *which* code runs,
    not that it is harmless:
    1. **Holehe** publishes no wheel: it is built from its PyPI source archive
       (`--no-binary=holehe`), whose hash is in the lock.
    2. **`shodan`**, a dependency of theHarvester, publishes no wheel either: it is built
       from its PyPI source archive (`--no-binary=shodan`), whose hash is in the lock.
    3. **theHarvester** itself is not on PyPI (the PyPI package of that name is unrelated
       and is never installed). COSINT downloads the source archive of a **pinned GitHub
       tag** (https, GitHub host only, size-capped), verifies its SHA-256 **before** the
       venv is created, then installs it after the lock with
       `pip --require-hashes --no-deps --no-index --no-build-isolation`. This archive is
       pinned in the catalog entry, not in the lock file.

    In all three cases the build backend (setuptools, flit-core) is a hash-pinned wheel
    taken from the same lock and installed first, and the build runs with
    `--no-build-isolation`, so pip downloads nothing that is not pinned. Every other
    package of these add-ons stays wheels-only.
  - **Binary tools** are downloaded over
    https from a **pinned release URL**, size-capped, and their **SHA-256 is verified before
    extraction**; archives are parsed in memory and refused on path traversal, absolute or
    drive paths, symlinks/hardlinks/devices, case-insensitive duplicates and size or entry
    caps. Installs are staged and swapped in only on success. These downloads identify
    themselves as `COSINT/<version> (add-on installer)`; pip and the installed tools send
    their own User-Agent.
  - **No arbitrary commands.** There is no way, by design, to add a user-defined tool or
    command line. argv is built in the main process from a **fixed template** in the
    catalog; placeholders replace whole arguments only; no shell is used (`shell: false`);
    the searched value is validated per type and passed after `--` where the tool supports
    it (otherwise values starting with `-` are refused).
  - **No paths from the renderer.** The renderer sends only an add-on id and a value, or
    the **bytes** of an image (≤ 50 MB) for ExifTool. The main process writes those bytes
    under a fixed name in a fresh temporary directory (extension from magic bytes, never
    from the renderer), runs the tool with that directory as working directory, reads only
    the expected output files (no symlinks, size caps) and deletes it afterwards.
    ExifTool's **"Analyse a file…"** mode reads an original file instead: the file is
    chosen in a **native dialog opened by the main process** (the renderer sends only the
    add-on id and gets back the file name, never a path), must be a regular file with a
    listed extension and at most 200 MB, and is **copied** by the main process into the
    same kind of temporary directory under a fixed name (`input.<ext>`). The tool reads
    that copy; the original is never opened for writing and is never added to the board.
  - **Containment of side effects**: minimal environment; `HOME`, `XDG_*` and, on Windows,
    `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` point to a per-add-on folder, so the tool
    does not pick up your API keys, sessions or cookies by default (this is not a sandbox);
    Python runs with `-I`; per-add-on timeout (≤ 600 s), output caps and cancellation that
    kills the process tree.
  - **Consent held by the main process**: an app-level dialog before install, stored in
    `userData/addons/consents.json` and keyed on `sha256(id|version|risk|notice.fr)`, so a
    catalog change to any of these asks again. Intrusive add-ons require a ticked
    acknowledgement and a confirmation on every run (a box in it can silence it for 12 hours
    at most).
  - **Explicit use only**: add-ons are never part of "All compatible modules", selection or
    automatic runs; at most **one add-on run at a time**; install and run are **refused in "100 %
    local" mode**, and switching to it aborts installs and kills runs.
  - Tool output is untrusted data: it goes through pure TypeScript parsers and the same
    validation as module results (only `http(s)` URLs, length and count caps, no remote
    image loaded by the board, masked values never become entities). Maigret's profile
    photo addresses go through the guarded profile-photo download described above.
- **In scope for reports**: making the app install or run code other than the pinned
  catalog artifacts (hash or lock bypass, archive extraction escape); argument, path or
  environment injection into an add-on run from the renderer, a board or a peer; starting
  an add-on without an explicit click or without valid consent; bypassing "100 % local"
  mode; an add-on output that escapes the documented result limits.
- **Out of scope**: what an upstream tool does with your user rights once you chose to
  install it (report that upstream), the requests it makes to the sites it is documented to
  contact, and vulnerabilities in the upstream tools themselves.

The design decisions are listed in [DECISIONS.md](./DECISIONS.md) (section v2.0.0, §6 for add-ons, §7 for the Market, §12 for profile previews and photos); the module SDK is in [cosint/MODULE_SDK.md](./cosint/MODULE_SDK.md); the add-on guide (French) is [docs/ADDONS.fr.md](./docs/ADDONS.fr.md) and the Market guide (French) is [docs/MARKET.fr.md](./docs/MARKET.fr.md).

## Data on disk and updates

- **Data on disk is not encrypted.** Boards, share secrets, settings (including the
  signaling access token and TURN passwords), user modules and `.trace` exports are stored
  in clear. Use full-disk encryption, and handle an export like the board itself.
- **Installers and updates are not code-signed.** The updater checks the SHA-512 published
  with the GitHub release, not a publisher signature: whoever controls the releases controls
  the update.

## Share code strength

Known limitation. The share code has **60 bits of entropy** (12 characters from an alphabet
of 32 symbols). The room names that the signaling server sees are derived from it with a
**fast key derivation** (HKDF-SHA-256, with a public salt: it is in the source code). One
derivation cannot be undone, but all the codes can be tried.

The operator of a signaling server (the default public servers are not operated by COSINT),
or anyone who can read its traffic when TLS is not used, can therefore **in theory recover a
share code by exhaustive search**: about 2^60 attempts. The cost is high (years on one GPU,
days to weeks on a cluster; an order of magnitude, not measured) but within reach of a
well-funded attacker. With the code, they can see the IP addresses of the members from the
waiting room and, on a board with "Open" access, be admitted as soon as a member is online.

An old board (from before the waiting room) whose code has never been regenerated has no
session secret: its document key is derived from the share code. Recovering the code then
gives direct access to its content, without going through the waiting room, and the access
mode does not protect it. Regenerating the code gives it a new session secret.

Mitigations: use "On approval" or "Private (locked)" access rather than "Open", self-host
the signaling server (`server/`), regenerate the code if it may have leaked, and do not
treat a share code as a long-term secret.

## Exported files (since 2.0)

Values on a board may come from the person you investigate.

- **CSV.** A cell that starts with `=`, `+`, `-`, `@`, a tab or a line break is prefixed with
  an apostrophe, so that a spreadsheet does not run it as a formula; COSINT removes it again
  on import. **Known limit:** only the start of a cell is protected. A spreadsheet that
  splits on another character than the export's separator may cut a cell and read the second
  part as a formula: for instance Excel with French settings splits on `;`, and may do so in a
  comma- or tab-separated export that contains `;=…`. COSINT itself joins tags and multiple
  values with `;`.
- **Source report (Markdown).** Values are escaped or written as code, so that they load no
  image and create no link or HTML tag; Unicode direction characters are shown as codes.

## Search log (since 2.0)

The search log is a **working log, for guidance only, not evidence**. It records every search
that left the computer from a board: who ran it, when, the value searched and the tools used.
Only editors and the administrator write to it. A visitor never sees it: no button, no link,
no panel, no box in the `.trace` export window. It is not the local error log described below.

- **Personal data, copied to every member.** The values searched are often personal data.
  They are copied to **every member of the board, visitors included**, who cannot see the log:
  the information sentence shown to editors does not reach them.
- **Deleting a card does not remove its searches from the log.** Nor does deleting a card, then
  purging the log, wipe a value from the board's **local history** (the board's IndexedDB
  database on each computer): the value can stay in the storage files of the board on each
  computer, even after the compaction described below, until the storage engine has rewritten
  them, or until the board is removed from the computer (see "Purging is not erasing the disk"
  below).
- **Codes, not free text.** Besides the value searched and the operator's name, an entry holds
  only codes (state of each tool, blocking reason, error code), never the text of an error or
  the last line of an add-on, which could contain the target.
- **Left out of the `.trace` export by default.** The export window has a box, unticked:
  "Include the search log". A `.trace` file is not encrypted: with the box ticked, it holds the
  values searched.
- **Completion notification.** When a batch of searches ends while the window is in the
  background, the notification holds numbers only: no target, no board title, no module name.
  The main process builds its text.
- **Exports.** The CSV and Markdown exports of the log are neutralised like the other exports
  (see above, with the known limit of the CSV protection). The Markdown writes addresses as
  code (not clickable) and loads no image. The export of a card's result list never writes the
  addresses of the images. The suggested file names carry no target and no board title
  (`journal-YYYY-MM-DD`, `<tool>_resultats`), because Windows keeps file names in its history.
- **Purge.** Only the administrator can purge, and the purge clears the whole log. The line
  "Log purged by X on …" stays.
  - The deletion reaches each member **as soon as they connect to the board** (right away for
    those already connected). A member who never reconnects (excluded, sharing revoked) keeps
    their copy.
  - **Purging is not erasing the disk.** The local database is compacted on every 2.0 computer
    that has the board open, visitors included, but physical erasure is not guaranteed. Copies
    remain: members who never reconnect, `.trace` files exported with the box ticked, CSV and
    Markdown exports, computers still on 1.9.
  - **Compaction.** At most once every 30 seconds per open board (a request made meanwhile is
    served at the end of the delay; a purge with no recent compaction is compacted at once).
    If the board is closed before that, compaction waits for the next opening, and the purged
    values stay on the disk meanwhile. The last compacted epoch is kept in the board's
    database (key `cosint.lookupLogCompactedEpoch`): a purge received before the log watcher
    opened, or an interrupted compaction, is caught up at the next opening. Limits: the key is
    written after the compaction call returns, and that call does not cover the write itself;
    the deletion of an old-epoch entry received before the watcher opened is not seen (it is
    compacted at the next compaction, or when y-indexeddb trims its history at 500 updates).
  - An entry written offline with the old epoch is hidden everywhere, then deleted by the
    administrator's computer as soon as it sees it; every computer then compacts its database.
  - After a refused deletion, only entries of the **current epoch** are restored: an entry of a
    higher epoch is forged (only the administrator raises the epoch), and the purge erases it
    for good.
  - **Deleting the purge key** (`meta.lookupLogPurge`) is a delete-only change with no author,
    and it is never revoked: the epoch goes back down, old-epoch entries not yet erased come
    back, and the "purged by" line disappears. **Consequence:** on a board whose log has
    already been purged once, a member with a modified client, even a visitor, can delete this
    key and then erase entries written since the purge (in the same change or in a later
    one). They are not restored, because they no longer belong to the current epoch. Seen on
    the simulated network of the tests, not between real computers. Not fixed in 2.0; a fix is
    planned after it.
- **Size.** At most 5,000 distinct searches or 4 MiB. Beyond that nothing more is written, and
  the log is never cut automatically (that would be a deletion). On import of a `.trace`, the
  most recent entries are kept.
- **Boards from before 1.4.** A solo board with no declared administrator gets its user as
  administrator when it is opened: they can purge the log (and generate a share code).
  **Limit:** a board from before 1.4 that kept its share code opens connected and has no
  administrator, so nobody can purge its log.

### Receiving guard (roles)

When a change arrives from another computer, the guard **revokes** it if the author's role does
not allow it (a visitor cannot edit; an editor cannot change sharing or roles). It covers the
cards, links, comments, board title and sharing settings, roles, custom types and the search
log. It does not cover the `files` root (image data, addressed by content), which is always
accepted. Before 2.0 it judged no received change in
production, because it looked at the wrong origin object (y-webrtc's `Room`, not the provider);
from 2.0 it does. It is a defence in depth, not a security boundary.

- **Only between 2.0 computers.** A local copy can be modified, and the guard only acts when a
  2.0 computer has the board open.
- **Changes with several authors are never judged** (initial sync, history). A forbidden write
  that arrives mixed with others goes through. A modified client can therefore get through **in
  one go**, by joining the structure of a phantom clientID to its write, or by announcing a
  spoofed `user.id` in the awareness.
- **Spoofed awareness.** y-webrtc applies an awareness message without checking who sent it. A
  modified client can pass an editor off as a visitor on the other computers, and this can last
  after it has left (y-protocols). It can also make others cancel a legitimate change
  everywhere, the administrator's included (at most 3 times per author and per computer). The
  guard does not prevent the spoofing itself.
- **At most 3 revocations per author.** Each computer revokes **at most 3 times the same
  author** (clientID), whatever the target, for each installation of the guard. This stops any
  endless loop of revocations, whatever the cause (divergent views of the roles, spoofed
  awareness, a computer with no identifier). **The price:** a stubborn modified client gets
  through on the 4th attempt, and the 4th write of a demoted editor whose interface is late is
  accepted. A card drag in progress at the moment of a demotion generally keeps its last
  position. When computers disagree, the cap makes them converge, and the forbidden write can
  then win everywhere, the administrator's included.
- **Visitor computers** judge only the share keys and the roles (otherwise their revocations,
  which are visitor writes, would answer each other between visitors). With no editor or
  administrator online, a visitor's copy therefore keeps a card write made by a modified
  client, until an editor or the administrator receives it **alone** (mixed into a
  multi-author sync, it is never judged).
- **Unknown policy.** The guard is permissive only if the document has **never** had an
  `adminId` key. Deleting `adminId` (a delete-only change, n° 144 of DECISIONS.md) and then
  declaring oneself administrator on a computer that reopens the board no longer works. Limit:
  a newcomer with an empty document stays permissive until the first `adminId` key it receives.
- Rewriting a role, `adminId` or the purge key with a `Y.Text` or a `Y.Map` of the same JSON no
  longer escapes the check.
- **Search log restorations.** A refused deletion of a log entry is repaired by inserting a
  copy: at most 3 restorations per entry and per computer. A false copy with the same `id` can
  be inserted: it does not erase the original, and both are shown "in conflict". A purge
  forged inside a multi-author change (which raises the epoch) is not revoked.

## Local error log (since 2.0)

Errors are written to `logs/renderer-errors.log` in COSINT's data folder (main process
errors too), rotated to `renderer-errors.1.log`: 2 MB at most. Entries older than 30 days
are removed when the app starts. The log is sent nowhere. Quoted text, file paths, e-mail,
web and IPv4 addresses are masked before writing, and in what **Copy details** copies from
the error screen. Masking is best effort (text written without quotes is not recognised):
read it before you attach it to a report.

---

## Politique de sécurité (français)

Seule la **dernière version publiée** de COSINT reçoit des correctifs de sécurité. Pour signaler une vulnérabilité, **n'ouvrez pas de ticket public** : utilisez le signalement privé de GitHub, via l'onglet **Security** du dépôt puis **Report a vulnerability**. Indiquez la version, le système, le composant concerné, les étapes de reproduction et l'impact possible. **Ne joignez jamais de données d'enquête réelles** : utilisez uniquement des données fictives. Vous recevrez un accusé de réception dès que possible, puis un correctif dans une nouvelle version si le problème est confirmé. L'entrée **Aide › Signaler un problème…** de l'application ouvre la liste publique des tickets : ne l'utilisez pas pour une faille.

### Réseau : qui voit votre adresse IP

Sur un tableau partagé : le serveur de signalisation ; les serveurs STUN (par défaut ceux de Google, Cloudflare et Twilio ; le mode « 100 % local » n'utilise que les serveurs que vous saisissez) ; chaque participant connecté, car la connexion est directe ; et toute personne qui a le code de partage, qui peut voir, depuis le salon d'attente et avant d'être admise, l'adresse des membres qui ont le tableau ouvert. Le serveur de signalisation reçoit des identifiants de salle dérivés du code de partage (voir « Force du code de partage » plus bas) et des messages de mise en relation chiffrés, pas le contenu des tableaux ; il voit aussi quelles adresses sont dans la même salle. Les serveurs publics par défaut ne sont pas exploités par COSINT. Il n'y a pas de serveur relais, sauf si vous saisissez un serveur TURN dans les Paramètres (le contenu y reste chiffré). La vérification des mises à jour contacte GitHub au démarrage : elle est activée par défaut, y compris en mode « 100 % local », et se décoche dans les Paramètres. Il n'y a aucune télémétrie.

### Modules OSINT (depuis la 2.0)

Le moteur Python local `cosint/` est un composant à part entière. **Un module est du code de confiance** : il s'exécute avec vos droits d'utilisateur, sans bac à sable ni vérification de signature. Le linter de modules est une barrière d'hygiène, **pas une frontière de sécurité**. N'installez que des modules que vous avez lus ou écrits.

**Un seul processus** : les modules d'une recherche tournent dans le même processus Python, sans isolation entre eux. Le linter et les garde-fous du moteur ferment beaucoup de routes connues et rattrapent les erreurs, **sans pouvoir garantir qu'un module hostile n'agira ni sur le moteur ni sur les autres modules** de la recherche. Des routes restent ouvertes (appels qui changent un état global, classe importée modifiée sur place, extensions C, chaînes construites à l'exécution) ; certaines peuvent lever `robots.txt` ou le refus des adresses privées pour les autres modules. Elles sont listées dans [cosint/MODULE_SDK.md](./cosint/MODULE_SDK.md) §0 ter.

Ce que fait COSINT (les contrôles qui tournent dans le moteur restent soumis à la réserve ci-dessus) :
- processus séparé, sans shell, arguments seulement ;
- environnement minimal, délais et plafonds de sortie ;
- aucun chemin fourni par l'interface, modules utilisateur dans le dossier de données de l'application ;
- aucun palier `offensive` : un manifeste qui le déclare est refusé ;
- le moteur écarte un résultat dont le champ n'est pas déclaré dans `pii_classes` (nom du champ seulement, pas la valeur ; le rapport en ligne de commande les compte dans `pii_dropped`), fige les valeurs au contrôle, pose la source `<slug>@<version>`, donne à chaque module sa copie de la cible, relève les valeurs de sécurité des manifestes au début de la recherche, scelle les classes du SDK et construit seul le client HTTP, dont les classes et les réponses sont figées ;
- code d'un module compilé depuis ses sources seulement (jamais le bytecode de `__pycache__` ; un `.py` caché dans `__pycache__/`, `.git/` ou `.pytest_cache/` est refusé ; `tests/`, `fixtures/` et `cassettes/` ne sont pas chargés en production) ;
- module refusé avant contrôle au-delà de 1 Mio par fichier Python, 2 Mio de Python, 500 fichiers, 64 Mio à lire ou 20 000 entrées ; hors du dossier embarqué, contrôle interrompu après 10 s au plus ; manifeste lu par un lecteur YAML borné (256 Kio, pas de clé de fusion, 100 alias au plus) ;
- requêtes limitées aux domaines déclarés, redirections vérifiées une à une, adresses privées ou locales refusées (une courte fenêtre de « DNS rebinding » reste) ;
- `robots.txt` jugé sur des lectures normalisées du chemin (`..`, `%2F`, paramètres `;`, formes ASP.NET et Tomcat) ; seul un module embarqué peut s'en dispenser (aujourd'hui `gravatar_profile`). Seule une vraie réponse d'un site est mise en cache et partagée : un échec réseau, ou une redirection de `robots.txt` hors des hôtes du module, vaut « permis » pour ce module seul, une heure au plus ;
- requêtes signées `cosint/<version du moteur> (+https://github.com/k0nrd/COSINT)` (en-tête User-Agent), sans tenir compte d'aucun proxy : un site peut savoir quel outil l'a contacté, même derrière un VPN ;
- recherches refusées en mode « 100 % local » et lancées uniquement sur action de l'utilisateur ;
- dépendances du moteur installées depuis un **verrou à empreintes** livré (`cosint/requirements.lock.txt`, `pip --require-hashes --no-deps --only-binary=:all: --isolated` : roues uniquement, configuration pip du poste ignorée, aucun repli non épinglé) ; la préparation de l'environnement exige donc Python 3.11 à 3.14 ;
- aucune image distante chargée par le tableau, seules les URL `http(s)` conservées (seule exception : le téléchargement des photos de profil, ci-dessous).

**Conditions d'utilisation des services joints par défaut.** Les modules livrés, qui font partie de « Tous les modules compatibles », joignent deux services dont les conditions d'utilisation n'ont pas été relues. **Google Public DNS**, lu par `dns_records` (et par `email_footprint` pour la recherche d'un serveur d'avatars) : les conditions n'ont été relues ni pour les types d'enregistrements de la version 1.0.0, ni pour ceux ajoutés en 1.1.0. **L'appel `social_accounts` de GitHub**, deuxième requête de `github_profile` : les conditions de GitHub n'ont pas été relues pour cet appel. L'évaluation repose sur les API publiques documentées, utilisées sans contourner leurs limites, avec `robots.txt` respecté et un débit prudent. La notice de chaque module le dit (`cosint/modules/dns_records/LEGAL.md`, `cosint/modules/github_profile/LEGAL.md`).

Sont recevables, par exemple : une façon de faire lancer un module ou une commande que l'utilisateur n'a pas choisi, une injection depuis l'interface ou depuis un pair, un contournement du mode « 100 % local ». Détails : [DECISIONS.md](./DECISIONS.md) (section v2.0.0) et [docs/MODULES.fr.md](./docs/MODULES.fr.md).

### Modules du Market et import d'un dossier (depuis la 2.0)

Le Market ajoute deux chemins par lesquels du code de module arrive dans `cosint-modules/`. Ils n'offrent pas la même garantie.

**Modules du Market** (13 modules facultatifs, dans `cosint/market/`) : ils sont livrés avec l'application, mais le moteur ne les charge qu'après installation. Installer ou mettre à jour est une **copie locale, sans réseau ni Python** : seuls les fichiers listés dans le catalogue généré (`cosint/market/index.json`) sont copiés, chacun est comparé à son SHA-256, et rien n'est installé en cas d'écart. Un module dont un fichier a ensuite changé est signalé *Modifié localement* ; **Réparer** remet les fichiers du catalogue. COSINT garantit donc **quel** code est installé, pas un bac à sable.

**Import d'un dossier** (modules personnels) : importer admet du **code Python tiers qui s'exécutera avec vos droits**. Ce que fait COSINT :
- dossier choisi dans une **fenêtre système ouverte par le processus principal** ; l'interface ne transmet jamais de chemin ;
- **copie** plafonnée vers une zone d'attente (64 fichiers, 512 Kio par fichier, 2 Mio au total, 3 niveaux, types de fichier texte uniquement) ; **liens symboliques et jonctions refusés** ; le dossier d'origine n'est jamais modifié ;
- **linter obligatoire** sur la copie ; identifiant refusé s'il est celui d'un module inclus, d'un module du Market ou d'un module personnel existant ;
- **fenêtre de consentement** dans la langue de l'interface (nom, identifiant, version, auteur, domaines contactés), bouton par défaut *Annuler* ;
- empreinte de la copie calculée avant la fenêtre et **recalculée juste avant la mise en place** : ce qui est admis est ce qui a été contrôlé ;
- relecture de la liste par le moteur après la mise en place : si son registre refuse le module, l'import est annulé.

**Ce que l'import ne garantit pas.** Le linter reste une **barrière d'hygiène** : il repère les erreurs et les pratiques interdites connues, et il peut être contourné volontairement. Il n'y a **ni bac à sable, ni signature, ni relecture** d'un module importé. **N'importez que du code que vous avez lu.** À chaque chargement, le moteur repasse ce même contrôle sur chaque module utilisateur et refuse celui qui n'y satisfait plus : cela rattrape un module modifié après coup, sans être un contrôle plus fort.

Désinstaller, supprimer, mettre à jour et réparer demandent une confirmation système quand des données sont perdues, refusent d'agir si le dossier du module, le dossier des modules ou la zone d'attente est un lien ou une jonction, et ne suivent jamais un lien en supprimant. Ces opérations et l'import sont refusés pendant une recherche, et une recherche est refusée pendant l'une d'elles. Aucune ne contacte de serveur : elles restent permises en mode « 100 % local » (lancer un module y reste refusé).

Sont recevables : faire installer, importer, mettre à jour ou supprimer un autre dossier que celui choisi et confirmé ; une copie ou une suppression qui sort de `cosint-modules/` ; un écart entre ce qui a été contrôlé et ce qui est admis ; un import sans linter ou sans consentement. Hors périmètre : ce que fait un module importé avec vos droits. Guide : [docs/MARKET.fr.md](./docs/MARKET.fr.md).

### Photos de profil (depuis la 2.0)

Une recherche de pseudo (module livré `username_sites` ou add-on Maigret) peut rendre l'adresse de la photo de chaque profil. Après la recherche, **l'application elle-même** (pas le module) télécharge ces photos et les range dans le tableau. C'est une **nouvelle destination réseau** : les adresses d'image données par les pages de profil, sur n'importe quel serveur (souvent un réseau de diffusion, parfois un serveur tenu par la personne). Elles reçoivent votre adresse IP et l'identité `COSINT/<version> (profile photos; +https://github.com/k0nrd/COSINT)`. COSINT garantit :
- **quelles adresses** : seulement celles trouvées dans le rapport que le processus principal a lu **lui-même** pour cette recherche et cette fenêtre (une seule fois, 10 minutes) ; la fenêtre ne fait que choisir parmi elles, 80 au plus, dans son ordre (comptes confirmés d'abord) ; un tableau, un pair ou une fenêtre compromise ne peut pas en ajouter ; les images génériques connues d'un site (avatar par défaut, image « invité ») ne sont jamais demandées ;
- **où** : `https` seulement, port par défaut, sans identifiants ; **adresses publiques seulement**, vérifiées sur chaque réponse DNS, sur la connexion établie (avant tout octet envoyé) et à chaque redirection (3 au plus) ;
- **combien** : 5 secondes et 512 Kio par photo, 4 téléchargements à la fois pour toute l'application, 80 par recherche ; ni cookie, ni référent ; client `https` de Node, pas la session Chromium (ni cookie du navigateur, ni proxy système) ;
- **quoi** : `image/*` sauf SVG, puis contenu réellement PNG, JPEG, WebP, GIF ou AVIF, dimensions lues dans l'en-tête (48 px au moins, 4 096 px et 16,7 mégapixels au plus) ; seuls des octets sortent du processus principal : la fenêtre, **isolée**, les revérifie, les décode, les recadre et les réencode (PNG ou WebP, 96 Kio au plus) ; elle ne charge jamais l'adresse elle-même et la politique de sécurité du contenu ne change pas ;
- **quand** : jamais en mode « 100 % local » (le basculement arrête les téléchargements en cours), jamais pour un visiteur, jamais avec **Paramètres › Réseau › Télécharger les photos de profil trouvées** décoché (le décocher arrête les téléchargements en cours), jamais après la fermeture du tableau ;
- **ce qui reste** : les photos sont rangées dans le fichier du tableau, partagées avec tous les collaborateurs (y compris ceux qui arrivent plus tard) ; retirer l'image d'une fiche, annuler l'étape des photos ou supprimer une fiche de résultats **n'efface pas** les octets déjà téléchargés (aucun nettoyage) ; un export `.trace` ne contient que les fichiers encore utilisés. Pour s'en débarrasser : supprimer les fiches de résultats et retirer la photo des fiches qui en ont reçu une ; exporter le tableau en `.trace`, depuis un poste où toutes les images et tous les fichiers à garder s'affichent (un contenu pas encore reçu manquerait dans le fichier) ; faire **Supprimer de ce poste** sur chaque poste qui a le tableau ; importer le `.trace` (nouveau tableau local) et le repartager. Un poste qui garde l'ancienne copie, ou un ancien `.trace`, garde les photos, et COSINT ne garantit pas l'effacement physique sur le disque ;
- **connexion directe** : comme les recherches des modules ; seul un VPN qui couvre tout l'ordinateur cache votre adresse IP, pas une extension de navigateur ni un proxy système. Les add-ons, eux, héritent des variables `HTTP(S)_PROXY`, et un outil Python comme Sherlock peut lire le proxy système de Windows.

Sont recevables : faire télécharger une adresse absente du rapport de la recherche, atteindre une adresse privée ou locale, une requête de photo en mode « 100 % local », pour un visiteur ou réglage décoché, une image distante chargée par la fenêtre.

### Add-ons (depuis la 2.0)

Les add-ons sont des outils OSINT tiers en ligne de commande (Maigret, Sherlock, Holehe, subfinder, dnstwist, theHarvester, ExifTool, Instaloader), installés **à la demande** et lancés par le processus principal. **Un add-on est du code tiers qui s'exécute avec vos droits d'utilisateur, sans bac à sable** ; ses requêtes réseau ne passent **pas** par les garde-fous du moteur de modules. COSINT garantit **quel** code est installé, pas ce qu'il fait :
- catalogue **statique** compilé dans l'application ; l'interface ne peut désigner qu'un identifiant connu ;
- **empreintes épinglées** : venv dédié par add-on, `pip --require-hashes --no-deps --only-binary=:all:` depuis un verrou livré et vérifié (roues uniquement : aucun script de construction ou d'installation de ces paquets ne s'exécute) ; binaires téléchargés depuis une URL épinglée, **SHA-256 vérifié avant extraction**, extraction sûre (ni `..`, ni chemin absolu, ni lien, tailles plafonnées) ;
- **trois exceptions nominatives sont construites depuis leur code source : leurs scripts de construction s'exécutent donc, avec vos droits.** (1) **Holehe**, qui ne publie aucune roue, depuis son archive source PyPI (`--no-binary=holehe`) ; (2) **`shodan`**, dépendance de theHarvester, dans le même cas (`--no-binary=shodan`) ; (3) **theHarvester** lui-même, absent de PyPI, depuis l'archive source d'une **étiquette GitHub épinglée**, téléchargée en https, plafonnée, dont le SHA-256 est vérifié avant la création du venv, puis installée avec `pip --require-hashes --no-deps --no-index --no-build-isolation`. Les trois archives sont épinglées par empreinte, et l'outil de construction (setuptools, flit-core) est une roue épinglée du même verrou, installée d'abord (`--no-build-isolation`) : pip ne télécharge rien qui ne soit épinglé. L'empreinte garantit **quel** code s'exécute, pas qu'il est inoffensif ;
- **aucune commande arbitraire** : ligne de commande construite par le processus principal depuis un gabarit figé, sans shell ;
- **aucun chemin fourni par l'interface** : seulement un identifiant et une valeur, ou les octets d'une image (≤ 50 Mo) écrits par le processus principal dans un dossier temporaire neuf. Pour « Analyser un fichier… » (ExifTool), le fichier original est choisi dans une **fenêtre système ouverte par le processus principal** (l'interface ne reçoit que son nom), limité à 200 Mo et à une liste d'extensions, puis **copié** sous un nom fixe dans ce même type de dossier temporaire ; l'original n'est jamais modifié ni ajouté au tableau ;
- dossier personnel isolé par add-on, environnement minimal, délai ≤ 600 s, plafonds de sortie, annulation ;
- les téléchargements d'installation (binaires, archive source) s'annoncent `COSINT/<version> (add-on installer)` ; pip et les outils installés envoient leur propre User-Agent ;
- consentement tenu par le processus principal (`addons/consents.json`, clé `sha256(id|version|risk|notice.fr)`), confirmation à chaque lancement pour un add-on intrusif (une case la fait taire 12 heures au plus) ;
- jamais dans « Tous les modules compatibles », une sélection ou un lancement automatique ; un seul add-on à la fois ; refusé en mode « 100 % local ».

Sont recevables : contourner une empreinte ou le verrou, s'échapper d'une extraction d'archive, injecter un argument, un chemin ou une variable d'environnement dans un add-on, lancer un add-on sans clic explicite ou sans consentement, contourner le mode « 100 % local ». Hors périmètre : ce que fait l'outil amont avec vos droits une fois installé par vous (à signaler à son projet). Guide : [docs/ADDONS.fr.md](./docs/ADDONS.fr.md).

### Données sur le disque et mises à jour

- **Rien n'est chiffré sur le disque** : tableaux, secrets de partage, réglages (dont le jeton du serveur de signalisation et les mots de passe TURN), modules utilisateur et exports `.trace` sont en clair. Chiffrez le disque du poste, et traitez un export comme le tableau lui-même.
- **Les installeurs et les mises à jour ne sont pas signés.** La mise à jour vérifie le SHA-512 publié avec la publication GitHub, pas une signature d'éditeur : qui contrôle les publications contrôle la mise à jour.

### Force du code de partage

Limite connue. Le code de partage a **60 bits d'entropie** (12 caractères pris dans un alphabet de 32 symboles). Les noms de salle que voit le serveur de signalisation en sont dérivés par une **dérivation rapide** (HKDF-SHA-256, sel public : il est dans le code source). Une dérivation ne se défait pas, mais on peut essayer tous les codes.

L'exploitant d'un serveur de signalisation (les serveurs publics par défaut ne sont pas exploités par COSINT), ou toute personne qui peut lire son trafic quand TLS n'est pas utilisé, peut donc **en théorie retrouver un code de partage par recherche exhaustive** : environ 2^60 essais. Le coût est élevé (des années sur un GPU, quelques jours à quelques semaines sur une grappe ; ordre de grandeur, non mesuré), mais à la portée d'un attaquant bien financé. Avec le code, il voit les adresses IP des membres dès le salon d'attente et, sur un tableau en accès « Ouvert », peut être admis dès qu'un membre est en ligne.

Un ancien tableau (d'avant le salon d'attente) dont le code n'a jamais été régénéré n'a pas de secret de session : la clé de son salon de document est dérivée du code de partage. Retrouver le code donne alors un accès direct à son contenu, sans passer par le salon d'attente, et le mode d'accès ne le protège pas. Régénérer le code lui donne un nouveau secret de session.

Parades : accès « Sur approbation » ou « Privé (verrouillé) » plutôt qu'« Ouvert », serveur de signalisation auto-hébergé (`server/`), régénérer le code en cas de fuite, ne pas traiter un code de partage comme un secret durable.

### Fichiers exportés (depuis la 2.0)

Les valeurs d'un tableau peuvent venir de la personne visée.

- **CSV** : une cellule qui commence par `=`, `+`, `-`, `@`, une tabulation ou un saut de ligne est précédée d'une apostrophe, pour qu'un tableur ne l'exécute pas comme une formule ; COSINT la retire à l'import. **Limite connue** : seul le début de la cellule est protégé. Un tableur qui découpe sur un autre caractère que le séparateur de l'export peut couper une cellule et lire la seconde partie comme une formule : Excel réglé en français, par exemple, découpe sur « ; » et peut le faire dans un export séparé par des virgules ou des tabulations qui contient `;=…`. COSINT joint lui-même les tags et les valeurs multiples par « ; ».
- **Rapport des sources (Markdown)** : les valeurs sont échappées ou écrites comme du code, pour qu'elles ne chargent aucune image et ne créent ni lien ni balise HTML ; les caractères de direction Unicode sont affichés sous forme de code.

### Journal des recherches (depuis la 2.0)

Le journal des recherches est un **journal de travail, indicatif, non probant**. Il inscrit chaque recherche qui a quitté le poste depuis un tableau : qui l'a lancée, quand, la valeur cherchée et les outils utilisés. Seuls les éditeurs et l'administrateur y écrivent. Un visiteur ne le voit jamais : ni bouton, ni lien, ni panneau, ni case dans la fenêtre d'export `.trace`. Ce n'est pas le journal local des erreurs décrit plus bas.

- **Données personnelles, copiées chez tous les membres.** Les valeurs cherchées sont souvent des données personnelles. Elles sont copiées chez **tous les membres du tableau, visiteurs compris**, qui ne voient pas le journal : la phrase d'information montrée aux éditeurs ne les atteint pas.
- **Supprimer une fiche n'efface pas ses recherches du journal.** Supprimer une fiche puis purger le journal n'efface pas non plus une valeur de l'**historique local** du tableau (la base IndexedDB du tableau, sur chaque poste) : la valeur peut rester dans les fichiers de stockage du tableau sur chaque poste, même après la compaction décrite plus bas, tant que le moteur de stockage ne les a pas réécrits, ou jusqu'à la suppression du tableau du poste (voir « Purger n'est pas effacer du disque » plus bas).
- **Des codes, pas du texte libre.** Hormis la valeur cherchée et le nom de l'opérateur, une entrée ne contient que des codes (état par outil, raison de blocage, code d'erreur), jamais le texte d'une erreur ni la dernière ligne d'un add-on, qui peuvent contenir la cible.
- **Exclu de l'export `.trace` par défaut.** La fenêtre d'export a une case, décochée : « Inclure le journal des recherches ». Un fichier `.trace` n'est pas chiffré : avec la case cochée, il contient les valeurs cherchées.
- **Notification de fin.** Quand un lot de recherches se termine alors que la fenêtre n'est pas au premier plan, la notification ne contient que des nombres : ni cible, ni titre de tableau, ni nom de module. Le processus principal fabrique son texte.
- **Exports.** Les exports CSV et Markdown du journal sont neutralisés comme les autres exports (voir plus haut, avec la limite connue de la protection CSV). Le Markdown écrit les adresses en code (non cliquables) et ne charge aucune image. L'export de la liste de résultats d'une fiche n'écrit jamais l'adresse des images. Les noms de fichiers proposés ne contiennent ni cible ni titre de tableau (`journal-AAAA-MM-JJ`, `<outil>_resultats`), car Windows garde les noms de fichiers en historique.
- **Purge.** Seul l'administrateur purge, et la purge efface tout le journal. La ligne « Journal purgé par X le … » reste.
  - La suppression atteint chaque membre **dès sa connexion au tableau** (tout de suite pour ceux qui sont connectés). Un membre qui ne se reconnecte plus (exclu, partage révoqué) garde sa copie.
  - **Purger n'est pas effacer du disque.** La base locale est compactée sur tous les postes 2.0 qui ont le tableau ouvert, visiteurs compris, mais l'effacement physique n'est pas garanti. Des copies restent : membres qui ne se reconnectent plus, fichiers `.trace` exportés avec la case cochée, exports CSV et Markdown, postes restés en 1.9.
  - **Compaction.** Au plus une toutes les 30 secondes par tableau ouvert (une demande faite entre-temps est servie à la fin du délai ; une purge sans compaction récente est compactée tout de suite). Si le tableau est fermé avant, la compaction attend sa prochaine ouverture, et les valeurs purgées restent sur le disque en attendant. La dernière époque compactée est retenue dans la base du tableau (clé `cosint.lookupLogCompactedEpoch`) : une purge reçue avant l'ouverture du veilleur du journal, ou une compaction interrompue, est rattrapée à l'ouverture suivante. Limites : la clé est écrite après le retour de l'appel de compaction, qui ne couvre pas l'écriture elle-même ; la suppression d'une entrée d'époque ancienne reçue avant l'ouverture du veilleur n'est pas vue (compactée à la prochaine compaction, ou quand y-indexeddb coupe son historique à 500 mises à jour).
  - Une entrée écrite hors ligne avec l'ancienne époque est masquée partout, puis supprimée par le poste de l'administrateur dès qu'il la voit ; chaque poste compacte alors sa base.
  - Après une suppression refusée, seules les entrées de l'**époque courante** sont restaurées : une entrée d'époque plus grande est forgée (seul l'administrateur fait monter l'époque), et la purge l'efface pour de bon.
  - **Supprimer la clé de purge** (`meta.lookupLogPurge`) est une suppression seule, sans auteur, jamais révoquée : l'époque redescend, les entrées d'époque ancienne pas encore effacées réapparaissent et la ligne « purgé par X » disparaît. **Conséquence** : sur un tableau dont le journal a déjà été purgé une fois, un membre au client modifié, même visiteur, peut supprimer cette clé puis effacer des entrées écrites depuis la purge (dans la même modification ou dans une suivante). Elles ne sont pas restaurées, car elles ne sont plus de l'époque courante. Constaté sur le réseau simulé des tests, pas entre de vrais postes. Non corrigé dans la 2.0 ; correction prévue après.
- **Taille.** 5 000 recherches distinctes ou 4 Mio au plus. Au-delà, plus rien n'est écrit, et le journal n'est jamais coupé automatiquement (ce serait une suppression). À l'import d'un `.trace`, ce sont les entrées les plus récentes qui sont gardées.
- **Tableaux d'avant la 1.4.** Un tableau solo sans administrateur déclaré reçoit son utilisateur comme administrateur à l'ouverture : il peut purger son journal (et générer un code de partage). **Limite** : un tableau d'avant la 1.4 qui a gardé son code de partage s'ouvre connecté et n'a pas d'administrateur : personne ne peut y purger le journal.

#### Garde de réception (rôles)

Quand une modification arrive d'un autre poste, la garde la **révoque** si le rôle de son auteur ne l'autorise pas (un visiteur ne modifie rien ; un éditeur ne change ni le partage ni les rôles). Elle couvre les fiches, les liens, les commentaires, le titre et les réglages de partage, les rôles, les types personnalisés et le journal. Elle ne couvre pas la racine `files` (données des images, adressées par contenu), toujours acceptée. Avant la 2.0, elle ne jugeait en production aucune modification reçue, car elle regardait le mauvais objet d'origine (le `Room` de y-webrtc, pas le fournisseur) ; depuis la 2.0, elle le fait. C'est une défense en profondeur, pas une frontière de sécurité.

- **Seulement entre postes 2.0.** Une copie locale peut être modifiée, et la garde n'agit que si un poste 2.0 a le tableau ouvert.
- **Les modifications à plusieurs auteurs ne sont jamais jugées** (synchro initiale, historique). Une écriture interdite qui arrive mêlée à d'autres passe. Un client modifié passe donc **en un coup**, en joignant à son écriture la structure d'un clientID fantôme, ou en annonçant un `user.id` usurpé dans l'awareness.
- **Awareness usurpée.** y-webrtc applique un message d'awareness sans vérifier qui l'envoie. Un client modifié peut faire passer un éditeur pour un visiteur chez les autres postes, et cette usurpation peut durer après son départ (y-protocols). Il peut aussi faire annuler partout une modification légitime, celle de l'administrateur comprise (au plus 3 fois par auteur et par poste). La garde n'empêche pas l'usurpation elle-même.
- **Au plus 3 révocations par auteur.** Chaque poste révoque **au plus 3 fois un même auteur** (clientID), quelle que soit la cible, par installation de la garde. Aucune boucle de révocations sans fin n'est possible, quelle qu'en soit la cause (vues divergentes des rôles, awareness usurpée, poste sans identifiant). **Le prix** : un client modifié obstiné passe au 4e essai, et la 4e écriture d'un éditeur rétrogradé dont l'interface est en retard est acceptée. Un glissement de fiche en cours au moment d'une rétrogradation garde en général sa dernière position. Quand les postes divergent, le plafond les fait converger, et l'écriture interdite peut alors l'emporter partout, celle de l'administrateur comprise.
- **Les postes visiteurs** ne jugent que les clés de partage et les rôles (sinon leurs révocations, qui sont des écritures de visiteur, se répondraient entre visiteurs). Sans éditeur ni administrateur en ligne, la copie d'un visiteur garde donc une écriture de fiche faite par un client modifié, jusqu'à ce qu'un éditeur ou l'administrateur la reçoive **seule** (mêlée à une synchro à plusieurs auteurs, elle n'est jamais jugée).
- **Politique inconnue.** La garde n'est permissive que si le document n'a **jamais** eu de clé `adminId`. Effacer `adminId` (suppression seule, n°144 de DECISIONS.md) puis se déclarer administrateur chez un poste qui rouvre le tableau ne marche plus. Limite : un arrivant au document vide reste permissif jusqu'à la première clé `adminId` reçue.
- Réécrire un rôle, `adminId` ou la clé de purge avec un `Y.Text` ou un `Y.Map` de même JSON n'échappe plus au jugement.
- **Restaurations du journal.** Une suppression refusée d'une entrée du journal est réparée par une copie insérée : au plus 3 restaurations par entrée et par poste. Une copie fausse de même `id` peut être insérée : elle n'efface pas l'originale, et les deux sont montrées « en conflit ». Une purge forgée dans une modification à plusieurs auteurs (qui monte l'époque) n'est pas révoquée.

### Journal local des erreurs (depuis la 2.0)

Les erreurs sont écrites dans `logs/renderer-errors.log`, dans le dossier de données de COSINT (celles du processus principal aussi), avec une rotation vers `renderer-errors.1.log` : 2 Mo au plus. Les entrées de plus de 30 jours sont effacées au démarrage. Le journal n'est envoyé nulle part. Textes entre guillemets, chemins de fichiers, adresses e-mail, web et IPv4 sont masqués avant l'écriture, et dans ce que copie **Copier le détail** sur l'écran d'erreur. Le masquage ne reconnaît pas tout (un texte écrit sans guillemets passe) : relisez avant de le joindre à un signalement.
