#!/usr/bin/env node

import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPOSITORY_ROOT = path.resolve(SCRIPT_DIRECTORY, "..");
const ARCHIVE_ROOT = "measurably-extension";
const FIXED_DOS_DATE = 0x21; // 1980-01-01
const FIXED_DOS_TIME = 0;
const INCLUDED_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".md",
  ".png",
  ".svg",
]);
const TEXT_EXTENSIONS = new Set([".css", ".html", ".js", ".json", ".md", ".svg"]);
const EXCLUDED_NAMES = new Set(["__tests__", "build-prompt-actions.mjs"]);

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function collectFiles(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (EXCLUDED_NAMES.has(entry.name)) continue;

    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = path.join(directory, entry.name);
    const metadata = await lstat(absolutePath);

    if (metadata.isSymbolicLink()) {
      throw new Error(`Refusing to package symbolic link: ${relativePath}`);
    }
    if (metadata.isDirectory()) {
      files.push(...(await collectFiles(absolutePath, relativePath)));
      continue;
    }
    if (!metadata.isFile() || !INCLUDED_EXTENSIONS.has(path.extname(entry.name))) {
      continue;
    }

    const extension = path.extname(entry.name);
    const sourceBytes = await readFile(absolutePath);
    const bytes = TEXT_EXTENSIONS.has(extension)
      ? Buffer.from(sourceBytes.toString("utf8").replace(/\r\n?/gu, "\n"), "utf8")
      : sourceBytes;
    files.push({ relativePath, bytes });
  }

  return files;
}

function createStoredZip(files) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const file of files) {
    const archivePath = `${ARCHIVE_ROOT}/${file.relativePath}`;
    const name = Buffer.from(archivePath, "utf8");
    const checksum = crc32(file.bytes);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 names
    localHeader.writeUInt16LE(0, 8); // stored, not compressed
    localHeader.writeUInt16LE(FIXED_DOS_TIME, 10);
    localHeader.writeUInt16LE(FIXED_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(file.bytes.length, 18);
    localHeader.writeUInt32LE(file.bytes.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, file.bytes);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(FIXED_DOS_TIME, 12);
    centralHeader.writeUInt16LE(FIXED_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(file.bytes.length, 20);
    centralHeader.writeUInt32LE(file.bytes.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, name);

    localOffset += localHeader.length + name.length + file.bytes.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, end]);
}

export async function buildBrowserExtensionPackage({
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
  outputDirectory = path.join(repositoryRoot, "public", "downloads"),
} = {}) {
  const extensionRoot = path.join(repositoryRoot, "extension");
  const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));

  if (manifest.manifest_version !== 3 || !/^\d+\.\d+\.\d+$/.test(manifest.version ?? "")) {
    throw new Error("Expected a versioned Manifest V3 browser extension");
  }

  const files = await collectFiles(extensionRoot);
  if (!files.some((file) => file.relativePath === "manifest.json")) {
    throw new Error("The extension package must contain manifest.json");
  }

  const archive = createStoredZip(files);
  const digest = createHash("sha256").update(archive).digest("hex");
  const baseName = `measurably-browser-extension-${manifest.version}`;
  const archiveName = `${baseName}.zip`;
  const checksumName = `${archiveName}.sha256`;
  const receiptName = `${baseName}.json`;

  await mkdir(outputDirectory, { recursive: true });
  await writeFile(path.join(outputDirectory, archiveName), archive);
  await writeFile(path.join(outputDirectory, checksumName), `${digest}  ${archiveName}\n`);
  await writeFile(
    path.join(outputDirectory, receiptName),
    `${JSON.stringify(
      {
        schema: "measurably.browser-package.1",
        product: "Measurably browser extension",
        version: manifest.version,
        channel: "developer-preview",
        archive: archiveName,
        sha256: digest,
        bytes: archive.length,
        file_count: files.length,
        archive_root: ARCHIVE_ROOT,
        account_pairing: "paused",
      },
      null,
      2,
    )}\n`,
  );

  return {
    version: manifest.version,
    archiveName,
    checksumName,
    receiptName,
    digest,
    bytes: archive.length,
    fileCount: files.length,
    entryNames: files.map((file) => `${ARCHIVE_ROOT}/${file.relativePath}`),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await buildBrowserExtensionPackage();
  process.stdout.write(
    `Packaged ${result.archiveName} (${result.fileCount} files, ${result.bytes} bytes, sha256 ${result.digest})\n`,
  );
}
