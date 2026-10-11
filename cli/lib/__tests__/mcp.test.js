import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliPath = join(testDirectory, "..", "..", "bin", "measurably.js");

async function connectClient(t, clientOptions) {
  const stderr = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cliPath, "mcp"],
    cwd: join(testDirectory, "..", ".."),
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk) => stderr.push(String(chunk)));
  const client = new Client({ name: "measurably-test", version: "1.0.0" }, clientOptions);
  await client.connect(transport);
  t.after(async () => client.close());
  return { client, stderr };
}

function parsedResult(result) {
  assert.equal(result.isError, undefined);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  const parsed = JSON.parse(result.content[0].text);
  assert.deepEqual(result.structuredContent, parsed);
  return parsed;
}

test("stdio MCP exposes only the three deterministic local tools", async (t) => {
  const { client, stderr } = await connectClient(t);
  const listed = await client.listTools();

  assert.equal(client.getProtocolEra(), "legacy");
  assert.equal(client.getNegotiatedProtocolVersion(), "2025-11-25");
  assert.deepEqual(listed.tools.map((tool) => tool.name), [
    "score_prompt",
    "rewrite_prompt",
    "suggest_next_prompt",
  ]);
  for (const tool of listed.tools) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.additionalProperties, false);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  }
  assert.equal(stderr.join(""), "");
});

test("stdio MCP serves the current 2026 protocol as well as legacy hosts", async (t) => {
  const { client, stderr } = await connectClient(t, {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
  });
  assert.equal(client.getProtocolEra(), "modern");
  const result = parsedResult(await client.callTool({
    name: "score_prompt",
    arguments: { prompt: "Return a concise JSON implementation plan with three verified steps." },
  }));
  assert.equal(result.schema_version, "prompt-score.1");
  assert.equal(stderr.join(""), "");
});

test("stdio MCP scores, rewrites, and suggests without timestamps or persistence", async (t) => {
  const { client, stderr } = await connectClient(t);
  const prompt = "Build a JSON API with exactly three endpoints and return a concise test plan.";

  const firstScore = parsedResult(await client.callTool({
    name: "score_prompt",
    arguments: { prompt },
  }));
  const secondScore = parsedResult(await client.callTool({
    name: "score_prompt",
    arguments: { prompt },
  }));
  assert.deepEqual(firstScore, secondScore);
  assert.equal(firstScore.schema_version, "prompt-score.1");
  assert.equal(Object.hasOwn(firstScore, "timestamp"), false);
  assert.equal(Object.hasOwn(firstScore, "prompt"), false);

  const rewrite = parsedResult(await client.callTool({
    name: "rewrite_prompt",
    arguments: { prompt: "hey, can you please fix this", action: "polish" },
  }));
  assert.deepEqual(rewrite, {
    schema_version: "prompt-transformation.1",
    tier: "rules",
    action: "polish",
    prompt: "Please fix this",
    changed: true,
    notices: [
      "Processed locally with deterministic rules.",
      "Review bracketed placeholders before sending.",
    ],
  });

  const suggestion = parsedResult(await client.callTool({
    name: "suggest_next_prompt",
    arguments: {
      turns: [
        { role: "user", content: "Implement the endpoint." },
        { role: "assistant", content: "I implemented the endpoint, but no tests were run." },
      ],
    },
  }));
  assert.equal(suggestion.schema_version, "next-suggestion.1");
  assert.equal(suggestion.reason_id, "verify_implementation");
  assert.equal(stderr.join(""), "");
});

test("stdio MCP errors are bounded and never reflect private input", async (t) => {
  const { client, stderr } = await connectClient(t);
  const canary = "PRIVATE_MCP_CANARY";

  const invalid = await client.callTool({
    name: "rewrite_prompt",
    arguments: { prompt: canary, action: "unknown" },
  });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.content[0].text, "measurably_mcp_error: invalid_input");

  const extra = await client.callTool({
    name: "score_prompt",
    arguments: { prompt: "Score this prompt.", [canary]: canary },
  });
  assert.equal(extra.isError, true);
  assert.equal(extra.content[0].text, "measurably_mcp_error: invalid_input");

  const unknown = await client.callTool({ name: canary, arguments: {} });
  assert.equal(unknown.isError, true);
  assert.equal(unknown.content[0].text, "measurably_mcp_error: unknown_tool");

  const unsafe = await client.callTool({
    name: "score_prompt",
    arguments: { prompt: `${canary}\u0000` },
  });
  assert.equal(unsafe.isError, true);
  assert.equal(unsafe.content[0].text, "measurably_mcp_error: unsafe_control_character");

  const oversized = await client.callTool({
    name: "score_prompt",
    arguments: { prompt: "é".repeat(5_001) },
  });
  assert.equal(oversized.isError, true);
  assert.equal(oversized.content[0].text, "measurably_mcp_error: payload_too_large");

  const output = JSON.stringify([invalid, extra, unknown, unsafe, oversized]) + stderr.join("");
  assert.doesNotMatch(output, new RegExp(canary, "u"));
});

