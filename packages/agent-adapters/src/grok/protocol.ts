/**
 * Messages between Melon and the process that runs the Cursor SDK (worker.ts), over Node's IPC channel.
 * Ported from T3 Code's CursorAgentSdkWorkerProtocol (MIT, Copyright (c) 2026 T3 Tools Inc.).
 */
import type { AgentOptions, InteractionUpdate, ModelListItem, ModelSelection, StoredSdkCredentials } from "@cursor/sdk";

export type GrokCredentials = StoredSdkCredentials;

export type GrokRequest =
  /** Who this key belongs to and which models it may use. */
  | { id: number; op: "account"; apiKey: string }
  /** Browser sign-in: a `loginUrl` event, then the credential once the person finishes in the browser. */
  | { id: number; op: "login"; apiKeyName: string }
  | { id: number; op: "open"; operation: "create" | "resume"; agentId?: string; options: AgentOptions }
  | { id: number; op: "send"; message: GrokMessage; model: ModelSelection; mode: "agent" | "plan"; force?: boolean; summarize?: boolean }
  | { id: number; op: "steer"; text: string }
  | { id: number; op: "cancel" }
  | { id: number; op: "close" };

export interface GrokMessage {
  text: string;
  images?: Array<{ data: string; mimeType: string }>;
}

export interface GrokAccount {
  email?: string;
  apiKeyName?: string;
  models: ModelListItem[];
}

export interface GrokError {
  message: string;
  name?: string;
  code?: string;
  status?: number;
}

export interface GrokRunResult {
  status: "finished" | "error" | "cancelled" | "expired" | (string & {});
  durationMs?: number;
  error?: GrokError;
}

export type GrokReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: GrokError }
  | { event: "loginUrl"; url: string }
  | { event: "delta"; sendId: number; update: InteractionUpdate }
  | { event: "runDone"; sendId: number; result: GrokRunResult };
