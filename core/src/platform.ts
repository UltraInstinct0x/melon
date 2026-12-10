/**
 * The Core's platform differences in one place (docs/PORTING.md): where it keeps its data, which shell a terminal
 * starts, how paths are written on the wire and how a folder is zipped. Every function takes the platform and the
 * environment as arguments with real defaults, so each branch is testable on any machine.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";

type Env = Readonly<Record<string, string | undefined>>;

const paths = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/** The app's data folder when MELON_HOME isn't set. */
export function defaultHome(platform: NodeJS.Platform = process.platform, env: Env = process.env, home = homedir()): string {
  const p = paths(platform);
  if (platform === "darwin") return p.join(home, "Library", "Application Support", "Melon");
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "Melon");
  // XDG: a relative XDG_DATA_HOME is invalid and ignored.
  const data = env.XDG_DATA_HOME && p.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : p.join(home, ".local", "share");
  return p.join(data, "melon");
}

/** `current` with the folders of `fresh` it lacks appended (Windows paths compare without case or a trailing `\\`). */
export function addPathEntries(current: string, fresh: string): string {
  const key = (e: string) => e.trim().replace(/\\+$/, "").toLowerCase();
  const have = new Set(current.split(";").map(key));
  const added = fresh.split(";").filter((e) => {
    const k = key(e);
    if (!k || have.has(k)) return false;
    have.add(k);
    return true;
  });
  return [current.replace(/;+$/, ""), ...added].filter(Boolean).join(";");
}

/**
 * Windows: a program installed while Melon runs is only on the PATH of processes started afterwards. Take the new
 * folders from the system's and the person's saved PATH into this process, so it (and new terminals) finds them.
 */
export function refreshWindowsPath(): Promise<void> {
  if (process.platform !== "win32") return Promise.resolve();
  const script = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
  return new Promise((resolve) => {
    execFile(defaultShell("win32", {}), ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 10_000 }, (err, stdout) => {
      if (!err) process.env.PATH = addPathEntries(process.env.PATH ?? "", stdout.trim());
      resolve();
    });
  });
}

/** The person's home folder as the terminal should see it (`HOME` is usually unset on Windows). */
export function userHome(platform: NodeJS.Platform = process.platform, env: Env = process.env, home = homedir()): string {
  return (platform === "win32" ? env.USERPROFILE : env.HOME) || home;
}

/**
 * The shell a new terminal starts. Windows: `MELON_SHELL`, else the PowerShell that ships with the system (PowerShell 7
 * is used when `exists` finds it). Elsewhere: `$SHELL`, else the platform's usual one.
 */
export function defaultShell(
  platform: NodeJS.Platform = process.platform,
  env: Env = process.env,
  exists: (path: string) => boolean = () => false,
): string {
  if (platform === "win32") {
    if (env.MELON_SHELL) return env.MELON_SHELL;
    const pwsh = win32.join(env.ProgramFiles || "C:\\Program Files", "PowerShell", "7", "pwsh.exe");
    if (exists(pwsh)) return pwsh;
    return win32.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  }
  if (env.SHELL) return env.SHELL;
  return platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

/** A shell's name for a tab title: `pwsh` for `C:\…\pwsh.exe`, `zsh` for `/bin/zsh`. */
export function shellName(shell: string): string {
  const base = shell.split(/[/\\]/).pop() || "shell";
  return base.replace(/\.exe$/i, "");
}

/** A path relative to a Space is always written with `/`, whatever the machine (clients and links expect it). */
export function wirePath(rel: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? rel.replace(/\\/g, "/") : rel;
}

/** Whether `abs` is `root` or inside it (both already resolved). Windows compares case-insensitively. */
export function isInside(root: string, abs: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = paths(platform);
  const rel = p.relative(root, abs);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

export interface RevealCommand {
  command: string;
  args: string[];
  /** Pass the arguments to the program unquoted (Windows). */
  verbatim?: boolean;
}

/**
 * How to show `abs` selected in the system's file manager; the commands are tried in order until one works. Linux asks
 * the desktop's file manager over D-Bus and, without one, opens the folder.
 */
export function revealCommands(abs: string, platform: NodeJS.Platform = process.platform, env: Env = process.env): RevealCommand[] {
  if (platform === "darwin") return [{ command: "open", args: ["-R", abs] }];
  if (platform === "win32") {
    // Explorer reads its own command line: only the path is quoted (a Windows path can't hold a quote).
    return [{ command: win32.join(env.SystemRoot || "C:\\Windows", "explorer.exe"), args: [`/select,"${abs}"`], verbatim: true }];
  }
  // dbus-send splits a string array on commas.
  const url = pathToFileURL(abs).href.replace(/,/g, "%2C");
  const show = ["--session", "--print-reply", "--dest=org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems"];
  return [
    { command: "dbus-send", args: [...show, `array:string:${url}`, "string:"] },
    { command: "xdg-open", args: [posix.dirname(abs)] },
  ];
}

export interface ZipCommand {
  command: string;
  args: string[];
  /** Where to run it; `undefined` when the arguments name their own folders. */
  cwd?: string;
  /** Exit codes that still mean an archive was written. */
  ok: number[];
}

/**
 * The commands that write `items` (absolute paths) into the zip `file`, each under its own name. `"-"` writes to
 * stdout (one item only). Windows has no `zip`; its bundled `tar` (libarchive) writes zip archives.
 */
export function zipCommands(file: string, items: string[], platform: NodeJS.Platform = process.platform, env: Env = process.env): ZipCommand[] {
  const p = paths(platform);
  if (platform === "win32") {
    const tar = win32.join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    return [{ command: tar, args: ["--format", "zip", "-cf", file, ...items.flatMap((i) => ["-C", p.dirname(i), p.basename(i)])], ok: [0] }];
  }
  // zip adds to the archive it's given, so each item runs from its own folder and keeps just its name.
  // 12 = "nothing to do" (an empty folder): an empty archive is still an answer.
  return items.map((i) => ({ command: "zip", args: ["-r", "-q", file, p.basename(i)], cwd: p.dirname(i), ok: [0, 12] }));
}

/**
 * Whether `path` names a Windows named pipe, where the Core's local socket lives on Windows. A pipe is not a file: it has
 * no mode, inode or leftover to remove, it goes away with its process, and Windows' default access list lets only its
 * owner (and administrators) write to it. The launcher gives each run its own random name.
 */
export function isNamedPipe(path: string): boolean {
  return /^\\\\[.?]\\pipe\\/i.test(path);
}

/**
 * Whether the module at `moduleUrl` is the program Node was started with (`process.argv[1]`). A Windows path is not
 * what follows `file://` in its URL, so the path is turned into a URL rather than pasted into one.
 */
export function isEntry(moduleUrl: string, argv1: string | undefined, platform: NodeJS.Platform = process.platform): boolean {
  return !!argv1 && pathToFileURL(argv1, { windows: platform === "win32" }).href === moduleUrl;
}
