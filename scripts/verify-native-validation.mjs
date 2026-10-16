#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const manifestPath = join(repositoryRoot, "packaging", "native-validation.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const sourceMaterials = {
  packagingManifestSha256: manifestPath,
  assemblyScriptSha256: join(repositoryRoot, "scripts", "assemble-native-validation.mjs"),
  verificationScriptSha256: fileURLToPath(import.meta.url),
  workflowSha256: join(repositoryRoot, ".github", "workflows", "native-validation.yml"),
  nodeVersionFileSha256: join(repositoryRoot, ".node-version"),
  rustToolchainFileSha256: join(repositoryRoot, "rust-toolchain.toml"),
};

function fail(message) {
  throw new Error(`native validation verification failed: ${message}`);
}

function regularFile(path, name) {
  let metadata;
  try {
    metadata = lstatSync(path);
  } catch {
    fail(`${name} is missing`);
  }
  if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size === 0) {
    fail(`${name} must be a non-empty regular file`);
  }
}

function filesBelow(root, relative = "") {
  return readdirSync(join(root, relative), { withFileTypes: true })
    .flatMap((entry) => {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) fail(`symbolic link is forbidden: ${name}`);
      if (entry.isDirectory()) return filesBelow(root, name);
      if (!entry.isFile()) fail(`non-regular artifact entry is forbidden: ${name}`);
      return [name];
    })
    .sort((left, right) => left.localeCompare(right, "en"));
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function parseJson(path, name) {
  regularFile(path, name);
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/u, ""));
  } catch {
    fail(`${name} must be valid JSON`);
  }
}

function expectedFiles(targetPlan) {
  const binaries = manifest.payload.binaries.map(
    (name) => `${name}${targetPlan.extension}`,
  );
  const rustSboms = manifest.payload.rustSboms.map(
    ([, name]) => `sbom-rust-workspace/${name}`,
  );
  return [
    ...binaries,
    ...rustSboms,
    "NON-RELEASE-VALIDATION-ONLY.md",
    "provenance.validation.json",
    "sbom-desktop-build.cdx.json",
    "signature-inspection.txt",
  ].sort((left, right) => left.localeCompare(right, "en"));
}

function verifyBinary(path, target, name) {
  regularFile(path, name);
  const binary = readFileSync(path);
  if (target.includes("apple-darwin")) {
    if (binary.length < 8) fail(`${name} is not a Mach-O 64-bit binary`);
    const littleEndian = binary.subarray(0, 4).equals(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]));
    const bigEndian = binary.subarray(0, 4).equals(Buffer.from([0xfe, 0xed, 0xfa, 0xcf]));
    if (!littleEndian && !bigEndian) fail(`${name} is not a Mach-O 64-bit binary`);
    const cpu = littleEndian ? binary.readUInt32LE(4) : binary.readUInt32BE(4);
    const expected = target.startsWith("aarch64") ? 0x0100000c : 0x01000007;
    if (cpu !== expected) fail(`${name} Mach-O architecture does not match ${target}`);
    return;
  }
  if (target.includes("windows-msvc")) {
    if (binary.length < 0x40 || binary.subarray(0, 2).toString("ascii") !== "MZ") {
      fail(`${name} is not a PE binary`);
    }
    const header = binary.readUInt32LE(0x3c);
    if (
      header + 6 > binary.length ||
      !binary.subarray(header, header + 4).equals(Buffer.from("PE\0\0", "binary"))
    ) {
      fail(`${name} has an invalid PE header`);
    }
    const machine = binary.readUInt16LE(header + 4);
    const expected = target.startsWith("aarch64") ? 0xaa64 : 0x8664;
    if (machine !== expected) fail(`${name} PE architecture does not match ${target}`);
    return;
  }
  if (binary.length < 20 || !binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    fail(`${name} is not an ELF binary`);
  }
  if (binary[4] !== 2 || ![1, 2].includes(binary[5])) {
    fail(`${name} is not a supported ELF64 binary`);
  }
  const machine = binary[5] === 1 ? binary.readUInt16LE(18) : binary.readUInt16BE(18);
  const expected = target.startsWith("aarch64") ? 183 : 62;
  if (machine !== expected) fail(`${name} ELF architecture does not match ${target}`);
}

