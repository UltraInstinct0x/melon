#!/usr/bin/env bash
# The Intel (x64) engine, cross-built on this Apple Silicon Mac in its own GN out folder (out/DefaultX64) of the same
# patched tree the arm64 build uses: Chromium cross-compiles x86_64 Macs from arm64 hosts (host tools stay arm64).
# Needs ./build/25-configure.sh to have run (the arm64 args.gn, gn and bindgen are reused). Idempotent.
#   ./build/26-configure-x64.sh && MELON_OUT_NAME=DefaultX64 ninja -C out/DefaultX64 chrome ... (see 36-build-x64.sh)
set -euxo pipefail
cd "$(dirname "$0")/.."
export MELON_OUT_NAME=DefaultX64
source ./build/_common.sh
require_python
raise_limits
ARM="$SRC/out/Default"
[ -f "$ARM/args.gn" ] && [ -x "$ARM/gn" ] || { echo "Run ./build/25-configure.sh first (the arm64 configuration)."; exit 1; }
mkdir -p "$OUT"
# The same arguments, for the Intel target and this folder (the SDK and Metal toolchain links are per out folder).
sed -e 's/^target_cpu *= *.*/target_cpu = "x64"/' -e "s#//out/Default/#//out/$OUT_NAME/#g" -e "s#$ARM/#$OUT/#g" "$ARM/args.gn" > "$OUT/args.gn"
mkdir -p "$OUT/sdk"
[ -e "$OUT/sdk/xcode_links" ] || cp -a "$ARM/sdk/xcode_links" "$OUT/sdk/xcode_links"
[ -e "$OUT/metal-toolchain" ] || cp -a "$ARM/metal-toolchain" "$OUT/metal-toolchain"
# The x86_64 Rust std (the toolchain itself is the arm64 host's).
( cd "$HM" && ./retrieve_and_unpack_resource.py -p x86_64 )
cd "$SRC"
"$ARM/gn" gen "out/$OUT_NAME" --fail-on-unused-args
echo "==> Configured out/$OUT_NAME (x64)"
