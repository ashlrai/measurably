import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { buildLocalCliPackage } from "../package-local-cli.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readNullTerminated(bytes) {
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end < 0 ? bytes.length : end).toString("utf8");
}

function parseTar(archive) {
  const tar = gunzipSync(archive);
  const entries = new Map();
  let offset = 0;
  while (offset + 512 <= tar.length && tar.subarray(offset, offset + 512).some((byte) => byte !== 0)) {
    const header = tar.subarray(offset, offset + 512);
    const name = readNullTerminated(header.subarray(0, 100));
    const size = Number.parseInt(readNullTerminated(header.subarray(124, 136)).trim(), 8);
    const mode = Number.parseInt(readNullTerminated(header.subarray(100, 108)).trim(), 8);
    assert.equal(readNullTerminated(header.subarray(257, 263)), "ustar");
    const dataStart = offset + 512;
    entries.set(name, { mode, bytes: tar.subarray(dataStart, dataStart + size) });
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

test("builds a deterministic installable CLI tarball with checksum and content-free receipt", async () => {
  const firstOutput = await mkdtemp(path.join(os.tmpdir(), "measurably-cli-first-"));
  const secondOutput = await mkdtemp(path.join(os.tmpdir(), "measurably-cli-second-"));
  try {
    const first = await buildLocalCliPackage({ repositoryRoot: REPOSITORY_ROOT, outputDirectory: firstOutput });
    const second = await buildLocalCliPackage({ repositoryRoot: REPOSITORY_ROOT, outputDirectory: secondOutput });
    assert.equal(first.version, "0.3.0");
    assert.equal(first.digest, second.digest);
    assert.equal(first.bytes, second.bytes);
    assert.deepEqual(first.entryNames, second.entryNames);

    const firstArchive = await readFile(path.join(firstOutput, first.archiveName));
    const secondArchive = await readFile(path.join(secondOutput, second.archiveName));
    assert.deepEqual(firstArchive, secondArchive);
    assert.equal(createHash("sha256").update(firstArchive).digest("hex"), first.digest);
    assert.equal(firstArchive[4], 0);
    assert.equal(firstArchive[5], 0);
    assert.equal(firstArchive[6], 0);
    assert.equal(firstArchive[7], 0);
    assert.equal(firstArchive[9], 0xff);

    const entries = parseTar(firstArchive);
    assert.deepEqual([...entries.keys()], first.entryNames);
    assert.ok(entries.has("package/package.json"));
    assert.ok(entries.has("package/bin/measurably.js"));
    assert.ok(entries.has("package/lib/integrations.js"));
    assert.equal(entries.get("package/bin/measurably.js").mode, 0o755);
    assert.ok([...entries.keys()].every((name) => name.startsWith("package/")));
    assert.ok([...entries.keys()].every((name) => !name.includes("..")));
    assert.ok([...entries.keys()].every((name) => !name.includes("/__tests__/")));
    for (const [name, entry] of entries) {
      if (/\.(?:js|json|md)$/u.test(name)) assert.ok(!entry.bytes.includes(13), `${name} uses LF endings`);
    }

    const checksum = await readFile(path.join(firstOutput, first.checksumName), "utf8");
    assert.equal(checksum, `${first.digest}  ${first.archiveName}\n`);
    const receiptText = await readFile(path.join(firstOutput, first.receiptName), "utf8");
    const receipt = JSON.parse(receiptText);
    assert.equal(receipt.schema, "measurably.cli-package.1");
    assert.equal(receipt.channel, "source-preview");
    assert.equal(receipt.sha256, first.digest);
    assert.equal(receipt.signed, false);
    assert.equal(receipt.prompt_content_in_receipt, false);
    assert.doesNotMatch(receiptText, /prompt_text|chat_history|credential/iu);
  } finally {
    await rm(firstOutput, { recursive: true, force: true });
    await rm(secondOutput, { recursive: true, force: true });
  }
});
