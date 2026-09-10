# Native composer overlay candidate

The native composer overlay is an opt-in macOS source candidate for reviewing
and improving the current draft in Claude Desktop or Codex Desktop. It presents
a compact control branded with the Measurably M, then expands into an adaptive
score-and-rewrite card only after the user selects **Improve**. It is not a
released integration and has not completed the full physical-device, signing,
notarization, accessibility, or app-version acceptance matrix.

Windows and Linux do not implement native focused-composer access. On those
platforms, `Control+Shift+M` opens Measurably's owned editor, where the user can
paste and copy explicitly. That fallback does not inspect another application.

## Platform status

| Platform | Native overlay | Current supported path | Remaining evidence |
| --- | --- | --- | --- |
| macOS | Source candidate for signed Claude Desktop and Codex Desktop processes | Explicit session enablement after macOS Accessibility permission | Physical app-version, focus, geometry, accessibility, package-signing, and notarization acceptance |
| Windows | Unavailable | `Control+Shift+M` opens the owned editor | A bounded UI Automation design plus physical, accessibility, elevated-target, packaging, and publisher acceptance |
| Linux | Unavailable | `Control+Shift+M` opens the owned editor | A bounded AT-SPI/X11 design, an explicit Wayland fallback, and physical desktop/package acceptance |

The status above describes repository source. It does not prove that a packaged
artifact installs, receives permission, recognizes a current third-party app
version, or behaves correctly on a user's device.

## Privacy and authority boundary

macOS Accessibility permission is an operating-system-wide authorization with
broader technical reach than this feature needs. Permission is not equivalent
to Measurably product consent. The current source therefore keeps the overlay
off at every process start and requires an explicit enable action from the main
Measurably window for that session.

While enabled, the candidate polls focused-element metadata and geometry to
decide whether to show an **Improve** control. It does not subscribe to
keystrokes or text-change events and does not read the draft merely because a
supported field has focus. Prompt content crosses the boundary only after the
user clicks **Improve**:

Placement selects the monitor containing the composer, converts that monitor's
visible work area to logical points, and clamps the overlay within it. If the
monitor or position cannot be resolved, the overlay stays hidden rather than
falling back to another display or retaining a stale position.

The macOS window always requests join-all-Spaces and full-screen-auxiliary
behavior. On macOS 13 and later, a runtime OS-version check also removes the
original primary/auxiliary app-group bits and requests cross-application Space
membership. On macOS 11 and 12, the cross-application bit remains unset and the
original app-group bits remain intact. This retains the macOS 11/12 runtime code
path without attempting to activate the macOS 13 behavior; it does not by
itself establish a pinned minimum-system version or packaged compatibility.
Automated flag tests do not replace physical full-screen, Spaces, Stage Manager,
multi-display, or packaged-device acceptance.

1. Native code reads the focused field's current value, capped at 10,000 UTF-8
   bytes and rejected when empty or when it contains unsafe control or Unicode
   direction characters.
2. The draft and a short-lived apply capability are serialized to the dedicated
   local overlay webview. The webview derives a readiness score, score-specific
   guidance, and the leading recommendation in volatile application memory.
3. The user explicitly chooses one of the five deterministic Rules rewrites and
   reviews its updated score and read-only preview. **Apply** remains disabled
   until the preview differs from the original; **Keep original** restores the
   initial draft.
4. Native code consumes the one-use capability, checks its 45-second lifetime,
   checks the exact accessibility element plus PID/process-start identity,
   rereads the field, and refuses the write if the original draft changed. It
   reads back the value after replacement.

After the explicit read, **Save / Recall** may move the current reviewed preview
to the owned desktop Library through a transient in-process event. It does not
save, embed, search, apply, copy, or submit the draft. The Library still requires
its own explicit action and keeps content out of measurement history.

The overlay does not read conversation history, assistant output, next-prompt
context, screenshots, clipboard contents, files, or keystrokes. It does not
call a model or network provider, persist raw draft text, add raw text to
derived history or analytics, or automatically submit. **Apply** sets composer
text only: it does not press Enter, click Send, synthesize input, or fall back
through the clipboard.

The native lease uses best-effort zeroizing storage. JavaScript strings, Tauri
IPC serialization, WebKit, Core Foundation, the allocator, and the target app
may create copies that Measurably cannot synchronously locate or erase. Closing
the preview, disabling the session feature, losing the eligible target, expiry,
or process exit drops application-owned session state; it is not a guarantee of
immediate physical-memory erasure.

## Target eligibility

The macOS candidate accepts only these source identities:

- Claude Desktop bundle ID `com.anthropic.claudefordesktop`, signed by Team ID
  `Q6L2SF6YDW`.
- Codex Desktop bundle ID `com.openai.codex`, signed by Team ID `2DC432GLL2`.

