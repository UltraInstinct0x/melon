import { describe, expect, it } from "vitest";
import type { PlatformInfo } from "@melon/types";
import { installAndSignIn } from "./cards.js";

const claude = (installHint: string, powershell?: boolean) =>
  ({ id: "claude", label: "Claude", auth: "oauth", authHint: "claude auth login", installHint, powershell }) as PlatformInfo;
const codex = (powershell?: boolean) =>
  ({ id: "codex", label: "Codex", auth: "oauth", authHint: "codex login", installHint: "npm install -g @openai/codex", powershell }) as PlatformInfo;

describe("install and sign in", () => {
  it("chains with && in a POSIX shell", () => {
    expect(installAndSignIn(claude("curl -fsSL https://claude.ai/install.sh | bash"))).toBe(
      'curl -fsSL https://claude.ai/install.sh | bash && "$HOME/.local/bin/claude" auth login',
    );
    expect(installAndSignIn(codex())).toMatch(/^if command -v npm .*; fi && codex login$/);
  });
  it("is valid in Windows PowerShell, which has neither && nor command -v", () => {
    expect(installAndSignIn(claude("irm https://claude.ai/install.ps1 | iex", true))).toBe(
      'irm https://claude.ai/install.ps1 | iex; if ($?) { & "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login }',
    );
    const cmd = installAndSignIn(codex(true));
    expect(cmd).toContain("if (Get-Command npm -ErrorAction SilentlyContinue) { npm install -g @openai/codex; if ($?) { codex login } }");
    expect(cmd).not.toMatch(/&&|command -v/);
  });
});
