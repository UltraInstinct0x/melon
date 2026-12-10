# Feature matrix: macOS, Windows, Linux

State of `main` on 2026-12-09. Details behind the Windows and Linux cells: `docs/WINDOWS-PARITY.md` and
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
| Tab memory (sleep, Memory Saver, freezing, discard) | ✅¹ | ◐ | ◐ | W/L: Unload Tab, pinned sleep and Chrome's Memory Saver switch; discard behaviour not checked |
| Sidebar: layout, drag and drop, hide, float at the left edge | ✅¹ | ✅ | ✅ | |
| Sidebar: multi-select | ✅¹ | ◐ | ◐ | W/L: select and drag; no bulk context menu |
| Address bar in the sidebar | ✅¹ | ◐ | ◐ | W/L: a lone page does not run to the top edge; split panes have no small labels |
| Splits (2-D grid, header drag, resize, persistence) | ✅¹ | ✅ | ✅ | W: header drag and split-row drag were not re-driven in the latest passes |
| Command bar, search engines, tab-to-search | ✅¹ | ✅ | ✅ | |
| Multiple windows, private windows | ✅¹ | ✅ | ✅ | |
| Little Melon (peek, open as tab, links from other apps) | ✅¹ | ✅ | ✅ | |
| Little Melon for tools | ✅¹ | ❌ | ❌ | Not built |
| Quick Ask | ✅¹ | ◐ | ◐ | W/L: opens the provider in Little Melon; no answer window with its own header |
| Keyboard shortcuts, editable, website priority | ✅¹ | ✅ | ✅ | |
| Find in page, zoom, print, view source, Reader Mode | ✅¹ | ✅ | 🟡 | L: Reader Mode not driven |
| DevTools docked (all sides and own window) | ✅¹ | ✅ | ✅ | |
| Start page | ✅¹ | ◐ | ◐ | W/L: recent sites come from tabs and archive, not history; no cloud messages |
| Copy Link / as Markdown | ✅¹ | ◐ | ◐ | W/L: tracking parameters are not stripped |

## Spaces and appearance

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Spaces: create, edit, icons, colours, switcher, reorder, move tabs | ✅¹ | ✅ | ✅ | L: reordering by dragging a switcher tile was not driven |
| Space folder | ✅¹ | ◐ | ◐ | W/L: the path is typed; no folder picker |
| Per-Space profiles (cookies, extensions) | ✅¹ | ✅ | ✅ | |
| Noise look: space colour and grain | ✅¹ | ✅ | ✅ | |
| Glass look | ✅¹ | 🟡 | ◐ | W: system acrylic/Mica; the VM cannot blur, so the blur is unseen. L: GNOME shows the desktop unblurred or a blurred copy of the wallpaper; KDE X11 blur never run on Plasma; KDE Wayland blur not requested |
| Light and dark Spaces | ✅¹ | ✅ | ✅ | |

