import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../fixtures/everywhere/local-rewrite-contract-v1.json",
        import.meta.url,
      ),
    ),
    "utf8",
  ),
);

const expectedActions = [
  "enhance",
  "polish",
  "formalize",
  "shorten",
  "structure",
];

test("local rewrite fixture pins the closed five-action contract", () => {
  assert.equal(fixture.schemaVersion, "local-rewrite-fixture.1");
  assert.deepEqual(
    fixture.cases.map(({ action }) => action).sort(),
    expectedActions.toSorted(),
  );
  assert.equal(new Set(fixture.cases.map(({ action }) => action)).size, 5);

  for (const contractCase of fixture.cases) {
    assert.deepEqual(Object.keys(contractCase).sort(), [
      "action",
      "expectedOutput",
      "input",
    ]);
    assert.ok(contractCase.input.length > 0);
    assert.ok(Buffer.byteLength(contractCase.input, "utf8") <= 10_000);

    assert.ok(Buffer.byteLength(contractCase.expectedOutput, "utf8") <= 10_000);
  }
});
