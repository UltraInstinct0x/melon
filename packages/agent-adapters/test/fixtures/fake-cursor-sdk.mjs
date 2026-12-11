// A stand-in for @cursor/sdk, loaded by the Grok worker in tests.
let runs = 0;
let release;

const models = [
  { id: "default", displayName: "Auto" },
  {
    id: "composer-2",
    displayName: "Composer 2",
    parameters: [
      { id: "effort", values: [{ value: "low" }, { value: "high" }] },
      { id: "fast", values: [{ value: "true" }, { value: "false" }] },
    ],
    variants: [{ isDefault: true, params: [{ id: "effort", value: "low" }, { id: "fast", value: "true" }] }],
  },
];

export const Cursor = {
  configure() {},
  me: async ({ apiKey }) => {
    if (apiKey !== "good") throw Object.assign(new Error("unauthorized"), { status: 401 });
    return { userEmail: "dev@example.com", apiKeyName: "Melon" };
  },
  models: { list: async () => models },
  auth: {
    login: async ({ store, onLoginUrl }) => {
      onLoginUrl("https://cursor.test/login");
      await store.save({ version: 1, backendUrl: "https://api.test", apiKey: "good", createdAtMs: 1 });
    },
  },
};

const agent = (agentId, options) => ({
  agentId,
  close() {},
  async send(message, { onDelta, model, mode, local }) {
    const text = typeof message === "string" ? message : message.text;
    let cancel;
    let steered;
    const done = new Promise((resolve) => {
      cancel = () => resolve({ status: "cancelled" });
      (async () => {
        const emit = (update) => onDelta({ update });
        await emit({ type: "thinking-delta", text: "hm" });
        await emit({ type: "thinking-completed" });
        await emit({ type: "text-delta", text: `agent=${agentId} mode=${mode} sandbox=${options.local.sandboxOptions.enabled} review=${options.local.autoReview} force=${Boolean(local?.force)} model=${JSON.stringify(model)}` });
        await emit({ type: "tool-call-started", callId: "c1", toolCall: { type: "shell", args: { command: "ls" } } });
        await emit({ type: "shell-output-delta", event: { case: "stdout", value: { data: "a.txt\n" } } });
        await emit({ type: "tool-call-completed", callId: "c1", toolCall: { type: "shell", args: { command: "ls" }, result: { status: "success", value: { exitCode: 0, stdout: "a.txt\n", stderr: "" } } } });
        await emit({ type: "turn-ended", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 0 } });
        if (text === "wait") steered = await new Promise((r) => (release = r));
        if (steered) await emit({ type: "text-delta", text: `steered: ${steered}` });
        resolve(text === "fail" ? { status: "error", error: { message: "usage limit reached" } } : { status: "finished", durationMs: 7 });
      })();
    });
    return {
      id: `run-${++runs}`,
      wait: () => done,
      cancel: async () => cancel(),
      steer: async (more) => (release?.(more), "steered"),
    };
  },
});

export const Agent = {
  create: async (options) => agent("agent-new", options),
  resume: async (id, options) => agent(id, options),
};
