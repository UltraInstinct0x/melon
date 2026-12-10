/**
 * The Windows/Linux shell's real sync code (apps/shell-ui syncModel + packages/shell-model) on two or three "devices"
 * against a LOCAL melon-cloud: what one does on screen arrives in the same order and place on the others, a device that
 * joins never rearranges the account, records written the Mac's way are never written back differently, and everything
 * settles (no two devices rewriting each other). Skipped without the sibling melon-cloud checkout.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { containerItems, emptyTabs, leaves, reduce, type TabsAction, type TabsState } from "../../packages/shell-model/src/index.js";
import { rankedByOrder, remoteAction, snapshotOf, spacePatch } from "../../apps/shell-ui/src/syncModel.js";
import type { Space } from "../../apps/shell-ui/src/spaces.js";
import type { RecordData, RemoteChange, SyncHost, SyncSnapshot } from "../src/cloud/host.js";
import { CloudService } from "../src/cloud/service.js";
import { loadOrCreateDevice } from "../src/remote/device.js";
import { startLocalCloud, type LocalCloud } from "./support/local-cloud.js";

delete process.env.MELON_SOCK;
delete process.env.MELON_SECRET_KEY;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cloud: LocalCloud | null = null;
const homes: string[] = [];
const services: CloudService[] = [];
const email = `order-${Date.now()}@example.com`;

before(async () => {
  cloud = await startLocalCloud();
});
after(async () => {
  for (const s of services) s.dispose();
  await cloud?.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

/** The waiting device's request is approved on one that holds the key. */
async function admit(holder: CloudService, waiting: CloudService): Promise<void> {
  for (let i = 0; i < 200 && !holder.vault.requests.length; i++) {
    holder.vault.recheck();
    await holder.sync.syncNow();
    await sleep(25);
  }
  await holder.vault.approve(holder.vault.requests[0]!.deviceId);
  for (let i = 0; i < 200 && waiting.vault.phase !== "ready"; i++) {
    waiting.vault.recheck();
    await waiting.sync.syncNow();
    await sleep(25);
  }
}

/** A device whose shell is the Windows/Linux one. */
class Shell implements SyncHost {
  tabs: TabsState = emptyTabs("");
  spaces: Space[] = [];
  readonly svc: CloudService;
  /** Every change taken in, to see that a settled account stays quiet. */
  taken = 0;
  private applying = false;

  constructor(readonly name: string) {
    const home = mkdtempSync(join(tmpdir(), "melon-shell-sync-"));
    homes.push(home);
    const identity = loadOrCreateDevice(home, name);
    this.svc = new CloudService({
      home,
      host: this,
      identity: () => identity,
      client: { config: () => ({ baseUrl: cloud!.base, build: { version: cloud!.version, key: cloud!.buildKey }, appName: "Melon" }), timeoutMs: 5000 },
      profile: () => ({ name, platform: "test" }),
      sync: { debounceMs: 20, pollMs: 60_000, retryMs: 50 },
    });
    services.push(this.svc);
  }

  get me(): string {
    return this.svc.account.session!.deviceId;
  }

  applyRemote(): void {
    if (this.applying) return;
    this.applying = true;
    setImmediate(() => this.take());
  }

  /** Sync.ts `take`. */
  private take(): void {
    const changes: RemoteChange[] = this.svc.sync.pendingChanges();
    this.applying = false;
    if (!changes.length) return;
    this.taken += changes.length;
    const { orders, splitGroups } = this.svc.sync.context(changes);
    const gone = changes.filter((c) => c.collection === "spaces" && !c.data).map((c) => c.id);
    for (const c of changes.filter((c) => c.collection === "spaces" && c.data)) {
      const mine = this.spaces.find((s) => s.id === c.id);
      const patch = spacePatch(mine, c.id, c.data!, c.previous, this.me);
      if (mine) Object.assign(mine, patch);
      else this.spaces.push({ profileId: "default", ...(patch as object), id: c.id } as Space);
    }
    this.spaces = this.spaces.filter((s) => !gone.includes(s.id));
    const ids = rankedByOrder(this.spaces.map((s) => s.id), orders);
    this.spaces = ids.map((id) => this.spaces.find((s) => s.id === id)!);
    for (const t of this.tabs.tabs) if (gone.includes(t.space)) this.act({ type: "close", id: t.id, force: true });
    this.act(remoteAction({ changes, orders, splitGroups: splitGroups as never }, this.tabs, this.spaces));
    if (!this.tabs.space && this.spaces[0]) this.act({ type: "space", space: this.spaces[0].id });
    this.svc.sync.ack(changes);
    this.push();
  }

