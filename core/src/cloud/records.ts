/**
 * Turns a shell's raw snapshot into records with the Mac's meaning (Cloud/CloudSync.swift `snapshot`/`browserRecords`), so
 * Windows and Linux never rewrite what another device wrote just because they hold less of it:
 *
 *   - `order` arrives as the row's place on screen; it leaves as the agreed value wherever that is still in order, per
 *     sidebar group (a Space's Favorites, each container of its Pinned section, its Today).
 *   - a tab's address and title (a tool tab's place and title) are this device's only when it navigated here, or its
 *     page named itself after that; otherwise the agreed ones stand.
 *   - a Space's "Own profile" is this device's only when switched here; otherwise the agreed one stands.
 *   - fields the shell doesn't hold (a newer client's, a location someone chose elsewhere) are carried.
 *   - a split keeps the id the other devices know it by.
 */
import { groupedOrderValues, orderValues } from "@melon/shell-model";
import { canon } from "../secure/session.js";
import type { RecordData } from "./host.js";

export type Rows = Map<string, RecordData>;
export interface BrowserRows {
  spaces?: Rows;
  folders?: Rows;
  tabs?: Rows;
  tooltabs?: Rows;
  splits?: Rows;
}

/** The fields the shell speaks for: one it leaves out was removed. Any other field of the agreed record is carried. */
const MANAGED: Record<keyof BrowserRows, readonly string[]> = {
  spaces: ["name", "icon", "accent", "accent2", "order"],
  folders: ["spaceId", "name", "order", "collapsed", "parentId"],
  tabs: ["spaceId", "url", "title", "pinned", "order", "folderId", "listPinned", "customTitle", "pinnedURL", "splitId", "everywhere"],
  tooltabs: ["spaceId", "kind", "title", "order", "folderId", "listPinned", "pinned", "customTitle", "splitId", "sid", "runId", "path", "params"],
  splits: ["spaceId", "tree", "axisVertical", "fractions"],
};
/** Where a Space runs: the shell speaks for all of these together (when it sends `environment`) or for none of them. */
const WHERE = ["environment", "folderPath", "ssh", "environmentId", "serverSpaceId", "serverName", "ownerDeviceId"];

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const isWeb = (u: unknown) => typeof u === "string" && /^https?:/i.test(u);

function carry(col: keyof BrowserRows, d: RecordData, agreed: RecordData | undefined): RecordData {
  if (!agreed) return d;
  const managed = new Set(MANAGED[col]);
  const out = { ...d };
  for (const [k, v] of Object.entries(agreed)) {
    if (out[k] !== undefined || managed.has(k)) continue;
    if (col === "spaces") {
      if (WHERE.includes(k) && d.environment !== undefined) continue;
      if (k === "iconImage" && agreed.icon !== d.icon) continue; // another icon: its image goes with the old one
    }
    out[k] = v;
  }
  return out;
}

interface Leafy {
  tab?: unknown;
  children?: unknown;
}
const treeLeaves = (t: unknown): string[] => {
  if (!t || typeof t !== "object") return [];
  const { tab, children } = t as Leafy;
  if (typeof tab === "string") return [tab];
  return Array.isArray(children) ? children.flatMap(treeLeaves) : [];
};

/** What this device's tab or Space showed at the last snapshot, and what it last wrote of it. */
export interface Seen {
  /** A web tab's address; a tool tab's session and place. */
  page: string;
  title: string;
  /** When it last navigated here. */
  at: number;
  /** The page and title this device last put in the record. */
  sent?: { page: string; title: string };
  /** When that title was written. */
  titled: number;
  /** A Space's "Own profile". */
  own?: boolean;
}

/** For this long after a navigation here the page's title follows at once (it arrives after the address does). */
const TITLE_SETTLES_MS = 10_000;
/** Later changes of a title (an unread count, a terminal's spinner) at most this often, so they don't flood the account. */
const TITLE_EVERY_MS = 30_000;

/** A title that only repeats the address: what a page shows before it has named itself. */
const unnamed = (title: unknown, url: unknown) => !title || (typeof title === "string" && typeof url === "string" && /[./]/.test(title) && url.includes(title.replace(/\/$/, "")));

/** A tool's own name, which its tab shows until it knows what it holds (and again while its page loads), or its page's address, shown before the page has set a title. */
const toolAddress = (title: unknown) => typeof title === "string" && /^melon:\/\//i.test(title);
const TOOL_NAMES = new Set(["Terminal", "Agent", "Editor", "Files", "Git", "Notes", "Tasks", "Search", "Activity", "Melon", "New Tab"]);
const genericToolTitle = (title: unknown) => typeof title !== "string" || !title || TOOL_NAMES.has(title) || title.startsWith("Agent · ") || toolAddress(title);

const TOOL_PLACE = ["sid", "runId", "path", "params"] as const;
const placeOf = (col: keyof BrowserRows, d: RecordData) => (col === "tabs" ? String(d.url ?? "") : canon(TOOL_PLACE.map((k) => d[k] ?? null)));

