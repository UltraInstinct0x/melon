/**
 * Saving Space files into a folder on this machine ("Download to Folder…"): the Core shows the system's folder dialog
 * once, and then writes every chosen file and folder there itself (reading from an SSH Space when it is one), so nothing
 * asks again per file and the web page needs no file-system permission of its own.
 */
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { stat } from "node:fs/promises";

export interface DialogCommand {
  command: string;
  args: string[];
}

/** The commands that show a "choose a folder" dialog on `platform`, best first; each prints the chosen path. */
export function folderDialogCommands(platform: NodeJS.Platform, title: string, start: string): DialogCommand[] {
  if (platform === "darwin") {
    const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return [
      {
        command: "osascript",
        args: [
          "-e",
          `tell current application to activate`,
          "-e",
          `POSIX path of (choose folder with prompt "${esc(title)}" default location (POSIX file "${esc(start)}"))`,
        ],
      },
    ];
  }
  if (platform === "win32") {
    const q = (s: string) => s.replace(/'/g, "''");
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "$f = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }",
      "$f.Show()",
      `$d = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${q(title)}'; SelectedPath = '${q(start)}'; ShowNewFolderButton = $true }`,
      "if ($d.ShowDialog($f) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
      "$f.Dispose()",
    ].join("; ");
    return [{ command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script] }];
  }
  return [
    { command: "zenity", args: ["--file-selection", "--directory", `--title=${title}`, `--filename=${start.replace(/\/?$/, "/")}`] },
    { command: "kdialog", args: ["--getexistingdirectory", start, "--title", title] },
  ];
}

/** Ask the user for a folder. Resolves to its path, null when they cancel; rejects when no dialog can be shown. */
export async function pickFolder(title: string): Promise<string | null> {
  const downloads = join(homedir(), "Downloads");
  const start = await stat(downloads).then(() => downloads, () => homedir());
  let lastError: unknown = null;
  for (const c of folderDialogCommands(process.platform, title, start)) {
    const r = await new Promise<{ out: string; code: number | null; missing: boolean }>((resolve) => {
      execFile(c.command, c.args, { timeout: 30 * 60 * 1000, windowsHide: true }, (err, stdout) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null;
        resolve({ out: String(stdout ?? ""), code: e ? (typeof e.code === "number" ? e.code : -1) : 0, missing: e?.code === "ENOENT" });
      });
    });
    if (r.missing) {
      lastError = new Error(`${c.command} isn't installed`);
      continue;
    }
    const path = r.out.trim().replace(/[\r\n]+$/, "");
    if (r.code === 0 && path) return path.length > 1 ? path.replace(/[\\/]+$/, "") || path : path;
    return null; // cancelled (osascript exits 1, zenity 1, an empty answer from the others)
  }
  throw lastError ?? new Error("No folder dialog is available on this system.");
}

/** A name not taken yet by `exists`: "report.pdf" → "report (1).pdf" → "report (2).pdf". */
export async function freeName(name: string, exists: (n: string) => Promise<boolean>): Promise<string> {
  if (!(await exists(name))) return name;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 1; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!(await exists(candidate))) return candidate;
  }
}

/** Offer a file as a browser download: a link only this Core serves (`GET /__melon/dl/<token>`, half an hour), read in
 *  pieces by `read` (a local file, an SSH host, or another server's Core). */
export function registerDownloadLink(
  ctx: { runtime: { fileDownload?: unknown; fileDownloads?: Map<string, { name: string; size: number; at: number; read: (o: number, l: number) => Promise<Buffer> }> } },
  file: { name: string; size: number; read: (offset: number, length: number) => Promise<Buffer> },
): string {
  const links = (ctx.runtime.fileDownloads ??= new Map());
  ctx.runtime.fileDownload ??= (token: string) => links.get(token);
  for (const [k, v] of links) if (Date.now() - v.at > 30 * 60_000) links.delete(k);
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  links.set(token, { ...file, at: Date.now() });
  return `/__melon/dl/${token}`;
}
