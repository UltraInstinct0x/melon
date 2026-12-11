# Feature matrix: macOS, Windows, Linux

State of `main` on 2026-12-11. Details behind the Windows and Linux cells: `docs/WINDOWS-PARITY.md` and
`docs/LINUX-PARITY.md` (older rows there can lag behind the code).

| Mark | Meaning |
|---|---|
| ✅ | implemented and tested |
| 🟡 | implemented, not (fully) tested live |
| ◐ | partial |
| ❌ | missing |
| — | not applicable |

How to read the evidence:

- **macOS** ¹: long released and in daily use; not re-tested this week.
- **Windows and Linux**: tested on ARM64 virtual machines only (Windows 11; Ubuntu 24.04 GNOME Wayland). No real
  hardware, camera, microphone or Cast device. Shared UI that was driven on only one of the two is 🟡 on the other.
- Notes: `M` macOS, `W` Windows, `L` Linux.

## Browsing, tabs and window

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Chromium browsing, tabs, reopen closed, MRU switcher, session and lazy restore | ✅¹ | ✅ | ✅ | |
| Pinned tabs, Favorites, nested folders, archive and auto-archive | ✅¹ | ✅ | ✅ | |
| Tab memory (sleep, Memory Saver, freezing, discard) | ✅¹ | ✅ | ✅ | W/L: Memory Saver on by default; discard and reload in place checked; a hidden or background tab counts as hidden. A pinned tab's return to its page checked on L. Freezing is switched on but was not watched happen |
| Sidebar: layout, drag and drop, hide, float at the left edge | ✅¹ | ✅ | ✅ | The floating sidebar's edge resizes it too. W: resizing it not driven |
| Sidebar: multi-select | ✅¹ | ✅ | ✅ | |
| Address bar in the sidebar | ✅¹ | ✅ | ✅ | Driven on W and L (dark and light, narrow 210px, floating sidebar, split panes, left-hand window buttons on L pushed one row down): downloads button in the top strip, load fill contained in the field, left-aligned host with its glyph, Split View button. A lone page still runs up to a thin strip kept for the window buttons (on the right, over the page; the Mac has its traffic lights over the sidebar). Pinned extension buttons not tried with a real extension (the test extension would not load on L) |
| Splits (2-D grid, header drag, resize, persistence) | ✅¹ | ✅ | ✅ | W: header drag and split-row drag were not re-driven in the latest passes |
| Command bar, search engines, tab-to-search | ✅¹ | ✅ | ✅ | |
| Multiple windows, private windows | ✅¹ | ✅ | ✅ | |
| Little Melon (peek, open as tab, links from other apps) | ✅¹ | ✅ | ✅ | |
| Little Melon for tools | ✅¹ | ✅ | ✅ | W: Shift in the command bar checked; modified clicks inside a tool driven on L |
| Quick Ask | ✅¹ | 🟡 | ✅ | W/L: the answer card with its own header |
| Keyboard shortcuts, editable, website priority | ✅¹ | ✅ | ✅ | |
| Find in page, zoom, print, view source, Reader Mode | ✅¹ | ✅ | ✅ | L: Reader Mode works; on all three platforms it takes the whole body rather than the article |
| DevTools docked (all sides and own window) | ✅¹ | ✅ | ✅ | |
| Start page | ✅¹ | 🟡 | ✅ | W/L: recent sites from history. Cloud messages in official builds only, driven with sample messages |
| Copy Link / as Markdown | ✅¹ | ✅ | ✅ | W/L: tracking parameters are stripped, from the page menu and Little Melon too |

## Spaces and appearance

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Spaces: create, edit, icons, colours, switcher, reorder, move tabs | ✅¹ | ✅ | ✅ | L: reordering by dragging a switcher tile was not driven |
| Space folder | ✅¹ | ✅ | ✅ | W/L: the Mac's folder browser (places, drives, path bar) and the system chooser. As on the Mac, a Space is moved to another computer only from that computer |
| Per-Space profiles (cookies, extensions) | ✅¹ | ✅ | ✅ | |
| Noise look: space colour and grain | ✅¹ | ✅ | ✅ | |
| Glass look | ✅¹ | 🟡 | ◐ | W: system acrylic/Mica; the VM cannot blur, so the blur is unseen. L: GNOME shows the desktop unblurred or a blurred copy of the wallpaper; KDE X11 blur never run on Plasma; KDE Wayland blur not requested |
| Light and dark Spaces | ✅¹ | ✅ | ✅ | Tools follow the Space's background, and open ones change with it |

