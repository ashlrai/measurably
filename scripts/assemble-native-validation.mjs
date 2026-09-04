#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const manifestPath = fileURLToPath(
  new URL("../packaging/native-validation.json", import.meta.url),
);
const assemblyScriptPath = fileURLToPath(import.meta.url);
const verificationScriptPath = fileURLToPath(
  new URL("./verify-native-validation.mjs", import.meta.url),
);
const workflowPath = fileURLToPath(
  new URL("../.github/workflows/native-validation.yml", import.meta.url),
);
const nodeVersionPath = fileURLToPath(new URL("../.node-version", import.meta.url));
const rustToolchainPath = fileURLToPath(
  new URL("../rust-toolchain.toml", import.meta.url),
);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const targetNames = manifest.targets?.map((target) => target.rustTarget) ?? [];
if (
  manifest.schemaVersion !== 1 ||
  manifest.artifactClass !== "non_release_validation" ||
  manifest.releaseAuthorized !== false ||
  manifest.installable !== false ||
  manifest.targets?.length !== 6 ||
  new Set(targetNames).size !== 6 ||
  !manifest.targets.every(
    (target) =>
      /^[a-z0-9_-]+$/u.test(target.rustTarget) &&
      ["macOS", "Windows", "Linux"].includes(target.runnerOs) &&
      ["ARM64", "X64"].includes(target.runnerArch) &&
      ["", ".exe"].includes(target.extension),
  ) ||
  !Array.isArray(manifest.payload?.binaries) ||
  manifest.payload.binaries.length !== 4 ||
  !manifest.payload.binaries.every((name) => /^[a-z0-9-]+$/u.test(name)) ||
  !Array.isArray(manifest.payload?.rustSboms) ||
  manifest.payload.rustSboms.length !== 10 ||
  !manifest.payload.rustSboms.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      /^(?:crates\/[a-z0-9-]+|apps\/desktop\/src-tauri)\/native-validation\.cdx\.json$/u.test(
        entry[0],
      ) &&
      typeof entry[1] === "string" &&
      /^[a-z0-9-]+\.cdx\.json$/u.test(entry[1]),
  ) ||
  !manifest.toolchain ||
  !/^\d+\.\d+\.\d+$/u.test(manifest.toolchain.node) ||
  !/^\d+\.\d+\.\d+$/u.test(manifest.toolchain.npm) ||
  !/^\d+\.\d+\.\d+$/u.test(manifest.toolchain.rust) ||
  !/^\d+\.\d+\.\d+$/u.test(manifest.toolchain.cargoCyclonedx)
) {
  throw new Error(
    "native validation packaging manifest is invalid or release-capable",
  );
}
const TARGETS = Object.freeze(
  Object.fromEntries(
    manifest.targets.map((target) => [target.rustTarget, target]),
  ),
);
const BINARIES = Object.freeze(manifest.payload.binaries);
const RUST_SBOMS = Object.freeze(manifest.payload.rustSboms);

const NOTICE = `# NON-RELEASE VALIDATION ARTIFACT ONLY

This archive is an internal build-validation artifact, not a production release.

- The \`non_release_validation\` class prohibits a trusted publisher signature.
  Platform toolchains may add an ad-hoc signature without a publisher identity;
  the target-specific result is recorded in \`signature-inspection.txt\`.
- No trusted publisher signature, notarization, release authorization, installer,
  updater metadata, service registration, or package publication is included.
- Do not distribute to users or treat successful compilation as native runtime,
  privacy, security, compatibility, installation, or acceptance evidence.
- The Windows agent binary remains fail-closed for \`serve\` until its persistent
  database-path and endpoint-publication lifecycle are implemented and accepted.
- Linux files are raw runner-linked binaries, not portable distribution packages.
`;

function fail(message) {
  throw new Error(`native validation assembly failed: ${message}`);
}

function assertBoundedText(value, name, pattern = null) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 512 ||
    /[\r\n\0]/u.test(value)
  ) {
    fail(`${name} is missing or invalid`);
  }
  if (pattern && !pattern.test(value)) fail(`${name} is invalid`);
  return value;
}

