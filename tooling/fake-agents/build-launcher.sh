#!/usr/bin/env bash
# Cross-builds launcher.exe (Windows arm64) with the Windows checkout's clang-cl, lld-link and toolchain:
#   tooling/fake-agents/build-launcher.sh [out.exe]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="${MELON_WIN_ROOT:-/Volumes/ExternalSSD/chromium-win}/src"
bin="$src/third_party/llvm-build/Release+Asserts/bin"
sysroot="$(ls -d "$src"/third_party/depot_tools/win_toolchain/vs_files/*/ | head -1)"
out="${1:-$here/launcher.exe}"
obj="$(mktemp -t fake-launcher).obj"
"$bin/clang-cl" --target=arm64-pc-windows-msvc -O1 /winsysroot"$sysroot" /c "$here/launcher.c" /Fo"$obj"
"$bin/lld-link" /winsysroot:"$sysroot" /machine:arm64 /subsystem:console /out:"$out" "$obj" kernel32.lib
rm -f "$obj"
echo "$out"
