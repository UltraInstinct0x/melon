/**
 * Browser module: the shell's end of agent browser control (core/src/browser, docs/BROWSER-MCP.md). The shell long-polls
 * `browser.next` for work and answers with `browser.respond`; the MCP tools queue the work.
 */
import { BrowserBridge, POLL_MS } from "../browser/bridge.js";
import type { CoreContext } from "../ctx.js";
import type { CoreModule, ModuleFactory } from "./module.js";

export const browserModule: ModuleFactory = (ctx: CoreContext): CoreModule => {
  const bridge = (ctx.runtime.browser ??= new BrowserBridge());
  return {
    name: "browser",
    handlers: {
      "browser.next": async ({ wait }) => {
        const w = typeof wait === "number" && Number.isFinite(wait) ? wait : POLL_MS;
        return await bridge.next(w);
      },
      "browser.respond": ({ id, ok, result, error }) => {
        if (typeof id !== "string") return;
        bridge.respond(id, ok ? { ok: true, result } : { ok: false, error: typeof error === "string" ? error.slice(0, 2000) : "The browser failed." });
      },
    },
    dispose: () => bridge.dispose(),
  };
};
