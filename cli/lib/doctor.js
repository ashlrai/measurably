import { homedir } from "node:os";

import { SUPPORTED_HOOK_PROVIDERS, hookStatus } from "./hook-config.js";

export const DOCTOR_SCHEMA_VERSION = "doctor.1";

function platformName(platform) {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  if (platform === "linux") return "linux";
  return "unsupported";
}

function packageTargets(platform) {
  if (platform === "darwin") return ["app", "dmg"];
  if (platform === "win32") return ["nsis", "msi"];
  if (platform === "linux") return ["deb", "rpm", "appimage"];
  return [];
}

function inspectHook(provider, { platform, homeDirectory, inspect }) {
  try {
    const status = inspect({ provider, platform, homeDirectory });
    return {
      provider,
      state: typeof status?.state === "string" ? status.state : "unavailable",
      configured: status?.configured === true,
      files_valid: status?.filesValid === true,
      trust_required: status?.trustRequired === true,
      cmux_detected: status?.cmuxDetected === true,
      agent_health: "not_checked",
    };
  } catch {
    return {
      provider,
      state: "unavailable",
      configured: false,
      files_valid: false,
      trust_required: false,
      cmux_detected: false,
      agent_health: "not_checked",
    };
  }
}

/**
 * Builds a content-free local readiness report. This deliberately inspects only
 * Measurably-owned Codex and Claude hook configuration. It does not read stdin,
 * prompts, clipboard contents, chat history, processes, credentials, or network
 * endpoints, and it does not start or mutate any service.
 */
export function createDoctorReport({
  platform = process.platform,
  architecture = process.arch,
  homeDirectory = homedir(),
  inspectHookStatus = hookStatus,
} = {}) {
  const os = platformName(platform);
  const sourceSetupAvailable = platform === "darwin" || platform === "linux";
  const hooks = Object.fromEntries(
    SUPPORTED_HOOK_PROVIDERS.map((provider) => [
      provider,
      inspectHook(provider, {
        platform,
        homeDirectory,
        inspect: inspectHookStatus,
      }),
    ]),
  );
  const cmuxDetected = Object.values(hooks).some((status) => status.cmux_detected);

  return {
    schema_version: DOCTOR_SCHEMA_VERSION,
    platform: os,
    architecture,
    privacy: {
      prompt_content_read: false,
      clipboard_read: false,
      chat_history_read: false,
      process_scan: false,
      credential_read: false,
      network_probe: false,
      state_mutated: false,
    },
    local_capabilities: {
      rules: {
        state: "ready",
        network_required: false,
      },
      local_model_rewrite: {
        state: "explicit_loopback_runtime_supported",
        runtime_checked: false,
        settings_persisted: false,
      },
      local_voice: {
        state: "compatible_local_adapter_required",
        runtime_checked: false,
        settings_persisted: false,
      },
      local_mcp: {
        state: "source_preview",
        transport: "stdio",
        deterministic_tools: ["score_prompt", "rewrite_prompt", "suggest_next_prompt"],
        network_required: false,
        configuration_checked: false,
        host_acceptance: "not_run",
      },
    },
    local_agent: {
      state: sourceSetupAvailable ? "not_checked" : "unsupported_platform",
      platform_support: sourceSetupAvailable ? "supported" : "unsupported",
      source_setup_checked: false,
      service_health: "not_checked",
    },
    integrations: {
      terminal_cli: {
        state: "ready",
        input: "explicit_stdin_only",
      },
      codex: hooks.codex,
      claude_code: hooks.claude,
      cmux: {
        state: cmuxDetected ? "provider_hook_coexistence_detected" : "not_detected",
        direct_integration: false,
      },
      codex_desktop: {
        state: "not_verified",
        dedicated_adapter: false,
        local_mcp_source_available: true,
        local_mcp_configuration_checked: false,
      },
      claude_desktop: {
        state: "not_verified",
        dedicated_adapter: false,
        local_mcp_source_available: true,
        local_mcp_configuration_checked: false,
      },
      claude_cowork: {
        state: "not_supported",
        dedicated_adapter: false,
        local_mcp_source_available: false,
      },
      arbitrary_desktop_apps: {
        state: "owned_editor_only",
        automatic_capture: false,
        automatic_send: false,
      },
    },
    distribution: {
      cli: {
        state: "source_preview",
        public_package: false,
      },
      desktop: {
        state: "source_candidate",
        package_targets: packageTargets(platform),
        trusted_installer: false,
        physical_acceptance: "not_run",
      },
      browser_extension: {
        state: "developer_preview",
        direct_archive: "available",
        archive_checked: false,
        public_store_package: false,
      },
    },
  };
}
