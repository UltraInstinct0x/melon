#!/bin/sh
# Installs Melon from the unpacked tarball for the current user:
#   ./install.sh [folder]              (default ~/.local/opt/melon); then it is in the application menu and updates itself
#   ./install.sh --uninstall [folder]  removes the program; profiles and data stay
set -e
HERE=$(cd "$(dirname "$0")" && pwd -P)
UNINSTALL=; [ "$1" = "--uninstall" ] && { UNINSTALL=1; shift; }
TARGET="${1:-$HOME/.local/opt/melon}"
case "$TARGET" in /*) ;; *) TARGET="$PWD/$TARGET" ;; esac
case "$TARGET" in *\'*|*\"*) echo "the folder name can't contain quotes" >&2; exit 1 ;; esac
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
ENTRY="$DATA/applications/melon.desktop"
ICON="$DATA/icons/hicolor/512x512/apps/melon.png"
LINK="$HOME/.local/bin/melon"
PROFILE="/etc/apparmor.d/melon-$(id -un)"

# Runs the given shell command as root, or says how to when there is no one to type the password.
as_root() {
  if command -v sudo >/dev/null 2>&1 && { sudo -n true 2>/dev/null || [ -t 0 ]; }; then
    sudo sh -c "$1"
  else
    printf 'Run this once as root:\n  sudo sh -c %s\n' "'$(printf '%s' "$1" | sed "s/'/'\\\\''/g")'"
  fi
}

if [ -n "$UNINSTALL" ]; then
  [ ! -e "$TARGET" ] || [ -x "$TARGET/chrome" ] || { echo "$TARGET is not a Melon folder" >&2; exit 1; }
  # The menu entry and the command are removed only when they are this copy's.
  grep -qsF "Exec=\"$TARGET/chrome\"" "$ENTRY" && rm -f "$ENTRY" "$ICON"
  [ "$(readlink "$LINK" 2>/dev/null)" = "$TARGET/chrome" ] && rm -f "$LINK"
  rm -rf "$TARGET"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$DATA/applications" || true
  if grep -qsF "\"$TARGET/chrome\"" "$PROFILE"; then
    as_root "apparmor_parser -R $PROFILE 2>/dev/null; rm -f $PROFILE"
  fi
  echo "Melon was removed from $TARGET."
  exit 0
fi

[ -x "$HERE/chrome" ] || { echo "run install.sh from the unpacked melon folder" >&2; exit 1; }
if [ "$TARGET" != "$HERE" ]; then
  [ ! -e "$TARGET" ] || [ -x "$TARGET/chrome" ] || [ -z "$(ls -A "$TARGET")" ] || { echo "$TARGET exists and is not a Melon folder" >&2; exit 1; }
  rm -rf "$TARGET"
  mkdir -p "$TARGET"
  cp -a "$HERE/." "$TARGET/"
fi
mkdir -p "$DATA/applications" "$(dirname "$ICON")" "$(dirname "$LINK")"
cat > "$ENTRY" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Melon
GenericName=Web Browser
Comment=The browser built around your projects, on real Chromium
Exec="$TARGET/chrome" %U
Terminal=false
Icon=melon
Categories=Network;WebBrowser;
MimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;
StartupNotify=true
StartupWMClass=melon
Actions=new-window;new-private-window;

[Desktop Action new-window]
Name=New Window
Exec="$TARGET/chrome" --melon-new-window

[Desktop Action new-private-window]
Name=New Private Window
Exec="$TARGET/chrome" --melon-new-private-window
EOF
[ ! -f "$TARGET/shell_ui/appicon.png" ] || cp "$TARGET/shell_ui/appicon.png" "$ICON"
ln -sfn "$TARGET/chrome" "$LINK"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$DATA/applications" || true

# Ubuntu 23.10+ keeps unprivileged user namespaces, which Chromium's sandbox needs, to programs with an AppArmor
# profile. The .deb installs one for /opt/melon; a copy elsewhere needs its own.
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] &&
   ! grep -qsF "\"$TARGET/chrome\"" "$PROFILE"; then
  echo "Melon's sandbox needs an AppArmor profile for $TARGET (once, as root)."
  as_root "printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile melon-$(id -un) \"$TARGET/chrome\" flags=(unconfined) {' '  userns,' '}' > $PROFILE && apparmor_parser -r $PROFILE"
fi
echo "Melon is installed in $TARGET."
