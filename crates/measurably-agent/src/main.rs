//! Process entrypoint for the per-user Measurably agent.
//!
//! Production service startup is always explicit: `serve --database <absolute-path>`.
//! Core credential creation and every adapter authorization are separately explicit.
//! The legacy stdin processor remains available only as `dev-stdin` and is not
//! the default behavior.

use std::{
    ffi::{OsStr, OsString},
    io::{self, BufRead},
    path::PathBuf,
};

#[cfg(any(target_os = "macos", target_os = "linux"))]
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};

#[cfg(any(target_os = "macos", target_os = "linux"))]
use measurably_agent::{
    PersistentAgentError, PersistentAgentService, PersistentAgentServiceOpenError,
};
use measurably_contracts::PromptInput;
use measurably_core::{
    ProcessOutcome, PromptProcessor, PrototypeRulesScorer, ephemeral_install_secret,
};
use measurably_keystore::{
    AdapterIdentity, CredentialStatus, KeyStore, KeyStoreError, OsKeyStore, ProvisioningReceipt,
    credential_status, provision_adapter_credential, provision_missing_credentials,
};

const MAX_STDIN_LINE_BYTES: usize = 65_536;
#[cfg(any(target_os = "macos", target_os = "linux"))]
const SERVICE_IDLE_POLL: Duration = Duration::from_millis(50);

#[cfg(any(target_os = "macos", target_os = "linux"))]
static SHUTDOWN_REQUESTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Health,
    Help,
    CredentialsStatus,
    CredentialsProvision,
    CredentialsEnable(AdapterIdentity),
    Serve { database_path: PathBuf },
    DevStdin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CommandError {
    InvalidArguments,
    DatabasePathNotAbsolute,
    UnsupportedPlatform,
    CredentialStoreUnavailable,
    CredentialStoreLocked,
    CredentialStoreDenied,
    CredentialStoreCorrupt,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    CredentialProvisioningGuardUnavailable,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    DatabasePathUnsafe,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    ServiceEndpointUnavailable,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    CredentialsUnavailable,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    EncryptedStoreUnavailable,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    SignalHandlerUnavailable,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    LocalIpcUnavailable,
    DevelopmentInputRejected,
}

impl CommandError {
    const fn code(self) -> &'static str {
        match self {
            Self::InvalidArguments => "invalid_arguments",
            Self::DatabasePathNotAbsolute => "database_path_not_absolute",
            Self::UnsupportedPlatform => "unsupported_platform",
            Self::CredentialStoreUnavailable => "credential_store_unavailable",
            Self::CredentialStoreLocked => "credential_store_locked",
            Self::CredentialStoreDenied => "credential_store_denied",
            Self::CredentialStoreCorrupt => "credential_store_corrupt",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::CredentialProvisioningGuardUnavailable => {
                "credential_provisioning_guard_unavailable"
            }
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::DatabasePathUnsafe => "database_path_unsafe",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::ServiceEndpointUnavailable => "service_endpoint_unavailable",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::CredentialsUnavailable => "credentials_unavailable",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::EncryptedStoreUnavailable => "encrypted_store_unavailable",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::SignalHandlerUnavailable => "signal_handler_unavailable",
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            Self::LocalIpcUnavailable => "local_ipc_unavailable",
            Self::DevelopmentInputRejected => "development_input_rejected",
        }
    }

    const fn exit_code(self) -> i32 {
        match self {
            Self::InvalidArguments | Self::DatabasePathNotAbsolute => 2,
            Self::UnsupportedPlatform => 3,
            _ => 1,
        }
    }
}

fn main() {
    if let Err(error) = run(std::env::args_os().skip(1)) {
        // Stable and content-free by design. Arguments, paths, credential
        // details, database errors, and IPC payloads are never echoed.
        eprintln!(
            "{}",
            serde_json::json!({"status": "error", "code": error.code()})
        );
        std::process::exit(error.exit_code());
    }
}

fn run(arguments: impl IntoIterator<Item = OsString>) -> Result<(), CommandError> {
    let command = parse_command(arguments)?;
    validate_platform(&command, current_platform_supports_service())?;
    match command {
        Command::Health => {
            println!(
                "{}",
                serde_json::json!({
                    "status": "everywhere_source_candidate",
                    "planned_capabilities": measurably_platform::current_platform_plan(),
                    "implemented_transport": implemented_transport(),
                    "persistence": "encrypted_when_preprovisioned",
                    "network": "disabled"
                })
            );
            Ok(())
        }
        Command::Help => {
            println!("{}", help_payload());
            Ok(())
        }
        Command::CredentialsStatus => report_credential_status(&OsKeyStore::new()),
        Command::CredentialsProvision => provision_os_credentials(None),
        Command::CredentialsEnable(identity) => provision_os_credentials(Some(identity)),
        Command::Serve { database_path } => serve(database_path),
        Command::DevStdin => run_development_stdin(),
    }
}