## Page features

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Screenshots (area, view, full page, window) and Studio | ✅¹ | ✅ | ✅ | |
| Screen recording (tab, window, display) and Video Studio | ✅¹ | ✅ | ✅ | |
| Recording with system audio | ✅¹ | ✅ | ◐ | L: a tab recording takes the whole system output |
| Camera bubble and microphone | ✅¹ | 🟡 | 🟡 | W: no camera in the VM. L: fake camera only |
| Downloads: silent save, popover, row menu, taskbar progress | ✅¹ | ◐ | ◐ | W/L: no file thumbnails; drag-out not verified; some Mac row actions missing |
| Passwords: save banner and manager (Chrome's engine) | ✅¹ | ✅ | ✅ | |
| Autofill: addresses and cards, suggestion list | ✅¹ | 🟡 | 🟡 | W/L: the suggestion dropdown is unverified |
| macOS AutoFill (Passwords, Contacts) into web forms | 🟡 | — | — | M: picking an entry and the page filling is not verified |
| Passkeys: USB/NFC security keys | 🟡 | 🟡 | 🟡 | Chromium's stack; no key used in testing |
| Passkeys: Touch ID, iCloud Keychain, Windows Hello | ❌ | 🟡 | ❌ | M: needs an Apple entitlement the builds do not have. W: Chromium's Windows Hello path, never tried |
| iCloud Passwords extension | ❌ | ❌ | — | M: Apple rejects the browser without the entitlement. W: never tried; Apple does not list Melon |
| Extensions: install, popup, side panel, commands | ✅¹ | ✅ | ✅ | W: popup and side panel not re-driven in the latest passes |
| Extensions: pin to toolbar, manage popover | ✅¹ | ✅ | ✅ | W/L: pin and unpin, toolbar buttons, Enabled, Options, Remove from the tile and button menus, as macOS; developer mode on, so unpacked extensions stay enabled. Options and Remove not re-driven |
| Ad and tracker blocking, per-site exceptions | ✅¹ | ✅ | ✅ | W/L: tested with a local list entry and a per-site exception; the downloaded lists were not re-checked |
| Safe Browsing: Melon's local list | ✅¹ | ✅ | ✅ | W/L: block page, Back to safety and Visit anyway tested with a local list entry |
| Safe Browsing: Google's lists | 🟡 | 🟡 | 🟡 | All: only with a Google API key (`MELON_SAFE_BROWSING_KEY` at build; Windows/Linux keep it in `safebrowsing.key` beside the program). No key exists yet; W/L tested end to end against a local fake of the service |
| Page translation | ✅¹ | ✅ | ✅ | All: Google Translate, off until turned on (page text goes to Google when translated). Menu, shortcut (Ctrl+Alt+T; Linux Ctrl+Alt+Shift+T), page context menu, offer card |
| Picture in Picture, auto PiP | ✅¹ | ✅ | ✅ | |
| Now Playing card, tab audio and mute | ✅¹ | ◐ | ◐ | W/L: simpler media card |
| Cast to TVs | 🟡 | 🟡 | 🟡 | No Cast device tested |
| Protected video (Widevine) | 🟡 | ✅ | ✅ | All: Google's module taken from an installed Google Chrome. W/L: ARM64 DRM test stream played with Chrome's module supplied by `MELON_WIDEVINE_DIR`; finding an installed Chrome, x64 and services that require a verified browser are untested |
| Permission prompts, per-site controls, page dialogs, leave-page warning | ✅¹ | ✅ | ✅ | L: camera and microphone prompts not seen (no devices) |
| Web notifications | ✅¹ | ✅ | ✅ | |
| Device choosers (USB, serial, HID), screen share picker | 🟡 | 🟡 | 🟡 | No devices tested |
| History and bookmarks pages | ✅¹ | ◐ | ◐ | W/L: Chrome's own pages instead of Melon's |
| Import from other browsers | ✅¹ | 🟡 | ◐ | W: import screen not driven on current code for Chrome-family browsers. L: driven; Firefox partial, cookies not imported |
| Install site as app | ✅¹ | 🟡 | 🟡 | |

## Tools and agents

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Terminal, Editor, Files | ✅¹ | ✅ | ✅ | |
| Git | ✅¹ | 🟡 | ✅ | W: the VM has no Git installed |
| Agents (Claude, Codex): tabs, badges, approvals | ✅¹ | 🟡 | 🟡 | W/L: panes open and report status; no agent turn was run (not installed on the VMs) |
| Notes, Tasks, Search, Activity, other tools | ✅¹ | 🟡 | 🟡 | W/L: shared web tools; not exercised one by one |
| Tool context menus | ✅¹ | 🟡 | 🟡 | |

## Remote, account and sync

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| Remote SSH Space (host check, password, runtime install, folder browser) | ✅¹ | ✅ | 🟡 | L: not driven with Linux as the client |
| Adding a server over SSH in Connections | ✅¹ | 🟡 | 🟡 | W/L: not live-tested since the host-key confirmation fix |
| Melon Server: pairing, approval, authorized devices, revoke | ✅¹ | ✅ | ✅ | |
| Routes: Quick Tunnel | ✅¹ | ✅ | ◐ | L: connects as a client; hosting a tunnel was blocked by the VM's network |
| Routes: direct / LAN | ✅¹ | 🟡 | 🟡 | W/L: only through a relay between the two VMs, never on a real LAN |
| Server and remote runtime updates | ✅¹ | 🟡 | 🟡 | |
| Account sign-in by emailed code | ✅¹ | ✅ | ✅ | |
| Encrypted-sync vault: set up, approve a device, recovery key | ✅¹ | ◐ | ◐ | W/L: no reset sheet, and no system notification when a device asks to join (card in the window only) |
| Sync: Spaces, tabs, Favorites, pinned, folders, splits, tool tabs, order, looks | ✅ | ✅ | ✅ | Tested 2026-12-10 between test copies of all three on a local cloud. A tab on screen on another device moves there once you switch away. M: other computers' tool tabs are not shown, and a new Space syncs once its Sync switch is on. W/L: only the primary window syncs. Installed apps need new builds |
| Sync: a Space's "Own profile" setting | 🟡 | 🟡 | 🟡 | Part of the Space record. Unit-tested; W/L also checked live (setting only, not a reopened page's cookies). M: pages already loaded keep their profile until reopened |
| Sync: history | ✅¹ | ✅ | ✅ | |
| Sync: passwords | ✅¹ | ✅ | ✅ | Default-profile passwords reach every device since the latest fix; that case was not re-driven live |
| Sync: extensions | ✅¹ | ◐ | ✅ | W: one unexplained removal of a synced extension record, not reproduced |
| Sync: bookmarks, cookies, settings | — | — | — | Not synced on any platform (Favorites are tabs) |
| Space shared across devices (location, hosting computer, copies) | ✅¹ | 🟡 | 🟡 | W/L: sharing and approval cards are newer than the last two-machine run |

