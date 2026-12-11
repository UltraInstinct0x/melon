# Fake agents: a full agent turn without a sign-in

`fake-claude.mjs` speaks Claude Code's stream-json protocol (the one the Agent SDK drives) and `fake-codex.mjs` speaks
`codex app-server`'s JSON-RPC. Both are signed in as `fake@example.test`, need no network, and run real tool effects
(Write, Edit, Read, Bash, patches) in the Space's folder, so the whole stack (SDK or app-server, Core runtime, thread
store, shell, pane, per-turn diff) can be exercised on a machine that has no Claude or Codex account, such as the
Windows and Linux test VMs.

## Use

```bash
tooling/fake-agents/make.sh linux /tmp/fakes <node on the VM>      # or: win (builds claude.exe/codex.exe with the Windows toolchain)
tooling/linux/deploy.sh /tmp/fakes fake-agents                      # lands in $REMOTE/apps/fake-agents
```

Start Melon with that folder first on `PATH` (Linux `MELON_LINUX_ENV='PATH=<folder>:$PATH'`; Windows `$env:PATH`), and a
private home so `~/.claude` of the real user is untouched (`HOME=` on Linux, `USERPROFILE=` for the Core on Windows).
Core then finds `claude` and `codex` like the real ones, Agents shows both as ready, and a prompt runs a scripted turn.

## What the prompt does

| Prompt contains | Turn |
|---|---|
| (anything) | thinking, a streamed answer, a Read call, a final line |
| `[write]` | a file write (approval unless the permission mode allows edits) |
| `[bash]` | a command (approval unless bypass) |
| `[edit]` | Write, Edit and Bash |
| `[slow]` | streams about a minute until interrupted: queue, steer and Stop |
| `[fail]` | the turn fails |
| an image | the answer says how many images arrived |

A message sent during a turn is a steer: read at once and folded into the end of the answer.
`FAKE_CLAUDE_LOG` / `FAKE_CODEX_LOG` (files) record every frame received; `FAKE_*_SPEED` scales the delays.