  push(): void {
    this.svc.sync.setSnapshot(structuredClone(snapshotOf(this.tabs, this.spaces, { me: this.svc.account.session?.deviceId })) as unknown as SyncSnapshot);
  }
  act(...actions: TabsAction[]): void {
    for (const a of actions) this.tabs = reduce(this.tabs, a);
  }
  addSpace(id: string, name: string, extra: Partial<Space> = {}): void {
    this.spaces.push({ id, name, profileId: "default", ...extra } as Space);
  }
  open(id: string, space: string, url = `https://${id}.test/`): void {
    this.act({ type: "open", id, url, space }, { type: "update", id, title: id.toUpperCase() });
  }
  moveSpace(id: string, to: number): void {
    const s = this.spaces.find((x) => x.id === id)!;
    this.spaces = this.spaces.filter((x) => x !== s);
    this.spaces.splice(to, 0, s);
  }

  async join(approver?: Shell): Promise<void> {
    await this.svc.account.start(email);
    await this.svc.account.verify(cloud!.codeFor(email));
    await this.svc.sync.syncNow();
    if (!approver) {
      await this.svc.vault.createVault(true);
    } else {
      await admit(approver.svc, this.svc);
    }
    await settle(this);
  }

  /** What the sidebar shows, as one string per Space. */
  view(): string[] {
    return this.spaces.map((s) => {
      const mine = this.tabs.tabs.filter((t) => t.space === s.id);
      const pinned: string[] = [];
      const walk = (parent: string | undefined) => {
        for (const id of containerItems(this.tabs, s.id, parent)) {
          const f = this.tabs.folders.find((x) => x.id === id);
          if (f) {
            pinned.push(`[${f.name}`);
            walk(f.id);
            pinned.push("]");
          } else pinned.push(id);
        }
      };
      walk(undefined);
      const splits = this.tabs.splits.filter((sp) => mine.some((t) => leaves(sp).includes(t.id))).map((sp) => leaves(sp).join("+"));
      return `${s.name}(${s.accent ?? ""}/${s.accent2 ?? ""}/${s.background ?? ""}) fav:${mine.filter((t) => t.favorite).map((t) => t.id)} pin:${pinned} today:${mine.filter((t) => !t.favorite && !t.pinned).map((t) => t.id)} split:${splits.sort()}`;
    });
  }
}

/** Snapshots and sync rounds on every device until nothing is left to send or take. */
async function settle(...devices: Shell[]): Promise<void> {
  for (let round = 0; round < 12; round++) {
    for (const d of devices) {
      d.push();
      await d.svc.sync.syncNow();
      await sleep(40);
    }
    if (devices.every((d) => !d.svc.sync.getStatus().outbox && !d.svc.sync.getStatus().pending)) {
      if (round > 1) return;
    }
  }
  assert.fail(`never settled: ${devices.map((d) => `${d.name} ${JSON.stringify(d.svc.sync.getStatus())}`).join("; ")}`);
}

async function quiet(...devices: Shell[]): Promise<void> {
  const before = devices.map((d) => d.taken);
  for (let i = 0; i < 3; i++) await settle(...devices);
  assert.deepEqual(devices.map((d) => d.taken), before, "no device rewrites what another wrote");
}

