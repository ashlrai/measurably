import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const backendSource = readFileSync(
  new URL("../src-tauri/src/main.rs", import.meta.url),
  "utf8",
);

const config = JSON.parse(readFileSync(
  new URL("../src-tauri/tauri.conf.json", import.meta.url),
  "utf8",
)) as {
  app: { security: { csp: string } };
  bundle: { createUpdaterArtifacts: boolean };
};

function platformTargets(platform: "macos" | "windows" | "linux") {
  const platformConfig = JSON.parse(readFileSync(
    new URL(`../src-tauri/tauri.${platform}.conf.json`, import.meta.url),
    "utf8",
  )) as { bundle: { targets: string[] } };
  return platformConfig.bundle.targets;
}

describe("desktop setup boundary", () => {
  it("exposes a read-only setup command with automation disabled", () => {
    expect(backendSource).toContain('const SETUP_SCHEMA_VERSION: &str = "desktop.setup.1"');
    expect(backendSource).toContain("fn desktop_setup_status(state: tauri::State<'_, CompanionRuntimeState>) -> DesktopSetupStatus");
    expect(backendSource).toContain("desktop_setup_status,");
    expect(backendSource).toContain("automatic_capture_enabled: false");
    expect(backendSource).toContain("automatic_send_enabled: false");
    expect(backendSource).toContain("trusted_installer_available: false");
    expect(backendSource).toContain('physical_acceptance: "not_run"');
  });

  it("opens the owned editor from a tray and shortcut without enabling capture", () => {
    expect(backendSource).toContain('const COMPANION_EVENT: &str = "measurably://open-coach"');
    expect(backendSource).toContain("tauri_plugin_global_shortcut::Builder::new()");
    expect(backendSource).toContain('TrayIconBuilder::with_id("measurably-companion")');
    expect(backendSource).toContain("open_prompt_coach(app)");
    expect(backendSource).toContain("let shortcut_plugin_ready = app");
    expect(backendSource).toContain("let tray_available = (|| -> tauri::Result<()> {");
    expect(backendSource).toContain(".tray_available");
    expect(backendSource).toContain(".store(tray_available, Ordering::Relaxed)");
    expect(backendSource).not.toMatch(/read_clipboard|focused_field_read|auto_send/u);
  });

  it("keeps release updater activation off and network access closed", () => {
    expect(config.bundle.createUpdaterArtifacts).toBe(false);
    expect(config.app.security.csp).toContain("connect-src ipc: http://ipc.localhost");
    expect(config.app.security.csp).not.toMatch(/https:\/\//);
  });

  it("declares candidate package recipes without claiming package trust", () => {
    expect(platformTargets("macos")).toEqual(["app", "dmg"]);
    expect(platformTargets("windows")).toEqual(["nsis", "msi"]);
    expect(platformTargets("linux")).toEqual(["deb", "rpm", "appimage"]);
  });
});
