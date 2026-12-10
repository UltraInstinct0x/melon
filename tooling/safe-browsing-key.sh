#!/usr/bin/env bash
# Google Safe Browsing for a Windows/Linux build (as tooling/build-app.sh puts it in the Mac's Info.plist): writes the
# API key beside the program from the environment only. Without MELON_SAFE_BROWSING_KEY the build carries none, and
# Settings doesn't offer Google Safe Browsing.
#   MELON_SAFE_BROWSING_KEY=… tooling/safe-browsing-key.sh <program folder>
set -euo pipefail
BIN="$1"
rm -f "$BIN/safebrowsing.key"
if [ -n "${MELON_SAFE_BROWSING_KEY:-}" ]; then
  printf '%s\n' "$MELON_SAFE_BROWSING_KEY" > "$BIN/safebrowsing.key"
  echo "==> this build offers Google Safe Browsing" >&2
fi
