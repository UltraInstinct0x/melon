#!/bin/bash
# Renders the six App Store images for iPad 13" with headless Chrome, in both orientations:
#   assets/promo/appstore-ipad-<n>.png (landscape, 2752x2064) and assets/promo/appstore-ipad-portrait-<n>.png (portrait, 2064x2752).
# Needs captures/ipad/<n>.png and captures/ipad-portrait/<n>.png (simulator captures, demo mode; see README.md) and the wallpapers.
# Pass slide numbers to render only those: appstore-ipad.sh 2 5
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; OUT="$DIR/../../assets/promo"; mkdir -p "$OUT"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
render() { # hash size name
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size="$2" \
    --virtual-time-budget=15000 --screenshot="$OUT/$3.png" "file://$DIR/appstore-ipad.html#$1" >/dev/null 2>&1
}
[ $# -gt 0 ] || set -- 1 2 3 4 5 6
for k in "$@"; do
  render "$k" 2752,2064 "appstore-ipad-$k"
  render "${k}p" 2064,2752 "appstore-ipad-portrait-$k"
done
ls -1 "$OUT"/appstore-ipad-*.png
