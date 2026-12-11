/**
 * The Grok Build account: Melon's own credential (separate from the desktop app and CLI, as in T3 Code), the
 * availability check, the model catalog and browser sign-in. `CURSOR_API_KEY` overrides the stored sign-in.
 */
import type { ModelListItem } from "@cursor/sdk";
import type { ProviderHealth } from "@melon/types";
import { GrokHost, type GrokHostOptions } from "./host.js";
import { grokModels } from "./model.js";
import type { GrokAccount, GrokCredentials } from "./protocol.js";

/** Where the credential JSON is kept (the Core gives its encrypted secret store). */
export interface GrokCredentialStore {
  load(): string | null;
  save(json: string): void;
  clear(): void;
}

let memory: string | null = null;
let store: GrokCredentialStore = {
  load: () => memory,
  save: (v) => void (memory = v),
  clear: () => void (memory = null),
};
let hostOptions: GrokHostOptions = {};
let catalog: ModelListItem[] = [];

export function setGrokCredentialStore(s: GrokCredentialStore): void {
  store = s;
}

/** Tests: the SDK module the workers load. */
export function setGrokSdkModule(sdkModule: string | undefined): void {
  hostOptions = sdkModule ? { sdkModule } : {};
  catalog = [];
}

export const grokCatalog = (): ModelListItem[] => catalog;
export const setGrokCatalog = (models: ModelListItem[]): void => void (catalog = models);

function stored(): GrokCredentials | undefined {
  try {
    const c = JSON.parse(store.load() ?? "null") as GrokCredentials | null;
    if (!c?.apiKey || (c.apiKeyExpiresAtMs && c.apiKeyExpiresAtMs <= Date.now())) return undefined;
    return c;
  } catch {
    return undefined;
  }
}

export function grokApiKey(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.CURSOR_API_KEY?.trim() || stored()?.apiKey;
}

export async function probeGrok(env: Record<string, string | undefined> = process.env): Promise<{ health: ProviderHealth; models: ReturnType<typeof grokModels> }> {
  const checkedAt = Date.now();
  const base = { installed: true, checkedAt };
  const apiKey = grokApiKey(env);
  const none = (status: ProviderHealth["status"], auth: ProviderHealth["auth"], message: string, installed = true) => ({
    health: { ...base, installed, status, auth, message },
    models: grokModels([]),
  });
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (process.versions.bun || major < 22 || (major === 22 && minor < 13))
    return none("missing", "unknown", process.versions.bun ? "Grok Build isn't available on this Melon Server yet." : "Grok Build needs Node 22.13 or newer.", false);
  if (!apiKey) return none("warning", "unauthenticated", "Sign in to Grok Build (a paid Grok Build plan is needed).");
  let host: GrokHost | undefined;
  try {
    host = new GrokHost(hostOptions);
    const account = await host.request<GrokAccount>({ op: "account", apiKey }, 15_000);
    catalog = account.models;
    return {
      health: {
        ...base,
        status: "ready",
        auth: "authenticated",
        authMethod: env.CURSOR_API_KEY ? "apikey" : "subscription",
        account: { email: account.email },
      },
      models: grokModels(catalog),
    };
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401 || status === 403) return none("warning", "unauthenticated", "The Grok Build sign-in was refused. Sign in again.");
    return none("error", "unknown", `Grok Build couldn't be checked: ${String((e as Error).message ?? e).slice(0, 160)}`);
  } finally {
    host?.kill();
  }
}

interface SignIn {
  host: GrokHost;
  url: Promise<string>;
  done: Promise<void>;
}
let signIn: SignIn | undefined;

/** Starts (or returns the running) browser sign-in; resolves with the page to open. */
export async function startGrokSignIn(onDone: (error?: Error) => void = () => {}): Promise<string> {
  if (signIn) return signIn.url;
  const host = new GrokHost(hostOptions);
  let gotUrl!: (u: string) => void;
  let noUrl!: (e: Error) => void;
  const url = new Promise<string>((res, rej) => ((gotUrl = res), (noUrl = rej)));
  host.onEvent = (e) => {
    if (e.event === "loginUrl") gotUrl(e.url);
  };
  const done = host.request<GrokCredentials>({ op: "login", apiKeyName: "Melon" }, 10 * 60_000).then(
    (credential) => {
      if (signIn?.host !== host) return;
      store.save(JSON.stringify(credential));
      signIn = undefined;
      host.kill();
      onDone();
    },
    (e: Error) => {
      noUrl(e);
      if (signIn?.host !== host) return;
      signIn = undefined;
      host.kill();
      onDone(e);
    },
  );
  signIn = { host, url, done };
  return url;
}

export function cancelGrokSignIn(): void {
  const s = signIn;
  signIn = undefined;
  s?.host.kill();
}

export function grokSignOut(): void {
  cancelGrokSignIn();
  store.clear();
  catalog = [];
}
