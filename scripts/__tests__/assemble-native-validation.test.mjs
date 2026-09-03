import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { assembleValidationArtifact } from "../assemble-native-validation.mjs";

function fixture(target = "x86_64-unknown-linux-gnu") {
  const root = mkdtempSync(join(tmpdir(), "measurably-native-validation-"));
  const sourceDir = join(root, "source");
  mkdirSync(sourceDir);
  const extension = target.includes("windows") ? ".exe" : "";
  for (const name of [
    "measurably-agent",
    "measurably-desktop",
    "measurably-native-host",
    "measurably-next",
  ]) {
    writeFileSync(join(sourceDir, `${name}${extension}`), `binary:${name}`);
  }
  const sbom = JSON.stringify({
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    components: [],
  });
  const desktopSbom = join(root, "desktop.json");
  const signatureReceipt = join(root, "signatures.txt");
  const cargoLock = join(root, "Cargo.lock");
  const desktopPackageLock = join(root, "package-lock.json");
  for (const relative of [
    "crates/measurably-agent",
    "crates/measurably-cli",
    "crates/measurably-contracts",
    "crates/measurably-core",
    "crates/measurably-ipc",
    "crates/measurably-keystore",
    "crates/measurably-native-host",
    "crates/measurably-platform",
    "crates/measurably-store",
    "apps/desktop/src-tauri",
  ]) {
    mkdirSync(join(root, relative), { recursive: true });
    writeFileSync(join(root, relative, "native-validation.cdx.json"), sbom);
  }
  writeFileSync(desktopSbom, sbom);
  writeFileSync(
    signatureReceipt,
    `${root}/source/measurably-agent: no trusted publisher identity\n`,
  );
  writeFileSync(cargoLock, "cargo-lock");
  writeFileSync(desktopPackageLock, "npm-lock");
  const runner = target.includes("windows")
    ? {
        runnerOs: "Windows",
        runnerArch: target.startsWith("aarch64") ? "ARM64" : "X64",
      }
    : target.includes("apple")
      ? {
          runnerOs: "macOS",
          runnerArch: target.startsWith("aarch64") ? "ARM64" : "X64",
        }
      : {
          runnerOs: "Linux",
          runnerArch: target.startsWith("aarch64") ? "ARM64" : "X64",
        };
  return {
    root,
    options: {
      target,
      sourceDir,
      outputDir: join(root, "output"),
      desktopSbom,
      signatureReceipt,
      cargoLock,
      desktopPackageLock,
      workspace: root,
      metadata: {
        sourceSha: "a".repeat(40),
        sourceRef: "refs/heads/validation",
        runId: "123",
        runAttempt: "1",
        runnerOs: runner.runnerOs,
        runnerArch: runner.runnerArch,
        runnerImage: "test-image",
        runnerImageVersion: "20260902.1",
        rustcVersion: "rustc 1.95.0",
        cargoVersion: "cargo 1.95.0",
        nodeVersion: "v22.22.3",
        npmVersion: "10.9.8",
        cargoCyclonedxVersion: "cargo-cyclonedx 0.5.9",
      },
    },
  };
}

test("assembles a closed non-release artifact with sorted hashes and no host paths", () => {
  const first = fixture();
  const second = fixture();
  try {
    assembleValidationArtifact(first.options);
    assembleValidationArtifact(second.options);
    const sums = readFileSync(
      join(first.options.outputDir, "SHA256SUMS"),
      "utf8",
    );
    const names = sums
      .trim()
      .split("\n")
      .map((line) => line.split("  ")[1]);
    assert.deepEqual(
      names,
      [...names].sort((left, right) => left.localeCompare(right, "en")),
    );
    assert.equal(
      sums,
      readFileSync(join(second.options.outputDir, "SHA256SUMS"), "utf8"),
    );

    const provenance = JSON.parse(
      readFileSync(
        join(first.options.outputDir, "provenance.validation.json"),
        "utf8",
      ),
    );
    assert.equal(provenance.artifactClass, "non_release_validation");
    assert.equal(provenance.releaseAuthorized, false);
    assert.equal(provenance.installable, false);
    const notice = readFileSync(
      join(first.options.outputDir, "NON-RELEASE-VALIDATION-ONLY.md"),
      "utf8",
    );
    assert.match(notice, /class prohibits a trusted publisher signature/u);
    assert.match(
      notice,
      /may add an ad-hoc signature without a publisher identity/u,
    );
    assert.equal(provenance.build.tauriBundle, false);
    assert.equal(provenance.build.insecureDevBootstrap, false);
    assert.deepEqual(provenance.build.commands, [
      "cargo test --workspace --release --locked --target <target>",
      "cargo test --release --locked --target <target> --package measurably-store --test release_store_smoke",
      "cargo build --release --locked --target <target> (three explicit non-hook binaries)",
      "npm --prefix apps/desktop run tauri -- build --no-bundle --target <target>",
    ]);
    assert.match(
      provenance.materials.packagingManifestSha256,
      /^[0-9a-f]{64}$/u,
    );
    assert.equal(
      sums.split("\n").filter((line) => line.includes("sbom-rust-workspace/"))
        .length,
      10,
    );
    assert.ok(
      !readFileSync(
        join(first.options.outputDir, "signature-inspection.txt"),
        "utf8",
      ).includes(first.root),
    );
  } finally {
    rmSync(first.root, { recursive: true, force: true });
    rmSync(second.root, { recursive: true, force: true });
  }
});

test("rejects an incomplete Rust workspace SBOM set", () => {
  const current = fixture();
  try {
    rmSync(
      join(current.root, "crates/measurably-ipc/native-validation.cdx.json"),
    );
    assert.throws(
      () => assembleValidationArtifact(current.options),
      /Rust SBOM measurably-ipc\.cdx\.json is missing/u,
    );
    assert.equal(existsSync(current.options.outputDir), false);
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("rejects a missing or wrong-suffix binary", () => {
  const current = fixture("x86_64-pc-windows-msvc");
  try {
    rmSync(join(current.options.sourceDir, "measurably-agent.exe"));
    writeFileSync(
      join(current.options.sourceDir, "measurably-agent"),
      "wrong-target-binary",
    );
    assert.throws(
      () => assembleValidationArtifact(current.options),
      /measurably-agent\.exe is missing/u,
    );
    assert.equal(existsSync(current.options.outputDir), false);
    assert.equal(
      existsSync(`${current.options.outputDir}.partial-${process.pid}`),
      false,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("rejects a target that does not match the runner", () => {
  const current = fixture();
  try {
    current.options.metadata.runnerArch = "ARM64";
    assert.throws(
      () => assembleValidationArtifact(current.options),
      /target does not match the runner OS and architecture/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("refuses to overwrite an existing artifact directory", () => {
  const current = fixture();
  try {
    mkdirSync(current.options.outputDir);
    assert.throws(
      () => assembleValidationArtifact(current.options),
      /already exists/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});
