/**
 * Antigravity's private profile and process settings, as T3 Code sets them (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * its own GEMINI_HOME (sign-in and hooks kept apart from the person's), with their global rules, skills and MCP servers
 * linked in. Google's runtime is run unmodified.
 */
import { existsSync, lstatSync, mkdirSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Printed by `agy acp` on stdout (or stderr) when it needs a sign-in. */
export const ANTIGRAVITY_AUTH_PREFIX = "Open the following link to authenticate the ACP server: ";
export const ANTIGRAVITY_AUTH_METHOD = "oauth-personal";

const REMOVED = new Set([
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
  "AGY_ACP_CCPA_PROJECT",
  "AGY_ACP_ENABLE_OAUTH",
  "GEMINI_HOME",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "BROWSER",
  "PYTHONUNBUFFERED",
  "ELECTRON_RUN_AS_NODE",
]);

const USER_LINKS = ["AGENTS.md", "GEMINI.md", "config/skills.json", "config/mcp_config.json", "config/skills", "skills"];

export function antigravityEnv(geminiHome: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!REMOVED.has(k.toUpperCase())) env[k] = v;
  return {
    ...env,
    // The CLI keeps Google sign-ins in one keyring entry for every profile unless it believes it runs over SSH.
    SSH_CONNECTION: base.SSH_CONNECTION || "127.0.0.1 0 127.0.0.1 0",
    GEMINI_HOME: geminiHome,
    AGY_ACP_FORCE_FILE_STORAGE: "1",
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    // Sessions never open a browser on their own; signing in is the person's step.
    BROWSER: process.platform === "win32" ? "cmd /c exit" : "true",
    PYTHONUNBUFFERED: "1",
  };
}

export const antigravityArgs = (geminiHome: string): string[] => ["acp", "--gemini-dir", geminiHome, "--app-data-dir", "antigravity-acp"];

const present = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

export function prepareAntigravityProfile(geminiHome: string, userHome: string = homedir()): void {
  mkdirSync(geminiHome, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") return; // links need elevation there
  for (const name of USER_LINKS) {
    const target = join(userHome, ".gemini", name);
    const link = join(geminiHome, name);
    if (!existsSync(target) || present(link)) continue;
    mkdirSync(dirname(link), { recursive: true });
    try {
      symlinkSync(target, link);
    } catch {
      /* the session just runs without it */
    }
  }
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** A script the Sign In button runs in a terminal: `agy acp --login` against Melon's profile. */
export function writeAntigravitySignInScript(geminiHome: string, agy: string): string {
  prepareAntigravityProfile(geminiHome);
  const win = process.platform === "win32";
  const path = join(geminiHome, win ? "sign-in.cmd" : "sign-in.sh");
  const body = win
    ? `@echo off\r\nset "GEMINI_HOME=${geminiHome}"\r\nset "AGY_ACP_FORCE_FILE_STORAGE=1"\r\nset "AGY_CLI_DISABLE_AUTO_UPDATE=true"\r\nset "SSH_CONNECTION=127.0.0.1 0 127.0.0.1 0"\r\n"${agy}" acp --gemini-dir "${geminiHome}" --app-data-dir antigravity-acp --login\r\n`
    : `#!/bin/sh\nexport GEMINI_HOME=${quote(geminiHome)} AGY_ACP_FORCE_FILE_STORAGE=1 AGY_CLI_DISABLE_AUTO_UPDATE=true\nexport SSH_CONNECTION="\${SSH_CONNECTION:-127.0.0.1 0 127.0.0.1 0}"\nexec ${quote(agy)} acp --gemini-dir ${quote(geminiHome)} --app-data-dir antigravity-acp --login\n`;
  writeFileSync(path, body);
  if (!win) chmodSync(path, 0o755);
  return win ? `& "${path}"` : quote(path);
}