function regularNonemptyFile(path, name) {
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

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function artifactFiles(root, relative = "") {
  const directory = join(root, relative);
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink())
        fail("artifact tree must not contain symbolic links");
      if (entry.isDirectory()) return artifactFiles(root, entryPath);
      if (!entry.isFile())
        fail("artifact tree must contain only regular files");
      return [entryPath];
    })
    .sort((left, right) => left.localeCompare(right, "en"));
}

function validateSbom(path, name) {
  regularNonemptyFile(path, name);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`${name} must be valid JSON`);
  }
  if (parsed?.bomFormat !== "CycloneDX" || parsed?.specVersion !== "1.5") {
    fail(`${name} must be a CycloneDX 1.5 document`);
  }
}

function copyRequired(source, destination, executable) {
  regularNonemptyFile(source, basename(source));
  copyFileSync(source, destination, constants.COPYFILE_EXCL);
  if (executable && process.platform !== "win32") chmodSync(destination, 0o755);
}

function sanitizedReceipt(path, workspace) {
  regularNonemptyFile(path, "signature inspection receipt");
  const raw = readFileSync(path, "utf8");
  const sanitized = workspace
    ? raw.split(resolve(workspace)).join("$GITHUB_WORKSPACE")
    : raw;
  return sanitized.endsWith("\n") ? sanitized : `${sanitized}\n`;
}

