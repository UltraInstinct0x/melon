/**
 * The Windows / Linux shell's end of agent browser control (docs/BROWSER-MCP.md; macOS has BrowserAgentLink.swift).
 *
 * Agents reach the browser through Melon's MCP server in the Core. The Core can't touch a page, so this long-polls it
 * (`browser.next`) for the few things only the shell can do (list / open / close / select tabs, run script in a tab,
 * take a picture) and answers each with `browser.respond`. Snapshots, clicks and typing are script the Core builds and
 * runs through `tab.eval`, so this is the whole surface.
 *
 * Only web pages (http, https, about:blank) in the primary window are reachable; Melon's own pages, tool tabs and private
 * windows never are. Script runs through the engine's isolated-world evaluator (the one page translation uses), so page
 * script can't see or tamper with it.
 */
import { useEffect, useRef } from "react";
import type { Event, Host, PageState } from "@melon/bridge";
import type { TabsAction, TabsState } from "@melon/shell-model";
import { callCore } from "./core.js";
import { WINDOW_ROLE } from "./windowRole.js";

interface Command {
  id: string;
  op: string;
  args: Record<string, unknown>;
}

const isWebURL = (url: string): boolean => url === "" || url === "about:blank" || /^https?:\/\//i.test(url);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function useBrowserAgent(host: Host, tabs: TabsState, pages: Record<string, Partial<PageState>>, dispatch: (a: TabsAction) => void): void {
  const live = useRef({ tabs, pages, dispatch });
  live.current = { tabs, pages, dispatch };

  useEffect(() => {
    // One window drives it: the first one (a private or extra window's tabs are never reachable).
    if (WINDOW_ROLE !== "primary") return;
    let stopped = false;

    const web = (id: unknown) => {
      const t = live.current.tabs.tabs.find((x) => x.id === id);
      if (!t || t.asleep) throw new Error("No such tab.");
      const url = live.current.pages[t.id]?.url ?? t.url;
      if (!isWebURL(url)) throw new Error("That isn't a web page.");
      return t;
    };

    /** Script in a page, answered by the engine (translate.eval: http(s) only, an isolated world). */
    const evalIn = (page: string, code: string): Promise<{ value?: unknown; error?: string }> =>
      new Promise((resolve) => {
        const id = crypto.randomUUID();
        const timer = setTimeout(() => done({ error: "The page didn't answer." }), 20_000);
        const stop = host.listen((e: Event) => {
          if (e.type === "translate.result" && e.id === id) done(e.result === undefined ? { error: "The page didn't return a result (it may be loading, not a web page, or the script threw)." } : { value: e.result });
        });
        const done = (r: { value?: unknown; error?: string }) => {
          clearTimeout(timer);
          stop();
          resolve(r);
        };
        host.send({ type: "translate.eval", id, page, code });
      });

    /** A picture of the page: only a page on screen has frames to copy, so a tab behind the front one is brought
     * forward just for it. */
    const shot = async (id: string): Promise<{ png: string; mime: string; width: number; height: number }> => {
      const grab = (): Promise<string | null> =>
        new Promise((resolve) => {
          const timer = setTimeout(() => done(null), 5_000);
          const stop = host.listen((e: Event) => {
            if (e.type === "page.thumbnail" && e.page === id) done(e.image);
          });
          const done = (img: string | null) => {
            clearTimeout(timer);
            stop();
            resolve(img);
          };
          host.send({ type: "page.thumbnail", page: id, width: 1280 });
        });
      const t = live.current.tabs;
      const front = t.active[t.space];
      let img: string | null = null;
      if (front === id) img = await grab();
      if (!img) {
        const before = front;
        live.current.dispatch({ type: "select", id });
        await sleep(700);
        img = await grab();
        if (before && before !== id) live.current.dispatch({ type: "select", id: before });
      }
      const m = img && /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(img);
      if (!m) throw new Error("The tab couldn't be captured.");
      const size = await new Promise<{ width: number; height: number }>((resolve) => {
        const i = new Image();
        i.onload = () => resolve({ width: i.naturalWidth, height: i.naturalHeight });
        i.onerror = () => resolve({ width: 0, height: 0 });
        i.src = img!;
      });
      return { png: m[2]!, mime: m[1]!, ...size };
    };

    const run = async (op: string, a: Record<string, unknown>): Promise<unknown> => {
      const { tabs: state, pages: info, dispatch: send } = live.current;
      switch (op) {
        case "tabs.list":
          return state.tabs
            .filter((t) => !t.asleep && isWebURL(info[t.id]?.url ?? t.url))
            .map((t) => ({
              id: t.id,
              title: info[t.id]?.title ?? t.title,
              url: info[t.id]?.url ?? t.url,
              spaceId: t.space,
              active: state.active[t.space] === t.id && t.space === state.space,
              loading: !!info[t.id]?.loading,
            }));
        case "tab.open": {
          const url = String(a.url ?? "");
          if (!isWebURL(url)) throw new Error("Bad url.");
          const id = crypto.randomUUID();
          send({ type: "open", id, url, background: a.foreground !== true });
          return { id };
        }
        case "tab.close": {
          const t = web(a.tabId);
          send({ type: "close", id: t.id, force: true });
          return {};
        }
        case "tab.select":
          send({ type: "select", id: web(a.tabId).id });
          return {};
        case "tab.navigate": {
          const t = web(a.tabId);
          const url = String(a.url ?? "");
          if (!isWebURL(url)) throw new Error("Bad url.");
          host.send({ type: "page.navigate", page: t.id, url });
          return {};
        }
        case "tab.back":
          host.send({ type: "page.back", page: web(a.tabId).id });
          return {};
        case "tab.forward":
          host.send({ type: "page.forward", page: web(a.tabId).id });
          return {};
        case "tab.reload":
          host.send({ type: "page.reload", page: web(a.tabId).id });
          return {};
        case "tab.eval":
          return await evalIn(web(a.tabId).id, String(a.js ?? ""));
        case "tab.screenshot":
          return await shot(web(a.tabId).id);
        default:
          throw new Error(`Unknown command ${op}.`);
      }
    };

    const answer = async (c: Command): Promise<void> => {
      let reply: object;
      try {
        reply = { id: c.id, ok: true, result: await run(c.op, c.args ?? {}) };
      } catch (e) {
        reply = { id: c.id, ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      await callCore(host, "browser.respond", reply, 10_000).catch(() => {});
    };

    void (async () => {
      while (!stopped) {
        try {
          const c = await callCore<Command | null>(host, "browser.next", { wait: 20_000 }, 40_000);
          if (c && typeof c.id === "string" && typeof c.op === "string") void answer(c);
        } catch {
          // The Core isn't up yet, or it restarted: try again shortly.
          await sleep(2_000);
        }
      }
    })();
    return () => {
      stopped = true;
    };
  }, [host]);
}
