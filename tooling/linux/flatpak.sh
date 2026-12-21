#!/usr/bin/env bash
# flatpak:linux — builds Melon's Flatpak bundle from the release tarball with flatpak-builder, on the Linux test machine
# (flatpak, flatpak-builder, the freedesktop 24.08 Sdk/Platform and org.chromium.Chromium.BaseApp//24.08 installed there, per user):
#   tooling/linux/flatpak.sh <melon-…-linux-<arch>.tar.gz> <arm64|x64> <out.flatpak>
# The program is the tarball's own; the Flatpak adds zypak/cobalt (Chromium's sandbox inside Flatpak), the menu entry and the
# permissions. Updates come from the Flatpak remote, so the app's own updater only points there.
source "$(dirname "$0")/common.sh"
[ $# -eq 3 ] && [ -f "$1" ] || die "usage: flatpak.sh <tarball> <arm64|x64> <out.flatpak>"
TAR="$1"; ARCH="$2"; OUT="$3"
case "$ARCH" in arm64) FPARCH=aarch64 ;; x64) FPARCH=x86_64 ;; *) die "arch must be arm64 or x64" ;; esac
SRC="$(cd "$(dirname "$0")/../../packaging/linux/flatpak" && pwd)"
ID=surf.melon.Melon; W=melon-flatpak-build
VERSION=$(tar -xzOf "$TAR" melon/version.txt | tr -d ' \r\n')
lin_ssh "rm -rf ~/$W && mkdir -p ~/$W"
lin_rsync -a "$SRC/" "$(lin_target):$W/"
lin_rsync -a "$TAR" "$(lin_target):$W/melon.tar.gz"
lin_ssh "set -e; cd ~/$W
sed -i -e 's/VERSION/$VERSION/' -e \"s/DATE/\$(date +%F)/\" $ID.metainfo.xml
flatpak-builder --user --force-clean --arch=$FPARCH --disable-rofiles-fuse --repo=repo build $ID.yml
flatpak build-bundle --arch=$FPARCH repo $ID.flatpak $ID"
lin_rsync -a "$(lin_target):$W/$ID.flatpak" "$OUT"
echo "$OUT"
