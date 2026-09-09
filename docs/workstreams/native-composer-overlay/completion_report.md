# Native composer overlay candidate report

## Delivered in source

- A dedicated, compact Tauri overlay beside an eligible macOS prompt composer.
- Signed identity checks for Claude Desktop and Codex Desktop.
- Exact `AXTextArea` plus `Prompt` description matching, enabled/focused/settable checks, secure-field rejection, and bounded Accessibility calls.
- A session-only opt-in independent from the macOS Accessibility grant.
- Explicit **Improve**, local Rules scoring and rewrite previews, and explicit **Apply**.
- A random 256-bit one-use Apply capability with a 45-second lifetime, exact native-element and process-generation binding, unchanged-source comparison, and write readback.
- Dedicated command/window authorization and an overlay-only Tauri capability.
- No automatic submission, Send invocation, synthesized input, clipboard fallback, background text read, or raw-prompt persistence path.
- Honest Windows/Linux unsupported status with the existing owned-editor fallback.

## Verified locally

- Desktop TypeScript/Vite production build.
- Strict Rust Clippy with warnings denied.
- 31 desktop Rust tests.
- 55 desktop frontend tests, including seven native-overlay boundary tests.
- npm dependency audit with no vulnerabilities.
- Diff-only secret scan with no findings.
- macOS release `.app` build, ad-hoc signing, strict code-signature verification, and byte-identical installation into the local Applications directory.
- Three rounds of independent release-blocker review; the final review reported no P0/P1 finding in the overlay diff.

## Not yet accepted

- The installed ad-hoc artifact has not completed macOS Accessibility consent or
  a live Improve/Apply cycle in Claude or Codex.
- The current Codex desktop UI cannot be inspected through this task's desktop
  automation policy, and the Tauri webview accessibility inspection timed out.
- The artifact is not Developer ID signed, notarized, or publicly distributed.
- Windows UI Automation and Linux AT-SPI adapters do not exist in this candidate.
- Cross-target source checks from macOS were blocked by host tooling rather than
  overlay source errors: Windows lacked `llvm-rc`, and Linux lacked a configured
  D-Bus/sysroot `pkg-config` cross environment. Native target-host verification
  remains required.

See [`../../native-composer-overlay.md`](../../native-composer-overlay.md) for
the canonical setup, privacy boundary, and acceptance matrix.
