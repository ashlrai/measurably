import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test, { afterEach } from "node:test";

import {
  loadPreparedSourceSet,
  prepareSourceBuild,
} from "../local-setup/prepared-source-build.mjs";

const roots = [];
const clients = [
  ["measurably-next", "MEASURABLY_NEXT_SHA256", "MEASURABLY_NEXT_CDHASH", "1"],
  ["measurably-codex-hook-client", "MEASURABLY_CODEX_HOOK_SHA256", "MEASURABLY_CODEX_HOOK_CDHASH", "2"],
  ["measurably-claude-hook-client", "MEASURABLY_CLAUDE_HOOK_SHA256", "MEASURABLY_CLAUDE_HOOK_CDHASH", "3"],
];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const repositoryRoot = mkdtempSync(join(tmpdir(), "measurably-prepared-source-"));
  roots.push(repositoryRoot);
  writeFileSync(join(repositoryRoot, "Cargo.toml"), "[workspace]\n", { mode: 0o600 });
  return {
    repositoryRoot,
    release: join(repositoryRoot, "target", "release"),
    output: join(repositoryRoot, "target", "release", "prepared-source.json"),
  };
}

function digest(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function writeExecutable(filePath, contents) {
  mkdirSync(join(filePath, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, contents, { mode: 0o700 });
  chmodSync(filePath, 0o700);
}

function successfulRunner(ctx, hooks = {}) {
  const calls = [];
  const runner = (command, args, options) => {
    calls.push({ command, args: [...args], env: { ...options.env }, timeoutMs: options.timeoutMs });
    if (command === "cargo" && args.includes("measurably-cli-next")) {
      for (const [binary] of clients) writeExecutable(join(ctx.release, binary), `client:${binary}`);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (command === "/usr/bin/codesign") {
      const binary = basename(args.at(-1));
      const record = clients.find(([name]) => name === binary);
      return { status: 0, stdout: "", stderr: `Executable=${binary}\nCDHash=${record[3].repeat(40)}\n` };
    }
    if (command === "cargo" && args.includes("measurably-agent")) {
      for (const [binary, shaEnv, cdhashEnv, identity] of clients) {
        assert.equal(options.env[shaEnv], digest(join(ctx.release, binary)));
        assert.equal(options.env[cdhashEnv], identity.repeat(40));
      }
      hooks.duringAgentBuild?.(ctx);
      writeExecutable(join(ctx.release, "measurably-agent"), "agent:embedded-client-identities");
      return { status: 0, stdout: "", stderr: "" };
    }
    throw new Error(`unexpected command: ${command} ${args.join(" ")}`);
  };
  return { runner, calls };
}

test("the default command reports the two-stage plan without running a process", () => {
  const ctx = fixture();
  const plan = prepareSourceBuild(
    { repositoryRoot: ctx.repositoryRoot, output: ctx.output, apply: false },
    { platform: "darwin", runner: () => assert.fail("dry-run invoked runner") },
  );
  assert.equal(plan.mode, "plan");
  assert.deepEqual(plan.build_order, ["source-clients", "inspect-identities", "agent"]);
  assert.equal(plan.clients.nextClient, join(ctx.release, "measurably-next"));
});

test("apply builds and identifies all three clients before building the prepared agent", () => {
  const ctx = fixture();
  const fake = successfulRunner(ctx);
  const result = prepareSourceBuild(
    { repositoryRoot: ctx.repositoryRoot, output: ctx.output, apply: true },
    { platform: "darwin", runner: fake.runner, env: { SOURCE_DATE_EPOCH: "1" } },
  );
  assert.equal(result.mode, "applied");
  assert.equal(lstatSync(ctx.output).mode & 0o777, 0o600);
  const manifest = loadPreparedSourceSet(ctx.output);
  assert.equal(manifest.agent.sha256, digest(join(ctx.release, "measurably-agent")));
  assert.deepEqual(
    fake.calls.map(({ command, args }) => (
      command === "cargo" ? `cargo:${args[args.indexOf("--package") + 1]}` : `codesign:${basename(args.at(-1))}`
    )),
    [
      "cargo:measurably-cli-next",
      "codesign:measurably-next",
      "codesign:measurably-codex-hook-client",
      "codesign:measurably-claude-hook-client",
      "cargo:measurably-agent",
      "codesign:measurably-next",
      "codesign:measurably-codex-hook-client",
      "codesign:measurably-claude-hook-client",
    ],
  );
});

test("an invalid CDHash fails before the agent build and writes no manifest", () => {
  const ctx = fixture();
  const fake = successfulRunner(ctx);
  const runner = (command, args, options) => {
    const result = fake.runner(command, args, options);
    if (command === "/usr/bin/codesign") return { ...result, stderr: "CDHash=not-a-cdhash\n" };
    return result;
  };
  assert.throws(
    () => prepareSourceBuild(
      { repositoryRoot: ctx.repositoryRoot, output: ctx.output, apply: true },
      { platform: "darwin", runner },
    ),
    /prepared_source_cdhash_invalid/u,
  );
  assert.equal(fake.calls.some(({ args }) => args.includes("measurably-agent")), false);
});

test("a client changed while the agent builds invalidates the prepared set", () => {
  const ctx = fixture();
  const fake = successfulRunner(ctx, {
    duringAgentBuild() {
      writeExecutable(join(ctx.release, "measurably-next"), "external replacement");
    },
  });
  assert.throws(
    () => prepareSourceBuild(
      { repositoryRoot: ctx.repositoryRoot, output: ctx.output, apply: true },
      { platform: "darwin", runner: fake.runner },
    ),
    /prepared_source_client_changed_during_build/u,
  );
});

test("loading a prepared set rejects any later artifact replacement", () => {
  const ctx = fixture();
  const fake = successfulRunner(ctx);
  prepareSourceBuild(
    { repositoryRoot: ctx.repositoryRoot, output: ctx.output, apply: true },
    { platform: "darwin", runner: fake.runner },
  );
  writeExecutable(join(ctx.release, "measurably-next"), "later replacement");
  assert.throws(() => loadPreparedSourceSet(ctx.output), /prepared_source_artifact_changed/u);
});
