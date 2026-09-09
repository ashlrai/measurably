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

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_agent::{
    PersistentAgentError, PersistentAgentService, PersistentAgentServiceOpenError,
};
use measurably_contracts::PromptInput;
use measurably_core::{
    ProcessOutcome, PromptProcessor, PrototypeRulesScorer, ephemeral_install_secret,
};
#[cfg(target_os = "macos")]
use measurably_keystore::SecretPurpose;
#[cfg(test)]
use measurably_keystore::credential_status;
#[cfg(target_os = "windows")]
use measurably_keystore::provision_missing_service_credentials;
use measurably_keystore::{
    AdapterIdentity, CredentialStatus, KeyStore, KeyStoreError, OsKeyStore, ProvisioningReceipt,
    ServiceCredentialRequirement, credential_status_for, provision_missing_credentials,
};

const MAX_STDIN_LINE_BYTES: usize = 65_536;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
const SERVICE_IDLE_POLL: Duration = Duration::from_millis(50);

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
static SHUTDOWN_REQUESTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Health,
    Help,
    CredentialsStatus,
    CredentialsProvision,
    CredentialsPrepareService,
    CredentialsEnable(AdapterIdentity),
    CredentialsEnrollSourceClients,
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
    #[cfg(target_os = "macos")]
    LegacyKeychainApprovalRequired,
    ClientEnrollmentFailed,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    CredentialProvisioningGuardUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    DatabasePathUnsafe,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    ServiceEndpointUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    CredentialsUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    EncryptedStoreUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    SignalHandlerUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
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
            #[cfg(target_os = "macos")]
            Self::LegacyKeychainApprovalRequired => "legacy_keychain_approval_required",
            Self::ClientEnrollmentFailed => "client_enrollment_failed",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::CredentialProvisioningGuardUnavailable => {
                "credential_provisioning_guard_unavailable"
            }
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::DatabasePathUnsafe => "database_path_unsafe",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::ServiceEndpointUnavailable => "service_endpoint_unavailable",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::CredentialsUnavailable => "credentials_unavailable",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::EncryptedStoreUnavailable => "encrypted_store_unavailable",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::SignalHandlerUnavailable => "signal_handler_unavailable",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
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
    #[cfg(target_os = "macos")]
    let _keychain_interaction_lock = if command_uses_keychain(&command) {
        Some(OsKeyStore::disable_keychain_user_interaction().map_err(map_key_store_error)?)
    } else {
        None
    };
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
        Command::CredentialsPrepareService => provision_os_service_credentials(),
        Command::CredentialsEnable(identity) => provision_os_credentials(Some(identity)),
        Command::CredentialsEnrollSourceClients => enroll_source_clients(),
        Command::Serve { database_path } => serve(database_path),
        Command::DevStdin => run_development_stdin(),
    }
}

#[cfg(target_os = "macos")]
fn command_uses_keychain(command: &Command) -> bool {
    matches!(
        command,
        Command::CredentialsStatus
            | Command::CredentialsProvision
            | Command::CredentialsEnable(_)
            | Command::CredentialsEnrollSourceClients
            | Command::Serve { .. }
    )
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
        if operation == OsStr::new("prepare-service")
            && arguments.next().as_deref() == Some(OsStr::new("--apply"))
            && arguments.next().is_none()
        {
            return Ok(Command::CredentialsPrepareService);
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
        if operation == OsStr::new("enroll-source-clients")
            && arguments.next().as_deref() == Some(OsStr::new("--apply"))
            && arguments.next().is_none()
        {
            return Ok(Command::CredentialsEnrollSourceClients);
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
            "credentials prepare-service --apply",
            "credentials enable <browser-host|claude-hook|cli|codex-hook|desktop> --apply",
            "credentials enroll-source-clients --apply",
            "serve --database <absolute-path>",
            "dev-stdin"
        ],
        "credential_rotation": "unavailable"
    })
}