test("Windows and Linux shells: order, folders, splits and looks follow in every direction", { timeout: 120_000 }, async (t) => {
  if (!cloud) return t.skip("no local melon-cloud (set MELON_CLOUD_DIR)");
  const A = new Shell("win");
  A.addSpace("s1", "One", { accent: "112233", accent2: "445566", background: "glass dark noise=0.50 see=0.60" });
  A.addSpace("s2", "Two");
  A.addSpace("s3", "Three");
  for (const id of ["f1", "f2"]) A.open(id, "s1");
  for (const id of ["f1", "f2"]) A.act({ type: "favorite", id, favorite: true });
  for (const id of ["p1", "p2", "p3"]) {
    A.open(id, "s1");
    A.act({ type: "pin", id, pinned: true });
  }
  A.act({ type: "folder.new", id: "d1", name: "Docs", space: "s1" });
  A.act({ type: "pinned.place", ids: ["p3"], container: "d1" });
  // The folder sits between the two loose pinned tabs.
  A.act({ type: "pinned.place", ids: ["p2"] });
  for (const id of ["t1", "t2", "t3", "t4"]) A.open(id, "s1");
  A.act({ type: "split", id: "t4", target: "t3", edge: "right" });
  A.open("u1", "s2");
  await A.join();

  const B = new Shell("linux");
  await B.join(A);
  await settle(A, B);
  assert.deepEqual(B.view(), A.view(), "a new device shows the account as it is");
  assert.deepEqual(A.view()[0], "One(112233/445566/glass dark noise=0.50 see=0.60) fav:f1,f2 pin:p1,[Docs,p3,],p2 today:t1,t2,t3,t4 split:t3+t4");
  await quiet(A, B);

  // Spaces, both ways.
  B.moveSpace("s3", 0);
  await settle(B, A);
  assert.deepEqual(A.spaces.map((s) => s.name), ["Three", "One", "Two"]);
  A.moveSpace("s2", 1);
  await settle(A, B);
  assert.deepEqual(B.spaces.map((s) => s.name), ["Three", "Two", "One"]);

  // Tabs: Today, Favorites, the Pinned section and a folder.
  B.act({ type: "reorder", id: "t2", before: "t1", favorite: false, pinned: false });
  B.act({ type: "reorder", id: "f2", before: "f1", favorite: true });
  B.act({ type: "pinned.place", ids: ["p2"], before: "p1" });
  B.act({ type: "pinned.place", ids: ["t1"], container: "d1", before: "p3" });
  await settle(B, A);
  assert.deepEqual(A.view(), B.view());
  assert.match(A.view()[2]!, /fav:f2,f1 pin:p2,p1,\[Docs,t1,p3,\] today:t2,t3,t4/);
  A.act({ type: "pinned.place", ids: ["d1"], before: "p2" });
  A.act({ type: "folder.rename", id: "d1", name: "Papers" });
  A.act({ type: "unsplit", id: "t3" });
  await settle(A, B);
  assert.deepEqual(B.view(), A.view());
  assert.match(B.view()[2]!, /pin:\[Papers,t1,p3,\],p2,p1 today:t2,t3,t4 split:$/);
  await quiet(A, B);

  // Both change offline-style, then meet: a move on one, a rename and a new tab on the other.
  A.act({ type: "reorder", id: "t4", before: "t2", favorite: false, pinned: false });
  B.act({ type: "rename", id: "t3", name: "Mine" });
  B.open("t5", "s1");
  await settle(A, B);
  assert.deepEqual(B.view(), A.view());
  assert.match(A.view()[2]!, /today:t4,t2,t3,t5/);
  assert.equal(A.tabs.tabs.find((x) => x.id === "t3")!.name, "Mine");

  // A removed second colour is removed everywhere, and a closed tab and a deleted Space go.
  A.spaces.find((s) => s.id === "s1")!.accent2 = null;
  A.act({ type: "close", id: "t5", force: true });
  A.spaces = A.spaces.filter((s) => s.id !== "s3");
  await settle(A, B);
  assert.deepEqual(B.view(), A.view());
  assert.equal(B.spaces.find((s) => s.id === "s1")!.accent2 ?? null, null);
  assert.deepEqual(B.spaces.map((s) => s.id), ["s2", "s1"]);

  // A third device joining rearranges nothing.
  const before = A.view();
  const C = new Shell("late");
  await C.join(B);
  await settle(A, B, C);
  assert.deepEqual(C.view(), before);
  assert.deepEqual(A.view(), before);
  await quiet(A, B, C);
});

