import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { createDoctorReport } from "../doctor.js";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliPath = join(testDirectory, "..", "..", "bin", "measurably.js");

function inspectHookStatus({ provider }) {
  if (provider === "codex") {
    return {
      state: "trust-required",
      configured: true,
      filesValid: true,
      trustRequired: true,
      cmuxDetected: true,
      filePath: "/PRIVATE/PATH",
      error: "PRIVATE_ERROR_CANARY",
    };
  }
  return {
    state: "configured",
    configured: true,
    filesValid: true,
    trustRequired: false,
    cmuxDetected: false,
  };
}

test("doctor distinguishes macOS, Linux, and Windows support without broad claims", () => {
  for (const [platform, name, targets, platformSupport] of [
    ["darwin", "macos", ["app", "dmg"], "supported"],
    ["linux", "linux", ["deb", "rpm", "appimage"], "supported"],
    ["win32", "windows", ["nsis", "msi"], "unsupported"],
  ]) {
    const report = createDoctorReport({
      platform,
      architecture: "test-arch",
      homeDirectory: "/PRIVATE/HOME",
      inspectHookStatus,
    });
    assert.equal(report.schema_version, "doctor.1");
    assert.equal(report.platform, name);
    assert.equal(report.architecture, "test-arch");
    assert.equal(report.local_agent.platform_support, platformSupport);
    assert.equal(report.local_agent.source_setup_checked, false);
    assert.equal(
      report.local_agent.state,
      platformSupport === "supported" ? "not_checked" : "unsupported_platform",
    );
    assert.deepEqual(report.distribution.desktop.package_targets, targets);
    assert.equal(report.distribution.desktop.trusted_installer, false);
    assert.equal(report.distribution.desktop.physical_acceptance, "not_run");
    assert.equal(report.distribution.browser_extension.state, "developer_preview");
    assert.equal(report.distribution.browser_extension.direct_archive, "available");
    assert.equal(report.distribution.browser_extension.archive_checked, false);
    assert.equal(report.distribution.browser_extension.public_store_package, false);
    assert.equal(report.local_capabilities.local_mcp.state, "source_preview");
    assert.equal(report.local_capabilities.local_mcp.transport, "stdio");
    assert.equal(report.local_capabilities.local_mcp.configuration_checked, false);
    assert.equal(report.local_capabilities.local_mcp.host_acceptance, "not_run");
  }
});

test("doctor keeps hook, cmux, desktop-app, and runtime boundaries explicit", () => {
  const report = createDoctorReport({
    platform: "darwin",
    homeDirectory: "/PRIVATE/HOME",
    inspectHookStatus,
  });

  assert.equal(report.integrations.codex.state, "trust-required");
  assert.equal(report.integrations.codex.trust_required, true);
  assert.equal(report.integrations.claude_code.state, "configured");
  assert.equal(report.integrations.cmux.state, "provider_hook_coexistence_detected");
  assert.equal(report.integrations.cmux.direct_integration, false);
  assert.equal(report.integrations.codex_desktop.state, "not_verified");
  assert.equal(report.integrations.codex_desktop.local_mcp_source_available, true);
  assert.equal(report.integrations.claude_desktop.state, "not_verified");
  assert.equal(report.integrations.claude_desktop.local_mcp_source_available, true);
  assert.equal(report.integrations.claude_cowork.state, "not_supported");
  assert.equal(report.integrations.claude_cowork.local_mcp_source_available, false);
  assert.equal(report.integrations.arbitrary_desktop_apps.state, "owned_editor_only");
  assert.equal(report.local_capabilities.rules.state, "ready");
  assert.equal(report.local_capabilities.local_model_rewrite.runtime_checked, false);
  assert.equal(report.local_capabilities.local_voice.runtime_checked, false);
});

test("doctor output is content-free and hook inspection failures stay closed", () => {
  const report = createDoctorReport({
    platform: "linux",
    homeDirectory: "/PRIVATE/HOME",
    inspectHookStatus({ provider }) {
      if (provider === "codex") throw new Error("PRIVATE_ERROR_CANARY");
      return inspectHookStatus({ provider });
    },
  });
  const serialized = JSON.stringify(report);

  assert.equal(report.integrations.codex.state, "unavailable");
  assert.equal(report.integrations.codex.configured, false);
  assert.doesNotMatch(serialized, /PRIVATE|prompt text|chat content/iu);
  assert.deepEqual(report.privacy, {
    prompt_content_read: false,
    clipboard_read: false,
    chat_history_read: false,
    process_scan: false,
    credential_read: false,
    network_probe: false,
    state_mutated: false,
  });
});

test("doctor module has no prompt-input, process-execution, or network implementation", () => {
  const source = readFileSync(join(testDirectory, "..", "doctor.js"), "utf8");
  assert.doesNotMatch(
    source,
    /process\.stdin|readFileSync|readFile\s*\(|spawn|execFile|fetch\s*\(|https?:\/\//u,
  );
  assert.doesNotMatch(source, /node:(?:http|https|net|tls|child_process)/u);
});

test("doctor CLI emits JSON without consuming or reflecting stdin", () => {
  const canary = "PRIVATE_PROMPT_CANARY";
  const result = spawnSync(process.execPath, [cliPath, "doctor", "--json"], {
    encoding: "utf8",
    input: canary,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.doesNotMatch(result.stdout, new RegExp(canary, "u"));
  const report = JSON.parse(result.stdout);
  assert.equal(report.schema_version, "doctor.1");
  assert.equal(report.privacy.prompt_content_read, false);
  assert.equal(report.privacy.network_probe, false);
});

test("doctor rejects unknown arguments with a content-free error", () => {
  const result = spawnSync(process.execPath, [
    cliPath,
    "doctor",
    "--secret",
    "PRIVATE_ARGV_CANARY",
  ], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "measurably_doctor_error: invalid_arguments\n");
  assert.doesNotMatch(result.stderr, /PRIVATE_ARGV_CANARY/u);
});
