import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/native-validation.yml", import.meta.url),
  ),
  "utf8",
);
const agentSource = readFileSync(
  fileURLToPath(
    new URL("../../crates/measurably-agent/src/lib.rs", import.meta.url),
  ),
  "utf8",
);
const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../packaging/native-validation.json", import.meta.url),
    ),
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
  assert.match(workflow, /^on:\n  workflow_dispatch:\s*\n  pull_request:/mu);
  assert.match(workflow, /^permissions:\n  contents: read\s*$/mu);
  assert.doesNotMatch(
    workflow,
    /^\s+(?:id-token|packages|attestations|deployments|actions): write\s*$/mu,
  );

  for (const [runner, target] of matrix) {
    assert.equal(
      (workflow.match(new RegExp(`^\\s+runner: ${runner}\\s*$`, "gmu")) ?? [])
        .length,
      1,
    );
    assert.equal(
      (workflow.match(new RegExp(`^\\s+target: ${target}\\s*$`, "gmu")) ?? [])
        .length,
      1,
    );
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

test("workflow validates pull requests and aggregates every matrix cell", () => {
  assert.match(workflow, /^  pull_request:\n    paths:/mu);
  assert.match(workflow, /require-all-native-targets:/u);
  assert.match(workflow, /needs: build-unsigned-validation/u);
  assert.match(workflow, /if: always\(\)/u);
  assert.match(workflow, /test "\$MATRIX_RESULT" = "success"/u);
});

test("workflow installs and verifies required native runner tools", () => {
  assert.match(workflow, /apt-get install -y --no-install-recommends/u);
  assert.match(
    workflow,
    /choco install nasm --yes --no-progress --limit-output/u,
  );
  assert.match(
    workflow,
    /choco install strawberryperl --yes --no-progress --limit-output/u,
  );
  assert.match(workflow, /Get-ChildItem/u);
  assert.match(workflow, /OPENSSL_SRC_PERL=/u);
  assert.match(workflow, /Locale::Maketext::Simple/u);
  assert.match(
    workflow,
    /Chocolatey reported success but nasm\.exe is unavailable/u,
  );
  assert.match(
    workflow,
    /Microsoft\.VisualStudio\.Component\.VC\.Tools\.ARM64/u,
  );
  assert.match(workflow, /Get-Command \$tool -ErrorAction SilentlyContinue/u);
});

test("workflow builds raw production-feature binaries without hook clients or bundles", () => {
  assert.match(workflow, /tauri -- build --no-bundle --target/u);
  assert.match(workflow, /--package measurably-agent --bin measurably-agent/u);
  assert.match(
    workflow,
    /--package measurably-cli-next --bin measurably-next/u,
  );
  assert.match(
    workflow,
    /--package measurably-native-host --bin measurably-native-host/u,
  );
  assert.doesNotMatch(workflow, /--features\s+insecure-dev-bootstrap/u);
  assert.doesNotMatch(
    workflow,
    /--bin\s+measurably-(?:codex|claude)-hook-client/u,
  );
  assert.match(workflow, /--override-filename native-validation\.cdx\s*$/mu);
  assert.match(workflow, /measurably-agent\$suffix health/u);
  assert.match(workflow, /measurably-next\$suffix dev-health/u);
  assert.match(workflow, /production native host did not fail closed/u);
});

test("workflow tests the release profile and proves release main-thread storage", () => {
  const windowsStoreSmoke =
    "Exercise encrypted store before Windows workspace tests";
  const workspaceTest = "Test release Rust workspace on native target";
  assert.ok(workflow.indexOf(windowsStoreSmoke) < workflow.indexOf(workspaceTest));
  assert.match(
    workflow,
    /Exercise encrypted store before Windows workspace tests[\s\S]*if: runner\.os == 'Windows'[\s\S]*--package measurably-store --test release_store_smoke/u,
  );
  assert.match(
    workflow,
    /cargo test --workspace --release --locked --target/u,
  );
  assert.match(
    workflow,
    /cargo test --release --locked --target[\s\S]*--package measurably-store --test release_store_smoke/u,
  );
  assert.doesNotMatch(workflow, /RUST_MIN_STACK/u);
  assert.doesNotMatch(workflow, /--test-threads/u);
});

test("Windows database tests mirror the single-writer stack boundary", () => {
  const expectedDatabaseTests = [
    [
      "encrypted_persistence_reopens_and_health_is_content_free",
      "encrypted_persistence_reopens_and_health_is_content_free_body",
    ],
    [
      "append_is_idempotent_and_history_is_bounded",
      "append_is_idempotent_and_history_is_bounded_body",
    ],
    [
      "v2_desktop_evaluates_retries_and_reads_content_free_history",
      "v2_desktop_evaluates_retries_and_reads_content_free_history_body",
    ],
    [
      "v2_replayed_sealed_evaluate_is_rejected_before_a_second_open",
      "v2_replayed_sealed_evaluate_is_rejected_before_a_second_open_body",
    ],
    [
      "v2_hook_role_is_denied_history_server_side",
      "v2_hook_role_is_denied_history_server_side_body",
    ],
    [
      "v2_hook_role_fails_before_prototype_scoring_or_persistence",
      "v2_hook_role_fails_before_prototype_scoring_or_persistence_body",
    ],
    [
      "authenticated_health_consumes_sequence_and_replay_closes_session",
      "authenticated_health_consumes_sequence_and_replay_closes_session_body",
    ],
    [
      "authenticated_session_has_a_hard_request_cap",
      "authenticated_session_has_a_hard_request_cap_body",
    ],
    [
      "rejects_wrong_proof_and_consumes_challenge",
      "rejects_wrong_proof_and_consumes_challenge_body",
    ],
    [
      "hello_requires_an_allowlisted_and_provisioned_adapter_before_challenge",
      "hello_requires_an_allowlisted_and_provisioned_adapter_before_challenge_body",
    ],
    [
      "one_adapters_key_cannot_impersonate_another_adapter",
      "one_adapters_key_cannot_impersonate_another_adapter_body",
    ],
    ["expired_challenge_is_single_use", "expired_challenge_is_single_use_body"],
  ];
  const wrappedDatabaseTests = [
    ...agentSource.matchAll(
      /database_test!\(\s*([a-z0-9_]+),\s*([a-z0-9_]+)\s*\);/gu,
    ),
  ].map((match) => [match[1], match[2]]);

  assert.match(
    agentSource,
    /WINDOWS_DATABASE_TEST_STACK_BYTES: usize = 32 \* 1024 \* 1024/u,
  );
  assert.match(
    agentSource,
    /static WINDOWS_DATABASE_TEST_LOCK: std::sync::Mutex<\(\)>/u,
  );
  assert.match(agentSource, /WINDOWS_DATABASE_TEST_LOCK\s+\.lock\(\)/u);
  assert.match(
    agentSource,
    /\.unwrap_or_else\(std::sync::PoisonError::into_inner\)/u,
  );
  assert.match(agentSource, /\.stack_size\(WINDOWS_DATABASE_TEST_STACK_BYTES\)/u);
  assert.match(agentSource, /std::panic::resume_unwind\(payload\)/u);
  assert.match(
    agentSource,
    /measurably-agent-db-diagnostic test=append_is_idempotent_and_history_is_bounded phase=\{phase\}/u,
  );
  assert.match(
    agentSource,
    /measurably-agent-db-diagnostic test=append_is_idempotent_and_history_is_bounded append_index=\{index\} phase=\{phase\}/u,
  );
  assert.match(agentSource, /std::io::stderr\(\)\.lock\(\)/u);
  assert.doesNotMatch(agentSource, /eprintln!\([\s\S]{0,120}measurably-agent-db-diagnostic/u);
  for (const checkpoint of [
    'append_test_checkpoint("open:start")',
    'append_test_checkpoint("open:complete")',
    'append_test_checkpoint("bounded_history:start")',
    'append_test_checkpoint("bounded_history:complete")',
    'append_iteration_checkpoint(index, "start")',
    'append_iteration_checkpoint(index, "complete")',
  ]) {
    assert.match(agentSource, new RegExp(checkpoint.replace(/[()]/gu, "\\$&"), "u"));
  }
  assert.deepEqual(wrappedDatabaseTests, expectedDatabaseTests);
  for (const plainTest of [
    "missing_keys_fail_closed_without_creating_a_database",
    "unknown_submit_command_is_rejected_before_session_handling",
  ]) {
    assert.match(agentSource, new RegExp(`#\\[test\\]\\s+fn ${plainTest}`, "u"));
  }
});

test("workflow fails closed when the native source closure is incomplete", () => {
  const requiredPaths = [
    "Cargo.toml",
    "Cargo.lock",
    "crates/measurably-agent/Cargo.toml",
    "crates/measurably-cli/Cargo.toml",
    "crates/measurably-contracts/Cargo.toml",
    "crates/measurably-core/Cargo.toml",
    "crates/measurably-ipc/Cargo.toml",
    "crates/measurably-keystore/Cargo.toml",
    "crates/measurably-native-host/Cargo.toml",
    "crates/measurably-platform/Cargo.toml",
    "crates/measurably-store/Cargo.toml",
    "apps/desktop/package-lock.json",
    "apps/desktop/src-tauri/Cargo.toml",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/icons/32x32.png",
    "apps/desktop/src-tauri/icons/128x128.png",
    "apps/desktop/src-tauri/icons/128x128@2x.png",
    "apps/desktop/src-tauri/icons/icon.icns",
    "apps/desktop/src-tauri/icons/icon.ico",
    "fixtures/everywhere/scoring-golden-v1.json",
  ];

  for (const requiredPath of requiredPaths) {
    assert.equal(
      existsSync(resolve(repositoryRoot, requiredPath)),
      true,
      `missing native source input: ${requiredPath}`,
    );
  }

  for (const requiredPath of [
    "Cargo.toml",
    "Cargo.lock",
    "apps/desktop/package-lock.json",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/icons/32x32.png",
    "apps/desktop/src-tauri/icons/128x128.png",
    "apps/desktop/src-tauri/icons/128x128@2x.png",
    "apps/desktop/src-tauri/icons/icon.icns",
    "apps/desktop/src-tauri/icons/icon.ico",
    "fixtures/everywhere/scoring-golden-v1.json",
  ]) {
    assert.match(
      workflow,
      new RegExp(requiredPath.replaceAll(".", "\\."), "u"),
    );
  }
  assert.match(workflow, /expected 10 Cargo manifests/u);
  assert.match(
    workflow,
    /find crates apps\/desktop\/src-tauri -name Cargo\.toml/u,
  );
});

test("workflow cannot publish, release, tag, sign, notarize, or install product artifacts", () => {
  assert.doesNotMatch(
    workflow,
    /actions\/(?:attest|create-release)|softprops\/action-gh-release/u,
  );
  assert.doesNotMatch(
    workflow,
    /gh\s+release|cargo\s+publish|npm\s+publish|git\s+tag/u,
  );
  assert.doesNotMatch(
    workflow,
    /codesign\s+(?!--display)|notarytool|signtool/u,
  );
  assert.doesNotMatch(workflow, /tauri\s+.*(?:--bundles?\b|updater)/u);
  assert.match(workflow, /retention-days: 7/u);
});

test("third-party actions are pinned to full commit SHAs", () => {
  const uses = [
    ...workflow.matchAll(/^\s+uses:\s+([^\s#]+)(?:\s+#.*)?$/gmu),
  ].map((match) => match[1]);
  assert.ok(uses.length > 0);
  for (const action of uses) assert.match(action, /^[^@]+@[0-9a-f]{40}$/u);
});