test("records written the Mac's way are shown as they are and never written back differently", { timeout: 120_000 }, async (t) => {
  if (!cloud) return t.skip("no local melon-cloud (set MELON_CLOUD_DIR)");
  const home = mkdtempSync(join(tmpdir(), "melon-shell-sync-mac-"));
  homes.push(home);
  const identity = loadOrCreateDevice(home, "mac");
  // A device that writes records verbatim, as CloudSync.swift makes them.
  const model: Record<string, Record<string, RecordData>> = { spaces: {}, folders: {}, tabs: {}, tooltabs: {}, splits: {} };
  let incoming: RemoteChange[] = [];
  const mac: CloudService = new CloudService({
    home,
    identity: () => identity,
    host: {
      applyRemote: (changes) => {
        incoming.push(...changes);
        for (const c of changes) {
          if (c.data) model[c.collection]![c.id] = c.data;
          else delete model[c.collection]![c.id];
        }
        setImmediate(() => mac.sync.ack(changes));
      },
    },
    client: { config: () => ({ baseUrl: cloud!.base, build: { version: cloud!.version, key: cloud!.buildKey }, appName: "Melon" }), timeoutMs: 5000 },
    profile: () => ({ name: "mac", platform: "mac" }),
    sync: { debounceMs: 20, pollMs: 60_000, retryMs: 50 },
  });
  services.push(mac);
  const macMail = `mac-${Date.now()}@example.com`;
  const macSync = async () => {
    mac.sync.setSnapshot({ ready: true, ...structuredClone(model) } as SyncSnapshot);
    await mac.sync.syncNow();
    await sleep(40);
  };
  await mac.account.start(macMail);
  await mac.account.verify(cloud.codeFor(macMail));
  await mac.sync.syncNow();
  await mac.vault.createVault(true);
  const owner = mac.account.session!.deviceId;
  model.spaces = {
    a: { name: "Alpha", order: 2, accent: "AABBCC", ownerDeviceId: owner, environment: { kind: "local" }, folderPath: "/Users/x/p", environmentId: "ms2_abc", serverSpaceId: "a", serverName: "Studio", access: { account: true }, background: "flat light" },
    b: { name: "Beta", order: 0.5, environment: { kind: "none" }, access: { account: false } },
  };
  model.folders = { F: { spaceId: "a", name: "Work", order: 2, collapsed: false } };
  model.tabs = {
    x: { spaceId: "a", url: "https://x.test/now", title: "X", pinned: false, order: 3, listPinned: true, pinnedURL: "https://x.test/", pinnedTitle: "X home" },
    y: { spaceId: "a", url: "https://y.test/", title: "Y", pinned: false, order: 1.5, listPinned: true, pinnedURL: "https://y.test/", pinnedTitle: "Y" },
    z: { spaceId: "a", url: "https://z.test/", title: "Z", pinned: false, order: 7, splitId: "G" },
    w: { spaceId: "a", url: "https://w.test/", title: "W", pinned: false, order: 8, splitId: "G" },
    in: { spaceId: "a", url: "https://in.test/", title: "In", pinned: false, folderId: "F", order: 1 },
    fav: { spaceId: "a", url: "https://fav.test/", title: "Fav", pinned: true, order: 4 },
  };
  model.tooltabs = { T: { spaceId: "a", kind: "agents", title: "Agent", order: 9, runId: "run-1", params: { view: "diff" } } };
  model.splits = { G: { spaceId: "a", tree: { vertical: false, children: [{ tab: "w" }, { tab: "z" }], fractions: [0.3, 0.7] }, axisVertical: false, fractions: [0.3, 0.7] } };
  await macSync();
  await macSync();

  const pc = new Shell("pc");
  await pc.svc.account.start(macMail);
  await pc.svc.account.verify(cloud.codeFor(macMail));
  await pc.svc.sync.syncNow();
  await admit(mac, pc.svc);
  await settle(pc);
  incoming = [];
  await macSync();
  assert.deepEqual(incoming.map((c) => `${c.collection}/${c.id} ${JSON.stringify(c.data)}`), [], "the shell rewrote nothing it took in");
  assert.deepEqual(pc.spaces.map((s) => s.name), ["Beta", "Alpha"]);
  assert.match(pc.view()[1]!, /fav:fav pin:y,\[Work,in,\],x today:z,w,T split:w\+z/);
  const alpha = pc.spaces.find((s) => s.id === "a")!;
  assert.deepEqual(alpha.folder, { path: "/Users/x/p", environmentId: "ms2_abc", remoteSpaceId: "a" }, "bound to the Mac's server");
  assert.equal(alpha.background, "flat light");
  assert.equal(pc.tabs.tabs.find((x) => x.id === "T")!.url, "melon://agents/?run=run-1&view=diff");

  // The pc's own edits keep what it doesn't hold.
  incoming = [];
  pc.act({ type: "rename", id: "x", name: "Renamed" }, { type: "rename", id: "T", name: "My agent" }, { type: "update", id: "z", title: "Z (3)" });
  pc.spaces.find((s) => s.id === "a")!.name = "Alpha 2";
  await settle(pc);
  await macSync();
  assert.deepEqual(incoming.map((c) => `${c.collection}/${c.id}`).sort(), ["spaces/a", "tabs/x", "tooltabs/T"], "a title that changed on its own isn't sent");
  assert.deepEqual(model.spaces.a, { name: "Alpha 2", order: 2, accent: "AABBCC", ownerDeviceId: owner, environment: { kind: "local" }, folderPath: "/Users/x/p", environmentId: "ms2_abc", serverSpaceId: "a", serverName: "Studio", access: { account: true }, background: "flat light" });
  assert.equal(model.tabs.x!.url, "https://x.test/now");
  assert.equal(model.tabs.x!.pinnedTitle, "X home");
  assert.equal(model.tooltabs.T!.runId, "run-1");
  assert.deepEqual(model.tooltabs.T!.params, { view: "diff" });

  // Closing another device's tool tab here closes it everywhere.
  pc.act({ type: "close", id: "T", force: true });
  await settle(pc);
  await macSync();
  assert.equal(model.tooltabs.T, undefined);
});

