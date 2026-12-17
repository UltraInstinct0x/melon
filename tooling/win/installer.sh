#!/usr/bin/env bash
# Melon's Windows installer, from the zip package.sh made. Inno Setup runs on the test machine (install it there with
# `winget install JRSoftware.InnoSetup`).
#   tooling/win/package.sh && tooling/win/installer.sh      -> Melon-Setup-<arch>.exe beside the zip (signed for an official build or with MELON_WIN_SIGN=1; the uninstaller is not)
source "$(dirname "$0")/common.sh"
OUTDIR="${MELON_PACKAGE_OUT:-$REPO/dist}"; ZIP="$OUTDIR/Melon-win-$ARCH.zip"
[ -f "$ZIP" ] || die "no $ZIP (run package.sh first)"
VERSION=$(unzip -p "$ZIP" "Melon-win-$ARCH/Melon/version.txt" | tr -d ' \r\n')
ISARCH=arm64; [ "$ARCH" = x64 ] && ISARCH=x64compatible
W='$env:USERPROFILE\melon-installer'
HOME_ON_WIN=$(win_ps "New-Item -ItemType Directory -Force $W | Out-Null; (Resolve-Path $W).Path.Replace('\\','/')" | tr -d '\r' | tail -1)
win_scp "$ZIP" "$MELON_WIN_HOST:$HOME_ON_WIN/package.zip"
win_scp "$WIN_TOOLS/melon.iss" "$MELON_WIN_HOST:$HOME_ON_WIN/melon.iss"
win_ps "\$ErrorActionPreference = 'Stop'
Remove-Item -Recurse -Force $W\\unzipped -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $W\\unzipped | Out-Null
tar -xf $W\\package.zip -C $W\\unzipped
\$iscc = @(\"\$env:LOCALAPPDATA\\Programs\\Inno Setup 6\\ISCC.exe\", \"\${env:ProgramFiles(x86)}\\Inno Setup 6\\ISCC.exe\") | Where-Object { Test-Path \$_ } | Select-Object -First 1
if (-not \$iscc) { throw 'Inno Setup 6 is not installed on this machine' }
& \$iscc /Qp \"/DSource=$W\\unzipped\\Melon-win-$ARCH\\Melon\" /DVersion=$VERSION /DArch=$ISARCH \"/O$W\" $W\\melon.iss
if (\$LASTEXITCODE) { throw \"ISCC failed (\$LASTEXITCODE)\" }
Remove-Item -Recurse -Force $W\\unzipped, $W\\package.zip"
win_scp "$MELON_WIN_HOST:$HOME_ON_WIN/Melon-Setup.exe" "$OUTDIR/Melon-Setup-$ARCH.exe"
{ { [ "${MELON_OFFICIAL:-0}" != "1" ] || [ "${MELON_WIN_SELF_BUILD:-0}" = "1" ]; } && [ "${MELON_WIN_SIGN:-0}" != "1" ]; } || "$WIN_TOOLS/sign.sh" --file "$OUTDIR/Melon-Setup-$ARCH.exe" >&2
echo "$OUTDIR/Melon-Setup-$ARCH.exe"