## Page features

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Screenshots (area, view, full page, window) and Studio | ✅¹ | ✅ | ✅ | |
| Screen recording (tab, window, display) and Video Studio | ✅¹ | ✅ | ✅ | |
| Recording with system audio | ✅¹ | ✅ | ✅ | L: a tab recording takes that tab's sound alone |
| Camera bubble and microphone | ✅¹ | 🟡 | 🟡 | W/L: fake devices only (prompt, live tracks); no camera in the VMs |
| Downloads: silent save, popover, row menu, taskbar progress | ✅¹ | ◐ | ◐ | W/L driven: thumbnails, pause, resume, cancel, Show in Folder, Open, Open With, Move to Trash (W: Recycle Bin; L: FreeDesktop trash, was a no-op), taskbar progress (W: bar seen; L: Unity launcher signals only, the dock shows them for `melon.desktop` only); no Quick Look. L: no Share (the desktop has no share portal). W: Share opens Windows' share sheet; Open With opens in front of the window. Drag-out of a row onto another program was not confirmed on either (real mouse drag could not be driven reliably while other workers used the desktop) |
| Passwords: save banner and manager (Chrome's engine) | ✅¹ | ✅ | ✅ | |
| Autofill: addresses and cards, suggestion list | ✅¹ | ✅ | ✅ | W/L: an address saved from a form and offered in the dropdown; cards not driven |
| macOS AutoFill (Passwords, Contacts) into web forms | 🟡 | — | — | M: picking an entry and the page filling is not verified |
| Passkeys: USB/NFC security keys | 🟡 | 🟡 | 🟡 | Chromium's stack; no key used. W: the Windows Security dialog appears and cancels cleanly. L: register and sign in with DevTools' virtual authenticator |
| Passkeys: Touch ID, iCloud Keychain, Windows Hello | ❌ | 🟡 | ❌ | M: needs an Apple entitlement the builds do not have. W: Chromium's Windows Hello path, never tried |
| iCloud Passwords extension | ❌ | ❌ | — | M: Apple rejects the browser without the entitlement. W: never tried; Apple does not list Melon |
| Extensions: install, popup, side panel, commands | ✅¹ | ✅ | ✅ | L: popup and side panel re-driven |
| Extensions: pin to toolbar, manage popover | ✅¹ | ✅ | ✅ | W/L: pin and unpin, toolbar buttons, Enabled, Options, Remove from the tile and button menus, as macOS; developer mode on, so unpacked extensions stay enabled. Options and Remove not re-driven |
| Ad and tracker blocking, per-site exceptions | ✅¹ | ✅ | ✅ | W/L: tested with a local list entry and a per-site exception; the downloaded lists were not re-checked |
| Safe Browsing: Melon's local list | ✅¹ | ✅ | ✅ | W/L: block page, Back to safety and Visit anyway tested with a local list entry |
| Safe Browsing: Google's lists | 🟡 | 🟡 | 🟡 | All: only with a Google API key (`MELON_SAFE_BROWSING_KEY` at build; Windows/Linux keep it in `safebrowsing.key` beside the program). No key exists yet; W/L tested end to end against a local fake of the service |
| Page translation | ✅¹ | ✅ | ✅ | All: Google Translate, off until turned on (page text goes to Google when translated). Menu, shortcut (Ctrl+Alt+T; Linux Ctrl+Alt+Shift+T), page context menu, offer card |
| Picture in Picture, auto PiP | ✅¹ | ✅ | ✅ | |
| Now Playing card, tab audio and mute | ✅¹ | 🟡 | ✅ | W/L: the Mac's card |
| Cast to TVs | 🟡 | 🟡 | 🟡 | No Cast device tested |
| Protected video (Widevine) | 🟡 | ✅ | 🟡 | All: Google's module taken from an installed Google Chrome; Windows falls back to Microsoft Edge's copy. W: the installed app used Edge's copy (key session opened). W/L: ARM64 DRM test stream played with Chrome's module supplied by `MELON_WIDEVINE_DIR`. L: needs an installed Google Chrome, which Google does not ship for ARM64. x64 and services that require a verified browser are untested |
| Permission prompts, per-site controls, page dialogs, leave-page warning | ✅¹ | ✅ | ✅ | L: camera and microphone prompts not seen (no devices) |
| Web notifications | ✅¹ | ✅ | ✅ | |
| Device choosers (USB, serial, HID), screen share picker | 🟡 | 🟡 | 🟡 | No devices tested |
| History and bookmarks pages | ✅¹ | ✅ | ✅ | W/L: Melon's History page. The Mac has no bookmarks page; `melon://bookmarks` is Chrome's here |
| Import from other browsers | ✅¹ | ◐ | 🟡 | W/L: Chromium browsers bring bookmarks, history, passwords, cookies and Web Store extensions. W: Chrome's and Edge's app-bound (v20) passwords and cookies cannot be read from outside the browser: they are counted and said; the passwords come over through the browser's own CSV export (the result opens its Passwords page, then Choose the exported file) or the Passwords file tile; cookies mean signing in again. Firefox driven on W with a real Firefox 162 profile (bookmarks and history; its new logins.db is not read by Chrome's importer, so it gets the same export route). The DPAPI key read for v10 passwords never worked on Windows (PowerShell arguments): fixed and driven. L: the new tile, help card and file picker are only compile-checked |
| Install site as app | ✅¹ | ✅ | ✅ | W/L: install, shortcut, uninstall. W: the Start menu folder is named "Chromium Apps" |