test("stdio MCP normalizes Windows CRLF but rejects lone carriage returns", async (t) => {
  const { client, stderr } = await connectClient(t);
  const score = parsedResult(await client.callTool({
    name: "score_prompt",
    arguments: { prompt: "Build the endpoint.\r\nReturn JSON." },
  }));
  assert.equal(score.prompt_length, "Build the endpoint.\nReturn JSON.".length);

  const rewrite = parsedResult(await client.callTool({
    name: "rewrite_prompt",
    arguments: { prompt: "hey, please review this\r\nand return JSON", action: "polish" },
  }));
  assert.doesNotMatch(rewrite.prompt, /\r/u);

  const suggestion = parsedResult(await client.callTool({
    name: "suggest_next_prompt",
    arguments: {
      turns: [
        { role: "user", content: "Implement the endpoint.\r\nInclude tests." },
        { role: "assistant", content: "I implemented it.\r\nNo tests were run." },
      ],
    },
  }));
  assert.equal(suggestion.reason_id, "verify_implementation");

  const invalid = await client.callTool({
    name: "score_prompt",
    arguments: { prompt: "private\rcontent" },
  });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.content[0].text, "measurably_mcp_error: unsafe_control_character");
  assert.equal(invalid.structuredContent, undefined);
  assert.equal(stderr.join(""), "");
});

test("CLI package excludes legacy capture sources and test files", () => {
  const cliDirectory = join(testDirectory, "..", "..");
  const npmCli = process.env.npm_execpath;
  const packed = spawnSync(npmCli ? process.execPath : process.platform === "win32" ? "npm.cmd" : "npm", [
    ...(npmCli ? [npmCli] : []), "pack", "--dry-run", "--json",
  ], {
    cwd: cliDirectory,
    encoding: "utf8",
    shell: !npmCli && process.platform === "win32",
  });
  assert.equal(packed.status, 0, packed.stderr);
  const packageReceipt = JSON.parse(packed.stdout)[0];
  const files = packageReceipt.files.map((entry) => entry.path).sort();

  assert.equal(packageReceipt.name, "measurably-cli");
  assert.equal(packageReceipt.version, "0.3.0");
  assert.ok(packageReceipt.unpackedSize < 1_000_000);
  assert.deepEqual(files, [
    "bin/measurably.js",
    "lib/api.js",
    "lib/config.js",
    "lib/doctor.js",
    "lib/hook-bridge.js",
    "lib/hook-config.js",
    "lib/integrations.js",
    "lib/local-model.js",
    "lib/mcp-server.js",
    "lib/package-metadata.js",
    "lib/prompt-actions.js",
    "lib/prompt-intelligence.js",
    "lib/scoring-engine.js",
    "package.json",
  ]);
  assert.equal(files.some((file) => file.includes("__tests__")), false);
  assert.equal(files.includes("prompttrackr.ts"), false);
  assert.equal(files.includes("setup-hooks.ts"), false);
});

test("MCP entry is lazy and the server has no network, persistence, or model adapters", () => {
  const serverSource = readFileSync(join(testDirectory, "..", "mcp-server.js"), "utf8");
  const cliSource = readFileSync(cliPath, "utf8");

  assert.doesNotMatch(
    serverSource,
    /(?:from|import\s*\()[^\n]*(?:node:(?:http|https|net|tls|fs|child_process)|\.\/(?:local-model|config|history|voice))|fetch\s*\(/iu,
  );
  assert.doesNotMatch(serverSource, /console\.(?:log|info|debug)\s*\(/u);
  assert.match(cliSource, /await import\("\.\.\/lib\/mcp-server\.js"\)/u);
  assert.doesNotMatch(cliSource, /^import .*mcp-server/mu);
});

test("MCP command rejects argv without reflecting it", () => {
  const canary = "PRIVATE_ARGV_CANARY";
  const result = spawnSync(process.execPath, [cliPath, "mcp", "--secret", canary], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "measurably_mcp_error: invalid_arguments\n");
});
