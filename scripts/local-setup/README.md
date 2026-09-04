# Local source setup

This is an explicit, per-user installer for already-built Measurably source
artifacts. It supports macOS LaunchAgents and Linux `systemd --user`. Windows
fails closed without changing files or services.

It is intentionally not a signed product installer. Build the four Rust
binaries first, then pass absolute paths for every source input. The default
command only prints the proposed paths and actions:

```bash
node scripts/local-setup/measurably-local-setup.mjs \
  --agent "$PWD/target/release/measurably-agent" \
  --next-client "$PWD/target/release/measurably-next" \
  --codex-client "$PWD/target/release/measurably-codex-hook-client" \
  --claude-client "$PWD/target/release/measurably-claude-hook-client" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Review that JSON plan, then apply the same explicit inputs:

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
`0600`, and keeps the database in a `0700` per-user data directory. Credential
provisioning is delegated to the agent and remains inside macOS Keychain or
Linux Secret Service; credential command output is discarded. Codex and Claude
hook settings are updated through the shared hook manager, which preserves
unrelated handlers (including cmux) and writes byte-exact backups before a
change. Codex reports `trust-required` until its normal project trust boundary
has been satisfied; installation does not bypass that protection.

Install and uninstall share one exclusive per-user operation lock. A lock is
recovered only when its owner process is gone and its bounded timestamp is at
least five minutes old; the old lock is atomically quarantined. The install
manifest records SHA-256 and exact modes for every owned runtime artifact, and
those identities are rechecked around service start and manifest commit.

Uninstall removes only files named in the validated install manifest. It keeps
the encrypted database, hook-setting backups, and OS credentials by default.
If service activation or health verification fails during install, prior hook
configuration and runtime files are restored and the error contains an explicit
rollback receipt.

Runtime removal is staged with same-directory atomic quarantine renames. A
late conflict restores exact names where safe and leaves blocked quarantines
for explicit recovery rather than overwriting an external replacement.

Successful apply requires both the OS service manager to report the unit active
and an authenticated `measurably-next agent-health` IPC round trip to pass.

Linux requires a functioning per-user systemd manager, `XDG_RUNTIME_DIR`, and
Secret Service session. macOS requires a GUI LaunchAgent domain and an absolute
`TMPDIR`. Signed installers, notarization, update delivery, and physical device
acceptance remain separate release gates.