function verifySbom(path, name) {
  const sbom = parseJson(path, name);
  if (sbom.bomFormat !== "CycloneDX" || sbom.specVersion !== "1.5") {
    fail(`${name} is not CycloneDX 1.5`);
  }
}

function verifySignatureReceipt(root, targetPlan) {
  const path = join(root, "signature-inspection.txt");
  regularFile(path, "signature inspection receipt");
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/u, "");
  const expectedNames = [...manifest.payload.binaries].sort();
  if (targetPlan.runnerOs === "Windows") {
    let entries;
    try {
      entries = JSON.parse(text);
    } catch {
      fail("Windows signature inspection receipt must be valid JSON");
    }
    if (!Array.isArray(entries)) fail("Windows signature inspection receipt must be an array");
    const actualNames = entries.map((entry) => entry.file).sort();
    if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
      fail("Windows signature inspection receipt has an unexpected file set");
    }
    if (entries.some((entry) => entry.signerCertificatePresent !== false)) {
      fail("trusted Windows publisher certificate is forbidden");
    }
    if (entries.some((entry) => entry.status !== "NotSigned")) {
      fail("Windows validation binary has an unexpected signature status");
    }
    return;
  }
  if (/^Authority=/mu.test(text)) fail("trusted macOS publisher authority is forbidden");
  for (const name of expectedNames) {
    if (!text.includes(`FILE ${name}\n`)) fail(`signature receipt is missing ${name}`);
  }
}

function verifyToolchain(provenance) {
  const expected = manifest.toolchain;
  const actual = provenance.toolchain ?? {};
  const checks = [
    [actual.rustc, new RegExp(`^rustc ${expected.rust.replaceAll(".", "\\.")} \\([0-9a-f]+ [0-9]{4}-[0-9]{2}-[0-9]{2}\\)$`, "u"), "rustc"],
    [actual.cargo, new RegExp(`^cargo ${expected.rust.replaceAll(".", "\\.")} \\([0-9a-f]+ [0-9]{4}-[0-9]{2}-[0-9]{2}\\)$`, "u"), "cargo"],
    [actual.node, new RegExp(`^v${expected.node.replaceAll(".", "\\.")}$`, "u"), "Node.js"],
    [actual.npm, new RegExp(`^${expected.npm.replaceAll(".", "\\.")}$`, "u"), "npm"],
    [actual.cargoCyclonedx, new RegExp(`^cargo-cyclonedx-cyclonedx ${expected.cargoCyclonedx.replaceAll(".", "\\.")}$`, "u"), "cargo-cyclonedx"],
  ];
  for (const [value, pattern, name] of checks) {
    if (typeof value !== "string" || !pattern.test(value)) {
      fail(`${name} does not match the exact toolchain contract`);
    }
  }
}

function verifySourceMaterials(provenance) {
  for (const [field, path] of Object.entries(sourceMaterials)) {
    if (provenance.materials?.[field] !== sha256(path)) {
      fail(`${field} does not match the verifier source revision`);
    }
  }
}

