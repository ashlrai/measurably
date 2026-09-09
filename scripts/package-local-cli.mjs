#!/usr/bin/env node

import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPOSITORY_ROOT = path.resolve(SCRIPT_DIRECTORY, "..");
const TEXT_EXTENSIONS = new Set([".js", ".json", ".md"]);
const TAR_BLOCK_BYTES = 512;

function writeString(header, offset, length, value) {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > length) throw new Error("archive_path_too_long");
  bytes.copy(header, offset);
}
function writeOctal(header, offset, length, value) {
  const encoded = value.toString(8).padStart(length - 1, "0");
  if (encoded.length >= length) throw new Error("archive_value_too_large");
  writeString(header, offset, length, `${encoded}\0`);
}

function tarHeader(name, size, mode) {
  const header = Buffer.alloc(TAR_BLOCK_BYTES);
  writeString(header, 0, 100, name);
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  writeString(header, 257, 6, "ustar\0");
  writeString(header, 263, 2, "00");
  writeString(header, 265, 32, "root");
  writeString(header, 297, 32, "root");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  writeString(header, 148, 8, `${checksum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

function createTar(files) {
  const parts = [];
  for (const file of files) {
    parts.push(tarHeader(file.archivePath, file.bytes.length, file.mode));
    parts.push(file.bytes);
    const padding = (TAR_BLOCK_BYTES - file.bytes.length % TAR_BLOCK_BYTES) % TAR_BLOCK_BYTES;
    if (padding) parts.push(Buffer.alloc(padding));
  }
  parts.push(Buffer.alloc(TAR_BLOCK_BYTES * 2));
  return Buffer.concat(parts);
}

function createDeterministicGzip(bytes) {
  const archive = gzipSync(bytes, { level: 9, mtime: 0 });
  archive.fill(0, 4, 8);
  archive[9] = 0xff;
  return archive;
}

function normalizeSourceBytes(relativePath, bytes) {
  return TEXT_EXTENSIONS.has(path.extname(relativePath))
    ? Buffer.from(bytes.toString("utf8").replace(/\r\n?/gu, "\n"), "utf8")
    : bytes;
}

async function collectPackageFiles(cliDirectory, manifest) {
  const declared = ["package.json", ...(manifest.files || [])];
  if (!declared.includes("bin/measurably.js") || !declared.includes("lib/integrations.js")) {
    throw new Error("required_cli_files_missing");
  }

  const unique = [...new Set(declared)].sort((left, right) => left.localeCompare(right));
  const files = [];
  for (const relativePath of unique) {
    if (
      typeof relativePath !== "string" ||
      relativePath.length === 0 ||
      path.isAbsolute(relativePath) ||
      relativePath.split(/[\\/]/u).includes("..")
    ) {
      throw new Error("unsafe_package_path");
    }
    const sourcePath = path.join(cliDirectory, relativePath);
    const metadata = await lstat(sourcePath);
    if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error("unsafe_package_entry");
    const bytes = normalizeSourceBytes(relativePath, await readFile(sourcePath));
    files.push({
      archivePath: `package/${relativePath.replaceAll(path.sep, "/")}`,
      bytes,
      mode: relativePath === "bin/measurably.js" ? 0o755 : 0o644,
    });
  }
  return files;
}

export async function buildLocalCliPackage({
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
  outputDirectory = path.join(repositoryRoot, "public", "downloads"),
} = {}) {
  const cliDirectory = path.join(repositoryRoot, "cli");
  const manifest = JSON.parse(await readFile(path.join(cliDirectory, "package.json"), "utf8"));
  if (manifest.name !== "measurably-cli" || !/^\d+\.\d+\.\d+$/u.test(manifest.version || "")) {
    throw new Error("invalid_cli_manifest");
  }

  const files = await collectPackageFiles(cliDirectory, manifest);
  const archive = createDeterministicGzip(createTar(files));
  const digest = createHash("sha256").update(archive).digest("hex");
  const baseName = `measurably-cli-${manifest.version}`;
  const archiveName = `${baseName}.tgz`;
  const checksumName = `${archiveName}.sha256`;
  const receiptName = `${baseName}.json`;

  await mkdir(outputDirectory, { recursive: true });
  await writeFile(path.join(outputDirectory, archiveName), archive);
  await writeFile(path.join(outputDirectory, checksumName), `${digest}  ${archiveName}\n`);
  await writeFile(path.join(outputDirectory, receiptName), `${JSON.stringify({
    schema: "measurably.cli-package.1",
    product: "Measurably CLI",
    version: manifest.version,
    channel: "source-preview",
    archive: archiveName,
    sha256: digest,
    bytes: archive.length,
    file_count: files.length,
    archive_root: "package",
    node: manifest.engines?.node || "unavailable",
    integrations: ["codex", "claude-code"],
    cmux: "indirect",
    signed: false,
    prompt_content_in_receipt: false,
  }, null, 2)}\n`);

  return {
    version: manifest.version,
    archiveName,
    checksumName,
    receiptName,
    digest,
    bytes: archive.length,
    fileCount: files.length,
    entryNames: files.map((file) => file.archivePath),
  };
}

function parseArguments(args) {
  if (args.length === 0) return {};
  if (args.length === 2 && args[0] === "--output-dir" && args[1] && !args[1].startsWith("--")) {
    return { outputDirectory: path.resolve(args[1]) };
  }
  throw new Error("invalid_arguments");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await buildLocalCliPackage(parseArguments(process.argv.slice(2)));
    process.stdout.write(
      `Packaged ${result.archiveName} (${result.fileCount} files, ${result.bytes} bytes, sha256 ${result.digest})\n`,
    );
  } catch (error) {
    const code = error instanceof Error && error.message === "invalid_arguments"
      ? "invalid_arguments"
      : "package_failed";
    process.stderr.write(`measurably_cli_package_error: ${code}\n`);
    process.exitCode = code === "invalid_arguments" ? 2 : 1;
  }
}
