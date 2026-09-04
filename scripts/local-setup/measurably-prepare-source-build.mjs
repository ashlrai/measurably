#!/usr/bin/env node
import {
  parsePreparedSourceArguments,
  prepareSourceBuild,
} from "./prepared-source-build.mjs";

try {
  const options = parsePreparedSourceArguments(process.argv.slice(2));
  const result = prepareSourceBuild(options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({
    status: "error",
    code: error instanceof Error ? error.message : "internal_error",
  })}\n`);
  process.exitCode = 1;
}
