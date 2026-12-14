/**
 * When this window sends what it has and takes in what other devices changed (Windows/Linux), without React or the bridge,
 * so the Core's tests run the very same code. The two never overlap: halfway through applying, what is here is neither the
 * old state nor the new one, and sending it would undo the other device's change.
 */
import type { TabsAction, TabsState } from "@melon/shell-model";
import { adoptImageIcon } from "./spaceIcons.js";
import { readLocation, relinquishes } from "./spaceLocation.js";
import type { Space } from "./spaces.js";
import { isUntouched, rankedByOrder, remoteAction, spacePatch, type Pending } from "./syncModel.js";

export interface SyncLoopIO {
  call<T>(method: string, params?: object, timeout?: number): Promise<T>;
  /** The tabs and Spaces as last rendered. */
  tabs(): TabsState;
  spaces(): readonly Space[];
  me(): string | undefined;
  /** The Space this computer made on its first run. */
  firstSpace?(): string | undefined;
  /** What `cloud.snapshot` sends now. */
  snapshot(): object;
  dispatch(action: TabsAction): void;
  reloadSpaces(): Promise<void>;
  extras?(changes: Pending["changes"], spaces: readonly Space[]): void;
}

export class SyncLoop {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private taking = false;
  private again = false;
  private held = false;
  private stopped = false;

  constructor(
    private io: SyncLoopIO,
    private delays = { push: 1000, render: 50 },
  ) {}

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /**
   * Something changed here: sent about a second later. One already waiting is left to go, never started over: a page that
   * renames itself twice a second kept putting the push off, and nothing at all was sent while it was open.
   */
  changed(): void {
    if (this.stopped || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.push();
    }, this.delays.push);
  }

  async push(): Promise<void> {
    if (this.stopped) return;
    if (this.taking) {
      this.held = true;
      return;
    }
    await this.io.call("cloud.snapshot", this.io.snapshot(), 10_000).catch(() => undefined);
  }

  /** Applies what other devices changed, then sends what is here. */
  async take(): Promise<void> {
    if (this.stopped) return;
    if (this.taking) {
      this.again = true;
      return;
    }
    this.taking = true;
    let took = false;
    try {
      do {
        this.again = false;
        took = (await this.apply()) || took;
      } while (this.again && !this.stopped);
    } catch {
      // Tried again on the next round.
    } finally {
      this.taking = false;
      if (took || this.held) {
        this.held = false;
        void this.push();
      }
    }
  }

  /**
   * The empty Space made on first run, on a computer that joins an account with Spaces of its own: it was never sent
   * (SyncSnapshot.untouchedSpaces) and goes once theirs are here.
   */
  private async dropFirstSpace(all: readonly Space[]): Promise<void> {
    const first = all.find((s) => s.id === this.io.firstSpace?.());
    if (!first || all.length < 2 || !isUntouched(this.io.tabs(), first)) return;
    const { records } = await this.io.call<{ records: { id: string }[] }>("cloud.sync.records", { collection: "spaces" }, 8000);
    if (records.some((r) => r.id === first.id) || !records.length) return;
    await this.io.call("spaces.delete", { id: first.id }, 8000).catch(() => undefined);
  }

  private async apply(): Promise<boolean> {
    const { io } = this;
    const { changes, orders = {}, splitGroups = [] } = await io.call<Pending>("cloud.sync.pending", {}, 6000);
    if (!changes?.length) return false;
    const up = (c: string) => changes.filter((x) => x.collection === c && x.data);
    const gone = (c: string) => changes.filter((x) => x.collection === c && !x.data).map((x) => x.id);
    const list = () => io.call<Space[]>("spaces.list", {}, 4000);

    let spaces = io.spaces();
    /** Spaces whose change couldn't be saved: left pending, to be tried again (acknowledged, they'd read as deleted here). */
    const failed = new Set<string>();
    const touched = changes.some((c) => c.collection === "spaces");
    if (touched) {
      // The Core's list, not the one last rendered: a Space created twice gets another id.
      const mySpaces = new Map((await list()).map((s) => [s.id as string, s]));
      const deviceId = io.me();
      let defaultProfile: string | undefined;
      if (up("spaces").some((c) => c.data!.ownProfile === false)) {
        const profiles = await io.call<{ id: string; name: string }[]>("profiles.list", {}, 4000);
        defaultProfile = (profiles.find((p) => p.name === "Default") ?? profiles[0])?.id;
      }
      for (const c of up("spaces").sort((a, b) => (orders[a.id] ?? 0) - (orders[b.id] ?? 0))) {
        const d = c.data!;
        adoptImageIcon(d.icon, d.iconImage);
        const mine = mySpaces.get(c.id);
        const patch = spacePatch(mine, c.id, d, c.previous, deviceId, defaultProfile, c.deviceId);
        // Moved away from this computer on another device: it stops serving the Space to others.
        const moved = (patch as { location?: unknown }).location;
        const location = readLocation(moved);
        if (location && relinquishes(mine, location, deviceId)) await io.call("remote.revokeSpaceAccess", { spaceId: c.id }, 30_000).catch(() => undefined);
        try {
          if (mine) await io.call("spaces.update", { id: c.id, patch }, 8000);
          else {
            await io.call("spaces.create", { id: c.id, ...patch, folder: patch.folder ?? undefined }, 8000);
            // Creating a Space keeps only the fields it knows; where it runs is set after.
            if (moved !== undefined) await io.call("spaces.update", { id: c.id, patch: { location: moved } }, 8000);
          }
        } catch {
          failed.add(c.id);
        }
      }
      await this.dropFirstSpace(await list());
      const all = await list();
      // The last Space is never taken away: a window always has one.
      let left = all.length;
      for (const id of gone("spaces")) {
        if (left <= 1 || !all.some((s) => s.id === id)) continue;
        left--;
        await io.call("spaces.delete", { id }, 8000).catch(() => failed.add(id));
      }
      const ids = all.map((s) => s.id as string).filter((id) => !gone("spaces").includes(id));
      const ranked = rankedByOrder(ids, orders);
      if (ranked.join() !== ids.join()) await io.call("spaces.reorder", { order: ranked }, 8000).catch(() => undefined);
      spaces = await list();
      await io.reloadSpaces();
    }

    // The extras go to the profiles of the Spaces this computer has (those just made from this batch included).
    io.extras?.(
      changes.filter((c) => c.collection === "history" || c.collection === "extensions" || c.collection === "passwords"),
      spaces,
    );
    io.dispatch(remoteAction({ changes, orders, splitGroups }, io.tabs(), spaces));
    const done = changes.filter((c) => !(c.collection === "spaces" && failed.has(c.id)));
    await io.call("cloud.sync.ack", { changes: done.map(({ collection, id, hlc }) => ({ collection, id, hlc })) }, 8000);
    // The new state is read once it has been rendered.
    await new Promise((r) => setTimeout(r, this.delays.render));
    return true;
  }
}
