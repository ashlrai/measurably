# Local source setup

This is an explicit, per-user installer for already-built Measurably source
artifacts. It supports macOS LaunchAgents and Linux `systemd --user`. Windows
fails closed without changing files or services.

It is intentionally not a signed product installer. macOS requires one
prepared source set so the agent is compiled against the exact three clients
it is allowed to enroll. First review the two-stage build plan:

```bash
node scripts/local-setup/measurably-prepare-source-build.mjs \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"
```

Then run that exact build with `--apply`:

```bash
node scripts/local-setup/measurably-prepare-source-build.mjs --apply \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"
```

The helper builds `measurably-next`, `measurably-codex-hook-client`, and
`measurably-claude-hook-client` first with locked release dependencies. It
derives each full-file SHA-256 and exact macOS CDHash, passes all six identities
to the final `measurably-agent` build, then rechecks the clients before writing
the private prepared-set manifest. A normal `cargo build` intentionally leaves
those identities absent, so source-client enrollment fails closed.

Pass only the prepared set plus the two JavaScript support files to the macOS
installer. The default command reports a plan without changing the system:

```bash
node scripts/local-setup/measurably-local-setup.mjs \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Review that JSON plan, then apply the same inputs:

```bash
node scripts/local-setup/measurably-local-setup.mjs install --apply \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Linux does not use macOS CDHashes. Its source install continues to take
explicit absolute paths to the four already-built binaries:

```bash
node scripts/local-setup/measurably-local-setup.mjs install --apply \
  --agent "$PWD/target/release/measurably-agent" \
  --next-client "$PWD/target/release/measurably-next" \
  --codex-client "$PWD/target/release/measurably-codex-hook-client" \
  --claude-client "$PWD/target/release/measurably-claude-hook-client" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

After installation, status and uninstall use the installed hook manager by
default:

```bash
node scripts/local-setup/measurably-local-setup.mjs status
node scripts/local-setup/measurably-local-setup.mjs uninstall
node scripts/local-setup/measurably-local-setup.mjs uninstall --apply
```

The installer copies executables with mode `0700`, support files with mode
`0600`, and keeps the database in a `0700` per-user data directory. Persistent
credential copies are stored only in macOS Keychain or Linux Secret Service;
credential command output is discarded. After core provisioning, the installer
enables the dedicated Desktop role with `credentials enable desktop --apply`,
then invokes one native `credentials enroll-source-clients --apply`
transaction. All three operations have independent 30-second bounds and finish
before hooks are changed or the service is activated. On
macOS the agent directly launches only its fixed `measurably-next`,
`measurably-codex-hook-client`, and `measurably-claude-hook-client` siblings.
The role value is handled transiently in the agent and client processes and
travels over a private inherited descriptor before the client stores its own
creator-owned, artifact-scoped Keychain copy; Node never receives it. On Linux,
the same transaction provisions and verifies the three fixed role credentials
in Secret Service; it does not establish a per-executable enrollment boundary.
The content-free command receipt reports these roles as ready rather than
claiming that three client artifacts were newly enrolled. The installer never
invokes the legacy per-role enable flow for the three fixed source clients.
Desktop is a separate primary role consumed by the Tauri app.

Codex and Claude Code hook settings are updated through the shared hook manager,
which preserves unrelated handlers and writes a byte-exact backup when an
existing settings file changes. Existing cmux handlers are preserved, but this
is coexistence through the same provider configuration, not direct cmux or PTY
capture. Setup always reports a valid Codex hook as `trust-required` because it
cannot observe Codex's per-project trust decision. Approve the normal trust
prompt in each Codex project; only an observed content-free hook event proves
execution. Installation does not bypass that protection. Claude Code's
`configured` state likewise proves configuration only.

Every external command has a hard deadline: credential provisioning gets 30
seconds, service-manager operations get 10 seconds, and the authenticated
health readiness poll gets one shared 5-second deadline. Each health child is
kill-bounded. Setup retries only the exact content-free `agent_unavailable`
response while the service socket is coming up; credential, authentication,
protocol, malformed-response, and process-launch failures fail immediately. A
timeout enters the same ownership-aware rollback path as any other install
failure, so a blocked Keychain or Secret Service prompt cannot hang setup
indefinitely.
Credentials are deliberately retained on rollback and uninstall: core
provisioning, Desktop enablement, and source-client enrollment are missing-only.
The rollback receipt therefore reports `credentials_retained: true`, including
when Desktop enablement succeeded but a later step failed. `status` reports only
`ready`, `missing`, `unavailable`, or `not-checked` for the Desktop credential;
it never includes credential command output. On macOS, if one fixed client
commits before a later client fails, an exact-artifact Keychain grant can remain
after runtime, service,
manifest, and hook rollback. It does not authorize a rebuilt or substituted
client, and there is intentionally no broad revoke command that could delete a
pre-existing valid grant. Transaction-scoped cleanup requires a future packaged
installer protocol. A locked Keychain or unavailable Secret Service can be
fixed and retried, but unlocking does not repair a legacy ad-hoc executable ACL.
The installer never falls back to plaintext files or environment variables and
never rotates an already present secret.

The Desktop role being present is not macOS desktop-app acceptance. The source
helper does not install or sign the Tauri executable, and an ad-hoc executable
may still be denied access to an agent-created Keychain item. Verify the exact
desktop artifact on a physical Mac before claiming the dashboard is connected.
Linux likewise requires a working same-user Secret Service session. The helper
never weakens storage to a plaintext file or environment-variable fallback.
On macOS, bounded `launchctl bootstrap` is the only activation command because
the canonical LaunchAgent uses `RunAtLoad` and `KeepAlive`; setup does not issue
a redundant `kickstart -k`. The subsequent launchd state query and authenticated
health round trip remain mandatory before installation is committed.

An existing macOS source install is checked against its manifest before any
runtime overwrite. Any installed runtime artifact whose bytes no longer match
the manifest fails closed with `source_rebuild_handoff_required`. A prospective
agent, health client, Codex hook client, or Claude Code hook client whose bytes
differ from the corresponding installed executable fails with the same code;
prospective support-file changes do not require a Keychain handoff. Rebuilt
ad-hoc executables cannot safely inherit the old Keychain authorization without
a dedicated old-agent handoff, which is not implemented. Unlocking Keychain is
not sufficient.

Install and uninstall share one exclusive per-user operation lock. A lock is
recovered only when its owner process is gone and its bounded timestamp is at
least five minutes old; the old lock is atomically quarantined. The install
manifest records SHA-256 and exact modes for every owned runtime artifact, and
those identities are rechecked around service start and manifest commit.

Uninstall removes only files named in the validated install manifest. It keeps
the encrypted database, hook-setting backups, and OS credentials by default.
There is no supported credential-removal or rotation command. On macOS,
uninstalling and reinstalling rebuilt ad-hoc executables is not an upgrade
workaround: retained creator-owned Keychain items can reject the rebuilt agent
or clients. Deleting the SQLCipher credential manually can make the retained
database unreadable.

If service activation or health verification fails during install, setup
attempts an ownership-aware restoration. Inspect `hook_configs_restored`,
`install_files_restored`, and `service_restored` in the explicit rollback
receipt. A false value means the corresponding prior state was not proven
restored and may require manual recovery.

Runtime removal is staged with same-directory atomic quarantine renames. A
late conflict restores exact names where safe and leaves blocked quarantines
for explicit recovery rather than overwriting an external replacement.

Successful apply requires both the OS service manager to report the unit active
and an authenticated `measurably-next agent-health` IPC round trip to pass.

The source CLI also provides a non-mutating overview that can be run before or
after setup:

```bash
node cli/bin/measurably.js doctor
node cli/bin/measurably.js doctor --json
```

This is a content-free configuration report, not a replacement for this
installer's `status` command. It inspects only Measurably-owned Codex and Claude
hook configuration and deliberately does not execute the native health client,
probe a local model or voice runtime, read prompt or clipboard content, scan
processes, start a service, or change files. A hook marked `configured` or
`trust-required` is not proof that a prompt hook executed, and cmux detection
means only that a pre-existing provider hook was preserved.

Linux requires a functioning per-user systemd manager, `XDG_RUNTIME_DIR`, and
Secret Service session. macOS requires a GUI LaunchAgent domain and an absolute
`TMPDIR`. Signed installers, notarization, update delivery, and physical device
acceptance remain separate release gates.
