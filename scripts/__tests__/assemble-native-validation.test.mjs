import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { assembleValidationArtifact } from "../assemble-native-validation.mjs";
import { verifyValidationArtifact } from "../verify-native-validation.mjs";

function nativeBinary(target) {
  if (target.includes("apple-darwin")) {
    const binary = Buffer.alloc(8);
    binary.set([0xcf, 0xfa, 0xed, 0xfe]);
    binary.writeUInt32LE(target.startsWith("aarch64") ? 0x0100000c : 0x01000007, 4);
    return binary;
  }
  if (target.includes("windows-msvc")) {
    const binary = Buffer.alloc(0x88);
    binary.write("MZ", 0, "ascii");
    binary.writeUInt32LE(0x80, 0x3c);
    binary.write("PE\0\0", 0x80, "binary");
    binary.writeUInt16LE(target.startsWith("aarch64") ? 0xaa64 : 0x8664, 0x84);
    return binary;
  }
  const binary = Buffer.alloc(20);
  binary.set([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
  binary.writeUInt16LE(target.startsWith("aarch64") ? 183 : 62, 18);
  return binary;
}

function signatureReceiptForTarget(target) {
  const names = [
    "measurably-agent",
    "measurably-desktop",
    "measurably-native-host",
    "measurably-next",
  ];
  if (target.includes("windows-msvc")) {
    return `${JSON.stringify(names.map((file) => ({
      file,
      status: "NotSigned",
      signerCertificatePresent: false,
    })))}\n`;
  }
  return `${names.map((name) => `FILE ${name}\nno trusted publisher identity`).join("\n")}\n`;
}

function replaceChecksum(outputDir, name) {
  const sumsPath = join(outputDir, "SHA256SUMS");
  const digest = createHash("sha256")
    .update(readFileSync(join(outputDir, name)))
    .digest("hex");
  const lines = readFileSync(sumsPath, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => (line.endsWith(`  ${name}`) ? `${digest}  ${name}` : line));
  writeFileSync(sumsPath, `${lines.join("\n")}\n`);
}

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
    writeFileSync(join(sourceDir, `${name}${extension}`), nativeBinary(target));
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
    signatureReceiptForTarget(target).replaceAll(root, "$WORKSPACE"),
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
        rustcVersion: "rustc 1.95.0 (59807616e 2026-04-14)",
        cargoVersion: "cargo 1.95.0 (f2d3ce0bd 2026-03-21)",
        nodeVersion: "v22.22.3",
        npmVersion: "10.9.8",
        cargoCyclonedxVersion: "cargo-cyclonedx-cyclonedx 0.5.9",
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
    for (const field of [
      "assemblyScriptSha256",
      "verificationScriptSha256",
      "workflowSha256",
      "nodeVersionFileSha256",
      "rustToolchainFileSha256",
    ]) {
      assert.match(provenance.materials[field], /^[0-9a-f]{64}$/u);
    }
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

test("independently verifies complete artifacts for all six targets", () => {
  for (const target of [
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
    "aarch64-pc-windows-msvc",
    "x86_64-pc-windows-msvc",
    "aarch64-unknown-linux-gnu",
    "x86_64-unknown-linux-gnu",
  ]) {
    const current = fixture(target);
    try {
      assembleValidationArtifact(current.options);
      const receipt = verifyValidationArtifact(current.options.outputDir, target);
      assert.equal(receipt.verified, true);
      assert.equal(receipt.releaseAuthorized, false);
      assert.equal(receipt.installable, false);
      assert.equal(receipt.target, target);
      assert.equal(receipt.sourceSha, "a".repeat(40));
    } finally {
      rmSync(current.root, { recursive: true, force: true });
    }
  }
});

test("rejects payload tampering", () => {
  const current = fixture();
  try {
    assembleValidationArtifact(current.options);
    writeFileSync(join(current.options.outputDir, "measurably-agent"), "tampered");
    assert.throws(
      () => verifyValidationArtifact(current.options.outputDir, current.options.target),
      /checksum mismatch: measurably-agent/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("rejects a correctly hashed binary for the wrong architecture", () => {
  const current = fixture("x86_64-unknown-linux-gnu");
  try {
    assembleValidationArtifact(current.options);
    writeFileSync(
      join(current.options.outputDir, "measurably-agent"),
      nativeBinary("aarch64-unknown-linux-gnu"),
    );
    replaceChecksum(current.options.outputDir, "measurably-agent");
    assert.throws(
      () => verifyValidationArtifact(current.options.outputDir, current.options.target),
      /ELF architecture does not match/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("rejects release-capable provenance even when rehashed", () => {
  const current = fixture();
  try {
    assembleValidationArtifact(current.options);
    const provenancePath = join(current.options.outputDir, "provenance.validation.json");
    const provenance = JSON.parse(readFileSync(provenancePath, "utf8"));
    provenance.releaseAuthorized = true;
    writeFileSync(provenancePath, `${JSON.stringify(provenance)}\n`);
    replaceChecksum(current.options.outputDir, "provenance.validation.json");
    assert.throws(
      () => verifyValidationArtifact(current.options.outputDir, current.options.target),
      /provenance violates the non-release validation contract/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});

test("rejects unsafe or duplicate checksum paths", () => {
  for (const mutation of [
    (lines) => [`${"0".repeat(64)}  ../escape`, ...lines],
    (lines) => [lines[0], ...lines],
  ]) {
    const current = fixture();
    try {
      assembleValidationArtifact(current.options);
      const sumsPath = join(current.options.outputDir, "SHA256SUMS");
      const lines = readFileSync(sumsPath, "utf8").trimEnd().split("\n");
      writeFileSync(sumsPath, `${mutation(lines).join("\n")}\n`);
      assert.throws(
        () => verifyValidationArtifact(current.options.outputDir, current.options.target),
        /unsafe path|duplicate path/u,
      );
    } finally {
      rmSync(current.root, { recursive: true, force: true });
    }
  }
});

test("rejects symbolic links and unexpected files", () => {
  for (const addUnexpectedEntry of [
    (outputDir) => symlinkSync("measurably-agent", join(outputDir, "rogue-link")),
    (outputDir) => writeFileSync(join(outputDir, "rogue-file"), "unexpected"),
  ]) {
    const current = fixture();
    try {
      assembleValidationArtifact(current.options);
      addUnexpectedEntry(current.options.outputDir);
      assert.throws(
        () => verifyValidationArtifact(current.options.outputDir, current.options.target),
        /symbolic link is forbidden|artifact file closure/u,
      );
    } finally {
      rmSync(current.root, { recursive: true, force: true });
    }
  }
});

test("rejects malformed or trusted publisher signature receipts", () => {
  for (const [target, receipt, pattern] of [
    ["x86_64-pc-windows-msvc", "not-json\n", /must be valid JSON/u],
    [
      "x86_64-apple-darwin",
      `${signatureReceiptForTarget("x86_64-apple-darwin")}Authority=Developer ID Application: Example\n`,
      /trusted macOS publisher authority is forbidden/u,
    ],
  ]) {
    const current = fixture(target);
    try {
      assembleValidationArtifact(current.options);
      writeFileSync(join(current.options.outputDir, "signature-inspection.txt"), receipt);
      replaceChecksum(current.options.outputDir, "signature-inspection.txt");
      assert.throws(
        () => verifyValidationArtifact(current.options.outputDir, target),
        pattern,
      );
    } finally {
      rmSync(current.root, { recursive: true, force: true });
    }
  }
});

test("rejects mismatched target, toolchain, and source provenance", () => {
  for (const [mutate, pattern] of [
    [(value) => { value.target = "aarch64-unknown-linux-gnu"; }, /non-release validation contract/u],
    [(value) => { value.toolchain.node = "v99.0.0"; }, /Node\.js does not match/u],
    [(value) => { value.toolchain.cargoCyclonedx = "cargo-cyclonedx 0.5.9"; }, /cargo-cyclonedx does not match/u],
    [(value) => { value.source.sha = "not-a-source-sha"; }, /source SHA is invalid/u],
  ]) {
    const current = fixture();
    try {
      assembleValidationArtifact(current.options);
      const path = join(current.options.outputDir, "provenance.validation.json");
      const provenance = JSON.parse(readFileSync(path, "utf8"));
      mutate(provenance);
      writeFileSync(path, `${JSON.stringify(provenance)}\n`);
      replaceChecksum(current.options.outputDir, "provenance.validation.json");
      assert.throws(
        () => verifyValidationArtifact(current.options.outputDir, current.options.target),
        pattern,
      );
    } finally {
      rmSync(current.root, { recursive: true, force: true });
    }
  }
});

test("rejects a valid provenance SHA that differs from the expected revision", () => {
  const current = fixture();
  try {
    assembleValidationArtifact(current.options);
    assert.throws(
      () =>
        verifyValidationArtifact(
          current.options.outputDir,
          current.options.target,
          "b".repeat(40),
        ),
      /source SHA does not match the expected revision/u,
    );
  } finally {
    rmSync(current.root, { recursive: true, force: true });
  }
});