fn parse_command(arguments: impl IntoIterator<Item = OsString>) -> Result<Command, CommandError> {
    let mut arguments = arguments.into_iter();
    let command = arguments.next().ok_or(CommandError::InvalidArguments)?;
    if command == OsStr::new("help") || command == OsStr::new("--help") {
        if arguments.next().is_some() {
            return Err(CommandError::InvalidArguments);
        }
        return Ok(Command::Help);
    }
    if command == OsStr::new("health") || command == OsStr::new("--health") {
        if arguments.next().is_some() {
            return Err(CommandError::InvalidArguments);
        }
        return Ok(Command::Health);
    }
    if command == OsStr::new("dev-stdin") {
        if arguments.next().is_some() {
            return Err(CommandError::InvalidArguments);
        }
        return Ok(Command::DevStdin);
    }
    if command == OsStr::new("credentials") {
        let operation = arguments.next().ok_or(CommandError::InvalidArguments)?;
        if operation == OsStr::new("status") {
            if arguments.next().is_some() {
                return Err(CommandError::InvalidArguments);
            }
            return Ok(Command::CredentialsStatus);
        }
        if operation == OsStr::new("provision")
            && arguments.next().as_deref() == Some(OsStr::new("--apply"))
            && arguments.next().is_none()
        {
            return Ok(Command::CredentialsProvision);
        }
        if operation == OsStr::new("enable") {
            let identity = parse_adapter_name(
                arguments
                    .next()
                    .and_then(|value| value.into_string().ok())
                    .as_deref()
                    .ok_or(CommandError::InvalidArguments)?,
            )?;
            if arguments.next().as_deref() != Some(OsStr::new("--apply"))
                || arguments.next().is_some()
            {
                return Err(CommandError::InvalidArguments);
            }
            return Ok(Command::CredentialsEnable(identity));
        }
        return Err(CommandError::InvalidArguments);
    }
    if command != OsStr::new("serve") {
        return Err(CommandError::InvalidArguments);
    }
    if arguments.next().as_deref() != Some(OsStr::new("--database")) {
        return Err(CommandError::InvalidArguments);
    }
    let database_path = PathBuf::from(arguments.next().ok_or(CommandError::InvalidArguments)?);
    if arguments.next().is_some() {
        return Err(CommandError::InvalidArguments);
    }
    if !database_path.is_absolute() {
        return Err(CommandError::DatabasePathNotAbsolute);
    }
    Ok(Command::Serve { database_path })
}

fn parse_adapter_name(value: &str) -> Result<AdapterIdentity, CommandError> {
    match value {
        "browser-host" => Ok(AdapterIdentity::BrowserHost),
        "claude-hook" => Ok(AdapterIdentity::ClaudeHook),
        "cli" => Ok(AdapterIdentity::Cli),
        "codex-hook" => Ok(AdapterIdentity::CodexHook),
        "desktop" => Ok(AdapterIdentity::Desktop),
        _ => Err(CommandError::InvalidArguments),
    }
}

const fn adapter_name(identity: AdapterIdentity) -> &'static str {
    match identity {
        AdapterIdentity::BrowserHost => "browser-host",
        AdapterIdentity::ClaudeHook => "claude-hook",
        AdapterIdentity::Cli => "cli",
        AdapterIdentity::CodexHook => "codex-hook",
        AdapterIdentity::Desktop => "desktop",
    }
}

fn help_payload() -> serde_json::Value {
    serde_json::json!({
        "status": "help",
        "commands": [
            "health",
            "credentials status",
            "credentials provision --apply",
            "credentials enable <browser-host|claude-hook|cli|codex-hook|desktop> --apply",
            "serve --database <absolute-path>",
            "dev-stdin"
        ],
        "credential_rotation": "unavailable"
    })
}

fn report_credential_status<K: KeyStore + ?Sized>(store: &K) -> Result<(), CommandError> {
    let status = credential_status(store).map_err(map_key_store_error)?;
    println!("{}", credential_status_payload(status));
    Ok(())
}