/** Whether a tab's page and title, as this device has them, are this device's to write. */
function ownPage(col: keyof BrowserRows, key: string, d: RecordData, prior: RecordData | undefined, seen: Map<string, Seen>, now: number): { page: boolean; title: boolean } {
  const had = seen.get(key);
  const page = placeOf(col, d);
  const title = str(d.title) ?? "";
  const agreedPage = prior ? placeOf(col, prior) : undefined;
  const navigated = had ? had.page !== page && page !== agreedPage : !prior;
  let named = false;
  if (prior && !navigated && page === agreedPage && title && title !== prior.title) {
    // The record is still what this device wrote: its page's title is the one to follow.
    const writer = !!had?.sent && had.sent.page === agreedPage && had.sent.title === (str(prior.title) ?? "");
    named =
      (writer && (now - had!.at < TITLE_SETTLES_MS || now - had!.titled >= TITLE_EVERY_MS)) ||
      (col === "tabs" && unnamed(prior.title, prior.url) && !unnamed(title, d.url));
    if (col === "tooltabs") {
      // Whichever device learns the session's name fills it in, and a tool's own name never replaces it.
      // An address is never written, and anything a tool calls itself replaces one.
      if (toolAddress(title)) named = false;
      else if (toolAddress(prior.title)) named = true;
      else if (genericToolTitle(title)) named &&= genericToolTitle(prior.title);
      else if (genericToolTitle(prior.title)) named = true;
      // A conversation renamed while this device showed the agreed name. A device showing some older name says nothing.
      else if (d.kind === "agents" && had?.page === page && had.title === prior.title) named = true;
    }
  }
  seen.set(key, {
    page,
    title,
    at: navigated ? now : had?.page === page ? had.at : 0,
    titled: navigated || named ? now : (had?.titled ?? 0),
    sent: navigated || named ? { page, title } : had?.sent,
  });
  return { page: navigated, title: navigated || named };
}

/** A Space's "Own profile": written when switched here, and the first time a Space that has one is seen. */
function ownProfile(key: string, d: RecordData, prior: RecordData | undefined, seen: Map<string, Seen>): void {
  if (typeof d.ownProfile !== "boolean") return;
  const own = d.ownProfile;
  const was = seen.get(key)?.own;
  seen.set(key, { page: "", title: "", at: 0, titled: 0, own });
  if (was !== undefined && was !== own && own !== prior?.ownProfile) return;
  if (typeof prior?.ownProfile === "boolean") d.ownProfile = prior.ownProfile;
  // Never chosen anywhere: a device on the Default profile says nothing, so it can't switch another one back to it.
  else if (!own) delete d.ownProfile;
}

export function normalize(
  rows: BrowserRows,
  /** The agreed record of a key ("collection/id"). */
  agreed: (key: string) => RecordData | undefined,
  /** Per tab and Space key, what this device had at the last snapshot (updated here). */
  seen: Map<string, Seen>,
  now = Date.now(),
): BrowserRows {
  const out: BrowserRows = {};
  const folderIds = new Set(rows.folders?.keys() ?? []);
  const pages: [keyof BrowserRows, Rows | undefined][] = [["tabs", rows.tabs], ["tooltabs", rows.tooltabs]];
  const agreedTab = (id: string) => agreed(`tabs/${id}`) ?? agreed(`tooltabs/${id}`);

  // A split made elsewhere keeps its id: the shell names it after one of its panes.
  const renamed = new Map<string, string>();
  for (const [id, d] of rows.splits ?? []) {
    const counts = new Map<string, number>();
    for (const leaf of treeLeaves(d.tree)) {
      const g = str(agreedTab(leaf)?.splitId);
      if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    const best = [...counts].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best && best !== id) renamed.set(id, best);
  }

  /** Tabs waiting in Today for a folder that hasn't arrived: their records keep their place there. */
  const waiting = new Set<string>();
  const heldIds = new Set(pages.flatMap(([, m]) => [...(m?.keys() ?? [])]));
  for (const [col, m] of pages) {
    if (!m) continue;
    const next: Rows = new Map();
    for (const [id, raw] of m) {
      const key = `${col}/${id}`;
      const prior = agreed(key);
      let d: RecordData = { ...raw };
      // A tab showing something else for now (an error page, a blank page) keeps its record; without one it stays here.
      if (col === "tabs" && !isWeb(d.url) && !prior) continue;
      const own = col === "tabs" && !isWeb(d.url) ? { page: false, title: false } : ownPage(col, key, d, prior, seen, now);
      if (prior && !own.page) {
        for (const k of col === "tabs" ? (["url"] as const) : TOOL_PLACE) {
          if (prior[k] !== undefined) d[k] = prior[k];
          else if (col === "tooltabs") delete d[k];
        }
      }
      if (prior && !own.title && prior.title !== undefined) d.title = prior.title;
      if (col === "tabs" && prior?.pinnedTitle !== undefined && d.pinnedURL === prior.pinnedURL) d.pinnedTitle = prior.pinnedTitle;
      if (d.folderId !== undefined || !d.listPinned) delete d.listPinned;
      const split = str(d.splitId);
      if (split) d.splitId = renamed.get(split) ?? split;
      const waitsFor = str(prior?.folderId);
      if (waitsFor && !d.folderId && !d.listPinned && !d.pinned && !folderIds.has(waitsFor)) {
        waiting.add(key);
        for (const k of ["folderId", "pinnedURL", "pinnedTitle", "order"]) if (prior![k] !== undefined) d[k] = prior![k];
      }
      const g = str(prior?.splitId);
      // A split this device can't show (its other panes aren't here) stays as agreed; one it showed was separated here.
      if (!d.splitId && g && ![...heldIds].some((other) => other !== id && agreedTab(other)?.splitId === g)) d.splitId = g;
      d = carry(col, d, prior);
      next.set(id, d);
    }
    out[col] = next;
  }

  if (rows.folders) out.folders = new Map([...rows.folders].map(([id, d]) => [id, carry("folders", { ...d, collapsed: !!d.collapsed }, agreed(`folders/${id}`))]));
  if (rows.spaces)
    out.spaces = new Map(
      [...rows.spaces].map(([id, raw]) => {
        const d = { ...raw };
        const prior = agreed(`spaces/${id}`);
        ownProfile(`spaces/${id}`, d, prior, seen);
        return [id, carry("spaces", d, prior)];
      }),
    );
  if (rows.splits) {
    out.splits = new Map(
      [...rows.splits].map(([id, d]) => {
        const gid = renamed.get(id) ?? id;
        const prior = agreed(`splits/${gid}`);
        // Another computer's split with panes this one doesn't have (never had: one closed here is gone): its layout
        // stays whole.
        const elsewhere = (l: string) => !heldIds.has(l) && !seen.has(`tabs/${l}`) && !seen.has(`tooltabs/${l}`) && !!agreedTab(l);
        if (prior && treeLeaves(prior.tree).length > treeLeaves(d.tree).length && treeLeaves(prior.tree).some(elsewhere)) return [gid, prior];
        return [gid, carry("splits", d, prior)];
      }),
    );
  }
  number(out, agreed, waiting);
  return out;
}

