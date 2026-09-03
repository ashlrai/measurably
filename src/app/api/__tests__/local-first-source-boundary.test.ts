import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function source(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf8");
}

describe("local-first capture boundaries", () => {
  it("keeps automatic extension scoring local and derived-only", () => {
    const background = source("extension/background.js");
    const baseCapture = source("extension/content-scripts/_base.js");
    const universalCapture = source("extension/content-scripts/universal.js");
    const scoredHandler = background.match(
      /case "PROMPT_SCORED":([\s\S]*?)case "GET_TODAY_STATS":/
    )?.[1];

    expect(scoredHandler).toBeDefined();
    expect(scoredHandler).not.toContain("api/ai/score");
    for (const capture of [baseCapture, universalCapture]) {
      expect(capture).toContain('type: "PROMPT_SCORED"');
      expect(capture).not.toContain("rawPrompt");
    }
    expect(baseCapture).not.toContain("text.slice(0, 40)");
    expect(background).not.toMatch(/rawPrompt:\s*payload\.rawPrompt/);
    expect(background).not.toContain("syncBody.rawPrompt");
    expect(background).toContain("enabled: false");
    expect(background).not.toContain("rewritten: data.rewritten");
    expect(background).toContain('"rewriteHistory"');
    expect(background).toContain('error: "secure_pairing_required"');
    expect(background).toContain("REMOTE_EXTENSION_SERVICES_ENABLED = false");
  });

  it("sends only derived metrics from the Claude Code hook", () => {
    const hook = source("src/lib/cli-tracker/claude-code-hook.ts");
    const syncCall = hook.match(
      /fetch\(`\$\{apiUrl\}\/api\/cli-sync`([\s\S]*?)return response\.ok/
    )?.[1];

    expect(syncCall).toBeDefined();
    expect(syncCall).not.toContain("promptText");
    expect(syncCall).not.toContain("scoredPrompt.text");
  });
});
