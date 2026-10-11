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
const storeSource = readFileSync(
  fileURLToPath(
    new URL("../../crates/measurably-store/src/lib.rs", import.meta.url),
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
  assert.equal(manifest.artifactClass, "non_release_validation");
  assert.equal(manifest.releaseAuthorized, false);
  assert.equal(manifest.installable, false);
  assert.equal(manifest.retentionDays, 7);
  assert.deepEqual(manifest.toolchain, {
    node: "22.22.3",
    npm: "10.9.8",
    rust: "1.95.0",
    cargoCyclonedx: "0.5.9",
  });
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
  assert.match(workflow, /needs: build-non-release-validation/u);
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

test("workflow enforces repository-owned exact toolchain pins", () => {
  assert.match(workflow, /RUST_VERSION: "1\.95\.0"/u);
  assert.match(workflow, /NODE_VERSION: "22\.22\.3"/u);
  assert.match(workflow, /NPM_VERSION: "10\.9\.8"/u);
  assert.match(workflow, /CARGO_CYCLONEDX_VERSION: "0\.5\.9"/u);
  assert.match(workflow, /npm install --global "npm@\$NPM_VERSION"/u);
  assert.match(workflow, /tr -d '\[:space:\]' < \.node-version/u);
  assert.match(workflow, /packaging toolchain does not match the workflow contract/u);
  assert.match(workflow, /rust-toolchain\.toml does not match/u);

  assert.equal(
    readFileSync(resolve(repositoryRoot, ".node-version"), "utf8").trim(),
    manifest.toolchain.node,
  );
  const rustToolchain = readFileSync(
    resolve(repositoryRoot, "rust-toolchain.toml"),
    "utf8",
  );
  assert.match(rustToolchain, /channel = "1\.95\.0"/u);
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
    /Test release Rust workspace on native target[\s\S]*if: runner\.os != 'Windows'[\s\S]*cargo test --workspace --release --locked --target/u,
  );
  assert.match(
    workflow,
    /Test release Rust workspace serially on Windows[\s\S]*if: runner\.os == 'Windows'[\s\S]*timeout-minutes: 45[\s\S]*Starting bounded serial Windows workspace tests[\s\S]*cargo test --workspace --release --locked --target[\s\S]*-- --test-threads=1/u,
  );
  assert.match(
    workflow,
    /cargo test --release --locked --target[\s\S]*--package measurably-store --test release_store_smoke/u,
  );
  assert.doesNotMatch(workflow, /RUST_MIN_STACK/u);
  assert.equal((workflow.match(/--test-threads=1/gu) ?? []).length, 1);
});

test("workflow independently verifies payloads before and after archiving", () => {
  assert.match(
    workflow,
    /Verify assembled payload independently[\s\S]*verify-native-validation\.mjs/u,
  );
  assert.match(
    workflow,
    /Smoke-test archived Unix payload[\s\S]*tar -xzf[\s\S]*verify-native-validation\.mjs/u,
  );
  assert.match(
    workflow,
    /Smoke-test archived Windows payload[\s\S]*Expand-Archive[\s\S]*verify-native-validation\.mjs/u,
  );
  assert.match(
    workflow,
    /Smoke-test archived Windows payload[\s\S]*--artifact-dir \$extracted[\s\S]*--target '\$\{\{ matrix\.target \}\}'/u,
  );
  assert.match(workflow, /Write archive checksum sidecar/u);
  assert.match(workflow, /validation-receipt-\$\{\{ matrix\.target \}\}\.json/u);
  assert.match(workflow, /\$\{\{ steps\.archive\.outputs\.path \}\}\.sha256/u);
  assert.equal((workflow.match(/--source-sha/gmu) ?? []).length, 3);
});

test("Windows SQLCipher mitigation precedes secure memory without weakening it", () => {
  const key = storeSource.indexOf("apply_key_first(&connection, key)?;");
  const runtime = storeSource.indexOf("configure_cipher_runtime(&connection)?;");
  const cipher = storeSource.indexOf("assert_cipher_available(&connection)?;");
  assert.ok(key >= 0 && key < runtime && runtime < cipher);

  const runtimeStart = storeSource.indexOf("fn configure_cipher_runtime(");
  const logging = storeSource.indexOf(
    "disable_default_cipher_logging(connection)?;",
    runtimeStart,
  );
  const memory = storeSource.indexOf(
    "enable_cipher_memory_security(connection)",
    runtimeStart,
  );
  assert.ok(runtimeStart >= 0 && runtimeStart < logging && logging < memory);
  assert.match(
    storeSource,
    /#\[cfg\(target_os = "windows"\)\]\s+disable_default_cipher_logging\(connection\)\?;/u,
  );
  assert.match(storeSource, /PRAGMA cipher_log_level=NONE/u);
  assert.match(storeSource, /eq_ignore_ascii_case\("none"\)/u);
  assert.match(storeSource, /PRAGMA cipher_memory_security=ON/u);
  assert.match(storeSource, /assert_cipher_memory_security_enabled/u);
  assert.match(
    storeSource,
    /fn windows_logging_workaround_preserves_secure_memory\(\)/u,
  );
  assert.doesNotMatch(storeSource, /OMIT_MEMLOCK|cipher_memory_security=OFF/u);
});

test("agent database tests use the default test runtime", () => {
  const expectedDatabaseTests = [
    "encrypted_persistence_reopens_and_health_is_content_free",
    "append_is_idempotent_and_history_is_bounded",
    "v2_desktop_evaluates_retries_and_reads_content_free_history",
    "v2_replayed_sealed_evaluate_is_rejected_before_a_second_open",
    "v2_hook_role_is_denied_history_server_side",
    "v2_hook_roles_persist_exact_canonical_aes_without_private_content",
    "authenticated_health_consumes_sequence_and_replay_closes_session",
    "authenticated_session_has_a_hard_request_cap",
    "rejects_wrong_proof_and_consumes_challenge",
    "hello_requires_an_allowlisted_and_provisioned_adapter_before_challenge",
    "one_adapters_key_cannot_impersonate_another_adapter",
    "expired_challenge_is_single_use",
  ];
  for (const databaseTest of expectedDatabaseTests) {
    assert.match(agentSource, new RegExp(`#\\[test\\]\\s+fn ${databaseTest}`, "u"));
  }
  assert.doesNotMatch(
    agentSource,
    /WINDOWS_DATABASE_TEST|run_database_test|database_test!|\.stack_size\(/u,
  );
});

test("workflow fails closed when the native source closure is incomplete", () => {
  const requiredPaths = [
    "Cargo.toml",
    "Cargo.lock",
    ".node-version",
    "rust-toolchain.toml",
    "packaging/native-validation.json",
    "scripts/assemble-native-validation.mjs",
    "scripts/verify-native-validation.mjs",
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
    "fixtures/everywhere/local-rewrite-contract-v1.json",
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
    ".node-version",
    "rust-toolchain.toml",
    "packaging/native-validation.json",
    "scripts/assemble-native-validation.mjs",
    "scripts/verify-native-validation.mjs",
    "apps/desktop/package-lock.json",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/icons/32x32.png",
    "apps/desktop/src-tauri/icons/128x128.png",
    "apps/desktop/src-tauri/icons/128x128@2x.png",
    "apps/desktop/src-tauri/icons/icon.icns",
    "apps/desktop/src-tauri/icons/icon.ico",
    "fixtures/everywhere/scoring-golden-v1.json",
    "fixtures/everywhere/local-rewrite-contract-v1.json",
  ]) {
    assert.match(
      workflow,
      new RegExp(requiredPath.replaceAll(".", "\\."), "u"),
    );
  }
  assert.match(workflow, /expected 11 Cargo manifests/u);
  assert.match(
    workflow,
    /find crates apps\/desktop\/src-tauri -name Cargo\.toml/u,
  );
});

test("workflow cannot publish, release, tag, sign, notarize, or install product artifacts", () => {
  assert.match(
    workflow,
    /Native validation artifacts \(no trusted publisher signature\)/u,
  );
  assert.match(
    workflow,
    /an ad-hoc signature may be present and is not release signing/u,
  );
  assert.doesNotMatch(workflow, /unsigned/iu);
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