The running process must satisfy the matching Apple code-signing requirement.
The focused element must be an enabled, focused, writable `AXTextArea`, must not
report the secure-text subrole, and must satisfy the candidate geometry bounds,
including a minimum 280-by-32-point frame. Target profiles also require an exact
known app version and an exact app-scoped accessible description. Claude
1.49585.0 accepts its shipped localized prompt labels plus the older `Prompt`
label; Codex 26.901.51231 accepts `Prompt`, `Do anything`, `Message ChatGPT`, or
`Work with ChatGPT`. Unknown versions, labels assigned to the other app, and
all other descriptions fail closed. Process names, window titles, and
executable paths are not accepted as target-app identity.

These checks are a source-level candidate boundary, not proof that the profiled
signatures identify the intended composer across every layout or locale of the
listed app versions. The listed versions and negative-field cases remain a
release blocker until they pass the physical matrix below. If
the overlay does not appear, the owned editor remains the supported fallback;
users should not weaken macOS security settings or grant additional permissions
to force it.

## Enable and use on a development machine

Prerequisites are a local source build, a supported signed target application,
and a macOS user session allowed to grant Accessibility permission.

1. From `apps/desktop`, run `npm run tauri -- dev` and keep the terminal process
   open.
2. Open **Device setup** in Measurably and review the overlay disclosure.
3. Select **Enable accessibility...**. Complete the macOS-owned permission flow
   for this development artifact, then return to Measurably. Denial leaves the
   native overlay unavailable.
4. If Accessibility was already granted before this process started, select
   **Turn on for this session**. The feature never enables merely because a
   prior operating-system grant exists.
5. Focus an eligible, non-empty prompt field in Claude Desktop or Codex Desktop.
6. Select **Improve**, review the local score and leading recommendation, choose
   one of the five Rules actions, review the updated score and read-only
   preview, and select **Apply** only after checking the text.
7. Use **Pause for this session** or quit Measurably to stop the session feature.
   Revoke the durable operating-system permission separately in macOS System
   Settings when it is no longer wanted.

Accessibility prompts and controls are owned partly by macOS and may vary by OS
version. Failure to show the overlay, a changed draft, timeout, identity failure,
unsupported field, or rejected text must leave the target unchanged. There is
no injection or automatic-send fallback.

## Acceptance matrix

Record the exact Measurably source SHA and artifact digest, OS build,
architecture, target app bundle version and signature result, monitor layout,
permission state, and pass/fail result. Receipts must contain no prompt text.

| Area | Required cases |
| --- | --- |
| Consent and lifecycle | Fresh install; prior OS grant; deny, grant, revoke, and re-grant Accessibility; session pause; quit/restart; screen lock; user switch; target app exit and update |
| Identity and field selection | Expected signatures; wrong Team ID; ad-hoc or invalid signature; bundle-ID, process-name, and window-title spoof attempts; prompt field; search, settings, login, password/API-key, output, disabled, and read-only fields |
| Prompt integrity | Empty draft; 10,000-byte boundary; multibyte UTF-8; multiline and code-heavy text; unsafe C0/C1, bidi, and BOM characters; edit, focus change, app restart, or PID reuse between Improve and Apply; expired and replayed capability; readback mismatch |
| No automatic action | Confirm Apply changes text only; Enter, Return, Tab, and target-app send shortcuts never accept or submit; dismiss and failures never mutate; no keyboard, mouse, clipboard, or Send-control fallback occurs |
| Privacy | Canary draft is absent from logs, analytics, derived history, SQLite, crash annotations, receipts, and network traffic; no draft read before Improve; no assistant output, chat history, screenshot, clipboard, file, or keystroke observation |
| Focus and geometry | Single and multiple Retina displays; different scaling; negative display origins; window move/resize; scroll; macOS 11/12 without cross-application membership; macOS 13+ with cross-application membership; full-screen and Spaces; Stage Manager; overlay edge placement; rapid app switching; overlay must not cover or intercept the target Send control |
| Accessibility | VoiceOver; keyboard-only navigation; Full Keyboard Access; 200% scale; increased contrast; reduced motion; non-English locale; clear permission-denied and stale-draft announcements |
| Resilience | Hung or slow Accessibility provider; permission revoked during read/apply; app or overlay crash; malformed attributes; late response; repeated open/dismiss; bounded recovery with content-free errors |
| Windows/Linux fallback | Windows 11 x64/ARM64 and representative Linux X11/Wayland sessions open the owned editor with `Control+Shift+M`; native overlay remains unavailable; Narrator/Orca, high contrast, fractional scale, virtual desktops, and shortcut collision behavior are recorded |

Automated tests should cover closed status schemas, per-window command
authorization, byte/control validation, one-use and expiry behavior, stale-draft
rejection, readback failure, content-free errors, and the unsupported
Windows/Linux response. Mocks do not replace the physical matrix above.

## Release boundary

Do not describe this candidate as shipped, supported across desktop apps, or
available on Windows or Linux. A release claim additionally requires an
immutable signed/notarized macOS package, accepted target-app versions, the
completed matrix above, rollback evidence, and the general native gates in
[`release/native-acceptance.md`](release/native-acceptance.md).
Any macOS compatibility claim also requires a pinned minimum-system version and
packaged acceptance on every claimed OS version and architecture.
