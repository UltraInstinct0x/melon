#!/bin/bash
# Renders the six App Store images (2752x2064, iPad 13" landscape) to assets/promo/appstore-ipad-<n>.png with headless Chrome.
# Needs tooling/promo/captures/ipad/<n>.png (iPad Pro 13" simulator captures, demo mode) and the thumb-*.png wallpapers.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; OUT="$DIR/../../assets/promo"; mkdir -p "$OUT"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
for n in "${@:-1 2 3 4 5 6}"; do
  for k in $n; do
    "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=2752,2064 \
      --virtual-time-budget=15000 --screenshot="$OUT/appstore-ipad-$k.png" "file://$DIR/appstore-ipad.html#$k" >/dev/null 2>&1
  done
done
ls -1 "$OUT"/appstore-ipad-*.png
