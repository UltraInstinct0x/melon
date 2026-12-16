#!/usr/bin/env bash
# Authenticode-sign a Windows program folder (or single files) with Azure Artifact Signing, from macOS or Linux, using jsign.
#   MELON_WIN_SIGN_CREDENTIALS=<json> tooling/win/sign.sh <folder or file>...
# The JSON holds tenantId, clientId, clientSecret, endpoint, account and certificateProfile. It stays outside the repository.
# Programs, libraries, Node addons and PowerShell scripts that carry no signature yet are signed and timestamped; files
# their own publisher already signed (node.exe, for one) are left as they are. Needs Java 11 or later.
set -euo pipefail
die() { echo "error: $*" >&2; exit 1; }
CREDS="${MELON_WIN_SIGN_CREDENTIALS:-}"
[ -f "$CREDS" ] || die "set MELON_WIN_SIGN_CREDENTIALS to the signing credentials file"
[ $# -gt 0 ] || die "usage: sign.sh <folder or file>..."
command -v java >/dev/null || die "Java is needed to run jsign"

JSIGN_VERSION=7.7
JSIGN_SHA256=61045bff112a523422fc0a8aa90b45c3606666608ad07b180809adc25dea4db1
CACHE="${MELON_TOOL_CACHE:-$HOME/.cache/melon-tools}"
JAR="$CACHE/jsign-$JSIGN_VERSION.jar"
if [ ! -f "$JAR" ]; then
  mkdir -p "$CACHE"
  curl -fsSL -o "$JAR.part" "https://github.com/ebourg/jsign/releases/download/$JSIGN_VERSION/jsign-$JSIGN_VERSION.jar"
  mv "$JAR.part" "$JAR"
fi
[ "$(shasum -a 256 "$JAR" | cut -d' ' -f1)" = "$JSIGN_SHA256" ] || die "$JAR is not the pinned jsign $JSIGN_VERSION"

LIST="$(mktemp -t melon-sign)"
trap 'rm -f "$LIST"' EXIT
# The files to sign, one per line: PE files with an empty certificate table, and scripts without a signature block.
python3 -I - "$@" > "$LIST" <<'PY'
import os, struct, sys
def unsigned(path):
    low = path.lower()
    with open(path, "rb") as f:
        if low.endswith(".ps1"):
            return b"SIG # Begin signature block" not in f.read()
        head = f.read(4096)
        if head[:2] != b"MZ": return False
        pe = struct.unpack_from("<I", head, 0x3C)[0]
        f.seek(pe); h = f.read(512)
        if h[:4] != b"PE\0\0": return False
        magic = struct.unpack_from("<H", h, 24)[0]
        dirs = 24 + (112 if magic == 0x20B else 96)
        return struct.unpack_from("<I", h, dirs + 4 * 8 + 4)[0] == 0
def files(root):
    if os.path.isfile(root): yield root; return
    for d, _, names in os.walk(root):
        for n in sorted(names):
            p = os.path.join(d, n)
            if not os.path.islink(p): yield p
for root in sys.argv[1:]:
    for p in files(root):
        if p.lower().endswith((".exe", ".dll", ".node", ".ps1")) and unsigned(p): print(os.path.abspath(p))
PY
COUNT=$(wc -l < "$LIST" | tr -d ' ')
[ "$COUNT" != 0 ] || { echo "nothing to sign"; exit 0; }
echo "==> signing $COUNT files with Azure Artifact Signing"

field() { python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$CREDS" "$1"; }
MELON_SIGN_TOKEN="$(python3 -I - "$CREDS" <<'PY'
import json, sys, urllib.parse, urllib.request
c = json.load(open(sys.argv[1]))
data = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": c["clientId"], "client_secret": c["clientSecret"],
                               "scope": "https://codesigning.azure.net/.default"}).encode()
print(json.load(urllib.request.urlopen(f"https://login.microsoftonline.com/{c['tenantId']}/oauth2/v2.0/token", data, timeout=30))["access_token"])
PY
)" || die "Azure sign-in failed (has the client secret expired?)"
export MELON_SIGN_TOKEN
ENDPOINT="$(field endpoint)"; ENDPOINT="${ENDPOINT#https://}"; ENDPOINT="${ENDPOINT%/}"
FILES=()
while IFS= read -r f; do FILES+=("$f"); done < "$LIST"
# The token is read from the environment, so it never shows in the process list.
java -jar "$JAR" --storetype TRUSTEDSIGNING --keystore "$ENDPOINT" --storepass env:MELON_SIGN_TOKEN \
  --alias "$(field account)/$(field certificateProfile)" \
  --alg SHA-256 --tsaurl http://timestamp.acs.microsoft.com --tsmode RFC3161 --tsretries 5 --tsretrywait 10 \
  --name Melon --url https://melon.surf "${FILES[@]}"
echo "==> signed $COUNT files"
