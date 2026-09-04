#!/usr/bin/env node
import { runCli } from "./local-setup.mjs";

try {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  const code = error instanceof Error ? error.message : "internal_error";
  const payload = { status: "error", code };
  if (error && typeof error === "object" && error.rollback) payload.rollback = error.rollback;
  process.stderr.write(`${JSON.stringify(payload)}\n`);
  process.exitCode = code === "unsupported_platform" ? 3 : 1;
}
