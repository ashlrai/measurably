# Native composer overlay workstream

## Goal

Deliver an opt-in, privacy-preserving Measurably control beside supported Claude
and Codex desktop prompt composers, with explicit local improvement and no
automatic submission.

## Status

- [x] Map the shipped desktop architecture and real macOS accessibility surface.
- [x] Define the permission, privacy, transient-content, and Apply capability boundaries.
- [x] Implement the dedicated overlay surface and macOS accessibility adapter candidate.
- [x] Add focused tests, strict linting, independent security review, documentation, and a local `.app` artifact.
- [ ] Complete user-assisted macOS Accessibility and Claude/Codex physical acceptance.
- [ ] Implement and physically accept Windows UI Automation and Linux AT-SPI adapters.
- [ ] Sign, notarize, distribute, and commission supported native packages.

## Decisions

- Native observation is off at every process start and separate from durable OS permission.
- Background polling reads only signed-app identity, focused-control metadata, and geometry.
- Prompt text is read only after **Improve** and remains transient.
- Apply is one-use, short-lived, exact-element and process-generation bound, and compare-and-set guarded.
- There is no submit, Send, key-synthesis, paste, clipboard, screenshot, history, or arbitrary-app capability.
- macOS is the only native overlay source candidate. Windows and Linux retain the owned-editor fallback.

## Acceptance blocker

The reviewed source and local artifact are not a supported release. Final macOS
acceptance requires the user to grant Accessibility to the exact artifact and
exercise current Claude/Codex composers. Windows and Linux require separate
native implementations and physical device matrices.