fn report_credential_status<K: KeyStore + ?Sized>(store: &K) -> Result<(), CommandError> {
    let status = credential_status_for(store, current_service_credential_requirement())
        .map_err(map_key_store_error)?;
    println!("{}", credential_status_payload(status));
    Ok(())
}

fn credential_status_payload(status: CredentialStatus) -> serde_json::Value {
    credential_status_payload_for(
        status,
        current_service_credential_requirement(),
        implemented_transport(),
    )
}

fn credential_status_payload_for(
    status: CredentialStatus,
    requirement: ServiceCredentialRequirement,
    transport: &'static str,
) -> serde_json::Value {
    let windows_service_credentials_required =
        requirement == ServiceCredentialRequirement::WindowsNamedPipe;
    serde_json::json!({
        "schema_version": "credential-status.1",
        "status": "ready",
        "operation": "credentials_status",
        "core_ready": status.core_ready(),
        "service_ready": status.service_ready_for(requirement),
        "fully_provisioned": status.fully_provisioned_for(requirement),
        "all_adapters_enabled": status.all_adapters_enabled(),
        "platform_service": {
            "transport": transport,
            "credential_requirement": service_credential_requirement_name(requirement),
            "credentials_ready": status.platform_service_credentials_ready(requirement)
        },
        "credentials": {
            "sqlcipher": {"present": status.sql_cipher_present()},
            "measurement_identity": {"present": status.measurement_identity_present()},
            "ipc_endpoint_capability": {
                "present": status.windows_service_credentials_inspected().then(|| status.endpoint_capability_present()),
                "inspected": status.windows_service_credentials_inspected(),
                "required": windows_service_credentials_required
            },
            "ipc_service_lease": {
                "present": status.windows_service_credentials_inspected().then(|| status.service_lease_present()),
                "inspected": status.windows_service_credentials_inspected(),
                "required": windows_service_credentials_required
            },
            "adapter_browser_host": {"present": status.adapter_present(AdapterIdentity::BrowserHost)},
            "adapter_claude_hook": {"present": status.adapter_present(AdapterIdentity::ClaudeHook)},
            "adapter_cli": {"present": status.adapter_present(AdapterIdentity::Cli)},
            "adapter_codex_hook": {"present": status.adapter_present(AdapterIdentity::CodexHook)},
            "adapter_desktop": {"present": status.adapter_present(AdapterIdentity::Desktop)}
        }
    })
}

const fn service_credential_requirement_name(
    requirement: ServiceCredentialRequirement,
) -> &'static str {
    match requirement {
        ServiceCredentialRequirement::None => "none",
        ServiceCredentialRequirement::WindowsNamedPipe => "windows_named_pipe",
        ServiceCredentialRequirement::Unsupported => "unsupported",
    }
}

