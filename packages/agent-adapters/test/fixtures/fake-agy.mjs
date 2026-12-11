// A stand-in for `agy acp`: enough of the Agent Client Protocol to drive the runtime. FAKE_AGY=signed-out asks to sign in.
import { createInterface } from "node:readline";

const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => out({ method: "session/update", params: { sessionId: "sess-1", update: u } });
let model = "gemini-pro";
let asked = 100;
const waiting = new Map();
let cancelPrompt;

const session = () => ({
  configOptions: [{ id: "model", type: "select", currentValue: model, options: [{ value: "gemini-pro", name: "Gemini Pro" }, { value: "gemini-flash", name: "Gemini Flash" }] }],
  modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "auto" }] },
});

const ask = (toolCall) =>
  new Promise((resolve) => {
    const id = ++asked;
    waiting.set(id, resolve);
    out({ id, method: "session/request_permission", params: { sessionId: "sess-1", toolCall, options: [{ optionId: "once", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }] } });
  });

createInterface({ input: process.stdin }).on("line", async (line) => {
  const m = JSON.parse(line);
  if (!m.method) return waiting.get(m.id)?.(m.result);
  const reply = (result) => out({ id: m.id, result });
  switch (m.method) {
    case "initialize":
      return reply({ protocolVersion: 1, agentInfo: { version: "1.5.22" }, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { resume: {} } } });
    case "authenticate":
      if (process.env.FAKE_AGY === "signed-out") return process.stdout.write("Open the following link to authenticate the ACP server: https://accounts.google.com/x\n");
      return reply({});
    case "session/new":
      return reply({ sessionId: "sess-1", ...session() });
    case "session/resume":
      return reply(session());
    case "session/set_config_option":
      model = m.params.value;
      return reply({ configOptions: session().configOptions });
    case "session/set_mode":
      return reply({});
    case "session/cancel":
      return cancelPrompt?.();
    case "session/prompt": {
      const text = m.params.prompt[0].text;
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `model=${model} ` } });
      if (text === "wait") return (cancelPrompt = () => reply({ stopReason: "cancelled" }));
      const call = { toolCallId: "t1", title: "Run command", kind: "execute", status: "pending", rawInput: { CommandLine: "ls", Cwd: "/tmp" } };
      update({ sessionUpdate: "tool_call", ...call });
      const answer = await ask({ toolCallId: "t1" });
      update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", rawOutput: { combinedOutput: `answered ${answer.outcome.optionId}`, exitCode: 0 } });
      return reply({ stopReason: "end_turn" });
    }
    default:
      return out({ id: m.id, error: { code: -32601, message: "no" } });
  }
});