/** Replaces each row's on-screen position with its synced value. */
function number(rows: BrowserRows, agreed: (key: string) => RecordData | undefined, waiting: ReadonlySet<string>): void {
  const agreedOrder = (key: string) => num(agreed(key)?.order);
  const data = new Map<string, RecordData>();
  for (const col of ["spaces", "folders", "tabs", "tooltabs"] as const) for (const [id, d] of rows[col] ?? []) data.set(`${col}/${id}`, d);
  const place = (key: string) => num(data.get(key)?.order) ?? 0;
  const byPlace = (keys: string[]) => keys.sort((a, b) => place(a) - place(b));
  const set = (values: Map<string, number>) => {
    for (const [key, v] of values) data.get(key)!.order = v;
  };

  const spaces = byPlace([...(rows.spaces?.keys() ?? [])].map((id) => `spaces/${id}`));
  set(orderValues(spaces, agreedOrder));

  const folders = [...(rows.folders ?? [])];
  const tabs = [...(rows.tabs ?? [])].map(([id, d]) => ({ key: `tabs/${id}`, d })).concat([...(rows.tooltabs ?? [])].map(([id, d]) => ({ key: `tooltabs/${id}`, d })));
  const spaceIds = new Set([...folders.map(([, d]) => String(d.spaceId ?? "")), ...tabs.map((t) => String(t.d.spaceId ?? ""))]);
  for (const space of spaceIds) {
    const fs = folders.filter(([, d]) => d.spaceId === space);
    const ids = new Set(fs.map(([id]) => id));
    const ts = tabs.filter((t) => t.d.spaceId === space && !waiting.has(t.key));
    const listed = new Set<string>();
    const favorites = ts.filter((t) => t.d.pinned === true).map((t) => t.key);
    favorites.forEach((k) => listed.add(k));
    const groups: string[][] = [byPlace(favorites)];
    const walk = (parent: string | undefined, depth: number) => {
      const inside = fs.filter(([, d]) => {
        const p = str(d.parentId);
        return (p && ids.has(p) ? p : undefined) === parent;
      });
      const rowsHere = ts.filter((t) => {
        if (listed.has(t.key)) return false;
        const f = str(t.d.folderId);
        return parent === undefined ? !f && t.d.listPinned === true : f === parent;
      });
      const line = byPlace([...inside.map(([id]) => `folders/${id}`), ...rowsHere.map((t) => t.key)].filter((k) => !listed.has(k)));
      line.forEach((k) => listed.add(k));
      groups.push(line);
      if (depth < 24) for (const k of line) if (k.startsWith("folders/")) walk(k.slice("folders/".length), depth + 1);
    };
    walk(undefined, 0);
    groups.push(byPlace(fs.map(([id]) => `folders/${id}`).filter((k) => !listed.has(k))));
    groups.push(byPlace(ts.map((t) => t.key).filter((k) => !listed.has(k))));
    set(groupedOrderValues(groups, agreedOrder));
  }
}