export function assembleValidationArtifact(options) {
  const target = assertBoundedText(options.target, "target");
  const targetPlan = TARGETS[target];
  if (!targetPlan) fail("target is not in the closed six-platform matrix");

  const runnerOs = assertBoundedText(options.metadata.runnerOs, "runner OS");
  const runnerArch = assertBoundedText(
    options.metadata.runnerArch,
    "runner architecture",
  );
  if (
    runnerOs !== targetPlan.runnerOs ||
    runnerArch !== targetPlan.runnerArch
  ) {
    fail("target does not match the runner OS and architecture");
  }

  const workspace = resolve(
    assertBoundedText(options.workspace, "workspace path"),
  );
  const sourceDir = resolve(options.sourceDir);
  const outputDir = resolve(options.outputDir);
  if (existsSync(outputDir)) fail("output directory already exists");
  const stagingDir = `${outputDir}.partial-${process.pid}`;
  if (existsSync(stagingDir)) fail("staging directory already exists");
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });

  try {
    for (const binary of BINARIES) {
      const filename = `${binary}${targetPlan.extension}`;
      copyRequired(join(sourceDir, filename), join(stagingDir, filename), true);
    }

    const rustSbomDirectory = join(stagingDir, "sbom-rust-workspace");
    mkdirSync(rustSbomDirectory, { mode: 0o700 });
    for (const [relativeSource, destinationName] of RUST_SBOMS) {
      const source = join(workspace, relativeSource);
      validateSbom(source, `Rust SBOM ${destinationName}`);
      copyRequired(source, join(rustSbomDirectory, destinationName), false);
    }
    validateSbom(options.desktopSbom, "desktop SBOM");
    copyRequired(
      options.desktopSbom,
      join(stagingDir, "sbom-desktop-build.cdx.json"),
      false,
    );
    writeFileSync(
      join(stagingDir, "signature-inspection.txt"),
      sanitizedReceipt(options.signatureReceipt, workspace),
      {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      },
    );
    writeFileSync(join(stagingDir, "NON-RELEASE-VALIDATION-ONLY.md"), NOTICE, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });

    const provenance = {
      schemaVersion: 1,
      artifactClass: "non_release_validation",
      releaseAuthorized: false,
      installable: false,
      publisherCodeSignature: "none_trusted",
      source: {
        sha: assertBoundedText(
          options.metadata.sourceSha,
          "source SHA",
          /^[0-9a-f]{40}$/u,
        ),
        ref: assertBoundedText(options.metadata.sourceRef, "source ref"),
      },
      workflow: {
        runId: assertBoundedText(options.metadata.runId, "run ID", /^[0-9]+$/u),
        runAttempt: assertBoundedText(
          options.metadata.runAttempt,
          "run attempt",
          /^[0-9]+$/u,
        ),
      },
      builder: {
        runnerOs,
        runnerArch,
        runnerImage: assertBoundedText(
          options.metadata.runnerImage,
          "runner image",
        ),
        runnerImageVersion: assertBoundedText(
          options.metadata.runnerImageVersion,
          "runner image version",
        ),
      },
      target,
      toolchain: {
        rustc: assertBoundedText(
          options.metadata.rustcVersion,
          "rustc version",
        ),
        cargo: assertBoundedText(
          options.metadata.cargoVersion,
          "cargo version",
        ),
        node: assertBoundedText(options.metadata.nodeVersion, "Node version"),
        npm: assertBoundedText(options.metadata.npmVersion, "npm version"),
        cargoCyclonedx: assertBoundedText(
          options.metadata.cargoCyclonedxVersion,
          "cargo-cyclonedx version",
        ),
      },
      build: {
        tauriBundle: false,
        insecureDevBootstrap: false,
        commands: [
          "cargo test --workspace --release --locked --target <target>",
          "cargo test --release --locked --target <target> --package measurably-store --test release_store_smoke",
          "cargo build --release --locked --target <target> (three explicit non-hook binaries)",
          "npm --prefix apps/desktop run tauri -- build --no-bundle --target <target>",
        ],
      },
      materials: {
        packagingManifestSha256: sha256File(manifestPath),
        assemblyScriptSha256: sha256File(assemblyScriptPath),
        verificationScriptSha256: sha256File(verificationScriptPath),
        workflowSha256: sha256File(workflowPath),
        nodeVersionFileSha256: sha256File(nodeVersionPath),
        rustToolchainFileSha256: sha256File(rustToolchainPath),
        cargoLockSha256: sha256File(options.cargoLock),
        desktopPackageLockSha256: sha256File(options.desktopPackageLock),
      },
    };
    writeFileSync(
      join(stagingDir, "provenance.validation.json"),
      `${JSON.stringify(provenance, null, 2)}\n`,
      {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      },
    );

    const files = artifactFiles(stagingDir).filter(
      (name) => name !== "SHA256SUMS",
    );
    const sums = files
      .map((name) => `${sha256File(join(stagingDir, name))}  ${name}`)
      .join("\n");
    writeFileSync(join(stagingDir, "SHA256SUMS"), `${sums}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    renameSync(stagingDir, outputDir);
    return { outputDir, files: [...files, "SHA256SUMS"] };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

function parseArguments(arguments_) {
  const parsed = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!key?.startsWith("--") || value === undefined)
      fail("arguments must be --name value pairs");
    const name = key.slice(2);
    if (parsed[name] !== undefined) fail(`duplicate argument: ${name}`);
    parsed[name] = value;
  }
  const allowed = new Set([
    "target",
    "source-dir",
    "output-dir",
    "desktop-sbom",
    "signature-receipt",
  ]);
  for (const name of Object.keys(parsed))
    if (!allowed.has(name)) fail(`unknown argument: ${name}`);
  for (const name of allowed)
    if (!parsed[name]) fail(`missing argument: ${name}`);
  return parsed;
}

function metadataFromEnvironment(environment) {
  return {
    sourceSha: environment.GITHUB_SHA,
    sourceRef: environment.GITHUB_REF,
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
    runnerOs: environment.RUNNER_OS,
    runnerArch: environment.RUNNER_ARCH,
    runnerImage: environment.ImageOS,
    runnerImageVersion: environment.ImageVersion,
    rustcVersion: environment.VALIDATION_RUSTC_VERSION,
    cargoVersion: environment.VALIDATION_CARGO_VERSION,
    nodeVersion: environment.VALIDATION_NODE_VERSION,
    npmVersion: environment.VALIDATION_NPM_VERSION,
    cargoCyclonedxVersion: environment.VALIDATION_CARGO_CYCLONEDX_VERSION,
  };
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (import.meta.url === invokedPath) {
  const arguments_ = parseArguments(process.argv.slice(2));
  assembleValidationArtifact({
    target: arguments_.target,
    sourceDir: arguments_["source-dir"],
    outputDir: arguments_["output-dir"],
    desktopSbom: arguments_["desktop-sbom"],
    signatureReceipt: arguments_["signature-receipt"],
    cargoLock: join(
      fileURLToPath(new URL("..", import.meta.url)),
      "Cargo.lock",
    ),
    desktopPackageLock: join(
      fileURLToPath(new URL("..", import.meta.url)),
      "apps",
      "desktop",
      "package-lock.json",
    ),
    workspace: process.env.GITHUB_WORKSPACE,
    metadata: metadataFromEnvironment(process.env),
  });
}
