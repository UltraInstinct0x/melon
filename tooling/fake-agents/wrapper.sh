#!/bin/sh
# Linux stand-in for `claude` / `codex` (see README.md): runs fake-<own name>.mjs with node (the first line of node.path).
d=$(cd "$(dirname "$0")" && pwd); n=$(basename "$0")
node=node; [ -f "$d/node.path" ] && node=$(head -1 "$d/node.path")
exec "$node" "$d/fake-$n.mjs" "$@"
