import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const readSource = (relativePath) => readFileSync(
  fileURLToPath(new URL(`../../${relativePath}`, import.meta.url)),
  "utf8",
);

test("desktop local model stays opt-in with a visible Rules fallback", () => {
  const client = readSource("apps/desktop/src/local-model-client.ts");
  const ui = readSource("apps/desktop/src/main.tsx");

  assert.match(client, /enabled: false/);
  assert.match(client, /Rules · Offline/);
  assert.match(client, /Rules · Fallback/);
  assert.match(ui, /attemptLocalModel/);
  assert.match(ui, /setModelState\(rulesEngineState\(fallbackMessage\)\)/);
  assert.match(ui, /rewriteWithRules\(action, attempt\.message\)/);
  assert.match(ui, /suggestWithRules\(attempt\.message\)/);
  assert.match(ui, /requestLifecycle\.cancelActive\(\)/);
  assert.match(ui, /aria-label="Cancel active local model request"/);
  assert.doesNotMatch(`${client}\n${ui}`, /localStorage|sessionStorage|indexedDB/);
});

test("native transport rejects ambient routing and registers cancellation", () => {
  const transport = readSource("apps/desktop/src-tauri/src/local_model.rs");
  const main = readSource("apps/desktop/src-tauri/src/main.rs");

  assert.match(transport, /\.no_proxy\(\)/);
  assert.match(transport, /\.redirect\(Policy::none\(\)\)/);
  assert.match(transport, /parse::<IpAddr>/);
  assert.match(transport, /MAX_RESPONSE_BYTES/);
  assert.match(transport, /tokio::time::timeout/);
  assert.match(main, /local_model::local_model_rewrite/);
  assert.match(main, /local_model::local_model_cancel/);
  assert.doesNotMatch(transport, /Authorization|Bearer|api[_-]?key/i);
});