## App and distribution

| Feature | macOS | Windows | Linux | Notes |
|---|---|---|---|---|
| First-run guide, Settings, day-one check-in | ✅¹ | ✅ | ✅ | W/L: day-one check-in not driven |
| Default browser, links from other apps | ✅¹ | 🟡 | 🟡 | W/L: opening links works; making Melon the default was not driven |
| Dock / taskbar badge and download progress | ✅¹ | ✅ | 🟡 | L: signals seen on D-Bus; no dock shown them |
| Menu-bar / tray icon | — | — | — | None by design |
| Self-update | ✅¹ | 🟡 | ✅ | W: not run end to end. L: tarball only; a .deb install is told to use apt |
| Crash capture and notice | ✅¹ | ◐ | ◐ | W/L: a crash note, not a full minidump; L: notice not seen on screen |
| Hang watchdog | ✅¹ | 🟡 | 🟡 | W/L: hung page and UI renderer paths not driven |
| Report a Problem / Request a Feature | ✅¹ | 🟡 | 🟡 | |
| Opt-in telemetry | ✅¹ | ✅ | ✅ | |
| Accessibility (keyboard rows, labels, reduced motion) | ✅¹ | ◐ | ◐ | W/L: no row navigation; not tried with a screen reader |
| Packaging | ✅¹ | ◐ | ◐ | M: DMG and zip. W: zip with `install.ps1`, no installer. L: `.deb` and tarball; never installed on a clean machine |
| Code signing / notarization | ✅¹ | ❌ | ❌ | Nothing is signed on Windows or Linux (Windows warns on download) |
| Architecture: arm64 | ✅¹ | ✅ | ✅ | |
| Architecture: x64 | ❌ | ❌ | ❌ | M and W/L: no x64 builds are produced. W: earlier x64 work, not rebuilt |
