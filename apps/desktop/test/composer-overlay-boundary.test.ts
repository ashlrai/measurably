import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const rustSource = readFileSync(
  new URL("../src-tauri/src/composer_overlay.rs", import.meta.url),
  "utf8",
);
const overlaySource = readFileSync(
  new URL("../src/composer-overlay.tsx", import.meta.url),
  "utf8",
);
const desktopStyles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);
const mainSource = readFileSync(
  new URL("../src/main.tsx", import.meta.url),
  "utf8",
);
const overlayCapability = JSON.parse(readFileSync(
  new URL("../src-tauri/capabilities/composer-overlay.json", import.meta.url),
  "utf8",
)) as { windows: string[]; permissions: string[] };
const mainCapability = JSON.parse(readFileSync(
  new URL("../src-tauri/capabilities/default.json", import.meta.url),
  "utf8",
)) as { windows: string[]; permissions: string[] };

function rustCommandBody(name: string): string {
  const start = rustSource.indexOf(`pub fn ${name}(`);
  expect(start, `${name} must remain registered as a native command`).toBeGreaterThan(-1);
  const nextCommand = rustSource.indexOf("\n#[tauri::command]", start);
  return rustSource.slice(start, nextCommand === -1 ? rustSource.length : nextCommand);
}

describe("native composer overlay boundaries", () => {
  it("isolates prompt-bearing commands to the dedicated overlay window", () => {
    expect(overlayCapability.windows).toEqual(["composer-overlay"]);
    expect(mainCapability.windows).toEqual(["main"]);
    expect(overlayCapability.windows).not.toContain("*");

    for (const command of [
      "composer_overlay_read_prompt",
      "composer_overlay_replace_prompt",
      "composer_overlay_resize",
      "composer_overlay_dismiss",
    ]) {
      expect(rustCommandBody(command)).toContain(
        "require_window(&window, OVERLAY_LABEL)?",
      );
    }

    for (const command of [
      "composer_overlay_request_access",
      "composer_overlay_set_enabled",
    ]) {
      expect(rustCommandBody(command)).toContain(
        'require_window(&window, "main")?',
      );
    }
  });

  it("renders one surface at a time and does not expose the dashboard in the overlay", () => {
    expect(mainSource).toContain(
      'const surface = new URLSearchParams(window.location.search).get("surface")',
    );
    expect(mainSource).toContain(
      'surface === "composer-overlay" ? <ComposerOverlay /> : <App />',
    );
  });

  it("keeps reads and writes explicit and never submits or uses the clipboard", () => {
    const nativeAndOverlay = `${rustSource}\n${overlaySource}`;
    for (const forbidden of [
      /AXPress/iu,
      /perform_action/iu,
      /kAXPressAction/iu,
      /navigator\.clipboard/iu,
      /clipboard\.read/iu,
      /clipboard\.write/iu,
      /dispatchEvent\([^)]*(?:key|submit)/iu,
      /requestSubmit/iu,
      /\.submit\(/iu,
    ]) {
      expect(nativeAndOverlay).not.toMatch(forbidden);
    }

    expect(overlaySource.match(/readComposerPrompt\(\)/gu)).toHaveLength(1);
    expect(overlaySource).toMatch(
      /<button className="composer-primary" type="button" disabled=\{phase === "reading"\} onClick=\{\(\) => void inspect\(\)\}>/u,
    );
    expect(rustSource).toMatch(
      /target\s*\.element\s*\.set_attribute_value\(&CFString::from_static_str\("AXValue"\), value\.as_ref\(\)\)/u,
    );
    expect(rustSource).toContain("automatic_send: false");
    expect(rustSource).toContain("automatic_send_enabled: false");
  });

  it("keeps the redesigned coach measurable, operable, and privacy-honest", () => {
    expect(overlaySource).toContain('className="composer-mark"');
    expect(overlaySource).toContain('src="/measurably-mark.svg"');
    expect(overlaySource).toContain('className="composer-actions" role="group"');
    expect(overlaySource).toContain("title={action.description}");
    expect(overlaySource).toContain("aria-pressed={activeAction === action.id}");
    expect(overlaySource).toContain("assessOwnedPrompt(session.original)");
    expect(overlaySource).toContain("assessOwnedPrompt(session.preview)");
    expect(overlaySource).toContain("Keep original");
    expect(overlaySource).toContain('disabled={phase === "applying" || !changed}');
    expect(overlaySource).toContain('setPhase("error")');
    expect(overlaySource).toContain("reviewRef.current?.focus()");
    expect(overlaySource).toContain("tabIndex={-1}");
    expect(overlaySource).toContain('role={phase === "error" ? "alert" : "status"}');
    expect(overlaySource).toContain('aria-live={phase === "error" ? "assertive" : "polite"}');
    expect(overlaySource).toContain("Current draft only · not persisted");
    expect(overlaySource).toContain("Apply edits the composer · never submits");

    expect(desktopStyles).toContain("@media (prefers-color-scheme: light)");
    expect(desktopStyles).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(desktopStyles).toContain(".composer-card button:focus-visible");
    expect(desktopStyles).toMatch(/\.composer-card button \{ min-height: 34px/u);
    expect(desktopStyles).toMatch(/\.composer-preview-heading button \{ min-height: 28px/u);

    for (const forbidden of [
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "console.log",
      "console.error",
    ]) {
      expect(overlaySource).not.toContain(forbidden);
    }
  });

  it("does not read prompt text during background focus and geometry polling", () => {
    const scanStart = rustSource.indexOf("match platform::focused_target()");
    const scanEnd = rustSource.indexOf("if active_lease", scanStart);
    expect(scanStart).toBeGreaterThan(-1);
    expect(scanEnd).toBeGreaterThan(scanStart);
    expect(rustSource.slice(scanStart, scanEnd)).not.toContain("read_prompt");

    const readBranch = rustSource.slice(
      rustSource.indexOf("Ok(WorkerRequest::Read(reply))"),
      rustSource.indexOf("Ok(WorkerRequest::Replace"),
    );
    expect(readBranch).toContain("platform::read_prompt(target)?");
  });

  it("consumes the apply capability before revalidating text and target", () => {
    const replaceBranch = rustSource.slice(
      rustSource.indexOf("Ok(WorkerRequest::Replace"),
      rustSource.indexOf("Ok(WorkerRequest::Resize"),
    );

    expect(replaceBranch).toContain("let lease = active_lease.take()");
    expect(replaceBranch).toContain("lease.expires_at < Instant::now()");
    expect(replaceBranch).toContain("lease.token.as_str() != apply_token");
    expect(replaceBranch).toMatch(
      /lease\.target_key\s*!= target\.rect\.key\(target\.pid, target\.process_instance\)/u,
    );
    expect(replaceBranch).toContain("platform::read_prompt(target)? != *lease.original");
    expect(replaceBranch).toContain("platform::focus_is_target_or_overlay(target)");
    expect(replaceBranch).toContain("platform::same_target(target, &lease.native_target)");
    expect(replaceBranch).not.toContain("active_lease = Some");
  });

  it("starts session opt-in disabled and requests access only from the setup action", () => {
    expect(rustSource).toContain("enabled: AtomicBool::new(false)");
    expect(rustCommandBody("composer_overlay_request_access")).not.toContain("enabled.store");
    expect(rustCommandBody("composer_overlay_set_enabled")).toContain("enabled.store");

    const actionStart = mainSource.indexOf("const requestOrToggle = async () =>");
    const setupAction = mainSource.slice(
      actionStart,
      mainSource.indexOf("return (", actionStart),
    );
    expect(setupAction).toContain("requestComposerOverlayAccess()");
    expect(mainSource.match(/requestComposerOverlayAccess\(\)/gu)).toHaveLength(1);
  });

  it("refreshes permission status on every supported return without enabling the session", () => {
    const setupStart = mainSource.indexOf("function ComposerOverlaySetup(");
    const effectStart = mainSource.indexOf("React.useEffect(() => {", setupStart);
    const effectEnd = mainSource.indexOf("const requestOrToggle = async () =>", effectStart);
    const permissionRefreshEffect = mainSource.slice(effectStart, effectEnd);

    expect(effectStart).toBeGreaterThan(-1);
    expect(effectEnd).toBeGreaterThan(effectStart);
    expect(permissionRefreshEffect).toContain("if (!supported)");
    expect(permissionRefreshEffect).not.toContain('status.permission === "granted"');
    expect(permissionRefreshEffect).toContain("}, [onChange, supported]);");
    expect(permissionRefreshEffect).toContain('document.visibilityState !== "visible"');
    expect(permissionRefreshEffect).toContain('window.addEventListener("focus", refreshPermissionStatus)');
    expect(permissionRefreshEffect).toContain('document.addEventListener("visibilitychange", refreshPermissionStatus)');
    expect(permissionRefreshEffect).toContain('window.removeEventListener("focus", refreshPermissionStatus)');
    expect(permissionRefreshEffect).toContain('document.removeEventListener("visibilitychange", refreshPermissionStatus)');
    expect(permissionRefreshEffect).toContain("getComposerOverlayStatus()");
    expect(permissionRefreshEffect).not.toContain("setComposerOverlayEnabled");
    expect(permissionRefreshEffect).not.toContain("requestComposerOverlayAccess");
  });

  it("accepts focus only from this process's exact overlay window", () => {
    expect(rustSource.match(/pid == std::process::id\(\) as i32/gu)).toHaveLength(2);
    expect(rustSource).toContain('const OVERLAY_TITLE: &str = "Measurably prompt coach"');
    expect(rustSource).toContain("focused_element_is_overlay(&element)");
    expect(rustSource).toContain("focused_element_is_overlay(&focused)");
  });

  it("keeps composer labels exact and scoped to each signed application", () => {
    expect(rustSource).toContain("fn composer_description_is_allowed(");
    expect(rustSource).toContain("CLAUDE_COMPOSER_DESCRIPTIONS.contains(&description)");
    expect(rustSource).toContain("CODEX_COMPOSER_DESCRIPTIONS.contains(&description)");
    expect(rustSource).toContain("running_app_version_is_allowed(pid, &bundle_id)");
    expect(rustSource).toContain("running_app_version_is_allowed(target.pid, &bundle_id)");
    expect(rustSource).toContain('"Write your prompt to Claude"');
    expect(rustSource).toContain('"Do anything"');
    expect(rustSource.match(/composer_description_is_allowed\(&bundle_id, description\.as_deref\(\)\)/gu)).toHaveLength(2);
  });

  it("uses only API-appropriate flags for live application identity checks", () => {
    expect(rustSource).toContain(
      "SecCode::copy_guest_with_attribues(None, &attributes, Flags::NONE)",
    );
    expect(rustSource).toContain(
      "code.check_validity(Flags::NO_NETWORK_ACCESS, &requirement)",
    );
    expect(rustSource).not.toContain("Flags::BASIC_VALIDATE_ONLY");
  });

  it("positions against the target monitor and hides on placement failure", () => {
    expect(rustSource).toContain(".monitor_from_point(");
    expect(rustSource).toContain(".work_area()");
    expect(rustSource).toContain(".to_logical::<f64>(scale)");
    expect(rustSource).toContain("if result.is_err()");
    expect(rustSource).toContain("let _ = window.hide()");
  });

  it("joins macOS full-screen spaces as an auxiliary overlay", () => {
    expect(rustSource).toContain(".visible_on_all_workspaces(true)");
    expect(rustSource).toContain("NSWindowCollectionBehavior::CanJoinAllSpaces");
    expect(rustSource).toContain("NSWindowCollectionBehavior::CanJoinAllApplications");
    expect(rustSource).toContain("NSWindowCollectionBehavior::FullScreenAuxiliary");
    expect(rustSource).toMatch(
      /NSProcessInfo::processInfo\(\)\s*\.isOperatingSystemAtLeastVersion/u,
    );
    expect(rustSource).toContain("majorVersion: 13");
    expect(rustSource).toContain("overlay_collection_behavior(");
    expect(rustSource).toContain("supports_cross_application: bool");
    expect(rustSource).toContain("NSWindowCollectionBehavior::Primary | NSWindowCollectionBehavior::Auxiliary");
    expect(rustSource).toContain("native_window.setCollectionBehavior(behavior)");
  });
});
