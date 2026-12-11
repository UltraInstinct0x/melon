#!/usr/bin/env bash
# Builds a folder holding a fake `claude` and a fake `codex` for one platform (README.md):
#   tooling/fake-agents/make.sh <win|linux> <out folder> <path of node on the target machine>
# then send it with tooling/<win|linux>/deploy.sh <out folder> fake-agents and put it first on the program's PATH.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ $# -eq 3 ] || { echo "usage: make.sh <win|linux> <out folder> <node path on the target>" >&2; exit 1; }
os="$1"; out="$2"; node="$3"
mkdir -p "$out"
cp "$here/fake-claude.mjs" "$here/fake-codex.mjs" "$out/"
printf '%s\n' "$node" > "$out/node.path"
case "$os" in
  win)
    "$here/build-launcher.sh" "$out/claude.exe" >/dev/null
    cp "$out/claude.exe" "$out/codex.exe" ;;
  linux)
    cp "$here/wrapper.sh" "$out/claude"; cp "$here/wrapper.sh" "$out/codex"
    chmod +x "$out/claude" "$out/codex" ;;
  *) echo "unknown platform $os" >&2; exit 1 ;;
esac
echo "$out"
