#!/usr/bin/env bash
# Code-sign the Windows package with Azure Artifact Signing. What is signed is decided by signing-policy.json; how, and
# the cache that keeps unchanged files from being signed again, is in sign.py.
#   tooling/win/sign.sh <package folder>     prune, sign and verify a package folder (the one holding install.ps1 and Melon/)
#   tooling/win/sign.sh --plan <folder>      what that would do, without changing or signing anything
#   tooling/win/sign.sh --file <file>...     sign single files (the Inno Setup installer)
#   tooling/win/sign.sh --trust <folder>     verify new third-party signatures on the Windows test machine and record them
# MELON_WIN_SIGN_CREDENTIALS names the credentials JSON (tenantId, clientId, clientSecret, endpoint, account,
# certificateProfile, subject). It stays outside the repository. Signing needs Java 11 or later.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
case "${1:-}" in
  --plan) exec python3 -I "$HERE/sign.py" plan "$2" ;;
  --file) shift; exec python3 -I "$HERE/sign.py" file "$@" ;;
  --trust)
    DIR="$2"
    LIST="$(python3 -I "$HERE/sign.py" unknown "$DIR")"
    [ -n "$LIST" ] || { echo "every preserved signature is already verified"; exit 0; }
    source "$HERE/common.sh"
    T="$(mktemp -d -t melon-trust)"; trap 'rm -rf "$T"' EXIT
    mkdir "$T/files"
    # Each file under its hash, keeping its extension, which is how Windows decides how to read it.
    while read -r hash rel; do cp "$DIR/$rel" "$T/files/$hash.${rel##*.}"; done <<< "$LIST"
    (cd "$T" && zip -qr files.zip files)
    win_scp "$T/files.zip" "$MELON_WIN_HOST:melon-trust.zip"
    OUT="$(win_ps "\$d = Join-Path \$env:TEMP ('melon-trust-' + [guid]::NewGuid()); New-Item -ItemType Directory \$d | Out-Null; tar -xf \$env:USERPROFILE\\melon-trust.zip -C \$d; Get-ChildItem \$d\\files | ForEach-Object { \$s = Get-AuthenticodeSignature \$_.FullName; '{0}|{1}|{2}|{3}' -f \$_.BaseName, \$s.Status, [bool]\$s.TimeStamperCertificate, \$s.SignerCertificate.Subject }; Remove-Item -Recurse -Force \$d, \$env:USERPROFILE\\melon-trust.zip" | tr -d '\r')"
    python3 -I - "$HERE/trusted-signatures.json" "$LIST" "$OUT" <<'PY'
import json, os, sys
path, listing, out = sys.argv[1:4]
names = dict(l.split(" ", 1) for l in listing.splitlines())
t = json.load(open(path)) if os.path.exists(path) else {}
bad, seen = [], set()
for line in out.splitlines():
    parts = line.strip().split("|", 3)
    if len(parts) != 4 or parts[0].lower() not in names: continue
    h, status, stamped, subject = parts[0].lower(), *parts[1:]
    seen.add(h)
    if status == "Valid" and stamped == "True":
        t[h] = {"file": os.path.basename(names[h]), "signer": subject}
        print(f"  valid  {names[h]}  ({subject})")
    else:
        bad.append(f"{names[h]}: {status}, timestamped: {stamped}")
for h in set(names) - seen: bad.append(f"{names[h]}: Windows gave no answer")
json.dump(dict(sorted(t.items(), key=lambda kv: (kv[1]['file'].lower(), kv[0]))), open(path, "w"), indent=1); open(path, "a").write("\n")
if bad: sys.exit("not trusted:\n  " + "\n  ".join(bad))
PY
    ;;
  ""|-*) sed -n '2,10p' "$0"; exit 1 ;;
  *) command -v java >/dev/null || { echo "error: Java is needed to sign" >&2; exit 1; }
     # A toolchain or dependency update brings new publisher-signed files: have Windows verify them first.
     if [ -n "$(python3 -I "$HERE/sign.py" unknown "$1")" ]; then "$0" --trust "$1"; fi
     exec python3 -I "$HERE/sign.py" package "$1" ;;
esac