test("a Space switched off is removed from the other devices only when asked to be", { timeout: 120_000 }, async (t) => {
  if (!cloud) return t.skip("no local melon-cloud (set MELON_CLOUD_DIR)");
  const owner = new Shell("owner");
  await owner.svc.account.start(`stop-${Date.now()}@example.com`);
  const mail = owner.svc.account.pendingEmail!;
  await owner.svc.account.verify(cloud.codeFor(mail));
  await owner.svc.sync.syncNow();
  await owner.svc.vault.createVault(true);
  owner.addSpace("k", "Keep");
  owner.addSpace("r", "Remove");
  owner.open("kt", "k");
  owner.open("rt", "r");
  await settle(owner);
  const other = new Shell("other");
  await other.svc.account.start(mail);
  await other.svc.account.verify(cloud.codeFor(mail));
  await other.svc.sync.syncNow();
  await admit(owner.svc, other.svc);
  await settle(owner, other);
  assert.deepEqual(other.spaces.map((s) => s.name), ["Keep", "Remove"]);

  for (const [id, mode] of [["k", "keepCopies"], ["r", "removeEverywhere"]] as const) {
    await owner.svc.sync.stopSpace(id, mode);
    // A snapshot the shell took before saving the Space's switch must not bring the records back.
    owner.push();
    owner.spaces.find((s) => s.id === id)!.sync = { enabled: false };
  }
  await settle(owner, other);
  assert.deepEqual(other.spaces.map((s) => s.name), ["Keep"]);
  assert.deepEqual(other.tabs.tabs.map((x) => x.id), ["kt"]);
  assert.deepEqual(owner.tabs.tabs.map((x) => x.id), ["kt", "rt"], "the Space stays where it was switched off");
  await quiet(owner, other);

  // Back on: it is sent again.
  owner.svc.sync.resumeSpace("r");
  owner.spaces.find((s) => s.id === "r")!.sync = { enabled: true };
  await settle(owner, other);
  assert.deepEqual(other.spaces.map((s) => s.name).sort(), ["Keep", "Remove"]);
});

test("a Space with a folder is shared: another device asks to open it, and follows when its sync is switched off", { timeout: 120_000 }, async (t) => {
  if (!cloud) return t.skip("no local melon-cloud (set MELON_CLOUD_DIR)");
  const owner = new Shell("owner");
  await owner.svc.account.start(`share-${Date.now()}@example.com`);
  const mail = owner.svc.account.pendingEmail!;
  await owner.svc.account.verify(cloud.codeFor(mail));
  await owner.svc.sync.syncNow();
  await owner.svc.vault.createVault(true);
  owner.addSpace("shared", "Shared", { folder: { path: "/tmp/project" } });
  owner.addSpace("plain", "Plain");
  owner.open("st", "shared");
  await settle(owner);
  const other = new Shell("other");
  await other.svc.account.start(mail);
  await other.svc.account.verify(cloud.codeFor(mail));
  await other.svc.sync.syncNow();
  await admit(owner.svc, other.svc);
  await settle(owner, other);
  const shares = async (s: Shell) => (await s.svc.client.json<{ shares: { spaceId: string; state: string }[]; grants: { state: string }[] }>("GET", "/v1/shares", { auth: true }));
  assert.deepEqual((await shares(owner)).shares.map((x) => `${x.spaceId}:${x.state}`), ["shared:active"], "the folderless Space isn't shared");

  await other.svc.client.json("POST", "/v1/shares/shared/access", { auth: true, body: {} });
  await owner.svc.sync.syncNow();
  const [grant] = owner.svc.shares.status().grants;
  assert.equal(grant?.spaceName, "Shared");
  assert.equal(grant?.deviceName, "other");
  assert.ok(grant?.edPub && grant.encPub);
  await owner.svc.shares.issue(grant!.grantId, "A".repeat(96));
  assert.deepEqual((await shares(other)).grants.map((g) => g.state), ["active"]);

  await owner.svc.sync.stopSpace("shared", "keepCopies");
  owner.spaces.find((s) => s.id === "shared")!.sync = { enabled: false };
  owner.push();
  await owner.svc.sync.syncNow();
  assert.equal((await shares(owner)).shares[0]!.state, "detached");
  await other.svc.sync.syncNow();
  assert.deepEqual(other.svc.shares.status().detach, ["shared"]);
  await other.svc.shares.done("shared");
  assert.deepEqual(other.svc.shares.status().detach, []);
  assert.ok(other.spaces.some((s) => s.id === "shared"), "the copy stays");
});
