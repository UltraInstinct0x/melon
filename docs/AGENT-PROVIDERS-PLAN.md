# Grok Build and Antigravity as agent providers

Built on 2026-12-10, following T3 Code (`353132a5`, MIT). Tested against fake providers only: **neither has been run
with a real account yet.**

## Which SDK

| Provider | Uses | Where |
|---|---|---|
| Grok Build (was Cursor; id stays `cursor`) | `@cursor/sdk` 1.5.5, bundled with Melon | `packages/agent-adapters/src/grok/` |
| Antigravity (`antigravity`) | Google's `agy acp` (Agent Client Protocol), not bundled | `src/antigravity/`, `src/acp/` |

Both are native `ProviderRuntime`s, wired in `core/src/agents/providerRuntimes.ts`. The `cursor-agent` CLI adapter is
gone; a thread made with it continues in a new Grok Build session (a notice says so).

## Grok Build

- The SDK runs in its own process per session (`worker.ts`), never in the Core.
- Sign-in is a browser page (`agents.providerAction`). The credential is Melon's own, in its secret store;
  `CURSOR_API_KEY` overrides it. A paid Grok Build plan is needed.
- The SDK never asks for approval. Supervised and Auto: sandbox + auto-review. Auto-accept edits: sandbox. Full access:
  neither, and only then does the checkout's `.cursor` config load.
- Models come from the account. Effort is selectable; context size and other parameters stay at their defaults, Fast off.
- Needs Node 22.13+. Not available on the single-binary (Bun) Melon Server.

## Antigravity

- Melon uses a compatible `agy` (1.5.1+) on PATH, else downloads Google's runtime when asked (SHA-512 checked).
- Its profile is Melon's own `GEMINI_HOME`; the person's global rules, skills and MCP config are linked in.
- Sign-in runs `agy acp --login` in a terminal tab.
- Sessions stay in agy's `default` (or `auto`) mode; Melon answers permission requests from the thread's mode.

## Not done (T3 has these)

- Antigravity: sign-in with an API key, Vertex or Gemini Enterprise; usage limits; subagent cards; T3's repairs for agy
  quirks (edit locations, background children, turns that end on an upstream error).
- Grok Build: background shells, resuming an interrupted turn, rollback, subagent details, images in tool results.
- Neither: plain-SSH hosts, importing terminal sessions, provider-specific controls on iOS.

## Before release

- Run both with real accounts and fix what differs from the fakes.
- The Cursor SDK's license is proprietary ("use subject to Terms of Service"): check that shipping it in the app is
  allowed. It also depends on `@statsig/js-client` (analytics / feature flags).
