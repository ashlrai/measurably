import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildBrowserExtensionPackage } from "../package-browser-extension.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

function parseStoredZip(archive) {
  const endOffset = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(endOffset >= 0, "end-of-central-directory record is present");
  const entryCount = archive.readUInt16LE(endOffset + 10);
  let offset = archive.readUInt32LE(endOffset + 16);
  const entries = new Map();

  for (let index = 0; index < entryCount; index += 1) {
    assert.equal(archive.readUInt32LE(offset), 0x02014b50);
    assert.equal(archive.readUInt16LE(offset + 10), 0, "entries use the stored method");
    const expectedCrc = archive.readUInt32LE(offset + 16);
    const size = archive.readUInt32LE(offset + 24);
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const localOffset = archive.readUInt32LE(offset + 42);
    const name = archive.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");

    assert.equal(archive.readUInt32LE(localOffset), 0x04034b50);
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const data = archive.subarray(dataOffset, dataOffset + size);
    assert.equal(data.length, size);
    assert.equal(crc32(data), expectedCrc, `${name} has a valid CRC-32`);
    entries.set(name, data);

    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

test("builds a deterministic, checksummed Manifest V3 developer-preview archive", async () => {
  const firstOutput = await mkdtemp(path.join(os.tmpdir(), "measurably-extension-first-"));
  const secondOutput = await mkdtemp(path.join(os.tmpdir(), "measurably-extension-second-"));

  try {
    const first = await buildBrowserExtensionPackage({
      repositoryRoot: REPOSITORY_ROOT,
      outputDirectory: firstOutput,
    });
    const second = await buildBrowserExtensionPackage({
      repositoryRoot: REPOSITORY_ROOT,
      outputDirectory: secondOutput,
    });

    assert.equal(first.version, "0.7.0");
    assert.ok(first.fileCount >= 20);
    assert.equal(first.digest, second.digest);
    assert.equal(first.bytes, second.bytes);

    const archive = await readFile(path.join(firstOutput, first.archiveName));
    assert.equal(archive.readUInt32LE(0), 0x04034b50);
    const entries = parseStoredZip(archive);
    assert.deepEqual([...entries.keys()], first.entryNames);
    assert.ok(entries.has("measurably-extension/manifest.json"));
    assert.ok(!entries.has("measurably-extension/build-prompt-actions.mjs"));
    assert.ok([...entries.keys()].every((name) => !name.includes("/__tests__/")));
    assert.ok([...entries.keys()].every((name) => name.startsWith("measurably-extension/")));
    assert.ok([...entries.keys()].every((name) => !name.includes("..")));
    for (const [name, data] of entries) {
      if (/\.(?:css|html|js|json|md|svg)$/u.test(name)) {
        assert.ok(!data.includes(13), `${name} uses checkout-independent LF endings`);
      }
    }

    const checksum = await readFile(path.join(firstOutput, first.checksumName), "utf8");
    assert.equal(checksum, `${first.digest}  ${first.archiveName}\n`);

    const receipt = JSON.parse(await readFile(path.join(firstOutput, first.receiptName), "utf8"));
    assert.equal(receipt.schema, "measurably.browser-package.1");
    assert.equal(receipt.channel, "developer-preview");
    assert.equal(receipt.sha256, first.digest);
    assert.equal(receipt.account_pairing, "paused");
  } finally {
    await rm(firstOutput, { recursive: true, force: true });
    await rm(secondOutput, { recursive: true, force: true });
  }
});
