import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/native-validation.yml", import.meta.url)),
  "utf8",
);
const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../packaging/native-validation.json", import.meta.url)),
    "utf8",
  ),
);

const matrix = [
  ["macos-15", "aarch64-apple-darwin"],
  ["macos-15-intel", "x86_64-apple-darwin"],
  ["windows-11-arm", "aarch64-pc-windows-msvc"],
  ["windows-2025", "x86_64-pc-windows-msvc"],
  ["ubuntu-24.04-arm", "aarch64-unknown-linux-gnu"],
  ["ubuntu-24.04", "x86_64-unknown-linux-gnu"],
];

test("workflow is manual, read-only, and covers exactly the six native targets", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:\s*$/mu);
  assert.match(workflow, /^permissions:\n  contents: read\s*$/mu);
  assert.doesNotMatch(workflow, /^\s+(?:id-token|packages|attestations|deployments|actions): write\s*$/mu);

  for (const [runner, target] of matrix) {
    assert.equal((workflow.match(new RegExp(`^\\s+runner: ${runner}\\s*$`, "gmu")) ?? []).length, 1);
    assert.equal((workflow.match(new RegExp(`^\\s+target: ${target}\\s*$`, "gmu")) ?? []).length, 1);
  }
  assert.equal((workflow.match(/^\s+runner: /gmu) ?? []).length, matrix.length);
  assert.equal((workflow.match(/^\s+target: /gmu) ?? []).length, matrix.length);
  assert.deepEqual(
    manifest.targets.map(({ runner, rustTarget }) => [runner, rustTarget]),
    matrix,
  );
  assert.equal(manifest.artifactClass, "unsigned_validation");
  assert.equal(manifest.releaseAuthorized, false);
  assert.equal(manifest.installable, false);
  assert.equal(manifest.retentionDays, 7);
  assert.deepEqual(manifest.payload.binaries, [
    "measurably-agent",
    "measurably-desktop",
    "measurably-native-host",
    "measurably-next",
  ]);
  assert.equal(manifest.payload.rustSboms.length, 10);
  assert.ok(
    manifest.forbiddenProductionCapabilities.includes("release-attestation"),
  );
});

test("workflow builds raw production-feature binaries without hook clients or bundles", () => {
  assert.match(workflow, /tauri -- build --no-bundle --target/u);
  assert.match(workflow, /--package measurably-agent --bin measurably-agent/u);
  assert.match(workflow, /--package measurably-cli-next --bin measurably-next/u);
  assert.match(workflow, /--package measurably-native-host --bin measurably-native-host/u);
  assert.doesNotMatch(workflow, /--features\s+insecure-dev-bootstrap/u);
  assert.doesNotMatch(workflow, /--bin\s+measurably-(?:codex|claude)-hook-client/u);
  assert.match(workflow, /--override-filename native-validation\.cdx\s*$/mu);
});

test("workflow cannot publish, release, tag, sign, notarize, or install product artifacts", () => {
  assert.doesNotMatch(workflow, /actions\/(?:attest|create-release)|softprops\/action-gh-release/u);
  assert.doesNotMatch(workflow, /gh\s+release|cargo\s+publish|npm\s+publish|git\s+tag/u);
  assert.doesNotMatch(workflow, /codesign\s+(?!--display)|notarytool|signtool/u);
  assert.doesNotMatch(workflow, /tauri\s+.*(?:--bundles?\b|updater)/u);
  assert.match(workflow, /retention-days: 7/u);
});

test("third-party actions are pinned to full commit SHAs", () => {
  const uses = [...workflow.matchAll(/^\s+uses:\s+([^\s#]+)(?:\s+#.*)?$/gmu)].map((match) => match[1]);
  assert.ok(uses.length > 0);
  for (const action of uses) assert.match(action, /^[^@]+@[0-9a-f]{40}$/u);
});