export function verifyValidationArtifact(
  artifactDirectory,
  expectedTarget,
  expectedSourceSha = null,
) {
  const root = resolve(artifactDirectory);
  const targetPlan = manifest.targets.find(
    ({ rustTarget }) => rustTarget === expectedTarget,
  );
  if (!targetPlan) fail("target is not in the closed six-platform matrix");

  const sumsPath = join(root, "SHA256SUMS");
  regularFile(sumsPath, "SHA256SUMS");
  const lines = readFileSync(sumsPath, "utf8").trimEnd().split("\n");
  const recorded = new Map();
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/u.exec(line);
    if (!match) fail("SHA256SUMS contains a malformed entry");
    const [, digest, name] = match;
    if (name.startsWith("/") || name.split("/").some((part) => part === "." || part === ".." || part === "")) {
      fail("SHA256SUMS contains an unsafe path");
    }
    if (recorded.has(name)) fail("SHA256SUMS contains a duplicate path");
    recorded.set(name, digest);
  }

  const expected = expectedFiles(targetPlan);
  const actual = filesBelow(root).filter((name) => name !== "SHA256SUMS");
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail("artifact file closure does not match the packaging manifest");
  }
  if (
    JSON.stringify(
      [...recorded.keys()].sort((left, right) => left.localeCompare(right, "en")),
    ) !== JSON.stringify(expected)
  ) {
    fail("SHA256SUMS file closure does not match the packaging manifest");
  }
  for (const [name, digest] of recorded) {
    if (sha256(join(root, name)) !== digest) fail(`checksum mismatch: ${name}`);
  }

  for (const binary of manifest.payload.binaries) {
    const name = `${binary}${targetPlan.extension}`;
    verifyBinary(join(root, name), expectedTarget, name);
  }
  for (const [, name] of manifest.payload.rustSboms) {
    verifySbom(join(root, "sbom-rust-workspace", name), name);
  }
  verifySbom(join(root, "sbom-desktop-build.cdx.json"), "desktop SBOM");
  verifySignatureReceipt(root, targetPlan);

  const provenance = parseJson(
    join(root, "provenance.validation.json"),
    "provenance receipt",
  );
  if (
    provenance.schemaVersion !== 1 ||
    provenance.artifactClass !== "non_release_validation" ||
    provenance.releaseAuthorized !== false ||
    provenance.installable !== false ||
    provenance.publisherCodeSignature !== "none_trusted" ||
    provenance.target !== expectedTarget ||
    provenance.builder?.runnerOs !== targetPlan.runnerOs ||
    provenance.builder?.runnerArch !== targetPlan.runnerArch ||
    provenance.build?.tauriBundle !== false ||
    provenance.build?.insecureDevBootstrap !== false
  ) {
    fail("provenance violates the non-release validation contract");
  }
  if (!/^[0-9a-f]{40}$/u.test(provenance.source?.sha ?? "")) {
    fail("provenance source SHA is invalid");
  }
  if (
    expectedSourceSha !== null &&
    (!/^[0-9a-f]{40}$/u.test(expectedSourceSha) ||
      provenance.source.sha !== expectedSourceSha)
  ) {
    fail("provenance source SHA does not match the expected revision");
  }
  verifyToolchain(provenance);
  verifySourceMaterials(provenance);

  const notice = readFileSync(join(root, "NON-RELEASE-VALIDATION-ONLY.md"), "utf8");
  if (!notice.includes("not a production release") || !notice.includes("Do not distribute to users")) {
    fail("non-release notice is incomplete");
  }

  return {
    schemaVersion: 1,
    artifactClass: "non_release_validation",
    verified: true,
    releaseAuthorized: false,
    installable: false,
    target: expectedTarget,
    sourceSha: provenance.source?.sha,
    fileCount: actual.length + 1,
  };
}

function parseArguments(arguments_) {
  const parsed = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!key?.startsWith("--") || value === undefined) fail("arguments must be --name value pairs");
    const name = key.slice(2);
    if (!new Set(["artifact-dir", "target", "source-sha"]).has(name)) fail(`unknown argument: ${name}`);
    if (parsed[name] !== undefined) fail(`duplicate argument: ${name}`);
    parsed[name] = value;
  }
  if (!parsed["artifact-dir"] || !parsed.target || !parsed["source-sha"]) {
    fail("--artifact-dir, --target, and --source-sha are required");
  }
  return parsed;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  try {
    const arguments_ = parseArguments(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(verifyValidationArtifact(
      arguments_["artifact-dir"],
      arguments_.target,
      arguments_["source-sha"],
    ))}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "native validation verification failed"}\n`);
    process.exitCode = 1;
  }
}
