import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseLocalModelOptions, rewriteWithLocalModel } from "../local-model.js";

const executable = fileURLToPath(new URL("../../bin/measurably.js", import.meta.url));

function runCli(args, input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [executable, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("accepts numeric loopback only and constructs fixed provider paths", () => {
  assert.equal(
    parseLocalModelOptions({ runtime: "ollama", endpoint: "http://127.0.0.1:11434", model: "qwen2.5:7b" }).endpoint.href,
    "http://127.0.0.1:11434/api/chat"
  );
  assert.equal(
    parseLocalModelOptions({ runtime: "openai-compatible", endpoint: "http://[::1]:1234/v1", model: "local/model" }).endpoint.href,
    "http://[::1]:1234/v1/chat/completions"
  );

  for (const endpoint of [
    "https://127.0.0.1:11434",
    "http://localhost:11434",
    "http://127.0.0.2:11434",
    "http://user:secret@127.0.0.1:11434",
    "http://127.0.0.1:11434/?token=secret",
  ]) {
    assert.throws(
      () => parseLocalModelOptions({ runtime: "ollama", endpoint, model: "safe-model" }),
      /invalid_local_model_config/
    );
  }
});

test("sends prompt only in a bounded loopback POST and returns an Ollama rewrite", async () => {
  const prompt = "help me write some code LOCAL_PROMPT_CANARY";
  await withServer((request, response) => {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/api/chat");
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const decoded = JSON.parse(body);
      assert.equal(decoded.messages[1].content, prompt);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ message: { role: "assistant", content: "Build the requested module and return tests." } }));
    });
  }, async (endpoint) => {
    const result = await rewriteWithLocalModel({ runtime: "ollama", endpoint, model: "qwen2.5:7b", action: "enhance", prompt });
    assert.equal(result.tier, "local-model");
    assert.equal(result.prompt, "Build the requested module and return tests.");
  });
});

test("supports OpenAI-compatible loopback responses", async () => {
  await withServer((request, response) => {
    assert.equal(request.url, "/v1/chat/completions");
    response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Return a concise JSON report." } }] }));
  }, async (endpoint) => {
    const result = await rewriteWithLocalModel({
      runtime: "openai-compatible",
      endpoint: `${endpoint}/v1`,
      model: "local-model",
      action: "polish",
      prompt: "please return json",
    });
    assert.equal(result.prompt, "Return a concise JSON report.");
  });
});

test("CLI selects a local model only with a complete explicit configuration", async () => {
  await withServer((_request, response) => {
    response.end(JSON.stringify({ message: { content: "Implement the endpoint and include regression tests." } }));
  }, async (endpoint) => {
    const result = await runCli([
      "rewrite",
      "--action", "enhance",
      "--stdin",
      "--local-runtime", "ollama",
      "--endpoint", endpoint,
      "--model", "qwen2.5:7b",
    ], "fix the endpoint");
    assert.deepEqual(result, {
      code: 0,
      stdout: "Implement the endpoint and include regression tests.\n",
      stderr: "",
    });
  });

  const incomplete = await runCli([
    "rewrite",
    "--action", "enhance",
    "--stdin",
    "--local-runtime", "ollama",
  ], "PRIVATE_PROMPT_CANARY");
  assert.equal(incomplete.code, 2);
  assert.equal(incomplete.stdout, "");
  assert.equal(incomplete.stderr, "measurably_rewrite_error: invalid_arguments\n");
  assert.doesNotMatch(incomplete.stderr, /PRIVATE_PROMPT_CANARY/);
});

test("rejects redirects, oversized bodies, unsafe output, and deadline overruns", async () => {
  await withServer((_request, response) => {
    response.statusCode = 302;
    response.setHeader("location", "https://example.com");
    response.end();
  }, async (endpoint) => {
    await assert.rejects(
      rewriteWithLocalModel({ runtime: "ollama", endpoint, model: "safe", action: "polish", prompt: "prompt" }),
      /local_model_unavailable/
    );
  });

  await withServer((_request, response) => {
    response.end(JSON.stringify({ message: { content: "x".repeat(70_000) } }));
  }, async (endpoint) => {
    await assert.rejects(
      rewriteWithLocalModel({ runtime: "ollama", endpoint, model: "safe", action: "polish", prompt: "prompt" }),
      /local_model_invalid_response/
    );
  });

  await withServer((_request, response) => {
    response.end(JSON.stringify({ message: { content: "safe\u202espoofed" } }));
  }, async (endpoint) => {
    await assert.rejects(
      rewriteWithLocalModel({ runtime: "ollama", endpoint, model: "safe", action: "polish", prompt: "prompt" }),
      /local_model_invalid_response/
    );
  });

  await withServer(() => {}, async (endpoint) => {
    await assert.rejects(
      rewriteWithLocalModel({ runtime: "ollama", endpoint, model: "safe", action: "polish", prompt: "prompt", timeoutMs: 20 }),
      /local_model_timeout/
    );
  });
});

test("rejects unsafe prompt controls before network work", async () => {
  let requests = 0;
  await withServer((_request, response) => {
    requests += 1;
    response.end(JSON.stringify({ message: { content: "not reached" } }));
  }, async (endpoint) => {
    await assert.rejects(
      rewriteWithLocalModel({
        runtime: "ollama",
        endpoint,
        model: "safe",
        action: "polish",
        prompt: "safe\u202espoofed",
      }),
      /invalid_local_model_request/
    );
  });
  assert.equal(requests, 0);
});

test("normalizes Windows CRLF input but rejects a lone carriage return", async () => {
  let receivedPrompt;
  await withServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      receivedPrompt = JSON.parse(body).messages[1].content;
      response.end(JSON.stringify({ message: { content: "First line\r\nSecond line" } }));
    });
  }, async (endpoint) => {
    const result = await rewriteWithLocalModel({
      runtime: "ollama",
      endpoint,
      model: "safe",
      action: "polish",
      prompt: "first line\r\nsecond line\r\n",
    });
    assert.equal(receivedPrompt, "first line\nsecond line\n");
    assert.equal(result.prompt, "First line\nSecond line");

    await assert.rejects(
      rewriteWithLocalModel({
        runtime: "ollama",
        endpoint,
        model: "safe",
        action: "polish",
        prompt: "first line\rsecond line",
      }),
      /invalid_local_model_request/
    );
  });
});

test("module has no persistence, provider credentials, or prompt logging paths", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) => readFile(new URL("../local-model.js", import.meta.url), "utf8"));
  for (const forbidden of ["process.env", "console.", "writeFile", "appendFile", "authorization", "https.request"]) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
});
