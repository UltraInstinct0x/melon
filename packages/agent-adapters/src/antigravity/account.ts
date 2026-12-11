/** Antigravity's availability: is a usable `agy` here, is it signed in, which models does the account have. */
import type { ModelInfo, ProviderHealth } from "@melon/types";
import type { AcpSpawn } from "../acp/client.js";
import { ANTIGRAVITY_MIN_VERSION, findAntigravity, installAntigravity, type InstallOptions } from "./install.js";
import { writeAntigravitySignInScript } from "./profile.js";
import { ANTIGRAVITY_PREFIX, ANTIGRAVITY_SIGN_IN_REQUIRED, antigravityCatalog, connectAntigravity } from "./runtime.js";

export const ANTIGRAVITY_DEFAULT = `${ANTIGRAVITY_PREFIX}default`;

let home: string | undefined;
let spawnOverride: AcpSpawn | undefined;

/** Melon's Antigravity folder (the Core sets it): `<dir>/profile` is GEMINI_HOME, `<dir>/runtime` the download. */
export function setAntigravityHome(dir: string, override?: AcpSpawn): void {
  home = dir;
  spawnOverride = override;
}

export const antigravityHome = (): string => {
  if (!home) throw new Error("Antigravity's folder isn't set.");
  return home;
};
export const antigravityGeminiHome = (): string => `${antigravityHome()}/profile`;

const defaultModels = (): ModelInfo[] => [{ id: ANTIGRAVITY_DEFAULT, label: "Default", harness: "antigravity", available: true }];

export async function probeAntigravity(env: NodeJS.ProcessEnv = process.env): Promise<{ health: ProviderHealth; models: ModelInfo[]; signInCommand?: string }> {
  const checkedAt = Date.now();
  const missing = (message: string) => ({ health: { status: "missing" as const, installed: false, auth: "unknown" as const, message, checkedAt }, models: defaultModels() });
  if (!home) return missing("Antigravity isn't set up on this computer.");
  const binary = spawnOverride ? { path: spawnOverride.command, version: undefined, compatible: true } : await findAntigravity(home, env);
  if (!binary) return missing("Google's Antigravity runtime (`agy`) isn't installed.");
  const base = { installed: true, binaryPath: binary.path, ...(binary.version ? { version: binary.version } : {}), checkedAt };
  if (!binary.compatible)
    return { health: { ...base, status: "warning", auth: "unknown", message: `Antigravity ${binary.version} is too old. Version ${ANTIGRAVITY_MIN_VERSION} or newer is needed: run \`agy update\`.` }, models: defaultModels() };
  const signInCommand = writeAntigravitySignInScript(antigravityGeminiHome(), binary.path);
  let connection;
  try {
    ({ connection } = await connectAntigravity({ binary: binary.path, geminiHome: antigravityGeminiHome(), cwd: home, env: env as Record<string, string>, spawnOverride, bootTimeoutMs: 20_000 }));
    const session = await connection.request("session/new", { cwd: home, mcpServers: [] }, 20_000);
    const catalog = antigravityCatalog(session);
    const efforts = catalog.efforts.length ? { efforts: catalog.efforts, ...(catalog.effort ? { defaultEffort: catalog.effort } : {}) } : {};
    const models = catalog.models.map((m): ModelInfo => ({ id: ANTIGRAVITY_PREFIX + m.value, label: m.name, harness: "antigravity", available: true, ...(m.description ? { description: m.description } : {}), ...efforts }));
    return { health: { ...base, status: "ready", auth: "authenticated", authMethod: "subscription" }, models: [...defaultModels(), ...models], signInCommand };
  } catch (e) {
    const message = String((e as Error).message ?? e);
    const signedOut = message === ANTIGRAVITY_SIGN_IN_REQUIRED || /no browser is available/i.test(message);
    return {
      health: {
        ...base,
        status: signedOut ? "warning" : "error",
        auth: signedOut ? "unauthenticated" : "unknown",
        message: signedOut ? "Sign in to Antigravity with your Google account." : `Antigravity couldn't be checked: ${message.slice(0, 160)}`,
      },
      models: defaultModels(),
      signInCommand,
    };
  } finally {
    connection?.kill();
  }
}

export const installManagedAntigravity = (o?: InstallOptions) => installAntigravity(antigravityHome(), o);