#[cfg(target_os = "windows")]
fn provision_os_service_credentials() -> Result<(), CommandError> {
    let _lease = measurably_platform::local_ipc::CredentialProvisioningLease::acquire()
        .map_err(|_| CommandError::CredentialProvisioningGuardUnavailable)?;
    let receipt =
        provision_missing_service_credentials(&OsKeyStore::new()).map_err(map_key_store_error)?;
    println!(
        "{}",
        serde_json::json!({
            "status": "ready",
            "operation": "service_credentials_prepare",
            "created": receipt.created,
            "retained": receipt.retained,
            "required": receipt.required(),
            "rotation": "not_performed"
        })
    );
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn provision_os_service_credentials() -> Result<(), CommandError> {
    Err(CommandError::UnsupportedPlatform)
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
    let store = OsKeyStore::new();
    #[cfg(target_os = "macos")]
    let payload = macos_provisioning_payload(&store, identity)?;
    #[cfg(target_os = "linux")]
    let payload = provisioning_payload(&store, identity)?;
    println!("{payload}");
    Ok(())
}

#[cfg(target_os = "windows")]
fn provision_os_credentials(identity: Option<AdapterIdentity>) -> Result<(), CommandError> {
    // Serialize every explicit Credential Manager mutation under the same
    // current-logon guard used by service-capability preparation.
    let _lease = measurably_platform::local_ipc::CredentialProvisioningLease::acquire()
        .map_err(|_| CommandError::CredentialProvisioningGuardUnavailable)?;
    let payload = provisioning_payload(&OsKeyStore::new(), identity)?;
    println!("{payload}");
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn provision_os_credentials(identity: Option<AdapterIdentity>) -> Result<(), CommandError> {
    let payload = provisioning_payload(&OsKeyStore::new(), identity)?;
    println!("{payload}");
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn provisioning_payload<K: KeyStore + ?Sized>(
    store: &K,
    identity: Option<AdapterIdentity>,
) -> Result<serde_json::Value, CommandError> {
    let payload = if let Some(identity) = identity {
        let receipt = measurably_keystore::provision_adapter_credential(store, identity)
            .map_err(map_key_store_error)?;
        adapter_provisioning_receipt_payload(identity, receipt)
    } else {
        let receipt = provision_missing_credentials(store).map_err(map_key_store_error)?;
        provisioning_receipt_payload(receipt)
    };
    Ok(payload)
}

#[cfg(target_os = "macos")]
fn macos_provisioning_payload(
    store: &OsKeyStore,
    identity: Option<AdapterIdentity>,
) -> Result<serde_json::Value, CommandError> {
    let payload = if let Some(identity) = identity {
        let receipt = measurably_keystore::provision_adapter_credential(store, identity)
            .map_err(map_macos_provisioning_error)?;
        adapter_provisioning_receipt_payload(identity, receipt)
    } else {
        let receipt = provision_missing_credentials(store).map_err(map_macos_provisioning_error)?;
        provisioning_receipt_payload(receipt)
    };
    Ok(payload)
}

#[cfg(target_os = "macos")]
fn map_macos_provisioning_error(error: KeyStoreError) -> CommandError {
    match error {
        KeyStoreError::Locked => CommandError::LegacyKeychainApprovalRequired,
        error => map_key_store_error(error),
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn enroll_source_clients() -> Result<(), CommandError> {
    let _lease = measurably_platform::local_ipc::UserScopedUnixListener::bind_default()
        .map_err(|_| CommandError::CredentialProvisioningGuardUnavailable)?;
    let store = OsKeyStore::new();
    #[cfg(target_os = "macos")]
    let prepared = prepare_macos_source_clients()?;
    #[cfg(target_os = "macos")]
    let mut role_states = serde_json::Map::new();
    #[cfg(target_os = "macos")]
    for (identity, artifact, cdhash) in prepared {
        measurably_keystore::provision_adapter_credential(&store, identity)
            .map_err(map_macos_provisioning_error)?;
        let outcome = enroll_macos_source_client(&store, identity, &artifact, &cdhash)?;
        role_states.insert(
            source_receipt_role_name(identity).to_owned(),
            serde_json::Value::String(
                if outcome.created {
                    "created"
                } else {
                    "retained"
                }
                .into(),
            ),
        );
    }
    #[cfg(target_os = "linux")]
    for identity in [
        AdapterIdentity::Cli,
        AdapterIdentity::CodexHook,
        AdapterIdentity::ClaudeHook,
    ] {
        measurably_keystore::provision_adapter_credential(&store, identity)
            .map_err(map_key_store_error)?;
    }
    #[cfg(target_os = "macos")]
    println!("{}", source_roles_ready_payload(Some(role_states)));
    #[cfg(target_os = "linux")]
    println!("{}", source_roles_ready_payload(None));
    Ok(())
}

fn source_roles_ready_payload(
    role_states: Option<serde_json::Map<String, serde_json::Value>>,
) -> serde_json::Value {
    let mut payload = serde_json::json!({
        "status": "ready",
        "operation": "source_roles_ready",
        "ready": 3,
        "required": 3,
        "roles": ["cli", "codex-hook", "claude-hook"]
    });
    if let Some(role_states) = role_states {
        payload["credential_state"] = serde_json::Value::Object(role_states);
    }
    payload
}

#[cfg(target_os = "macos")]
const fn source_receipt_role_name(identity: AdapterIdentity) -> &'static str {
    match identity {
        AdapterIdentity::Cli => "agent_health",
        AdapterIdentity::CodexHook => "codex_hook",
        AdapterIdentity::ClaudeHook => "claude_hook",
        AdapterIdentity::BrowserHost | AdapterIdentity::Desktop => "unsupported",
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn enroll_source_clients() -> Result<(), CommandError> {
    Err(CommandError::UnsupportedPlatform)
}

#[cfg(target_os = "macos")]
fn enroll_macos_source_client(
    store: &OsKeyStore,
    identity: AdapterIdentity,
    artifact: &measurably_keystore::TrustedExecutableArtifact,
    expected_cdhash: &[u8; 20],
) -> Result<measurably_keystore::macos_enrollment::EnrollmentOutcome, CommandError> {
    use std::{
        os::fd::AsRawFd,
        os::unix::process::CommandExt,
        process::{Command as ProcessCommand, Stdio},
        time::Instant,
    };

    use measurably_keystore::macos_enrollment;
    let material = store
        .load(SecretPurpose::AdapterAuthentication(identity))
        .map_err(map_macos_provisioning_error)?
        .ok_or(CommandError::ClientEnrollmentFailed)?;
    let (mut parent_stream, child_stream) =
        std::os::unix::net::UnixStream::pair().map_err(|_| CommandError::ClientEnrollmentFailed)?;
    let timeout = Some(Duration::from_secs(10));
    parent_stream
        .set_read_timeout(timeout)
        .and_then(|()| parent_stream.set_write_timeout(timeout))
        .map_err(|_| CommandError::ClientEnrollmentFailed)?;
    let child_fd = child_stream.as_raw_fd();
    let mut command = ProcessCommand::new(artifact.path());
    command
        .arg(macos_enrollment::INTERNAL_ARGUMENT)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    unsafe {
        command.pre_exec(move || {
            if child_fd != macos_enrollment::INHERITED_FD
                && libc::dup2(child_fd, macos_enrollment::INHERITED_FD) == -1
            {
                return Err(std::io::Error::last_os_error());
            }
            let flags = libc::fcntl(macos_enrollment::INHERITED_FD, libc::F_GETFD);
            if flags == -1
                || libc::fcntl(
                    macos_enrollment::INHERITED_FD,
                    libc::F_SETFD,
                    flags & !libc::FD_CLOEXEC,
                ) == -1
            {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = command
        .spawn()
        .map_err(|_| CommandError::ClientEnrollmentFailed)?;
    drop(child_stream);
    let running_cdhash = match macos_enrollment::running_code_cdhash(child.id()) {
        Ok(cdhash) => cdhash,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CommandError::ClientEnrollmentFailed);
        }
    };
    if running_cdhash.as_slice() != expected_cdhash {
        let _ = child.kill();
        let _ = child.wait();
        return Err(CommandError::ClientEnrollmentFailed);
    }
    let outcome = match macos_enrollment::enroll_parent(
        &mut parent_stream,
        identity,
        artifact.sha256(),
        &material,
    ) {
        Ok(outcome) => outcome,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CommandError::ClientEnrollmentFailed);
        }
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(outcome),
            Ok(Some(_)) | Err(_) => return Err(CommandError::ClientEnrollmentFailed),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(CommandError::ClientEnrollmentFailed);
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn prepare_macos_source_clients() -> Result<
    Vec<(
        AdapterIdentity,
        measurably_keystore::TrustedExecutableArtifact,
        [u8; 20],
    )>,
    CommandError,
> {
    use std::{ffi::CStr, mem::MaybeUninit, os::unix::ffi::OsStrExt};

    use measurably_keystore::trusted_executable_artifact;

    let current = std::env::current_exe()
        .and_then(std::fs::canonicalize)
        .map_err(|_| CommandError::ClientEnrollmentFailed)?;
    let mut passwd = MaybeUninit::<libc::passwd>::uninit();
    let mut result = std::ptr::null_mut();
    let mut buffer = vec![0_u8; 16 * 1024];
    let status = unsafe {
        libc::getpwuid_r(
            libc::geteuid(),
            passwd.as_mut_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            &mut result,
        )
    };
    if status != 0 || result.is_null() {
        return Err(CommandError::ClientEnrollmentFailed);
    }
    let passwd = unsafe { passwd.assume_init() };
    if passwd.pw_dir.is_null() {
        return Err(CommandError::ClientEnrollmentFailed);
    }
    let home = PathBuf::from(std::ffi::OsStr::from_bytes(
        unsafe { CStr::from_ptr(passwd.pw_dir) }.to_bytes(),
    ));
    let expected_agent = std::fs::canonicalize(
        home.join("Library/Application Support/Measurably/source-install/bin/measurably-agent"),
    )
    .map_err(|_| CommandError::ClientEnrollmentFailed)?;
    if !source_agent_path_is_canonical(&current, &expected_agent) {
        return Err(CommandError::ClientEnrollmentFailed);
    }
    measurably_keystore::trusted_executable_artifact(&current)
        .map_err(|_| CommandError::ClientEnrollmentFailed)?;
    let bin_directory = current
        .parent()
        .ok_or(CommandError::ClientEnrollmentFailed)?;
    let mut prepared = Vec::with_capacity(3);
    for identity in [
        AdapterIdentity::Cli,
        AdapterIdentity::CodexHook,
        AdapterIdentity::ClaudeHook,
    ] {
        let (expected_sha256, expected_cdhash) = embedded_source_client_identity(identity)
            .ok_or(CommandError::ClientEnrollmentFailed)?;
        let name =
            source_client_executable_name(identity).ok_or(CommandError::ClientEnrollmentFailed)?;
        let artifact = trusted_executable_artifact(&bin_directory.join(name))
            .map_err(|_| CommandError::ClientEnrollmentFailed)?;
        if artifact.sha256() != &expected_sha256 {
            return Err(CommandError::ClientEnrollmentFailed);
        }
        prepared.push((identity, artifact, expected_cdhash));
    }
    Ok(prepared)
}

#[cfg(target_os = "macos")]
fn source_agent_path_is_canonical(current: &std::path::Path, expected: &std::path::Path) -> bool {
    current == expected
        && current.file_name() == Some(std::ffi::OsStr::new("measurably-agent"))
        && current.parent().and_then(std::path::Path::file_name)
            == Some(std::ffi::OsStr::new("bin"))
}

#[cfg(target_os = "macos")]
fn embedded_source_client_identity(identity: AdapterIdentity) -> Option<([u8; 32], [u8; 20])> {
    let (sha256, cdhash) = match identity {
        AdapterIdentity::Cli => (
            option_env!("MEASURABLY_NEXT_SHA256")?,
            option_env!("MEASURABLY_NEXT_CDHASH")?,
        ),
        AdapterIdentity::CodexHook => (
            option_env!("MEASURABLY_CODEX_HOOK_SHA256")?,
            option_env!("MEASURABLY_CODEX_HOOK_CDHASH")?,
        ),
        AdapterIdentity::ClaudeHook => (
            option_env!("MEASURABLY_CLAUDE_HOOK_SHA256")?,
            option_env!("MEASURABLY_CLAUDE_HOOK_CDHASH")?,
        ),
        AdapterIdentity::BrowserHost | AdapterIdentity::Desktop => return None,
    };
    Some((parse_lower_hex(sha256)?, parse_lower_hex(cdhash)?))
}

#[cfg(target_os = "macos")]
fn parse_lower_hex<const N: usize>(value: &str) -> Option<[u8; N]> {
    if value.len() != N * 2
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return None;
    }
    let mut parsed = [0_u8; N];
    for (index, output) in parsed.iter_mut().enumerate() {
        let offset = index * 2;
        *output = u8::from_str_radix(&value[offset..offset + 2], 16).ok()?;
    }
    Some(parsed)
}

#[cfg(target_os = "macos")]
const fn source_client_executable_name(identity: AdapterIdentity) -> Option<&'static str> {
    match identity {
        AdapterIdentity::Cli => Some("measurably-next"),
        AdapterIdentity::CodexHook => Some("measurably-codex-hook-client"),
        AdapterIdentity::ClaudeHook => Some("measurably-claude-hook-client"),
        AdapterIdentity::BrowserHost | AdapterIdentity::Desktop => None,
    }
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
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        false
    }
}

const fn current_service_credential_requirement() -> ServiceCredentialRequirement {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        ServiceCredentialRequirement::None
    }
    #[cfg(target_os = "windows")]
    {
        ServiceCredentialRequirement::WindowsNamedPipe
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        ServiceCredentialRequirement::Unsupported
    }
}

fn validate_platform(command: &Command, service_supported: bool) -> Result<(), CommandError> {
    if matches!(command, Command::Serve { .. }) && !service_supported {
        return Err(CommandError::UnsupportedPlatform);
    }
    if matches!(command, Command::CredentialsPrepareService) && !cfg!(target_os = "windows") {
        return Err(CommandError::UnsupportedPlatform);
    }
    Ok(())
}

fn implemented_transport() -> &'static str {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        "authenticated_unix_socket_v2"
    }
    #[cfg(target_os = "windows")]
    {
        "authenticated_named_pipe_v2"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        "unsupported"
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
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
            "transport": service_transport(),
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

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn serve(_database_path: PathBuf) -> Result<(), CommandError> {
    Err(CommandError::UnsupportedPlatform)
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn map_service_open_error(error: PersistentAgentServiceOpenError) -> CommandError {
    match error {
        PersistentAgentServiceOpenError::Endpoint(_) => CommandError::ServiceEndpointUnavailable,
        #[cfg(target_os = "windows")]
        PersistentAgentServiceOpenError::EndpointCapabilityMissing
        | PersistentAgentServiceOpenError::ServiceLeaseMissing
        | PersistentAgentServiceOpenError::KeyStore(_) => CommandError::CredentialsUnavailable,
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
const fn service_transport() -> &'static str {
    "unix_socket"
}

#[cfg(target_os = "windows")]
const fn service_transport() -> &'static str {
    "named_pipe"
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

#[cfg(target_os = "windows")]
unsafe extern "system" fn request_windows_shutdown(control: u32) -> i32 {
    use windows_sys::Win32::System::Console::{
        CTRL_BREAK_EVENT, CTRL_C_EVENT, CTRL_CLOSE_EVENT, CTRL_LOGOFF_EVENT, CTRL_SHUTDOWN_EVENT,
    };
    if matches!(
        control,
        CTRL_C_EVENT
            | CTRL_BREAK_EVENT
            | CTRL_CLOSE_EVENT
            | CTRL_LOGOFF_EVENT
            | CTRL_SHUTDOWN_EVENT
    ) {
        SHUTDOWN_REQUESTED.store(true, Ordering::Relaxed);
        1
    } else {
        0
    }
}

#[cfg(target_os = "windows")]
fn install_shutdown_handlers() -> Result<(), CommandError> {
    use windows_sys::Win32::Foundation::TRUE;
    use windows_sys::Win32::System::Console::SetConsoleCtrlHandler;

    SHUTDOWN_REQUESTED.store(false, Ordering::Relaxed);
    if unsafe { SetConsoleCtrlHandler(Some(request_windows_shutdown), TRUE) } == 0 {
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
            parse_command(args(&["credentials", "prepare-service", "--apply"])),
            Ok(Command::CredentialsPrepareService)
        );
        assert_eq!(
            parse_command(args(&["credentials", "enable", "browser-host", "--apply"])),
            Ok(Command::CredentialsEnable(AdapterIdentity::BrowserHost))
        );
        assert_eq!(
            parse_command(args(&["credentials", "enable", "desktop", "--apply"])),
            Ok(Command::CredentialsEnable(AdapterIdentity::Desktop))
        );
        assert_eq!(
            parse_command(args(&["credentials", "enroll-source-clients", "--apply"])),
            Ok(Command::CredentialsEnrollSourceClients)
        );
        for invalid in [
            vec!["credentials"],
            vec!["credentials", "provision"],
            vec!["credentials", "provision", "--dry-run"],
            vec!["credentials", "prepare-service"],
            vec!["credentials", "prepare-service", "--dry-run"],
            vec!["credentials", "enroll-source-clients"],
            vec!["credentials", "enroll-source-clients", "--dry-run"],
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

    #[cfg(target_os = "macos")]
    #[test]
    fn source_install_roles_map_only_to_fixed_sibling_executables() {
        for (identity, expected) in [
            (AdapterIdentity::ClaudeHook, "measurably-claude-hook-client"),
            (AdapterIdentity::Cli, "measurably-next"),
            (AdapterIdentity::CodexHook, "measurably-codex-hook-client"),
        ] {
            assert_eq!(source_client_executable_name(identity), Some(expected));
        }
        assert_eq!(
            source_client_executable_name(AdapterIdentity::BrowserHost),
            None
        );
        assert_eq!(
            source_client_executable_name(AdapterIdentity::Desktop),
            None
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn copied_agent_and_malformed_embedded_identities_fail_closed() {
        let canonical = std::path::Path::new(
            "/Users/example/Library/Application Support/Measurably/source-install/bin/measurably-agent",
        );
        assert!(source_agent_path_is_canonical(canonical, canonical));
        assert!(!source_agent_path_is_canonical(
            std::path::Path::new("/private/copied/bin/measurably-agent"),
            canonical
        ));
        assert_eq!(parse_lower_hex::<2>("00af"), Some([0x00, 0xaf]));
        assert_eq!(parse_lower_hex::<2>("00AF"), None);
        assert_eq!(parse_lower_hex::<2>("00"), None);
        assert_eq!(parse_lower_hex::<2>("00ag"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn inaccessible_legacy_keychain_item_has_a_content_free_recovery_code() {
        let code = CommandError::LegacyKeychainApprovalRequired.code();
        assert_eq!(code, "legacy_keychain_approval_required");
        assert!(!code.contains("keychain account"));
        assert!(!code.contains("credential bytes"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn every_keychain_command_disables_interactive_prompts() {
        for command in [
            Command::CredentialsStatus,
            Command::CredentialsProvision,
            Command::CredentialsEnable(AdapterIdentity::Cli),
            Command::CredentialsEnrollSourceClients,
            Command::Serve {
                database_path: PathBuf::from("/private/database.db"),
            },
        ] {
            assert!(command_uses_keychain(&command));
        }
        for command in [Command::Health, Command::Help, Command::DevStdin] {
            assert!(!command_uses_keychain(&command));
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
                    "credentials prepare-service --apply",
                    "credentials enable <browser-host|claude-hook|cli|codex-hook|desktop> --apply",
                    "credentials enroll-source-clients --apply",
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
        let absent = credential_status_payload_for(
            credential_status_for(&store, ServiceCredentialRequirement::None).unwrap(),
            ServiceCredentialRequirement::None,
            "authenticated_unix_socket_v2",
        );
        assert_eq!(absent["schema_version"], "credential-status.1");
        assert_eq!(absent["operation"], "credentials_status");
        assert_eq!(absent["core_ready"], false);
        assert_eq!(absent["service_ready"], false);
        assert_eq!(absent["fully_provisioned"], false);
        assert_eq!(absent["all_adapters_enabled"], false);
        assert_eq!(absent["credentials"]["sqlcipher"]["present"], false);
        assert_eq!(
            absent["credentials"]["measurement_identity"]["present"],
            false
        );
        assert_eq!(
            absent["credentials"]["ipc_endpoint_capability"]["present"],
            serde_json::Value::Null
        );
        assert_eq!(
            absent["credentials"]["ipc_endpoint_capability"]["inspected"],
            false
        );
        assert_eq!(
            absent["credentials"]["ipc_service_lease"]["present"],
            serde_json::Value::Null
        );

        let unix_absent = credential_status_payload_for(
            credential_status_for(&store, ServiceCredentialRequirement::None).unwrap(),
            ServiceCredentialRequirement::None,
            "authenticated_unix_socket_v2",
        );
        assert_eq!(
            unix_absent["platform_service"]["credential_requirement"],
            "none"
        );
        assert_eq!(unix_absent["platform_service"]["credentials_ready"], true);
        assert_eq!(
            unix_absent["credentials"]["ipc_endpoint_capability"]["required"],
            false
        );

        let windows_absent = credential_status_payload_for(
            credential_status(&store).unwrap(),
            ServiceCredentialRequirement::WindowsNamedPipe,
            "authenticated_named_pipe_v2",
        );
        assert_eq!(
            windows_absent["platform_service"]["credential_requirement"],
            "windows_named_pipe"
        );
        assert_eq!(
            windows_absent["platform_service"]["credentials_ready"],
            false
        );
        assert_eq!(
            windows_absent["credentials"]["ipc_service_lease"]["required"],
            true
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
            measurably_keystore::provision_adapter_credential(&store, AdapterIdentity::Desktop)
                .unwrap();
        let adapter_payload =
            adapter_provisioning_receipt_payload(AdapterIdentity::Desktop, adapter_receipt);
        assert_eq!(adapter_payload["operation"], "adapter_enable");
        assert_eq!(adapter_payload["adapter"], "desktop");
        assert_eq!(adapter_payload["created"], 1);
        assert_eq!(adapter_payload["required"], 1);

        let source_roles = source_roles_ready_payload(None);
        assert_eq!(source_roles["operation"], "source_roles_ready");
        assert_eq!(source_roles["ready"], 3);
        assert_eq!(source_roles["required"], 3);
        assert_eq!(
            source_roles["roles"],
            serde_json::json!(["cli", "codex-hook", "claude-hook"])
        );

        let present = credential_status_payload(credential_status(&store).unwrap());
        assert_eq!(present["credentials"]["adapter_desktop"]["present"], true);
        let unix_present = credential_status_payload_for(
            credential_status_for(&store, ServiceCredentialRequirement::None).unwrap(),
            ServiceCredentialRequirement::None,
            "authenticated_unix_socket_v2",
        );
        assert_eq!(unix_present["service_ready"], true);
        let windows_without_service_credentials = credential_status_payload_for(
            credential_status(&store).unwrap(),
            ServiceCredentialRequirement::WindowsNamedPipe,
            "authenticated_named_pipe_v2",
        );
        assert_eq!(windows_without_service_credentials["service_ready"], false);
        let serialized = serde_json::to_string(&present).unwrap();
        assert!(!serialized.contains("material"));
        assert!(!serialized.contains("account"));
        assert!(!serialized.contains("backend"));
        let source_roles_serialized = serde_json::to_string(&source_roles).unwrap();
        assert!(!source_roles_serialized.contains("material"));
        assert!(!source_roles_serialized.contains("account"));
        assert!(!source_roles_serialized.contains("backend"));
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
    fn unsupported_platforms_fail_closed_before_service_execution() {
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
        if !cfg!(target_os = "windows") {
            assert_eq!(
                validate_platform(&Command::CredentialsPrepareService, true),
                Err(CommandError::UnsupportedPlatform)
            );
        }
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
