#!/usr/bin/env bash
# appimage:linux — builds Melon-<version>-<arch>.AppImage from the release tarball. The squashfs is made on the Linux test
# machine (mksquashfs isn't on a Mac; `sudo apt install squashfs-tools` there), then joined to the AppImage runtime
# (vendored in packaging/linux/appimage, sha256 in runtime.sha256):
#   tooling/linux/appimage.sh <melon-…-linux-<arch>.tar.gz> <arm64|x64> <out.AppImage>
# MELON_MKSQUASHFS=<path> builds on this machine instead, with a local mksquashfs.
source "$(dirname "$0")/common.sh"
[ $# -eq 3 ] && [ -f "$1" ] || die "usage: appimage.sh <tarball> <arm64|x64> <out.AppImage>"
TAR="$1"; ARCH="$2"; OUT="$3"
case "$ARCH" in arm64) RT=runtime-aarch64 ;; x64) RT=runtime-x86_64 ;; *) die "arch must be arm64 or x64" ;; esac
SRC="$(cd "$(dirname "$0")/../../packaging/linux/appimage" && pwd)"
(cd "$SRC" && grep " $RT\$" runtime.sha256 | shasum -a 256 -c - >/dev/null) || die "$RT doesn't match runtime.sha256"
W=melon-appimage-build

build() { # the steps, run in the work folder (here or over ssh): AppDir from the tarball, then the squashfs
  cat <<'STEPS'
set -e
rm -rf AppDir app.sqfs && mkdir -p AppDir/opt
tar -xzf melon.tar.gz -C AppDir/opt
rm -f AppDir/opt/melon/install.sh
install -m755 src/AppRun AppDir/AppRun
install -m644 src/melon.desktop AppDir/melon.desktop
cp AppDir/opt/melon/shell_ui/appicon.png AppDir/melon.png
ln -sf melon.png AppDir/.DirIcon
mksquashfs AppDir app.sqfs -root-owned -noappend -comp zstd -Xcompression-level 12 -quiet
STEPS
}

if [ -n "${MELON_MKSQUASHFS:-}" ]; then
  rm -rf "$W"; mkdir -p "$W/src"; cp "$SRC"/* "$W/src/"; cp "$TAR" "$W/melon.tar.gz"
  (cd "$W" && PATH="$(dirname "$MELON_MKSQUASHFS"):$PATH" bash -c "$(build)")
  SQ="$W/app.sqfs"
else
  lin_ssh "rm -rf ~/$W && mkdir -p ~/$W"
  lin_rsync -a "$SRC/" "$(lin_target):$W/src/"
  lin_rsync -a "$TAR" "$(lin_target):$W/melon.tar.gz"
  lin_ssh "cd ~/$W && $(build | tr '\n' ';' | sed 's/;;*/;/g')"
  mkdir -p "$(dirname "$OUT")"
  lin_rsync -a "$(lin_target):$W/app.sqfs" "$OUT.sqfs"
  lin_ssh "rm -rf ~/$W"
  SQ="$OUT.sqfs"
fi
cat "$SRC/$RT" "$SQ" > "$OUT"; chmod 755 "$OUT"; rm -f "$SQ"
echo "$OUT"