fn credential_status_payload(status: CredentialStatus) -> serde_json::Value {
    serde_json::json!({
        "status": "ready",
        "operation": "credentials_status",
        "core_ready": status.core_ready(),
        "all_adapters_enabled": status.all_adapters_enabled(),
        "credentials": {
            "sqlcipher": {"present": status.sql_cipher_present()},
            "measurement_identity": {"present": status.measurement_identity_present()},
            "adapter_browser_host": {"present": status.adapter_present(AdapterIdentity::BrowserHost)},
            "adapter_claude_hook": {"present": status.adapter_present(AdapterIdentity::ClaudeHook)},
            "adapter_cli": {"present": status.adapter_present(AdapterIdentity::Cli)},
            "adapter_codex_hook": {"present": status.adapter_present(AdapterIdentity::CodexHook)},
            "adapter_desktop": {"present": status.adapter_present(AdapterIdentity::Desktop)}
        }
    })
}

fn provisioning_receipt_payload(receipt: ProvisioningReceipt) -> serde_json::Value {
    serde_json::json!({
        "status": "ready",
        "operation": "credentials_provision",
        "created": receipt.created,
        "retained": receipt.retained,
        "required": receipt.required(),
        "rotation": "not_performed"
    })
}

fn adapter_provisioning_receipt_payload(
    identity: AdapterIdentity,
    receipt: ProvisioningReceipt,
) -> serde_json::Value {
    serde_json::json!({
        "status": "ready",
        "operation": "adapter_enable",
        "adapter": adapter_name(identity),
        "created": receipt.created,
        "retained": receipt.retained,
        "required": receipt.required(),
        "rotation": "not_performed"
    })
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn provision_os_credentials(identity: Option<AdapterIdentity>) -> Result<(), CommandError> {
    // The service endpoint lease is also the per-user writer lease. Holding it
    // prevents an agent from opening SQLCipher with an intermediate value while
    // an explicit missing-only provisioning transaction is in progress.
    let _lease = measurably_platform::local_ipc::UserScopedUnixListener::bind_default()
        .map_err(|_| CommandError::CredentialProvisioningGuardUnavailable)?;
    report_provisioning(&OsKeyStore::new(), identity)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn provision_os_credentials(identity: Option<AdapterIdentity>) -> Result<(), CommandError> {
    // Windows service startup is not implemented. Concurrent explicit writers
    // still converge on the authoritative Credential Manager value because the
    // workflow re-reads every write and never returns generated material.
    report_provisioning(&OsKeyStore::new(), identity)
}

fn report_provisioning<K: KeyStore + ?Sized>(
    store: &K,
    identity: Option<AdapterIdentity>,
) -> Result<(), CommandError> {
    let payload = if let Some(identity) = identity {
        let receipt = provision_adapter_credential(store, identity).map_err(map_key_store_error)?;
        adapter_provisioning_receipt_payload(identity, receipt)
    } else {
        let receipt = provision_missing_credentials(store).map_err(map_key_store_error)?;
        provisioning_receipt_payload(receipt)
    };
    println!("{payload}");
    Ok(())
}

fn map_key_store_error(error: KeyStoreError) -> CommandError {
    match error {
        KeyStoreError::Unavailable => CommandError::CredentialStoreUnavailable,
        KeyStoreError::Locked => CommandError::CredentialStoreLocked,
        KeyStoreError::Denied => CommandError::CredentialStoreDenied,
        KeyStoreError::Corrupt => CommandError::CredentialStoreCorrupt,
    }
}

fn current_platform_supports_service() -> bool {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        false
    }
}

fn validate_platform(command: &Command, service_supported: bool) -> Result<(), CommandError> {
    if matches!(command, Command::Serve { .. }) && !service_supported {
        return Err(CommandError::UnsupportedPlatform);
    }
    Ok(())
}

fn implemented_transport() -> &'static str {
    if current_platform_supports_service() {
        "authenticated_unix_socket_v2"
    } else {
        "unsupported"
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn serve(database_path: PathBuf) -> Result<(), CommandError> {
    let key_store = OsKeyStore::new();
    let mut service = PersistentAgentService::open_default(database_path, &key_store)
        .map_err(map_service_open_error)?;
    service
        .set_nonblocking(true)
        .map_err(|_| CommandError::ServiceEndpointUnavailable)?;
    install_shutdown_handlers()?;

    println!(
        "{}",
        serde_json::json!({
            "status": "ready",
            "protocol": "agent-ipc.2",
            "transport": "unix_socket",
            "capabilities": ["health", "evaluate", "desktop_history"]
        })
    );

    while !SHUTDOWN_REQUESTED.load(Ordering::Relaxed) {
        match service.try_serve_next() {
            Ok(true) => {}
            Ok(false) => thread::sleep(SERVICE_IDLE_POLL),
            Err(_) if SHUTDOWN_REQUESTED.load(Ordering::Relaxed) => break,
            Err(_) => return Err(CommandError::LocalIpcUnavailable),
        }
    }
    println!("{}", serde_json::json!({"status": "stopped"}));
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn serve(_database_path: PathBuf) -> Result<(), CommandError> {
    Err(CommandError::UnsupportedPlatform)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn map_service_open_error(error: PersistentAgentServiceOpenError) -> CommandError {
    match error {
        PersistentAgentServiceOpenError::Endpoint(_) => CommandError::ServiceEndpointUnavailable,
        PersistentAgentServiceOpenError::Agent(
            PersistentAgentError::SqlCipherKeyMissing
            | PersistentAgentError::AdapterAuthenticationKeysMissing
            | PersistentAgentError::MeasurementIdentityKeyMissing
            | PersistentAgentError::KeyStore(_),
        ) => CommandError::CredentialsUnavailable,
        PersistentAgentServiceOpenError::Agent(PersistentAgentError::Store(_)) => {
            CommandError::EncryptedStoreUnavailable
        }
        PersistentAgentServiceOpenError::Agent(PersistentAgentError::Core(_)) => {
            CommandError::CredentialsUnavailable
        }
        PersistentAgentServiceOpenError::Agent(PersistentAgentError::DatabasePath) => {
            CommandError::DatabasePathUnsafe
        }
        PersistentAgentServiceOpenError::DatabasePath => CommandError::DatabasePathUnsafe,
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
extern "C" fn request_shutdown(_signal: libc::c_int) {
    SHUTDOWN_REQUESTED.store(true, Ordering::Relaxed);
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn install_shutdown_handlers() -> Result<(), CommandError> {
    SHUTDOWN_REQUESTED.store(false, Ordering::Relaxed);
    // SAFETY: zero is a valid initial representation for `sigaction`; the mask
    // is initialized below before the value is passed to the operating system.
    let mut action = unsafe { std::mem::zeroed::<libc::sigaction>() };
    action.sa_sigaction = request_shutdown as *const () as libc::sighandler_t;
    action.sa_flags = 0;
    // SAFETY: `action.sa_mask` is valid writable storage. A nonzero result is
    // converted to a stable content-free error.
    if unsafe { libc::sigemptyset(&mut action.sa_mask) } != 0 {
        return Err(CommandError::SignalHandlerUnavailable);
    }
    // SAFETY: `action` remains valid for each call. The handler has C ABI and
    // process-static lifetime and performs only one atomic store.
    if unsafe { libc::sigaction(libc::SIGINT, &action, std::ptr::null_mut()) } != 0
        || unsafe { libc::sigaction(libc::SIGTERM, &action, std::ptr::null_mut()) } != 0
    {
        return Err(CommandError::SignalHandlerUnavailable);
    }
    Ok(())
}

fn run_development_stdin() -> Result<(), CommandError> {
    let stdin = io::stdin();
    let install_secret =
        ephemeral_install_secret().map_err(|_| CommandError::DevelopmentInputRejected)?;
    let mut processor = PromptProcessor::new(PrototypeRulesScorer, install_secret)
        .map_err(|_| CommandError::DevelopmentInputRejected)?;
    let mut reader = stdin.lock();
    let mut line = Vec::new();
    loop {
        let has_line = read_bounded_line(&mut reader, &mut line)?;
        if !has_line {
            return Ok(());
        }
        let input = serde_json::from_slice::<PromptInput>(&line)
            .map_err(|_| CommandError::DevelopmentInputRejected)?;
        match processor
            .process(input)
            .map_err(|_| CommandError::DevelopmentInputRejected)?
        {
            ProcessOutcome::Accepted(event) => println!(
                "{}",
                serde_json::to_string(&event)
                    .map_err(|_| CommandError::DevelopmentInputRejected)?
            ),
            ProcessOutcome::Duplicate => {
                println!("{}", serde_json::json!({"status": "duplicate"}))
            }
        }
    }
}

fn read_bounded_line(
    reader: &mut impl BufRead,
    output: &mut Vec<u8>,
) -> Result<bool, CommandError> {
    output.clear();
    loop {
        let available = reader
            .fill_buf()
            .map_err(|_| CommandError::DevelopmentInputRejected)?;
        if available.is_empty() {
            return Ok(!output.is_empty());
        }
        let newline = available.iter().position(|byte| *byte == b'\n');
        let consume = newline.map_or(available.len(), |index| index + 1);
        if output.len() + consume > MAX_STDIN_LINE_BYTES {
            reader.consume(consume);
            while newline.is_none() {
                let remainder = reader
                    .fill_buf()
                    .map_err(|_| CommandError::DevelopmentInputRejected)?;
                if remainder.is_empty() {
                    break;
                }
                let next_newline = remainder.iter().position(|byte| *byte == b'\n');
                let next_consume = next_newline.map_or(remainder.len(), |index| index + 1);
                reader.consume(next_consume);
                if next_newline.is_some() {
                    break;
                }
            }
            return Err(CommandError::DevelopmentInputRejected);
        }
        output.extend_from_slice(&available[..consume]);
        reader.consume(consume);
        if newline.is_some() {
            return Ok(true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use measurably_keystore::{CORE_CREDENTIAL_COUNT, MemoryKeyStore};

    fn args(values: &[&str]) -> Vec<OsString> {
        values.iter().map(OsString::from).collect()
    }

    #[test]
    fn production_service_requires_explicit_command_and_absolute_database_path() {
        let absolute_path = if cfg!(target_os = "windows") {
            r"C:\Users\example\events.db"
        } else {
            "/tmp/events.db"
        };
        assert_eq!(
            parse_command(args(&[])),
            Err(CommandError::InvalidArguments)
        );
        assert_eq!(
            parse_command(args(&["serve"])),
            Err(CommandError::InvalidArguments)
        );
        assert_eq!(
            parse_command(args(&["serve", "--database", "events.db"])),
            Err(CommandError::DatabasePathNotAbsolute)
        );
        assert_eq!(
            parse_command(args(&["serve", "--database", absolute_path])),
            Ok(Command::Serve {
                database_path: PathBuf::from(absolute_path)
            })
        );
    }

    #[test]
    fn stdin_harness_is_explicit_and_rejects_extra_arguments() {
        assert_eq!(parse_command(args(&["dev-stdin"])), Ok(Command::DevStdin));
        assert_eq!(
            parse_command(args(&["dev-stdin", "unexpected"])),
            Err(CommandError::InvalidArguments)
        );
    }

    #[test]
    fn credential_commands_are_explicit_and_mutation_requires_apply() {
        assert_eq!(
            parse_command(args(&["credentials", "status"])),
            Ok(Command::CredentialsStatus)
        );
        assert_eq!(
            parse_command(args(&["credentials", "provision", "--apply"])),
            Ok(Command::CredentialsProvision)
        );
        assert_eq!(
            parse_command(args(&["credentials", "enable", "browser-host", "--apply"])),
            Ok(Command::CredentialsEnable(AdapterIdentity::BrowserHost))
        );
        assert_eq!(
            parse_command(args(&["credentials", "enable", "desktop", "--apply"])),
            Ok(Command::CredentialsEnable(AdapterIdentity::Desktop))
        );
        for invalid in [
            vec!["credentials"],
            vec!["credentials", "provision"],
            vec!["credentials", "provision", "--dry-run"],
            vec!["credentials", "enable"],
            vec!["credentials", "enable", "desktop"],
            vec!["credentials", "enable", "unknown", "--apply"],
            vec!["credentials", "enable", "desktop", "--dry-run"],
            vec!["credentials", "status", "--apply"],
            vec!["credentials", "rotate", "--apply"],
            vec!["credentials", "export"],
        ] {
            assert_eq!(
                parse_command(args(&invalid)),
                Err(CommandError::InvalidArguments)
            );
        }
    }

    #[test]
    fn help_is_static_and_marks_rotation_unavailable() {
        assert_eq!(parse_command(args(&["help"])), Ok(Command::Help));
        assert_eq!(parse_command(args(&["--help"])), Ok(Command::Help));
        assert_eq!(
            parse_command(args(&["--help", "unexpected"])),
            Err(CommandError::InvalidArguments)
        );
        assert_eq!(
            help_payload(),
            serde_json::json!({
                "status": "help",
                "commands": [
                    "health",
                    "credentials status",
                    "credentials provision --apply",
                    "credentials enable <browser-host|claude-hook|cli|codex-hook|desktop> --apply",
                    "serve --database <absolute-path>",
                    "dev-stdin"
                ],
                "credential_rotation": "unavailable"
            })
        );
    }

    #[test]
    fn status_and_provision_receipts_are_content_free() {
        let store = MemoryKeyStore::default();
        let absent = credential_status_payload(credential_status(&store).unwrap());
        assert_eq!(absent["core_ready"], false);
        assert_eq!(absent["all_adapters_enabled"], false);
        assert_eq!(absent["credentials"]["sqlcipher"]["present"], false);
        assert_eq!(
            absent["credentials"]["measurement_identity"]["present"],
            false
        );

        let receipt = provision_missing_credentials(&store).unwrap();
        let receipt_payload = provisioning_receipt_payload(receipt);
        assert_eq!(receipt_payload["created"], CORE_CREDENTIAL_COUNT);
        assert_eq!(receipt_payload["retained"], 0);
        assert_eq!(receipt_payload["required"], CORE_CREDENTIAL_COUNT);
        assert_eq!(receipt_payload["rotation"], "not_performed");

        let present = credential_status_payload(credential_status(&store).unwrap());
        assert_eq!(present["core_ready"], true);
        assert_eq!(present["all_adapters_enabled"], false);

        let adapter_receipt =
            provision_adapter_credential(&store, AdapterIdentity::Desktop).unwrap();
        let adapter_payload =
            adapter_provisioning_receipt_payload(AdapterIdentity::Desktop, adapter_receipt);
        assert_eq!(adapter_payload["operation"], "adapter_enable");
        assert_eq!(adapter_payload["adapter"], "desktop");
        assert_eq!(adapter_payload["created"], 1);
        assert_eq!(adapter_payload["required"], 1);

        let present = credential_status_payload(credential_status(&store).unwrap());
        assert_eq!(present["credentials"]["adapter_desktop"]["present"], true);
        let serialized = serde_json::to_string(&present).unwrap();
        assert!(!serialized.contains("material"));
        assert!(!serialized.contains("account"));
        assert!(!serialized.contains("backend"));
    }

    #[test]
    fn credential_failures_map_to_stable_content_free_codes() {
        for (error, expected) in [
            (KeyStoreError::Unavailable, "credential_store_unavailable"),
            (KeyStoreError::Locked, "credential_store_locked"),
            (KeyStoreError::Denied, "credential_store_denied"),
            (KeyStoreError::Corrupt, "credential_store_corrupt"),
        ] {
            let command_error = map_key_store_error(error);
            assert_eq!(command_error.code(), expected);
            let serialized = serde_json::json!({
                "status": "error",
                "code": command_error.code()
            })
            .to_string();
            assert!(!serialized.contains("keychain"));
            assert!(!serialized.contains("secret_service"));
            assert!(!serialized.contains("credential_manager"));
        }
    }

    #[test]
    fn windows_and_unknown_platforms_fail_closed_before_service_execution() {
        let command = Command::Serve {
            database_path: PathBuf::from("/absolute/events.db"),
        };
        assert_eq!(
            validate_platform(&command, false),
            Err(CommandError::UnsupportedPlatform)
        );
        assert_eq!(
            CommandError::UnsupportedPlatform.code(),
            "unsupported_platform"
        );
        assert_eq!(
            validate_platform(&Command::CredentialsStatus, false),
            Ok(())
        );
        assert_eq!(
            validate_platform(&Command::CredentialsProvision, false),
            Ok(())
        );
        assert_eq!(
            validate_platform(&Command::CredentialsEnable(AdapterIdentity::Desktop), false),
            Ok(())
        );
    }

    #[test]
    fn errors_are_stable_and_do_not_include_argument_or_path_content() {
        let parsed = parse_command(args(&["serve", "--database", "relative.db"])).unwrap_err();
        let serialized = serde_json::json!({"status": "error", "code": parsed.code()}).to_string();
        assert_eq!(
            serialized,
            r#"{"code":"database_path_not_absolute","status":"error"}"#
        );
        assert!(!serialized.contains("relative.db"));

        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            let serialized = serde_json::json!({
                "status": "error",
                "code": CommandError::DatabasePathUnsafe.code()
            })
            .to_string();
            assert_eq!(
                serialized,
                r#"{"code":"database_path_unsafe","status":"error"}"#
            );
            assert!(!serialized.contains("customer-secret"));
        }
    }
}
