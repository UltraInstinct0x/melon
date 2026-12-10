/**
 * Turns a shell's raw snapshot into records with the Mac's meaning (Cloud/CloudSync.swift `snapshot`/`browserRecords`), so
 * Windows and Linux never rewrite what another device wrote just because they hold less of it:
 *
 *   - `order` arrives as the row's place on screen; it leaves as the agreed value wherever that is still in order, per
 *     sidebar group (a Space's Favorites, each container of its Pinned section, its Today).
 *   - a tab's address and title are this device's only when the tab navigated here; otherwise the agreed ones stand.
 *   - fields the shell doesn't hold (a newer client's, a location someone chose elsewhere) are carried.
 *   - a split keeps the id the other devices know it by.
 */
import { groupedOrderValues, orderValues } from "@melon/shell-model";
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
  tabs: ["spaceId", "url", "title", "pinned", "order", "folderId", "listPinned", "customTitle", "pinnedURL", "splitId"],
  tooltabs: ["spaceId", "kind", "title", "order", "folderId", "listPinned", "customTitle", "splitId", "sid", "runId", "path", "params"],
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

export function normalize(
  rows: BrowserRows,
  /** The agreed record of a key ("collection/id"). */
  agreed: (key: string) => RecordData | undefined,
  /** Per tab key, the address this device's tab had at the last snapshot (updated here). */
  seen: Map<string, string>,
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
      if (col === "tabs") {
        // A tab showing something else for now (an error page, a blank page) keeps its record; without one it stays here.
        if (!isWeb(d.url) && !prior) continue;
        const changedHere = isWeb(d.url) && (seen.has(key) ? seen.get(key) !== d.url : !prior);
        if (isWeb(d.url)) seen.set(key, d.url as string);
        if (prior && !changedHere) {
          if (prior.url !== undefined) d.url = prior.url;
          if (prior.title !== undefined) d.title = prior.title;
        }
        if (prior?.pinnedTitle !== undefined && d.pinnedURL === prior.pinnedURL) d.pinnedTitle = prior.pinnedTitle;
      }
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
    out.spaces = new Map([...rows.spaces].map(([id, d]) => [id, carry("spaces", { ...d }, agreed(`spaces/${id}`))]));
  if (rows.splits) {
    out.splits = new Map(
      [...rows.splits].map(([id, d]) => {
        const gid = renamed.get(id) ?? id;
        const prior = agreed(`splits/${gid}`);
        // Another computer's split with panes this one doesn't have: its layout stays whole.
        if (prior && treeLeaves(prior.tree).length > treeLeaves(d.tree).length && treeLeaves(prior.tree).some((l) => !heldIds.has(l))) return [gid, prior];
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