## Tools and agents

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Terminal, Editor, Files | ✅¹ | ✅ | ✅ | |
| Git | ✅¹ | ✅ | ✅ | W: driven with Git installed in the VM (missing-Git message, Check again finds a new install, init, stage, commit, history), locally and in an SSH Space |
| Agents (Claude, Codex): tabs, badges, approvals | ✅¹ | 🟡 | ✅ | Run with fake `claude` and codex executables (`tooling/fake-agents`), as no sign-in exists: a full turn with thinking, streamed text, tool cards, Allow and Deny, a per-turn diff, steering, interrupt, an image attached, and a Claude session imported, on both. L also: the tab and Space badges, desktop notifications, and the image picked in GTK's file chooser with the real mouse. W: driven through DevTools; the badges and notifications were not looked at, and a sent image showed as missing until the folder's `C:\` path was understood. A real account's sign-in and a Codex session listing were not run |
| Notes, Tasks, Search, Activity, other tools | ✅¹ | ✅ | ✅ | W/L: Notes, Tasks, Editor, Files, Git, terminal, History, Screenshot (to its editor) and Find File driven; the Search pane of a Space without a folder shows its transcripts-only hint and searches. The Activity pane is not offered on any desktop app (the Mac uses its Task Manager) |
| Tool context menus | ✅¹ | ✅ | ✅ | W/L: the Files, terminal (Clear), Git (Stage), Notes (New Folder) and Tasks (Mark as done) menus, and the address bar's ⋯ menu (Show History), picked with the real mouse. L also the Editor's path menu; the code editor's own right-click menu is Monaco's, not native |

## Remote, account and sync

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Remote SSH Space (host check, password, runtime install, folder browser) | ✅¹ | ✅ | ✅ | L as the client: host check, runtime install, folder browser, terminal, git, a 100 MB upload, reconnect after a dropped and a frozen connection, terminal restored after a restart. Password sign-in was not re-driven on L |
| Adding a server over SSH in Connections | ✅¹ | ✅ | ✅ | W: through a forwarded port |
| Melon Server: pairing, approval, authorized devices, revoke | ✅¹ | ✅ | ✅ | |
| Routes: Quick Tunnel | ✅¹ | ✅ | ✅ | Works on a network with only IPv6 (2026-12-11, checked between the installed Windows and Linux apps). The apps ship `cloudflared`, so hosting no longer needs GitHub (the Windows VM can't reach it). 2026-12-10: Windows→Linux, Linux→Windows and Mac→Linux through the tunnel with direct unreachable, on a local cloud. Installed apps need new builds |
| Routes: direct / LAN | ✅¹ | 🟡 | ✅ | W: listens and shows its addresses, but Windows Firewall blocks it until allowed at its prompt (Connections says so); a connection after allowing was not tested. L: the Mac reached a Linux server directly over the VM network. The two VMs are on separate virtual networks, so not VM to VM, and not on a physical LAN |
| Server and remote runtime updates | ✅¹ | ✅ | ✅ | Over SSH between test builds, without downgrading. A server downloading a published release itself could not be tested (nothing was released) |
| Account sign-in by emailed code | ✅¹ | ✅ | ✅ | |
| Encrypted-sync vault: set up, approve a device, recovery key | ✅¹ | ✅ | ✅ | Driven on a test account against a local cloud: set up with the 24-word key (L, W), a second device asks and is approved (L and W; the card, the Settings row and the matching words), decline then ask again (L), new recovery key, restore with the key, wrong code and wrong words (the cloud's and Melon's own wording, same as the Mac), reset sheet (W, L). A system notification when a device asks to join was missing on L (no D-Bus call at all; fixed, seen as a desktop notification only while the window is minimized or behind, not while it is in front). W: the notification is not checked; the other flows match L, with the layout identical to the Mac |
| Sync: Spaces, tabs, Favorites, pinned, folders, splits, tool tabs, order, looks | ✅ | ✅ | ✅ | Tested 2026-12-10 between test copies of all three on a local cloud. A tab on screen on another device moves there once you switch away. M: other computers' tool tabs are not shown, and a new Space syncs once its Sync switch is on. W/L: only the primary window syncs. Installed apps need new builds |
| Sync: a Space's "Own profile" setting | 🟡 | 🟡 | 🟡 | Part of the Space record. Unit-tested; W/L also checked live (setting only, not a reopened page's cookies). M: pages already loaded keep their profile until reopened |
| Sync: history | ✅¹ | ✅ | ✅ | |
| Sync: passwords | ✅¹ | ✅ | ✅ | Default-profile passwords reach every device since the latest fix; that case was not re-driven live |
| Sync: extensions | ✅¹ | ◐ | ✅ | W: one unexplained removal of a synced extension record, not reproduced |
| Sync: bookmarks, cookies, settings | — | — | — | Not synced on any platform (Favorites are tabs) |
| Space shared across devices (location, hosting computer, copies) | ✅¹ | ✅ | ✅ | 2026-12-10, test copies of all three: a Space that isn't shared says "Not shared" and isn't dialed; turning sharing on or off takes effect without a restart. Only the computer with the folder can switch it on. W/L: approval cards not re-driven |
| Another device can't make a desktop app serve a folder its computer didn't choose | ✅ | ✅ | ✅ | Live against an isolated Mac copy as host: a Linux and a Windows copy browse, read and write the Mac Space folder; the Mac reaches a Linux-hosted Space; git, terminal and worktree paths outside the folder refused; a forged record that names another folder is put back by the Mac within seconds; a Space the host does not share reads "Not shared" with the reason on both sides. Create, update, import and admin calls from a remote device are covered by tests only. Files outside a folder can still be read by a device allowed a terminal (by design). A terminal or agent in a shared Space is a real shell |

## App and distribution

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| First-run guide, Settings, day-one check-in | ✅¹ | ✅ | ✅ | W/L: the check-in shown with `--melon-test-checkin`, its feedback sent to a local cloud |
| Default browser, links from other apps | ✅¹ | 🟡 | 🟡 | W: the installer and install.ps1 now register Melon (ProgIds, StartMenuInternet capabilities, RegisteredApplications) with `--melon-register-browser`; checked in the registry, Windows' Default apps page for Melon shows it, Set default was clicked there (UserChoice flipped, the card then read "Melon is your default browser"), and the registered command opens a URL as a tab in the running Melon. Windows never lets a program write UserChoice (hash), so the card says which browser links open in now, then to press Set default. A link from another process (Start-Process) could not be seen end to end: the VM shows Pick an app for any link even with Edge as default. L: Make Default and the check driven earlier with a private config folder; the browser name in the card is only compile-checked |
| Dock / taskbar badge and download progress | ✅¹ | ✅ | 🟡 | L: signals seen on D-Bus; no dock shown them |
| Menu-bar / tray icon | — | — | — | None by design |
| Self-update | ✅¹ | ✅ | ✅ | W: run end to end from a local feed (download, signature, swap, relaunch with the same arguments). L: tarball only; a .deb install is told to use apt |
| Crash capture and notice | ✅¹ | ✅ | ✅ | W/L: a note with the faulting thread's stack (module + offset), the notice, and a real Crashpad minidump (all threads; Linux ran Crashpad already, Windows needed patch 0003 in `tooling/win/patches`). A forced crash on each VM left the dump, the next start found it, and Report a Problem showed "Crash dump of the last quit" (off by default; sent gzipped only when turned on, the note goes with the log switch). The send to the server itself was not driven from a VM (the Core test covers the attachments). The Mac sends macOS's own report |
| Hang watchdog | ✅¹ | ✅ | ✅ | W/L: UI thread stall reported (`--melon-test-hang`), hung page shows Page Unresponsive, a hung UI renderer is ended and reloaded |
| Report a Problem / Request a Feature | ✅¹ | ✅ | ✅ | W/L: sent to a local cloud with the window picture and the log |
| Opt-in telemetry | ✅¹ | ✅ | ✅ | |
| Accessibility (keyboard rows, labels, reduced motion) | ✅¹ | ◐ | ◐ | W/L: names and roles read back through Windows UIA and Linux AT-SPI (buttons, address field, tab rows, dialogs); dialogs are now modal with focus moved in, trapped and restored; window buttons are out of the Tab order; command bar is a combobox; forced-colors styling (Windows high contrast; screenshot by emulation, not the real theme); reduced motion follows GTK `enable-animations` (driven on L). Not run with Narrator or Orca (nothing was heard) |
| Packaging | ✅¹ | 🟡 | ✅ | M: DMG and zip. W: zip with `install.ps1`, and an Inno Setup installer (`tooling/win/installer.sh`); install and uninstall driven with a build under a test name, into a clean folder. L: `.deb` (dependencies resolve; not installed, as it would replace the installed copy) and tarball with `install.sh`, installed, run and uninstalled in a clean home |
| Code signing / notarization | ✅¹ | ❌ | ❌ | Nothing is signed on Windows or Linux (Windows warns on download) |
| Architecture: arm64 | ✅¹ | ✅ | ✅ | |
| Architecture: x64 | ❌ | ❌ | ❌ | M and W/L: no x64 builds are produced. W: earlier x64 work, not rebuilt |
