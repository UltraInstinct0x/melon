/**
 * This computer's folders for the Space editor's folder browser on Windows and Linux (macOS reads them in the app:
 * SpaceLocationDialogs.swift `LocalFolders`): one folder's subfolders, and the places listed beside them.
 */
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";

type Place = { title: string; path: string; kind: "home" | "folder" | "disk" | "drive" };

const WINDOWS = process.platform === "win32";

export async function listLocalDir(raw?: string): Promise<{ path: string; dirs: string[]; home: string; places: Place[] }> {
  const home = homedir();
  const text = (raw ?? "").trim();
  const asked = !text || text === "~" ? home : /^~[\\/]/.test(text) ? join(home, text.slice(2)) : text;
  // "C:" alone means the drive's current folder to Windows: the person means its root.
  const path = resolve(home, WINDOWS && /^[A-Za-z]:$/.test(asked) ? `${asked}\\` : asked);
  const entries = await readdir(path, { withFileTypes: true });
  const names: string[] = [];
  for (const e of entries) {
    // Windows keeps system folders ($Recycle.Bin) and, as links, old names of the user's folders; neither is a project.
    if (WINDOWS && (e.name.startsWith("$") || e.name === "System Volume Information")) continue;
    if (e.isDirectory()) names.push(e.name);
    else if (!WINDOWS && e.isSymbolicLink() && (await stat(join(path, e.name)).then((s) => s.isDirectory(), () => false))) names.push(e.name);
  }
  const dirs = names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  return { path, dirs, home, places: await places(home) };
}

async function places(home: string): Promise<Place[]> {
  const out: Place[] = [{ title: "Home", path: home, kind: "home" }];
  for (const name of ["Developer", "Projects", "Code", "GitHub", "source", "Desktop", "Documents", "Downloads"]) {
    const path = join(home, name);
    if (existsSync(path)) out.push({ title: name, path, kind: "folder" });
  }
  if (WINDOWS) {
    for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
      if (existsSync(`${letter}:\\`)) out.push({ title: `${letter}:`, path: `${letter}:\\`, kind: "drive" });
    }
  } else {
    out.push({ title: "Computer", path: "/", kind: "disk" });
    for (const root of [join("/media", userInfo().username), join("/run/media", userInfo().username), "/mnt"]) {
      for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory()) out.push({ title: e.name, path: join(root, e.name), kind: "drive" });
      }
    }
  }
  return out;
}
